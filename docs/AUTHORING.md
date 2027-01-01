# 外部 Agent 写剧本：Authoring Draft + Skill + MCP

> 语言 / Language: **中文** · [English](AUTHORING.en.md)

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
              │ (stdio 或将   │     │ scripts/living-stage-author.mts │
              │ MCP 内嵌 /mcp) │     └─────┬──────────────┘
              └────────┬───────┘           │
                       │ HTTP JSON API     │
                    ┌──▼───────────────────▼──┐
                    │ 幕间 server              │
                    │ POST /api/authoring/validate       │
                    │ POST /api/authoring/import  │ → repo.createScript 单事务（0 事件；opening 可带 1 个作者开场回合）
                    │ POST /api/authoring/update  │ → 仅无真实游玩回合 / 事件 / 额外分支时原地更新（作者开场可重建）
                    │ POST /api/authoring/delete  │ → 仅 Authoring 导入剧本（需确认）
                    │ POST /mcp                   │ → 内嵌 MCP Streamable HTTP（无状态）
                    └─────────────────────────┘
```

- **Skill 负责“写得好”**：教 Agent 幕间的章 / 场 / 人物表 / 知识分布 / 隐藏真相 / 场次卡设计，以及校验–修正–导入的流程。Skill 源文件在 `skills/living-stage-author/`（`SKILL.md` + `references/authoring-draft.md` + `references/craft.md` + `examples/example-draft.json` + `CHANGELOG.md`）；`SKILL.md` frontmatter 带 `version`，幕间「设置 → 外部 Agent」会显示已安装版本并对旧版提示更新，迁移见 Skill `CHANGELOG.md`（1.0 → 1.1 旧草案无需迁移）。
- **MCP 负责“写得对、导得进”**：把校验 / 预览 / 导入 / 更新 / 删除 / 查剧本暴露成有 schema 的工具，Agent 不必手拼 curl 或猜字段。
- **CLI 是可移植兜底**：与 MCP 共用同一个 client 和校验器；没有 MCP 支持的宿主（只要能跑命令）照样走完整流程。
- **Authoring Draft v1** 是 Agent 写的唯一产物：ref 化、无内部 id、无事件 / 回合（可选顶层 `opening` 由幕间导入为作者开场第一回合）；导入时由 server 翻译成内部 id 并一次性写入，失败不产生半成品，重复导入按 `draftId` 幂等。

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

- `version: 1`、`draftId`（幂等键）、`title`、`premise`、`intro`、`mode`、`playerCharacterRef`、`userCharacterAsPlayer`、`tags`、`style`、`narratorTone`、`rules`、`notes`。
- `{{USER}}` 占位符：文本字段与人物 `name` 可写 `{{USER}}`，导入 / 更新时用用户档案（persona）的 `name` 替换并固定（≤20 字符、不可与其他人物重名）；`ref` / `draftId` / 字段名不替换且校验拒绝。名字恰为 `{{USER}}` 的人物是主要人物（建议 lead），须对 ta 隐瞒隐藏真相（不得进入受限事实 `knownByRefs`；程序 warning 不静默改）；不在第一场 `cast` 时自动加入并 warning。是否设为我的角色：显式 `playerCharacterRef` > `userCharacterAsPlayer` > 用户档案 `autoPlayerCharacter` 开关（默认关）；`mode` 不自动变。
- MCP 新增 `living_stage_get_persona`（返回 persona 全部字段及 `configured / hasName / missingFields`）；`living_stage_validate_draft` / `preview_draft` 可选 `personaName` / `autoPlayerCharacter` 预览替换结果；导入 / 更新结果带 `userPlaceholder` 摘要。
- `locations[]`（含 `exits`）、`chapters[].scenes[]`（场次卡：`locationRef` / `time` / `mood` / `goal` / `entryCondition` / `exitCondition` / `cast` / `ensemble`）。
- `characters[]`：四级 `tier`、`scope` / `scopeRef`、`lifecycle`、`aliases`、`purpose`、自由 `profile`（约定含 `role` / `description` / `personality` / `speechStyle` / `privateNotes`）、`relatedThreadRefs`、`initial`（`aliveStatus` / `locationRef` / `mood` / `goals` / `conditions` / `inventory` / `relationships`）。
- `opening[]`（可选、推荐）：第一场开场舞台块（`narration` / `action` / `dialogue`，≤12 块、每块 ≤2000 字）；对白 `characterRef` 必须在第一场 `cast` 中且不能是 `playerCharacterRef`，不替玩家角色发言。导入时作为第一场第一回合写入（无状态事件），带初始上下文 manifest，玩家可编辑 / 生成备选；不写时玩家可在界面点「AI 写开场」或自己写第一句。
- `lore[]`、`threads[]`、`facts[]`；事实的 `knownByRefs` 直接表达知识分布：省略 / `null` = 所有人物初始知道（公开），数组 = 仅列出人物知道，`[]` = 初始无人知道（隐藏真相）。人物初始 `knows` 由事实自动推导，避免两处不一致。
- **图片资产（可选）**：顶层 `cover`（首页封面）、`characters[].avatar`（头像）、`chapters[].background`（章幕背景）、`scenes[].background`（场头背景，`preset:<id>` 或 data URL）、`scenes[].ambient`（`"" | fog | rain | drone`）。图片只接受 png/jpeg/webp/gif 的 base64 data URL，单张解码后 ≤2MB（不支持 http 外链 / SVG / 本地路径）；与既有封面 / 头像 / 背景校验规则一致，导入后直接可见，也可继续在幕间编辑器修改。
- 所有引用使用 Agent 自定的 ASCII `ref`（各集合独立命名空间），导入时映射内部 id，并把 `ref → id` 映射记入 `ScriptMeta.authoring.refs`；不写内部 id、回合、事件、状态变更历史。
- 未知字段直接报错并可定位路径；错误返回 `路径: 原因`，便于 Agent 自动修正。warnings 不阻断（如隐藏事实初始无人知道、第一场 cast 含归档 / 昏迷人物、人物未出现在任何场次）。
- 默认值友好：`mode` 默认 `director`；`tier` 默认 `recurring`；`arc` / `bit` 的 `scopeRef` 缺省指向第一章 / 第一场；场次地点、人物初始位置缺省指向第一个地点 / 第一场地点；`facts[].certainty` 默认 `0.8`。
- 硬校验：每场 `cast` 至少 1 人；所有引用存在；沉浸剧本必须有 `playerCharacterRef` 且在第一场 `cast` 中；`scope=script` 不能带 `scopeRef`；关系不能指向自己；`profile` 不允许 `__proto__` / `constructor` / `prototype` 键；图片资产格式与大小校验。
- 除 `opening` 生成作者开场回合外，不包含回合 / 事件 / 摘要 / 工坊字段。

## 服务端接口

实现：`packages/engine/src/authoring.ts`（纯函数：`parseAuthoringDraft` / `validateAuthoringDraft` / `buildAuthoringPreview` / `materializeAuthoringDraft`）与 `packages/server/src/authoring.ts`（幂等 + 事务 + 更新 / 删除）。

含内嵌图片的 Authoring Draft JSON 请求体上限放宽到 **32MB**（默认 API 8MB）。

### `POST /api/authoring/validate`

Body：`{ "draft": <AuthoringDraft> }`。不写库。返回：

```json
{
  "ok": true,
  "errors": [],
  "warnings": ["事实初始无人知道（knownByRefs 为空）：…"],
  "summary": { "mode": "immersive", "chapters": 1, "scenes": 3, "characters": 4, "locations": 3, "lore": 2, "threads": 3, "facts": 6, "publicFacts": 3, "hiddenFacts": 3, "openingBlocks": 3, "playerCharacterRef": "lin", "playerCharacter": "林砚" },
  "preview": "# 《…》\n…"
}
```

校验失败也返回 200，`ok: false` 且 `preview` 为空字符串；缺少 `draft` 字段返回 400。

### `POST /api/authoring/import`

Body：`{ "draft": <AuthoringDraft> }`。

- 校验失败 → 422（不写库）。
- 新 `draftId` → `201`，`{ scriptId, branchId, firstChapterId, firstSceneId, title, chapterCount, sceneCount, characterCount, locationCount, loreCount, threadCount, factCount, openingBlocks, created: true, warnings, userPlaceholder }`（`userPlaceholder` 为 `{{USER}}` 处理摘要：`used / name / replacedFields / userCharacterRef / boundPlayerCharacterRef / autoAddedToFirstScene`）。
- 草案含 `{{USER}}` 时按当前用户档案 `name` 替换（≤20 字符）；缺名字或重名 / 多个 `{{USER}}` 人物返回 422 不写库；我的角色优先级：显式 `playerCharacterRef` > `userCharacterAsPlayer` > 用户档案 `autoPlayerCharacter`（默认关）。
- 已有同 `draftId` 的剧本（`ScriptMeta.authoring.draftId`）→ `200`，返回已有剧本的结果与 `created: false`，不改动已有内容。
- 导入走 `repo.createScript` 单事务：meta（`source: "manual"`, `cover?`, `authoring: { version: 1, draftId, importedAt, notes?, refs }`）、全部人物初始状态（位置 / 情绪 / 目标 / 条件 / 物品 / 关系 / `knows` / 头像）、地点（含 `exits`）、章（含背景）、场（`order` 按全局顺序、背景与环境音）、设定（同步建 FTS 索引）、线索、事实；若草案有 `opening` 则写入第一场第一回合（`manifest.opening: true, authoredOpening: true`，带初始上下文，无事件；否则 0 回合），0 事件 1 条主线分支。`authoring` 元数据（含 `updatedAt` / `refs`）随 `.lspkg` 导出 / 导入往返保留（`package.ts` 的 `SCRIPT_FIELDS` 已加入 `authoring`）。

### `POST /api/authoring/update`

Body：`{ "scriptId": "…", "confirmed": true, "draft": <AuthoringDraft> }`。

- `confirmed` 必须严格为 `true`（未带 → 400），用于配合用户确认，避免 Agent 误覆盖。
- 只允许更新 `ScriptMeta.authoring` 存在的剧本（否则 400）；剧本不存在 → 404；校验失败 → 422；新 `draftId` 被其他剧本占用 → 409。
- 仅允许**尚无真实回合 / 事件 / 额外分支**（主线分支之外无分支）的剧本（`opening` 生成作者开场回合不算真实游玩回合，会随新草案重建；否则 409，请用新 `draftId` 导入新剧本）。
- 用新草案**整体替换**内容：同 `ref` 的实体保留原内部 id（依赖 `authoring.refs` 映射），新 `ref` 新建 id，草案中省略的实体会被移除；重建初始状态、主线基线状态与 seq 0 快照、FTS；保留原 `importedAt`，写 `updatedAt` 与新的 `refs`，`draftId` 更新为新草案的 `draftId`。
- 成功返回 `200`，与 import 相同计数（含 `openingBlocks`）+ `created: false, updated: true, warnings`。

### `POST /api/authoring/delete`

Body：`{ "scriptId": "…", "confirmed": true }`。

- `confirmed` 必须严格为 `true`（否则 400）。
- 只能删除 `ScriptMeta.authoring` 存在的剧本（非 Authoring 导入剧本 → 400，请用户在幕间界面删除）；不存在 → 404；同时清理该剧本的 autoRun 标记。
- 事务级联删除整本剧本及全部附属数据（同 `Repo.deleteScript`）；成功返回 `200 { ok: true, scriptId, title, draftId }`。不可恢复。

HTTP 写请求沿用既有本地安全边界：非浏览器客户端 `Content-Type: application/json`、Host 仅本机回环；MCP / CLI 用 `127.0.0.1` 直接调用，无需额外鉴权（与幕间现有本地 API 模型一致）。

## MCP server（stdio 与内嵌 Streamable HTTP）

位置：`packages/mcp/`（`@living-stage/mcp`）。Node ≥22 直接运行 `.ts`，**无第三方依赖**（最小 JSON-RPC 2.0 实现，支持 `initialize` / `notifications/initialized` / `ping` / `tools/list` / `tools/call`）。环境变量 `LIVING_STAGE_URL` 覆盖服务地址（默认 `http://127.0.0.1:4173`）。

