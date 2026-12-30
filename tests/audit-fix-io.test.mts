// 审计修复回归测试（服务端 IO：.lspkg 清单/解压限额/字段引用/状态与事件校验、章摘要分支、导演并发与事务、评审同回合累积、RFC5987/图片魔数）。
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { zipSync, unzipSync, strToU8, strFromU8 } from "fflate";
import {
  openDatabase, Repo, seedDemo, exportScriptPackage, importScriptPackage, savePersona, getPersona,
  generateSceneSummary, generateChapterSummary, askWrapHint, resetWrapHintCache,
  reviewChecks, confirmDirectorDraft, generateSceneDraft, listDirectorDrafts,
  contentDispositionHeader, encodeRFC5987Value, decodeImageDataUrl, buildCharacterCard, buildCharxCard,
  TurnRunner, runtimeScriptedAdapter,
} from "../packages/server/src/index.ts";
import type { LLMAdapter, SummaryRequest, DirectorDraftRequest } from "../packages/server/src/llm.ts";

const SMALL_PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const SMALL_PNG = "data:image/png;base64," + SMALL_PNG_B64;
const sha256 = (b: Uint8Array) => createHash("sha256").update(Buffer.from(b)).digest("hex");

async function boot() { const db = openDatabase(":memory:"); const repo = new Repo(db); await seedDemo(repo); return { db, repo }; }
type Pkg = { files: Record<string, Uint8Array>; manifest: any };
function loadPkg(bytes: Uint8Array): Pkg { const files = unzipSync(bytes); const manifest = JSON.parse(strFromU8(files["manifest.json"]!)); return { files, manifest }; }
function rebuild(pkg: Pkg, changed: string[] = []): Uint8Array {
  for (const name of changed) { const b = pkg.files[name]; if (b) pkg.manifest.files[name] = sha256(b); else delete pkg.manifest.files[name]; }
  pkg.files["manifest.json"] = strToU8(JSON.stringify(pkg.manifest));
  return zipSync(pkg.files, { level: 6 });
}
function editJson(pkg: Pkg, name: string, fn: (v: any) => void): Uint8Array { const v = JSON.parse(strFromU8(pkg.files[name]!)); fn(v); pkg.files[name] = strToU8(JSON.stringify(v)); return rebuild(pkg, [name]); }

test("audit-io ① .lspkg 清单完整性：缺必需项/非字符串哈希/额外文件/未列 persona/封面未列或魔数不符均拒绝；篡改拒绝；合法包可导入", async () => {
  const { db, repo } = await boot();
  try {
    repo.updateScriptMeta("demo-wuhang", { cover: SMALL_PNG });
    const good = exportScriptPackage(repo, "demo-wuhang");
    const r0 = importScriptPackage(repo, good); assert.ok(repo.getScript(r0.scriptId));
    // 缺必需清单项
    { const pkg = loadPkg(good); delete pkg.manifest.files["script.json"]; assert.throws(() => importScriptPackage(repo, rebuild(pkg)), /缺少必需文件：script\.json/); }
    // 非字符串哈希
    { const pkg = loadPkg(good); pkg.manifest.files["script.json"] = 123; assert.throws(() => importScriptPackage(repo, rebuild(pkg)), /哈希格式不合法/); }
    // 清单外额外文件
    { const pkg = loadPkg(good); pkg.files["extra.json"] = strToU8("{}"); assert.throws(() => importScriptPackage(repo, rebuild(pkg)), /不允许的文件：extra\.json|未列入清单的文件：extra\.json/); }
    // 未列入清单的 persona.json 不得生效
    savePersona(repo, { name: "原档案" });
    { const pkg = loadPkg(good); pkg.files["persona.json"] = strToU8(JSON.stringify({ name: "注入档案" })); assert.throws(() => importScriptPackage(repo, rebuild(pkg)), /未列入清单的文件：persona\.json/); assert.equal(getPersona(repo).name, "原档案"); }
    // 篡改已列出文件
    { const pkg = loadPkg(good); const s = JSON.parse(strFromU8(pkg.files["script.json"]!)); s.title = "被篡改"; pkg.files["script.json"] = strToU8(JSON.stringify(s)); assert.throws(() => importScriptPackage(repo, rebuild(pkg)), /文件校验失败：script\.json/); }
    // 封面未列入清单 / 封面魔数不符
    { const pkg = loadPkg(good); delete pkg.manifest.files["assets/cover.png"]; assert.throws(() => importScriptPackage(repo, rebuild(pkg)), /封面|未列入清单|缺少必需/); }
    { const pkg = loadPkg(good); pkg.files["assets/cover.png"] = strToU8("not a png"); assert.throws(() => importScriptPackage(repo, rebuild(pkg, ["assets/cover.png"])), /封面资产内容与扩展名不符/); }
    // persona 列入且哈希匹配时可用
    const withP = exportScriptPackage(repo, "demo-wuhang", { includePersona: true });
    const rP = importScriptPackage(repo, withP); assert.equal(rP.personaImported, true);
  } finally { db.close(); }
});

