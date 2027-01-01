// 供应商共享 HTTP 工具：大小上限、错误脱敏、超时/取消、SSE 事件读取。
import type { TokenUsage } from "./types.ts";

export const MAX_LLM_RESPONSE_BYTES = 16 * 1024 * 1024;
export const MAX_LLM_CONTENT_CHARS = 2_000_000;
export const MAX_LLM_ERROR_BYTES = 1024;
export const MAX_SSE_LINE_CHARS = 1_048_576;

/** 上游错误文本脱敏：去掉密钥与 Bearer，压缩空白并截断。 */
export function sanitizeUpstream(text: string, apiKey: string): string {
  let out = String(text || "");
  if (apiKey) out = out.split(apiKey).join("***");
  out = out.replace(/(Bearer\s+)[A-Za-z0-9._\-]+/gi, "$1***");
  return out.replace(/\s+/g, " ").trim().slice(0, 200);
}
export function fetchAbortError(external: AbortSignal | undefined, ctrl: AbortController): Error {
  if (external && external.aborted) return new Error("LLM 请求已取消");
  if (ctrl.signal.aborted) return new Error("LLM 请求超时");
  return new Error("LLM 网络请求失败");
}
export function createAbortContext(signal: AbortSignal | undefined, timeoutMs: number): { ctrl: AbortController; combined: AbortSignal; clear: () => void } {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const combined = signal ? AbortSignal.any([ctrl.signal, signal]) : ctrl.signal;
  return { ctrl, combined, clear: () => clearTimeout(timer) };
}
export async function readCappedText(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = []; let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) { try { await reader.cancel(); } catch { /* ignore */ } throw new Error("LLM 响应过大"); }
      chunks.push(value);
    }
  } finally { try { reader.releaseLock(); } catch { /* ignore */ } }
  const merged = new Uint8Array(total); let off = 0;
  for (const c of chunks) { merged.set(c, off); off += c.byteLength; }
  return new TextDecoder().decode(merged);
}
export async function readJsonCapped(res: Response): Promise<any> {
  const text = await readCappedText(res, MAX_LLM_RESPONSE_BYTES);
  try { return JSON.parse(text); } catch { throw new Error("LLM 返回内容不是合法 JSON"); }
}
export async function httpErrorFrom(res: Response, apiKey: string): Promise<Error> {
  let body = "";
  try { body = await readCappedText(res, MAX_LLM_ERROR_BYTES); } catch { /* 忽略错误体读取失败 */ }
  const detail = sanitizeUpstream(body, apiKey);
  return new Error("LLM HTTP " + res.status + (detail ? ": " + detail : ""));
}
export function toOpenAITokenUsage(raw: unknown): TokenUsage | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const u = raw as Record<string, unknown>; const p = Number(u.prompt_tokens ?? 0); const c = Number(u.completion_tokens ?? 0); const t = Number(u.total_tokens ?? p + c);
  if (![p, c, t].every(Number.isFinite)) return undefined;
  const out: TokenUsage = { promptTokens: p, completionTokens: c, totalTokens: t };
  const details = u.prompt_tokens_details as Record<string, unknown> | undefined;
  const cachedRaw = details && typeof details === "object" ? details.cached_tokens : undefined;
  const deepseekHit = u.prompt_cache_hit_tokens;
  if (cachedRaw !== undefined || deepseekHit !== undefined) {
    const cached = Number(cachedRaw !== undefined ? cachedRaw : deepseekHit);
    if (Number.isFinite(cached) && cached >= 0) out.cachedTokens = cached;
  }
  const detailsWrite = details && typeof details === "object" ? details.cache_creation_tokens : undefined;
  const writeRaw = detailsWrite !== undefined ? detailsWrite : u.prompt_cache_write_tokens;
  if (writeRaw !== undefined) {
    const w = Number(writeRaw); if (Number.isFinite(w) && w >= 0) out.cacheWriteTokens = w;
  }
  const cdetails = u.completion_tokens_details as Record<string, unknown> | undefined;
  const reasoningRaw = cdetails && typeof cdetails === "object" ? cdetails.reasoning_tokens : u.reasoning_tokens;
  if (reasoningRaw !== undefined) {
    const rt = Number(reasoningRaw); if (Number.isFinite(rt) && rt >= 0) out.reasoningTokens = rt;
  }
  return out;
}
export function makeUsage(promptTokens: number, completionTokens: number, totalTokens?: number, cachedTokens?: number, cacheWriteTokens?: number, reasoningTokens?: number): TokenUsage | undefined {
  const p = Number(promptTokens), c = Number(completionTokens), t = Number(totalTokens ?? p + c);
  if (![p, c, t].every(Number.isFinite)) return undefined;
  const out: TokenUsage = { promptTokens: p, completionTokens: c, totalTokens: t };
  if (cachedTokens !== undefined && Number.isFinite(cachedTokens) && cachedTokens >= 0) out.cachedTokens = cachedTokens;
  if (cacheWriteTokens !== undefined && Number.isFinite(cacheWriteTokens) && cacheWriteTokens >= 0) out.cacheWriteTokens = cacheWriteTokens;
  if (reasoningTokens !== undefined && Number.isFinite(reasoningTokens) && reasoningTokens >= 0) out.reasoningTokens = reasoningTokens;
  return out;
}

