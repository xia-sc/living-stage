// 单轮演出引擎：编译上下文 → 主调用演出 → 场记提取 → 确定性校验 → 落库事件 + diff。
import { applyOperations, diffOperations, type StateDiff, type WorldState } from "../../engine/src/state.ts";
import { buildContext, retrieveLore, type Budget } from "../../engine/src/context.ts";
import { validateOperations, validateStageBlocks, normalizeOperations, type ValidationError } from "../../engine/src/validate.ts";
import type { DeltaOperation, EventRecord, SceneMeta, StageBlock, TurnRecord } from "../../engine/src/types.ts";
import { ALLOWED_OPS, extractStagePreview, renderBlocks, type LLMAdapter, type ScribeRequest, type TokenUsage } from "./llm.ts";
import { generateSceneMemory } from "./summaries.ts";
import type { Repo } from "./repo.ts";
import { getPersona } from "./persona.ts";
import { buildStrictCharacterSystem, getStrictMode } from "./strict.ts";

export interface RunTurnInput {
  scriptId: string; branchId?: string; sceneId: string; speaker: string; input: string;
  budget?: Partial<Budget>;
  /** M2-3：主演出流式草稿回调（仅展示，不落库；最终以整段 JSON 校验为准） */
  onStagePreview?: (preview: string) => void;
  /** M2-3：阶段提示（stage → strict → scribe） */
  onPhase?: (phase: "stage" | "strict" | "scribe") => void;
  /** M3 建议 1：我的视角（主演出不主动剧透未公开事实 / 线索 / 他人秘密；不影响事件与事实真源） */
  playerView?: boolean;
  /** 用户/测试可显式给出操作，跳过场记调用（例如用户手改状态走 applyUserOps） */
}

export interface RunTurnResult {
  turn: TurnRecord;
  event: EventRecord | null;
  diff: StateDiff[];
  context: { totalTokens: number; sections: { key: string; tokens: number }[]; dropped: unknown[] };
  status: "ok" | "stage-failed" | "scribe-failed" | "state-rejected";
  errors?: ValidationError[];
  raw?: { blocks?: string; scribe?: string };
}

const MAX_NEW_BIT_PER_SCENE = 3;
function sumUsage(a: TokenUsage | undefined, b: TokenUsage | undefined): TokenUsage | undefined { if (!b) return a; if (!a) return b; return { promptTokens: a.promptTokens + b.promptTokens, completionTokens: a.completionTokens + b.completionTokens, totalTokens: a.totalTokens + b.totalTokens }; }

export class TurnRunner {
  private repo: Repo;
  private llm: LLMAdapter;
  constructor(repo: Repo, llm: LLMAdapter) { this.repo = repo; this.llm = llm; }