test("audit-io ② .lspkg 解压前限量：单文件超限/条目过多在解压前快速拒绝；导出→导入往返正常", async () => {
  const { db, repo } = await boot();
  try {
    // 3MB 零填充封面：压缩后很小，但 filter 按中央目录 originalSize 拒绝
    const bigCover = zipSync({ "assets/cover.png": new Uint8Array(3 * 1024 * 1024) }, { level: 6 });
    assert.ok(bigCover.length < 100 * 1024, "测试输入应被高度压缩");
    const t0 = Date.now();
    assert.throws(() => importScriptPackage(repo, bigCover), /剧本包内文件过大/);
    assert.ok(Date.now() - t0 < 1000, "应在解压前快速拒绝");
    // manifest.json 超过 1MB
    const bigManifest = zipSync({ "manifest.json": strToU8("x".repeat(1024 * 1024 + 10)) }, { level: 6 });
    assert.throws(() => importScriptPackage(repo, bigManifest), /剧本包内文件过大/);
    // 条目数超过上限（允许名单共 16 个合法名字也足够触发上限：13 JSON + manifest + persona + cover）
    const many: Record<string, Uint8Array> = { "manifest.json": strToU8("{}") };
    for (const n of ["script.json", "initial-state.json", "branches.json", "characters.json", "locations.json", "chapters.json", "scenes.json", "lore.json", "threads.json", "facts.json", "turns.json", "events.json", "summaries.json", "persona.json", "assets/cover.png", "assets/cover.jpg"]) many[n] = strToU8("1");
    assert.throws(() => importScriptPackage(repo, zipSync(many)), /条目过多/);
    // 合法包往返（含封面）
    repo.updateScriptMeta("demo-wuhang", { cover: SMALL_PNG });
    const imp = importScriptPackage(repo, exportScriptPackage(repo, "demo-wuhang"));
    assert.equal(repo.getScript(imp.scriptId)!.cover, SMALL_PNG);
    assert.equal(repo.listCharacters(imp.scriptId).length, repo.listCharacters("demo-wuhang").length);
  } finally { db.close(); }
});

test("audit-io ③ .lspkg 字段/引用/状态/事件校验：非法头像/背景/环境音/枚举/引用/块/事件原型键与未知 op 全拒绝且不落库", async () => {
  const { db, repo } = await boot();
  try {
    const good = exportScriptPackage(repo, "demo-wuhang");
    const bads: [string, (pkg: Pkg) => Uint8Array, RegExp][] = [
      ["script 未知字段", p => editJson(p, "script.json", s => { s.hack = 1; }), /未知字段：hack/],
      ["script 非字符串 title", p => editJson(p, "script.json", s => { s.title = 123; }), /title 必须是字符串/],
      ["script 悬空我的角色", p => editJson(p, "script.json", s => { s.playerCharacterId = "ghost"; }), /playerCharacterId 引用了不存在的人物/],
      ["script 内嵌封面", p => editJson(p, "script.json", s => { s.cover = SMALL_PNG; }), /不应内嵌封面/],
      ["characters 非法头像外链", p => editJson(p, "characters.json", a => { a[0].avatar = "http://evil.example/a.png"; }), /avatar 不合法/],
      ["characters 非法 tier", p => editJson(p, "characters.json", a => { a[0].tier = "god"; }), /tier 不在允许范围/],
      ["chapters 非法 background", p => editJson(p, "chapters.json", a => { a[0].background = "https://evil.example/a.png"; }), /background 不合法/],
      ["scenes 非法 ambient", p => editJson(p, "scenes.json", a => { a[0].ambient = "metal"; }), /ambient 不合法/],
      ["scenes 悬空地点", p => editJson(p, "scenes.json", a => { a[0].locationId = "nowhere"; }), /locationId 引用了不存在的地点/],
      ["scenes cast 引用未知人物", p => editJson(p, "scenes.json", a => { a[0].cast = ["ghost"]; }), /cast 引用了不存在的人物/],
      ["threads 非法 status", p => editJson(p, "threads.json", a => { a[0].status = "bogus"; }), /status 不在允许范围/],
      ["facts certainty 越界", p => editJson(p, "facts.json", a => { a[0].certainty = 2; }), /certainty 必须在 0\.\.1/],
      ["turn blocks 非法（空正文）", p => editJson(p, "turns.json", a => { a[0].blocks = [{ kind: "dialogue", characterId: "mira", text: "" }]; }), /blocks 不合法/],
      ["turn 非法 swipes", p => editJson(p, "turns.json", a => { a[0].swipes = [[{ kind: "narration", text: "" }]]; }), /swipes\[0\] 不合法/],
      ["event 未知 op", p => editJson(p, "events.json", a => { a.push({ seq: 9999, branchId: p.manifest.mainBranchId, turnId: null, source: "system", operations: [{ id: "x", op: { op: "teleport", characterId: "rai" } }], createdAt: new Date().toISOString() }); }), /未通过状态校验|未知操作/],
      ["event 原型键 id", p => editJson(p, "events.json", a => { a.push({ seq: 9999, branchId: p.manifest.mainBranchId, turnId: null, source: "system", operations: [{ id: "x", op: { op: "setMood", characterId: "__proto__", mood: "PWNED" } }], createdAt: new Date().toISOString() }); }), /未通过状态校验|不合法/],
      ["baseState 危险键", p => editJson(p, "branches.json", a => { const chars = JSON.parse(JSON.stringify(a[0].baseState.characters)); Object.defineProperty(chars, "__proto__", { value: { id: "__proto__" }, enumerable: true, configurable: true, writable: true }); a[0].baseState.characters = chars; }), /不安全的键|不安全|未知字段/],
    ];
    const before = repo.listScripts().length;
    for (const [label, mutate, re] of bads) {
      const pkg = loadPkg(good);
      const bytes = mutate(pkg);
      assert.throws(() => importScriptPackage(repo, bytes), re, label);
      assert.equal(repo.listScripts().length, before, label + "：不得产生半截剧本");
    }
    assert.equal(({} as Record<string, unknown>).mood, undefined, "不得污染 Object.prototype");
  } finally { db.close(); }
});

