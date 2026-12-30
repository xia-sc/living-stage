// 上下文编译器：按优先级组装本轮提示词，超预算从低优先级开始砍；必带 1–4 永不裁。纯函数。
import type { CharacterState, ChapterMeta, LoreEntry, SceneMeta, ThreadMeta, ScriptMeta, UserPersona } from "./types.ts";
import type { WorldState } from "./state.ts";

export interface Budget {
  rules: number;      // 必带1：规则+文风+旁白口吻+输出格式
  scene: number;      // 必带2：场次卡
  states: number;     // 必带3：在场角色状态卡合计
  threads: number;    // 必带4：未结线索
  perCharacter: number;
  maxCharacters: number;
  recent: number;     // 次带5：最近原文
  summary: number;    // 次带6：摘要
  lore: number;       // 可砍7：设定/旧记忆检索
  total: number;      // 本轮输入总上限（estimateTokens）
}

export const DEFAULT_BUDGET: Budget = {
  rules: 400, scene: 300, states: 720, threads: 200, perCharacter: 120, maxCharacters: 6,
  recent: 1200, summary: 300, lore: 500, total: 3500,
};

/** 粗略 token 估算：CJK 一字≈1 token，其余 4 字符≈1 token（与 cc-studio 同口径）。 */
export function estimateTokens(text: string): number {
  const s = String(text || "");
  let cjk = 0;
  for (const ch of s) { if (ch.charCodeAt(0) > 0x2E7F) cjk++; }
  return Math.ceil(cjk + (s.length - cjk) / 4);
}

export interface RecentTurn { index: number; text: string }
export interface SummaryInput { chapter?: string; previousScene?: string; /** 当前场次较旧回合被压缩后的前情摘要（M2 自动压缩） */ sceneMemory?: string }
export interface BuildInput {
  script: ScriptMeta; chapter?: ChapterMeta; scene: SceneMeta;
  state: WorldState; characters: Record<string, CharacterState>;
  threads: ThreadMeta[];
  recent: RecentTurn[];
  summaries: SummaryInput;
  lore: LoreEntry[];
  /** 检索：按本场关键词/在场角色选出的候选设定 */
  retrievedLore?: LoreEntry[];
  budget?: Partial<Budget>;
  /** M3 建议 4：用户档案（跨剧本 persona）；不设置 / 空时对上下文无影响；注入受规则预算约束 */
  persona?: UserPersona;
  /** 本场要出场但状态里还没有的角色名/初始状态（由调用方保证 state.characters 已含） */
}

export type SectionKey = "rules" | "scene" | "states" | "threads" | "recent" | "summary" | "lore";
export interface IncludedSection { key: SectionKey; text: string; tokens: number; required: boolean }
export interface DroppedInfo { what: string; reason: string; tokens?: number }
export interface BuiltContext {
  sections: IncludedSection[];
  totalTokens: number;
  dropped: DroppedInfo[];
  manifest: { budget: Budget; totalTokens: number; sections: { key: SectionKey; tokens: number }[]; dropped: DroppedInfo[] };
  /** 供模型使用的系统/用户消息文本（不含本轮用户输入） */
  systemText: string;
}

export function budgetOf(b?: Partial<Budget>): Budget { return { ...DEFAULT_BUDGET, ...(b || {}) }; }

/** 用户档案 → 规则段中的一行（空档案返回空串；不设置时不改变任何既有上下文）。 */
export function personaLineForContext(p?: UserPersona | null): string {
  if (!p) return "";
  const v = (x: unknown) => typeof x === "string" ? x.trim() : "";
  const name = v(p.name); const address = v(p.address); const pronouns = v(p.pronouns); const catchphrase = v(p.catchphrase); const petPeeves = v(p.petPeeves); const playPreferences = v(p.playPreferences);
  const parts: string[] = [];
  if (address) parts.push("称呼用户为「" + address + "」");
  if (name) parts.push("用户名字：" + name);
  if (pronouns) parts.push("用户代词：" + pronouns);
  if (catchphrase) parts.push("用户口头禅 / 说话习惯：" + catchphrase);
  if (petPeeves) parts.push("用户雷点（请避免）：" + petPeeves);
  if (playPreferences) parts.push("用户扮演偏好：" + playPreferences);
  if (!parts.length) return "";
  const call = address || name;
  return "【用户档案】" + parts.join("；") + (call ? "；NPC 对白可用「" + call + "」称呼用户（玩家角色）" : "") + "（不改变剧本设定与硬规则）。";
}

