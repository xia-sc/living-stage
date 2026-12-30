// 右侧「状态」栏宽度：桌面三栏布局可拖动调整；默认 344px，范围受视口约束（给左栏与舞台留空间），并持久化到 localStorage。
export const RAIL_WIDTH_DEFAULT = 344;
export const RAIL_WIDTH_MIN = 280;
export const RAIL_WIDTH_MAX = 680;
export const RAIL_WIDTH_STORAGE_KEY = "lsp-rail-width";
const LEFT_SIDEBAR_WIDTH = 274;
const STAGE_MIN_WIDTH = 560;

/** 指定视口下状态栏可用的最大宽度：不超过绝对上限，且保证左栏（274px）与舞台至少 560px。 */
export function railWidthMaxFor(viewportWidth: number): number {
  const available = Number.isFinite(viewportWidth) ? Math.round(viewportWidth - LEFT_SIDEBAR_WIDTH - STAGE_MIN_WIDTH) : 0;
  return Math.max(RAIL_WIDTH_MIN, Math.min(RAIL_WIDTH_MAX, available));
}
/** 把候选宽度夹到 [RAIL_WIDTH_MIN, 当前视口上限]；非正数 / 非数字回退默认宽度（同样受上限约束）。 */
export function clampRailWidth(width: number, viewportWidth: number): number {
  const max = railWidthMaxFor(viewportWidth);
  if (!Number.isFinite(width) || width <= 0) return Math.min(RAIL_WIDTH_DEFAULT, max);
  return Math.max(RAIL_WIDTH_MIN, Math.min(max, Math.round(width)));
}
/** 解析 localStorage 中保存的宽度（只夹到绝对范围，不依赖当前视口，便于窗口变宽后恢复用户设定）。 */
export function parseStoredRailWidth(raw: string | null): number {
  if (raw === null || raw === "") return RAIL_WIDTH_DEFAULT;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return RAIL_WIDTH_DEFAULT;
  return Math.max(RAIL_WIDTH_MIN, Math.min(RAIL_WIDTH_MAX, Math.round(n)));
}
