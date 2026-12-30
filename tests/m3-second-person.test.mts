// M3-2 建议 2：第二人称叙述提示词；状态变化 / 关系变化以「你」呈现并优先显示（保留原始操作序号）。
import test from "node:test";
import assert from "node:assert/strict";
import { openDatabase, Repo, seedDemo, createApp, runtimeScriptedAdapter, buildStagePrompt, demoInput } from "../packages/server/src/index.ts";
import { formatTrust, isPlayerRelatedDiff, parseRelationshipSide, prioritizeDiffRows, relationshipDiffParts } from "../packages/web/src/view.ts";
import type { Server } from "node:http";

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

test("M3-2 ① 第二人称提示词：仅当说者是我的角色时追加，导演 / 旁白 / 其他角色保持原样", () => {
  const d = demoInput();
  const base: any = { script: d.meta, scene: d.scenes![0]!, systemText: "SYS", userInput: "我推开灯塔的门，问：账本藏在哪里？", speaker: "rai", cast: ["rai", "mira", "sela"], characterNames: { rai: "雷伊", mira: "米拉", sela: "塞拉斯" }, playerId: "rai" };
  const mine = buildStagePrompt(base);
  assert.ok(mine.system.includes("【第二人称叙述】"), "说者是我的角色时追加第二人称规则");
  assert.ok(mine.system.includes("必须用「你」") && mine.system.includes("不要用「雷伊」或第三人称") , mine.system);
  assert.ok(mine.system.includes("不得替 ta 行动、决定或写 ta 的台词"), "仍不得代 ta 行动");
  assert.ok(!mine.system.includes("【我的视角】"), "未传 playerView 时不加我的视角约束");
  assert.ok(mine.user.startsWith("【用户以「雷伊」的身份输入】"), "用户身份前缀保持");
  const both = buildStagePrompt({ ...base, playerView: true });
  assert.ok(both.system.includes("【第二人称叙述】") && both.system.includes("【我的视角】"), "我的视角 + 我发言时两个约束都在");
  for (const speaker of ["director", "narrator", "mira"]) {
    const p = buildStagePrompt({ ...base, speaker, userInput: "让米拉注意那束光" });
    assert.ok(!p.system.includes("【第二人称叙述】"), speaker + " 为说者时不启用第二人称：" + p.system);
  }
  const noPlayer = buildStagePrompt({ ...base, playerId: undefined });
  assert.ok(!noPlayer.system.includes("【第二人称叙述】"), "没有我的角色时不启用第二人称");
});

