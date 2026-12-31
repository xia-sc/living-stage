// 工坊同 seed 模型对比矩阵（PERF-1 阶段 M）。默认拒绝联网；需显式 --real 或 PERF_REAL=1。
//   npm run perf:workshop-matrix -- --real --stage m1|m2|m3 [--models a,b] [--seeds harbor,tender] [--runs 2] [--out internal-docs/audit/xxx.md]
// 只用内存 SQLite，不写 data/；每次运行独立内存库，串行调用避免网关并发干扰。
import { writeFileSync } from "node:fs";
import { openDatabase, Repo, getModelSettings, openAIAdapter, drawWorkshopDraft } from "../packages/server/src/index.ts";
import type { LLMAdapter, OpenAIConfig, TokenUsage } from "../packages/server/src/llm.ts";
import type { WorkshopSeed } from "../packages/engine/src/workshop.ts";

const ALL_MODELS = [
  "deepseek/deepseek-flash",
  "opencode-go/deepseek-v4.1-flash",
  "commandcode/deepseek/deepseek-v4.1-flash",
  "openkodo/deepseek-v4.1-flash-1214",
  "auto/deepseek-v4.1-flash-1214",
];
const SEEDS: Record<string, WorkshopSeed> = {
  harbor: { idea: "退潮后的海港，一座没人敲的钟楼自己响起三声。", genres: ["海港悬疑"], tones: ["冷峻克制"], length: "one_chapter_one_scene", rating: "teen", language: "zh" },
  tender: { idea: "老城区快要关门的面包店，店主决定把最后一天的面包送给谁。", genres: ["温情日常"], tones: ["温暖治愈"], length: "one_chapter_one_scene", rating: "all", language: "zh" },
  absurd: { idea: "市政厅突然宣布，所有居民必须给自己的影子起一个正式名字。", genres: ["荒诞喜剧"], tones: ["荒诞幽默"], length: "one_chapter_one_scene", rating: "teen", language: "zh" },
};
const STAGE_PRESETS: Record<string, { seeds: string[]; length: "one_chapter_one_scene" | "two_chapter_arc"; runs: number }> = {
  m1: { seeds: ["harbor"], length: "one_chapter_one_scene", runs: 1 },
  m2: { seeds: ["harbor", "tender", "absurd"], length: "one_chapter_one_scene", runs: 2 },
  m3: { seeds: ["harbor", "tender"], length: "two_chapter_arc", runs: 2 },
};

interface CallEvent { stage: "premise" | "scenes" | "truth"; ms: number; ok: boolean; usage?: TokenUsage; error?: string }
interface RunRow {
  stage: string; model: string; seed: string; length: string; run: number;
  status: "ok" | "error"; wallMs: number; premiseMs: number; scenesMs: number; truthMs: number;
  premiseCalls: number; scenesCalls: number; truthCalls: number;
  tokens: number; promptTokens: number; completionTokens: number;
  error: string; title: string; counts: string; hiddenChars: number; warnings: number;
  calls: CallEvent[];
}

function usageText(): string {
  return [
    "幕间 · 工坊模型对比矩阵（PERF-1 阶段 M，内存库，不写 data/）",
    "",
    "用法：npm run perf:workshop-matrix -- --real [选项]",
    "  --real                必须显式提供（或 PERF_REAL=1）才调用真实模型",
    "  --stage m1|m2|m3     m1 冒烟（1 seed / 轻量 / 1 次）；m2 轻量矩阵（3 seeds / 2 次）；m3 两章复核（2 seeds / 弧光 / 2 次）",
    "  --models a,b         覆盖候选模型列表（默认 5 个预置模型）",
    "  --seeds a,b          覆盖 seed（harbor, tender, absurd）",
    "  --runs N             覆盖每个 (模型, seed) 的运行次数",
    "  --out <file.md>      额外写入 Markdown 报告",
    "  -h, --help           显示帮助",
  ].join("\n");
}
function parseArgs(argv: string[]) {
  let real = process.env.PERF_REAL === "1";
  let stage = "m1"; let models: string[] | null = null; let seeds: string[] | null = null; let runs: number | null = null; let out: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const next = (): string => { const v = argv[++i]; if (!v) throw new Error(a + " 需要参数"); return v; };
    if (a === "--real") real = true;
    else if (a === "--stage") stage = next();
    else if (a === "--models") models = next().split(",").map(s => s.trim()).filter(Boolean);
    else if (a === "--seeds") seeds = next().split(",").map(s => s.trim()).filter(Boolean);
    else if (a === "--runs") { const n = Number(next()); if (!Number.isInteger(n) || n < 1 || n > 5) throw new Error("--runs 必须是 1–5 整数"); runs = n; }
    else if (a === "--out") out = next();
    else if (a === "-h" || a === "--help") throw new Error("__HELP__");
    else throw new Error("未知参数：" + a);
  }
  if (!STAGE_PRESETS[stage]) throw new Error("未知 --stage：" + stage + "（可选 m1 / m2 / m3）");
  for (const s of seeds || []) if (!SEEDS[s]) throw new Error("未知 seed：" + s + "（可选 " + Object.keys(SEEDS).join(" / ") + "）");
  return { real, stage, models, seeds, runs, out };
}

