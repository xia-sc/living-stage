// 真实模型性能基准（默认不联网；需显式 --real 或 PERF_REAL=1）：
//   npm run perf:bench -- --real [--model deepseek/deepseek-flash] [--scenarios turn,strict,suggestions,summary,wrap-hint,end-scene,end-scene-mid,workshop,workshop-arc] [--out internal-docs/audit/perf-YYYYMMDD.md]
// 使用内存 SQLite，不修改 data/；输出 Markdown 表便于对比优化前后。
import { writeFileSync } from "node:fs";
import type { Server } from "node:http";
import { openDatabase, Repo, demoInput, getModelSettings, openAIAdapter, TurnRunner, setStrictMode, createApp, drawWorkshopDraft } from "../packages/server/src/index.ts";
import type { LLMAdapter, TokenUsage, OpenAIConfig } from "../packages/server/src/llm.ts";

interface CallEvent { name: string; ms: number; usage?: TokenUsage; error?: string }
interface ResultRow { scenario: string; status: string; wallMs: number; detail: string; calls: CallEvent[] }

const ALL_SCENARIOS = ["turn", "strict", "suggestions", "summary", "wrap-hint", "end-scene", "end-scene-mid", "workshop", "workshop-arc"] as const;
type Scenario = typeof ALL_SCENARIOS[number];

function usage(): string {
  return [
    "幕间真实模型性能基准（内存库，不写 data/）",
    "",
    "用法：npm run perf:bench -- --real [选项]",
    "  --real                 必须显式提供（或环境变量 PERF_REAL=1）才会调用真实模型",
    "  --model <id>           覆盖主演出 / 场记 / 摘要模型（默认使用当前设置 / .env.local）",
    "  --scenarios <列表>     turn,strict,suggestions,summary,wrap-hint,end-scene,end-scene-mid,workshop,workshop-arc 的子集",
    "  --out <file.md>        额外把结果写入 Markdown 文件（不覆盖已有文件）",
    "  -h, --help             显示帮助",
  ].join("\n");
}

function parseArgs(argv: string[]): { real: boolean; model?: string; scenarios: Scenario[]; out?: string } {
  let real = process.env.PERF_REAL === "1";
  let model: string | undefined;
  let scenarios: Scenario[] = ["turn", "strict", "suggestions", "summary", "wrap-hint", "end-scene", "workshop"];
  let out: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const next = (): string => { const v = argv[++i]; if (!v) throw new Error(a + " 需要参数"); return v; };
    if (a === "--real") real = true;
    else if (a === "--model") model = next();
    else if (a === "--scenarios") {
      const list = next().split(",").map(s => s.trim()).filter(Boolean) as string[];
      for (const s of list) if (!(ALL_SCENARIOS as readonly string[]).includes(s)) throw new Error("未知场景：" + s + "（可选：" + ALL_SCENARIOS.join(", ") + "）");
      scenarios = list as Scenario[];
    } else if (a === "--out") out = next();
    else if (a === "-h" || a === "--help") throw new Error("__HELP__");
    else throw new Error("未知参数：" + a);
  }
  return { real, model, scenarios, out };
}

function makeRepo(): { db: ReturnType<typeof openDatabase>; repo: Repo; scriptId: string; branchId: string } {
  const db = openDatabase(":memory:"); const repo = new Repo(db);
  const { scriptId, branchId } = repo.createScript(demoInput());
  repo.updateScriptMeta(scriptId, { mode: "immersive", playerCharacterId: "rai" });
  return { db, repo, scriptId, branchId };
}

