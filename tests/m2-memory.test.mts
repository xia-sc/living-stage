// M2-1 长程记忆：摘要（来源区间 / 重生成 / 场末自动）、FTS5 检索、自动压缩（100 轮）。
import test from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { openDatabase, Repo, seedDemo, createApp, TurnRunner, runtimeScriptedAdapter, buildSummaryPrompt } from "../packages/server/src/index.ts";
import type { LLMAdapter, SummaryRequest } from "../packages/server/src/llm.ts";

function close(server: Server) { (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.(); return new Promise<void>(r => server.close(() => r())); }
async function bootHttp(adapter: LLMAdapter) {
  const db = openDatabase(":memory:"); const repo = new Repo(db); await seedDemo(repo);
  const server = createApp(repo, { makeLlm: () => adapter });
  await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
  const addr = server.address(); const port = typeof addr === "object" && addr ? addr.port : 0; const base = "http://127.0.0.1:" + port;
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, { method, headers: body !== undefined ? { "Content-Type": "application/json" } : undefined, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await res.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* text */ }
    return { status: res.status, json, text };
  };
  return { db, repo, server, call };
}

test("M2-1 ① 摘要：场 / 章摘要生成、可重生成、来源区间、快照与导出携带", async () => {
  let n = 0;
  const adapter: LLMAdapter = {
    name: "m2-summary-test",
    async performStage() { return { blocks: [] }; },
    async performScribe() { return { operations: [] }; },
    async performSummary(req: SummaryRequest) { n++; return { text: "摘要" + n + "：" + req.title + "（" + req.kind + "）" }; },
  };
  const { db, server, call } = await bootHttp(adapter);
  const s1 = await call("POST", "/api/scripts/demo-wuhang/scenes/s1/summary");
  assert.equal(s1.status, 200, s1.text);
  assert.match(s1.json.summary, /^摘要\d+：旧码头（scene）$/);
  const meta = s1.json.meta;
  assert.equal(meta.scope, "scene"); assert.equal(meta.refId, "s1"); assert.equal(meta.kind, "final");
  assert.ok(typeof meta.fromTurnId === "string" && meta.fromTurnId.length > 0, "应带起始回合 id");
  assert.ok(typeof meta.toTurnId === "string" && meta.toTurnId.length > 0, "应带结束回合 id");
  assert.ok(Number.isFinite(meta.fromSeq) && Number.isFinite(meta.toSeq) && meta.toSeq >= meta.fromSeq, "应带事件序号区间");
  assert.equal(typeof meta.createdAt, "string"); assert.equal(typeof meta.model, "string");
  const c1 = await call("POST", "/api/scripts/demo-wuhang/chapters/c1/summary");
  assert.equal(c1.status, 200, c1.text); assert.match(c1.json.summary, /（chapter）$/);
  let snap = (await call("GET", "/api/scripts/demo-wuhang")).json;
  const scene1 = snap.scenes.find((s: any) => s.id === "s1");
  assert.equal(scene1.summary, s1.json.summary); assert.equal(scene1.summaryMeta.kind, "final");
  assert.equal(snap.chapters.find((c: any) => c.id === "c1").summary, c1.json.summary);
  // 重生成覆盖旧摘要与区间
  const again = await call("POST", "/api/scripts/demo-wuhang/scenes/s1/summary");
  assert.equal(again.status, 200, again.text); assert.notEqual(again.json.summary, s1.json.summary);
  snap = (await call("GET", "/api/scripts/demo-wuhang")).json;
  assert.equal(snap.scenes.find((s: any) => s.id === "s1").summary, again.json.summary, "快照里是最新摘要");
  // 不存在的场 / 章
  assert.equal((await call("POST", "/api/scripts/demo-wuhang/scenes/nope/summary")).status, 404);
  assert.equal((await call("POST", "/api/scripts/demo-wuhang/chapters/nope/summary")).status, 404);
  await close(server); db.close();
});

