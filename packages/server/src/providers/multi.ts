// 多供应商路由适配器：按任务档位（stage / scribe / summary / assist / workshop）选择 provider + model，然后调用对应驱动。
import { createLlmAdapter, type LlmTask, type LlmTransport, type LlmTransportCall, type LLMAdapter } from "../llm.ts";
import { createProviderDriver } from "./registry.ts";
import type { ProviderChatResult, ProviderDriver, ResolvedModelConfig, ResolvedProviderSettings } from "./types.ts";
import { estimateTokens } from "../../../engine/src/context.ts";
import { logEvent, cacheHitRatio, classifyErrorKind } from "../logger.ts";

export function multiProviderAdapter(config: ResolvedModelConfig): LLMAdapter {
  const byId = new Map<string, ResolvedProviderSettings>();
  for (const p of config.providers) byId.set(p.id, p);
  const drivers = new Map<string, ProviderDriver>();
  const driverFor = (p: ResolvedProviderSettings): ProviderDriver => {
    const key = p.protocol + "|" + p.id + "|" + p.baseUrl + "|" + p.apiKey;
    let d = drivers.get(key);
    if (!d) {
      d = createProviderDriver({
        protocol: p.protocol, baseUrl: p.baseUrl, apiKey: p.apiKey,
        maxTokens: config.maxTokens, reasoning: p.reasoningMode === "off" ? "" : config.reasoning,
      });
      drivers.set(key, d);
    }
    return d;
  };
  const resolveTask = (task: LlmTask, override?: string): { provider: ResolvedProviderSettings; model: string } => {
    const assignment = task === "workshop"
      ? (config.assignments.workshop ?? config.assignments.summary)
      : task === "assist"
        ? (config.assignments.assist ?? config.assignments.summary)
        : config.assignments[task];
    const provider = byId.get(assignment.providerId) || byId.get(config.activeProviderId) || config.providers[0];
    if (!provider) throw new Error("未配置模型供应商");
    const model = override && override.trim() ? override.trim() : assignment.model;
    if (!model) throw new Error("未配置模型名称（任务：" + task + "）");
    return { provider, model };
  };
  const dispatch = async (call: LlmTransportCall, onToken?: (chunk: string) => void): Promise<ProviderChatResult> => {
    const startedAt = Date.now();
    const estPromptTokens = estimateTokens(call.messages.map(m => m.content).join("\n\n"));
    const baseLog: Record<string, unknown> = { task: call.task, stream: !!onToken, estPromptTokens, providerId: null, protocol: null, model: null };
    try {
      const { provider, model } = resolveTask(call.task, call.modelOverride);
      baseLog.providerId = provider.id; baseLog.protocol = provider.protocol; baseLog.model = model;
      const sentReasoning = provider.reasoningMode === "off" ? "" : config.reasoning;
      baseLog.reasoning = sentReasoning || null;
      baseLog.reasoningMode = provider.reasoningMode === "off" ? "off" : "auto";
      const driver = driverFor(provider);
      const temperature = call.task === "stage" ? (Number.isFinite(config.temperature) ? config.temperature : call.temperature) : call.temperature;
      const req = {
        model, messages: call.messages, temperature,
        maxTokens: config.maxTokens > 0 ? config.maxTokens : undefined,
        reasoning: sentReasoning || undefined,
        signal: call.signal, timeoutMs: call.timeoutMs,
        jsonMode: call.expectJson === true && !!provider.jsonMode,
      };
      const res = onToken
        ? await driver.chatStream(req, (d) => { if (d.text) onToken(d.text); })
        : await driver.chat(req);
      const u = res.usage;
      logEvent("llm_call", {
        ...baseLog, ok: true, durationMs: Date.now() - startedAt,
        promptTokens: u?.promptTokens, completionTokens: u?.completionTokens, totalTokens: u?.totalTokens,
        cachedTokens: u?.cachedTokens, cacheWriteTokens: u?.cacheWriteTokens, reasoningTokens: u?.reasoningTokens,
        cacheHitRatio: cacheHitRatio(u?.promptTokens, u?.cachedTokens),
        jsonMode: call.expectJson === true && !!provider.jsonMode,
      });
      return res;
    } catch (e) {
      logEvent("llm_call", { ...baseLog, ok: false, durationMs: Date.now() - startedAt, errorKind: classifyErrorKind(e) });
      throw e;
    }
  };
  const transport: LlmTransport = {
    name: "multi-provider",
    chat: (call) => dispatch(call),
    stream: (call, onToken) => dispatch(call, onToken),
  };
  return createLlmAdapter(transport);
}
