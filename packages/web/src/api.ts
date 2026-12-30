// API 客户端：同源 /api（Vite dev 走 proxy，生产由 server 托管）。
import { t as __t } from "./i18n.ts";
import type { ChapterDraftPayload, ChapterSnapshot, ConnectionTestResult, DirectorDraft, InnerMonologue, ModelSettingsPublic, RunTurnResult, SceneDraftPayload, SceneSnapshot, ScriptListItem, ScriptSnapshot, StateDiff, SuggestionOption, SummaryMeta, UserPersona, WrapHintResult } from "./types.ts";

export class ApiError extends Error { status: number; constructor(message: string, status: number) { super(message); this.status = status; } }

// 当前分支：由 App 设置；所有同源 API 请求（及 SSE / 导出）自动附带 X-Branch-Id，服务端默认回退主线。
let activeBranchId = "";
export function setActiveBranch(id: string): void { activeBranchId = id || ""; }
export function getActiveBranch(): string { return activeBranchId; }

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (activeBranchId) headers["X-Branch-Id"] = activeBranchId;
  const res = await fetch(path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text(); let data: any = null; try { data = text ? JSON.parse(text) : null; } catch { /* 非 JSON */ }
  if (!res.ok) throw new ApiError((data && data.error) || ("HTTP " + res.status), res.status);
  return data as T;
}

