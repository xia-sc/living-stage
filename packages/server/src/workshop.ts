// M4 剧本工坊服务端编排：抽卡（2 次调用：公开区 → 隐藏区）、单区 / 整卡重抽合并、校验、发布事务映射。
import type { LLMAdapter } from "./llm.ts";
import { parseDirectorJson } from "./llm.ts";
import type { Repo } from "./repo.ts";
import type { CreateScriptInput } from "./repo.ts";
import type { ScriptMeta, UserPersona } from "../../engine/src/types.ts";
import { getPersona } from "./persona.ts";
import {
  normalizePublicDraft, normalizeHiddenDraft, enforceWorkshopPlayable, validateWorkshopDraft, cloneWorkshopDraft,
  sanitizeWorkshopHiddenRefs, workshopPublicRefErrors,
  type WorkshopSeed, type WorkshopDraft, type WorkshopPublicDraft, type WorkshopHiddenDraft, type WorkshopSection, type WorkshopCastDraft,
} from "../../engine/src/workshop.ts";

export class WorkshopError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.name = "WorkshopError"; this.status = status; }
}
export interface WorkshopDrawResult { draft: WorkshopDraft; warnings: string[] }
export interface WorkshopPublishResult { scriptId: string; branchId: string; firstChapterId: string; firstSceneId: string; warnings: string[] }

