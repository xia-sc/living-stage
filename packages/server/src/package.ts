// M2-4 私有剧本包（.lspkg = ZIP，多 JSON + assets）：导出整个剧本 / 导入为新剧本；1.0 前不做旧单文件兼容。
import { zipSync, unzipSync, strToU8, strFromU8 } from "fflate";
import { createHash } from "node:crypto";
import { inTransaction } from "./db.ts";
import { applyOperations, hydrateState, initCharacter, isSafeId, getOwn, type WorldState } from "../../engine/src/state.ts";
import { validateOperations } from "../../engine/src/validate.ts";
import type { Repo } from "./repo.ts";
import type { AuthoringRefMap, ScriptMeta, StageBlock } from "../../engine/src/types.ts";
import { getPersona, hasPersonaFields, normalizePersona, PERSONA_FIELDS } from "./persona.ts";
import { USER_NAME_MAX, containsUserPlaceholderDeep, fillPersonaProfileDefaults, isUserPlaceholderName, replaceUserPlaceholderDeep } from "../../engine/src/user-placeholder.ts";
import { normalizeEditedBlocks } from "./turn-edit.ts";
import { parseInputParts } from "./input-parts.ts";

export const PACKAGE_FORMAT = "living-stage-package";
export const PACKAGE_VERSION = 1;
const MAX_IMPORT_BYTES = 32 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 1024 * 1024;
const MAX_JSON_BYTES = 16 * 1024 * 1024;
const MAX_COVER_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_UNCOMPRESSED_BYTES = 64 * 1024 * 1024;
const MAX_PACKAGE_ENTRIES = 16;
const MANIFEST_FILE = "manifest.json";
const PERSONA_FILE = "persona.json";
const REQUIRED_JSON_FILES = ["script.json", "initial-state.json", "branches.json", "characters.json", "locations.json", "chapters.json", "scenes.json", "lore.json", "threads.json", "facts.json", "turns.json", "events.json", "summaries.json"];
const COVER_PATH_RE = /^assets\/cover\.(png|jpg|jpeg|webp|gif)$/;
const COVER_DATA_URL_RE = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/;
const BACKGROUND_PRESET_RE = /^preset:[a-z0-9-]{1,24}$/;
const AMBIENT_IDS = new Set(["", "fog", "rain", "drone"]);
const TIERS = ["lead", "recurring", "arc", "bit"];
const SCOPES = ["script", "chapter", "scene"];
const LIFECYCLES = ["planned", "active", "archived"];
const ALIVE_STATUSES = ["alive", "injured", "unconscious", "dead", "missing"];
const STANCES = ["ally", "friendly", "neutral", "wary", "hostile"];
const THREAD_STATUSES = ["open", "advanced", "resolved", "abandoned"];
const SCRIPT_FIELDS = ["id", "title", "premise", "intro", "cover", "mode", "playerCharacterId", "style", "narratorTone", "rules", "source", "tags", "suggestionsEnabled", "workshop", "authoring"];

