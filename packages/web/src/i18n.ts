// UI i18n 运行时：中文原文为 msgid；英文映射见 i18n-en.ts（由词表生成）。默认 zh；切换写入 localStorage lsp-lang。
import { EN_MESSAGES } from "./i18n-en.ts";

export type Lang = "zh" | "en";
export const LANG_STORAGE_KEY = "lsp-lang";

function readInitialLang(): Lang {
  try { if (typeof window !== "undefined" && typeof localStorage !== "undefined" && localStorage.getItem(LANG_STORAGE_KEY) === "en") return "en"; } catch { /* ignore */ }
  return "zh";
}
let currentLang: Lang = readInitialLang();
export function getLang(): Lang { return currentLang; }
export function applyDocumentLang(): void { try { if (typeof document !== "undefined") document.documentElement.lang = currentLang === "en" ? "en" : "zh-CN"; } catch { /* ignore */ } }
export function setLang(lang: Lang): Lang { currentLang = lang === "en" ? "en" : "zh"; applyDocumentLang(); return currentLang; }
applyDocumentLang();

function interpolate(template: string, vars?: unknown[] | Record<string, unknown>): string {
  if (vars === undefined || vars === null) return template;
  if (Array.isArray(vars)) return template.replace(/\{(\d+)\}/g, (m, idx) => { const v = vars[Number(idx)]; return v === undefined || v === null ? "" : String(v); });
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (m, name) => { if (!Object.prototype.hasOwnProperty.call(vars, name)) return m; const v = (vars as Record<string, unknown>)[name]; return v === undefined || v === null ? "" : String(v); });
}
export function hasEnglish(key: string): boolean { return Object.prototype.hasOwnProperty.call(EN_MESSAGES, key); }
export function englishOf(key: string): string | undefined { return Object.prototype.hasOwnProperty.call(EN_MESSAGES, key) ? EN_MESSAGES[key] : undefined; }

/** 翻译 UI 文案（msgid = 中文原文；当前语言 zh 时返回原文并按 vars 插值）。vars 为数组时替换 {0}/{1}，对象时替换 {name}。 */
export function t(key: string, vars?: unknown[] | Record<string, unknown>): string {
  if (currentLang === "en") { const raw = hasEnglish(key) ? EN_MESSAGES[key]! : key; return interpolate(raw, vars); }
  return interpolate(key, vars);
}
export function translate(key: string, vars?: unknown[] | Record<string, unknown>): string { return t(key, vars); }
