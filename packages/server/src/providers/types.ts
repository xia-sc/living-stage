// 多供应商适配层：统一聊天 / 流式 / 模型列表接口，引擎与提示词逻辑不感知供应商。
export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  /** 命中提示词缓存的输入 token（OpenAI cached_tokens / DeepSeek prompt_cache_hit_tokens / Anthropic cache_read_input_tokens / Gemini cachedContentTokenCount） */
  cachedTokens?: number;
  /** 写入缓存的输入 token（Anthropic cache_creation_input_tokens 等） */
  cacheWriteTokens?: number;
  /** 推理 / 思考 token（OpenAI completion_tokens_details.reasoning_tokens / Responses output_tokens_details.reasoning_tokens / Gemini thoughtsTokenCount；Anthropic output_tokens 已含 thinking，不拆分） */
  reasoningTokens?: number;
}

export type ProviderProtocol = "openai-compatible" | "openai-responses" | "anthropic" | "gemini";
/** 推理参数发送策略：auto = 按协议映射共享 reasoning；off = 永不发送 reasoning / thinking 字段 */
export type ProviderReasoningMode = "auto" | "off";

export interface ProviderHttpConfig { baseUrl: string; apiKey: string; timeoutMs?: number; }

export interface ProviderChatMessage { role: string; content: string }

export interface ProviderChatRequest {
  model: string;
  messages: ProviderChatMessage[];
  temperature: number;
  maxTokens?: number;
  reasoning?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  /** 可选：要求供应商返回 JSON（OpenAI response_format 或 Responses text.format / Gemini responseMimeType）；不替代校验 */
  jsonMode?: boolean;
}

export interface ProviderChatResult { content: string; usage?: TokenUsage }
export interface ProviderStreamDelta { text?: string; done?: boolean; usage?: TokenUsage }

export interface ProviderDriver {
  readonly protocol: ProviderProtocol;
  chat(req: ProviderChatRequest): Promise<ProviderChatResult>;
  chatStream(req: ProviderChatRequest, onDelta: (delta: ProviderStreamDelta) => void): Promise<ProviderChatResult>;
  listModels(signal?: AbortSignal): Promise<string[]>;
}

export interface ProviderSettings {
  id: string;
  label: string;
  protocol: ProviderProtocol;
  baseUrl: string;
  defaultModels?: string[];
  jsonMode?: boolean;
  /** 省略 = auto；off = 该供应商不发送 reasoning / thinking 字段 */
  reasoningMode?: ProviderReasoningMode;
}
export interface ResolvedProviderSettings extends ProviderSettings { apiKey: string }

export interface ModelAssignment { providerId: string; model: string }
export interface ModelAssignments {
  stage: ModelAssignment;
  scribe: ModelAssignment;
  summary: ModelAssignment;
  /** 建议 / 收尾 / 评审 / 草案（辅助任务）；省略时回退到 summary */
  assist?: ModelAssignment;
  workshop?: ModelAssignment;
}

export interface ResolvedModelConfig {
  activeProviderId: string;
  providers: ResolvedProviderSettings[];
  assignments: ModelAssignments;
  temperature: number;
  maxTokens: number;
  reasoning: string;
}
