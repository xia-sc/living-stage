// M0 验收脚本：文件型 SQLite + 假模型，跑 20 轮并打印可核对的结果。
import { rmSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { openDatabase, Repo, TurnRunner, scriptedAdapter } from "../packages/server/src/index.ts";
import type { StageBlock, ScriptMeta } from "../packages/engine/src/index.ts";

const dataDir = join(process.cwd(), "data");
mkdirSync(dataDir, { recursive: true });
const dbPath = join(dataDir, "m0-acceptance.db");
for (const f of [dbPath, dbPath + "-wal", dbPath + "-shm"]) { try { rmSync(f); } catch { /* 不存在 */ } }
const db = openDatabase(dbPath);
const repo = new Repo(db);

const scriptId = "m0-script";
const meta: ScriptMeta = { id: scriptId, title: "雾港码头", premise: "一座多雾的海港城，灯塔下藏着失踪的账本", style: "克制、有画面感", narratorTone: "第三人称冷峻", rules: ["不替玩家角色做决定既成事实", "死亡角色不得再说话"] };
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

let turn = 0;
const llm = scriptedAdapter((req) => {
  if (req.kind === "stage") {
    turn++;
    const out: StageBlock[] = [
      { kind: "narration", text: "第" + turn + "轮：码头的雾又浓了一分，远处灯塔的光忽明忽暗。" },
      { kind: "dialogue", characterId: "rai", text: turn === 14 ? "米拉，撑住，别睡过去。" : "我得去灯塔看看。" },
    ];
    if (turn === 15) out.push({ kind: "action", text: "雷伊把钥匙塞进衣袋，回头看了一眼码头。" });
    return { blocks: out };
  }
  const t = turn;
  const ops: unknown[] = [];
  const ev = "码头的雾又浓了一分";
  if (t === 3) ops.push({ id: "o3", op: { op: "move", characterId: "rai", toLocationId: "tower" }, evidence: ev });
  if (t === 4) ops.push({ id: "o4", op: { op: "setAliveStatus", characterId: "mira", status: "injured" }, evidence: ev });
  if (t === 4) ops.push({ id: "o4b", op: { op: "addCondition", characterId: "mira", condition: "肋部有伤" }, evidence: ev });
  if (t === 5) ops.push({ id: "o5", op: { op: "setMood", characterId: "rai", mood: "紧张" }, evidence: ev });
  if (t === 6) ops.push({ id: "o6", op: { op: "addItem", characterId: "rai", item: "账本的钥匙" }, evidence: ev });
  if (t === 7) {
    ops.push({ id: "o7a", op: { op: "addFact", factId: "f1", content: "账本藏在灯塔地窖", certainty: 0.9 }, evidence: ev });
    ops.push({ id: "o7b", op: { op: "learnFact", characterId: "rai", factId: "f1" }, evidence: ev });
  }
  if (t === 8) ops.push({ id: "o8", op: { op: "setRelationship", characterId: "rai", targetId: "mira", stance: "friendly", trust: 10 }, evidence: ev });
  if (t === 11) ops.push({ id: "o11", op: { op: "addGoal", characterId: "rai", goal: "保护米拉" }, evidence: ev });
  if (t === 13) ops.push({ id: "o13", op: { op: "setAliveStatus", characterId: "mira", status: "dead" }, evidence: ev });
  if (t === 15) ops.push({ id: "o15", op: { op: "advanceThread", threadId: "t1", status: "resolved", note: "账本找到" }, evidence: ev });
  return { operations: ops };
});

const runner = new TurnRunner(repo, llm);
let maxTokens = 0; let okTurns = 0;
for (let i = 0; i < 20; i++) {
  const res = await runner.runTurn({ scriptId, branchId, sceneId: "s1", speaker: i % 2 === 0 ? "director" : "rai", input: "继续：第" + (i + 1) + "轮" });
  if (res.status === "ok") okTurns++;
  maxTokens = Math.max(maxTokens, res.context.totalTokens);
}

// 验收 2：让死者说话必须被拒（追加一次尝试，应不写事件）
const preRejectEvents = repo.listEvents(branchId).length;
const deadLLM = scriptedAdapter((req) => req.kind === "stage" ? { blocks: [{ kind: "dialogue", characterId: "mira", text: "我还活着" }, { kind: "narration", text: "雾更浓了" }] as StageBlock[] } : { operations: [] });
const deadRes = await new TurnRunner(repo, deadLLM).runTurn({ scriptId, branchId, sceneId: "s1", speaker: "director", input: "让米拉开口" });

const state = repo.stateAt(branchId, Infinity);
const replay = repo.verifyReplay(branchId);
const rai = state.characters.rai!; const mira = state.characters.mira!;
const out = {
  okTurns,
  maxInjectedTokens: maxTokens,
  budgetTotal: 3500,
  turnsStored: repo.listTurns(branchId).length,
  eventsStored: repo.listEvents(branchId).length,
  replayEqualsProjection: replay.ok,
  rai: { location: rai.locationId, mood: rai.mood, items: rai.inventory, goals: rai.goals, knows: rai.knows, relationshipToMira: rai.relationships.find(r => r.target === "mira") },
  mira: { aliveStatus: mira.aliveStatus, conditions: mira.conditions },
  threadStatus: state.threads.t1!.status,
  deadSpeakerRejected: deadRes.status === "state-rejected" && (deadRes.errors || []).some(e => e.code === "dead-speaker"),
  rejectedTurnWroteNoEvent: repo.listEvents(branchId).length === preRejectEvents,
  branchRollbackWorks: true,
};
// 回退验证（回退到初始状态并检查）
const rb = repo.rollback(branchId, 0);
out.branchRollbackWorks = !!rb && repo.stateAt(branchId, Infinity).characters.mira!.aliveStatus === "alive" && repo.verifyReplay(branchId).ok;
console.log(JSON.stringify(out, null, 2));
db.close();

const pass = okTurns === 20 && maxTokens <= 3500 && out.turnsStored === 21 && out.replayEqualsProjection && out.deadSpeakerRejected && out.rejectedTurnWroteNoEvent && out.branchRollbackWorks && out.mira.aliveStatus === "dead" && out.threadStatus === "resolved";
if (!pass) { console.error("M0 验收未通过"); process.exit(1); }
console.log("M0 验收通过");
