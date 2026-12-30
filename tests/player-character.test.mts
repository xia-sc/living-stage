// 「我的角色」：只有用户能扮演、AI 不得替 ta 对白（engine 校验 / TurnRunner / 提示词 / HTTP）。
import test from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { openDatabase, Repo, seedDemo, createApp, TurnRunner, scriptedAdapter, runtimeScriptedAdapter, buildStagePrompt, demoInput } from "../packages/server/src/index.ts";
import type { StageRequest } from "../packages/server/src/llm.ts";
import { validateStageBlocks } from "../packages/engine/src/validate.ts";
import { emptyState, initCharacter } from "../packages/engine/src/state.ts";
import type { StageBlock } from "../packages/engine/src/index.ts";

function close(server: Server) { (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.(); return new Promise<void>(r => server.close(() => r())); }

async function bootHttp() {
  const db = openDatabase(":memory:"); const repo = new Repo(db); await seedDemo(repo);
  const server: Server = createApp(repo, { makeLlm: () => runtimeScriptedAdapter() });
  await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
  const addr = server.address(); const port = typeof addr === "object" && addr ? addr.port : 0; const base = "http://127.0.0.1:" + port;
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, { method, headers: body !== undefined ? { "Content-Type": "application/json" } : undefined, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await res.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* text */ }
    return { status: res.status, json, text };
  };
  return { db, repo, server, call };
}

test("我的角色 ① 舞台块校验：用户角色只能由用户扮演，AI 对白被拒；未设置时不拦", () => {
  const st = emptyState();
  st.characters.rai = initCharacter("rai", { locationId: "dock" });
  st.characters.mira = initCharacter("mira", { locationId: "dock" });
  const blocks: StageBlock[] = [
    { kind: "dialogue", characterId: "rai", text: "我先进去。" },
    { kind: "dialogue", characterId: "mira", text: "小心点。" },
    { kind: "narration", text: "雾漫上来。" },
  ];
  const errs = validateStageBlocks(st, ["rai", "mira"], blocks, ["rai"]);
  assert.ok(errs.some(e => e.code === "user-only-speaker" && e.index === 0), "AI 替用户角色对白应报错");
  assert.ok(!errs.some(e => e.code === "user-only-speaker" && e.index === 1), "其他角色对白不受限");
  assert.equal(validateStageBlocks(st, ["rai", "mira"], blocks).length, 0, "不设我的角色时行为不变");
  assert.equal(validateStageBlocks(st, ["rai", "mira"], [blocks[1]!, blocks[2]!], ["rai"]).length, 0, "AI 不替用户角色说话时通过");
});

test("我的角色 ② TurnRunner：主演出替玩家角色写对白 → 整轮拒绝；避开则通过；脚本化适配器跳过玩家", async () => {
  const db = openDatabase(":memory:"); const repo = new Repo(db); await seedDemo(repo);
  const scriptId = "demo-wuhang";
  repo.updateScriptMeta(scriptId, { playerCharacterId: "rai" });
  const branchId = repo.getMainBranch(scriptId).id;
  const bad = scriptedAdapter(req => req.kind === "stage"
    ? { blocks: [{ kind: "narration", text: "雾漫上来。" }, { kind: "dialogue", characterId: "rai", text: "我先进去看一眼。" }] as StageBlock[] }
    : { operations: [] });
  const r1 = await new TurnRunner(repo, bad).runTurn({ scriptId, branchId, sceneId: "s1", speaker: "rai", input: "我推开灯塔的门。" });
  assert.equal(r1.status, "state-rejected", JSON.stringify(r1.errors));
  assert.ok((r1.errors || []).some(e => e.code === "user-only-speaker"), "错误码应是 user-only-speaker");
  assert.equal(r1.event, null, "被拒的回合不落状态事件");
  const good = scriptedAdapter(req => req.kind === "stage"
    ? { blocks: [{ kind: "narration", text: "米拉抬起提灯。" }, { kind: "dialogue", characterId: "mira", text: "你要小心。" }] as StageBlock[] }
    : { operations: [] });
  const r2 = await new TurnRunner(repo, good).runTurn({ scriptId, branchId, sceneId: "s1", speaker: "rai", input: "我推开灯塔的门。" });
  assert.equal(r2.status, "ok", JSON.stringify(r2.errors));
  assert.equal(r2.turn.speaker, "rai", "用户以我的角色发言，回合说者记为 rai");
  assert.ok(r2.turn.blocks.some(b => b.kind === "dialogue" && b.characterId === "mira"));
  const r3 = await new TurnRunner(repo, runtimeScriptedAdapter()).runTurn({ scriptId, branchId, sceneId: "s1", speaker: "rai", input: "我看看四周。" });
  assert.equal(r3.status, "ok", JSON.stringify(r3.errors));
  assert.ok(!r3.turn.blocks.some(b => b.kind === "dialogue" && b.characterId === "rai"), "脚本化适配器不得让玩家角色对白");
  assert.ok(r3.turn.blocks.some(b => b.kind === "dialogue" && b.characterId === "mira"), "脚本化适配器改由其他在场角色对白");
  // 取消我的角色后恢复原行为（允许模型写 rai 对白）
  repo.updateScriptMeta(scriptId, { playerCharacterId: "" });
  const r4 = await new TurnRunner(repo, bad).runTurn({ scriptId, branchId, sceneId: "s1", speaker: "director", input: "继续。" });
  assert.equal(r4.status, "ok", JSON.stringify(r4.errors));
  db.close();
});

