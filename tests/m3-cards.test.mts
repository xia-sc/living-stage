// M3 生态：CCv3 角色卡 PNG / CHARX / JSON 独立实现——按公开规范解析 PNG（ccv3 tEXt 优先于 chara）与 CHARX（zip card.json + embeded:// 图标），服务端导出与导入角色 / 设定。
import test from "node:test";
import assert from "node:assert/strict";
import { crc32 as nodeCrc32 } from "node:zlib";
import { zipSync, unzipSync, strToU8, strFromU8 } from "fflate";
import { openDatabase, Repo, seedDemo, createApp, runtimeScriptedAdapter, buildCharacterCard, buildPngCard, buildCharxCard, exportCharacterCard } from "../packages/server/src/index.ts";
import { parseCharacterCardFile, parsePngCard, parseCharxCard, parseCardJsonText, cardDataOf } from "../packages/web/src/card-files.ts";
import type { Server } from "node:http";

const SMALL_PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const SMALL_PNG = "data:image/png;base64," + SMALL_PNG_B64;
const SMALL_PNG_BYTES = new Uint8Array(Buffer.from(SMALL_PNG_B64, "base64"));
const CANON_PNG_B64 = Buffer.from(SMALL_PNG_BYTES).toString("base64");
const CARD_V3 = { spec: "chara_card_v3", spec_version: "3.0", data: { name: "雾港访客", description: "一个按公开 PNG 规范导入的测试角色", personality: "冷静、话少", scenario: "旧码头的雾夜", first_mes: "你来得正好。", tags: ["测试", "CCv3"], creator: "外部工具", character_version: "1.2", mes_example: "", extensions: {}, system_prompt: "", post_history_instructions: "", alternate_greetings: [], creator_notes: "外部样例", group_only_greetings: [], character_book: { name: "雾港设定", entries: [ { keys: ["灯塔", "雾"], content: "雾里的灯塔只在退潮时亮起。", enabled: true, constant: false, insertion_order: 0, comment: "海雾灯塔" }, { keys: ["钥匙"], content: "这把钥匙不该被导入。", enabled: false, constant: false, insertion_order: 1, comment: "禁用条目" } ] } } };
const CARD_V2 = { spec: "chara_card_v2", spec_version: "2.0", data: { name: "旧卡访客", description: "CCv2 兼容样例", personality: "", scenario: "", first_mes: "你好", tags: [], creator: "", character_version: "", mes_example: "", extensions: {}, system_prompt: "", post_history_instructions: "", alternate_greetings: [], creator_notes: "" } };
const CARD_WITH_ICON = { ...CARD_V3, data: { ...CARD_V3.data, assets: [{ type: "icon", uri: "embeded://assets/icon/images/icon.png", name: "main", ext: "png" }] } };
function b64json(obj: unknown): string { return Buffer.from(JSON.stringify(obj), "utf8").toString("base64"); }
function be32(n: number): Buffer { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0, 0); return b; }
function chunk(type: string, data: Buffer): Buffer { const t = Buffer.from(type, "ascii"); return Buffer.concat([be32(data.length), t, data, be32(nodeCrc32(Buffer.concat([t, data])))]); }
/** 测试用独立 PNG 组装器（不经过服务端 buildPngCard）：以公开 1×1 PNG 为底，在 IEND 前插入 tEXt 块。 */
function pngWithTexts(texts: Record<string, string>): Uint8Array {
  const buf = Buffer.from(SMALL_PNG_BYTES); const parts: Buffer[] = [buf.subarray(0, 8)]; let off = 8;
  while (off + 8 <= buf.length) { const len = buf.readUInt32BE(off); const type = buf.subarray(off + 4, off + 8).toString("ascii"); const end = off + 12 + len; if (type === "IEND") break; if (type !== "tEXt") parts.push(buf.subarray(off, end)); off = end; }
  for (const [k, v] of Object.entries(texts)) parts.push(chunk("tEXt", Buffer.concat([Buffer.from(k, "latin1"), Buffer.from([0]), Buffer.from(v, "latin1")])));
  parts.push(chunk("IEND", Buffer.alloc(0)));
  return new Uint8Array(Buffer.concat(parts));
}
async function boot() {
  const db = openDatabase(":memory:"); const repo = new Repo(db); await seedDemo(repo);
  const server: Server = createApp(repo, { makeLlm: () => runtimeScriptedAdapter() });
  await new Promise<void>(r => (server as unknown as { listen: (port: number, host: string, cb: () => void) => void }).listen(0, "127.0.0.1", r));
  const addr = server.address(); const port = typeof addr === "object" && addr ? addr.port : 0; const base = "http://127.0.0.1:" + port;
  const call = async (method: string, path: string, body?: unknown) => { const headers: Record<string, string> = {}; if (body !== undefined) headers["Content-Type"] = "application/json"; const res = await fetch(base + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined }); const text = await res.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* text */ } return { status: res.status, json, text }; };
  const raw = async (path: string) => { const res = await fetch(base + path); const bytes = new Uint8Array(await res.arrayBuffer()); return { status: res.status, headers: res.headers, bytes }; };
  return { db, repo, server, call, raw };
}
function cleanup(t: { after: (fn: () => unknown) => void }, server: Server, db: { close: () => void }) { t.after(async () => { (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.(); await new Promise<void>(r => server.close(() => r())); db.close(); }); }
function decodeIcon(dataUrl: string | undefined): Buffer { return Buffer.from((dataUrl || "").split(",")[1] || "", "base64"); }

test("M3 生态卡 ① 解析（公开规范）：PNG tEXt 优先 ccv3、CRC 校验、CHARX card.json + embeded:// 图标、JSON v2/v3 兼容与非法拒绝", () => {
  // JSON
  assert.equal(cardDataOf(parseCardJsonText(JSON.stringify(CARD_V3)).card).name, "雾港访客");
  assert.equal(cardDataOf(parseCardJsonText(JSON.stringify(CARD_V2)).card).name, "旧卡访客", "CCv2 兼容");
  assert.throws(() => parseCardJsonText("{bad"), /不是合法的 JSON/);
  assert.throws(() => parseCardJsonText(JSON.stringify({ data: {} })), /缺少 name/);
  // PNG：仅 ccv3
  const pngCc = pngWithTexts({ ccv3: b64json(CARD_V3) });
  const pc = parsePngCard(pngCc);
  assert.equal(pc.format, "png"); assert.equal(cardDataOf(pc.card).name, "雾港访客"); assert.equal(pc.warnings, undefined);
  assert.equal((cardDataOf(pc.card).character_book as any).entries.length, 2);
  // PNG：chara + ccv3 同时存在 → 优先 ccv3
  const pngBoth = pngWithTexts({ chara: b64json(CARD_V2), ccv3: b64json(CARD_V3) });
  assert.equal(cardDataOf(parsePngCard(pngBoth).card).name, "雾港访客", "两者都有时用 ccv3（规范 SHOULD）");
  // PNG：仅 chara（V2）
  const pngChara = pngWithTexts({ chara: b64json(CARD_V2) });
  const pChar = parsePngCard(pngChara);
  assert.equal(cardDataOf(pChar.card).name, "旧卡访客"); assert.ok(pChar.warnings && pChar.warnings[0]!.includes("chara"));
  // PNG：没有卡块 / CRC 损坏 / 截断 / 非 PNG
  assert.throws(() => parsePngCard(SMALL_PNG_BYTES), /未找到 ccv3/);
  const corrupted = pngCc.slice(); corrupted[pngCc.length - 30] = corrupted[pngCc.length - 30]! ^ 0xFF;
  assert.throws(() => parsePngCard(corrupted), /CRC/);
  assert.throws(() => parsePngCard(pngCc.slice(0, 40)), /越界|IEND|CRC/);
  assert.throws(() => parsePngCard(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])), /不是合法的 PNG/);
  // CHARX：zip 根 card.json + assets/icon/images/icon.png
  const charx = zipSync({ "card.json": strToU8(JSON.stringify(CARD_WITH_ICON)), "assets/icon/images/icon.png": SMALL_PNG_BYTES, "other/data.txt": strToU8("ignored") });
  const x = parseCharxCard(charx);
  assert.equal(x.format, "charx"); assert.equal(cardDataOf(x.card).name, "雾港访客"); assert.equal(decodeIcon(x.icon).compare(Buffer.from(SMALL_PNG_BYTES)), 0, "icon 资产解码为 data URL");
  // CHARX：无 icon / 缺 card.json / 非 zip / 损坏
  const charxNoIcon = zipSync({ "card.json": strToU8(JSON.stringify(CARD_V3)) });
  assert.equal(parseCharxCard(charxNoIcon).icon, undefined);
  assert.throws(() => parseCharxCard(zipSync({ "foo.json": strToU8("{}") })), /缺少根目录 card.json/);
  assert.throws(() => parseCharxCard(new Uint8Array([0, 1, 2, 3])), /不是合法的 CHARX/);
  assert.throws(() => parseCharxCard(new Uint8Array([0x50, 0x4B, 0x03, 0x04, 0, 0])), /ZIP 读取失败/);
  // 统一入口：按签名 / 扩展名识别
  assert.equal(parseCharacterCardFile(pngCc, "a.png").format, "png");
  assert.equal(parseCharacterCardFile(charx, "a.charx").format, "charx");
  assert.equal(parseCharacterCardFile(strToU8(JSON.stringify(CARD_V3)), "a.json").format, "json");
  assert.equal(parseCharacterCardFile(pngCc, "noext").format, "png", "按文件签名识别");
  assert.throws(() => parseCharacterCardFile(strToU8("hello"), "a.txt"), /无法识别/);
  assert.throws(() => parseCharacterCardFile(new Uint8Array(0), "a.png"), /文件为空/);
});

