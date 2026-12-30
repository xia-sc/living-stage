// M3 生态：CCv3 角色卡（Character Card V3 公开规范）独立实现——从剧本人物构建角色卡，导出 JSON / PNG（ccv3 tEXt）/ CHARX（zip：card.json + assets/icon/images/icon.*）。
import { deflateSync } from "node:zlib";
import { zipSync, strToU8 } from "fflate";
import type { Repo } from "./repo.ts";

export type CardFormat = "json" | "png" | "charx";
export interface Ccv3Card { spec: "chara_card_v3"; spec_version: "3.0"; data: Record<string, unknown> }

const PNG_SIG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); t[n] = c >>> 0; } return t; })();
export function crc32(bytes: Uint8Array): number { let c = 0xFFFFFFFF; for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]!) & 0xFF]! ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function u32(n: number): Uint8Array { const b = new Uint8Array(4); b[0] = (n >>> 24) & 255; b[1] = (n >>> 16) & 255; b[2] = (n >>> 8) & 255; b[3] = n & 255; return b; }
function concatBytes(...parts: Uint8Array[]): Uint8Array { let total = 0; for (const p of parts) total += p.length; const out = new Uint8Array(total); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; }
function makeChunk(type: string, data: Uint8Array): Uint8Array { const t = strToU8(type); return concatBytes(u32(data.length), t, data, u32(crc32(concatBytes(t, data)))); }
function isPng(bytes: Uint8Array): boolean { if (bytes.length < 8) return false; for (let i = 0; i < 8; i++) if (bytes[i] !== PNG_SIG[i]) return false; return true; }
/** 图片魔数校验（避免把任意 bytes 以 image/* 名义写进 PNG / CHARX 导出）。 */
function imageMagicMatches(mime: string, b: Uint8Array): boolean {
  if (mime === "png") return isPng(b);
  if (mime === "jpeg") return b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  if (mime === "gif") return b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38 && (b[4] === 0x37 || b[4] === 0x39) && b[5] === 0x61;
  if (mime === "webp") return b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50;
  return false;
}

/** 把图片 data URL 解码为字节（仅 png/jpeg/webp/gif，≤2MB，且魔数须与声明的 MIME 一致）；非法返回 null。 */
export function decodeImageDataUrl(dataUrl?: string): { bytes: Uint8Array; ext: string; mime: string } | null {
  if (!dataUrl || typeof dataUrl !== "string") return null;
  const m = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl.trim());
  if (!m) return null;
  try { const mime = m[1]!; const bytes = new Uint8Array(Buffer.from(m[2]!, "base64")); if (!bytes.length || bytes.length > 2 * 1024 * 1024) return null; if (!imageMagicMatches(mime, bytes)) return null; const ext = mime === "jpeg" ? "jpg" : mime; return { bytes, ext, mime }; } catch { return null; }
}

let defaultPng: Uint8Array | null = null;
/** 无头像或头像非 PNG 时的内置卡片底图：480×480 夜幕渐变 + 金色舞台圆环（本地生成，不引用外部素材）。 */
export function defaultCardPng(): Uint8Array {
  if (defaultPng) return defaultPng;
  const w = 480; const h = 480; const stride = w * 4 + 1; const raw = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    const row = y * stride; raw[row] = 0;
    for (let x = 0; x < w; x++) {
      const o = row + 1 + x * 4; const t = y / h;
      let r = Math.round(15 + (27 - 15) * t); let g = Math.round(15 + (42 - 15) * t); let b = Math.round(35 + (58 - 35) * t);
      const d = Math.hypot(x - 240, y - 220);
      if (d < 104) { const k = (1 - d / 104) ** 2 * 0.6; r = Math.round(r + (214 - r) * k); g = Math.round(g + (160 - g) * k); b = Math.round(b + (70 - b) * k); }
      const ring = Math.abs(d - 128); if (ring < 2.2) { r = Math.round(r + (240 - r) * 0.5); g = Math.round(g + (214 - g) * 0.5); b = Math.round(b + (160 - b) * 0.5); }
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = 255;
    }
  }
  const ihdr = new Uint8Array([0, 0, 1, 224, 0, 0, 1, 224, 8, 6, 0, 0, 0]);
  defaultPng = concatBytes(PNG_SIG, makeChunk("IHDR", ihdr), makeChunk("IDAT", new Uint8Array(deflateSync(raw))), makeChunk("IEND", new Uint8Array(0)));
  return defaultPng;
}

