# 外部 Agent 写剧本：Authoring Draft + Skill + MCP

目标：让任意通用 Agent（Claude Code、Codex、OpenCode、Cursor 等）能按幕间的玩法为幕间**写出一本可玩的剧本，并直接导入幕间**，而不是只输出一篇不能玩的故事文本。

## 结论（推荐方案）

**一份格式 + 一个纯校验核心 + 三个薄入口**：

```
                    ┌──────────────────────────────┐
  通用 Agent  ──►  │ Skill（怎么想 / 怎么写：craft）│
                    └──────────────┬───────────────┘
                                   │ 产出 Authoring Draft v1（JSON）
                    ┌──────────────▼───────────────┐
                    │ packages/engine/authoring.ts  │  ← 唯一校验 / 归一化 / 预览 / 创建计划（纯 TS，零 IO）
                    └──────┬───────────────┬───────┘
              ┌────────────▼───┐     ┌─────▼──────────────┐
              │ MCP server      │     │ CLI                 │
              │ (stdio 薄封装)  │     │ scripts/living-stage-author.mts │
              └────────┬───────┘     └─────┬──────────────┘
                       │ HTTP JSON API     │
                    ┌──▼───────────────────▼──┐
                    │ 幕间 server              │
                    │ POST /api/authoring/validate │
                    │ POST /api/authoring/import   │ → repo.createScript 单事务（0 回合 0 事件）
                    └─────────────────────────┘
```

- **Skill 负责“写得好”**：教 Agent 幕间的章 / 场 / 人物表 / 知识分布 / 隐藏真相 / 场次卡设计，以及校验–修正–导入的流程。Skill 源文件在 `skills/living-stage-author/`（`SKILL.md` + `references/authoring-draft.md` + `references/craft.md` + `examples/example-draft.json`）。
- **MCP 负责“写得对、导得进”**：把校验 / 预览 / 导入 / 查剧本暴露成有 schema 的工具，Agent 不必手拼 curl 或猜字段。
- **CLI 是可移植兜底**：与 MCP 共用同一个 client 和校验器；没有 MCP 支持的宿主（只要能跑命令）照样走完整流程。
- **Authoring Draft v1** 是 Agent 写的唯一产物：ref 化、无内部 id、无事件 / 回合；导入时由 server 翻译成内部 id 并一次性写入，失败不产生半成品，重复导入按 `draftId` 幂等。

## 为什么不是更简单的直接写法

| 方案 | 问题 |
| --- | --- |
| 只用 Skill + 现有 granular HTTP CRUD（POST 角色 / 场 / 事实…） | 每次写请求各自落库，没有跨请求事务，失败会留下半成品；`POST /characters` 会额外写入 `introduceCharacter` 事件；初始 `knows` / 关系 / 条件 / 目标 / 物品不能像 `createScript` 那样完整初始化，需要再调多次 `ops`；调用顺序敏感，Agent 很容易写错或重复。 |
| 让 Agent 直接生成 `.lspkg` ZIP | `.lspkg` 是完整归档（manifest 哈希、initial-state、branches、events、turns、summaries、封面资产），面向导出 / 备份而非从零写作；手工生成容易错在哈希 / 事件序号 / 状态形状，而且导入后才报错、没有友好的分字段校验。 |
| 复用现有 `WorkshopDraft v2` + `/api/workshop/*` | 工坊草稿面向 AI 抽卡模板：固定 1 章 1 场或 2 章 4–6 场、人物 3–5、地点 2–4、强制 playable / 隔离 / ending / revealPlan 语义，且没有人物别名、初始关系、条件、inventory 等完整初始状态；发布后 `source: "workshop"`。适合工坊，不适合通用作者。 |
| 不要 MCP，只要 HTTP API + Skill | 可行，但工具 schema、校验反馈、本地服务未启动的提示都要 Agent 自己拼；MCP 让没有 shell 能力的客户端也能用，也让参数结构可被发现。 |
| 只有 MCP，不要 Skill | Agent 能调工具但不懂幕间怎么玩：会写成线性小说、把真相全写进 intro、把群演写成人物、不知道知识分布。Skill 是质量的一半。 |

因此推荐：**Skill（craft）+ Authoring Draft（稳定契约）+ 共享校验核心 + MCP / CLI 双入口**。MCP 并不是必需品——若只支持一种入口，优先保留 **Skill + CLI**（覆盖所有能执行命令的 Agent）；MCP 是为有 MCP 能力的宿主加的一层类型化体验。

## Authoring Draft v1

完整字段表 / 默认值 / 上限见 [`skills/living-stage-author/references/authoring-draft.md`](../skills/living-stage-author/references/authoring-draft.md)，写作方法见 [`references/craft.md`](../skills/living-stage-author/references/craft.md)，完整示例见 [`examples/example-draft.json`](../skills/living-stage-author/examples/example-draft.json)。核心设计：

