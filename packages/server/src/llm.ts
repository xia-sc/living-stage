// LLM 适配器接口：主演出（stage）与场记（scribe）两次独立调用；真适配器走 OpenAI 兼容接口，假适配器用于测试。
import type { CharacterState, Delta, SceneMeta, StageBlock, ScriptMeta } from "../../engine/src/types.ts";
import type { WorldState } from "../../engine/src/state.ts";
import type { WorkshopSeed, WorkshopPublicDraft, WorkshopHiddenDraft, WorkshopChapterDraft } from "../../engine/src/workshop.ts";

export interface StageRequest {
  script: ScriptMeta; scene: SceneMeta; systemText: string; userInput: string; speaker: string;
  cast: string[]; characterNames: Record<string, string>;
  /** 我的角色 id：只由用户本人扮演，AI 不得为其输出对白（可选） */
  playerId?: string;
  /** M3 建议 1：我的视角（只把玩家已知事实当确定信息，不主动剧透未公开事实 / 线索 / 他人秘密） */
  playerView?: boolean;
  /** M3 生态 · 严格知识模式：本轮为单个角色单独调用时填写该角色 id（只允许输出该角色的一句对话） */
  strictCharacterId?: string;
  /** 可选取消信号（SSE 断开时中止在途 LLM 请求） */
  signal?: AbortSignal;
}
export interface TokenUsage { promptTokens: number; completionTokens: number; totalTokens: number }
export interface StageResponse { blocks: StageBlock[]; raw?: string; usage?: TokenUsage }

export interface ScribeRequest {
  script: ScriptMeta; scene: SceneMeta; state: WorldState;
  characterNames: Record<string, string>;
  turnText: string; allowedOps: string[];
  /** 我的角色 id（可选）：目标/决定由用户掌握，场记只记录客观后果 */
  playerId?: string;
  /** 可选取消信号 */
  signal?: AbortSignal;
}
export interface ScribeResponse { operations: unknown[]; raw?: string; usage?: TokenUsage }

export type SummaryKind = "scene" | "chapter" | "memory" | "recap";
export interface SummaryRequest {
  script: ScriptMeta; kind: SummaryKind; title: string; goal?: string;
  /** 已有前情摘要（memory 压缩时合并；可选） */
  previousSummary?: string;
  inputText: string;
}
export interface SummaryResponse { text: string; raw?: string; usage?: TokenUsage }

export interface SuggestionOption { text: string; cost?: string }
export interface SuggestionRequest {
  script: ScriptMeta; scene: SceneMeta; playerName: string;
  playerGoals: string[]; playerInventory: string[]; knownFacts: string[]; openThreads: string[]; castNames: string[];
  recent: { index: number; input: string; text: string }[];
}
export interface SuggestionResponse { options: SuggestionOption[]; raw?: string; usage?: TokenUsage }

export interface WrapHintRequest { script: ScriptMeta; scene: SceneMeta; turnsText: string; openThreads: string[] }
export interface WrapHintResponse { ready: boolean; reason: string; evidence?: string; raw?: string; usage?: TokenUsage }
export interface DirectorDraftRequest { kind: "scene" | "chapter"; script: ScriptMeta; contextText: string; chapters: { id: string; title: string }[]; locations: { id: string; name: string }[]; characters: { id: string; name: string; tier: string; lifecycle: string }[]; baseChapterId?: string }
export interface DirectorDraftResponse { draft: unknown; raw?: string; usage?: TokenUsage }
export interface ReviewTurnText { index: number; speakerLabel: string; input: string; text: string }
export interface ReviewRequest { script: ScriptMeta; scene: SceneMeta; playerName?: string; playerKnownFacts: string[]; playerHiddenFacts: string[]; knownByCharacter: { id: string; name: string; knownFacts: string[] }[]; hiddenThreadNotes: string[]; turns: ReviewTurnText[]; style: string; narratorTone: string }
export interface ReviewDimension { score: number; issues: string[] }
export interface ReviewResponse { consistency: ReviewDimension; knowledge: ReviewDimension; style: ReviewDimension; verdict: "pass" | "warn" | "fail"; summary: string; raw?: string; usage?: TokenUsage }
export interface WorkshopPremiseRequest { seed: WorkshopSeed; section?: "all" | "public" | "cast" | "scene"; currentPublic?: WorkshopPublicDraft; model?: string; direction?: string; userName?: string }
export interface WorkshopPremiseResponse { data: unknown; raw?: string; usage?: TokenUsage }
export interface WorkshopTruthRequest { seed: WorkshopSeed; section?: "all" | "hidden"; publicDraft: WorkshopPublicDraft; currentHidden?: WorkshopHiddenDraft; model?: string; direction?: string; userName?: string }
export interface WorkshopTruthResponse { data: unknown; raw?: string; usage?: TokenUsage }
export interface WorkshopScenesRequest { seed: WorkshopSeed; publicDraft: WorkshopPublicDraft; currentChapters?: WorkshopChapterDraft[]; model?: string; direction?: string; userName?: string }
export interface WorkshopScenesResponse { data: unknown; raw?: string; usage?: TokenUsage }

export interface LLMAdapter {
  readonly name: string;
  /** M2-3：可选 onToken 接收原始流式分片（仅用于展示，最终仍须整段 JSON 校验） */
  performStage(req: StageRequest, onToken?: (chunk: string) => void): Promise<StageResponse>;
  performScribe(req: ScribeRequest): Promise<ScribeResponse>;
  /** M2 摘要（场末 / 章末 / 前情压缩）；测试 / 脚本化适配器可实现为确定性输出 */
  performSummary?(req: SummaryRequest): Promise<SummaryResponse>;
  /** M3-3 每轮行动建议（独立调用，只输出选项，不改状态） */
  performSuggestions?(req: SuggestionRequest): Promise<SuggestionResponse>;
  /** M3-A 动态章节导演：本场可收尾建议（仅建议，不结束本场） */
  performWrapHint?(req: WrapHintRequest): Promise<WrapHintResponse>;
  /** M3-A 动态章节导演：下一场 / 下一章草案（JSON 对象，由服务端校验引用后存草案） */
  performDraft?(req: DirectorDraftRequest): Promise<DirectorDraftResponse>;
  /** M3 生态 · 人工评审：对固定 10 轮长场景做一致性 / 知识泄露 / 文风辅助评审（不修改内容） */
  performReview?(req: ReviewRequest): Promise<ReviewResponse>;
  /** M4 剧本工坊：公开引子（标题 / 前提 / 人物 / 第一场 / 公开设定与事实） */
  performWorkshopPremise?(req: WorkshopPremiseRequest): Promise<WorkshopPremiseResponse>;
  /** M4 剧本工坊：隐藏真相（隐藏事实 / 线索备注 / 人物秘密 / 揭晓节奏；两章模式含终局与章场引用） */
  performWorkshopTruth?(req: WorkshopTruthRequest): Promise<WorkshopTruthResponse>;
  /** M4 剧本工坊：两章完整弧光的章节与场次（2 章 × 2–3 场；轻量模式不需要） */
  performWorkshopScenes?(req: WorkshopScenesRequest): Promise<WorkshopScenesResponse>;
}

export const ALLOWED_OPS = [
  "move", "setMood", "setAliveStatus", "addCondition", "removeCondition", "addGoal", "removeGoal",
  "addItem", "removeItem", "setRelationship", "learnFact", "forgetFact", "addFact", "advanceThread", "introduceCharacter",
];

export function renderBlocks(blocks: StageBlock[], names: Record<string, string>): string {
  return blocks.map(b => {
    if (b.kind === "dialogue") return (names[b.characterId] || b.characterId) + "：“" + b.text + "”";
    if (b.kind === "narration") return "（旁白）" + b.text;
    const t = b.text.trim();
    // 动作文本已自带外层括号时不再重复包裹，避免评审报告出现「（（…））」假阳性
    if ((t.startsWith("（") && t.endsWith("）")) || (t.startsWith("(") && t.endsWith(")"))) return b.text;
    return "（" + b.text + "）";
  }).join("\n");
}

/** 把模型返回的原始文本解析成舞台块：容忍 markdown 代码围栏与前后说明，只取首个 JSON 对象。strict 单角色允许显式空 blocks。 */
export function parseStageResponse(raw: string, allowEmpty = false): StageBlock[] | null {
  let text = String(raw || "").trim();
  const fence = text.match(/^```(?:json)?\s*([\s\S]*?)```$/i);
  if (fence) text = fence[1]!.trim();
  let obj: any;
  try { obj = JSON.parse(text); } catch {
    const s = text.indexOf("{"); const e = text.lastIndexOf("}");
    if (s >= 0 && e > s) { try { obj = JSON.parse(text.slice(s, e + 1)); } catch { return null; } } else return null;
  }
  const arr = Array.isArray(obj) ? obj : obj && obj.blocks;
  if (!Array.isArray(arr)) return null;
  const out: StageBlock[] = [];
  for (const b of arr) {
    if (!b || typeof b !== "object") continue;
    if (b.kind === "narration" && typeof b.text === "string" && b.text.trim()) out.push({ kind: "narration", text: b.text });
    else if (b.kind === "dialogue" && typeof b.text === "string" && b.text.trim() && typeof b.characterId === "string") out.push({ kind: "dialogue", characterId: b.characterId, text: b.text });
    else if (b.kind === "action" && typeof b.text === "string" && b.text.trim()) out.push({ kind: "action", text: b.text });
  }
  if (out.length) return out;
  return allowEmpty && arr.length === 0 ? [] : null;
}

