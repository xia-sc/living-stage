// Google Gemini 驱动（generateContent / streamGenerateContent alt=sse / models）；密钥走 x-goog-api-key 请求头，不写入 URL。
import type { ProviderChatRequest, ProviderDriver, ProviderHttpConfig, ProviderStreamDelta, TokenUsage } from "./types.ts";
import { MAX_LLM_CONTENT_CHARS, createAbortContext, fetchAbortError, httpErrorFrom, makeUsage, readJsonCapped, readSseEvents, sanitizeUpstream } from "./http.ts";

function apiRoot(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, "").replace(/\/v1beta$/i, "").replace(/\/v1$/i, "");
}
function modelId(model: string): string {
  return String(model || "").trim().replace(/^models\//, "");
}
const GEMINI_THINKING_BUDGETS: Record<string, number> = { low: 1024, medium: 4096, high: 16384 };
function buildBody(req: ProviderChatRequest): Record<string, unknown> {
  const systemParts: string[] = [];
  const contents: { role: "user" | "model"; parts: { text: string }[] }[] = [];
  for (const m of req.messages) {
    if (m.role === "system") { if (m.content) systemParts.push(m.content); continue; }
    const role: "user" | "model" = m.role === "assistant" || m.role === "model" ? "model" : "user";
    const last = contents[contents.length - 1];
    if (last && last.role === role) last.parts[0]!.text += "\n\n" + m.content;
    else contents.push({ role, parts: [{ text: m.content }] });
  }
  if (!contents.length) contents.push({ role: "user", parts: [{ text: "Please continue according to the instructions." }] });
  const generationConfig: Record<string, unknown> = {
    temperature: Number.isFinite(req.temperature) ? Math.max(0, Math.min(2, req.temperature)) : 0.8,
  };
  if (typeof req.maxTokens === "number" && Number.isFinite(req.maxTokens) && req.maxTokens > 0) generationConfig.maxOutputTokens = Math.floor(req.maxTokens);
  if (req.jsonMode) generationConfig.responseMimeType = "application/json";
  const reasoning = typeof req.reasoning === "string" ? req.reasoning.trim().toLowerCase() : "";
  const budget = GEMINI_THINKING_BUDGETS[reasoning];
  if (budget) {
    // Gemini 3 系列用 thinkingLevel（low/medium/high）；其余（2.5 等）用 thinkingBudget。
    // 不返回 thought 正文，只把思考 token 计入 usage。
    generationConfig.thinkingConfig = /^gemini-3(?:[.-]|$)/i.test(modelId(req.model))
      ? { thinkingLevel: reasoning, includeThoughts: false }
      : { thinkingBudget: budget, includeThoughts: false };
  }
  return {
    contents,
    ...(systemParts.length ? { systemInstruction: { parts: [{ text: systemParts.join("\n\n") }] } } : {}),
    generationConfig,
  };
}

function usageFrom(data: any): TokenUsage | undefined {
  const u = data?.usageMetadata;
  if (!u || typeof u !== "object") return undefined;
  const p = Number(u.promptTokenCount ?? 0); const c = Number(u.candidatesTokenCount ?? 0);
  const t = Number(u.totalTokenCount ?? p + c);
  const cached = u.cachedContentTokenCount !== undefined ? Number(u.cachedContentTokenCount) : undefined;
  const reasoningRaw = u.thoughtsTokenCount !== undefined ? Number(u.thoughtsTokenCount) : undefined;
  return makeUsage(p, c, t, Number.isFinite(cached) ? cached : undefined, undefined, reasoningRaw !== undefined && Number.isFinite(reasoningRaw) ? reasoningRaw : undefined);
}

/** 从候选内容提取正文：忽略 thought（思考）部分；遇到安全策略拦截抛出错误。 */
function extractText(data: any): string {
  if (!data || typeof data !== "object") return "";
  if (data.error) throw new Error("Gemini 错误：" + sanitizeUpstream(String(data.error.message || JSON.stringify(data.error)), ""));
  const block = data?.promptFeedback?.blockReason;
  if (block) throw new Error("Gemini 请求被安全策略拦截：" + String(block));
  const cands = Array.isArray(data.candidates) ? data.candidates : [];
  const first = cands[0];
  if (!first) return "";
  const finish = String(first.finishReason || "");
  if (["SAFETY", "RECITATION", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII"].includes(finish)) throw new Error("Gemini 响应被安全策略拦截：" + finish);
  const parts = Array.isArray(first?.content?.parts) ? first.content.parts : [];
  const out: string[] = [];
  for (const p of parts) {
    if (!p || typeof p !== "object" || p.thought === true) continue;
    if (typeof p.text === "string") out.push(p.text);
  }
  return out.join("");
}

function headers(cfg: ProviderHttpConfig, stream: boolean): Record<string, string> {
  return {
    "Content-Type": "application/json",
    ...(cfg.apiKey ? { "x-goog-api-key": cfg.apiKey } : {}),
    ...(stream ? { Accept: "text/event-stream" } : {}),
  };
}

export function geminiDriver(cfg: ProviderHttpConfig): ProviderDriver {
  const root = apiRoot(cfg.baseUrl);
  const baseModelUrl = (req: ProviderChatRequest) => root + "/v1beta/models/" + encodeURIComponent(modelId(req.model));
  return {
    protocol: "gemini",
    async chat(req) {
      const ctx = createAbortContext(req.signal, req.timeoutMs ?? cfg.timeoutMs ?? 120000);
      try {
        let res: Response;
        try {
          res = await fetch(baseModelUrl(req) + ":generateContent", { method: "POST", signal: ctx.combined, headers: headers(cfg, false), body: JSON.stringify(buildBody(req)) });
        } catch { throw fetchAbortError(req.signal, ctx.ctrl); }
        if (!res.ok) throw await httpErrorFrom(res, cfg.apiKey);
        let data: any;
        try { data = await readJsonCapped(res); } catch (e) { if (req.signal?.aborted || ctx.ctrl.signal.aborted) throw fetchAbortError(req.signal, ctx.ctrl); throw e; }
        const content = extractText(data);
        if (!content.trim()) throw new Error("LLM 返回空内容（Gemini 未返回 text 部分）");
        return { content, usage: usageFrom(data) };
      } finally { ctx.clear(); }
    },
    async chatStream(req, onDelta: (d: ProviderStreamDelta) => void) {
      const ctx = createAbortContext(req.signal, req.timeoutMs ?? cfg.timeoutMs ?? 120000);
      try {
        let res: Response;
        try {
          res = await fetch(baseModelUrl(req) + ":streamGenerateContent?alt=sse", { method: "POST", signal: ctx.combined, headers: headers(cfg, true), body: JSON.stringify(buildBody(req)) });
        } catch { throw fetchAbortError(req.signal, ctx.ctrl); }
        if (!res.ok) throw await httpErrorFrom(res, cfg.apiKey);
        const ct = res.headers.get("content-type") || "";
        if (!ct.includes("text/event-stream") || !res.body) {
          let data: any;
          try { data = await readJsonCapped(res); } catch (e) { if (req.signal?.aborted || ctx.ctrl.signal.aborted) throw fetchAbortError(req.signal, ctx.ctrl); throw e; }
          const chunks = Array.isArray(data) ? data : [data];
          let content = ""; let usage: TokenUsage | undefined;
          for (const ch of chunks) {
            const piece = extractText(ch);
            if (piece) { content += piece; onDelta({ text: piece }); }
            const u = usageFrom(ch); if (u) usage = u;
          }
          if (!content.trim()) throw new Error("LLM 返回空内容（Gemini 未返回 text 部分）");
          return { content, usage };
        }
        let content = ""; let usage: TokenUsage | undefined;
        const applyData = (data: any) => {
          const piece = extractText(data);
          if (piece) { content += piece; onDelta({ text: piece }); }
          const u = usageFrom(data); if (u) usage = u;
        };
        await readSseEvents(res, req.signal, ctx.ctrl, (_event, dataText) => {
          let data: any; try { data = JSON.parse(dataText); } catch { return; }
          if (Array.isArray(data)) for (const ch of data) applyData(ch);
          else applyData(data);
        }, () => content.length);
        if (content.length > MAX_LLM_CONTENT_CHARS) throw new Error("LLM 输出过长");
        if (!content.trim()) throw new Error("LLM 流式返回空内容（Gemini 未返回 text 部分）");
        return { content, usage };
      } finally { ctx.clear(); }
    },
    async listModels(signal?: AbortSignal) {
      const ctx = createAbortContext(signal, cfg.timeoutMs ?? 8000);
      try {
        const out: string[] = []; let pageToken = "";
        for (let page = 0; page < 3; page++) {
          const url = root + "/v1beta/models?pageSize=1000" + (pageToken ? "&pageToken=" + encodeURIComponent(pageToken) : "");
          let res: Response;
          try { res = await fetch(url, { signal: ctx.combined, headers: headers(cfg, false) }); }
          catch { throw fetchAbortError(signal, ctx.ctrl); }
          if (!res.ok) throw new Error("HTTP " + res.status);
          let data: any;
          try { data = await readJsonCapped(res); } catch (e) { if (signal?.aborted || ctx.ctrl.signal.aborted) throw fetchAbortError(signal, ctx.ctrl); throw e; }
          for (const m of (Array.isArray(data?.models) ? data.models : [])) {
            const methods = Array.isArray(m?.supportedGenerationMethods) ? m.supportedGenerationMethods : null;
            if (methods && !methods.includes("generateContent")) continue;
            const id = modelId(String(m?.name || "")); if (id && !out.includes(id)) out.push(id);
          }
          pageToken = String(data?.nextPageToken || "");
          if (!pageToken) break;
        }
        return out;
      } finally { ctx.clear(); }
    },
  };
}
