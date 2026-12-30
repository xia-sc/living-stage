// M3-A 动态章节导演：本场收尾建议（只建议 / 缓存冷却 / 每场上限）与下一场 / 下一章草案（引用校验、可编辑、可重抽不覆盖已编辑草案、确认落库带 origin=generated）。
import type { ChapterMeta, SceneMeta, ScriptMeta } from "../../engine/src/types.ts";
import type { DirectorDraftRequest, LLMAdapter, WrapHintRequest, WrapHintResponse } from "./llm.ts";
import { clipForSummary, renderTurnText, usableTurns } from "./summaries.ts";
import type { Repo } from "./repo.ts";
import { inTransaction } from "./db.ts";
import { getModelSettings } from "./settings.ts";

export class DirectorError extends Error { status: number; constructor(status: number, message: string) { super(message); this.status = status; } }

export const MAX_WRAP_HINTS = 3;
export interface WrapHintResult { hint: WrapHintResponse; cached: boolean; count: number; maxHints: number; limitReached?: boolean; cooldown?: string }
export interface SceneDraftPayload { title: string; chapterId: string; locationId: string; time: string; mood: string; goal: string; entryCondition: string; exitCondition: string; cast: string[]; ensemble: string[] }
export interface ChapterDraftPayload { title: string; goal: string; synopsis: string }
export interface DirectorDraftRow { id: string; scriptId: string; kind: "scene" | "chapter"; status: string; payload: SceneDraftPayload | ChapterDraftPayload; source: Record<string, unknown> | null; edited: boolean; createdAt: string; updatedAt: string }

interface WrapState { count: number; lastTurnId: string; hint: WrapHintResponse; at: number }
const wrapCaches = new WeakMap<object, Map<string, WrapState>>();
const wrapFlights = new WeakMap<object, Map<string, Promise<WrapHintResult>>>();
function wrapCache(repo: Repo): Map<string, WrapState> { let m = wrapCaches.get(repo); if (!m) { m = new Map(); wrapCaches.set(repo, m); } return m; }
function wrapFlight(repo: Repo): Map<string, Promise<WrapHintResult>> { let m = wrapFlights.get(repo); if (!m) { m = new Map(); wrapFlights.set(repo, m); } return m; }
export function resetWrapHintCache(repo: Repo): void { wrapCaches.delete(repo); wrapFlights.delete(repo); }

function summaryModelOf(repo: Repo): string { try { return getModelSettings(repo).summaryModel || ""; } catch { return ""; } }

/** M3-A 本场可收尾建议：只给建议、不写库、不结束本场；同一场同一回合返回缓存，需至少 1 个新可用回合才有下一次评估；每场最多 3 次评估（超出返回缓存）。 */
export async function askWrapHint(repo: Repo, llm: LLMAdapter, scriptId: string, branchId: string, sceneId: string): Promise<WrapHintResult> {
  const script = repo.getScript(scriptId); if (!script) throw new DirectorError(404, "剧本不存在：" + scriptId);
  const scene = repo.getScene(scriptId, sceneId); if (!scene) throw new DirectorError(404, "场次不存在：" + sceneId);
  if (scene.state === "done") throw new DirectorError(400, "本场已结束，无需收尾建议");
  if (!llm.performWrapHint) throw new DirectorError(400, "当前模型适配器不支持收尾建议");
  const key = branchId + ":" + sceneId; const cache = wrapCache(repo); const flights = wrapFlight(repo);
  for (;;) {
    // P2-2：同一 branchId:sceneId 的并发请求复用同一个 in-flight Promise（single-flight），只调一次 LLM。
    const inflight = flights.get(key);
    if (inflight) { await inflight; continue; }
    const turns = usableTurns(repo, branchId, sceneId);
    if (!turns.length) throw new DirectorError(400, "本场还没有可用回合，无法评估收尾");
    const latest = turns[turns.length - 1]!.id;
    const prev = cache.get(key);
    if (prev && prev.count >= MAX_WRAP_HINTS) return { hint: prev.hint, cached: true, count: prev.count, maxHints: MAX_WRAP_HINTS, limitReached: true, cooldown: "每场最多评估 " + MAX_WRAP_HINTS + " 次" };
    if (prev && prev.lastTurnId === latest) return { hint: prev.hint, cached: true, count: prev.count, maxHints: MAX_WRAP_HINTS, limitReached: false, cooldown: "需至少产生 1 个新回合后再评估" };
    const names: Record<string, string> = {}; for (const c of repo.listCharacters(scriptId)) names[c.id] = c.name;
    const state = repo.stateAt(branchId, Infinity);
    const openThreads = repo.listThreads(scriptId).filter(t => { const stNow = state.threads[t.id]?.status || t.status; return stNow === "open" || stNow === "advanced"; }).map(t => t.title);
    const req: WrapHintRequest = { script, scene, turnsText: clipForSummary(renderTurnText(turns, names)), openThreads };
    const perform = llm.performWrapHint.bind(llm);
    const promise = (async (): Promise<WrapHintResult> => {
      let res: WrapHintResponse;
      try { res = await perform(req); } catch (e) { throw new DirectorError(502, "收尾建议生成失败：" + String((e as Error).message || e)); }
      if (!res || typeof res.ready !== "boolean") throw new DirectorError(502, "收尾建议格式不合法");
      const reason = typeof res.reason === "string" ? res.reason.trim().slice(0, 200) : "";
      if (!reason) throw new DirectorError(502, "收尾建议缺少理由");
      const hint: WrapHintResponse = { ready: res.ready, reason, evidence: typeof res.evidence === "string" ? res.evidence.trim().slice(0, 300) : "" };
      const base = cache.get(key); const count = (base ? base.count : 0) + 1;
      cache.set(key, { count, lastTurnId: latest, hint, at: Date.now() });
      return { hint, cached: false, count, maxHints: MAX_WRAP_HINTS, limitReached: false };
    })();
    flights.set(key, promise);
    try { return await promise; } finally { if (flights.get(key) === promise) flights.delete(key); }
  }
}

