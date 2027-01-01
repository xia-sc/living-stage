// 外部 Agent 写剧本的 Authoring Draft（v1）：纯校验 / 归一化 / 预览 / 生成创建计划。
// 零 IO、零环境依赖；ref 之间只在各自命名空间内唯一，导入时由 server 映射为内部 id 并一次性事务写入。
import type {
  AuthoringRefMap, ChapterMeta, CharacterAliveStatus, CharacterLifecycle, CharacterScope, CharacterTier, FactMeta, LocationMeta, LoreEntry,
  SceneMeta, ScriptMeta, StageBlock, Stance, ThreadMeta, UserPersona,
} from "./types.ts";
import { USER_NAME_MAX, cloneJsonValue, containsUserPlaceholderDeep, containsUserPlaceholderInKeys, hasUserPlaceholder, isUserPlaceholderName, replaceUserPlaceholderDeep, fillPersonaProfileDefaults } from "./user-placeholder.ts";

export const AUTHORING_VERSION = 1 as const;
export type AuthoringMode = "director" | "immersive";

export interface AuthoringLocation { ref: string; name: string; description: string; exits: string[]; conditions: string[] }
export interface AuthoringRelationship { targetRef: string; stance: Stance; trust: number }
export interface AuthoringCharacterInitial {
  aliveStatus: CharacterAliveStatus; locationRef: string; mood: string;
  goals: string[]; conditions: string[]; inventory: string[]; relationships: AuthoringRelationship[];
}
export interface AuthoringCharacter {
  ref: string; name: string; aliases: string[]; tier: CharacterTier; scope: CharacterScope; scopeRef: string | null;
  lifecycle: CharacterLifecycle; purpose: string; profile: Record<string, unknown>; relatedThreadRefs: string[];
  /** 头像 / 立绘：png/jpeg/webp/gif base64 data URL（≤2MB）；空串 = 无 */ avatar: string;
  initial: AuthoringCharacterInitial;
}
export interface AuthoringScene {
  ref: string; title: string; locationRef: string; time: string; mood: string; goal: string;
  entryCondition: string; exitCondition: string; cast: string[]; ensemble: string[];
  /** 场头背景：preset:<id> 或图片 data URL；空串 = 无 */ background: string;
  /** 场次环境音："" | fog | rain | drone */ ambient: string;
}
export interface AuthoringChapter { ref: string; title: string; goal: string; synopsis: string; /** 章幕背景：preset:<id> 或图片 data URL；空串 = 无 */ background: string; scenes: AuthoringScene[] }
export interface AuthoringLore { ref: string; title: string; content: string; keys: string[]; constant: boolean }
export interface AuthoringThread { ref: string; title: string; status: ThreadMeta["status"]; note: string; relatedCharacterRefs: string[] }
/** knownByRefs = null 表示所有人物初始就知道（公开事实）；[] 表示初始无人知道；数组表示只有列出的人物知道。 */
export interface AuthoringFact { ref: string; content: string; certainty: number; knownByRefs: string[] | null }

export type AuthoringOpeningBlock =
  | { kind: "narration" | "action"; text: string }
  | { kind: "dialogue"; characterRef: string; text: string };

export interface AuthoringDraft {
  version: typeof AUTHORING_VERSION;
  draftId: string;
  title: string;
  premise: string;
  intro: string;
  mode: AuthoringMode;
  playerCharacterRef: string | null;
  /** 本次导入是否把 {{USER}} 人物设为我的角色：true 是 / false 否 / null 跟随用户档案开关（缺省 null） */
  userCharacterAsPlayer: boolean | null;
  /** 首页封面：png/jpeg/webp/gif base64 data URL（≤2MB）；空串 = 无 */
  cover: string;
  tags: string[];
  style: string;
  narratorTone: string;
  rules: string[];
  notes: string;
  locations: AuthoringLocation[];
  characters: AuthoringCharacter[];
  chapters: AuthoringChapter[];
  lore: AuthoringLore[];
  threads: AuthoringThread[];
  facts: AuthoringFact[];
  /** 第一场开场舞台块（可选；导入后成为第一回合，玩家可编辑） */
  opening: AuthoringOpeningBlock[];
}

export const AUTHORING_LIMITS = {
  draftId: 120, title: 120, premise: 2000, intro: 100000, style: 2000, narratorTone: 300, rulesMax: 30, rule: 1000, tagsMax: 20, tag: 40, notes: 20000,
  chaptersMin: 1, chaptersMax: 12, chapterTitle: 80, chapterField: 4000, scenesPerChapterMax: 20, scenesTotalMax: 60,
  sceneTitle: 80, sceneField: 500, sceneMeta: 60, ensembleMax: 12, ensembleItem: 60,
  locationsMin: 1, locationsMax: 30, locationName: 80, locationDesc: 4000, exitsMax: 50, locConditionsMax: 20, locCondition: 200,
  charactersMin: 1, charactersMax: 40, charName: 100, aliasesMax: 20, alias: 100, purpose: 500, profileJson: 16000,
  goalsMax: 10, goal: 200, charConditionsMax: 20, charCondition: 200, inventoryMax: 30, inventoryItem: 200,
  relationshipsMax: 30, trustMin: -100, trustMax: 100,
  loreMax: 60, loreTitle: 200, loreContent: 20000, loreKeysMax: 50, loreKey: 100,
  threadsMax: 40, threadTitle: 200, threadNote: 4000, threadRelatedMax: 30,
  factsMax: 80, factContent: 4000, ref: 40, assetBytes: 2 * 1024 * 1024,
  openingMax: 12, openingText: 2000,
} as const;

export interface AuthoringSummary {
  mode: AuthoringMode; chapters: number; scenes: number; characters: number; locations: number;
  lore: number; threads: number; facts: number; publicFacts: number; hiddenFacts: number;
  openingBlocks: number;
  playerCharacterRef: string | null; playerCharacter: string;
}
export interface AuthoringParseResult { ok: boolean; errors: string[]; warnings: string[]; draft: AuthoringDraft | null; summary: AuthoringSummary }
export interface AuthoringValidationResult { ok: boolean; errors: string[]; warnings: string[]; summary: AuthoringSummary }
export interface AuthoringPreviewResult { ok: boolean; errors: string[]; warnings: string[]; markdown: string; summary: AuthoringSummary }

export interface AuthoringCreatePlan {
  meta: ScriptMeta;
  characters: {
    id: string; name: string; profile: Record<string, unknown>;
    state: {
      aliveStatus: CharacterAliveStatus; locationId: string; mood: string; goals: string[]; conditions: string[]; inventory: string[];
      relationships: { target: string; stance: Stance; trust: number }[]; knows: string[];
    };
    tier: CharacterTier; scope: CharacterScope; scopeRef: string | null; lifecycle: CharacterLifecycle;
    aliases: string[]; purpose: string; relatedThreads: string[]; avatar: string;
  }[];
  locations: LocationMeta[];
  chapters: (ChapterMeta & { background: string })[];
  scenes: (SceneMeta & { background: string; ambient: string })[];
  lore: LoreEntry[];
  threads: ThreadMeta[];
  facts: FactMeta[];
  opening: StageBlock[];
  refs: Required<AuthoringRefMap>;
}

const TOP_KEYS = ["version", "draftId", "title", "premise", "intro", "cover", "mode", "playerCharacterRef", "userCharacterAsPlayer", "tags", "style", "narratorTone", "rules", "notes", "locations", "characters", "chapters", "lore", "threads", "facts", "opening"] as const;
const OPENING_TEXT_KEYS = ["kind", "text"] as const;
const OPENING_DIALOGUE_KEYS = ["kind", "text", "characterRef"] as const;
const LOC_KEYS = ["ref", "name", "description", "exits", "conditions"] as const;
const CHAPTER_KEYS = ["ref", "title", "goal", "synopsis", "background", "scenes"] as const;
const SCENE_KEYS = ["ref", "title", "locationRef", "time", "mood", "goal", "entryCondition", "exitCondition", "cast", "ensemble", "background", "ambient"] as const;
const CHAR_KEYS = ["ref", "name", "aliases", "tier", "scope", "scopeRef", "lifecycle", "purpose", "profile", "relatedThreadRefs", "avatar", "initial"] as const;
const INITIAL_KEYS = ["aliveStatus", "locationRef", "mood", "goals", "conditions", "inventory", "relationships"] as const;
const REL_KEYS = ["targetRef", "stance", "trust"] as const;
const LORE_KEYS = ["ref", "title", "content", "keys", "constant"] as const;
const THREAD_KEYS = ["ref", "title", "status", "note", "relatedCharacterRefs"] as const;
const FACT_KEYS = ["ref", "content", "certainty", "knownByRefs"] as const;

