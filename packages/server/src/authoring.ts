// 外部 Agent Authoring Draft 导入：纯校验由 engine 负责；这里做幂等查重、一次性事务落库与增量更新 / 删除（无回合 / 事件）。
import { parseAuthoringDraft, materializeAuthoringDraft, AUTHORING_VERSION, type AuthoringDraft } from "../../engine/src/authoring.ts";
import type { AuthoringRefMap } from "../../engine/src/types.ts";
import type { Repo } from "./repo.ts";

export class AuthoringImportError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.name = "AuthoringImportError"; this.status = status; }
}

export interface AuthoringImportResult {
  scriptId: string; branchId: string; firstChapterId: string; firstSceneId: string; title: string;
  chapterCount: number; sceneCount: number; characterCount: number; locationCount: number; loreCount: number; threadCount: number; factCount: number;
  created: boolean; updated?: boolean; warnings: string[];
}

const shortId = (p: string) => p + "-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6);
const PREFIX_COLLECTION: Record<string, keyof AuthoringRefMap> = { char: "characters", loc: "locations", ch: "chapters", sc: "scenes", lore: "lore", thread: "threads", fact: "facts" };

function existingCounts(repo: Repo, scriptId: string) {
  const chapters = repo.listChapters(scriptId); const scenes = repo.listScenes(scriptId);
  return {
    chapters, scenes,
    chapterCount: chapters.length, sceneCount: scenes.length, characterCount: repo.listCharacters(scriptId).length, locationCount: repo.listLocations(scriptId).length,
    loreCount: repo.listLore(scriptId).length, threadCount: repo.listThreads(scriptId).length, factCount: Object.keys(repo.getInitialState(scriptId).facts).length,
  };
}

/** 校验并导入 Authoring Draft；按 draft.authoring.draftId 幂等（已有则返回 200 + created:false）。 */
export function importAuthoringDraft(repo: Repo, rawDraft: unknown): { status: number; result: AuthoringImportResult } {
  const parsed = parseAuthoringDraft(rawDraft);
  if (!parsed.ok || !parsed.draft) throw new AuthoringImportError(422, "草案校验未通过：" + parsed.errors.slice(0, 6).join("；"));
  const draft: AuthoringDraft = parsed.draft;
  const existing = repo.listScripts().find(s => s.authoring && s.authoring.draftId === draft.draftId);
  if (existing) {
    const branch = repo.getMainBranch(existing.id);
    const c = existingCounts(repo, existing.id);
    return {
      status: 200,
      result: {
        scriptId: existing.id, branchId: branch.id, firstChapterId: c.chapters[0]?.id || "", firstSceneId: c.scenes[0]?.id || "", title: existing.title,
        chapterCount: c.chapterCount, sceneCount: c.sceneCount, characterCount: c.characterCount, locationCount: c.locationCount,
        loreCount: c.loreCount, threadCount: c.threadCount, factCount: c.factCount,
        created: false, warnings: parsed.warnings,
      },
    };
  }
  const scriptId = shortId("script");
  const plan = materializeAuthoringDraft(draft, { scriptId, now: new Date().toISOString(), newId: (prefix) => shortId("au-" + prefix) });
  const created = repo.createScript(plan);
  return {
    status: 201,
    result: {
      scriptId: created.scriptId, branchId: created.branchId, firstChapterId: plan.chapters[0]?.id || "", firstSceneId: plan.scenes[0]?.id || "",
      title: plan.meta.title, chapterCount: plan.chapters.length, sceneCount: plan.scenes.length, characterCount: plan.characters.length,
      locationCount: plan.locations.length, loreCount: plan.lore.length, threadCount: plan.threads.length, factCount: plan.facts.length,
      created: true, warnings: parsed.warnings,
    },
  };
}

