# 幕间 / Living Stage 路线图

> 更新：2026-12-30。当前：**M1、M2 已完成；M3 进行中，M3-1（建议 1 我的视角 / 导演视角）、M3-2（建议 2 第二人称叙述 +「你的」状态变化）、M3-3（建议 3 每轮「轮到你了」+ 可点选行动）、M3-4/5（建议 4/5 用户 persona 与内心独白）、M3-7（建议 7 章末第一人称回顾）、M3-10（建议 10 场景氛围层）、M3-A（动态章节导演）、M3-生态卡（PNG / CHARX 角色卡导入导出）已完成**（M2-1 长程记忆核心 → M2-2 回放 / 分支 / 回合编辑 → M2-3 流式与成本 → M2-4 剧本类型与私有剧本包）。**M3**：生态与打磨 + 沉浸感与玩家视角（1 → 2 → 3 → 4/5 → 7 → 10）+ 动态章节导演；**M4**：剧本工坊 + 防技术型剧透后置项（产品稳定后，不是明确不做）+ 原有后置。所有讨论已排期（候选段保留设计预案）。设计与规矩见 [DESIGN.md](docs/DESIGN.md) / [AGENTS.md](AGENTS.md)。

## 状态速览

| 阶段 | 一句话 | 状态 |
| --- | --- | --- |
| M0 骨架 | engine 纯函数 + SQLite 仓储 + 假 LLM 流水线 + 验收 | **已完成**（提交 `d35e8b8`） |
| M1 可玩闭环 | 舞台 UI + 真实模型网关 + 剧本管理 + CCv3 导入 + 首页剧本库 | **已完成（核心闭环 + 收尾批 + 首页/介绍）；分支/正文编辑/swipe/token 流式移入 M2** |
| M2 长程记忆与可玩性补齐 | M2-1 摘要/FTS/压缩/模型档位（已完成）→ M2-2 回放/分支/回合编辑（已完成）→ M2-3 流式与成本（已完成）→ M2-4 `mode`/多 JSON 剧本包/导入导出/冒险书 | **M2 已完成（M2-1、M2-2、M2-3、M2-4）** |
| M3 生态与打磨 | PNG/CHARX、输出后处理、自动演出、严格知识模式、沉浸感与玩家视角（1→2→3→4/5→7→10）、**动态章节导演（原候选 A）** | **进行中（建议 1、2、3、4/5、7、10、动态章节导演与 PNG/CHARX 角色卡已完成）** |
| M4 后置 | **剧本工坊（原候选 B）**、**防技术型剧透后置项（产品稳定后；后端视角过滤/隐藏检查器等）**、桌面壳、原生供应商、扩展、语音图像地图、联机 | 后置 |

范围门禁：每一阶段过不了验收不进入下一阶段；不把 M1 做成第二个 ST。

> 版本策略（2026-12-30）：**1.0 之前允许一切破坏性变更，不承诺兼容**——SQLite schema / 字段、HTTP API、剧本包格式、旧导出等可直接改掉或弃用；升级后若读取失败，删本地 `data/` 重新种子即可；1.0 后再谈兼容与迁移。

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

**移出 M1 的事项（已排期）**：
- [x] 回合正文手动编辑 / swipe 备选 / 独立「重算状态」→ M2-2（已完成）。
- [ ] token 级流式与 max_tokens / reasoning 成本配置 → M2-3。
- [x] 路线分支切换（`Repo.createBranch` 已有；前端按钮仍提示 M2）→ M2-2（已完成）。
- [x] 场/章摘要、FTS 检索、压缩策略 → M2-1（已完成）；PNG/CHARX 导入导出 → M3；冒险书导出 → M2-4。

## M2 长程记忆与可玩性补齐（M1 验收后；2026-12-30 开工）

**排期顺序（2026-12-30 定）**：M2-1 长程记忆核心 → M2-2 回放 / 分支 / 回合编辑 → M2-3 流式与成本 → M2-4 剧本类型与私有剧本包。每项过验收再进下一项。**M2-4 已于 2026-12-30 验收，M2 完成。**

### M2-1 长程记忆核心（已完成，2026-12-30）
- [x] 场末摘要 / 章末摘要生成：`summaryModel` 档位；摘要存 `summaries`（带起止 turn id、起止事件 seq、model、createdAt），final 写回 `scenes.summary` / `chapters.summary` 并进 FTS；`POST .../scenes/:sceneId/summary` 与 `.../chapters/:chapterId/summary` 可重生成；`POST .../scenes/:sceneId/end` 自动 best-effort 生成场摘要，同章全部场次结束再生成章摘要（失败只回传 `summaryErrors`，不阻断结束）；快照 / 导出带 `summaryMeta`。
- [x] SQLite FTS5：schema v4 新增 `summaries` 与 `search_fts`（应用层 CJK 单字 + 二元组、拉丁整词写入 `grams`，绕开 SQLite 默认分词器不切中文）；设定 / 摘要变更同步 upsert / delete；`searchLoreByFts` 用 bm25 排序；TurnRunner 优先 FTS 命中 + constant 兜底，失败回退旧 `retrieveLore` 启发式（由场次 / 地点 / 人物文本驱动）。向量检索仍后置。
- [x] 自动压缩：本场未覆盖回合超过 12 条时，把较早回合（超出最近 8 条的部分）增量并入「前情摘要」（`summaries` kind=memory，来源区间覆盖整段前缀）；上下文带前情摘要 + 最近未覆盖回合；压缩失败回退旧的最近 12 条裁剪、不影响本轮；状态卡与事件流不参与压缩。100 轮验收通过（死亡 / 位置 / 目标 / 物品 / 已知事实保留、重放一致、总注入 ≤ 预算）。
- [x] 场记 / 摘要模型档位：摘要调用使用 `summaryModel`（OpenAI 适配器接 `summaryModel`，脚本化 / 运行时适配器有确定性摘要）；批处理（省流模式）后置。
- **验证**：新增 `tests/m2-memory.test.mts` 5 项（摘要生成 / 重生成 / 来源 / 导出、场末自动摘要、FTS 检索与上下文注入、摘要提示词、100 轮压缩）；全量 36 项测试通过、`tsc`、`build:web`。真实 OpenKodo `openkodo/deepseek-v4.1-flash-1214` 实测：UI 生成场 / 章摘要（来源事件 #1–#2，meta.model 记录该模型）、真实回合 Turn 03 `status: ok`，上下文检查器显示「本章摘要 110/300」「设定检索 77/500」。
- 边界：M2-1 只做摘要 / FTS / 自动压缩；事件回放 / 分支 / 回合编辑（M2-2）、流式与成本（M2-3）、剧本包（M2-4）尚未开始；FTS 未新增设定归属场次 / 角色字段（由场次、地点、人物文本构造检索）。

### M2-2 回放 / 分支 / 回合编辑（已完成，2026-12-30）
- [x] **分支**：schema v5（`branches.parent_branch_id`、`turns.swipes_json`）；`Repo.listBranches / createBranch`（记录父分支）；`GET / POST /api/scripts/:id/branches`（从当前分支 `fromSeq` 分叉，校验 fromSeq ≤ 最后事件序号）；API 客户端 `setActiveBranch` + 所有请求自动带 `X-Branch-Id`；服务端 `branchForRequest`（头 > `?branch` > 主线）解析分支，快照返回 `branchId / branchName / mainBranchId / branches`；turns / retry / revert / ops / characters（新增 / 召回）/ summaries / export 等调用均传当前分支。
- [x] **回放 / 回退**：`GET /api/scripts/:id/replay?seq=N` 返回该序号的状态投影（characters / facts / threads / eventCount）；`POST /api/scripts/:id/rollback {seq}` 调用 `Repo.rollback` 追加 system 逆操作并返回 diff；前端「分支与回放」弹层：分支切换、新建分支（当前尾部或选中事件）、事件时间线、点击事件预览该序号状态、回退（二次确认）与从该序号建分支。
- [x] **回合正文编辑**：`PATCH /api/scripts/:id/turns/:turnId {blocks}` 经 `normalizeEditedBlocks` + `validateStageBlocks(stateBeforeTurn, userOnly)` 校验（对白必须带角色、不得让不在场 / 已死 / 用户角色被 AI 对白；按该回合事件前状态判断），只改 `blocks_json` 不动状态；`TurnEditModal` 支持逐块编辑（旁白 / 对白 / 舞台说明、角色选择、上下移、增删）。
- [x] **swipe 备选**：`POST .../turns/:turnId/swipe` 复用原回合 `manifest.systemText` 并附加「备选生成」指令调用主演出模型，校验后追加到 `turns.swipes_json`（不改正文 / 状态）；`POST .../swipe/apply {index}` 交换当前正文与备选（旧正文留在备选位置）；`TurnEditModal` 可生成 / 查看 / 采用备选。
- [x] **独立重算状态**：`POST .../turns/:turnId/recompute` 仅允许最新回合且本场未结束；先按回合前状态校验正文并用场记重跑操作、整批校验（失败 409 / 400 / 422 / 502，不污染状态），通过后才回滚旧事件、追加新的 model 事件并更新 `stateResult.eventSeq / diff`；旧事件保留在历史里；`TurnEditModal` 提供「保存正文」「保存并重算状态」「单独重算状态」，非最新 / 已结束场禁用并提示。
- **验证**：新增 `tests/m2-branch-edit.test.mts` 5 项（分支创建 / 隔离、回放 / 任意序号回退 / 历史只增、正文编辑与非法拒绝、独立重算含失败不污染 / 非最新 409、swipe 生成与切换）；全量 41 项测试通过、`tsc`、`build:web`。真实 OpenKodo `openkodo/deepseek-v4.1-flash-1214` 实测：事件 #1 预览状态与从 #1 建支线 A（新支线 0 回合，基线状态 = seq1：雷伊警觉 / 米拉平静 / 塞拉斯惊惧）；支线用 OpenKodo 发一轮（1 回合、5 个舞台块、`status: ok`、事件 1 条），主线仍 2 回合 / 2 事件、雷伊紧张；主线最新回合手动改正文「保存正文」→ 事件仍 2、eventSeq 2、状态不变；OpenKodo 生成 swipe 备选（备选 1、事件仍 2）并采用（旧正文回到备选）；用 OpenKodo 场记「单独重算状态」→ 事件 2→4、最新 eventSeq=5、diff 6、旧事件保留；在分支弹层回退到事件 #1 → 追加 system 事件、主线状态回到 seq1 投影、回合与历史保留；控制台 0 错误。截图 `m2-branch-replay-1440.png`、`m2-branch-stage-1440.png`、`m2-turn-edit-1440.png`。
- **边界**：分支只隔离事件流 / 状态投影 / 回合；章节 / 场次等静态资料、人物表元数据与场次结束状态仍为剧本级共享；新分支的基线 = 源分支 `fromSeq` 的状态投影，不复制源分支的回合 / 事件（开局上下文只有基线状态 + 剧本级摘要）；重算状态只允许最新回合，且以该回合事件前状态重算（回合之后的 system 操作可能一并回退，旧事件保留可回放）；swipe 采用不自动重算状态，需另行重算；手动编辑不校验状态操作（只校验舞台块结构 / 对白合法性）。