const REF_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/;
const DRAFT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/;
const TIERS: readonly CharacterTier[] = ["lead", "recurring", "arc", "bit"];
const SCOPES: readonly CharacterScope[] = ["script", "chapter", "scene"];
const LIFECYCLES: readonly CharacterLifecycle[] = ["planned", "active", "archived"];
const ALIVE_STATUSES: readonly CharacterAliveStatus[] = ["alive", "injured", "unconscious", "dead", "missing"];
const STANCES: readonly Stance[] = ["ally", "friendly", "neutral", "wary", "hostile"];
const THREAD_STATUSES: readonly ThreadMeta["status"][] = ["open", "advanced", "resolved", "abandoned"];
const MODES: readonly AuthoringMode[] = ["director", "immersive"];
const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function isPlainObject(v: unknown): v is Record<string, unknown> { return !!v && typeof v === "object" && !Array.isArray(v); }
function pushErr(errors: string[], path: string, msg: string): void { errors.push(path ? path + ": " + msg : msg); }
function checkKeys(obj: Record<string, unknown>, allowed: readonly string[], path: string, errors: string[]): void {
  for (const k of Object.keys(obj)) if (!allowed.includes(k)) pushErr(errors, path ? path + "." + k : k, "未知字段（允许：" + allowed.join(", ") + "）");
}
function isRef(v: unknown): v is string { return typeof v === "string" && REF_RE.test(v); }

function readStr(v: unknown, path: string, errors: string[], max: number, opts?: { required?: boolean; defaultValue?: string }): string {
  if (v === undefined || v === null) {
    if (opts?.required) { pushErr(errors, path, "必填，需为字符串"); return ""; }
    return opts?.defaultValue ?? "";
  }
  if (typeof v !== "string") { pushErr(errors, path, "需为字符串"); return opts?.defaultValue ?? ""; }
  const s = v.trim();
  if (opts?.required && !s) { pushErr(errors, path, "不能为空"); return ""; }
  if (s.length > max) { pushErr(errors, path, "过长（最多 " + max + " 字符）"); return s.slice(0, max); }
  return s;
}
function readStrArr(v: unknown, path: string, errors: string[], maxItems: number, maxLen: number): string[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) { pushErr(errors, path, "需为字符串数组"); return []; }
  const out: string[] = [];
  for (let i = 0; i < v.length; i++) {
    if (typeof v[i] !== "string") { pushErr(errors, path + "[" + i + "]", "需为字符串"); continue; }
    const s = (v[i] as string).trim();
    if (!s) continue;
    if (s.length > maxLen) { pushErr(errors, path + "[" + i + "]", "过长（最多 " + maxLen + " 字符）"); continue; }
    if (!out.includes(s)) out.push(s);
  }
  if (out.length > maxItems) { pushErr(errors, path, "条目过多（最多 " + maxItems + " 条）"); return out.slice(0, maxItems); }
  return out;
}
function readRef(v: unknown, path: string, errors: string[], required: boolean): string {
  if (v === undefined || v === null || v === "") {
    if (required) pushErr(errors, path, "必填，需为 ref（字母数字开头，可含 _ -，最多 40 字符）");
    return "";
  }
  if (typeof v !== "string") { pushErr(errors, path, "需为 ref 字符串"); return ""; }
  const s = v.trim();
  if (!REF_RE.test(s)) { pushErr(errors, path, "ref 不合法（字母数字开头，可含 _ -，最多 40 字符）：" + s.slice(0, 60)); return ""; }
  return s;
}
function readRefArr(v: unknown, path: string, errors: string[], maxItems: number): string[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) { pushErr(errors, path, "需为 ref 数组"); return []; }
  const out: string[] = [];
  for (let i = 0; i < v.length; i++) {
    const r = readRef(v[i], path + "[" + i + "]", errors, true);
    if (r && !out.includes(r)) out.push(r);
  }
  if (out.length > maxItems) { pushErr(errors, path, "条目过多（最多 " + maxItems + " 条）"); return out.slice(0, maxItems); }
  return out;
}
function readEnum<T extends string>(v: unknown, allowed: readonly T[], path: string, errors: string[], def?: T): T {
  if (v === undefined || v === null) {
    if (def !== undefined) return def;
    pushErr(errors, path, "必填，可选值：" + allowed.join(" / "));
    return allowed[0]!;
  }
  if (typeof v !== "string" || !(allowed as readonly string[]).includes(v)) {
    pushErr(errors, path, "不在允许范围（" + allowed.join(" / ") + "）：" + String(v).slice(0, 60));
    return def ?? allowed[0]!;
  }
  return v as T;
}
function readNum(v: unknown, path: string, errors: string[], min: number, max: number, def: number): number {
  if (v === undefined || v === null) return def;
  if (typeof v !== "number" || !Number.isFinite(v)) { pushErr(errors, path, "需为数字"); return def; }
  if (v < min || v > max) { pushErr(errors, path, "需在 " + min + "–" + max + " 之间"); return def; }
  return v;
}
function readBool(v: unknown, path: string, errors: string[], def: boolean): boolean {
  if (v === undefined || v === null) return def;
  if (typeof v !== "boolean") { pushErr(errors, path, "需为布尔值"); return def; }
  return v;
}
function readProfile(v: unknown, path: string, errors: string[]): Record<string, unknown> {
  if (v === undefined || v === null) return {};
  if (!isPlainObject(v)) { pushErr(errors, path, "需为对象"); return {}; }
  let size = 0;
  try { size = JSON.stringify(v).length; } catch { pushErr(errors, path, "无法序列化为 JSON"); return {}; }
  if (size > AUTHORING_LIMITS.profileJson) { pushErr(errors, path, "过大（最多 " + AUTHORING_LIMITS.profileJson + " 字符 JSON）"); return {}; }
  const walk = (x: unknown, depth: number, p: string): void => {
    if (depth > 32) { pushErr(errors, p, "嵌套过深"); return; }
    if (Array.isArray(x)) { for (let i = 0; i < x.length; i++) walk(x[i], depth + 1, p + "[" + i + "]"); return; }
    if (!x || typeof x !== "object") return;
    for (const k of Object.keys(x as Record<string, unknown>)) {
      if (DANGEROUS_KEYS.has(k)) { pushErr(errors, p + "." + k, "包含不安全的键"); continue; }
      if (hasUserPlaceholder(k)) { pushErr(errors, p + "." + k, "字段名不能包含 {{USER}} 占位符（不做替换）"); continue; }
      walk((x as Record<string, unknown>)[k], depth + 1, p + "." + k);
    }
  };
  walk(v, 0, path);
  try { return JSON.parse(JSON.stringify(v)) as Record<string, unknown>; } catch { return {}; }
}

const COVER_DATA_URL_RE = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/;
const BACKGROUND_PRESET_RE = /^preset:[a-z0-9-]{1,24}$/;
const AMBIENT_IDS = ["", "fog", "rain", "drone"] as const;
function base64DecodedBytes(b64: string): number {
  const pad = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  return Math.floor(b64.length * 3 / 4) - pad;
}
/** 图片 data URL（png/jpeg/webp/gif，≤2MB）；空 / 缺省返回 ""。 */
function readImageDataUrl(v: unknown, path: string, errors: string[]): string {
  if (v === undefined || v === null) return "";
  if (typeof v !== "string") { pushErr(errors, path, "需为 png/jpeg/webp/gif 的 base64 data URL 字符串"); return ""; }
  const s = v.trim();
  if (!s) return "";
  const m = COVER_DATA_URL_RE.exec(s);
  if (!m) { pushErr(errors, path, "需为 png/jpeg/webp/gif 的 base64 data URL（不支持 http 外链 / SVG / 本地路径）"); return ""; }
  if (base64DecodedBytes(m[2]!) > AUTHORING_LIMITS.assetBytes) { pushErr(errors, path, "图片过大（解码后最多 2MB）"); return ""; }
  return s;
}
/** 背景：内置预设 preset:<id> 或图片 data URL；空 / 缺省返回 ""。 */
function readBackground(v: unknown, path: string, errors: string[]): string {
  if (v === undefined || v === null) return "";
  if (typeof v !== "string") { pushErr(errors, path, "需为 preset:<id> 或 png/jpeg/webp/gif 的 base64 data URL 字符串"); return ""; }
  const s = v.trim();
  if (!s) return "";
  if (BACKGROUND_PRESET_RE.test(s)) return s;
  return readImageDataUrl(s, path, errors);
}
/** 场次环境音："" | fog | rain | drone；缺省 ""。 */
function readAmbient(v: unknown, path: string, errors: string[]): string {
  if (v === undefined || v === null || v === "") return "";
  if (typeof v !== "string" || !(AMBIENT_IDS as readonly string[]).includes(v)) { pushErr(errors, path, "不在允许范围（空 / fog / rain / drone）：" + String(v).slice(0, 60)); return ""; }
  return v;
}

