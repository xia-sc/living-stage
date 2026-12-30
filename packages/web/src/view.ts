// M3 建议 1：我的视角 / 导演视角的纯过滤逻辑（前端体验层软锁；不改快照 / 检查器 / 事件与事实真源）。
import type { CharacterSnapshot, FactSnapshot, ScriptMeta, StateDiff, ThreadSnapshot } from "./types.ts";
import { t as __t } from "./i18n.ts";

export type ViewMode = "player" | "director";

/** 可用的「我的角色」id：必须存在于人物表；否则空串。 */
export function usablePlayerId(script: Pick<ScriptMeta, "playerCharacterId">, characters: Pick<CharacterSnapshot, "id">[]): string {
  const id = script.playerCharacterId || "";
  return id && characters.some(c => c.id === id) ? id : "";
}

/** 沉浸剧本且有可用的我的角色 → 默认「我的视角」；其余默认「导演视角」（全知）。 */
export function defaultViewMode(script: Pick<ScriptMeta, "mode" | "playerCharacterId">, characters: Pick<CharacterSnapshot, "id">[]): ViewMode {
  return script.mode === "immersive" && !!usablePlayerId(script, characters) ? "player" : "director";
}

/** 实际生效的视角：选了我的视角但没有可用我的角色时回退导演视角（不防技术型剧透）。 */
export function resolvePlayerView(mode: ViewMode, script: Pick<ScriptMeta, "playerCharacterId">, characters: Pick<CharacterSnapshot, "id">[]): boolean {
  return mode === "player" && !!usablePlayerId(script, characters);
}

/** 线索与事实：我的视角只显示我的角色 knows 中的事实；导演视角全量。 */
export function visibleFactsForView(facts: FactSnapshot[], playerView: boolean, playerId: string, characters: Pick<CharacterSnapshot, "id" | "state">[]): FactSnapshot[] {
  if (!playerView) return facts.slice();
  const me = characters.find(c => c.id === playerId);
  const knows = new Set(me && me.state ? me.state.knows || [] : []);
  return facts.filter(f => knows.has(f.id));
}

/** 线索：我的视角隐藏可能剧透的备注（note），保留标题与状态；导演视角原样。 */
export function visibleThreadsForView(threads: ThreadSnapshot[], playerView: boolean): ThreadSnapshot[] {
  if (!playerView) return threads;
  return threads.map(t => ({ ...t, note: "" }));
}

/** 其他人物：我的视角隐藏尚未登场的「计划中」人物；保留已登场 / 未在场 / 已归档。 */
export function visibleOthersForView<T extends { lifecycle: string }>(others: T[], playerView: boolean): T[] {
  return playerView ? others.filter(c => c.lifecycle !== "planned") : others;
}

/** 状态变化：我的视角只保留与我的角色直接相关的变化（我的变化，或他人对我的关系变化）；保留原始下标供撤销。 */
export function isPlayerRelatedDiff(item: StateDiff, playerId: string): boolean {
  return !!playerId && (item.characterId === playerId || (item.kind === "setRelationship" && item.targetId === playerId));
}

export function visibleDiffRows(diffs: StateDiff[], playerView: boolean, playerId: string): { item: StateDiff; index: number }[] {
  const rows = diffs.map((item, index) => ({ item, index }));
  if (!playerView) return rows;
  if (!playerId) return [];
  return rows.filter(({ item }) => isPlayerRelatedDiff(item, playerId));
}

/** M3-2 建议 2：涉及「你」的状态变化优先显示（保留原始 index 供撤销）；无我的角色时保持原样。 */
export function prioritizeDiffRows<T extends { item: StateDiff }>(rows: T[], playerId: string): T[] {
  if (!playerId) return rows;
  const first: T[] = []; const rest: T[] = [];
  for (const r of rows) { if (isPlayerRelatedDiff(r.item, playerId)) first.push(r); else rest.push(r); }
  return first.concat(rest);
}

export interface RelationshipDiffParts { who: string; targetLabel: string; label: string; beforeTrust: string; afterTrust: string; beforeStance: string; afterStance: string }

/** 解析 setRelationship diff 的 side 文本（"stance · 信任 n"）；不是该格式返回 null。 */
export function parseRelationshipSide(value: unknown): { stance: string; trust: number } | null {
  if (typeof value !== "string") return null;
  const m = /^(.*?) · 信任 (-?\d+)$/.exec(value);
  if (!m) return null;
  return { stance: m[1]!, trust: Number(m[2]!) };
}

/** 信任数值展示：正数带 +，0 / 负数原样，空为 —。 */
export function formatTrust(n: number | null): string { return n === null ? "—" : n > 0 ? "+" + n : String(n); }

/** setRelationship 的第二人称文案：他说「对你的信任」，我 actor 时 who 用「你」；导演视角下其他关系仍为第三人称。 */
export function relationshipDiffParts(item: StateDiff, playerId: string, nameOf: (id: string) => string): RelationshipDiffParts | null {
  if (item.kind !== "setRelationship") return null;
  if (!item.targetId) return null; // 该 diff 缺少 targetId（旧数据）时退回通用「关系」展示
  const b = parseRelationshipSide(item.before); const a = parseRelationshipSide(item.after);
  if (!b && !a) return null;
  const actorIsMe = !!playerId && item.characterId === playerId;
  const targetIsMe = !!playerId && item.targetId === playerId;
  const who = actorIsMe ? __t("你") : (item.characterId ? nameOf(item.characterId) : __t("场记"));
  const targetLabel = targetIsMe ? __t("你") : (item.targetId ? nameOf(item.targetId) : "—");
  const beforeStance = b ? b.stance : "—"; const afterStance = a ? a.stance : "—";
  return { who, targetLabel, label: __t("对{0}的信任（{1} → {2}）", [targetLabel, beforeStance, afterStance]), beforeTrust: formatTrust(b ? b.trust : null), afterTrust: formatTrust(a ? a.trust : null), beforeStance, afterStance };
}

/** 关系过滤：我的视角下，我的角色卡保留全部关系；其他角色卡只显示指向我的关系。 */
export function relationshipsForView<T extends { target: string }>(relationships: T[], playerView: boolean, isMine: boolean, playerId: string): T[] {
  if (!playerView || isMine) return relationships;
  return relationships.filter(r => r.target === playerId);
}
