// 幕间 HTTP 服务：JSON API + SSE 状态流 + 静态托管 packages/web/dist。不引入 web 框架。
import { createServer, type Server, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { CharacterLifecycle, CharacterScope, CharacterTier, DeltaOperation, SceneMeta, TurnInputPart } from "../../engine/src/types.ts";
import { diffOperations, isSafeId } from "../../engine/src/state.ts";
import { Repo, RepoNotFoundError, RepoConflictError } from "./repo.ts";
import type { Db } from "./db.ts";
import { openDatabase, inTransaction, SCHEMA_VERSION } from "./db.ts";
import { TurnRunner, OperationValidationError, withScriptLock } from "./engine.ts";
import { makeLlm, getModelSettings, publicSettings, saveModelSettings, testModelConnection, runtimeScriptedAdapter, ModelSettingsError } from "./settings.ts";
import { renderBlocks, type LLMAdapter } from "./llm.ts";
import { seedDemo, demoInput } from "./demo.ts";
import { maybeSummarizeAfterSceneEnd, generateSceneSummary, generateChapterSummary, generateSceneRecap, generateChapterRecap } from "./summaries.ts";
import { validateEditedTurnBlocks, generateSwipeBlocks, recomputeTurnState } from "./turn-edit.ts";
import { exportScriptPackage, importScriptPackage } from "./package.ts";
import { parseAuthoringDraft, prepareAuthoringDraftUser, buildAuthoringPreview } from "../../engine/src/authoring.ts";
import { importAuthoringDraft, updateAuthoringDraft, deleteAuthoringScript, AuthoringImportError } from "./authoring.ts";
import { handleRpcMessage } from "../../mcp/src/server.ts";
import { installAuthoring, inspectAuthoringInstall, ALL_CLIENTS as AUTHOR_CLIENTS, type InstallClient as AuthorInstallClient } from "../../mcp/src/install.ts";
import { homedir } from "node:os";
import { buildAdventureBook } from "./adventure.ts";
import { getPersona, savePersona } from "./persona.ts";
import { getStrictMode, setStrictMode } from "./strict.ts";
import { getUiPreferences, saveUiPreferences, PreferencesError } from "./preferences.ts";
import { enableFileLogging, logEvent, logFilePath } from "./logger.ts";
import { askWrapHint, listDirectorDrafts, generateSceneDraft, generateChapterDraft, updateDirectorDraft, confirmDirectorDraft, discardDirectorDraft, DirectorError } from "./director.ts";
import { exportCharacterCard, contentDispositionHeader } from "./cards.ts";
import { drawWorkshopDraft, redrawWorkshopDraft, publishWorkshopDraft, WorkshopError } from "./workshop.ts";
import { normalizeWorkshopSeed, validateWorkshopDraft, type WorkshopSection } from "../../engine/src/workshop.ts";
import { parseInputParts, speakerFromInputParts, inputTextFromParts, renderInputPartsForText } from "./input-parts.ts";

class HttpError extends Error { status: number; constructor(status: number, message: string) { super(message); this.status = status; } }
function isObj(v: unknown): v is Record<string, unknown> { return !!v && typeof v === "object" && !Array.isArray(v); }
const TIERS: CharacterTier[] = ["lead", "recurring", "arc", "bit"];
const SCOPES: CharacterScope[] = ["script", "chapter", "scene"];
const LIFECYCLES: CharacterLifecycle[] = ["planned", "active", "archived"];
const THREAD_STATUSES = ["open", "advanced", "resolved", "abandoned"] as const;
const SCENE_STATES = ["open", "done"] as const;
const ORIGINS = ["manual", "generated"] as const;
const VIEW_MODES = ["player", "director"] as const;
function validTier(v: unknown): CharacterTier | null { return TIERS.includes(v as CharacterTier) ? (v as CharacterTier) : null; }
function nextTier(t: CharacterTier): CharacterTier | null { const order: CharacterTier[] = ["bit", "arc", "recurring", "lead"]; const i = order.indexOf(t); return i >= 0 && i < order.length - 1 ? order[i + 1]! : null; }
const APP_VERSION = (() => { try { return String(JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8")).version || ""); } catch { return ""; } })();
const AUTO_RUN_MAX_TURNS = 5;
const autoRuns = new Map<string, { scriptId: string; cancelled: boolean }>();

const MAX_JSON_BYTES = 8 * 1024 * 1024;
const MAX_PACKAGE_BYTES = 32 * 1024 * 1024;
/** Authoring Draft 可内嵌封面 / 头像 / 背景图（单张 ≤2MB），JSON 放宽到 32MB。 */
const MAX_AUTHORING_JSON_BYTES = 32 * 1024 * 1024;
const BASE_HEADERS: Record<string, string> = { "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" };
const STATIC_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";

function newScriptId(): string {
  return "script-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7);
}

/** 允许的 Host 主机名：默认仅本机回环；可通过 LIVING_STAGE_ALLOWED_HOSTS 追加（逗号分隔）。 */
function allowedHostnames(): Set<string> {
  const extra = String(process.env.LIVING_STAGE_ALLOWED_HOSTS || "").split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
  return new Set(["127.0.0.1", "localhost", "::1", ...extra]);
}
function parseHostHeader(raw: string | string[] | undefined): { hostname: string; port: string; host: string } | null {
  const val = Array.isArray(raw) ? raw[0] : raw;
  if (!val) return null;
  const h = String(val).trim().toLowerCase();
  if (!h) return null;
  let hostname = ""; let port = "";
  if (h.startsWith("[")) {
    const end = h.indexOf("]");
    if (end < 0) return null;
    hostname = h.slice(1, end);
    const rest = h.slice(end + 1);
    if (rest) { if (!/^:\d+$/.test(rest)) return null; port = rest.slice(1); }
  } else {
    const firstColon = h.indexOf(":"); const lastColon = h.lastIndexOf(":");
    if (firstColon >= 0 && firstColon !== lastColon) return null;
    if (lastColon >= 0) { hostname = h.slice(0, lastColon); port = h.slice(lastColon + 1); if (!/^\d+$/.test(port)) return null; }
    else hostname = h;
  }
  if (!hostname) return null;
  return { hostname, port, host: h };
}
function originMatchesHost(u: URL, hostInfo: { hostname: string; port: string }): boolean {
  const originHost = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const selfHost = hostInfo.hostname.replace(/^\[|\]$/g, "");
  if (originHost !== selfHost) return false;
  const originPort = u.port || (u.protocol === "https:" ? "443" : "80");
  const selfPort = hostInfo.port || "80";
  return originPort === selfPort;
}
function contentTypeBase(req: IncomingMessage): string {
  const v = req.headers["content-type"];
  const s = Array.isArray(v) ? v[0] : v;
  return typeof s === "string" ? s.split(";")[0]!.trim().toLowerCase() : "";
}
function hasRequestBody(req: IncomingMessage): boolean {
  const cl = req.headers["content-length"];
  const clv = Array.isArray(cl) ? cl[0] : cl;
  if (clv !== undefined && Number(clv) > 0) return true;
  return typeof req.headers["transfer-encoding"] === "string";
}

function optString(v: unknown, field: string, max: number): string | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== "string") throw new HttpError(400, field + " 需为字符串");
  if (v.length > max) throw new HttpError(400, field + " 过长（最多 " + max + " 字符）");
  return v;
}
function reqTrimmed(v: unknown, field: string, max: number): string {
  if (typeof v !== "string" || !v.trim()) throw new HttpError(400, "需要 " + field);
  const s = v.trim();
  if (s.length > max) throw new HttpError(400, field + " 过长（最多 " + max + " 字符）");
  return s;
}
function optTrimmed(v: unknown, field: string, max: number): string | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== "string") throw new HttpError(400, field + " 需为字符串");
  return reqTrimmed(v, field, max);
}
function optBool(v: unknown, field: string): boolean | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== "boolean") throw new HttpError(400, field + " 需为布尔值");
  return v;
}
function optEnum<T extends string>(v: unknown, field: string, allowed: readonly T[]): T | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== "string" || !allowed.includes(v as T)) throw new HttpError(400, field + " 非法：" + String(v));
  return v as T;
}
function optStringArray(v: unknown, field: string, maxItems: number, maxLen: number): string[] | undefined {
  if (v === undefined) return undefined;
  if (!Array.isArray(v)) throw new HttpError(400, field + " 需为字符串数组");
  if (v.length > maxItems) throw new HttpError(400, field + " 条目过多（最多 " + maxItems + "）");
  const out: string[] = [];
  for (const x of v) {
    if (typeof x !== "string") throw new HttpError(400, field + " 只能包含字符串");
    const s = x.trim();
    if (s.length > maxLen) throw new HttpError(400, field + " 单条过长（最多 " + maxLen + " 字符）");
    if (s) out.push(s);
  }
  return out;
}
function optPlainObject(v: unknown, field: string): Record<string, unknown> | undefined {
  if (v === undefined) return undefined;
  if (!isObj(v)) throw new HttpError(400, field + " 需为对象");
  return v;
}

function optWorkshopModel(v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string") throw new HttpError(400, "model 需为字符串");
  const s = v.trim();
  if (!s) return undefined;
  if (s.length > 200 || !/^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,199}$/.test(s)) throw new HttpError(400, "model 不合法（仅允许字母数字与 . _ : / @ + -）");
  return s;
}

function worldbookEntries(raw: unknown): { title: string; content: string; keys: string[]; constant: boolean }[] {
  const src = raw as Record<string, unknown>;
  const entriesField = src && typeof src === "object" && "entries" in src ? src.entries : src;
  const arr: unknown[] = Array.isArray(entriesField) ? entriesField : entriesField && typeof entriesField === "object" ? Object.values(entriesField as Record<string, unknown>) : [];
  const out: { title: string; content: string; keys: string[]; constant: boolean }[] = [];
  for (const e of arr.slice(0, 300)) {
    if (!e || typeof e !== "object") continue; const o = e as Record<string, unknown>; if (o.enabled === false) continue;
    const content = String(o.content || "").trim(); if (!content) continue;
    let keys: string[] = []; if (Array.isArray(o.key)) keys = o.key.map(String); else if (Array.isArray(o.keys)) keys = o.keys.map(String); else if (typeof o.key === "string") keys = o.key.split(/[,，]/).map(x => x.trim()).filter(Boolean);
    keys = keys.map(k => k.trim().slice(0, 100)).filter(Boolean).slice(0, 50);
    const title = String(o.comment || o.name || keys[0] || "世界书条目").trim().slice(0, 200) || "世界书条目";
    out.push({ title, content: content.slice(0, 4000), keys, constant: !!o.constant });
  }
  return out;
}

function sendJson(res: ServerResponse, status: number, data: unknown): void {
  const body = JSON.stringify(data);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...BASE_HEADERS });
  res.end(body);
}
async function readJson(req: IncomingMessage, maxBytes = MAX_JSON_BYTES): Promise<Record<string, unknown>> {
  const clRaw = req.headers["content-length"];
  const cl = Number(Array.isArray(clRaw) ? clRaw[0] : clRaw);
  if (Number.isFinite(cl) && cl > maxBytes) throw new HttpError(413, "请求体过大");
  const chunks: Buffer[] = []; let size = 0;
  for await (const ch of req) { const b = Buffer.isBuffer(ch) ? ch : Buffer.from(ch); size += b.length; if (size > maxBytes) throw new HttpError(413, "请求体过大"); chunks.push(b); }
  if (!chunks.length) return {};
  try { const v = JSON.parse(Buffer.concat(chunks).toString("utf8")); return isObj(v) ? v : {}; } catch { throw new HttpError(400, "请求体不是合法 JSON"); }
}

async function readRawBody(req: IncomingMessage, maxBytes = MAX_JSON_BYTES): Promise<Buffer> {
  const clRaw = req.headers["content-length"];
  const cl = Number(Array.isArray(clRaw) ? clRaw[0] : clRaw);
  if (Number.isFinite(cl) && cl > maxBytes) throw new HttpError(413, "请求体过大");
  const chunks: Buffer[] = []; let size = 0;
  for await (const ch of req) { const b = Buffer.isBuffer(ch) ? ch : Buffer.from(ch); size += b.length; if (size > maxBytes) throw new HttpError(413, "请求体过大"); chunks.push(b); }
  return Buffer.concat(chunks);
}

// 封面图：png/jpeg/webp/gif 的 base64 data URL（≤2MB）；空串表示清除；其它一律拒绝。
const COVER_DATA_URL_RE = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/;
const MAX_COVER_BYTES = 2 * 1024 * 1024;
function normalizeCover(v: unknown): string | null {
  if (typeof v !== "string") return null;
  if (v === "") return "";
  const m = COVER_DATA_URL_RE.exec(v);
  if (!m) return null;
  if (Buffer.from(m[2]!, "base64").length > MAX_COVER_BYTES) return null;
  return v;
}

const BACKGROUND_PRESET_RE = /^preset:[a-z0-9-]{1,24}$/;
const AMBIENT_IDS = ["", "fog", "rain", "drone"];
/** M3-10：背景接受空串 / 内置预设 preset:<id> / 图片 data URL（png/jpeg/webp/gif ≤2MB）；其余返回 null。 */
function normalizeBackground(v: unknown): string | null {
  if (typeof v !== "string") return null;
  if (v === "") return "";
  if (BACKGROUND_PRESET_RE.test(v)) return v;
  return normalizeCover(v);
}

const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".ico": "image/x-icon", ".woff2": "font/woff2", ".map": "application/json" };

async function serveStatic(req: IncomingMessage, res: ServerResponse, distDir: string): Promise<boolean> {
  let urlPath: string;
  try { urlPath = decodeURIComponent(new URL(req.url || "/", "http://localhost").pathname); }
  catch { throw new HttpError(400, "URL 编码不合法"); }
  const rel = normalize(urlPath).replace(/^([.]{2}[/\\])+/, "");
  let full = resolve(distDir, "." + (urlPath === "/" ? "/index.html" : rel));
  if (full !== resolve(distDir) && !full.startsWith(resolve(distDir) + sep)) return false;
  try {
    let s = await stat(full);
    if (s.isDirectory()) { full = join(full, "index.html"); s = await stat(full); }
    if (!s.isFile()) return false;
    const data = await readFile(full);
    const isHtml = extname(full) === ".html";
    const headers: Record<string, string> = { "Content-Type": MIME[extname(full)] || "application/octet-stream", "Cache-Control": "no-cache", ...BASE_HEADERS };
    if (isHtml) headers["Content-Security-Policy"] = STATIC_CSP;
    res.writeHead(200, headers);
    res.end(data);
    return true;
  } catch {
    if (!extname(urlPath)) {
      try {
        const data = await readFile(join(distDir, "index.html"));
        res.writeHead(200, { "Content-Type": MIME[".html"], ...BASE_HEADERS, "Content-Security-Policy": STATIC_CSP });
        res.end(data); return true;
      } catch { /* 接下来 404 */ }
    }
    return false;
  }
}