const shortId = (p: string) => p + "-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6);
function newDraftId(): string { return "wd-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6); }

function requireAdapters(llm: LLMAdapter): void {
  if (!llm.performWorkshopPremise || !llm.performWorkshopTruth) throw new WorkshopError(501, "当前模型适配器不支持剧本工坊");
}

/** {{USER}} 占位符：替换为用户档案（persona）中的名字；用于工坊种子念头 / 重抽方向。 */
const USER_PLACEHOLDER_RE = /\{\{\s*USER\s*\}\}/gi;
function resolveUserPlaceholder(text: string | undefined, personaName: string): { text: string; used: boolean } {
  const src = text || "";
  const used = /\{\{\s*USER\s*\}\}/i.test(src);
  if (!used) return { text: src, used: false };
  if (!personaName) throw new WorkshopError(400, "提示词包含 {{USER}}，请先在用户档案（persona）中填写名字");
  if (personaName.length > 20) throw new WorkshopError(400, "用户档案中的名字过长（最多 20 字符），无法作为角色名使用");
  return { text: src.replace(USER_PLACEHOLDER_RE, personaName), used: true };
}
function castNameMatches(c: { name: string }, name: string): boolean { return c.name.trim().toLowerCase() === name.trim().toLowerCase(); }
function nextCastRef(pub: WorkshopPublicDraft): string {
  const used = new Set(pub.cast.map(c => c.ref));
  for (let i = 1; i < 1000; i++) { const r = "c" + i; if (!used.has(r)) return r; }
  return "c" + Date.now().toString(36);
}
/** 确保用户档案名字对应的可扮演角色存在：已存在则置 playable 并加入第一场；缺失时用模型生成的用户角色（preferred）或按 persona 字段兜底创建。 */
function ensureUserCharacter(pub: WorkshopPublicDraft, userName: string, persona: UserPersona, preferred?: WorkshopCastDraft): WorkshopPublicDraft {
  const out = JSON.parse(JSON.stringify(pub)) as WorkshopPublicDraft;
  const name = userName.trim();
  const existing = out.cast.find(c => castNameMatches(c, name));
  if (existing) {
    existing.playable = true;
    const valid = new Set(out.cast.map(c => c.ref));
    out.openingScene.onstageRefs = Array.from(new Set(out.openingScene.onstageRefs.filter(r => valid.has(r))));
    if (!out.openingScene.onstageRefs.includes(existing.ref)) out.openingScene.onstageRefs.push(existing.ref);
    for (const c of out.cast) c.onstage = out.openingScene.onstageRefs.includes(c.ref);
    return out;
  }
  let char: WorkshopCastDraft;
  if (preferred && castNameMatches(preferred, name)) {
    const preferredRef = preferred.ref && !out.cast.some(c => c.ref === preferred.ref) ? preferred.ref : nextCastRef(out);
    char = { ...preferred, ref: preferredRef, name, playable: true, onstage: true };
  } else {
    const bioParts = [persona.catchphrase, persona.playPreferences].filter(x => typeof x === "string" && x.trim()).join("；").slice(0, 200);
    char = {
      ref: nextCastRef(out), name, role: "旅人", publicBio: bioParts || "由用户档案创建的旅人角色。",
      personality: persona.pronouns || "", speechStyle: persona.address || "", tier: "lead", playable: true,
      initialLocationRef: out.locations[0]?.ref || "", mood: "平静", goals: [], inventory: [], onstage: true,
    };
  }
  if (out.cast.length >= 5) {
    let idx = -1;
    for (let i = out.cast.length - 1; i >= 0; i--) if (!out.cast[i]!.playable) { idx = i; break; }
    if (idx < 0) idx = out.cast.length - 1;
    const oldRef = out.cast[idx]!.ref;
    char.ref = oldRef;
    out.cast[idx] = char;
  } else out.cast.push(char);
  const valid = new Set(out.cast.map(c => c.ref));
  out.openingScene.onstageRefs = Array.from(new Set(out.openingScene.onstageRefs.filter(r => valid.has(r))));
  if (!out.openingScene.onstageRefs.includes(char.ref)) out.openingScene.onstageRefs.push(char.ref);
  for (const c of out.cast) c.onstage = out.openingScene.onstageRefs.includes(c.ref);
  return out;
}
/** 用户指定角色不得知道隐藏事实 / 秘密，保证其保持可扮演（enforceWorkshopPlayable 的 eligible 判定）。 */
function stripHiddenKnower(hidden: WorkshopHiddenDraft, ref: string): void {
  if (!ref) return;
  for (const f of hidden.facts) f.knownByRefs = (f.knownByRefs || []).filter(r => r !== ref);
  for (const s of hidden.secrets) s.knownByRefs = (s.knownByRefs || []).filter(r => r !== ref);
}

async function generatePublic(llm: LLMAdapter, seed: WorkshopSeed, section: "all" | "public" | "cast" | "scene" | undefined, currentPublic?: WorkshopPublicDraft, onPhase?: (p: string) => void, model?: string, direction?: string, userName?: string): Promise<WorkshopPublicDraft> {
  let lastErr = ""; let kind: "call" | "parse" = "parse";
  for (let i = 0; i < 2; i++) {
    onPhase?.(section === "cast" || section === "scene" ? section : "premise");
    try {
      const res = await llm.performWorkshopPremise!({ seed, section, currentPublic, ...(model ? { model } : {}), ...(direction ? { direction } : {}), ...(userName ? { userName } : {}) });
      const data = typeof res.data === "string" ? parseDirectorJson(res.data) : res.data;
      const pub = normalizePublicDraft(data);
      if (pub) {
        const refErrors = workshopPublicRefErrors(pub);
        if (!refErrors.length) return pub;
        lastErr = refErrors[0] || "公开引子引用不合法"; kind = "parse";
      } else lastErr = "公开引子结构不合法";
      kind = "parse";
    } catch (e) { lastErr = String((e as Error)?.message || e); kind = "call"; }
  }
  throw new WorkshopError(kind === "call" ? 502 : 422, "公开引子生成失败：" + lastErr);
}

async function generateHidden(llm: LLMAdapter, seed: WorkshopSeed, publicDraft: WorkshopPublicDraft, currentHidden?: WorkshopHiddenDraft, onPhase?: (p: string) => void, model?: string, direction?: string, userName?: string): Promise<WorkshopHiddenDraft> {
  let lastErr = ""; let kind: "call" | "parse" = "parse";
  for (let i = 0; i < 2; i++) {
    onPhase?.("truth");
    try {
      const res = await llm.performWorkshopTruth!({ seed, publicDraft, section: "hidden", currentHidden, ...(model ? { model } : {}), ...(direction ? { direction } : {}), ...(userName ? { userName } : {}) });
      const data = typeof res.data === "string" ? parseDirectorJson(res.data) : res.data;
      const rawHidden = normalizeHiddenDraft(data);
      if (rawHidden) return sanitizeWorkshopHiddenRefs(rawHidden, publicDraft.cast);
      lastErr = "隐藏真相结构不合法"; kind = "parse";
    } catch (e) { lastErr = String((e as Error)?.message || e); kind = "call"; }
  }
  throw new WorkshopError(kind === "call" ? 502 : 422, "隐藏真相生成失败：" + lastErr);
}

/** 抽卡：公开区 1 次 + 隐藏区 1 次；失败只重试对应阶段；隔离 / 校验失败重试隐藏区 1 次。 */
export async function drawWorkshopDraft(repo: Repo, llm: LLMAdapter, seed: WorkshopSeed, onPhase?: (phase: string) => void, model?: string): Promise<WorkshopDrawResult> {
  requireAdapters(llm);
  const persona = getPersona(repo);
  const personaName = (persona.name || "").trim();
  const resolved = resolveUserPlaceholder(seed.idea, personaName);
  const effectiveSeed: WorkshopSeed = resolved.used ? { ...seed, idea: resolved.text } : seed;
  const userName = resolved.used ? personaName : "";
  onPhase?.("understand");
  let pub = await generatePublic(llm, effectiveSeed, undefined, undefined, onPhase, model, undefined, userName || undefined);
  if (userName) pub = ensureUserCharacter(pub, userName, persona);
  const userRef = userName ? (pub.cast.find(c => castNameMatches(c, userName))?.ref || "") : "";
  const truthUserName = userName && userRef ? userName : undefined;
  let lastErrors: string[] = []; let lastErrMsg = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    let hidden: WorkshopHiddenDraft;
    try { hidden = await generateHidden(llm, effectiveSeed, pub, undefined, onPhase, model, undefined, truthUserName); }
    catch (e) { if (attempt === 1) throw e; lastErrMsg = String((e as Error)?.message || e); continue; }
    if (userRef) stripHiddenKnower(hidden, userRef);
    let draft: WorkshopDraft = enforceWorkshopPlayable({ version: 1, draftId: newDraftId(), seed: effectiveSeed, public: pub, hidden });
    onPhase?.("validate");
    const v = validateWorkshopDraft(draft, {});
    if (v.ok) { onPhase?.("done"); return { draft, warnings: v.warnings }; }
    lastErrors = v.errors;
  }
  throw new WorkshopError(422, "剧本工坊草案校验未通过：" + (lastErrors.slice(0, 2).join("；") || lastErrMsg || "未知原因"));
}

