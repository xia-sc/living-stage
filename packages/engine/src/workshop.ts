// M4 剧本工坊纯函数：草案 seed / 公开区 / 隐藏区归一化、确定性校验、隔离检测、playable 兜底与发布前检查。
// 零 IO、零环境依赖；由 server 路由与前端共用类型。

export type WorkshopRating = "all" | "teen";
export type WorkshopLanguage = "zh" | "en";
export type WorkshopSection = "public" | "cast" | "scene" | "hidden" | "all";
export type WorkshopTier = "lead" | "recurring" | "arc" | "bit";
export type WorkshopThreadStatus = "open" | "advanced" | "resolved" | "abandoned";

export interface WorkshopSeed {
  idea: string;
  genres: string[];
  tones: string[];
  length: "one_chapter_one_scene";
  rating: WorkshopRating;
  language: WorkshopLanguage;
}
export interface WorkshopLocationDraft { ref: string; name: string; description: string }
export interface WorkshopCastDraft {
  ref: string; name: string; role: string; publicBio: string; personality: string; speechStyle: string;
  tier: WorkshopTier; playable: boolean; initialLocationRef: string; mood: string; goals: string[]; inventory: string[];
  onstage: boolean;
}
export interface WorkshopSceneDraft {
  title: string; locationRef: string; time: string; mood: string; goal: string; entryCondition: string; exitCondition: string;
  onstageRefs: string[]; ensemble: string[];
}
export interface WorkshopLoreDraft { ref: string; title: string; content: string; keys: string[]; constant: boolean }
export interface WorkshopPublicFactDraft { ref: string; content: string; certainty: number }
export interface WorkshopPublicDraft {
  title: string; premise: string; intro: string; tags: string[]; style: string; narratorTone: string; rules: string[];
  locations: WorkshopLocationDraft[]; cast: WorkshopCastDraft[]; openingScene: WorkshopSceneDraft;
  starterLore: WorkshopLoreDraft[]; starterFacts: WorkshopPublicFactDraft[];
}
export interface WorkshopHiddenFactDraft { ref: string; content: string; certainty: number; knownByRefs: string[] }
export interface WorkshopThreadDraft { ref: string; title: string; status: WorkshopThreadStatus; note: string; relatedRefs: string[] }
export interface WorkshopSecretDraft { ref: string; subjectRef: string; text: string; knownByRefs: string[] }
export interface WorkshopRevealDraft { stage: string; text: string }
export interface WorkshopHiddenDraft {
  facts: WorkshopHiddenFactDraft[];
  threads: WorkshopThreadDraft[];
  secrets: WorkshopSecretDraft[];
  revealPlan: WorkshopRevealDraft[];
}
export interface WorkshopDraft { version: 1; draftId: string; seed: WorkshopSeed; public: WorkshopPublicDraft; hidden: WorkshopHiddenDraft }

export interface WorkshopChecks { isolation: boolean; references: boolean; scene: boolean; cast: boolean; knowledge: boolean }
export interface WorkshopValidationResult {
  ok: boolean; errors: string[]; warnings: string[]; publicLeak: boolean; checks: WorkshopChecks;
}

export const WORKSHOP_LIMITS = {
  idea: 500, title: 40, premise: 80, intro: 1200, tags: 6, style: 200, narratorTone: 120, rules: 8,
  locationsMin: 2, locationsMax: 4, castMin: 3, castMax: 5, castName: 20, castRole: 60, publicBio: 200, publicPersonality: 120, speechStyle: 120,
  goals: 5, goal: 100, inventory: 6, inventoryItem: 60, sceneTitle: 40, sceneField: 200, ensemble: 6, ensembleItem: 40,
  starterLoreMax: 6, starterLoreTitle: 60, starterLoreContent: 400, starterLoreKeys: 8,
  starterFactsMax: 3, starterFactContent: 200, hiddenFactsMax: 5, hiddenFactContent: 300,
  threadsMax: 4, threadTitle: 60, threadNote: 300, threadRelated: 8, secretsMax: 5, secretText: 300, revealMax: 4, revealText: 200,
  ref: 40,
} as const;

export function isWorkshopRef(v: unknown): v is string {
  return typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/.test(v);
}
function str(v: unknown, max: number): string { return typeof v === "string" ? v.trim().slice(0, max) : ""; }
function strRaw(v: unknown): string { return typeof v === "string" ? v.trim() : ""; }
function strArray(v: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const x of v) { const s = str(x, maxLen); if (s && !out.includes(s)) out.push(s); if (out.length >= maxItems) break; }
  return out;
}
function refArray(v: unknown, maxItems: number): string[] {
  return strArray(v, maxItems, WORKSHOP_LIMITS.ref).filter(isWorkshopRef);
}
function clamp01(v: unknown, fallback = 0.8): number {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(1, n));
}
function oneOf<T extends string>(v: unknown, allowed: readonly T[], fallback: T): T {
  return typeof v === "string" && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
}

