---
name: living-stage-author
version: 1.2.0
description: "Write complete playable scripts for 幕间 (Living Stage), the local AI interactive-narrative app: design chapters, scenes, characters, hidden truth and knowledge distribution as an Authoring Draft (version 1), validate it, and import it directly into 幕间 via MCP tools or the bundled CLI. Use when the user asks to 给幕间写剧本 / 写一个幕间剧本 / 为幕间创作或导入剧本 / create a Living Stage script / 生成可玩的互动叙事剧本 / 把故事做成幕间剧本。"
---

# 幕间剧本作者（Living Stage Author）

你负责把用户的一个想法（或已有大纲 / 设定）写成一本**可直接在幕间里游玩**的剧本，并导入幕间。
幕间的玩法是：**章 → 场 → 舞台演出**；章场是给主演出模型看的「场次卡」，不是写死对白的线性小说。
你只需要交付一个 **Authoring Draft（v1）JSON**；校验通过后一次导入，幕间会生成内部 id、初始状态、事件零记录的新剧本。你可以在草案顶层写 `opening`，把第一场的开场也交给幕间直接呈现（导入后成为第一回合，玩家可编辑；不写时玩家可在界面点「AI 写开场」或自己写第一句）。

开始前先读：
- `references/authoring-draft.md`（完整字段表、默认值、校验规则、常见错误）
- `references/craft.md`（怎样写出好玩、可演、不泄底的幕间剧本）
- `examples/example-draft.json`（一份可通过校验的完整示例，建议先看结构）

## 工具：MCP 优先，CLI 兜底

**如果当前会话有幕间 MCP 工具，优先使用它们：**
- `living_stage_authoring_guide` — 取精简 schema（没有本地文档时看这个）
- `living_stage_validate_draft` — 离线校验草案，返回 `ok / errors / warnings / summary / preview / userPlaceholder`（不写库）；可选 `personaName` / `autoPlayerCharacter` 预览 `{{USER}}` 替换后的结果
- `living_stage_preview_draft` — 输出作者侧 Markdown 预览（人物表 / 章场 / 事实知识分布）；可选 `personaName` / `autoPlayerCharacter`
- `living_stage_import_draft` — 校验并事务导入幕间（按 `draftId` 幂等）
- `living_stage_update_imported_script` — 用新草案整体更新一个 Authoring 导入剧本（同 ref 保留 id；仅尚无**真实游玩回合** / 事件 / 额外分支时允许；作者开场回合不算真实回合，会随草案重建）。**破坏性操作：必须先向用户说明并获得明确同意，再传 `confirm: true`**
- `living_stage_delete_imported_script` — 删除一个 Authoring 导入剧本（不可恢复；仅限 Authoring 导入剧本）。**破坏性操作：必须先向用户说明并获得明确同意，再传 `confirm: true`**
- `living_stage_get_persona` — 只读返回用户档案（人物预设：`name` / `personality` / `background` / `address` / `pronouns` / `catchphrase` / `petPeeves` / `playPreferences` / `autoPlayerCharacter` 开关）与 `missingFields`；写含 `{{USER}}` 的剧本前先调用，信息不全先问用户
- `living_stage_health` / `living_stage_list_scripts` / `living_stage_get_script` — 检查服务、核对已有剧本与导入结果

**没有 MCP 工具时，在幕间仓库根目录用 CLI（同一套校验器与导入接口）：**
```bash
node scripts/living-stage-author.mts validate <draft.json>
node scripts/living-stage-author.mts preview <draft.json>
node scripts/living-stage-author.mts import <draft.json> [--url http://127.0.0.1:4173]
node scripts/living-stage-author.mts update <scriptId> <draft.json> --confirm [--url http://127.0.0.1:4173]
node scripts/living-stage-author.mts delete <scriptId> --confirm [--url http://127.0.0.1:4173]
node scripts/living-stage-author.mts guide
```
（若不确定仓库路径，先找包含 `packages/server/src/server.ts` 的幕间目录；`npm run author:install` 可一键安装 Skill 并写入 opencode / claude / cursor 的 MCP 配置，MCP 可直接连幕间内嵌的 `http://127.0.0.1:4173/mcp` 端点；详见仓库 `docs/AUTHORING.md`。）

**导入需要幕间本地服务运行中**（默认 `http://127.0.0.1:4173`；`npm start` 启动）。
先用 `living_stage_health` / `curl http://127.0.0.1:4173/api/health` 检查；未启动时请用户启动幕间，或在用户允许下在幕间目录后台运行 `npm start`。不要把密钥写进草案或日志。

## 工作流程

1. **定边界（最多问 1–3 个关键问题，其余用合理默认并说明）**
   - 想写什么（题材 / 一句话点子 / 已有设定）。
   - 篇幅：默认短篇 1 章 3 场；可做 2–6 场或 2–3 章。
   - 类型：默认 `mode: "director"`（导演剧本）；如果用户想要「代入某个角色玩」，用 `"immersive"` 并设 `playerCharacterRef`（该角色必须在第一场 `cast` 中，且建议初始不知道核心真相）。
   - 如用户想法里有 `{{USER}}`，先读 `living_stage_get_persona` 并按下面「`{{USER}}` 与人物预设」处理；信息不全先和用户商量。
   - 如用户没指定，自行决定标题、基调、语言（跟随用户语言）与内容尺度，并在交付时一句话说明。

