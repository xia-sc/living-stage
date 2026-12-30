# ST 来源重合审计记录（2026-12-29）

> 更新说明：本记录是 M0（2026-12-29）阶段的历史快照，其中文件数、行号、计数与 README 描述已过时；最新来源审计见 `docs/audit/2026-12-30-st-overlap.md`。以下原文保留作历史对照（绝对路径已替换为占位符）。

## 结论

**未发现任何直接复用 SillyTavern（AGPL-3.0）代码、图片或文案的内容。** 当前 `living-stage` 全部源码、测试、脚本、文档均为本项目原创。M0 当时的 README 对外描述已改为中性措辞（「本地运行、数据自持，可导入通用 CCv3 角色卡」）；后续 README 再次以 SillyTavern / ST 作功能类比（属事实性提及，不构成复用其表达），当前状态以最新审计记录为准。

## 被审计对象

- 本仓库：`<living-stage 仓库>`，提交 `d35e8b8`（M0 骨架）及之后的文档改动；共 22 个文本文件（ts/mts/json/md，含设计文档与规矩文件）。无任何图片、字体、zip 等二进制素材入库。
- 对照仓库：`<SillyTavern 仓库路径>`（版本 1.20.2，`LICENSE` 为 AGPLv3，`package.json` 的 `license` 字段为 `AGPL-3.0`）。
- 审计范围：`SillyTavern/public/scripts` 与 `SillyTavern/src` 下 529 个 js/ts/json/md 文件；忽略 `.git`、`node_modules` 等。

## 方法

1. **关键词扫描**：在 `living-stage` 内 `git grep -i` 搜索 ST 标识符与专有名词：`SillyTavern`、`lorebook`、`character_book`、`first_mes`、`mes_example`、`world_info`、`chara_card`、`V2/V3`、`AGPL`、`酒馆`、`tavern`、`common/`、`public/scripts`。
2. **逐行长片段比对**：两侧文本按行归一化（去空白、>25 字符），统计本仓库长行中与 ST 源码精确相同的行。
3. **token n-gram 比对**：两侧按非标识符切词，取 12-gram，统计本仓库 n-gram 在 ST 源码 1573016 个 n-gram 中的命中。
4. **人工逐文件复读**：engine（types/state/validate/context）、server（db/repo/llm/engine）、测试与验收脚本的全部内容。
5. **素材检查**：`git ls-files` 与目录扫描确认仓库无 png/jpg/svg/字体/zip 等来自 ST 的资源；无 `preset`/`角色卡示例`/`世界书` 文本。

## 结果

| 项目 | 结果 |
| --- | --- |
| 逐行长行命中 | **0 / 1310**（M0 当时实测；最新见 2026-12-30 记录） |
| token 12-gram 命中 | **0 / 11978**（M0 当时实测；最新见 2026-12-30 记录） |
| `SillyTavern` 在 README 出现 | M0 当时 2 处：`README.md:11`、`README.md:31`（现以最新审计记录为准） |
| `CCv3` 出现 | M0 当时 `README.md:3` 与 `README.md:71`，公开规范名；`V3` 单独出现 0 处（行号已过期） |
| `SillyTavern` 在 AGENTS.md / docs 出现 | 用于界定版权红线与审计对象，属必要的规则/事实引用，不算复用其表达性内容 |
| `lorebook` / `character_book` / `first_mes` / `mes_example` / `world_info` / `chara` | 0 处 |
| `AGPL` / `酒馆` | 0 处（本审计报告写入前） |
| ST 来源图片、字体、图标、zip | 0 |
| ST 提示词/文案原文 | 0 |

> 说明：M0 中 `context.ts` 的 token 估算函数 `estimateTokens` 是此前在 `dsh-cc-studio`（本机自有仓库）中形成的通用写法（CJK 按 1 字 1 token、其余按 4 字符 1 token），不来自 SillyTavern；ST 的 token 计数使用第三方 tokenizer 库。`llm.ts` 中的提示词（「你是场记……」「只输出 JSON……」等）为首版新写，未对照 ST 预设/提示词文本。

## 判定

符合新增规矩：**只借鉴抽象设计理念/功能逻辑/算法思想/产品思路，不直接复用 ST 代码、图片、文案。** 无需清理。

## 需注意的事项（面向后续开发）

- M1 导入 ST CCv3 角色卡/世界书 JSON 时，只依据公开规范独立写解析，不复制 ST 仓库的解析器、常量表或示例文件。
- 若后续决定复制任何 ST 代码（即使只有函数级），需重新评估 AGPL-3.0 的传染性并取得用户明确同意；当前不做。
- 来源审计已固化为 `npm run audit:source -- <SillyTavern 路径>`（`scripts/audit-source.mts`，输出 JSON，有命中则退出码 1）；以后每次大段引入文本/逻辑后重跑并记录到本目录。当前脚本为启发式（长行 + token n-gram），不能证明思想层面的独立创作，只用于发现逐字/近逐字复用。
