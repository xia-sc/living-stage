// 上下文编译器：按优先级组装本轮提示词，超预算从低优先级开始砍；必带 1–4 永不整段裁（1/2 超分项上限时截断并记 dropped）。纯函数。
import type { CharacterState, ChapterMeta, LoreEntry, SceneMeta, ThreadMeta, ScriptMeta, UserPersona } from "./types.ts";
import { getOwn, type WorldState } from "./state.ts";

export interface Budget {
  rules: number;      // 必带1：规则+文风+旁白口吻+输出格式（含 persona 的剩余空间）
  scene: number;      // 必带2：场次卡
  states: number;     // 必带3：在场角色状态卡合计
  threads: number;    // 必带4：未结线索
  perCharacter: number;
  maxCharacters: number;
  recent: number;     // 次带5：最近原文
  summary: number;    // 次带6：摘要
  lore: number;       // 可砍7：设定/旧记忆检索
  total: number;      // 本轮输入总上限（estimateTokens，含段落分隔符）
}

export const DEFAULT_BUDGET: Budget = {
  rules: 400, scene: 300, states: 720, threads: 200, perCharacter: 120, maxCharacters: 6,
  recent: 1200, summary: 300, lore: 500, total: 3500,
};

/** 可配置上下文预算范围与推荐档位（总量；分项按 budgetForTotal 等比缩放）。 */
export const MIN_CONTEXT_BUDGET = 1500;
export const MAX_CONTEXT_BUDGET = 1000000;
export const CONTEXT_BUDGET_PRESETS = [3500, 8000, 16000, 32000, 64000, 128000] as const;

