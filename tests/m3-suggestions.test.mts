// M3-3 建议 3：每轮「轮到你了」+ 可点选行动建议（独立调用；不写库；不影响正回合）。
import test from "node:test";
import assert from "node:assert/strict";
import { openDatabase, Repo, seedDemo, createApp, runtimeScriptedAdapter, buildSuggestionPrompt, parseSuggestionOptions } from "../packages/server/src/index.ts";
import type { LLMAdapter, SuggestionRequest } from "../packages/server/src/llm.ts";
import type { Server } from "node:http";

async function boot(makeLlm: () => LLMAdapter = () => runtimeScriptedAdapter()) {
  const db = openDatabase(":memory:"); const repo = new Repo(db); await seedDemo(repo);
  const server: Server = createApp(repo, { makeLlm });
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

const req: SuggestionRequest = {
  script: { id: "s", title: "雾港谜案", premise: "海港谜案", style: "冷峻", narratorTone: "克制", rules: [], mode: "immersive", playerCharacterId: "rai" } as never,
  scene: { id: "s1", scriptId: "s", chapterId: "c1", title: "旧码头", locationId: "dock", time: "深夜", mood: "潮冷", goal: "接近灯塔", entryCondition: "", exitCondition: "", cast: ["rai", "mira"], ensemble: [], state: "open", summary: "", order: 0 } as never,
  playerName: "雷伊", playerGoals: ["查清灯塔账本"], playerInventory: ["黄铜钥匙"], knownFacts: ["账本藏在灯塔地窖"], openThreads: ["失踪的账本"], castNames: ["雷伊", "米拉"],
  recent: [{ index: 1, input: "我举起提灯", text: "（旁白）雾很浓。" }],
};

test("M3-3 ① 行动建议提示词：只含玩家可知信息，约束 2–3 个带代价、不得代玩家决定的行动方向", () => {
  const p = buildSuggestionPrompt(req);
  assert.ok(p.system.includes("2–3"), "提示词要求 2–3 个选项");
  assert.ok(p.system.includes("代价或风险"), "每个选项要有代价 / 风险");
  assert.ok(p.system.includes("不得替玩家角色做决定") && p.system.includes("不得预先写好 ta 的台词"), "约束不得代玩家决定或写台词");
  assert.ok(p.system.includes("{\"options\"") && p.system.includes("\"text\"") && p.system.includes("\"cost\""), "规定 JSON options text/cost");
  assert.ok(p.user.includes("【你的角色】雷伊") && p.user.includes("查清灯塔账本"));
  assert.ok(p.user.includes("【当前场景】旧码头") && p.user.includes("接近灯塔"));
  assert.ok(p.user.includes("【你已知的事实】账本藏在灯塔地窖"), "只给已知事实");
  assert.ok(p.user.includes("【未结线索】失踪的账本"), "只给线索标题");
  assert.ok(p.user.includes("我举起提灯") && p.user.includes("雾很浓"), "含最近回合输入与正文");
  assert.ok(!p.user.includes("钥匙却是钟楼") && !p.user.includes("门锁被换过"), "提示词里没有未给出的隐藏真相");
});

test("M3-3 ② 建议解析：2–3 条合法选项（text 非空、长度受限、忽略多余和非法项）；可用 markdown 包围的 JSON", () => {
  const two = parseSuggestionOptions(JSON.stringify({ options: [{ text: "观察码头", cost: "会被人注意" }, { text: "追问米拉" }] }));
  assert.equal(two?.length, 2); assert.equal(two![0]!.cost, "会被人注意"); assert.equal(two![1]!.cost, undefined);
  const three = parseSuggestionOptions("```json\n{\"options\":[{\"text\":\"A\",\"cost\":\"a\"},{\"text\":\"B\",\"cost\":\"b\"},{\"text\":\"C\",\"cost\":\"c\"}]}\n```");
  assert.deepEqual(three?.map(o => o.text), ["A", "B", "C"], "容忍 markdown 代码块");
  assert.equal(parseSuggestionOptions(JSON.stringify({ options: [{ text: "A" }, { text: "B" }, { text: "C" }, { text: "D" }] }))?.length, 3, "最多保留 3 条");
  assert.equal(parseSuggestionOptions(JSON.stringify({ options: [{ text: "只有一条" }] })), null, "少于 2 条视为失败");
  assert.equal(parseSuggestionOptions("not json"), null); assert.equal(parseSuggestionOptions(JSON.stringify({ options: [] })), null);
  assert.deepEqual(parseSuggestionOptions(JSON.stringify({ options: [{ text: "  " }, { text: "A" }, { text: "B" }] }))?.map(o => o.text), ["A", "B"], "空 text 项被剔除");
  assert.equal(parseSuggestionOptions(JSON.stringify({ options: [{ text: "x".repeat(81) }, { text: "B" }] })), null, "过长 text 项被剔除后不足 2 条");
  assert.equal(parseSuggestionOptions(JSON.stringify({ options: [{ text: "A", cost: "c".repeat(61) }, { text: "B" }] })), null, "过长 cost 项被剔除");
});

test("M3-3 ③ HTTP 行动建议：需要我的角色；只基于最新回合与玩家可知信息；不写库、不产生事件", async (t) => {
  const captured: SuggestionRequest[] = [];
  const adapter: LLMAdapter = {
    name: "capture",
    async performStage() { return { blocks: [{ kind: "narration", text: "雾更浓了。" }] }; },
    async performScribe() { return { operations: [] }; },
    async performSuggestions(r) { captured.push(r); return { options: [{ text: "观察码头", cost: "可能被人发现" }, { text: "追问米拉", cost: "可能得到假话" }] }; },
  };
  const { db, server, call } = await boot(() => adapter); cleanup(t, server, db as never);
  const noChar = await call("POST", "/api/scripts/demo-wuhang/suggestions", { sceneId: "s1" });
  assert.equal(noChar.status, 400, noChar.text);
  assert.equal((await call("PATCH", "/api/scripts/demo-wuhang", { playerCharacterId: "rai", mode: "immersive" })).status, 200);
  const snap0 = (await call("GET", "/api/scripts/demo-wuhang")).json;
  const latest = snap0.turns[snap0.turns.length - 1];
  const ok = await call("POST", "/api/scripts/demo-wuhang/suggestions", { sceneId: "s1", turnId: latest.id });
  assert.equal(ok.status, 200, ok.text);
  assert.deepEqual(ok.json.options.map((o: any) => o.text), ["观察码头", "追问米拉"], "返回适配器的 2 条选项（含 cost）");
  assert.equal(ok.json.options[0].cost, "可能被人发现");
  assert.equal(captured.length, 1);
  const r = captured[0]!;
  assert.equal(r.playerName, "雷伊");
  assert.deepEqual(r.knownFacts, ["账本藏在灯塔地窖"], "只包含我的角色 knows 的事实");
  assert.deepEqual(r.openThreads, ["失踪的账本", "谁换了地窖的锁"], "只给线索标题");
  assert.deepEqual(r.castNames, ["雷伊", "米拉", "塞拉斯"]);
  assert.ok(r.recent.length >= 1 && r.recent[r.recent.length - 1]!.index === latest.index, "recent 以最新回合结尾");
  const fullPrompt = buildSuggestionPrompt(r);
  for (const hidden of ["钥匙是钟楼的", "门锁被换过", "钥匙却在钟楼", "塞拉斯说第二天早上才发现新划痕"]) assert.ok(!fullPrompt.user.includes(hidden), "行动建议提示不得包含未公开信息：" + hidden);
  assert.ok(fullPrompt.user.includes("账本藏在灯塔地窖"));
  const snap1 = (await call("GET", "/api/scripts/demo-wuhang")).json;
  assert.equal(snap1.turns.length, snap0.turns.length, "行动建议不新增回合");
  assert.deepEqual(snap1.events, snap0.events, "行动建议不写事件");
  assert.deepEqual(snap1.facts, snap0.facts, "行动建议不改事实");
  assert.equal(snap1.turns[snap1.turns.length - 1].id, latest.id);
  // 非最新回合 / 非当前场 → 409
  const stale = snap0.turns[0].id;
  const staleRes = await call("POST", "/api/scripts/demo-wuhang/suggestions", { sceneId: "s1", turnId: stale });
  assert.equal(staleRes.status, 409, staleRes.text);
  const sceneMismatch = await call("POST", "/api/scripts/demo-wuhang/suggestions", { sceneId: "s2" });
  assert.equal(sceneMismatch.status, 409, sceneMismatch.text);
  // 缺场次 / 场次不存在
  assert.equal((await call("POST", "/api/scripts/demo-wuhang/suggestions", {})).status, 404);
  assert.equal((await call("POST", "/api/scripts/demo-wuhang/suggestions", { sceneId: "nope" })).status, 404);
  // 运行时脚本化适配器也能给默认选项
  const rt = await call("POST", "/api/scripts/demo-wuhang/suggestions", { sceneId: "s1" });
  assert.equal(rt.status, 200); assert.ok(rt.json.options.length === 2);
});

test("M3-3 ④ 建议生成失败 502 不影响正回合与后续回合（正回合照常落库；失败仅建议无返回）", async (t) => {
  let failSuggest = false;
  const adapter: LLMAdapter = {
    name: "flaky",
    async performStage() { return { blocks: [{ kind: "dialogue", characterId: "mira", text: "雾里有动静。" }] }; },
    async performScribe() { return { operations: [] }; },
    async performSuggestions() { if (failSuggest) throw new Error("summarizer down"); return { options: [{ text: "观察码头", cost: "费时间" }, { text: "追问米拉", cost: "有风险" }] }; },
  };
  const { db, server, call } = await boot(() => adapter); cleanup(t, server, db as never);
  assert.equal((await call("PATCH", "/api/scripts/demo-wuhang", { playerCharacterId: "rai", mode: "immersive" })).status, 200);
  const before = (await call("GET", "/api/scripts/demo-wuhang")).json;
  const turn = await call("POST", "/api/scripts/demo-wuhang/turns", { sceneId: "s1", speaker: "rai", input: "我举起提灯。", view: "player" });
  assert.equal(turn.status, 200, turn.text); assert.equal(turn.json.status, "ok", JSON.stringify(turn.json.errors));
  const mid = (await call("GET", "/api/scripts/demo-wuhang")).json;
  assert.equal(mid.turns.length, before.turns.length + 1, "正回合已落库");
  failSuggest = true;
  const bad = await call("POST", "/api/scripts/demo-wuhang/suggestions", { sceneId: "s1", turnId: turn.json.turn.id });
  assert.equal(bad.status, 502, bad.text);
  assert.ok(String(bad.json.error).includes("行动建议生成失败"), bad.json.error);
  const afterBad = (await call("GET", "/api/scripts/demo-wuhang")).json;
  assert.deepEqual(afterBad.turns, mid.turns, "建议失败不改正回合");
  assert.deepEqual(afterBad.events, mid.events, "建议失败不改事件");
  failSuggest = false;
  const good = await call("POST", "/api/scripts/demo-wuhang/suggestions", { sceneId: "s1", turnId: turn.json.turn.id });
  assert.equal(good.status, 200, good.text); assert.equal(good.json.options.length, 2);
  const next = await call("POST", "/api/scripts/demo-wuhang/turns", { sceneId: "s1", speaker: "director", input: "旁白推进。" });
  assert.equal(next.status, 200, next.text); assert.equal(next.json.status, "ok", JSON.stringify(next.json.errors));
  assert.equal((await call("GET", "/api/scripts/demo-wuhang")).json.turns.length, before.turns.length + 2, "建议失败后仍可继续正常回合");
});
