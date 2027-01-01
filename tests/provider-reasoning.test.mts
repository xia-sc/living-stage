// reasoning / thinking 参数按协议映射：Anthropic extended thinking / Gemini thinkingConfig / OpenAI reasoning_effort；设置与供应商开关（离线 mock HTTP）。
import test from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { anthropicDriver } from "../packages/server/src/providers/anthropic.ts";
import { geminiDriver } from "../packages/server/src/providers/gemini.ts";
import { openAICompatibleDriver } from "../packages/server/src/providers/openai.ts";
import { multiProviderAdapter } from "../packages/server/src/providers/multi.ts";
import type { ResolvedModelConfig } from "../packages/server/src/providers/types.ts";
import { openDatabase, Repo, demoInput, saveModelSettings, getModelSettings, publicSettings } from "../packages/server/src/index.ts";

function listen(server: Server): Promise<number> { return new Promise(r => server.listen(0, "127.0.0.1", () => { const a = server.address(); r(typeof a === "object" && a ? a.port : 0); })); }
function closeServer(server: Server) { (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.(); return new Promise<void>(r => server.close(() => r())); }

test("reasoning ① Anthropic：thinking budget 映射 / 省略 temperature / max_tokens 下限 / 响应过滤 / 错误脱敏", async () => {
  const bodies: any[] = [];
  const srv = createServer((req, res) => {
    let raw = ""; req.on("data", c => raw += c); req.on("end", () => {
      const body = raw ? JSON.parse(raw) : {};
      bodies.push({ url: String(req.url), body });
      if (body.model === "bad") { res.writeHead(400, { "Content-Type": "text/plain" }); res.end("unsupported thinking with key unit-key-anthropic"); return; }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ content: [{ type: "thinking", thinking: "隐藏思考" }, { type: "text", text: "正文回复" }], usage: { input_tokens: 10, output_tokens: 20 }, stop_reason: "end_turn" }));
    });
  });
  const port = await listen(srv);
  const driver = anthropicDriver({ baseUrl: `http://127.0.0.1:${port}`, apiKey: "unit-key-anthropic" });
  const msg = [{ role: "system", content: "SYS" }, { role: "user", content: "HI" }];
  try {
    const r = await driver.chat({ model: "claude-m", messages: msg, temperature: 0.9, reasoning: "low" });
    assert.equal(r.content, "正文回复", "thinking 块不得进入正文");
    assert.equal(bodies[0]!.body.max_tokens, 8192);
    assert.equal(bodies[0]!.body.temperature, undefined, "启用 thinking 时应省略 temperature");
    assert.deepEqual(bodies[0]!.body.thinking, { type: "enabled", budget_tokens: 1024 });

    await driver.chat({ model: "claude-m", messages: msg, temperature: 0.9, reasoning: "medium" });
    assert.deepEqual(bodies[1]!.body.thinking, { type: "enabled", budget_tokens: 4096 });

    await driver.chat({ model: "claude-m", messages: msg, temperature: 0.9, reasoning: "high", maxTokens: 512 });
    assert.deepEqual(bodies[2]!.body.thinking, { type: "enabled", budget_tokens: 8192 });
    assert.equal(bodies[2]!.body.max_tokens, 9216, "max_tokens 必须大于 budget_tokens（保留 1024 给正文）");

    await driver.chat({ model: "claude-m", messages: msg, temperature: 0.9, reasoning: "low", maxTokens: 512 });
    assert.equal(bodies[3]!.body.max_tokens, 2048, "过小的 max_tokens 被抬到 budget + 1024");

    await driver.chat({ model: "claude-m", messages: msg, temperature: 0.9, reasoning: "" });
    assert.equal("thinking" in bodies[4]!.body, false, "reasoning 留空不发送 thinking");
    assert.equal(bodies[4]!.body.temperature, 0.9, "未启用 thinking 时保留 temperature");

    await assert.rejects(() => driver.chat({ model: "bad", messages: msg, temperature: 0.9, reasoning: "high" }), (e: Error) => {
      assert.ok(e.message.includes("LLM HTTP 400"), e.message);
      assert.ok(!e.message.includes("unit-key-anthropic"), "错误必须脱敏：" + e.message);
      return true;
    });

    // 多供应商路由把共享 reasoning 传给 Anthropic 驱动
    const portBodies: any[] = [];
    const srv2 = createServer((req, res) => {
      let raw = ""; req.on("data", c => raw += c); req.on("end", () => {
        const body = raw ? JSON.parse(raw) : {}; portBodies.push(body);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ content: [{ type: "text", text: "摘要文本" }], usage: { input_tokens: 3, output_tokens: 2 } }));
      });
    });
    const port2 = await listen(srv2);
    try {
      const cfg: ResolvedModelConfig = {
        activeProviderId: "claude",
        providers: [{ id: "claude", label: "Claude", protocol: "anthropic", baseUrl: `http://127.0.0.1:${port2}`, apiKey: "k" }],
        assignments: { stage: { providerId: "claude", model: "claude-m" }, scribe: { providerId: "claude", model: "claude-m" }, summary: { providerId: "claude", model: "claude-m" } },
        temperature: 0.7, maxTokens: 0, reasoning: "medium",
      };
      const llm = multiProviderAdapter(cfg);
      const out = await llm.performSummary!({ script: { title: "t", premise: "" } as any, kind: "scene", title: "x", inputText: "正文" });
      assert.equal(out.text, "摘要文本");
      assert.deepEqual(portBodies[0]!.thinking, { type: "enabled", budget_tokens: 4096 });
    } finally { await closeServer(srv2); }
  } finally { await closeServer(srv); }
});