### `{{USER}}` 与人物预设（重要）

- 用户档案（persona）字段：`name`（替换后的角色名，≤20 字符）、`personality`、`background`、`address`、`pronouns`、`catchphrase`、`petPeeves`、`playPreferences`，以及默认开关 `autoPlayerCharacter`（默认关：出现 `{{USER}}` 时是否默认设为我的角色）。
- 用户提到「有一个 `{{USER}}` 的角色」或想法里有 `{{USER}}`：
  1. 先调 `living_stage_get_persona`。`name` 为空先问用户名字（或请用户到幕间 设置 → 用户档案 填写），不要编造；`personality` / `background` 等缺失就列出缺失项问用户，用户不补充再用合理默认并说明。
  2. 草案中该人物 `name` 写 `{{USER}}`（文本里也可写 `{{USER}}`），导入 / 更新时按当时档案名字替换并固定；不要写在 ref / draftId / 字段名里（会被校验拒绝）。替换后名字最多 20 字符，不能与其他人物重名。
  3. 该人物是主要人物（建议 `tier: "lead"`），`profile.personality` / `speechStyle` / `description` 参考档案字段；**对 ta 隐瞒隐藏真相**：不要让 ta 出现在受限事实的 `knownByRefs`，不要向 ta 泄底（程序仅给 warning，不静默修改）。
  4. 是否设为「我的角色」问用户：用户要 → 草案显式 `playerCharacterRef` 指向该人物；用户不要 → 写 `userCharacterAsPlayer: false`；未表态则省略（跟随用户档案开关，默认关）。`mode` 不自动变，用户要代入玩再设 `immersive`。该人物不在第一场 cast 时导入会自动加入并 warning。
  5. 校验 / 预览可用 `living_stage_validate_draft` / `living_stage_preview_draft` 的可选 `personaName` / `autoPlayerCharacter` 预览替换效果；实际替换在导入 / 更新时进行。

2. **构思成「可演的剧本」而不是小说**
   - 写清 `premise`（一句话前提）与 `intro`（公开 Markdown 介绍，**不得剧透隐藏真相**）。
   - 用 `references/craft.md` 的清单设计：序幕钩子 → 调查 / 冲突 → 转折 → 收束；每场有可观察的 `goal`、`entryCondition`、`exitCondition`。
   - 为第一场写顶层 `opening`（强烈推荐）：2–6 块 `narration` / `action` / `dialogue` 舞台块，建立时间地点氛围、让在场角色自然登场或开口，并留一个玩家能回应的钩子。对白 `characterRef` 必须在第一场 `cast` 中且不能是 `playerCharacterRef`；不要替玩家角色说话 / 做决定，不要一次揭底。
   - 人物 4 级：`lead` / `recurring` / `arc` / `bit`；每场 `cast` 写真正在场互动的人（建议 2–4 人），背景人群放 `ensemble`（字符串数组，不是人物）。
   - 知识分层：`facts[].knownByRefs` 控制谁知道什么——省略/null = 公开事实（所有人物初始知道）；`["ref"]` = 仅这些人知道；`[]` = 无人知道（隐藏真相）。**不要把隐藏真相写进 `intro` 或公开简介**；作者侧秘密写进人物 `profile.privateNotes` 或顶层 `notes`。
   - 用 `threads`（未结线索）、`lore`（按关键词 / 常驻注入的设定）、`locations`（带 `exits` 的地点）把世界搭起来。
   - 可选图片资产（直接用内嵌 base64 data URL：png/jpeg/webp/gif，单张解码后 ≤2MB；不支持外链 / 文件路径）：顶层 `cover` 封面、人物 `avatar` 头像、章 / 场 `background`（也可用内置预设 `preset:fog` / `preset:rain` / `preset:ember` / `preset:snow`）、场次 `ambient`（`fog` / `rain` / `drone`）。用户没提供图片时不要硬编图片；可用预设背景或省略。

3. **写草案文件**
   - 存成工作区里的 JSON 文件（如 `drafts/<slug>.json` 或用户指定位置）；`draftId` 用稳定唯一值（如 `<slug>-v1`）。重复导入同一 `draftId` 会幂等返回已有剧本，不会创建第二份。
   - 所有对象**只使用 schema 允许的字段**（多写未知字段会被拒绝）；引用一律用你自定的 `ref`（不用内部 id，不要写 `turns` / `events`；唯一例外是顶层 `opening` 开场舞台块数组）。
   - 完整结构见 `references/authoring-draft.md` 与 `examples/example-draft.json`。

