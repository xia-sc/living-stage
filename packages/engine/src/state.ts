// 事件回放：所有动态状态都是事件流在某序号的投影。纯函数，零 IO。
import type { CharacterAliveStatus, CharacterState, Delta, DeltaOperation, EventRecord, Relationship, Stance } from "./types.ts";

export interface WorldState {
  characters: Record<string, CharacterState>;
  locations: Record<string, { conditions: string[] }>;
  threads: Record<string, { status: string; note: string }>;
  facts: Record<string, { content: string; certainty: number }>;
  seq: number;
}

export interface StateDiff {
  seq: number; op: string; characterId?: string;
  /** M3 建议 1：关系变化的目标角色（setRelationship / removeRelationship） */
  targetId?: string; kind: string; before: unknown; after: unknown; evidence?: string;
  /** 该 op 未造成实际状态变化（如 addItem 已有物品、removeItem 不存在） */
  noop?: boolean;
}

const ALIVE_STATUSES: CharacterAliveStatus[] = ["alive", "injured", "unconscious", "dead", "missing"];
const STANCES: Stance[] = ["ally", "friendly", "neutral", "wary", "hostile"];
const FORBIDDEN_IDS = new Set<string>(["__proto__", "prototype", "constructor"]);
const MAX_ID_LENGTH = 256;

/**
 * 安全 id 判定：非空字符串、不超过 256 字符、无首尾空白、不是 Object.prototype 上的键
 * （__proto__ / constructor / toString / valueOf / hasOwnProperty 等）。
 * 所有作为状态映射键的值都必须先过这里，防止原型链键污染或伪造存在性。
 */
export function isSafeId(id: unknown): id is string {
  if (typeof id !== "string") return false;
  if (!id || id.length > MAX_ID_LENGTH || id.trim() !== id) return false;
  if (FORBIDDEN_IDS.has(id)) return false;
  if (Object.hasOwn(Object.prototype, id)) return false;
  return true;
}

/** 只在自有属性上取值（对 null-prototype 与普通对象都安全）。 */
export function getOwn<T>(obj: Record<string, T> | null | undefined, key: string): T | undefined {
  if (!obj || typeof obj !== "object") return undefined;
  return Object.hasOwn(obj, key) ? obj[key] : undefined;
}

export function hasOwnKey(obj: Record<string, unknown> | null | undefined, key: string): boolean {
  return !!obj && typeof obj === "object" && Object.hasOwn(obj, key);
}

function newDict<T>(): Record<string, T> { return Object.create(null) as Record<string, T>; }

export function emptyState(): WorldState {
  return { characters: newDict<CharacterState>(), locations: newDict<{ conditions: string[] }>(), threads: newDict<{ status: string; note: string }>(), facts: newDict<{ content: string; certainty: number }>(), seq: 0 };
}

export function initCharacter(id: string, init: Partial<CharacterState> | undefined): CharacterState {
  const out: CharacterState = {
    id, aliveStatus: "alive", locationId: "", mood: "", goals: [], conditions: [], inventory: [],
    relationships: [], knows: [], lastChangedSeq: 0,
  };
  if (init && typeof init === "object") {
    const rec = init as unknown as Record<string, unknown>;
    for (const k of Object.keys(rec)) {
      if (k === "id" || k === "__proto__" || k === "constructor" || k === "prototype") continue;
      const v = rec[k];
      if (v === undefined) continue;
      if (k === "goals" || k === "conditions" || k === "inventory" || k === "knows") (out as unknown as Record<string, unknown>)[k] = Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
      else if (k === "relationships") (out as unknown as Record<string, unknown>)[k] = Array.isArray(v) ? v.map(cloneRelationship).filter((x): x is Relationship => x !== null) : [];
      else (out as unknown as Record<string, unknown>)[k] = v;
    }
  }
  out.id = id;
  return out;
}

function cloneRelationship(raw: unknown): Relationship | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const target = typeof r.target === "string" ? r.target : "";
  if (!target) return null;
  const stance = (typeof r.stance === "string" ? r.stance : "neutral") as Stance;
  const trust = typeof r.trust === "number" && Number.isFinite(r.trust) ? r.trust : (Number(r.trust) || 0);
  return { target, stance, trust };
}