function sha256(bytes: Uint8Array): string { return createHash("sha256").update(Buffer.from(bytes)).digest("hex"); }
function newId(prefix: string): string { return prefix + "-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7); }
function isPlainObject(v: unknown): v is Record<string, unknown> { return !!v && typeof v === "object" && !Array.isArray(v); }

class PackagePrecheckError extends Error {}

function isAllowedEntry(name: string): boolean {
  return name === MANIFEST_FILE || name === PERSONA_FILE || REQUIRED_JSON_FILES.includes(name) || COVER_PATH_RE.test(name);
}
function entrySizeLimit(name: string): number {
  if (name === MANIFEST_FILE) return MAX_MANIFEST_BYTES;
  if (COVER_PATH_RE.test(name)) return MAX_COVER_BYTES;
  return MAX_JSON_BYTES;
}
function coverMimeForExt(ext: string): string {
  return ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : ext === "gif" ? "image/gif" : "image/jpeg";
}
function coverMagicMatches(ext: string, b: Uint8Array): boolean {
  if (ext === "png") return b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a;
  if (ext === "jpg" || ext === "jpeg") return b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  if (ext === "gif") return b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38 && (b[4] === 0x37 || b[4] === 0x39) && b[5] === 0x61;
  if (ext === "webp") return b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50;
  return false;
}

// 与 server.ts 的 normalizeCover / normalizeBackground 等价的白名单（此处独立校验，避免导入依赖 HTTP 层）。
function normalizeCoverDataUrl(v: unknown): string | null {
  if (typeof v !== "string") return null;
  if (v === "") return "";
  const m = COVER_DATA_URL_RE.exec(v);
  if (!m) return null;
  const bytes = Buffer.from(m[2]!, "base64");
  if (!bytes.length || bytes.length > MAX_COVER_BYTES) return null;
  return v;
}
function normalizeBackgroundValue(v: unknown): string | null {
  if (typeof v !== "string") return null;
  if (v === "") return "";
  if (BACKGROUND_PRESET_RE.test(v)) return v;
  return normalizeCoverDataUrl(v);
}

function asObject(v: unknown, label: string): Record<string, unknown> { if (!isPlainObject(v)) throw new Error(label + " 不合法（应为对象）"); return v; }
function asArray(v: unknown, label: string): unknown[] { if (!Array.isArray(v)) throw new Error(label + " 应为数组"); return v; }
function asString(v: unknown, label: string, nonEmpty = false): string {
  if (typeof v !== "string") throw new Error(label + " 必须是字符串");
  if (nonEmpty && !v.trim()) throw new Error(label + " 不能为空");
  return v;
}
function asSafeId(v: unknown, label: string): string {
  if (typeof v !== "string" || !isSafeId(v)) throw new Error(label + " 不是安全 id：" + String(v).slice(0, 60));
  return v;
}
function asEnum<T extends string>(v: unknown, allowed: readonly T[], label: string): T {
  if (typeof v !== "string" || !(allowed as readonly string[]).includes(v)) throw new Error(label + " 不在允许范围：" + String(v).slice(0, 60));
  return v as T;
}
function asStringArray(v: unknown, label: string): string[] {
  const arr = asArray(v, label);
  const out: string[] = [];
  for (let i = 0; i < arr.length; i++) { if (typeof arr[i] !== "string") throw new Error(label + "[" + i + "] 必须是字符串"); out.push(arr[i] as string); }
  return out;
}
function assertKnownFields(obj: Record<string, unknown>, allowed: readonly string[], label: string): void {
  for (const k of Object.keys(obj)) if (!allowed.includes(k)) throw new Error(label + " 含未知字段：" + k);
}
function assertDangerousKeysFree(value: unknown, depth: number, label: string): void {
  if (depth > 64) throw new Error(label + " 嵌套过深");
  if (Array.isArray(value)) { for (const x of value) assertDangerousKeysFree(x, depth + 1, label); return; }
  if (!value || typeof value !== "object") return;
  const rec = value as Record<string, unknown>;
  for (const k of Object.keys(rec)) {
    if (k === "__proto__" || k === "constructor" || k === "prototype") throw new Error(label + " 包含不安全的键：" + k);
    assertDangerousKeysFree(rec[k], depth + 1, label);
  }
}

const STATE_KEYS = ["characters", "locations", "threads", "facts", "seq"];
const STATE_MAP_FIELDS: Record<string, readonly string[]> = {
  characters: ["id", "aliveStatus", "locationId", "mood", "goals", "conditions", "inventory", "relationships", "knows", "lastChangedSeq"],
  locations: ["conditions"],
  threads: ["status", "note"],
  facts: ["content", "certainty"],
};
/** 校验并规范化导入包中的状态（initial-state / 每个分支 baseState）：拒绝危险键、不安全 id 与坏类型，产物为 null-prototype 安全状态。 */
function validateStateInput(raw: unknown, label: string): WorldState {
  if (!isPlainObject(raw)) throw new Error(label + " 不合法（应为状态对象）");
  for (const k of Object.keys(raw)) if (!STATE_KEYS.includes(k)) throw new Error(label + " 含未知字段：" + k);
  if (raw.seq !== undefined && (typeof raw.seq !== "number" || !Number.isFinite(raw.seq) || !Number.isInteger(raw.seq) || raw.seq < 0)) throw new Error(label + ".seq 不合法");
  assertDangerousKeysFree(raw, 0, label);
  for (const mapName of Object.keys(STATE_MAP_FIELDS)) {
    const m = raw[mapName];
    if (m === undefined) continue;
    if (!isPlainObject(m)) throw new Error(label + "." + mapName + " 必须是对象");
    const allowedKeys = STATE_MAP_FIELDS[mapName]!;
    for (const id of Object.keys(m)) {
      if (!isSafeId(id)) throw new Error(label + "." + mapName + " 含不安全 id：" + String(id).slice(0, 60));
      const v = m[id];
      if (!isPlainObject(v)) throw new Error(label + "." + mapName + "." + id + " 必须是对象");
      for (const k of Object.keys(v)) if (!allowedKeys.includes(k)) throw new Error(label + "." + mapName + "." + id + " 含未知字段：" + k);
      if (mapName === "characters") {
        if (v.id !== undefined && v.id !== id) throw new Error(label + ".characters." + id + ".id 与键不一致");
        if (v.aliveStatus !== undefined && (typeof v.aliveStatus !== "string" || !ALIVE_STATUSES.includes(v.aliveStatus))) throw new Error(label + ".characters." + id + ".aliveStatus 不合法");
        if (v.locationId !== undefined && typeof v.locationId !== "string") throw new Error(label + ".characters." + id + ".locationId 必须是字符串");
        if (v.mood !== undefined && typeof v.mood !== "string") throw new Error(label + ".characters." + id + ".mood 必须是字符串");
        for (const arrKey of ["goals", "conditions", "inventory", "knows"]) if (v[arrKey] !== undefined) asStringArray(v[arrKey], label + ".characters." + id + "." + arrKey);
        if (v.lastChangedSeq !== undefined && (typeof v.lastChangedSeq !== "number" || !Number.isFinite(v.lastChangedSeq) || v.lastChangedSeq < 0)) throw new Error(label + ".characters." + id + ".lastChangedSeq 不合法");
        if (v.relationships !== undefined) {
          const rels = asArray(v.relationships, label + ".characters." + id + ".relationships");
          for (const rel of rels) {
            if (!isPlainObject(rel)) throw new Error(label + ".characters." + id + ".relationships 项必须是对象");
            assertKnownFields(rel, ["target", "stance", "trust"], label + ".characters." + id + ".relationships");
            asSafeId(rel.target, label + ".characters." + id + ".relationships.target");
            asEnum(rel.stance, STANCES, label + ".characters." + id + ".relationships.stance");
            if (typeof rel.trust !== "number" || !Number.isFinite(rel.trust) || rel.trust < -100 || rel.trust > 100) throw new Error(label + ".characters." + id + ".relationships.trust 不合法");
          }
        }
      } else if (mapName === "locations") {
        if (v.conditions !== undefined) asStringArray(v.conditions, label + ".locations." + id + ".conditions");
      } else if (mapName === "threads") {
        if (v.status !== undefined && (typeof v.status !== "string" || !THREAD_STATUSES.includes(v.status))) throw new Error(label + ".threads." + id + ".status 不合法");
        if (v.note !== undefined && typeof v.note !== "string") throw new Error(label + ".threads." + id + ".note 必须是字符串");
      } else if (mapName === "facts") {
        if (v.content !== undefined && typeof v.content !== "string") throw new Error(label + ".facts." + id + ".content 必须是字符串");
        if (v.certainty !== undefined && (typeof v.certainty !== "number" || !Number.isFinite(v.certainty) || v.certainty < 0 || v.certainty > 1)) throw new Error(label + ".facts." + id + ".certainty 必须在 0..1");
      }
    }
  }
  return hydrateState(raw);
}

function validateImportBlocks(raw: unknown, label: string, allowEmpty: boolean): StageBlock[] {
  if (Array.isArray(raw) && raw.length === 0) { if (allowEmpty) return []; throw new Error(label + " 不能为空"); }
  const norm = normalizeEditedBlocks(raw);
  if (norm.errors.length) throw new Error(label + " 不合法：" + (norm.errors[0]?.message || "非法舞台块"));
  for (const b of norm.blocks) if (b.kind === "dialogue" && !isSafeId(b.characterId)) throw new Error(label + " 对白角色 id 不安全：" + String(b.characterId).slice(0, 60));
  return norm.blocks;
}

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
  const summaries = summaryRows.map(r => ({ scope: String(r.scope), refId: String(r.ref_id), kind: String(r.kind), text: String(r.text || ""), fromTurnId: (r.from_turn_id as string) || null, toTurnId: (r.to_turn_id as string) || null, fromSeq: r.from_seq == null ? null : Number(r.from_seq), toSeq: r.to_seq == null ? null : Number(r.to_seq), model: String(r.model || ""), createdAt: String(r.created_at || "") }));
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
  if (opts && opts.includePersona === true) { const persona = getPersona(repo); if (hasPersonaFields(persona)) addJson("persona.json", persona); }
  if (coverPath && coverBytes) { files[coverPath] = coverBytes; hashes[coverPath] = sha256(coverBytes); }
  const manifest = {
    format: PACKAGE_FORMAT, version: PACKAGE_VERSION, title: script.title, scriptId: script.id, mainBranchId: mainBranch.id,
    mode: script.mode === "immersive" ? "immersive" : "director", ...(script.source ? { source: script.source } : {}), ...(script.tags && script.tags.length ? { tags: script.tags } : {}), exportedAt: new Date().toISOString(), cover: coverPath,
    counts: { branches: branches.length, characters: characters.length, chapters: chapters.length, scenes: scenes.length, turns: turns.length, events: events.length, summaries: summaries.length },
    files: hashes,
  };
  const zipInput: Record<string, Uint8Array> = { "manifest.json": strToU8(JSON.stringify(manifest, null, 2)) };
  for (const [k, v] of Object.entries(files)) zipInput[k] = v;
  return zipSync(zipInput, { level: 6 });
}