export interface OpenAIConfig {
  baseUrl: string; apiKey: string;
  stageModel: string; scribeModel: string;
  summaryModel?: string;
  temperature?: number; timeoutMs?: number;
  /** M2-3 成本配置：max_tokens（0 不传）与 reasoning_effort（仅 low/medium/high 时传） */
  maxTokens?: number;
  reasoning?: string;
}

export interface ChatResult { content: string; usage?: TokenUsage }

/** M2-3 成本配置：组装 OpenAI 兼容 chat/completions 请求体。 */
export function buildChatBody(cfg: OpenAIConfig, model: string, messages: { role: string; content: string }[], temperature: number, stream = false): Record<string, unknown> {
  const body: Record<string, unknown> = { model, messages, temperature };
  if (typeof cfg.maxTokens === "number" && Number.isFinite(cfg.maxTokens) && cfg.maxTokens > 0) body.max_tokens = Math.floor(cfg.maxTokens);
  if (cfg.reasoning && ["low", "medium", "high"].includes(cfg.reasoning)) body.reasoning_effort = cfg.reasoning;
  if (stream) body.stream = true;
  return body;
}

function toTokenUsage(raw: unknown): TokenUsage | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const u = raw as Record<string, unknown>; const p = Number(u.prompt_tokens ?? 0); const c = Number(u.completion_tokens ?? 0); const t = Number(u.total_tokens ?? p + c);
  if (![p, c, t].every(Number.isFinite)) return undefined;
  return { promptTokens: p, completionTokens: c, totalTokens: t };
}

const MAX_LLM_RESPONSE_BYTES = 16 * 1024 * 1024;
const MAX_LLM_CONTENT_CHARS = 2_000_000;
const MAX_LLM_ERROR_BYTES = 1024;
const MAX_SSE_LINE_CHARS = 1_048_576;

/** 上游错误文本脱敏：去掉密钥与 Bearer，压缩空白并截断。 */
function sanitizeUpstream(text: string, apiKey: string): string {
  let out = String(text || "");
  if (apiKey) out = out.split(apiKey).join("***");
  out = out.replace(/(Bearer\s+)[A-Za-z0-9._\-]+/gi, "$1***");
  return out.replace(/\s+/g, " ").trim().slice(0, 200);
}
function fetchAbortError(external: AbortSignal | undefined, ctrl: AbortController): Error {
  if (external && external.aborted) return new Error("LLM 请求已取消");
  if (ctrl.signal.aborted) return new Error("LLM 请求超时");
  return new Error("LLM 网络请求失败");
}
async function readCappedText(res: Response, maxBytes: number): Promise<string> {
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
async function readJsonCapped(res: Response): Promise<any> {
  const text = await readCappedText(res, MAX_LLM_RESPONSE_BYTES);
  try { return JSON.parse(text); } catch { throw new Error("LLM 返回内容不是合法 JSON"); }
}
async function httpErrorFrom(res: Response, apiKey: string): Promise<Error> {
  let body = "";
  try { body = await readCappedText(res, MAX_LLM_ERROR_BYTES); } catch { /* 忽略错误体读取失败 */ }
  const detail = sanitizeUpstream(body, apiKey);
  return new Error("LLM HTTP " + res.status + (detail ? ": " + detail : ""));
}

async function callChat(cfg: OpenAIConfig, model: string, messages: { role: string; content: string }[], temperature: number, signal?: AbortSignal): Promise<ChatResult> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), cfg.timeoutMs ?? 120000);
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
    return { content, usage: toTokenUsage(data.usage) };
  } finally { clearTimeout(timer); }
}

/** 流式 chat/completions（OpenAI 兼容 SSE）：逐 delta 回调 onToken，累积完整正文；非 SSE 响应自动回退 JSON。 */
async function callChatStream(cfg: OpenAIConfig, model: string, messages: { role: string; content: string }[], temperature: number, onToken: (chunk: string) => void, signal?: AbortSignal): Promise<ChatResult> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), cfg.timeoutMs ?? 120000);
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
      return { content, usage: toTokenUsage(data.usage) };
    }
    const reader = res.body.getReader(); const decoder = new TextDecoder(); let buffer = ""; let content = ""; let usage: TokenUsage | undefined; let totalBytes = 0;
    const handleLine = (line: string) => {
      const trimmed = line.trim(); if (!trimmed.startsWith("data:")) return;
      const payload = trimmed.slice(5).trim(); if (!payload || payload === "[DONE]") return;
      let obj: any; try { obj = JSON.parse(payload); } catch { return; }
      const u = toTokenUsage(obj.usage); if (u) usage = u;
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

function unescapePartialJson(raw: string): string {
  try { return JSON.parse('"' + raw + '"') as string; } catch { /* 可能是未闭合转义，逐字符还原 */ }
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (ch !== "\\") { out += ch; continue; }
    const next = raw[i + 1]; if (!next) break; i++;
    if (next === "n") out += "\n"; else if (next === "t") out += "\t"; else if (next === "r") out += "\r";
    else if (next === '"' || next === "\\" || next === "/") out += next;
    else if (next === "u") { const hex = raw.slice(i + 1, i + 5); if (!/^[0-9a-fA-F]{4}$/.test(hex)) return out; out += String.fromCharCode(parseInt(hex, 16)); i += 4; }
    else out += next;
  }
  return out;
}

/** 从流式到达的（可能不完整的）舞台块 JSON 中提取可读正文预览；不是校验结果，最终仍以整段 JSON 解析 + 确定性校验为准。 */
export function extractStagePreview(raw: string, names: Record<string, string> = {}): string {
  const text = String(raw || ""); if (!text.trim()) return "";
  const kinds: { kind: string; index: number }[] = [];
  const re = /"kind"\s*:\s*"(narration|dialogue|action)"/g; let km: RegExpExecArray | null;
  while ((km = re.exec(text))) kinds.push({ kind: km[1]!, index: km.index });
  if (!kinds.length) return "";
  const parts: string[] = [];
  for (let i = 0; i < kinds.length; i++) {
    const k = kinds[i]!;
    const seg = text.slice(k.index, i + 1 < kinds.length ? kinds[i + 1]!.index : text.length);
    const cm = seg.match(/"characterId"\s*:\s*"((?:\\.|[^"\\])*)"/);
    const tm = seg.match(/"text"\s*:\s*"((?:[^"\\]|\\.|\\$)*)(?:"|$)/s);
    if (!tm) continue;
    const body = unescapePartialJson(tm[1]!); if (!body) continue;
    if (k.kind === "dialogue") { const cid = cm ? unescapePartialJson(cm[1]!) : ""; parts.push((names[cid] || cid || "角色") + "：" + body); }
    else if (k.kind === "action") parts.push("（" + body + "）");
    else parts.push(body);
  }
  return parts.join("\n");
}
export interface StagePrompt { system: string; user: string }

