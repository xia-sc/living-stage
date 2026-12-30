// 审计修复回归测试（引擎层）：原型污染、removeFact 逆操作、校验链、上下文预算、撤销辅助与 P3 细节。
import test from "node:test";
import assert from "node:assert/strict";
import {
  emptyState, initCharacter, applyOperations, replay, diffOperations, invertOperations,
  invertOperationAt, stateBeforeOperation, hydrateState, cloneState, isSafeId, getOwn, hasOwnKey,
} from "../packages/engine/src/state.ts";
import {
  validateOperations, validateStageBlocks, normalizeOperations, normalizeOperationsChecked, normalizationErrorOf, sanitizeModelOperations,
} from "../packages/engine/src/validate.ts";
import {
  buildContext, buildSearchGrams, buildFtsQuery, estimateTokens, retrieveLore, personaLineForContext,
} from "../packages/engine/src/context.ts";
import type { DeltaOperation, EventRecord, ScriptMeta, SceneMeta, StageBlock, ThreadMeta, LoreEntry } from "../packages/engine/src/index.ts";

function base() {
  const s = emptyState();
  s.characters.rai = initCharacter("rai", { locationId: "dock", mood: "警觉", goals: ["查清真相"], inventory: ["钥匙"] });
  s.characters.mira = initCharacter("mira", { locationId: "dock", mood: "平静", knows: ["f1"] });
  s.locations.dock = { conditions: [] }; s.locations.tower = { conditions: [] };
  s.threads.t1 = { status: "open", note: "原始备注" };
  s.facts.f1 = { content: "灯塔下藏着账本", certainty: 1 };
  return s;
}

test("P0-1 原型链 ID 被拒绝；null-prototype 状态容器 + JSON 往返 + hydrateState", () => {
  for (const bad of ["__proto__", "constructor", "prototype", "toString", "valueOf", "hasOwnProperty", "", " rai", "rai ", "x".repeat(300)]) {
    assert.equal(isSafeId(bad), false, "应拒绝不安全 id：" + JSON.stringify(bad));
  }
  assert.equal(isSafeId("rai"), true); assert.equal(isSafeId("bit-asha-1"), true);
  const s = base();
  assert.equal(Object.getPrototypeOf(s.characters), null, "characters 为 null-prototype");
  assert.equal(Object.getPrototypeOf(s.locations), null); assert.equal(Object.getPrototypeOf(s.threads), null); assert.equal(Object.getPrototypeOf(s.facts), null);
  assert.equal(Object.hasOwn(s.characters, "toString"), false); assert.equal(getOwn(s.characters, "toString"), undefined); assert.equal(hasOwnKey(s.facts, "constructor"), false);
  const after = applyOperations(s, [{ id: "o1", op: { op: "setMood", characterId: "rai", mood: "紧张" } }], 1);
  assert.equal(Object.getPrototypeOf(after.characters), null, "applyOperations 结果仍为 null-prototype");
  assert.equal(Object.getPrototypeOf(after.characters.rai), Object.prototype, "角色对象保持普通对象");
  assert.deepEqual(Object.keys(s.characters).sort(), ["mira", "rai"]);
  // JSON.stringify / Object.entries / JSON 复原
  const json = JSON.stringify(after);
  assert.ok(json.includes("紧张"));
  const revived = hydrateState(JSON.parse(json));
  assert.equal(Object.getPrototypeOf(revived.characters), null);
  assert.deepEqual(revived, after, "hydrateState(JSON.parse(JSON.stringify(state))) 应还原一致状态");
  assert.deepEqual(Object.entries(revived.characters).map(([k]) => k).sort(), ["mira", "rai"]);
  // cloneState 不共享引用且保持 null-prototype
  const cloned = cloneState(after);
  assert.equal(Object.getPrototypeOf(cloned.characters), null);
  cloned.characters.rai!.mood = "改变";
  assert.equal(after.characters.rai!.mood, "紧张", "cloneState 深拷贝不共享引用");
  // 普通对象（JSON.parse 产物）传入 applyOperations 也自动安全归一化，原型键一律不生效
  const plain = JSON.parse(json) as ReturnType<typeof base>;
  const fromPlain = applyOperations(plain, [{ id: "o2", op: { op: "setMood", characterId: "rai", mood: "愤怒" } }], 2);
  assert.equal(Object.getPrototypeOf(fromPlain.characters), null);
  assert.equal(fromPlain.characters.rai!.mood, "愤怒");
  // 普通对象里即使带有 own __proto__ 键也会被 hydrateState 丢弃
  const poisonedRaw = JSON.parse('{"characters":{"__proto__":{"id":"__proto__"},"rai":{"id":"rai","aliveStatus":"alive","locationId":"dock","mood":"平静","goals":[],"conditions":[],"inventory":[],"relationships":[],"knows":[],"lastChangedSeq":0}},"locations":{},"threads":{},"facts":{},"seq":1}');
  const safe = hydrateState(poisonedRaw);
  assert.equal(Object.hasOwn(safe.characters, "__proto__"), false);
  assert.deepEqual(Object.keys(safe.characters), ["rai"]);
});

