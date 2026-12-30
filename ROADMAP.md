# 幕间 / Living Stage 路线图

> 更新：2026-12-30。当前：**M1 已完成（核心可玩闭环 + 收尾批 + 首页剧本库/介绍）**；下一站 M2（长程记忆 / 回退分支 / 正文编辑 / 流式）。设计与规矩见 [DESIGN.md](docs/DESIGN.md) / [AGENTS.md](AGENTS.md)。

## 状态速览

| 阶段 | 一句话 | 状态 |
| --- | --- | --- |
| M0 骨架 | engine 纯函数 + SQLite 仓储 + 假 LLM 流水线 + 验收 | **已完成**（提交 `d35e8b8`） |
| M1 可玩闭环 | 舞台 UI + 真实模型网关 + 剧本管理 + CCv3 导入 + 首页剧本库 | **已完成（核心闭环 + 收尾批 + 首页/介绍）；分支/正文编辑/swipe/token 流式移入 M2** |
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

### M1 收尾批（2026-12-30 晚，已完成）

- [x] **模型当场引入场次人物**：仅场次级（bit/scene/scopeRef=sceneId）、必须正文 evidence、name 必填、名字/别名唯一、每场最多 3 人（含已有场次人物）、自动加入当前场 cast；场记 prompt 已给出 introduceCharacter schema；被拒时整批拒绝并回显。
- [x] **场末人物确认**：`GET /scenes/:sceneId/end-preview` 给候选与模型建议（有目标/已知事实→提升，否则归档）；`POST /scenes/:sceneId/end` 按用户 decisions 提升为章节人物或归档并移除在场、本场标记 done；前端 `EndSceneModal` 可改选两种去向；已结束本场服务端 400 + UI 禁用导演台/重生成。
- [x] **可逆撤销补全**：新增 `removeFact / addThread / removeThread / addLocation` 操作，`addFact / removeFact / advanceThread / addThread / removeThread` 均可生成逆向操作；「回退上一回合」逐操作逆序撤销（历史只追加）；事件日志抽屉（`GET /events` 详情：seq、source、操作、证据）。
- [x] **重生成上回合**：`POST /turns/:turnId/retry` 仅允许最后一回合；回滚旧回合事件→旧回合 `stateResult.status="replaced"`→以新/原输入与说者重跑主演出+场记；`RegenerateModal` 可改输入与说者。
- [x] **剧本资料 CRUD**：剧本 PATCH、章/场/地点/设定/线索/事实的新增与修改（章/场可删，有场次/回合时保护；事实/线索通过状态事件落库与撤销）；新增地点触发 `addLocation` 状态操作；前端「编辑剧本资料」弹层（7 个分区）+「剧本库」弹层/新建空白剧本。
- [x] **导入导出**：世界书 JSON 导入（`POST /import/worldbook`，前端 ImportModal 双模式：CCv3 / 世界书）；剧本包导出（`GET /export` + 前端下载 `.script.json`）。
- [x] **新增人物**：右栏角色 Tab「＋ 新增」弹层；bit 未传 scopeRef 时服务端默认归属当前场（arc 默认当前章）——该 bug 由 UI 验收发现并已补回归测试。
- [x] 测试：`tests/m1-closeout.test.mts` 4 项 → 全部 27 项全绿；`tsc --noEmit` 通过；`npm run build:web` 成功。

### 首页 · 剧本库与剧本介绍（2026-12-30 追加，已完成）

- [x] **剧本介绍字段**：`ScriptMeta.intro?`（Markdown）；`Repo.updateScriptMeta` 接受 `intro`，`PATCH /api/scripts/:id` 可保存；演示种子带完整介绍，空白剧本为空；快照与列表同步。
- [x] **列表计数**：`GET /api/scripts` 为每个剧本返回真实 `chapterCount` / `sceneCount` / `characterCount`（`tests/server-http.test.mts` HTTP ① 已断言 6 位人物、intro 存在及 PATCH 同步）。
- [x] **首页剧本库**：应用初始 `view = "home"`（不再直接进舞台）；卡片网格展示封面、简介、章/场/人物数与「单击查看介绍 / 双击直接进入」提示；内联新建空白/演示剧本并直接进入。
- [x] **单击 / 双击**：单击卡片 280ms 后进介绍页（稍等以区分双击）；双击取消单击定时器并直接 `enterStage` 进舞台；从介绍页「进入剧本」亦可进入。
- [x] **介绍页**：渲染 `intro` Markdown（`marked` GFM + `DOMPurify` 消毒）；显示章/场/人物数与简介；「进入剧本」「← 返回剧本库」；未写介绍时显示兜底说明与编辑指引；顶栏品牌/左栏返回剧本库。
- [x] **编辑器载入 Markdown**：「编辑剧本资料 → 剧本信息」新增「剧本介绍（Markdown）」文本域与「载入 Markdown 文件…」按钮（接受 `.md/.markdown`，`file.text()` 填入文本域，保存后才写库）；演示 intro 与页脚指引。
- [x] UI 实测：首页卡片 6 位人物、单击进介绍页、介绍页进入舞台、双击直接进舞台、编辑器载入 `intro-test.md` 保存后首页介绍更新（h1/h2/列表/引用）、新建空白剧本兜底介绍、1440 与 390 宽度截图（`design/prototype/shots/m1-home-*.png` / `m1-intro-*.png` / `m1-editor-intro-1440.png`）、控制台 0 错误。

