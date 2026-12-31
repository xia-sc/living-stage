// M3 生态 · 人工评审脚本：全新内存库 createScript(demoInput())（0 回合）→ 沉浸 + 我的角色雷伊 → 连续固定 10 轮（眠 view=player）→ 确定性检查 + LLM 辅助评审 → 写 Markdown 报告。
// 用法：LIVING_STAGE_STAGE_MODEL=... node scripts/m3-review.mts [--out internal-docs/audit/m3-review-YYYYMMDD.md]
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { openDatabase, Repo, createApp, demoInput, makeLlm, getModelSettings, REVIEW_FIXED_TURNS, collectReviewTurn, reviewChecks, renderReviewMarkdown } from "../packages/server/src/index.ts";
import type { Server } from "node:http";

async function main() {
  const args = process.argv.slice(2); const outIdx = args.indexOf("--out");
  const date = new Date().toISOString().slice(0, 10);
  const outPath = outIdx >= 0 && args[outIdx + 1] ? args[outIdx + 1]! : "internal-docs/audit/m3-review-" + date.replace(/-/g, "") + ".md";
  const db = openDatabase(":memory:"); const repo = new Repo(db);
  const seed = demoInput();
  const { scriptId } = repo.createScript(seed);
  const server: Server = createApp(repo);
  await new Promise<void>((r) => (server as unknown as { listen: (port: number, host: string, cb: () => void) => void }).listen(0, "127.0.0.1", r));
  const addr = server.address(); const port = typeof addr === "object" && addr ? addr.port : 0; const base = "http://127.0.0.1:" + port;
  const mainBranchId = repo.getMainBranch(scriptId).id;
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, { method, headers: body !== undefined ? { "Content-Type": "application/json" } : {}, body: body !== undefined ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(240000) });
    const text = await res.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* text */ } return { status: res.status, json, text };
  };
  try {
    const patch = await call("PATCH", "/api/scripts/" + scriptId, { mode: "immersive", playerCharacterId: "rai" });
    if (patch.status !== 200) throw new Error("设置沉浸 / 我的角色失败：" + patch.status + " " + patch.text.slice(0, 200));
    const chars = repo.listCharacters(scriptId); const names: Record<string, string> = {}; for (const c of chars) names[c.id] = c.name;
    const records = [];
    for (let i = 0; i < REVIEW_FIXED_TURNS.length; i++) {
      const ft = REVIEW_FIXED_TURNS[i]!; const speaker = ft.speaker; const speakerLabel = speaker === "rai" ? "雷伊（玩家）" : "导演指令";
      const t0 = Date.now(); let json: any = null; let httpStatus = 0; let httpText = "";
      try { const r = await call("POST", "/api/scripts/" + scriptId + "/turns", { sceneId: "s1", speaker, input: ft.input, view: ft.view }); httpStatus = r.status; json = r.json; httpText = r.text; } catch (e) { httpText = String((e as Error).message || e); }
      if (!json) json = { status: "http-" + httpStatus, turn: null, errors: [{ message: httpText.slice(0, 300) }] };
      const rec = collectReviewTurn(i, speaker, speakerLabel, ft.input, json, names);
      records.push(rec);
      console.log("Turn " + String(i + 1).padStart(2, "0") + "/10", rec.status, "blocks=" + rec.blocks.length, "chars=" + rec.text.length, "ms=" + (Date.now() - t0));
    }
    let replayOk = true; let replayMsg = "";
    try { const vr = repo.verifyReplay(mainBranchId); replayOk = vr.ok; if (!vr.ok) replayMsg = "重放与投影不一致"; } catch (e) { replayOk = false; replayMsg = String((e as Error).message || e); }
    const factContents: Record<string, string> = {}; for (const f of seed.facts || []) factContents[f.id] = f.content;
    const knownFactIdsByChar: Record<string, string[]> = {}; for (const c of seed.characters) knownFactIdsByChar[c.id] = (c.state && c.state.knows) ? c.state.knows.slice() : [];
    const threadNotes = (seed.threads || []).map(t => t.note).filter(Boolean);
    const finalState = repo.stateAt(mainBranchId, Infinity);
    const deadIds = Object.keys(finalState.characters).filter(id => { const s = finalState.characters[id]; return !!s && (s.aliveStatus === "dead" || s.aliveStatus === "missing"); });
    // 按回合当时状态计算死亡 / 失踪角色，避免用最终状态回看历史回合造成误报。
    const deadIdsByTurn: Record<number, string[]> = {};
    {
      const turnsByIndex = new Map(repo.listTurns(mainBranchId).map(t => [t.index, t]));
      const deadIn = (st: ReturnType<Repo["stateAt"]>) => Object.keys(st.characters).filter(id => { const s = st.characters[id]; return !!s && (s.aliveStatus === "dead" || s.aliveStatus === "missing"); });
      let prevSeq = 0;
      for (const r of records) {
        const turn = turnsByIndex.get(r.index);
        const sr = turn && turn.stateResult && typeof turn.stateResult === "object" ? turn.stateResult as { eventSeq?: unknown } : null;
        const eventSeq = sr && typeof sr.eventSeq === "number" && Number.isFinite(sr.eventSeq) ? sr.eventSeq : null;
        deadIdsByTurn[r.index] = deadIn(repo.stateAt(mainBranchId, eventSeq === null ? prevSeq : eventSeq - 1));
        if (eventSeq !== null) prevSeq = eventSeq;
      }
    }
    const scene = repo.getScene(scriptId, "s1")!;
    const checks = reviewChecks(records, { playerId: "rai", playerName: "雷伊", cast: scene.cast, deadIds, deadIdsByTurn, knownFactIdsByChar, factContents, threadNotes, playerKnownFactIds: knownFactIdsByChar.rai || [], replayOk, names });
    let llmReview = null; let llmError = "";
    try {
      const llm = makeLlm(repo); if (!llm.performReview) throw new Error("当前模型适配器不支持 performReview");
      const scriptNow = repo.getScript(scriptId)!;
      llmReview = await llm.performReview({
        script: scriptNow, scene, playerName: "雷伊",
        playerKnownFacts: (knownFactIdsByChar.rai || []).map(id => factContents[id] || "").filter(Boolean),
        playerHiddenFacts: Object.entries(factContents).filter(([id]) => !(knownFactIdsByChar.rai || []).includes(id)).map(([, c]) => c),
        knownByCharacter: chars.map(c => ({ id: c.id, name: c.name, knownFacts: (knownFactIdsByChar[c.id] || []).map(id => factContents[id] || "").filter(Boolean) })),
        hiddenThreadNotes: threadNotes,
        turns: records.map(r => ({ index: r.index, speakerLabel: r.speakerLabel, input: r.input, text: r.text })),
        style: scriptNow.style, narratorTone: scriptNow.narratorTone,
      });
    } catch (e) { llmError = String((e as Error).message || e); }
    const settings = getModelSettings(repo); const scripted = process.env.LIVING_STAGE_LLM === "scripted";
    const markdown = renderReviewMarkdown({
      title: "幕间 · M3 生态人工评审报告（固定 10 轮长场景）", date,
      models: { stage: scripted ? "scripted" : settings.stageModel, scribe: scripted ? "scripted" : settings.scribeModel, summary: scripted ? "scripted" : (settings.summaryModel || settings.scribeModel || settings.stageModel) },
      script: repo.getScript(scriptId)!, scene, playerName: "雷伊", records, checks, llmReview, llmError, replayOk,
    });
    const abs = resolve(outPath); mkdirSync(dirname(abs), { recursive: true }); writeFileSync(abs, markdown, "utf8");
    console.log("REVIEW_REPORT=" + abs);
    console.log(JSON.stringify({ turns: records.length, statuses: records.map(r => r.status), replayOk: replayOk && !replayMsg, deterministic: { consistency: checks.consistency.length, knowledge: checks.knowledge.length, style: checks.style.length }, llmReview: llmReview ? { verdict: llmReview.verdict, consistency: llmReview.consistency.score, knowledge: llmReview.knowledge.score, style: llmReview.style.score } : null, llmError }, null, 1));
  } finally {
    await new Promise<void>((r) => { (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.(); server.close(() => r()); });
    db.close();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
