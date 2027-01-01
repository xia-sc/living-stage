// 外部 Agent Authoring Draft 导入：纯校验由 engine 负责；这里做幂等查重、一次性事务落库与增量更新 / 删除（无真实游玩回合 / 事件）。
import { parseAuthoringDraft, prepareAuthoringDraftUser, materializeAuthoringDraft, AUTHORING_VERSION, type AuthoringDraft, type AuthoringUserPrepInfo } from "../../engine/src/authoring.ts";
import { buildContext, budgetForTotal, retrieveLore } from "../../engine/src/context.ts";
import { validateStageBlocks } from "../../engine/src/validate.ts";
import type { StageBlock, TurnRecord } from "../../engine/src/types.ts";
import { inTransaction } from "./db.ts";
import { getContextBudget } from "./settings.ts";
import { getPersona } from "./persona.ts";
import type { AuthoringRefMap } from "../../engine/src/types.ts";
import type { Repo } from "./repo.ts";

export class AuthoringImportError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.name = "AuthoringImportError"; this.status = status; }
}

export interface AuthoringImportResult {
  scriptId: string; branchId: string; firstChapterId: string; firstSceneId: string; title: string;
  chapterCount: number; sceneCount: number; characterCount: number; locationCount: number; loreCount: number; threadCount: number; factCount: number; openingBlocks: number;
  created: boolean; updated?: boolean; warnings: string[];
  /** {{USER}} 占位符处理摘要（未使用时 used=false） */
  userPlaceholder: AuthoringUserPrepInfo;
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

function isAuthoredOpeningTurn(t: TurnRecord): boolean {
  const m = (t.manifest || {}) as Record<string, unknown>;
  return m.opening === true && m.authoredOpening === true;
}

function existingOpeningBlocks(repo: Repo, scriptId: string): number {
  const branch = repo.getMainBranch(scriptId);
  const turns = repo.listTurns(branch.id);
  const opening = turns.find(t => isAuthoredOpeningTurn(t));
  return opening && Array.isArray(opening.blocks) ? opening.blocks.length : 0;
}

/** 把作者开场写成第一场第一回合（无事件、不改状态；带初始上下文 manifest，可编辑 / 生成备选 / 检查器查看）。 */
function insertAuthoredOpeningTurn(repo: Repo, scriptId: string, branchId: string, blocks: StageBlock[], now: string): number {
  if (!blocks.length) return 0;
  const script = repo.getScript(scriptId); if (!script) return 0;
  const scenes = repo.listScenes(scriptId); const scene = scenes[0]; if (!scene) return 0;
  const chapter = repo.listChapters(scriptId).find(ch => ch.id === scene.chapterId);
  const state = repo.getInitialState(scriptId);
  const chars = repo.listCharacters(scriptId); const names: Record<string, string> = {};
  for (const c of chars) names[c.id] = c.name;
  const playerId = script.playerCharacterId && chars.some(c => c.id === script.playerCharacterId) ? script.playerCharacterId : undefined;
  const errors = validateStageBlocks(state, scene.cast, blocks, playerId ? [playerId] : []);
  if (errors.length) throw new AuthoringImportError(422, "开场校验未通过：" + errors.map(e => e.message).join("；"));
  const threads = repo.listThreads(scriptId); const lore = repo.listLore(scriptId);
  const built = buildContext({
    script, chapter, scene, state, characters: state.characters, threads, recent: [], summaries: {},
    lore, retrievedLore: retrieveLore(lore, scene, names), budget: budgetForTotal(getContextBudget(repo)),
    characterNames: names,
  });
  const turn: TurnRecord = {
    id: shortId("turn"), scriptId, branchId, sceneId: scene.id, index: 0, speaker: "director", input: "", blocks, swipes: [],
    manifest: { ...built.manifest, systemText: built.systemText, opening: true, authoredOpening: true }, createdAt: now,
  };
  repo.insertTurn(turn, { status: "ok", diff: [] });
  return blocks.length;
}

/** 服务端 Authoring Draft 预处理：按当前用户档案解析 {{USER}}，再严格校验。 */
function prepareAndParseAuthoringDraft(repo: Repo, rawDraft: unknown): { draft: AuthoringDraft; warnings: string[]; userPlaceholder: AuthoringUserPrepInfo } {
  const persona = getPersona(repo);
  const prep = prepareAuthoringDraftUser(rawDraft, {
    userName: typeof persona.name === "string" ? persona.name : "",
    autoPlayerCharacter: persona.autoPlayerCharacter === true,
    requireName: true,
    persona,
  });
  if (!prep.ok) throw new AuthoringImportError(422, "草案校验未通过：" + prep.errors.slice(0, 6).join("；"));
  const parsed = parseAuthoringDraft(prep.draft);
  if (!parsed.ok || !parsed.draft) throw new AuthoringImportError(422, "草案校验未通过：" + parsed.errors.slice(0, 6).join("；"));
  return { draft: parsed.draft, warnings: [...prep.warnings, ...parsed.warnings], userPlaceholder: prep.info };
}

/** 校验并导入 Authoring Draft；按 draft.authoring.draftId 幂等（已有则返回 200 + created:false）。 */
export function importAuthoringDraft(repo: Repo, rawDraft: unknown): { status: number; result: AuthoringImportResult } {
  const prepared = prepareAndParseAuthoringDraft(repo, rawDraft);
  const draft: AuthoringDraft = prepared.draft;
  const existing = repo.listScripts().find(s => s.authoring && s.authoring.draftId === draft.draftId);
  if (existing) {
    const branch = repo.getMainBranch(existing.id);
    const c = existingCounts(repo, existing.id);
    return {
      status: 200,
      result: {
        scriptId: existing.id, branchId: branch.id, firstChapterId: c.chapters[0]?.id || "", firstSceneId: c.scenes[0]?.id || "", title: existing.title,
        chapterCount: c.chapterCount, sceneCount: c.sceneCount, characterCount: c.characterCount, locationCount: c.locationCount,
        loreCount: c.loreCount, threadCount: c.threadCount, factCount: c.factCount, openingBlocks: existingOpeningBlocks(repo, existing.id),
        created: false, warnings: prepared.warnings, userPlaceholder: prepared.userPlaceholder,
      },
    };
  }
  const scriptId = shortId("script");
  const plan = materializeAuthoringDraft(draft, { scriptId, now: new Date().toISOString(), newId: (prefix) => shortId("au-" + prefix) });
  let openingBlocks = 0;
  const created = inTransaction(repo.db, () => {
    const c = repo.createScript(plan);
    openingBlocks = insertAuthoredOpeningTurn(repo, c.scriptId, c.branchId, plan.opening, plan.meta.authoring?.importedAt || new Date().toISOString());
    return c;
  });
  return {
    status: 201,
    result: {
      scriptId: created.scriptId, branchId: created.branchId, firstChapterId: plan.chapters[0]?.id || "", firstSceneId: plan.scenes[0]?.id || "",
      title: plan.meta.title, chapterCount: plan.chapters.length, sceneCount: plan.scenes.length, characterCount: plan.characters.length,
      locationCount: plan.locations.length, loreCount: plan.lore.length, threadCount: plan.threads.length, factCount: plan.facts.length, openingBlocks,
      created: true, warnings: prepared.warnings, userPlaceholder: prepared.userPlaceholder,
    },
  };
}

/** 用新草案整体更新一个 Authoring 导入剧本（仅允许尚无真实游玩回合 / 事件 / 额外分支的剧本；作者开场回合随草案重建；同 ref 保留原内部 id）。 */
export function updateAuthoringDraft(repo: Repo, scriptIdRaw: unknown, rawDraft: unknown): { status: number; result: AuthoringImportResult } {
  if (typeof scriptIdRaw !== "string" || !scriptIdRaw.trim()) throw new AuthoringImportError(400, "需要 scriptId");
  const scriptId = scriptIdRaw.trim();
  const existingScript = repo.getScript(scriptId);
  if (!existingScript) throw new AuthoringImportError(404, "剧本不存在：" + scriptId);
  if (!existingScript.authoring) throw new AuthoringImportError(400, "只能更新由 Authoring Draft 导入的剧本");
  const prepared = prepareAndParseAuthoringDraft(repo, rawDraft);
  const draft: AuthoringDraft = prepared.draft;
  const conflict = repo.listScripts().find(s => s.id !== scriptId && s.authoring && s.authoring.draftId === draft.draftId);
  if (conflict) throw new AuthoringImportError(409, "另一个剧本已使用 draftId：" + draft.draftId);
  const branch = repo.getMainBranch(scriptId);
  const existingTurns = repo.listTurns(branch.id);
  const hasRealTurns = existingTurns.some(t => !isAuthoredOpeningTurn(t));
  const eventsN = Number((repo.db.prepare("SELECT COUNT(*) AS n FROM events WHERE script_id = ?").get(scriptId) as { n?: number } | undefined)?.n || 0);
  const branchesN = repo.listBranches(scriptId).length;
  if (hasRealTurns || eventsN > 0 || branchesN > 1) throw new AuthoringImportError(409, "该剧本已有真实游玩回合 / 事件 / 分支，不能整体更新；请用新 draftId 导入新剧本");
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
  let openingBlocks = 0;
  inTransaction(repo.db, () => {
    if (existingTurns.length) repo.db.prepare("DELETE FROM turns WHERE script_id = ?").run(scriptId);
    repo.replaceScriptContent(scriptId, plan);
    openingBlocks = insertAuthoredOpeningTurn(repo, scriptId, branch.id, plan.opening, now);
  });
  const c = existingCounts(repo, scriptId);
  return {
    status: 200,
    result: {
      scriptId, branchId: branch.id, firstChapterId: c.chapters[0]?.id || "", firstSceneId: c.scenes[0]?.id || "", title: plan.meta.title,
      chapterCount: c.chapterCount, sceneCount: c.sceneCount, characterCount: c.characterCount, locationCount: c.locationCount,
      loreCount: c.loreCount, threadCount: c.threadCount, factCount: c.factCount, openingBlocks, created: false, updated: true,
      warnings: prepared.warnings, userPlaceholder: prepared.userPlaceholder,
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