test("P0-1 恶意 / 原型键操作在校验与应用两层都被拒绝，且不污染全局原型", () => {
  const s = base();
  const modelCtx = { cast: ["rai", "mira"], turnText: "码头风声", source: "model" as const };
  const userCtx = { cast: ["rai", "mira"], turnText: "", source: "user" as const };
  const evilModel: [unknown, string][] = [
    [{ id: "a", op: { op: "advanceThread", threadId: "__proto__", status: "resolved", note: "NOTE-POLLUTED" }, evidence: "风声" }, "invalid-id"],
    [{ id: "b", op: { op: "addThread", threadId: "constructor", note: "x" }, evidence: "风声" }, "model-op-not-allowed"],
    [{ id: "c", op: { op: "learnFact", characterId: "rai", factId: "constructor" }, evidence: "风声" }, "invalid-id"],
    [{ id: "d", op: { op: "move", characterId: "rai", toLocationId: "toString" }, evidence: "风声" }, "invalid-id"],
    [{ id: "e", op: { op: "setRelationship", characterId: "constructor", targetId: "mira", stance: "neutral", trust: 0 }, evidence: "风声" }, "invalid-id"],
    [{ id: "f", op: { op: "introduceCharacter", characterId: "__proto__", name: "甲", locationId: "dock" }, evidence: "风声" }, "invalid-id"],
    [{ id: "g", op: { op: "addFact", factId: "__proto__", content: "x", certainty: 0.5 }, evidence: "风声" }, "invalid-id"],
    [{ id: "h", op: { op: "removeFact", factId: "f1" }, evidence: "风声" }, "model-op-not-allowed"],
  ];
  for (const [op, code] of evilModel) {
    const r = validateOperations(s, [op], modelCtx);
    assert.equal(r.ok, false, "模型恶意 op 必须被拒：" + JSON.stringify(op));
    assert.ok(r.errors.some(e => e.code === code || e.code === "invalid-id"), "错误码应含 " + code + "，实际 " + JSON.stringify(r.errors));
  }
  const rUser = validateOperations(s, [{ id: "u1", op: { op: "setMood", characterId: "__proto__", mood: "PWNED" } }], userCtx);
  assert.equal(rUser.ok, false); assert.ok(rUser.errors.some(e => e.code === "invalid-id"));
  const rUserRel = validateOperations(s, [{ id: "u2", op: { op: "setRelationship", characterId: "constructor", targetId: "mira", stance: "neutral", trust: 0 } }], userCtx);
  assert.equal(rUserRel.ok, false); assert.ok(rUserRel.errors.some(e => e.code === "invalid-id"));
  const rUserThread = validateOperations(s, [{ id: "u3", op: { op: "advanceThread", threadId: "__proto__", status: "resolved", note: "x" } }], userCtx);
  assert.equal(rUserThread.ok, false); assert.ok(rUserThread.errors.some(e => e.code === "invalid-id"));
  // 直接对未校验输入调用 applyOperations（模拟导入重放）：不抛错、不污染原型、不写原型键
  const beforeProtoMood = ({} as Record<string, unknown>).mood;
  const malicious: DeltaOperation[] = [
    { id: "x1", op: { op: "advanceThread", threadId: "__proto__", status: "resolved", note: "NOTE-POLLUTED" } } as never,
    { id: "x2", op: { op: "setMood", characterId: "__proto__", mood: "PWNED" } } as never,
    { id: "x3", op: { op: "setAliveStatus", characterId: "constructor", status: "dead" } } as never,
    { id: "x4", op: { op: "setRelationship", characterId: "__proto__", targetId: "mira", stance: "neutral", trust: 0 } } as never,
    { id: "x5", op: { op: "introduceCharacter", characterId: "__proto__", locationId: "dock", purpose: "x" } } as never,
    { id: "x6", op: { op: "addFact", factId: "__proto__", content: "EVIL", certainty: 1 } } as never,
    { id: "x7", op: { op: "addThread", threadId: "constructor", status: "open", note: "EVIL" } } as never,
    { id: "x8", op: { op: "addLocation", locationId: "__proto__" } } as never,
    { id: "x9", op: { op: "move", characterId: "rai", toLocationId: "__proto__" } } as never,
    { id: "x10", op: { op: "learnFact", characterId: "rai", factId: "__proto__" } } as never,
  ];
  const st = applyOperations(s, malicious, 9);
  assert.equal(({} as Record<string, unknown>).mood, beforeProtoMood, "Object.prototype.mood 不得被污染");
  assert.equal(Object.hasOwn(Object.prototype, "mood"), false);
  assert.equal(Object.hasOwn(Object.prototype, "status"), false);
  assert.equal(Object.hasOwn(Object.prototype, "note"), false);
  assert.equal(Object.hasOwn(Object.prototype, "locationId"), false);
  assert.equal(Object.hasOwn(Object.prototype, "lastChangedSeq"), false);
  assert.equal(Object.hasOwn(Object.prototype, "condition"), false);
  assert.equal((Object as unknown as Record<string, unknown>).mood, undefined, "Object 构造函数不得被污染");
  assert.equal(Object.hasOwn(st.characters, "__proto__"), false);
  assert.equal(Object.hasOwn(st.threads, "__proto__"), false);
  assert.equal(Object.hasOwn(st.facts, "__proto__"), false);
  assert.equal(Object.hasOwn(st.locations, "__proto__"), false);
  assert.deepEqual(Object.keys(st.characters).sort(), ["mira", "rai"]);
  assert.deepEqual(Object.keys(st.threads), ["t1"]);
  assert.deepEqual(Object.keys(st.facts), ["f1"]);
  assert.equal(st.characters.rai!.locationId, "dock");
  assert.deepEqual(st.characters.rai!.knows, []);
  // replay 同样安全：恶意事件不会污染原型
  const events: EventRecord[] = [{ seq: 1, scriptId: "w", branchId: "b", turnId: null, source: "model", operations: malicious, createdAt: "" }];
  const rp = replay(events, s);
  assert.equal(Object.hasOwn(Object.prototype, "status"), false);
  assert.equal(Object.hasOwn(rp.characters, "__proto__"), false);
});

