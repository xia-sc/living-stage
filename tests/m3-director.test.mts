// M3-A 动态章节导演：收尾建议（只建议 / 缓存冷却 / 每场上限）与下一场 / 下一章草案（引用校验、可编辑、重抽不覆盖已编辑草案、确认落库带 origin=generated）。
import test from "node:test";
import assert from "node:assert/strict";
import { openDatabase, Repo, seedDemo, createApp, buildWrapHintPrompt, buildDraftPrompt, parseDirectorJson, parseWrapHint, resetWrapHintCache, exportScriptPackage, importScriptPackage } from "../packages/server/src/index.ts";
import { demoInput } from "../packages/server/src/demo.ts";
import type { LLMAdapter, SummaryRequest, WrapHintRequest, DirectorDraftRequest } from "../packages/server/src/llm.ts";
import type { Server } from "node:http";

const wrapCalls: WrapHintRequest[] = [];
const draftCalls: DirectorDraftRequest[] = [];
const summaryCalls: SummaryRequest[] = [];
let mockHint: { ready: boolean; reason: string; evidence?: string } = { ready: true, reason: "目标已达成，可以收尾", evidence: "我已经拿到账本" };
let mockWrapFail = false;
let mockDraft: unknown = null;
const adapter: LLMAdapter = {
  name: "m3-director-mock",
  async performStage() { return { blocks: [{ kind: "narration", text: "测试旁白" }] }; },
  async performScribe() { return { operations: [] }; },
  async performSummary(req) {
    summaryCalls.push(req);
    if (req.kind === "scene") return { text: "场摘要（第三方）：旧码头线索渐明" };
    if (req.kind === "chapter") return { text: "章摘要（第三方）：第一章结束" };
    return { text: "前情摘要（第三方）" };
  },
  async performWrapHint(req) { wrapCalls.push(req); if (mockWrapFail) throw new Error("模拟失败"); return { ...mockHint }; },
  async performDraft(req) { draftCalls.push(req); return { draft: mockDraft }; },
};
async function boot() {
  const db = openDatabase(":memory:"); const repo = new Repo(db); await seedDemo(repo);
  const server: Server = createApp(repo, { makeLlm: () => adapter });
  await new Promise<void>(r => (server as unknown as { listen: (port: number, host: string, cb: () => void) => void }).listen(0, "127.0.0.1", r));
  const addr = server.address(); const port = typeof addr === "object" && addr ? addr.port : 0; const base = "http://127.0.0.1:" + port;
  const call = async (method: string, path: string, body?: unknown) => {
    const headers: Record<string, string> = {}; if (body !== undefined) headers["Content-Type"] = "application/json";
    const res = await fetch(base + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await res.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* text */ }
    return { status: res.status, json, text };
  };
  return { db, repo, server, call };
}
function cleanup(t: { after: (fn: () => unknown) => void }, server: Server, db: { close: () => void }) {
  t.after(async () => { (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.(); await new Promise<void>(r => server.close(() => r())); db.close(); });
}
async function addTurn(call: (m: string, p: string, b?: unknown) => Promise<{ status: number; json: any; text: string }>, sceneId: string, input: string) {
  const r = await call("POST", "/api/scripts/demo-wuhang/turns", { sceneId, speaker: "director", input });
  assert.equal(r.status, 200, r.text); return r;
}

test("M3-A ① 收尾建议 / 草案提示词与解析：只建议不替用户结束、JSON 容错、ready 必须布尔、超长截断", () => {
  const script = demoInput().meta; const scene = { ...demoInput().scenes![0]!, scriptId: "demo-wuhang", order: 0, state: "open", summary: "" } as any;
  const wh = buildWrapHintPrompt({ script: script as any, scene, turnsText: "我把账本从地窖里取了出来。", openThreads: ["失踪的账本"] });
  assert.ok(wh.system.includes("只输出一个 JSON 对象") && wh.system.includes("不得替用户结束本场"), "只建议、不替用户结束");
  assert.ok(wh.system.includes("ready") && wh.system.includes("reason") && wh.system.includes("evidence"));
  assert.ok(wh.user.includes("雾港谜案") && wh.user.includes("旧码头") && wh.user.includes("接近灯塔") && wh.user.includes("失踪的账本") && wh.user.includes("我把账本从地窖里取了出来。"), "提示包含剧本 / 本场 / 线索 / 正文");
  const fenced = "```json\n" + JSON.stringify({ ready: true, reason: "目标达成，可以收尾", evidence: "账本已取回" }) + "\n```";
  assert.deepEqual(parseWrapHint(fenced), { ready: true, reason: "目标达成，可以收尾", evidence: "账本已取回" }, "容忍代码块与前后文字");
  assert.equal(parseWrapHint({ ready: "yes", reason: "x" }), null, "ready 必须是布尔值");
  assert.equal(parseWrapHint({ ready: true, reason: "  " }), null, "reason 不能为空");
  assert.equal(parseDirectorJson("[1,2]"), null); assert.equal(parseDirectorJson("not json"), null);
  assert.deepEqual(parseDirectorJson("说明文字 ```json\n{\"title\":\"x\"}\n``` 尾注"), { title: "x" });
  const longHint = parseWrapHint({ ready: false, reason: "理".repeat(300), evidence: "据".repeat(400) })!;
  assert.equal(longHint.reason.length, 200); assert.equal(longHint.evidence!.length, 300);
  const req = { kind: "scene" as const, script: script as any, contextText: "【前情摘要（M2）】\n场摘要：旧码头线索渐明", chapters: [{ id: "c1", title: "第一章 · 雾港" }], locations: [{ id: "dock", name: "旧码头" }], characters: [{ id: "rai", name: "雷伊", tier: "lead", lifecycle: "active" }], baseChapterId: "c1" };
  const dp = buildDraftPrompt(req);
  assert.ok(dp.system.includes("只能引用给出的 id") && dp.system.includes("不得编造不存在的章节 / 地点 / 人物 id"), "草案只允许引用已有 id");
  assert.ok(dp.system.includes("chapterId 必须从已有章节 id 中选") && dp.system.includes("locationId 从已有地点 id 中选") && dp.system.includes("cast 只能使用已有 character id"), "输出格式含引用约束");
  assert.ok(dp.system.includes("只是建议") && dp.system.includes("确认后才落库"), "草案需用户确认");
  assert.ok(dp.user.includes("建议章：c1") && dp.user.includes("c1=第一章 · 雾港") && dp.user.includes("dock=旧码头") && dp.user.includes("rai=雷伊(lead,active)") && dp.user.includes("【前情摘要（M2）】"), "提示带上下文与候选 id");
  const cp = buildDraftPrompt({ ...req, kind: "chapter", contextText: "x" });
  assert.ok(cp.system.includes("生成『下一章』草案") && cp.system.includes("synopsis") && !cp.user.includes("建议章："), "章草案格式与场草案区分");
});

test("M3-A ② 本场收尾建议：只建议不结束不写库；同回合缓存、新回合才再评估、每场上限 3 次；已结束 400；LLM 失败不污染缓存", async (t) => {
  const { db, repo, server, call } = await boot(); cleanup(t, server, db as never);
  wrapCalls.length = 0; mockWrapFail = false; mockHint = { ready: true, reason: "目标基本达成，可以考虑收尾", evidence: "账本已经拿到" };
  assert.equal((await call("POST", "/api/scripts/demo-wuhang/scenes/s2/wrap-hint", {})).status, 400, "本场还没有可用回合 → 400");
  await addTurn(call, "s1", "我走向灯塔地窖。");
  const snapBefore = (await call("GET", "/api/scripts/demo-wuhang")).json;
  const turnsBefore = snapBefore.turns.length; const eventsBefore = repo.listEvents(repo.getMainBranch("demo-wuhang").id).length;
  const r1 = await call("POST", "/api/scripts/demo-wuhang/scenes/s1/wrap-hint", {});
  assert.equal(r1.status, 200, r1.text);
  assert.equal(r1.json.cached, false); assert.equal(r1.json.count, 1); assert.equal(r1.json.maxHints, 3);
  assert.equal(r1.json.hint.ready, true); assert.equal(r1.json.hint.reason, "目标基本达成，可以考虑收尾"); assert.equal(r1.json.hint.evidence, "账本已经拿到");
  assert.equal(wrapCalls.length, 1); assert.ok(wrapCalls[0]!.turnsText.includes("我走向灯塔地窖"), "提示带本场正文"); assert.ok(wrapCalls[0]!.openThreads.includes("失踪的账本"), "提示带未结线索");
  const snapAfterHint = (await call("GET", "/api/scripts/demo-wuhang")).json;
  assert.equal(snapAfterHint.turns.length, turnsBefore, "收尾建议不写回合");
  assert.equal(repo.listEvents(repo.getMainBranch("demo-wuhang").id).length, eventsBefore, "收尾建议不写事件");
  assert.equal(snapAfterHint.scenes.find((s: any) => s.id === "s1").state, "open", "只建议，不自动结束本场");
  const r2 = await call("POST", "/api/scripts/demo-wuhang/scenes/s1/wrap-hint", {});
  assert.equal(r2.status, 200); assert.equal(r2.json.cached, true); assert.equal(r2.json.count, 1); assert.equal(wrapCalls.length, 1, "同回合冷却复用缓存，不调用 LLM");
  assert.ok(typeof r2.json.cooldown === "string" && r2.json.cooldown.includes("新回合"));
  await addTurn(call, "s1", "我把账本收进外套。");
  const r3 = await call("POST", "/api/scripts/demo-wuhang/scenes/s1/wrap-hint", {});
  assert.equal(r3.json.cached, false); assert.equal(r3.json.count, 2); assert.equal(wrapCalls.length, 2, "新回合后再次评估");
  await addTurn(call, "s1", "我们准备离开码头。");
  const r4 = await call("POST", "/api/scripts/demo-wuhang/scenes/s1/wrap-hint", {});
  assert.equal(r4.json.count, 3); assert.equal(r4.json.limitReached, false); assert.equal(wrapCalls.length, 3);
  mockHint = { ready: true, reason: "不应再次调用", evidence: "x" };
  await addTurn(call, "s1", "最后一回合。");
  const r5 = await call("POST", "/api/scripts/demo-wuhang/scenes/s1/wrap-hint", {});
  assert.equal(r5.status, 200); assert.equal(r5.json.cached, true); assert.equal(r5.json.limitReached, true); assert.equal(r5.json.count, 3);
  assert.equal(wrapCalls.length, 3, "每场上限 3 次：超出返回缓存不调用 LLM");
  assert.equal(r5.json.hint.reason, "目标基本达成，可以考虑收尾", "缓存的是上限前的旧建议");
  assert.ok(r5.json.cooldown.includes("最多"));
  await addTurn(call, "s2", "我下到潮汐线以下。");
  mockWrapFail = true;
  const fail = await call("POST", "/api/scripts/demo-wuhang/scenes/s2/wrap-hint", {});
  assert.equal(fail.status, 502, fail.text);
  mockWrapFail = false; mockHint = { ready: false, reason: "还需要继续调查", evidence: "锁的划痕还没查明" };
  const ok2 = await call("POST", "/api/scripts/demo-wuhang/scenes/s2/wrap-hint", {});
  assert.equal(ok2.status, 200, ok2.text); assert.equal(ok2.json.cached, false); assert.equal(ok2.json.count, 1, "失败不占次数 / 不写缓存"); assert.equal(ok2.json.hint.ready, false);
  const end = await call("POST", "/api/scripts/demo-wuhang/scenes/s1/end", { decisions: [] });
  assert.equal(end.status, 200, end.text);
  const ended = await call("POST", "/api/scripts/demo-wuhang/scenes/s1/wrap-hint", {});
  assert.equal(ended.status, 400, "已结束的本场不再评估收尾");
  resetWrapHintCache(repo);
});

test("M3-A ③ 下一场草案：未结束不可生成；生成不入章场 / 事件；引用校验；编辑保留；重抽不覆盖已编辑；确认落库 origin=generated 且重开已结束章；废弃；打包保留 origin", async (t) => {
  const { db, repo, server, call } = await boot(); cleanup(t, server, db as never);
  draftCalls.length = 0; summaryCalls.length = 0;
  const s0 = (await call("GET", "/api/scripts/demo-wuhang")).json;
  assert.equal(s0.chapters.find((c: any) => c.id === "c1").origin, "manual", "种子章来源 manual");
  assert.equal(s0.scenes.find((s: any) => s.id === "s1").origin, "manual", "种子场来源 manual");
  assert.equal((await call("POST", "/api/scripts/demo-wuhang/director/drafts/scene", {})).status, 400, "没有已结束场次时被拒");
  assert.equal((await call("POST", "/api/scripts/demo-wuhang/director/drafts/scene", { baseSceneId: "s1" })).status, 400, "基准场尚未结束时被拒");
  await addTurn(call, "s1", "我撬开了地窖门。");
  const ended = await call("POST", "/api/scripts/demo-wuhang/scenes/s1/end", { decisions: [] });
  assert.equal(ended.status, 200, ended.text);
  const snapDone = (await call("GET", "/api/scripts/demo-wuhang")).json;
  assert.equal(snapDone.scenes.find((s: any) => s.id === "s1").state, "done");
  const turnsBefore = snapDone.turns.length; const eventsBefore = repo.listEvents(repo.getMainBranch("demo-wuhang").id).length;
  mockDraft = { title: "灯塔地窖", chapterId: "c1", locationId: "dock", time: "凌晨", mood: "紧张", goal: "取回失踪的账本", entryCondition: "账本仍在地窖", exitCondition: "带着账本离开", cast: ["rai"], ensemble: ["海雾", "值夜人"] };
  const gen = await call("POST", "/api/scripts/demo-wuhang/director/drafts/scene", {});
  assert.equal(gen.status, 201, gen.text);
  const d1 = gen.json.draft;
  assert.equal(d1.kind, "scene"); assert.equal(d1.status, "draft"); assert.equal(d1.edited, false); assert.equal(d1.payload.title, "灯塔地窖"); assert.deepEqual(d1.payload.cast, ["rai"]);
  assert.equal(draftCalls.length, 1); assert.equal(draftCalls[0]!.kind, "scene"); assert.equal(draftCalls[0]!.baseChapterId, "c1");
  const ctx = draftCalls[0]!.contextText;
  assert.ok(ctx.includes("【前情摘要（M2）】") && ctx.includes("场摘要（第三方）：旧码头线索渐明"), "上下文含 M2 摘要");
  assert.ok(ctx.includes("账本藏在灯塔地窖") && ctx.includes("钥匙是钟楼的") && ctx.includes("门锁被换过"), "上下文含关键事实");
  assert.ok(ctx.includes("失踪的账本[open]") && ctx.includes("账本藏在灯塔地窖；钥匙却在钟楼。"), "上下文含线索状态与备注");
  assert.ok(ctx.includes("雷伊(rai)") && ctx.includes("旧码头") && ctx.includes("s1=旧码头[done]") && ctx.includes("c1=第一章 · 雾港[open/manual]"), "上下文含人物 / 章场列表");
  assert.ok(ctx.includes("已结束场次：第一章 · 雾港 / 旧码头"), "上下文标明基准场次");
  const snapAfterGen = (await call("GET", "/api/scripts/demo-wuhang")).json;
  assert.equal(snapAfterGen.scenes.length, 2, "草案不创建场次"); assert.equal(snapAfterGen.chapters.length, 2, "草案不创建章节");
  assert.equal(snapAfterGen.turns.length, turnsBefore, "草案不写回合"); assert.equal(repo.listEvents(repo.getMainBranch("demo-wuhang").id).length, eventsBefore, "草案不写事件");
  const list1 = await call("GET", "/api/scripts/demo-wuhang/director/drafts");
  assert.equal(list1.json.drafts.length, 1); assert.equal(list1.json.drafts[0].id, d1.id);
  const patchedPayload = { ...d1.payload, title: "灯塔地窖 · 改", goal: "取回账本", entrance: "忽略", cast: ["rai", "mira"] };
  const patched = await call("PATCH", "/api/scripts/demo-wuhang/director/drafts/" + d1.id, { payload: patchedPayload });
  assert.equal(patched.status, 200, patched.text);
  assert.equal(patched.json.draft.edited, true); assert.equal(patched.json.draft.payload.title, "灯塔地窖 · 改"); assert.deepEqual(patched.json.draft.payload.cast, ["rai", "mira"]);
  assert.equal(Object.prototype.hasOwnProperty.call(patched.json.draft.payload, "entrance"), false, "未定义字段被丢弃");
  assert.equal((await call("PATCH", "/api/scripts/demo-wuhang/director/drafts/" + d1.id, { payload: { ...patched.json.draft.payload, chapterId: "ghost" } })).status, 400, "不存在的章被拒");
  assert.equal((await call("PATCH", "/api/scripts/demo-wuhang/director/drafts/" + d1.id, { payload: { ...patched.json.draft.payload, locationId: "ghost" } })).status, 400, "不存在的地点被拒");
  assert.equal((await call("PATCH", "/api/scripts/demo-wuhang/director/drafts/" + d1.id, { payload: { ...patched.json.draft.payload, cast: ["ghost"] } })).status, 400, "不存在的人物被拒");
  assert.equal((await call("PATCH", "/api/scripts/demo-wuhang/director/drafts/" + d1.id, { payload: { ...patched.json.draft.payload, title: "" } })).status, 400, "空标题被拒");
  assert.equal((await call("GET", "/api/scripts/demo-wuhang/director/drafts")).json.drafts.find((d: any) => d.id === d1.id).payload.title, "灯塔地窖 · 改", "非法编辑不改内容");
  mockDraft = { title: "地窖深处", chapterId: "c1", locationId: "dock", time: "凌晨", mood: "压迫", goal: "打开暗门", entryCondition: "", exitCondition: "", cast: ["rai"], ensemble: [] };
  const redo = await call("POST", "/api/scripts/demo-wuhang/director/drafts/scene", { baseSceneId: "s1" });
  assert.equal(redo.status, 201, redo.text);
  const d2 = redo.json.draft; assert.notEqual(d2.id, d1.id, "已编辑草案不被重抽覆盖");
  const list2 = (await call("GET", "/api/scripts/demo-wuhang/director/drafts")).json.drafts;
  assert.equal(list2.length, 2);
  const oldStill = list2.find((d: any) => d.id === d1.id);
  assert.ok(oldStill && oldStill.edited && oldStill.payload.title === "灯塔地窖 · 改", "旧草案与用户修改保留");
  assert.equal(d2.edited, false); assert.equal(d2.payload.title, "地窖深处"); assert.equal(draftCalls[1]!.baseChapterId, "c1");
  mockDraft = { title: "幽灵码头", chapterId: "c1", locationId: "atlantis", time: "", mood: "", goal: "", entryCondition: "", exitCondition: "", cast: [], ensemble: [] };
  const bad = await call("POST", "/api/scripts/demo-wuhang/director/drafts/scene", {});
  assert.equal(bad.status, 502, bad.text); assert.ok(bad.text.includes("引用校验"));
  assert.equal((await call("GET", "/api/scripts/demo-wuhang/director/drafts")).json.drafts.length, 2, "无效草案不入库");
  assert.equal((await call("PATCH", "/api/scripts/demo-wuhang/chapters/c1", { state: "done" })).status, 200);
  const confirm = await call("POST", "/api/scripts/demo-wuhang/director/drafts/" + d1.id + "/confirm", {});
  assert.equal(confirm.status, 200, confirm.text);
  const newScene = confirm.json.scene;
  assert.ok(newScene && newScene.title === "灯塔地窖 · 改" && newScene.goal === "取回账本");
  assert.equal(newScene.origin, "generated"); assert.deepEqual(newScene.cast, ["rai", "mira"]); assert.equal(newScene.entryCondition, "账本仍在地窖"); assert.equal(newScene.exitCondition, "带着账本离开");
  assert.equal(confirm.json.draft.status, "confirmed"); assert.equal(confirm.json.chapter, undefined);
  const snapAfter = (await call("GET", "/api/scripts/demo-wuhang")).json;
  const c1After = snapAfter.chapters.find((c: any) => c.id === "c1");
  assert.equal(c1After.state, "open", "已结束的所属章在确认新场后重新打开"); assert.equal(c1After.origin, "manual", "既有章来源不变");
  assert.equal(snapAfter.scenes.find((s: any) => s.id === "s1").state, "done", "旧场保持 done");
  assert.equal(snapAfter.scenes.length, 3); assert.equal(snapAfter.scenes.find((s: any) => s.id === newScene.id).origin, "generated");
  assert.equal(snapAfter.turns.length, turnsBefore, "确认场草案不写回合"); assert.equal(repo.listEvents(repo.getMainBranch("demo-wuhang").id).length, eventsBefore, "确认场草案不写事件");
  assert.deepEqual((await call("GET", "/api/scripts/demo-wuhang/director/drafts")).json.drafts.map((d: any) => d.id), [d2.id], "已确认草案退出 active 列表");
  assert.equal((await call("POST", "/api/scripts/demo-wuhang/director/drafts/" + d1.id + "/confirm", {})).status, 404, "已确认草案不能重复确认");
  const disc = await call("POST", "/api/scripts/demo-wuhang/director/drafts/" + d2.id + "/discard", {});
  assert.equal(disc.status, 200, disc.text); assert.equal(disc.json.ok, true);
  assert.equal((await call("GET", "/api/scripts/demo-wuhang/director/drafts")).json.drafts.length, 0);
  assert.equal((await call("POST", "/api/scripts/demo-wuhang/director/drafts/" + d2.id + "/confirm", {})).status, 404, "废弃草案不能确认");
  assert.equal((await call("POST", "/api/scripts/demo-wuhang/director/drafts/" + d2.id + "/discard", {})).status, 404);
  assert.equal((await call("GET", "/api/scripts/demo-wuhang")).json.scenes.length, 3, "废弃不创建场次");
  const pkg = exportScriptPackage(repo, "demo-wuhang");
  const imp = importScriptPackage(repo, pkg);
  const impSnap = await call("GET", "/api/scripts/" + encodeURIComponent(imp.scriptId));
  const impNew = impSnap.json.scenes.find((s: any) => s.title === "灯塔地窖 · 改");
  assert.equal(impNew.origin, "generated", ".lspkg 往返保留场次 origin");
  assert.equal(impSnap.json.chapters.find((c: any) => c.id === "c1").origin, "manual", ".lspkg 往返保留手动章 origin");
});

test("M3-A ④ 下一章草案：生成不入库；可编辑；引用校验；重抽保留已编辑；确认追加章 origin=generated；废弃 / 404 / 非法 502", async (t) => {
  const { db, repo, server, call } = await boot(); cleanup(t, server, db as never);
  draftCalls.length = 0;
  const eventsBefore = repo.listEvents(repo.getMainBranch("demo-wuhang").id).length;
  mockDraft = { title: "第三章 · 归港", goal: "带着账本离开雾港", synopsis: "天亮之前，所有线索汇合在码头。" };
  const gen = await call("POST", "/api/scripts/demo-wuhang/director/drafts/chapter", {});
  assert.equal(gen.status, 201, gen.text);
  const d1 = gen.json.draft; assert.equal(d1.kind, "chapter"); assert.equal(d1.edited, false);
  assert.equal(d1.payload.title, "第三章 · 归港"); assert.equal(d1.payload.goal, "带着账本离开雾港"); assert.equal(d1.payload.synopsis, "天亮之前，所有线索汇合在码头。");
  assert.equal(draftCalls.length, 1); assert.equal(draftCalls[0]!.kind, "chapter"); assert.equal(draftCalls[0]!.baseChapterId, undefined);
  const ctx = draftCalls[0]!.contextText;
  assert.ok(ctx.includes("【前情摘要（M2）】") && ctx.includes("【关键事实】") && ctx.includes("【线索】") && ctx.includes("【人物状态】") && ctx.includes("【现有章节】") && ctx.includes("c2=第二章 · 退潮[open/manual]"), "上下文含前情 / 事实 / 线索 / 人物 / 章节");
  assert.equal((await call("GET", "/api/scripts/demo-wuhang")).json.chapters.length, 2, "章草案不创建章节");
  assert.equal(repo.listEvents(repo.getMainBranch("demo-wuhang").id).length, eventsBefore);
  assert.equal((await call("PATCH", "/api/scripts/demo-wuhang/director/drafts/" + d1.id, { payload: { title: "" } })).status, 400, "空标题被拒");
  const edited = await call("PATCH", "/api/scripts/demo-wuhang/director/drafts/" + d1.id, { payload: { title: "第三章 · 归港（改）", goal: "离开雾港", synopsis: "新梗概" } });
  assert.equal(edited.status, 200, edited.text); assert.equal(edited.json.draft.edited, true); assert.equal(edited.json.draft.payload.title, "第三章 · 归港（改）");
  mockDraft = { title: "第三章 · 新稿", goal: "g", synopsis: "s" };
  const redo = await call("POST", "/api/scripts/demo-wuhang/director/drafts/chapter", {});
  assert.equal(redo.status, 201, redo.text);
  const d2 = redo.json.draft; assert.notEqual(d2.id, d1.id);
  const list = (await call("GET", "/api/scripts/demo-wuhang/director/drafts")).json.drafts;
  assert.equal(list.length, 2);
  assert.ok(list.some((d: any) => d.id === d1.id && d.edited && d.payload.title === "第三章 · 归港（改）"), "已编辑章草案保留");
  const redo2 = await call("POST", "/api/scripts/demo-wuhang/director/drafts/chapter", {});
  assert.equal(redo2.status, 201); assert.equal(redo2.json.draft.id, d2.id, "未编辑草案可被重抽覆盖");
  const confirm = await call("POST", "/api/scripts/demo-wuhang/director/drafts/" + d1.id + "/confirm", {});
  assert.equal(confirm.status, 200, confirm.text);
  const ch = confirm.json.chapter;
  assert.equal(ch.title, "第三章 · 归港（改）"); assert.equal(ch.origin, "generated"); assert.equal(ch.goal, "离开雾港"); assert.equal(ch.synopsis, "新梗概");
  assert.equal(confirm.json.scene, undefined); assert.equal(confirm.json.draft.status, "confirmed");
  const snap2 = (await call("GET", "/api/scripts/demo-wuhang")).json;
  assert.equal(snap2.chapters.length, 3);
  const lastCh = snap2.chapters[snap2.chapters.length - 1];
  assert.equal(lastCh.title, "第三章 · 归港（改）"); assert.equal(lastCh.origin, "generated");
  assert.equal((await call("POST", "/api/scripts/demo-wuhang/director/drafts/" + d1.id + "/confirm", {})).status, 404);
  const disc = await call("POST", "/api/scripts/demo-wuhang/director/drafts/" + d2.id + "/discard", {});
  assert.equal(disc.status, 200, disc.text);
  assert.equal((await call("GET", "/api/scripts/demo-wuhang/director/drafts")).json.drafts.length, 0);
  assert.equal((await call("GET", "/api/scripts/demo-wuhang")).json.chapters.length, 3, "废弃不新增章");
  mockDraft = { title: "", goal: "x", synopsis: "y" };
  const bad = await call("POST", "/api/scripts/demo-wuhang/director/drafts/chapter", {});
  assert.equal(bad.status, 502, bad.text);
});
