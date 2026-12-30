# 幕间（Living Stage）设计文档

> 状态：M0 已完成；**M1 已完成（核心可玩闭环 + 收尾批）**——Web 舞台、真实 Magpie 网关、剧本/人物/回合 API、场末确认、重生成、事件日志、资料 CRUD、CCv3/世界书导入、剧本包导出；分支/正文编辑/swipe/token 流式移入 M2。工作名「幕间」，仓库 `living-stage`。
> 本文是独立软件形态的最终方案；插件形态的早期草案已废弃。

## 1. 定位与结论

「幕间」是一个独立本地的 AI 互动叙事软件（冒险书引擎），不是 SillyTavern（下称 ST）的插件或外壳。ST 的结构性局限是：世界单位是角色卡、运行单位是一条条聊天消息、上下文窗口就是唯一记忆——所以多人物多场景、活状态、压缩不失忆这三件事在 ST 里只能绕，绕不开。要解决根因，必须自己控制上下文组装、状态存储和叙事界面。

核心差异一句话：**叙事是「章 → 场 → 舞台演出」，状态是系统里独立、可追溯、可回滚的事实，不是提示词里的一句设定。**

首版只做玩一场好戏必需的四件事：能接模型、能导入角色、能演多角色多场景、状态看得见记得住。TTS、图像、翻译、插件市场、联机等明确后置。

### 1.1 命名：顶层单位叫「剧本」

就像 ST 用「角色卡」封装一组人设，幕间把顶层单位叫**剧本（Script）**：章、场、角色、地点、设定、线索、事实、回合与事件都是同一本剧本的组成部分。界面用「剧本 / 章与场 / 角色 / 设定 / 线索与事实」；代码与数据库用 `Script` / `scripts` / `scriptId` / `script_id`（旧称 作品/Work/`works` 已废弃，`SCHEMA_VERSION = 2` 时旧库自动重命名迁移）。

## 2. 借鉴边界与版权原则

ST 以 AGPL-3.0 发布。本项目不复制 ST 的任何源码、提示词/文案、图片、字体、角色卡示例、世界书文本；也不建立任何包含 ST 代码的衍生关系。

- **允许**：参考 ST 的抽象设计理念、功能逻辑、算法思想、产品思路（如「本地运行」「角色卡导入」「世界书按需注入」「多角色轮流发言」等概念），用本项目自己的数据模型与实现重新表达。
- **禁止**：直接或改写式复用 ST 的代码、提示词文案、界面文案、图片/图标/字体、示例卡与示例世界书、测试 fixture 等会引发版权争议的内容；把 ST 仓库文件拷进本项目；照抄其函数/模块结构到可识别程度。
- **允许引用**：仅限项目名、许可证名、公开规范名（如 CCv3 角色卡规范）等事实性引用，需在文档中说明。
- 审计命令：`npm run audit:source -- <SillyTavern 仓库路径>`，用于检查文本长行与 token n-gram 重合。审计记录见 `docs/audit/`。

## 3. ST 的取舍（吸取什么、改什么、放弃什么）

| ST 的做法 | 为什么值得保留（仅抽象思路） | 幕间怎么做 |
| --- | --- | --- |
| 本地运行、数据在硬盘、无需账号 | 隐私与可控 | 保留；SQLite 本地库，模型 API 密钥只存本地、不进日志 |
| 角色卡（CCv2/v3、PNG、CHARX）开放格式 | 生态与迁移入口 | 导入为角色档案和初始状态；卡面是静态设定，动态状态另存（M1 先做 CCv3 JSON） |
| 世界书关键词触发、常驻、深度注入、预算 | 精细但堆多了烧 token | 改为设定库：静态资料默认不常驻，按场次/角色/关键词检索注入且有硬上限；仅保留少量常驻条目 |
| 群聊、激活策略、多角色轮流发言 | 多人对话是刚需 | 改为场次调度：在场角色、说者选择（导演/旁白/某角色）、自动演出后置 |
| 预设 / Prompt Manager | 老手可精细控制提示词 | 简化为固定骨架的上下文编译器 + 可编辑演出配置（文风、旁白口吻、硬规则、输出格式）；不做几十个 marker 的排序界面 |
| 摘要扩展、记忆表格插件 | 说明压缩/记忆是共同痛点 | 事件流 + 分层摘要（可溯源、可重生成）+ 结构化状态卡；压缩只压对白原文，不压状态 |
| Swipe、编辑、重生成、继续 | 重roll 是体验核心 | 保留在回合级；编辑正文不自动改状态，提供显式「重算本回合状态」；重生成同时重算状态并保留旧事件 |
| 快捷回复 / 斜杠命令 | 常用操作一键触发 | 导演指令条，内置少量、可编辑 |
| 多供应商连接 | 不绑定单一模型 | 模型档位（主演出 / 场记 / 摘要分别配置）；首版 OpenAI 兼容接口覆盖 OpenAI、DeepSeek、Ollama、OpenRouter |
| 第三方扩展 | 生态精髓 | 首版不做插件 API；先做可备份的剧本包 JSON 与演出配置模板，扩展点后置 |
| 独立聊天记录文件 | 简单可迁移 | SQLite（剧本、事件、回合、摘要）+ 剧本包 JSON 导出，不锁死 |

## 4. 领域模型（单一事实源）

| 实体 | 静态部分 | 动态部分 / 说明 |
| --- | --- | --- |
| **剧本 Script** | 标题、简介、类型、文风、旁白口吻、硬规则、默认模型档位 | 当前分支、进度 |
| **章 Chapter** | 标题、目标、梗概 | 状态、章摘要 |
| **场 Scene** | 地点、时间、氛围、目的、进入/退出条件、视角、群像（非角色，一行） | 在场角色、进度、结束标记 |
| **角色 Character** | 外形、身份、性格、说话习惯、背景、秘密、初始关系；人物表元数据：层级 tier、范围 scope/scopeRef、生命周期 lifecycle、aliases、purpose、relatedThreads、首次/末次出场 seq | 状态卡（aliveStatus/位置/情绪/目标/状况/携带/关系/已知事实）另存 |
| **地点 Location** | 描述、出口、氛围 | 现场条件、在场者（派生） |
| **设定 LoreEntry** | 世界规则、势力、历史、地理等静态资料 | 不常驻，检索注入 |
| **线索 Thread** | 伏笔/目标/悬念 | open / advanced / resolved / abandoned，关联角色与场次 |
| **事实 Fact** | 世界真相（truth） | 谁知道它（knowledge）、确定性、来源回合 |
| **事件 Event** | 类型、主体、前值/后值、来源回合、来源、依据原文片段 | 只追加；所有动态状态是事件流在某序号的投影 |
| **分支 Branch / 快照 Snapshot** | 从某序号分叉 | 分支互不影响；快照用于回退与恢复 |
| **回合 Turn** | 输入、说者、演出块（旁白/对白/舞台说明） | 本轮上下文清单、所用模型与 token、状态操作结果 |

角色状态卡字段：`aliveStatus`（alive / injured / unconscious / dead / missing）、`locationId`、`mood`、`goals[]`、`conditions[]`、`inventory[]`、`relationships[{target, stance, trust}]`、`knows[]`（事实 id，不复制全文）、`lastChangedSeq`。死亡、受伤、移动都是字段和事件，不是正文里的一句话——所以不会被压缩掉、也不会复活。

设定与状态严格分开：设定是静态资料（可检索、不常驻），状态是每轮必带的少量事实。

### 4.1 人物层级与生命周期（人物表，2026-12-30 定稿）

「剧本」里有一张**人物表**（dramatis personae）。人物按存在范围分四级，另有群演（非角色）：

| 层级 | 代号 | 存在范围 | 档案 | 状态跟踪 | 默认退场 |
| --- | --- | --- | --- | --- | --- |
| 主演 | `lead` | 整个剧本 | 完整（角色卡或手写） | 全程 | 不自动退场 |
| 常驻配角 | `recurring` | 整个剧本 | 完整/中等 | 全程（不在场也可召回） | 不自动退场 |
| 章节人物 | `arc` | 某一章/篇章 | 中等（目的、秘密、立场） | 篇章内 | 章末归档（可提升） |
| 场次人物 | `bit` | 某一场 | 轻档案（名字、身份一句、目的/口癖） | 仅场内 | 场末归档（可提升） |
| 群像 / 路人 | `ensemble` | 不建角色 | 场次卡里一行群像描述 | 不跟踪 | 被点名互动才具名化为场次人物 |

**生命周期（与生死分开）**：`lifecycle` = `planned`（已登记未出场）/ `active`（活跃；在场由场次 present 决定）/ `archived`（已归档；不进入每轮上下文，保留档案与最后状态）。`aliveStatus` 仍是 alive/injured/unconscious/dead/missing——**归档 ≠ 死亡，退场 ≠ 死亡**。死人不能说话/行动（回忆、录音、灵体等显式例外除外）；归档者可被召回或提升后正常行动。未在场但 `active` 的角色（常驻、章节人物）不进入每轮上下文，但用户可在人物表点「召回」加入当前场；`archived` 者召回时恢复最后状态并转为 active；`planned` 者也可提前召回。**用户可随时对任意角色点「提升」**（场次 → 章节 → 常驻 → 主演），状态保留、只补档案；模型只能在场末**建议**提升，由用户确认。

**逐个操作**：
- `introduceCharacter { characterId, name, role?, purpose?, aliases?, evidence }`：模型只能建**场次人物**（tier=bit, scope=scene），必须带正文 evidence，名字/别名在剧本内唯一，每场新引入数量有上限（默认 3）；被点名互动（如「酒保递来一张纸条」）才具名化，背景路人只在场次卡里作群像一行。用户/导入建立时可指定任意层级。
- `promoteCharacter { characterId, toTier, scope?, scopeRef? }`：用户随时可调用；模型只在**场末确认条**里建议（提升为章节人物 / 常驻 / 保持并归档 / 删除），用户确认后才写入（source=user）。提升保留当前状态卡，补齐静态档案，按层级迁移 scopeRef。
- `archiveCharacter { characterId, reason }`：场末对未提升的场次人物、章末对未提升的章节人物自动归档（system 事件，可撤销）；用户也可手动归档。归档保留最后状态快照，不删除。
- `recallCharacter { characterId, sceneId }`：用户召回未在场 / 归档 / 计划中人物到当前场（加入 present，位置设为当前场地点；归档→active；dead/missing 仍按生死规则限制）。模型不主动召回，可建议。
- 别名/马甲：`aliases[]` 去重；身份揭晓是「事实/已知」更新（如蒙面人其实是塞拉斯），不新建第二个人、不改 id。

**上下文与记忆**：每轮只注入当前在场人物的状态卡（最多 6 人）；未在场/归档人物不注入；群像只在场次卡里占一行（受场次卡 300 token 上限约束）。场/章摘要必须带「人物变动」行（本场/本章新具名、提升、归档、待回收的关键人物），归档人物靠摘要与线索/事实检索重新进入视野——压缩不会丢人。

## 5. 一回合流水线

1. 上下文编译器按预算组装本轮提示词。
2. 演出主调用：一次 OpenAI 兼容调用产出本轮舞台块——旁白、多角色对白（带角色 id）、舞台说明；不直接改状态库。
3. 场记调用：独立的一次较小调用，输入「本轮正文 + 当前状态卡 + 允许的操作 schema」，只输出结构化操作（移动、情绪、受伤、死亡、学会事实、关系变化、线索推进、物品增减等）。默认每回合一次，可用便宜模型。
4. 确定性校验（代码，不靠模型自觉）：id 必须存在；死人不能说话/行动；不在场者不能突然行动；学到事实要有正文依据；关系变化幅度有上限；未知字段/非法枚举整批拒绝。拒绝结果回显给用户。
5. 应用与落库：合法操作写成 Event，事务内更新状态投影，产出本轮 diff（可逐条撤销，撤销写成 revert/settle 事件，不删历史）。
6. 边界处理：结束本场生成场摘要（带来源事件/回合区间）；章结束生成章摘要并整理线索；摘要可重生成，不替代事件。
7. 渲染：按舞台格式展示，不是聊天气泡。

为什么不让主模型一口气写正文 + 状态：正文质量和状态准确性互相干扰，失败难定位。主调用自由创作，场记独立提取，校验器兜底。

## 6. 上下文编译器与「压缩不忘」

每轮按优先级组装，超预算时从低优先级开始砍：

| 优先级 | 段落 | 默认上限（可配，token） |
| --- | --- | --- |
| 必带 1 | 硬规则 + 文风 + 旁白/输出格式 | ≤ 400 |
| 必带 2 | 当前场次卡（地点/时间/在场者/目的/条件） | ≤ 300 |
| 必带 3 | 在场角色状态卡（每角色 ≤120，最多 6 人） | ≤ 720 |
| 必带 4 | 未结线索/伏笔 | ≤ 200 |
| 次带 5 | 最近 N 条舞台正文原文（至少保留最近 3 条） | ≤ 1200 |
| 次带 6 | 本章摘要 + 上一场摘要 | ≤ 300 |
| 可砍 7 | 设定库与旧记忆检索 top-k（按场次/角色/关键词） | ≤ 500 |
| 总上限 | 本轮输入合计 | ≤ 3500 |

砍的顺序：先砍 7 → 再砍 5 中最旧原文（至少保留最近 3 条）→ 再砍 6；**1–4 永不裁**。压缩的触发点只是把 5 的旧原文变成 6 的摘要，状态和事件流不动——这就是「压缩不失忆」。

记忆分四层：① 事件流（永久、只追加的真相）；② 状态投影（每轮必带的短事实）；③ 场/章摘要（有来源区间、可重生成）；④ 角色主观记忆（只算该角色经历与已知事实）。设定库与旧摘要检索先用 SQLite FTS5；向量检索后置评估。

每轮把实际注入的段落、token、被砍项记入 `context_manifest`，界面「上下文检查器」可查。

**人物与预算**：必带 3「在场角色状态卡」只列当前场 `present` 的人物（最多 6 人、每人 ≤120 token）；未在场与已归档人物不进入每轮上下文。群像（非角色）作为场次卡里的一行，占必带 2 的 300 token 上限。人物变动（新增/提升/归档/待回收）随场/章摘要保留，不额外常驻。

## 7. 玩法与界面（M1 原型定稿）

原型见 `design/prototype/index.html`，设计系统见 `design-system/living-stage/MASTER.md`，说明与截图见 `design/prototype/NOTES.md` / `shots/`。

- **左栏**：剧本卡（切换剧本）+「剧本 · 章与场」树（可折叠、显示进行中/未开场/锁定）+ 资料入口（角色库 / 设定库 / 线索与事实 / 导入角色卡）+ 模型与网关。资料入口点开右栏对应 Tab。
- **中间（舞台）**：场头（章·场、标题、状态、分支/回退/结束本场、地点/时间/氛围/视角、本场目的、在场角色）；剧本流按回合展示（先用户输入，再旁白/对白/舞台说明；衬线正文）；**状态变化入口只在每条回合上**（`状态变化 · n`）；底部导演台（说者切换：导演指令 / 旁白 / 扮演某角色；快捷指令；Ctrl+Enter 发送）。
- **右栏（默认收起）**：点顶栏「活状态」打开。桌面（>1240）开为第三栏（推挤舞台），窄屏为抽屉。面板内三个 Tab：**角色**（人物表：在场角色状态卡（层级徽章 主演/常驻/章节、编辑状态、提升为常驻）；其他人物（按层级/生命周期列出：已归档、未在场、计划中，可召回、可直接提升）；群像（非角色）一行说明；场末人物确认条）、**设定**（剧本静态资料，标注本轮已注入/未注入/常驻与 token）、**线索与事实**（未结线索 + 关键事实）。
- **顶栏**：剧本名面包屑、上下文用量 chip（点击打开上下文检查器）、活状态开关、事件日志、主题切换（保留「夜幕」与「纸页」两套并切换，默认夜幕）、模型设置。
- **首页剧本库与剧本介绍（2026-12-30 追加）**：启动先到「你的剧本」首页；卡片展示封面、简介、章/场/人物计数，底部提示「单击查看介绍 / 双击直接进入」。单击（约 280ms）进剧本介绍页：头部显示章/场/人物与简介，正文以 Markdown 渲染 `ScriptMeta.intro`（`marked` + `DOMPurify`），底部「进入剧本」进舞台、「← 返回剧本库」回首页；无介绍时显示兜底提示与编辑指引。双击卡片直接进入舞台。介绍字段在「编辑剧本资料 → 剧本信息」中编辑，可点「载入 Markdown 文件…」从本机 `.md` 读取文本填入，保存（`PATCH /api/scripts/:id`）后首页生效。封面背景同样可设置：`ScriptMeta.cover` 存 png/jpeg/webp/gif 的 base64 data URL（≤2MB）；有图时卡片铺满图片并加暗色渐变遮罩（标题仍清晰），无图使用渐变色块；编辑器可选本机图片（canvas 压为 JPEG）、从剧本包读取 `script.cover` 或移除封面。
- **抽屉**：场记 diff（逐条撤销/全部撤销/查看证据，只追加 system 事件）、上下文检查器（各段用量/上限、裁剪说明、注入文本与 dropped 预览）。
- **弹层**：模型与网关（顶栏弹层；网关地址、密钥不回显、三档模型、连接测试、reasoning/max_tokens 提醒）、导入角色卡（CCv3 JSON，按公开规范独立解析）。
- **我的角色（剧本级可选设置）**：在右栏人物卡或「编辑剧本资料 → 剧本信息」指定一个角色只由用户扮演（`ScriptMeta.playerCharacterId`，可取消）。说者行最前出现金色「我 · 角色名」芯片，选中后输入框提示以该角色身份说话/行动；主演出提示词禁止代 ta 发言或决定、`validateStageBlocks` 硬拒 AI 给该角色的 dialogue（`user-only-speaker`），脚本化适配器跳过该角色。角色需在当前场出场才能发言；历史回合不回改。
- **玩法模式**：导演模式（默认，用户给指令，AI 演全部角色+旁白）；角色模式（用户选一个角色说话，AI 演其余）；连续自动演出（后置，需有上限与硬停止条件）。

## 8. 模型接入

- 首版一个 OpenAI 兼容适配器（base URL、API key、模型名、温度、上下文长度），可接 OpenAI、DeepSeek、Ollama、OpenRouter。
- 模型档位：主演出、场记、摘要分别配置，可同模型；每轮/每场可覆盖。
- 流式输出（SSE）、取消、超时、重试、错误提示；密钥只存本地配置，不写日志、不回显。
- 后续：Anthropic/Gemini 等原生适配器、本地模型自动发现。

## 9. 导入导出（从 ST 迁移）

- 首版（M1）：导入 ST CCv3 角色卡 JSON，转成角色档案 + 初始状态 + 设定库条目；导入 ST 世界书 JSON 到设定库。**按公开规范独立实现解析，不复用 ST 的代码、示例卡或文案。** 导入是一次性转换，之后以新引擎状态为准。
- 后续：PNG / CHARX 解析；导入 cc-studio 分组关系作为初始关系；ST 聊天记录迁移；导出 ST 兼容角色卡。
- 导出：剧本包 JSON、整本剧本的冒险书 Markdown/HTML。

## 10. 架构与技术栈

monorepo（npm workspaces；原计划 pnpm，M0 实测用 npm 即可），TypeScript，Node 22.18+（本机 Node 26 直接运行 .ts，仅用可擦除语法）。

```
living-stage/
  packages/engine/   # 纯 TS、零 IO：类型、schema、状态机、delta 校验、上下文编译器、摘要接口、事件投影
  packages/server/   # HTTP/SSE、SQLite（node:sqlite）仓储与迁移、LLM 适配器、导入导出
  packages/web/      # React + Vite 舞台界面（M1）
  docs/              # 设计文档、审计记录
  scripts/           # M0 验收脚本、来源重合审计
```