/** 用新草案整体更新一个 Authoring 导入剧本（仅允许尚无回合 / 事件 / 额外分支的剧本；同 ref 保留原内部 id）。 */
export function updateAuthoringDraft(repo: Repo, scriptIdRaw: unknown, rawDraft: unknown): { status: number; result: AuthoringImportResult } {
  if (typeof scriptIdRaw !== "string" || !scriptIdRaw.trim()) throw new AuthoringImportError(400, "需要 scriptId");
  const scriptId = scriptIdRaw.trim();
  const existingScript = repo.getScript(scriptId);
  if (!existingScript) throw new AuthoringImportError(404, "剧本不存在：" + scriptId);
  if (!existingScript.authoring) throw new AuthoringImportError(400, "只能更新由 Authoring Draft 导入的剧本");
  const parsed = parseAuthoringDraft(rawDraft);
  if (!parsed.ok || !parsed.draft) throw new AuthoringImportError(422, "草案校验未通过：" + parsed.errors.slice(0, 6).join("；"));
  const draft: AuthoringDraft = parsed.draft;
  const conflict = repo.listScripts().find(s => s.id !== scriptId && s.authoring && s.authoring.draftId === draft.draftId);
  if (conflict) throw new AuthoringImportError(409, "另一个剧本已使用 draftId：" + draft.draftId);
  const branch = repo.getMainBranch(scriptId);
  const turnsN = Number((repo.db.prepare("SELECT COUNT(*) AS n FROM turns WHERE script_id = ?").get(scriptId) as { n?: number } | undefined)?.n || 0);
  const eventsN = Number((repo.db.prepare("SELECT COUNT(*) AS n FROM events WHERE script_id = ?").get(scriptId) as { n?: number } | undefined)?.n || 0);
  const branchesN = repo.listBranches(scriptId).length;
  if (turnsN > 0 || eventsN > 0 || branchesN > 1) throw new AuthoringImportError(409, "该剧本已有回合 / 事件 / 分支，不能整体更新；请用新 draftId 导入新剧本");
  const oldRefs: AuthoringRefMap = existingScript.authoring.refs || {};
  const usedIds = new Set<string>();
  const now = new Date().toISOString();
  const plan = materializeAuthoringDraft(draft, {
    scriptId, now,
    newId: (prefix, ref) => {
      const coll = PREFIX_COLLECTION[prefix];
      const oldId = ref && coll ? oldRefs[coll]?.[ref] : undefined;
      if (oldId && !usedIds.has(oldId)) { usedIds.add(oldId); return oldId; }
      let id = shortId("au-" + prefix);
      while (usedIds.has(id)) id = shortId("au-" + prefix);
      usedIds.add(id);
      return id;
    },
  });
  plan.meta.authoring = {
    version: AUTHORING_VERSION, draftId: draft.draftId, importedAt: existingScript.authoring.importedAt || now, updatedAt: now,
    ...(draft.notes ? { notes: draft.notes } : {}), refs: plan.refs,
  };
  repo.replaceScriptContent(scriptId, plan);
  const c = existingCounts(repo, scriptId);
  return {
    status: 200,
    result: {
      scriptId, branchId: branch.id, firstChapterId: c.chapters[0]?.id || "", firstSceneId: c.scenes[0]?.id || "", title: plan.meta.title,
      chapterCount: c.chapterCount, sceneCount: c.sceneCount, characterCount: c.characterCount, locationCount: c.locationCount,
      loreCount: c.loreCount, threadCount: c.threadCount, factCount: c.factCount, created: false, updated: true, warnings: parsed.warnings,
    },
  };
}

/** 删除一个由 Authoring Draft 导入的剧本（仅限 authoring 导入剧本；其他剧本返回 400）。 */
export function deleteAuthoringScript(repo: Repo, scriptIdRaw: unknown): { ok: true; scriptId: string; title: string; draftId: string } {
  if (typeof scriptIdRaw !== "string" || !scriptIdRaw.trim()) throw new AuthoringImportError(400, "需要 scriptId");
  const scriptId = scriptIdRaw.trim();
  const script = repo.getScript(scriptId);
  if (!script) throw new AuthoringImportError(404, "剧本不存在：" + scriptId);
  if (!script.authoring) throw new AuthoringImportError(400, "只能删除由 Authoring Draft 导入的剧本（其他剧本请在幕间界面删除）");
  repo.deleteScript(scriptId);
  return { ok: true, scriptId, title: script.title, draftId: script.authoring.draftId };
}
