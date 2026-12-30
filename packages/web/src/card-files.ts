// M3 生态：角色卡文件（CCv3 JSON / PNG tEXt ccv3 / CHARX zip）解析——按公开规范独立实现；导入预览与测试共用。
import { t as __t } from "./i18n.ts";
import { MAX_ZIP_ENTRIES, assertZipEntriesSafe, scanZipEntries, unzipSingleEntry, type ZipEntryInfo } from "./archive.ts";

export interface ParsedCharacterCard { format: "json" | "png" | "charx"; card: unknown; icon?: string; warnings?: string[] }
const MAX_CARD_FILE_BYTES = 32 * 1024 * 1024;
const MAX_ICON_BYTES = 2 * 1024 * 1024;
const MAX_CARD_JSON_BYTES = 4 * 1024 * 1024;
const PNG_SIG = [137, 80, 78, 71, 13, 10, 26, 10];
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); t[n] = c >>> 0; } return t; })();
function crc32(bytes: Uint8Array): number { let c = 0xFFFFFFFF; for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]!) & 0xFF]! ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function readU32(bytes: Uint8Array, off: number): number { return (((bytes[off]! << 24) | (bytes[off + 1]! << 16) | (bytes[off + 2]! << 8) | bytes[off + 3]!) >>> 0); }
function ascii(bytes: Uint8Array): string { let s = ""; for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]!); return s; }
function bytesToText(bytes: Uint8Array): string { return new TextDecoder("utf-8").decode(bytes); }
function bytesToBase64(bytes: Uint8Array): string { let bin = ""; const chunk = 0x8000; for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode(...bytes.subarray(i, i + chunk)); return btoa(bin); }
function base64ToText(b64: string): string { let bin: string; try { bin = atob(b64.replace(/\s+/g, "")); } catch { throw new Error(__t("角色卡 base64 解码失败")); } const bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i); try { return bytesToText(bytes); } catch { throw new Error(__t("角色卡不是合法 UTF-8 文本")); } }

/** 读取角色卡 data 对象（兼容 V2/V3 包装与无包装的旧根对象）；缺 name 时抛错。 */
export function cardDataOf(card: unknown): Record<string, unknown> {
  if (!card || typeof card !== "object" || Array.isArray(card)) throw new Error(__t("角色卡需要 JSON 对象"));
  const root = card as Record<string, unknown>;
  const data = root.data && typeof root.data === "object" && !Array.isArray(root.data) ? root.data as Record<string, unknown> : root;
  const name = typeof data.name === "string" ? data.name.trim() : "";
  if (!name) throw new Error(__t("角色卡缺少 name 字段"));
  return data;
}
export function cardNameOf(card: unknown): string { return String(cardDataOf(card).name || ""); }

/** 解析 CCv3 JSON 文本（也接受 CCv2 或无 spec 的旧式卡 JSON）；只做结构校验。 */
export function parseCardJsonText(text: string): { card: unknown; format: "json" } {
  let card: unknown; try { card = JSON.parse(text); } catch { throw new Error(__t("不是合法的 JSON 文件")); }
  cardDataOf(card);
  return { card, format: "json" };
}

function decodeCardBase64(b64: string): unknown {
  const text = base64ToText(b64); let card: unknown;
  try { card = JSON.parse(text); } catch { throw new Error(__t("PNG 角色卡数据不是合法 JSON")); }
  cardDataOf(card);
  return card;
}

/** 解析 PNG 角色卡：遍历 PNG 分块（校验长度与 CRC），读取 tEXt 中 `ccv3` / `chara`；两者都有时优先 `ccv3`。 */
export function parsePngCard(bytes: Uint8Array): { card: unknown; format: "png"; warnings?: string[] } {
  if (bytes.length > MAX_CARD_FILE_BYTES) throw new Error(__t("角色卡文件过大（上限 32MB）"));
  if (bytes.length < 8 || !PNG_SIG.every((b, i) => bytes[i] === b)) throw new Error(__t("不是合法的 PNG 文件"));
  let off = 8; let sawIend = false; const texts: Record<string, string> = {};
  while (off + 8 <= bytes.length) {
    const len = readU32(bytes, off); const type = ascii(bytes.subarray(off + 4, off + 8));
    const dataStart = off + 8; const dataEnd = dataStart + len;
    if (dataEnd + 4 > bytes.length) throw new Error(__t("PNG 分块长度越界（文件可能损坏）"));
    const crc = readU32(bytes, dataEnd);
    if (crc32(bytes.subarray(off + 4, dataEnd)) !== crc) throw new Error(__t("PNG 分块 CRC 校验失败：") + type);
    if (type === "tEXt") { const data = bytes.subarray(dataStart, dataEnd); const nul = data.indexOf(0); if (nul > 0) { const keyword = ascii(data.subarray(0, nul)); if (keyword === "chara" || keyword === "ccv3") texts[keyword] = ascii(data.subarray(nul + 1)); } }
    off = dataEnd + 4;
    if (type === "IEND") { sawIend = true; break; }
  }
  if (!sawIend) throw new Error(__t("PNG 缺少 IEND 结束块"));
  if (!texts.ccv3 && !texts.chara) throw new Error(__t("PNG 中未找到 ccv3 / chara 角色卡数据"));
  const warnings: string[] = []; let card: unknown;
  if (texts.ccv3) {
    try { card = decodeCardBase64(texts.ccv3); }
    catch (e) { if (texts.chara) { card = decodeCardBase64(texts.chara); warnings.push(__t("ccv3 块无效，已回退 chara 兼容块")); } else throw e; }
  } else { card = decodeCardBase64(texts.chara!); warnings.push(__t("仅找到 chara（CCv2 兼容块），按当前规范转换")); }
  return { card, format: "png", ...(warnings.length ? { warnings } : {}) };
}

