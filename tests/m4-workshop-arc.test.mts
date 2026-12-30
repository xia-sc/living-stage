// M4 剧本工坊 · 两章完整弧光：v2 chapters[] 纯函数 / 校验 / 重抽锁 / 3 次调用与阶段重试 / 发布 2 章 N 场 / .lspkg 往返。
import test from "node:test";
import assert from "node:assert/strict";
import { unzipSync, strFromU8 } from "fflate";
import {
  openDatabase, Repo, seedDemo, createApp, scriptedWorkshopPremiseData, scriptedWorkshopChaptersData, scriptedWorkshopHiddenData,
  buildWorkshopPremisePrompt, buildWorkshopTruthPrompt, buildWorkshopScenesPrompt, drawWorkshopDraft, WorkshopError,
} from "../packages/server/src/index.ts";
import type { LLMAdapter, WorkshopPremiseRequest, WorkshopScenesRequest, WorkshopTruthRequest } from "../packages/server/src/llm.ts";
import {
  normalizeWorkshopSeed, normalizePublicDraft, normalizeHiddenDraft, normalizeChaptersDraft, validateWorkshopDraft, detectPublicLeak,
  enforceWorkshopPlayable, buildWorkshopPublicPreview, cloneWorkshopDraft, firstSceneOf,
  type WorkshopDraft, type WorkshopSeed,
} from "../packages/engine/src/workshop.ts";
import type { Server } from "node:http";

