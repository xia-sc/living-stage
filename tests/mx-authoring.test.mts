// 外部 Agent Authoring Draft：纯校验 / 归一化 / 预览 / 事务导入 / 幂等 / .lspkg 往返 / 示例与 Skill 文件。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { openDatabase, Repo, createApp } from "../packages/server/src/index.ts";
import { parseAuthoringDraft, validateAuthoringDraft, previewAuthoringDraft, materializeAuthoringDraft, AUTHORING_VERSION } from "../packages/engine/src/authoring.ts";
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
  const skill = readFileSync("skills/living-stage-author/SKILL.md", "utf8");
  for (const tool of ["living_stage_validate_draft", "living_stage_import_draft", "living-stage-author.mts"]) assert.ok(skill.includes(tool), "SKILL.md 应引用 " + tool);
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
  // 0 回合 0 事件；主线分支存在
  assert.equal(s.turns.length, 0); assert.equal(s.events.length, 0);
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
  assert.equal(again.json.chapterCount, 1); assert.equal(again.json.sceneCount, 3); assert.equal(again.json.characterCount, 4);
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
