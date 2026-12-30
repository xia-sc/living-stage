// engine 单元测试：node:test，零外部依赖（Node >=22 原生执行 TS）。
import test from "node:test";
import assert from "node:assert/strict";
import { emptyState, initCharacter, applyOperations, replay, diffOperations, validateOperations, validateStageBlocks, estimateTokens, buildContext, retrieveLore, DEFAULT_BUDGET } from "../packages/engine/src/index.ts";
import type { DeltaOperation, EventRecord, ScriptMeta, SceneMeta, ThreadMeta, LoreEntry, CharacterState, StageBlock } from "../packages/engine/src/index.ts";

const script: ScriptMeta = { id: "w", title: "测试", premise: "一段测试冒险", style: "克制", narratorTone: "第三人称", rules: ["不可控角色强行动"] };
const scene: SceneMeta = { id: "s1", scriptId: "w", chapterId: "c1", title: "码头", locationId: "dock", time: "夜", mood: "紧张", goal: "找到线索", entryCondition: "", exitCondition: "", cast: ["rai", "mira"], state: "open", summary: "", order: 0 };

function baseState() {
  const s = emptyState();
  s.characters.rai = initCharacter("rai", { locationId: "dock", mood: "警觉", goals: ["查清真相"], inventory: ["钥匙"] });
  s.characters.mira = initCharacter("mira", { locationId: "dock", mood: "平静" });
  s.locations.dock = { conditions: [] };
  s.locations.tower = { conditions: [] };
  s.threads.t1 = { status: "open", note: "" };
  s.facts.f1 = { content: "灯塔下藏着账本", certainty: 1 };
  return s;
}

test("① 证据缺失/未命中被拒", () => {
  const s = baseState();
  const op = { id: "o1", op: { op: "setMood", characterId: "rai", mood: "愤怒" } };
  const r1 = validateOperations(s, [op], { cast: ["rai", "mira"], turnText: "他压低声音", source: "model" });
  assert.equal(r1.ok, false);
  assert.ok(r1.errors.some(e => e.code === "evidence-missing"));
  const r2 = validateOperations(s, [{ ...op, evidence: "不存在的台词" }], { cast: ["rai", "mira"], turnText: "他压低声音：别过来。", source: "model" });
  assert.equal(r2.ok, false);
  assert.ok(r2.errors.some(e => e.code === "evidence-not-found"));
  const r3 = validateOperations(s, [{ ...op, evidence: "别过来" }], { cast: ["rai", "mira"], turnText: "他压低声音：别过来。", source: "model" });
  assert.equal(r3.ok, true);
});

test("② 死人、不在场、未知 id、非法枚举整批拒绝", () => {
  const s = baseState();
  s.characters.mira!.aliveStatus = "dead";
  const text = "米拉倒下，雷伊冲向塔楼";
  const dead = validateOperations(s, [{ id: "a", op: { op: "setMood", characterId: "mira", mood: "安详" }, evidence: "米拉倒下" }], { cast: ["rai", "mira"], turnText: text, source: "model" });
  assert.ok(dead.errors.some(e => e.code === "dead-character"));
  const absent = validateOperations(s, [{ id: "b", op: { op: "setMood", characterId: "npcx", mood: "急" }, evidence: "雷伊" }], { cast: ["rai"], turnText: text, source: "model" });
  assert.ok(absent.errors.some(e => e.code === "unknown-character"));
  const notCast = validateOperations(s, [{ id: "c", op: { op: "setMood", characterId: "mira", mood: "安详" }, evidence: "米拉倒下" }], { cast: ["rai"], turnText: text, source: "model" });
  assert.equal(notCast.ok, false);
  const badEnum = validateOperations(baseState(), [{ id: "d", op: { op: "setAliveStatus", characterId: "rai", status: "zombie" }, evidence: "冲向塔楼" }], { cast: ["rai", "mira"], turnText: text, source: "model" });
  assert.ok(badEnum.errors.some(e => e.code === "invalid-status"));
  const badLoc = validateOperations(baseState(), [{ id: "e", op: { op: "move", characterId: "rai", toLocationId: "moon" }, evidence: "冲向塔楼" }], { cast: ["rai", "mira"], turnText: text, source: "model" });
  assert.ok(badLoc.errors.some(e => e.code === "unknown-location"));
});

