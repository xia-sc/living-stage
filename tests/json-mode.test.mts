// 可选 JSON mode：OpenAI response_format 与 Gemini responseMimeType（仅 JSON 期望的调用；不替代确定性校验）。
import test from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { openDatabase, Repo, demoInput, saveModelSettings, getModelSettings, publicSettings, multiProviderAdapter } from "../packages/server/src/index.ts";
import { openAIAdapter } from "../packages/server/src/llm.ts";

function listen(server: Server): Promise<number> { return new Promise(r => server.listen(0, "127.0.0.1", () => { const a = server.address(); r(typeof a === "object" && a ? a.port : 0); })); }
function closeServer(server: Server) { (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.(); return new Promise<void>(r => server.close(() => r())); }

test("JSON mode ① OpenAI 兼容：provider.jsonMode 开启时 JSON 调用附加 response_format，summary 不附加；关闭时不传；设置持久化", async () => {
  const bodies: any[] = [];
  const srv = createServer((req, res) => {
    let raw = ""; req.on("data", c => raw += c); req.on("end", () => {
      const body = raw ? JSON.parse(raw) : {}; bodies.push(body);
      const sys = String(body.messages?.[0]?.content || "");
      const content = sys.includes("摘要员") ? "摘要文本" : JSON.stringify({ blocks: [{ kind: "narration", text: "JSON 模式舞台。" }] });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 2, completion_tokens: 3, total_tokens: 5 } }));
    });
  });
  const port = await listen(srv);
  const db = openDatabase(":memory:"); const repo = new Repo(db);
  try {
    const saved = saveModelSettings(repo, {
      version: 2, activeProviderId: "p1",
      providers: [{ id: "p1", label: "p1", protocol: "openai-compatible", baseUrl: `http://127.0.0.1:${port}/v1`, jsonMode: true }],
      assignments: { stage: { providerId: "p1", model: "m" }, scribe: { providerId: "p1", model: "m" }, summary: { providerId: "p1", model: "m" } },
    });
    assert.equal(saved.providers[0]!.jsonMode, true);
    assert.equal(publicSettings(saved).providers[0]!.jsonMode, true);
    const rawStored = db.prepare("SELECT value_json FROM settings WHERE key = 'model'").get() as { value_json: string };
    assert.equal(JSON.parse(rawStored.value_json).providers[0].jsonMode, true);
    const d = demoInput();
    const stageReq: any = { script: d.meta, scene: d.scenes![0]!, systemText: "SYS", userInput: "HI", speaker: "director", cast: d.scenes![0]!.cast, characterNames: {} };
    const llm = multiProviderAdapter(getModelSettings(repo));
    await llm.performStage(stageReq);
    assert.deepEqual(bodies[0].response_format, { type: "json_object" }, "JSON 调用应带 response_format");
    await llm.performSummary!({ script: d.meta, kind: "scene", title: "x", inputText: "正文" });
    assert.equal("response_format" in bodies[1], false, "summary 纯文本调用不应带 response_format");
    // 关闭 jsonMode 后 stage 不带 response_format
    saveModelSettings(repo, { version: 2, activeProviderId: "p1", providers: [{ id: "p1", label: "p1", protocol: "openai-compatible", baseUrl: `http://127.0.0.1:${port}/v1`, jsonMode: false }], assignments: { stage: { providerId: "p1", model: "m" }, scribe: { providerId: "p1", model: "m" }, summary: { providerId: "p1", model: "m" } } });
    const llm2 = multiProviderAdapter(getModelSettings(repo));
    await llm2.performStage(stageReq);
    assert.equal("response_format" in bodies[2], false, "jsonMode 关闭时不带 response_format");
    // 直接 openAIAdapter：cfg.jsonMode=true，仅 JSON 调用带
    const direct = openAIAdapter({ baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: "", stageModel: "m", scribeModel: "m", summaryModel: "m", jsonMode: true });
    await direct.performStage(stageReq);
    assert.deepEqual(bodies[3].response_format, { type: "json_object" });
    await direct.performSummary!({ script: d.meta, kind: "scene", title: "x", inputText: "正文" });
    assert.equal("response_format" in bodies[4], false);
  } finally { await closeServer(srv); db.close(); }
});

test("JSON mode ② Gemini：jsonMode 时仅 JSON 调用附加 generationConfig.responseMimeType=application/json；关闭不传", async () => {
  const bodies: any[] = [];
  const srv = createServer((req, res) => {
    let raw = ""; req.on("data", c => raw += c); req.on("end", () => {
      const body = raw ? JSON.parse(raw) : {}; bodies.push(body);
      const sys = String(body.systemInstruction?.parts?.[0]?.text || "");
      const text = sys.includes("摘要员") ? "摘要文本" : JSON.stringify({ blocks: [{ kind: "narration", text: "Gemini JSON 舞台。" }] });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 2, candidatesTokenCount: 3, totalTokenCount: 5 } }));
    });
  });
  const port = await listen(srv);
  const db = openDatabase(":memory:"); const repo = new Repo(db);
  try {
    const d = demoInput();
    const stageReq: any = { script: d.meta, scene: d.scenes![0]!, systemText: "SYS", userInput: "HI", speaker: "director", cast: d.scenes![0]!.cast, characterNames: {} };
    saveModelSettings(repo, {
      version: 2, activeProviderId: "g1",
      providers: [{ id: "g1", label: "g1", protocol: "gemini", baseUrl: `http://127.0.0.1:${port}`, jsonMode: true }],
      assignments: { stage: { providerId: "g1", model: "gemini-m" }, scribe: { providerId: "g1", model: "gemini-m" }, summary: { providerId: "g1", model: "gemini-m" } },
    });
    const llm = multiProviderAdapter(getModelSettings(repo));
    await llm.performStage(stageReq);
    assert.equal(bodies[0].generationConfig.responseMimeType, "application/json", "Gemini JSON 调用应带 responseMimeType");
    await llm.performSummary!({ script: d.meta, kind: "scene", title: "x", inputText: "正文" });
    assert.equal(bodies[1].generationConfig.responseMimeType, undefined, "Gemini summary 不应带 responseMimeType");
    saveModelSettings(repo, { version: 2, activeProviderId: "g1", providers: [{ id: "g1", label: "g1", protocol: "gemini", baseUrl: `http://127.0.0.1:${port}`, jsonMode: false }], assignments: { stage: { providerId: "g1", model: "gemini-m" }, scribe: { providerId: "g1", model: "gemini-m" }, summary: { providerId: "g1", model: "gemini-m" } } });
    await multiProviderAdapter(getModelSettings(repo)).performStage(stageReq);
    assert.equal(bodies[2].generationConfig.responseMimeType, undefined, "jsonMode 关闭时不带 responseMimeType");
  } finally { await closeServer(srv); db.close(); }
});
