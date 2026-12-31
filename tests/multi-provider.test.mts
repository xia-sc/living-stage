// 多供应商（Phase 1）：settings v2 多 OpenAI 兼容实例 + 任务级路由 + 密钥仅环境变量/内存 + 连接测试。
import test from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import {
  openDatabase, Repo, seedDemo, demoInput, createApp, runtimeScriptedAdapter,
  getModelSettings, saveModelSettings, publicSettings, testModelConnection, multiProviderAdapter,
} from "../packages/server/src/index.ts";
import type { LLMAdapter } from "../packages/server/src/llm.ts";

function listen(server: Server): Promise<number> {
  return new Promise(r => server.listen(0, "127.0.0.1", () => { const a = server.address(); r(typeof a === "object" && a ? a.port : 0); }));
}
function closeServer(server: Server) { (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.(); return new Promise<void>(r => server.close(() => r())); }

test("多供应商 ① 设置 v2：多实例保存 / 回读 / 校验 / 密钥不落库不回显 / 旧扁平配置读取归一", async () => {
  const db = openDatabase(":memory:"); const repo = new Repo(db); await seedDemo(repo);
  const server = createApp(repo, { makeLlm: () => runtimeScriptedAdapter() });
  await listen(server);
  const a = server.address(); const port = typeof a === "object" && a ? a.port : 0; const base = "http://127.0.0.1:" + port;
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, { method, headers: body !== undefined ? { "Content-Type": "application/json" } : {}, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await res.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* text */ }
    return { status: res.status, json, text };
  };
  try {
    const secretA = "unit-test-key-a";
    const secretB = "unit-test-key-b";
    const put = await call("PUT", "/api/settings/model", {
      version: 2, activeProviderId: "primary",
      providers: [
        { id: "primary", label: "主网关", protocol: "openai-compatible", baseUrl: "http://127.0.0.1:4101/v1/", defaultModels: ["stage-a", "sum-a"] },
        { id: "cheap", label: "便宜网关", protocol: "openai-compatible", baseUrl: "https://cheap.example.test/v1" },
      ],
      assignments: {
        stage: { providerId: "primary", model: "stage-a" },
        scribe: { providerId: "cheap", model: "scribe-b" },
        summary: { providerId: "cheap", model: "sum-b" },
        workshop: { providerId: "primary", model: "stage-a" },
      },
      maxTokens: 512, reasoning: "low",
      providerApiKeys: { primary: secretA, cheap: secretB },
    });
    assert.equal(put.status, 200, put.text);
    assert.equal(put.json.activeProviderId, "primary");
    assert.equal(put.json.providers.length, 2);
    assert.equal(put.json.providers[0].baseUrl, "http://127.0.0.1:4101/v1", "去尾斜杠");
    assert.equal(put.json.providers[0].hasApiKey, true);
    assert.equal(put.json.providers[1].hasApiKey, true);
    assert.deepEqual(put.json.assignments.stage, { providerId: "primary", model: "stage-a" });
    assert.deepEqual(put.json.assignments.assist, { providerId: "cheap", model: "sum-b" }, "未指定 assist 时默认跟随 summary");
    assert.deepEqual(put.json.assignments.workshop, { providerId: "primary", model: "stage-a" });
    assert.equal(put.json.baseUrl, "http://127.0.0.1:4101/v1");
    assert.equal(put.json.stageModel, "stage-a");
    assert.equal(put.json.summaryModel, "sum-b");
    assert.ok(!put.text.includes(secretA) && !put.text.includes(secretB), "接口不回显密钥");
    // SQLite 中不出现密钥字段或密钥值
    const row = db.prepare("SELECT value_json FROM settings WHERE key = 'model'").get() as { value_json: string };
    const stored = JSON.parse(row.value_json);
    assert.equal(stored.version, 2);
    assert.equal("apiKey" in stored, false);
    assert.equal("providerApiKeys" in stored, false);
    assert.ok(!row.value_json.includes(secretA) && !row.value_json.includes(secretB), "密钥不得写入 SQLite");
    assert.equal(stored.providers.length, 2);
    // GET 回读同样不含密钥
    const got = await call("GET", "/api/settings/model");
    assert.equal(got.status, 200); assert.ok(!got.text.includes(secretA) && !got.text.includes(secretB));
    assert.equal(got.json.providers[0].hasApiKey, true);
    // 非法配置整批 400 且不改动已保存设置
    const badProto = await call("PUT", "/api/settings/model", { version: 2, providers: [{ id: "x", protocol: "unknown-protocol", baseUrl: "https://x.test/v1" }] });
    assert.equal(badProto.status, 400);
    const badAssign = await call("PUT", "/api/settings/model", { version: 2, providers: [{ id: "x", protocol: "openai-compatible", baseUrl: "https://x.test/v1" }], assignments: { stage: { providerId: "missing", model: "m" }, scribe: { providerId: "x", model: "m" }, summary: { providerId: "x", model: "m" } } });
    assert.equal(badAssign.status, 400);
    const badUrl = await call("PUT", "/api/settings/model", { version: 2, providers: [{ id: "x", protocol: "openai-compatible", baseUrl: "ftp://x.test/v1" }] });
    assert.equal(badUrl.status, 400);
    const still = await call("GET", "/api/settings/model");
    assert.equal(still.json.providers.length, 2, "非法请求不应部分生效");

    // 旧扁平配置（读取时归一，不读旧 apiKey）
    const db2 = openDatabase(":memory:"); const repo2 = new Repo(db2);
    try {
      repo2.setSetting("model", { baseUrl: "http://legacy.test/v1/", stageModel: "m-old", scribeModel: "m-old", summaryModel: "m-old", temperature: 0.5, apiKey: "old-should-not-be-read" });
      const legacy = getModelSettings(repo2);
      assert.equal(legacy.providers.length, 1);
      assert.equal(legacy.providers[0]!.id, "openai-compatible");
      assert.equal(legacy.providers[0]!.baseUrl, "http://legacy.test/v1");
      assert.equal(legacy.assignments.stage.model, "m-old");
      assert.deepEqual(legacy.assignments.assist, legacy.assignments.summary, "旧扁平配置 assist 跟随 summary");
      assert.notEqual(legacy.apiKey, "old-should-not-be-read", "旧 stored apiKey 必须被忽略");
      saveModelSettings(repo2, { temperature: 0.6 });
      const row2 = db2.prepare("SELECT value_json FROM settings WHERE key = 'model'").get() as { value_json: string };
      assert.equal("apiKey" in JSON.parse(row2.value_json), false);
      assert.equal(getModelSettings(repo2).temperature, 0.6);
    } finally { db2.close(); }
  } finally {
    (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.();
    await new Promise<void>(r => server.close(() => r()));
    db.close();
  }
});

test("多供应商 ② 任务级路由（stage / scribe / summary）+ 自定义供应商环境变量密钥 + 连接测试", async () => {
  const hitsA: any[] = []; const hitsB: any[] = [];
  let stageStream = false;
  const makeMock = (name: string, hits: any[], models: string[]) => createServer((req, res) => {
    let raw = ""; req.on("data", c => raw += c); req.on("end", () => {
      if (req.url === "/v1/models") { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ data: models.map(id => ({ id })) })); return; }
      let body: any = {}; try { body = JSON.parse(raw); } catch { /* ignore */ }
      hits.push({ url: req.url, auth: req.headers.authorization || "", model: body.model, stream: !!body.stream, messages: body.messages });
      if (body.stream) {
        stageStream = true;
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        const content = JSON.stringify({ blocks: [{ kind: "narration", text: "来自供应商甲。" }] });
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: content.slice(0, 20) } }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: content.slice(20) } }] })}\n\n`);
        res.end("data: [DONE]\n\n");
        return;
      }
      let content = "{}";
      const sys = String(body.messages?.[0]?.content || "");
      if (sys.includes("场记")) content = JSON.stringify({ operations: [] });
      else if (sys.includes("导演助理")) content = JSON.stringify({ options: [{ text: "观察四周", cost: "耗费时间" }, { text: "追问同伴", cost: "可能暴露意图" }] });
      else if (sys.includes("摘要员") || sys.includes("摘要")) content = "场记摘要文本";
      else content = JSON.stringify({ blocks: [{ kind: "narration", text: "来自" + name + "。" }] });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 } }));
    });
  });
  const srvA = makeMock("甲", hitsA, ["stage-a"]); const srvB = makeMock("乙", hitsB, ["scribe-b", "sum-b"]);
  const portA = await listen(srvA); const portB = await listen(srvB);
  const db = openDatabase(":memory:"); const repo = new Repo(db);
  try {
    saveModelSettings(repo, {
      version: 2, activeProviderId: "p1",
      providers: [
        { id: "p1", label: "甲", protocol: "openai-compatible", baseUrl: `http://127.0.0.1:${portA}/v1` },
        { id: "p2", label: "乙", protocol: "openai-compatible", baseUrl: `http://127.0.0.1:${portB}/v1` },
      ],
      assignments: {
        stage: { providerId: "p1", model: "stage-a" },
        scribe: { providerId: "p2", model: "scribe-b" },
        summary: { providerId: "p2", model: "sum-b" },
        assist: { providerId: "p1", model: "assist-a" },
      },
      providerApiKeys: { p1: "unit-test-key-a", p2: "unit-test-key-b" },
    });
    const d = demoInput();
    const created = repo.createScript(d);
    const cfg = getModelSettings(repo);
    const llm = multiProviderAdapter(cfg);
    const baseStageReq: any = {
      script: d.meta, scene: d.scenes![0]!, systemText: "规则", userInput: "推进", speaker: "director",
      cast: d.scenes![0]!.cast, characterNames: Object.fromEntries(d.characters!.map((c: any) => [c.id, c.name])),
    };
    // stage -> provider 甲（流式路径也走 provider 甲）
    const streamed: string[] = [];
    const stage = await llm.performStage(baseStageReq, (c) => streamed.push(c));
    assert.equal(stage.blocks[0]!.text, "来自供应商甲。");
    assert.ok(streamed.join("").includes("来自供应商甲"));
    assert.equal(hitsA.length, 1); assert.equal(hitsA[0].model, "stage-a"); assert.equal(hitsA[0].auth, "Bearer unit-test-key-a"); assert.equal(hitsA[0].stream, true);
    assert.equal(stageStream, true);
    assert.equal(hitsB.length, 0);
    // summary -> provider 乙
    const sum = await llm.performSummary!({ script: d.meta, kind: "scene", title: "旧码头", inputText: "正文" });
    assert.equal(sum.text, "场记摘要文本");
    assert.equal(hitsB.length, 1); assert.equal(hitsB[0].model, "sum-b"); assert.equal(hitsB[0].auth, "Bearer unit-test-key-b");
    assert.equal(hitsA.length, 1);
    // scribe -> provider 乙
    const scribe = await llm.performScribe!({ script: d.meta, scene: d.scenes![0]!, state: repo.stateAt(created.branchId), characterNames: baseStageReq.characterNames, turnText: "正文", allowedOps: [] as unknown as string[] });
    assert.deepEqual(scribe.operations as unknown as { operations: unknown[] }, { operations: [] });
    assert.equal(hitsB.length, 2); assert.equal(hitsB[1].model, "scribe-b");
    // assist（行动建议 / 收尾 / 评审 / 草案）独立路由 -> provider 甲 assist-a，不占用 summary 的 provider 乙
    const sug = await llm.performSuggestions!({ script: d.meta, scene: d.scenes![0]!, playerName: "林砚", playerGoals: [], playerInventory: [], knownFacts: [], openThreads: [], castNames: [], recent: [] });
    assert.equal(sug.options.length, 2);
    assert.equal(hitsA.length, 2); assert.equal(hitsA[1].model, "assist-a");
    assert.equal(hitsB.length, 2);
    // 连接测试按 providerId 走对应 mock /models
    const tested = await testModelConnection(repo, { providerId: "p2" });
    assert.equal(tested.ok, true); assert.deepEqual(tested.models, ["scribe-b", "sum-b"]);
    // 自定义 provider 密钥来自环境变量（不落库）
    process.env.LIVING_STAGE_PROVIDER_P2_API_KEY = "env-p2-key";
    try {
      const viaEnv = getModelSettings(new Repo(db));
      assert.equal(viaEnv.providers.find(p => p.id === "p2")!.apiKey, "env-p2-key");
    } finally { delete process.env.LIVING_STAGE_PROVIDER_P2_API_KEY; }
  } finally {
    await closeServer(srvA); await closeServer(srvB); db.close();
  }
});

