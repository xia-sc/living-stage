// 审计修复回归（前端）：安全图片白名单、ZIP/CHARX 资源限制、分支显式传参与取消信号。
import test from "node:test";
import assert from "node:assert/strict";
import { zipSync, strToU8 } from "fflate";
import { safeImageSrc, isSafeImageDataUrl, imageDataUrlBytes, base64DecodedBytes, MAX_IMAGE_BYTES } from "../packages/web/src/safe.ts";
import { backgroundImageFor, BACKGROUND_PRESETS } from "../packages/web/src/atmosphere.ts";
import { scanZipEntries, assertZipEntriesSafe, unzipSingleEntry, readCoverFromPackageBytes } from "../packages/web/src/archive.ts";
import { parseCharxCard } from "../packages/web/src/card-files.ts";
import { createApiClient, isAbortError } from "../packages/web/src/api.ts";
import type { ApiOptions } from "../packages/web/src/api.ts";

const SMALL_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const PNG_BYTES = new Uint8Array(Buffer.from(SMALL_PNG.split(",")[1]!, "base64"));

function crc32(bytes: Uint8Array): number {
  let c = 0xFFFFFFFF; for (let i = 0; i < bytes.length; i++) { c ^= bytes[i]!; for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); }
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function concat(parts: Uint8Array[]): Uint8Array { const total = parts.reduce((n, p) => n + p.length, 0); const out = new Uint8Array(total); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; }
/** 手写最小 STORE 方式 ZIP，可制造同名重复条目（fflate zipSync 的 JS 对象无法重复键）。 */
function makeZip(entries: { name: string; data: Uint8Array }[]): Uint8Array {
  const enc = new TextEncoder(); const local: Uint8Array[] = []; const central: Uint8Array[] = []; let offset = 0;
  for (const e of entries) {
    const name = enc.encode(e.name); const data = e.data; const crc = crc32(data);
    const lh = new Uint8Array(30 + name.length); const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint32(14, crc, true); lv.setUint32(18, data.length, true); lv.setUint32(22, data.length, true); lv.setUint16(26, name.length, true); lh.set(name, 30);
    local.push(lh, data);
    const ch = new Uint8Array(46 + name.length); const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint32(16, crc, true); cv.setUint32(20, data.length, true); cv.setUint32(24, data.length, true); cv.setUint16(28, name.length, true); cv.setUint32(42, offset, true); ch.set(name, 46);
    central.push(ch); offset += lh.length + data.length;
  }
  const cd = concat(central); const eocd = new Uint8Array(22); const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, entries.length, true); ev.setUint16(10, entries.length, true); ev.setUint32(12, cd.length, true); ev.setUint32(16, offset, true);
  return concat([...local, cd, eocd]);
}

test("审计修复 ① 安全图片白名单：仅 png/jpeg/webp/gif base64 data URL 且 ≤2MB；外链/脚本/SVG/拼接/超限一律拒绝", () => {
  assert.equal(safeImageSrc(SMALL_PNG), SMALL_PNG);
  assert.equal(safeImageSrc("https://evil.example/track.png"), "", "外链图片不得渲染");
  assert.equal(safeImageSrc("javascript:alert(1)"), "");
  assert.equal(safeImageSrc("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="), "", "SVG data URL 被拒");
  assert.equal(safeImageSrc("data:text/html;base64,PHNjcmlwdD4="), "");
  assert.equal(safeImageSrc(SMALL_PNG + "\") ; background:url(https://evil.example/x)"), "", "闭合引号 / 拼接内容被拒");
  assert.equal(safeImageSrc("data:image/png;base64,AAAA\"onerror=\"alert(1)"), "");
  const huge = "data:image/png;base64," + "A".repeat(Math.ceil(MAX_IMAGE_BYTES * 4 / 3) + 8);
  assert.equal(isSafeImageDataUrl(huge), false, "解码后超过 2MB 被拒");
  assert.ok(imageDataUrlBytes(huge) > MAX_IMAGE_BYTES);
  assert.equal(isSafeImageDataUrl(SMALL_PNG), true);
  assert.equal(base64DecodedBytes("AAAA"), 3); assert.equal(base64DecodedBytes("AA=="), 1); assert.equal(base64DecodedBytes("AAA="), 2); assert.equal(base64DecodedBytes(""), 0);
  // backgroundImageFor 更严格：不再仅前缀匹配，恶意拼接 / svg / 外链都返回空；合法图保持 url("...")
  assert.equal(backgroundImageFor(SMALL_PNG), "url(\"" + SMALL_PNG + "\")");
  assert.equal(backgroundImageFor("data:image/png;base64,AAAA\") ; background:url(https://evil.example)"), "");
  assert.equal(backgroundImageFor("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="), "");
  assert.equal(backgroundImageFor("https://evil.example/x.png"), "");
  assert.equal(backgroundImageFor("preset:fog"), "url(\"" + BACKGROUND_PRESETS[0]!.image + "\")");
  assert.equal(backgroundImageFor("preset:nope"), ""); assert.equal(backgroundImageFor(""), "");
});

