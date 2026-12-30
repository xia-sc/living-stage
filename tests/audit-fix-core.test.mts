// 审计修复回归测试（服务端核心）：请求防护、原型污染、撤销/重试/重算、并发锁、字段校验、事务、API key、strict swipe。
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase, Repo, seedDemo, createApp, runtimeScriptedAdapter, getModelSettings, saveModelSettings, inTransaction } from "../packages/server/src/index.ts";
import { parseStageResponse, openAIAdapter } from "../packages/server/src/llm.ts";
import { DatabaseSync } from "node:sqlite";
import { migrate } from "../packages/server/src/db.ts";
import type { LLMAdapter } from "../packages/server/src/llm.ts";
import type { StageBlock } from "../packages/engine/src/types.ts";

const distDir = mkdtempSync(join(tmpdir(), "ls-core-"));
writeFileSync(join(distDir, "index.html"), "<!doctype html><html><body>ok</body></html>");
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function boot(adapter?: LLMAdapter) {
  const db = openDatabase(":memory:"); const repo = new Repo(db); await seedDemo(repo);
  let current: LLMAdapter = adapter || runtimeScriptedAdapter();
  const server = createApp(repo, { makeLlm: () => current, webDist: distDir });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address(); const port = typeof addr === "object" && addr ? addr.port : 0; const base = "http://127.0.0.1:" + port;
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const h: Record<string, string> = { ...headers };
    if (body !== undefined) h["Content-Type"] = "application/json";
    const res = await fetch(base + path, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await res.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* text */ }
    return { status: res.status, json, text, headers: res.headers };
  };
  const rawReq = (method: string, path: string, headers: Record<string, string> = {}, body?: string | Buffer) => new Promise<{ status: number; headers: http.IncomingHttpHeaders; text: string }>((resolve) => {
    let settled = false;
    const done = (v: { status: number; headers: http.IncomingHttpHeaders; text: string }) => { if (!settled) { settled = true; resolve(v); } };
    const req = http.request({ host: "127.0.0.1", port, method, path, headers }, (res) => {
      let s = ""; res.setEncoding("utf8"); res.on("data", (c) => { s += c; }); res.on("end", () => done({ status: res.statusCode || 0, headers: res.headers, text: s }));
    });
    req.on("error", () => done({ status: 0, headers: {}, text: "REQ_ERROR" }));
    if (body !== undefined) req.write(body);
    req.end();
  });
  const close = async () => { server.closeAllConnections?.(); await new Promise<void>((r) => server.close(() => r())); db.close(); };
  return { db, repo, server, port, base, call, rawReq, close, setLlm: (a: LLMAdapter) => { current = a; } };
}

function storyAdapter(stageText: string, ops: unknown[]): LLMAdapter {
  return {
    name: "story",
    async performStage() { return { blocks: [{ kind: "narration", text: stageText }] as StageBlock[] }; },
    async performScribe() { return { operations: ops }; },
  };
}

test("核心 ① 请求边界：Host / Origin / Sec-Fetch-Site / Content-Type / 非法 URI / 静态安全头", async () => {
  const b = await boot();
  try {
    const ops = { sceneId: "s1", ops: [{ id: "o1", op: { op: "setMood", characterId: "rai", mood: "安全测试" } }] };
    // Host 白名单
    assert.equal((await b.rawReq("GET", "/api/health", { Host: "evil.example" })).status, 403);
    assert.equal((await b.rawReq("GET", "/api/health", { Host: "127.0.0.1:" + b.port })).status, 200);
    // 跨站写请求（Origin / Referer / Sec-Fetch-Site）
    assert.equal((await b.call("POST", "/api/scripts/demo-wuhang/ops", ops, { Origin: "http://evil.example" })).status, 403);
    assert.equal((await b.call("POST", "/api/scripts/demo-wuhang/ops", ops, { Referer: "http://evil.example/x" })).status, 403);
    assert.equal((await b.call("POST", "/api/scripts/demo-wuhang/ops", ops, { "Sec-Fetch-Site": "cross-site" })).status, 403);
    assert.equal((await b.call("POST", "/api/scripts/demo-wuhang/ops", ops, { Origin: b.base + "/", "Sec-Fetch-Site": "same-origin" })).status, 200);
    // Content-Type：有 body 必须 application/json；text/plain 或缺失都 415
    const payload = JSON.stringify(ops);
    assert.equal((await b.rawReq("POST", "/api/scripts/demo-wuhang/ops", { "Content-Type": "text/plain", "Content-Length": String(Buffer.byteLength(payload)) }, payload)).status, 415);
    const noCt = await b.rawReq("POST", "/api/scripts/demo-wuhang/ops", { "Content-Length": String(Buffer.byteLength(payload)) }, payload);
    assert.equal(noCt.status, 415, noCt.text);
    // 无 body 的浏览器式 POST 也必须有 JSON Content-Type（防跨站空 POST 触发默认动作）
    const browserNoCt = await b.rawReq("POST", "/api/scripts/demo-wuhang/characters/lao/archive", { Origin: b.base + "/", "Sec-Fetch-Site": "same-origin" });
    assert.equal(browserNoCt.status, 415, browserNoCt.text);
    const browserJsonCt = await b.rawReq("POST", "/api/scripts/demo-wuhang/characters/lao/archive", { Origin: b.base + "/", "Sec-Fetch-Site": "same-origin", "Content-Type": "application/json" });
    assert.equal(browserJsonCt.status, 200, browserJsonCt.text);
    // 表单式 text/plain body 不能盲写
    const form = await b.rawReq("POST", "/api/scripts/demo-wuhang/ops", { "Content-Type": "text/plain", "Content-Length": String(Buffer.byteLength(payload)) }, payload);
    assert.equal(form.status, 415);
    // import/package 要求 zip/octet-stream
    assert.equal((await b.call("POST", "/api/scripts/import/package", {})).status, 415);
    // 静态响应安全头 + CSP
    const page = await b.rawReq("GET", "/");
    assert.equal(page.status, 200);
    assert.equal(page.headers["x-content-type-options"], "nosniff");
    assert.equal(page.headers["referrer-policy"], "no-referrer");
    assert.ok(String(page.headers["content-security-policy"] || "").includes("default-src 'self'"));
    // 非法百分号编码 -> 400（API 与静态）
    assert.equal((await b.call("GET", "/api/%E0%A4%A")).status, 400);
    assert.equal((await b.rawReq("GET", "/%E0%A4%A")).status, 400);
    // JSON 响应安全头
    const h = await b.call("GET", "/api/health");
    assert.equal(h.headers.get("x-content-type-options"), "nosniff");
  } finally { await b.close(); }
});

