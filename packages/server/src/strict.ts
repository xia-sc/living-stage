// M3 生态：严格知识模式（全局开关，settings key strict_knowledge）。按角色分别调用主演出：只向该角色注入 ta 自己 knows 的事实、自身状态、公开场景与最近公开正文；不含世界事实全表、他人状态 / 档案、线索备注、设定库、摘要。
import type { CharacterMeta, CharacterState, SceneMeta, ScriptMeta } from "../../engine/src/types.ts";
import type { Repo } from "./repo.ts";

export const STRICT_KNOWLEDGE_KEY = "strict_knowledge";
export function getStrictMode(repo: Repo): boolean { try { return repo.getSetting(STRICT_KNOWLEDGE_KEY) === true; } catch { return false; } }
export function setStrictMode(repo: Repo, enabled: boolean): boolean { const v = enabled === true; repo.setSetting(STRICT_KNOWLEDGE_KEY, v); return v; }

export interface StrictCharacterInput { script: ScriptMeta; scene: SceneMeta; character: CharacterMeta; state: CharacterState | undefined; knownFacts: string[]; recentText: string; castNames: string[]; locationName?: string }

/** 严格知识模式单角色上下文（给该角色的单独主演出调用）：只含本人状态、knows 事实内容、公开场景与最近公开正文。 */
export function buildStrictCharacterSystem(input: StrictCharacterInput): string {
  const profile = (input.character.profile || {}) as Record<string, unknown>;
  const s = (v: unknown): string => typeof v === "string" ? v : "";
  const st = input.state;
  const rel = st && st.relationships.length ? st.relationships.map(r => "对" + r.target + "：" + r.stance + " / 信任 " + r.trust).join("；") : "（暂无）";
  const goals = st && st.goals.length ? st.goals.join("；") : "（暂无）";
  const inv = st && st.inventory.length ? st.inventory.join("；") : "（暂无）";
  const known = input.knownFacts.length ? input.knownFacts.map(f => "- " + f).join("\n") : "（你目前没有已知的事实）";
  return [
    "【剧本】" + input.script.title + " — " + (input.script.premise || ""),
    "【本场】" + input.scene.title + "｜地点：" + (input.locationName || input.scene.locationId) + "｜时间：" + (input.scene.time || "") + "｜氛围：" + (input.scene.mood || ""),
    "【在场人物】" + (input.castNames.join("、") || "（无）"),
    "【你扮演的角色】" + input.character.name + "（" + input.character.id + "）" + (s(profile.role) ? "｜身份：" + s(profile.role) : "") + (s(profile.personality) ? "｜性格：" + s(profile.personality) : "") + (s(profile.speechStyle) ? "｜说话风格：" + s(profile.speechStyle) : ""),
    "【你的状态】状态：" + (st ? st.aliveStatus : "alive") + "｜情绪：" + (st?.mood || "—") + "｜目标：" + goals + "｜携带：" + inv,
    "【你与他人的关系】" + rel,
    "【你亲口知道的事实（仅这些）】\n" + known,
    "【本场已经公开的最近正文】\n" + (input.recentText || "（暂无）"),
    "【知识边界】你只知道上面列出的内容与公开正文；不要引用、猜中或暗示未列出的真相、他人秘密、他人档案、线索备注、设定库或全知事实；不得替其他角色发言，不写旁白或动作。",
  ].join("\n");
}
