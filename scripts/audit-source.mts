// 来源重合审计：对比本仓库与外部的 SillyTavern 仓库文本，发现长行与 token n-gram 逐字/近逐字复用。
// 用法：node scripts/audit-source.mts <SillyTavern 路径>
// 说明：启发式检查，不能证明思想层面的独立创作；命中项需人工判断后重写或说明。
// 扫描范围：本仓库被 Git 跟踪的文本文件（排除锁文件）；ST 的 public/scripts、public/locales、public/css、public/lib、src、default、tests。
// 二进制文件与超过 MAX_FILE_BYTES 的超大文件安全跳过并在结果中计数；只读，不写任何文件。
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, extname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const stArg = process.argv[2];
if (!stArg) { console.error("用法：node scripts/audit-source.mts <SillyTavern 路径>"); process.exit(2); }
const st = resolve(stArg);
if (!existsSync(st)) { console.error("找不到路径：" + st); process.exit(2); }

const skip = new Set([".git", "node_modules", "data", "backups", ".package-cache", "dist", ".compat-tmp"]);
const exts = new Set([".ts", ".mts", ".js", ".mjs", ".json", ".md", ".yml", ".yaml", ".css", ".html"]);
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const stats = { skippedLarge: 0, skippedBinary: 0 };

function walk(dir: string, out: string[]): void {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    let s; try { s = statSync(p); } catch { continue; }
    if (s.isDirectory()) { if (!skip.has(name)) walk(p, out); }
    else if (exts.has(extname(name)) && s.size <= MAX_FILE_BYTES) out.push(p);
    else if (exts.has(extname(name)) && s.size > MAX_FILE_BYTES) stats.skippedLarge++;
  }
}

function readSafe(f: string): string {
  try {
    const buf = readFileSync(f);
    if (buf.includes(0)) { stats.skippedBinary++; return ""; }
    return buf.toString("utf8");
  } catch { return ""; }
}

// 本仓库候选文件（仅 Git 跟踪文件，天然排除本地私有 / 构建 / 依赖目录）
const ourRel = (f: string): string => relative(root, f).replace(/\\/g, "/");
const ourFiles: string[] = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean).map(f => join(root, f)).filter(f => { try { return statSync(f).isFile(); } catch { return false; } });
const ours = ourFiles.filter(f => ourRel(f) !== "package-lock.json");

// ST 候选文件：覆盖源码、界面文案、样式、示例内容/预设与测试
const ST_DIRS = ["public/scripts", "public/locales", "public/css", "public/lib", "src", "default", "tests"];
const stFiles: string[] = [];
const stDirsScanned: string[] = [];
for (const sub of ST_DIRS) { const d = join(st, sub); if (existsSync(d)) { stDirsScanned.push(sub); walk(d, stFiles); } }

// 1) 逐行长片段（归一化去空白，长度 >= 25 且非纯符号行）
const norm = (t: string): string[] => t.replace(/\r/g, "").split("\n").map(l => l.replace(/\s+/g, " ").trim()).filter(l => l.length >= 25 && !/^[\s{}()[\];,]+$/.test(l));
const stLines = new Map<string, string>();
for (const f of stFiles) for (const l of norm(readSafe(f))) if (!stLines.has(l)) stLines.set(l, relative(st, f));
const lineHits: { file: string; text: string; stFile: string }[] = [];
let ourLineCount = 0;
for (const f of ours) for (const l of norm(readSafe(f))) { ourLineCount++; const hit = stLines.get(l); if (hit !== undefined) lineHits.push({ file: ourRel(f), text: l.slice(0, 140), stFile: hit }); }

// 2) token 12-gram（按非标识符切词）
const N = 12;
const tokens = (t: string): string[] => t.replace(/\r/g, "").split(/[^A-Za-z0-9_\u4e00-\u9fff]+/).filter(x => x.length > 1);
const stGrams = new Map<string, string>();
for (const f of stFiles) { const tk = tokens(readSafe(f)); for (let i = 0; i + N <= tk.length; i++) { const g = tk.slice(i, i + N).join(" "); if (!stGrams.has(g)) stGrams.set(g, relative(st, f)); } }
const gramHits: { file: string; gram: string; stFile: string }[] = [];
let ourGramCount = 0;
for (const f of ours) { const tk = tokens(readSafe(f)); for (let i = 0; i + N <= tk.length; i++) { ourGramCount++; const g = tk.slice(i, i + N).join(" "); const hit = stGrams.get(g); if (hit !== undefined) gramHits.push({ file: ourRel(f), gram: g.slice(0, 140), stFile: hit }); } }

// 3) 素材文件（图片/字体/zip）——本仓库若出现需人工确认来源
const media = ourFiles.filter(f => /\.(png|jpe?g|webp|gif|svg|ico|ttf|woff2?|zip)$/i.test(f)).map(ourRel);

const result = {
  scanned: { ourFiles: ours.length, stFiles: stFiles.length, stDirs: stDirsScanned, maxFileBytes: MAX_FILE_BYTES, skippedLarge: stats.skippedLarge, skippedBinary: stats.skippedBinary },
  ourLongLines: ourLineCount,
  stLongLines: stLines.size,
  exactLineHits: lineHits.length,
  lineHits: lineHits.slice(0, 20),
  tokenNgram: N,
  ourNgrams: ourGramCount,
  stNgrams: stGrams.size,
  ngramHits: gramHits.length,
  ngramSample: gramHits.slice(0, 20),
  mediaFilesInOurRepo: media,
};
console.log(JSON.stringify(result, null, 2));
process.exit(lineHits.length || gramHits.length ? 1 : 0);
