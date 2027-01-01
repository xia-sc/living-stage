// M2 长程记忆：场末 / 章末摘要与前情压缩（走 summaryModel 档位）。摘要不替代事件与状态。
import { estimateTokens } from "../../engine/src/context.ts";
import type { SceneMeta, StageBlock, SummaryMeta, TurnRecord } from "../../engine/src/types.ts";
import { renderBlocks, type LLMAdapter } from "./llm.ts";
import { renderInputPartsForText } from "./input-parts.ts";
import type { Repo } from "./repo.ts";
import { getModelSettings } from "./settings.ts";

export interface SummaryResult { text: string; meta: SummaryMeta }

const MAX_SOURCE_TOKENS = 5000;

/** 摘要输入裁剪：超长原文保留头 60% + 尾 40%，中间注明中略。 */
export function clipForSummary(text: string, maxTokens = MAX_SOURCE_TOKENS): string {
  if (estimateTokens(text) <= maxTokens) return text;
  const headBudget = Math.floor(maxTokens * 0.6); const tailBudget = maxTokens - headBudget;
  let head = ""; for (const ch of text) { if (estimateTokens(head + ch) > headBudget) break; head += ch; }
  let tail = ""; for (let i = text.length - 1; i >= 0; i--) { const next = text[i]! + tail; if (estimateTokens(next) > tailBudget) break; tail = next; }
  return head + "\n…（中略）…\n" + tail;
}

function turnStatus(t: TurnRecord): string { return ((t.stateResult as { status?: string } | null)?.status) || "ok"; }

/** 只有通过校验并落库的回合才参与摘要 / 压缩（replaced / state-rejected / failed 不计入）。 */
export function usableTurns(repo: Repo, branchId: string, sceneId?: string): TurnRecord[] {
  return repo.listTurns(branchId).filter(t => (!sceneId || t.sceneId === sceneId) && turnStatus(t) === "ok");
}

export function renderTurnText(turns: TurnRecord[], names: Record<string, string>): string {
  return turns.map(t => {
    const inputText = t.inputParts && t.inputParts.length ? renderInputPartsForText(t.inputParts, names) : t.input;
    const who = t.speaker === "director" ? "导演" : t.speaker === "narrator" ? "旁白" : (names[t.speaker] || t.speaker);
    return (inputText ? (t.inputParts && t.inputParts.length ? inputText : "【输入·" + who + "】" + inputText) + "\n" : "") + renderBlocks(t.blocks as StageBlock[], names);
  }).join("\n---\n");
}

function rangeOfTurns(turns: TurnRecord[]): { fromTurnId: string | null; toTurnId: string | null; fromSeq: number | null; toSeq: number | null } {
  if (!turns.length) return { fromTurnId: null, toTurnId: null, fromSeq: null, toSeq: null };
  const seqs = turns.map(t => (t.stateResult as { eventSeq?: number } | null)?.eventSeq).filter((n): n is number => typeof n === "number" && Number.isFinite(n));
  return { fromTurnId: turns[0]!.id, toTurnId: turns[turns.length - 1]!.id, fromSeq: seqs.length ? Math.min(...seqs) : null, toSeq: seqs.length ? Math.max(...seqs) : null };
}

function summaryModelName(repo: Repo): string {
  try { return getModelSettings(repo).summaryModel; } catch { return ""; }
}

function cleanSummary(text: string): string {
  let s = String(text || "").trim();
  s = s.replace(/^(摘要|回顾|章末回顾|场末回顾|第一人称回顾)[:：]\s*/u, "").trim();
  return s.slice(0, 1800);
}