/** 粗略 token 估算：CJK（含 emoji 等非 BMP 码点）一字≈1 token，其余 4 字符≈1 token。 */
export function estimateTokens(text: string): number {
  const s = String(text || "");
  let cjk = 0; let other = 0;
  for (const ch of s) {
    const cp = ch.codePointAt(0) || 0;
    if (cp > 0x2E7F) cjk++; else other++;
  }
  return Math.ceil(cjk + other / 4);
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
  /** 人物 id → 名字（可选；用于已设置我的角色时区分角色名与玩家本人档案） */
  characterNames?: Record<string, string>;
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

/**
 * 按总预算等比缩放各分项上限（供「上下文预算」档位 / 自定义总量使用）。
 * 总预算为默认 3500 时原样返回 DEFAULT_BUDGET；其余总量按分项权重分摊，分项之和等于总量。
 * maxCharacters 始终为 6（在场状态卡最多 6 人，规则不随预算放宽）。
 */
export function budgetForTotal(totalInput: number): Budget {
  const n = Number(totalInput);
  const total = Number.isFinite(n) ? Math.max(0, Math.round(n)) : DEFAULT_BUDGET.total;
  if (total === DEFAULT_BUDGET.total) return { ...DEFAULT_BUDGET };
  const baseSum = DEFAULT_BUDGET.rules + DEFAULT_BUDGET.scene + DEFAULT_BUDGET.states + DEFAULT_BUDGET.threads + DEFAULT_BUDGET.recent + DEFAULT_BUDGET.summary + DEFAULT_BUDGET.lore;
  const factor = total / baseSum;
  const scale = total / DEFAULT_BUDGET.total;
  const rules = Math.max(20, Math.round(DEFAULT_BUDGET.rules * factor));
  const scene = Math.max(20, Math.round(DEFAULT_BUDGET.scene * factor));
  const states = Math.max(40, Math.round(DEFAULT_BUDGET.states * factor));
  const threads = Math.max(10, Math.round(DEFAULT_BUDGET.threads * factor));
  const summary = Math.max(20, Math.round(DEFAULT_BUDGET.summary * factor));
  const lore = Math.max(20, Math.round(DEFAULT_BUDGET.lore * factor));
  const recent = Math.max(60, total - rules - scene - states - threads - summary - lore);
  return {
    rules, scene, states, threads,
    perCharacter: Math.max(40, Math.round(DEFAULT_BUDGET.perCharacter * scale)),
    maxCharacters: DEFAULT_BUDGET.maxCharacters,
    recent, summary, lore, total,
  };
}

/** 用户档案 → 规则段中的一行（空档案返回空串；不设置时不改变任何既有上下文）。
 * 已设置我的角色时，明确「玩家扮演的角色是 X」，避免档案名字覆盖 / 冲突角色名。 */
export function personaLineForContext(p?: UserPersona | null, playerCharacterName?: string): string {
  if (!p) return "";
  const v = (x: unknown) => typeof x === "string" ? x.trim() : "";
  const player = v(playerCharacterName);
  const name = v(p.name); const address = v(p.address); const pronouns = v(p.pronouns); const catchphrase = v(p.catchphrase);
  const petPeeves = v(p.petPeeves); const playPreferences = v(p.playPreferences); const personality = v(p.personality); const background = v(p.background);
  const parts: string[] = [];
  if (address) parts.push((player ? "玩家偏好称呼" : "称呼用户为") + "「" + address + "」");
  if (name && !player) parts.push("用户名字：" + name);
  if (pronouns) parts.push("用户代词：" + pronouns);
  if (personality) parts.push((player ? "玩家本人性格" : "用户性格") + "：" + personality);
  if (background) parts.push((player ? "玩家本人背景" : "用户背景") + "：" + background);
  if (catchphrase) parts.push("用户口头禅 / 说话习惯：" + catchphrase);
  if (petPeeves) parts.push("用户雷点（请避免）：" + petPeeves);
  if (playPreferences) parts.push("用户扮演偏好：" + playPreferences);
  if (!parts.length && !player) return "";
  if (player) {
    return "【用户档案】玩家扮演的角色是「" + player + "」（角色名以剧本为准）" + (parts.length ? "；以下为玩家本人偏好：" + parts.join("；") : "") + "（不改变剧本设定与硬规则）。";
  }
  const call = address || name;
  return "【用户档案】" + parts.join("；") + (call ? "；NPC 对白可用「" + call + "」称呼用户（玩家角色）" : "") + "（不改变剧本设定与硬规则）。";
}

export function buildContext(input: BuildInput): BuiltContext {
  const budget = budgetOf(input.budget);
  const dropped: DroppedInfo[] = [];
  const SEP = "\n\n";
  const SEP_TOKENS = estimateTokens(SEP); // 两段之间的分隔符 token（通常为 1）
  const trimTo = (text: string, maxTokens: number, label: string): string => {
    if (estimateTokens(text) <= maxTokens) return text;
    // 按码点粗切，保证不切出半个字符
    let acc = "";
    for (const ch of text) { if (estimateTokens(acc + ch) > maxTokens) break; acc += ch; }
    dropped.push({ what: label, reason: "超出该段上限，已截断", tokens: estimateTokens(text) });
    return acc;
  };

  // ---- 必带 1：规则 + 文风 + 旁白口吻 + 硬规则 + 输出格式（超 budget.rules 截断并记 dropped；persona 只用剩余额度） ----
  const rulesBaseRaw = [
    "【剧本】" + input.script.title + " — " + input.script.premise,
    "【文风】" + input.script.style,
    "【旁白口吻】" + input.script.narratorTone,
    input.script.rules.length ? "【硬规则】\n- " + input.script.rules.join("\n- ") : "",
  ].filter(Boolean).join("\n");
  const outputFormatLine = "【输出格式】用舞台块输出：旁白、角色对白（必须带角色 id）、舞台说明。不要输出状态 JSON。";
  let rulesBaseText = rulesBaseRaw;
  let rulesOutputLine = outputFormatLine;
  if (budget.rules > 0) {
    const outputTokens = estimateTokens(outputFormatLine);
    const baseAllow = budget.rules - outputTokens - (rulesBaseRaw ? SEP_TOKENS : 0);
    if (rulesBaseRaw && estimateTokens(rulesBaseRaw) > Math.max(0, baseAllow)) {
      rulesBaseText = trimTo(rulesBaseRaw, Math.max(0, baseAllow), "规则/文风/旁白口吻（rules）");
    }
    const core = [rulesBaseText, rulesOutputLine].filter(Boolean).join("\n");
    if (estimateTokens(core) > budget.rules) {
      // 预算连输出格式行都容纳不下：整体截断到 rules 上限，persona 必然无空间
      rulesBaseText = trimTo(core, budget.rules, "规则/输出格式（rules）");
      rulesOutputLine = "";
    }
  }
  let personaLine = "";
  const playerIdForPersona = input.script.playerCharacterId || "";
  const playerNameForPersona = playerIdForPersona && input.characterNames ? input.characterNames[playerIdForPersona] : undefined;
  const personaText = personaLineForContext(input.persona, playerNameForPersona);
  if (personaText) {
    const coreText = [rulesBaseText, rulesOutputLine].filter(Boolean).join("\n");
    const room = budget.rules - estimateTokens(coreText) - SEP_TOKENS;
    if (room > 0) personaLine = trimTo(personaText, room, "用户档案").trim();
    else dropped.push({ what: "用户档案", reason: "规则预算不足，本轮未注入" });
  }
  const rulesText = [rulesBaseText, personaLine, rulesOutputLine].filter(Boolean).join("\n");

  // ---- 必带 2：场次卡（超 budget.scene 截断并记 dropped） ----
  const sceneRaw = [
    "【当前场次】" + input.scene.title + (input.chapter ? "（章：" + input.chapter.title + "）" : ""),
    "地点：" + (input.scene.locationId || "未知") + " | 时间：" + input.scene.time + " | 氛围：" + input.scene.mood,
    "目的：" + input.scene.goal,
    "在场角色：" + input.scene.cast.join("、"),
    input.scene.ensemble && input.scene.ensemble.length ? "群像（非角色）：" + input.scene.ensemble.join("；") : "",
    input.scene.entryCondition ? "进入条件：" + input.scene.entryCondition : "",
    input.scene.exitCondition ? "退出条件：" + input.scene.exitCondition : "",
  ].filter(Boolean).join("\n");
  const sceneText = budget.scene > 0 ? trimTo(sceneRaw, budget.scene, "场次卡（scene）") : sceneRaw;

  // ---- 必带 3：在场角色状态卡（每角色 ≤ perCharacter，合计 ≤ states，最多 maxCharacters 人） ----
  const maxChars = Math.max(0, budget.maxCharacters);
  const cast = input.scene.cast.slice(0, maxChars);
  if (input.scene.cast.length > maxChars) dropped.push({ what: "在场角色状态卡", reason: "超出 maxCharacters，只保留前 " + maxChars + " 人" });
  const stateParts = cast.map(cid => {
    const c = getOwn(input.characters, cid) || getOwn(input.state.characters, cid);
    if (!c) return "";
    const rels = Array.isArray(c.relationships) ? c.relationships : [];
    const knowsIds = Array.isArray(c.knows) ? c.knows : [];
    const rel = rels.map(r => r.target + ":" + r.stance + "(" + r.trust + ")").join(" ");
    const knows = knowsIds.map(k => { const f = getOwn(input.state.facts, k); return f ? f.content : k; }).join("；");
    const goals = Array.isArray(c.goals) ? c.goals : [];
    const conditions = Array.isArray(c.conditions) ? c.conditions : [];
    const inventory = Array.isArray(c.inventory) ? c.inventory : [];
    const line = [
      cid + "：" + c.aliveStatus + " @" + (c.locationId || "未知") + (c.mood ? " 情绪:" + c.mood : ""),
      goals.length ? "目标:" + goals.join("/") : "",
      conditions.length ? "状态:" + conditions.join("/") : "",
      inventory.length ? "携带:" + inventory.join("/") : "",
      rel ? "关系:" + rel : "",
      knowsIds.length ? "已知事实:" + (knows || knowsIds.join(",")) : "",
    ].filter(Boolean).join(" | ");
    return budget.perCharacter > 0 ? trimTo(line, budget.perCharacter, cid + " 状态卡") : line;
  }).filter(Boolean);
  const rawStateText = stateParts.join("\n");
  const stateText = rawStateText && budget.states > 0 ? trimTo(rawStateText, budget.states, "在场角色状态卡合计") : rawStateText;

  // ---- 必带 4：未结线索 ----
  const openThreads = input.threads.filter(t => t.status === "open" || t.status === "advanced");
  const rawThreadsText = openThreads.map(t => "-" + t.title + "[" + t.status + "]" + (t.note ? "：" + t.note : "")).join("\n") || "（无未结线索）";
  const threadsText = budget.threads > 0 ? trimTo(rawThreadsText, budget.threads, "未结线索") : rawThreadsText;

  const requiredSections: IncludedSection[] = [];
  const addRequired = (key: SectionKey, text: string): void => {
    if (!text) return;
    requiredSections.push({ key, text, tokens: estimateTokens(text), required: true });
  };
  addRequired("rules", rulesText);
  addRequired("scene", sceneText);
  addRequired("states", stateText);
  addRequired("threads", threadsText);
  const requiredTokens = requiredSections.reduce((n, s) => n + s.tokens, 0);
  const requiredCost = requiredTokens + Math.max(0, requiredSections.length - 1) * SEP_TOKENS;
  if (requiredCost > budget.total) {
    dropped.push({ what: "必带段落", reason: "必带段落合计超出本轮总预算 " + budget.total + "（必带 1–4 永不整段裁，保留全部，请调预算）", tokens: requiredCost });
  }
  // 统一的一份剩余预算（扣掉必带段 + 必带段之间分隔符）；之后每个新增段占用 tokens + 1 个分隔符
  let remaining = Math.max(0, budget.total - requiredCost);
  const requiredCount = requiredSections.length;
  const separatorForNewSection = requiredCount > 0 ? SEP_TOKENS : 0;

  // ---- 次带 5：最近原文（优先级高于摘要/lore；至少保留最近 min(3, n) 条，硬下限超出时明确记录） ----
  const recentAll = Array.isArray(input.recent) ? input.recent : [];
  const recentTextOf = (list: RecentTurn[]): string => list.map(t => "#" + t.index + " " + t.text).join("\n");
  const baseCount = Math.min(3, recentAll.length);
  let pickedRecent: RecentTurn[] = recentAll.slice(recentAll.length - baseCount);
  let recentText = recentTextOf(pickedRecent);
  let recentTokens = estimateTokens(recentText);
  if (pickedRecent.length > 0) {
    const charge = recentTokens + separatorForNewSection;
    const usable = Math.max(0, remaining - charge);
    if (charge > remaining) {
      // 硬下限：即使超出剩余预算也要保留至少最近 3 条（如实记录）
      dropped.push({ what: "最近原文（硬下限）", reason: "至少保留最近 " + baseCount + " 条原文，超出剩余预算仍保留", tokens: recentTokens });
    }
    remaining = usable;
  }
  const older = recentAll.slice(0, recentAll.length - baseCount);
  for (let i = older.length - 1; i >= 0; i--) {
    const t = older[i]!;
    const cand = [t, ...pickedRecent];
    const candText = recentTextOf(cand);
    const candTokens = estimateTokens(candText);
    if (candTokens > budget.recent) {
      dropped.push({ what: "最近原文 #" + t.index, reason: "超出 recent 上限，已裁掉最旧原文", tokens: estimateTokens(t.text) });
      continue;
    }
    const extraCharge = candTokens - recentTokens;
    if (extraCharge <= remaining) {
      pickedRecent = cand; recentText = candText; recentTokens = candTokens; remaining -= extraCharge;
    } else {
      dropped.push({ what: "最近原文 #" + t.index, reason: "超出剩余预算，已裁掉最旧原文", tokens: estimateTokens(t.text) });
    }
  }
  if (pickedRecent.length === 0) { recentText = ""; recentTokens = 0; }

  // ---- 次带 6：摘要（额度 = min(budget.summary, 剩余预算 - 分隔符)；lore 已在此之后才分配） ----
  const summaryRaw = [
    input.summaries.sceneMemory ? "本场前情摘要：" + input.summaries.sceneMemory : "",
    input.summaries.chapter ? "本章摘要：" + input.summaries.chapter : "",
    input.summaries.previousScene ? "上一场摘要：" + input.summaries.previousScene : "",
  ].filter(Boolean).join("\n");
  let summaryText = "";
  if (summaryRaw) {
    if (budget.summary <= 0) {
      dropped.push({ what: "摘要", reason: "摘要预算为 0，本轮未注入" });
    } else {
      const capped = trimTo(summaryRaw, budget.summary, "摘要");
      const allow = Math.max(0, Math.min(budget.summary, remaining - separatorForNewSection));
      if (allow > 0) {
        summaryText = trimTo(capped, allow, "摘要（剩余预算）");
        if (summaryText) remaining = Math.max(0, remaining - (estimateTokens(summaryText) + separatorForNewSection));
        else dropped.push({ what: "摘要", reason: "剩余预算不足，本轮未注入" });
      } else {
        dropped.push({ what: "摘要", reason: "剩余预算不足，本轮未注入" });
      }
    }
  }

  // ---- 可砍 7：设定/旧记忆检索（最低优先级，最后分配剩余预算） ----
  const loreCandidates = (input.retrievedLore && input.retrievedLore.length ? input.retrievedLore : input.lore.filter(e => e.constant)).map(e => e.title + "：" + e.content).join("\n");
  let loreText = "";
  if (loreCandidates) {
    const loreRoom = remaining - (requiredCount > 0 ? SEP_TOKENS : 0);
    if (budget.lore > 0 && loreRoom >= 40) {
      const allow = Math.min(budget.lore, loreRoom);
      const capped = trimTo(loreCandidates, budget.lore, "设定/旧记忆检索");
      loreText = trimTo(capped, allow, "设定/旧记忆检索（剩余预算）");
      if (loreText) remaining = Math.max(0, remaining - (estimateTokens(loreText) + (requiredCount > 0 ? SEP_TOKENS : 0)));
    } else {
      dropped.push({ what: "设定/旧记忆检索", reason: budget.lore <= 0 ? "设定检索预算为 0，本轮未注入" : "剩余预算不足，本轮未注入" });
    }
  }

  // ---- 输出顺序按「变化频率」排列以利提示词前缀缓存：稳定段在前，较慢变化段随后，最易变的 states / recent 在末尾 ----
  const byKey = new Map<SectionKey, IncludedSection>();
  for (const sec of requiredSections) byKey.set(sec.key, sec);
  if (loreText) byKey.set("lore", { key: "lore", text: loreText, tokens: estimateTokens(loreText), required: false });
  if (recentText) byKey.set("recent", { key: "recent", text: recentText, tokens: estimateTokens(recentText), required: false });
  if (summaryText) byKey.set("summary", { key: "summary", text: summaryText, tokens: estimateTokens(summaryText), required: false });
  const SECTION_ORDER: SectionKey[] = ["rules", "scene", "threads", "lore", "summary", "states", "recent"];
  const sections: IncludedSection[] = [];
  for (const key of SECTION_ORDER) { const sec = byKey.get(key); if (sec) sections.push(sec); }
  const systemText = sections.map(s => s.text).join(SEP);
  // 真实总 token（含段落分隔符），与 systemText 保持同一口径
  const totalTokens = estimateTokens(systemText);
  if (totalTokens > budget.total) {
    dropped.push({ what: "总输入", reason: "实际注入超出总预算（硬下限：必带段落或至少 3 条最近原文无法再裁，请调大预算）", tokens: totalTokens });
  }
  return {
    sections, totalTokens, dropped,
    manifest: { budget, totalTokens, sections: sections.map(s => ({ key: s.key, tokens: s.tokens })), dropped },
    systemText,
  };
}

/** 判断关键词 term 是否出现在 hay 中：CJK/混合词允许子串；纯 ASCII 词要求词边界（避免 rai 命中 brain）。 */
function termInText(term: string, hay: string): boolean {
  const t = term.toLowerCase();
  if (!t) return false;
  if (!/^[a-z0-9_]+$/.test(t)) return hay.includes(t);
  let from = 0;
  for (;;) {
    const idx = hay.indexOf(t, from);
    if (idx < 0) return false;
    const before = idx > 0 ? hay[idx - 1]! : "";
    const after = idx + t.length < hay.length ? hay[idx + t.length]! : "";
    const word = /[a-z0-9_]/;
    if (!before || !word.test(before)) { if (!after || !word.test(after)) return true; }
    from = idx + 1;
  }
}

/** 简单关键词/角色检索：设定条目 title/keys/content 命中场次关键词或在场角色名，constant 条目也可被选出。 */
export function retrieveLore(lore: LoreEntry[], scene: SceneMeta, characterNames: Record<string, string>): LoreEntry[] {
  const terms = new Set<string>();
  for (const k of [scene.title, scene.locationId, scene.goal, ...scene.cast]) if (k) terms.add(String(k));
  for (const cid of scene.cast) { const n = characterNames[cid]; if (n) terms.add(n); }
  const termList = [...terms];
  const hay = (e: LoreEntry) => (e.title + " " + e.keys.join(" ") + " " + e.content).toLowerCase();
  return lore.filter(e => e.constant || e.keys.some(k => termList.some(t => termInText(t, hay(e)))));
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
