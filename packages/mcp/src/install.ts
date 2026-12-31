// 一键安装 Authoring Skill 并把 living-stage MCP 配置写入本机客户端（opencode / claude / cursor / dsh / magpie）。
// 纯函数 + node:fs；scripts/author-install.mts 是薄 CLI，测试可直接用临时目录与注入的 magpie runner 调用。
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

export type InstallClient = "opencode" | "claude" | "cursor" | "dsh" | "magpie";
export const ALL_CLIENTS: InstallClient[] = ["opencode", "claude", "cursor", "dsh", "magpie"];
export const MCP_SERVER_NAME = "living-stage";
export const SKILL_NAME = "living-stage-author";
export const DEFAULT_BASE_URL = "http://127.0.0.1:4173";
/** magpie Library 的 MCP 服务器要写入的 agent 列表（magpie 负责同步到 dsh / opencode）。 */
export const MAGPIE_AGENTS = ["dsh", "opencode"] as const;
const DSH_MARKER = "# living-stage-mcp (managed by Living Stage)";

export interface MagpieRunResult { ok: boolean; stdout: string; stderr: string }
export type MagpieRunner = (args: string[]) => MagpieRunResult;
/** 生产默认：调用本机 magpie 命令（测试注入自己的 runner，不 spawn 子进程）。 */
export function defaultMagpieRunner(args: string[]): MagpieRunResult {
  try {
    const r = spawnSync("magpie", args, { encoding: "utf8", timeout: 60000, windowsHide: true });
    return { ok: r.status === 0, stdout: r.stdout || "", stderr: r.stderr || (r.error ? r.error.message : "") };
  } catch (e) { return { ok: false, stdout: "", stderr: e instanceof Error ? e.message : String(e) }; }
}

export interface InstallOptions {
  /** 用户主目录（默认 os.homedir()；测试用临时目录） */
  home: string;
  /** 项目根目录（--scope project 时写入项目内配置与 skills） */
  projectRoot: string;
  /** 幕间仓库根目录（含 skills/living-stage-author） */
  repoRoot: string;
  clients?: InstallClient[];
  scope?: "user" | "project";
  transport?: "http" | "stdio";
  baseUrl?: string;
  dryRun?: boolean;
  skillOnly?: boolean;
  mcpOnly?: boolean;
  /** 仅测试 / 自定义环境使用：替代默认 spawn 的 magpie 命令执行器 */
  magpieRunner?: MagpieRunner;
}
export interface InstallAction {
  client: InstallClient;
  kind: "skill" | "mcp";
  path: string;
  action: "created" | "updated" | "unchanged" | "skipped";
  note?: string;
}
export interface InstallReport {
  actions: InstallAction[];
  skillVersion: string;
  baseUrl: string;
  mcpUrl: string;
  transport: "http" | "stdio";
  scope: "user" | "project";
  dryRun: boolean;
}

function isObj(v: unknown): v is Record<string, unknown> { return !!v && typeof v === "object" && !Array.isArray(v); }
function canonical(v: unknown): string {
  if (Array.isArray(v)) return "[" + v.map(canonical).join(",") + "]";
  if (isObj(v)) return "{" + Object.keys(v).sort().map(k => JSON.stringify(k) + ":" + canonical(v[k])).join(",") + "}";
  return JSON.stringify(v);
}
function listFiles(dir: string, base = dir): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...listFiles(full, base));
    else out.push(relative(base, full).split(sep).join("/"));
  }
  return out.sort();
}
function dirsEqual(src: string, dest: string): boolean {
  if (!existsSync(dest)) return false;
  try {
    if (!statSync(dest).isDirectory()) return false;
    const a = listFiles(src); const b = listFiles(dest);
    if (a.length !== b.length || a.some((f, i) => f !== b[i])) return false;
    return a.every(f => readFileSync(join(src, f)).equals(readFileSync(join(dest, f))));
  } catch { return false; }
}
function normalizeBaseUrl(raw?: string): string { return (raw || DEFAULT_BASE_URL).replace(/\/+$/, "") || DEFAULT_BASE_URL; }
function serverFilePath(repoRoot: string): string { return resolve(repoRoot, "packages", "mcp", "src", "server.ts"); }
function skillSourceDir(repoRoot: string): string { return resolve(repoRoot, "skills", SKILL_NAME); }

