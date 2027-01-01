// 确定性校验：不依赖模型自觉。整批校验，任一错误整批拒绝。
import type { CharacterAliveStatus, DeltaOperation, StageBlock, Stance, ThreadMeta } from "./types.ts";
import { getOwn, hasOwnKey, isSafeId, type WorldState } from "./state.ts";

export interface ValidationError { code: string; message: string; operationId?: string; index?: number }
export interface ValidationResult { ok: boolean; errors: ValidationError[] }

const STANCES: Stance[] = ["ally", "friendly", "neutral", "wary", "hostile"];
const STANCE_TIER: Record<Stance, number> = { ally: 0, friendly: 1, neutral: 2, wary: 3, hostile: 4 };
const ALIVE: CharacterAliveStatus[] = ["alive", "injured", "unconscious", "dead", "missing"];
const THREAD_STATUS: ThreadMeta["status"][] = ["open", "advanced", "resolved", "abandoned"];

/** 每种 op 允许的字段（op 对象内）；未知字段整批拒绝。 */
const OP_FIELDS: Record<string, string[]> = {
  move: ["op", "characterId", "toLocationId"],
  setMood: ["op", "characterId", "mood"],
  setAliveStatus: ["op", "characterId", "status"],
  addCondition: ["op", "characterId", "condition"],
  removeCondition: ["op", "characterId", "condition"],
  addGoal: ["op", "characterId", "goal"],
  removeGoal: ["op", "characterId", "goal"],
  addItem: ["op", "characterId", "item"],
  removeItem: ["op", "characterId", "item"],
  setRelationship: ["op", "characterId", "targetId", "stance", "trust"],
  removeRelationship: ["op", "characterId", "targetId"],
  learnFact: ["op", "characterId", "factId"],
  forgetFact: ["op", "characterId", "factId"],
  introduceCharacter: ["op", "characterId", "locationId", "purpose", "name", "role"],
  recallCharacter: ["op", "characterId", "locationId"],
  addFact: ["op", "factId", "content", "certainty"],
  removeFact: ["op", "factId"],
  addThread: ["op", "threadId", "status", "note"],
  removeThread: ["op", "threadId"],
  addLocation: ["op", "locationId"],
  advanceThread: ["op", "threadId", "status", "note"],
};
const OPERATION_FIELDS = ["id", "op", "evidence"];
const CHAR_OPS = ["move", "setMood", "setAliveStatus", "addCondition", "removeCondition", "addGoal", "removeGoal", "addItem", "removeItem", "setRelationship", "removeRelationship", "learnFact", "forgetFact"];
const MODEL_CHAR_OPS = CHAR_OPS.filter(k => k !== "removeRelationship");

export interface ValidationContext {
  /** 当前场次的在场角色（模型操作只允许作用于在场者） */
  cast: string[];
  /** 本轮正文全文：模型操作的 evidence 必须能在其中找到（ark 为空时模型操作一律拒绝） */
  turnText: string;
  /** 模型来源才强制 evidence 与关系变化幅度 */
  source: "model" | "user" | "system";
  /** 本轮新增事实：批量内 addFact 允许 learnFact 引用 */
}

function isRecord(v: unknown): v is Record<string, unknown> { return !!v && typeof v === "object" && !Array.isArray(v); }
function str(v: unknown): string { return (typeof v === "string") ? v.trim() : ""; }

/** 场记召回可省略 locationId：校验 / 应用前填入当前场次地点（空场次地点则保持原样，由校验报错）。 */
export function fillRecallLocation(ops: unknown[], sceneLocationId: string | undefined): unknown[] {
  const loc = str(sceneLocationId);
  if (!loc) return ops;
  let changed = false;
  const out = ops.map((operation) => {
    if (!isRecord(operation) || !isRecord(operation.op) || operation.op.op !== "recallCharacter") return operation;
    const current = str(operation.op.locationId);
    if (current) return operation;
    changed = true;
    return { ...operation, op: { ...operation.op, locationId: loc } };
  });
  return changed ? out : ops;
}

export interface NormalizedOperations { ok: boolean; operations: unknown[]; error?: string }
const NORMALIZE_ERROR = Symbol.for("living-stage.normalizeOperations.error");

/**
 * 严格版归一化：返回显式错误信号，不再把非法形状静默当成 []。
 * 合法形状：操作数组，或 { operations: 操作数组 } 对象；其它一律 error。
 */
