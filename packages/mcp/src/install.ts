// 一键安装 Authoring Skill 并把 living-stage MCP 配置写入本机客户端（opencode / claude / cursor）。
// 纯函数 + node:fs；scripts/author-install.mts 是薄 CLI，测试可直接用临时目录调用。
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

export type InstallClient = "opencode" | "claude" | "cursor";
export const ALL_CLIENTS: InstallClient[] = ["opencode", "claude", "cursor"];
export const MCP_SERVER_NAME = "living-stage";
export const SKILL_NAME = "living-stage-author";
export const DEFAULT_BASE_URL = "http://127.0.0.1:4173";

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

function skillDest(client: InstallClient, scope: "user" | "project", home: string, projectRoot: string): string | null {
  if (client === "opencode") return scope === "project" ? join(projectRoot, ".opencode", "skills", SKILL_NAME) : join(home, ".config", "opencode", "skills", SKILL_NAME);
  if (client === "claude") return scope === "project" ? join(projectRoot, ".claude", "skills", SKILL_NAME) : join(home, ".claude", "skills", SKILL_NAME);
  return null;
}
function mcpConfigPath(client: InstallClient, scope: "user" | "project", home: string, projectRoot: string): string {
  if (client === "opencode") return scope === "project" ? join(projectRoot, "opencode.json") : join(home, ".config", "opencode", "opencode.json");
  if (client === "claude") return scope === "project" ? join(projectRoot, ".mcp.json") : join(home, ".claude.json");
  return scope === "project" ? join(projectRoot, ".cursor", "mcp.json") : join(home, ".cursor", "mcp.json");
}

/** 按客户端格式构造 MCP 条目：http = 内嵌 Streamable HTTP 端点（<baseUrl>/mcp）；stdio = 本地 node packages/mcp/src/server.ts。 */
export function buildMcpEntry(client: InstallClient, opts: { transport: "http" | "stdio"; baseUrl: string; repoRoot: string }): Record<string, unknown> {
  const base = opts.baseUrl.replace(/\/+$/, "") || DEFAULT_BASE_URL;
  const serverPath = resolve(opts.repoRoot, "packages", "mcp", "src", "server.ts");
  if (opts.transport === "stdio") {
    if (client === "opencode") return { type: "local", command: ["node", serverPath], environment: { LIVING_STAGE_URL: base } };
    return { command: "node", args: [serverPath], env: { LIVING_STAGE_URL: base } };
  }
  const url = base + "/mcp";
  if (client === "opencode") return { type: "remote", url };
  return { type: "http", url };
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
  // 去掉对象 / 数组末尾括号前的尾随逗号（字符串外）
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

export function installAuthoring(opts: InstallOptions): InstallReport {
  const clients = Array.from(new Set(opts.clients && opts.clients.length ? opts.clients : ALL_CLIENTS));
  for (const c of clients) if (!ALL_CLIENTS.includes(c)) throw new Error("不支持的客户端：" + String(c) + "（可选：" + ALL_CLIENTS.join(" / ") + "）");
  const scope = opts.scope || "user"; const transport = opts.transport || "http";
  const baseUrl = (opts.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, "") || DEFAULT_BASE_URL;
  const dryRun = opts.dryRun === true;
  const skillSrc = resolve(opts.repoRoot, "skills", SKILL_NAME);
  if (!opts.mcpOnly && !existsSync(skillSrc)) throw new Error("缺少 Skill 源目录：" + skillSrc);
  const actions: InstallAction[] = [];
  for (const client of clients) {
    if (!opts.mcpOnly) {
      const dest = skillDest(client, scope, opts.home, opts.projectRoot);
      if (!dest) {
        actions.push({ client, kind: "skill", path: "", action: "skipped", note: client + " 不使用 SKILL.md 目录；可把 " + skillSrc + " 的内容作为项目规则引用" });
      } else if (dirsEqual(skillSrc, dest)) {
        actions.push({ client, kind: "skill", path: dest, action: "unchanged" });
      } else {
        const existed = existsSync(dest);
        if (!dryRun) {
          rmSync(dest, { recursive: true, force: true });
          mkdirSync(dirname(dest), { recursive: true });
          cpSync(skillSrc, dest, { recursive: true });
        }
        actions.push({ client, kind: "skill", path: dest, action: existed ? "updated" : "created" });
      }
    }
    if (!opts.skillOnly) {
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
  return { actions, baseUrl, mcpUrl: transport === "http" ? baseUrl + "/mcp" : "stdio (" + resolve(opts.repoRoot, "packages", "mcp", "src", "server.ts") + ")", transport, scope, dryRun };
}

export interface ClientInstallStatus {
  skill: { path: string | null; status: "installed" | "outdated" | "missing" | "not-supported" };
  mcp: { path: string; status: "configured" | "outdated" | "missing" | "error"; error?: string };
}
export interface InspectReport {
  clients: Record<InstallClient, ClientInstallStatus>;
  baseUrl: string; mcpUrl: string; transport: "http" | "stdio"; scope: "user" | "project";
  serverPath: string; skillSource: string;
}

/** 只读检查各客户端 Skill / MCP 配置状态（不写文件）；供设置界面展示安装情况。 */
export function inspectAuthoringInstall(opts: Pick<InstallOptions, "home" | "projectRoot" | "repoRoot" | "scope" | "transport" | "baseUrl">): InspectReport {
  const scope = opts.scope || "user"; const transport = opts.transport || "http";
  const baseUrl = (opts.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, "") || DEFAULT_BASE_URL;
  const skillSrc = resolve(opts.repoRoot, "skills", SKILL_NAME);
  const serverPath = resolve(opts.repoRoot, "packages", "mcp", "src", "server.ts");
  const clients = {} as Record<InstallClient, ClientInstallStatus>;
  for (const client of ALL_CLIENTS) {
    const dest = skillDest(client, scope, opts.home, opts.projectRoot);
    let skill: ClientInstallStatus["skill"];
    if (!dest) skill = { path: null, status: "not-supported" };
    else if (!existsSync(dest)) skill = { path: dest, status: "missing" };
    else skill = { path: dest, status: dirsEqual(skillSrc, dest) ? "installed" : "outdated" };
    const file = mcpConfigPath(client, scope, opts.home, opts.projectRoot);
    const entry = buildMcpEntry(client, { transport, baseUrl, repoRoot: opts.repoRoot });
    let mcp: ClientInstallStatus["mcp"];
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
    clients[client] = { skill, mcp };
  }
  return { clients, baseUrl, mcpUrl: transport === "http" ? baseUrl + "/mcp" : "stdio (" + serverPath + ")", transport, scope, serverPath, skillSource: skillSrc };
}