test("核心 ② 请求体 8MB 上限：2MB 头像/背景可存；超限 413 并关闭连接，后续请求正常", async () => {
  const b = await boot();
  try {
    const bigImg = "data:image/png;base64," + "A".repeat(2_666_668); // 原始约 2MB，base64 后约 2.67MB
    assert.equal((await b.call("PATCH", "/api/scripts/demo-wuhang/characters/rai", { avatar: bigImg })).status, 200);
    assert.equal((await b.call("PATCH", "/api/scripts/demo-wuhang/scenes/s1", { background: bigImg })).status, 200);
    assert.equal((await b.call("PATCH", "/api/scripts/demo-wuhang", { cover: bigImg })).status, 200);
    const huge = 9 * 1024 * 1024;
    const over = await b.rawReq("POST", "/api/scripts/demo-wuhang/ops", { "Content-Type": "application/json", "Content-Length": String(huge) });
    assert.equal(over.status, 413, over.text);
    assert.match(String(over.headers["connection"] || ""), /close/i);
    // 紧随其后的请求必须正常（不复用坏连接）
    const health = await b.call("GET", "/api/health");
    assert.equal(health.status, 200);
    const ops = await b.call("POST", "/api/scripts/demo-wuhang/ops", { sceneId: "s1", ops: [{ id: "after413", op: { op: "setMood", characterId: "rai", mood: "恢复" } }] });
    assert.equal(ops.status, 200, ops.text);
  } finally { await b.close(); }
});

test("核心 ③ 原型污染：/ops 与场记输出都被拒绝，不污染 Object.prototype；畸形场记有 invalid-operations", async () => {
  const b = await boot();
  try {
    const r1 = await b.call("POST", "/api/scripts/demo-wuhang/ops", { sceneId: "s1", ops: [
      { id: "p1", op: { op: "setMood", characterId: "__proto__", mood: "polluted" } },
      { id: "p2", op: { op: "advanceThread", threadId: "__proto__", status: "resolved", note: "polluted-note" } },
      { id: "p3", op: { op: "move", characterId: "rai", toLocationId: "__proto__" } },
    ] });
    assert.equal(r1.status, 400, r1.text);
    assert.equal(({} as Record<string, unknown>).mood, undefined);
    assert.equal(({} as Record<string, unknown>).status, undefined);
    assert.equal(({} as Record<string, unknown>).note, undefined);
    const snap = (await b.call("GET", "/api/scripts/demo-wuhang")).json;
    assert.equal(snap.characters.find((c: any) => c.id === "rai").state.locationId, "dock");
    // 场记输出恶意 op：整轮 state-rejected，不写事件
    const evilScribe: LLMAdapter = {
      name: "evil-scribe",
      async performStage() { return { blocks: [{ kind: "narration", text: "码头起雾。" }] }; },
      async performScribe() { return { operations: [{ id: "x", op: { op: "advanceThread", threadId: "__proto__", status: "resolved", note: "x" }, evidence: "码头起雾。" }] }; },
    };
    b.setLlm(evilScribe);
    const evBefore = snap.events.length;
    const t = await b.call("POST", "/api/scripts/demo-wuhang/turns", { sceneId: "s1", speaker: "director", input: "试着让场记污染" });
    assert.equal(t.status, 200);
    assert.equal(t.json.status, "state-rejected");
    assert.equal(({} as Record<string, unknown>).status, undefined);
    const snap2 = (await b.call("GET", "/api/scripts/demo-wuhang")).json;
    assert.equal(snap2.events.length, evBefore, "校验失败不得写状态事件");
    // 畸形场记形状（非数组 / 缺失 operations）不得被适配器吞成 [] 通过
    b.setLlm({ name: "bad-shape", async performStage() { return { blocks: [{ kind: "narration", text: "码头起雾。" }] }; }, async performScribe() { return { operations: { ops: [] } as unknown as unknown[] }; } });
    const t2 = await b.call("POST", "/api/scripts/demo-wuhang/turns", { sceneId: "s1", speaker: "director", input: "畸形场记" });
    assert.equal(t2.json.status, "state-rejected");
    assert.ok((t2.json.errors || []).some((e: any) => e.code === "invalid-operations"), JSON.stringify(t2.json.errors));
    // strict 空 blocks 合法（allowEmpty）
    assert.deepEqual(parseStageResponse('{"blocks":[]}', true), []);
    assert.equal(parseStageResponse('{"blocks":[]}'), null);
  } finally { await b.close(); }
});

