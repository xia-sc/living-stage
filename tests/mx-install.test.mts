// Authoring 安装器（npm run author:install 的纯函数核心）：Skill 复制、MCP 配置合并、dry-run / 幂等 / 错误保护。
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installAuthoring, buildMcpEntry, ALL_CLIENTS, DEFAULT_BASE_URL, SKILL_NAME, MCP_SERVER_NAME } from "../packages/mcp/src/install.ts";

function tempDir(t: { after: (fn: () => unknown) => void }): string {
  const dir = mkdtempSync(join(tmpdir(), "ls-author-install-"));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });
  return dir;
}
const repoRoot = process.cwd();

test("Install ① 用户级默认安装：opencode / claude 复制 Skill，三个客户端写入 HTTP MCP 配置；cursor 跳过 Skill", (t) => {
  const root = tempDir(t); const home = join(root, "home"); mkdirSync(home, { recursive: true });
  const report = installAuthoring({ home, projectRoot: join(root, "proj"), repoRoot });
  assert.equal(report.transport, "http"); assert.equal(report.scope, "user"); assert.equal(report.dryRun, false);
  assert.equal(report.mcpUrl, DEFAULT_BASE_URL + "/mcp");
  assert.equal(report.actions.length, 6);
  const by = (client: string, kind: string) => report.actions.find(a => a.client === client && a.kind === kind)!;
  assert.equal(by("opencode", "skill").action, "created");
  assert.equal(by("claude", "skill").action, "created");
  assert.equal(by("cursor", "skill").action, "skipped");
  const cursorSkill = by("cursor", "skill");
  assert.ok(cursorSkill.note && cursorSkill.note.includes("不使用 SKILL.md"));
  // Skill 文件复制完整
  for (const [client, skillDir] of [
    ["opencode", join(home, ".config", "opencode", "skills", SKILL_NAME)],
    ["claude", join(home, ".claude", "skills", SKILL_NAME)],
  ] as const) {
    assert.equal(by(client, "skill").path, skillDir);
    assert.ok(existsSync(join(skillDir, "SKILL.md")));
    assert.ok(existsSync(join(skillDir, "references", "authoring-draft.md")));
    assert.ok(existsSync(join(skillDir, "examples", "example-draft.json")));
    assert.equal(readFileSync(join(skillDir, "SKILL.md"), "utf8"), readFileSync(join(repoRoot, "skills", SKILL_NAME, "SKILL.md"), "utf8"));
  }
  // opencode：mcp.servers.living-stage = remote url
  const oc = JSON.parse(readFileSync(join(home, ".config", "opencode", "opencode.json"), "utf8"));
  assert.deepEqual(oc.mcp.servers[MCP_SERVER_NAME], { type: "remote", url: DEFAULT_BASE_URL + "/mcp" });
  // claude：~/.claude.json mcpServers
  const cl = JSON.parse(readFileSync(join(home, ".claude.json"), "utf8"));
  assert.deepEqual(cl.mcpServers[MCP_SERVER_NAME], { type: "http", url: DEFAULT_BASE_URL + "/mcp" });
  // cursor：~/.cursor/mcp.json mcpServers
  const cu = JSON.parse(readFileSync(join(home, ".cursor", "mcp.json"), "utf8"));
  assert.deepEqual(cu.mcpServers[MCP_SERVER_NAME], { type: "http", url: DEFAULT_BASE_URL + "/mcp" });
});