function cloneCharacter(id: string, raw: unknown): CharacterState {
  const out: Record<string, unknown> = {};
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const r = raw as Record<string, unknown>;
    for (const k of Object.keys(r)) {
      if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
      const v = r[k];
      if (k === "relationships" && Array.isArray(v)) out[k] = v.map(cloneRelationship).filter((x): x is Relationship => x !== null);
      else if ((k === "goals" || k === "conditions" || k === "inventory" || k === "knows") && Array.isArray(v)) out[k] = v.filter((x): x is string => typeof x === "string");
      else if (Array.isArray(v)) out[k] = v.slice();
      else if (v && typeof v === "object") out[k] = JSON.parse(JSON.stringify(v));
      else out[k] = v;
    }
  }
  if (typeof out.id !== "string") out.id = id;
  if (typeof out.aliveStatus !== "string") out.aliveStatus = "alive";
  if (typeof out.locationId !== "string") out.locationId = "";
  if (typeof out.mood !== "string") out.mood = "";
  if (!Array.isArray(out.goals)) out.goals = [];
  if (!Array.isArray(out.conditions)) out.conditions = [];
  if (!Array.isArray(out.inventory)) out.inventory = [];
  if (!Array.isArray(out.relationships)) out.relationships = [];
  if (!Array.isArray(out.knows)) out.knows = [];
  if (typeof out.lastChangedSeq !== "number" || !Number.isFinite(out.lastChangedSeq)) out.lastChangedSeq = 0;
  return out as unknown as CharacterState;
}

/**
 * 把任意来源（JSON.parse、旧快照、导入包、null-prototype 状态）的状态对象复原为 WorldState：
 * 四张映射表一律为 null-prototype，丢弃原型链键与非法 id，数组/关系对象深拷贝。
 * JSON.stringify(hydrateState(x)) 与 JSON.stringify(x) 对合法状态保持一致；server 读快照 / 导入 baseState 后应调用本函数。
 */
export function hydrateState(input: unknown): WorldState {
  const state = emptyState();
  if (!input || typeof input !== "object" || Array.isArray(input)) return state;
  const raw = input as Record<string, unknown>;
  if (typeof raw.seq === "number" && Number.isFinite(raw.seq)) state.seq = raw.seq;
  if (raw.characters && typeof raw.characters === "object" && !Array.isArray(raw.characters)) {
    const src = raw.characters as Record<string, unknown>;
    for (const cid of Object.keys(src)) { if (!isSafeId(cid)) continue; state.characters[cid] = cloneCharacter(cid, src[cid]); }
  }
  if (raw.locations && typeof raw.locations === "object" && !Array.isArray(raw.locations)) {
    const src = raw.locations as Record<string, unknown>;
    for (const lid of Object.keys(src)) {
      if (!isSafeId(lid)) continue;
      const v = src[lid] && typeof src[lid] === "object" ? src[lid] as Record<string, unknown> : {};
      state.locations[lid] = { conditions: Array.isArray(v.conditions) ? v.conditions.filter((x): x is string => typeof x === "string") : [] };
    }
  }
  if (raw.threads && typeof raw.threads === "object" && !Array.isArray(raw.threads)) {
    const src = raw.threads as Record<string, unknown>;
    for (const tid of Object.keys(src)) {
      if (!isSafeId(tid)) continue;
      const v = src[tid] && typeof src[tid] === "object" ? src[tid] as Record<string, unknown> : {};
      state.threads[tid] = { status: typeof v.status === "string" ? v.status : "open", note: typeof v.note === "string" ? v.note : "" };
    }
  }
  if (raw.facts && typeof raw.facts === "object" && !Array.isArray(raw.facts)) {
    const src = raw.facts as Record<string, unknown>;
    for (const fid of Object.keys(src)) {
      if (!isSafeId(fid)) continue;
      const v = src[fid] && typeof src[fid] === "object" ? src[fid] as Record<string, unknown> : {};
      state.facts[fid] = {
        content: typeof v.content === "string" ? v.content : "",
        certainty: typeof v.certainty === "number" && Number.isFinite(v.certainty) ? v.certainty : (Number(v.certainty) || 0),
      };
    }
  }
  return state;
}

