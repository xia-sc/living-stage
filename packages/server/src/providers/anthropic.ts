// Anthropic Messages API 驱动（非流式 + SSE 流式 + /v1/models）；密钥走 x-api-key 请求头，不写入 URL。
import type { ProviderChatRequest, ProviderDriver, ProviderHttpConfig, ProviderStreamDelta, TokenUsage } from "./types.ts";
import { MAX_LLM_CONTENT_CHARS, createAbortContext, fetchAbortError, httpErrorFrom, makeUsage, readJsonCapped, readSseEvents, sanitizeUpstream } from "./http.ts";

const ANTHROPIC_VERSION = "2023-06-01";
const DEFAULT_MAX_TOKENS = 8192;
/** reasoning 档位 → extended thinking budget_tokens；启用 thinking 时需要 max_tokens > budget_tokens，留出至少 1024 给正文。 */
const THINKING_BUDGETS: Record<string, number> = { low: 1024, medium: 4096, high: 8192 };
const MIN_OUTPUT_HEADROOM = 1024;

function apiRoot(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, "").replace(/\/v1$/i, "");
}

function buildBody(req: ProviderChatRequest, stream: boolean): Record<string, unknown> {
  const systemParts: string[] = [];
  const messages: { role: "user" | "assistant"; content: string }[] = [];
  for (const m of req.messages) {
    if (m.role === "system") { if (m.content) systemParts.push(m.content); continue; }
    const role: "user" | "assistant" = m.role === "assistant" ? "assistant" : "user";
    const last = messages[messages.length - 1];
    if (last && last.role === role) last.content += "\n\n" + m.content;
    else messages.push({ role, content: m.content });
  }
  if (!messages.length) messages.push({ role: "user", content: "Please continue according to the instructions." });
  const configuredMax = typeof req.maxTokens === "number" && Number.isFinite(req.maxTokens) && req.maxTokens > 0 ? Math.floor(req.maxTokens) : DEFAULT_MAX_TOKENS;
  const temperature = Number.isFinite(req.temperature) ? Math.max(0, Math.min(1, req.temperature)) : 0.8;
  const reasoning = typeof req.reasoning === "string" ? req.reasoning.trim().toLowerCase() : "";
  const budgetTokens = THINKING_BUDGETS[reasoning];
  // 启用 extended thinking 时：temperature 必须省略（默认 1），max_tokens 必须大于 budget_tokens。
  const maxTokens = budgetTokens ? Math.max(configuredMax, budgetTokens + MIN_OUTPUT_HEADROOM) : configuredMax;
  return {
    model: req.model,
    max_tokens: maxTokens,
    ...(budgetTokens ? {} : { temperature }),
    messages,
    ...(systemParts.length ? { system: systemParts.join("\n\n") } : {}),
    ...(budgetTokens ? { thinking: { type: "enabled", budget_tokens: budgetTokens } } : {}),
    ...(stream ? { stream: true } : {}),
  };
}

function extractText(data: any): string {
  if (!data || typeof data !== "object") return "";
  if (data.type === "error") throw new Error("Anthropic 错误：" + sanitizeUpstream(String(data.error?.message || JSON.stringify(data.error || data)), ""));
  const content = Array.isArray(data.content) ? data.content : [];
  return content.filter((b: any) => b && b.type === "text" && typeof b.text === "string").map((b: any) => b.text).join("");
}

function usageFrom(u: any): TokenUsage | undefined {
  if (!u || typeof u !== "object") return undefined;
  const input = Number(u.input_tokens ?? 0);
  const cacheWrite = u.cache_creation_input_tokens !== undefined ? Number(u.cache_creation_input_tokens) : undefined;
  const cacheRead = u.cache_read_input_tokens !== undefined ? Number(u.cache_read_input_tokens) : undefined;
  const prompt = input + (Number.isFinite(cacheWrite) ? cacheWrite! : 0) + (Number.isFinite(cacheRead) ? cacheRead! : 0);
  const output = Number(u.output_tokens ?? 0);
  return makeUsage(prompt, output, prompt + (Number.isFinite(output) ? output : 0), cacheRead, cacheWrite);
}

function headers(cfg: ProviderHttpConfig, stream: boolean): Record<string, string> {
  return {
    "Content-Type": "application/json",
    "anthropic-version": ANTHROPIC_VERSION,
    ...(cfg.apiKey ? { "x-api-key": cfg.apiKey } : {}),
    ...(stream ? { Accept: "text/event-stream" } : {}),
  };
}

