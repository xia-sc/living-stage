// 单剧本行动建议开关：PATCH /api/scripts/:id suggestionsEnabled 严格布尔校验、快照回读；默认开启；.lspkg 往返保留。
import test from "node:test";
import assert from "node:assert/strict";
import { openDatabase, Repo, createApp, demoInput } from "../packages/server/src/index.ts";
import type { Server } from "node:http";

test("单剧本行动建议开关：默认开启；PATCH 关闭 / 重开；非布尔 400；.lspkg 往返保留", async (t) => {
  const db = openDatabase(":memory:"); const repo = new Repo(db);
  const { scriptId } = repo.createScript(demoInput());
  const server: Server = createApp(repo);
  await new Promise<void>(r => (server as unknown as { listen: (port: number, host: string, cb: () => void) => void }).listen(0, "127.0.0.1", r));
  t.after(async () => { (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.(); await new Promise<void>(r => server.close(() => r())); db.close(); });
  const addr = server.address(); const port = typeof addr === "object" && addr ? addr.port : 0; const base = "http://127.0.0.1:" + port;
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, { method, headers: body !== undefined ? { "Content-Type": "application/json" } : undefined, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await res.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* ignore */ }
    return { status: res.status, json, text };
  };
  const snap0 = await call("GET", "/api/scripts/" + encodeURIComponent(scriptId));
  assert.equal(snap0.status, 200, snap0.text);
  assert.notEqual(snap0.json.script.suggestionsEnabled, false, "默认开启（undefined 视为开启）");
  const off = await call("PATCH", "/api/scripts/" + encodeURIComponent(scriptId), { suggestionsEnabled: false });
  assert.equal(off.status, 200, off.text);
  assert.equal(off.json.script.suggestionsEnabled, false);
  assert.equal((await call("GET", "/api/scripts/" + encodeURIComponent(scriptId))).json.script.suggestionsEnabled, false);
  const bad = await call("PATCH", "/api/scripts/" + encodeURIComponent(scriptId), { suggestionsEnabled: "no" });
  assert.equal(bad.status, 400, bad.text);
  const on = await call("PATCH", "/api/scripts/" + encodeURIComponent(scriptId), { suggestionsEnabled: true });
  assert.equal(on.status, 200); assert.equal(on.json.script.suggestionsEnabled, true);
  // .lspkg 往返保留
  await call("PATCH", "/api/scripts/" + encodeURIComponent(scriptId), { suggestionsEnabled: false });
  const exp = await fetch(base + "/api/scripts/" + encodeURIComponent(scriptId) + "/export");
  assert.equal(exp.status, 200);
  const bytes = new Uint8Array(await exp.arrayBuffer());
  const imp = await fetch(base + "/api/scripts/import/package", { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: Buffer.from(bytes) });
  const impText = await imp.text(); assert.equal(imp.status, 201, impText);
  const imported = JSON.parse(impText);
  const snapImp = await call("GET", "/api/scripts/" + encodeURIComponent(imported.scriptId));
  assert.equal(snapImp.json.script.suggestionsEnabled, false, ".lspkg 往返保留单剧本行动建议开关");
});
