// M3 生态打磨：舞台显示层后处理（清洗 AI 输出）、按角色着色、快捷导演指令与演出配置模板（纯数据 / 纯函数；不改原文、不写库）。

export interface QuickDirection { id: string; label: string; icon: string; text: string }
export interface PerformanceTemplate { id: string; label: string; hint: string; style: string; narratorTone: string }

/** 快捷导演指令：点击只填入输入框（不自动发送），由用户修改 / 确认后发出。 */
export const QUICK_DIRECTIONS: QuickDirection[] = [
  { id: "time", label: "推进时间", icon: "clock", text: "推进时间：让场景自然过渡，写出环境的细微变化。" },
  { id: "env", label: "描写环境", icon: "pin", text: "描写环境：补充当前地点的感官细节，让氛围更清晰。" },
  { id: "twist", label: "制造波折", icon: "alert", text: "制造波折：引入一个意外或阻碍，让局面朝更难的方向发展。" },
  { id: "clue", label: "透露线索", icon: "book", text: "透露线索：让一个在场角色不经意透露与当前目的相关的线索。" },
  { id: "wrap", label: "收束本场", icon: "flag", text: "收束本场：让场面朝本场目的自然收拢，并留下下一步的悬念。" },
];

/** 演出配置模板：只填充剧本信息的「文风」与「旁白口吻」两个字段（保存后生效）；不修改规则 / 人物 / 事件。 */
export const PERFORMANCE_TEMPLATES: PerformanceTemplate[] = [
  { id: "restrained", label: "克制悬疑", hint: "冷峻、有画面感、少直述心理", style: "克制、有画面感、第三人称冷峻", narratorTone: "第三人称冷峻，只描述可见可闻的事，不直接宣读人物心理" },
  { id: "immersive", label: "细腻沉浸", hint: "感官与环境细节优先", style: "细腻、重感官与环境氛围", narratorTone: "贴近人物感受，多写环境与细微动作，少做总结" },
  { id: "fast", label: "快节奏", hint: "短句、强推进、少铺陈", style: "短句、强推进、少铺陈", narratorTone: "节奏利落，多写行动与后果，少写静态描写" },
  { id: "daily", label: "轻松日常", hint: "温暖、口语、轻微幽默", style: "温暖、口语化、轻微幽默", narratorTone: "轻松自然的旁白，允许生活化对话与幽默" },
  { id: "noir", label: "黑色电影", hint: "潮湿、宿命感、光影对比", style: "潮湿、宿命、光影对比强烈的黑色电影质感", narratorTone: "第三人称冷峻而带宿命感，强调光影、雨雾与人物停顿" },
];

/** 角色配色：按剧本人物表顺序取稳定色板（同一剧本内不同角色不同色）；无索引时按 id 哈希取色。 */
export const SPEAKER_PALETTE = ["#e0a458", "#7dd3fc", "#c4b5fd", "#86efac", "#fda4af", "#fcd34d", "#67e8f9", "#d8b4fe"];
export function characterColor(id: string, index?: number): string {
  if (typeof index === "number" && Number.isFinite(index) && index >= 0) return SPEAKER_PALETTE[Math.floor(index) % SPEAKER_PALETTE.length]!;
  let h = 0; const s = String(id || ""); for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return SPEAKER_PALETTE[h % SPEAKER_PALETTE.length]!;
}

function stripOuterQuotes(s: string): string {
  const pairs: [string, string][] = [["“", "”"], ["「", "」"], ["『", "』"], ["\"", "\""]];
  for (const [open, close] of pairs) {
    if (s.length >= 2 && s.startsWith(open) && s.endsWith(close)) {
      const inner = s.slice(open.length, s.length - close.length).trim();
      if (inner && !inner.includes(open) && !inner.includes(close)) return inner;
    }
  }
  return s;
}

/** 舞台输出后处理（仅展示层）：去零宽字符、统一换行；去 Markdown 强调 / 行内代码 / 标题与列表标记；对白去掉角色名前缀与外层引号（UI 自己加引号）；折叠多余空白。 */
export function normalizeStageText(text: string, kind: string, speakerName?: string): string {
  if (typeof text !== "string" || !text) return "";
  let s = text.replace(/\r\n?/g, "\n").replace(/[\u200B-\u200D\uFEFF\u2060]/g, "");
  s = s.replace(/\*\*([^*\n]+)\*\*/g, "$1").replace(/__([^_\n]+)__/g, "$1").replace(/~~([^~\n]+)~~/g, "$1").replace(/`([^`\n]+)`/g, "$1").replace(/\*([^*\n]+)\*/g, "$1");
  s = s.replace(/^[ \t]*(?:#{1,6}[ \t]+|[-*•][ \t]+)/gm, "");
  if (kind === "dialogue") {
    const name = (speakerName || "").trim();
    if (name) {
      const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      try { s = s.replace(new RegExp("^[【\\[（(]?\\s*" + esc + "\\s*[】\\]）)]?\\s*[：:]\\s*"), ""); } catch { /* ignore */ }
    }
    s = s.trim();
    s = stripOuterQuotes(s);
  }
  s = s.split("\n").map(line => line.replace(/[ \t]+/g, " ").trim()).join("\n");
  s = s.replace(/\n{3,}/g, "\n\n").trim();
  return s || text.trim();
}