function timedAdapter(cfg: OpenAIConfig, events: CallEvent[]): LLMAdapter {
  const base = openAIAdapter(cfg);
  const push = (name: string, ms: number, usage?: TokenUsage, error?: string) => { events.push({ name, ms: Math.round(ms), ...(usage ? { usage } : {}), ...(error ? { error } : {}) }); };
  const adapter: LLMAdapter = {
    ...base,
    async performStage(req, onToken) {
      const name = req.strictCharacterId ? "stage:strict:" + req.strictCharacterId : "stage:main";
      const t = performance.now(); let err = "";
      try { const r = await base.performStage(req, onToken); push(name, performance.now() - t, r.usage); return r; }
      catch (e) { err = String((e as Error)?.message || e); push(name, performance.now() - t, undefined, err); throw e; }
    },
    async performScribe(req) {
      const t = performance.now(); let err = "";
      try { const r = await base.performScribe(req); push("scribe", performance.now() - t, r.usage); return r; }
      catch (e) { err = String((e as Error)?.message || e); push("scribe", performance.now() - t, undefined, err); throw e; }
    },
  };
  if (base.performSummary) {
    const fn = base.performSummary.bind(base);
    adapter.performSummary = async (req) => { const t = performance.now(); try { const r = await fn(req); push("summary:" + req.kind, performance.now() - t, r.usage); return r; } catch (e) { push("summary:" + req.kind, performance.now() - t, undefined, String((e as Error)?.message || e)); throw e; } };
  }
  if (base.performSuggestions) {
    const fn = base.performSuggestions.bind(base);
    adapter.performSuggestions = async (req) => { const t = performance.now(); try { const r = await fn(req); push("suggestions", performance.now() - t, r.usage); return r; } catch (e) { push("suggestions", performance.now() - t, undefined, String((e as Error)?.message || e)); throw e; } };
  }
  if (base.performWrapHint) {
    const fn = base.performWrapHint.bind(base);
    adapter.performWrapHint = async (req) => { const t = performance.now(); try { const r = await fn(req); push("wrap-hint", performance.now() - t, r.usage); return r; } catch (e) { push("wrap-hint", performance.now() - t, undefined, String((e as Error)?.message || e)); throw e; } };
  }
  if (base.performWorkshopPremise) {
    const fn = base.performWorkshopPremise.bind(base);
    adapter.performWorkshopPremise = async (req) => { const t = performance.now(); try { const r = await fn(req); push("workshop:premise", performance.now() - t, r.usage); return r; } catch (e) { push("workshop:premise", performance.now() - t, undefined, String((e as Error)?.message || e)); throw e; } };
  }
  if (base.performWorkshopTruth) {
    const fn = base.performWorkshopTruth.bind(base);
    adapter.performWorkshopTruth = async (req) => { const t = performance.now(); try { const r = await fn(req); push("workshop:truth", performance.now() - t, r.usage); return r; } catch (e) { push("workshop:truth", performance.now() - t, undefined, String((e as Error)?.message || e)); throw e; } };
  }
  if (base.performWorkshopScenes) {
    const fn = base.performWorkshopScenes.bind(base);
    adapter.performWorkshopScenes = async (req) => { const t = performance.now(); try { const r = await fn(req); push("workshop:scenes", performance.now() - t, r.usage); return r; } catch (e) { push("workshop:scenes", performance.now() - t, undefined, String((e as Error)?.message || e)); throw e; } };
  }
  return adapter;
}

function cfgFor(model: string | undefined): OpenAIConfig {
  const db = openDatabase(":memory:"); const repo = new Repo(db);
  const s = getModelSettings(repo); db.close();
  return {
    baseUrl: s.baseUrl, apiKey: s.apiKey, stageModel: model || s.stageModel, scribeModel: model || s.scribeModel,
    summaryModel: model || s.summaryModel, temperature: s.temperature, maxTokens: s.maxTokens, reasoning: s.reasoning,
  };
}