export const api = {
  scripts: () => request<{ scripts: ScriptListItem[] }>("GET", "/api/scripts"),
  snapshot: (id: string) => request<ScriptSnapshot>("GET", "/api/scripts/" + encodeURIComponent(id)),
  revertOp: (id: string, seq: number, index: number) => request<{ ok: boolean; event: any }>("POST", "/api/scripts/" + encodeURIComponent(id) + "/events/" + seq + "/ops/" + index + "/revert"),
  userOps: (id: string, sceneId: string, ops: unknown[]) => request<{ event: any; diff: StateDiff[] }>("POST", "/api/scripts/" + encodeURIComponent(id) + "/ops", { sceneId, ops }),
  promote: (id: string, charId: string, toTier?: string) => request<any>("POST", "/api/scripts/" + encodeURIComponent(id) + "/characters/" + encodeURIComponent(charId) + "/promote", toTier ? { toTier } : {}),
  archive: (id: string, charId: string) => request<any>("POST", "/api/scripts/" + encodeURIComponent(id) + "/characters/" + encodeURIComponent(charId) + "/archive", {}),
  recall: (id: string, charId: string, sceneId: string) => request<any>("POST", "/api/scripts/" + encodeURIComponent(id) + "/characters/" + encodeURIComponent(charId) + "/recall", { sceneId }),
  suggestions: (id: string, payload: { sceneId: string; turnId?: string }) => request<{ options: SuggestionOption[] }>("POST", "/api/scripts/" + encodeURIComponent(id) + "/suggestions", payload),
  // M3-A 动态章节导演：收尾建议与草案
  wrapHint: (id: string, sceneId: string) => request<WrapHintResult>("POST", "/api/scripts/" + encodeURIComponent(id) + "/scenes/" + encodeURIComponent(sceneId) + "/wrap-hint", {}),
  directorDrafts: (id: string) => request<{ drafts: DirectorDraft[] }>("GET", "/api/scripts/" + encodeURIComponent(id) + "/director/drafts"),
  generateSceneDraft: (id: string, baseSceneId?: string) => request<{ draft: DirectorDraft }>("POST", "/api/scripts/" + encodeURIComponent(id) + "/director/drafts/scene", baseSceneId ? { baseSceneId } : {}),
  generateChapterDraft: (id: string) => request<{ draft: DirectorDraft }>("POST", "/api/scripts/" + encodeURIComponent(id) + "/director/drafts/chapter", {}),
  updateDirectorDraft: (id: string, draftId: string, payload: SceneDraftPayload | ChapterDraftPayload) => request<{ draft: DirectorDraft }>("PATCH", "/api/scripts/" + encodeURIComponent(id) + "/director/drafts/" + encodeURIComponent(draftId), { payload }),
  confirmDirectorDraft: (id: string, draftId: string) => request<{ draft: DirectorDraft; scene?: SceneSnapshot; chapter?: ChapterSnapshot }>("POST", "/api/scripts/" + encodeURIComponent(id) + "/director/drafts/" + encodeURIComponent(draftId) + "/confirm", {}),
  discardDirectorDraft: (id: string, draftId: string) => request<{ ok: boolean }>("POST", "/api/scripts/" + encodeURIComponent(id) + "/director/drafts/" + encodeURIComponent(draftId) + "/discard", {}),
  getStrict: () => request<{ enabled: boolean }>("GET", "/api/settings/strict"),
  saveStrict: (enabled: boolean) => request<{ enabled: boolean }>("PUT", "/api/settings/strict", { enabled }),
  getPersona: () => request<UserPersona>("GET", "/api/settings/persona"),
  savePersona: (patch: Partial<UserPersona>) => request<UserPersona>("PUT", "/api/settings/persona", patch),
  monologues: (id: string) => request<{ monologues: InnerMonologue[] }>("GET", "/api/scripts/" + encodeURIComponent(id) + "/monologues"),
  addMonologue: (id: string, payload: { sceneId: string; text: string }) => request<{ monologue: InnerMonologue }>("POST", "/api/scripts/" + encodeURIComponent(id) + "/monologues", payload),
  deleteMonologue: (id: string, monoId: string) => request<{ ok: boolean }>("DELETE", "/api/scripts/" + encodeURIComponent(id) + "/monologues/" + encodeURIComponent(monoId)),
  getSettings: () => request<ModelSettingsPublic>("GET", "/api/settings/model"),
  saveSettings: (patch: Record<string, unknown>) => request<ModelSettingsPublic>("PUT", "/api/settings/model", patch),
  testModel: () => request<ConnectionTestResult>("POST", "/api/settings/model/test", {}),
  importCcv3: (id: string, card: unknown, sceneId?: string, avatar?: string) => request<{ character: any; loreCount: number }>("POST", "/api/scripts/" + encodeURIComponent(id) + "/import/ccv3", { card, sceneId, ...(avatar ? { avatar } : {}) }),
  createScript: (title: string, template: "blank" | "demo") => request<{ scriptId: string }>("POST", "/api/scripts", { title, template }),
  updateScript: (id: string, patch: Record<string, unknown>) => request<{ script: any }>("PATCH", "/api/scripts/" + encodeURIComponent(id), patch),
  events: (id: string) => request<{ events: any[] }>("GET", "/api/scripts/" + encodeURIComponent(id) + "/events"),
  endPreview: (id: string, sceneId: string) => request<{ scene: any; candidates: any[] }>("GET", "/api/scripts/" + encodeURIComponent(id) + "/scenes/" + encodeURIComponent(sceneId) + "/end-preview"),
  summarizeScene: (id: string, sceneId: string) => request<{ summary: string; meta: any }>("POST", "/api/scripts/" + encodeURIComponent(id) + "/scenes/" + encodeURIComponent(sceneId) + "/summary", {}),
  summarizeChapter: (id: string, chapterId: string) => request<{ summary: string; meta: any }>("POST", "/api/scripts/" + encodeURIComponent(id) + "/chapters/" + encodeURIComponent(chapterId) + "/summary", {}),
  generateSceneRecap: (id: string, sceneId: string) => request<{ text: string; meta: SummaryMeta }>("POST", "/api/scripts/" + encodeURIComponent(id) + "/scenes/" + encodeURIComponent(sceneId) + "/recap", {}),
  generateChapterRecap: (id: string, chapterId: string) => request<{ text: string; meta: SummaryMeta }>("POST", "/api/scripts/" + encodeURIComponent(id) + "/chapters/" + encodeURIComponent(chapterId) + "/recap", {}),
  updateSceneRecap: (id: string, sceneId: string, text: string) => request<{ text: string; meta: SummaryMeta }>("PATCH", "/api/scripts/" + encodeURIComponent(id) + "/scenes/" + encodeURIComponent(sceneId) + "/recap", { text }),
  updateChapterRecap: (id: string, chapterId: string, text: string) => request<{ text: string; meta: SummaryMeta }>("PATCH", "/api/scripts/" + encodeURIComponent(id) + "/chapters/" + encodeURIComponent(chapterId) + "/recap", { text }),
  endScene: (id: string, sceneId: string, decisions: { characterId: string; action: "promote" | "archive" }[]) => request<{ scene: any; resolved: any[] }>("POST", "/api/scripts/" + encodeURIComponent(id) + "/scenes/" + encodeURIComponent(sceneId) + "/end", { decisions }),
  retryTurn: (id: string, turnId: string, patch: { input?: string; speaker?: string; view?: "player" | "director" }) => request<RunTurnResult>("POST", "/api/scripts/" + encodeURIComponent(id) + "/turns/" + encodeURIComponent(turnId) + "/retry", patch),
  importWorldbook: (id: string, data: unknown) => request<{ loreCount: number; loreIds: string[] }>("POST", "/api/scripts/" + encodeURIComponent(id) + "/import/worldbook", { data }),
  addCharacter: (id: string, payload: Record<string, unknown>) => request<{ character: any; state: any }>("POST", "/api/scripts/" + encodeURIComponent(id) + "/characters", payload),
  updateCharacter: (id: string, characterId: string, payload: Record<string, unknown>) => request<{ character: any }>("PATCH", "/api/scripts/" + encodeURIComponent(id) + "/characters/" + encodeURIComponent(characterId), payload),
  addChapter: (id: string, payload: Record<string, unknown>) => request<any>("POST", "/api/scripts/" + encodeURIComponent(id) + "/chapters", payload),
  updateChapter: (id: string, chapterId: string, payload: Record<string, unknown>) => request<any>("PATCH", "/api/scripts/" + encodeURIComponent(id) + "/chapters/" + encodeURIComponent(chapterId), payload),
  deleteChapter: (id: string, chapterId: string) => request<any>("DELETE", "/api/scripts/" + encodeURIComponent(id) + "/chapters/" + encodeURIComponent(chapterId)),
  addScene: (id: string, payload: Record<string, unknown>) => request<any>("POST", "/api/scripts/" + encodeURIComponent(id) + "/scenes", payload),
  updateScene: (id: string, sceneId: string, payload: Record<string, unknown>) => request<any>("PATCH", "/api/scripts/" + encodeURIComponent(id) + "/scenes/" + encodeURIComponent(sceneId), payload),
  deleteScene: (id: string, sceneId: string) => request<any>("DELETE", "/api/scripts/" + encodeURIComponent(id) + "/scenes/" + encodeURIComponent(sceneId)),
  addLocation: (id: string, payload: Record<string, unknown>) => request<any>("POST", "/api/scripts/" + encodeURIComponent(id) + "/locations", payload),
  updateLocation: (id: string, locationId: string, payload: Record<string, unknown>) => request<any>("PATCH", "/api/scripts/" + encodeURIComponent(id) + "/locations/" + encodeURIComponent(locationId), payload),
  addLore: (id: string, payload: Record<string, unknown>) => request<any>("POST", "/api/scripts/" + encodeURIComponent(id) + "/lore", payload),
  updateLore: (id: string, loreId: string, payload: Record<string, unknown>) => request<any>("PATCH", "/api/scripts/" + encodeURIComponent(id) + "/lore/" + encodeURIComponent(loreId), payload),
  deleteLore: (id: string, loreId: string) => request<any>("DELETE", "/api/scripts/" + encodeURIComponent(id) + "/lore/" + encodeURIComponent(loreId)),
  addThread: (id: string, payload: Record<string, unknown>) => request<any>("POST", "/api/scripts/" + encodeURIComponent(id) + "/threads", payload),
  updateThread: (id: string, threadId: string, payload: Record<string, unknown>) => request<any>("PATCH", "/api/scripts/" + encodeURIComponent(id) + "/threads/" + encodeURIComponent(threadId), payload),
  addFact: (id: string, payload: Record<string, unknown>) => request<any>("POST", "/api/scripts/" + encodeURIComponent(id) + "/facts", payload),
  updateFact: (id: string, factId: string, payload: Record<string, unknown>) => request<any>("PATCH", "/api/scripts/" + encodeURIComponent(id) + "/facts/" + encodeURIComponent(factId), payload),
  createBranch: (id: string, payload: { name?: string; fromSeq?: number }) => request<{ branch: any; branches: any[]; mainBranchId: string }>("POST", "/api/scripts/" + encodeURIComponent(id) + "/branches", payload),
  rollbackTo: (id: string, seq: number) => request<{ ok: boolean; seq: number; event: any; diff: StateDiff[] }>("POST", "/api/scripts/" + encodeURIComponent(id) + "/rollback", { seq }),
  stopAutoRun: (id: string, runId: string) => request<{ ok: boolean; cancelled: boolean }>("POST", "/api/scripts/" + encodeURIComponent(id) + "/auto-run/stop", { runId }),
  replay: (id: string, seq: number) => request<{ seq: number; state: any; eventCount: number; branchId: string }>("GET", "/api/scripts/" + encodeURIComponent(id) + "/replay?seq=" + encodeURIComponent(String(seq))),
  updateTurn: (id: string, turnId: string, patch: { blocks?: unknown[] }) => request<{ turn: any }>("PATCH", "/api/scripts/" + encodeURIComponent(id) + "/turns/" + encodeURIComponent(turnId), patch),
  recomputeTurn: (id: string, turnId: string) => request<{ ok: boolean; turn: any; event: any; diff: StateDiff[] }>("POST", "/api/scripts/" + encodeURIComponent(id) + "/turns/" + encodeURIComponent(turnId) + "/recompute", {}),
  swipeTurn: (id: string, turnId: string) => request<{ swipe: any[]; turn: any }>("POST", "/api/scripts/" + encodeURIComponent(id) + "/turns/" + encodeURIComponent(turnId) + "/swipe", {}),
  applyTurnSwipe: (id: string, turnId: string, index: number) => request<{ turn: any }>("POST", "/api/scripts/" + encodeURIComponent(id) + "/turns/" + encodeURIComponent(turnId) + "/swipe/apply", { index }),
};