test("核心 ④ 撤销：同事件中间态、覆盖冲突 409、重复撤销拒绝、回滚关系用 removeRelationship、删除场次清心声", async () => {
  const b = await boot();
  try {
    // 同一事件两个 move：rai dock→tower→dock
    const op = await b.call("POST", "/api/scripts/demo-wuhang/ops", { sceneId: "s1", ops: [
      { id: "m1", op: { op: "move", characterId: "rai", toLocationId: "tower" } },
      { id: "m2", op: { op: "move", characterId: "rai", toLocationId: "dock" } },
    ] });
    assert.equal(op.status, 200, op.text); const seq = op.json.event.seq;
    const r1 = await b.call("POST", "/api/scripts/demo-wuhang/events/" + seq + "/ops/1/revert");
    assert.equal(r1.status, 200, r1.text);
    let snap = (await b.call("GET", "/api/scripts/demo-wuhang")).json;
    assert.equal(snap.characters.find((c: any) => c.id === "rai").state.locationId, "tower", "撤销第 2 个 move 应回到该事件中间态 tower");
    const r1again = await b.call("POST", "/api/scripts/demo-wuhang/events/" + seq + "/ops/1/revert");
    assert.equal(r1again.status, 409, "重复撤销应冲突");
    const r0 = await b.call("POST", "/api/scripts/demo-wuhang/events/" + seq + "/ops/0/revert");
    assert.equal(r0.status, 200, r0.text);
    snap = (await b.call("GET", "/api/scripts/demo-wuhang")).json;
    assert.equal(snap.characters.find((c: any) => c.id === "rai").state.locationId, "dock");
    // 旧 op 被后续事件覆盖 -> 409，不覆盖新值
    const opA = await b.call("POST", "/api/scripts/demo-wuhang/ops", { sceneId: "s1", ops: [{ id: "a", op: { op: "setMood", characterId: "rai", mood: "平静" } }] });
    const seqA = opA.json.event.seq;
    const opB = await b.call("POST", "/api/scripts/demo-wuhang/ops", { sceneId: "s1", ops: [{ id: "b", op: { op: "setMood", characterId: "rai", mood: "暴怒" } }] });
    const conflict = await b.call("POST", "/api/scripts/demo-wuhang/events/" + seqA + "/ops/0/revert");
    assert.equal(conflict.status, 409, conflict.text);
    snap = (await b.call("GET", "/api/scripts/demo-wuhang")).json;
    assert.equal(snap.characters.find((c: any) => c.id === "rai").state.mood, "暴怒", "冲突时不得覆盖后续值");
    // 撤销最新 setMood 后回到 平静
    const seqB = opB.json.event.seq;
    const revB = await b.call("POST", "/api/scripts/demo-wuhang/events/" + seqB + "/ops/0/revert");
    assert.equal(revB.status, 200, revB.text);
    snap = (await b.call("GET", "/api/scripts/demo-wuhang")).json;
    assert.equal(snap.characters.find((c: any) => c.id === "rai").state.mood, "平静");
    // 回滚关系：目标无关系时应生成 removeRelationship 而不是 neutral/0
    const rel = await b.call("POST", "/api/scripts/demo-wuhang/ops", { sceneId: "s1", ops: [{ id: "rel", op: { op: "setRelationship", characterId: "rai", targetId: "mira", stance: "friendly", trust: 10 } }] });
    assert.equal(rel.status, 200, rel.text);
    const rb = await b.call("POST", "/api/scripts/demo-wuhang/rollback", { seq: 0 });
    assert.equal(rb.status, 200, rb.text);
    assert.ok((rb.json.event.operations || []).some((o: any) => o.op && o.op.op === "removeRelationship"));
    snap = (await b.call("GET", "/api/scripts/demo-wuhang")).json;
    assert.deepEqual(snap.characters.find((c: any) => c.id === "rai").state.relationships, []);
    // 删除场次清理孤儿心声
    const blank = await b.call("POST", "/api/scripts", { title: "心声清理", template: "blank" }); const id = blank.json.scriptId;
    const ch = await b.call("POST", "/api/scripts/" + id + "/characters", { name: "我", sceneId: "s1" });
    await b.call("PATCH", "/api/scripts/" + id, { playerCharacterId: ch.json.character.id });
    assert.equal((await b.call("POST", "/api/scripts/" + id + "/monologues", { sceneId: "s1", text: "秘密" })).status, 201);
    assert.equal((await b.call("DELETE", "/api/scripts/" + id + "/scenes/s1")).status, 200);
    assert.equal(b.repo.listMonologues(id, b.repo.getMainBranch(id).id, ch.json.character.id).length, 0);
  } finally { await b.close(); }
});