function rowToDraft(r: Record<string, string | number | null>): DirectorDraftRow {
  return { id: String(r.id), scriptId: String(r.script_id), kind: r.kind === "chapter" ? "chapter" : "scene", status: String(r.status), payload: JSON.parse(String(r.payload_json || "{}")), source: r.source_json ? JSON.parse(String(r.source_json)) : null, edited: Number(r.edited) === 1, createdAt: String(r.created_at), updatedAt: String(r.updated_at) };
}
function getDraftRow(repo: Repo, scriptId: string, draftId: string): DirectorDraftRow | null {
  const r = repo.db.prepare("SELECT * FROM director_drafts WHERE script_id = ? AND id = ?").get(scriptId, draftId) as Record<string, string | number | null> | undefined;
  return r ? rowToDraft(r) : null;
}
export function listDirectorDrafts(repo: Repo, scriptId: string, status = "draft"): DirectorDraftRow[] {
  return (repo.db.prepare("SELECT * FROM director_drafts WHERE script_id = ? AND status = ? ORDER BY updated_at DESC, created_at DESC, rowid DESC").all(scriptId, status) as Record<string, string | number | null>[]).map(rowToDraft);
}
function insertDraft(repo: Repo, scriptId: string, kind: "scene" | "chapter", payload: unknown, source: unknown): DirectorDraftRow {
  const id = "draft-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6); const now = new Date().toISOString();
  repo.db.prepare("INSERT INTO director_drafts(id, script_id, kind, status, payload_json, source_json, edited, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?,?)").run(id, scriptId, kind, "draft", JSON.stringify(payload), JSON.stringify(source ?? null), 0, now, now);
  return getDraftRow(repo, scriptId, id)!;
}
/** 重抽：若该类型最新草案未被用户编辑则替换；若最新草案已被编辑则新建一条，保留用户修改。 */
function saveGeneratedDraft(repo: Repo, scriptId: string, kind: "scene" | "chapter", payload: unknown, source: unknown): DirectorDraftRow {
  const latest = listDirectorDrafts(repo, scriptId).filter(d => d.kind === kind)[0];
  const now = new Date().toISOString();
  if (latest && !latest.edited) {
    repo.db.prepare("UPDATE director_drafts SET payload_json = ?, source_json = ?, updated_at = ? WHERE script_id = ? AND id = ? AND status = 'draft'").run(JSON.stringify(payload), JSON.stringify(source ?? null), now, scriptId, latest.id);
    return getDraftRow(repo, scriptId, latest.id)!;
  }
  return insertDraft(repo, scriptId, kind, payload, source);
}

