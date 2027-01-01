// M2-2 回合编辑：手动正文校验、swipe 备选生成、最新回合独立重算状态（不删历史，只追加事件）。
import { diffOperations, type StateDiff, type WorldState } from "../../engine/src/state.ts";
import { normalizeOperations, sanitizeModelOperations, validateOperations, validateStageBlocks, fillRecallLocation, type ValidationError } from "../../engine/src/validate.ts";
import type { DeltaOperation, EventRecord, SceneMeta, StageBlock, TurnRecord } from "../../engine/src/types.ts";
import { inTransaction } from "./db.ts";
import { ALLOWED_OPS, renderBlocks, type LLMAdapter } from "./llm.ts";
import { RepoConflictError, type Repo } from "./repo.ts";
import { strictCharacterCandidates } from "./engine.ts";
import { buildStrictCharacterSystem, getStrictMode } from "./strict.ts";

export interface SwipeOutcome { ok: boolean; blocks?: StageBlock[]; errors?: ValidationError[]; message?: string }
export interface RecomputeOk { ok: true; turn: TurnRecord; event: EventRecord; diff: StateDiff[] }
export interface RecomputeFail { ok: false; status: number; errors: ValidationError[]; message: string }

export function playerIdFor(repo: Repo, scriptId: string): string | undefined {
  const script = repo.getScript(scriptId);
  if (!script || !script.playerCharacterId) return undefined;
  return repo.listCharacters(scriptId).some(c => c.id === script.playerCharacterId) ? script.playerCharacterId : undefined;
}

/** 规范化手动编辑的舞台块（kind 白名单、对白必须带 characterId、正文非空）。 */
export function normalizeEditedBlocks(raw: unknown): { blocks: StageBlock[]; errors: ValidationError[] } {
  const errors: ValidationError[] = [];
  if (!Array.isArray(raw)) return { blocks: [], errors: [{ code: "invalid-blocks", message: "blocks 必须是舞台块数组" }] };
  const blocks: StageBlock[] = [];
  raw.forEach((x, i) => {
    if (!x || typeof x !== "object") { errors.push({ code: "invalid-block", message: "第 " + (i + 1) + " 块不是对象", index: i }); return; }
    const o = x as Record<string, unknown>;
    const text = typeof o.text === "string" ? o.text.trim() : "";
    if (!text) { errors.push({ code: "empty-block", message: "第 " + (i + 1) + " 块正文为空", index: i }); return; }
    if (o.kind === "narration" || o.kind === "action") { blocks.push({ kind: o.kind, text }); return; }
    if (o.kind === "dialogue") {
      const cid = typeof o.characterId === "string" ? o.characterId.trim() : "";
      if (!cid) { errors.push({ code: "dialogue-needs-character", message: "第 " + (i + 1) + " 块对白缺少 characterId", index: i }); return; }
      blocks.push({ kind: "dialogue", characterId: cid, text }); return;
    }
    errors.push({ code: "invalid-kind", message: "第 " + (i + 1) + " 块 kind 必须是 narration / dialogue / action", index: i });
  });
  if (!blocks.length && !errors.length) errors.push({ code: "empty-blocks", message: "至少保留一个舞台块" });
  if (blocks.length > 60) errors.push({ code: "too-many-blocks", message: "舞台块过多（最多 60 块）" });
  return { blocks, errors };
}

/** 回合开始前的状态投影：有事件序号则取该事件前（seq-1），拒绝 / 未落事件则取当前状态。 */
export function stateBeforeTurn(repo: Repo, branchId: string, turn: TurnRecord): WorldState {
  const sr = turn.stateResult as { status?: string; eventSeq?: number } | null | undefined;
  const seq = sr && typeof sr.eventSeq === "number" && Number.isFinite(sr.eventSeq) ? sr.eventSeq : null;
  return repo.stateAt(branchId, seq === null ? Infinity : seq - 1);
}

export function validateEditedTurnBlocks(repo: Repo, scriptId: string, branchId: string, turn: TurnRecord, raw: unknown): { blocks: StageBlock[]; scene: SceneMeta | null; errors: ValidationError[]; stateBefore: WorldState; playerId?: string } {
  const scene = repo.getScene(scriptId, turn.sceneId);
  const norm = normalizeEditedBlocks(raw);
  const errors = [...norm.errors];
  const playerId = playerIdFor(repo, scriptId);
  if (!scene) {
    errors.push({ code: "scene-missing", message: "回合所属场次不存在" });
    return { blocks: norm.blocks, scene: null, errors, stateBefore: repo.stateAt(branchId, Infinity), playerId };
  }
  const stateBefore = stateBeforeTurn(repo, branchId, turn);
  if (!norm.errors.length) errors.push(...validateStageBlocks(stateBefore, scene.cast, norm.blocks, playerId ? [playerId] : []));
  return { blocks: norm.blocks, scene, errors, stateBefore, playerId };
}

