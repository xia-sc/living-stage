// 单轮演出引擎：编译上下文 → 主调用演出 → 场记提取 → 确定性校验 → 落库事件 + diff。
import { diffOperations, hydrateState, type StateDiff, type WorldState } from "../../engine/src/state.ts";
import { buildContext, retrieveLore, budgetForTotal, budgetOf, estimateTokens, DEFAULT_BUDGET, type Budget } from "../../engine/src/context.ts";
import { validateOperations, validateStageBlocks, normalizeOperations, sanitizeModelOperations, fillRecallLocation, type ValidationError } from "../../engine/src/validate.ts";
import type { CharacterMeta, DeltaOperation, EventRecord, SceneMeta, StageBlock, TurnInputPart, TurnRecord } from "../../engine/src/types.ts";
import { inTransaction } from "./db.ts";
import { ALLOWED_OPS, extractStagePreview, renderBlocks, type LLMAdapter, type ScribeRequest, type TokenUsage } from "./llm.ts";
import { generateSceneMemory } from "./summaries.ts";
import { RepoNotFoundError, RepoConflictError, type Repo } from "./repo.ts";
import { getPersona } from "./persona.ts";
import { buildStrictCharacterSystem, getStrictMode } from "./strict.ts";
import { getContextBudget } from "./settings.ts";
import { logEvent, classifyErrorKind } from "./logger.ts";
import { inputHasPlayerCharacter, inputTextFromParts, speakerFromInputParts } from "./input-parts.ts";

export interface RunTurnInput {
  scriptId: string; branchId?: string; sceneId: string; speaker: string; input: string;
  /** 多段输入（提供时以它为准；speaker / input 由各段派生） */
  inputParts?: TurnInputPart[];
  budget?: Partial<Budget>;
  /** M2-3：主演出流式草稿回调（仅展示，不落库；最终以整段 JSON 校验为准） */
  onStagePreview?: (preview: string) => void;
  /** M2-3：阶段提示（stage → strict → scribe） */
  onPhase?: (phase: "stage" | "strict" | "scribe") => void;
  /** M3 建议 1：我的视角（主演出不主动剧透未公开事实 / 线索 / 他人秘密；不影响事件与事实真源） */
  playerView?: boolean;
  /** 连接断开时的取消信号：中止在途 LLM，且不写入本回合 */
  signal?: AbortSignal;
  /** 原子重试：候选以该状态为基线（旧回合事件前状态）生成；失败不写库，成功后同一事务回滚旧事件并替换旧回合 */
  baseState?: WorldState;
  /** 生成上下文 / 可用回合历史时排除的回合 id（原子重试时排除被替换的旧回合） */
  excludeTurnId?: string;
  /** 原子重试标记：仅在成功时同一事务内回滚旧事件、标记旧回合 replaced、写入新回合；失败时不改动旧回合与旧状态、不写新回合 */
  retryOf?: { turnId: string; eventSeq: number | null };
  /** AI 开场：本场为空时由模型生成第一回合（input 留空；原始指令不写入回合正文） */
  opening?: boolean;
  /** 性能规划：严格模式角色单人调用的并发上限（默认 4） */
  strictConcurrency?: number;
  /** 性能规划：严格模式角色单人调用失败重试前的退避毫秒（默认 150；测试可传 0） */
  strictRetryDelayMs?: number;
}

export interface RunTurnResult {
  turn: TurnRecord;
  event: EventRecord | null;
  diff: StateDiff[];
  context: { budget: { total: number }; totalTokens: number; sections: { key: string; tokens: number }[]; dropped: unknown[] };
  status: "ok" | "stage-failed" | "scribe-failed" | "state-rejected";
  errors?: ValidationError[];
  raw?: { blocks?: string; scribe?: string };
  aborted?: boolean;
}