4. **校验 → 修正 → 预览（循环到 `ok: true`）**
   - 调 `living_stage_validate_draft`（或 CLI `validate`）。
   - 逐条修完 `errors`；`warnings` 是提醒（例如隐藏事实初始无人知道、第一场 cast 含归档 / 昏迷人物、人物未出现在任何场次），逐条判断：合理则保留并在交付时说明，不合理就改。
   - 看 `preview`（或 `preview` 工具）复核：人物名 / 身份、每场在场者、事实由谁知道是否与你的设计一致。

5. **导入并验证**
   - 调 `living_stage_import_draft`（或 CLI `import`）。成功返回 `scriptId`、`firstChapterId`、`firstSceneId`、计数（含 `openingBlocks` 开场块数）、`warnings`；`status: 201, created: true` 表示新建；`status: 200, created: false` 表示同 `draftId` 已存在（幂等命中）。
   - 可选用 `living_stage_list_scripts` / `living_stage_get_script` 核对导入结果。
   - 若导入后发现要改：**先问用户是否允许更新 / 删除**。只有由 Authoring Draft 导入、且尚无**真实游玩回合** / 事件 / 额外分支的剧本可用 `living_stage_update_imported_script`（或 CLI `update --confirm`）整体更新（同 ref 保留 id，草案里省略的实体会被移除）。`opening` 生成的作者开场回合会自动随新草案重建，**不算真实游玩回合，不会阻塞更新**；`living_stage_get_script` 返回 `canUpdateImportedScript` / `realTurnsCount` / `authoredOpeningTurns` / `eventsCount` / `branchesCount` 可直接判断。删除用 `living_stage_delete_imported_script`（需用户确认，不可恢复）。没有用户明确同意时不要调用更新 / 删除。已有真实演出的剧本不要删除，改用新 `draftId` 再导入一版并告知用户新旧 `scriptId`，由用户决定保留哪份。

6. **交付**
   - 告诉用户：标题、模式（导演 / 沉浸）、我的角色（如有）、章场人物计数、导入得到的 `scriptId`、草案文件路径、尚未消除的 warnings。
   - 提示用户打开幕间首页即可看到新剧本并进入第一场；若写了 `opening`，进入第一场会直接看到作者开场（可点「编辑正文」修改）；若没写，也可以点「AI 写开场」或自己写第一句。
   - 不要声称运行了未运行的命令或真实 LLM 演出；只报告实际校验 / 导入结果。

## 版本与升级

- 当前 Skill 版本：**1.2.0**（变更与迁移见本目录 `CHANGELOG.md`）。
- 如果用户说「Skill 需更新 / 旧版」，或你在幕间「设置 → 外部 Agent」看到某个客户端 Skill 处于「需更新」：让用户点「安装 / 更新 Skill 与 MCP 配置」，或在幕间仓库运行 `npm run author:install -- --skills-only`（可加 `--clients opencode,claude,dsh,magpie`），然后重启 Agent 会话。MCP guide 由幕间服务提供，更新代码后需重启 `npm start`。
- 迁移：1.0 → 1.1 / 1.1.1 / 1.2.0 无破坏性变更。已有草案无需改动即可继续校验 / 导入；新版新增 `{{USER}}` 占位符、`userCharacterAsPlayer`、`living_stage_get_persona` 与校验 / 预览的可选 `personaName` / `autoPlayerCharacter`。想补作者开场就加顶层 `opening[]` 并（如需已导入剧本）用 `living_stage_update_imported_script` 更新（须用户确认；作者开场回合不算真实游玩回合，可更新）。

## 硬性约束

- `{{USER}}`：只作为人物名 / 展示文本占位符，导入 / 更新时替换为用户档案名字；`ref` / `draftId` / 字段名不替换且会被拒绝；替换后名字 ≤20 字符且不可与其他人物重名。信息不全先问用户。
- `{{USER}}` 人物是主要人物但对 ta 隐瞒隐藏真相（不要让其初始 knows 含受限事实）；是否设为我的角色由用户选择（`playerCharacterRef` 或 `userCharacterAsPlayer`）。

- 版权：不要复制或模仿受版权保护的现成作品角色 / 文本；用户的原创设定与公开传说 / 类型惯例可以。
- 不写内部 id、回合、状态变更事件或数据库操作；只通过 Authoring Draft、校验工具与导入工具工作（`opening` 是允许的作者开场舞台块，导入时由幕间生成第一回合，不计为篡改回合历史）。
- 每个场次 `cast` 至少 1 位人物；所有引用（地点 / 人物 / 线索 / 事实 / 章 / 场 / 出口）必须存在且 ref 在各自集合内唯一。
- `mode: "immersive"` 必须有 `playerCharacterRef`，且它必须在第一场 `cast` 中；导演剧本也可设置我的角色，但同样需在第一场在场。
- 内容尺度保持用户要求；默认适合一般玩家（可参考工坊的 teen 尺度，不写露骨性内容与极端血腥）。
- 人物 `initial` 状态 / 关系 / 携带 / 目标 / 事实 `knownByRefs` 都在导入时一次性落成初始状态；后续由幕间演出推进，不在草案里写剧情事件（`opening` 只写开场情境，不写状态变化 / 事件）。