export function normalizeOperationsChecked(raw: unknown): NormalizedOperations {
  if (Array.isArray(raw)) return { ok: true, operations: raw };
  if (isRecord(raw)) {
    if (Array.isArray(raw.operations)) return { ok: true, operations: raw.operations };
    if ("operations" in raw) return { ok: false, operations: [], error: "operations 必须是数组（场记应输出 {\"operations\":[...]}）" };
    if ("ops" in raw) return { ok: false, operations: [], error: "缺少 operations 数组（发现 ops 字段；场记应输出 {\"operations\":[...]}）" };
    return { ok: false, operations: [], error: "场记输出必须是操作数组或 {\"operations\":[...]} 对象" };
  }
  return { ok: false, operations: [], error: "场记输出必须是操作数组或 {\"operations\":[...]} 对象，实际为 " + (raw === null ? "null" : typeof raw) };
}

/**
 * 兼容旧调用方的归一化入口：合法时返回原数组；非法形状返回带有非枚举错误标记的空数组，
 * 随后交给 validateOperations 会被识别为 invalid-operations 错误（不再静默通过）。
 * 新调用方建议直接用 normalizeOperationsChecked / normalizationErrorOf。
 */
export function normalizeOperations(raw: unknown): unknown[] {
  const res = normalizeOperationsChecked(raw);
  if (res.ok) return res.operations;
  const out: unknown[] = [];
  try { Object.defineProperty(out, NORMALIZE_ERROR, { value: res.error || "operations 不合法", enumerable: false }); } catch { /* 忽略 */ }
  return out;
}

/** 读取 normalizeOperations 附带的错误标记；无标记返回 null。 */
export function normalizationErrorOf(ops: unknown): string | null {
  if (!Array.isArray(ops)) return null;
  try {
    const e = (ops as unknown as Record<symbol, unknown>)[NORMALIZE_ERROR];
    return typeof e === "string" ? e : null;
  } catch { return null; }
}

/**
 * 模型场记常会附带额外说明字段（如 evidence_note / 额外理由）：归一化时丢弃未知字段（含 op 对象内），
 * 只保留已知字段后再交严格校验；不修改入参，并保留 normalizeOperations 的错误标记。
 * 校验器 validateOperations 对归一化后的操作仍严格拒绝未知字段。
 */
export function sanitizeModelOperations(ops: unknown[]): unknown[] {
  if (!Array.isArray(ops)) return ops;
  const out = ops.map((operation) => {
    if (!isRecord(operation)) return operation;
    const clean: Record<string, unknown> = {};
    for (const k of OPERATION_FIELDS) if (hasOwnKey(operation, k)) clean[k] = operation[k];
    const rawOp = operation.op;
    if (!isRecord(rawOp)) { clean.op = rawOp; return clean; }
    const kind = String(rawOp.op || "");
    const fields = OP_FIELDS[kind];
    if (!fields) { clean.op = rawOp; return clean; }
    const cleanOp: Record<string, unknown> = {};
    for (const k of fields) if (hasOwnKey(rawOp, k)) cleanOp[k] = rawOp[k];
    clean.op = cleanOp;
    return clean;
  });
  const err = normalizationErrorOf(ops);
  if (err) { try { Object.defineProperty(out, NORMALIZE_ERROR, { value: err, enumerable: false }); } catch { /* 忽略 */ } }
  return out;
}