| 工具 | 作用 | 是否写库 / 需要服务 |
| --- | --- | --- |
| `living_stage_authoring_guide` | 精简 schema、语义与规则 | 否 |
| `living_stage_validate_draft` | 离线校验草案，返回 `ok / errors / warnings / summary / preview` | 否 |
| `living_stage_preview_draft` | 作者侧 Markdown 预览 | 否 |
| `living_stage_import_draft` | 本地预检 → `POST /api/authoring/import` 事务导入（幂等） | 是，需要幕间运行 |
| `living_stage_update_imported_script` | 本地预检 → `POST /api/authoring/update` 整体更新导入剧本；`confirm: true` 前直接拒绝 | 是，需要幕间运行 |
| `living_stage_delete_imported_script` | `POST /api/authoring/delete` 删除 Authoring 导入剧本；`confirm: true` 前直接拒绝 | 是，需要幕间运行 |
| `living_stage_list_scripts` | 列出剧本（核对结果 / 查重名） | 否（只读服务） |
| `living_stage_get_script` | 读取剧本快照（省略回合 / 事件正文，只给计数） | 否（只读服务） |
| `living_stage_health` | 检查幕间服务在线 | 否（只读服务） |

更新 / 删除工具在参数 `confirm !== true` 时**本地直接返回错误说明，不发送任何 HTTP 请求**；服务端接口也再次要求 `confirmed: true`。工具说明要求 Agent 先向用户说明影响并获得明确同意，再传 `confirm: true`。