test("audit-io ④ 章摘要跨分支：只用当前分支回合，不混用剧本级场摘要与分支区间；无回合报错", async () => {
  const { db, repo } = await boot();
  try {
    const sid = "demo-wuhang"; const main = repo.getMainBranch(sid);
    const captured: SummaryRequest[] = [];
    const llm: LLMAdapter = { name: "capture", async performStage() { return { blocks: [{ kind: "narration", text: "旁白" }] }; }, async performScribe() { return { operations: [] }; }, async performSummary(req) { captured.push(req); return { text: req.kind === "scene" ? "主线场摘要XYZ" : "章摘要结果" }; } };
    await generateSceneSummary(repo, llm, sid, "s1", main.id);
    assert.equal(repo.getScene(sid, "s1")!.summary, "主线场摘要XYZ");
    const lastSeq = repo.listEvents(main.id).slice(-1)[0]?.seq ?? 0;
    const brB = repo.createBranch(sid, main.id, lastSeq, "分支B");
    const tr = await new TurnRunner(repo, runtimeScriptedAdapter()).runTurn({ scriptId: sid, branchId: brB.id, sceneId: "s1", speaker: "director", input: "分支B独有输入QWER" });
    assert.equal(tr.status, "ok");
    captured.length = 0;
    const ch = await generateChapterSummary(repo, llm, sid, "c1", brB.id);
    const req = captured.find(c => c.kind === "chapter")!;
    assert.ok(req.inputText.includes("分支B独有输入QWER"), "应使用当前分支回合正文");
    assert.ok(!req.inputText.includes("主线场摘要XYZ"), "不得混用主线剧本级场摘要");
    assert.equal(ch.meta.fromSeq, tr.event!.seq); assert.equal(ch.meta.toSeq, tr.event!.seq);
    assert.equal(ch.meta.fromTurnId, tr.turn.id); assert.equal(ch.meta.toTurnId, tr.turn.id);
    // 当前分支该场无回合：报错而不是伪造区间
    const brC = repo.createBranch(sid, main.id, lastSeq, "空分支");
    await assert.rejects(() => generateChapterSummary(repo, llm, sid, "c1", brC.id), /本章还没有可总结的场次内容/);
  } finally { db.close(); }
});