function lockSet(locks: unknown): Set<string> {
  const out = new Set<string>();
  if (!Array.isArray(locks)) return out;
  for (const x of locks.slice(0, 300)) { if (typeof x === "string" && x.length <= 80) out.add(x); }
  return out;
}
function hasLockUnder(locks: Set<string>, prefix: string): boolean {
  for (const l of locks) if (l === prefix || l.startsWith(prefix + ".")) return true;
  return false;
}
function dedupeHiddenRefs(hidden: WorkshopHiddenDraft): void {
  const used = new Set<string>();
  const fix = (kind: string, ref: string) => {
    if (!used.has(ref)) { used.add(ref); return ref; }
    let n = 1; let cand = kind + "-" + n; while (used.has(cand)) { n++; cand = kind + "-" + n; }
    used.add(cand); return cand;
  };
  hidden.facts = hidden.facts.map((f, i) => ({ ...f, ref: fix("f" + (i + 1), f.ref) }));
  hidden.threads = hidden.threads.map((t, i) => ({ ...t, ref: fix("t" + (i + 1), t.ref) }));
  hidden.secrets = hidden.secrets.map((s, i) => ({ ...s, ref: fix("s" + (i + 1), s.ref) }));
}

function mergePublic(old: WorkshopPublicDraft, gen: WorkshopPublicDraft, section: WorkshopSection, locks: Set<string>): WorkshopPublicDraft {
  const out = JSON.parse(JSON.stringify(old)) as WorkshopPublicDraft;
  if (section === "public" || section === "all") {
    const keys = ["title", "premise", "intro", "tags", "style", "narratorTone", "rules"] as const;
    for (const k of keys) { if (!locks.has("public." + k)) (out as unknown as Record<string, unknown>)[k] = gen[k]; }
  }
  let castRefMap: Map<string, string> | null = null;
  if (section === "cast" || section === "all") {
    if (gen.cast.length !== old.cast.length) throw new WorkshopError(422, "重抽人物数量与当前草案不一致，请重试");
    castRefMap = new Map(gen.cast.map((gc, i) => [gc.ref, old.cast[i]?.ref || gc.ref]));
    out.cast = old.cast.map((oc, i) => {
      const gc = gen.cast[i]!; const merged = { ...oc };
      const keys = ["name", "role", "publicBio", "personality", "speechStyle", "tier", "initialLocationRef", "mood", "goals", "inventory"] as const;
      for (const k of keys) { if (!locks.has("public.cast." + i + "." + k)) (merged as unknown as Record<string, unknown>)[k] = gc[k]; }
      return merged;
    });
  }
  if (section === "scene" || section === "all") {
    const keys = ["title", "locationRef", "time", "mood", "goal", "entryCondition", "exitCondition", "onstageRefs", "ensemble"] as const;
    for (const k of keys) {
      if (locks.has("public.openingScene." + k)) continue;
      if (k === "onstageRefs" && castRefMap) {
        out.openingScene.onstageRefs = gen.openingScene.onstageRefs.map(r => castRefMap!.get(r) || r);
      } else (out.openingScene as unknown as Record<string, unknown>)[k] = gen.openingScene[k];
    }
  }
  if (section === "all") {
    if (!hasLockUnder(locks, "public.locations")) out.locations = gen.locations;
    else out.locations = old.locations.map((ol, i) => { const gl = gen.locations[i]; if (!gl) return ol; const m = { ...ol }; for (const k of ["name", "description"] as const) if (!locks.has("public.locations." + i + "." + k)) (m as unknown as Record<string, unknown>)[k] = gl[k]; return m; });
    if (!hasLockUnder(locks, "public.starterLore")) out.starterLore = gen.starterLore;
    else out.starterLore = old.starterLore.map((ol, i) => { const gl = gen.starterLore[i]; if (!gl) return ol; return locks.has("public.starterLore." + i) ? ol : gl; });
    if (!hasLockUnder(locks, "public.starterFacts")) out.starterFacts = gen.starterFacts;
    else out.starterFacts = old.starterFacts.map((ol, i) => { const gl = gen.starterFacts[i]; if (!gl) return ol; return locks.has("public.starterFacts." + i) ? ol : gl; });
  }
  // 同步 onstage 标记
  for (const c of out.cast) c.onstage = out.openingScene.onstageRefs.includes(c.ref);
  return out;
}

