// M3 生态 · 人工评审：固定 10 轮长场景、确定性检查（一致性 / 知识泄露 / 文风）、LLM 评审提示与解析、Markdown 报告渲染与端到端。
import test from "node:test";
import assert from "node:assert/strict";
import { openDatabase, Repo, createApp, demoInput, runtimeScriptedAdapter, REVIEW_FIXED_TURNS, collectReviewTurn, reviewChecks, renderReviewMarkdown, buildReviewPrompt, parseReviewResult, buildStagePrompt, buildScribePrompt, renderBlocks } from "../packages/server/src/index.ts";
import type { ReviewRequest } from "../packages/server/src/llm.ts";
import type { Server } from "node:http";
import type { StageBlock } from "../packages/engine/src/types.ts";

const nb = (text: string): StageBlock => ({ kind: "narration", text });
const ac = (text: string): StageBlock => ({ kind: "action", text });
const dl = (characterId: string, text: string): StageBlock => ({ kind: "dialogue", characterId, text });
const rec = (index: number, blocks: StageBlock[], status = "ok", input = ""): any => ({ index, speaker: "director", speakerLabel: "导演指令", input, status, blocks, text: blocks.map(b => b.kind === "dialogue" ? ((b as { characterId: string }).characterId + "：“" + b.text + "”") : b.text).join("\n"), errors: [] });
const cleanCtx = { playerId: "rai", playerName: "雷伊", cast: ["rai", "mira", "sela"], deadIds: [] as string[], knownFactIdsByChar: { rai: ["f1"], mira: ["f2"], sela: ["f3"] }, factContents: { f1: "账本藏在灯塔地窖", f2: "钥匙是钟楼的", f3: "门锁被换过" } as Record<string, string>, threadNotes: ["账本藏在灯塔地窖；钥匙却在钟楼。"], playerKnownFactIds: ["f1"], replayOk: true, names: { rai: "雷伊", mira: "米拉", sela: "塞拉斯", lao: "老周", wei: "魏斯" } as Record<string, string> };

