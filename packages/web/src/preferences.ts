// 界面 / 工坊偏好的客户端同步：服务端 SQLite settings('ui_preferences') 是唯一持久源，localStorage 仅作本机快速缓存与旧版本迁移来源。
import type { UiPreferences } from "./types.ts";
import { WORKSHOP_MODEL_EVENT, WORKSHOP_MODEL_STORAGE_KEY, writeStoredWorkshopModel } from "./models.ts";
import { RAIL_WIDTH_STORAGE_KEY, parseStoredRailWidth } from "./rail-width.ts";

export const DEFAULT_UI_PREFERENCES: UiPreferences = {
  theme: "night", lang: "zh", suggestions: true, postprocess: true, colors: true, packagePersona: false,
  workshopModel: "", workshopCustomGenres: [], workshopCustomTones: [], railWidth: null,
};

export const PREF_KEYS = {
  theme: "lsp-theme", lang: "lsp-lang", suggestions: "lsp-suggestions", postprocess: "lsp-postprocess", colors: "lsp-colors",
  packagePersona: "lsp-package-persona", genres: "lsp-workshop-custom-genres", tones: "lsp-workshop-custom-tones",
} as const;

export interface PreferencesApi {
  getPreferences: () => Promise<{ preferences: UiPreferences; stored: boolean }>;
  savePreferences: (patch: Partial<UiPreferences>) => Promise<{ preferences: UiPreferences }>;
}

function lsGet(key: string): string | null { try { return localStorage.getItem(key); } catch { return null; } }
function lsSet(key: string, value: string): void { try { localStorage.setItem(key, value); } catch { /* ignore */ } }

function parseCustomList(raw: string | null): string[] | null {
  if (raw === null) return null;
  try {
    const arr = JSON.parse(raw); if (!Array.isArray(arr)) return null;
    const out: string[] = [];
    for (const x of arr) { if (typeof x !== "string") continue; const s = x.trim().slice(0, 30); if (s && !out.includes(s)) out.push(s); if (out.length >= 12) break; }
    return out;
  } catch { return null; }
}

/** 读取旧版 / 本机缓存的 localStorage 值，组成部分偏好（首次无服务端记录时用于迁移；空对象表示本机无任何缓存）。 */
export function readLocalPreferencesPatch(): Partial<UiPreferences> {
  const out: Partial<UiPreferences> = {};
  const theme = lsGet(PREF_KEYS.theme); if (theme === "night" || theme === "paper") out.theme = theme;
  const lang = lsGet(PREF_KEYS.lang); if (lang === "zh" || lang === "en") out.lang = lang;
  for (const field of ["suggestions", "postprocess", "colors"] as const) {
    const raw = lsGet(PREF_KEYS[field]);
    if (raw === "on" || raw === "off") out[field] = raw === "on";
  }
  const carry = lsGet(PREF_KEYS.packagePersona);
  if (carry === "on" || carry === "off") out.packagePersona = carry === "on";
  const wsModel = lsGet(WORKSHOP_MODEL_STORAGE_KEY);
  if (wsModel !== null) out.workshopModel = wsModel.trim();
  const genres = parseCustomList(lsGet(PREF_KEYS.genres)); if (genres) out.workshopCustomGenres = genres;
  const tones = parseCustomList(lsGet(PREF_KEYS.tones)); if (tones) out.workshopCustomTones = tones;
  const railRaw = lsGet(RAIL_WIDTH_STORAGE_KEY);
  if (railRaw !== null && railRaw !== "") out.railWidth = parseStoredRailWidth(railRaw);
  return out;
}

/** 把完整偏好镜像到 localStorage（兼容仍读取 localStorage 的缓存读取点；同时通知工坊模型输入框同步）。 */
export function mirrorPreferencesToLocal(prefs: UiPreferences): void {
  lsSet(PREF_KEYS.theme, prefs.theme);
  lsSet(PREF_KEYS.lang, prefs.lang);
  lsSet(PREF_KEYS.suggestions, prefs.suggestions ? "on" : "off");
  lsSet(PREF_KEYS.postprocess, prefs.postprocess ? "on" : "off");
  lsSet(PREF_KEYS.colors, prefs.colors ? "on" : "off");
  lsSet(PREF_KEYS.packagePersona, prefs.packagePersona ? "on" : "off");
  lsSet(PREF_KEYS.genres, JSON.stringify(prefs.workshopCustomGenres.slice(0, 12)));
  lsSet(PREF_KEYS.tones, JSON.stringify(prefs.workshopCustomTones.slice(0, 12)));
  if (prefs.railWidth != null) lsSet(RAIL_WIDTH_STORAGE_KEY, String(prefs.railWidth));
  writeStoredWorkshopModel(prefs.workshopModel);
}

let cached: UiPreferences | null = null;
let loading: Promise<UiPreferences> | null = null;

export function getCachedPreferences(): UiPreferences | null { return cached; }
/** 仅测试用：清空模块级缓存。 */
export function resetPreferencesStateForTests(): void { cached = null; loading = null; }

/** 首次读取：服务端已有记录则直接应用；没有记录则把本机旧 localStorage 值迁移写入服务端。并发调用共享同一个 Promise。 */
export function loadPreferences(api: PreferencesApi): Promise<UiPreferences> {
  if (cached) return Promise.resolve(cached);
  if (loading) return loading;
  loading = (async () => {
    const r = await api.getPreferences();
    let prefs = r.preferences;
    if (!r.stored) {
      const local = readLocalPreferencesPatch();
      if (Object.keys(local).length) {
        const saved = await api.savePreferences(local);
        prefs = saved.preferences;
      }
    }
    cached = prefs; mirrorPreferencesToLocal(prefs);
    return prefs;
  })().catch((e: unknown) => { loading = null; throw e; });
  return loading;
}

/** 更新偏好：乐观更新缓存与 localStorage，PUT 合并式写入服务端后以服务端返回的完整偏好为准；失败回滚缓存。 */
export async function updatePreferences(api: PreferencesApi, patch: Partial<UiPreferences>): Promise<UiPreferences> {
  const prev = cached;
  if (cached) { cached = { ...cached, ...patch } as UiPreferences; mirrorPreferencesToLocal(cached); }
  try {
    const r = await api.savePreferences(patch);
    cached = r.preferences; mirrorPreferencesToLocal(cached);
    return cached;
  } catch (e) {
    if (prev) { cached = prev; mirrorPreferencesToLocal(prev); }
    throw e;
  }
}