/** 灵感种子归一化：空串 / 缺省合法；非法类型返回 null（调用方 400）。 */
export function normalizeWorkshopSeed(raw: unknown): WorkshopSeed | null {
  if (raw === undefined || raw === null) raw = {};
  if (typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r.idea !== undefined && typeof r.idea !== "string") return null;
  for (const k of ["genres", "tones"] as const) {
    if (r[k] !== undefined && (!Array.isArray(r[k]) || (r[k] as unknown[]).some(x => typeof x !== "string"))) return null;
  }
  if (r.length !== undefined && r.length !== "one_chapter_one_scene") return null;
  if (r.rating !== undefined && r.rating !== "all" && r.rating !== "teen") return null;
  if (r.language !== undefined && r.language !== "zh" && r.language !== "en") return null;
  return {
    idea: str(r.idea, WORKSHOP_LIMITS.idea),
    genres: strArray(r.genres, 4, 30),
    tones: strArray(r.tones, 4, 30),
    length: "one_chapter_one_scene",
    rating: oneOf(r.rating, ["all", "teen"] as const, "teen"),
    language: oneOf(r.language, ["zh", "en"] as const, "zh"),
  };
}

function normalizeLocation(raw: unknown): WorkshopLocationDraft | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!isWorkshopRef(r.ref)) return null;
  const name = str(r.name, 40);
  if (!name) return null;
  return { ref: r.ref, name, description: str(r.description, 200) };
}

function normalizeCast(raw: unknown): WorkshopCastDraft | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!isWorkshopRef(r.ref)) return null;
  const name = str(r.name, WORKSHOP_LIMITS.castName);
  if (!name) return null;
  const tier = oneOf(r.tier, ["lead", "recurring", "arc", "bit"] as const, "recurring");
  const initialLocationRef = typeof r.initialLocationRef === "string" ? r.initialLocationRef.trim() : "";
  return {
    ref: r.ref, name, role: str(r.role, WORKSHOP_LIMITS.castRole),
    publicBio: str(r.publicBio, WORKSHOP_LIMITS.publicBio),
    personality: str(r.personality, WORKSHOP_LIMITS.publicPersonality),
    speechStyle: str(r.speechStyle, WORKSHOP_LIMITS.speechStyle),
    tier, playable: r.playable === true, initialLocationRef: isWorkshopRef(initialLocationRef) ? initialLocationRef : "",
    mood: str(r.mood, 40),
    goals: strArray(r.goals, WORKSHOP_LIMITS.goals, WORKSHOP_LIMITS.goal),
    inventory: strArray(r.inventory, WORKSHOP_LIMITS.inventory, WORKSHOP_LIMITS.inventoryItem),
    onstage: r.onstage === true,
  };
}

function normalizeScene(raw: unknown): WorkshopSceneDraft | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  return {
    title: str(r.title, WORKSHOP_LIMITS.sceneTitle),
    locationRef: typeof r.locationRef === "string" ? r.locationRef.trim() : "",
    time: str(r.time, 60), mood: str(r.mood, 60), goal: str(r.goal, WORKSHOP_LIMITS.sceneField),
    entryCondition: str(r.entryCondition, WORKSHOP_LIMITS.sceneField), exitCondition: str(r.exitCondition, WORKSHOP_LIMITS.sceneField),
    onstageRefs: refArray(r.onstageRefs, WORKSHOP_LIMITS.castMax),
    ensemble: strArray(r.ensemble, WORKSHOP_LIMITS.ensemble, WORKSHOP_LIMITS.ensembleItem),
  };
}

function normalizeLore(raw: unknown): WorkshopLoreDraft | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!isWorkshopRef(r.ref)) return null;
  const title = str(r.title, WORKSHOP_LIMITS.starterLoreTitle);
  if (!title) return null;
  return { ref: r.ref, title, content: str(r.content, WORKSHOP_LIMITS.starterLoreContent), keys: strArray(r.keys, WORKSHOP_LIMITS.starterLoreKeys, 40), constant: r.constant === true };
}

function normalizePublicFact(raw: unknown): WorkshopPublicFactDraft | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!isWorkshopRef(r.ref)) return null;
  const content = str(r.content, WORKSHOP_LIMITS.starterFactContent);
  if (!content) return null;
  return { ref: r.ref, content, certainty: clamp01(r.certainty, 0.9) };
}

