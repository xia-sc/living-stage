// {{USER}} 占位符扩展：共享解析、人物预设新字段（personality / background / autoPlayerCharacter）、
// Authoring Draft / .lspkg 导入替换与默认我的角色选择、MCP get_persona、上下文角色名去冲突。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { unzipSync, zipSync, strToU8, strFromU8 } from "fflate";
import { openDatabase, Repo, seedDemo, createApp, exportScriptPackage, importScriptPackage, savePersona, getPersona, normalizePersona } from "../packages/server/src/index.ts";
import { USER_NAME_MAX, hasUserPlaceholder, isUserPlaceholderName, replaceUserPlaceholder } from "../packages/engine/src/user-placeholder.ts";
import { prepareAuthoringDraftUser, parseAuthoringDraft } from "../packages/engine/src/authoring.ts";
import { buildContext, personaLineForContext } from "../packages/engine/src/context.ts";
import { callTool } from "../packages/mcp/src/tools.ts";
import type { Server } from "node:http";

const EXAMPLE_PATH = "skills/living-stage-author/examples/example-draft.json";
function exampleDraft(): Record<string, any> { return JSON.parse(readFileSync(EXAMPLE_PATH, "utf8")); }
function clone<T>(v: T): T { return JSON.parse(JSON.stringify(v)) as T; }
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(Buffer.from(bytes)).digest("hex");

async function boot() {
  const db = openDatabase(":memory:"); const repo = new Repo(db); await seedDemo(repo);
  const server: Server = createApp(repo);
  await new Promise<void>(r => (server as unknown as { listen: (port: number, host: string, cb: () => void) => void }).listen(0, "127.0.0.1", r));
  const addr = server.address(); const port = typeof addr === "object" && addr ? addr.port : 0; const base = "http://127.0.0.1:" + port;
  const call = async (method: string, path: string, body?: unknown) => {
    const headers: Record<string, string> = {}; if (body !== undefined) headers["Content-Type"] = "application/json";
    const res = await fetch(base + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await res.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* text */ }
    return { status: res.status, json, text };
  };
  return { db, repo, server, base, call };
}
function cleanup(t: { after: (fn: () => unknown) => void }, server: Server, db: { close: () => void }) {
  t.after(async () => { (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.(); await new Promise<void>(r => server.close(() => r())); db.close(); });
}

function replaceStringsDeep(value: unknown, from: string, to: string): unknown {
  if (typeof value === "string") return value.split(from).join(to);
  if (Array.isArray(value)) return value.map(v => replaceStringsDeep(v, from, to));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = replaceStringsDeep(v, from, to);
    return out;
  }
  return value;
}

/** 改写已导出的 .lspkg：对包内 JSON 应用转换并更新 manifest 哈希；可选加入 persona.json。 */
function rewritePackage(bytes: Uint8Array, transform: (name: string, obj: unknown) => unknown, extra?: Record<string, unknown>): Uint8Array {
  const files = unzipSync(bytes);
  const manifest = JSON.parse(strFromU8(files["manifest.json"]!)) as { files: Record<string, string> };
  for (const name of Object.keys(manifest.files)) {
    if (!name.endsWith(".json") || name === "manifest.json" || name === "persona.json") continue;
    const raw = JSON.parse(strFromU8(files[name]!));
    const next = transform(name, raw);
    if (next === undefined) continue;
    const b = strToU8(JSON.stringify(next));
    files[name] = b; manifest.files[name] = sha256(b);
  }
  if (extra) {
    for (const [name, value] of Object.entries(extra)) {
      const b = strToU8(JSON.stringify(value));
      files[name] = b; manifest.files[name] = sha256(b);
    }
  }
  files["manifest.json"] = strToU8(JSON.stringify(manifest));
  return zipSync(files);
}

