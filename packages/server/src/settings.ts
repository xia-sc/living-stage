// 模型设置：.env.local / 环境变量 / 数据库 settings('model') 三层；密钥不回显、不进日志。
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { LLMAdapter } from "./llm.ts";
import { openAIAdapter, scriptedWorkshopPremiseData, scriptedWorkshopHiddenData, scriptedWorkshopChaptersData } from "./llm.ts";
import type { Repo } from "./repo.ts";

export interface ModelSettings { baseUrl: string; apiKey: string; stageModel: string; scribeModel: string; summaryModel: string; temperature: number; maxTokens: number; reasoning: string }
export interface PublicModelSettings { baseUrl: string; stageModel: string; scribeModel: string; summaryModel: string; temperature: number; maxTokens: number; reasoning: string; hasApiKey: boolean }

const DEFAULTS: ModelSettings = {
  baseUrl: "http://127.0.0.1:3425/v1", apiKey: "",
  stageModel: "deepseek/deepseek-flash", scribeModel: "deepseek/deepseek-flash", summaryModel: "deepseek/deepseek-flash", temperature: 0.8,
  maxTokens: 0, reasoning: "",
};

/** API key 仅保存在进程内（per-Repo 内存覆盖），绝不写入 SQLite；持久请用 .env.local / 环境变量。 */
const memoryApiKeys = new WeakMap<object, string>();

function parseEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    let v = m[2]!;
    if ((v.startsWith("\"") && v.endsWith("\"")) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[m[1]!] = v;
  }
  return out;
}

export function readDotEnvLocal(): Record<string, string> {
  const candidates = [".env.local", fileURLToPath(new URL("../../../.env.local", import.meta.url))];
  for (const c of candidates) {
    try { return parseEnv(readFileSync(c, "utf8")); } catch { /* 下一个 */ }
  }
  return {};
}

function envValue(env: Record<string, string>, key: string): string | undefined {
  return process.env[key] ?? env[key];
}

export function getModelSettings(repo: Repo): ModelSettings {
  const env = readDotEnvLocal();
  const stored = (repo.getSetting("model") || {}) as Partial<ModelSettings>;
  const memKey = memoryApiKeys.get(repo);
  const envKey = envValue(env, "MAGPIE_API_KEY");
  const apiKey = typeof memKey === "string" && memKey.trim() ? memKey : (typeof envKey === "string" && envKey.trim() ? envKey : DEFAULTS.apiKey);
  const pick = (field: keyof ModelSettings, envKey: string, fallback: string): string => {
    const s = stored[field]; if (typeof s === "string" && s.trim()) return s;
    const e = envValue(env, envKey); if (typeof e === "string" && e.trim()) return e;
    return fallback;
  };
  const tempStored = Number(stored.temperature);
  const envTemp = Number(envValue(env, "LIVING_STAGE_TEMPERATURE"));
  const maxRaw = stored.maxTokens !== undefined ? stored.maxTokens : envValue(env, "LIVING_STAGE_MAX_TOKENS");
  const maxNum = Number(maxRaw);
  const maxTokens = Number.isFinite(maxNum) && maxNum > 0 ? Math.floor(maxNum) : 0;
  const rStored = typeof stored.reasoning === "string" ? stored.reasoning.trim().toLowerCase() : "";
  const rEnv = String(envValue(env, "LIVING_STAGE_REASONING") || "").trim().toLowerCase();
  const reasoning = rStored ? rStored : rEnv;
  return {
    baseUrl: pick("baseUrl", "MAGPIE_BASE_URL", DEFAULTS.baseUrl).replace(/\/$/, ""),
    apiKey,
    stageModel: pick("stageModel", "LIVING_STAGE_STAGE_MODEL", DEFAULTS.stageModel),
    scribeModel: pick("scribeModel", "LIVING_STAGE_SCRIBE_MODEL", DEFAULTS.scribeModel),
    summaryModel: pick("summaryModel", "LIVING_STAGE_SUMMARY_MODEL", DEFAULTS.summaryModel),
    temperature: Number.isFinite(tempStored) && stored.temperature !== undefined ? tempStored : Number.isFinite(envTemp) ? envTemp : DEFAULTS.temperature,
    maxTokens,
    reasoning: ["low", "medium", "high"].includes(reasoning) ? reasoning : "",
  };
}

export function publicSettings(s: ModelSettings): PublicModelSettings {
  return { baseUrl: s.baseUrl, stageModel: s.stageModel, scribeModel: s.scribeModel, summaryModel: s.summaryModel, temperature: s.temperature, maxTokens: s.maxTokens, reasoning: s.reasoning, hasApiKey: !!s.apiKey };
}

