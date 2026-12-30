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
  if (d.op === "introduceCharacter") {
    const cur = next.characters[d.characterId];
    if (!cur) next.characters[d.characterId] = initCharacter(d.characterId, { locationId: d.locationId, goals: d.purpose ? [d.purpose] : [] });
    else { cur.locationId = d.locationId; if (d.purpose && !cur.goals.includes(d.purpose)) cur.goals.push(d.purpose); }
    next.characters[d.characterId]!.lastChangedSeq = seq;
    return;
  }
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
  if (d.op === "removeFact") {
    delete next.facts[d.factId];
    for (const c of Object.values(next.characters)) c.knows = c.knows.filter(k => k !== d.factId);
    return;
  }
  if (d.op === "addThread") {
    next.threads[d.threadId] = { status: d.status || "open", note: d.note || "" };
    return;
  }
  if (d.op === "removeThread") {
    delete next.threads[d.threadId];
    return;
  }
  if (d.op === "addLocation") {
    if (!next.locations[d.locationId]) next.locations[d.locationId] = { conditions: [] };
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

export interface StateDiff { seq: number; op: string; characterId?: string; /** M3 建议 1：关系变化的目标角色（setRelationship） */ targetId?: string; kind: string; before: unknown; after: unknown; evidence?: string }

/** 逐 op 产出界面展示用的 diff（前值/后值）。 */
export function diffOperations(before: WorldState, after: WorldState, ops: DeltaOperation[], seq: number): StateDiff[] {
  return ops.map((o, i) => {
    const d = o.op;
    const cid = ("characterId" in d) ? d.characterId : undefined;
    const bc = cid ? before.characters[cid] : undefined;
    const ac = cid ? after.characters[cid] : undefined;
    let b: unknown = null; let a: unknown = null;
    switch (d.op) {
      case "move": b = bc ? bc.locationId : null; a = ac ? ac.locationId : null; break;
      case "setMood": b = bc ? bc.mood : null; a = ac ? ac.mood : null; break;
      case "setAliveStatus": b = bc ? bc.aliveStatus : null; a = ac ? ac.aliveStatus : null; break;
      case "learnFact": case "forgetFact": b = bc ? bc.knows.slice() : []; a = ac ? ac.knows.slice() : []; break;
      case "addFact": b = before.facts[d.factId] || null; a = after.facts[d.factId] || null; break;
      case "removeFact": b = before.facts[d.factId] || null; a = null; break;
      case "addThread": b = null; a = (d.status || "open"); break;
      case "removeThread": b = before.threads[d.threadId]?.status ?? null; a = null; break;
      case "addLocation": b = null; a = "新地点"; break;
      case "advanceThread": b = before.threads[d.threadId] ? before.threads[d.threadId]!.status : null; a = after.threads[d.threadId] ? after.threads[d.threadId]!.status : null; break;
      case "addGoal": case "removeGoal": b = bc && bc.goals.includes(d.goal) ? d.goal : null; a = ac && ac.goals.includes(d.goal) ? d.goal : null; break;
      case "addCondition": case "removeCondition": b = bc && bc.conditions.includes(d.condition) ? d.condition : null; a = ac && ac.conditions.includes(d.condition) ? d.condition : null; break;
      case "addItem": case "removeItem": b = bc && bc.inventory.includes(d.item) ? d.item : null; a = ac && ac.inventory.includes(d.item) ? d.item : null; break;
      case "setRelationship": {
        const br = bc ? bc.relationships.find(r => r.target === d.targetId) : undefined;
        const ar = ac ? ac.relationships.find(r => r.target === d.targetId) : undefined;
        b = br ? br.stance + " · 信任 " + br.trust : null; a = ar ? ar.stance + " · 信任 " + ar.trust : null; break;
      }
      case "introduceCharacter": b = bc ? "(已在场)" : null; a = ac ? (ac.mood || "新人物") : null; break;
      default: break;
    }
    const targetId = d.op === "setRelationship" ? (d as { targetId?: string }).targetId : undefined;
    return { seq, op: o.id || String(i), characterId: cid, targetId, kind: d.op, before: b, after: a, evidence: o.evidence };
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
    if (d.op === "introduceCharacter") continue;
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
      case "addFact": {
        const prev = before.facts[d.factId];
        if (prev) out.push({ id, op: { op: "addFact", factId: d.factId, content: prev.content, certainty: prev.certainty } });
        else out.push({ id, op: { op: "removeFact", factId: d.factId } });
        break;
      }
      case "removeFact": {
        const prev = before.facts[d.factId];
        if (prev) out.push({ id, op: { op: "addFact", factId: d.factId, content: prev.content, certainty: prev.certainty } });
        break;
      }
      case "addThread": {
        const prev = before.threads[d.threadId];
        if (prev) out.push({ id, op: { op: "addThread", threadId: d.threadId, status: prev.status as never, note: prev.note } });
        else out.push({ id, op: { op: "removeThread", threadId: d.threadId } });
        break;
      }
      case "removeThread": {
        const prev = before.threads[d.threadId];
        if (prev) out.push({ id, op: { op: "addThread", threadId: d.threadId, status: prev.status as never, note: prev.note } });
        break;
      }
      case "advanceThread": {
        const prev = before.threads[d.threadId];
        if (prev) out.push({ id, op: { op: "advanceThread", threadId: d.threadId, status: prev.status as never, note: prev.note } });
        break;
      }
      case "addLocation": break;
      default: break;
    }
  }
  return out;
}
