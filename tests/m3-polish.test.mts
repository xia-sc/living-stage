// M3 生态打磨：舞台显示层输出后处理（清洗）、按角色着色、快捷导演指令与演出配置模板。
import test from "node:test";
import assert from "node:assert/strict";
import { openDatabase, Repo, seedDemo, createApp, runtimeScriptedAdapter } from "../packages/server/src/index.ts";
import { normalizeStageText, characterColor, SPEAKER_PALETTE, QUICK_DIRECTIONS, PERFORMANCE_TEMPLATES } from "../packages/web/src/polish.ts";
import type { Server } from "node:http";

async function boot() {
  const db = openDatabase(":memory:"); const repo = new Repo(db); await seedDemo(repo);
  const server: Server = createApp(repo, { makeLlm: () => runtimeScriptedAdapter() });
  await new Promise<void>(r => (server as unknown as { listen: (port: number, host: string, cb: () => void) => void }).listen(0, "127.0.0.1", r));
  const addr = server.address(); const port = typeof addr === "object" && addr ? addr.port : 0; const base = "http://127.0.0.1:" + port;
  const call = async (method: string, path: string, body?: unknown) => { const headers: Record<string, string> = {}; if (body !== undefined) headers["Content-Type"] = "application/json"; const res = await fetch(base + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined }); const text = await res.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* text */ } return { status: res.status, json, text }; };
  return { db, repo, server, call };
}
function cleanup(t: { after: (fn: () => unknown) => void }, server: Server, db: { close: () => void }) { t.after(async () => { (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.(); await new Promise<void>(r => server.close(() => r())); db.close(); }); }

test("M3 生态打磨 ① 输出后处理（仅展示层清洗）：对白去角色名前缀 / 外层引号 / Markdown，旁白去标题与列表标记、零宽字符、折叠空白，引号仅在对白去除", () => {
  assert.equal(normalizeStageText("米拉：“**这个时辰不会有人来码头。**你到底在找什么，雷伊？”", "dialogue", "米拉"), "这个时辰不会有人来码头。你到底在找什么，雷伊？");
  assert.equal(normalizeStageText("塞拉斯：`账本` 不在这里", "dialogue", "塞拉斯"), "账本 不在这里");
  assert.equal(normalizeStageText("「你好」", "dialogue", "雷伊"), "你好", "直角引号外层去除");
  assert.equal(normalizeStageText("米拉：“你好”", "dialogue"), "米拉：“你好”", "无说者名时不去前缀（避免误删正文）");
  assert.equal(normalizeStageText("“引号保留”", "narration"), "“引号保留”", "旁白不去引号");
  assert.equal(normalizeStageText("# 标题\n- 第一项\n\n\n\n  第二项  ", "narration"), "标题\n第一项\n\n第二项");
  assert.equal(normalizeStageText("行动\u200B：**推开**门", "action"), "行动：推开门");
  assert.equal(normalizeStageText("这是**重点**，还有 `代码` 与 *斜体*。", "narration"), "这是重点，还有 代码 与 斜体。");
  assert.equal(normalizeStageText("  ", "narration"), "", "空输入返回空");
  assert.equal(normalizeStageText("", "dialogue", "米拉"), "");
});

test("M3 生态打磨 ② 角色配色 / 快捷导演指令 / 演出配置模板（纯数据）：色板稳定且按序号互不相同，指令含时间 / 环境 / 波折 / 线索 / 收束，模板含 5 套文风与旁白口吻", () => {
  assert.equal(SPEAKER_PALETTE.length, 8);
  assert.equal(characterColor("rai", 0), SPEAKER_PALETTE[0]);
  assert.equal(characterColor("mira", 1), SPEAKER_PALETTE[1]);
  assert.notEqual(characterColor("mira", 1), characterColor("sela", 2), "演示人物按顺序取不同色");
  assert.equal(characterColor("rai"), characterColor("rai"), "无索引时按 id 稳定哈希");
  assert.equal(characterColor("x", 9), characterColor("y", 1), "超出色板长度回绕");
  assert.deepEqual(QUICK_DIRECTIONS.map(q => q.id), ["time", "env", "twist", "clue", "wrap"]);
  for (const q of QUICK_DIRECTIONS) { assert.ok(q.label && q.text && q.text.startsWith(q.label + "："), "指令文案带标签前缀：" + q.label); assert.ok(q.icon); }
  assert.ok(QUICK_DIRECTIONS.find(q => q.id === "twist")!.text.includes("意外或阻碍"));
  assert.equal(PERFORMANCE_TEMPLATES.length, 5);
  assert.deepEqual(PERFORMANCE_TEMPLATES.map(t => t.label), ["克制悬疑", "细腻沉浸", "快节奏", "轻松日常", "黑色电影"]);
  for (const tpl of PERFORMANCE_TEMPLATES) { assert.ok(tpl.id && tpl.style && tpl.narratorTone && tpl.hint, "模板字段完整：" + tpl.label); }
  assert.equal(new Set(PERFORMANCE_TEMPLATES.map(t => t.style)).size, 5, "每套模板文风互不相同");
  assert.equal(new Set(PERFORMANCE_TEMPLATES.map(t => t.narratorTone)).size, 5);
  assert.ok(PERFORMANCE_TEMPLATES[0]!.style.includes("冷峻"));
});

test("M3 生态打磨 ③ 演出配置模板保存：PATCH 文风 / 旁白口吻持久化到剧本元数据，不改规则 / 人物 / 回合 / 事件", async (t) => {
  const { db, server, call } = await boot(); cleanup(t, server, db as never);
  const before = (await call("GET", "/api/scripts/demo-wuhang")).json;
  for (const id of ["restrained", "immersive", "fast", "daily", "noir"]) {
    const tpl = PERFORMANCE_TEMPLATES.find(x => x.id === id)!;
    const r = await call("PATCH", "/api/scripts/demo-wuhang", { style: tpl.style, narratorTone: tpl.narratorTone });
    assert.equal(r.status, 200, r.text);
    const after = (await call("GET", "/api/scripts/demo-wuhang")).json;
    assert.equal(after.script.style, tpl.style); assert.equal(after.script.narratorTone, tpl.narratorTone);
    assert.deepEqual(after.script.rules, before.script.rules, "模板不改硬规则");
    assert.equal(after.characters.length, before.characters.length);
    assert.equal(after.turns.length, before.turns.length); assert.equal(after.events.length, before.events.length);
  }
  assert.deepEqual(before.script.rules, ["不替玩家角色决定既成事实", "死亡角色不再对白"]);
});
