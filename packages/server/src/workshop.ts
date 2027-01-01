// M4 剧本工坊服务端编排（draft v2）：抽卡（轻量 2 次 / 两章完整弧光 3 次）、单区 / 整卡重抽合并、校验、发布事务映射。
import type { LLMAdapter } from "./llm.ts";
import { parseDirectorJson } from "./llm.ts";
import type { Repo } from "./repo.ts";
import type { CreateScriptInput } from "./repo.ts";
import type { ScriptMeta, UserPersona } from "../../engine/src/types.ts";
import { getPersona } from "./persona.ts";
import { USER_NAME_MAX, hasUserPlaceholder, replaceUserPlaceholder } from "../../engine/src/user-placeholder.ts";
import {
  normalizePublicDraft, normalizeHiddenDraft, normalizeChaptersDraft, enforceWorkshopPlayable, validateWorkshopDraft, cloneWorkshopDraft,
  sanitizeWorkshopHiddenRefs, workshopPublicRefErrors, firstSceneOf,
  type WorkshopSeed, type WorkshopDraft, type WorkshopPublicDraft, type WorkshopHiddenDraft, type WorkshopSection,
  type WorkshopCastDraft, type WorkshopChapterDraft, type WorkshopSceneDraft,
} from "../../engine/src/workshop.ts";

export class WorkshopError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.name = "WorkshopError"; this.status = status; }
}
export interface WorkshopDrawResult { draft: WorkshopDraft; warnings: string[] }
export interface WorkshopPublishResult { scriptId: string; branchId: string; firstChapterId: string; firstSceneId: string; chapterCount: number; sceneCount: number; warnings: string[] }