- `version: 1`、`draftId`（幂等键）、`title`、`premise`、`intro`、`mode`、`playerCharacterRef`、`tags`、`style`、`narratorTone`、`rules`、`notes`。
- `locations[]`（含 `exits`）、`chapters[].scenes[]`（场次卡：`locationRef` / `time` / `mood` / `goal` / `entryCondition` / `exitCondition` / `cast` / `ensemble`）。
- `characters[]`：四级 `tier`、`scope` / `scopeRef`、`lifecycle`、`aliases`、`purpose`、自由 `profile`（约定含 `role` / `description` / `personality` / `speechStyle` / `privateNotes`）、`relatedThreadRefs`、`initial`（`aliveStatus` / `locationRef` / `mood` / `goals` / `conditions` / `inventory` / `relationships`）。
- `lore[]`、`threads[]`、`facts[]`；事实的 `knownByRefs` 直接表达知识分布：省略 / `null` = 所有人物初始知道（公开），数组 = 仅列出人物知道，`[]` = 初始无人知道（隐藏真相）。人物初始 `knows` 由事实自动推导，避免两处不一致。
- 所有引用使用 Agent 自定的 ASCII `ref`（各集合独立命名空间），导入时映射内部 id；不写内部 id、回合、事件、状态变更历史。
- 未知字段直接报错并可定位路径；错误返回 `路径: 原因`，便于 Agent 自动修正。warnings 不阻断（如隐藏事实初始无人知道、第一场 cast 含归档 / 昏迷人物、人物未出现在任何场次）。
- 默认值友好：`mode` 默认 `director`；`tier` 默认 `recurring`；`arc` / `bit` 的 `scopeRef` 缺省指向第一章 / 第一场；场次地点、人物初始位置缺省指向第一个地点 / 第一场地点；`facts[].certainty` 默认 `0.8`。
- 硬校验：每场 `cast` 至少 1 人；所有引用存在；沉浸剧本必须有 `playerCharacterRef` 且在第一场 `cast` 中；`scope=script` 不能带 `scopeRef`；关系不能指向自己；`profile` 不允许 `__proto__` / `constructor` / `prototype` 键。
- v1 不包含封面 / 头像 / 场景背景图片（导入后可在幕间编辑器设置），也不包含回合 / 事件 / 摘要 / 工坊字段。

## 服务端接口

实现：`packages/engine/src/authoring.ts`（纯函数：`parseAuthoringDraft` / `validateAuthoringDraft` / `buildAuthoringPreview` / `materializeAuthoringDraft`）与 `packages/server/src/authoring.ts`（幂等 + 事务）。

### `POST /api/authoring/validate`

Body：`{ "draft": <AuthoringDraft> }`。不写库。返回：

```json
{
  "ok": true,
  "errors": [],
  "warnings": ["事实初始无人知道（knownByRefs 为空）：…"],
  "summary": { "mode": "immersive", "chapters": 1, "scenes": 3, "characters": 4, "locations": 3, "lore": 2, "threads": 3, "facts": 6, "publicFacts": 3, "hiddenFacts": 3, "playerCharacterRef": "lin", "playerCharacter": "林砚" },
  "preview": "# 《…》\n…"
}
```

校验失败也返回 200，`ok: false` 且 `preview` 为空字符串；缺少 `draft` 字段返回 400。

### `POST /api/authoring/import`

Body：`{ "draft": <AuthoringDraft> }`。

- 校验失败 → 422（不写库）。
- 新 `draftId` → `201`，`{ scriptId, branchId, firstChapterId, firstSceneId, title, chapterCount, sceneCount, characterCount, locationCount, loreCount, threadCount, factCount, created: true, warnings }`。
- 已有同 `draftId` 的剧本（`ScriptMeta.authoring.draftId`）→ `200`，返回已有剧本的结果与 `created: false`，不改动已有内容。
- 导入走 `repo.createScript` 单事务：meta（`source: "manual"`, `authoring: { version: 1, draftId, importedAt, notes? }`）、全部人物初始状态（位置 / 情绪 / 目标 / 条件 / 物品 / 关系 / `knows`）、地点（含 `exits`）、章、场（`order` 按全局顺序）、设定（同步建 FTS 索引）、线索、事实；0 回合 0 事件 1 条主线分支。`authoring` 元数据随 `.lspkg` 导出 / 导入往返保留（`package.ts` 的 `SCRIPT_FIELDS` 已加入 `authoring`）。
- HTTP 写请求沿用既有本地安全边界：非浏览器客户端 `Content-Type: application/json`、Host 仅本机回环；MCP / CLI 用 `127.0.0.1` 直接调用，无需额外鉴权（与幕间现有本地 API 模型一致）。

## MCP server

位置：`packages/mcp/`（`@living-stage/mcp`）。Node ≥22 直接运行 `.ts`，**无第三方依赖**（stdio 上 newline-delimited JSON-RPC 2.0 的最小实现，支持 `initialize` / `notifications/initialized` / `ping` / `tools/list` / `tools/call`）。环境变量 `LIVING_STAGE_URL` 覆盖服务地址（默认 `http://127.0.0.1:4173`）。