/** POST 回合（SSE 状态流）。若服务器回普通 JSON 则回退解析 JSON。 */
export async function postTurnStream(id: string, body: { sceneId: string; speaker: string; input: string; view?: "player" | "director" }, onStatus: (message: string) => void, onStagePreview?: (preview: string) => void): Promise<RunTurnResult> {
  const headers: Record<string, string> = { "Content-Type": "application/json", Accept: "text/event-stream" };
  if (activeBranchId) headers["X-Branch-Id"] = activeBranchId;
  const res = await fetch("/api/scripts/" + encodeURIComponent(id) + "/turns", { method: "POST", headers, body: JSON.stringify(body) });
  if (!res.ok) { let msg = "HTTP " + res.status; try { const j = await res.json(); msg = j.error || msg; } catch { /* ignore */ } throw new ApiError(msg, res.status); }
  const ct = res.headers.get("content-type") || "";
  if (!ct.includes("text/event-stream") || !res.body) return (await res.json()) as RunTurnResult;
  const reader = res.body.getReader(); const decoder = new TextDecoder(); let buffer = ""; let result: RunTurnResult | null = null;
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
  if (!result) throw new ApiError(__t("服务器未返回结果"), 500);
  return result;
}

/** M3 生态：连续自动演出（SSE：start / turn / stop）。每收到一个事件调用 onEvent；流结束 resolve。失败抛 ApiError。 */
export async function postAutoRun(id: string, body: { sceneId: string; maxTurns: number; stopOnGoal: boolean; view?: "player" | "director" }, onEvent: (event: string, data: any) => void): Promise<void> {
  const headers: Record<string, string> = { "Content-Type": "application/json", Accept: "text/event-stream" };
  if (activeBranchId) headers["X-Branch-Id"] = activeBranchId;
  const res = await fetch("/api/scripts/" + encodeURIComponent(id) + "/auto-run", { method: "POST", headers, body: JSON.stringify(body) });
  if (!res.ok) { let msg = "HTTP " + res.status; try { const j = await res.json(); msg = j.error || msg; } catch { /* ignore */ } throw new ApiError(msg, res.status); }
  if (!res.body) throw new ApiError(__t("自动演出没有返回事件流"), 500);
  const reader = res.body.getReader(); const decoder = new TextDecoder(); let buffer = "";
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
}

