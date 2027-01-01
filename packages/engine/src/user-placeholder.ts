// {{USER}} 占位符的共享解析规则（engine 纯函数）：工坊 / Authoring Draft / .lspkg 共用。
// 仅替换给人看的文本，不替换字段名、ref / draftId 或资源字段；名字上限统一 20 字符。
import type { UserPersona } from "./types.ts";
export const USER_PLACEHOLDER_RE = /\{\{\s*USER\s*\}\}/gi;
export const USER_NAME_MAX = 20;

export function hasUserPlaceholder(text: unknown): boolean {
  return typeof text === "string" && /\{\{\s*USER\s*\}\}/i.test(text);
}

/** 名字恰好是 {{USER}}（忽略首尾空白、大小写）。 */
export function isUserPlaceholderName(name: unknown): boolean {
  return typeof name === "string" && /^\{\{\s*user\s*\}\}$/i.test(name.trim());
}

export function replaceUserPlaceholder(text: string, userName: string): { text: string; count: number } {
  let count = 0;
  const out = text.replace(USER_PLACEHOLDER_RE, () => { count++; return userName; });
  return { text: count ? out : text, count };
}

export interface DeepReplaceResult<T> { value: T; count: number }

function defineSafe(obj: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(obj, key, { value, enumerable: true, writable: true, configurable: true });
}

function transformValue(value: unknown, fn: (s: string) => { text: string; count: number }, skipKeys: ReadonlySet<string> | undefined, state: { count: number }): unknown {
  if (typeof value === "string") {
    const r = fn(value);
    state.count += r.count;
    return r.text;
  }
  if (Array.isArray(value)) return value.map(v => transformValue(v, fn, skipKeys, state));
  if (value && typeof value === "object") {
    const src = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(src)) {
      if (skipKeys && skipKeys.has(key)) defineSafe(out, key, transformCloneOnly(src[key]));
      else defineSafe(out, key, transformValue(src[key], fn, skipKeys, state));
    }
    return out;
  }
  return value;
}

/** 深拷贝 JSON 值（安全处理 __proto__ 等键，不改字段名）。 */
export function cloneJsonValue<T>(value: T): T {
  return transformCloneOnly(value) as T;
}

/** 跳过替换的子树仍做安全拷贝，保证不把原始引用带进结果。 */
function transformCloneOnly(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(v => transformCloneOnly(v));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    const src = value as Record<string, unknown>;
    for (const key of Object.keys(src)) defineSafe(out, key, transformCloneOnly(src[key]));
    return out;
  }
  return value;
}

/** 深度替换对象 / 数组里的所有字符串值（不改字段名）；skipKeys 指定的键及其子树保持原样。 */
export function replaceUserPlaceholderDeep<T>(value: T, userName: string, opts?: { skipKeys?: ReadonlySet<string> }): DeepReplaceResult<T> {
  const state = { count: 0 };
  const out = transformValue(value, (s) => replaceUserPlaceholder(s, userName), opts?.skipKeys, state);
  return { value: out as T, count: state.count };
}

/** 深度检测字符串值（不改字段名；skipKeys 指定的子树忽略）。 */
export function containsUserPlaceholderDeep(value: unknown, opts?: { skipKeys?: ReadonlySet<string> }): boolean {
  const skipKeys = opts?.skipKeys;
  if (typeof value === "string") return hasUserPlaceholder(value);
  if (Array.isArray(value)) return value.some(v => containsUserPlaceholderDeep(v, opts));
  if (value && typeof value === "object") {
    const src = value as Record<string, unknown>;
    for (const key of Object.keys(src)) {
      if (skipKeys && skipKeys.has(key)) continue;
      if (containsUserPlaceholderDeep(src[key], opts)) return true;
    }
  }
  return false;
}

/** 对 {{USER}} 人物只填充空的 profile 字段（不覆盖作者已写内容；persona 缺字段时留空由 Agent 向用户询问）。 */
export function fillPersonaProfileDefaults(profile: Record<string, unknown>, persona?: UserPersona | null): void {
  if (!persona) return;
  const v = (x: unknown) => typeof x === "string" ? x.trim() : "";
  const set = (key: string, val: string) => {
    if (!val) return;
    const cur = profile[key];
    if (typeof cur !== "string" || !cur.trim()) profile[key] = val;
  };
  set("personality", [v(persona.personality), v(persona.pronouns)].filter(Boolean).join("；"));
  set("speechStyle", [v(persona.address), v(persona.catchphrase)].filter(Boolean).join("；"));
  set("description", v(persona.background));
}

/** 对象字段名（任意层级）是否包含 {{USER}}；字段名不做替换，由校验直接拒绝。 */
export function containsUserPlaceholderInKeys(value: unknown, depth = 0): boolean {
  if (depth > 64 || !value || typeof value !== "object") return false;
  if (Array.isArray(value)) return value.some(v => containsUserPlaceholderInKeys(v, depth + 1));
  const rec = value as Record<string, unknown>;
  for (const key of Object.keys(rec)) {
    if (hasUserPlaceholder(key)) return true;
    if (containsUserPlaceholderInKeys(rec[key], depth + 1)) return true;
  }
  return false;
}