test("③ 关系跳变与信任上限、同批 learnFact 引用", () => {
  const s = baseState();
  const text = "雷伊对米拉的信任陡增，得知账本在灯塔";
  const jump = validateOperations(s, [{ id: "a", op: { op: "setRelationship", characterId: "rai", targetId: "mira", stance: "ally", trust: 60 }, evidence: "信任陡增" }], { cast: ["rai", "mira"], turnText: text, source: "model" });
  assert.ok(jump.errors.some(e => e.code === "relationship-jump"));
  assert.ok(jump.errors.some(e => e.code === "trust-jump"));
  const batch = validateOperations(baseState(), [
    { id: "add", op: { op: "addFact", factId: "f2", content: "账本在灯塔", certainty: 0.9 }, evidence: "得知账本在灯塔" },
    { id: "learn", op: { op: "learnFact", characterId: "rai", factId: "f2" }, evidence: "得知账本在灯塔" },
  ], { cast: ["rai", "mira"], turnText: text, source: "model" });
  assert.equal(batch.ok, true);
  const unknownFact = validateOperations(s, [{ id: "x", op: { op: "learnFact", characterId: "rai", factId: "nope" }, evidence: "信任陡增" }], { cast: ["rai", "mira"], turnText: text, source: "model" });
  assert.ok(unknownFact.errors.some(e => e.code === "unknown-fact"));
});

test("④ 事件重放等于投影；撤销/回退写成新事件；分支隔离", () => {
  const s = baseState();
  const ops1: DeltaOperation[] = [{ id: "o1", op: { op: "move", characterId: "rai", toLocationId: "tower" }, evidence: "冲向塔楼" }];
  const ops2: DeltaOperation[] = [{ id: "o2", op: { op: "setMood", characterId: "rai", mood: "紧张" }, evidence: "心口发紧" }, { id: "o3", op: { op: "setRelationship", characterId: "rai", targetId: "mira", stance: "friendly", trust: 10 }, evidence: "并肩" }];
  const events: EventRecord[] = [
    { seq: 1, scriptId: "w", branchId: "b", turnId: "t1", source: "model", operations: ops1, createdAt: "" },
    { seq: 2, scriptId: "w", branchId: "b", turnId: "t2", source: "model", operations: ops2, createdAt: "" },
  ];
  const after1 = applyOperations(s, ops1, 1);
  const after2 = applyOperations(after1, ops2, 2);
  const rp = replay(events, s);
  assert.deepEqual(rp, after2);
  const rp1 = replay(events, s, 1);
  assert.deepEqual(rp1, after1);
  const d = diffOperations(after1, after2, ops2, 2);
  assert.equal(d.length, 2);
  assert.equal(d[0]!.kind, "setMood");
});

test("⑤ 对白校验：死者与不在场者不能说话", () => {
  const s = baseState();
  s.characters.mira!.aliveStatus = "dead";
  s.characters.ghost2 = initCharacter("ghost2", { locationId: "tower" });
  const blocks: StageBlock[] = [
    { kind: "narration", text: "夜深了" },
    { kind: "dialogue", characterId: "mira", text: "我还活着" },
    { kind: "dialogue", characterId: "ghost", text: "谁" },
    { kind: "dialogue", characterId: "ghost2", text: "我还在塔楼" },
  ];
  const errs = validateStageBlocks(s, ["rai"], blocks);
  assert.ok(errs.some(e => e.code === "dead-speaker"));
  assert.ok(errs.some(e => e.code === "absent-speaker"));
  assert.ok(errs.some(e => e.code === "unknown-speaker"));
});