const shortId = (p: string) => p + "-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6);
function newDraftId(): string { return "wd-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6); }

function requireAdapters(llm: LLMAdapter): void {
  if (!llm.performWorkshopPremise || !llm.performWorkshopTruth) throw new WorkshopError(501, "当前模型适配器不支持剧本工坊");
}
function requireScenes(llm: LLMAdapter): void {
  if (!llm.performWorkshopScenes) throw new WorkshopError(501, "当前模型适配器不支持两章完整弧光，请切回一章一场轻量模式或改用 OpenAI 兼容网关");
}

/** {{USER}} 占位符：替换为用户档案（persona）中的名字；用于工坊种子念头 / 重抽方向。 */
function resolveUserPlaceholder(text: string | undefined, personaName: string): { text: string; used: boolean } {
  const src = text || "";
  const used = hasUserPlaceholder(src);
  if (!used) return { text: src, used: false };
  if (!personaName) throw new WorkshopError(400, "提示词包含 {{USER}}，请先在用户档案（persona）中填写名字");
  if (personaName.length > USER_NAME_MAX) throw new WorkshopError(400, "用户档案中的名字过长（最多 " + USER_NAME_MAX + " 字符），无法作为角色名使用");
  return { text: replaceUserPlaceholder(src, personaName).text, used: true };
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
  const first = firstSceneOf(out);
  const fixOnstage = (ref: string) => {
    const valid = new Set(out.cast.map(c => c.ref));
    for (const ch of out.chapters) for (const sc of ch.scenes) sc.onstageRefs = Array.from(new Set(sc.onstageRefs.filter(r => valid.has(r))));
    const fs = firstSceneOf(out);
    if (fs) { if (!fs.onstageRefs.includes(ref)) fs.onstageRefs.push(ref); for (const c of out.cast) c.onstage = fs.onstageRefs.includes(c.ref); }
  };
  const existing = out.cast.find(c => castNameMatches(c, name));
  if (existing) { existing.playable = true; fixOnstage(existing.ref); return out; }
  let char: WorkshopCastDraft;
  if (preferred && castNameMatches(preferred, name)) {
    const preferredRef = preferred.ref && !out.cast.some(c => c.ref === preferred.ref) ? preferred.ref : nextCastRef(out);
    char = { ...preferred, ref: preferredRef, name, playable: true, onstage: true };
  } else {
    const bioParts = [persona.catchphrase, persona.background, persona.playPreferences].filter(x => typeof x === "string" && x.trim()).join("；").slice(0, 200);
    char = {
      ref: nextCastRef(out), name, role: "旅人", publicBio: bioParts || "由用户档案创建的旅人角色。",
      personality: [persona.personality, persona.pronouns].filter(x => typeof x === "string" && x.trim()).join("；"), speechStyle: [persona.address, persona.catchphrase].filter(x => typeof x === "string" && x.trim()).join("；"), tier: "lead", playable: true,
      initialLocationRef: out.locations[0]?.ref || "", mood: "平静", goals: [], inventory: [], onstage: true,
    };
  }
  if (out.cast.length >= 5) {
    let idx = -1;
    for (let i = out.cast.length - 1; i >= 0; i--) if (!out.cast[i]!.playable) { idx = i; break; }
    if (idx < 0) idx = out.cast.length - 1;
    char.ref = out.cast[idx]!.ref;
    out.cast[idx] = char;
  } else out.cast.push(char);
  fixOnstage(char.ref);
  if (first) void first;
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

async function generateScenes(llm: LLMAdapter, seed: WorkshopSeed, publicDraft: WorkshopPublicDraft, currentChapters?: WorkshopChapterDraft[], onPhase?: (p: string) => void, model?: string, direction?: string, userName?: string): Promise<WorkshopChapterDraft[]> {
  let lastErr = ""; let kind: "call" | "parse" = "parse";
  for (let i = 0; i < 2; i++) {
    onPhase?.("scenes");
    try {
      const res = await llm.performWorkshopScenes!({ seed, publicDraft, currentChapters, ...(model ? { model } : {}), ...(direction ? { direction } : {}), ...(userName ? { userName } : {}) });
      const data = typeof res.data === "string" ? parseDirectorJson(res.data) : res.data;
      const chapters = normalizeChaptersDraft(data);
      if (chapters) {
        const refErrors = workshopPublicRefErrors({ ...publicDraft, chapters });
        if (!refErrors.length) return chapters;
        lastErr = refErrors[0] || "章节场次引用不合法";
      } else lastErr = "章节场次结构不合法（需 2 章、每章 2–3 场）";
      kind = "parse";
    } catch (e) { lastErr = String((e as Error)?.message || e); kind = "call"; }
  }
  throw new WorkshopError(kind === "call" ? 502 : 422, "章节与场次生成失败：" + lastErr);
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

/** 抽卡：轻量 2 次（公开 → 隐藏）；两章完整弧光 3 次（公开 → 章节场次 → 隐藏）；失败只重试对应阶段。 */
export async function drawWorkshopDraft(repo: Repo, llm: LLMAdapter, seed: WorkshopSeed, onPhase?: (phase: string) => void, model?: string): Promise<WorkshopDrawResult> {
  requireAdapters(llm);
  const isArc = seed.length === "two_chapter_arc";
  if (isArc) requireScenes(llm);
  const persona = getPersona(repo);
  const personaName = (persona.name || "").trim();
  const resolved = resolveUserPlaceholder(seed.idea, personaName);
  const effectiveSeed: WorkshopSeed = resolved.used ? { ...seed, idea: resolved.text } : seed;
  const userName = resolved.used ? personaName : "";
  onPhase?.("understand");
  let pub = await generatePublic(llm, effectiveSeed, undefined, undefined, onPhase, model, undefined, userName || undefined);
  if (userName) pub = ensureUserCharacter(pub, userName, persona);
  if (isArc) {
    const chapters = await generateScenes(llm, effectiveSeed, pub, undefined, onPhase, model, undefined, userName || undefined);
    pub = { ...pub, chapters };
    if (userName) pub = ensureUserCharacter(pub, userName, persona);
  }
  let userRef = userName ? (pub.cast.find(c => castNameMatches(c, userName))?.ref || "") : "";
  let truthUserName = userName && userRef ? userName : undefined;
  let lastErrors: string[] = []; let lastErrMsg = ""; let sceneRetried = false;
  for (let attempt = 0; attempt < 2; attempt++) {
    let hidden: WorkshopHiddenDraft;
    try { hidden = await generateHidden(llm, effectiveSeed, pub, undefined, onPhase, model, undefined, truthUserName); }
    catch (e) { if (attempt === 1) throw e; lastErrMsg = String((e as Error)?.message || e); continue; }
    if (userRef) stripHiddenKnower(hidden, userRef);
    let draft: WorkshopDraft = enforceWorkshopPlayable({ version: 2, draftId: newDraftId(), seed: effectiveSeed, public: pub, hidden });
    onPhase?.("validate");
    const v = validateWorkshopDraft(draft, {});
    if (v.ok) { onPhase?.("done"); return { draft, warnings: v.warnings }; }
    lastErrors = v.errors;
    if (attempt === 0 && isArc && !sceneRetried && (v.checks.arc === false || v.errors.some(e => e.startsWith("章") || e.includes("每章需要") || e.includes("终章最后一场") || e.includes("场次")))) {
      sceneRetried = true;
      try {
        const chapters = await generateScenes(llm, effectiveSeed, pub, pub.chapters, onPhase, model, undefined, userName || undefined);
        pub = { ...pub, chapters };
        if (userName) pub = ensureUserCharacter(pub, userName, persona);
        userRef = userName ? (pub.cast.find(c => castNameMatches(c, userName))?.ref || "") : "";
        truthUserName = userName && userRef ? userName : undefined;
      } catch (e) { lastErrMsg = String((e as Error)?.message || e); }
    }
  }
  throw new WorkshopError(422, "剧本工坊草案校验未通过：" + (lastErrors.slice(0, 2).join("；") || lastErrMsg || "未知原因"));
}

function lockSet(locks: unknown): Set<string> {
  const out = new Set<string>();
  if (!Array.isArray(locks)) return out;
  for (const x of locks.slice(0, 400)) { if (typeof x === "string" && x.length <= 100) out.add(x); }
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

function mergeBaseFields(out: WorkshopPublicDraft, gen: WorkshopPublicDraft, locks: Set<string>): void {
  const keys = ["title", "premise", "intro", "tags", "style", "narratorTone", "rules"] as const;
  for (const k of keys) { if (!locks.has("public." + k)) (out as unknown as Record<string, unknown>)[k] = gen[k]; }
}
function mergeCast(out: WorkshopPublicDraft, gen: WorkshopPublicDraft, locks: Set<string>): void {
  if (gen.cast.length !== out.cast.length) throw new WorkshopError(422, "重抽人物数量与当前草案不一致，请重试");
  out.cast = out.cast.map((oc, i) => {
    const gc = gen.cast[i]!; const merged = { ...oc };
    const keys = ["name", "role", "publicBio", "personality", "speechStyle", "tier", "initialLocationRef", "mood", "goals", "inventory"] as const;
    for (const k of keys) { if (!locks.has("public.cast." + i + "." + k)) (merged as unknown as Record<string, unknown>)[k] = gc[k]; }
    return merged;
  });
}
function mergeWorld(out: WorkshopPublicDraft, old: WorkshopPublicDraft, gen: WorkshopPublicDraft, locks: Set<string>): void {
  if (!hasLockUnder(locks, "public.locations")) out.locations = gen.locations;
  else out.locations = old.locations.map((ol, i) => { const gl = gen.locations[i]; if (!gl) return ol; const m = { ...ol }; for (const k of ["name", "description"] as const) if (!locks.has("public.locations." + i + "." + k)) (m as unknown as Record<string, unknown>)[k] = gl[k]; return m; });
  if (!hasLockUnder(locks, "public.starterLore")) out.starterLore = gen.starterLore;
  else out.starterLore = old.starterLore.map((ol, i) => { const gl = gen.starterLore[i]; if (!gl) return ol; return hasLockUnder(locks, "public.starterLore." + i) ? ol : gl; });
  if (!hasLockUnder(locks, "public.starterFacts")) out.starterFacts = gen.starterFacts;
  else out.starterFacts = old.starterFacts.map((ol, i) => { const gl = gen.starterFacts[i]; if (!gl) return ol; return hasLockUnder(locks, "public.starterFacts." + i) ? ol : gl; });
}
function mergeLightScene(oldPub: WorkshopPublicDraft, genPub: WorkshopPublicDraft, locks: Set<string>): WorkshopSceneDraft {
  const oldScene = firstSceneOf(oldPub)!; const genScene = firstSceneOf(genPub)!;
  const merged: WorkshopSceneDraft = { ...oldScene };
  const refMap = new Map(genPub.cast.map((gc, i) => [gc.ref, oldPub.cast[i]?.ref || gc.ref]));
  const keys = ["title", "locationRef", "time", "mood", "goal", "entryCondition", "exitCondition", "onstageRefs", "ensemble"] as const;
  for (const k of keys) {
    if (locks.has("public.chapters.0.scenes.0." + k)) continue;
    if (k === "onstageRefs") {
      const oldRefs = new Set(oldPub.cast.map(c => c.ref));
      merged.onstageRefs = Array.from(new Set(genScene.onstageRefs.map(r => refMap.get(r) || r).filter(r => oldRefs.has(r))));
    } else (merged as unknown as Record<string, unknown>)[k] = genScene[k];
  }
  return merged;
}
function mergeChapters(oldChapters: WorkshopChapterDraft[], genChapters: WorkshopChapterDraft[], locks: Set<string>): WorkshopChapterDraft[] {
  if (genChapters.length !== oldChapters.length) throw new WorkshopError(422, "重抽章节数量与当前草案不一致，请重试");
  const out = oldChapters.map((oc, ci) => {
    const gc = genChapters[ci]!;
    if (gc.scenes.length !== oc.scenes.length) throw new WorkshopError(422, "重抽场次数量与当前草案不一致，请重试");
    const chapter: WorkshopChapterDraft = { ...oc };
    for (const k of ["title", "goal", "synopsis", "arcStage"] as const) {
      if (!locks.has("public.chapters." + ci + "." + k)) (chapter as unknown as Record<string, unknown>)[k] = gc[k];
    }
    chapter.scenes = oc.scenes.map((os, si) => {
      if (locks.has("public.chapters." + ci + ".scenes." + si)) return os;
      const gs = gc.scenes[si]!; const merged: WorkshopSceneDraft = { ...os };
      for (const k of ["title", "locationRef", "time", "mood", "goal", "entryCondition", "exitCondition", "beat", "onstageRefs", "ensemble"] as const) {
        if (!locks.has("public.chapters." + ci + ".scenes." + si + "." + k)) (merged as unknown as Record<string, unknown>)[k] = gs[k];
      }
      return merged;
    });
    return chapter;
  });
  return out;
}
function syncCastOnstage(pub: WorkshopPublicDraft): void {
  const fs = firstSceneOf(pub); if (!fs) return;
  for (const c of pub.cast) c.onstage = fs.onstageRefs.includes(c.ref);
}

function mergeHiddenArray<T extends { ref?: string }>(oldArr: T[], genArr: T[], prefix: string, locks: Set<string>, kind: string): T[] {
  if (!oldArr.length) return genArr;
  const keys = new Set<string>();
  for (const l of locks) if (l.startsWith(prefix)) keys.add(l);
  if (!keys.size) return genArr;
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
  const ending = locks.has("hidden.ending") && old.ending ? old.ending : (gen.ending ?? (locks.has("hidden.ending") ? old.ending : undefined));
  if (!locks.size) return { facts: gen.facts, threads: gen.threads, secrets: gen.secrets, revealPlan: gen.revealPlan, ...(gen.ending ? { ending: gen.ending } : {}) };
  const facts = mergeHiddenArray(old.facts, gen.facts, "hidden.facts", locks, "f");
  const threads = mergeHiddenArray(old.threads, gen.threads, "hidden.threads", locks, "t");
  const secrets = mergeHiddenArray(old.secrets, gen.secrets, "hidden.secrets", locks, "s");
  let revealPlan = old.revealPlan;
  if (!hasLockUnder(locks, "hidden.revealPlan")) revealPlan = gen.revealPlan;
  else revealPlan = gen.revealPlan.map((g, i) => (hasLockUnder(locks, "hidden.revealPlan." + i) && old.revealPlan[i] ? old.revealPlan[i]! : g));
  if (!old.revealPlan.length) revealPlan = gen.revealPlan;
  const out: WorkshopHiddenDraft = { facts, threads, secrets, revealPlan, ...(ending ? { ending } : {}) };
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
  const isArc = oldDraft.seed.length === "two_chapter_arc";
  if (isArc && (section === "scene" || section === "all")) requireScenes(llm);
  const persona = getPersona(repo);
  const personaName = (persona.name || "").trim();
  const resolvedDir = resolveUserPlaceholder(input.direction, personaName);
  const effectiveDirection = resolvedDir.used ? resolvedDir.text : input.direction;
  const userName = resolvedDir.used ? personaName : "";
  let lastErrors: string[] = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    let pub = cloneWorkshopDraft(oldDraft).public; let hidden = oldDraft.hidden;
    let preferredUser: WorkshopCastDraft | undefined;
    if ((!isArc && (section === "public" || section === "cast" || section === "scene" || section === "all")) || (isArc && (section === "public" || section === "cast" || section === "all"))) {
      const genPub = await generatePublic(llm, oldDraft.seed, section === "all" ? "all" : section, oldDraft.public, onPhase, input.model, effectiveDirection, userName || undefined);
      let genForMerge = genPub;
      if (userName && (section === "cast" || section === "all")) {
        const oldNames = new Set(oldDraft.public.cast.map(c => c.name.trim().toLowerCase()));
        const genUserIdx = genPub.cast.findIndex(c => castNameMatches(c, userName) && !oldNames.has(c.name.trim().toLowerCase()));
        if (genUserIdx >= 0 && genPub.cast.length === oldDraft.public.cast.length + 1) {
          preferredUser = genPub.cast[genUserIdx];
          genForMerge = { ...genPub, cast: genPub.cast.filter((_, i) => i !== genUserIdx) };
        }
      }
      if (section === "public" || section === "all") mergeBaseFields(pub, genForMerge, locks);
      if (section === "cast" || section === "all") mergeCast(pub, genForMerge, locks);
      if (section === "all") mergeWorld(pub, oldDraft.public, genForMerge, locks);
      if (!isArc && (section === "scene" || section === "all")) {
        const mergedScene = mergeLightScene(oldDraft.public, genPub, locks);
        pub.chapters = cloneWorkshopDraft(oldDraft).public.chapters;
        pub.chapters[0]!.scenes[0] = mergedScene;
      }
    }
    if (isArc && (section === "scene" || section === "all")) {
      const hasChapterLocks = [...locks].some(l => l.startsWith("public.chapters"));
      const currentChapters = section === "scene" || hasChapterLocks ? cloneWorkshopDraft(oldDraft).public.chapters : undefined;
      const genChapters = await generateScenes(llm, oldDraft.seed, pub, currentChapters, onPhase, input.model, effectiveDirection, userName || undefined);
      pub.chapters = section === "all" && !hasChapterLocks ? genChapters : mergeChapters(oldDraft.public.chapters, genChapters, locks);
    }
    if (section === "public" || section === "cast" || section === "scene" || section === "all") {
      if (userName) pub = ensureUserCharacter(pub, userName, persona, preferredUser);
      syncCastOnstage(pub);
    }
    const existingUserRef = userName ? (pub.cast.find(c => castNameMatches(c, userName))?.ref || "") : "";
    if (section === "hidden" || section === "all") {
      const genHidden = await generateHidden(llm, oldDraft.seed, pub, oldDraft.hidden, onPhase, input.model, effectiveDirection, existingUserRef ? userName : undefined);
      hidden = mergeHidden(oldDraft.hidden, genHidden, locks);
    }
    if (existingUserRef) stripHiddenKnower(hidden, existingUserRef);
    let next: WorkshopDraft = { version: 2, draftId: oldDraft.draftId, seed: oldDraft.seed, public: pub, hidden };
    next = enforceWorkshopPlayable(next);
    onPhase?.("validate");
    const v = validateWorkshopDraft(next, {});
    if (v.ok) { onPhase?.("done"); return { draft: next, warnings: v.warnings }; }
    lastErrors = v.errors;
  }
  throw new WorkshopError(422, "重抽结果校验未通过：" + lastErrors.slice(0, 2).join("；"));
}

/** 发布草稿为新剧本：校验 → draftId 幂等查重（返回已有）→ 事务 createScript 映射所有表（0 回合 0 事件，支持两章 N 场）。 */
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
    const chs = repo.listChapters(existing.id); const scs = repo.listScenes(existing.id);
    return { status: 200, result: { scriptId: existing.id, branchId: branch.id, firstChapterId: chs[0] ? chs[0].id : "", firstSceneId: scs[0] ? scs[0].id : "", chapterCount: chs.length, sceneCount: scs.length, warnings: v.warnings } };
  }
  const scriptId = shortId("script");
  const castIds = new Map<string, string>();
  const locIds = new Map<string, string>();
  const starterFactIdsByRef = new Map<string, string>();
  const hiddenFactIdsByRef = new Map<string, string>();
  const threadIdsByRef = new Map<string, string>();
  const loreIdsByRef = new Map<string, string>();
  const chapterIdsByRef = new Map<string, string>();
  const sceneIdsByRef = new Map<string, string>();
  for (const c of draft.public.cast) castIds.set(c.ref, shortId("ws-c"));
  for (const l of draft.public.locations) locIds.set(l.ref, shortId("ws-l"));
  for (const f of draft.public.starterFacts) starterFactIdsByRef.set(f.ref, shortId("ws-f"));
  for (const f of draft.hidden.facts) hiddenFactIdsByRef.set(f.ref, shortId("ws-f"));
  for (const t of draft.hidden.threads) threadIdsByRef.set(t.ref, shortId("ws-t"));
  for (const lo of draft.public.starterLore) loreIdsByRef.set(lo.ref, shortId("ws-lore"));
  for (const ch of draft.public.chapters) { chapterIdsByRef.set(ch.ref, shortId("ws-ch")); for (const sc of ch.scenes) sceneIdsByRef.set(sc.ref, shortId("ws-sc")); }
  const castId = (ref: string) => castIds.get(ref) || "";
  const locId = (ref: string) => locIds.get(ref) || "";
  const starterFactIds = draft.public.starterFacts.map(f => starterFactIdsByRef.get(f.ref) || "");
  const hiddenFacts = draft.hidden.facts.map(f => ({ id: hiddenFactIdsByRef.get(f.ref) || "", content: f.content, certainty: Math.max(0, Math.min(1, f.certainty)), knownByRefs: f.knownByRefs || [] }));
  const secretsBySubject = new Map<string, string[]>();
  for (const s of draft.hidden.secrets) { const arr = secretsBySubject.get(s.subjectRef) || []; arr.push(s.text); secretsBySubject.set(s.subjectRef, arr); }
  const characters: CreateScriptInput["characters"] = draft.public.cast.map(c => {
    const owns = hiddenFacts.filter(f => f.knownByRefs.includes(c.ref)).map(f => f.id);
    const profile: Record<string, unknown> = { role: c.role || "", description: c.publicBio || "", personality: c.personality || "", speechStyle: c.speechStyle || "" };
    const notes = secretsBySubject.get(c.ref);
    if (notes && notes.length) profile.privateNotes = notes.join("\n");
    return {
      id: castId(c.ref), name: c.name, profile,
      tier: c.tier, scope: c.tier === "arc" ? "chapter" : c.tier === "bit" ? "scene" : "script", scopeRef: c.tier === "arc" ? (chapterIdsByRef.get(draft.public.chapters[0]?.ref || "") || null) : c.tier === "bit" ? (sceneIdsByRef.get(firstSceneOf(draft.public)?.ref || "") || null) : null,
      lifecycle: "active",
      state: { locationId: locId(c.initialLocationRef) || locId(draft.public.locations[0]?.ref || ""), mood: c.mood || "", goals: c.goals || [], inventory: c.inventory || [], knows: [...starterFactIds, ...owns] },
    };
  });
  const locations = draft.public.locations.map(l => ({ id: locId(l.ref), name: l.name, description: l.description || "", exits: [] as string[], conditions: [] as string[] }));
  const title = draft.public.title.trim();
  const now = new Date().toISOString();
  const meta: ScriptMeta = {
    id: scriptId, title, premise: draft.public.premise, intro: draft.public.intro || "", mode,
    ...(myRef ? { playerCharacterId: castId(myRef) } : {}),
    style: draft.public.style || "", narratorTone: draft.public.narratorTone || "", rules: draft.public.rules || [],
    source: "workshop", tags: draft.public.tags || [],
    workshop: {
      draftVersion: 2, draftId: draft.draftId, seed: draft.seed, ...(input.model ? { model: input.model } : {}), generatedAt: now, edited: false,
      ...(draft.hidden.ending ? { ending: draft.hidden.ending } : {}),
      ...(draft.hidden.revealPlan.length ? { revealPlan: draft.hidden.revealPlan.map(r => ({ stage: r.stage, text: r.text, ...(r.chapterRef && chapterIdsByRef.get(r.chapterRef) ? { chapterId: chapterIdsByRef.get(r.chapterRef)! } : {}), ...(r.sceneRef && sceneIdsByRef.get(r.sceneRef) ? { sceneId: sceneIdsByRef.get(r.sceneRef)! } : {}) })) } : {}),
    },
  };
  const chapters = draft.public.chapters.map((ch, i) => ({ id: chapterIdsByRef.get(ch.ref)!, scriptId, title: ch.title, goal: ch.goal || "", synopsis: ch.synopsis || "", state: "open" as const, summary: "", order: i }));
  let globalOrd = 0;
  const scenes = draft.public.chapters.flatMap(ch => ch.scenes.map(sc => ({
    id: sceneIdsByRef.get(sc.ref)!, scriptId, chapterId: chapterIdsByRef.get(ch.ref)!, title: sc.title, locationId: locId(sc.locationRef),
    time: sc.time || "", mood: sc.mood || "", goal: sc.goal || "", entryCondition: sc.entryCondition || "", exitCondition: sc.exitCondition || "",
    cast: sc.onstageRefs.map(castId), ensemble: sc.ensemble || [], state: "open" as const, summary: "", order: globalOrd++,
  })));
  const lore = draft.public.starterLore.map(lo => ({ id: loreIdsByRef.get(lo.ref) || "", scriptId, title: lo.title, content: lo.content || "", keys: lo.keys || [], constant: !!lo.constant }));
  const threads = draft.hidden.threads.map(t => ({ id: threadIdsByRef.get(t.ref) || "", scriptId, title: t.title, status: t.status || "open" as const, note: t.note || "", relatedCharacters: (t.relatedRefs || []).map(castId).filter(Boolean) }));
  const facts = [
    ...draft.public.starterFacts.map(f => ({ id: starterFactIdsByRef.get(f.ref) || "", scriptId, content: f.content, certainty: Math.max(0, Math.min(1, f.certainty)), sourceTurnId: null })),
    ...hiddenFacts.map(f => ({ id: f.id, scriptId, content: f.content, certainty: f.certainty, sourceTurnId: null })),
  ];
  const { scriptId: createdId, branchId } = repo.createScript({ meta, characters, locations, chapters, scenes, lore, threads, facts });
  const firstChapterId = chapterIdsByRef.get(draft.public.chapters[0]!.ref)!;
  const firstSceneId = sceneIdsByRef.get(firstSceneOf(draft.public)!.ref)!;
  return { status: 201, result: { scriptId: createdId, branchId, firstChapterId, firstSceneId, chapterCount: chapters.length, sceneCount: scenes.length, warnings: v.warnings } };
}
