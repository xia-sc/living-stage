// server 集成测试：内存 SQLite + 假 LLM，验证 M0 验收。
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import { openDatabase, Repo, TurnRunner, scriptedAdapter, inTransaction, migrate } from "../packages/server/src/index.ts";
import type { StageBlock, DeltaOperation, ScriptMeta } from "../packages/engine/src/index.ts";

function makeScript() {
  const db = openDatabase(":memory:");
  const repo = new Repo(db);
  const scriptId = "w1";
  const meta: ScriptMeta = { id: scriptId, title: "码头之夜", premise: "一座多雾的海港城", style: "克制、有画面感", narratorTone: "第三人称冷峻", rules: ["不替玩家角色做决定"] };
  const { branchId } = repo.createScript({
    meta,
    characters: [
      { id: "rai", name: "雷伊", profile: { role: "调查员" }, state: { locationId: "dock", goals: ["查清灯塔账本"], mood: "警觉" } },
      { id: "mira", name: "米拉", profile: { role: "港口守卫" }, state: { locationId: "dock" } },
    ],
    locations: [
      { id: "dock", name: "旧码头", description: "潮湿木板", exits: ["tower"], conditions: [] },
      { id: "tower", name: "灯塔", description: "海雾中的石塔", exits: ["dock"], conditions: [] },
    ],
    chapters: [{ id: "c1", scriptId, title: "第一章 · 雾港", goal: "找到账本", synopsis: "", state: "open", summary: "" }],
    scenes: [{ id: "s1", scriptId, chapterId: "c1", title: "旧码头", locationId: "dock", time: "深夜", mood: "潮冷", goal: "接近灯塔", entryCondition: "", exitCondition: "", cast: ["rai", "mira"], state: "open", summary: "", order: 0 }],
    lore: [
      { id: "l1", scriptId, title: "海雾", content: "夜里海雾会吞没灯塔的光", keys: ["灯塔", "雾"], constant: false },
      { id: "l2", scriptId, title: "世界规则", content: "此城没有魔法", keys: [], constant: true },
    ],
    threads: [{ id: "t1", scriptId, title: "失踪的账本", status: "open", relatedCharacters: ["rai"], note: "灯塔管理员在等" }],
  });
  return { db, repo, scriptId, branchId };
}

test("① 20 轮假模型流水线：状态累积、预算不超、投影一致", async () => {
  const { db, repo, scriptId, branchId } = makeScript();
  let turn = 0;
  const llm = scriptedAdapter((req) => {
    if (req.kind === "stage") {
      turn++;
      const t = turn;
      return { blocks: [
        { kind: "narration", text: "第" + t + "轮：码头的雾又浓了一分。" },
        { kind: "dialogue", characterId: "rai", text: "我得去灯塔看看。" },
      ] as StageBlock[] };
    }
    const t = turn;
    const ops: unknown[] = [];
    if (t === 3) ops.push({ id: "o3", op: { op: "move", characterId: "rai", toLocationId: "tower" }, evidence: "码头的雾又浓了一分" });
    if (t === 4) ops.push({ id: "o4", op: { op: "setAliveStatus", characterId: "mira", status: "injured" }, evidence: "码头的雾又浓了一分" });
    if (t === 5) ops.push({ id: "o5", op: { op: "setMood", characterId: "rai", mood: "紧张" }, evidence: "码头的雾又浓了一分" });
    if (t === 6) ops.push({ id: "o6", op: { op: "addItem", characterId: "rai", item: "账本的钥匙" }, evidence: "码头的雾又浓了一分" });
    if (t === 7) ops.push({ id: "o7", op: { op: "addFact", factId: "f1", content: "账本藏在灯塔地窖", certainty: 0.9 }, evidence: "码头的雾又浓了一分" });
    if (t === 7) ops.push({ id: "o7b", op: { op: "learnFact", characterId: "rai", factId: "f1" }, evidence: "码头的雾又浓了一分" });
    if (t === 8) ops.push({ id: "o8", op: { op: "setRelationship", characterId: "rai", targetId: "mira", stance: "friendly", trust: 10 }, evidence: "码头的雾又浓了一分" });
    if (t === 11) ops.push({ id: "o11", op: { op: "addGoal", characterId: "rai", goal: "保护米拉" }, evidence: "码头的雾又浓了一分" });
    if (t === 13) ops.push({ id: "o13", op: { op: "setAliveStatus", characterId: "mira", status: "dead" }, evidence: "码头的雾又浓了一分" });
    if (t === 15) ops.push({ id: "o15", op: { op: "advanceThread", threadId: "t1", status: "resolved", note: "账本找到" }, evidence: "码头的雾又浓了一分" });
    return { operations: ops };
  });
  const runner = new TurnRunner(repo, llm);
  let lastCtx: { totalTokens: number; dropped: unknown[] } | null = null;
  for (let i = 0; i < 20; i++) {
    const res = await runner.runTurn({ scriptId, branchId, sceneId: "s1", speaker: i % 2 === 0 ? "director" : "rai", input: "继续：第" + (i + 1) + "轮" });
    assert.equal(res.status, "ok", "第" + (i + 1) + "轮状态应成功: " + JSON.stringify(res.errors));
    assert.equal(res.turn.blocks.length, 2);
    assert.ok(res.context.totalTokens <= res.context.budget.total, "注入超预算：" + res.context.totalTokens);
    lastCtx = res.context;
  }
  assert.ok(lastCtx && (lastCtx.dropped as unknown[]).length >= 0);
  const state = repo.stateAt(branchId, Infinity);
  assert.equal(state.characters.rai!.locationId, "tower");
  assert.equal(state.characters.mira!.aliveStatus, "dead");
  assert.equal(state.characters.mira!.conditions.includes("injured"), false);
  assert.equal(state.characters.rai!.aliveStatus, "alive");
  assert.equal(state.characters.rai!.mood, "紧张");
  assert.ok(state.characters.rai!.inventory.includes("账本的钥匙"));
  assert.ok(state.characters.rai!.knows.includes("f1"));
  assert.equal(state.characters.rai!.relationships.find(r => r.target === "mira")!.stance, "friendly");
  assert.ok(state.characters.rai!.goals.includes("保护米拉"));
  assert.equal(state.threads.t1!.status, "resolved");
  assert.equal(repo.listTurns(branchId).length, 20);
  const v = repo.verifyReplay(branchId);
  assert.equal(v.ok, true, "重放必须等于投影");
  db.close();
});