/** 以 base PNG（或默认底图）为基础：移除旧的 ccv3 / chara 文本块，在 IEND 前插入新的 ccv3 tEXt 块。 */
function embedPngCard(base: Uint8Array, card: Ccv3Card): Uint8Array {
  const json = Buffer.from(strToU8(JSON.stringify(card))).toString("base64");
  const chunk = makeChunk("tEXt", concatBytes(strToU8("ccv3"), new Uint8Array([0]), strToU8(json)));
  const parts: Uint8Array[] = [PNG_SIG]; let off = 8; let sawIend = false;
  if (isPng(base)) {
    while (off + 8 <= base.length) {
      const len = ((base[off]! << 24) | (base[off + 1]! << 16) | (base[off + 2]! << 8) | base[off + 3]!) >>> 0;
      const type = String.fromCharCode(base[off + 4]!, base[off + 5]!, base[off + 6]!, base[off + 7]!);
      const end = off + 12 + len; if (end > base.length) break;
      if (type === "tEXt") { const data = base.subarray(off + 8, off + 8 + len); const nul = data.indexOf(0); const keyword = nul > 0 ? String.fromCharCode(...data.subarray(0, Math.min(nul, 16))) : ""; if (keyword === "ccv3" || keyword === "chara") { off = end; continue; } }
      if (type === "IEND") { parts.push(chunk, base.subarray(off, end)); sawIend = true; break; }
      parts.push(base.subarray(off, end)); off = end;
    }
  }
  if (!sawIend) return embedPngCard(defaultCardPng(), card);
  return concatBytes(...parts);
}

/** 构建 PNG 角色卡：有 PNG 头像时以头像为底图（保留图片像素），否则用内置底图；数据 JSON 写入 ccv3 tEXt 块（base64 UTF-8）。 */
export function buildPngCard(card: Ccv3Card, avatarDataUrl?: string): Uint8Array {
  const avatar = decodeImageDataUrl(avatarDataUrl);
  const base = avatar && avatar.mime === "png" && isPng(avatar.bytes) ? avatar.bytes : defaultCardPng();
  const cardNoAssets: Ccv3Card = { ...card, data: { ...card.data } }; delete cardNoAssets.data.assets;
  return embedPngCard(base, cardNoAssets);
}

/** 构建 CHARX：zip 根 card.json（CCv3）+ assets/icon/images/icon.<ext>；data.assets 用 embeded:// 指向图标。 */
export function buildCharxCard(card: Ccv3Card, avatarDataUrl?: string): Uint8Array {
  const icon = decodeImageDataUrl(avatarDataUrl);
  const clone: Ccv3Card = { ...card, data: { ...card.data } };
  const files: Record<string, Uint8Array> = {};
  if (icon) { const path = "assets/icon/images/icon." + icon.ext; files[path] = icon.bytes; clone.data.assets = [{ type: "icon", uri: "embeded://" + path, name: "main", ext: icon.ext }]; } else { delete clone.data.assets; }
  files["card.json"] = strToU8(JSON.stringify(clone));
  return zipSync(files, { level: 6 });
}

