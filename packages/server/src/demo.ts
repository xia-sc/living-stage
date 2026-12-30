// 演示剧本种子：与定稿原型一致的数据；首次启动（无剧本时）写入。
import type { CreateScriptInput } from "./repo.ts";
import type { Repo } from "./repo.ts";
import { TurnRunner } from "./engine.ts";
import { scriptedAdapter } from "./llm.ts";

export function demoInput(): CreateScriptInput {
  return {
    meta: {
      id: "demo-wuhang", title: "雾港谜案", mode: "director",
      premise: "一座多雾的海港城，灯塔下藏着失踪的账本",
      intro: "# 雾港谜案\n\n> 一座多雾的海港城，灯塔下藏着失踪的账本。\n\n## 故事\n\n账本失踪后的第一个夜晚，雷伊与米拉在旧码头碰头。灯塔的门锁上有新的划痕，而灯塔管理员塞拉斯说，那并不是他留下的。\n\n## 主要人物\n\n- **雷伊** · 调查员 · 主演：冷静、执拗，不轻易下结论。\n- **米拉** · 港口守卫 · 常驻：今夜值守码头，肋部带着旧伤。\n- **塞拉斯** · 灯塔管理员 · 章节人物：守着地窖，也守着某个秘密。\n\n## 玩法提示\n\n- 在下方导演台写下导演指令，或切换为「扮演某角色」说一句话。\n- 每回合的状态变化只挂在回合的「状态变化」上，可逐条撤销。\n- 右栏「活状态」里可以查看人物表、设定、线索与事实；场次人物在场末确认归档或提升。\n\n---\n\n*从介绍页点击「进入剧本」开始演出；也可以回到剧本库双击本卡片直接进入。*",
      style: "克制、有画面感，第三人称冷峻",
      narratorTone: "第三人称冷峻，只描述可见可闻的事，不直接宣读人物心理",
      rules: ["不替玩家角色决定既成事实", "死亡角色不再对白"],
    },
    characters: [
      { id: "rai", name: "雷伊", tier: "lead", scope: "script", profile: { role: "调查员", description: "受雇调查灯塔账本失踪的私家调查员。", personality: "冷静、执拗、不轻易下结论。", speechStyle: "短句，少形容词。" }, state: { locationId: "dock", mood: "警觉", goals: ["查清灯塔账本"], inventory: ["黄铜钥匙（钟楼）"], knows: ["f1"] } },
      { id: "mira", name: "米拉", tier: "recurring", scope: "script", profile: { role: "港口守卫", description: "今夜值守旧码头的港口守卫。", speechStyle: "口气克制，习惯先观察再开口。" }, state: { locationId: "dock", mood: "平静", aliveStatus: "injured", conditions: ["肋部有伤"], inventory: ["提灯"], knows: ["f2"] } },
      { id: "sela", name: "塞拉斯", tier: "arc", scope: "chapter", scopeRef: "c1", profile: { role: "灯塔管理员", description: "看守灯塔与地窖钥匙的人，今夜格外紧张。" }, state: { locationId: "dock", mood: "焦虑", goals: ["守住地窖"], knows: ["f3"] } },
      { id: "lao", name: "老周", tier: "bit", scope: "scene", scopeRef: "s1", lifecycle: "archived", profile: { role: "码头更夫", description: "第一场里在码头敲更的老人；提供过一句证词。" }, state: { locationId: "dock" }, purpose: "为码头提供证词" },
      { id: "mor", name: "莫里斯", tier: "arc", scope: "chapter", scopeRef: "c1", lifecycle: "active", profile: { role: "灯塔看守", description: "上一班看守，知道灯塔里发生过什么。" }, state: { locationId: "tower", mood: "不安" } },
      { id: "wei", name: "魏斯", tier: "arc", scope: "chapter", scopeRef: "c2", lifecycle: "planned", profile: { role: "港务官", description: "潮水退去后才会登场的港务官。" }, state: { locationId: "dock" } },
    ],
    locations: [
      { id: "dock", name: "旧码头", description: "潮湿的木板，尽头通向灯塔的石阶。", exits: ["tower"], conditions: [] },
      { id: "tower", name: "灯塔", description: "海雾中的石塔，地窖的门锁有新划痕。", exits: ["dock"], conditions: [] },
    ],
    chapters: [
      { id: "c1", scriptId: "demo-wuhang", title: "第一章 · 雾港", goal: "找到失踪的账本", synopsis: "账本失踪后的第一个夜晚，雷伊与米拉在旧码头碰头。", state: "open", summary: "" },
      { id: "c2", scriptId: "demo-wuhang", title: "第二章 · 退潮", goal: "在退潮前查明谁换了地窖的锁", synopsis: "潮水退去之前，有人会先动手。", state: "open", summary: "" },
    ],
    scenes: [
      { id: "s1", scriptId: "demo-wuhang", chapterId: "c1", title: "旧码头", locationId: "dock", time: "深夜", mood: "潮冷", goal: "接近灯塔，确认账本是否藏在地窖，并留意门锁的异常。", entryCondition: "", exitCondition: "", cast: ["rai", "mira", "sela"], ensemble: ["码头脚夫 2–3 人（扛货、避让）"], state: "open", summary: "", order: 0 },
      { id: "s2", scriptId: "demo-wuhang", chapterId: "c2", title: "潮汐线以下", locationId: "dock", time: "凌晨", mood: "退潮", goal: "在退潮前查明谁换了地窖的锁。", entryCondition: "第一章结束后", exitCondition: "", cast: ["rai"], ensemble: [], state: "open", summary: "", order: 1 },
    ],
    lore: [
      { id: "l1", scriptId: "demo-wuhang", title: "海雾", content: "夜里海雾会吞没灯塔的光，三步之外只闻其声。", keys: ["灯塔", "雾"], constant: false },
      { id: "l2", scriptId: "demo-wuhang", title: "港务规矩", content: "入夜后码头只留一道门，钥匙由值守人保管。", keys: ["码头", "值守"], constant: false },
      { id: "l3", scriptId: "demo-wuhang", title: "世界规则", content: "此城没有魔法；所有异常都有可追查的人为原因。", keys: [], constant: true },
    ],
    threads: [
      { id: "t1", scriptId: "demo-wuhang", title: "失踪的账本", status: "open", relatedCharacters: ["rai", "mira"], note: "账本藏在灯塔地窖；钥匙却在钟楼。" },
      { id: "t2", scriptId: "demo-wuhang", title: "谁换了地窖的锁", status: "advanced", relatedCharacters: ["sela"], note: "塞拉斯说第二天早上才发现新划痕。" },
    ],
    facts: [
      { id: "f1", scriptId: "demo-wuhang", content: "账本藏在灯塔地窖", certainty: 0.9, sourceTurnId: null },
      { id: "f2", scriptId: "demo-wuhang", content: "钥匙是钟楼的", certainty: 0.8, sourceTurnId: null },
      { id: "f3", scriptId: "demo-wuhang", content: "门锁被换过", certainty: 0.7, sourceTurnId: null },
    ],
  };
}