export function buildContext(input: BuildInput): BuiltContext {
  const budget = budgetOf(input.budget);
  const dropped: DroppedInfo[] = [];
  const trimTo = (text: string, maxTokens: number, label: string): string => {
    if (estimateTokens(text) <= maxTokens) return text;
    // 按字符粗切，尽量不切出半个字符：逐字增长到预算内
    let acc = "";
    for (const ch of text) { if (estimateTokens(acc + ch) > maxTokens) break; acc += ch; }
    dropped.push({ what: label, reason: "超出该段上限，已截断", tokens: estimateTokens(text) });
    return acc;
  };

  const rulesBase = [
    "【剧本】" + input.script.title + " — " + input.script.premise,
    "【文风】" + input.script.style,
    "【旁白口吻】" + input.script.narratorTone,
    input.script.rules.length ? "【硬规则】\n- " + input.script.rules.join("\n- ") : "",
  ].filter(Boolean).join("\n");
  const outputFormatLine = "【输出格式】用舞台块输出：旁白、角色对白（必须带角色 id）、舞台说明。不要输出状态 JSON。";
  const rulesTextBase = rulesBase ? rulesBase + "\n" + outputFormatLine : outputFormatLine;
  let personaLine = "";
  const personaText = personaLineForContext(input.persona);
  if (personaText) {
    const room = budget.rules - estimateTokens(rulesTextBase) - 1; // 预留分隔换行
    if (room > 0) personaLine = trimTo(personaText, room, "用户档案").trim();
    else dropped.push({ what: "用户档案", reason: "规则预算不足，本轮未注入" });
  }
  const rulesText = [rulesBase, personaLine, outputFormatLine].filter(Boolean).join("\n");

  const sceneText = [
    "【当前场次】" + input.scene.title + (input.chapter ? "（章：" + input.chapter.title + "）" : ""),
    "地点：" + (input.scene.locationId || "未知") + " | 时间：" + input.scene.time + " | 氛围：" + input.scene.mood,
    "目的：" + input.scene.goal,
    "在场角色：" + input.scene.cast.join("、"),
    input.scene.ensemble && input.scene.ensemble.length ? "群像（非角色）：" + input.scene.ensemble.join("；") : "",
    input.scene.entryCondition ? "进入条件：" + input.scene.entryCondition : "",
    input.scene.exitCondition ? "退出条件：" + input.scene.exitCondition : "",
  ].filter(Boolean).join("\n");

  const cast = input.scene.cast.slice(0, budget.maxCharacters);
  if (input.scene.cast.length > budget.maxCharacters) dropped.push({ what: "在场角色状态卡", reason: "超出 maxCharacters，只保留前 " + budget.maxCharacters + " 人" });
  const stateParts = cast.map(cid => {
    const c = input.characters[cid] || input.state.characters[cid];
    if (!c) return "";
    const rel = c.relationships.map(r => r.target + ":" + r.stance + "(" + r.trust + ")").join(" ");
    const knows = c.knows.map(k => (input.state.facts[k] ? input.state.facts[k]!.content : k)).join("；");
    const line = [
      cid + "：" + c.aliveStatus + " @" + (c.locationId || "未知") + (c.mood ? " 情绪:" + c.mood : ""),
      c.goals.length ? "目标:" + c.goals.join("/") : "",
      c.conditions.length ? "状态:" + c.conditions.join("/") : "",
      c.inventory.length ? "携带:" + c.inventory.join("/") : "",
      rel ? "关系:" + rel : "",
      c.knows.length ? "已知事实:" + (knows || c.knows.join(",")) : "",
    ].filter(Boolean).join(" | ");
    return trimTo(line, budget.perCharacter, cid + " 状态卡");
  }).filter(Boolean);
  const rawStateText = stateParts.join("\n");
  const stateText = trimTo(rawStateText, budget.states, "在场角色状态卡合计");

  const openThreads = input.threads.filter(t => t.status === "open" || t.status === "advanced");
  const threadsText = trimTo(openThreads.map(t => "-" + t.title + "[" + t.status + "]" + (t.note ? "：" + t.note : "")).join("\n") || "（无未结线索）", budget.threads, "未结线索");

  const requiredText = [rulesText, sceneText, stateText, threadsText];
  let requiredTokens = requiredText.reduce((n, x) => n + estimateTokens(x), 0);
  if (requiredTokens > budget.total) dropped.push({ what: "必带段落", reason: "必带段落合计超出本轮总预算 " + budget.total + "（保留全部，提示调预算）", tokens: requiredTokens });

  let remaining = Math.max(0, budget.total - requiredTokens);

  // 可砍 7：设定/旧记忆检索，先算 top-k，再受预算与剩余夹制
  const loreCandidates = (input.retrievedLore && input.retrievedLore.length ? input.retrievedLore : input.lore.filter(e => e.constant)).map(e => e.title + "：" + e.content).join("\n");
  let loreText = "";
  if (loreCandidates) {
    const capped = trimTo(loreCandidates, budget.lore, "设定/旧记忆检索");
    if (remaining >= 40) {
      loreText = trimTo(capped, Math.min(budget.lore, remaining), "设定/旧记忆检索（剩余预算）");
      remaining -= estimateTokens(loreText);
    } else { dropped.push({ what: "设定/旧记忆检索", reason: "剩余预算不足，本轮未注入" }); }
  }

  // 次带 5：最近原文，保留最近至少 3 条；按从旧到新加入，若超预算先砍最旧
  const minRecent = Math.min(3, input.recent.length);
  const selectedRecent: RecentTurn[] = [];
  for (let i = input.recent.length - 1; i >= 0; i--) {
    const t = input.recent[i]!;
    const tTokens = estimateTokens(t.text);
    if (selectedRecent.length < minRecent) { selectedRecent.unshift(t); remaining -= tTokens; continue; }
    if (tTokens <= remaining) { selectedRecent.unshift(t); remaining -= tTokens; }
    else { dropped.push({ what: "最近原文 #" + t.index, reason: "超出剩余预算，已裁掉最旧原文", tokens: tTokens }); }
  }
  let recentText = selectedRecent.map(t => "#" + t.index + " " + t.text).join("\n");
  // 最近原文段若本身超过 budget.recent 也按上限截（从最旧一侧）
  if (selectedRecent.length > minRecent) {
    while (selectedRecent.length > minRecent && estimateTokens(recentText) > budget.recent) {
      const removed = selectedRecent.shift()!;
      dropped.push({ what: "最近原文 #" + removed.index, reason: "超出 recent 上限，已裁掉最旧原文" });
      recentText = selectedRecent.map(t => "#" + t.index + " " + t.text).join("\n");
    }
  }

  // 次带 6：摘要
  const summaryRaw = [
    input.summaries.sceneMemory ? "本场前情摘要：" + input.summaries.sceneMemory : "",
    input.summaries.chapter ? "本章摘要：" + input.summaries.chapter : "",
    input.summaries.previousScene ? "上一场摘要：" + input.summaries.previousScene : "",
  ].filter(Boolean).join("\n");
  let summaryText = "";
  if (summaryRaw) {
    const capped = trimTo(summaryRaw, budget.summary, "摘要");
    if (remaining >= 30 || requiredTokens + estimateTokens(recentText) < budget.total) {
      const allow = Math.max(0, Math.min(budget.summary, budget.total - requiredTokens - estimateTokens(recentText)));
      summaryText = trimTo(capped, allow, "摘要（剩余预算）");
      if (remaining > 0) remaining -= estimateTokens(summaryText);
    } else dropped.push({ what: "摘要", reason: "剩余预算不足，本轮未注入" });
  }

  const sections: IncludedSection[] = [];
  const add = (key: SectionKey, text: string, cap: number, required: boolean) => {
    if (!text) return;
    const tokens = estimateTokens(text);
    sections.push({ key, text, tokens, required });
  };
  add("rules", rulesText, budget.rules, true);
  add("scene", sceneText, budget.scene, true);
  add("states", stateText, budget.states, true);
  add("threads", threadsText, budget.threads, true);
  if (loreText) add("lore", loreText, budget.lore, false);
  if (recentText) add("recent", recentText, budget.recent, false);
  if (summaryText) add("summary", summaryText, budget.summary, false);

  const totalTokens = sections.reduce((n, s) => n + s.tokens, 0);
  if (totalTokens > budget.total) dropped.push({ what: "总输入", reason: "实际注入超出总预算（多为必带段），请在上下文检查器里查看", tokens: totalTokens });
  const systemText = sections.map(s => s.text).join("\n\n");
  return {
    sections, totalTokens, dropped, systemText,
    manifest: { budget, totalTokens, sections: sections.map(s => ({ key: s.key, tokens: s.tokens })), dropped },
  };
}

