// M3-10 建议 10：场景氛围层（章/场背景、场环境音、角色头像）的数据校验、持久化、打包往返与前端素材工具。
import test from "node:test";
import assert from "node:assert/strict";
import { openDatabase, Repo, seedDemo, createApp, runtimeScriptedAdapter, exportScriptPackage, importScriptPackage } from "../packages/server/src/index.ts";
import { BACKGROUND_PRESETS, AMBIENT_PRESETS, backgroundImageFor, isAmbientPreset, ambientLabel } from "../packages/web/src/atmosphere.ts";
import type { Server } from "node:http";

const SMALL_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
async function boot() {
  const db = openDatabase(":memory:"); const repo = new Repo(db); await seedDemo(repo);
  const server: Server = createApp(repo, { makeLlm: () => runtimeScriptedAdapter() });
  await new Promise<void>(r => (server as unknown as { listen: (port: number, host: string, cb: () => void) => void }).listen(0, "127.0.0.1", r));
  const addr = server.address(); const port = typeof addr === "object" && addr ? addr.port : 0; const base = "http://127.0.0.1:" + port;
  const call = async (method: string, path: string, body?: unknown) => {
    const headers: Record<string, string> = {}; if (body !== undefined) headers["Content-Type"] = "application/json";
    const res = await fetch(base + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await res.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* text */ }
    return { status: res.status, json, text };
  };
  return { db, repo, server, call };
}
function cleanup(t: { after: (fn: () => unknown) => void }, server: Server, db: { close: () => void }) { t.after(async () => { (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.(); await new Promise<void>(r => server.close(() => r())); db.close(); }); }

test("M3-10 ① 内置素材与环境音工具：仅本地 SVG data URL / 无外链；预设映射；空 / 未知返回空（保持现样式）", () => {
  assert.equal(BACKGROUND_PRESETS.length, 4);
  for (const p of BACKGROUND_PRESETS) {
    assert.ok(p.value.startsWith("preset:") && p.image.startsWith("data:image/svg+xml;charset=utf-8,"), "内置预设为本地 SVG data URL");
    assert.ok(p.image.startsWith("data:") && !/https?:\/\//.test(p.image), "不得引用外链");
    assert.equal(backgroundImageFor(p.value), "url(\"" + p.image + "\")");
  }
  assert.equal(backgroundImageFor(""), ""); assert.equal(backgroundImageFor(undefined), ""); assert.equal(backgroundImageFor("preset:nope"), "", "未知预设 → 无背景，保持现样式");
  assert.equal(backgroundImageFor("https://example.com/a.jpg"), "", "外链不作为背景");
  assert.equal(backgroundImageFor(SMALL_PNG), "url(\"" + SMALL_PNG + "\")", "本机 data URL 背景");
  assert.deepEqual(AMBIENT_PRESETS.map(p => p.id), ["fog", "rain", "drone"]);
  assert.equal(isAmbientPreset("fog"), true); assert.equal(isAmbientPreset("rain"), true); assert.equal(isAmbientPreset("drone"), true);
  assert.equal(isAmbientPreset("metal"), false); assert.equal(isAmbientPreset(""), false); assert.equal(isAmbientPreset(undefined), false);
  assert.equal(ambientLabel("fog"), "海雾风"); assert.equal(ambientLabel(""), "");
});

test("M3-10 ② 默认无素材（字段为空）→ PATCH 章/场背景、场环境音、角色头像可保存回读；非法值 / 外链 / 不支持格式被拒", async (t) => {
  const { db, server, call } = await boot(); cleanup(t, server, db as never);
  const s0 = (await call("GET", "/api/scripts/demo-wuhang")).json;
  assert.equal(s0.chapters.find((c: any) => c.id === "c1").background, "", "默认章幕无背景");
  assert.equal(s0.scenes.find((s: any) => s.id === "s1").background, "", "默认场头无背景"); assert.equal(s0.scenes.find((s: any) => s.id === "s1").ambient, "", "默认无环境音");
  assert.equal(s0.characters.find((c: any) => c.id === "rai").avatar, "", "默认角色无头像");
  // 章幕背景：预设 + 非法
  const c1 = await call("PATCH", "/api/scripts/demo-wuhang/chapters/c1", { background: "preset:fog" });
  assert.equal(c1.status, 200, c1.text); assert.equal(c1.json.chapter.background, "preset:fog");
  assert.equal((await call("GET", "/api/scripts/demo-wuhang")).json.chapters.find((c: any) => c.id === "c1").background, "preset:fog");
  assert.equal((await call("PATCH", "/api/scripts/demo-wuhang/chapters/c1", { background: "https://example.com/a.jpg" })).status, 400, "外链背景被拒");
  assert.equal((await call("PATCH", "/api/scripts/demo-wuhang/chapters/c1", { background: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" })).status, 400, "SVG data URL 被拒");
  assert.equal((await call("PATCH", "/api/scripts/demo-wuhang/chapters/c1", { title: "第一章 · 雾港" })).status, 200, "普通字段更新不受影响");
  // 场头背景 + 环境音
  const sc1 = await call("PATCH", "/api/scripts/demo-wuhang/scenes/s1", { background: "preset:rain", ambient: "rain" });
  assert.equal(sc1.status, 200, sc1.text); assert.equal(sc1.json.scene.background, "preset:rain"); assert.equal(sc1.json.scene.ambient, "rain");
  const scUp = await call("PATCH", "/api/scripts/demo-wuhang/scenes/s1", { background: SMALL_PNG, ambient: "drone" });
  assert.equal(scUp.status, 200, scUp.text); assert.equal(scUp.json.scene.background, SMALL_PNG, "本机上传图片 data URL 可保存"); assert.equal(scUp.json.scene.ambient, "drone");
  assert.equal((await call("PATCH", "/api/scripts/demo-wuhang/scenes/s1", { ambient: "metal" })).status, 400, "非法环境音被拒");
  assert.equal((await call("PATCH", "/api/scripts/demo-wuhang/scenes/s1", { background: "javascript:alert(1)" })).status, 400, "非法背景被拒");
  assert.equal((await call("GET", "/api/scripts/demo-wuhang")).json.scenes.find((s: any) => s.id === "s1").ambient, "drone", "被拒不影响原值");
  // 角色头像
  const ch1 = await call("PATCH", "/api/scripts/demo-wuhang/characters/rai", { avatar: SMALL_PNG });
  assert.equal(ch1.status, 200, ch1.text); assert.equal(ch1.json.character.avatar, SMALL_PNG);
  assert.equal((await call("GET", "/api/scripts/demo-wuhang")).json.characters.find((c: any) => c.id === "rai").avatar, SMALL_PNG);
  assert.equal((await call("PATCH", "/api/scripts/demo-wuhang/characters/rai", { avatar: "http://example.com/x.png" })).status, 400, "外链头像被拒");
  assert.equal((await call("PATCH", "/api/scripts/demo-wuhang/characters/rai", { avatar: "" })).json.character.avatar, "", "空串清除头像");
  // 清除背景 / 环境音回到空
  assert.equal((await call("PATCH", "/api/scripts/demo-wuhang/scenes/s1", { background: "", ambient: "" })).json.scene.ambient, "");
  assert.equal((await call("PATCH", "/api/scripts/demo-wuhang/chapters/c1", { background: "" })).json.chapter.background, "");
});

test("M3-10 ③ .lspkg 导出 / 导入往返保留章幕 / 场头背景、场环境音、角色头像", async (t) => {
  const db = openDatabase(":memory:"); const repo = new Repo(db); await seedDemo(repo);
  repo.updateChapter("demo-wuhang", "c1", { background: "preset:ember" });
  repo.updateScene("demo-wuhang", "s1", { background: SMALL_PNG, ambient: "drone" });
  repo.updateCharacterMeta("demo-wuhang", "rai", { avatar: SMALL_PNG });
  const pkg = exportScriptPackage(repo, "demo-wuhang");
  const imported = importScriptPackage(repo, pkg);
  const db2 = openDatabase(":memory:"); const repo2 = new Repo(db2); await seedDemo(repo2);
  // 直接在同一 repo 导入到新 id 并读取快照所需数据
  const snapServer = createApp(repo, { makeLlm: () => runtimeScriptedAdapter() });
  await new Promise<void>(r => (snapServer as unknown as { listen: (port: number, host: string, cb: () => void) => void }).listen(0, "127.0.0.1", r));
  const addr = snapServer.address(); const port = typeof addr === "object" && addr ? addr.port : 0; const base = "http://127.0.0.1:" + port;
  try {
    const res = await fetch(base + "/api/scripts/" + encodeURIComponent(imported.scriptId)); const snap = await res.json();
    assert.equal(snap.chapters.find((c: any) => c.id === "c1").background, "preset:ember", "章幕背景导入保留");
    const s1 = snap.scenes.find((s: any) => s.id === "s1");
    assert.equal(s1.background, SMALL_PNG, "场头背景导入保留"); assert.equal(s1.ambient, "drone", "环境音导入保留");
    assert.equal(snap.characters.find((c: any) => c.id === "rai").avatar, SMALL_PNG, "角色头像导入保留");
  } finally {
    (snapServer as unknown as { closeAllConnections?: () => void }).closeAllConnections?.(); await new Promise<void>(r => snapServer.close(() => r()));
    db2.close(); db.close();
  }
});
