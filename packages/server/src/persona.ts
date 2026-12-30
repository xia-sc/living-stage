// M3 建议 4：用户档案（跨剧本的「你」）——本地持久于 settings 表 key=persona；不设置时不影响任何上下文。
import type { UserPersona } from "../../engine/src/types.ts";
import type { Repo } from "./repo.ts";

export const PERSONA_FIELDS = ["name", "address", "pronouns", "catchphrase", "petPeeves", "playPreferences"] as const;
export type PersonaField = typeof PERSONA_FIELDS[number];
const LIMITS: Record<PersonaField, number> = { name: 60, address: 60, pronouns: 40, catchphrase: 120, petPeeves: 300, playPreferences: 300 };

/** 归一化（去掉非字符串 / 空白，截断超长）；返回全部字段（空串表示未设）。 */
export function normalizePersona(raw: unknown): UserPersona {
  const src = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const out: UserPersona = {};
  for (const k of PERSONA_FIELDS) { const v = typeof src[k] === "string" ? src[k]!.trim().slice(0, LIMITS[k]) : ""; out[k] = v; }
  return out;
}
export function hasPersonaFields(p: UserPersona | null | undefined): boolean {
  return !!p && PERSONA_FIELDS.some(k => typeof p[k] === "string" && p[k]!.trim().length > 0);
}
export function getPersona(repo: Repo): UserPersona { return normalizePersona(repo.getSetting("persona")); }
/** 合并式保存：仅更新 patch 中给出的字符串字段；空串清除该字段；返回归一化后的完整档案。 */
export function savePersona(repo: Repo, patch: unknown): UserPersona {
  const base = getPersona(repo);
  const src = patch && typeof patch === "object" ? patch as Record<string, unknown> : {};
  const next: Record<string, unknown> = { ...base };
  for (const k of PERSONA_FIELDS) if (k in src && typeof src[k] === "string") next[k] = src[k];
  const merged = normalizePersona(next); repo.setSetting("persona", merged); return merged;
}
