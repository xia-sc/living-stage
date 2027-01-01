// 上下文预算可配置：总量分项缩放、设置持久化与校验、TurnRunner 传入 budget 并随预算调整压缩窗口。
import test from "node:test";
import assert from "node:assert/strict";
import { openDatabase, Repo, TurnRunner, scriptedAdapter, saveModelSettings, getModelSettings, publicSettings, getContextBudget, ModelSettingsError } from "../packages/server/src/index.ts";
import { DEFAULT_BUDGET, MIN_CONTEXT_BUDGET, MAX_CONTEXT_BUDGET, CONTEXT_BUDGET_PRESETS, budgetForTotal, buildContext, type Budget } from "../packages/engine/src/index.ts";
import type { ScriptMeta, StageBlock } from "../packages/engine/src/index.ts";

function makeScript() {
  const db = openDatabase(":memory:");
  const repo = new Repo(db);
  const scriptId = "cb1";
  const meta: ScriptMeta = { id: scriptId, title: "预算测试", premise: "测试上下文预算", style: "克制", narratorTone: "第三人称", rules: ["不替玩家角色做决定"] };
  const { branchId } = repo.createScript({
    meta,
    characters: [
      { id: "rai", name: "雷伊", profile: { role: "调查员" }, state: { locationId: "dock", goals: ["查清真相"], mood: "警觉" } },
      { id: "mira", name: "米拉", profile: { role: "守卫" }, state: { locationId: "dock" } },
    ],
    locations: [{ id: "dock", name: "旧码头", description: "潮湿木板", exits: [], conditions: [] }],
    chapters: [{ id: "c1", scriptId, title: "第一章", goal: "找到账本", synopsis: "", state: "open", summary: "" }],
    scenes: [{ id: "s1", scriptId, chapterId: "c1", title: "旧码头", locationId: "dock", time: "深夜", mood: "潮冷", goal: "接近灯塔", entryCondition: "", exitCondition: "", cast: ["rai", "mira"], state: "open", summary: "", order: 0 }],
    lore: [{ id: "l1", scriptId, title: "海雾", content: "夜里海雾会吞没灯光", keys: ["码头"], constant: false }],
    threads: [{ id: "t1", scriptId, title: "失踪的账本", status: "open", relatedCharacters: ["rai"], note: "" }],
  });
  return { db, repo, scriptId, branchId };
}

test("上下文预算 ① budgetForTotal：默认档不变，8000/16000 分项按比例缩放且分项之和等于总量，maxCharacters 保持 6", () => {
  assert.deepEqual(budgetForTotal(DEFAULT_BUDGET.total), DEFAULT_BUDGET);
  const b8: Budget = budgetForTotal(8000);
  assert.equal(b8.total, 8000);
  assert.equal(b8.maxCharacters, 6);
  assert.ok(b8.recent > DEFAULT_BUDGET.recent && b8.summary > DEFAULT_BUDGET.summary && b8.lore > DEFAULT_BUDGET.lore && b8.states > DEFAULT_BUDGET.states);
  assert.equal(b8.rules + b8.scene + b8.states + b8.threads + b8.recent + b8.summary + b8.lore, 8000, "分项上限之和应等于总预算");
  const b16 = budgetForTotal(16000);
  assert.equal(b16.total, 16000);
  assert.ok(b16.recent > b8.recent && b16.lore > b8.lore);
  assert.equal(b16.rules + b16.scene + b16.states + b16.threads + b16.recent + b16.summary + b16.lore, 16000);
  // 新增的 32k / 64k / 128k 档位：分项之和等于总量，且默认档与上限已扩展
  for (const total of [32000, 64000, 128000]) {
    const b = budgetForTotal(total);
    assert.equal(b.total, total);
    assert.equal(b.maxCharacters, 6);
    assert.equal(b.rules + b.scene + b.states + b.threads + b.recent + b.summary + b.lore, total, "分项上限之和应等于总预算：" + total);
    assert.ok(b.recent > b16.recent);
  }
  assert.equal(MAX_CONTEXT_BUDGET, 1000000);
  assert.deepEqual([...CONTEXT_BUDGET_PRESETS], [3500, 8000, 16000, 32000, 64000, 128000]);
  // 大预算实际可以注入更多最近原文（不过总上限）
  const script: ScriptMeta = { id: "w", title: "测试", premise: "前提", style: "克制", narratorTone: "第三人称", rules: [] };
  const scene = { id: "s1", scriptId: "w", chapterId: "c1", title: "码头", locationId: "dock", time: "夜", mood: "紧张", goal: "", entryCondition: "", exitCondition: "", cast: ["rai"], state: "open" as const, summary: "", order: 0 };
  const state = { characters: { rai: { id: "rai", locationId: "dock", aliveStatus: "alive" as const, mood: "警觉", goals: [], conditions: [], inventory: [], relationships: [], knows: [] } }, facts: {}, locations: {}, threads: {}, chapterId: "", updatedSeq: 0 };
  const recent = Array.from({ length: 8 }, (_, i) => ({ index: i + 1, text: "第" + (i + 1) + "轮正文。".repeat(60) }));
  const small = buildContext({ script, scene, state: state as never, characters: state.characters as never, threads: [], recent, summaries: {}, lore: [], budget: budgetForTotal(3500) });
  const large = buildContext({ script, scene, state: state as never, characters: state.characters as never, threads: [], recent, summaries: {}, lore: [], budget: budgetForTotal(16000) });
  assert.ok(large.totalTokens > small.totalTokens, "更大预算应注入更多原文");
  assert.ok(large.totalTokens <= 16000 && small.totalTokens <= 3500);
});