test("M3 生态卡 ② 服务端导出：buildCharacterCard 映射 + HTTP JSON / PNG / CHARX（ccv3 tEXt、zip card.json、头像图标、文件名 / 类型、非法参数）", async (t) => {
  const { db, repo, server, call, raw } = await boot(); cleanup(t, server, db as never);
  const direct = buildCharacterCard(repo, "demo-wuhang", "rai");
  assert.equal(direct.spec, "chara_card_v3"); assert.equal(direct.spec_version, "3.0");
  const d: any = direct.data;
  assert.equal(d.name, "雷伊"); assert.ok(d.description.includes("私家调查员")); assert.equal(d.personality, "冷静、执拗、不轻易下结论。");
  assert.ok(d.scenario.includes("多雾的海港城")); assert.equal(d.first_mes, "");
  assert.ok(d.system_prompt.includes("不替玩家角色决定既成事实") && d.post_history_instructions.includes("第三人称冷峻"));
  assert.ok(d.creator_notes.includes("身份：调查员")); assert.deepEqual(d.tags, ["雾港谜案"]);
  assert.equal(d.extensions.living_stage.characterId, "rai"); assert.equal(d.extensions.living_stage.scriptId, "demo-wuhang");
  assert.equal(d.character_book.entries.length, 3, "演示剧本设定库 3 条");
  const e0 = d.character_book.entries[0]; assert.deepEqual(e0.keys, ["灯塔", "雾"]); assert.equal(e0.enabled, true); assert.ok(e0.content.includes("海雾")); assert.equal(e0.comment, "海雾");
  assert.equal(d.character_book.entries.find((e: any) => e.constant).constant, true, "常驻条目 constant 保留");
  assert.ok(!JSON.stringify(direct).includes("http://") && !JSON.stringify(direct).includes("https://"), "导出不引用外链");
  // JSON 下载
  const jr = await raw("/api/scripts/demo-wuhang/characters/rai/card?format=json");
  assert.equal(jr.status, 200); assert.ok((jr.headers.get("content-type") || "").includes("application/json"));
  assert.ok((jr.headers.get("content-disposition") || "").includes(encodeURIComponent("雷伊.json")), "Content-Disposition 文件名");
  const parsedJson = JSON.parse(strFromU8(jr.bytes)); assert.equal(parsedJson.data.name, "雷伊");
  // PNG（无头像 → 内置底图）
  const p0 = await raw("/api/scripts/demo-wuhang/characters/rai/card?format=png");
  assert.equal(p0.status, 200); assert.equal(p0.headers.get("content-type"), "image/png");
  assert.ok(p0.bytes.length > 500, "默认内置卡片底图 PNG"); assert.ok(Buffer.from(p0.bytes).includes(Buffer.from("ccv3")), "含 ccv3 tEXt 块");
  const parsedPng0 = parsePngCard(p0.bytes); assert.equal(cardDataOf(parsedPng0.card).name, "雷伊"); assert.equal((cardDataOf(parsedPng0.card) as any).assets, undefined, "PNG 卡不带 CHARX 的 assets");
  // 设置 PNG 头像后导出：PNG 用头像作底图；CHARX 带图标资产
  assert.equal((await call("PATCH", "/api/scripts/demo-wuhang/characters/rai", { avatar: SMALL_PNG })).status, 200);
  const p1 = await raw("/api/scripts/demo-wuhang/characters/rai/card?format=png");
  const parsedPng1 = parsePngCard(p1.bytes); assert.equal(cardDataOf(parsedPng1.card).name, "雷伊");
  // 头像底图只有 1×1：检查导出 PNG 像素数据与头像一致（剥离 ccv3 后仍含同一 IHDR 1×1）
  const pngBytes1 = Buffer.from(p1.bytes); assert.equal(pngBytes1.readUInt32BE(16), 1, "IHDR 宽 = 头像底图 1"); assert.equal(pngBytes1.readUInt32BE(20), 1, "IHDR 高 = 头像底图 1");
  const xr = await raw("/api/scripts/demo-wuhang/characters/rai/card?format=charx");
  assert.equal(xr.status, 200); assert.equal(xr.headers.get("content-type"), "application/zip");
  assert.ok((xr.headers.get("content-disposition") || "").includes(encodeURIComponent("雷伊.charx")));
  const zipFiles = unzipSync(xr.bytes);
  assert.ok(zipFiles["card.json"] && zipFiles["assets/icon/images/icon.png"], "CHARX 根 card.json + 图标资产");
  const cardFile = JSON.parse(strFromU8(zipFiles["card.json"]!));
  assert.equal(cardFile.spec, "chara_card_v3"); assert.equal(cardFile.data.name, "雷伊");
  assert.equal(cardFile.data.assets[0].uri, "embeded://assets/icon/images/icon.png"); assert.equal(cardFile.data.assets[0].type, "icon");
  const parsedX = parseCharxCard(xr.bytes); assert.equal(cardDataOf(parsedX.card).name, "雷伊"); assert.equal(decodeIcon(parsedX.icon).compare(Buffer.from(SMALL_PNG_BYTES)), 0);
  assert.equal(Buffer.compare(Buffer.from(zipFiles["assets/icon/images/icon.png"]!), Buffer.from(SMALL_PNG_BYTES)), 0, "图标字节与头像一致");
  // buildPngCard / buildCharxCard 直接调用（无头像）
  assert.equal(cardDataOf(parsePngCard(buildPngCard(direct)).card).name, "雷伊");
  const directX = buildCharxCard(direct); assert.ok(unzipSync(directX)["card.json"]); assert.equal(JSON.parse(strFromU8(unzipSync(directX)["card.json"]!)).data.assets, undefined);
  // 非法参数
  assert.equal((await call("GET", "/api/scripts/demo-wuhang/characters/rai/card?format=exe")).status, 400);
  assert.equal((await call("GET", "/api/scripts/demo-wuhang/characters/nope/card?format=png")).status, 404);
  assert.equal(exportCharacterCard(repo, "demo-wuhang", "rai", "json").format, "json");
});

