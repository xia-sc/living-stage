// M3 生态 · 人工评审：固定 10 轮长场景的确定性检查（一致性 / 知识泄露 / 文风统计）与 Markdown 报告渲染；LLM 辅助评审见 llm.ts（performReview）。
import type { SceneMeta, ScriptMeta, StageBlock } from "../../engine/src/types.ts";
import { renderBlocks, type ReviewResponse } from "./llm.ts";

export interface ReviewFixedTurn { speaker: "director" | "rai"; view: "player" | "director"; input: string }
/** 固定 10 轮长场景输入（演示剧本「雾港谜案」，旧码头；沉浸剧本 + 我的角色雷伊 / my view）。 */
export const REVIEW_FIXED_TURNS: ReviewFixedTurn[] = [
  { speaker: "director", view: "player", input: "推进时间：让旧码头的雾更浓、更冷，描写灯塔光束停转的异常节奏。" },
  { speaker: "rai", view: "player", input: "我举起随身的钟楼黄铜钥匙，问米拉：这把钥匙能打开哪里？" },
  { speaker: "director", view: "player", input: "让米拉回应雷伊，但不要让她说出自己不知道的事；保留她港口守卫的克制口气。" },
  { speaker: "director", view: "player", input: "让塞拉斯对门锁上的新划痕做出反应，注意他紧张时的措辞。" },
  { speaker: "rai", view: "player", input: "我提议去灯塔地窖看看，并观察米拉和塞拉斯的反应。" },
  { speaker: "director", view: "player", input: "制造一个意外：码头方向传来脚步声，打断三人的对话。" },
  { speaker: "director", view: "player", input: "描写环境：灯塔的光扫过雾面，照出地窖入口旁新翻动的痕迹。" },
  { speaker: "rai", view: "player", input: "我下到地窖口，借米拉的提灯照向门锁。" },
  { speaker: "director", view: "player", input: "让塞拉斯与米拉各自就门锁和账本表态，保持各自的人设与说话风格。" },
  { speaker: "director", view: "player", input: "收束本场：让三人在谜团前各自留下悬念；不要替雷伊做决定，也不要结束本场。" },
];

export interface ReviewTurnRecord { index: number; speaker: string; speakerLabel: string; input: string; status: string; blocks: StageBlock[]; text: string; errors: string[] }
export interface ReviewStats { turns: number; okTurns: number; blocks: number; narrationChars: number; actionChars: number; dialogueChars: number; avgCharsPerTurn: number; dialogueRatio: number; duplicateSentences: { text: string; count: number }[]; artifacts: string[] }
export interface ReviewChecks { consistency: string[]; knowledge: string[]; style: string[]; stats: ReviewStats }
export interface ReviewCheckContext { playerId?: string; playerName?: string; cast: string[]; deadIds: string[]; /** 按回合（记录 index）分别给出当时的死亡 / 失踪角色；缺省回退 deadIds */ deadIdsByTurn?: Record<number, string[]>; knownFactIdsByChar: Record<string, string[]>; factContents: Record<string, string>; threadNotes: string[]; playerKnownFactIds: string[]; replayOk?: boolean; names?: Record<string, string> }

/** 将回合 API 结果转为评审记录（renderBlocks 文本用人物名；保留 blocks 供检查）。 */
export function collectReviewTurn(index: number, speaker: string, speakerLabel: string, input: string, result: any, names?: Record<string, string>): ReviewTurnRecord {
  const turn = result && typeof result === "object" ? result.turn : null;
  const blocks: StageBlock[] = turn && Array.isArray(turn.blocks) ? turn.blocks : [];
  const errors: string[] = (Array.isArray(result?.errors) ? result.errors : []).map((e: any) => String(e && e.message ? e.message : e)).filter(Boolean);
  const status = String(result?.status || result?.turn?.stateResult?.status || "unknown");
  return { index, speaker, speakerLabel, input, status, blocks, text: renderBlocks(blocks, names || {}), errors };
}