### 首页封面背景图（2026-12-30 追加，已完成）

- [x] **封面字段**：`ScriptMeta.cover?`（png/jpeg/webp/gif 的 base64 data URL，≤2MB；空串清除）；`Repo.updateScriptMeta` 支持写入/删除；`PATCH /api/scripts/:id` 用 `normalizeCover` 校验（拒绝 http URL、SVG、超 2MB；PATCH 请求体上限放宽到 6MB）。
- [x] **首页卡片**：有 `cover` 时渲染 `img.cover-bg`（`object-fit: cover` 铺满 + 暗色渐变遮罩 + 标题阴影，保持可读），无封面时保留原来的 5 色渐变色块（`cover-0..4`）。
- [x] **编辑器设置**：「编辑剧本资料 → 剧本信息」新增「首页封面图片」：预览、`选择本机图片…`（FileReader → canvas 最长边 1600px → JPEG 0.85，逐档降质保证 ≤2MB）、`从剧本包读取封面…`（读取本地 `.script.json` 的 `script.cover`，兼容顶层 `cover` 与 `{dataUrl}`）、`移除封面`；点「保存剧本信息」才落库。
- [x] **剧本包**：导出包内嵌 `script.cover`；无封面剧本包读取时提示「剧本包里没有封面图片（script.cover）」且不覆盖当前预览。
- [x] **测试与实测**：HTTP ① 断言封面保存 / 列表 / 快照 / 导出携带 / 非法拒绝（URL、SVG、超 2MB）/ 空串清除（总计 27 项全绿）；Playwright 实测上传本机图 → 首页图片封面 → 导出包（含 28,239 字 JPEG）→ 移除封面回渐变 → 从包读取恢复 → 无封面包提示，1440 与 390 截图、控制台 0 错误。

### 我的角色（仅用户扮演，2026-12-30 再追加，已完成）

- [x] **字段与校验**：`ScriptMeta.playerCharacterId?`（空串取消）；`Repo.updateScriptMeta` 支持；`PATCH /api/scripts/:id` 校验该角色属于当前剧本（不存在的 id / 非字符串 → 400）；列表、快照、导出剧本包都携带；不新增 schema 列（存 meta JSON）。
- [x] **硬约束**：`validateStageBlocks(state, cast, blocks, userOnly)` 对玩家角色的 AI dialogue 报 `user-only-speaker` → 整轮 `state-rejected`、不写状态事件；`buildStagePrompt` 把玩家角色从「本轮可对白角色」名单排除并写明「严禁为用户角色输出 dialogue、不得代替 ta 发言/行动/做决定」，用户以该角色发言时输入标注「【用户以「雷伊」的身份输入】」；`ScribeRequest.playerId` 加场记提示（不替 ta 发言或决定，只记录客观后果）；`runtimeScriptedAdapter` 选对白角色时跳过玩家角色。
- [x] **UI**：右栏人物卡/其他人物行显示「我的角色」徽标与「设为我的角色 / 取消我的角色」按钮；「编辑剧本资料 → 剧本信息」加「我的角色」下拉；说者行把玩家角色放最前并显示 `我 · 角色名` 金色芯片（`chip-btn mine`），选中后占位文案改为「以 角色名 的身份说话或行动……」；回合 meta 与输入行显示「我 · 角色名」；玩家角色不在本场时提示未出场。
- [x] **实测**：真实 Magpie 下以雷伊身份发一轮（Turn 03，输入为雷伊原话）→ `status: ok`、回合说者 `rai`、AI 对白仅塞拉斯/米拉（rai 对白 0 次）、状态变化 13 项；编辑器下拉切换米拉/空/雷伊、右栏「设为/取消我的角色」均通过；新增 `tests/player-character.test.mts` 4 项（舞台块校验/TurnRunner 整轮拒绝/提示词/HTTP），全量 31 项全绿；`tsc`、`build:web`、控制台 0 错误；截图 `m1-player-1440.png`、`m1-player-turn-1440.png`、`m1-editor-player-1440.png`。
- 边界：叙事文本里「代玩家角色行动/决定」无法机械校验，靠提示词约束（dialogue 已硬拦）；历史回合不回改；跨剧本的玩家 persona/称呼未做（列入后续建议）。

**移入 M2 / M3（不在 M1）**：
- [ ] 路线分支切换（`Repo.createBranch` 已有；前端按钮仍提示 M2）。
- [ ] 回合正文手动编辑 / swipe 备选 / 独立「重算状态」（当前可改输入后重生成）。
- [ ] token 级流式与 max_tokens / reasoning 成本配置（当前 SSE 为 status + result；舞台块需整段 JSON 校验后才能落库）。
- [ ] 场/章摘要、FTS 检索、压缩策略（M2）；PNG/CHARX、冒险书导出（M3）。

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