async function startHttp(repo: Repo, llm: LLMAdapter): Promise<{ server: Server; base: string }> {
  const server = createApp(repo, { makeLlm: () => llm });
  await new Promise<void>(r => (server as unknown as { listen: (port: number, host: string, cb: () => void) => void }).listen(0, "127.0.0.1", r));
  const addr = server.address() as { port: number } | null;
  return { server, base: "http://127.0.0.1:" + (addr?.port || 0) };
}
async function stopHttp(server: Server): Promise<void> {
  (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.();
  await new Promise<void>(r => server.close(() => r()));
}

async function httpJson(base: string, method: string, path: string, body?: unknown): Promise<{ status: number; json: any; ms: number }> {
  const t = performance.now();
  const res = await fetch(base + path, { method, headers: body !== undefined ? { "Content-Type": "application/json" } : {}, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* text */ }
  return { status: res.status, json, ms: Math.round(performance.now() - t) };
}

function summarizeCalls(calls: CallEvent[]): string {
  return calls.map(c => c.name + " " + c.ms + "ms" + (c.usage ? " (" + c.usage.totalTokens + "tok)" : "") + (c.error ? " ERR:" + c.error.slice(0, 60) : "")).join(" · ");
}

async function runScenario(scenario: Scenario, cfg: OpenAIConfig): Promise<ResultRow> {
  const events: CallEvent[] = [];
  const llm = timedAdapter(cfg, events);
  if (scenario === "turn") {
    const { db, repo, scriptId, branchId } = makeRepo();
    try {
      const t0 = performance.now();
      const res = await new TurnRunner(repo, llm).runTurn({ scriptId, branchId, sceneId: "s1", speaker: "director", input: "推进时间：让旧码头的雾更浓、更冷，描写灯塔光束停转的异常节奏。", playerView: true });
      const wall = Math.round(performance.now() - t0);
      const man = res.turn.manifest as { usage?: Record<string, TokenUsage>; timings?: Record<string, number> };
      return { scenario, status: res.status, wallMs: wall, detail: "usage=" + JSON.stringify(man.usage) + " timings=" + JSON.stringify(man.timings), calls: events.slice() };
    } finally { db.close(); }
  }
  if (scenario === "strict") {
    const { db, repo, scriptId, branchId } = makeRepo();
    try {
      setStrictMode(repo, true);
      const t0 = performance.now();
      const res = await new TurnRunner(repo, llm).runTurn({ scriptId, branchId, sceneId: "s1", speaker: "director", input: "让米拉和塞拉斯各自回应雷伊刚才对钥匙的疑问，不要替雷伊说话。", playerView: true });
      const wall = Math.round(performance.now() - t0);
      const man = res.turn.manifest as { usage?: Record<string, TokenUsage>; timings?: Record<string, number>; strictCharacters?: unknown[] };
      return { scenario, status: res.status, wallMs: wall, detail: "usage=" + JSON.stringify(man.usage) + " timings=" + JSON.stringify(man.timings) + " strict=" + JSON.stringify(man.strictCharacters), calls: events.slice() };
    } finally { db.close(); }
  }
  if (scenario === "workshop" || scenario === "workshop-arc") {
    const db = openDatabase(":memory:"); const repo = new Repo(db);
    try {
      const seed = { idea: "退潮后的海港，一座没人敲的钟楼自己响起三声。", genres: ["海港悬疑"], tones: ["冷峻克制"], length: scenario === "workshop-arc" ? "two_chapter_arc" as const : "one_chapter_one_scene" as const, rating: "teen" as const, language: "zh" as const };
      const phases: { phase: string; ms: number }[] = [];
      const t0 = performance.now();
      try {
        const res = await drawWorkshopDraft(repo, llm, seed, (phase) => { phases.push({ phase, ms: Math.round(performance.now() - t0) }); });
        const wall = Math.round(performance.now() - t0);
        return { scenario, status: "ok", wallMs: wall, detail: "title=" + res.draft.public.title + " chapters=" + res.draft.public.chapters.length + " scenes=" + res.draft.public.chapters.reduce((n, c) => n + c.scenes.length, 0) + " phases=" + JSON.stringify(phases), calls: events.slice() };
      } catch (e) {
        return { scenario, status: "error", wallMs: Math.round(performance.now() - t0), detail: String((e as Error)?.message || e), calls: events.slice() };
      }
    } finally { db.close(); }
  }
  // suggestions / summary / wrap-hint: fresh repo + one setup turn first; measured only on the endpoint call
  const { db, repo, scriptId, branchId } = makeRepo();
  let server: Server | null = null; let base = "";
  try {
    const setup = await new TurnRunner(repo, llm).runTurn({ scriptId, branchId, sceneId: "s1", speaker: "director", input: "推进时间：让旧码头的雾更浓、更冷，描写灯塔光束停转的异常节奏。", playerView: true });
    if (setup.status !== "ok") return { scenario, status: "setup-" + setup.status, wallMs: 0, detail: JSON.stringify(setup.errors || []), calls: events.slice() };
    if (scenario === "end-scene-mid") {
      const ch = repo.listChapters(scriptId)[0]!;
      repo.addScene(scriptId, { chapterId: ch.id, title: "下一场（未结束）", locationId: "dock", cast: ["rai", "mira"] });
    }
    ({ server, base } = await startHttp(repo, llm));
    events.length = 0;
    if (scenario === "suggestions") {
      const r = await httpJson(base, "POST", "/api/scripts/" + scriptId + "/suggestions", { sceneId: "s1" });
      return { scenario, status: String(r.status), wallMs: r.ms, detail: "options=" + (r.json?.options?.length ?? r.json?.error ?? "?"), calls: events.slice() };
    }
    if (scenario === "summary") {
      const r = await httpJson(base, "POST", "/api/scripts/" + scriptId + "/scenes/s1/summary", {});
      return { scenario, status: String(r.status), wallMs: r.ms, detail: "chars=" + String(r.json?.summary || r.json?.error || "").length, calls: events.slice() };
    }
    if (scenario === "end-scene" || scenario === "end-scene-mid") {
      const r = await httpJson(base, "POST", "/api/scripts/" + scriptId + "/scenes/s1/end", { decisions: [] });
      return { scenario, status: String(r.status), wallMs: r.ms, detail: "state=" + String(r.json?.scene?.state ?? r.json?.error ?? "?") + " summaryChars=" + String(r.json?.summary || "").length + " chapterSummaryChars=" + String(r.json?.chapterSummary || "").length + " summaryErrors=" + JSON.stringify(r.json?.summaryErrors || []), calls: events.slice() };
    }
    const r = await httpJson(base, "POST", "/api/scripts/" + scriptId + "/scenes/s1/wrap-hint", {});
    return { scenario, status: String(r.status), wallMs: r.ms, detail: "ready=" + String(r.json?.result?.hint?.ready ?? r.json?.error ?? "?"), calls: events.slice() };
  } finally {
    if (server) await stopHttp(server);
    db.close();
  }
}

async function main(): Promise<number> {
  const argv = process.argv.slice(2);
  if (argv.includes("-h") || argv.includes("--help")) { console.log(usage()); return 0; }
  let args: ReturnType<typeof parseArgs>;
  try { args = parseArgs(argv); }
  catch (e) { const msg = e instanceof Error ? e.message : String(e); if (msg === "__HELP__") { console.log(usage()); return 0; } console.error("参数错误：" + msg + "\n\n" + usage()); return 1; }
  if (!args.real) {
    console.error("默认不调用真实模型（会产生费用 / 耗时）。请显式传入 --real 或设置 PERF_REAL=1。\n\n" + usage());
    return 1;
  }
  const cfg = cfgFor(args.model);
  const rows: ResultRow[] = [];
  for (const scenario of args.scenarios) {
    console.log("[perf] 运行场景 " + scenario + "…");
    rows.push(await runScenario(scenario, cfg));
  }
  const lines: string[] = [];
  lines.push("# 幕间性能基准（真实模型）", "");
  lines.push("- 日期：" + new Date().toISOString());
  lines.push("- 模型：" + (args.model || cfg.stageModel) + "（主演出 / 场记 / 摘要）· 内存库 · 未写入 data/");
  lines.push("- 命令：`npm run perf:bench -- --real" + (args.model ? " --model " + args.model : "") + " --scenarios " + args.scenarios.join(",") + "`", "");
  lines.push("| 场景 | 状态 | 墙钟 ms | 调用（耗时 / tokens） | 备注 |", "| --- | --- | --- | --- | --- |");
  for (const r of rows) lines.push("| " + r.scenario + " | " + r.status + " | " + r.wallMs + " | " + summarizeCalls(r.calls).replace(/\|/g, "\\|") + " | " + r.detail.replace(/\|/g, "\\|").slice(0, 500) + " |");
  const md = lines.join("\n") + "\n";
  console.log("\n" + md);
  if (args.out) { writeFileSync(args.out, md, "utf8"); console.log("已写入 " + args.out); }
  return rows.some(r => r.status !== "ok" && !/^[234]\d\d$/.test(r.status)) ? 1 : 0;
}

main().then(code => { process.exitCode = code; }).catch(e => { console.error("失败：" + (e instanceof Error ? e.message : String(e))); process.exitCode = 1; });
