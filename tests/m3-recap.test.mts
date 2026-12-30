// M3-7 建议 7：章末 / 场末第一人称回顾——按当前我的角色、只用玩家可知素材、与 M2 摘要共用来源区间、可重生成 / 编辑。
import test from "node:test";
import assert from "node:assert/strict";
import { openDatabase, Repo, seedDemo, createApp, buildSummaryPrompt } from "../packages/server/src/index.ts";
import { demoInput } from "../packages/server/src/demo.ts";
import type { LLMAdapter, SummaryRequest } from "../packages/server/src/llm.ts";
import type { Server } from "node:http";

const calls: SummaryRequest[] = []; let recapCount = 0;
const adapter: LLMAdapter = {
  name: "capture",
  async performStage() { return { blocks: [{ kind: "narration", text: "测试旁白" }] }; },
  async performScribe() { return { operations: [] }; },
  async performSummary(req) {
    calls.push(req);
    if (req.kind === "recap") { recapCount++; return { text: "你回望这段经历（第" + recapCount + "版），选择仍有回响。" }; }
    if (req.kind === "scene") return { text: "中立场摘要（第三方）" };
    if (req.kind === "chapter") return { text: "中立章摘要（第三方）" };
    return { text: "中立前情摘要" };
  },
};
async function boot() {
  const db = openDatabase(":memory:"); const repo = new Repo(db); await seedDemo(repo);
  const server: Server = createApp(repo, { makeLlm: () => adapter });
  await new Promise<void>(r => (server as unknown as { listen: (port: number, host: string, cb: () => void) => void }).listen(0, "127.0.0.1", r));
  const addr = server.address(); const port = typeof addr === "object" && addr ? addr.port : 0; const base = "http://127.0.0.1:" + port;
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const h: Record<string, string> = { ...headers }; if (body !== undefined) h["Content-Type"] = "application/json";
    const res = await fetch(base + path, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await res.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* text */ }
    return { status: res.status, json, text };
  };
  return { db, repo, server, call };
}
function cleanup(t: { after: (fn: () => unknown) => void }, server: Server, db: { close: () => void }) { t.after(async () => { (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.(); await new Promise<void>(r => server.close(() => r())); db.close(); }); }

test("M3-7 ① 回顾提示词：第二人称「你」、不是中立的第三方摘要、只用玩家可知素材、不得泄漏隐藏事实", () => {
  const script = demoInput().meta;
  const p = buildSummaryPrompt({ script, kind: "recap", title: "第一章 · 雾港", goal: "找到失踪的账本", inputText: "公开正文" });
  assert.ok(p.system.includes("第二人称「你」") && p.system.includes("第一人称回顾"), p.system);
  assert.ok(p.system.includes("不是中立的第三方摘要"), "明确不是第三方摘要");
  assert.ok(p.system.includes("你做了什么") && p.system.includes("后果") && p.system.includes("还没解开的线索") && p.system.includes("关系的变化"), "回顾四要素");
  assert.ok(p.system.includes("不得泄漏未给出的隐藏事实"), "不泄漏隐藏事实");
  assert.ok(p.user.includes("【类型】第一人称回顾（你的视角）") && p.user.includes("公开正文"));
});

test("M3-7 ② 章末回顾：章结束前 400；结束后生成成功；来源区间与 M2 章摘要一致；只用公开正文 + 玩家可知素材", async (t) => {
  const { db, repo, server, call } = await boot(); cleanup(t, server, db as never);
  assert.equal((await call("PATCH", "/api/scripts/demo-wuhang", { playerCharacterId: "rai", mode: "immersive" })).status, 200);
  const before = (await call("GET", "/api/scripts/demo-wuhang")).json;
  assert.equal(before.chapters.find((c: any) => c.id === "c1").recap, null, "生成前快照 recap 为 null");
  assert.equal((await call("POST", "/api/scripts/demo-wuhang/chapters/c1/recap", {})).status, 400, "章未结束不能生成章末回顾");
  assert.equal((await call("POST", "/api/scripts/demo-wuhang/scenes/s1/recap", {})).status, 400, "场未结束不能生成场末回顾");
  assert.equal((await call("PATCH", "/api/scripts/demo-wuhang/chapters/c1/recap", { text: "x" })).status, 404, "尚未生成不能编辑");
  // 结束本场（c1 只有 s1，全部场结束 → M2 章摘要自动生成）
  calls.length = 0;
  const end = await call("POST", "/api/scripts/demo-wuhang/scenes/s1/end", { decisions: [] });
  assert.equal(end.status, 200, end.text);
  assert.ok(calls.some(c => c.kind === "scene") && calls.some(c => c.kind === "chapter"), "结束本场触发 M2 场/章摘要");
  const ended = (await call("GET", "/api/scripts/demo-wuhang")).json;
  const c1 = ended.chapters.find((c: any) => c.id === "c1"); const s1 = ended.scenes.find((s: any) => s.id === "s1");
  assert.equal(s1.state, "done"); assert.ok(c1.summaryMeta, "M2 章摘要存在"); assert.ok(s1.summaryMeta, "M2 场摘要存在");
  calls.length = 0;
  const gen = await call("POST", "/api/scripts/demo-wuhang/chapters/c1/recap", {});
  assert.equal(gen.status, 200, gen.text);
  assert.ok(gen.json.text.includes("你"), "回顾以「你」叙述：" + gen.json.text);
  assert.equal(gen.json.meta.scope, "chapter"); assert.equal(gen.json.meta.refId, "c1"); assert.equal(gen.json.meta.kind, "recap:rai");
  assert.equal(gen.json.meta.fromTurnId, ended.chapters.find((c: any) => c.id === "c1").summaryMeta.fromTurnId, "来源起点与 M2 章摘要一致");
  assert.equal(gen.json.meta.toTurnId, c1.summaryMeta.toTurnId); assert.equal(gen.json.meta.fromSeq, c1.summaryMeta.fromSeq); assert.equal(gen.json.meta.toSeq, c1.summaryMeta.toSeq);
  assert.equal(gen.json.meta.model, "deepseek/deepseek-flash", "记录 summaryModel");
  const after = (await call("GET", "/api/scripts/demo-wuhang")).json;
  const c1After = after.chapters.find((c: any) => c.id === "c1");
  assert.equal(c1After.recap, gen.json.text, "快照按当前我的角色返回 recap"); assert.equal(c1After.recapMeta.kind, "recap:rai"); assert.equal(c1After.recapMeta.toTurnId, c1.summaryMeta.toTurnId);
  // 生成请求只用玩家可知素材
  const req = calls.find(c => c.kind === "recap")!;
  assert.ok(req && req.title.includes("第一章"), "recap 调用发生");
  const p = buildSummaryPrompt(req);
  assert.ok(p.system.includes("不是中立的第三方摘要"));
  assert.ok(req.inputText.includes("【玩家角色】雷伊"), "包含我的角色");
  assert.ok(req.inputText.includes("账本藏在灯塔地窖"), "包含 rai 已知事实 f1");
  assert.ok(req.inputText.includes("失踪的账本") && req.inputText.includes("谁换了地窖的锁"), "包含未结线索标题");
  assert.ok(req.inputText.includes("我") || req.inputText.includes("雷伊") || req.inputText.includes("雾"), "包含公开回合正文");
  for (const hidden of ["钥匙是钟楼的", "门锁被换过", "钥匙却在钟楼", "塞拉斯说第二天早上才发现新划痕", "中立场摘要（第三方）", "中立章摘要（第三方）"]) assert.ok(!req.inputText.includes(hidden), "回顾素材不得包含隐藏事实 / 线索备注 / 第三方摘要：" + hidden);
});

test("M3-7 ③ 场末回顾 + 重生成 + 编辑：来源区间与 M2 场摘要一致；重生成覆盖文本但保持区间；编辑保存保留来源；校验空 / 过长", async (t) => {
  const { db, server, call } = await boot(); cleanup(t, server, db as never);
  await call("PATCH", "/api/scripts/demo-wuhang", { playerCharacterId: "rai", mode: "immersive" });
  assert.equal((await call("POST", "/api/scripts/demo-wuhang/scenes/s1/end", { decisions: [] })).status, 200);
  const snap1 = (await call("GET", "/api/scripts/demo-wuhang")).json; const s1 = snap1.scenes.find((s: any) => s.id === "s1");
  calls.length = 0;
  const r1 = await call("POST", "/api/scripts/demo-wuhang/scenes/s1/recap", {});
  assert.equal(r1.status, 200, r1.text);
  assert.equal(r1.json.meta.scope, "scene"); assert.equal(r1.json.meta.refId, "s1"); assert.equal(r1.json.meta.kind, "recap:rai");
  assert.equal(r1.json.meta.fromTurnId, s1.summaryMeta.fromTurnId); assert.equal(r1.json.meta.toTurnId, s1.summaryMeta.toTurnId); assert.equal(r1.json.meta.fromSeq, s1.summaryMeta.fromSeq); assert.equal(r1.json.meta.toSeq, s1.summaryMeta.toSeq);
  const sceneReq = calls.find(c => c.kind === "recap")!; assert.ok(sceneReq.title.includes("场末回顾") && sceneReq.inputText.includes("账本藏在灯塔地窖") && !sceneReq.inputText.includes("钥匙是钟楼的") && !sceneReq.inputText.includes("钥匙却在钟楼"));
  // 重生成覆盖文本但保持区间
  const r2 = await call("POST", "/api/scripts/demo-wuhang/scenes/s1/recap", {});
  assert.equal(r2.status, 200, r2.text); assert.notEqual(r2.json.text, r1.json.text, "重生成得到新文本");
  assert.equal(r2.json.meta.fromTurnId, r1.json.meta.fromTurnId); assert.equal(r2.json.meta.toTurnId, r1.json.meta.toTurnId); assert.equal(r2.json.meta.fromSeq, r1.json.meta.fromSeq); assert.equal(r2.json.meta.toSeq, r1.json.meta.toSeq);
  // 编辑保存（保留来源区间与模型）
  const edited = "你回想起旧码头那一夜，亲自问出了地窖锁的蹊跷，却还没弄清账本的去向。";
  const ed = await call("PATCH", "/api/scripts/demo-wuhang/scenes/s1/recap", { text: edited });
  assert.equal(ed.status, 200, ed.text); assert.equal(ed.json.text, edited);
  assert.equal(ed.json.meta.fromTurnId, r2.json.meta.fromTurnId); assert.equal(ed.json.meta.toSeq, r2.json.meta.toSeq); assert.equal(ed.json.meta.kind, "recap:rai");
  assert.equal((await call("GET", "/api/scripts/demo-wuhang")).json.scenes.find((s: any) => s.id === "s1").recap, edited);
  assert.equal((await call("PATCH", "/api/scripts/demo-wuhang/scenes/s1/recap", { text: "   " })).status, 400, "空文本拒绝");
  assert.equal((await call("PATCH", "/api/scripts/demo-wuhang/scenes/s1/recap", { text: "字".repeat(1801) })).status, 400, "过长拒绝");
  assert.equal((await call("PATCH", "/api/scripts/demo-wuhang/chapters/c1/recap", { text: "x" })).status, 404, "尚未生成章末回顾");
});

test("M3-7 ④ 按我的角色隔离：不同我的角色各自生成 / 查看自己的回顾（素材只用各自可知）；无我的角色不能生成且快照不返回；切回原角色旧回顾仍在", async (t) => {
  const { db, server, call } = await boot(); cleanup(t, server, db as never);
  await call("PATCH", "/api/scripts/demo-wuhang", { playerCharacterId: "rai", mode: "immersive" });
  await call("POST", "/api/scripts/demo-wuhang/scenes/s1/end", { decisions: [] });
  calls.length = 0;
  const raiRecap = await call("POST", "/api/scripts/demo-wuhang/chapters/c1/recap", {}); assert.equal(raiRecap.status, 200, raiRecap.text);
  const raiReq = calls.find(c => c.kind === "recap")!;
  assert.ok(raiReq.inputText.includes("账本藏在灯塔地窖")); assert.ok(!raiReq.inputText.includes("钥匙是钟楼的"), "rai 不知道 f2");
  // 切换我的角色为 mira
  assert.equal((await call("PATCH", "/api/scripts/demo-wuhang", { playerCharacterId: "mira" })).status, 200);
  const asMira = (await call("GET", "/api/scripts/demo-wuhang")).json.chapters.find((c: any) => c.id === "c1");
  assert.equal(asMira.recap, null, "mira 视角不显示 rai 的回顾"); assert.equal(asMira.recapMeta, null);
  assert.equal((await call("PATCH", "/api/scripts/demo-wuhang/chapters/c1/recap", { text: "x" })).status, 404, "mira 不能编辑 rai 的回顾");
  calls.length = 0;
  const miraRecap = await call("POST", "/api/scripts/demo-wuhang/chapters/c1/recap", {}); assert.equal(miraRecap.status, 200, miraRecap.text);
  assert.equal(miraRecap.json.meta.kind, "recap:mira", "按角色存储");
  const miraReq = calls.find(c => c.kind === "recap")!;
  assert.ok(miraReq.inputText.includes("钥匙是钟楼的"), "mira 已知 f2 可作素材"); assert.ok(!miraReq.inputText.includes("账本藏在灯塔地窖"), "mira 不知道 rai 的 f1");
  assert.ok(!miraReq.inputText.includes("钥匙却在钟楼") && !miraReq.inputText.includes("塞拉斯说第二天早上才发现新划痕"), "仍无线索备注");
  // 切回 rai：自己的回顾仍在且未被 mira 覆盖
  await call("PATCH", "/api/scripts/demo-wuhang", { playerCharacterId: "rai" });
  const backRai = (await call("GET", "/api/scripts/demo-wuhang")).json.chapters.find((c: any) => c.id === "c1");
  assert.equal(backRai.recap, raiRecap.json.text, "rai 的回顾保持原样"); assert.equal(backRai.recapMeta.kind, "recap:rai");
  // 取消我的角色：快照无回顾、不能生成
  assert.equal((await call("PATCH", "/api/scripts/demo-wuhang", { playerCharacterId: "" })).status, 200);
  const noRole = (await call("GET", "/api/scripts/demo-wuhang")).json.chapters.find((c: any) => c.id === "c1");
  assert.equal(noRole.recap, null, "无我的角色时快照不返回回顾"); assert.equal(noRole.recapMeta, null);
  assert.equal((await call("POST", "/api/scripts/demo-wuhang/chapters/c1/recap", {})).status, 400, "无我的角色不能生成回顾");
  assert.equal((await call("POST", "/api/scripts/demo-wuhang/scenes/s1/recap", {})).status, 400);
});