function baseConfig(model: string): OpenAIConfig {
  const db = openDatabase(":memory:"); const repo = new Repo(db);
  const s = getModelSettings(repo); db.close();
  return {
    baseUrl: s.baseUrl, apiKey: s.apiKey, stageModel: model, scribeModel: model, summaryModel: model,
    temperature: s.temperature, maxTokens: s.maxTokens, reasoning: s.reasoning,
  };
}

function timedAdapter(cfg: OpenAIConfig, calls: CallEvent[]): LLMAdapter {
  const base = openAIAdapter(cfg);
  const adapter: LLMAdapter = { ...base };
  if (base.performWorkshopPremise) {
    const fn = base.performWorkshopPremise.bind(base);
    adapter.performWorkshopPremise = async (req) => {
      const t = performance.now();
      try { const r = await fn(req); calls.push({ stage: "premise", ms: Math.round(performance.now() - t), ok: true, ...(r.usage ? { usage: r.usage } : {}) }); return r; }
      catch (e) { calls.push({ stage: "premise", ms: Math.round(performance.now() - t), ok: false, error: String((e as Error)?.message || e) }); throw e; }
    };
  }
  if (base.performWorkshopScenes) {
    const fn = base.performWorkshopScenes.bind(base);
    adapter.performWorkshopScenes = async (req) => {
      const t = performance.now();
      try { const r = await fn(req); calls.push({ stage: "scenes", ms: Math.round(performance.now() - t), ok: true, ...(r.usage ? { usage: r.usage } : {}) }); return r; }
      catch (e) { calls.push({ stage: "scenes", ms: Math.round(performance.now() - t), ok: false, error: String((e as Error)?.message || e) }); throw e; }
    };
  }
  if (base.performWorkshopTruth) {
    const fn = base.performWorkshopTruth.bind(base);
    adapter.performWorkshopTruth = async (req) => {
      const t = performance.now();
      try { const r = await fn(req); calls.push({ stage: "truth", ms: Math.round(performance.now() - t), ok: true, ...(r.usage ? { usage: r.usage } : {}) }); return r; }
      catch (e) { calls.push({ stage: "truth", ms: Math.round(performance.now() - t), ok: false, error: String((e as Error)?.message || e) }); throw e; }
    };
  }
  return adapter;
}

function sumStageMs(calls: CallEvent[], stage: CallEvent["stage"], okOnly: boolean): number {
  return calls.filter(c => c.stage === stage && (!okOnly || c.ok)).reduce((n, c) => n + c.ms, 0);
}