const MAX_NEW_BIT_PER_SCENE = 3;
/** AI 开场给主演出模型的隐藏指令：不写入回合 input，玩家可随后编辑正文。 */
export const OPENING_INSTRUCTION = "【AI 开场】这是本场的第一个回合。请根据剧本前提、场次卡与在场角色，写出本场开场：先用 1 段旁白建立时间、地点、氛围与当下情境，再让在场角色自然出现或开口，留下一个让玩家可以回应的钩子。控制在 2–4 个舞台块；不要替玩家角色（我的角色）发言、行动或做决定；不要一次推进过多剧情，不要写出场外的世界状态说明。";
const STRICT_CONCURRENCY_DEFAULT = 4;
const STRICT_RETRY_DELAY_MS = 150;
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
function sumUsage(a: TokenUsage | undefined, b: TokenUsage | undefined): TokenUsage | undefined {
  if (!b) return a; if (!a) return b;
  const addOptional = (x?: number, y?: number): number | undefined => (x === undefined && y === undefined ? undefined : (x ?? 0) + (y ?? 0));
  const cached = addOptional(a.cachedTokens, b.cachedTokens);
  const cacheWrite = addOptional(a.cacheWriteTokens, b.cacheWriteTokens);
  const reasoning = addOptional(a.reasoningTokens, b.reasoningTokens);
  return {
    promptTokens: a.promptTokens + b.promptTokens,
    completionTokens: a.completionTokens + b.completionTokens,
    totalTokens: a.totalTokens + b.totalTokens,
    ...(cached !== undefined ? { cachedTokens: cached } : {}),
    ...(cacheWrite !== undefined ? { cacheWriteTokens: cacheWrite } : {}),
    ...(reasoning !== undefined ? { reasoningTokens: reasoning } : {}),
  };
}

/** 用户操作校验失败（HTTP 400；不改变状态）。 */
export class OperationValidationError extends Error {
  errors: ValidationError[];
  constructor(errors: ValidationError[]) { super("用户操作非法"); this.name = "OperationValidationError"; this.errors = errors; }
}

/** 进程内 per-Repo 的异步互斥锁：同一剧本的回合/重试/重算/结束本场/回滚/ops 写路径串行化。 */
const scriptLocks = new WeakMap<object, Map<string, Promise<void>>>();
export async function withScriptLock<T>(repo: Repo, key: string, fn: () => Promise<T> | T): Promise<T> {
  let map = scriptLocks.get(repo);
  if (!map) { map = new Map(); scriptLocks.set(repo, map); }
  const prev = map.get(key) || Promise.resolve();
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => { release = r; });
  const tail = prev.then(() => gate);
  map.set(key, tail);
  await prev.catch(() => { /* ignore */ });
  try { return await fn(); }
  finally {
    release();
    if (map.get(key) === tail) map.delete(key);
  }
}

/** 严格知识模式下可单独调用主出演出的角色：在场、非玩家、未归档、状态非 dead/missing/unconscious。 */
export function strictCharacterCandidates(chars: CharacterMeta[], scene: SceneMeta, state: WorldState, playerId?: string): string[] {
  const out: string[] = []; const seen = new Set<string>();
  for (const cid of Array.isArray(scene.cast) ? scene.cast : []) {
    if (cid === playerId || seen.has(cid)) continue;
    const c = chars.find(x => x.id === cid);
    if (!c || c.lifecycle === "archived") continue;
    const cs = state.characters[cid];
    if (!cs) continue;
    if (cs.aliveStatus === "dead" || cs.aliveStatus === "missing" || cs.aliveStatus === "unconscious") continue;
    seen.add(cid); out.push(cid);
  }
  return out;
}

export class TurnRunner {
  private repo: Repo;
  private llm: LLMAdapter;
  constructor(repo: Repo, llm: LLMAdapter) { this.repo = repo; this.llm = llm; }

  async runTurn(input: RunTurnInput): Promise<RunTurnResult> {
    const startedAt = Date.now();
    try {
      const result = await this.runTurnInner(input);
      const m = result.turn.manifest as Record<string, unknown>;
      logEvent("turn_result", {
        scriptId: input.scriptId, branchId: result.turn.branchId, sceneId: result.turn.sceneId,
        turnId: result.turn.id, turnIndex: result.turn.index, status: result.status,
        errorCodes: (result.errors || []).map(e => e.code),
        usage: m.usage ?? null, timings: m.timings ?? null,
        budgetTotal: result.context.budget.total, contextTokens: result.context.totalTokens,
        droppedCount: result.context.dropped.length, durationMs: Date.now() - startedAt,
      });
      return result;
    } catch (e) {
      logEvent("turn_result", { scriptId: input.scriptId, sceneId: input.sceneId, status: "error", errorKind: classifyErrorKind(e), durationMs: Date.now() - startedAt });
      throw e;
    }
  }