/** 从 SKILL.md 的 YAML frontmatter 读取 version 字段（缺失 / 非法返回 null）。 */
export function parseSkillVersion(text: string): string | null {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(String(text || ""));
  if (!m) return null;
  const vm = /^version:\s*(.+?)\s*$/m.exec(m[1]!);
  return vm ? vm[1]!.trim().replace(/^["']|["']$/g, "") || null : null;
}
function readSkillVersion(dir: string): string | null {
  try { return parseSkillVersion(readFileSync(join(dir, "SKILL.md"), "utf8")); } catch { return null; }
}

function skillDest(client: InstallClient, scope: "user" | "project", home: string, projectRoot: string): string | null {
  if (client === "opencode") return scope === "project" ? join(projectRoot, ".opencode", "skills", SKILL_NAME) : join(home, ".config", "opencode", "skills", SKILL_NAME);
  if (client === "claude") return scope === "project" ? join(projectRoot, ".claude", "skills", SKILL_NAME) : join(home, ".claude", "skills", SKILL_NAME);
  if (client === "dsh") return join(home, ".dsh", "skills", SKILL_NAME);
  return null;
}
function mcpConfigPath(client: InstallClient, scope: "user" | "project", home: string, projectRoot: string): string {
  if (client === "opencode") return scope === "project" ? join(projectRoot, "opencode.json") : join(home, ".config", "opencode", "opencode.json");
  if (client === "claude") return scope === "project" ? join(projectRoot, ".mcp.json") : join(home, ".claude.json");
  return scope === "project" ? join(projectRoot, ".cursor", "mcp.json") : join(home, ".cursor", "mcp.json");
}

/** 按客户端格式构造 MCP 条目：http = 内嵌 Streamable HTTP 端点（<baseUrl>/mcp）；stdio = 本地 node packages/mcp/src/server.ts。 */
export function buildMcpEntry(client: InstallClient, opts: { transport: "http" | "stdio"; baseUrl: string; repoRoot: string }): Record<string, unknown> {
  const base = normalizeBaseUrl(opts.baseUrl);
  const serverPath = serverFilePath(opts.repoRoot);
  if (opts.transport === "stdio") {
    if (client === "opencode") return { type: "local", command: ["node", serverPath], environment: { LIVING_STAGE_URL: base } };
    return { command: "node", args: [serverPath], env: { LIVING_STAGE_URL: base } };
  }
  const url = base + "/mcp";
  if (client === "opencode") return { type: "remote", url };
  return { type: "http", url };
}

/** magpie Library 的 MCP 服务器条目（`~/.config/magpie/library.json` 的 `mcp[]` 形态）。 */
export function buildMagpieMcpEntry(opts: { transport: "http" | "stdio"; baseUrl: string; repoRoot: string }): Record<string, unknown> {
  const base = normalizeBaseUrl(opts.baseUrl);
  const serverPath = serverFilePath(opts.repoRoot);
  const baseEntry: Record<string, unknown> = { name: MCP_SERVER_NAME, transport: opts.transport === "http" ? "http" : "stdio" };
  if (opts.transport === "http") baseEntry.url = base + "/mcp";
  else { baseEntry.command = "node"; baseEntry.args = [serverPath]; baseEntry.env = { LIVING_STAGE_URL: base }; }
  baseEntry.agents = [...MAGPIE_AGENTS];
  baseEntry.local = true;
  return baseEntry;
}

/** DeepSeek Harness（dsh）cordis.patch.yml 中由幕间管理的 MCP 客户端插入块。 */
export function buildDshManagedBlock(opts: { transport: "http" | "stdio"; baseUrl: string; repoRoot: string }): string {
  const base = normalizeBaseUrl(opts.baseUrl);
  const serverPath = serverFilePath(opts.repoRoot);
  const lines = [
    DSH_MARKER,
    "- insert:",
    "    - id: living-stage-mcp",
    "      name: \"@deepseek-ai/dsh-mcp-client\"",
    "      config:",
    "        serverName: \"living-stage\"",
  ];
  if (opts.transport === "http") {
    lines.push("        transport: \"streamable-http\"", "        url: " + JSON.stringify(base + "/mcp"));
  } else {
    lines.push(
      "        transport: \"stdio\"", "        command: \"node\"", "        args:",
      "          - " + JSON.stringify(serverPath), "        env:",
      "          LIVING_STAGE_URL: " + JSON.stringify(base),
    );
  }
  return lines.join("\n") + "\n";
}

function mergeEntry(doc: Record<string, unknown>, client: InstallClient, name: string, entry: Record<string, unknown>): Record<string, unknown> {
  if (client === "opencode") {
    const mcp = isObj(doc.mcp) ? { ...doc.mcp } : {};
    const servers = isObj(mcp.servers) ? { ...mcp.servers } : {};
    servers[name] = entry;
    mcp.servers = servers;
    return { ...doc, mcp };
  }
  const servers = isObj(doc.mcpServers) ? { ...doc.mcpServers } : {};
  servers[name] = entry;
  return { ...doc, mcpServers: servers };
}

function currentEntry(doc: Record<string, unknown>, client: InstallClient, name: string): unknown {
  if (client === "opencode") {
    const mcp = isObj(doc.mcp) ? doc.mcp : null;
    const servers = mcp && isObj(mcp.servers) ? mcp.servers : null;
    return servers ? servers[name] : undefined;
  }
  const servers = isObj(doc.mcpServers) ? doc.mcpServers : null;
  return servers ? servers[name] : undefined;
}

/** 容错读取 JSONC（行 / 块注释、尾随逗号），用于读取 OpenCode 等可能带注释的配置；写回时规范化为标准 JSON。 */
function parseJsonc(text: string): unknown {
  let out = ""; let i = 0; let inStr = false;
  while (i < text.length) {
    const ch = text[i]!; const next = text[i + 1];
    if (inStr) {
      out += ch;
      if (ch === "\\" && i + 1 < text.length) { out += next; i += 2; continue; }
      if (ch === "\"") inStr = false;
      i++; continue;
    }
    if (ch === "\"") { inStr = true; out += ch; i++; continue; }
    if (ch === "/" && next === "/") { while (i < text.length && text[i] !== "\n") i++; continue; }
    if (ch === "/" && next === "*") { i += 2; while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i++; i += 2; continue; }
    out += ch; i++;
  }
  let cleaned = ""; let inStr2 = false;
  for (let j = 0; j < out.length; j++) {
    const ch = out[j]!;
    if (inStr2) {
      cleaned += ch;
      if (ch === "\\" && j + 1 < out.length) { cleaned += out[++j]; continue; }
      if (ch === "\"") inStr2 = false;
      continue;
    }
    if (ch === "\"") { inStr2 = true; cleaned += ch; continue; }
    if (ch === ",") {
      let k = j + 1; while (k < out.length && /\s/.test(out[k]!)) k++;
      if (out[k] === "}" || out[k] === "]") continue;
    }
    cleaned += ch;
  }
  return JSON.parse(cleaned);
}

function readConfig(file: string): { existed: boolean; doc: Record<string, unknown> } {
  if (!existsSync(file)) return { existed: false, doc: {} };
  let text: string;
  try { text = readFileSync(file, "utf8"); } catch (e) { throw new Error("无法读取配置文件 " + file + "：" + (e instanceof Error ? e.message : String(e))); }
  if (!text.trim()) return { existed: true, doc: {} };
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch {
    try { parsed = parseJsonc(text); } catch (e) { throw new Error("配置文件不是合法 JSON：" + file + "（" + (e instanceof Error ? e.message : String(e)) + "）；未修改该文件"); }
  }
  if (!isObj(parsed)) throw new Error("配置文件顶层必须是 JSON 对象：" + file + "；未修改该文件");
  return { existed: true, doc: parsed };
}

// ---- DeepSeek Harness（dsh）：各 profile 的 cordis.patch.yml 中插入 living-stage-mcp 块 ----
function dshPatchFiles(home: string): string[] {
  const dir = join(home, ".dsh", "profiles");
  const out: string[] = [];
  try {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory() || e.name === "node_modules" || e.name.startsWith(".")) continue;
      const file = join(dir, e.name, "cordis.patch.yml");
      if (existsSync(file)) out.push(file);
    }
  } catch { /* 没有 profiles 目录 */ }
  if (out.length) return out.sort();
  return [join(dir, "desktop", "cordis.patch.yml")];
}
interface DshBlock { start: number; end: number; block: string }
function extractDshBlock(text: string): DshBlock | null {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex(l => l.trim() === DSH_MARKER);
  if (start < 0) return null;
  let end = start + 1;
  if (end < lines.length && lines[end]!.startsWith("- ")) end++;
  while (end < lines.length && (lines[end] === "" || /^\s/.test(lines[end]!))) end++;
  return { start, end, block: lines.slice(start, end).join("\n") };
}
function applyDshBlock(text: string, block: string): { text: string; changed: boolean; hadMarker: boolean } {
  const existing = extractDshBlock(text);
  const target = block.trimEnd();
  if (existing && existing.block.trim() === target) return { text, changed: false, hadMarker: true };
  const targetLines = target.split(/\r?\n/);
  if (existing) {
    const lines = text.split(/\r?\n/);
    const before = lines.slice(0, existing.start); const after = lines.slice(existing.end);
    while (before.length && before[before.length - 1]!.trim() === "") before.pop();
    while (after.length && after[0]!.trim() === "") after.shift();
    const next = [...before, ...targetLines, ...(after.length ? [""] : []), ...after].join("\n");
    return { text: next.replace(/\s*$/, "\n"), changed: true, hadMarker: true };
  }
  const base = text.replace(/\s+$/, "");
  const next = (base ? base + "\n\n" : "") + target + "\n";
  return { text: next, changed: true, hadMarker: false };
}
function inspectDshMcp(home: string, opts: { transport: "http" | "stdio"; baseUrl: string; repoRoot: string }): ClientInstallStatus["mcp"] {
  const files = dshPatchFiles(home);
  const expected = buildDshManagedBlock(opts).trim();
  let allConfigured = true; let anyMarker = false;
  for (const file of files) {
    let text = "";
    try { text = existsSync(file) ? readFileSync(file, "utf8") : ""; } catch (e) { return { path: files.join(", "), status: "error", error: e instanceof Error ? e.message : String(e) }; }
    const ex = extractDshBlock(text);
    if (ex) { anyMarker = true; if (ex.block.trim() !== expected) allConfigured = false; }
    else allConfigured = false;
  }
  return { path: files.join(", "), status: allConfigured ? "configured" : anyMarker ? "outdated" : "missing" };
}