数据表（当前 M0 已建，`SCHEMA_VERSION = 2`）：scripts, branches, characters, locations, chapters, scenes, lore_entries, threads, facts, events, state_snapshots, turns, meta。v1 的 `works` / `work_id` 会在打开旧库时就地重命名为 `scripts` / `script_id`。

纪律：校验、状态投影、上下文组装、摘要只在 engine 写一份，server/web 不各写一套；写库与事务只在 server；所有状态变更走同一事务入口；日志只记结构不记正文；写前快照、迁移带版本号。

数据目录默认 `%APPDATA%/living-stage`（可配置）；本地服务端口可配。

## 11. 里程碑与验收

| 阶段 | 范围 | 验收标准 |
| --- | --- | --- |
| **M0 骨架**（已完成）| engine 类型/状态投影/校验器、SQLite 迁移、上下文编译器、假 LLM 适配器 | 假模型 20 轮通过；重放等于投影；死者不能行动；单轮注入不超预算 |
| **M1 可玩闭环**（1–2 周）| Web 舞台 UI、OpenAI 兼容接入、剧本/章/场/角色管理、场记校验 + diff/撤销、导入 ST CCv3 JSON、上下文检查器、回合编辑/重生成 | 真实模型从第一章演到三场；状态变化可见可撤销；刷新后全保留；无提示词手改；单轮输入不超预算 |
| **M2 长程记忆**（约 1 周）| 分层摘要、FTS 检索、压缩策略、事件回放、分支/回退、模型档位、剧本包与冒险书导出 | 模拟 100 轮多次压缩后，死亡/位置/目标/关键事实仍从状态卡得到；分支互不影响；上下文检查器能看到砍了什么；重放得到同一投影 |
| **M3 生态与打磨**（2–4 周）| PNG/CHARX 导入导出、输出后处理、快捷导演指令、演出配置模板、严格知识模式、连续自动演出、主题 | 完整剧本可导出并回导；真实 ST 角色卡可开局；自动演出有硬上限；人工评审 10 轮长场景一致性/知识泄露/文风 |
| **M4 后置** | 桌面壳（Electron/Tauri）、多供应商原生适配器、插件/模组系统、向量检索、语音/图像/地图、联机 | 视前三阶段使用反馈再排期 |

M0 验收实测：20 轮全部成功，单轮最大注入 772/3500 token；重放与投影一致；米拉设为 dead 后其开口回合被整批拒绝且不写事件；回退到第 0 轮后状态恢复、历史只增不删。

> M1 进度口径（2026-12-30）：按 ROADMAP，M1 已完成（核心闭环 + 收尾批 + 首页/封面 + 我的角色）。上表 M1 范围中的「回合编辑 / swipe」已移出 M1：只做了「重生成上回合」（正文编辑 / swipe 备选 / 独立重算状态未做，在 M2）；「真实模型从第一章演到三场」尚无单独验收记录（已实测为真实 Magpie 第一场的多轮演出 / 场记 / 重生成 / 撤销，其余由脚本化集成测试覆盖）。

> M2 进度（2026-12-30）：M2-1（摘要 / FTS5 / 自动压缩 / 摘要档位）、M2-2（回放 / 分支 / 回合正文编辑 / swipe 备选 / 独立重算状态）、M2-3（主演出流式草稿 / usage / max_tokens 与 reasoning 成本配置）、M2-4（剧本类型 mode / 私有剧本包 .lspkg 导出导入 / 冒险书 MD·HTML 导出）已完成；M2 全部完成。**M3 进行中：M3-1（建议 1 我的视角 / 导演视角）、M3-2（建议 2 第二人称叙述 +「你的」状态变化）、M3-3（建议 3 每轮「轮到你了」+ 可点选行动）、M3-4/5（建议 4/5 用户 persona 与内心独白）、M3-7（建议 7 章末第一人称回顾）、M3-10（建议 10 场景氛围层）、M3-A（动态章节导演）、M3 生态卡（PNG / CHARX 角色卡导入导出）、M3 生态打磨（输出后处理 / 快捷指令 / 演出配置模板 / 主题）、M3 严格知识模式已完成**，沉浸感建议 1–10 全部完成；剩 M3 生态与打磨（连续自动演出、人工评审）尚未开始。详见 §18 / §19。

## 12. 测试与人工评估

- engine 单元测试：delta schema、校验规则（死人/不在场/越权/幅度）、事件重放等于投影、上下文预算裁剪、设定检索、分支隔离。
- 假 LLM 适配器 + 脚本化回合：测试内固定响应，不调真实模型、不把 LLM 放进 CI；跑完整流水线（正文→场记→校验→落库→diff）。
- 真实模型人工评估（不假装自动评分）：固定 10 轮小场景，检查人物一致性、知识泄露、场记漏/错、文风像舞台而非总结报告。
- 浏览器 E2E 首版不做，先手工跑核心路径。

## 13. 主要风险与对策

| 风险 | 对策 |
| --- | --- |
| 范围膨胀成第二个 ST | 阶段门禁；首版砍掉 TTS/图像/地图/翻译/扩展市场/联机 |
| 场记漏更或乱更 | 独立小调用 + 确定性校验 + diff 可见可撤销 + 失败回显 |
| 每回合多一次调用的延迟与成本 | 场记可换便宜模型、可配置批处理；主演出一次产出多角色舞台块；预算硬上限 |
| 演出退化成状态播报 | 状态只进侧栏与 diff，不进正文；文风规则与角色语气卡 |
| 角色知识泄露 | 状态卡区分世界真相与各角色已知；严格模式按角色分调（后置） |
| 版权风险 | 遵守第 2 节红线；提交前跑来源审计；导入走公开规范独立实现 |

## 14. 默认假设（可推翻）

1. 仓库 `living-stage`，名「幕间 / Living Stage」；不修改 SillyTavern 与 cc-studio。
2. 首版本地服务 + 浏览器，桌面壳 M4 再包。
3. 模型只支持 OpenAI 兼容接口，配置多个模型档位；原生其他供应商后置。
4. 中文界面优先；单人本地使用；不联机、不做移动端。
5. 存储 SQLite + FTS5，不引入向量库/图数据库；立绘、语音、地图、图像生成全部后置。
6. 版本策略：1.0 前允许一切破坏性变更，不承诺旧库 / 旧包 / 旧 API 兼容；1.0 后再谈兼容与迁移（见 §17.4）。

## 15. 当前进展与下一步

已完成：
- M0（提交 d35e8b8）：`packages/engine`（types / state / validate / context）；`packages/server`（db / repo / llm / engine / 导出入口）；验收脚本 `scripts/m0-acceptance.mts`。
- 术语统一：顶层单位由 作品/Work 改名为 **剧本/Script**（代码、SQLite schema v2 与迁移测试；15 项测试全绿）。
- M1 UI 原型（提交 `58b8d6f` 及之后定稿）：`design/prototype/index.html`、`design-system/living-stage/`、原型说明与截图。5 条 UI 决策已确认并落实：双主题切换（默认夜幕）；右栏默认收起、顶栏「活状态」打开；右栏分 Tab（角色 / 设定 / 线索与事实）；状态变化入口只在每条回合上；模型设置保持顶栏弹层。

下一步（M1 施工）：按原型实现 `packages/web`（React + Vite）与 `packages/server` HTTP/SSE；真实模型配置与连接测试（本机 Magpie 网关）；剧本/章/场/角色编辑；CCv3 JSON 独立解析导入；上下文检查器 UI；回合重生成与撤销。

## 16. M1 施工进展（2026-12-30）

- server：HTTP API + SSE（status/result）+ 静态托管 `packages/web/dist`；schema v3；`settings.ts`（`.env.local`/环境变量/settings 三层，密钥不回显，真实 `/models` 连接测试）；`demo.ts` 演示种子。
- 真实模型实测：`deepseek/deepseek-flash` 经本机 Magpie 完成「主演出 → 场记 → 校验 → 落库 → diff」；场记 7 条带证据操作落库，单操作撤销可恢复；主演出/场记失败各重试一次。
- web：React 19 + Vite 8 按定稿原型实现（左栏剧本/章场、舞台流、导演台、右栏三 Tab 人物表/设定/线索与事实、状态变化抽屉、上下文检查器、模型设置弹层、CCv3 导入、双主题、移动端 1200/940/720 断点）。
- 测试：`npm test` 23 项全绿；`tsc --noEmit`；`npm run build:web`。
- 剩余：模型引入场次人物/场末人物确认条交互、章/场/地点/设定/线索/事实 CRUD、分支/回退/结束本场/事件日志/重生成/swipe、独立世界书导入与剧本包导出、token 级流式与成本调优。

### 16.1 M1 收尾批（2026-12-30 晚）

- 模型当场引入场次人物（仅场次级，name/evidence/唯一名/每场 3 人上限，自动加入在场）；场末 `end-preview` / `end` 与前端 `EndSceneModal`（提升为章节人物 / 归档，可改选建议）；已结束本场禁止回合与重生成。
- 新增可逆 op：`removeFact`、`addThread`、`removeThread`、`addLocation`；`addFact/advanceThread/addThread` 等生成逆向操作；「回退上一回合」与事件日志抽屉。
- 重生成上回合（`POST turns/:id/retry`，旧回合 `replaced`，可改输入/说者）；剧本资料 CRUD（章/场/地点/设定/线索/事实）+「编辑剧本资料」弹层；剧本库/空白剧本；新增人物（bit 默认 scopeRef=当前场）。
- 导入导出：世界书 JSON 导入、剧本包导出；`ImportModal` 双模式。
- 测试：`tests/m1-closeout.test.mts` 4 项，总计 27 项全绿；`tsc --noEmit`、`npm run build:web` 通过。

### 16.2 首页 · 剧本库与剧本介绍（2026-12-30 追加）

- 后端：`ScriptMeta.intro?`（Markdown 介绍）；`Repo.updateScriptMeta` / `PATCH /api/scripts/:id` 接受 `intro`；`GET /api/scripts` 返回真实 `chapterCount/sceneCount/characterCount`；演示种子带介绍、空白剧本为空。
- Web：启动 `view = "home"` 进剧本库；卡片网格 + 内联新建（空白/演示）；单击 280ms 进介绍页、双击取消单击定时器直接进舞台；介绍页渲染 Markdown（`marked` + `DOMPurify`）及「进入剧本」「← 返回剧本库」；顶栏品牌/左栏回首页；「编辑剧本资料 → 剧本信息」含 Markdown 介绍文本域与「载入 Markdown 文件…」。
- 首页封面背景（2026-12-30 再追加）：`ScriptMeta.cover?`（png/jpeg/webp/gif base64 data URL ≤2MB）；`PATCH /api/scripts/:id` 用 `normalizeCover` 校验（拒绝 URL/SVG/超限、空串清除，PATCH 请求体上限 6MB）；首页卡片有图渲染 `img.cover-bg`（`object-fit: cover` + 暗色遮罩），否则保留 `cover-0..4` 渐变；编辑器「首页封面图片」预览、「选择本机图片…」（FileReader → canvas 最长边 1600px → JPEG 0.85，逐档降质 ≤2MB）、「从剧本包读取封面…」（解析导出 `.script.json` 的 `script.cover`）、「移除封面」；导出剧本包内嵌封面；无封面剧本包给出中文提示且不覆盖预览。
- 测试：HTTP ① 断言封面保存/列表/快照/导出携带/非法拒绝/清除；UI 实测上传本机图 → 首页图片封面 → 导出包 → 移除封面回渐变 → 从包读取恢复 → 无封面包提示（1440/390、控制台 0 错误）。
- 过程修复：剧本信息行缺 `data-row` 导致保存取不到行、字段写成空串；文件 `onChange` 在 `await file.text()` 之后 `e.currentTarget` 为 null，导致载入没填进文本域——均已修复并 UI 复测（`intro-test.md` 载入 → 保存 → 首页介绍更新）。
- 测试：HTTP ① 断言列表人物数 6、演示 intro 及 PATCH 同步（总数仍 27 项全绿）；UI 1440/390 实测截图见 `design/prototype/shots/m1-home-*`、`m1-intro-*`、`m1-editor-intro-1440.png`。
### 16.3 我的角色（仅用户扮演，2026-12-30 再追加）

- 字段：`ScriptMeta.playerCharacterId?`（空串取消）；`Repo.updateScriptMeta` 写入/删除；`PATCH /api/scripts/:id` 校验 id 属当前剧本人物；列表/快照/导出剧本包携带（存 meta JSON，无需迁移）。
- 约束：`TurnRunner` 解析 `playerId` 并传给 `performStage`、`validateStageBlocks(..., userOnly)`、`ScribeRequest.playerId`；`validateStageBlocks` 报 `user-only-speaker`（整轮 state-rejected）；`buildStagePrompt` 把玩家角色排除出 AI 可对白名单并写明禁止规则，用户以该角色发言时标注「【用户以「名字」的身份输入】」；脚本化适配器跳过玩家角色；场记提示不替 ta 决定、只记录客观后果。
- UI：右栏人物卡/其他人物行「我的角色」徽标与「设为/取消我的角色」按钮；剧本信息「我的角色」下拉；说者行金色「我 · 角色名」芯片排最前、占位文案与回合 meta/输入行同步；不在场时提示。
- 实测：真实 Magpie 以雷伊身份发 Turn 03 → `status: ok`、说者 rai、AI 对白仅塞拉斯/米拉（rai 对白 0）、状态变化 13 项；UI 编辑器切换/取消与右栏按钮通过；`tests/player-character.test.mts` 4 项 + 全量 31 项全绿；`tsc`、`build:web`、控制台 0 错误；截图 `m1-player-1440.png` / `m1-player-turn-1440.png` / `m1-editor-player-1440.png`。
- 边界：叙事文本层「代玩家角色行动/决定」无法机械校验，只能靠提示词约束（对白已硬拦）；历史回合不回改。

## 17. 剧本类型、剧本包与信息边界（2026-12-30 讨论记录；M2-4 已实现，见 §18.4）

> 来源：2026-12-30 讨论；记录方向与产品边界。M2-4 已实现剧本类型 `mode`、私有剧本包 `.lspkg` 与冒险书导出（实现细节见 §18.4）；沉浸的「我的视角」信息隐藏 / 提示词约束 / 切导演视角二次确认与动态章节导演排在 M3，仍是产品边界规划。排期（见 [ROADMAP.md](../ROADMAP.md)）：动态章节导演 → M3；剧本工坊 → M4；防技术型剧透相关后端项 → 产品稳定后再评估。

### 17.1 两类剧本（工作名）

| 类型 | 英文 | 默认 | 定位 | 视角与玩法 |
| --- | --- | --- | --- | --- |
| 导演剧本 | Director Script | 缺省（新建） | 现在这套：你是导演 / 编剧 | 全知视角；下导演指令、扮演任一在场角色、自由改世界与章场 |
| 沉浸剧本 | Immersive Script | 工坊生成或作者写给他人玩 | 代入式剧本 | 以「我的角色」为中心，默认「我的视角」；章节 / 场可由 LLM 建议后动态推进；可切「导演视角」但警告破坏沉浸 |

- 两类共用同一事件流 / 状态投影 / 章场数据模型，不是两套引擎；差异在默认视角、默认设置（我的角色、章节生成）、界面呈现与体验约束。作者可以同时创作两类剧本。
- 字段（M2-4 已实现）：`ScriptMeta.mode?: "director" | "immersive"`，缺省 `director`（存 meta JSON；随 `.lspkg` 导出；`PATCH` 非法值 400；首页卡片 / 介绍页显示类型，剧本库可筛选）。「传统剧本」不再作为名称（工作名可在正式定稿时调整）。
- 现状（M2-4 后）：`mode` 已实现，用于剧本库标签 / 筛选、资料编辑与包导出；沉浸的「我的视角」体验层软锁（界面按 `knows` 隐藏、提示词约束未公开事实不主动剧透、切导演视角警告 / 二次确认）尚未实现，排在 M3；`playerCharacterId`（我的角色，16.3）已对任意剧本可用；沉浸剧本在 M3 把它作为默认必需项（进入前选人 / 锁定）。
- 现状（M3-1 后）：沉浸剧本 + 可用「我的角色」默认「我的视角」，导演剧本 / 无我的角色默认「导演视角（全知）」；顶栏可双向切换（均二次确认）。「我的视角」只做普通用户体验层软锁：事实仅按 `knows`、线索备注 / 他人档案等隐藏、状态变化只留与我的角色相关的项、主演出提示词不主动剧透；快照 / 上下文检查器 / `.lspkg` 仍全量（不防技术型剧透）。实现与边界见 §19.1；M3-2 已补「说者＝我的角色」的第二人称叙述与「你的」状态变化（见 §19.2）；M3-3 每轮行动建议见 §19.3；M3-4/5 用户 persona 与内心独白见 §19.4 / §19.5；M3-7 章末第一人称回顾见 §19.6；M3-10 场景氛围层见 §19.7；M3-A 动态章节导演见 §19.8；M3 生态（PNG / CHARX 角色卡）见 §19.9；M3 生态打磨（输出后处理 / 快捷指令 / 演出模板 / 主题）见 §19.10；M3 严格知识模式见 §19.11。

### 17.2 私有剧本包（多 JSON 文件 + 资产；M2-4 已实现，见 §18.4）

- M2-4 之前只有单文件导出 `.script.json`（快照 + events + cover data URL），没有导入。M2-4 升级为**私有归档格式 `.lspkg`**（ZIP；每个部分独立 JSON + assets，便于人读 / diff / 版本演进），实际目录与校验见 §18.4；旧单文件在 1.0 前不保留兼容。
- 规划目录（示例；M2-4 落地目录与校验见 §18.4）：`manifest.json`（format / version / 类型 / 标题 / 创建时间 / 内容清单 / 校验）、`script.json`（meta：intro、封面引用、rules、mode、playerCharacterId 等）、`chapters.json`、`scenes.json`、`characters.json`（人物卡 + 人物表元数据 + 初始状态）、`locations.json`、`lore.json`、`threads.json`、`facts.json`、`turns.json`、`events.json`、`assets/`（封面、头像、背景、音频等）。
- 约束：私有格式，不追求 ST 兼容；带版本与校验；导入校验路径穿越 / 条目大小与数量上限；**旧单文件 `.script.json` 不保留兼容**（1.0 前可直接弃用，不承诺读取）；封面等资产从 data URL 改为 `assets/` 文件（与导入 / 导出一起定）。

### 17.3 信息边界：当前不防技术型剧透

- **当前决定（2026-12-30）**：不防开发者。开发者工具查看、直接读快照 / 上下文检查器 / manifest、解压剧本包获得全部信息是**预期行为**；不做加密 / 混淆 / 权限隔离 / 打包反读。
- **沉浸只做普通用户的体验层软锁**：默认「我的视角」的界面隐藏（按 `knows`）、提示词约束未公开事实不得主动剧透、切导演视角的警告 / 二次确认；工坊 / 作者必须把**公开引子**与**隐藏真相**分开（首页 `intro`、人物公开简介只放公开内容，真相进隐藏事实 / 线索）。**M3-1 已落地**（见 §19.1）；「进入前选人 / 锁定我的角色」、动态章节导演仍待后续。
- **后置（产品稳定后再考虑，不是明确不做）**：后端按视角过滤返回、隐藏上下文检查器全知内容、输出防泄露校验、严格知识模式下按角色调用等；这些可能带来可观的工程 / 成本开销，不进入当前路线图承诺。
- 与 §13「角色知识泄露」的关系：严格模式 / 后端裁剪为后置；当前阶段依靠界面软锁 + 提示词约束，并且接受技术型剧透。

### 17.4 版本策略：1.0 前允许破坏性变更（2026-12-30）

