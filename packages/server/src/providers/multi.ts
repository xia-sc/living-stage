// 多供应商路由适配器：按任务档位（stage / scribe / summary / workshop）选择 provider + model，然后调用对应驱动。
import { createLlmAdapter, type LlmTask, type LlmTransport, type LlmTransportCall, type LLMAdapter } from "../llm.ts";
import { createProviderDriver } from "./registry.ts";
import type { ProviderChatResult, ProviderDriver, ResolvedModelConfig, ResolvedProviderSettings } from "./types.ts";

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
        maxTokens: config.maxTokens, reasoning: config.reasoning,
      });
      drivers.set(key, d);
    }
    return d;
  };
  const resolveTask = (task: LlmTask, override?: string): { provider: ResolvedProviderSettings; model: string } => {
    const assignment = task === "workshop"
      ? (config.assignments.workshop ?? config.assignments.summary)
      : config.assignments[task];
    const provider = byId.get(assignment.providerId) || byId.get(config.activeProviderId) || config.providers[0];
    if (!provider) throw new Error("未配置模型供应商");
    const model = override && override.trim() ? override.trim() : assignment.model;
    if (!model) throw new Error("未配置模型名称（任务：" + task + "）");
    return { provider, model };
  };
  const dispatch = async (call: LlmTransportCall, onToken?: (chunk: string) => void): Promise<ProviderChatResult> => {
    const { provider, model } = resolveTask(call.task, call.modelOverride);
    const driver = driverFor(provider);
    const temperature = call.task === "stage" ? (Number.isFinite(config.temperature) ? config.temperature : call.temperature) : call.temperature;
    const req = {
      model, messages: call.messages, temperature,
      maxTokens: config.maxTokens > 0 ? config.maxTokens : undefined,
      reasoning: config.reasoning || undefined,
      signal: call.signal, timeoutMs: call.timeoutMs,
      jsonMode: call.expectJson === true && !!provider.jsonMode,
    };
    if (onToken) return driver.chatStream(req, (d) => { if (d.text) onToken(d.text); });
    return driver.chat(req);
  };
  const transport: LlmTransport = {
    name: "multi-provider",
    chat: (call) => dispatch(call),
    stream: (call, onToken) => dispatch(call, onToken),
  };
  return createLlmAdapter(transport);
}