test("M2-1 ② 场末自动摘要：结束本场自动尝试场摘要与章摘要（失败不阻断结束）", async () => {
  let n = 0;
  const adapter: LLMAdapter = {
    name: "m2-end-summary",
    async performStage() { return { blocks: [] }; },
    async performScribe() { return { operations: [] }; },
    async performSummary(req: SummaryRequest) { n++; return { text: (req.kind === "chapter" ? "章摘要" : "场摘要") + n + "：" + req.title }; },
  };
  const { db, repo, server, call } = await bootHttp(adapter);
  const end = await call("POST", "/api/scripts/demo-wuhang/scenes/s1/end", { decisions: [] });
  assert.equal(end.status, 200, end.text);
  assert.equal(end.json.scene.state, "done");
  assert.ok(end.json.summary && end.json.summary.text.includes("场摘要"), "场末摘要应返回");
  assert.ok(end.json.summary.meta.toSeq >= end.json.summary.meta.fromSeq);
  const snap = (await call("GET", "/api/scripts/demo-wuhang")).json;
  assert.equal(snap.scenes.find((s: any) => s.id === "s1").state, "done");
  assert.ok(snap.scenes.find((s: any) => s.id === "s1").summary.includes("场摘要"));
  const c1Scenes = snap.scenes.filter((s: any) => s.chapterId === "c1");
  if (c1Scenes.every((s: any) => s.state === "done")) {
    assert.ok(end.json.chapterSummary && end.json.chapterSummary.text.includes("章摘要"), "本章最后一场结束应生成章摘要");
    assert.ok(snap.chapters.find((c: any) => c.id === "c1").summary.includes("章摘要"));
  }
  assert.ok(repo.listSummaryMetas("demo-wuhang").some(m => m.scope === "scene" && m.refId === "s1" && m.kind === "final"));
  await close(server); db.close();
});

test("M2-1 ③ FTS5：中文 bigram 命中设定（增改删同步索引）、摘要可检索、上下文注入 FTS 命中的设定", async () => {
  const db = openDatabase(":memory:"); const repo = new Repo(db); await seedDemo(repo); const scriptId = "demo-wuhang";
  const l1 = repo.searchLoreByFts(scriptId, ["灯塔", "海雾"], 5);
  assert.ok(l1.some(e => e.id === "l1"), "灯塔 / 海雾 应命中「海雾」设定，实际：" + l1.map(e => e.id).join(","));
  const l2 = repo.searchLoreByFts(scriptId, ["码头"], 5);
  assert.ok(l2.some(e => e.id === "l2"), "码头应命中「港务规矩」");
  assert.equal(repo.searchLoreByFts(scriptId, ["zzzz"], 5).length, 0, "无匹配返回空");
  const added = repo.addLoreEntries(scriptId, [{ title: "潮汐表", content: "退潮时礁石下露出旧航道。", keys: ["潮汐表"] }]);
  const loreId = added[0]!.id;
  assert.ok(repo.searchLoreByFts(scriptId, ["潮汐表"], 5).some(e => e.id === loreId), "新增设定应可检索");
  repo.updateLoreEntry(scriptId, loreId, { content: "退潮后礁石下露出藏宝图。" });
  assert.ok(repo.searchLoreByFts(scriptId, ["藏宝图"], 5).some(e => e.id === loreId), "修改后新内容可检索");
  assert.ok(!repo.searchLoreByFts(scriptId, ["旧航道"], 5).some(e => e.id === loreId), "旧内容索引应已被替换");
  repo.saveSummary(scriptId, { scope: "chapter", refId: "c1", kind: "final", text: "众人在灯塔下研究地窖的旧锁。" });
  assert.ok(repo.searchSummaryRefsByFts(scriptId, ["灯塔", "地窖"], 3).includes("chapter:c1"), "摘要应进入 FTS 并可检索");
  // TurnRunner：改场次目标以带出「潮汐表」，FTS 命中的设定应进入本轮上下文
  repo.updateScene(scriptId, "s1", { goal: "查清潮汐表与地窖旧锁的关系" });
  const res = await new TurnRunner(repo, runtimeScriptedAdapter()).runTurn({ scriptId, sceneId: "s1", speaker: "director", input: "继续调查。" });
  assert.equal(res.status, "ok", JSON.stringify(res.errors));
  const sys = String((res.turn.manifest as any).systemText || "");
  assert.ok(sys.includes("潮汐表：退潮后礁石下露出藏宝图。"), "FTS 命中的设定应被注入上下文");
  assert.ok(sys.includes("世界规则："), "constant 设定始终注入");
  repo.deleteLoreEntry(scriptId, loreId);
  assert.ok(!repo.searchLoreByFts(scriptId, ["藏宝图"], 5).some(e => e.id === loreId), "删除后索引应移除");
  db.close();
});