export interface AppOptions { makeLlm?: (repo: Repo) => LLMAdapter; webDist?: string; authorHome?: string; authorProjectRoot?: string; }

/** 分支解析：显式 branchId > 请求头 X-Branch-Id > ?branch= > 主线。分支必须属于该剧本。 */
function resolveBranch(repo: Repo, scriptId: string, branchId?: string) {
  if (branchId) {
    const b = repo.getBranch(branchId);
    if (!b) throw new HttpError(404, "分支不存在：" + branchId);
    if (b.scriptId !== scriptId) throw new HttpError(400, "分支不属于该剧本");
    return b;
  }
  return repo.getMainBranch(scriptId);
}
function branchForRequest(repo: Repo, req: IncomingMessage, scriptId: string) {
  const h = req.headers["x-branch-id"]; const hv = Array.isArray(h) ? h[0] : h;
  let branchId = (hv || "").trim();
  if (!branchId) { try { branchId = new URL(req.url || "/", "http://localhost").searchParams.get("branch") || ""; } catch { /* ignore */ } }
  return resolveBranch(repo, scriptId, branchId || undefined);
}

function buildSnapshot(repo: Repo, scriptId: string, branchId?: string) {
  const script = repo.getScript(scriptId); if (!script) throw new HttpError(404, "剧本不存在：" + scriptId);
  const branch = resolveBranch(repo, scriptId, branchId);
  const state = repo.stateAt(branch.id, Infinity);
  const characters = repo.listCharacters(scriptId).map(c => ({ ...c, state: state.characters[c.id] ?? null }));
  const summaryMetas = repo.listSummaryMetas(scriptId);
  const finalMeta = (scope: "scene" | "chapter", refId: string) => summaryMetas.find(m => m.scope === scope && m.kind === "final" && m.refId === refId) || null;
  const recapPlayerId = script.playerCharacterId && repo.listCharacters(scriptId).some(c => c.id === script.playerCharacterId) ? script.playerCharacterId : "";
  const recapOf = (scope: "scene" | "chapter", refId: string) => (!recapPlayerId ? null : repo.getRecap(scriptId, recapPlayerId, scope, refId));
  const chapters = repo.listChapters(scriptId).map(c => { const rc = recapOf("chapter", c.id); return { ...c, summaryMeta: finalMeta("chapter", c.id), recap: rc ? rc.text : null, recapMeta: rc ? rc.meta : null }; });
  const scenes = repo.listScenes(scriptId).map(s => { const rc = recapOf("scene", s.id); return { ...s, ensemble: s.ensemble || [], summaryMeta: finalMeta("scene", s.id), recap: rc ? rc.text : null, recapMeta: rc ? rc.meta : null }; });
  const threads = repo.listThreads(scriptId).map(t => ({ ...t, status: (state.threads[t.id]?.status as typeof t.status) ?? t.status, note: state.threads[t.id]?.note ?? t.note }));
  const facts = Object.entries(state.facts).map(([id, f]) => ({ id, scriptId, content: f.content, certainty: f.certainty, knownBy: Object.values(state.characters).filter(c => c.knows.includes(id)).map(c => c.id) }));
  const lore = repo.listLore(scriptId);
  const locations = repo.listLocations(scriptId);
  const turns = repo.listTurns(branch.id);
  const events = repo.listEvents(branch.id).map(e => ({ seq: e.seq, turnId: e.turnId, source: e.source, createdAt: e.createdAt }));
  return { script, branchId: branch.id, branchName: branch.name, mainBranchId: repo.getMainBranch(scriptId).id, branches: repo.listBranches(scriptId), chapters, scenes, characters, threads, facts, lore, locations, turns, events };
}

