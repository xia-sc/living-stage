# 幕间 / Living Stage 路线图

> 更新：2026-12-30。当前：M0 已完成、M1 核心可玩闭环已施工并实测（真实 Magpie 链路 + Web 界面）；剩余收尾项见下。设计与规矩见 [DESIGN.md](docs/DESIGN.md) / [AGENTS.md](AGENTS.md)。

## 状态速览

| 阶段 | 一句话 | 状态 |
| --- | --- | --- |
| M0 骨架 | engine 纯函数 + SQLite 仓储 + 假 LLM 流水线 + 验收 | **已完成**（提交 `d35e8b8`） |
| M1 可玩闭环 | 舞台 UI + 真实模型网关 + 剧本管理 + CCv3 导入 | **施工中：核心闭环已跑通，收尾项待做** |
| M2 长程记忆 | 摘要/FTS 检索/压缩/回放/分支/导出 | 计划 |
| M3 生态与打磨 | PNG/CHARX、输出后处理、自动演出、严格知识模式 | 计划 |
| M4 后置 | 桌面壳、原生供应商、扩展、语音图像地图、联机 | 后置 |

范围门禁：每一阶段过不了验收不进入下一阶段；不把 M1 做成第二个 ST。

### M1 施工进展（2026-12-30）

已完成（实测）：
- [x] server：schema v3（人物表列/群像/settings 表）、Repo 扩展、`settings.ts`（stored > env > .env.local > 默认；密钥不回显；`/api/settings/model/test` 真实请求 Magpie `/models`）、`demo.ts` 演示种子（6 人物表、群像、3 设定、2 线索、3 事实 + 2 轮脚本化演示回合）、`server.ts` 原生 `node:http` HTTP API + SSE（status/result 事件）+ 静态托管 `packages/web/dist`。
- [x] HTTP API：`GET /api/health`、`GET /api/scripts`、`GET /api/scripts/:id`（完整快照）、`POST turns`（SSE/JSON）、`POST events/:seq/ops/:index/revert`、characters 新增/修改/提升/归档/召回、`POST ops` 用户状态操作、`GET/PUT /api/settings/model` + `POST .../test`、`POST /api/scripts/:id/import/ccv3`；`tests/server-http.test.mts` 7 项测试。
- [x] 真实模型：`deepseek/deepseek-flash` 经 Magpie 跑通「主演出 → 场记 → 校验 → 落库 → diff」（实测一轮产出 7 条带 evidence 的状态操作并成功撤销一条）；主演出/场记 JSON 失败各自动重试一次；场记 prompt 按 schema 收紧，舞台解析容忍围栏/前后缀。
- [x] web：React 19 + Vite 8（`packages/web`）按定稿原型实现舞台、左栏剧本/章场、右栏三 Tab（默认收起，顶栏打开）、状态变化抽屉（逐条/全部撤销）、上下文检查器、模型与网关弹层（真实连接测试）、CCv3 JSON 导入（文件选择+解析预览）、双主题、移动端抽屉；浏览器实测真实回合、导入、撤销、连接测试、390 无溢出、控制台 0 错误。
- [x] 测试/构建：`npm test` 23 项全过（engine 9 + server 7 + server-http 7），`tsc --noEmit` 通过，`npm run build:web` 成功（dist 不入库）。

仍待做（收尾 / 下一批）：
- [ ] 模型当场引入场次人物（introduceCharacter 模型侧上限/唯一名校验）、场末人物确认条的实际 UI 与确认流程。
- [ ] 章 / 场 / 地点 / 设定 / 线索 / 事实的完整 CRUD UI 与 API；新建空白剧本（当前 `POST /api/scripts` 以 demo 数据起步；改名/删除等未做）。
- [ ] 场头「分支 / 回退 / 结束本场」的真实动作；事件日志抽屉；回合重生成 / swipe / 编辑正文 + 重算本回合状态。
- [ ] 独立世界书 JSON 导入、剧本包导出；PNG/CHARX 导入（M3）。
- [ ] SSE 改为 token 级流式（当前为 status + result 事件）；max_tokens/reasoning 配置与成本优化。

## M1 可玩闭环（下一站）

**目标**：用真实模型（本机 Magpie 网关）从第一章演到三场，状态变化可见、可撤销、刷新不丢；能导入通用 CCv3 角色卡开局。

### M1-0 UI 原型与命名（已完成）

