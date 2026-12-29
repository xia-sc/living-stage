// 幕间 HTTP 服务：JSON API + SSE 状态流 + 静态托管 packages/web/dist。不引入 web 框架。
import { createServer, type Server, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { DeltaOperation, CharacterLifecycle, CharacterScope, CharacterTier } from "../../engine/src/types.ts";
import { Repo } from "./repo.ts";
import type { Db } from "./db.ts";
import { openDatabase } from "./db.ts";
import { TurnRunner } from "./engine.ts";
import { makeLlm, getModelSettings, publicSettings, saveModelSettings, testModelConnection, runtimeScriptedAdapter } from "./settings.ts";
import type { LLMAdapter } from "./llm.ts";
import { seedDemo, demoInput } from "./demo.ts";

class HttpError extends Error { status: number; constructor(status: number, message: string) { super(message); this.status = status; } }
function isObj(v: unknown): v is Record<string, unknown> { return !!v && typeof v === "object" && !Array.isArray(v); }
const TIERS: CharacterTier[] = ["lead", "recurring", "arc", "bit"];
function validTier(v: unknown): CharacterTier | null { return TIERS.includes(v as CharacterTier) ? (v as CharacterTier) : null; }
function nextTier(t: CharacterTier): CharacterTier | null { const order: CharacterTier[] = ["bit", "arc", "recurring", "lead"]; const i = order.indexOf(t); return i >= 0 && i < order.length - 1 ? order[i + 1]! : null; }

function sendJson(res: ServerResponse, status: number, data: unknown): void {
  const body = JSON.stringify(data);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(body);
}
async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []; let size = 0;
  for await (const ch of req) { const b = Buffer.isBuffer(ch) ? ch : Buffer.from(ch); size += b.length; if (size > 2 * 1024 * 1024) throw new HttpError(413, "请求体过大"); chunks.push(b); }
  if (!chunks.length) return {};
  try { const v = JSON.parse(Buffer.concat(chunks).toString("utf8")); return isObj(v) ? v : {}; } catch { throw new HttpError(400, "请求体不是合法 JSON"); }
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

function buildSnapshot(repo: Repo, scriptId: string) {
  const script = repo.getScript(scriptId); if (!script) throw new HttpError(404, "剧本不存在：" + scriptId);
  const branch = repo.getMainBranch(scriptId);
  const state = repo.stateAt(branch.id, Infinity);
  const characters = repo.listCharacters(scriptId).map(c => ({ ...c, state: state.characters[c.id] ?? null }));
  const chapters = repo.listChapters(scriptId);
  const scenes = repo.listScenes(scriptId).map(s => ({ ...s, ensemble: s.ensemble || [] }));
  const threads = repo.listThreads(scriptId).map(t => ({ ...t, status: (state.threads[t.id]?.status as typeof t.status) ?? t.status, note: state.threads[t.id]?.note ?? t.note }));
  const facts = Object.entries(state.facts).map(([id, f]) => ({ id, scriptId, content: f.content, certainty: f.certainty, knownBy: Object.values(state.characters).filter(c => c.knows.includes(id)).map(c => c.id) }));
  const lore = repo.listLore(scriptId);
  const locations = repo.listLocations(scriptId);
  const turns = repo.listTurns(branch.id);
  const events = repo.listEvents(branch.id).map(e => ({ seq: e.seq, turnId: e.turnId, source: e.source, createdAt: e.createdAt }));
  return { script, branchId: branch.id, chapters, scenes, characters, threads, facts, lore, locations, turns, events };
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
    if (seg[1] === "health") { sendJson(res, 200, { ok: true, name: "living-stage", schemaVersion: 3 }); return; }
    if (seg[1] === "settings" && seg[2] === "model") {
      if (method === "GET") { sendJson(res, 200, publicSettings(getModelSettings(repo))); return; }
      if (method === "PUT") { const body = await readJson(req); const saved = saveModelSettings(repo, body); sendJson(res, 200, publicSettings(saved)); return; }
      if (method === "POST" && seg[3] === "test") { sendJson(res, 200, await testModelConnection(repo)); return; }
      throw new HttpError(405, "方法不允许");
    }
    if (seg[1] === "scripts" && seg.length === 2 && method === "GET") {
      const scripts = repo.listScripts().map(s => {
        const scenes = repo.listScenes(s.id); const chapters = repo.listChapters(s.id);
        return { ...s, chapterCount: chapters.length, sceneCount: scenes.length };
      });
      sendJson(res, 200, { scripts }); return;
    }
    if (seg[1] === "scripts" && seg.length === 2 && method === "POST") {
      const body = await readJson(req);
      const { scriptId } = repo.createScript(demoInput());
      if (isObj(body) && body.template === "blank") { /* 仍以 demo 数据起步（M1 仅演示创建） */ }
      sendJson(res, 201, { scriptId }); return;
    }
    if (seg[1] !== "scripts" || !seg[2]) throw new HttpError(404, "未知接口");
    const scriptId = seg[2];
    const script = repo.getScript(scriptId); if (!script) throw new HttpError(404, "剧本不存在：" + scriptId);
    const branch = repo.getMainBranch(scriptId);
    const chars = repo.listCharacters(scriptId);
    const charNames: Record<string, string> = {}; for (const c of chars) charNames[c.id] = c.name;

    if (seg.length === 3 && method === "GET") { sendJson(res, 200, buildSnapshot(repo, scriptId)); return; }

    // ---- 回合 ----
    if (seg[3] === "turns" && method === "POST") {
      const body = await readJson(req);
      const sceneId = String(body.sceneId || ""); const input = String(body.input || ""); const speaker = String(body.speaker || "director");
      if (!sceneId || !input.trim()) throw new HttpError(400, "需要 sceneId 与 input");
      const runner = new TurnRunner(repo, llmFor());
      if ((req.headers.accept || "").includes("text/event-stream") || seg[4] === "stream") {
        res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store", Connection: "keep-alive" });
        res.write("event: status\ndata: " + JSON.stringify({ phase: "stage+scribe", message: "主演出与场记校验中" }) + "\n\n");
        const result = await runner.runTurn({ scriptId, sceneId, speaker, input });
        res.write("event: result\ndata: " + JSON.stringify(result) + "\n\n");
        res.end(); return;
      }
      const result = await runner.runTurn({ scriptId, sceneId, speaker, input });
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
      const charId = repo.addCharacter(scriptId, { name, profile: { role: String(body.role || ""), ...(isObj(body.profile) ? body.profile : {}) }, tier, scope: body.scope as CharacterScope | undefined, scopeRef: body.scopeRef as string | null | undefined, lifecycle: (body.lifecycle as CharacterLifecycle | undefined) || (tier === "arc" || tier === "bit" ? "active" : "active"), aliases: Array.isArray(body.aliases) ? body.aliases.map(String) : [], purpose: String(body.purpose || ""), relatedThreads: Array.isArray(body.relatedThreads) ? body.relatedThreads.map(String) : [] });
      const runner = new TurnRunner(repo, llmFor());
      if (scene && scene.locationId) runner.applyUserOps(scriptId, scene.id, [{ id: "intro-" + charId, op: { op: "introduceCharacter", characterId: charId, locationId: scene.locationId, purpose: String(body.purpose || "") || undefined } }]);
      if (scene && body.addToScene !== false) repo.updateSceneCast(scriptId, scene.id, scene.cast.includes(charId) ? scene.cast : [...scene.cast, charId]);
      const c = repo.getCharacter(scriptId, charId)!; sendJson(res, 201, { character: c, state: repo.stateAt(branch.id, Infinity).characters[charId] ?? null }); return;
    }
    if (seg[3] === "characters" && seg.length === 5 && method === "PATCH") {
      const body = await readJson(req); const id = seg[4]!;
      if (body.tier !== undefined && !validTier(body.tier)) throw new HttpError(400, "非法 tier");
      if (body.lifecycle !== undefined && !["planned", "active", "archived"].includes(String(body.lifecycle))) throw new HttpError(400, "非法 lifecycle");
      const patch: Record<string, unknown> = {};
      for (const k of ["name", "profile", "tier", "scope", "scopeRef", "lifecycle", "aliases", "purpose", "relatedThreads"]) if (body[k] !== undefined) patch[k] = body[k];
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
        if (ops.length) runner.applyUserOps(scriptId, scene.id, ops);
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
      try { const r = runner.applyUserOps(scriptId, sceneId, body.ops as DeltaOperation[]); sendJson(res, 200, { event: r.event, diff: r.diff }); }
      catch (e) { throw new HttpError(400, String((e as Error).message || e)); }
      return;
    }

    // ---- CCv3 导入（按公开规范独立解析） ----
    if (seg[3] === "import" && seg[4] === "ccv3" && method === "POST") {
      const body = await readJson(req); const card = body.card; if (!isObj(card)) throw new HttpError(400, "需要 card 对象");
      const data = isObj(card.data) ? card.data : card;
      const name = String(data.name || "").trim(); if (!name) throw new HttpError(400, "角色卡缺少 name");
      const profile: Record<string, unknown> = { role: "导入角色", description: String(data.description || ""), personality: String(data.personality || ""), scenario: String(data.scenario || ""), first_mes: String(data.first_mes || "") };
      if (Array.isArray(data.tags)) profile.tags = data.tags.map(String).slice(0, 20);
      const book = isObj(data.character_book) ? data.character_book : null; const entries = book && Array.isArray(book.entries) ? book.entries : [];
      const loreIn: { title: string; content: string; keys: string[]; constant: boolean }[] = [];
      for (const raw of entries.slice(0, 200)) { if (!isObj(raw) || raw.enabled === false) continue; const content = String(raw.content || "").trim(); if (!content) continue; const keys = Array.isArray(raw.keys) ? raw.keys.map(String) : Array.isArray(raw.key) ? (raw.key as unknown[]).map(String) : []; const title = String(raw.name || raw.comment || keys[0] || "设定条目"); loreIn.push({ title, content: content.slice(0, 4000), keys, constant: !!raw.constant }); }
      const lore = repo.addLoreEntries(scriptId, loreIn);
      const scenes = repo.listScenes(scriptId); const scene = scenes.find(s => s.id === String(body.sceneId || scenes[0]?.id || ""));
      const charId = repo.addCharacter(scriptId, { name, profile, tier: validTier(body.tier) || "lead", scope: "script", lifecycle: "active", purpose: String(data.scenario || "").slice(0, 200) });
      if (scene && scene.locationId) new TurnRunner(repo, llmFor()).applyUserOps(scriptId, scene.id, [{ id: "import-" + charId, op: { op: "introduceCharacter", characterId: charId, locationId: scene.locationId } }]);
      sendJson(res, 201, { character: repo.getCharacter(scriptId, charId), loreCount: lore.length, loreIds: lore.map(l => l.id) }); return;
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