function strField(v: unknown, max: number): string { return typeof v === "string" ? v.trim().slice(0, max) : ""; }
/** 引用校验 + 归一化场景草案：chapter 必须存在；locationId 为空或必须存在；cast 必须是已有角色（去重 ≤8）；标题必填 ≤80。 */
export function normalizeSceneDraft(repo: Repo, scriptId: string, raw: unknown): SceneDraftPayload {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("草案必须是 JSON 对象");
  const r = raw as Record<string, unknown>;
  const title = strField(r.title, 80); if (!title) throw new Error("草案缺少标题");
  const chapterId = strField(r.chapterId, 80); const chapters = repo.listChapters(scriptId);
  if (!chapters.some(c => c.id === chapterId)) throw new Error("草案引用了不存在的章节：" + (chapterId || "（空）"));
  const locationId = strField(r.locationId, 80); const locations = repo.listLocations(scriptId);
  if (locationId && !locations.some(l => l.id === locationId)) throw new Error("草案引用了不存在的地点：" + locationId);
  const charIds = new Set(repo.listCharacters(scriptId).map(c => c.id));
  const cast: string[] = [];
  if (Array.isArray(r.cast)) {
    for (const x of r.cast) { const id = typeof x === "string" ? x.trim() : ""; if (!id) continue; if (!charIds.has(id)) throw new Error("草案在场角色不存在：" + id); if (!cast.includes(id)) cast.push(id); if (cast.length >= 8) break; }
  }
  const ensemble = (Array.isArray(r.ensemble) ? r.ensemble : []).map(x => typeof x === "string" ? x.trim().slice(0, 60) : "").filter(Boolean).slice(0, 8);
  return { title, chapterId, locationId, time: strField(r.time, 60), mood: strField(r.mood, 60), goal: strField(r.goal, 300), entryCondition: strField(r.entryCondition, 300), exitCondition: strField(r.exitCondition, 300), cast, ensemble };
}
/** 引用校验 + 归一化章草案：标题必填 ≤80，goal ≤200，synopsis ≤600。 */
export function normalizeChapterDraft(raw: unknown): ChapterDraftPayload {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("草案必须是 JSON 对象");
  const r = raw as Record<string, unknown>;
  const title = strField(r.title, 80); if (!title) throw new Error("草案缺少标题");
  return { title, goal: strField(r.goal, 200), synopsis: strField(r.synopsis, 600) };
}

function findBaseDoneScene(repo: Repo, scriptId: string, baseSceneId?: string): SceneMeta {
  if (baseSceneId) { const sc = repo.getScene(scriptId, baseSceneId); if (!sc) throw new DirectorError(404, "场次不存在：" + baseSceneId); if (sc.state !== "done") throw new DirectorError(400, "该场尚未结束，不能基于它生成下一场草案"); return sc; }
  const chapters = repo.listChapters(scriptId); const scenes = repo.listScenes(scriptId); let last: SceneMeta | null = null;
  for (const ch of chapters) for (const sc of scenes.filter(s => s.chapterId === ch.id)) if (sc.state === "done") last = sc;
  if (!last) throw new DirectorError(400, "还没有已结束的场次，无法生成下一场草案（请先结束本场）");
  return last;
}