test("审计修复 ② ZIP 安全读取：只扫描中央目录、限制条目数/累计大小/重复名、只解压目标单条目", () => {
  const zip = zipSync({ "manifest.json": strToU8("{\"cover\":\"assets/cover.png\"}"), "assets/cover.png": PNG_BYTES, "junk.bin": new Uint8Array(4096) });
  const entries = scanZipEntries(zip);
  assert.deepEqual(entries.map(e => e.name).sort(), ["assets/cover.png", "junk.bin", "manifest.json"]);
  assert.equal(entries.find(e => e.name === "junk.bin")!.originalSize, 4096);
  // 重复条目（同名 manifest.json / card.json）在解压前被拒绝
  assert.throws(() => assertZipEntriesSafe([{ name: "a", originalSize: 1, size: 1 }, { name: "a", originalSize: 1, size: 1 }]), /重复条目/);
  assert.throws(() => assertZipEntriesSafe([{ name: "a", originalSize: 70 * 1024 * 1024, size: 10 }]), /解压后过大/);
  assert.throws(() => assertZipEntriesSafe(Array.from({ length: 2000 }, (_, i) => ({ name: "f" + i, originalSize: 1, size: 1 }))), /条目过多/);
  // 只解压指定条目；超上限/缺失返回 null（不分配解压内存）
  const one = unzipSingleEntry(zip, "manifest.json", 1024);
  assert.ok(one); assert.equal(new TextDecoder().decode(one), "{\"cover\":\"assets/cover.png\"}");
  assert.equal(unzipSingleEntry(zip, "junk.bin", 16), null, "originalSize 超过上限时不解压");
  assert.equal(unzipSingleEntry(zip, "missing", 1024), null);
  // 读取封面：返回 data URL；只接受白名单扩展名；manifest 损坏时回退查找 assets/cover.*
  const raw = readCoverFromPackageBytes(zip);
  assert.equal(raw, "data:image/png;base64," + Buffer.from(PNG_BYTES).toString("base64"));
  const fallback = zipSync({ "manifest.json": strToU8("not-json"), "assets/cover.jpg": PNG_BYTES });
  assert.ok(readCoverFromPackageBytes(fallback).startsWith("data:image/jpeg;base64,"));
  assert.throws(() => readCoverFromPackageBytes(zipSync({ "manifest.json": strToU8("{}") })), /没有封面图片/);
  assert.throws(() => readCoverFromPackageBytes(zipSync({ "manifest.json": strToU8("x".repeat(300 * 1024)), "assets/cover.png": PNG_BYTES })), /manifest\.json 过大/);
  assert.throws(() => readCoverFromPackageBytes(makeZip([{ name: "manifest.json", data: strToU8("{}") }, { name: "manifest.json", data: strToU8("{}") }, { name: "assets/cover.png", data: PNG_BYTES }])), /重复条目/);
  assert.throws(() => readCoverFromPackageBytes(new Uint8Array([1, 2, 3, 4])), /ZIP 读取失败/);
});

test("审计修复 ③ CHARX 解析：同名重复条目拒绝、card.json 超过 4MB 拒绝、图标超 2MB 忽略、只解压需要条目", () => {
  const card = { spec: "chara_card_v3", data: { name: "访客", assets: [{ type: "icon", uri: "embeded://assets/icon/images/icon.png", ext: "png" }] } };
  const cardJson = strToU8(JSON.stringify(card));
  // 正常 CHARX（fflate 压缩）
  const good = zipSync({ "card.json": cardJson, "assets/icon/images/icon.png": PNG_BYTES, "extra.bin": new Uint8Array(2048) });
  const parsed = parseCharxCard(good);
  assert.equal((parsed.card as any).data.name, "访客");
  assert.ok(parsed.icon && parsed.icon.startsWith("data:image/png;base64,"));
  // 同名 card.json 重复（40 个 4MB 放大场景的最小复现：2 个即可触发拒绝）
  const dup = makeZip([{ name: "card.json", data: cardJson }, { name: "card.json", data: cardJson }]);
  assert.throws(() => parseCharxCard(dup), /重复条目/);
  // card.json 超过 4MB：解压前按 originalSize 拒绝
  const bigCard = makeZip([{ name: "card.json", data: new Uint8Array(4 * 1024 * 1024 + 1) }]);
  assert.throws(() => parseCharxCard(bigCard), /card\.json 过大/);
  // 图标超过 2MB：忽略头像并给出 warning（不因图标失败阻断导入）
  const bigIcon = makeZip([{ name: "card.json", data: cardJson }, { name: "assets/icon/images/icon.png", data: new Uint8Array(2 * 1024 * 1024 + 1) }]);
  const iconParsed = parseCharxCard(bigIcon);
  assert.equal(iconParsed.icon, undefined);
  assert.ok((iconParsed.warnings || []).some(w => w.includes("超过 2MB")));
  // 未知/非法图标路径仍忽略
  const badPath = zipSync({ "card.json": strToU8(JSON.stringify({ data: { name: "X", assets: [{ type: "icon", uri: "embeded://../secret.png" }] } })) });
  assert.equal(parseCharxCard(badPath).icon, undefined);
});

