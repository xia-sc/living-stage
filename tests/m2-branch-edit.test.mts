// M2-2 回放 / 分支 / 回合编辑：分支隔离、任意序号回退、正文编辑、swipe 备选、独立重算状态。
import test from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { openDatabase, Repo, seedDemo, createApp, runtimeScriptedAdapter } from "../packages/server/src/index.ts";
import type { LLMAdapter } from "../packages/server/src/llm.ts";
import type { StageBlock } from "../packages/engine/src/index.ts";

function close(server: Server) { (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.(); return new Promise<void>(r => server.close(() => r())); }
async function bootHttp() {
  const db = openDatabase(":memory:"); const repo = new Repo(db); await seedDemo(repo);
  const queue: LLMAdapter[] = [];
  const server = createApp(repo, { makeLlm: () => queue.shift() || runtimeScriptedAdapter() });
  await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
  const addr = server.address(); const port = typeof addr === "object" && addr ? addr.port : 0; const base = "http://127.0.0.1:" + port;
  const call = async (method: string, path: string, body?: unknown, branchId?: string) => {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (branchId) headers["X-Branch-Id"] = branchId;
    const res = await fetch(base + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await res.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* text */ }
    return { status: res.status, json, text };
  };
  const snap = async (branchId?: string) => (await call("GET", "/api/scripts/demo-wuhang", undefined, branchId)).json;
  return { db, repo, server, call, snap, queue };
}
function storyAdapter(name: string, stageText: string, ops: unknown[]): LLMAdapter {
  return {
    name,
    async performStage() { return { blocks: [{ kind: "narration", text: stageText }] as StageBlock[] }; },
    async performScribe() { return { operations: ops }; },
  };
}

test("M2-2 ① 分支：从指定序号分叉（基线状态 = 该序号投影）、切换快照、分支事件 / 状态互不影响", async () => {
  const { db, server, call, snap, queue } = await bootHttp();
  const main = await snap();
  const mainBranchId = main.mainBranchId; const mainBranch = main.branches.find((b: any) => b.id === mainBranchId);
  assert.ok(mainBranch && mainBranch.name === "main", "应有主线分支");
  assert.equal(main.turns.length, 2); assert.equal(main.events.length, 2);
  assert.equal(main.characters.find((c: any) => c.id === "rai").state.mood, "紧张");
  // 从事件序号 1 分叉（只应用了 turn1 的状态：sela 惊惧，rai 仍警觉，mira 仍平静）
  const created = await call("POST", "/api/scripts/demo-wuhang/branches", { name: "支线 A", fromSeq: 1 });
  assert.equal(created.status, 201, created.text);
  const br = created.json.branch;
  assert.equal(br.name, "支线 A"); assert.equal(br.fromSeq, 1); assert.equal(br.parentBranchId, mainBranchId);
  assert.equal(created.json.branches.length, 2);
  const bs = await snap(br.id);
  assert.equal(bs.branchId, br.id); assert.equal(bs.branchName, "支线 A"); assert.equal(bs.mainBranchId, mainBranchId);
  assert.equal(bs.characters.find((c: any) => c.id === "rai").state.mood, "警觉", "分支基线 = seq1 时状态，不含 turn2");
  assert.equal(bs.characters.find((c: any) => c.id === "sela").state.mood, "惊惧");
  assert.equal(bs.characters.find((c: any) => c.id === "mira").state.mood, "平静");
  assert.equal(bs.turns.length, 0, "新分支从分叉点开始，不继承源分支回合");
  assert.equal(bs.events.length, 0, "新分支事件独立");
  // 分支上跑一轮：改 rai 情绪，主线不受影响
  queue.push(storyAdapter("branch-turn", "支线的雾更浓了。", [{ id: "b1", op: { op: "setMood", characterId: "rai", mood: "分支紧张" }, evidence: "支线的雾更浓了。" }]));
  const turn = await call("POST", "/api/scripts/demo-wuhang/turns", { sceneId: "s1", speaker: "director", input: "走支线。" }, br.id);
  assert.equal(turn.status, 200, turn.text); assert.equal(turn.json.status, "ok", JSON.stringify(turn.json.errors));
  const bs2 = await snap(br.id); const main2 = await snap();
  assert.equal(bs2.turns.length, 1); assert.equal(bs2.events.length, 1);
  assert.equal(bs2.characters.find((c: any) => c.id === "rai").state.mood, "分支紧张");
  assert.equal(main2.characters.find((c: any) => c.id === "rai").state.mood, "紧张", "主线状态不受分支影响");
  assert.equal(main2.turns.length, 2); assert.equal(main2.events.length, 2);
  // 非法参数 / 未知分支
  assert.equal((await call("POST", "/api/scripts/demo-wuhang/branches", { name: "x", fromSeq: 99 })).status, 400);
  assert.equal((await call("POST", "/api/scripts/demo-wuhang/branches", { name: "x", fromSeq: -1 })).status, 400);
  assert.equal((await call("GET", "/api/scripts/demo-wuhang", undefined, "branch-nope")).status, 404);
  await close(server); db.close();
});

test("M2-2 ② 回放与任意序号回退：预览状态、回退追加 system 逆操作、历史只增不删、可再回退到更后序号", async () => {
  const { db, server, call, snap } = await bootHttp();
  const rp1 = await call("GET", "/api/scripts/demo-wuhang/replay?seq=1");
  assert.equal(rp1.status, 200, rp1.text);
  assert.equal(rp1.json.state.characters.rai.mood, "警觉", "seq1 时还没到 turn2");
  assert.equal(rp1.json.state.characters.sela.mood, "惊惧"); assert.equal(rp1.json.eventCount, 1);
  assert.equal((await call("GET", "/api/scripts/demo-wuhang/replay?seq=")).status, 400);
  // 回退到 seq 0（初始状态）
  const rb0 = await call("POST", "/api/scripts/demo-wuhang/rollback", { seq: 0 });
  assert.equal(rb0.status, 200, rb0.text); assert.equal(rb0.json.ok, true);
  assert.ok(rb0.json.event && rb0.json.event.source === "system", "回退写成 system 事件");
  assert.ok(Array.isArray(rb0.json.diff) && rb0.json.diff.length > 0);
  const s0 = await snap();
  assert.equal(s0.characters.find((c: any) => c.id === "rai").state.mood, "警觉");
  assert.equal(s0.characters.find((c: any) => c.id === "mira").state.mood, "平静");
  assert.equal(s0.characters.find((c: any) => c.id === "sela").state.mood, "焦虑");
  assert.ok(!s0.characters.find((c: any) => c.id === "rai").state.goals.includes("确认钟楼钥匙的来历"), "turn1 加的目标被回退");
  assert.equal(s0.events.length, 3, "历史只增：原 2 条 + system 回退 1 条");
  assert.equal(s0.turns.length, 2, "回合历史保留");
  // 回退到 seq 2（恢复 turn2 的状态）
  const rb2 = await call("POST", "/api/scripts/demo-wuhang/rollback", { seq: 2 });
  assert.equal(rb2.status, 200, rb2.text); assert.ok(rb2.json.event);
  const s2 = await snap();
  assert.equal(s2.characters.find((c: any) => c.id === "rai").state.mood, "紧张");
  assert.equal(s2.characters.find((c: any) => c.id === "mira").state.mood, "戒备");
  assert.equal(s2.events.length, 4);
  // 再回退到相同状态：无差异则不追加事件
  const rbSame = await call("POST", "/api/scripts/demo-wuhang/rollback", { seq: 2 });
  assert.equal(rbSame.status, 200); assert.equal(rbSame.json.event, null);
  assert.equal((await call("POST", "/api/scripts/demo-wuhang/rollback", { seq: -3 })).status, 400);
  await close(server); db.close();
});

test("M2-2 ③ 回合正文编辑：合法改写只改正文不动状态；非法块 / 缺席角色对白 / 空正文被拒", async () => {
  const { db, server, call, snap } = await bootHttp();
  const s0 = await snap(); const t0 = s0.turns[0];
  const edited: StageBlock[] = [
    { kind: "narration", text: "改写后的旁白：雾从码头尽头漫上来。" },
    { kind: "dialogue", characterId: "mira", text: "你来得太迟了。" },
    { kind: "action", text: "塞拉斯把提灯往身后藏了藏。" },
  ];
  const p1 = await call("PATCH", "/api/scripts/demo-wuhang/turns/" + t0.id, { blocks: edited });
  assert.equal(p1.status, 200, p1.text);
  assert.deepEqual(p1.json.turn.blocks, edited);
  assert.equal(p1.json.turn.stateResult.eventSeq, t0.stateResult.eventSeq, "只改正文不改状态事件");
  const s1 = await snap();
  assert.deepEqual(s1.turns[0].blocks, edited);
  assert.equal(s1.characters.find((c: any) => c.id === "rai").state.mood, "紧张", "状态保持原样");
  assert.equal(s1.events.length, 2, "不追加状态事件");
  // 非法：缺席角色对白（老周不在 s1 在场）、不存在的 kind、空正文
  const badAbsent = await call("PATCH", "/api/scripts/demo-wuhang/turns/" + t0.id, { blocks: [{ kind: "dialogue", characterId: "lao", text: "我也在。" }] });
  assert.equal(badAbsent.status, 400, badAbsent.text);
  assert.ok(String(badAbsent.json.error).includes("不在本场"), badAbsent.json.error);
  assert.equal((await call("PATCH", "/api/scripts/demo-wuhang/turns/" + t0.id, { blocks: [{ kind: "shout", text: "x" }] })).status, 400);
  assert.equal((await call("PATCH", "/api/scripts/demo-wuhang/turns/" + t0.id, { blocks: [{ kind: "narration", text: "   " }] })).status, 400);
  assert.equal((await call("PATCH", "/api/scripts/demo-wuhang/turns/" + t0.id, { blocks: [] })).status, 400);
  assert.equal((await call("PATCH", "/api/scripts/demo-wuhang/turns/nope", { blocks: edited })).status, 404);
  const s2 = await snap();
  assert.deepEqual(s2.turns[0].blocks, edited, "被拒的编辑不影响正文");
  assert.equal(s2.events.length, 2);
  await close(server); db.close();
});

test("M2-2 ④ 独立重算状态：只允许最新回合；重跑场记并校验后回滚旧事件、追加新事件与 diff；失败不污染状态", async () => {
  const { db, server, call, snap, queue } = await bootHttp();
  const s0 = await snap(); const latest = s0.turns[s0.turns.length - 1];
  const edited: StageBlock[] = [{ kind: "narration", text: "雷伊把钥匙收进衣袋，决定先不惊动任何人。" }];
  const p = await call("PATCH", "/api/scripts/demo-wuhang/turns/" + latest.id, { blocks: edited });
  assert.equal(p.status, 200, p.text);
  // 非最新回合：409
  const nonLatest = await call("POST", "/api/scripts/demo-wuhang/turns/" + s0.turns[0].id + "/recompute", {});
  assert.equal(nonLatest.status, 409, nonLatest.text); assert.ok(String(nonLatest.json.error).includes("最新回合"));
  // 场记校验失败：422，且不能回滚旧事件 / 追加新事件（先校验后落库）
  queue.push({ name: "bad-scribe", async performStage() { return { blocks: [] }; }, async performScribe() { return { operations: [{ id: "b1", op: { op: "setMood", characterId: "rai", mood: "安详" }, evidence: "不存在的证据" }] }; } });
  const badRec = await call("POST", "/api/scripts/demo-wuhang/turns/" + latest.id + "/recompute", {});
  assert.equal(badRec.status, 422, badRec.text);
  const afterBad = await snap();
  assert.equal(afterBad.events.length, 2, "校验失败不追加 / 不回滚事件");
  assert.equal(afterBad.characters.find((c: any) => c.id === "rai").state.mood, "紧张");
  // 成功重算：rai 情绪改为 冷静；turn2 原来的状态效果（mira 戒备、rai 紧张）被撤销
  queue.push({ name: "good-scribe", async performStage() { return { blocks: [] }; }, async performScribe() { return { operations: [{ id: "r1", op: { op: "setMood", characterId: "rai", mood: "冷静" }, evidence: "决定先不惊动任何人" }] }; } });
  const rec = await call("POST", "/api/scripts/demo-wuhang/turns/" + latest.id + "/recompute", {});
  assert.equal(rec.status, 200, rec.text); assert.equal(rec.json.ok, true);
  assert.ok(Array.isArray(rec.json.diff) && rec.json.diff.length > 0, "返回本轮新 diff");
  assert.deepEqual(rec.json.turn.blocks, edited);
  assert.equal(rec.json.turn.stateResult.status, "ok");
  const oldSeq = latest.stateResult.eventSeq;
  assert.ok(rec.json.turn.stateResult.eventSeq > oldSeq, "新事件序号应大于旧事件");
  const s1 = await snap();
  assert.equal(s1.characters.find((c: any) => c.id === "rai").state.mood, "冷静", "新状态来自重算后的场记");
  assert.equal(s1.characters.find((c: any) => c.id === "mira").state.mood, "平静", "旧 turn2 对 mira 的情绪被撤销");
  assert.equal(s1.events.length, 4, "历史只增：原 2 + 回滚 system 1 + 新 model 1");
  assert.ok(s1.events.some((e: any) => e.seq === oldSeq), "旧事件仍保留在历史里");
  assert.ok(s1.events[s1.events.length - 1].source === "model" && s1.events[s1.events.length - 1].turnId === latest.id);
  // 历史事件里的旧 diff 可回放，且当前状态与旧 seq 投影不同
  const replayOld = await call("GET", "/api/scripts/demo-wuhang/replay?seq=" + oldSeq);
  assert.equal(replayOld.json.state.characters.rai.mood, "紧张", "回放到旧事件仍看到当时状态");
  await close(server); db.close();
});

test("M2-2 ⑤ swipe 备选：LLM 生成备选只存不改正文 / 状态；采用备选会交换正文与备选，旧正文成为备选", async () => {
  const { db, server, call, snap, queue } = await bootHttp();
  const s0 = await snap(); const latest = s0.turns[s0.turns.length - 1]; const origBlocks = latest.blocks;
  const alt: StageBlock[] = [{ kind: "narration", text: "备选旁白：海风换了方向。" }, { kind: "dialogue", characterId: "mira", text: "先别动。" }];
  queue.push({ name: "swipe-adapter", async performStage() { return { blocks: alt }; }, async performScribe() { return { operations: [] }; } });
  const sw = await call("POST", "/api/scripts/demo-wuhang/turns/" + latest.id + "/swipe", {});
  assert.equal(sw.status, 200, sw.text);
  assert.deepEqual(sw.json.swipe, alt);
  assert.equal(sw.json.turn.swipes.length, 1);
  assert.deepEqual(sw.json.turn.blocks, origBlocks, "生成备选不替换当前正文");
  let s1 = await snap();
  assert.equal(s1.events.length, 2, "生成备选不改状态事件");
  assert.deepEqual(s1.turns[s1.turns.length - 1].blocks, origBlocks);
  // 采用备选
  const apply = await call("POST", "/api/scripts/demo-wuhang/turns/" + latest.id + "/swipe/apply", { index: 0 });
  assert.equal(apply.status, 200, apply.text);
  assert.deepEqual(apply.json.turn.blocks, alt, "采用后当前正文 = 备选");
  assert.equal(apply.json.turn.swipes.length, 1); assert.deepEqual(apply.json.turn.swipes[0], origBlocks, "旧正文成为备选");
  assert.equal((await snap()).events.length, 2, "采用备选不改状态事件");
  assert.equal((await call("POST", "/api/scripts/demo-wuhang/turns/" + latest.id + "/swipe/apply", { index: 5 })).status, 400);
  // 再次生成一个备选 → 2 个备选；可采用 index 1
  const alt2: StageBlock[] = [{ kind: "narration", text: "备选二：灯塔的光闪了一下。" }];
  queue.push({ name: "swipe-adapter-2", async performStage() { return { blocks: alt2 }; }, async performScribe() { return { operations: [] }; } });
  const sw2 = await call("POST", "/api/scripts/demo-wuhang/turns/" + latest.id + "/swipe", {});
  assert.equal(sw2.status, 200, sw2.text); assert.equal(sw2.json.turn.swipes.length, 2);
  const apply2 = await call("POST", "/api/scripts/demo-wuhang/turns/" + latest.id + "/swipe/apply", { index: 1 });
  assert.equal(apply2.status, 200, apply2.text); assert.deepEqual(apply2.json.turn.blocks, alt2);
  assert.equal(apply2.json.turn.swipes.length, 2); assert.deepEqual(apply2.json.turn.swipes[1], alt, "被替换的正文回到原备选位置");
  await close(server); db.close();
});