### 方式一：内嵌 Streamable HTTP 端点（推荐，免一层 stdio 进程）

幕间服务本身提供无状态 **Streamable HTTP** MCP 端点：`POST http://127.0.0.1:4173/mcp`。

- 接收单条或批量 JSON-RPC 2.0（`Content-Type: application/json`），直接复用与 stdio 相同的 `handleRpcMessage` / `TOOLS`；工具内部访问本服务时自动用当前 `Host` 作为 base URL。
- 仅通知的请求返回 `202` 空 body；普通请求返回 `200 application/json`（单条返回对象、批量返回数组）；`DELETE /mcp` 返回 `{ ok: true }`（无状态无会话）；`GET /mcp` 返回 `405`（不支持服务端推送流）。
- 与 `/api/*` 相同的本地安全边界：仅回环 Host、写请求同源 / `Content-Type: application/json`（非 JSON → 415）；请求体上限 32MB（支持内嵌图片草案）。

客户端配置示例：

OpenCode（`~/.config/opencode/opencode.json`，`mcp.servers` 结构与本机现有配置一致）：

```json
{
  "mcp": {
    "servers": {
      "living-stage": {
        "type": "remote",
        "url": "http://127.0.0.1:4173/mcp"
      }
    }
  }
}
```

Claude Code / 通用 `mcpServers`（`~/.claude.json` 或项目 `.mcp.json`）：

