// 确定性校验：不依赖模型自觉。整批校验，任一错误整批拒绝。
import type { CharacterAliveStatus, Delta, DeltaOperation, StageBlock, Stance, ThreadMeta } from "./types.ts";
import type { WorldState } from "./state.ts";

export interface ValidationError { code: string; message: string; operationId?: string; index?: number }
export interface ValidationResult { ok: boolean; errors: ValidationError[] }

const STANCES: Stance[] = ["ally", "friendly", "neutral", "wary", "hostile"];
const STANCE_TIER: Record<Stance, number> = { ally: 0, friendly: 1, neutral: 2, wary: 3, hostile: 4 };
const ALIVE: CharacterAliveStatus[] = ["alive", "injured", "unconscious", "dead", "missing"];
const THREAD_STATUS: ThreadMeta["status"][] = ["open", "advanced", "resolved", "abandoned"];

export interface ValidationContext {
  /** 当前场次的在场角色（模型操作只允许作用于在场者） */
  cast: string[];
  /** 本轮正文全文：模型操作的 evidence 必须能在其中找到 */
  turnText: string;
  /** 模型来源才强制 evidence 与关系变化幅度 */
  source: "model" | "user" | "system";
  /** 本轮新增事实：批量内 addFact 允许 learnFact 引用 */
}

function isRecord(v: unknown): v is Record<string, unknown> { return !!v && typeof v === "object"; }
function str(v: unknown): string { return (typeof v === "string") ? v.trim() : ""; }

/** 规范化 model 输出的操作数组（把 JSON 解析后的任意值收敛成 DeltaOperation[]，非法形状在 validate 里报错）。 */
export function normalizeOperations(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (isRecord(raw) && Array.isArray(raw.operations)) return raw.operations;
  return [];
}

