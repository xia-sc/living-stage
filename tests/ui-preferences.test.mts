// 界面 / 工坊偏好持久化：服务端 SQLite settings('ui_preferences') API、校验、跨浏览器共享；客户端 localStorage 迁移 / 镜像 / 缓存。
import test from "node:test";
import assert from "node:assert/strict";
import { openDatabase, Repo, createApp, getUiPreferences, saveUiPreferences, PreferencesError, UI_PREFERENCES_KEY } from "../packages/server/src/index.ts";
import type { Server } from "node:http";
import {
  loadPreferences, updatePreferences, readLocalPreferencesPatch, mirrorPreferencesToLocal, resetPreferencesStateForTests, DEFAULT_UI_PREFERENCES, PREF_KEYS,
} from "../packages/web/src/preferences.ts";
import type { UiPreferences } from "../packages/web/src/types.ts";

async function boot() {
  const db = openDatabase(":memory:"); const repo = new Repo(db);
  const server: Server = createApp(repo);
  await new Promise<void>(r => (server as unknown as { listen: (port: number, host: string, cb: () => void) => void }).listen(0, "127.0.0.1", r));
  const addr = server.address(); const port = typeof addr === "object" && addr ? addr.port : 0; const base = "http://127.0.0.1:" + port;
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, { method, headers: body !== undefined ? { "Content-Type": "application/json" } : {}, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await res.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* text */ }
    return { status: res.status, json, text };
  };
  return { db, repo, server, base, call };
}
function close(server: Server) { (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.(); return new Promise<void>(r => server.close(() => r())); }

test("Preferences ① HTTP GET/PUT：默认值、stored 标记、合并保存、自定义选项归一化与 settings 表持久化", async (t) => {
  const { db, repo, server, call } = await boot();
  t.after(async () => { await close(server); db.close(); });
  const g0 = await call("GET", "/api/settings/preferences");
  assert.equal(g0.status, 200, g0.text);
  assert.equal(g0.json.stored, false);
  assert.deepEqual(g0.json.preferences, DEFAULT_UI_PREFERENCES);
  // partial PUT merges and persists
  const p1 = await call("PUT", "/api/settings/preferences", { theme: "paper", lang: "en", suggestions: false });
  assert.equal(p1.status, 200, p1.text);
  assert.equal(p1.json.preferences.theme, "paper"); assert.equal(p1.json.preferences.lang, "en"); assert.equal(p1.json.preferences.suggestions, false);
  assert.equal(p1.json.preferences.postprocess, true);
  const row = repo.getSetting(UI_PREFERENCES_KEY) as Record<string, unknown>;
  assert.equal(row.theme, "paper"); assert.equal(row.suggestions, false);
  const p2 = await call("PUT", "/api/settings/preferences", {
    postprocess: false, colors: false, packagePersona: true, workshopModel: "openkodo/deepseek-v4.1-flash-1214",
    workshopCustomGenres: [" 民国奇谭 ", "民国奇谭", "废土", "  "], workshopCustomTones: ["甜宠"], railWidth: 420.4, unknownField: "ignored",
  });
  assert.equal(p2.status, 200, p2.text);
  assert.equal(p2.json.preferences.theme, "paper", "合并保存不清掉之前字段");
  assert.equal(p2.json.preferences.postprocess, false); assert.equal(p2.json.preferences.colors, false); assert.equal(p2.json.preferences.packagePersona, true);
  assert.equal(p2.json.preferences.workshopModel, "openkodo/deepseek-v4.1-flash-1214");
  assert.deepEqual(p2.json.preferences.workshopCustomGenres, ["民国奇谭", "废土"]);
  assert.deepEqual(p2.json.preferences.workshopCustomTones, ["甜宠"]);
  assert.equal(p2.json.preferences.railWidth, 420);
  // cap custom list at 12
  const many = Array.from({ length: 20 }, (_, i) => "风格" + i);
  const p3 = await call("PUT", "/api/settings/preferences", { workshopCustomGenres: many });
  assert.equal(p3.status, 200); assert.equal(p3.json.preferences.workshopCustomGenres.length, 12);
  // GET now stored true and complete
  const g1 = await call("GET", "/api/settings/preferences");
  assert.equal(g1.json.stored, true); assert.deepEqual(g1.json.preferences, p3.json.preferences);
  // 清空 workshopModel 合法
  const p4 = await call("PUT", "/api/settings/preferences", { workshopModel: "" });
  assert.equal(p4.status, 200); assert.equal(p4.json.preferences.workshopModel, "");
});

test("Preferences ② 校验失败返回 400 且不改已有值；直接调用 saveUiPreferences 拒绝非对象", async (t) => {
  const { db, repo, server, call } = await boot();
  t.after(async () => { await close(server); db.close(); });
  assert.equal((await call("PUT", "/api/settings/preferences", { theme: "blue" })).status, 400);
  assert.equal((await call("PUT", "/api/settings/preferences", { lang: "fr" })).status, 400);
  assert.equal((await call("PUT", "/api/settings/preferences", { suggestions: "yes" })).status, 400);
  assert.equal((await call("PUT", "/api/settings/preferences", { packagePersona: 1 })).status, 400);
  assert.equal((await call("PUT", "/api/settings/preferences", { workshopModel: "bad model!" })).status, 400);
  assert.equal((await call("PUT", "/api/settings/preferences", { workshopModel: "x".repeat(201) })).status, 400);
  assert.equal((await call("PUT", "/api/settings/preferences", { workshopCustomGenres: "not-array" })).status, 400);
  assert.equal((await call("PUT", "/api/settings/preferences", { workshopCustomGenres: [1, 2] })).status, 400);
  assert.equal((await call("PUT", "/api/settings/preferences", { railWidth: "wide" })).status, 400);
  assert.equal((await call("PUT", "/api/settings/preferences", { railWidth: 50 })).status, 400);
  assert.equal((await call("GET", "/api/settings/preferences")).json.stored, false, "失败请求不创建记录");
  assert.equal((await call("PUT", "/api/settings/preferences", { theme: "paper" })).status, 200);
  assert.equal((await call("PUT", "/api/settings/preferences", { theme: "nope", lang: "en" })).status, 400);
  const cur = getUiPreferences(repo);
  assert.equal(cur.preferences.theme, "paper"); assert.equal(cur.preferences.lang, "zh", "整批失败不部分生效");
  assert.throws(() => saveUiPreferences(repo, []), PreferencesError);
  assert.throws(() => saveUiPreferences(repo, null), PreferencesError);
});

class MemStorage {
  map = new Map<string, string>();
  get length() { return this.map.size; }
  key(i: number) { return [...this.map.keys()][i] ?? null; }
  getItem(k: string) { return this.map.has(k) ? this.map.get(k)! : null; }
  setItem(k: string, v: string) { this.map.set(k, String(v)); }
  removeItem(k: string) { this.map.delete(k); }
  clear() { this.map.clear(); }
}
function withLocalStorage(t: { after: (fn: () => unknown) => void }): MemStorage {
  const prev = (globalThis as Record<string, unknown>).localStorage;
  const store = new MemStorage();
  (globalThis as Record<string, unknown>).localStorage = store;
  t.after(() => { (globalThis as Record<string, unknown>).localStorage = prev; resetPreferencesStateForTests(); });
  return store;
}

test("Preferences ③ 客户端 localStorage 迁移：无服务端记录时读旧缓存并 PUT；服务端已有记录时以服务端为准并镜像回 localStorage", async (t) => {
  const store = withLocalStorage(t); resetPreferencesStateForTests();
  store.setItem("lsp-theme", "paper"); store.setItem("lsp-lang", "en"); store.setItem("lsp-suggestions", "off");
  store.setItem("lsp-postprocess", "off"); store.setItem("lsp-colors", "off"); store.setItem("lsp-package-persona", "on");
  store.setItem("lsp-workshop-model", " custom/model "); store.setItem("lsp-workshop-custom-genres", JSON.stringify(["民国奇谭", " 废土 ", "民国奇谭"]));
  store.setItem("lsp-workshop-custom-tones", JSON.stringify(["甜宠"])); store.setItem("lsp-rail-width", "420");
  const localPatch = readLocalPreferencesPatch();
  assert.equal(localPatch.theme, "paper"); assert.equal(localPatch.lang, "en"); assert.equal(localPatch.suggestions, false);
  assert.equal(localPatch.packagePersona, true); assert.equal(localPatch.workshopModel, "custom/model");
  assert.deepEqual(localPatch.workshopCustomGenres, ["民国奇谭", "废土"]); assert.deepEqual(localPatch.workshopCustomTones, ["甜宠"]);
  assert.equal(localPatch.railWidth, 420);

  let serverPrefs: UiPreferences = { ...DEFAULT_UI_PREFERENCES, workshopCustomGenres: [], workshopCustomTones: [] };
  let stored = false; let getCalls = 0; let saveCalls = 0;
  const api = {
    getPreferences: async () => { getCalls++; return { preferences: structuredClone(serverPrefs), stored }; },
    savePreferences: async (patch: Partial<UiPreferences>) => { saveCalls++; serverPrefs = { ...serverPrefs, ...patch } as UiPreferences; stored = true; return { preferences: structuredClone(serverPrefs) }; },
  };
  const p = await loadPreferences(api);
  assert.equal(getCalls, 1); assert.equal(saveCalls, 1, "首次迁移把本地旧缓存写入服务端");
  assert.equal(p.theme, "paper"); assert.equal(p.workshopModel, "custom/model"); assert.deepEqual(p.workshopCustomGenres, ["民国奇谭", "废土"]);
  assert.equal(store.getItem("lsp-theme"), "paper"); assert.equal(store.getItem("lsp-workshop-model"), "custom/model");
  // 并发/再次调用用缓存
  const p2 = await loadPreferences(api);
  assert.equal(p2, p); assert.equal(getCalls, 1);
  // 新浏览器：localStorage 空，但服务端已有记录 → 以服务端为准并镜像
  resetPreferencesStateForTests(); store.clear();
  serverPrefs = { ...DEFAULT_UI_PREFERENCES, theme: "night", lang: "zh", suggestions: true, postprocess: true, colors: true, packagePersona: true, workshopModel: "server/model", workshopCustomGenres: ["server-genre"], workshopCustomTones: ["server-tone"], railWidth: 360 };
  stored = true;
  const freshApi = {
    getPreferences: async () => ({ preferences: structuredClone(serverPrefs), stored: true }),
    savePreferences: async () => { throw new Error("should not save"); },
  };
  const p3 = await loadPreferences(freshApi);
  assert.equal(p3.packagePersona, true); assert.equal(p3.workshopModel, "server/model"); assert.deepEqual(p3.workshopCustomGenres, ["server-genre"]);
  assert.equal(store.getItem("lsp-package-persona"), "on"); assert.equal(store.getItem(PREF_KEYS.genres), JSON.stringify(["server-genre"]));
  assert.equal(store.getItem("lsp-rail-width"), "360");
});

test("Preferences ④ updatePreferences：乐观镜像 + 服务端为准 + 失败回滚缓存", async (t) => {
  const store = withLocalStorage(t); resetPreferencesStateForTests();
  let serverPrefs: UiPreferences = { ...DEFAULT_UI_PREFERENCES, workshopCustomGenres: [], workshopCustomTones: [] };
  const api = {
    getPreferences: async () => ({ preferences: structuredClone(serverPrefs), stored: true }),
    savePreferences: async (patch: Partial<UiPreferences>) => {
      if ((patch as { fail?: boolean }).fail) throw new Error("boom");
      serverPrefs = { ...serverPrefs, ...patch } as UiPreferences; return { preferences: structuredClone(serverPrefs) };
    },
  };
  await loadPreferences(api);
  await updatePreferences(api, { theme: "paper", lang: "en" });
  assert.equal(serverPrefs.theme, "paper"); assert.equal(serverPrefs.lang, "en");
  assert.equal(store.getItem("lsp-theme"), "paper"); assert.equal(store.getItem("lsp-lang"), "en");
  await updatePreferences(api, { workshopCustomGenres: ["新题材"], workshopModel: "new/model" });
  assert.deepEqual(serverPrefs.workshopCustomGenres, ["新题材"]); assert.equal(store.getItem("lsp-workshop-model"), "new/model");
  assert.equal(store.getItem(PREF_KEYS.genres), JSON.stringify(["新题材"]));
  // 失败回滚缓存：先成功保存 theme=paper，再让下一次保存（乐观改成 night）失败 → 回到 paper，localStorage 也为 paper
  const apiFailFirst = api;
  await assert.rejects(() => updatePreferences(apiFailFirst, { theme: "night", fail: true } as Partial<UiPreferences>), /boom/);
  assert.equal(store.getItem("lsp-theme"), "paper", "失败回滚不留下乐观写入值");
  const again = await loadPreferences(apiFailFirst);
  assert.equal(again.theme, "paper");
});
