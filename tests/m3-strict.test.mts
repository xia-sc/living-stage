// M3 生态 · 严格知识模式：按角色分别调用主演出，只注入该角色 knows 的事实 / 自身状态 / 公开正文；主演出只写旁白与动作；失败降级与开关持久化。
import test from "node:test";
import assert from "node:assert/strict";
import { openDatabase, Repo, seedDemo, createApp, TurnRunner, setStrictMode, buildStrictCharacterSystem, buildStagePrompt } from "../packages/server/src/index.ts";
import type { LLMAdapter, StageRequest, ScribeRequest } from "../packages/server/src/llm.ts";
import type { StageBlock } from "../packages/engine/src/types.ts";
import type { Server } from "node:http";

const stageCalls: StageRequest[] = [];
const scribeCalls: ScribeRequest[] = [];
let strictBehavior: Record<string, "spoke" | "silent" | "fail"> = {};
const adapter: LLMAdapter = {
  name: "m3-strict-mock",
  async performStage(req) {
    stageCalls.push(req);
    if (req.strictCharacterId) {
      const mode = strictBehavior[req.strictCharacterId] || "spoke";
      if (mode === "fail") throw new Error("strict char fail");
      if (mode === "silent") return { blocks: [] };
      return { blocks: [{ kind: "dialogue", characterId: req.strictCharacterId, text: "我只知道自己的事实。" }], usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 } };
    }
    return { blocks: [
      { kind: "narration", text: "雾在码头缓慢移动。" },
      { kind: "action", text: "灯塔的光扫过水面。" },
      { kind: "dialogue", characterId: "mira", text: "主演发出的对白不应出现在严格模式。" },
    ] as StageBlock[], usage: { promptTokens: 30, completionTokens: 12, totalTokens: 42 } };
  },
  async performScribe(req) { scribeCalls.push(req); return { operations: [] }; },
};
async function boot() {
  const db = openDatabase(":memory:"); const repo = new Repo(db); await seedDemo(repo);
  const server: Server = createApp(repo, { makeLlm: () => adapter });
  await new Promise<void>(r => (server as unknown as { listen: (port: number, host: string, cb: () => void) => void }).listen(0, "127.0.0.1", r));
  const addr = server.address(); const port = typeof addr === "object" && addr ? addr.port : 0; const base = "http://127.0.0.1:" + port;
  const call = async (method: string, path: string, body?: unknown) => { const headers: Record<string, string> = {}; if (body !== undefined) headers["Content-Type"] = "application/json"; const res = await fetch(base + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined }); const text = await res.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* text */ } return { status: res.status, json, text }; };
  return { db, repo, server, call };
}
function cleanup(t: { after: (fn: () => unknown) => void }, server: Server, db: { close: () => void }) { t.after(async () => { (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.(); await new Promise<void>(r => server.close(() => r())); db.close(); }); }

test("M3 严格模式 ① 设置 API 与纯上下文 / 单人提示：全局开关持久化；单角色上下文只含 knows 事实、自身状态与公开正文；单人提示只允许该角色一句对白 / 可沉默", async (t) => {
  const { db, repo, server, call } = await boot(); cleanup(t, server, db as never);
  const g0 = await call("GET", "/api/settings/strict"); assert.equal(g0.status, 200); assert.deepEqual(g0.json, { enabled: false });
  assert.equal((await call("PUT", "/api/settings/strict", { enabled: "yes" })).status, 400, "enabled 必须布尔");
  const on = await call("PUT", "/api/settings/strict", { enabled: true }); assert.equal(on.status, 200); assert.deepEqual(on.json, { enabled: true });
  assert.equal((await call("GET", "/api/settings/strict")).json.enabled, true, "开关持久化");
  const off = await call("PUT", "/api/settings/strict", { enabled: false }); assert.equal(off.json.enabled, false); assert.equal((await call("GET", "/api/settings/strict")).json.enabled, false);
  // 单角色上下文
  const script = repo.getScript("demo-wuhang")!; const scene = repo.getScene("demo-wuhang", "s1")!;
  const mira = repo.getCharacter("demo-wuhang", "mira")!; const state = repo.stateAt(repo.getMainBranch("demo-wuhang").id, Infinity);
  const sys = buildStrictCharacterSystem({ script, scene, character: mira, state: state.characters.mira, knownFacts: ["钥匙是钟楼的"], recentText: "#1 旁白：旧码头起雾。\n#2 米拉：“这个时辰不会有人来码头。”", castNames: ["雷伊", "米拉", "塞拉斯"], locationName: "旧码头" });
  assert.ok(sys.includes("【你扮演的角色】米拉（mira）") && sys.includes("身份：港口守卫") && sys.includes("说话风格：口气克制"), "只含本人档案");
  assert.ok(sys.includes("【你亲口知道的事实（仅这些）】") && sys.includes("- 钥匙是钟楼的"));
  assert.ok(sys.includes("目标：") && sys.includes("携带：提灯"), "含本人状态：目标 / 携带");
  assert.ok(sys.includes("【本场已经公开的最近正文】") && sys.includes("这个时辰不会有人来码头"), "含公开正文");
  assert.ok(sys.includes("【知识边界】") && sys.includes("不要引用、猜中或暗示未列出的真相"));
  for (const hidden of ["账本藏在灯塔地窖", "门锁被换过", "私家调查员", "查清灯塔账本", "账本失踪后的第一个夜晚", "塞拉斯说第二天早上才发现新划痕", "三步之外只闻其声"]) assert.ok(!sys.includes(hidden), "单角色上下文不得出现：" + hidden);
  // 单人调用提示
  const p = buildStagePrompt({ script, scene, systemText: sys, userInput: "让米拉说一句。", speaker: "director", cast: scene.cast, characterNames: { rai: "雷伊", mira: "米拉", sela: "塞拉斯" }, playerId: "rai", strictCharacterId: "mira" });
  assert.ok(p.system.includes("【严格知识模式 · 单人视角】") && p.system.includes("「米拉」（mira）"));
  assert.ok(p.system.includes("只为角色「米拉」（mira）生成对白") && p.system.includes("只能使用以下列出的信息"));
  assert.ok(p.system.includes("不得替其他角色发言，不写旁白或动作"));
  assert.ok(p.system.includes("characterId") && p.system.includes("mira") && p.system.includes("blocks"), "输出 JSON 说明含 characterId / mira / blocks 形状");
  assert.ok(p.system.includes("若本轮 ta 不适合开口") && p.system.includes("[]"), "允许空 blocks 表示沉默");
  assert.ok(!p.system.includes("本轮可对白角色 id 与名字"), "不向单人调用暴露全员可对白名单");
  assert.equal(p.user, "【本轮输入·director】让米拉说一句。");
});

test("M3 严格模式 ② 引擎：主演出只保留旁白 / 动作，逐角色单独调用（仅注入各自 knows），合并对白、记录 manifest；strict 关闭恢复单次主演出；沉默 / 失败降级", async (t) => {
  const { db, repo, server } = await boot(); cleanup(t, server, db as never);
  repo.updateScriptMeta("demo-wuhang", { playerCharacterId: "rai" });
  setStrictMode(repo, true); strictBehavior = {}; stageCalls.length = 0; scribeCalls.length = 0;
  const runner = new TurnRunner(repo, adapter);
  const res = await runner.runTurn({ scriptId: "demo-wuhang", sceneId: "s1", speaker: "director", input: "让米拉与塞拉斯各自回应。" });
  assert.equal(res.status, "ok");
  const mainReq = stageCalls.find(r => !r.strictCharacterId)!; const charReqs = stageCalls.filter(r => r.strictCharacterId);
  assert.ok(mainReq, "主演出被调用"); assert.ok(mainReq.systemText.includes("【严格知识模式】") && mainReq.systemText.includes("不要输出任何 dialogue 块"));
  assert.deepEqual(charReqs.map(r => r.strictCharacterId), ["mira", "sela"], "只对非玩家且在场存活的 NPC 逐个调用（rai 是玩家被排除）");
  const miraReq = charReqs[0]!; const selaReq = charReqs[1]!;
  assert.ok(miraReq.systemText.includes("钥匙是钟楼的") && !miraReq.systemText.includes("账本藏在灯塔地窖") && !miraReq.systemText.includes("门锁被换过"), "米拉只知道自己 knows 的 f2");
  assert.ok(selaReq.systemText.includes("门锁被换过") && !selaReq.systemText.includes("钥匙是钟楼的") && !selaReq.systemText.includes("账本藏在灯塔地窖"), "塞拉斯只知道 f3");
  for (const r of charReqs) {
    assert.ok(!r.systemText.includes("私家调查员") && !r.systemText.includes("查清灯塔账本") && !r.systemText.includes("确认钟楼钥匙的来历"), "不注入雷伊档案 / 目标");
    assert.ok(!r.systemText.includes("账本藏在灯塔地窖；钥匙却在钟楼") && !r.systemText.includes("塞拉斯说第二天早上才发现新划痕"), "不注入线索备注");
    assert.ok(!r.systemText.includes("三步之外只闻其声"), "不注入设定库");
    assert.ok(!r.systemText.includes("账本失踪后的第一个夜晚"), "不注入摘要 / 梗概");
    assert.ok(r.systemText.includes("【本场已经公开的最近正文】"), "注入公开正文");
  }
  // 回合合并：主演出的对白被丢弃，只留旁白 / 动作 + 各自的对白
  const blocks = res.turn.blocks;
  assert.equal(blocks.filter(b => b.kind === "dialogue").length, 2, "只有两名严格角色各一条对白");
  assert.ok(!blocks.some(b => b.kind === "dialogue" && (b as { characterId?: string }).characterId === "rai"), "玩家角色无对白");
  assert.ok(!blocks.some(b => b.text === "主演发出的对白不应出现在严格模式。"), "主演出对白被过滤");
  assert.deepEqual(blocks.map(b => b.kind), ["narration", "action", "dialogue", "dialogue"]);
  assert.equal(scribeCalls.length, 1, "场记仍只调用一次");
  assert.ok(scribeCalls[0]!.turnText.includes("雾在码头缓慢移动") && scribeCalls[0]!.turnText.includes("我只知道自己的事实"));
  const man: any = res.turn.manifest;
  assert.equal(man.strictKnowledge, true); assert.equal(man.strictCalls, 2); assert.equal(man.strictCharacters.length, 2);
  assert.equal(man.strictCharacters[0].id, "mira"); assert.equal(man.strictCharacters[0].status, "spoke"); assert.equal(man.strictCharacters[1].id, "sela");
  assert.equal(man.usage.stage.totalTokens, 42); assert.equal(man.usage.strict.totalTokens, 30, "严格角色调用用量累加（15+15）");
  // strict 关闭：单次主演出、对白照常保留
  setStrictMode(repo, false); stageCalls.length = 0; scribeCalls.length = 0;
  const res2 = await runner.runTurn({ scriptId: "demo-wuhang", sceneId: "s1", speaker: "director", input: "普通模式测试。" });
  assert.equal(res2.status, "ok"); assert.equal(stageCalls.length, 1, "关闭严格模式只调用一次主演出"); assert.equal(stageCalls.filter(r => r.strictCharacterId).length, 0);
  assert.equal(res2.turn.blocks.length, 3); assert.ok(res2.turn.blocks.some(b => b.kind === "dialogue" && b.text === "主演发出的对白不应出现在严格模式。"));
  assert.ok(!(res2.turn.manifest as any).strictKnowledge, "关闭时 manifest 标记为 false");
  // 严格开启 + 沉默 / 失败降级：mira 沉默、sela 失败（重试 2 次）
  setStrictMode(repo, true); strictBehavior = { mira: "silent", sela: "fail" }; stageCalls.length = 0;
  const res3 = await runner.runTurn({ scriptId: "demo-wuhang", sceneId: "s1", speaker: "director", input: "沉默与失败降级测试。" });
  assert.equal(res3.status, "ok", "单角色失败不污染整回合");
  assert.equal(res3.turn.blocks.filter(b => b.kind === "dialogue").length, 0, "无人发言则无对白");
  assert.equal(stageCalls.length, 1 + 1 + 2, "主演出 1 + mira 1 + sela 失败重试 2");
  const man3: any = res3.turn.manifest; assert.equal(man3.strictCharacters[0].status, "silent"); assert.equal(man3.strictCharacters[1].status, "failed");
  assert.deepEqual(man3.strictCharacters.map((x: any) => x.id), ["mira", "sela"]);
});

test("M3 严格模式 ③ HTTP：PUT 开启后回合按角色分别调用（无玩家时含全部在场 NPC，各自只知道自己 knows 的事实）；关闭恢复单次主演出", async (t) => {
  const { db, server, call } = await boot(); cleanup(t, server, db as never);
  strictBehavior = {}; stageCalls.length = 0; scribeCalls.length = 0;
  assert.equal((await call("PUT", "/api/settings/strict", { enabled: true })).json.enabled, true);
  const r1 = await call("POST", "/api/scripts/demo-wuhang/turns", { sceneId: "s1", speaker: "director", input: "严格模式第一轮。" });
  assert.equal(r1.status, 200, r1.text);
  const main1 = stageCalls.find(r => !r.strictCharacterId)!; const char1 = stageCalls.filter(r => r.strictCharacterId);
  assert.deepEqual(char1.map(r => r.strictCharacterId), ["rai", "mira", "sela"], "无玩家角色时三名在场 NPC 各自调用");
  const raiReq = char1[0]!;
  assert.ok(raiReq.systemText.includes("账本藏在灯塔地窖") && !raiReq.systemText.includes("钥匙是钟楼的") && !raiReq.systemText.includes("门锁被换过"), "雷伊只知道自己 knows 的 f1");
  assert.ok(main1.systemText.includes("【严格知识模式】"));
  assert.equal(stageCalls.length, 4, "主演出 1 + 三个角色 3"); assert.equal(scribeCalls.length, 1);
  assert.equal(r1.json.turn.blocks.filter((b: any) => b.kind === "dialogue").length, 3);
  assert.ok(r1.json.turn.blocks.some((b: any) => b.kind === "dialogue" && b.characterId === "rai"));
  assert.equal(r1.json.turn.manifest.strictKnowledge, true); assert.equal(r1.json.turn.manifest.strictCalls, 3);
  // 关闭严格模式
  assert.equal((await call("PUT", "/api/settings/strict", { enabled: false })).json.enabled, false);
  stageCalls.length = 0; scribeCalls.length = 0;
  const r2 = await call("POST", "/api/scripts/demo-wuhang/turns", { sceneId: "s1", speaker: "director", input: "普通模式第二轮。" });
  assert.equal(r2.status, 200, r2.text);
  assert.equal(stageCalls.length, 1, "关闭后只调用一次主演出"); assert.equal(stageCalls.filter(r => r.strictCharacterId).length, 0); assert.equal(scribeCalls.length, 1);
  assert.equal(r2.json.turn.blocks.length, 3, "主演出的旁白 / 动作 / 对白照常保留");
  assert.ok(!r2.json.turn.manifest.strictKnowledge);
});

test("M3 严格模式 ④ 并发：各角色单人调用与主演出同时发起（不串行等待），结果按 cast 顺序合并且用量汇总", async () => {
  const db = openDatabase(":memory:"); const repo = new Repo(db); await seedDemo(repo);
  try {
    repo.updateScriptMeta("demo-wuhang", { playerCharacterId: "rai" });
    setStrictMode(repo, true);
    const pending: { id: string; resolve: (r: any) => void }[] = [];
    let mainStarted = false; let scribeCalls = 0;
    const concAdapter: LLMAdapter = {
      name: "strict-concurrency-mock",
      async performStage(req) {
        if (!req.strictCharacterId) { mainStarted = true; return { blocks: [{ kind: "narration", text: "雾在码头缓慢移动。" }] as StageBlock[] }; }
        return new Promise((resolve) => {
          pending.push({ id: req.strictCharacterId!, resolve });
          if (pending.length === 2) {
            // 反序完成，仍应按 cast 顺序合并
            const second = pending[1]!; const first = pending[0]!;
            second.resolve({ blocks: [{ kind: "dialogue", characterId: second.id, text: "塞拉斯后完成。" }], usage: { promptTokens: 1, completionTokens: 2, totalTokens: 3 } });
            first.resolve({ blocks: [{ kind: "dialogue", characterId: first.id, text: "米拉先完成。" }], usage: { promptTokens: 4, completionTokens: 5, totalTokens: 9 } });
          }
        });
      },
      async performScribe() { scribeCalls++; return { operations: [] }; },
    };
    const resultPromise = new TurnRunner(repo, concAdapter).runTurn({ scriptId: "demo-wuhang", sceneId: "s1", speaker: "director", input: "让米拉与塞拉斯各自回应。" });
    const res = await Promise.race([
      resultPromise,
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("严格角色调用仍串行等待或未与主演出并发")), 2000)),
    ]);
    assert.equal(mainStarted, true, "主演出已发起");
    assert.deepEqual(pending.map(p => p.id), ["mira", "sela"], "两个角色调用同时发起，未等前一个完成");
    assert.equal(res.status, "ok");
    assert.equal(scribeCalls, 1, "合并完成后才调用一次场记");
    const dialogueIds = res.turn.blocks.filter(b => b.kind === "dialogue").map(b => (b as { characterId?: string }).characterId);
    assert.deepEqual(dialogueIds, ["mira", "sela"], "合并顺序按 cast，不随完成先后变化");
    const man: any = res.turn.manifest;
    assert.equal(man.strictCalls, 2); assert.deepEqual(man.strictCharacters.map((x: any) => x.id), ["mira", "sela"]);
    assert.equal(man.usage.strict.totalTokens, 12, "用量按角色汇总（9 + 3）");
  } finally { db.close(); }
});