test("USER ① 共享占位符规则 + 人物预设新字段与上下文注入（含我的角色去冲突）", () => {
  assert.equal(hasUserPlaceholder("让 {{USER}} 进门"), true);
  assert.equal(hasUserPlaceholder("让 {{ user }} 进门"), true);
  assert.equal(hasUserPlaceholder("普通文本"), false);
  assert.equal(isUserPlaceholderName(" {{USER}} "), true);
  assert.equal(isUserPlaceholderName("{{USER}}的同伴"), false);
  const rep = replaceUserPlaceholder("{{ user }} 与 {{USER}} 同行", "阿澈");
  assert.equal(rep.text, "阿澈 与 阿澈 同行"); assert.equal(rep.count, 2);
  assert.equal(USER_NAME_MAX, 20);

  const p = normalizePersona({ name: "阿澈", personality: "冷静、嘴硬", background: "旧港长大的档案员", autoPlayerCharacter: true });
  assert.equal(p.personality, "冷静、嘴硬"); assert.equal(p.background, "旧港长大的档案员"); assert.equal(p.autoPlayerCharacter, true);
  assert.equal(normalizePersona({ autoPlayerCharacter: "yes" }).autoPlayerCharacter, false, "开关只接受布尔 true");

  const line = personaLineForContext(p);
  assert.ok(line.includes("用户性格：冷静、嘴硬") && line.includes("用户背景：旧港长大的档案员"), "persona 新字段进入上下文");
  const withPlayer = personaLineForContext({ ...p, address: "小岚" }, "林岚");
  assert.ok(withPlayer.includes("玩家扮演的角色是「林岚」"), "已设置我的角色时明确角色名");
  assert.ok(withPlayer.includes("玩家本人性格：冷静、嘴硬") && withPlayer.includes("玩家偏好称呼「小岚」"));
  assert.ok(!withPlayer.includes("用户名字：") && !withPlayer.includes("NPC 对白可用"), "不再用档案名覆盖 / 冲突角色名");

  const script = { title: "测试", premise: "前提", style: "文风", narratorTone: "第三人称", rules: [], playerCharacterId: "rai" } as never;
  const scene = { id: "s1", chapterId: "c1", title: "第一场", locationId: "l1", time: "", mood: "", goal: "", entryCondition: "", exitCondition: "", cast: ["rai"], ensemble: [], state: "open", summary: "", order: 0 } as never;
  const state = { seq: 0, characters: {}, locations: {}, threads: {}, facts: {} } as never;
  const built = buildContext({
    script, scene, state, characters: {}, threads: [], recent: [], summaries: {}, lore: [], persona: p,
    characterNames: { rai: "林岚" }, budget: { rules: 400 },
  });
  const rules = built.sections.find(s => s.key === "rules")!.text;
  assert.ok(rules.includes("玩家扮演的角色是「林岚」") && rules.includes("玩家本人性格：冷静、嘴硬"));
  assert.ok(!rules.includes("用户名字：阿澈"));
});