test("② 死者不能再被场记操作 / 死者说话被拒：整批拒绝且不写事件", async () => {
  const { db, repo, scriptId, branchId } = makeScript();
  let turn = 0;
  let mode: "kill" | "dead-speak" | "dead-op" = "kill";
  const llm = scriptedAdapter((req) => {
    if (req.kind === "stage") {
      turn++;
      if (mode === "dead-speak") return { blocks: [{ kind: "dialogue", characterId: "mira", text: "我还没死" }] as StageBlock[] };
      return { blocks: [{ kind: "narration", text: "米拉倒在木板" }, { kind: "dialogue", characterId: "rai", text: "撑住" }] as StageBlock[] };
    }
    if (mode === "kill") return { operations: [{ id: "k", op: { op: "setAliveStatus", characterId: "mira", status: "dead" }, evidence: "米拉倒在木板" }] };
    return { operations: [{ id: "x", op: { op: "setMood", characterId: "mira", mood: "安详" }, evidence: "米拉倒在木板" }] };
  });
  const runner = new TurnRunner(repo, llm);
  const r1 = await runner.runTurn({ scriptId, branchId, sceneId: "s1", speaker: "director", input: "米拉倒下" });
  assert.equal(r1.status, "ok");
  assert.equal(repo.stateAt(branchId, Infinity).characters.mira!.aliveStatus, "dead");
  const eventsBefore = repo.listEvents(branchId).length;
  mode = "dead-speak";
  const r2 = await runner.runTurn({ scriptId, branchId, sceneId: "s1", speaker: "director", input: "让米拉说话" });
  assert.equal(r2.status, "state-rejected");
  assert.ok((r2.errors || []).some(e => e.code === "dead-speaker"));
  assert.equal(repo.listEvents(branchId).length, eventsBefore, "被拒回合不得写事件");
  mode = "dead-op";
  const r3 = await runner.runTurn({ scriptId, branchId, sceneId: "s1", speaker: "director", input: "让米拉行动" });
  assert.equal(r3.status, "state-rejected");
  assert.ok((r3.errors || []).some(e => e.code === "dead-character"));
  assert.equal(repo.listEvents(branchId).length, eventsBefore);
  assert.equal(repo.stateAt(branchId, Infinity).characters.mira!.aliveStatus, "dead", "状态不得被改回");
  db.close();
});