test("audit-io ⑤ askWrapHint 并发：同 key 8 并发只调 1 次 LLM、计数不超 3；失败不占次数且并发失败也只调 1 次", async () => {
  const { db, repo } = await boot();
  try {
    const sid = "demo-wuhang"; const main = repo.getMainBranch(sid); resetWrapHintCache(repo);
    const usable = () => repo.listTurns(main.id).filter(t => t.sceneId === "s1" && (((t.stateResult as { status?: string } | null)?.status) || "ok") === "ok").length;
    let n = 0; while (usable() < 3 && n < 6) { await new TurnRunner(repo, runtimeScriptedAdapter()).runTurn({ scriptId: sid, branchId: main.id, sceneId: "s1", speaker: "director", input: "预置 " + n }); n++; }
    let calls = 0; let fail = false;
    const llm: LLMAdapter = { name: "mock", async performStage() { return { blocks: [] }; }, async performScribe() { return { operations: [] }; }, async performWrapHint() { calls++; await new Promise(r => setTimeout(r, 30)); if (fail) throw new Error("upstream down"); return { ready: false, reason: "继续探索" }; } };
    resetWrapHintCache(repo);
    const a1 = await askWrapHint(repo, llm, sid, main.id, "s1"); assert.equal(a1.count, 1);
    await new TurnRunner(repo, runtimeScriptedAdapter()).runTurn({ scriptId: sid, branchId: main.id, sceneId: "s1", speaker: "director", input: "新回合1" });
    const a2 = await askWrapHint(repo, llm, sid, main.id, "s1"); assert.equal(a2.count, 2); assert.equal(calls, 2);
    await new TurnRunner(repo, runtimeScriptedAdapter()).runTurn({ scriptId: sid, branchId: main.id, sceneId: "s1", speaker: "director", input: "新回合2" });
    calls = 0; const burst = await Promise.all(Array.from({ length: 8 }, () => askWrapHint(repo, llm, sid, main.id, "s1")));
    assert.equal(calls, 1, "并发 8 次只应调用 LLM 一次");
    assert.ok(burst.every(b => b.count === 3), "计数应为 3 且不超限");
    assert.ok(burst.filter(b => !b.cached).length === 1, "只应有一个请求实际评估");
    const a4 = await askWrapHint(repo, llm, sid, main.id, "s1"); assert.equal(a4.count, 3); assert.equal(a4.cached, true); assert.equal(a4.limitReached, true); assert.equal(calls, 1);
    // 失败（含并发失败）不占次数：重置缓存后测试
    resetWrapHintCache(repo); calls = 0; fail = true;
    const failBurst = await Promise.allSettled(Array.from({ length: 4 }, () => askWrapHint(repo, llm, sid, main.id, "s1")));
    assert.ok(failBurst.every(x => x.status === "rejected"));
    assert.equal(calls, 1, "并发失败也只调一次 LLM");
    fail = false; const ok = await askWrapHint(repo, llm, sid, main.id, "s1"); assert.equal(ok.count, 1, "失败后成功评估应从 1 计"); assert.equal(calls, 2);
  } finally { db.close(); }
});

test("audit-io ⑥ reviewChecks：同回合按块累积 publicText 不重复误报；deadIdsByTurn 按回合当时状态判定", () => {
  const rec = (idx: number, blocks: any[]) => ({ index: idx, speaker: "director", speakerLabel: "导演指令", input: "推进", status: "ok", blocks, text: "", errors: [] as string[] });
  const ctx: any = { playerId: "rai", playerName: "雷伊", cast: ["rai", "mira", "lao"], deadIds: [], knownFactIdsByChar: { rai: ["f1"], mira: [], lao: [] }, factContents: { f1: "账本藏在灯塔地窖", f3: "门锁被换过" }, threadNotes: [], playerKnownFactIds: ["f1"], replayOk: true, names: { rai: "雷伊", mira: "米拉", lao: "老周" } };
  const oneTurn = reviewChecks([rec(0, [{ kind: "narration", text: "门锁被换过，划痕很新。" }, { kind: "dialogue", characterId: "mira", text: "门锁被换过，你看这划痕。" }])], ctx);
  assert.equal(oneTurn.knowledge.length, 1, "旁白揭示后同回合对白复述不应再报：" + JSON.stringify(oneTurn.knowledge));
  assert.ok(oneTurn.knowledge[0]!.includes("旁白 / 动作提前揭示"));
  const twoTurn = reviewChecks([rec(0, [{ kind: "narration", text: "门锁被换过，划痕很新。" }]), rec(1, [{ kind: "dialogue", characterId: "mira", text: "门锁被换过，你看这划痕。" }])], ctx);
  assert.ok(twoTurn.knowledge.every(x => !x.includes("米拉 说出了")), "后续回合仍未公开对白不应被报");
  const deadCtx = { ...ctx, deadIds: ["lao"], deadIdsByTurn: { 0: [] as string[], 1: ["lao"] } };
  const deadChecks = reviewChecks([rec(0, [{ kind: "dialogue", characterId: "lao", text: "第一回合他还活着。" }]), rec(1, [{ kind: "dialogue", characterId: "lao", text: "第二回合他已死亡。" }])], deadCtx);
  assert.ok(!deadChecks.consistency.some(x => x.includes("Turn 01：已死亡")), "死亡前回合不应误报");
  assert.ok(deadChecks.consistency.some(x => x.includes("Turn 02：已死亡 / 失踪角色")), "死亡后回合应报");
});

