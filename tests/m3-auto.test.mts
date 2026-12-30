// M3 生态 · 连续自动演出：SSE 连演数回合；硬停止 = 最大回合 / 场景目标达成（可收尾建议 ready，不自动结束本场）/ 用户停止 / 回合失败 / 本场结束。
import test from "node:test";
import assert from "node:assert/strict";
import { openDatabase, Repo, seedDemo, createApp } from "../packages/server/src/index.ts";
import type { LLMAdapter, StageRequest, StageResponse, WrapHintRequest } from "../packages/server/src/llm.ts";
import type { Server } from "node:http";

const stageCalls: StageRequest[] = [];
const wrapCalls: WrapHintRequest[] = [];
let wrapReady = false;
let stageDelayMs = 0;
let wrapDelayMs = 0;
let stageFailAt = 0;
let streamChunks = false;
let scribeOperations: unknown[] = [];
const adapter: LLMAdapter = {
  name: "m3-auto-mock",
  async performStage(req, onToken) {
    stageCalls.push(req);
    if (stageDelayMs) await new Promise(r => setTimeout(r, stageDelayMs));
    if (stageFailAt && stageCalls.length >= stageFailAt) throw new Error("模拟主演失败");
    const n = stageCalls.length;
    const blocks: StageResponse["blocks"] = [{ kind: "narration", text: "自动旁白 " + n }, { kind: "dialogue", characterId: "mira", text: "米拉第 " + n + " 次回应。" }];
    if (streamChunks && onToken) {
      const raw = JSON.stringify({ blocks });
      for (let i = 0; i < raw.length; i += 16) { onToken(raw.slice(i, i + 16)); await new Promise(r => setTimeout(r, 1)); }
    }
    return { blocks };
  },
  async performScribe() { return { operations: scribeOperations }; },
  async performWrapHint(req) {
    wrapCalls.push(req);
    if (wrapDelayMs) await new Promise(r => setTimeout(r, wrapDelayMs));
    return { ready: wrapReady, reason: wrapReady ? "本场目标已达成，可考虑收尾" : "还可以继续推进", evidence: wrapReady ? "账本已经找到" : "仍有线索未解" };
  },
};
async function boot() {
  const db = openDatabase(":memory:"); const repo = new Repo(db); await seedDemo(repo);
  const server: Server = createApp(repo, { makeLlm: () => adapter });
  await new Promise<void>(r => (server as unknown as { listen: (port: number, host: string, cb: () => void) => void }).listen(0, "127.0.0.1", r));
  const addr = server.address(); const port = typeof addr === "object" && addr ? addr.port : 0; const base = "http://127.0.0.1:" + port;
  const call = async (method: string, path: string, body?: unknown) => { const headers: Record<string, string> = {}; if (body !== undefined) headers["Content-Type"] = "application/json"; const res = await fetch(base + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined }); const text = await res.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* text */ } return { status: res.status, json, text }; };
  return { db, repo, server, base, call };
}
function cleanup(t: { after: (fn: () => unknown) => void }, server: Server, db: { close: () => void }) { t.after(async () => { (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.(); await new Promise<void>(r => server.close(() => r())); db.close(); }); }
async function postAutoRun(base: string, body: unknown, onEvent?: (e: { event: string; data: any }) => Promise<void> | void): Promise<{ status: number; json: any; events: { event: string; data: any }[]; text?: string }> {
  const res = await fetch(base + "/api/scripts/demo-wuhang/auto-run", { method: "POST", headers: { "Content-Type": "application/json", Accept: "text/event-stream" }, body: JSON.stringify(body) });
  if (!res.ok) { const text = await res.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* text */ } return { status: res.status, json, events: [], text }; }
  const reader = res.body!.getReader(); const dec = new TextDecoder(); let buf = ""; const events: { event: string; data: any }[] = [];
  for (;;) {
    const { done, value } = await reader.read(); if (done) break;
    buf += dec.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf("\n\n")) >= 0) {
      const frame = buf.slice(0, idx); buf = buf.slice(idx + 2);
      let ev = "message"; let data = "";
      for (const line of frame.split("\n")) { if (line.startsWith("event: ")) ev = line.slice(7).trim(); else if (line.startsWith("data: ")) data += line.slice(6); }
      if (!data) continue; const payload = { event: ev, data: JSON.parse(data) }; events.push(payload); await onEvent?.(payload);
    }
  }
  return { status: res.status, json: null, events };
}