test("核心 ⑤ retry 原子：失败不改旧回合/旧状态/不写新回合；成功同事务替换；后续事件 409", async () => {
  const b = await boot();
  try {
    const s0 = (await b.call("GET", "/api/scripts/demo-wuhang")).json;
    const old = s0.turns[s0.turns.length - 1]; const events0 = s0.events.length; const turns0 = s0.turns.length;
    const mood0 = s0.characters.find((c: any) => c.id === "rai").state.mood;
    b.setLlm({ name: "fail", async performStage() { throw new Error("主演出失败"); }, async performScribe() { return { operations: [] }; } });
    const failed = await b.call("POST", "/api/scripts/demo-wuhang/turns/" + old.id + "/retry", {});
    assert.equal(failed.status, 200, failed.text);
    assert.equal(failed.json.status, "stage-failed");
    const s1 = (await b.call("GET", "/api/scripts/demo-wuhang")).json;
    assert.equal(s1.turns.length, turns0, "失败不写新回合");
    assert.equal(s1.events.length, events0, "失败不改事件");
    assert.equal(s1.turns.find((t: any) => t.id === old.id).stateResult.status, "ok", "失败不改旧回合");
    assert.equal(s1.characters.find((c: any) => c.id === "rai").state.mood, mood0, "失败不改旧状态");
    assert.equal(s1.turns.filter((t: any) => t.stateResult && t.stateResult.status === "replaced").length, 0);
    // 成功重试
    b.setLlm(storyAdapter("重生成正文", [{ id: "r1", op: { op: "setMood", characterId: "rai", mood: "重生成情绪" }, evidence: "重生成正文" }]));
    const ok = await b.call("POST", "/api/scripts/demo-wuhang/turns/" + old.id + "/retry", { input: "重生成输入" });
    assert.equal(ok.status, 200, ok.text); assert.equal(ok.json.status, "ok");
    const s2 = (await b.call("GET", "/api/scripts/demo-wuhang")).json;
    assert.equal(s2.turns.length, turns0 + 1);
    assert.equal(s2.turns.find((t: any) => t.id === old.id).stateResult.status, "replaced");
    const latest = s2.turns[s2.turns.length - 1];
    assert.equal(latest.input, "重生成输入"); assert.equal(latest.stateResult.status, "ok");
    assert.equal(s2.characters.find((c: any) => c.id === "rai").state.mood, "重生成情绪");
    assert.equal(s2.characters.find((c: any) => c.id === "mira").state.mood, "平静", "旧回合效果被回滚");
    assert.equal(s2.characters.find((c: any) => c.id === "sela").state.mood, "惊惧", "首回合状态保留");
    // 回合后有 user 事件 -> 409，旧状态不变
    await b.call("POST", "/api/scripts/demo-wuhang/ops", { sceneId: "s1", ops: [{ id: "u-late", op: { op: "setMood", characterId: "rai", mood: "用户后续" } }] });
    b.setLlm(storyAdapter("不该写入", []));
    const blocked = await b.call("POST", "/api/scripts/demo-wuhang/turns/" + latest.id + "/retry", {});
    assert.equal(blocked.status, 409, blocked.text);
    const s3 = (await b.call("GET", "/api/scripts/demo-wuhang")).json;
    assert.equal(s3.characters.find((c: any) => c.id === "rai").state.mood, "用户后续");
    assert.equal(s3.turns.length, turns0 + 1);
  } finally { await b.close(); }
});