### M2-3 流式与成本（已完成，2026-12-30）
- [x] **token 级流式输出**：OpenAI 适配器 `callChatStream`（`stream: true` SSE delta 解析；容忍单行跨 TCP chunk / 非 SSE 响应回退 JSON）；`TurnRunner.runTurn({ onStagePreview, onPhase })` 累积原始分片并用 `extractStagePreview` 提取可读舞台正文预览（不泄漏 JSON 语法；只用于展示，最终仍以整段 JSON 解析 + 确定性校验后才落库）；服务端 SSE 在 `result` 之前发 `stage-preview`（仅变化时）与阶段 `status`（主演出流式生成中… → 主演出完成，场记校验中…）；前端 `postTurnStream` 接收 `stage-preview`，`App` 在 `#feed` 内渲染「主演出流式草稿 · 整段 JSON 校验通过前不入库」，结束后清除并刷新最终回合；非 SSE JSON 路线不流式。
- [x] **成本配置**：`ModelSettings` 增 `maxTokens`（`max_tokens`，≤0 不传）与 `reasoning`（`reasoning_effort`：low / medium / high，留空不传）；支持 settings 表 / 环境变量 `LIVING_STAGE_MAX_TOKENS`、`LIVING_STAGE_REASONING`（`.env.example` 已加）；`buildChatBody` 统一用于主演出 / 场记 / 摘要调用；设置弹层新增「成本与输出限制」字段并可保存 / 回读；`GET/PUT /api/settings/model` 返回与接受这两项。
- [x] **usage**：OpenAI 适配器非流式与流式响应捕获 `prompt_tokens / completion_tokens / total_tokens`（流式若供应商在 chunk 返回 usage），写入回合 `manifest.usage.stage / .scribe`（摘要 response 也带 usage 字段，未持久化）；无 usage 不报错。
- **验证**：新增 `tests/m2-stream.test.mts` 4 项（草稿提取、`buildChatBody` + settings 存取与归一、mock OpenAI SSE 跨 chunk 解析 + usage + 非流式回退、回合 SSE 顺序 `stage-preview → status → result` 与 manifest.usage）；全量 45 项测试通过、`tsc`、`build:web`。真实 OpenKodo `openkodo/deepseek-v4.1-flash-1214` 经 Magpie 实测：SSE HTTP 200、事件 106 个（status / stage-preview / result）、103 次草稿更新（首个约 4.99s，总约 11.2s）、草稿可读无 JSON 语法、`status: ok`、usage 主演出 1274 / 场记 2041 tokens；设置弹层读 `2048 / low` → 改 `4096 / medium` 保存（API 确认）；第二轮 231 次 preview、`status: ok`、usage 1645 / 1978 tokens；UI 截到实时草稿框（输入保留、底栏「主演出流式生成中…」）与成本设置弹层；控制台 0 错误。截图 `m2-stream-preview-1440.png`、`m2-settings-cost-1440.png`。
- **边界**：流式只用于主演出正文草稿展示（场记仍非流式）；草稿不落库、不参与校验 / 撤销 / diff（最终以 `result` 的整段舞台块为准）；usage 依赖供应商返回（Magpie/OpenKodo 实测有）；`reasoning_effort` / `max_tokens` 为 OpenAI 兼容通用字段，个别供应商不支持 `reasoning_effort` 时需留默认（界面有提示）；主演出 / 场记 / 摘要共用同一组限制。
### M2-4 剧本类型与私有剧本包（已完成，2026-12-30）
- [x] **剧本类型**：`ScriptMeta.mode`（`director` 缺省 / `immersive`）；`PATCH /api/scripts/:id` 校验并保存（非法值 400），列表 / 快照 / `.lspkg` manifest 返回；演示种子与新建空白剧本为 director。剧本资料「剧本信息」新增剧本类型选择；首页卡片与介绍页显示类型标签；剧本库按「全部 / 导演剧本 / 沉浸剧本」筛选（无匹配显示空态）。当前类型只作元数据标记；沉浸的「我的视角」界面隐藏、提示词约束、切导演视角确认与动态章节导演按排期在 M3，未改动游玩与校验流程。
- [x] **私有剧本包 `.lspkg`**（ZIP，多 JSON + assets；替换旧单文件 `.script.json`，1.0 前不做旧格式兼容）：`package.ts` 导出 `manifest.json`（format `living-stage-package`、version 1、mode、cover 路径、counts、各文件 sha256）+ `script.json / initial-state.json / branches.json / characters.json / locations.json / chapters.json / scenes.json / lore.json / threads.json / facts.json / turns.json / events.json / summaries.json` + `assets/cover.*`（封面从 data URL 改为二进制资产）；`GET /api/scripts/:id/export` 返回 zip；`POST /api/scripts/import/package`（原始字节，≤32MB）校验 ZIP / manifest / 版本 / 逐文件 sha256 / JSON / 封面并**始终新建剧本**：新 id、重建分支与回合 id、事件按新自增 seq 插入并建立 seqMap（重写 fromSeq / stateResult.eventSeq / diff.seq）、按分支 baseState 重放快照、摘要 / 事实 / 线索还原、封面回到 `script.cover`、`rebuildSearchIndex` 重建 FTS；全程事务，失败回滚不产生半成品。前端首页「导入剧本包」上传、侧栏「导出剧本包 .lspkg」；「从剧本包读取封面」改为用 fflate 解 `.lspkg` 取 `assets/cover.*`。
- [x] **冒险书导出**：`adventure.ts` 生成 Markdown 与自包含 HTML（正文全部转义、无 `<script>`）；`GET /api/scripts/:id/adventure?format=md|html` 按当前分支（`X-Branch-Id`）输出；含剧本介绍、类型 / 当前分支、人物、地点、章节 / 场次（含场与章摘要）、回合正文与对白、设定与线索附录；侧栏「冒险书 Markdown」「冒险书 HTML」下载。
- **验证**：新增 `tests/m2-package.test.mts` 4 项（mode 校验与展示；导出→导入往返：包内容 / 哈希 / 新 id 还原状态·分支·回合·摘要·封面·FTS 并可继续游玩，序号按映射比对；损坏 / 篡改 / format 不符被拒且不产生半成品；冒险书 MD / HTML 内容、转义、无脚本、非法 format 400）；全量测试通过、`tsc`、`build:web`。真实 UI + OpenKodo `openkodo/deepseek-v4.1-flash-1214` 经 Magpie 实测：首页类型标签与筛选、资料弹层改沉浸类型并保存生效、导出 `.lspkg`（14 JSON，sha256 全匹配）、冒险书 MD / HTML 下载、导入生成新剧本并还原封面、导入的剧本继续完成真实回合（`status: ok`、usage 记录、事件追加）、无封面剧本从 `.lspkg` 读取封面预览 / 保存；浏览器控制台 0 错误。
- **边界**：`.lspkg` 为私有格式（不追求 ST 兼容）；导入只新建、不覆盖 / 合并已有剧本；`events.seq` 为全库共享自增，导入后事件序号整体重映射，状态内的 `lastChangedSeq` 随重放映射到新序号；包内资产目前只有封面（角色卡 / PNG / CHARX 属 M3）；无跨版本迁移（1.0 前可破坏性变更）；冒险书只读、不导出事件操作日志；`mode` 暂不接入视角过滤或提示词软锁。
- **截图**：`design/prototype/shots/m2-library-mode-1440.png`（首页类型标签 / 筛选 / 导入入口）、`m2-script-mode-1440.png`（剧本资料类型字段）、`m2-imported-library-1440.png`（导入后 3 本沉浸剧本与封面还原）

## M3 生态与打磨（M2 验收后）

