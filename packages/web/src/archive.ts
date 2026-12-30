// 安全的 ZIP 读取：先只用中央目录扫描（不实际解压），校验条目数 / 累计大小 / 重复名，再只解压需要的单个条目。
import { unzipSync } from "fflate";
import { t as __t } from "./i18n.ts";

export interface ZipEntryInfo { name: string; originalSize: number; size: number }
export const MAX_ZIP_ENTRIES = 1024;
export const MAX_ZIP_TOTAL_UNCOMPRESSED = 64 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 256 * 1024;
const MAX_COVER_BYTES = 2 * 1024 * 1024;
const COVER_REL_RE = /^assets\/cover\.(png|jpg|jpeg|webp|gif)$/i;

/** 只读中央目录：fflate 的 filter 会在解压前逐个回调条目元信息；返回 false 保证不分配解压内存。 */
export function scanZipEntries(bytes: Uint8Array): ZipEntryInfo[] {
  const out: ZipEntryInfo[] = [];
  unzipSync(bytes, { filter: (f) => { out.push({ name: f.name, originalSize: f.originalSize, size: f.size }); return false; } });
  return out;
}

/** 校验条目数上限、累计解压上限与重复条目名；不合法直接抛错（不进行任何解压）。 */
export function assertZipEntriesSafe(entries: ZipEntryInfo[], opts?: { maxEntries?: number; maxTotal?: number; dupLabel?: string }): void {
  const maxEntries = opts && opts.maxEntries ? opts.maxEntries : MAX_ZIP_ENTRIES;
  const maxTotal = opts && opts.maxTotal ? opts.maxTotal : MAX_ZIP_TOTAL_UNCOMPRESSED;
  if (entries.length > maxEntries) throw new Error(__t("ZIP 条目过多"));
  let total = 0; const seen = new Set<string>();
  for (const e of entries) {
    if (seen.has(e.name)) throw new Error(__t("ZIP 包含重复条目：") + e.name);
    seen.add(e.name); total += e.originalSize;
  }
  if (total > maxTotal) throw new Error(__t("ZIP 解压后过大"));
}

/** 只解压一个指定名称的条目（同名条目只取首个；originalSize 超过 maxBytes 时不解压返回 null）。 */
export function unzipSingleEntry(bytes: Uint8Array, name: string, maxBytes: number): Uint8Array | null {
  let got = false;
  let files: Record<string, Uint8Array> = {};
  try {
    files = unzipSync(bytes, { filter: (f) => { if (f.name !== name || got || f.originalSize > maxBytes) return false; got = true; return true; } });
  } catch { return null; }
  const out = files[name];
  return out && out.length <= maxBytes ? out : null;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = ""; const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode(...Array.from(bytes.subarray(i, i + chunk)));
  return btoa(bin);
}

function strFromUtf8(bytes: Uint8Array): string { return new TextDecoder("utf-8").decode(bytes); }

/** 从 .lspkg（ZIP）字节中安全读取封面 assets/cover.* 并返回 data URL；不实际解压其它条目。 */
export function readCoverFromPackageBytes(bytes: Uint8Array): string {
  let entries: ZipEntryInfo[];
  try { entries = scanZipEntries(bytes); } catch { throw new Error(__t("不是合法的 .lspkg 剧本包（ZIP 读取失败）")); }
  try { assertZipEntriesSafe(entries); } catch (e) { throw new Error(__t("不是合法的 .lspkg 剧本包：") + (e as Error).message); }
  const mfEntry = entries.find(e => e.name === "manifest.json");
  let rel = "";
  if (mfEntry) {
    if (mfEntry.originalSize > MAX_MANIFEST_BYTES) throw new Error(__t("剧本包的 manifest.json 过大"));
    const mfBytes = unzipSingleEntry(bytes, "manifest.json", MAX_MANIFEST_BYTES);
    if (mfBytes) {
      try { const man = JSON.parse(strFromUtf8(mfBytes)) as { cover?: string }; if (typeof man.cover === "string") rel = man.cover; } catch { /* 损坏的 manifest 回退查找 assets/cover */ }
    }
  }
  if (!COVER_REL_RE.test(rel)) rel = entries.find(e => COVER_REL_RE.test(e.name))?.name || "";
  if (!rel) throw new Error(__t("剧本包里没有封面图片（assets/cover）"));
  const entry = entries.find(e => e.name === rel);
  if (!entry) throw new Error(__t("剧本包里缺少封面资产：") + rel);
  if (entry.originalSize > MAX_COVER_BYTES) throw new Error(__t("剧本包里的封面超过 2MB 上限"));
  const coverBytes = unzipSingleEntry(bytes, rel, MAX_COVER_BYTES);
  if (!coverBytes) throw new Error(__t("剧本包里缺少封面资产：") + rel);
  const ext = rel.split(".").pop()!.toLowerCase(); const mime = ext === "jpg" || ext === "jpeg" ? "image/jpeg" : "image/" + ext;
  return "data:" + mime + ";base64," + bytesToBase64(coverBytes);
}