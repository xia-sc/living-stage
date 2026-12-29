// LLM 适配器接口：主演出（stage）与场记（scribe）两次独立调用；真适配器走 OpenAI 兼容接口，假适配器用于测试。
import type { CharacterState, Delta, SceneMeta, StageBlock, ScriptMeta } from "../../engine/src/types.ts";
import type { WorldState } from "../../engine/src/state.ts";

export interface StageRequest {
  script: ScriptMeta; scene: SceneMeta; systemText: string; userInput: string; speaker: string;
  cast: string[]; characterNames: Record<string, string>;
}
export interface StageResponse { blocks: StageBlock[]; raw?: string }

export interface ScribeRequest {
  script: ScriptMeta; scene: SceneMeta; state: WorldState;
  characterNames: Record<string, string>;
  turnText: string; allowedOps: string[];
}
export interface ScribeResponse { operations: unknown[]; raw?: string }

export interface LLMAdapter {
  readonly name: string;
  performStage(req: StageRequest): Promise<StageResponse>;
  performScribe(req: ScribeRequest): Promise<ScribeResponse>;
}

export const ALLOWED_OPS = [
  "move", "setMood", "setAliveStatus", "addCondition", "removeCondition", "addGoal", "removeGoal",
  "addItem", "removeItem", "setRelationship", "learnFact", "forgetFact", "addFact", "advanceThread",
];

export function renderBlocks(blocks: StageBlock[], names: Record<string, string>): string {
  return blocks.map(b => {
    if (b.kind === "dialogue") return (names[b.characterId] || b.characterId) + "：“" + b.text + "”";
    if (b.kind === "narration") return "（旁白）" + b.text;
    return "（" + b.text + "）";
  }).join("\n");
}

/** 把模型返回的原始文本解析成舞台块：优先 JSON {blocks:[...]}；否则返回错误。 */
export function parseStageResponse(raw: string): StageBlock[] | null {
  try {
    const obj = JSON.parse(raw);
    const arr = Array.isArray(obj) ? obj : obj.blocks;
    if (!Array.isArray(arr)) return null;
    const out: StageBlock[] = [];
    for (const b of arr) {
      if (!b || typeof b !== "object") continue;
      if (b.kind === "narration" && typeof b.text === "string") out.push({ kind: "narration", text: b.text });
      else if (b.kind === "dialogue" && typeof b.text === "string" && typeof b.characterId === "string") out.push({ kind: "dialogue", characterId: b.characterId, text: b.text });
      else if (b.kind === "action" && typeof b.text === "string") out.push({ kind: "action", text: b.text });
    }
    return out.length ? out : null;
  } catch { return null; }
}

export interface OpenAIConfig {
  baseUrl: string; apiKey: string;
  stageModel: string; scribeModel: string;
  temperature?: number; timeoutMs?: number;
}

async function callChat(cfg: OpenAIConfig, model: string, messages: { role: string; content: string }[], temperature: number): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), cfg.timeoutMs ?? 120000);
  try {
    const res = await fetch(cfg.baseUrl.replace(/\/$/, "") + "/chat/completions", {
      method: "POST", signal: ctrl.signal,
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + cfg.apiKey },
      body: JSON.stringify({ model, messages, temperature }),
    });
    if (!res.ok) throw new Error("LLM HTTP " + res.status + ": " + (await res.text()).slice(0, 300));
    const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const content = data.choices?.[0]?.message?.content || "";
    return content;
  } finally { clearTimeout(timer); }
}

export function openAIAdapter(cfg: OpenAIConfig): LLMAdapter {
  return {
    name: "openai-compatible",
    async performStage(req) {
      const sys = req.systemText + "\n\n你演出的角色 id 与名字：" + req.cast.map(c => c + "=" + (req.characterNames[c] || c)).join("、") + "\n只输出 JSON：{\"blocks\":[{\"kind\":\"narration\"|\"dialogue\"|\"action\",\"characterId\":\"角色id（仅对白）\",\"text\":\"...\"}]}。不要输出状态 JSON。";
      const raw = await callChat(cfg, cfg.stageModel, [
        { role: "system", content: sys },
        { role: "user", content: "【本轮输入·" + req.speaker + "】" + req.userInput },
      ], cfg.temperature ?? 0.8);
      const blocks = parseStageResponse(raw);
      if (!blocks) throw new Error("演出输出不是合法舞台块 JSON：" + raw.slice(0, 200));
      return { blocks, raw };
    },
    async performScribe(req) {
      const sys = [
        "你是场记：只根据本轮正文提取角色状态变化，以 JSON 操作数组输出；没有变化输出 []。",
        "允许的操作：" + req.allowedOps.join("、"),
        "状态卡：" + Object.values(req.state.characters).map(c => JSON.stringify(c)).join("\n"),
        "每条操作须带 id 与 evidence（正文中逐字出现的依据片段）。死人不能被操作；只能操作在场角色。",
        "只输出 JSON 数组或 {\"operations\":[...]}。",
      ].join("\n");
      const raw = await callChat(cfg, cfg.scribeModel, [
        { role: "system", content: sys },
        { role: "user", content: "【本轮正文】\n" + req.turnText },
      ], 0.1);
      let parsed: unknown;
      try { parsed = JSON.parse(raw); } catch { throw new Error("场记输出不是合法 JSON：" + raw.slice(0, 200)); }
      return { operations: Array.isArray(parsed) ? parsed : ((parsed as { operations?: unknown[] }).operations || []), raw };
    },
  };
}

export interface ScriptedResponse { blocks?: StageBlock[]; operations?: unknown[]; failStage?: string; failScribe?: string }
export type ScriptDir = (req: { kind: "stage"; userInput: string; turnIndex: number } | { kind: "scribe"; turnText: string; turnIndex: number }) => ScriptedResponse;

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
  };
}
