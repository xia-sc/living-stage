// 幕间 Authoring MCP：JSON-RPC 协议分发（initialize / tools/list / tools/call / ping / 通知 / 错误）、工具离线校验与真实 HTTP 导入。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { openDatabase, Repo, createApp } from "../packages/server/src/index.ts";
import { handleRpcMessage } from "../packages/mcp/src/server.ts";
import { callTool, TOOLS } from "../packages/mcp/src/tools.ts";
import { importDraftHttp } from "../packages/mcp/src/client.ts";
import type { Server } from "node:http";

const EXAMPLE_PATH = "skills/living-stage-author/examples/example-draft.json";
function exampleDraft(): Record<string, any> { return JSON.parse(readFileSync(EXAMPLE_PATH, "utf8")); }
function clone<T>(v: T): T { return JSON.parse(JSON.stringify(v)) as T; }
function contentText(res: unknown): string {
  const r = res as { result?: { content?: { text?: string }[] } } | null;
  return r?.result?.content?.[0]?.text || "";
}
function toolResult(res: unknown): { isError?: boolean } {
  const r = res as { result?: { isError?: boolean } } | null;
  return r?.result || {};
}

async function boot() {
  const db = openDatabase(":memory:"); const repo = new Repo(db);
  const server: Server = createApp(repo);
  await new Promise<void>(r => (server as unknown as { listen: (port: number, host: string, cb: () => void) => void }).listen(0, "127.0.0.1", r));
  const addr = server.address(); const port = typeof addr === "object" && addr ? addr.port : 0;
  return { db, repo, server, base: "http://127.0.0.1:" + port };
}
function close(server: Server) { (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.(); return new Promise<void>(r => server.close(() => r())); }

test("MCP ① JSON-RPC：initialize / ping / tools/list / 通知 / 未知方法 / 未知工具 / 参数错误", async () => {
  const init = await handleRpcMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "t", version: "1" } } });
  assert.equal(init!.jsonrpc, "2.0"); assert.equal(init!.id, 1);
  assert.equal((init!.result as any).protocolVersion, "2025-03-26");
  assert.equal((init!.result as any).serverInfo.name, "living-stage-authoring");
  assert.ok((init!.result as any).capabilities.tools);
  const initOld = await handleRpcMessage({ jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "1999-01-01" } });
  assert.equal((initOld!.result as any).protocolVersion, "2024-11-05", "不支持的协议版本回落到受支持版本");
  assert.equal(await handleRpcMessage({ jsonrpc: "2.0", method: "notifications/initialized" }), null, "通知不响应");
  const ping = await handleRpcMessage({ jsonrpc: "2.0", id: 3, method: "ping" });
  assert.deepEqual(ping!.result, {});
  const list = await handleRpcMessage({ jsonrpc: "2.0", id: 4, method: "tools/list" });
  const names = (list!.result as any).tools.map((t: any) => t.name);
  for (const n of ["living_stage_validate_draft", "living_stage_preview_draft", "living_stage_import_draft", "living_stage_update_imported_script", "living_stage_delete_imported_script", "living_stage_list_scripts", "living_stage_get_script", "living_stage_get_persona", "living_stage_health", "living_stage_authoring_guide"]) {
    assert.ok(names.includes(n), "缺少工具 " + n);
  }
  assert.equal(TOOLS.length, 10);
  for (const t of TOOLS) { assert.equal(t.inputSchema.type, "object"); assert.ok(t.description.length > 10); }
  const unknownMethod = await handleRpcMessage({ jsonrpc: "2.0", id: 5, method: "nope" });
  assert.equal((unknownMethod!.error as any).code, -32601);
  const unknownTool = await handleRpcMessage({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "nope", arguments: {} } });
  assert.equal((unknownTool!.error as any).code, -32602);
  assert.equal(await handleRpcMessage({ jsonrpc: "1.0", id: 7, method: "ping" }).then(r => (r!.error as any).code), -32600);
  assert.equal(await handleRpcMessage("not-an-object").then(r => (r!.error as any).code), -32600);
});