export function cloneState(s: WorldState): WorldState { return hydrateState(s); }

function clampTrust(n: number): number { return Math.max(-100, Math.min(100, Math.round(Number(n) || 0))); }
function normStance(s: string): Stance { return (STANCES.includes(s as Stance) ? (s as Stance) : "neutral"); }

function ensureCharacter(next: WorldState, id: string): CharacterState {
  let c = getOwn(next.characters, id);
  if (!c) { c = initCharacter(id, undefined); next.characters[id] = c; }
  if (!Array.isArray(c.goals)) c.goals = [];
  if (!Array.isArray(c.conditions)) c.conditions = [];
  if (!Array.isArray(c.inventory)) c.inventory = [];
  if (!Array.isArray(c.relationships)) c.relationships = [];
  if (!Array.isArray(c.knows)) c.knows = [];
  return c;
}

function strOrNull(v: unknown): string | null { return typeof v === "string" ? v : null; }

/** 应用单个操作到已 hydrate 的状态；非法 / 不安全 id 与缺字段的 op 静默跳过（不写状态、不抛错）。 */
function applyOne(next: WorldState, d: Delta, seq: number): void {
  if (!d || typeof d !== "object") return;
  const raw = d as unknown as Record<string, unknown>;
  const op = raw.op;
  if (op === "introduceCharacter") {
    const cid = raw.characterId; const loc = raw.locationId;
    if (!isSafeId(cid) || !isSafeId(loc)) return;
    const purpose = strOrNull(raw.purpose);
    const cur = getOwn(next.characters, cid);
    if (!cur) next.characters[cid] = initCharacter(cid, { locationId: loc, goals: purpose ? [purpose] : [] });
    else { cur.locationId = loc; if (purpose && !cur.goals.includes(purpose)) cur.goals.push(purpose); }
    next.characters[cid]!.lastChangedSeq = seq;
    return;
  }
  if (op === "recallCharacter") {
    const cid = raw.characterId; const loc = raw.locationId;
    if (!isSafeId(cid) || !isSafeId(loc)) return;
    const cur = getOwn(next.characters, cid);
    if (!cur) return;
    cur.locationId = loc;
    cur.lastChangedSeq = seq;
    return;
  }
  if (op === "setRelationship") {
    const cid = raw.characterId; const targetId = raw.targetId;
    if (!isSafeId(cid) || !isSafeId(targetId)) return;
    const stance = normStance(typeof raw.stance === "string" ? raw.stance : "neutral");
    const trust = clampTrust(typeof raw.trust === "number" ? raw.trust : Number(raw.trust));
    const c = ensureCharacter(next, cid);
    const found = c.relationships.find(r => r.target === targetId);
    if (found) { found.stance = stance; found.trust = trust; }
    else c.relationships.push({ target: targetId, stance, trust });
    c.lastChangedSeq = seq;
    return;
  }
  if (op === "removeRelationship") {
    const cid = raw.characterId; const targetId = raw.targetId;
    if (!isSafeId(cid) || !isSafeId(targetId)) return;
    const c = getOwn(next.characters, cid);
    if (!c) return;
    c.relationships = (Array.isArray(c.relationships) ? c.relationships : []).filter(r => r.target !== targetId);
    c.lastChangedSeq = seq;
    return;
  }
  if (op === "addFact") {
    const factId = raw.factId; const content = strOrNull(raw.content);
    if (!isSafeId(factId) || content === null) return;
    const certainty = typeof raw.certainty === "number" && Number.isFinite(raw.certainty) ? raw.certainty : (Number(raw.certainty) || 0);
    next.facts[factId] = { content, certainty };
    return;
  }
  if (op === "removeFact") {
    const factId = raw.factId;
    if (!isSafeId(factId)) return;
    if (hasOwnKey(next.facts, factId)) delete next.facts[factId];
    for (const c of Object.values(next.characters)) if (Array.isArray(c.knows)) c.knows = c.knows.filter(k => k !== factId);
    return;
  }
  if (op === "addThread") {
    const threadId = raw.threadId;
    if (!isSafeId(threadId)) return;
    next.threads[threadId] = { status: strOrNull(raw.status) || "open", note: strOrNull(raw.note) ?? "" };
    return;
  }
  if (op === "removeThread") {
    const threadId = raw.threadId;
    if (!isSafeId(threadId)) return;
    if (hasOwnKey(next.threads, threadId)) delete next.threads[threadId];
    return;
  }
  if (op === "addLocation") {
    const locationId = raw.locationId;
    if (!isSafeId(locationId)) return;
    if (!getOwn(next.locations, locationId)) next.locations[locationId] = { conditions: [] };
    return;
  }
  if (op === "advanceThread") {
    const threadId = raw.threadId; const status = strOrNull(raw.status);
    if (!isSafeId(threadId) || status === null) return;
    let t = getOwn(next.threads, threadId);
    if (!t) { t = { status: "open", note: "" }; next.threads[threadId] = t; }
    t.status = status;
    const note = strOrNull(raw.note);
    if (note !== null) t.note = note;
    return;
  }
  const cid = raw.characterId;
  if (!isSafeId(cid)) return;
  switch (op) {
    case "move": {
      const to = raw.toLocationId; if (!isSafeId(to)) return;
      const c = ensureCharacter(next, cid); c.locationId = to; c.lastChangedSeq = seq; return;
    }
    case "setMood": {
      const mood = strOrNull(raw.mood); if (mood === null || !mood.trim()) return;
      const c = ensureCharacter(next, cid); c.mood = mood; c.lastChangedSeq = seq; return;
    }
    case "setAliveStatus": {
      const status = strOrNull(raw.status); if (status === null || !ALIVE_STATUSES.includes(status as CharacterAliveStatus)) return;
      const c = ensureCharacter(next, cid); c.aliveStatus = status as CharacterAliveStatus; c.lastChangedSeq = seq; return;
    }
    case "addCondition": {
      const v = strOrNull(raw.condition); if (v === null || !v.trim()) return;
      const c = ensureCharacter(next, cid); if (!c.conditions.includes(v)) c.conditions.push(v); c.lastChangedSeq = seq; return;
    }
    case "removeCondition": {
      const v = strOrNull(raw.condition); if (v === null) return;
      const c = ensureCharacter(next, cid); c.conditions = c.conditions.filter(x => x !== v); c.lastChangedSeq = seq; return;
    }
    case "addGoal": {
      const v = strOrNull(raw.goal); if (v === null || !v.trim()) return;
      const c = ensureCharacter(next, cid); if (!c.goals.includes(v)) c.goals.push(v); c.lastChangedSeq = seq; return;
    }
    case "removeGoal": {
      const v = strOrNull(raw.goal); if (v === null) return;
      const c = ensureCharacter(next, cid); c.goals = c.goals.filter(x => x !== v); c.lastChangedSeq = seq; return;
    }
    case "addItem": {
      const v = strOrNull(raw.item); if (v === null || !v.trim()) return;
      const c = ensureCharacter(next, cid); if (!c.inventory.includes(v)) c.inventory.push(v); c.lastChangedSeq = seq; return;
    }
    case "removeItem": {
      const v = strOrNull(raw.item); if (v === null) return;
      const c = ensureCharacter(next, cid); c.inventory = c.inventory.filter(x => x !== v); c.lastChangedSeq = seq; return;
    }
    case "learnFact": {
      const factId = raw.factId; if (!isSafeId(factId)) return;
      const c = ensureCharacter(next, cid); if (!c.knows.includes(factId)) c.knows.push(factId); c.lastChangedSeq = seq; return;
    }
    case "forgetFact": {
      const factId = raw.factId; if (!isSafeId(factId)) return;
      const c = ensureCharacter(next, cid); c.knows = c.knows.filter(x => x !== factId); c.lastChangedSeq = seq; return;
    }
    default: return;
  }
}

