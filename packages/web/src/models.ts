// 模型建议列表与 AI 工坊生成模型（可选）的本地存储共享：设置弹层与工坊 Step 1 共用同一份配置。
export const MODEL_SUGGESTIONS = ["auto/deepseek-v4.1-flash-1214", "commandcode/deepseek/deepseek-v4.1-flash", "deepseek/deepseek-flash", "opencode-go/deepseek-v4.1-flash", "openkodo/deepseek-v4.1-flash-1214"];
export const WORKSHOP_MODEL_STORAGE_KEY = "lsp-workshop-model";
export const WORKSHOP_MODEL_EVENT = "lsp-workshop-model-change";

/** 合并预置建议与当前设置中的模型，去重保序（extra 优先）。 */
export function suggestedModels(extra: (string | null | undefined)[] = []): string[] {
  const out: string[] = [];
  for (const raw of [...extra, ...MODEL_SUGGESTIONS]) {
    const s = (raw || "").trim();
    if (s && !out.includes(s)) out.push(s);
  }
  return out;
}

export function readStoredWorkshopModel(): string {
  try { return (localStorage.getItem(WORKSHOP_MODEL_STORAGE_KEY) || "").trim(); } catch { return ""; }
}

export function writeStoredWorkshopModel(value: string): void {
  const v = value.trim();
  try { if (v) localStorage.setItem(WORKSHOP_MODEL_STORAGE_KEY, v); else localStorage.removeItem(WORKSHOP_MODEL_STORAGE_KEY); } catch { /* ignore */ }
  try { if (typeof window !== "undefined") window.dispatchEvent(new Event(WORKSHOP_MODEL_EVENT)); } catch { /* ignore */ }
}