- [x] `design-system/living-stage/`：ui-ux-pro-max 生成的 App Shell + 暗色剧院风设计系统（MASTER.md / tokens.css / tokens.json）。
- [x] `design/prototype/index.html`：单文件交互原型（舞台三栏、状态 diff 抽屉、上下文检查器、模型设置弹层、CCv3 导入弹层、双主题、移动端抽屉）。说明与截图见 `design/prototype/NOTES.md` / `shots/`。
- [x] 5 条 UI 决策已确认并落实：① 保留「夜幕 / 纸页」双主题切换（默认夜幕）；② 桌面右栏默认收起，点顶栏「活状态」打开（窄屏为抽屉）；③ 右栏分 Tab：角色 / 设定 / 线索与事实；④ 状态变化入口只在每条回合上；⑤ 模型设置保持顶栏弹层。
- [x] 命名：顶层单位由 作品/Work 改名为 **剧本 / Script**；M0 代码、SQLite（`scripts` / `script_id`，`SCHEMA_VERSION = 2` 自动迁移 v1 旧库）、测试与文档已同步。

### M1-1 模型网关与档位

- [ ] 模型配置存储（model_profiles 表：name、baseUrl、apiKey、model、temperature、contextLength、档位 stage/scribe/summary）；apiKey 只存本机配置，日志脱敏，不入库。
- [ ] 本机默认网关：**Magpie** `http://127.0.0.1:3425/v1`（OpenAI 兼容）。环境变量 `MAGPIE_BASE_URL` / `MAGPIE_API_KEY` 或 `.env.local`（已 gitignore），模板见 `.env.example`；界面可覆盖。
- [ ] 连接测试与模型列表（`/v1/models`）；主演出 / 场记 / 摘要三个档位可分别配模型（省钱：场记用便宜模型）。
- [ ] 主演出 SSE 流式输出（场记与摘要可暂用非流式）；取消、超时、重试、错误横幅（失败不静默）。
- [ ] 注意 Magpie 上的 DeepSeek 带 reasoning：`max_tokens` 太小会被推理 token 吃光导致 content 为空（实测 `max_tokens=5` 即如此）；主演出要留足 `max_tokens` 或读取/忽略 `reasoning_content`。

本机网关 `/v1/models` 实测（2026-12-29）返回 5 个模型：

- `auto/deepseek-v4.1-flash-1214`
- `commandcode/deepseek/deepseek-v4.1-flash`
- `deepseek/deepseek-flash`（本次 chat 探活用的模型）
- `opencode-go/deepseek-v4.1-flash`
- `openkodo/deepseek-v4.1-flash-1214`

### M1-2 剧本管理（补齐 CRUD）

- [ ] 剧本 / 章 / 场 / 角色 / 地点 / 设定条目 / 线索 / 事实的增删改查（当前 `Repo` 只有 `createScript` 种子创建）。
- [ ] 多场次的初始在场角色、进出场；切换当前场次；场次状态 open/done。
- [ ] 角色档案（静态：外形/身份/性格/说话习惯/背景/秘密）与状态卡（动态）在 UI 上分开编辑；静态档案支持手写或导入。
- [ ] **人物表**（2026-12-30 定稿）：`tier`（主演 lead / 常驻 recurring / 章节 arc / 场次 bit；群像 ensemble 不是角色）、`scope` + `scopeRef`、`lifecycle`（planned / active / archived，**与 aliveStatus 分开，归档 ≠ 死亡**）、`aliases[]`、`purpose`、`relatedThreads[]`、`firstSeenSeq` / `lastSeenSeq`。
- [ ] **人物操作**：`introduceCharacter`（模型只能建场次人物 bit，带正文 evidence，名字/别名唯一，每场上限默认 3，超出回显拒绝）；`promoteCharacter`（用户可随时直接提升任意角色，保留状态卡；模型只在场末**建议**，用户确认后 source=user）；`archiveCharacter`（场末归档未提升的场次人物、章末归档未提升的章节人物，system 事件可撤销；用户也可手动）；`recallCharacter`（用户把未在场 / 归档 / 计划中人物召回到当前场，恢复最后状态并加入 present；dead/missing 仍按生死规则限制）。
- [ ] **群像（非角色）**：只作为场次卡的一行群像描述；被点名互动（如「酒保递来一张纸条」）才具名化为场次人物。
- [ ] **场末人物确认条**：列出本场新具名人物（场次人物）与模型建议（提升为章节人物 / 保持并自动归档 / 删除），用户确认；章末同理（章节人物 → 常驻 / 归档）。
- [ ] 人物变动写入场/章摘要（新增、提升、归档、待回收）；上下文只注入在场状态卡，未在场/归档人物不占每轮预算。
- [ ] 状态手工修改（用户事件，可撤销）；事件日志面板。