/** 解析 CHARX：ZIP 根目录 card.json（必须）；读取 data.assets 中首个 icon 的 embeded:// 资产为头像 data URL（≤2MB，缺省忽略）。 */
export function parseCharxCard(bytes: Uint8Array): { card: unknown; format: "charx"; icon?: string; warnings?: string[] } {
  if (bytes.length > MAX_CARD_FILE_BYTES) throw new Error(__t("角色卡文件过大（上限 32MB）"));
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4B) throw new Error(__t("不是合法的 CHARX（ZIP）文件"));
  // 先只扫描中央目录（不解压）：拒绝重复条目（防同名 card.json / icon 重复放大）、限制条目数与累计原始大小。
  let entries: ZipEntryInfo[];
  try { entries = scanZipEntries(bytes); }
  catch (e) { throw new Error(__t("CHARX ZIP 读取失败：") + String((e as Error).message || e)); }
  try { assertZipEntriesSafe(entries, { maxEntries: MAX_ZIP_ENTRIES }); }
  catch (e) { throw new Error(__t("CHARX ZIP 不合法：") + (e as Error).message); }
  const cardEntry = entries.find(e => e.name === "card.json");
  if (!cardEntry) throw new Error(__t("CHARX 缺少根目录 card.json"));
  if (cardEntry.originalSize > MAX_CARD_JSON_BYTES) throw new Error(__t("CHARX 的 card.json 过大（上限 4MB）"));
  const cardBytes = unzipSingleEntry(bytes, "card.json", MAX_CARD_JSON_BYTES);
  if (!cardBytes) throw new Error(__t("CHARX 缺少根目录 card.json"));
  let card: unknown; try { card = JSON.parse(bytesToText(cardBytes)); } catch { throw new Error(__t("CHARX 的 card.json 不是合法 JSON")); }
  const data = cardDataOf(card); const warnings: string[] = [];
  let icon: string | undefined;
  const assets = Array.isArray(data.assets) ? data.assets as unknown[] : [];
  const iconAsset = assets.find(a => !!a && typeof a === "object" && (a as Record<string, unknown>).type === "icon" && typeof (a as Record<string, unknown>).uri === "string" && String((a as Record<string, unknown>).uri).startsWith("embeded://")) as Record<string, unknown> | undefined;
  if (iconAsset) {
    const path = String(iconAsset.uri).slice("embeded://".length);
    if (path && !path.includes("..") && !path.startsWith("/") && !path.includes("\\") && /^[A-Za-z0-9_./-]+$/.test(path)) {
      const iconEntry = entries.find(e => e.name === path);
      if (iconEntry) {
        if (iconEntry.originalSize > MAX_ICON_BYTES) warnings.push(__t("CHARX 图标超过 2MB，已忽略头像"));
        else {
          const ib = unzipSingleEntry(bytes, path, MAX_ICON_BYTES);
          if (ib && ib.length) { const ext = (String(iconAsset.ext || path.split(".").pop() || "")).toLowerCase(); const mime = ext === "jpg" || ext === "jpeg" ? "image/jpeg" : ext === "webp" ? "image/webp" : ext === "gif" ? "image/gif" : "image/png"; icon = "data:" + mime + ";base64," + bytesToBase64(ib); }
          else warnings.push(__t("CHARX 图标资产读取失败，已忽略"));
        }
      }
    } else warnings.push(__t("CHARX 图标路径不安全或无效，已忽略"));
  }
  return { card, format: "charx", ...(icon ? { icon } : {}), ...(warnings.length ? { warnings } : {}) };
}

/** 统一入口：按文件名 / 文件签名识别 JSON、PNG（ccv3 tEXt）或 CHARX（zip card.json）。 */
export function parseCharacterCardFile(bytes: Uint8Array, filename = ""): ParsedCharacterCard {
  if (!bytes.length) throw new Error(__t("文件为空"));
  if (bytes.length > MAX_CARD_FILE_BYTES) throw new Error(__t("角色卡文件过大（上限 32MB）"));
  const lower = filename.toLowerCase();
  if (lower.endsWith(".png") || (bytes.length >= 8 && PNG_SIG.every((b, i) => bytes[i] === b))) return parsePngCard(bytes);
  if (lower.endsWith(".charx") || (bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4B)) return parseCharxCard(bytes);
  if (lower.endsWith(".json") || bytes[0] === 0x7B || bytes[0] === 0x20 || bytes[0] === 0x0A || bytes[0] === 0x0D) { let text: string; try { text = bytesToText(bytes); } catch { throw new Error(__t("角色卡不是合法 UTF-8 文本")); } return parseCardJsonText(text); }
  throw new Error(__t("无法识别的角色卡格式（支持 .json / .png / .charx）"));
}
