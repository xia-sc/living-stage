// 缓存友好顺序与缓存用量统计：上下文段顺序、提示前缀布局、三家供应商缓存字段、结构化日志（不记正文/密钥）。
import test from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase, Repo, demoInput, TurnRunner, saveModelSettings, getModelSettings, multiProviderAdapter, buildStagePrompt, enableFileLogging, disableFileLogging } from "../packages/server/src/index.ts";
import { buildContext, budgetForTotal } from "../packages/engine/src/context.ts";
import { openAICompatibleDriver } from "../packages/server/src/providers/openai.ts";
import { anthropicDriver } from "../packages/server/src/providers/anthropic.ts";
import { geminiDriver } from "../packages/server/src/providers/gemini.ts";

function listen(server: Server): Promise<number> { return new Promise(r => server.listen(0, "127.0.0.1", () => { const a = server.address(); r(typeof a === "object" && a ? a.port : 0); })); }
function closeServer(server: Server) { (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.(); return new Promise<void>(r => server.close(() => r())); }

test("缓存统计 ① 上下文段顺序稳定在前、易变在后；主演出指令在上下文前、第二人称在末尾", () => {
  const db = openDatabase(":memory:"); const repo = new Repo(db);
  try {
    const { scriptId, branchId } = repo.createScript(demoInput());
    const script = repo.getScript(scriptId)!;
    const chapter = repo.listChapters(scriptId)[0]!;
    const scene = repo.listScenes(scriptId)[0]!;
    const state = repo.stateAt(branchId);
    const threads = repo.listThreads(scriptId);
    const lore = repo.listLore(scriptId);
    const build = (recentText: string) => buildContext({
      script, chapter, scene, state, characters: state.characters, threads, lore, retrievedLore: lore,
      recent: [{ index: 1, text: recentText }], summaries: { chapter: "本章摘要" }, budget: budgetForTotal(8000),
    });
    const built = build("最近第一轮正文。");
    const keys = built.sections.map(s => s.key);
    assert.deepEqual(keys, ["rules", "scene", "threads", "lore", "summary", "states", "recent"], "段顺序应按变化频率排列");
    const pos = (k: typeof keys[number]) => keys.indexOf(k);
    assert.ok(pos("rules") < pos("scene") && pos("scene") < pos("threads") && pos("threads") < pos("lore") && pos("lore") < pos("summary") && pos("summary") < pos("states") && pos("states") < pos("recent"));

    const d = demoInput();
    const names: Record<string, string> = {}; for (const c of repo.listCharacters(scriptId)) names[c.id] = c.name;
    const base: any = { script: d.meta, scene: d.scenes![0]!, systemText: built.systemText, userInput: "看看四周", speaker: "rai", cast: scene.cast, characterNames: names, playerId: "rai", playerView: true };
    const p = buildStagePrompt(base);
    assert.ok(p.system.startsWith("【本轮可对白角色 id 与名字】"), "稳定演出指令应在最前");
    const idxPolish = p.system.indexOf("【演出打磨】");
    const idxRules = p.system.indexOf("【剧本】");
    const idxRecent = p.system.indexOf("最近第一轮正文。");
    const idxSecond = p.system.indexOf("【第二人称叙述】");
    assert.ok(idxPolish >= 0 && idxRules > idxPolish, "演出指令应在上下文之前");
    assert.ok(idxRecent > idxRules, "recent 应在结尾区域");
    assert.ok(idxSecond > idxRecent, "随说者变化的第二人称规则应在最后，避免打断稳定前缀");
    assert.ok(p.system.indexOf("【我的视角】") < idxRules, "我的视角约束属于稳定前缀");
    const strict = buildStagePrompt({ ...base, strictCharacterId: "mira" });
    assert.ok(strict.system.startsWith("【严格知识模式 · 单人视角】"), "单人调用也是指令在前、上下文在后");

    // 仅 recent 变化时，systemText 到 recent 段之前的稳定前缀完全一致
    const builtB = build("最近第二轮完全不同的正文。");
    const marker = "最近第一轮正文。";
    const cut = built.systemText.indexOf(marker);
    assert.ok(cut > 0);
    assert.equal(built.systemText.slice(0, cut), builtB.systemText.slice(0, builtB.systemText.indexOf("最近第二轮完全不同的正文。")), "稳定前缀不随最近原文变化");
  } finally { db.close(); }
});

test("缓存统计 ② 供应商 usage 解析：OpenAI cached_tokens / DeepSeek prompt_cache_hit_tokens / Anthropic cache_read / Gemini cachedContentTokenCount", async () => {
  const srv = createServer((req, res) => {
    let raw = ""; req.on("data", c => raw += c); req.on("end", () => {
      const url = String(req.url);
      const body = raw ? JSON.parse(raw) : {};
      if (url === "/v1/messages") {
        if (body.stream) {
          res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8" });
          res.write(`event: message_start\ndata: ${JSON.stringify({ type: "message_start", message: { usage: { input_tokens: 10, cache_creation_input_tokens: 5, cache_read_input_tokens: 40, output_tokens: 0 } } })}\n\n`);
          res.write(`event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", delta: { type: "text_delta", text: "甲" } })}\n\n`);
          res.write(`event: message_delta\ndata: ${JSON.stringify({ type: "message_delta", usage: { output_tokens: 6 } })}\n\n`);
          res.end(); return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ content: [{ type: "text", text: "乙" }], usage: { input_tokens: 10, cache_creation_input_tokens: 5, cache_read_input_tokens: 40, output_tokens: 6 } }));
        return;
      }
      if (url.includes(":streamGenerateContent?alt=sse")) {
        res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8" });
        res.write(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: "丙" }] } }], usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 10, totalTokenCount: 60, cachedContentTokenCount: 30 } })}\n\n`);
        res.end(); return;
      }
      if (url.includes(":generateContent")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: "丁" }] } }], usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 10, totalTokenCount: 60, cachedContentTokenCount: 30 } }));
        return;
      }
      // OpenAI 兼容：按 model 返回不同缓存字段形状
      res.writeHead(200, { "Content-Type": "application/json" });
      const usage = body.model === "deepseek"
        ? { prompt_tokens: 80, completion_tokens: 10, total_tokens: 90, prompt_cache_hit_tokens: 32, prompt_cache_miss_tokens: 48 }
        : { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120, prompt_tokens_details: { cached_tokens: 64 } };
      res.end(JSON.stringify({ choices: [{ message: { content: "ok" } }], usage }));
    });
  });
  const port = await listen(srv);
  try {
    const openai = openAICompatibleDriver({ baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: "unit-key-openai", stageModel: "", scribeModel: "", summaryModel: "" });
    const r1 = await openai.chat({ model: "gpt", messages: [{ role: "user", content: "x" }], temperature: 0.2 });
    assert.equal(r1.usage!.cachedTokens, 64);
    assert.equal(r1.usage!.promptTokens, 100);
    const r2 = await openai.chat({ model: "deepseek", messages: [{ role: "user", content: "x" }], temperature: 0.2 });
    assert.equal(r2.usage!.cachedTokens, 32);
    assert.equal(r2.usage!.totalTokens, 90);

    const anth = anthropicDriver({ baseUrl: `http://127.0.0.1:${port}`, apiKey: "unit-key-anth" });
    const a1 = await anth.chat({ model: "claude", messages: [{ role: "user", content: "x" }], temperature: 0.2 });
    assert.deepEqual(a1.usage, { promptTokens: 55, completionTokens: 6, totalTokens: 61, cachedTokens: 40, cacheWriteTokens: 5 });
    const a2 = await anth.chatStream({ model: "claude", messages: [{ role: "user", content: "x" }], temperature: 0.2 }, () => {});
    assert.deepEqual(a2.usage, { promptTokens: 55, completionTokens: 6, totalTokens: 61, cachedTokens: 40, cacheWriteTokens: 5 });

    const gem = geminiDriver({ baseUrl: `http://127.0.0.1:${port}`, apiKey: "unit-key-gem" });
    const g1 = await gem.chat({ model: "gemini-m", messages: [{ role: "user", content: "x" }], temperature: 0.2 });
    assert.equal(g1.usage!.cachedTokens, 30);
    assert.equal(g1.usage!.promptTokens, 50);
    const g2 = await gem.chatStream({ model: "gemini-m", messages: [{ role: "user", content: "x" }], temperature: 0.2 }, () => {});
    assert.equal(g2.usage!.cachedTokens, 30);
  } finally { await closeServer(srv); }
});

