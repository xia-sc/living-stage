// 结构化运行日志（JSONL）：只记结构（事件、任务、供应商、模型、用量、缓存命中、耗时、错误类别），不记正文、提示词与密钥。
// 默认不写文件；startServer 启动时启用（LIVING_STAGE_LOG=0/off/false 可关闭），也可用 LIVING_STAGE_LOG=1 提前启用。
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

function envEnabled(): boolean {
  const v = String(process.env.LIVING_STAGE_LOG || "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "on";
}
function envDisabled(): boolean {
  const v = String(process.env.LIVING_STAGE_LOG || "").trim().toLowerCase();
  return v === "0" || v === "false" || v === "off";
}

let enabled = envEnabled();

export function enableFileLogging(): void { if (!envDisabled()) enabled = true; }
export function disableFileLogging(): void { enabled = false; }
export function isFileLoggingEnabled(): boolean { return enabled; }

export function logDirectory(): string {
  return process.env.LIVING_STAGE_LOG_DIR || join(process.env.LIVING_STAGE_DATA_DIR || join(process.cwd(), "data"), "logs");
}
export function logFilePath(now: Date = new Date()): string {
  const day = now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0") + "-" + String(now.getDate()).padStart(2, "0");
  return join(logDirectory(), "living-stage-" + day + ".jsonl");
}

/** 追加一条 JSONL 日志；失败静默忽略，不影响主流程。 */
export function logEvent(event: string, data: Record<string, unknown> = {}): void {
  if (!enabled) return;
  try {
    const line = JSON.stringify({ ts: new Date().toISOString(), event, ...data }) + "\n";
    const file = logFilePath();
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, line, "utf8");
  } catch { /* 日志写入失败不影响主流程 */ }
}

/** 缓存命中率（0–1，保留 3 位小数）；缺少数据时返回 undefined。 */
export function cacheHitRatio(promptTokens?: number, cachedTokens?: number): number | undefined {
  if (typeof promptTokens !== "number" || !Number.isFinite(promptTokens) || promptTokens <= 0) return undefined;
  if (typeof cachedTokens !== "number" || !Number.isFinite(cachedTokens) || cachedTokens < 0) return undefined;
  return Math.round(Math.min(1, cachedTokens / promptTokens) * 1000) / 1000;
}

/** 错误归类（只记录类别，不落上游原始错误文本 / 密钥）。 */
export function classifyErrorKind(err: unknown): string {
  const msg = String((err as { message?: unknown } | null)?.message ?? err ?? "");
  const http = msg.match(/LLM HTTP (\d{3})/);
  if (http) return "http_" + http[1];
  if (msg.includes("取消")) return "aborted";
  if (msg.includes("超时")) return "timeout";
  if (msg.includes("安全策略")) return "safety";
  if (msg.includes("过大") || msg.includes("过长")) return "too_large";
  if (msg.includes("空内容") || msg.includes("空响应")) return "empty";
  if (msg.includes("JSON")) return "bad_json";
  if (msg.includes("网络")) return "network";
  if (msg.includes("未配置")) return "config";
  return "error";
}
