// 场记召回：允许模型在正文合理需要时把已有非在场角色召回入场（不误新建同名人物）；状态校验失败在回合上显示原因。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import type { Server } from "node:http";
import { emptyState, initCharacter, validateOperations, applyOperations, fillRecallLocation } from "../packages/engine/src/index.ts";
import { openDatabase, Repo, seedDemo, createApp, runtimeScriptedAdapter } from "../packages/server/src/index.ts";
import type { LLMAdapter, ScribeRequest } from "../packages/server/src/llm.ts";
import { buildScribePrompt } from "../packages/server/src/llm.ts";
import type { DeltaOperation, StageBlock } from "../packages/engine/src/types.ts";

function close(server: Server) { (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.(); return new Promise<void>(r => server.close(() => r())); }
function stateBase() {
  const s = emptyState();
  s.characters.rai = initCharacter("rai", { locationId: "dock" });
  s.characters.mor = initCharacter("mor", { locationId: "tower" });
  s.characters.ded = initCharacter("ded", { locationId: "tower", aliveStatus: "dead" });
  s.locations.dock = { conditions: [] }; s.locations.tower = { conditions: [] };
  return s;
}
const ev = (e: string) => ({ id: "r1", op: { op: "recallCharacter", characterId: "mor", locationId: "dock" }, evidence: e }) as unknown as DeltaOperation;
const text = "莫里斯推开码头的大门走了进来。";

test("场记召回 ① 校验：非在场已有角色可 recallCharacter（缺 locationId 可由场次地点补齐），已在本场 / 死亡 / 未知拒绝；普通操作仍不可作用于非在场", () => {
  const s = stateBase();
  assert.equal(validateOperations(s, [ev("莫里斯推开码头")], { cast: ["rai"], turnText: text, source: "model" }).ok, true);
  const filled = fillRecallLocation([{ id: "r1", op: { op: "recallCharacter", characterId: "mor" }, evidence: "莫里斯推开码头" }], "dock");
  assert.equal(validateOperations(s, filled, { cast: ["rai"], turnText: text, source: "model" }).ok, true, "省略 locationId 时可用当前场次地点补齐");
  const applied = applyOperations(s, [ev("莫里斯推开码头")], 7);
  assert.equal(applied.characters.mor!.locationId, "dock");
  assert.equal(applied.characters.mor!.lastChangedSeq, 7);
  const already = validateOperations(s, [{ id: "r2", op: { op: "recallCharacter", characterId: "rai", locationId: "dock" }, evidence: "莫里斯推开码头" } as unknown as DeltaOperation], { cast: ["rai"], turnText: text, source: "model" });
  assert.ok(already.errors.some(e => e.code === "already-in-scene"));
  const dead = validateOperations(s, [{ id: "r3", op: { op: "recallCharacter", characterId: "ded", locationId: "dock" }, evidence: "莫里斯推开码头" } as unknown as DeltaOperation], { cast: ["rai"], turnText: text, source: "model" });
  assert.ok(dead.errors.some(e => e.code === "dead-character"));
  const noLoc = validateOperations(s, [{ id: "r4", op: { op: "recallCharacter", characterId: "mor" }, evidence: "莫里斯推开码头" } as unknown as DeltaOperation], { cast: ["rai"], turnText: text, source: "model" });
  assert.equal(noLoc.ok, false, "未补齐 locationId 时应拒绝");
  const ordinary = validateOperations(s, [{ id: "r5", op: { op: "setMood", characterId: "mor", mood: "紧张" }, evidence: "莫里斯推开码头" } as unknown as DeltaOperation], { cast: ["rai"], turnText: text, source: "model" });
  assert.ok(ordinary.errors.some(e => e.code === "not-in-scene"), "普通操作仍不能作用于非在场角色");
});

test("场记召回 ② 提示词：列出非在场已有角色（名字 / 别名 / 生命周期）并声明 recallCharacter；HTTP 回合召回成功、写入 cast / active 并落事件", async () => {
  const sp = buildScribePrompt({
    script: { id: "w", title: "t", premise: "", style: "", narratorTone: "", rules: [] }, scene: { id: "s1", scriptId: "w", chapterId: "c", title: "码头", locationId: "dock", time: "", mood: "", goal: "", entryCondition: "", exitCondition: "", cast: ["rai"], state: "open", summary: "", order: 0 },
    state: stateBase(), characterNames: { rai: "雷伊", mor: "莫里斯" }, characterInfo: { mor: { name: "玄尘真人", aliases: ["玄尘", "掌门"], lifecycle: "archived" } }, turnText: text, allowedOps: [],
  });
  assert.ok(sp.system.includes("recallCharacter"));
  assert.ok(sp.system.includes("非在场已有角色"));
  assert.ok(sp.system.includes("mor@tower/alive（玄尘真人；别名：玄尘/掌门；lifecycle=archived）"), sp.system);
  // HTTP 集成（demo 剧本：老周 lao 为非在场已归档角色）
  const db = openDatabase(":memory:"); const repo = new Repo(db); const scriptId = await seedDemo(repo);
  const queue: LLMAdapter[] = [];
  const seen: ScribeRequest[] = [];
  const server = createApp(repo, { makeLlm: () => queue.shift() || runtimeScriptedAdapter() });
  await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
  const addr = server.address(); const port = typeof addr === "object" && addr ? addr.port : 0; const base = "http://127.0.0.1:" + port;
  const call = async (method: string, u: string, body?: unknown) => {
    const headers: Record<string, string> = {}; if (body !== undefined) headers["Content-Type"] = "application/json";
    const res = await fetch(base + u, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
    const t = await res.text(); let json: any = null; try { json = JSON.parse(t); } catch { /* text */ }
    return { status: res.status, json, text: t };
  };
  queue.push({
    name: "recall-adapter",
    async performStage() { return { blocks: [{ kind: "narration", text: "老周推门走进码头，把伞上的雨水抖落。" }] as StageBlock[] }; },
    async performScribe(req) { seen.push(req); return { operations: [{ id: "rc-1", op: { op: "recallCharacter", characterId: "lao" }, evidence: "老周推门走进码头" }] }; },
  });
  const r = await call("POST", "/api/scripts/" + scriptId + "/turns", { sceneId: "s1", speaker: "director", input: "老周来了，让他进门。" });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.status, "ok", JSON.stringify(r.json.errors || r.json));
  assert.ok(seen[0]!.characterInfo && seen[0]!.characterInfo.lao && seen[0]!.characterInfo.lao.name === "老周", "场记请求带角色档案");
  assert.ok(buildScribePrompt(seen[0]!).system.includes("lao@dock/alive（老周；lifecycle=archived）"));
  const evOp = (r.json.diff || []).find((d: any) => d.kind === "recallCharacter");
  assert.ok(evOp, "diff 中应出现 recallCharacter");
  assert.equal(evOp.noop, undefined);
  const snap = (await call("GET", "/api/scripts/" + scriptId)).json;
  const scene = snap.scenes.find((s: any) => s.id === "s1");
  assert.ok(scene.cast.includes("lao"), "召回后加入场次 cast");
  const lao = snap.characters.find((c: any) => c.id === "lao");
  assert.equal(lao.lifecycle, "active", "召回后人物恢复 active");
  const events = (await call("GET", "/api/scripts/" + scriptId + "/events")).json.events;
  const recallEvent = events.find((e: any) => (e.operations || []).some((o: any) => o.op && o.op.op === "recallCharacter"));
  assert.ok(recallEvent, "事件中应记录 recallCharacter");
  assert.equal(recallEvent.operations.find((o: any) => o.op && o.op.op === "recallCharacter").op.locationId, "dock", "省略的 locationId 已补齐为当前场次地点");
  await close(server); db.close();
});

test("状态校验失败原因：前端按回合显示 errors / error 明细", () => {
  const app = fs.readFileSync(path.resolve(process.cwd(), "packages/web/src/App.tsx"), "utf8");
  const css = fs.readFileSync(path.resolve(process.cwd(), "packages/web/src/styles.css"), "utf8");
  assert.ok(app.includes("failureMessages") && app.includes("turn.stateResult?.errors") && app.includes("turn.stateResult?.error"), "读取 stateResult.errors / error");
  assert.ok(app.includes("turn-error-detail") && app.includes("本轮失败原因") && app.includes("失败原因"), "渲染失败原因区块");
  assert.ok(/\.turn-error-detail\s*\{/.test(css), "失败原因样式存在");
});