/** 应用一组操作；入参先 hydrate（null-prototype 容器 + 深拷贝，不修改入参），非法 id / 畸形 op 会被跳过。 */
export function applyOperations(state: WorldState, operations: DeltaOperation[], seq: number): WorldState {
  const next = hydrateState(state);
  next.seq = seq;
  if (!Array.isArray(operations)) return next;
  for (const o of operations) {
    if (!o || typeof o !== "object") continue;
    const d = (o as { op?: unknown }).op;
    if (!d || typeof d !== "object") continue;
    applyOne(next, d as Delta, seq);
  }
  return next;
}

/** 从事件流按序号重放到 maxSeq（默认全部）；内部按 seq 升序排序，乱序输入也得到确定性结果。 */
export function replay(events: EventRecord[], initial: WorldState, maxSeq = Infinity): WorldState {
  const sorted = Array.isArray(events) ? [...events].sort((a, b) => a.seq - b.seq) : [];
  let s = hydrateState(initial);
  for (const ev of sorted) {
    if (!ev || typeof ev.seq !== "number") continue;
    if (ev.seq > maxSeq) break;
    s = applyOperations(s, ev.operations, ev.seq);
  }
  return s;
}

function fmtRel(r: { stance: string; trust: number } | null | undefined): string | null {
  return r ? r.stance + " · 信任 " + r.trust : null;
}