test("缓存统计 ③ 结构化日志：llm_call / context_build / scene_memory_compress / turn_result 记用量与耗时，不记正文与密钥", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ls-log-"));
  const oldDir = process.env.LIVING_STAGE_LOG_DIR;
  process.env.LIVING_STAGE_LOG_DIR = dir;
  enableFileLogging();
  const srv = createServer((req, res) => {
    let raw = ""; req.on("data", c => raw += c); req.on("end", () => {
      const body = raw ? JSON.parse(raw) : {};
      const sys = String(body.messages?.[0]?.content || "");
      const isScribe = sys.includes("场记（chronicler）");
      const content = isScribe ? JSON.stringify({ operations: [] }) : JSON.stringify({ blocks: [{ kind: "narration", text: "舞台私有正文不应进日志" }] });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        choices: [{ message: { content } }],
        usage: { prompt_tokens: isScribe ? 50 : 100, completion_tokens: isScribe ? 5 : 20, total_tokens: isScribe ? 55 : 120, prompt_tokens_details: { cached_tokens: isScribe ? 10 : 64 } },
      }));
    });
  });
  const port = await listen(srv);
  const db = openDatabase(":memory:"); const repo = new Repo(db);
  try {
    const { scriptId, branchId } = repo.createScript(demoInput());
    const scene = repo.listScenes(scriptId)[0]!;
    saveModelSettings(repo, {
      version: 2, activeProviderId: "p1",
      providers: [{ id: "p1", label: "p1", protocol: "openai-compatible", baseUrl: `http://127.0.0.1:${port}/v1` }],
      assignments: { stage: { providerId: "p1", model: "m" }, scribe: { providerId: "p1", model: "m" }, summary: { providerId: "p1", model: "m" } },
      contextBudget: 8000, providerApiKeys: { p1: "unit-test-secret-log-key" },
    });
    const runner = new TurnRunner(repo, multiProviderAdapter(getModelSettings(repo)));
    const res = await runner.runTurn({ scriptId, branchId, sceneId: scene.id, speaker: "director", input: "SECRET_USER_INPUT_XYZ 机密玩家输入" });
    assert.equal(res.status, "ok");
    const files = readdirSync(dir).filter(f => f.endsWith(".jsonl"));
    assert.ok(files.length >= 1, "应写出 JSONL 日志");
    const rawLog = readFileSync(join(dir, files[0]!), "utf8");
    const events = rawLog.trim().split(/\r?\n/).map(l => JSON.parse(l));
    const calls = events.filter(e => e.event === "llm_call");
    assert.ok(calls.length >= 2, "主演出与场记各记一条 llm_call");
    const stageCall = calls.find(e => e.task === "stage")!;
    assert.equal(stageCall.ok, true);
    assert.equal(stageCall.providerId, "p1");
    assert.equal(stageCall.model, "m");
    assert.equal(stageCall.promptTokens, 100);
    assert.equal(stageCall.cachedTokens, 64);
    assert.equal(stageCall.cacheHitRatio, 0.64);
    assert.ok(typeof stageCall.durationMs === "number" && stageCall.estPromptTokens > 0);
    const ctx = events.find(e => e.event === "context_build")!;
    assert.equal(ctx.budgetTotal, 8000);
    assert.ok(Array.isArray(ctx.sections) && ctx.sections.find((s: any) => s.key === "rules"));
    const tr = events.find(e => e.event === "turn_result")!;
    assert.equal(tr.status, "ok");
    assert.equal(tr.usage.stage.promptTokens, 100);
    assert.equal(tr.usage.stage.cachedTokens, 64);
    assert.equal(tr.budgetTotal, 8000);
    assert.ok(typeof tr.durationMs === "number");
    // 不记正文、用户输入、模型输出、密钥
    for (const secret of ["SECRET_USER_INPUT_XYZ", "机密玩家输入", "舞台私有正文不应进日志", "unit-test-secret-log-key"]) {
      assert.ok(!rawLog.includes(secret), "日志不得包含敏感 / 正文内容：" + secret);
    }
    // 关闭后不再写文件
    const before = readFileSync(join(dir, files[0]!), "utf8");
    disableFileLogging();
    await runner.runTurn({ scriptId, branchId, sceneId: scene.id, speaker: "director", input: "再一轮" }).catch(() => {});
    assert.equal(readFileSync(join(dir, files[0]!), "utf8"), before, "禁用日志后不再追加");
  } finally {
    disableFileLogging();
    if (oldDir === undefined) delete process.env.LIVING_STAGE_LOG_DIR; else process.env.LIVING_STAGE_LOG_DIR = oldDir;
    await closeServer(srv); db.close(); rmSync(dir, { recursive: true, force: true });
  }
});
