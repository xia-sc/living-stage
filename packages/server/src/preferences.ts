// 全局界面 / 工坊偏好（持久到本机 SQLite settings key=ui_preferences，跨浏览器共享）。
// 字段覆盖：主题、界面语言、行动建议、舞台显示（后处理 / 角色着色）、导出携带 persona、AI 工坊生成模型与自定义题材 / 基调、右栏宽度。
import type { Repo } from "./repo.ts";

export const UI_PREFERENCES_KEY = "ui_preferences";
export const CUSTOM_OPTION_MAX = 12;
export const CUSTOM_OPTION_LENGTH = 30;

export interface UiPreferences {
  theme: "night" | "paper";
  lang: "zh" | "en";
  suggestions: boolean;
  postprocess: boolean;
  colors: boolean;
  packagePersona: boolean;
  workshopModel: string;
  workshopCustomGenres: string[];
  workshopCustomTones: string[];
  railWidth: number | null;
}

export const DEFAULT_UI_PREFERENCES: UiPreferences = {
  theme: "night", lang: "zh", suggestions: true, postprocess: true, colors: true, packagePersona: false,
  workshopModel: "", workshopCustomGenres: [], workshopCustomTones: [], railWidth: null,
};

export class PreferencesError extends Error {
  status = 400;
  constructor(message: string) { super(message); this.name = "PreferencesError"; }
}

function defaults(): UiPreferences {
  return { ...DEFAULT_UI_PREFERENCES, workshopCustomGenres: [], workshopCustomTones: [], railWidth: null };
}

const WORKSHOP_MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,199}$/;
function normalizeWorkshopModel(raw: unknown): string {
  if (typeof raw !== "string") throw new PreferencesError("workshopModel 需为字符串");
  const s = raw.trim();
  if (!s) return "";
  if (!WORKSHOP_MODEL_RE.test(s)) throw new PreferencesError("workshopModel 不合法（仅允许字母数字与 . _ : / @ + -，最多 200 字符）");
  return s;
}

function normalizeCustomList(raw: unknown, field: string): string[] {
  if (!Array.isArray(raw)) throw new PreferencesError(field + " 需为字符串数组");
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") throw new PreferencesError(field + " 的条目需为字符串");
    const s = item.trim().slice(0, CUSTOM_OPTION_LENGTH);
    if (s && !out.includes(s)) out.push(s);
    if (out.length >= CUSTOM_OPTION_MAX) break;
  }
  return out;
}

function applyPatch(base: UiPreferences, raw: Record<string, unknown>): UiPreferences {
  const next: UiPreferences = { ...base, workshopCustomGenres: base.workshopCustomGenres.slice(), workshopCustomTones: base.workshopCustomTones.slice() };
  if ("theme" in raw) {
    if (raw.theme !== "night" && raw.theme !== "paper") throw new PreferencesError("theme 只能是 night 或 paper");
    next.theme = raw.theme;
  }
  if ("lang" in raw) {
    if (raw.lang !== "zh" && raw.lang !== "en") throw new PreferencesError("lang 只能是 zh 或 en");
    next.lang = raw.lang;
  }
  for (const k of ["suggestions", "postprocess", "colors", "packagePersona"] as const) {
    if (k in raw) {
      if (typeof raw[k] !== "boolean") throw new PreferencesError(k + " 需为布尔值");
      next[k] = raw[k] as boolean;
    }
  }
  if ("workshopModel" in raw) next.workshopModel = normalizeWorkshopModel(raw.workshopModel);
  if ("workshopCustomGenres" in raw) next.workshopCustomGenres = normalizeCustomList(raw.workshopCustomGenres, "workshopCustomGenres");
  if ("workshopCustomTones" in raw) next.workshopCustomTones = normalizeCustomList(raw.workshopCustomTones, "workshopCustomTones");
  if ("railWidth" in raw) {
    if (raw.railWidth === null) next.railWidth = null;
    else {
      if (typeof raw.railWidth !== "number" || !Number.isFinite(raw.railWidth) || raw.railWidth < 100 || raw.railWidth > 2000) throw new PreferencesError("railWidth 需为 100–2000 的数字或 null");
      next.railWidth = Math.round(raw.railWidth);
    }
  }
  return next;
}

/** 读取偏好；首次没有任何存储时 stored=false（客户端据此把旧 localStorage 值迁移进来）。 */
export function getUiPreferences(repo: Repo): { preferences: UiPreferences; stored: boolean } {
  const raw = repo.getSetting(UI_PREFERENCES_KEY);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { preferences: defaults(), stored: false };
  try {
    return { preferences: applyPatch(defaults(), raw as Record<string, unknown>), stored: true };
  } catch {
    return { preferences: defaults(), stored: true };
  }
}

/** 合并式保存（仅更新给出的已知字段；未知字段忽略）；校验失败抛 PreferencesError（400）。 */
export function saveUiPreferences(repo: Repo, raw: unknown): UiPreferences {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new PreferencesError("偏好设置需为对象");
  const cur = getUiPreferences(repo).preferences;
  const next = applyPatch(cur, raw as Record<string, unknown>);
  repo.setSetting(UI_PREFERENCES_KEY, next);
  return next;
}