function mergeHiddenArray<T extends { ref?: string }>(oldArr: T[], genArr: T[], prefix: string, locks: Set<string>, kind: string): T[] {
  if (!oldArr.length) return genArr;
  const keys = new Set<string>();
  for (const l of locks) if (l.startsWith(prefix)) keys.add(l);
  if (!keys.size) return genArr;
  // 有锁：按索引保留被锁的旧条目（整条），其余用新生成同索引条目；保证数组长度 / ref 唯一
  const out: T[] = [];
  const max = Math.max(oldArr.length, genArr.length);
  const used = new Set<string>();
  for (let i = 0; i < max; i++) {
    const locked = hasLockUnder(locks, prefix + "." + i);
    const item = locked ? oldArr[i] : (genArr[i] ?? oldArr[i]);
    if (!item) continue;
    let ref = item.ref || kind + (i + 1);
    if (used.has(ref)) { let n = 1; let cand = kind + (out.length + 1) || (kind + n); while (used.has(cand)) { n++; cand = kind + n; } ref = cand; }
    used.add(ref);
    out.push({ ...item, ref } as T);
  }
  return out;
}

function mergeHidden(old: WorkshopHiddenDraft, gen: WorkshopHiddenDraft, locks: Set<string>): WorkshopHiddenDraft {
  if (!locks.size) return { facts: gen.facts, threads: gen.threads, secrets: gen.secrets, revealPlan: gen.revealPlan };
  const facts = mergeHiddenArray(old.facts, gen.facts, "hidden.facts", locks, "f");
  const threads = mergeHiddenArray(old.threads, gen.threads, "hidden.threads", locks, "t");
  const secrets = mergeHiddenArray(old.secrets, gen.secrets, "hidden.secrets", locks, "s");
  let revealPlan = old.revealPlan;
  if (!hasLockUnder(locks, "hidden.revealPlan")) revealPlan = gen.revealPlan;
  else revealPlan = gen.revealPlan.map((g, i) => (hasLockUnder(locks, "hidden.revealPlan." + i) && old.revealPlan[i] ? old.revealPlan[i]! : g));
  if (!old.revealPlan.length) revealPlan = gen.revealPlan;
  const out: WorkshopHiddenDraft = { facts, threads, secrets, revealPlan };
  dedupeHiddenRefs(out);
  return out;
}