test("审计修复 ④ API 客户端：请求显式携带 X-Branch-Id（含覆盖 / 清空）、Content-Type、AbortSignal；SSE 解析；isAbortError", async () => {
  const origFetch = globalThis.fetch;
  const calls: { url: string; init: RequestInit }[] = [];
  const ctrl = new AbortController();
  const fakeJson = new Response(JSON.stringify({ ok: true, script: { id: "s" } }), { status: 200, headers: { "content-type": "application/json" } });
  globalThis.fetch = (async (url: any, init?: any) => { calls.push({ url: String(url), init: init || {} }); return fakeJson.clone(); }) as typeof fetch;
  try {
    const client = createApiClient(() => ({ branchId: "branch-main", signal: ctrl.signal }));
    await client.snapshot("s1");
    assert.equal((calls[0]!.init.headers as Record<string, string>)["X-Branch-Id"], "branch-main", "默认从上下文显式带分支");
    assert.equal(calls[0]!.init.signal, ctrl.signal, "透传 AbortSignal");
    await client.snapshot("s1", { branchId: "branch-other" });
    assert.equal((calls[1]!.init.headers as Record<string, string>)["X-Branch-Id"], "branch-other", "单次覆盖分支");
    await client.snapshot("s1", { branchId: "" });
    assert.equal((calls[2]!.init.headers as Record<string, string>)["X-Branch-Id"], undefined, "空分支显式不带 X-Branch-Id（主线）");
    await client.updateChapter("s1", "c1", { title: "T" });
    const h3 = calls[3]!.init.headers as Record<string, string>;
    assert.equal(h3["Content-Type"], "application/json"); assert.equal(h3["X-Branch-Id"], "branch-main");
    // SSE 回合流：postTurnStream 解析 result 事件并透传 signal / branch
    const sse = new Response(new ReadableStream({ start(c) { const enc = new TextEncoder(); c.enqueue(enc.encode("event: status\ndata: {\"message\":\"x\"}\n\nevent: stage-preview\ndata: {\"preview\":\"P\"}\n\nevent: result\ndata: " + JSON.stringify({ status: "ok", turn: { id: "t1" }, diff: [] }) + "\n\n")); c.close(); } }), { status: 200, headers: { "content-type": "text/event-stream" } });
    globalThis.fetch = (async (url: any, init?: any) => { calls.push({ url: String(url), init: init || {} }); return sse; }) as typeof fetch;
    const msgs: string[] = []; const prev: string[] = [];
    const res = await client.postTurnStream("s1", { sceneId: "sc", speaker: "director", input: "hi", view: "player" }, (m) => msgs.push(m), (p) => prev.push(p));
    assert.equal(res.status, "ok"); assert.equal((res.turn as any).id, "t1");
    assert.deepEqual(msgs, ["x"]); assert.deepEqual(prev, ["P"]);
    const hs = calls[4]!.init.headers as Record<string, string>;
    assert.equal(hs["X-Branch-Id"], "branch-main"); assert.equal(hs["Accept"], "text/event-stream");
    assert.equal(calls[4]!.init.signal, ctrl.signal);
    assert.equal(JSON.parse(String(calls[4]!.init.body)).view, "player");
    // 显式覆盖 signal（换回 JSON 桩）
    globalThis.fetch = (async (url: any, init?: any) => { calls.push({ url: String(url), init: init || {} }); return fakeJson.clone(); }) as typeof fetch;
    const ctrl2 = new AbortController();
    await client.snapshot("s1", { signal: ctrl2.signal });
    assert.equal(calls[5]!.init.signal, ctrl2.signal);
  } finally { globalThis.fetch = origFetch; }
  assert.equal(isAbortError(Object.assign(new Error("aborted"), { name: "AbortError" })), true);
  assert.equal(isAbortError({ code: 20 }), true);
  assert.equal(isAbortError(new Error("other")), false);
  assert.equal(isAbortError(null), false);
  const opts: ApiOptions = { branchId: "x" }; assert.equal(opts.branchId, "x", "ApiOptions 导出类型可用");
});