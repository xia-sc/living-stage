// AI 开场：空场由模型生成第一回合（input 留空、隐藏开场指令、manifest.opening），已有回合 / 已开始场次拒绝；玩家仍可自己写第一句。
import test from "node:test";
import assert from "node:assert/strict";
import { openDatabase, Repo, demoInput, TurnRunner, createApp, scriptedAdapter, OPENING_INSTRUCTION } from "../packages/server/src/index.ts";
import type { StageBlock } from "../packages/engine/src/index.ts";
import type { Server } from "node:http";

test("AI 开场 ① TurnRunner：空场 opening 生成第一回合（隐藏指令、input 为空、manifest.opening），非空场拒绝；随后可正常自己写", async () => {
  const db = openDatabase(":memory:"); const repo = new Repo(db);
  try {
    const { scriptId, branchId } = repo.createScript(demoInput());
    const seen: string[] = [];
    const llm = scriptedAdapter((req) => {
      if (req.kind === "stage") {
        seen.push(req.userInput);
        return { blocks: [{ kind: "narration", text: "夜深了，剑冢内只有风声。" }, { kind: "dialogue", characterId: "mira", text: "谁在那里？" }] as StageBlock[] };
      }
      if (req.kind === "scribe") return { operations: [] };
      return { summary: "摘要" };
    });
    const runner = new TurnRunner(repo, llm);
    const r = await runner.runTurn({ scriptId, branchId, sceneId: "s1", speaker: "director", input: "", opening: true });
    assert.equal(r.status, "ok", JSON.stringify(r.errors));
    assert.equal(seen[0], OPENING_INSTRUCTION, "开场应把隐藏开场指令发给主演出");
    assert.equal(r.turn.input, "", "隐藏指令不写入回合 input");
    assert.equal((r.turn.manifest as Record<string, unknown>).opening, true);
    assert.equal(r.turn.blocks.length, 2);

    await assert.rejects(
      () => runner.runTurn({ scriptId, branchId, sceneId: "s1", speaker: "director", input: "", opening: true }),
      /本场已经开始/,
      "已有回合的场次不能再生成开场",
    );

    const r2 = await runner.runTurn({ scriptId, branchId, sceneId: "s1", speaker: "director", input: "我推门走进剑冢。" });
    assert.equal(r2.status, "ok");
    assert.equal(seen[1], "我推门走进剑冢。", "普通回合仍使用玩家输入");
    assert.equal(r2.turn.input, "我推门走进剑冢。");
  } finally { db.close(); }
});

test("AI 开场 ② HTTP：opening:true 允许空 input；第二次返回 400；玩家仍可自己输入开场", async (t) => {
  const db = openDatabase(":memory:"); const repo = new Repo(db);
  const { scriptId } = repo.createScript(demoInput());
  const llm = scriptedAdapter((req) => {
    if (req.kind === "stage") return { blocks: [{ kind: "narration", text: "开场旁白。" }] as StageBlock[] };
    if (req.kind === "scribe") return { operations: [] };
    return { summary: "摘要" };
  });
  const server: Server = createApp(repo, { makeLlm: () => llm });
  await new Promise<void>(r => (server as unknown as { listen: (port: number, host: string, cb: () => void) => void }).listen(0, "127.0.0.1", r));
  t.after(async () => { (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.(); await new Promise<void>(r => server.close(() => r())); db.close(); });
  const addr = server.address(); const port = typeof addr === "object" && addr ? addr.port : 0;
  const base = "http://127.0.0.1:" + port;
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, { method, headers: body !== undefined ? { "Content-Type": "application/json" } : undefined, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await res.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* ignore */ }
    return { status: res.status, json, text };
  };
  const path = "/api/scripts/" + encodeURIComponent(scriptId) + "/turns";
  const r1 = await call("POST", path, { sceneId: "s1", opening: true, view: "director" });
  assert.equal(r1.status, 200, r1.text);
  assert.equal(r1.json.status, "ok");
  assert.equal(r1.json.turn.input, "");
  assert.equal(r1.json.turn.manifest.opening, true);
  const r2 = await call("POST", path, { sceneId: "s1", opening: true, view: "director" });
  assert.equal(r2.status, 400, "第二次开场应被拒绝");
  assert.ok(String(r2.json?.error || r2.text).includes("已经开始"), r2.text);
  const r3 = await call("POST", path, { sceneId: "s1", speaker: "director", input: "我自己写的开场。" });
  assert.equal(r3.status, 200, r3.text);
  assert.equal(r3.json.turn.input, "我自己写的开场。");
});