/** 生成并保存一场的最终摘要（可重复调用 = 重生成，覆盖该场 final 摘要与来源区间）。 */
export async function generateSceneSummary(repo: Repo, llm: LLMAdapter, scriptId: string, sceneId: string, branchId?: string): Promise<SummaryResult> {
  const script = repo.getScript(scriptId); if (!script) throw new Error("剧本不存在：" + scriptId);
  const scene = repo.getScene(scriptId, sceneId); if (!scene) throw new Error("场次不存在：" + sceneId);
  if (!llm.performSummary) throw new Error("当前模型适配器不支持摘要生成");
  const branch = branchId ? repo.getBranch(branchId) : repo.getMainBranch(scriptId); if (!branch) throw new Error("分支不存在");
  if (branch.scriptId !== scriptId) throw new Error("分支不属于该剧本");
  const turns = usableTurns(repo, branch.id, sceneId);
  if (!turns.length) throw new Error("本场还没有可用回合，无法生成摘要");
  const names: Record<string, string> = {}; for (const c of repo.listCharacters(scriptId)) names[c.id] = c.name;
  const res = await llm.performSummary({ script, kind: "scene", title: scene.title, goal: scene.goal, inputText: clipForSummary(renderTurnText(turns, names)) });
  const text = cleanSummary(res.text); if (!text) throw new Error("摘要结果为空");
  const meta = repo.saveSummary(scriptId, { scope: "scene", refId: sceneId, kind: "final", text, ...rangeOfTurns(turns), model: summaryModelName(repo) });
  return { text, meta };
}

/** 生成并保存一章的最终摘要：只用当前分支各场可用回合正文（不混用剧本级场摘要），来源区间覆盖本章当前分支全部可用回合。 */
export async function generateChapterSummary(repo: Repo, llm: LLMAdapter, scriptId: string, chapterId: string, branchId?: string): Promise<SummaryResult> {
  const script = repo.getScript(scriptId); if (!script) throw new Error("剧本不存在：" + scriptId);
  const chapter = repo.listChapters(scriptId).find(c => c.id === chapterId); if (!chapter) throw new Error("章不存在：" + chapterId);
  if (!llm.performSummary) throw new Error("当前模型适配器不支持摘要生成");
  const branch = branchId ? repo.getBranch(branchId) : repo.getMainBranch(scriptId); if (!branch) throw new Error("分支不存在");
  if (branch.scriptId !== scriptId) throw new Error("分支不属于该剧本");
  const scenes = repo.listScenes(scriptId).filter(s => s.chapterId === chapterId);
  const names: Record<string, string> = {}; for (const c of repo.listCharacters(scriptId)) names[c.id] = c.name;
  const parts: string[] = []; const allTurns: TurnRecord[] = [];
  for (const sc of scenes) {
    const turns = usableTurns(repo, branch.id, sc.id); allTurns.push(...turns);
    // P2-12：章摘要只用当前分支的可用回合正文；scenes.summary 是剧本级（可能来自其它分支），不得与当前分支区间混用。
    if (turns.length) parts.push("【场次：" + sc.title + "】\n" + renderTurnText(turns, names));
  }
  if (!parts.length) throw new Error("本章还没有可总结的场次内容");
  const res = await llm.performSummary({ script, kind: "chapter", title: chapter.title, goal: [chapter.goal, chapter.synopsis].filter(Boolean).join("｜"), inputText: clipForSummary(parts.join("\n\n")) });
  const text = cleanSummary(res.text); if (!text) throw new Error("摘要结果为空");
  const meta = repo.saveSummary(scriptId, { scope: "chapter", refId: chapterId, kind: "final", text, ...rangeOfTurns(allTurns), model: summaryModelName(repo) });
  return { text, meta };
}

/** 滚动前情压缩：把 oldTurns（记忆未覆盖、但即将移出最近原文窗口的旧回合）并入已有前情摘要。 */
export async function generateSceneMemory(repo: Repo, llm: LLMAdapter, scriptId: string, scene: SceneMeta, oldTurns: TurnRecord[], prefixTurns: TurnRecord[]): Promise<SummaryResult | null> {
  if (!llm.performSummary || !oldTurns.length) return null;
  const script = repo.getScript(scriptId); if (!script) throw new Error("剧本不存在：" + scriptId);
  const prev = repo.getSceneMemory(scriptId, scene.id);
  const names: Record<string, string> = {}; for (const c of repo.listCharacters(scriptId)) names[c.id] = c.name;
  const res = await llm.performSummary({ script, kind: "memory", title: scene.title, goal: scene.goal, previousSummary: prev ? prev.text : undefined, inputText: clipForSummary(renderTurnText(oldTurns, names)) });
  const text = cleanSummary(res.text); if (!text) throw new Error("前情摘要为空");
  const meta = repo.saveSummary(scriptId, { scope: "scene", refId: scene.id, kind: "memory", text, ...rangeOfTurns(prefixTurns), model: summaryModelName(repo) });
  return { text, meta };
}