/** 导演上下文（给草案生成用）：M2 摘要 + 事实 + 线索 + 人物状态 + 章节 / 场次 / 地点列表。 */
function directContextText(repo: Repo, scriptId: string, branchId: string, base: { scene: SceneMeta; chapter: ChapterMeta | null } | null): string {
  const script = repo.getScript(scriptId); const state = repo.stateAt(branchId, Infinity);
  const chapters = repo.listChapters(scriptId); const scenes = repo.listScenes(scriptId);
  const chName = (id: string) => chapters.find(c => c.id === id)?.title || id; const scName = (id: string) => scenes.find(s => s.id === id)?.title || id;
  const finals = repo.db.prepare("SELECT scope, ref_id, text FROM summaries WHERE script_id = ? AND kind = 'final' ORDER BY created_at DESC LIMIT 6").all(scriptId) as { scope?: string; ref_id?: string; text?: string }[];
  const summaries = finals.map(r => (r.scope === "chapter" ? "章摘要「" + chName(String(r.ref_id)) + "」：" : "场摘要「" + scName(String(r.ref_id)) + "」：") + String(r.text || "").trim()).filter(s => !s.endsWith("："));
  const facts = Object.values(state.facts).map(f => f.content).filter(Boolean).slice(0, 12);
  const threads = repo.listThreads(scriptId).map(t => { const stNow = state.threads[t.id]?.status || t.status; const note = state.threads[t.id]?.note ?? t.note; return t.title + "[" + stNow + "]" + (note ? "：" + note : ""); }).slice(0, 12);
  const chars = repo.listCharacters(scriptId).map(c => { const cs = state.characters[c.id]; return c.name + "(" + c.id + ") " + c.tier + "/" + c.lifecycle + (cs ? "/" + cs.aliveStatus + "/" + (cs.locationId || "-") : ""); });
  return [
    "【剧本】" + (script ? script.title + " — " + script.premise : ""),
    "【基准】" + (base ? "已结束场次：" + (base.chapter?.title || chName(base.scene.chapterId)) + " / " + base.scene.title : "（无）"),
    "【前情摘要（M2）】\n" + (summaries.join("\n") || "（暂无）"),
    "【关键事实】" + (facts.join("；") || "（暂无）"),
    "【线索】" + (threads.join("；") || "（暂无）"),
    "【人物状态】" + (chars.join("；") || "（暂无）"),
    "【现有章节】" + (chapters.map(c => c.id + "=" + c.title + "[" + c.state + "/" + (c.origin || "manual") + "]").join("、") || "（暂无）"),
    "【现有场次】" + (scenes.map(s => chName(s.chapterId) + "/" + s.id + "=" + s.title + "[" + s.state + "]").join("、") || "（暂无）"),
  ].join("\n");
}
function draftRequest(repo: Repo, scriptId: string, kind: "scene" | "chapter", contextText: string, baseChapterId?: string): DirectorDraftRequest {
  const script = repo.getScript(scriptId)!;
  return {
    kind, script, contextText,
    chapters: repo.listChapters(scriptId).map(c => ({ id: c.id, title: c.title })),
    locations: repo.listLocations(scriptId).map(l => ({ id: l.id, name: l.name })),
    characters: repo.listCharacters(scriptId).map(c => ({ id: c.id, name: c.name, tier: c.tier, lifecycle: c.lifecycle })),
    ...(baseChapterId ? { baseChapterId } : {}),
  };
}

/** 生成 / 重抽下一场草案：基于最近已结束的场次（或指定 baseSceneId）；只用 M2 摘要 + 事实 / 线索 / 人物状态；引用不符 → 502；用户已编辑的旧草案不会被覆盖。 */
export async function generateSceneDraft(repo: Repo, llm: LLMAdapter, scriptId: string, branchId: string, baseSceneId?: string): Promise<DirectorDraftRow> {
  if (!repo.getScript(scriptId)) throw new DirectorError(404, "剧本不存在：" + scriptId);
  if (!llm.performDraft) throw new DirectorError(400, "当前模型适配器不支持草案生成");
  const base = findBaseDoneScene(repo, scriptId, baseSceneId);
  const chapters = repo.listChapters(scriptId); const baseChapter = chapters.find(c => c.id === base.chapterId) || null;
  const contextText = directContextText(repo, scriptId, branchId, { scene: base, chapter: baseChapter });
  const req = draftRequest(repo, scriptId, "scene", contextText, base.chapterId);
  let res: unknown;
  try { res = await llm.performDraft(req); } catch (e) { throw new DirectorError(502, "下一场草案生成失败：" + String((e as Error).message || e)); }
  let payload: SceneDraftPayload;
  try { payload = normalizeSceneDraft(repo, scriptId, (res as { draft?: unknown } | null)?.draft); }
  catch (e) { throw new DirectorError(502, "下一场草案未通过引用校验：" + String((e as Error).message || e)); }
  const source = { model: summaryModelOf(repo), baseSceneId: base.id, baseChapterId: base.chapterId, generatedAt: new Date().toISOString() };
  return saveGeneratedDraft(repo, scriptId, "scene", payload, source);
}

/** 生成 / 重抽下一章草案（标题 / 目标 / 梗概）；引用校验同章草案；用户已编辑的旧草案不会被覆盖。 */
export async function generateChapterDraft(repo: Repo, llm: LLMAdapter, scriptId: string, branchId: string): Promise<DirectorDraftRow> {
  if (!repo.getScript(scriptId)) throw new DirectorError(404, "剧本不存在：" + scriptId);
  if (!llm.performDraft) throw new DirectorError(400, "当前模型适配器不支持草案生成");
  const chapters = repo.listChapters(scriptId); const lastChapter = chapters[chapters.length - 1] || null;
  const contextText = directContextText(repo, scriptId, branchId, null);
  const req = draftRequest(repo, scriptId, "chapter", contextText);
  let res: unknown;
  try { res = await llm.performDraft(req); } catch (e) { throw new DirectorError(502, "下一章草案生成失败：" + String((e as Error).message || e)); }
  let payload: ChapterDraftPayload;
  try { payload = normalizeChapterDraft((res as { draft?: unknown } | null)?.draft); }
  catch (e) { throw new DirectorError(502, "下一章草案未通过引用校验：" + String((e as Error).message || e)); }
  const source = { model: summaryModelOf(repo), baseChapterId: lastChapter?.id || null, generatedAt: new Date().toISOString() };
  return saveGeneratedDraft(repo, scriptId, "chapter", payload, source);
}

