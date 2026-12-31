# ST 来源重合审计记录（2026-12-31 · Authoring Draft 提交前）

- **日期**：2026-12-31
- **工具**：`scripts/audit-source.mts`（只读本仓库与外部 ST 仓库，不写文件）
- **命令**：`npm run audit:source -- E:\git\SillyTavern`（退出码 1 = 有命中，已逐条说明；本机路径不出现在记录中）
- **被审计对象**：当前工作树（`f0ddda4` + 未提交的 Authoring Draft v1 / Skill / MCP / CLI 改动与文档更新）
- **对照仓库范围**：ST 的 `default/`、`public/scripts`、`public/locales`、`public/css`、`public/lib`、`src`、`tests`

## 扫描范围与统计

| 项目 | 结果 |
| --- | --- |
| 本仓库文本文件 | 110（排除锁文件与 `docs/audit/`） |
| ST 文件 | 870（7 个目录） |
| 单文件上限 / 跳过 | 2MB；跳过 2 个超大文件（ST），二进制跳过 0 |
| 逐行长行命中 | 6 |
| token 12-gram 基数 | 本仓库 245088 / ST 1465385 |
| token 12-gram 命中 | 10 |
| 本仓库媒体文件 | 无（`mediaFilesInOurRepo: []`） |

## 新改动命中情况

- 本次新增 / 修改的 Authoring 相关文件（`packages/engine/src/authoring.ts`、`packages/server/src/authoring.ts`、`packages/mcp/src/*`、`scripts/living-stage-author.mts`、`scripts/author-install.mts`、`skills/living-stage-author/`、`docs/AUTHORING.md`、`tests/mx-authoring.test.mts`、`tests/mx-mcp.test.mts`、`tests/mx-install.test.mts`，含 2026-12-31 的图片资产 / 更新删除 / HTTP MCP / 安装器扩展）逐行命中 0、token n-gram 命中 0。
- 逐行命中 6 处均在既有文件中：
  - `design-system/living-stage/MASTER.md`：`backdrop-filter: blur(4px);`（通用 CSS 声明）
  - `packages/server/src/llm.ts`：`const { done, value } = await reader.read();`（Web Streams 标准解构）
  - `packages/server/src/workshop.ts`：`for (let i = 0; i < 2; i++) {` × 3（通用循环样板；M4-弧光提交新增，非本次改动）
  - `packages/web/vite.config.ts`：`export default defineConfig({`（Vite 标准入口）
- token 12-gram 命中 10 处与 `docs/audit/2026-12-30-st-overlap.md` 基线相同（通用 Flex 居中声明 3 处、OpenAI 兼容 mock 响应样板 7 处），均为通用语言 / 框架 / 协议样板。

## 结论

- 本次外部 Agent 写剧本改动（Authoring Draft v1 / Skill / MCP / CLI / 文档 / 测试）未发现对 SillyTavern 源码、提示词、界面文案、示例卡、示例世界书、图片或字体的实质性复用；已有命中均为通用写法，**不需要重写**。
- 结果只代表本次工作树；后续大段引入文本 / 逻辑后需重跑并追加记录。