test("USER ② Authoring Draft 预处理：{{USER}} 替换、默认我的角色优先级、自动加入第一场、隐藏事实 warning、冲突/引用拒绝", () => {
  const base = exampleDraft();
  base.draftId = "user-placeholder-test";
  base.mode = "director"; base.playerCharacterRef = null;
  delete base.opening;
  base.title = "{{USER}}的回响";
  base.characters[0].name = "{{USER}}";
  base.chapters[0].scenes[0].cast = base.chapters[0].scenes[0].cast.filter((r: string) => r !== "lin");
  // 让 {{USER}} 人物初始知道一条受限事实
  const restricted = base.facts.find((f: any) => Array.isArray(f.knownByRefs));
  restricted.knownByRefs.push("lin");

  // 离线校验模式（缺 userName）：保留占位符 + warning
  const noName = prepareAuthoringDraftUser(clone(base), { requireName: false });
  assert.equal(noName.ok, true); assert.equal(noName.info.used, true);
  assert.ok(noName.warnings.some(w => w.includes("{{USER}}")));
  assert.equal((noName.draft as any).characters[0].name, "{{USER}}");
  // 导入模式缺名字 → 拒绝
  const missing = prepareAuthoringDraftUser(clone(base), { requireName: true });
  assert.equal(missing.ok, false); assert.ok(missing.errors.join("").includes("用户档案"));

  // 有名字、开关关：替换文本与人物名，不自动设为我的角色，自动加入第一场 + 隐藏事实 warning
  const prep = prepareAuthoringDraftUser(clone(base), { userName: "阿澈", autoPlayerCharacter: false, requireName: true });
  assert.equal(prep.ok, true, prep.errors.join("；"));
  const out = prep.draft as any;
  assert.equal(out.title, "阿澈的回响");
  assert.equal(out.preview ?? "", "");
  assert.equal(out.characters[0].name, "阿澈");
  assert.equal(out.playerCharacterRef, null, "开关关时不自动设为我的角色");
  assert.ok(out.chapters[0].scenes[0].cast.includes("lin"), "自动加入第一场 cast");
  assert.equal(prep.info.autoAddedToFirstScene, true);
  assert.ok(prep.warnings.some(w => w.includes("第一场 cast")));
  assert.ok(prep.warnings.some(w => w.includes("受限事实")));
  assert.equal(prep.info.userCharacterRef, "lin");
  assert.equal(prep.info.boundPlayerCharacterRef, null);
  assert.ok(prep.info.replacedFields > 0);
  const parsedResolved = parseAuthoringDraft(out);
  assert.equal(parsedResolved.ok, true, parsedResolved.errors.join("；"));

  // persona 开关开 → 自动绑定我的角色
  const auto = prepareAuthoringDraftUser(clone(base), { userName: "阿澈", autoPlayerCharacter: true, requireName: true });
  assert.equal(auto.ok, true); assert.equal((auto.draft as any).playerCharacterRef, "lin");
  assert.equal(auto.info.boundPlayerCharacterRef, "lin");

  // userCharacterAsPlayer:false 覆盖全局开
  const optedOut = clone(base); optedOut.userCharacterAsPlayer = false;
  const noBind = prepareAuthoringDraftUser(optedOut, { userName: "阿澈", autoPlayerCharacter: true, requireName: true });
  assert.equal(noBind.ok, true); assert.equal((noBind.draft as any).playerCharacterRef, null);

  // 显式 playerCharacterRef 优先
  const explicit = clone(base); explicit.playerCharacterRef = "zhou"; explicit.userCharacterAsPlayer = true;
  const keepExplicit = prepareAuthoringDraftUser(explicit, { userName: "阿澈", autoPlayerCharacter: true, requireName: true });
  assert.equal(keepExplicit.ok, true); assert.equal((keepExplicit.draft as any).playerCharacterRef, "zhou");

  // 多个 {{USER}} 人物 / 重名 / 名字过长
  const two = clone(base); two.characters[1].name = "{{USER}}";
  const twoRes = prepareAuthoringDraftUser(two, { userName: "阿澈", requireName: true });
  assert.equal(twoRes.ok, false); assert.ok(twoRes.errors.join("").includes("只能有一个"));
  const collision = clone(base); collision.characters[1].name = "阿澈";
  const collRes = prepareAuthoringDraftUser(collision, { userName: "阿澈", requireName: true });
  assert.equal(collRes.ok, false); assert.ok(collRes.errors.join("").includes("冲突"));
  const longRes = prepareAuthoringDraftUser(clone(base), { userName: "名".repeat(21), requireName: true });
  assert.equal(longRes.ok, false); assert.ok(longRes.errors.join("").includes("过长"));

  // ref / draftId / 字段名不替换，校验拒绝
  const badRef = clone(base); badRef.characters[0].ref = "{{USER}}";
  const badPrep = prepareAuthoringDraftUser(badRef, { userName: "阿澈", requireName: true });
  assert.equal((badPrep.draft as any).characters[0].ref, "{{USER}}", "ref 不被替换");
  assert.equal(parseAuthoringDraft(badPrep.draft).ok, false, "ref 含占位符应被校验拒绝");
  const badKey = clone(base); badKey.characters[0].profile = { "{{USER}}": "值" };
  assert.equal(parseAuthoringDraft(badKey).ok, false, "字段名含 {{USER}} 应被校验拒绝");
  const rawParse = parseAuthoringDraft(clone(base));
  assert.ok(rawParse.warnings.some(w => w.includes("{{USER}}")), "校验阶段给占位符 warning");
});

