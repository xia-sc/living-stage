// OpenAI Responses API 驱动：POST /responses（JSON 非流式、SSE 流式与 /models）；所有错误消息经过密钥脱敏。
// 请求字段映射：system/developer 消息 → instructions，其余 → input；max_tokens → max_output_tokens；
// reasoning → reasoning.effort；jsonMode → text.format:{type:"json_object"}。输出只取 message 的 output_text，
// reasoning 项不进正文；usage 取 input_tokens / output_tokens / cached_tokens / reasoning_tokens。
import type { ProviderChatRequest, ProviderDriver, ProviderHttpConfig, ProviderStreamDelta, TokenUsage } from "./types.ts";
import { MAX_LLM_CONTENT_CHARS, createAbortContext, fetchAbortError, httpErrorFrom, makeUsage, readJsonCapped, readSseEvents, sanitizeUpstream } from "./http.ts";

const REASONING_EFFORTS = new Set(["low", "medium", "high"]);
const DEFAULT_TIMEOUT_MS = 120000;

export interface ResponsesDriverConfig extends ProviderHttpConfig {
  maxTokens?: number;
  reasoning?: string;
  jsonMode?: boolean;
}

function buildBody(req: ProviderChatRequest, stream: boolean): Record<string, unknown> {
  const systemParts: string[] = [];
  const input: { role: "user" | "assistant"; content: string }[] = [];
  for (const m of req.messages) {
    if (m.role === "system" || m.role === "developer") { if (m.content) systemParts.push(m.content); continue; }
    input.push({ role: m.role === "assistant" ? "assistant" : "user", content: m.content });
  }
  const body: Record<string, unknown> = { model: req.model, input };
  if (systemParts.length) body.instructions = systemParts.join("\n\n");
  if (typeof req.maxTokens === "number" && Number.isFinite(req.maxTokens) && req.maxTokens > 0) body.max_output_tokens = Math.floor(req.maxTokens);
  const reasoning = typeof req.reasoning === "string" ? req.reasoning.trim().toLowerCase() : "";
  const reasoningOn = REASONING_EFFORTS.has(reasoning);
  if (reasoningOn) body.reasoning = { effort: reasoning };
  // 推理模型不接受自定义 temperature（部分模型会 400），启用 reasoning 时省略；其余按 0–2 夹取。
  if (!reasoningOn && Number.isFinite(req.temperature)) body.temperature = Math.max(0, Math.min(2, req.temperature));
  if (req.jsonMode) body.text = { format: { type: "json_object" } };
  if (stream) body.stream = true;
  return body;
}

function extractText(data: any): string {
  if (!data || typeof data !== "object") return "";
  if (data.error) {
    const e = data.error;
    throw new Error("Responses 错误：" + sanitizeUpstream(String(typeof e === "string" ? e : e.message || JSON.stringify(e)), ""));
  }
  if (typeof data.output_text === "string" && data.output_text) return data.output_text;
  const out: string[] = [];
  const items = Array.isArray(data.output) ? data.output : [];
  for (const item of items) {
    if (!item || typeof item !== "object" || item.type !== "message") continue;
    const content = Array.isArray(item.content) ? item.content : [];
    for (const c of content) {
      if (c && typeof c === "object" && c.type === "output_text" && typeof c.text === "string") out.push(c.text);
    }
  }
  return out.join("");
}

function usageFrom(u: any): TokenUsage | undefined {
  if (!u || typeof u !== "object") return undefined;
  const p = Number(u.input_tokens ?? 0);
  const c = Number(u.output_tokens ?? 0);
  const t = Number(u.total_tokens ?? p + c);
  const cachedRaw = u.input_tokens_details && typeof u.input_tokens_details === "object" ? u.input_tokens_details.cached_tokens : undefined;
  const cached = cachedRaw !== undefined ? Number(cachedRaw) : undefined;
  const reasoningRaw = u.output_tokens_details && typeof u.output_tokens_details === "object" ? u.output_tokens_details.reasoning_tokens : undefined;
  const reasoning = reasoningRaw !== undefined ? Number(reasoningRaw) : undefined;
  return makeUsage(p, c, t, Number.isFinite(cached) ? cached : undefined, undefined, Number.isFinite(reasoning) ? reasoning : undefined);
}