function firstSceneOfDraft(draft: Pick<AuthoringDraft, "chapters">): AuthoringScene | null { return draft.chapters[0]?.scenes[0] ?? null; }
function defaultScope(tier: CharacterTier): CharacterScope { return tier === "arc" ? "chapter" : tier === "bit" ? "scene" : "script"; }
function emptySummary(): AuthoringSummary {
  return { mode: "director", chapters: 0, scenes: 0, characters: 0, locations: 0, lore: 0, threads: 0, facts: 0, publicFacts: 0, hiddenFacts: 0, openingBlocks: 0, playerCharacterRef: null, playerCharacter: "" };
}
function summarize(draft: AuthoringDraft): AuthoringSummary {
  const player = draft.playerCharacterRef ? draft.characters.find(c => c.ref === draft.playerCharacterRef) : null;
  const scenes = draft.chapters.reduce((n, ch) => n + ch.scenes.length, 0);
  const hiddenFacts = draft.facts.filter(f => f.knownByRefs !== null).length;
  return {
    mode: draft.mode, chapters: draft.chapters.length, scenes, characters: draft.characters.length, locations: draft.locations.length,
    lore: draft.lore.length, threads: draft.threads.length, facts: draft.facts.length, publicFacts: draft.facts.length - hiddenFacts, hiddenFacts,
    openingBlocks: draft.opening.length,
    playerCharacterRef: draft.playerCharacterRef, playerCharacter: player ? player.name : "",
  };
}

