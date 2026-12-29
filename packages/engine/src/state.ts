// 事件回放：所有动态状态都是事件流在某序号的投影。纯函数，零 IO。
import type { CharacterState, Delta, DeltaOperation, EventRecord, Stance } from "./types.ts";

export interface WorldState {
  characters: Record<string, CharacterState>;
  locations: Record<string, { conditions: string[] }>;
  threads: Record<string, { status: string; note: string }>;
  facts: Record<string, { content: string; certainty: number }>;
  seq: number;
}

export function emptyState(): WorldState {
  return { characters: {}, locations: {}, threads: {}, facts: {}, seq: 0 };
}

export function initCharacter(id: string, init: Partial<CharacterState> | undefined): CharacterState {
  return {
    id, aliveStatus: "alive", locationId: "", mood: "", goals: [], conditions: [], inventory: [],
    relationships: [], knows: [], lastChangedSeq: 0, ...(init || {}),
  };
}

export function cloneState(s: WorldState): WorldState { return structuredClone(s); }

const STANCES: Stance[] = ["ally", "friendly", "neutral", "wary", "hostile"];
function clampTrust(n: number): number { return Math.max(-100, Math.min(100, Math.round(Number(n) || 0))); }
function normStance(s: string): Stance { return (STANCES.includes(s as Stance) ? (s as Stance) : "neutral"); }

function applyOne(next: WorldState, d: Delta, seq: number): void {
  if (d.op === "setRelationship") {
    if (!next.characters[d.characterId]) next.characters[d.characterId] = initCharacter(d.characterId, undefined);
    const c = next.characters[d.characterId]!;
    const found = c.relationships.find(r => r.target === d.targetId);
    if (found) { found.stance = normStance(d.stance); found.trust = clampTrust(d.trust); }
    else c.relationships.push({ target: d.targetId, stance: normStance(d.stance), trust: clampTrust(d.trust) });
    c.lastChangedSeq = seq;
    return;
  }
  if (d.op === "addFact") {
    next.facts[d.factId] = { content: d.content, certainty: d.certainty };
    return;
  }
  if (d.op === "advanceThread") {
    if (!next.threads[d.threadId]) next.threads[d.threadId] = { status: "open", note: "" };
    const t = next.threads[d.threadId]!;
    t.status = d.status;
    if (d.note !== undefined) t.note = d.note;
    return;
  }
  if (!next.characters[d.characterId]) next.characters[d.characterId] = initCharacter(d.characterId, undefined);
  const c = next.characters[d.characterId]!;
  switch (d.op) {
    case "move": c.locationId = d.toLocationId; break;
    case "setMood": c.mood = d.mood; break;
    case "setAliveStatus": c.aliveStatus = d.status; break;
    case "addCondition": if (!c.conditions.includes(d.condition)) c.conditions.push(d.condition); break;
    case "removeCondition": c.conditions = c.conditions.filter(x => x !== d.condition); break;
    case "addGoal": if (!c.goals.includes(d.goal)) c.goals.push(d.goal); break;
    case "removeGoal": c.goals = c.goals.filter(x => x !== d.goal); break;
    case "addItem": if (!c.inventory.includes(d.item)) c.inventory.push(d.item); break;
    case "removeItem": c.inventory = c.inventory.filter(x => x !== d.item); break;
    case "learnFact": if (!c.knows.includes(d.factId)) c.knows.push(d.factId); break;
    case "forgetFact": c.knows = c.knows.filter(x => x !== d.factId); break;
    default: break;
  }
  c.lastChangedSeq = seq;
}

/** 应用一组操作；调用方须保证已通过 validateOperations。 */
export function applyOperations(state: WorldState, operations: DeltaOperation[], seq: number): WorldState {
  const next = cloneState(state);
  next.seq = seq;
  for (const o of operations) applyOne(next, o.op, seq);
  return next;
}

/** 从事件流按序号重放到 maxSeq（默认全部），得到与运行时一致的投影。 */
export function replay(events: EventRecord[], initial: WorldState, maxSeq = Infinity): WorldState {
  let s = cloneState(initial);
  for (const ev of events) { if (ev.seq > maxSeq) break; s = applyOperations(s, ev.operations, ev.seq); }
  return s;
}

export interface StateDiff { seq: number; op: string; characterId?: string; kind: string; before: unknown; after: unknown; evidence?: string }