test("MCP ② 工具离线校验 / 预览 / guide：不写库、不依赖服务", async () => {
  const draft = exampleDraft();
  const v = await handleRpcMessage({ jsonrpc: "2.0", id: 10, method: "tools/call", params: { name: "living_stage_validate_draft", arguments: { draft } } });
  const parsed = JSON.parse(contentText(v));
  assert.equal(parsed.ok, true); assert.ok(parsed.preview.includes("《退潮的钟楼》"));
  assert.equal(parsed.warnings.length > 0, true);
  assert.equal((v as any).result.isError, undefined);
  // 非法草案：正常返回 ok:false（不是协议错误）
  const bad = clone(draft); bad.characters = [];
  const v2 = await callTool("living_stage_validate_draft", { draft: bad });
  const parsed2 = JSON.parse(v2.content[0]!.text);
  assert.equal(parsed2.ok, false); assert.ok(parsed2.errors.length > 0);
  assert.equal(v2.isError, undefined);
  // 预览
  const p = await callTool("living_stage_preview_draft", { draft });
  assert.equal(p.isError, undefined); assert.ok(p.content[0]!.text.includes("林砚"));
  const pBad = await callTool("living_stage_preview_draft", { draft: bad });
  assert.equal(pBad.isError, true);
  // guide
  const g = await callTool("living_stage_authoring_guide", {});
  assert.ok(g.content[0]!.text.includes("Authoring Draft v1")); assert.ok(g.content[0]!.text.includes("knownByRefs"));
  // 缺少参数 / 未知工具
  assert.equal((await callTool("living_stage_validate_draft", {})).isError, true);
  assert.equal((await callTool("living_stage_import_draft", {})).isError, true);
  assert.equal((await callTool("living_stage_nope", {})).isError, true);
  // 本地校验失败时 importDraftHttp 不发起 HTTP
  let called = 0;
  const fakeFetch = (async () => { called++; throw new Error("should not call"); }) as unknown as typeof fetch;
  await assert.rejects(() => importDraftHttp(bad, { fetchImpl: fakeFetch }), /校验未通过/);
  assert.equal(called, 0);
  // 服务未启动：给出排查提示（isError:true）
  const down = await callTool("living_stage_health", {}, { baseUrl: "http://127.0.0.1:1", fetchImpl: fakeFetch });
  assert.equal(down.isError, true); assert.ok(down.content[0]!.text.includes("无法连接幕间服务")); assert.ok(down.content[0]!.text.includes("npm start"));
});