test("USER ③ .lspkg 剧本包：全包一致替换、默认我的角色、包内 persona 优先、缺名字阻断、重名冲突", async () => {
  const db = openDatabase(":memory:"); const repo = new Repo(db); await seedDemo(repo);
  const exported = exportScriptPackage(repo, "demo-wuhang");
  // 把包内出现的「雷伊」全部换成 {{USER}}（含人物名、文本、回合 / 事实等）
  const tmpl = rewritePackage(exported, (_name, obj) => replaceStringsDeep(obj, "雷伊", "{{USER}}"));
  const before = repo.listScripts().length;
  // 缺名字 → 阻断，不写库
  repo.setSetting("persona", {});
  assert.throws(() => importScriptPackage(repo, tmpl), /用户档案/);
  assert.equal(repo.listScripts().length, before, "阻断时不写库");

  // 本机 persona 有名字 + 默认开关开，包内无 persona.json → 用本机名字并默认设为我的角色
  savePersona(repo, { name: "阿澈", personality: "冷静", background: "旧港", autoPlayerCharacter: true });
  const r1 = importScriptPackage(repo, tmpl);
  assert.equal(r1.userPlaceholder.used, true); assert.equal(r1.userPlaceholder.name, "阿澈");
  assert.equal(r1.userPlaceholder.boundPlayerCharacter, true);
  const chars1 = repo.listCharacters(r1.scriptId);
  const userChar = chars1.find(c => c.name === "阿澈");
  assert.ok(userChar, "人物名替换为 persona 名字");
  assert.equal(repo.getScript(r1.scriptId)!.playerCharacterId, userChar!.id, "开关开时默认设为我的角色");
  assert.ok(!JSON.stringify(chars1).includes("{{USER}}"));
  assert.ok(!JSON.stringify(repo.listTurns(repo.getMainBranch(r1.scriptId).id)).includes("{{USER}}"), "回合文本也一致替换（若原包含名字）");
  assert.ok(!JSON.stringify(repo.stateAt(repo.getMainBranch(r1.scriptId).id, Infinity).facts).includes("{{USER}}"));

  // 包内 persona.json 优先（方案 A）：用包内名字替换，并写入本机档案；开关跟随包内（false 覆盖本机 true）
  savePersona(repo, { name: "本机阿澈", autoPlayerCharacter: true });
  const withPkgPersona = rewritePackage(exported, (_name, obj) => replaceStringsDeep(obj, "雷伊", "{{USER}}"), {
    "persona.json": { name: "包里阿澈", personality: "温和", autoPlayerCharacter: false },
  });
  const r2 = importScriptPackage(repo, withPkgPersona);
  assert.equal(r2.userPlaceholder.name, "包里阿澈"); assert.equal(r2.userPlaceholder.boundPlayerCharacter, false);
  assert.equal(r2.personaImported, true);
  assert.equal(getPersona(repo).name, "包里阿澈");
  assert.ok(repo.listCharacters(r2.scriptId).some(c => c.name === "包里阿澈"));
  assert.ok(!repo.getScript(r2.scriptId)!.playerCharacterId, "包内开关 false 时不设为我的角色");

  // 重名冲突：另一位人物正好叫头像名 → 报错不写库
  savePersona(repo, { name: "阿澈" });
  const conflictPkg = rewritePackage(exported, (name, obj) => {
    const out = replaceStringsDeep(obj, "雷伊", "{{USER}}");
    if (name === "characters.json") { const arr = out as any[]; if (arr[1]) arr[1].name = "阿澈"; }
    return out;
  });
  const beforeConflict = repo.listScripts().length;
  assert.throws(() => importScriptPackage(repo, conflictPkg), /冲突/);
  assert.equal(repo.listScripts().length, beforeConflict);
  db.close();
});