export function saveModelSettings(repo: Repo, patch: Record<string, unknown>): ModelSettings {
  const cur = getModelSettings(repo);
  const next: ModelSettings = { ...cur };
  if (typeof patch.baseUrl === "string" && patch.baseUrl.trim()) next.baseUrl = patch.baseUrl.trim().replace(/\/$/, "");
  if (typeof patch.apiKey === "string" && patch.apiKey.trim()) next.apiKey = patch.apiKey.trim();
  for (const k of ["stageModel", "scribeModel", "summaryModel"] as const) {
    if (typeof patch[k] === "string" && (patch[k] as string).trim()) next[k] = (patch[k] as string).trim();
  }
  if (typeof patch.temperature === "number" && Number.isFinite(patch.temperature)) next.temperature = Math.max(0, Math.min(2, patch.temperature));
  if (patch.maxTokens !== undefined) {
    const n = Number(patch.maxTokens);
    if (Number.isFinite(n)) next.maxTokens = n <= 0 ? 0 : Math.floor(Math.min(n, 200000));
  }
  if (typeof patch.reasoning === "string") {
    const r = patch.reasoning.trim().toLowerCase();
    next.reasoning = ["low", "medium", "high"].includes(r) ? r : "";
  }
  // API key 仅更新当前进程内 per-Repo 覆盖（空 = 保留已有内存覆盖 / 环境变量）；SQLite 只存非密钥字段。
  const newKey = typeof patch.apiKey === "string" ? patch.apiKey.trim() : "";
  if (newKey) { memoryApiKeys.set(repo, newKey); next.apiKey = newKey; }
  const toStore: Partial<ModelSettings> = { baseUrl: next.baseUrl, stageModel: next.stageModel, scribeModel: next.scribeModel, summaryModel: next.summaryModel, temperature: next.temperature, maxTokens: next.maxTokens, reasoning: next.reasoning };
  repo.setSetting("model", toStore);
  return next;
}

export function makeLlm(repo: Repo): LLMAdapter {
  if (process.env.LIVING_STAGE_LLM === "scripted") return runtimeScriptedAdapter();
  const s = getModelSettings(repo);
  return openAIAdapter({ baseUrl: s.baseUrl, apiKey: s.apiKey, stageModel: s.stageModel, scribeModel: s.scribeModel, summaryModel: s.summaryModel, temperature: s.temperature, maxTokens: s.maxTokens, reasoning: s.reasoning });
}

/** 无网络演示 / 测试用的运行时脚本化适配器：只产出旁白 + 主角一句对白，场记不改变状态。 */
export function runtimeScriptedAdapter(): LLMAdapter {
  return {
    name: "scripted-runtime",
    async performStage(req) {
      const blocks: import("./llm.ts").StageResponse["blocks"] = [
        { kind: "narration", text: "（脚本化演示）雾在码头边缓慢流动，远处灯塔的光停了三秒才继续旋转。" },
      ];
      const speaker = req.cast.find(id => id !== req.playerId && req.characterNames[id]);
      if (speaker) blocks.push({ kind: "dialogue", characterId: speaker, text: "……那边的光，不对劲。" });
      return { blocks };
    },
    async performScribe() { return { operations: [] }; },
    async performSummary(req) {
      const text = String(req.inputText || "").replace(/\s+/g, " ").trim().slice(0, 80);
      return { text: (req.kind === "memory" ? "前情摘要：" : req.kind === "chapter" ? "本章摘要：" : "本场摘要：") + text };
    },
    async performSuggestions() {
      return { options: [{ text: "（脚本化演示）观察灯塔方向的动静", cost: "可能错过身后" }, { text: "（脚本化演示）追问身边的人", cost: "可能暴露意图" }] };
    },
    async performWrapHint() { return { ready: false, reason: "（脚本化演示）本场仍可继续探索，暂不建议收尾", evidence: "" }; },
    async performReview() { return { consistency: { score: 90, issues: [] }, knowledge: { score: 90, issues: [] }, style: { score: 85, issues: [] }, verdict: "pass", summary: "（脚本化评审）10 轮正文未发现确定性异常；人工复核仍建议抽样阅读。" }; },
    async performWorkshopPremise() { return { data: scriptedWorkshopPremiseData() }; },
    async performWorkshopTruth(req) { return { data: scriptedWorkshopHiddenData(req.seed.length === "two_chapter_arc") }; },
    async performWorkshopScenes() { return { data: scriptedWorkshopChaptersData() }; },
    async performDraft(req) {
      if (req.kind === "chapter") return { draft: { title: "（脚本化）下一章", goal: "继续追查", synopsis: "脚本化适配器生成的章草案，可编辑后确认。" } };
      const chapterId = req.baseChapterId && req.chapters.some(c => c.id === req.baseChapterId) ? req.baseChapterId : (req.chapters[req.chapters.length - 1]?.id || "");
      const cast = req.characters.filter(c => c.lifecycle !== "archived").slice(0, 1).map(c => c.id);
      return { draft: { title: "（脚本化）下一场", chapterId, locationId: req.locations[0]?.id || "", time: "夜", mood: "平静", goal: "继续调查", entryCondition: "", exitCondition: "", cast, ensemble: [] } };
    },
  };
}

export interface ConnectionTestResult { ok: boolean; latencyMs: number; models: string[]; message: string }

/** 测试网关连接：请求 OpenAI 兼容 /models（不泄漏密钥；超时 8s）。 */
export async function testModelConnection(repo: Repo): Promise<ConnectionTestResult> {
  const s = getModelSettings(repo);
  const started = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(s.baseUrl + "/models", { signal: ctrl.signal, headers: s.apiKey ? { Authorization: "Bearer " + s.apiKey } : {} });
    const latencyMs = Date.now() - started;
    if (!res.ok) return { ok: false, latencyMs, models: [], message: "HTTP " + res.status };
    const data = (await res.json()) as { data?: { id?: string }[] };
    const models = (data.data || []).map(m => String(m.id || "")).filter(Boolean);
    return { ok: true, latencyMs, models, message: "已连接 · " + models.length + " 个模型" };
  } catch (e) {
    return { ok: false, latencyMs: Date.now() - started, models: [], message: String((e as Error).message || e) };
  } finally { clearTimeout(timer); }
}
