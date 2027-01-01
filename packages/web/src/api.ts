// API 客户端：同源 /api（Vite dev 走 proxy，生产由 server 托管）。
// 分支与取消：不使用模块级 activeBranchId；每个请求的 branchId / AbortSignal 显式由 ApiOptions 给出，
// 或由 createApiClient(getOptions) 在调用瞬间读取当前舞台上下文并写入 X-Branch-Id 头。
import { createContext, useContext } from "react";
import { t as __t } from "./i18n.ts";
import type { AuthorInstallClient, AuthoringInstallResult, AuthoringInstallStatus, ChapterDraftPayload, ChapterSnapshot, ConnectionTestResult, DirectorDraft, InnerMonologue, ModelSettingsPublic, RunTurnResult, SceneDraftPayload, SceneSnapshot, ScriptListItem, ScriptSnapshot, StateDiff, SuggestionOption, SummaryMeta, TurnInputPart, UiPreferences, UserPersona, WrapHintResult, WorkshopDrawResult, WorkshopDraft, WorkshopPublishResult, WorkshopSection, WorkshopSeed, WorkshopValidationResult } from "./types.ts";

export class ApiError extends Error { status: number; constructor(message: string, status: number) { super(message); this.status = status; } }

/** 单次请求的分支与取消上下文：分支显式放进 X-Branch-Id；signal 用于切剧本 / 分支 / 组件卸载时中止在途请求。 */
export interface ApiOptions { branchId?: string; signal?: AbortSignal }

export function isAbortError(e: unknown): boolean {
  if (!e || typeof e !== "object") return false;
  const o = e as { name?: string; code?: number };
  return o.name === "AbortError" || o.code === 20;
}

function buildHeaders(hasBody: boolean, opts?: ApiOptions, method = "GET"): Record<string, string> {
  const headers: Record<string, string> = {};
  if (hasBody || method === "POST" || method === "PUT" || method === "PATCH") headers["Content-Type"] = "application/json";
  if (opts && opts.branchId) headers["X-Branch-Id"] = opts.branchId;
  return headers;
}

async function request<T>(method: string, path: string, body?: unknown, opts?: ApiOptions): Promise<T> {
  const res = await fetch(path, { method, headers: buildHeaders(body !== undefined, opts, method), body: body !== undefined ? JSON.stringify(body) : undefined, signal: opts?.signal });
  const text = await res.text(); let data: any = null; try { data = text ? JSON.parse(text) : null; } catch { /* 非 JSON */ }
  if (!res.ok) throw new ApiError((data && data.error) || ("HTTP " + res.status), res.status);
  return data as T;
}

/** POST 回合（SSE 状态流）。若服务器回普通 JSON 则回退解析 JSON。 */
export async function postTurnStream(id: string, body: { sceneId: string; speaker?: string; input?: string; parts?: TurnInputPart[]; view?: "player" | "director"; opening?: boolean }, onStatus: (message: string) => void, onStagePreview?: (preview: string) => void, opts?: ApiOptions): Promise<RunTurnResult> {
  const headers: Record<string, string> = { "Content-Type": "application/json", Accept: "text/event-stream" };
  if (opts && opts.branchId) headers["X-Branch-Id"] = opts.branchId;
  const res = await fetch("/api/scripts/" + encodeURIComponent(id) + "/turns", { method: "POST", headers, body: JSON.stringify(body), signal: opts?.signal });
  if (!res.ok) { let msg = "HTTP " + res.status; try { const j = await res.json(); msg = j.error || msg; } catch { /* ignore */ } throw new ApiError(msg, res.status); }
  const ct = res.headers.get("content-type") || "";
  if (!ct.includes("text/event-stream") || !res.body) return (await res.json()) as RunTurnResult;
  const reader = res.body.getReader(); const decoder = new TextDecoder(); let buffer = ""; let result: RunTurnResult | null = null;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      let idx;
      while ((idx = buffer.indexOf("\n\n")) >= 0) {
        const frame = buffer.slice(0, idx); buffer = buffer.slice(idx + 2);
        let event = "message"; let dataLine = "";
        for (const line of frame.split("\n")) { if (line.startsWith("event: ")) event = line.slice(7).trim(); else if (line.startsWith("data: ")) dataLine += line.slice(6); }
        if (!dataLine) continue;
        let payload: any; try { payload = JSON.parse(dataLine); } catch { continue; }
        if (event === "status") onStatus(payload.message || __t("处理中…"));
        else if (event === "stage-preview") onStagePreview?.(payload.preview || "");
        else if (event === "result") result = payload as RunTurnResult;
      }
    }
  } finally {
    try { reader.releaseLock(); } catch { /* ignore */ }
  }
  if (!result) throw new ApiError(__t("服务器未返回结果"), 500);
  return result;
}