test("上下文预算 ② 设置持久化 / 校验 / 默认回退 / 环境变量", () => {
  const db = openDatabase(":memory:"); const repo = new Repo(db);
  const oldEnv = process.env.LIVING_STAGE_CONTEXT_BUDGET;
  try {
    assert.equal(getModelSettings(repo).contextBudget, 3500, "默认 3500");
    assert.equal(getContextBudget(repo), 3500);
    assert.equal(publicSettings(getModelSettings(repo)).contextBudget, 3500);
    const saved = saveModelSettings(repo, { contextBudget: 8000 });
    assert.equal(saved.contextBudget, 8000);
    assert.equal(getContextBudget(repo), 8000);
    assert.equal(publicSettings(saved).contextBudget, 8000);
    const plan8000 = publicSettings(saved).contextBudgetPlan;
    assert.equal(plan8000.total, 8000);
    assert.ok(plan8000.recent > 1200 && plan8000.lore > 500, "publicSettings 应返回缩放后的显示用分项预算");
    const raw = db.prepare("SELECT value_json FROM settings WHERE key = 'model'").get() as { value_json: string };
    assert.equal(JSON.parse(raw.value_json).contextBudget, 8000, "contextBudget 随 model settings 一起持久化");
    for (const bad of [MIN_CONTEXT_BUDGET - 1, MAX_CONTEXT_BUDGET + 1, "abc", NaN]) {
      assert.throws(() => saveModelSettings(repo, { contextBudget: bad as never }), (e: unknown) => e instanceof ModelSettingsError, "非法预算应拒绝：" + String(bad));
    }
    assert.equal(getContextBudget(repo), 8000, "校验失败不覆盖已保存值");
    assert.equal(saveModelSettings(repo, { contextBudget: 128000 }).contextBudget, 128000, "128k 档位可保存");
    assert.equal(saveModelSettings(repo, { contextBudget: MAX_CONTEXT_BUDGET }).contextBudget, MAX_CONTEXT_BUDGET, "100 万上限可保存");
    // 旧版扁平配置无 contextBudget：回退 env 或默认值
    repo.setSetting("model", { baseUrl: "http://127.0.0.1:3425/v1", stageModel: "m", scribeModel: "m", summaryModel: "m" });
    process.env.LIVING_STAGE_CONTEXT_BUDGET = "12000";
    assert.equal(getContextBudget(repo), 12000);
    assert.equal(getModelSettings(repo).contextBudget, 12000);
    delete process.env.LIVING_STAGE_CONTEXT_BUDGET;
    assert.equal(getContextBudget(repo), 3500);
  } finally {
    if (oldEnv === undefined) delete process.env.LIVING_STAGE_CONTEXT_BUDGET; else process.env.LIVING_STAGE_CONTEXT_BUDGET = oldEnv;
    db.close();
  }
});

test("上下文预算 ③ TurnRunner 读取设置 budget；显式 input.budget 仍可覆盖；大预算推迟自动压缩窗口", async () => {
  const { db, repo, scriptId, branchId } = makeScript();
  try {
    const makeLlm = (counter: { summary: number }) => scriptedAdapter((req) => {
      if (req.kind === "stage") return { blocks: [{ kind: "narration", text: "码头的雾又浓了一分。" }] as StageBlock[] };
      if (req.kind === "summary") { counter.summary++; return { summary: "前情摘要" }; }
      return { operations: [] };
    });
    // 默认 3500：manifest 预算为 DEFAULT_BUDGET
    const llmDefault = makeLlm({ summary: 0 });
    const r0 = await new TurnRunner(repo, llmDefault).runTurn({ scriptId, branchId, sceneId: "s1", speaker: "director", input: "开场" });
    assert.equal(r0.status, "ok");
    assert.equal((r0.context as unknown as { budget: Budget }).budget.total, 3500);
    assert.equal((r0.turn.manifest as { budget: Budget }).budget.recent, DEFAULT_BUDGET.recent);

    // 保存 8000 后不传 input.budget：TurnRunner 传入缩放后的分项预算
    saveModelSettings(repo, { contextBudget: 8000 });
    const counter = { summary: 0 };
    const runner = new TurnRunner(repo, makeLlm(counter));
    const r1 = await runner.runTurn({ scriptId, branchId, sceneId: "s1", speaker: "director", input: "继续" });
    assert.equal(r1.status, "ok");
    const b = (r1.context as unknown as { budget: Budget }).budget;
    assert.equal(b.total, 8000);
    assert.equal(b.recent, budgetForTotal(8000).recent);
    assert.ok(b.recent > DEFAULT_BUDGET.recent);
    assert.equal((r1.turn.manifest as { budget: Budget }).budget.total, 8000);

    // 显式 input.budget 覆盖设置（继续用 8000 设置，但本次传 900）
    const r2 = await runner.runTurn({ scriptId, branchId, sceneId: "s1", speaker: "director", input: "覆盖预算", budget: { total: 900, recent: 200, lore: 120, summary: 60 } });
    assert.equal(r2.status, "ok");
    assert.equal((r2.context as unknown as { budget: Budget }).budget.total, 900);

    // 大预算压缩窗口：8000 时 keep 18 / limit 27；默认 12 会在第 13 个可用回合触发，8000 下再跑 12 轮仍不触发前情压缩
    const before = counter.summary;
    for (let i = 0; i < 12; i++) {
      const rr = await runner.runTurn({ scriptId, branchId, sceneId: "s1", speaker: "director", input: "自动推进 " + (i + 1) });
      assert.equal(rr.status, "ok");
    }
    assert.equal(counter.summary, before, "8000 预算下 15 轮内不应触发前情压缩（阈值 27）");
  } finally { db.close(); }
});
