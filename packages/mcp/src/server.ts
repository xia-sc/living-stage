// 幕间 MCP server（stdio，newline-delimited JSON-RPC 2.0；无第三方依赖，Node ≥22 直接运行 .ts）。
// 启动：node packages/mcp/src/server.ts   （可选环境变量 LIVING_STAGE_URL，默认 http://127.0.0.1:4173）
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
import { callTool, TOOLS } from "./tools.ts";
import type { ClientOptions } from "./client.ts";

export const MCP_SERVER_INFO = { name: "living-stage-authoring", version: "1.0.0" } as const;
const SUPPORTED_PROTOCOLS = ["2025-06-18", "2025-03-26", "2024-11-05"] as const;

interface JsonRpcMessage { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown }
type JsonRpcResponse = Record<string, unknown> | null;

function isObj(v: unknown): v is Record<string, unknown> { return !!v && typeof v === "object" && !Array.isArray(v); }

/** 处理一条 JSON-RPC 消息；通知（无 id）返回 null。导出以便单测直接调用。 */
export async function handleRpcMessage(raw: unknown, opts: ClientOptions = {}): Promise<JsonRpcResponse> {
  if (!isObj(raw)) return { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request" } };
  const msg = raw as JsonRpcMessage;
  const hasId = Object.hasOwn(msg, "id");
  const id = hasId ? msg.id : null;
  if (msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    if (!hasId) return null;
    return { jsonrpc: "2.0", id, error: { code: -32600, message: "Invalid Request" } };
  }
  const method = msg.method;
  const params = isObj(msg.params) ? msg.params : {};
  if (!hasId) return null; // 通知（如 notifications/initialized）无需响应
  try {
    if (method === "initialize") {
      const requested = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      const protocolVersion = (SUPPORTED_PROTOCOLS as readonly string[]).includes(requested) ? requested : SUPPORTED_PROTOCOLS[2];
      return {
        jsonrpc: "2.0", id,
        result: {
          protocolVersion, capabilities: { tools: { listChanged: false } }, serverInfo: MCP_SERVER_INFO,
          instructions: "幕间（Living Stage）剧本写作与导入工具。先用 living_stage_authoring_guide 或 Skill 了解 Authoring Draft v1，再用 living_stage_validate_draft 校验，最后用 living_stage_import_draft 导入到运行中的幕间本地服务。",
        },
      };
    }
    if (method === "ping") return { jsonrpc: "2.0", id, result: {} };
    if (method === "tools/list") return { jsonrpc: "2.0", id, result: { tools: TOOLS } };
    if (method === "tools/call") {
      const name = typeof params.name === "string" ? params.name : "";
      if (!name) return { jsonrpc: "2.0", id, error: { code: -32602, message: "缺少工具名 name" } };
      if (!TOOLS.some(t => t.name === name)) return { jsonrpc: "2.0", id, error: { code: -32602, message: "未知工具：" + name } };
      const result = await callTool(name, params.arguments, opts);
      return { jsonrpc: "2.0", id, result };
    }
    return { jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found: " + method } };
  } catch (e) {
    return { jsonrpc: "2.0", id, error: { code: -32603, message: e instanceof Error ? e.message : String(e) } };
  }
}

/** stdio 循环：逐行读取 JSON-RPC，逐条顺序处理并写回 stdout（每行一条 JSON）。 */
export function runStdioServer(): void {
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  let chain: Promise<void> = Promise.resolve();
  const write = (msg: JsonRpcResponse): void => { if (msg) process.stdout.write(JSON.stringify(msg) + "\n"); };
  rl.on("line", (line) => {
    const text = line.trim();
    if (!text) return;
    chain = chain.then(async () => {
      let parsed: unknown;
      try { parsed = JSON.parse(text); } catch {
        write({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
        return;
      }
      const responses = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of responses) write(await handleRpcMessage(item));
    }).catch(() => { /* 单条失败不终止服务 */ });
  });
  rl.on("close", () => { void chain.finally(() => process.exit(0)); });
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) runStdioServer();
