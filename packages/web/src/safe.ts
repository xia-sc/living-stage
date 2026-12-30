// 统一的安全渲染白名单：图片只接受 png/jpeg/webp/gif 的 base64 data URL，且解码后不超过 2MB。
// 用于 <img src>、CSS url(...) 以及导入数据展示（防外链追踪/协议注入/超长数据 URL）。
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const IMAGE_DATA_URL_RE = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/;

/** 合法的图片 data URL 解码后的字节数；不合法返回 -1。 */
export function imageDataUrlBytes(value: unknown): number {
  if (typeof value !== "string") return -1;
  const m = IMAGE_DATA_URL_RE.exec(value); if (!m) return -1;
  const b64 = m[2]!; const pad = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  return Math.floor(b64.length * 3 / 4) - pad;
}

export function isSafeImageDataUrl(value: unknown, maxBytes = MAX_IMAGE_BYTES): boolean {
  const bytes = imageDataUrlBytes(value);
  return bytes >= 0 && bytes <= maxBytes;
}

/** 可用于 <img src> 的安全地址；非法/外链/超限返回空串（调用方回退占位）。 */
export function safeImageSrc(value: unknown, maxBytes = MAX_IMAGE_BYTES): string {
  return isSafeImageDataUrl(value, maxBytes) ? String(value) : "";
}

/** 把 base64 字节数换算成解码后的字节数（用于封面/头像等上限校验）。 */
export function base64DecodedBytes(b64: string): number {
  if (typeof b64 !== "string") return 0;
  const clean = b64.replace(/\s+/g, ""); if (!clean) return 0;
  const pad = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
  return Math.floor(clean.length * 3 / 4) - pad;
}