export interface SceneEndSummaries { summary?: SummaryResult; chapterSummary?: SummaryResult; errors: string[] }

/** 场末自动摘要（best-effort）：场摘要与（若同章所有场都已结束的）章摘要互不依赖，并行生成；失败只记入 errors，不影响结束本场。 */
export async function maybeSummarizeAfterSceneEnd(repo: Repo, llm: LLMAdapter, scriptId: string, scene: SceneMeta, branchId?: string): Promise<SceneEndSummaries> {
  const out: SceneEndSummaries = { errors: [] };
  if (!llm.performSummary) return out;
  const scenes = repo.listScenes(scriptId).filter(s => s.chapterId === scene.chapterId);
  const needChapter = scenes.length > 0 && scenes.every(s => s.state === "done");
  const runScene = async (): Promise<{ summary?: SummaryResult; error?: string }> => {
    try { return { summary: await generateSceneSummary(repo, llm, scriptId, scene.id, branchId) }; }
    catch (e) { return { error: "场末摘要生成失败：" + String((e as Error).message || e) }; }
  };
  const runChapter = async (): Promise<{ summary?: SummaryResult; error?: string }> => {
    try { return { summary: await generateChapterSummary(repo, llm, scriptId, scene.chapterId, branchId) }; }
    catch (e) { return { error: "章末摘要生成失败：" + String((e as Error).message || e) }; }
  };
  // 两段摘要的输入都来自当前分支回合正文，互不读取对方结果；并行可把章末串行等待降为 max(场, 章)。
  const [sceneRes, chapterRes] = await Promise.all([runScene(), needChapter ? runChapter() : Promise.resolve({} as { summary?: SummaryResult; error?: string })]);
  if (sceneRes.summary) out.summary = sceneRes.summary;
  if (sceneRes.error) out.errors.push(sceneRes.error);
  if (chapterRes.summary) out.chapterSummary = chapterRes.summary;
  if (chapterRes.error) out.errors.push(chapterRes.error);
  return out;
}

/** M3-7：供第一人称回顾使用的「玩家可知」素材——仅公开回合正文 + 当前玩家角色已知事实 / 未结线索标题 / 自身目标·携带·关系。不读取线索 note、未公开事实或他人状态。 */
function recapKnownContext(repo: Repo, scriptId: string, branchId: string, playerId: string, names: Record<string, string>): string {
  const state = repo.stateAt(branchId, Infinity);
  const ps = state.characters[playerId];
  const facts = (ps ? ps.knows : []).map(id => state.facts[id] ? state.facts[id]!.content : id).filter(Boolean);
  const openThreads = repo.listThreads(scriptId).filter(t => { const stNow = state.threads[t.id]?.status || t.status; return stNow === "open" || stNow === "advanced"; }).map(t => t.title);
  const rels = ps ? ps.relationships.map(r => (names[r.target] || r.target) + "：" + r.stance + "，信任 " + (r.trust > 0 ? "+" : "") + r.trust).join("；") : "";
  return [
    "【玩家角色】" + (names[playerId] || playerId),
    "【你已知的事实】" + (facts.join("；") || "（暂无）"),
    "【未结线索】" + (openThreads.join("；") || "（暂无）"),
    ps && ps.goals.length ? "【你的目标】" + ps.goals.join("；") : "",
    ps && ps.inventory.length ? "【你的携带】" + ps.inventory.join("；") : "",
    rels ? "【你与他人的当前关系】" + rels : "",
  ].filter(Boolean).join("\n");
}
function requirePlayer(repo: Repo, scriptId: string, playerId: string): { script: NonNullable<ReturnType<Repo["getScript"]>>; name: string } {
  const script = repo.getScript(scriptId); if (!script) throw new Error("剧本不存在：" + scriptId);
  const chars = repo.listCharacters(scriptId);
  if (!playerId || !chars.some(c => c.id === playerId)) throw new Error("需要先设置「我的角色」才能生成第一人称回顾");
  return { script, name: chars.find(c => c.id === playerId)!.name };
}