/** 对不作为引用目标的集合（事实 / 线索 / 秘密 / 设定）自动去重 ref：模型常把多条都写成 f1；仅在集合内部唯一即可。 */
function dedupeItemRefs<T extends { ref: string }>(items: T[], prefix: string): T[] {
  const used = new Set<string>();
  return items.map((it, i) => {
    let ref = it.ref;
    if (!ref || used.has(ref)) {
      let n = i + 1; let cand = prefix + n;
      while (used.has(cand)) { n++; cand = prefix + n; }
      ref = cand;
    }
    used.add(ref);
    return { ...it, ref };
  });
}

/** 归一化并截断模型生成的公开区（schema 见 docs/M4-WORKSHOP.md §7.2）。结构性缺项返回 null（触发重试）。 */
export function normalizePublicDraft(raw: unknown): WorkshopPublicDraft | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const src = r.public && typeof r.public === "object" && !Array.isArray(r.public) ? r.public as Record<string, unknown> : r;
  const title = str(src.title, WORKSHOP_LIMITS.title);
  const premise = str(src.premise, WORKSHOP_LIMITS.premise);
  if (!title || !premise) return null;
  if (!Array.isArray(src.locations) || !Array.isArray(src.cast) || !src.openingScene) return null;
  const locations: WorkshopLocationDraft[] = [];
  for (const x of src.locations.slice(0, WORKSHOP_LIMITS.locationsMax)) { const n = normalizeLocation(x); if (n) locations.push(n); }
  if (locations.length < WORKSHOP_LIMITS.locationsMin || locations.length > WORKSHOP_LIMITS.locationsMax) return null;
  if (new Set(locations.map(l => l.ref)).size !== locations.length) return null;
  const cast: WorkshopCastDraft[] = [];
  for (const x of src.cast.slice(0, WORKSHOP_LIMITS.castMax)) { const n = normalizeCast(x); if (n) cast.push(n); }
  if (cast.length < WORKSHOP_LIMITS.castMin || cast.length > WORKSHOP_LIMITS.castMax) return null;
  if (new Set(cast.map(c => c.ref)).size !== cast.length) return null;
  const scene = normalizeScene(src.openingScene);
  if (!scene || !scene.title) return null;
  if (!scene.locationRef && locations[0]) scene.locationRef = locations[0].ref;
  if (!scene.onstageRefs.length) scene.onstageRefs = cast.filter(c => c.onstage).map(c => c.ref);
  if (!scene.onstageRefs.length && cast[0]) scene.onstageRefs = [cast[0].ref];
  for (const c of cast) c.onstage = scene.onstageRefs.includes(c.ref);
  for (const c of cast) if (!c.initialLocationRef && locations[0]) c.initialLocationRef = locations[0].ref;
  const starterLore: WorkshopLoreDraft[] = [];
  if (Array.isArray(src.starterLore)) for (const x of src.starterLore.slice(0, WORKSHOP_LIMITS.starterLoreMax)) { const n = normalizeLore(x); if (n) starterLore.push(n); }
  const starterFacts: WorkshopPublicFactDraft[] = [];
  if (Array.isArray(src.starterFacts)) for (const x of src.starterFacts.slice(0, WORKSHOP_LIMITS.starterFactsMax)) { const n = normalizePublicFact(x); if (n) starterFacts.push(n); }
  const loreDeduped = dedupeItemRefs(starterLore, "lore");
  const factsDeduped = dedupeItemRefs(starterFacts, "f");
  return {
    title, premise,
    intro: str(src.intro, WORKSHOP_LIMITS.intro),
    tags: strArray(src.tags, WORKSHOP_LIMITS.tags, 20),
    style: str(src.style, WORKSHOP_LIMITS.style),
    narratorTone: str(src.narratorTone, WORKSHOP_LIMITS.narratorTone),
    rules: strArray(src.rules, WORKSHOP_LIMITS.rules, 200),
    locations, cast, openingScene: scene, starterLore: loreDeduped, starterFacts: factsDeduped,
  };
}

