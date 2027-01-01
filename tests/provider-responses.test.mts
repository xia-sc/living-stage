// OpenAI Responses API 驱动：/responses 请求映射 / SSE 流式 / usage / 错误脱敏 / 模型列表 / 多供应商路由与设置（离线 mock HTTP）。
import test from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { openAIResponsesDriver } from "../packages/server/src/providers/responses.ts";
import { multiProviderAdapter } from "../packages/server/src/providers/multi.ts";
import type { ResolvedModelConfig } from "../packages/server/src/providers/types.ts";
import { openDatabase, Repo, demoInput, saveModelSettings, getModelSettings, publicSettings, testModelConnection } from "../packages/server/src/index.ts";

function listen(server: Server): Promise<number> { return new Promise(r => server.listen(0, "127.0.0.1", () => { const a = server.address(); r(typeof a === "object" && a ? a.port : 0); })); }
function closeServer(server: Server) { (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.(); return new Promise<void>(r => server.close(() => r())); }

test("Responses ① 驱动：请求映射 / 流式 / usage / 错误脱敏 / 模型列表", async () => {
  const records: { url: string; headers: any; body: any }[] = [];
  const srv = createServer((req, res) => {
    let raw = ""; req.on("data", c => raw += c); req.on("end", () => {
      if (String(req.url) === "/v1/models") {
        records.push({ url: String(req.url), headers: req.headers, body: null });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ data: [{ id: "gpt-5" }, { id: "o3" }] }));
        return;
      }
      const body = raw ? JSON.parse(raw) : {};
      records.push({ url: String(req.url), headers: req.headers, body });
      if (body.model === "bad") { res.writeHead(400, { "Content-Type": "text/plain" }); res.end("unsupported param with key unit-key-responses"); return; }
      if (body.stream && body.model === "stream-fail") {
        res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8" });
        res.write(`event: response.failed\ndata: ${JSON.stringify({ type: "response.failed", response: { error: { message: "stream failed with unit-key-responses" } } })}\n\n`);
        res.end();
        return;
      }
      if (body.stream) {
        res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8" });
        const ev = (data: unknown) => res.write(`data: ${JSON.stringify(data)}\n\n`);
        ev({ type: "response.created", response: { id: "r1", output: [] } });
        ev({ type: "response.output_text.delta", delta: "流式甲" });
        ev({ type: "response.reasoning_summary_text.delta", delta: "忽略推理" });
        ev({ type: "response.output_text.delta", delta: "流式乙" });
        ev({ type: "response.completed", response: { output: [{ type: "message", content: [{ type: "output_text", text: "流式甲流式乙" }] }], usage: { input_tokens: 11, output_tokens: 7, total_tokens: 18, input_tokens_details: { cached_tokens: 5 }, output_tokens_details: { reasoning_tokens: 2 } } } });
        res.end();
        return;
      }
      const text = body.instructions === "SYS" ? "Responses 回复" : "responses 其它正文";
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        id: "resp_1",
        output: [
          { type: "reasoning", summary: [{ type: "summary_text", text: "隐藏推理" }] },
          { type: "message", role: "assistant", content: [{ type: "output_text", text }] },
        ],
        usage: { input_tokens: 10, output_tokens: 6, total_tokens: 16, input_tokens_details: { cached_tokens: 4 }, output_tokens_details: { reasoning_tokens: 3 } },
      }));
    });
  });
  const port = await listen(srv);
  const driver = openAIResponsesDriver({ baseUrl: `http://127.0.0.1:${port}/v1/`, apiKey: "unit-key-responses", maxTokens: 256 });
  try {
    const r = await driver.chat({
      model: "gpt-5", temperature: 0.7,
      messages: [{ role: "system", content: "SYS" }, { role: "user", content: "HI" }, { role: "assistant", content: "PREV" }, { role: "user", content: "AGAIN" }],
    });
    assert.equal(r.content, "Responses 回复", "reasoning 项不得进入正文");
    assert.deepEqual(r.usage, { promptTokens: 10, completionTokens: 6, totalTokens: 16, cachedTokens: 4, reasoningTokens: 3 });
    const rec = records[0]!;
    assert.equal(rec.url, "/v1/responses");
    assert.equal(rec.headers.authorization, "Bearer unit-key-responses");
    assert.equal(rec.body.model, "gpt-5");
    assert.equal(rec.body.instructions, "SYS");
    assert.deepEqual(rec.body.input, [{ role: "user", content: "HI" }, { role: "assistant", content: "PREV" }, { role: "user", content: "AGAIN" }]);
    assert.equal(rec.body.max_output_tokens, 256, "maxTokens 配置映射为 max_output_tokens");
    assert.equal(rec.body.temperature, 0.7);
    assert.equal("reasoning" in rec.body, false);
    assert.equal("text" in rec.body, false);
    assert.equal("stream" in rec.body, false);

    await driver.chat({ model: "gpt-5", temperature: 0.7, reasoning: "high", maxTokens: 512, jsonMode: true, messages: [{ role: "system", content: "S" }, { role: "user", content: "U" }] });
    const rec2 = records[1]!;
    assert.deepEqual(rec2.body.reasoning, { effort: "high" });
    assert.equal("temperature" in rec2.body, false, "启用 reasoning 时省略 temperature");
    assert.equal(rec2.body.max_output_tokens, 512);
    assert.deepEqual(rec2.body.text, { format: { type: "json_object" } });
    assert.equal(rec2.body.instructions, "S");

    const deltas: string[] = [];
    const rs = await driver.chatStream({ model: "gpt-5", temperature: 0.7, messages: [{ role: "system", content: "S" }, { role: "user", content: "U" }] }, (d) => { if (d.text) deltas.push(d.text); });
    assert.deepEqual(deltas, ["流式甲", "流式乙"], "非 output_text.delta 事件不进正文");
    assert.equal(rs.content, "流式甲流式乙");
    assert.deepEqual(rs.usage, { promptTokens: 11, completionTokens: 7, totalTokens: 18, cachedTokens: 5, reasoningTokens: 2 });
    assert.equal(records[2]!.body.stream, true);

    await assert.rejects(() => driver.chat({ model: "bad", temperature: 0.7, messages: [{ role: "user", content: "x" }] }), (e: Error) => {
      assert.ok(e.message.includes("LLM HTTP 400"), e.message);
      assert.ok(!e.message.includes("unit-key-responses"), "错误必须脱敏：" + e.message);
      return true;
    });
    await assert.rejects(() => driver.chatStream({ model: "stream-fail", temperature: 0.7, messages: [{ role: "user", content: "x" }] }, () => {}), (e: Error) => {
      assert.ok(e.message.includes("Responses 流式错误"), e.message);
      assert.ok(!e.message.includes("unit-key-responses"), "流式错误必须脱敏：" + e.message);
      return true;
    });

    const models = await driver.listModels();
    assert.deepEqual(models, ["gpt-5", "o3"]);
    const mrec = records[records.length - 1]!;
    assert.equal(mrec.url, "/v1/models");
    assert.equal(mrec.headers.authorization, "Bearer unit-key-responses");
  } finally { await closeServer(srv); }
});