/** 解析并校验 Authoring Draft；返回归一化草案（有错误时 draft 为 null）与 warnings。 */
export function parseAuthoringDraft(raw: unknown): AuthoringParseResult {
  const errors: string[] = []; const warnings: string[] = [];
  const fail = (): AuthoringParseResult => ({ ok: false, errors, warnings, draft: null, summary: emptySummary() });
  if (!isPlainObject(raw)) { pushErr(errors, "", "Authoring Draft 必须是 JSON 对象"); return fail(); }
  checkKeys(raw, TOP_KEYS, "", errors);
  if (containsUserPlaceholderInKeys(raw)) pushErr(errors, "", "字段名不能包含 {{USER}} 占位符（不做替换）");
  if (containsUserPlaceholderDeep(raw)) warnings.push("草案包含 {{USER}} 占位符，导入时将替换为用户档案名字");
  if (raw.version !== AUTHORING_VERSION) pushErr(errors, "version", "必须为 " + AUTHORING_VERSION);
  const draftIdRaw = typeof raw.draftId === "string" ? raw.draftId.trim() : "";
  if (!draftIdRaw) pushErr(errors, "draftId", "必填，需为稳定的草案 ID（建议 slug-日期时间）");
  else if (!DRAFT_ID_RE.test(draftIdRaw)) pushErr(errors, "draftId", "不合法（字母数字开头，可含 . _ : -，最多 120 字符）");
  const title = readStr(raw.title, "title", errors, AUTHORING_LIMITS.title, { required: true });
  const premise = readStr(raw.premise, "premise", errors, AUTHORING_LIMITS.premise, { required: true });
  const intro = readStr(raw.intro, "intro", errors, AUTHORING_LIMITS.intro);
  const cover = readImageDataUrl(raw.cover, "cover", errors);
  const mode = readEnum(raw.mode, MODES, "mode", errors, "director");
  let userCharacterAsPlayer: boolean | null = null;
  if (raw.userCharacterAsPlayer !== undefined && raw.userCharacterAsPlayer !== null) {
    if (typeof raw.userCharacterAsPlayer !== "boolean") pushErr(errors, "userCharacterAsPlayer", "需为布尔值");
    else userCharacterAsPlayer = raw.userCharacterAsPlayer;
  }
  const tags = readStrArr(raw.tags, "tags", errors, AUTHORING_LIMITS.tagsMax, AUTHORING_LIMITS.tag);
  const style = readStr(raw.style, "style", errors, AUTHORING_LIMITS.style);
  const narratorTone = readStr(raw.narratorTone, "narratorTone", errors, AUTHORING_LIMITS.narratorTone, { defaultValue: "第三人称" });
  const rules = readStrArr(raw.rules, "rules", errors, AUTHORING_LIMITS.rulesMax, AUTHORING_LIMITS.rule);
  const notes = readStr(raw.notes, "notes", errors, AUTHORING_LIMITS.notes);

  // ---- locations ----
  const locations: AuthoringLocation[] = [];
  const locRefs = new Set<string>();
  if (!Array.isArray(raw.locations)) pushErr(errors, "locations", "必填，需为地点数组");
  else {
    if (raw.locations.length < AUTHORING_LIMITS.locationsMin) pushErr(errors, "locations", "至少需要 " + AUTHORING_LIMITS.locationsMin + " 个地点");
    if (raw.locations.length > AUTHORING_LIMITS.locationsMax) pushErr(errors, "locations", "最多 " + AUTHORING_LIMITS.locationsMax + " 个地点");
    for (let i = 0; i < Math.min(raw.locations.length, AUTHORING_LIMITS.locationsMax); i++) {
      const item = raw.locations[i]; const p = "locations[" + i + "]";
      if (!isPlainObject(item)) { pushErr(errors, p, "需为对象"); continue; }
      checkKeys(item, LOC_KEYS, p, errors);
      const ref = readRef(item.ref, p + ".ref", errors, true);
      if (ref) { if (locRefs.has(ref)) pushErr(errors, p + ".ref", "重复的地点 ref：" + ref); else locRefs.add(ref); }
      const name = readStr(item.name, p + ".name", errors, AUTHORING_LIMITS.locationName, { required: true });
      const description = readStr(item.description, p + ".description", errors, AUTHORING_LIMITS.locationDesc);
      const exits = readRefArr(item.exits, p + ".exits", errors, AUTHORING_LIMITS.exitsMax);
      const conditions = readStrArr(item.conditions, p + ".conditions", errors, AUTHORING_LIMITS.locConditionsMax, AUTHORING_LIMITS.locCondition);
      locations.push({ ref, name, description, exits, conditions });
    }
  }
  // ---- chapters / scenes ----
  const chapters: AuthoringChapter[] = [];
  const chapterRefs = new Set<string>(); const sceneRefs = new Set<string>();
  let totalScenes = 0;
  if (!Array.isArray(raw.chapters)) pushErr(errors, "chapters", "必填，需为章节数组");
  else {
    if (raw.chapters.length < AUTHORING_LIMITS.chaptersMin) pushErr(errors, "chapters", "至少需要 " + AUTHORING_LIMITS.chaptersMin + " 章");
    if (raw.chapters.length > AUTHORING_LIMITS.chaptersMax) pushErr(errors, "chapters", "最多 " + AUTHORING_LIMITS.chaptersMax + " 章");
    for (let ci = 0; ci < Math.min(raw.chapters.length, AUTHORING_LIMITS.chaptersMax); ci++) {
      const item = raw.chapters[ci]; const p = "chapters[" + ci + "]";
      if (!isPlainObject(item)) { pushErr(errors, p, "需为对象"); continue; }
      checkKeys(item, CHAPTER_KEYS, p, errors);
      const ref = readRef(item.ref, p + ".ref", errors, true);
      if (ref) { if (chapterRefs.has(ref)) pushErr(errors, p + ".ref", "重复的章 ref：" + ref); else chapterRefs.add(ref); }
      const chTitle = readStr(item.title, p + ".title", errors, AUTHORING_LIMITS.chapterTitle, { required: true });
      const goal = readStr(item.goal, p + ".goal", errors, AUTHORING_LIMITS.chapterField);
      const synopsis = readStr(item.synopsis, p + ".synopsis", errors, AUTHORING_LIMITS.chapterField);
      const chapterBackground = readBackground(item.background, p + ".background", errors);
      const scenes: AuthoringScene[] = [];
      if (!Array.isArray(item.scenes) || !item.scenes.length) { pushErr(errors, p + ".scenes", "至少需要 1 场"); }
      else {
        if (item.scenes.length > AUTHORING_LIMITS.scenesPerChapterMax) pushErr(errors, p + ".scenes", "每章最多 " + AUTHORING_LIMITS.scenesPerChapterMax + " 场");
        for (let si = 0; si < Math.min(item.scenes.length, AUTHORING_LIMITS.scenesPerChapterMax); si++) {
          const s = item.scenes[si]; const sp = p + ".scenes[" + si + "]";
          if (!isPlainObject(s)) { pushErr(errors, sp, "需为对象"); continue; }
          checkKeys(s, SCENE_KEYS, sp, errors);
          totalScenes++;
          const sref = readRef(s.ref, sp + ".ref", errors, true);
          if (sref) { if (sceneRefs.has(sref)) pushErr(errors, sp + ".ref", "重复的场 ref：" + sref); else sceneRefs.add(sref); }
          const stitle = readStr(s.title, sp + ".title", errors, AUTHORING_LIMITS.sceneTitle, { required: true });
          const locationRef = readRef(s.locationRef, sp + ".locationRef", errors, false);
          const time = readStr(s.time, sp + ".time", errors, AUTHORING_LIMITS.sceneMeta);
          const mood = readStr(s.mood, sp + ".mood", errors, AUTHORING_LIMITS.sceneMeta);
          const sgoal = readStr(s.goal, sp + ".goal", errors, AUTHORING_LIMITS.sceneField);
          const entryCondition = readStr(s.entryCondition, sp + ".entryCondition", errors, AUTHORING_LIMITS.sceneField);
          const exitCondition = readStr(s.exitCondition, sp + ".exitCondition", errors, AUTHORING_LIMITS.sceneField);
          const cast = readRefArr(s.cast, sp + ".cast", errors, AUTHORING_LIMITS.charactersMax);
          const ensemble = readStrArr(s.ensemble, sp + ".ensemble", errors, AUTHORING_LIMITS.ensembleMax, AUTHORING_LIMITS.ensembleItem);
          const background = readBackground(s.background, sp + ".background", errors);
          const ambient = readAmbient(s.ambient, sp + ".ambient", errors);
          scenes.push({ ref: sref, title: stitle, locationRef, time, mood, goal: sgoal, entryCondition, exitCondition, cast, ensemble, background, ambient });
        }
      }
      chapters.push({ ref, title: chTitle, goal, synopsis, background: chapterBackground, scenes });
    }
    if (totalScenes > AUTHORING_LIMITS.scenesTotalMax) pushErr(errors, "chapters", "总场次不能超过 " + AUTHORING_LIMITS.scenesTotalMax);
  }

  // ---- characters ----
  const characters: AuthoringCharacter[] = [];
  const charRefs = new Set<string>();
  let placeholderCharCount = 0;
  if (!Array.isArray(raw.characters)) pushErr(errors, "characters", "必填，需为人物数组");
  else {
    if (raw.characters.length < AUTHORING_LIMITS.charactersMin) pushErr(errors, "characters", "至少需要 " + AUTHORING_LIMITS.charactersMin + " 位人物");
    if (raw.characters.length > AUTHORING_LIMITS.charactersMax) pushErr(errors, "characters", "最多 " + AUTHORING_LIMITS.charactersMax + " 位人物");
    for (let i = 0; i < Math.min(raw.characters.length, AUTHORING_LIMITS.charactersMax); i++) {
      const item = raw.characters[i]; const p = "characters[" + i + "]";
      if (!isPlainObject(item)) { pushErr(errors, p, "需为对象"); continue; }
      checkKeys(item, CHAR_KEYS, p, errors);
      const ref = readRef(item.ref, p + ".ref", errors, true);
      if (ref) { if (charRefs.has(ref)) pushErr(errors, p + ".ref", "重复的人物 ref：" + ref); else charRefs.add(ref); }
      const name = readStr(item.name, p + ".name", errors, AUTHORING_LIMITS.charName, { required: true });
      if (isUserPlaceholderName(name)) placeholderCharCount++;
      const aliases = readStrArr(item.aliases, p + ".aliases", errors, AUTHORING_LIMITS.aliasesMax, AUTHORING_LIMITS.alias);
      const tier = readEnum(item.tier, TIERS, p + ".tier", errors, "recurring");
      const scope = readEnum(item.scope, SCOPES, p + ".scope", errors, defaultScope(tier));
      const scopeRefRaw = readRef(item.scopeRef, p + ".scopeRef", errors, false);
      const lifecycle = readEnum(item.lifecycle, LIFECYCLES, p + ".lifecycle", errors, "active");
      const purpose = readStr(item.purpose, p + ".purpose", errors, AUTHORING_LIMITS.purpose);
      const profile = readProfile(item.profile, p + ".profile", errors);
      const relatedThreadRefs = readRefArr(item.relatedThreadRefs, p + ".relatedThreadRefs", errors, AUTHORING_LIMITS.threadsMax);
      const avatar = readImageDataUrl(item.avatar, p + ".avatar", errors);
      let initRaw: Record<string, unknown> = {};
      if (item.initial !== undefined && item.initial !== null) {
        if (!isPlainObject(item.initial)) pushErr(errors, p + ".initial", "需为对象");
        else { checkKeys(item.initial, INITIAL_KEYS, p + ".initial", errors); initRaw = item.initial as Record<string, unknown>; }
      }
      const ip = p + ".initial";
      const aliveStatus = readEnum(initRaw.aliveStatus, ALIVE_STATUSES, ip + ".aliveStatus", errors, "alive");
      const locationRefRaw = readRef(initRaw.locationRef, ip + ".locationRef", errors, false);
      const mood = readStr(initRaw.mood, ip + ".mood", errors, 100);
      const goals = readStrArr(initRaw.goals, ip + ".goals", errors, AUTHORING_LIMITS.goalsMax, AUTHORING_LIMITS.goal);
      const conditions = readStrArr(initRaw.conditions, ip + ".conditions", errors, AUTHORING_LIMITS.charConditionsMax, AUTHORING_LIMITS.charCondition);
      const inventory = readStrArr(initRaw.inventory, ip + ".inventory", errors, AUTHORING_LIMITS.inventoryMax, AUTHORING_LIMITS.inventoryItem);
      const relationships: AuthoringRelationship[] = [];
      const relSeen = new Set<string>();
      if (initRaw.relationships !== undefined && initRaw.relationships !== null) {
        if (!Array.isArray(initRaw.relationships)) pushErr(errors, ip + ".relationships", "需为数组");
        else {
          if (initRaw.relationships.length > AUTHORING_LIMITS.relationshipsMax) pushErr(errors, ip + ".relationships", "最多 " + AUTHORING_LIMITS.relationshipsMax + " 条关系");
          for (let ri = 0; ri < Math.min(initRaw.relationships.length, AUTHORING_LIMITS.relationshipsMax); ri++) {
            const rel = initRaw.relationships[ri]; const rp = ip + ".relationships[" + ri + "]";
            if (!isPlainObject(rel)) { pushErr(errors, rp, "需为对象"); continue; }
            checkKeys(rel, REL_KEYS, rp, errors);
            const targetRef = readRef(rel.targetRef, rp + ".targetRef", errors, true);
            if (targetRef) { if (relSeen.has(targetRef)) pushErr(errors, rp + ".targetRef", "重复的关系目标：" + targetRef); else relSeen.add(targetRef); }
            const stance = readEnum(rel.stance, STANCES, rp + ".stance", errors, "neutral");
            const trust = readNum(rel.trust, rp + ".trust", errors, AUTHORING_LIMITS.trustMin, AUTHORING_LIMITS.trustMax, 0);
            relationships.push({ targetRef, stance, trust });
          }
        }
      }
      characters.push({
        ref, name, aliases, tier, scope, scopeRef: scopeRefRaw || null, lifecycle, purpose, profile, relatedThreadRefs, avatar,
        initial: { aliveStatus, locationRef: locationRefRaw, mood, goals, conditions, inventory, relationships },
      });
    }
  }

  // ---- lore / threads / facts ----
  const lore: AuthoringLore[] = [];
  const loreRefs = new Set<string>();
  if (raw.lore !== undefined && raw.lore !== null) {
    if (!Array.isArray(raw.lore)) pushErr(errors, "lore", "需为数组");
    else {
      if (raw.lore.length > AUTHORING_LIMITS.loreMax) pushErr(errors, "lore", "最多 " + AUTHORING_LIMITS.loreMax + " 条设定");
      for (let i = 0; i < Math.min(raw.lore.length, AUTHORING_LIMITS.loreMax); i++) {
        const item = raw.lore[i]; const p = "lore[" + i + "]";
        if (!isPlainObject(item)) { pushErr(errors, p, "需为对象"); continue; }
        checkKeys(item, LORE_KEYS, p, errors);
        const ref = readRef(item.ref, p + ".ref", errors, true);
        if (ref) { if (loreRefs.has(ref)) pushErr(errors, p + ".ref", "重复的设定 ref：" + ref); else loreRefs.add(ref); }
        const title = readStr(item.title, p + ".title", errors, AUTHORING_LIMITS.loreTitle, { required: true });
        const content = readStr(item.content, p + ".content", errors, AUTHORING_LIMITS.loreContent, { required: true });
        const keys = readStrArr(item.keys, p + ".keys", errors, AUTHORING_LIMITS.loreKeysMax, AUTHORING_LIMITS.loreKey);
        const constant = readBool(item.constant, p + ".constant", errors, false);
        lore.push({ ref, title, content, keys, constant });
      }
    }
  }
  const threads: AuthoringThread[] = [];
  const threadRefs = new Set<string>();
  if (raw.threads !== undefined && raw.threads !== null) {
    if (!Array.isArray(raw.threads)) pushErr(errors, "threads", "需为数组");
    else {
      if (raw.threads.length > AUTHORING_LIMITS.threadsMax) pushErr(errors, "threads", "最多 " + AUTHORING_LIMITS.threadsMax + " 条线索");
      for (let i = 0; i < Math.min(raw.threads.length, AUTHORING_LIMITS.threadsMax); i++) {
        const item = raw.threads[i]; const p = "threads[" + i + "]";
        if (!isPlainObject(item)) { pushErr(errors, p, "需为对象"); continue; }
        checkKeys(item, THREAD_KEYS, p, errors);
        const ref = readRef(item.ref, p + ".ref", errors, true);
        if (ref) { if (threadRefs.has(ref)) pushErr(errors, p + ".ref", "重复的线索 ref：" + ref); else threadRefs.add(ref); }
        const title = readStr(item.title, p + ".title", errors, AUTHORING_LIMITS.threadTitle, { required: true });
        const status = readEnum(item.status, THREAD_STATUSES, p + ".status", errors, "open");
        const note = readStr(item.note, p + ".note", errors, AUTHORING_LIMITS.threadNote);
        const relatedCharacterRefs = readRefArr(item.relatedCharacterRefs, p + ".relatedCharacterRefs", errors, AUTHORING_LIMITS.threadRelatedMax);
        threads.push({ ref, title, status, note, relatedCharacterRefs });
      }
    }
  }
  const facts: AuthoringFact[] = [];
  const factRefs = new Set<string>();
  if (raw.facts !== undefined && raw.facts !== null) {
    if (!Array.isArray(raw.facts)) pushErr(errors, "facts", "需为数组");
    else {
      if (raw.facts.length > AUTHORING_LIMITS.factsMax) pushErr(errors, "facts", "最多 " + AUTHORING_LIMITS.factsMax + " 条事实");
      for (let i = 0; i < Math.min(raw.facts.length, AUTHORING_LIMITS.factsMax); i++) {
        const item = raw.facts[i]; const p = "facts[" + i + "]";
        if (!isPlainObject(item)) { pushErr(errors, p, "需为对象"); continue; }
        checkKeys(item, FACT_KEYS, p, errors);
        const ref = readRef(item.ref, p + ".ref", errors, true);
        if (ref) { if (factRefs.has(ref)) pushErr(errors, p + ".ref", "重复的事实 ref：" + ref); else factRefs.add(ref); }
        const content = readStr(item.content, p + ".content", errors, AUTHORING_LIMITS.factContent, { required: true });
        const certainty = readNum(item.certainty, p + ".certainty", errors, 0, 1, 0.8);
        let knownByRefs: string[] | null = null;
        if (item.knownByRefs !== undefined && item.knownByRefs !== null) knownByRefs = readRefArr(item.knownByRefs, p + ".knownByRefs", errors, AUTHORING_LIMITS.charactersMax);
        facts.push({ ref, content, certainty, knownByRefs });
      }
    }
  }

  if (placeholderCharCount > 1) pushErr(errors, "characters", "只能有一个名字为 {{USER}} 的人物，请只保留一位或明确改名");
  // ---- opening（第一场开场舞台块，可选） ----
  const opening: AuthoringOpeningBlock[] = [];
  if (raw.opening !== undefined && raw.opening !== null) {
    if (!Array.isArray(raw.opening)) pushErr(errors, "opening", "需为舞台块数组");
    else {
      if (raw.opening.length > AUTHORING_LIMITS.openingMax) pushErr(errors, "opening", "最多 " + AUTHORING_LIMITS.openingMax + " 个开场舞台块");
      for (let i = 0; i < Math.min(raw.opening.length, AUTHORING_LIMITS.openingMax); i++) {
        const item = raw.opening[i]; const p = "opening[" + i + "]";
        if (!isPlainObject(item)) { pushErr(errors, p, "需为对象"); continue; }
        if (item.kind === "narration" || item.kind === "action") {
          checkKeys(item, OPENING_TEXT_KEYS, p, errors);
          const text = readStr(item.text, p + ".text", errors, AUTHORING_LIMITS.openingText, { required: true });
          if (text) opening.push({ kind: item.kind, text });
        } else if (item.kind === "dialogue") {
          checkKeys(item, OPENING_DIALOGUE_KEYS, p, errors);
          const characterRef = readRef(item.characterRef, p + ".characterRef", errors, true);
          const text = readStr(item.text, p + ".text", errors, AUTHORING_LIMITS.openingText, { required: true });
          if (text) opening.push({ kind: "dialogue", characterRef, text });
        } else {
          pushErr(errors, p + ".kind", "只能是 narration / dialogue / action");
        }
      }
    }
  }

  // ---- 引用与默认值解析 ----
  const firstLocationRef = locations[0]?.ref || "";
  const firstChapterRef = chapters[0]?.ref || "";
  const firstScene = firstSceneOfDraft({ chapters });
  const firstSceneRef = firstScene?.ref || "";
  const firstSceneLocRaw = firstScene?.locationRef || firstLocationRef;

  for (let i = 0; i < locations.length; i++) {
    const loc = locations[i]!; const p = "locations[" + i + "].exits";
    const clean: string[] = [];
    for (const ex of loc.exits) { if (!locRefs.has(ex)) pushErr(errors, p, "引用了不存在的地点：" + String(ex).slice(0, 60)); else clean.push(ex); }
    loc.exits = clean;
  }
  for (let ci = 0; ci < chapters.length; ci++) {
    const ch = chapters[ci]!;
    for (let si = 0; si < ch.scenes.length; si++) {
      const sc = ch.scenes[si]!; const p = "chapters[" + ci + "].scenes[" + si + "]";
      if (!sc.locationRef) sc.locationRef = firstLocationRef;
      if (sc.locationRef && !locRefs.has(sc.locationRef)) pushErr(errors, p + ".locationRef", "引用了不存在的地点：" + sc.locationRef);
      const cleanCast: string[] = [];
      for (const cr of sc.cast) { if (!charRefs.has(cr)) pushErr(errors, p + ".cast", "引用了不存在的人物：" + cr); else cleanCast.push(cr); }
      sc.cast = cleanCast;
      if (!sc.cast.length) pushErr(errors, p + ".cast", "至少需要 1 位在场人物");
    }
  }
  for (let i = 0; i < characters.length; i++) {
    const c = characters[i]!; const p = "characters[" + i + "]";
    if (c.scope === "script") {
      if (c.scopeRef) pushErr(errors, p + ".scopeRef", "scope=script 时 scopeRef 必须为空");
      c.scopeRef = null;
    } else if (c.scope === "chapter") {
      if (!c.scopeRef) c.scopeRef = firstChapterRef || null;
      if (c.scopeRef && !chapterRefs.has(c.scopeRef)) pushErr(errors, p + ".scopeRef", "引用了不存在的章：" + c.scopeRef);
    } else {
      if (!c.scopeRef) c.scopeRef = firstSceneRef || null;
      if (c.scopeRef && !sceneRefs.has(c.scopeRef)) pushErr(errors, p + ".scopeRef", "引用了不存在的场：" + c.scopeRef);
    }
    for (const tr of c.relatedThreadRefs) if (!threadRefs.has(tr)) pushErr(errors, p + ".relatedThreadRefs", "引用了不存在的线索：" + tr);
    if (!c.initial.locationRef) c.initial.locationRef = firstSceneLocRaw;
    if (c.initial.locationRef && !locRefs.has(c.initial.locationRef)) pushErr(errors, p + ".initial.locationRef", "引用了不存在的地点：" + c.initial.locationRef);
    for (const rel of c.initial.relationships) {
      if (rel.targetRef === c.ref) pushErr(errors, p + ".initial.relationships", "不能把关系目标设为本人：" + rel.targetRef);
      else if (!charRefs.has(rel.targetRef)) pushErr(errors, p + ".initial.relationships", "引用了不存在的人物：" + rel.targetRef);
    }
  }
  for (let i = 0; i < threads.length; i++) {
    const t = threads[i]!; const p = "threads[" + i + "].relatedCharacterRefs";
    const clean: string[] = [];
    for (const cr of t.relatedCharacterRefs) { if (!charRefs.has(cr)) pushErr(errors, p, "引用了不存在的人物：" + cr); else clean.push(cr); }
    t.relatedCharacterRefs = clean;
  }
  for (let i = 0; i < facts.length; i++) {
    const f = facts[i]!; const p = "facts[" + i + "].knownByRefs";
    if (f.knownByRefs !== null) {
      const clean: string[] = [];
      for (const cr of f.knownByRefs) { if (!charRefs.has(cr)) pushErr(errors, p, "引用了不存在的人物：" + cr); else clean.push(cr); }
      f.knownByRefs = clean;
    }
  }
  let playerCharacterRef: string | null = null;
  if (raw.playerCharacterRef !== undefined && raw.playerCharacterRef !== null && raw.playerCharacterRef !== "") {
    playerCharacterRef = readRef(raw.playerCharacterRef, "playerCharacterRef", errors, true) || null;
    if (playerCharacterRef && !charRefs.has(playerCharacterRef)) { pushErr(errors, "playerCharacterRef", "引用了不存在的人物：" + playerCharacterRef); playerCharacterRef = null; }
  }
  if (mode === "immersive" && !playerCharacterRef) pushErr(errors, "playerCharacterRef", "沉浸剧本（mode=immersive）必须设置 playerCharacterRef");
  if (playerCharacterRef && firstScene && !firstScene.cast.includes(playerCharacterRef)) pushErr(errors, "playerCharacterRef", "我的角色必须在第一场 cast 中：" + playerCharacterRef);
  for (let i = 0; i < opening.length; i++) {
    const b = opening[i]!; const p = "opening[" + i + "].characterRef";
    if (b.kind !== "dialogue") continue;
    if (!charRefs.has(b.characterRef)) pushErr(errors, p, "引用了不存在的人物：" + b.characterRef);
    else {
      if (playerCharacterRef && b.characterRef === playerCharacterRef) pushErr(errors, p, "开场对白不能替我的角色发言：" + b.characterRef);
      if (firstScene && !firstScene.cast.includes(b.characterRef)) pushErr(errors, p, "对白角色必须在第一场 cast 中：" + b.characterRef);
    }
  }

  // ---- 可玩性提示（warnings，不阻断）----
  if (firstScene) {
    for (const cr of firstScene.cast) {
      const c = characters.find(x => x.ref === cr); if (!c) continue;
      if (c.lifecycle === "planned" || c.lifecycle === "archived") warnings.push("第一场 cast 含 " + (c.lifecycle === "planned" ? "计划中" : "已归档") + "人物：" + c.name + "（" + cr + "）");
      if (c.initial.aliveStatus === "dead" || c.initial.aliveStatus === "missing" || c.initial.aliveStatus === "unconscious") warnings.push("第一场 cast 含状态为 " + c.initial.aliveStatus + " 的人物：" + c.name + "（" + cr + "）");
    }
  }
  const castAnywhere = new Set<string>();
  for (const ch of chapters) for (const sc of ch.scenes) for (const cr of sc.cast) castAnywhere.add(cr);
  for (const c of characters) if (c.lifecycle === "active" && !castAnywhere.has(c.ref)) warnings.push("人物未出现在任何场次的 cast 中：" + c.name + "（" + c.ref + "）");
  for (const f of facts) if (f.knownByRefs !== null && f.knownByRefs.length === 0) warnings.push("事实初始无人知道（knownByRefs 为空）：" + f.ref + " — " + f.content.slice(0, 40));

  if (errors.length) return fail();
  const draft: AuthoringDraft = {
    version: AUTHORING_VERSION, draftId: draftIdRaw, title, premise, intro, cover, mode, playerCharacterRef, userCharacterAsPlayer, tags, style, narratorTone, rules, notes,
    locations, characters, chapters, lore, threads, facts, opening,
  };
  return { ok: true, errors, warnings, draft, summary: summarize(draft) };
}