/** M3 生态：连续自动演出（SSE：start / phase / stage-preview / turn / stop）。每收到一个事件调用 onEvent；流结束 resolve。失败抛 ApiError。 */
export async function postAutoRun(id: string, body: { sceneId: string; maxTurns: number; stopOnGoal: boolean; view?: "player" | "director" }, onEvent: (event: string, data: any) => void, opts?: ApiOptions): Promise<void> {
  const headers: Record<string, string> = { "Content-Type": "application/json", Accept: "text/event-stream" };
  if (opts && opts.branchId) headers["X-Branch-Id"] = opts.branchId;
  const res = await fetch("/api/scripts/" + encodeURIComponent(id) + "/auto-run", { method: "POST", headers, body: JSON.stringify(body), signal: opts?.signal });
  if (!res.ok) { let msg = "HTTP " + res.status; try { const j = await res.json(); msg = j.error || msg; } catch { /* ignore */ } throw new ApiError(msg, res.status); }
  if (!res.body) throw new ApiError(__t("自动演出没有返回事件流"), 500);
  const reader = res.body.getReader(); const decoder = new TextDecoder(); let buffer = "";
  try {
    for (;;) {
      const chunk = await reader.read(); if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      let idx;
      while ((idx = buffer.indexOf("\n\n")) >= 0) {
        const frame = buffer.slice(0, idx); buffer = buffer.slice(idx + 2);
        let event = "message"; let dataLine = "";
        for (const line of frame.split("\n")) { if (line.startsWith("event: ")) event = line.slice(7).trim(); else if (line.startsWith("data: ")) dataLine += line.slice(6); }
        if (!dataLine) continue;
        let payload: any; try { payload = JSON.parse(dataLine); } catch { continue; }
        onEvent(event, payload);
      }
    }
  } finally {
    try { reader.releaseLock(); } catch { /* ignore */ }
  }
}

/** M4 剧本工坊：抽卡（SSE 阶段进度：phase / draft / error）；取消走 AbortSignal；model 可选覆盖摘要档位模型。 */
export async function workshopDrawStream(seed: WorkshopSeed, onPhase: (phase: string) => void, opts?: { signal?: AbortSignal; model?: string }): Promise<WorkshopDrawResult> {
  const res = await fetch("/api/workshop/draw", { method: "POST", headers: { "Content-Type": "application/json", Accept: "text/event-stream" }, body: JSON.stringify({ seed, ...(opts?.model ? { model: opts.model } : {}) }), signal: opts?.signal });
  if (!res.ok) { let msg = "HTTP " + res.status; try { const j = await res.json(); msg = j.error || msg; } catch { /* ignore */ } throw new ApiError(msg, res.status); }
  const ct = res.headers.get("content-type") || "";
  if (!ct.includes("text/event-stream") || !res.body) return (await res.json()) as WorkshopDrawResult;
  const reader = res.body.getReader(); const decoder = new TextDecoder(); let buffer = ""; let result: WorkshopDrawResult | null = null; let streamError = "";
  try {
    for (;;) {
      const chunk = await reader.read(); if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      let idx;
      while ((idx = buffer.indexOf("\n\n")) >= 0) {
        const frame = buffer.slice(0, idx); buffer = buffer.slice(idx + 2);
        let event = "message"; let dataLine = "";
        for (const line of frame.split("\n")) { if (line.startsWith("event: ")) event = line.slice(7).trim(); else if (line.startsWith("data: ")) dataLine += line.slice(6); }
        if (!dataLine) continue;
        let payload: any; try { payload = JSON.parse(dataLine); } catch { continue; }
        if (event === "phase") onPhase(String(payload.phase || ""));
        else if (event === "draft") result = payload as WorkshopDrawResult;
        else if (event === "error") streamError = String(payload.error || __t("生成失败"));
      }
    }
  } finally { try { reader.releaseLock(); } catch { /* ignore */ } }
  if (streamError) throw new ApiError(streamError, 422);
  if (!result) throw new ApiError(__t("服务器未返回草案"), 500);
  return result;
}
/** M4 剧本工坊：单区 / 整卡重抽（locks 为已编辑字段路径，服务端保留；model / direction 可选）。 */
export async function workshopRedraw(draft: WorkshopDraft, section: WorkshopSection, locks: string[], opts?: { signal?: AbortSignal; model?: string; direction?: string }): Promise<WorkshopDrawResult> {
  return request<WorkshopDrawResult>("POST", "/api/workshop/redraw", { draft, section, locks, ...(opts?.model ? { model: opts.model } : {}), ...(opts?.direction ? { direction: opts.direction } : {}) }, opts ? { signal: opts.signal } : undefined);
}
/** M4 剧本工坊：校验（发布前检查；不写库）。 */
export async function workshopValidate(draft: WorkshopDraft, myCharacterRef?: string | null, mode?: "immersive" | "director", opts?: { signal?: AbortSignal }): Promise<WorkshopValidationResult> {
  return request<WorkshopValidationResult>("POST", "/api/workshop/validate", { draft, myCharacterRef: myCharacterRef ?? null, ...(mode ? { mode } : {}) }, opts ? { signal: opts.signal } : undefined);
}
/** M4 剧本工坊：发布草稿为新剧本（同 draftId 幂等返回已有）；model 仅记入来源元数据。 */
export async function workshopPublish(draft: WorkshopDraft, myCharacterRef: string | null, mode: "immersive" | "director", opts?: { signal?: AbortSignal; model?: string }): Promise<WorkshopPublishResult> {
  return request<WorkshopPublishResult>("POST", "/api/workshop/publish", { draft, myCharacterRef, mode, ...(opts?.model ? { model: opts.model } : {}) }, opts ? { signal: opts.signal } : undefined);
}