export function anthropicDriver(cfg: ProviderHttpConfig): ProviderDriver {
  const root = apiRoot(cfg.baseUrl);
  return {
    protocol: "anthropic",
    async chat(req) {
      const ctx = createAbortContext(req.signal, req.timeoutMs ?? cfg.timeoutMs ?? 120000);
      try {
        let res: Response;
        try {
          res = await fetch(root + "/v1/messages", { method: "POST", signal: ctx.combined, headers: headers(cfg, false), body: JSON.stringify(buildBody(req, false)) });
        } catch { throw fetchAbortError(req.signal, ctx.ctrl); }
        if (!res.ok) throw await httpErrorFrom(res, cfg.apiKey);
        let data: any;
        try { data = await readJsonCapped(res); } catch (e) { if (req.signal?.aborted || ctx.ctrl.signal.aborted) throw fetchAbortError(req.signal, ctx.ctrl); throw e; }
        const content = extractText(data);
        if (!content.trim()) throw new Error("LLM 返回空内容（Anthropic 未返回 text 块）");
        return { content, usage: usageFrom(data?.usage) };
      } finally { ctx.clear(); }
    },
    async chatStream(req, onDelta: (d: ProviderStreamDelta) => void) {
      const ctx = createAbortContext(req.signal, req.timeoutMs ?? cfg.timeoutMs ?? 120000);
      try {
        let res: Response;
        try {
          res = await fetch(root + "/v1/messages", { method: "POST", signal: ctx.combined, headers: headers(cfg, true), body: JSON.stringify(buildBody(req, true)) });
        } catch { throw fetchAbortError(req.signal, ctx.ctrl); }
        if (!res.ok) throw await httpErrorFrom(res, cfg.apiKey);
        const ct = res.headers.get("content-type") || "";
        if (!ct.includes("text/event-stream") || !res.body) {
          let data: any;
          try { data = await readJsonCapped(res); } catch (e) { if (req.signal?.aborted || ctx.ctrl.signal.aborted) throw fetchAbortError(req.signal, ctx.ctrl); throw e; }
          const content = extractText(data);
          if (!content.trim()) throw new Error("LLM 返回空内容（Anthropic 未返回 text 块）");
          onDelta({ text: content });
          return { content, usage: usageFrom(data?.usage) };
        }
        let content = ""; let inputTokens = 0; let outputTokens = 0; let cacheReadTokens: number | undefined; let cacheWriteTokens: number | undefined;
        const applyUsage = (u: any) => {
          if (!u || typeof u !== "object") return;
          if (u.input_tokens !== undefined) inputTokens = Number(u.input_tokens ?? 0);
          if (u.cache_creation_input_tokens !== undefined) cacheWriteTokens = Number(u.cache_creation_input_tokens ?? 0);
          if (u.cache_read_input_tokens !== undefined) cacheReadTokens = Number(u.cache_read_input_tokens ?? 0);
          if (u.output_tokens !== undefined) outputTokens = Number(u.output_tokens ?? 0);
        };
        await readSseEvents(res, req.signal, ctx.ctrl, (event, dataText) => {
          let data: any; try { data = JSON.parse(dataText); } catch { return; }
          const type = String(event || data?.type || "");
          if (type === "error" || data?.type === "error") {
            const msg = String(data?.error?.message || data?.message || dataText);
            throw new Error("Anthropic 流式错误：" + sanitizeUpstream(msg, cfg.apiKey));
          }
          if (type === "message_start") { applyUsage(data?.message?.usage); return; }
          if (type === "message_delta") { applyUsage(data?.usage); return; }
          if (type === "content_block_start") {
            const piece = data?.content_block?.type === "text" ? String(data.content_block.text || "") : "";
            if (piece) { content += piece; onDelta({ text: piece }); }
            return;
          }
          if (type === "content_block_delta") {
            const delta = data?.delta;
            if (delta?.type === "text_delta" || typeof delta?.text === "string") {
              const piece = String(delta.text || "");
              if (piece) { content += piece; onDelta({ text: piece }); }
            }
            return;
          }
        }, () => content.length);
        if (content.length > MAX_LLM_CONTENT_CHARS) throw new Error("LLM 输出过长");
        if (!content.trim()) throw new Error("LLM 流式返回空内容（Anthropic 未返回 text 块）");
        const promptTokens = inputTokens + (Number.isFinite(cacheWriteTokens) ? cacheWriteTokens! : 0) + (Number.isFinite(cacheReadTokens) ? cacheReadTokens! : 0);
        return { content, usage: makeUsage(promptTokens, outputTokens, promptTokens + outputTokens, cacheReadTokens, cacheWriteTokens) };
      } finally { ctx.clear(); }
    },
    async listModels(signal?: AbortSignal) {
      const ctx = createAbortContext(signal, cfg.timeoutMs ?? 8000);
      try {
        const out: string[] = []; let after: string | null = null;
        for (let page = 0; page < 5; page++) {
          const url = root + "/v1/models?limit=100" + (after ? "&after_id=" + encodeURIComponent(after) : "");
          let res: Response;
          try { res = await fetch(url, { signal: ctx.combined, headers: { "anthropic-version": ANTHROPIC_VERSION, ...(cfg.apiKey ? { "x-api-key": cfg.apiKey } : {}) } }); }
          catch { throw fetchAbortError(signal, ctx.ctrl); }
          if (!res.ok) throw new Error("HTTP " + res.status);
          let data: any;
          try { data = await readJsonCapped(res); } catch (e) { if (signal?.aborted || ctx.ctrl.signal.aborted) throw fetchAbortError(signal, ctx.ctrl); throw e; }
          for (const m of (Array.isArray(data?.data) ? data.data : [])) {
            const id = String(m?.id || "").trim(); if (id && !out.includes(id)) out.push(id);
          }
          if (!data?.has_more || !data?.last_id) break;
          after = String(data.last_id);
        }
        return out;
      } finally { ctx.clear(); }
    },
  };
}