- [x] **PNG / CHARX 角色卡导入导出（按公开规范独立实现；M3-生态卡，已完成，2026-12-30，详见 docs/DESIGN.md §19.9）**。
  - **M3 生态卡落地与验证（2026-12-30）**：新增 `packages/server/src/cards.ts`（CCv3 角色卡导出）：`buildCharacterCard(repo, scriptId, characterId)` 把当前人物 profile 映射为 CCv3 `data`（name / description / personality / scenario / first_mes / tags / system_prompt ← 剧本 rules / post_history_instructions ← narratorTone / creator_notes ← 目的 + 身份 + 说话风格 / extensions.living_stage ← scriptId、characterId、tier、lifecycle、role、speechStyle、mode）；设定库 → `character_book.entries`（keys / content / comment / constant / insertion_order / enabled，extensions.living_stage.loreId）；`buildPngCard` 写入 PNG `tEXt` 块：keyword `ccv3`、值为 UTF-8 JSON 的 base64（规范；移除旧 ccv3 / chara 块；有 PNG 头像时以头像为底图，否则用内置 480×480 本地生成底图；不写 CHARX assets）；`buildCharxCard` 生成 zip：根 `card.json` + `assets/icon/images/icon.<ext>`（有头像时）+ `data.assets` 指向 `embeded://assets/icon/images/icon.<ext>`；`exportCharacterCard` 输出 json / png / charx 字节与 content-type / filename。HTTP：`GET /api/scripts/:id/characters/:charId/card?format=json|png|charx`（非法 format 400、人物不存在 404；`Content-Disposition: attachment; filename*=UTF-8…`）。前端解析 `packages/web/src/card-files.ts`：`parseCardJsonText`（V2/V3 兼容）、`parsePngCard`（校验 PNG 签名 / 分块长度 / CRC，读 `tEXt` 的 `chara` / `ccv3`，两者都有时优先 `ccv3`；仅 chara 提示兼容块）、`parseCharxCard`（zip 根 `card.json` 必须；读 `data.assets` 首个 `icon` 的 `embeded://` 资产为头像 data URL ≤2MB；card.json ≤4MB、防路径穿越、忽略未引用文件）、`parseCharacterCardFile` 按扩展名 / 文件签名识别。导入：`ImportModal` CCv3 模式支持 `.json/.png/.charx`，预览显示格式（PNG（ccv3）/ CHARX（CCv3）/ JSON（CCv3））与图标缩略图；确认走既有 `POST /api/scripts/:id/import/ccv3`，可带 `avatar`（CHARX 图标映射为角色头像，`normalizeCover` 校验 png/jpeg/webp/gif ≤2MB；非法 400 且不新增角色 / 设定）；仍创建角色 + 启用的设定条目 + 初始状态，禁用条目跳过，不覆盖已有角色。编辑器「人物」Tab 每行新增导出格式下拉（PNG 角色卡 / CHARX 角色卡 / CCv3 JSON）与「导出角色卡」下载链接。`tests/m3-cards.test.mts` 3 项；全量 81 项通过。
  - **M3 生态卡真实 UI 验证（2026-12-30，本地 scripted，无 LLM 调用）**：清库启动；打开 demo → 编辑剧本资料「人物」Tab 给雷伊上传头像（toast「头像已更新」，JPEG 6675 字符）→ 行内出现格式下拉与链接 `/api/scripts/demo-wuhang/characters/rai/card?format=…`；实际请求导出：PNG 22,443 字节（`image/png`、含 `ccv3` tEXt、解析出雷伊 / 性格 / 3 条设定）、CHARX 5,761 字节（`application/zip`，zip 内含 `card.json` 与 `assets/icon/images/icon.jpg`，`assets` = `embeded://assets/icon/images/icon.jpg`，解析 icon 为 6675 字符 data URL）、JSON（spec chara_card_v3，extensions.living_stage 正确）。导入弹层（「导入角色卡…」）：先选无 ccv3 的普通 PNG → 报错「解析失败：PNG 中未找到 ccv3 / chara 角色卡数据」且导入按钮禁用；选独立构造的 `.png` 外部规范样例「雾港访客」→ 预览「PNG（ccv3）」+ 1 条设定 → 确认 toast「已导入 雾港访客 · 设定条目 1 条」，角色 6→7、初始状态位于 dock、设定库新增「旧海图」且禁用条目未导入；选独立构造的 `.charx` 样例「带图标的访客」→ 预览「CHARX（CCv3）」+ 图标缩略图（56px，`data:image/png;base64,…`）→ 确认 toast「已导入 带图标的访客 · 设定条目 1 条」，角色头像映射为该图标（4354 字符 PNG data URL），初始状态存在；设定库共 5 条（3 演示 + 2 导入）；控制台 0 错误。截图：`design/prototype/shots/m3-cards-export-1440.png`、`m3-cards-import-png-1440.png`、`m3-cards-import-charx-1440.png`。
  - **M3 生态卡边界**：按公开 CCv3 规范独立实现（不拷贝外部解析代码 / 示例卡；不引用外链资产）。PNG 仅支持 `tEXt` 的 `chara` / `ccv3`（不解析 iTXt / zTXt / `chara-ext-asset_` 扩展资产；APNG 按 PNG chunks 读取）；CHARX 只读根 `card.json` 与首个 icon 的 `embeded://` 资产（≤2MB），忽略其他 assets / 未知字段；解析 PNG 校验 CRC，格式损坏直接报错拒导。导入仍走既有 CCv3 逻辑（只新建角色 + 启用的设定条目，不覆盖 / 不合并；`enabled=false` 条目跳过；alternate_greetings / mes_example 等不进入状态）。导出为当前人物 + 整本设定库快照（不包含其他人物 / 线索 / 事件 / 回合 / 分支）；无头像时 PNG 用内置本地底图、CHARX 不含 icon 资产；头像为 JPEG 时 PNG 底图退回默认底图（PNG 容器只能嵌 PNG，头像仍写入 CHARX icon.jpg）；JSON 导出不含头像二进制；文件名由人物名清洗生成。无 schema 变更（仍 v8）。不自动把导入卡片变成新剧本（在现有剧本导入为人物；真实 ST 卡可在空白剧本导入开局）。
- [ ] 输出后处理（按角色着色/清洗）、快捷导演指令、演出配置模板、主题。
- [ ] 严格知识模式：按角色分别调用、只注入该角色已知事实（成本更高）。
- [ ] 连续自动演出（AI 连演数回合）及硬停止条件（最大回合、场景目标达成、用户打断）。
- [ ] 人工评审：固定 10 轮长场景检查一致性、知识泄露、文风。
- [x] **动态章节导演（原候选 A；M3-A，已完成，详见后文 A 与 docs/DESIGN.md §19.8）**：LLM 提醒本场可收尾（带依据、冷却，只建议）→ 用户确认 → 场末摘要 → LLM 生成下一场草案（引用校验 / 可编辑 / 可重抽）→ 确认落库；再做下一章生成。
  - **M3-A 落地与验证（2026-12-30）**：schema v8：`chapters.origin` / `scenes.origin`（`manual` / `generated`，默认 manual）+ `director_drafts(id, script_id, kind, status, payload_json, source_json, edited, created_at, updated_at)`；Repo `addChapter` / `addScene` 接受 `origin`、`entryCondition` / `exitCondition`，`updateChapter` / `updateScene` 接受 `origin`；`.lspkg` 导入保留 origin。LLM：`llm.ts` 新增 `WrapHintRequest/Response`、`DirectorDraftRequest/Response`、`buildWrapHintPrompt`（只建议、不替用户结束；JSON `ready` / `reason` / `evidence`）、`buildDraftPrompt`（scene 只引用已有 `chapterId` / `locationId` / `cast`；chapter 输出 `title` / `goal` / `synopsis`）、`parseDirectorJson` / `parseWrapHint` 容错；openAIAdapter 与 runtimeScriptedAdapter 实现 `performWrapHint`（summaryModel 档位，temp 0.2）/ `performDraft`（temp 0.6）。`director.ts`：`askWrapHint`（不写库、不结束；进程内 WeakMap 缓存：同场同回合返回缓存，需至少 1 个新可用回合才再次评估；每场最多 3 次，超出返回缓存并 `limitReached`）、`listDirectorDrafts` / `generateSceneDraft`（以最近已结束场次为基准，可带 `baseSceneId`）/ `generateChapterDraft` / `updateDirectorDraft` / `confirmDirectorDraft` / `discardDirectorDraft`。草案阶段不写章 / 场 / 回合 / 事件；`normalizeSceneDraft` 引用校验（章存在、地点空或存在、cast 全为已有角色去重 ≤8、标题必填 ≤80）、`normalizeChapterDraft`（标题必填 ≤80）；AI 输出非法 → 502 且不新增草案；编辑标记 `edited` 并重跑引用校验；重抽仅替换最新且未编辑的同类型草案，已编辑草案保留并另存新草案；确认时再校验引用，场草案 `addScene({..., origin: "generated"})`（所属章若已 ended 则重新打开，旧场保持 done），章草案 `addChapter({..., origin: "generated"})`；确认 / 废弃后草案退出 active 列表；失败不改剧本数据，仍可手动新建章 / 场。HTTP：`POST /api/scripts/:id/scenes/:sceneId/wrap-hint`、`GET .../director/drafts`、`POST .../director/drafts/scene`（可带 `baseSceneId`）、`POST .../director/drafts/chapter`、`PATCH .../director/drafts/:draftId`（{payload}）、`POST .../director/drafts/:draftId/confirm`、`POST .../director/drafts/:draftId/discard`。前端：舞台 `.stage-actions` 新增「收尾建议」按钮（不自动结束；结果面板显示 ready / reason / evidence / 评估次数或缓存 / cooldown；ready 仅出现「结束本场…」按钮打开现有 EndSceneModal 二次确认；enterStage / goHome / 切分支 / 切场 / 结束清空）；编辑器新增「动态导演」Tab（`director-panel.tsx`）：草案列表（可切换已编辑旧稿）、下一场 / 下一章表单、生成 / 重抽、保存草案修改、确认落库、废弃；章 / 场行显示来源 manual / generated。`tests/m3-director.test.mts` 4 项；全量测试 78 项通过。
  - **M3-A 真实 UI 验证（2026-12-30，OpenKudo deepseek-v4.1-flash-1214）**：舞台点「收尾建议」第一次 35.5s →「还可以继续探索 / 第 1/3 次评估」+ 依据（s1 仍 open、回合 2 未变、未写事件）；立即再点 0.5s 返回「缓存 · 未再次评估」与「需至少产生 1 个新回合后再评估」；新增真实回合后第 2 次评估 16.4s 仍建议继续；再推进一回合后第 3 次评估 14.0s →「可考虑收尾 / 第 3/3 次评估」+ 依据，出现「结束本场…」按钮；点击只打开「结束本场 · 人物确认」弹层、s1 仍 open；点「确认结束本场」后真实 M2 场 / 章摘要生成。编辑器「动态导演」生成下一场草案（~12.5s，引用现有 c1 / tower 与 3 名角色、群像 2 条），编辑标题 / 目标保存（toast「草案已保存并标记为已编辑…」、API `edited: true`）；重抽（~70s）保留已编辑旧稿并另存新草案；确认旧已编辑草案 → 新场「灯塔地窖 · 账本与楼上的脚步声（我改）」`origin: generated`（场 2→3，章 / 回合 / 事件不变，旧场仍 done；「场」Tab 来源 manual / manual / generated）；生成下一章草案（~75s，「第三章 · 楼梯上的脚步」，`source.baseChapterId = c2`），编辑标题 / 梗概保存并确认 → 新章「第三章 · 楼梯上的脚步（改）」`origin: generated`（章 2→3，场 / 回合 / 事件不变；「章」Tab 来源 manual / manual / generated）；废弃剩余场草案 → active 清空、不创建内容；关闭编辑器后可切到新生成场次，舞台标题正确且「收尾建议」可用；控制台 0 错误；测试 / tsc / M0 验收 / Web 构建 / 来源审计 0 命中均通过。截图：`design/prototype/shots/m3-director-wrap-hint-1440.png`、`m3-director-drafts-1440.png`、`m3-director-chapter-1440.png`、`m3-director-origin-1440.png`、`m3-director-generated-stage-1440.png`。
  - **M3-A 边界**：收尾建议只作参考、不写库、不自动结束；每场最多 3 次、同回合返回缓存（缓存只在进程内 WeakMap，服务重启即清；按 `branch:scene` 隔离，不跨分支共享）；本场须未结束且至少有 1 个可用回合才可评估；模型不支持 / 失败 → 502 且不占次数；ready / reason 依提示词，模型可能误判，用户仍可随时手动结束。草案只在 `director_drafts`，不进入回合 / 事件 / 章场，确认后才创建且带 `origin = generated`；生成 / 重抽 / 确认时 AI 输出非法或引用不存在 → 502 / 400，不新增 / 修改草案（confirm 时重跑引用校验，若引用对象已被删除 → 400）；场草案确认不检查所属章是否 done（已 done 则重新打开）；重抽只覆盖最新且未编辑的同类型草案；草案为私有工作区，不随 `.lspkg` 导出、不参与分支；不做自动连续生成、不自动替用户创建章场；下一场草案以最近已结束场次为基准（或显式 `baseSceneId`），下一章无前置条件；提示词要求与既有事实 / 人物生死归档状态一致，但不做全自动语义一致性校验；草案表单的章 / 地点 / 人物下拉只提供现有 id，已失效引用显示「已失效引用」并须重选。