test("reasoning ② Gemini：thinkingConfig 映射 / Gemini 3 用 thinkingLevel / thought 过滤 / thoughtsTokenCount / 错误脱敏", async () => {
  const bodies: { url: string; body: any }[] = [];
  const srv = createServer((req, res) => {
    let raw = ""; req.on("data", c => raw += c); req.on("end", () => {
      const body = raw ? JSON.parse(raw) : {};
      bodies.push({ url: String(req.url), body });
      if (String(req.url).includes("fail")) { res.writeHead(400, { "Content-Type": "text/plain" }); res.end("bad thinkingConfig key unit-key-gemini"); return; }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        candidates: [{ content: { parts: [{ text: "隐藏思考", thought: true }, { text: "可见正文" }], role: "model" }, finishReason: "STOP" }],
        usageMetadata: { promptTokenCount: 4, candidatesTokenCount: 5, totalTokenCount: 9, thoughtsTokenCount: 3 },
      }));
    });
  });
  const port = await listen(srv);
  const driver = geminiDriver({ baseUrl: `http://127.0.0.1:${port}`, apiKey: "unit-key-gemini" });
  const msg = [{ role: "system", content: "SYS" }, { role: "user", content: "HI" }];
  try {
    const r = await driver.chat({ model: "gemini-2.5-flash", messages: msg, temperature: 0.4, reasoning: "low" });
    assert.equal(r.content, "可见正文", "thought part 不得进入正文");
    assert.equal(r.usage?.reasoningTokens, 3, "thoughtsTokenCount 写入 reasoningTokens");
    assert.deepEqual(bodies[0]!.body.generationConfig.thinkingConfig, { thinkingBudget: 1024, includeThoughts: false });

    await driver.chat({ model: "gemini-2.5-pro", messages: msg, temperature: 0.4, reasoning: "medium" });
    assert.deepEqual(bodies[1]!.body.generationConfig.thinkingConfig, { thinkingBudget: 4096, includeThoughts: false });

    await driver.chat({ model: "gemini-2.5-flash", messages: msg, temperature: 0.4, reasoning: "high" });
    assert.deepEqual(bodies[2]!.body.generationConfig.thinkingConfig, { thinkingBudget: 16384, includeThoughts: false });

    await driver.chat({ model: "gemini-3-pro-preview", messages: msg, temperature: 0.4, reasoning: "high" });
    assert.deepEqual(bodies[3]!.body.generationConfig.thinkingConfig, { thinkingLevel: "high", includeThoughts: false });

    await driver.chat({ model: "gemini-2.5-flash", messages: msg, temperature: 0.4, reasoning: "" });
    assert.equal("thinkingConfig" in bodies[4]!.body.generationConfig, false, "reasoning 留空不发送 thinkingConfig");

    await assert.rejects(() => driver.chat({ model: "fail", messages: msg, temperature: 0.4, reasoning: "high" }), (e: Error) => {
      assert.ok(e.message.includes("LLM HTTP 400"), e.message);
      assert.ok(!e.message.includes("unit-key-gemini"), "错误必须脱敏：" + e.message);
      return true;
    });
  } finally { await closeServer(srv); }
});