test("多供应商 ③ 单 provider 配置（多任务同供应商）仍按 OpenAI-compatible 正常调用，遗留 openAIAdapter 行为不变", async () => {
  let modelSeen = ""; let authSeen = "";
  const srv = createServer((req, res) => { let b = ""; req.on("data", c => b += c); req.on("end", () => { const j = JSON.parse(b); modelSeen = j.model; authSeen = req.headers.authorization || ""; res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ choices: [{ message: { content: "{\"blocks\":[{\"kind\":\"narration\",\"text\":\"单供应商。\"}]}" } }] })); }); });
  const port = await listen(srv);
  const db = openDatabase(":memory:"); const repo = new Repo(db);
  try {
    saveModelSettings(repo, { baseUrl: `http://127.0.0.1:${port}/v1`, stageModel: "only-stage", apiKey: "unit-test-key-only" });
    const llm = multiProviderAdapter(getModelSettings(repo));
    const d = demoInput();
    const r = await llm.performStage({ script: d.meta, scene: d.scenes![0]!, systemText: "规则", userInput: "hi", speaker: "director", cast: d.scenes![0]!.cast, characterNames: {} });
    assert.equal(r.blocks[0]!.text, "单供应商。");
    assert.equal(modelSeen, "only-stage"); assert.equal(authSeen, "Bearer unit-test-key-only");
  } finally { await closeServer(srv); db.close(); }
});

