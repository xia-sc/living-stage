// 多段输入：校验、兼容转换与提示词 / 文本渲染（server 内部共享，纯函数）。
import type { TurnInputPart, TurnInputPartKind } from "../../engine/src/types.ts";

export const INPUT_PART_KINDS: readonly TurnInputPartKind[] = ["character", "action", "narration", "director"];
export const MAX_INPUT_PARTS = 20;
export const MAX_INPUT_CHARS = 20000;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

/** 校验并规范化 API 传入的 parts：1–20 段、每段非空、character 必须带有效 characterId、总长 ≤20000。 */
export function parseInputParts(raw: unknown, characterIds: Set<string>): TurnInputPart[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new Error("parts 需为非空数组");
  if (raw.length > MAX_INPUT_PARTS) throw new Error("多段输入最多 " + MAX_INPUT_PARTS + " 段");
  const out: TurnInputPart[] = [];
  let total = 0;
  raw.forEach((item, i) => {
    const label = "parts[" + i + "]";
    if (!isPlainObject(item)) throw new Error(label + " 必须是对象");
    for (const key of Object.keys(item)) if (!["kind", "characterId", "text"].includes(key)) throw new Error(label + " 含未知字段：" + key);
    const kind = item.kind;
    if (typeof kind !== "string" || !INPUT_PART_KINDS.includes(kind as TurnInputPartKind)) throw new Error(label + ".kind 必须是 character / action / narration / director");
    if (typeof item.text !== "string") throw new Error(label + ".text 需为字符串");
    const text = item.text.trim();
    if (!text) throw new Error(label + ".text 不能为空");
    if (text.length > MAX_INPUT_CHARS) throw new Error(label + ".text 过长（最多 " + MAX_INPUT_CHARS + " 字符）");
    total += text.length;
    if (total > MAX_INPUT_CHARS) throw new Error("多段输入总长度不能超过 " + MAX_INPUT_CHARS + " 字符");
    if (kind === "character") {
      if (typeof item.characterId !== "string" || !item.characterId.trim()) throw new Error(label + ".characterId 必填");
      const cid = item.characterId.trim();
      if (!characterIds.has(cid)) throw new Error(label + ".characterId 不存在：" + cid);
      out.push({ kind: "character", characterId: cid, text });
    } else {
      if (item.characterId !== undefined && item.characterId !== null && item.characterId !== "") throw new Error(label + ".characterId 只能用于 character 段");
      out.push({ kind: kind as TurnInputPartKind, text });
    }
  });
  return out;
}

/** 旧版单段输入 (speaker, input) → 一段 parts（不落库，仅用于提示词兼容）。 */
export function legacyInputParts(speaker: string, input: string): TurnInputPart[] {
  if (!input) return [];
  if (speaker === "director") return [{ kind: "director", text: input }];
  if (speaker === "narrator") return [{ kind: "narration", text: input }];
  return [{ kind: "character", characterId: speaker, text: input }];
}

/** 多段输入对应的兼容说者：单段映射旧值；多段统一 "multi"。 */
export function speakerFromInputParts(parts: TurnInputPart[]): string {
  if (parts.length > 1) return "multi";
  const p = parts[0]!;
  if (p.kind === "director") return "director";
  if (p.kind === "character") return p.characterId || "director";
  return "narrator";
}

/** 兼容字段 turn.input：用户各段正文按行拼接。 */
export function inputTextFromParts(parts: TurnInputPart[]): string {
  return parts.map(p => p.text).join("\n");
}

export function inputHasPlayerCharacter(parts: TurnInputPart[] | undefined, playerId?: string): boolean {
  if (!playerId || !parts || !parts.length) return false;
  return parts.some(p => p.kind === "character" && p.characterId === playerId);
}

export function inputHasKind(parts: TurnInputPart[] | undefined, kind: TurnInputPartKind): boolean {
  return !!parts && parts.some(p => p.kind === kind);
}

/** 提示词用：多段输入按身份标注；玩家角色段沿用「用户以某角色身份输入」的二称标记。 */
export function renderInputPartsForPrompt(parts: TurnInputPart[], characterNames: Record<string, string>, playerId?: string): string {
  return parts.map(p => {
    if (p.kind === "character") {
      const cid = p.characterId || "";
      const name = characterNames[cid] || cid || "角色";
      if (playerId && cid === playerId) return "【用户以「" + name + "」的身份输入】" + p.text;
      return "【角色「" + name + "」】" + p.text;
    }
    if (p.kind === "action") return "【动作 / 环境】" + p.text;
    if (p.kind === "narration") return "【旁白】" + p.text;
    return "【导演指令】" + p.text;
  }).join("\n");
}

/** 摘要 / 审判 / 导出用可读文本（保留段落身份标签）。 */
export function renderInputPartsForText(parts: TurnInputPart[] | undefined, characterNames: Record<string, string>, playerId?: string): string {
  if (!parts || !parts.length) return "";
  return parts.map(p => {
    const label = p.kind === "character"
      ? ((playerId && p.characterId === playerId ? "我 · " : "") + (characterNames[p.characterId || ""] || p.characterId || "角色"))
      : p.kind === "action" ? "动作 / 环境" : p.kind === "narration" ? "旁白" : "导演";
    return "【" + label + "】" + p.text;
  }).join("\n");
}