/** 组装主演出的 system/user 消息：用户角色只由用户扮演（从 AI 可对白名单里排除并写明硬规则）；用户以该角色发言时调整输入标注。 */
export function buildStagePrompt(req: StageRequest): StagePrompt {
  if (req.strictCharacterId) {
    const sid = req.strictCharacterId; const sname = req.characterNames[sid] || sid;
    const system = req.systemText
      + "\n\n【严格知识模式 · 单人视角】本轮只为角色「" + sname + "」（" + sid + "）生成对白。你只能使用上文列出的信息（该角色亲口知道的事实、自身状态、公开场景与本场已公开正文）；不得引用、猜中或暗示未列出的真相、他人秘密、线索备注、设定库或全知事实；不得替其他角色发言，不写旁白或动作。"
      + "\n【输出格式】只输出一个 JSON 对象，不要 markdown 代码块、不要任何解释或前后缀。格式：{\"blocks\":[{\"kind\":\"dialogue\",\"characterId\":\"" + sid + "\",\"text\":\"...\"}]}；text 是一句符合该角色身份与处境的发言（≤80 字）；若本轮 ta 不适合开口，输出 {\"blocks\":[]}。";
    return { system, user: "【本轮输入·" + req.speaker + "】" + req.userInput };
  }
  const player = req.playerId && req.characterNames[req.playerId] ? { id: req.playerId, name: req.characterNames[req.playerId] } : null;
  const speakable = req.cast.filter(id => id !== req.playerId);
  const names = speakable.map(c => c + "=" + (req.characterNames[c] || c)).join("、") || "（无，可由 AI 扮演的对白角色为空）";
  const playerRule = player ? "；严禁为用户角色「" + player.name + "」（" + player.id + "）输出 dialogue，不得代替 ta 发言、行动或做决定，即使 ta 在本轮说了话或做了事" : "";
  let system = req.systemText + "\n\n【本轮可对白角色 id 与名字】" + names
    + "\n【输出格式】只输出一个 JSON 对象，不要 markdown 代码块或解释。格式：{\"blocks\":[{\"kind\":\"narration\",\"text\":\"...\"},{\"kind\":\"dialogue\",\"characterId\":\"rai\",\"text\":\"...\"},{\"kind\":\"action\",\"text\":\"...\"}]}"
    + "\n规则：kind 只能是 narration / dialogue / action；dialogue 必须带 characterId 且只能用上面列出的角色 id，不能替不在场或已死亡角色说话" + playerRule
    + "；narration 与 action 不带 characterId；只写舞台文本，不输出状态操作或 JSON 外说明。"
    + "\n【演出打磨】避免复读：同一动作、手势、比喻或句尾句式不要反复出现（如反复写按住肋侧、压低提灯、齿轮又咬了一声），再次出现时换写法或省略。"
    + "舞台说明统一：action 只写简短动作 / 场景本身，不要再套一层「（…）」或写「（旁白）」；narration 只写当前可闻可见的客观内容，不直接宣读人物心理、不用「像是…」猜测动机或声源，也不补出当前场景尚未揭示的设定。"
    + "调度连贯：位置、姿态或话题变化要有过渡，新话题先由在场角色提出或铺垫。";
  if (player) {
    system += "\n【用户角色】「" + player.name + "」（" + player.id + "）由用户本人扮演：只演其他角色与世界对 ta 的回应；" +
      "如本轮说者是 ta，用户输入就是 ta 自己的台词或行动，把选择留给用户。";
  }
  if (player && req.playerView) {
    system += "\n【我的视角】只把「" + player.name + "」已知的事实当作确定信息；ta 尚未知道的事实、线索备注、其他人物目标与秘密属于未公开信息，除非用户输入已公开或剧情已揭示，不得主动揭示真相，可用隐瞒、回避、传闻或误解表现；仍不得替 ta 行动或做决定。";
  }
  if (player && req.speaker === player.id) {
    system += "\n【第二人称叙述】本轮用户以「" + player.name + "」本人的身份发言或行动：旁白、舞台说明与其他角色对白指称 ta 时必须用「你」，不要用「" + player.name + "」或第三人称（此规则优先于旁白口吻的第三人称设定）；不得替 ta 行动、决定或写 ta 的台词，只描写世界反馈、他人反应与后果。";
  }
  const user = player && req.speaker === player.id
    ? "【用户以「" + player.name + "」的身份输入】" + req.userInput
    : "【本轮输入·" + req.speaker + "】" + req.userInput;
  return { system, user };
}
export interface SummaryPrompt { system: string; user: string }

/** 组装摘要调用的 system / user 消息（场景摘要、章节摘要、滚动前情压缩三种）。 */
export function buildSummaryPrompt(req: SummaryRequest): SummaryPrompt {
  const system = [
    "你是剧本的摘要员。只根据提供的正文与已有摘要写摘要：不要编造新事实，不要输出 JSON、标题、列表或解释，只输出摘要正文。",
    req.kind === "recap"
      ? "写一份给玩家角色本人看的第一人称回顾（用第二人称「你」叙述，不是中立的第三方摘要）：围绕「你做了什么」「你的选择带来了什么后果」「还没解开的线索」「你与他人关系的变化」，按玩家角色的可知范围组织；2–5 句、克制、最多 280 字。只依据给出的公开正文与「你已知」信息，不得编造，不得泄漏未给出的隐藏事实、线索真相或他人秘密；不要输出标题、列表、JSON 或解释。"
      : req.kind === "scene"
        ? "写本场的摘要：2–4 句。保留关键事件、人物关系 / 目标变化、未解线索与关键事实；第三人称、克制，最多 180 字。"
        : req.kind === "chapter"
          ? "写本章的摘要：3–6 句，综合本章各场的摘要 / 正文，保留主线推进、关键转折、未解线索与人物关系变化；最多 280 字。"
          : "这是超长场次的前情压缩：把旧正文与已有前情摘要合并成一份连贯的前情摘要，保留重要人物、目标、已发生事件、未解线索与关键事实；删掉重复与琐碎描写，不丢关键事实；最多 260 字。",
    "不要包含「摘要：」或「回顾：」之类的前缀。",
  ].join("\n");
  const user = [
    "【类型】" + (req.kind === "recap" ? "第一人称回顾（你的视角）" : req.kind === "scene" ? "本场摘要" : req.kind === "chapter" ? "本章摘要" : "前情压缩"),
    "【标题】" + req.title + (req.goal ? "｜目标：" + req.goal : ""),
    req.previousSummary ? "【已有前情摘要】" + req.previousSummary : "",
    "【正文 / 旧回合】\n" + req.inputText,
  ].filter(Boolean).join("\n");
  return { system, user };
}
export interface SuggestionPrompt { system: string; user: string }

/** 组装每轮行动建议提示：只用玩家可知信息（已知事实 / 线索标题 / 最近正文），不注入未公开事实或线索备注。 */
export function buildSuggestionPrompt(req: SuggestionRequest): SuggestionPrompt {
  const system = [
    "你是互动叙事剧本的导演助理。回合结束后，给玩家角色提供 2–3 个可选的下一步行动建议，每个都要有代价或风险，帮助推进剧情；只依据下面给出的「玩家可知」信息，不要编造或剧透未给出的真相。",
    "建议不得替玩家角色做决定、不得预先写好 ta 的台词或对白（不要出现引号台词，不要用「你说/我说」句式），只给行动方向（如观察 / 追问 / 沉默 / 冒险等），由玩家自行选择、修改或忽略；不得承诺结果。",
    "只输出一个 JSON 对象，不要 markdown 代码块、不要任何解释或前后缀。格式：{\"options\":[{\"text\":\"...\",\"cost\":\"...\"}]}；options 恰好 2–3 个；text 是一条简短行动方向（≤40 字），cost 是简短代价 / 风险（≤30 字）。",
  ].join("\n");
  const user = [
    "【剧本】" + req.script.title + " — " + req.script.premise,
    "【当前场景】" + req.scene.title + "｜时间：" + req.scene.time + "｜氛围：" + req.scene.mood + (req.scene.goal ? "｜目的：" + req.scene.goal : ""),
    "【你的角色】" + req.playerName + (req.playerGoals.length ? "｜目标：" + req.playerGoals.join("；") : "") + (req.playerInventory.length ? "｜携带：" + req.playerInventory.join("；") : ""),
    "【在场角色】" + (req.castNames.join("、") || "（无）"),
    "【你已知的事实】" + (req.knownFacts.join("；") || "（暂无）"),
    "【未结线索】" + (req.openThreads.join("；") || "（暂无）"),
    "【最近回合】\n" + (req.recent.length ? req.recent.map(t => "#" + t.index + " 输入：" + (t.input || "（无）") + "\n正文：" + (t.text || "（无）")).join("\n") : "（暂无）"),
  ].join("\n");
  return { system, user };
}

/** 解析行动建议 JSON：必须为 2–3 个含非空 text 的选项（长度受限），否则返回 null。 */
export function parseSuggestionOptions(raw: string): SuggestionOption[] | null {
  let obj: unknown;
  try { obj = JSON.parse(raw); } catch {
    const a = raw.indexOf("{"); const b = raw.lastIndexOf("}");
    if (a < 0 || b <= a) return null;
    try { obj = JSON.parse(raw.slice(a, b + 1)); } catch { return null; }
  }
  const list = Array.isArray(obj) ? obj : (obj && typeof obj === "object" ? (obj as { options?: unknown }).options : null);
  if (!Array.isArray(list)) return null;
  const out: SuggestionOption[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const r = item as { text?: unknown; cost?: unknown };
    const text = typeof r.text === "string" ? r.text.trim() : "";
    if (!text || text.length > 80) continue;
    const cost = typeof r.cost === "string" ? r.cost.trim() : "";
    if (cost.length > 60) continue;
    out.push(cost ? { text, cost } : { text });
    if (out.length >= 3) break;
  }
  return out.length >= 2 ? out : null;
}