test("我的角色 ③ 主演出提示词：用户角色从可对白名单排除并写明禁止规则，输入标注为用户身份", () => {
  const d = demoInput();
  const base: StageRequest = {
    script: d.meta, scene: d.scenes![0]!, systemText: "SYS", userInput: "我推开灯塔的门，问：账本藏在哪里？", speaker: "rai",
    cast: ["rai", "mira", "sela"], characterNames: { rai: "雷伊", mira: "米拉", sela: "塞拉斯" }, playerId: "rai",
  };
  const mine = buildStagePrompt(base);
  assert.ok(mine.system.includes("SYS"));
  assert.ok(mine.system.includes("mira=米拉") && mine.system.includes("sela=塞拉斯"));
  assert.ok(!mine.system.includes("rai=雷伊"), "用户角色不得出现在 AI 可对白名单");
  assert.ok(mine.system.includes("严禁为用户角色「雷伊」（rai）输出 dialogue"), "提示词写明禁止替用户角色对白");
  assert.ok(mine.system.includes("【用户角色】"), "提示词说明用户输入代表该角色自己的台词/行动");
  assert.ok(mine.user.startsWith("【用户以「雷伊」的身份输入】"), "用户以我的角色发言时标注身份");
  const director = buildStagePrompt({ ...base, speaker: "director", userInput: "让米拉注意那束光" });
  assert.ok(director.user.startsWith("【本轮输入·director】"));
  assert.ok(!director.system.includes("rai=雷伊"), "即使导演模式，AI 也不能替用户角色对白");
  const off = buildStagePrompt({ ...base, playerId: undefined, speaker: "director", userInput: "让米拉开口" });
  assert.ok(off.system.includes("rai=雷伊"), "未设置我的角色时恢复全员可对白");
  assert.ok(!off.system.includes("【用户角色】"));
  assert.ok(off.user.startsWith("【本轮输入·director】"));
});

test("我的角色 ④ HTTP：设置/校验/列表/快照/导出携带；用户以我的角色发言时脚本化适配器不替 ta 对白", async () => {
  const { db, server, call } = await bootHttp();
  const p1 = await call("PATCH", "/api/scripts/demo-wuhang", { playerCharacterId: "rai" });
  assert.equal(p1.status, 200, JSON.stringify(p1.json)); assert.equal(p1.json.script.playerCharacterId, "rai");
  assert.equal((await call("GET", "/api/scripts")).json.scripts[0].playerCharacterId, "rai", "列表带我的角色");
  assert.equal((await call("GET", "/api/scripts/demo-wuhang")).json.script.playerCharacterId, "rai", "快照带我的角色");
  assert.equal((await call("GET", "/api/scripts/demo-wuhang/export")).json.script.playerCharacterId, "rai", "导出剧本包携带我的角色");
  assert.equal((await call("PATCH", "/api/scripts/demo-wuhang", { playerCharacterId: "nobody" })).status, 400, "不存在的角色被拒");
  assert.equal((await call("PATCH", "/api/scripts/demo-wuhang", { playerCharacterId: 123 })).status, 400, "非字符串被拒");
  assert.equal((await call("GET", "/api/scripts/demo-wuhang")).json.script.playerCharacterId, "rai", "被拒的修改不影响原设置");
  const turn = await call("POST", "/api/scripts/demo-wuhang/turns", { sceneId: "s1", speaker: "rai", input: "我推开灯塔的门，问：账本藏在哪儿？" });
  assert.equal(turn.status, 200, JSON.stringify(turn.json));
  assert.equal(turn.json.status, "ok", JSON.stringify(turn.json.errors));
  const blocks = turn.json.turn.blocks as StageBlock[];
  assert.ok(!blocks.some(b => b.kind === "dialogue" && b.characterId === "rai"), "AI 不得替我的角色对白");
  assert.ok(blocks.some(b => b.kind === "dialogue" && b.characterId === "mira"), "其他在场角色正常对白");
  const clear = await call("PATCH", "/api/scripts/demo-wuhang", { playerCharacterId: "" });
  assert.equal(clear.status, 200); assert.equal(clear.json.script.playerCharacterId, undefined, "空串取消我的角色");
  await close(server); db.close();
});