// ---- magpie：读取 Library 状态；写入通过 magpie CLI（library mcp / skill / sync） ----
function magpieConfigDir(home: string): string { return join(home, ".config", "magpie"); }
function magpieLibraryJsonPath(home: string): string { return join(magpieConfigDir(home), "library.json"); }
function magpieLibrarySkillDir(home: string): string { return join(magpieConfigDir(home), "library", "skills", SKILL_NAME); }
function readMagpieLibrary(home: string): Record<string, unknown> | null {
  const file = magpieLibraryJsonPath(home);
  if (!existsSync(file)) return null;
  const text = readFileSync(file, "utf8");
  const parsed = text.trim() ? JSON.parse(text) : {};
  if (!isObj(parsed)) throw new Error("magpie library.json 顶层不是对象：" + file);
  return parsed;
}
function inspectMagpieSkill(home: string, skillSrc: string, latestVersion: string): ClientInstallStatus["skill"] {
  const dest = magpieLibrarySkillDir(home);
  try {
    const lib = readMagpieLibrary(home);
    const skills = lib && Array.isArray(lib.skills) ? lib.skills : [];
    const has = skills.some(x => isObj(x) && x.name === SKILL_NAME);
    if (!has || !existsSync(dest)) return { path: dest, status: "missing", version: null, latestVersion };
    return { path: dest, status: dirsEqual(skillSrc, dest) ? "installed" : "outdated", version: readSkillVersion(dest), latestVersion };
  } catch { return { path: dest, status: "missing", version: null, latestVersion }; }
}
function inspectMagpieMcp(home: string, opts: { transport: "http" | "stdio"; baseUrl: string; repoRoot: string }): ClientInstallStatus["mcp"] {
  const path = magpieLibraryJsonPath(home);
  let lib: Record<string, unknown> | null;
  try { lib = readMagpieLibrary(home); } catch (e) { return { path, status: "error", error: e instanceof Error ? e.message : String(e) }; }
  if (!lib) return { path, status: "missing" };
  const list = Array.isArray(lib.mcp) ? lib.mcp : [];
  const cur = list.find(x => isObj(x) && x.name === MCP_SERVER_NAME);
  if (!cur) return { path, status: "missing" };
  const expected = buildMagpieMcpEntry(opts);
  return { path, status: canonical(cur) === canonical(expected) ? "configured" : "outdated" };
}
function runMagpie(runner: MagpieRunner, args: string[]): MagpieRunResult {
  const r = runner(args);
  if (!r.ok) throw new Error("magpie 命令失败（magpie " + args.slice(0, 2).join(" ") + "）：" + (r.stderr || r.stdout || "未知错误").trim());
  return r;
}
function installMagpie(client: InstallClient, opts: InstallOptions, skillSrc: string, transport: "http" | "stdio", baseUrl: string, dryRun: boolean, runner: MagpieRunner, actions: InstallAction[]): void {
  if (!opts.mcpOnly) {
    const dest = magpieLibrarySkillDir(opts.home);
    const latestVersion = readSkillVersion(skillSrc) || "";
    const st = inspectMagpieSkill(opts.home, skillSrc, latestVersion);
    if (st.status === "installed") actions.push({ client, kind: "skill", path: dest, action: "unchanged" });
    else {
      if (!dryRun) {
        let lib: Record<string, unknown> | null = null;
        try { lib = readMagpieLibrary(opts.home); } catch { lib = null; }
        const has = !!(lib && Array.isArray(lib.skills) && (lib.skills as unknown[]).some(x => isObj(x) && x.name === SKILL_NAME));
        if (!has) {
          const staging = join(opts.home, ".agents", "skills", SKILL_NAME);
          rmSync(staging, { recursive: true, force: true });
          mkdirSync(dirname(staging), { recursive: true });
          cpSync(skillSrc, staging, { recursive: true });
          runMagpie(runner, ["library", "skill", "take-over", SKILL_NAME]);
        } else {
          rmSync(dest, { recursive: true, force: true });
          mkdirSync(dirname(dest), { recursive: true });
          cpSync(skillSrc, dest, { recursive: true });
          runMagpie(runner, ["library", "sync"]);
        }
      }
      const oldVersion = st.version ?? null;
      const note = st.status === "outdated" && oldVersion && oldVersion !== latestVersion ? "v" + oldVersion + " → v" + latestVersion : undefined;
      actions.push({ client, kind: "skill", path: dest, action: st.status === "outdated" ? "updated" : "created", ...(note ? { note } : {}) });
    }
  }
  if (!opts.skillOnly) {
    const file = magpieLibraryJsonPath(opts.home);
    const st = inspectMagpieMcp(opts.home, { transport, baseUrl, repoRoot: opts.repoRoot });
    if (st.status === "configured" && !dryRun) actions.push({ client, kind: "mcp", path: file, action: "unchanged" });
    else if (st.status === "configured" && dryRun) actions.push({ client, kind: "mcp", path: file, action: "unchanged" });
    else {
      if (!dryRun) {
        // 已存在（含 outdated）先移除再添加，保持 agents 列表与 local 标记
        const show = runner(["library", "mcp", "show", MCP_SERVER_NAME]);
        if (show.ok) runMagpie(runner, ["library", "mcp", "rm", MCP_SERVER_NAME]);
        const base = normalizeBaseUrl(baseUrl); const serverPath = serverFilePath(opts.repoRoot);
        if (transport === "http") runMagpie(runner, ["library", "mcp", "add", MCP_SERVER_NAME, base + "/mcp", "agents=" + MAGPIE_AGENTS.join(","), "--local"]);
        else runMagpie(runner, ["library", "mcp", "add", MCP_SERVER_NAME, "node", serverPath, "agents=" + MAGPIE_AGENTS.join(","), "env=LIVING_STAGE_URL=" + base, "--local"]);
        runMagpie(runner, ["library", "sync"]);
      }
      actions.push({ client, kind: "mcp", path: file, action: st.status === "outdated" ? "updated" : "created" });
    }
  }
}

