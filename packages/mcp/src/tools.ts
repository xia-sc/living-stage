// MCP 工具定义与调用分发：校验 / 预览 / 导入 / 读取。核心逻辑全部在 engine 与 client，MCP 只是薄封装。
import { validateDraftLocal, importDraftHttp, updateDraftHttp, deleteImportedScriptHttp, listScriptsHttp, getScriptHttp, healthHttp, getPersonaHttp, type ClientOptions, type LocalValidateOptions } from "./client.ts";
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
    description: "校验幕间 Authoring Draft v1（离线，不写库）。返回 ok、errors、warnings、summary 与通过时的 Markdown preview。写剧本时先调用它，修完全部 errors 再导入。草案可含 {{USER}} 占位符；传 personaName（来自 living_stage_get_persona）可预览替换后的结果；userCharacterAsPlayer / 人物名 {{USER}} 会按占位符规则处理。",
    inputSchema: {
      type: "object",
      properties: {
        draft: DRAFT_SCHEMA,
        personaName: { type: "string", description: "可选：用户档案名字（来自 living_stage_get_persona），用于把 {{USER}} 替换后再校验 / 预览" },
        autoPlayerCharacter: { type: "boolean", description: "可选：用户档案的「{{USER}} 默认设为我的角色」开关值" },
      },
      required: ["draft"],
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "living_stage_preview_draft",
    description: "把 Authoring Draft 渲染为作者侧 Markdown 预览（人物表 / 章场 / 开场 / 事实知识分布 / 线索设定地点）。不写库。可选 personaName / autoPlayerCharacter 预览 {{USER}} 替换后的结果。",
    inputSchema: {
      type: "object",
      properties: {
        draft: DRAFT_SCHEMA,
        personaName: { type: "string" },
        autoPlayerCharacter: { type: "boolean" },
      },
      required: ["draft"],
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "living_stage_import_draft",
    description: "校验并把 Authoring Draft v1 一次性事务导入幕间（新建剧本，0 事件；若草案含 opening 则写入 1 个作者开场回合，否则 0 回合；同一 draftId 重复导入幂等返回已有剧本）。需要幕间服务已启动（默认 http://127.0.0.1:4173，或环境变量 LIVING_STAGE_URL）。",
    inputSchema: { type: "object", properties: { draft: DRAFT_SCHEMA }, required: ["draft"] },
  },
  {
    name: "living_stage_update_imported_script",
    description: "用新 Authoring Draft v1 整体更新一个由 Authoring Draft 导入、且尚无真实回合 / 事件 / 额外分支的剧本（作者开场回合会随草案重建；同 ref 保留原内部 id；新 ref 新建；草案中省略的实体会被移除）。破坏性操作：必须先向用户说明将覆盖的内容并获得明确同意，再传 confirm: true；未确认时不会执行任何操作。",
    inputSchema: {
      type: "object",
      properties: {
        scriptId: { type: "string" },
        draft: DRAFT_SCHEMA,
        confirm: { type: "boolean", description: "必须为 true，表示用户已明确同意更新该剧本" },
      },
      required: ["scriptId", "draft", "confirm"],
    },
  },
  {
    name: "living_stage_delete_imported_script",
    description: "删除一个由 Authoring Draft 导入的剧本及其全部附属数据（不可恢复；非 Authoring 导入剧本会被服务端拒绝）。破坏性操作：必须先向用户说明并获得明确同意，再传 confirm: true；未确认时不会执行任何操作。",
    inputSchema: {
      type: "object",
      properties: {
        scriptId: { type: "string" },
        confirm: { type: "boolean", description: "必须为 true，表示用户已明确同意删除该剧本" },
      },
      required: ["scriptId", "confirm"],
    },
  },
  {
    name: "living_stage_list_scripts",
    description: "列出幕间当前所有剧本（含章节 / 场次 / 人物数量；只读）。用于确认导入结果或避免重名。",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: "living_stage_get_script",
    description: "读取某个幕间剧本的快照（人物含初始状态、章、场、事实、线索、设定、地点；省略回合 / 事件正文，只给计数，以及 canUpdateImportedScript / realTurnsCount / authoredOpeningTurns / branchesCount 便于判断能否整体更新）。只读。",
    inputSchema: { type: "object", properties: { scriptId: { type: "string" }, branchId: { type: "string" } }, required: ["scriptId"] },
    annotations: { readOnlyHint: true },
  },
  {
    name: "living_stage_get_persona",
    description: "读取幕间当前用户档案（人物预设 persona：名字、称呼、代词、口头禅、性格、背景、雷点、扮演偏好，以及「{{USER}} 默认设为我的角色」开关）。只读。写含 {{USER}} 的剧本前先调用它；信息不全时向用户询问。",
    inputSchema: { type: "object", properties: {} },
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
        const vopts: LocalValidateOptions = {};
        if (typeof args.personaName === "string" && args.personaName.trim()) vopts.userName = args.personaName.trim();
        if (typeof args.autoPlayerCharacter === "boolean") vopts.autoPlayerCharacter = args.autoPlayerCharacter;
        return ok(JSON.stringify(validateDraftLocal(args.draft, vopts), null, 2));
      }
      case "living_stage_preview_draft": {
        if (!("draft" in args)) return fail("缺少参数 draft");
        const vopts: LocalValidateOptions = {};
        if (typeof args.personaName === "string" && args.personaName.trim()) vopts.userName = args.personaName.trim();
        if (typeof args.autoPlayerCharacter === "boolean") vopts.autoPlayerCharacter = args.autoPlayerCharacter;
        const r = validateDraftLocal(args.draft, vopts);
        if (!r.ok) return fail("草案校验未通过：\n" + r.errors.slice(0, 20).join("\n"));
        return ok(r.preview);
      }
      case "living_stage_import_draft": {
        if (!("draft" in args)) return fail("缺少参数 draft");
        const r = await importDraftHttp(args.draft, opts);
        return ok(JSON.stringify({ status: r.status, ...(r.data && typeof r.data === "object" && !Array.isArray(r.data) ? r.data as object : { data: r.data }) }, null, 2));
      }
      case "living_stage_update_imported_script": {
        if (args.confirm !== true) return fail("需要用户明确确认：请先向用户说明将用新草案整体更新剧本 " + (typeof args.scriptId === "string" ? args.scriptId : "（缺少 scriptId）") + "（会覆盖剧本资料与初始实体，省略的实体会被移除），获得同意后以 confirm: true 重试。未执行任何操作。");
        if (typeof args.scriptId !== "string" || !args.scriptId.trim()) return fail("缺少参数 scriptId");
        if (!("draft" in args)) return fail("缺少参数 draft");
        const r = await updateDraftHttp(args.scriptId.trim(), args.draft, opts);
        return ok(JSON.stringify({ status: r.status, ...(r.data && typeof r.data === "object" && !Array.isArray(r.data) ? r.data as object : { data: r.data }) }, null, 2));
      }
      case "living_stage_delete_imported_script": {
        if (args.confirm !== true) return fail("需要用户明确确认：删除不可恢复。请先向用户确认要删除导入剧本 " + (typeof args.scriptId === "string" ? args.scriptId : "（缺少 scriptId）") + "，获得同意后以 confirm: true 重试。未执行任何操作。");
        if (typeof args.scriptId !== "string" || !args.scriptId.trim()) return fail("缺少参数 scriptId");
        const r = await deleteImportedScriptHttp(args.scriptId.trim(), opts);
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
      case "living_stage_get_persona": {
        const p = await getPersonaHttp(opts);
        const rec = p && typeof p === "object" && !Array.isArray(p) ? p as Record<string, unknown> : {};
        const str = (k: string) => typeof rec[k] === "string" ? String(rec[k]).trim() : "";
        const name = str("name");
        const missingFields: string[] = [];
        if (!name) missingFields.push("name");
        if (!str("personality")) missingFields.push("personality");
        if (!str("background")) missingFields.push("background");
        const hasAny = ["name", "address", "pronouns", "catchphrase", "petPeeves", "playPreferences", "personality", "background"].some(k => !!str(k));
        return ok(JSON.stringify({ ...rec, configured: hasAny, hasName: !!name, missingFields }, null, 2));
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