async function runOne(stageName: string, model: string, seedId: string, length: "one_chapter_one_scene" | "two_chapter_arc", run: number): Promise<RunRow> {
  const calls: CallEvent[] = [];
  const db = openDatabase(":memory:"); const repo = new Repo(db);
  const seed: WorkshopSeed = { ...SEEDS[seedId]!, length };
  const t0 = performance.now();
  try {
    const cfg = baseConfig(model);
    const llm = timedAdapter(cfg, calls);
    const res = await drawWorkshopDraft(repo, llm, seed, undefined, model);
    const wallMs = Math.round(performance.now() - t0);
    const d = res.draft;
    const hiddenTexts = [
      ...d.hidden.facts.map(x => x.content), ...d.hidden.threads.map(x => x.note), ...d.hidden.secrets.map(x => x.text),
      ...d.hidden.revealPlan.map(x => x.text), d.hidden.ending?.text || "",
    ];
    return {
      stage: stageName, model, seed: seedId, length, run, status: "ok", wallMs,
      premiseMs: sumStageMs(calls, "premise", true), scenesMs: sumStageMs(calls, "scenes", true), truthMs: sumStageMs(calls, "truth", true),
      premiseCalls: calls.filter(c => c.stage === "premise").length, scenesCalls: calls.filter(c => c.stage === "scenes").length, truthCalls: calls.filter(c => c.stage === "truth").length,
      tokens: calls.reduce((n, c) => n + (c.usage?.totalTokens || 0), 0),
      promptTokens: calls.reduce((n, c) => n + (c.usage?.promptTokens || 0), 0),
      completionTokens: calls.reduce((n, c) => n + (c.usage?.completionTokens || 0), 0),
      error: "", title: d.public.title,
      counts: "cast=" + d.public.cast.length + " ch=" + d.public.chapters.length + " sc=" + d.public.chapters.reduce((n, ch) => n + ch.scenes.length, 0)
        + " facts=" + d.hidden.facts.length + " threads=" + d.hidden.threads.length + " secrets=" + d.hidden.secrets.length + " reveal=" + d.hidden.revealPlan.length + (d.hidden.ending ? " ending=" + d.hidden.ending.text.length : ""),
      hiddenChars: hiddenTexts.join("").length, warnings: (res.warnings || []).length, calls: calls.slice(),
    };
  } catch (e) {
    const wallMs = Math.round(performance.now() - t0);
    return {
      stage: stageName, model, seed: seedId, length, run, status: "error", wallMs,
      premiseMs: sumStageMs(calls, "premise", true), scenesMs: sumStageMs(calls, "scenes", true), truthMs: sumStageMs(calls, "truth", true),
      premiseCalls: calls.filter(c => c.stage === "premise").length, scenesCalls: calls.filter(c => c.stage === "scenes").length, truthCalls: calls.filter(c => c.stage === "truth").length,
      tokens: calls.reduce((n, c) => n + (c.usage?.totalTokens || 0), 0),
      promptTokens: calls.reduce((n, c) => n + (c.usage?.promptTokens || 0), 0),
      completionTokens: calls.reduce((n, c) => n + (c.usage?.completionTokens || 0), 0),
      error: String((e as Error)?.message || e).slice(0, 300), title: "", counts: "", hiddenChars: 0, warnings: 0, calls: calls.slice(),
    };
  } finally { db.close(); }
}

function pct(values: number[], p: number): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const idx = Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1));
  return Math.round(s[idx]!);
}
function fmtCalls(calls: CallEvent[]): string {
  return calls.map(c => c.stage + " " + c.ms + "ms" + (c.usage ? "/" + c.usage.totalTokens + "tok" : "") + (c.ok ? "" : " ERR")).join(" · ");
}