function normalizeEvidenceText(s: string): string { return s.replace(/[\s\p{P}\p{S}]+/gu, ""); }
/** 编辑距离 ≤ maxDist（逐行早退）。 */
function editDistanceWithin(a: string, b: string, maxDist: number): boolean {
  if (Math.abs(a.length - b.length) > maxDist) return false;
  const prev = new Array<number>(b.length + 1); const cur = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i; let rowMin = cur[0]!;
    for (let j = 1; j <= b.length; j++) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + cost);
      if (cur[j]! < rowMin) rowMin = cur[j]!;
    }
    if (rowMin > maxDist) return false;
    for (let j = 0; j <= b.length; j++) prev[j] = cur[j]!;
  }
  return prev[b.length]! <= maxDist;
}
/** 证据近似定位：以 3 字种子在正文中找候选窗口，要求编辑距离 ≤1（≥14 字时 ≤2）；仅接受 4–40 字证据。 */
function fuzzyEvidenceInText(text: string, evidence: string): boolean {
  const n = evidence.length;
  if (n < 4 || n > 40) return false;
  const maxDist = n >= 14 ? 2 : 1;
  const seedLen = Math.min(3, n);
  for (let s = 0; s + seedLen <= n; s++) {
    const seed = evidence.slice(s, s + seedLen);
    let from = 0; let hits = 0;
    for (;;) {
      const idx = text.indexOf(seed, from);
      if (idx < 0 || hits >= 6) break;
      hits++; from = idx + 1;
      for (let delta = -2; delta <= 2; delta++) {
        const start = idx - s + delta; if (start < 0) continue;
        for (let lenDelta = -2; lenDelta <= 2; lenDelta++) {
          const end = start + n + lenDelta; if (end > text.length || end <= start) continue;
          if (editDistanceWithin(evidence, text.slice(start, end), maxDist)) return true;
        }
      }
    }
  }
  return false;
}
/** 模型 evidence 判定：逐字包含；去空白/标点后包含；或极小的抄写误差（近似定位）通过。明显编造仍拒绝。 */
function evidenceMatchesText(text: string, evidence: string): boolean {
  if (text.includes(evidence)) return true;
  const ne = normalizeEvidenceText(evidence); if (!ne) return false;
  const nt = normalizeEvidenceText(text);
  if (nt.includes(ne)) return true;
  return fuzzyEvidenceInText(nt, ne);
}

interface IdCheck { ok: boolean; value: string; empty: boolean }
function checkId(v: unknown): IdCheck {
  if (typeof v !== "string") return { ok: false, value: "", empty: true };
  if (v.trim() === "") return { ok: false, value: v, empty: true };
  if (!isSafeId(v)) return { ok: false, value: v, empty: false };
  return { ok: true, value: v, empty: false };
}