/** 下载私有剧本包 .lspkg（ZIP：多 JSON + assets；整本剧本）。 */
export async function downloadScriptPackage(id: string, title: string, includePersona = false): Promise<void> {
  const headers: Record<string, string> = {}; if (activeBranchId) headers["X-Branch-Id"] = activeBranchId;
  const res = await fetch("/api/scripts/" + encodeURIComponent(id) + "/export" + (includePersona ? "?includePersona=1" : ""), { headers });
  if (!res.ok) throw new ApiError(__t("导出失败 HTTP ") + res.status, res.status);
  const blob = await res.blob(); const url = URL.createObjectURL(blob);
  const a = document.createElement("a"); a.href = url; a.download = (title || "script") + ".lspkg";
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 下载冒险书（Markdown / 自包含 HTML；按当前分支）。 */
export async function downloadAdventure(id: string, title: string, format: "md" | "html"): Promise<void> {
  const headers: Record<string, string> = {}; if (activeBranchId) headers["X-Branch-Id"] = activeBranchId;
  const res = await fetch("/api/scripts/" + encodeURIComponent(id) + "/adventure?format=" + format, { headers });
  if (!res.ok) throw new ApiError(__t("导出冒险书失败 HTTP ") + res.status, res.status);
  const blob = await res.blob(); const url = URL.createObjectURL(blob);
  const a = document.createElement("a"); a.href = url; a.download = (title || "script") + "-adventure." + format;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 导入私有剧本包（.lspkg）：服务端校验 manifest / 文件 sha256 并整本建为新剧本。 */
export async function importScriptPackage(file: File): Promise<{ scriptId: string; title: string }> {
  const res = await fetch("/api/scripts/import/package", { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: file });
  const text = await res.text(); let data: any = null; try { data = text ? JSON.parse(text) : null; } catch { /* 非 JSON */ }
  if (!res.ok) throw new ApiError((data && data.error) || ("HTTP " + res.status), res.status);
  return data as { scriptId: string; title: string };
}
