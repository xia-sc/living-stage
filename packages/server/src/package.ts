// M2-4 私有剧本包（.lspkg = ZIP，多 JSON + assets）：导出整个剧本 / 导入为新剧本；1.0 前不做旧单文件兼容。
import { zipSync, unzipSync, strToU8, strFromU8 } from "fflate";
import { createHash } from "node:crypto";
import { inTransaction } from "./db.ts";
import { applyOperations, emptyState, initCharacter, type WorldState } from "../../engine/src/state.ts";
import type { Repo } from "./repo.ts";
import { getPersona, hasPersonaFields, normalizePersona } from "./persona.ts";

export const PACKAGE_FORMAT = "living-stage-package";
export const PACKAGE_VERSION = 1;
const MAX_IMPORT_BYTES = 32 * 1024 * 1024;

function sha256(bytes: Uint8Array): string { return createHash("sha256").update(Buffer.from(bytes)).digest("hex"); }
function newId(prefix: string): string { return prefix + "-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7); }

interface SummaryRow { scope: string; refId: string; kind: string; text: string; fromTurnId: string | null; toTurnId: string | null; fromSeq: number | null; toSeq: number | null; model: string; createdAt: string }

/** 导出整本剧本（所有分支 / 事件 / 回合 / 摘要 / 封面资产）为 .lspkg (zip) 字节。 */
export function exportScriptPackage(repo: Repo, scriptId: string, opts?: { includePersona?: boolean }): Uint8Array {
  const script = repo.getScript(scriptId); if (!script) throw new Error("剧本不存在：" + scriptId);
  const mainBranch = repo.getMainBranch(scriptId);
  const branches = repo.listBranches(scriptId).map(b => { const full = repo.getBranch(b.id)!; return { id: full.id, name: full.name, fromSeq: full.fromSeq, parentBranchId: full.parentBranchId || null, createdAt: full.createdAt, baseState: full.baseState }; });
  const initialState = repo.getInitialState(scriptId);
  const characters = repo.listCharacters(scriptId);
  const locations = repo.listLocations(scriptId);
  const chapters = repo.listChapters(scriptId).map(c => ({ ...c, summaryMeta: repo.getSummaryMeta(scriptId, "chapter", c.id, "final") || null }));
  const scenes = repo.listScenes(scriptId).map(s => ({ ...s, ensemble: s.ensemble || [], summaryMeta: repo.getSummaryMeta(scriptId, "scene", s.id, "final") || null }));
  const lore = repo.listLore(scriptId);
  const threads = repo.listThreads(scriptId);
  const mainState = repo.stateAt(mainBranch.id, Infinity);
  const facts = Object.entries(mainState.facts).map(([id, f]) => ({ id, scriptId, content: f.content, certainty: f.certainty, sourceTurnId: null as string | null }));
  const turns: unknown[] = []; const events: unknown[] = [];
  for (const b of branches) { events.push(...repo.listEvents(b.id)); turns.push(...repo.listTurns(b.id)); }
  (events as { seq: number }[]).sort((a, b) => a.seq - b.seq);
  const summaryRows = repo.db.prepare("SELECT scope, ref_id, kind, text, from_turn_id, to_turn_id, from_seq, to_seq, model, created_at FROM summaries WHERE script_id = ?").all(scriptId) as Record<string, string | number | null>[];
  const summaries: SummaryRow[] = summaryRows.map(r => ({ scope: String(r.scope), refId: String(r.ref_id), kind: String(r.kind), text: String(r.text || ""), fromTurnId: (r.from_turn_id as string) || null, toTurnId: (r.to_turn_id as string) || null, fromSeq: r.from_seq == null ? null : Number(r.from_seq), toSeq: r.to_seq == null ? null : Number(r.to_seq), model: String(r.model || ""), createdAt: String(r.created_at || "") }));
  // 封面：从 script.cover data URL 改为 assets/cover.<ext> 二进制文件
  const meta: Record<string, unknown> = { ...script }; let coverPath: string | null = null; let coverBytes: Uint8Array | null = null;
  const cover = typeof meta.cover === "string" ? meta.cover : "";
  const cm = /^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=]+)$/.exec(cover);
  if (cm) { const ext = cm[1] === "jpeg" ? "jpg" : cm[1]!; coverBytes = new Uint8Array(Buffer.from(cm[2]!, "base64")); coverPath = "assets/cover." + ext; }
  delete meta.cover;
  const files: Record<string, Uint8Array> = {}; const hashes: Record<string, string> = {};
  const addJson = (name: string, data: unknown) => { const bytes = strToU8(JSON.stringify(data, null, 2)); files[name] = bytes; hashes[name] = sha256(bytes); };
  addJson("script.json", meta);
  addJson("initial-state.json", initialState);
  addJson("branches.json", branches);
  addJson("characters.json", characters);
  addJson("locations.json", locations);
  addJson("chapters.json", chapters);
  addJson("scenes.json", scenes);
  addJson("lore.json", lore);
  addJson("threads.json", threads);
  addJson("facts.json", facts);
  addJson("turns.json", turns);
  addJson("events.json", events);
  addJson("summaries.json", summaries);
  // M3 建议 4：用户档案（persona）只作可选内容；默认不随剧本包导出。
  if (opts && opts.includePersona === true) { const persona = getPersona(repo); if (hasPersonaFields(persona)) addJson("persona.json", persona); }
  if (coverPath && coverBytes) { files[coverPath] = coverBytes; hashes[coverPath] = sha256(coverBytes); }
  const manifest = {
    format: PACKAGE_FORMAT, version: PACKAGE_VERSION, title: script.title, scriptId: script.id, mainBranchId: mainBranch.id,
    mode: script.mode === "immersive" ? "immersive" : "director", exportedAt: new Date().toISOString(), cover: coverPath,
    counts: { branches: branches.length, characters: characters.length, chapters: chapters.length, scenes: scenes.length, turns: turns.length, events: events.length, summaries: summaries.length },
    files: hashes,
  };
  const zipInput: Record<string, Uint8Array> = { "manifest.json": strToU8(JSON.stringify(manifest, null, 2)) };
  for (const [k, v] of Object.entries(files)) zipInput[k] = v;
  return zipSync(zipInput, { level: 6 });
}