export interface RedrawInput { draft: unknown; section: WorkshopSection; locks?: unknown; model?: string; direction?: string }
/** 单区 / 整卡重抽：保留已编辑（locks）内容；校验失败重试 1 次；返回新草案与校验 warnings。 */
export async function redrawWorkshopDraft(repo: Repo, llm: LLMAdapter, input: RedrawInput, onPhase?: (phase: string) => void): Promise<WorkshopDrawResult> {
  requireAdapters(llm);
  const section = input.section;
  if (!["public", "cast", "scene", "hidden", "all"].includes(section)) throw new WorkshopError(400, "未知重抽分区");
  const locks = lockSet(input.locks);
  const base = validateWorkshopDraft(input.draft, {});
  if (!base.ok) throw new WorkshopError(400, "当前草案校验未通过，请先修正：" + base.errors.slice(0, 2).join("；"));
  const oldDraft = input.draft as WorkshopDraft;
  const persona = getPersona(repo);
  const personaName = (persona.name || "").trim();
  const resolvedDir = resolveUserPlaceholder(input.direction, personaName);
  const effectiveDirection = resolvedDir.used ? resolvedDir.text : input.direction;
  const userName = resolvedDir.used ? personaName : "";
  let lastErrors: string[] = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    let pub = oldDraft.public; let hidden = oldDraft.hidden;
    if (section === "public" || section === "cast" || section === "scene" || section === "all") {
      const genPub = await generatePublic(llm, oldDraft.seed, section === "all" ? "all" : section, oldDraft.public, onPhase, input.model, effectiveDirection, userName || undefined);
      let genForMerge = genPub; let preferredUser: WorkshopCastDraft | undefined;
      if (userName && (section === "cast" || section === "all")) {
        const oldNames = new Set(oldDraft.public.cast.map(c => c.name.trim().toLowerCase()));
        const genUserIdx = genPub.cast.findIndex(c => castNameMatches(c, userName) && !oldNames.has(c.name.trim().toLowerCase()));
        if (genUserIdx >= 0 && genPub.cast.length === oldDraft.public.cast.length + 1) {
          preferredUser = genPub.cast[genUserIdx];
          genForMerge = { ...genPub, cast: genPub.cast.filter((_, i) => i !== genUserIdx) };
        }
      }
      pub = mergePublic(oldDraft.public, genForMerge, section, locks);
      if (userName) pub = ensureUserCharacter(pub, userName, persona, preferredUser);
    }
    const existingUserRef = userName ? (pub.cast.find(c => castNameMatches(c, userName))?.ref || "") : "";
    if (section === "hidden" || section === "all") {
      const genHidden = await generateHidden(llm, oldDraft.seed, pub, oldDraft.hidden, onPhase, input.model, effectiveDirection, existingUserRef ? userName : undefined);
      hidden = mergeHidden(oldDraft.hidden, genHidden, locks);
    }
    if (existingUserRef) stripHiddenKnower(hidden, existingUserRef);
    let next: WorkshopDraft = { version: 1, draftId: oldDraft.draftId, seed: oldDraft.seed, public: pub, hidden };
    next = enforceWorkshopPlayable(next);
    onPhase?.("validate");
    const v = validateWorkshopDraft(next, {});
    if (v.ok) { onPhase?.("done"); return { draft: next, warnings: v.warnings }; }
    lastErrors = v.errors;
  }
  throw new WorkshopError(422, "重抽结果校验未通过：" + lastErrors.slice(0, 2).join("；"));
}