  async runTurn(input: RunTurnInput): Promise<RunTurnResult> {
    const script = this.repo.getScript(input.scriptId);
    if (!script) throw new Error("剧本不存在：" + input.scriptId);
    const scriptId = script.id;
    const branch = input.branchId ? this.repo.getBranch(input.branchId) : this.repo.getMainBranch(scriptId);
    if (!branch) throw new Error("分支不存在：" + (input.branchId || ""));
    const branchId = branch.id;
    const scene = this.repo.getScene(scriptId, input.sceneId);
    if (!scene) throw new Error("场次不存在：" + input.sceneId);
    const state = this.repo.stateAt(branchId, Infinity);
    const chars = this.repo.listCharacters(scriptId);
    const characterNames: Record<string, string> = {};
    const characterProfiles: Record<string, unknown> = {};
    for (const c of chars) { characterNames[c.id] = c.name; characterProfiles[c.id] = c.profile; }
    const playerId = script.playerCharacterId && chars.some(c => c.id === script.playerCharacterId) ? script.playerCharacterId : undefined;
    const chapter = this.repo.listChapters(scriptId).find(ch => ch.id === scene.chapterId);
    const turns = this.repo.listTurns(branchId);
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

    // ---- M2 自动压缩：本场未覆盖回合超过窗口时，把较早回合增量压成前情摘要；失败回退旧的最近原文裁剪，不影响本轮 ----
    const RECENT_KEEP = 8; const UNCOVERED_LIMIT = 12;
    let memory = this.repo.getSceneMemory(scriptId, scene.id);
    const memTo0 = memory && memory.meta.toTurnId ? memory.meta.toTurnId : null;
    if (memory && memTo0 && !usableSceneTurns.some(t => t.id === memTo0)) memory = null;
    const memTo = memory && memory.meta.toTurnId ? memory.meta.toTurnId : null;
    let uncovered = memTo ? usableSceneTurns.slice(usableSceneTurns.findIndex(t => t.id === memTo) + 1) : usableSceneTurns;
    if (uncovered.length > UNCOVERED_LIMIT && this.llm.performSummary) {
      const oldUncovered = uncovered.slice(0, uncovered.length - RECENT_KEEP);
      const keep = uncovered.slice(uncovered.length - RECENT_KEEP);
      const prefixCount = usableSceneTurns.length - keep.length;
      if (oldUncovered.length > 0) {
        try {
          const mem = await generateSceneMemory(this.repo, this.llm, scriptId, scene, oldUncovered, usableSceneTurns.slice(0, prefixCount));
          if (mem) { memory = { text: mem.text, meta: mem.meta }; uncovered = keep; }
        } catch { /* 压缩失败保留旧逻辑，不让本轮失败 */ }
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
      lore, retrievedLore, budget: input.budget, persona,
    });
    // M3 建议 5：私密心声只在我的视角的主演出里作为「你心里知道」注入；不进入公开正文 / 场记 / 事件。
    const recentMonologues = playerId && input.playerView === true ? this.repo.listMonologues(scriptId, branchId, playerId).filter(m => m.sceneId === scene.id).slice(-3) : [];
    let systemText = built.systemText;
    if (recentMonologues.length) {
      const joined = recentMonologues.map(m => "- " + m.text).join("\n").slice(0, 280);
      systemText += "\n\n【你的心声（仅你可见，其他角色不可知）】\n" + joined + "\n以上是你的内心活动，不是公开台词：其他角色不知道，不得在旁白、对白或舞台说明中引用、转述，或据此让任何 NPC 知晓或改变行为；只可作为你的心境背景。";
    }

    if (strictMode) systemText += "\n\n【严格知识模式】本轮主演出只写旁白（narration）与舞台说明（action），不要输出任何 dialogue 块；各角色台词将由系统按角色各自独立的可知范围分别生成。";
    const turnIndex = turns.length;
    const turnId = "turn-" + branchId.slice(-6) + "-" + (turnIndex + 1) + "-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 5);
    const made: TurnRecord = {
      id: turnId, scriptId, branchId, sceneId: scene.id, index: turnIndex, speaker: input.speaker, input: input.input,
      blocks: [], manifest: { ...built.manifest, systemText, playerView: input.playerView === true, secondPerson: !!playerId && input.speaker === playerId, privateNoteCount: recentMonologues.length, strictKnowledge: strictMode }, createdAt: new Date().toISOString(),
    };

    let stageRes: { blocks: StageBlock[]; raw?: string; usage?: TokenUsage } | null = null;
    let stageErr = "";
    const usage: { stage?: TokenUsage; scribe?: TokenUsage; strict?: TokenUsage } = {};
    for (let attempt = 0; attempt < 2 && !stageRes; attempt++) {
      let raw = "";
      try {
        stageRes = await this.llm.performStage({
          script, scene, systemText, userInput: input.input, speaker: input.speaker,
          cast: scene.cast, characterNames, playerId, playerView: input.playerView === true,
        }, (chunk) => {
          raw += chunk;
          if (input.onStagePreview) input.onStagePreview(extractStagePreview(raw, characterNames));
        });
        if (stageRes.usage) usage.stage = stageRes.usage;
      } catch (e) { stageErr = String((e as Error).message || e); }
    }
    if (!stageRes) {
      made.blocks = [];
      (made.manifest as Record<string, unknown>).usage = usage;
      this.repo.insertTurn(made, { status: "stage-failed", error: stageErr });
      return { turn: made, event: null, diff: [], context: built.manifest, status: "stage-failed", errors: [{ code: "stage-failed", message: stageErr }] };
    }
    let mergedBlocks: StageBlock[] = stageRes.blocks;
    if (strictMode) {
      const merged: StageBlock[] = stageRes.blocks.filter(b => b.kind !== "dialogue");
      const results: { id: string; name: string; status: string; usage?: TokenUsage }[] = [];
      const eligibleIds = Array.from(new Set(scene.cast.filter(cid => cid !== playerId && (() => { const c = chars.find(x => x.id === cid); if (!c || c.lifecycle === "archived") return false; const cs = state.characters[cid]; return !!cs && cs.aliveStatus !== "dead" && cs.aliveStatus !== "missing" && cs.aliveStatus !== "unconscious"; })())));
      const recentText = recent.slice(-6).map(t => "#" + t.index + " " + t.text).join("\n").slice(0, 3000);
      input.onPhase?.("strict");
      for (const cid of eligibleIds) {
        const c = chars.find(x => x.id === cid)!; const cs = state.characters[cid];
        const knownFacts = (cs?.knows || []).map(fid => state.facts[fid]?.content || "").filter(Boolean).slice(0, 30);
        const strictSystem = buildStrictCharacterSystem({ script, scene, character: c, state: cs, knownFacts, recentText, castNames: scene.cast.map(id => characterNames[id] || id), locationName: locName });
        let got: { blocks: StageBlock[]; usage?: TokenUsage } | null = null;
        for (let attempt = 0; attempt < 2 && !got; attempt++) {
          try { got = await this.llm.performStage({ script, scene, systemText: strictSystem, userInput: input.input, speaker: input.speaker, cast: scene.cast, characterNames, playerId, playerView: input.playerView === true, strictCharacterId: cid }); } catch { /* retry once */ }
        }
        if (!got) { results.push({ id: cid, name: c.name, status: "failed" }); continue; }
        if (got.usage) usage.strict = sumUsage(usage.strict, got.usage);
        const lines = got.blocks.filter(b => b.kind === "dialogue" && (b as { characterId?: string }).characterId === cid && b.text && b.text.trim()).slice(0, 2);
        for (const l of lines) merged.push({ kind: "dialogue", characterId: cid, text: l.text.trim() });
        results.push({ id: cid, name: c.name, status: lines.length ? "spoke" : "silent", ...(got.usage ? { usage: got.usage } : {}) });
      }
      mergedBlocks = merged;
      (made.manifest as Record<string, unknown>).strictCharacters = results;
      (made.manifest as Record<string, unknown>).strictCalls = eligibleIds.length;
    }
    const blockErrors = validateStageBlocks(state, scene.cast, mergedBlocks, playerId ? [playerId] : []);
    made.blocks = mergedBlocks;
    input.onPhase?.("scribe");
    const turnText = renderBlocks(mergedBlocks, characterNames).slice(0, 3000);

    let scribeRaw: string | undefined = undefined;
    let scribeError = "";
    let opsRaw: unknown[] = [];
    let scribeValErrors: ValidationError[] = [];
    let scribeOk = false;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const req: ScribeRequest = { script, scene, state, characterNames, turnText, allowedOps: ALLOWED_OPS, playerId };
        const scribe = await this.llm.performScribe(req);
        scribeRaw = scribe.raw;
        if (scribe.usage) usage.scribe = scribe.usage;
        opsRaw = normalizeOperations(scribe.operations);
        const val = validateOperations(state, opsRaw, { cast: scene.cast, turnText, source: "model" });
        if (val.ok) { scribeOk = true; scribeValErrors = []; break; }
        scribeValErrors = val.errors;
      } catch (e) { scribeError = String((e as Error).message || e); }
    }
    if (!scribeOk && scribeValErrors.length === 0) {
      (made.manifest as Record<string, unknown>).usage = usage;
      this.repo.insertTurn(made, { status: "scribe-failed", error: scribeError });
      return { turn: made, event: null, diff: [], context: built.manifest, status: "scribe-failed", errors: [{ code: "scribe-failed", message: scribeError }], raw: { blocks: stageRes.raw, scribe: scribeError } };
    }
    const allErrors = [...blockErrors, ...scribeValErrors];
    if (allErrors.length > 0) {
      (made.manifest as Record<string, unknown>).usage = usage;
      this.repo.insertTurn(made, { status: "state-rejected", errors: allErrors });
      return { turn: made, event: null, diff: [], context: built.manifest, status: "state-rejected", errors: allErrors, raw: { blocks: stageRes.raw, scribe: scribeRaw } };
    }

    const validOps = opsRaw as DeltaOperation[];
    // 模型引入场次人物：仅场次级、唯一名/别名、每场最多 MAX_NEW_BIT_PER_SCENE；先建人物行（状态由事件引入）。
    type IntroOp = { characterId: string; name?: string; role?: string; purpose?: string; locationId: string };
    const modelIntros = validOps.filter(o => o.op.op === "introduceCharacter").map(o => o.op as IntroOp);
    if (modelIntros.length > 0) {
      const existing = this.repo.listCharacters(scriptId);
      const names = new Set<string>(existing.flatMap(c => [c.name, ...(c.aliases || [])].map(s => s.trim().toLowerCase())));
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
        this.repo.insertTurn(made, { status: "state-rejected", errors: introErrors });
        return { turn: made, event: null, diff: [], context: built.manifest, status: "state-rejected", errors: introErrors, raw: { blocks: stageRes.raw, scribe: scribeRaw } };
      }
      for (const intro of modelIntros) {
        this.repo.addCharacter(scriptId, { id: intro.characterId, name: String(intro.name).trim(), profile: { role: intro.role || "临时人物" }, tier: "bit", scope: "scene", scopeRef: scene.id, lifecycle: "active", purpose: intro.purpose || "" });
      }
    }
    const event = this.repo.appendEvent(branchId, turnId, "model", validOps.map((o, i) => ({ id: o.id || ("op-" + i), op: o.op, evidence: o.evidence })), undefined);
    if (modelIntros.length > 0) {
      const curScene = this.repo.getScene(scriptId, scene.id);
      if (curScene) {
        const cast = [...curScene.cast];
        for (const intro of modelIntros) if (!cast.includes(intro.characterId)) cast.push(intro.characterId);
        this.repo.updateSceneCast(scriptId, scene.id, cast);
      }
    }
    const before = state;
    const after = this.repo.stateAt(branchId, Infinity);
    const diff = diffOperations(before, after, event.operations, event.seq);
    (made.manifest as Record<string, unknown>).usage = usage;
    this.repo.insertTurn(made, { status: "ok", eventSeq: event.seq, diff });
    return { turn: made, event, diff, context: built.manifest, status: "ok" };
  }

  /** 用户手改状态：不调模型，直接按 user 来源校验并落库，可撤销。 */
  applyUserOps(scriptId: string, sceneId: string, ops: DeltaOperation[], branchId?: string): { event: EventRecord; diff: StateDiff[] } {
    const branch = branchId ? this.repo.getBranch(branchId) : this.repo.getMainBranch(scriptId);
    if (!branch) throw new Error("分支不存在");
    const scene = this.repo.getScene(scriptId, sceneId);
    if (!scene) throw new Error("场次不存在：" + sceneId);
    const state = this.repo.stateAt(branch.id, Infinity);
    const val = validateOperations(state, ops, { cast: scene.cast, turnText: "", source: "user" });
    if (!val.ok) throw Object.assign(new Error("用户操作非法"), { errors: val.errors });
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