- 以 **1.0** 为界：1.0 之前**不承诺兼容**，允许一切破坏性变更——SQLite schema / 表字段、HTTP API、`ScriptMeta` 字段、剧本包格式、前端状态等都可直接改；不写旧库 / 旧包 / 旧导出 / 旧 API 的兼容层与迁移。
- 现有 v1→v3 迁移代码属于历史遗留，可不维护；需要时删除本地 `data/` 清库并重新种子（演示库会自动重建）。
- 因此上文「旧库 / 旧剧本包兼容 / 旧单文件保留读取」等承诺**取消**；新私有剧本包可直接替换当前单文件导出。
- 1.0 后再谈兼容、迁移与版本化升级；在此之前，「兼容」只指公开规范（如 CCv3 解析）与第三方接口，不包括我们自己的旧数据 / 旧格式。

## 18. M2 施工进展（2026-12-30）

### 18.1 M2-1 长程记忆核心（已完成）

- **摘要**：`summaries` 表存 `scope`（scene/chapter）、`ref_id`、`kind`（final/memory）、正文、起止 turn id、起止事件 seq、model、createdAt；final 摘要同步写回 `scenes.summary` / `chapters.summary` 并进入 FTS；`summaryMeta` 随快照 / 导出返回。`generateSceneSummary` / `generateChapterSummary` 走 `summaryModel` 档位（OpenAI 适配器 `performSummary`；脚本化 / 运行时适配器确定性实现），可重生成。场末 `POST /scenes/:id/end` 自动 best-effort 生成场摘要，同章全部场次 done 时再生成章摘要；失败只回传 `summaryErrors`，不阻断结束。章摘要优先使用各场 final 摘要，缺失则用可用回合正文。
- **FTS5**：schema v4 新建 `summaries` 与 `search_fts(script_id UNINDEXED, kind UNINDEXED, ref_id UNINDEXED, grams)`。SQLite 默认分词器不切连续中文，索引列为应用层 grams（CJK 单字 + 二元组、拉丁 / 数字整词），查询由 `buildFtsQuery` 生成中文二元组 + 拉丁词的 OR MATCH，按 bm25 取 top-k；设定（createScript / addLoreEntries / updateLoreEntry / deleteLoreEntry）与 final 摘要的增改删同步索引。`TurnRunner` 用场次标题 / 地点名 / 目标 / 氛围 / 时间 / 在场角色 id、名字、别名、目的构造查询，`searchLoreByFts` 命中 + `constant` 设定始终保留；无命中或 FTS 失败回退旧 `retrieveLore` 启发式。摘要也进 FTS 可检索（`searchSummaryRefsByFts`）。向量检索仍后置。
- **自动压缩**：`TurnRunner` 把可用的本场回合按 `RECENT_KEEP = 8` / `UNCOVERED_LIMIT = 12` 管理：未被 scene memory 覆盖的回合超过 12 条时，把超出最近 8 条的旧回合与已有前情摘要一起增量交给 `performSummary(kind=memory)`，结果写 `summaries`（kind=memory，来源区间覆盖整段前缀）；本轮上下文改用前情摘要 + 最近未覆盖回合；压缩失败回退旧的最近 12 条原文裁剪，不影响本轮。状态卡与事件流永不压缩；`buildContext` 的 `summary` 段支持 `sceneMemory`（优先于章 / 上场摘要）。
- **模型档位**：摘要在设置 / 环境变量里用独立的 `summaryModel`（OpenAI 兼容任意模型），与主演出 / 场记分开配置。
- **验证**：`tests/m2-memory.test.mts` 5 项（HTTP 摘要生成 / 重生成 / 来源区间 / 快照 / 导出、场末自动摘要、FTS 中文命中 + 增改删同步 + 上下文注入、摘要提示词、演示种子 + 98 轮 = 100 轮多次压缩后状态保持与重放一致）；全量 36 项通过、`tsc` 通过、Web 构建成功。真实 OpenKodo `openkodo/deepseek-v4.1-flash-1214` 实测：UI 生成场摘要（来源事件 #1–#2）、章摘要（来源事件 #1–#2）；真实回合 Turn 03 `status: ok`；上下文检查器显示「本章摘要 110/300」「设定检索 77/500」，系统提示含本章摘要与「海雾」设定；控制台 0 错误。证据截图 `design/prototype/shots/m2-scene-summary-1440.png`、`m2-chapter-summary-1440.png`、`m2-context-summary-1440.png`。
- 边界：未做 M2-2（回放 / 分支 / 回合编辑）、M2-3（流式 / 成本）、M2-4（类型 / 剧本包）；FTS 未新增 lore 的场次 / 角色归属字段（由场次与人物文本构造检索）；`summary` / `memory` 摘要不替代事件与状态。

### 18.2 M2-2 回放 / 分支 / 回合编辑（已完成，2026-12-30）

- **分支**：schema v5 给 `branches` 加 `parent_branch_id`、给 `turns` 加 `swipes_json`。`GET /api/scripts/:id/branches` / `POST .../branches { name?, fromSeq? }`；`fromSeq` 默认当前分支最后事件序号、不得大于它，基线状态 = `stateAt(fromBranchId, fromSeq)`；`createBranch` 记录父分支。API 客户端模块级 `activeBranchId`（`setActiveBranch`），所有 `request` / SSE / 导出自动带 `X-Branch-Id`；服务端 `branchForRequest` 依次读 `X-Branch-Id` 头、`?branch`、否则主线，并校验分支属于该剧本。快照返回 `branchId / branchName / mainBranchId / branches`；turn / retry / events revert / ops / 角色新增与召回 / 摘要 / 导出均传当前 `branchId`。
- **回放与回退**：`GET /api/scripts/:id/replay?seq=N` → `{ seq, state, eventCount }`（`stateAt(branch, N)` 投影）；`POST /api/scripts/:id/rollback { seq }` → `Repo.rollback` 生成 system 逆操作事件（只追加），返回 `event / diff`；同一状态无差异时 `event: null`。`BranchReplayModal`：分支切换 / 新建（当前尾部或选中事件）、事件时间线（按 seq 倒序，显示 source / turn / 操作摘要）、点击事件预览该序号角色状态与事实 / 线索数量、回退（二次确认）、从序号建分支。
- **回合正文编辑**：`turn-edit.ts`：`normalizeEditedBlocks`（kind 白名单、对白必须有 characterId、正文非空、最多 60 块）；`stateBeforeTurn` 取回合 `stateResult.eventSeq - 1`（无事件则当前状态）；`validateEditedTurnBlocks` = normalize + `validateStageBlocks(stateBefore, scene.cast, blocks, userOnly)`。`PATCH /api/scripts/:id/turns/:turnId { blocks }` 只改 `blocks_json`，不动状态与事件；`TurnEditModal` 逐块编辑（类型 / 角色 / 正文 / 上移下移 / 增删）、显示当前正文即状态说明。
- **swipe 备选**：`generateSwipeBlocks` 取原回合 `manifest.systemText` 追加「备选生成 · swipe」指令，调用主演出模型（同输入 / 说者 / 在场名单 / playerId），用 `stateBeforeTurn` 做 `validateStageBlocks`（两次尝试），成功后追加 `turns.swipes_json`（不改正文 / 状态）；`POST .../turns/:turnId/swipe/apply { index }` 把选中的备选设为当前正文，原正文放回该备选位；`TurnEditModal` 可生成、显示、采用备选，采用后不自动重算状态。
- **独立重算状态**：`recomputeTurnState` 只允许最新回合、本场未结束（分别 409 / 400）；先以 `stateBeforeTurn` 校验当前 blocks + 场记调用（最多两次）并整批 `validateOperations`（模型引入人物同样做唯一名 / 每场上限 3 / 预建行），任何校验失败返回 400/422/502 且不改数据；全部通过才 `rollback(branch, oldEventSeq - 1)`、`appendEvent(..., "model", ops)`（并处理 model devised 新人物 / 加入 cast）、`updateTurnStateResult({ status: "ok", eventSeq, diff })`，返回新 turn / event / diff。旧事件仍保留在历史里可回放。`TurnEditModal` 有「保存正文」「保存并重算状态」「单独重算状态」，非最新 / 场已结束按钮禁用。
- **验证**：`tests/m2-branch-edit.test.mts` 5 项（分支基线 / 隔离与非法参数、回放 / 任意序号回退 / 历史只增 / 相同状态不追加、正文编辑 + 非法拒绝、独立重算含失败不污染 / 非最新 409 / 旧事件可回放、swipe 生成 / 采用 / 交换）。全量 41 项通过、`tsc`、`build:web`。真实 OpenKodo `openkodo/deepseek-v4.1-flash-1214` 通过 UI 实测：预览 #1、建支线 A 并切换、支线发一轮（1 回合 5 块 status ok；主线仍 2 回合 2 事件）、主线编辑正文保存不改状态、生成 swipe 并采用、单独重算状态成功、回退到 #1 追加 system 事件并恢复 seq1 状态；控制台 0 错误；截图 `m2-branch-replay-1440.png`、`m2-branch-stage-1440.png`、`m2-turn-edit-1440.png`。
- **边界与已知限制**：分支只隔离事件 / 状态投影 / 回合；章节 / 场次等静态资料、人物表元数据、场次结束状态为剧本级共享；新分支不复制源分支回合 / 事件，开局上下文 = 基线状态 + 剧本级摘要；对已结束场次的回退 / 分支不会自动重新打开该场；重算状态仅最新回合，并以该回合事件前状态为基线（回合后的 system 事件可能被一并回退）；手动正文编辑只校验舞台块 / 对白合法性，不校验 / 修改状态操作（需另行重算）。

### 18.3 M2-3 流式与成本（已完成，2026-12-30）

- **流式调用**：OpenAI 适配器 `performStage(req, onToken?)` 在传入 `onToken` 时使用 `callChatStream`（请求体 `stream: true`，`Accept: text/event-stream`），逐行解析 `data:` 的 `choices[0].delta.content`（也兼容数组 content / `message` 字段与 `[DONE]`）；`ReadableStream` 跨 TCP chunk 的行缓冲在应用层拼接；若响应不是 SSE 自动回退非流式 JSON 并一次性回调全文。`callChat` / `callChatStream` 都返回 `{ content, usage? }`，usage 映射为 `{ promptTokens, completionTokens, totalTokens }`。
- **可读草稿**：`extractStagePreview(raw, names)` 从可能不完整的舞台块 JSON 中按 `"kind"` 所在段查找 `characterId` 与 `text`（支持未闭合字符串 / 尾随反斜杠 / 转义字符），旁白原样、对白 `角色名：正文`、舞台说明 `（正文）`，不输出任何 JSON 语法；它只用于展示。`TurnRunner.runTurn` 新增 `onStagePreview` / `onPhase` 回调；原始分片累积 → 提取预览 → 回调；最终仍等待完整 `raw`，经 `parseStageResponse` + `validateStageBlocks` + 场记校验后才 `insertTurn/appendEvent`。失败时预览只作提示，不落库。
- **SSE 协议**：回合 `/turns` 流式响应的事件顺序为初始 `status {phase:"stage", message:"主演出流式生成中…"}` → 若干 `stage-preview {preview}`（仅在预览变化时发）→ `status {phase:"scribe", message:"主演出完成，场记校验中…"}` → `result {RunTurnResult}`；非 SSE 客户端仍收普通 JSON。前端 `postTurnStream` 新增 `onStagePreview`，`App.submitTurn` 将预览放到 `stagePreview` state；`#feed` 内渲染 `.stage-stream`（`busy && stagePreview`，含「整段 JSON 校验通过前不入库」），`finally` 清空并用最终快照刷新。
- **成本配置**：`ModelSettings.maxTokens`（默认 0；`max_tokens` 仅在 >0 时传）与 `ModelSettings.reasoning`（默认 `""`；`reasoning_effort` 仅在 `low|medium|high` 时传）；优先级 stored settings > process.env > `.env.local` > 默认，环境变量 `LIVING_STAGE_MAX_TOKENS`、`LIVING_STAGE_REASONING`；`saveModelSettings` 解析 / 归一（maxTokens 取整且 0..200000、reasoning 非法归一为空）；`publicSettings` 与前端类型 / 设置弹层「成本与输出限制」字段同步；`buildChatBody` 统一用于主演出 / 场记 / 摘要 / 流式与非流式请求。
- **usage**：`StageResponse / ScribeResponse / SummaryResponse` 增 `usage?`；`TurnRunner` 把主演出与场记 usage 写入 `manifest.usage`（有则写，无则不影响）；摘要返回 usage 但暂未持久化。
- **验证**：`tests/m2-stream.test.mts` 4 项（草稿提取含对白 / 舞台说明 / 转义；`buildChatBody` 条件字段与 settings 存取归一；本地 mock OpenAI SSE 服务器按碎片切行 → 3 个 delta → usage → 非流式回退与请求体参数；回合 SSE 顺序 `stage-preview → status → result`、草稿不泄漏 JSON、记录 manifest.usage）。全量 45 项测试通过、`tsc`、`build:web`。真实 OpenKodo `openkodo/deepseek-v4.1-flash-1214` 经 Magpie 实测：SSE 200 / 106 事件 / 103 次预览 / 首个约 4.99s / 总 11.2s / `status: ok` / usage 1274+2041；设置弹层 `2048/low` → `4096/medium` 保存生效、第二轮 231 次预览 `status: ok`（usage 1645/1978）；实测截图 `m2-stream-preview-1440.png`、`m2-settings-cost-1440.png`；控制台 0 错误。
- **边界**：流式只用于主演出正文草稿展示（场记仍非流式；摘要不流式）；草稿不落库、不参与校验 / diff / 撤销；usage 仅在供应商返回时存在；`reasoning_effort` 非所有 OpenAI 兼容供应商支持（留空即不传）；设置的服务商测试未强制验证 `max_tokens` 是否包括 reasoning tokens（界面提示推理模型要留足）。

### 18.4 M2-4 剧本类型与私有剧本包（已完成，2026-12-30）

- **剧本类型**：`ScriptMeta.mode?: "director" | "immersive"`（缺省 director）；`PATCH /api/scripts/:id` 校验（非法值 400），`GET /api/scripts`、快照与 `.lspkg` manifest 都携带 mode；演示种子为 director；新建空白剧本同为缺省 director。前端「编辑剧本资料 → 剧本信息」新增剧本类型下拉（保存进 patch），首页卡片 / 介绍页显示类型标签，首页剧本库按「全部 / 导演剧本 / 沉浸剧本」筛选并在无匹配时给空态。当前 mode 只作元数据与展示，不改变回合校验 / 上下文 / 事件流；沉浸的「我的视角」界面隐藏、提示词约束、导演视角提示 / 二次确认与动态章节导演按 §17 排期在 M3。
- **私有包格式 `.lspkg`**（fflate ZIP，level 6）：`manifest.json`（format `living-stage-package`、version `1`、title、scriptId、mainBranchId、mode、exportedAt、cover（`assets/cover.<ext>` 或 null）、counts、files{相对路径→sha256}）+ `script.json`（meta；删除内嵌 cover）+ `initial-state.json` + `branches.json`（含 baseState / fromSeq / parentBranchId / createdAt）+ `characters.json / locations.json / chapters.json / scenes.json / lore.json / threads.json / facts.json / turns.json / events.json / summaries.json`（每条分支的回合 / 事件合并为数组）+ `assets/cover.<png|jpg|webp|gif>`（仅有封面时）。JSON 一律 `strToU8(JSON.stringify(..., null, 2))` 按 UTF-8 写（不要传 latin1 参数）。
- **导出**：`package.ts: exportScriptPackage(repo, scriptId)`；`GET /api/scripts/:id/export` → `application/zip` + `Content-Disposition` `.lspkg`（整本剧本，全部分支 / 事件 / 回合 / 摘要）。旧 `/export` JSON 与前端 `.script.json` 下载已替换（1.0 前不保留兼容）。
- **导入**：`package.ts: importScriptPackage(repo, zipBytes)`；`POST /api/scripts/import/package`（原始字节，≤32MB）：校验 ZIP / manifest / format / version / 逐文件 sha256 / 必需 JSON / 封面 ≤2MB；**始终生成新 scriptId**（不覆盖 / 合并已有剧本），重建 branchId / turnId 映射；事件按全库 `events.seq` 自增插入并建 `seqMap`（旧→新），据此重写 `branches.fromSeq`、`turns.stateResult.eventSeq`、`diff[].seq`，按分支 baseState 重放 `state_snapshots`（applyOperations 使用新 seq，`lastChangedSeq` 等序号字段自然映射到新 seq）、`summaries`（新 id `sum:<scriptId>:<scope>:<refId>:<kind>`，重映射 from/to turn 与 seq）、facts / threads 等；封面还原进 `script.cover`；最后 `repo.rebuildSearchIndex(scriptId)` 重建 FTS；全程 `inTransaction`，失败回滚不产生半成品。**注意** `events.seq` 是全库共享自增（跨剧本），导入事件的新序号取决于库内已有事件数，所以 fromSeq / eventSeq / diff.seq / lastChangedSeq 必须以映射后的新 seq 为准，不能保留导出时的旧序号。
- **前端**：首页「导入剧本包」（`<input type=file accept=".lspkg,application/zip">` → `importScriptPackage(file)`，成功后刷新剧本库、清空筛选到全部并 toast）；侧栏「导出剧本包 .lspkg」「冒险书 Markdown」「冒险书 HTML」；`api.ts` 的 `downloadScriptPackage` 改 `.lspkg`，新增 `importScriptPackage(file)` 与 `downloadAdventure(id, title, format)`（带 `X-Branch-Id`）；资料弹层「从剧本包读取封面」改用 fflate 解 `.lspkg`（manifest.cover 或 `assets/cover.*` → data URL，≤2MB，32MB 上限），提示文案同步；`packages/web/package.json` 增 fflate；首页筛选条（`.home-filter`）。
- **冒险书**：`adventure.ts: buildAdventureBook(repo, scriptId, branchId?)` 生成 Markdown 与自包含 HTML（内联 `<style>`，不使用 `<script>`；所有插值经 `escHtml`）；`GET /api/scripts/:id/adventure?format=md|html`（其它 format 400）按 `branchForRequest` 的当前分支导出；内容含剧本标题 / 类型 / 当前分支 / 简介 / 介绍、人物、地点、章节与场次（场 / 章摘要）、有回合场次的演出正文（旁白 / 对白 / 舞台说明）、设定与线索附录（含当前状态），空内容给占位文案；HTML 标题 `… · 冒险书`，文件 `…-adventure.md|html`。
- **验证**：新增 `tests/m2-package.test.mts` 4 项——(1) mode 默认 / 切换 / 非法 400 / 列表与快照；(2) 导出→导入往返（14 JSON + assets、manifest sha256、新 id、分支父子与 fromSeq、状态 / 事实 / 线索 / 回合 diff / 摘要 / 封面 / FTS，按映射后的序号比对 lastChangedSeq，导入后可继续发回合）；(3) 非 zip / 缺 manifest / 篡改 script.json / format 不符 400 且不产生新剧本；(4) 冒险书 MD / HTML 内容与标题转义（`<雾港&谜案>`）、HTML 无 `<script`、format=xml 400。全量测试通过、`tsc`、`build:web`。真实 UI 实测（OpenKodo `openkodo/deepseek-v4.1-flash-1214` 经 Magpie）：首页类型标签与筛选（全部 1 / 沉浸 0 空态 → 切类型后沉浸 1）；资料弹层改 immersive 保存（toast 与 API 确认）；导出 `.lspkg`（14 JSON，sha256 全匹配）；冒险书 MD / HTML 下载（章节齐全、HTML 无脚本）；首页导入 → 2 本（类型 immersive），导入后的剧本用真实 OpenKodo 发一轮（回合 2→3、`status: ok`、6 blocks、`eventSeq 5`、usage 记录、事件 3 条、toast「本轮完成 · 状态变化 6 项」）；给 demo 设封面后导出带 `assets/cover.jpg` 的包（manifest.cover、哈希全对、script.json 无内嵌 cover）再导入 → 首页封面还原；无封面剧本「从剧本包读取封面」解 `.lspkg` 预览 `image/jpeg` 并保存（72351 字符 data URL）；浏览器控制台 0 错误。
- **边界**：私有格式，不做 ST 兼容；包内资产目前仅封面（角色卡 PNG / CHARX 属 M3）；导入只新建、不合并 / 覆盖；无跨版本迁移（1.0 前可破坏性变更）；冒险书只读、不含事件操作日志；`mode` 尚未接入视角过滤 / 提示词软锁（M3）。

