// M3 建议 4/5：用户 persona（跨剧本用户档案）与内心独白（仅我的角色可见的私密记录）。
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { unzipSync, strFromU8 } from "fflate";
import { openDatabase, Repo, seedDemo, createApp, runtimeScriptedAdapter, exportScriptPackage, importScriptPackage, getPersona, savePersona, normalizePersona, hasPersonaFields, TurnRunner } from "../packages/server/src/index.ts";
import { buildContext, estimateTokens, personaLineForContext, type BuildInput } from "../packages/engine/src/context.ts";
import type { LLMAdapter } from "../packages/server/src/llm.ts";
import type { Server } from "node:http";

const sha = (bytes: Uint8Array) => createHash("sha256").update(Buffer.from(bytes)).digest("hex");
async function boot(makeLlm: () => LLMAdapter = () => runtimeScriptedAdapter()) {
  const db = openDatabase(":memory:"); const repo = new Repo(db); await seedDemo(repo);
  const server: Server = createApp(repo, { makeLlm });
  await new Promise<void>(r => (server as unknown as { listen: (port: number, host: string, cb: () => void) => void }).listen(0, "127.0.0.1", r));
  const addr = server.address(); const port = typeof addr === "object" && addr ? addr.port : 0; const base = "http://127.0.0.1:" + port;
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const h: Record<string, string> = { ...headers }; if (body !== undefined) h["Content-Type"] = "application/json";
    const res = await fetch(base + path, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await res.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* text */ }
    return { status: res.status, json, text, headers: res.headers };
  };
  return { db, repo, server, call, base };
}
function cleanup(t: { after: (fn: () => unknown) => void }, server: Server, db: { close: () => void }) { t.after(async () => { (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.(); await new Promise<void>(r => server.close(() => r())); db.close(); }); }

function contextInput(repo: Repo, scriptOverride?: Record<string, unknown>): BuildInput {
  const script = scriptOverride || repo.getScript("demo-wuhang")!;
  const scene = repo.listScenes("demo-wuhang")[0]!; const chapter = repo.listChapters("demo-wuhang")[0];
  const state = repo.stateAt(repo.getMainBranch("demo-wuhang").id, Infinity);
  return { script: script as never, chapter, scene, state, characters: state.characters, threads: repo.listThreads("demo-wuhang"), recent: [{ index: 1, text: "（旁白）雾很浓。" }], summaries: {}, lore: repo.listLore("demo-wuhang"), budget: { rules: 400 } };
}

test("M3-4/5 ① 用户档案：默认空；设置合并 / 清除；只在规则预算内注入【用户档案】；不设置时上下文完全不变；多剧本共用", async () => {
  const db = openDatabase(":memory:"); const repo = new Repo(db); await seedDemo(repo);
  assert.equal(hasPersonaFields(getPersona(repo)), false, "默认无 persona");
  assert.equal(personaLineForContext(getPersona(repo)), "");
  const base = contextInput(repo);
  const without = buildContext(base);
  const withEmpty = buildContext({ ...base, persona: normalizePersona({}) });
  assert.deepEqual(withEmpty, without, "不设置 / 空 persona 时上下文完全一致，无影响");
  savePersona(repo, { address: "小岚", name: "阿岚", pronouns: "ta", catchphrase: "慢慢来", petPeeves: "不要叫我老板", playPreferences: "轻松悬疑，别太血腥" });
  savePersona(repo, { catchphrase: "慢慢来，别急" });
  let p = getPersona(repo);
  assert.equal(p.address, "小岚", "合并更新不清除其他字段"); assert.equal(p.catchphrase, "慢慢来，别急"); assert.equal(p.name, "阿岚");
  savePersona(repo, { pronouns: "" }); p = getPersona(repo); assert.equal(p.pronouns, "", "空串清除该字段"); assert.equal(p.address, "小岚");
  const built = buildContext({ ...base, persona: p });
  const rules = built.sections.find(s => s.key === "rules")!;
  assert.ok(rules.text.includes("【用户档案】"), "用户档案进入规则段");
  assert.ok(rules.text.includes("称呼用户为「小岚」") && rules.text.includes("称呼用户（玩家角色）"));
  assert.ok(rules.text.includes("阿岚") && rules.text.includes("雷点（请避免）：不要叫我老板") && rules.text.includes("轻松悬疑"));
  assert.ok(estimateTokens(rules.text) <= base.budget!.rules!, "规则段（含 persona）不超规则预算：" + estimateTokens(rules.text));
  const other = buildContext({ ...base, script: { ...(base.script as object), id: "other", title: "另一本剧", premise: "另一个故事" } as never, persona: p });
  const otherRules = other.sections.find(s => s.key === "rules")!;
  assert.ok(otherRules.text.includes("【用户档案】") && otherRules.text.includes("称呼用户为「小岚」"), "另一剧本同样注入");
  const tightBase = { ...base, budget: { rules: 20 } };
  const tightWithout = buildContext(tightBase);
  const tight = buildContext({ ...tightBase, persona: p });
  assert.ok(!tight.sections.find(s => s.key === "rules")!.text.includes("【用户档案】"), "规则预算不足时不注入 persona");
  assert.ok(tight.dropped.some(d => d.what === "用户档案"), "记录 persona 被丢弃的原因");
  assert.equal(tight.sections.find(s => s.key === "rules")!.text, tightWithout.sections.find(s => s.key === "rules")!.text, "不挤占既有规则");
  db.close();
});

test("M3-4/5 ② Persona HTTP 与回合注入：GET/PUT、合并、清空；主演出 systemText 带【用户档案】", async (t) => {
  const { db, server, call } = await boot(); cleanup(t, server, db as never);
  const g0 = await call("GET", "/api/settings/persona");
  assert.equal(g0.status, 200); assert.equal(hasPersonaFields(g0.json), false);
  const put = await call("PUT", "/api/settings/persona", { address: "小岚", name: "阿岚", catchphrase: "慢慢来", petPeeves: "别叫我老板", playPreferences: "轻松悬疑", pronouns: "ta" });
  assert.equal(put.status, 200); assert.equal(put.json.address, "小岚"); assert.equal(put.json.name, "阿岚");
  const put2 = await call("PUT", "/api/settings/persona", { address: "小岚二号" });
  assert.equal(put2.json.address, "小岚二号"); assert.equal(put2.json.name, "阿岚", "未给的字段保留");
  assert.equal((await call("GET", "/api/settings/persona")).json.address, "小岚二号");
  const turn = await call("POST", "/api/scripts/demo-wuhang/turns", { sceneId: "s1", speaker: "director", input: "让米拉开口。" });
  assert.equal(turn.status, 200, turn.text); assert.equal(turn.json.status, "ok", JSON.stringify(turn.json.errors));
  assert.ok(turn.json.turn.manifest.systemText.includes("【用户档案】"), "回合 systemText 注入 persona");
  assert.ok(turn.json.turn.manifest.systemText.includes("称呼用户为「小岚二号」") && turn.json.turn.manifest.systemText.includes("用户扮演偏好：轻松悬疑"));
  const cleared = await call("PUT", "/api/settings/persona", { address: "", name: "", pronouns: "", catchphrase: "", petPeeves: "", playPreferences: "" });
  assert.equal(hasPersonaFields(cleared.json), false, "全部清空");
  const turn2 = await call("POST", "/api/scripts/demo-wuhang/turns", { sceneId: "s1", speaker: "director", input: "继续。" });
  assert.equal(turn2.status, 200, turn2.text);
  assert.ok(!turn2.json.turn.manifest.systemText.includes("【用户档案】"), "清空后回合不再注入");
});

test("M3-4/5 ③ 剧本包默认不带 persona；可选携带；导入带 persona 的包恢复本机用户档案；默认包导入不改", async () => {
  const db = openDatabase(":memory:"); const repo = new Repo(db); await seedDemo(repo);
  const saved = savePersona(repo, { address: "小岚", name: "阿岚", catchphrase: "慢慢来" });
  const def = exportScriptPackage(repo, "demo-wuhang"); const defFiles = unzipSync(def);
  assert.ok(!Object.keys(defFiles).includes("persona.json"), "默认导出不带 persona.json");
  assert.ok(!(JSON.parse(strFromU8(defFiles["manifest.json"]!)).files || {})["persona.json"]);
  const withP = exportScriptPackage(repo, "demo-wuhang", { includePersona: true }); const f2 = unzipSync(withP);
  assert.ok(f2["persona.json"], "可选携带 persona.json");
  const man = JSON.parse(strFromU8(f2["manifest.json"]!)); assert.equal(man.files["persona.json"], sha(f2["persona.json"]!), "manifest 记录 persona.json 哈希");
  assert.deepEqual(JSON.parse(strFromU8(f2["persona.json"]!)), saved, "内容与本地档案一致");
  repo.setSetting("persona", {}); assert.equal(hasPersonaFields(getPersona(repo)), false);
  const result: any = importScriptPackage(repo, withP);
  assert.equal(result.personaImported, true, "导入带档案的包恢复本机 persona");
  assert.equal(getPersona(repo).address, "小岚"); assert.equal(getPersona(repo).name, "阿岚");
  savePersona(repo, { address: "本地保留" });
  const imported2 = importScriptPackage(repo, def);
  assert.equal(imported2.personaImported, false); assert.equal(getPersona(repo).address, "本地保留", "默认包导入不会覆盖本机用户档案");
  repo.setSetting("persona", {});
  const f3 = unzipSync(exportScriptPackage(repo, "demo-wuhang", { includePersona: true })); assert.ok(!f3["persona.json"], "未设置 persona 时不生成 persona.json");
  db.close();
});

test("M3-4/5 ③b 剧本包 HTTP：/export 默认不带 / ?includePersona=1 带 persona.json；导入响应 personaImported", async (t) => {
  const { db, server, call, base } = await boot(); cleanup(t, server, db as never);
  await call("PUT", "/api/settings/persona", { address: "小岚", name: "阿岚" });
  const getPkg = async (q: string) => { const res = await fetch(base + "/api/scripts/demo-wuhang/export" + q); assert.equal(res.status, 200); return new Uint8Array(await res.arrayBuffer()); };
  const def = await getPkg(""); assert.ok(!Object.keys(unzipSync(def)).includes("persona.json"));
  const withP = await getPkg("?includePersona=1"); const files = unzipSync(withP); assert.ok(files["persona.json"]);
  const man = JSON.parse(strFromU8(files["manifest.json"]!)); assert.equal(man.files["persona.json"], sha(files["persona.json"]!));
  // 清掉本机 persona，再通过导入带档案的包恢复
  await call("PUT", "/api/settings/persona", { address: "", name: "", catchphrase: "", petPeeves: "", playPreferences: "", pronouns: "" });
  const impRes = await fetch(base + "/api/scripts/import/package", { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: Buffer.from(withP) });
  const impText = await impRes.text(); assert.equal(impRes.status, 201, impText); const imp = JSON.parse(impText);
  assert.equal(imp.personaImported, true); assert.equal((await call("GET", "/api/settings/persona")).json.address, "小岚");
});

test("M3-4/5 ④ 内心独白 HTTP：需要我的角色；保存不写回合 / 事件 / 状态；只按当前我的角色与分支可见；可回看 / 删除", async (t) => {
  const { db, server, call } = await boot(); cleanup(t, server, db as never);
  const before = (await call("GET", "/api/scripts/demo-wuhang")).json;
  assert.equal((await call("POST", "/api/scripts/demo-wuhang/monologues", { sceneId: "s1", text: "还在码头的心里话" })).status, 400, "没有我的角色 → 400");
  assert.deepEqual((await call("GET", "/api/scripts/demo-wuhang/monologues")).json.monologues, [], "没有我的角色时列表为空");
  assert.equal((await call("PATCH", "/api/scripts/demo-wuhang", { playerCharacterId: "rai", mode: "immersive" })).status, 200);
  assert.equal((await call("GET", "/api/scripts/demo-wuhang/monologues")).json.monologues.length, 0);
  const text = "我觉得塞拉斯在撒谎，钥匙一定不在他身上。";
  const add = await call("POST", "/api/scripts/demo-wuhang/monologues", { sceneId: "s1", text });
  assert.equal(add.status, 201, add.text); const m = add.json.monologue;
  assert.equal(m.characterId, "rai"); assert.equal(m.text, text); assert.equal(m.sceneId, "s1"); assert.ok(m.id && m.createdAt);
  assert.equal((await call("POST", "/api/scripts/demo-wuhang/monologues", { sceneId: "s1", text: "   " })).status, 400);
  assert.equal((await call("POST", "/api/scripts/demo-wuhang/monologues", { sceneId: "s1", text: "字".repeat(1001) })).status, 400);
  assert.equal((await call("POST", "/api/scripts/demo-wuhang/monologues", { sceneId: "nope", text: "x" })).status, 404);
  const after = (await call("GET", "/api/scripts/demo-wuhang")).json;
  assert.deepEqual(after.turns, before.turns, "心声不新增 / 不修改回合");
  assert.deepEqual(after.events, before.events, "心声不产生事件");
  assert.deepEqual(after.characters.map((c: any) => c.state), before.characters.map((c: any) => c.state), "心声不改状态");
  assert.ok(!JSON.stringify(after.turns).includes("钥匙一定不在他身上"), "公开回合里没有心声");
  const list1 = await call("GET", "/api/scripts/demo-wuhang/monologues");
  assert.equal(list1.status, 200); assert.equal(list1.json.monologues.length, 1); assert.equal(list1.json.monologues[0].text, text);
  const br = await call("POST", "/api/scripts/demo-wuhang/branches", { name: "支线 B", fromSeq: 1 }); assert.equal(br.status, 201, br.text); const bid = br.json.branch.id;
  const listB = await call("GET", "/api/scripts/demo-wuhang/monologues", undefined, { "X-Branch-Id": bid });
  assert.equal(listB.json.monologues.length, 0, "分支隔离：新分支不显示主线心声");
  const del = await call("DELETE", "/api/scripts/demo-wuhang/monologues/" + encodeURIComponent(m.id));
  assert.equal(del.status, 200, del.text); assert.equal(del.json.ok, true);
  assert.equal((await call("GET", "/api/scripts/demo-wuhang/monologues")).json.monologues.length, 0, "删除后可回看为空");
  assert.equal((await call("DELETE", "/api/scripts/demo-wuhang/monologues/" + encodeURIComponent(m.id))).status, 404);
  const add2 = await call("POST", "/api/scripts/demo-wuhang/monologues", { sceneId: "s1", text: "第二条" }); assert.equal(add2.status, 201);
  assert.equal((await call("PATCH", "/api/scripts/demo-wuhang", { playerCharacterId: "mira" })).status, 200);
  assert.equal((await call("GET", "/api/scripts/demo-wuhang/monologues")).json.monologues.length, 0, "换成另一个我的角色后不显示旧角色的心声");
  assert.equal((await call("DELETE", "/api/scripts/demo-wuhang/monologues/" + encodeURIComponent(add2.json.monologue.id))).status, 404, "不能删除其他我的角色的心声");
  await call("PATCH", "/api/scripts/demo-wuhang", { playerCharacterId: "rai" });
  assert.equal((await call("GET", "/api/scripts/demo-wuhang/monologues")).json.monologues.length, 1);
});

test("M3-4/5 ⑤ 内心独白只在我的视角作为私密【你的心声】注入主演出；不进入公开正文 / 场记 / 事件；其他视角不读取", async () => {
  const db = openDatabase(":memory:"); const repo = new Repo(db); await seedDemo(repo);
  repo.updateScriptMeta("demo-wuhang", { playerCharacterId: "rai", mode: "immersive" });
  const branch = repo.getMainBranch("demo-wuhang");
  repo.addMonologue("demo-wuhang", branch.id, "s1", "rai", "我觉得塞拉斯在撒谎，钥匙一定不在他身上。");
  const mock: LLMAdapter = {
    name: "mock",
    async performStage() { return { blocks: [{ kind: "narration", text: "雾更浓了。" }] }; },
    async performScribe() { return { operations: [] }; },
  };
  const runner = new TurnRunner(repo, mock);
  const r1 = await runner.runTurn({ scriptId: "demo-wuhang", branchId: branch.id, sceneId: "s1", speaker: "rai", input: "我点点头。", playerView: true });
  assert.equal(r1.status, "ok", JSON.stringify(r1.errors));
  const man1: any = r1.turn.manifest;
  assert.equal(man1.privateNoteCount, 1, "我的视角回合记录私密心声条数");
  assert.ok(String(man1.systemText).includes("【你的心声（仅你可见，其他角色不可知）】"), "主演出系统提示带私密声道");
  assert.ok(String(man1.systemText).includes("塞拉斯在撒谎"), "心声内容进入私密提示");
  assert.ok(!JSON.stringify(r1.turn.blocks).includes("塞拉斯在撒谎"), "心声不进入公开舞台正文");
  assert.ok(!JSON.stringify(repo.listTurns(branch.id).map(t => ({ input: t.input, blocks: t.blocks, swipes: t.swipes, stateResult: t.stateResult }))).includes("塞拉斯在撒谎"), "回合公开内容不含心声（仅 manifest.systemText 私密提示包含）");
  assert.ok(!JSON.stringify(repo.listEvents(branch.id)).includes("塞拉斯在撒谎"), "事件表不含心声");
  const r2 = await runner.runTurn({ scriptId: "demo-wuhang", branchId: branch.id, sceneId: "s1", speaker: "rai", input: "我转身。", playerView: false });
  assert.equal(r2.status, "ok", JSON.stringify(r2.errors));
  const man2: any = r2.turn.manifest;
  assert.equal(man2.privateNoteCount, 0, "非我的视角不读取心声");
  assert.ok(!String(man2.systemText).includes("【你的心声"), "非我的视角系统提示不包含心声");
  assert.equal(repo.listMonologues("demo-wuhang", branch.id, "rai").length, 1, "心声记录仍在（删除前）");
  db.close();
});