export function createApp(repo: Repo, opts: AppOptions = {}): Server {
  const distDir = resolve(opts.webDist || fileURLToPath(new URL("../../web/dist", import.meta.url)));
  const llmFor = () => (opts.makeLlm ? opts.makeLlm(repo) : makeLlm(repo));
  const publicError = (e: unknown): { status: number; message: string } => {
    if (e instanceof HttpError) return { status: e.status, message: e.message };
    if (e instanceof OperationValidationError) {
      const details = e.errors && e.errors.length ? "：" + e.errors.slice(0, 6).map(x => x.message).join("；") : "";
      return { status: 400, message: e.message + details };
    }
    if (e instanceof RepoNotFoundError) return { status: 404, message: e.message };
    if (e instanceof RepoConflictError) return { status: 409, message: e.message };
    return { status: 500, message: "服务器内部错误" };
  };
  const server = createServer((req, res) => {
    void handle(req, res).catch((e) => {
      const { status, message } = publicError(e);
      if (!res.headersSent) {
        if (status === 413) {
          try { res.setHeader("Connection", "close"); (res as unknown as { shouldKeepAlive?: boolean }).shouldKeepAlive = false; } catch { /* ignore */ }
          res.once("finish", () => { try { req.destroy(); } catch { /* ignore */ } });
        }
        try { sendJson(res, status, { error: message }); } catch { try { res.end(); } catch { /* ignore */ } }
      } else {
        const ct = String(res.getHeader("content-type") || "");
        if (ct.includes("text/event-stream") && !res.writableEnded && !res.destroyed) {
          try { res.write("event: error\ndata: " + JSON.stringify({ error: message }) + "\n\n"); } catch { /* ignore */ }
        }
        try { res.end(); } catch { /* ignore */ }
      }
    });
  });

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const method = req.method || "GET";
    const hostInfo = parseHostHeader(req.headers.host);
    if (!hostInfo || !allowedHostnames().has(hostInfo.hostname)) throw new HttpError(403, "Host 不被允许");
    let url: URL;
    try { url = new URL(req.url || "/", "http://localhost"); } catch { throw new HttpError(400, "URL 不合法"); }
    const path = url.pathname;
    if (method === "POST" || method === "PUT" || method === "PATCH" || method === "DELETE") {
      const originRaw = req.headers.origin; const origin = Array.isArray(originRaw) ? originRaw[0] : originRaw;
      if (origin) {
        if (origin === "null") throw new HttpError(403, "跨站写请求被拒绝");
        let ou: URL; try { ou = new URL(origin); } catch { throw new HttpError(403, "跨站写请求被拒绝"); }
        if ((ou.protocol !== "http:" && ou.protocol !== "https:") || !originMatchesHost(ou, hostInfo)) throw new HttpError(403, "跨站写请求被拒绝");
      } else {
        const refererRaw = req.headers.referer; const referer = Array.isArray(refererRaw) ? refererRaw[0] : refererRaw;
        if (referer) {
          let ru: URL; try { ru = new URL(referer); } catch { throw new HttpError(403, "跨站写请求被拒绝"); }
          if ((ru.protocol !== "http:" && ru.protocol !== "https:") || !originMatchesHost(ru, hostInfo)) throw new HttpError(403, "跨站写请求被拒绝");
        }
      }
      const sfsRaw = req.headers["sec-fetch-site"]; const sfs = Array.isArray(sfsRaw) ? sfsRaw[0] : sfsRaw;
      if (sfs && sfs !== "same-origin" && sfs !== "none") throw new HttpError(403, "跨站写请求被拒绝");
    }
    if ((method === "POST" || method === "PUT" || method === "PATCH") && (path.startsWith("/api/") || path === "/mcp")) {
      const ct = contentTypeBase(req);
      // 浏览器上下文（Origin / Referer / Sec-Fetch-Site 任一存在）的写请求，即使没有 body 也必须显式 JSON Content-Type；
      // 防止跨站空表单 / no-cors 空 POST 利用“无 body 放行”触发默认动作（archive / end 等）。
      const browserRequest = !!(req.headers.origin || req.headers.referer || req.headers["sec-fetch-site"]);
      if (path === "/api/scripts/import/package") {
        if (ct !== "application/octet-stream" && ct !== "application/zip" && ct !== "application/x-zip-compressed") throw new HttpError(415, "导入剧本包需使用 application/octet-stream 或 zip 类型");
      } else if (ct) {
        if (ct !== "application/json") throw new HttpError(415, "写请求需使用 application/json");
      } else if (hasRequestBody(req) || browserRequest) {
        throw new HttpError(415, "写请求需使用 application/json");
      }
    }
    // ---- MCP Streamable HTTP（无状态）：POST /mcp 接收 JSON-RPC（单条或批量），复用 stdio 同一套 handleRpcMessage ----
    if (path === "/mcp") {
      if (method === "POST") {
        const raw = await readRawBody(req, MAX_AUTHORING_JSON_BYTES);
        let parsed: unknown;
        try { parsed = raw.length ? JSON.parse(raw.toString("utf8")) : null; } catch { throw new HttpError(400, "请求体不是合法 JSON"); }
        const host = req.headers.host || "127.0.0.1:4173";
        const opts = { baseUrl: "http://" + host };
        const items = Array.isArray(parsed) ? parsed : [parsed];
        const out: unknown[] = [];
        for (const item of items) { const r = await handleRpcMessage(item, opts); if (r) out.push(r); }
        if (!out.length) { res.writeHead(202, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...BASE_HEADERS }); res.end(); return; }
        const body = Array.isArray(parsed) ? out : out[0];
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...BASE_HEADERS });
        res.end(JSON.stringify(body));
        return;
      }
      if (method === "DELETE") { sendJson(res, 200, { ok: true }); return; }
      res.writeHead(405, { "Content-Type": "application/json; charset=utf-8", Allow: "POST, DELETE", ...BASE_HEADERS });
      res.end(JSON.stringify({ error: "此 MCP 端点为无状态 Streamable HTTP：请用 POST /mcp 发送 JSON-RPC（不支持 GET 推送流）" }));
      return;
    }
    if (!path.startsWith("/api/")) {
      if (method === "GET" && await serveStatic(req, res, distDir)) return;
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", ...BASE_HEADERS }); res.end("未找到资源（请先 npm run build:web）"); return;
    }
    let seg: string[];
    try { seg = path.split("/").filter(Boolean).map(decodeURIComponent); } catch { throw new HttpError(400, "URL 编码不合法"); }
    if (seg[1] === "health") { sendJson(res, 200, { ok: true, name: "living-stage", version: APP_VERSION, schemaVersion: SCHEMA_VERSION }); return; }
    if (seg[1] === "settings" && seg[2] === "model") {
      if (method === "GET") { sendJson(res, 200, publicSettings(getModelSettings(repo))); return; }
      if (method === "PUT") {
        const body = await readJson(req);
        try { const saved = saveModelSettings(repo, body); sendJson(res, 200, publicSettings(saved)); }
        catch (e) { if (e instanceof ModelSettingsError) throw new HttpError(400, e.message); throw e; }
        return;
      }
      if (method === "POST" && seg[3] === "test") {
        const body = await readJson(req);
        const opts: { providerId?: string; protocol?: string; baseUrl?: string; apiKey?: string } = {};
        for (const k of ["providerId", "protocol", "baseUrl", "apiKey"] as const) {
          if (body[k] !== undefined && typeof body[k] !== "string") throw new HttpError(400, k + " 需为字符串");
          if (typeof body[k] === "string" && body[k].length > 1000) throw new HttpError(400, k + " 过长");
          if (typeof body[k] === "string" && body[k].trim()) opts[k] = body[k].trim();
        }
        if (opts.protocol !== undefined && !["openai-compatible", "openai-responses", "anthropic", "gemini"].includes(opts.protocol)) throw new HttpError(400, "暂不支持的供应商协议");
        sendJson(res, 200, await testModelConnection(repo, opts)); return;
      }
      throw new HttpError(405, "方法不允许");
    }
    if (seg[1] === "settings" && seg[2] === "persona") {
      if (method === "GET") { sendJson(res, 200, getPersona(repo)); return; }
      if (method === "PUT") {
        const body = await readJson(req);
        try { sendJson(res, 200, savePersona(repo, body)); }
        catch (e) { throw new HttpError(400, String((e as Error)?.message || e)); }
        return;
      }
      throw new HttpError(405, "方法不允许");
    }
    if (seg[1] === "settings" && seg[2] === "strict") {
      if (method === "GET") { sendJson(res, 200, { enabled: getStrictMode(repo) }); return; }
      if (method === "PUT") { const body = await readJson(req); if (typeof body.enabled !== "boolean") throw new HttpError(400, "enabled 需为布尔值"); sendJson(res, 200, { enabled: setStrictMode(repo, body.enabled) }); return; }
      throw new HttpError(405, "方法不允许");
    }
    if (seg[1] === "settings" && seg[2] === "preferences") {
      if (method === "GET") { sendJson(res, 200, getUiPreferences(repo)); return; }
      if (method === "PUT") {
        const body = await readJson(req);
        try { sendJson(res, 200, { preferences: saveUiPreferences(repo, body) }); }
        catch (e) { if (e instanceof PreferencesError) throw new HttpError(400, e.message); throw e; }
        return;
      }
      throw new HttpError(405, "方法不允许");
    }
    // ---- M4 剧本工坊：抽卡 / 重抽 / 校验 / 发布（不写库直到 publish；独立于既有剧本） ----
    if (seg[1] === "workshop") {
      const mapWsErr = (e: unknown): never => { if (e instanceof WorkshopError) throw new HttpError(e.status, e.message); throw e; };
      if (seg.length === 3 && seg[2] === "draw" && method === "POST") {
        const body = await readJson(req);
        const seed = normalizeWorkshopSeed(body.seed);
        if (!seed) throw new HttpError(400, "灵感种子不合法");
        const model = optWorkshopModel(body.model);
        const isSSE = String(req.headers.accept || "").includes("text/event-stream");
        const llm = llmFor();
        if (!isSSE) {
          try { const r = await drawWorkshopDraft(repo, llm, seed, undefined, model); sendJson(res, 200, r); } catch (e) { mapWsErr(e); }
          return;
        }
        res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store", Connection: "keep-alive", ...BASE_HEADERS });
        let closed = false; res.on("close", () => { if (!res.writableEnded) closed = true; });
        const send = (event: string, payload: unknown) => { if (!closed && !res.writableEnded && !res.destroyed) { try { res.write("event: " + event + "\ndata: " + JSON.stringify(payload) + "\n\n"); } catch { /* ignore */ } } };
        try {
          const r = await drawWorkshopDraft(repo, llm, seed, (phase) => send("phase", { phase }), model);
          send("draft", r);
        } catch (e) {
          const status = e instanceof WorkshopError ? e.status : 500;
          send("error", { error: String((e as Error)?.message || e), retryable: status === 502 });
        } finally { if (!res.writableEnded) { try { res.end(); } catch { /* ignore */ } } }
        return;
      }
      if (seg.length === 3 && seg[2] === "redraw" && method === "POST") {
        const body = await readJson(req);
        if (typeof body.section !== "string") throw new HttpError(400, "需要 section");
        const model = optWorkshopModel(body.model);
        let direction: string | undefined;
        if (body.direction !== undefined) {
          if (typeof body.direction !== "string") throw new HttpError(400, "direction 需为字符串");
          const d = body.direction.trim();
          if (d.length > 300) throw new HttpError(400, "direction 过长（最多 300 字符）");
          direction = d || undefined;
        }
        try { const r = await redrawWorkshopDraft(repo, llmFor(), { draft: body.draft, section: body.section as WorkshopSection, locks: body.locks, model, direction }); sendJson(res, 200, r); } catch (e) { mapWsErr(e); }
        return;
      }
      if (seg.length === 3 && seg[2] === "validate" && method === "POST") {
        const body = await readJson(req);
        if (body.myCharacterRef !== undefined && body.myCharacterRef !== null && typeof body.myCharacterRef !== "string") throw new HttpError(400, "myCharacterRef 需为字符串或 null");
        if (body.mode !== undefined && body.mode !== "immersive" && body.mode !== "director") throw new HttpError(400, "mode 只能是 immersive 或 director");
        const result = validateWorkshopDraft(body.draft, { myCharacterRef: body.myCharacterRef as string | null | undefined, mode: body.mode as "immersive" | "director" | undefined });
        sendJson(res, 200, result); return;
      }
      if (seg.length === 3 && seg[2] === "publish" && method === "POST") {
        const body = await readJson(req);
        const s = getModelSettings(repo);
        const requestedModel = optWorkshopModel(body.model);
        const model = requestedModel || s.summaryModel || s.scribeModel || s.stageModel;
        try {
          const r = publishWorkshopDraft(repo, { draft: body.draft, myCharacterRef: body.myCharacterRef as string | null | undefined, mode: body.mode as "immersive" | "director" | undefined, model });
          sendJson(res, r.status, r.result);
        } catch (e) { mapWsErr(e); }
        return;
      }
      throw new HttpError(404, "未知接口");
    }
    // ---- 外部 Agent Authoring Draft：离线校验 / 预览 / 事务导入（按 draftId 幂等；更新 / 删除需 confirmed: true） ----
    if (seg[1] === "authoring") {
      if (seg.length === 3 && seg[2] === "validate" && method === "POST") {
        const body = await readJson(req, MAX_AUTHORING_JSON_BYTES);
        if (!("draft" in body)) throw new HttpError(400, "需要 draft");
        const persona = getPersona(repo);
        const prep = prepareAuthoringDraftUser(body.draft, {
          userName: typeof persona.name === "string" ? persona.name : "",
          autoPlayerCharacter: persona.autoPlayerCharacter === true,
          requireName: false,
        });
        const parsed = parseAuthoringDraft(prep.ok ? prep.draft : body.draft);
        const errors = prep.ok ? parsed.errors : prep.errors;
        sendJson(res, 200, {
          ok: prep.ok && parsed.ok, errors, warnings: [...prep.warnings, ...parsed.warnings], summary: parsed.summary,
          preview: parsed.draft ? buildAuthoringPreview(parsed.draft) : "",
          userPlaceholder: prep.info,
        });
        return;
      }
      if (seg.length === 3 && seg[2] === "import" && method === "POST") {
        const body = await readJson(req, MAX_AUTHORING_JSON_BYTES);
        if (!("draft" in body)) throw new HttpError(400, "需要 draft");
        try { const r = importAuthoringDraft(repo, body.draft); sendJson(res, r.status, r.result); }
        catch (e) { if (e instanceof AuthoringImportError) throw new HttpError(e.status, e.message); throw e; }
        return;
      }
      if (seg.length === 3 && seg[2] === "update" && method === "POST") {
        const body = await readJson(req, MAX_AUTHORING_JSON_BYTES);
        if (body.confirmed !== true) throw new HttpError(400, "更新已有剧本需要用户确认（confirmed: true）");
        if (!("draft" in body)) throw new HttpError(400, "需要 draft");
        try { const r = updateAuthoringDraft(repo, body.scriptId, body.draft); sendJson(res, r.status, r.result); }
        catch (e) { if (e instanceof AuthoringImportError) throw new HttpError(e.status, e.message); throw e; }
        return;
      }
      if (seg.length === 3 && seg[2] === "delete" && method === "POST") {
        const body = await readJson(req, MAX_AUTHORING_JSON_BYTES);
        if (body.confirmed !== true) throw new HttpError(400, "删除导入剧本需要用户确认（confirmed: true）");
        try {
          const r = deleteAuthoringScript(repo, body.scriptId);
          for (const [runId, run] of autoRuns) if (run.scriptId === r.scriptId) autoRuns.delete(runId);
          sendJson(res, 200, r);
        }
        catch (e) { if (e instanceof AuthoringImportError) throw new HttpError(e.status, e.message); throw e; }
        return;
      }
      // ---- 外部 Agent 配置：Skill / MCP 安装状态与写入（设置 → 外部 Agent Tab） ----
      if (seg[2] === "install") {
        const wantTransport = (raw: unknown): "http" | "stdio" => { if (raw === undefined || raw === null || raw === "") return "http"; if (raw === "http" || raw === "stdio") return raw; throw new HttpError(400, "transport 只能是 http 或 stdio"); };
        const wantScope = (raw: unknown): "user" | "project" => { if (raw === undefined || raw === null || raw === "") return "user"; if (raw === "user" || raw === "project") return raw; throw new HttpError(400, "scope 只能是 user 或 project"); };
        const authorHome = opts.authorHome || homedir();
        const authorProjectRoot = opts.authorProjectRoot || process.cwd();
        const repoRoot = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
        if (seg.length === 4 && seg[3] === "status" && method === "GET") {
          const transport = wantTransport(url.searchParams.get("transport"));
          const scope = wantScope(url.searchParams.get("scope"));
          const host = req.headers.host || "127.0.0.1:4173";
          try {
            sendJson(res, 200, inspectAuthoringInstall({ home: authorHome, projectRoot: authorProjectRoot, repoRoot, scope, transport, baseUrl: "http://" + host }));
          } catch (e) { throw new HttpError(400, String((e as Error)?.message || e)); }
          return;
        }
        if (seg.length === 3 && method === "POST") {
          const body = await readJson(req);
          const transport = wantTransport(body.transport);
          const scope = wantScope(body.scope);
          let clients: AuthorInstallClient[] | undefined;
          if (body.clients !== undefined) {
            if (!Array.isArray(body.clients) || body.clients.some(x => typeof x !== "string" || !(AUTHOR_CLIENTS as string[]).includes(x))) throw new HttpError(400, "clients 只能是 opencode / claude / cursor 的数组");
            clients = body.clients as AuthorInstallClient[];
          }
          const skillOnly = body.skillOnly === true; const mcpOnly = body.mcpOnly === true;
          if (skillOnly && mcpOnly) throw new HttpError(400, "skillOnly 与 mcpOnly 不能同时为 true");
          const host = req.headers.host || "127.0.0.1:4173";
          const baseUrl = "http://" + host;
          try {
            const install = installAuthoring({ home: authorHome, projectRoot: authorProjectRoot, repoRoot, clients, scope, transport, baseUrl, skillOnly, mcpOnly });
            const status = inspectAuthoringInstall({ home: authorHome, projectRoot: authorProjectRoot, repoRoot, scope, transport, baseUrl });
            sendJson(res, 200, { install, status });
          } catch (e) { throw new HttpError(400, String((e as Error)?.message || e)); }
          return;
        }
        throw new HttpError(404, "未知接口");
      }
      throw new HttpError(404, "未知接口");
    }
    if (seg[1] === "scripts" && seg.length === 2 && method === "GET") {
      const scripts = repo.listScripts().map(s => {
        const scenes = repo.listScenes(s.id); const chapters = repo.listChapters(s.id); const characters = repo.listCharacters(s.id);
        return { ...s, chapterCount: chapters.length, sceneCount: scenes.length, characterCount: characters.length };
      });
      sendJson(res, 200, { scripts }); return;
    }
    if (seg[1] === "scripts" && seg.length === 2 && method === "POST") {
      const body = await readJson(req);
      if (body.template !== undefined && body.template !== "blank" && body.template !== "demo") throw new HttpError(400, "template 只能是 blank 或 demo");
      if (body.template === "blank") {
        const newScriptIdValue = newScriptId();
        const title = body.title === undefined ? "未命名剧本" : reqTrimmed(body.title, "title", 200);
        repo.createScript({
          meta: { id: newScriptIdValue, title, premise: "", intro: "", cover: "", mode: "director", style: "", narratorTone: "第三人称", rules: [] },
          characters: [], locations: [{ id: "loc-main", name: "主要地点", description: "", exits: [], conditions: [] }],
          chapters: [{ id: "c1", scriptId: newScriptIdValue, title: "第一章", goal: "", synopsis: "", state: "open", summary: "" }],
          scenes: [{ id: "s1", scriptId: newScriptIdValue, chapterId: "c1", title: "第一场", locationId: "loc-main", time: "", mood: "", goal: "", entryCondition: "", exitCondition: "", cast: [], ensemble: [], state: "open", summary: "", order: 0 }],
        });
        sendJson(res, 201, { scriptId: newScriptIdValue }); return;
      }
      const input = demoInput();
      let id = newScriptId();
      while (repo.getScript(id)) id = newScriptId();
      input.meta = { ...input.meta, id, ...(body.title !== undefined ? { title: reqTrimmed(body.title, "title", 200) } : {}) };
      for (const ch of input.chapters || []) ch.scriptId = id;
      for (const sc of input.scenes || []) sc.scriptId = id;
      const { scriptId } = repo.createScript(input);
      sendJson(res, 201, { scriptId }); return;
    }
    if (seg[1] === "scripts" && seg.length === 3 && method === "PATCH") {
      const body = await readJson(req);
      const scriptId = seg[2]!;
      if (!repo.getScript(scriptId)) throw new HttpError(404, "剧本不存在：" + scriptId);
      const patch: Record<string, unknown> = {};
      if (body.cover !== undefined) {
        const cover = normalizeCover(body.cover);
        if (cover === null) throw new HttpError(400, "封面图片需为 png/jpeg/webp/gif 的 data URL，且不超过 2MB");
        patch.cover = cover;
      }
      if (body.playerCharacterId !== undefined) {
        if (typeof body.playerCharacterId !== "string") throw new HttpError(400, "playerCharacterId 需为字符串");
        if (body.playerCharacterId !== "" && !repo.listCharacters(scriptId).some(c => c.id === body.playerCharacterId)) throw new HttpError(400, "我的角色不存在：" + body.playerCharacterId);
        patch.playerCharacterId = body.playerCharacterId;
      }
      if (body.mode !== undefined && body.mode !== "director" && body.mode !== "immersive") throw new HttpError(400, "mode 只能是 director 或 immersive");
      if (body.mode !== undefined) patch.mode = body.mode;
      if (body.suggestionsEnabled !== undefined) {
        if (typeof body.suggestionsEnabled !== "boolean") throw new HttpError(400, "suggestionsEnabled 需为布尔值");
        patch.suggestionsEnabled = body.suggestionsEnabled;
      }
      const title = optTrimmed(body.title, "title", 200); if (title !== undefined) patch.title = title;
      const premise = optString(body.premise, "premise", 20000); if (premise !== undefined) patch.premise = premise;
      const intro = optString(body.intro, "intro", 200000); if (intro !== undefined) patch.intro = intro;
      const style = optString(body.style, "style", 2000); if (style !== undefined) patch.style = style;
      const narratorTone = optString(body.narratorTone, "narratorTone", 500); if (narratorTone !== undefined) patch.narratorTone = narratorTone;
      if (body.rules !== undefined) {
        const rules = optStringArray(body.rules, "rules", 100, 2000);
        patch.rules = rules ?? [];
      }
      if (body.tags !== undefined) {
        const tags = optStringArray(body.tags, "tags", 20, 40);
        patch.tags = tags ?? [];
      }
      const meta = await withScriptLock(repo, scriptId, () => repo.updateScriptMeta(scriptId, patch));
      sendJson(res, 200, { script: meta }); return;
    }
    if (seg[1] === "scripts" && seg.length === 3 && method === "DELETE") {
      const scriptId = seg[2]!;
      if (!repo.getScript(scriptId)) throw new HttpError(404, "剧本不存在：" + scriptId);
      await withScriptLock(repo, scriptId, () => repo.deleteScript(scriptId));
      for (const [runId, run] of autoRuns) if (run.scriptId === scriptId) autoRuns.delete(runId);
      sendJson(res, 200, { ok: true, scriptId }); return;
    }
    if (seg[1] === "scripts" && seg.length === 4 && seg[3] === "reset" && method === "POST") {
      const scriptId = seg[2]!;
      if (!repo.getScript(scriptId)) throw new HttpError(404, "剧本不存在：" + scriptId);
      for (const run of autoRuns.values()) if (run.scriptId === scriptId) run.cancelled = true;
      const r = await withScriptLock(repo, scriptId, () => repo.resetScriptProgress(scriptId));
      sendJson(res, 200, { ok: true, scriptId, branchId: r.branchId }); return;
    }
    if (seg[1] === "scripts" && seg[2] === "import" && seg[3] === "package" && method === "POST") {
      const raw = await readRawBody(req, MAX_PACKAGE_BYTES);
      if (!raw.length) throw new HttpError(400, "缺少剧本包数据");
      try { const r = importScriptPackage(repo, new Uint8Array(raw)); sendJson(res, 201, r); }
      catch (e) { throw new HttpError(400, "导入剧本包失败：" + String((e as Error)?.message || e)); }
      return;
    }
    if (seg[1] !== "scripts" || !seg[2]) throw new HttpError(404, "未知接口");
    const scriptId = seg[2];
    const script = repo.getScript(scriptId); if (!script) throw new HttpError(404, "剧本不存在：" + scriptId);
    const branch = branchForRequest(repo, req, scriptId);
    const chars = repo.listCharacters(scriptId);
    const charNames: Record<string, string> = {}; for (const c of chars) charNames[c.id] = c.name;
    const lock = <T>(fn: () => Promise<T> | T): Promise<T> => withScriptLock(repo, scriptId, fn);

    // ---- M3-A 动态章节导演：本场收尾建议（只建议、不自动结束、不写库；同回合缓存 / 每场上限 3 次） ----
    if (seg[3] === "scenes" && seg.length === 6 && seg[5] === "wrap-hint" && method === "POST") {
      try { const r = await askWrapHint(repo, llmFor(), scriptId, branch.id, seg[4]!); sendJson(res, 200, r); }
      catch (e) { if (e instanceof DirectorError) throw new HttpError(e.status, e.message); throw e; }
      return;
    }
    // ---- M3-A 动态章节导演：草案（不污染章 / 场 / 回合 / 事件；确认后才落库 origin=generated） ----
    if (seg[3] === "director" && seg[4] === "drafts") {
      if (seg.length === 5 && method === "GET") { sendJson(res, 200, { drafts: listDirectorDrafts(repo, scriptId) }); return; }
      if (seg.length === 6 && seg[5] === "scene" && method === "POST") {
        const body = await readJson(req);
        const baseSceneId = typeof body.baseSceneId === "string" && body.baseSceneId ? body.baseSceneId : undefined;
        try { const draft = await generateSceneDraft(repo, llmFor(), scriptId, branch.id, baseSceneId); sendJson(res, 201, { draft }); }
        catch (e) { if (e instanceof DirectorError) throw new HttpError(e.status, e.message); throw e; }
        return;
      }
      if (seg.length === 6 && seg[5] === "chapter" && method === "POST") {
        try { const draft = await generateChapterDraft(repo, llmFor(), scriptId, branch.id); sendJson(res, 201, { draft }); }
        catch (e) { if (e instanceof DirectorError) throw new HttpError(e.status, e.message); throw e; }
        return;
      }
      if (seg.length === 6 && method === "PATCH") {
        const body = await readJson(req);
        try { const draft = await updateDirectorDraft(repo, scriptId, seg[5]!, body.payload); sendJson(res, 200, { draft }); }
        catch (e) { if (e instanceof DirectorError) throw new HttpError(e.status, e.message); throw e; }
        return;
      }
      if (seg.length === 7 && seg[6] === "confirm" && method === "POST") {
        try { const r = await confirmDirectorDraft(repo, scriptId, seg[5]!); sendJson(res, 200, r); }
        catch (e) { if (e instanceof DirectorError) throw new HttpError(e.status, e.message); throw e; }
        return;
      }
      if (seg.length === 7 && seg[6] === "discard" && method === "POST") {
        const ok = discardDirectorDraft(repo, scriptId, seg[5]!);
        if (!ok) throw new HttpError(404, "草案不存在或已结束");
        sendJson(res, 200, { ok: true }); return;
      }
    }

    if (seg.length === 3 && method === "GET") { sendJson(res, 200, buildSnapshot(repo, scriptId, branch.id)); return; }

    // ---- M2-2 分支列表 / 创建（从当前分支的 fromSeq 分叉；基线状态 = 源分支该序号投影） ----
    if (seg[3] === "branches" && seg.length === 4 && method === "GET") {
      sendJson(res, 200, { branches: repo.listBranches(scriptId), mainBranchId: repo.getMainBranch(scriptId).id, branchId: branch.id }); return;
    }
    if (seg[3] === "branches" && seg.length === 4 && method === "POST") {
      const body = await readJson(req);
      let fromSeqInput: number | undefined;
      if (body.fromSeq !== undefined && body.fromSeq !== null && body.fromSeq !== "") {
        if (typeof body.fromSeq !== "number" || !Number.isFinite(body.fromSeq) || body.fromSeq < 0 || Math.floor(body.fromSeq) !== body.fromSeq) throw new HttpError(400, "fromSeq 需为非负整数");
        fromSeqInput = body.fromSeq;
      }
      const name = body.name === undefined ? undefined : reqTrimmed(body.name, "name", 60);
      const created = await lock(() => {
        const evs = repo.listEvents(branch.id); const lastSeq = evs.length ? evs[evs.length - 1]!.seq : 0;
        const fromSeq = fromSeqInput === undefined ? lastSeq : fromSeqInput;
        if (fromSeq > lastSeq) throw new HttpError(400, "fromSeq 不能超过当前分支最后事件序号（" + lastSeq + "）");
        const branchName = name ?? ("分支 " + repo.listBranches(scriptId).length);
        const b = repo.createBranch(scriptId, branch.id, fromSeq, branchName);
        return { branch: { id: b.id, scriptId, name: b.name, fromSeq: b.fromSeq, parentBranchId: b.parentBranchId, createdAt: b.createdAt }, branches: repo.listBranches(scriptId), mainBranchId: repo.getMainBranch(scriptId).id };
      });
      sendJson(res, 201, created); return;
    }

    // ---- M3 生态：连续自动演出（SSE：start / turn / stop；硬停止：最大回合 / 可收尾建议 ready / 用户停止 / 回合失败 / 本场结束）----
    if (seg[3] === "auto-run" && seg.length === 4 && method === "POST") {
      const body = await readJson(req);
      if (typeof body.sceneId !== "string" || !body.sceneId) throw new HttpError(404, "场次不存在：" + String(body.sceneId ?? ""));
      const sceneId = body.sceneId;
      const liveScene = repo.getScene(scriptId, sceneId);
      if (!liveScene) throw new HttpError(404, "场次不存在：" + sceneId);
      if (liveScene.state === "done") throw new HttpError(400, "本场已结束，不能自动演出");
      if (body.maxTurns !== undefined && (typeof body.maxTurns !== "number" || !Number.isInteger(body.maxTurns) || body.maxTurns < 1 || body.maxTurns > AUTO_RUN_MAX_TURNS)) throw new HttpError(400, "maxTurns 需为 1–" + AUTO_RUN_MAX_TURNS + " 的整数");
      const maxTurns = body.maxTurns === undefined ? 3 : body.maxTurns as number;
      const stopOnGoal = body.stopOnGoal === undefined ? true : (optBool(body.stopOnGoal, "stopOnGoal") as boolean);
      optEnum(body.view, "view", VIEW_MODES);
      const viewPlayer = body.view === "player";
      const runId = "auto-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6);
      const state = { scriptId, cancelled: false }; autoRuns.set(runId, state);
      res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store", Connection: "keep-alive", ...BASE_HEADERS });
      let clientClosed = false;
      res.on("close", () => { if (!res.writableEnded) clientClosed = true; });
      const send = (event: string, payload: unknown) => { if (!res.writableEnded && !res.destroyed) { try { res.write("event: " + event + "\ndata: " + JSON.stringify(payload) + "\n\n"); } catch { /* ignore */ } } };
      let turnsRun = 0; let reason = "max"; let errorMsg = ""; let goalHint: Awaited<ReturnType<typeof askWrapHint>> | null = null;
      send("start", { runId, maxTurns, stopOnGoal, sceneId: liveScene.id, sceneTitle: liveScene.title });
      try {
        for (let i = 0; i < maxTurns; i++) {
          if (state.cancelled || clientClosed) { reason = "aborted"; break; }
          let result: Awaited<ReturnType<TurnRunner["runTurn"]>> | null = null;
          let outcome: "ok" | "aborted" | "deleted" | "done" = "ok";
          try {
            const locked = await lock(async (): Promise<{ kind: "aborted" } | { kind: "deleted" } | { kind: "done" } | { kind: "result"; result: Awaited<ReturnType<TurnRunner["runTurn"]>>; sceneGoal: string }> => {
              if (state.cancelled || clientClosed) return { kind: "aborted" };
              const nowScene = repo.getScene(scriptId, liveScene.id);
              if (!nowScene) return { kind: "deleted" };
              if (nowScene.state === "done") return { kind: "done" };
              const autoInput = "自动演出（第 " + (i + 1) + "/" + maxTurns + " 回合）：延续当前情境，让在场角色自然行动或回应，推动本场目的" + (nowScene.goal ? "（" + nowScene.goal + "）" : "") + "；不要替玩家角色做决定或发言。";
              send("phase", { index: i + 1, maxTurns, phase: "stage" });
              const r = await new TurnRunner(repo, llmFor()).runTurn({
                scriptId, branchId: branch.id, sceneId: liveScene.id, speaker: "director", input: autoInput, playerView: viewPlayer,
                // 自动演出也把主演出的流式草稿实时发给前端（仅展示；整段 JSON 校验通过并写入历史后才成为正式回合）。
                onStagePreview: (preview) => send("stage-preview", { index: i + 1, maxTurns, preview }),
                onPhase: (phase) => send("phase", { index: i + 1, maxTurns, phase }),
              });
              return { kind: "result", result: r, sceneGoal: nowScene.goal };
            });
            if (locked.kind === "aborted") { outcome = "aborted"; }
            else if (locked.kind === "deleted") { reason = "error"; errorMsg = "场次已被删除"; }
            else if (locked.kind === "done") { reason = "scene-done"; }
            else { result = locked.result; }
          } catch (e) { errorMsg = String((e as Error)?.message || e); reason = "error"; break; }
          if (outcome === "aborted") { reason = "aborted"; break; }
          if (reason === "error" && !result) break;
          if (reason === "scene-done" && !result) break;
          if (!result) { reason = "error"; errorMsg = "没有返回回合结果"; break; }
          turnsRun = i + 1;
          send("turn", { index: turnsRun, maxTurns, status: result.status, turn: result.turn, diff: result.diff, errors: result.errors || [] });
          if (state.cancelled || clientClosed) { reason = "aborted"; break; }
          if (result.status !== "ok") { reason = "error"; errorMsg = (result.errors || []).map(e => e.message).join("；") || result.status; break; }
          // 达到回合上限即结束：最后一回合不再多调一次收尾建议（以前会先 await askWrapHint 才检查 maxTurns）。
          if (turnsRun >= maxTurns) { reason = "max"; break; }
          if (stopOnGoal && llmFor().performWrapHint) {
            send("phase", { index: turnsRun, maxTurns, phase: "wrap-hint" });
            try { const wh = await askWrapHint(repo, llmFor(), scriptId, branch.id, liveScene.id); if (wh.hint.ready) { goalHint = wh; reason = "goal"; break; } } catch { /* 评估失败不阻断自动演出 */ }
            if (state.cancelled || clientClosed) { reason = "aborted"; break; }
          }
          await new Promise<void>(r => setTimeout(r, 30));
        }
      } finally { autoRuns.delete(runId); }
      send("stop", { reason, turnsRun, maxTurns, ...(goalHint ? { goalHint } : {}), ...(errorMsg ? { error: errorMsg } : {}) });
      if (!res.writableEnded) res.end();
      return;
    }
    if (seg[3] === "auto-run" && seg.length === 5 && seg[4] === "stop" && method === "POST") {
      const body = await readJson(req);
      const runId = typeof body.runId === "string" ? body.runId : "";
      const run = runId ? autoRuns.get(runId) : undefined;
      if (!run || run.scriptId !== scriptId) throw new HttpError(404, "自动演出已结束或不存在");
      run.cancelled = true;
      sendJson(res, 200, { ok: true, cancelled: true }); return;
    }
    // ---- 回合 ----
    if (seg[3] === "turns" && (seg.length === 4 || (seg.length === 5 && seg[4] === "stream")) && method === "POST") {
      const body = await readJson(req);
      const isOpening = body.opening === true;
      if (isOpening && body.input !== undefined && typeof body.input !== "string") throw new HttpError(400, "input 需为字符串");
      if (typeof body.sceneId !== "string" || !body.sceneId) throw new HttpError(400, "需要 sceneId 与 input");
      let inputParts: TurnInputPart[] | undefined;
      if (body.parts !== undefined) {
        if (isOpening) throw new HttpError(400, "AI 开场不支持多段输入");
        try { inputParts = parseInputParts(body.parts, new Set(chars.map(c => c.id))); }
        catch (e) { throw new HttpError(400, String((e as Error)?.message || e)); }
      }
      if (!isOpening && !inputParts && (typeof body.input !== "string" || !body.input.trim())) throw new HttpError(400, "需要 sceneId 与 input");
      if (typeof body.input === "string" && body.input.length > 20000) throw new HttpError(400, "输入过长（最多 20000 字符）");
      const sceneId = body.sceneId;
      const input: string = isOpening ? "" : (inputParts ? inputTextFromParts(inputParts) : String(body.input));
      const speaker: string = isOpening ? "director" : (inputParts ? speakerFromInputParts(inputParts) : (body.speaker === undefined ? "director" : (typeof body.speaker === "string" ? body.speaker : "")));
      if (!inputParts) {
        if (!speaker || speaker.length > 100) throw new HttpError(400, "非法说者");
        if (speaker !== "director" && speaker !== "narrator" && !chars.some(c => c.id === speaker)) throw new HttpError(400, "说者不存在：" + speaker);
      }
      optEnum(body.view, "view", VIEW_MODES);
      const playerView = body.view === "player";
      const isSSE = (String(req.headers.accept || "")).includes("text/event-stream") || seg[4] === "stream";
      const runner = new TurnRunner(repo, llmFor());
      if (isSSE) {
        await lock(async () => {
          const scNow = repo.getScene(scriptId, sceneId);
          if (!scNow) throw new HttpError(404, "场次不存在：" + sceneId);
          if (scNow.state === "done") throw new HttpError(400, "本场已结束，不能再发送回合");
          if (isOpening && repo.listTurns(branch.id).some(t => t.sceneId === sceneId)) throw new HttpError(400, "本场已经开始，无法再生成开场");
          res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store", Connection: "keep-alive", ...BASE_HEADERS });
          const sendEvent = (event: string, payload: unknown) => { if (!res.writableEnded && !res.destroyed) { try { res.write("event: " + event + "\ndata: " + JSON.stringify(payload) + "\n\n"); } catch { /* ignore */ } } };
          let clientClosed = false; const ctrl = new AbortController();
          res.on("close", () => { if (!res.writableEnded) { clientClosed = true; try { ctrl.abort(); } catch { /* ignore */ } } });
          sendEvent("status", { phase: "stage", message: "主演出流式生成中…" });
          let lastPreview = "";
          try {
            const result = await runner.runTurn({
              scriptId, branchId: branch.id, sceneId, speaker, input, inputParts, playerView, opening: isOpening, signal: ctrl.signal,
              onStagePreview: (preview) => { if (preview === lastPreview) return; lastPreview = preview; sendEvent("stage-preview", { preview }); },
              onPhase: (phase) => { sendEvent("status", { phase, message: phase === "scribe" ? "主演出完成，场记校验中…" : phase === "strict" ? "严格知识模式：按角色分别生成对白…" : "主演出流式生成中…" }); },
            });
            if (!clientClosed && !res.destroyed) sendEvent("result", result);
          } catch (e) {
            if (!clientClosed && !res.destroyed) sendEvent("error", { error: publicError(e).message });
          } finally {
            if (!res.writableEnded) { try { res.end(); } catch { /* ignore */ } }
          }
        });
        return;
      }
      const result = await lock(async () => {
        const scNow = repo.getScene(scriptId, sceneId);
        if (!scNow) throw new HttpError(404, "场次不存在：" + sceneId);
        if (scNow.state === "done") throw new HttpError(400, "本场已结束，不能再发送回合");
        if (isOpening && repo.listTurns(branch.id).some(t => t.sceneId === sceneId)) throw new HttpError(400, "本场已经开始，无法再生成开场");
        return runner.runTurn({ scriptId, branchId: branch.id, sceneId, speaker, input, inputParts, playerView, opening: isOpening });
      });
      sendJson(res, 200, result); return;
    }

    // ---- 撤销单个操作 ----
    if (seg[3] === "events" && seg.length === 8 && seg[5] === "ops" && seg[7] === "revert" && method === "POST") {
      if (!/^\d+$/.test(seg[4]!) || !/^\d+$/.test(seg[6]!)) throw new HttpError(400, "事件序号或操作下标非法");
      const seq = Number(seg[4]); const idx = Number(seg[6]);
      if (!Number.isSafeInteger(seq) || !Number.isSafeInteger(idx)) throw new HttpError(400, "事件序号或操作下标非法");
      const r = await lock(() => repo.revertOp(branch.id, seq, idx));
      if (!r.ok) throw new HttpError(r.conflict ? 409 : 400, r.error || "无法撤销");
      sendJson(res, 200, { ok: true, event: r.event }); return;
    }

    // ---- 人物表 ----
    if (seg[3] === "characters" && seg.length === 4 && method === "POST") {
      const body = await readJson(req);
      const name = reqTrimmed(body.name, "name", 100);
      const tier = body.tier === undefined ? "recurring" : validTier(body.tier);
      if (!tier) throw new HttpError(400, "非法 tier");
      const scopeInput = optEnum(body.scope, "scope", SCOPES);
      const lifecycle = optEnum(body.lifecycle, "lifecycle", LIFECYCLES) ?? "active";
      const aliases = optStringArray(body.aliases, "aliases", 50, 100) ?? [];
      const purpose = optString(body.purpose, "purpose", 500) ?? "";
      const role = optString(body.role, "role", 200) ?? "";
      const profileInput = optPlainObject(body.profile, "profile") ?? {};
      const relatedThreads = optStringArray(body.relatedThreads, "relatedThreads", 100, 100) ?? [];
      const threadIds = new Set(repo.listThreads(scriptId).map(t => t.id));
      for (const tid of relatedThreads) if (!threadIds.has(tid)) throw new HttpError(400, "线索不存在：" + tid);
      const scenes = repo.listScenes(scriptId);
      let sceneId = "";
      if (body.sceneId !== undefined) {
        if (typeof body.sceneId !== "string") throw new HttpError(400, "sceneId 需为字符串");
        sceneId = body.sceneId;
      }
      if (!sceneId) sceneId = scenes[0]?.id || "";
      const scene = scenes.find(s => s.id === sceneId);
      if (body.sceneId !== undefined && !scene) throw new HttpError(400, "场次不存在：" + body.sceneId);
      const scope: CharacterScope = scopeInput ?? (tier === "arc" ? "chapter" : tier === "bit" ? "scene" : "script");
      let scopeRef: string | null;
      if (body.scopeRef !== undefined) {
        if (body.scopeRef !== null && typeof body.scopeRef !== "string") throw new HttpError(400, "scopeRef 需为字符串或 null");
        const sr = typeof body.scopeRef === "string" ? body.scopeRef.trim() : "";
        scopeRef = sr || null;
      } else scopeRef = tier === "bit" ? (sceneId || null) : tier === "arc" ? (scene?.chapterId || null) : null;
      if (scopeRef) {
        if (scope === "scene" && !scenes.some(s => s.id === scopeRef)) throw new HttpError(400, "scopeRef 场次不存在：" + scopeRef);
        if (scope === "chapter" && !repo.listChapters(scriptId).some(c => c.id === scopeRef)) throw new HttpError(400, "scopeRef 章不存在：" + scopeRef);
        if (scope === "script") throw new HttpError(400, "scopeRef 不能用于 script 级角色");
      }
      const addToScene = optBool(body.addToScene, "addToScene");
      const created = await lock(() => inTransaction(repo.db, () => {
        const charId = repo.addCharacter(scriptId, { name, profile: { role, ...profileInput }, tier, scope, scopeRef, lifecycle, aliases, purpose, relatedThreads });
        const runner = new TurnRunner(repo, llmFor());
        if (scene && scene.locationId) runner.applyUserOps(scriptId, scene.id, [{ id: "intro-" + charId, op: { op: "introduceCharacter", characterId: charId, locationId: scene.locationId, purpose: purpose || undefined } }], branch.id);
        if (scene && addToScene !== false) repo.updateSceneCast(scriptId, scene.id, scene.cast.includes(charId) ? scene.cast : [...scene.cast, charId]);
        return { charId };
      }));
      const c = repo.getCharacter(scriptId, created.charId)!; sendJson(res, 201, { character: c, state: repo.stateAt(branch.id, Infinity).characters[created.charId] ?? null }); return;
    }

    // ---- M3 生态：角色卡导出（CCv3 JSON / PNG / CHARX；按公开规范独立写入） ----
    if (seg[3] === "characters" && seg.length === 6 && seg[5] === "card" && method === "GET") {
      const format = (url.searchParams.get("format") || "json").toLowerCase();
      if (format !== "json" && format !== "png" && format !== "charx") throw new HttpError(400, "format 只能是 json / png / charx");
      if (!repo.getCharacter(scriptId, seg[4]!)) throw new HttpError(404, "人物不存在：" + seg[4]);
      let out: ReturnType<typeof exportCharacterCard>;
      try { out = exportCharacterCard(repo, scriptId, seg[4]!, format); } catch { throw new HttpError(500, "导出角色卡失败"); }
      res.writeHead(200, { "Content-Type": out.contentType, "Content-Disposition": contentDispositionHeader(out.filename), "Cache-Control": "no-store", ...BASE_HEADERS });
      res.end(Buffer.from(out.bytes)); return;
    }
    if (seg[3] === "characters" && seg.length === 5 && method === "PATCH") {
      const body = await readJson(req); const id = seg[4]!;
      const cur = repo.getCharacter(scriptId, id); if (!cur) throw new HttpError(404, "人物不存在：" + id);
      const patch: Record<string, unknown> = {};
      if (body.tier !== undefined) { const t = validTier(body.tier); if (!t) throw new HttpError(400, "非法 tier"); patch.tier = t; }
      if (body.lifecycle !== undefined) { const lc = optEnum(body.lifecycle, "lifecycle", LIFECYCLES); patch.lifecycle = lc; }
      if (body.scope !== undefined) { const sc = optEnum(body.scope, "scope", SCOPES); patch.scope = sc; }
      const name = optTrimmed(body.name, "name", 100); if (name !== undefined) patch.name = name;
      const profile = optPlainObject(body.profile, "profile"); if (profile !== undefined) patch.profile = profile;
      if (body.role !== undefined) {
        const role = optString(body.role, "role", 200) ?? "";
        const baseProfile = isObj(patch.profile) ? patch.profile : (isObj(cur.profile) ? cur.profile : {});
        patch.profile = { ...baseProfile, role };
      }
      const aliases = optStringArray(body.aliases, "aliases", 50, 100); if (aliases !== undefined) patch.aliases = aliases;
      const purpose = optString(body.purpose, "purpose", 500); if (purpose !== undefined) patch.purpose = purpose;
      if (body.relatedThreads !== undefined) {
        const rt = optStringArray(body.relatedThreads, "relatedThreads", 100, 100) ?? [];
        const threadIds = new Set(repo.listThreads(scriptId).map(t => t.id));
        for (const tid of rt) if (!threadIds.has(tid)) throw new HttpError(400, "线索不存在：" + tid);
        patch.relatedThreads = rt;
      }
      if (body.scopeRef !== undefined) {
        if (body.scopeRef !== null && typeof body.scopeRef !== "string") throw new HttpError(400, "scopeRef 需为字符串或 null");
        const sr = typeof body.scopeRef === "string" ? body.scopeRef.trim() : "";
        const effectiveScope = (patch.scope as CharacterScope | undefined) ?? cur.scope;
        if (sr) {
          if (effectiveScope === "scene" && !repo.listScenes(scriptId).some(s => s.id === sr)) throw new HttpError(400, "scopeRef 场次不存在：" + sr);
          if (effectiveScope === "chapter" && !repo.listChapters(scriptId).some(c => c.id === sr)) throw new HttpError(400, "scopeRef 章不存在：" + sr);
          if (effectiveScope === "script") throw new HttpError(400, "scopeRef 不能用于 script 级角色");
        }
        patch.scopeRef = sr || null;
      }
      if (body.avatar !== undefined) { const av = normalizeCover(body.avatar); if (av === null) throw new HttpError(400, "头像需为 png/jpeg/webp/gif 的 data URL，且不超过 2MB"); patch.avatar = av; }
      const c = await lock(() => repo.updateCharacterMeta(scriptId, id, patch)); sendJson(res, 200, { character: c }); return;
    }
    if (seg[3] === "characters" && seg.length === 6 && method === "POST") {
      const body = await readJson(req); const charId = seg[4]!; const action = seg[5];
      const cur = repo.getCharacter(scriptId, charId); if (!cur) throw new HttpError(404, "人物不存在：" + charId);
      if (action === "promote") {
        let toTier: CharacterTier | null;
        if (body.toTier === undefined) toTier = nextTier(cur.tier);
        else toTier = validTier(body.toTier);
        if (!toTier) throw new HttpError(400, "无法再提升");
        if (TIERS.indexOf(toTier) > TIERS.indexOf(cur.tier)) throw new HttpError(400, "提升只能向上（bit → arc → recurring → lead）");
        const scenes = repo.listScenes(scriptId); const chapters = repo.listChapters(scriptId);
        let scene: SceneMeta | undefined;
        if (body.sceneId !== undefined) {
          if (typeof body.sceneId !== "string") throw new HttpError(400, "sceneId 需为字符串");
          scene = scenes.find(s => s.id === body.sceneId);
          if (!scene) throw new HttpError(400, "场次不存在：" + body.sceneId);
        } else scene = scenes[0];
        let chapterId = "";
        if (body.chapterId !== undefined) {
          if (typeof body.chapterId !== "string") throw new HttpError(400, "chapterId 需为字符串");
          if (!chapters.some(c => c.id === body.chapterId)) throw new HttpError(400, "章不存在：" + body.chapterId);
          chapterId = body.chapterId;
        } else chapterId = scene?.chapterId || chapters[0]?.id || "";
        const scope: CharacterScope = toTier === "arc" ? "chapter" : toTier === "bit" ? "scene" : "script";
        const scopeRef = scope === "script" ? null : scope === "chapter" ? chapterId : (scene?.id || "");
        if (scope !== "script" && !scopeRef) throw new HttpError(400, "缺少有效的 scopeRef");
        const c = await lock(() => repo.updateCharacterMeta(scriptId, charId, { tier: toTier, scope, scopeRef, lifecycle: "active" })); sendJson(res, 200, { character: c, from: cur.tier, to: toTier }); return;
      }
      if (action === "archive") { const c = await lock(() => repo.updateCharacterMeta(scriptId, charId, { lifecycle: "archived" })); sendJson(res, 200, { character: c }); return; }
      if (action === "recall") {
        const scenes = repo.listScenes(scriptId);
        let scene: SceneMeta | undefined;
        if (body.sceneId !== undefined) {
          if (typeof body.sceneId !== "string") throw new HttpError(400, "sceneId 需为字符串");
          scene = scenes.find(s => s.id === body.sceneId);
          if (!scene) throw new HttpError(400, "场次不存在：" + body.sceneId);
        } else scene = scenes[0];
        if (!scene) throw new HttpError(400, "需要 sceneId");
        await lock(() => inTransaction(repo.db, () => {
          const st = repo.stateAt(branch.id, Infinity); const runner = new TurnRunner(repo, llmFor()); const ops: DeltaOperation[] = [];
          if (!st.characters[charId]) ops.push({ id: "recall-intro-" + charId, op: { op: "introduceCharacter", characterId: charId, locationId: scene!.locationId, purpose: cur.purpose || undefined } });
          else if (scene!.locationId && st.characters[charId]!.locationId !== scene!.locationId) ops.push({ id: "recall-move-" + charId, op: { op: "move", characterId: charId, toLocationId: scene!.locationId } });
          if (ops.length) runner.applyUserOps(scriptId, scene!.id, ops, branch.id);
          repo.updateCharacterMeta(scriptId, charId, { lifecycle: "active" });
          if (!scene!.cast.includes(charId)) repo.updateSceneCast(scriptId, scene!.id, [...scene!.cast, charId]);
        }));
        sendJson(res, 200, { character: repo.getCharacter(scriptId, charId), scene: repo.getScene(scriptId, scene.id) }); return;
      }
      throw new HttpError(404, "未知人物操作");
    }

    // ---- 用户状态操作 ----
    if (seg[3] === "ops" && method === "POST") {
      const body = await readJson(req);
      if (typeof body.sceneId !== "string" || !body.sceneId || !Array.isArray(body.ops)) throw new HttpError(400, "需要 sceneId 与 ops");
      const sceneId = body.sceneId;
      if (!repo.getScene(scriptId, sceneId)) throw new HttpError(404, "场次不存在：" + sceneId);
      const runner = new TurnRunner(repo, llmFor());
      try {
        const r = await lock(() => runner.applyUserOps(scriptId, sceneId, body.ops as DeltaOperation[], branch.id));
        sendJson(res, 200, { event: r.event, diff: r.diff });
      } catch (e) {
        if (e instanceof OperationValidationError) throw new HttpError(400, "用户操作非法");
        throw e;
      }
      return;
    }

    // ---- CCv3 导入（按公开规范独立解析） ----
    if (seg[3] === "import" && seg[4] === "ccv3" && method === "POST") {
      const body = await readJson(req); const card = body.card; if (!isObj(card)) throw new HttpError(400, "需要 card 对象");
      const data = isObj(card.data) ? card.data : card;
      const name = reqTrimmed(data.name, "name", 100);
      const avatar = body.avatar !== undefined ? normalizeCover(body.avatar) : "";
      if (avatar === null) throw new HttpError(400, "角色卡头像需为 png/jpeg/webp/gif 的 data URL，且不超过 2MB");
      const tier = body.tier === undefined ? "lead" : validTier(body.tier);
      if (!tier) throw new HttpError(400, "非法 tier");
      const description = optString(data.description, "description", 100000) ?? "";
      const personality = optString(data.personality, "personality", 50000) ?? "";
      const scenario = optString(data.scenario, "scenario", 50000) ?? "";
      const firstMes = optString(data.first_mes, "first_mes", 50000) ?? "";
      const profile: Record<string, unknown> = { role: "导入角色", description, personality, scenario, first_mes: firstMes };
      if (data.tags !== undefined) { const tags = optStringArray(data.tags, "tags", 20, 100); if (tags) profile.tags = tags; }
      const book = isObj(data.character_book) ? data.character_book : null; const entries = book && Array.isArray(book.entries) ? book.entries : [];
      const loreIn: { title: string; content: string; keys: string[]; constant: boolean }[] = [];
      for (const raw of entries.slice(0, 200)) {
        if (!isObj(raw) || raw.enabled === false) continue;
        const content = (typeof raw.content === "string" ? raw.content : String(raw.content || "")).trim(); if (!content) continue;
        const keysRaw = Array.isArray(raw.keys) ? raw.keys : Array.isArray(raw.key) ? (raw.key as unknown[]) : [];
        const keys = keysRaw.map(k => String(k).trim().slice(0, 100)).filter(Boolean).slice(0, 50);
        const title = String(raw.name || raw.comment || keys[0] || "设定条目").trim().slice(0, 200) || "设定条目";
        loreIn.push({ title, content: content.slice(0, 4000), keys, constant: !!raw.constant });
      }
      const scenes = repo.listScenes(scriptId);
      let scene: SceneMeta | undefined;
      if (body.sceneId !== undefined && body.sceneId !== "") {
        if (typeof body.sceneId !== "string") throw new HttpError(400, "sceneId 需为字符串");
        scene = scenes.find(s => s.id === body.sceneId);
        if (!scene) throw new HttpError(400, "场次不存在：" + body.sceneId);
      } else scene = scenes[0];
      const created = await lock(() => inTransaction(repo.db, () => {
        const lore = repo.addLoreEntries(scriptId, loreIn);
        const charId = repo.addCharacter(scriptId, { name, profile, tier, scope: "script", lifecycle: "active", purpose: scenario.slice(0, 200) });
        if (avatar) repo.updateCharacterMeta(scriptId, charId, { avatar });
        if (scene && scene.locationId) new TurnRunner(repo, llmFor()).applyUserOps(scriptId, scene.id, [{ id: "import-" + charId, op: { op: "introduceCharacter", characterId: charId, locationId: scene.locationId } }], branch.id);
        return { charId, lore };
      }));
      sendJson(res, 201, { character: repo.getCharacter(scriptId, created.charId), loreCount: created.lore.length, loreIds: created.lore.map(l => l.id) }); return;
    }

    // ---- M2-2 回放 / 回退到任意事件序号（追加 system 逆操作，不删历史） ----
    if (seg[3] === "replay" && seg.length === 4 && method === "GET") {
      const rawSeq = url.searchParams.get("seq"); if (rawSeq === null || rawSeq.trim() === "") throw new HttpError(400, "需要 seq");
      if (!/^\d+$/.test(rawSeq.trim())) throw new HttpError(400, "seq 需为非负整数");
      const seq = Number(rawSeq.trim()); if (!Number.isSafeInteger(seq)) throw new HttpError(400, "seq 需为非负整数");
      const state = repo.stateAt(branch.id, seq);
      const eventCount = repo.listEvents(branch.id).filter(e => e.seq <= seq).length;
      sendJson(res, 200, { seq, state, eventCount, branchId: branch.id }); return;
    }
    if (seg[3] === "rollback" && seg.length === 4 && method === "POST") {
      const body = await readJson(req); const seq = body.seq;
      if (typeof seq !== "number" || !Number.isInteger(seq) || seq < 0) throw new HttpError(400, "seq 需为非负整数");
      const r = await lock(() => {
        const before = repo.stateAt(branch.id, Infinity);
        const event = repo.rollback(branch.id, seq);
        const after = repo.stateAt(branch.id, Infinity);
        const diff = event ? diffOperations(before, after, event.operations, event.seq) : [];
        return { ok: true, seq, event, diff };
      });
      sendJson(res, 200, r); return;
    }

    // ---- M2-2 回合正文编辑 / swipe 备选 / 独立重算状态 ----
    if (seg[3] === "turns" && seg.length === 5 && method === "PATCH") {
      const body = await readJson(req);
      const r = await lock(() => {
        const turn = repo.listTurns(branch.id).find(t => t.id === seg[4]); if (!turn) throw new HttpError(404, "回合不存在：" + seg[4]);
        const v = validateEditedTurnBlocks(repo, scriptId, branch.id, turn, body.blocks);
        if (v.errors.length) throw new HttpError(400, v.errors.map(e => e.message).join("；"));
        repo.updateTurnBlocks(turn.id, v.blocks);
        return repo.listTurns(branch.id).find(t => t.id === turn.id);
      });
      sendJson(res, 200, { turn: r }); return;
    }
    if (seg[3] === "turns" && seg.length === 6 && seg[5] === "recompute" && method === "POST") {
      const r = await lock(() => recomputeTurnState(repo, llmFor(), scriptId, branch.id, seg[4]!));
      if (!r.ok) throw new HttpError(r.status, r.message);
      sendJson(res, 200, { ok: true, turn: r.turn, event: r.event, diff: r.diff }); return;
    }
    if (seg[3] === "turns" && seg.length === 6 && seg[5] === "swipe" && method === "POST") {
      const r = await lock(async () => {
        const turn = repo.listTurns(branch.id).find(t => t.id === seg[4]); if (!turn) throw new HttpError(404, "回合不存在：" + seg[4]);
        const out = await generateSwipeBlocks(repo, llmFor(), scriptId, branch.id, turn.id);
        if (!out.ok) throw new HttpError(502, out.message || "生成备选失败");
        const fresh = repo.listTurns(branch.id).find(t => t.id === turn.id) || turn;
        const swipes = [...(fresh.swipes || []), out.blocks!];
        repo.updateTurnBody(fresh.id, fresh.blocks, swipes);
        return { swipe: out.blocks, turn: repo.listTurns(branch.id).find(t => t.id === fresh.id) };
      });
      sendJson(res, 200, r); return;
    }
    if (seg[3] === "turns" && seg.length === 7 && seg[5] === "swipe" && seg[6] === "apply" && method === "POST") {
      const body = await readJson(req);
      if (typeof body.index !== "number" || !Number.isInteger(body.index) || body.index < 0) throw new HttpError(400, "index 超出备选范围");
      const r = await lock(() => {
        const turn = repo.listTurns(branch.id).find(t => t.id === seg[4]); if (!turn) throw new HttpError(404, "回合不存在：" + seg[4]);
        const swipes = turn.swipes || []; const idx = body.index as number;
        if (idx >= swipes.length) throw new HttpError(400, "index 超出备选范围");
        const alt = swipes[idx]!;
        const v = validateEditedTurnBlocks(repo, scriptId, branch.id, turn, alt);
        if (v.errors.length) throw new HttpError(400, v.errors.map(e => e.message).join("；"));
        const next = swipes.slice(); next[idx] = turn.blocks;
        repo.updateTurnBody(turn.id, v.blocks, next);
        return repo.listTurns(branch.id).find(t => t.id === turn.id);
      });
      sendJson(res, 200, { turn: r }); return;
    }

    // ---- 重生成上回合（原子重试：失败不改旧回合/旧状态、不写新回合；成功后同事务回滚旧事件并替换） ----
    if (seg[3] === "turns" && seg.length === 6 && seg[5] === "retry" && method === "POST") {
      const body = await readJson(req);
      const newSpeaker = body.speaker === undefined ? undefined : (typeof body.speaker === "string" ? body.speaker : (() => { throw new HttpError(400, "speaker 需为字符串"); })());
      if (newSpeaker !== undefined && newSpeaker !== "" && newSpeaker.length > 100) throw new HttpError(400, "非法说者");
      const newInput = body.input === undefined ? undefined : optString(body.input, "input", 20000);
      let newParts: TurnInputPart[] | undefined;
      if (body.parts !== undefined) {
        try { newParts = parseInputParts(body.parts, new Set(chars.map(c => c.id))); }
        catch (e) { throw new HttpError(400, String((e as Error)?.message || e)); }
      }
      optEnum(body.view, "view", VIEW_MODES);
      const r = await lock(async () => {
        const turns = repo.listTurns(branch.id); const old = turns.find(t => t.id === seg[4]);
        if (!old) throw new HttpError(404, "回合不存在：" + seg[4]);
        const latest = turns[turns.length - 1];
        if (!latest || latest.id !== old.id) throw new HttpError(400, "只能重生成最后一回合");
        const oldScene = repo.getScene(scriptId, old.sceneId);
        if (oldScene && oldScene.state === "done") throw new HttpError(400, "本场已结束，不能重生成");
        const sr = old.stateResult as { status?: string; eventSeq?: number } | null | undefined;
        const oldEventSeq = sr && sr.status === "ok" && typeof sr.eventSeq === "number" ? sr.eventSeq : null;
        if (oldEventSeq !== null && repo.maxEventSeq(branch.id) > oldEventSeq) throw new HttpError(409, "回合之后已有新事件，无法重试");
        let speaker: string; let input: string; let inputParts: TurnInputPart[] | undefined;
        if (newParts) {
          inputParts = newParts; speaker = speakerFromInputParts(newParts); input = inputTextFromParts(newParts);
        } else if (old.inputParts && old.inputParts.length && newSpeaker === undefined && newInput === undefined) {
          inputParts = old.inputParts; speaker = old.speaker; input = old.input;
        } else {
          const oldSpeak = old.inputParts && old.inputParts.length ? speakerFromInputParts(old.inputParts) : old.speaker;
          speaker = newSpeaker !== undefined && newSpeaker ? newSpeaker : (oldSpeak === "multi" ? "director" : oldSpeak);
          if (speaker !== "director" && speaker !== "narrator" && !chars.some(c => c.id === speaker)) throw new HttpError(400, "说者不存在：" + speaker);
          input = newInput !== undefined && newInput.trim() ? newInput : old.input;
          if (!input.trim()) throw new HttpError(400, "重试输入不能为空");
          if (input.length > 20000) throw new HttpError(400, "输入过长（最多 20000 字符）");
        }
        const baseState = oldEventSeq !== null ? repo.stateAt(branch.id, oldEventSeq - 1) : repo.stateAt(branch.id, Infinity);
        return new TurnRunner(repo, llmFor()).runTurn({
          scriptId, branchId: branch.id, sceneId: old.sceneId, speaker, input, inputParts, playerView: body.view === "player",
          baseState, excludeTurnId: old.id, retryOf: { turnId: old.id, eventSeq: oldEventSeq },
        });
      });
      sendJson(res, 200, r); return;
    }

    // ---- M3-3 每轮行动建议（独立调用；不写库、不影响正回合；只基于玩家可知信息） ----
    if (seg[3] === "suggestions" && seg.length === 4 && method === "POST") {
      const body = await readJson(req);
      if (typeof body.sceneId !== "string" || !body.sceneId) throw new HttpError(404, "场次不存在：" + String(body.sceneId ?? ""));
      if (body.turnId !== undefined && typeof body.turnId !== "string") throw new HttpError(400, "turnId 需为字符串");
      const sceneId = body.sceneId;
      const sceneNow = repo.getScene(scriptId, sceneId);
      if (!sceneNow) throw new HttpError(404, "场次不存在：" + sceneId);
      if (sceneNow.state === "done") throw new HttpError(400, "本场已结束，不能生成行动建议");
      const scriptNow = repo.getScript(scriptId)!;
      const playerId = scriptNow.playerCharacterId && chars.some(c => c.id === scriptNow.playerCharacterId) ? scriptNow.playerCharacterId : "";
      if (!playerId) throw new HttpError(400, "需要先设置「我的角色」才能生成行动建议");
      const turns = repo.listTurns(branch.id);
      const latest = turns[turns.length - 1];
      if (!latest) throw new HttpError(400, "还没有回合，无法生成行动建议");
      if (body.turnId && body.turnId !== latest.id) throw new HttpError(409, "只能基于最新回合生成行动建议");
      if (latest.sceneId !== sceneNow.id) throw new HttpError(409, "最新回合不在当前场次，无法生成行动建议");
      const llm = llmFor();
      if (!llm.performSuggestions) throw new HttpError(501, "当前模型适配器不支持行动建议");
      const state = repo.stateAt(branch.id, Infinity);
      const playerState = state.characters[playerId];
      const names: Record<string, string> = {}; for (const c of chars) names[c.id] = c.name;
      const usable = turns.filter(t => t.sceneId === sceneNow.id && ((((t.stateResult as { status?: string } | null)?.status) || "ok") === "ok"));
      const recent = usable.slice(-2).map(t => ({ index: t.index, input: t.inputParts && t.inputParts.length ? renderInputPartsForText(t.inputParts, names) : (t.input || ""), text: renderBlocks(t.blocks, names) }));
      const knownFacts = (playerState ? playerState.knows : []).map(id => state.facts[id]?.content || "").filter(Boolean);
      const openThreads = repo.listThreads(scriptId).filter(t => { const stNow = state.threads[t.id]?.status || t.status; return stNow === "open" || stNow === "advanced"; }).map(t => t.title);
      const reqForLlm = { script: scriptNow, scene: sceneNow, playerName: names[playerId] || playerId, playerGoals: playerState ? playerState.goals : [], playerInventory: playerState ? playerState.inventory : [], knownFacts, openThreads, castNames: sceneNow.cast.map(id => names[id] || id), recent };
      try { const r = await llm.performSuggestions(reqForLlm); sendJson(res, 200, { options: r.options }); }
      catch (e) { throw new HttpError(502, "行动建议生成失败：" + String((e as Error)?.message || e)); }
      return;
    }

    // ---- M3 建议 5：私密内心独白（仅当前我的角色可见；只存私密记录，不改回合 / 事件 / 状态） ----
    if (seg[3] === "monologues" && seg.length === 4 && method === "GET") {
      const scriptNow = repo.getScript(scriptId)!;
      const playerId = scriptNow.playerCharacterId && chars.some(c => c.id === scriptNow.playerCharacterId) ? scriptNow.playerCharacterId : "";
      const monologues = playerId ? repo.listMonologues(scriptId, branch.id, playerId) : [];
      sendJson(res, 200, { monologues }); return;
    }
    if (seg[3] === "monologues" && seg.length === 4 && method === "POST") {
      const body = await readJson(req);
      if (typeof body.sceneId !== "string" || !body.sceneId) throw new HttpError(404, "场次不存在：" + String(body.sceneId ?? ""));
      const sceneId = body.sceneId;
      const sceneNow = repo.getScene(scriptId, sceneId);
      if (!sceneNow) throw new HttpError(404, "场次不存在：" + sceneId);
      if (sceneNow.state === "done") throw new HttpError(400, "本场已结束，不能记录心声");
      const scriptNow = repo.getScript(scriptId)!;
      const playerId = scriptNow.playerCharacterId && chars.some(c => c.id === scriptNow.playerCharacterId) ? scriptNow.playerCharacterId : "";
      if (!playerId) throw new HttpError(400, "需要先设置「我的角色」才能记录心声");
      const text = typeof body.text === "string" ? body.text.trim() : "";
      if (!text) throw new HttpError(400, "需要心声正文");
      if (text.length > 1000) throw new HttpError(400, "心声过长（最多 1000 字）");
      const monologue = await lock(() => repo.addMonologue(scriptId, branch.id, sceneNow.id, playerId, text));
      sendJson(res, 201, { monologue }); return;
    }
    if (seg[3] === "monologues" && seg.length === 5 && method === "DELETE") {
      const scriptNow = repo.getScript(scriptId)!;
      const playerId = scriptNow.playerCharacterId && chars.some(c => c.id === scriptNow.playerCharacterId) ? scriptNow.playerCharacterId : "";
      if (!playerId) throw new HttpError(400, "需要先设置「我的角色」");
      const ok = await lock(() => repo.deleteMonologue(scriptId, branch.id, playerId, seg[4]!));
      if (!ok) throw new HttpError(404, "心声不存在");
      sendJson(res, 200, { ok: true }); return;
    }

    // ---- 事件日志（详情） ----
    if (seg[3] === "events" && seg.length === 4 && method === "GET") {
      const events = repo.listEvents(branch.id); sendJson(res, 200, { events }); return;
    }

    // ---- M2 摘要：生成 / 重生成场摘要或章摘要（走 summaryModel 档位） ----
    if (seg[3] === "scenes" && seg.length === 6 && seg[5] === "summary" && method === "POST") {
      const sceneId = seg[4]!;
      if (!repo.getScene(scriptId, sceneId)) throw new HttpError(404, "场次不存在");
      try { const r = await generateSceneSummary(repo, llmFor(), scriptId, sceneId, branch.id); sendJson(res, 200, { summary: r.text, meta: r.meta }); }
      catch (e) { const m = String((e as Error)?.message || e); throw new HttpError(/还没有|不支持/.test(m) ? 400 : 502, m); }
      return;
    }
    if (seg[3] === "chapters" && seg.length === 6 && seg[5] === "summary" && method === "POST") {
      const chapterId = seg[4]!;
      if (!repo.listChapters(scriptId).some(c => c.id === chapterId)) throw new HttpError(404, "章不存在");
      try { const r = await generateChapterSummary(repo, llmFor(), scriptId, chapterId, branch.id); sendJson(res, 200, { summary: r.text, meta: r.meta }); }
      catch (e) { const m = String((e as Error)?.message || e); throw new HttpError(/还没有|不支持/.test(m) ? 400 : 502, m); }
      return;
    }
    // ---- M3-7 第一人称回顾（章末 / 场末；按当前我的角色；只用玩家可知素材；区间与 M2 摘要同源） ----
    if (seg[3] === "scenes" && seg.length === 6 && seg[5] === "recap" && method === "POST") {
      const sceneNow = repo.getScene(scriptId, seg[4]!); if (!sceneNow) throw new HttpError(404, "场次不存在");
      const playerId = script.playerCharacterId && chars.some(c => c.id === script.playerCharacterId) ? script.playerCharacterId : "";
      if (!playerId) throw new HttpError(400, "需要先设置「我的角色」才能生成第一人称回顾");
      if (sceneNow.state !== "done") throw new HttpError(400, "本场尚未结束，不能生成场末回顾");
      try { const r = await generateSceneRecap(repo, llmFor(), scriptId, sceneNow.id, playerId, branch.id); sendJson(res, 200, { text: r.text, meta: r.meta }); }
      catch (e) { const m = String((e as Error)?.message || e); throw new HttpError(/还没有|尚未结束|不支持|需要/.test(m) ? 400 : 502, m); }
      return;
    }
    if (seg[3] === "scenes" && seg.length === 6 && seg[5] === "recap" && method === "PATCH") {
      const sceneNow = repo.getScene(scriptId, seg[4]!); if (!sceneNow) throw new HttpError(404, "场次不存在");
      const playerId = script.playerCharacterId && chars.some(c => c.id === script.playerCharacterId) ? script.playerCharacterId : "";
      if (!playerId) throw new HttpError(400, "需要先设置「我的角色」才能编辑第一人称回顾");
      const existing = repo.getRecap(scriptId, playerId, "scene", sceneNow.id); if (!existing) throw new HttpError(404, "尚未生成场末回顾");
      const body = await readJson(req); const text = typeof body.text === "string" ? body.text.trim() : "";
      if (!text) throw new HttpError(400, "回顾内容不能为空"); if (text.length > 1800) throw new HttpError(400, "回顾内容过长（最多 1800 字）");
      const meta = repo.saveSummary(scriptId, { scope: "scene", refId: sceneNow.id, kind: "recap:" + playerId, text, fromTurnId: existing.meta.fromTurnId, toTurnId: existing.meta.toTurnId, fromSeq: existing.meta.fromSeq, toSeq: existing.meta.toSeq, model: existing.meta.model });
      sendJson(res, 200, { text, meta }); return;
    }
    if (seg[3] === "chapters" && seg.length === 6 && seg[5] === "recap" && method === "POST") {
      const chapterNow = repo.listChapters(scriptId).find(c => c.id === seg[4]!); if (!chapterNow) throw new HttpError(404, "章不存在");
      const playerId = script.playerCharacterId && chars.some(c => c.id === script.playerCharacterId) ? script.playerCharacterId : "";
      if (!playerId) throw new HttpError(400, "需要先设置「我的角色」才能生成第一人称回顾");
      try { const r = await generateChapterRecap(repo, llmFor(), scriptId, chapterNow.id, playerId, branch.id); sendJson(res, 200, { text: r.text, meta: r.meta }); }
      catch (e) { const m = String((e as Error)?.message || e); throw new HttpError(/还没有|尚未结束|不支持|需要/.test(m) ? 400 : 502, m); }
      return;
    }
    if (seg[3] === "chapters" && seg.length === 6 && seg[5] === "recap" && method === "PATCH") {
      const chapterNow = repo.listChapters(scriptId).find(c => c.id === seg[4]!); if (!chapterNow) throw new HttpError(404, "章不存在");
      const playerId = script.playerCharacterId && chars.some(c => c.id === script.playerCharacterId) ? script.playerCharacterId : "";
      if (!playerId) throw new HttpError(400, "需要先设置「我的角色」才能编辑第一人称回顾");
      const existing = repo.getRecap(scriptId, playerId, "chapter", chapterNow.id); if (!existing) throw new HttpError(404, "尚未生成章末回顾");
      const body = await readJson(req); const text = typeof body.text === "string" ? body.text.trim() : "";
      if (!text) throw new HttpError(400, "回顾内容不能为空"); if (text.length > 1800) throw new HttpError(400, "回顾内容过长（最多 1800 字）");
      const meta = repo.saveSummary(scriptId, { scope: "chapter", refId: chapterNow.id, kind: "recap:" + playerId, text, fromTurnId: existing.meta.fromTurnId, toTurnId: existing.meta.toTurnId, fromSeq: existing.meta.fromSeq, toSeq: existing.meta.toSeq, model: existing.meta.model });
      sendJson(res, 200, { text, meta }); return;
    }

    // ---- 结束本场：预览 / 确认 ----
    if (seg[3] === "scenes" && seg.length === 6 && seg[5] === "end-preview" && method === "GET") {
      const scene = repo.getScene(scriptId, seg[4]!); if (!scene) throw new HttpError(404, "场次不存在");
      const st = repo.stateAt(branch.id, Infinity);
      const candidates = repo.listCharacters(scriptId).filter(c => c.tier === "bit" && c.scopeRef === scene.id && c.lifecycle === "active").map(c => {
        const cs = st.characters[c.id]; const suggest = cs && (cs.goals.length > 0 || cs.knows.length > 0) ? "promote" : "archive";
        return { id: c.id, name: c.name, role: String((c.profile as Record<string, unknown>).role || ""), purpose: c.purpose, goals: cs?.goals || [], knows: cs?.knows || [], suggestion: suggest };
      });
      sendJson(res, 200, { scene, candidates }); return;
    }
    if (seg[3] === "scenes" && seg.length === 6 && seg[5] === "end" && method === "POST") {
      const body = await readJson(req);
      if (body.decisions !== undefined && !Array.isArray(body.decisions)) throw new HttpError(400, "decisions 需为数组");
      const decisions = Array.isArray(body.decisions) ? body.decisions : [];
      const ended = await lock(() => inTransaction(repo.db, () => {
        const scene = repo.getScene(scriptId, seg[4]!); if (!scene) throw new HttpError(404, "场次不存在");
        if (scene.state === "done") throw new HttpError(400, "本场已结束");
        const st = repo.stateAt(branch.id, Infinity);
        const candidates = repo.listCharacters(scriptId).filter(c => c.tier === "bit" && c.scopeRef === scene.id && c.lifecycle === "active");
        const resolved: { id: string; name: string; action: string; suggestion: string }[] = [];
        let cast = [...scene.cast];
        for (const c of candidates) {
          const cs = st.characters[c.id]; const suggestion = cs && (cs.goals.length > 0 || cs.knows.length > 0) ? "promote" : "archive";
          const dec = decisions.find(x => isObj(x) && x.characterId === c.id) as Record<string, unknown> | undefined;
          const action = dec && (dec.action === "promote" || dec.action === "archive") ? String(dec.action) : suggestion;
          if (action === "promote") { repo.updateCharacterMeta(scriptId, c.id, { tier: "arc", scope: "chapter", scopeRef: scene.chapterId, lifecycle: "active" }); }
          else { repo.updateCharacterMeta(scriptId, c.id, { lifecycle: "archived" }); cast = cast.filter(x => x !== c.id); }
          resolved.push({ id: c.id, name: c.name, action, suggestion });
        }
        const endedScene = repo.updateScene(scriptId, scene.id, { state: "done", cast });
        return { endedScene, resolved };
      }));
      // 场末摘要（best-effort）：失败只回传 summaryErrors，不影响本场结束。
      const sums = await maybeSummarizeAfterSceneEnd(repo, llmFor(), scriptId, ended.endedScene, branch.id);
      sendJson(res, 200, { scene: repo.getScene(scriptId, ended.endedScene.id), resolved: ended.resolved, summary: sums.summary || null, chapterSummary: sums.chapterSummary || null, summaryErrors: sums.errors.length ? sums.errors : undefined }); return;
    }

    // ---- 世界书 JSON 导入（公开格式独立解析） ----
    if (seg[3] === "import" && seg[4] === "worldbook" && method === "POST") {
      const body = await readJson(req);
      const entries = worldbookEntries(isObj(body.data) ? body.data : body);
      const lore = await lock(() => repo.addLoreEntries(scriptId, entries));
      sendJson(res, 201, { loreCount: lore.length, loreIds: lore.map(l => l.id) }); return;
    }

    // ---- M2-4 私有剧本包导出（.lspkg zip：多 JSON + assets；整本剧本，不做旧单文件兼容） ----
    if (seg[3] === "export" && seg.length === 4 && method === "GET") {
      const zip = exportScriptPackage(repo, scriptId, { includePersona: url.searchParams.get("includePersona") === "1" });
      res.writeHead(200, { "Content-Type": "application/zip", "Content-Disposition": contentDispositionHeader(script.title + ".lspkg"), "Cache-Control": "no-store", ...BASE_HEADERS });
      res.end(Buffer.from(zip)); return;
    }
    // ---- M2-4 冒险书导出（Markdown / 自包含 HTML；按当前分支） ----
    if (seg[3] === "adventure" && seg.length === 4 && method === "GET") {
      const fmt = (url.searchParams.get("format") || "md").toLowerCase();
      if (fmt !== "md" && fmt !== "html") throw new HttpError(400, "format 只能是 md 或 html");
      const book = buildAdventureBook(repo, scriptId, branch.id);
      const ext = fmt === "html" ? "html" : "md";
      res.writeHead(200, { "Content-Type": fmt === "html" ? "text/html; charset=utf-8" : "text/markdown; charset=utf-8", "Content-Disposition": contentDispositionHeader(book.title + "-adventure." + ext), "Cache-Control": "no-store", ...BASE_HEADERS });
      res.end(fmt === "html" ? book.html : book.markdown); return;
    }

    // ---- CRUD：章 ----
    if (seg[3] === "chapters" && seg.length === 4 && method === "POST") {
      const body = await readJson(req); const title = reqTrimmed(body.title, "title", 200);
      const goal = optString(body.goal, "goal", 4000) ?? "";
      const synopsis = optString(body.synopsis, "synopsis", 8000) ?? "";
      const chapter = await lock(() => repo.addChapter(scriptId, { title, goal, synopsis }));
      sendJson(res, 201, { chapter }); return;
    }
    if (seg[3] === "chapters" && seg.length === 5) {
      if (method === "PATCH") {
        const body = await readJson(req);
        const patch: Record<string, unknown> = {};
        const title = optTrimmed(body.title, "title", 200); if (title !== undefined) patch.title = title;
        const goal = optString(body.goal, "goal", 4000); if (goal !== undefined) patch.goal = goal;
        const synopsis = optString(body.synopsis, "synopsis", 8000); if (synopsis !== undefined) patch.synopsis = synopsis;
        const state = optEnum(body.state, "state", SCENE_STATES); if (state !== undefined) patch.state = state;
        const summary = optString(body.summary, "summary", 20000); if (summary !== undefined) patch.summary = summary;
        const origin = optEnum(body.origin, "origin", ORIGINS); if (origin !== undefined) patch.origin = origin;
        if (body.background !== undefined) { const bg = normalizeBackground(body.background); if (bg === null) throw new HttpError(400, "章幕背景需为预设（preset:…）或 png/jpeg/webp/gif 的 data URL（≤2MB）"); patch.background = bg; }
        const chapter = await lock(() => repo.updateChapter(scriptId, seg[4]!, patch));
        sendJson(res, 200, { chapter }); return;
      }
      if (method === "DELETE") {
        try { await lock(() => repo.deleteChapter(scriptId, seg[4]!)); sendJson(res, 200, { ok: true }); }
        catch (e) { if (e instanceof RepoConflictError) throw new HttpError(400, e.message); throw e; }
        return;
      }
    }
    // ---- CRUD：场 ----
    if (seg[3] === "scenes" && seg.length === 4 && method === "POST") {
      const body = await readJson(req);
      const chapters = repo.listChapters(scriptId); const locations = repo.listLocations(scriptId); const characters = repo.listCharacters(scriptId);
      const chapterId = body.chapterId === undefined || body.chapterId === "" ? (chapters[0]?.id || "") : (typeof body.chapterId === "string" ? body.chapterId : (() => { throw new HttpError(400, "chapterId 需为字符串"); })());
      if (!chapterId) throw new HttpError(400, "需要 chapterId（请先建章）");
      if (!chapters.some(c => c.id === chapterId)) throw new HttpError(400, "章不存在：" + chapterId);
      const title = reqTrimmed(body.title, "title", 200);
      const locationId = body.locationId === undefined || body.locationId === "" ? (locations[0]?.id || "") : (typeof body.locationId === "string" ? body.locationId : (() => { throw new HttpError(400, "locationId 需为字符串"); })());
      if (locationId && !locations.some(l => l.id === locationId)) throw new HttpError(400, "地点不存在：" + locationId);
      const cast = optStringArray(body.cast, "cast", 50, 100) ?? [];
      const charIds = new Set(characters.map(c => c.id));
      for (const cid of cast) if (!charIds.has(cid)) throw new HttpError(400, "角色不存在：" + cid);
      const ensemble = optStringArray(body.ensemble, "ensemble", 20, 200) ?? [];
      const time = optString(body.time, "time", 200) ?? "";
      const mood = optString(body.mood, "mood", 200) ?? "";
      const goal = optString(body.goal, "goal", 2000) ?? "";
      const entryCondition = optString(body.entryCondition, "entryCondition", 2000) ?? "";
      const exitCondition = optString(body.exitCondition, "exitCondition", 2000) ?? "";
      const scene = await lock(() => repo.addScene(scriptId, { chapterId, title, locationId, time, mood, goal, entryCondition, exitCondition, cast, ensemble }));
      sendJson(res, 201, { scene }); return;
    }
    if (seg[3] === "scenes" && seg.length === 5) {
      if (method === "PATCH") {
        const body = await readJson(req);
        const sceneId = seg[4]!;
        if (!repo.getScene(scriptId, sceneId)) throw new HttpError(404, "场次不存在：" + sceneId);
        const patch: Record<string, unknown> = {};
        if (body.chapterId !== undefined) {
          if (typeof body.chapterId !== "string" || !repo.listChapters(scriptId).some(c => c.id === body.chapterId)) throw new HttpError(400, "章不存在：" + String(body.chapterId));
          patch.chapterId = body.chapterId;
        }
        if (body.locationId !== undefined) {
          if (typeof body.locationId !== "string") throw new HttpError(400, "locationId 需为字符串");
          if (body.locationId && !repo.listLocations(scriptId).some(l => l.id === body.locationId)) throw new HttpError(400, "地点不存在：" + body.locationId);
          patch.locationId = body.locationId;
        }
        const title = optTrimmed(body.title, "title", 200); if (title !== undefined) patch.title = title;
        for (const [k, max] of [["time", 200], ["mood", 200], ["goal", 2000], ["entryCondition", 2000], ["exitCondition", 2000], ["summary", 20000]] as [string, number][]) {
          const v = optString(body[k], k, max); if (v !== undefined) patch[k] = v;
        }
        const state = optEnum(body.state, "state", SCENE_STATES); if (state !== undefined) patch.state = state;
        if (body.order !== undefined) {
          if (typeof body.order !== "number" || !Number.isInteger(body.order) || body.order < 0) throw new HttpError(400, "order 需为非负整数");
          patch.order = body.order;
        }
        const origin = optEnum(body.origin, "origin", ORIGINS); if (origin !== undefined) patch.origin = origin;
        if (body.background !== undefined) { const bg = normalizeBackground(body.background); if (bg === null) throw new HttpError(400, "场头背景需为预设（preset:…）或 png/jpeg/webp/gif 的 data URL（≤2MB）"); patch.background = bg; }
        if (body.ambient !== undefined) { if (typeof body.ambient !== "string" || !AMBIENT_IDS.includes(body.ambient)) throw new HttpError(400, "环境音只能是 fog / rain / drone 或空"); patch.ambient = body.ambient; }
        if (body.cast !== undefined) {
          const cast = optStringArray(body.cast, "cast", 50, 100) ?? [];
          const charIds = new Set(repo.listCharacters(scriptId).map(c => c.id));
          for (const cid of cast) if (!charIds.has(cid)) throw new HttpError(400, "角色不存在：" + cid);
          patch.cast = cast;
        }
        if (body.ensemble !== undefined) { const ens = optStringArray(body.ensemble, "ensemble", 20, 200); patch.ensemble = ens ?? []; }
        const scene = await lock(() => repo.updateScene(scriptId, sceneId, patch));
        sendJson(res, 200, { scene }); return;
      }
      if (method === "DELETE") {
        try { await lock(() => repo.deleteScene(scriptId, seg[4]!)); sendJson(res, 200, { ok: true }); }
        catch (e) { if (e instanceof RepoConflictError) throw new HttpError(400, e.message); throw e; }
        return;
      }
    }
    // ---- CRUD：地点 ----
    if (seg[3] === "locations" && seg.length === 4 && method === "POST") {
      const body = await readJson(req); const name = reqTrimmed(body.name, "name", 200);
      const description = optString(body.description, "description", 4000) ?? "";
      const loc = await lock(() => inTransaction(repo.db, () => {
        const scenes = repo.listScenes(scriptId); const scene = scenes[0]; if (!scene) throw new HttpError(400, "请先创建章与场次");
        const created = repo.addLocation(scriptId, { name, description });
        new TurnRunner(repo, llmFor()).applyUserOps(scriptId, scene.id, [{ id: "loc-" + created.id, op: { op: "addLocation", locationId: created.id } }], branch.id);
        return created;
      }));
      sendJson(res, 201, { location: loc }); return;
    }
    if (seg[3] === "locations" && seg.length === 5 && method === "PATCH") {
      const body = await readJson(req); const id = seg[4]!;
      const patch: Record<string, unknown> = {};
      const name = optTrimmed(body.name, "name", 200); if (name !== undefined) patch.name = name;
      const description = optString(body.description, "description", 4000); if (description !== undefined) patch.description = description;
      if (body.exits !== undefined) {
        const exits = optStringArray(body.exits, "exits", 100, 100) ?? [];
        const locIds = new Set(repo.listLocations(scriptId).map(l => l.id));
        for (const e of exits) if (!locIds.has(e)) throw new HttpError(400, "出口地点不存在：" + e);
        patch.exits = exits;
      }
      if (body.conditions !== undefined) { const cond = optStringArray(body.conditions, "conditions", 50, 200); patch.conditions = cond ?? []; }
      const location = await lock(() => repo.updateLocation(scriptId, id, patch));
      sendJson(res, 200, { location }); return;
    }
    // ---- CRUD：设定 ----
    if (seg[3] === "lore" && seg.length === 4 && method === "POST") {
      const body = await readJson(req);
      const title = reqTrimmed(body.title, "title", 200); const content = reqTrimmed(body.content, "content", 20000);
      let keys: string[] = [];
      if (Array.isArray(body.keys)) keys = (optStringArray(body.keys, "keys", 50, 100) ?? []);
      else if (typeof body.keys === "string") keys = body.keys.split(/[，,]/).map(s => s.trim()).filter(Boolean).map(s => s.slice(0, 100)).slice(0, 50);
      else if (body.keys !== undefined) throw new HttpError(400, "keys 需为字符串数组或字符串");
      const constant = optBool(body.constant, "constant") ?? false;
      const lore = await lock(() => repo.addLoreEntries(scriptId, [{ title, content, keys, constant }]));
      sendJson(res, 201, { lore: lore[0] }); return;
    }
    if (seg[3] === "lore" && seg.length === 5) {
      if (method === "PATCH") {
        const body = await readJson(req); const patch: Record<string, unknown> = {};
        const title = optTrimmed(body.title, "title", 200); if (title !== undefined) patch.title = title;
        const content = optTrimmed(body.content, "content", 20000); if (content !== undefined) patch.content = content;
        if (body.keys !== undefined) {
          if (Array.isArray(body.keys)) patch.keys = optStringArray(body.keys, "keys", 50, 100) ?? [];
          else if (typeof body.keys === "string") patch.keys = body.keys.split(/[，,]/).map(s => s.trim()).filter(Boolean).map(s => s.slice(0, 100)).slice(0, 50);
          else throw new HttpError(400, "keys 需为字符串数组或字符串");
        }
        const constant = optBool(body.constant, "constant"); if (constant !== undefined) patch.constant = constant;
        const lore = await lock(() => repo.updateLoreEntry(scriptId, seg[4]!, patch));
        sendJson(res, 200, { lore }); return;
      }
      if (method === "DELETE") { await lock(() => repo.deleteLoreEntry(scriptId, seg[4]!)); sendJson(res, 200, { ok: true }); return; }
    }
    // ---- CRUD：线索 ----
    if (seg[3] === "threads" && seg.length === 4 && method === "POST") {
      const body = await readJson(req); const title = reqTrimmed(body.title, "title", 200);
      const note = optString(body.note, "note", 4000) ?? "";
      const relatedCharacters = optStringArray(body.relatedCharacters, "relatedCharacters", 100, 100) ?? [];
      const charIds = new Set(chars.map(c => c.id));
      for (const cid of relatedCharacters) if (!charIds.has(cid)) throw new HttpError(400, "角色不存在：" + cid);
      const th = await lock(() => inTransaction(repo.db, () => {
        const scenes = repo.listScenes(scriptId); const scene = scenes[0]; if (!scene) throw new HttpError(400, "请先创建章与场次");
        const created = repo.addThreadRow(scriptId, { title, status: "open", note, relatedCharacters });
        new TurnRunner(repo, llmFor()).applyUserOps(scriptId, scene.id, [{ id: "th-" + created.id, op: { op: "addThread", threadId: created.id, status: "open", note: created.note } }], branch.id);
        return created;
      }));
      sendJson(res, 201, { thread: th }); return;
    }
    if (seg[3] === "threads" && seg.length === 5 && method === "PATCH") {
      const body = await readJson(req); const tid = seg[4]!;
      const existed = repo.listThreads(scriptId).find(t => t.id === tid); if (!existed) throw new HttpError(404, "线索不存在");
      const metaPatch: Record<string, unknown> = {};
      const title = optTrimmed(body.title, "title", 200); if (title !== undefined) metaPatch.title = title;
      if (body.relatedCharacters !== undefined) {
        const rc = optStringArray(body.relatedCharacters, "relatedCharacters", 100, 100) ?? [];
        const charIds = new Set(chars.map(c => c.id));
        for (const cid of rc) if (!charIds.has(cid)) throw new HttpError(400, "角色不存在：" + cid);
        metaPatch.relatedCharacters = rc;
      }
      const statusInput = optEnum(body.status, "status", THREAD_STATUSES);
      const noteInput = optString(body.note, "note", 4000);
      await lock(() => inTransaction(repo.db, () => {
        if (Object.keys(metaPatch).length) repo.updateThreadMeta(scriptId, tid, metaPatch);
        if (statusInput !== undefined || noteInput !== undefined) {
          const scenes = repo.listScenes(scriptId); const scene = scenes[0]; if (!scene) throw new HttpError(400, "请先创建章与场次");
          const st = repo.stateAt(branch.id, Infinity); const cur = st.threads[tid] || { status: existed.status, note: existed.note };
          const status = statusInput !== undefined ? statusInput : cur.status;
          const note = noteInput !== undefined ? noteInput : cur.note;
          new TurnRunner(repo, llmFor()).applyUserOps(scriptId, scene.id, [{ id: "th-up-" + tid, op: { op: "advanceThread", threadId: tid, status: status as never, note } }], branch.id);
        }
      }));
      sendJson(res, 200, { thread: repo.listThreads(scriptId).find(t => t.id === tid) }); return;
    }
    // ---- CRUD：事实（状态事件） ----
    if (seg[3] === "facts" && seg.length === 4 && method === "POST") {
      const body = await readJson(req); const content = reqTrimmed(body.content, "content", 4000);
      const certainty = body.certainty === undefined ? 0.8 : (typeof body.certainty === "number" && Number.isFinite(body.certainty) && body.certainty >= 0 && body.certainty <= 1 ? body.certainty : (() => { throw new HttpError(400, "certainty 需为 0–1 的数字"); })());
      let fid: string;
      if (body.factId !== undefined && body.factId !== "") {
        if (typeof body.factId !== "string") throw new HttpError(400, "factId 需为字符串");
        const f = body.factId.trim(); if (!f || !isSafeId(f)) throw new HttpError(400, "factId 不合法");
        fid = f;
      } else fid = "f-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 5);
      await lock(() => {
        const scenes = repo.listScenes(scriptId); const scene = scenes[0]; if (!scene) throw new HttpError(400, "请先创建章与场次");
        new TurnRunner(repo, llmFor()).applyUserOps(scriptId, scene.id, [{ id: "fact-" + fid, op: { op: "addFact", factId: fid, content, certainty } }], branch.id);
      });
      const ns = repo.stateAt(branch.id, Infinity); sendJson(res, 201, { fact: { id: fid, content: ns.facts[fid]?.content || content, certainty: ns.facts[fid]?.certainty ?? certainty } }); return;
    }
    if (seg[3] === "facts" && seg.length === 5 && method === "PATCH") {
      const body = await readJson(req); const fid = seg[4]!;
      if (!isSafeId(fid)) throw new HttpError(404, "事实不存在");
      const contentInput = body.content === undefined ? undefined : reqTrimmed(body.content, "content", 4000);
      const certaintyInput = body.certainty === undefined ? undefined : (typeof body.certainty === "number" && Number.isFinite(body.certainty) && body.certainty >= 0 && body.certainty <= 1 ? body.certainty : (() => { throw new HttpError(400, "certainty 需为 0–1 的数字"); })());
      const out = await lock(() => {
        const scenes = repo.listScenes(scriptId); const scene = scenes[0]; if (!scene) throw new HttpError(400, "请先创建章与场次");
        const cur = repo.stateAt(branch.id, Infinity).facts[fid]; if (!cur) throw new HttpError(404, "事实不存在");
        const content = contentInput !== undefined ? contentInput : cur.content;
        const certainty = certaintyInput !== undefined ? certaintyInput : cur.certainty;
        new TurnRunner(repo, llmFor()).applyUserOps(scriptId, scene.id, [{ id: "fact-up-" + fid, op: { op: "addFact", factId: fid, content, certainty } }], branch.id);
        return { id: fid, content, certainty };
      });
      sendJson(res, 200, { fact: out }); return;
    }

    throw new HttpError(404, "未知接口");
  }
  return server;
}

export async function startServer(): Promise<{ server: Server; port: number; repo: Repo; db: Db }> {
  const dataDir = process.env.LIVING_STAGE_DATA_DIR || join(process.cwd(), "data");
  const db = openDatabase(join(dataDir, "living-stage.db"));
  const repo = new Repo(db);
  if (process.env.LIVING_STAGE_SEED !== "0") await seedDemo(repo);
  const server = createApp(repo);
  const port = Number(process.env.PORT || 4173);
  await new Promise<void>((resolveListen) => server.listen(port, "127.0.0.1", resolveListen));
  enableFileLogging();
  logEvent("server_start", { port, version: "0.1.0", logFile: logFilePath() });
  return { server, port, repo, db };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  startServer().then(({ port }) => { console.log("幕间 server: http://127.0.0.1:" + port); }).catch((e) => { console.error(e); process.exit(1); });
}
