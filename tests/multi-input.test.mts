// 多段输入：一段 = 角色 / 动作环境 / 旁白 / 导演指令；合并为一个回合，提示词按身份标注；失败校验与往返保留。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import type { Server } from "node:http";
import { openDatabase, Repo, seedDemo, createApp, runtimeScriptedAdapter } from "../packages/server/src/index.ts";
import type { LLMAdapter } from "../packages/server/src/llm.ts";
import { buildStagePrompt, type StageRequest } from "../packages/server/src/llm.ts";
import { parseInputParts, speakerFromInputParts, renderInputPartsForPrompt } from "../packages/server/src/input-parts.ts";
import type { SceneMeta, ScriptMeta, StageBlock, TurnInputPart } from "../packages/engine/src/types.ts";

function close(server: Server) { (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.(); return new Promise<void>(r => server.close(() => r())); }
const SCRIPT: ScriptMeta = { id: "w", title: "测试", premise: "一段测试冒险", style: "克制", narratorTone: "第三人称", rules: [], playerCharacterId: "rai" };
const SCENE: SceneMeta = { id: "s1", scriptId: "w", chapterId: "c1", title: "码头", locationId: "dock", time: "夜", mood: "紧张", goal: "找到线索", entryCondition: "", exitCondition: "", cast: ["rai", "mira"], state: "open", summary: "", order: 0 };
const CHARACTER_NAMES = { rai: "雷伊", mira: "米拉" };

test("多段输入 ① 校验：合法段规范化；空 / 未知字段 / 非法角色 / 超限整批拒绝", () => {
  const ids = new Set(["rai", "mira"]);
  const ok = parseInputParts([
    { kind: "character", characterId: "rai", text: "  我把钥匙亮出来。  " },
    { kind: "action", text: "雨更大了。" },
    { kind: "narration", text: "远处传来钟声。" },
    { kind: "director", text: "让米拉先注意钥匙。" },
  ], ids);
  assert.equal(ok.length, 4);
  assert.equal(ok[0]!.text, "我把钥匙亮出来。");
  assert.equal(ok[0]!.characterId, "rai");
  assert.equal(speakerFromInputParts(ok), "multi");
  assert.equal(speakerFromInputParts([{ kind: "director", text: "x" }]), "director");
  assert.equal(speakerFromInputParts([{ kind: "character", characterId: "rai", text: "x" }]), "rai");
  assert.equal(speakerFromInputParts([{ kind: "narration", text: "x" }]), "narrator");
  assert.throws(() => parseInputParts([], ids), /非空数组/);
  assert.throws(() => parseInputParts("x", ids), /非空数组/);
  assert.throws(() => parseInputParts([{ kind: "unknown", text: "x" }], ids), /kind/);
  assert.throws(() => parseInputParts([{ kind: "char", text: "x" }], ids), /kind/);
  assert.throws(() => parseInputParts([{ kind: "character", characterId: "nope", text: "x" }], ids), /不存在/);
  assert.throws(() => parseInputParts([{ kind: "character", text: "x" }], ids), /characterId 必填/);
  assert.throws(() => parseInputParts([{ kind: "action", characterId: "rai", text: "x" }], ids), /只能用于 character/);
  assert.throws(() => parseInputParts([{ kind: "director", text: "   " }], ids), /不能为空/);
  assert.throws(() => parseInputParts([{ kind: "director", text: "x", extra: 1 }], ids), /未知字段/);
  assert.throws(() => parseInputParts(Array.from({ length: 21 }, () => ({ kind: "director", text: "x" })), ids), /最多 20 段/);
  assert.throws(() => parseInputParts([{ kind: "director", text: "x".repeat(20001) }], ids), /过长/);
});

test("多段输入 ② 提示词：按身份分段标注；玩家角色触发第二人称与禁替玩家发话；导演段与已写定舞台信息有明确规则", () => {
  const parts: TurnInputPart[] = [
    { kind: "character", characterId: "rai", text: "我推开门。" },
    { kind: "action", text: "灯晃了一下。" },
    { kind: "narration", text: "走廊尽头传来钟声。" },
    { kind: "director", text: "让米拉注意门锁。" },
  ];
  const req: StageRequest = {
    script: SCRIPT, scene: SCENE, systemText: "【上下文】", userInput: "组合输入",
    speaker: "multi", inputParts: parts, cast: ["rai", "mira"], characterNames: CHARACTER_NAMES, playerId: "rai", playerView: true,
  };
  const p = buildStagePrompt(req);
  assert.ok(p.user.includes("【用户以「雷伊」的身份输入】我推开门。"), p.user);
  assert.ok(p.user.includes("【动作 / 环境】灯晃了一下。"), p.user);
  assert.ok(p.user.includes("【旁白】走廊尽头传来钟声。"), p.user);
  assert.ok(p.user.includes("【导演指令】让米拉注意门锁。"), p.user);
  assert.ok(p.system.includes("【第二人称叙述】"), "玩家角色段应启用第二人称叙述");
  assert.ok(p.system.includes("【导演指令段】"), "导演指令段应说明只做指导");
  assert.ok(p.system.includes("【用户写定的舞台信息】"), "动作 / 旁白段应视为已写定事实");
  assert.ok(p.system.includes("本轮用户以「雷伊」本人的身份发言或行动"), "系统规则注明用户以玩家身份输入");
  // 旧版单段输入行为保持
  const legacy = buildStagePrompt({ ...req, speaker: "director", userInput: "继续", inputParts: undefined });
  assert.equal(legacy.user, "【本轮输入·director】继续");
  assert.ok(legacy.system.includes("【第二人称叙述】") === false, "单段导演输入不触发第二人称");
  // 渲染辅助（摘要 / 导出）
  assert.ok(renderInputPartsForPrompt(parts, CHARACTER_NAMES, "rai").startsWith("【用户以「雷伊」的身份输入】"));
});

async function bootHttp() {
  const db = openDatabase(":memory:"); const repo = new Repo(db); const scriptId = await seedDemo(repo);
  const queue: LLMAdapter[] = [];
  const server = createApp(repo, { makeLlm: () => queue.shift() || runtimeScriptedAdapter() });
  await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
  const addr = server.address(); const port = typeof addr === "object" && addr ? addr.port : 0; const base = "http://127.0.0.1:" + port;
  const call = async (method: string, path: string, body?: unknown) => {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const res = await fetch(base + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await res.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* text */ }
    return { status: res.status, json, text };
  };
  return { db, repo, server, call, queue, scriptId: scriptId || "demo-wuhang" };
}

function captureAdapter(seen: StageRequest[], text = "雨幕里，米拉低头看向那一点铜锈。"): LLMAdapter {
  return {
    name: "multi-capture",
    async performStage(req) { seen.push(req); return { blocks: [{ kind: "narration", text }] as StageBlock[] }; },
    async performScribe() { return { operations: [] }; },
  };
}

test("多段输入 ④ 重新生成弹窗：单段输入可「＋ 加一段」转多段，支持增删 / 上下移动 / 切回单段", () => {
  const manage = fs.readFileSync(path.resolve(process.cwd(), "packages/web/src/manage.tsx"), "utf8");
  const css = fs.readFileSync(path.resolve(process.cwd(), "packages/web/src/styles.css"), "utf8");
  assert.ok(manage.includes("function openMulti()") && manage.includes("function addRegenPart()"), "重新生成弹窗可进入多段并加段");
  assert.ok(manage.includes("function removeRegenPart") && manage.includes("function moveRegenPart"), "多段段可删除 / 上下移动");
  assert.ok(manage.includes("function switchToSingle()"), "可切回单段");
  assert.ok(manage.includes("onClick={openMulti}") && manage.includes("＋ 加一段"), "单段输入框提供＋加一段入口");
  assert.ok(manage.includes("api.retryTurn(scriptId, turn.id, patch)") && manage.includes("parts: cleanParts!"), "提交时把多段 parts 传给重生成接口");
  assert.ok(/\.regen-head\s*\{/.test(css) && /\.regen-parts \.seg-row\s*\{/.test(css), "弹窗多段布局样式");
});

test("多段输入 ③ HTTP：parts 合并为一个回合并落库 / 快照回读 / 重生成保留 / 包往返；非法输入 400", async () => {
  const { db, server, call, queue, scriptId } = await bootHttp();
  const parts = [
    { kind: "character", characterId: "rai", text: "我摊开手掌，把钥匙亮出来。" },
    { kind: "action", text: "雨丝斜斜扫进廊檐。" },
    { kind: "narration", text: "雾里传来第二声钟响。" },
    { kind: "director", text: "让米拉先注意铜锈。" },
  ];
  const seen: StageRequest[] = [];
  queue.push(captureAdapter(seen));
  const r = await call("POST", "/api/scripts/" + scriptId + "/turns", { sceneId: "s1", parts, view: "player" });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.status, "ok", JSON.stringify(r.json.errors || r.json));
  assert.equal(r.json.turn.speaker, "multi");
  assert.deepEqual(r.json.turn.inputParts, parts);
  assert.equal(r.json.turn.input, parts.map(p => p.text).join("\n"));
  assert.equal(seen.length, 1, "一段多段输入只调用一次主演出");
  assert.equal(seen[0]!.inputParts?.length, 4);
  assert.equal(seen[0]!.speaker, "multi");
  const snap = await call("GET", "/api/scripts/" + scriptId);
  const saved = snap.json.turns[snap.json.turns.length - 1];
  assert.deepEqual(saved.inputParts, parts, "快照应保留多段输入");
  assert.equal(saved.speaker, "multi");
  // 旧回合（演示种子）没有 inputParts
  assert.equal(snap.json.turns[0].inputParts, undefined);
  // 重生成保留旧回合的多段输入（不传新 parts）
  queue.push(captureAdapter(seen, "米拉把提灯靠近钥匙。"));
  const retry = await call("POST", "/api/scripts/" + scriptId + "/turns/" + saved.id + "/retry", { view: "player" });
  assert.equal(retry.status, 200, retry.text);
  assert.equal(retry.json.status, "ok", JSON.stringify(retry.json.errors || retry.json));
  assert.deepEqual(retry.json.turn.inputParts, parts, "重生成未改输入时保留分段");
  assert.equal(seen[1]!.inputParts?.length, 4);
  // 修改分段并重生成
  queue.push(captureAdapter(seen, "她抬眼。"));
  const editedParts = [{ ...parts[3]!, text: "让米拉直接问出口。" }, { ...parts[2]! }];
  const latest = (await call("GET", "/api/scripts/" + scriptId)).json.turns.slice(-1)[0];
  const retry2 = await call("POST", "/api/scripts/" + scriptId + "/turns/" + latest.id + "/retry", { parts: editedParts, view: "player" });
  assert.equal(retry2.status, 200, retry2.text);
  assert.deepEqual(retry2.json.turn.inputParts, editedParts);
  // .lspkg 导出 / 导入保留多段输入
  const exp = await fetch("http://127.0.0.1:" + (server.address() as { port: number }).port + "/api/scripts/" + scriptId + "/export");
  assert.equal(exp.status, 200);
  const bytes = new Uint8Array(await exp.arrayBuffer());
  const imp = await fetch("http://127.0.0.1:" + (server.address() as { port: number }).port + "/api/scripts/import/package", { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: Buffer.from(bytes) });
  const impBody = await imp.json();
  assert.equal(imp.status, 201, JSON.stringify(impBody));
  const impSnap = await call("GET", "/api/scripts/" + impBody.scriptId);
  assert.deepEqual(impSnap.json.turns[impSnap.json.turns.length - 1].inputParts, editedParts, "包往返保留多段输入");
  // 非法输入
  const badEmpty = await call("POST", "/api/scripts/" + scriptId + "/turns", { sceneId: "s1", parts: [] });
  assert.equal(badEmpty.status, 400);
  const badKind = await call("POST", "/api/scripts/" + scriptId + "/turns", { sceneId: "s1", parts: [{ kind: "oops", text: "x" }] });
  assert.equal(badKind.status, 400);
  const badChar = await call("POST", "/api/scripts/" + scriptId + "/turns", { sceneId: "s1", parts: [{ kind: "character", characterId: "ghost", text: "x" }] });
  assert.equal(badChar.status, 400);
  const badOpening = await call("POST", "/api/scripts/" + scriptId + "/turns", { sceneId: "s1", opening: true, parts });
  assert.equal(badOpening.status, 400);
  const badNoInput = await call("POST", "/api/scripts/" + scriptId + "/turns", { sceneId: "s1" });
  assert.equal(badNoInput.status, 400);
  await close(server); db.close();
});