test("M3 严格模式 ⑤ 并发上限：strictConcurrency 限制在途角色调用数，结果仍按 cast 顺序合并；manifest 记录耗时 timings", async () => {
  const db = openDatabase(":memory:"); const repo = new Repo(db); await seedDemo(repo);
  try {
    repo.updateScriptMeta("demo-wuhang", { playerCharacterId: "rai" });
    // 在场 4 名可调用 NPC：mira / sela / mor（active）/ wei（planned 不排除）；lao 已归档被排除
    repo.updateSceneCast("demo-wuhang", "s1", ["rai", "mira", "sela", "mor", "wei"]);
    setStrictMode(repo, true);
    let active = 0; let maxActive = 0; const started: string[] = [];
    const capAdapter: LLMAdapter = {
      name: "strict-cap-mock",
      async performStage(req) {
        if (!req.strictCharacterId) return { blocks: [{ kind: "narration", text: "雾起。" }] as StageBlock[] };
        active++; maxActive = Math.max(maxActive, active); started.push(req.strictCharacterId);
        await new Promise(r => setTimeout(r, 15));
        active--;
        return { blocks: [{ kind: "dialogue", characterId: req.strictCharacterId, text: "回应。" }], usage: { promptTokens: 2, completionTokens: 1, totalTokens: 3 } };
      },
      async performScribe() { return { operations: [] }; },
    };
    const res = await new TurnRunner(repo, capAdapter).runTurn({ scriptId: "demo-wuhang", sceneId: "s1", speaker: "director", input: "让所有人回应。", strictConcurrency: 2, strictRetryDelayMs: 0 });
    assert.equal(res.status, "ok", JSON.stringify(res.errors || []));
    assert.equal(started.length, 4, "四名可调用 NPC 都发起");
    assert.ok(maxActive <= 2, "同时在途不超过 strictConcurrency=2，实际 " + maxActive);
    assert.ok(maxActive >= 2, "确实并发（至少 2 个同时在途）");
    const man: any = res.turn.manifest;
    assert.deepEqual(man.strictCharacters.map((x: any) => x.id), ["mira", "sela", "mor", "wei"], "结果仍按 cast 顺序");
    assert.deepEqual(res.turn.blocks.filter(b => b.kind === "dialogue").map(b => (b as any).characterId), ["mira", "sela", "mor", "wei"], "合并顺序按 cast");
    assert.equal(man.usage.strict.totalTokens, 12);
    assert.equal(typeof man.timings.totalMs, "number"); assert.ok(man.timings.totalMs >= 0);
    assert.equal(typeof man.timings.stageMs, "number"); assert.equal(typeof man.timings.strictMs, "number"); assert.equal(typeof man.timings.scribeMs, "number");
  } finally { db.close(); }
});