```json
{
  "mcpServers": {
    "living-stage": {
      "type": "http",
      "url": "http://127.0.0.1:4173/mcp"
    }
  }
}
```

Cursor（`~/.cursor/mcp.json` 或项目 `.cursor/mcp.json`）同样使用 `mcpServers.living-stage = { "type": "http", "url": "http://127.0.0.1:4173/mcp" }`。

DeepSeek Harness（dsh）与 magpie 由安装器单独处理（见下方一键安装 / 设置界面）：dsh 在各 `~/.dsh/profiles/*/cordis.patch.yml` 写入 `@deepseek-ai/dsh-mcp-client` 的 streamable-http / stdio 插入块；magpie 通过本机 `magpie` CLI 写入其 Library（`living-stage` MCP 服务器与 `living-stage-author` Skill）并同步到 agents。

### 方式二：stdio 进程

```bash
node packages/mcp/src/server.ts     # 或 npm run mcp
```

stdio 配置示例（路径改成你的幕间目录）：

```json
{
  "mcpServers": {
    "living-stage": {
      "command": "node",
      "args": ["<path-to-living-stage>/packages/mcp/src/server.ts"],
      "env": { "LIVING_STAGE_URL": "http://127.0.0.1:4173" }
    }
  }
}
```

OpenCode stdio 形态：`mcp.servers["living-stage"] = { "type": "local", "command": ["node", "<path-to-living-stage>/packages/mcp/src/server.ts"], "environment": { "LIVING_STAGE_URL": "http://127.0.0.1:4173" } }`。

