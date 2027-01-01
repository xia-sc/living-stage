// 根据 Provider 协议创建对应驱动；多供应商路由与连接测试共用这一入口。
import type { ProviderDriver, ProviderHttpConfig, ProviderProtocol } from "./types.ts";
import { openAICompatibleDriver } from "./openai.ts";
import { openAIResponsesDriver } from "./responses.ts";
import { anthropicDriver } from "./anthropic.ts";
import { geminiDriver } from "./gemini.ts";

export interface ProviderDriverConfig extends ProviderHttpConfig {
  protocol: ProviderProtocol;
  maxTokens?: number;
  reasoning?: string;
  stageModel?: string;
  scribeModel?: string;
  summaryModel?: string;
}
export function createProviderDriver(provider: ProviderDriverConfig): ProviderDriver {
  if (provider.protocol === "anthropic") return anthropicDriver({ baseUrl: provider.baseUrl, apiKey: provider.apiKey, timeoutMs: provider.timeoutMs });
  if (provider.protocol === "gemini") return geminiDriver({ baseUrl: provider.baseUrl, apiKey: provider.apiKey, timeoutMs: provider.timeoutMs });
  if (provider.protocol === "openai-responses") return openAIResponsesDriver({ baseUrl: provider.baseUrl, apiKey: provider.apiKey, timeoutMs: provider.timeoutMs, maxTokens: provider.maxTokens, reasoning: provider.reasoning });
  return openAICompatibleDriver({
    baseUrl: provider.baseUrl, apiKey: provider.apiKey,
    stageModel: provider.stageModel || "", scribeModel: provider.scribeModel || "", summaryModel: provider.summaryModel || "",
    timeoutMs: provider.timeoutMs, maxTokens: provider.maxTokens, reasoning: provider.reasoning,
  });
}