test("P1-2 removeFact 逆操作恢复事实与所有角色的 knows", () => {
  const before = base();
  before.characters.rai!.knows = ["f1"];
  const ops: DeltaOperation[] = [{ id: "rf", op: { op: "removeFact", factId: "f1" } }];
  const after = applyOperations(before, ops, 1);
  assert.equal(Object.hasOwn(after.facts, "f1"), false);
  assert.deepEqual(after.characters.rai!.knows, []); assert.deepEqual(after.characters.mira!.knows, []);
  const inv = invertOperations(before, ops);
  assert.equal(inv.length, 3, "应生成 addFact + 2 个 learnFact");
  assert.ok(inv.some(o => o.op.op === "addFact"));
  assert.equal(inv.filter(o => o.op.op === "learnFact").length, 2);
  const back = applyOperations(after, inv, 2);
  assert.deepEqual(back.facts.f1, { content: "灯塔下藏着账本", certainty: 1 });
  assert.deepEqual(back.characters.rai!.knows, ["f1"]);
  assert.deepEqual(back.characters.mira!.knows, ["f1"]);
  const stripMeta = (x: unknown): string => JSON.stringify(x, (k, v) => (k === "lastChangedSeq" || k === "seq") ? undefined : v);
  assert.equal(stripMeta(back), stripMeta(before), "撤销 removeFact 后状态（除序号元数据）应与之前一致");
  // 逆操作 id 唯一
  assert.equal(new Set(inv.map(o => o.id)).size, inv.length);
  // 同批 addFact + learnFact 逆向仍正确（不影响既有行为）
  const s2 = base();
  const batch: DeltaOperation[] = [
    { id: "f-new", op: { op: "addFact", factId: "f-tmp", content: "临时事实", certainty: 0.5 } },
    { id: "l-new", op: { op: "learnFact", characterId: "rai", factId: "f-tmp" } },
  ];
  const after2 = applyOperations(s2, batch, 1);
  const inv2 = invertOperations(s2, batch);
  const reverted = applyOperations(after2, inv2, 2);
  assert.deepEqual(reverted.facts, s2.facts);
  assert.equal(reverted.characters.rai!.knows.includes("f-tmp"), false);
});

