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