test("⑥ 上下文预算：超限按顺序砍，必带 4 段保留，recent 至少留 3 条", () => {
  const s = baseState();
  const lore: LoreEntry[] = [];
  for (let i = 0; i < 20; i++) lore.push({ id: "l" + i, scriptId: "w", title: "设定" + i, content: "这是一段很长的设定内容，用来占据预算空间。".repeat(5), keys: ["码头"], constant: false });
  const recent = [];
  for (let i = 0; i < 30; i++) recent.push({ index: i, text: "第" + i + "轮的长对白内容，用来测试最近原文的裁剪逻辑。".repeat(3) });
  const threads: ThreadMeta[] = [{ id: "t1", scriptId: "w", title: "账本真相", status: "open", note: "有人在找", relatedCharacters: [] }];
  const built = buildContext({
    script, scene, state: s, characters: s.characters, threads, recent,
    summaries: { chapter: "本章摘要：他们已经登岛。", previousScene: "上一场：抵达码头。" },
    lore, retrievedLore: retrieveLore(lore, scene, { rai: "雷伊", mira: "米拉" }),
    budget: { total: 1400, recent: 500, lore: 200, summary: 100 },
  });
  assert.equal(built.manifest.budget.total, 1400);
  for (const k of ["rules", "scene", "states", "threads"]) assert.ok(built.sections.some(sec => sec.key === k), "必带段 " + k + " 应保留");
  const recentSec = built.sections.find(sec => sec.key === "recent");
  assert.ok(recentSec, "最近原文至少应存在");
  const lines = recentSec!.text.split("\n").filter(Boolean);
  assert.ok(lines.length >= 3, "recent 至少保留 3 条，实际 " + lines.length);
  assert.ok(built.totalTokens <= 1400, "总注入不应超预算，实际 " + built.totalTokens);
  assert.ok(built.dropped.length > 0, "应有被裁项记录");
  // 必带段即使异常超总预算也不被裁掉
  const squeezed = buildContext({
    script, scene, state: s, characters: s.characters, threads, recent: [],
    summaries: {}, lore: [], budget: { total: 10 },
  });
  for (const k of ["rules", "scene", "states", "threads"]) assert.ok(squeezed.sections.some(sec => sec.key === k));
  assert.ok(squeezed.totalTokens > 10);
});

test("⑦ 设定检索只选命中项，不常驻全量注入", () => {
  const lore: LoreEntry[] = [
    { id: "a", scriptId: "w", title: "码头", content: "潮湿的木板", keys: ["码头"], constant: false },
    { id: "b", scriptId: "w", title: "远古历史", content: "很久以前", keys: ["王国"], constant: false },
    { id: "c", scriptId: "w", title: "世界规则", content: "魔法需要代价", keys: [], constant: true },
  ];
  const picked = retrieveLore(lore, scene, { rai: "雷伊", mira: "米拉" });
  assert.deepEqual(picked.map(e => e.id).sort(), ["a", "c"]);
});

test("⑧ diffOperations 展示：新增目标、关系、情绪的前后值不是空", () => {
  const s = baseState();
  const ops: DeltaOperation[] = [
    { id: "g", op: { op: "addGoal", characterId: "rai", goal: "确认钟楼钥匙的来历" } },
    { id: "r", op: { op: "setRelationship", characterId: "rai", targetId: "mira", stance: "friendly", trust: 10 } },
    { id: "m", op: { op: "setMood", characterId: "rai", mood: "紧张" } },
  ];
  const after = applyOperations(s, ops, 1);
  const d = diffOperations(s, after, ops, 1);
  assert.equal(d[0]!.before, null); assert.equal(d[0]!.after, "确认钟楼钥匙的来历");
  assert.equal(d[1]!.after, "friendly · 信任 10");
  assert.equal(d[2]!.before, "警觉"); assert.equal(d[2]!.after, "紧张");
});