/** 不允许被 {{USER}} 替换的键（引用 / id / 资源 / 枚举）：出现占位符时保留原样交给校验拒绝。 */
const AUTHORING_USER_SKIP_KEYS: ReadonlySet<string> = new Set([
  "ref", "draftId", "cover", "avatar", "background", "ambient", "exits", "cast", "characterRef", "locationRef",
  "targetRef", "relatedCharacterRefs", "relatedThreadRefs", "scopeRef", "knownByRefs", "userCharacterAsPlayer",
]);

export interface AuthoringUserPrepInfo {
  used: boolean; name: string; replacedFields: number;
  userCharacterRef: string | null; boundPlayerCharacterRef: string | null; autoAddedToFirstScene: boolean;
}
export interface AuthoringUserPrepResult {
  ok: boolean; errors: string[]; warnings: string[]; draft: unknown; info: AuthoringUserPrepInfo;
}

/**
 * Authoring Draft 的 {{USER}} 预处理（纯函数）：
 * - 把文本字段与 {{USER}} 人物名替换为 userName；字段名 / ref / draftId / 资源字段不替换。
 * - 名字恰为 {{USER}} 的人物：至多一位；可被设为 playerCharacterRef（草案 userCharacterAsPlayer 优先，其次 persona 开关）。
 * - 自动把该人物加入第一场 cast 并 warning；若其初始知道受限事实只给 warning（不静默改作者设计）。
 * - requireName=false 用于离线校验：缺名字时不报错、保留占位符，只给提示。
 */