test("M3 自动演出 ① 最大回合硬停止（stopOnGoal=false 不调用收尾建议）与场景目标达成停止（可收尾建议 ready，不自动结束本场）", async (t) => {
  const { db, repo, server, base, call } = await boot(); cleanup(t, server, db as never);
  wrapReady = false; wrapDelayMs = 0; wrapCalls.length = 0; stageCalls.length = 0; stageFailAt = 0;
  const turnsBefore = (await call("GET", "/api/scripts/demo-wuhang")).json.turns.length;
  const r1 = await postAutoRun(base, { sceneId: "s1", maxTurns: 2, stopOnGoal: false });
  assert.equal(r1.status, 200);
  assert.equal(r1.events[0]!.event, "start"); assert.ok(typeof r1.events[0]!.data.runId === "string" && r1.events[0]!.data.runId.startsWith("auto-"));
  assert.equal(r1.events.filter(e => e.event === "turn").length, 2, "连演 2 回合");
  const stop1 = r1.events.find(e => e.event === "stop")!;
  assert.equal(stop1.data.reason, "max"); assert.equal(stop1.data.turnsRun, 2); assert.equal(stop1.data.goalHint, undefined);
  assert.equal(wrapCalls.length, 0, "关闭目标停止时不调用收尾建议");
  assert.equal(stageCalls.length, 2, "每回合 1 次主演出");
  const snap1 = (await call("GET", "/api/scripts/demo-wuhang")).json;
  assert.equal(snap1.turns.length, turnsBefore + 2, "连演写入 2 个回合");
  const autoTurns1 = snap1.turns.slice(-2);
  assert.ok(autoTurns1.every((x: any) => x.input.includes("自动演出") && x.speaker === "director"), "自动回合说者为导演指令且输入带自动演出标记");
  assert.equal(snap1.scenes.find((s: any) => s.id === "s1").state, "open", "自动演出不自动结束本场");
  assert.ok(autoTurns1[0].input.includes("第 1/2 回合") && autoTurns1[1].input.includes("第 2/2 回合"), "输入标注回合序号与上限");
  // 场景目标达成停止
  wrapReady = true; wrapDelayMs = 0; wrapCalls.length = 0; stageCalls.length = 0;
  const r2 = await postAutoRun(base, { sceneId: "s1", maxTurns: 4, stopOnGoal: true });
  assert.equal(r2.status, 200);
  const turns2 = r2.events.filter(e => e.event === "turn"); assert.equal(turns2.length, 1, "可收尾建议 ready 后不再继续");
  const stop2 = r2.events.find(e => e.event === "stop")!;
  assert.equal(stop2.data.reason, "goal"); assert.equal(stop2.data.turnsRun, 1);
  assert.equal(stop2.data.goalHint.hint.ready, true); assert.equal(stop2.data.goalHint.hint.reason, "本场目标已达成，可考虑收尾");
  assert.equal(wrapCalls.length, 1, "每回合后调用收尾建议（stopOnGoal=true）");
  const snap2 = (await call("GET", "/api/scripts/demo-wuhang")).json;
  assert.equal(snap2.turns.length, turnsBefore + 3); assert.equal(snap2.scenes.find((s: any) => s.id === "s1").state, "open", "场景目标达成只停止自动演出，不自动结束本场");
  assert.equal(repo.listScenes("demo-wuhang").find(s => s.id === "s1")!.state, "open");
});