function normalizeHiddenFact(raw: unknown): WorkshopHiddenFactDraft | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!isWorkshopRef(r.ref)) return null;
  const content = str(r.content, WORKSHOP_LIMITS.hiddenFactContent);
  if (!content) return null;
  return { ref: r.ref, content, certainty: clamp01(r.certainty, 0.9), knownByRefs: refArray(r.knownByRefs, WORKSHOP_LIMITS.castMax) };
}
function normalizeThread(raw: unknown): WorkshopThreadDraft | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!isWorkshopRef(r.ref)) return null;
  const title = str(r.title, WORKSHOP_LIMITS.threadTitle);
  if (!title) return null;
  return {
    ref: r.ref, title, status: oneOf(r.status, ["open", "advanced", "resolved", "abandoned"] as const, "open"),
    note: str(r.note, WORKSHOP_LIMITS.threadNote), relatedRefs: refArray(r.relatedRefs, WORKSHOP_LIMITS.threadRelated),
  };
}
function normalizeSecret(raw: unknown): WorkshopSecretDraft | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!isWorkshopRef(r.ref)) return null;
  const text = str(r.text, WORKSHOP_LIMITS.secretText);
  if (!text) return null;
  const subjectRef = typeof r.subjectRef === "string" ? r.subjectRef.trim() : "";
  if (!isWorkshopRef(subjectRef)) return null;
  return { ref: r.ref, subjectRef, text, knownByRefs: refArray(r.knownByRefs, WORKSHOP_LIMITS.castMax) };
}
function normalizeReveal(raw: unknown): WorkshopRevealDraft | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const text = str(r.text, WORKSHOP_LIMITS.revealText);
  if (!text) return null;
  return { stage: str(r.stage, 20) || "hook", text };
}

/** 归一化模型生成的隐藏区；结构性缺项返回 null（触发重试）。 */
export function normalizeHiddenDraft(raw: unknown): WorkshopHiddenDraft | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const src = r.hidden && typeof r.hidden === "object" && !Array.isArray(r.hidden) ? r.hidden as Record<string, unknown> : r;
  if (!Array.isArray(src.facts) || !Array.isArray(src.threads)) return null;
  const facts: WorkshopHiddenFactDraft[] = [];
  for (const x of src.facts.slice(0, WORKSHOP_LIMITS.hiddenFactsMax)) { const n = normalizeHiddenFact(x); if (n) facts.push(n); }
  if (!facts.length) return null;
  const threads: WorkshopThreadDraft[] = [];
  for (const x of (src.threads || []).slice(0, WORKSHOP_LIMITS.threadsMax)) { const n = normalizeThread(x); if (n) threads.push(n); }
  const secrets: WorkshopSecretDraft[] = [];
  if (Array.isArray(src.secrets)) for (const x of src.secrets.slice(0, WORKSHOP_LIMITS.secretsMax)) { const n = normalizeSecret(x); if (n) secrets.push(n); }
  const revealPlan: WorkshopRevealDraft[] = [];
  if (Array.isArray(src.revealPlan)) for (const x of src.revealPlan.slice(0, WORKSHOP_LIMITS.revealMax)) { const n = normalizeReveal(x); if (n) revealPlan.push(n); }
  return {
    facts: dedupeItemRefs(facts, "f"), threads: dedupeItemRefs(threads, "t"), secrets: dedupeItemRefs(secrets, "s"), revealPlan,
  };
}

/** 深度克隆（草案全是 JSON 数据）。 */
export function cloneWorkshopDraft(d: WorkshopDraft): WorkshopDraft { return JSON.parse(JSON.stringify(d)) as WorkshopDraft; }

function normalizeText(s: string): string {
  return s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}
function maskTerms(normalized: string, terms: string[]): string {
  let out = normalized;
  for (const t of terms) { if (t) out = out.split(t).join("\u0001"); }
  return out;
}
function termsOf(draft: WorkshopDraft): string[] {
  const rawTerms: string[] = [];
  for (const c of draft.public.cast) { rawTerms.push(c.name); }
  for (const l of draft.public.locations) { rawTerms.push(l.name); }
  for (const f of draft.public.starterFacts) { rawTerms.push(f.content); }
  const out: string[] = [];
  for (const t of rawTerms) { const n = normalizeText(t); if (n.length >= 2) out.push(n); }
  // 长词先替换，避免短词切断长词
  return [...new Set(out)].sort((a, b) => b.length - a.length);
}
function publicFieldsOf(draft: WorkshopDraft): string[] {
  const p = draft.public;
  const out: string[] = [p.title, p.premise, p.intro, p.tags.join(" "), p.style, p.narratorTone, p.rules.join(" "), (p.openingScene.ensemble || []).join(" ")];
  for (const c of p.cast) out.push(c.name, c.role, c.publicBio, c.personality, c.speechStyle, c.goals.join(" "), c.inventory.join(" "), c.mood);
  for (const l of p.locations) out.push(l.name, l.description);
  const s = p.openingScene; out.push(s.title, s.time, s.mood, s.goal, s.entryCondition, s.exitCondition);
  for (const lo of p.starterLore) out.push(lo.title, lo.content, lo.keys.join(" "));
  for (const f of p.starterFacts) out.push(f.content);
  return out.map(x => String(x || "")).filter(Boolean);
}
function hiddenTextsOf(draft: WorkshopDraft): string[] {
  const h = draft.hidden; const out: string[] = [];
  for (const f of h.facts) out.push(f.content);
  for (const t of h.threads) out.push(t.note);
  for (const s of h.secrets) out.push(s.text);
  for (const r of h.revealPlan) out.push(r.text);
  return out.map(x => String(x || "")).filter(Boolean);
}
function longestCommonSubstring(a: string, b: string): number {
  if (!a || !b) return 0;
  let best = 0; const prev = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    for (let j = b.length; j >= 1; j--) {
      if (a.charCodeAt(i - 1) === b.charCodeAt(j - 1)) { prev[j] = prev[j - 1]! + 1; if (prev[j]! > best) best = prev[j]!; }
      else prev[j] = 0;
    }
    prev[0] = 0;
  }
  return best;
}
/** 隔离判定：隐藏文本（事实 / 线索备注 / 秘密 / 揭晓节奏）是否被大面积搬进公开字段；先 mask 人名 / 地名 / starterFacts 原文。
 * 判据（避免公开描述里常见的短句造成误报）：隐藏文本 ≥8 字时，最长连续公共子串须 ≥6 字且覆盖隐藏文本 ≥60%（≥80% 也算）；
 * 隐藏文本 <8 字时须整段被公开字段包含或 ≥80% 覆盖。隐藏备注里自然复用一句公开描写（如「报房价一分不多收」）不再判泄露。 */
