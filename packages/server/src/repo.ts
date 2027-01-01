// 仓储：读写 SQLite；所有状态变更走同一事务入口。动态状态 = 事件流投影。
import { inTransaction, type Db } from "./db.ts";
import { emptyState, applyOperations, replay, initCharacter, cloneState, invertOperations, hydrateState, stateBeforeOperation, invertOperationAt, getOwn, type WorldState } from "../../engine/src/state.ts";
import { buildFtsQuery, buildSearchGrams } from "../../engine/src/context.ts";
import type {
  BranchMeta, ChapterMeta, CharacterLifecycle, CharacterMeta, CharacterScope, CharacterState, CharacterTier, DeltaOperation, EventRecord, FactMeta, LocationMeta, LoreEntry,
  SceneMeta, ThreadMeta, TurnRecord, ScriptMeta, SummaryMeta,
} from "../../engine/src/types.ts";

const nowIso = () => new Date().toISOString();
const newId = (p: string) => p + "-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6);

/** 业务错误：资源不存在（HTTP 404）。 */
export class RepoNotFoundError extends Error { constructor(message: string) { super(message); this.name = "RepoNotFoundError"; } }
/** 业务错误：状态冲突（HTTP 409；部分删除类业务冲突由路由映射为 400）。 */
export class RepoConflictError extends Error { constructor(message: string) { super(message); this.name = "RepoConflictError"; } }

function relValue(c: { relationships?: { target: string; stance: string; trust: number }[] } | undefined, targetId: string): unknown {
  if (!c || !Array.isArray(c.relationships)) return null;
  const r = c.relationships.find(x => x.target === targetId);
  return r ? { stance: r.stance, trust: r.trust } : null;
}
/** 取某条 op 在其来源状态上的“相关效果值”，用于判断操作是否仍生效 / 是否被后续事件覆盖。 */
function opEffectSnapshot(state: WorldState, opObj: Record<string, unknown>): string {
  const opName = typeof opObj.op === "string" ? opObj.op : "";
  const cid = typeof opObj.characterId === "string" ? opObj.characterId : "";
  const c = cid ? getOwn(state.characters, cid) : undefined;
  const boolList = (arr: string[] | undefined, v: unknown): string => JSON.stringify(!!Array.isArray(arr) && typeof v === "string" && arr.includes(v));
  switch (opName) {
    case "move": return JSON.stringify(c ? c.locationId : null);
    case "setMood": return JSON.stringify(c ? c.mood : null);
    case "setAliveStatus": return JSON.stringify(c ? c.aliveStatus : null);
    case "addCondition": case "removeCondition": return boolList(c?.conditions, opObj.condition);
    case "addGoal": case "removeGoal": return boolList(c?.goals, opObj.goal);
    case "addItem": case "removeItem": return boolList(c?.inventory, opObj.item);
    case "learnFact": case "forgetFact": return boolList(c?.knows, opObj.factId);
    case "setRelationship": case "removeRelationship": return JSON.stringify(relValue(c, typeof opObj.targetId === "string" ? opObj.targetId : ""));
    case "addFact": case "removeFact": { const f = getOwn(state.facts, typeof opObj.factId === "string" ? opObj.factId : ""); return JSON.stringify(f ? { content: f.content, certainty: f.certainty } : null); }
    case "addThread": case "removeThread": case "advanceThread": { const t = getOwn(state.threads, typeof opObj.threadId === "string" ? opObj.threadId : ""); return JSON.stringify(t ? { status: t.status, note: t.note } : null); }
    default: return "null";
  }
}

export interface InnerMonologueRecord { id: string; scriptId: string; branchId: string; sceneId: string; characterId: string; text: string; createdAt: string }
export interface CharacterSeed {
  id: string; name: string; profile: Record<string, unknown>; state: Partial<CharacterState>;
  tier?: CharacterTier; scope?: CharacterScope; scopeRef?: string | null; lifecycle?: CharacterLifecycle;
  aliases?: string[]; purpose?: string; relatedThreads?: string[]; avatar?: string;
}
export interface CreateScriptInput {
  meta: ScriptMeta;
  characters: CharacterSeed[];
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

  private buildInitialState(input: CreateScriptInput): WorldState {
    const state: WorldState = emptyState();
    for (const c of input.characters) {
      state.characters[c.id] = initCharacter(c.id, { ...c.state, locationId: c.state.locationId || input.locations[0]?.id || "" });
    }
    for (const l of input.locations) state.locations[l.id] = { conditions: l.conditions.slice() };
    for (const f of input.facts || []) state.facts[f.id] = { content: f.content, certainty: f.certainty };
    for (const t of input.threads || []) state.threads[t.id] = { status: t.status, note: t.note };
    return state;
  }