### M1-3 Web 舞台（React + Vite，按定稿原型施工）

- [ ] `packages/server` 增加 HTTP API + SSE（剧本/章场/回合/状态/设置），开发时 Vite 代理，构建后由 server 托管静态资源。
- [ ] 舞台壳：左栏剧本卡 +「剧本 · 章与场」树 + 资料入口；中间舞台流（场头、回合、旁白/对白/舞台说明、导演台）。**右栏默认收起**，点顶栏「活状态」打开：>1240 为第三栏推挤舞台，窄屏为抽屉；右栏 Tab = 角色（**人物表**：在场状态卡带层级徽章与提升；其他人物按 已归档/未在场/计划中 列出，可召回、可直接提升；群像一行；场末人物确认条）/ 设定（静态资料与注入标记）/ 线索与事实。
- [ ] 顶栏：面包屑、上下文用量 chip（开上下文检查器）、活状态开关（aria-expanded）、事件日志、主题切换（夜幕/纸页，默认夜幕，localStorage 记忆）、模型设置弹层；场头保留 分支 / 回退 / 结束本场。
- [ ] 状态变化入口**只在每条回合上**（`状态变化 · n`），打开右侧 diff 抽屉（逐条撤销 / 全部撤销 / 证据 / 事件 #seq，只追加 system 事件）。
- [ ] 模型与网关弹层（顶栏）：网关 URL（默认 `http://127.0.0.1:3425/v1`）、密钥不回显（读 `.env.local`/环境变量）、三档模型下拉（Magpie 5 个模型）、连接测试、reasoning/max_tokens 提醒；导入角色卡弹层（CCv3 JSON）。
- [ ] 回合级 编辑 / 重生成 / swipe（初版可先只做重生成 + 编辑；swipe 后置到 M1 末或 M2 初）；编辑正文后提供显式「重算本回合状态」。

### M1-4 导入与导出（独立实现公开规范）

- [ ] 通用 CCv3 角色卡 JSON 解析 → 角色档案 + 初始状态 + 设定库条目；**按公开规范独立实现，不复用 ST 的代码/示例卡/文案**。
- [ ] 通用世界书/设定 JSON 导入到设定库（按公开规范独立实现，先放 M1 末或 M2）。
- [ ] 剧本包 JSON 导出（M1 可先只做导出，导入后置）。

### M1 验收

1. `npm test`、`npm run typecheck` 全绿；新增 HTTP/SSE 集成测试（假适配器，不调真实模型）。
2. 接入本机 Magpie：界面里配置网关与三个档位，连接测试通过；真实模型完成一场戏。
3. 完整走通：新建剧本 → 建两角色 → 开场 → 演 10 轮 → 出现状态变化且 diff 可见 → 撤销一条 → 刷新页面状态保留 → 结束本场。
4. 单轮注入不超预算（默认 3500 token），上下文检查器能看到注入与裁剪记录。
5. 导入一张自制的 CCv3 角色卡 JSON 可开局（不使用 ST 仓库里的示例文件）。
6. 错误可见：模型失败/校验拒绝时界面有明确提示，状态不被写入。
7. UI 与定稿原型一致：双主题可切换且默认夜幕；右栏默认收起、顶栏可开、Tab 可切换；状态变化入口只在回合上；模型设置为顶栏弹层；390 宽无横向溢出。
8. 人物表：在场/其他人物/群像与层级徽章可见；模型引入场次人物带 evidence 且超上限被拒；场末确认条可提升/归档；已归档/未在场/计划中人物可召回；用户可直接提升任意角色且状态保留；群像不建人物卡、不占状态卡预算。

## M2 长程记忆（M1 验收后）

