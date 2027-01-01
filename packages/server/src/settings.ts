// 模型设置：多供应商配置（v2）+ .env.local / 环境变量 / settings('model')；密钥只读环境变量或进程内覆盖，不入库、不回显。
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { LLMAdapter } from "./llm.ts";
import { scriptedWorkshopPremiseData, scriptedWorkshopHiddenData, scriptedWorkshopChaptersData } from "./llm.ts";
import type { Repo } from "./repo.ts";
import { multiProviderAdapter } from "./providers/multi.ts";
import { createProviderDriver } from "./providers/registry.ts";
import type { ModelAssignment, ModelAssignments, ProviderProtocol, ProviderSettings, ResolvedModelConfig, ResolvedProviderSettings } from "./providers/types.ts";
import { DEFAULT_BUDGET, MAX_CONTEXT_BUDGET, MIN_CONTEXT_BUDGET, budgetForTotal, type Budget } from "../../engine/src/context.ts";

export const DEFAULT_PROVIDER_ID = "openai-compatible";
const PROVIDER_PROTOCOLS: ProviderProtocol[] = ["openai-compatible", "openai-responses", "anthropic", "gemini"];
const PROVIDER_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;

export interface ModelSettings extends ResolvedModelConfig {
  baseUrl: string; apiKey: string; stageModel: string; scribeModel: string; summaryModel: string;
  contextBudget: number;
}
export interface PublicProviderSettings {
  id: string; label: string; protocol: ProviderProtocol; baseUrl: string; defaultModels?: string[]; jsonMode?: boolean; reasoningMode?: "auto" | "off"; hasApiKey: boolean;
}
export interface PublicModelSettings {
  baseUrl: string; stageModel: string; scribeModel: string; summaryModel: string;
  temperature: number; maxTokens: number; reasoning: string; hasApiKey: boolean;
  activeProviderId: string; providers: PublicProviderSettings[]; assignments: ModelAssignments;
  contextBudget: number;
  /** 按 contextBudget 缩放后的显示用分项预算（与 TurnRunner 实际使用的一致） */
  contextBudgetPlan: Budget;
}
export class ModelSettingsError extends Error {
  constructor(message: string) { super(message); this.name = "ModelSettingsError"; }
}

const LEGACY_DEFAULTS = {
  baseUrl: "http://127.0.0.1:3425/v1",
  stageModel: "deepseek/deepseek-flash", scribeModel: "deepseek/deepseek-flash", summaryModel: "deepseek/deepseek-flash",
  temperature: 0.8, maxTokens: 0, reasoning: "",
};

/** API key 仅保存在进程内（per-Repo × provider），绝不写入 SQLite；持久请用 .env.local / 环境变量。 */
const memoryApiKeys = new WeakMap<object, Map<string, string>>();

function parseEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    let v = m[2]!;
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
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
function providerEnvKey(providerId: string, suffix: "BASE_URL" | "API_KEY"): string {
  if (providerId === DEFAULT_PROVIDER_ID) return suffix;
  if (providerId === "anthropic") return "ANTHROPIC_" + suffix;
  if (providerId === "gemini") return "GEMINI_" + suffix;
  if (providerId === "openai-responses") return "OPENAI_RESPONSES_" + suffix;
  return "LIVING_STAGE_PROVIDER_" + providerId.toUpperCase().replace(/[^A-Z0-9]+/g, "_") + "_" + suffix;
}
function defaultBaseUrlForProtocol(protocol: ProviderProtocol): string {
  if (protocol === "anthropic") return "https://api.anthropic.com";
  if (protocol === "gemini") return "https://generativelanguage.googleapis.com";
  if (protocol === "openai-responses") return "https://api.openai.com/v1";
  return LEGACY_DEFAULTS.baseUrl;
}
function normalizeBaseUrl(raw: unknown, field = "baseUrl"): string {
  if (typeof raw !== "string" || !raw.trim()) throw new ModelSettingsError(field + " 不能为空");
  const v = raw.trim().replace(/\/+$/, "");
  if (v.length > 500) throw new ModelSettingsError(field + " 过长（≤500 字符）");
  let u: URL;
  try { u = new URL(v); } catch { throw new ModelSettingsError(field + " 不是合法 URL"); }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new ModelSettingsError(field + " 只支持 http / https");
  if (u.username || u.password) throw new ModelSettingsError(field + " 不能包含用户名或密码");
  return v;
}
function normalizeModelName(raw: unknown, field = "model"): string {
  if (typeof raw !== "string" || !raw.trim()) throw new ModelSettingsError(field + " 不能为空");
  const v = raw.trim();
  if (v.length > 200) throw new ModelSettingsError(field + " 过长（≤200 字符）");
  return v;
}
function normalizeDefaultModels(raw: unknown): string[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw)) throw new ModelSettingsError("defaultModels 必须是字符串数组");
  const out: string[] = [];
  for (const x of raw.slice(0, 50)) {
    if (typeof x !== "string") continue;
    const v = x.trim(); if (!v || v.length > 200 || out.includes(v)) continue;
    out.push(v);
  }
  return out.length ? out : undefined;
}
function normalizeProviders(raw: unknown): ProviderSettings[] {
  if (!Array.isArray(raw) || !raw.length) throw new ModelSettingsError("providers 至少需要 1 个供应商");
  if (raw.length > 20) throw new ModelSettingsError("providers 最多 20 个");
  const out: ProviderSettings[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new ModelSettingsError("provider 配置必须是对象");
    const o = item as Record<string, unknown>;
    const id = typeof o.id === "string" ? o.id.trim() : "";
    if (!PROVIDER_ID_RE.test(id)) throw new ModelSettingsError("provider id 不合法（1–40 位字母 / 数字 / . _ -）");
    if (seen.has(id)) throw new ModelSettingsError("provider id 重复：" + id);
    seen.add(id);
    const protocol = o.protocol === undefined ? "openai-compatible" : o.protocol;
    if (typeof protocol !== "string" || !PROVIDER_PROTOCOLS.includes(protocol as ProviderProtocol)) throw new ModelSettingsError("暂不支持的供应商协议：" + String(protocol));
    const labelRaw = typeof o.label === "string" ? o.label.trim() : "";
    const defaultModels = normalizeDefaultModels(o.defaultModels);
    out.push({
      id, label: (labelRaw || id).slice(0, 60), protocol: protocol as ProviderProtocol,
      baseUrl: normalizeBaseUrl(o.baseUrl, "provider " + id + " baseUrl"),
      ...(defaultModels ? { defaultModels } : {}),
      ...(o.jsonMode === true ? { jsonMode: true } : {}),
      ...(o.reasoningMode === "off" ? { reasoningMode: "off" as const } : {}),
    });
  }
  return out;
}
function normalizeAssignment(raw: unknown, providers: ProviderSettings[], field: string): ModelAssignment {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new ModelSettingsError("assignments." + field + " 必须是对象");
  const o = raw as Record<string, unknown>;
  const providerId = typeof o.providerId === "string" ? o.providerId.trim() : "";
  if (!providers.some(p => p.id === providerId)) throw new ModelSettingsError("assignments." + field + " 引用了不存在的供应商：" + (providerId || "（空）"));
  return { providerId, model: normalizeModelName(o.model, "assignments." + field + " model") };
}
function normalizeAssignments(raw: unknown, providers: ProviderSettings[], fallback?: ModelAssignments): ModelAssignments {
  const o = (raw && typeof raw === "object" && !Array.isArray(raw)) ? raw as Record<string, unknown> : {};
  const pick = (field: "stage" | "scribe" | "summary"): ModelAssignment => {
    if (o[field] !== undefined) return normalizeAssignment(o[field], providers, field);
    if (fallback && fallback[field]) return normalizeAssignment(fallback[field], providers, field);
    throw new ModelSettingsError("缺少 assignments." + field);
  };
  const out: ModelAssignments = { stage: pick("stage"), scribe: pick("scribe"), summary: pick("summary") };
  if (o.assist !== undefined && o.assist !== null && o.assist !== "") out.assist = normalizeAssignment(o.assist, providers, "assist");
  else if (fallback?.assist) out.assist = normalizeAssignment(fallback.assist, providers, "assist");
  else out.assist = { ...out.summary };
  if (o.workshop !== undefined && o.workshop !== null && o.workshop !== "") out.workshop = normalizeAssignment(o.workshop, providers, "workshop");
  else if (o.workshop === undefined && fallback?.workshop) out.workshop = normalizeAssignment(fallback.workshop, providers, "workshop");
  return out;
}
function numberOr(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}
function normalizeShared(raw: { temperature?: unknown; maxTokens?: unknown; reasoning?: unknown }, base: { temperature: number; maxTokens: number; reasoning: string }) {
  const temperature = raw.temperature !== undefined ? Math.max(0, Math.min(2, numberOr(raw.temperature, base.temperature))) : base.temperature;
  let maxTokens = base.maxTokens;
  if (raw.maxTokens !== undefined) { const n = Number(raw.maxTokens); if (Number.isFinite(n)) maxTokens = n <= 0 ? 0 : Math.floor(Math.min(n, 200000)); }
  let reasoning = base.reasoning;
  if (raw.reasoning !== undefined) { const r = String(raw.reasoning || "").trim().toLowerCase(); reasoning = ["low", "medium", "high"].includes(r) ? r : ""; }
  return { temperature, maxTokens, reasoning };
}
function normalizeContextBudgetRead(raw: unknown, fallback: number): number {
  if (raw === undefined || raw === null || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(MIN_CONTEXT_BUDGET, Math.min(MAX_CONTEXT_BUDGET, Math.round(n)));
}
function validateContextBudget(raw: unknown): number {
  const n = typeof raw === "number" || typeof raw === "string" ? Number(raw) : NaN;
  if (!Number.isFinite(n) || n < MIN_CONTEXT_BUDGET || n > MAX_CONTEXT_BUDGET) throw new ModelSettingsError("contextBudget 需为 " + MIN_CONTEXT_BUDGET + "–" + MAX_CONTEXT_BUDGET + " 的数字");
  return Math.round(n);
}
function providerStored(p: ProviderSettings): ProviderSettings {
  return { id: p.id, label: p.label, protocol: p.protocol, baseUrl: p.baseUrl, ...(p.defaultModels ? { defaultModels: p.defaultModels } : {}), ...(p.jsonMode ? { jsonMode: true } : {}), ...(p.reasoningMode === "off" ? { reasoningMode: "off" as const } : {}) };
}
function stripKey(p: ResolvedProviderSettings): ProviderSettings { return providerStored(p); }
function defaultProviderFromEnv(env: Record<string, string>): ProviderSettings {
  return { id: DEFAULT_PROVIDER_ID, label: "OpenAI 兼容", protocol: "openai-compatible", baseUrl: normalizeBaseUrl(envValue(env, "BASE_URL") || LEGACY_DEFAULTS.baseUrl, "BASE_URL") };
}
function resolveApiKey(repo: Repo, env: Record<string, string>, providerId: string): string {
  const mem = memoryApiKeys.get(repo)?.get(providerId);
  if (typeof mem === "string" && mem.trim()) return mem.trim();
  const envKey = envValue(env, providerEnvKey(providerId, "API_KEY"));
  return typeof envKey === "string" ? envKey.trim() : "";
}
function resolveFromStored(repo: Repo, env: Record<string, string>): ModelSettings {
  const raw = (repo.getSetting("model") || {}) as Record<string, unknown>;
  let providersStored: ProviderSettings[];
  let assignments: ModelAssignments;
  let shared: { temperature: number; maxTokens: number; reasoning: string };
  let activeProviderId: string;
  const defaultContextBudget = normalizeContextBudgetRead(envValue(env, "LIVING_STAGE_CONTEXT_BUDGET"), DEFAULT_BUDGET.total);
  let contextBudget: number;
  if (raw.version === 2 && Array.isArray(raw.providers) && (raw.providers as unknown[]).length) {
    providersStored = (raw.providers as Record<string, unknown>[]).map((o) => {
      const id = String(o.id || "").trim();
      const label = typeof o.label === "string" && o.label.trim() ? o.label.trim().slice(0, 60) : id;
      const protocol: ProviderProtocol = PROVIDER_PROTOCOLS.includes(o.protocol as ProviderProtocol) ? o.protocol as ProviderProtocol : "openai-compatible";
      const rawBase = typeof o.baseUrl === "string" ? o.baseUrl.trim() : "";
      const fallbackBase = (id === DEFAULT_PROVIDER_ID ? envValue(env, "BASE_URL") : envValue(env, providerEnvKey(id, "BASE_URL"))) || defaultBaseUrlForProtocol(protocol);
      let baseUrl: string;
      try { baseUrl = normalizeBaseUrl(rawBase || fallbackBase, "provider " + id + " baseUrl"); } catch { baseUrl = normalizeBaseUrl(fallbackBase, "provider " + id + " baseUrl"); }
      const defaultModels = normalizeDefaultModels(o.defaultModels);
      return { id, label, protocol, baseUrl, ...(defaultModels ? { defaultModels } : {}), ...(o.jsonMode === true ? { jsonMode: true } : {}), ...(o.reasoningMode === "off" ? { reasoningMode: "off" as const } : {}) };
    }).filter(p => p.id);
    if (!providersStored.length) providersStored = [defaultProviderFromEnv(env)];
    const rawAssign = (raw.assignments && typeof raw.assignments === "object" && !Array.isArray(raw.assignments)) ? raw.assignments as Record<string, unknown> : {};
    const fallbackModel = { stage: envValue(env, "LIVING_STAGE_STAGE_MODEL") || LEGACY_DEFAULTS.stageModel, scribe: envValue(env, "LIVING_STAGE_SCRIBE_MODEL") || LEGACY_DEFAULTS.scribeModel, summary: envValue(env, "LIVING_STAGE_SUMMARY_MODEL") || LEGACY_DEFAULTS.summaryModel };
    const fallbackProvider = providersStored.some(p => p.id === activeProviderIdOrDefault(raw, providersStored)) ? activeProviderIdOrDefault(raw, providersStored) : providersStored[0]!.id;
    const getAssign = (field: "stage" | "scribe" | "summary", defModel: string): ModelAssignment => {
      const a = rawAssign[field] as Record<string, unknown> | undefined;
      const pid = a && typeof a.providerId === "string" && providersStored.some(p => p.id === a.providerId) ? a.providerId : fallbackProvider;
      const model = a && typeof a.model === "string" && a.model.trim() ? a.model.trim() : defModel;
      return { providerId: pid, model };
    };
    assignments = { stage: getAssign("stage", fallbackModel.stage), scribe: getAssign("scribe", fallbackModel.scribe), summary: getAssign("summary", fallbackModel.summary) };
    const aa = rawAssign.assist as Record<string, unknown> | undefined;
    if (aa && typeof aa.providerId === "string" && providersStored.some(p => p.id === aa.providerId) && typeof aa.model === "string" && aa.model.trim()) assignments.assist = { providerId: aa.providerId, model: aa.model.trim() };
    else assignments.assist = { ...assignments.summary };
    const wa = rawAssign.workshop as Record<string, unknown> | undefined;
    if (wa && typeof wa.providerId === "string" && providersStored.some(p => p.id === wa.providerId) && typeof wa.model === "string" && wa.model.trim()) assignments.workshop = { providerId: wa.providerId, model: wa.model.trim() };
    activeProviderId = activeProviderIdOrDefault(raw, providersStored);
    shared = normalizeShared({ temperature: raw.temperature, maxTokens: raw.maxTokens, reasoning: raw.reasoning }, {
      temperature: numberOr(envValue(env, "LIVING_STAGE_TEMPERATURE"), LEGACY_DEFAULTS.temperature),
      maxTokens: numberOr(envValue(env, "LIVING_STAGE_MAX_TOKENS"), LEGACY_DEFAULTS.maxTokens),
      reasoning: String(envValue(env, "LIVING_STAGE_REASONING") || "").trim().toLowerCase(),
    });
    contextBudget = normalizeContextBudgetRead(raw.contextBudget, defaultContextBudget);
  } else {
    // 兼容旧版扁平 model settings（不读取旧 apiKey；只在读取时归一，不写库）
    const legacyBase = typeof raw.baseUrl === "string" && raw.baseUrl.trim() ? raw.baseUrl.trim() : (envValue(env, "BASE_URL") || LEGACY_DEFAULTS.baseUrl);
    let baseUrl: string; try { baseUrl = normalizeBaseUrl(legacyBase, "baseUrl"); } catch { baseUrl = normalizeBaseUrl(LEGACY_DEFAULTS.baseUrl, "baseUrl"); }
    providersStored = [{ id: DEFAULT_PROVIDER_ID, label: "OpenAI 兼容", protocol: "openai-compatible", baseUrl }];
    const pickModel = (field: string, envKey: string, fallback: string): string => {
      const v = raw[field]; if (typeof v === "string" && v.trim()) return v.trim().slice(0, 200);
      const e = envValue(env, envKey); if (typeof e === "string" && e.trim()) return e.trim().slice(0, 200);
      return fallback;
    };
    assignments = {
      stage: { providerId: DEFAULT_PROVIDER_ID, model: pickModel("stageModel", "LIVING_STAGE_STAGE_MODEL", LEGACY_DEFAULTS.stageModel) },
      scribe: { providerId: DEFAULT_PROVIDER_ID, model: pickModel("scribeModel", "LIVING_STAGE_SCRIBE_MODEL", LEGACY_DEFAULTS.scribeModel) },
      summary: { providerId: DEFAULT_PROVIDER_ID, model: pickModel("summaryModel", "LIVING_STAGE_SUMMARY_MODEL", LEGACY_DEFAULTS.summaryModel) },
    };
    assignments.assist = { ...assignments.summary };
    const tempStored = Number(raw.temperature);
    const envTemp = Number(envValue(env, "LIVING_STAGE_TEMPERATURE"));
    const maxRaw = raw.maxTokens !== undefined ? raw.maxTokens : envValue(env, "LIVING_STAGE_MAX_TOKENS");
    const maxNum = Number(maxRaw);
    const rStored = typeof raw.reasoning === "string" ? raw.reasoning.trim().toLowerCase() : "";
    const rEnv = String(envValue(env, "LIVING_STAGE_REASONING") || "").trim().toLowerCase();
    const reasoning = rStored ? rStored : rEnv;
    shared = {
      temperature: raw.temperature !== undefined && Number.isFinite(tempStored) ? tempStored : Number.isFinite(envTemp) ? envTemp : LEGACY_DEFAULTS.temperature,
      maxTokens: Number.isFinite(maxNum) && maxNum > 0 ? Math.floor(maxNum) : 0,
      reasoning: ["low", "medium", "high"].includes(reasoning) ? reasoning : "",
    };
    activeProviderId = DEFAULT_PROVIDER_ID;
    contextBudget = normalizeContextBudgetRead(raw.contextBudget, defaultContextBudget);
  }
  const resolvedProviders: ResolvedProviderSettings[] = providersStored.map(p => ({ ...p, apiKey: resolveApiKey(repo, env, p.id) }));
  const active = resolvedProviders.find(p => p.id === activeProviderId) || resolvedProviders[0]!;
  return {
    activeProviderId: active.id,
    providers: resolvedProviders,
    assignments,
    temperature: shared.temperature,
    maxTokens: shared.maxTokens,
    reasoning: shared.reasoning,
    contextBudget,
    baseUrl: active.baseUrl,
    apiKey: active.apiKey,
    stageModel: assignments.stage.model,
    scribeModel: assignments.scribe.model,
    summaryModel: assignments.summary.model,
  };
}
function activeProviderIdOrDefault(raw: Record<string, unknown>, providers: ProviderSettings[]): string {
  const id = typeof raw.activeProviderId === "string" ? raw.activeProviderId : "";
  return providers.some(p => p.id === id) ? id : providers[0]!.id;
}
export function getModelSettings(repo: Repo): ModelSettings {
  return resolveFromStored(repo, readDotEnvLocal());
}
export function publicSettings(s: ModelSettings): PublicModelSettings {
  return {
    baseUrl: s.baseUrl, stageModel: s.stageModel, scribeModel: s.scribeModel, summaryModel: s.summaryModel,
    temperature: s.temperature, maxTokens: s.maxTokens, reasoning: s.reasoning, hasApiKey: !!s.apiKey,
    contextBudget: s.contextBudget,
    contextBudgetPlan: budgetForTotal(s.contextBudget),
    activeProviderId: s.activeProviderId,
    providers: s.providers.map(p => ({
      id: p.id, label: p.label, protocol: p.protocol, baseUrl: p.baseUrl, hasApiKey: !!p.apiKey,
      ...(p.defaultModels ? { defaultModels: p.defaultModels } : {}), jsonMode: !!p.jsonMode,
      reasoningMode: p.reasoningMode === "off" ? "off" : "auto",
    })),
    assignments: JSON.parse(JSON.stringify(s.assignments)) as ModelAssignments,
  };
}
function setMemoryKey(repo: Repo, providerId: string, key: string): void {
  let map = memoryApiKeys.get(repo);
  if (!map) { map = new Map<string, string>(); memoryApiKeys.set(repo, map); }
  map.set(providerId, key);
}
export function saveModelSettings(repo: Repo, patch: Record<string, unknown>): ModelSettings {
  const cur = getModelSettings(repo);
  const curProviders: ProviderSettings[] = cur.providers.map(stripKey);
  let providers: ProviderSettings[] = curProviders.map(p => ({ ...p }));
  let assignments: ModelAssignments = JSON.parse(JSON.stringify(cur.assignments)) as ModelAssignments;
  let activeProviderId = cur.activeProviderId;
  let shared = { temperature: cur.temperature, maxTokens: cur.maxTokens, reasoning: cur.reasoning };
  let contextBudget = cur.contextBudget;
  if (patch.contextBudget !== undefined) contextBudget = validateContextBudget(patch.contextBudget);
  const isV2 = patch.version === 2 || Array.isArray(patch.providers) || (patch.assignments !== undefined && typeof patch.assignments === "object" && patch.assignments !== null);
  if (isV2) {
    if (patch.providers !== undefined) providers = normalizeProviders(patch.providers);
    if (patch.assignments !== undefined) assignments = normalizeAssignments(patch.assignments, providers);
    else assignments = normalizeAssignments(assignments, providers, assignments);
    // 若仅 providers 变更导致 assignments 引用失效，normalizeAssignments 已报错；activeProviderId 非法则回退
    if (typeof patch.activeProviderId === "string" && patch.activeProviderId.trim()) {
      const id = patch.activeProviderId.trim();
      if (!providers.some(p => p.id === id)) throw new ModelSettingsError("activeProviderId 引用了不存在的供应商：" + id);
      activeProviderId = id;
    } else if (!providers.some(p => p.id === activeProviderId)) activeProviderId = providers[0]!.id;
    shared = normalizeShared({ temperature: patch.temperature, maxTokens: patch.maxTokens, reasoning: patch.reasoning }, shared);
    // provider 级临时密钥（仅进程内；空字符串 / 非字符串忽略）
    if (patch.providerApiKeys && typeof patch.providerApiKeys === "object" && !Array.isArray(patch.providerApiKeys)) {
      for (const p of providers) {
        const rawKey = (patch.providerApiKeys as Record<string, unknown>)[p.id];
        if (typeof rawKey === "string" && rawKey.trim()) setMemoryKey(repo, p.id, rawKey.trim());
      }
    }
    if (typeof patch.apiKey === "string" && patch.apiKey.trim()) setMemoryKey(repo, activeProviderId, patch.apiKey.trim());
  } else {
    // 旧版扁平 patch 兼容（x）
    const target = providers.find(p => p.id === DEFAULT_PROVIDER_ID) || providers.find(p => p.id === activeProviderId) || providers[0]!;
    if (typeof patch.baseUrl === "string" && patch.baseUrl.trim()) target.baseUrl = normalizeBaseUrl(patch.baseUrl, "baseUrl");
    for (const [srcKey, dstKey] of [["stageModel", "stage"], ["scribeModel", "scribe"], ["summaryModel", "summary"]] as const) {
      if (typeof patch[srcKey] === "string" && (patch[srcKey] as string).trim()) {
        const curA = assignments[dstKey];
        assignments[dstKey] = { providerId: curA && providers.some(p => p.id === curA.providerId) ? curA.providerId : target.id, model: normalizeModelName(patch[srcKey], srcKey) };
      }
    }
    shared = normalizeShared({ temperature: patch.temperature, maxTokens: patch.maxTokens, reasoning: patch.reasoning }, shared);
    if (typeof patch.apiKey === "string" && patch.apiKey.trim()) setMemoryKey(repo, target.id, patch.apiKey.trim());
  }
  const toStore = {
    version: 2, activeProviderId, providers: providers.map(providerStored), assignments,
    temperature: shared.temperature, maxTokens: shared.maxTokens, reasoning: shared.reasoning, contextBudget,
  };
  repo.setSetting("model", toStore);
  return getModelSettings(repo);
}

/** 读取持久化的上下文总预算（不解析供应商密钥；无配置时读 env 或回退 3500）。 */
export function getContextBudget(repo: Repo): number {
  const raw = (repo.getSetting("model") || {}) as Record<string, unknown>;
  const env = readDotEnvLocal();
  return normalizeContextBudgetRead(raw.contextBudget, normalizeContextBudgetRead(envValue(env, "LIVING_STAGE_CONTEXT_BUDGET"), DEFAULT_BUDGET.total));
}

export function makeLlm(repo: Repo): LLMAdapter {
  if (process.env.LIVING_STAGE_LLM === "scripted") return runtimeScriptedAdapter();
  return multiProviderAdapter(getModelSettings(repo));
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

/** 测试单个供应商连接：默认当前 active provider，可传 providerId / 临时 baseUrl+apiKey（不写库）。 */
export async function testModelConnection(repo: Repo, opts: { providerId?: string; protocol?: string; baseUrl?: string; apiKey?: string } = {}): Promise<ConnectionTestResult> {
  const s = getModelSettings(repo);
  const started = Date.now();
  try {
    const found = opts.providerId ? s.providers.find(x => x.id === opts.providerId) : (s.providers.find(x => x.id === s.activeProviderId) || s.providers[0]);
    const protocolRaw = opts.protocol || found?.protocol || "openai-compatible";
    if (!PROVIDER_PROTOCOLS.includes(protocolRaw as ProviderProtocol)) return { ok: false, latencyMs: 0, models: [], message: "暂不支持的供应商协议：" + protocolRaw };
    if (!found && !(opts.baseUrl && opts.baseUrl.trim())) return { ok: false, latencyMs: 0, models: [], message: "未找到供应商" };
    const baseUrl = opts.baseUrl && opts.baseUrl.trim() ? normalizeBaseUrl(opts.baseUrl, "baseUrl") : found!.baseUrl;
    const apiKey = typeof opts.apiKey === "string" && opts.apiKey.trim() ? opts.apiKey.trim() : (found?.apiKey || "");
    const driver = createProviderDriver({ protocol: protocolRaw as ProviderProtocol, baseUrl, apiKey });
    const models = await driver.listModels();
    const latencyMs = Date.now() - started;
    return { ok: true, latencyMs, models, message: "已连接 · " + models.length + " 个模型" };
  } catch (e) {
    return { ok: false, latencyMs: Date.now() - started, models: [], message: String((e as Error).message || e) };
  }
}
