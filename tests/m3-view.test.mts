// M3 建议 1：我的视角 / 导演视角——纯过滤、主演出提示词约束、回合 view 透传，以及快照保持全量。
import test from "node:test";
import assert from "node:assert/strict";
import { openDatabase, Repo, seedDemo, createApp, runtimeScriptedAdapter } from "../packages/server/src/index.ts";
import { defaultViewMode, resolvePlayerView, usablePlayerId, visibleFactsForView, visibleThreadsForView, visibleOthersForView, visibleDiffRows, relationshipsForView } from "../packages/web/src/view.ts";
import { buildStagePrompt } from "../packages/server/src/llm.ts";
import { applyOperations, emptyState, diffOperations, initCharacter } from "../packages/engine/src/state.ts";
import type { Server } from "node:http";

const chars = (knows: Record<string, string[]>) => Object.fromEntries(Object.entries(knows).map(([id, ks]) => [id, initCharacter(id, { knows: ks })]));
const fact = (id: string, content: string) => ({ id, scriptId: "s", content, certainty: 1, knownBy: [] }) as never;
const thread = (id: string, note: string) => ({ id, scriptId: "s", title: "线索 " + id, status: "open", note, relatedCharacters: [] }) as never;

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

test("M3-1 ① 视角默认与回退：导演剧本默认全知；沉浸剧本有可用我的角色才默认我的视角；无我的角色回退导演视角", () => {
  const people = [{ id: "rai" }, { id: "mira" }];
  assert.equal(defaultViewMode({ mode: "director", playerCharacterId: "rai" }, people), "director", "导演剧本默认导演视角");
  assert.equal(defaultViewMode({ mode: "immersive", playerCharacterId: "rai" }, people), "player", "沉浸 + 我的角色 → 我的视角");
  assert.equal(defaultViewMode({ mode: "immersive", playerCharacterId: "" }, people), "director", "沉浸但未设我的角色 → 导演视角");
  assert.equal(defaultViewMode({ mode: "immersive", playerCharacterId: "ghost" }, people), "director", "我的角色不存在 → 导演视角");
  assert.equal(usablePlayerId({ playerCharacterId: "ghost" }, people), "");
  assert.equal(resolvePlayerView("player", { playerCharacterId: "ghost" }, people), false, "我的视角选择但无效角色 → 回退");
  assert.equal(resolvePlayerView("player", { playerCharacterId: "rai" }, people), true);
  assert.equal(resolvePlayerView("director", { playerCharacterId: "rai" }, people), false, "导演视角下全知");
});

test("M3-1 ② 右栏过滤：我的视角只显示已知事实、隐藏线索备注与计划中人物；导演视角原样", () => {
  const facts = [fact("f1", "公开事实"), fact("f2", "未公开真相")];
  const threads = [thread("t1", "账本藏在灯塔地窖"), thread("t2", "塞拉斯第二天早上才发现")];
  const others = [{ id: "lao", lifecycle: "archived" }, { id: "wei", lifecycle: "planned" }, { id: "mor", lifecycle: "active" }];
  const allChars = chars({ rai: ["f1"], mira: ["f2"] });
  const pv = visibleFactsForView(facts, true, "rai", Object.entries(allChars).map(([id, state]) => ({ id, state })));
  assert.deepEqual(pv.map(f => f.id), ["f1"], "我的视角只显示 rai 已知的 f1");
  assert.deepEqual(visibleFactsForView(facts, false, "rai", Object.entries(allChars).map(([id, state]) => ({ id, state }))).map(f => f.id), ["f1", "f2"], "导演视角全量");
  const tv = visibleThreadsForView(threads, true);
  assert.equal(tv.length, 2, "线索标题与状态仍可见"); assert.ok(tv.every(t => !t.note), "我的视角隐藏全部线索备注");
  assert.equal(visibleThreadsForView(threads, false)[0]!.note, "账本藏在灯塔地窖", "导演视角保留线索备注");
  assert.deepEqual(visibleOthersForView(others, true).map(c => c.id), ["lao", "mor"], "我的视角隐藏计划中人物");
  assert.equal(visibleOthersForView(others, false).length, 3, "导演视角保留计划中人物");
  const rels = [{ target: "rai", trust: -10 }, { target: "mira", trust: 30 }];
  assert.equal(relationshipsForView(rels, true, false, "rai").length, 1, "他人卡只显示对你的关系");
  assert.equal(relationshipsForView(rels, true, false, "rai")[0]!.target, "rai");
  assert.equal(relationshipsForView(rels, true, true, "rai").length, 2, "我的角色卡保留全部关系");
  assert.equal(relationshipsForView(rels, false, false, "rai").length, 2, "导演视角原样");
});