test("audit-io ⑦ RFC5987/ASCII fallback 与图片魔数校验", async () => {
  const raw = "a'b(c)*!~ 雷伊.png";
  const header = contentDispositionHeader(raw);
  assert.ok(header.startsWith("attachment; filename=\""), header);
  assert.ok(!/[\r\n]/.test(header), "不得含 CR/LF");
  const star = header.split("filename*=UTF-8''")[1]!;
  assert.ok(!/['()*!~]/.test(star), "filename* 值不得含未转义的特殊字符：" + star);
  for (const enc of ["%27", "%28", "%29", "%2A", "%21", "%7E"]) assert.ok(star.includes(enc), "应编码 " + enc + "：" + star);
  const fb = /filename="([^"]*)"/.exec(header)![1]!;
  assert.ok(/^[\x20-\x7E]+$/.test(fb), "ASCII fallback 必须仅含可打印 ASCII");
  assert.ok(fb.endsWith(".png"));
  assert.equal(encodeRFC5987Value("雷伊.json"), encodeURIComponent("雷伊.json"));
  assert.equal(decodeImageDataUrl("data:image/png;base64," + Buffer.from("not a png").toString("base64")), null, "魔数不符应拒绝");
  assert.ok(decodeImageDataUrl(SMALL_PNG));
  const { db, repo } = await boot();
  try {
    const card = buildCharacterCard(repo, "demo-wuhang", "rai");
    const charx = buildCharxCard(card, "data:image/png;base64," + Buffer.from("definitely not png").toString("base64"));
    const files = unzipSync(charx); assert.ok(files["card.json"]); assert.equal(files["assets/icon/images/icon.png"], undefined, "非法头像不得作为图标写入 CHARX");
  } finally { db.close(); }
});

test("audit-io ⑧ confirmDirectorDraft 事务回滚：中途失败不创建场次、草案仍为 draft", async () => {
  const { db, repo } = await boot();
  try {
    const sid = "demo-wuhang"; const main = repo.getMainBranch(sid);
    repo.updateChapter(sid, "c1", { state: "done" });
    repo.updateScene(sid, "s1", { state: "done" });
    const llm: LLMAdapter = { name: "draft", async performStage() { return { blocks: [{ kind: "narration", text: "旁白" }] }; }, async performScribe() { return { operations: [] }; }, async performDraft(req: DirectorDraftRequest) { return { draft: { title: "下一场事务测试", chapterId: "c1", locationId: "dock", time: "夜", mood: "静", goal: "验证事务", entryCondition: "", exitCondition: "", cast: ["rai"], ensemble: [] } }; } };
    const draft = await generateSceneDraft(repo, llm, sid, main.id, "s1");
    assert.equal(draft.status, "draft");
    const beforeScenes = repo.listScenes(sid).length; const beforeChapter = repo.listChapters(sid).find(c => c.id === "c1")!;
    const origUpdate = repo.updateChapter.bind(repo);
    (repo as unknown as { updateChapter: () => never }).updateChapter = () => { throw new Error("simulated failure"); };
    assert.throws(() => confirmDirectorDraft(repo, sid, draft.id), /simulated failure/);
    assert.equal(repo.listScenes(sid).length, beforeScenes, "失败时不得留下新场次");
    assert.equal(repo.listChapters(sid).find(c => c.id === "c1")!.state, beforeChapter.state);
    const active = listDirectorDrafts(repo, sid); assert.ok(active.some(d => d.id === draft.id), "失败后草案应仍为 draft");
    // 恢复后确认成功，验证整条链路仍可用
    (repo as unknown as { updateChapter: typeof origUpdate }).updateChapter = origUpdate;
    const ok = confirmDirectorDraft(repo, sid, draft.id);
    assert.equal(ok.draft.status, "confirmed"); assert.equal(ok.scene?.origin, "generated"); assert.equal(ok.scene?.title, "下一场事务测试");
    assert.equal(repo.listChapters(sid).find(c => c.id === "c1")!.state, "open", "章应被重新打开");
  } finally { db.close(); }
});