test("reasoning ③ OpenAI 兼容：reasoning_effort / reasoning_tokens 解析 / provider.reasoningMode 关闭不发送 / 设置持久化", async () => {
  const bodies: any[] = [];
  const srv = createServer((req, res) => {
    let raw = ""; req.on("data", c => raw += c); req.on("end", () => {
      const body = raw ? JSON.parse(raw) : {}; bodies.push(body);
      const sys = String(body.messages?.[0]?.content || "");
      const content = sys.includes("摘要员") ? "摘要文本" : JSON.stringify({ blocks: [{ kind: "narration", text: "推理模式舞台。" }] });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 2, completion_tokens: 8, total_tokens: 10, completion_tokens_details: { reasoning_tokens: 5 } } }));
    });
  });
  const port = await listen(srv);
  const baseUrl = `http://127.0.0.1:${port}/v1`;
  const driver = openAICompatibleDriver({ baseUrl, apiKey: "k", stageModel: "m", scribeModel: "m", summaryModel: "m" });
  const db = openDatabase(":memory:"); const repo = new Repo(db);
  try {
    const direct = await driver.chat({ model: "m", messages: [{ role: "user", content: "HI" }], temperature: 0.5, reasoning: "medium" });
    assert.equal(bodies[0]!.reasoning_effort, "medium");
    assert.equal(direct.usage?.reasoningTokens, 5, "completion_tokens_details.reasoning_tokens 解析");

    const d = demoInput();
    const stageReq: any = { script: d.meta, scene: d.scenes![0]!, systemText: "SYS", userInput: "HI", speaker: "director", cast: d.scenes![0]!.cast, characterNames: {} };
    const assignments = { stage: { providerId: "p1", model: "m" }, scribe: { providerId: "p1", model: "m" }, summary: { providerId: "p1", model: "m" } };

    const saved = saveModelSettings(repo, {
      version: 2, activeProviderId: "p1",
      providers: [{ id: "p1", label: "p1", protocol: "openai-compatible", baseUrl }],
      assignments, reasoning: "high",
    });
    assert.equal(saved.providers[0]!.reasoningMode, undefined, "默认 auto 不写入存储字段");
    assert.equal(publicSettings(saved).providers[0]!.reasoningMode, "auto");
    const rawAuto = db.prepare("SELECT value_json FROM settings WHERE key = 'model'").get() as { value_json: string };
    assert.equal("reasoningMode" in JSON.parse(rawAuto.value_json).providers[0], false);
    const res = await multiProviderAdapter(getModelSettings(repo)).performStage(stageReq);
    assert.equal(bodies[1]!.reasoning_effort, "high");
    assert.equal(res.usage?.reasoningTokens, 5, "StageResponse usage 保留 reasoningTokens");

    const off = saveModelSettings(repo, {
      version: 2, activeProviderId: "p1",
      providers: [{ id: "p1", label: "p1", protocol: "openai-compatible", baseUrl, reasoningMode: "off" }],
      assignments, reasoning: "high",
    });
    assert.equal(off.providers[0]!.reasoningMode, "off");
    assert.equal(publicSettings(off).providers[0]!.reasoningMode, "off");
    const rawOff = db.prepare("SELECT value_json FROM settings WHERE key = 'model'").get() as { value_json: string };
    assert.equal(JSON.parse(rawOff.value_json).providers[0].reasoningMode, "off");
    await multiProviderAdapter(getModelSettings(repo)).performStage(stageReq);
    assert.equal("reasoning_effort" in bodies[2]!, false, "reasoningMode=off 时不发送 reasoning_effort");
    assert.equal(JSON.parse(rawOff.value_json).reasoning, "high", "共享 reasoning 本身仍保留");

    const auto = saveModelSettings(repo, {
      version: 2, activeProviderId: "p1",
      providers: [{ id: "p1", label: "p1", protocol: "openai-compatible", baseUrl, reasoningMode: "auto" }],
      assignments, reasoning: "high",
    });
    assert.equal(auto.providers[0]!.reasoningMode, undefined, "reasoningMode=auto 归一为默认省略");
    const rawAuto2 = db.prepare("SELECT value_json FROM settings WHERE key = 'model'").get() as { value_json: string };
    assert.equal("reasoningMode" in JSON.parse(rawAuto2.value_json).providers[0], false);
  } finally { await closeServer(srv); db.close(); }
});
