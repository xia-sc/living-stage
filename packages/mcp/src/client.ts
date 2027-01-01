// Authoring Draft 的共享客户端：本地校验 / 预览（engine 纯函数）与幕间本地 HTTP API 调用（MCP server 与 CLI 共用）。
import { parseAuthoringDraft, prepareAuthoringDraftUser, buildAuthoringPreview, type AuthoringParseResult } from "../../engine/src/authoring.ts";
import { containsUserPlaceholderDeep } from "../../engine/src/user-placeholder.ts";

export const DEFAULT_BASE_URL = "http://127.0.0.1:4173";
export interface ClientOptions { baseUrl?: string; fetchImpl?: typeof fetch }

export function resolveBaseUrl(opts: ClientOptions = {}): string {
  const raw = (opts.baseUrl || process.env.LIVING_STAGE_URL || DEFAULT_BASE_URL).trim();
  return raw.replace(/\/+$/, "") || DEFAULT_BASE_URL;
}

export interface LocalValidationResult { ok: boolean; errors: string[]; warnings: string[]; summary: AuthoringParseResult["summary"]; preview: string; userPlaceholder?: unknown }
export interface LocalValidateOptions { userName?: string; autoPlayerCharacter?: boolean }

/** 完全离线：校验草案并在通过时生成 Markdown 预览。传 userName 时按 {{USER}} 替换后的结果校验 / 预览。 */
export function validateDraftLocal(draft: unknown, opts: LocalValidateOptions = {}): LocalValidationResult {
  const prep = prepareAuthoringDraftUser(draft, {
    userName: opts.userName || "",
    autoPlayerCharacter: opts.autoPlayerCharacter === true,
    requireName: false,
  });
  if (!prep.ok) {
    return { ok: false, errors: prep.errors, warnings: prep.warnings, summary: parseAuthoringDraft(draft).summary, preview: "", userPlaceholder: prep.info };
  }
  const parsed = parseAuthoringDraft(prep.draft);
  return {
    ok: parsed.ok, errors: parsed.errors, warnings: [...prep.warnings, ...parsed.warnings], summary: parsed.summary,
    preview: parsed.draft ? buildAuthoringPreview(parsed.draft) : "", userPlaceholder: prep.info,
  };
}

function isObj(v: unknown): v is Record<string, unknown> { return !!v && typeof v === "object" && !Array.isArray(v); }

/** 调幕间本地 API；失败抛带说明的 Error（含服务未启动的排查提示）。 */
export async function fetchJson(method: string, path: string, body?: unknown, opts: ClientOptions = {}): Promise<{ status: number; data: unknown }> {
  const base = resolveBaseUrl(opts);
  const f = opts.fetchImpl || fetch;
  const headers: Record<string, string> = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  let res: Response;
  try {
    res = await f(base + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error("无法连接幕间服务 " + base + "（请先启动幕间：在幕间目录运行 `npm start`，默认 http://127.0.0.1:4173；可用环境变量 LIVING_STAGE_URL 或 --url 覆盖）。原始错误：" + msg);
  }
  const text = await res.text();
  let data: unknown = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* 非 JSON 响应 */ }
  if (!res.ok) {
    const err = isObj(data) && typeof data.error === "string" ? data.error : ("HTTP " + res.status + (text ? "：" + text.slice(0, 200) : ""));
    throw new Error(err);
  }
  return { status: res.status, data };
}

export async function importDraftHttp(draft: unknown, opts: ClientOptions = {}): Promise<{ status: number; data: unknown }> {
  const local = validateDraftLocal(draft);
  if (!local.ok && !containsUserPlaceholderDeep(draft)) throw new Error("Authoring Draft 校验未通过，未调用导入接口：" + local.errors.slice(0, 8).join("；"));
  return fetchJson("POST", "/api/authoring/import", { draft }, opts);
}

/** 用新草案整体更新已有 Authoring 导入剧本（调用前必须已获得用户确认）。 */
export async function updateDraftHttp(scriptId: string, draft: unknown, opts: ClientOptions = {}): Promise<{ status: number; data: unknown }> {
  const local = validateDraftLocal(draft);
  if (!local.ok && !containsUserPlaceholderDeep(draft)) throw new Error("Authoring Draft 校验未通过，未调用更新接口：" + local.errors.slice(0, 8).join("；"));
  return fetchJson("POST", "/api/authoring/update", { scriptId, draft, confirmed: true }, opts);
}

/** 删除一个 Authoring 导入剧本（调用前必须已获得用户确认）。 */
export async function deleteImportedScriptHttp(scriptId: string, opts: ClientOptions = {}): Promise<{ status: number; data: unknown }> {
  return fetchJson("POST", "/api/authoring/delete", { scriptId, confirmed: true }, opts);
}

export async function listScriptsHttp(opts: ClientOptions = {}): Promise<unknown> {
  const r = await fetchJson("GET", "/api/scripts", undefined, opts);
  return r.data;
}

export async function getScriptHttp(scriptId: string, opts: ClientOptions & { branchId?: string } = {}): Promise<unknown> {
  const headersPath = "/api/scripts/" + encodeURIComponent(scriptId);
  const branch = opts.branchId ? "?branch=" + encodeURIComponent(opts.branchId) : "";
  const r = await fetchJson("GET", headersPath + branch, undefined, opts);
  const snap = r.data;
  if (!isObj(snap)) return snap;
  // 返回对写作复核有用的结构；省略庞大的回合 / 事件正文，只留计数与「能否整体更新」判断。
  const turns = Array.isArray(snap.turns) ? snap.turns : [];
  const events = Array.isArray(snap.events) ? snap.events : [];
  const branches = Array.isArray(snap.branches) ? snap.branches : [];
  const authoredOpeningTurns = turns.filter((t) => {
    if (!isObj(t) || !isObj(t.manifest)) return false;
    return t.manifest.opening === true && t.manifest.authoredOpening === true;
  }).length;
  const realTurnsCount = turns.length - authoredOpeningTurns;
  const script = isObj(snap.script) ? snap.script : null;
  const isAuthoringScript = !!(script && isObj(script.authoring));
  const updateBlockedReason = !isAuthoringScript ? "not-authoring-import" : realTurnsCount > 0 ? "real-turns" : events.length > 0 ? "events" : branches.length > 1 ? "extra-branches" : null;
  const out: Record<string, unknown> = {
    ...snap,
    turnsCount: turns.length, authoredOpeningTurns, realTurnsCount, eventsCount: events.length, branchesCount: branches.length,
    canUpdateImportedScript: updateBlockedReason === null, updateBlockedReason,
  };
  delete out.turns; delete out.events;
  return out;
}

export async function healthHttp(opts: ClientOptions = {}): Promise<unknown> {
  const r = await fetchJson("GET", "/api/health", undefined, opts);
  return r.data;
}

export async function getPersonaHttp(opts: ClientOptions = {}): Promise<unknown> {
  const r = await fetchJson("GET", "/api/settings/persona", undefined, opts);
  return r.data;
}