/** 下载私有剧本包 .lspkg（ZIP：多 JSON + assets；整本剧本）。 */
export async function downloadScriptPackage(id: string, title: string, includePersona = false, opts?: ApiOptions): Promise<void> {
  const headers: Record<string, string> = {}; if (opts && opts.branchId) headers["X-Branch-Id"] = opts.branchId;
  const res = await fetch("/api/scripts/" + encodeURIComponent(id) + "/export" + (includePersona ? "?includePersona=1" : ""), { headers, signal: opts?.signal });
  if (!res.ok) throw new ApiError(__t("导出失败 HTTP ") + res.status, res.status);
  const blob = await res.blob(); const url = URL.createObjectURL(blob);
  const a = document.createElement("a"); a.href = url; a.download = (title || "script") + ".lspkg";
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 下载冒险书（Markdown / 自包含 HTML；按当前分支）。 */
export async function downloadAdventure(id: string, title: string, format: "md" | "html", opts?: ApiOptions): Promise<void> {
  const headers: Record<string, string> = {}; if (opts && opts.branchId) headers["X-Branch-Id"] = opts.branchId;
  const res = await fetch("/api/scripts/" + encodeURIComponent(id) + "/adventure?format=" + format, { headers, signal: opts?.signal });
  if (!res.ok) throw new ApiError(__t("导出冒险书失败 HTTP ") + res.status, res.status);
  const blob = await res.blob(); const url = URL.createObjectURL(blob);
  const a = document.createElement("a"); a.href = url; a.download = (title || "script") + "-adventure." + format;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 导入私有剧本包（.lspkg）：服务端校验 manifest / 文件 sha256 并整本建为新剧本。 */
export async function importScriptPackage(file: File, opts?: ApiOptions): Promise<{ scriptId: string; title: string; personaImported?: boolean; userPlaceholder?: { used: boolean; name: string; replacedFields: number; boundPlayerCharacter: boolean } }> {
  const res = await fetch("/api/scripts/import/package", { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: file, signal: opts?.signal });
  const text = await res.text(); let data: any = null; try { data = text ? JSON.parse(text) : null; } catch { /* 非 JSON */ }
  if (!res.ok) throw new ApiError((data && data.error) || ("HTTP " + res.status), res.status);
  return data as { scriptId: string; title: string; personaImported?: boolean; userPlaceholder?: { used: boolean; name: string; replacedFields: number; boundPlayerCharacter: boolean } };
}

/** 创建绑定当前舞台上下文的 API 客户端：调用瞬间读取 branchId / signal，并可在单次调用用 opts 覆盖。 */
export function createApiClient(getOptions: () => ApiOptions) {
  const o = (override?: ApiOptions): ApiOptions => ({ ...getOptions(), ...(override || {}) });
  const scriptPath = (id: string, rest: string) => "/api/scripts/" + encodeURIComponent(id) + rest;
  return {
    scripts: () => request<{ scripts: ScriptListItem[] }>("GET", "/api/scripts", undefined, o()),
    snapshot: (id: string, opts?: ApiOptions) => request<ScriptSnapshot>("GET", scriptPath(id, ""), undefined, o(opts)),
    revertOp: (id: string, seq: number, index: number, opts?: ApiOptions) => request<{ ok: boolean; event: any }>("POST", scriptPath(id, "/events/" + seq + "/ops/" + index + "/revert"), undefined, o(opts)),
    userOps: (id: string, sceneId: string, ops: unknown[], opts?: ApiOptions) => request<{ event: any; diff: StateDiff[] }>("POST", scriptPath(id, "/ops"), { sceneId, ops }, o(opts)),
    promote: (id: string, charId: string, toTier?: string, opts?: ApiOptions) => request<any>("POST", scriptPath(id, "/characters/" + encodeURIComponent(charId) + "/promote"), toTier ? { toTier } : {}, o(opts)),
    archive: (id: string, charId: string, opts?: ApiOptions) => request<any>("POST", scriptPath(id, "/characters/" + encodeURIComponent(charId) + "/archive"), {}, o(opts)),
    recall: (id: string, charId: string, sceneId: string, opts?: ApiOptions) => request<any>("POST", scriptPath(id, "/characters/" + encodeURIComponent(charId) + "/recall"), { sceneId }, o(opts)),
    suggestions: (id: string, payload: { sceneId: string; turnId?: string }, opts?: ApiOptions) => request<{ options: SuggestionOption[] }>("POST", scriptPath(id, "/suggestions"), payload, o(opts)),
    // M3-A 动态章节导演：收尾建议与草案
    wrapHint: (id: string, sceneId: string, opts?: ApiOptions) => request<WrapHintResult>("POST", scriptPath(id, "/scenes/" + encodeURIComponent(sceneId) + "/wrap-hint"), {}, o(opts)),
    directorDrafts: (id: string, opts?: ApiOptions) => request<{ drafts: DirectorDraft[] }>("GET", scriptPath(id, "/director/drafts"), undefined, o(opts)),
    generateSceneDraft: (id: string, baseSceneId?: string, opts?: ApiOptions) => request<{ draft: DirectorDraft }>("POST", scriptPath(id, "/director/drafts/scene"), baseSceneId ? { baseSceneId } : {}, o(opts)),
    generateChapterDraft: (id: string, opts?: ApiOptions) => request<{ draft: DirectorDraft }>("POST", scriptPath(id, "/director/drafts/chapter"), {}, o(opts)),
    updateDirectorDraft: (id: string, draftId: string, payload: SceneDraftPayload | ChapterDraftPayload, opts?: ApiOptions) => request<{ draft: DirectorDraft }>("PATCH", scriptPath(id, "/director/drafts/" + encodeURIComponent(draftId)), { payload }, o(opts)),
    confirmDirectorDraft: (id: string, draftId: string, opts?: ApiOptions) => request<{ draft: DirectorDraft; scene?: SceneSnapshot; chapter?: ChapterSnapshot }>("POST", scriptPath(id, "/director/drafts/" + encodeURIComponent(draftId) + "/confirm"), {}, o(opts)),
    discardDirectorDraft: (id: string, draftId: string, opts?: ApiOptions) => request<{ ok: boolean }>("POST", scriptPath(id, "/director/drafts/" + encodeURIComponent(draftId) + "/discard"), {}, o(opts)),
    getStrict: () => request<{ enabled: boolean }>("GET", "/api/settings/strict", undefined, o()),
    saveStrict: (enabled: boolean) => request<{ enabled: boolean }>("PUT", "/api/settings/strict", { enabled }, o()),
    getPersona: () => request<UserPersona>("GET", "/api/settings/persona", undefined, o()),
    savePersona: (patch: Partial<UserPersona>) => request<UserPersona>("PUT", "/api/settings/persona", patch, o()),
    getPreferences: () => request<{ preferences: UiPreferences; stored: boolean }>("GET", "/api/settings/preferences", undefined, o()),
    savePreferences: (patch: Partial<UiPreferences>) => request<{ preferences: UiPreferences }>("PUT", "/api/settings/preferences", patch, o()),
    authoringInstallStatus: (params?: { transport?: "http" | "stdio"; scope?: "user" | "project" }) => {
      const q = new URLSearchParams();
      if (params?.transport) q.set("transport", params.transport);
      if (params?.scope) q.set("scope", params.scope);
      const qs = q.toString();
      return request<AuthoringInstallStatus>("GET", "/api/authoring/install/status" + (qs ? "?" + qs : ""), undefined, o());
    },
    installAuthoring: (payload: { clients?: AuthorInstallClient[]; transport?: "http" | "stdio"; scope?: "user" | "project"; skillOnly?: boolean; mcpOnly?: boolean }) => request<AuthoringInstallResult>("POST", "/api/authoring/install", payload, o()),
    monologues: (id: string, opts?: ApiOptions) => request<{ monologues: InnerMonologue[] }>("GET", scriptPath(id, "/monologues"), undefined, o(opts)),
    addMonologue: (id: string, payload: { sceneId: string; text: string }, opts?: ApiOptions) => request<{ monologue: InnerMonologue }>("POST", scriptPath(id, "/monologues"), payload, o(opts)),
    deleteMonologue: (id: string, monoId: string, opts?: ApiOptions) => request<{ ok: boolean }>("DELETE", scriptPath(id, "/monologues/" + encodeURIComponent(monoId)), undefined, o(opts)),
    getSettings: () => request<ModelSettingsPublic>("GET", "/api/settings/model", undefined, o()),
    saveSettings: (patch: Record<string, unknown>) => request<ModelSettingsPublic>("PUT", "/api/settings/model", patch, o()),
    testModel: (body?: { providerId?: string; protocol?: string; baseUrl?: string; apiKey?: string }) => request<ConnectionTestResult>("POST", "/api/settings/model/test", body ?? {}, o()),
    importCcv3: (id: string, card: unknown, sceneId?: string, avatar?: string, opts?: ApiOptions) => request<{ character: any; loreCount: number }>("POST", scriptPath(id, "/import/ccv3"), { card, sceneId, ...(avatar ? { avatar } : {}) }, o(opts)),
    createScript: (title: string, template: "blank" | "demo") => request<{ scriptId: string }>("POST", "/api/scripts", { title, template }, o()),
    deleteScript: (id: string, opts?: ApiOptions) => request<{ ok: boolean; scriptId: string }>("DELETE", scriptPath(id, ""), undefined, o(opts)),
    resetScriptProgress: (id: string, opts?: ApiOptions) => request<{ ok: boolean; scriptId: string; branchId: string }>("POST", scriptPath(id, "/reset"), {}, o(opts)),
    updateScript: (id: string, patch: Record<string, unknown>, opts?: ApiOptions) => request<{ script: any }>("PATCH", scriptPath(id, ""), patch, o(opts)),
    events: (id: string, opts?: ApiOptions) => request<{ events: any[] }>("GET", scriptPath(id, "/events"), undefined, o(opts)),
    endPreview: (id: string, sceneId: string, opts?: ApiOptions) => request<{ scene: any; candidates: any[] }>("GET", scriptPath(id, "/scenes/" + encodeURIComponent(sceneId) + "/end-preview"), undefined, o(opts)),
    summarizeScene: (id: string, sceneId: string, opts?: ApiOptions) => request<{ summary: string; meta: any }>("POST", scriptPath(id, "/scenes/" + encodeURIComponent(sceneId) + "/summary"), {}, o(opts)),
    summarizeChapter: (id: string, chapterId: string, opts?: ApiOptions) => request<{ summary: string; meta: any }>("POST", scriptPath(id, "/chapters/" + encodeURIComponent(chapterId) + "/summary"), {}, o(opts)),
    generateSceneRecap: (id: string, sceneId: string, opts?: ApiOptions) => request<{ text: string; meta: SummaryMeta }>("POST", scriptPath(id, "/scenes/" + encodeURIComponent(sceneId) + "/recap"), {}, o(opts)),
    generateChapterRecap: (id: string, chapterId: string, opts?: ApiOptions) => request<{ text: string; meta: SummaryMeta }>("POST", scriptPath(id, "/chapters/" + encodeURIComponent(chapterId) + "/recap"), {}, o(opts)),
    updateSceneRecap: (id: string, sceneId: string, text: string, opts?: ApiOptions) => request<{ text: string; meta: SummaryMeta }>("PATCH", scriptPath(id, "/scenes/" + encodeURIComponent(sceneId) + "/recap"), { text }, o(opts)),
    updateChapterRecap: (id: string, chapterId: string, text: string, opts?: ApiOptions) => request<{ text: string; meta: SummaryMeta }>("PATCH", scriptPath(id, "/chapters/" + encodeURIComponent(chapterId) + "/recap"), { text }, o(opts)),
    endScene: (id: string, sceneId: string, decisions: { characterId: string; action: "promote" | "archive" }[], opts?: ApiOptions) => request<{ scene: any; resolved: any[]; summaryErrors?: unknown[] }>("POST", scriptPath(id, "/scenes/" + encodeURIComponent(sceneId) + "/end"), { decisions }, o(opts)),
    retryTurn: (id: string, turnId: string, patch: { input?: string; speaker?: string; parts?: TurnInputPart[]; view?: "player" | "director" }, opts?: ApiOptions) => request<RunTurnResult>("POST", scriptPath(id, "/turns/" + encodeURIComponent(turnId) + "/retry"), patch, o(opts)),
    importWorldbook: (id: string, data: unknown, opts?: ApiOptions) => request<{ loreCount: number; loreIds: string[] }>("POST", scriptPath(id, "/import/worldbook"), { data }, o(opts)),
    addCharacter: (id: string, payload: Record<string, unknown>, opts?: ApiOptions) => request<{ character: any; state: any }>("POST", scriptPath(id, "/characters"), payload, o(opts)),
    updateCharacter: (id: string, characterId: string, payload: Record<string, unknown>, opts?: ApiOptions) => request<{ character: any }>("PATCH", scriptPath(id, "/characters/" + encodeURIComponent(characterId)), payload, o(opts)),
    addChapter: (id: string, payload: Record<string, unknown>, opts?: ApiOptions) => request<any>("POST", scriptPath(id, "/chapters"), payload, o(opts)),
    updateChapter: (id: string, chapterId: string, payload: Record<string, unknown>, opts?: ApiOptions) => request<any>("PATCH", scriptPath(id, "/chapters/" + encodeURIComponent(chapterId)), payload, o(opts)),
    deleteChapter: (id: string, chapterId: string, opts?: ApiOptions) => request<any>("DELETE", scriptPath(id, "/chapters/" + encodeURIComponent(chapterId)), undefined, o(opts)),
    addScene: (id: string, payload: Record<string, unknown>, opts?: ApiOptions) => request<any>("POST", scriptPath(id, "/scenes"), payload, o(opts)),
    updateScene: (id: string, sceneId: string, payload: Record<string, unknown>, opts?: ApiOptions) => request<any>("PATCH", scriptPath(id, "/scenes/" + encodeURIComponent(sceneId)), payload, o(opts)),
    deleteScene: (id: string, sceneId: string, opts?: ApiOptions) => request<any>("DELETE", scriptPath(id, "/scenes/" + encodeURIComponent(sceneId)), undefined, o(opts)),
    addLocation: (id: string, payload: Record<string, unknown>, opts?: ApiOptions) => request<any>("POST", scriptPath(id, "/locations"), payload, o(opts)),
    updateLocation: (id: string, locationId: string, payload: Record<string, unknown>, opts?: ApiOptions) => request<any>("PATCH", scriptPath(id, "/locations/" + encodeURIComponent(locationId)), payload, o(opts)),
    addLore: (id: string, payload: Record<string, unknown>, opts?: ApiOptions) => request<any>("POST", scriptPath(id, "/lore"), payload, o(opts)),
    updateLore: (id: string, loreId: string, payload: Record<string, unknown>, opts?: ApiOptions) => request<any>("PATCH", scriptPath(id, "/lore/" + encodeURIComponent(loreId)), payload, o(opts)),
    deleteLore: (id: string, loreId: string, opts?: ApiOptions) => request<any>("DELETE", scriptPath(id, "/lore/" + encodeURIComponent(loreId)), undefined, o(opts)),
    addThread: (id: string, payload: Record<string, unknown>, opts?: ApiOptions) => request<any>("POST", scriptPath(id, "/threads"), payload, o(opts)),
    updateThread: (id: string, threadId: string, payload: Record<string, unknown>, opts?: ApiOptions) => request<any>("PATCH", scriptPath(id, "/threads/" + encodeURIComponent(threadId)), payload, o(opts)),
    addFact: (id: string, payload: Record<string, unknown>, opts?: ApiOptions) => request<any>("POST", scriptPath(id, "/facts"), payload, o(opts)),
    updateFact: (id: string, factId: string, payload: Record<string, unknown>, opts?: ApiOptions) => request<any>("PATCH", scriptPath(id, "/facts/" + encodeURIComponent(factId)), payload, o(opts)),
    createBranch: (id: string, payload: { name?: string; fromSeq?: number }, opts?: ApiOptions) => request<{ branch: any; branches: any[]; mainBranchId: string }>("POST", scriptPath(id, "/branches"), payload, o(opts)),
    rollbackTo: (id: string, seq: number, opts?: ApiOptions) => request<{ ok: boolean; seq: number; event: any; diff: StateDiff[] }>("POST", scriptPath(id, "/rollback"), { seq }, o(opts)),
    stopAutoRun: (id: string, runId: string, opts?: ApiOptions) => request<{ ok: boolean; cancelled: boolean }>("POST", scriptPath(id, "/auto-run/stop"), { runId }, o(opts)),
    replay: (id: string, seq: number, opts?: ApiOptions) => request<{ seq: number; state: any; eventCount: number; branchId: string }>("GET", scriptPath(id, "/replay?seq=" + encodeURIComponent(String(seq))), undefined, o(opts)),
    updateTurn: (id: string, turnId: string, patch: { blocks?: unknown[] }, opts?: ApiOptions) => request<{ turn: any }>("PATCH", scriptPath(id, "/turns/" + encodeURIComponent(turnId)), patch, o(opts)),
    recomputeTurn: (id: string, turnId: string, opts?: ApiOptions) => request<{ ok: boolean; turn: any; event: any; diff: StateDiff[] }>("POST", scriptPath(id, "/turns/" + encodeURIComponent(turnId) + "/recompute"), {}, o(opts)),
    swipeTurn: (id: string, turnId: string, opts?: ApiOptions) => request<{ swipe: any[]; turn: any }>("POST", scriptPath(id, "/turns/" + encodeURIComponent(turnId) + "/swipe"), {}, o(opts)),
    applyTurnSwipe: (id: string, turnId: string, index: number, opts?: ApiOptions) => request<{ turn: any }>("POST", scriptPath(id, "/turns/" + encodeURIComponent(turnId) + "/swipe/apply"), { index }, o(opts)),
    postTurnStream: (id: string, body: { sceneId: string; speaker?: string; input?: string; parts?: TurnInputPart[]; view?: "player" | "director"; opening?: boolean }, onStatus: (message: string) => void, onStagePreview?: (preview: string) => void, opts?: ApiOptions) => postTurnStream(id, body, onStatus, onStagePreview, o(opts)),
    postAutoRun: (id: string, body: { sceneId: string; maxTurns: number; stopOnGoal: boolean; view?: "player" | "director" }, onEvent: (event: string, data: any) => void, opts?: ApiOptions) => postAutoRun(id, body, onEvent, o(opts)),
    downloadScriptPackage: (id: string, title: string, includePersona = false, opts?: ApiOptions) => downloadScriptPackage(id, title, includePersona, o(opts)),
    downloadAdventure: (id: string, title: string, format: "md" | "html", opts?: ApiOptions) => downloadAdventure(id, title, format, o(opts)),
    importScriptPackage: (file: File, opts?: ApiOptions) => importScriptPackage(file, o(opts)),
  };
}

export type Api = ReturnType<typeof createApiClient>;

/** 舞台上下文的 API 客户端（App 提供）；组件通过 useApi() 取当前分支 / 取消信号绑定的客户端。 */
export const ApiReactContext = createContext<Api | null>(null);
export function useApi(): Api {
  const client = useContext(ApiReactContext);
  if (!client) throw new Error("ApiReactContext provider is missing");
  return client;
}