  private async runTurnInner(input: RunTurnInput): Promise<RunTurnResult> {
    const turnStartedAt = Date.now();
    const script = this.repo.getScript(input.scriptId);
    if (!script) throw new RepoNotFoundError("剧本不存在：" + input.scriptId);
    const scriptId = script.id;
    const branch = input.branchId ? this.repo.getBranch(input.branchId) : this.repo.getMainBranch(scriptId);
    if (!branch) throw new RepoNotFoundError("分支不存在：" + (input.branchId || ""));
    if (branch.scriptId !== scriptId) throw new Error("分支不属于该剧本");
    const branchId = branch.id;
    const scene = this.repo.getScene(scriptId, input.sceneId);
    if (!scene) throw new RepoNotFoundError("场次不存在：" + input.sceneId);
    const state = input.baseState ? hydrateState(input.baseState) : this.repo.stateAt(branchId, Infinity);
    const chars = this.repo.listCharacters(scriptId);
    const characterNames: Record<string, string> = {};
    const characterProfiles: Record<string, unknown> = {};
    const characterInfo: Record<string, { name: string; aliases: string[]; lifecycle: string }> = {};
    for (const c of chars) { characterNames[c.id] = c.name; characterProfiles[c.id] = c.profile; characterInfo[c.id] = { name: c.name, aliases: c.aliases || [], lifecycle: c.lifecycle }; }
    const playerId = script.playerCharacterId && chars.some(c => c.id === script.playerCharacterId) ? script.playerCharacterId : undefined;
    const chapter = this.repo.listChapters(scriptId).find(ch => ch.id === scene.chapterId);
    const turnsAll = this.repo.listTurns(branchId);
    const isOpening = input.opening === true;
    if (isOpening && turnsAll.some(t => t.sceneId === scene.id)) throw new Error("本场已经开始，无法再生成开场");
    const inputParts = !isOpening && input.inputParts && input.inputParts.length ? input.inputParts : undefined;
    const turnSpeaker = isOpening ? "director" : (inputParts ? speakerFromInputParts(inputParts) : input.speaker);
    const turnInputRecorded = isOpening ? "" : (inputParts ? inputTextFromParts(inputParts) : input.input);
    const playerInInput = !!playerId && (turnSpeaker === playerId || inputHasPlayerCharacter(inputParts, playerId));
    const turnInputText = isOpening ? OPENING_INSTRUCTION : input.input;
    const turns = input.excludeTurnId ? turnsAll.filter(t => t.id !== input.excludeTurnId) : turnsAll;
    const lore = this.repo.listLore(scriptId);
    const threads = this.repo.listThreads(scriptId);
    const strictMode = getStrictMode(this.repo);
    const usableSceneTurns = turns.filter(t => t.sceneId === scene.id && ((((t.stateResult as { status?: string } | null)?.status) || "ok") === "ok"));
    // ---- M2 FTS5 设定检索：场次 / 地点 / 人物（含别名）文本 → bm25 排序；constant 设定始终保留，无命中回退旧关键词启发式 ----
    const locName = this.repo.listLocations(scriptId).find(l => l.id === scene.locationId)?.name || "";
    const queryTexts: string[] = [scene.title, locName, scene.goal, scene.mood, scene.time];
    for (const cid of scene.cast) {
      queryTexts.push(cid);
      if (characterNames[cid]) queryTexts.push(characterNames[cid]!);
      const c = chars.find(x => x.id === cid);
      if (c) { queryTexts.push(...(c.aliases || [])); if (c.purpose) queryTexts.push(c.purpose); }
    }
    const ftsHits = this.repo.searchLoreByFts(scriptId, queryTexts, 4);
    const constantLore = lore.filter(e => e.constant);
    const seenLore = new Set(constantLore.map(e => e.id));
    const mergedLore = [...constantLore, ...ftsHits.filter(e => !seenLore.has(e.id))];
    const retrievedLore = mergedLore.length ? mergedLore : retrieveLore(lore, scene, characterNames);

    // ---- 上下文预算：未显式传入 input.budget 时读取设置里的 contextBudget；分项按 budgetForTotal 缩放 ----
    const effectiveBudget: Budget = input.budget ? budgetOf(input.budget) : budgetForTotal(getContextBudget(this.repo));
    // ---- M2 自动压缩：本场未覆盖回合超过窗口时，把较早回合增量压成前情摘要；失败回退旧的最近原文裁剪，不影响本轮 ----
    // 压缩窗口随 recent 预算放大（默认 recent=1200 → keep 8 / limit 12），并设上限避免超大预算触发过长压缩调用
    const recentScale = Math.max(1, effectiveBudget.recent / DEFAULT_BUDGET.recent);
    const RECENT_KEEP = Math.min(200, Math.max(8, Math.round(8 * recentScale)));
    const UNCOVERED_LIMIT = Math.min(300, Math.max(12, Math.round(12 * recentScale)));
    let memory = this.repo.getSceneMemory(scriptId, scene.id);
    const memTo0 = memory && memory.meta.toTurnId ? memory.meta.toTurnId : null;
    if (memory && memTo0 && !usableSceneTurns.some(t => t.id === memTo0)) memory = null;
    const memTo = memory && memory.meta.toTurnId ? memory.meta.toTurnId : null;
    let uncovered = memTo ? usableSceneTurns.slice(usableSceneTurns.findIndex(t => t.id === memTo) + 1) : usableSceneTurns;
    if (uncovered.length > UNCOVERED_LIMIT && this.llm.performSummary && !input.signal?.aborted) {
      const oldUncovered = uncovered.slice(0, uncovered.length - RECENT_KEEP);
      const keep = uncovered.slice(uncovered.length - RECENT_KEEP);
      const prefixCount = usableSceneTurns.length - keep.length;
      if (oldUncovered.length > 0) {
        const compressStartedAt = Date.now();
        try {
          const mem = await generateSceneMemory(this.repo, this.llm, scriptId, scene, oldUncovered, usableSceneTurns.slice(0, prefixCount));
          if (mem) {
            memory = { text: mem.text, meta: mem.meta }; uncovered = keep;
            logEvent("scene_memory_compress", {
              scriptId, branchId, sceneId: scene.id, ok: true, compressedTurns: oldUncovered.length, keptTurns: keep.length,
              memoryTokens: estimateTokens(mem.text), durationMs: Date.now() - compressStartedAt,
            });
          } else {
            logEvent("scene_memory_compress", { scriptId, branchId, sceneId: scene.id, ok: false, errorKind: "empty", compressedTurns: oldUncovered.length, keptTurns: keep.length, durationMs: Date.now() - compressStartedAt });
          }
        } catch (e) {
          logEvent("scene_memory_compress", { scriptId, branchId, sceneId: scene.id, ok: false, errorKind: classifyErrorKind(e), compressedTurns: oldUncovered.length, keptTurns: keep.length, durationMs: Date.now() - compressStartedAt });
          /* 压缩失败保留旧逻辑，不让本轮失败 */
        }
      }
    }
    const coveredTo = memory && memory.meta.toTurnId ? memory.meta.toTurnId : null;
    const coveredIdx = coveredTo ? usableSceneTurns.findIndex(t => t.id === coveredTo) : -1;
    const recentForContext = coveredIdx >= 0 ? usableSceneTurns.slice(coveredIdx + 1) : usableSceneTurns.slice(-12);
    const recent = recentForContext.map(t => ({ index: t.index, text: renderBlocks(t.blocks, characterNames) }));
    const persona = getPersona(this.repo);
    const built = buildContext({
      script, chapter, scene, state, characters: state.characters, threads, recent,
      summaries: { chapter: chapter?.summary || undefined, previousScene: this.prevSceneSummary(scriptId, scene), sceneMemory: memory?.text || undefined },
      lore, retrievedLore, budget: effectiveBudget, persona,
      characterNames,
    });
    logEvent("context_build", {
      scriptId, branchId, sceneId: scene.id, turnIndex: turnsAll.length,
      budgetTotal: built.manifest.budget.total, budget: built.manifest.budget,
      totalTokens: built.totalTokens, sections: built.manifest.sections,
      recentTurns: recent.length, sceneTurns: usableSceneTurns.length,
      memoryTokens: memory?.text ? estimateTokens(memory.text) : 0,
      droppedCount: built.dropped.length, dropped: built.dropped.map(d => d.what).slice(0, 20),
    });
    // M3 建议 5：私密心声只在我的视角的主演出里作为「你心里知道」注入；不进入公开正文 / 场记 / 事件。
    const recentMonologues = playerId && input.playerView === true ? this.repo.listMonologues(scriptId, branchId, playerId).filter(m => m.sceneId === scene.id).slice(-3) : [];
    let systemText = built.systemText;
    if (recentMonologues.length) {
      const joined = recentMonologues.map(m => "- " + m.text).join("\n").slice(0, 280);
      systemText += "\n\n【你的心声（仅你可见，其他角色不可知）】\n" + joined + "\n以上是你的内心活动，不是公开台词：其他角色不知道，不得在旁白、对白或舞台说明中引用、转述，或据此让任何 NPC 知晓或改变行为；只可作为你的心境背景。";
    }

    if (strictMode) systemText += "\n\n【严格知识模式】本轮主演出只写旁白（narration）与舞台说明（action），不要输出任何 dialogue 块；各角色台词将由系统按角色各自独立的可知范围分别生成。";
    const turnIndex = turnsAll.length;
    const turnId = "turn-" + branchId.slice(-6) + "-" + (turnIndex + 1) + "-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 5);
    const made: TurnRecord = {
      id: turnId, scriptId, branchId, sceneId: scene.id, index: turnIndex, speaker: turnSpeaker, input: turnInputRecorded,
      ...(inputParts ? { inputParts } : {}),
      blocks: [], manifest: { ...built.manifest, systemText, playerView: input.playerView === true, secondPerson: playerInInput, privateNoteCount: recentMonologues.length, strictKnowledge: strictMode, opening: isOpening }, createdAt: new Date().toISOString(),
    };
    const usage: { stage?: TokenUsage; scribe?: TokenUsage; strict?: TokenUsage } = {};
    const timings: { stageMs?: number; firstTokenMs?: number; strictMs?: number; scribeMs?: number; totalMs?: number } = {};
    let stageStartAt = 0; let stageEndAt = 0; let firstTokenAt = 0; let strictStartAt = 0; let strictEndAt = 0; let scribeStartAt = 0; let scribeEndAt = 0;
    const syncTimings = () => {
      const now = Date.now();
      if (stageStartAt) { timings.stageMs = (stageEndAt || now) - stageStartAt; if (firstTokenAt) timings.firstTokenMs = firstTokenAt - stageStartAt; }
      if (strictStartAt) timings.strictMs = (strictEndAt || now) - strictStartAt;
      if (scribeStartAt) timings.scribeMs = (scribeEndAt || now) - scribeStartAt;
      timings.totalMs = now - turnStartedAt;
      (made.manifest as Record<string, unknown>).timings = timings;
    };
    const setUsage = () => { (made.manifest as Record<string, unknown>).usage = usage; syncTimings(); };
    const aborted = () => !!input.signal?.aborted;
    const abortedResult = (): RunTurnResult => ({ turn: made, event: null, diff: [], context: built.manifest as RunTurnResult["context"], status: "stage-failed", errors: [{ code: "aborted", message: "连接已断开，已中止本轮" }], aborted: true });
    const persistFailure = !input.retryOf;

    // 严格知识模式的各角色对白与主演出互不依赖：并发发起（结果仍按 eligibleIds / cast 顺序合并），减少串行等待。
    type StrictOutcome = { id: string; name: string; status: string; usage?: TokenUsage; lines: { kind: "dialogue"; characterId: string; text: string }[] };
    let strictPromise: Promise<StrictOutcome[]> | null = null;
    let strictEligibleIds: string[] = [];
    if (strictMode) {
      strictEligibleIds = strictCharacterCandidates(chars, scene, state, playerId);
      const strictRecentText = recent.slice(-6).map(t => "#" + t.index + " " + t.text).join("\n").slice(0, 3000);
      const strictRetryDelayMs = Math.max(0, input.strictRetryDelayMs ?? STRICT_RETRY_DELAY_MS);
      const strictConcurrency = Math.max(1, Math.floor(input.strictConcurrency ?? STRICT_CONCURRENCY_DEFAULT));
      strictStartAt = Date.now();
      if (!strictEligibleIds.length) {
        strictPromise = Promise.resolve([]);
      } else {
        const outcomes: (StrictOutcome | undefined)[] = new Array(strictEligibleIds.length);
        let nextIdx = 0;
        const runOne = async (cid: string): Promise<StrictOutcome> => {
          const c = chars.find(x => x.id === cid)!; const cs = state.characters[cid];
          const knownFacts = (cs?.knows || []).map(fid => state.facts[fid]?.content || "").filter(Boolean).slice(0, 30);
          const strictSystem = buildStrictCharacterSystem({ script, scene, character: c, state: cs, knownFacts, recentText: strictRecentText, castNames: scene.cast.map(id => characterNames[id] || id), locationName: locName });
          let got: { blocks: StageBlock[]; usage?: TokenUsage } | null = null;
          for (let attempt = 0; attempt < 2 && !got; attempt++) {
            if (aborted()) break;
            try { got = await this.llm.performStage({ script, scene, systemText: strictSystem, userInput: turnInputText, inputParts, speaker: turnSpeaker, cast: scene.cast, characterNames, playerId, playerView: input.playerView === true, strictCharacterId: cid, signal: input.signal }); }
            catch { if (aborted()) break; if (attempt === 0 && strictRetryDelayMs > 0) await sleep(strictRetryDelayMs); /* retry once */ }
          }
          if (!got) return { id: cid, name: c.name, status: "failed", lines: [] };
          const lines = got.blocks.filter(b => b.kind === "dialogue" && (b as { characterId?: string }).characterId === cid && b.text && b.text.trim()).slice(0, 2).map(l => ({ kind: "dialogue" as const, characterId: cid, text: l.text.trim() }));
          return { id: cid, name: c.name, status: lines.length ? "spoke" : "silent", lines, ...(got.usage ? { usage: got.usage } : {}) };
        };
        strictPromise = (async () => {
          const worker = async () => {
            while (true) {
              const idx = nextIdx++;
              if (idx >= strictEligibleIds.length) return;
              outcomes[idx] = await runOne(strictEligibleIds[idx]!);
            }
          };
          const workers = Array.from({ length: Math.min(strictConcurrency, strictEligibleIds.length) }, () => worker());
          await Promise.all(workers);
          return outcomes.filter((x): x is StrictOutcome => !!x);
        })();
      }
      void strictPromise.catch(() => { /* 主流程 await 时处理 */ });
    }

    let stageRes: { blocks: StageBlock[]; raw?: string; usage?: TokenUsage } | null = null;
    let stageErr = "";
    let stageRaw = "";
    let lastPreviewAt = 0; let lastPreviewText = "";
    stageStartAt = Date.now();
    for (let attempt = 0; attempt < 2 && !stageRes; attempt++) {
      if (aborted()) break;
      let raw = "";
      try {
        stageRes = await this.llm.performStage({
          script, scene, systemText, userInput: turnInputText, inputParts, speaker: turnSpeaker,
          cast: scene.cast, characterNames, playerId, playerView: input.playerView === true, signal: input.signal,
        }, (chunk) => {
          raw += chunk;
          if (!firstTokenAt && String(chunk).trim()) firstTokenAt = Date.now();
          // 预览提取节流（≥40ms 一次）：每个分片对完整 raw 重跑正则的 O(n²) 成本过高；最终完成后补发一次完整预览。
          const now = Date.now();
          if (input.onStagePreview && now - lastPreviewAt >= 40) {
            lastPreviewAt = now;
            const preview = extractStagePreview(raw, characterNames);
            if (preview !== lastPreviewText) { lastPreviewText = preview; input.onStagePreview(preview); }
          }
        });
        if (stageRes.usage) usage.stage = stageRes.usage;
        stageRaw = raw || stageRes.raw || "";
      } catch (e) { if (aborted()) break; stageErr = String((e as Error)?.message || e); }
    }
    stageEndAt = Date.now();
    if (aborted()) { if (strictPromise) { await strictPromise.catch(() => []); strictEndAt = Date.now(); } setUsage(); return abortedResult(); }
    if (!stageRes) {
      if (strictPromise) { await strictPromise.catch(() => []); strictEndAt = Date.now(); }
      made.blocks = [];
      setUsage();
      if (persistFailure) this.repo.insertTurn(made, { status: "stage-failed", error: stageErr });
      return { turn: made, event: null, diff: [], context: built.manifest, status: "stage-failed", errors: [{ code: "stage-failed", message: stageErr }] };
    }
    if (input.onStagePreview && stageRaw) {
      const preview = extractStagePreview(stageRaw, characterNames);
      if (preview && preview !== lastPreviewText) { lastPreviewText = preview; input.onStagePreview(preview); }
    }
    let mergedBlocks: StageBlock[] = stageRes.blocks;
    if (strictMode && strictPromise) {
      const merged: StageBlock[] = stageRes.blocks.filter(b => b.kind !== "dialogue");
      input.onPhase?.("strict");
      const outcomes = await strictPromise;
      strictEndAt = Date.now();
      if (aborted()) { setUsage(); return abortedResult(); }
      const results: { id: string; name: string; status: string; usage?: TokenUsage }[] = [];
      for (const o of outcomes) {
        if (o.usage) usage.strict = sumUsage(usage.strict, o.usage);
        for (const l of o.lines) merged.push(l);
        results.push({ id: o.id, name: o.name, status: o.status, ...(o.usage ? { usage: o.usage } : {}) });
      }
      mergedBlocks = merged;
      (made.manifest as Record<string, unknown>).strictCharacters = results;
      (made.manifest as Record<string, unknown>).strictCalls = strictEligibleIds.length;
    }
    const blockErrors = validateStageBlocks(state, scene.cast, mergedBlocks, playerId ? [playerId] : []);
    made.blocks = mergedBlocks;
    input.onPhase?.("scribe");
    if (aborted()) { setUsage(); return abortedResult(); }
    const turnText = renderBlocks(mergedBlocks, characterNames).slice(0, 3000);

    scribeStartAt = Date.now();
    let scribeRaw: string | undefined = undefined;
    let scribeError = "";
    let opsRaw: unknown[] = [];
    let scribeValErrors: ValidationError[] = [];
    let scribeOk = false;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (aborted()) break;
      try {
        const req: ScribeRequest = { script, scene, state, characterNames, characterInfo, turnText, allowedOps: ALLOWED_OPS, playerId, signal: input.signal };
        const scribe = await this.llm.performScribe(req);
        scribeRaw = scribe.raw;
        if (scribe.usage) usage.scribe = scribe.usage;
        // 模型多写的说明字段（如 evidence_note）先丢弃再交严格校验；不影响已知字段/证据/枚举校验。
        opsRaw = fillRecallLocation(sanitizeModelOperations(normalizeOperations(scribe.operations)), scene.locationId);
        const val = validateOperations(state, opsRaw, { cast: scene.cast, turnText, source: "model" });
        if (val.ok) { scribeOk = true; scribeValErrors = []; break; }
        scribeValErrors = val.errors;
      } catch (e) { if (aborted()) break; scribeError = String((e as Error)?.message || e); }
    }
    scribeEndAt = Date.now();
    if (aborted()) { setUsage(); return abortedResult(); }
    if (!scribeOk && scribeValErrors.length === 0) {
      setUsage();
      if (persistFailure) this.repo.insertTurn(made, { status: "scribe-failed", error: scribeError });
      return { turn: made, event: null, diff: [], context: built.manifest, status: "scribe-failed", errors: [{ code: "scribe-failed", message: scribeError }], raw: { blocks: stageRes.raw, scribe: scribeError } };
    }
    const allErrors = [...blockErrors, ...scribeValErrors];
    if (allErrors.length > 0) {
      setUsage();
      if (persistFailure) this.repo.insertTurn(made, { status: "state-rejected", errors: allErrors });
      return { turn: made, event: null, diff: [], context: built.manifest, status: "state-rejected", errors: allErrors, raw: { blocks: stageRes.raw, scribe: scribeRaw } };
    }

