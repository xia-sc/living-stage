// 幕间 Authoring Draft CLI（Skill 在没有 MCP 的宿主里也能用）：
//   node scripts/living-stage-author.mts validate <draft.json> [--json]
//   node scripts/living-stage-author.mts preview <draft.json>
//   node scripts/living-stage-author.mts import <draft.json> [--url http://127.0.0.1:4173]
//   node scripts/living-stage-author.mts guide
import { readFile } from "node:fs/promises";
import { validateDraftLocal, importDraftHttp } from "../packages/mcp/src/client.ts";
import { AUTHORING_GUIDE } from "../packages/mcp/src/guide.ts";

function usage(): string {
  return [
    "幕间 Authoring Draft CLI",
    "",
    "用法：",
    "  node scripts/living-stage-author.mts validate <draft.json> [--json]",
    "  node scripts/living-stage-author.mts preview <draft.json>",
    "  node scripts/living-stage-author.mts import <draft.json> [--url http://127.0.0.1:4173]",
    "  node scripts/living-stage-author.mts guide",
    "",
    "环境变量：LIVING_STAGE_URL（默认 http://127.0.0.1:4173）",
  ].join("\n");
}

async function readDraft(file: string | undefined): Promise<unknown> {
  if (!file) throw new Error("缺少草案文件路径");
  let text: string;
  if (file === "-") {
    const chunks: Buffer[] = [];
    for await (const ch of process.stdin) chunks.push(Buffer.isBuffer(ch) ? ch : Buffer.from(ch));
    text = Buffer.concat(chunks).toString("utf8");
  } else {
    text = await readFile(file, "utf8");
  }
  try { return JSON.parse(text) as unknown; } catch (e) { throw new Error("不是合法 JSON：" + (e instanceof Error ? e.message : String(e))); }
}

async function main(): Promise<number> {
  const argv = process.argv.slice(2);
  const cmd = argv[0] || "";
  let url: string | undefined;
  let jsonOut = false;
  const positional: string[] = [];
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--json") jsonOut = true;
    else if (a === "--url") { url = argv[++i]; if (!url) throw new Error("--url 需要参数"); }
    else if (a.startsWith("--url=")) url = a.slice(6);
    else positional.push(a);
  }
  if (!cmd || cmd === "-h" || cmd === "--help" || cmd === "help") { console.log(usage()); return cmd ? 0 : 1; }
  if (cmd === "guide") { console.log(AUTHORING_GUIDE); return 0; }
  if (cmd !== "validate" && cmd !== "preview" && cmd !== "import") { console.error("未知命令：" + cmd + "\n\n" + usage()); return 1; }
  const draft = await readDraft(positional[0]);
  if (cmd === "validate") {
    const r = validateDraftLocal(draft);
    if (jsonOut) { console.log(JSON.stringify(r, null, 2)); return r.ok ? 0 : 1; }
    if (!r.ok) {
      console.error("校验未通过（" + r.errors.length + " 个错误）：");
      for (const e of r.errors) console.error("- " + e);
      return 1;
    }
    console.log("校验通过：《" + (typeof (draft as { title?: unknown }).title === "string" ? (draft as { title: string }).title : "") + "》");
    console.log("章 " + r.summary.chapters + " · 场 " + r.summary.scenes + " · 人物 " + r.summary.characters + " · 地点 " + r.summary.locations + " · 事实 " + r.summary.facts + "（公开 " + r.summary.publicFacts + " / 受限 " + r.summary.hiddenFacts + "）· 线索 " + r.summary.threads + " · 设定 " + r.summary.lore);
    console.log("模式：" + (r.summary.mode === "immersive" ? "沉浸" : "导演") + (r.summary.playerCharacter ? " · 我的角色：" + r.summary.playerCharacter : ""));
    if (r.warnings.length) { console.log("提醒（不阻断）："); for (const w of r.warnings) console.log("- " + w); }
    return 0;
  }
  if (cmd === "preview") {
    const r = validateDraftLocal(draft);
    if (!r.ok) { console.error("校验未通过：\n" + r.errors.slice(0, 30).join("\n")); return 1; }
    console.log(r.preview);
    return 0;
  }
  // import
  const local = validateDraftLocal(draft);
  if (!local.ok) { console.error("校验未通过，未导入：\n" + local.errors.slice(0, 30).join("\n")); return 1; }
  const r = await importDraftHttp(draft, url ? { baseUrl: url } : {});
  console.log(JSON.stringify(r.data, null, 2));
  return 0;
}

main().then((code) => { process.exitCode = code; }).catch((e) => {
  console.error("失败：" + (e instanceof Error ? e.message : String(e)));
  process.exitCode = 1;
});
