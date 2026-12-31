// M2-3 流式与成本配置：草稿提取、max_tokens/reasoning 请求体与设置、OpenAI SSE 解析、回合 SSE stage-preview。
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { openDatabase, Repo, seedDemo, createApp, demoInput, openAIAdapter, buildChatBody, extractStagePreview, getModelSettings, saveModelSettings, publicSettings } from "../packages/server/src/index.ts";
import type { LLMAdapter } from "../packages/server/src/llm.ts";
import type { StageBlock } from "../packages/engine/src/index.ts";

async function listen(server: ReturnType<typeof createServer>): Promise<number> {
  await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
  const a = server.address(); return typeof a === "object" && a ? a.port : 0;
}
function closeServer(server: ReturnType<typeof createServer>) { (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.(); return new Promise<void>(r => server.close(() => r())); }

test("M2-3 ① 流式草稿提取：从残缺 JSON 提取旁白 / 对白 / 舞台说明正文（不泄漏 JSON 语法）", () => {
  assert.equal(extractStagePreview(""), "");
  assert.equal(extractStagePreview('{"blocks":[{"kind":"narration","text":"海雾漫过码'), "海雾漫过码");
  const two = '{"blocks":[{"kind":"narration","text":"海雾漫过码头。"},{"kind":"dialogue","characterId":"mira","text":"你来得';
  assert.equal(extractStagePreview(two, { mira: "米拉" }), "海雾漫过码头。\n米拉：你来得");
  const act = '{"blocks":[{"kind":"action","text":"塞拉斯转身\\n把灯藏';
  assert.equal(extractStagePreview(act), "（塞拉斯转身\n把灯藏）");
  assert.equal(extractStagePreview('{"blocks":[{"kind":"dialogue","characterId":"rai","text":"a\\"b"', { rai: "雷伊" }), "雷伊：a\"b");
  assert.equal(extractStagePreview('{"blocks":['), "", "尚无 kind 时不出草稿");
});

test("M2-3 ② 成本配置：buildChatBody 只在有效时带 max_tokens / reasoning_effort；设置可保存读取与清除", () => {
  const base = { baseUrl: "http://x/v1", apiKey: "k", stageModel: "s", scribeModel: "c", summaryModel: "m" };
  const body1 = buildChatBody({ ...base, maxTokens: 512, reasoning: "low" }, "s", [{ role: "user", content: "hi" }], 0.5, true);
  assert.equal(body1.max_tokens, 512); assert.equal(body1.reasoning_effort, "low"); assert.equal(body1.stream, true);
  assert.equal(body1.temperature, 0.5);
  const body2 = buildChatBody({ ...base, maxTokens: 0, reasoning: "bogus" }, "s", [], 0.5, false);
  assert.ok(!("max_tokens" in body2)); assert.ok(!("reasoning_effort" in body2)); assert.ok(!("stream" in body2));
  const body3 = buildChatBody({ ...base, maxTokens: 2048, reasoning: "high" }, "s", [], 0.5, false);
  assert.equal(body3.max_tokens, 2048); assert.equal(body3.reasoning_effort, "high");
  // settings 层
  const db = openDatabase(":memory:"); const repo = new Repo(db);
  const saved = saveModelSettings(repo, { maxTokens: 640, reasoning: "medium" });
  assert.equal(saved.maxTokens, 640); assert.equal(saved.reasoning, "medium");
  const pub = publicSettings(getModelSettings(repo));
  assert.equal(pub.maxTokens, 640); assert.equal(pub.reasoning, "medium");
  saveModelSettings(repo, { maxTokens: 0, reasoning: "" });
  const cleared = publicSettings(getModelSettings(repo));
  assert.equal(cleared.maxTokens, 0); assert.equal(cleared.reasoning, "");
  saveModelSettings(repo, { maxTokens: -3, reasoning: "extreme" });
  const norm = publicSettings(getModelSettings(repo));
  assert.equal(norm.maxTokens, 0); assert.equal(norm.reasoning, "", "非法 reasoning 归一为空（不传）");
  // 环境变量 BASE_URL / API_KEY 作为网关与密钥来源（不带前缀）
  const oldBase = process.env.BASE_URL; const oldKey = process.env.API_KEY;
  const envDb = openDatabase(":memory:"); const envRepo = new Repo(envDb);
  try {
    process.env.BASE_URL = "http://gateway.example.test/v1/"; process.env.API_KEY = "env-test-key";
    const fromEnv = getModelSettings(envRepo);
    assert.equal(fromEnv.baseUrl, "http://gateway.example.test/v1");
    assert.equal(fromEnv.apiKey, "env-test-key");
    assert.equal(publicSettings(fromEnv).hasApiKey, true);
  } finally { envDb.close();
    if (oldBase === undefined) delete process.env.BASE_URL; else process.env.BASE_URL = oldBase;
    if (oldKey === undefined) delete process.env.API_KEY; else process.env.API_KEY = oldKey;
  }
  db.close();
});

test("M2-3 ③ OpenAI 适配器流式：解析被拆分到多个 TCP 分片的 SSE delta，捕获 usage，并把 max_tokens/reasoning_effort/stream 传给供应商", async () => {
  let captured: Record<string, unknown> | null = null; let auth = "";
  const rawJson = '{"blocks":[{"kind":"narration","text":"雾漫上来。"},{"kind":"dialogue","characterId":"mira","text":"小心。"}]}';
  const pieces = [rawJson.slice(0, 17), rawJson.slice(17, 43), rawJson.slice(43)];
  const server = createServer((req, res) => {
    let body = ""; req.on("data", (c) => { body += c; });
    req.on("end", () => {
      auth = String(req.headers.authorization || ""); try { captured = JSON.parse(body) as Record<string, unknown>; } catch { captured = null; }
      if (captured && captured.stream === true) {
        res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8" });
        const chunk = (delta: unknown, usage?: unknown) => "data: " + JSON.stringify({ choices: [{ delta }], ...(usage ? { usage } : {}) }) + "\n\n";
        const frames = [chunk({ content: pieces[0] }), chunk({ content: pieces[1] }), chunk({ content: pieces[2] }), chunk({}, { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }), "data: [DONE]\n\n"].join("");
        // 故意拆成碎片写出，覆盖 SSE 行跨 chunk 的情况
        const cut = Math.floor(frames.length / 3);
        res.write(frames.slice(0, cut)); setTimeout(() => { res.write(frames.slice(cut, cut * 2)); setTimeout(() => { res.end(frames.slice(cut * 2)); }, 5); }, 5);
      } else {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ choices: [{ message: { content: rawJson } }], usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 } }));
      }
    });
  });
  const port = await listen(server);
  const adapter = openAIAdapter({ baseUrl: "http://127.0.0.1:" + port + "/v1", apiKey: "test-key", stageModel: "stage-m", scribeModel: "scribe-m", summaryModel: "sum-m", maxTokens: 512, reasoning: "low", temperature: 0.3 });
  const d = demoInput();
  const req = { script: d.meta, scene: d.scenes![0]!, systemText: "SYS", userInput: "让米拉开口。", speaker: "director", cast: ["rai", "mira", "sela"], characterNames: { rai: "雷伊", mira: "米拉", sela: "塞拉斯" } };
  const tokens: string[] = [];
  const streamed = await adapter.performStage(req, (t) => tokens.push(t));
  assert.equal(tokens.length, 3, "应收到 3 个 delta 分片");
  assert.equal(tokens.join(""), rawJson, "分片应累积成完整 JSON");
  assert.equal(streamed.raw, rawJson);
  assert.equal(streamed.blocks.length, 2); assert.equal(streamed.blocks[0]!.text, "雾漫上来。");
  assert.equal(streamed.usage && streamed.usage.totalTokens, 15, "应从 stream chunk 捕获 usage");
  assert.equal((captured as any).stream, true); assert.equal((captured as any).max_tokens, 512); assert.equal((captured as any).reasoning_effort, "low");
  assert.equal(auth, "Bearer test-key"); assert.equal((captured as any).model, "stage-m");
  assert.equal((captured as any).temperature, 0.3);
  // 不走 onToken 时回退非流式 JSON，仍带成本参数并捕获 usage
  const normal = await adapter.performStage(req);
  assert.equal(normal.blocks[0]!.text, "雾漫上来。");
  assert.equal(normal.usage && normal.usage.totalTokens, 7);
  assert.ok(!("stream" in (captured as any)), "非流式请求不带 stream");
  assert.equal((captured as any).max_tokens, 512); assert.equal((captured as any).reasoning_effort, "low");
  await closeServer(server);
});