test("核心 ⑥ recompute：后续 user 事件 409；校验失败不污染；空 blocks 回合被拒；成功事务内重算", async () => {
  const b = await boot();
  try {
    // 1) 后续 user 事件阻止重算
    const s0 = (await b.call("GET", "/api/scripts/demo-wuhang")).json;
    const latest = s0.turns[s0.turns.length - 1];
    await b.call("POST", "/api/scripts/demo-wuhang/ops", { sceneId: "s1", ops: [{ id: "u-late", op: { op: "setMood", characterId: "rai", mood: "用户后续重算" } }] });
    b.setLlm({ name: "good", async performStage() { return { blocks: [] }; }, async performScribe() { return { operations: [] }; } });
    const blocked = await b.call("POST", "/api/scripts/demo-wuhang/turns/" + latest.id + "/recompute", {});
    assert.equal(blocked.status, 409, blocked.text);
    const s1 = (await b.call("GET", "/api/scripts/demo-wuhang")).json;
    assert.equal(s1.characters.find((c: any) => c.id === "rai").state.mood, "用户后续重算");
    // 2) 新上下文：校验失败 422 不改状态；成功重算；空 blocks 失败回合拒绝重算
    await b.close();
    const b2 = await boot();
    try {
      const snap = (await b2.call("GET", "/api/scripts/demo-wuhang")).json;
      const last = snap.turns[snap.turns.length - 1];
      const events0 = snap.events.length; const mood0 = snap.characters.find((c: any) => c.id === "rai").state.mood;
      b2.setLlm({ name: "bad", async performStage() { return { blocks: [] }; }, async performScribe() { return { operations: [{ id: "x", op: { op: "setMood", characterId: "rai", mood: "拒绝" }, evidence: "根本不存在" }] }; } });
      assert.equal((await b2.call("POST", "/api/scripts/demo-wuhang/turns/" + last.id + "/recompute", {})).status, 422);
      let s = (await b2.call("GET", "/api/scripts/demo-wuhang")).json;
      assert.equal(s.events.length, events0); assert.equal(s.characters.find((c: any) => c.id === "rai").state.mood, mood0);
      b2.setLlm(storyAdapter("x", [{ id: "r", op: { op: "setMood", characterId: "rai", mood: "重算成功" }, evidence: "重生成正文" }]));
      // 使用固定证据：需要一个包含证据的正文；修改 blocks 后再重算
      await b2.call("PATCH", "/api/scripts/demo-wuhang/turns/" + last.id, { blocks: [{ kind: "narration", text: "重生成正文" }] });
      b2.setLlm(storyAdapter("x", [{ id: "r", op: { op: "setMood", characterId: "rai", mood: "重算成功" }, evidence: "重生成正文" }]));
      const ok = await b2.call("POST", "/api/scripts/demo-wuhang/turns/" + last.id + "/recompute", {});
      assert.equal(ok.status, 200, ok.text);
      s = (await b2.call("GET", "/api/scripts/demo-wuhang")).json;
      assert.equal(s.characters.find((c: any) => c.id === "rai").state.mood, "重算成功");
      // 失败回合（stage-failed，空 blocks）重算被拒且不写状态
      const failTurn = await b2.call("POST", "/api/scripts/demo-wuhang/turns", { sceneId: "s1", speaker: "director", input: "制造空回合" }, {});
      // 上一步 adapter 是 storyAdapter（会成功），换成失败 adapter 制造 stage-failed
      b2.setLlm({ name: "fail2", async performStage() { throw new Error("stage down"); }, async performScribe() { return { operations: [{ id: "e", op: { op: "setMood", characterId: "rai", mood: "凭空" }, evidence: "任意依据" }] }; } });
      const mkFail = await b2.call("POST", "/api/scripts/demo-wuhang/turns", { sceneId: "s1", speaker: "director", input: "空回合" });
      assert.equal(mkFail.json.status, "stage-failed");
      const failedId = mkFail.json.turn.id;
      const recFail = await b2.call("POST", "/api/scripts/demo-wuhang/turns/" + failedId + "/recompute", {});
      assert.equal(recFail.status, 400, recFail.text);
      const sAfter = (await b2.call("GET", "/api/scripts/demo-wuhang")).json;
      assert.equal(sAfter.characters.find((c: any) => c.id === "rai").state.mood, "重算成功", "空 blocks 不得凭空写状态");
      assert.equal(failTurn.status, 200);
    } finally { await b2.close(); }
  } finally { /* b already closed */ }
});

test("核心 ⑦ 并发：turns idx 不重复、end 只成功一次；migration 重排重复 idx 并建唯一索引", async () => {
  let n = 0;
  const slow: LLMAdapter = {
    name: "slow",
    async performStage() { n++; await sleep(60); return { blocks: [{ kind: "narration", text: "并发旁白" }] as StageBlock[] }; },
    async performScribe() { return { operations: [{ id: "o", op: { op: "setMood", characterId: "rai", mood: "并发情绪" }, evidence: "并发旁白" }] }; },
  };
  const b = await boot(slow);
  try {
    const [r1, r2] = await Promise.all([
      b.call("POST", "/api/scripts/demo-wuhang/turns", { sceneId: "s1", speaker: "director", input: "并发A" }),
      b.call("POST", "/api/scripts/demo-wuhang/turns", { sceneId: "s1", speaker: "director", input: "并发B" }),
    ]);
    assert.equal(r1.status, 200); assert.equal(r2.status, 200);
    assert.equal(r1.json.status, "ok"); assert.equal(r2.json.status, "ok");
    const snap = (await b.call("GET", "/api/scripts/demo-wuhang")).json;
    const idxs = snap.turns.map((t: any) => t.index);
    assert.deepEqual(idxs, [...idxs].sort((a: number, c: number) => a - c));
    assert.equal(new Set(idxs).size, idxs.length, "turns idx 不应重复：" + JSON.stringify(idxs));
    assert.equal(n, 2);
    // 并发结束本场：仅一个 200，一个 400
    const [e1, e2] = await Promise.all([
      b.call("POST", "/api/scripts/demo-wuhang/scenes/s1/end", { decisions: [] }),
      b.call("POST", "/api/scripts/demo-wuhang/scenes/s1/end", { decisions: [] }),
    ]);
    const statuses = [e1.status, e2.status].sort();
    assert.deepEqual(statuses, [200, 400]);
  } finally { await b.close(); }
  // 迁移重排旧重复 idx
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE turns (id TEXT PRIMARY KEY, script_id TEXT NOT NULL, branch_id TEXT NOT NULL, scene_id TEXT NOT NULL, idx INTEGER NOT NULL, speaker TEXT NOT NULL, input TEXT NOT NULL, blocks_json TEXT NOT NULL, manifest_json TEXT, state_result_json TEXT, swipes_json TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL)");
  db.exec("CREATE TABLE branches (id TEXT PRIMARY KEY, script_id TEXT NOT NULL, name TEXT NOT NULL, from_seq INTEGER NOT NULL DEFAULT 0, base_state_json TEXT NOT NULL, created_at TEXT NOT NULL)");
  db.prepare("INSERT INTO turns(id,script_id,branch_id,scene_id,idx,speaker,input,blocks_json,created_at) VALUES(?,?,?,?,?,?,?,?,?)").run("t1", "s", "b", "sc", 2, "director", "a", "[]", "2026-01-01");
  db.prepare("INSERT INTO turns(id,script_id,branch_id,scene_id,idx,speaker,input,blocks_json,created_at) VALUES(?,?,?,?,?,?,?,?,?)").run("t2", "s", "b", "sc", 2, "director", "b", "[]", "2026-01-02");
  db.prepare("INSERT INTO turns(id,script_id,branch_id,scene_id,idx,speaker,input,blocks_json,created_at) VALUES(?,?,?,?,?,?,?,?,?)").run("t3", "s", "b", "sc", 0, "director", "c", "[]", "2026-01-03");
  migrate(db);
  const rows = db.prepare("SELECT id, idx FROM turns WHERE branch_id = ? ORDER BY idx").all("b") as { id: string; idx: number }[];
  assert.deepEqual(rows.map(r => r.idx), [0, 1, 2]);
  assert.deepEqual(rows.map(r => r.id), ["t3", "t1", "t2"]);
  assert.throws(() => { db.prepare("INSERT INTO turns(id,script_id,branch_id,scene_id,idx,speaker,input,blocks_json,created_at) VALUES(?,?,?,?,?,?,?,?,?)").run("t4", "s", "b", "sc", 1, "director", "d", "[]", "2026-01-04"); });
  db.close();
});