export function prepareAuthoringDraftUser(raw: unknown, opts: { userName?: string | null; autoPlayerCharacter?: boolean; requireName?: boolean; persona?: UserPersona | null } = {}): AuthoringUserPrepResult {
  const errors: string[] = []; const warnings: string[] = [];
  const info: AuthoringUserPrepInfo = { used: false, name: "", replacedFields: 0, userCharacterRef: null, boundPlayerCharacterRef: null, autoAddedToFirstScene: false };
  if (!isPlainObject(raw)) return { ok: true, errors, warnings, draft: raw, info };
  const userName = typeof opts.userName === "string" ? opts.userName.trim() : "";
  if (userName.length > USER_NAME_MAX) {
    errors.push("用户档案中的名字过长（最多 " + USER_NAME_MAX + " 字符），无法作为角色名使用");
    return { ok: false, errors, warnings, draft: raw, info };
  }
  const rawChars = Array.isArray(raw.characters) ? raw.characters : [];
  const placeholderChars = rawChars.filter((c): c is Record<string, unknown> => isPlainObject(c) && isUserPlaceholderName(c.name));
  if (placeholderChars.length > 1) {
    errors.push("只能有一个名字为 {{USER}} 的人物，请只保留一位或明确改名");
    return { ok: false, errors, warnings, draft: raw, info };
  }
  const placeholderChar = placeholderChars[0];
  const userCharRef = placeholderChar && typeof placeholderChar.ref === "string" ? placeholderChar.ref.trim() : "";
  info.userCharacterRef = userCharRef || null;
  const usedBefore = placeholderChars.length > 0 || containsUserPlaceholderDeep(raw, { skipKeys: AUTHORING_USER_SKIP_KEYS });
  info.used = usedBefore;
  if (!userName) {
    if (usedBefore && opts.requireName === true) {
      errors.push("草案包含 {{USER}}，请先在用户档案（persona）填写名字");
      return { ok: false, errors, warnings, draft: raw, info };
    }
    if (usedBefore) warnings.push("草案包含 {{USER}} 占位符，导入时将替换为用户档案名字");
    return { ok: true, errors, warnings, draft: cloneJsonValue(raw), info };
  }
  const replaced = replaceUserPlaceholderDeep(raw, userName, { skipKeys: AUTHORING_USER_SKIP_KEYS });
  const cloned = replaced.value as Record<string, unknown>;
  info.replacedFields = replaced.count;
  info.name = userName;
  // 替换后名字冲突（与另一位人物重名）
  if (userCharRef) {
    const lower = userName.toLowerCase();
    const charsAfter = Array.isArray(cloned.characters) ? cloned.characters : [];
    for (const c of charsAfter) {
      if (!isPlainObject(c)) continue;
      if (c === placeholderChar) continue;
      if (typeof c.ref === "string" && c.ref.trim() === userCharRef) continue;
      if (typeof c.name === "string" && c.name.trim().toLowerCase() === lower) {
        errors.push("人物名字冲突：用户档案名字「" + userName + "」已被另一位人物使用，请改名或调整用户档案名字");
        return { ok: false, errors, warnings, draft: raw, info };
      }
    }
  }
  // 是否设为我的角色：草案显式 playerCharacterRef > 草案 userCharacterAsPlayer > persona 开关
  const rawPlayerRef = typeof cloned.playerCharacterRef === "string" ? cloned.playerCharacterRef.trim() : "";
  const uflag = raw.userCharacterAsPlayer;
  if (userCharRef && !rawPlayerRef) {
    const auto = uflag === true || ((uflag === undefined || uflag === null) && opts.autoPlayerCharacter === true);
    if (auto) { cloned.playerCharacterRef = userCharRef; info.boundPlayerCharacterRef = userCharRef; }
  } else if (userCharRef && rawPlayerRef === userCharRef) {
    info.boundPlayerCharacterRef = userCharRef;
  }
  // 角色名被替换后，第一场自动加入 {{USER}} 人物（warning）
  if (userCharRef) {
    const chapters = cloned.chapters;
    const firstChapter = Array.isArray(chapters) ? chapters[0] : null;
    const firstScene = isPlainObject(firstChapter) && Array.isArray(firstChapter.scenes) ? firstChapter.scenes[0] : null;
    if (isPlainObject(firstScene) && Array.isArray(firstScene.cast) && !firstScene.cast.includes(userCharRef)) {
      firstScene.cast.push(userCharRef);
      info.autoAddedToFirstScene = true;
      warnings.push(userName + " 不在第一场 cast，已自动加入");
    }
  }
  // 隐藏事实 warning（不静默改作者设计）
  if (userCharRef && Array.isArray(cloned.facts)) {
    for (const f of cloned.facts) {
      if (!isPlainObject(f) || !Array.isArray(f.knownByRefs)) continue;
      if (!f.knownByRefs.includes(userCharRef)) continue;
      const ref = typeof f.ref === "string" ? f.ref : "";
      warnings.push(userName + " 人物初始知道受限事实" + (ref ? "（" + ref + "）" : "") + "：建议对由 {{USER}} 扮演的主要人物隐瞒隐藏真相");
    }
  }
  // 只填充 {{USER}} 人物空的 profile 字段（personality / speechStyle / description）
  if (userCharRef) {
    const charsAfter = Array.isArray(cloned.characters) ? cloned.characters : [];
    const target = charsAfter.find((c): c is Record<string, unknown> => isPlainObject(c) && typeof c.ref === "string" && c.ref.trim() === userCharRef);
    if (target) {
      const profile = isPlainObject(target.profile) ? target.profile : {};
      if (!isPlainObject(target.profile)) target.profile = profile;
      fillPersonaProfileDefaults(profile, opts.persona);
    }
  }
  if (replaced.count > 0) warnings.push("已用用户档案名字「" + userName + "」替换 {{USER}}（" + replaced.count + " 处）");
  return { ok: true, errors, warnings, draft: cloned, info };
}