### 沉浸感与玩家视角（用户 2026-12-30 选定，按 1 → 2 → 3 → 4/5 → 7 → 10 顺序）

> 来源：2026-12-30 对「我的角色」的延伸讨论；用户选定以下七项。1–3 先做（复用现有 `playerCharacterId` / `knows` / 状态变化 diff）；4/5 其次；7 依赖 M2 摘要；10 只使用用户上传或内置素材（不引入文生图 / TTS，仍后置）。**进展（2026-12-30）：建议 1（M3-1）、建议 2（M3-2）、建议 3（M3-3）、建议 4/5（M3-4/5）、建议 7（M3-7）、建议 10（M3-10）已完成；动态章节导演（M3-A）已完成；沉浸感建议 1–10 全部完成，M3 生态中 PNG/CHARX 角色卡导入导出（M3-生态卡）已完成；剩输出后处理 / 快捷指令 / 演出配置模板 / 主题、严格知识模式、连续自动演出、人工评审。**

- [x] **建议 1 · 我的视角 / 导演视角开关（信息不对称；当前阶段只做普通用户体验层软锁）**：游玩默认以「我的角色」的认知呈现世界——右栏「线索与事实」只显示 ta 已知（`knows`）的事实、线索与关系变化，未知项留空 /「？？？」/ 传闻；`threads.note`、人物档案等可能带剧透的内容按视角隐藏；主演出提示词约束「未公开事实不得主动剧透」；顶栏可切「导演视角」（看全局），切回「我的视角」时警告 / 二次确认。**不防技术型剧透**：开发者工具、直接读快照 / 上下文检查器 / 解包剧本包得到全量信息是预期行为（快照与检查器当前保持全量）；后端按视角过滤返回、隐藏检查器全知内容、输出防泄露校验等属于更后期（产品稳定后再考虑，**不明确表示不做**）；与 M3「严格知识模式」衔接但不等价。验收：普通用户使用我的视角时默认不显示未公开事实 / 线索备注（界面层），导演视角恢复；不改变事件与事实真源。
  - **M3-1 落地与验证（2026-12-30）**：`packages/web/src/view.ts` 纯函数（defaultViewMode / resolvePlayerView / visibleFactsForView / visibleThreadsForView / visibleOthersForView / visibleDiffRows / relationshipsForView）；沉浸剧本 + 可用我的角色默认「我的视角」，导演剧本 / 无我的角色默认「导演视角」；顶栏 `.view-toggle` 双向 `window.confirm`（无我的角色点击只提示先设置）；「我的视角」下事实仅显示 `knows`，线索备注隐藏，他人档案 / tier / 目标 / 状况 / 携带 / 已知隐藏（只保留在场、地点、情绪、对你的关系），计划中人物隐藏；状态变化抽屉与回合「状态变化 · n」只留我的变化或他人对我的关系变化（`StateDiff.targetId`，撤销保留原始操作序号）；回合 `POST /turns` 与 `/retry` 的 `view: "player"` → `TurnRunner.playerView` → `buildStagePrompt` 仅在「有我的角色且我的视角」追加【我的视角】不主动剧透未公开事实 / 线索备注 / 他人秘密约束，`manifest.playerView` 记录；快照 / 上下文检查器 / 事件 / 事实真源保持全量。新增 `tests/m3-view.test.mts` 5 项（默认 / 回退、右栏过滤、diff 与 targetId、提示词、HTTP view 透传与快照全量），全量测试通过、`tsc`、`build:web`。真实 UI + OpenKodo `openkodo/deepseek-v4.1-flash-1214` 实测：初始导演视角；设置沉浸 + 我的角色雷伊后重新进入默认「我的视角 · 雷伊」；我的视角下角色 5 / 线索与事实 3（线索备注 0、已知事实 1/3、计划中魏斯隐藏）；双向切换 confirm 接受与拒绝保持；真实回合 `status: ok`、`manifest.playerView: true`，全部 12 项 diff 中玩家视角仅可见 2 项（雷伊得知事实，原序号 8/12、12/12），回复未出现未公开事实字符串；沉浸但取消我的角色 → 默认导演视角且点击提示先设置；控制台 0 错误。
  - **M3-1 边界**：只做普通用户体验层软锁（快照 / 上下文检查器 / `.lspkg` 仍全量，不防技术型剧透）；导演级操作按钮（撤销 / 分支 / 回退 / 编辑正文 / 设为我的角色等）未在「我的视角」下禁用；设定库 lore 原文未按视角隐藏；视角不持久化（每次进入按剧本默认：沉浸 + 我的角色 → 我的视角）；未做「进入沉浸剧本前锁定我的角色」；主演出约束依赖模型遵守（不是输出防泄露校验，属后置项）；swipe / 重算状态 / 手动编辑未接 view。
- [x] **建议 2 · 第二人称叙述 + 「你的」状态变化**：说者为「我的角色」时，主演出提示词要求以「你」称呼玩家角色（旁白 / 动作 / 对白中的指称），不得代 ta 行动；状态变化与关系变化面板优先显示涉及「你」的项，并用第二人称措辞（例：「塞拉斯对你的信任 −10」而不是第三人称的「雷伊对塞拉斯的信任」）。导演 / 旁白 / 其他角色说者保持原样。验收：以我身份发送的回合用「你」呈现；diff 以「你」显示玩家相关项；TTS 无关。
  - **M3-2 落地与验证（2026-12-30）**：`buildStagePrompt` 仅在 `player && req.speaker === player.id` 时追加【第二人称叙述】（旁白 / 舞台说明 / 对白在指称 ta 时必须用「你」，不写「雷伊」或第三人称；仍不得替 ta 行动 / 决定 / 写台词；优先于文风里的第三人称说明），导演 / 旁白 / 其他角色说者不加；回合 `manifest.secondPerson` 记录。`view.ts` 增 `prioritizeDiffRows`（涉及「你」的项置顶、保留原始操作序号）、`relationshipDiffParts / parseRelationshipSide / formatTrust`：状态变化抽屉在有我的角色时把涉及我的变化（`who` 用「你」）与他人对我的关系（「塞拉斯 对你的信任（neutral → wary）0 → -10」）置顶并用第二人称；导演视角全知时同样置顶 + 第二人称，其他项保持第三人称并保持原序；我的视角沿用 M3-1 可见子集。新增 `tests/m3-second-person.test.mts` 3 项（提示词条件、文案 / 置顶 / 原始下标、HTTP `manifest.secondPerson`），全量测试通过、`tsc`、`build:web`。真实 UI + OpenKodo `openkodo/deepseek-v4.1-flash-1214` 实测：以「我 · 雷伊」发一轮 → `status: ok`、9 blocks、`manifest.secondPerson: true`、`manifest.playerView: true`、usage 记录；正文 AI 输出用「你」4 次、`雷伊` 0 次（「你的手按上米拉的肋侧时…」）；本轮 3 项 diff（新增事实 / 雷伊得知事实 / 米拉得知事实）我的视角仅见 1 项「你 得知事实（操作 2/3）」，导演视角 3 项全部可见且「你 得知事实」置顶（`who`: 你 / 场记 / 米拉）；控制台 0 错误。
  - **M3-2 边界**：只改提示词与展示（不改事件 / 事实 / 校验）；关系第二人称文案依赖 `StateDiff.targetId`（M3-1 起的新事件才有；旧回合的关系 diff 退回通用「关系」展示）；不设置「我的角色」时不启用第二人称，导演 / 旁白 / 其他角色说者与文风保持原样；不持久化额外数据；TTS 无关。
- [x] **建议 3 · 每轮「轮到你了」＋可点选行动**：回合结束后提示「轮到你了」，给出 2–3 个有代价的推进选项（观察 / 追问 / 沉默 / 冒险等），点一下填入输入框或直接发送；建议不含代玩家角色的台词与决定，用户可不选建议自己写；建议生成失败不影响正回合。实现可用主演出附带建议字段（与正文分开校验）或独立的低成本调用；需配可关闭。验收：建议不自动替用户做决定；关闭或无建议时行为如原样。
  - **M3-3 落地与验证（2026-12-30）**：独立接口 `POST /api/scripts/:id/suggestions`（body `{sceneId, turnId?}`；按运行分支校验最新回合；场景未结束、我的角色有效、`turnId` 必须是最新回合、最新回合属于该场；否则 400 / 409 / 404 / 501 / 502）。只用玩家可知信息构建 `buildSuggestionPrompt`：`knows` 的事实、未结线索标题（不含 note）、在场角色名、我的目标 / 携带、当前场最近 2 条通过回合的输入与正文；不注入未公开事实 / 线索备注 / 他人状态。`llm.ts` 增 `SuggestionRequest / SuggestionOption` 类型、可选 `performSuggestions?`、`buildSuggestionPrompt`、`parseSuggestionOptions`（严格 2–3 条、text ≤80、cost ≤60、容忍 markdown 包裹、最多 3 条）；OpenAI 适配器走 `summaryModel` 档位非流式调用；运行时 / 脚本化适配器有确定性选项。**不写库、不改回合 / 事件 / 事实**；模型失败或解析失败 502。前端 `api.suggestions`；`submitTurn(opts?: {text, speaker})` 成功后若有可用我的角色且在场、场未结束、建议开关开启，异步请求建议（`suggestionSeq` 防过期；失败静默不显示、不影响正回合）；`resetSuggestions` 在进入舞台 / 回首页 / 切分支 / 切角色 / 开始新一轮时清空。回合区与输入区之间渲染 `.turn-suggest`「轮到你了 · 角色名」+ 2–3 个带代价选项：点击选项切说者为我的角色、填入输入框并聚焦；每项右侧「发送」直接以我的角色提交；`composer-hint` 增「行动建议：开/关」（`localStorage["lsp-suggestions"]`，默认开），区块内「关闭行动建议」同样关闭；关闭 / 无建议时区块隐藏，行为如原样；开关跨刷新持久。新增 `tests/m3-suggestions.test.mts` 4 项（提示词与解析边界；HTTP 200 捕获请求仅含 knows 事实 f1 与线索标题、不含未公开真相、不写回合 / 事件 / 事实；400 / 409 / 404；建议 502 后正回合与事件不变且后续正常建议 / 回合可用），全量测试通过、`tsc`、`build:web`。真实 UI + OpenKodo `openkodo/deepseek-v4.1-flash-1214` 实测：以「我 · 雷伊」发一轮 `status: ok`（8 blocks、`manifest.playerView / secondPerson` 为 true）后出现「轮到你了 · 雷伊」+ 3 个带代价选项（如「绕到灯塔背面湿砖处，查看地窖的锁 · 代价：离塞拉斯一段距离，脚夫的低语未必听得清」，无台词引号）；点击第一项 → 输入框为该文本、焦点回输入框、说者「我 · 雷伊」；点击该项「发送」→ 第 4 回合 `status: ok`、9 blocks、speaker=rai、input 为该建议文本；随后又生成下一轮 3 个带代价选项；关闭「行动建议」→ 建议条立即消失、开关显示关、`localStorage` 为 `off`；刷新重进仍为关且无建议条；重新开启显示开 / `on`（不自动为旧回合请求）；控制台 0 错误。
  - **M3-3 边界**：独立调用 / 只展示；不写库、不改正回合 / 事件 / 状态；失败只导致不显示建议（前端静默隐藏），不影响已落库回合；建议用 `summaryModel` 档位（可配为低成本，未新增模型配置）；前端仅在我的角色存在且在本场在场时请求 / 展示（后端校验我的角色有效，不强制在场）；只基于最新回合，前端按 `turnId === 最新回合 id` 匹配；建议不持久化（刷新后不显示，直到下一回合再生成）；关闭开关存浏览器 localStorage；建议的「不代写玩家台词 / 决定」依赖模型遵守提示与解析（无输出后校验）；无自动演出 / 语音（TTS 后置）。