export function detectPublicLeak(draft: WorkshopDraft): boolean {
  const terms = termsOf(draft);
  const publics = publicFieldsOf(draft).map(p => maskTerms(normalizeText(p), terms)).filter(Boolean);
  for (const rawHidden of hiddenTextsOf(draft)) {
    const h = maskTerms(normalizeText(rawHidden), terms).replace(/\u0001+/g, "\u0001");
    const plainLen = h.replace(/\u0001/g, "").length;
    if (plainLen < 4 && !h.includes("\u0001")) continue;
    if (!h.replace(/\u0001/g, "")) continue;
    for (const p of publics) {
      if (!p) continue;
      const lcs = longestCommonSubstring(h, p);
      if (h.length < 8) { if (h.length >= 4 && lcs / h.length >= 0.8) return true; continue; }
      if (lcs >= 6 && lcs / h.length >= 0.6) return true;
    }
  }
  return false;
}

export interface ValidateWorkshopOptions { myCharacterRef?: string | null; mode?: "immersive" | "director"; forPublish?: boolean }

/** 发布 / 校验 / 重抽共用的确定性校验。 */
export function validateWorkshopDraft(input: unknown, opts: ValidateWorkshopOptions = {}): WorkshopValidationResult {
  const errors: string[] = []; const warnings: string[] = [];
  const checks: WorkshopChecks = { isolation: true, references: true, scene: true, cast: true, knowledge: true };
  const fail = (msg: string, check?: keyof WorkshopChecks) => { errors.push(msg); if (check) checks[check] = false; };
  const draft = input as WorkshopDraft;
  if (!draft || typeof draft !== "object" || Array.isArray(draft) || !draft.public || typeof draft.public !== "object" || !draft.hidden || typeof draft.hidden !== "object") {
    fail("草案结构不合法", "references");
    return { ok: false, errors, warnings, publicLeak: false, checks };
  }
  if (draft.version !== 1) fail("草案版本必须为 1");
  if (typeof draft.draftId !== "string" || !draft.draftId.trim()) fail("缺少 draftId");
  const p = draft.public; const h = draft.hidden;
  const over = (label: string, v: unknown, max: number) => { if (typeof v !== "string") fail(label + " 需为字符串"); else if (v.length > max) fail(label + " 过长（最多 " + max + " 字符）"); };
  if (!p.title?.trim()) fail("缺少标题"); else over("标题", p.title, WORKSHOP_LIMITS.title);
  if (!p.premise?.trim()) fail("缺少一句话前提"); else over("前提", p.premise, WORKSHOP_LIMITS.premise);
  over("公开介绍", p.intro ?? "", WORKSHOP_LIMITS.intro);
  if (p.tags !== undefined && !Array.isArray(p.tags)) fail("tags 需为数组");
  if (p.rules !== undefined && !Array.isArray(p.rules)) fail("rules 需为数组");
  if (!Array.isArray(p.locations)) { fail("locations 需为数组", "references"); } else if (p.locations.length < WORKSHOP_LIMITS.locationsMin || p.locations.length > WORKSHOP_LIMITS.locationsMax) fail("地点需 " + WORKSHOP_LIMITS.locationsMin + "–" + WORKSHOP_LIMITS.locationsMax + " 个", "references");
  if (!Array.isArray(p.cast)) { fail("cast 需为数组", "cast"); } else if (p.cast.length < WORKSHOP_LIMITS.castMin || p.cast.length > WORKSHOP_LIMITS.castMax) fail("人物需 " + WORKSHOP_LIMITS.castMin + "–" + WORKSHOP_LIMITS.castMax + " 位", "cast");
  if (!p.openingScene || typeof p.openingScene !== "object") { fail("缺少第一场", "scene"); }
  if (!Array.isArray(h.facts)) fail("hidden.facts 需为数组", "knowledge");
  if (!Array.isArray(h.threads)) fail("hidden.threads 需为数组", "knowledge");
  if (!Array.isArray(h.secrets)) fail("hidden.secrets 需为数组", "knowledge");
  if (!Array.isArray(h.revealPlan)) fail("hidden.revealPlan 需为数组", "knowledge");
  if (errors.length) return { ok: false, errors, warnings, publicLeak: false, checks };

  const locations = p.locations; const cast = p.cast; const facts = h.facts; const threads = h.threads; const secrets = h.secrets; const reveal = h.revealPlan;
  // ref 只在各自集合内唯一：公开事实与隐藏事实 / 线索 / 秘密 / 设定各自独立命名空间（模型常把公开事实与隐藏事实都编成 f1/f2）。
  const refsByScope = new Map<string, Set<string>>();
  const addRef = (scope: string, kind: string, ref: unknown) => {
    if (!isWorkshopRef(ref)) { fail(kind + " ref 不合法：" + String(ref), "references"); return; }
    let set = refsByScope.get(scope);
    if (!set) { set = new Set<string>(); refsByScope.set(scope, set); }
    if (set.has(ref)) { fail("重复的" + kind + " ref：" + ref, "references"); return; }
    set.add(ref);
  };
  for (const l of locations) { addRef("location", "地点", l.ref); if (!l.name?.trim()) fail("地点缺少名称", "references"); }
  for (const c of cast) { addRef("cast", "人物", c.ref); if (!c.name?.trim()) fail("人物缺少姓名", "cast"); else if (c.name.length > WORKSHOP_LIMITS.castName) fail("人物名过长：" + c.name, "cast"); if (c.publicBio && c.publicBio.length > WORKSHOP_LIMITS.publicBio) fail("人物公开简介过长：" + c.name, "cast"); if (!["lead", "recurring", "arc", "bit"].includes(c.tier)) fail("人物层级不合法：" + c.name, "cast"); }
  for (const lo of p.starterLore || []) addRef("lore", "设定", lo.ref);
  for (const f of p.starterFacts || []) addRef("starterFact", "公开事实", f.ref);
  for (const f of facts) addRef("hiddenFact", "隐藏事实", f.ref);
  for (const t of threads) addRef("thread", "线索", t.ref);
  for (const s of secrets) addRef("secret", "秘密", s.ref);
  // 人物姓名唯一
  const names = new Set<string>();
  for (const c of cast) { const n = String(c.name || "").trim().toLowerCase(); if (n && names.has(n)) fail("人物姓名重复：" + c.name, "cast"); names.add(n); }
  const castRefs = new Set(cast.map(c => c.ref)); const locRefs = new Set(locations.map(l => l.ref));
  const checkCastRef = (label: string, ref: unknown) => { if (typeof ref !== "string" || !castRefs.has(ref)) fail(label + " 引用了不存在的人物：" + String(ref), "references"); };
  const checkLocRef = (label: string, ref: unknown) => { if (typeof ref !== "string" || !locRefs.has(ref)) fail(label + " 引用了不存在的地点：" + String(ref), "references"); };
  for (const c of cast) {
    checkLocRef("人物 " + c.name + " 初始位置", c.initialLocationRef);
    if (c.tier === "lead" && c.playable !== true) { /* lead 也可 NPC，无妨 */ }
  }
  const scene = p.openingScene;
  if (!scene.title?.trim()) fail("第一场缺少标题", "scene");
  checkLocRef("第一场地点", scene.locationRef);
  if (!Array.isArray(scene.onstageRefs) || scene.onstageRefs.length < 1) fail("第一场至少需要 1 位在场人物", "scene");
  else { for (const r of scene.onstageRefs) checkCastRef("第一场在场人物", r); }
  if (scene.goal && scene.goal.length > WORKSHOP_LIMITS.sceneField) fail("第一场目的过长", "scene");
  // 事实 / 线索 / 秘密引用
  const pFactContents = new Set((p.starterFacts || []).map(f => normalizeText(f.content)));
  for (const f of facts) {
    if (!f.content?.trim()) fail("隐藏事实缺少内容：" + f.ref, "knowledge");
    if (f.content && f.content.length > WORKSHOP_LIMITS.hiddenFactContent) fail("隐藏事实过长：" + f.ref, "knowledge");
    if (pFactContents.has(normalizeText(f.content))) fail("隐藏事实不能与公开事实重复：" + f.ref, "knowledge");
    if (!Array.isArray(f.knownByRefs)) fail("隐藏事实 knownByRefs 需为数组：" + f.ref, "knowledge");
    else for (const r of f.knownByRefs) checkCastRef("隐藏事实 knownByRefs", r);
  }
  for (const t of threads) {
    if (!t.title?.trim()) fail("线索缺少标题：" + t.ref, "knowledge");
    if (t.note && t.note.length > WORKSHOP_LIMITS.threadNote) fail("线索备注过长：" + t.ref, "knowledge");
    if (!["open", "advanced", "resolved", "abandoned"].includes(t.status)) fail("线索状态不合法：" + t.ref, "knowledge");
    if (!Array.isArray(t.relatedRefs)) fail("线索 relatedRefs 需为数组：" + t.ref, "knowledge");
    else for (const r of t.relatedRefs) checkCastRef("线索 relatedRefs", r);
  }
  for (const s of secrets) {
    if (!s.text?.trim()) fail("秘密缺少内容：" + s.ref, "knowledge");
    if (s.text && s.text.length > WORKSHOP_LIMITS.secretText) fail("秘密过长：" + s.ref, "knowledge");
    checkCastRef("秘密 subjectRef", s.subjectRef);
    if (!Array.isArray(s.knownByRefs)) fail("秘密 knownByRefs 需为数组：" + s.ref, "knowledge");
    else for (const r of s.knownByRefs) checkCastRef("秘密 knownByRefs", r);
  }
  for (const r of reveal) { if (!r.text?.trim()) fail("揭晓节奏缺少内容", "knowledge"); else if (r.text.length > WORKSHOP_LIMITS.revealText) fail("揭晓节奏过长", "knowledge"); }
  for (const sf of p.starterFacts || []) {
    if (!sf.content?.trim()) fail("公开事实缺少内容：" + sf.ref, "knowledge");
    if (Array.isArray(sf.content) || String(sf.content || "").length > WORKSHOP_LIMITS.starterFactContent) fail("公开事实过长：" + sf.ref, "knowledge");
  }
  // playable 约束
  const hiddenKnowers = new Set<string>();
  for (const f of facts) for (const r of f.knownByRefs || []) hiddenKnowers.add(r);
  for (const s of secrets) for (const r of s.knownByRefs || []) hiddenKnowers.add(r);
  const playables = cast.filter(c => c.playable === true);
  if (!playables.length) fail("至少需要 1 位可扮演人物（playable）", "cast");
  for (const c of cast) {
    if (c.playable === true && hiddenKnowers.has(c.ref)) fail("可扮演人物不能持有隐藏事实或秘密：" + c.name, "cast");
  }
  // 隔离
  const leak = detectPublicLeak(draft);
  if (leak) { checks.isolation = false; fail("公开引子中出现了隐藏真相内容（公开 / 隐藏隔离校验未通过）", "isolation"); }
  // 可达性 warning
  const combinedHidden = [...threads.map(t => t.note || ""), ...secrets.map(s => s.text || ""), ...reveal.map(r => r.text || "")].map(normalizeText).join("\n");
  for (const f of facts) {
    const known = Array.isArray(f.knownByRefs) && f.knownByRefs.length > 0;
    const mentioned = f.content ? combinedHidden.includes(normalizeText(f.content)) : false;
    if (!known && !mentioned) warnings.push("隐藏事实「" + f.ref + "」没有角色知道，也未被线索 / 秘密 / 揭晓节奏提到，主演出可能看不到它");
  }
  for (const r of reveal) if (r.stage && !["hook", "mid", "twist"].includes(r.stage)) warnings.push("揭晓节奏阶段名未识别：" + r.stage);
  // 我的角色 / 模式
  const myRef = opts.myCharacterRef === undefined || opts.myCharacterRef === null ? "" : opts.myCharacterRef;
  if (myRef !== "") {
    const mine = cast.find(c => c.ref === myRef);
    if (!mine) fail("我的角色不存在：" + myRef, "cast");
    else if (mine.playable !== true) fail("我的角色必须是可扮演人物（playable）：" + mine.name, "cast");
    else if (!scene.onstageRefs.includes(myRef)) fail("我的角色需要在第一场初始在场：" + mine.name, "scene");
  }
  if (opts.mode !== undefined) {
    if (opts.mode !== "immersive" && opts.mode !== "director") fail("mode 只能是 immersive 或 director", "cast");
    else if (opts.mode === "immersive" && !myRef) fail("沉浸剧本必须设置我的角色", "cast");
  }
  if (opts.forPublish && myRef === "" && opts.mode === "immersive") fail("沉浸剧本必须设置我的角色", "cast");
  return { ok: errors.length === 0, errors, warnings, publicLeak: leak, checks };
}