/** 导入 .lspkg：校验 manifest / 版本 / 文件 sha256；整本剧本以新 id 建入 SQLite（事务，失败回滚）。 */
export function importScriptPackage(repo: Repo, zipBytes: Uint8Array): { scriptId: string; title: string; personaImported: boolean } {
  if (!zipBytes || zipBytes.length > MAX_IMPORT_BYTES) throw new Error("剧本包过大或为空");
  let files: Record<string, Uint8Array>;
  try { files = unzipSync(zipBytes); } catch { throw new Error("不是合法的 .lspkg 剧本包（ZIP 读取失败）"); }
  const mBytes = files["manifest.json"]; if (!mBytes) throw new Error("缺少 manifest.json");
  let manifest: Record<string, unknown>; try { manifest = JSON.parse(strFromU8(mBytes)) as Record<string, unknown>; } catch { throw new Error("manifest.json 不是合法 JSON"); }
  if (manifest.format !== PACKAGE_FORMAT) throw new Error("不是幕间剧本包（format 不符）");
  if (manifest.version !== PACKAGE_VERSION) throw new Error("不支持的剧本包版本：" + String(manifest.version));
  let total = 0; for (const bytes of Object.values(files)) total += bytes.length; if (total > 64 * 1024 * 1024) throw new Error("剧本包解压后过大");
  const hashList = manifest.files && typeof manifest.files === "object" ? manifest.files as Record<string, unknown> : {};
  for (const [name, expected] of Object.entries(hashList)) {
    if (typeof expected !== "string") continue;
    const b = files[name]; if (!b) throw new Error("缺少文件：" + name);
    if (sha256(b) !== expected) throw new Error("文件校验失败：" + name);
  }
  const readJson = (name: string): unknown => { const b = files[name]; if (!b) throw new Error("缺少文件：" + name); try { return JSON.parse(strFromU8(b)); } catch { throw new Error(name + " 不是合法 JSON"); } };
  const scriptRaw = readJson("script.json") as Record<string, unknown>;
  if (!scriptRaw || typeof scriptRaw !== "object" || typeof scriptRaw.title !== "string") throw new Error("script.json 不合法");
  const initialRaw = readJson("initial-state.json") as WorldState;
  const branchesRaw = readJson("branches.json") as Record<string, unknown>[];
  const charactersRaw = readJson("characters.json") as Record<string, unknown>[];
  const locationsRaw = readJson("locations.json") as Record<string, unknown>[];
  const chaptersRaw = readJson("chapters.json") as Record<string, unknown>[];
  const scenesRaw = readJson("scenes.json") as Record<string, unknown>[];
  const loreRaw = readJson("lore.json") as Record<string, unknown>[];
  const threadsRaw = readJson("threads.json") as Record<string, unknown>[];
  const factsRaw = readJson("facts.json") as Record<string, unknown>[];
  const turnsRaw = readJson("turns.json") as Record<string, unknown>[];
  const eventsRaw = readJson("events.json") as Record<string, unknown>[];
  const summariesRaw = (readJson("summaries.json") || []) as Record<string, unknown>[];
  const personaRaw: unknown = files["persona.json"] ? readJson("persona.json") : null;
  if (!Array.isArray(branchesRaw) || !branchesRaw.length) throw new Error("缺少分支数据");
  for (const [label, arr] of [["characters", charactersRaw], ["locations", locationsRaw], ["chapters", chaptersRaw], ["scenes", scenesRaw], ["lore", loreRaw], ["threads", threadsRaw], ["facts", factsRaw], ["turns", turnsRaw], ["events", eventsRaw], ["summaries", summariesRaw]] as [string, unknown][]) { if (!Array.isArray(arr)) throw new Error(label + ".json 应为数组"); }
  const mainOldId = typeof manifest.mainBranchId === "string" && branchesRaw.some(b => b.id === manifest.mainBranchId) ? String(manifest.mainBranchId) : String(branchesRaw[0]!.id);
  // 封面资产 → data URL
  let coverDataUrl = "";
  const coverRel = manifest.cover;
  if (coverRel !== null && coverRel !== undefined && coverRel !== "") {
    if (typeof coverRel !== "string" || !/^assets\/cover\.(png|jpg|jpeg|webp|gif)$/.test(coverRel)) throw new Error("封面引用不合法");
    const cb = files[coverRel]; if (!cb) throw new Error("缺少封面资产：" + coverRel); if (cb.length > 2 * 1024 * 1024) throw new Error("剧本包封面超过 2MB");
    const ext = coverRel.split(".").pop()!.toLowerCase(); const mime = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : ext === "gif" ? "image/gif" : "image/jpeg";
    coverDataUrl = "data:" + mime + ";base64," + Buffer.from(cb).toString("base64");
  }
  const scriptId = newId("script"); const now = new Date().toISOString();
  const branchIdMap = new Map<string, string>(); for (const b of branchesRaw) branchIdMap.set(String(b.id), newId("branch"));
  const turnIdMap = new Map<string, string>(); for (const t of turnsRaw) turnIdMap.set(String(t.id), newId("turn"));
  const seqMap = new Map<number, number>();
  let personaImported = false;
  inTransaction(repo.db, () => {
    const meta: Record<string, unknown> = { ...scriptRaw, id: scriptId, mode: scriptRaw.mode === "immersive" ? "immersive" : "director" };
    if (coverDataUrl) meta.cover = coverDataUrl; else delete meta.cover;
    const mainRaw = branchesRaw.find(b => String(b.id) === mainOldId) as Record<string, unknown>;
    const initial: WorldState = initialRaw && initialRaw.characters ? initialRaw : (mainRaw && mainRaw.baseState ? mainRaw.baseState as WorldState : emptyState());
    repo.db.prepare("INSERT INTO scripts(id, meta_json, initial_state_json, created_at) VALUES(?,?,?,?)").run(scriptId, JSON.stringify(meta), JSON.stringify(initial), now);
    for (const b of branchesRaw) {
      const newBid = branchIdMap.get(String(b.id))!; const parentOld = typeof b.parentBranchId === "string" ? b.parentBranchId : "";
      repo.db.prepare("INSERT INTO branches(id, script_id, parent_branch_id, name, from_seq, base_state_json, created_at) VALUES(?,?,?,?,?,?,?)")
        .run(newBid, scriptId, parentOld && branchIdMap.has(parentOld) ? branchIdMap.get(parentOld)! : null, String(b.name || "分支"), 0, JSON.stringify(b.baseState || initial), String(b.createdAt || now));
    }
    const firstLocation = locationsRaw[0] ? String(locationsRaw[0]!.id) : "";
    for (const c of charactersRaw) {
      const cid = String(c.id); const initChar = initial.characters && initial.characters[cid] ? initial.characters[cid]! : initCharacter(cid, { locationId: firstLocation });
      repo.db.prepare("INSERT INTO characters(id, script_id, name, profile_json, initial_state_json, tier, scope, scope_ref, lifecycle, aliases_json, purpose, related_threads_json, avatar) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(cid, scriptId, String(c.name || cid), JSON.stringify(c.profile || {}), JSON.stringify(initChar), String(c.tier || "lead"), String(c.scope || "script"), c.scopeRef ? String(c.scopeRef) : null, String(c.lifecycle || "active"), JSON.stringify(c.aliases || []), String(c.purpose || ""), JSON.stringify(c.relatedThreads || []), String(c.avatar || ""));
    }
    for (const l of locationsRaw) repo.db.prepare("INSERT INTO locations(id, script_id, name, description, exits_json, conditions_json) VALUES(?,?,?,?,?,?)").run(String(l.id), scriptId, String(l.name || l.id), String(l.description || ""), JSON.stringify(l.exits || []), JSON.stringify(l.conditions || []));
    chaptersRaw.forEach((ch, i) => repo.db.prepare("INSERT INTO chapters(id, script_id, title, goal, synopsis, state, summary, ord, background, origin) VALUES(?,?,?,?,?,?,?,?,?,?)").run(String(ch.id), scriptId, String(ch.title || "章"), String(ch.goal || ""), String(ch.synopsis || ""), ch.state === "done" ? "done" : "open", String(ch.summary || ""), i, String(ch.background || ""), ch.origin === "generated" ? "generated" : "manual"));
    scenesRaw.forEach((sc, i) => repo.db.prepare("INSERT INTO scenes(id, script_id, chapter_id, title, location_id, time, mood, goal, entry_condition, exit_condition, cast_json, ensemble_json, state, summary, ord, background, ambient, origin) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run(String(sc.id), scriptId, String(sc.chapterId || ""), String(sc.title || "场"), String(sc.locationId || ""), String(sc.time || ""), String(sc.mood || ""), String(sc.goal || ""), String(sc.entryCondition || ""), String(sc.exitCondition || ""), JSON.stringify(sc.cast || []), JSON.stringify(sc.ensemble || []), sc.state === "done" ? "done" : "open", String(sc.summary || ""), i, String(sc.background || ""), String(sc.ambient || ""), sc.origin === "generated" ? "generated" : "manual"));
    for (const e of loreRaw) repo.db.prepare("INSERT INTO lore_entries(id, script_id, title, content, keys_json, constant) VALUES(?,?,?,?,?,?)").run(String(e.id), scriptId, String(e.title || ""), String(e.content || ""), JSON.stringify(e.keys || []), e.constant ? 1 : 0);
    for (const t of threadsRaw) repo.db.prepare("INSERT INTO threads(id, script_id, title, status, note, related_json) VALUES(?,?,?,?,?,?)").run(String(t.id), scriptId, String(t.title || ""), String(t.status || "open"), String(t.note || ""), JSON.stringify(t.relatedCharacters || []));
    for (const f of factsRaw) repo.db.prepare("INSERT INTO facts(id, script_id, content, certainty, source_turn_id) VALUES(?,?,?,?,?)").run(String(f.id), scriptId, String(f.content || ""), Number(f.certainty) || 1, null);
    // 事件（按旧 seq 升序插入，获得新全局 seq；分支 / 回合 id 映射）
    const sortedEvents = [...eventsRaw].sort((a, b) => Number(a.seq) - Number(b.seq));
    for (const ev of sortedEvents) {
      const newBranch = branchIdMap.get(String(ev.branchId)); if (!newBranch) throw new Error("事件引用了未知分支：" + String(ev.branchId));
      const turnId = ev.turnId && turnIdMap.has(String(ev.turnId)) ? turnIdMap.get(String(ev.turnId))! : null;
      const info = repo.db.prepare("INSERT INTO events(script_id, branch_id, turn_id, source, operations_json, evidence, created_at) VALUES(?,?,?,?,?,?,?)").run(scriptId, newBranch, turnId, String(ev.source || "model"), JSON.stringify(ev.operations || []), ev.evidence == null ? null : String(ev.evidence), String(ev.createdAt || now));
      seqMap.set(Number(ev.seq), Number(info.lastInsertRowid));
    }
    // 分支 from_seq 映射（旧 seq → 新 seq）与父分支元数据
    for (const b of branchesRaw) { const newBid = branchIdMap.get(String(b.id))!; const oldFrom = Number(b.fromSeq) || 0; const newFrom = oldFrom > 0 ? (seqMap.get(oldFrom) ?? 0) : 0; repo.db.prepare("UPDATE branches SET from_seq = ? WHERE id = ? AND script_id = ?").run(newFrom, newBid, scriptId); }
    // 状态快照：spec 里每条分支 baseState + 按新 seq 顺序投影
    for (const b of branchesRaw) {
      const newBid = branchIdMap.get(String(b.id))!; const base: WorldState = (b.baseState as WorldState) || initial;
      repo.db.prepare("INSERT OR REPLACE INTO state_snapshots(branch_id, seq, state_json) VALUES(?,?,?)").run(newBid, 0, JSON.stringify(base));
      const evs = eventsRaw.filter(ev => String(ev.branchId) === String(b.id)).sort((a, c) => Number(a.seq) - Number(c.seq));
      let st = base;
      for (const ev of evs) { const newSeq = seqMap.get(Number(ev.seq))!; st = applyOperations(st, (ev.operations || []) as never[], newSeq); repo.db.prepare("INSERT OR REPLACE INTO state_snapshots(branch_id, seq, state_json) VALUES(?,?,?)").run(newBid, newSeq, JSON.stringify(st)); }
    }
    const remapSr = (sr: unknown): unknown => { if (!sr || typeof sr !== "object") return sr; const out = { ...(sr as Record<string, unknown>) }; if (typeof out.eventSeq === "number") out.eventSeq = seqMap.get(out.eventSeq) ?? out.eventSeq; if (Array.isArray(out.diff)) out.diff = out.diff.map((d: unknown) => d && typeof d === "object" && typeof (d as Record<string, unknown>).seq === "number" ? { ...(d as Record<string, unknown>), seq: seqMap.get((d as Record<string, unknown>).seq as number) ?? (d as Record<string, unknown>).seq } : d); return out; };
    for (const t of turnsRaw) {
      const newBranch = branchIdMap.get(String(t.branchId)); if (!newBranch) throw new Error("回合引用了未知分支：" + String(t.branchId));
      const newTid = turnIdMap.get(String(t.id))!;
      repo.db.prepare("INSERT INTO turns(id, script_id, branch_id, scene_id, idx, speaker, input, blocks_json, swipes_json, manifest_json, state_result_json, created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(newTid, scriptId, newBranch, String(t.sceneId || ""), Number(t.index) || 0, String(t.speaker || "director"), String(t.input || ""), JSON.stringify(t.blocks || []), JSON.stringify(t.swipes || []), JSON.stringify(t.manifest ?? null), JSON.stringify(remapSr(t.stateResult) ?? null), String(t.createdAt || now));
    }
    for (const s of summariesRaw) {
      const scope = String(s.scope || ""); const refId = String(s.refId || ""); const kind = String(s.kind || "final"); if (!scope || !refId) continue;
      const fromTurn = s.fromTurnId && turnIdMap.has(String(s.fromTurnId)) ? turnIdMap.get(String(s.fromTurnId))! : null; const toTurn = s.toTurnId && turnIdMap.has(String(s.toTurnId)) ? turnIdMap.get(String(s.toTurnId))! : null;
      const fromSeq = typeof s.fromSeq === "number" ? (seqMap.get(s.fromSeq) ?? null) : null; const toSeq = typeof s.toSeq === "number" ? (seqMap.get(s.toSeq) ?? null) : null;
      const sid = "sum:" + scriptId + ":" + scope + ":" + refId + ":" + kind;
      repo.db.prepare("INSERT OR REPLACE INTO summaries(id, script_id, scope, ref_id, kind, text, from_turn_id, to_turn_id, from_seq, to_seq, model, created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(sid, scriptId, scope, refId, kind, String(s.text || ""), fromTurn, toTurn, fromSeq, toSeq, String(s.model || ""), String(s.createdAt || now));
    }
    repo.rebuildSearchIndex(scriptId);
    if (personaRaw !== null) { const p = normalizePersona(personaRaw); if (hasPersonaFields(p)) { repo.setSetting("persona", p); personaImported = true; } }
  });
  return { scriptId, title: String(manifest.title || scriptRaw.title || "导入的剧本"), personaImported };
}