export function validateOperations(state: WorldState, ops: unknown[], ctx: ValidationContext): ValidationResult {
  const errors: ValidationError[] = [];
  const push = (code: string, message: string, index: number, id?: string) => { errors.push({ code, message, operationId: id, index }); };
  if (!Array.isArray(ops)) { push("invalid-operations", "操作必须是数组", -1); return { ok: false, errors }; }
  const normErr = normalizationErrorOf(ops);
  if (normErr) push("invalid-operations", normErr, -1);
  const seenIds = new Set<string>();
  const addFactKeys = new Set<string>();
  for (const o of ops) {
    if (isRecord(o) && isRecord(o.op) && o.op.op === "addFact") { const f = checkId(o.op.factId); if (f.ok) addFactKeys.add(f.value); }
  }
  const text = typeof ctx.turnText === "string" ? ctx.turnText : "";
  const cast = Array.isArray(ctx.cast) ? ctx.cast : [];
  const pendingNewCharacters = new Set<string>();
  const pendingModelFacts = new Set<string>();
  ops.forEach((operation, i) => {
    if (!isRecord(operation)) { push("invalid-operation", "操作必须是对象", i); return; }
    const id = str(operation.id) || ("op-" + i);
    if (operation.id !== undefined && typeof operation.id !== "string") push("invalid-operation", "操作 id 必须是字符串", i, id);
    if (seenIds.has(id)) { push("duplicate-op-id", "操作 id 重复：" + id, i, id); return; }
    seenIds.add(id);
    for (const k of Object.keys(operation)) { if (!OPERATION_FIELDS.includes(k)) push("unknown-field", "操作包含未知字段：" + k, i, id); }
    const opObj = operation.op;
    if (!isRecord(opObj)) { push("invalid-op", "操作缺少 op 对象", i, id); return; }
    const d = opObj as unknown as DeltaOperation["op"];
    const kind = String(opObj.op || "");
    if (ctx.source === "model") {
      const ev = str(operation.evidence);
      if (!ev) push("evidence-missing", "模型操作缺少正文依据 evidence", i, id);
      else if (!text) push("evidence-not-found", "本轮正文为空，无法验证 evidence：" + ev, i, id);
      else if (!evidenceMatchesText(text, ev)) push("evidence-not-found", "evidence 未在本轮正文中找到：" + ev, i, id);
    }
    const fields = OP_FIELDS[kind];
    if (!fields) { push("unknown-op", "未知操作类型：" + kind, i, id); return; }
    for (const k of Object.keys(opObj)) { if (!fields.includes(k)) push("unknown-field", "操作 " + kind + " 不支持字段：" + k, i, id); }
    if (kind === "addFact") {
      const fid = checkId(opObj.factId);
      const content = str(opObj.content);
      const certainty = opObj.certainty;
      if (!fid.ok) push(fid.empty ? "invalid-fact" : "invalid-id", fid.empty ? "addFact 需要 factId" : "factId 不合法：" + fid.value, i, id);
      if (!content) push("invalid-fact", "addFact 需要非空 content", i, id);
      if (typeof certainty !== "number" || !Number.isFinite(certainty) || certainty < 0 || certainty > 1) push("invalid-fact", "certainty 必须是 0..1 的数字", i, id);
      if (fid.ok && ctx.source === "model") {
        if (hasOwnKey(state.facts, fid.value) || pendingModelFacts.has(fid.value)) push("fact-exists", "事实已存在（模型不能覆盖既有事实）：" + fid.value, i, id);
        pendingModelFacts.add(fid.value);
      }
      return;
    }
    if (kind === "introduceCharacter") {
      const cid = checkId(opObj.characterId); const loc = checkId(opObj.locationId);
      if (!cid.ok) push(cid.empty ? "unknown-character" : "invalid-id", cid.empty ? "introduceCharacter 需要 characterId" : "characterId 不合法：" + cid.value, i, id);
      else if (hasOwnKey(state.characters, cid.value) || pendingNewCharacters.has(cid.value)) push("character-exists", "角色已存在：" + cid.value, i, id);
      if (cid.ok) pendingNewCharacters.add(cid.value);
      if (!loc.ok) push(loc.empty ? "invalid-move" : "invalid-id", loc.empty ? "introduceCharacter 需要 locationId" : "locationId 不合法：" + loc.value, i, id);
      else if (!hasOwnKey(state.locations, loc.value)) push("unknown-location", "地点不存在：" + loc.value, i, id);
      if (ctx.source === "model" && !str(opObj.name)) push("invalid-character", "模型引入场次人物需要 name", i, id);
      return;
    }
    if (kind === "recallCharacter") {
      const cid = checkId(opObj.characterId); const loc = checkId(opObj.locationId);
      if (!cid.ok) push(cid.empty ? "unknown-character" : "invalid-id", cid.empty ? "recallCharacter 需要 characterId" : "characterId 不合法：" + cid.value, i, id);
      else {
        const cur = getOwn(state.characters, cid.value);
        if (!cur) push("unknown-character", "角色不存在：" + cid.value, i, id);
        else {
          if (cast.includes(cid.value)) push("already-in-scene", "角色已在本场，无需召回：" + cid.value, i, id);
          if (ctx.source === "model" && cur.aliveStatus === "dead") push("dead-character", "已死亡角色不能被召回：" + cid.value, i, id);
        }
      }
      if (!loc.ok) push(loc.empty ? "invalid-move" : "invalid-id", loc.empty ? "recallCharacter 需要 locationId" : "locationId 不合法：" + loc.value, i, id);
      else if (!hasOwnKey(state.locations, loc.value)) push("unknown-location", "地点不存在：" + loc.value, i, id);
      return;
    }
    if (kind === "addLocation") {
      const loc = checkId(opObj.locationId);
      if (ctx.source === "model") push("model-op-not-allowed", "模型不能新建地点", i, id);
      if (!loc.ok) push(loc.empty ? "unknown-location" : "invalid-id", loc.empty ? "addLocation 需要 locationId" : "locationId 不合法：" + loc.value, i, id);
      else if (hasOwnKey(state.locations, loc.value)) push("location-exists", "地点已存在：" + loc.value, i, id);
      return;
    }
    if (kind === "removeFact") {
      const fid = checkId(opObj.factId);
      if (ctx.source === "model") push("model-op-not-allowed", "模型不能删除事实", i, id);
      if (!fid.ok) push(fid.empty ? "unknown-fact" : "invalid-id", fid.empty ? "事实不存在：" + fid.value : "factId 不合法：" + fid.value, i, id);
      else if (!hasOwnKey(state.facts, fid.value)) push("unknown-fact", "事实不存在：" + fid.value, i, id);
      return;
    }
    if (kind === "addThread") {
      const tid = checkId(opObj.threadId);
      if (ctx.source === "model") push("model-op-not-allowed", "模型不能新建线索", i, id);
      if (!tid.ok) push(tid.empty ? "unknown-thread" : "invalid-id", tid.empty ? "addThread 需要 threadId" : "threadId 不合法：" + tid.value, i, id);
      else if (hasOwnKey(state.threads, tid.value)) push("thread-exists", "线索已存在：" + tid.value, i, id);
      const thStatus = opObj.status;
      if (thStatus !== undefined && !THREAD_STATUS.includes(thStatus as never)) push("invalid-thread-status", "status 不在枚举内：" + String(thStatus), i, id);
      return;
    }
    if (kind === "removeThread") {
      const tid = checkId(opObj.threadId);
      if (ctx.source === "model") push("model-op-not-allowed", "模型不能删除线索", i, id);
      if (!tid.ok) push(tid.empty ? "unknown-thread" : "invalid-id", tid.empty ? "线索不存在：" + tid.value : "threadId 不合法：" + tid.value, i, id);
      else if (!hasOwnKey(state.threads, tid.value)) push("unknown-thread", "线索不存在：" + tid.value, i, id);
      return;
    }
    if (kind === "advanceThread") {
      const tid = checkId(opObj.threadId);
      const status = typeof opObj.status === "string" ? opObj.status : "";
      if (!tid.ok) push(tid.empty ? "unknown-thread" : "invalid-id", tid.empty ? "线索不存在：" + tid.value : "threadId 不合法：" + tid.value, i, id);
      else if (!hasOwnKey(state.threads, tid.value)) push("unknown-thread", "线索不存在：" + tid.value, i, id);
      if (!THREAD_STATUS.includes(status as ThreadMeta["status"])) push("invalid-thread-status", "status 不在枚举内：" + status, i, id);
      return;
    }
    const cidCheck = checkId(opObj.characterId);
    if (!cidCheck.ok) { push(cidCheck.empty ? "unknown-character" : "invalid-id", cidCheck.empty ? "操作缺少 characterId" : "characterId 不合法：" + cidCheck.value, i, id); return; }
    const cid = cidCheck.value;
    const cur = getOwn(state.characters, cid);
    if (!cur) { push("unknown-character", "角色不存在：" + cid, i, id); return; }
    if (!CHAR_OPS.includes(kind)) { push("unknown-op", "未知操作类型：" + kind, i, id); return; }
    if (ctx.source === "model" && !cast.includes(cid)) { push("not-in-scene", "不在本场角色不能行动：" + cid, i, id); return; }
    const dead = cur.aliveStatus === "dead";
    if (ctx.source === "model" && dead) { push("dead-character", "已死亡角色不能被模型操作：" + cid, i, id); return; }
    if (ctx.source === "model" && !MODEL_CHAR_OPS.includes(kind)) { push("model-op-not-allowed", "模型不能使用操作：" + kind, i, id); return; }
    if (kind === "move") {
      const loc = checkId(opObj.toLocationId);
      if (!loc.ok) push(loc.empty ? "invalid-move" : "invalid-id", loc.empty ? "move 需要 toLocationId" : "toLocationId 不合法：" + loc.value, i, id);
      else if (!hasOwnKey(state.locations, loc.value)) push("unknown-location", "地点不存在：" + loc.value, i, id);
      return;
    }
    if (kind === "setAliveStatus") {
      const status = typeof opObj.status === "string" ? opObj.status : "";
      if (!ALIVE.includes(status as CharacterAliveStatus)) push("invalid-status", "status 不在枚举内：" + status, i, id);
      return;
    }
    if (kind === "learnFact" || kind === "forgetFact") {
      const fid = checkId(opObj.factId);
      const exists = fid.ok && (hasOwnKey(state.facts, fid.value) || addFactKeys.has(fid.value));
      if (!fid.ok) push(fid.empty ? "unknown-fact" : "invalid-id", fid.empty ? "事实不存在：" + fid.value : "factId 不合法：" + fid.value, i, id);
      else if (!exists) push("unknown-fact", "事实不存在：" + fid.value, i, id);
      return;
    }
    if (kind === "setRelationship") {
      const tid = checkId(opObj.targetId);
      const stRaw = opObj.stance;
      const stanceOk = typeof stRaw === "string" && STANCES.includes(stRaw as Stance);
      const trustRaw = opObj.trust;
      const trustOk = typeof trustRaw === "number" && Number.isFinite(trustRaw) && trustRaw >= -100 && trustRaw <= 100;
      if (!tid.ok) { push(tid.empty ? "invalid-relationship" : "invalid-id", tid.empty ? "setRelationship 需要 targetId" : "targetId 不合法：" + tid.value, i, id); return; }
      if (!stanceOk) push("invalid-stance", "stance 必填且须在枚举内（ally / friendly / neutral / wary / hostile）：" + String(stRaw ?? ""), i, id);
      if (!trustOk) push("invalid-trust", "trust 必须是 -100..100 的数字", i, id);
      if (ctx.source === "model" && stanceOk && trustOk) {
        const prev = Array.isArray(cur.relationships) ? cur.relationships.find(r => r.target === tid.value) : undefined;
        const prevStance: Stance = prev ? prev.stance : "neutral";
        const prevTrust = prev ? prev.trust : 0;
        if (Math.abs(STANCE_TIER[stRaw as Stance] - STANCE_TIER[prevStance]) > 1) push("relationship-jump", "立场单轮变化上限为一档：" + prevStance + " → " + stRaw, i, id);
        if (Math.abs((trustRaw as number) - prevTrust) > 20) push("trust-jump", "信任度单轮变化上限 20", i, id);
      }
      return;
    }
    if (kind === "removeRelationship") {
      const tid = checkId(opObj.targetId);
      if (!tid.ok) push(tid.empty ? "invalid-relationship" : "invalid-id", tid.empty ? "removeRelationship 需要 targetId" : "targetId 不合法：" + tid.value, i, id);
      return;
    }
    if (kind === "setMood") {
      if (!str(opObj.mood)) push("invalid-mood", "setMood 需要非空 mood", i, id);
      return;
    }
    if (kind === "addCondition" || kind === "addGoal" || kind === "addItem") {
      const key = kind === "addCondition" ? "condition" : kind === "addGoal" ? "goal" : "item";
      if (!str(opObj[key])) push("invalid-value", kind + " 需要非空 " + key, i, id);
    }
    if (kind === "removeCondition" || kind === "removeGoal" || kind === "removeItem") {
      const key = kind === "removeCondition" ? "condition" : kind === "removeGoal" ? "goal" : "item";
      if (!str(opObj[key])) push("invalid-value", kind + " 需要非空 " + key, i, id);
    }
  });
  return { ok: errors.length === 0, errors };
}