/** 读取标准 SSE 流：以空行分隔事件，兼容单行跨 TCP chunk 与多行 data；返回是否被取消/超时。 */
export async function readSseEvents(
  res: Response,
  signal: AbortSignal | undefined,
  ctrl: AbortController,
  onEvent: (event: string, data: string) => void,
  getContentLength?: () => number,
): Promise<void> {
  if (!res.body) throw new Error("LLM 流式响应没有响应体");
  const reader = res.body.getReader(); const decoder = new TextDecoder();
  let buffer = ""; let totalBytes = 0;
  let eventName = ""; let dataLines: string[] = [];
  const dispatch = () => {
    if (!dataLines.length) { eventName = ""; return; }
    const data = dataLines.join("\n"); dataLines = [];
    const ev = eventName || "message"; eventName = "";
    onEvent(ev, data);
  };
  const handleLine = (line: string) => {
    if (line === "") { dispatch(); return; }
    if (line.startsWith(":")) return;
    if (line.startsWith("event:")) { eventName = line.slice(6).trim(); return; }
    if (line.startsWith("data:")) { dataLines.push(line.slice(5).trimStart()); return; }
  };
  try {
    for (;;) {
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try { chunk = await reader.read(); }
      catch { if (signal?.aborted || ctrl.signal.aborted) throw fetchAbortError(signal, ctrl); throw new Error("LLM 流式读取失败"); }
      if (chunk.done) break;
      if (!chunk.value) continue;
      totalBytes += chunk.value.byteLength;
      if (totalBytes > MAX_LLM_RESPONSE_BYTES) { try { await reader.cancel(); } catch { /* ignore */ } throw new Error("LLM 流式响应过大"); }
      buffer += decoder.decode(chunk.value, { stream: true });
      if (buffer.length > MAX_SSE_LINE_CHARS) { try { await reader.cancel(); } catch { /* ignore */ } throw new Error("LLM 流式响应格式异常（单行过长）"); }
      let nl = -1;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl).replace(/\r$/, ""); buffer = buffer.slice(nl + 1);
        handleLine(line);
        if (getContentLength && getContentLength() > MAX_LLM_CONTENT_CHARS) { try { await reader.cancel(); } catch { /* ignore */ } throw new Error("LLM 输出过长"); }
      }
    }
    buffer += decoder.decode();
    if (buffer) { for (const rawLine of buffer.split("\n")) handleLine(rawLine.replace(/\r$/, "")); }
    dispatch();
  } finally { try { reader.releaseLock(); } catch { /* ignore */ } }
}