function buildMarkdown(args: { stage: string; models: string[]; seeds: string[]; length: string; runs: number; rows: RunRow[]; startedAt: string; endAt: string }): string {
  const { rows } = args;
  const L: string[] = [];
  L.push("# 幕间 · 工坊模型对比矩阵（PERF-1 阶段 M）", "");
  L.push("- 生成时间：" + args.startedAt + " → " + args.endAt);
  L.push("- 阶段：" + args.stage + " · 篇幅：" + args.length + " · seed：" + args.seeds.join(", ") + " · 每单元运行 " + args.runs + " 次");
  L.push("- 模型：" + args.models.join("、"));
  L.push("- 环境：内存 SQLite（不写 data/）· 真实 Magpie 网关 · 单次实测有波动，用 P50 / P90 看趋势", "");
  L.push("## 逐次运行", "");
  L.push("| 模型 | seed | # | 状态 | 墙钟 ms | premise | scenes | truth | 调用 | tokens | 输出 | 备注 |");
  L.push("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const r of rows) {
    const callStr = "p" + r.premiseCalls + "/s" + r.scenesCalls + "/t" + r.truthCalls;
    const detail = r.status === "ok" ? r.counts + " hiddenChars=" + r.hiddenChars + (r.warnings ? " warnings=" + r.warnings : "") : r.error;
    L.push("| " + r.model + " | " + r.seed + " | " + r.run + " | " + r.status + " | " + r.wallMs + " | " + r.premiseMs + " | " + r.scenesMs + " | " + r.truthMs + " | " + callStr + " | " + r.tokens + " | " + detail.replace(/\|/g, "\\|").slice(0, 240) + " | " + fmtCalls(r.calls).replace(/\|/g, "\\|").slice(0, 200) + " |");
  }
  L.push("", "## 汇总（按模型）", "");
  L.push("| 模型 | 成功/总数 | 首轮通过率 | 墙钟 P50 | 墙钟 P90 | premise P50 | scenes P50 | truth P50 | truth P90 | 平均 tokens | 平均隐藏字数 |");
  L.push("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const m of args.models) {
    const all = rows.filter(r => r.model === m);
    if (!all.length) continue;
    const ok = all.filter(r => r.status === "ok");
    const firstPass = ok.filter(r => r.premiseCalls === 1 && r.truthCalls === 1 && (args.length !== "two_chapter_arc" || r.scenesCalls === 1)).length;
    const walls = ok.map(r => r.wallMs);
    L.push("| " + m + " | " + ok.length + "/" + all.length + " | " + (ok.length ? Math.round((firstPass / ok.length) * 100) + "%" : "—")
      + " | " + pct(walls, 0.5) + " | " + pct(walls, 0.9)
      + " | " + pct(ok.map(r => r.premiseMs), 0.5) + " | " + pct(ok.map(r => r.scenesMs), 0.5)
      + " | " + pct(ok.map(r => r.truthMs), 0.5) + " | " + pct(ok.map(r => r.truthMs), 0.9)
      + " | " + (ok.length ? Math.round(ok.reduce((n, r) => n + r.tokens, 0) / ok.length) : 0)
      + " | " + (ok.length ? Math.round(ok.reduce((n, r) => n + r.hiddenChars, 0) / ok.length) : 0) + " |");
  }
  L.push("", "> 首轮通过率 = 各阶段均 1 次调用即成功（由调用次数推断，重试会 >1）。错误模型 / 限流会在逐次运行中记录，不中断整批。");
  return L.join("\n") + "\n";
}

async function main(): Promise<number> {
  const argv = process.argv.slice(2);
  if (argv.includes("-h") || argv.includes("--help")) { console.log(usageText()); return 0; }
  let args: ReturnType<typeof parseArgs>;
  try { args = parseArgs(argv); }
  catch (e) { const msg = e instanceof Error ? e.message : String(e); if (msg === "__HELP__") { console.log(usageText()); return 0; } console.error("参数错误：" + msg + "\n\n" + usageText()); return 1; }
  if (!args.real) { console.error("默认不调用真实模型（会产生费用 / 耗时）。请显式传入 --real 或设置 PERF_REAL=1。\n\n" + usageText()); return 1; }
  const preset = STAGE_PRESETS[args.stage]!;
  const models = args.models || ALL_MODELS;
  const seeds = args.seeds || preset.seeds;
  const runs = args.runs || preset.runs;
  const length = preset.length;
  const probe = baseConfig(models[0]!);
  if (!probe.baseUrl) { console.error("缺少模型网关配置（BASE_URL / 设置）；无法运行。"); return 1; }
  const startedAt = new Date().toISOString();
  const rows: RunRow[] = [];
  for (const model of models) {
    for (const seed of seeds) {
      for (let run = 1; run <= runs; run++) {
        console.log("[matrix] " + args.stage + " · " + model + " · " + seed + " · run " + run + "/" + runs + " …");
        const row = await runOne(args.stage, model, seed, length, run);
        rows.push(row);
        console.log("[matrix] -> " + row.status + " " + row.wallMs + "ms (premise " + row.premiseMs + " / scenes " + row.scenesMs + " / truth " + row.truthMs + ") calls p" + row.premiseCalls + "/s" + row.scenesCalls + "/t" + row.truthCalls + (row.error ? " ERR:" + row.error.slice(0, 120) : ""));
      }
    }
  }
  const md = buildMarkdown({ stage: args.stage, models, seeds, length, runs, rows, startedAt, endAt: new Date().toISOString() });
  console.log("\n" + md);
  if (args.out) { writeFileSync(args.out, md, "utf8"); console.log("已写入 " + args.out); }
  return rows.some(r => r.status === "ok") ? 0 : 1;
}

main().then(code => { process.exitCode = code; }).catch(e => { console.error("失败：" + (e instanceof Error ? e.message : String(e))); process.exitCode = 1; });
