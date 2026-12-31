// Authoring 安装器（npm run author:install 的纯函数核心）：Skill 复制、MCP 配置合并、dry-run / 幂等 / 错误保护。
import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { installAuthoring, inspectAuthoringInstall, buildMcpEntry, buildDshManagedBlock, buildMagpieMcpEntry, parseSkillVersion, ALL_CLIENTS, DEFAULT_BASE_URL, SKILL_NAME, MCP_SERVER_NAME, MAGPIE_AGENTS } from "../packages/mcp/src/install.ts";
import { AUTHORING_SKILL_VERSION } from "../packages/mcp/src/version.ts";

function tempDir(t: { after: (fn: () => unknown) => void }): string {
  const dir = mkdtempSync(join(tmpdir(), "ls-author-install-"));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });
  return dir;
}
const repoRoot = process.cwd();

test("Install ① 用户级默认安装：opencode / claude 复制 Skill，三个客户端写入 HTTP MCP 配置；cursor 跳过 Skill", (t) => {
  const root = tempDir(t); const home = join(root, "home"); mkdirSync(home, { recursive: true });
  const report = installAuthoring({ home, projectRoot: join(root, "proj"), repoRoot, clients: ["opencode", "claude", "cursor"] });
  assert.equal(report.transport, "http"); assert.equal(report.scope, "user"); assert.equal(report.dryRun, false);
  assert.equal(report.skillVersion, AUTHORING_SKILL_VERSION);
  assert.equal(parseSkillVersion(readFileSync(join(repoRoot, "skills", SKILL_NAME, "SKILL.md"), "utf8")), AUTHORING_SKILL_VERSION, "SKILL.md frontmatter version 应与 AUTHORING_SKILL_VERSION 一致");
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
  const dry = installAuthoring({ home, projectRoot: join(root, "proj"), repoRoot, dryRun: true, clients: ["opencode", "claude", "cursor"] });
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
  assert.deepEqual([...ALL_CLIENTS], ["opencode", "claude", "cursor", "dsh", "magpie"]);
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
  assert.equal(g0.json.skillVersion, AUTHORING_SKILL_VERSION);
  assert.equal(g0.json.clients.opencode.skill.status, "missing");
  assert.equal(g0.json.clients.opencode.skill.version, null);
  assert.equal(g0.json.clients.opencode.skill.latestVersion, AUTHORING_SKILL_VERSION);
  assert.equal(g0.json.clients.opencode.mcp.status, "missing");
  assert.equal(g0.json.clients.cursor.skill.status, "not-supported");
  assert.ok(String(g0.json.serverPath).endsWith(join("packages", "mcp", "src", "server.ts")));
  // 写入全部客户端（http）
  const p1 = await call("POST", "/api/authoring/install", { clients: ["opencode", "claude", "cursor"], transport: "http" });
  assert.equal(p1.status, 200, p1.text);
  assert.equal(p1.json.install.actions.length, 6);
  assert.equal(p1.json.status.clients.opencode.skill.status, "installed");
  assert.equal(p1.json.status.clients.opencode.skill.version, AUTHORING_SKILL_VERSION);
  assert.equal(p1.json.status.clients.opencode.skill.latestVersion, AUTHORING_SKILL_VERSION);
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
  // 模拟旧版 Skill（v1.0.0）→ 状态显示 outdated + 旧版 / 最新版本号；安装后提示迁移与版本变化
  writeFileSync(join(home, ".config", "opencode", "skills", SKILL_NAME, "SKILL.md"), "---\nname: living-stage-author\nversion: 1.0.0\n---\nold", "utf8");
  const g2 = await call("GET", "/api/authoring/install/status?transport=stdio");
  assert.equal(g2.json.clients.opencode.skill.status, "outdated");
  assert.equal(g2.json.clients.opencode.skill.version, "1.0.0");
  assert.equal(g2.json.clients.opencode.skill.latestVersion, AUTHORING_SKILL_VERSION);
  const p4 = await call("POST", "/api/authoring/install", { clients: ["opencode"], transport: "stdio", skillOnly: true });
  assert.equal(p4.status, 200, p4.text);
  const upAction = p4.json.install.actions.find((a: any) => a.kind === "skill")!;
  assert.equal(upAction.action, "updated");
  assert.equal(upAction.note, "v1.0.0 → v" + AUTHORING_SKILL_VERSION);
  assert.equal(p4.json.install.skillVersion, AUTHORING_SKILL_VERSION);
  assert.equal(p4.json.status.clients.opencode.skill.status, "installed");
  assert.equal(p4.json.status.clients.opencode.skill.version, AUTHORING_SKILL_VERSION);
  // 非法参数
  assert.equal((await call("GET", "/api/authoring/install/status?transport=bad")).status, 400);
  assert.equal((await call("POST", "/api/authoring/install", { transport: "bad" })).status, 400);
  assert.equal((await call("POST", "/api/authoring/install", { clients: ["nope"] })).status, 400);
  assert.equal((await call("POST", "/api/authoring/install", { skillOnly: true, mcpOnly: true })).status, 400);
});