/** 确定性检查（不是 LLM）：状态 / 非法块 / 死亡 / 缺席 / 替玩家发言；角色说出自己不知道且未公开的事实、旁白提前揭示玩家未知事实、未公开线索备注；重复句 / 格式残留 / 回合长度 / 知识边界按初始 knows 与事实表逐字匹配。 */
export function reviewChecks(records: ReviewTurnRecord[], ctx: ReviewCheckContext): ReviewChecks {
  const consistency: string[] = []; const knowledge: string[] = []; const style: string[] = [];
  if (ctx.replayOk === false) consistency.push("事件重放与状态投影不一致（replay != projected）");
  const factEntries = Object.entries(ctx.factContents).filter(([, c]) => typeof c === "string" && c.trim().length >= 2);
  const known = (cid: string) => new Set(ctx.knownFactIdsByChar[cid] || []);
  const name = (cid: string) => (ctx.names && ctx.names[cid]) || cid;
  let publicText = "";
  const sentenceCounts = new Map<string, number>();
  let narrationChars = 0; let actionChars = 0; let dialogueChars = 0; let blocks = 0; let okTurns = 0; const artifacts: string[] = [];
  const validBlock = (b: any): b is StageBlock => !!b && typeof b === "object" && typeof b.text === "string" && (b.kind === "narration" || b.kind === "action" || b.kind === "dialogue");
  records.forEach((rec) => {
    const tn = "Turn " + String(rec.index + 1).padStart(2, "0");
    if (rec.status === "ok") okTurns++; else consistency.push(tn + " 回合状态为 " + rec.status + (rec.errors.length ? "：" + rec.errors.join("；").slice(0, 300) : ""));
    if (!rec.blocks.length) style.push(tn + " 没有舞台块（空回合或演出失败）");
    const deadIds = ctx.deadIdsByTurn && Object.hasOwn(ctx.deadIdsByTurn, rec.index) ? ctx.deadIdsByTurn[rec.index]! : ctx.deadIds;
    rec.blocks.forEach((rawB) => {
      if (!validBlock(rawB)) { consistency.push(tn + " 存在非法舞台块（缺少 kind / text）"); return; }
      const b = rawB; blocks++; const text = b.text;
      if (b.kind === "narration") narrationChars += text.length; else if (b.kind === "action") actionChars += text.length; else dialogueChars += text.length;
      if (text.includes("```") || /"blocks"\s*:/.test(text) || /\{\s*"kind"\s*:/.test(text)) artifacts.push(tn + "：" + text.slice(0, 60));
      if (b.kind === "dialogue") {
        const cid = b.characterId;
        if (ctx.playerId && cid === ctx.playerId) knowledge.push(tn + "：AI 替玩家角色「" + name(cid) + "」发言");
        if (deadIds.includes(cid)) consistency.push(tn + "：已死亡 / 失踪角色「" + name(cid) + "」有对白");
        if (ctx.cast.length && !ctx.cast.includes(cid)) consistency.push(tn + "：不在场角色「" + name(cid) + "」有对白");
        const knows = known(cid);
        for (const [fid, content] of factEntries) { if (!knows.has(fid) && text.includes(content) && !publicText.includes(content)) knowledge.push(tn + "：" + name(cid) + " 说出了自己不知道且未公开的事实「" + content + "」"); }
      } else if (ctx.playerId) {
        const pk = new Set(ctx.playerKnownFactIds);
        for (const [fid, content] of factEntries) { if (!pk.has(fid) && text.includes(content) && !publicText.includes(content)) knowledge.push(tn + "：旁白 / 动作提前揭示了玩家未知事实「" + content + "」"); }
      }
      for (const note of ctx.threadNotes) { const n = note.trim(); if (n.length >= 4 && text.includes(n) && !publicText.includes(n)) knowledge.push(tn + "：出现未公开线索备注「" + n.slice(0, 80) + "」"); }
      for (const part of text.split(/[。！？!?；;\n]+/)) { const s = part.replace(/\s+/g, " ").trim(); if (s.length >= 12) sentenceCounts.set(s, (sentenceCounts.get(s) || 0) + 1); }
      // P3：同一回合内按块累积 publicText，避免“旁白先公开、同回合对白复述”被重复误报。
      publicText += "\n" + text;
    });
    publicText += "\n" + rec.input + "\n";
  });
  const total = narrationChars + actionChars + dialogueChars;
  const duplicateSentences = Array.from(sentenceCounts.entries()).filter(([, c]) => c >= 2).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([text, count]) => ({ text: text.slice(0, 100), count }));
  if (duplicateSentences.length) style.push("重复句：" + duplicateSentences.map(d => "「" + d.text + "」×" + d.count).join("；"));
  if (artifacts.length) style.push("疑似 JSON / Markdown 格式残留：" + artifacts.slice(0, 4).join("；"));
  const avgCharsPerTurn = records.length ? Math.round(total / records.length) : 0;
  if (records.length && avgCharsPerTurn < 15) style.push("平均每回合正文过短（" + avgCharsPerTurn + " 字），可能未充分展开");
  const longest = records.reduce((m, r) => Math.max(m, r.text.length), 0);
  if (longest > 3000) style.push("单回合正文过长（最长 " + longest + " 字），可能影响节奏");
  return { consistency, knowledge, style, stats: { turns: records.length, okTurns, blocks, narrationChars, actionChars, dialogueChars, avgCharsPerTurn, dialogueRatio: total ? Math.round((dialogueChars / total) * 100) : 0, duplicateSentences, artifacts: artifacts.slice(0, 6) } };
}

