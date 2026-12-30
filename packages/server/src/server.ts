// 幕间 HTTP 服务：JSON API + SSE 状态流 + 静态托管 packages/web/dist。不引入 web 框架。
import { createServer, type Server, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { DeltaOperation, CharacterLifecycle, CharacterScope, CharacterTier } from "../../engine/src/types.ts";
import { diffOperations } from "../../engine/src/state.ts";
import { Repo } from "./repo.ts";
import type { Db } from "./db.ts";
import { openDatabase, SCHEMA_VERSION } from "./db.ts";
import { TurnRunner } from "./engine.ts";
import { makeLlm, getModelSettings, publicSettings, saveModelSettings, testModelConnection, runtimeScriptedAdapter } from "./settings.ts";
import { renderBlocks, type LLMAdapter } from "./llm.ts";
import { seedDemo, demoInput } from "./demo.ts";
import { maybeSummarizeAfterSceneEnd, generateSceneSummary, generateChapterSummary, generateSceneRecap, generateChapterRecap } from "./summaries.ts";
import { validateEditedTurnBlocks, generateSwipeBlocks, recomputeTurnState } from "./turn-edit.ts";
import { exportScriptPackage, importScriptPackage } from "./package.ts";
import { buildAdventureBook } from "./adventure.ts";
import { getPersona, savePersona } from "./persona.ts";
import { getStrictMode, setStrictMode } from "./strict.ts";
import { askWrapHint, listDirectorDrafts, generateSceneDraft, generateChapterDraft, updateDirectorDraft, confirmDirectorDraft, discardDirectorDraft, DirectorError } from "./director.ts";
import { exportCharacterCard } from "./cards.ts";

class HttpError extends Error { status: number; constructor(status: number, message: string) { super(message); this.status = status; } }
function isObj(v: unknown): v is Record<string, unknown> { return !!v && typeof v === "object" && !Array.isArray(v); }
const TIERS: CharacterTier[] = ["lead", "recurring", "arc", "bit"];
function validTier(v: unknown): CharacterTier | null { return TIERS.includes(v as CharacterTier) ? (v as CharacterTier) : null; }
function nextTier(t: CharacterTier): CharacterTier | null { const order: CharacterTier[] = ["bit", "arc", "recurring", "lead"]; const i = order.indexOf(t); return i >= 0 && i < order.length - 1 ? order[i + 1]! : null; }
const AUTO_RUN_MAX_TURNS = 5;
const autoRuns = new Map<string, { scriptId: string; cancelled: boolean }>();


function worldbookEntries(raw: unknown): { title: string; content: string; keys: string[]; constant: boolean }[] {
  const src = raw as Record<string, unknown>;
  const entriesField = src && typeof src === "object" && "entries" in src ? src.entries : src;
  const arr: unknown[] = Array.isArray(entriesField) ? entriesField : entriesField && typeof entriesField === "object" ? Object.values(entriesField as Record<string, unknown>) : [];
  const out: { title: string; content: string; keys: string[]; constant: boolean }[] = [];
  for (const e of arr.slice(0, 300)) {
    if (!e || typeof e !== "object") continue; const o = e as Record<string, unknown>; if (o.enabled === false) continue;
    const content = String(o.content || "").trim(); if (!content) continue;
    let keys: string[] = []; if (Array.isArray(o.key)) keys = o.key.map(String); else if (Array.isArray(o.keys)) keys = o.keys.map(String); else if (typeof o.key === "string") keys = o.key.split(/[,，]/).map(x => x.trim()).filter(Boolean);
    const title = String(o.comment || o.name || keys[0] || "世界书条目");
    out.push({ title, content: content.slice(0, 4000), keys, constant: !!o.constant });
  }
  return out;
}

function sendJson(res: ServerResponse, status: number, data: unknown): void {
  const body = JSON.stringify(data);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(body);
}
async function readJson(req: IncomingMessage, maxBytes = 2 * 1024 * 1024): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []; let size = 0;
  for await (const ch of req) { const b = Buffer.isBuffer(ch) ? ch : Buffer.from(ch); size += b.length; if (size > maxBytes) throw new HttpError(413, "请求体过大"); chunks.push(b); }
  if (!chunks.length) return {};
  try { const v = JSON.parse(Buffer.concat(chunks).toString("utf8")); return isObj(v) ? v : {}; } catch { throw new HttpError(400, "请求体不是合法 JSON"); }
}

async function readRawBody(req: IncomingMessage, maxBytes = 2 * 1024 * 1024): Promise<Buffer> {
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
  const urlPath = decodeURIComponent(new URL(req.url || "/", "http://localhost").pathname);
  const rel = normalize(urlPath).replace(/^([.]{2}[/\\])+/, "");
  let full = resolve(distDir, "." + (urlPath === "/" ? "/index.html" : rel));
  if (full !== resolve(distDir) && !full.startsWith(resolve(distDir) + sep)) return false;
  try {
    let s = await stat(full);
    if (s.isDirectory()) { full = join(full, "index.html"); s = await stat(full); }
    if (!s.isFile()) return false;
    const data = await readFile(full);
    res.writeHead(200, { "Content-Type": MIME[extname(full)] || "application/octet-stream", "Cache-Control": "no-cache" });
    res.end(data);
    return true;
  } catch {
    if (!extname(urlPath)) {
      try { const data = await readFile(join(distDir, "index.html")); res.writeHead(200, { "Content-Type": MIME[".html"] }); res.end(data); return true; } catch { /* 接下来 404 */ }
    }
    return false;
  }
}