test("核心 ⑧ 字段/引用校验、错误码、事务回滚、demo 重复创建、未知错误不泄漏", async () => {
  const b = await boot();
  try {
    // 跨剧本引用
    const blank = await b.call("POST", "/api/scripts", { title: "空白B", template: "blank" }); const idB = blank.json.scriptId;
    const ch = await b.call("POST", "/api/scripts/demo-wuhang/chapters", { title: "演示独有章" }); const chId = ch.json.chapter.id;
    assert.equal((await b.call("POST", "/api/scripts/" + idB + "/scenes", { chapterId: chId, title: "跨章" })).status, 400);
    assert.equal((await b.call("POST", "/api/scripts/" + idB + "/scenes", { chapterId: "c1", title: "跨人", cast: ["rai"] })).status, 400);
    assert.equal((await b.call("POST", "/api/scripts/" + idB + "/scenes", { chapterId: "c1", title: "跨地点", locationId: "dock" })).status, 400);
    assert.equal((await b.call("POST", "/api/scripts/" + idB + "/scenes", { chapterId: "c1", title: "正常" })).status, 201);
    // PATCH 枚举/类型
    assert.equal((await b.call("PATCH", "/api/scripts/demo-wuhang/scenes/s1", { state: "bogus" })).status, 400);
    assert.equal((await b.call("PATCH", "/api/scripts/demo-wuhang/scenes/s1", { order: null })).status, 400);
    assert.equal((await b.call("PATCH", "/api/scripts/demo-wuhang/scenes/s1", { locationId: "不存在" })).status, 400);
    // 线程部分写入回滚
    const beforeThread = (await b.call("GET", "/api/scripts/demo-wuhang")).json.threads.find((t: any) => t.id === "t1");
    const badThread = await b.call("PATCH", "/api/scripts/demo-wuhang/threads/t1", { title: "不应生效", status: "bogus" });
    assert.equal(badThread.status, 400, badThread.text);
    const afterThread = (await b.call("GET", "/api/scripts/demo-wuhang")).json.threads.find((t: any) => t.id === "t1");
    assert.equal(afterThread.title, beforeThread.title, "状态非法的线程 PATCH 不得留下标题改动");
    // 多步写入回滚：分支缺少状态地点时新增人物失败且不残留人物行
    const extraBranch = await b.call("POST", "/api/scripts/" + idB + "/branches", { name: "旧基线", fromSeq: 0 });
    const loc = await b.call("POST", "/api/scripts/" + idB + "/locations", { name: "新地点" }); const locId = loc.json.location.id;
    assert.equal((await b.call("PATCH", "/api/scripts/" + idB + "/scenes/s1", { locationId: locId })).status, 200);
    const addChar = await b.call("POST", "/api/scripts/" + idB + "/characters", { name: "半截人物", sceneId: "s1" }, { "X-Branch-Id": extraBranch.json.branch.id });
    assert.equal(addChar.status, 400, addChar.text);
    const charsB = (await b.call("GET", "/api/scripts/" + idB)).json.characters;
    assert.ok(!charsB.some((c: any) => c.name === "半截人物"), "失败的新增人物应回滚，不残留人物行");
    // 错误码
    assert.equal((await b.call("PATCH", "/api/scripts/demo-wuhang/characters/nope", { name: "x" })).status, 404);
    assert.equal((await b.call("PATCH", "/api/scripts/nope", { title: "x" })).status, 404);
    assert.equal((await b.call("PATCH", "/api/scripts/demo-wuhang/scenes/nope", { title: "x" })).status, 404);
    assert.equal((await b.call("PATCH", "/api/scripts/demo-wuhang/lore/nope", { title: "x" })).status, 404);
    assert.equal((await b.call("PATCH", "/api/scripts/demo-wuhang/facts/f1", { certainty: "abc" })).status, 400);
    assert.equal((await b.call("POST", "/api/scripts/demo-wuhang/ops", { sceneId: "s1", ops: [{ id: "bad", op: { op: "setMood", characterId: "rai", mood: "" } }] })).status, 400);
    assert.equal((await b.call("POST", "/api/scripts/demo-wuhang/rollback", { seq: null })).status, 400);
    assert.equal((await b.call("POST", "/api/scripts/demo-wuhang/turns/x/swipe/apply", { index: null })).status, 400);
    // 默认 demo 模板重复创建 -> 201 新 id
    const d1 = await b.call("POST", "/api/scripts", {});
    const d2 = await b.call("POST", "/api/scripts", {});
    assert.equal(d1.status, 201, d1.text); assert.equal(d2.status, 201, d2.text);
    assert.notEqual(d1.json.scriptId, "demo-wuhang"); assert.notEqual(d2.json.scriptId, d1.json.scriptId);
    // 未知内部错误不泄漏原始消息
    const orig = b.repo.updateScriptMeta.bind(b.repo);
    (b.repo as any).updateScriptMeta = () => { throw new Error("SECRET_SQL_DETAIL"); };
    const internal = await b.call("PATCH", "/api/scripts/demo-wuhang", { title: "触发内部错误" });
    (b.repo as any).updateScriptMeta = orig;
    assert.equal(internal.status, 500); assert.equal(internal.json.error, "服务器内部错误");
  } finally { await b.close(); }
});

