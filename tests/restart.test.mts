// 重新开始：清空上下文并把状态/章场进度恢复到初始（保留静态资料）；顶栏红色入口 + 二次确认「确认清空」仅双击生效。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import type { Server } from "node:http";
import { openDatabase, Repo, seedDemo, createApp, runtimeScriptedAdapter } from "../packages/server/src/index.ts";

function close(server: Server) { (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.(); return new Promise<void>(r => server.close(() => r())); }

async function bootHttp() {
  const db = openDatabase(":memory:"); const repo = new Repo(db); const scriptId = await seedDemo(repo);
  const server = createApp(repo, { makeLlm: () => runtimeScriptedAdapter() });
  await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
  const addr = server.address(); const port = typeof addr === "object" && addr ? addr.port : 0; const base = "http://127.0.0.1:" + port;
  const call = async (method: string, u: string, body?: unknown) => {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const res = await fetch(base + u, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await res.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* text */ }
    return { status: res.status, json, text };
  };
  return { db, repo, server, call, scriptId: scriptId || "demo-wuhang" };
}

test("重新开始 ① HTTP：清空回合/事件/摘要/心声/草案/额外分支，状态与章场进度回初始，删除游玩引入人物并清理 cast；静态资料保留", async () => {
  const { db, repo, server, call, scriptId } = await bootHttp();
  const main = repo.getMainBranch(scriptId);
  const initial = repo.getInitialState(scriptId);
  const chapter = repo.listChapters(scriptId)[0]!;
  const scene = repo.getScene(scriptId, "s1")!;
  assert.ok(repo.listTurns(main.id).length > 0, "种子应有回合");
  assert.ok(repo.listEvents(main.id).length > 0, "种子应有事件");
  // 模拟游玩产生的内容：动态引入角色 + cast、结束场/章、额外分支、摘要、心声、导演草案
  repo.addCharacter(scriptId, { id: "dyn-bit", name: "临时甲", tier: "bit", scope: "scene", scopeRef: "s1", lifecycle: "active" });
  repo.updateSceneCast(scriptId, "s1", [...scene.cast, "dyn-bit"]);
  repo.updateScene(scriptId, "s1", { state: "done", summary: "场摘要" });
  repo.updateChapter(scriptId, chapter.id, { state: "done", summary: "章摘要" });
  repo.createBranch(scriptId, main.id, 1, "额外分支");
  const now = new Date().toISOString();
  db.prepare("INSERT INTO summaries(id, script_id, scope, ref_id, kind, text, model, created_at) VALUES(?,?,?,?,?,?,?,?)").run("s-test", scriptId, "scene", "s1", "final", "摘要", "", now);
  db.prepare("INSERT INTO inner_monologues(id, script_id, branch_id, scene_id, character_id, text, created_at) VALUES(?,?,?,?,?,?,?)").run("m-test", scriptId, main.id, "s1", "rai", "心声", now);
  db.prepare("INSERT INTO director_drafts(id, script_id, kind, status, payload_json, edited, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?)").run("d-test", scriptId, "scene", "draft", "{}", 0, now, now);
  const r = await call("POST", "/api/scripts/" + scriptId + "/reset", {});
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.ok, true);
  assert.equal(r.json.branchId, main.id);
  const snap = await call("GET", "/api/scripts/" + scriptId);
  assert.equal(snap.status, 200, snap.text);
  assert.equal(snap.json.turns.length, 0, "回合应清空");
  assert.equal(snap.json.events.length, 0, "事件应清空");
  assert.equal(snap.json.branches.length, 1, "额外分支应删除");
  assert.equal(snap.json.branchId, main.id);
  const sc = snap.json.scenes.find((s: any) => s.id === "s1");
  const ch = snap.json.chapters.find((c: any) => c.id === chapter.id);
  assert.equal(sc.state, "open"); assert.equal(sc.summary, "");
  assert.equal(ch.state, "open"); assert.equal(ch.summary, "");
  assert.equal(sc.title, scene.title, "静态场次资料保留");
  assert.ok(!snap.json.characters.some((c: any) => c.id === "dyn-bit"), "游玩引入的角色应移除");
  assert.ok(!sc.cast.includes("dyn-bit"), "场次 cast 应清理引入角色");
  assert.deepEqual(repo.stateAt(main.id, Infinity), initial, "状态投影应恢复到初始");
  assert.equal(repo.verifyReplay(main.id).ok, true, "重放与投影一致");
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM summaries WHERE script_id = ?").get(scriptId) as { n: number }).n, 0);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM inner_monologues WHERE script_id = ?").get(scriptId) as { n: number }).n, 0);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM director_drafts WHERE script_id = ?").get(scriptId) as { n: number }).n, 0);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM state_snapshots WHERE branch_id = ?").get(main.id) as { n: number }).n, 1, "只剩 seq 0 初始快照");
  const unknown = await call("POST", "/api/scripts/no-such-script/reset", {});
  assert.equal(unknown.status, 404);
  await close(server); db.close();
});

test("重新开始 ② 前端：导演视角旁红色「重新开始」；二次确认的「确认清空」仅双击生效", () => {
  const app = fs.readFileSync(path.resolve(process.cwd(), "packages/web/src/App.tsx"), "utf8");
  const css = fs.readFileSync(path.resolve(process.cwd(), "packages/web/src/styles.css"), "utf8");
  const api = fs.readFileSync(path.resolve(process.cwd(), "packages/web/src/api.ts"), "utf8");
  assert.ok(api.includes("resetScriptProgress"), "API 客户端应有 resetScriptProgress");
  assert.ok(app.includes("state-toggle restart-btn"), "顶栏红色重新开始按钮");
  assert.ok(app.includes("onClick={() => { setRestartError(\"\"); setRestartOpen(true); }}"), "点击重新开始打开二次确认");
  assert.ok(app.includes("onDoubleClick={() => void confirmRestart()}"), "确认清空必须双击触发");
  assert.ok(!app.includes("onClick={() => void confirmRestart()}") && !app.includes("onClick={confirmRestart}"), "确认清空不得单击生效");
  assert.ok(app.includes("确认清空") && app.includes("需双击「确认清空」才会生效"), "有双击提示文案");
  assert.ok(/\.restart-btn\s*\{[^}]*color:\s*var\(--danger\)/.test(css), "重新开始按钮红色样式");
});