test("P2-1 校验链：空正文/证据、空 blocks、畸形场记、空 cast、模型 addFact 覆盖", () => {
  const s = base();
  // evidence：turnText 为空时模型操作必须报错（不再跳过包含检查）
  const emptyText = validateOperations(s, [{ id: "e1", op: { op: "setMood", characterId: "rai", mood: "愤怒" }, evidence: "完全不存在的依据" }], { cast: ["rai"], turnText: "", source: "model" });
  assert.equal(emptyText.ok, false); assert.ok(emptyText.errors.some(e => e.code === "evidence-not-found"));
  const badEv = validateOperations(s, [{ id: "e2", op: { op: "setMood", characterId: "rai", mood: "愤怒" }, evidence: "不存在" }], { cast: ["rai"], turnText: "码头风声", source: "model" });
  assert.equal(badEv.ok, false); assert.ok(badEv.errors.some(e => e.code === "evidence-not-found"));
  const okEv = validateOperations(s, [{ id: "e3", op: { op: "setMood", characterId: "rai", mood: "愤怒" }, evidence: "码头" }], { cast: ["rai"], turnText: "码头风声", source: "model" });
  assert.equal(okEv.ok, true, JSON.stringify(okEv.errors));
  // 空 cast 视为无人可行动 / 可对白
  const emptyCastOp = validateOperations(s, [{ id: "c1", op: { op: "setMood", characterId: "mira", mood: "愤怒" }, evidence: "码头" }], { cast: [], turnText: "码头风声", source: "model" });
  assert.equal(emptyCastOp.ok, false); assert.ok(emptyCastOp.errors.some(e => e.code === "not-in-scene"));
  const emptyCastBlock = validateStageBlocks(s, [], [{ kind: "dialogue", characterId: "rai", text: "我还在" }]);
  assert.ok(emptyCastBlock.some(e => e.code === "absent-speaker"));
  // 舞台块结构校验
  assert.ok(validateStageBlocks(s, ["rai"], []).some(e => e.code === "empty-blocks"));
  assert.ok(validateStageBlocks(s, ["rai"], [{ kind: "narration", text: "" }]).some(e => e.code === "empty-block"));
  assert.ok(validateStageBlocks(s, ["rai"], [{ kind: "bogus", text: "x" } as never]).some(e => e.code === "invalid-kind"));
  assert.ok(validateStageBlocks(s, ["rai"], [{ kind: "dialogue", characterId: "", text: "x" }]).some(e => e.code === "dialogue-needs-character"));
  assert.ok(validateStageBlocks(s, ["rai"], [{ kind: "dialogue", characterId: "constructor", text: "x" }]).some(e => e.code === "unknown-speaker"));
  assert.equal(validateStageBlocks(s, ["rai"], [{ kind: "narration", text: "旁白" }, { kind: "dialogue", characterId: "rai", text: "台词" }]).length, 0);
  // normalizeOperations 非法形状：显式错误信号（经 validateOperations 成为 invalid-operations）
  for (const raw of [null, undefined, 42, "not-an-array", { ops: [{ id: "x", op: { op: "setMood", characterId: "rai", mood: "x" } }] }, { operations: "oops" }, { op: "setMood" }]) {
    const checked = normalizeOperationsChecked(raw);
    assert.equal(checked.ok, false, "非法形状应报错：" + JSON.stringify(raw));
    assert.ok(checked.error && checked.error.length > 0);
    const arr = normalizeOperations(raw);
    assert.ok(normalizationErrorOf(arr), "normalizeOperations 应附带错误标记");
    const r = validateOperations(s, arr, { cast: ["rai"], turnText: "码头", source: "model" });
    assert.equal(r.ok, false, "非法形状经 validateOperations 必须失败：" + JSON.stringify(raw));
    assert.ok(r.errors.some(e => e.code === "invalid-operations"));
  }
  assert.equal(normalizeOperationsChecked({ operations: [] }).ok, true);
  assert.equal(normalizeOperationsChecked([]).ok, true);
  assert.equal(normalizationErrorOf(normalizeOperations({ operations: [] })), null);
  assert.deepEqual(normalizeOperations({ operations: [] }), []);
  const validArr = [{ id: "x", op: { op: "setMood", characterId: "rai", mood: "x" } }];
  assert.equal(normalizeOperations(validArr), validArr, "合法数组原样返回");
  // 模型 addFact 不得覆盖已有事实；user / system 允许
  const existing: DeltaOperation = { id: "mf", op: { op: "addFact", factId: "f1", content: "被改写", certainty: 0.9 } };
  const modelAdd = validateOperations(s, [{ ...existing, evidence: "码头" }], { cast: ["rai"], turnText: "码头", source: "model" });
  assert.equal(modelAdd.ok, false); assert.ok(modelAdd.errors.some(e => e.code === "fact-exists"));
  assert.equal(validateOperations(s, [{ evidence: "码头", id: "uf", op: { op: "addFact", factId: "f1", content: "被改写", certainty: 0.9 } }], { cast: ["rai"], turnText: "", source: "user" }).ok, true, "user 允许修订既有事实");
  assert.equal(validateOperations(s, [{ id: "sf", op: { op: "addFact", factId: "f1", content: "被改写", certainty: 0.9 } }], { cast: [], turnText: "", source: "system" }).ok, true, "system 允许修订既有事实");
  // 模型同批 addFact 新事实 + learnFact 引用仍合法；重复 addFact 同 id 第二次报错
  const batch = validateOperations(s, [
    { id: "n1", op: { op: "addFact", factId: "f-new", content: "新事实", certainty: 0.8 }, evidence: "码头" },
    { id: "n2", op: { op: "learnFact", characterId: "rai", factId: "f-new" }, evidence: "码头" },
  ], { cast: ["rai"], turnText: "码头", source: "model" });
  assert.equal(batch.ok, true, JSON.stringify(batch.errors));
  const dupAdd = validateOperations(s, [
    { id: "d1", op: { op: "addFact", factId: "f-new2", content: "A", certainty: 0.8 }, evidence: "码头" },
    { id: "d2", op: { op: "addFact", factId: "f-new2", content: "B", certainty: 0.8 }, evidence: "码头" },
  ], { cast: ["rai"], turnText: "码头", source: "model" });
  assert.equal(dupAdd.ok, false); assert.ok(dupAdd.errors.some(e => e.code === "fact-exists"));
});