/** 逐 op 产出界面展示用的 diff（前值/后值）；noop 标记无实际变化的 op（数组下标仍与 ops 一一对应，供撤销用）。 */
export function diffOperations(before: WorldState, after: WorldState, ops: DeltaOperation[], seq: number): StateDiff[] {
  return (Array.isArray(ops) ? ops : []).map((o, i) => {
    const d = (o && typeof o === "object" ? o.op : undefined) as Delta | undefined;
    if (!d || typeof d !== "object") {
      return { seq, op: (o && (o as DeltaOperation).id) || String(i), kind: "", before: null, after: null, noop: true };
    }
    const raw = d as unknown as Record<string, unknown>;
    const opName = typeof raw.op === "string" ? raw.op : "";
    const cid = typeof raw.characterId === "string" ? raw.characterId : undefined;
    const targetRaw = raw.targetId;
    const targetId = (opName === "setRelationship" || opName === "removeRelationship") && typeof targetRaw === "string" ? targetRaw : undefined;
    const bc = cid ? getOwn(before.characters, cid) : undefined;
    const ac = cid ? getOwn(after.characters, cid) : undefined;
    let b: unknown = null; let a: unknown = null; let noop = false;
    const beforeList = (key: "goals" | "conditions" | "inventory" | "knows"): string[] => bc && Array.isArray(bc[key]) ? bc[key] : [];
    const afterList = (key: "goals" | "conditions" | "inventory" | "knows"): string[] => ac && Array.isArray(ac[key]) ? ac[key] : [];
    switch (opName) {
      case "move": b = bc ? bc.locationId : null; a = ac ? ac.locationId : null; noop = !!bc && !!ac && bc.locationId === ac.locationId; break;
      case "setMood": b = bc ? bc.mood : null; a = ac ? ac.mood : null; noop = !!bc && !!ac && bc.mood === ac.mood; break;
      case "setAliveStatus": b = bc ? bc.aliveStatus : null; a = ac ? ac.aliveStatus : null; noop = !!bc && !!ac && bc.aliveStatus === ac.aliveStatus; break;
      case "learnFact": case "forgetFact": {
        b = bc ? beforeList("knows").slice() : []; a = ac ? afterList("knows").slice() : [];
        const fid = typeof raw.factId === "string" ? raw.factId : "";
        noop = (bc ? beforeList("knows").includes(fid) : false) === (ac ? afterList("knows").includes(fid) : false);
        break;
      }
      case "addFact": {
        const fid = typeof raw.factId === "string" ? raw.factId : "";
        const bf = getOwn(before.facts, fid) || null; const af = getOwn(after.facts, fid) || null;
        b = bf; a = af; noop = (!bf && !af) || (!!bf && !!af && bf.content === af.content && bf.certainty === af.certainty);
        break;
      }
      case "removeFact": {
        const fid = typeof raw.factId === "string" ? raw.factId : "";
        const bf = getOwn(before.facts, fid) || null;
        b = bf; a = null; noop = !bf;
        break;
      }
      case "addThread": {
        const tid = typeof raw.threadId === "string" ? raw.threadId : "";
        const bt = getOwn(before.threads, tid) || null; const at = getOwn(after.threads, tid) || null;
        b = bt ? bt.status : null; a = at ? at.status : (typeof raw.status === "string" && raw.status ? raw.status : "open");
        noop = !!bt && !!at && bt.status === at.status && bt.note === at.note;
        break;
      }
      case "removeThread": {
        const tid = typeof raw.threadId === "string" ? raw.threadId : "";
        const bt = getOwn(before.threads, tid);
        b = bt ? bt.status : null; a = null; noop = !bt;
        break;
      }
      case "addLocation": b = null; a = getOwn(after.locations, typeof raw.locationId === "string" ? raw.locationId : "") ? "新地点" : null; noop = hasOwnKey(before.locations, typeof raw.locationId === "string" ? raw.locationId : ""); break;
      case "advanceThread": {
        const tid = typeof raw.threadId === "string" ? raw.threadId : "";
        const bt = getOwn(before.threads, tid); const at = getOwn(after.threads, tid);
        b = bt ? bt.status : null; a = at ? at.status : (typeof raw.status === "string" ? raw.status : null);
        noop = !!bt && !!at && bt.status === at.status && bt.note === at.note;
        break;
      }
      case "addGoal": case "removeGoal": { const v = typeof raw.goal === "string" ? raw.goal : ""; b = beforeList("goals").includes(v) ? v : null; a = afterList("goals").includes(v) ? v : null; noop = beforeList("goals").includes(v) === afterList("goals").includes(v); break; }
      case "addCondition": case "removeCondition": { const v = typeof raw.condition === "string" ? raw.condition : ""; b = beforeList("conditions").includes(v) ? v : null; a = afterList("conditions").includes(v) ? v : null; noop = beforeList("conditions").includes(v) === afterList("conditions").includes(v); break; }
      case "addItem": case "removeItem": { const v = typeof raw.item === "string" ? raw.item : ""; b = beforeList("inventory").includes(v) ? v : null; a = afterList("inventory").includes(v) ? v : null; noop = beforeList("inventory").includes(v) === afterList("inventory").includes(v); break; }
      case "setRelationship": {
        const tid = typeof raw.targetId === "string" ? raw.targetId : "";
        const br = bc && Array.isArray(bc.relationships) ? bc.relationships.find(r => r.target === tid) : undefined;
        const ar = ac && Array.isArray(ac.relationships) ? ac.relationships.find(r => r.target === tid) : undefined;
        b = fmtRel(br); a = fmtRel(ar);
        noop = (!br && !ar) || (!!br && !!ar && br.stance === ar.stance && br.trust === ar.trust);
        break;
      }
      case "removeRelationship": {
        const tid = typeof raw.targetId === "string" ? raw.targetId : "";
        const br = bc && Array.isArray(bc.relationships) ? bc.relationships.find(r => r.target === tid) : undefined;
        const ar = ac && Array.isArray(ac.relationships) ? ac.relationships.find(r => r.target === tid) : undefined;
        b = fmtRel(br); a = fmtRel(ar); noop = !br && !ar;
        break;
      }
      case "introduceCharacter": b = bc ? "(已在场)" : null; a = ac ? (ac.mood || "新人物") : null; noop = !!bc; break;
      case "recallCharacter": b = bc ? "(不在场)" : null; a = ac ? "(已召回入场)" : null; noop = !bc || !ac; break;
      default: break;
    }
    return { seq, op: (o && (o as DeltaOperation).id) || String(i), characterId: cid, targetId, kind: opName, before: b, after: a, evidence: o ? o.evidence : undefined, ...(noop ? { noop: true } : {}) };
  });
}

