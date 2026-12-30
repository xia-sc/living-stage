// 单轮演出引擎：编译上下文 → 主调用演出 → 场记提取 → 确定性校验 → 落库事件 + diff。
import { applyOperations, diffOperations, type StateDiff, type WorldState } from "../../engine/src/state.ts";
import { buildContext, retrieveLore, type Budget } from "../../engine/src/context.ts";
import { validateOperations, validateStageBlocks, normalizeOperations, type ValidationError } from "../../engine/src/validate.ts";
import type { DeltaOperation, EventRecord, SceneMeta, StageBlock, TurnRecord } from "../../engine/src/types.ts";
import { ALLOWED_OPS, renderBlocks, type LLMAdapter, type ScribeRequest } from "./llm.ts";
import type { Repo } from "./repo.ts";

export interface RunTurnInput {
  scriptId: string; branchId?: string; sceneId: string; speaker: string; input: string;
  budget?: Partial<Budget>;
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
    const recent = turns.filter(t => t.sceneId === scene.id).slice(-12).map(t => ({ index: t.index, text: renderBlocks(t.blocks, characterNames) }));
    const lore = this.repo.listLore(scriptId);
    const threads = this.repo.listThreads(scriptId);
    const retrievedLore = retrieveLore(lore, scene, characterNames);
    const built = buildContext({
      script, chapter, scene, state, characters: state.characters, threads, recent,
      summaries: { chapter: chapter?.summary || undefined, previousScene: this.prevSceneSummary(scriptId, scene) },
      lore, retrievedLore, budget: input.budget,
    });

    const turnIndex = turns.length;
    const turnId = "turn-" + branchId.slice(-6) + "-" + (turnIndex + 1) + "-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 5);
    const made: TurnRecord = {
      id: turnId, scriptId, branchId, sceneId: scene.id, index: turnIndex, speaker: input.speaker, input: input.input,
      blocks: [], manifest: { ...built.manifest, systemText: built.systemText }, createdAt: new Date().toISOString(),
    };

    let stageRes: { blocks: StageBlock[]; raw?: string } | null = null;
    let stageErr = "";
    for (let attempt = 0; attempt < 2 && !stageRes; attempt++) {
      try {
        stageRes = await this.llm.performStage({
          script, scene, systemText: built.systemText, userInput: input.input, speaker: input.speaker,
          cast: scene.cast, characterNames, playerId,
        });
      } catch (e) { stageErr = String((e as Error).message || e); }
    }
    if (!stageRes) {
      made.blocks = [];
      this.repo.insertTurn(made, { status: "stage-failed", error: stageErr });
      return { turn: made, event: null, diff: [], context: built.manifest, status: "stage-failed", errors: [{ code: "stage-failed", message: stageErr }] };
    }
    const blockErrors = validateStageBlocks(state, scene.cast, stageRes.blocks, playerId ? [playerId] : []);
    made.blocks = stageRes.blocks;
    const turnText = renderBlocks(stageRes.blocks, characterNames).slice(0, 3000);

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
        opsRaw = normalizeOperations(scribe.operations);
        const val = validateOperations(state, opsRaw, { cast: scene.cast, turnText, source: "model" });
        if (val.ok) { scribeOk = true; scribeValErrors = []; break; }
        scribeValErrors = val.errors;
      } catch (e) { scribeError = String((e as Error).message || e); }
    }
    if (!scribeOk && scribeValErrors.length === 0) {
      this.repo.insertTurn(made, { status: "scribe-failed", error: scribeError });
      return { turn: made, event: null, diff: [], context: built.manifest, status: "scribe-failed", errors: [{ code: "scribe-failed", message: scribeError }], raw: { blocks: stageRes.raw, scribe: scribeError } };
    }
    const allErrors = [...blockErrors, ...scribeValErrors];
    if (allErrors.length > 0) {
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