- [x] **建议 4 · 用户 persona（跨剧本的“你”）**：本地持久用户档案——称呼、名字、代词、口头禅、雷点 / 扮演偏好，独立于剧本内的「我的角色」；在规则预算内注入上下文，NPC 可用设定称呼叫「你」。验收：多个剧本共用同一 persona；不设置时无影响；导出剧本包默认不携带（设置里可选）。
  - **M3-4 落地与验证（2026-12-30）**：`persona.ts` + settings 表全局 key `persona`（跨剧本共用；不设置时为空、不注入）；`GET / PUT /api/settings/persona`（合并式保存、空串清除该字段；长度上限 name/address 60、pronouns 40、catchphrase 120、petPeeves/playPreferences 300）；`buildContext` 新增可选 `persona`，`personaLineForContext` 生成【用户档案】（称呼 / 名字 / 代词 / 口头禅 / 雷点 / 扮演偏好 +「NPC 对白可用『称呼』称呼用户（玩家角色）」），**仅在规则预算剩余内注入**（预算不足则 dropped「用户档案」、不挤占既有规则；不设置 / 空档案与无 persona 上下文逐字段完全一致）；`TurnRunner` 每次读取全局 persona 传入上下文。`.lspkg`：`exportScriptPackage(repo, scriptId, { includePersona?: boolean })` 默认不带 `persona.json`，仅 `GET /export?includePersona=1` 且 persona 非空时写入（manifest.files 记录 sha256）；导入带 `persona.json` 的包会归一化后写入本机 settings persona（响应 `personaImported: true`），默认包不改本机档案。前端 `PersonaModal`（首页 / 舞台顶栏 / 侧栏入口）编辑六项 + 「导出剧本包时携带用户档案」复选框（localStorage `lsp-package-persona`，默认关；导出按钮据此传 `includePersona`）。新增 `tests/m3-persona-monologue.test.mts` 中 persona 4 项（上下文预算内注入 / 不设置无影响 / 多剧本共用、HTTP GET/PUT 与回合注入、包默认不带与可选携带及导入恢复、包 HTTP），全量测试通过、`tsc`、`build:web`。真实 UI + OpenKodo `openkodo/deepseek-v4.1-flash-1214` 实测：弹层保存「称呼 小岚 / 名字 阿岚 / 代词 ta / 口头禅 慢慢来，别急 / 雷点 不要叫我老板 / 扮演偏好 轻松悬疑，别太血腥」并落库、勾选导出携带写入 `lsp-package-persona=on`；真实回合 `status: ok`、6 blocks、`manifest.playerView / secondPerson` 为 true，`manifest.systemText` 包含【用户档案】全部字段与「NPC 对白可用『小岚』称呼用户」，米拉实际对白「小岚，慢慢来，别急。门就摆在那儿…」（称呼与口头禅都被使用）；控制台 0 错误。
  - **M3-4 边界**：persona 独立于「我的角色」（全局、只存本机 settings；默认不进 `.lspkg`、不进冒险书）；注入在「必带 1 规则段」但受 rules 预算裁剪（预算不足整段放弃并记 dropped），会占用规则 token；模型是否实际使用称呼 / 口头禅取决于模型（提示为「可用」）；导入带 persona 的包会覆盖本机用户档案（`personaImported` 标记）；不含 persona 的包不影响本机档案；「导出携带」偏好存浏览器 localStorage。
- [x] **建议 5 · 内心独白**：输入区增加「心声 / 内心独白」模式：只对玩家可见，不进入 NPC 可感知的对白 / 舞台正文；模型若读取，只能作为「你心里知道」的私密信息，不得把它写成公开台词或据此让 NPC 知晓。保存为仅本角色可见的记录（默认不影响状态）。验收：独白不出现在公开正文 / 其他角色内容；只出现在玩家私密记录；可回看 / 删除。
  - **M3-5 落地与验证（2026-12-30）**：schema v6 新增表 `inner_monologues(id, script_id, branch_id, scene_id, character_id, text, created_at)` + 索引；`Repo.listMonologues / addMonologue / deleteMonologue` 按 剧本 / 分支 / 我的角色 读写；HTTP：`GET /api/scripts/:id/monologues`（无我的角色返回空列表；只返回当前分支、当前 `playerCharacterId` 的记录）、`POST .../monologues { sceneId, text }`（有效我的角色 + 未结束场次，text 非空 ≤1000；201；不写回合 / 事件 / 状态）、`DELETE .../monologues/:monoId`（校验分支与当前我的角色，找不到 / 非本人 → 404）；`TurnRunner`：仅当 `playerId && input.playerView === true` 时取当前场最近 3 条心声，拼入主演出 `systemText` 的【你的心声（仅你可见，其他角色不可知）】块（≤280 字）并记 `manifest.privateNoteCount`；不进入公开 blocks / 场记 / 事件 / stateResult；非我的视角不读取。前端：输入区新增「本轮说者 / 本轮心声」模式（`心声 / 独白` 与 `返回行动 / 对白` 按钮，仅我的角色存在时显示；心声模式隐藏说者 chip 并显示「我 · 角色名（仅你可见）」+ 专属 placeholder + 保存 aria），`submitMonologue` 调 `api.addMonologue`；右栏新增「心声」Tab（仅 `isPlayerView && 我的角色` 显示与加载；切导演视角自动回角色 Tab 且清空；显示场次标题、时间、正文、删除按钮与空态）；`api.monologues / addMonologue / deleteMonologue`。新增 `tests/m3-persona-monologue.test.mts` 中 monologue 3 项（HTTP 校验 / 不写库 / 分支与角色隔离 / 删除、TurnRunner 私密注入且非我的视角不读取 / 公开与场记与事件不含心声），全量测试通过、`tsc`、`build:web`。真实 UI + OpenKodo 实测：我的视角切「心声 / 独白」→ placeholder「写下『雷伊』的心里话（仅你可见，不会出现在舞台正文，不影响状态）…」/ aria「保存心声（仅你可见）」；记录「我怀疑塞拉斯在撒谎，钥匙一定不在他身上。」→ toast「已记下你的心声（仅你可见）」、输入清空、turns 3 / events 3 不变、feed 不含该句；右栏「心声 1」显示记录（旧码头、时间、正文、删除）；切导演视角心声 Tab 消失（角色 6 / 设定 3 / 线索与事实 7）、切回我的视角恢复「心声 1」且 Tab 自动回到角色；切回行动模式发送公开回合（`speaker=rai`、input「我盯着塞拉斯的手，什么也没说。」）→ 第 4 回合 `status: ok`、6 blocks、`turns/events` 4、`manifest.privateNoteCount: 1`、`manifest.systemText` 含【你的心声（仅你可见，其他角色不可知）】与该心声、公开正文不含心声原句、同时仍注入 persona（米拉对白「小岚，慢慢来，别急。…」）；删除心声 → toast「已删除这条心声」、列表空态、API `monologues: 0`、turns / events 仍 4/4；控制台 0 错误。
  - **M3-5 边界**：心声是仅当前我的角色与当前分支可见的私密记录（无我的角色 GET 空；非本人记录不可见且 DELETE 404，切「我的角色」后旧角色心声不再可见）；保存心声不发主演出 / 场记调用、不产生回合 / 事件 / 状态；「我的视角」公开回合读取当前场最近 3 条心声作为私密 system 提示，非我的视角不读取；心声文本因此会进入该回合 `manifest.systemText`（内部全量、不防技术型读取），但不进入公开 blocks / 输入 / stateResult / 事件，且提示要求模型不得引用或让 NPC 知晓（依赖模型遵守）；心声不进 `.lspkg` 与冒险书；schema v6（旧库自动建表）；UI 心声模式与 Tab 只在有我的角色时可用。