test("P2-2 上下文预算：summary 扣 lore、rules/scene 分项截断+记录、总上限含分隔符、硬下限明确记录", () => {
  const s = base();
  const script: ScriptMeta = { id: "w", title: "测试", premise: "前提", style: "克制", narratorTone: "第三人称", rules: ["规则一"] };
  const scene: SceneMeta = { id: "s1", scriptId: "w", chapterId: "c1", title: "码头", locationId: "dock", time: "夜", mood: "紧张", goal: "找到线索", entryCondition: "", exitCondition: "", cast: ["rai"], state: "open", summary: "", order: 0 };
  const threads: ThreadMeta[] = [{ id: "t1", scriptId: "w", title: "线索", status: "open", note: "", relatedCharacters: [] }];
  // 原审计场景（required≈126、lore=500、recent=2703、total=3500 曾输出 3629）：修正后 summary 优先于 lore，总注入不超上限
  const lore: LoreEntry[] = [{ id: "l0", scriptId: "w", title: "设定", content: "很长的设定内容".repeat(130), keys: ["码头"], constant: true }];
  const recent = [0, 1, 2].map(i => ({ index: i, text: "旧原文".repeat(300) }));
  const tight = buildContext({ script, scene, state: s, characters: s.characters, threads, recent, summaries: { chapter: "摘要".repeat(200) }, lore, retrievedLore: lore, budget: { total: 3500 } });
  assert.ok(tight.totalTokens <= 3500, "总注入不得超过 budget.total（含分隔符）：" + tight.totalTokens);
  assert.equal(tight.totalTokens, estimateTokens(tight.systemText), "totalTokens 应与 systemText 实际估算一致（含分隔符）");
  const summarySec = tight.sections.find(x => x.key === "summary");
  assert.ok(summarySec, "有剩余额度时摘要仍应注入");
  assert.equal(summarySec!.tokens, 300, "摘要优先级高于 lore，应完整保留 300");
  const loreSec = tight.sections.find(x => x.key === "lore");
  assert.ok(loreSec && loreSec.tokens < 500, "lore 是低优先级，应按剩余额度截断：" + loreSec?.tokens);
  assert.ok(tight.dropped.some(d => d.what.includes("设定/旧记忆检索") && (d.what.includes("剩余预算") || d.reason.includes("剩余预算"))), "lore 裁剪应记入 dropped：" + JSON.stringify(tight.dropped));
  // 进一步压缩剩余预算：摘要也应按剩余额度截断（绝不超出 budget.total）
  const hugeRecent = [0, 1, 2].map(i => ({ index: i, text: "旧原文".repeat(360) }));
  const throttled = buildContext({ script, scene, state: s, characters: s.characters, threads, recent: hugeRecent, summaries: { chapter: "摘要".repeat(200) }, lore, retrievedLore: lore, budget: { total: 3500 } });
  assert.ok(throttled.totalTokens <= 3500, "总注入不得超过 budget.total：" + throttled.totalTokens);
  assert.equal(throttled.totalTokens, estimateTokens(throttled.systemText));
  const thSum = throttled.sections.find(x => x.key === "summary");
  assert.ok(thSum && thSum.tokens < 300, "摘要应按剩余额度截断：" + thSum?.tokens);
  assert.ok(throttled.dropped.some(d => d.what.startsWith("摘要") && (d.what.includes("剩余预算") || d.reason.includes("剩余预算"))), "摘要截断应记入 dropped：" + JSON.stringify(throttled.dropped));
  assert.ok(!throttled.sections.some(x => x.key === "lore"), "lore 为最低优先级，应被优先裁掉");
  // 去掉 lore 时总额度充足，摘要不被截断
  const noLore = buildContext({ script, scene, state: s, characters: s.characters, threads, recent, summaries: { chapter: "摘要".repeat(200) }, lore: [], budget: { total: 3500 } });
  assert.ok(noLore.totalTokens <= 3500);
  assert.equal(noLore.sections.find(x => x.key === "summary")!.tokens, 300);
  // rules / scene 超分项上限：截断到上限并写入 dropped，必带段仍保留
  const longScript: ScriptMeta = { ...script, rules: ["超长规则".repeat(400)] };
  const longScene: SceneMeta = { ...scene, entryCondition: "超长进入条件".repeat(200), exitCondition: "超长退出条件".repeat(200), ensemble: ["群像".repeat(400)] };
  const capped = buildContext({ script: longScript, scene: longScene, state: s, characters: s.characters, threads, recent: [], summaries: {}, lore: [] });
  const rulesSec = capped.sections.find(x => x.key === "rules")!;
  const sceneSec = capped.sections.find(x => x.key === "scene")!;
  assert.ok(rulesSec && rulesSec.tokens <= 400, "rules 应截断到分项上限 400，实际 " + rulesSec?.tokens);
  assert.ok(sceneSec && sceneSec.tokens <= 300, "scene 应截断到分项上限 300，实际 " + sceneSec?.tokens);
  assert.ok(capped.dropped.some(d => d.what.includes("rules")), "rules 截断应记入 dropped：" + JSON.stringify(capped.dropped.map(d => d.what)));
  assert.ok(capped.dropped.some(d => d.what.includes("scene")), "scene 截断应记入 dropped");
  assert.ok(capped.totalTokens <= capped.manifest.budget.total, "分项截断后总预算应满足：" + capped.totalTokens);
  assert.equal(capped.totalTokens, estimateTokens(capped.systemText));
  // 必带 1-4 永不整段裁（总预算极小时仍保留四段），但硬下限溢出需明确记录
  const squeezed = buildContext({ script, scene, state: s, characters: s.characters, threads, recent: [], summaries: {}, lore: [], budget: { total: 10 } });
  for (const k of ["rules", "scene", "states", "threads"]) assert.ok(squeezed.sections.some(sec => sec.key === k), "必带段 " + k + " 应保留");
  assert.ok(squeezed.totalTokens > 10);
  assert.ok(squeezed.dropped.some(d => d.what === "必带段落"));
  assert.ok(squeezed.dropped.some(d => d.what === "总输入" && d.reason.includes("硬下限")));
  // recent 至少 3 条为硬下限：即使超总预算也保留并明确记录（最近原文（硬下限）/总输入）
  const floorBuilt = buildContext({ script, scene, state: s, characters: s.characters, threads, recent, summaries: { chapter: "摘要" }, lore, retrievedLore: lore, budget: { total: 500, recent: 100, summary: 50, lore: 50 } });
  const recentSec = floorBuilt.sections.find(x => x.key === "recent");
  assert.ok(recentSec && recentSec.text.split("\n").filter(Boolean).length >= 3, "最近原文至少保留 3 条");
  assert.ok(floorBuilt.dropped.some(d => d.what === "最近原文（硬下限）"), "硬下限应记入 dropped：" + JSON.stringify(floorBuilt.dropped));
  assert.ok(floorBuilt.dropped.some(d => d.what === "总输入"), "硬下限溢出应记入 总输入");
  assert.equal(floorBuilt.totalTokens, estimateTokens(floorBuilt.systemText));
  // persona：正常短规则在规则预算内注入；rules 截断时不再误丢 / 误注入
  const persona = { address: "小岚", name: "阿岚", catchphrase: "慢慢来", petPeeves: "不要叫我老板", playPreferences: "轻松悬疑" };
  const withPersona = buildContext({ script, scene, state: s, characters: s.characters, threads, recent: [], summaries: {}, lore: [], persona });
  const rSec = withPersona.sections.find(x => x.key === "rules")!;
  assert.ok(rSec.text.includes("【用户档案】"));
  assert.ok(rSec.tokens <= 400, "含 persona 的规则段不超 rules 预算：" + rSec.tokens);
  const tiny = buildContext({ script, scene, state: s, characters: s.characters, threads, recent: [], summaries: {}, lore: [], persona, budget: { rules: 20 } });
  const tinyNoPersona = buildContext({ script, scene, state: s, characters: s.characters, threads, recent: [], summaries: {}, lore: [], budget: { rules: 20 } });
  assert.equal(tiny.sections.find(x => x.key === "rules")!.text, tinyNoPersona.sections.find(x => x.key === "rules")!.text, "persona 不改变既有规则文本");
  assert.ok(!tiny.sections.find(x => x.key === "rules")!.text.includes("【用户档案】"));
  assert.ok(tiny.dropped.some(d => d.what === "用户档案"));
  assert.ok(tiny.sections.find(x => x.key === "rules")!.tokens <= 20);
  // 分隔符：多段拼接的 totalTokens 计入 separators
  assert.equal(estimateTokens("😀"), 1, "astral 字符按 1 个码点计");
  assert.equal(estimateTokens(""), 0); assert.equal(estimateTokens("雷伊"), 2); assert.equal(estimateTokens("abcd"), 1);
});

