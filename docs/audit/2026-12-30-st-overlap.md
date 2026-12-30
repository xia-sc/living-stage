# ST 来源重合审计记录（2026-12-30 · 审计修复后）

- **日期**：2026-12-30
- **工具**：`scripts/audit-source.mts`（扩展扫描范围后的版本；只读本仓库与外部 ST 仓库，不写文件）
- **命令**：`npm run audit:source -- <SillyTavern 仓库路径>`（实跑外部只读 ST 仓库；退出码 1 = 有命中，已在下方逐条说明）
- **被审计对象**：当前工作树（HEAD `cadb6c6` + 2026-12-30 审计修复改动，未提交）
- **对照仓库范围**：ST 的 `default/`、`public/scripts`、`public/locales`、`public/css`、`public/lib`、`src`、`tests`

## 扫描范围与统计

| 项目 | 结果 |
| --- | --- |
| 本仓库文本文件 | 84（排除锁文件与 `docs/audit/`） |
| ST 文件 | 870（7 个目录） |
| 单文件上限 / 跳过 | 2MB；跳过 2 个超大文件（ST：`public/scripts/extensions/tts/lib/kokoro.web.js`、`src/tokenizers/llama3.json`）；二进制跳过 0 |
| 本仓库 / ST 长行数（归一化后 ≥25 字符） | 14675 / 121438 |
| 逐行长行命中 | **3** |
| token 12-gram 基数 | 本仓库 187560 / ST 1465385 |
| token 12-gram 命中 | **10** |
| 本仓库媒体文件 | 无（`mediaFilesInOurRepo: []`） |

## 命中逐条说明

### 逐行命中（3 处）

| 本仓库文件 | 命中文本 | ST 文件 | 说明 |
| --- | --- | --- | --- |
| `design-system/living-stage/MASTER.md` | `backdrop-filter: blur(4px);` | `public/css/backgrounds.css` | 单条 4px 模糊的通用 CSS 声明，常见写法，不构成表达性内容复用。 |
| `packages/server/src/llm.ts` | `const { done, value } = await reader.read();` | `public/scripts/custom-request.js` | Web Streams `reader.read()` 的标准解构语句，属语法惯用法。 |
| `packages/web/vite.config.ts` | `export default defineConfig({` | `tests/playwright.config.js` | Vite 配置文件的标准入口模板，通用脚手架写法。 |

### token 12-gram 命中（10 处）

- **3 处通用 Flex 居中声明**：`design flex flex direction column align items center justify content center gap`（`design/prototype/index.html` 1 处、`packages/web/src/styles.css` 2 处）↔ ST `public/css/loader.css`。属通用 CSS 布局样板，不是界面文案或独特视觉素材。
- **7 处 OpenAI 兼容 mock 响应样板**：`res.writeHead(200, {"Content-Type":"application/json"}); res.end(JSON.stringify({choices…}))` 的 n-gram 片段（`tests/audit-fix-core.test.mts` 4 处、`tests/m2-stream.test.mts` 3 处）↔ ST `tests/frontend/CustomProviders.e2e.js`。这是 Node `http` 构造 OpenAI 兼容响应的通用测试样板，`choices/message/content` 是公开兼容接口的字段名；测试为本项目独立编写，仅依赖公开接口结构，不涉及 ST 的提示词、界面文案、示例数据或代理逻辑。

## 结论

- **未发现对 SillyTavern 源码、提示词、界面文案、示例角色卡/世界书、图片或字体的实质性复用。** 全部命中均为通用语言/框架/协议样板，已逐条说明，**不需要重写**。
- 与 M0 记录（`docs/audit/2026-12-29-st-overlap.md`）相比：扫描目录由 2 个扩展到 7 个（新增 ST `default/` 示例与预设、`public/locales`、`public/css`、`public/lib`、`tests/`）；旧记录的 22 文件 / 1310 行 / 11978 n-gram 等数字与 README 行号已过期，旧记录已加历史说明并去掉本机绝对路径。
- 本次改动以自有提示词/文案/测试为主；来源审计逐条核对后确认新增长片段无实质命中。

## 局限

- 工具为启发式（长行精确匹配 + token 12-gram 精确匹配），不能证明思想/算法层面的独立创作；对改写、变量重命名、跨文件拆分、语义相似无效。
- 跳过 2 个大于 2MB 的 ST 文件；未逐文件人工比对 ST 全部内容；未扫描 ST 的二进制示例资产；本仓库媒体文件检查为 `mediaFilesInOurRepo: []`。
- 结果只代表本次工作树；后续大段引入文本/逻辑后需重跑并追加记录。