    const validOps = opsRaw as DeltaOperation[];
    // 模型引入场次人物：仅场次级、唯一名/别名、每场最多 MAX_NEW_BIT_PER_SCENE；先校验，提交事务内再建人物行（状态由事件引入）。
    type IntroOp = { characterId: string; name?: string; role?: string; purpose?: string; locationId: string };
    const modelIntros = validOps.filter(o => o.op.op === "introduceCharacter").map(o => o.op as IntroOp);
    type RecallOp = { characterId: string; locationId: string };
    const modelRecalls = validOps.filter(o => o.op.op === "recallCharacter").map(o => o.op as RecallOp);
    if (modelIntros.length > 0) {
      const existing = this.repo.listCharacters(scriptId);
      const names = new Set<string>(existing.flatMap(c => [c.name, ...(c.aliases || [])].map(s => String(s).trim().toLowerCase())));
      const ids = new Set<string>(existing.map(c => c.id));
      let sceneBits = existing.filter(c => c.tier === "bit" && c.scopeRef === scene.id).length;
      const introErrors: ValidationError[] = [];
      for (const intro of modelIntros) {
        const nm = String(intro.name || "").trim();
        if (!nm) { introErrors.push({ code: "invalid-character", message: "模型引入的场次人物需要 name" }); continue; }
        const key = nm.toLowerCase();
        if (names.has(key)) introErrors.push({ code: "duplicate-character", message: "人物名或别名已存在：" + nm });
        if (ids.has(intro.characterId)) introErrors.push({ code: "duplicate-character", message: "角色 id 已存在：" + intro.characterId });
        if (sceneBits + 1 > MAX_NEW_BIT_PER_SCENE) introErrors.push({ code: "introduce-limit", message: "本场新引入场次人物已达上限（" + MAX_NEW_BIT_PER_SCENE + "）：" + nm });
        names.add(key); ids.add(intro.characterId); sceneBits++;
      }
      if (introErrors.length > 0) {
        setUsage();
        if (persistFailure) this.repo.insertTurn(made, { status: "state-rejected", errors: introErrors });
        return { turn: made, event: null, diff: [], context: built.manifest, status: "state-rejected", errors: introErrors, raw: { blocks: stageRes.raw, scribe: scribeRaw } };
      }
    }
    if (aborted()) { setUsage(); return abortedResult(); }
    const beforeForDiff = input.retryOf && input.baseState ? hydrateState(input.baseState) : state;
    let event: EventRecord | null = null;
    let diff: StateDiff[] = [];
    inTransaction(this.repo.db, () => {
      if (input.retryOf) {
        const maxSeq = this.repo.maxEventSeq(branchId);
        if (input.retryOf.eventSeq !== null && maxSeq > input.retryOf.eventSeq) throw new RepoConflictError("回合之后已有新事件，无法重试");
        const oldTurn = this.repo.listTurns(branchId).find(t => t.id === input.retryOf!.turnId);
        if (!oldTurn) throw new RepoNotFoundError("旧回合不存在：" + input.retryOf.turnId);
        if (input.retryOf.eventSeq !== null) this.repo.rollback(branchId, input.retryOf.eventSeq - 1);
        const prevSr = oldTurn.stateResult && typeof oldTurn.stateResult === "object" ? oldTurn.stateResult as Record<string, unknown> : {};
        this.repo.updateTurnStateResult(oldTurn.id, { ...prevSr, status: "replaced" });
      }
      for (const intro of modelIntros) {
        this.repo.addCharacter(scriptId, { id: intro.characterId, name: String(intro.name).trim(), profile: { role: intro.role || "临时人物" }, tier: "bit", scope: "scene", scopeRef: scene.id, lifecycle: "active", purpose: intro.purpose || "" });
      }
      event = this.repo.appendEvent(branchId, turnId, "model", validOps.map((o, i) => ({ id: o.id || ("op-" + i), op: o.op, evidence: o.evidence })), undefined);
      if (modelIntros.length > 0 || modelRecalls.length > 0) {
        const curScene = this.repo.getScene(scriptId, scene.id);
        if (curScene) {
          const cast = [...curScene.cast];
          for (const intro of modelIntros) if (!cast.includes(intro.characterId)) cast.push(intro.characterId);
          for (const recall of modelRecalls) if (!cast.includes(recall.characterId)) cast.push(recall.characterId);
          if (cast.length !== curScene.cast.length) this.repo.updateSceneCast(scriptId, scene.id, cast);
        }
      }
      for (const recall of modelRecalls) {
        const c = this.repo.getCharacter(scriptId, recall.characterId);
        if (c && c.lifecycle !== "active") this.repo.updateCharacterMeta(scriptId, recall.characterId, { lifecycle: "active" });
      }
      setUsage();
      const after = this.repo.stateAt(branchId, Infinity);
      diff = diffOperations(beforeForDiff, after, (event as EventRecord).operations, (event as EventRecord).seq);
      this.repo.insertTurn(made, { status: "ok", eventSeq: (event as EventRecord).seq, diff });
    });
    return { turn: made, event, diff, context: built.manifest, status: "ok" };
  }

  /** 用户手改状态：不调模型，直接按 user 来源校验并落库，可撤销。 */
  applyUserOps(scriptId: string, sceneId: string, ops: DeltaOperation[], branchId?: string): { event: EventRecord; diff: StateDiff[] } {
    const script = this.repo.getScript(scriptId);
    if (!script) throw new RepoNotFoundError("剧本不存在：" + scriptId);
    const branch = branchId ? this.repo.getBranch(branchId) : this.repo.getMainBranch(scriptId);
    if (!branch) throw new RepoNotFoundError("分支不存在");
    if (branch.scriptId !== scriptId) throw new Error("分支不属于该剧本");
    const scene = this.repo.getScene(scriptId, sceneId);
    if (!scene) throw new RepoNotFoundError("场次不存在：" + sceneId);
    const state = this.repo.stateAt(branch.id, Infinity);
    const val = validateOperations(state, ops, { cast: scene.cast, turnText: "", source: "user" });
    if (!val.ok) throw new OperationValidationError(val.errors);
    const event = this.repo.appendEvent(branch.id, null, "user", ops, "user edit");
    const after = this.repo.stateAt(branch.id, Infinity);
    return { event, diff: diffOperations(state, after, event.operations, event.seq) };
  }

  private prevSceneSummary(scriptId: string, scene: SceneMeta): string | undefined {
    const scenes = this.repo.listScenes(scriptId);
    const prev = scenes.filter(s => s.state === "done" && s.order < scene.order).sort((a, b) => b.order - a.order)[0];
    return prev ? prev.summary || prev.title : undefined;
  }
}