/** 导入 .lspkg：先做解压前限量、清单/哈希、字段/引用/状态/事件校验；整本以新 id 写入（事务，失败回滚）。 */
export function importScriptPackage(repo: Repo, zipBytes: Uint8Array): {
  scriptId: string; title: string; personaImported: boolean;
  userPlaceholder: { used: boolean; name: string; replacedFields: number; boundPlayerCharacter: boolean };
} {
  if (!zipBytes || zipBytes.length > MAX_IMPORT_BYTES) throw new Error("剧本包过大或为空");
  let files: Record<string, Uint8Array>;
  const seenEntries = new Set<string>();
  let entryCount = 0; let totalUncompressed = 0;
  try {
    files = unzipSync(zipBytes, { filter: (f) => {
      entryCount++;
      if (entryCount > MAX_PACKAGE_ENTRIES) throw new PackagePrecheckError("剧本包条目过多（上限 " + MAX_PACKAGE_ENTRIES + "）");
      const name = String(f.name || "");
      if (!name || !isAllowedEntry(name)) throw new PackagePrecheckError("剧本包包含不允许的文件：" + name.slice(0, 80));
      if (seenEntries.has(name)) throw new PackagePrecheckError("剧本包包含重复条目：" + name.slice(0, 80));
      seenEntries.add(name);
      const os = f.originalSize;
      if (typeof os !== "number" || !Number.isFinite(os) || !Number.isInteger(os) || os < 0) throw new PackagePrecheckError("剧本包条目大小不合法：" + name.slice(0, 80));
      if (os > entrySizeLimit(name)) throw new PackagePrecheckError("剧本包内文件过大：" + name.slice(0, 80));
      totalUncompressed += os;
      if (totalUncompressed > MAX_TOTAL_UNCOMPRESSED_BYTES) throw new PackagePrecheckError("剧本包解压后过大");
      return true;
    } });
  } catch (e) {
    if (e instanceof PackagePrecheckError) throw new Error(e.message);
    throw new Error("不是合法的 .lspkg 剧本包（ZIP 读取失败）");
  }

  const mBytes = files[MANIFEST_FILE]; if (!mBytes) throw new Error("缺少 manifest.json");
  let manifestRaw: unknown; try { manifestRaw = JSON.parse(strFromU8(mBytes)); } catch { throw new Error("manifest.json 不是合法 JSON"); }
  const manifest = asObject(manifestRaw, "manifest.json");
  if (manifest.format !== PACKAGE_FORMAT) throw new Error("不是幕间剧本包（format 不符）");
  if (manifest.version !== PACKAGE_VERSION) throw new Error("不支持的剧本包版本：" + String(manifest.version));
  if (manifest.title !== undefined && typeof manifest.title !== "string") throw new Error("manifest.title 必须是字符串");
  if (manifest.mainBranchId !== undefined && manifest.mainBranchId !== null && typeof manifest.mainBranchId !== "string") throw new Error("manifest.mainBranchId 必须是字符串");
  if (!isPlainObject(manifest.files)) throw new Error("manifest.files 不合法");
  const hashRaw = manifest.files;
  const hashList: Record<string, string> = Object.create(null);
  for (const [name, expected] of Object.entries(hashRaw)) {
    if (name === MANIFEST_FILE) throw new Error("manifest.files 不应包含 manifest.json");
    if (!isAllowedEntry(name)) throw new Error("manifest.files 含不允许的文件：" + name.slice(0, 80));
    if (typeof expected !== "string" || !/^[0-9a-fA-F]{64}$/.test(expected)) throw new Error("manifest.files 哈希格式不合法：" + name.slice(0, 80));
    hashList[name] = expected.toLowerCase();
  }
  for (const req of REQUIRED_JSON_FILES) if (!Object.hasOwn(hashList, req)) throw new Error("manifest.files 缺少必需文件：" + req);
  let declaredCover: string | null = null;
  if (manifest.cover !== undefined && manifest.cover !== null && manifest.cover !== "") {
    if (typeof manifest.cover !== "string" || !COVER_PATH_RE.test(manifest.cover)) throw new Error("封面引用不合法");
    declaredCover = manifest.cover;
  }
  for (const name of Object.keys(files)) {
    if (name === MANIFEST_FILE) continue;
    if (!Object.hasOwn(hashList, name)) throw new Error("剧本包包含未列入清单的文件：" + name.slice(0, 80));
    if (COVER_PATH_RE.test(name) && name !== declaredCover) throw new Error("剧本包含未声明的封面文件：" + name.slice(0, 80));
  }
  for (const name of Object.keys(hashList)) {
    if (!Object.hasOwn(files, name)) throw new Error("缺少文件：" + name);
    if (sha256(files[name]!) !== hashList[name]) throw new Error("文件校验失败：" + name);
  }
  if (declaredCover !== null && !Object.hasOwn(hashList, declaredCover)) throw new Error("封面文件未列入 manifest.files：" + declaredCover);
  let coverDataUrl = "";
  if (declaredCover !== null) {
    const cb = files[declaredCover]; if (!cb) throw new Error("缺少封面资产：" + declaredCover);
    if (cb.length > MAX_COVER_BYTES) throw new Error("剧本包封面超过 2MB");
    const ext = declaredCover.split(".").pop()!.toLowerCase();
    if (!coverMagicMatches(ext, cb)) throw new Error("封面资产内容与扩展名不符");
    coverDataUrl = "data:" + coverMimeForExt(ext) + ";base64," + Buffer.from(cb).toString("base64");
  }

  const rawJsonCache = new Map<string, unknown>();
  const readRawJson = (name: string): unknown => {
    if (rawJsonCache.has(name)) return rawJsonCache.get(name);
    const b = files[name]; if (!b) throw new Error("缺少文件：" + name);
    let parsed: unknown;
    try { parsed = JSON.parse(strFromU8(b)); } catch { throw new Error(name + " 不是合法 JSON"); }
    rawJsonCache.set(name, parsed);
    return parsed;
  };

  // ---- optional persona.json（必须在清单内且已校验哈希；未列入的 persona.json 在文件集检查时已被拒） ----
  const localPersona = getPersona(repo);
  let persona: ReturnType<typeof normalizePersona> | null = null;
  if (Object.hasOwn(files, PERSONA_FILE)) {
    const pObj = asObject(readRawJson(PERSONA_FILE), "persona.json");
    assertKnownFields(pObj, PERSONA_FIELDS, "persona.json");
    persona = normalizePersona(pObj);
  }

  // ---- {{USER}} 占位符：整包文本一致替换（方案 A：包内 persona 名字优先，否则本机 persona；名字缺失则阻断导入） ----
  const userPlaceholderInfo = { used: false, name: "", replacedFields: 0, boundPlayerCharacter: false };
  let userCharId = "";
  const placeholderUsed = REQUIRED_JSON_FILES.some(name => containsUserPlaceholderDeep(readRawJson(name)));
  if (placeholderUsed) {
    const pkgName = persona && typeof persona.name === "string" ? persona.name.trim() : "";
    const localName = typeof localPersona.name === "string" ? localPersona.name.trim() : "";
    const userName = pkgName || localName;
    if (!userName) throw new Error("剧本包包含 {{USER}}，请先在设置 → 用户档案填写名字（或在包内 persona.json 提供名字）");
    if (userName.length > USER_NAME_MAX) throw new Error("用户档案中的名字过长（最多 " + USER_NAME_MAX + " 字符），无法作为角色名使用");
    const rawChars = readRawJson("characters.json");
    const charsArr = Array.isArray(rawChars) ? rawChars : [];
    const phChars = charsArr.filter((c): c is Record<string, unknown> => isPlainObject(c) && isUserPlaceholderName(c.name));
    if (phChars.length > 1) throw new Error("剧本包只能有一个名字为 {{USER}} 的人物，请只保留一位或明确改名");
    userCharId = phChars[0] && typeof phChars[0].id === "string" ? phChars[0].id : "";
    let replacedFields = 0;
    for (const name of REQUIRED_JSON_FILES) {
      const rep = replaceUserPlaceholderDeep(readRawJson(name), userName);
      rawJsonCache.set(name, rep.value);
      replacedFields += rep.count;
    }
    if (userCharId) {
      const charsAfter = asArray(rawJsonCache.get("characters.json"), "characters.json");
      const lower = userName.toLowerCase();
      for (const c of charsAfter) {
        if (!isPlainObject(c)) continue;
        if (c.id === userCharId) {
          const profile = isPlainObject(c.profile) ? c.profile : {};
          if (!isPlainObject(c.profile)) c.profile = profile;
          fillPersonaProfileDefaults(profile, persona || localPersona);
          continue;
        }
        if (typeof c.name === "string" && c.name.trim().toLowerCase() === lower) {
          throw new Error("人物名字冲突：用户档案名字「" + userName + "」已被另一位人物使用，请改名或调整用户档案名字");
        }
      }
    }
    userPlaceholderInfo.used = true; userPlaceholderInfo.name = userName; userPlaceholderInfo.replacedFields = replacedFields;
  }
  const readJson = (name: string): unknown => rawJsonCache.has(name) ? rawJsonCache.get(name) : readRawJson(name);

  // ---- script.json ----
  const scriptObj = asObject(readJson("script.json"), "script.json");
  assertKnownFields(scriptObj, SCRIPT_FIELDS, "script.json");
  if (scriptObj.id !== undefined) asString(scriptObj.id, "script.json.id");
  const scriptTitle = asString(scriptObj.title, "script.json.title", true);
  const premise = scriptObj.premise === undefined ? "" : asString(scriptObj.premise, "script.json.premise");
  const intro = scriptObj.intro === undefined ? "" : asString(scriptObj.intro, "script.json.intro");
  const style = scriptObj.style === undefined ? "" : asString(scriptObj.style, "script.json.style");
  const narratorTone = scriptObj.narratorTone === undefined ? "" : asString(scriptObj.narratorTone, "script.json.narratorTone");
  let mode: "director" | "immersive" = "director";
  if (scriptObj.mode !== undefined) { if (scriptObj.mode !== "director" && scriptObj.mode !== "immersive") throw new Error("script.json.mode 不合法"); mode = scriptObj.mode; }
  if (scriptObj.cover !== undefined && scriptObj.cover !== "") throw new Error("script.json 不应内嵌封面（封面须作为 assets/cover.* 并列入清单）");
  const rules = scriptObj.rules === undefined ? [] : asStringArray(scriptObj.rules, "script.json.rules");
  let playerCharacterId = "";
  if (scriptObj.playerCharacterId !== undefined) { playerCharacterId = asString(scriptObj.playerCharacterId, "script.json.playerCharacterId"); if (playerCharacterId && !isSafeId(playerCharacterId)) throw new Error("script.json.playerCharacterId 不合法"); }
  if (!playerCharacterId && userPlaceholderInfo.used && userCharId) {
    const switchOn = persona ? persona.autoPlayerCharacter === true : localPersona.autoPlayerCharacter === true;
    if (switchOn) { playerCharacterId = userCharId; userPlaceholderInfo.boundPlayerCharacter = true; }
  }
  let source: "manual" | "demo" | "workshop" | undefined;
  if (scriptObj.source !== undefined) {
    if (scriptObj.source !== "manual" && scriptObj.source !== "demo" && scriptObj.source !== "workshop") throw new Error("script.json.source 不合法");
    source = scriptObj.source;
  }
  let suggestionsEnabled: boolean | undefined;
  if (scriptObj.suggestionsEnabled !== undefined) {
    if (typeof scriptObj.suggestionsEnabled !== "boolean") throw new Error("script.json.suggestionsEnabled 不合法");
    suggestionsEnabled = scriptObj.suggestionsEnabled;
  }
  const scriptTags = scriptObj.tags === undefined ? [] : asStringArray(scriptObj.tags, "script.json.tags");
  if (scriptTags.length > 20) throw new Error("script.json.tags 条目过多");
  let workshopMeta: Record<string, unknown> | undefined;
  if (scriptObj.workshop !== undefined) {
    const w = asObject(scriptObj.workshop, "script.json.workshop");
    if (typeof w.draftVersion !== "number") throw new Error("script.json.workshop.draftVersion 不合法");
    if (typeof w.draftId !== "string" || !w.draftId.trim()) throw new Error("script.json.workshop.draftId 不合法");
    if (typeof w.edited !== "boolean") throw new Error("script.json.workshop.edited 不合法");
    workshopMeta = w;
  }

  let authoringMeta: ScriptMeta["authoring"] | undefined;
  if (scriptObj.authoring !== undefined) {
    const a = asObject(scriptObj.authoring, "script.json.authoring");
    assertKnownFields(a, ["version", "draftId", "importedAt", "updatedAt", "notes", "refs"], "script.json.authoring");
    if (a.version !== 1) throw new Error("script.json.authoring.version 不合法");
    const draftId = asString(a.draftId, "script.json.authoring.draftId", true);
    const importedAt = a.importedAt === undefined ? undefined : asString(a.importedAt, "script.json.authoring.importedAt");
    const updatedAt = a.updatedAt === undefined ? undefined : asString(a.updatedAt, "script.json.authoring.updatedAt");
    const notes = a.notes === undefined ? undefined : asString(a.notes, "script.json.authoring.notes");
    let refs: AuthoringRefMap | undefined;
    if (a.refs !== undefined) {
      const ro = asObject(a.refs, "script.json.authoring.refs");
      const REF_KEYS = ["characters", "locations", "chapters", "scenes", "lore", "threads", "facts"] as const;
      assertKnownFields(ro, REF_KEYS, "script.json.authoring.refs");
      const clean: AuthoringRefMap = {};
      for (const key of REF_KEYS) {
        if (ro[key] === undefined) continue;
        const m = asObject(ro[key], "script.json.authoring.refs." + key);
        const out: Record<string, string> = Object.create(null) as Record<string, string>;
        for (const [ref, id] of Object.entries(m)) {
          if (ref === "__proto__" || ref === "constructor" || ref === "prototype") throw new Error("script.json.authoring.refs." + key + " 含不安全的键");
          if (!ref) throw new Error("script.json.authoring.refs." + key + " 的 ref 不能为空");
          if (typeof id !== "string" || !id.trim()) throw new Error("script.json.authoring.refs." + key + "." + ref + " 必须是字符串 id");
          out[ref] = id;
        }
        clean[key] = JSON.parse(JSON.stringify(out)) as Record<string, string>;
      }
      refs = clean;
    }
    authoringMeta = {
      version: 1, draftId,
      ...(importedAt !== undefined ? { importedAt } : {}),
      ...(updatedAt !== undefined ? { updatedAt } : {}),
      ...(notes !== undefined ? { notes } : {}),
      ...(refs !== undefined ? { refs } : {}),
    };
  }

  // ---- characters ----
  const charIds = new Set<string>();
  const characters = asArray(readJson("characters.json"), "characters.json").map((raw, i) => {
    const label = "characters[" + i + "]"; const o = asObject(raw, label);
    assertKnownFields(o, ["id", "scriptId", "name", "profile", "tier", "scope", "scopeRef", "lifecycle", "aliases", "purpose", "relatedThreads", "firstSeenSeq", "lastSeenSeq", "avatar"], label);
    const id = asSafeId(o.id, label + ".id"); if (charIds.has(id)) throw new Error(label + " 重复 id：" + id); charIds.add(id);
    if (o.scriptId !== undefined) asString(o.scriptId, label + ".scriptId");
    const name = asString(o.name, label + ".name", true);
    const profile = o.profile === undefined ? {} : asObject(o.profile, label + ".profile");
    const tier = o.tier === undefined ? "lead" : asEnum(o.tier, TIERS, label + ".tier");
    const scope = o.scope === undefined ? "script" : asEnum(o.scope, SCOPES, label + ".scope");
    let scopeRef: string | null = null; if (o.scopeRef !== undefined && o.scopeRef !== null && o.scopeRef !== "") scopeRef = asSafeId(o.scopeRef, label + ".scopeRef");
    const lifecycle = o.lifecycle === undefined ? "active" : asEnum(o.lifecycle, LIFECYCLES, label + ".lifecycle");
    const aliases = o.aliases === undefined ? [] : asStringArray(o.aliases, label + ".aliases");
    const purpose = o.purpose === undefined ? "" : asString(o.purpose, label + ".purpose");
    const relatedThreads = o.relatedThreads === undefined ? [] : asStringArray(o.relatedThreads, label + ".relatedThreads");
    for (const nk of ["firstSeenSeq", "lastSeenSeq"] as const) { const v = o[nk]; if (v !== undefined && v !== null && (typeof v !== "number" || !Number.isFinite(v))) throw new Error(label + "." + nk + " 不合法"); }
    let avatar = ""; if (o.avatar !== undefined) { const av = normalizeCoverDataUrl(o.avatar); if (av === null) throw new Error(label + ".avatar 不合法（需为 png/jpeg/webp/gif base64 data URL，≤2MB）"); avatar = av; }
    return { id, name, profile, tier, scope, scopeRef, lifecycle, aliases, purpose, relatedThreads, avatar };
  });

  // ---- chapters ----
  const chapterIds = new Set<string>();
  const chapters = asArray(readJson("chapters.json"), "chapters.json").map((raw, i) => {
    const label = "chapters[" + i + "]"; const o = asObject(raw, label);
    assertKnownFields(o, ["id", "scriptId", "title", "goal", "synopsis", "state", "summary", "background", "origin", "summaryMeta"], label);
    const id = asSafeId(o.id, label + ".id"); if (chapterIds.has(id)) throw new Error(label + " 重复 id：" + id); chapterIds.add(id);
    if (o.scriptId !== undefined) asString(o.scriptId, label + ".scriptId");
    const title = asString(o.title, label + ".title", true);
    const goal = o.goal === undefined ? "" : asString(o.goal, label + ".goal");
    const synopsis = o.synopsis === undefined ? "" : asString(o.synopsis, label + ".synopsis");
    const state = o.state === undefined ? "open" : asEnum(o.state, ["open", "done"] as const, label + ".state");
    const summary = o.summary === undefined ? "" : asString(o.summary, label + ".summary");
    let background = ""; if (o.background !== undefined) { const bg = normalizeBackgroundValue(o.background); if (bg === null) throw new Error(label + ".background 不合法"); background = bg; }
    const origin = o.origin === undefined ? "manual" : asEnum(o.origin, ["manual", "generated"] as const, label + ".origin");
    if (o.summaryMeta !== undefined && o.summaryMeta !== null && !isPlainObject(o.summaryMeta)) throw new Error(label + ".summaryMeta 不合法");
    return { id, title, goal, synopsis, state, summary, background, origin };
  });

  // ---- scenes ----
  const sceneIds = new Set<string>();
  const scenes = asArray(readJson("scenes.json"), "scenes.json").map((raw, i) => {
    const label = "scenes[" + i + "]"; const o = asObject(raw, label);
    assertKnownFields(o, ["id", "scriptId", "chapterId", "title", "locationId", "time", "mood", "goal", "entryCondition", "exitCondition", "cast", "ensemble", "state", "summary", "background", "ambient", "origin", "order", "summaryMeta"], label);
    const id = asSafeId(o.id, label + ".id"); if (sceneIds.has(id)) throw new Error(label + " 重复 id：" + id); sceneIds.add(id);
    if (o.scriptId !== undefined) asString(o.scriptId, label + ".scriptId");
    const chapterId = asString(o.chapterId, label + ".chapterId", true);
    const title = asString(o.title, label + ".title", true);
    const locationId = o.locationId === undefined ? "" : asString(o.locationId, label + ".locationId");
    const time = o.time === undefined ? "" : asString(o.time, label + ".time");
    const mood = o.mood === undefined ? "" : asString(o.mood, label + ".mood");
    const goal = o.goal === undefined ? "" : asString(o.goal, label + ".goal");
    const entryCondition = o.entryCondition === undefined ? "" : asString(o.entryCondition, label + ".entryCondition");
    const exitCondition = o.exitCondition === undefined ? "" : asString(o.exitCondition, label + ".exitCondition");
    const cast = o.cast === undefined ? [] : asStringArray(o.cast, label + ".cast");
    const ensemble = o.ensemble === undefined ? [] : asStringArray(o.ensemble, label + ".ensemble");
    const state = o.state === undefined ? "open" : asEnum(o.state, ["open", "done"] as const, label + ".state");
    const summary = o.summary === undefined ? "" : asString(o.summary, label + ".summary");
    let background = ""; if (o.background !== undefined) { const bg = normalizeBackgroundValue(o.background); if (bg === null) throw new Error(label + ".background 不合法"); background = bg; }
    let ambient = ""; if (o.ambient !== undefined) { if (typeof o.ambient !== "string" || !AMBIENT_IDS.has(o.ambient)) throw new Error(label + ".ambient 不合法"); ambient = o.ambient; }
    const origin = o.origin === undefined ? "manual" : asEnum(o.origin, ["manual", "generated"] as const, label + ".origin");
    let order = i; if (o.order !== undefined) { if (typeof o.order !== "number" || !Number.isFinite(o.order) || !Number.isInteger(o.order) || o.order < 0) throw new Error(label + ".order 不合法"); order = o.order; }
    if (o.summaryMeta !== undefined && o.summaryMeta !== null && !isPlainObject(o.summaryMeta)) throw new Error(label + ".summaryMeta 不合法");
    return { id, chapterId, title, locationId, time, mood, goal, entryCondition, exitCondition, cast, ensemble, state, summary, background, ambient, origin, order };
  });

  // ---- locations ----
  const locationIds = new Set<string>();
  const locations = asArray(readJson("locations.json"), "locations.json").map((raw, i) => {
    const label = "locations[" + i + "]"; const o = asObject(raw, label);
    assertKnownFields(o, ["id", "name", "description", "exits", "conditions"], label);
    const id = asSafeId(o.id, label + ".id"); if (locationIds.has(id)) throw new Error(label + " 重复 id：" + id); locationIds.add(id);
    const name = asString(o.name, label + ".name", true);
    const description = o.description === undefined ? "" : asString(o.description, label + ".description");
    const exits = o.exits === undefined ? [] : asStringArray(o.exits, label + ".exits");
    const conditions = o.conditions === undefined ? [] : asStringArray(o.conditions, label + ".conditions");
    return { id, name, description, exits, conditions };
  });

  // ---- lore ----
  const loreIds = new Set<string>();
  const lore = asArray(readJson("lore.json"), "lore.json").map((raw, i) => {
    const label = "lore[" + i + "]"; const o = asObject(raw, label);
    assertKnownFields(o, ["id", "scriptId", "title", "content", "keys", "constant"], label);
    const id = asSafeId(o.id, label + ".id"); if (loreIds.has(id)) throw new Error(label + " 重复 id：" + id); loreIds.add(id);
    if (o.scriptId !== undefined) asString(o.scriptId, label + ".scriptId");
    const title = asString(o.title, label + ".title");
    const content = asString(o.content, label + ".content");
    const keys = o.keys === undefined ? [] : asStringArray(o.keys, label + ".keys");
    if (o.constant !== undefined && typeof o.constant !== "boolean") throw new Error(label + ".constant 必须是布尔值");
    return { id, title, content, keys, constant: o.constant === true };
  });

  // ---- threads ----
  const threadIds = new Set<string>();
  const threads = asArray(readJson("threads.json"), "threads.json").map((raw, i) => {
    const label = "threads[" + i + "]"; const o = asObject(raw, label);
    assertKnownFields(o, ["id", "scriptId", "title", "status", "note", "relatedCharacters"], label);
    const id = asSafeId(o.id, label + ".id"); if (threadIds.has(id)) throw new Error(label + " 重复 id：" + id); threadIds.add(id);
    if (o.scriptId !== undefined) asString(o.scriptId, label + ".scriptId");
    const title = asString(o.title, label + ".title", true);
    const status = o.status === undefined ? "open" : asEnum(o.status, THREAD_STATUSES, label + ".status");
    const note = o.note === undefined ? "" : asString(o.note, label + ".note");
    const relatedCharacters = o.relatedCharacters === undefined ? [] : asStringArray(o.relatedCharacters, label + ".relatedCharacters");
    return { id, title, status, note, relatedCharacters };
  });

  // ---- facts ----
  const factIds = new Set<string>();
  const facts = asArray(readJson("facts.json"), "facts.json").map((raw, i) => {
    const label = "facts[" + i + "]"; const o = asObject(raw, label);
    assertKnownFields(o, ["id", "scriptId", "content", "certainty", "sourceTurnId"], label);
    const id = asSafeId(o.id, label + ".id"); if (factIds.has(id)) throw new Error(label + " 重复 id：" + id); factIds.add(id);
    if (o.scriptId !== undefined) asString(o.scriptId, label + ".scriptId");
    const content = asString(o.content, label + ".content", true);
    if (typeof o.certainty !== "number" || !Number.isFinite(o.certainty) || o.certainty < 0 || o.certainty > 1) throw new Error(label + ".certainty 必须在 0..1");
    if (o.sourceTurnId !== undefined && o.sourceTurnId !== null && typeof o.sourceTurnId !== "string") throw new Error(label + ".sourceTurnId 不合法");
    return { id, content, certainty: o.certainty };
  });

  // ---- cross references (characters / scenes / locations / threads / script.playerCharacterId) ----
  for (let i = 0; i < characters.length; i++) {
    const c = characters[i]!; const label = "characters[" + i + "]";
    if (c.scopeRef !== null) {
      if (c.scope === "chapter" && !chapterIds.has(c.scopeRef)) throw new Error(label + ".scopeRef 引用了不存在的章：" + c.scopeRef);
      if (c.scope === "scene" && !sceneIds.has(c.scopeRef)) throw new Error(label + ".scopeRef 引用了不存在的场：" + c.scopeRef);
      if (c.scope === "script") throw new Error(label + ".scope=script 时 scopeRef 必须为空");
    }
    for (const tid of c.relatedThreads) if (!threadIds.has(tid)) throw new Error(label + ".relatedThreads 引用了不存在的线索：" + tid);
  }
  for (let i = 0; i < scenes.length; i++) {
    const sc = scenes[i]!; const label = "scenes[" + i + "]";
    if (!chapterIds.has(sc.chapterId)) throw new Error(label + ".chapterId 引用了不存在的章：" + sc.chapterId);
    if (sc.locationId && !locationIds.has(sc.locationId)) throw new Error(label + ".locationId 引用了不存在的地点：" + sc.locationId);
    for (const cid of sc.cast) if (!charIds.has(cid)) throw new Error(label + ".cast 引用了不存在的人物：" + cid);
  }
  for (let i = 0; i < locations.length; i++) for (const ex of locations[i]!.exits) if (!locationIds.has(ex)) throw new Error("locations[" + i + "].exits 引用了不存在的地点：" + ex);
  for (let i = 0; i < threads.length; i++) for (const cid of threads[i]!.relatedCharacters) if (!charIds.has(cid)) throw new Error("threads[" + i + "].relatedCharacters 引用了不存在的人物：" + cid);
  if (playerCharacterId && !charIds.has(playerCharacterId)) throw new Error("script.json.playerCharacterId 引用了不存在的人物：" + playerCharacterId);

  // ---- states ----
  const initial = validateStateInput(readJson("initial-state.json"), "initial-state.json");

  // ---- branches ----
  const branchIds = new Set<string>();
  const branches = asArray(readJson("branches.json"), "branches.json").map((raw, i) => {
    const label = "branches[" + i + "]"; const o = asObject(raw, label);
    assertKnownFields(o, ["id", "name", "fromSeq", "parentBranchId", "createdAt", "baseState"], label);
    const id = asSafeId(o.id, label + ".id"); if (branchIds.has(id)) throw new Error(label + " 重复 id：" + id); branchIds.add(id);
    const name = o.name === undefined ? "分支" : asString(o.name, label + ".name", true);
    let fromSeq = 0; if (o.fromSeq !== undefined) { if (typeof o.fromSeq !== "number" || !Number.isFinite(o.fromSeq) || !Number.isInteger(o.fromSeq) || o.fromSeq < 0) throw new Error(label + ".fromSeq 必须是非负整数"); fromSeq = o.fromSeq; }
    let parentBranchId: string | null = null; if (o.parentBranchId !== undefined && o.parentBranchId !== null && o.parentBranchId !== "") parentBranchId = asSafeId(o.parentBranchId, label + ".parentBranchId");
    const createdAt = o.createdAt === undefined ? new Date().toISOString() : asString(o.createdAt, label + ".createdAt");
    let baseState: WorldState = initial; if (o.baseState !== undefined && o.baseState !== null) baseState = validateStateInput(o.baseState, label + ".baseState");
    return { id, name, fromSeq, parentBranchId, createdAt, baseState };
  });
  if (!branches.length) throw new Error("缺少分支数据");
  for (const b of branches) {
    if (b.parentBranchId !== null) {
      if (b.parentBranchId === b.id) throw new Error("分支不能以自身为父分支：" + b.id);
      if (!branchIds.has(b.parentBranchId)) throw new Error("分支父级不存在：" + b.parentBranchId);
    }
  }
  const branchParentMap = new Map(branches.map(b => [b.id, b.parentBranchId]));
  for (const b of branches) { let p = b.parentBranchId; const seen = new Set<string>(); while (p) { if (seen.has(p) || p === b.id) throw new Error("分支父级存在循环：" + b.id); seen.add(p); p = branchParentMap.get(p) ?? null; } }
  const mainOldId = typeof manifest.mainBranchId === "string" && manifest.mainBranchId !== "" ? (branchIds.has(manifest.mainBranchId) ? manifest.mainBranchId : (() => { throw new Error("manifest.mainBranchId 引用了不存在的分支：" + manifest.mainBranchId); })()) : branches[0]!.id;

  // ---- turns ----
  const turnIds = new Set<string>();
  const turns = asArray(readJson("turns.json"), "turns.json").map((raw, i) => {
    const label = "turns[" + i + "]"; const o = asObject(raw, label);
    assertKnownFields(o, ["id", "scriptId", "branchId", "sceneId", "index", "speaker", "input", "inputParts", "blocks", "swipes", "manifest", "stateResult", "createdAt"], label);
    const id = asSafeId(o.id, label + ".id"); if (turnIds.has(id)) throw new Error(label + " 重复 id：" + id); turnIds.add(id);
    if (o.scriptId !== undefined) asString(o.scriptId, label + ".scriptId");
    const branchId = asSafeId(o.branchId, label + ".branchId"); if (!branchIds.has(branchId)) throw new Error(label + ".branchId 引用了不存在的分支：" + branchId);
    const sceneId = asSafeId(o.sceneId, label + ".sceneId"); if (!sceneIds.has(sceneId)) throw new Error(label + ".sceneId 引用了不存在的场次：" + sceneId);
    if (typeof o.index !== "number" || !Number.isFinite(o.index) || !Number.isInteger(o.index) || o.index < 0) throw new Error(label + ".index 必须是非负整数");
    const speaker = asString(o.speaker, label + ".speaker", true);
    const input = o.input === undefined ? "" : asString(o.input, label + ".input");
    let inputParts: ReturnType<typeof parseInputParts> | undefined;
    if (o.inputParts !== undefined) {
      try { inputParts = parseInputParts(o.inputParts, charIds); }
      catch (e) { throw new Error(label + ".inputParts 无效：" + ((e as Error)?.message || e)); }
    }
    let stateResult: Record<string, unknown> | null = null;
    if (o.stateResult !== undefined && o.stateResult !== null) {
      if (!isPlainObject(o.stateResult)) throw new Error(label + ".stateResult 必须是对象或 null");
      if (o.stateResult.status !== undefined && typeof o.stateResult.status !== "string") throw new Error(label + ".stateResult.status 必须是字符串");
      if (o.stateResult.eventSeq !== undefined && o.stateResult.eventSeq !== null && (typeof o.stateResult.eventSeq !== "number" || !Number.isInteger(o.stateResult.eventSeq))) throw new Error(label + ".stateResult.eventSeq 必须是整数");
      if (o.stateResult.diff !== undefined && !Array.isArray(o.stateResult.diff)) throw new Error(label + ".stateResult.diff 必须是数组");
      stateResult = o.stateResult;
    }
    const srStatus = stateResult && typeof stateResult.status === "string" ? stateResult.status : "";
    const blocks = validateImportBlocks(o.blocks, label + ".blocks", srStatus === "stage-failed");
    let swipes: StageBlock[][] = [];
    if (o.swipes !== undefined) {
      if (!Array.isArray(o.swipes)) throw new Error(label + ".swipes 必须是数组");
      swipes = o.swipes.map((sw, j) => validateImportBlocks(sw, label + ".swipes[" + j + "]", false));
    }
    let manifestObj: Record<string, unknown> | null = null;
    if (o.manifest !== undefined && o.manifest !== null) { if (!isPlainObject(o.manifest)) throw new Error(label + ".manifest 必须是对象或 null"); manifestObj = o.manifest; }
    const createdAt = o.createdAt === undefined ? new Date().toISOString() : asString(o.createdAt, label + ".createdAt");
    return { id, branchId, sceneId, index: o.index, speaker, input, ...(inputParts ? { inputParts } : {}), blocks, swipes, manifest: manifestObj, stateResult, createdAt };
  });
  { const seenIdx = new Set<string>(); for (let i = 0; i < turns.length; i++) { const t = turns[i]!; const k = t.branchId + ":" + t.index; if (seenIdx.has(k)) throw new Error("turns 在同一分支内 index 重复：" + t.index); seenIdx.add(k); } }

  // ---- events ----
  const eventSeqs = new Set<number>();
  const events = asArray(readJson("events.json"), "events.json").map((raw, i) => {
    const label = "events[" + i + "]"; const o = asObject(raw, label);
    assertKnownFields(o, ["seq", "scriptId", "branchId", "turnId", "source", "operations", "evidence", "createdAt"], label);
    if (typeof o.seq !== "number" || !Number.isFinite(o.seq) || !Number.isInteger(o.seq) || o.seq < 0) throw new Error(label + ".seq 必须是非负整数");
    if (eventSeqs.has(o.seq)) throw new Error(label + " 重复 seq：" + o.seq); eventSeqs.add(o.seq);
    if (o.scriptId !== undefined) asString(o.scriptId, label + ".scriptId");
    const branchId = asSafeId(o.branchId, label + ".branchId"); if (!branchIds.has(branchId)) throw new Error(label + ".branchId 引用了不存在的分支：" + branchId);
    let turnId: string | null = null; if (o.turnId !== undefined && o.turnId !== null && o.turnId !== "") { const tid = asSafeId(o.turnId, label + ".turnId"); if (!turnIds.has(tid)) throw new Error(label + ".turnId 引用了不存在的回合：" + tid); turnId = tid; }
    const source = asEnum(o.source, ["model", "user", "system"] as const, label + ".source");
    const operations = asArray(o.operations, label + ".operations");
    let evidence: string | undefined; if (o.evidence !== undefined && o.evidence !== null) evidence = asString(o.evidence, label + ".evidence");
    const createdAt = o.createdAt === undefined ? new Date().toISOString() : asString(o.createdAt, label + ".createdAt");
    return { seq: o.seq, branchId, turnId, source, operations, evidence, createdAt };
  });
  for (const b of branches) if (b.fromSeq > 0 && !eventSeqs.has(b.fromSeq)) throw new Error("分支 fromSeq 引用了不存在的事件序号：" + b.fromSeq);
  for (let i = 0; i < turns.length; i++) {
    const sr = turns[i]!.stateResult; if (!sr) continue;
    if (typeof sr.eventSeq === "number" && !eventSeqs.has(sr.eventSeq)) throw new Error("turns[" + i + "].stateResult.eventSeq 引用了不存在的事件序号：" + sr.eventSeq);
    if (Array.isArray(sr.diff)) for (const d of sr.diff) { if (!isPlainObject(d)) throw new Error("turns[" + i + "].stateResult.diff 项必须是对象"); if (d.seq !== undefined) { if (typeof d.seq !== "number" || !Number.isInteger(d.seq) || !eventSeqs.has(d.seq)) throw new Error("turns[" + i + "].stateResult.diff.seq 引用了不存在的事件序号：" + String(d.seq)); } }
  }

  // ---- summaries ----
  const summaryKeys = new Set<string>();
  const summaries = asArray(readJson("summaries.json"), "summaries.json").map((raw, i) => {
    const label = "summaries[" + i + "]"; const o = asObject(raw, label);
    assertKnownFields(o, ["scope", "refId", "kind", "text", "fromTurnId", "toTurnId", "fromSeq", "toSeq", "model", "createdAt"], label);
    const scope = asEnum(o.scope, ["scene", "chapter"] as const, label + ".scope");
    const refId = asString(o.refId, label + ".refId", true);
    if (scope === "scene" && !sceneIds.has(refId)) throw new Error(label + ".refId 引用了不存在的场次：" + refId);
    if (scope === "chapter" && !chapterIds.has(refId)) throw new Error(label + ".refId 引用了不存在的章：" + refId);
    const kind = asString(o.kind, label + ".kind", true);
    if (kind !== "final" && kind !== "memory") {
      if (!kind.startsWith("recap:") || !isSafeId(kind.slice(6)) || !charIds.has(kind.slice(6))) throw new Error(label + ".kind 不合法：" + kind.slice(0, 60));
    }
    const key = scope + ":" + refId + ":" + kind; if (summaryKeys.has(key)) throw new Error(label + " 重复摘要键：" + key); summaryKeys.add(key);
    const text = asString(o.text, label + ".text");
    let fromTurnId: string | null = null; if (o.fromTurnId !== undefined && o.fromTurnId !== null && o.fromTurnId !== "") { const tid = asString(o.fromTurnId, label + ".fromTurnId"); if (!turnIds.has(tid)) throw new Error(label + ".fromTurnId 引用了不存在的回合：" + tid); fromTurnId = tid; }
    let toTurnId: string | null = null; if (o.toTurnId !== undefined && o.toTurnId !== null && o.toTurnId !== "") { const tid = asString(o.toTurnId, label + ".toTurnId"); if (!turnIds.has(tid)) throw new Error(label + ".toTurnId 引用了不存在的回合：" + tid); toTurnId = tid; }
    let fromSeq: number | null = null; if (o.fromSeq !== undefined && o.fromSeq !== null) { if (typeof o.fromSeq !== "number" || !Number.isInteger(o.fromSeq) || !eventSeqs.has(o.fromSeq)) throw new Error(label + ".fromSeq 引用了不存在的事件序号：" + String(o.fromSeq)); fromSeq = o.fromSeq; }
    let toSeq: number | null = null; if (o.toSeq !== undefined && o.toSeq !== null) { if (typeof o.toSeq !== "number" || !Number.isInteger(o.toSeq) || !eventSeqs.has(o.toSeq)) throw new Error(label + ".toSeq 引用了不存在的事件序号：" + String(o.toSeq)); toSeq = o.toSeq; }
    const model = o.model === undefined ? "" : asString(o.model, label + ".model");
    const createdAt = o.createdAt === undefined ? new Date().toISOString() : asString(o.createdAt, label + ".createdAt");
    return { scope, refId, kind, text, fromTurnId, toTurnId, fromSeq, toSeq, model, createdAt };
  });

  // ---- optional persona.json（已在解析开头读取并归一化） ----
  const scriptId = newId("script"); const now = new Date().toISOString();
  const meta: Record<string, unknown> = { id: scriptId, title: scriptTitle, premise, intro, mode, style, narratorTone, rules: [...rules] };
  if (playerCharacterId) meta.playerCharacterId = playerCharacterId;
  if (coverDataUrl) meta.cover = coverDataUrl;
  if (source) meta.source = source;
  if (scriptTags.length) meta.tags = scriptTags;
  if (suggestionsEnabled !== undefined) meta.suggestionsEnabled = suggestionsEnabled;
  if (workshopMeta) meta.workshop = workshopMeta;
  if (authoringMeta) meta.authoring = authoringMeta;
  const branchIdMap = new Map<string, string>(); for (const b of branches) branchIdMap.set(b.id, newId("branch"));
  const turnIdMap = new Map<string, string>(); for (const t of turns) turnIdMap.set(t.id, newId("turn"));
  const seqMap = new Map<number, number>();
  const remapStateResult = (sr: Record<string, unknown> | null): unknown => {
    if (!sr) return null;
    const out: Record<string, unknown> = { ...sr };
    if (typeof sr.eventSeq === "number") out.eventSeq = seqMap.get(sr.eventSeq)!;
    if (Array.isArray(sr.diff)) out.diff = sr.diff.map((d) => { const rec = d as Record<string, unknown>; return typeof rec.seq === "number" ? { ...rec, seq: seqMap.get(rec.seq)! } : rec; });
    return out;
  };
  let personaImported = false;
  const firstLocation = locations[0] ? locations[0].id : "";
  inTransaction(repo.db, () => {
    repo.db.prepare("INSERT INTO scripts(id, meta_json, initial_state_json, created_at) VALUES(?,?,?,?)").run(scriptId, JSON.stringify(meta), JSON.stringify(initial), now);
    for (const b of branches) {
      const newBid = branchIdMap.get(b.id)!; const newParent = b.parentBranchId ? branchIdMap.get(b.parentBranchId)! : null;
      repo.db.prepare("INSERT INTO branches(id, script_id, parent_branch_id, name, from_seq, base_state_json, created_at) VALUES(?,?,?,?,?,?,?)")
        .run(newBid, scriptId, newParent, b.name, 0, JSON.stringify(b.baseState), b.createdAt || now);
    }
    for (const c of characters) {
      const initChar = getOwn(initial.characters, c.id) ?? initCharacter(c.id, { locationId: firstLocation });
      repo.db.prepare("INSERT INTO characters(id, script_id, name, profile_json, initial_state_json, tier, scope, scope_ref, lifecycle, aliases_json, purpose, related_threads_json, avatar) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(c.id, scriptId, c.name, JSON.stringify(c.profile), JSON.stringify(initChar), c.tier, c.scope, c.scopeRef, c.lifecycle, JSON.stringify(c.aliases), c.purpose, JSON.stringify(c.relatedThreads), c.avatar);
    }
    for (const l of locations) repo.db.prepare("INSERT INTO locations(id, script_id, name, description, exits_json, conditions_json) VALUES(?,?,?,?,?,?)").run(l.id, scriptId, l.name, l.description, JSON.stringify(l.exits), JSON.stringify(l.conditions));
    chapters.forEach((ch, i) => repo.db.prepare("INSERT INTO chapters(id, script_id, title, goal, synopsis, state, summary, ord, background, origin) VALUES(?,?,?,?,?,?,?,?,?,?)").run(ch.id, scriptId, ch.title, ch.goal, ch.synopsis, ch.state, ch.summary, i, ch.background, ch.origin));
    scenes.forEach((sc) => repo.db.prepare("INSERT INTO scenes(id, script_id, chapter_id, title, location_id, time, mood, goal, entry_condition, exit_condition, cast_json, ensemble_json, state, summary, ord, background, ambient, origin) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run(sc.id, scriptId, sc.chapterId, sc.title, sc.locationId, sc.time, sc.mood, sc.goal, sc.entryCondition, sc.exitCondition, JSON.stringify(sc.cast), JSON.stringify(sc.ensemble), sc.state, sc.summary, sc.order, sc.background, sc.ambient, sc.origin));
    for (const e of lore) repo.db.prepare("INSERT INTO lore_entries(id, script_id, title, content, keys_json, constant) VALUES(?,?,?,?,?,?)").run(e.id, scriptId, e.title, e.content, JSON.stringify(e.keys), e.constant ? 1 : 0);
    for (const t of threads) repo.db.prepare("INSERT INTO threads(id, script_id, title, status, note, related_json) VALUES(?,?,?,?,?,?)").run(t.id, scriptId, t.title, t.status, t.note, JSON.stringify(t.relatedCharacters));
    for (const f of facts) repo.db.prepare("INSERT INTO facts(id, script_id, content, certainty, source_turn_id) VALUES(?,?,?,?,?)").run(f.id, scriptId, f.content, f.certainty, null);
    // 事件按旧 seq 升序插入获得新全局 seq；随后逐分支校验（system 语义）并重放快照。
    const sortedEvents = [...events].sort((a, b) => a.seq - b.seq);
    for (const ev of sortedEvents) {
      const newBranch = branchIdMap.get(ev.branchId)!; const newTurn = ev.turnId ? turnIdMap.get(ev.turnId)! : null;
      const info = repo.db.prepare("INSERT INTO events(script_id, branch_id, turn_id, source, operations_json, evidence, created_at) VALUES(?,?,?,?,?,?,?)").run(scriptId, newBranch, newTurn, ev.source, JSON.stringify(ev.operations), ev.evidence ?? null, ev.createdAt);
      seqMap.set(ev.seq, Number(info.lastInsertRowid));
    }
    for (const b of branches) {
      const newBid = branchIdMap.get(b.id)!; const newFrom = b.fromSeq > 0 ? seqMap.get(b.fromSeq)! : 0;
      repo.db.prepare("UPDATE branches SET from_seq = ? WHERE id = ? AND script_id = ?").run(newFrom, newBid, scriptId);
      repo.db.prepare("INSERT OR REPLACE INTO state_snapshots(branch_id, seq, state_json) VALUES(?,?,?)").run(newBid, 0, JSON.stringify(b.baseState));
      let st = hydrateState(b.baseState);
      const evs = events.filter(e => e.branchId === b.id).sort((a, c) => a.seq - c.seq);
      for (const ev of evs) {
        const newSeq = seqMap.get(ev.seq)!;
        const val = validateOperations(st, ev.operations, { cast: [], turnText: "", source: "system" });
        if (!val.ok) throw new Error("事件 #" + ev.seq + " 未通过状态校验：" + (val.errors[0]?.message || "非法操作"));
        st = applyOperations(st, ev.operations as never[], newSeq);
        repo.db.prepare("INSERT OR REPLACE INTO state_snapshots(branch_id, seq, state_json) VALUES(?,?,?)").run(newBid, newSeq, JSON.stringify(st));
      }
    }
    for (const t of turns) {
      const newTid = turnIdMap.get(t.id)!; const newBranch = branchIdMap.get(t.branchId)!;
      repo.db.prepare("INSERT INTO turns(id, script_id, branch_id, scene_id, idx, speaker, input, input_parts_json, blocks_json, swipes_json, manifest_json, state_result_json, created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(newTid, scriptId, newBranch, t.sceneId, t.index, t.speaker, t.input, JSON.stringify(t.inputParts || []), JSON.stringify(t.blocks), JSON.stringify(t.swipes), JSON.stringify(t.manifest ?? null), JSON.stringify(remapStateResult(t.stateResult) ?? null), t.createdAt);
    }
    for (const s of summaries) {
      const fromTurn = s.fromTurnId ? turnIdMap.get(s.fromTurnId)! : null; const toTurn = s.toTurnId ? turnIdMap.get(s.toTurnId)! : null;
      const fromSeq = s.fromSeq === null ? null : seqMap.get(s.fromSeq)!; const toSeq = s.toSeq === null ? null : seqMap.get(s.toSeq)!;
      const sid = "sum:" + scriptId + ":" + s.scope + ":" + s.refId + ":" + s.kind;
      repo.db.prepare("INSERT OR REPLACE INTO summaries(id, script_id, scope, ref_id, kind, text, from_turn_id, to_turn_id, from_seq, to_seq, model, created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(sid, scriptId, s.scope, s.refId, s.kind, s.text, fromTurn, toTurn, fromSeq, toSeq, s.model, s.createdAt);
    }
    repo.rebuildSearchIndex(scriptId);
    if (persona && hasPersonaFields(persona)) { repo.setSetting("persona", persona); personaImported = true; }
  });
  const outTitle = typeof manifest.title === "string" && manifest.title ? manifest.title : scriptTitle;
  return { scriptId, title: outTitle, personaImported, userPlaceholder: userPlaceholderInfo };
}