/** playable 确定性兜底：只保留 eligible（不持有任何隐藏事实 / 秘密知情）的标记；若全空取首个 eligible（优先 lead）；清除伪造标记。 */
export function enforceWorkshopPlayable(draft: WorkshopDraft): WorkshopDraft {
  const out = cloneWorkshopDraft(draft);
  const knowers = new Set<string>();
  for (const f of out.hidden.facts) for (const r of f.knownByRefs || []) knowers.add(r);
  for (const s of out.hidden.secrets) for (const r of s.knownByRefs || []) knowers.add(r);
  const eligible = out.public.cast.filter(c => !knowers.has(c.ref));
  const marked = eligible.filter(c => c.playable === true);
  for (const c of out.public.cast) c.playable = false;
  if (marked.length) { for (const c of marked) c.playable = true; }
  else {
    const pick = eligible.find(c => c.tier === "lead") || eligible[0];
    if (pick) pick.playable = true;
  }
  for (const c of out.public.cast) c.onstage = out.public.openingScene.onstageRefs.includes(c.ref);
  return out;
}

/** 公开区引用检查（抽卡生成后先验一遍，失败只重试公开区而不是隐藏区）。 */
export function workshopPublicRefErrors(p: WorkshopPublicDraft): string[] {
  const errors: string[] = [];
  const locRefs = new Set((p.locations || []).map(l => l.ref));
  const castRefs = new Set((p.cast || []).map(c => c.ref));
  const names = new Set<string>();
  for (const c of p.cast || []) {
    if (!locRefs.has(c.initialLocationRef)) errors.push("人物 " + c.name + " 初始位置引用了不存在的地点：" + String(c.initialLocationRef));
    const n = String(c.name || "").trim().toLowerCase(); if (n && names.has(n)) errors.push("人物姓名重复：" + c.name); names.add(n);
  }
  const s = p.openingScene;
  if (!s || !s.title?.trim()) errors.push("第一场缺少标题");
  if (s && !locRefs.has(s.locationRef)) errors.push("第一场地点引用了不存在的地点：" + String(s.locationRef));
  if (s && (!Array.isArray(s.onstageRefs) || !s.onstageRefs.length)) errors.push("第一场至少需要 1 位在场人物");
  if (s && Array.isArray(s.onstageRefs)) for (const r of s.onstageRefs) if (!castRefs.has(r)) errors.push("第一场在场人物引用了不存在的人物：" + String(r));
  return errors;
}