export interface WrapHintPrompt { system: string; user: string }
/** M3-A 收尾建议提示：只看本场公开正文 / 目标 / 进入退出条件 / 未结线索，只给建议不替用户结束。 */
export function buildWrapHintPrompt(req: WrapHintRequest): WrapHintPrompt {
  const system = [
    "你是互动叙事剧本的导演助理。只根据给出的本场目标、进入与退出条件、已发生的正文与未结线索，判断现在是否适合收尾本场；这只是给用户的建议，不得替用户结束本场、不得改写剧情或做决定。",
    "只输出一个 JSON 对象，不要 markdown 代码块、不要任何解释或前后缀。格式：{\"ready\":true|false,\"reason\":\"...\",\"evidence\":\"...\"}。ready 为布尔值；reason ≤80 字说明理由；evidence 引用本场正文中 1–2 句依据（ready=false 时可为空）。",
  ].join("\n");
  const user = [
    "【剧本】" + req.script.title + " — " + req.script.premise,
    "【本场】" + req.scene.title + (req.scene.goal ? "｜目的：" + req.scene.goal : "") + (req.scene.entryCondition ? "｜进入条件：" + req.scene.entryCondition : "") + (req.scene.exitCondition ? "｜退出条件：" + req.scene.exitCondition : ""),
    "【未结线索】" + (req.openThreads.join("；") || "（暂无）"),
    "【本场回合正文】\n" + (req.turnsText || "（暂无）"),
  ].join("\n");
  return { system, user };
}
export interface DirectorDraftPrompt { system: string; user: string }
/** M3-A 草案提示：scene 只选已有章节 / 地点 / 人物 id；chapter 输出标题 / 目标 / 梗概。只输出 JSON。 */
export function buildDraftPrompt(req: DirectorDraftRequest): DirectorDraftPrompt {
  const kindLine = req.kind === "scene"
    ? "生成『下一场』草案：输出格式 {\"title\":\"...\",\"chapterId\":\"...\",\"locationId\":\"...\",\"time\":\"...\",\"mood\":\"...\",\"goal\":\"...\",\"entryCondition\":\"...\",\"exitCondition\":\"...\",\"cast\":[\"角色id\"],\"ensemble\":[\"群像文本\"]}。chapterId 必须从已有章节 id 中选；locationId 从已有地点 id 中选（可为空字符串）；cast 只能使用已有 character id 且只列仍活跃 / 未归档的在场角色；title ≤40 字，其余字段 ≤200 字；默认放在 baseChapterId 所指章节（若无更好选择）。"
    : "生成『下一章』草案：输出格式 {\"title\":\"...\",\"goal\":\"...\",\"synopsis\":\"...\"}；title ≤40 字，goal ≤120 字，synopsis ≤300 字。";
  const system = [
    "你是互动叙事剧本的编剧 / 导演助理。基于给出的前情摘要（M2）、关键事实、线索、人物状态、章 / 场与地点列表，为剧本生成下一场或下一章草案；必须与既有事实、人物生死 / 归档状态一致，只能引用给出的 id，不得编造不存在的章节 / 地点 / 人物 id。",
    "草案只是建议，将由用户编辑确认后才落库；不要替用户直接创建。",
    kindLine,
    "只输出一个 JSON 对象，不要 markdown 代码块、不要任何解释或前后缀。",
  ].join("\n");
  const user = [
    "【剧本】" + req.script.title + " — " + req.script.premise + (req.kind === "scene" && req.baseChapterId ? "｜建议章：" + req.baseChapterId : ""),
    "【前情与现状】\n" + (req.contextText || "（暂无）"),
    "【已有章节】" + (req.chapters.map(c => c.id + "=" + c.title).join("；") || "（暂无）"),
    "【已有地点】" + (req.locations.map(l => l.id + "=" + l.name).join("；") || "（暂无）"),
    "【人物表】" + (req.characters.map(c => c.id + "=" + c.name + "(" + c.tier + "," + c.lifecycle + ")").join("；") || "（暂无）"),
  ].join("\n");
  return { system, user };
}
/** 从 LLM 文本中提取 JSON 对象（容忍 markdown 代码块 / 前后说明）；不是对象返回 null。 */
export function parseDirectorJson(raw: string): unknown | null {
  const text = String(raw || "").trim();
  let obj: unknown;
  try { obj = JSON.parse(text); } catch {
    const a = text.indexOf("{"); const b = text.lastIndexOf("}");
    if (a < 0 || b <= a) return null;
    try { obj = JSON.parse(text.slice(a, b + 1)); } catch { return null; }
  }
  return obj && typeof obj === "object" && !Array.isArray(obj) ? obj : null;
}
/** 解析并归一化收尾建议（ready 必须布尔；reason 非空 ≤200；evidence ≤300）。 */
export function parseWrapHint(raw: string | unknown): WrapHintResponse | null {
  const obj = typeof raw === "string" ? parseDirectorJson(raw) : raw;
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
  const r = obj as Record<string, unknown>;
  if (typeof r.ready !== "boolean") return null;
  const reason = typeof r.reason === "string" ? r.reason.trim().slice(0, 200) : "";
  if (!reason) return null;
  const evidence = typeof r.evidence === "string" ? r.evidence.trim().slice(0, 300) : "";
  return { ready: r.ready, reason, evidence };
}
export interface ReviewPrompt { system: string; user: string }
/** M3 生态 · 人工评审：组装 LLM 辅助评审提示（一致性 / 知识泄露 / 文风；只输出 JSON）。 */
export function buildReviewPrompt(req: ReviewRequest): ReviewPrompt {
  const system = [
    "你是互动叙事剧本的独立评审助理。只基于给出的固定 10 轮长场景正文、角色知识边界、玩家可知范围与剧本文风做评审，不修改内容、不续写。",
    "检查三个维度：1) consistency 一致性：是否与已给事实 / 人物状态 / 线索 / 前文矛盾；死亡 / 不在场角色是否发言；是否存在突兀的状态跳跃或失忆；2) knowledge 知识泄露：角色是否说出自己不知道且尚未公开的事实；旁白是否提前揭示玩家未知事实或隐藏线索备注；角色是否替玩家角色做了决定；3) style 文风：是否符合剧本文风与旁白口吻（style / narratorTone），是否有重复、出戏、格式残留（JSON / Markdown 标记）、节奏失衡。",
    "只输出一个 JSON 对象，不要 markdown 代码块、不要任何解释或前后缀。格式：{\"consistency\":{\"score\":0-100,\"issues\":[\"...\"]},\"knowledge\":{\"score\":0-100,\"issues\":[\"...\"]},\"style\":{\"score\":0-100,\"issues\":[\"...\"]},\"verdict\":\"pass|warn|fail\",\"summary\":\"...\"}。score 越高越好；issues 只列具体问题并注明回合号（如「Turn 03：…」）；无问题数组为空；verdict 综合判定：pass 无重大问题、warn 有需人工确认的问题、fail 有严重问题。",
  ].join("\n");
  const user = [
    "【剧本】" + req.script.title + " — " + req.script.premise,
    "【文风】" + (req.style || "（未设置）"),
    "【旁白口吻】" + (req.narratorTone || "（未设置）"),
    "【本场】" + req.scene.title + "｜目的：" + (req.scene.goal || "—") + "｜时间：" + (req.scene.time || "—") + "｜氛围：" + (req.scene.mood || "—"),
    ...(req.playerName ? ["【玩家角色】" + req.playerName, "【玩家已知事实】" + (req.playerKnownFacts.join("；") || "（暂无）"), "【玩家未知事实（不得提前泄漏）】" + (req.playerHiddenFacts.join("；") || "（暂无）")] : []),
    "【各角色知识边界】\n" + (req.knownByCharacter.map(c => c.name + "（" + c.id + "）已知：" + (c.knownFacts.join("；") || "（无）")).join("\n") || "（无）"),
    "【隐藏线索备注（不得提前泄漏）】\n" + (req.hiddenThreadNotes.join("\n") || "（暂无）"),
    "【固定 10 轮长场景正文】\n" + req.turns.map(t => "Turn " + String(t.index + 1).padStart(2, "0") + "（" + t.speakerLabel + "）输入：" + (t.input || "（无）") + "\n" + t.text).join("\n\n"),
  ].join("\n");
  return { system, user };
}
function normalizeReviewDim(raw: unknown): ReviewDimension | null { if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null; const r = raw as Record<string, unknown>; if (typeof r.score !== "number" || !Number.isFinite(r.score)) return null; const issues = Array.isArray(r.issues) ? r.issues.filter(x => typeof x === "string").map(x => x.trim()).filter(Boolean).slice(0, 20).map(x => x.slice(0, 400)) : []; return { score: Math.max(0, Math.min(100, Math.round(r.score))), issues }; }
/** 解析 LLM 评审 JSON（容错代码块 / 前后说明）；三个维度必须含数值 score，越界分数截断到 0–100。 */
export function parseReviewResult(raw: string): Omit<ReviewResponse, "raw" | "usage"> | null {
  const obj = parseDirectorJson(raw); if (!obj) return null;
  const r = obj as Record<string, unknown>; const consistency = normalizeReviewDim(r.consistency); const knowledge = normalizeReviewDim(r.knowledge); const style = normalizeReviewDim(r.style);
  if (!consistency || !knowledge || !style) return null;
  const verdict = r.verdict === "pass" || r.verdict === "warn" || r.verdict === "fail" ? r.verdict : (consistency.score < 60 || knowledge.score < 60 ? "fail" : (consistency.score < 80 || knowledge.score < 80 || style.score < 80 ? "warn" : "pass"));
  return { consistency, knowledge, style, verdict, summary: typeof r.summary === "string" ? r.summary.trim().slice(0, 1000) : "" };
}
export interface WorkshopPrompt { system: string; user: string }
function langLine(seed: WorkshopSeed): string {
  return seed.language === "en" ? "【输出语言】English（除 JSON 字段名外，所有正文内容用英文输出，长度上限按字符计）。" : "【输出语言】简体中文（长度上限按字符计）。";
}
function seedLine(seed: WorkshopSeed): string {
  return "【灵感种子】" + (seed.idea ? "念头：" + seed.idea + "；" : "") + "题材：" + (seed.genres.join("、") || "自选") + "；基调：" + (seed.tones.join("、") || "自选") + "；篇幅：一章一场；分级：" + (seed.rating === "all" ? "全年龄" : "青春向") + "；";
}
/** M4 剧本工坊公开区提示：只输出 public 对象（严格 JSON）。 */
export function buildWorkshopPremisePrompt(req: WorkshopPremiseRequest): WorkshopPrompt {
  const schema = "{\"title\":\"≤40字\",\"premise\":\"一句话前提≤80字\",\"intro\":\"Markdown 公开介绍≤1200字\",\"tags\":[\"题材/基调标签≤6\"],\"style\":\"文风≤200字\",\"narratorTone\":\"旁白口吻≤120字\",\"rules\":[\"写作边界/规则≤8条\"],\"locations\":[{\"ref\":\"l1\",\"name\":\"地点名\",\"description\":\"公开描述\"}],\"cast\":[{\"ref\":\"c1\",\"name\":\"姓名≤20字\",\"role\":\"身份\",\"publicBio\":\"公开简介≤200字不超过2句\",\"personality\":\"性格\",\"speechStyle\":\"说话风格\",\"tier\":\"lead|recurring|arc\",\"playable\":true|false,\"initialLocationRef\":\"l1\",\"mood\":\"初始情绪\",\"goals\":[\"初始目标\"],\"inventory\":[\"携带物\"],\"onstage\":true|false}],\"openingScene\":{\"title\":\"场名≤40字\",\"locationRef\":\"l1\",\"time\":\"时间\",\"mood\":\"氛围\",\"goal\":\"本场目的≤200字\",\"entryCondition\":\"\",\"exitCondition\":\"\",\"onstageRefs\":[\"c1\",\"c2\"],\"ensemble\":[\"群像文本\"]},\"starterLore\":[{\"ref\":\"lore1\",\"title\":\"公开设定标题\",\"content\":\"公开设定内容\",\"keys\":[\"关键词\"],\"constant\":false}],\"starterFacts\":[{\"ref\":\"f0\",\"content\":\"公开事实≤200字\",\"certainty\":0.9}]}";
  const sectionNote = req.section && req.section !== "all"
    ? "本次是局部重抽，只重新生成 " + req.section + " 对应部分（public=标题/前提/介绍/标签/文风/旁白口吻/规则；cast=人物表；scene=第一场）；其余字段请保持与给定现有草案一致，ref 必须与现有草案完全相同，不要改动引用关系。"
    : "生成完整公开区。";
  const system = [
    "你是互动叙事剧本的工坊编剧：根据用户的灵感种子，创作一部原创短篇互动剧本的『公开引子』。必须原创，不模仿 / 不引用任何现有作品、角色、IP、真实人物；不输出外部作品名 / 角色名 / 台词改写；拒绝违法、仇恨、露骨性内容、真实人物指控。",
    "只输出一个 JSON 对象，不要 markdown 代码块、不要任何解释或前后缀；严格遵守数量与长度限制：地点 2–4 个；人物 3–5 位（首位通常为主角 lead）；公开事实 ≤3 条；公开设定 ≤6 条；第一场 onstageRefs 至少 1 人且只能引用 cast 中的 ref；ref 只需在本集合内唯一：地点 l1…、人物 c1…、公开事实 f0…、设定 lore1…（公开事实与隐藏事实是不同集合，可同名，但建议公开事实从 f0 起）。",
    "公开区只写首页 / 剧本介绍 / 玩家第一眼能看到的钩子与公开人物简介；绝不得出现隐藏事实、线索真相、人物秘密、揭晓节奏或『真相是…』。人物的公开简介最多 2 句，不得泄露秘密。",
    "可扮演性：给 public.cast[] 标 playable；只有不含隐藏信息、适合玩家代入的角色（通常为主角）标 true，至少 1 位；知情者 / 清算者标 false。",
    ...(req.seed.length === "two_chapter_arc" ? ["本次为两章完整弧光（后续会另生成两章章节与场次）：公开人物与地点需能支撑两章故事（人物 3–5、地点 2–4，至少 1 位明显适合玩家代入的 playable 主角）；openingScene 仍按格式输出作为第一场参考（后续可能被章节场次结果覆盖）。"] : []),
    sectionNote,
    ...(req.direction ? ["【用户微调方向】" + req.direction + "。仅把这段话当作写作 / 风格 / 侧重方向；仍必须严格遵守上面的 JSON 格式、数量、长度、公开 / 隐藏隔离与引用规则，不得改变输出结构。"] : []),
    ...(req.userName ? ["【用户指定角色】用户提示词中的 {{USER}} 已替换为「" + req.userName + "」：必须在 public.cast 中创建一位名字精确等于「" + req.userName + "」的可扮演角色（playable=true，tier 用 lead 或 recurring，公开简介合理、初始位置合法，且必须加入第一场 openingScene.onstageRefs 初始在场）；不得与其他人重名，不得让 ta 知道任何隐藏事实或秘密。"] : []),
    langLine(req.seed),
  ].join("\n");
  const user = [
    seedLine(req.seed),
    req.currentPublic ? "【现有公开草案（局部重抽参考）】\n" + JSON.stringify(req.currentPublic) : "",
    "【输出 JSON 结构】" + schema,
  ].filter(Boolean).join("\n");
  return { system, user };
}
/** M4 剧本工坊隐藏区提示：基于公开区生成 hidden 对象（严格 JSON）；两章模式追加 ending 与章场引用。 */
export function buildWorkshopTruthPrompt(req: WorkshopTruthRequest): WorkshopPrompt {
  const isArc = req.seed.length === "two_chapter_arc";
  const schema = isArc
    ? "{\"facts\":[{\"ref\":\"f1\",\"content\":\"隐藏事实内容≤300字\",\"certainty\":0.9,\"knownByRefs\":[\"c2\"]}],\"threads\":[{\"ref\":\"t1\",\"title\":\"线索标题\",\"status\":\"open|advanced|resolved|abandoned\",\"note\":\"线索真相备注≤300字\",\"relatedRefs\":[\"c1\",\"c2\"]}],\"secrets\":[{\"ref\":\"s1\",\"subjectRef\":\"c2\",\"text\":\"人物秘密≤300字\",\"knownByRefs\":[\"c3\"]}],\"revealPlan\":[{\"stage\":\"hook|mid|twist|resolution\",\"text\":\"揭晓节奏≤200字\",\"chapterRef\":\"ch1\",\"sceneRef\":\"s1\"}],\"ending\":{\"text\":\"终局真相 / 真正结局≤600字\",\"goal\":\"玩家可感知的收束方向≤200字（可选）\"}}"
    : "{\"facts\":[{\"ref\":\"f1\",\"content\":\"隐藏事实内容≤300字\",\"certainty\":0.9,\"knownByRefs\":[\"c2\"]}],\"threads\":[{\"ref\":\"t1\",\"title\":\"线索标题\",\"status\":\"open|advanced|resolved|abandoned\",\"note\":\"线索真相备注≤300字\",\"relatedRefs\":[\"c1\",\"c2\"]}],\"secrets\":[{\"ref\":\"s1\",\"subjectRef\":\"c2\",\"text\":\"人物秘密≤300字\",\"knownByRefs\":[\"c3\"]}],\"revealPlan\":[{\"stage\":\"hook|mid|twist\",\"text\":\"揭晓节奏≤200字\"}]}";
  const system = [
    "你是互动叙事剧本的工坊编剧：基于给定的公开引子，创作这部原创短篇互动剧本的『隐藏真相』。必须原创，不模仿 / 不引用任何现有作品、角色、IP、真实人物。",
    "只输出一个 JSON 对象，不要 markdown 代码块、不要任何解释或前后缀。隐藏事实 1–5 条；线索 ≤4 条；人物秘密 ≤5 条；揭晓节奏 ≤4 条；所有 ref 唯一（f1/f2、t1、s1），人物引用只能用公开区中已有的 cast ref。",
    "篇幅精简：每条隐藏事实 / 线索备注 / 人物秘密用 1–2 句写清（建议 30–120 字，避免堆砌修饰、重复同义信息或长篇解释）；揭晓节奏每条一句话；在信息完整的前提下控制输出长度。",
    ...(isArc ? ["两章完整弧光：hidden.revealPlan 至少 2 条，并用 chapterRef / sceneRef 指向 public.chapters 中已有的 ch1 / ch2 与场次 ref（s1..）；必须输出 hidden.ending.text（终局真相 / 真正结局，≤600 字）与可选 hidden.ending.goal（玩家可感知的收束方向）；终局关键必须同时落入至少一条隐藏事实的 knownByRefs（由某 NPC 知道）或线索 note / 人物秘密中，避免主演出无从得知结局。"] : []),
    "隔离：隐藏区写真相、谁知道什么、线索备注、人物秘密、揭晓节奏；不得与公开区出现同一段未公开文本（公开区已有的人物名 / 地名可以出现）。",
    "知识边界：knownByRefs 只列应当知道该隐藏事实 / 秘密的 NPC（可为空 / 无人知道），且不得包含任何 playable=true 的角色；subjectRef 是秘密关于谁，可以是 playable 角色（但 ta 不知情）；playable 的角色不能知道任何隐藏事实或秘密。尽量让每条隐藏事实至少被一位 NPC 知道，或在线索备注 / 人物秘密 / 揭晓节奏中提到它。",
    "引用规则：knownByRefs、subjectRef、relatedRefs 只能填人物 cast 的 ref（c1、c2…），绝不能填地点 ref（l1…）或设定 ref；relatedRefs 表示关联人物不是地点。",
    "防泄露：隐藏区写公开引子没有说出的真相、动机、秘密与揭晓节奏；不要逐句照抄公开介绍 / 公开设定里的描述句（如把公开介绍的原句搬进线索备注或秘密），可提到人物名、地名或公开事件，但表述要为新增真相服务；公开引子与隐藏区不能出现同一段未公开原文。",
    "一致性：线索备注要与隐藏事实一致；不要凭空添加公开区没有的 cast ref；第一场未出场角色不要写成在场。",
    req.section === "hidden" ? "本次是局部重抽，只重新生成隐藏区；ref 风格与条目数量可参考现有隐藏区，但不要修改公开区。" : "",
    ...(req.direction ? ["【用户微调方向】" + req.direction + "。仅把这段话当作写作 / 侧重方向；仍必须严格遵守上面的 JSON 格式、数量、长度、公开 / 隐藏隔离、人物引用与 playable 约束，不得改变输出结构。"] : []),
    ...(req.userName ? ["【用户指定角色】public.cast 中名为「" + req.userName + "」的角色是用户指定的可扮演角色（playable=true）：绝不能把 ta 列入 hidden.facts[].knownByRefs、hidden.secrets[].knownByRefs，也不要把 ta 当作任何隐藏事实的知情者；ta 可以作为 hidden.secrets[].subjectRef 或 threads[].relatedRefs。"] : []),
    langLine(req.seed),
  ].filter(Boolean).join("\n");
  const pub = req.publicDraft;
  // 只把隐藏区真正需要的公开字段送给模型（不重复送 style / narratorTone / rules 等），减少 prompt token。
  const compactPublic = {
    title: pub.title, premise: pub.premise, intro: pub.intro,
    locations: pub.locations.map(l => ({ ref: l.ref, name: l.name, description: l.description })),
    cast: pub.cast.map(c => ({ ref: c.ref, name: c.name, role: c.role, publicBio: c.publicBio, playable: c.playable, initialLocationRef: c.initialLocationRef })),
    chapters: pub.chapters.map(ch => ({
      ref: ch.ref, title: ch.title, arcStage: ch.arcStage, synopsis: ch.synopsis,
      scenes: ch.scenes.map(sc => ({ ref: sc.ref, title: sc.title, locationRef: sc.locationRef, goal: sc.goal, beat: sc.beat, onstageRefs: sc.onstageRefs })),
    })),
    starterLore: pub.starterLore, starterFacts: pub.starterFacts,
  };
  const user = [
    seedLine(req.seed),
    "【公开引子】\n" + JSON.stringify(compactPublic),
    req.currentHidden ? "【现有隐藏草案（局部重抽参考）】\n" + JSON.stringify(req.currentHidden) : "",
    "【输出 JSON 结构】" + schema,
  ].filter(Boolean).join("\n");
  return { system, user };
}
/** M4 剧本工坊两章完整弧光：章节与场次提示（严格 JSON，2 章 × 2–3 场）。 */
export function buildWorkshopScenesPrompt(req: WorkshopScenesRequest): WorkshopPrompt {
  const pub = req.publicDraft;
  const castList = pub.cast.map(c => c.ref + "=" + c.name + (c.playable ? "（playable）" : "") + "@" + (c.initialLocationRef || "?")).join("；");
  const locList = pub.locations.map(l => l.ref + "=" + l.name).join("；");
  const redraw = req.currentChapters
    ? "本次是局部重抽：请保持与现有草案相同的章节数（2 章）、每章场次数与章节 / 场次 ref（ch1/ch2 与 s1..）；只重新生成场次内容（未锁定的字段），不要改变引用关系。现有草案：\n" + JSON.stringify(req.currentChapters)
    : "生成完整两章章节与场次。";
  const schema = "{\"chapters\":[{\"ref\":\"ch1\",\"title\":\"第一章标题≤40字\",\"goal\":\"本章目的≤200字\",\"synopsis\":\"公开向梗概≤400字（不写反转与真相）\",\"arcStage\":\"setup|rising|turn|climax|resolution\",\"scenes\":[{\"ref\":\"s1\",\"title\":\"场名≤40字\",\"locationRef\":\"l1\",\"time\":\"时间\",\"mood\":\"氛围\",\"beat\":\"hook|setup|turn|climax|resolution\",\"goal\":\"本场目的≤200字\",\"entryCondition\":\"\",\"exitCondition\":\"\",\"onstageRefs\":[\"c1\",\"c2\"],\"ensemble\":[\"群像文本\"]}]}]}";
  const system = [
    "你是互动叙事剧本的工坊编剧：基于给定的公开引子，为一部两章完整弧光的原创短篇互动剧本生成『章节与场次』结构。必须原创，不模仿 / 不引用任何现有作品、角色、IP、真实人物。",
    "只输出一个 JSON 对象，不要 markdown 代码块、不要任何解释或前后缀；结构为 {\"chapters\":[...]}。必须恰好 2 章（ch1 / ch2），每章 2–3 场，总场次 4–6；场次 ref 全局唯一（s1..sN），章节 ref 固定 ch1 / ch2。",
    "两章弧光：第一章起势 / 引入冲突 / 第一次转折（arcStage 用 setup 或 rising，场次 beat 可用 hook / setup / turn）；第二章升级 / 高潮 / 收束（arcStage 用 climax 或 resolution，最后一场 beat 必须是 resolution，可有一场 climax 在它之前）。每一章必须有明确目的与公开向梗概。",
    "引用规则：locationRef 只能填公开区已有地点 ref（" + locList + "）；onstageRefs / ensemble 中的人物只能使用已有 cast ref（" + castList + "）；每场 onstageRefs 至少 1 人；第一场 must 包含至少 1 位 playable 角色" + (req.userName ? "，且必须包含用户指定角色「" + req.userName + "」" : "") + "；不得编造不存在的 ref。",
    "公开向：章标题 / 目标 / 公开梗概与场次各字段都会对玩家可见，只写钩子与收束方向，不得出现隐藏真相、反转、终局答案或「真相是…」。",
    redraw,
    ...(req.direction ? ["【用户微调方向】" + req.direction + "。仅把这段话当作写作 / 节奏 / 侧重方向；仍必须严格遵守上面的 JSON 格式、数量、长度、公开 / 隐藏隔离与引用规则，不得改变输出结构。"] : []),
    ...(req.userName ? ["【用户指定角色】「" + req.userName + "」是用户指定的可扮演角色（playable=true）：第一场与至少一场后续场次应合理安排 ta 的在场，至少第一场 onstageRefs 必须包含 ta。"] : []),
    langLine(req.seed),
  ].join("\n");
  const user = [
    seedLine(req.seed),
    "【公开区基底】\n" + JSON.stringify({ title: pub.title, premise: pub.premise, intro: pub.intro, locations: pub.locations.map(l => ({ ref: l.ref, name: l.name, description: l.description })), cast: pub.cast.map(c => ({ ref: c.ref, name: c.name, role: c.role, publicBio: c.publicBio, playable: c.playable, initialLocationRef: c.initialLocationRef })), openingScene: pub.chapters?.[0]?.scenes?.[0] }),
    "【输出 JSON 结构】" + schema,
  ].join("\n");
  return { system, user };
}
/** M4 剧本工坊可选的章节 / 场次脚本化数据（两章模式测试与演示用）。 */
export function scriptedWorkshopChaptersData(): Record<string, unknown> {
  return {
    chapters: [
      {
        ref: "ch1", title: "第一章 · 退潮", goal: "确认钟声来源并找到账簿线索", synopsis: "退潮时分，沈砚来到钟楼，守钟人白禾守在门前；三声钟响之后，柜台钥匙出现在众人眼前。", arcStage: "setup",
        scenes: [
          { ref: "s1", title: "潮汐钟楼", locationRef: "l1", time: "退潮时分", mood: "潮冷", beat: "hook", goal: "与守钟人交谈并确认钟声异样", entryCondition: "", exitCondition: "取得进入钟楼中层的许可", onstageRefs: ["c1", "c2"], ensemble: ["码头船工"] },
          { ref: "s2", title: "钟楼中层", locationRef: "l1", time: "入夜", mood: "压抑", beat: "turn", goal: "搜查零件柜并找到失踪账簿的线索", entryCondition: "从白禾处得到钥匙", exitCondition: "账簿下落指向码头账房", onstageRefs: ["c1", "c2"], ensemble: [] },
        ],
      },
      {
        ref: "ch2", title: "第二章 · 潮落", goal: "在码头账房对质并揭开地契真相", synopsis: "线索把沈砚引向码头账房；账簿与地契拼出旧案全貌，退潮的钟声终于有了答案。", arcStage: "resolution",
        scenes: [
          { ref: "s3", title: "码头账房", locationRef: "l2", time: "深夜", mood: "紧绷", beat: "turn", goal: "向陆晚舟核对旧账与地契", entryCondition: "带着账簿线索抵达账房", exitCondition: "陆晚舟承认地契存在", onstageRefs: ["c1", "c3"], ensemble: [] },
          { ref: "s4", title: "账房对峙", locationRef: "l2", time: "深夜", mood: "激烈", beat: "climax", goal: "在账房对峙中揭开地契归属", entryCondition: "陆晚舟承认地契存在", exitCondition: "真相摆上桌面", onstageRefs: ["c1", "c3"], ensemble: [] },
          { ref: "s5", title: "潮落后的清晨", locationRef: "l1", time: "清晨", mood: "平静", beat: "resolution", goal: "决定如何公开真相并收束旧案", entryCondition: "地契真相已经揭开", exitCondition: "旧案尘埃落定", onstageRefs: ["c1", "c2"], ensemble: ["码头船工"] },
        ],
      },
    ],
  };
}
export interface ScribePrompt { system: string; user: string }