export function installAuthoring(opts: InstallOptions): InstallReport {
  const clients = Array.from(new Set(opts.clients && opts.clients.length ? opts.clients : ALL_CLIENTS));
  for (const c of clients) if (!ALL_CLIENTS.includes(c)) throw new Error("不支持的客户端：" + String(c) + "（可选：" + ALL_CLIENTS.join(" / ") + "）");
  const scope = opts.scope || "user"; const transport = opts.transport || "http";
  const baseUrl = normalizeBaseUrl(opts.baseUrl);
  const dryRun = opts.dryRun === true;
  const skillSrc = skillSourceDir(opts.repoRoot);
  if (!opts.mcpOnly && !existsSync(skillSrc)) throw new Error("缺少 Skill 源目录：" + skillSrc);
  const skillVersion = readSkillVersion(skillSrc) || "";
  const runner = opts.magpieRunner || defaultMagpieRunner;
  const actions: InstallAction[] = [];
  for (const client of clients) {
    if ((client === "dsh" || client === "magpie") && scope === "project") {
      if (!opts.mcpOnly) actions.push({ client, kind: "skill", path: "", action: "skipped", note: client + " 仅支持用户级安装（--scope project 时跳过）" });
      if (!opts.skillOnly) actions.push({ client, kind: "mcp", path: "", action: "skipped", note: client + " 仅支持用户级安装（--scope project 时跳过）" });
      continue;
    }
    if (client === "magpie") { installMagpie(client, opts, skillSrc, transport, baseUrl, dryRun, runner, actions); continue; }
    if (!opts.mcpOnly) {
      const dest = skillDest(client, scope, opts.home, opts.projectRoot);
      if (!dest) {
        actions.push({ client, kind: "skill", path: "", action: "skipped", note: client + " 不使用 SKILL.md 目录；可把 " + skillSrc + " 的内容作为项目规则引用" });
      } else if (dirsEqual(skillSrc, dest)) {
        actions.push({ client, kind: "skill", path: dest, action: "unchanged" });
      } else {
        const existed = existsSync(dest);
        const oldVersion = existed ? readSkillVersion(dest) : null;
        if (!dryRun) {
          rmSync(dest, { recursive: true, force: true });
          mkdirSync(dirname(dest), { recursive: true });
          cpSync(skillSrc, dest, { recursive: true });
        }
        const note = existed && oldVersion && skillVersion && oldVersion !== skillVersion ? "v" + oldVersion + " → v" + skillVersion : undefined;
        actions.push({ client, kind: "skill", path: dest, action: existed ? "updated" : "created", ...(note ? { note } : {}) });
      }
    }
    if (!opts.skillOnly) {
      if (client === "dsh") {
        const files = dshPatchFiles(opts.home);
        const block = buildDshManagedBlock({ transport, baseUrl, repoRoot: opts.repoRoot });
        let created = false; let updated = false;
        for (const file of files) {
          const existed = existsSync(file);
          const prev = existed ? readFileSync(file, "utf8") : "";
          const res = applyDshBlock(prev, block);
          if (!res.changed) continue;
          if (!dryRun) { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, res.text, "utf8"); }
          if (existed && res.hadMarker) updated = true; else if (existed) updated = true; else created = true;
        }
        const action = updated ? "updated" : created ? "created" : "unchanged";
        actions.push({ client, kind: "mcp", path: files.join(", "), action });
      } else {
        const file = mcpConfigPath(client, scope, opts.home, opts.projectRoot);
        const entry = buildMcpEntry(client, { transport, baseUrl, repoRoot: opts.repoRoot });
        const { existed, doc } = readConfig(file);
        const prev = currentEntry(doc, client, MCP_SERVER_NAME);
        if (canonical(prev) === canonical(entry)) {
          actions.push({ client, kind: "mcp", path: file, action: "unchanged" });
        } else {
          const next = mergeEntry(doc, client, MCP_SERVER_NAME, entry);
          if (!dryRun) {
            mkdirSync(dirname(file), { recursive: true });
            writeFileSync(file, JSON.stringify(next, null, 2) + "\n", "utf8");
          }
          actions.push({ client, kind: "mcp", path: file, action: existed ? "updated" : "created" });
        }
      }
    }
  }
  return { actions, skillVersion, baseUrl, mcpUrl: transport === "http" ? baseUrl + "/mcp" : "stdio (" + serverFilePath(opts.repoRoot) + ")", transport, scope, dryRun };
}

