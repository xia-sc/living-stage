// M1 收尾：模型引入场次人物/场末确认/重生成/CRUD/导入导出/可逆撤销（HTTP 集成）。
import test from "node:test";
import assert from "node:assert/strict";
import { openDatabase, Repo, seedDemo, createApp, runtimeScriptedAdapter } from "../packages/server/src/index.ts";
import type { Server } from "node:http";
import type { LLMAdapter } from "../packages/server/src/llm.ts";

function makeAdapter(stageText: string, ops: unknown[]): LLMAdapter {
  return {
    name: "closeout-test",
    async performStage() { return { blocks: [{ kind: "narration", text: stageText }] }; },
    async performScribe() { return { operations: ops }; },
  };
}

async function boot() {
  const db = openDatabase(":memory:"); const repo = new Repo(db); await seedDemo(repo);
  const queue: LLMAdapter[] = [];
  const server: Server = createApp(repo, { makeLlm: () => queue.shift() || runtimeScriptedAdapter() });
  await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
  const addr = server.address(); const port = typeof addr === "object" && addr ? addr.port : 0; const base = "http://127.0.0.1:" + port;
  const call = async (method: string, path: string, body?: unknown) => { const res = await fetch(base + path, { method, headers: body !== undefined ? { "Content-Type": "application/json" } : undefined, body: body !== undefined ? JSON.stringify(body) : undefined }); const text = await res.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* text */ } return { status: res.status, json, text }; };
  const snap = async () => (await call("GET", "/api/scripts/demo-wuhang")).json;
  return { db, repo, server, base, call, snap, queue };
}
function close(server: Server) { (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.(); return new Promise<void>(r => server.close(() => r())); }

test("M1 收尾 ① 模型引入场次人物：上限 3、唯一名、加入在场；场末预览与确认（提升/归档）", async () => {
  const { db, server, call, snap, queue } = await boot();
  queue.push(makeAdapter("船夫阿吉把缆绳系紧，说今晚的潮水不对。", [{ id: "i1", op: { op: "introduceCharacter", characterId: "bit-aji", name: "阿吉", role: "船夫", locationId: "dock" }, evidence: "今晚的潮水不对" }]));
  const t1 = await call("POST", "/api/scripts/demo-wuhang/turns", { sceneId: "s1", speaker: "director", input: "引入船夫阿吉" });
  assert.equal(t1.status, 200, JSON.stringify(t1.json)); assert.equal(t1.json.status, "ok", JSON.stringify(t1.json.errors));
  queue.push(makeAdapter("一个自称阿福的船夫说，他愿意渡人过海。", [{ id: "i2", op: { op: "introduceCharacter", characterId: "bit-afu", name: "阿福", role: "船夫", locationId: "dock", purpose: "渡人过海" }, evidence: "愿意渡人过海" }]));
  const t2 = await call("POST", "/api/scripts/demo-wuhang/turns", { sceneId: "s1", speaker: "director", input: "引入船夫阿福" });
  assert.equal(t2.json.status, "ok", JSON.stringify(t2.json.errors));
  let s = await snap();
  const aji = s.characters.find((c: any) => c.id === "bit-aji");
  assert.equal(aji.tier, "bit"); assert.equal(aji.scope, "scene"); assert.equal(aji.scopeRef, "s1"); assert.equal(aji.lifecycle, "active"); assert.equal(aji.state.locationId, "dock");
  assert.ok(s.scenes.find((x: any) => x.id === "s1").cast.includes("bit-aji"));
  assert.ok(s.characters.find((c: any) => c.id === "bit-afu").state.goals.includes("渡人过海"));
  // 第三个新名额被上限拒绝（演示种子已有老周 bit；每场最多 3 个场次人物）
  queue.push(makeAdapter("码头边又来了一个叫阿禄的人，说要找活计。", [{ id: "i3", op: { op: "introduceCharacter", characterId: "bit-alu", name: "阿禄", role: "闲汉", locationId: "dock" }, evidence: "要找活计" }]));
  const t3 = await call("POST", "/api/scripts/demo-wuhang/turns", { sceneId: "s1", speaker: "director", input: "再引入一个" });
  assert.equal(t3.json.status, "state-rejected"); assert.ok(t3.json.errors.some((e: any) => e.code === "introduce-limit"));
  // 重复名字被拒
  queue.push(makeAdapter("又来了一个阿福，自称也是船夫。", [{ id: "i4", op: { op: "introduceCharacter", characterId: "bit-afu2", name: "阿福", role: "船夫", locationId: "dock" }, evidence: "自称也是船夫" }]));
  const t4 = await call("POST", "/api/scripts/demo-wuhang/turns", { sceneId: "s1", speaker: "director", input: "又一个阿福" });
  assert.equal(t4.json.status, "state-rejected"); assert.ok(t4.json.errors.some((e: any) => e.code === "duplicate-character"));
  s = await snap(); assert.ok(!s.characters.some((c: any) => c.id === "bit-alu" || c.id === "bit-afu2"));
  // 场末预览：阿吉/阿福是候选；阿吉无目标→archive，阿福有目标→promote
  const pv = await call("GET", "/api/scripts/demo-wuhang/scenes/s1/end-preview");
  assert.equal(pv.status, 200);
  const cands = pv.json.candidates.map((c: any) => c.id).sort(); assert.deepEqual(cands, ["bit-afu", "bit-aji"]);
  assert.equal(pv.json.candidates.find((c: any) => c.id === "bit-afu").suggestion, "promote");
  assert.equal(pv.json.candidates.find((c: any) => c.id === "bit-aji").suggestion, "archive");
  // 用户确认：提升阿福为章节人物，归档阿吉（用户可选择覆盖建议）
  const end = await call("POST", "/api/scripts/demo-wuhang/scenes/s1/end", { decisions: [{ characterId: "bit-afu", action: "promote" }, { characterId: "bit-aji", action: "archive" }] });
  assert.equal(end.status, 200, JSON.stringify(end.json)); assert.equal(end.json.scene.state, "done");
  s = await snap();
  const afu = s.characters.find((c: any) => c.id === "bit-afu"); assert.equal(afu.tier, "arc"); assert.equal(afu.scope, "chapter"); assert.equal(afu.lifecycle, "active");
  assert.equal(s.characters.find((c: any) => c.id === "bit-aji").lifecycle, "archived");
  assert.ok(!s.scenes.find((x: any) => x.id === "s1").cast.includes("bit-aji"));
  // 已结束本场不能再发回合或重生成
  const t5 = await call("POST", "/api/scripts/demo-wuhang/turns", { sceneId: "s1", speaker: "director", input: "还想继续" });
  assert.equal(t5.status, 400); assert.match(t5.json.error, /已结束/);
  await close(server); db.close();
});

test("M1 收尾 ② 重生成上回合：旧回合 replaced、状态回滚重算、新回合追加；非最新回合被拒", async () => {
  const { db, server, call, snap, queue } = await boot();
  const s0 = await snap();
  assert.equal(s0.characters.find((c: any) => c.id === "rai").state.mood, "紧张");
  const turns0 = s0.turns;
  const old = turns0[turns0.length - 1];
  const notLatest = await call("POST", "/api/scripts/demo-wuhang/turns/" + turns0[0].id + "/retry", {});
  assert.equal(notLatest.status, 400);
  queue.push(makeAdapter("雾更浓了，码头的木板在脚下发潮。", []));
  const r = await call("POST", "/api/scripts/demo-wuhang/turns/" + old.id + "/retry", { input: "重生成：雾更浓了。" });
  assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(r.json.status, "ok");
  const s1 = await snap();
  assert.equal(s1.turns.length, 3);
  assert.equal(s1.turns.find((t: any) => t.id === old.id).stateResult.status, "replaced");
  assert.equal(s1.turns[2].input, "重生成：雾更浓了。"); assert.equal(s1.turns[2].stateResult.status, "ok");
  assert.equal(s1.characters.find((c: any) => c.id === "rai").state.mood, "警觉", "重生成前应回滚旧回合状态");
  assert.equal(s1.characters.find((c: any) => c.id === "mira").state.mood, "平静");
  assert.equal(s1.characters.find((c: any) => c.id === "sela").state.mood, "惊惧", "第一回合的状态应保留");
  await close(server); db.close();
});

test("M1 收尾 ③ CRUD：章/场/地点/设定/线索/事实 + 新地点可移动 + addFact/learnFact 可逆", async () => {
  const { db, server, call, snap } = await boot();
  // 剧本信息
  const up = await call("PATCH", "/api/scripts/demo-wuhang", { title: "雾港谜案·修订", style: "更冷峻" });
  assert.equal(up.status, 200); assert.equal(up.json.script.title, "雾港谜案·修订");
  // 章
  const ch = await call("POST", "/api/scripts/demo-wuhang/chapters", { title: "第三章 · 残灯", goal: "找到灯芯" });
  assert.equal(ch.status, 201); const chId = ch.json.chapter.id;
  const chp = await call("PATCH", "/api/scripts/demo-wuhang/chapters/" + chId, { title: "第三章 · 残灯（改）" }); assert.equal(chp.json.chapter.title, "第三章 · 残灯（改）");
  const chDelBad = await call("DELETE", "/api/scripts/demo-wuhang/chapters/c1"); assert.equal(chDelBad.status, 400);
  const chDel = await call("DELETE", "/api/scripts/demo-wuhang/chapters/" + chId); assert.equal(chDel.status, 200);
  // 场
  const sc = await call("POST", "/api/scripts/demo-wuhang/scenes", { chapterId: "c2", title: "潮声里", locationId: "dock" });
  assert.equal(sc.status, 201); const scId = sc.json.scene.id;
  const scp = await call("PATCH", "/api/scripts/demo-wuhang/scenes/" + scId, { title: "潮声里（改）", mood: "不安" }); assert.equal(scp.json.scene.title, "潮声里（改）");
  const scDelBad = await call("DELETE", "/api/scripts/demo-wuhang/scenes/s1"); assert.equal(scDelBad.status, 400);
  const scDel = await call("DELETE", "/api/scripts/demo-wuhang/scenes/" + scId); assert.equal(scDel.status, 200);
  // 地点 + addLocation 状态操作 + 移动到新地点
  const loc = await call("POST", "/api/scripts/demo-wuhang/locations", { name: "钟楼", description: "海雾里的旧钟楼" });
  assert.equal(loc.status, 201, JSON.stringify(loc.json)); const locId = loc.json.location.id;
  const locp = await call("PATCH", "/api/scripts/demo-wuhang/locations/" + locId, { name: "旧钟楼" }); assert.equal(locp.json.location.name, "旧钟楼");
  const mv = await call("POST", "/api/scripts/demo-wuhang/ops", { sceneId: "s1", ops: [{ id: "mv", op: { op: "move", characterId: "rai", toLocationId: locId } }] });
  assert.equal(mv.status, 200, JSON.stringify(mv.json));
  let s = await snap(); assert.equal(s.characters.find((c: any) => c.id === "rai").state.locationId, locId);
  // 设定
  const lo = await call("POST", "/api/scripts/demo-wuhang/lore", { title: "潮汐表", content: "退潮时礁石下露出旧航道。", keys: "潮汐, 航道" });
  assert.equal(lo.status, 201); const loId = lo.json.lore.id;
  const lop = await call("PATCH", "/api/scripts/demo-wuhang/lore/" + loId, { constant: true }); assert.equal(lop.json.lore.constant, true);
  const lod = await call("DELETE", "/api/scripts/demo-wuhang/lore/" + loId); assert.equal(lod.status, 200);
  // 线索
  const th = await call("POST", "/api/scripts/demo-wuhang/threads", { title: "钟楼的钟声", note: "子夜会响" });
  assert.equal(th.status, 201, JSON.stringify(th.json)); const thId = th.json.thread.id;
  const thp = await call("PATCH", "/api/scripts/demo-wuhang/threads/" + thId, { status: "advanced", note: "昨夜响了两声", title: "钟楼的钟声（改）" });
  assert.equal(thp.status, 200, JSON.stringify(thp.json));
  s = await snap(); const thN = s.threads.find((x: any) => x.id === thId); assert.equal(thN.title, "钟楼的钟声（改）"); assert.equal(thN.status, "advanced"); assert.equal(thN.note, "昨夜响了两声");
  // 事实
  const fa = await call("POST", "/api/scripts/demo-wuhang/facts", { content: "钟楼里藏着第二本账", certainty: 0.6 });
  assert.equal(fa.status, 201, JSON.stringify(fa.json)); const fId = fa.json.fact.id;
  const fap = await call("PATCH", "/api/scripts/demo-wuhang/facts/" + fId, { content: "钟楼里藏着第二本账（修订）", certainty: 0.7 });
  assert.equal(fap.status, 200); s = await snap(); assert.equal(s.facts.find((x: any) => x.id === fId).content, "钟楼里藏着第二本账（修订）");
  // addFact + learnFact 同事件，再逆序撤销两条：事实删除且角色不再知道
  const op = await call("POST", "/api/scripts/demo-wuhang/ops", { sceneId: "s1", ops: [{ id: "f-new", op: { op: "addFact", factId: "f-tmp", content: "临时事实", certainty: 0.5 } }, { id: "l-new", op: { op: "learnFact", characterId: "rai", factId: "f-tmp" } }] });
  assert.equal(op.status, 200, JSON.stringify(op.json)); const seq = op.json.event.seq;
  s = await snap(); assert.ok(s.facts.some((x: any) => x.id === "f-tmp")); assert.ok(s.characters.find((c: any) => c.id === "rai").state.knows.includes("f-tmp"));
  const rev1 = await call("POST", "/api/scripts/demo-wuhang/events/" + seq + "/ops/1/revert"); assert.equal(rev1.status, 200, JSON.stringify(rev1.json));
  const rev0 = await call("POST", "/api/scripts/demo-wuhang/events/" + seq + "/ops/0/revert"); assert.equal(rev0.status, 200, JSON.stringify(rev0.json));
  s = await snap(); assert.ok(!s.facts.some((x: any) => x.id === "f-tmp")); assert.ok(!s.characters.find((c: any) => c.id === "rai").state.knows.includes("f-tmp"));
  // 新增场次人物未显式传 scopeRef 时，默认归属当前场，场末预览能查到
  const ac = await call("POST", "/api/scripts/demo-wuhang/characters", { name: "阿吉", role: "船夫", tier: "bit", purpose: "渡人", sceneId: "s1" });
  assert.equal(ac.status, 201, JSON.stringify(ac.json)); assert.equal(ac.json.character.tier, "bit"); assert.equal(ac.json.character.scopeRef, "s1");
  const pv2 = await call("GET", "/api/scripts/demo-wuhang/scenes/s1/end-preview");
  assert.ok(pv2.json.candidates.some((c: any) => c.id === ac.json.character.id), "场末预览应包含新增场次人物");
  await close(server); db.close();
});

test("M1 收尾 ④ 空白剧本、世界书 JSON 导入、剧本包导出、事件详情", async () => {
  const { db, server, call } = await boot();
  // 空白剧本
  const created = await call("POST", "/api/scripts", { title: "新剧场", template: "blank" });
  assert.equal(created.status, 201, JSON.stringify(created.json)); const nid = created.json.scriptId;
  const list = await call("GET", "/api/scripts"); assert.equal(list.json.scripts.length, 2);
  const ns = await call("GET", "/api/scripts/" + nid);
  assert.equal(ns.json.chapters.length, 1); assert.equal(ns.json.scenes.length, 1); assert.equal(ns.json.characters.length, 0);
  // 世界书 JSON 导入（公开格式：{entries:{...}}）
  const wb = { entries: { "0": { key: ["潮汐", "雾"], keysecondary: [], content: "退潮时礁石下露出旧航道。", comment: "旧港潮汐", enabled: true, constant: false }, "1": { key: ["x"], content: "", comment: "空条目", enabled: true }, "2": { key: ["y"], content: "停用", enabled: false } } };
  const imp = await call("POST", "/api/scripts/demo-wuhang/import/worldbook", { data: wb });
  assert.equal(imp.status, 201, JSON.stringify(imp.json)); assert.equal(imp.json.loreCount, 1);
  const s = await call("GET", "/api/scripts/demo-wuhang");
  const added = s.json.lore.find((l: any) => l.title === "旧港潮汐"); assert.ok(added); assert.ok(added.keys.includes("潮汐"));
  // 事件详情（含操作与证据）
  const ev = await call("GET", "/api/scripts/demo-wuhang/events");
  assert.equal(ev.status, 200); assert.ok(ev.json.events.length >= 2); assert.ok(Array.isArray(ev.json.events[0].operations)); assert.ok(ev.json.events[0].operations.length > 0);
  // 剧本包导出
  const ex = await call("GET", "/api/scripts/demo-wuhang/export");
  assert.equal(ex.status, 200); assert.equal(ex.json.format, "living-stage-script"); assert.equal(ex.json.version, 1);
  assert.equal(ex.json.script.title, "雾港谜案"); assert.ok(Array.isArray(ex.json.turns) && ex.json.turns.length === 2); assert.ok(Array.isArray(ex.json.events)); assert.ok(Array.isArray(ex.json.characters));
  await close(server); db.close();
});