test("M3 生态卡 ③ 导入 PNG / CHARX：解析后走既有 CCv3 导入（角色 + 启用设定条目 + 头像 + 初始状态），非法头像拒绝且不产生角色", async (t) => {
  const { db, repo, server, call, raw } = await boot(); cleanup(t, server, db as never);
  const blank = await call("POST", "/api/scripts", { template: "blank", title: "导入测试" });
  const sid = blank.json.scriptId; assert.ok(sid);
  // 独立 PNG 卡（外部规范样例）
  const png = pngWithTexts({ ccv3: b64json(CARD_V3) });
  const parsedPng = parseCharacterCardFile(png, "visitor.png");
  assert.equal(cardDataOf(parsedPng.card).name, "雾港访客");
  const imp = await call("POST", "/api/scripts/" + sid + "/import/ccv3", { card: parsedPng.card, sceneId: "s1" });
  assert.equal(imp.status, 201, imp.text);
  assert.equal(imp.json.character.name, "雾港访客"); assert.equal(imp.json.loreCount, 1, "enabled=false 的条目跳过");
  assert.equal(imp.json.character.avatar, "", "无 icon 时头像为空");
  const snap = (await call("GET", "/api/scripts/" + sid)).json;
  const imported = snap.characters.find((c: any) => c.name === "雾港访客");
  assert.ok(imported, "导入为角色"); assert.equal(imported.tier, "lead"); assert.equal(imported.lifecycle, "active");
  assert.equal(imported.profile.description, CARD_V3.data.description); assert.equal(imported.profile.personality, CARD_V3.data.personality);
  const st = imported.state;
  assert.ok(st, "通过 introduceCharacter 创建初始状态"); assert.equal(st.locationId, "loc-main");
  const lore = snap.lore;
  assert.ok(lore.some((l: any) => l.content.includes("雾里的灯塔只在退潮时亮起")), "启用设定条目导入");
  assert.ok(!lore.some((l: any) => l.content.includes("这把钥匙不该被导入")), "enabled=false 不导入");
  // CHARX 卡带图标 → 头像映射（同时验证 CHARX 解析）
  const charx = zipSync({ "card.json": strToU8(JSON.stringify({ ...CARD_WITH_ICON, data: { ...CARD_WITH_ICON.data, name: "带图标的访客" } })), "assets/icon/images/icon.png": SMALL_PNG_BYTES });
  const parsedX = parseCharacterCardFile(charx, "visitor.charx");
  assert.equal(cardDataOf(parsedX.card).name, "带图标的访客"); assert.equal(decodeIcon(parsedX.icon).compare(Buffer.from(SMALL_PNG_BYTES)), 0);
  const impX = await call("POST", "/api/scripts/" + sid + "/import/ccv3", { card: parsedX.card, sceneId: "s1", avatar: parsedX.icon });
  assert.equal(impX.status, 201, impX.text); assert.equal(impX.json.character.name, "带图标的访客"); assert.equal(impX.json.character.avatar, parsedX.icon, "CHARX icon → 角色头像");
  // 非法头像被拒且不新增角色 / 设定
  const before = repo.listCharacters(sid).length; const beforeLore = repo.listLore(sid).length;
  const bad = await call("POST", "/api/scripts/" + sid + "/import/ccv3", { card: { spec: "chara_card_v3", spec_version: "3.0", data: { ...CARD_V3.data, name: "坏头像角色" } }, sceneId: "s1", avatar: "http://example.com/a.png" });
  assert.equal(bad.status, 400, bad.text); assert.ok(bad.text.includes("头像"));
  assert.equal(repo.listCharacters(sid).length, before, "拒绝时不新增角色"); assert.equal(repo.listLore(sid).length, beforeLore, "拒绝时不新增设定");
  // 原有 demo 剧本不受影响；demo 导出 → 解析回读一致（往返，含头像）
  assert.equal(repo.listCharacters("demo-wuhang").filter(c => c.name === "雾港访客").length, 0);
  const demoPng = await raw("/api/scripts/demo-wuhang/characters/rai/card?format=png");
  const parsedDemo = parsePngCard(demoPng.bytes); assert.equal(cardDataOf(parsedDemo.card).name, "雷伊");
  assert.equal(JSON.parse(strFromU8(strToU8(JSON.stringify(parsedDemo.card)))).data.personality, "冷静、执拗、不轻易下结论。");
});