- [x] **建议 7 · 章末第一人称回顾**：依赖 M2 摘要；章末 / 场末生成「你的角色视角」的回顾（你做了什么、选择造成的后果、未解线索、关系变化），不是第三方摘要；按玩家可知范围（或当前视角）生成；可重生成 / 编辑；与 M2 摘要共用来源（事件 / 回合区间）。验收：每章结束可生成；以「你」叙述；我的视角下不泄漏角色未知事实。
  - **M3-7 落地与验证（2026-12-30）**：复用 `summaries` 表（不改 schema）：第一人称回顾以 `kind = "recap:<角色id>"` 按当前玩家角色存储、`scope = chapter / scene`、`refId` 仍为章 / 场 id；`SummaryMeta.kind` 放宽为 string；`Repo.getRecap`；`saveSummary` / `getSummaryMeta` 的 `kind` 参数放宽（只有 `kind === "final"` 才写回 `scenes.summary` / `chapters.summary` 并进 FTS，recap 不进 FTS、不影响 M2 摘要）。`summaries.ts` 新增 `generateSceneRecap / generateChapterRecap`：场末要求 `scene.state === "done"`；章末要求 `chapter.state === "done"` 或本章所有场次都 done；必须当前 `playerCharacterId` 有效；素材 = 该场 / 章全部可用回合的公开正文（`renderTurnText`，`clipForSummary` 5000 token）+ 仅玩家可知的 `【玩家角色】` 名字 / `【你已知的事实】`（仅 `knows`）/ `【未结线索】`（仅标题）/ `【你的目标】` / `【你的携带】` / `【你与他人的当前关系】`；**不包含**未公开事实、线索 `note`、其他角色状态 / 档案、第三方 M2 摘要；`buildSummaryPrompt(kind:"recap")` 要求以第二人称「你」写第一人称回顾（不是中立的第三方摘要），围绕你做了什么 / 选择后果 / 还没解开的线索 / 关系变化，最多 280 字，不得编造或泄漏未给出的隐藏事实 / 线索真相 / 他人秘密；`cleanSummary` 去「回顾 / 章末回顾 / 场末回顾 / 第一人称回顾：」前缀。来源区间沿用 `rangeOfTurns`，与 M2 同章 / 场 final 摘要一致。HTTP：`POST /api/scripts/:id/chapters/:chapterId/recap`、`POST .../scenes/:sceneId/recap`（生成 / 重生成，覆盖同角色回顾并保持区间）；`PATCH` 同路径 `{ text }`（编辑已有回顾，保留来源区间与 model；空 / >1800 → 400；未生成 / 非当前角色的回顾 → 404）；未结束 / 无我的角色 → 400。`buildSnapshot` 按当前我的角色给 chapters / scenes 附 `recap / recapMeta`（无我的角色 / 其他角色为 null）。前端编辑器「章 / 场」行新增 `.recap-block`（来源事件区间、生成 / 重生成按钮在无我的角色或未结束时禁用并提示、已有回顾 textarea + 保存回顾；textarea `key` 绑定回顾文本使重生成后刷新）；`api.generateChapterRecap / generateSceneRecap / updateChapterRecap / updateSceneRecap`；我的视角舞台在章头后显示 `.chapter-recap`「章末回顾 · 你的视角」卡片（导演视角隐藏）。新增 `tests/m3-recap.test.mts` 4 项（提示词；章末前 400 → 结束本场后生成成功且来源区间与 M2 章摘要相同、素材仅玩家可知且无隐藏事实 / 线索备注 / 第三方摘要；场末回顾 + 重生成 + 编辑 + 校验；我的角色隔离 / 无我的角色 400 与快照 null / 切回原角色保留），全量测试通过、`tsc`、`build:web`。真实 UI + OpenKodo `openkodo/deepseek-v4.1-flash-1214` 实测：结束第一场（`s1 done`，M2 场 / 章摘要生成，来源 #1–#2）→ 编辑器「章」行「生成章末回顾」得到「你带着钟楼黄铜钥匙去了旧码头。当着米拉和塞拉斯的面，你直接说出了要找的东西：灯塔账本，三天前就不见了……谁换了地窖的锁、钟楼钥匙又是什么来历，这两件事还压在你心里。」（3 次「你」，无隐藏事实 / 线索备注，`recapMeta.kind = "recap:rai"`，来源区间与章 `summaryMeta` 一致）→ 编辑加一句「保存回顾」toast「章末回顾已保存」、API recap 更新、区间与 summaryMeta 不变、textarea 同步 →「重生成章末回顾」得到新文本「夜深了，你在旧码头与米拉、塞拉斯碰头……你身上还带着那枚钟楼的黄铜钥匙，它的来历也没弄清。」（4 次「你」，无隐藏事实命中，区间仍 #1–#2）、textarea 即时刷新 → 关闭编辑器后我的视角舞台显示「章末回顾 · 你的视角 / 第一章 · 雾港」卡片，切导演视角隐藏（count 0）、切回我的视角恢复（count 1）；控制台 0 错误。
  - **M3-7 边界**：回顾在 `summaries` 表但 `kind = "recap:<角色id>"`，不写回 scenes / chapters.summary、不进 FTS、不影响 M2 final / memory；按角色隔离（切换我的角色后旧回顾不可见、编辑 404；无我的角色生成 400、快照 null）；仅场结束 / 章结束后可生成（章：`chapter.state === "done"` 或本章所有场 done）；不自动生成（需在编辑器点击生成 / 重生成或调用 API），不阻断结束本场；素材只来自当前分支的公开回合正文 + 玩家可知信息，「不泄漏未给出的隐藏事实」依赖 summaryModel 遵守提示（无输出后校验）；使用现有 `summaryModel` 档位；`.lspkg` 的 `summaries.json` 含现有 recap 行（导入随 summaries 带入、按角色 kind 保留）；舞台卡片仅我的视角显示，生成 / 编辑在「编辑剧本资料 → 章 / 场」；与 M2 章 / 场 final 摘要共用同一回合 / 事件区间（`rangeOfTurns`）。
- [x] **建议 10 · 场景氛围层**：场头 / 章幕可选背景图（用户上传或内置素材）、章 / 场转场（标题、地点、时间变化动画）、可选 BGM / 环境音（可静音，默认不自动播放外链资源）、角色头像 / 立绘可选上传；素材存本地、限体积；不做文生图 / TTS（仍后置）。验收：无素材时保持现样式；移动端不溢出；可一键静音 / 关闭。
  - **M3-10 落地与验证（2026-12-30）**：schema v7 新列：`chapters.background`（章幕背景）、`scenes.background` / `scenes.ambient`（场头背景 / 场次环境音）、`characters.avatar`（头像 / 立绘），均 TEXT NOT NULL DEFAULT ''（`ensureColumn` 幂等补列，新库同样补列）；`Repo.listChapters/listScenes/listCharacters` 映射与 `updateChapter/updateScene/updateCharacterMeta` 接受这些字段；`GET /api/scripts/:id` 快照 / `.lspkg` 导出携带；`.lspkg` 导入的 characters / chapters / scenes INSERT 分别带入 avatar / background / background + ambient。HTTP 校验：`background` 允许空 / `preset:<a-z0-9->{1,24}` / png·jpeg·webp·gif base64 data URL（≤2MB，复用 `normalizeCover`），否则 400；`ambient` 仅 `"" | fog | rain | drone`，否则 400；`avatar` 同图片 data URL 规则（空串清除）；普通 PATCH 字段不受影响。`packages/web/src/atmosphere.ts`：4 个内置背景预设（`preset:fog` 海雾码头 / `preset:rain` 夜雨窗灯 / `preset:ember` 炉火余温 / `preset:snow` 雪原远山，全部本地 SVG `data:image/svg+xml;charset=utf-8,…`，无外链）与 3 个环境音预设（fog 海雾风 / rain 夜雨 / drone 钟楼低鸣）；`backgroundImageFor(value)` 支持预设 / 图片 data URL，空 / 未知预设 / http 外链返回空串（保持现样式）；`ambientLabel / isAmbientPreset`。`packages/web/src/ambient.ts`：完全本地的 WebAudio 合成环境音（棕 / 白噪声 + 滤波与慢 LFO 风压、白噪声高通 + 低通雨声、低频正弦 + 低通噪声钟楼低鸣），无外链资源、必须用户点击才启动（默认关）、`stop()` 渐隐并关闭上下文。`App.tsx`：`ambientOn` 默认 false + `ambientSceneKeyRef`，舞台 `.stage-actions` 增「♪ 环境音：开/关」按钮（aria-pressed；无环境音时 disabled + title「本场未设置环境音…」），`toggleAmbient` 开 / 静音并 toast「环境音已开启：夜雨」/「环境音已静音」；`enterStage / goHome` 停止并归零；切换场次 / 环境音设置变化时已开启则自动切换音色。场头背景：`sceneBgImage` 存在时 `<header className="stage-head has-bg">` 内联 `linear-gradient(...), url(...)`（无素材不添加类 / 样式 → 原样式不变）。章 / 场转场：`sceneTransition` 在进入 / 切场次时触发，`.scene-transition` 显示章名 / 场名 / 地点·时间（优先章幕背景再场头背景），CSS `@keyframes sceneCurtain` 1.6s 渐显淡出、1.7s 后卸载，`prefers-reduced-motion` 不显示。角色头像：在场角色 chip、对白头像、右栏角色卡渲染 `<img>`（无则首字）；`manage.tsx` ScriptEditorModal 新增「人物」Tab：每人头像预览 +「上传头像 / 立绘」+「移除头像」（复用 `fileToCover` 压缩 JPEG ≤2MB → `api.updateCharacter`）；章 / 场行新增 `.atmo-field`：预览、背景预设下拉、上传图片、移除背景；场行另有「环境音」下拉（选中即 `api.updateScene` 保存 + onReload + toast）；`api.updateCharacter` 新增；web types 增 background / ambient / avatar。CSS：`.stage-head.has-bg`、`.scene-transition*`、`.stage-actions .ambient-toggle.on`、`.avatar img / .char-avatar img`、`.atmo-*`、`@media (prefers-reduced-motion)` 与 `max-width:720px`（转场标题 19px、场头 padding、预览宽 100%、select 可换行）。新增 `tests/m3-atmosphere.test.mts` 3 项（内置素材仅本地 data URL 无外链 / 空与未知回退 / 环境音预设工具；默认无素材字段为空 → PATCH 章·场背景 / 环境音 / 头像保存回读、外链 / SVG / 非法环境音被拒、清除；`.lspkg` 导出导入往返保留章幕 / 场头背景、环境音、头像）+ v7 迁移测试；全量测试通过、`tsc`、`build:web`。真实 UI 实测：进入舞台 320ms 出现 `.scene-transition`「第一章 · 雾港 / 旧码头 / 旧码头 · 深夜」，1.9s 后消失；编辑器「场」Tab 选项为「无背景 / 默认样式 + 4 预设」「无环境音 / 海雾风 / 夜雨 / 钟楼低鸣」，选场头预设 `preset:fog` toast「场头背景已设置」、选环境音 `rain` toast「环境音已设置」、上传本机 PNG → JPEG data URL（6675 字符，`data:image/jpeg;base64,…`）toast「背景已更新」、恢复 `preset:fog`；「章」Tab 选 `preset:ember` toast「章幕背景已设置」；「人物」Tab 上传头像 → data:image/jpeg（6675 字符）toast「头像已更新」、行内 `.char-avatar img` 预览；关弹层后 `.stage-head.has-bg` 为 gradient + 内置 SVG data URL，环境音按钮「♪ 环境音：关」→ 点按「♪ 环境音：开」aria-pressed=true / toast「环境音已开启：夜雨」→ 再点「♪ 环境音：关」/ toast「环境音已静音」；在场 chip / 对白 / 角色卡各显示 1 个头像 img；切到第二场转场「第二章 · 退潮 / 潮汐线以下 / 旧码头 · 凌晨」1.6s 后消失且该场无背景 → `.stage-head` 无 `has-bg`（保持现样式）；重新进入带素材的第一章 → 转场 style 含章幕背景 SVG、`has-bg` 恢复正常；移动端 390px：`innerWidth=390 / scrollWidth=390` 无横向溢出，`hasBg=true` 时 headRight 364、环境音按钮 right 126 在视口内；控制台 0 错误。
  - **M3-10 边界**：schema v7（1.0 前可直接改表；旧库自动补列）；背景 / 头像仅接受 png·jpeg·webp·gif base64 data URL（≤2MB，本机 canvas 压缩为 JPEG）或 4 个内置预设（服务端正则允许任意 `preset:<id>`，未知预设前端 `backgroundImageFor` 返回空 → 保持现样式）；http / svg / 其它格式外链一律拒绝；环境音为内置 WebAudio 合成（海雾风 / 夜雨 / 钟楼低鸣），**无用户上传 BGM、无外链资源、默认关、必须点击才播放**（浏览器自动播放策略；刷新 / 重进默认关，开关不持久化）；离场停止，切场已开启则切换音色，无环境音场次按钮 disabled；转场 1.6s CSS 动画（`prefers-reduced-motion` 隐藏）；背景只作用于当前场头与转场覆盖层（非全站背景），无素材字段为空且不加 `has-bg`；头像显示于在场 chip / 对白 / 角色卡（其他人物行仍首字）；不做文生图 / TTS（后置）。