const TURN1 = [
  { kind: "narration" as const, text: "海雾从码头尽头漫过来，把最后一盏船灯吞进灰白的棉絮里。木板在脚下发出细碎的吱呀声，像有人躲在下面翻身。" },
  { kind: "narration" as const, text: "雷伊站在系船柱旁，风衣下摆被潮气黏住。米拉提着灯，光只照得出三步远的木板；塞拉斯背靠灯塔的铁门，指节攥得发白。" },
  { kind: "dialogue" as const, characterId: "mira", text: "这个时辰不会有人来码头。你到底在找什么，雷伊？" },
  { kind: "dialogue" as const, characterId: "rai", text: "账本。灯塔管理员说它三天前就不见了。" },
  { kind: "dialogue" as const, characterId: "sela", text: "我只在下班前锁了一道门。可第二天早上，门锁的划痕是新的。" },
  { kind: "action" as const, text: "远处，灯塔的灯芯闪了一下，又沉进雾里。" },
];
const TURN2 = [
  { kind: "narration" as const, text: "那束光没有按灯塔的节律旋转——它停了三秒，才缓缓扫向海面。米拉抬高提灯，让光晕斜斜地撞在雷伊的侧脸上。" },
  { kind: "dialogue" as const, characterId: "mira", text: "……塔楼今晚换过人守吗？这不是塞拉斯值班的节奏。" },
  { kind: "action" as const, text: "塞拉斯没有回头，喉结动了一下。" },
];

/** 首次启动时写入演示剧本并跑两轮脚本化演出（不调用真实模型）。 */
export async function seedDemo(repo: Repo): Promise<string | null> {
  if (repo.listScripts().length > 0) return null;
  const { scriptId, branchId } = repo.createScript(demoInput());
  let n = 0;
  const llm = scriptedAdapter((req) => {
    if (req.kind === "stage") { n++; return { blocks: n === 1 ? TURN1 : TURN2 }; }
    if (n === 1) return { operations: [
      { id: "d1", op: { op: "addGoal", characterId: "rai", goal: "确认钟楼钥匙的来历" }, evidence: "账本。灯塔管理员说它三天前就不见了。" },
      { id: "d2", op: { op: "setMood", characterId: "sela", mood: "惊惧" }, evidence: "门锁的划痕是新的。" },
    ] };
    return { operations: [
      { id: "d3", op: { op: "setMood", characterId: "mira", mood: "戒备" }, evidence: "塔楼今晚换过人守吗？" },
      { id: "d4", op: { op: "setMood", characterId: "sela", mood: "惊惧" }, evidence: "塞拉斯没有回头，喉结动了一下。" },
      { id: "d5", op: { op: "setMood", characterId: "rai", mood: "紧张" }, evidence: "让光晕斜斜地撞在雷伊的侧脸上。" },
    ] };
  });
  const runner = new TurnRunner(repo, llm);
  await runner.runTurn({ scriptId, branchId, sceneId: "s1", speaker: "director", input: "开场：夜深了，旧码头的雾漫上来。" });
  await runner.runTurn({ scriptId, branchId, sceneId: "s1", speaker: "director", input: "让米拉注意到塔楼那束反常的光，但不要让她立刻说出猜测。" });
  return scriptId;
}