/** 组装场记调用的 system / user 消息：在场角色完整状态 + 其余角色精简位置 / 存活状态，减少 prompt token。 */
export function buildScribePrompt(req: ScribeRequest): ScribePrompt {
  const castList = req.scene.cast.map(id => id + "=" + (req.characterNames[id] || id)).join("、");
  const factList = Object.entries(req.state.facts).map(([id, f]) => id + "=" + f.content).join("；") || "（暂无）";
  const castSet = new Set(req.scene.cast);
  const castStates = req.scene.cast.map(id => req.state.characters[id]).filter((c): c is NonNullable<typeof c> => !!c).map(c => JSON.stringify(c));
  const otherStates = Object.values(req.state.characters).filter(c => !castSet.has(c.id)).map(c => c.id + "@" + c.locationId + "/" + c.aliveStatus);
  const stateCard = castStates.join("\n") + (otherStates.length ? "\n（非在场 / 不可操作角色：" + otherStates.join("、") + "）" : "");
  const sys = [
    "你是场记（chronicler）。只根据本轮正文提取状态变化，只输出一个 JSON 对象：{\"operations\":[...]}（无变化输出 {\"operations\":[]}）；不要 markdown 代码块，不要解释。",
    "每条操作形如 {\"id\":\"op-1\",\"op\":{...},\"evidence\":\"正文逐字依据\"}：外层 op 必须是对象（不能是字符串），一条操作只写一个变化；evidence 摘正文中最短原句（约 8–30 字），逐字引用，不改写、不复述整段。",
    "在场且可行动的角色 id：" + castList + "。只能操作这些角色；不在场、已死亡的角色不能操作。",
    "已有事实 id：" + factList + "。不要编造不存在的 characterId、toLocationId、factId、threadId。",
    "允许的 op 类型与字段（只能用这些）：",
    "- {\"op\":\"setMood\",\"characterId\":\"rai\",\"mood\":\"紧张\"}",
    "- {\"op\":\"move\",\"characterId\":\"rai\",\"toLocationId\":\"tower\"}",
    "- {\"op\":\"setAliveStatus\",\"characterId\":\"mira\",\"status\":\"injured\"}（alive/injured/unconscious/dead/missing）",
    "- {\"op\":\"addCondition\",\"characterId\":\"mira\",\"condition\":\"肋部有伤\"} / {\"op\":\"removeCondition\",...}",
    "- {\"op\":\"addGoal\",\"characterId\":\"rai\",\"goal\":\"...\"} / {\"op\":\"removeGoal\",...}；addItem/removeItem 字段 item",
    "- {\"op\":\"setRelationship\",\"characterId\":\"rai\",\"targetId\":\"mira\",\"stance\":\"friendly|neutral|wary|hostile|ally\",\"trust\":10}",
    "- 全局新事实：{\"op\":\"addFact\",\"factId\":\"f-new-1\",\"content\":\"事实内容\",\"certainty\":0.8}；角色得知事实：{\"op\":\"learnFact\",\"characterId\":\"rai\",\"factId\":\"f-new-1\"}（同批 addFact 在前；已有事实直接用已有 id）",
    "- {\"op\":\"advanceThread\",\"threadId\":\"t1\",\"status\":\"advanced\",\"note\":\"...\"}",
    "- 引入场次人物（仅当正文出现新的具名非路人时；唯一可新造人的 op）：{\"op\":\"introduceCharacter\",\"characterId\":\"bit-<短英文id>\",\"name\":\"人物名\",\"role\":\"身份\",\"locationId\":\"dock\",\"purpose\":\"目的/一句话\"}；不得与已有角色同名，每场最多 3 人；背景路人只写旁白不建人物。",
    "禁止：不要使用 addFact 的 fact 字段（必须用 factId/content/certainty）；不要为每个角色重复 addFact 同一条事实；不要输出未列出的字段或未知 op，也不要附加 evidence_note 之类的说明字段。",
    ...(req.playerId ? ["用户角色（" + req.playerId + "=" + (req.characterNames[req.playerId] || req.playerId) + "）由用户本人扮演：只记录 ta 行动造成的客观后果（位置、物品、受伤、情绪、学到事实等），不替 ta 发言或做决定。"] : []),
    "当前状态卡（仅供参考，不要原样输出；在场角色完整、其余仅位置 / 存活状态）：",
    stateCard,
  ].join("\n");
  return { system: sys, user: "【本轮正文】\n" + req.turnText };
}
/** OpenAI 适配器：单次调用 + 90s 超时；JSON 解析失败抛错由上层重试 / 422。 */
export function openAIAdapter(cfg: OpenAIConfig): LLMAdapter {
  return {
    name: "openai-compatible",
    async performStage(req, onToken) {
      const prompt = buildStagePrompt(req);
      const messages = [
        { role: "system", content: prompt.system },
        { role: "user", content: prompt.user },
      ];
      const result = onToken
        ? await callChatStream(cfg, cfg.stageModel, messages, cfg.temperature ?? 0.8, onToken, req.signal)
        : await callChat(cfg, cfg.stageModel, messages, cfg.temperature ?? 0.8, req.signal);
      const raw = result.content;
      const blocks = parseStageResponse(raw, !!req.strictCharacterId);
      if (!blocks) throw new Error("演出输出不是合法舞台块 JSON：" + raw.slice(0, 200));
      return { blocks, raw, usage: result.usage };
    },
    async performSummary(req) {
      const prompt = buildSummaryPrompt(req);
      const result = await callChat(cfg, cfg.summaryModel || cfg.scribeModel || cfg.stageModel, [
        { role: "system", content: prompt.system },
        { role: "user", content: prompt.user },
      ], 0.2);
      return { text: String(result.content || "").trim(), raw: result.content, usage: result.usage };
    },
    async performSuggestions(req) {
      const prompt = buildSuggestionPrompt(req);
      const model = cfg.summaryModel || cfg.scribeModel || cfg.stageModel;
      const result = await callChat(cfg, model, [
        { role: "system", content: prompt.system },
        { role: "user", content: prompt.user },
      ], 0.7);
      const options = parseSuggestionOptions(result.content);
      if (!options) throw new Error("行动建议输出不是 2–3 个合法选项 JSON：" + String(result.content || "").slice(0, 200));
      return { options, raw: result.content, usage: result.usage };
    },
    async performWrapHint(req) {
      const prompt = buildWrapHintPrompt(req);
      const model = cfg.summaryModel || cfg.scribeModel || cfg.stageModel;
      const result = await callChat(cfg, model, [
        { role: "system", content: prompt.system },
        { role: "user", content: prompt.user },
      ], 0.2);
      const hint = parseWrapHint(result.content);
      if (!hint) throw new Error("收尾建议输出不是合法 JSON：" + String(result.content || "").slice(0, 160));
      return { ...hint, raw: result.content, usage: result.usage };
    },
    async performDraft(req) {
      const prompt = buildDraftPrompt(req);
      const model = cfg.summaryModel || cfg.scribeModel || cfg.stageModel;
      const result = await callChat(cfg, model, [
        { role: "system", content: prompt.system },
        { role: "user", content: prompt.user },
      ], 0.6);
      const draft = parseDirectorJson(result.content);
      if (!draft) throw new Error("草案输出不是合法 JSON：" + String(result.content || "").slice(0, 160));
      return { draft, raw: result.content, usage: result.usage };
    },
    async performReview(req) {
      const prompt = buildReviewPrompt(req);
      const model = cfg.summaryModel || cfg.scribeModel || cfg.stageModel;
      const result = await callChat(cfg, model, [
        { role: "system", content: prompt.system },
        { role: "user", content: prompt.user },
      ], 0.2);
      const parsed = parseReviewResult(result.content);
      if (!parsed) throw new Error("评审输出不是合法 JSON：" + String(result.content || "").slice(0, 160));
      return { ...parsed, raw: result.content, usage: result.usage };
    },
    async performWorkshopPremise(req) {
      const prompt = buildWorkshopPremisePrompt(req);
      const model = req.model || cfg.summaryModel || cfg.scribeModel || cfg.stageModel;
      const ctrl = new AbortController(); const timer = setTimeout(() => ctrl.abort(), 90000);
      try {
        const result = await callChat(cfg, model, [
          { role: "system", content: prompt.system },
          { role: "user", content: prompt.user },
        ], 0.75, ctrl.signal);
        const data = parseDirectorJson(result.content);
        if (!data) throw new Error("剧本工坊公开区输出不是合法 JSON：" + String(result.content || "").slice(0, 160));
        return { data, raw: result.content, usage: result.usage };
      } finally { clearTimeout(timer); }
    },
    async performWorkshopTruth(req) {
      const prompt = buildWorkshopTruthPrompt(req);
      const model = req.model || cfg.summaryModel || cfg.scribeModel || cfg.stageModel;
      const ctrl = new AbortController(); const timer = setTimeout(() => ctrl.abort(), 90000);
      try {
        const result = await callChat(cfg, model, [
          { role: "system", content: prompt.system },
          { role: "user", content: prompt.user },
        ], 0.75, ctrl.signal);
        const data = parseDirectorJson(result.content);
        if (!data) throw new Error("剧本工坊隐藏真相输出不是合法 JSON：" + String(result.content || "").slice(0, 160));
        return { data, raw: result.content, usage: result.usage };
      } finally { clearTimeout(timer); }
    },
    async performWorkshopScenes(req) {
      const prompt = buildWorkshopScenesPrompt(req);
      const model = req.model || cfg.summaryModel || cfg.scribeModel || cfg.stageModel;
      const ctrl = new AbortController(); const timer = setTimeout(() => ctrl.abort(), 90000);
      try {
        const result = await callChat(cfg, model, [
          { role: "system", content: prompt.system },
          { role: "user", content: prompt.user },
        ], 0.7, ctrl.signal);
        const data = parseDirectorJson(result.content);
        if (!data) throw new Error("剧本工坊章节场次输出不是合法 JSON：" + String(result.content || "").slice(0, 160));
        return { data, raw: result.content, usage: result.usage };
      } finally { clearTimeout(timer); }
    },
    async performScribe(req) {
      const prompt = buildScribePrompt(req);
      const result = await callChat(cfg, cfg.scribeModel, [
        { role: "system", content: prompt.system },
        { role: "user", content: prompt.user },
      ], 0.1, req.signal);
      const raw = result.content;
      let parsed: unknown;
      try { parsed = JSON.parse(raw); } catch { throw new Error("场记输出不是合法 JSON：" + raw.slice(0, 120)); }
      // 原始 parsed 交给引擎 normalizeOperations / validateOperations：缺失 operations、非数组等畸形输出不再被适配器吞成 []。
      return { operations: parsed as unknown as unknown[], raw, usage: result.usage };
    },
  };
}