/** M3-7 场末第一人称回顾：仅在本场结束后生成 / 重生成（覆盖 recap:<playerId>，与 M2 摘要共用回合 / 事件区间）。 */
export async function generateSceneRecap(repo: Repo, llm: LLMAdapter, scriptId: string, sceneId: string, playerId: string, branchId?: string): Promise<SummaryResult> {
  const { script } = requirePlayer(repo, scriptId, playerId);
  const scene = repo.getScene(scriptId, sceneId); if (!scene) throw new Error("场次不存在：" + sceneId);
  if (scene.state !== "done") throw new Error("本场尚未结束，不能生成场末回顾");
  if (!llm.performSummary) throw new Error("当前模型适配器不支持摘要生成");
  const branch = branchId ? repo.getBranch(branchId) : repo.getMainBranch(scriptId); if (!branch) throw new Error("分支不存在");
  if (branch.scriptId !== scriptId) throw new Error("分支不属于该剧本");
  const turns = usableTurns(repo, branch.id, sceneId);
  if (!turns.length) throw new Error("本场还没有可用回合，无法生成第一人称回顾");
  const names: Record<string, string> = {}; for (const c of repo.listCharacters(scriptId)) names[c.id] = c.name;
  const inputText = clipForSummary("【本场回顾素材·仅玩家可知信息】\n" + renderTurnText(turns, names) + "\n\n" + recapKnownContext(repo, scriptId, branch.id, playerId, names));
  const res = await llm.performSummary({ script, kind: "recap", title: "场末回顾 · " + scene.title, goal: scene.goal, inputText });
  const text = cleanSummary(res.text); if (!text) throw new Error("第一人称回顾为空");
  const meta = repo.saveSummary(scriptId, { scope: "scene", refId: sceneId, kind: "recap:" + playerId, text, ...rangeOfTurns(turns), model: summaryModelName(repo) });
  return { text, meta };
}

/** M3-7 章末第一人称回顾：仅在本章结束后（chapter.state=done 或本章所有场次都已结束）生成；只用公开回合正文 + 玩家可知素材，与 M2 摘要共用区间。 */
export async function generateChapterRecap(repo: Repo, llm: LLMAdapter, scriptId: string, chapterId: string, playerId: string, branchId?: string): Promise<SummaryResult> {
  const { script } = requirePlayer(repo, scriptId, playerId);
  const chapter = repo.listChapters(scriptId).find(c => c.id === chapterId); if (!chapter) throw new Error("章不存在：" + chapterId);
  const chapterScenes = repo.listScenes(scriptId).filter(s => s.chapterId === chapterId);
  const ended = chapter.state === "done" || (chapterScenes.length > 0 && chapterScenes.every(s => s.state === "done"));
  if (!ended) throw new Error("本章尚未结束，不能生成章末回顾");
  if (!llm.performSummary) throw new Error("当前模型适配器不支持摘要生成");
  const branch = branchId ? repo.getBranch(branchId) : repo.getMainBranch(scriptId); if (!branch) throw new Error("分支不存在");
  if (branch.scriptId !== scriptId) throw new Error("分支不属于该剧本");
  const names: Record<string, string> = {}; for (const c of repo.listCharacters(scriptId)) names[c.id] = c.name;
  const parts: string[] = []; const allTurns: TurnRecord[] = [];
  for (const sc of chapterScenes) {
    const turns = usableTurns(repo, branch.id, sc.id); allTurns.push(...turns);
    if (turns.length) parts.push("【场次：" + sc.title + "】\n" + renderTurnText(turns, names));
  }
  if (!allTurns.length) throw new Error("本章还没有可用回合，无法生成第一人称回顾");
  const inputText = clipForSummary("【本章回顾素材·仅玩家可知信息】\n" + parts.join("\n\n") + "\n\n" + recapKnownContext(repo, scriptId, branch.id, playerId, names));
  const res = await llm.performSummary({ script, kind: "recap", title: chapter.title, goal: [chapter.goal, chapter.synopsis].filter(Boolean).join("｜"), inputText });
  const text = cleanSummary(res.text); if (!text) throw new Error("第一人称回顾为空");
  const meta = repo.saveSummary(scriptId, { scope: "chapter", refId: chapterId, kind: "recap:" + playerId, text, ...rangeOfTurns(allTurns), model: summaryModelName(repo) });
  return { text, meta };
}