/**
 * 校验本轮舞台块（engine 层唯一舞台校验）：
 * - 拒绝空数组 / 非数组 / 非对象块 / 未知 kind / 空正文 / 对白缺 characterId；
 * - 对白：未知说话者、用户角色（userOnly 只能由用户本人扮演）、死者、cast 之外（空 cast 也视为无人可对白）。
 */
export function validateStageBlocks(state: WorldState, cast: string[], blocks: StageBlock[], userOnly: string[] = []): ValidationError[] {
  const errors: ValidationError[] = [];
  if (!Array.isArray(blocks)) { errors.push({ code: "invalid-blocks", message: "舞台块必须是数组" }); return errors; }
  if (blocks.length === 0) { errors.push({ code: "empty-blocks", message: "至少需要一个舞台块" }); return errors; }
  const castList = Array.isArray(cast) ? cast : [];
  const userList = Array.isArray(userOnly) ? userOnly : [];
  blocks.forEach((b, i) => {
    const raw = b as unknown as Record<string, unknown> | null | undefined;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) { errors.push({ code: "invalid-block", message: "舞台块必须是对象", index: i }); return; }
    const kind = raw.kind;
    if (kind !== "narration" && kind !== "dialogue" && kind !== "action") { errors.push({ code: "invalid-kind", message: "未知舞台块类型：" + String(kind), index: i }); return; }
    const text = raw.text;
    if (typeof text !== "string" || !text.trim()) { errors.push({ code: "empty-block", message: "舞台块正文不能为空", index: i }); return; }
    if (kind !== "dialogue") return;
    const cidRaw = raw.characterId;
    if (typeof cidRaw !== "string" || !cidRaw.trim()) { errors.push({ code: "dialogue-needs-character", message: "对白缺少 characterId", index: i }); return; }
    if (!isSafeId(cidRaw)) { errors.push({ code: "unknown-speaker", message: "未知对白角色：" + cidRaw, index: i }); return; }
    const c = getOwn(state.characters, cidRaw);
    if (!c) { errors.push({ code: "unknown-speaker", message: "未知对白角色：" + cidRaw, index: i }); return; }
    if (userList.includes(cidRaw)) { errors.push({ code: "user-only-speaker", message: "用户角色只能由用户本人扮演，AI 不得替 ta 发言：" + cidRaw, index: i }); return; }
    if (c.aliveStatus === "dead") { errors.push({ code: "dead-speaker", message: "已死亡角色不能说话：" + cidRaw, index: i }); return; }
    if (!castList.includes(cidRaw)) errors.push({ code: "absent-speaker", message: "不在本场角色不能说话：" + cidRaw, index: i });
  });
  return errors;
}