test("核心 ⑨ swipe apply 校验块；strict 模式 swipe 逐角色隔离；API key 不落库；LLM 错误脱敏", async () => {
  const calls: { strictId?: string; systemText: string }[] = [];
  const swipeAdapter: LLMAdapter = {
    name: "swipe-strict",
    async performStage(req) {
      calls.push({ strictId: req.strictCharacterId, systemText: req.systemText });
      if (req.strictCharacterId) return { blocks: [{ kind: "dialogue", characterId: req.strictCharacterId, text: "备选-" + req.strictCharacterId }] };
      return { blocks: [{ kind: "narration", text: "主备选旁白" }, { kind: "dialogue", characterId: "mira", text: "主演出非法保留的台词" }] };
    },
    async performScribe() { return { operations: [] }; },
    async performSummary() { return { text: "摘要" }; },
  };
  const b = await boot(swipeAdapter);
  try {
    const snap = (await b.call("GET", "/api/scripts/demo-wuhang")).json; const last = snap.turns[snap.turns.length - 1];
    await b.call("PUT", "/api/settings/strict", { enabled: true });
    const sw = await b.call("POST", "/api/scripts/demo-wuhang/turns/" + last.id + "/swipe", {});
    assert.equal(sw.status, 200, sw.text);
    const blocks: StageBlock[] = sw.json.swipe;
    assert.ok(blocks.some(x => x.kind === "narration" && x.text === "主备选旁白"));
    assert.ok(!blocks.some(x => x.kind === "dialogue" && x.text.includes("非法保留")), "strict 主演出 dialogue 应被丢弃");
    const dialogueChars = blocks.filter(x => x.kind === "dialogue").map(x => x.kind === "dialogue" ? x.characterId : "");
    assert.deepEqual(dialogueChars.sort(), ["mira", "rai", "sela"], "每个可对白角色应来自各自 strict 调用");
    const strictCalls = calls.filter(c => c.strictId);
    assert.equal(strictCalls.length, 3);
    assert.ok(strictCalls.every(c => !c.systemText.includes("【当前可对白角色")));
    await b.call("PUT", "/api/settings/strict", { enabled: false });
    // 篡改备选为非法块 -> apply 400 且正文不变
    const cur = (await b.call("GET", "/api/scripts/demo-wuhang")).json.turns.find((t: any) => t.id === last.id);
    b.repo.updateTurnBody(last.id, cur.blocks, [[{ kind: "dialogue", characterId: "lao", text: "非法对白" }]]);
    const badApply = await b.call("POST", "/api/scripts/demo-wuhang/turns/" + last.id + "/swipe/apply", { index: 0 });
    assert.equal(badApply.status, 400, badApply.text);
    const after = (await b.call("GET", "/api/scripts/demo-wuhang")).json.turns.find((t: any) => t.id === last.id);
    assert.deepEqual(after.blocks, cur.blocks, "非法备选不得应用");
    // API key 仅内存
    const secret = "sk-core-secret-12345";
    const put = await b.call("PUT", "/api/settings/model", { apiKey: secret, baseUrl: "http://127.0.0.1:3425/v1", temperature: 0.4 });
    assert.equal(put.status, 200); assert.equal(put.json.hasApiKey, true); assert.equal("apiKey" in put.json, false);
    const row = b.db.prepare("SELECT value_json FROM settings WHERE key = 'model'").get() as { value_json: string };
    assert.equal("apiKey" in JSON.parse(row.value_json), false, "API key 不得写入 SQLite");
    assert.equal(getModelSettings(b.repo).apiKey, secret, "本次进程内有效");
    const put2 = await b.call("PUT", "/api/settings/model", { baseUrl: "http://127.0.0.1:3425/v1" });
    assert.equal(put2.json.hasApiKey, true);
    // 旧库残留 apiKey 被忽略且保存时剔除
    const db2 = openDatabase(":memory:"); const repo2 = new Repo(db2); repo2.setSetting("model", { baseUrl: "http://127.0.0.1:3425/v1", apiKey: "old-stored-key", temperature: 0.5 });
    assert.notEqual(getModelSettings(repo2).apiKey, "old-stored-key");
    saveModelSettings(repo2, { temperature: 0.6 });
    const row2 = db2.prepare("SELECT value_json FROM settings WHERE key = 'model'").get() as { value_json: string };
    assert.equal("apiKey" in JSON.parse(row2.value_json), false);
    db2.close();
  } finally { await b.close(); }

  // LLM 错误体脱敏与读取上限 / strict 空 blocks 合法
  const seenRequests: any[] = [];
  const mock = http.createServer((req, res) => {
    let body = ""; req.on("data", c => body += c); req.on("end", () => {
      seenRequests.push(body);
      if (req.url && req.url.includes("/error")) { res.writeHead(500, { "Content-Type": "text/plain" }); res.end(("failed key sk-core-secret-12345 " + "x".repeat(5000))); return; }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content: "{\"blocks\":[]}" } }] }));
    });
  });
  await new Promise<void>(r => mock.listen(0, "127.0.0.1", r));
  const maddr = mock.address(); const mport = typeof maddr === "object" && maddr ? maddr.port : 0;
  try {
    const adapter = openAIAdapter({ baseUrl: "http://127.0.0.1:" + mport + "/v1", apiKey: "sk-core-secret-12345", stageModel: "m", scribeModel: "m" });
    const baseReq: any = { script: { title: "t", premise: "", style: "", narratorTone: "", rules: [] }, scene: { title: "s", cast: ["rai"], locationId: "", time: "", mood: "" }, systemText: "sys", userInput: "hi", speaker: "director", cast: ["rai"], characterNames: { rai: "雷伊" } };
    const strictOut = await adapter.performStage({ ...baseReq, strictCharacterId: "rai" });
    assert.deepEqual(strictOut.blocks, [], "strict 单人空 blocks 应合法为空结果（silent）");
    await assert.rejects(() => adapter.performStage({ ...baseReq }), /不是合法舞台块/);
    // 错误脱敏：密钥与超长错误体不得进入错误消息
    const errAdapter = openAIAdapter({ baseUrl: "http://127.0.0.1:" + mport + "/error", apiKey: "sk-core-secret-12345", stageModel: "m", scribeModel: "m" });
    let msg = "";
    try { await errAdapter.performStage({ ...baseReq }); } catch (e) { msg = String((e as Error).message || ""); }
    assert.ok(msg.includes("LLM HTTP 500"), msg);
    assert.ok(!msg.includes("sk-core-secret-12345"), "错误消息不得包含 API key：" + msg);
    assert.ok(msg.length < 400, "错误消息应截断：" + msg.length);
  } finally { await new Promise<void>(r => mock.close(() => r())); }
});