test("P2-3 引擎层撤销：removeRelationship、逐 op 中间状态辅助、唯一 id", () => {
  const before = base();
  const modelCtx = { cast: ["rai", "mira"], turnText: "码头", source: "model" as const };
  const userCtx = { cast: ["rai", "mira"], turnText: "", source: "user" as const };
  // setRelationship 原本无关系 → 逆操作必须是 removeRelationship
  const setRel: DeltaOperation = { id: "sr", op: { op: "setRelationship", characterId: "rai", targetId: "mira", stance: "friendly", trust: 10 } };
  const afterSet = applyOperations(before, [setRel], 1);
  const invSet = invertOperations(before, [setRel]);
  assert.equal(invSet.length, 1); assert.equal(invSet[0]!.op.op, "removeRelationship");
  const back = applyOperations(afterSet, invSet, 2);
  assert.deepEqual(back.characters.rai!.relationships, [], "撤销后不应残留 neutral/0 关系");
  const stripMeta = (x: unknown): string => JSON.stringify(x, (k, v) => (k === "lastChangedSeq" || k === "seq") ? undefined : v);
  assert.equal(stripMeta(back), stripMeta(before));
  // removeRelationship 校验：user/system 可用、模型禁用
  const rmOp: DeltaOperation = { id: "rr", op: { op: "removeRelationship", characterId: "rai", targetId: "mira" } };
  assert.equal(validateOperations(afterSet, [rmOp], userCtx).ok, true);
  const modelRm = validateOperations(afterSet, [{ ...rmOp, evidence: "码头" }], modelCtx);
  assert.equal(modelRm.ok, false); assert.ok(modelRm.errors.some(e => e.code === "model-op-not-allowed"));
  assert.equal(validateOperations(before, [{ id: "rr2", op: { op: "removeRelationship", characterId: "rai", targetId: "mira" } }], { cast: [], turnText: "", source: "system" }).ok, true);
  // removeRelationship 应用 + diff + 逆操作恢复原关系
  const afterRm = applyOperations(afterSet, [rmOp], 2);
  assert.deepEqual(afterRm.characters.rai!.relationships, []);
  const diffRm = diffOperations(afterSet, afterRm, [rmOp], 2);
  assert.equal(diffRm.length, 1); assert.equal(diffRm[0]!.kind, "removeRelationship");
  assert.equal(diffRm[0]!.targetId, "mira");
  assert.equal(diffRm[0]!.before, "friendly · 信任 10"); assert.equal(diffRm[0]!.after, null);
  assert.equal(diffRm[0]!.noop, undefined);
  const invRm = invertOperations(afterSet, [rmOp]);
  assert.equal(invRm.length, 1); assert.equal(invRm[0]!.op.op, "setRelationship");
  const restored = applyOperations(afterRm, invRm, 3);
  assert.equal(restored.characters.rai!.relationships.length, 1);
  assert.equal(restored.characters.rai!.relationships[0]!.stance, "friendly"); assert.equal(restored.characters.rai!.relationships[0]!.trust, 10);
  // 删除不存在的关系为无变化（noop）且无逆操作
  const rmAbsent = applyOperations(before, [rmOp], 1);
  assert.equal(diffOperations(before, rmAbsent, [rmOp], 1)[0]!.noop, true);
  assert.equal(invertOperations(before, [rmOp]).length, 0);
  // 同事件内同字段多次修改：单 op 撤销按该 op 执行前的中间状态
  const moves: DeltaOperation[] = [
    { id: "m1", op: { op: "move", characterId: "rai", toLocationId: "tower" } },
    { id: "m2", op: { op: "move", characterId: "rai", toLocationId: "dock" } },
  ];
  const afterMoves = applyOperations(before, moves, 1);
  assert.equal(afterMoves.characters.rai!.locationId, "dock");
  const mid = stateBeforeOperation(before, moves, 1);
  assert.equal(mid.characters.rai!.locationId, "tower");
  const invIdx1 = invertOperationAt(before, moves, 1);
  assert.equal(invIdx1.length, 1); assert.equal(invIdx1[0]!.op.op, "move");
  assert.equal((invIdx1[0]!.op as { toLocationId: string }).toLocationId, "tower", "撤销第 2 个 move 应回到 tower 而不是事件前的 dock");
  assert.equal(applyOperations(afterMoves, invIdx1, 2).characters.rai!.locationId, "tower");
  const invIdx0 = invertOperationAt(before, moves, 0);
  assert.equal((invIdx0[0]!.op as { toLocationId: string }).toLocationId, "dock");
  assert.equal(invertOperationAt(before, moves, 9).length, 0);
  // 整批反转仍回到事件前
  const whole = applyOperations(afterMoves, invertOperations(before, moves), 2);
  assert.equal(whole.characters.rai!.locationId, "dock");
  // 逆操作 id 唯一（缺省 id / 重复 id / 一个 op 生成多条逆操作）
  const noId = [
    { op: { op: "setMood", characterId: "rai", mood: "紧张" } },
    { op: { op: "move", characterId: "rai", toLocationId: "tower" } },
  ] as unknown as DeltaOperation[];
  const invNoId = invertOperations(before, noId);
  assert.equal(invNoId.length, 2);
  assert.equal(new Set(invNoId.map(o => o.id)).size, 2, "缺省 id 的批量逆操作 id 必须唯一：" + JSON.stringify(invNoId.map(o => o.id)));
  const dupIds = [
    { id: "same", op: { op: "setMood", characterId: "rai", mood: "紧张" } },
    { id: "same", op: { op: "setMood", characterId: "mira", mood: "紧张" } },
  ] as DeltaOperation[];
  const invDup = invertOperations(before, dupIds);
  assert.equal(new Set(invDup.map(o => o.id)).size, invDup.length, "重复原 id 的逆操作 id 也必须唯一");
  // 撤销 removeFact（多个角色知道）生成的多个逆 op id 唯一且可按序重放（validate 通过）
  const sKnow = base(); sKnow.characters.rai!.knows = ["f1"];
  const invKnow = invertOperations(sKnow, [{ id: "rf", op: { op: "removeFact", factId: "f1" } }]);
  assert.equal(new Set(invKnow.map(o => o.id)).size, invKnow.length);
  const afterRem = applyOperations(sKnow, [{ id: "rf", op: { op: "removeFact", factId: "f1" } }], 1);
  const check = validateOperations(afterRem, invKnow, { cast: [], turnText: "", source: "system" });
  assert.equal(check.ok, true, JSON.stringify(check.errors));
});

