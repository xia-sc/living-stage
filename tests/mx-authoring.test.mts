// 外部 Agent Authoring Draft：纯校验 / 归一化 / 预览 / 事务导入 / 幂等 / .lspkg 往返 / 示例与 Skill 文件。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { openDatabase, Repo, createApp } from "../packages/server/src/index.ts";
import { parseAuthoringDraft, validateAuthoringDraft, previewAuthoringDraft, materializeAuthoringDraft, AUTHORING_VERSION } from "../packages/engine/src/authoring.ts";
import { AUTHORING_GUIDE } from "../packages/mcp/src/guide.ts";
import { parseSkillVersion } from "../packages/mcp/src/install.ts";
import { AUTHORING_SKILL_VERSION } from "../packages/mcp/src/version.ts";
import type { Server } from "node:http";

const EXAMPLE_PATH = "skills/living-stage-author/examples/example-draft.json";
function exampleDraft(): Record<string, any> { return JSON.parse(readFileSync(EXAMPLE_PATH, "utf8")); }
function clone<T>(v: T): T { return JSON.parse(JSON.stringify(v)) as T; }

async function boot() {
  const db = openDatabase(":memory:"); const repo = new Repo(db);
  const server: Server = createApp(repo);
  await new Promise<void>(r => (server as unknown as { listen: (port: number, host: string, cb: () => void) => void }).listen(0, "127.0.0.1", r));
  const addr = server.address(); const port = typeof addr === "object" && addr ? addr.port : 0; const base = "http://127.0.0.1:" + port;
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(base + path, { method, headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await res.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* text */ }
    return { status: res.status, json, text };
  };
  return { db, repo, server, base, call };
}
function close(server: Server) { (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.(); return new Promise<void>(r => server.close(() => r())); }
function cleanup(t: { after: (fn: () => unknown) => void }, server: Server, db: { close: () => void }) { t.after(async () => { await close(server); db.close(); }); }

test("Authoring Draft ① 示例草案可校验并生成预览；Skill 文件存在且声明工具", () => {
  const draft = exampleDraft();
  const parsed = parseAuthoringDraft(draft);
  assert.equal(parsed.ok, true, parsed.errors.join("; "));
  assert.equal(parsed.draft?.version, AUTHORING_VERSION);
  assert.equal(parsed.summary.mode, "immersive");
  assert.equal(parsed.summary.playerCharacter, "林砚");
  assert.equal(parsed.summary.chapters, 1); assert.equal(parsed.summary.scenes, 3);
  assert.equal(parsed.summary.characters, 4); assert.equal(parsed.summary.locations, 3);
  assert.equal(parsed.summary.publicFacts, 3); assert.equal(parsed.summary.hiddenFacts, 3);
  assert.equal(parsed.summary.openingBlocks, 3, "示例草案应包含 3 块作者开场");
  assert.equal(parsed.draft!.opening.length, 3);
  assert.ok(parsed.warnings.some(w => w.includes("fact-truth")), "无人知道的隐藏事实给提醒但不阻断");
  // 归一化默认值：省略的 knownByRefs → null（公开）；省略 scopeRef / initial.locationRef 被补齐
  assert.equal(parsed.draft!.facts.find(f => f.ref === "fact-home")!.knownByRefs, null);
  assert.deepEqual(parsed.draft!.facts.find(f => f.ref === "fact-scale")!.knownByRefs, ["zhou"]);
  const lin = parsed.draft!.characters.find(c => c.ref === "lin")!;
  assert.equal(lin.initial.locationRef, "harbor");
  const shen = parsed.draft!.characters.find(c => c.ref === "shen")!;
  assert.equal(shen.scopeRef, "ch1");
  const prev = previewAuthoringDraft(draft);
  assert.equal(prev.ok, true);
  assert.ok(prev.markdown.includes("《退潮的钟楼》"));
  assert.ok(prev.markdown.includes("林砚"));
  assert.ok(prev.markdown.includes("初始无人知道"));
  assert.ok(prev.markdown.includes("## 开场（第一场，共 3 块）") && prev.markdown.includes("周伯：你终于回来了"));
  const skill = readFileSync("skills/living-stage-author/SKILL.md", "utf8");
  for (const tool of ["living_stage_validate_draft", "living_stage_import_draft", "living-stage-author.mts"]) assert.ok(skill.includes(tool), "SKILL.md 应引用 " + tool);
  assert.equal(parseSkillVersion(skill), AUTHORING_SKILL_VERSION, "SKILL.md frontmatter 应带正确版本号");
  assert.ok(skill.includes("## 版本与升级") && skill.includes("CHANGELOG.md"), "SKILL.md 应说明版本与升级方法");
  assert.ok(AUTHORING_GUIDE.includes("Skill v" + AUTHORING_SKILL_VERSION), "MCP guide 应带 Skill 版本号");
  const skillChangelog = readFileSync("skills/living-stage-author/CHANGELOG.md", "utf8");
  assert.ok(skillChangelog.includes("## 1.1.1") && skillChangelog.includes("## 1.1.0"));
  assert.ok(skill.includes("不算真实游玩回合") && AUTHORING_GUIDE.includes("不算真实游玩回合"), "Skill 与 MCP guide 都应说明作者开场不阻塞更新");
});

test("Authoring Draft ② 校验错误清晰：未知字段 / 引用缺失 / 重复 ref / cast 为空 / 沉浸必须我的角色在第一场", () => {
  // 未知字段
  const d1 = clone(exampleDraft()); d1.characters[0].unexpected = 1;
  let r = validateAuthoringDraft(d1);
  assert.equal(r.ok, false);
  assert.ok(r.errors.some(e => e.includes("characters[0].unexpected") && e.includes("未知字段")));
  // 重复 ref
  const d2 = clone(exampleDraft()); d2.locations.push(clone(d2.locations[0]));
  r = validateAuthoringDraft(d2);
  assert.ok(r.errors.some(e => e.includes("重复的地点 ref")));
  // 场次引用不存在的地点 / 人物
  const d3 = clone(exampleDraft()); d3.chapters[0].scenes[0].locationRef = "nowhere"; d3.chapters[0].scenes[0].cast.push("ghost");
  r = validateAuthoringDraft(d3);
  assert.ok(r.errors.some(e => e.includes("不存在的地点：nowhere")));
  assert.ok(r.errors.some(e => e.includes("不存在的人物：ghost")));
  // cast 为空
  const d4 = clone(exampleDraft()); d4.chapters[0].scenes[0].cast = [];
  r = validateAuthoringDraft(d4);
  assert.ok(r.errors.some(e => e.includes("至少需要 1 位在场人物")));
  // 沉浸剧本缺我的角色
  const d5 = clone(exampleDraft()); delete d5.playerCharacterRef;
  r = validateAuthoringDraft(d5);
  assert.ok(r.errors.some(e => e.includes("mode=immersive") && e.includes("playerCharacterRef")));
  // 我的角色不在第一场
  const d6 = clone(exampleDraft()); d6.chapters[0].scenes[0].cast = ["zhou"];
  r = validateAuthoringDraft(d6);
  assert.ok(r.errors.some(e => e.includes("我的角色必须在第一场 cast 中")));
  // 关系指向自己 / trust 超界 / 线索不存在
  const d7 = clone(exampleDraft()); d7.characters[0].initial.relationships[0] = { targetRef: "lin", stance: "ally", trust: 120 }; d7.characters[0].relatedThreadRefs = ["missing-thread"];
  r = validateAuthoringDraft(d7);
  assert.ok(r.errors.some(e => e.includes("不能把关系目标设为本人")));
  assert.ok(r.errors.some(e => e.includes("trust") && e.includes("-100")));
  assert.ok(r.errors.some(e => e.includes("不存在的线索：missing-thread")));
  // 危险键
  const d8 = clone(exampleDraft()); d8.characters[0].profile = JSON.parse('{"__proto__":{"x":1}}');
  r = validateAuthoringDraft(d8);
  assert.ok(r.errors.some(e => e.includes("不安全的键")));
  // version / draftId
  const d9 = clone(exampleDraft()); d9.version = 2; d9.draftId = "bad id with space";
  r = validateAuthoringDraft(d9);
  assert.ok(r.errors.some(e => e.includes("version")));
  assert.ok(r.errors.some(e => e.includes("draftId")));
  // opening：对白不能替玩家角色说话、必须在第一场 cast、未知字段 / 非法 kind
  const o1 = clone(exampleDraft()); o1.opening.push({ kind: "dialogue", characterRef: "lin", text: "我先说一句。" });
  r = validateAuthoringDraft(o1);
  assert.ok(r.errors.some(e => e.includes("开场对白不能替我的角色发言")));
  const o2 = clone(exampleDraft()); o2.opening.push({ kind: "dialogue", characterRef: "heng", text: "我也在。" });
  r = validateAuthoringDraft(o2);
  assert.ok(r.errors.some(e => e.includes("对白角色必须在第一场 cast 中")));
  const o3 = clone(exampleDraft()); o3.opening[0].extra = 1;
  r = validateAuthoringDraft(o3);
  assert.ok(r.errors.some(e => e.includes("opening[0].extra") && e.includes("未知字段")));
  const o4 = clone(exampleDraft()); o4.opening.push({ kind: "whisper", text: "x" });
  r = validateAuthoringDraft(o4);
  assert.ok(r.errors.some(e => e.includes("opening[3].kind")));
  const o5 = clone(exampleDraft()); o5.opening[1] = { kind: "dialogue", text: "缺少角色。" };
  r = validateAuthoringDraft(o5);
  assert.ok(r.errors.some(e => e.includes("opening[1].characterRef")));
});

test("Authoring Draft ③ 默认值：省略可选字段、scope/location 缺省补齐；所有人物默认知道公开事实", () => {
  const raw = {
    version: 1, draftId: "minimal-1", title: "极简", premise: "只有一间屋子与两个人。",
    locations: [{ ref: "room", name: "房间" }],
    characters: [
      { ref: "a", name: "甲", initial: { relationships: [] } },
      { ref: "b", name: "乙", tier: "bit", profile: { role: "来客" } }
    ],
    chapters: [{ ref: "ch1", title: "第一章", scenes: [{ ref: "s1", title: "第一场", cast: ["a", "b"] }] }],
    facts: [{ ref: "f1", content: "屋外在下雨。" }, { ref: "f2", content: "地下室有箱子。", knownByRefs: [] }],
  };
  const parsed = parseAuthoringDraft(raw);
  assert.equal(parsed.ok, true, parsed.errors.join("; "));
  const d = parsed.draft!;
  assert.equal(d.mode, "director"); assert.equal(d.playerCharacterRef, null); assert.equal(d.narratorTone, "第三人称");
  assert.equal(d.chapters[0]!.scenes[0]!.locationRef, "room");
  assert.equal(d.characters[0]!.initial.locationRef, "room");
  assert.equal(d.characters[0]!.tier, "recurring"); assert.equal(d.characters[0]!.scope, "script"); assert.equal(d.characters[0]!.lifecycle, "active");
  assert.equal(d.characters[1]!.scope, "scene"); assert.equal(d.characters[1]!.scopeRef, "s1");
  assert.equal(d.facts[0]!.certainty, 0.8);
  const plan = materializeAuthoringDraft(d, { scriptId: "script-x", now: "2026-12-31T00:00:00.000Z", newId: (p) => p + "-" + Math.random().toString(36).slice(2, 8) });
  const a = plan.characters.find(c => c.name === "甲")!; const b = plan.characters.find(c => c.name === "乙")!;
  const f1 = plan.facts.find(f => f.content === "屋外在下雨。")!.id; const f2 = plan.facts.find(f => f.content === "地下室有箱子。")!.id;
  assert.ok(a.state.knows.includes(f1) && b.state.knows.includes(f1), "公开事实默认所有人知道");
  assert.ok(!a.state.knows.includes(f2) && !b.state.knows.includes(f2), "knownByRefs=[] 初始无人知道");
  assert.equal(plan.meta.authoring?.draftId, "minimal-1");
  assert.equal(plan.meta.mode, "director");
});

test("Authoring Draft ④ HTTP 校验 / 导入：事务写入完整剧本（状态 / 关系 / 知识 / 线索 / 设定 / 0 事件 0 回合）", async (t) => {
  const { db, repo, server, call } = await boot(); cleanup(t, server, db as never);
  const draft = exampleDraft();
  // 校验接口：合法与非法都 200，不写库
  const v1 = await call("POST", "/api/authoring/validate", { draft });
  assert.equal(v1.status, 200, v1.text); assert.equal(v1.json.ok, true); assert.ok(String(v1.json.preview).includes("《退潮的钟楼》"));
  assert.equal(repo.listScripts().length, 0, "校验不写库");
  const bad = clone(draft); bad.characters = [];
  const v2 = await call("POST", "/api/authoring/validate", { draft: bad });
  assert.equal(v2.status, 200); assert.equal(v2.json.ok, false); assert.ok(v2.json.errors.length > 0);
  assert.equal((await call("POST", "/api/authoring/validate", {})).status, 400);

  // 导入接口
  const imp = await call("POST", "/api/authoring/import", { draft });
  assert.equal(imp.status, 201, imp.text);
  assert.equal(imp.json.created, true); assert.equal(imp.json.title, "退潮的钟楼");
  assert.equal(imp.json.chapterCount, 1); assert.equal(imp.json.sceneCount, 3); assert.equal(imp.json.characterCount, 4);
  assert.equal(imp.json.locationCount, 3); assert.equal(imp.json.loreCount, 2); assert.equal(imp.json.threadCount, 3); assert.equal(imp.json.factCount, 6);
  assert.equal(imp.json.openingBlocks, 3, "示例草案的作者开场应导入为 3 块");
  assert.ok(imp.json.scriptId && imp.json.branchId && imp.json.firstChapterId && imp.json.firstSceneId);
  assert.ok(Array.isArray(imp.json.warnings) && imp.json.warnings.some((w: string) => w.includes("fact-truth")));

  const snap = await call("GET", "/api/scripts/" + encodeURIComponent(imp.json.scriptId));
  assert.equal(snap.status, 200, snap.text);
  const s = snap.json;
  assert.equal(s.script.title, "退潮的钟楼"); assert.equal(s.script.mode, "immersive");
  assert.equal(s.script.source, "manual"); assert.equal(s.script.authoring.draftId, draft.draftId);
  assert.equal(s.script.authoring.version, 1); assert.ok(s.script.authoring.notes.includes("作者笔记"));
  assert.deepEqual(s.script.rules.length, 3); assert.deepEqual(s.script.tags, ["海港悬疑", "短篇", "沉浸"]);
  const charByName = new Map<string, any>(s.characters.map((c: any) => [c.name, c]));
  const lin = charByName.get("林砚")!; const zhou = charByName.get("周伯")!; const heng = charByName.get("阿蘅")!; const shen = charByName.get("沈先生")!;
  assert.equal(s.script.playerCharacterId, lin.id);
  assert.equal(lin.tier, "lead"); assert.equal(lin.scope, "script"); assert.equal(zhou.scope, "script");
  assert.equal(shen.scope, "chapter"); assert.equal(shen.scopeRef, s.chapters[0].id);
  assert.equal(lin.state.locationId, s.locations.find((l: any) => l.name === "旧码头").id);
  assert.equal(lin.state.mood, "困惑而戒备");
  assert.deepEqual(lin.state.goals, ["弄清旧信的来历", "查出钟声的来源"]);
  assert.deepEqual(lin.state.inventory, ["没有署名的旧信"]);
  assert.equal(lin.state.relationships.length, 2);
  assert.equal(lin.state.relationships.find((r: any) => r.target === zhou.id).stance, "friendly");
  assert.equal(lin.state.relationships.find((r: any) => r.target === zhou.id).trust, 25);
  assert.ok(lin.profile.privateNotes.includes("片段记忆"));
  assert.equal(zhou.state.conditions[0], "膝盖旧伤");
  // 知识：公开事实全部人知道；受限事实只给 knownByRefs；无人知道的事实谁都不含
  const factByRef = new Map<string, any>(draft.facts.map((f: any) => [f.ref, f.content]));
  const factId = (ref: string) => s.facts.find((f: any) => f.content === factByRef.get(ref))!.id;
  assert.ok(lin.state.knows.includes(factId("fact-home")) && heng.state.knows.includes(factId("fact-bell")));
  assert.ok(zhou.state.knows.includes(factId("fact-scale")) && !lin.state.knows.includes(factId("fact-scale")));
  assert.ok(shen.state.knows.includes(factId("fact-ledger")) && !zhou.state.knows.includes(factId("fact-ledger")));
  assert.ok(!lin.state.knows.includes(factId("fact-truth")) && !zhou.state.knows.includes(factId("fact-truth")));
  // 场次顺序 / 地点 / cast / ensemble
  assert.equal(s.scenes.length, 3); assert.deepEqual(s.scenes.map((x: any) => x.order), [0, 1, 2]);
  assert.equal(s.scenes[2].locationId, s.locations.find((l: any) => l.name === "废弃钟楼").id);
  assert.deepEqual(s.scenes[0].cast.map((id: string) => s.characters.find((c: any) => c.id === id).name), ["林砚", "周伯"]);
  assert.deepEqual(s.scenes[0].ensemble, ["收网的渔民", "远处收摊的小贩"]);
  assert.equal(s.scenes[2].goal.includes("验证钟声"), true);
  // 线索 / 设定
  assert.equal(s.threads.length, 3); assert.equal(s.threads.find((x: any) => x.title === "缺失的货单").relatedCharacters[0], shen.id);
  assert.equal(s.lore.find((x: any) => x.title === "雾港").constant, true);
  assert.deepEqual(s.lore.find((x: any) => x.title === "潮汐钟楼").keys, ["钟楼", "铜钟", "刻度"]);
  assert.equal(s.locations.find((l: any) => l.name === "旧码头").exits.length, 2);
  // 作者开场：1 回合 0 事件；第一回合对应第一场，对白已映射为人物 id，manifest 带开场标记与初始上下文
  assert.equal(s.turns.length, 1, "有 opening 时应写入 1 个作者开场回合");
  assert.equal(s.events.length, 0);
  const openingTurn = s.turns[0];
  assert.equal(openingTurn.sceneId, s.scenes[0].id);
  assert.equal(openingTurn.input, "");
  assert.equal(openingTurn.manifest.opening, true);
  assert.equal(openingTurn.manifest.authoredOpening, true);
  assert.ok(Array.isArray(openingTurn.manifest.sections) && openingTurn.manifest.sections.length > 0, "开场回合带初始上下文 manifest");
  assert.deepEqual(openingTurn.blocks.map((b: any) => b.kind), ["narration", "action", "dialogue"]);
  assert.equal(openingTurn.blocks[2].characterId, zhou.id, "开场对白 characterRef 映射为人物 id");
  assert.equal(s.branchName, "main"); assert.equal(s.branches.length, 1);
  // 列表可见
  const list = await call("GET", "/api/scripts");
  assert.equal(list.json.scripts.length, 1);
  assert.equal(list.json.scripts[0].chapterCount, 1); assert.equal(list.json.scripts[0].sceneCount, 3); assert.equal(list.json.scripts[0].characterCount, 4);
});

test("Authoring Draft ⑤ 幂等：同 draftId 重复导入返回已有剧本；非法草案 422 不落库；新 draftId 才新建", async (t) => {
  const { db, repo, server, call } = await boot(); cleanup(t, server, db as never);
  const draft = exampleDraft();
  const a = await call("POST", "/api/authoring/import", { draft });
  assert.equal(a.status, 201, a.text);
  const again = await call("POST", "/api/authoring/import", { draft });
  assert.equal(again.status, 200, again.text);
  assert.equal(again.json.created, false); assert.equal(again.json.scriptId, a.json.scriptId);
  assert.equal(again.json.chapterCount, 1); assert.equal(again.json.sceneCount, 3); assert.equal(again.json.characterCount, 4); assert.equal(again.json.openingBlocks, 3);
  assert.equal(repo.listScripts().length, 1, "重复导入不产生第二个剧本");
  // 非法草案：422，不产生半成品
  const bad = clone(draft); bad.draftId = "bad-draft"; bad.chapters[0].scenes[0].cast = [];
  const rej = await call("POST", "/api/authoring/import", { draft: bad });
  assert.equal(rej.status, 422, rej.text); assert.ok(String(rej.json.error).includes("校验未通过"));
  assert.equal(repo.listScripts().length, 1);
  assert.equal((await call("POST", "/api/authoring/import", {})).status, 400);
  // 同 draftId 但内容改动仍返回原剧本（不改动已有剧本）
  const edited = clone(draft); edited.title = "退潮的钟楼（二版）";
  const same = await call("POST", "/api/authoring/import", { draft: edited });
  assert.equal(same.status, 200); assert.equal(same.json.scriptId, a.json.scriptId); assert.equal(same.json.title, "退潮的钟楼");
  // 新 draftId 新建
  const next = clone(draft); next.draftId = draft.draftId + "-v2";
  const b = await call("POST", "/api/authoring/import", { draft: next });
  assert.equal(b.status, 201, b.text); assert.notEqual(b.json.scriptId, a.json.scriptId);
  assert.equal(repo.listScripts().length, 2);
});

test("Authoring Draft ⑥ .lspkg 导出 / 导入保留 authoring 元数据与初始状态", async (t) => {
  const { db, repo, server, base, call } = await boot(); cleanup(t, server, db as never);
  const draft = exampleDraft();
  const imp = await call("POST", "/api/authoring/import", { draft });
  assert.equal(imp.status, 201, imp.text);
  const id = imp.json.scriptId;
  const exp = await fetch(base + "/api/scripts/" + encodeURIComponent(id) + "/export");
  assert.equal(exp.status, 200);
  const bytes = new Uint8Array(await exp.arrayBuffer());
  const res = await fetch(base + "/api/scripts/import/package", { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: Buffer.from(bytes) });
  const text = await res.text(); const json = JSON.parse(text);
  assert.equal(res.status, 201, text);
  const snap = await call("GET", "/api/scripts/" + encodeURIComponent(json.scriptId));
  assert.equal(snap.json.script.title, "退潮的钟楼"); assert.equal(snap.json.script.mode, "immersive");
  assert.equal(snap.json.script.authoring.draftId, draft.draftId); assert.equal(snap.json.script.authoring.version, 1);
  assert.ok(snap.json.script.authoring.notes.includes("作者笔记"));
  assert.equal(snap.json.characters.length, 4); assert.equal(snap.json.scenes.length, 3); assert.equal(snap.json.facts.length, 6);
  const lin = snap.json.characters.find((c: any) => c.name === "林砚");
  assert.equal(lin.state.relationships.length, 2);
  const scaleId = snap.json.facts.find((f: any) => f.content.includes("潮汐标尺在沉船当夜")).id;
  const zhou = snap.json.characters.find((c: any) => c.name === "周伯");
  assert.ok(zhou.state.knows.includes(scaleId));
});

const TINY_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";

test("Authoring Draft ⑦ 图片资产：封面 / 头像 / 章场背景 / 环境音校验并写入快照；非法资产拒绝", async (t) => {
  const { db, repo, server, call } = await boot(); cleanup(t, server, db as never);
  const draft = clone(exampleDraft());
  draft.cover = TINY_PNG;
  draft.characters[0].avatar = TINY_PNG;
  draft.chapters[0].background = "preset:ember";
  draft.chapters[0].scenes[0].background = TINY_PNG;
  draft.chapters[0].scenes[0].ambient = "rain";
  const parsed = validateAuthoringDraft(draft);
  assert.equal(parsed.ok, true, parsed.errors.join("; "));
  const prev = previewAuthoringDraft(draft);
  assert.ok(prev.markdown.includes("封面：已内嵌图片"));
  assert.ok(prev.markdown.includes("preset:ember"));
  assert.ok(prev.markdown.includes("环境音 rain"));
  assert.ok(prev.markdown.includes("头像：已内嵌图片"));

  // 非法资产：外链 / 非白名单 MIME / 非法预设 / 非法环境音 / 超过 2MB
  const badCover = clone(draft); badCover.cover = "https://example.com/cover.png";
  let r = validateAuthoringDraft(badCover);
  assert.ok(r.errors.some((e: string) => e.includes("cover") && e.includes("data URL")));
  const badAvatar = clone(draft); badAvatar.characters[0].avatar = "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=";
  r = validateAuthoringDraft(badAvatar);
  assert.ok(r.errors.some((e: string) => e.includes("characters[0].avatar")));
  const badBg = clone(draft); badBg.chapters[0].scenes[0].background = "preset:Bad_ID";
  r = validateAuthoringDraft(badBg);
  assert.ok(r.errors.some((e: string) => e.includes("scenes[0].background")));
  const badAmbient = clone(draft); badAmbient.chapters[0].scenes[0].ambient = "music";
  r = validateAuthoringDraft(badAmbient);
  assert.ok(r.errors.some((e: string) => e.includes("ambient") && e.includes("fog / rain / drone")));
  const huge = clone(draft); huge.cover = "data:image/png;base64," + "A".repeat(2_800_000);
  r = validateAuthoringDraft(huge);
  assert.ok(r.errors.some((e: string) => e.includes("图片过大") || e.includes("2MB")));

  // 导入后快照携带资产字段；未设置的保持空
  const imp = await call("POST", "/api/authoring/import", { draft });
  assert.equal(imp.status, 201, imp.text);
  const snap = await call("GET", "/api/scripts/" + encodeURIComponent(imp.json.scriptId));
  const s = snap.json;
  assert.equal(s.script.cover, TINY_PNG);
  const lin = s.characters.find((c: any) => c.name === "林砚");
  const zhou = s.characters.find((c: any) => c.name === "周伯");
  assert.equal(lin.avatar, TINY_PNG); assert.equal(zhou.avatar, "");
  assert.equal(s.chapters[0].background, "preset:ember");
  assert.equal(s.scenes[0].background, TINY_PNG); assert.equal(s.scenes[0].ambient, "rain");
  assert.equal(s.scenes[1].background, ""); assert.equal(s.scenes[1].ambient, "");
  assert.ok(s.script.authoring.refs && s.script.authoring.refs.characters.lin === lin.id, "导入时记录 ref 映射");
});

test("Authoring Draft ⑧ 增量更新：同 ref 保留 id、新实体新建、省略实体移除、需用户确认；有回合/事件后拒绝", async (t) => {
  const { db, repo, server, call } = await boot(); cleanup(t, server, db as never);
  const draft = exampleDraft();
  const imp = await call("POST", "/api/authoring/import", { draft });
  assert.equal(imp.status, 201, imp.text);
  const scriptId = imp.json.scriptId;
  const before = (await call("GET", "/api/scripts/" + encodeURIComponent(scriptId))).json;
  const linId = before.characters.find((c: any) => c.name === "林砚").id;
  const s1Id = before.scenes[0].id;

  const v2 = clone(draft);
  v2.draftId = draft.draftId + "-v2";
  v2.title = "退潮的钟楼 · 修订";
  v2.cover = TINY_PNG;
  v2.characters.push({ ref: "newcomer", name: "新来客", tier: "bit", initial: {} });
  v2.chapters[0].scenes[0].cast.push("newcomer");
  v2.chapters[0].scenes[1].title = "旧码头 · 修订";
  v2.lore = v2.lore.slice(0, 1);
  v2.facts = v2.facts.filter((f: any) => f.ref !== "fact-truth");

  // 未确认：400 不执行
  const noConfirm = await call("POST", "/api/authoring/update", { scriptId, draft: v2 });
  assert.equal(noConfirm.status, 400, noConfirm.text);
  assert.ok(String(noConfirm.json.error).includes("确认"));
  assert.equal((await call("GET", "/api/scripts/" + encodeURIComponent(scriptId))).json.script.title, "退潮的钟楼");
  // 校验失败：422 不执行
  const bad = clone(v2); bad.chapters[0].scenes[0].cast = [];
  assert.equal((await call("POST", "/api/authoring/update", { scriptId, draft: bad, confirmed: true })).status, 422);
  // 成功更新
  const up = await call("POST", "/api/authoring/update", { scriptId, draft: v2, confirmed: true });
  assert.equal(up.status, 200, up.text);
  assert.equal(up.json.updated, true); assert.equal(up.json.created, false); assert.equal(up.json.scriptId, scriptId);
  assert.equal(up.json.title, "退潮的钟楼 · 修订");
  assert.equal(up.json.characterCount, 5); assert.equal(up.json.loreCount, 1); assert.equal(up.json.factCount, 5);
  const after = (await call("GET", "/api/scripts/" + encodeURIComponent(scriptId))).json;
  assert.equal(after.script.id, scriptId);
  assert.equal(after.script.title, "退潮的钟楼 · 修订");
  assert.equal(after.script.cover, TINY_PNG);
  assert.equal(after.script.authoring.draftId, draft.draftId + "-v2");
  assert.equal(after.script.authoring.importedAt, before.script.authoring.importedAt, "保留原 importedAt");
  assert.ok(after.script.authoring.updatedAt, "记录 updatedAt");
  assert.equal(after.characters.find((c: any) => c.name === "林砚").id, linId, "同 ref 保留人物 id");
  assert.notEqual(after.characters.find((c: any) => c.name === "新来客").id, linId);
  assert.equal(after.scenes[0].id, s1Id, "同 ref 保留场次 id");
  assert.equal(after.scenes[1].title, "旧码头 · 修订");
  assert.equal(after.lore.length, 1); assert.equal(after.facts.length, 5);
  assert.equal(after.turns.length, 1, "作者开场回合随草案重建");
  assert.equal(after.turns[0].manifest.authoredOpening, true);
  assert.equal(after.events.length, 0); assert.equal(after.branches.length, 1);
  assert.equal(after.script.playerCharacterId, linId);
  assert.equal(after.characters.find((c: any) => c.name === "林砚").state.locationId, before.characters.find((c: any) => c.name === "林砚").state.locationId, "初始位置按 ref 映射保留");
  assert.equal(after.script.authoring.refs.scenes.s1, s1Id);
  // 另一个剧本占用同 draftId：409
  const other = clone(draft); other.draftId = "other-draft-1";
  const impOther = await call("POST", "/api/authoring/import", { draft: other });
  assert.equal(impOther.status, 201, impOther.text);
  const conflict = await call("POST", "/api/authoring/update", { scriptId, draft: other, confirmed: true });
  assert.equal(conflict.status, 409, conflict.text);
  // 非 Authoring 剧本：400；不存在：404；缺 scriptId：400
  const blank = await call("POST", "/api/scripts", { template: "blank", title: "手写剧本" });
  assert.equal(blank.status, 201, blank.text);
  assert.equal((await call("POST", "/api/authoring/update", { scriptId: blank.json.scriptId, draft: v2, confirmed: true })).status, 400);
  assert.equal((await call("POST", "/api/authoring/update", { scriptId: "missing", draft: v2, confirmed: true })).status, 404);
  assert.equal((await call("POST", "/api/authoring/update", { draft: v2, confirmed: true })).status, 400);
  // 有事件后拒绝更新（409）
  repo.appendEvent(after.branchId, null, "system", []);
  const blocked = await call("POST", "/api/authoring/update", { scriptId, draft: v2, confirmed: true });
  assert.equal(blocked.status, 409, blocked.text);
  assert.ok(String(blocked.json.error).includes("回合"));
});

test("Authoring Draft ⑨ 删除导入剧本：需 confirmed；仅限 Authoring 导入剧本；未知 404", async (t) => {
  const { db, repo, server, call } = await boot(); cleanup(t, server, db as never);
  const draft = exampleDraft();
  const imp = await call("POST", "/api/authoring/import", { draft });
  assert.equal(imp.status, 201, imp.text);
  const scriptId = imp.json.scriptId;
  const noConfirm = await call("POST", "/api/authoring/delete", { scriptId });
  assert.equal(noConfirm.status, 400, noConfirm.text); assert.ok(String(noConfirm.json.error).includes("确认"));
  assert.ok(repo.getScript(scriptId), "未确认不删除");
  const blank = await call("POST", "/api/scripts", { template: "blank", title: "手写剧本" });
  assert.equal(blank.status, 201, blank.text);
  const notAuthoring = await call("POST", "/api/authoring/delete", { scriptId: blank.json.scriptId, confirmed: true });
  assert.equal(notAuthoring.status, 400, notAuthoring.text);
  assert.ok(repo.getScript(blank.json.scriptId), "非 Authoring 剧本不被删除");
  const del = await call("POST", "/api/authoring/delete", { scriptId, confirmed: true });
  assert.equal(del.status, 200, del.text);
  assert.equal(del.json.ok, true); assert.equal(del.json.scriptId, scriptId); assert.equal(del.json.draftId, draft.draftId);
  assert.equal(repo.getScript(scriptId), null);
  assert.equal(repo.listScripts().length, 1, "只剩手写剧本");
  assert.equal((await call("POST", "/api/authoring/delete", { scriptId, confirmed: true })).status, 404);
  assert.equal((await call("POST", "/api/authoring/delete", { confirmed: true })).status, 400);
});

test("Authoring Draft ⑩ .lspkg 往返保留资产（封面 / 头像 / 背景 / 环境音）与 authoring 映射", async (t) => {
  const { db, repo, server, base, call } = await boot(); cleanup(t, server, db as never);
  const draft = clone(exampleDraft());
  draft.cover = TINY_PNG; draft.characters[0].avatar = TINY_PNG; draft.chapters[0].background = "preset:snow";
  draft.chapters[0].scenes[0].background = TINY_PNG; draft.chapters[0].scenes[0].ambient = "fog";
  const imp = await call("POST", "/api/authoring/import", { draft });
  assert.equal(imp.status, 201, imp.text);
  const id = imp.json.scriptId;
  const v2 = clone(draft); v2.draftId = draft.draftId + "-v2"; v2.characters[0].avatar = TINY_PNG;
  const up = await call("POST", "/api/authoring/update", { scriptId: id, draft: v2, confirmed: true });
  assert.equal(up.status, 200, up.text);
  const updatedAt = (await call("GET", "/api/scripts/" + encodeURIComponent(id))).json.script.authoring.updatedAt;
  assert.ok(updatedAt);
  const exp = await fetch(base + "/api/scripts/" + encodeURIComponent(id) + "/export");
  assert.equal(exp.status, 200);
  const bytes = new Uint8Array(await exp.arrayBuffer());
  const res = await fetch(base + "/api/scripts/import/package", { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: Buffer.from(bytes) });
  const text = await res.text(); const json = JSON.parse(text);
  assert.equal(res.status, 201, text);
  const snap = (await call("GET", "/api/scripts/" + encodeURIComponent(json.scriptId))).json;
  assert.equal(snap.script.cover, TINY_PNG);
  assert.equal(snap.script.authoring.updatedAt, updatedAt);
  assert.ok(snap.script.authoring.refs && snap.script.authoring.refs.characters.lin);
  assert.equal(snap.characters.find((c: any) => c.name === "林砚").avatar, TINY_PNG);
  assert.equal(snap.chapters[0].background, "preset:snow");
  assert.equal(snap.scenes[0].background, TINY_PNG); assert.equal(snap.scenes[0].ambient, "fog");
});

test("Authoring Draft ⑪ 作者开场：无 opening 时 0 回合；有真实回合后拒绝更新；更新可重建开场", async (t) => {
  const { db, repo, server, call } = await boot(); cleanup(t, server, db as never);
  const draft = exampleDraft();
  // 去掉 opening → 0 回合 0 事件
  const noOpen = clone(draft); noOpen.draftId = draft.draftId + "-no-open"; delete noOpen.opening;
  const impNo = await call("POST", "/api/authoring/import", { draft: noOpen });
  assert.equal(impNo.status, 201, impNo.text);
  assert.equal(impNo.json.openingBlocks, 0);
  const snapNo = (await call("GET", "/api/scripts/" + encodeURIComponent(impNo.json.scriptId))).json;
  assert.equal(snapNo.turns.length, 0); assert.equal(snapNo.events.length, 0);
  // 更新修改开场文字 → 开场回合重建
  const v2 = clone(draft); v2.draftId = draft.draftId + "-v2";
  v2.opening = [{ kind: "narration", text: "修订后的开场旁白。" }];
  const imp = await call("POST", "/api/authoring/import", { draft });
  assert.equal(imp.status, 201, imp.text);
  const up = await call("POST", "/api/authoring/update", { scriptId: imp.json.scriptId, draft: v2, confirmed: true });
  assert.equal(up.status, 200, up.text);
  assert.equal(up.json.openingBlocks, 1);
  const snap = (await call("GET", "/api/scripts/" + encodeURIComponent(imp.json.scriptId))).json;
  assert.equal(snap.turns.length, 1);
  assert.deepEqual(snap.turns[0].blocks, [{ kind: "narration", text: "修订后的开场旁白。" }]);
  assert.equal(snap.events.length, 0);
  // 有真实回合后拒绝更新（非作者开场回合）
  repo.insertTurn({ id: "real-turn-1", scriptId: imp.json.scriptId, branchId: snap.branchId, sceneId: snap.scenes[0].id, index: 1, speaker: "director", input: "玩家回合", blocks: [{ kind: "narration", text: "玩家推进。" }], manifest: {}, createdAt: new Date().toISOString() } as any, { status: "ok", diff: [] });
  const blocked = await call("POST", "/api/authoring/update", { scriptId: imp.json.scriptId, draft: v2, confirmed: true });
  assert.equal(blocked.status, 409, blocked.text);
  assert.ok(String(blocked.json.error).includes("回合"));
});