test("USER ④ Authoring HTTP / MCP：persona 工具返回新字段；导入 / 更新替换 {{USER}}；开关与 userCharacterAsPlayer 控制我的角色", async (t) => {
  const { db, repo, server, base, call } = await boot(); cleanup(t, server, db as never);
  const save = await call("PUT", "/api/settings/persona", { name: "阿澈", personality: "冷静", background: "旧港", autoPlayerCharacter: false });
  assert.equal(save.status, 200, save.text); assert.equal(save.json.personality, "冷静"); assert.equal(save.json.autoPlayerCharacter, false);
  assert.equal((await call("PUT", "/api/settings/persona", { autoPlayerCharacter: "yes" })).status, 400, "开关非布尔拒绝");

  const draft = exampleDraft();
  draft.draftId = "http-user-1"; draft.mode = "director"; draft.playerCharacterRef = null; delete draft.opening;
  draft.title = "{{USER}}的雾港";
  draft.characters[0].name = "{{USER}}";
  draft.characters[0].profile = { ...draft.characters[0].profile, personality: "", speechStyle: "", description: "" };
  draft.chapters[0].scenes[0].cast = draft.chapters[0].scenes[0].cast.filter((r: string) => r !== "lin");
  // 校验接口（用当前 persona 预览替换）
  const val = await call("POST", "/api/authoring/validate", { draft });
  assert.equal(val.status, 200, val.text); assert.equal(val.json.ok, true, JSON.stringify(val.json.errors));
  assert.ok(val.json.preview.includes("阿澈的雾港"));
  assert.equal(val.json.userPlaceholder.name, "阿澈");
  assert.ok(val.json.warnings.some((w: string) => w.includes("第一场 cast")));

  // 导入：开关关 → 替换但不设为我的角色
  const imp = await call("POST", "/api/authoring/import", { draft });
  assert.equal(imp.status, 201, imp.text);
  assert.equal(imp.json.title, "阿澈的雾港");
  assert.equal(imp.json.userPlaceholder.used, true); assert.equal(imp.json.userPlaceholder.name, "阿澈");
  let snap = (await call("GET", "/api/scripts/" + imp.json.scriptId)).json;
  const userChar1 = snap.characters.find((c: any) => c.name === "阿澈");
  assert.ok(userChar1);
  assert.ok(String(userChar1.profile.personality).includes("冷静"), "空的 profile 字段参考 persona 填充");
  assert.ok(String(userChar1.profile.description).includes("旧港"));
  assert.ok(snap.scenes[0].cast.includes(userChar1.id), "自动加入第一场");
  assert.ok(!snap.script.playerCharacterId, "开关关时不设我的角色");
  assert.ok(!JSON.stringify(snap.script).includes("{{USER}}"));

  // 更新：改回原名且 persona 开关开 → 自动绑定我的角色（explicit > 开关）
  draft.draftId = "http-user-1"; // 同 draftId 更新允许
  await call("PUT", "/api/settings/persona", { autoPlayerCharacter: true });
  draft.title = "{{USER}}的新标题";
  const up = await call("POST", "/api/authoring/update", { scriptId: imp.json.scriptId, draft, confirmed: true });
  assert.equal(up.status, 200, up.text);
  snap = (await call("GET", "/api/scripts/" + imp.json.scriptId)).json;
  assert.equal(snap.script.title, "阿澈的新标题");
  const linId = snap.characters.find((c: any) => c.name === "阿澈").id;
  assert.equal(snap.script.playerCharacterId, linId, "开关开时更新后设为我的角色");

  // userCharacterAsPlayer:false 覆盖全局开
  draft.userCharacterAsPlayer = false; draft.draftId = "http-user-2"; draft.title = "{{USER}}的不绑定";
  const imp2 = await call("POST", "/api/authoring/import", { draft });
  assert.equal(imp2.status, 201, imp2.text);
  assert.ok(!repo.getScript(imp2.json.scriptId)!.playerCharacterId);
  draft.userCharacterAsPlayer = true; draft.draftId = "http-user-3"; draft.title = "{{USER}}的绑定";
  const imp3 = await call("POST", "/api/authoring/import", { draft });
  assert.equal(imp3.status, 201, imp3.text);
  assert.ok(repo.getScript(imp3.json.scriptId)!.playerCharacterId, "userCharacterAsPlayer:true 显式绑定");

  // 缺名字 → 422 不写库
  await call("PUT", "/api/settings/persona", { name: "" });
  const before = repo.listScripts().length;
  draft.draftId = "http-user-4"; draft.userCharacterAsPlayer = null; delete draft.userCharacterAsPlayer;
  const noNameImp = await call("POST", "/api/authoring/import", { draft });
  assert.equal(noNameImp.status, 422, noNameImp.text); assert.ok(String(noNameImp.json.error).includes("用户档案"));
  assert.equal(repo.listScripts().length, before);

  // MCP get_persona 工具返回新字段 + 缺失提示；validate 可传 personaName 预览
  await call("PUT", "/api/settings/persona", { name: "阿澈", personality: "冷静", background: "旧港", autoPlayerCharacter: true });
  const personaRes = await callTool("living_stage_get_persona", {}, { baseUrl: base });
  assert.equal(personaRes.isError, undefined, personaRes.content[0]!.text);
  const personaJson = JSON.parse(personaRes.content[0]!.text);
  assert.equal(personaJson.name, "阿澈"); assert.equal(personaJson.personality, "冷静"); assert.equal(personaJson.background, "旧港");
  assert.equal(personaJson.autoPlayerCharacter, true); assert.equal(personaJson.configured, true); assert.equal(personaJson.hasName, true);
  assert.deepEqual(personaJson.missingFields, []);
  await call("PUT", "/api/settings/persona", { name: "", personality: "", background: "" });
  const missingJson = JSON.parse((await callTool("living_stage_get_persona", {}, { baseUrl: base })).content[0]!.text);
  assert.equal(missingJson.hasName, false); assert.ok(missingJson.missingFields.includes("name") && missingJson.missingFields.includes("personality"));
  const v = await callTool("living_stage_validate_draft", { draft, personaName: "阿澈", autoPlayerCharacter: true });
  const vJson = JSON.parse(v.content[0]!.text);
  assert.equal(vJson.ok, true, JSON.stringify(vJson.errors));
  assert.ok(vJson.preview.includes("阿澈的绑定"));
  assert.equal(vJson.userPlaceholder.boundPlayerCharacterRef, "lin");
});