test("③ 场记非法输出（证据不在正文/未知地点）失败回显、不写事件、不静默", async () => {
  const { db, repo, scriptId, branchId } = makeScript();
  let scribeOps: unknown[] = [{ id: "bad", op: { op: "move", characterId: "rai", toLocationId: "moon" }, evidence: "不存在" }];
  const llm = scriptedAdapter((req) => {
    if (req.kind === "stage") return { blocks: [{ kind: "narration", text: "雷伊望向远处" }] as StageBlock[] };
    return { operations: scribeOps };
  });
  const runner = new TurnRunner(repo, llm);
  const res = await runner.runTurn({ scriptId, branchId, sceneId: "s1", speaker: "director", input: "观察" });
  assert.equal(res.status, "state-rejected");
  assert.ok((res.errors || []).some(e => e.code === "evidence-not-found"));
  assert.ok((res.errors || []).some(e => e.code === "unknown-location"));
  assert.equal(repo.listEvents(branchId).length, 0);
  // 场记抛错 -> scribe-failed，正文回合仍保留但不写状态
  const llm2 = scriptedAdapter((req) => req.kind === "stage" ? { blocks: [{ kind: "narration", text: "风停了" }] as StageBlock[] } : { failScribe: "模型输出不是 JSON" });
  const r2 = await new TurnRunner(repo, llm2).runTurn({ scriptId, branchId, sceneId: "s1", speaker: "director", input: "等风停" });
  assert.equal(r2.status, "scribe-failed");
  assert.equal(r2.turn.blocks.length, 1, "正文应保留");
  assert.equal(repo.listEvents(branchId).length, 0);
  db.close();
});

test("④ 用户手改状态以 user 事件落库、可回退；回退只追加不删历史", async () => {
  const { db, repo, scriptId, branchId } = makeScript();
  const llm = scriptedAdapter((req) => req.kind === "stage" ? { blocks: [{ kind: "narration", text: "雷伊走近灯塔" }] as StageBlock[] } : { operations: [{ id: "m", op: { op: "move", characterId: "rai", toLocationId: "tower" }, evidence: "雷伊走近灯塔" }] });
  const runner = new TurnRunner(repo, llm);
  const r = await runner.runTurn({ scriptId, branchId, sceneId: "s1", speaker: "director", input: "走" });
  assert.equal(r.status, "ok");
  const seqAfterTurn = repo.listEvents(branchId).length;
  runner.applyUserOps(scriptId, "s1", [{ id: "u1", op: { op: "setMood", characterId: "rai", mood: "焦虑" } }], branchId);
  assert.equal(repo.listEvents(branchId).length, seqAfterTurn + 1);
  assert.equal(repo.stateAt(branchId, Infinity).characters.rai!.mood, "焦虑");
  const rb = repo.rollback(branchId, 0);
  assert.ok(rb, "回退应写入事件");
  const after = repo.stateAt(branchId, Infinity);
  assert.equal(after.characters.rai!.locationId, "dock", "位置回到初始");
  assert.equal(after.characters.rai!.mood, "警觉", "情绪回到初始");
  assert.ok(repo.listEvents(branchId).length > seqAfterTurn + 1, "历史只增不删");
  assert.equal(repo.verifyReplay(branchId).ok, true);
  db.close();
});

test("⑤ 分支隔离：分叉后互不影响，共享基线可重放", async () => {
  const { db, repo, scriptId, branchId } = makeScript();
  const llm = scriptedAdapter((req) => req.kind === "stage" ? { blocks: [{ kind: "narration", text: "一轮" }] as StageBlock[] } : { operations: [{ id: "a", op: { op: "move", characterId: "rai", toLocationId: "tower" }, evidence: "一轮" }] });
  const runner = new TurnRunner(repo, llm);
  await runner.runTurn({ scriptId, branchId, sceneId: "s1", speaker: "director", input: "走" });
  const b2 = repo.createBranch(scriptId, branchId, 0, "另一条路");
  assert.equal(repo.stateAt(b2.id, Infinity).characters.rai!.locationId, "dock");
  const llm2 = scriptedAdapter((req) => req.kind === "stage" ? { blocks: [{ kind: "narration", text: "二轮" }] as StageBlock[] } : { operations: [{ id: "b", op: { op: "setMood", characterId: "rai", mood: "兴奋" }, evidence: "二轮" }] });
  await new TurnRunner(repo, llm2).runTurn({ scriptId, branchId: b2.id, sceneId: "s1", speaker: "director", input: "另一条路" });
  assert.equal(repo.stateAt(branchId, Infinity).characters.rai!.mood, "警觉", "源分支不受新分支影响");
  assert.equal(repo.stateAt(b2.id, Infinity).characters.rai!.mood, "兴奋");
  assert.equal(repo.stateAt(branchId, Infinity).characters.rai!.locationId, "tower");
  assert.equal(repo.stateAt(b2.id, Infinity).characters.rai!.locationId, "dock");
  assert.equal(repo.verifyReplay(b2.id).ok, true);
  db.close();
});