test("M3-2 ② 状态变化：涉及『你』的项优先且关系用第二人称措辞；原始下标保留给撤销", () => {
  const diff: any[] = [
    { seq: 3, op: "0", characterId: "mira", kind: "setMood", before: "平静", after: "紧张" },
    { seq: 3, op: "1", characterId: "sela", targetId: "rai", kind: "setRelationship", before: "neutral · 信任 0", after: "wary · 信任 -10" },
    { seq: 3, op: "2", characterId: "rai", kind: "setMood", before: "警觉", after: "愤怒" },
    { seq: 3, op: "3", characterId: "rai", kind: "learnFact", before: ["f1"], after: ["f1", "f2"] },
    { seq: 3, op: "4", characterId: "sela", targetId: "mira", kind: "setRelationship", before: "neutral · 信任 0", after: "friendly · 信任 20" },
  ];
  const rows = diff.map((item, index) => ({ item, index }));
  const ordered = prioritizeDiffRows(rows, "rai");
  assert.deepEqual(ordered.map(r => r.index), [1, 2, 3, 0, 4], "涉及我的变化 / 对我的关系置顶，其余保持原序");
  assert.deepEqual(ordered.map(r => r.index).sort(), [0, 1, 2, 3, 4], "原始下标不丢失（撤销仍按原 op 序号）");
  assert.deepEqual(prioritizeDiffRows(rows, "").map(r => r.index), [0, 1, 2, 3, 4], "无我的角色时顺序不变");
  assert.equal(isPlayerRelatedDiff(diff[1], "rai"), true); assert.equal(isPlayerRelatedDiff(diff[4], "rai"), false);
  assert.equal(isPlayerRelatedDiff(diff[3], "rai"), true); assert.equal(isPlayerRelatedDiff(diff[0], "rai"), false);
  const nameOf = (id: string) => ({ rai: "雷伊", mira: "米拉", sela: "塞拉斯" } as Record<string, string>)[id] || id;
  const toMe = relationshipDiffParts(diff[1], "rai", nameOf)!;
  assert.equal(toMe.who, "塞拉斯"); assert.equal(toMe.targetLabel, "你");
  assert.equal(toMe.label, "对你的信任（neutral → wary）"); assert.equal(toMe.beforeTrust, "0"); assert.equal(toMe.afterTrust, "-10");
  const toMira = relationshipDiffParts(diff[4], "rai", nameOf)!;
  assert.equal(toMira.who, "塞拉斯"); assert.equal(toMira.label, "对米拉的信任（neutral → friendly）"); assert.equal(toMira.afterTrust, "+20");
  const mine = relationshipDiffParts({ ...diff[2], kind: "setRelationship", targetId: "mira", before: "friendly · 信任 10", after: "trusted · 信任 30" }, "rai", nameOf)!;
  assert.equal(mine.who, "你", "我的关系变化 who 用你"); assert.equal(mine.label, "对米拉的信任（friendly → trusted）"); assert.equal(mine.beforeTrust, "+10"); assert.equal(mine.afterTrust, "+30");
  assert.equal(relationshipDiffParts(diff[0], "rai", nameOf), null, "非关系变化不走关系文案");
  assert.equal(relationshipDiffParts({ ...diff[1], targetId: undefined }, "rai", nameOf), null, "缺 targetId 的旧关系 diff 退回通用展示");
  assert.equal(parseRelationshipSide("plain text"), null);
  assert.equal(formatTrust(0), "0"); assert.equal(formatTrust(-10), "-10"); assert.equal(formatTrust(5), "+5"); assert.equal(formatTrust(null), "—");
});

test("M3-2 ③ 回合 HTTP：说者是我的角色时 manifest.secondPerson=true；导演 / 其他角色说者为 false", async (t) => {
  const { db, repo, server, call } = await boot(); cleanup(t, server, db as never);
  assert.equal((await call("PATCH", "/api/scripts/demo-wuhang", { playerCharacterId: "rai", mode: "immersive" })).status, 200);
  const beforeTurns = (await call("GET", "/api/scripts/demo-wuhang")).json.turns.length;
  const mine = await call("POST", "/api/scripts/demo-wuhang/turns", { sceneId: "s1", speaker: "rai", input: "我推开灯塔的门，喊了一声。", view: "player" });
  assert.equal(mine.status, 200, mine.text); assert.equal(mine.json.status, "ok", JSON.stringify(mine.json.errors));
  assert.equal(mine.json.turn.speaker, "rai"); assert.equal(mine.json.turn.manifest.secondPerson, true, "说者是我的角色 → secondPerson");
  assert.equal(mine.json.turn.manifest.playerView, true, "我的视角标记保留");
  assert.ok(!mine.json.turn.blocks.some((b: any) => b.kind === "dialogue" && b.characterId === "rai"), "不替我的角色对白");
  const director = await call("POST", "/api/scripts/demo-wuhang/turns", { sceneId: "s1", speaker: "director", input: "让米拉看看远处。" });
  assert.equal(director.status, 200, director.text); assert.equal(director.json.status, "ok", JSON.stringify(director.json.errors));
  assert.equal(director.json.turn.manifest.secondPerson, false, "导演说者保持第三人称");
  const other = await call("POST", "/api/scripts/demo-wuhang/turns", { sceneId: "s1", speaker: "mira", input: "那束光不对劲。" });
  assert.equal(other.status, 200, other.text); assert.equal(other.json.status, "ok", JSON.stringify(other.json.errors));
  assert.equal(other.json.turn.manifest.secondPerson, false, "其他角色说者不启用第二人称");
  const snap = (await call("GET", "/api/scripts/demo-wuhang")).json;
  assert.equal(snap.turns.length, beforeTurns + 3, "三次回合计入快照");
  const evs = repo.listEvents(snap.branchId); assert.ok(evs.length >= 0);
});