export function openAIResponsesDriver(cfg: ResponsesDriverConfig): ProviderDriver {
  const root = cfg.baseUrl.trim().replace(/\/+$/, "");
  const headers = (stream: boolean): Record<string, string> => ({
    "Content-Type": "application/json",
    ...(cfg.apiKey ? { Authorization: "Bearer " + cfg.apiKey } : {}),
    ...(stream ? { Accept: "text/event-stream" } : {}),
  });
  const requestFor = (req: ProviderChatRequest): ProviderChatRequest => ({
    ...req,
    maxTokens: req.maxTokens !== undefined ? req.maxTokens : cfg.maxTokens,
    reasoning: req.reasoning !== undefined ? req.reasoning : cfg.reasoning,
    jsonMode: req.jsonMode !== undefined ? req.jsonMode : cfg.jsonMode,
  });
  return {
    protocol: "openai-responses",
    async chat(req) {
      const ctx = createAbortContext(req.signal, req.timeoutMs ?? cfg.timeoutMs ?? DEFAULT_TIMEOUT_MS);
      try {
        let res: Response;
        try {
          res = await fetch(root + "/responses", { method: "POST", signal: ctx.combined, headers: headers(false), body: JSON.stringify(buildBody(requestFor(req), false)) });
        } catch { throw fetchAbortError(req.signal, ctx.ctrl); }
        if (!res.ok) throw await httpErrorFrom(res, cfg.apiKey);
        let data: any;
        try { data = await readJsonCapped(res); } catch (e) { if (req.signal?.aborted || ctx.ctrl.signal.aborted) throw fetchAbortError(req.signal, ctx.ctrl); throw e; }
        const content = extractText(data);
        if (!content.trim()) throw new Error("LLM 返回空内容（Responses 未返回 output_text）");
        return { content, usage: usageFrom(data.usage) };
      } finally { ctx.clear(); }
    },
    async chatStream(req, onDelta: (delta: ProviderStreamDelta) => void) {
      const ctx = createAbortContext(req.signal, req.timeoutMs ?? cfg.timeoutMs ?? DEFAULT_TIMEOUT_MS);
      try {
        let res: Response;
        try {
          res = await fetch(root + "/responses", { method: "POST", signal: ctx.combined, headers: headers(true), body: JSON.stringify(buildBody(requestFor(req), true)) });
        } catch { throw fetchAbortError(req.signal, ctx.ctrl); }
        if (!res.ok) throw await httpErrorFrom(res, cfg.apiKey);
        const ct = res.headers.get("content-type") || "";
        if (!ct.includes("text/event-stream") || !res.body) {
          let data: any;
          try { data = await readJsonCapped(res); } catch (e) { if (req.signal?.aborted || ctx.ctrl.signal.aborted) throw fetchAbortError(req.signal, ctx.ctrl); throw e; }
          const content = extractText(data);
          if (!content.trim()) throw new Error("LLM 返回空内容（Responses 未返回 output_text）");
          onDelta({ text: content });
          return { content, usage: usageFrom(data.usage) };
        }
        let content = ""; let usage: TokenUsage | undefined;
        await readSseEvents(res, req.signal, ctx.ctrl, (event, dataText) => {
          let data: any; try { data = JSON.parse(dataText); } catch { return; }
          const type = String(data?.type || event || "");
          if (type === "error" || type === "response.failed") {
            const err = data?.response?.error || data?.error || data;
            const msg = typeof err === "string" ? err : String(err?.message || JSON.stringify(err));
            throw new Error("Responses 流式错误：" + sanitizeUpstream(msg, cfg.apiKey));
          }
          if (type === "response.output_text.delta") {
            const piece = typeof data.delta === "string" ? data.delta : "";
            if (piece) { content += piece; onDelta({ text: piece }); }
            return;
          }
          if (type === "response.completed" || type === "response.incomplete") {
            const resp = data?.response || data;
            usage = usageFrom(resp?.usage ?? data?.usage) || usage;
            if (!content) {
              const text = extractText(resp);
              if (text) { content = text; onDelta({ text }); }
            }
            return;
          }
        }, () => content.length);
        if (content.length > MAX_LLM_CONTENT_CHARS) throw new Error("LLM 输出过长");
        if (!content.trim()) throw new Error("LLM 流式返回空内容（Responses 未返回 output_text）");
        return { content, usage };
      } finally { ctx.clear(); }
    },
    async listModels(signal?: AbortSignal) {
      const ctx = createAbortContext(signal, cfg.timeoutMs ?? 8000);
      try {
        let res: Response;
        try {
          res = await fetch(root + "/models", { signal: ctx.combined, headers: cfg.apiKey ? { Authorization: "Bearer " + cfg.apiKey } : {} });
        } catch { throw fetchAbortError(signal, ctx.ctrl); }
        if (!res.ok) throw new Error("HTTP " + res.status);
        let data: { data?: { id?: unknown }[] };
        try { data = await readJsonCapped(res); } catch { throw new Error("模型列表返回不是合法 JSON"); }
        return (data && Array.isArray(data.data) ? data.data : []).map(m => String(m && m.id != null ? m.id : "")).filter(Boolean);
      } finally { ctx.clear(); }
    },
  };
}