## M4 后置（视使用反馈再排期）

- [ ] **剧本工坊（原候选 B；排期 M4，依赖 M3 的动态章节与我的视角体验层）**：先轻量版——LLM 抽卡生成可编辑剧本种子（开幕 / 结局目标 / 公开人物简介 / 第一场 / 隐藏真相）→ 选「我的角色」→ 进入第一场并默认「我的视角」。
- [ ] **防技术型剧透的后置项（产品稳定后再考虑，不是明确不做）**：后端按视角过滤返回、隐藏上下文检查器全知内容、输出防泄露校验、严格知识模式按角色调用。
- [ ] Electron/Tauri 桌面壳；多供应商原生适配器；插件 / 模组系统；向量检索；语音 / 图像 / 地图；联机。

## 玩法设计预案与排期（原「待评估候选」；2026-12-30 已排期）

> 来源：「把章节导演委托给 LLM，让章节动态地活起来」与「剧本工坊：LLM 抽卡 + 挑选人物 + 锁定我的视角」。以下设计预案与依赖说明保留；**A 动态章节导演已在 M3 实现并验收（M3-A，2026-12-30，见上方施工进展与 docs/DESIGN.md §19.8）；B 剧本工坊 → M4**（B 依赖 A 与「我的视角」体验层）。B 尚未实现，细节在排期实现前可调整。

### A. 动态章节导演（LLM 提醒结束本场 → 用户确认 → LLM 生成下一场 / 下一章）（M3-A 已完成，2026-12-30）

**结论：可行；已作为 M3-A 实现并验收（2026-12-30；实现与验证见上方施工进展与 docs/DESIGN.md §19.8）。** 先做「本场结束建议 + 下一场草案」，再做「下一章」；下述风险与边界保留作设计记录。 复用现有章 / 场表行、`Repo.addChapter / addScene / updateScene`、场末 `end-preview / end`；风险中等，核心不在「让模型写下一场」（结构生成本身不难），而在**前文记忆、用户控制权、一致性、可回退**。

- **前置：前文不在现有上下文里。** 上下文的 `recent` 只带本场最近若干回合，`summaries` 字段存在但**摘要尚未自动生成**（`summaryModel` 已配置未调用；章 / 场 `summary` 靠手填），超预算还会裁剪最旧原文。没有 M2 的场末 / 章末摘要、压缩与 FTS 检索，生成下一场 / 章会缺前情、失忆或超预算。→ 必须先做 M2。
- **离场 / 达标无法机器判断。** `scene.goal / exitCondition` 是自由文本，没有条件求值器；用户「明确离开当前场景」也要 NL 理解。LLM 的「可以结束了」只能是建议——需带理由与依据、走独立通道或主演出附加 `directorHint`（与正文分离校验）、有冷却 / 每场触发上限；**只有用户确认才可调用 end**，不能自动结束、不能抢导演权。误判会打断探索，所以默认非阻塞提示。
- **生成结构需要可审、可退、可重抽。** 新章 / 场要产出标题、地点、时间、氛围、目标、在场人物、进入 / 退出条件、初始线索；必须过引用校验（章节 / 地点 / 角色存在，新地点 / 新人物走既有引入限制）→ **先存草案** → 用户确认才落库；`chapter / scene` 表目前没有来源字段，需加 `origin`（manual / generated）并支持「重新生成 / 废弃草案」；生成失败或取消不能污染当前场（当前场保持 done 或未结束均可）。用户的修改不能被下次生成覆盖。
- **一致性无法全自动保证。** 与已发生事件、死亡人物、已归档人物、未结线索、事实不能冲突；schema + 引用校验只保结构，语义一致性靠注入摘要 / 事实 / 线索 + 用户确认。建议生成用便宜模型档位、异步进度、失败回退手动新建章 / 场。
- **与分支 / 回退的关系。** 动态生成应伴随可回退的记录（生成了哪一场、来源）；M2 的分支 / 回退 UI 完成后更稳；至少「草案未确认不进历史」。
- **建议形态与顺序**：M2 完成后 → 场末摘要生成 → 每轮可选的「本场可收尾」建议（用户确认）→ 现有 `end-preview / end` 结束本场 → LLM 依据摘要 + 事实 / 线索 / 人物状态生成「下一场草案」→ 用户确认 / 编辑 → 开始；之后再做「下一章」与章末回顾。

### B. 剧本工坊（LLM 抽卡 → 开幕 / 终局目标 / 人物挑选 → 进入并锁定我的视角）

**结论：可行，但工程量与风险都更大；已排期 M4（依赖 M3 的 A 与「我的视角」体验层），先做轻量版。** 可复用：`createScript` 可写入完整剧本种子（meta / characters / locations / chapters / scenes / lore / threads / facts）；`ScriptMeta.playerCharacterId`（我的角色）已有；`knows` 能表达谁知道哪些事实；脚本化适配器可写确定性测试；工坊产物仍可用现有编辑器修改。

- **生成质量与结构校验。** 一次抽卡要产出开幕剧情 / 终局目标 / 可选人物（公开简介）/ 第一场 / 隐藏真相（事实、线索、秘密）。LLM 结构化输出容易漂移：需要 JSON schema + 引用校验（地点 / 人物 / 章场 id 合法）、重试与「重抽」，以及题材 / 基调 / 长度限制；没有底稿时质量方差大，**生成结果必须是可编辑草案**，并限制新增人物 / 设定条数。
- **「锁定我的视角」与防剧透的定位。** 现在剧本快照（`GET /api/scripts/:id`）与上下文检查器全量返回 / 展示人物档案、事实、线索、线索备注、全部回合及 manifest 里的完整 system 提示词；`threads.note` 可能直接剧透（演示剧本的线索备注就写着真相），首页「剧本介绍」（`ScriptMeta.intro`）默认也是作者写的全知梗概——工坊必须把**公开引子**与**隐藏真相**分开（intro / 人物公开简介只放公开内容，真相只进隐藏事实 / 线索，绝不进首页与公开简介）。**按 2026-12-30 决策：当前阶段不防「技术型剧透」**——开发者工具查看、解包剧本包、直接读快照或上下文检查器得到全部信息是预期行为；沉浸只做面向普通用户的**体验层软锁**：默认「我的视角」界面隐藏 + 提示词约束未公开事实不得主动剧透 + 切导演视角警告 / 二次确认。后端按视角过滤返回、隐藏检查器全知内容、输出防泄露校验（LLM 意译泄密只能靠检测兜底，无法 100% 保证）以及硬锁（API 层拿不到全知）都属于**更后期、产品稳定后再考虑**的事项，**不明确表示不做**。
- **隐藏真相的数据模型。** 需明确区分「玩家已知 / 某角色可知 / 世界真相（未公开）」：现有 `knows` 只表示“知道哪些事实 id”，事实本体是全局的，`certainty` 是可靠度不是公开度；工坊要定义初始玩家 `knows` 子集与未公开事实 / 线索 / 秘密，并避免把隐藏事实当成所有在场角色都知道注入状态卡。可能要新增字段 / 约束（1.0 前可直接破坏性改 schema，无需兼容迁移）。
- **随机性与版权 / 内容边界。** 抽卡随机出题（重抽可复现用 seed）；要避开既有 IP / 外部作品仿写（提示词约束 + 用户可见「由模型生成、可编辑」标注；来源审计脚本查不到生成文本，需政策 + 人工抽检）；内容分级 / 安全边界也要先定。
- **体验与成本。** 一次工坊可能 2–4 次生成（梗概 → 人物 → 第一场 / 隐藏真相）+ 重抽，需要进度（SSE）/ 超时控制 / 失败回退 / 用摘要模型档位计费；等待过久会掉体验。
- **与动态章节共用一致性。** 工坊产出的剧本文本一旦进入游玩并开启 A 的动态推进，必须共用同一摘要 / 事实 / 线索来源，否则越写越偏。
- **建议形态（轻量 MVP）**：工坊抽卡生成**可编辑剧本种子**（标题 / 开幕 / 终局目标 / 数位人物简介 / 第一场 / 少量隐藏事实）→ 用户重抽 / 编辑确认 → 从人物里选「我的角色」→ 进入第一场并默认「我的视角」（前端体验层隐藏 + 提示词约束 + 切导演视角二次确认；当前不防技术型读取）。完整版依赖 A、建议 1、M2 摘要 / FTS；后端按视角过滤等防泄露能力后置到产品稳定后再评估。已排期 M4；先轻量版。

### 两个候选的共同结论

- 现有架构（事件流 → 状态投影、事实 / 线索 / 人物表、章 / 场 CRUD、我的角色、`knows`）能承载这两个方向；**不需要推翻模型**。
- 真正要先补的是 M2 的摘要 / FTS / 压缩与回退（A 需要）；以及「我的视角」的体验层信息隔离（B 需要，且能同时服务 M3 建议 1；后端过滤等后置）。
- **排期（已定）**：M2（M2-1 长程记忆 → M2-2 回放 / 分支 / 回合编辑 → M2-3 流式与成本 → M2-4 剧本类型与私有剧本包）→ M3（生态与打磨 + 沉浸感 1 / 2 / 3 / 4 / 5 / 7 / 10 + A 动态章节导演）→ M4（B 剧本工坊 + 防技术型剧透后置项）。两者都**不自动替用户做决定**：结束本场、生成章场、重抽、切导演视角都要用户确认。

## 剧本类型与剧本包（2026-12-30 排期：M2-4；未开工）