test("M2-1 ④ 摘要提示词：场景 / 章节 / 前情压缩指令与已有摘要合并", () => {
  const script = { id: "s", title: "旧码头", premise: "", style: "", narratorTone: "", rules: [] };
  const scene = buildSummaryPrompt({ script, kind: "scene", title: "旧码头", goal: "找到账本", inputText: "正文 A" });
  assert.ok(scene.system.includes("本场的摘要")); assert.ok(scene.user.includes("【标题】旧码头｜目标：找到账本")); assert.ok(scene.user.includes("正文 A"));
  const chapter = buildSummaryPrompt({ script, kind: "chapter", title: "第一章", inputText: "各场摘要" });
  assert.ok(chapter.system.includes("本章的摘要")); assert.ok(chapter.user.includes("各场摘要"));
  const memory = buildSummaryPrompt({ script, kind: "memory", title: "旧码头", previousSummary: "旧前情摘要", inputText: "新移出窗口的旧回合" });
  assert.ok(memory.system.includes("前情压缩")); assert.ok(memory.user.includes("【已有前情摘要】旧前情摘要")); assert.ok(memory.user.includes("新移出窗口的旧回合"));
});

test("M2-1 ⑤ 自动压缩：100 轮多次压缩后状态卡 / 事实 / 事件不变，上下文用前情摘要 + 最近原文", async () => {
  const db = openDatabase(":memory:"); const repo = new Repo(db); await seedDemo(repo);
  const scriptId = "demo-wuhang"; const branchId = repo.getMainBranch(scriptId).id;
  let step = 0; let summaryCalls = 0; let memoryCalls = 0; let lastMemoryInput = "";
  const EVIDENCE = "雾在码头边缓慢移动。";
  const adapter: LLMAdapter = {
    name: "m2-compress-test",
    async performStage() { return { blocks: [{ kind: "narration", text: EVIDENCE }] }; },
    async performScribe() {
      const ops: unknown[] = [];
      if (step === 1) ops.push({ id: "c1", op: { op: "move", characterId: "rai", toLocationId: "tower" }, evidence: EVIDENCE });
      if (step === 2) ops.push({ id: "c2", op: { op: "setAliveStatus", characterId: "mira", status: "dead" }, evidence: EVIDENCE });
      if (step === 3) ops.push({ id: "c3", op: { op: "addGoal", characterId: "rai", goal: "保护米拉" }, evidence: EVIDENCE });
      if (step === 4) ops.push({ id: "c4", op: { op: "addItem", characterId: "rai", item: "账本的钥匙" }, evidence: EVIDENCE });
      if (step === 5) ops.push({ id: "c5", op: { op: "addFact", factId: "f-mem", content: "地窖账本仍在", certainty: 0.9 }, evidence: EVIDENCE });
      if (step === 6) ops.push({ id: "c6", op: { op: "learnFact", characterId: "rai", factId: "f-mem" }, evidence: EVIDENCE });
      return { operations: ops };
    },
    async performSummary(req: SummaryRequest) {
      summaryCalls++;
      if (req.kind === "memory") { memoryCalls++; lastMemoryInput = req.inputText; }
      return { text: req.kind === "memory" ? "压缩前情：码头上的旧案仍在继续，雷伊守在灯塔。" : "摘要：" + req.title };
    },
  };
  const runner = new TurnRunner(repo, adapter);
  const before = repo.getMainBranch(scriptId); assert.ok(before.id);
  for (let i = 1; i <= 98; i++) {
    step = i;
    const res = await runner.runTurn({ scriptId, branchId, sceneId: "s1", speaker: "director", input: "推进第" + i + "轮。" });
    assert.equal(res.status, "ok", "第 " + i + " 轮失败：" + JSON.stringify(res.errors));
  }
  const turns = repo.listTurns(branchId);
  assert.equal(turns.length, 100, "演示种子 2 轮 + 98 轮 = 100 轮");
  assert.ok(memoryCalls >= 5, "应多次自动压缩，实际 " + memoryCalls);
  assert.equal(summaryCalls, memoryCalls, "压缩外没有额外摘要调用");
  const mem = repo.getSceneMemory(scriptId, "s1");
  assert.ok(mem && mem.text.includes("压缩前情"), "应存在滚动前情摘要");
  assert.ok(mem.meta.fromTurnId && mem.meta.toTurnId && typeof mem.meta.fromSeq === "number" && typeof mem.meta.toSeq === "number", "前情摘要带来源区间");
  assert.ok(mem.meta.toSeq >= mem.meta.fromSeq);
  assert.ok(lastMemoryInput.length > 0, "压缩调用应传入旧回合正文");
  const st = repo.stateAt(branchId, Infinity);
  assert.equal(st.characters.rai!.locationId, "tower", "位置保留");
  assert.ok(st.characters.rai!.goals.includes("保护米拉"), "目标保留");
  assert.ok(st.characters.rai!.inventory.includes("账本的钥匙"), "物品保留");
  assert.ok(st.characters.rai!.knows.includes("f-mem"), "已知事实保留");
  assert.equal(st.characters.mira!.aliveStatus, "dead", "死亡状态保留");
  assert.equal(st.facts["f-mem"]!.content, "地窖账本仍在");
  assert.equal(repo.verifyReplay(branchId).ok, true, "重放与投影一致");
  const last = turns[turns.length - 1]!;
  const mf = last.manifest as any;
  assert.equal((last.stateResult as any).status, "ok");
  assert.ok(Array.isArray(mf.sections) && mf.sections.some((s: any) => s.key === "summary" && s.tokens > 0), "上下文应注入摘要段");
  assert.ok(String(mf.systemText).includes("压缩前情：码头上的旧案仍在继续，雷伊守在灯塔。"), "最后一场上下文包含前情摘要");
  assert.ok(Number(mf.totalTokens) <= 3500, "注入不超总预算，实际 " + mf.totalTokens);
  const statesSec = mf.sections.find((s: any) => s.key === "states");
  assert.ok(statesSec && statesSec.tokens > 0, "状态卡段落仍存在且未被压缩");
  db.close();
});

