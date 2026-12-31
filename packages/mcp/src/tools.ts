// MCP 工具定义与调用分发：校验 / 预览 / 导入 / 读取。核心逻辑全部在 engine 与 client，MCP 只是薄封装。
import { validateDraftLocal, importDraftHttp, listScriptsHttp, getScriptHttp, healthHttp, type ClientOptions } from "./client.ts";
import { AUTHORING_GUIDE } from "./guide.ts";

export interface McpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: Record<string, unknown>;
}
export interface McpToolResult { content: { type: "text"; text: string }[]; isError?: boolean }

const DRAFT_SCHEMA = {
  type: "object",
  description: "幕间 Authoring Draft v1（JSON 对象；见 living_stage_authoring_guide）",
  properties: {
    version: { type: "integer", const: 1 },
    draftId: { type: "string" },
    title: { type: "string" },
    premise: { type: "string" },
  },
  required: ["version", "draftId", "title", "premise", "locations", "characters", "chapters"],
} as const;

export const TOOLS: McpTool[] = [
  {
    name: "living_stage_validate_draft",
    description: "校验幕间 Authoring Draft v1（离线，不写库）。返回 ok、errors、warnings、summary 与通过时的 Markdown preview。写剧本时先调用它，修完全部 errors 再导入。",
    inputSchema: { type: "object", properties: { draft: DRAFT_SCHEMA }, required: ["draft"] },
    annotations: { readOnlyHint: true },
  },
  {
    name: "living_stage_preview_draft",
    description: "把 Authoring Draft 渲染为作者侧 Markdown 预览（人物表 / 章场 / 事实知识分布 / 线索设定地点）。不写库。",
    inputSchema: { type: "object", properties: { draft: DRAFT_SCHEMA }, required: ["draft"] },
    annotations: { readOnlyHint: true },
  },
  {
    name: "living_stage_import_draft",
    description: "校验并把 Authoring Draft v1 一次性事务导入幕间（新建剧本，0 回合 0 事件；同一 draftId 重复导入幂等返回已有剧本）。需要幕间服务已启动（默认 http://127.0.0.1:4173，或环境变量 LIVING_STAGE_URL）。",
    inputSchema: { type: "object", properties: { draft: DRAFT_SCHEMA }, required: ["draft"] },
  },
  {
    name: "living_stage_list_scripts",
    description: "列出幕间当前所有剧本（含章节 / 场次 / 人物数量；只读）。用于确认导入结果或避免重名。",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: "living_stage_get_script",
    description: "读取某个幕间剧本的快照（人物含初始状态、章、场、事实、线索、设定、地点；省略回合 / 事件正文，只给计数）。只读。",
    inputSchema: { type: "object", properties: { scriptId: { type: "string" }, branchId: { type: "string" } }, required: ["scriptId"] },
    annotations: { readOnlyHint: true },
  },
  {
    name: "living_stage_health",
    description: "检查幕间本地服务是否在线（GET /api/health）。",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: "living_stage_authoring_guide",
    description: "返回幕间 Authoring Draft v1 的字段表、知识分布语义与校验规则（没有 Skill 文件时也能照着写）。",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true },
  },
];

function ok(text: string): McpToolResult { return { content: [{ type: "text", text }] }; }
function fail(text: string): McpToolResult { return { content: [{ type: "text", text }], isError: true }; }
function asArgs(v: unknown): Record<string, unknown> { return v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {}; }
function errMsg(e: unknown): string { return e instanceof Error ? e.message : String(e); }

export async function callTool(name: string, rawArgs: unknown, opts: ClientOptions = {}): Promise<McpToolResult> {
  const args = asArgs(rawArgs);
  try {
    switch (name) {
      case "living_stage_validate_draft": {
        if (!("draft" in args)) return fail("缺少参数 draft");
        return ok(JSON.stringify(validateDraftLocal(args.draft), null, 2));
      }
      case "living_stage_preview_draft": {
        if (!("draft" in args)) return fail("缺少参数 draft");
        const r = validateDraftLocal(args.draft);
        if (!r.ok) return fail("草案校验未通过：\n" + r.errors.slice(0, 20).join("\n"));
        return ok(r.preview);
      }
      case "living_stage_import_draft": {
        if (!("draft" in args)) return fail("缺少参数 draft");
        const r = await importDraftHttp(args.draft, opts);
        return ok(JSON.stringify({ status: r.status, ...(r.data && typeof r.data === "object" && !Array.isArray(r.data) ? r.data as object : { data: r.data }) }, null, 2));
      }
      case "living_stage_list_scripts": {
        return ok(JSON.stringify(await listScriptsHttp(opts), null, 2));
      }
      case "living_stage_get_script": {
        if (typeof args.scriptId !== "string" || !args.scriptId.trim()) return fail("缺少参数 scriptId");
        const branchId = typeof args.branchId === "string" && args.branchId.trim() ? args.branchId.trim() : undefined;
        return ok(JSON.stringify(await getScriptHttp(args.scriptId.trim(), { ...opts, ...(branchId ? { branchId } : {}) }), null, 2));
      }
      case "living_stage_health": {
        return ok(JSON.stringify(await healthHttp(opts), null, 2));
      }
      case "living_stage_authoring_guide": {
        return ok(AUTHORING_GUIDE);
      }
      default:
        return fail("未知工具：" + name);
    }
  } catch (e) {
    return fail("错误：" + errMsg(e));
  }
}