/** 把剧本人物构建为 CCv3 角色卡（profile → 标准字段；设定库 → character_book；规则 / 旁白口吻 → system_prompt / post_history_instructions）。 */
export function buildCharacterCard(repo: Repo, scriptId: string, characterId: string): Ccv3Card {
  const script = repo.getScript(scriptId); if (!script) throw new Error("剧本不存在：" + scriptId);
  const c = repo.getCharacter(scriptId, characterId); if (!c) throw new Error("人物不存在：" + characterId);
  const p = (c.profile || {}) as Record<string, unknown>; const s = (v: unknown): string => typeof v === "string" ? v : "";
  const lore = repo.listLore(scriptId);
  const entries = lore.map((e, i) => ({ keys: e.keys, content: e.content, extensions: { living_stage: { loreId: e.id } }, enabled: true, insertion_order: i, case_sensitive: false, use_regex: false, constant: e.constant, name: e.title, comment: e.title, priority: 0, id: i + 1, selective: false, secondary_keys: [], position: "before_char" }));
  const creatorNotes = [c.purpose, s(p.role) ? "身份：" + s(p.role) : "", s(p.speechStyle) ? "说话风格：" + s(p.speechStyle) : ""].filter(Boolean).join("\n") || "来自幕间剧本《" + script.title + "》";
  const data: Record<string, unknown> = {
    name: c.name,
    description: s(p.description),
    tags: Array.isArray(p.tags) ? (p.tags as unknown[]).map(String).slice(0, 20) : [script.title],
    creator: "幕间 Living Stage",
    character_version: "1.0",
    mes_example: "",
    extensions: { living_stage: { scriptId: script.id, scriptTitle: script.title, characterId: c.id, tier: c.tier, lifecycle: c.lifecycle, purpose: c.purpose || "", role: s(p.role), speechStyle: s(p.speechStyle), mode: script.mode || "director" } },
    system_prompt: Array.isArray(script.rules) ? script.rules.join("\n") : "",
    post_history_instructions: script.narratorTone || "",
    first_mes: s(p.first_mes),
    alternate_greetings: Array.isArray(p.alternate_greetings) ? (p.alternate_greetings as unknown[]).map(String) : [],
    personality: s(p.personality),
    scenario: s(p.scenario) || script.premise || "",
    creator_notes: creatorNotes,
    group_only_greetings: [],
    ...(lore.length ? { character_book: { name: script.title + " · 设定库", description: "", scan_depth: 2, token_budget: 512, recursive_scanning: false, extensions: {}, entries } } : {}),
  };
  return { spec: "chara_card_v3", spec_version: "3.0", data };
}

/** RFC 5987 属性值编码：在 encodeURIComponent 基础上再转义 ! \' ( ) * ~，用于 filename*。 */
export function encodeRFC5987Value(value: string): string {
  return encodeURIComponent(String(value)).replace(/[!\'()*~]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
}

/** 生成 Content-Disposition 附件头：ASCII 安全回退 filename + UTF-8 filename*（P3 RFC5987）。 */
export function contentDispositionHeader(filename: string): string {
  const raw = String(filename ?? "").replace(/[\r\n\u0000]/g, "").trim() || "download";
  const extMatch = /\.[A-Za-z0-9]{1,10}$/.exec(raw);
  const ext = extMatch ? extMatch[0] : "";
  let base = raw.slice(0, raw.length - ext.length).replace(/[^\x20-\x7E]/g, "_").replace(/["\\;]/g, "_").replace(/\s+/g, " ").trim();
  base = base.replace(/[^A-Za-z0-9._()\- ]/g, "_").slice(0, 80).trim() || "download";
  const fallback = base + ext.replace(/[^A-Za-z0-9.]/g, "");
  return "attachment; filename=\"" + fallback + "\"; filename*=UTF-8\'\'" + encodeRFC5987Value(raw);
}

/** 导出角色卡（json / png / charx）。文件名由人物名清洗后生成；PNG/CHARX 用角色头像（若有）作为卡片图像 / 图标。 */
export function exportCharacterCard(repo: Repo, scriptId: string, characterId: string, format: CardFormat): { bytes: Uint8Array; contentType: string; filename: string; format: CardFormat } {
  const card = buildCharacterCard(repo, scriptId, characterId); const c = repo.getCharacter(scriptId, characterId)!;
  const base = (c.name || "character").replace(/[\\/:*?"<>|\r\n]+/g, "_").trim().slice(0, 60) || "character";
  if (format === "png") return { bytes: buildPngCard(card, c.avatar), contentType: "image/png", filename: base + ".png", format };
  if (format === "charx") return { bytes: buildCharxCard(card, c.avatar), contentType: "application/zip", filename: base + ".charx", format };
  return { bytes: strToU8(JSON.stringify(card, null, 2)), contentType: "application/json; charset=utf-8", filename: base + ".json", format };
}
