// M4 剧本工坊：纯函数解析 / 校验 / 隔离 / playable 兜底；HTTP 抽卡（JSON + SSE）、重抽保留编辑、校验、发布事务与幂等、.lspkg 往返。
import test from "node:test";
import assert from "node:assert/strict";
import { unzipSync, strFromU8 } from "fflate";
import {
  openDatabase, Repo, seedDemo, createApp, scriptedWorkshopPremiseData, scriptedWorkshopHiddenData, buildWorkshopPremisePrompt, buildWorkshopTruthPrompt,
  drawWorkshopDraft, WorkshopError, savePersona,
} from "../packages/server/src/index.ts";
import type { LLMAdapter, WorkshopPremiseRequest, WorkshopTruthRequest } from "../packages/server/src/llm.ts";
import {
  normalizeWorkshopSeed, normalizePublicDraft, normalizeHiddenDraft, validateWorkshopDraft, detectPublicLeak, enforceWorkshopPlayable,
  buildWorkshopPublicPreview, cloneWorkshopDraft, sanitizeWorkshopHiddenRefs, workshopPublicRefErrors, firstSceneOf, type WorkshopDraft, type WorkshopSeed,
} from "../packages/engine/src/workshop.ts";
import type { Server } from "node:http";

function seedOf(over?: Partial<WorkshopSeed>): WorkshopSeed {
  return { ...normalizeWorkshopSeed({ idea: "海港悬疑", genres: ["海港悬疑"], tones: ["冷峻克制"], rating: "teen", language: "zh" })!, ...(over || {}) };
}
function fixtureDraft(draftId = "wd-test-1"): WorkshopDraft {
  const pub = normalizePublicDraft(scriptedWorkshopPremiseData())!;
  const hidden = normalizeHiddenDraft(scriptedWorkshopHiddenData())!;
  return enforceWorkshopPlayable({ version: 2, draftId, seed: seedOf(), public: pub, hidden });
}
const premiseCalls: WorkshopPremiseRequest[] = [];
const truthCalls: WorkshopTruthRequest[] = [];
let mockPremise: () => Promise<unknown> | unknown = async () => scriptedWorkshopPremiseData();
let mockTruth: () => Promise<unknown> | unknown = async () => scriptedWorkshopHiddenData();
const adapter: LLMAdapter = {
  name: "m4-workshop-mock",
  async performStage() { return { blocks: [{ kind: "narration", text: "测试旁白" }] }; },
  async performScribe() { return { operations: [] }; },
  async performWorkshopPremise(req) { premiseCalls.push(req); return { data: await mockPremise() }; },
  async performWorkshopTruth(req) { truthCalls.push(req); return { data: await mockTruth() }; },
};
async function boot() {
  const db = openDatabase(":memory:"); const repo = new Repo(db); await seedDemo(repo);
  const server: Server = createApp(repo, { makeLlm: () => adapter });
  await new Promise<void>(r => (server as unknown as { listen: (port: number, host: string, cb: () => void) => void }).listen(0, "127.0.0.1", r));
  const addr = server.address(); const port = typeof addr === "object" && addr ? addr.port : 0; const base = "http://127.0.0.1:" + port;
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const h: Record<string, string> = { ...headers }; if (body !== undefined) h["Content-Type"] = "application/json";
    const res = await fetch(base + path, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await res.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* text */ }
    return { status: res.status, json, text };
  };
  const sse = async (path: string, body: unknown) => {
    const res = await fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json", Accept: "text/event-stream" }, body: JSON.stringify(body) });
    const raw = await res.text(); const events: { event: string; data: any }[] = [];
    for (const frame of raw.split("\n\n")) {
      let event = "message"; let dataLine = "";
      for (const line of frame.split("\n")) { if (line.startsWith("event: ")) event = line.slice(7).trim(); else if (line.startsWith("data: ")) dataLine += line.slice(6); }
      if (!dataLine) continue; try { events.push({ event, data: JSON.parse(dataLine) }); } catch { /* skip */ }
    }
    return { status: res.status, events, raw };
  };
  return { db, repo, server, base, call, sse };
}
function cleanup(t: { after: (fn: () => unknown) => void }, server: Server, db: { close: () => void }) {
  t.after(async () => { (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.(); await new Promise<void>(r => server.close(() => r())); db.close(); });
}

test("M4 ① 纯函数：seed / 公开区 / 隐藏区归一化与长度截断、错结构拒绝", () => {
  const s = normalizeWorkshopSeed({ idea: "  " + "x".repeat(600), genres: ["a", "a", "b"], tones: ["t"], rating: "all", language: "en" });
  assert.ok(s); assert.equal(s.idea.length, 500); assert.deepEqual(s.genres, ["a", "b"]); assert.equal(s.length, "one_chapter_one_scene"); assert.equal(s.language, "en");
  assert.equal(normalizeWorkshopSeed({ rating: "adult" }), null); assert.equal(normalizeWorkshopSeed({ genres: [1] }), null); assert.equal(normalizeWorkshopSeed("x"), null);
  const pubRaw = scriptedWorkshopPremiseData() as any;
  const pub = normalizePublicDraft(pubRaw)!;
  assert.equal(pub.cast.length, 3); assert.equal(firstSceneOf(pub)!.locationRef, "l1"); assert.equal(pub.chapters.length, 1); assert.equal(pub.chapters[0]!.scenes.length, 1);
  assert.equal(normalizePublicDraft({ ...pubRaw, cast: pubRaw.cast.slice(0, 2) }), null, "人物 3–5 位");
  assert.equal(normalizePublicDraft({ ...pubRaw, locations: pubRaw.locations.slice(0, 1) }), null, "地点 2–4 个");
  const longTitle = normalizePublicDraft({ ...pubRaw, title: "题".repeat(80), cast: [{ ...pubRaw.cast[0], name: "名".repeat(30) }, ...pubRaw.cast.slice(1)] })!;
  assert.equal(longTitle.title.length, 40); assert.equal(longTitle.cast[0]!.name.length, 20);
  const hiddenRaw = scriptedWorkshopHiddenData() as any;
  const hidden = normalizeHiddenDraft(hiddenRaw)!;
  assert.equal(hidden.facts.length, 2); assert.equal(hidden.secrets[0]!.subjectRef, "c2");
  assert.equal(normalizeHiddenDraft({ facts: [], threads: [] }), null, "至少 1 条隐藏事实");
  const trimmed = normalizeHiddenDraft({ facts: [{ ref: "f1", content: "z".repeat(400), certainty: 2, knownByRefs: ["c2"] }], threads: [], secrets: [], revealPlan: [] })!;
  assert.equal(trimmed.facts[0]!.content.length, 300); assert.equal(trimmed.facts[0]!.certainty, 1);
  // 同一集合内模型重复 ref（如两条都写 f1）自动去重；公开区 duplicate cast ref 触发重试
  const dupHidden = normalizeHiddenDraft({ ...hiddenRaw, facts: [{ ref: "f1", content: "甲", knownByRefs: ["c2"] }, { ref: "f1", content: "乙", knownByRefs: ["c3"] }], threads: [hiddenRaw.threads[0], hiddenRaw.threads[0]], secrets: [] })!;
  assert.deepEqual(dupHidden.facts.map(f => f.ref), ["f1", "f2"]);
  assert.deepEqual(dupHidden.threads.map(t => t.ref), ["t1", "t2"]);
  const dupPubFacts = normalizePublicDraft({ ...pubRaw, starterFacts: [{ ref: "f1", content: "公开甲" }, { ref: "f1", content: "公开乙" }] })!;
  assert.deepEqual(dupPubFacts.starterFacts.map(f => f.ref), ["f1", "f2"]);
  assert.equal(normalizePublicDraft({ ...pubRaw, cast: [pubRaw.cast[0], { ...pubRaw.cast[1], ref: pubRaw.cast[0].ref }, pubRaw.cast[2]] }), null);
});

test("M4 ② 校验与隔离：引用 / 数量 / 长度 / playable 约束；人名地名与公开事实 mask 不误报；真实泄露被拒", () => {
  const d = fixtureDraft();
  const v = validateWorkshopDraft(d, { myCharacterRef: "c1", mode: "immersive" });
  assert.equal(v.ok, true, v.errors.join("；")); assert.equal(v.publicLeak, false); assert.deepEqual(v.warnings, []);
  assert.equal(detectPublicLeak(d), false, "隐藏秘密含角色名白禾、公开简介也含白禾，不应误报");
  // 角色名 / 地点名 / starterFacts 原文同时出现在公开与隐藏两侧：不误报
  const named = cloneWorkshopDraft(d); named.public.cast[1]!.publicBio += " 沈砚认识白禾。"; named.hidden.secrets[0]!.text = "白禾知道账簿被藏在旧钟楼，沈砚也不清楚。";
  assert.equal(detectPublicLeak(named), false, "mask 后不应误报");
  // 隐藏事实原文出现在公开介绍 → 泄露
  const leaked = cloneWorkshopDraft(d); leaked.public.intro += " 真相：" + leaked.hidden.facts[0]!.content;
  assert.equal(detectPublicLeak(leaked), true);
  const lv = validateWorkshopDraft(leaked, {});
  assert.equal(lv.ok, false); assert.equal(lv.publicLeak, true); assert.equal(lv.checks.isolation, false);
  // 隐藏文本大部分被搬进公开字段（≥6 字且覆盖 ≥60%）→ 泄露
  const partial = cloneWorkshopDraft(d); partial.public.intro = "据说" + partial.hidden.facts[1]!.content.slice(0, 10) + "。";
  assert.equal(detectPublicLeak(partial), true, "隐藏事实 10/12 字（≥60%）被搬进公开介绍即泄露");
  // 真实模型回归：长隐藏备注里自然复用公开介绍的一句短描写（8 字 / 全文 ~6%）不判泄露
  const shared = cloneWorkshopDraft(d);
  shared.public.intro = "回龙岭的雨下个不停，岭腰只有一家客栈，老板娘照旧点灯、添水、报房价，一分不多收。";
  shared.hidden.threads[0]!.note = "那是第八间的钥匙。三娘每晚点灯时沿柜台把门牌数到七就停手，报房价一分不多收，却把钥匙摆在台面最顺手的地方。她说不出口。";
  assert.equal(detectPublicLeak(shared), false, "长隐藏文本里复用公开短句不应误报");
  assert.equal(validateWorkshopDraft(shared, {}).ok, true, validateWorkshopDraft(shared, {}).errors.join("；"));
  // 隐藏秘密复述公开人物身份（公开介绍已有）也不误报
  const shared2 = cloneWorkshopDraft(d);
  shared2.public.intro = "南门街的柳三娘是南门第三户的体面人，梳头的手艺比嘴还稳，最近总捧着红布包来当铺。";
  shared2.hidden.secrets[0]!.text = "柳三娘捧红布包来，嘴上说退，心里是想赎，要讨回的是当年当掉的一对嫁妆银镯。她是南门第三户的体面人，丢不起当过的脸。";
  assert.equal(detectPublicLeak(shared2), false);
  // 引用非法
  const badRef = cloneWorkshopDraft(d); firstSceneOf(badRef.public)!.onstageRefs.push("c9");
  const br = validateWorkshopDraft(badRef, {});
  assert.equal(br.ok, false); assert.equal(br.checks.references, false);
  // playable：不得知情
  const badPlayable = cloneWorkshopDraft(d); badPlayable.hidden.facts[0]!.knownByRefs.push("c1");
  const bp = validateWorkshopDraft(badPlayable, {});
  assert.equal(bp.ok, false); assert.ok(bp.errors.some(e => e.includes("可扮演人物不能持有隐藏事实")));
  // playable 可以作为秘密对象（subjectRef），只要不知道秘密
  const subjectPlayable = cloneWorkshopDraft(d); subjectPlayable.hidden.secrets[0]!.subjectRef = "c1"; subjectPlayable.hidden.secrets[0]!.knownByRefs = ["c2"];
  assert.equal(validateWorkshopDraft(subjectPlayable, { myCharacterRef: "c1", mode: "immersive" }).ok, true, "playable 可以是秘密对象");
  // 我的角色必须是 playable；沉浸需要我的角色
  const my = validateWorkshopDraft(d, { myCharacterRef: "c2", mode: "immersive" });
  assert.equal(my.ok, false); assert.ok(my.errors.some(e => e.includes("我的角色必须是可扮演人物")));
  const noMy = validateWorkshopDraft(d, { mode: "immersive" });
  assert.equal(noMy.ok, false); assert.ok(noMy.errors.some(e => e.includes("沉浸剧本必须设置我的角色")));
  // 生成清洗：模型把地点 ref（l1）写进 relatedRefs / knownByRefs 时过滤掉，只保留 cast ref；公开区引用错误可单独识别
  const dirty = cloneWorkshopDraft(fixtureDraft());
  dirty.hidden.threads[0]!.relatedRefs = ["l1", "c1", "l2"];
  dirty.hidden.facts[0]!.knownByRefs = ["c2", "l1"];
  const cleaned = sanitizeWorkshopHiddenRefs(dirty.hidden, dirty.public.cast);
  assert.deepEqual(cleaned.threads[0]!.relatedRefs, ["c1"]);
  assert.deepEqual(cleaned.facts[0]!.knownByRefs, ["c2"]);
  const badPub = cloneWorkshopDraft(fixtureDraft());
  firstSceneOf(badPub.public)!.locationRef = "l9";
  assert.ok(workshopPublicRefErrors(badPub.public).some(e => e.includes("地点引用了不存在的地点")));
  badPub.public.cast[0]!.initialLocationRef = "l9";
  assert.ok(workshopPublicRefErrors(badPub.public).some(e => e.includes("初始位置")));
  // 可达性 warning（非阻断）：无人知道且未被提及
  const orphan = cloneWorkshopDraft(d); orphan.hidden.facts[1]!.knownByRefs = []; orphan.hidden.threads[0]!.note = "与地契无关的备注"; orphan.hidden.secrets[0]!.text = "与地基无关的秘密";
  const ov = validateWorkshopDraft(orphan, {});
  assert.equal(ov.ok, true, ov.errors.join("；")); assert.ok(ov.warnings.some(w => w.includes("f2")), "隐藏事实无人知道 → warning");
  // 禁止重复 ref / 姓名
  const dup = cloneWorkshopDraft(d); dup.public.cast[2]!.ref = dup.public.cast[0]!.ref;
  assert.equal(validateWorkshopDraft(dup, {}).ok, false);
  const dupName = cloneWorkshopDraft(d); dupName.public.cast[2]!.name = dupName.public.cast[0]!.name;
  assert.equal(validateWorkshopDraft(dupName, {}).ok, false);
});

test("M4 ③ playable 确定性兜底与公开预览", () => {
  const d = cloneWorkshopDraft(fixtureDraft());
  // 模型把知情者 c2 标成可扮演、把 c1 标成 false → 兜底改回 c1
  d.public.cast.forEach(c => { c.playable = c.ref === "c2"; });
  const fixed = enforceWorkshopPlayable(d);
  assert.equal(fixed.public.cast.find(c => c.ref === "c1")!.playable, true);
  assert.equal(fixed.public.cast.find(c => c.ref === "c2")!.playable, false, "知情 NPC 不得被标可扮演");
  assert.equal(fixed.public.cast.find(c => c.ref === "c3")!.playable, false);
  // 模型没标任何可扮演 → 取首个 eligible（优先 lead）
  const none = cloneWorkshopDraft(d); none.public.cast.forEach(c => { c.playable = false; });
  const picked = enforceWorkshopPlayable(none);
  assert.equal(picked.public.cast.find(c => c.ref === "c1")!.playable, true);
  // 所有角色都知情 → eligible 为空，校验失败（不伪造可扮演）
  const allKnow = cloneWorkshopDraft(d); allKnow.hidden.facts[0]!.knownByRefs = ["c1", "c2", "c3"];
  const ek = enforceWorkshopPlayable(allKnow);
  assert.equal(ek.public.cast.some(c => c.playable), false);
  assert.equal(validateWorkshopDraft(ek, {}).ok, false);
  // 公开预览不含隐藏字段
  const preview = buildWorkshopPublicPreview(d);
  const text = JSON.stringify(preview);
  assert.ok(!text.includes(d.hidden.facts[0]!.content) && !("hidden" in preview));
  assert.deepEqual(Object.keys(preview).sort(), ["cast", "chapters", "intro", "locations", "narratorTone", "premise", "rules", "starterFacts", "starterLore", "style", "tags", "title"].sort());
  // 提示词：公开 / 隐藏分离、原创、语言、局部重抽 ref 稳定
  const seed = seedOf({ language: "en" });
  const pp = buildWorkshopPremisePrompt({ seed, currentPublic: d.public, section: "cast" });
  assert.ok(pp.system.includes("只输出一个 JSON 对象") && pp.system.includes("原创") && pp.system.includes("绝不得出现隐藏事实") && pp.system.includes("playable"));
  assert.ok(pp.system.includes("局部重抽") && pp.system.includes("ref 必须与现有草案完全相同"));
  assert.ok(pp.system.includes("English") && pp.user.includes("灵感种子"));
  const tp = buildWorkshopTruthPrompt({ seed, publicDraft: d.public, currentHidden: d.hidden, section: "hidden" });
  assert.ok(tp.system.includes("subjectRef 是秘密关于谁") && tp.system.includes("不得包含任何 playable=true") && tp.system.includes("knownByRefs") && tp.system.includes("English"));
  assert.ok(tp.user.includes(d.public.title) && tp.user.includes("现有隐藏草案"));
  // 重抽方向输入：作为写作方向提示进入提示词，但不改变隔离 / 引用 / 格式规则
  const pd = buildWorkshopPremisePrompt({ seed, currentPublic: d.public, section: "public", direction: "更克制，少一些对白" });
  assert.ok(pd.system.includes("【用户微调方向】更克制，少一些对白") && pd.system.includes("仍必须严格遵守上面的 JSON 格式、数量、长度、公开 / 隐藏隔离与引用规则"));
  const td = buildWorkshopTruthPrompt({ seed, publicDraft: d.public, currentHidden: d.hidden, section: "hidden", direction: "加强悬念" });
  assert.ok(td.system.includes("【用户微调方向】加强悬念") && td.system.includes("不得改变输出结构"));
});

test("M4 ④ HTTP 抽卡（JSON + SSE）、重试、校验失败不落库；缺适配器 501", async (t) => {
  const { db, repo, server, call, sse } = await boot(); cleanup(t, server, db as never);
  premiseCalls.length = 0; truthCalls.length = 0;
  mockPremise = async () => scriptedWorkshopPremiseData(); mockTruth = async () => scriptedWorkshopHiddenData();
  const before = repo.listScripts().length;
  // 非流式 JSON
  const r = await call("POST", "/api/workshop/draw", { seed: { idea: "海港悬疑", genres: ["海港悬疑"], tones: ["冷峻克制"], rating: "teen", language: "zh" } });
  assert.equal(r.status, 200, r.text);
  assert.ok(String(r.json.draft.draftId).startsWith("wd-"));
  assert.equal(r.json.draft.public.cast.find((c: any) => c.ref === "c1").playable, true);
  assert.equal(r.json.draft.public.cast.find((c: any) => c.ref === "c2").playable, false);
  assert.equal(premiseCalls.length, 1); assert.equal(truthCalls.length, 1);
  assert.equal(premiseCalls[0]!.seed.idea, "海港悬疑"); assert.ok(truthCalls[0]!.publicDraft.title.includes("退潮钟楼"));
  assert.equal(repo.listScripts().length, before, "抽卡不写正式库");
  // 指定模型：透传到两次调用；非法模型被拒
  const withModel = await call("POST", "/api/workshop/draw", { seed: {}, model: "custom/model-x" });
  assert.equal(withModel.status, 200, withModel.text);
  assert.equal(premiseCalls[premiseCalls.length - 1]!.model, "custom/model-x");
  assert.equal(truthCalls[truthCalls.length - 1]!.model, "custom/model-x");
  assert.equal((await call("POST", "/api/workshop/draw", { seed: {}, model: "bad model!" })).status, 400);
  // SSE：phase 顺序 + draft
  const sr = await sse("/api/workshop/draw", { seed: {} });
  assert.equal(sr.status, 200);
  const phases = sr.events.filter(e => e.event === "phase").map(e => e.data.phase);
  assert.deepEqual(phases, ["understand", "premise", "truth", "validate", "done"]);
  const draftEvent = sr.events.find(e => e.event === "draft");
  assert.ok(draftEvent && draftEvent.data.draft.public.title);
  // 公开区第一次抛错，重试后成功 → 只重试公开区一次（隐藏区 1 次）
  let pAttempt = 0; mockPremise = async () => { pAttempt++; if (pAttempt === 1) throw new Error("模拟公开区失败"); return scriptedWorkshopPremiseData(); };
  premiseCalls.length = 0; truthCalls.length = 0;
  const retry = await call("POST", "/api/workshop/draw", { seed: {} });
  assert.equal(retry.status, 200, retry.text); assert.equal(premiseCalls.length, 2); assert.equal(truthCalls.length, 1);
  // 公开区一直非法 → 422
  mockPremise = async () => ({ title: "只有标题" });
  const badPub = await call("POST", "/api/workshop/draw", { seed: {} });
  assert.equal(badPub.status, 422, badPub.text); assert.ok(badPub.json.error.includes("公开引子"));
  // 公开区泄露隐藏事实 → 重试隐藏区仍失败 → 422
  const leakedPub = { ...(scriptedWorkshopPremiseData() as any) };
  leakedPub.intro = "真相：" + (scriptedWorkshopHiddenData() as any).facts[0].content;
  mockPremise = async () => leakedPub; mockTruth = async () => scriptedWorkshopHiddenData();
  const leak = await call("POST", "/api/workshop/draw", { seed: {} });
  assert.equal(leak.status, 422, leak.text); assert.ok(leak.json.error.includes("隔离") || leak.json.error.includes("校验"), leak.text);
  assert.equal((await call("POST", "/api/workshop/draw", { seed: { rating: "bad" } })).status, 400);
  assert.equal(repo.listScripts().length, before, "失败抽卡不写库");
  // 缺少工坊方法 → 501
  const minimal: LLMAdapter = { name: "minimal", async performStage() { return { blocks: [] }; }, async performScribe() { return { operations: [] }; } };
  await assert.rejects(() => drawWorkshopDraft(repo, minimal, seedOf()), (e: unknown) => e instanceof WorkshopError && e.status === 501);
});

test("M4 ⑤ 重抽：单区替换、已编辑字段（locks）保留、隐藏区按项锁定、基线语义；非法草案 400", async (t) => {
  const { db, server, call } = await boot(); cleanup(t, server, db as never);
  mockPremise = async () => scriptedWorkshopPremiseData(); mockTruth = async () => scriptedWorkshopHiddenData();
  const base = cloneWorkshopDraft(fixtureDraft("wd-redraw-1"));
  // 重抽公开引子：title 已编辑（locked），premise 未编辑 → 用新生成值
  const edited = cloneWorkshopDraft(base); edited.public.title = "我改过的标题"; edited.public.premise = "我改过的前提";
  const newPremise = { ...(scriptedWorkshopPremiseData() as any), title: "新生成的标题", premise: "新生成的前提" };
  mockPremise = async () => newPremise; mockTruth = async () => scriptedWorkshopHiddenData();
  const r1 = await call("POST", "/api/workshop/redraw", { draft: edited, section: "public", locks: ["public.title"] });
  assert.equal(r1.status, 200, r1.text);
  assert.equal(r1.json.draft.public.title, "我改过的标题", "已编辑标题保留");
  assert.equal(r1.json.draft.public.premise, "新生成的前提", "未编辑前提更新");
  assert.deepEqual(r1.json.draft.public.cast, base.public.cast, "重抽公开引子不动人物");
  assert.deepEqual(r1.json.draft.hidden, base.hidden, "重抽公开引子不动隐藏区");
  // 重抽人物：锁定 c1 的 publicBio（按 ref+字段路径），其他字段更新
  const castEdit = cloneWorkshopDraft(base); castEdit.public.cast[0]!.publicBio = "我改过的简介";
  const newCastData = scriptedWorkshopPremiseData() as any;
  newCastData.cast[0].publicBio = "新简介应被锁定覆盖"; newCastData.cast[0].name = "沈砚新"; newCastData.cast[0].role = "新身份";
  mockPremise = async () => newCastData;
  const r2 = await call("POST", "/api/workshop/redraw", { draft: castEdit, section: "cast", locks: ["public.cast.0.publicBio"] });
  assert.equal(r2.status, 200, r2.text);
  assert.equal(r2.json.draft.public.cast[0].publicBio, "我改过的简介");
  assert.equal(r2.json.draft.public.cast[0].name, "沈砚新", "未编辑字段更新");
  assert.equal(r2.json.draft.public.cast[0].ref, "c1", "ref 稳定");
  assert.equal(r2.json.draft.public.title, base.public.title, "重抽人物不动公开标题");
  // 重抽隐藏区：锁定 f1（已编辑整项），其余用新生成
  const hiddenEdit = cloneWorkshopDraft(base); hiddenEdit.hidden.facts[0]!.content = "我改过的隐藏事实";
  const newHidden = scriptedWorkshopHiddenData() as any;
  newHidden.facts[0].content = "新生成的事实一"; newHidden.facts[1].content = "新生成的事实二";
  mockTruth = async () => newHidden;
  const r3 = await call("POST", "/api/workshop/redraw", { draft: hiddenEdit, section: "hidden", locks: ["hidden.facts.0"] });
  assert.equal(r3.status, 200, r3.text);
  assert.equal(r3.json.draft.hidden.facts[0].content, "我改过的隐藏事实", "锁定的隐藏事实保留");
  assert.equal(r3.json.draft.hidden.facts[1].content, "新生成的事实二", "未锁定条目更新");
  assert.equal(r3.json.draft.public.title, base.public.title, "重抽隐藏区不动公开区");
  // 非法草案 / 未知分区 / 非法锁
  const broken = cloneWorkshopDraft(base); broken.public.cast = [];
  assert.equal((await call("POST", "/api/workshop/redraw", { draft: broken, section: "public", locks: [] })).status, 400);
  assert.equal((await call("POST", "/api/workshop/redraw", { draft: base, section: "nope", locks: [] })).status, 400);
  const r4 = await call("POST", "/api/workshop/redraw", { draft: base, section: "public", locks: [123, "public.title", "x".repeat(120)] });
  assert.equal(r4.status, 200, r4.text);
  // 重抽指定模型透传
  premiseCalls.length = 0;
  const r5 = await call("POST", "/api/workshop/redraw", { draft: base, section: "public", locks: [], model: "custom/redraw-model" });
  assert.equal(r5.status, 200, r5.text);
  assert.equal(premiseCalls[0]!.model, "custom/redraw-model");
  // 重抽方向（可选）：公开区 → premise 请求；隐藏区 → truth 请求；空 / 超长 / 非字符串校验
  premiseCalls.length = 0; truthCalls.length = 0;
  const r6 = await call("POST", "/api/workshop/redraw", { draft: base, section: "public", locks: [], direction: "  更克制，少对白  " });
  assert.equal(r6.status, 200, r6.text);
  assert.equal(premiseCalls[0]!.direction, "更克制，少对白");
  const r7 = await call("POST", "/api/workshop/redraw", { draft: base, section: "hidden", locks: [], direction: "加强悬念" });
  assert.equal(r7.status, 200, r7.text);
  assert.equal(truthCalls[0]!.direction, "加强悬念");
  assert.equal((await call("POST", "/api/workshop/redraw", { draft: base, section: "public", locks: [], direction: 123 })).status, 400);
  assert.equal((await call("POST", "/api/workshop/redraw", { draft: base, section: "public", locks: [], direction: "x".repeat(301) })).status, 400);
  premiseCalls.length = 0;
  const r8 = await call("POST", "/api/workshop/redraw", { draft: base, section: "public", locks: [], direction: "   " });
  assert.equal(r8.status, 200, r8.text); assert.equal(premiseCalls[0]!.direction, undefined);
});

test("M4 ⑥ 校验端点 + 发布事务：1 章 1 场、knows / privateNotes / 来源 / 0 回合 0 事件；幂等；失败不落库", async (t) => {
  const { db, repo, server, call } = await boot(); cleanup(t, server, db as never);
  const draft = fixtureDraft("wd-publish-1");
  const val = await call("POST", "/api/workshop/validate", { draft, myCharacterRef: "c1", mode: "immersive" });
  assert.equal(val.status, 200, val.text); assert.equal(val.json.ok, true); assert.equal(val.json.publicLeak, false);
  assert.deepEqual(val.json.checks, { isolation: true, references: true, scene: true, cast: true, knowledge: true, arc: true });
  const badVal = await call("POST", "/api/workshop/validate", { draft, myCharacterRef: "c2", mode: "immersive" });
  assert.equal(badVal.json.ok, false); assert.equal(badVal.json.checks.cast, false);
  const before = repo.listScripts().length;
  // 发布校验失败：不产生剧本
  const tampered = cloneWorkshopDraft(draft); tampered.public.intro += tampered.hidden.facts[0]!.content;
  const rej = await call("POST", "/api/workshop/publish", { draft: tampered, myCharacterRef: "c1", mode: "immersive" });
  assert.equal(rej.status, 422, rej.text); assert.equal(repo.listScripts().length, before);
  assert.equal((await call("POST", "/api/workshop/publish", { draft, myCharacterRef: null, mode: "immersive" })).status, 400);
  assert.equal((await call("POST", "/api/workshop/publish", { draft, myCharacterRef: "c2", mode: "immersive" })).status, 422);
  assert.equal(repo.listScripts().length, before);
  // 正常发布
  const pub = await call("POST", "/api/workshop/publish", { draft, myCharacterRef: "c1", mode: "immersive" });
  assert.equal(pub.status, 201, pub.text);
  const scriptId = pub.json.scriptId;
  assert.ok(pub.json.branchId && pub.json.firstChapterId && pub.json.firstSceneId);
  assert.equal(repo.listScripts().length, before + 1);
  const snap = (await call("GET", "/api/scripts/" + scriptId)).json;
  assert.equal(snap.script.title, "（脚本化）退潮钟楼");
  assert.equal(snap.script.source, "workshop"); assert.deepEqual(snap.script.tags, ["海港", "悬疑"]);
  assert.equal(snap.script.mode, "immersive");
  assert.equal(snap.script.workshop.draftId, "wd-publish-1");
  assert.ok(snap.script.playerCharacterId && snap.script.playerCharacterId !== "c1", "发布映射为正式 id");
  assert.equal(snap.chapters.length, 1); assert.equal(snap.scenes.length, 1);
  assert.equal(snap.turns.length, 0, "0 回合"); assert.equal(snap.events.length, 0, "0 事件");
  assert.equal(snap.locations.length, 2); assert.equal(snap.lore.length, 1); assert.equal(snap.threads.length, 1);
  assert.equal(snap.facts.length, 3, "公开事实 1 + 隐藏事实 2");
  assert.equal(snap.characters.length, 3);
  const myChar = snap.characters.find((c: any) => c.id === snap.script.playerCharacterId);
  const npc = snap.characters.find((c: any) => c.name === "白禾");
  const npc2 = snap.characters.find((c: any) => c.name === "陆晚舟");
  const factByText = (txt: string) => snap.facts.find((f: any) => f.content.includes(txt));
  const f0 = factByText("潮水退去后"); const f1 = factByText("账簿被藏在"); const f2 = factByText("地基下埋着");
  assert.ok(f0 && f1 && f2);
  for (const c of snap.characters) assert.ok(c.state.knows.includes(f0.id), "所有 cast 初始 knows 含公开事实：" + c.name);
  assert.ok(myChar.state.knows.includes(f0.id) && !myChar.state.knows.includes(f1.id) && !myChar.state.knows.includes(f2.id), "玩家初始不含隐藏事实");
  assert.ok(npc.state.knows.includes(f1.id)); assert.ok(npc2.state.knows.includes(f2.id));
  assert.ok(String(npc.profile.privateNotes || "").includes("白禾知道账簿的下落"), "秘密写入 subject 的 privateNotes");
  assert.ok(!String(npc.profile.description || "").includes("账簿的下落"), "公开简介不泄露秘密");
  for (const c of snap.characters) assert.ok(!String(c.profile.privateNotes || "").includes("玩家") || c === npc);
  assert.ok(snap.scenes[0].cast.includes(myChar.id) && snap.scenes[0].cast.includes(npc.id));
  assert.equal(snap.scenes[0].state, "open"); assert.equal(snap.chapters[0].state, "open");
  // 幂等：同 draftId 再次发布 → 200 同 scriptId，不新增
  const again = await call("POST", "/api/workshop/publish", { draft, myCharacterRef: "c1", mode: "immersive" });
  assert.equal(again.status, 200, again.text); assert.equal(again.json.scriptId, scriptId);
  assert.equal(repo.listScripts().length, before + 1);
  // 不设我的角色 + 导演模式 → 201 director；发布携带模型记入 workshop 元数据
  const draft2 = fixtureDraft("wd-publish-2");
  const pubDir = await call("POST", "/api/workshop/publish", { draft: draft2, myCharacterRef: null, mode: "director", model: "custom/model-y" });
  assert.equal(pubDir.status, 201, pubDir.text);
  const snapDir = (await call("GET", "/api/scripts/" + pubDir.json.scriptId)).json;
  assert.equal(snapDir.script.mode, "director"); assert.equal(snapDir.script.playerCharacterId, undefined);
  assert.equal(snapDir.script.workshop.model, "custom/model-y");
  assert.equal((await call("POST", "/api/workshop/publish", { draft: fixtureDraft("wd-publish-bad"), myCharacterRef: null, mode: "director", model: "bad model!" })).status, 400);
  // PATCH tags / 列表携带
  const pt = await call("PATCH", "/api/scripts/" + scriptId, { tags: ["新标签", "悬疑"] });
  assert.equal(pt.status, 200, pt.text); assert.deepEqual(pt.json.script.tags, ["新标签", "悬疑"]);
  const list = (await call("GET", "/api/scripts")).json.scripts;
  const item = list.find((s: any) => s.id === scriptId);
  assert.equal(item.source, "workshop"); assert.deepEqual(item.tags, ["新标签", "悬疑"]);
  assert.equal((await call("PATCH", "/api/scripts/" + scriptId, { tags: "x" })).status, 400);
});

test("M4 ⑦ .lspkg 往返保留 source / tags / workshop；0 回合导入后可读", async (t) => {
  const { db, server, call, base } = await boot(); cleanup(t, server, db as never);
  const draft = fixtureDraft("wd-pkg-1");
  const pub = await call("POST", "/api/workshop/publish", { draft, myCharacterRef: "c1", mode: "immersive" });
  assert.equal(pub.status, 201, pub.text); const id = pub.json.scriptId;
  const exp = await fetch(base + "/api/scripts/" + id + "/export");
  assert.equal(exp.status, 200);
  const bytes = new Uint8Array(await exp.arrayBuffer());
  const files = unzipSync(bytes);
  const scriptJson = JSON.parse(strFromU8(files["script.json"]!));
  assert.equal(scriptJson.source, "workshop"); assert.deepEqual(scriptJson.tags, ["海港", "悬疑"]);
  assert.equal(scriptJson.workshop.draftId, "wd-pkg-1"); assert.equal(scriptJson.workshop.draftVersion, 2);
  const manifest = JSON.parse(strFromU8(files["manifest.json"]!));
  assert.equal(manifest.source, "workshop");
  const impRes = await fetch(base + "/api/scripts/import/package", { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: Buffer.from(bytes) });
  const impText = await impRes.text(); let imp: any = null; try { imp = JSON.parse(impText); } catch { /* ignore */ }
  assert.equal(impRes.status, 201, impText); const newId = imp.scriptId; assert.ok(newId && newId !== id);
  const snap = (await call("GET", "/api/scripts/" + newId)).json;
  assert.equal(snap.script.source, "workshop"); assert.deepEqual(snap.script.tags, ["海港", "悬疑"]);
  assert.equal(snap.script.workshop.draftId, "wd-pkg-1"); assert.equal(snap.turns.length, 0); assert.equal(snap.events.length, 0);
  assert.equal(snap.characters.length, 3); assert.equal(snap.facts.length, 3); assert.equal(snap.locations.length, 2); assert.equal(snap.lore.length, 1); assert.equal(snap.threads.length, 1);
  assert.equal(snap.scenes.length, 1); assert.equal(snap.chapters.length, 1);
});

test("M4 ⑧ ref 命名空间：公开事实 / 隐藏事实 / 线索 / 秘密同名 ref 不误报，发布映射互不覆盖；同集合内重复仍拒绝", async (t) => {
  const { db, server, call } = await boot(); cleanup(t, server, db as never);
  const draft = fixtureDraft("wd-ref-collision");
  draft.public.starterFacts[0]!.ref = "f1";   // 与隐藏事实 f1 同名
  draft.hidden.threads[0]!.ref = "f1";        // 与事实集合同名
  draft.hidden.secrets[0]!.ref = "f2";        // 与隐藏事实 f2 同名
  const v = validateWorkshopDraft(draft, { myCharacterRef: "c1", mode: "immersive" });
  assert.equal(v.ok, true, v.errors.join("；"));
  // 同一集合内重复 ref 仍被拒绝
  const dupCast = cloneWorkshopDraft(draft); dupCast.public.cast[1]!.ref = "c1";
  assert.equal(validateWorkshopDraft(dupCast, {}).ok, false);
  const dupFact = cloneWorkshopDraft(draft); dupFact.hidden.facts[1]!.ref = "f1";
  const dv = validateWorkshopDraft(dupFact, {});
  assert.equal(dv.ok, false); assert.ok(dv.errors.some(e => e.includes("重复的隐藏事实 ref")));
  // 发布：三类同名 ref 各自映射成不同正式 id，knows / 线索 / 秘密 body 不串
  const pub = await call("POST", "/api/workshop/publish", { draft, myCharacterRef: "c1", mode: "immersive" });
  assert.equal(pub.status, 201, pub.text);
  const snap = (await call("GET", "/api/scripts/" + pub.json.scriptId)).json;
  assert.equal(snap.facts.length, 3); assert.equal(new Set(snap.facts.map((f: any) => f.id)).size, 3);
  const f0 = snap.facts.find((f: any) => f.content.includes("潮水退去后"));
  const f1 = snap.facts.find((f: any) => f.content.includes("账簿被藏在"));
  const f2 = snap.facts.find((f: any) => f.content.includes("地基下埋着"));
  assert.ok(f0 && f1 && f2); assert.notEqual(f0.id, f1.id); assert.notEqual(f1.id, f2.id);
  const my = snap.characters.find((c: any) => c.id === snap.script.playerCharacterId);
  const npc = snap.characters.find((c: any) => c.name === "白禾");
  assert.ok(my.state.knows.includes(f0.id) && !my.state.knows.includes(f1.id) && !my.state.knows.includes(f2.id), "玩家只知公开事实（同名 ref 不串到隐藏事实）");
  assert.ok(npc.state.knows.includes(f0.id) && npc.state.knows.includes(f1.id) && !npc.state.knows.includes(f2.id));
  assert.ok(String(npc.profile.privateNotes || "").includes("白禾知道账簿的下落"));
  assert.equal(snap.threads.length, 1); assert.ok(snap.threads[0].title.includes("失踪的账簿"));
  assert.equal(new Set(snap.characters.map((c: any) => c.id)).size, 3);
  assert.ok(snap.scenes[0].cast.includes(my.id) && snap.scenes[0].cast.includes(npc.id));
});

test("M4 ⑨ {{USER}} 占位符：使用用户档案名字替换提示词并创建可选（playable）角色；缺失名字 / 过长拒绝；兜底补齐；重抽方向生效", async (t) => {
  const { db, repo, server, call } = await boot(); cleanup(t, server, db as never);
  const personaRes = await call("PUT", "/api/settings/persona", { name: "阿澈", catchphrase: "别急，先看潮水" });
  assert.equal(personaRes.status, 200, personaRes.text);
  // 提示词层：明确要求创建 playable 用户角色，隐藏区不得让其知情
  const pp = buildWorkshopPremisePrompt({ seed: seedOf(), userName: "阿澈" });
  assert.ok(pp.system.includes("阿澈") && pp.system.includes("playable=true") && pp.system.includes("onstageRefs"));
  const tp = buildWorkshopTruthPrompt({ seed: seedOf(), publicDraft: fixtureDraft().public, userName: "阿澈" });
  assert.ok(tp.system.includes("阿澈") && tp.system.includes("knownByRefs") && tp.system.includes("绝不能"));
  // 抽卡：{{USER}} 替换为档案名字；模型未按要求生成角色时兜底追加可扮演角色并加入第一场
  premiseCalls.length = 0; truthCalls.length = 0;
  mockPremise = async () => scriptedWorkshopPremiseData(); mockTruth = async () => scriptedWorkshopHiddenData();
  const r = await call("POST", "/api/workshop/draw", { seed: { idea: "让 {{USER}} 去调查退潮钟声", language: "zh" } });
  assert.equal(r.status, 200, r.text);
  assert.ok(!premiseCalls[0]!.seed.idea.includes("{{USER}}") && premiseCalls[0]!.seed.idea.includes("阿澈"), "念头占位符替换为档案名字");
  assert.equal(premiseCalls[0]!.userName, "阿澈"); assert.equal(truthCalls[0]!.userName, "阿澈");
  assert.ok(r.json.draft.seed.idea.includes("阿澈"));
  const userChar = r.json.draft.public.cast.find((c: any) => c.name === "阿澈");
  assert.ok(userChar, "兜底创建用户角色"); assert.equal(userChar.playable, true);
  assert.ok(firstSceneOf(r.json.draft.public)!.onstageRefs.includes(userChar.ref), "用户角色第一场初始在场");
  assert.ok(r.json.draft.public.cast.length <= 5);
  assert.ok(!r.json.draft.hidden.facts.some((f: any) => f.knownByRefs.includes(userChar.ref)), "用户角色不持有隐藏事实");
  assert.ok(!r.json.draft.hidden.secrets.some((s: any) => s.knownByRefs.includes(userChar.ref)), "用户角色不知晓秘密");
  assert.ok(String(userChar.publicBio).includes("别急，先看潮水"), "兜底简介使用 persona 字段");
  // 大小写 / 空格变体也识别
  premiseCalls.length = 0;
  const rVar = await call("POST", "/api/workshop/draw", { seed: { idea: "{{ user }} 推门进来" } });
  assert.equal(rVar.status, 200, rVar.text); assert.equal(premiseCalls[0]!.userName, "阿澈");
  // 重抽方向含 {{USER}}：公开/人物/场次重抽替换并确保创建可扮演角色
  const base = cloneWorkshopDraft(fixtureDraft("wd-user-redraw"));
  assert.equal(base.public.cast.some(c => c.name === "阿澈"), false);
  premiseCalls.length = 0; truthCalls.length = 0;
  mockPremise = async () => scriptedWorkshopPremiseData(); mockTruth = async () => scriptedWorkshopHiddenData();
  const rd = await call("POST", "/api/workshop/redraw", { draft: base, section: "cast", locks: [], direction: "让 {{USER}} 作为主角登场" });
  assert.equal(rd.status, 200, rd.text);
  assert.equal(premiseCalls[0]!.userName, "阿澈"); assert.ok((premiseCalls[0]!.direction || "").includes("阿澈") && !(premiseCalls[0]!.direction || "").includes("{{USER}}"));
  const rdChar = rd.json.draft.public.cast.find((c: any) => c.name === "阿澈");
  assert.ok(rdChar && rdChar.playable === true && firstSceneOf(rd.json.draft.public)!.onstageRefs.includes(rdChar.ref));
  const rdHidden = await call("POST", "/api/workshop/redraw", { draft: rd.json.draft, section: "hidden", locks: [], direction: "让 {{USER}} 更显眼" });
  assert.equal(rdHidden.status, 200, rdHidden.text);
  assert.ok((truthCalls[truthCalls.length - 1]!.direction || "").includes("阿澈") && truthCalls[truthCalls.length - 1]!.userName === "阿澈");
  // 未设置用户档案名字 / 名字过长 → 400，不调用模型
  savePersona(repo, { name: "" });
  premiseCalls.length = 0;
  const noName = await call("POST", "/api/workshop/draw", { seed: { idea: "让 {{USER}} 来" } });
  assert.equal(noName.status, 400, noName.text); assert.ok(noName.json.error.includes("用户档案"));
  assert.equal(premiseCalls.length, 0, "缺少名字时不调用模型");
  savePersona(repo, { name: "名".repeat(30) });
  const tooLong = await call("POST", "/api/workshop/draw", { seed: { idea: "让 {{USER}} 来" } });
  assert.equal(tooLong.status, 400, tooLong.text); assert.ok(tooLong.json.error.includes("过长"));
  // 不含占位符时不读取 / 不注入用户名
  savePersona(repo, { name: "阿澈" });
  premiseCalls.length = 0;
  const plain = await call("POST", "/api/workshop/draw", { seed: { idea: "普通海港故事" } });
  assert.equal(plain.status, 200, plain.text); assert.equal(premiseCalls[0]!.userName, undefined);
  assert.equal(plain.json.draft.public.cast[0].name, "沈砚", "无占位符时不强行加入 persona 角色");
});