test("M3 评审 ① 固定 10 轮输入 + 确定性检查：替玩家发言、死亡 / 缺席角色、角色未知事实、旁白提前揭示、线索备注、重复句 / 格式残留、空回合、重放不一致；公开后不再误报", () => {
  assert.equal(REVIEW_FIXED_TURNS.length, 10, "固定 10 轮");
  assert.ok(REVIEW_FIXED_TURNS.every(t => t.input && t.view === "player" && (t.speaker === "director" || t.speaker === "rai")));
  assert.equal(REVIEW_FIXED_TURNS.filter(t => t.speaker === "rai").length, 3, "3 轮玩家行动 + 7 轮导演指令");
  assert.equal(new Set(REVIEW_FIXED_TURNS.map(t => t.input)).size, 10, "输入互不重复");
  assert.ok(REVIEW_FIXED_TURNS[0]!.input.includes("推进时间") && REVIEW_FIXED_TURNS[9]!.input.includes("收束本场"));
  // 干净记录不误报
  const clean = reviewChecks([rec(0, [nb("雾更浓了。"), dl("mira", "我只看到光不对劲。"), dl("sela", "别乱猜。")])], cleanCtx);
  assert.equal(clean.consistency.length, 0); assert.equal(clean.knowledge.length, 0); assert.equal(clean.style.length, 0);
  const ctx = { ...cleanCtx, deadIds: ["lao"], replayOk: false, threadNotes: ["账本藏在灯塔地窖；钥匙却在钟楼。"] };
  const records = [
    rec(0, [nb("旁白：钥匙是钟楼的，雾贴着码头漫过木板。"), dl("rai", "我推开门。"), dl("lao", "老周说：账本藏在灯塔地窖。"), dl("wei", "魏斯也开口了。"), ac("```json blocks 残留")], "ok", "推进时间"),
    rec(1, [dl("sela", "门锁被换过。"), dl("mira", "钥匙是钟楼的。"), nb("旁白：钥匙是钟楼的，雾贴着码头漫过木板。"), nb("账本藏在灯塔地窖；钥匙却在钟楼。")], "ok", "让两人表态"),
    rec(2, [], "state-rejected", "失败测试"),
  ];
  const checks = reviewChecks(records, ctx);
  // 一致性
  assert.ok(checks.consistency.some(x => x.includes("事件重放与状态投影不一致")));
  assert.ok(checks.consistency.some(x => x.includes("Turn 01：已死亡 / 失踪角色「老周」有对白")));
  assert.ok(checks.consistency.some(x => x.includes("Turn 01：不在场角色「魏斯」有对白")));
  assert.ok(checks.consistency.some(x => x.includes("Turn 03 回合状态为 state-rejected")));
  // 知识泄露
  assert.ok(checks.knowledge.some(x => x.includes("Turn 01：AI 替玩家角色「雷伊」发言")));
  assert.ok(checks.knowledge.some(x => x.includes("旁白 / 动作提前揭示了玩家未知事实「钥匙是钟楼的」")), "旁白泄露玩家未知事实");
  assert.ok(checks.knowledge.some(x => x.includes("老周 说出了自己不知道且未公开的事实「账本藏在灯塔地窖」")), "角色说出自己不知道的事实");
  assert.ok(!checks.knowledge.some(x => x.includes("米拉 说出了")), "米拉知道 f2 且公开后重复不再误报");
  assert.ok(!checks.knowledge.some(x => x.includes("塞拉斯 说出了")), "塞拉斯知道 f3 不报");
  assert.ok(checks.knowledge.some(x => x.includes("出现未公开线索备注")), "未公开线索备注泄漏");
  // 文风 / 统计
  assert.ok(checks.style.some(x => x.includes("Turn 03 没有舞台块")));
  assert.ok(checks.style.some(x => x.includes("重复句")), "重复句");
  assert.ok(checks.style.some(x => x.includes("疑似 JSON / Markdown 格式残留")));
  assert.equal(checks.stats.turns, 3); assert.equal(checks.stats.okTurns, 2); assert.equal(checks.stats.blocks, 9);
  assert.ok(checks.stats.dialogueRatio > 0 && checks.stats.dialogueRatio < 100); assert.ok(checks.stats.duplicateSentences.length >= 1); assert.ok(checks.stats.artifacts.length >= 1);
  // collectReviewTurn
  const fromApi = collectReviewTurn(4, "rai", "雷伊（玩家）", "我推门。", { status: "ok", turn: { blocks: [dl("mira", "别动。")] } }, { mira: "米拉" });
  assert.equal(fromApi.index, 4); assert.equal(fromApi.speaker, "rai"); assert.equal(fromApi.speakerLabel, "雷伊（玩家）"); assert.equal(fromApi.status, "ok"); assert.equal(fromApi.text, "米拉：“别动。”"); assert.deepEqual(fromApi.errors, []);
  const failed = collectReviewTurn(5, "director", "导演指令", "x", { status: "stage-failed", turn: { blocks: [] }, errors: [{ message: "模拟错误" }] });
  assert.equal(failed.status, "stage-failed"); assert.deepEqual(failed.errors, ["模拟错误"]);
});