/** 生成 swipe 备选：复用原回合上下文与输入，要求另一种舞台演出；只校验，不改状态。strict 模式下主演出只写旁白/动作，各角色对白按各自可知范围单独生成。 */
export async function generateSwipeBlocks(repo: Repo, llm: LLMAdapter, scriptId: string, branchId: string, turnId: string): Promise<SwipeOutcome> {
  const script = repo.getScript(scriptId); if (!script) return { ok: false, message: "剧本不存在" };
  const turn = repo.listTurns(branchId).find(t => t.id === turnId);
  if (!turn) return { ok: false, message: "回合不存在", errors: [{ code: "turn-missing", message: "回合不存在" }] };
  const scene = repo.getScene(scriptId, turn.sceneId);
  if (!scene) return { ok: false, message: "场次不存在", errors: [{ code: "scene-missing", message: "场次不存在" }] };
  const manifest = (turn.manifest || {}) as { systemText?: string };
  if (!manifest.systemText) return { ok: false, message: "缺少原回合上下文，无法生成备选", errors: [{ code: "missing-context", message: "缺少原回合上下文" }] };
  const stateBefore = stateBeforeTurn(repo, branchId, turn);
  const playerId = playerIdFor(repo, scriptId);
  const names: Record<string, string> = {}; for (const c of repo.listCharacters(scriptId)) names[c.id] = c.name;
  const strictMode = getStrictMode(repo);
  const swipeSuffix = "\n\n【备选生成 · swipe】请为同一轮输入写另一种舞台演出（备选版本）：人物、场景与已知事实保持一致，但措辞、节奏或表现方式不同；不要新增或改动状态事件；只输出舞台块 JSON，格式同前。";
  let lastErrors: ValidationError[] = []; let lastMsg = "备选生成失败";
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      if (!strictMode) {
        const res = await llm.performStage({ script, scene, systemText: manifest.systemText + swipeSuffix, userInput: turn.input, inputParts: turn.inputParts, speaker: turn.speaker, cast: scene.cast, characterNames: names, playerId });
        const val = validateStageBlocks(stateBefore, scene.cast, res.blocks, playerId ? [playerId] : []);
        if (val.length === 0 && res.blocks.length > 0) return { ok: true, blocks: res.blocks };
        lastErrors = val; lastMsg = val.length ? val.map(e => e.message).join("；") : "演出结果为空";
        continue;
      }
      const chars = repo.listCharacters(scriptId);
      const mainSys = manifest.systemText + swipeSuffix + "\n\n【严格知识模式】备选主演出只写旁白（narration）与动作（action），不要输出任何 dialogue 块；各角色台词将按各角色可知范围分别生成。";
      const mainRes = await llm.performStage({ script, scene, systemText: mainSys, userInput: turn.input, inputParts: turn.inputParts, speaker: turn.speaker, cast: scene.cast, characterNames: names, playerId });
      const merged: StageBlock[] = (mainRes.blocks || []).filter(b => b.kind !== "dialogue");
      const recentTurns = repo.listTurns(branchId).filter(t => t.sceneId === scene.id && t.index < turn.index && ((((t.stateResult as { status?: string } | null)?.status) || "ok") === "ok"));
      const recentText = recentTurns.slice(-6).map(t => "#" + t.index + " " + renderBlocks(t.blocks, names)).join("\n").slice(0, 3000);
      const castNames = scene.cast.map(id => names[id] || id);
      const locationName = repo.listLocations(scriptId).find(l => l.id === scene.locationId)?.name || "";
      for (const cid of strictCharacterCandidates(chars, scene, stateBefore, playerId)) {
        const c = chars.find(x => x.id === cid)!; const cs = stateBefore.characters[cid];
        const knownFacts = (cs?.knows || []).map(fid => stateBefore.facts[fid]?.content || "").filter(Boolean).slice(0, 30);
        const strictSystem = buildStrictCharacterSystem({ script, scene, character: c, state: cs, knownFacts, recentText, castNames, locationName })
          + "\n\n【备选生成 · swipe】请为同一轮输入写另一种对白表达（备选版本）：保持身份、已知事实与处境一致，只换措辞或侧重点；只输出该角色一句 dialogue JSON（≤80 字），不适合开口可输出 {\"blocks\":[]}。";
        let got: { blocks: StageBlock[] } | null = null;
        for (let a2 = 0; a2 < 2 && !got; a2++) {
          try { got = await llm.performStage({ script, scene, systemText: strictSystem, userInput: turn.input, inputParts: turn.inputParts, speaker: turn.speaker, cast: scene.cast, characterNames: names, playerId, strictCharacterId: cid }); } catch { /* retry once */ }
        }
        if (!got) continue;
        const lines = got.blocks.filter(b => b.kind === "dialogue" && (b as { characterId?: string }).characterId === cid && b.text && b.text.trim()).slice(0, 2);
        for (const l of lines) merged.push({ kind: "dialogue", characterId: cid, text: l.text.trim() });
      }
      const val = validateStageBlocks(stateBefore, scene.cast, merged, playerId ? [playerId] : []);
      if (val.length === 0 && merged.length > 0) return { ok: true, blocks: merged };
      lastErrors = val; lastMsg = val.length ? val.map(e => e.message).join("；") : "演出结果为空";
    } catch (e) { lastErrors = []; lastMsg = String((e as Error)?.message || e); }
  }
  return { ok: false, errors: lastErrors.length ? lastErrors : [{ code: "swipe-failed", message: lastMsg }], message: lastMsg };
}

