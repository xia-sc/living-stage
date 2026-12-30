// M2 长程记忆：场末 / 章末摘要与前情压缩（走 summaryModel 档位）。摘要不替代事件与状态。
import { estimateTokens } from "../../engine/src/context.ts";
import type { SceneMeta, StageBlock, SummaryMeta, TurnRecord } from "../../engine/src/types.ts";
import { renderBlocks, type LLMAdapter } from "./llm.ts";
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
    const who = t.speaker === "director" ? "导演" : t.speaker === "narrator" ? "旁白" : (names[t.speaker] || t.speaker);
    return (t.input ? "【输入·" + who + "】" + t.input + "\n" : "") + renderBlocks(t.blocks as StageBlock[], names);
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
  s = s.replace(/^摘要[:：]\s*/u, "").trim();
  return s.slice(0, 1800);
}

/** 生成并保存一场的最终摘要（可重复调用 = 重生成，覆盖该场 final 摘要与来源区间）。 */
export async function generateSceneSummary(repo: Repo, llm: LLMAdapter, scriptId: string, sceneId: string, branchId?: string): Promise<SummaryResult> {
  const script = repo.getScript(scriptId); if (!script) throw new Error("剧本不存在：" + scriptId);
  const scene = repo.getScene(scriptId, sceneId); if (!scene) throw new Error("场次不存在：" + sceneId);
  if (!llm.performSummary) throw new Error("当前模型适配器不支持摘要生成");
  const branch = branchId ? repo.getBranch(branchId) : repo.getMainBranch(scriptId); if (!branch) throw new Error("分支不存在");
  const turns = usableTurns(repo, branch.id, sceneId);
  if (!turns.length) throw new Error("本场还没有可用回合，无法生成摘要");
  const names: Record<string, string> = {}; for (const c of repo.listCharacters(scriptId)) names[c.id] = c.name;
  const res = await llm.performSummary({ script, kind: "scene", title: scene.title, goal: scene.goal, inputText: clipForSummary(renderTurnText(turns, names)) });
  const text = cleanSummary(res.text); if (!text) throw new Error("摘要结果为空");
  const meta = repo.saveSummary(scriptId, { scope: "scene", refId: sceneId, kind: "final", text, ...rangeOfTurns(turns), model: summaryModelName(repo) });
  return { text, meta };
}

/** 生成并保存一章的最终摘要：优先用各场已生成的摘要，缺失则用该场可用回合正文；来源区间覆盖本章全部可用回合。 */
export async function generateChapterSummary(repo: Repo, llm: LLMAdapter, scriptId: string, chapterId: string, branchId?: string): Promise<SummaryResult> {
  const script = repo.getScript(scriptId); if (!script) throw new Error("剧本不存在：" + scriptId);
  const chapter = repo.listChapters(scriptId).find(c => c.id === chapterId); if (!chapter) throw new Error("章不存在：" + chapterId);
  if (!llm.performSummary) throw new Error("当前模型适配器不支持摘要生成");
  const branch = branchId ? repo.getBranch(branchId) : repo.getMainBranch(scriptId); if (!branch) throw new Error("分支不存在");
  const scenes = repo.listScenes(scriptId).filter(s => s.chapterId === chapterId);
  const names: Record<string, string> = {}; for (const c of repo.listCharacters(scriptId)) names[c.id] = c.name;
  const parts: string[] = []; const allTurns: TurnRecord[] = [];
  for (const sc of scenes) {
    const turns = usableTurns(repo, branch.id, sc.id); allTurns.push(...turns);
    const finalMeta = repo.getSummaryMeta(scriptId, "scene", sc.id, "final");
    const body = sc.summary && sc.summary.trim() && finalMeta ? sc.summary.trim() : (turns.length ? renderTurnText(turns, names) : (sc.summary || "").trim());
    if (body) parts.push("【场次：" + sc.title + "】\n" + body);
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

/** 场末自动摘要（best-effort）：先场摘要；若同章所有场都已结束，再生成章摘要。失败只记入 errors，不影响结束本场。 */
export async function maybeSummarizeAfterSceneEnd(repo: Repo, llm: LLMAdapter, scriptId: string, scene: SceneMeta, branchId?: string): Promise<SceneEndSummaries> {
  const out: SceneEndSummaries = { errors: [] };
  if (!llm.performSummary) return out;
  try { out.summary = await generateSceneSummary(repo, llm, scriptId, scene.id, branchId); } catch (e) { out.errors.push("场末摘要生成失败：" + String((e as Error).message || e)); }
  const scenes = repo.listScenes(scriptId).filter(s => s.chapterId === scene.chapterId);
  if (scenes.length && scenes.every(s => s.state === "done")) {
    try { out.chapterSummary = await generateChapterSummary(repo, llm, scriptId, scene.chapterId, branchId); } catch (e) { out.errors.push("章末摘要生成失败：" + String((e as Error).message || e)); }
  }
  return out;
}
