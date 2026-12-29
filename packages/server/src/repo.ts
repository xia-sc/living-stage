// 仓储：读写 SQLite；所有状态变更走同一事务入口。动态状态 = 事件流投影。
import { inTransaction, type Db } from "./db.ts";
import { emptyState, applyOperations, replay, initCharacter, cloneState, type WorldState } from "../../engine/src/state.ts";
import type {
  BranchMeta, ChapterMeta, CharacterState, DeltaOperation, EventRecord, FactMeta, LocationMeta, LoreEntry,
  SceneMeta, ThreadMeta, TurnRecord, ScriptMeta,
} from "../../engine/src/types.ts";

const nowIso = () => new Date().toISOString();
const newId = (p: string) => p + "-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6);

export interface CreateScriptInput {
  meta: ScriptMeta;
  characters: { id: string; name: string; profile: Record<string, unknown>; state: Partial<CharacterState> }[];
  locations: LocationMeta[];
  chapters?: ChapterMeta[];
  scenes?: SceneMeta[];
  lore?: LoreEntry[];
  threads?: ThreadMeta[];
  facts?: FactMeta[];
}

export class Repo {
  db: Db;
  constructor(db: Db) { this.db = db; }

  createScript(input: CreateScriptInput): { scriptId: string; branchId: string } {
    const scriptId = input.meta.id || newId("script");
    const branchId = newId("branch");
    const state: WorldState = emptyState();
    for (const c of input.characters) {
      state.characters[c.id] = initCharacter(c.id, { ...c.state, locationId: c.state.locationId || input.locations[0]?.id || "" });
    }
    for (const l of input.locations) state.locations[l.id] = { conditions: l.conditions.slice() };
    for (const f of input.facts || []) state.facts[f.id] = { content: f.content, certainty: f.certainty };
    for (const t of input.threads || []) state.threads[t.id] = { status: t.status, note: t.note };
    const meta = { ...input.meta, id: scriptId };
    return inTransaction(this.db, () => {
      this.db.prepare("INSERT INTO scripts(id, meta_json, initial_state_json, created_at) VALUES(?,?,?,?)")
        .run(scriptId, JSON.stringify(meta), JSON.stringify(state), nowIso());
      this.db.prepare("INSERT INTO branches(id, script_id, name, from_seq, base_state_json, created_at) VALUES(?,?,?,?,?,?)")
        .run(branchId, scriptId, "main", 0, JSON.stringify(state), nowIso());
      for (const c of input.characters) {
        this.db.prepare("INSERT INTO characters(id, script_id, name, profile_json, initial_state_json) VALUES(?,?,?,?,?)")
          .run(c.id, scriptId, c.name, JSON.stringify(c.profile || {}), JSON.stringify(state.characters[c.id]));
      }
      for (const l of input.locations) {
        this.db.prepare("INSERT INTO locations(id, script_id, name, description, exits_json, conditions_json) VALUES(?,?,?,?,?,?)")
          .run(l.id, scriptId, l.name, l.description || "", JSON.stringify(l.exits || []), JSON.stringify(l.conditions || []));
      }
      (input.chapters || []).forEach((ch, i) => {
        this.db.prepare("INSERT INTO chapters(id, script_id, title, goal, synopsis, state, summary, ord) VALUES(?,?,?,?,?,?,?,?)")
          .run(ch.id, scriptId, ch.title, ch.goal || "", ch.synopsis || "", ch.state || "open", ch.summary || "", i);
      });
      (input.scenes || []).forEach((sc, i) => {
        this.db.prepare("INSERT INTO scenes(id, script_id, chapter_id, title, location_id, time, mood, goal, entry_condition, exit_condition, cast_json, state, summary, ord) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
          .run(sc.id, scriptId, sc.chapterId, sc.title, sc.locationId || "", sc.time || "", sc.mood || "", sc.goal || "", sc.entryCondition || "", sc.exitCondition || "", JSON.stringify(sc.cast || []), sc.state || "open", sc.summary || "", i);
      });
      for (const e of input.lore || []) {
        this.db.prepare("INSERT INTO lore_entries(id, script_id, title, content, keys_json, constant) VALUES(?,?,?,?,?,?)")
          .run(e.id, scriptId, e.title, e.content, JSON.stringify(e.keys || []), e.constant ? 1 : 0);
      }
      for (const t of input.threads || []) {
        this.db.prepare("INSERT INTO threads(id, script_id, title, status, note, related_json) VALUES(?,?,?,?,?,?)")
          .run(t.id, scriptId, t.title, t.status || "open", t.note || "", JSON.stringify(t.relatedCharacters || []));
      }
      for (const f of input.facts || []) {
        this.db.prepare("INSERT INTO facts(id, script_id, content, certainty, source_turn_id) VALUES(?,?,?,?,?)")
          .run(f.id, scriptId, f.content, f.certainty, f.sourceTurnId);
      }
      this.db.prepare("INSERT INTO state_snapshots(branch_id, seq, state_json) VALUES(?,?,?)")
        .run(branchId, 0, JSON.stringify(state));
      return { scriptId, branchId };
    });
  }

  getScript(scriptId: string): ScriptMeta | null {
    const r = this.db.prepare("SELECT meta_json FROM scripts WHERE id = ?").get(scriptId) as { meta_json?: string } | undefined;
    return r && r.meta_json ? JSON.parse(r.meta_json) as ScriptMeta : null;
  }
  getInitialState(scriptId: string): WorldState {
    const r = this.db.prepare("SELECT initial_state_json FROM scripts WHERE id = ?").get(scriptId) as { initial_state_json?: string } | undefined;
    return r && r.initial_state_json ? JSON.parse(r.initial_state_json) as WorldState : emptyState();
  }
  getMainBranch(scriptId: string): BranchMeta {
    const r = this.db.prepare("SELECT * FROM branches WHERE script_id = ? ORDER BY created_at LIMIT 1").get(scriptId) as Record<string, string> | undefined;
    if (!r) throw new Error("剧本没有分支：" + scriptId);
    return { id: r.id!, scriptId, name: r.name!, fromSeq: Number(r.from_seq) || 0, createdAt: r.created_at! };
  }
  getBranch(branchId: string): (BranchMeta & { baseState: WorldState }) | null {
    const r = this.db.prepare("SELECT * FROM branches WHERE id = ?").get(branchId) as Record<string, string> | undefined;
    if (!r) return null;
    return { id: r.id!, scriptId: r.script_id!, name: r.name!, fromSeq: Number(r.from_seq) || 0, createdAt: r.created_at!, baseState: JSON.parse(r.base_state_json!) as WorldState };
  }
  listCharacters(scriptId: string): { id: string; name: string; profile: Record<string, unknown> }[] {
    return (this.db.prepare("SELECT id, name, profile_json FROM characters WHERE script_id = ?").all(scriptId) as { id: string; name: string; profile_json: string }[])
      .map(r => ({ id: r.id, name: r.name, profile: JSON.parse(r.profile_json) }));
  }
  listLocations(scriptId: string): LocationMeta[] {
    return (this.db.prepare("SELECT * FROM locations WHERE script_id = ?").all(scriptId) as Record<string, string>[]).map(r => ({
      id: r.id!, name: r.name!, description: r.description || "", exits: JSON.parse(r.exits_json || "[]"), conditions: JSON.parse(r.conditions_json || "[]"),
    }));
  }
  listChapters(scriptId: string): ChapterMeta[] {
    return (this.db.prepare("SELECT * FROM chapters WHERE script_id = ? ORDER BY ord").all(scriptId) as Record<string, string>[]).map(r => ({
      id: r.id!, scriptId, title: r.title!, goal: r.goal || "", synopsis: r.synopsis || "", state: (r.state === "done" ? "done" : "open"), summary: r.summary || "",
    }));
  }
  listScenes(scriptId: string): SceneMeta[] {
    return (this.db.prepare("SELECT * FROM scenes WHERE script_id = ? ORDER BY ord").all(scriptId) as Record<string, string>[]).map(r => ({
      id: r.id!, scriptId, chapterId: r.chapter_id!, title: r.title!, locationId: r.location_id || "", time: r.time || "", mood: r.mood || "", goal: r.goal || "",
      entryCondition: r.entry_condition || "", exitCondition: r.exit_condition || "", cast: JSON.parse(r.cast_json || "[]"), state: (r.state === "done" ? "done" : "open"), summary: r.summary || "", order: Number(r.ord) || 0,
    }));
  }
  getScene(scriptId: string, sceneId: string): SceneMeta | null { return this.listScenes(scriptId).find(s => s.id === sceneId) || null; }
  listLore(scriptId: string): LoreEntry[] {
    return (this.db.prepare("SELECT * FROM lore_entries WHERE script_id = ?").all(scriptId) as Record<string, string>[]).map(r => ({
      id: r.id!, scriptId, title: r.title!, content: r.content!, keys: JSON.parse(r.keys_json || "[]"), constant: r.constant === "1",
    }));
  }
  listThreads(scriptId: string): ThreadMeta[] {
    return (this.db.prepare("SELECT * FROM threads WHERE script_id = ?").all(scriptId) as Record<string, string>[]).map(r => ({
      id: r.id!, scriptId, title: r.title!, status: r.status as ThreadMeta["status"], note: r.note || "", relatedCharacters: JSON.parse(r.related_json || "[]"),
    }));
  }

  listEvents(branchId: string): EventRecord[] {
    return (this.db.prepare("SELECT * FROM events WHERE branch_id = ? ORDER BY seq").all(branchId) as Record<string, string | number | null>[]).map(r => ({
      seq: Number(r.seq), scriptId: r.script_id as string, branchId: r.branch_id as string, turnId: (r.turn_id as string) || null,
      source: r.source as EventRecord["source"], operations: JSON.parse(r.operations_json as string) as DeltaOperation[],
      evidence: (r.evidence as string) || undefined, createdAt: r.created_at as string,
    }));
  }

  /** 在事务内追加一个事件并写入投影快照。seq 由数据库自增分配。 */
  appendEvent(branchId: string, turnId: string | null, source: EventRecord["source"], operations: DeltaOperation[], evidence?: string): EventRecord {
    return inTransaction(this.db, () => {
      const branch = this.getBranch(branchId);
      if (!branch) throw new Error("分支不存在：" + branchId);
      const prior = this.stateAt(branchId, Infinity);
      const info = this.db.prepare("INSERT INTO events(script_id, branch_id, turn_id, source, operations_json, evidence, created_at) VALUES(?,?,?,?,?,?,?)")
        .run(branch.scriptId, branchId, turnId, source, JSON.stringify(operations), evidence ?? null, nowIso());
      const seq = Number(info.lastInsertRowid);
      const after = applyOperations(prior, operations, seq);
      this.db.prepare("INSERT OR REPLACE INTO state_snapshots(branch_id, seq, state_json) VALUES(?,?,?)").run(branchId, seq, JSON.stringify(after));
      return { seq, scriptId: branch.scriptId, branchId, turnId, source, operations, evidence, createdAt: nowIso() };
    });
  }

  /** 分支在某序号的投影：先找快照，找不到则重放。 */
  stateAt(branchId: string, seq = Infinity): WorldState {
    const branch = this.getBranch(branchId);
    if (!branch) throw new Error("分支不存在：" + branchId);
    const events = this.listEvents(branchId).filter(e => e.seq <= seq);
    const maxSeq = events.length ? events[events.length - 1]!.seq : 0;
    const snap = this.db.prepare("SELECT state_json FROM state_snapshots WHERE branch_id = ? AND seq = ?").get(branchId, maxSeq) as { state_json?: string } | undefined;
    if (snap && snap.state_json) return JSON.parse(snap.state_json) as WorldState;
    return replay(events, branch.baseState, seq);
  }

  /** 校验：重放结果与投影快照一致。 */
  verifyReplay(branchId: string): { ok: boolean; replayed: WorldState; projected: WorldState } {
    const branch = this.getBranch(branchId);
    if (!branch) throw new Error("分支不存在：" + branchId);
    const events = this.listEvents(branchId);
    const replayed = replay(events, branch.baseState, Infinity);
    const projected = this.stateAt(branchId, Infinity);
    return { ok: JSON.stringify(replayed) === JSON.stringify(projected), replayed, projected };
  }

  listTurns(branchId: string): TurnRecord[] {
    return (this.db.prepare("SELECT * FROM turns WHERE branch_id = ? ORDER BY idx").all(branchId) as Record<string, string>[]).map(r => ({
      id: r.id!, scriptId: r.script_id!, branchId: r.branch_id!, sceneId: r.scene_id!, index: Number(r.idx), speaker: r.speaker!, input: r.input!,
      blocks: JSON.parse(r.blocks_json || "[]"), manifest: r.manifest_json ? JSON.parse(r.manifest_json) : null, createdAt: r.created_at!,
    }));
  }
  insertTurn(turn: TurnRecord, stateResult: unknown): void {
    inTransaction(this.db, () => {
      this.db.prepare("INSERT INTO turns(id, script_id, branch_id, scene_id, idx, speaker, input, blocks_json, manifest_json, state_result_json, created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
        .run(turn.id, turn.scriptId, turn.branchId, turn.sceneId, turn.index, turn.speaker, turn.input, JSON.stringify(turn.blocks), JSON.stringify(turn.manifest), JSON.stringify(stateResult ?? null), turn.createdAt);
    });
  }

  /** 回退到某序号：把当前状态与目标状态的差异写成一条 system 事件（只追加，不删历史）。返回事件；无差异时返回 null。 */
  rollback(branchId: string, toSeq: number): EventRecord | null {
    const current = this.stateAt(branchId, Infinity);
    const target = this.stateAt(branchId, toSeq);
    const ops: DeltaOperation[] = [];
    let n = 0;
    const add = (op: DeltaOperation["op"]) => { ops.push({ id: "rb-" + (++n), op }); };
    for (const cid of Object.keys(current.characters)) {
      const cur = current.characters[cid]!;
      const t = target.characters[cid];
      if (!t) continue;
      if (cur.aliveStatus !== t.aliveStatus) add({ op: "setAliveStatus", characterId: cid, status: t.aliveStatus });
      if (cur.locationId !== t.locationId) add({ op: "move", characterId: cid, toLocationId: t.locationId });
      if (cur.mood !== t.mood) add({ op: "setMood", characterId: cid, mood: t.mood });
      for (const cond of t.conditions) if (!cur.conditions.includes(cond)) add({ op: "addCondition", characterId: cid, condition: cond });
      for (const cond of cur.conditions) if (!t.conditions.includes(cond)) add({ op: "removeCondition", characterId: cid, condition: cond });
      for (const g of t.goals) if (!cur.goals.includes(g)) add({ op: "addGoal", characterId: cid, goal: g });
      for (const g of cur.goals) if (!t.goals.includes(g)) add({ op: "removeGoal", characterId: cid, goal: g });
      for (const it of t.inventory) if (!cur.inventory.includes(it)) add({ op: "addItem", characterId: cid, item: it });
      for (const it of cur.inventory) if (!t.inventory.includes(it)) add({ op: "removeItem", characterId: cid, item: it });
      for (const k of t.knows) if (!cur.knows.includes(k)) add({ op: "learnFact", characterId: cid, factId: k });
      for (const k of cur.knows) if (!t.knows.includes(k)) add({ op: "forgetFact", characterId: cid, factId: k });
      const ids = new Set([...cur.relationships.map(r => r.target), ...t.relationships.map(r => r.target)]);
      for (const tid of ids) {
        const a = cur.relationships.find(r => r.target === tid);
        const b = t.relationships.find(r => r.target === tid);
        if (!b && !a) continue;
        const aV = a ? { stance: a.stance, trust: a.trust } : { stance: "neutral" as const, trust: 0 };
        const bV = b ? { stance: b.stance, trust: b.trust } : { stance: "neutral" as const, trust: 0 };
        if (aV.stance !== bV.stance || aV.trust !== bV.trust) add({ op: "setRelationship", characterId: cid, targetId: tid, stance: bV.stance, trust: bV.trust });
      }
    }
    for (const tid of Object.keys(current.threads)) {
      const c = current.threads[tid]!; const t = target.threads[tid];
      if (!t) continue;
      if (c.status !== t.status || c.note !== t.note) add({ op: "advanceThread", threadId: tid, status: t.status as never, note: t.note });
    }
    for (const fid of Object.keys(current.facts)) {
      const c = current.facts[fid]!; const t = target.facts[fid];
      if (!t) continue;
      if (c.content !== t.content || c.certainty !== t.certainty) add({ op: "addFact", factId: fid, content: t.content, certainty: t.certainty });
    }
    if (!ops.length) return null;
    return this.appendEvent(branchId, null, "system", ops, "rollback to seq " + toSeq);
  }
  /** 从某序号分叉新分支：基线状态 = 源分支该序号投影，之后事件互相独立。 */
  createBranch(scriptId: string, fromBranchId: string, fromSeq: number, name: string): BranchMeta {
    const src = this.getBranch(fromBranchId);
    if (!src) throw new Error("分支不存在：" + fromBranchId);
    const baseState = this.stateAt(fromBranchId, fromSeq);
    const id = newId("branch");
    inTransaction(this.db, () => {
      this.db.prepare("INSERT INTO branches(id, script_id, name, from_seq, base_state_json, created_at) VALUES(?,?,?,?,?,?)")
        .run(id, scriptId, name, fromSeq, JSON.stringify(baseState), nowIso());
      this.db.prepare("INSERT INTO state_snapshots(branch_id, seq, state_json) VALUES(?,?,?)")
        .run(id, 0, JSON.stringify(baseState));
    });
    return this.getBranch(id)! as BranchMeta;
  }
}
