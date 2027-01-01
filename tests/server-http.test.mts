// HTTP API 集成测试：真实 http server + 内存 SQLite + 脚本化适配器。
import test from "node:test";
import assert from "node:assert/strict";
import { openDatabase, Repo, seedDemo, createApp, runtimeScriptedAdapter } from "../packages/server/src/index.ts";
import type { Server } from "node:http";

async function boot() {
  const db = openDatabase(":memory:");
  const repo = new Repo(db);
  const scriptId = await seedDemo(repo);
  const server: Server = createApp(repo, { makeLlm: () => runtimeScriptedAdapter() });
  await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  const base = "http://127.0.0.1:" + port;
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(base + path, { method, headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await res.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* text */ }
    return { status: res.status, json, text };
  };
  return { db, repo, server, base, call, scriptId: scriptId || "demo-wuhang" };
}
function close(server: Server) { (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.(); return new Promise<void>(r => server.close(() => r())); }

test("HTTP ① /api/health 与 /api/scripts + 演示种子", async () => {
  const { db, server, call } = await boot();
  const h = await call("GET", "/api/health");
  assert.equal(h.status, 200); assert.equal(h.json.ok, true); assert.equal(h.json.version, "0.1.0"); assert.equal(h.json.schemaVersion, 9);
  const list = await call("GET", "/api/scripts");
  assert.equal(list.status, 200); assert.equal(list.json.scripts.length, 1);
  assert.equal(list.json.scripts[0].title, "雾港谜案");
  assert.equal(list.json.scripts[0].sceneCount, 2);
  assert.equal(list.json.scripts[0].chapterCount, 2);
  assert.equal(list.json.scripts[0].characterCount, 6, "列表应带真实人物数");
  assert.equal(typeof list.json.scripts[0].intro, "string");
  assert.ok(list.json.scripts[0].intro.includes("雾港谜案"), "演示剧本应带 Markdown 介绍");
  const snap = await call("GET", "/api/scripts/demo-wuhang");
  assert.equal(snap.json.script.intro, list.json.scripts[0].intro, "快照与列表的介绍一致");
  // 编辑剧本介绍（Markdown）：PATCH 后列表与快照同步
  const md = "# 新介绍\n\n- 条目一\n- 条目二\n\n> 引用";
  const pt = await call("PATCH", "/api/scripts/demo-wuhang", { intro: md });
  assert.equal(pt.status, 200, JSON.stringify(pt.json));
  assert.equal(pt.json.script.intro, md);
  assert.equal((await call("GET", "/api/scripts")).json.scripts[0].intro, md);
  assert.equal((await call("GET", "/api/scripts/demo-wuhang")).json.script.intro, md);
  // 首页封面图：合法 data URL 可保存、列表与快照同步、导出包携带；空串清除；非法格式/超限被拒
  const cover = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const pc = await call("PATCH", "/api/scripts/demo-wuhang", { cover });
  assert.equal(pc.status, 200, JSON.stringify(pc.json)); assert.equal(pc.json.script.cover, cover);
  assert.equal((await call("GET", "/api/scripts")).json.scripts[0].cover, cover, "列表带封面");
  assert.equal((await call("GET", "/api/scripts/demo-wuhang")).json.script.cover, cover, "快照带封面");
  assert.equal((await call("PATCH", "/api/scripts/demo-wuhang", { cover: "http://example.com/a.png" })).status, 400);
  assert.equal((await call("PATCH", "/api/scripts/demo-wuhang", { cover: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" })).status, 400, "不接受 SVG");
  assert.equal((await call("PATCH", "/api/scripts/demo-wuhang", { cover: "data:image/png;base64," + "A".repeat(2_900_000) })).status, 400, "超过 2MB 被拒");
  assert.equal((await call("GET", "/api/scripts")).json.scripts[0].cover, cover, "被拒的修改不影响原封面");
  const pclear = await call("PATCH", "/api/scripts/demo-wuhang", { cover: "" });
  assert.equal(pclear.status, 200); assert.equal(pclear.json.script.cover, undefined, "空串清除封面");
  assert.equal((await call("GET", "/api/scripts/demo-wuhang")).json.script.cover, undefined);
  assert.ok((await call("GET", "/api/scripts/demo-wuhang")).json.script.title, "清除封面不影响其它字段");
  assert.equal(snap.status, 200);
  assert.equal(snap.json.turns.length, 2, "演示种子应有 2 回合");
  assert.equal(snap.json.characters.length, 6);
  const rai = snap.json.characters.find((c: any) => c.id === "rai");
  assert.equal(rai.tier, "lead"); assert.equal(rai.state.mood, "紧张"); assert.ok(rai.state.goals.includes("确认钟楼钥匙的来历"));
  const s1 = snap.json.scenes.find((s: any) => s.id === "s1");
  assert.deepEqual(s1.cast, ["rai", "mira", "sela"]); assert.ok(Array.isArray(s1.ensemble) && s1.ensemble.length === 1);
  const lao = snap.json.characters.find((c: any) => c.id === "lao");
  assert.equal(lao.tier, "bit"); assert.equal(lao.lifecycle, "archived");
  assert.equal(snap.json.threads.find((t: any) => t.id === "t1").status, "open");
  assert.equal(snap.json.facts.find((f: any) => f.id === "f1").knownBy.includes("rai"), true);
  await close(server); db.close();
});

test("HTTP ② POST 回合（脚本化）→ 状态与 diff 落库，快照刷新", async () => {
  const { db, server, call } = await boot();
  const r = await call("POST", "/api/scripts/demo-wuhang/turns", { sceneId: "s1", speaker: "director", input: "继续：有人踩上了灯塔的台阶。" });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.status, "ok");
  assert.equal(r.json.turn.index, 2);
  const snap = await call("GET", "/api/scripts/demo-wuhang");
  assert.equal(snap.json.turns.length, 3);
  assert.equal(snap.json.turns[2].stateResult.status, "ok");
  assert.ok(Array.isArray(snap.json.turns[2].stateResult.diff));
  // 校验错误输入
  const bad = await call("POST", "/api/scripts/demo-wuhang/turns", { sceneId: "s1" });
  assert.equal(bad.status, 400);
  await close(server); db.close();
});

test("HTTP ③ 回合 SSE 状态流：status + result 事件", async () => {
  const { db, server, base } = await boot();
  const res = await fetch(base + "/api/scripts/demo-wuhang/turns", { method: "POST", headers: { "Content-Type": "application/json", Accept: "text/event-stream" }, body: JSON.stringify({ sceneId: "s1", speaker: "director", input: "SSE 一轮" }) });
  assert.equal(res.status, 200); assert.match(res.headers.get("content-type") || "", /text\/event-stream/);
  const text = await res.text();
  assert.ok(text.includes("event: status")); assert.ok(text.includes("event: result"));
  assert.ok(text.includes("\"status\":\"ok\""));
  await close(server); db.close();
});

test("HTTP ④ 人物表操作：召回 老周、直接提升、归档；新增人物", async () => {
  const { db, server, call } = await boot();
  const recall = await call("POST", "/api/scripts/demo-wuhang/characters/lao/recall", { sceneId: "s1" });
  assert.equal(recall.status, 200, JSON.stringify(recall.json));
  assert.equal(recall.json.character.lifecycle, "active");
  let snap = await call("GET", "/api/scripts/demo-wuhang");
  assert.ok(snap.json.scenes.find((s: any) => s.id === "s1").cast.includes("lao"));
  const promote = await call("POST", "/api/scripts/demo-wuhang/characters/lao/promote", { toTier: "arc" });
  assert.equal(promote.status, 200); assert.equal(promote.json.character.tier, "arc"); assert.equal(promote.json.character.scope, "chapter");
  const archive = await call("POST", "/api/scripts/demo-wuhang/characters/lao/archive", {});
  assert.equal(archive.json.character.lifecycle, "archived");
  const add = await call("POST", "/api/scripts/demo-wuhang/characters", { name: "阿岚", role: "船夫", tier: "bit", purpose: "渡人过海", sceneId: "s1" });
  assert.equal(add.status, 201, JSON.stringify(add.json));
  assert.equal(add.json.character.tier, "bit");
  assert.ok(add.json.state && add.json.state.locationId === "dock");
  const again = await call("POST", "/api/scripts/demo-wuhang/characters", { name: "" });
  assert.equal(again.status, 400);
  await close(server); db.close();
});

test("HTTP ⑤ 用户状态操作与单操作撤销（只追加 system 事件）", async () => {
  const { db, server, call } = await boot();
  const ops = await call("POST", "/api/scripts/demo-wuhang/ops", { sceneId: "s1", ops: [{ id: "u1", op: { op: "setMood", characterId: "rai", mood: "暴怒" } }] });
  assert.equal(ops.status, 200, JSON.stringify(ops.json));
  const seq = ops.json.event.seq;
  let snap = await call("GET", "/api/scripts/demo-wuhang");
  assert.equal(snap.json.characters.find((c: any) => c.id === "rai").state.mood, "暴怒");
  const rev = await call("POST", "/api/scripts/demo-wuhang/events/" + seq + "/ops/0/revert");
  assert.equal(rev.status, 200, JSON.stringify(rev.json));
  assert.equal(rev.json.ok, true); assert.equal(rev.json.event.source, "system");
  snap = await call("GET", "/api/scripts/demo-wuhang");
  assert.equal(snap.json.characters.find((c: any) => c.id === "rai").state.mood, "紧张", "撤销后恢复上一次的值");
  // 不存在的操作
  const bad = await call("POST", "/api/scripts/demo-wuhang/events/" + seq + "/ops/9/revert");
  assert.equal(bad.status, 400);
  await close(server); db.close();
});

test("HTTP ⑥ 模型设置：GET 不泄露 key、PUT 保存、保留旧 key", async () => {
  const { db, server, call } = await boot();
  const g0 = await call("GET", "/api/settings/model");
  assert.equal(g0.status, 200); assert.equal(typeof g0.json.baseUrl, "string"); assert.equal("apiKey" in g0.json, false);
  const put = await call("PUT", "/api/settings/model", { baseUrl: "http://127.0.0.1:3425/v1", apiKey: "unit-test-api-key", stageModel: "deepseek/deepseek-flash", scribeModel: "deepseek/deepseek-flash", temperature: 0.5 });
  assert.equal(put.status, 200); assert.equal(put.json.hasApiKey, true); assert.equal("apiKey" in put.json, false);
  const stored = repoSettingForTest(put.json, db);
  assert.equal(stored.hasApiKey, true, "PUT 后本次进程内应有 key（不回显、不落库）");
  // 再次 PUT 不传 apiKey：本次进程内旧 key 仍保留，但 SQLite 始终不存 apiKey
  const put2 = await call("PUT", "/api/settings/model", { baseUrl: "http://127.0.0.1:3425/v1", stageModel: "auto/deepseek-v4.1-flash-1214" });
  assert.equal(put2.json.hasApiKey, true); assert.equal(put2.json.stageModel, "auto/deepseek-v4.1-flash-1214");
  const row2 = db.prepare("SELECT value_json FROM settings WHERE key = 'model'").get() as { value_json: string };
  assert.equal("apiKey" in JSON.parse(row2.value_json), false, "SQLite 中不得出现 apiKey");
  await close(server); db.close();
});
function repoSettingForTest(_r: unknown, db: any) {
  const row = db.prepare("SELECT value_json FROM settings WHERE key = 'model'").get();
  const v = JSON.parse(row.value_json);
  assert.equal("apiKey" in v, false, "API key 不写入 SQLite");
  assert.equal(v.temperature, 0.5);
  return _r as { hasApiKey?: boolean };
}

test("HTTP ⑦ CCv3 JSON 导入（按公开规范独立解析）：角色 + 设定条目", async () => {
  const { db, server, call } = await boot();
  const card = { spec: "chara_card_v3", data: { name: "艾琳·瓦伦丁", description: "来自北港的档案员", personality: "谨慎", scenario: "在旧码头寻找失踪的哥哥", first_mes: "你终于来了。", character_book: { entries: [ { name: "北港", keys: ["北港", "档案"], content: "北港的档案局在去年冬天被烧毁。" }, { name: "停用条目", keys: ["x"], content: "忽略", enabled: false } ] } } };
  const r = await call("POST", "/api/scripts/demo-wuhang/import/ccv3", { card, sceneId: "s1" });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(r.json.loreCount, 1);
  assert.equal(r.json.character.name, "艾琳·瓦伦丁"); assert.equal(r.json.character.tier, "lead");
  const snap = await call("GET", "/api/scripts/demo-wuhang");
  assert.ok(snap.json.characters.some((c: any) => c.id === r.json.character.id));
  assert.ok(snap.json.lore.some((l: any) => l.title === "北港" && l.keys.includes("档案")));
  const bad = await call("POST", "/api/scripts/demo-wuhang/import/ccv3", { card: {} });
  assert.equal(bad.status, 400);
  await close(server); db.close();
});