/** 逐 op 产出界面展示用的 diff（前值/后值）。 */
export function diffOperations(before: WorldState, after: WorldState, ops: DeltaOperation[], seq: number): StateDiff[] {
  return ops.map((o, i) => {
    const d = o.op;
    const cid = ("characterId" in d) ? d.characterId : undefined;
    let b: unknown = null; let a: unknown = null;
    if (d.op === "move") { b = before.characters[cid!] ? before.characters[cid!]!.locationId : null; a = after.characters[cid!] ? after.characters[cid!]!.locationId : null; }
    else if (d.op === "setMood") { b = before.characters[cid!] ? before.characters[cid!]!.mood : null; a = after.characters[cid!] ? after.characters[cid!]!.mood : null; }
    else if (d.op === "setAliveStatus") { b = before.characters[cid!] ? before.characters[cid!]!.aliveStatus : null; a = after.characters[cid!] ? after.characters[cid!]!.aliveStatus : null; }
    else if (d.op === "learnFact" || d.op === "forgetFact") { b = before.characters[cid!] ? before.characters[cid!]!.knows.slice() : []; a = after.characters[cid!] ? after.characters[cid!]!.knows.slice() : []; }
    else if (d.op === "addFact") { b = before.facts[d.factId] || null; a = after.facts[d.factId] || null; }
    else if (d.op === "advanceThread") { b = before.threads[d.threadId] ? before.threads[d.threadId]!.status : null; a = after.threads[d.threadId] ? after.threads[d.threadId]!.status : null; }
    else { b = before.characters[cid!] ? (before.characters[cid!] as unknown as Record<string, unknown>)[d.op] : null; a = after.characters[cid!] ? (after.characters[cid!] as unknown as Record<string, unknown>)[d.op] : null; }
    return { seq, op: o.id || String(i), characterId: cid, kind: d.op, before: b, after: a, evidence: o.evidence };
  });
}

/** 反转一组操作生成逆向操作（回退/撤销写成新的只追加事件，不删除历史）。addFact / advanceThread 不自动反转。 */
export function invertOperations(before: WorldState, ops: DeltaOperation[]): DeltaOperation[] {
  const out: DeltaOperation[] = [];
  for (const o of [...ops].reverse()) {
    const d = o.op;
    const cid = ("characterId" in d) ? d.characterId : "";
    const c = cid ? before.characters[cid] : undefined;
    const id = "undo-" + o.id;
    switch (d.op) {
      case "move": if (c) out.push({ id, op: { op: "move", characterId: cid, toLocationId: c.locationId } }); break;
      case "setMood": if (c) out.push({ id, op: { op: "setMood", characterId: cid, mood: c.mood } }); break;
      case "setAliveStatus": if (c) out.push({ id, op: { op: "setAliveStatus", characterId: cid, status: c.aliveStatus } }); break;
      case "setRelationship": { const r = c ? c.relationships.find(x => x.target === d.targetId) : undefined; if (r) out.push({ id, op: { op: "setRelationship", characterId: cid, targetId: d.targetId, stance: r.stance, trust: r.trust } }); else if (c) out.push({ id, op: { op: "setRelationship", characterId: cid, targetId: d.targetId, stance: "neutral", trust: 0 } }); break; }
      case "addCondition": if (c && !c.conditions.includes(d.condition)) out.push({ id, op: { op: "removeCondition", characterId: cid, condition: d.condition } }); break;
      case "removeCondition": if (c && c.conditions.includes(d.condition)) out.push({ id, op: { op: "addCondition", characterId: cid, condition: d.condition } }); break;
      case "addGoal": if (c && !c.goals.includes(d.goal)) out.push({ id, op: { op: "removeGoal", characterId: cid, goal: d.goal } }); break;
      case "removeGoal": if (c && c.goals.includes(d.goal)) out.push({ id, op: { op: "addGoal", characterId: cid, goal: d.goal } }); break;
      case "addItem": if (c && !c.inventory.includes(d.item)) out.push({ id, op: { op: "removeItem", characterId: cid, item: d.item } }); break;
      case "removeItem": if (c && c.inventory.includes(d.item)) out.push({ id, op: { op: "addItem", characterId: cid, item: d.item } }); break;
      case "learnFact": if (c && !c.knows.includes(d.factId)) out.push({ id, op: { op: "forgetFact", characterId: cid, factId: d.factId } }); break;
      case "forgetFact": if (c && c.knows.includes(d.factId)) out.push({ id, op: { op: "learnFact", characterId: cid, factId: d.factId } }); break;
      case "addFact": break;
      case "advanceThread": break;
      default: break;
    }
  }
  return out;
}