test("P3 引擎细节：未知字段、stance 必填、certainty 严格 number、diff noop、replay 顺序、retrieveLore 降噪、FTS 安全", () => {
  const s = base();
  const ctx = { cast: ["rai", "mira"], turnText: "码头", source: "model" as const };
  const ev = "码头";
  // 未知字段拒绝（op 内 / 外层）
  const unknownOpField = validateOperations(s, [{ id: "x", op: { op: "setMood", characterId: "rai", mood: "愤怒", extraUnknown: 1 }, evidence: ev }], ctx);
  assert.equal(unknownOpField.ok, false); assert.ok(unknownOpField.errors.some(e => e.code === "unknown-field"));
  const unknownWrapField = validateOperations(s, [{ id: "x", op: { op: "setMood", characterId: "rai", mood: "愤怒" }, evidence: ev, extra: true }], ctx);
  assert.equal(unknownWrapField.ok, false); assert.ok(unknownWrapField.errors.some(e => e.code === "unknown-field"));
  // stance 必填（缺失不再是 neutral）
  const noStance = validateOperations(s, [{ id: "r", op: { op: "setRelationship", characterId: "rai", targetId: "mira", trust: 0 }, evidence: ev }], ctx);
  assert.equal(noStance.ok, false); assert.ok(noStance.errors.some(e => e.code === "invalid-stance"));
  // trust / certainty 严格 number
  const badTrust = validateOperations(s, [{ id: "r2", op: { op: "setRelationship", characterId: "rai", targetId: "mira", stance: "neutral", trust: "0" }, evidence: ev }], ctx);
  assert.equal(badTrust.ok, false); assert.ok(badTrust.errors.some(e => e.code === "invalid-trust"));
  const strCert = validateOperations(s, [{ id: "f", op: { op: "addFact", factId: "f-str", content: "字符串确定性", certainty: "0.9" }, evidence: ev }], ctx);
  assert.equal(strCert.ok, false); assert.ok(strCert.errors.some(e => e.code === "invalid-fact"));
  const numCert = validateOperations(s, [{ id: "f2", op: { op: "addFact", factId: "f-num", content: "数字确定性", certainty: 0.9 }, evidence: ev }], ctx);
  assert.equal(numCert.ok, true, JSON.stringify(numCert.errors));
  // 未知 op 类型（不含 characterId 的全局未知 op 也明确报 unknown-op）
  const unknownKind = validateOperations(s, [{ id: "u", op: { op: "teleport", characterId: "rai" }, evidence: ev }], ctx);
  assert.equal(unknownKind.ok, false); assert.ok(unknownKind.errors.some(e => e.code === "unknown-op"));
  // diff noop：addItem 已有 / move 同地点 / addGoal 已有；真实变化 noop 不置位
  const noops: DeltaOperation[] = [
    { id: "i1", op: { op: "addItem", characterId: "rai", item: "钥匙" } },
    { id: "i2", op: { op: "move", characterId: "rai", toLocationId: "dock" } },
    { id: "i3", op: { op: "addGoal", characterId: "rai", goal: "查清真相" } },
    { id: "i4", op: { op: "removeItem", characterId: "rai", item: "不存在" } },
  ];
  const afterNoops = applyOperations(s, noops, 1);
  const dNo = diffOperations(s, afterNoops, noops, 1);
  assert.equal(dNo.length, noops.length, "diff 下标必须与 ops 一一对应");
  for (const d of dNo) assert.equal(d.noop, true, "无实际变化应标 noop：" + d.kind);
  const realOps: DeltaOperation[] = [
    { id: "r1", op: { op: "addItem", characterId: "rai", item: "新物品" } },
    { id: "r2", op: { op: "advanceThread", threadId: "t1", status: "open", note: "仅备注变化" } },
  ];
  const afterReal = applyOperations(s, realOps, 1);
  const dReal = diffOperations(s, afterReal, realOps, 1);
  assert.equal(dReal.length, 2);
  assert.equal(dReal[0]!.noop, undefined); assert.equal(dReal[0]!.after, "新物品");
  assert.equal(dReal[1]!.noop, undefined, "仅 note 变化的 advanceThread 不应判为 noop");
  // replay 乱序防御：与升序结果一致
  const e1: EventRecord = { seq: 1, scriptId: "w", branchId: "b", turnId: null, source: "model", operations: [{ id: "a", op: { op: "setMood", characterId: "rai", mood: "一" } }], createdAt: "" };
  const e2: EventRecord = { seq: 2, scriptId: "w", branchId: "b", turnId: null, source: "model", operations: [{ id: "b", op: { op: "setMood", characterId: "rai", mood: "二" } }], createdAt: "" };
  assert.equal(replay([e2, e1], s, 1).characters.rai!.mood, "一");
  assert.equal(replay([e2, e1], s, 1).seq, 1);
  assert.equal(replay([e2, e1], s).characters.rai!.mood, "二");
  assert.equal(replay([e2, e1], s).seq, 2);
  assert.deepEqual(replay([e1, e2], s), replay([e2, e1], s));
  // retrieveLore 降噪：ASCII 词按词边界匹配，cast id 'rai' 不再命中 brain/train；CJK 子串仍命中；constant 始终保留
  const scene: SceneMeta = { id: "s1", scriptId: "w", chapterId: "c1", title: "夜", locationId: "dock", time: "夜", mood: "紧张", goal: "", entryCondition: "", exitCondition: "", cast: ["rai"], state: "open", summary: "", order: 0 };
  const lore: LoreEntry[] = [
    { id: "l-rain", scriptId: "w", title: "Weather", content: "the brain and the train in the rain", keys: ["rain"], constant: false },
    { id: "l-hit", scriptId: "w", title: "关于雷伊", content: "雷伊的档案", keys: ["rai"], constant: false },
    { id: "l-cn", scriptId: "w", title: "夜行", content: "夜里的码头", keys: ["夜"], constant: false },
    { id: "l-const", scriptId: "w", title: "世界规则", content: "魔法需要代价", keys: [], constant: true },
  ];
  const picked = retrieveLore(lore, scene, { rai: "雷伊" });
  const ids = picked.map(e => e.id).sort();
  assert.deepEqual(ids, ["l-cn", "l-const", "l-hit"], "不应仅因 'rain' 是 'brain/train' 子串而命中 l-rain；实际 " + JSON.stringify(ids));
  // FTS 查询特殊字符仍安全（不出现未转义操作符）
  const q = buildFtsQuery(["\"quoted\" OR NEAR(a*b) [x] -y:z ^~\\", "雷伊在码头"])!;
  assert.ok(q); assert.ok(!/(^|\s)OR\s+"OR"/.test(q));
  assert.ok(q.includes('"雷伊"') && q.includes('"码头"'));
  assert.equal(buildFtsQuery([""]), null);
  assert.ok(buildSearchGrams("雷伊 码头 abc").includes("雷伊"));
  // personaLineForContext 空档案不产生行
  assert.equal(personaLineForContext(undefined), "");
  assert.equal(personaLineForContext({}), "");
});