/** 发布草稿为新剧本：校验 → draftId 幂等查重（返回已有）→ 事务 createScript 映射所有表（0 回合 0 事件）。 */
export function publishWorkshopDraft(repo: Repo, input: { draft: unknown; myCharacterRef?: string | null; mode?: "immersive" | "director"; model?: string }): { status: number; result: WorkshopPublishResult } {
  const myRefRaw = input.myCharacterRef;
  if (myRefRaw !== undefined && myRefRaw !== null && typeof myRefRaw !== "string") throw new WorkshopError(400, "myCharacterRef 需为字符串或 null");
  const myRef = typeof myRefRaw === "string" ? myRefRaw.trim() : "";
  if (input.mode !== undefined && input.mode !== "immersive" && input.mode !== "director") throw new WorkshopError(400, "mode 只能是 immersive 或 director");
  const mode: "immersive" | "director" = input.mode ?? (myRef ? "immersive" : "director");
  if (mode === "immersive" && !myRef) throw new WorkshopError(400, "沉浸剧本必须设置我的角色");
  const v = validateWorkshopDraft(input.draft, { myCharacterRef: myRef, mode, forPublish: true });
  if (!v.ok) throw new WorkshopError(422, "草案校验未通过：" + v.errors.slice(0, 6).join("；"));
  const draft = input.draft as WorkshopDraft;
  const existing = repo.listScripts().find(s => s.source === "workshop" && s.workshop && s.workshop.draftId === draft.draftId);
  if (existing) {
    const branch = repo.getMainBranch(existing.id);
    const ch = repo.listChapters(existing.id)[0];
    const sc = repo.listScenes(existing.id)[0];
    return { status: 200, result: { scriptId: existing.id, branchId: branch.id, firstChapterId: ch ? ch.id : "", firstSceneId: sc ? sc.id : "", warnings: v.warnings } };
  }
  const scriptId = shortId("script");
  // 各集合 ref 独立命名空间（公开事实与隐藏事实可能都用 f1/f2，不能共用一个 Map 互相覆盖）。
  const castIds = new Map<string, string>();
  const locIds = new Map<string, string>();
  const starterFactIdsByRef = new Map<string, string>();
  const hiddenFactIdsByRef = new Map<string, string>();
  const threadIdsByRef = new Map<string, string>();
  const loreIdsByRef = new Map<string, string>();
  for (const c of draft.public.cast) castIds.set(c.ref, shortId("ws-c"));
  for (const l of draft.public.locations) locIds.set(l.ref, shortId("ws-l"));
  for (const f of draft.public.starterFacts) starterFactIdsByRef.set(f.ref, shortId("ws-f"));
  for (const f of draft.hidden.facts) hiddenFactIdsByRef.set(f.ref, shortId("ws-f"));
  for (const t of draft.hidden.threads) threadIdsByRef.set(t.ref, shortId("ws-t"));
  for (const lo of draft.public.starterLore) loreIdsByRef.set(lo.ref, shortId("ws-lore"));
  const castId = (ref: string) => castIds.get(ref) || "";
  const locId = (ref: string) => locIds.get(ref) || "";
  const chapterId = shortId("ws-ch"); const sceneId = shortId("ws-sc");
  const starterFactIds = draft.public.starterFacts.map(f => starterFactIdsByRef.get(f.ref) || "");
  const hiddenFacts = draft.hidden.facts.map(f => ({ id: hiddenFactIdsByRef.get(f.ref) || "", content: f.content, certainty: Math.max(0, Math.min(1, f.certainty)), knownByRefs: f.knownByRefs || [] }));
  const secretsBySubject = new Map<string, string[]>();
  for (const s of draft.hidden.secrets) { const arr = secretsBySubject.get(s.subjectRef) || []; arr.push(s.text); secretsBySubject.set(s.subjectRef, arr); }
  const cast = draft.public.cast;
  const characters: CreateScriptInput["characters"] = cast.map(c => {
    const owns = hiddenFacts.filter(f => f.knownByRefs.includes(c.ref)).map(f => f.id);
    const profile: Record<string, unknown> = {
      role: c.role || "", description: c.publicBio || "", personality: c.personality || "", speechStyle: c.speechStyle || "",
    };
    const notes = secretsBySubject.get(c.ref);
    if (notes && notes.length) profile.privateNotes = notes.join("\n");
    return {
      id: castId(c.ref), name: c.name, profile,
      tier: c.tier, scope: c.tier === "arc" ? "chapter" : c.tier === "bit" ? "scene" : "script", scopeRef: c.tier === "arc" ? chapterId : c.tier === "bit" ? sceneId : null,
      lifecycle: "active",
      state: { locationId: locId(c.initialLocationRef) || locId(draft.public.locations[0]?.ref || ""), mood: c.mood || "", goals: c.goals || [], inventory: c.inventory || [], knows: [...starterFactIds, ...owns] },
    };
  });
  const locations = draft.public.locations.map(l => ({ id: locId(l.ref), name: l.name, description: l.description || "", exits: [] as string[], conditions: [] as string[] }));
  const title = draft.public.title.trim();
  const chapterTitle = ("第一章 · " + title).slice(0, 80);
  const now = new Date().toISOString();
  const meta: ScriptMeta = {
    id: scriptId, title, premise: draft.public.premise, intro: draft.public.intro || "", mode,
    ...(myRef ? { playerCharacterId: castId(myRef) } : {}),
    style: draft.public.style || "", narratorTone: draft.public.narratorTone || "", rules: draft.public.rules || [],
    source: "workshop", tags: draft.public.tags || [],
    workshop: { draftVersion: 1, draftId: draft.draftId, seed: draft.seed, ...(input.model ? { model: input.model } : {}), generatedAt: now, edited: false },
  };
  const chapters = [{ id: chapterId, scriptId, title: chapterTitle, goal: draft.public.openingScene.goal || "", synopsis: draft.public.premise || "", state: "open" as const, summary: "" }];
  const scenes = [{
    id: sceneId, scriptId, chapterId, title: draft.public.openingScene.title, locationId: locId(draft.public.openingScene.locationRef),
    time: draft.public.openingScene.time || "", mood: draft.public.openingScene.mood || "", goal: draft.public.openingScene.goal || "",
    entryCondition: draft.public.openingScene.entryCondition || "", exitCondition: draft.public.openingScene.exitCondition || "",
    cast: draft.public.openingScene.onstageRefs.map(castId), ensemble: draft.public.openingScene.ensemble || [], state: "open" as const, summary: "", order: 0,
  }];
  const lore = draft.public.starterLore.map(lo => ({ id: loreIdsByRef.get(lo.ref) || "", scriptId, title: lo.title, content: lo.content || "", keys: lo.keys || [], constant: !!lo.constant }));
  const threads = draft.hidden.threads.map(t => ({ id: threadIdsByRef.get(t.ref) || "", scriptId, title: t.title, status: t.status || "open", note: t.note || "", relatedCharacters: (t.relatedRefs || []).map(castId).filter(Boolean) }));
  const facts = [
    ...draft.public.starterFacts.map(f => ({ id: starterFactIdsByRef.get(f.ref) || "", scriptId, content: f.content, certainty: Math.max(0, Math.min(1, f.certainty)), sourceTurnId: null })),
    ...hiddenFacts.map(f => ({ id: f.id, scriptId, content: f.content, certainty: f.certainty, sourceTurnId: null })),
  ];
  const { scriptId: createdId, branchId } = repo.createScript({ meta, characters, locations, chapters, scenes, lore, threads, facts });
  return { status: 201, result: { scriptId: createdId, branchId, firstChapterId: chapterId, firstSceneId: sceneId, warnings: v.warnings } };
}
