// 删除剧本：DELETE /api/scripts/:id 事务清理全部附属数据（章场人物地点设定线索事实、分支快照事件回合摘要心声草案与 FTS），不影响其他剧本；不存在 404。
import test from "node:test";
import assert from "node:assert/strict";
import { openDatabase, Repo, seedDemo, createApp, runtimeScriptedAdapter } from "../packages/server/src/index.ts";
import type { Server } from "node:http";

async function boot() {
  const db = openDatabase(":memory:"); const repo = new Repo(db); await seedDemo(repo);
  const server: Server = createApp(repo, { makeLlm: () => runtimeScriptedAdapter() });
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

test("删除剧本：DELETE /api/scripts/:id 事务清理所有附属表并保留其他剧本；未知 404", async (t) => {
  const { db, repo, server, call } = await boot(); cleanup(t, server, db as never);
  const sid = "demo-wuhang";
  // 制造各类附属数据：回合 / 事件 / 分支 / 摘要 / 心声 / 导演草案 / FTS
  await call("PATCH", "/api/scripts/" + sid, { mode: "immersive", playerCharacterId: "rai" });
  const turn = await call("POST", "/api/scripts/" + sid + "/turns", { sceneId: "s1", speaker: "director", input: "我走向灯塔。" });
  assert.equal(turn.status, 200, turn.text);
  const branch = await call("POST", "/api/scripts/" + sid + "/branches", { name: "支线", fromSeq: 0 });
  assert.equal(branch.status, 201, branch.text);
  const sum = await call("POST", "/api/scripts/" + sid + "/scenes/s1/summary");
  assert.equal(sum.status, 200, sum.text);
  const mono = await call("POST", "/api/scripts/" + sid + "/monologues", { sceneId: "s1", text: "我有点不安。" });
  assert.equal(mono.status, 201, mono.text);
  const draft = await call("POST", "/api/scripts/" + sid + "/director/drafts/chapter");
  assert.equal(draft.status, 201, draft.text);
  // 另建一本空白剧本，删除 demo 后必须保留
  const other = await call("POST", "/api/scripts", { title: "保留剧本", template: "blank" });
  assert.equal(other.status, 201, other.text); const otherId = other.json.scriptId;
  const branchIds = repo.listBranches(sid).map(b => b.id);
  assert.ok(branchIds.length >= 2); assert.ok(repo.listTurns(branchIds[0]!).length >= 1);
  const count = (sql: string, ...args: unknown[]) => (db.prepare(sql).get(...(args as never[])) as { n: number }).n;
  assert.ok(count("SELECT COUNT(*) AS n FROM events WHERE script_id = ?", sid) > 0);
  assert.ok(count("SELECT COUNT(*) AS n FROM summaries WHERE script_id = ?", sid) > 0);
  assert.ok(count("SELECT COUNT(*) AS n FROM inner_monologues WHERE script_id = ?", sid) > 0);
  assert.ok(count("SELECT COUNT(*) AS n FROM director_drafts WHERE script_id = ?", sid) > 0);
  assert.ok(count("SELECT COUNT(*) AS n FROM search_fts WHERE script_id = ?", sid) > 0);
  assert.ok(count("SELECT COUNT(*) AS n FROM state_snapshots WHERE branch_id IN (SELECT id FROM branches WHERE script_id = ?)", sid) > 0);
  // 删除
  const del = await call("DELETE", "/api/scripts/" + sid);
  assert.equal(del.status, 200, del.text); assert.equal(del.json.ok, true); assert.equal(del.json.scriptId, sid);
  assert.equal((await call("GET", "/api/scripts/" + sid)).status, 404);
  const tables = ["scripts WHERE id = ?", "branches WHERE script_id = ?", "characters WHERE script_id = ?", "locations WHERE script_id = ?", "chapters WHERE script_id = ?", "scenes WHERE script_id = ?", "lore_entries WHERE script_id = ?", "threads WHERE script_id = ?", "facts WHERE script_id = ?", "events WHERE script_id = ?", "turns WHERE script_id = ?", "summaries WHERE script_id = ?", "inner_monologues WHERE script_id = ?", "director_drafts WHERE script_id = ?", "search_fts WHERE script_id = ?"];
  for (const spec of tables) {
    const m = /^(\w+) WHERE (.*)$/.exec(spec)!;
    assert.equal(count("SELECT COUNT(*) AS n FROM " + m[1] + " WHERE " + m[2], sid), 0, "删除后应清空：" + spec);
  }
  for (const bid of branchIds) assert.equal(count("SELECT COUNT(*) AS n FROM state_snapshots WHERE branch_id = ?", bid), 0, "删除后应清空分支快照：" + bid);
  // 另一本空白剧本仍在且数据完整
  const list = (await call("GET", "/api/scripts")).json.scripts;
  assert.deepEqual(list.map((s: any) => s.id), [otherId]);
  const snap = (await call("GET", "/api/scripts/" + otherId)).json;
  assert.equal(snap.script.title, "保留剧本"); assert.equal(snap.chapters.length, 1); assert.equal(snap.scenes.length, 1); assert.equal(snap.locations.length, 1);
  // 删除不存在 / 重复删除 → 404
  assert.equal((await call("DELETE", "/api/scripts/no-such-script")).status, 404);
  assert.equal((await call("DELETE", "/api/scripts/" + sid)).status, 404);
  assert.equal((await call("DELETE", "/api/scripts/" + otherId)).status, 200);
  assert.equal((await call("GET", "/api/scripts")).json.scripts.length, 0);
});