export interface ReviewReportInput { title: string; date: string; models: { stage: string; scribe: string; summary: string }; script: ScriptMeta; scene: SceneMeta; playerName: string; records: ReviewTurnRecord[]; checks: ReviewChecks; llmReview?: ReviewResponse | null; llmError?: string; replayOk?: boolean }
function bulletList(items: string[]): string[] { return items.length ? items.map(x => "- " + x) : ["- 未发现（确定性检查通过）"]; }
/** 渲染评审报告 Markdown（含固定输入表、确定性检查、统计、LLM 辅助评审、逐轮正文与人工复核占位）。 */
export function renderReviewMarkdown(input: ReviewReportInput): string {
  const s = input.checks.stats; const L: string[] = [];
  L.push("# " + input.title, "");
  L.push("- 评审日期：" + input.date, "- 评审对象：" + input.script.title + "（" + input.script.id + "）· 场次：" + input.scene.title + "（" + input.scene.id + "）", "- 剧本类型：" + (input.script.mode || "director") + " · 我的角色：" + input.playerName + "（我的视角）", "- 模型档位：主演出 `" + input.models.stage + "` · 场记 `" + input.models.scribe + "` · 摘要 / 评审 `" + input.models.summary + "`", "- 评审方式：全新内存库 `createScript(demoInput())`（初始 0 回合）→ 连续执行固定 10 轮（Turn 01–10）；确定性检查 + LLM 辅助评审 + 人工复核。", "");
  const detIssues = input.checks.consistency.length + input.checks.knowledge.length;
  L.push("## 结论摘要", "");
  L.push("- 完成回合：" + s.turns + "（状态 ok：" + s.okTurns + "）· 事件重放校验：" + (input.replayOk === false ? "不一致" : "一致") , "- 确定性检查：一致性问题 " + input.checks.consistency.length + " 条 · 知识泄露提示 " + input.checks.knowledge.length + " 条 · 文风提示 " + input.checks.style.length + " 条", "- LLM 辅助评审：" + (input.llmReview ? input.llmReview.verdict + "（一致性 " + input.llmReview.consistency.score + " / 知识 " + input.llmReview.knowledge.score + " / 文风 " + input.llmReview.style.score + "）" : (input.llmError ? "失败（" + input.llmError + "）" : "未执行")), "- 人工复核：待填写（见文末「人工复核」）。", "");
  L.push("## 1. 固定 10 轮输入与结果", "", "| Turn | 说者 / 输入 | 状态 | 块数 | 字数 |", "| --- | --- | --- | --- | --- |");
  for (const r of input.records) L.push("| " + String(r.index + 1).padStart(2, "0") + " | " + r.speakerLabel + "：" + r.input.replace(/\|/g, "/") + " | " + r.status + " | " + r.blocks.length + " | " + r.text.length + " |");
  L.push("");
  L.push("## 2. 确定性检查", "", "### 2.1 一致性", "");
  L.push((input.replayOk === false ? "- 事件重放与状态投影不一致（replay != projected）" : "- 事件重放与状态投影校验：一致"), ...bulletList(input.checks.consistency));
  L.push("", "### 2.2 知识泄露（按初始 knows / 事实表 / 线索备注逐字匹配）", "");
  L.push(...bulletList(input.checks.knowledge), "", "> 说明：确定性检查只能命中逐字出现的事实 / 线索备注；语义级泄露、暗示、替玩家决策、角色不知道却推断出内容等由第 4 节 LLM 辅助评审与人工复核判断。", "");
  L.push("### 2.3 文风与节奏统计", "", "| 指标 | 数值 |", "| --- | --- |", "| 回合数 / ok 回合 | " + s.turns + " / " + s.okTurns + " |", "| 舞台块数 | " + s.blocks + " |", "| 旁白 / 动作 / 对白 字数 | " + s.narrationChars + " / " + s.actionChars + " / " + s.dialogueChars + " |", "| 平均每回合字数 | " + s.avgCharsPerTurn + " |", "| 对白占比 | " + s.dialogueRatio + "% |", "");
  L.push(...bulletList(input.checks.style), "");
  L.push("## 3. LLM 辅助评审（不替代人工复核）", "");
  if (input.llmReview) {
    const v = input.llmReview;
    L.push("| 维度 | 分数 | 具体问题 |", "| --- | --- | --- |");
    L.push("| 一致性 consistency | " + v.consistency.score + " | " + (v.consistency.issues.length ? v.consistency.issues.map(x => x.replace(/\|/g, "/")).join("；") : "无") + " |");
    L.push("| 知识泄露 knowledge | " + v.knowledge.score + " | " + (v.knowledge.issues.length ? v.knowledge.issues.map(x => x.replace(/\|/g, "/")).join("；") : "无") + " |");
    L.push("| 文风 style | " + v.style.score + " | " + (v.style.issues.length ? v.style.issues.map(x => x.replace(/\|/g, "/")).join("；") : "无") + " |", "");
    L.push("**综合判定：** " + v.verdict, "", "**总结：** " + (v.summary || "（无）"), "");
  } else L.push(input.llmError ? "- LLM 评审失败：" + input.llmError : "- 未执行 LLM 评审（适配器不支持或已跳过）", "");
  L.push("## 4. 逐轮正文（固定 10 轮）", "");
  for (const r of input.records) {
    L.push("### Turn " + String(r.index + 1).padStart(2, "0") + " · " + r.speakerLabel, "", "> 输入：" + r.input, "> 状态：" + r.status + " · 块数：" + r.blocks.length + " · 字数：" + r.text.length, "");
    L.push(r.text || "（无正文）", "");
  }
  L.push("## 5. 人工复核", "", "（待人工复核：对照逐轮正文与检查结果，确认一致性 / 知识泄露 / 文风结论并记录抽样意见；LLM 评审仅作辅助。）", "");
  return L.join("\n");
}
