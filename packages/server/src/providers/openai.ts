// OpenAI 兼容驱动：/chat/completions（JSON 或 SSE 流式）与 /models；所有错误消息经过密钥脱敏。
import type { ProviderChatRequest, ProviderDriver, ProviderStreamDelta, TokenUsage } from "./types.ts";
import { MAX_LLM_CONTENT_CHARS, MAX_LLM_RESPONSE_BYTES, MAX_SSE_LINE_CHARS, fetchAbortError, httpErrorFrom, readCappedText, readJsonCapped, toOpenAITokenUsage } from "./http.ts";

export interface OpenAIConfig {
  baseUrl: string; apiKey: string;
  stageModel: string; scribeModel: string;
  summaryModel?: string;
  /** 建议 / 收尾 / 评审 / 草案模型；省略时回退 summaryModel */
  assistModel?: string;
  temperature?: number; timeoutMs?: number;
  /** M2-3 成本配置：max_tokens（0 不传）与 reasoning_effort（仅 low/medium/high 时传） */
  maxTokens?: number;
  reasoning?: string;
  /** 可选 JSON 输出模式：附加 response_format:{type:"json_object"}（部分网关不支持） */
  jsonMode?: boolean;
}

export interface ChatResult { content: string; usage?: TokenUsage }

/** M2-3 成本配置：组装 OpenAI 兼容 chat/completions 请求体。 */
export function buildChatBody(cfg: OpenAIConfig, model: string, messages: { role: string; content: string }[], temperature: number, stream = false): Record<string, unknown> {
  const body: Record<string, unknown> = { model, messages, temperature };
  if (typeof cfg.maxTokens === "number" && Number.isFinite(cfg.maxTokens) && cfg.maxTokens > 0) body.max_tokens = Math.floor(cfg.maxTokens);
  if (cfg.reasoning && ["low", "medium", "high"].includes(cfg.reasoning)) body.reasoning_effort = cfg.reasoning;
  if (cfg.jsonMode) body.response_format = { type: "json_object" };
  if (stream) body.stream = true;
  return body;
}

export async function callChat(cfg: OpenAIConfig, model: string, messages: { role: string; content: string }[], temperature: number, signal?: AbortSignal, timeoutMs?: number): Promise<ChatResult> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs ?? cfg.timeoutMs ?? 120000);
  const combined = signal ? AbortSignal.any([ctrl.signal, signal]) : ctrl.signal;
  try {
    let res: Response;
    try {
      res = await fetch(cfg.baseUrl.replace(/\/$/, "") + "/chat/completions", {
        method: "POST", signal: combined,
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + cfg.apiKey },
        body: JSON.stringify(buildChatBody(cfg, model, messages, temperature, false)),
      });
    } catch (e) { throw fetchAbortError(signal, ctrl); }
    if (!res.ok) throw await httpErrorFrom(res, cfg.apiKey);
    let data: { choices?: { message?: { content?: string } }[]; usage?: unknown };
    try { data = await readJsonCapped(res); } catch (e) { if (signal?.aborted || ctrl.signal.aborted) throw fetchAbortError(signal, ctrl); throw e; }
    const content = data && data.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content.trim()) throw new Error("LLM 返回空内容（可能被 reasoning 占用输出，或网关未返回 content）");
    return { content, usage: toOpenAITokenUsage(data.usage) };
  } finally { clearTimeout(timer); }
}