function arcSeed(over?: Partial<WorkshopSeed>): WorkshopSeed {
  return { ...normalizeWorkshopSeed({ idea: "海港悬疑", genres: ["海港悬疑"], tones: ["冷峻克制"], rating: "teen", language: "zh", length: "two_chapter_arc" })!, ...(over || {}) };
}
function arcDraft(draftId = "wd-arc-1"): WorkshopDraft {
  const seed = arcSeed();
  const pub = normalizePublicDraft(scriptedWorkshopPremiseData())!;
  const chapters = normalizeChaptersDraft(scriptedWorkshopChaptersData())!;
  pub.chapters = chapters;
  const hidden = normalizeHiddenDraft(scriptedWorkshopHiddenData(true))!;
  return enforceWorkshopPlayable({ version: 2, draftId, seed, public: pub, hidden });
}
const premiseCalls: WorkshopPremiseRequest[] = [];
const scenesCalls: WorkshopScenesRequest[] = [];
const truthCalls: WorkshopTruthRequest[] = [];
let mockPremise: () => Promise<unknown> | unknown = () => scriptedWorkshopPremiseData();
let mockScenes: () => Promise<unknown> | unknown = () => scriptedWorkshopChaptersData();
let mockTruth: () => Promise<unknown> | unknown = () => scriptedWorkshopHiddenData(true);
const adapter: LLMAdapter = {
  name: "m4-arc-mock",
  async performStage() { return { blocks: [{ kind: "narration", text: "测试旁白" }] }; },
  async performScribe() { return { operations: [] }; },
  async performWorkshopPremise(req) { premiseCalls.push(req); return { data: await mockPremise() }; },
  async performWorkshopScenes(req) { scenesCalls.push(req); return { data: await mockScenes() }; },
  async performWorkshopTruth(req) { truthCalls.push(req); return { data: await mockTruth() }; },
};
async function boot(withScenes = true) {
  const db = openDatabase(":memory:"); const repo = new Repo(db); await seedDemo(repo);
  const useAdapter: LLMAdapter = withScenes ? adapter : {
    name: "m4-arc-noscenes",
    async performStage() { return { blocks: [{ kind: "narration", text: "测试旁白" }] }; },
    async performScribe() { return { operations: [] }; },
    async performWorkshopPremise() { return { data: scriptedWorkshopPremiseData() }; },
    async performWorkshopTruth(req) { return { data: scriptedWorkshopHiddenData(req.seed.length === "two_chapter_arc") }; },
  };
  const server: Server = createApp(repo, { makeLlm: () => useAdapter });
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

test("M4 弧光 ① 纯函数：两章归一化 / 结构校验 / 隔离覆盖 chapters 与 ending / playable 第一场兜底", () => {
  assert.equal(normalizeWorkshopSeed({ length: "two_chapter_arc" })!.length, "two_chapter_arc");
  assert.equal(normalizeWorkshopSeed({ length: "three_chapters" }), null);
  const chapters = normalizeChaptersDraft(scriptedWorkshopChaptersData())!;
  assert.equal(chapters.length, 2); assert.deepEqual(chapters.map(c => c.ref), ["ch1", "ch2"]);
  assert.deepEqual(chapters[0]!.scenes.map(s => s.ref), ["s1", "s2"]);
  assert.deepEqual(chapters[1]!.scenes.map(s => s.ref), ["s3", "s4", "s5"]);
  assert.equal(chapters[1]!.scenes[2]!.beat, "resolution");
  // 两章生成：章节数 / 每章场次数不合规 → null
  const badCh = scriptedWorkshopChaptersData() as any;
  assert.equal(normalizeChaptersDraft({ chapters: [badCh.chapters[0]] }), null);
  const oneScene = JSON.parse(JSON.stringify(badCh)); oneScene.chapters[0].scenes = [oneScene.chapters[0].scenes[0]];
  assert.equal(normalizeChaptersDraft(oneScene), null);
  // 有效两章草案
  const d = arcDraft();
  const v = validateWorkshopDraft(d, { myCharacterRef: "c1", mode: "immersive" });
  assert.equal(v.ok, true, v.errors.join("；")); assert.equal(v.publicLeak, false); assert.deepEqual(v.checks, { isolation: true, references: true, scene: true, cast: true, knowledge: true, arc: true });
  assert.equal(firstSceneOf(d.public)!.ref, "s1");
  const preview = buildWorkshopPublicPreview(d);
  assert.ok(!JSON.stringify(preview).includes(d.hidden.ending!.text));
  assert.ok(!JSON.stringify(preview).includes("hidden"));
  // 轻量模式不能有 2 章
  const lightTwo = cloneWorkshopDraft(d); lightTwo.seed.length = "one_chapter_one_scene";
  const lv = validateWorkshopDraft(lightTwo, {});
  assert.equal(lv.ok, false); assert.equal(lv.checks.arc, false);
  // 章标题 / 目标 / 梗概也算公开字段：注入隐藏事实 → 泄露
  const leakChapter = cloneWorkshopDraft(d); leakChapter.public.chapters[0]!.synopsis = leakChapter.hidden.facts[0]!.content;
  assert.equal(detectPublicLeak(leakChapter), true);
  // hidden ending 泄露到公开区
  const leakEnding = cloneWorkshopDraft(d); leakEnding.public.intro = leakEnding.hidden.ending!.text;
  assert.equal(detectPublicLeak(leakEnding), true);
  // 缺 ending / 终章 beat 不合规 / revealPlan 场 ref 不存在
  const noEnding = cloneWorkshopDraft(d); delete noEnding.hidden.ending;
  const ne = validateWorkshopDraft(noEnding, {}); assert.equal(ne.ok, false); assert.equal(ne.checks.arc, false);
  const badBeat = cloneWorkshopDraft(d); badBeat.public.chapters[1]!.scenes[2]!.beat = "turn";
  const bb = validateWorkshopDraft(badBeat, {}); assert.equal(bb.ok, false); assert.equal(bb.checks.arc, false);
  const badReveal = cloneWorkshopDraft(d); badReveal.hidden.revealPlan[0]!.sceneRef = "s9";
  const br = validateWorkshopDraft(badReveal, {}); assert.equal(br.ok, false); assert.ok(br.errors.some(e => e.includes("不存在的场")));
  // 第一场没有任何 playable 在场 → 错误；enforce 兜底自动把 playable 加入第一场
  const noPlayableOnstage = cloneWorkshopDraft(d); noPlayableOnstage.public.chapters[0]!.scenes[0]!.onstageRefs = ["c2"];
  const np = validateWorkshopDraft(noPlayableOnstage, {});
  assert.equal(np.ok, false); assert.ok(np.errors.some(e => e.includes("第一场至少需要 1 位可扮演人物")));
  const fixed = enforceWorkshopPlayable(noPlayableOnstage);
  assert.ok(firstSceneOf(fixed.public)!.onstageRefs.some(r => fixed.public.cast.some(c => c.ref === r && c.playable)), "enforce 自动把可扮演角色加入第一场");
  assert.equal(validateWorkshopDraft(fixed, {}).ok, true, validateWorkshopDraft(fixed, {}).errors.join("；"));
  // 隐藏 ending 可达性 warning
  const orphanEnding = cloneWorkshopDraft(d);
  orphanEnding.hidden.ending = { text: "与既有隐藏事实线索完全无关的另一个结局走向，用来触发可达性提示。" };
  const oe = validateWorkshopDraft(orphanEnding, {});
  assert.equal(oe.ok, true, oe.errors.join("；")); assert.ok(oe.warnings.some(w => w.includes("终局真相")));
  // 提示词包含两章结构 / 章节场次 / ending 要求
  const pp = buildWorkshopPremisePrompt({ seed: arcSeed() });
  assert.ok(pp.system.includes("两章完整弧光"));
  const sp = buildWorkshopScenesPrompt({ seed: arcSeed(), publicDraft: d.public });
  assert.ok(sp.system.includes("恰好 2 章") && sp.system.includes("2–3 场") && sp.system.includes("resolution") && sp.system.includes("章节 ref 固定 ch1 / ch2"));
  assert.ok(sp.user.includes(d.public.cast[0]!.ref) && sp.user.includes(d.public.locations[0]!.ref));
  const tp = buildWorkshopTruthPrompt({ seed: arcSeed(), publicDraft: d.public });
  assert.ok(tp.system.includes("hidden.ending") && tp.system.includes("chapterRef") && tp.system.includes("ending"));
});

test("M4 弧光 ② HTTP 抽卡：3 次调用 / SSE 阶段顺序 / 缺 scenes 适配器 501 / 阶段重试", async (t) => {
  const { db, repo, server, call, sse } = await boot(); cleanup(t, server, db as never);
  premiseCalls.length = 0; scenesCalls.length = 0; truthCalls.length = 0;
  mockPremise = () => scriptedWorkshopPremiseData(); mockScenes = () => scriptedWorkshopChaptersData(); mockTruth = () => scriptedWorkshopHiddenData(true);
  const before = repo.listScripts().length;
  const r = await call("POST", "/api/workshop/draw", { seed: arcSeed() });
  assert.equal(r.status, 200, r.text);
  assert.equal(premiseCalls.length, 1); assert.equal(scenesCalls.length, 1); assert.equal(truthCalls.length, 1);
  assert.equal(r.json.draft.version, 2); assert.equal(r.json.draft.seed.length, "two_chapter_arc");
  assert.equal(r.json.draft.public.chapters.length, 2);
  assert.equal(r.json.draft.public.chapters[0].scenes.length + r.json.draft.public.chapters[1].scenes.length, 5);
  assert.equal(r.json.draft.hidden.ending.text.includes("地契"), true);
  assert.equal(repo.listScripts().length, before, "抽卡不写库");
  const sr = await sse("/api/workshop/draw", { seed: arcSeed() });
  assert.equal(sr.status, 200);
  const phases = sr.events.filter(e => e.event === "phase").map(e => e.data.phase);
  assert.deepEqual(phases, ["understand", "premise", "scenes", "truth", "validate", "done"]);
  assert.ok(sr.events.some(e => e.event === "draft" && e.data.draft.public.chapters.length === 2));
  // 章节阶段失败重试：第一次返回 1 章（非法）→ 重试第 2 次成功，公开/隐藏各只 1 次
  let sAttempt = 0; mockScenes = () => { sAttempt++; return sAttempt === 1 ? { chapters: [(scriptedWorkshopChaptersData() as any).chapters[0]] } : scriptedWorkshopChaptersData(); };
  premiseCalls.length = 0; scenesCalls.length = 0; truthCalls.length = 0;
  const retry = await call("POST", "/api/workshop/draw", { seed: arcSeed() });
  assert.equal(retry.status, 200, retry.text); assert.equal(premiseCalls.length, 1); assert.equal(scenesCalls.length, 2); assert.equal(truthCalls.length, 1);
  // 隐藏区失败重试 1 次成功
  let tAttempt = 0; mockScenes = () => scriptedWorkshopChaptersData(); mockTruth = () => { tAttempt++; if (tAttempt === 1) throw new Error("模拟隐藏区失败"); return scriptedWorkshopHiddenData(true); };
  const hRetry = await call("POST", "/api/workshop/draw", { seed: arcSeed() });
  assert.equal(hRetry.status, 200, hRetry.text); assert.equal(truthCalls.length, 3); // 上一次 1 + 本次 2
  // 缺 performWorkshopScenes 的适配器：两章模式 501；轻量仍可
  const s2 = await boot(false); t.after(async () => { (s2.server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.(); await new Promise<void>(r => s2.server.close(() => r())); s2.db.close(); });
  const noSc = await s2.call("POST", "/api/workshop/draw", { seed: arcSeed() });
  assert.equal(noSc.status, 501, noSc.text); assert.ok(noSc.json.error.includes("两章完整弧光"));
  const light = await s2.call("POST", "/api/workshop/draw", { seed: { idea: "海港" } });
  assert.equal(light.status, 200, light.text); assert.equal(light.json.draft.public.chapters.length, 1);
  // 两章 seed 带 {{USER}}：三阶段 userName 透传，角色进入第一场
  await call("PUT", "/api/settings/persona", { name: "小满" }).catch(() => {});
  mockScenes = () => scriptedWorkshopChaptersData(); mockTruth = () => scriptedWorkshopHiddenData(true);
  const userRes = await call("POST", "/api/workshop/draw", { seed: arcSeed({ idea: "让 {{USER}} 调查两章旧案" }) });
  assert.equal(userRes.status, 200, userRes.text);
  assert.equal(truthCalls[truthCalls.length - 1]!.userName, "小满");
  assert.equal(scenesCalls[scenesCalls.length - 1]!.userName, "小满");
  const u = userRes.json.draft.public.cast.find((c: any) => c.name === "小满");
  assert.ok(u && u.playable === true && !!firstSceneOf(userRes.json.draft.public)?.onstageRefs.includes(u.ref));
});

test("M4 弧光 ③ 重抽：章节 / 场次锁保留、场景重抽不调 premise、场次数不一致 422、隐藏锁", async (t) => {
  const { db, server, call } = await boot(); cleanup(t, server, db as never);
  const base = arcDraft("wd-arc-redraw");
  // 编辑章标题、第 2 章第 1 场目标
  const edited = cloneWorkshopDraft(base);
  edited.public.chapters[0]!.title = "我改过的第一章";
  edited.public.chapters[1]!.scenes[0]!.goal = "我改过的场次目标";
  // 模型返回的场次结构同数量同 ref，但内容全部换新
  const genData = scriptedWorkshopChaptersData() as any;
  genData.chapters[0].title = "新生成的第一章";
  genData.chapters[1].scenes[0].goal = "新生成的目标";
  genData.chapters[0].scenes[0].title = "新生成的场名";
  mockScenes = () => genData;
  premiseCalls.length = 0; scenesCalls.length = 0; truthCalls.length = 0;
  const r = await call("POST", "/api/workshop/redraw", { draft: edited, section: "scene", locks: ["public.chapters.0.title", "public.chapters.1.scenes.0.goal"] });
  assert.equal(r.status, 200, r.text);
  assert.equal(premiseCalls.length, 0, "两章 scene 重抽不调用 premise");
  assert.equal(scenesCalls.length, 1); assert.equal(truthCalls.length, 0);
  assert.equal(r.json.draft.public.chapters[0].title, "我改过的第一章", "锁定章标题保留");
  assert.equal(r.json.draft.public.chapters[1].scenes[0].goal, "我改过的场次目标", "锁定场次目标保留");
  assert.equal(r.json.draft.public.chapters[0].scenes[0].title, "新生成的场名", "未锁场名更新");
  assert.equal(r.json.draft.public.chapters.length, 2);
  assert.deepEqual(r.json.draft.public.chapters[1].scenes.map((s: any) => s.ref), ["s3", "s4", "s5"], "ref 稳定");
  // 锁定整个场次（新增 / 手改保护）
  const wholeLocked = cloneWorkshopDraft(base);
  genData.chapters[0].scenes[0].title = "不应覆盖";
  const r2 = await call("POST", "/api/workshop/redraw", { draft: wholeLocked, section: "scene", locks: ["public.chapters.0.scenes.0"] });
  assert.equal(r2.status, 200, r2.text);
  assert.equal(r2.json.draft.public.chapters[0].scenes[0].title, base.public.chapters[0]!.scenes[0]!.title, "整场锁定保留旧场次");
  // 模型返回场次数与当前不一致（旧 3 场 vs 新 2 场）→ 422（重试仍失败）
  const old3 = cloneWorkshopDraft(base);
  old3.public.chapters[0]!.scenes.push({ ...old3.public.chapters[0]!.scenes[1]!, ref: "s6", title: "加出来的第三场", beat: "turn" });
  mockScenes = () => scriptedWorkshopChaptersData();
  const mismatch = await call("POST", "/api/workshop/redraw", { draft: old3, section: "scene", locks: [] });
  assert.equal(mismatch.status, 422, mismatch.text);
  // 隐藏区重抽：锁定 ending 保留，未锁 revealPlan / 事实更新
  const hiddenEdit = cloneWorkshopDraft(base); hiddenEdit.hidden.ending!.text = "我改过的终局真相，包含钟楼地基下埋着前朝的地契。";
  const newHidden = scriptedWorkshopHiddenData(true) as any;
  newHidden.ending = { text: "新生成的终局内容，同样提到钟楼地基下埋着前朝的地契。", goal: "新目标" };
  newHidden.facts[0].content = "新生成的隐藏事实甲"; newHidden.facts[1].content = "新生成的隐藏事实乙";
  mockTruth = () => newHidden;
  const r3 = await call("POST", "/api/workshop/redraw", { draft: hiddenEdit, section: "hidden", locks: ["hidden.ending", "hidden.facts.0"] });
  assert.equal(r3.status, 200, r3.text);
  assert.equal(r3.json.draft.hidden.ending.text, "我改过的终局真相，包含钟楼地基下埋着前朝的地契。", "锁定 ending 保留");
  assert.equal(r3.json.draft.hidden.facts[0].content, "账簿被藏在钟楼中层的零件柜里", "锁定隐藏事实保留");
  assert.equal(r3.json.draft.hidden.facts[1].content, "新生成的隐藏事实乙");
  // 隐藏角色 / 冲突校验
  const broken = cloneWorkshopDraft(base); broken.public.chapters = [];
  assert.equal((await call("POST", "/api/workshop/redraw", { draft: broken, section: "scene", locks: [] })).status, 400);
});

test("M4 弧光 ④ 发布 2 章 5 场 / 0 回合 0 事件 / ending 与 revealPlan 映射 / 幂等 / .lspkg 往返", async (t) => {
  const { db, repo, server, call, base } = await boot(); cleanup(t, server, db as never);
  const draft = arcDraft("wd-arc-publish");
  const before = repo.listScripts().length;
  const pub = await call("POST", "/api/workshop/publish", { draft, myCharacterRef: "c1", mode: "immersive" });
  assert.equal(pub.status, 201, pub.text);
  assert.equal(pub.json.chapterCount, 2); assert.equal(pub.json.sceneCount, 5);
  const id = pub.json.scriptId;
  assert.equal(repo.listScripts().length, before + 1);
  const snap = (await call("GET", "/api/scripts/" + id)).json;
  assert.equal(snap.script.source, "workshop"); assert.equal(snap.script.mode, "immersive");
  assert.equal(snap.script.workshop.draftVersion, 2);
  assert.equal(snap.script.workshop.ending.text.includes("地契"), true);
  assert.equal(snap.script.workshop.revealPlan.length, 4);
  assert.equal(snap.chapters.length, 2);
  assert.deepEqual(snap.chapters.map((c: any) => c.title), ["第一章 · 退潮", "第二章 · 潮落"]);
  assert.deepEqual(snap.chapters.map((c: any) => c.state), ["open", "open"]);
  assert.equal(snap.scenes.length, 5);
  assert.deepEqual(snap.scenes.map((s: any) => s.title), ["潮汐钟楼", "钟楼中层", "码头账房", "账房对峙", "潮落后的清晨"]);
  for (const sc of snap.scenes) { assert.equal(sc.state, "open"); assert.equal(sc.cast.length > 0, true); }
  assert.equal(new Set(snap.scenes.map((s: any) => s.id)).size, 5);
  // 章 / 场归属 + 全局 order
  const ch1Id = snap.chapters[0].id, ch2Id = snap.chapters[1].id;
  assert.equal(snap.chapters[0].id, pub.json.firstChapterId); assert.equal(snap.scenes[0].id, pub.json.firstSceneId);
  assert.deepEqual(snap.scenes.filter((s: any) => s.chapterId === ch1Id).map((s: any) => s.title), ["潮汐钟楼", "钟楼中层"]);
  assert.deepEqual(snap.scenes.filter((s: any) => s.chapterId === ch2Id).map((s: any) => s.title), ["码头账房", "账房对峙", "潮落后的清晨"]);
  assert.deepEqual(snap.scenes.map((s: any) => s.order), [0, 1, 2, 3, 4]);
  // ending / revealPlan 映射真实 chapterId / sceneId
  assert.ok(snap.script.workshop.ending);
  const rp0 = snap.script.workshop.revealPlan[0];
  assert.equal(rp0.chapterId, ch1Id); assert.equal(rp0.sceneId, snap.scenes[0].id);
  assert.equal(snap.script.workshop.revealPlan[2].chapterId, ch2Id); assert.equal(snap.script.workshop.revealPlan[2].sceneId, snap.scenes[3].id);
  assert.equal(snap.turns.length, 0); assert.equal(snap.events.length, 0);
  const my = snap.characters.find((c: any) => c.id === snap.script.playerCharacterId);
  const f0 = snap.facts.find((f: any) => f.content.includes("潮水退去后"));
  const f2 = snap.facts.find((f: any) => f.content.includes("地基下埋着"));
  assert.ok(my.state.knows.includes(f0.id) && !my.state.knows.includes(f2.id));
  const npc3 = snap.characters.find((c: any) => c.name === "陆晚舟");
  assert.ok(npc3.state.knows.includes(f2.id));
  // 幂等
  const again = await call("POST", "/api/workshop/publish", { draft, myCharacterRef: "c1", mode: "immersive" });
  assert.equal(again.status, 200, again.text); assert.equal(again.json.scriptId, id); assert.equal(again.json.chapterCount, 2); assert.equal(again.json.sceneCount, 5);
  assert.equal(repo.listScripts().length, before + 1);
  // .lspkg 往返保留 2 章 5 场与 workshop ending / revealPlan
  const exp = await fetch(base + "/api/scripts/" + id + "/export");
  assert.equal(exp.status, 200); const bytes = new Uint8Array(await exp.arrayBuffer());
  const files = unzipSync(bytes); const scriptJson = JSON.parse(strFromU8(files["script.json"]!));
  assert.equal(scriptJson.workshop.ending.text.includes("地契"), true);
  assert.equal(scriptJson.workshop.revealPlan.length, 4);
  const impRes = await fetch(base + "/api/scripts/import/package", { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: Buffer.from(bytes) });
  const impText = await impRes.text(); const imp = JSON.parse(impText);
  assert.equal(impRes.status, 201, impText); const newId = imp.scriptId;
  const snap2 = (await call("GET", "/api/scripts/" + newId)).json;
  assert.equal(snap2.chapters.length, 2); assert.equal(snap2.scenes.length, 5);
  assert.equal(snap2.script.workshop.ending.text.includes("地契"), true);
  assert.equal(snap2.script.workshop.revealPlan.length, 4);
  assert.equal(snap2.turns.length, 0); assert.equal(snap2.events.length, 0);
  assert.equal(snap2.scenes[4].title, "潮落后的清晨");
  // 发布失败不留半成品：篡改 ending 泄露到公开 → 422 不新增
  const countBefore = repo.listScripts().length;
  const tampered = cloneWorkshopDraft(arcDraft("wd-arc-bad"));
  tampered.public.chapters[0]!.synopsis = tampered.hidden.facts[0]!.content;
  const rej = await call("POST", "/api/workshop/publish", { draft: tampered, myCharacterRef: "c1", mode: "immersive" });
  assert.equal(rej.status, 422, rej.text); assert.equal(repo.listScripts().length, countBefore);
});