| 工具 | 作用 | 是否写库 / 需要服务 |
| --- | --- | --- |
| `living_stage_authoring_guide` | 精简 schema、语义与规则 | 否 |
| `living_stage_validate_draft` | 离线校验草案，返回 `ok / errors / warnings / summary / preview` | 否 |
| `living_stage_preview_draft` | 作者侧 Markdown 预览 | 否 |
| `living_stage_import_draft` | 本地预检 → `POST /api/authoring/import` 事务导入（幂等） | 是，需要幕间运行 |
| `living_stage_list_scripts` | 列出剧本（核对结果 / 查重名） | 否（只读服务） |
| `living_stage_get_script` | 读取剧本快照（省略回合 / 事件正文，只给计数） | 否（只读服务） |
| `living_stage_health` | 检查幕间服务在线 | 否（只读服务） |

启动命令：

```bash
node packages/mcp/src/server.ts     # 或 npm run mcp
```

MCP 客户端配置示例（Claude Code / Claude Desktop / Cursor 风格；路径改成你的幕间目录）：

```json
{
  "mcpServers": {
    "living-stage": {
      "command": "node",
      "args": ["E:/git/living-stage/packages/mcp/src/server.ts"],
      "env": { "LIVING_STAGE_URL": "http://127.0.0.1:4173" }
    }
  }
}
```

OpenCode 的 `opencode.json`（mcp.servers 结构，字段名以你的客户端版本为准）：

```json
{
  "mcp": {
    "servers": {
      "living-stage": {
        "type": "local",
        "command": ["node", "E:/git/living-stage/packages/mcp/src/server.ts"],
        "environment": { "LIVING_STAGE_URL": "http://127.0.0.1:4173" }
      }
    }
  }
}
```

写工具不会新增 / 删除已有剧本；`import` 只新建（或幂等返回同 `draftId` 的已有剧本）。如需修改已导入剧本，用新 `draftId` 再导入一版，在幕间界面里取舍，避免 Agent 误删用户数据。

## CLI（无 MCP 时）

```bash
node scripts/living-stage-author.mts validate <draft.json> [--json]
node scripts/living-stage-author.mts preview <draft.json>
node scripts/living-stage-author.mts import <draft.json> [--url http://127.0.0.1:4173]
node scripts/living-stage-author.mts guide
```

`validate` / `preview` / `import` 共用 `packages/mcp/src/client.ts` 的本地校验与 HTTP 导入；文件参数支持 `-` 从 stdin 读取。`import` 前会先本地校验，校验失败不请求服务。

## 安装 Skill

Skill 源目录：`skills/living-stage-author/`（`SKILL.md` 为入口，`references/` 与 `examples/` 随目录携带）。

- OpenCode（全局）：把整个目录复制 / 链接到 `~/.config/opencode/skills/living-stage-author`（Windows 为 `C:\Users\<你>\.config\opencode\skills\living-stage-author`）；项目内也可放 `.opencode/skills/`。
- Claude Code：复制到 `~/.claude/skills/living-stage-author`（或项目 `.claude/skills/`）。
- 其他支持 Agent Skills（`SKILL.md` + `name` / `description` frontmatter）的宿主按各自的 skills 目录放置即可。

Skill 中同时写了 MCP 优先与 CLI 兜底两种调用方式；未安装 MCP 配置时 Agent 仍可完成完整流程。

## 端到端使用（给用户 / Agent）

1. 启动幕间：在幕间目录 `npm start`（默认 `http://127.0.0.1:4173`）。
2. 确认 Agent 会话已加载 `living-stage-author` Skill 与（可选）`living-stage` MCP。
3. 对 Agent 说：“给幕间写一个两章的海港悬疑沉浸剧本，我做归乡的调查者。”
4. Agent 会按 Skill 流程：定边界 → 写 Authoring Draft JSON → `living_stage_validate_draft` 循环修正 → `living_stage_import_draft` → 报告 `scriptId`。
5. 打开幕间首页即可看到新剧本并进入第一场。

## 测试

- `tests/mx-authoring.test.mts`：示例校验 / 预览 / 错误与默认值 / HTTP 校验与导入全量状态断言 / 幂等与 422 不落库 / `.lspkg` 往返保留 `authoring`。
- `tests/mx-mcp.test.mts`：JSON-RPC 协议分发、离线工具、服务未启动提示、真实本地服务上的 health / import / 幂等 / list / get。

## 后续可选扩展（未做）

- MCP 增加“更新已有剧本 / 增量 patch”和“删除导入版本”工具（需配合用户确认，当前刻意不做以免误删）。
- Authoring Draft 支持封面 / 头像 / 场景背景资产（目前导入后在编辑器设置）。
- 把 MCP 直接内嵌为幕间服务器上的 Streamable HTTP 端点，省去一层 stdio 进程。
- 提供一键安装 Skill / 写入各客户端 MCP 配置的 `npm run author:install` 脚本。