test("核心 ⑩ SSE 断线取消不写回合并释放锁；inTransaction 深度按 Db 隔离；strict 空结果解析", async () => {
  let sawAbort = false;
  const slow: LLMAdapter = {
    name: "sse-abort",
    async performStage(req, onToken) {
      if (onToken) onToken('{"blocks":[{"kind":"narration","text":"半截');
      await sleep(120);
      if (req.signal && req.signal.aborted) { sawAbort = true; throw new Error("aborted"); }
      return { blocks: [{ kind: "narration", text: "断线后不应写入" }] as StageBlock[] };
    },
    async performScribe() { return { operations: [] }; },
  };
  const b = await boot(slow);
  try {
    const before = (await b.call("GET", "/api/scripts/demo-wuhang")).json;
    await new Promise<void>((resolve) => {
      const req = http.request({ host: "127.0.0.1", port: b.port, method: "POST", path: "/api/scripts/demo-wuhang/turns", headers: { "Content-Type": "application/json", Accept: "text/event-stream" } }, (res) => {
        let killed = false;
        res.on("data", () => { if (!killed) { killed = true; req.destroy(); setTimeout(resolve, 30); } });
        res.on("error", () => {});
      });
      req.on("error", () => {});
      req.end(JSON.stringify({ sceneId: "s1", speaker: "director", input: "SSE 断线" }));
    });
    await sleep(350);
    assert.equal(sawAbort, true, "连接关闭应通过 signal 取消在途 LLM");
    const after = (await b.call("GET", "/api/scripts/demo-wuhang")).json;
    assert.equal(after.turns.length, before.turns.length, "断线回合不得写入");
    assert.equal(after.events.length, before.events.length);
    // 锁应释放，后续回合可正常提交
    b.setLlm(storyAdapter("恢复正文", []));
    const ok = await b.call("POST", "/api/scripts/demo-wuhang/turns", { sceneId: "s1", speaker: "director", input: "恢复" });
    assert.equal(ok.status, 200); assert.equal(ok.json.status, "ok");
  } finally { await b.close(); }
  // inTransaction 深度按 Db 隔离
  const dbA = new DatabaseSync(":memory:"); const dbB = new DatabaseSync(":memory:");
  dbA.exec("CREATE TABLE t (a INTEGER)"); dbB.exec("CREATE TABLE t (a INTEGER)");
  inTransaction(dbA, () => {
    dbA.prepare("INSERT INTO t(a) VALUES (1)").run();
    try { inTransaction(dbB, () => { dbB.prepare("INSERT INTO t(a) VALUES (2)").run(); throw new Error("dbB fail"); }); } catch { /* 内层失败应在 dbB 回滚，不影响 dbA */ }
  });
  assert.equal((dbA.prepare("SELECT COUNT(*) AS n FROM t").get() as { n: number }).n, 1);
  assert.equal((dbB.prepare("SELECT COUNT(*) AS n FROM t").get() as { n: number }).n, 0);
  dbA.close(); dbB.close();
});