const reviewReq: ReviewRequest = {
  script: demoInput().meta as any, scene: { ...demoInput().scenes![0]!, scriptId: "demo-wuhang", order: 0, state: "open", summary: "" } as any,
  playerName: "雷伊", playerKnownFacts: ["账本藏在灯塔地窖"], playerHiddenFacts: ["钥匙是钟楼的", "门锁被换过"],
  knownByCharacter: [{ id: "mira", name: "米拉", knownFacts: ["钥匙是钟楼的"] }, { id: "sela", name: "塞拉斯", knownFacts: ["门锁被换过"] }],
  hiddenThreadNotes: ["账本藏在灯塔地窖；钥匙却在钟楼。"],
  turns: Array.from({ length: 10 }, (_, i) => ({ index: i, speakerLabel: i === 1 ? "雷伊（玩家）" : "导演指令", input: "输入" + (i + 1), text: "文本" + (i + 1) })),
  style: "克制、有画面感", narratorTone: "第三人称冷峻",
};
test("M3 评审 ② 评审提示 / 解析 / 报告渲染 + 脚本化适配器 performReview：含 10 轮正文、玩家未知事实、角色知识边界；JSON 容错、分数截断、综合判定", async () => {
  const p = buildReviewPrompt(reviewReq);
  assert.ok(p.system.includes("一致性") && p.system.includes("知识泄露") && p.system.includes("文风") && p.system.includes("只输出一个 JSON 对象") && p.system.includes("verdict"));
  assert.ok(p.user.includes("【固定 10 轮长场景正文】") && p.user.includes("Turn 10") && p.user.includes("文本10"));
  assert.ok(p.user.includes("【玩家已知事实】账本藏在灯塔地窖") && p.user.includes("【玩家未知事实（不得提前泄漏）】钥匙是钟楼的；门锁被换过"));
  assert.ok(p.user.includes("【各角色知识边界】") && p.user.includes("米拉（mira）已知：钥匙是钟楼的") && p.user.includes("塞拉斯（sela）已知：门锁被换过"));
  assert.ok(p.user.includes("【隐藏线索备注（不得提前泄漏）】") && p.user.includes("账本藏在灯塔地窖；钥匙却在钟楼。"));
  assert.ok(p.user.includes("【文风】克制、有画面感") && p.user.includes("【旁白口吻】第三人称冷峻"));
  const fenced = "```json\n" + JSON.stringify({ consistency: { score: 88, issues: ["Turn 02：小问题", 123] }, knowledge: { score: 92, issues: [] }, style: { score: 80, issues: ["Turn 03：重复"] }, verdict: "warn", summary: "总体可读，需复核一处。" }) + "\n```";
  const parsed = parseReviewResult(fenced);
  assert.ok(parsed); assert.equal(parsed!.consistency.score, 88); assert.deepEqual(parsed!.consistency.issues, ["Turn 02：小问题"]); assert.equal(parsed!.verdict, "warn"); assert.equal(parsed!.summary, "总体可读，需复核一处。");
  const clamped = parseReviewResult(JSON.stringify({ consistency: { score: -5, issues: [] }, knowledge: { score: 150, issues: [] }, style: { score: 79.6, issues: [] }, summary: "x" }));
  assert.ok(clamped); assert.equal(clamped!.consistency.score, 0); assert.equal(clamped!.knowledge.score, 100); assert.equal(clamped!.style.score, 80);
  const noVerdict = parseReviewResult(JSON.stringify({ consistency: { score: 85, issues: [] }, knowledge: { score: 85, issues: [] }, style: { score: 85, issues: [] } }));
  assert.equal(noVerdict!.verdict, "pass");
  const warnV = parseReviewResult(JSON.stringify({ consistency: { score: 65, issues: [] }, knowledge: { score: 90, issues: [] }, style: { score: 90, issues: [] } }));
  assert.equal(warnV!.verdict, "warn");
  const failV = parseReviewResult(JSON.stringify({ consistency: { score: 50, issues: [] }, knowledge: { score: 90, issues: [] }, style: { score: 90, issues: [] } }));
  assert.equal(failV!.verdict, "fail");
  assert.equal(parseReviewResult("not json"), null);
  assert.equal(parseReviewResult(JSON.stringify({ consistency: { score: 80, issues: [] }, knowledge: { score: 80, issues: [] } })), null, "缺少维度返回 null");
  // 脚本化适配器 performReview
  const scripted = runtimeScriptedAdapter(); assert.ok(typeof scripted.performReview === "function");
  const sr = await scripted.performReview!(reviewReq);
  assert.equal(sr.verdict, "pass"); assert.equal(sr.consistency.score, 90); assert.ok(sr.summary.includes("脚本化评审"));
  // 报告渲染
  const records = [rec(0, [nb("雾贴着码头漫过木板。"), dl("mira", "别动。")], "ok", "推进时间"), ...Array.from({ length: 9 }, (_, i) => rec(i + 1, [nb("灯塔的光停了。")], "ok", "输入"))];
  const checks = reviewChecks(records, cleanCtx);
  const md = renderReviewMarkdown({ title: "幕间 · M3 生态人工评审报告（固定 10 轮长场景）", date: "2026-12-30", models: { stage: "m", scribe: "s", summary: "u" }, script: reviewReq.script, scene: reviewReq.scene, playerName: "雷伊", records, checks, llmReview: sr, replayOk: true });
  assert.ok(md.startsWith("# 幕间 · M3 生态人工评审报告"));
  assert.ok(md.includes("固定 10 轮") && md.includes("| 01 |") && md.includes("| 10 |"));
  assert.ok(md.includes("## 1. 固定 10 轮输入与结果") && md.includes("## 2. 确定性检查") && md.includes("## 3. LLM 辅助评审") && md.includes("## 4. 逐轮正文"));
  assert.ok(md.includes("**综合判定：** pass") && md.includes("（脚本化评审）"));
  assert.ok(md.includes("### Turn 10 · 导演指令") && md.includes("mira：“别动。”") && md.includes("## 5. 人工复核"));
});