test("Responses ② 多供应商路由与设置：protocol=openai-responses / reasoning / JSON mode / reasoningMode=off / 连接测试 / env 密钥", async () => {
  const bodies: any[] = [];
  const srv = createServer((req, res) => {
    let raw = ""; req.on("data", c => raw += c); req.on("end", () => {
      if (String(req.url) === "/v1/models") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ data: [{ id: "gpt-5" }] }));
        return;
      }
      const body = raw ? JSON.parse(raw) : {}; bodies.push(body);
      const sys = String(body.instructions || "");
      const text = sys.includes("摘要员") ? "摘要文本" : JSON.stringify({ blocks: [{ kind: "narration", text: "Responses 舞台。" }] });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text }] }],
        usage: { input_tokens: 2, output_tokens: 8, total_tokens: 10, output_tokens_details: { reasoning_tokens: 5 } },
      }));
    });
  });
  const port = await listen(srv);
  const baseUrl = `http://127.0.0.1:${port}/v1`;
  const db = openDatabase(":memory:"); const repo = new Repo(db);
  const oldEnvKey = process.env.OPENAI_RESPONSES_API_KEY;
  try {
    process.env.OPENAI_RESPONSES_API_KEY = "unit-key-responses-env";
    const d = demoInput();
    const stageReq: any = { script: d.meta, scene: d.scenes![0]!, systemText: "SYS", userInput: "HI", speaker: "director", cast: d.scenes![0]!.cast, characterNames: {} };
    const assignments = { stage: { providerId: "openai-responses", model: "gpt-5" }, scribe: { providerId: "openai-responses", model: "gpt-5" }, summary: { providerId: "openai-responses", model: "gpt-5" } };

    const saved = saveModelSettings(repo, {
      version: 2, activeProviderId: "openai-responses",
      providers: [{ id: "openai-responses", label: "OpenAI Responses", protocol: "openai-responses", baseUrl, jsonMode: true }],
      assignments, temperature: 0.6, maxTokens: 0, reasoning: "high",
    });
    assert.equal(saved.providers[0]!.protocol, "openai-responses");
    assert.equal(saved.providers[0]!.apiKey, "unit-key-responses-env", "OPENAI_RESPONSES_API_KEY 环境变量密钥");
    assert.equal(publicSettings(saved).providers[0]!.protocol, "openai-responses");
    assert.equal(publicSettings(saved).providers[0]!.hasApiKey, true);
    assert.equal(publicSettings(saved).providers[0]!.reasoningMode, "auto");
    const rawStored = db.prepare("SELECT value_json FROM settings WHERE key = 'model'").get() as { value_json: string };
    assert.equal(JSON.parse(rawStored.value_json).providers[0].protocol, "openai-responses");

    const llm = multiProviderAdapter(getModelSettings(repo));
    const res = await llm.performStage(stageReq);
    assert.equal(res.usage?.reasoningTokens, 5, "Responses usage 的 reasoning_tokens 透传");
    assert.equal(bodies[0]!.model, "gpt-5");
    assert.deepEqual(bodies[0]!.reasoning, { effort: "high" });
    assert.equal("temperature" in bodies[0]!, false);
    assert.deepEqual(bodies[0]!.text, { format: { type: "json_object" } }, "jsonMode 的 JSON 调用附加 text.format");
    await llm.performSummary!({ script: d.meta, kind: "scene", title: "x", inputText: "正文" });
    assert.equal("text" in bodies[1]!, false, "summary 纯文本调用不附加 text.format");

    saveModelSettings(repo, {
      version: 2, activeProviderId: "openai-responses",
      providers: [{ id: "openai-responses", label: "OpenAI Responses", protocol: "openai-responses", baseUrl, reasoningMode: "off" }],
      assignments, temperature: 0.6, maxTokens: 0, reasoning: "high",
    });
    await multiProviderAdapter(getModelSettings(repo)).performStage(stageReq);
    assert.equal("reasoning" in bodies[2]!, false, "reasoningMode=off 时不发送 reasoning");
    assert.equal(bodies[2]!.temperature, 0.6, "未启用 reasoning 时保留 temperature");

    // 连接测试按协议选 Responses 驱动（GET /models）
    const conn = await testModelConnection(repo, { providerId: "openai-responses" });
    assert.equal(conn.ok, true, conn.message);
    assert.deepEqual(conn.models, ["gpt-5"]);

    // 直接 multi 配置（无 env 密钥）也走 Responses 驱动
    const cfg: ResolvedModelConfig = {
      activeProviderId: "resp2",
      providers: [{ id: "resp2", label: "R2", protocol: "openai-responses", baseUrl, apiKey: "k2" }],
      assignments: { stage: { providerId: "resp2", model: "gpt-5" }, scribe: { providerId: "resp2", model: "gpt-5" }, summary: { providerId: "resp2", model: "gpt-5" } },
      temperature: 0.7, maxTokens: 0, reasoning: "",
    };
    const out = await multiProviderAdapter(cfg).performSummary!({ script: d.meta, kind: "scene", title: "x", inputText: "正文" });
    assert.equal(out.text, "摘要文本");
  } finally {
    if (oldEnvKey === undefined) delete process.env.OPENAI_RESPONSES_API_KEY; else process.env.OPENAI_RESPONSES_API_KEY = oldEnvKey;
    await closeServer(srv); db.close();
  }
});
