// 一键安装 Authoring Skill 并写入各客户端 MCP 配置（opencode / claude / cursor）：
//   npm run author:install
//   npm run author:install -- --clients opencode,claude --scope project --transport http --url http://127.0.0.1:4173 --dry-run
import { homedir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { installAuthoring, ALL_CLIENTS, type InstallClient } from "../packages/mcp/src/install.ts";

function usage(): string {
  return [
    "幕间 Authoring 安装器",
    "",
    "用法：node scripts/author-install.mts [选项]",
    "",
    "  --clients <列表>   opencode,claude,cursor,dsh,magpie 的子集（默认全部；dsh / magpie 仅支持用户级）",
    "  --scope <user|project>  写入用户主目录（默认）或当前项目目录",
    "  --transport <http|stdio>  MCP 连接方式：http = 幕间内嵌 /mcp 端点（默认）；stdio = node packages/mcp/src/server.ts",
    "  --url <地址>     幕间服务地址（默认 http://127.0.0.1:4173）",
    "  --skills-only     只安装 Skill（跳过 MCP 配置）",
    "  --mcp-only        只写 MCP 配置（跳过 Skill）",
    "  --dry-run         只打印将执行的操作，不写文件",
    "  --home <目录>     覆盖用户主目录（测试 / 自定义安装位置）",
    "  --project <目录>  覆盖项目根目录（--scope project 时生效，默认当前目录）",
    "  -h, --help        显示帮助",
    "",
    "客户端配置：opencode → ~/.config/opencode/opencode.json（mcp.servers.living-stage）；claude → ~/.claude.json（mcpServers）；cursor → ~/.cursor/mcp.json（mcpServers）；dsh → ~/.dsh/profiles/*/cordis.patch.yml。",
    "Skill 安装到 opencode / claude 的 skills/living-stage-author（cursor 不使用 SKILL.md，会跳过并提示）。",
  ].join("\n");
}

function parseClients(raw: string): InstallClient[] {
  const list = raw.split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
  for (const c of list) if (!(ALL_CLIENTS as string[]).includes(c)) throw new Error("未知客户端：" + c + "（可选：" + ALL_CLIENTS.join(", ") + "）");
  return list as InstallClient[];
}

function main(): number {
  const argv = process.argv.slice(2);
  const repoRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
  let clients: InstallClient[] | undefined;
  let scope: "user" | "project" = "user";
  let transport: "http" | "stdio" = "http";
  let baseUrl = "http://127.0.0.1:4173";
  let dryRun = false; let skillOnly = false; let mcpOnly = false;
  let home = homedir(); let projectRoot = process.cwd();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const next = (): string => { const v = argv[++i]; if (!v) throw new Error(a + " 需要参数"); return v; };
    if (a === "-h" || a === "--help" || a === "help") { console.log(usage()); return 0; }
    else if (a === "--clients") clients = parseClients(next());
    else if (a.startsWith("--clients=")) clients = parseClients(a.slice(10));
    else if (a === "--scope") { const v = next(); if (v !== "user" && v !== "project") throw new Error("--scope 只能是 user 或 project"); scope = v; }
    else if (a.startsWith("--scope=")) { const v = a.slice(8); if (v !== "user" && v !== "project") throw new Error("--scope 只能是 user 或 project"); scope = v; }
    else if (a === "--transport") { const v = next(); if (v !== "http" && v !== "stdio") throw new Error("--transport 只能是 http 或 stdio"); transport = v; }
    else if (a.startsWith("--transport=")) { const v = a.slice(12); if (v !== "http" && v !== "stdio") throw new Error("--transport 只能是 http 或 stdio"); transport = v; }
    else if (a === "--url") baseUrl = next();
    else if (a.startsWith("--url=")) baseUrl = a.slice(6);
    else if (a === "--skills-only") skillOnly = true;
    else if (a === "--mcp-only") mcpOnly = true;
    else if (a === "--dry-run") dryRun = true;
    else if (a === "--home") home = resolve(next());
    else if (a.startsWith("--home=")) home = resolve(a.slice(7));
    else if (a === "--project") projectRoot = resolve(next());
    else if (a.startsWith("--project=")) projectRoot = resolve(a.slice(10));
    else throw new Error("未知选项：" + a + "\n\n" + usage());
  }
  if (skillOnly && mcpOnly) throw new Error("--skills-only 与 --mcp-only 不能同时使用");
  const report = installAuthoring({ home, projectRoot, repoRoot, clients, scope, transport, baseUrl, dryRun, skillOnly, mcpOnly });
  console.log((dryRun ? "[dry-run] " : "") + "幕间 Authoring 安装：" + report.actions.length + " 项（MCP " + report.transport + " → " + report.mcpUrl + "）");
  for (const a of report.actions) {
    const label = a.kind === "skill" ? "Skill" : "MCP  ";
    console.log("  [" + a.client.padEnd(8) + "] " + label + " " + a.action.padEnd(9) + " " + (a.path || "—") + (a.note ? "（" + a.note + "）" : ""));
  }
  if (!dryRun) {
    console.log("");
    console.log("下一步：重启已打开的客户端会话，让它重新加载 Skill 与 MCP 配置；先启动幕间（npm start）再让 Agent 导入剧本。");
  }
  return 0;
}

try { process.exitCode = main(); } catch (e) {
  console.error("安装失败：" + (e instanceof Error ? e.message : String(e)));
  process.exitCode = 1;
}