test("MCP ③ 真实本地服务：health / import / 幂等 / list / get 全部走 JSON-RPC 工具调用", async (t) => {
  const { db, repo, server, base } = await boot();
  t.after(async () => { await close(server); db.close(); });
  const call = (id: number, name: string, args: unknown = {}) => handleRpcMessage({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }, { baseUrl: base });
  const health = await call(1, "living_stage_health");
  assert.equal(toolResult(health).isError, undefined);
  assert.equal(JSON.parse(contentText(health)).ok, true);
  const draft = exampleDraft();
  const imp = await call(2, "living_stage_import_draft", { draft });
  assert.equal(toolResult(imp).isError, undefined, contentText(imp));
  const r1 = JSON.parse(contentText(imp));
  assert.equal(r1.status, 201); assert.equal(r1.created, true); assert.equal(r1.title, "退潮的钟楼"); assert.equal(r1.sceneCount, 3);
  assert.ok(r1.scriptId && r1.firstSceneId);
  assert.equal(repo.listScripts().length, 1);
  // 同一 draftId 幂等
  const imp2 = await call(3, "living_stage_import_draft", { draft });
  const r2 = JSON.parse(contentText(imp2));
  assert.equal(r2.status, 200); assert.equal(r2.created, false); assert.equal(r2.scriptId, r1.scriptId);
  assert.equal(repo.listScripts().length, 1);
  // list
  const list = await call(4, "living_stage_list_scripts");
  const l = JSON.parse(contentText(list));
  assert.equal(l.scripts.length, 1); assert.equal(l.scripts[0].id, r1.scriptId); assert.equal(l.scripts[0].characterCount, 4);
  // get（省略 turns / events 正文，保留计数）
  const got = await call(5, "living_stage_get_script", { scriptId: r1.scriptId });
  const g = JSON.parse(contentText(got));
  assert.equal(g.script.title, "退潮的钟楼"); assert.equal(g.characters.length, 4); assert.equal(g.scenes.length, 3);
  assert.equal(g.turnsCount, 1); assert.equal(g.eventsCount, 0); assert.equal(g.turns, undefined); assert.equal(g.events, undefined);
  assert.equal(g.authoredOpeningTurns, 1); assert.equal(g.realTurnsCount, 0); assert.equal(g.branchesCount, 1);
  assert.equal(g.canUpdateImportedScript, true, "只有作者开场回合时仍可整体更新");
  assert.equal(g.updateBlockedReason, null);
  assert.equal(g.script.authoring.draftId, draft.draftId);
  // 缺 scriptId
  const noId = await call(6, "living_stage_get_script", {});
  assert.equal(toolResult(noId).isError, true);
  // 导入非法草案（本地预检失败，不产生数据）
  const bad = clone(draft); bad.draftId = "bad-mcp"; bad.chapters[0].scenes[0].cast = [];
  const rej = await call(7, "living_stage_import_draft", { draft: bad });
  assert.equal(toolResult(rej).isError, true); assert.ok(contentText(rej).includes("校验未通过"));
  assert.equal(repo.listScripts().length, 1);
  // 有事件（真实游玩）后不能再整体更新
  repo.appendEvent(repo.getMainBranch(r1.scriptId).id, null, "system", []);
  const got2 = JSON.parse(contentText(await call(8, "living_stage_get_script", { scriptId: r1.scriptId })));
  assert.equal(got2.canUpdateImportedScript, false); assert.equal(got2.updateBlockedReason, "events");
  // 服务端返回 422 时的错误透传（绕过本地校验直接调用 client 的导入路径用坏 draft 不会走 HTTP；用重复 draftId 但不同 size 不会报错）
});

test("MCP ④ 更新 / 删除工具：未传 confirm 拒绝且不改库；确认后更新 / 删除；非 Authoring 剧本删除被拒", async (t) => {
  const { db, repo, server, base } = await boot();
  t.after(async () => { await close(server); db.close(); });
  const call = (id: number, name: string, args: unknown = {}) => handleRpcMessage({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }, { baseUrl: base });
  const draft = exampleDraft();
  const imp = await call(1, "living_stage_import_draft", { draft });
  const r1 = JSON.parse(contentText(imp)); const scriptId = r1.scriptId;
  // 未确认：拒绝
  const v2 = clone(draft); v2.draftId = draft.draftId + "-v2"; v2.title = "退潮的钟楼 · MCP 修订";
  const noConfirmUpdate = await call(2, "living_stage_update_imported_script", { scriptId, draft: v2, confirm: false });
  assert.equal(toolResult(noConfirmUpdate).isError, true); assert.ok(contentText(noConfirmUpdate).includes("确认"));
  assert.equal(repo.getScript(scriptId)!.title, "退潮的钟楼");
  // 确认后更新
  const up = await call(3, "living_stage_update_imported_script", { scriptId, draft: v2, confirm: true });
  assert.equal(toolResult(up).isError, undefined, contentText(up));
  const upJson = JSON.parse(contentText(up));
  assert.equal(upJson.status, 200); assert.equal(upJson.updated, true); assert.equal(upJson.title, "退潮的钟楼 · MCP 修订");
  assert.equal(repo.getScript(scriptId)!.title, "退潮的钟楼 · MCP 修订");
  // 未确认删除：拒绝
  const noConfirmDelete = await call(4, "living_stage_delete_imported_script", { scriptId });
  assert.equal(toolResult(noConfirmDelete).isError, true); assert.ok(contentText(noConfirmDelete).includes("确认"));
  assert.ok(repo.getScript(scriptId));
  // 非 Authoring 剧本：服务端拒绝
  const blank = repo.createScript({ meta: { id: "manual-1", title: "手写", premise: "", style: "", narratorTone: "第三人称", rules: [] }, characters: [], locations: [], chapters: [], scenes: [] });
  const notAuthoring = await call(5, "living_stage_delete_imported_script", { scriptId: blank.scriptId, confirm: true });
  assert.equal(toolResult(notAuthoring).isError, true);
  assert.ok(repo.getScript(blank.scriptId));
  // 确认删除
  const del = await call(6, "living_stage_delete_imported_script", { scriptId, confirm: true });
  assert.equal(toolResult(del).isError, undefined, contentText(del));
  assert.equal(JSON.parse(contentText(del)).ok, true);
  assert.equal(repo.getScript(scriptId), null);
  // 缺少 scriptId
  const noId = await call(7, "living_stage_delete_imported_script", { confirm: true });
  assert.equal(toolResult(noId).isError, true);
});