test("M2-1 ②b 场末自动摘要并行：场摘要与章摘要同时发起、互不等待；单段失败仍返回另一段并按序归集 summaryErrors", async () => {
  let started = 0; let inFlight = 0; let maxInFlight = 0; let bothStarted!: () => void; const bothP = new Promise<void>(r => { bothStarted = r; });
  const adapter: LLMAdapter = {
    name: "m2-end-parallel",
    async performStage() { return { blocks: [] }; },
    async performScribe() { return { operations: [] }; },
    async performSummary(req: SummaryRequest) {
      inFlight++; maxInFlight = Math.max(maxInFlight, inFlight); started++;
      if (started === 2) bothStarted();
      await bothP;
      inFlight--;
      return { text: (req.kind === "chapter" ? "章摘要" : "场摘要") + "：" + req.title };
    },
  };
  const b1 = await bootHttp(adapter);
  try {
    const end = await b1.call("POST", "/api/scripts/demo-wuhang/scenes/s1/end", { decisions: [] });
    assert.equal(end.status, 200, end.text);
    assert.equal(maxInFlight, 2, "场摘要与章摘要应同时在途（并行），实际 " + maxInFlight);
    assert.equal(end.json.scene.state, "done");
    assert.ok(end.json.summary?.text.includes("场摘要"), "场摘要返回");
    assert.ok(end.json.chapterSummary?.text.includes("章摘要"), "章摘要返回");
    assert.equal(end.json.summaryErrors, undefined);
  } finally { await close(b1.server); b1.db.close(); }

  // 章摘要失败：场摘要仍成功返回，summaryErrors 记章摘要失败
  const failAdapter: LLMAdapter = {
    name: "m2-end-parallel-fail",
    async performStage() { return { blocks: [] }; },
    async performScribe() { return { operations: [] }; },
    async performSummary(req: SummaryRequest) {
      if (req.kind === "chapter") throw new Error("chapter boom");
      return { text: "场摘要成功" };
    },
  };
  const b2 = await bootHttp(failAdapter);
  try {
    const end = await b2.call("POST", "/api/scripts/demo-wuhang/scenes/s1/end", { decisions: [] });
    assert.equal(end.status, 200, end.text);
    assert.equal(end.json.scene.state, "done");
    assert.ok(end.json.summary?.text.includes("场摘要成功"));
    assert.ok(end.json.chapterSummary === null || end.json.chapterSummary === undefined, "章摘要失败时不返回章摘要");
    assert.ok(Array.isArray(end.json.summaryErrors) && end.json.summaryErrors.length === 1 && String(end.json.summaryErrors[0]).includes("章末摘要生成失败"), JSON.stringify(end.json.summaryErrors));
  } finally { await close(b2.server); b2.db.close(); }
});