test("P2-1 补：模型多余的 evidence_note / op 内额外字段归一化时丢弃；evidence 标点/单字近似引用可通过，明显编造仍拒绝", () => {
  const s = base();
  const turnText = "雾贴着地面漫过门槛。偏门我量过了。进来的脚印踩在旧灰上，出去的没有——两天半里头，进去的人还没出来。";
  const rawOps = [
    { id: "op-1", evidence_note: "多写的说明", evidence: "进来的人还没出来", op: { op: "setMood", characterId: "rai", mood: "紧张", reason: "多写字段" } },
    { id: "op-2", evidence: "偏门我量过了 进来的脚印踩在旧灰上 出去的没有", op: { op: "setMood", characterId: "mira", mood: "戒备" } },
  ];
  const clean = sanitizeModelOperations(rawOps) as { evidence_note?: string; op: { reason?: string; mood?: string } }[];
  assert.equal(clean[0]!.evidence_note, undefined, "操作顶层多余字段应被丢弃");
  assert.equal(clean[0]!.op.reason, undefined, "op 内多余字段应被丢弃");
  assert.equal(clean[0]!.op.mood, "紧张", "已知字段保留");
  const v = validateOperations(s, clean, { cast: ["rai", "mira"], turnText, source: "model" });
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  const bad = validateOperations(s, [{ id: "op-bad", evidence: "进来的人已经全跑光了", op: { op: "setMood", characterId: "rai", mood: "害怕" } }], { cast: ["rai", "mira"], turnText, source: "model" });
  assert.equal(bad.ok, false, "明显编造的依据仍应拒绝");
  assert.ok(bad.errors.some(e => e.code === "evidence-not-found"));
  // 保留归一化错误标记
  const invalid = sanitizeModelOperations(normalizeOperations({ ops: [] }));
  assert.ok(normalizationErrorOf(invalid));
});