## 19. M3 施工进展（2026-12-30）

### 19.1 M3-1 我的视角 / 导演视角（建议 1，已完成，2026-12-30）

- **视角规则**：`packages/web/src/view.ts`（无 React 依赖的纯函数）`usablePlayerId` / `defaultViewMode`（沉浸剧本 + 可用「我的角色」→ `player`；导演剧本 / 无我的角色 → `director`）/ `resolvePlayerView`（选 `player` 但无有效我的角色 → 回退 `director`）。前端 state `viewMode` 只在进入剧本首次 `loadSnapshot` 按 `defaultViewMode` 初始化（`viewInitRef`，`enterStage` 重置）；切分支 / 回合后刷新不重置；舞台顶栏 `.view-toggle` 显示当前（我的视角 · 角色名 / 导演视角）并用 `window.confirm`：切到导演视角提示会显示全部档案 / 线索备注 / 未公开事实；切回我的视角提示将隐藏未公开信息；无「我的角色」时点我的视角只 toast 提示去资料设置；拒绝 confirm 保持原视角。
- **右栏过滤（纯函数）**：`visibleFactsForView`——`player` 时仅保留 `knows` 含该事实 id 的事实；`visibleThreadsForView`——`player` 时清空 `note`（标题 / 状态仍显示）；`visibleOthersForView`——`player` 时过滤 `lifecycle === "planned"`；`relationshipsForView`——`player` 时我的角色卡保留全部关系，其他角色卡只留 `target === playerId`（显示「对你」）。`App.tsx` 渲染：他人角色卡显示「在场」/ 地点 / 情绪 / 对你的关系，隐藏 profile role / tier / 目标 / 状况 / 携带 / 已知；其他人物行隐藏 tier / 生命周期（除我的）/ role / purpose；对话中非我角色的 role 子标题隐藏；我的角色卡完整。Tab 计数按可见项（角色 = 在场 + 过滤后的其他人物；线索与事实 = 线索 + 已知事实）；`.rail-view-banner` 说明当前视角；`.rail-view-note` 在「线索与事实」面板说明我的视角。设定库（lore）原文暂不按视角隐藏。
- **状态变化**：`StateDiff.targetId` 由 `diffOperations` 对 `setRelationship` 填充。`visibleDiffRows(diffs, playerView, playerId)` 在 `player` 时只留 `item.characterId === playerId` 或 `item.kind === "setRelationship" && item.targetId === playerId`，返回 `{ item, index }[]` 保留原始 diff 下标；`App.tsx` 的回合「状态变化 · n」、`submitTurn` 的 toast / 自动开抽屉、抽屉标题与说明均按可见数 / 可见行，`undoOp(seq, i)` 仍用原始下标（不重排），`undoAll` 仍按全量 diff。「我的视角」下撤销按钮仍保留（见边界）。
- **主演出提示约束**：`POST /api/scripts/:id/turns`（SSE 与普通 JSON 同）及 `/turns/:turnId/retry` 读取 body `view`（仅 `"player"` 视为我的视角；缺省 / 其他为导演视角）→ `TurnRunner.runTurn({ playerView })`：`manifest.playerView` 记录布尔值，`performStage` 传 `StageRequest.playerView`。`buildStagePrompt(req)` 仅在 `req.playerId` 有效且 `req.playerView` 时追加【我的视角】约束：只把玩家已知事实当确定信息；未公开事实 / 线索备注 / 他人目标与秘密不得在旁白 / 对白 / 舞台说明中主动揭示；可用隐瞒 / 回避 / 传闻 / 误解；仍不得替玩家角色行动或决定。**不改** `buildContext` / 状态卡 / 线索注入（上下文仍全知，约束是提示词软锁），不改校验、事件、事实与 `stateResult`；快照、上下文检查器、`.lspkg` 均保持全量（不防技术型剧透）。前端 `submitTurn` 在生效「我的视角」时传 `view: "player"`，并用 `visibleDiffRows` 计算 toast / 自动开抽屉的可见数量；`api.ts` 的 `postTurnStream` / `retryTurn` 类型加 `view`。swipe / 重算状态 / 手动编辑属导演操作，未加 view。
- **验证**：`tests/m3-view.test.mts` 5 项——(1) 默认视角 / 回退 / 可用我的角色；(2) 右栏过滤（事实 known、线索 note 清空、planned 过滤、关系只留对我）；(3) `visibleDiffRows` 原始下标与 `targetId`（我的变化 / 他人对我的关系 / 我 learnFact 可见；他人变化、世界 addFact、线索推进隐藏）；(4) `buildStagePrompt` 仅在「我的角色 + 我的视角」加约束，导演视角 / 无我的角色不加；(5) HTTP 回合 `view: "player"` → `manifest.playerView === true`、导演视角 / 未传为 false；回合与事件正常追加；快照事实 / 线索备注 / 人物仍全量。全量测试通过、`tsc`、`build:web`。真实 UI + OpenKodo `openkodo/deepseek-v4.1-flash-1214` 经 Magpie 实测：初始导演视角（无我的角色，点击我的视角只提示先设置）；把 demo 设为沉浸 + 我的角色 `rai` 后重新进入默认「我的视角 · 雷伊」；我的视角下角色 5 / 线索与事实 3，我的角色卡完整、其他角色卡「在场」且无 profile / tier / 目标 / 携带 / 已知、计划中魏斯隐藏；线索 2 条标题但备注 0 条、已知事实 1/3（f1「账本藏在灯塔地窖」）、无 knownBy；切导演视角 confirm 文案「切换到导演视角（全知）…」→ 接受后全知恢复（线索备注 2、事实 3 含 knownBy、人物 3 含魏斯与档案，角色 6 / 线索与事实 5）；切回我的视角 confirm 文案「切回我的视角后，只显示雷伊…」→ 接受后隐藏恢复；拒绝 confirm 保持；以「我 · 雷伊」发真实回合：`turns 3`、`status ok`、8 blocks、`manifest.playerView: true`、usage 记录；全部 12 项 diff 中我的视角仅可见 2 项（均为 rai 的 `learnFact`，抽屉标「场记提取 · 2 条操作（我的视角）」，原序号 8/12 与 12/12），各回合按钮显示 1 / 1 / 2；回复未出现未公开事实字符串（`钥匙是钟楼的` / `门锁被换过` / `塞拉斯说第二天早上才发现新划痕`）；沉浸但取消我的角色 → 默认导演视角且点击我的视角只提示；控制台 0 错误。
- **边界**：当前只做普通用户体验层软锁——快照 / 上下文检查器 / `.lspkg` / 开发者读取仍全量，不防技术型剧透；后端按视角过滤、隐藏检查器全知内容、输出防泄露校验属后置。导演级操作按钮（撤销 / 全部撤销 / 分支 / 回退 / 编辑正文 / 设为我的角色 / 提升 / 新增等）未在「我的视角」下禁用；`view` 是前端选择并提交的提示词参数（切导演视角必须确认，但不是安全边界）；swipe / 重算状态 / 编辑未接 view；设定库 lore 原文、首页 intro 未按视角隐藏；视角不持久化（每次进入按剧本 mode + 我的角色默认，期间当前舞台会话保持）；实时草稿（M2-3）在 playerView 下由同一主演出生成，仍以最终校验结果为准；提示约束依赖模型遵守。

### 19.2 M3-2 第二人称叙述 +「你的」状态变化（建议 2，已完成，2026-12-30）

- **提示词**：`buildStagePrompt(req)` 新增规则只在 `player && req.speaker === player.id` 时追加【第二人称叙述】：旁白 / 舞台说明 / 其他角色对白在指称玩家角色时必须用「你」，不要用角色名或第三人称；仍不得替 ta 行动 / 决定 / 写台词；说明此规则优先于旁白口吻中的第三人称设定；与 `playerView` 无关（「我的视角」+ 我发言时两个约束同时存在）。导演 / 旁白 / 其他角色说者不加；用户输入前缀保持 `【用户以「角色名」的身份输入】`。`TurnRunner` 在 `manifest` 记录 `secondPerson: !!playerId && input.speaker === playerId`（与 `playerView` 一起便于核查）；主演出仍由既有 `StageRequest.speaker` 传给适配器。
- **状态变化 / 关系变化**：`view.ts` 增 `isPlayerRelatedDiff`（actor === playerId 或 `setRelationship` 且 `targetId === playerId`）、`prioritizeDiffRows(rows, playerId)`（只调整顺序，保持 `{ item, index }` 原始下标供撤销）、`parseRelationshipSide`（解析 diff 的 `"stance · 信任 n"`）、`formatTrust`（正数带 +，空为 —）、`relationshipDiffParts(item, playerId, nameOf)`（`setRelationship` 文案：`who` 在 actor 是我时为「你」；`label` 为「对{你/对方名}的信任（beforeStance → afterStance）」；beforeTrust / afterTrust 为数值；缺 `targetId` 或无法解析时返回 null，退回通用「关系」展示）。`App.tsx` 的 diff 抽屉：`diffRows = prioritizeDiffRows(visibleDiffRows(diffAll, isPlayerView, playerId), playerId)`；非关系行 `who` 在 `characterId === playerId` 时为「你」；关系行使用 `relationshipDiffParts`；「操作 n/N」与撤销仍用**原始下标**；我的视角下沿用 `visibleDiffRows` 的子集，导演视角下全量显示但涉及「你」的项置顶 + 第二人称，其他项与顺序保持原样。
- **验证**：`tests/m3-second-person.test.mts` 3 项——(1) `buildStagePrompt`：说者=我的角色时含【第二人称叙述】、必须用「你」、不得代 ta、与【我的视角】可并存；导演 / 旁白 / 其他角色说者不含；无我的角色不含；(2) `prioritizeDiffRows` 涉及「你」置顶且原下标保留（[1,2,3,0,4]）、无我的角色顺序不变；`relationshipDiffParts`（他人对我 / 我对他 / 他人对他人）、`parseRelationshipSide` / `formatTrust`、turn 缺 targetId 回退；(3) HTTP：`PATCH` 设我的角色后，`speaker: rai` 回合 `manifest.secondPerson: true`、`playerView: true` 且不替我的角色对白；`director` / `mira` 说者 `secondPerson: false`。全量测试通过、`tsc`、`build:web`。真实 UI + OpenKodo `openkodo/deepseek-v4.1-flash-1214` 经 Magpie 实测：演示剧本设 immersive + 我的角色 `rai` 后以「我 · 雷伊」发一轮 → `status: ok`、9 blocks、`manifest.playerView: true`、`manifest.secondPerson: true`、usage 记录；AI 输出用「你」4 次、`雷伊` 0 次（「你的手按上米拉的肋侧时，布料下的肌肉先绷了一下…」「她低头看了一眼你搭在她肋侧的手」）；本轮 3 项 diff（世界新增事实 / 雷伊得知事实 / 米拉得知事实）中，我的视角自动抽屉 / 重开仅 1 项「你 得知事实」（原操作 2/3），导演视角 3 项全显且该行置顶（`who` 顺序：你 / 场记 / 米拉，原操作 2/3、1/3、3/3）；回合同样 `#feed` 尾部显示「状态变化 · 1」→ 导演视角「状态变化 · 3」；控制台 0 错误。
- **边界**：只改提示词与展示，不改事件 / 事实 / 校验 / 状态结果；第二人称是模型提示约束，依赖模型遵守；关系第二人称文案依赖 `StateDiff.targetId`（M3-1 起的新 `setRelationship` diff 才有；旧回合缺 targetId 退回「关系」通用展示）；没有「我的角色」时不启用第二人称；导演 / 旁白 / 其他角色说者与文风保持原样；不加持久化数据；TTS 无关（无 TTS）。

### 19.3 M3-3 每轮「轮到你了」+ 可点选行动（建议 3，已完成，2026-12-30）

- **生成接口**：`POST /api/scripts/:id/suggestions`（body `{ sceneId, turnId? }`；`api.suggestions` 自动带当前分支 `X-Branch-Id`）。校验：场景存在且未结束；`ScriptMeta.playerCharacterId` 有效（否则 400）；最新回合存在（400）；若传 `turnId` 必须是分支最新回合（否则 409）；最新回合必须属于该场（否则 409）；适配器无 `performSuggestions` → 501。收集请求：`script` / `scene` / `playerName` / `playerGoals` / `playerInventory` / `knownFacts`（仅 `state.characters[playerId].knows` 中的事实内容）/ `openThreads`（仅状态为 open / advanced 的线索标题，**不含 note**）/ `castNames`（本场 cast 名字）/ `recent`（当前场最近 2 条 `status: ok` 回合：index、玩家 / 说者输入 input、`renderBlocks` 正文）；不注入其他角色状态、未公开事实、线索备注。`llm.ts` 增 `SuggestionRequest / SuggestionOption / SuggestionResponse`、`LLMAdapter.performSuggestions?`、`buildSuggestionPrompt`、`parseSuggestionOptions`（试用 JSON.parse，失败则截首个 `{` 到末个 `}` 容错；最多 3 条；每条 text 必须非空且 ≤80、cost 可选且 ≤60；合法项 <2 返回 null）。OpenAI 适配器 `performSuggestions` 用 `summaryModel || scribeModel || stageModel` 调 `callChat(..., 0.7)`（非流式；与既有 max_tokens / reasoning 共用），解析失败抛错；`runtimeScriptedAdapter` / `scriptedAdapter` 提供确定性选项。接口不写库、不 append event、不改 turn / state；LLM 或解析错误 → 502 `行动建议生成失败：…`。
- **前端**：`api.suggestions(id, { sceneId, turnId? })` → `{ options }`。`App` 增 state：`suggestionOptions { turnId, options } | null`、`suggestionLoading`、`suggestionsOn`（初始读取 `localStorage["lsp-suggestions"] !== "off"`，默认开）、`suggestionSeq` ref。`setSuggestionsEnabled(v)` 写 localStorage；关闭时 `resetSuggestions()`（seq+1、清 options、清 loading）。`submitTurn(opts?: { text?: string; speaker?: string })`：支持由建议触发的指定文本 / 说者（用于直接发送），开始前 `resetSuggestions()`；成功后若 `suggestionsOn && myCharacter && playerInCast && !sceneDone`，`void requestSuggestions(res.turn.id, scene.id)`，不阻塞；`requestSuggestions` 用 seq 丢弃过期响应，catch 静默（`行动建议失败不影响正回合`），finally 清 loading。`resetSuggestions()` 也用于 enterStage / goHome / selectBranch / setMyCharacter。展示条件：`canSuggest = suggestionsOn && myCharacter && playerId && playerInCast && !sceneDone && latestTurnOk`；`showSuggestionBox = canSuggest && (suggestionLoading || (suggestionOptions.turnId === latestTurn.id && options.length > 0))`。渲染在 `.stage-scroll` 与 `.composer-wrap` 之间（`.turn-suggest`）：标题「轮到你了 · 角色名」+「关闭行动建议」；选项按钮显示 `text` 与 `代价：cost`；点击选项 = `setSpeaker(playerId); setInput(text); inputRef.focus()`；每项右侧「发送」= `submitTurn({ text, speaker: playerId })`；`composer-hint` 增 `.suggest-toggle`「行动建议：开/关」（`aria-pressed`）。关闭或无建议时区块不渲染（行为如原样）。CSS 新增 `.turn-suggest*` / `.suggest-*` / `.suggest-toggle`（选项区限高 `max-height: 188px; overflow-y: auto`）。
- **验证**：`tests/m3-suggestions.test.mts` 4 项——(1) `buildSuggestionPrompt` 只含玩家可知信息（known facts / 线索标题 / 最近回合 / 目标 / 携带 / 在场），系统约束 2–3 个带代价、不得代写玩家台词 / 决定、JSON options text/cost，user 不含隐藏真相；(2) `parseSuggestionOptions`（2 / 3 条、截断到 3 条、1 条 → null、空 / 非 JSON → null、markdown 包围容错、空 text 剔除、过长 text / cost 剔除）；(3) HTTP 建议：无我的角色 400；有我的角色后 200 返回 2 条（含 cost）；捕获请求 `knownFacts == ["账本藏在灯塔地窖"]`、`openThreads` 仅两条标题、`castNames == [雷伊, 米拉, 塞拉斯]`、`recent` 以最新回合结尾；`buildSuggestionPrompt` 用户串不含「钥匙是钟楼的 / 门锁被换过 / 钥匙却在钟楼 / 塞拉斯说第二天早上才发现新划痕」；调用前后 `turns / events / facts` 深比较完全一致（不写库）；旧回合 `turnId` 409、非当前场 scenes 409、缺场 / 不存在 404；运行时脚本化适配器返回 2 条默认选项；(4) 建议失败 502 后正回合已落库且 `turns / events` 不变，随后建议恢复 200、下一回合正常。全量测试通过、`tsc`、`build:web`。真实 UI + OpenKodo `openkodo/deepseek-v4.1-flash-1214` 经 Magpie 实测：以「我 · 雷伊」发一轮（`status: ok`、8 blocks、`manifest.playerView / secondPerson` 为 true）后，输入区上方出现「轮到你了 · 雷伊」+ 3 个带代价选项（「绕到灯塔背面湿砖处，查看地窖的锁 · 代价：离塞拉斯一段距离，脚夫的低语未必听得清」/「留在原地，追问塞拉斯值夜时的换班习惯 · 代价：他会起疑…」/「让米拉察觉塞拉斯按着门把的手，自己不作声 · 代价：米拉可能主动招惹他…」，无台词引号）；点击第一项 → 输入框等于该文本、`activeElement` 为 `#composerInput`、说者「我 · 雷伊」（`aria-pressed=true`）；点击该项「发送」→ 第 4 回合 `status: ok`、9 blocks、speaker=rai、input 为该建议文本、`manifest.playerView / secondPerson` 为 true；随后又生成新一轮 3 个带代价选项（如「用钟楼钥匙试锁，比对锁孔细纹 · 代价：钥匙折断或暴露持有物」）；点击 `composer-hint` 开关关闭 → `.turn-suggest` 数量 0、开关「行动建议：关」、`aria-pressed=false`、localStorage 为 `off`，输入框 placeholder 正常；刷新后重新进入 → 默认我的视角、无建议条、开关仍为关 / `off`；重新开启 → 开 / `on` 且不为旧回合自动请求；控制台 0 错误。
- **边界**：建议是独立调用，不写库，不改正回合 / 事件 / 状态；模型失败 / 解析失败 / 适配器不支持只导致不显示建议（前端静默隐藏），不影响已落库回合；建议使用 `summaryModel` 档位（可配置为低成本模型，未新增独立模型配置字段）；前端仅在我的角色有效且在本场 cast 中时请求 / 展示，后端校验我的角色有效但不强制在场；只基于当前分支最新回合且最新回合属于当前场，前端按 `turnId === 最新回合` 校验；建议不持久化（刷新后不显示，直到下一回合生成）；「行动建议」开关持久化在浏览器 localStorage；「不得代写玩家台词 / 决策」依赖提示词与解析规则（无额外输出后校验 / 过滤）；无自动演出与 TTS。

### 19.4 M3-4 用户 persona（跨剧本的「你」，建议 4，已完成，2026-12-30）