export interface ClientInstallStatus {
  /** version = 已安装版本（缺失时为 null）；latestVersion = 仓库源版本 */
  skill: { path: string | null; status: "installed" | "outdated" | "missing" | "not-supported"; version?: string | null; latestVersion?: string };
  mcp: { path: string; status: "configured" | "outdated" | "missing" | "error"; error?: string };
}
export interface InspectReport {
  clients: Record<InstallClient, ClientInstallStatus>;
  skillVersion: string;
  baseUrl: string; mcpUrl: string; transport: "http" | "stdio"; scope: "user" | "project";
  serverPath: string; skillSource: string;
}

/** 只读检查各客户端 Skill / MCP 配置状态（不写文件）；供设置界面展示安装情况。 */
export function inspectAuthoringInstall(opts: Pick<InstallOptions, "home" | "projectRoot" | "repoRoot" | "scope" | "transport" | "baseUrl">): InspectReport {
  const scope = opts.scope || "user"; const transport = opts.transport || "http";
  const baseUrl = normalizeBaseUrl(opts.baseUrl);
  const skillSrc = skillSourceDir(opts.repoRoot);
  const serverPath = serverFilePath(opts.repoRoot);
  const skillVersion = readSkillVersion(skillSrc) || "";
  const clients = {} as Record<InstallClient, ClientInstallStatus>;
  for (const client of ALL_CLIENTS) {
    if (client === "magpie") {
      clients[client] = { skill: inspectMagpieSkill(opts.home, skillSrc, skillVersion), mcp: inspectMagpieMcp(opts.home, { transport, baseUrl, repoRoot: opts.repoRoot }) };
      continue;
    }
    const dest = skillDest(client, scope, opts.home, opts.projectRoot);
    let skill: ClientInstallStatus["skill"];
    if (!dest) skill = { path: null, status: "not-supported" };
    else if (!existsSync(dest)) skill = { path: dest, status: "missing", version: null, latestVersion: skillVersion };
    else skill = { path: dest, status: dirsEqual(skillSrc, dest) ? "installed" : "outdated", version: readSkillVersion(dest), latestVersion: skillVersion };
    let mcp: ClientInstallStatus["mcp"];
    if (client === "dsh") {
      mcp = inspectDshMcp(opts.home, { transport, baseUrl, repoRoot: opts.repoRoot });
    } else {
      const file = mcpConfigPath(client, scope, opts.home, opts.projectRoot);
      const entry = buildMcpEntry(client, { transport, baseUrl, repoRoot: opts.repoRoot });
      try {
        const { existed, doc } = readConfig(file);
        if (!existed) mcp = { path: file, status: "missing" };
        else {
          const prev = currentEntry(doc, client, MCP_SERVER_NAME);
          if (prev === undefined) mcp = { path: file, status: "missing" };
          else mcp = { path: file, status: canonical(prev) === canonical(entry) ? "configured" : "outdated" };
        }
      } catch (e) {
        mcp = { path: file, status: "error", error: e instanceof Error ? e.message : String(e) };
      }
    }
    clients[client] = { skill, mcp };
  }
  return { clients, skillVersion, baseUrl, mcpUrl: transport === "http" ? baseUrl + "/mcp" : "stdio (" + serverPath + ")", transport, scope, serverPath, skillSource: skillSrc };
}