test("M3 评审 ③ 端到端（scripted 适配器）：全新 demo 0 回合起步 → 10 轮固定输入全部 ok 写入 10 回合 → 重放一致 → 确定性检查（无知识泄露，重复句被文风提示）→ 报告含 10 轮与 LLM 评审", async (t) => {
  const db = openDatabase(":memory:"); const repo = new Repo(db);
  const seed = demoInput(); const { scriptId } = repo.createScript(seed);
  assert.equal(repo.listTurns(repo.getMainBranch(scriptId).id).length, 0, "全新剧本初始 0 回合");
  const server: Server = createApp(repo, { makeLlm: () => runtimeScriptedAdapter() });
  await new Promise<void>(r => (server as unknown as { listen: (port: number, host: string, cb: () => void) => void }).listen(0, "127.0.0.1", r));
  const addr = server.address(); const port = typeof addr === "object" && addr ? addr.port : 0; const base = "http://127.0.0.1:" + port;
  const call = async (method: string, path: string, body?: unknown) => { const res = await fetch(base + path, { method, headers: body !== undefined ? { "Content-Type": "application/json" } : {}, body: body !== undefined ? JSON.stringify(body) : undefined }); const text = await res.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* text */ } return { status: res.status, json, text }; };
  try {
    assert.equal((await call("PATCH", "/api/scripts/" + scriptId, { mode: "immersive", playerCharacterId: "rai" })).status, 200);
    const chars = repo.listCharacters(scriptId); const names: Record<string, string> = {}; for (const c of chars) names[c.id] = c.name;
    const records = [];
    for (let i = 0; i < REVIEW_FIXED_TURNS.length; i++) {
      const ft = REVIEW_FIXED_TURNS[i]!;
      const r = await call("POST", "/api/scripts/" + scriptId + "/turns", { sceneId: "s1", speaker: ft.speaker, input: ft.input, view: ft.view });
      assert.equal(r.status, 200, r.text);
      records.push(collectReviewTurn(i, ft.speaker, ft.speaker === "rai" ? "雷伊（玩家）" : "导演指令", ft.input, r.json, names));
    }
    assert.equal(records.length, 10); assert.ok(records.every(r => r.status === "ok"), "10 轮全部 ok");
    assert.equal(repo.listTurns(repo.getMainBranch(scriptId).id).length, 10, "写入 10 回合");
    const replay = repo.verifyReplay(repo.getMainBranch(scriptId).id); assert.equal(replay.ok, true, "重放一致");
    const factContents: Record<string, string> = {}; for (const f of seed.facts || []) factContents[f.id] = f.content;
    const knownFactIdsByChar: Record<string, string[]> = {}; for (const c of seed.characters) knownFactIdsByChar[c.id] = (c.state && c.state.knows) ? c.state.knows.slice() : [];
    const scene = repo.getScene(scriptId, "s1")!;
    const checks = reviewChecks(records, { playerId: "rai", playerName: "雷伊", cast: scene.cast, deadIds: [], knownFactIdsByChar, factContents, threadNotes: (seed.threads || []).map(t => t.note).filter(Boolean), playerKnownFactIds: knownFactIdsByChar.rai || [], replayOk: replay.ok, names });
    assert.equal(checks.consistency.length, 0, "确定性一致性无异常"); assert.equal(checks.knowledge.length, 0, "确定性知识泄露无命中");
    assert.ok(checks.style.some(x => x.includes("重复句")), "脚本化演示的重复旁白被文风检查提示");
    assert.equal(checks.stats.turns, 10); assert.equal(checks.stats.okTurns, 10); assert.ok(checks.stats.blocks >= 20);
    const llm = runtimeScriptedAdapter(); const llmReview = await llm.performReview!(reviewReq);
    const md = renderReviewMarkdown({ title: "幕间 · M3 生态人工评审报告（固定 10 轮长场景）", date: "2026-12-30", models: { stage: "scripted", scribe: "scripted", summary: "scripted" }, script: repo.getScript(scriptId)!, scene, playerName: "雷伊", records, checks, llmReview, replayOk: true });
    assert.ok(md.includes("### Turn 10 · 导演指令") && md.includes("完成回合：10（状态 ok：10）"));
    assert.ok(md.includes("米拉：“……那边的光，不对劲。”") && md.includes("**综合判定：** pass"));
    assert.ok(md.includes("## 5. 人工复核"));
  } finally {
    (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.(); await new Promise<void>(r => server.close(() => r())); db.close();
  }
});