test("Install ② 合并已有配置并保留其他字段 / 其他服务；重复运行幂等 unchanged", (t) => {
  const root = tempDir(t); const home = join(root, "home");
  const ocFile = join(home, ".config", "opencode", "opencode.json");
  mkdirSync(join(home, ".config", "opencode"), { recursive: true });
  writeFileSync(ocFile, JSON.stringify({ model: "x/y", mcp: { servers: { other: { type: "remote", url: "http://127.0.0.1:9/mcp" } } }, plugins: ["p"] }, null, 2), "utf8");
  const report = installAuthoring({ home, projectRoot: join(root, "proj"), repoRoot, clients: ["opencode"] });
  assert.equal(report.actions.length, 2);
  const oc = JSON.parse(readFileSync(ocFile, "utf8"));
  assert.equal(oc.model, "x/y"); assert.deepEqual(oc.plugins, ["p"]);
  assert.deepEqual(oc.mcp.servers.other, { type: "remote", url: "http://127.0.0.1:9/mcp" });
  assert.deepEqual(oc.mcp.servers[MCP_SERVER_NAME], { type: "remote", url: DEFAULT_BASE_URL + "/mcp" });
  // 第二次运行：全部 unchanged
  const again = installAuthoring({ home, projectRoot: join(root, "proj"), repoRoot, clients: ["opencode"] });
  assert.deepEqual(again.actions.map(a => a.action), ["unchanged", "unchanged"]);
  // 更换地址 → 更新
  const moved = installAuthoring({ home, projectRoot: join(root, "proj"), repoRoot, clients: ["opencode"], baseUrl: "http://127.0.0.1:4999/" });
  assert.deepEqual(moved.actions.map(a => a.action), ["unchanged", "updated"]);
  const oc2 = JSON.parse(readFileSync(ocFile, "utf8"));
  assert.equal(oc2.mcp.servers[MCP_SERVER_NAME].url, "http://127.0.0.1:4999/mcp");
});

test("Install ③ 项目级 + stdio：写到项目内 skills / opencode.json / .mcp.json / .cursor/mcp.json，条目为 node stdio", (t) => {
  const root = tempDir(t); const home = join(root, "home"); const project = join(root, "proj");
  mkdirSync(home, { recursive: true }); mkdirSync(project, { recursive: true });
  const report = installAuthoring({ home, projectRoot: project, repoRoot, scope: "project", transport: "stdio", baseUrl: "http://127.0.0.1:4321" });
  const by = (client: string, kind: string) => report.actions.find(a => a.client === client && a.kind === kind)!;
  assert.equal(by("opencode", "skill").path, join(project, ".opencode", "skills", SKILL_NAME));
  assert.equal(by("claude", "skill").path, join(project, ".claude", "skills", SKILL_NAME));
  assert.ok(existsSync(join(project, ".opencode", "skills", SKILL_NAME, "SKILL.md")));
  assert.ok(!existsSync(join(home, ".config")), "不写用户主目录");
  const serverPath = join(repoRoot, "packages", "mcp", "src", "server.ts");
  const oc = JSON.parse(readFileSync(join(project, "opencode.json"), "utf8"));
  assert.deepEqual(oc.mcp.servers[MCP_SERVER_NAME], { type: "local", command: ["node", serverPath], environment: { LIVING_STAGE_URL: "http://127.0.0.1:4321" } });
  const cl = JSON.parse(readFileSync(join(project, ".mcp.json"), "utf8"));
  assert.deepEqual(cl.mcpServers[MCP_SERVER_NAME], { command: "node", args: [serverPath], env: { LIVING_STAGE_URL: "http://127.0.0.1:4321" } });
  const cu = JSON.parse(readFileSync(join(project, ".cursor", "mcp.json"), "utf8"));
  assert.deepEqual(cu.mcpServers[MCP_SERVER_NAME], { command: "node", args: [serverPath], env: { LIVING_STAGE_URL: "http://127.0.0.1:4321" } });
  assert.equal(report.mcpUrl.includes("stdio"), true);
  // buildMcpEntry 单独可调用
  assert.deepEqual(buildMcpEntry("opencode", { transport: "http", baseUrl: "http://127.0.0.1:4173/", repoRoot }), { type: "remote", url: "http://127.0.0.1:4173/mcp" });
});