/** 编辑草案：重新做引用校验；标记 edited（之后的重抽不会覆盖它）。 */
export function updateDirectorDraft(repo: Repo, scriptId: string, draftId: string, payload: unknown): DirectorDraftRow {
  const row = getDraftRow(repo, scriptId, draftId); if (!row || row.status !== "draft") throw new DirectorError(404, "草案不存在或已结束");
  let normalized: SceneDraftPayload | ChapterDraftPayload;
  try { normalized = row.kind === "scene" ? normalizeSceneDraft(repo, scriptId, payload) : normalizeChapterDraft(payload); }
  catch (e) { throw new DirectorError(400, "草案未通过引用校验：" + String((e as Error).message || e)); }
  repo.db.prepare("UPDATE director_drafts SET payload_json = ?, edited = 1, updated_at = ? WHERE script_id = ? AND id = ? AND status = 'draft'").run(JSON.stringify(normalized), new Date().toISOString(), scriptId, draftId);
  return getDraftRow(repo, scriptId, draftId)!;
}
/** 确认落库：草案必须仍通过引用校验；场草案创建新场次（origin=generated，若所在章已 done 则重新打开章）；章草案创建新章（origin=generated）；草案标 confirmed。失败不改剧本数据。 */
export function confirmDirectorDraft(repo: Repo, scriptId: string, draftId: string): { draft: DirectorDraftRow; scene?: SceneMeta; chapter?: ChapterMeta } {
  // P2-13：确认落库（addScene / updateChapter / 草案状态）在同一事务内，任一步失败整体回滚。
  return inTransaction(repo.db, () => {
    const row = getDraftRow(repo, scriptId, draftId); if (!row || row.status !== "draft") throw new DirectorError(404, "草案不存在或已结束");
    if (row.kind === "scene") {
      let payload: SceneDraftPayload; try { payload = normalizeSceneDraft(repo, scriptId, row.payload); } catch (e) { throw new DirectorError(400, "草案未通过引用校验：" + String((e as Error).message || e)); }
      const chapter = repo.listChapters(scriptId).find(c => c.id === payload.chapterId); if (!chapter) throw new DirectorError(400, "草案引用的章节不存在：" + payload.chapterId);
      const created = repo.addScene(scriptId, { ...payload, origin: "generated" });
      if (chapter.state === "done") repo.updateChapter(scriptId, chapter.id, { state: "open" });
      repo.db.prepare("UPDATE director_drafts SET status = 'confirmed', updated_at = ? WHERE script_id = ? AND id = ?").run(new Date().toISOString(), scriptId, draftId);
      return { draft: getDraftRow(repo, scriptId, draftId)!, scene: created };
    }
    let payload: ChapterDraftPayload; try { payload = normalizeChapterDraft(row.payload); } catch (e) { throw new DirectorError(400, "草案未通过引用校验：" + String((e as Error).message || e)); }
    const created = repo.addChapter(scriptId, { ...payload, origin: "generated" });
    repo.db.prepare("UPDATE director_drafts SET status = 'confirmed', updated_at = ? WHERE script_id = ? AND id = ?").run(new Date().toISOString(), scriptId, draftId);
    return { draft: getDraftRow(repo, scriptId, draftId)!, chapter: created };
  });
}
/** 废弃草案：只改草案状态，不触碰任何章 / 场 / 回合 / 事件。 */
export function discardDirectorDraft(repo: Repo, scriptId: string, draftId: string): boolean {
  const row = getDraftRow(repo, scriptId, draftId); if (!row || row.status !== "draft") return false;
  repo.db.prepare("UPDATE director_drafts SET status = 'discarded', updated_at = ? WHERE script_id = ? AND id = ?").run(new Date().toISOString(), scriptId, draftId);
  return true;
}