test("M3 自动演出 ② 用户打断：运行中调用 stop 端点（runId）在下一回合前停止，流收到 aborted；未知 runId 404", async (t) => {
  const { db, repo, server, base, call } = await boot(); cleanup(t, server, db as never);
  wrapReady = false; wrapDelayMs = 150; stageDelayMs = 0; stageFailAt = 0; wrapCalls.length = 0; stageCalls.length = 0;
  const turnsBefore = (await call("GET", "/api/scripts/demo-wuhang")).json.turns.length;
  let runId = ""; let stopStatus = 0; let stopJson: any = null; let stopped = false;
  const r = await postAutoRun(base, { sceneId: "s1", maxTurns: 3, stopOnGoal: true }, async (e) => {
    if (e.event === "start") runId = e.data.runId;
    if (e.event === "turn" && !stopped) {
      stopped = true;
      const sr = await fetch(base + "/api/scripts/demo-wuhang/auto-run/stop", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ runId }) });
      stopStatus = sr.status; stopJson = await sr.json();
    }
  });
  wrapDelayMs = 0;
  assert.equal(r.status, 200); assert.equal(stopStatus, 200, "stop 端点 200"); assert.deepEqual(stopJson, { ok: true, cancelled: true });
  const turns = r.events.filter(e => e.event === "turn"); assert.equal(turns.length, 1, "停止后不再开始第二回合");
  const stop = r.events.find(e => e.event === "stop")!;
  assert.equal(stop.data.reason, "aborted"); assert.equal(stop.data.turnsRun, 1);
  assert.equal(stageCalls.length, 1, "只实际执行 1 回合"); assert.equal(wrapCalls.length, 1, "第一回合后的收尾评估仍完成（随后检查 cancelled 停止）");
  assert.equal((await call("GET", "/api/scripts/demo-wuhang")).json.turns.length, turnsBefore + 1, "只写入 1 个回合");
  assert.equal((await call("POST", "/api/scripts/demo-wuhang/auto-run/stop", { runId })).status, 404, "运行结束后 runId 失效");
  assert.equal((await call("POST", "/api/scripts/demo-wuhang/auto-run/stop", { runId: "auto-none" })).status, 404, "未知 runId 404");
});

test("M3 自动演出 ③ 回合失败硬停止与参数 / 场景状态校验", async (t) => {
  const { db, repo, server, base, call } = await boot(); cleanup(t, server, db as never);
  wrapReady = false; wrapDelayMs = 0; stageDelayMs = 0; wrapCalls.length = 0; stageCalls.length = 0;
  stageFailAt = 2;
  const r = await postAutoRun(base, { sceneId: "s1", maxTurns: 3, stopOnGoal: false });
  assert.equal(r.status, 200);
  const turns = r.events.filter(e => e.event === "turn");
  assert.equal(turns.length, 2, "第一回合成功、第二回合主演出失败");
  assert.equal(turns[0]!.data.status, "ok");
  assert.equal(turns[1]!.data.status, "stage-failed", "失败回合被记录并停止");
  const stop = r.events.find(e => e.event === "stop")!;
  assert.equal(stop.data.reason, "error"); assert.equal(stop.data.turnsRun, 2); assert.ok(stop.data.error && String(stop.data.error).length > 0);
  assert.equal(stageCalls.length, 3, "第一回合 1 次 + 第二回合失败重试 2 次，不再继续第三回合");
  stageFailAt = 0;
  // 参数校验
  const badMax = await postAutoRun(base, { sceneId: "s1", maxTurns: 6 }); assert.equal(badMax.status, 400, "maxTurns 超上限 400");
  const zero = await postAutoRun(base, { sceneId: "s1", maxTurns: 0 }); assert.equal(zero.status, 400, "maxTurns 0 → 400");
  const frac = await postAutoRun(base, { sceneId: "s1", maxTurns: 1.5 }); assert.equal(frac.status, 400);
  const noScene = await postAutoRun(base, { sceneId: "nope", maxTurns: 2 }); assert.equal(noScene.status, 404, "场次不存在 404");
  const done = await call("PATCH", "/api/scripts/demo-wuhang/scenes/s1", { state: "done" }); assert.equal(done.status, 200);
  const ended = await postAutoRun(base, { sceneId: "s1", maxTurns: 2 });
  assert.equal(ended.status, 400, "本场已结束不能自动演出"); assert.ok((ended.text || "").includes("本场已结束"));
});