- **档案与存储**：`packages/engine/src/types.ts` 增共享类型 `UserPersona`（name / address / pronouns / catchphrase / petPeeves / playPreferences，均可选）；`packages/server/src/persona.ts`：`normalizePersona`（仅读取字符串、trim、按上限截断：name/address 60、pronouns 40、catchphrase 120、petPeeves/playPreferences 300；返回六键对象、空串为未设）、`hasPersonaFields`、`getPersona(repo)`（读 settings 表 key persona）、`savePersona(repo, patch)`（合并式：只更新 patch 中给出的字符串字段，空串清除该字段，未给字段保留）。全局、跨剧本共用，与 `ScriptMeta.playerCharacterId` 独立。HTTP：`GET /api/settings/persona` / `PUT /api/settings/persona`（其他方法 405）。
- **上下文注入（规则预算内）**：`BuildInput.persona?`；`context.ts` 导出 `personaLineForContext(p)` → 【用户档案】称呼用户为「…」；用户名字：…；用户代词：…；用户口头禅 / 说话习惯：…；用户雷点（请避免）：…；用户扮演偏好：…；NPC 对白可用「称呼 or 名字」称呼用户（玩家角色）（不改变剧本设定与硬规则）。`buildContext` 先算原始规则段（含输出格式）token，`room = budget.rules - estimateTokens(rulesTextBase) - 1`，`room > 0` 时用 `trimTo(personaText, room, "用户档案")` 截入，否则 `dropped.push({ what: "用户档案", reason: "规则预算不足，本轮未注入" })`；不设置 / 空档案时 `rulesText` 与改动前逐字符一致（不设置时无影响）。`TurnRunner` 每次 `runTurn` 读 `getPersona(this.repo)` 传入 `buildContext`。
- **`.lspkg` 可选携带**：`exportScriptPackage(repo, scriptId, { includePersona?: boolean })`：默认不写 `persona.json`；`includePersona === true` 且 `hasPersonaFields(getPersona(repo))` 时写 `persona.json`（sha256 进 `manifest.files`）；persona 为空则不生成该文件。`GET /api/scripts/:id/export?includePersona=1` 透传。`importScriptPackage`：zip 内存在 `persona.json` 时读 JSON → `normalizePersona` → 有内容则 `repo.setSetting("persona", p)`（事务内与剧本同提交）；返回 `{ scriptId, title, personaImported }`（默认导出包没有该文件 → 不碰本机档案）。导入带档案的包会覆盖本机用户档案。
- **前端**：`api.getPersona / savePersona`；`manage.tsx` 新增 `PersonaModal`（基于 `Dlg` 宽弹层）：六字段表单 + 「导出剧本包时携带用户档案」复选框；保存 → PUT + 写 `localStorage["lsp-package-persona"]`（on / off，默认 off）+ toast；读取失败展示错误、保存失败保留弹层。入口：首页顶栏 `HomeHeader` 图标按钮（aria-label「用户档案（persona）」）、舞台顶栏图标按钮、舞台侧栏「用户档案（persona）」；`dialog` 状态扩展 persona（首页与舞台分支都渲染 `PersonaModal`）。舞台「导出剧本包 .lspkg」按 localStorage 偏好给 `downloadScriptPackage(id, title, includePersona)` 传 `includePersona`（附带 `?includePersona=1`）。
- **验证**：`tests/m3-persona-monologue.test.mts` 中 persona 4 项——(1) 默认空 / 合并保存 / 空串清除 / 预算内注入（`estimateTokens(rules) <= budget.rules`）/ 不设置与空 persona 上下文 `deepEqual` 无影响 / 第二剧本同注入 / 预算过小 dropped 且不挤占既有规则；(2) HTTP GET/PUT、合并、清空，回合 `systemText` 含【用户档案】及称呼 / 扮演偏好，清空后不再注入；(3) 导出默认无 `persona.json`、`includePersona` 有且哈希匹配、清空本机后导入恢复 `personaImported` / 默认包不改本机档案 / 空 persona 不写文件；(3b) HTTP `/export?includePersona=1` 与导入响应。全量测试通过、`tsc`、`build:web`。真实 UI + OpenKodo `openkodo/deepseek-v4.1-flash-1214` 实测：UI 用户档案弹层保存「称呼 小岚 / 名字 阿岚 / 代词 ta / 口头禅 慢慢来，别急 / 雷点 不要叫我老板 / 扮演偏好 轻松悬疑，别太血腥」，GET API 六项一致、勾选导出携带写入 `lsp-package-persona=on`；把演示剧本设 immersive + 我的角色 rai，以「我 · 雷伊」发真实回合 → `status: ok`、6 blocks、`manifest.playerView / secondPerson` true，`manifest.systemText` 含【用户档案】全部六项与「NPC 对白可用『小岚』称呼用户」，米拉实际对白「小岚，慢慢来，别急。门就摆在那儿…」——称呼与口头禅都被模型使用；控制台 0 错误。
- **边界**：persona 为全局本机档案，独立于剧本内「我的角色」；默认不进 `.lspkg` / 冒险书；开启导出携带时也仅是包内 `persona.json`（导入才写回本机）；注入占用规则 token，预算不足时整段放弃（不挤占既有规则）并记 dropped；称呼 / 口头禅是否使用取决于模型（提示为「可用」）；字段长度上限截断，不能存任意长文本；没有一键清除全部按钮（逐项清空保存即可）。

### 19.5 M3-5 内心独白（仅玩家可见的私密记录，建议 5，已完成，2026-12-30）

- **数据（schema v6）**：`db.ts` `SCHEMA_VERSION = 6`，新增 `inner_monologues(id TEXT PRIMARY KEY, script_id TEXT NOT NULL, branch_id TEXT NOT NULL, scene_id TEXT NOT NULL, character_id TEXT NOT NULL, text TEXT NOT NULL, created_at TEXT NOT NULL)` 与索引 `idx_monologues_branch(branch_id, character_id, created_at)`（旧库 `CREATE TABLE IF NOT EXISTS` 自动建表）。`repo.ts` 导出 `InnerMonologueRecord`，新增 `listMonologues(scriptId, branchId, characterId)`（按 created_at, rowid 升序）、`addMonologue(scriptId, branchId, sceneId, characterId, text)`（id mono-…、ISO 时间）、`deleteMonologue(scriptId, branchId, characterId, id)`（changes > 0）。
- **HTTP**：`GET /api/scripts/:id/monologues`：校验 `script.playerCharacterId` 在 `chars` 中有效；无效 → `{ monologues: [] }`；有效 → `repo.listMonologues(scriptId, branch.id, playerId)`（当前分支 + 当前我的角色）。`POST /api/scripts/:id/monologues { sceneId, text }`：场次存在（404）且未结束（400「本场已结束，不能记录心声」）；我的角色有效（400「需要先设置『我的角色』才能记录心声」）；text 必须为字符串且 trim 非空（400）、≤1000（400）；`repo.addMonologue(...)`；返回 201 `{ monologue }`；**不写 turns / events / state_snapshots**。`DELETE /api/scripts/:id/monologues/:monoId`：我的角色有效（400）；`deleteMonologue(scriptId, branch.id, playerId, id)` 为 false → 404「心声不存在」（含其他分支 / 其他角色的记录）；成功 `{ ok: true }`。
- **私密注入（模型读取时）**：`TurnRunner.runTurn` 在构建上下文后：`recentMonologues = playerId && input.playerView === true ? repo.listMonologues(scriptId, branchId, playerId).filter(m => m.sceneId === scene.id).slice(-3) : []`；非空时在主演出 `systemText` 末尾追加：`【你的心声（仅你可见，其他角色不可知）】` + 最近 3 条原文（合计截到 280 字）+ 说明「以上是你的内心活动，不是公开台词：其他角色不知道，不得在旁白、对白或舞台说明中引用、转述，或据此让任何 NPC 知晓或改变行为；只可作为你的心境背景。」；`made.manifest.systemText` 用追加后的文本，并记 `manifest.privateNoteCount`；`performStage` 使用同一 systemText。场记（`performScribe`）不接收；`blocks` / `stateResult` / 事件不含心声；`playerView !== true` 的回合不读取心声。
- **前端**：`types.ts` 增 `InnerMonologue`；`api.monologues(id)` / `addMonologue(id, {sceneId,text})` / `deleteMonologue(id, monoId)`（自动带 `X-Branch-Id`）。`App` 增 `composerMode: act | monologue`、`monologues`（加载 effect 依赖 `[scriptId, branchId, myCharacter?.id, isPlayerView]`，仅 `isPlayerView && myCharacter` 才请求，否则清空）；`railTab` 增 `inner`（`openRail` / `onTabKeyDown` / tab 列表同步；`useEffect` 在非「我的视角 + 我的角色」时把 inner 回退 roles；tab 标签「心声」计数 `monologues.length`，面板 `#panel-inner` 列出场次标题 / 时间 / 正文 / 删除按钮与空态提示；`rail-view-note` 说明只存本机、仅当前我的角色可见、不改状态与事件）。输入区：`.speaker-row` 增 `.chip-btn.mono-toggle`（仅 `myCharacter` 存在时显示；`aria-pressed` 表示心声模式）——心声模式下隐藏说者 chip 与「未在本场」提示，改显示「本轮心声」+「我 · 角色名（仅你可见）」；textarea placeholder 改「写下『角色名』的心里话（仅你可见，不会出现在舞台正文，不影响状态）……（Ctrl + Enter 保存）」；发送按钮 aria「保存心声（仅你可见）」；`submitInput()` 按模式分派 `submitMonologue()` / `submitTurn()`；`submitMonologue` 调 `api.addMonologue`、清空输入、追加到 `monologues`、toast「已记下你的心声（仅你可见）」（失败 setError + toast）；`deleteMonologue(id)` 调 API、移除本地项、toast「已删除这条心声」。点击建议选项 / 发送 / 说者 chip 时 setComposerMode(act)；`enterStage` 重置模式与心声列表。CSS 增 `.chip-btn.mono-toggle`、`.speaker-row .chip-btn.mono-toggle`、`.mono-label`、`.mono-item / -meta / -text / -actions`。
- **验证**：`tests/m3-persona-monologue.test.mts` 中 monologue 3 项——(4) HTTP：无我的角色 POST 400 / GET 空；保存后 turns / events / 角色 state 与原来 deepEqual（不写库）、公开回合 JSON 不含心声、GET 仅当前角色与分支可见；新分支读不到主线心声；DELETE 200 后 GET 空、再删 404；切换我的角色为 mira 后旧角色心声不可见且 DELETE 404；切回 rai 可见；空 text / >1000 / 不存在场次分别 400 / 400 / 404；(5) `TurnRunner`：我视角回合 `manifest.privateNoteCount === 1`、`manifest.systemText` 含【你的心声…】与心声原文、公开 blocks 不含心声；turns 的公开字段（input / blocks / swipes / stateResult）与 events 不含心声；`playerView: false` 回合 `privateNoteCount === 0`、systemText 不含心声；记录仍在；全量测试通过（v6 迁移用例同步为 schema_version 6 + inner_monologues 建表）、`tsc`、`build:web`。真实 UI + OpenKodo `openkodo/deepseek-v4.1-flash-1214` 实测：我的视角下切「心声 / 独白」——标签「本轮心声」、「我 · 雷伊（仅你可见）」、toggle「返回行动 / 对白」aria-pressed=true、专属 placeholder、保存 aria「保存心声（仅你可见）」；记录「我怀疑塞拉斯在撒谎，钥匙一定不在他身上。」→ toast「已记下你的心声（仅你可见）」、输入清空、#feed 回合仍 3 且不含心声、API turns 3 / events 3 不变、GET monologues 返回 1 条（character rai、scene s1）；右栏「心声 1」Tab 显示记录「旧码头 · 时间 · 正文 · 删除」；切导演视角 → 心声 Tab 消失（角色 6 / 设定 3 / 线索与事实 7）、#panel-inner 不存在、选中回退角色；切回我的视角 → 心声 1 回来、记录 1 条。切回行动模式发公开回合（speaker=rai，input「我盯着塞拉斯的手，什么也没说。」）→ 第 4 回合 status ok、6 blocks、turns / events 4、manifest.playerView / secondPerson true、privateNoteCount 1、systemText 含【你的心声…】与原文、公开正文不含心声（publicHasPhrase false）、persona 也仍注入（米拉对白「小岚，慢慢来，别急。…」）。UI 点删除 → toast「已删除这条心声」、#panel-inner .mono-item 0、空态提示、Tab「心声 0」、API monologues 0、turns 4 / events 4 不变；控制台 0 错误。
- **边界**：心声按 剧本 / 分支 / 当前我的角色 隔离（切角色后旧角色心声不可见、删除 404；无我的角色 GET 返回空）；保存 / 删除不触发主演出或场记调用、不产生回合 / 事件 / 状态；仅「我的视角」公开回合读取当前场最近 3 条心声作为私密提示，非我的视角不读取；心声原文因此会出现在该回合 `manifest.systemText`（内部全量返回、不防技术型读取），但不进公开 blocks / 输入 / stateResult / 事件，且提示约束依赖模型遵守（无输出后校验）；心声不进入 `.lspkg` 与冒险书；schema v6 建表（1.0 前可直接改表）；前端心声模式与「心声」Tab 仅在有我的角色时可用，Tab 仅我的视角显示；`enterStage` 重置输入模式与列表。

### 19.6 M3-7 章末第一人称回顾（建议 7，已完成，2026-12-30）

- **存储与区间**：复用 `summaries` 表（不改 schema）：回顾以 `kind = "recap:<playerId>"`（如 `recap:rai`）、`scope = chapter | scene`、`refId` = 章 / 场 id 存储，一个角色一份；`SummaryMeta.kind` 放宽为 string（engine + web types）；`saveSummary` 输入 kind、`getSummaryMeta` kind 参数放宽，但仅 `kind === "final"` 才写回 `scenes.summary` / `chapters.summary` 并进 FTS —— recap 不写回、不进 FTS、不影响 M2 final / memory；`Repo.getRecap(scriptId, playerId, scope, refId): { text, meta } | null`。来源区间使用现有 `rangeOfTurns(turns)`（from/to turn id、fromSeq/toSeq 事件序号），与 M2 同章 / 场 final 摘要同源一致。schema 不变（v6）。
- **生成与素材（仅玩家可知）**：`summaries.ts` 新增 `generateSceneRecap(repo, llm, scriptId, sceneId, playerId, branchId?)` 与 `generateChapterRecap(repo, llm, scriptId, chapterId, playerId, branchId?)`。校验：`requirePlayer` 必须当前 `playerCharacterId` 在人物表中（否则报「需要先设置…」）；场末要求 `scene.state === "done"`；章末要求 `chapter.state === "done"` 或本章所有场次都 done；没有可用回合报错；适配器无 `performSummary` 报不支持。素材：`usableTurns` 取当前分支中该场 / 该章全部 `status: ok` 回合，用 `renderTurnText` 输出公开输入 + 舞台正文，`clipForSummary`（5000 token）；`recapKnownContext` 仅附玩家可知信息：`【玩家角色】` 名字、`【你已知的事实】`（仅 `state.characters[playerId].knows` 的事实内容）、`【未结线索】`（仅 open / advanced 的线索标题，不含 note）、`【你的目标】`、`【你的携带】`、`【你与他人的当前关系】`（仅玩家角色自己的 relationships）。**不注入**：未公开事实、线索 note、其他角色状态 / 档案 / 目标 / 已知、第三方 M2 中立摘要。`performSummary({ script, kind: "recap", title, goal, inputText })`，`cleanSummary` 去掉「回顾 / 章末回顾 / 场末回顾 / 第一人称回顾：」前缀，保存 `kind = "recap:" + playerId`。
- **提示词**：`llm.ts` `SummaryKind` 增加 `"recap"`；`buildSummaryPrompt` 对 recap 追加：写一份给玩家角色本人看的第一人称回顾，用第二人称「你」叙述、不是中立的第三方摘要；围绕「你做了什么」「你的选择带来了什么后果」「还没解开的线索」「你与他人关系的变化」，按玩家角色可知范围；2–5 句、最多 280 字；只依据给出的公开正文与「你已知」信息，不得编造、不得泄漏未给出的隐藏事实 / 线索真相 / 他人秘密；不输出标题 / 列表 / JSON / 解释；类型标注「第一人称回顾（你的视角）」。OpenAI 的 `performSummary` 仍走 `summaryModel` 档位（temperature 0.2）。
- **HTTP**：`POST /api/scripts/:id/scenes/:sceneId/recap` 与 `POST .../chapters/:chapterId/recap`：校验我的角色有效（400）、场 / 章存在（404）、已结束（400）、生成 / 重生成并覆盖同一 `recap:<playerId>` 行（保持 `rangeOfTurns` 区间），返回 `{ text, meta }`；错误映射 `还没有|尚未结束|不支持|需要` → 400，其余 → 502。`PATCH` 同路径 `{ text }`：已有回顾（按当前 playerId）为 null → 404；text 非空且 ≤1800（400）；`saveSummary` 用原 `fromTurnId / toTurnId / fromSeq / toSeq / model` 保留来源区间与来源模型，仅改 text，返回 `{ text, meta }`。`buildSnapshot` 计算有效 `recapPlayerId`（`script.playerCharacterId` 在人物表中），为 chapters / scenes 附 `recap: string | null` 与 `recapMeta: SummaryMeta | null`（无我的角色 / 其他角色为 null）。
- **前端**：`api.generateSceneRecap(id, sceneId)` / `generateChapterRecap(id, chapterId)`（POST）、`updateSceneRecap(id, sceneId, text)` / `updateChapterRecap(id, chapterId, text)`（PATCH）；`web types`：`SummaryMeta.kind: string`，`ChapterSnapshot / SceneSnapshot` 增 `recap?: string | null; recapMeta?: SummaryMeta | null`。`manage.tsx` ScriptEditorModal：`recapPlayerReady`（我的角色有效）；章行与场行各加 `.recap-block`（`data-recap="chapter|scene"`）：标题「第一人称回顾（你的角色视角，仅我的视角可见）」+ 来源事件 #fromSeq–#toSeq；已有回顾显示 `textarea[name=recap]`（aria-label 章末 / 场末第一人称回顾内容，`key` 绑定 recap 文本使重生成后刷新）+「保存回顾」；否则显示提示（无我的角色 / 未结束 / 尚未生成）；「生成章末回顾 / 重生成章末回顾」「生成场末回顾 / 重生成场末回顾」按钮在 `!recapPlayerReady || !chapterEnded(!sceneEnded)` 时禁用并给 title 提示；点击生成后禁用按钮 → API → `onReload()` → toast；保存读取 textarea → `PATCH` → `onReload()` → toast。`App.tsx` 舞台：`isPlayerView && myCharacter && chapter && chapter.recap` 时在 stage header 后渲染 `.chapter-recap`（「章末回顾 · 你的视角」+ 章节标题 + 回顾正文），导演视角不渲染。CSS 新增 `.recap-block`、`.chapter-recap*`。
- **验证**：`tests/m3-recap.test.mts` 4 项——(1) `buildSummaryPrompt(kind:"recap")` 含第二人称「你」/ 第一人称回顾 / 不是中立第三方摘要 / 四要素 / 不得泄漏未给出的隐藏事实，`user` 类型标注；(2) 章 / 场未结束时 POST → 400、未生成 PATCH → 404；结束 `s1`（触发 M2 场 / 章摘要）后生成章末回顾 200：文本以「你」开头、meta scope chapter / refId c1 / kind recap:rai、from/to turn 与 seq 与章 `summaryMeta` 完全一致、model 记录为 summaryModel；快照章 recap / recapMeta 返回；捕获的 SummaryRequest 只含公开回合 + `【玩家角色】雷伊` + `账本藏在灯塔地窖` + 线索标题，且不含 `钥匙是钟楼的` / `门锁被换过` / `钥匙却在钟楼` / `塞拉斯说第二天早上才发现新划痕` / 第三方摘要文本；(3) 场末回顾 + 重生成（文本变化、区间保持）+ 编辑 PATCH（保留区间与 kind、快照更新、空 / >1800 → 400、未生成章回顾 PATCH → 404）；(4) 角色隔离：rai 生成后切 mira → 快照 recap / recapMeta 为 null、PATCH rai 的回顾 404；mira 生成自己的 `recap:mira`（捕获素材含 `钥匙是钟楼的` 但无 `账本藏在灯塔地窖`、无线索备注）；切回 rai 其回顾仍为原 Rai 文本；取消我的角色 → 快照 null、POST 400。全量测试通过、`tsc`、`build:web`。真实 UI + OpenKodo `openkodo/deepseek-v4.1-flash-1214` 实测：结束第一场（`s1 done`，M2 场 / 章摘要生成，来源 #1–#2）→ 浏览器「编辑剧本资料 → 章」看到回顾块（「（尚未生成；点『生成章末回顾』）」、按钮可用）→ 点击生成 → API 返回「你带着钟楼黄铜钥匙去了旧码头。当着米拉和塞拉斯的面，你直接说出了要找的东西：灯塔账本，三天前就不见了……谁换了地窖的锁、钟楼钥匙又是什么来历，这两件事还压在你心里。」（3 次「你」、无隐藏事实命中、`recapMeta.kind = recap:rai`、来源 #1–#2 与章 summaryMeta 一致）；编辑器 textarea 显示回顾与「来源事件 #1–#2」；追加「（我亲手补上一句：雾还没散。）」点「保存回顾」→ toast「章末回顾已保存」、API recap 更新、meta / summaryMeta 区间仍 #1–#2、textarea 同步；点「重生成章末回顾」→ 新文本「夜深了，你在旧码头与米拉、塞拉斯碰头……你身上还带着那枚钟楼的黄铜钥匙，它的来历也没弄清。」（4 次「你」、无隐藏事实、区间仍 #1–#2）、textarea 即时刷新为「夜深了…」；关闭编辑器后我的视角舞台显示「章末回顾 · 你的视角 / 第一章 · 雾港」卡片；切导演视角 `.chapter-recap` count 0、切回我的视角 count 1；控制台 0 错误。
- **边界**：回顾真实存于 `summaries` 表（`kind = "recap:<角色id>"`），不影响 M2 final / memory，不进 FTS、不写回 scenes / chapters.summary；按角色隔离（切换我的角色后旧回顾不可见、编辑 404；无我的角色生成 400、快照 null）；仅场 / 章结束后可生成（章：`chapter.state === "done"` 或本章所有场 done）；**不自动生成**（编辑器点击或 API 触发），不阻断结束本场；素材只来自当前分支的公开回合正文 + 玩家可知信息，但「不泄漏未给出隐藏事实」依赖 summaryModel 遵守提示（无输出后校验）；使用现有 `summaryModel` 档位；`.lspkg` 的 `summaries.json` 含现有 recap 行（随 summaries 导出 / 导入，按角色 kind 保留）；舞台回顾卡片仅我的视角显示，生成 / 编辑在「编辑剧本资料 → 章 / 场」。