## CLI（无 MCP 时）

```bash
node scripts/living-stage-author.mts validate <draft.json> [--json]
node scripts/living-stage-author.mts preview <draft.json>
node scripts/living-stage-author.mts import <draft.json> [--url http://127.0.0.1:4173]
node scripts/living-stage-author.mts update <scriptId> <draft.json> --confirm [--url http://127.0.0.1:4173]
node scripts/living-stage-author.mts delete <scriptId> --confirm [--url http://127.0.0.1:4173]
node scripts/living-stage-author.mts guide
```

`validate` / `preview` / `import` / `update` 共用 `packages/mcp/src/client.ts` 的本地校验与 HTTP 接口；文件参数支持 `-` 从 stdin 读取。`import` / `update` 前会先本地校验，校验失败不请求服务。`update` / `delete` 未带 `--confirm` 时直接拒绝并打印说明，不执行任何操作。

## 安装 Skill 与 MCP（一键 / 手动）

### 一键安装脚本 `npm run author:install`

实现：`packages/mcp/src/install.ts`（纯函数核心）+ `scripts/author-install.mts`（薄 CLI）。

```bash
npm run author:install
npm run author:install -- --clients opencode,claude --transport http --url http://127.0.0.1:4173
npm run author:install -- --scope project --transport stdio
npm run author:install -- --dry-run
```

- 默认（`--scope user`）把 `skills/living-stage-author/` 复制到对应客户端的 skills 目录并写入 MCP 配置：
  - OpenCode：`~/.config/opencode/opencode.json` → `mcp.servers.living-stage`；Skill 在 `~/.config/opencode/skills/living-stage-author`
  - Claude：`~/.claude.json` → `mcpServers.living-stage`；Skill 在 `~/.claude/skills/living-stage-author`
  - Cursor：`~/.cursor/mcp.json` → `mcpServers.living-stage`（Cursor 不使用 `SKILL.md`，Skill 项显示 skipped 并提示）
  - DeepSeek Harness（dsh）：Skill 在 `~/.dsh/skills/living-stage-author`；MCP 在 `~/.dsh/profiles/*/cordis.patch.yml` 追加由幕间管理的 `- insert:` 块（`@deepseek-ai/dsh-mcp-client`，`serverName: "living-stage"`，http 为 `streamable-http` + url，stdio 为 `node <server.ts>` + `LIVING_STAGE_URL`）；重复安装只保留一份管理块，保留原有其他内容
  - Magpie：通过本机 `magpie` CLI 操作 Library（先 `library skill take-over living-stage-author` 或覆盖 library skill 目录并 `library sync`；`library mcp show/rm/add living-stage <url|node server.ts> agents=dsh,opencode --local` + `library sync`；http 写 `url`，stdio 写 `command: node` / `args` / `env.LIVING_STAGE_URL`）；`magpie library.json` 的 MCP 条目与 `agents: ["dsh","opencode"]`、`local: true` 一致即视为已配置