function fakeMagpieRunner(home: string, calls: string[][]) {
  return (args: string[]) => {
    calls.push(args);
    const libFile = join(home, ".config", "magpie", "library.json");
    let lib: any = { instructions: { agents: [], sets: [{ id: "default", name: "", on: true }], each: true }, mcp: null, skills: null, applied: {} };
    try { lib = JSON.parse(readFileSync(libFile, "utf8")); } catch { /* new */ }
    if (args[0] === "library" && args[1] === "skill" && args[2] === "take-over") {
      const name = args[3]!; const staging = join(home, ".agents", "skills", name);
      if (!existsSync(join(staging, "SKILL.md"))) return { ok: false, stdout: "", stderr: "no skill" };
      const dest = join(home, ".config", "magpie", "library", "skills", name);
      rmSync(dest, { recursive: true, force: true }); mkdirSync(dirname(dest), { recursive: true }); cpSync(staging, dest, { recursive: true });
      lib.skills = Array.isArray(lib.skills) ? lib.skills.filter((x: any) => x.name !== name) : [];
      lib.skills.push({ name, agents: [...MAGPIE_AGENTS], home: { dir: staging } });
      mkdirSync(dirname(libFile), { recursive: true }); writeFileSync(libFile, JSON.stringify(lib, null, 2), "utf8");
      return { ok: true, stdout: "ok", stderr: "" };
    }
    if (args[0] === "library" && args[1] === "mcp" && args[2] === "show") {
      const cur = (Array.isArray(lib.mcp) ? lib.mcp : []).find((x: any) => x.name === args[3]);
      return cur ? { ok: true, stdout: JSON.stringify(cur), stderr: "" } : { ok: false, stdout: "", stderr: "no server" };
    }
    if (args[0] === "library" && args[1] === "mcp" && args[2] === "rm") {
      lib.mcp = (Array.isArray(lib.mcp) ? lib.mcp : []).filter((x: any) => x.name !== args[3]);
      writeFileSync(libFile, JSON.stringify(lib, null, 2), "utf8");
      return { ok: true, stdout: "ok", stderr: "" };
    }
    if (args[0] === "library" && args[1] === "mcp" && args[2] === "add") {
      const rest = args.slice(3); const name = rest.shift()!;
      const optsMap: Record<string, string> = {}; const positional: string[] = [];
      for (const a of rest) { if (a === "--local") continue; if (/^(agents|env)=/.test(a)) { const i = a.indexOf("="); optsMap[a.slice(0, i)] = a.slice(i + 1); } else positional.push(a); }
      const entry: any = { name, agents: (optsMap.agents || "").split(",").filter(Boolean), local: true };
      if (positional[0] && /^https?:\/\//.test(positional[0])) { entry.transport = "http"; entry.url = positional[0]; }
      else { entry.transport = "stdio"; entry.command = positional[0]; entry.args = positional.slice(1); if (optsMap.env) { const i = optsMap.env.indexOf("="); entry.env = { [optsMap.env.slice(0, i)]: optsMap.env.slice(i + 1) }; } }
      lib.mcp = Array.isArray(lib.mcp) ? lib.mcp.filter((x: any) => x.name !== name) : [];
      lib.mcp.push(entry);
      lib.applied = lib.applied || {}; for (const ag of entry.agents) lib.applied[ag] = { ...(lib.applied[ag] || {}), mcp: [name] };
      writeFileSync(libFile, JSON.stringify(lib, null, 2), "utf8");
      return { ok: true, stdout: "ok", stderr: "" };
    }
    if (args[0] === "library" && args[1] === "sync") return { ok: true, stdout: "ok", stderr: "" };
    return { ok: false, stdout: "", stderr: "unsupported " + args.join(" ") };
  };
}

test("Install ⑧ dsh 与 magpie：dsh 复制 Skill + 写入 cordis.patch.yml 管理块；magpie 通过 CLI 写入 Library（MCP + Skill）；状态 / 幂等 / 切换 transport / project scope 跳过", (t) => {
  const root = tempDir(t); const home = join(root, "home"); const project = join(root, "project");
  mkdirSync(home, { recursive: true }); mkdirSync(project, { recursive: true });
  const desktopPatch = join(home, ".dsh", "profiles", "desktop", "cordis.patch.yml");
  mkdirSync(dirname(desktopPatch), { recursive: true });
  writeFileSync(desktopPatch, "- id: existing\n  name: \"@x/y\"\n  config:\n    a: 1\n", "utf8");
  const calls: string[][] = [];
  const runner = fakeMagpieRunner(home, calls);
  const baseUrl = "http://127.0.0.1:4173";
  const rep = installAuthoring({ home, projectRoot: project, repoRoot, clients: ["dsh", "magpie"], transport: "http", baseUrl, magpieRunner: runner });
  assert.equal(rep.actions.length, 4);
  const by = (client: string, kind: string) => rep.actions.find(a => a.client === client && a.kind === kind)!;
  assert.equal(by("dsh", "skill").action, "created");
  assert.equal(by("dsh", "mcp").action, "updated");
  assert.equal(by("magpie", "skill").action, "created");
  assert.equal(by("magpie", "mcp").action, "created");
  assert.ok(existsSync(join(home, ".dsh", "skills", SKILL_NAME, "SKILL.md")));
  const patch = readFileSync(desktopPatch, "utf8");
  assert.ok(patch.includes("- id: existing"), "保留原配置");
  assert.ok(patch.includes(buildDshManagedBlock({ transport: "http", baseUrl, repoRoot }).trim()));
  assert.ok(patch.includes(baseUrl + "/mcp"));
  const lib1 = JSON.parse(readFileSync(join(home, ".config", "magpie", "library.json"), "utf8"));
  assert.deepEqual(lib1.mcp[0], buildMagpieMcpEntry({ transport: "http", baseUrl, repoRoot }));
  assert.ok(lib1.skills.some((x: any) => x.name === SKILL_NAME));
  assert.ok(existsSync(join(home, ".config", "magpie", "library", "skills", SKILL_NAME, "SKILL.md")));
  assert.ok(calls.some(c => c.join(" ") === "library skill take-over " + SKILL_NAME));
  assert.ok(calls.some(c => c[0] === "library" && c[1] === "sync"));
  const st1 = inspectAuthoringInstall({ home, projectRoot: project, repoRoot, transport: "http", baseUrl });
  assert.equal(st1.clients.dsh.skill.status, "installed"); assert.equal(st1.clients.dsh.mcp.status, "configured");
  assert.equal(st1.clients.magpie.skill.status, "installed"); assert.equal(st1.clients.magpie.mcp.status, "configured");
  // 幂等：再次安装全部 unchanged
  const rep2 = installAuthoring({ home, projectRoot: project, repoRoot, clients: ["dsh", "magpie"], transport: "http", baseUrl, magpieRunner: runner });
  assert.deepEqual(rep2.actions.map(a => a.action), ["unchanged", "unchanged", "unchanged", "unchanged"]);
  // 切到 stdio：dsh 替换管理块（不重复），magpie 更新 Library 条目
  const rep3 = installAuthoring({ home, projectRoot: project, repoRoot, clients: ["dsh", "magpie"], transport: "stdio", baseUrl, magpieRunner: runner });
  assert.deepEqual(rep3.actions.map(a => a.action), ["unchanged", "updated", "unchanged", "updated"]);
  const patch3 = readFileSync(desktopPatch, "utf8");
  assert.equal((patch3.match(/# living-stage-mcp \(managed by Living Stage\)/g) || []).length, 1, "管理块只保留一份");
  assert.ok(patch3.includes(buildDshManagedBlock({ transport: "stdio", baseUrl, repoRoot }).trim()));
  assert.ok(patch3.includes("- id: existing"));
  const lib3 = JSON.parse(readFileSync(join(home, ".config", "magpie", "library.json"), "utf8"));
  assert.equal(lib3.mcp.length, 1);
  assert.deepEqual(lib3.mcp[0], buildMagpieMcpEntry({ transport: "stdio", baseUrl, repoRoot }));
  const st3 = inspectAuthoringInstall({ home, projectRoot: project, repoRoot, transport: "stdio", baseUrl });
  assert.equal(st3.clients.dsh.mcp.status, "configured"); assert.equal(st3.clients.magpie.mcp.status, "configured");
  // 旧 http 状态下检查为 outdated
  const stOld = inspectAuthoringInstall({ home, projectRoot: project, repoRoot, transport: "http", baseUrl });
  assert.equal(stOld.clients.dsh.mcp.status, "outdated"); assert.equal(stOld.clients.magpie.mcp.status, "outdated");
  // project scope：dsh / magpie 跳过，不写文件
  const repProject = installAuthoring({ home, projectRoot: project, repoRoot, clients: ["dsh", "magpie"], scope: "project", magpieRunner: runner });
  assert.equal(repProject.actions.length, 4);
  assert.ok(repProject.actions.every(a => a.action === "skipped"));
});