/** 简单关键词/角色检索：设定条目 title/keys/content 命中场次关键词或在场角色名，constant 条目也可被选出。 */
export function retrieveLore(lore: LoreEntry[], scene: SceneMeta, characterNames: Record<string, string>): LoreEntry[] {
  const terms = new Set<string>();
  for (const k of [scene.title, scene.locationId, scene.goal, ...scene.cast]) if (k) terms.add(String(k));
  for (const cid of scene.cast) { const n = characterNames[cid]; if (n) terms.add(n); }
  const hay = (e: LoreEntry) => (e.title + " " + e.keys.join(" ") + " " + e.content).toLowerCase();
  return lore.filter(e => e.constant || e.keys.some(k => [...terms].some(t => hay(e).includes(t.toLowerCase()))));
}

/** FTS5 索引文本：SQLite 默认分词器不会切分连续中文，先用应用层 grams（CJK 单字 + 二元组、拉丁/数字整词）建索引列。 */
export function buildSearchGrams(text: string): string {
  const s = String(text || "").toLowerCase();
  const out: string[] = []; const seen = new Set<string>();
  const add = (g: string) => { if (g && !seen.has(g)) { seen.add(g); out.push(g); } };
  for (const m of s.matchAll(/[\u3400-\u9fff\uf900-\ufaff]+/g)) {
    const run = m[0]!;
    for (let i = 0; i < run.length; i++) { add(run[i]!); if (i + 1 < run.length) add(run.slice(i, i + 2)); }
  }
  for (const m of s.matchAll(/[a-z0-9_]+/g)) add(m[0]!);
  return out.join(" ");
}

/** 从场次 / 人物等文本构造 FTS5 MATCH 查询：中文取二元组、拉丁词取整词，OR 连接，由 bm25 排序取 top-k。 */
export function buildFtsQuery(texts: string[]): string | null {
  const tokens = new Set<string>();
  for (const src of texts) {
    const s = String(src || "").toLowerCase();
    for (const m of s.matchAll(/[\u3400-\u9fff\uf900-\ufaff]+/g)) {
      const run = m[0]!;
      if (run.length === 1) tokens.add(run);
      else for (let i = 0; i + 1 < run.length; i++) tokens.add(run.slice(i, i + 2));
    }
    for (const m of s.matchAll(/[a-z0-9_]{2,}/g)) tokens.add(m[0]!);
  }
  if (!tokens.size) return null;
  return [...tokens].slice(0, 64).map(t => '"' + t.replace(/"/g, '""') + '"').join(" OR ");
}