/** M4 剧本工坊：确定性脚本化草案（测试 / 无网络演示用；原创短篇）。 */
export function scriptedWorkshopPremiseData(): Record<string, unknown> {
  return {
    title: "（脚本化）退潮钟楼",
    premise: "海港的钟楼在退潮后响起不属于它的钟声。",
    intro: "一座临海小城的钟楼在退潮时会自己敲响。你受命调查这桩旧闻，从潮汐、账簿与守钟人之间寻找答案。",
    tags: ["海港", "悬疑"],
    style: "冷峻、潮湿、克制",
    narratorTone: "第三人称冷峻，只写可见可闻",
    rules: ["不替玩家角色做决定", "隐藏真相不得主动剧透"],
    locations: [
      { ref: "l1", name: "旧钟楼", description: "城区边缘的旧钟楼，石阶常年潮湿。" },
      { ref: "l2", name: "码头账房", description: "码头边的账房，夜里只剩一盏灯。" },
    ],
    cast: [
      { ref: "c1", name: "沈砚", role: "归乡的验尸人", publicBio: "归乡的验尸人，习惯从细节里找答案。", personality: "冷静、敏锐", speechStyle: "简短克制", tier: "lead", playable: true, initialLocationRef: "l1", mood: "警觉", goals: ["查明钟声来源"], inventory: ["旧怀表"], onstage: true },
      { ref: "c2", name: "白禾", role: "守钟人", publicBio: "看守钟楼多年的老人，寡言少语。", personality: "沉默", speechStyle: "低缓", tier: "recurring", playable: false, initialLocationRef: "l1", mood: "戒备", goals: ["守住钟楼的秘密"], inventory: ["铜钥匙"], onstage: true },
      { ref: "c3", name: "陆晚舟", role: "账房管事", publicBio: "码头账房的管事，账目从不离手。", personality: "谨慎", speechStyle: "客气而疏离", tier: "arc", playable: false, initialLocationRef: "l2", mood: "平静", goals: ["核对旧账"], inventory: ["算盘"], onstage: false },
    ],
    openingScene: { title: "潮汐钟楼", locationRef: "l1", time: "退潮时分", mood: "潮冷", goal: "确认钟声的来源与来意", entryCondition: "", exitCondition: "", onstageRefs: ["c1", "c2"], ensemble: ["码头船工"] },
    starterLore: [{ ref: "lore1", title: "钟楼的旧闻", content: "城中人说，每逢退潮钟楼就会自己响起三声。", keys: ["钟楼", "潮汐"], constant: false }],
    starterFacts: [{ ref: "f0", content: "潮水退去后钟楼会响三声", certainty: 0.9 }],
  };
}
export function scriptedWorkshopHiddenData(arc = false): Record<string, unknown> {
  const base: Record<string, unknown> = {
    facts: [
      { ref: "f1", content: "账簿被藏在钟楼中层的零件柜里", certainty: 0.9, knownByRefs: ["c2"] },
      { ref: "f2", content: "钟楼地基下埋着前朝的地契", certainty: 0.8, knownByRefs: ["c3"] },
    ],
    threads: [
      { ref: "t1", title: "失踪的账簿", status: "open", note: "账簿被白禾藏进零件柜，为了不让父亲背锅。", relatedRefs: ["c1", "c2"] },
    ],
    secrets: [
      { ref: "s1", subjectRef: "c2", text: "白禾知道账簿的下落，也清楚父亲当年替谁修过钟。", knownByRefs: ["c3"] },
    ],
    revealPlan: [
      { stage: "hook", text: "退潮时钟声比平日多响了一下" },
      { stage: "mid", text: "无灯船靠岸与零件柜里的旧纸" },
      { stage: "twist", text: "地契上的签名指向陆家" },
    ],
  };
  if (arc) {
    base.revealPlan = [
      { stage: "hook", text: "退潮时钟声比平日多响了一下", chapterRef: "ch1", sceneRef: "s1" },
      { stage: "mid", text: "无灯船靠岸与零件柜里的旧纸", chapterRef: "ch1", sceneRef: "s2" },
      { stage: "twist", text: "地契上的签名指向陆家", chapterRef: "ch2", sceneRef: "s4" },
      { stage: "resolution", text: "码头账房的对质揭开旧案全貌", chapterRef: "ch2", sceneRef: "s4" },
    ];
    base.ending = { text: "钟楼地基下埋着前朝的地契，陆家想借退潮钟声掩盖旧案。", goal: "让账簿与地契真相公之于众，结束旧案。" };
  }
  return base;
}