test("M3 自动演出 ④ 实时输出：自动演出期间转发 stage-preview / phase 草稿事件，且先于正式回合到达", async (t) => {
  const { db, server, base } = await boot(); cleanup(t, server, db as never);
  try {
    streamChunks = true; stageFailAt = 0; stageDelayMs = 0; wrapReady = false; stageCalls.length = 0;
    const r = await postAutoRun(base, { sceneId: "s1", maxTurns: 1, stopOnGoal: false });
    assert.equal(r.status, 200);
    const previews = r.events.filter(e => e.event === "stage-preview");
    assert.ok(previews.length >= 1, "自动演出期间应发出 stage-preview 草稿事件");
    assert.ok(previews.every(e => e.data.index === 1 && e.data.maxTurns === 1 && typeof e.data.preview === "string"));
    assert.ok(previews.some(e => e.data.preview.includes("自动旁白")), "草稿应包含已生成文本");
    const firstPreview = r.events.findIndex(e => e.event === "stage-preview");
    const turnAt = r.events.findIndex(e => e.event === "turn");
    assert.ok(firstPreview >= 0 && turnAt > firstPreview, "草稿预览应先于 turn 事件到达");
    const phases = r.events.filter(e => e.event === "phase").map(e => e.data.phase);
    assert.ok(phases.includes("stage") && phases.includes("scribe"), "应有 stage / scribe 阶段事件");
    assert.equal(r.events.filter(e => e.event === "turn").length, 1);
  } finally { streamChunks = false; }
});
test("M3 自动演出 ⑤ 场记多余字段被丢弃、evidence 近似引用不阻断自动演出", async (t) => {
  const { db, server, base, call } = await boot(); cleanup(t, server, db as never);
  try {
    streamChunks = false; stageFailAt = 0; stageDelayMs = 0; wrapReady = false; stageCalls.length = 0;
    scribeOperations = [{ id: "op-extra", evidence_note: "模型多写的说明", evidence: "米拉第 1 次回复", op: { op: "setMood", characterId: "mira", mood: "紧张", reason: "附带理由" } }];
    const r = await postAutoRun(base, { sceneId: "s1", maxTurns: 1, stopOnGoal: false });
    const turns = r.events.filter(e => e.event === "turn");
    assert.equal(turns.length, 1);
    assert.equal(turns[0]!.data.status, "ok", JSON.stringify(turns[0]!.data.errors || []));
    assert.equal(r.events.find(e => e.event === "stop")!.data.reason, "max");
    const snap = (await call("GET", "/api/scripts/demo-wuhang")).json;
    assert.equal(snap.characters.find((c: any) => c.id === "mira").state.mood, "紧张", "合法操作应落库");
    const evs = (await call("GET", "/api/scripts/demo-wuhang/events")).json.events;
    const lastOp = evs[evs.length - 1].operations[0];
    assert.equal(lastOp.evidence_note, undefined, "事件中多余字段被丢弃");
    assert.equal(lastOp.op.reason, undefined, "op 内多余字段被丢弃");
  } finally { scribeOperations = []; }
});

test("M3 自动演出 ⑥ 最后一回合不调用收尾建议；非最后一回合评估时发 wrap-hint 阶段", async (t) => {
  const { db, server, base } = await boot(); cleanup(t, server, db as never);
  try {
    wrapReady = false; wrapDelayMs = 0; wrapCalls.length = 0; stageCalls.length = 0; stageFailAt = 0;
    const r = await postAutoRun(base, { sceneId: "s1", maxTurns: 2, stopOnGoal: true });
    assert.equal(stageCalls.length, 2, "应完成 2 回合");
    assert.equal(wrapCalls.length, 1, "只在第 1 回合后评估收尾；达到上限的最后一回合不再调用");
    const stop = r.events.find(e => e.event === "stop")!;
    assert.equal(stop.data.reason, "max");
    assert.equal(stop.data.turnsRun, 2);
    const wrapPhases = r.events.filter(e => e.event === "phase" && e.data.phase === "wrap-hint");
    assert.equal(wrapPhases.length, 1, "评估收尾建议期间应发出 wrap-hint 阶段事件");
    assert.equal(wrapPhases[0]!.data.index, 1);
    assert.equal(wrapPhases[0]!.data.maxTurns, 2);
    const turnEvents = r.events.filter(e => e.event === "turn");
    assert.ok(r.events.indexOf(wrapPhases[0]!) > r.events.indexOf(turnEvents[0]!), "wrap-hint 阶段在回合完成后");
  } finally { wrapReady = false; }
  // 上限 1 回合时，第一回合即最后一回合：不调用收尾建议
  const b2 = await boot(); cleanup(t, b2.server, b2.db as never);
  try {
    wrapReady = false; wrapCalls.length = 0; stageCalls.length = 0;
    const r1 = await postAutoRun(b2.base, { sceneId: "s1", maxTurns: 1, stopOnGoal: true });
    assert.equal(stageCalls.length, 1);
    assert.equal(wrapCalls.length, 0, "单回合上限时最后一回合不调用收尾建议");
    assert.equal(r1.events.find(e => e.event === "stop")!.data.reason, "max");
    assert.equal(r1.events.some(e => e.event === "phase" && e.data.phase === "wrap-hint"), false);
  } finally { wrapReady = false; }
});