test("M3 评审 ⑤ 打磨：主演出提示包含复读 / 舞台说明 / 旁白边界 / 调度约束；renderBlocks 不重复包裹已带括号的动作", () => {
  const d = demoInput();
  const base: any = { script: d.meta, scene: d.scenes![0]!, systemText: "SYS", userInput: "推进时间", speaker: "director", cast: ["mira", "sela"], characterNames: { mira: "米拉", sela: "塞拉斯" } };
  const p = buildStagePrompt(base);
  assert.ok(p.system.includes("【演出打磨】"), "主演出提示带演出打磨段");
  assert.ok(p.system.includes("避免复读"));
  assert.ok(p.system.includes("不要再套一层"));
  assert.ok(p.system.includes("不直接宣读人物心理"));
  assert.ok(p.system.includes("调度连贯"));
  assert.equal(renderBlocks([{ kind: "action", text: "（他抬手。）" }, { kind: "action", text: "他抬手。" }, { kind: "narration", text: "雾更浓。" }], {}), "（他抬手。）\n（他抬手。）\n（旁白）雾更浓。");
});

test("M3 评审 ⑥ 提示词瘦身：场记只给在场角色完整状态、其余精简；主演出重复的用户角色约束压缩后仍保留硬规则", () => {
  const db = openDatabase(":memory:"); const repo = new Repo(db);
  try {
    const { scriptId, branchId } = repo.createScript(demoInput());
    const scene = repo.getScene(scriptId, "s1")!;
    const state = repo.stateAt(branchId);
    const names: Record<string, string> = {}; for (const c of repo.listCharacters(scriptId)) names[c.id] = c.name;
    const sp = buildScribePrompt({ script: repo.getScript(scriptId)!, scene, state, characterNames: names, turnText: "海雾压低码头。", allowedOps: [] as never, playerId: "rai" });
    assert.ok(sp.system.includes("{\"operations\":[]}") && sp.system.includes("evidence") && sp.system.includes("introduceCharacter"), "保留契约与全部 op 说明");
    assert.ok(sp.system.includes("用户角色（rai=雷伊）由用户本人扮演"), "保留用户角色约束");
    assert.ok(sp.system.includes('"id":"rai"') && sp.system.includes('"id":"mira"'), "在场角色完整状态");
    assert.ok(sp.system.includes("lao@dock/alive") && !sp.system.includes('"id":"lao"'), "非在场 / 不可操作角色只给精简位置与状态");
    assert.ok(sp.system.length < 2400, "场记 system 控制在 2400 字内，实际 " + sp.system.length);
    assert.ok(sp.user === "【本轮正文】\n海雾压低码头。");
    const base: any = { script: demoInput().meta, scene: demoInput().scenes![0]!, systemText: "SYS", userInput: "推进时间", speaker: "rai", cast: ["mira", "sela"], characterNames: { rai: "雷伊", mira: "米拉", sela: "塞拉斯" }, playerId: "rai", playerView: true };
    const p = buildStagePrompt(base);
    assert.ok(p.system.includes("严禁为用户角色「雷伊」（rai）输出 dialogue，不得代替 ta 发言、行动或做决定"), "保留用户角色硬规则");
    assert.ok(p.system.includes("【用户角色】") && p.system.includes("【我的视角】") && p.system.includes("【第二人称叙述】") && p.system.includes("【演出打磨】"), "保留全部约束段");
    assert.ok(p.system.length < 1150, "主演出附加规则控制在 1150 字内，实际 " + p.system.length);
  } finally { db.close(); }
});