export function validateAuthoringDraft(raw: unknown): AuthoringValidationResult {
  const p = parseAuthoringDraft(raw);
  return { ok: p.ok, errors: p.errors, warnings: p.warnings, summary: p.summary };
}

/** 供 agent / 人工复核的 Markdown 预览（隐藏真相会显示；只用于作者侧，不用于舞台或玩家视角）。 */
export function buildAuthoringPreview(draft: AuthoringDraft): string {
  const char = (ref: string) => draft.characters.find(c => c.ref === ref)?.name || ref;
  const loc = (ref: string) => draft.locations.find(l => l.ref === ref)?.name || ref;
  const lines: string[] = [];
  lines.push("# 《" + draft.title + "》");
  lines.push("");
  lines.push("- 模式：" + (draft.mode === "immersive" ? "沉浸剧本" : "导演剧本") + (draft.playerCharacterRef ? " · 我的角色：" + char(draft.playerCharacterRef) + "（" + draft.playerCharacterRef + "）" : ""));
  lines.push("- 一句话前提：" + draft.premise);
  if (draft.cover) lines.push("- 封面：已内嵌图片（" + Math.round(base64DecodedBytes((COVER_DATA_URL_RE.exec(draft.cover)?.[2] || "")) / 1024) + " KB）");
  if (draft.tags.length) lines.push("- 标签：" + draft.tags.join(" / "));
  if (draft.style) lines.push("- 演出风格：" + draft.style);
  if (draft.narratorTone) lines.push("- 旁白基调：" + draft.narratorTone);
  if (draft.rules.length) lines.push("- 规则：" + draft.rules.join("；"));
  if (draft.opening.length) {
    lines.push("", "## 开场（第一场，共 " + draft.opening.length + " 块）");
    for (const b of draft.opening) {
      if (b.kind === "dialogue") lines.push("- " + char(b.characterRef) + "：" + b.text);
      else lines.push((b.kind === "action" ? "（动作）" : "（旁白）") + b.text);
    }
  }
  if (draft.intro) { lines.push("", "## 剧本介绍（公开 Markdown）", "", draft.intro); }
  lines.push("", "## 人物表（" + draft.characters.length + "）");
  for (const c of draft.characters) {
    const init = c.initial;
    const knows = draft.facts.filter(f => f.knownByRefs === null || f.knownByRefs.includes(c.ref)).map(f => f.ref);
    lines.push("- **" + c.name + "**（" + c.ref + "）· " + c.tier + "/" + c.scope + (c.scopeRef ? ":" + c.scopeRef : "") + " · " + c.lifecycle + " · " + init.aliveStatus + " @ " + loc(init.locationRef) + (init.mood ? " · 情绪：" + init.mood : ""));
    if (c.purpose) lines.push("  - 目的：" + c.purpose);
    if (c.avatar) lines.push("  - 头像：已内嵌图片");
    if (c.aliases.length) lines.push("  - 别名：" + c.aliases.join("、"));
    if (init.goals.length) lines.push("  - 目标：" + init.goals.join("；"));
    if (init.inventory.length) lines.push("  - 携带：" + init.inventory.join("、"));
    if (init.conditions.length) lines.push("  - 状况：" + init.conditions.join("；"));
    if (init.relationships.length) lines.push("  - 关系：" + init.relationships.map(r => char(r.targetRef) + "（" + r.stance + " " + r.trust + "）").join("；"));
    if (knows.length) lines.push("  - 初始知道：" + knows.join("、"));
    const notes = typeof c.profile.privateNotes === "string" && c.profile.privateNotes.trim() ? c.profile.privateNotes.trim() : "";
    if (notes) lines.push("  - 作者私记（不主动公开）：" + notes.replace(/\s+/g, " ").slice(0, 200));
  }
  lines.push("", "## 章节与场次（" + draft.chapters.length + " 章 · " + draft.chapters.reduce((n, ch) => n + ch.scenes.length, 0) + " 场）");
  for (const ch of draft.chapters) {
    lines.push("", "### " + ch.title + "（" + ch.ref + "）" + (ch.goal ? " · 章目标：" + ch.goal : "") + (ch.background ? " · 章幕背景：" + (ch.background.startsWith("preset:") ? ch.background : "已内嵌图片") : ""));
    if (ch.synopsis) lines.push(ch.synopsis);
    for (const sc of ch.scenes) {
      lines.push("- **" + sc.title + "**（" + sc.ref + "）@ " + loc(sc.locationRef) + (sc.time ? " · " + sc.time : "") + (sc.mood ? " · " + sc.mood : ""));
      lines.push("  - 在场：" + sc.cast.map(char).join("、") + (sc.ensemble.length ? " · 群像：" + sc.ensemble.join("、") : ""));
      if (sc.background || sc.ambient) lines.push("  - 氛围：" + (sc.background ? "背景 " + (sc.background.startsWith("preset:") ? sc.background : "已内嵌图片") : "") + (sc.background && sc.ambient ? " · " : "") + (sc.ambient ? "环境音 " + sc.ambient : ""));
      if (sc.goal) lines.push("  - 场目标：" + sc.goal);
      if (sc.entryCondition || sc.exitCondition) lines.push("  - 进入条件：" + (sc.entryCondition || "—") + " → 退出条件：" + (sc.exitCondition || "—"));
    }
  }
  lines.push("", "## 事实与知识分布（" + draft.facts.length + "）");
  if (!draft.facts.length) lines.push("- （无）");
  for (const f of draft.facts) {
    const who = f.knownByRefs === null ? "公开（所有人）" : f.knownByRefs.length ? "仅 " + f.knownByRefs.map(char).join("、") + " 知道" : "初始无人知道";
    lines.push("- [" + who + "] **" + f.ref + "**：" + f.content + "（确定性 " + f.certainty + "）");
  }
  if (draft.threads.length) {
    lines.push("", "## 线索（" + draft.threads.length + "）");
    for (const t of draft.threads) lines.push("- **" + t.title + "**（" + t.ref + "）· " + t.status + (t.relatedCharacterRefs.length ? " · 相关：" + t.relatedCharacterRefs.map(char).join("、") : "") + (t.note ? " · " + t.note : ""));
  }
  if (draft.lore.length) {
    lines.push("", "## 设定（" + draft.lore.length + "）");
    for (const l of draft.lore) lines.push("- **" + l.title + "**（" + l.ref + "）" + (l.constant ? " · 常驻" : "") + (l.keys.length ? " · 关键词：" + l.keys.join("、") : ""));
  }
  lines.push("", "## 地点（" + draft.locations.length + "）");
  for (const l of draft.locations) lines.push("- **" + l.name + "**（" + l.ref + "）" + (l.description ? "：" + l.description : "") + (l.exits.length ? " · 出口：" + l.exits.map(loc).join("、") : ""));
  if (draft.notes) { lines.push("", "## 作者笔记", "", draft.notes); }
  return lines.join("\n");
}