export interface ScriptedResponse { blocks?: StageBlock[]; operations?: unknown[]; failStage?: string; failScribe?: string; summary?: string; failSummary?: string }
export type ScriptDir = (req:
  | { kind: "stage"; userInput: string; turnIndex: number }
  | { kind: "scribe"; turnText: string; turnIndex: number }
  | { kind: "summary"; summaryKind: string; title: string; inputText: string; userInput: string; turnText: string; turnIndex: number }
) => ScriptedResponse;

/** 假适配器：测试内固定脚本化响应，不调真实模型。 */
export function scriptedAdapter(dir: ScriptDir): LLMAdapter {
  return {
    name: "scripted",
    async performStage(req) {
      const r = dir({ kind: "stage", userInput: req.userInput, turnIndex: 0 });
      if (r.failStage) throw new Error(r.failStage);
      return { blocks: r.blocks || [] };
    },
    async performScribe(req) {
      const r = dir({ kind: "scribe", turnText: req.turnText, turnIndex: 0 });
      if (r.failScribe) throw new Error(r.failScribe);
      return { operations: r.operations || [] };
    },
    async performSummary(req) {
      const r = dir({ kind: "summary", summaryKind: req.kind, title: req.title, inputText: req.inputText, userInput: "", turnText: "", turnIndex: 0 });
      if (r.failSummary) throw new Error(r.failSummary);
      if (!r.summary) throw new Error("scripted adapter: 未提供 summary");
      return { text: r.summary };
    },
    async performSuggestions() {
      return { options: [{ text: "（脚本化）观察周围的动静", cost: "可能错过别处的线索" }, { text: "（脚本化）追问身边的人", cost: "可能暴露你的意图" }] };
    },
    async performWorkshopPremise() { return { data: scriptedWorkshopPremiseData() }; },
    async performWorkshopTruth(req) { return { data: scriptedWorkshopHiddenData(req.seed.length === "two_chapter_arc") }; },
    async performWorkshopScenes() { return { data: scriptedWorkshopChaptersData() }; },
  };
}
