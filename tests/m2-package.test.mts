// M2-4 剧本类型（mode）、私有剧本包 .lspkg 导出 / 导入、冒险书 MD/HTML。
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { unzipSync, zipSync, strToU8, strFromU8 } from "fflate";
import { openDatabase, Repo, seedDemo, createApp, runtimeScriptedAdapter } from "../packages/server/src/index.ts";
import type { Server } from "node:http";

const SMALL_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(Buffer.from(bytes)).digest("hex");

async function boot() {
  const db = openDatabase(":memory:"); const repo = new Repo(db); await seedDemo(repo);
  const server: Server = createApp(repo, { makeLlm: () => runtimeScriptedAdapter() });
  await new Promise<void>(r => (server as unknown as { listen: (port: number, host: string, cb: () => void) => void }).listen(0, "127.0.0.1", r));
  const addr = server.address(); const port = typeof addr === "object" && addr ? addr.port : 0; const base = "http://127.0.0.1:" + port;
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const h: Record<string, string> = { ...headers }; if (body !== undefined) h["Content-Type"] = "application/json";
    const res = await fetch(base + path, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await res.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* text */ }
    return { status: res.status, json, text };
  };
  const exportPkg = async (id: string) => { const res = await fetch(base + "/api/scripts/" + encodeURIComponent(id) + "/export"); return { status: res.status, contentType: res.headers.get("content-type") || "", bytes: new Uint8Array(await res.arrayBuffer()) }; };
  const postBinary = async (path: string, bytes: Uint8Array) => { const res = await fetch(base + path, { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: Buffer.from(bytes) }); const text = await res.text(); let json: any = null; try { json = JSON.parse(text); } catch {} return { status: res.status, json, text }; };
  const getText = async (path: string, headers: Record<string, string> = {}) => { const res = await fetch(base + path, { headers }); return { status: res.status, contentType: res.headers.get("content-type") || "", text: await res.text() }; };
  return { db, repo, server, base, call, exportPkg, postBinary, getText };
}
function close(server: Server) { (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.(); return new Promise<void>(r => server.close(() => r())); }
function cleanup(t: { after: (fn: () => unknown) => void }, server: Server, db: { close: () => void }) { t.after(async () => { await close(server); db.close(); }); }

test("M2-4 ① 剧本类型 mode：默认 director，可 PATCH 为 immersive / 改回，非法值被拒；列表 / 快照携带", async (t) => {
  const { db, server, call } = await boot(); cleanup(t, server, db as never);
  const list0 = (await call("GET", "/api/scripts")).json; assert.equal(list0.scripts.length, 1); assert.equal(list0.scripts[0].mode, "director");
  assert.equal((await call("GET", "/api/scripts/demo-wuhang")).json.script.mode, "director");
  const p1 = await call("PATCH", "/api/scripts/demo-wuhang", { mode: "immersive" });
  assert.equal(p1.status, 200, p1.text); assert.equal(p1.json.script.mode, "immersive");
  assert.equal((await call("GET", "/api/scripts")).json.scripts[0].mode, "immersive");
  assert.equal((await call("GET", "/api/scripts/demo-wuhang")).json.script.mode, "immersive");
  const bad = await call("PATCH", "/api/scripts/demo-wuhang", { mode: "sandbox" });
  assert.equal(bad.status, 400, bad.text);
  assert.equal((await call("GET", "/api/scripts/demo-wuhang")).json.script.mode, "immersive", "被拒不影响原值");
  const back = await call("PATCH", "/api/scripts/demo-wuhang", { mode: "director" }); assert.equal(back.status, 200); assert.equal(back.json.script.mode, "director");
  // 新建空白剧本默认 director
  const created = await call("POST", "/api/scripts", { title: "类型测试", template: "blank" }); assert.equal(created.status, 201, created.text);
  assert.equal((await call("GET", "/api/scripts/" + created.json.scriptId)).json.script.mode, "director");
});

test("M2-4 ② 私有剧本包导出 / 导入往返：多 JSON + assets + 校验；新 id 还原状态 / 分支 / 回合 / 摘要 / 封面 / FTS，并可继续游玩", async (t) => {
  const { db, repo, server, call, exportPkg, postBinary } = await boot(); cleanup(t, server, db as never);
  // 准备：沉浸剧本 + 我的角色 + 封面 + 场摘要 + 支线（从 seq1 分叉并跑一轮）
  await call("PATCH", "/api/scripts/demo-wuhang", { mode: "immersive", playerCharacterId: "rai", cover: SMALL_PNG });
  assert.equal((await call("POST", "/api/scripts/demo-wuhang/scenes/s1/summary")).status, 200);
  assert.equal((await call("POST", "/api/scripts/demo-wuhang/chapters/c1/summary")).status, 200);
  const br = await call("POST", "/api/scripts/demo-wuhang/branches", { name: "支线 A", fromSeq: 1 });
  assert.equal(br.status, 201, br.text); const oldBranchId = br.json.branch.id;
  const bt = await call("POST", "/api/scripts/demo-wuhang/turns", { sceneId: "s1", speaker: "director", input: "支线测试行动。" }, { "X-Branch-Id": oldBranchId });
  assert.equal(bt.status, 200, bt.text); assert.equal(bt.json.status, "ok", JSON.stringify(bt.json.errors));
  const origMain = (await call("GET", "/api/scripts/demo-wuhang")).json;
  const origBranch = (await call("GET", "/api/scripts/demo-wuhang", undefined, { "X-Branch-Id": oldBranchId })).json;
  // 导出 zip
  const pkg = await exportPkg("demo-wuhang");
  assert.equal(pkg.status, 200); assert.ok(pkg.contentType.includes("zip"), pkg.contentType);
  const files = unzipSync(pkg.bytes); const names = Object.keys(files);
  for (const need of ["manifest.json", "script.json", "initial-state.json", "branches.json", "characters.json", "locations.json", "chapters.json", "scenes.json", "lore.json", "threads.json", "facts.json", "turns.json", "events.json", "summaries.json", "assets/cover.png"]) assert.ok(names.includes(need), "包内应有 " + need + "，实际：" + names.join(","));
  const manifest = JSON.parse(strFromU8(files["manifest.json"]!));
  assert.equal(manifest.format, "living-stage-package"); assert.equal(manifest.version, 1);
  assert.equal(manifest.title, "雾港谜案"); assert.equal(manifest.mode, "immersive"); assert.equal(manifest.cover, "assets/cover.png"); assert.equal(manifest.mainBranchId, origMain.mainBranchId);
  for (const [name, expected] of Object.entries(manifest.files as Record<string, string>)) {
    assert.ok(files[name], "manifest.files 列出但包内缺少：" + name); assert.equal(sha256(files[name]!), expected, "sha256 应匹配：" + name);
  }
  const scriptFile = JSON.parse(strFromU8(files["script.json"]!));
  assert.equal(scriptFile.title, "雾港谜案"); assert.equal(scriptFile.mode, "immersive"); assert.equal(scriptFile.playerCharacterId, "rai"); assert.equal(scriptFile.cover, undefined, "封面不内嵌在 script.json，改由 assets/cover 提供");
  assert.ok(files["assets/cover.png"]!.length > 10, "封面资产应存在");
  assert.ok((JSON.parse(strFromU8(files["branches.json"]!)) as unknown[]).length === 2, "应导出两条分支");
  assert.ok((JSON.parse(strFromU8(files["turns.json"]!)) as unknown[]).length === 3, "应导出 3 个回合（主线 2 + 支线 1）");
  assert.ok((JSON.parse(strFromU8(files["events.json"]!)) as unknown[]).length >= 3, "应导出各分支事件");
  // 导入 → 新剧本
  const imp = await postBinary("/api/scripts/import/package", pkg.bytes);
  assert.equal(imp.status, 201, imp.text); const newId = imp.json.scriptId; assert.ok(newId && newId !== "demo-wuhang"); assert.equal(imp.json.title, "雾港谜案");
  assert.equal((await call("GET", "/api/scripts")).json.scripts.length, 2, "导入生成一本新剧本");
  const newMain = (await call("GET", "/api/scripts/" + encodeURIComponent(newId))).json;
  // 元数据
  assert.equal(newMain.script.title, origMain.script.title); assert.equal(newMain.script.mode, "immersive"); assert.equal(newMain.script.playerCharacterId, "rai"); assert.equal(newMain.script.cover, SMALL_PNG, "封面资产应还原为 data URL");
  assert.equal(newMain.script.intro, origMain.script.intro); assert.equal(newMain.script.premise, origMain.script.premise);
  // 分支结构：新分支 id / 主分支 / 父子 / fromSeq 映射
  assert.equal(newMain.branches.length, 2); assert.notEqual(newMain.mainBranchId, origMain.mainBranchId); assert.equal(newMain.branchId, newMain.mainBranchId);
  const oldMainId = origMain.mainBranchId; const oldChild = origMain.branches.find((b: any) => b.id === oldBranchId); const newChild = newMain.branches.find((b: any) => b.name === "支线 A");
  assert.ok(oldChild && newChild); assert.equal(newChild.parentBranchId, newMain.mainBranchId, "父分支应映射为新主线"); assert.ok(newChild.fromSeq > 0, "fromSeq 应重映射为事件序号");
  assert.ok(newMain.events.some((e: any) => e.seq === newChild.fromSeq), "fromSeq 应指向导入后的真实事件序号");
  // 主线状态 / 事实 / 线索 / 回合（含 diff 与 eventSeq 重映射）
  const oldEventsAsc = (JSON.parse(strFromU8(files["events.json"]!)) as any[]).slice().sort((a, b) => a.seq - b.seq);
  const newEventsAsc = (repo.db.prepare("SELECT seq FROM events WHERE script_id = ? ORDER BY seq").all(newId) as { seq: number }[]);
  const seqRemap = new Map<number, number>(); oldEventsAsc.forEach((e, i) => seqRemap.set(e.seq, newEventsAsc[i]!.seq));
  const mapState = (state: any) => state ? { ...state, lastChangedSeq: seqRemap.get(state.lastChangedSeq) ?? state.lastChangedSeq } : state;
  assert.deepEqual(newMain.characters.map((c: any) => ({ id: c.id, name: c.name, tier: c.tier, state: mapState(c.state) })).sort((a: any, b: any) => a.id.localeCompare(b.id)), origMain.characters.map((c: any) => ({ id: c.id, name: c.name, tier: c.tier, state: mapState(c.state) })).sort((a: any, b: any) => a.id.localeCompare(b.id)), "人物状态应完全一致");
  assert.deepEqual(newMain.facts.map((f: any) => ({ id: f.id, content: f.content, certainty: f.certainty, knownBy: f.knownBy })).sort((a: any, b: any) => a.id.localeCompare(b.id)), origMain.facts.map((f: any) => ({ id: f.id, content: f.content, certainty: f.certainty, knownBy: f.knownBy })).sort((a: any, b: any) => a.id.localeCompare(b.id)));
  assert.deepEqual(newMain.threads.map((x: any) => ({ id: x.id, title: x.title, status: x.status, note: x.note })).sort((a: any, b: any) => a.id.localeCompare(b.id)), origMain.threads.map((x: any) => ({ id: x.id, title: x.title, status: x.status, note: x.note })).sort((a: any, b: any) => a.id.localeCompare(b.id)));
  assert.equal(newMain.turns.length, origMain.turns.length); assert.equal(newMain.turns.length, 2);
  const evSeqs = new Set(newMain.events.map((e: any) => e.seq));
  newMain.turns.forEach((nt: any, i: number) => { const ot = origMain.turns[i]; assert.equal(nt.input, ot.input); assert.deepEqual(nt.blocks, ot.blocks); assert.equal(nt.stateResult.status, ot.stateResult.status); assert.ok(evSeqs.has(nt.stateResult.eventSeq), "回合事件序号应重映射到导入事件"); if (Array.isArray(nt.stateResult.diff)) for (const d of nt.stateResult.diff) assert.ok(evSeqs.has(d.seq), "diff 的 seq 也应重映射"); });
  assert.notEqual(newMain.turns[0].id, origMain.turns[0].id, "回合 id 应重新生成避免主键冲突");
  // 支线快照一致
  const newBranchId = newChild.id;
  const newBranch = (await call("GET", "/api/scripts/" + encodeURIComponent(newId), undefined, { "X-Branch-Id": newBranchId })).json;
  assert.equal(newBranch.turns.length, origBranch.turns.length); assert.equal(newBranch.turns[0].input, origBranch.turns[0].input);
  assert.deepEqual(newBranch.characters.map((c: any) => ({ id: c.id, state: mapState(c.state) })).sort((a: any, b: any) => a.id.localeCompare(b.id)), origBranch.characters.map((c: any) => ({ id: c.id, state: mapState(c.state) })).sort((a: any, b: any) => a.id.localeCompare(b.id)), "支线基线状态与回合状态应一致");
  // 摘要 / 封面 / FTS
  assert.equal(newMain.scenes.find((s: any) => s.id === "s1").summary, origMain.scenes.find((s: any) => s.id === "s1").summary);
  assert.equal(newMain.scenes.find((s: any) => s.id === "s1").summaryMeta.kind, "final");
  assert.equal(newMain.chapters.find((c: any) => c.id === "c1").summary, origMain.chapters.find((c: any) => c.id === "c1").summary);
  const sumCount = Number((repo.db.prepare("SELECT COUNT(*) AS n FROM summaries WHERE script_id = ?").get(newId) as { n: number }).n); assert.ok(sumCount >= 2, "摘要表应还原，实际 " + sumCount);
  const hits = repo.searchLoreByFts(newId, ["灯塔"], 5); assert.ok(hits.some(e => e.id === "l1"), "导入后 FTS 应重建并可检索设定");
  // 导入后继续游玩
  const more = await call("POST", "/api/scripts/" + encodeURIComponent(newId) + "/turns", { sceneId: "s1", speaker: "director", input: "导入之后继续调查。" });
  assert.equal(more.status, 200, more.text); assert.equal(more.json.status, "ok", JSON.stringify(more.json.errors));
  assert.equal((await call("GET", "/api/scripts/" + encodeURIComponent(newId))).json.turns.length, 3, "导入的剧本可继续发送回合");
});

test("M2-4 ③ 导入校验：非 zip / 缺 manifest / 文件被篡改 / format 不符均被拒，且不产生半成品剧本", async (t) => {
  const { db, server, call, exportPkg, postBinary } = await boot(); cleanup(t, server, db as never);
  assert.equal((await postBinary("/api/scripts/import/package", strToU8("not a zip"))).status, 400);
  assert.equal((await postBinary("/api/scripts/import/package", zipSync({ "script.json": strToU8("{}") }))).status, 400, "缺 manifest 应拒");
  const good = await exportPkg("demo-wuhang");
  const files = unzipSync(good.bytes);
  const scriptObj = JSON.parse(strFromU8(files["script.json"]!)); scriptObj.title = "被篡改的标题"; files["script.json"] = strToU8(JSON.stringify(scriptObj));
  const tampered = zipSync(files);
  // 重新打包后 manifest 的 sha256 不再匹配
  const tp = await postBinary("/api/scripts/import/package", tampered);
  assert.equal(tp.status, 400, tp.text); assert.ok(String(tp.json.error).includes("校验失败"), tp.json.error);
  // format 不符
  const files2 = unzipSync(good.bytes); const man = JSON.parse(strFromU8(files2["manifest.json"]!)); man.format = "other-format"; files2["manifest.json"] = strToU8(JSON.stringify(man));
  assert.equal((await postBinary("/api/scripts/import/package", zipSync(files2))).status, 400);
  assert.equal((await call("GET", "/api/scripts")).json.scripts.length, 1, "失败导入不应产生新剧本");
});

test("M2-4 ④ 冒险书导出：Markdown / 自包含 HTML；含人物 / 章节 / 回合对白 / 场与章摘要 / 附录；HTML 全部转义且无脚本；非法 format 400", async (t) => {
  const { db, server, call, getText } = await boot(); cleanup(t, server, db as never);
  assert.equal((await call("POST", "/api/scripts/demo-wuhang/scenes/s1/summary")).status, 200);
  assert.equal((await call("POST", "/api/scripts/demo-wuhang/chapters/c1/summary")).status, 200);
  const md = await getText("/api/scripts/demo-wuhang/adventure?format=md");
  assert.equal(md.status, 200, md.text.slice(0, 200)); assert.ok(md.contentType.includes("text/markdown"), md.contentType);
  for (const needle of ["# 雾港谜案 · 冒险书", "导演剧本", "## 人物", "## 地点", "## 章节与演出", "第一章 · 雾港", "旧码头", "这个时辰不会有人来码头", "场摘要：", "章摘要：", "## 附录：设定与线索", "海雾", "门锁被换过"]) assert.ok(md.text.includes(needle), "Markdown 冒险书缺少：" + needle);
  const html = await getText("/api/scripts/demo-wuhang/adventure?format=html");
  assert.equal(html.status, 200); assert.ok(html.contentType.includes("text/html"), html.contentType);
  assert.ok(html.text.startsWith("<!doctype html>"), "HTML 应自包含完整文档");
  for (const needle of ["<h1>雾港谜案 · 冒险书</h1>", "<h2>人物</h2>", "<h2>章节与演出</h2>", "旧码头", "这个时辰不会有人来码头", "场摘要", "章摘要", "<h2>附录：设定与线索</h2>", "海雾"]) assert.ok(html.text.includes(needle), "HTML 冒险书缺少：" + needle);
  assert.ok(!/<script/i.test(html.text), "冒险书 HTML 不应包含脚本");
  // 转义测试：改标题为含 HTML 的字符串
  await call("PATCH", "/api/scripts/demo-wuhang", { title: "<雾港&谜案>" });
  const html2 = await getText("/api/scripts/demo-wuhang/adventure?format=html");
  assert.ok(html2.text.includes("<h1>&lt;雾港&amp;谜案&gt; · 冒险书</h1>"), "标题应被转义");
  assert.ok(!html2.text.includes("<雾港&谜案>"), "不得出现未转义标题");
  const md2 = await getText("/api/scripts/demo-wuhang/adventure?format=md");
  assert.ok(md2.text.includes("# <雾港&谜案> · 冒险书"));
  assert.equal((await getText("/api/scripts/demo-wuhang/adventure?format=xml")).status, 400);
});