- [ ] 场末摘要 / 章末摘要生成（摘要带来源事件/回合区间，可重生成，不替代事件）。
- [ ] SQLite FTS5 索引设定与旧摘要；`retrieveLore` 从关键词启发式升级为 FTS + 场次/角色过滤；向量检索仍后置评估。
- [ ] 自动压缩策略：超预算先压最旧原文为摘要，状态卡与事件流不参与压缩；验收：模拟 100 轮多次压缩后，死亡/位置/目标/关键事实仍在状态卡。
- [ ] 事件回放 UI、回退到任意序号、分支创建与切换（Repo 已有基础方法，补 UI 与测试）；分支互不影响。
- [ ] 场记/摘要用便宜模型档位；批处理（省流模式）后置。
- [ ] 剧本包导出/导入、整本剧本的冒险书 Markdown/HTML 导出。

## M3 生态与打磨（M2 验收后）

- [ ] PNG / CHARX 角色卡导入导出（按公开规范独立实现）。
- [ ] 输出后处理（按角色着色/清洗）、快捷导演指令、演出配置模板、主题。
- [ ] 严格知识模式：按角色分别调用、只注入该角色已知事实（成本更高）。
- [ ] 连续自动演出（AI 连演数回合）及硬停止条件（最大回合、场景目标达成、用户打断）。
- [ ] 人工评审：固定 10 轮长场景检查一致性、知识泄露、文风。

## M4 后置（视使用反馈再排期）

- Electron/Tauri 桌面壳；多供应商原生适配器；插件/模组系统；向量检索；语音/图像/地图；联机。

## 明确不做（当前阶段）

- 不做 TTS、文生图、地图渲染、翻译矩阵、插件市场、社区、云同步、多人联机（首版全部后置）。
- 不做 ST 兼容层/外壳；不复用 ST 代码、提示词文案、图片、示例卡（见 AGENTS.md 第 1 节）。
- 不做独立「角色卡工坊」——这是叙事软件，写卡只是角色档案编辑的一部分。

## 验证与常用命令

```bash
npm test
npm run typecheck
npm run accept:m0
npm run audit:source -- <SillyTavern 仓库路径>
```

## 环境与网关

- 网关地址、密钥输入：`.env.example` → 复制为 `.env.local`（已被 `.gitignore` 忽略，不要提交）。变量：`MAGPIE_BASE_URL`、`MAGPIE_API_KEY`、`LIVING_STAGE_STAGE_MODEL`、`LIVING_STAGE_SCRIBE_MODEL`、`LIVING_STAGE_SUMMARY_MODEL`。
- 本机 Magpie：`http://127.0.0.1:3425/v1`，`/v1/models` 与 `/v1/chat/completions` 均可访问（2026-12-29 实测；chat 返回 usage；流式尚未实测）。
- 密钥不得写入文档、日志或提交记录；如泄露到仓库历史，立即轮换网关密钥。

## 决策与风险记录

- **命名（2026-12-30）**：顶层单位叫「剧本」（Script / `scripts` / `scriptId`），章、场、角色、地点、设定、线索、事实、事件都是剧本的一部分；旧称 作品/Work/`works` 废弃，SQLite v1 旧库自动迁移为 v2。
- **人物层级与生命周期（2026-12-30 定稿）**：人物表分主演 / 常驻 / 章节人物 / 场次人物，群像（非角色）只作场次卡一行；`lifecycle`（planned/active/archived）与 `aliveStatus` 分开，归档≠死亡。模型可当场引入场次人物（带证据、唯一名、每场上限 3、场末自动归档或提升）；场末模型建议提升由用户确认；用户可随时直接提升任意角色，也可召回未在场/归档/计划中人物；详见 DESIGN §4.1。
- **UI 定稿（2026-12-30，5 条确认）**：① 保留夜幕 / 纸页双主题并支持切换，默认夜幕；② 桌面右栏默认收起，点顶栏「活状态」打开；③ 角色库 / 设定库 / 线索与事实 → 右栏分段 Tab；④ 状态变化入口只在每条回合上（右栏不放）；⑤ 模型设置保持顶栏弹层。参考原型 `design/prototype/index.html`。
- 模型输出必须经确定性校验后才落事件；失败不回写状态（M0 已钉住）。
- 回合级状态重算：编辑正文/重生成后，从该回合起重算状态还是只重算本回合，M1 实现前拍板（默认：只重算本回合，旧事件保留可撤销；跨回合回滚走 M2 回退/分支）。
- M1 的流式输出与场记调用顺序：先流出正文再进行场记，还是等场记完成后一并展示正文 + diff（默认：海报/场记完成后展示本回合完整内容，流式只用于等待体验，避免用户看到未校验状态）。
