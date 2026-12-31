// Google Gemini 驱动：generateContent / streamGenerateContent alt=sse / usageMetadata / 安全拦截 / 模型列表（离线 mock）。
import test from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { geminiDriver } from "../packages/server/src/providers/gemini.ts";
import { multiProviderAdapter } from "../packages/server/src/providers/multi.ts";
import type { ResolvedModelConfig } from "../packages/server/src/providers/types.ts";

function listen(server: Server): Promise<number> { return new Promise(r => server.listen(0, "127.0.0.1", () => { const a = server.address(); r(typeof a === "object" && a ? a.port : 0); })); }
function closeServer(server: Server) { (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.(); return new Promise<void>(r => server.close(() => r())); }

test("Gemini 驱动：请求映射 / SSE 流式 / usage / 安全拦截 / 错误脱敏 / 模型列表 / 多供应商路由", async () => {
  const records: { url: string; headers: any; body: any }[] = [];
  const srv = createServer((req, res) => {
    let raw = ""; req.on("data", c => raw += c); req.on("end", () => {
      const body = raw ? JSON.parse(raw) : null;
      records.push({ url: String(req.url), headers: req.headers, body });
      const url = String(req.url);
      if (url.startsWith("/v1beta/models?pageSize=1000")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ models: [
          { name: "models/gemini-m", supportedGenerationMethods: ["generateContent", "countTokens"] },
          { name: "models/embed-m", supportedGenerationMethods: ["embedContent"] },
        ] }));
        return;
      }
      if (url.includes("/fail:") || url.includes("/fail%3A")) {
        res.writeHead(500, { "Content-Type": "text/plain" }); res.end("upstream key unit-key-gemini failed"); return;
      }
      if (url.includes("blocked")) {
        res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ promptFeedback: { blockReason: "SAFETY" } })); return;
      }
      if (url.includes(":streamGenerateContent?alt=sse")) {
        res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8" });
        res.write(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: "thinking...", thought: true }, { text: "Hello " }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 1, totalTokenCount: 10 } })}\n\n`);
        res.write(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: "Gemini" }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 2, totalTokenCount: 11 } })}\n\n`);
        res.end(); return;
      }
      if (url.includes(":generateContent")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: "{\"blocks\":[{\"kind\":\"narration\",\"text\":\"来自 Gemini。\"}]}" }], role: "model" }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 7, candidatesTokenCount: 3, totalTokenCount: 10 } }));
        return;
      }
      res.writeHead(404); res.end("not found");
    });
  });
  const port = await listen(srv);
  const driver = geminiDriver({ baseUrl: `http://127.0.0.1:${port}`, apiKey: "unit-key-gemini" });
  try {
    const r = await driver.chat({ model: "gemini-m", messages: [{ role: "system", content: "SYS" }, { role: "user", content: "HI" }], temperature: 0.3, maxTokens: 512 });
    assert.equal(r.content, "{\"blocks\":[{\"kind\":\"narration\",\"text\":\"来自 Gemini。\"}]}");
    assert.deepEqual(r.usage, { promptTokens: 7, completionTokens: 3, totalTokens: 10 });
    const rec = records[0]!;
    assert.equal(rec.url, "/v1beta/models/gemini-m:generateContent");
    assert.ok(!rec.url.includes("key="), "密钥不得拼进 URL");
    assert.equal(rec.headers["x-goog-api-key"], "unit-key-gemini");
    assert.deepEqual(rec.body.systemInstruction, { parts: [{ text: "SYS" }] });
    assert.equal(rec.body.contents.length, 1);
    assert.equal(rec.body.contents[0].role, "user");
    assert.equal(rec.body.contents[0].parts[0].text, "HI");
    assert.equal(rec.body.generationConfig.temperature, 0.3);
    assert.equal(rec.body.generationConfig.maxOutputTokens, 512);

    const deltas: string[] = [];
    const rs = await driver.chatStream({ model: "gemini-m", messages: [{ role: "user", content: "HI" }], temperature: 0.2 }, (d) => { if (d.text) deltas.push(d.text); });
    assert.deepEqual(deltas, ["Hello ", "Gemini"], "thought 部分应被忽略");
    assert.equal(rs.content, "Hello Gemini");
    assert.deepEqual(rs.usage, { promptTokens: 9, completionTokens: 2, totalTokens: 11 });
    assert.equal(records[1]!.url, "/v1beta/models/gemini-m:streamGenerateContent?alt=sse");
    assert.equal(records[1]!.body.generationConfig.maxOutputTokens, undefined, "未配置 maxTokens 不传 maxOutputTokens");

    await assert.rejects(() => driver.chat({ model: "blocked", messages: [{ role: "user", content: "x" }], temperature: 0.2 }), /安全策略拦截.*SAFETY/);
    await assert.rejects(() => driver.chat({ model: "fail", messages: [{ role: "user", content: "x" }], temperature: 0.2 }), (e: Error) => {
      assert.ok(e.message.includes("LLM HTTP 500"), e.message);
      assert.ok(!e.message.includes("unit-key-gemini"), "错误必须脱敏：" + e.message);
      return true;
    });
    const models = await driver.listModels();
    assert.deepEqual(models, ["gemini-m"]);
    const mrec = records[records.length - 1]!;
    assert.equal(mrec.headers["x-goog-api-key"], "unit-key-gemini");

    const cfg: ResolvedModelConfig = {
      activeProviderId: "gem",
      providers: [{ id: "gem", label: "Gemini", protocol: "gemini", baseUrl: `http://127.0.0.1:${port}`, apiKey: "unit-key-gemini" }],
      assignments: { stage: { providerId: "gem", model: "gemini-m" }, scribe: { providerId: "gem", model: "gemini-m" }, summary: { providerId: "gem", model: "gemini-m" } },
      temperature: 0.6, maxTokens: 0, reasoning: "",
    };
    const llm = multiProviderAdapter(cfg);
    const d = { meta: { title: "t", premise: "", style: "", narratorTone: "", rules: [] }, scenes: [{ id: "s1", cast: ["rai"], title: "s", locationId: "l", time: "", mood: "" }] } as any;
    const stage = await llm.performStage({ script: d.meta, scene: d.scenes[0], systemText: "SYS", userInput: "HI", speaker: "director", cast: ["rai"], characterNames: { rai: "雷伊" } });
    assert.equal(stage.blocks[0]!.text, "来自 Gemini。");
    assert.equal(records[records.length - 1]!.url, "/v1beta/models/gemini-m:generateContent");
  } finally { await closeServer(srv); }
});