### 19.7 M3-10 场景氛围层（建议 10，已完成，2026-12-30）

- **数据（schema v7）**：`db.ts` `SCHEMA_VERSION = 7`；`migrate` 以 `ensureColumn` 补列（新库同样）：`chapters.background TEXT NOT NULL DEFAULT ''`、`scenes.background TEXT NOT NULL DEFAULT ''`、`scenes.ambient TEXT NOT NULL DEFAULT ''`、`characters.avatar TEXT NOT NULL DEFAULT ''`。`repo.ts`：`listChapters` 增 `background`、`listScenes` 增 `background / ambient`、`listCharacters` 增 `avatar`；`updateChapter` 接受 `background`、`updateScene` 的 map 增 `background` / `ambient`、`updateCharacterMeta` 接受 `avatar`；`addScene` 等默认列为空。`engine/src/types.ts` 与 `web/src/types.ts` 快照类型同步（可选字段）。`.lspkg`：导出由 list* 自动携带；导入（`package.ts`）characters / chapters / scenes 的 INSERT 列与值分别加 avatar / background / background + ambient（缺省空串）。
- **服务端校验**：`server.ts` 新增 `BACKGROUND_PRESET_RE = /^preset:[a-z0-9-]{1,24}$/`、`AMBIENT_IDS = ["", "fog", "rain", "drone"]`、`normalizeBackground(v)`（空串 → `""`；preset → 原值；否则 `normalizeCover(v)`：png/jpeg/webp/gif base64 data URL ≤2MB，其他 / 外链 / SVG → null）。PATCH `/chapters/:id`、`/scenes/:id` 的 `background` 非法 → 400（提示章幕 / 场头背景需预设或图片 data URL ≤2MB）；`ambient` 非枚举 → 400；PATCH `/characters/:id` 允许键加 `avatar`，经 `normalizeCover`（空串清除，非法 → 400）。GET 快照与列表返回新字段。
- **内置背景与环境音预设（`atmosphere.ts`）**：`BACKGROUND_PRESETS` 4 个：海雾码头 `preset:fog`、夜雨窗灯 `preset:rain`、炉火余温 `preset:ember`、雪原远山 `preset:snow`，每个 `image` 为本地 `data:image/svg+xml;charset=utf-8,` + `encodeURIComponent(svg)`（抽象几何 / 渐变，无外链）；`backgroundImageFor(value)`：空 / 未知预设 / 非图片 data URL / http 外链 → `""`（保持现样式）；预设 → `url("<data>")`；本机图片 data URL → `url("<data>")`。`AMBIENT_PRESETS` 3 个：fog 海雾风、rain 夜雨、drone 钟楼低鸣；`isAmbientPreset(v)`（fog/rain/drone）、`ambientLabel(v)`。
- **环境音合成（`ambient.ts`）**：仅 WebAudio 本地合成，无外链资源 / 无上传 BGM。`startAmbient(preset)`：创建 AudioContext、master gain 0 → ramp 到音量（fog 0.13 / rain 0.08 / drone 0.085）；fog = 棕噪声（2.5s 循环）+ 低通 380Hz Q0.7 + 0.05/0.08Hz 低频微调制 / 风压；rain = 白噪声 + 高通 900Hz + 低通 6500Hz；drone = 55 / 82.5 / 110Hz 低正弦 + 棕噪声低通 180Hz；`ctx.resume()` 失败保持静音不抛错；返回 `{ preset, stop }`，`stop()` 取消 gain、`setTargetAtTime(0)` 后 280ms 停止 sources / 关闭 context（幂等）；不支持 → null。默认不自动启动。
- **前端 App**：状态 `ambientOn` 默认 false、`ambientRef`、`ambientSceneKeyRef`；派生 `sceneBgImage = backgroundImageFor(scene?.background)`、`chapterBgImage = backgroundImageFor(chapter?.background)`、`stageAmbient = isAmbientPreset(scene?.ambient) ? scene.ambient : ""`、`ambientActive = ambientOn && view === "stage" && !!stageAmbient`。`toggleAmbient()`：已开 → `stopAmbientPlayback()`、key 清空、`setAmbientOn(false)`、toast「环境音已静音」；未开且有 `stageAmbient` → `startAmbient`（null → toast 不支持）、保存 ref、key、`setAmbientOn(true)`、toast「环境音已开启：<音色>」；无预设 → toast 提示去场设置。`enterStage / goHome` 调 `stopAmbientPlayback(); setAmbientOn(false); ambientSceneKeyRef.current=""`。`useEffect([ambientOn, view, scene?.id, scene?.ambient])`：已开且场次 / 音色变化（key 不同）时停止并启动新音色（无预设则仅停止）。`useEffect([view, scriptId, sceneId])`：`sceneTransition` +1，1.7s 后归 0。舞台 JSX：`.stage-inner` 内当 `sceneTransition > 0` 渲染 `.scene-transition`（`key=sceneTransition`，章标题 kicker / 场标题 / 地点·时间 meta，style 用 `linear-gradient(120deg, ...), (chapterBgImage || sceneBgImage)` 若存在）；`<header className={"stage-head" + (sceneBgImage ? " has-bg" : "")} style={sceneBgImage ? { backgroundImage: "linear-gradient(180deg, rgba(7,8,16,.82), rgba(7,8,16,.5)), " + sceneBgImage } : undefined}>`（无素材无类无 style）；`.stage-actions` 增「♪ 环境音：开/关」按钮（`aria-pressed={ambientActive}`、`disabled={!stageAmbient}`、title 说明内置合成无外链默认关；aria-label 开 → 一键静音 / 关 → 开启 / 无预设）；头像渲染：在场 chip `.avatar`、对白 `.avatar`、右栏角色卡 `.char-avatar` 有 `avatar` 时 `<img>`，否则首字。
- **编辑器（manage.tsx）与 API**：`api.updateCharacter(id, characterId, payload)` 新增。ScriptEditorModal 的 tab 联合加 `characters`，「人物」Tab：逐人 `.char-avatar` 预览（img / 首字）+ 名 + tier + 「上传头像 / 立绘」label（隐藏 file input，accept 图片）+「移除头像」（`api.updateCharacter { avatar: "" }`）+ 提示。章行 `.atmo-field[data-atmo="chapter"]`：说明 + `.atmo-row`（`.atmo-preview` 预览（backgroundImageFor 或「默认」）+ `select[aria-label="章幕背景预设"]`（无背景 + 4 预设）+ 「上传图片」file input + 「移除背景」）；场行 `.atmo-field[data-atmo="scene"]` 同理（场头背景）并追加 environment `<label>环境音…<select aria-label="场次环境音">`（无环境音 + 3 预设）。`uploadAtmo(kind, id, file, input)`：`fileToCover(file)`（canvas 压缩 JPEG ≤2MB）→ 对应 `api.updateChapter/updateScene/updateCharacter` → `onReload()` → toast「背景已更新 / 头像已更新」，失败 toast。选择 preset / ambient / 移除走 `act(() => api.update..., msg)`。所有更改立即保存并 reload。
- **CSS**：`.stage-inner { position: relative }`；`.stage-head.has-bg`（padding、圆角、`background-size: cover`、`background-position: center`、overflow hidden、内阴影边框 ::after）；`.stage-actions .ambient-toggle.on` / `:disabled`；`.scene-transition`（absolute top 0、z-index 6、flex 居中、padding、圆角边框、`pointer-events: none`、`background-size: cover`、`animation: sceneCurtain 1.6s ease forwards`、最大宽度 100%、overflow hidden）；`@keyframes sceneCurtain`（0% opacity 0 translateY(-8px) → 14% 1 → 72% 1 → 100% 0 visibility hidden）；`@media (prefers-reduced-motion: reduce)` 隐藏；`.avatar img, .char-avatar img`（100% cover 圆形）；`.avatar:has(img), .char-avatar:has(img)`（padding 0 / overflow hidden）；`.atmo-field`（虚线框 padding）、`.atmo-row`（flex wrap）、`.atmo-preview`（132×58 预览 cover）、`.atmo-row select / .atmo-field select`（width auto，max-width 100%）、`@media (max-width: 720px)`（转场标题 19px、场头 padding 12px、预览宽 100% 高 72px、select flex 1 1 130px）。
- **验证**：`tests/m3-atmosphere.test.mts` 3 项——(1) 内置背景 4 个且 `image` 为 `data:image/svg+xml;charset=utf-8,`、无 http(s) 外链；`backgroundImageFor` 预设 / 本机 data URL / 空 / 未知 / 外链映射；`AMBIENT_PRESETS` 与 `isAmbientPreset / ambientLabel`；(2) 默认无素材字段为空（章 / 场 background、场 ambient、角色 avatar 均 `""`）；PATCH 章 `preset:fog` 回读、外链背景 / SVG / 以外链头像被 400；普通 title 更新不受影响；场 `preset:rain` + ambient `rain`、本机 PNG data URL 背景 + ambient `drone` 保存回读；非法 ambient `metal` / `javascript:` 背景 400 且原值不变；角色 avatar SMALL_PNG 保存回读、空串清除；清除背景 / ambient 回空；(3) `.lspkg` 导出→导入往返保留 `chapters.background`（preset:ember）、`scenes.background`（SMALL_PNG）/ `ambient`（drone）、`characters.avatar`（SMALL_PNG）。v7 迁移用例更新（schema_version 7；断言 chapters.background、scenes.background / ambient、characters.avatar 列）；全量测试通过、`tsc`、`build:web`。真实 UI 实测：进入舞台 320ms 时 `.scene-transition` 存在：「第一章 · 雾港 / 旧码头 / 旧码头 · 深夜」，1.9s 后为 0；编辑器「场」Tab 预设选项「无背景 / 默认样式 + 4 预设」、环境音选项「无环境音 + 3 预设」；选 `preset:fog` → toast「场头背景已设置」、`api` 快照 bg=preset:fog；选 `rain` → toast「环境音已设置」、ambient=rain；上传 PNG 背景 → toast「背景已更新」、bg = data:image/jpeg;base64…（6675 字符）；恢复 preset:fog；「章」Tab 选 `preset:ember` → toast「章幕背景已设置」；「人物」Tab 上传头像 → toast「头像已更新」、avatar data:image/jpeg（6675 字符）、行内 `.char-avatar img` 1 个；关闭弹层后 `.stage-head.has-bg` = true、style 为 `linear-gradient(...), url(\"data:image/svg+xml…\")`；环境音按钮「♪ 环境音：关」→ 点击「♪ 环境音：开」aria-pressed=true、toast「环境音已开启：夜雨」→ 再点「♪ 环境音：关」aria-pressed=false、toast「环境音已静音」；在场 chip / 对白 / 角色卡各 1 个头像 img；切第二场 → 转场「第二章 · 退潮 / 潮汐线以下 / 旧码头 · 凌晨」出现 → 1.9s 后 0、该场 `.stage-head` 无 has-bg；重新进入带素材章节 → 转场 style 含章幕背景 SVG（hasBgStyle true）、随后 `.stage-head.has-bg` true；390px 移动端：`innerWidth=390、scrollWidth=390、overflow=false`，`hasBg=true` 时 headRight 364、环境音按钮 right 126 均在视口内；控制台 0 错误。
- **边界**：schema v7（1.0 前可直接改表；旧库 `ensureColumn` 自动补列）；背景 / 头像仅本机 PNG / JPEG / WebP / GIF base64 data URL（≤2MB，canvas 压缩为 JPEG）或内置预设；服务端对 `preset:<id>` 只做格式校验（不校验 id 存在），未知预设前端 `backgroundImageFor` 返回空 → 保持现样式；http / SVG / 其它格式一律拒绝；环境音为内置 WebAudio 合成（海雾风 / 夜雨 / 钟楼低鸣），**无用户上传 BGM、无外链资源、默认关、需点击才启动、开关不持久化**（刷新 / 重进默认关）；离场停止，带环境音的场次切换时若已开则切换音色，无环境音场次按钮 disabled；转场 1.6s CSS 动画（`prefers-reduced-motion` 隐藏）；背景只作用当前场头与转场覆盖层（非全站背景），无素材不添加 `has-bg` 且字段为空；头像显示于在场 chip / 对白 / 角色卡（其他人物行仍首字）；不做文生图 / TTS。

### 19.8 M3-A 动态章节导演（原候选 A，已完成，2026-12-30）

