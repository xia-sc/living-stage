// SQLite 访问层：node:sqlite（Node >=22.5 内置，零原生编译依赖）。表结构迁移带版本号。
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export const SCHEMA_VERSION = 9;

const TABLES = [
  `CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS scripts (id TEXT PRIMARY KEY, meta_json TEXT NOT NULL, initial_state_json TEXT NOT NULL, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS branches (id TEXT PRIMARY KEY, script_id TEXT NOT NULL, parent_branch_id TEXT, name TEXT NOT NULL, from_seq INTEGER NOT NULL DEFAULT 0, base_state_json TEXT NOT NULL, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS characters (id TEXT NOT NULL, script_id TEXT NOT NULL, name TEXT NOT NULL, profile_json TEXT NOT NULL, initial_state_json TEXT NOT NULL, tier TEXT NOT NULL DEFAULT 'lead', scope TEXT NOT NULL DEFAULT 'script', scope_ref TEXT, lifecycle TEXT NOT NULL DEFAULT 'active', aliases_json TEXT NOT NULL DEFAULT '[]', purpose TEXT NOT NULL DEFAULT '', related_threads_json TEXT NOT NULL DEFAULT '[]', first_seen_seq INTEGER, last_seen_seq INTEGER, PRIMARY KEY(script_id, id))`,
  `CREATE TABLE IF NOT EXISTS locations (id TEXT NOT NULL, script_id TEXT NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', exits_json TEXT NOT NULL DEFAULT '[]', conditions_json TEXT NOT NULL DEFAULT '[]', PRIMARY KEY(script_id, id))`,
  `CREATE TABLE IF NOT EXISTS chapters (id TEXT NOT NULL, script_id TEXT NOT NULL, title TEXT NOT NULL, goal TEXT NOT NULL DEFAULT '', synopsis TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT 'open', summary TEXT NOT NULL DEFAULT '', ord INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(script_id, id))`,
  `CREATE TABLE IF NOT EXISTS scenes (id TEXT NOT NULL, script_id TEXT NOT NULL, chapter_id TEXT NOT NULL, title TEXT NOT NULL, location_id TEXT NOT NULL DEFAULT '', time TEXT NOT NULL DEFAULT '', mood TEXT NOT NULL DEFAULT '', goal TEXT NOT NULL DEFAULT '', entry_condition TEXT NOT NULL DEFAULT '', exit_condition TEXT NOT NULL DEFAULT '', cast_json TEXT NOT NULL DEFAULT '[]', ensemble_json TEXT NOT NULL DEFAULT '[]', state TEXT NOT NULL DEFAULT 'open', summary TEXT NOT NULL DEFAULT '', ord INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(script_id, id))`,
  `CREATE TABLE IF NOT EXISTS lore_entries (id TEXT NOT NULL, script_id TEXT NOT NULL, title TEXT NOT NULL, content TEXT NOT NULL, keys_json TEXT NOT NULL DEFAULT '[]', constant INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(script_id, id))`,
  `CREATE TABLE IF NOT EXISTS threads (id TEXT NOT NULL, script_id TEXT NOT NULL, title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', note TEXT NOT NULL DEFAULT '', related_json TEXT NOT NULL DEFAULT '[]', PRIMARY KEY(script_id, id))`,
  `CREATE TABLE IF NOT EXISTS facts (id TEXT NOT NULL, script_id TEXT NOT NULL, content TEXT NOT NULL, certainty REAL NOT NULL DEFAULT 1, source_turn_id TEXT, PRIMARY KEY(script_id, id))`,
  `CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY AUTOINCREMENT, script_id TEXT NOT NULL, branch_id TEXT NOT NULL, turn_id TEXT, source TEXT NOT NULL, operations_json TEXT NOT NULL, evidence TEXT, created_at TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS idx_events_branch ON events(branch_id, seq)`,
  `CREATE TABLE IF NOT EXISTS state_snapshots (branch_id TEXT NOT NULL, seq INTEGER NOT NULL, state_json TEXT NOT NULL, PRIMARY KEY(branch_id, seq))`,
  `CREATE TABLE IF NOT EXISTS turns (id TEXT PRIMARY KEY, script_id TEXT NOT NULL, branch_id TEXT NOT NULL, scene_id TEXT NOT NULL, idx INTEGER NOT NULL, speaker TEXT NOT NULL, input TEXT NOT NULL, input_parts_json TEXT NOT NULL DEFAULT '[]', blocks_json TEXT NOT NULL, manifest_json TEXT, state_result_json TEXT, swipes_json TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS idx_turns_branch ON turns(branch_id, idx)`,
  `CREATE TABLE IF NOT EXISTS summaries (id TEXT PRIMARY KEY, script_id TEXT NOT NULL, scope TEXT NOT NULL, ref_id TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, from_turn_id TEXT, to_turn_id TEXT, from_seq INTEGER, to_seq INTEGER, model TEXT, created_at TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS idx_summaries_ref ON summaries(scope, ref_id, kind)`,
  `CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(script_id UNINDEXED, kind UNINDEXED, ref_id UNINDEXED, grams)`,
  `CREATE TABLE IF NOT EXISTS inner_monologues (id TEXT PRIMARY KEY, script_id TEXT NOT NULL, branch_id TEXT NOT NULL, scene_id TEXT NOT NULL, character_id TEXT NOT NULL, text TEXT NOT NULL, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS director_drafts (id TEXT PRIMARY KEY, script_id TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft', payload_json TEXT NOT NULL, source_json TEXT, edited INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS idx_director_drafts_script ON director_drafts(script_id, kind, status, updated_at)`,
  `CREATE INDEX IF NOT EXISTS idx_monologues_branch ON inner_monologues(branch_id, character_id, created_at)`,
];

