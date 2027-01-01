// M2-4 冒险书导出：Markdown 或自包含 HTML（无脚本、全部正文转义）。
import type { Repo } from "./repo.ts";
import { renderInputPartsForText } from "./input-parts.ts";

export interface AdventureBook { title: string; markdown: string; html: string }

function escHtml(s: string): string { return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;"); }

export function buildAdventureBook(repo: Repo, scriptId: string, branchId?: string): AdventureBook {
  const script = repo.getScript(scriptId); if (!script) throw new Error("剧本不存在：" + scriptId);
  const main = repo.getMainBranch(scriptId); const branch = branchId ? repo.getBranch(branchId) : main;
  if (!branch || branch.scriptId !== scriptId) throw new Error("分支不存在：" + String(branchId));
  const st = repo.stateAt(branch.id, Infinity);
  const chapters = repo.listChapters(scriptId); const scenes = repo.listScenes(scriptId);
  const chars = repo.listCharacters(scriptId); const locations = repo.listLocations(scriptId); const locMap = new Map(locations.map(l => [l.id, l.name]));
  const lore = repo.listLore(scriptId); const turns = repo.listTurns(branch.id);
  const threads = repo.listThreads(scriptId).map(t => ({ title: t.title, status: String(st.threads[t.id]?.status || t.status), note: String(st.threads[t.id]?.note ?? t.note) }));
  const facts = Object.entries(st.facts).map(([, f]) => f.content);
  const md: string[] = []; const h: string[] = [];
  const mp = (s: string) => { md.push(s, ""); };
  const hp = (s: string, cls = "") => { h.push("<p" + (cls ? " class=\"" + cls + "\"" : "") + ">" + escHtml(s).replace(/\n/g, "<br>") + "</p>\n"); };
  const hh = (level: number, s: string) => { h.push("<h" + level + ">" + escHtml(s) + "</h" + level + ">\n"); };
  const hq = (s: string) => { h.push("<blockquote>" + escHtml(s).replace(/\n/g, "<br>") + "</blockquote>\n"); };
  mp("# " + script.title + " · 冒险书");
  md.push("> " + (script.mode === "immersive" ? "沉浸剧本" : "导演剧本") + " · 使用当前分支：" + branch.name, "", "> " + (script.premise || "（未写简介）"), "");
  hh(1, script.title + " · 冒险书"); hp((script.mode === "immersive" ? "沉浸剧本" : "导演剧本") + " · 使用当前分支：" + branch.name, "meta"); hp(script.premise || "（未写简介）", "meta");
  if (script.intro && script.intro.trim()) { mp("## 剧本介绍"); mp(script.intro.trim()); hh(2, "剧本介绍"); for (const para of script.intro.trim().split(/\n{2,}/)) hp(para); }
  mp("## 人物"); hh(2, "人物");
  for (const c of chars) {
    const p = c.profile as Record<string, unknown>; const role = String(p.role || "");
    mp("### " + c.name + (role ? "（" + role + "）" : "")); hh(3, c.name + (role ? "（" + role + "）" : ""));
    const lines: string[] = [];
    if (typeof p.description === "string" && p.description.trim()) lines.push(p.description.trim());
    if (typeof p.personality === "string" && p.personality.trim()) lines.push("性格：" + p.personality.trim());
    if (typeof p.speechStyle === "string" && p.speechStyle.trim()) lines.push("说话风格：" + p.speechStyle.trim());
    if (c.purpose) lines.push("目的：" + c.purpose);
    for (const line of lines) { mp(line); hp(line); }
  }
  mp("## 地点"); hh(2, "地点");
  for (const l of locations) { const line = l.name + (l.description ? "：" + l.description : "") + (l.exits.length ? "（出口：" + l.exits.map(id => locMap.get(id) || id).join("、") + "）" : ""); md.push("- " + line); h.push("<p class=\"meta\">" + escHtml(line) + "</p>\n"); } md.push("");
  mp("## 章节与演出"); hh(2, "章节与演出");
  const names = new Map(chars.map(c => [c.id, c.name]));
  const usedScenes = new Set<string>();
  const emitScene = (sc: typeof scenes[number]) => {
    usedScenes.add(sc.id);
    mp("#### " + sc.title); hh(4, sc.title);
    const metaLine = [sc.time ? "时间：" + sc.time : "", sc.mood ? "氛围：" + sc.mood : "", sc.locationId ? "地点：" + (locMap.get(sc.locationId) || sc.locationId) : "", sc.cast.length ? "在场：" + sc.cast.map(id => names.get(id) || id).join("、") : ""].filter(Boolean).join(" ｜ ");
    if (metaLine) { mp("*" + metaLine + "*"); hp(metaLine, "meta"); }
    if (sc.goal) { mp("本场目的：" + sc.goal); hp("本场目的：" + sc.goal); }
    if (sc.summary) { md.push("> 场摘要：" + sc.summary, ""); h.push("<blockquote class=\"summary\"><strong>场摘要：</strong>" + escHtml(sc.summary) + "</blockquote>\n"); }
    const scTurns = turns.filter(t => t.sceneId === sc.id && ((((t.stateResult as { status?: string } | null)?.status) || "ok") === "ok"));
    for (const t of scTurns) {
      const label = t.speaker === "director" ? "导演" : t.speaker === "narrator" ? "旁白" : t.speaker === "multi" ? "多段输入" : (names.get(t.speaker) || t.speaker);
      mp("##### 回合 " + (t.index + 1) + " · " + label); hh(5, "回合 " + (t.index + 1) + " · " + label);
      const inputText = t.inputParts && t.inputParts.length ? renderInputPartsForText(t.inputParts, Object.fromEntries(names)) : t.input;
      if (inputText) { md.push("> " + inputText.split("\n").join("\n> "), ""); hq(inputText); }
      for (const b of t.blocks) {
        if (b.kind === "narration") { mp(b.text); hp(b.text); }
        else if (b.kind === "action") { mp("*（" + b.text + "）*"); hp("（" + b.text + "）", "action"); }
        else { const nm = names.get(b.characterId) || b.characterId; mp("**" + nm + "**：“" + b.text + "”"); h.push("<p class=\"dialogue\"><strong>" + escHtml(nm) + "</strong>：“" + escHtml(b.text) + "”</p>\n"); }
      }
    }
  };
  for (const ch of chapters) {
    mp("### " + ch.title); hh(3, ch.title);
    if (ch.goal) { mp("章目标：" + ch.goal); hp("章目标：" + ch.goal); }
    if (ch.synopsis) { mp(ch.synopsis); hp(ch.synopsis); }
    if (ch.summary) { md.push("> 章摘要：" + ch.summary, ""); h.push("<blockquote class=\"summary\"><strong>章摘要：</strong>" + escHtml(ch.summary) + "</blockquote>\n"); }
    for (const sc of scenes.filter(s => s.chapterId === ch.id)) emitScene(sc);
  }
  for (const sc of scenes.filter(s => !usedScenes.has(s.id))) emitScene(sc);
  mp("## 附录：设定与线索"); hh(2, "附录：设定与线索");
  for (const e of lore) { mp("### " + e.title); hh(3, e.title); if (e.constant) { mp("（常驻设定）"); hp("（常驻设定）", "meta"); } mp(e.content); hp(e.content); if (e.keys.length) { mp("关键词：" + e.keys.join("、")); hp("关键词：" + e.keys.join("、"), "meta"); } }
  if (threads.length) { mp("### 线索"); hh(3, "线索"); for (const t of threads) { const line = "**" + t.title + "**（" + t.status + "）" + (t.note ? "：" + t.note : ""); md.push("- " + line); h.push("<p>" + escHtml(t.title + "（" + t.status + "）" + (t.note ? "：" + t.note : "")) + "</p>\n"); } md.push(""); }
  if (facts.length) { mp("### 事实"); hh(3, "事实"); for (const f of facts) { md.push("- " + f); h.push("<p>" + escHtml(f) + "</p>\n"); } md.push(""); }
  const title = script.title;
  const style = "body{max-width:840px;margin:40px auto;padding:0 22px;font-family:Georgia,'Noto Serif SC','Songti SC',serif;line-height:1.85;color:#231f1a;background:#faf7f0}h1{font-size:32px;margin:0 0 10px}h2{margin-top:38px;border-bottom:1px solid #d9cfbd;padding-bottom:6px}h3{margin-top:28px}h4{margin:22px 0 6px}h5{margin:18px 0 6px;font-size:15px;color:#8a6a2f}p{margin:9px 0}.meta{color:#6c6253;font-size:13.5px}blockquote{margin:10px 0;padding:8px 14px;border-left:3px solid #b58b45;background:#f1eadc;border-radius:0 6px 6px 0}blockquote.summary{background:#f4efe4}.dialogue{margin:7px 0}.action{color:#574f42;font-style:italic}@media print{body{background:#fff;margin:0}}";
  const html = "<!doctype html>\n<html lang=\"zh-CN\">\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n<title>" + escHtml(title) + " · 冒险书</title>\n<style>" + style + "</style>\n</head>\n<body>\n" + h.join("") + "</body>\n</html>\n";
  return { title, markdown: md.join("\n").trimEnd() + "\n", html };
}
