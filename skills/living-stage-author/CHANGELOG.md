# living-stage-author Skill 版本记录

版本号写在 `SKILL.md` frontmatter 的 `version` 字段；幕间安装器会对比本机客户端已安装版本并在设置 → 外部 Agent 提示「需更新」。

## 1.1.1 — 2026-12-31

- 修正更新限制说明：作者开场回合（`opening` 导入的第一回合）不算真实游玩回合，**不会阻塞** `living_stage_update_imported_script`；只有真实回合 / 事件 / 额外分支才拒绝更新。`living_stage_get_script` 新增 `canUpdateImportedScript` / `realTurnsCount` / `authoredOpeningTurns` / `branchesCount` 方便 Agent 判断。
- 无 schema / 起草兼容变更；迁移：无需任何操作，更新 Skill 后重启 Agent 会话即可。

## 1.1.0 — 2026-12-31

- 新增 Authoring Draft v1 顶层可选 `opening[]`：为第一场写作者开场（`narration` / `action` / `dialogue`，≤12 块、每块 ≤2000 字）；对白 `characterRef` 必须在第一场 `cast` 且不能是 `playerCharacterRef`。
- 引导：SKILL.md、`references/authoring-draft.md`、`references/craft.md`、`examples/example-draft.json`、MCP guide 均要求 / 推荐写第一场开场，并说明不写时的界面兜底（AI 写开场 / 自己写第一句）。
- 导入行为：带 `opening` 的草案导入后成为第一场第一回合（「作者开场」，可编辑 / 生成备选，无状态事件）；无 `opening` 仍为 0 回合；更新导入剧本可重建开场（真实回合 / 事件 / 分支仍拒绝更新）。
- 迁移方法（1.0 → 1.1）：无破坏性变更，旧草案可直接继续校验 / 导入。想用作者开场：给顶层加 `opening` 后运行 `validate` / `import`；已导入且尚无真实游玩的剧本可用 `update_imported_script --confirm` 更新，其余请用新 `draftId` 导入新版本。
- 更新安装：幕间「设置 → 外部 Agent → 安装 / 更新 Skill 与 MCP 配置」，或 `npm run author:install -- --skills-only`；更新后重启 Agent 会话。

## 1.0.0 — 初始版本

- Authoring Draft v1（章 / 场 / 人物 / 设定 / 线索 / 事实知识分布 / 图片资产）、MCP 工具、CLI、校验 / 预览 / 导入 / 导入剧本更新与删除。