  /** 插入剧本内容行（人物 / 地点 / 章 / 场 / 设定 + FTS / 线索 / 事实）；createScript 与 replaceScriptContent 共用。 */
  private insertScriptContent(scriptId: string, input: CreateScriptInput, state: WorldState): void {
    for (const c of input.characters) {
      const tier: CharacterTier = c.tier || "lead";
      const scope: CharacterScope = c.scope || (tier === "arc" ? "chapter" : tier === "bit" ? "scene" : "script");
      this.db.prepare("INSERT INTO characters(id, script_id, name, profile_json, initial_state_json, tier, scope, scope_ref, lifecycle, aliases_json, purpose, related_threads_json, avatar) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(c.id, scriptId, c.name, JSON.stringify(c.profile || {}), JSON.stringify(state.characters[c.id]), tier, scope, c.scopeRef || null, c.lifecycle || "active", JSON.stringify(c.aliases || []), c.purpose || "", JSON.stringify(c.relatedThreads || []), c.avatar || "");
    }
    for (const l of input.locations) {
      this.db.prepare("INSERT INTO locations(id, script_id, name, description, exits_json, conditions_json) VALUES(?,?,?,?,?,?)")
        .run(l.id, scriptId, l.name, l.description || "", JSON.stringify(l.exits || []), JSON.stringify(l.conditions || []));
    }
    (input.chapters || []).forEach((ch, i) => {
      this.db.prepare("INSERT INTO chapters(id, script_id, title, goal, synopsis, state, summary, ord, background, origin) VALUES(?,?,?,?,?,?,?,?,?,?)")
        .run(ch.id, scriptId, ch.title, ch.goal || "", ch.synopsis || "", ch.state || "open", ch.summary || "", i, ch.background || "", ch.origin === "generated" ? "generated" : "manual");
    });
    (input.scenes || []).forEach((sc, i) => {
      this.db.prepare("INSERT INTO scenes(id, script_id, chapter_id, title, location_id, time, mood, goal, entry_condition, exit_condition, cast_json, ensemble_json, state, summary, ord, background, ambient, origin) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(sc.id, scriptId, sc.chapterId, sc.title, sc.locationId || "", sc.time || "", sc.mood || "", sc.goal || "", sc.entryCondition || "", sc.exitCondition || "", JSON.stringify(sc.cast || []), JSON.stringify(sc.ensemble || []), sc.state || "open", sc.summary || "", sc.order ?? i, sc.background || "", sc.ambient || "", sc.origin === "generated" ? "generated" : "manual");
    });
    for (const e of input.lore || []) {
      this.db.prepare("INSERT INTO lore_entries(id, script_id, title, content, keys_json, constant) VALUES(?,?,?,?,?,?)")
        .run(e.id, scriptId, e.title, e.content, JSON.stringify(e.keys || []), e.constant ? 1 : 0);
      this.upsertSearchDoc(scriptId, "lore", e.id, e.title + " " + (e.keys || []).join(" ") + " " + e.content);
    }
    for (const t of input.threads || []) {
      this.db.prepare("INSERT INTO threads(id, script_id, title, status, note, related_json) VALUES(?,?,?,?,?,?)")
        .run(t.id, scriptId, t.title, t.status || "open", t.note || "", JSON.stringify(t.relatedCharacters || []));
    }
    for (const f of input.facts || []) {
      this.db.prepare("INSERT INTO facts(id, script_id, content, certainty, source_turn_id) VALUES(?,?,?,?,?)")
        .run(f.id, scriptId, f.content, f.certainty, f.sourceTurnId);
    }
  }

  createScript(input: CreateScriptInput): { scriptId: string; branchId: string } {
    const scriptId = input.meta.id || newId("script");
    const branchId = newId("branch");
    const state = this.buildInitialState(input);
    const meta = { ...input.meta, id: scriptId };
    return inTransaction(this.db, () => {
      this.db.prepare("INSERT INTO scripts(id, meta_json, initial_state_json, created_at) VALUES(?,?,?,?)")
        .run(scriptId, JSON.stringify(meta), JSON.stringify(state), nowIso());
      this.db.prepare("INSERT INTO branches(id, script_id, name, from_seq, base_state_json, created_at) VALUES(?,?,?,?,?,?)")
        .run(branchId, scriptId, "main", 0, JSON.stringify(state), nowIso());
      this.insertScriptContent(scriptId, input, state);
      this.db.prepare("INSERT INTO state_snapshots(branch_id, seq, state_json) VALUES(?,?,?)")
        .run(branchId, 0, JSON.stringify(state));
      return { scriptId, branchId };
    });
  }

  /** Authoring 增量更新：仅允许无回合 / 事件 / 额外分支的剧本原地替换内容（保留 scriptId 与主线分支，重置初始状态与快照 0）。 */
  replaceScriptContent(scriptId: string, input: CreateScriptInput): { scriptId: string; branchId: string } {
    if (!this.getScript(scriptId)) throw new RepoNotFoundError("剧本不存在：" + scriptId);
    const branch = this.getMainBranch(scriptId);
    const count = (table: string) => Number((this.db.prepare("SELECT COUNT(*) AS n FROM " + table + " WHERE script_id = ?").get(scriptId) as { n?: number } | undefined)?.n || 0);
    if (count("turns") > 0 || count("events") > 0 || count("branches") > 1) throw new RepoConflictError("该剧本已有回合、事件或分支，不能整体替换内容");
    const state = this.buildInitialState(input);
    const meta = { ...input.meta, id: scriptId };
    return inTransaction(this.db, () => {
      this.db.prepare("UPDATE scripts SET meta_json = ?, initial_state_json = ? WHERE id = ?").run(JSON.stringify(meta), JSON.stringify(state), scriptId);
      this.db.prepare("DELETE FROM search_fts WHERE script_id = ?").run(scriptId);
      this.db.prepare("DELETE FROM inner_monologues WHERE script_id = ?").run(scriptId);
      this.db.prepare("DELETE FROM director_drafts WHERE script_id = ?").run(scriptId);
      this.db.prepare("DELETE FROM summaries WHERE script_id = ?").run(scriptId);
      this.db.prepare("DELETE FROM characters WHERE script_id = ?").run(scriptId);
      this.db.prepare("DELETE FROM locations WHERE script_id = ?").run(scriptId);
      this.db.prepare("DELETE FROM chapters WHERE script_id = ?").run(scriptId);
      this.db.prepare("DELETE FROM scenes WHERE script_id = ?").run(scriptId);
      this.db.prepare("DELETE FROM lore_entries WHERE script_id = ?").run(scriptId);
      this.db.prepare("DELETE FROM threads WHERE script_id = ?").run(scriptId);
      this.db.prepare("DELETE FROM facts WHERE script_id = ?").run(scriptId);
      this.db.prepare("UPDATE branches SET base_state_json = ?, from_seq = 0 WHERE id = ?").run(JSON.stringify(state), branch.id);
      this.db.prepare("DELETE FROM state_snapshots WHERE branch_id = ?").run(branch.id);
      this.db.prepare("INSERT INTO state_snapshots(branch_id, seq, state_json) VALUES(?,?,?)").run(branch.id, 0, JSON.stringify(state));
      this.insertScriptContent(scriptId, input, state);
      return { scriptId, branchId: branch.id };
    });
  }

  listScripts(): ScriptMeta[] {
    return (this.db.prepare("SELECT meta_json FROM scripts ORDER BY created_at").all() as { meta_json: string }[]).map(r => JSON.parse(r.meta_json) as ScriptMeta);
  }
  getScript(scriptId: string): ScriptMeta | null {
    const r = this.db.prepare("SELECT meta_json FROM scripts WHERE id = ?").get(scriptId) as { meta_json?: string } | undefined;
    return r && r.meta_json ? JSON.parse(r.meta_json) as ScriptMeta : null;
  }
  getInitialState(scriptId: string): WorldState {
    const r = this.db.prepare("SELECT initial_state_json FROM scripts WHERE id = ?").get(scriptId) as { initial_state_json?: string } | undefined;
    return r && r.initial_state_json ? hydrateState(JSON.parse(r.initial_state_json)) : emptyState();
  }
  getMainBranch(scriptId: string): BranchMeta {
    const r = this.db.prepare("SELECT * FROM branches WHERE script_id = ? ORDER BY created_at, rowid LIMIT 1").get(scriptId) as Record<string, string> | undefined;
    if (!r) throw new Error("剧本没有分支：" + scriptId);
    return { id: r.id!, scriptId, name: r.name!, fromSeq: Number(r.from_seq) || 0, parentBranchId: (r.parent_branch_id as string) || null, createdAt: r.created_at! };
  }
  getBranch(branchId: string): (BranchMeta & { baseState: WorldState }) | null {
    const r = this.db.prepare("SELECT * FROM branches WHERE id = ?").get(branchId) as Record<string, string> | undefined;
    if (!r) return null;
    return { id: r.id!, scriptId: r.script_id!, name: r.name!, fromSeq: Number(r.from_seq) || 0, parentBranchId: (r.parent_branch_id as string) || null, createdAt: r.created_at!, baseState: hydrateState(JSON.parse(r.base_state_json!)) };
  }
  listCharacters(scriptId: string): CharacterMeta[] {
    return (this.db.prepare("SELECT * FROM characters WHERE script_id = ?").all(scriptId) as Record<string, string | number | null>[]).map(r => ({
      id: r.id as string, scriptId, name: r.name as string, profile: JSON.parse((r.profile_json as string) || "{}"),
      tier: ((r.tier as string) || "lead") as CharacterTier, scope: ((r.scope as string) || "script") as CharacterScope, scopeRef: (r.scope_ref as string) || null,
      lifecycle: ((r.lifecycle as string) || "active") as CharacterLifecycle,
      aliases: JSON.parse((r.aliases_json as string) || "[]") as string[], purpose: (r.purpose as string) || "",
      relatedThreads: JSON.parse((r.related_threads_json as string) || "[]") as string[],
      firstSeenSeq: r.first_seen_seq == null ? null : Number(r.first_seen_seq), lastSeenSeq: r.last_seen_seq == null ? null : Number(r.last_seen_seq), avatar: (r.avatar as string) || "",
    }));
  }
  getCharacter(scriptId: string, characterId: string): CharacterMeta | null {
    return this.listCharacters(scriptId).find(c => c.id === characterId) || null;
  }
  listLocations(scriptId: string): LocationMeta[] {
    return (this.db.prepare("SELECT * FROM locations WHERE script_id = ?").all(scriptId) as Record<string, string>[]).map(r => ({
      id: r.id!, name: r.name!, description: r.description || "", exits: JSON.parse(r.exits_json || "[]"), conditions: JSON.parse(r.conditions_json || "[]"),
    }));
  }
  listChapters(scriptId: string): ChapterMeta[] {
    return (this.db.prepare("SELECT * FROM chapters WHERE script_id = ? ORDER BY ord").all(scriptId) as Record<string, string>[]).map(r => ({
      id: r.id!, scriptId, title: r.title!, goal: r.goal || "", synopsis: r.synopsis || "", state: (r.state === "done" ? "done" : "open"), summary: r.summary || "", background: (r.background as string) || "", origin: (r.origin === "generated" ? "generated" : "manual"),
    }));
  }
  listScenes(scriptId: string): SceneMeta[] {
    return (this.db.prepare("SELECT * FROM scenes WHERE script_id = ? ORDER BY ord").all(scriptId) as Record<string, string>[]).map(r => ({
      id: r.id!, scriptId, chapterId: r.chapter_id!, title: r.title!, locationId: r.location_id || "", time: r.time || "", mood: r.mood || "", goal: r.goal || "",
      entryCondition: r.entry_condition || "", exitCondition: r.exit_condition || "", cast: JSON.parse(r.cast_json || "[]"), ensemble: JSON.parse(r.ensemble_json || "[]"), state: (r.state === "done" ? "done" : "open"), summary: r.summary || "", background: (r.background as string) || "", ambient: (r.ambient as string) || "", origin: (r.origin === "generated" ? "generated" : "manual"), order: Number(r.ord) || 0,
    }));
  }
  getScene(scriptId: string, sceneId: string): SceneMeta | null { return this.listScenes(scriptId).find(s => s.id === sceneId) || null; }
  listLore(scriptId: string): LoreEntry[] {
    return (this.db.prepare("SELECT * FROM lore_entries WHERE script_id = ?").all(scriptId) as Record<string, string>[]).map(r => ({
      id: r.id!, scriptId, title: r.title!, content: r.content!, keys: JSON.parse(r.keys_json || "[]"), constant: Number(r.constant) === 1,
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
    if (snap && snap.state_json) return hydrateState(JSON.parse(snap.state_json));
    return replay(events, branch.baseState, seq);
  }

  /** 该分支当前最大事件序号（无事件为 0）。 */
  maxEventSeq(branchId: string): number {
    const r = this.db.prepare("SELECT COALESCE(MAX(seq), 0) AS m FROM events WHERE branch_id = ?").get(branchId) as { m?: number } | undefined;
    return Number(r && r.m) || 0;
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
      ...(() => { const parsed = r.input_parts_json ? JSON.parse(r.input_parts_json) : []; return Array.isArray(parsed) && parsed.length ? { inputParts: parsed } : {}; })(),
      blocks: JSON.parse(r.blocks_json || "[]"), swipes: JSON.parse(r.swipes_json || "[]"), manifest: r.manifest_json ? JSON.parse(r.manifest_json) : null, stateResult: r.state_result_json ? JSON.parse(r.state_result_json) : null, createdAt: r.created_at!,
    }));
  }
  insertTurn(turn: TurnRecord, stateResult: unknown): void {
    inTransaction(this.db, () => {
      this.db.prepare("INSERT INTO turns(id, script_id, branch_id, scene_id, idx, speaker, input, input_parts_json, blocks_json, swipes_json, manifest_json, state_result_json, created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(turn.id, turn.scriptId, turn.branchId, turn.sceneId, turn.index, turn.speaker, turn.input, JSON.stringify(turn.inputParts || []), JSON.stringify(turn.blocks), JSON.stringify(turn.swipes || []), JSON.stringify(turn.manifest), JSON.stringify(stateResult ?? null), turn.createdAt);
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
        if (!b && a) { add({ op: "removeRelationship", characterId: cid, targetId: tid }); continue; }
        const aV = a ? { stance: a.stance, trust: a.trust } : { stance: "neutral" as const, trust: 0 };
        const bV = b ? { stance: b.stance, trust: b.trust } : { stance: "neutral" as const, trust: 0 };
        if (aV.stance !== bV.stance || aV.trust !== bV.trust) add({ op: "setRelationship", characterId: cid, targetId: tid, stance: bV.stance, trust: bV.trust });
      }
    }
    for (const tid of Object.keys(current.threads)) {
      const c = current.threads[tid]!; const t = target.threads[tid];
      if (!t) { add({ op: "removeThread", threadId: tid }); continue; }
      if (c.status !== t.status || c.note !== t.note) add({ op: "advanceThread", threadId: tid, status: t.status as never, note: t.note });
    }
    for (const tid of Object.keys(target.threads)) {
      if (current.threads[tid]) continue;
      const t = target.threads[tid]!; add({ op: "addThread", threadId: tid, status: t.status as never, note: t.note });
    }
    for (const fid of Object.keys(current.facts)) {
      const c = current.facts[fid]!; const t = target.facts[fid];
      if (!t) { add({ op: "removeFact", factId: fid }); continue; }
      if (c.content !== t.content || c.certainty !== t.certainty) add({ op: "addFact", factId: fid, content: t.content, certainty: t.certainty });
    }
    for (const fid of Object.keys(target.facts)) {
      if (current.facts[fid]) continue;
      const t = target.facts[fid]!; add({ op: "addFact", factId: fid, content: t.content, certainty: t.certainty });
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
      this.db.prepare("INSERT INTO branches(id, script_id, parent_branch_id, name, from_seq, base_state_json, created_at) VALUES(?,?,?,?,?,?,?)")
        .run(id, scriptId, fromBranchId, name, fromSeq, JSON.stringify(baseState), nowIso());
      this.db.prepare("INSERT INTO state_snapshots(branch_id, seq, state_json) VALUES(?,?,?)")
        .run(id, 0, JSON.stringify(baseState));
    });
    return this.getBranch(id)! as BranchMeta;
  }

  /** 新增人物行（状态由 introduceCharacter 事件引入投影）。 */
  addCharacter(scriptId: string, input: { id?: string; name: string; profile?: Record<string, unknown>; tier?: CharacterTier; scope?: CharacterScope; scopeRef?: string | null; lifecycle?: CharacterLifecycle; aliases?: string[]; purpose?: string; relatedThreads?: string[]; }): string {
    const id = input.id || newId("char");
    const tier: CharacterTier = input.tier || "lead";
    const scope: CharacterScope = input.scope || (tier === "arc" ? "chapter" : tier === "bit" ? "scene" : "script");
    inTransaction(this.db, () => {
      this.db.prepare("INSERT INTO characters(id, script_id, name, profile_json, initial_state_json, tier, scope, scope_ref, lifecycle, aliases_json, purpose, related_threads_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(id, scriptId, input.name, JSON.stringify(input.profile || {}), JSON.stringify(initCharacter(id, undefined)), tier, scope, input.scopeRef || null, input.lifecycle || "active", JSON.stringify(input.aliases || []), input.purpose || "", JSON.stringify(input.relatedThreads || []));
    });
    return id;
  }
  /** 更新人物表元数据 / 档案（静态）；返回更新后的人物。 */
  updateCharacterMeta(scriptId: string, characterId: string, patch: Record<string, unknown>): CharacterMeta {
    const cur = this.getCharacter(scriptId, characterId);
    if (!cur) throw new RepoNotFoundError("角色不存在：" + characterId);
    const sets: string[] = []; const vals: unknown[] = [];
    const put = (col: string, v: unknown) => { sets.push(col + " = ?"); vals.push(v); };
    if (typeof patch.name === "string" && patch.name.trim()) put("name", patch.name.trim());
    if (patch.profile !== undefined) put("profile_json", JSON.stringify(patch.profile));
    if (typeof patch.tier === "string") put("tier", patch.tier);
    if (typeof patch.scope === "string") put("scope", patch.scope);
    if (patch.scopeRef !== undefined) put("scope_ref", patch.scopeRef || null);
    if (typeof patch.lifecycle === "string") put("lifecycle", patch.lifecycle);
    if (patch.aliases !== undefined) put("aliases_json", JSON.stringify(patch.aliases));
    if (patch.purpose !== undefined) put("purpose", String(patch.purpose || ""));
    if (patch.relatedThreads !== undefined) put("related_threads_json", JSON.stringify(patch.relatedThreads));
    if (typeof patch.avatar === "string") put("avatar", patch.avatar);
    if (sets.length) { vals.push(scriptId, characterId); this.db.prepare("UPDATE characters SET " + sets.join(", ") + " WHERE script_id = ? AND id = ?").run(...(vals as never[])); }
    return this.getCharacter(scriptId, characterId)!;
  }
  updateSceneCast(scriptId: string, sceneId: string, cast: string[]): void {
    this.db.prepare("UPDATE scenes SET cast_json = ? WHERE script_id = ? AND id = ?").run(JSON.stringify(cast), scriptId, sceneId);
  }
  addLoreEntries(scriptId: string, entries: { id?: string; title: string; content: string; keys?: string[]; constant?: boolean }[]): LoreEntry[] {
    const out: LoreEntry[] = [];
    inTransaction(this.db, () => {
      for (const e of entries) {
        const id = e.id || newId("lore");
        this.db.prepare("INSERT INTO lore_entries(id, script_id, title, content, keys_json, constant) VALUES(?,?,?,?,?,?)")
          .run(id, scriptId, e.title, e.content, JSON.stringify(e.keys || []), e.constant ? 1 : 0);
        this.upsertSearchDoc(scriptId, "lore", id, e.title + " " + (e.keys || []).join(" ") + " " + e.content);
        out.push({ id, scriptId, title: e.title, content: e.content, keys: e.keys || [], constant: !!e.constant });
      }
    });
    return out;
  }
  getSetting(key: string): unknown | null {
    const r = this.db.prepare("SELECT value_json FROM settings WHERE key = ?").get(key) as { value_json?: string } | undefined;
    return r && r.value_json ? JSON.parse(r.value_json) : null;
  }
  setSetting(key: string, value: unknown): void {
    this.db.prepare("INSERT OR REPLACE INTO settings(key, value_json) VALUES(?, ?)").run(key, JSON.stringify(value));
  }
  /** M3 建议 5：私密内心独白——按 剧本 / 分支 / 我的角色 存取，不进入回合 / 事件 / 状态。 */
  listMonologues(scriptId: string, branchId: string, characterId: string): InnerMonologueRecord[] {
    return (this.db.prepare("SELECT * FROM inner_monologues WHERE script_id = ? AND branch_id = ? AND character_id = ? ORDER BY created_at, rowid").all(scriptId, branchId, characterId) as Record<string, string>[]).map(r => ({
      id: r.id!, scriptId: r.script_id!, branchId: r.branch_id!, sceneId: r.scene_id!, characterId: r.character_id!, text: r.text!, createdAt: r.created_at!,
    }));
  }
  addMonologue(scriptId: string, branchId: string, sceneId: string, characterId: string, text: string): InnerMonologueRecord {
    const id = "mono-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6); const createdAt = new Date().toISOString();
    this.db.prepare("INSERT INTO inner_monologues(id, script_id, branch_id, scene_id, character_id, text, created_at) VALUES(?,?,?,?,?,?,?)").run(id, scriptId, branchId, sceneId, characterId, text, createdAt);
    return { id, scriptId, branchId, sceneId, characterId, text, createdAt };
  }
  deleteMonologue(scriptId: string, branchId: string, characterId: string, id: string): boolean {
    const info = this.db.prepare("DELETE FROM inner_monologues WHERE id = ? AND script_id = ? AND branch_id = ? AND character_id = ?").run(id, scriptId, branchId, characterId);
    return Number((info as { changes?: number | bigint }).changes || 0) > 0;
  }
  /** 撤销某事件的单条操作：按事件内该 op 执行前的中间状态生成逆向操作；若操作已失效或被后续事件覆盖则拒绝（不覆盖新值、禁止重复撤销）。 */
  revertOp(branchId: string, seq: number, opIndex: number): { ok: boolean; event?: EventRecord; error?: string; conflict?: boolean } {
    const events = this.listEvents(branchId);
    const ev = events.find(e => e.seq === seq);
    if (!ev) return { ok: false, error: "事件不存在" };
    if (!Number.isInteger(opIndex) || opIndex < 0 || opIndex >= ev.operations.length) return { ok: false, error: "操作不存在" };
    const op = ev.operations[opIndex];
    if (!op || !op.op || typeof op.op !== "object") return { ok: false, error: "操作不存在" };
    const opObj = op.op as unknown as Record<string, unknown>;
    const opName = typeof opObj.op === "string" ? opObj.op : "";
    if (opName === "introduceCharacter" || opName === "addLocation" || opName === "recallCharacter") return { ok: false, error: "该操作不可撤销" };
    const before = this.stateAt(branchId, seq - 1);
    const mid = stateBeforeOperation(before, ev.operations, opIndex);
    const afterOp = applyOperations(mid, [op], ev.seq);
    const current = this.stateAt(branchId, Infinity);
    const midVal = opEffectSnapshot(mid, opObj);
    const afterVal = opEffectSnapshot(afterOp, opObj);
    if (midVal === afterVal) return { ok: false, error: "该操作未产生实际变化，无需撤销" };
    if (opEffectSnapshot(current, opObj) !== afterVal) return { ok: false, error: "该操作已被后续变更覆盖，无法撤销", conflict: true };
    const inv = invertOperationAt(before, ev.operations, opIndex);
    if (!inv.length) return { ok: false, error: "该操作不可撤销" };
    const event = this.appendEvent(branchId, null, "system", inv, "revert " + seq + ":" + opIndex);
    return { ok: true, event };
  }

  updateScriptMeta(scriptId: string, patch: Record<string, unknown>): ScriptMeta {
    const cur = this.getScript(scriptId); if (!cur) throw new RepoNotFoundError("剧本不存在：" + scriptId);
    const next: ScriptMeta = { ...cur };
    if (typeof patch.title === "string" && patch.title.trim()) next.title = patch.title.trim();
    if (typeof patch.premise === "string") next.premise = patch.premise;
    if (typeof patch.intro === "string") next.intro = patch.intro;
    if (typeof patch.cover === "string") { if (patch.cover === "") delete next.cover; else next.cover = patch.cover; }
    if (typeof patch.playerCharacterId === "string") { if (patch.playerCharacterId === "") delete next.playerCharacterId; else next.playerCharacterId = patch.playerCharacterId; }
    if (patch.mode === "director" || patch.mode === "immersive") next.mode = patch.mode;
    if (typeof patch.suggestionsEnabled === "boolean") next.suggestionsEnabled = patch.suggestionsEnabled;
    if (patch.source === "manual" || patch.source === "demo" || patch.source === "workshop") next.source = patch.source;
    if (Array.isArray(patch.tags)) next.tags = patch.tags.map(String).map(s => s.trim()).filter(Boolean).slice(0, 20);
    if (patch.workshop && typeof patch.workshop === "object" && !Array.isArray(patch.workshop)) next.workshop = patch.workshop as ScriptMeta["workshop"];
    if (typeof patch.style === "string") next.style = patch.style;
    if (typeof patch.narratorTone === "string") next.narratorTone = patch.narratorTone;
    if (Array.isArray(patch.rules)) next.rules = patch.rules.map(String).filter(Boolean);
    this.db.prepare("UPDATE scripts SET meta_json = ? WHERE id = ?").run(JSON.stringify(next), scriptId);
    return next;
  }
  addChapter(scriptId: string, input: { title: string; goal?: string; synopsis?: string; origin?: "manual" | "generated" }): ChapterMeta {
    const id = newId("chapter");
    const ordRow = this.db.prepare("SELECT COALESCE(MAX(ord), -1) + 1 AS n FROM chapters WHERE script_id = ?").get(scriptId) as { n: number };
    const origin = input.origin === "generated" ? "generated" : "manual";
    this.db.prepare("INSERT INTO chapters(id, script_id, title, goal, synopsis, state, summary, ord, origin) VALUES(?,?,?,?,?,?,?,?,?)").run(id, scriptId, input.title, input.goal || "", input.synopsis || "", "open", "", ordRow.n, origin);
    return { id, scriptId, title: input.title, goal: input.goal || "", synopsis: input.synopsis || "", state: "open", summary: "", origin };
  }
  updateChapter(scriptId: string, chapterId: string, patch: Record<string, unknown>): ChapterMeta {
    const sets: string[] = []; const vals: unknown[] = [];
    const put = (col: string, v: unknown) => { sets.push(col + " = ?"); vals.push(v); };
    if (typeof patch.title === "string") put("title", patch.title);
    if (typeof patch.goal === "string") put("goal", patch.goal);
    if (typeof patch.synopsis === "string") put("synopsis", patch.synopsis);
    if (patch.state === "open" || patch.state === "done") put("state", patch.state);
    if (typeof patch.summary === "string") put("summary", patch.summary);
    if (typeof patch.background === "string") put("background", patch.background);
    if (patch.origin === "manual" || patch.origin === "generated") put("origin", patch.origin);
    if (sets.length) { vals.push(scriptId, chapterId); this.db.prepare("UPDATE chapters SET " + sets.join(", ") + " WHERE script_id = ? AND id = ?").run(...(vals as never[])); }
    const ch = this.listChapters(scriptId).find(c => c.id === chapterId); if (!ch) throw new RepoNotFoundError("章不存在：" + chapterId); return ch;
  }
  deleteChapter(scriptId: string, chapterId: string): void {
    inTransaction(this.db, () => {
      const n = (this.db.prepare("SELECT COUNT(*) AS n FROM scenes WHERE script_id = ? AND chapter_id = ?").get(scriptId, chapterId) as { n: number }).n;
      if (n > 0) throw new RepoConflictError("该章下还有场次，请先删除或移动场次");
      this.db.prepare("DELETE FROM chapters WHERE script_id = ? AND id = ?").run(scriptId, chapterId);
      this.db.prepare("DELETE FROM summaries WHERE script_id = ? AND scope = 'chapter' AND ref_id = ?").run(scriptId, chapterId);
      this.deleteSearchDoc(scriptId, "summary", "chapter:" + chapterId);
    });
  }
  addScene(scriptId: string, input: { chapterId: string; title: string; locationId?: string; time?: string; mood?: string; goal?: string; entryCondition?: string; exitCondition?: string; cast?: string[]; ensemble?: string[]; origin?: "manual" | "generated" }): SceneMeta {
    const id = newId("scene");
    const ordRow = this.db.prepare("SELECT COALESCE(MAX(ord), -1) + 1 AS n FROM scenes WHERE script_id = ?").get(scriptId) as { n: number };
    const origin = input.origin === "generated" ? "generated" : "manual";
    this.db.prepare("INSERT INTO scenes(id, script_id, chapter_id, title, location_id, time, mood, goal, entry_condition, exit_condition, cast_json, ensemble_json, state, summary, ord, origin) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(id, scriptId, input.chapterId, input.title, input.locationId || "", input.time || "", input.mood || "", input.goal || "", input.entryCondition || "", input.exitCondition || "", JSON.stringify(input.cast || []), JSON.stringify(input.ensemble || []), "open", "", ordRow.n, origin);
    return this.getScene(scriptId, id)!;
  }
  updateScene(scriptId: string, sceneId: string, patch: Record<string, unknown>): SceneMeta {
    const sets: string[] = []; const vals: unknown[] = [];
    const put = (col: string, v: unknown) => { sets.push(col + " = ?"); vals.push(v); };
    const map: [string, string][] = [["chapterId", "chapter_id"], ["title", "title"], ["locationId", "location_id"], ["time", "time"], ["mood", "mood"], ["goal", "goal"], ["entryCondition", "entry_condition"], ["exitCondition", "exit_condition"], ["state", "state"], ["summary", "summary"], ["order", "ord"], ["background", "background"], ["ambient", "ambient"], ["origin", "origin"]];
    for (const [k, col] of map) if (patch[k] !== undefined) put(col, patch[k]);
    if (Array.isArray(patch.cast)) put("cast_json", JSON.stringify(patch.cast.map(String)));
    if (Array.isArray(patch.ensemble)) put("ensemble_json", JSON.stringify(patch.ensemble.map(String)));
    if (sets.length) { vals.push(scriptId, sceneId); this.db.prepare("UPDATE scenes SET " + sets.join(", ") + " WHERE script_id = ? AND id = ?").run(...(vals as never[])); }
    const sc = this.getScene(scriptId, sceneId); if (!sc) throw new RepoNotFoundError("场次不存在：" + sceneId); return sc;
  }
  deleteScene(scriptId: string, sceneId: string): void {
    inTransaction(this.db, () => {
      const n = (this.db.prepare("SELECT COUNT(*) AS n FROM turns WHERE script_id = ? AND scene_id = ?").get(scriptId, sceneId) as { n: number }).n;
      if (n > 0) throw new RepoConflictError("该场次已有回合记录，无法删除");
      this.db.prepare("DELETE FROM scenes WHERE script_id = ? AND id = ?").run(scriptId, sceneId);
      this.db.prepare("DELETE FROM summaries WHERE script_id = ? AND scope = 'scene' AND ref_id = ?").run(scriptId, sceneId);
      this.db.prepare("DELETE FROM inner_monologues WHERE script_id = ? AND scene_id = ?").run(scriptId, sceneId);
      this.deleteSearchDoc(scriptId, "summary", "scene:" + sceneId);
    });
  }
  addLocation(scriptId: string, input: { name: string; description?: string; exits?: string[]; conditions?: string[] }): LocationMeta {
    const id = newId("loc");
    this.db.prepare("INSERT INTO locations(id, script_id, name, description, exits_json, conditions_json) VALUES(?,?,?,?,?,?)").run(id, scriptId, input.name, input.description || "", JSON.stringify(input.exits || []), JSON.stringify(input.conditions || []));
    return { id, name: input.name, description: input.description || "", exits: input.exits || [], conditions: input.conditions || [] };
  }
  updateLocation(scriptId: string, locationId: string, patch: Record<string, unknown>): LocationMeta {
    const sets: string[] = []; const vals: unknown[] = []; const put = (col: string, v: unknown) => { sets.push(col + " = ?"); vals.push(v); };
    if (typeof patch.name === "string") put("name", patch.name);
    if (typeof patch.description === "string") put("description", patch.description);
    if (Array.isArray(patch.exits)) put("exits_json", JSON.stringify(patch.exits.map(String)));
    if (Array.isArray(patch.conditions)) put("conditions_json", JSON.stringify(patch.conditions.map(String)));
    if (sets.length) { vals.push(scriptId, locationId); this.db.prepare("UPDATE locations SET " + sets.join(", ") + " WHERE script_id = ? AND id = ?").run(...(vals as never[])); }
    const loc = this.listLocations(scriptId).find(l => l.id === locationId); if (!loc) throw new RepoNotFoundError("地点不存在：" + locationId); return loc;
  }
  updateLoreEntry(scriptId: string, loreId: string, patch: Record<string, unknown>): LoreEntry {
    const sets: string[] = []; const vals: unknown[] = []; const put = (col: string, v: unknown) => { sets.push(col + " = ?"); vals.push(v); };
    if (typeof patch.title === "string") put("title", patch.title);
    if (typeof patch.content === "string") put("content", patch.content);
    if (Array.isArray(patch.keys)) put("keys_json", JSON.stringify(patch.keys.map(String)));
    if (patch.constant !== undefined) put("constant", patch.constant ? 1 : 0);
    if (sets.length) { vals.push(scriptId, loreId); this.db.prepare("UPDATE lore_entries SET " + sets.join(", ") + " WHERE script_id = ? AND id = ?").run(...(vals as never[])); }
    const e = this.listLore(scriptId).find(l => l.id === loreId); if (!e) throw new RepoNotFoundError("设定不存在：" + loreId);
    this.upsertSearchDoc(scriptId, "lore", loreId, e.title + " " + e.keys.join(" ") + " " + e.content);
    return e;
  }
  deleteLoreEntry(scriptId: string, loreId: string): void { inTransaction(this.db, () => { this.db.prepare("DELETE FROM lore_entries WHERE script_id = ? AND id = ?").run(scriptId, loreId); this.deleteSearchDoc(scriptId, "lore", loreId); }); }
  addThreadRow(scriptId: string, input: { id?: string; title: string; status?: string; note?: string; relatedCharacters?: string[] }): ThreadMeta {
    const id = input.id || newId("thread");
    this.db.prepare("INSERT INTO threads(id, script_id, title, status, note, related_json) VALUES(?,?,?,?,?,?)").run(id, scriptId, input.title, input.status || "open", input.note || "", JSON.stringify(input.relatedCharacters || []));
    return { id, scriptId, title: input.title, status: (input.status as ThreadMeta["status"]) || "open", note: input.note || "", relatedCharacters: input.relatedCharacters || [] };
  }
  updateThreadMeta(scriptId: string, threadId: string, patch: Record<string, unknown>): ThreadMeta {
    const sets: string[] = []; const vals: unknown[] = []; const put = (col: string, v: unknown) => { sets.push(col + " = ?"); vals.push(v); };
    if (typeof patch.title === "string") put("title", patch.title);
    if (Array.isArray(patch.relatedCharacters)) put("related_json", JSON.stringify(patch.relatedCharacters.map(String)));
    if (sets.length) { vals.push(scriptId, threadId); this.db.prepare("UPDATE threads SET " + sets.join(", ") + " WHERE script_id = ? AND id = ?").run(...(vals as never[])); }
    const th = this.listThreads(scriptId).find(x => x.id === threadId); if (!th) throw new RepoNotFoundError("线索不存在：" + threadId); return th;
  }
  updateTurnStateResult(turnId: string, stateResult: unknown): void {
    this.db.prepare("UPDATE turns SET state_result_json = ? WHERE id = ?").run(JSON.stringify(stateResult ?? null), turnId);
  }
  // ---- M2：摘要（含来源区间）与 FTS5 检索 ----
  private upsertSearchDoc(scriptId: string, kind: string, refId: string, text: string): void {
    this.deleteSearchDoc(scriptId, kind, refId);
    this.db.prepare("INSERT INTO search_fts(script_id, kind, ref_id, grams) VALUES(?,?,?,?)").run(scriptId, kind, refId, buildSearchGrams(text));
  }
  private deleteSearchDoc(scriptId: string, kind: string, refId: string): void {
    this.db.prepare("DELETE FROM search_fts WHERE script_id = ? AND kind = ? AND ref_id = ?").run(scriptId, kind, refId);
  }
  /** FTS5（gram 索引 + bm25）top-k；中文用二元组，英文用整词。失败 / 无查询返回空，由调用方回退。 */
  private searchFtsRefs(scriptId: string, kind: string, texts: string[], limit: number): string[] {
    const q = buildFtsQuery(texts); if (!q) return [];
    try {
      const rows = this.db.prepare("SELECT ref_id, bm25(search_fts) AS rank FROM search_fts WHERE search_fts MATCH ? AND script_id = ? AND kind = ? ORDER BY rank LIMIT ?").all(q, scriptId, kind, limit) as { ref_id?: string }[];
      return rows.map(r => r.ref_id!).filter(Boolean);
    } catch { return []; }
  }
  /** FTS 检索设定（返回 LoreEntry，已按 bm25 排序）；无命中返回空数组。 */
  searchLoreByFts(scriptId: string, texts: string[], limit = 5): LoreEntry[] {
    const ids = this.searchFtsRefs(scriptId, "lore", texts, limit);
    if (!ids.length) return [];
    const all = new Map(this.listLore(scriptId).map(e => [e.id, e]));
    return ids.map(id => all.get(id)).filter((e): e is LoreEntry => !!e);
  }
  /** FTS 检索已生成的摘要（ref 形如 scene:s1 / chapter:c1），返回 refId 列表。 */
  searchSummaryRefsByFts(scriptId: string, texts: string[], limit = 3): string[] {
    return this.searchFtsRefs(scriptId, "summary", texts, limit);
  }
  /** 保存摘要：final 会同步 scenes.summary / chapters.summary 并进 FTS；memory 为场景滚动前情压缩，不进 FTS。 */
  saveSummary(scriptId: string, input: { scope: "scene" | "chapter"; refId: string; kind: string; text: string; fromTurnId?: string | null; toTurnId?: string | null; fromSeq?: number | null; toSeq?: number | null; model?: string }): SummaryMeta {
    const text = String(input.text || "").trim();
    const id = "sum:" + scriptId + ":" + input.scope + ":" + input.refId + ":" + input.kind;
    const createdAt = nowIso();
    const model = input.model || "";
    const meta: SummaryMeta = { scope: input.scope, refId: input.refId, kind: input.kind, fromTurnId: input.fromTurnId ?? null, toTurnId: input.toTurnId ?? null, fromSeq: input.fromSeq ?? null, toSeq: input.toSeq ?? null, model, createdAt };
    inTransaction(this.db, () => {
      this.db.prepare("INSERT OR REPLACE INTO summaries(id, script_id, scope, ref_id, kind, text, from_turn_id, to_turn_id, from_seq, to_seq, model, created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(id, scriptId, input.scope, input.refId, input.kind, text, meta.fromTurnId, meta.toTurnId, meta.fromSeq, meta.toSeq, model, createdAt);
      if (input.kind === "final") {
        if (input.scope === "scene") this.db.prepare("UPDATE scenes SET summary = ? WHERE script_id = ? AND id = ?").run(text, scriptId, input.refId);
        else this.db.prepare("UPDATE chapters SET summary = ? WHERE script_id = ? AND id = ?").run(text, scriptId, input.refId);
        this.upsertSearchDoc(scriptId, "summary", input.scope + ":" + input.refId, text);
      }
    });
    return meta;
  }
  getSummaryMeta(scriptId: string, scope: "scene" | "chapter", refId: string, kind: string = "final"): SummaryMeta | null {
    const r = this.db.prepare("SELECT * FROM summaries WHERE script_id = ? AND scope = ? AND ref_id = ? AND kind = ?").get(scriptId, scope, refId, kind) as Record<string, string | number | null> | undefined;
    if (!r) return null;
    return { scope: r.scope as SummaryMeta["scope"], refId: r.ref_id as string, kind: r.kind as SummaryMeta["kind"], fromTurnId: (r.from_turn_id as string) || null, toTurnId: (r.to_turn_id as string) || null, fromSeq: r.from_seq == null ? null : Number(r.from_seq), toSeq: r.to_seq == null ? null : Number(r.to_seq), model: (r.model as string) || "", createdAt: r.created_at as string };
  }
  /** M3-7 第一人称回顾：按 角色 存储（kind = recap:<playerId>）；无则 null。 */
  getRecap(scriptId: string, playerId: string, scope: "scene" | "chapter", refId: string): { text: string; meta: SummaryMeta } | null {
    const kind = "recap:" + playerId; const meta = this.getSummaryMeta(scriptId, scope, refId, kind); if (!meta) return null;
    const r = this.db.prepare("SELECT text FROM summaries WHERE script_id = ? AND scope = ? AND ref_id = ? AND kind = ?").get(scriptId, scope, refId, kind) as { text?: string } | undefined;
    return r && typeof r.text === "string" ? { text: r.text, meta } : null;
  }
  listSummaryMetas(scriptId: string): SummaryMeta[] {
    return (this.db.prepare("SELECT * FROM summaries WHERE script_id = ?").all(scriptId) as Record<string, string | number | null>[]).map(r => ({
      scope: r.scope as SummaryMeta["scope"], refId: r.ref_id as string, kind: r.kind as SummaryMeta["kind"],
      fromTurnId: (r.from_turn_id as string) || null, toTurnId: (r.to_turn_id as string) || null,
      fromSeq: r.from_seq == null ? null : Number(r.from_seq), toSeq: r.to_seq == null ? null : Number(r.to_seq), model: (r.model as string) || "", createdAt: r.created_at as string,
    }));
  }
  /** 场景滚动前情摘要（自动压缩生成）；无则 null。 */
  getSceneMemory(scriptId: string, sceneId: string): { text: string; meta: SummaryMeta } | null {
    const meta = this.getSummaryMeta(scriptId, "scene", sceneId, "memory"); if (!meta) return null;
    const r = this.db.prepare("SELECT text FROM summaries WHERE script_id = ? AND scope = 'scene' AND ref_id = ? AND kind = 'memory'").get(scriptId, sceneId) as { text?: string } | undefined;
    return r && r.text ? { text: r.text, meta } : null;
  }
  updateTurnBlocks(turnId: string, blocks: unknown[]): void {
    this.db.prepare("UPDATE turns SET blocks_json = ? WHERE id = ?").run(JSON.stringify(blocks), turnId);
  }
  updateTurnBody(turnId: string, blocks: unknown[], swipes: unknown[][]): void {
    this.db.prepare("UPDATE turns SET blocks_json = ?, swipes_json = ? WHERE id = ?").run(JSON.stringify(blocks), JSON.stringify(swipes || []), turnId);
  }
  listBranches(scriptId: string): BranchMeta[] {
    return (this.db.prepare("SELECT * FROM branches WHERE script_id = ? ORDER BY created_at, rowid").all(scriptId) as Record<string, string>[]).map(r => ({
      id: r.id!, scriptId, name: r.name!, fromSeq: Number(r.from_seq) || 0, parentBranchId: (r.parent_branch_id as string) || null, createdAt: r.created_at!,
    }));
  }
  /** 重新开始：清空游玩上下文（回合 / 事件 / 摘要 / 心声 / 导演草案 / 额外分支）并把状态、章场进度恢复到初始；静态剧本资料保留。 */
  resetScriptProgress(scriptId: string): { branchId: string } {
    const script = this.getScript(scriptId);
    if (!script) throw new RepoNotFoundError("剧本不存在：" + scriptId);
    const initial = this.getInitialState(scriptId);
    const initialChars = new Set(Object.keys(initial.characters));
    const main = this.getMainBranch(scriptId);
    return inTransaction(this.db, () => {
      // 游玩中由模型引入的角色不在初始状态里：删除并从场次 cast 中移除
      for (const c of this.listCharacters(scriptId).filter(x => !initialChars.has(x.id))) {
        this.db.prepare("DELETE FROM characters WHERE script_id = ? AND id = ?").run(scriptId, c.id);
        for (const sc of this.listScenes(scriptId)) if (sc.cast.includes(c.id)) this.updateSceneCast(scriptId, sc.id, sc.cast.filter(id => id !== c.id));
      }
      // 初始人物恢复活跃与出场记录（msg 状态由状态投影恢复）
      for (const cid of initialChars) this.db.prepare("UPDATE characters SET lifecycle = 'active', first_seen_seq = NULL, last_seen_seq = NULL WHERE script_id = ? AND id = ?").run(scriptId, cid);
      if (script.playerCharacterId && !initialChars.has(script.playerCharacterId)) this.db.prepare("UPDATE scripts SET meta_json = ? WHERE id = ?").run(JSON.stringify({ ...script, playerCharacterId: undefined }), scriptId);
      this.db.prepare("UPDATE chapters SET state = 'open', summary = '' WHERE script_id = ?").run(scriptId);
      this.db.prepare("UPDATE scenes SET state = 'open', summary = '' WHERE script_id = ?").run(scriptId);
      this.db.prepare("UPDATE facts SET source_turn_id = NULL WHERE script_id = ?").run(scriptId);
      this.db.prepare("DELETE FROM turns WHERE script_id = ?").run(scriptId);
      this.db.prepare("DELETE FROM events WHERE script_id = ?").run(scriptId);
      this.db.prepare("DELETE FROM summaries WHERE script_id = ?").run(scriptId);
      this.db.prepare("DELETE FROM inner_monologues WHERE script_id = ?").run(scriptId);
      this.db.prepare("DELETE FROM director_drafts WHERE script_id = ?").run(scriptId);
      this.db.prepare("DELETE FROM state_snapshots WHERE branch_id IN (SELECT id FROM branches WHERE script_id = ?)").run(scriptId);
      this.db.prepare("DELETE FROM branches WHERE script_id = ? AND id <> ?").run(scriptId, main.id);
      this.db.prepare("UPDATE branches SET base_state_json = ?, from_seq = 0, parent_branch_id = NULL WHERE id = ?").run(JSON.stringify(initial), main.id);
      this.db.prepare("INSERT INTO state_snapshots(branch_id, seq, state_json) VALUES(?,?,?)").run(main.id, 0, JSON.stringify(initial));
      this.rebuildSearchIndex(scriptId);
      return { branchId: main.id };
    });
  }
  /** 删除整本剧本及其全部附属数据（单事务）：章场人物地点设定线索事实、分支快照事件回合摘要心声草案与 FTS；不可恢复。 */
  deleteScript(scriptId: string): void {
    if (!this.getScript(scriptId)) throw new RepoNotFoundError("剧本不存在：" + scriptId);
    inTransaction(this.db, () => {
      this.db.prepare("DELETE FROM search_fts WHERE script_id = ?").run(scriptId);
      this.db.prepare("DELETE FROM inner_monologues WHERE script_id = ?").run(scriptId);
      this.db.prepare("DELETE FROM director_drafts WHERE script_id = ?").run(scriptId);
      this.db.prepare("DELETE FROM summaries WHERE script_id = ?").run(scriptId);
      this.db.prepare("DELETE FROM turns WHERE script_id = ?").run(scriptId);
      this.db.prepare("DELETE FROM state_snapshots WHERE branch_id IN (SELECT id FROM branches WHERE script_id = ?)").run(scriptId);
      this.db.prepare("DELETE FROM events WHERE script_id = ?").run(scriptId);
      this.db.prepare("DELETE FROM branches WHERE script_id = ?").run(scriptId);
      this.db.prepare("DELETE FROM characters WHERE script_id = ?").run(scriptId);
      this.db.prepare("DELETE FROM locations WHERE script_id = ?").run(scriptId);
      this.db.prepare("DELETE FROM chapters WHERE script_id = ?").run(scriptId);
      this.db.prepare("DELETE FROM scenes WHERE script_id = ?").run(scriptId);
      this.db.prepare("DELETE FROM lore_entries WHERE script_id = ?").run(scriptId);
      this.db.prepare("DELETE FROM threads WHERE script_id = ?").run(scriptId);
      this.db.prepare("DELETE FROM facts WHERE script_id = ?").run(scriptId);
      this.db.prepare("DELETE FROM scripts WHERE id = ?").run(scriptId);
    });
  }
  /** 重建某剧本的 FTS 索引：设定 + final 摘要（导入剧本包或需要修复索引时调用）。 */
  rebuildSearchIndex(scriptId: string): void {
    this.db.prepare("DELETE FROM search_fts WHERE script_id = ?").run(scriptId);
    for (const e of this.listLore(scriptId)) this.upsertSearchDoc(scriptId, "lore", e.id, e.title + " " + e.keys.join(" ") + " " + e.content);
    const rows = this.db.prepare("SELECT scope, ref_id, text FROM summaries WHERE script_id = ? AND kind = 'final'").all(scriptId) as { scope?: string; ref_id?: string; text?: string }[];
    for (const s of rows) this.upsertSearchDoc(scriptId, "summary", String(s.scope) + ":" + String(s.ref_id), String(s.text || ""));
  }
}