export interface AppOptions { makeLlm?: (repo: Repo) => LLMAdapter; webDist?: string; }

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
  const server = createServer((req, res) => {
    void handle(req, res).catch((e) => {
      const status = e instanceof HttpError ? e.status : 500;
      if (!res.headersSent) sendJson(res, status, { error: String((e as Error).message || e) }); else res.end();
    });
  });

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url || "/", "http://localhost");
    const path = url.pathname;
    const method = req.method || "GET";
    if (!path.startsWith("/api/")) {
      if (method === "GET" && await serveStatic(req, res, distDir)) return;
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }); res.end("未找到资源（请先 npm run build:web）"); return;
    }
    const seg = path.split("/").filter(Boolean).map(decodeURIComponent); // ["api", ...]
    if (seg[1] === "health") { sendJson(res, 200, { ok: true, name: "living-stage", schemaVersion: SCHEMA_VERSION }); return; }
    if (seg[1] === "settings" && seg[2] === "model") {
      if (method === "GET") { sendJson(res, 200, publicSettings(getModelSettings(repo))); return; }
      if (method === "PUT") { const body = await readJson(req); const saved = saveModelSettings(repo, body); sendJson(res, 200, publicSettings(saved)); return; }
      if (method === "POST" && seg[3] === "test") { sendJson(res, 200, await testModelConnection(repo)); return; }
      throw new HttpError(405, "方法不允许");
    }
    if (seg[1] === "settings" && seg[2] === "persona") {
      if (method === "GET") { sendJson(res, 200, getPersona(repo)); return; }
      if (method === "PUT") { const body = await readJson(req); sendJson(res, 200, savePersona(repo, body)); return; }
      throw new HttpError(405, "方法不允许");
    }
    if (seg[1] === "settings" && seg[2] === "strict") {
      if (method === "GET") { sendJson(res, 200, { enabled: getStrictMode(repo) }); return; }
      if (method === "PUT") { const body = await readJson(req); if (typeof body.enabled !== "boolean") throw new HttpError(400, "enabled 需为布尔值"); sendJson(res, 200, { enabled: setStrictMode(repo, body.enabled) }); return; }
      throw new HttpError(405, "方法不允许");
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
      if (body.template === "blank") {
        const newScriptId = "script-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 5);
        const title = typeof body.title === "string" && body.title.trim() ? body.title.trim() : "未命名剧本";
        repo.createScript({
          meta: { id: newScriptId, title, premise: "", intro: "", cover: "", mode: "director", style: "", narratorTone: "第三人称", rules: [] },
          characters: [], locations: [{ id: "loc-main", name: "主要地点", description: "", exits: [], conditions: [] }],
          chapters: [{ id: "c1", scriptId: newScriptId, title: "第一章", goal: "", synopsis: "", state: "open", summary: "" }],
          scenes: [{ id: "s1", scriptId: newScriptId, chapterId: "c1", title: "第一场", locationId: "loc-main", time: "", mood: "", goal: "", entryCondition: "", exitCondition: "", cast: [], ensemble: [], state: "open", summary: "", order: 0 }],
        });
        sendJson(res, 201, { scriptId: newScriptId }); return;
      }
      const { scriptId } = repo.createScript(demoInput());
      sendJson(res, 201, { scriptId }); return;
    }
    if (seg[1] === "scripts" && seg.length === 3 && method === "PATCH") {
      const body = await readJson(req, 6 * 1024 * 1024);
      if (body.cover !== undefined) {
        const cover = normalizeCover(body.cover);
        if (cover === null) throw new HttpError(400, "封面图片需为 png/jpeg/webp/gif 的 data URL，且不超过 2MB");
        body.cover = cover;
      }
      if (body.playerCharacterId !== undefined) {
        if (typeof body.playerCharacterId !== "string") throw new HttpError(400, "playerCharacterId 需为字符串");
        if (!repo.getScript(seg[2]!)) throw new HttpError(404, "剧本不存在：" + seg[2]);
        if (body.playerCharacterId !== "" && !repo.listCharacters(seg[2]!).some(c => c.id === body.playerCharacterId)) throw new HttpError(400, "我的角色不存在：" + body.playerCharacterId);
      }
      if (body.mode !== undefined && body.mode !== "director" && body.mode !== "immersive") throw new HttpError(400, "mode 只能是 director 或 immersive");
      const meta = repo.updateScriptMeta(seg[2]!, body);
      sendJson(res, 200, { script: meta }); return;
    }
    if (seg[1] === "scripts" && seg[2] === "import" && seg[3] === "package" && method === "POST") {
      const raw = await readRawBody(req, 32 * 1024 * 1024);
      if (!raw.length) throw new HttpError(400, "缺少剧本包数据");
      try { const r = importScriptPackage(repo, new Uint8Array(raw)); sendJson(res, 201, r); }
      catch (e) { throw new HttpError(400, "导入剧本包失败：" + String((e as Error).message || e)); }
      return;
    }
    if (seg[1] !== "scripts" || !seg[2]) throw new HttpError(404, "未知接口");
    const scriptId = seg[2];
    const script = repo.getScript(scriptId); if (!script) throw new HttpError(404, "剧本不存在：" + scriptId);
    const branch = branchForRequest(repo, req, scriptId);
    const chars = repo.listCharacters(scriptId);
    const charNames: Record<string, string> = {}; for (const c of chars) charNames[c.id] = c.name;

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
        try { const draft = updateDirectorDraft(repo, scriptId, seg[5]!, body.payload); sendJson(res, 200, { draft }); }
        catch (e) { if (e instanceof DirectorError) throw new HttpError(e.status, e.message); throw e; }
        return;
      }
      if (seg.length === 7 && seg[6] === "confirm" && method === "POST") {
        try { const r = confirmDirectorDraft(repo, scriptId, seg[5]!); sendJson(res, 200, r); }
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
      const evs = repo.listEvents(branch.id); const lastSeq = evs.length ? evs[evs.length - 1]!.seq : 0;
      let fromSeq = lastSeq;
      if (body.fromSeq !== undefined && body.fromSeq !== null && body.fromSeq !== "") {
        const n = Number(body.fromSeq);
        if (!Number.isFinite(n) || n < 0 || Math.floor(n) !== n) throw new HttpError(400, "fromSeq 需为非负整数");
        if (n > lastSeq) throw new HttpError(400, "fromSeq 不能超过当前分支最后事件序号（" + lastSeq + "）");
        fromSeq = n;
      }
      const name = typeof body.name === "string" && body.name.trim() ? body.name.trim().slice(0, 60) : ("分支 " + (repo.listBranches(scriptId).length));
      const created = repo.createBranch(scriptId, branch.id, fromSeq, name);
      sendJson(res, 201, { branch: { id: created.id, scriptId, name: created.name, fromSeq: created.fromSeq, parentBranchId: created.parentBranchId, createdAt: created.createdAt }, branches: repo.listBranches(scriptId), mainBranchId: repo.getMainBranch(scriptId).id }); return;
    }

    // ---- M3 生态：连续自动演出（SSE：start / turn / stop；硬停止：最大回合 / 可收尾建议 ready / 用户停止 / 回合失败 / 本场结束）----
    if (seg[3] === "auto-run" && seg.length === 4 && method === "POST") {
      const body = await readJson(req);
      const sceneId = String(body.sceneId || "");
      const liveScene = sceneId ? repo.getScene(scriptId, sceneId) : null;
      if (!liveScene) throw new HttpError(404, "场次不存在：" + sceneId);
      if (liveScene.state === "done") throw new HttpError(400, "本场已结束，不能自动演出");
      const maxRaw = body.maxTurns === undefined ? 3 : Number(body.maxTurns);
      if (!Number.isInteger(maxRaw) || maxRaw < 1 || maxRaw > AUTO_RUN_MAX_TURNS) throw new HttpError(400, "maxTurns 需为 1–" + AUTO_RUN_MAX_TURNS + " 的整数");
      const maxTurns = maxRaw;
      const stopOnGoal = body.stopOnGoal !== false;
      const viewPlayer = body.view === "player";
      const runId = "auto-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6);
      const state = { scriptId, cancelled: false }; autoRuns.set(runId, state);
      res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store", Connection: "keep-alive" });
      let clientClosed = false;
      res.on("close", () => { if (!res.writableEnded) clientClosed = true; });
      const send = (event: string, payload: unknown) => { if (!res.writableEnded && !res.destroyed) res.write("event: " + event + "\ndata: " + JSON.stringify(payload) + "\n\n"); };
      let turnsRun = 0; let reason = "max"; let errorMsg = ""; let goalHint: Awaited<ReturnType<typeof askWrapHint>> | null = null;
      send("start", { runId, maxTurns, stopOnGoal, sceneId: liveScene.id, sceneTitle: liveScene.title });
      try {
        for (let i = 0; i < maxTurns; i++) {
          if (state.cancelled || clientClosed) { reason = "aborted"; break; }
          const nowScene = repo.getScene(scriptId, liveScene.id);
          if (!nowScene || nowScene.state === "done") { reason = nowScene ? "scene-done" : "error"; if (!nowScene) errorMsg = "场次已被删除"; break; }
          const autoInput = "自动演出（第 " + (i + 1) + "/" + maxTurns + " 回合）：延续当前情境，让在场角色自然行动或回应，推动本场目的" + (nowScene.goal ? "（" + nowScene.goal + "）" : "") + "；不要替玩家角色做决定或发言。";
          let result: Awaited<ReturnType<TurnRunner["runTurn"]>> | null = null;
          try { result = await new TurnRunner(repo, llmFor()).runTurn({ scriptId, branchId: branch.id, sceneId: liveScene.id, speaker: "director", input: autoInput, playerView: viewPlayer }); }
          catch (e) { errorMsg = String((e as Error).message || e); reason = "error"; break; }
          if (!result) { reason = "error"; errorMsg = "没有返回回合结果"; break; }
          turnsRun = i + 1;
          send("turn", { index: turnsRun, maxTurns, status: result.status, turn: result.turn, diff: result.diff, errors: result.errors || [] });
          if (state.cancelled || clientClosed) { reason = "aborted"; break; }
          if (result.status !== "ok") { reason = "error"; errorMsg = (result.errors || []).map(e => e.message).join("；") || result.status; break; }
          if (stopOnGoal && llmFor().performWrapHint) {
            try { const wh = await askWrapHint(repo, llmFor(), scriptId, branch.id, liveScene.id); if (wh.hint.ready) { goalHint = wh; reason = "goal"; break; } } catch { /* 评估失败不阻断自动演出 */ }
            if (state.cancelled || clientClosed) { reason = "aborted"; break; }
          }
          if (turnsRun >= maxTurns) { reason = "max"; break; }
          await new Promise<void>(r => setTimeout(r, 30));
        }
      } finally { autoRuns.delete(runId); }
      send("stop", { reason, turnsRun, maxTurns, ...(goalHint ? { goalHint } : {}), ...(errorMsg ? { error: errorMsg } : {}) });
      if (!res.writableEnded) res.end();
      return;
    }
    if (seg[3] === "auto-run" && seg.length === 5 && seg[4] === "stop" && method === "POST") {
      const body = await readJson(req);
      const runId = String(body.runId || "");
      const run = autoRuns.get(runId);
      if (!run || run.scriptId !== scriptId) throw new HttpError(404, "自动演出已结束或不存在");
      run.cancelled = true;
      sendJson(res, 200, { ok: true, cancelled: true }); return;
    }
    // ---- 回合 ----
    if (seg[3] === "turns" && (seg.length === 4 || (seg.length === 5 && seg[4] === "stream")) && method === "POST") {
      const body = await readJson(req);
      const sceneId = String(body.sceneId || ""); const input = String(body.input || ""); const speaker = String(body.speaker || "director");
      const playerView = body.view === "player";
      if (!sceneId || !input.trim()) throw new HttpError(400, "需要 sceneId 与 input");
      const scNow = repo.getScene(scriptId, sceneId);
      if (!scNow) throw new HttpError(404, "场次不存在：" + sceneId);
      if (scNow.state === "done") throw new HttpError(400, "本场已结束，不能再发送回合");
      const runner = new TurnRunner(repo, llmFor());
      if ((req.headers.accept || "").includes("text/event-stream") || seg[4] === "stream") {
        res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store", Connection: "keep-alive" });
        const sendEvent = (event: string, payload: unknown) => { if (!res.writableEnded) res.write("event: " + event + "\ndata: " + JSON.stringify(payload) + "\n\n"); };
        sendEvent("status", { phase: "stage", message: "主演出流式生成中…" });
        let lastPreview = "";
        // M2-3：主演出的流式分片只作为展示草稿（stage-preview）；完整 JSON 解析 + 确定性校验通过后才写入回合 / 事件。
        const result = await runner.runTurn({
          scriptId, branchId: branch.id, sceneId, speaker, input, playerView,
          onStagePreview: (preview) => { if (preview === lastPreview) return; lastPreview = preview; sendEvent("stage-preview", { preview }); },
          onPhase: (phase) => { sendEvent("status", { phase, message: phase === "scribe" ? "主演出完成，场记校验中…" : phase === "strict" ? "严格知识模式：按角色分别生成对白…" : "主演出流式生成中…" }); },
        });
        sendEvent("result", result);
        res.end(); return;
      }
      const result = await runner.runTurn({ scriptId, branchId: branch.id, sceneId, speaker, input, playerView });
      sendJson(res, 200, result); return;
    }

    // ---- 撤销单个操作 ----
    if (seg[3] === "events" && seg.length === 8 && seg[5] === "ops" && seg[7] === "revert" && method === "POST") {
      const seq = Number(seg[4]); const idx = Number(seg[6]);
      const r = repo.revertOp(branch.id, seq, idx);
      if (!r.ok) throw new HttpError(400, r.error || "无法撤销");
      sendJson(res, 200, { ok: true, event: r.event }); return;
    }

    // ---- 人物表 ----
    if (seg[3] === "characters" && seg.length === 4 && method === "POST") {
      const body = await readJson(req); const name = String(body.name || "").trim(); if (!name) throw new HttpError(400, "需要 name");
      const tier = validTier(body.tier) || "recurring";
      const scenes = repo.listScenes(scriptId); const sceneId = String(body.sceneId || scenes[0]?.id || ""); const scene = scenes.find(s => s.id === sceneId);
      const scopeRef = body.scopeRef !== undefined ? (String(body.scopeRef || "") || null) : (tier === "bit" ? (sceneId || null) : tier === "arc" ? (scene?.chapterId || null) : null);
      const charId = repo.addCharacter(scriptId, { name, profile: { role: String(body.role || ""), ...(isObj(body.profile) ? body.profile : {}) }, tier, scope: body.scope as CharacterScope | undefined, scopeRef, lifecycle: (body.lifecycle as CharacterLifecycle | undefined) || "active", aliases: Array.isArray(body.aliases) ? body.aliases.map(String) : [], purpose: String(body.purpose || ""), relatedThreads: Array.isArray(body.relatedThreads) ? body.relatedThreads.map(String) : [] });
      const runner = new TurnRunner(repo, llmFor());
      if (scene && scene.locationId) runner.applyUserOps(scriptId, scene.id, [{ id: "intro-" + charId, op: { op: "introduceCharacter", characterId: charId, locationId: scene.locationId, purpose: String(body.purpose || "") || undefined } }], branch.id);
      if (scene && body.addToScene !== false) repo.updateSceneCast(scriptId, scene.id, scene.cast.includes(charId) ? scene.cast : [...scene.cast, charId]);
      const c = repo.getCharacter(scriptId, charId)!; sendJson(res, 201, { character: c, state: repo.stateAt(branch.id, Infinity).characters[charId] ?? null }); return;
    }
    // ---- M3 生态：角色卡导出（CCv3 JSON / PNG / CHARX；按公开规范独立写入） ----
    if (seg[3] === "characters" && seg.length === 6 && seg[5] === "card" && method === "GET") {
      const format = (url.searchParams.get("format") || "json").toLowerCase();
      if (format !== "json" && format !== "png" && format !== "charx") throw new HttpError(400, "format 只能是 json / png / charx");
      if (!repo.getCharacter(scriptId, seg[4]!)) throw new HttpError(404, "人物不存在：" + seg[4]);
      let out: ReturnType<typeof exportCharacterCard>;
      try { out = exportCharacterCard(repo, scriptId, seg[4]!, format); } catch (e) { throw new HttpError(500, "导出角色卡失败：" + String((e as Error).message || e)); }
      res.writeHead(200, { "Content-Type": out.contentType, "Content-Disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(out.filename), "Cache-Control": "no-store" });
      res.end(Buffer.from(out.bytes)); return;
    }
    if (seg[3] === "characters" && seg.length === 5 && method === "PATCH") {
      const body = await readJson(req); const id = seg[4]!;
      if (body.tier !== undefined && !validTier(body.tier)) throw new HttpError(400, "非法 tier");
      if (body.lifecycle !== undefined && !["planned", "active", "archived"].includes(String(body.lifecycle))) throw new HttpError(400, "非法 lifecycle");
      const patch: Record<string, unknown> = {};
      for (const k of ["name", "profile", "tier", "scope", "scopeRef", "lifecycle", "aliases", "purpose", "relatedThreads"]) if (body[k] !== undefined) patch[k] = body[k];
      if (body.avatar !== undefined) { const av = normalizeCover(body.avatar); if (av === null) throw new HttpError(400, "头像需为 png/jpeg/webp/gif 的 data URL，且不超过 2MB"); patch.avatar = av; }
      if (isObj(patch.profile) && body.role !== undefined) patch.profile = { ...patch.profile, role: String(body.role) };
      const c = repo.updateCharacterMeta(scriptId, id, patch); sendJson(res, 200, { character: c }); return;
    }
    if (seg[3] === "characters" && seg.length === 6 && method === "POST") {
      const body = await readJson(req); const charId = seg[4]!; const action = seg[5];
      const cur = repo.getCharacter(scriptId, charId); if (!cur) throw new HttpError(404, "人物不存在：" + charId);
      if (action === "promote") {
        const toTier = validTier(body.toTier) || nextTier(cur.tier); if (!toTier) throw new HttpError(400, "无法再提升");
        if (TIERS.indexOf(toTier) > TIERS.indexOf(cur.tier)) throw new HttpError(400, "提升只能向上（bit → arc → recurring → lead）");
        const scenes = repo.listScenes(scriptId); const scene = scenes.find(s => s.id === String(body.sceneId || scenes[0]?.id || ""));
        const scope: CharacterScope = toTier === "arc" ? "chapter" : toTier === "bit" ? "scene" : "script";
        const scopeRef = scope === "script" ? null : scope === "chapter" ? String(body.chapterId || scene?.chapterId || repo.listChapters(scriptId)[0]?.id || "") : String(body.sceneId || scene?.id || "");
        const c = repo.updateCharacterMeta(scriptId, charId, { tier: toTier, scope, scopeRef, lifecycle: "active" }); sendJson(res, 200, { character: c, from: cur.tier, to: toTier }); return;
      }
      if (action === "archive") { const c = repo.updateCharacterMeta(scriptId, charId, { lifecycle: "archived" }); sendJson(res, 200, { character: c }); return; }
      if (action === "recall") {
        const scenes = repo.listScenes(scriptId); const scene = scenes.find(s => s.id === String(body.sceneId || scenes[0]?.id || "")); if (!scene) throw new HttpError(400, "需要 sceneId");
        const st = repo.stateAt(branch.id, Infinity); const runner = new TurnRunner(repo, llmFor()); const ops: DeltaOperation[] = [];
        if (!st.characters[charId]) ops.push({ id: "recall-intro-" + charId, op: { op: "introduceCharacter", characterId: charId, locationId: scene.locationId, purpose: cur.purpose || undefined } });
        else if (scene.locationId && st.characters[charId]!.locationId !== scene.locationId) ops.push({ id: "recall-move-" + charId, op: { op: "move", characterId: charId, toLocationId: scene.locationId } });
        if (ops.length) runner.applyUserOps(scriptId, scene.id, ops, branch.id);
        repo.updateCharacterMeta(scriptId, charId, { lifecycle: "active" });
        if (!scene.cast.includes(charId)) repo.updateSceneCast(scriptId, scene.id, [...scene.cast, charId]);
        sendJson(res, 200, { character: repo.getCharacter(scriptId, charId), scene: repo.getScene(scriptId, scene.id) }); return;
      }
      throw new HttpError(404, "未知人物操作");
    }

    // ---- 用户状态操作 ----
    if (seg[3] === "ops" && method === "POST") {
      const body = await readJson(req); const sceneId = String(body.sceneId || ""); if (!sceneId || !Array.isArray(body.ops)) throw new HttpError(400, "需要 sceneId 与 ops");
      const runner = new TurnRunner(repo, llmFor());
      try { const r = runner.applyUserOps(scriptId, sceneId, body.ops as DeltaOperation[], branch.id); sendJson(res, 200, { event: r.event, diff: r.diff }); }
      catch (e) { throw new HttpError(400, String((e as Error).message || e)); }
      return;
    }

    // ---- CCv3 导入（按公开规范独立解析） ----
    if (seg[3] === "import" && seg[4] === "ccv3" && method === "POST") {
      const body = await readJson(req); const card = body.card; if (!isObj(card)) throw new HttpError(400, "需要 card 对象");
      const data = isObj(card.data) ? card.data : card;
      const name = String(data.name || "").trim(); if (!name) throw new HttpError(400, "角色卡缺少 name");
      const avatar = body.avatar !== undefined ? normalizeCover(body.avatar) : "";
      if (avatar === null) throw new HttpError(400, "角色卡头像需为 png/jpeg/webp/gif 的 data URL，且不超过 2MB");
      const profile: Record<string, unknown> = { role: "导入角色", description: String(data.description || ""), personality: String(data.personality || ""), scenario: String(data.scenario || ""), first_mes: String(data.first_mes || "") };
      if (Array.isArray(data.tags)) profile.tags = data.tags.map(String).slice(0, 20);
      const book = isObj(data.character_book) ? data.character_book : null; const entries = book && Array.isArray(book.entries) ? book.entries : [];
      const loreIn: { title: string; content: string; keys: string[]; constant: boolean }[] = [];
      for (const raw of entries.slice(0, 200)) { if (!isObj(raw) || raw.enabled === false) continue; const content = String(raw.content || "").trim(); if (!content) continue; const keys = Array.isArray(raw.keys) ? raw.keys.map(String) : Array.isArray(raw.key) ? (raw.key as unknown[]).map(String) : []; const title = String(raw.name || raw.comment || keys[0] || "设定条目"); loreIn.push({ title, content: content.slice(0, 4000), keys, constant: !!raw.constant }); }
      const lore = repo.addLoreEntries(scriptId, loreIn);
      const scenes = repo.listScenes(scriptId); const scene = scenes.find(s => s.id === String(body.sceneId || scenes[0]?.id || ""));
      const charId = repo.addCharacter(scriptId, { name, profile, tier: validTier(body.tier) || "lead", scope: "script", lifecycle: "active", purpose: String(data.scenario || "").slice(0, 200) });
      if (avatar) repo.updateCharacterMeta(scriptId, charId, { avatar });
      if (scene && scene.locationId) new TurnRunner(repo, llmFor()).applyUserOps(scriptId, scene.id, [{ id: "import-" + charId, op: { op: "introduceCharacter", characterId: charId, locationId: scene.locationId } }], branch.id);
      sendJson(res, 201, { character: repo.getCharacter(scriptId, charId), loreCount: lore.length, loreIds: lore.map(l => l.id) }); return;
    }


    // ---- M2-2 回放 / 回退到任意事件序号（追加 system 逆操作，不删历史） ----
    if (seg[3] === "replay" && seg.length === 4 && method === "GET") {
      const rawSeq = url.searchParams.get("seq"); if (rawSeq === null || rawSeq.trim() === "") throw new HttpError(400, "需要 seq");
      const seq = Number(rawSeq); if (!Number.isFinite(seq) || seq < 0 || Math.floor(seq) !== seq) throw new HttpError(400, "seq 需为非负整数");
      const state = repo.stateAt(branch.id, seq);
      const eventCount = repo.listEvents(branch.id).filter(e => e.seq <= seq).length;
      sendJson(res, 200, { seq, state, eventCount, branchId: branch.id }); return;
    }
    if (seg[3] === "rollback" && seg.length === 4 && method === "POST") {
      const body = await readJson(req); const seq = Number(body.seq);
      if (!Number.isFinite(seq) || seq < 0 || Math.floor(seq) !== seq) throw new HttpError(400, "seq 需为非负整数");
      const before = repo.stateAt(branch.id, Infinity);
      const event = repo.rollback(branch.id, seq);
      const after = repo.stateAt(branch.id, Infinity);
      const diff = event ? diffOperations(before, after, event.operations, event.seq) : [];
      sendJson(res, 200, { ok: true, seq, event, diff }); return;
    }

    // ---- M2-2 回合正文编辑 / swipe 备选 / 独立重算状态 ----
    if (seg[3] === "turns" && seg.length === 5 && method === "PATCH") {
      const body = await readJson(req);
      const turn = repo.listTurns(branch.id).find(t => t.id === seg[4]); if (!turn) throw new HttpError(404, "回合不存在：" + seg[4]);
      const v = validateEditedTurnBlocks(repo, scriptId, branch.id, turn, body.blocks);
      if (v.errors.length) throw new HttpError(400, v.errors.map(e => e.message).join("；"));
      repo.updateTurnBlocks(turn.id, v.blocks);
      sendJson(res, 200, { turn: repo.listTurns(branch.id).find(t => t.id === turn.id) }); return;
    }
    if (seg[3] === "turns" && seg.length === 6 && seg[5] === "recompute" && method === "POST") {
      const r = await recomputeTurnState(repo, llmFor(), scriptId, branch.id, seg[4]!);
      if (!r.ok) throw new HttpError(r.status, r.message);
      sendJson(res, 200, { ok: true, turn: r.turn, event: r.event, diff: r.diff }); return;
    }
    if (seg[3] === "turns" && seg.length === 6 && seg[5] === "swipe" && method === "POST") {
      const turn = repo.listTurns(branch.id).find(t => t.id === seg[4]); if (!turn) throw new HttpError(404, "回合不存在：" + seg[4]);
      const r = await generateSwipeBlocks(repo, llmFor(), scriptId, branch.id, turn.id);
      if (!r.ok) throw new HttpError(502, r.message || "生成备选失败");
      const swipes = [...(turn.swipes || []), r.blocks!];
      repo.updateTurnBody(turn.id, turn.blocks, swipes);
      sendJson(res, 200, { swipe: r.blocks, turn: repo.listTurns(branch.id).find(t => t.id === turn.id) }); return;
    }
    if (seg[3] === "turns" && seg.length === 7 && seg[5] === "swipe" && seg[6] === "apply" && method === "POST") {
      const body = await readJson(req);
      const turn = repo.listTurns(branch.id).find(t => t.id === seg[4]); if (!turn) throw new HttpError(404, "回合不存在：" + seg[4]);
      const swipes = turn.swipes || []; const idx = Number(body.index);
      if (!Number.isInteger(idx) || idx < 0 || idx >= swipes.length) throw new HttpError(400, "index 超出备选范围");
      const next = swipes.slice(); const alt = next[idx]!; next[idx] = turn.blocks;
      repo.updateTurnBody(turn.id, alt, next);
      sendJson(res, 200, { turn: repo.listTurns(branch.id).find(t => t.id === turn.id) }); return;
    }

    // ---- 重生成上回合 ----
    if (seg[3] === "turns" && seg.length === 6 && seg[5] === "retry" && method === "POST") {
      const turns = repo.listTurns(branch.id); const old = turns.find(t => t.id === seg[4]);
      if (!old) throw new HttpError(404, "回合不存在：" + seg[4]);
      const latest = turns[turns.length - 1];
      if (!latest || latest.id !== old.id) throw new HttpError(400, "只能重生成最后一回合");
      const oldScene = repo.getScene(scriptId, old.sceneId);
      if (oldScene && oldScene.state === "done") throw new HttpError(400, "本场已结束，不能重生成");
      const body = await readJson(req);
      const sr = old.stateResult as { status?: string; eventSeq?: number } | null | undefined;
      if (sr && sr.status === "ok" && typeof sr.eventSeq === "number") repo.rollback(branch.id, sr.eventSeq - 1);
      repo.updateTurnStateResult(old.id, { ...(old.stateResult || {}), status: "replaced" });
      const runner = new TurnRunner(repo, llmFor());
      const result = await runner.runTurn({ scriptId, branchId: branch.id, sceneId: old.sceneId, speaker: typeof body.speaker === "string" && body.speaker ? body.speaker : old.speaker, input: typeof body.input === "string" && body.input.trim() ? body.input : old.input, playerView: body.view === "player" });
      sendJson(res, 200, result); return;
    }

    // ---- M3-3 每轮行动建议（独立调用；不写库、不影响正回合；只基于玩家可知信息） ----
    if (seg[3] === "suggestions" && seg.length === 4 && method === "POST") {
      const body = await readJson(req);
      const sceneId = String(body.sceneId || "");
      const sceneNow = sceneId ? repo.getScene(scriptId, sceneId) : null;
      if (!sceneNow) throw new HttpError(404, "场次不存在：" + sceneId);
      if (sceneNow.state === "done") throw new HttpError(400, "本场已结束，不能生成行动建议");
      const scriptNow = repo.getScript(scriptId)!;
      const chars = repo.listCharacters(scriptId);
      const playerId = scriptNow.playerCharacterId && chars.some(c => c.id === scriptNow.playerCharacterId) ? scriptNow.playerCharacterId : "";
      if (!playerId) throw new HttpError(400, "需要先设置「我的角色」才能生成行动建议");
      const turns = repo.listTurns(branch.id);
      const latest = turns[turns.length - 1];
      if (!latest) throw new HttpError(400, "还没有回合，无法生成行动建议");
      if (body.turnId && String(body.turnId) !== latest.id) throw new HttpError(409, "只能基于最新回合生成行动建议");
      if (latest.sceneId !== sceneNow.id) throw new HttpError(409, "最新回合不在当前场次，无法生成行动建议");
      const llm = llmFor();
      if (!llm.performSuggestions) throw new HttpError(501, "当前模型适配器不支持行动建议");
      const state = repo.stateAt(branch.id, Infinity);
      const playerState = state.characters[playerId];
      const names: Record<string, string> = {}; for (const c of chars) names[c.id] = c.name;
      const usable = turns.filter(t => t.sceneId === sceneNow.id && ((((t.stateResult as { status?: string } | null)?.status) || "ok") === "ok"));
      const recent = usable.slice(-2).map(t => ({ index: t.index, input: t.input || "", text: renderBlocks(t.blocks, names) }));
      const knownFacts = (playerState ? playerState.knows : []).map(id => state.facts[id] ? state.facts[id]!.content : id).filter(Boolean);
      const openThreads = repo.listThreads(scriptId).filter(t => { const stNow = state.threads[t.id]?.status || t.status; return stNow === "open" || stNow === "advanced"; }).map(t => t.title);
      const reqForLlm = { script: scriptNow, scene: sceneNow, playerName: names[playerId] || playerId, playerGoals: playerState ? playerState.goals : [], playerInventory: playerState ? playerState.inventory : [], knownFacts, openThreads, castNames: sceneNow.cast.map(id => names[id] || id), recent };
      try { const r = await llm.performSuggestions(reqForLlm); sendJson(res, 200, { options: r.options }); }
      catch (e) { throw new HttpError(502, "行动建议生成失败：" + String((e as Error).message || e)); }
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
      const sceneId = String(body.sceneId || "");
      const sceneNow = sceneId ? repo.getScene(scriptId, sceneId) : null;
      if (!sceneNow) throw new HttpError(404, "场次不存在：" + sceneId);
      if (sceneNow.state === "done") throw new HttpError(400, "本场已结束，不能记录心声");
      const scriptNow = repo.getScript(scriptId)!;
      const playerId = scriptNow.playerCharacterId && chars.some(c => c.id === scriptNow.playerCharacterId) ? scriptNow.playerCharacterId : "";
      if (!playerId) throw new HttpError(400, "需要先设置「我的角色」才能记录心声");
      const text = typeof body.text === "string" ? body.text.trim() : "";
      if (!text) throw new HttpError(400, "需要心声正文");
      if (text.length > 1000) throw new HttpError(400, "心声过长（最多 1000 字）");
      const monologue = repo.addMonologue(scriptId, branch.id, sceneNow.id, playerId, text);
      sendJson(res, 201, { monologue }); return;
    }
    if (seg[3] === "monologues" && seg.length === 5 && method === "DELETE") {
      const scriptNow = repo.getScript(scriptId)!;
      const playerId = scriptNow.playerCharacterId && chars.some(c => c.id === scriptNow.playerCharacterId) ? scriptNow.playerCharacterId : "";
      if (!playerId) throw new HttpError(400, "需要先设置「我的角色」");
      const ok = repo.deleteMonologue(scriptId, branch.id, playerId, seg[4]!);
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
      catch (e) { const m = String((e as Error).message || e); throw new HttpError(/还没有|不支持/.test(m) ? 400 : 502, m); }
      return;
    }
    if (seg[3] === "chapters" && seg.length === 6 && seg[5] === "summary" && method === "POST") {
      const chapterId = seg[4]!;
      if (!repo.listChapters(scriptId).some(c => c.id === chapterId)) throw new HttpError(404, "章不存在");
      try { const r = await generateChapterSummary(repo, llmFor(), scriptId, chapterId, branch.id); sendJson(res, 200, { summary: r.text, meta: r.meta }); }
      catch (e) { const m = String((e as Error).message || e); throw new HttpError(/还没有|不支持/.test(m) ? 400 : 502, m); }
      return;
    }
    // ---- M3-7 第一人称回顾（章末 / 场末；按当前我的角色；只用玩家可知素材；区间与 M2 摘要同源） ----
    if (seg[3] === "scenes" && seg.length === 6 && seg[5] === "recap" && method === "POST") {
      const sceneNow = repo.getScene(scriptId, seg[4]!); if (!sceneNow) throw new HttpError(404, "场次不存在");
      const playerId = script.playerCharacterId && chars.some(c => c.id === script.playerCharacterId) ? script.playerCharacterId : "";
      if (!playerId) throw new HttpError(400, "需要先设置「我的角色」才能生成第一人称回顾");
      if (sceneNow.state !== "done") throw new HttpError(400, "本场尚未结束，不能生成场末回顾");
      try { const r = await generateSceneRecap(repo, llmFor(), scriptId, sceneNow.id, playerId, branch.id); sendJson(res, 200, { text: r.text, meta: r.meta }); }
      catch (e) { const m = String((e as Error).message || e); throw new HttpError(/还没有|尚未结束|不支持|需要/.test(m) ? 400 : 502, m); }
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
      catch (e) { const m = String((e as Error).message || e); throw new HttpError(/还没有|尚未结束|不支持|需要/.test(m) ? 400 : 502, m); }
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
      const scene = repo.getScene(scriptId, seg[4]!); if (!scene) throw new HttpError(404, "场次不存在");
      if (scene.state === "done") throw new HttpError(400, "本场已结束");
      const body = await readJson(req); const decisions = Array.isArray(body.decisions) ? body.decisions : [];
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
      // 场末摘要（best-effort）：失败只回传 summaryErrors，不影响本场结束。
      const sums = await maybeSummarizeAfterSceneEnd(repo, llmFor(), scriptId, endedScene, branch.id);
      sendJson(res, 200, { scene: repo.getScene(scriptId, scene.id), resolved, summary: sums.summary || null, chapterSummary: sums.chapterSummary || null, summaryErrors: sums.errors.length ? sums.errors : undefined }); return;
    }

    // ---- 世界书 JSON 导入（公开格式独立解析） ----
    if (seg[3] === "import" && seg[4] === "worldbook" && method === "POST") {
      const body = await readJson(req);
      const entries = worldbookEntries(isObj(body.data) ? body.data : body);
      const lore = repo.addLoreEntries(scriptId, entries);
      sendJson(res, 201, { loreCount: lore.length, loreIds: lore.map(l => l.id) }); return;
    }

    // ---- M2-4 私有剧本包导出（.lspkg zip：多 JSON + assets；整本剧本，不做旧单文件兼容） ----
    if (seg[3] === "export" && seg.length === 4 && method === "GET") {
      const zip = exportScriptPackage(repo, scriptId, { includePersona: url.searchParams.get("includePersona") === "1" });
      res.writeHead(200, { "Content-Type": "application/zip", "Content-Disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(script.title + ".lspkg"), "Cache-Control": "no-store" });
      res.end(Buffer.from(zip)); return;
    }
    // ---- M2-4 冒险书导出（Markdown / 自包含 HTML；按当前分支） ----
    if (seg[3] === "adventure" && seg.length === 4 && method === "GET") {
      const fmt = (url.searchParams.get("format") || "md").toLowerCase();
      if (fmt !== "md" && fmt !== "html") throw new HttpError(400, "format 只能是 md 或 html");
      const book = buildAdventureBook(repo, scriptId, branch.id);
      const ext = fmt === "html" ? "html" : "md";
      res.writeHead(200, { "Content-Type": fmt === "html" ? "text/html; charset=utf-8" : "text/markdown; charset=utf-8", "Content-Disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(book.title + "-adventure." + ext), "Cache-Control": "no-store" });
      res.end(fmt === "html" ? book.html : book.markdown); return;
    }

    // ---- CRUD：章 ----
    if (seg[3] === "chapters" && seg.length === 4 && method === "POST") {
      const body = await readJson(req); const title = String(body.title || "").trim(); if (!title) throw new HttpError(400, "需要 title");
      sendJson(res, 201, { chapter: repo.addChapter(scriptId, { title, goal: String(body.goal || ""), synopsis: String(body.synopsis || "") }) }); return;
    }
    if (seg[3] === "chapters" && seg.length === 5) {
      if (method === "PATCH") { const body = await readJson(req); if (body.background !== undefined) { const bg = normalizeBackground(body.background); if (bg === null) throw new HttpError(400, "章幕背景需为预设（preset:…）或 png/jpeg/webp/gif 的 data URL（≤2MB）"); body.background = bg; } sendJson(res, 200, { chapter: repo.updateChapter(scriptId, seg[4]!, body) }); return; }
      if (method === "DELETE") { try { repo.deleteChapter(scriptId, seg[4]!); sendJson(res, 200, { ok: true }); } catch (e) { throw new HttpError(400, String((e as Error).message)); } return; }
    }
    // ---- CRUD：场 ----
    if (seg[3] === "scenes" && seg.length === 4 && method === "POST") {
      const body = await readJson(req); const chapterId = String(body.chapterId || repo.listChapters(scriptId)[0]?.id || ""); const title = String(body.title || "").trim();
      if (!chapterId) throw new HttpError(400, "需要 chapterId（请先建章）"); if (!title) throw new HttpError(400, "需要 title");
      sendJson(res, 201, { scene: repo.addScene(scriptId, { chapterId, title, locationId: String(body.locationId || repo.listLocations(scriptId)[0]?.id || ""), time: String(body.time || ""), mood: String(body.mood || ""), goal: String(body.goal || ""), cast: Array.isArray(body.cast) ? body.cast.map(String) : [], ensemble: Array.isArray(body.ensemble) ? body.ensemble.map(String) : [] }) }); return;
    }
    if (seg[3] === "scenes" && seg.length === 5) {
      if (method === "PATCH") { const body = await readJson(req); if (body.background !== undefined) { const bg = normalizeBackground(body.background); if (bg === null) throw new HttpError(400, "场头背景需为预设（preset:…）或 png/jpeg/webp/gif 的 data URL（≤2MB）"); body.background = bg; } if (body.ambient !== undefined) { if (typeof body.ambient !== "string" || !AMBIENT_IDS.includes(body.ambient)) throw new HttpError(400, "环境音只能是 fog / rain / drone 或空"); } sendJson(res, 200, { scene: repo.updateScene(scriptId, seg[4]!, body) }); return; }
      if (method === "DELETE") { try { repo.deleteScene(scriptId, seg[4]!); sendJson(res, 200, { ok: true }); } catch (e) { throw new HttpError(400, String((e as Error).message)); } return; }
    }
    // ---- CRUD：地点 ----
    if (seg[3] === "locations" && seg.length === 4 && method === "POST") {
      const body = await readJson(req); const name = String(body.name || "").trim(); if (!name) throw new HttpError(400, "需要 name");
      const scene = repo.listScenes(scriptId)[0]; if (!scene) throw new HttpError(400, "请先创建章与场次");
      const loc = repo.addLocation(scriptId, { name, description: String(body.description || "") });
      new TurnRunner(repo, llmFor()).applyUserOps(scriptId, scene.id, [{ id: "loc-" + loc.id, op: { op: "addLocation", locationId: loc.id } }], branch.id);
      sendJson(res, 201, { location: loc }); return;
    }
    if (seg[3] === "locations" && seg.length === 5 && method === "PATCH") { sendJson(res, 200, { location: repo.updateLocation(scriptId, seg[4]!, await readJson(req)) }); return; }
    // ---- CRUD：设定 ----
    if (seg[3] === "lore" && seg.length === 4 && method === "POST") {
      const body = await readJson(req); const title = String(body.title || "").trim(); const content = String(body.content || "").trim(); if (!title || !content) throw new HttpError(400, "需要 title 与 content");
      const lore = repo.addLoreEntries(scriptId, [{ title, content, keys: Array.isArray(body.keys) ? body.keys.map(String) : typeof body.keys === "string" ? String(body.keys).split(/[，,]/).map(s => s.trim()).filter(Boolean) : [], constant: !!body.constant }]);
      sendJson(res, 201, { lore: lore[0] }); return;
    }
    if (seg[3] === "lore" && seg.length === 5) {
      if (method === "PATCH") { sendJson(res, 200, { lore: repo.updateLoreEntry(scriptId, seg[4]!, await readJson(req)) }); return; }
      if (method === "DELETE") { repo.deleteLoreEntry(scriptId, seg[4]!); sendJson(res, 200, { ok: true }); return; }
    }
    // ---- CRUD：线索 ----
    if (seg[3] === "threads" && seg.length === 4 && method === "POST") {
      const body = await readJson(req); const title = String(body.title || "").trim(); if (!title) throw new HttpError(400, "需要 title");
      const scene = repo.listScenes(scriptId)[0]; if (!scene) throw new HttpError(400, "请先创建章与场次");
      const th = repo.addThreadRow(scriptId, { title, status: "open", note: String(body.note || ""), relatedCharacters: Array.isArray(body.relatedCharacters) ? body.relatedCharacters.map(String) : [] });
      new TurnRunner(repo, llmFor()).applyUserOps(scriptId, scene.id, [{ id: "th-" + th.id, op: { op: "addThread", threadId: th.id, status: "open", note: th.note } }], branch.id);
      sendJson(res, 201, { thread: th }); return;
    }
    if (seg[3] === "threads" && seg.length === 5 && method === "PATCH") {
      const body = await readJson(req); const tid = seg[4]!; const existed = repo.listThreads(scriptId).find(t => t.id === tid); if (!existed) throw new HttpError(404, "线索不存在");
      const metaPatch: Record<string, unknown> = {}; for (const k of ["title", "relatedCharacters"]) if (body[k] !== undefined) metaPatch[k] = body[k];
      if (Object.keys(metaPatch).length) repo.updateThreadMeta(scriptId, tid, metaPatch);
      if (body.status !== undefined || body.note !== undefined) {
        const scene = repo.listScenes(scriptId)[0]; if (!scene) throw new HttpError(400, "请先创建章与场次");
        const st = repo.stateAt(branch.id, Infinity); const cur = st.threads[tid] || { status: existed.status, note: existed.note };
        const status = body.status !== undefined ? String(body.status) : cur.status; const note = body.note !== undefined ? String(body.note) : cur.note;
        new TurnRunner(repo, llmFor()).applyUserOps(scriptId, scene.id, [{ id: "th-up-" + tid, op: { op: "advanceThread", threadId: tid, status: status as never, note } }], branch.id);
      }
      sendJson(res, 200, { thread: repo.listThreads(scriptId).find(t => t.id === tid) }); return;
    }
    // ---- CRUD：事实（状态事件） ----
    if (seg[3] === "facts" && seg.length === 4 && method === "POST") {
      const body = await readJson(req); const content = String(body.content || "").trim(); if (!content) throw new HttpError(400, "需要 content");
      const scene = repo.listScenes(scriptId)[0]; if (!scene) throw new HttpError(400, "请先创建章与场次");
      const certainty = Number.isFinite(Number(body.certainty)) ? Math.max(0, Math.min(1, Number(body.certainty))) : 0.8;
      const fid = String(body.factId || "").trim() || ("f-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 5));
      new TurnRunner(repo, llmFor()).applyUserOps(scriptId, scene.id, [{ id: "fact-" + fid, op: { op: "addFact", factId: fid, content, certainty } }], branch.id);
      const ns = repo.stateAt(branch.id, Infinity); sendJson(res, 201, { fact: { id: fid, content: ns.facts[fid]?.content || content, certainty: ns.facts[fid]?.certainty ?? certainty } }); return;
    }
    if (seg[3] === "facts" && seg.length === 5 && method === "PATCH") {
      const body = await readJson(req); const fid = seg[4]!; const scene = repo.listScenes(scriptId)[0]; if (!scene) throw new HttpError(400, "请先创建章与场次");
      const cur = repo.stateAt(branch.id, Infinity).facts[fid]; if (!cur) throw new HttpError(404, "事实不存在");
      const content = body.content !== undefined ? String(body.content) : cur.content; const certainty = body.certainty !== undefined ? Math.max(0, Math.min(1, Number(body.certainty))) : cur.certainty;
      new TurnRunner(repo, llmFor()).applyUserOps(scriptId, scene.id, [{ id: "fact-up-" + fid, op: { op: "addFact", factId: fid, content, certainty } }], branch.id);
      sendJson(res, 200, { fact: { id: fid, content, certainty } }); return;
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
  return { server, port, repo, db };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  startServer().then(({ port }) => { console.log("幕间 server: http://127.0.0.1:" + port); }).catch((e) => { console.error(e); process.exit(1); });
}