test("M3-1 ③ 状态变化过滤与关系目标：我的视角只留我的变化与对我的关系变化，并保留原始下标供撤销", () => {
  const diff: any[] = [
    { seq: 1, op: "0", characterId: "rai", kind: "setMood", before: "警觉", after: "愤怒" },
    { seq: 1, op: "1", characterId: "mira", kind: "setMood", before: "平静", after: "紧张" },
    { seq: 1, op: "2", characterId: "sela", targetId: "rai", kind: "setRelationship", before: null, after: "wary · 信任 -10" },
    { seq: 1, op: "3", characterId: "sela", targetId: "mira", kind: "setRelationship", before: null, after: "friendly · 信任 20" },
    { seq: 1, op: "4", characterId: "rai", kind: "learnFact", before: ["f1"], after: ["f1", "f2"] },
    { seq: 1, op: "5", characterId: "mira", kind: "learnFact", before: [], after: ["f3"] },
    { seq: 1, op: "6", kind: "addFact", before: null, after: { content: "秘密" } },
    { seq: 1, op: "7", kind: "advanceThread", before: "open", after: "advanced" },
  ];
  const rows = visibleDiffRows(diff, true, "rai");
  assert.deepEqual(rows.map(r => r.index), [0, 2, 4], "仅保留我的情绪 / 他人对我的关系 / 我得知事实，原始下标不变");
  const all = visibleDiffRows(diff, false, "rai"); assert.equal(all.length, diff.length, "导演视角全量");
  assert.deepEqual(visibleDiffRows(diff, true, ""), [], "没有我的角色时我的视角不显示状态变化");
  const before = emptyState(); before.characters["sela"] = initCharacter("sela", undefined); before.characters["rai"] = initCharacter("rai", undefined);
  const ops: any[] = [{ op: { op: "setRelationship", characterId: "sela", targetId: "rai", stance: "wary", trust: -10 } }];
  const after = applyOperations(before, ops, 2);
  const out = diffOperations(before, after, ops, 2);
  assert.equal(out.length, 1); assert.equal(out[0]!.targetId, "rai", "关系 diff 记录 targetId"); assert.equal(out[0]!.characterId, "sela");
  assert.equal(visibleDiffRows(out, true, "rai").length, 1, "他人的关系变化若指向我也可在我的视角显示");
  assert.equal(visibleDiffRows(out, true, "mira").length, 0, "不指向我的关系变化在我的视角隐藏");
});

test("M3-1 ④ 主演出提示词：只有我的角色 + 我的视角同时成立才追加「不主动剧透」约束", () => {
  const script: any = { id: "demo-wuhang", title: "雾港谜案", premise: "p", mode: "immersive", playerCharacterId: "rai", style: "s", narratorTone: "t", rules: [] };
  const scene: any = { id: "s1", scriptId: "demo-wuhang", chapterId: "c1", title: "旧码头", locationId: "dock", time: "深夜", mood: "潮冷", goal: "", entryCondition: "", exitCondition: "", cast: ["rai", "mira"], ensemble: [], state: "open", summary: "", order: 0 };
  const base: any = { script, scene, systemText: "SYS", userInput: "看看四周。", speaker: "director", cast: ["rai", "mira"], characterNames: { rai: "雷伊", mira: "米拉" } };
  const pv = buildStagePrompt({ ...base, playerId: "rai", playerView: true });
  assert.ok(pv.system.includes("【我的视角】"), "我的视角应包含约束段");
  assert.ok(pv.system.includes("未公开信息") && pv.system.includes("不得") && pv.system.includes("主动揭示真相"), pv.system);
  assert.ok(pv.system.includes("雷伊"), "约束点名我的角色");
  const noView = buildStagePrompt({ ...base, playerId: "rai", playerView: false });
  assert.ok(!noView.system.includes("【我的视角】"), "导演视角不应加我的视角约束");
  const noPlayer = buildStagePrompt({ ...base, playerView: true });
  assert.ok(!noPlayer.system.includes("【我的视角】"), "没有我的角色不应加我的视角约束");
});

test("M3-1 ⑤ 回合请求 view：playerView 透传到主演出与回合 manifest；导演视角不带；快照 / 事实 / 线索仍全量（不防技术型剧透）", async (t) => {
  const { db, repo, server, call } = await boot(); cleanup(t, server, db as never);
  const before = (await call("GET", "/api/scripts/demo-wuhang")).json;
  assert.equal(before.facts.length, 3, "快照事实全量"); assert.ok(before.threads.some((x: any) => x.note.includes("灯塔地窖")), "快照线索备注全量");
  assert.ok(before.characters.some((c: any) => c.id === "wei" && c.lifecycle === "planned"), "快照人物全量");
  assert.equal((await call("PATCH", "/api/scripts/demo-wuhang", { playerCharacterId: "rai", mode: "immersive" })).status, 200);
  const r1 = await call("POST", "/api/scripts/demo-wuhang/turns", { sceneId: "s1", speaker: "director", input: "雷伊环顾码头。", view: "player" });
  assert.equal(r1.status, 200, r1.text); assert.equal(r1.json.status, "ok", JSON.stringify(r1.json.errors));
  assert.equal(r1.json.turn.manifest.playerView, true, "我的视角回合 manifest 记录 playerView=true");
  const r2 = await call("POST", "/api/scripts/demo-wuhang/turns", { sceneId: "s1", speaker: "director", input: "旁白推进。" });
  assert.equal(r2.status, 200, r2.text); assert.equal(r2.json.status, "ok", JSON.stringify(r2.json.errors));
  assert.equal(r2.json.turn.manifest.playerView, false, "导演视角 / 未传 view 默认 false");
  const after = (await call("GET", "/api/scripts/demo-wuhang")).json;
  assert.ok(after.turns.length === before.turns.length + 2, "两个回合都落库");
  assert.ok(after.events.length > before.events.length, "事件继续追加");
  assert.equal(after.facts.length, 3, "快照事实仍全量"); assert.ok(after.threads.some((x: any) => x.note.includes("灯塔地窖")), "快照线索备注仍全量");
  assert.ok(after.characters.some((c: any) => c.id === "wei" && c.lifecycle === "planned"), "快照人物仍全量");
  const evs = repo.listEvents(after.branchId); assert.ok(evs.length > 0);
});