test("M2-3 ④ 回合 SSE 流式：先发 stage-preview 可读草稿（未校验不入库），再发 status(scribe) 与 result；最终落库并保存 usage", async () => {
  const db = openDatabase(":memory:"); const repo = new Repo(db); await seedDemo(repo);
  const title = "海雾漫过码头，灯塔的光停了三秒。";
  const raw = JSON.stringify({ blocks: [{ kind: "narration", text: title }] });
  const ti = raw.indexOf(title); const parts = [raw.slice(0, ti + 2), raw.slice(ti + 2, ti + 8), raw.slice(ti + 8)];
  const adapter: LLMAdapter = {
    name: "stream-test",
    async performStage(req, onToken) {
      if (onToken) for (const p of parts) { onToken(p); await new Promise(r => setTimeout(r, 4)); }
      return { blocks: [{ kind: "narration", text: title }] as StageBlock[], raw, usage: { promptTokens: 100, completionTokens: 20, totalTokens: 120 } };
    },
    async performScribe() { return { operations: [], usage: { promptTokens: 50, completionTokens: 5, totalTokens: 55 } }; },
  };
  const server = createApp(repo, { makeLlm: () => adapter });
  const port = await listen(server as unknown as ReturnType<typeof createServer>);
  const res = await fetch("http://127.0.0.1:" + port + "/api/scripts/demo-wuhang/turns", {
    method: "POST", headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
    body: JSON.stringify({ sceneId: "s1", speaker: "director", input: "让海雾漫上来。" }),
  });
  assert.equal(res.status, 200); assert.ok((res.headers.get("content-type") || "").includes("text/event-stream"));
  const text = await res.text();
  const frames = text.split("\n\n").map(f => f.trim()).filter(Boolean).map(f => {
    const lines = f.split("\n"); let ev = "message"; let data = ""; for (const line of lines) { if (line.startsWith("event: ")) ev = line.slice(7).trim(); else if (line.startsWith("data: ")) data += line.slice(6); }
    let payload: any = null; try { payload = JSON.parse(data); } catch { /* ignore */ } return { ev, payload };
  });
  const events = frames.map(f => f.ev);
  const previews = frames.filter(f => f.ev === "stage-preview").map(f => f.payload.preview as string);
  assert.ok(previews.length >= 2, "应发出多次 stage-preview，实际：" + previews.length);
  assert.ok(previews[previews.length - 1]!.includes("海雾漫过码头"), "草稿应包含可读正文，实际：" + previews[previews.length - 1]);
  assert.ok(!previews.some(p => p.includes("\"blocks\"") || p.includes("\"kind\"")), "草稿不应泄漏 JSON 语法");
  assert.ok(events.indexOf("stage-preview") < events.indexOf("result"), "预览应在最终 result 之前");
  const statusMsgs = frames.filter(f => f.ev === "status").map(f => String(f.payload && f.payload.message || ""));
  assert.ok(statusMsgs.some(m => m.includes("主演出流式生成")), "初始 status 应提示主演出流式生成");
  assert.ok(statusMsgs.some(m => m.includes("场记校验")), "应发场记校验中的 status");
  const resultFrame = frames.filter(f => f.ev === "result").pop()!;
  assert.equal(resultFrame.payload.status, "ok"); assert.equal(resultFrame.payload.turn.blocks[0].text, title);
  // 落库 + usage 写入 manifest
  const snap = (await (await fetch("http://127.0.0.1:" + port + "/api/scripts/demo-wuhang")).json()) as any;
  await closeServer(server as unknown as ReturnType<typeof createServer>); db.close();
  assert.equal(snap.turns.length, 3);
  const latest = snap.turns[2];
  assert.equal(latest.blocks[0].text, title); assert.equal(latest.input, "让海雾漫上来。");
  assert.equal(latest.manifest.usage.stage.totalTokens, 120, "主演出 usage 记入 manifest");
  assert.equal(latest.manifest.usage.scribe.totalTokens, 55, "场记 usage 记入 manifest");
  assert.equal(latest.manifest.usage.stage.promptTokens, 100);
});