- 默认 `--transport http` 写入内嵌端点 `http://127.0.0.1:4173/mcp`（OpenCode 为 `{ "type": "remote", "url": … }`；Claude / Cursor 为 `{ "type": "http", "url": … }`；dsh 为 `streamable-http`；magpie 为 `transport: "http"`）；`--transport stdio` 写入 `node <仓库>/packages/mcp/src/server.ts` 与 `LIVING_STAGE_URL`。
- `--scope project` 只作用于 OpenCode / Claude / Cursor（`.opencode/skills/`、`.claude/skills/`、`opencode.json`、`.mcp.json`、`.cursor/mcp.json`）；dsh / magpie 仅支持用户级（project scope 时动作标记 skipped）；`--clients` 限定客户端（`opencode,claude,cursor,dsh,magpie`）；`--skills-only` / `--mcp-only` 只做对应部分；`--dry-run` 只打印不写文件；`--home` / `--project` 覆盖目录（测试用）。
- 合并配置时保留原有其他字段与其他 MCP 服务；已存在且相同的条目报告 `unchanged`（幂等）；配置文件可含 JSONC 注释 / 尾随逗号（写入时规范化为标准 JSON）；原配置文件不是合法 JSON 时报错且**不修改**原文件。重启已打开的客户端会话后生效。

### 设置界面（幕间内 → 顶栏「设置 → 外部 Agent」）

同一套安装器已接入设置弹层：可查看 OpenCode / Claude Code / Cursor / DeepSeek Harness (dsh) / Magpie 的 Skill 与 MCP 配置状态（已安装 / 需更新 / 未安装 / 不适用；已配置 / 需更新 / 未配置 / 配置错误），勾选客户端、选择连接方式（HTTP 内嵌 `/mcp` 或 stdio）、点「安装 / 更新 Skill 与 MCP 配置」即写入；下方同时展示当前 MCP 端点、stdio 命令与 CLI 命令。dsh / magpie 仅支持用户级配置。

- `GET /api/authoring/install/status?transport=http|stdio&scope=user|project`：只读状态 + `mcpUrl` / `serverPath`（`createApp` 的 `AppOptions.authorHome / authorProjectRoot` 供测试注入临时目录）。
- `POST /api/authoring/install`：body `{ clients?, transport?, scope?, skillOnly?, mcpOnly? }`，baseUrl 取当前请求 Host；返回 `{ install, status }`。

### 手动安装 Skill

Skill 源目录：`skills/living-stage-author/`（`SKILL.md` 为入口，`references/` 与 `examples/` 随目录携带）。

- OpenCode（全局）：把整个目录复制 / 链接到 `~/.config/opencode/skills/living-stage-author`（Windows 为 `C:\Users\<你>\.config\opencode\skills\living-stage-author`）；项目内也可放 `.opencode/skills/`。
- Claude Code：复制到 `~/.claude/skills/living-stage-author`（或项目 `.claude/skills/`）。
- DeepSeek Harness（dsh）：复制到 `~/.dsh/skills/living-stage-author`；MCP 由安装器写入 `~/.dsh/profiles/*/cordis.patch.yml`。
- Magpie：使用 `magpie library` CLI 写入 Library（`living-stage` MCP 服务器与 `living-stage-author` Skill）并同步到 agents。
- 其他支持 Agent Skills（`SKILL.md` + `name` / `description` frontmatter）的宿主按各自的 skills 目录放置即可。