function fail(status: number, message: string, code = "recompute-failed"): RecomputeFail { return { ok: false, status, message, errors: [{ code, message }] }; }

/** 独立重算最新回合的状态：只允许最后一回合、未结束的本场、且回合事件之后无后续事件。重跑场记 → 校验；全部通过后才在同一事务内回滚旧事件并追加新事件 + 新 diff。 */
export async function recomputeTurnState(repo: Repo, llm: LLMAdapter, scriptId: string, branchId: string, turnId: string): Promise<RecomputeOk | RecomputeFail> {
  const script = repo.getScript(scriptId); if (!script) return fail(404, "剧本不存在");
  const turns = repo.listTurns(branchId); const idx = turns.findIndex(t => t.id === turnId);
  if (idx < 0) return fail(404, "回合不存在：" + turnId, "turn-missing");
  if (idx !== turns.length - 1) return fail(409, "只能重算最新回合的状态", "not-latest");
  const turn = turns[idx]!;
  const scene = repo.getScene(scriptId, turn.sceneId); if (!scene) return fail(404, "场次不存在", "scene-missing");
  if (scene.state === "done") return fail(400, "本场已结束，不能重算状态", "scene-done");
  const oldSr = turn.stateResult as { status?: string; eventSeq?: number } | null | undefined;
  const oldEventSeq = oldSr && oldSr.status === "ok" && typeof oldSr.eventSeq === "number" ? oldSr.eventSeq : null;
  if (oldEventSeq !== null && repo.maxEventSeq(branchId) > oldEventSeq) return fail(409, "回合之后已有新事件，无法重算状态", "later-events");
  const stateBefore = stateBeforeTurn(repo, branchId, turn);
  const chars = repo.listCharacters(scriptId);
  const names: Record<string, string> = {}; const characterInfo: Record<string, { name: string; aliases: string[]; lifecycle: string }> = {};
  for (const c of chars) { names[c.id] = c.name; characterInfo[c.id] = { name: c.name, aliases: c.aliases || [], lifecycle: c.lifecycle }; }
  const playerId = playerIdFor(repo, scriptId);
  const blockErrors = validateStageBlocks(stateBefore, scene.cast, turn.blocks, playerId ? [playerId] : []);
  if (blockErrors.length) return { ok: false, status: 400, errors: blockErrors, message: blockErrors.map(e => e.message).join("；") };
  const turnText = renderBlocks(turn.blocks, names).slice(0, 3000);
  let sob: unknown[] = []; let valErrors: ValidationError[] = []; let scribeError = ""; let scribeOk = false;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const sc = await llm.performScribe({ script, scene, state: stateBefore, characterNames: names, characterInfo, turnText, allowedOps: ALLOWED_OPS, playerId });
      sob = fillRecallLocation(sanitizeModelOperations(normalizeOperations(sc.operations)), scene.locationId);
      const val = validateOperations(stateBefore, sob, { cast: scene.cast, turnText, source: "model" });
      if (val.ok) { scribeOk = true; valErrors = []; break; }
      valErrors = val.errors;
    } catch (e) { scribeError = String((e as Error)?.message || e); }
  }
  if (!scribeOk) {
    if (valErrors.length) return { ok: false, status: 422, errors: valErrors, message: valErrors.map(e => e.message).join("；") };
    return fail(502, scribeError || "场记调用失败", "scribe-failed");
  }
  const validOps = sob as DeltaOperation[];
  type IntroOp = { characterId: string; name?: string; role?: string; purpose?: string; locationId: string };
  const modelIntros = validOps.filter(o => o.op && o.op.op === "introduceCharacter").map(o => o.op as IntroOp);
  type RecallOp = { characterId: string; locationId: string };
  const modelRecalls = validOps.filter(o => o.op && o.op.op === "recallCharacter").map(o => o.op as RecallOp);
  if (modelIntros.length > 0) {
    const existing = repo.listCharacters(scriptId);
    const nameSet = new Set(existing.flatMap(c => [c.name, ...(c.aliases || [])].map(s => String(s).trim().toLowerCase())));
    const ids = new Set(existing.map(c => c.id));
    let sceneBits = existing.filter(c => c.tier === "bit" && c.scopeRef === scene.id).length;
    const introErrors: ValidationError[] = [];
    for (const intro of modelIntros) {
      const nm = String(intro.name || "").trim();
      if (!nm) { introErrors.push({ code: "invalid-character", message: "模型引入的场次人物需要 name" }); continue; }
      if (nameSet.has(nm.toLowerCase())) introErrors.push({ code: "duplicate-character", message: "人物名或别名已存在：" + nm });
      if (ids.has(intro.characterId)) introErrors.push({ code: "duplicate-character", message: "角色 id 已存在：" + intro.characterId });
      if (sceneBits + 1 > 3) introErrors.push({ code: "introduce-limit", message: "本场新引入场次人物已达上限（3）：" + nm });
      nameSet.add(nm.toLowerCase()); ids.add(intro.characterId); sceneBits++;
    }
    if (introErrors.length > 0) return { ok: false, status: 400, errors: introErrors, message: introErrors.map(e => e.message).join("；") };
  }
  let created: { turn: TurnRecord; event: EventRecord; diff: StateDiff[] } | null = null;
  try {
    inTransaction(repo.db, () => {
      const curTurns = repo.listTurns(branchId); const curIdx = curTurns.findIndex(t => t.id === turnId);
      if (curIdx !== curTurns.length - 1) throw new RepoConflictError("只能重算最新回合的状态");
      if (oldEventSeq !== null && repo.maxEventSeq(branchId) > oldEventSeq) throw new RepoConflictError("回合之后已有新事件，无法重算状态");
      if (oldEventSeq !== null) repo.rollback(branchId, oldEventSeq - 1);
      for (const intro of modelIntros) repo.addCharacter(scriptId, { id: intro.characterId, name: String(intro.name).trim(), profile: { role: intro.role || "临时人物" }, tier: "bit", scope: "scene", scopeRef: scene.id, lifecycle: "active", purpose: intro.purpose || "" });
      const event = repo.appendEvent(branchId, turn.id, "model", validOps.map((o, i) => ({ id: o.id || ("op-" + i), op: o.op, evidence: o.evidence })), undefined);
      if (modelIntros.length > 0 || modelRecalls.length > 0) {
        const curScene = repo.getScene(scriptId, scene.id);
        if (curScene) { const cast = [...curScene.cast]; for (const intro of modelIntros) if (!cast.includes(intro.characterId)) cast.push(intro.characterId); for (const recall of modelRecalls) if (!cast.includes(recall.characterId)) cast.push(recall.characterId); if (cast.length !== curScene.cast.length) repo.updateSceneCast(scriptId, scene.id, cast); }
      }
      for (const recall of modelRecalls) { const c = repo.getCharacter(scriptId, recall.characterId); if (c && c.lifecycle !== "active") repo.updateCharacterMeta(scriptId, recall.characterId, { lifecycle: "active" }); }
      const after = repo.stateAt(branchId, Infinity);
      const diff = diffOperations(stateBefore, after, event.operations, event.seq);
      repo.updateTurnStateResult(turn.id, { status: "ok", eventSeq: event.seq, diff });
      const updated = repo.listTurns(branchId).find(t => t.id === turn.id)!;
      created = { turn: updated, event, diff };
    });
  } catch (e) {
    if (e instanceof RepoConflictError) return fail(409, e.message, "conflict");
    throw e;
  }
  const c = created as unknown as { turn: TurnRecord; event: EventRecord; diff: StateDiff[] };
  return { ok: true, turn: c.turn, event: c.event, diff: c.diff };
}