test("Install ④ dry-run 不写任何文件；skills-only / mcp-only 只做对应部分", (t) => {
  const root = tempDir(t); const home = join(root, "home"); mkdirSync(home, { recursive: true });
  const dry = installAuthoring({ home, projectRoot: join(root, "proj"), repoRoot, dryRun: true });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.actions.length, 6);
  assert.ok(dry.actions.every(a => a.action === "created" || a.action === "skipped"));
  assert.deepEqual(readdirSafe(home), [], "dry-run 不创建任何文件");
  // skills-only
  const s = installAuthoring({ home, projectRoot: join(root, "proj"), repoRoot, skillOnly: true, clients: ["opencode"] });
  assert.deepEqual(s.actions.map(a => a.kind), ["skill"]);
  assert.ok(existsSync(join(home, ".config", "opencode", "skills", SKILL_NAME, "SKILL.md")));
  assert.ok(!existsSync(join(home, ".config", "opencode", "opencode.json")));
  // mcp-only
  const m = installAuthoring({ home, projectRoot: join(root, "proj"), repoRoot, mcpOnly: true, clients: ["claude"] });
  assert.deepEqual(m.actions.map(a => a.kind), ["mcp"]);
  assert.ok(!existsSync(join(home, ".claude", "skills")));
  assert.ok(existsSync(join(home, ".claude.json")));
});

test("Install ⑥ 读取带注释 / 尾随逗号的 JSONC 配置并规范化写回（保留其他字段）", (t) => {
  const root = tempDir(t); const home = join(root, "home");
  const ocFile = join(home, ".config", "opencode", "opencode.json");
  mkdirSync(join(home, ".config", "opencode"), { recursive: true });
  writeFileSync(ocFile, '{\n  // 注释\n  "model": "x/y",\n  "mcp": { "servers": { "other": { "type": "remote", "url": "http://127.0.0.1:9/mcp" }, }, },\n}\n', "utf8");
  const report = installAuthoring({ home, projectRoot: join(root, "proj"), repoRoot, clients: ["opencode"], mcpOnly: true });
  assert.deepEqual(report.actions.map(a => a.action), ["updated"]);
  const oc = JSON.parse(readFileSync(ocFile, "utf8"));
  assert.equal(oc.model, "x/y");
  assert.deepEqual(oc.mcp.servers.other, { type: "remote", url: "http://127.0.0.1:9/mcp" });
  assert.deepEqual(oc.mcp.servers[MCP_SERVER_NAME], { type: "remote", url: DEFAULT_BASE_URL + "/mcp" });
});

test("Install ⑤ 非法配置 JSON 报错且不改文件；未知客户端报错；全部客户端常量包含三个", (t) => {
  const root = tempDir(t); const home = join(root, "home");
  const ocFile = join(home, ".config", "opencode", "opencode.json");
  mkdirSync(join(home, ".config", "opencode"), { recursive: true });
  writeFileSync(ocFile, "{ broken json", "utf8");
  assert.throws(() => installAuthoring({ home, projectRoot: join(root, "proj"), repoRoot, clients: ["opencode"] }), /不是合法 JSON/);
  assert.equal(readFileSync(ocFile, "utf8"), "{ broken json", "失败时不修改原文件");
  assert.throws(() => installAuthoring({ home, projectRoot: join(root, "proj"), repoRoot, clients: ["unknown" as never] }), /不支持的客户端/);
  assert.deepEqual([...ALL_CLIENTS], ["opencode", "claude", "cursor"]);
});

function readdirSafe(dir: string): string[] {
  try { return readdirRecursive(dir); } catch { return []; }
}
function readdirRecursive(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(p, ...readdirRecursive(p));
    else out.push(p);
  }
  return out;
}