/** 流式 chat/completions（OpenAI 兼容 SSE）：逐 delta 回调 onToken，累积完整正文；非 SSE 响应自动回退 JSON。 */
export async function callChatStream(cfg: OpenAIConfig, model: string, messages: { role: string; content: string }[], temperature: number, onToken: (chunk: string) => void, signal?: AbortSignal, timeoutMs?: number): Promise<ChatResult> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs ?? cfg.timeoutMs ?? 120000);
  const combined = signal ? AbortSignal.any([ctrl.signal, signal]) : ctrl.signal;
  try {
    let res: Response;
    try {
      res = await fetch(cfg.baseUrl.replace(/\/$/, "") + "/chat/completions", {
        method: "POST", signal: combined,
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + cfg.apiKey, Accept: "text/event-stream" },
        body: JSON.stringify(buildChatBody(cfg, model, messages, temperature, true)),
      });
    } catch (e) { throw fetchAbortError(signal, ctrl); }
    if (!res.ok) throw await httpErrorFrom(res, cfg.apiKey);
    const ct = res.headers.get("content-type") || "";
    if (!ct.includes("text/event-stream") || !res.body) {
      let data: { choices?: { message?: { content?: string } }[]; usage?: unknown };
      try { data = await readJsonCapped(res); } catch (e) { if (signal?.aborted || ctrl.signal.aborted) throw fetchAbortError(signal, ctrl); throw e; }
      const content = data && data.choices?.[0]?.message?.content;
      if (typeof content !== "string" || !content.trim()) throw new Error("LLM 返回空内容（可能被 reasoning 占用输出，或网关未返回 content）");
      onToken(content);
      return { content, usage: toOpenAITokenUsage(data.usage) };
    }
    const reader = res.body.getReader(); const decoder = new TextDecoder(); let buffer = ""; let content = ""; let usage: TokenUsage | undefined; let totalBytes = 0;
    const handleLine = (line: string) => {
      const trimmed = line.trim(); if (!trimmed.startsWith("data:")) return;
      const payload = trimmed.slice(5).trim(); if (!payload || payload === "[DONE]") return;
      let obj: any; try { obj = JSON.parse(payload); } catch { return; }
      const u = toOpenAITokenUsage(obj.usage); if (u) usage = u;
      const choice = obj.choices && obj.choices[0]; const delta = choice && (choice.delta || choice.message);
      if (!delta) return;
      let piece = "";
      if (typeof delta.content === "string") piece = delta.content;
      else if (Array.isArray(delta.content)) piece = delta.content.map((x: any) => typeof x === "string" ? x : (x && x.text) || "").join("");
      if (piece) { content += piece; onToken(piece); }
    };
    try {
      for (;;) {
        let chunk: ReadableStreamReadResult<Uint8Array>;
        try { chunk = await reader.read(); } catch (e) { if (signal?.aborted || ctrl.signal.aborted) throw fetchAbortError(signal, ctrl); throw new Error("LLM 流式读取失败"); }
        if (chunk.done) break;
        if (!chunk.value) continue;
        totalBytes += chunk.value.byteLength;
        if (totalBytes > MAX_LLM_RESPONSE_BYTES) { try { await reader.cancel(); } catch { /* ignore */ } throw new Error("LLM 流式响应过大"); }
        buffer += decoder.decode(chunk.value, { stream: true });
        if (buffer.length > MAX_SSE_LINE_CHARS) { try { await reader.cancel(); } catch { /* ignore */ } throw new Error("LLM 流式响应格式异常（单行过长）"); }
        let nl = -1;
        while ((nl = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, nl); buffer = buffer.slice(nl + 1); handleLine(line);
          if (content.length > MAX_LLM_CONTENT_CHARS) { try { await reader.cancel(); } catch { /* ignore */ } throw new Error("LLM 输出过长"); }
        }
      }
      buffer += decoder.decode(); if (buffer.trim()) handleLine(buffer);
    } finally { try { reader.releaseLock(); } catch { /* ignore */ } }
    if (!content.trim()) throw new Error("LLM 流式返回空内容（可能被 reasoning 占用输出，或网关未返回 content）");
    return { content, usage };
  } finally { clearTimeout(timer); }
}

/** OpenAI 兼容 ProviderDriver：把标准化请求映射到 callChat / callChatStream，并把增量转为 ProviderStreamDelta。 */
export function openAICompatibleDriver(cfg: OpenAIConfig): ProviderDriver {
  const requestCfg = (req: ProviderChatRequest): OpenAIConfig => ({
    ...cfg,
    maxTokens: req.maxTokens !== undefined ? req.maxTokens : cfg.maxTokens,
    reasoning: req.reasoning !== undefined ? req.reasoning : cfg.reasoning,
    jsonMode: req.jsonMode !== undefined ? req.jsonMode : cfg.jsonMode,
  });
  return {
    protocol: "openai-compatible",
    async chat(req) {
      const r = await callChat(requestCfg(req), req.model, req.messages, req.temperature, req.signal, req.timeoutMs);
      return { content: r.content, usage: r.usage };
    },
    async chatStream(req, onDelta: (delta: ProviderStreamDelta) => void) {
      const r = await callChatStream(requestCfg(req), req.model, req.messages, req.temperature, (chunk) => onDelta({ text: chunk }), req.signal, req.timeoutMs);
      return { content: r.content, usage: r.usage };
    },
    async listModels(signal?: AbortSignal) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8000);
      const combined = signal ? AbortSignal.any([ctrl.signal, signal]) : ctrl.signal;
      try {
        let res: Response;
        try {
          res = await fetch(cfg.baseUrl.replace(/\/$/, "") + "/models", {
            signal: combined,
            headers: cfg.apiKey ? { Authorization: "Bearer " + cfg.apiKey } : {},
          });
        } catch {
          throw new Error(signal?.aborted ? "LLM 请求已取消" : ctrl.signal.aborted ? "LLM 请求超时" : "LLM 网络请求失败");
        }
        if (!res.ok) throw new Error("HTTP " + res.status);
        let data: { data?: { id?: unknown }[] };
        try { data = await readJsonCapped(res); } catch { throw new Error("模型列表返回不是合法 JSON"); }
        return (data && Array.isArray(data.data) ? data.data : []).map(m => String(m && m.id != null ? m.id : "")).filter(Boolean);
      } finally { clearTimeout(timer); }
    },
  };
}
