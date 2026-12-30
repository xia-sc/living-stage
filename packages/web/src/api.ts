// API 客户端：同源 /api（Vite dev 走 proxy，生产由 server 托管）。
import type { ConnectionTestResult, ModelSettingsPublic, RunTurnResult, ScriptListItem, ScriptSnapshot, StateDiff } from "./types.ts";

export class ApiError extends Error { status: number; constructor(message: string, status: number) { super(message); this.status = status; } }

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, { method, headers: body !== undefined ? { "Content-Type": "application/json" } : undefined, body: body !== undefined ? JSON.stringify(body) : undefined });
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
  getSettings: () => request<ModelSettingsPublic>("GET", "/api/settings/model"),
  saveSettings: (patch: Record<string, unknown>) => request<ModelSettingsPublic>("PUT", "/api/settings/model", patch),
  testModel: () => request<ConnectionTestResult>("POST", "/api/settings/model/test", {}),
  importCcv3: (id: string, card: unknown, sceneId?: string) => request<{ character: any; loreCount: number }>("POST", "/api/scripts/" + encodeURIComponent(id) + "/import/ccv3", { card, sceneId }),
  createScript: (title: string, template: "blank" | "demo") => request<{ scriptId: string }>("POST", "/api/scripts", { title, template }),
  updateScript: (id: string, patch: Record<string, unknown>) => request<{ script: any }>("PATCH", "/api/scripts/" + encodeURIComponent(id), patch),
  events: (id: string) => request<{ events: any[] }>("GET", "/api/scripts/" + encodeURIComponent(id) + "/events"),
  endPreview: (id: string, sceneId: string) => request<{ scene: any; candidates: any[] }>("GET", "/api/scripts/" + encodeURIComponent(id) + "/scenes/" + encodeURIComponent(sceneId) + "/end-preview"),
  summarizeScene: (id: string, sceneId: string) => request<{ summary: string; meta: any }>("POST", "/api/scripts/" + encodeURIComponent(id) + "/scenes/" + encodeURIComponent(sceneId) + "/summary", {}),
  summarizeChapter: (id: string, chapterId: string) => request<{ summary: string; meta: any }>("POST", "/api/scripts/" + encodeURIComponent(id) + "/chapters/" + encodeURIComponent(chapterId) + "/summary", {}),
  endScene: (id: string, sceneId: string, decisions: { characterId: string; action: "promote" | "archive" }[]) => request<{ scene: any; resolved: any[] }>("POST", "/api/scripts/" + encodeURIComponent(id) + "/scenes/" + encodeURIComponent(sceneId) + "/end", { decisions }),
  retryTurn: (id: string, turnId: string, patch: { input?: string; speaker?: string }) => request<RunTurnResult>("POST", "/api/scripts/" + encodeURIComponent(id) + "/turns/" + encodeURIComponent(turnId) + "/retry", patch),
  importWorldbook: (id: string, data: unknown) => request<{ loreCount: number; loreIds: string[] }>("POST", "/api/scripts/" + encodeURIComponent(id) + "/import/worldbook", { data }),
  addCharacter: (id: string, payload: Record<string, unknown>) => request<{ character: any; state: any }>("POST", "/api/scripts/" + encodeURIComponent(id) + "/characters", payload),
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
};

/** POST 回合（SSE 状态流）。若服务器回普通 JSON 则回退解析 JSON。 */
export async function postTurnStream(id: string, body: { sceneId: string; speaker: string; input: string }, onStatus: (message: string) => void): Promise<RunTurnResult> {
  const res = await fetch("/api/scripts/" + encodeURIComponent(id) + "/turns", { method: "POST", headers: { "Content-Type": "application/json", Accept: "text/event-stream" }, body: JSON.stringify(body) });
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
      if (event === "status") onStatus(payload.message || "处理中…");
      else if (event === "result") result = payload as RunTurnResult;
    }
  }
  if (!result) throw new ApiError("服务器未返回结果", 500);
  return result;
}

/** 下载剧本包 JSON（浏览器内触发下载）。 */
export async function downloadScriptPackage(id: string, title: string): Promise<void> {
  const res = await fetch("/api/scripts/" + encodeURIComponent(id) + "/export");
  if (!res.ok) throw new ApiError("导出失败 HTTP " + res.status, res.status);
  const blob = await res.blob(); const url = URL.createObjectURL(blob);
  const a = document.createElement("a"); a.href = url; a.download = (title || "script") + ".script.json";
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