test("Install ⑦ 设置界面 API：GET 状态 / POST 写入（注入临时 home，不触碰真实用户目录）/ 非法参数 400", async (t) => {
  const root = tempDir(t); const home = join(root, "home"); const project = join(root, "project");
  mkdirSync(home, { recursive: true }); mkdirSync(project, { recursive: true });
  const { openDatabase, Repo, createApp } = await import("../packages/server/src/index.ts");
  const db = openDatabase(":memory:"); const repo = new Repo(db);
  const server = createApp(repo, { authorHome: home, authorProjectRoot: project }) as unknown as { listen: (port: number, host: string, cb: () => void) => void; address: () => { port: number } | null; close: (cb: () => void) => void; closeAllConnections?: () => void };
  await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
  const port = server.address()!.port; const base = "http://127.0.0.1:" + port;
  t.after(async () => { server.closeAllConnections?.(); await new Promise<void>(r => server.close(() => r())); db.close(); });
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, { method, headers: body !== undefined ? { "Content-Type": "application/json" } : {}, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await res.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* text */ }
    return { status: res.status, json, text };
  };
  const g0 = await call("GET", "/api/authoring/install/status?transport=http");
  assert.equal(g0.status, 200, g0.text);
  assert.equal(g0.json.transport, "http"); assert.equal(g0.json.scope, "user");
  assert.equal(g0.json.mcpUrl, base + "/mcp");
  assert.equal(g0.json.clients.opencode.skill.status, "missing");
  assert.equal(g0.json.clients.opencode.mcp.status, "missing");
  assert.equal(g0.json.clients.cursor.skill.status, "not-supported");
  assert.ok(String(g0.json.serverPath).endsWith(join("packages", "mcp", "src", "server.ts")));
  // 写入全部客户端（http）
  const p1 = await call("POST", "/api/authoring/install", { clients: ["opencode", "claude", "cursor"], transport: "http" });
  assert.equal(p1.status, 200, p1.text);
  assert.equal(p1.json.install.actions.length, 6);
  assert.equal(p1.json.status.clients.opencode.skill.status, "installed");
  assert.equal(p1.json.status.clients.opencode.mcp.status, "configured");
  assert.equal(p1.json.status.clients.claude.mcp.status, "configured");
  assert.equal(p1.json.status.clients.cursor.mcp.status, "configured");
  assert.equal(p1.json.status.clients.cursor.skill.status, "not-supported");
  assert.ok(existsSync(join(home, ".config", "opencode", "skills", SKILL_NAME, "SKILL.md")));
  assert.ok(existsSync(join(home, ".claude", "skills", SKILL_NAME, "SKILL.md")));
  const oc = JSON.parse(readFileSync(join(home, ".config", "opencode", "opencode.json"), "utf8"));
  assert.deepEqual(oc.mcp.servers[MCP_SERVER_NAME], { type: "remote", url: base + "/mcp" });
  // 再次写入：幂等 unchanged
  const p2 = await call("POST", "/api/authoring/install", { clients: ["opencode", "claude", "cursor"], transport: "http" });
  assert.equal(p2.status, 200); assert.ok(p2.json.install.actions.every((a: any) => a.action === "unchanged" || a.action === "skipped"));
  // 手动改坏 opencode 里的地址 → 状态显示 outdated
  oc.mcp.servers[MCP_SERVER_NAME].url = "http://127.0.0.1:1/mcp";
  writeFileSync(join(home, ".config", "opencode", "opencode.json"), JSON.stringify(oc, null, 2), "utf8");
  const g1 = await call("GET", "/api/authoring/install/status?transport=http");
  assert.equal(g1.json.clients.opencode.mcp.status, "outdated");
  // 切换 stdio 只更新 opencode
  const p3 = await call("POST", "/api/authoring/install", { clients: ["opencode"], transport: "stdio" });
  assert.equal(p3.status, 200, p3.text);
  assert.equal(p3.json.status.clients.opencode.mcp.status, "configured");
  assert.equal(p3.json.status.transport, "stdio");
  const oc2 = JSON.parse(readFileSync(join(home, ".config", "opencode", "opencode.json"), "utf8"));
  assert.equal(oc2.mcp.servers[MCP_SERVER_NAME].type, "local");
  assert.ok(Array.isArray(oc2.mcp.servers[MCP_SERVER_NAME].command));
  // 修改 skill 文件 → outdated
  writeFileSync(join(home, ".config", "opencode", "skills", SKILL_NAME, "SKILL.md"), "modified", "utf8");
  const g2 = await call("GET", "/api/authoring/install/status?transport=stdio");
  assert.equal(g2.json.clients.opencode.skill.status, "outdated");
  // 非法参数
  assert.equal((await call("GET", "/api/authoring/install/status?transport=bad")).status, 400);
  assert.equal((await call("POST", "/api/authoring/install", { transport: "bad" })).status, 400);
  assert.equal((await call("POST", "/api/authoring/install", { clients: ["nope"] })).status, 400);
  assert.equal((await call("POST", "/api/authoring/install", { skillOnly: true, mcpOnly: true })).status, 400);
});
