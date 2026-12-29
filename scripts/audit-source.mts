// 来源重合审计：对比本仓库与外部的 SillyTavern 仓库文本，发现长行与 token n-gram 逐字/近逐字复用。
// 用法：node scripts/audit-source.mts <SillyTavern 路径>
// 说明：启发式检查，不能证明思想层面的独立创作；命中项需人工判断后重写或说明。
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, extname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const stArg = process.argv[2];
if (!stArg) { console.error("用法：node scripts/audit-source.mts <SillyTavern 路径>"); process.exit(2); }
const st = resolve(stArg);
if (!existsSync(st)) { console.error("找不到路径：" + st); process.exit(2); }

const skip = new Set([".git", "node_modules", "data", "backups", ".package-cache", "dist", ".compat-tmp"]);
const exts = new Set([".ts", ".mts", ".js", ".mjs", ".json", ".md", ".yml", ".yaml", ".css", ".html"]);
function walk(dir, out) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    let s; try { s = statSync(p); } catch { continue; }
    if (s.isDirectory()) { if (!skip.has(name)) walk(p, out); }
    else if (exts.has(extname(name))) out.push(p);
  }
}
function readSafe(f) { try { return readFileSync(f, "utf8"); } catch { return ""; } }

// 本仓库候选文件（排除锁文件与 docs/audit 自身，避免审计报告里的引用被误报）
const ourFiles = [];
walk(root, ourFiles);
const ourRel = (f) => relative(root, f).replace(/\\/g, "/");
const ours = ourFiles.filter(f => { const r = ourRel(f); return r !== "package-lock.json" && !r.startsWith("docs/audit/"); });

// ST 候选文件：public/scripts 与 src（若存在）
const stFiles = [];
for (const sub of ["public/scripts", "src"]) { const d = join(st, sub); if (existsSync(d)) walk(d, stFiles); }

// 1) 逐行长片段（归一化去空白，长度 >= 25 且非纯符号行）
const norm = (t) => t.replace(/\r/g, "").split("\n").map(l => l.replace(/\s+/g, " ").trim()).filter(l => l.length >= 25 && !/^[\s{}()\[\];,]+$/.test(l));
const stLines = new Map();
for (const f of stFiles) for (const l of norm(readSafe(f))) if (!stLines.has(l)) stLines.set(l, relative(st, f));
const lineHits = []; let ourLineCount = 0;
for (const f of ours) for (const l of norm(readSafe(f))) { ourLineCount++; if (stLines.has(l)) lineHits.push({ file: ourRel(f), text: l.slice(0, 140), stFile: stLines.get(l) }); }

// 2) token 12-gram（按非标识符切词）
const N = 12;
const tokens = (t) => t.replace(/\r/g, "").split(/[^A-Za-z0-9_\u4e00-\u9fff]+/).filter(x => x.length > 1);
const stGrams = new Map();
for (const f of stFiles) { const tk = tokens(readSafe(f)); for (let i = 0; i + N <= tk.length; i++) { const g = tk.slice(i, i + N).join(" "); if (!stGrams.has(g)) stGrams.set(g, relative(st, f)); } }
const gramHits = []; let ourGramCount = 0;
for (const f of ours) { const tk = tokens(readSafe(f)); for (let i = 0; i + N <= tk.length; i++) { ourGramCount++; const g = tk.slice(i, i + N).join(" "); if (stGrams.has(g)) gramHits.push({ file: ourRel(f), gram: g.slice(0, 140), stFile: stGrams.get(g) }); } }

// 3) 素材文件（图片/字体/zip）——本仓库若出现需人工确认来源
const media = ourFiles.filter(f => /\.(png|jpe?g|webp|gif|svg|ico|ttf|woff2?|zip)$/i.test(f)).map(ourRel);

const result = {
  scanned: { ourFiles: ours.length, stFiles: stFiles.length },
  ourLongLines: ourLineCount,
  exactLineHits: lineHits.length,
  lineHits: lineHits.slice(0, 20),
  tokenNgram: N,
  ourNgrams: ourGramCount,
  ngramHits: gramHits.length,
  ngramSample: gramHits.slice(0, 20),
  mediaFilesInOurRepo: media,
};
console.log(JSON.stringify(result, null, 2));
process.exit(lineHits.length || gramHits.length ? 1 : 0);