test("多供应商 ④ Anthropic / Gemini 协议配置 + 环境变量密钥 + 未保存供应商连接测试", async () => {
  const db = openDatabase(":memory:"); const repo = new Repo(db);
  try {
    const cfg = saveModelSettings(repo, {
      version: 2, activeProviderId: "anthropic",
      providers: [
        { id: "anthropic", label: "Anthropic", protocol: "anthropic", baseUrl: "https://api.anthropic.com" },
        { id: "gemini", label: "Gemini", protocol: "gemini", baseUrl: "https://generativelanguage.googleapis.com" },
      ],
      assignments: {
        stage: { providerId: "anthropic", model: "claude-m" },
        scribe: { providerId: "gemini", model: "gemini-m" },
        summary: { providerId: "gemini", model: "gemini-m" },
      },
    });
    assert.deepEqual(cfg.providers.map(p => p.protocol), ["anthropic", "gemini"]);
    const pub = publicSettings(cfg);
    assert.deepEqual(pub.providers.map(p => p.protocol), ["anthropic", "gemini"]);
    const oldA = process.env.ANTHROPIC_API_KEY, oldG = process.env.GEMINI_API_KEY;
    process.env.ANTHROPIC_API_KEY = "unit-test-anth-env"; process.env.GEMINI_API_KEY = "unit-test-gem-env";
    try {
      const viaEnv = getModelSettings(new Repo(db));
      assert.equal(viaEnv.providers.find(p => p.id === "anthropic")!.apiKey, "unit-test-anth-env");
      assert.equal(viaEnv.providers.find(p => p.id === "gemini")!.apiKey, "unit-test-gem-env");
    } finally {
      if (oldA === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = oldA;
      if (oldG === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = oldG;
    }
    // 未保存的新供应商也能连接测试（传入 protocol + baseUrl）
    let modelUrl = "";
    const srv = createServer((req, res) => { modelUrl = String(req.url); res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ models: [{ name: "models/gemini-new", supportedGenerationMethods: ["generateContent"] }] })); });
    const port = await listen(srv);
    try {
      const r = await testModelConnection(repo, { providerId: "new-gemini", protocol: "gemini", baseUrl: `http://127.0.0.1:${port}`, apiKey: "unit-test-new-key" });
      assert.equal(r.ok, true, r.message);
      assert.deepEqual(r.models, ["gemini-new"]);
      assert.ok(modelUrl.includes("/v1beta/models"));
    } finally { await closeServer(srv); }
  } finally { db.close(); }
});