test("MCP ⑤ 内嵌 Streamable HTTP 端点：POST /mcp 走 JSON-RPC（initialize / tools/list / tools/call / 通知 202 / 批量 / 415 / 405）", async (t) => {
  const { db, repo, server, base } = await boot();
  t.after(async () => { await close(server); db.close(); });
  const post = async (body: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(base + "/mcp", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
    const text = await res.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* empty */ }
    return { status: res.status, text, json, contentType: res.headers.get("content-type") || "" };
  };
  const init = await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "http-test", version: "1" } } });
  assert.equal(init.status, 200); assert.ok(init.contentType.includes("application/json"));
  assert.equal(init.json.result.protocolVersion, "2025-03-26");
  assert.equal(init.json.result.serverInfo.name, "living-stage-authoring");
  // 通知：202 空 body
  const note = await post({ jsonrpc: "2.0", method: "notifications/initialized" });
  assert.equal(note.status, 202); assert.equal(note.text, "");
  // tools/list：10 个工具
  const list = await post({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  assert.equal(list.status, 200); assert.equal(list.json.result.tools.length, 10);
  // tools/call：health 通过内嵌地址访问自身 HTTP API
  const health = await post({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "living_stage_health", arguments: {} } });
  assert.equal(health.status, 200);
  const healthBody = JSON.parse(health.json.result.content[0].text);
  assert.equal(healthBody.ok, true); assert.equal(healthBody.name, "living-stage");
  // tools/call：import 通过内嵌端点完成，库中可见
  const draft = exampleDraft();
  const imp = await post({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "living_stage_import_draft", arguments: { draft } } });
  assert.equal(imp.status, 200, imp.text);
  const impBody = JSON.parse(imp.json.result.content[0].text);
  assert.equal(impBody.status, 201); assert.equal(impBody.created, true);
  assert.equal(repo.listScripts().length, 1);
  // 批量：返回数组
  const batch = await post([{ jsonrpc: "2.0", id: 5, method: "ping" }, { jsonrpc: "2.0", id: 6, method: "tools/list" }]);
  assert.equal(batch.status, 200); assert.ok(Array.isArray(batch.json)); assert.equal(batch.json.length, 2);
  assert.deepEqual(batch.json[0].result, {});
  // 非法 JSON → 400；非 JSON Content-Type → 415；GET → 405；DELETE → 200
  const badJson = await post("{not-json");
  assert.equal(badJson.status, 400);
  const badCt = await post({ jsonrpc: "2.0", id: 7, method: "ping" }, { "Content-Type": "text/plain" });
  assert.equal(badCt.status, 415);
  const getRes = await fetch(base + "/mcp");
  assert.equal(getRes.status, 405);
  const delRes = await fetch(base + "/mcp", { method: "DELETE" });
  assert.equal(delRes.status, 200);
});