/**
 * 反转一组操作生成逆向操作（回退/撤销写成新的只追加事件，不删除历史）。
 * - 以 before（该批操作应用前的状态）为准；批量整体反转结果可回到 before。
 * - introduceCharacter / addLocation 不可逆，跳过。
 * - removeFact 逆转时同时恢复 before 中知道该事实的角色的 knows。
 * - setRelationship 在 before 原本无该关系时，逆操作为 removeRelationship（不伪造 neutral/0 关系）。
 * - 逆操作 id 保证唯一：undo-<原 id>（同源多条时为 undo-<原 id>-1...；原 op 无 id 时用 undo-op-<下标>）。
 */
export function invertOperations(before: WorldState, ops: DeltaOperation[]): DeltaOperation[] {
  const bstate = hydrateState(before);
  const list = Array.isArray(ops) ? ops : [];
  const out: DeltaOperation[] = [];
  const used = new Set<string>();
  for (let idx = list.length - 1; idx >= 0; idx--) {
    const o = list[idx];
    if (!o || typeof o !== "object") continue;
    const d = o.op as unknown as Record<string, unknown> | undefined;
    if (!d || typeof d !== "object") continue;
    const opName = typeof d.op === "string" ? d.op : "";
    const baseId = "undo-" + (typeof o.id === "string" && o.id ? o.id : "op-" + idx);
    const nextId = (): string => { let id = baseId; let n = 0; while (used.has(id)) { n++; id = baseId + "-" + n; } used.add(id); return id; };
    const cid = typeof d.characterId === "string" ? d.characterId : "";
    const c = isSafeId(cid) ? getOwn(bstate.characters, cid) : undefined;
    if (opName === "introduceCharacter" || opName === "addLocation" || opName === "recallCharacter") continue;
    switch (opName) {
      case "move": if (c && typeof c.locationId === "string") out.push({ id: nextId(), op: { op: "move", characterId: cid, toLocationId: c.locationId } }); break;
      case "setMood": if (c) out.push({ id: nextId(), op: { op: "setMood", characterId: cid, mood: c.mood } }); break;
      case "setAliveStatus": if (c) out.push({ id: nextId(), op: { op: "setAliveStatus", characterId: cid, status: c.aliveStatus } }); break;
      case "setRelationship": {
        const targetId = typeof d.targetId === "string" ? d.targetId : "";
        if (!isSafeId(cid) || !isSafeId(targetId)) break;
        const r = c && Array.isArray(c.relationships) ? c.relationships.find(x => x.target === targetId) : undefined;
        if (r) out.push({ id: nextId(), op: { op: "setRelationship", characterId: cid, targetId, stance: r.stance, trust: r.trust } });
        else out.push({ id: nextId(), op: { op: "removeRelationship", characterId: cid, targetId } });
        break;
      }
      case "removeRelationship": {
        const targetId = typeof d.targetId === "string" ? d.targetId : "";
        if (!isSafeId(cid) || !isSafeId(targetId)) break;
        const r = c && Array.isArray(c.relationships) ? c.relationships.find(x => x.target === targetId) : undefined;
        if (r) out.push({ id: nextId(), op: { op: "setRelationship", characterId: cid, targetId, stance: r.stance, trust: r.trust } });
        break;
      }
      case "addCondition": { const v = typeof d.condition === "string" ? d.condition : null; if (c && v !== null && !c.conditions.includes(v)) out.push({ id: nextId(), op: { op: "removeCondition", characterId: cid, condition: v } }); break; }
      case "removeCondition": { const v = typeof d.condition === "string" ? d.condition : null; if (c && v !== null && c.conditions.includes(v)) out.push({ id: nextId(), op: { op: "addCondition", characterId: cid, condition: v } }); break; }
      case "addGoal": { const v = typeof d.goal === "string" ? d.goal : null; if (c && v !== null && !c.goals.includes(v)) out.push({ id: nextId(), op: { op: "removeGoal", characterId: cid, goal: v } }); break; }
      case "removeGoal": { const v = typeof d.goal === "string" ? d.goal : null; if (c && v !== null && c.goals.includes(v)) out.push({ id: nextId(), op: { op: "addGoal", characterId: cid, goal: v } }); break; }
      case "addItem": { const v = typeof d.item === "string" ? d.item : null; if (c && v !== null && !c.inventory.includes(v)) out.push({ id: nextId(), op: { op: "removeItem", characterId: cid, item: v } }); break; }
      case "removeItem": { const v = typeof d.item === "string" ? d.item : null; if (c && v !== null && c.inventory.includes(v)) out.push({ id: nextId(), op: { op: "addItem", characterId: cid, item: v } }); break; }
      case "learnFact": { const fid = typeof d.factId === "string" ? d.factId : ""; if (c && isSafeId(fid) && !c.knows.includes(fid)) out.push({ id: nextId(), op: { op: "forgetFact", characterId: cid, factId: fid } }); break; }
      case "forgetFact": { const fid = typeof d.factId === "string" ? d.factId : ""; if (c && isSafeId(fid) && c.knows.includes(fid)) out.push({ id: nextId(), op: { op: "learnFact", characterId: cid, factId: fid } }); break; }
      case "addFact": {
        const fid = typeof d.factId === "string" ? d.factId : "";
        if (!isSafeId(fid)) break;
        const prev = getOwn(bstate.facts, fid);
        if (prev) {
          out.push({ id: nextId(), op: { op: "addFact", factId: fid, content: prev.content, certainty: prev.certainty } });
        } else out.push({ id: nextId(), op: { op: "removeFact", factId: fid } });
        break;
      }
      case "removeFact": {
        const fid = typeof d.factId === "string" ? d.factId : "";
        if (!isSafeId(fid)) break;
        const prev = getOwn(bstate.facts, fid);
        if (prev) {
          out.push({ id: nextId(), op: { op: "addFact", factId: fid, content: prev.content, certainty: prev.certainty } });
          for (const [kcid, kc] of Object.entries(bstate.characters)) {
            if (Array.isArray(kc.knows) && kc.knows.includes(fid)) out.push({ id: nextId(), op: { op: "learnFact", characterId: kcid, factId: fid } });
          }
        }
        break;
      }
      case "addThread": {
        const tid = typeof d.threadId === "string" ? d.threadId : "";
        if (!isSafeId(tid)) break;
        const prev = getOwn(bstate.threads, tid);
        if (prev) out.push({ id: nextId(), op: { op: "addThread", threadId: tid, status: prev.status as never, note: prev.note } });
        else out.push({ id: nextId(), op: { op: "removeThread", threadId: tid } });
        break;
      }
      case "removeThread": {
        const tid = typeof d.threadId === "string" ? d.threadId : "";
        if (!isSafeId(tid)) break;
        const prev = getOwn(bstate.threads, tid);
        if (prev) out.push({ id: nextId(), op: { op: "addThread", threadId: tid, status: prev.status as never, note: prev.note } });
        break;
      }
      case "advanceThread": {
        const tid = typeof d.threadId === "string" ? d.threadId : "";
        if (!isSafeId(tid)) break;
        const prev = getOwn(bstate.threads, tid);
        if (prev) out.push({ id: nextId(), op: { op: "advanceThread", threadId: tid, status: prev.status as never, note: prev.note } });
        else out.push({ id: nextId(), op: { op: "removeThread", threadId: tid } });
        break;
      }
      default: break;
    }
  }
  return out;
}

/** 事件内第 opIndex 个 op 执行前的状态（基于事件前状态 before + 同事件前序操作）。 */
export function stateBeforeOperation(before: WorldState, ops: DeltaOperation[], opIndex: number): WorldState {
  const base = hydrateState(before);
  if (!Array.isArray(ops) || opIndex <= 0) return base;
  const prev = ops.slice(0, Math.min(opIndex, ops.length));
  return applyOperations(base, prev, base.seq);
}

/** 按「事件内该 op 执行前的中间状态」生成单条 op 的逆操作（供单操作撤销使用，修复同事件同字段多次操作时回退错值）。 */
export function invertOperationAt(before: WorldState, ops: DeltaOperation[], opIndex: number): DeltaOperation[] {
  if (!Array.isArray(ops) || opIndex < 0 || opIndex >= ops.length) return [];
  const mid = stateBeforeOperation(before, ops, opIndex);
  const target = ops[opIndex];
  if (!target) return [];
  return invertOperations(mid, [target]);
}