export function previewAuthoringDraft(raw: unknown): AuthoringPreviewResult {
  const p = parseAuthoringDraft(raw);
  return { ok: p.ok, errors: p.errors, warnings: p.warnings, markdown: p.draft ? buildAuthoringPreview(p.draft) : "", summary: p.summary };
}

/** 将归一化草案映射为 repo.createScript 可直接消费的结构（所有 ref → 新内部 id，一次性事务落库）。 */
export function materializeAuthoringDraft(draft: AuthoringDraft, opts: { scriptId: string; now: string; newId: (prefix: string, ref?: string) => string }): AuthoringCreatePlan {
  const charId = new Map<string, string>(); const locId = new Map<string, string>(); const chapterId = new Map<string, string>();
  const sceneId = new Map<string, string>(); const loreId = new Map<string, string>(); const threadId = new Map<string, string>();
  const factId = new Map<string, string>();
  for (const c of draft.characters) charId.set(c.ref, opts.newId("char", c.ref));
  for (const l of draft.locations) locId.set(l.ref, opts.newId("loc", l.ref));
  for (const ch of draft.chapters) { chapterId.set(ch.ref, opts.newId("ch", ch.ref)); for (const sc of ch.scenes) sceneId.set(sc.ref, opts.newId("sc", sc.ref)); }
  for (const l of draft.lore) loreId.set(l.ref, opts.newId("lore", l.ref));
  for (const t of draft.threads) threadId.set(t.ref, opts.newId("thread", t.ref));
  for (const f of draft.facts) factId.set(f.ref, opts.newId("fact", f.ref));
  const refs: Required<AuthoringRefMap> = {
    characters: Object.fromEntries(charId), locations: Object.fromEntries(locId), chapters: Object.fromEntries(chapterId),
    scenes: Object.fromEntries(sceneId), lore: Object.fromEntries(loreId), threads: Object.fromEntries(threadId), facts: Object.fromEntries(factId),
  };

  const knowsByChar = new Map<string, string[]>();
  for (const c of draft.characters) knowsByChar.set(c.ref, []);
  for (const f of draft.facts) {
    const fid = factId.get(f.ref)!;
    const targets = f.knownByRefs === null ? draft.characters.map(c => c.ref) : f.knownByRefs;
    for (const cr of targets) { const arr = knowsByChar.get(cr); if (arr && !arr.includes(fid)) arr.push(fid); }
  }

  const meta: ScriptMeta = {
    id: opts.scriptId, title: draft.title, premise: draft.premise, intro: draft.intro, ...(draft.cover ? { cover: draft.cover } : {}), mode: draft.mode,
    ...(draft.playerCharacterRef ? { playerCharacterId: charId.get(draft.playerCharacterRef) || "" } : {}),
    style: draft.style, narratorTone: draft.narratorTone, rules: draft.rules.slice(), source: "manual", tags: draft.tags.slice(),
    authoring: { version: AUTHORING_VERSION, draftId: draft.draftId, importedAt: opts.now, ...(draft.notes ? { notes: draft.notes } : {}), refs },
  };
  const characters: AuthoringCreatePlan["characters"] = draft.characters.map(c => ({
    id: charId.get(c.ref)!, name: c.name, profile: c.profile,
    tier: c.tier, scope: c.scope,
    scopeRef: c.scope === "chapter" ? (chapterId.get(c.scopeRef || "") || null) : c.scope === "scene" ? (sceneId.get(c.scopeRef || "") || null) : null,
    lifecycle: c.lifecycle, aliases: c.aliases.slice(), purpose: c.purpose, avatar: c.avatar,
    relatedThreads: c.relatedThreadRefs.map(r => threadId.get(r) || "").filter(Boolean),
    state: {
      aliveStatus: c.initial.aliveStatus, locationId: locId.get(c.initial.locationRef) || "", mood: c.initial.mood,
      goals: c.initial.goals.slice(), conditions: c.initial.conditions.slice(), inventory: c.initial.inventory.slice(),
      relationships: c.initial.relationships.map(r => ({ target: charId.get(r.targetRef) || "", stance: r.stance, trust: r.trust })),
      knows: (knowsByChar.get(c.ref) || []).slice(),
    },
  }));
  const locations: LocationMeta[] = draft.locations.map(l => ({ id: locId.get(l.ref)!, name: l.name, description: l.description, exits: l.exits.map(e => locId.get(e) || "").filter(Boolean), conditions: l.conditions.slice() }));
  const chapters: AuthoringCreatePlan["chapters"] = draft.chapters.map(ch => ({ id: chapterId.get(ch.ref)!, scriptId: opts.scriptId, title: ch.title, goal: ch.goal, synopsis: ch.synopsis, state: "open", summary: "", background: ch.background }));
  let order = 0;
  const scenes: AuthoringCreatePlan["scenes"] = draft.chapters.flatMap(ch => ch.scenes.map(sc => ({
    id: sceneId.get(sc.ref)!, scriptId: opts.scriptId, chapterId: chapterId.get(ch.ref)!, title: sc.title,
    locationId: locId.get(sc.locationRef) || "", time: sc.time, mood: sc.mood, goal: sc.goal, entryCondition: sc.entryCondition, exitCondition: sc.exitCondition,
    cast: sc.cast.map(r => charId.get(r) || "").filter(Boolean), ensemble: sc.ensemble.slice(), state: "open", summary: "", order: order++, background: sc.background, ambient: sc.ambient,
  })));
  const lore: LoreEntry[] = draft.lore.map(l => ({ id: loreId.get(l.ref)!, scriptId: opts.scriptId, title: l.title, content: l.content, keys: l.keys.slice(), constant: l.constant }));
  const threads: ThreadMeta[] = draft.threads.map(t => ({
    id: threadId.get(t.ref)!, scriptId: opts.scriptId, title: t.title, status: t.status, note: t.note,
    relatedCharacters: t.relatedCharacterRefs.map(r => charId.get(r) || "").filter(Boolean),
  }));
  const facts: FactMeta[] = draft.facts.map(f => ({ id: factId.get(f.ref)!, scriptId: opts.scriptId, content: f.content, certainty: f.certainty, sourceTurnId: null }));
  const opening: StageBlock[] = draft.opening.map(b => b.kind === "dialogue"
    ? { kind: "dialogue", characterId: charId.get(b.characterRef) || "", text: b.text }
    : { kind: b.kind, text: b.text });
  return { meta, characters, locations, chapters, scenes, lore, threads, facts, opening, refs };
}