test("⑥ 上下文检查器 manifest：能看到注入段落与裁剪记录", async () => {
  const { db, repo, scriptId, branchId } = makeScript();
  const llm = scriptedAdapter((req) => req.kind === "stage" ? { blocks: [{ kind: "narration", text: "这是一段用于制造上下文压力的长旁白文本。" .repeat(4) }, { kind: "dialogue", characterId: "rai", text: "我们得继续往前走，海雾越来越重了。" .repeat(3) }] as StageBlock[] } : { operations: [] });
  const runner = new TurnRunner(repo, llm);
  for (let i = 0; i < 6; i++) await runner.runTurn({ scriptId, branchId, sceneId: "s1", speaker: "director", input: "第" + i + "轮" });
  const res = await runner.runTurn({ scriptId, branchId, sceneId: "s1", speaker: "director", input: "第7轮", budget: { total: 900, recent: 200, lore: 120, summary: 60 } });
  const m = res.context as { budget: { total: number }; sections: { key: string; tokens: number }[]; dropped: unknown[] };
  assert.equal(m.budget.total, 900);
  for (const k of ["rules", "scene", "states", "threads"]) assert.ok(m.sections.some(s => s.key === k));
  assert.ok(m.dropped.length > 0, "挤压预算后应有裁剪记录");
  assert.ok(m.sections.some(s => s.key === "recent"), "最近原文至少保留");
  db.close();
});
test("⑦ 事务回滚：写事件失败不留半截状态", () => {
  const { db, repo, scriptId, branchId } = makeScript();
  const before = repo.listEvents(branchId).length;
  assert.throws(() => {
    inTransaction(db, () => {
      repo.appendEvent(branchId, null, "user", [{ id: "x", op: { op: "setMood", characterId: "rai", mood: "暴怒" } }], "t");
      throw new Error("模拟后续步骤失败");
    });
  }, /模拟后续步骤失败/);
  assert.equal(repo.listEvents(branchId).length, before, "回滚后事件数不变");
  assert.equal(repo.stateAt(branchId, Infinity).characters.rai!.mood, "警觉");
  db.close();
});
test("⑧ v1→…→v9 迁移：works/work_id 改名 scripts/script_id，补人物表列 / settings / summaries / search_fts / 分支父级 / 回合 swipes / 回合多段输入 / inner_monologues / 章场背景·环境音·头像 / 章场 origin 与 director_drafts，数据保留", () => {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  db.prepare("INSERT INTO meta(key, value) VALUES('schema_version', '1')").run();
  db.exec("CREATE TABLE works (id TEXT PRIMARY KEY, meta_json TEXT NOT NULL, initial_state_json TEXT NOT NULL, created_at TEXT NOT NULL)");
  db.exec("CREATE TABLE branches (id TEXT PRIMARY KEY, work_id TEXT NOT NULL, name TEXT NOT NULL, from_seq INTEGER NOT NULL DEFAULT 0, base_state_json TEXT NOT NULL, created_at TEXT NOT NULL)");
  db.prepare("INSERT INTO works(id, meta_json, initial_state_json, created_at) VALUES('old','{}','{}','now')").run();
  db.prepare("INSERT INTO branches(id, work_id, name, from_seq, base_state_json, created_at) VALUES('b1','old','main',0,'{}','now')").run();
  migrate(db);
  const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map(r => r.name);
  assert.ok(tables.includes("scripts"));
  assert.ok(!tables.includes("works"), "旧 works 表应已改名");
  const cols = (db.prepare("PRAGMA table_info(branches)").all() as { name: string }[]).map(c => c.name);
  assert.ok(cols.includes("script_id"));
  assert.ok(!cols.includes("work_id"));
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM scripts").get() as { n: number }).n, 1, "旧数据保留");
  assert.equal((db.prepare("SELECT script_id FROM branches WHERE id = 'b1'").get() as { script_id: string }).script_id, "old");
  assert.equal((db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value: string }).value, "9");
  assert.ok(!!db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'inner_monologues'").get(), "inner_monologues 表应创建");
  assert.ok(!!db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'summaries'").get(), "summaries 表应创建");
  assert.ok(!!db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'search_fts'").get(), "search_fts 表应创建");
  const charCols = (db.prepare("PRAGMA table_info(characters)").all() as { name: string }[]).map(c => c.name);
  assert.ok(charCols.includes("tier") && charCols.includes("lifecycle") && charCols.includes("avatar"), "characters.avatar 应创建");
  const chCols = (db.prepare("PRAGMA table_info(chapters)").all() as { name: string }[]).map(c => c.name);
  assert.ok(chCols.includes("background") && chCols.includes("origin"), "chapters.background / origin 应创建");
  const scCols = (db.prepare("PRAGMA table_info(scenes)").all() as { name: string }[]).map(c => c.name);
  assert.ok(scCols.includes("background") && scCols.includes("ambient") && scCols.includes("origin"), "scenes.background / ambient / origin 应创建");
  const turnCols = (db.prepare("PRAGMA table_info(turns)").all() as { name: string }[]).map(c => c.name);
  assert.ok(turnCols.includes("input_parts_json"), "turns.input_parts_json 应创建");
  assert.ok(!!db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'director_drafts'").get(), "director_drafts 表应创建");
  const hasSettings = !!db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'settings'").get();
  assert.ok(hasSettings);
  db.close();
});