> 来源：2026-12-30 讨论记录。**只确立方向与边界，本阶段未实现**；**排期 M2-4**（M2 长程记忆核心、回放分支、流式成本之后），设计与规矩见 [DESIGN.md](docs/DESIGN.md) 第 17 节。

### 剧本分两类（工作名）

- **导演剧本**（Director Script，`director`）：现在这套玩法。你是导演 / 编剧席，全部信息可见（全知视角），可下导演指令、可扮演任一在场角色、可自由改世界与章场。**缺省类型**（新建；1.0 前可直接破坏性变更，不承诺旧库 / 旧包兼容）。
- **沉浸剧本**（Immersive Script，`immersive`）：工坊或作者写给他人玩的沉浸本。以「我的角色」为中心，默认「我的视角」（只按 ta 可知的看世界），章节 / 场可由 LLM 建议后动态推进；可切「导演视角」，但提示破坏沉浸（二次确认）。
- 两类共用同一事件流 / 状态 / 章节数据模型，差异在默认视角、默认设置（我的角色、章节生成）、界面呈现与体验约束；不是两套引擎。**作者也可以写沉浸剧本发布给别人玩**。
- 规划字段：`ScriptMeta.mode?: "director" | "immersive"`（缺省 `director`；存 meta JSON，1.0 前可直接改结构、不写兼容迁移；随剧本包导出；剧本文库 / 卡片 / 介绍显示类型并可筛选）。**「传统剧本」不再作为名称**（工作名可最终定稿时调整）。
- 现状：还没有 `mode` 字段；`playerCharacterId`（我的角色）已有——任何剧本现在都可设置我的角色；沉浸剧本把它作为默认必需项之一（进入前选人 / 锁定）。

### 剧本包私有格式（多 JSON 文件 + 资产；规划）

- 现在导出是单文件 `.script.json`（快照 + events + cover data URL）。规划改为**私有归档包**（工作扩展名如 `.lspkg`；容器与压缩实现排期时定）：每个部分独立 JSON，便于人读、diff、局部导入与版本演进；不追求 ST 兼容。
- 规划目录（示例，实现前先定 schema 与版本）：`manifest.json`（format / version / 类型 / 标题 / 创建时间 / 内容清单与校验）、`script.json`（meta：intro、封面引用、rules、mode、playerCharacterId 等）、`chapters.json`、`scenes.json`、`characters.json`（人物卡 + 人物表元数据 + 初始状态）、`locations.json`、`lore.json`、`threads.json`、`facts.json`、`turns.json`、`events.json`、`assets/`（封面、头像、背景、音频等文件）。
- 约束：带 `version` 与校验；导入时校验路径穿越 / 条目大小与数量上限；**旧单文件 `.script.json` 不保留兼容**（1.0 前可直接换成新格式，旧包不保证读取；导入功能排在 M2）；封面等资产从 data URL 改为 `assets/` 文件（与导入 / 导出一起定）。当前只有单文件导出、没有导入。

### 信息边界：当前不防技术型剧透

- **现状决定（2026-12-30）**：不防开发者。开发者工具、直接读 API / 上下文检查器、解压剧本包获得全部信息，是当前阶段的**预期行为**；不做加密 / 混淆 / 权限隔离 / 打包反读。
- 沉浸只做**普通用户视角的体验层软锁**：默认「我的视角」的界面隐藏、提示词约束不主动剧透、切导演视角的警告 / 二次确认；作者也不应把真相写进首页公开介绍。
- **更后期（产品稳定后）再考虑**：后端按视角过滤返回、隐藏上下文检查器的全知内容、生成 / 输出的防泄露校验（以及严格知识模式下的按角色调用）。这些**不明确表示不做**，也不进入当前路线图承诺。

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
- 2026-12-30 测试用模型：Magpie 的 OpenKodo 供应商 `openkodo/deepseek-v4.1-flash-1214`（DeepSeek v4.1 Flash 1214；用户确认测试额度充足且临近到期）。测试时可用 `.env.local` 的 `LIVING_STAGE_*_MODEL` 或模型设置临时覆盖。
- 密钥不得写入文档、日志或提交记录；如泄露到仓库历史，立即轮换网关密钥。

## 决策与风险记录

- **命名（2026-12-30）**：顶层单位叫「剧本」（Script / `scripts` / `scriptId`），章、场、角色、地点、设定、线索、事实、事件都是剧本的一部分；旧称 作品/Work/`works` 废弃，SQLite v1 旧库自动迁移为 v2。
- **人物层级与生命周期（2026-12-30 定稿）**：人物表分主演 / 常驻 / 章节人物 / 场次人物，群像（非角色）只作场次卡一行；`lifecycle`（planned/active/archived）与 `aliveStatus` 分开，归档≠死亡。模型可当场引入场次人物（带证据、唯一名、每场上限 3、场末自动归档或提升）；场末模型建议提升由用户确认；用户可随时直接提升任意角色，也可召回未在场/归档/计划中人物；详见 DESIGN §4.1。
- **UI 定稿（2026-12-30，5 条确认）**：① 保留夜幕 / 纸页双主题并支持切换，默认夜幕；② 桌面右栏默认收起，点顶栏「活状态」打开；③ 角色库 / 设定库 / 线索与事实 → 右栏分段 Tab；④ 状态变化入口只在每条回合上（右栏不放）；⑤ 模型设置保持顶栏弹层。参考原型 `design/prototype/index.html`。
- 模型输出必须经确定性校验后才落事件；失败不回写状态（M0 已钉住）。
- 回合级状态重算：编辑正文/重生成后，从该回合起重算状态还是只重算本回合，M1 实现前拍板（默认：只重算本回合，旧事件保留可撤销；跨回合回滚走 M2 回退/分支）。
- M1 的流式输出与场记调用顺序：先流出正文再进行场记，还是等场记完成后一并展示正文 + diff（默认：海报/场记完成后展示本回合完整内容，流式只用于等待体验，避免用户看到未校验状态）。
- **沉浸感与作者视角（2026-12-30 讨论）**：用户可能同时是作者，天然知道全貌；游玩层的「我的视角」只是信息呈现与提示词约束，不改事件流与事实真源；随时可切回导演视角但应给破坏沉浸的警告。已排期：动态章节导演 → M3，剧本工坊 → M4（不进入 M2）；前置是 M2 摘要 / 压缩与回退，以及信息隔离。
- **剧本类型、剧本包与信息边界（2026-12-30）**：剧本分两类（工作名）——**导演剧本**（Director Script，现玩法，缺省，全知 / 可扮演任何角色；`ScriptMeta.mode` 缺省 `director`）与**沉浸剧本**（Immersive Script，工坊或作者写给他人玩，以「我的角色」为中心、默认我的视角、章节可动态推进）；「传统剧本」不再作为名称。两类共用同一数据与事件模型。剧本包将改为**私有归档格式（多 JSON 文件 + assets、带版本与校验）**，旧单文件 `.script.json` 不保留兼容（1.0 前可直接替换；导入在 M2）。排期 M2-4。**当前阶段不防技术型剧透**：开发者工具 / 解包包 / 快照 / 上下文检查器看到全量信息是预期行为；沉浸只做普通用户的体验层软锁（默认隐藏、提示词不主动剧透、切导演视角警告）；后端按视角过滤、隐藏检查器全知内容、防泄露校验等后置到产品稳定后，**不明确表示不做**。
- **版本策略（2026-12-30）**：1.0 之前允许一切破坏性变更，不承诺兼容——SQLite schema、API、字段、剧本包格式、旧导出/旧库都可直接改或弃用，不写兼容层 / 迁移；现有迁移代码是历史遗留，可不维护；升级读取失败可删本地 `data/` 重新种子。1.0 后再谈兼容与迁移。
- **M2 排期（2026-12-30）**：M2-1 长程记忆核心（场末 / 章末摘要、FTS5、自动压缩、模型档位）→ M2-2 回放 / 分支 / 回合编辑（正文编辑、swipe、重算状态）→ M2-3 流式与成本配置 → M2-4 剧本类型与私有剧本包（`mode`、多 JSON 包、导入导出、冒险书）。M3：生态项 + 沉浸感 1/2/3/4/5/7/10 + 动态章节导演；M4：剧本工坊 + 防技术型剧透后置项 + 原有后置。
- **M2-1 长程记忆核心（2026-12-30，已完成）**：schema v4 新增 `summaries` / `search_fts`；摘要走 `summaryModel`、带来源回合与事件区间、final 同步 scenes/chapters.summary 与 FTS，可手动重生成、场末 / 章末 best-effort 自动（失败不阻断）；FTS5 用应用层中文 bigram + 拉丁词写 grams 建索引，由场次 / 地点 / 人物文本取 bm25 top-k 检索设定，constant 兜底、失败回退旧启发式；自动压缩窗口：未覆盖回合 > 12 时把超出最近 8 条的旧回合增量压成 scene memory 摘要（失败回退旧裁剪），状态卡与事件流不压缩；测试与真实 OpenKodo 1214 实测通过。
- **M2-2 回放 / 分支 / 回合编辑（2026-12-30，已完成）**：schema v5（`branches.parent_branch_id`、`turns.swipes_json`）；`X-Branch-Id` 头让快照 / 回合 / 事件 / 回退 / 摘要按当前分支执行（默认主线），分支从指定 `fromSeq` 分叉、状态 / 事件 / 回合独立；回放 API 返回任意序号状态投影，回退追加 system 逆操作不删历史，事件弹层可预览 / 回退 / 建分支；回合正文编辑只改 `blocks` 不自动重算状态；swipe 生成复用原上下文并只存备选，`apply` 交换正文与备选；重算状态仅最新回合且本场未结束，先校验正文与场记整批操作、通过后才回滚旧事件并追加新事件 / 新 diff，失败不污染状态。边界：静态章场资料、人物表元数据、场次结束状态为剧本级共享；新分支不复制源分支回合 / 事件。
- **M2-3 流式与成本（2026-12-30，已完成）**：主演出 OpenAI 适配器走 `stream:true` SSE（`callChatStream`），`TurnRunner` 通过 `onStagePreview` + `extractStagePreview` 发可读草稿（不落库，最终整段 JSON + 确定性校验）；SSE 顺序 `status → stage-preview* → status(scribe) → result`；前端 `#feed` 渲染「实时草稿 · 未校验不入库」；模型设置增 `maxTokens` / `reasoning`（settings > env > 默认，`.env.example` 有 `LIVING_STAGE_MAX_TOKENS` / `LIVING_STAGE_REASONING`），`buildChatBody` 统一组装 `max_tokens` / `reasoning_effort`；捕获 usage 写入回合 manifest；真实 OpenKodo 1214 实测流式 / 4096+medium 配置 / usage 通过。
