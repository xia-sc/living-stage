// 外部 Agent Authoring Draft 导入：纯校验由 engine 负责；这里做幂等查重与一次性事务落库（无回合 / 事件）。
import { parseAuthoringDraft, materializeAuthoringDraft, type AuthoringDraft } from "../../engine/src/authoring.ts";
import type { Repo } from "./repo.ts";

export class AuthoringImportError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.name = "AuthoringImportError"; this.status = status; }
}

export interface AuthoringImportResult {
  scriptId: string; branchId: string; firstChapterId: string; firstSceneId: string; title: string;
  chapterCount: number; sceneCount: number; characterCount: number; locationCount: number; loreCount: number; threadCount: number; factCount: number;
  created: boolean; warnings: string[];
}

const shortId = (p: string) => p + "-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6);

/** 校验并导入 Authoring Draft；按 draft.authoring.draftId 幂等（已有则返回 200 + created:false）。 */
export function importAuthoringDraft(repo: Repo, rawDraft: unknown): { status: number; result: AuthoringImportResult } {
  const parsed = parseAuthoringDraft(rawDraft);
  if (!parsed.ok || !parsed.draft) throw new AuthoringImportError(422, "草案校验未通过：" + parsed.errors.slice(0, 6).join("；"));
  const draft: AuthoringDraft = parsed.draft;
  const existing = repo.listScripts().find(s => s.authoring && s.authoring.draftId === draft.draftId);
  if (existing) {
    const branch = repo.getMainBranch(existing.id);
    const chapters = repo.listChapters(existing.id);
    const scenes = repo.listScenes(existing.id);
    return {
      status: 200,
      result: {
        scriptId: existing.id, branchId: branch.id, firstChapterId: chapters[0]?.id || "", firstSceneId: scenes[0]?.id || "", title: existing.title,
        chapterCount: chapters.length, sceneCount: scenes.length, characterCount: repo.listCharacters(existing.id).length, locationCount: repo.listLocations(existing.id).length,
        loreCount: repo.listLore(existing.id).length, threadCount: repo.listThreads(existing.id).length, factCount: Object.keys(repo.getInitialState(existing.id).facts).length,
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