Skill 中同时写了 MCP 优先与 CLI 兜底两种调用方式；未安装 MCP 配置时 Agent 仍可完成完整流程。

## 端到端使用（给用户 / Agent）

1. 启动幕间：在幕间目录 `npm start`（默认 `http://127.0.0.1:4173`）。
2. 运行 `npm run author:install`（或手动安装），重启 Agent 会话让它加载 `living-stage-author` Skill 与 `living-stage` MCP。
3. 对 Agent 说：“给幕间写一个两章的海港悬疑沉浸剧本，我做归乡的调查者。”
4. Agent 会按 Skill 流程：定边界 → 写 Authoring Draft JSON → `living_stage_validate_draft` 循环修正 → `living_stage_import_draft` → 报告 `scriptId`。
5. 打开幕间首页即可看到新剧本并进入第一场。要修改尚未游玩的导入剧本，可让 Agent 修订草案后用 `living_stage_update_imported_script`（需你确认）；要删除可用 `living_stage_delete_imported_script`（需你确认）。

## 测试

- `tests/mx-authoring.test.mts`：示例校验 / 预览 / 错误与默认值 / 图片资产（封面 / 头像 / 背景 / 环境音）校验与落库 / HTTP 校验与导入全量状态断言 / 幂等与 422 不落库 / 增量更新（同 ref 保留 id、省略移除、新实体、确认门禁、有回合后 409）/ 删除（确认门禁、仅 Authoring 剧本）/ `.lspkg` 往返保留 `authoring` 与资产。
- `tests/mx-mcp.test.mts`：JSON-RPC 协议分发、离线工具、服务未启动提示、真实本地服务上的 health / import / 幂等 / list / get、更新 / 删除工具的确认门禁、内嵌 Streamable HTTP `/mcp` 端点（initialize / 通知 202 / tools / 批量 / 415 / 405 / DELETE）。
- `tests/mx-install.test.mts`：一键安装器（用户级默认三客户端、配置合并保留其他服务、幂等 unchanged、项目级 + stdio、dry-run、skills-only / mcp-only、非法 JSON 保护、dsh 管理块与状态 / 切换 transport、magpie Library 路径的模拟 CLI 测试、设置界面 API）。

## 边界与后续

- **已实现**：Authoring Draft v1 图片资产（封面 / 头像 / 章幕与场头背景 / 环境音；仅 base64 data URL ≤2MB 或内置背景预设，不接受外链 / SVG / 本地文件）；MCP / CLI / HTTP 的更新导入剧本（整体替换，仅无真实游玩回合 / 事件 / 额外分支时允许，作者开场可重建，同 ref 保留 id）与删除导入剧本（仅 Authoring 导入剧本），均需用户确认（`confirm: true` / `confirmed: true` / `--confirm`）；内嵌无状态 Streamable HTTP MCP 端点 `POST /mcp`；`npm run author:install` 与顶栏「设置 → 外部 Agent」Tab 一键安装 Skill 与 MCP 配置（opencode / claude / cursor / dsh / magpie）。
- **边界 / 未做**：更新不是字段级增量 patch——会按新草案重建初始实体，不保留用户在编辑器里对这些实体的后续改动；已有真实演出（真实游玩回合 / 事件 / 分支）的剧本不能更新 / 用该工具删除（只有作者开场回合时可以更新），请用新 `draftId` 导入新剧本并在幕间界面取舍。内嵌 `/mcp` 无状态（不提供 GET SSE 推送流 / 会话恢复），返回 JSON 而非 SSE 流。安装器支持 opencode / claude / cursor / dsh（DeepSeek Harness）/ magpie（通过本机 `magpie` CLI 操作其 Library）；dsh / magpie 仅用户级，其余支持 user / project 两种作用域。magpie 集成需要本机已安装 `magpie` 命令（未安装时写入会报错）。图片资产不读取本地文件路径；大图片会增大草案 JSON（请求体上限 32MB）。
