// Anthropic Messages API 驱动：请求体 / SSE 流式 / usage / 错误脱敏 / 模型列表 / 多供应商路由（离线 mock server）。
import test from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { anthropicDriver } from "../packages/server/src/providers/anthropic.ts";
import { multiProviderAdapter } from "../packages/server/src/providers/multi.ts";
import type { ResolvedModelConfig } from "../packages/server/src/providers/types.ts";

function listen(server: Server): Promise<number> { return new Promise(r => server.listen(0, "127.0.0.1", () => { const a = server.address(); r(typeof a === "object" && a ? a.port : 0); })); }
function closeServer(server: Server) { (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.(); return new Promise<void>(r => server.close(() => r())); }

test("Anthropic 驱动：请求映射 / SSE 流式 / usage / 错误脱敏 / 模型列表", async () => {
  const records: { url: string; headers: any; body: any }[] = [];
  const srv = createServer((req, res) => {
    let raw = ""; req.on("data", c => raw += c); req.on("end", () => {
      if (req.url === "/v1/models?limit=100") {
        records.push({ url: String(req.url), headers: req.headers, body: null });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ data: [{ id: "claude-a" }, { id: "claude-b" }], has_more: false }));
        return;
      }
      const body = raw ? JSON.parse(raw) : {};
      records.push({ url: String(req.url), headers: req.headers, body });
      if (body.model === "fail") { res.writeHead(500, { "Content-Type": "text/plain" }); res.end("upstream failed with key unit-key-anthropic"); return; }
      if (body.stream) {
        res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8" });
        const ev = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        ev("message_start", { type: "message_start", message: { usage: { input_tokens: 11, output_tokens: 0 } } });
        ev("content_block_delta", { type: "content_block_delta", delta: { type: "text_delta", text: "流式甲" } });
        ev("content_block_delta", { type: "content_block_delta", delta: { type: "thinking_delta", thinking: "ignore" } });
        ev("content_block_delta", { type: "content_block_delta", delta: { type: "text_delta", text: "流式乙" } });
        ev("message_delta", { type: "message_delta", usage: { output_tokens: 6 } });
        ev("message_stop", { type: "message_stop" });
        res.end();
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ content: [{ type: "thinking", thinking: "hidden" }, { type: "text", text: "非流式回复" }], usage: { input_tokens: 10, output_tokens: 5 }, stop_reason: "end_turn" }));
    });
  });
  const port = await listen(srv);
  const driver = anthropicDriver({ baseUrl: `http://127.0.0.1:${port}`, apiKey: "unit-key-anthropic" });
  try {
    const r = await driver.chat({ model: "claude-m", messages: [{ role: "system", content: "SYS" }, { role: "user", content: "HI" }], temperature: 1.5 });
    assert.equal(r.content, "非流式回复");
    assert.deepEqual(r.usage, { promptTokens: 10, completionTokens: 5, totalTokens: 15 });
    const rec = records[0]!;
    assert.equal(rec.url, "/v1/messages");
    assert.equal(rec.headers["x-api-key"], "unit-key-anthropic");
    assert.equal(rec.headers["anthropic-version"], "2023-06-01");
    assert.equal(rec.body.model, "claude-m");
    assert.equal(rec.body.system, "SYS");
    assert.equal(rec.body.messages.length, 1); assert.deepEqual(rec.body.messages[0], { role: "user", content: "HI" });
    assert.equal(rec.body.max_tokens, 8192, "Anthropic max_tokens 必填，未配置用默认值");
    assert.equal(rec.body.temperature, 1, "temperature 夹取到 0–1");
    const r2 = await driver.chat({ model: "claude-m", messages: [{ role: "user", content: "HI" }], temperature: 0.3, maxTokens: 512 });
    assert.equal(r2.content, "非流式回复");
    assert.equal(records[1]!.body.max_tokens, 512);
    assert.equal(records[1]!.body.temperature, 0.3);

    const deltas: string[] = [];
    const rs = await driver.chatStream({ model: "claude-m", messages: [{ role: "system", content: "SYS" }, { role: "user", content: "HI" }], temperature: 0.2 }, (d) => { if (d.text) deltas.push(d.text); });
    assert.deepEqual(deltas, ["流式甲", "流式乙"]);
    assert.equal(rs.content, "流式甲流式乙");
    assert.deepEqual(rs.usage, { promptTokens: 11, completionTokens: 6, totalTokens: 17 });
    assert.equal(records[2]!.body.stream, true);

    await assert.rejects(() => driver.chat({ model: "fail", messages: [{ role: "user", content: "x" }], temperature: 0.2 }), (e: Error) => {
      assert.ok(e.message.includes("LLM HTTP 500"), e.message);
      assert.ok(!e.message.includes("unit-key-anthropic"), "错误必须脱敏：" + e.message);
      return true;
    });
    const models = await driver.listModels();
    assert.deepEqual(models, ["claude-a", "claude-b"]);
    const mreq = records[records.length - 1]!;
    assert.equal(mreq.headers["x-api-key"], "unit-key-anthropic");

    // 通过 multiProviderAdapter（protocol=anthropic）与 createProviderDriver 路由
    const base = { url: `http://127.0.0.1:${port}`, apiKey: "unit-key-anthropic" };
    const cfg: ResolvedModelConfig = {
      activeProviderId: "claude",
      providers: [{ id: "claude", label: "Claude", protocol: "anthropic", baseUrl: base.url, apiKey: base.apiKey }],
      assignments: { stage: { providerId: "claude", model: "claude-m" }, scribe: { providerId: "claude", model: "claude-m" }, summary: { providerId: "claude", model: "claude-m" } },
      temperature: 0.7, maxTokens: 0, reasoning: "",
    };
    const llm = multiProviderAdapter(cfg);
    const out = await llm.performSummary!({ script: { title: "t", premise: "" } as any, kind: "scene", title: "x", inputText: "正文" });
    assert.equal(out.text, "非流式回复");
    assert.equal(records[records.length - 1]!.url, "/v1/messages");
  } finally { await closeServer(srv); }
});