- **范围**：本场可收尾建议（只建议 + 理由 + 依据；同回合缓存 / 每场上限，不自动结束）→ 用户确认 → 现有结束本场（触发 M2 摘要）→ 下一场 / 下一章草案（LLM 只引用已有章 / 地点 / 人物 id；可编辑、可重抽、用户修改不被覆盖）→ 用户确认才落库（`origin = generated`）；草案不污染章 / 场 / 回合 / 事件，失败仍可手动新建。
- **数据（schema v8）**：`db.ts` `SCHEMA_VERSION = 8`；`migrate` 新增 `director_drafts(id TEXT PRIMARY KEY, script_id TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft', payload_json TEXT NOT NULL, source_json TEXT, edited INTEGER NOT NULL DEFAULT 0, created_at TEXT, updated_at TEXT)` + `director_drafts(script_id, status)` 索引；`chapters.origin`、`scenes.origin`（TEXT NOT NULL DEFAULT 'manual'，`ensureColumn` 幂等补列，新库同样补列）。`engine/src/types.ts`：`ChapterMeta.origin` / `SceneMeta.origin` 可选 `manual | generated`；`web/src/types.ts`：`ChapterSnapshot` / `SceneSnapshot` 加 `origin?`，新增 `WrapHint { ready, reason, evidence? }`、`WrapHintResult { hint, cached, count, maxHints, limitReached?, cooldown? }`、`SceneDraftPayload { title, chapterId, locationId, time, mood, goal, entryCondition, exitCondition, cast, ensemble }`、`ChapterDraftPayload { title, goal, synopsis }`、`DirectorDraft { id, scriptId, kind, status, payload, source?, edited, createdAt, updatedAt }`。`repo.ts`：`listChapters` / `listScenes` 映射 `origin`（缺省 manual）；`addChapter` / `addScene` 接受 `origin`（`generated` 否则 `manual`）；`addScene` 增 `entryCondition` / `exitCondition` 入 INSERT；`updateChapter` / `updateScene` 接受 `origin`。`package.ts`：.lspkg 导入的 chapters / scenes INSERT 带入 origin；导出由 list* 自动携带。`director_drafts` 是私有工作区，不随 `.lspkg` 导出、不参与分支。
- **LLM 适配（`llm.ts` / `settings.ts`）**：`LLMAdapter` 可选新增 `performWrapHint(req: WrapHintRequest)` 与 `performDraft(req: DirectorDraftRequest)`；`WrapHintRequest { script, scene, turnsText, openThreads }`、`WrapHintResponse { ready, reason, evidence?, raw?, usage? }`；`DirectorDraftRequest { kind, script, contextText, chapters, locations, characters, baseChapterId? }`、`DirectorDraftResponse { draft, raw?, usage? }`。`buildWrapHintPrompt`：只根据本场目标 / 进出条件 / 正文 / 未结线索判断，明确「只给建议、不得替用户结束本场或改写剧情」，只输出 JSON `{ready, reason≤80, evidence(1–2 句正文)}`。`buildDraftPrompt`：scene 只允许已有 `chapterId` / `locationId`（可为空）/ `cast`（已有 character id，且只列仍活着）、输出固定字段；chapter 输出 `title ≤40` / `goal ≤120` / `synopsis ≤300`；明确草案只是建议、由用户编辑确认后落库、不得编造不存在的 id。`parseDirectorJson` 容错代码块 / 前后说明并只接受对象；`parseWrapHint` 要求 ready 为布尔、reason 非空（trim 截 200）、evidence 截 300。`openAIAdapter`：`performWrapHint` 用 `summaryModel || scribeModel || stageModel`、temp 0.2，`performDraft` 同档位 temp 0.6，JSON 解析失败抛「收尾建议输出不是合法 JSON…」/「草案输出不是合法 JSON…」；`settings.ts` runtimeScriptedAdapter 同步实现（收尾 ready=false「本场仍可探索」；草案用基准章 / 首地点 / 首活跃角色等合法值）。
- **收尾建议（`director.ts askWrapHint`）**：校验剧本 / 场存在、场未结束（否则 400「本场已结束，无需收尾建议」）、当前运行分支该场至少 1 个可用回合（否则 400）、适配器支持 `performWrapHint`（否则 400）。输入 = 该场可用回合正文（`renderTurnText` + `clipForSummary(5000)`）+ 未结 / 已推进线索标题 + 剧本 / 场元信息；不写库、不改状态、不调用 end。缓存：`WeakMap<Repo, Map<"branchId:sceneId", { count, lastTurnId, hint, at }>>`（进程内，不持久化、不跨分支）；`count >= MAX_WRAP_HINTS(3)` → 返回旧 hint，`cached: true, limitReached: true, cooldown: "每场最多评估 3 次"`；同一 `lastTurnId` → 返回旧 hint，`cached: true, cooldown: "需至少产生 1 个新回合后再评估"`；否则调用 LLM，失败 / 非法 → 502 不写缓存不占次数，成功 `count+1`。注意：缓存挂在 Repo 实例上，测试 / 重启用 `resetWrapHintCache(repo)`（服务重启自动清空）；未接入持久化，重启后同回合可重新评估（已知边界）。
- **草案（`director.ts`）**：`listDirectorDrafts(repo, scriptId, status='draft')` 按 `updated_at DESC, created_at DESC, rowid DESC`；`generateSceneDraft` 基准 = 显式 `baseSceneId`（必须存在且 done，否则 404/400）或最后一个（按章、场顺序）已结束场次（否则 400）；`generateChapterDraft` 无前置。上下文 `directContextText` = 最近 6 条 M2 `final` 摘要（含 kind final 的场 / 章摘要）+ `state.facts` + 线索标题 / 状态 / `note` + 人物 `tier/lifecycle/aliveStatus/位置` + 现有章节 / 场次 / 地点 / 人物 id 列表（这是作者导演层上下文，可含线索备注；不同于我的视角 / 回顾的玩家可知过滤）。`normalizeSceneDraft`：标题必填 ≤80；`chapterId` 必须存在；`locationId` 空或必须存在；`cast` 去重 ≤8 且全部为已有角色；`ensemble` ≤8 条各 ≤60；时间 / 氛围 ≤60、目的 / 入场 / 出场 ≤300。`normalizeChapterDraft`：标题必填 ≤80、goal ≤200、synopsis ≤600。AI 返回非法 → 502「未通过引用校验…」不新增草案；`updateDirectorDraft` 对 active 草案重跑校验，失败 400 不改内容；成功写 payload、`edited = 1`、更新 `updated_at`。`saveGeneratedDraft`：仅当「同类型最新草案存在且未被编辑」时原地替换 payload / source / updated_at；若最新草案已 `edited` 则新建一条（保留用户修改；多个 active 并存时列表可切换）。`confirmDirectorDraft`：只接受 active 草案，重跑引用校验（400）；场草案 `addScene(scriptId, { ...payload, origin: "generated" })`，若所属章 `done` 则 `updateChapter(state: "open")`；章草案 `addChapter({ ...payload, origin: "generated" })`；标 `confirmed`；返回 `{ draft, scene? | chapter? }`。`discardDirectorDraft`：active → `discarded`，不触碰章场。草案阶段不写 `turns / events / chapters / scenes`；确认 / 废弃后不再出现在 active 列表。
- **HTTP**：`POST /api/scripts/:id/scenes/:sceneId/wrap-hint` → 200 `WrapHintResult`；`DirectorError` 转对应 status / message。`GET /api/scripts/:id/director/drafts` → `{ drafts }`；`POST .../director/drafts/scene` body `{ baseSceneId? }` → 201 `{ draft }`；`POST .../director/drafts/chapter` → 201 `{ draft }`；`PATCH .../director/drafts/:draftId` body `{ payload }` → 200 `{ draft }`；`POST .../director/drafts/:draftId/confirm` → 200 `{ draft, scene? | chapter? }`；`POST .../director/drafts/:draftId/discard` → 200 `{ ok: true }` 或 404。`packages/web/src/api.ts` 对应 `wrapHint / directorDrafts / generateSceneDraft / generateChapterDraft / updateDirectorDraft / confirmDirectorDraft / discardDirectorDraft`（自动带当前分支头）。
- **前端舞台（`App.tsx`）**：`.stage-actions` 新增 `.wrap-hint-btn`「收尾建议」（场已结束 / 无场 / 加载中禁用）；点击调用 `api.wrapHint`，失败 toast；结果面板 `.wrap-hint`（ready 时 `.ready`）显示「可考虑收尾 / 还可以继续探索」、`缓存 · 未再次评估` 或 `第 count/maxHints 次评估`、理由、依据、cooldown（含每场上限说明）；仅 `ready` 时显示「结束本场…」按钮，点击只 `setEndSceneOpen(true)` 打开现有 `EndSceneModal`（人物去留 + 二次确认，不自动结束）；「收起」清除面板。`enterStage / goHome / selectBranch / 切场次 / EndSceneModal onDone` 清空 wrap 状态，避免旧场建议串场。
- **前端编辑器（`director-panel.tsx` + `manage.tsx`）**：「剧本资料」新增「动态导演」Tab（在 场 之后）。`DirectorPanel` 载入 active 草案，列表 `.draft-item` 显示 `下一场 / 下一章`、标题、`已编辑 / AI 草案`，可点击切换（确保已编辑旧稿仍能确认 / 废弃）。场景表单：场次标题、所属章 select（snap.chapters + 失效引用提示）、地点 select（空 / snap.locations）、时间、氛围、目的、入场条件、出场条件、初始在场角色 checkbox（snap.characters）、群像 textarea；章节表单：章标题、目标、梗概。按钮：生成下一场草案 / 重抽、生成下一章草案 / 重抽、保存草案修改（PATCH → edited）、确认落库为下一场 / 下一章（confirm → onReload + 刷新列表 + toast）、废弃草案。生成中按钮显示「生成中…」并禁用；`loadDrafts` 保留原选中或选新生成 / 列表首项。章 / 场编辑行显示 `.director-origin` 来源（手动创建 manual / 草案生成 generated）。样式见 `styles.css` 末尾「M3-A 动态章节导演」段（含 720px 媒体查询）。
- **测试（`tests/m3-director.test.mts`，4 项）**：① 提示词 / 解析：收尾「只建议、不得替用户结束」、ready 必须布尔、reason 非空、代码块容错、超长截断；草案 prompt 只引用已有 id、仅建议、确认后落库、建议章 / 人物表 / 上下文。② 收尾建议 HTTP：无可用回合 400；成功 200 不写回合 / 事件、场仍 open；同回合再请求缓存且 LLM 只调用 1 次；新回合后再评估 count 2 / 3；每场上限 3 次后返回缓存 + limitReached 不再调用；LLM 失败 502 后重试成功 count 1（不污染缓存）；结束本场后 400。③ 下一场草案：未结束不可生成（含显式 baseSceneId 未结束 400）；生成 201 不入章 / 场 / 回合 / 事件，上下文含 M2 摘要 + 事实 + 线索备注 + 人物 / 章场列表；PATCH 编辑标记 edited、未知字段丢弃、错误引用 400 不改内容；重抽保留 edited 旧稿并新建；非法 AI 草案 502 不入库；章先置 done 后确认旧稿 → 新场 origin=generated 且字段匹配、章重开 open、旧场仍 done、active 只剩未编辑新稿、重复确认 404；废弃 200 → 404 confirm / 二次 discard、不创建场次；`.lspkg` 往返保留 origin。④ 下一章草案：生成 / 上下文 / 不入库；空标题编辑 400；编辑 → 重抽保留 edited 旧稿、未编辑新稿可被覆盖；确认追加章 origin=generated；废弃 / 重复确认 404；非法 AI 草案（空标题）502。
- **真实 UI 验证（2026-12-30，OpenKudo deepseek-v4.1-flash-1214，端口 4173，清库）**：清库后 PATCH demo 为沉浸剧本 + 我的角色雷伊；舞台「收尾建议」第一次 35.5s →「还可以继续探索 / 第 1/3 次评估」+ 依据（引号引文），快照 s1 open、turns 2、events 未变；立即再点 0.5s →「缓存 · 未再次评估」，toast「需至少产生 1 个新回合后再评估」；经 API 提交玩家推进回合（真实主演出 + 场记）后第 2 次评估 16.4s 仍不 ready（第 2/3），再推进一回合后第 3 次 14.0s →「可考虑收尾 / 第 3/3 次评估」+ 依据，面板 `.wrap-hint.ready` 且出现「结束本场…」；点击仅打开「结束本场 · 人物确认」且 s1 仍 open（取消不结束）；重新打开并点「确认结束本场」→ s1 done、真实 M2 场 / 章摘要生成（约 2 分钟，等待中弹层显示「结束中…」，完成后自动关闭）、turns 4；编辑器「动态导演」生成下一场草案 ~12.5s（「灯塔地窖：账本与楼上的脚步声」，引用 c1 / tower / 3 名角色 / 2 条群像）；编辑标题 / 目标保存 → toast + `edited: true`；重抽 ~70s → 新「灯塔地窖 · 账本与塔上脚步」未编辑，旧「…（我改）」保留；确认旧稿 → 新场 `origin: generated`（标题 / 目标 / 入场出场 / cast / ensemble 与编辑稿一致；场 2→3，章 2、turns 4、events 4 不变，旧 s1 done；场 Tab 来源 manual / manual / generated）；生成下一章草案 ~75s（「第三章 · 楼梯上的脚步」，source.model 为 1214、baseChapterId c2）；编辑标题「第三章 · 楼梯上的脚步（改）」并追加梗概尾句 → 保存 → 确认 → 新章 origin=generated（章 2→3，场 / turns / events 不变；章 Tab manual / manual / generated）；废弃剩余场草案 → toast、active 为空、章 / 场 / turns / events 不变；关闭编辑器切到新生成场次 → 舞台标题正确、收尾建议按钮可用；浏览器控制台 0 错误。截图见 `design/prototype/shots/m3-director-*.png`。
- **边界**：收尾建议只是参考（LLM 可能误判 ready / reason），不阻断探索、不自动结束；同回合缓存 / 每场上限是进程内 WeakMap，重启即清（未持久化）；未结束且有可用回合才可评估；模型不支持 / 失败 502 不占次数；草案是私有工作区（不导出、不参与分支）；生成 / 重抽 / 确认的 AI 输出非法或引用不存在 → 502 / 400 不落库；确认时再跑引用校验（若引用的章 / 地点 / 人物已被删除 → 400 需重选）；场草案确认不检查所属章状态，若已 done 则重新打开；只重抽未编辑的最新同类型草案，已编辑草案保留可切换；草案确认才创建且 origin=generated，可随时手动新建章 / 场（origin=manual）作为回退；上下文含作者层线索备注（与我的视角 / 回顾的玩家可知过滤不同）；语义一致性依赖提示词与用户确认，无全自动校验；不自动连续生成 / 不自动替用户决定结束或创建；表单下拉只提供现有 id，历史失效引用需重选。

### 19.9 M3 生态 · PNG / CHARX 角色卡导入导出（已完成，2026-12-30）

- **公开规范依据**：Character Card V3 规范（kwaroran/character-card-spec-v3 `SPEC_V3.md`，2026-12-30 查阅）：PNG/APNG 以 `tEXt` 块 keyword `ccv3` 嵌入 JSON 的 base64（UTF-8）；若同时存在 `chara`（V2 兼容块），应用 SHOULD 使用 `ccv3`；`chara-ext-asset_` 扩展不采用，推荐 CHARX。CHARX 为 zip，根目录必须有 `card.json`（CCv3 对象）；资产以 `embeded://path/to/asset`（注意拼写，不是 embedded）引用，图片建议存于 `assets/{type}/images/`（icon 的 type 为 `icon`）；`card.json` 必须为 CCv3 `{ spec: "chara_card_v3", spec_version: "3.0", data: {...} }`。实现完全按上述公开规范独立编写，不拷贝任何外部项目解析代码 / 示例卡 / 卡面素材。
- **服务端写入（`packages/server/src/cards.ts`，唯一写入实现）**：`buildCharacterCard(repo, scriptId, characterId)` 把当前人物 + 剧本映射为 CCv3：`data.name` = 人物名；`description` / `personality` / `first_mes` / `scenario`（缺省剧本 premise）；`tags`（profile.tags 或 [剧本名]）；`system_prompt` = 剧本 rules 逐行；`post_history_instructions` = 剧本 narratorTone；`creator_notes` = 人物 purpose + 身份 + 说话风格；`extensions.living_stage` = { scriptId, scriptTitle, characterId, tier, lifecycle, purpose, role, speechStyle, mode }；`character_book` = 整本设定库（`name` 剧本名 + 设定库，`entries` 每条 keys / content / comment / name / constant / insertion_order / enabled / case_sensitive / use_regex / selective / secondary_keys / position / priority / id / extensions.living_stage.loreId）；`alternate_greetings` / `group_only_greetings` 保留字段。`buildPngCard(card, avatarDataUrl?)`：若头像为 PNG 则作底图，否则用 `defaultCardPng()` 本地生成的 480×480 夜幕渐变 + 金色圆环底图（不引用外部素材）；移除底图原有的 `ccv3` / `chara` tEXt 块，在 IEND 前插入 `tEXt`：keyword `ccv3` + NUL + base64(UTF-8 JSON)；不写入 CHARX 的 `assets` 字段；CRC32 由本模块实现。`buildCharxCard(card, avatarDataUrl?)`：有头像时把图片字节写入 `assets/icon/images/icon.<ext>`（png / jpg / webp / gif），`data.assets = [{ type: "icon", uri: "embeded://assets/icon/images/icon.<ext>", name: "main", ext }]`；无头像则不写 assets / 图标文件；`card.json` 在 zip 根；fflate `zipSync(level: 6)`。`exportCharacterCard(repo, scriptId, characterId, format)` 返回字节 / content-type / 清洗后的文件名（人物名 + .json/.png/.charx）。
- **HTTP 导出**：`GET /api/scripts/:id/characters/:charId/card?format=json|png|charx`（默认 json；非法 format → 400；人物不存在 → 404）。响应头：`Content-Type`（image/png、application/zip、application/json; charset=utf-8）、`Content-Disposition: attachment; filename*=UTF-8…`（`encodeURIComponent(filename)`）、`Cache-Control: no-store`。导出过程不写库、不调用 LLM、不引用外链。
- **前端解析（`packages/web/src/card-files.ts`，唯一解析实现；预览与测试共用）**：`parseCardJsonText(text)` 要求 JSON 对象且 `data.name`（兼容 `{ data: {...} }` 与无包装根对象 / CCv2）；`parsePngCard(bytes)` 校验 8 字节签名、逐块读取长度与 CRC32（失败抛错）、收集 `tEXt` keyword `chara` / `ccv3`；两者都有时优先 `ccv3`（ccv3 解析失败时回退 chara 并给出提示）；仅 chara 时提示按兼容块转换；base64 → UTF-8 → JSON → `name` 校验；无卡块 / 截断 / 损坏均报错。`parseCharxCard(bytes)` 校验 ZIP 头；`unzipSync` 仅解出根 `card.json`（≤4MB）与 `data.assets` 首个 `icon` 的 `embeded://` 资产（≤2MB）；拒绝含 `..`、以 `/` 开头或含反斜杠的路径；按扩展名转 `data:image/...` 头像；图标过大 / 读取失败 / 路径无效时忽略并提示；缺少 card.json / 非 zip 报错。`parseCharacterCardFile(bytes, filename)` 按扩展名或签名（PNG / PK / JSON）统一入口。文件上限 32MB。
- **导入（复用既有 CCv3 导入）**：`ImportModal` 的「CCv3 角色卡」模式 `accept=".json,.png,.charx"`；JSON 仍在前端 `JSON.parse`，PNG/CHARX 用 `parseCharacterCardFile(new Uint8Array(await file.arrayBuffer()), name)`；预览显示 name、格式标签（PNG（ccv3）/ CHARX（CCv3）/ JSON（CCv3））、描述、启用设定条目数、CHARX 图标缩略图（56px）与兼容提示。确认调用既有 `POST /api/scripts/:id/import/ccv3`，可带 `avatar`（CHARX 图标，`normalizeCover` 校验：png/jpeg/webp/gif base64 ≤2MB；非法 → 400 且不新增角色 / 设定）；服务端映射为 `profile` + 设定条目（`enabled=false` 跳过）+ `addCharacter` + 首页 `introduceCharacter` 初始状态（初始事件 source: user，可撤销）+ 可选头像 `updateCharacterMeta({ avatar })`；不覆盖 / 合并已有角色。世界书 JSON 导入不变。
- **前端 UI**：编辑器「剧本资料 → 人物」每行新增导出格式 `<select aria-label="角色卡导出格式：{名}">`（PNG 角色卡 / CHARX 角色卡 / CCv3 JSON）与 `<a class="btn sm" href="/api/scripts/:id/characters/:charId/card?format=…" download>导出角色卡</a>`；`api.importCcv3(id, card, sceneId?, avatar?)` 仅在 avatar 非空时发送。`styles.css` 无新增规则（复用现有 `.btn` / `.pill` / `.dropzone` 等）。
- **测试（`tests/m3-cards.test.mts`，3 项）**：① 解析（公开规范）：JSON v2/v3 兼容、缺 name 拒绝；独立构造的 PNG（不经过服务端 build）中 `ccv3` / `chara`、两者共存优先 `ccv3`、仅 chara 提示、CRC 损坏 / 截断 / 无卡块 / 非 PNG 拒绝；CHARX zip 根 `card.json` + `assets/icon/images/icon.png` → 图标字节还原为 data URL、无 icon 返回 undefined、缺 card.json / 非 zip / 损坏 zip 拒绝；统一入口按签名 / 扩展名识别。② 服务端导出：`buildCharacterCard` 字段映射（profile、rules → system_prompt、narratorTone、creator_notes、tags、extensions.living_stage、character_book 3 条含 constant / keys / comment、无外链）；HTTP JSON / PNG / CHARX 的 content-type、Content-Disposition 文件名、PNG `ccv3` 字节与解析回读、默认 PNG > 500 字节、CHARX zip 文件清单 / `assets[0].uri` / icon 字节一致；无头像时 CHARX 无 assets；非法 format 400、人物不存在 404。③ 导入：空白剧本导入独立 PNG 卡 → 201、角色 lead / active、profile 字段保留、初始状态（locationId loc-main）、启用设定条目导入且禁用跳过、头像为空；CHARX + icon → 角色头像等于图标 data URL；非法头像 → 400 且角色 / 设定数不变；demo 剧本导出 → 解析回读同名同性格。
- **真实 UI 验证（2026-12-30，本地 scripted 启动，无 LLM 调用）**：清库后打开 demo → 「编辑剧本资料 → 人物」给雷伊上传 `avatar.png`（toast「头像已更新」；API 头像 6675 字符 JPEG data URL）→ 行内格式下拉与下载链接出现（`/api/scripts/demo-wuhang/characters/rai/card?format=png|charx|json`）；实际请求导出并解析：PNG 22,443 字节（`image/png`、filename 雷伊.png、含 `ccv3`、解析出 name 雷伊 / personality / character_book 3 条）、CHARX 5,761 字节（`application/zip`、雷伊.charx、zip 含 `card.json` 与 `assets/icon/images/icon.jpg`、`data.assets = [{ type: "icon", uri: "embeded://assets/icon/images/icon.jpg", … }]`、解析 icon 为 6675 字符 data URL）、JSON（spec chara_card_v3、extensions.living_stage 完整）。导入弹层：选择普通 PNG（无 ccv3）→ 错误「解析失败：PNG 中未找到 ccv3 / chara 角色卡数据」、导入按钮禁用；选择独立构造的外部 PNG 样例 `card-visitor.png`（雾港访客，1 启用 + 1 禁用设定）→ 预览「PNG（ccv3）」+ 1 条设定 → 确认 toast「已导入 雾港访客 · 设定条目 1 条」，角色 6→7、初始状态位于 dock、设定库出现「旧海图」、禁用条目未导入；重新打开弹层选择独立构造的 `card-icon.charx`（带图标的访客，带 icon 资产）→ 预览「CHARX（CCv3）」、56px 图标缩略图（`data:image/png;base64,…`）、1 条设定 → 确认 toast「已导入 带图标的访客 · 设定条目 1 条」，角色头像映射为图标（4354 字符 PNG data URL）、初始状态存在；设定库共 5 条（3 演示 + 2 导入）；控制台 0 错误。截图见 `design/prototype/shots/m3-cards-*.png`。
- **边界**：只支持规范内 `tEXt` `chara` / `ccv3` 与 CHARX 根 `card.json` + 首个 icon 的 `embeded://` 资产；不处理 iTXt / zTXt / `chara-ext-asset_`、CHARX 其他资产 / 平台扩展、加密 zip；PNG 条件下头像为 JPEG / WebP / GIF 时底图退回内置 PNG（头像仍写入 CHARX 的 icon.<ext> 或 JSON 不含头像）；导出是当前人物 + 整本设定库快照，不含其他人物 / 线索 / 事件 / 回合 / 分支；导入仅新建人物与启用的设定条目 + 初始状态（不覆盖、不合并），不把 alternate_greetings / mes_example 等转成状态字段；不会自动建立新剧本（在现有剧本导入为人物；空白剧本上导入即可开局）；解析文件上限 32MB、card.json ≤4MB、图标 ≤2MB；无 schema 变更（仍 v8）；PNG 与 CHARX 均按公开规范生成，不使用外部代码或素材。