/** 生成后的隐藏区清洗：模型有时把地点 / 设定 ref 填进 knownByRefs / relatedRefs / knownByRefs（应为人物 ref）；过滤到现有 cast refs。 */
export function sanitizeWorkshopHiddenRefs(hidden: WorkshopHiddenDraft, cast: { ref: string }[]): WorkshopHiddenDraft {
  const castRefs = new Set((cast || []).map(c => c.ref));
  const out = JSON.parse(JSON.stringify(hidden)) as WorkshopHiddenDraft;
  for (const f of out.facts) f.knownByRefs = (f.knownByRefs || []).filter(r => castRefs.has(r));
  for (const t of out.threads) t.relatedRefs = (t.relatedRefs || []).filter(r => castRefs.has(r));
  for (const s of out.secrets) s.knownByRefs = (s.knownByRefs || []).filter(r => castRefs.has(r));
  return out;
}

/** 公开预览：只含公开区（测试 / 首页预览用，确保不泄露 hidden）。 */
export function buildWorkshopPublicPreview(draft: WorkshopDraft): WorkshopPublicDraft {
  const p = draft.public;
  return JSON.parse(JSON.stringify({
    title: p.title, premise: p.premise, intro: p.intro, tags: p.tags, style: p.style, narratorTone: p.narratorTone, rules: p.rules,
    locations: p.locations, cast: p.cast.map(c => ({ ref: c.ref, name: c.name, role: c.role, publicBio: c.publicBio, tier: c.tier, playable: c.playable })),
    openingScene: p.openingScene, starterLore: p.starterLore, starterFacts: p.starterFacts,
  })) as WorkshopPublicDraft;
}