export type Db = DatabaseSync;

export function openDatabase(path: string): Db {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
  migrate(db);
  return db;
}

const LEGACY_RANKED_TABLES = ["branches", "characters", "locations", "chapters", "scenes", "lore_entries", "threads", "facts", "events", "turns"];

const CHARACTER_COLUMNS: [string, string][] = [
  ["tier", "TEXT NOT NULL DEFAULT 'lead'"], ["scope", "TEXT NOT NULL DEFAULT 'script'"], ["scope_ref", "TEXT"],
  ["lifecycle", "TEXT NOT NULL DEFAULT 'active'"], ["aliases_json", "TEXT NOT NULL DEFAULT '[]'"], ["purpose", "TEXT NOT NULL DEFAULT ''"],
  ["related_threads_json", "TEXT NOT NULL DEFAULT '[]'"], ["first_seen_seq", "INTEGER"], ["last_seen_seq", "INTEGER"],
];
function ensureColumn(db: Db, table: string, col: string, decl: string): void {
  const rows = db.prepare("PRAGMA table_info(" + table + ")").all() as { name?: string }[];
  if (!rows.some(r => r.name === col)) db.exec("ALTER TABLE " + table + " ADD COLUMN " + col + " " + decl);
}

export function migrate(db: Db): void {
  db.exec("BEGIN");
  try {
    // 先读版本（全新库此时还没有 meta 表）。
    const hasMeta = !!db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'meta'").get();
    const row = hasMeta ? (db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value?: string } | undefined) : undefined;
    const cur = Number(row && row.value) || 0;
    // v1 → v2：顶层单位「作品」改名「剧本」；旧库就地重命名，不丢数据。
    if (cur === 1) {
      const hasOld = !!db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'works'").get();
      if (hasOld) {
        db.exec("ALTER TABLE works RENAME TO scripts");
        for (const table of LEGACY_RANKED_TABLES) {
          try { db.exec("ALTER TABLE " + table + " RENAME COLUMN work_id TO script_id"); } catch { /* 列已经是新名 */ }
        }
      }
    }
    for (const sql of TABLES) db.exec(sql);
    // v3：人物表层元数据 + 场次群像（对旧库幂等补列）。
    for (const [col, decl] of CHARACTER_COLUMNS) ensureColumn(db, "characters", col, decl);
    ensureColumn(db, "scenes", "ensemble_json", "TEXT NOT NULL DEFAULT '[]'");
    ensureColumn(db, "branches", "parent_branch_id", "TEXT");
    ensureColumn(db, "turns", "swipes_json", "TEXT NOT NULL DEFAULT '[]'");
    // v7（M3-10 场景氛围层）：章 / 场背景、场环境音、角色头像。
    ensureColumn(db, "chapters", "background", "TEXT NOT NULL DEFAULT ''");
    ensureColumn(db, "scenes", "background", "TEXT NOT NULL DEFAULT ''");
    ensureColumn(db, "scenes", "ambient", "TEXT NOT NULL DEFAULT ''");
    ensureColumn(db, "characters", "avatar", "TEXT NOT NULL DEFAULT ''");
    // v8（M3-A 动态章节导演）：章 / 场来源 + 草案表。
    ensureColumn(db, "chapters", "origin", "TEXT NOT NULL DEFAULT 'manual'");
    ensureColumn(db, "scenes", "origin", "TEXT NOT NULL DEFAULT 'manual'");
    // v9（多段输入）：回合保存结构化的多段输入段。
    ensureColumn(db, "turns", "input_parts_json", "TEXT NOT NULL DEFAULT '[]'");
    // 并发防护：turns(branch_id, idx) 唯一。旧库若已有重复 idx（旧版并发竞态遗留），先按原顺序重排再建唯一索引。
    const dupBranches = db.prepare("SELECT branch_id FROM turns GROUP BY branch_id, idx HAVING COUNT(*) > 1").all() as { branch_id?: string }[];
    for (const row of dupBranches) {
      const branchId = String(row.branch_id || "");
      const rows = db.prepare("SELECT id FROM turns WHERE branch_id = ? ORDER BY idx, created_at, rowid").all(branchId) as { id?: string }[];
      rows.forEach((r, i) => { db.prepare("UPDATE turns SET idx = ? WHERE id = ?").run(i, String(r.id || "")); });
    }
    db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_turns_branch_idx_unique ON turns(branch_id, idx)");
    if (cur < SCHEMA_VERSION) db.prepare("INSERT OR REPLACE INTO meta(key, value) VALUES('schema_version', ?)").run(String(SCHEMA_VERSION));
    db.exec("COMMIT");
  } catch (e) { db.exec("ROLLBACK"); throw e; }
}

/** 事务包装：node:sqlite 同步接口，异常回滚。支持同线程嵌套：内层并入外层，整体成败由外层决定。深度按 Db 实例隔离。 */
const txDepths = new WeakMap<object, number>();
export function inTransaction<T>(db: Db, fn: () => T): T {
  const depth = txDepths.get(db) ?? 0;
  if (depth > 0) { txDepths.set(db, depth + 1); try { return fn(); } finally { txDepths.set(db, depth); } }
  db.exec("BEGIN IMMEDIATE");
  txDepths.set(db, 1);
  try { const r = fn(); txDepths.set(db, 0); db.exec("COMMIT"); return r; }
  catch (e) { txDepths.set(db, 0); try { db.exec("ROLLBACK"); } catch { /* 已回滚 */ } throw e; }
}