### 19.10 M3 生态打磨：输出后处理 / 快捷导演指令 / 演出配置模板 / 主题（已完成，2026-12-30）

- **范围**：输出后处理（舞台展示层清洗 + 按角色着色）、快捷导演指令（输入区可点选模板）、演出配置模板（剧本信息 5 套文风 / 旁白口吻预设）、主题（沿用既有夜幕 / 纸页双主题并与角色着色兼容）。不改事件 / 回合 / 状态 / 原文。
- **纯模块（`packages/web/src/polish.ts`，唯一数据 / 纯函数来源）**：
  - `normalizeStageText(text, kind, speakerName?)`：展示层清洗。统一 CRLF、去零宽字符（\u200B-\u200D / \uFEFF / \u2060）；去 Markdown 强调 `**…**` / `__…__` / `~~…~~` / 行内代码 / 单 `*…*`；去行首标题标记 `#{1,6} ` 与列表标记 `-` / `*` / `•`；逐行折叠空白并 trim、折叠 3+ 空行；仅 `kind === "dialogue"` 且传入 `speakerName` 时按 `【?名】：` / `名:` 前缀安全去除；仅对白去外层成对引号（“” / 「」 / 『』 / 直引号，内部含同类引号则保留）；清洗结果为空时回退原文。不改写语义、不删除括号动作描述。
  - `characterColor(id, index?)` + `SPEAKER_PALETTE`（8 色：`#e0a458` `#7dd3fc` `#c4b5fd` `#86efac` `#fda4af` `#fcd34d` `#67e8f9` `#d8b4fe`）：有 `index`（剧本人物表顺序）时按序取色（同一剧本不同角色不同色，超出回绕）；否则按 id 哈希稳定取色。
  - `QUICK_DIRECTIONS`（5 条）：`time` 推进时间 / `env` 描写环境 / `twist` 制造波折 / `clue` 透露线索 / `wrap` 收束本场；每条 `{ id, label, icon, text }`，text 以 `label：` 开头、完整可用。
  - `PERFORMANCE_TEMPLATES`（5 套）：克制悬疑 / 细腻沉浸 / 快节奏 / 轻松日常 / 黑色电影；每套 `{ id, label, hint, style, narratorTone }`，只提供既有 `style` / `narratorTone` 字段的预设文案。
- **舞台接入（`App.tsx` / `styles.css`）**：状态 `postprocessOn` / `colorsOn` 默认开（localStorage `lsp-postprocess` / `lsp-colors` 为 `off` 才关）；模型与网关弹层新增「舞台显示（立即生效）」区：`输出后处理` 与 `按角色着色` 两个 checkbox（`aria-label` 同名），onChange 立即生效并 toast，不随后端保存流程。`TurnBlocks`：narration / action 用 `normalizeStageText` 清洗；dialogue 用 `normalizeStageText(..., "dialogue", speakerName)`，并在 `colorsOn` 时加 `.dialogue.colored` + 行内 `--speaker-color`（`characterColor(characterId, characters.findIndex(...))`）。CSS：`.dialogue.colored` 左边框 / 名字颜色 / 头像描边使用角色色；`[data-theme="paper"] .dialogue.colored .speaker .name` 用 `color-mix(in srgb, var(--speaker-color) 55%, #1a1a2e)` 加深保证纸页可读；`.dialogue.colored.lead .speaker .name` 覆盖原金色。关闭时移除 `.colored` 与 `--speaker-color`，回到原主题样式。
- **快捷指令（`App.tsx` 输入区 `.quick-actions`）**：按钮顺序为 让某人开口 / 推进时间 / 描写环境 / 制造波折 / 透露线索 / 收束本场 / 重生成上回合 / 上下文。所有快捷指令只填入输入框并 focus，不自动发送；先 `setComposerMode("act")`；除「让某人开口」外保持当前说者。「让某人开口」：取 `onstage` 角色名列表轮换（`quickSpeakerRef` 自增取模），`setSpeaker("director")`，填入「让{名}开口：就当前的情境说一句自然的话。」，toast「已填入：让 {名} 开口」；无在场角色时 toast 提示。原「推进时间」文案与其余 4 个从 `QUICK_DIRECTIONS` 渲染（带 icon）。
- **演出配置模板（`manage.tsx` 剧本信息）**：文风 / 旁白口吻输入行下方新增 `.perf-templates`：5 个按钮（`aria-label="套用演出模板：{label}"`、title 含 hint / style / narratorTone）；点击只把 `input[name="style"]` / `input[name="narratorTone"]` 的 value 设置为模板值，toast「已套用演出模板：{label}（点「保存剧本信息」生效）」。保存仍走既有 `saveScript` → `PATCH /api/scripts/:id`（`style` / `narratorTone` 入 scripts 表，进入主演出提示词）；不修改 rules / 人物 / 回合 / 事件；无新 schema 字段。
- **主题**：沿用既有夜幕 / 纸页双主题（`data-theme` + localStorage `lsp-theme`，顶栏 `#themeBtn` / `HomeHeader` 切换）。本轮验证纸页主题下角色着色仍按角色区分（CSS color-mix 加深），切回夜幕正常；不新增第三主题。
- **测试（`tests/m3-polish.test.mts`，3 项）**：① `normalizeStageText`：脏对白（角色名前缀 + **加粗** + 外层引号）→ 正文；行内代码、直角引号；无 speakerName 不去前缀；旁白保留引号；标题 / 列表 / 零宽字符 / 多空行折叠；`*斜体*` / `~~删除~~`；空输入。② 配色与数据：色板 8 色、按索引不同色、哈希稳定、索引回绕；`QUICK_DIRECTIONS` id 顺序与文案标签前缀、含 twist 意外或阻碍；模板 5 套、label 顺序、style / narratorTone 非空且各不相同。③ 模板字段保存：对 5 套模板循环 `PATCH` style / narratorTone 均 200 且快照可读回，rules / 人物 / 回合 / 事件不变。
- **真实 UI 验证（2026-12-30，本地 scripted 启动，无 LLM 调用）**：先通过回合正文编辑 `PATCH /api/scripts/demo-wuhang/turns/:id` 把米拉第一句改为 `米拉：“**这个时辰不会有人来码头。**你到底在找什么，雷伊？”`（快照确认原始数据保留脏标记）。打开 demo 舞台：默认开启时 `.dialogue.colored` 4 条；名字计算色 米拉 `rgb(125,211,252)`、雷伊 `rgb(134,239,172)`、塞拉斯 `rgb(253,164,175)`，inline `--speaker-color` 分别为 `#7dd3fc` / `#86efac` / `#fda4af`；米拉那句展示文本为 `“这个时辰不会有人来码头。你到底在找什么，雷伊？”`（前缀 / 加粗 / 内层引号清洗后由 UI 统一加引号）。打开模型与网关弹层「舞台显示（立即生效）」两 checkbox 默认勾选；取消两者 → `.dialogue.colored` 0、名字回到主题金 `rgb(233,185,73)`、米拉句恢复 `“米拉：“**这个时辰不会有人来码头。**你到底在找什么，雷伊？””`；localStorage 变为 `lsp-postprocess=off` / `lsp-colors=off`；重新勾选恢复 4 条着色与清洗、localStorage on。快捷指令：8 个按钮文本齐全；点击「让某人开口」轮换（得到「让米拉开口：就当前的情境说一句自然的话。」，toast「已填入：让 米拉 开口」，说者 chip 导演指令 aria-pressed=true）；推进时间 / 描写环境 / 制造波折 / 透露线索 / 收束本场分别填入对应文案，均切回导演指令；不自动发送。编辑器剧本信息模板行 5 个按钮；点「细腻沉浸」→ 文风「细腻、重感官与环境氛围」、旁白口吻「贴近人物感受，多写环境与细微动作，少做总结」、toast「已套用演出模板：细腻沉浸（点「保存剧本信息」生效）」；保存后 API `script.style` / `script.narratorTone` 更新、`rules` 仍为原两条。`#themeBtn` 切纸页：`data-theme=paper`、body 背景 `rgb(242,236,225)`、4 条着色各自不同（`color(srgb 0.31549 0.50098 0.624706)` / `color(srgb 0.334902 0.561373 0.452157)` / `color(srgb 0.591569 0.399608 0.458627)`），切回夜幕 `data-theme=night`。浏览器控制台 0 错误。截图：`design/prototype/shots/m3-polish-stage-1440.png`、`m3-polish-settings-1440.png`、`m3-polish-editor-template-1440.png`、`m3-polish-paper-1440.png`。
- **边界**：后处理 / 角色着色仅展示层，不改存储 blocks / input / 原文，不写入事件 / 回合 / 状态，关闭即原文；清洗只处理常见格式残留（角色名前缀、外层引号、Markdown 强调 / 代码、标题 / 列表标记、零宽字符、多余空白），不做语义改写 / 事实校验 / 删除括号动作描述；仅传入 speakerName 时对白去前缀，清洗为空回退原文。角色色 8 色板按人物顺序取色、超出回绕；纸页主题用 color-mix 加深；关闭时沿用原 `.lead` 金色 / 普通样式。快捷指令只填输入框不自动发送、不切心声、不调 API；「让某人开口」只轮换在场角色并填模板句；不支持用户自定义快捷指令。演出模板只填 style / narratorTone，必须点保存后生效，无新 schema、不改 rules / 人物 / 事件；不改变提示词模板结构。主题沿用既有双主题、不新增第三主题；开关仅存浏览器 localStorage（默认开，换浏览器 / 清缓存回默认）。无 schema 变更（仍 v8）。

### 19.11 M3 严格知识模式（按角色分别调用、只注入该角色已知事实；已完成，2026-12-30）

- **开关**：全局 settings key `strict_knowledge`（`packages/server/src/strict.ts` 的 `getStrictMode / setStrictMode`，值存 JSON 布尔）；HTTP `GET /api/settings/strict` → `{ enabled }`，`PUT /api/settings/strict` body `{ enabled: boolean }` → `{ enabled }`（非布尔 400）。全局开关不按剧本 / 分支区分、不随 `.lspkg` 导出；默认关闭；影响开启后的新回合，历史回合不变。无 schema 变更（仍 v8）。
- **单角色上下文（`buildStrictCharacterSystem`）**：只给该角色调用：剧本标题 / 前提；本场标题 / 地点名 / 时间 / 氛围；在场人物名字列表；本人档案（角色名 / id、`profile.role`、`profile.personality`、`profile.speechStyle`）；本人状态（`aliveStatus`、情绪、目标、携带、关系 stance / trust）；**仅 `state.characters[id].knows` 映射到的事实内容**（`state.facts[fid].content`，最多 30 条）；本场已公开的最近正文（最近 6 回合 `renderBlocks` 的公开文本 ≤3000 字）；明确「知识边界」：不得引用 / 猜中 / 暗示未列出的真相、他人秘密 / 档案、线索备注、设定库或全知事实，不替他人发言、不写旁白动作。**绝不注入**：`state.facts` 全表、其他角色状态 / 档案 / 目标、`threads.note` / 线索备注、设定库 `lore`、M2 摘要 / 场景 / 章梗概。
- **单人提示（`buildStagePrompt` + `StageRequest.strictCharacterId`）**：当 `strictCharacterId` 存在时，返回该角色专属提示（不再输出正常的多角色可对白名单）：`req.systemText`（上面构造的单角色上下文）+「严格知识模式 · 单人视角」：只为该角色生成对白、只能使用上文信息、不得引用未列出的内容、不得替他人发言 / 写旁白动作；只输出 JSON `{blocks:[{kind:"dialogue",characterId:"<该角色id>",text:"..."}]}`（text ≤80 字），若本轮不适合开口输出 `{blocks:[]}`；user 为「本轮输入·speaker」+ 用户输入。
- **引擎（`TurnRunner.runTurn`）**：读 `strictMode = getStrictMode(repo)`。开启时：① 主演出 `systemText` 追加「只写旁白（narration）与舞台说明（action），不要输出任何 dialogue 块」，正常调用主演出（可重试 2 次）；主演出返回后 `mergedBlocks` 只保留 narration / action（任何 dialogue 丢弃）。② 候选角色 = `scene.cast` 中排除 `playerId`、排除 `lifecycle === "archived"`、必须有状态且 `aliveStatus` 不是 dead / missing / unconscious；按场景顺序去重。③ 对每个候选角色顺序调用 `llm.performStage`，传入单人 `systemText`、`strictCharacterId: cid`、透传 `playerView`；每角色失败最多重试 2 次。④ 只接受 `blocks` 中 `kind === "dialogue"`、`characterId === cid`、非空 text 的块（最多 2 条），追加到 `mergedBlocks` 末尾；`spoke` / `silent`（空 blocks 或无该角色对白）/ `failed`（2 次均异常）写入 `manifest.strictCharacters`（含 id / name / status / 成功时 usage）。⑤ `manifest.strictKnowledge = true`、`manifest.strictCalls = 候选角色数`；`usage.strict` 累加各角色 usage；`manifest.usage = { stage, strict?, scribe }`。⑥ 合并 blocks 后照常 `validateStageBlocks(state, cast, mergedBlocks, [playerId])`（玩家角色不得有对白），`input.onPhase?.("strict")` 阶段提示，再调用场记一次，`turnText = renderBlocks(mergedBlocks)`；场记校验 / 事件落库 / 重放与原来一致。⑦ 角色调用失败 / 沉默不阻断整回合（结果 ok）；主演出失败仍按 `stage-failed`。⑧ `RunTurnInput.onPhase` 扩展 `"stage" | "strict" | "scribe"`；SSE 状态消息：strict → 「严格知识模式：按角色分别生成对白…」。
- **前端**：`api.getStrict / saveStrict`；模型与网关弹层新增「严格知识模式（实验性）」field（位于「舞台显示（立即生效）」之后）：checkbox `aria-label="严格知识模式"`，打开弹层时读取（未加载完成前 disabled），切换调用 `api.saveStrict(enabled)` 立即保存 + toast「严格知识模式已开启（按角色分别调用；成本更高）」/「严格知识模式已关闭」，失败回滚 + toast；说明：只给每个角色注入自己 knows 的事实 / 自身状态 / 公开场景与最近正文，不注入他人档案、未知事实、线索备注、设定库、摘要；成本约 1 次旁白 + 每角色 1 次 + 场记 1 次；全局开关，不随 `.lspkg` 导出。不参与「模型配置保存」流程。
- **测试（`tests/m3-strict.test.mts`，3 项）**：① 设置 API：GET 默认 `{enabled:false}`；PUT 非布尔 400；PUT true 持久化、GET true；PUT false 恢复。纯上下文：米拉上下文含本人档案 / 说说风格 / 状态 / 携带 / `- 钥匙是钟楼的` / 公开正文 / 知识边界；不含 f1 / f3、雷伊档案目标、线索备注、摘要梗概、设定库；单人提示含「严格知识模式 · 单人视角」/「米拉（mira）」/ 只允许该角色 / 可空 blocks / 不含「本轮可对白角色 id 与名字」/ user 为「本轮输入·director」+ 输入。② 引擎（mock，playerCharacterId=rai）：开启时主演出 1 次 + 严格角色调用 2 次（mira / sela，无 rai）/ 场记 1 次；主演出提示含严格模式指令；每个角色 systemText 只含自己的 knows 事实（mira 仅 f2；sela 仅 f3），均不含他人档案 / 目标 / 线索备注 / 设定库 / 摘要；最终 blocks = 主演出 narration + action + 2 条严格角色 dialogue（主演出的 dialogue 被丢弃、无玩家对白）；场记 turnText 含合并正文；manifest `strictKnowledge: true`、`strictCalls: 2`、`strictCharacters` 2 人 spoke、`usage.stage 42 / strict 30`；关闭后单次主演出（1 次）且主演出 dialogue 保留、strictKnowledge false；再次开启且 mira silent / sela fail（重试 2 次）→ 回合仍 ok、无对白、strictCharacters 为 silent / failed、stage 调用 1+1+2。③ HTTP 端到端（无玩家）：PUT true → POST 回合 200，主演出 1 + 严格角色 3（rai / mira / sela）；rai 的严格上下文含 f1 且不含 f2 / f3；最终 3 条对白；manifest `strictKnowledge: true / strictCalls: 3`；PUT false → 下一回合只 1 次主演出、3 块照常保留、无 strict 标记。全量 87 项通过。
- **真实 UI 验证（2026-12-30，OpenKudo deepseek-v4.1-flash-1214，清库；demo PATCH 为 mode immersive + playerCharacterId rai）**：模型与网关弹层「严格知识模式（实验性）」默认未勾选且可用（读取后 enabled）；勾选 → toast「严格知识模式已开启（按角色分别调用；成本更高）」、`GET /api/settings/strict` 返回 `{enabled:true}`。通过 API 发送真实回合（`POST /api/scripts/demo-wuhang/turns`，sceneId s1、speaker director、view player、input「让米拉和塞拉斯各自回应雷伊刚才的发现，不要替雷伊说话。」）：耗时 123,143 ms，HTTP 200；Turn 03 blocks = 3 条 narration / action（主演出，无 dialogue）+ `dialogue` mira「我认得一把钥匙，是钟楼的。你说的账本若与它有关，就把话说明白——我才好决定这盏灯往哪儿照。」+ `dialogue` sela「那道光不是我的节奏——我整晚没上过塔。门锁的划痕是新的，但地窖的门，今晚谁也别想开。」；`manifest.strictKnowledge = true`、`strictCalls = 2`、`strictCharacters = [{mira, spoke}, {sela, spoke}]`、`usage = { stage: {total 1948}, strict: {total 1829}, scribe: {total 2130} }`；`stateResult` 正常（diffCount 0）。刷新 UI 并重进 demo：Turn 03 `.turn-meta` = 「导演指令 / 16:50 / 编辑正文」，`.dialogue .name` = [米拉, 塞拉斯]（无雷伊），`.dialogue .line` 与 API 对白一致，角色着色开启（米拉蓝 / 塞拉斯粉）。重开设置取消勾选 → toast「严格知识模式已关闭」、API `{enabled:false}`；控制台 0 错误。截图：`design/prototype/shots/m3-strict-turn-1440.png`、`m3-strict-settings-1440.png`。
- **边界**：严格知识模式是全局、仅对新回合生效的提示词 + 上下文隔离软约束：隔离对象是每个角色自己的对白调用；主演出仍用正常全知上下文写旁白 / 动作（我的视角软锁仍在提示词层面，不额外过滤旁白中的全知信息）；不提供输出后校验，无法保证模型 100% 不泄露（只能靠提示与上下文隔离）。候选角色仅 `scene.cast` 中非玩家、未归档、状态非 dead / missing / unconscious 且有人物表 / 状态者；不调用未在场 / 计划中 / 归档角色；每角色最多 2 次尝试（失败 / 沉默不阻断整回合），主演出仍 1 次（可重试 2 次）；成本随在场 NPC 数线性增加（1 次旁白主演出 + N 次角色调用 + 1 次场记）；顺序调用、不并行、不缓存；严格角色调用为非流式（主演出流式预览在严格模式下只显示旁白 / 动作）；只读取 `knows` 事实内容（最多 30 条）与最近 6 回合公开正文，不注入世界事实全表 / 他人状态 / 线索备注 / 设定库 / 摘要；单人返回只取该角色 dialogue 最多 2 条；关闭后立即恢复原单次主演出；开关存在本机 settings，不随 `.lspkg` 导出、不按剧本 / 分支区分；无 schema 变更（仍 v8）。