export function validateOperations(state: WorldState, ops: unknown[], ctx: ValidationContext): ValidationResult {
  const errors: ValidationError[] = [];
  const push = (code: string, message: string, index: number, id?: string) => { errors.push({ code, message, operationId: id, index }); };
  const seenIds = new Set<string>();
  const addFactKeys = new Set<string>();
  for (const o of ops) if (isRecord(o) && isRecord(o.op) && o.op.op === "addFact") addFactKeys.add(str(o.op.factId));
  const text = ctx.turnText || "";
  ops.forEach((operation, i) => {
    if (!isRecord(operation)) { push("invalid-operation", "操作必须是对象", i); return; }
    const id = str(operation.id) || ("op-" + i);
    if (seenIds.has(id)) { push("duplicate-op-id", "操作 id 重复：" + id, i, id); return; }
    seenIds.add(id);
    const opObj = operation.op;
    if (!isRecord(opObj)) { push("invalid-op", "操作缺少 op 对象", i, id); return; }
    const d = opObj as unknown as Delta;
    const kind = String(opObj.op || "");
    if (ctx.source === "model") {
      const ev = str(operation.evidence);
      if (!ev) push("evidence-missing", "模型操作缺少正文依据 evidence", i, id);
      else if (text && !text.includes(ev)) push("evidence-not-found", "evidence 未在本轮正文中找到：" + ev, i, id);
    }
    if (kind === "addFact") {
      const factId = str((d as { factId?: string }).factId);
      const content = str((d as { content?: string }).content);
      const certainty = Number((d as { certainty?: number }).certainty);
      if (!factId) push("invalid-fact", "addFact 需要 factId", i, id);
      if (!content) push("invalid-fact", "addFact 需要非空 content", i, id);
      if (!(certainty >= 0 && certainty <= 1)) push("invalid-fact", "certainty 必须在 0..1", i, id);
      return;
    }
    if (kind === "introduceCharacter") {
      const cid = str((d as { characterId?: string }).characterId);
      const loc = str((d as { locationId?: string }).locationId);
      if (!cid) push("unknown-character", "introduceCharacter 需要 characterId", i, id);
      else if (state.characters[cid]) push("character-exists", "角色已存在：" + cid, i, id);
      if (!loc) push("invalid-move", "introduceCharacter 需要 locationId", i, id);
      else if (!(loc in state.locations)) push("unknown-location", "地点不存在：" + loc, i, id);
      if (ctx.source === "model" && !str((d as { name?: string }).name)) push("invalid-character", "模型引入场次人物需要 name", i, id);
      return;
    }
    if (kind === "addLocation") {
      const loc = str((d as { locationId?: string }).locationId);
      if (ctx.source === "model") push("model-op-not-allowed", "模型不能新建地点", i, id);
      if (!loc) push("unknown-location", "addLocation 需要 locationId", i, id);
      else if (loc in state.locations) push("location-exists", "地点已存在：" + loc, i, id);
      return;
    }
    if (kind === "removeFact") {
      const factId = str((d as { factId?: string }).factId);
      if (ctx.source === "model") push("model-op-not-allowed", "模型不能删除事实", i, id);
      if (!factId || !state.facts[factId]) push("unknown-fact", "事实不存在：" + factId, i, id);
      return;
    }
    if (kind === "addThread") {
      const threadId = str((d as { threadId?: string }).threadId);
      if (ctx.source === "model") push("model-op-not-allowed", "模型不能新建线索", i, id);
      if (!threadId) push("unknown-thread", "addThread 需要 threadId", i, id);
      else if (state.threads[threadId]) push("thread-exists", "线索已存在：" + threadId, i, id);
      const thStatus = (d as { status?: string }).status;
      if (thStatus !== undefined && !THREAD_STATUS.includes(thStatus as never)) push("invalid-thread-status", "status 不在枚举内：" + thStatus, i, id);
      return;
    }
    if (kind === "removeThread") {
      const threadId = str((d as { threadId?: string }).threadId);
      if (ctx.source === "model") push("model-op-not-allowed", "模型不能删除线索", i, id);
      if (!threadId || !state.threads[threadId]) push("unknown-thread", "线索不存在：" + threadId, i, id);
      return;
    }
    if (kind === "advanceThread") {
      const threadId = str((d as { threadId?: string }).threadId);
      const status = (d as { status?: string }).status || "";
      if (!state.threads[threadId]) push("unknown-thread", "线索不存在：" + threadId, i, id);
      if (!THREAD_STATUS.includes(status as ThreadMeta["status"])) push("invalid-thread-status", "status 不在枚举内：" + status, i, id);
      return;
    }
    const cid = str((d as { characterId?: string }).characterId);
    if (!cid) { push("unknown-character", "操作缺少 characterId", i, id); return; }
    const cur = state.characters[cid];
    if (!cur) { push("unknown-character", "角色不存在：" + cid, i, id); return; }
    if (ctx.source === "model" && ctx.cast.length > 0 && !ctx.cast.includes(cid)) {
      push("not-in-scene", "不在本场角色不能行动：" + cid, i, id); return;
    }
    const dead = cur.aliveStatus === "dead";
    if (ctx.source === "model" && dead) { push("dead-character", "已死亡角色不能被模型操作：" + cid, i, id); return; }
    const allowed = ["move", "setMood", "setAliveStatus", "addCondition", "removeCondition", "addGoal", "removeGoal", "addItem", "removeItem", "setRelationship", "learnFact", "forgetFact"];
    if (!allowed.includes(kind)) { push("unknown-op", "未知操作类型：" + kind, i, id); return; }
    if (kind === "move") {
      const loc = str((d as { toLocationId?: string }).toLocationId);
      if (!loc) push("invalid-move", "move 需要 toLocationId", i, id);
      else if (!(loc in state.locations)) push("unknown-location", "地点不存在：" + loc, i, id);
      return;
    }
    if (kind === "setAliveStatus") {
      const status = String((d as { status?: string }).status || "");
      if (!ALIVE.includes(status as CharacterAliveStatus)) push("invalid-status", "status 不在枚举内：" + status, i, id);
      return;
    }
    if (kind === "learnFact" || kind === "forgetFact") {
      const factId = str((d as { factId?: string }).factId);
      const exists = !!state.facts[factId] || addFactKeys.has(factId);
      if (!factId || !exists) push("unknown-fact", "事实不存在：" + factId, i, id);
      return;
    }
    if (kind === "setRelationship") {
      const targetId = str((d as { targetId?: string }).targetId);
      const stance = String((d as { stance?: string }).stance || "neutral");
      const trust = Number((d as { trust?: number }).trust);
      if (!targetId) { push("invalid-relationship", "setRelationship 需要 targetId", i, id); return; }
      if (!cur.relationships.some(r => r.target === targetId) && targetId !== cid) {
        // 目标角色不必有状态卡，但必须是已知角色 id（由调用方保证存在）；在状态中不存在也不拦截——目标可以是纯 NPC 名称
      }
      if (!STANCES.includes(stance as Stance)) push("invalid-stance", "stance 不在枚举内：" + stance, i, id);
      if (!Number.isFinite(trust) || trust < -100 || trust > 100) push("invalid-trust", "trust 必须在 -100..100", i, id);
      if (ctx.source === "model") {
        if (!Number.isFinite(trust)) return;
        const prev = cur.relationships.find(r => r.target === targetId);
        const prevStance: Stance = prev ? prev.stance : "neutral";
        const prevTrust = prev ? prev.trust : 0;
        if (Math.abs(STANCE_TIER[stance as Stance] - STANCE_TIER[prevStance]) > 1) push("relationship-jump", "立场单轮变化上限为一档：" + prevStance + " → " + stance, i, id);
        if (Math.abs(trust - prevTrust) > 20) push("trust-jump", "信任度单轮变化上限 20", i, id);
      }
      return;
    }
    if (kind === "setMood") {
      if (!str((d as { mood?: string }).mood)) push("invalid-mood", "setMood 需要非空 mood", i, id);
      return;
    }
    if (kind === "addCondition" || kind === "addGoal" || kind === "addItem") {
      const key = kind === "addCondition" ? "condition" : kind === "addGoal" ? "goal" : "item";
      if (!str((d as unknown as Record<string, string>)[key])) push("invalid-value", kind + " 需要非空 " + key, i, id);
    }
    if (kind === "removeCondition" || kind === "removeGoal" || kind === "removeItem") {
      const key = kind === "removeCondition" ? "condition" : kind === "removeGoal" ? "goal" : "item";
      if (!str((d as unknown as Record<string, string>)[key])) push("invalid-value", kind + " 需要非空 " + key, i, id);
    }
  });
  return { ok: errors.length === 0, errors };
}

/** 校验本轮舞台块：死者不能有对白；不在场者不能有对白；用户角色（userOnly）只能由用户本人扮演，AI 不得替其对白（旁白/舞台说明不受限）。 */
export function validateStageBlocks(state: WorldState, cast: string[], blocks: StageBlock[], userOnly: string[] = []): ValidationError[] {
  const errors: ValidationError[] = [];
  blocks.forEach((b, i) => {
    if (b.kind !== "dialogue") return;
    const c = state.characters[b.characterId];
    if (!c) { errors.push({ code: "unknown-speaker", message: "未知对白角色：" + b.characterId, index: i }); return; }
    if (userOnly.includes(b.characterId)) { errors.push({ code: "user-only-speaker", message: "用户角色只能由用户本人扮演，AI 不得替 ta 发言：" + b.characterId, index: i }); return; }
    if (c.aliveStatus === "dead") { errors.push({ code: "dead-speaker", message: "已死亡角色不能说话：" + b.characterId, index: i }); return; }
    if (cast.length > 0 && !cast.includes(b.characterId)) errors.push({ code: "absent-speaker", message: "不在本场角色不能说话：" + b.characterId, index: i });
  });
  return errors;
}
