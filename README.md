# 幕间 / Living Stage

独立本地的 AI 互动叙事软件（工作名「幕间」）。本地运行、数据自持，可导入通用 CCv3 角色卡；把叙事单位从「聊天气泡」改为「章 → 场 → 舞台演出」，把人物状态从静态设定改为**事件流投影的可追溯事实**，压缩只压对白原文、不压状态，因此长程游玩不会压缩后失忆。

**顶层单位叫「剧本」（Script）**：就像 ST 用「角色卡」封装一组人设，幕间把章、场、角色、地点、设定、线索、事实、回合与事件都装进同一本剧本；界面、文档、代码与数据库统一使用「剧本 / Script / `scripts` / `scriptId`」。

## 文档与规矩

- 设计方案：[docs/DESIGN.md](docs/DESIGN.md)
- 路线图：[ROADMAP.md](ROADMAP.md)
- M1 UI 原型（已定稿）：[design/prototype/index.html](design/prototype/index.html)（说明见 [design/prototype/NOTES.md](design/prototype/NOTES.md)，设计系统见 `design-system/living-stage/`）
- M4 剧本工坊（MVP + 「两章 · 完整弧光」已实现）：[docs/M4-WORKSHOP.md](docs/M4-WORKSHOP.md)、[docs/M4-WORKSHOP-ARC.md](docs/M4-WORKSHOP-ARC.md)、[design/prototype/m4-workshop.html](design/prototype/m4-workshop.html)（新设计图不覆盖 M1 原型）
- 项目规矩（含借鉴边界与版权红线）：[AGENTS.md](AGENTS.md)
- 来源重合审计记录：[docs/audit/2026-12-29-st-overlap.md](docs/audit/2026-12-29-st-overlap.md)（M0 基线；扩展扫描后的最新基线由集成收尾写入 `docs/audit/`）
- 外部 Agent 写剧本与导入（Authoring Draft + Skill + MCP + CLI）：[docs/AUTHORING.md](docs/AUTHORING.md)、Skill 源 [skills/living-stage-author/SKILL.md](skills/living-stage-author/SKILL.md)。
- 性能实测与优化规划：[docs/audit/2026-12-31-perf-hotspots.md](docs/audit/2026-12-31-perf-hotspots.md)、[docs/PERF-PLAN.md](docs/PERF-PLAN.md)。
- 代码审计与修复记录（2026-12-30）：[docs/audit/2026-12-30-code-audit.md](docs/audit/2026-12-30-code-audit.md)、[CHANGELOG.md](CHANGELOG.md)

**版权红线**：SillyTavern 为 AGPL-3.0；本项目只参考其抽象设计理念、功能逻辑、算法思想与产品思路，**严禁直接复用其代码、图片、提示词/界面文案、示例卡与示例世界书**。详见 AGENTS.md 第 1 节；提交前用 `npm run audit:source -- <SillyTavern 路径>` 检查。

> 版本策略（2026-12-30）：**1.0 之前允许一切破坏性变更**，不承诺旧库 / 旧剧本包 / 旧 API 兼容；升级后若本地库无法读取，删除 `data/` 重新种子即可；1.0 后再谈兼容与迁移。

## 审计修复后的行为（2026-12-30）

- **密钥与模型设置**：API key 只来自 `.env.local`/环境变量或本次进程内通过界面保存的临时覆盖，**不写入 SQLite**（重启后失效，持久请写入 `.env.local` 或环境变量）；接口不回显 key、日志不记密钥。
- **本地 API 信任边界**：校验 `Host`（仅 `127.0.0.1` / `localhost`）与写请求的 `Origin`/`Referer`/`Sec-Fetch-Site` 同源，写请求要求 JSON `Content-Type`；默认 JSON 请求体上限 8MB（传图端点按需放宽）；非法百分号编码与未知资源返回 400/404，不泄漏内部 SQL 错误。
- **状态与校验一致性**：模型 `addFact` 不得覆盖既有事实（user/system 允许显式修订）；必带 1/2 段（规则、场次卡）超分项上限时按上限截断并记入 `manifest.dropped`（永不整段删）；`cast` 为空时仍执行死者/在场校验，空正文/空舞台/畸形场记不落状态；撤销旧 op 若目标已被后续事件改变则报冲突而非覆盖；`recompute` / `retry` 若回合之后已有新事件则拒绝；`removeFact` 撤销恢复角色 `knows`。模型场记的额外说明字段（如 `evidence_note`）在归一化时丢弃；`evidence` 支持去空白/标点与极小抄写误差的近似定位，明显编造仍拒绝。
- **严格知识模式与重生成**：strict 下 swipe 不再复用全知 `manifest.systemText`，改为复用逐角色隔离调用（不泄漏全知上下文/他人秘密，细节以 `docs/DESIGN.md` §21 为准）；`swipe/apply` 与正文编辑走同一套舞台块校验。
- **导入包完整性**：`.lspkg` 清单必须覆盖预期文件、未知/未列文件（含 `persona.json`）拒绝；解压前按条目原始大小累计限量，防压缩炸弹。
- **文档与工程**：`npm run typecheck` 覆盖 `packages`、`tests`、`scripts`；来源审计扩展扫描 ST 的 `public/scripts`、`public/locales`、`public/css`、`public/lib`、`src`、`default`、`tests`（跳过二进制与 >2MB 文件）；`data/` 整目录不入库。

## 当前状态：M1、M2、M3 已全部完成（沉浸感建议 1–10、动态章节导演、PNG/CHARX 角色卡、输出后处理 / 快捷指令 / 演出配置模板 / 主题、严格知识模式、连续自动演出、人工评审 10 轮）；**UI 国际化（中文 / English）已完成**；**M4 剧本工坊 MVP + 「两章 · 完整弧光」已完成**（五步流程 / 公开隐藏隔离 / playable 约束 / 本地草稿 / 事务发布；两章模式 3 次调用、2 章 2–3 场/章、终局真相，见 [docs/M4-WORKSHOP.md](docs/M4-WORKSHOP.md)、[docs/M4-WORKSHOP-ARC.md](docs/M4-WORKSHOP-ARC.md)、[docs/audit/m4-workshop-design-review-20261230.md](docs/audit/m4-workshop-design-review-20261230.md) 与 [docs/audit/m4-workshop-arc-20261230.md](docs/audit/m4-workshop-arc-20261230.md)）；剩余后置项：防技术型剧透后置项（产品稳定后再评估）+ 原有后置

## UI 语言（中文 / English）

- 切换：首页 / 舞台顶栏语言按钮（`EN` ↔ `中`）或「模型与网关 → 界面语言」下拉可即时切换；`document.documentElement.lang`、`document.title`（`幕间 · Living Stage` / `Living Stage · Interactive Narrative`）同步，选择存 `localStorage["lsp-lang"]`（默认中文）。
- 词表：`packages/web/src/i18n-en.ts`（千条量级，msgid = 中文原文 → English）；完整对照见 [docs/i18n-glossary.md](docs/i18n-glossary.md)。运行时 `packages/web/src/i18n.ts` 提供 `__t(msgid, vars?)`（中文直接返回原文并按占位符插值；英文查表，缺失回退中文；数组 vars 替换 `{0}`，对象 vars 替换 `{name}`）。
- 覆盖：界面标签 / 按钮 / 弹层 / toast / aria-label、前端生成的快捷指令与演出模板文案、导入解析错误文案；**不翻译**用户数据（剧本 / 角色 / 场次 / 设定内容）、AI 生成正文、后端 API 返回的错误消息。品牌 `幕` / `幕间` 保留；语言名 `中文` / `English` 固定显示。
- 截图与记录：`design/prototype/shots/i18n-en-home-1440.png`、`i18n-en-stage-1440.png`、`i18n-en-editor-1440.png`、`i18n-en-settings-1440.png`、`i18n-zh-stage-1440.png`；测试 `tests/m3-i18n.test.mts`；设计见 [DESIGN.md §20](docs/DESIGN.md)。

M0 用假 LLM 适配器跑通核心 loop；M1 已把它接到真实界面与本机 Magpie 网关：

- `packages/engine`（纯 TS，零 IO）：类型、事件回放/状态投影、确定性 delta 校验（死人/不在场/证据/幅度/枚举）、上下文编译器（按优先级组装、超预算从低优先级砍、必带 1–4 段不整段裁；1/2 段超分项上限时按上限截断并记 dropped）、设定检索。
- `packages/server`：`node:sqlite`（Node ≥22.5 内置）迁移与仓储、单轮流水线 `上下文编译 → 主演出 → 场记提取 → 校验 → 落库事件 + diff`、分支/回退（只追加不删历史）、OpenAI 兼容适配器与假适配器。
- `scripts/m0-acceptance.mts`：20 轮假模型验收。
- 术语统一：顶层单位由 作品/Work 改名为 **剧本/Script**；SQLite schema 现在 **v8**（v3→v4 摘要/FTS、v4→v5 分支父级/swipe、v5→v6 心声表、v6→v7 氛围列、v7→v8 导演草案与 origin；1.0 前允许破坏性变更，迁移代码属历史遗留）。
- M1 UI 原型已定稿（5 条决策已确认）：保留夜幕/纸页双主题切换（默认夜幕）；右栏默认收起、顶栏「状态」打开；右栏分 Tab（角色/设定/线索与事实）；状态变化入口只在每条回合上；模型设置保持顶栏弹层。
- **M1 已实现**：
  - `packages/server/src/server.ts`：原生 Node HTTP API + SSE（回合 status/result 事件）+ 静态托管 `packages/web/dist`；健康检查、剧本快照、回合、单操作撤销、人物表（新增/修改/提升/归档/召回）、用户状态操作、模型设置/读取/连接测试、CCv3 JSON 导入。
  - `packages/server/src/settings.ts`：模型配置取自 `.env.local`/环境变量/本机 settings 表三层；**API key 不写入 SQLite**（仅当前进程内临时覆盖，重启后失效；持久请用 `.env.local`/环境变量），密钥不回显、不写日志；`POST /api/settings/model/test` 真实请求 Magpie `/models`。
  - `packages/server/src/demo.ts`：首次启动种子「雾港谜案」（人物表 6 人、群像、设定、线索、事实 + 2 轮脚本化演示回合），无需真实模型即可看到完整舞台。
  - `packages/web`：React 19 + Vite 8 按定稿原型实现——左栏剧本/章场、舞台流、导演台（说者切换、快捷指令、Ctrl+Enter、SSE 等待提示）、右栏默认收起（顶栏「状态」打开；桌面三栏时左边缘可拖动调整宽度并记住；人物表/设定/线索与事实三 Tab；召回/直接提升；群像说明）、状态变化抽屉（逐条/全部撤销）、上下文检查器（各段用量/上限/裁剪说明 + 真实 system 提示预览）、模型与网关弹层（三档模型、真实连接测试）、CCv3 JSON 导入（文件选择 + 解析预览）、夜幕/纸页双主题、移动端抽屉。
  - 真实链路已实测：`deepseek/deepseek-flash` 经 Magpie 跑通「主演出 → 场记 → 校验 → 落库 → diff」；主演出与场记失败各自动重试一次；场记提示词已按结构化 schema 收紧。
- **M1 收尾批（已完成）**：模型当场引入场次人物（场次级 / 证据 / 唯一名 / 每场上限 3 / 自动加入在场）；场末人物确认弹层（提升为章节人物 / 归档，可改选建议）与结束本场（之后不能再发回合）；「回退上一回合」+ 可逆撤销补全（新增事实/线索/地点等）；事件日志抽屉；重生成上回合（可改输入与说者，旧回合标记 replaced）；剧本库/新建空白剧本；章/场/地点/设定/线索/事实的 CRUD 与「编辑剧本资料」弹层；世界书 JSON 导入；剧本包导出；右栏新增人物。
- **首页 · 剧本库（已完成）**：应用启动先进入剧本库首页，不再直接进舞台。卡片展示封面、简介与章/场/人物计数（`GET /api/scripts` 返回真实 `chapterCount` / `sceneCount` / `characterCount`）；**单击卡片查看介绍页，双击卡片直接进入舞台**；首页可内联新建空白或演示剧本。`ScriptMeta.intro` 是新增的 **Markdown 剧本介绍**字段：在「编辑剧本资料 → 剧本信息」里直接编辑，或点「载入 Markdown 文件…」选取本机 `.md`（只读取文本填入文本框，不修改原文件），点保存后首页介绍页立即生效；介绍页用 `marked` + `DOMPurify` 渲染 Markdown，空介绍有兜底提示。「进入剧本」进舞台，「← 返回剧本库」或顶栏品牌回首页。
- **首页封面背景图**：`ScriptMeta.cover` 保存卡片封面图（png/jpeg/webp/gif 的 base64 data URL，服务端校验 ≤2MB，空串清除）。「编辑剧本资料 → 剧本信息」的「首页封面图片」可选本机图片（最长边压缩到 1600px 并转 JPEG）、或「从剧本包读取封面…」（读取本地 `.lspkg` 剧本包里的 `assets/cover.*`），也可移除封面；点保存后首页生效。卡片有图时用图片铺满封面并盖暗色渐变遮罩（标题仍可读），无图时使用原来的渐变色块；导出的剧本包把封面存入 `assets/cover.*`（`manifest.cover` 引用，`script.json` 不内嵌）。
- **我的角色（仅用户扮演）**：可在右栏人物卡点「设为我的角色 / 取消我的角色」，或在「编辑剧本资料 → 剧本信息」的「我的角色」下拉指定（`ScriptMeta.playerCharacterId`，可取消，随剧本包导出）。设置后「本轮说者」里该角色显示金色「我 · 雷伊」并排在最前，选中后输入框提示「以 雷伊 的身份说话或行动……」；主演出提示词把该角色从 AI 可对白名单移除，并禁止代 ta 发言、行动或做决定；`validateStageBlocks` 硬性拒绝 AI 生成该角色的对白（`user-only-speaker`），脚本化适配器也跳过该角色；场记提示只记录客观后果。角色需在当前场出场才能发言（不在场时说者行会提示）；历史回合不受影响。
- **M2-1 长程记忆核心（已完成）**：场末 / 章末摘要（`summaryModel` 档位，带起止回合与事件序号、模型来源；`POST /api/scripts/:id/scenes/:sceneId/summary`、`.../chapters/:chapterId/summary` 可重生成；结束本场时自动 best-effort 生成场摘要、同章全部结束时生成章摘要，失败不阻断；快照 / 导出带 `summaryMeta`；「编辑剧本资料」章 / 场行有「生成 / 重生成摘要」按钮）。FTS5 检索：设定与摘要进 `search_fts`（应用层中文单字 + 二元组、拉丁整词；bm25 排序；`retrieveLore` 优先 FTS + constant 兜底，失败回退旧启发式；设定增改删与摘要保存同步索引）。自动压缩：本场未覆盖回合超过 12 条时，把超出最近 8 条的旧回合增量压成前情摘要（`summaries` kind=memory，带来源区间），上下文只带前情摘要 + 最近原文；状态卡与事件流不压缩；压缩失败回退旧裁剪。
- **M2-2 回放 / 分支 / 回合编辑（已完成）**：schema v5 新增 `branches.parent_branch_id` 与 `turns.swipes_json`；API 客户端 `setActiveBranch` 后所有请求（SSE / 导出）自动带 `X-Branch-Id`，服务端按分支解析快照 / 回合 / 事件 / 回退 / 摘要（默认主线，`?branch=` 可选）；`GET /api/scripts/:id/branches`、`POST .../branches {name, fromSeq}` 从当前分支指定序号分叉（基线状态 = 该序号投影，之后事件 / 回合独立；分支互不影响）；前端「分支与回放」弹层：分支切换 / 新建、事件时间线、点击事件调用 `GET .../replay?seq=N` 预览该序号状态、`POST .../rollback {seq}` 追加 system 逆操作回退、从选中序号建分支；每条回合新增「编辑正文」弹层：`PATCH .../turns/:turnId {blocks}` 手动改舞台块（校验结构 / 对白 / 在场 / 用户角色禁演，只改正文不改状态）、`POST .../turns/:turnId/swipe` 生成并保存 swipe 备选（复用原上下文，不改状态，`.../swipe/apply {index}` 采用交换）、`POST .../turns/:turnId/recompute` 仅最新回合且本场未结束时可独立重算状态（先校验正文与场记整批操作，通过后才回滚旧事件、追加新事件与 diff；失败不污染状态）。边界：章节 / 场次等静态资料、人物表元数据与场次结束状态仍为剧本级共享；新分支不复制源分支回合 / 事件，只继承基线状态（+ 剧本级摘要）。
- **M2-3 流式与成本（已完成）**：主演出 OpenAI 适配器带 `stream: true` 调 `/chat/completions`（SSE delta 解析；非 SSE 响应自动回退 JSON）；`TurnRunner` 通过 `extractStagePreview` 把流式中的舞台块 JSON 提取为可读草稿，服务端 SSE 顺序为 `status → stage-preview* → status(场记校验中…) → result`；前端 `postTurnStream` 接收 `stage-preview`，在 `#feed` 内显示「主演出流式草稿 · 整段 JSON 校验通过前不入库」，结束后清除并刷新最终回合（草稿不落库、不参与校验 / 撤销）；设置新增「成本与输出限制」：`maxTokens`（`max_tokens`，0 不传）与 `reasoning`（`reasoning_effort`：low/medium/high，留空不传），settings > 环境变量 `LIVING_STAGE_MAX_TOKENS` / `LIVING_STAGE_REASONING` > 默认，统一作用于主演出 / 场记 / 摘要；OpenAI 响应 usage 写入回合 `manifest.usage.stage / .scribe`（如供应商返回）。
- **M2-4 剧本类型与私有剧本包（已完成）**：`ScriptMeta.mode`（`director` 缺省 / `immersive`），`PATCH /api/scripts/:id` 校验保存，列表 / 快照 / 导出携带；剧本资料「剧本信息」可选类型，首页卡片 / 介绍页显示类型标签，剧本库按「全部 / 导演剧本 / 沉浸剧本」筛选（类型目前只是元数据；沉浸的「我的视角」隐藏、提示词约束、导演视角确认与动态章节导演排在 M3）。私有剧本包升级为 **`.lspkg`**（ZIP，fflate；`manifest.json` 含 format / version / mode / cover / 各文件 sha256 + 14 个部分 JSON + `assets/cover.*`）；`GET /api/scripts/:id/export` 下载 `.lspkg`；首页「导入剧本包」上传 → `POST /api/scripts/import/package` 校验大小 / ZIP / manifest / 版本 / 哈希 / 封面并**始终新建剧本**（新 id、事件按新自增序号映射并重写 fromSeq / eventSeq / diff.seq、重建分支快照 / 摘要 / FTS / 封面还原）；旧单文件 `.script.json` 不保留兼容；「从剧本包读取封面」改为解 `.lspkg` 取 `assets/cover.*`（浏览器校验 ≤32MB / ≤2MB）。冒险书：`adventure.ts` 按当前分支生成 Markdown / 自包含 HTML（正文全部转义、无脚本；含人物 / 地点 / 章节与场次摘要 / 回合对白 / 设定与线索附录），侧栏「冒险书 Markdown」「冒险书 HTML」下载。
- **M3-1 我的视角 / 导演视角（已完成，建议 1）**：`packages/web/src/view.ts` 纯函数做视角默认 / 回退与过滤；沉浸剧本 + 可用「我的角色」默认「我的视角 · 角色名」，导演剧本 / 无我的角色默认「导演视角（全知）」；顶栏 `.view-toggle` 双向 `window.confirm`（切导演提示全知会破坏沉浸；切回我的视角提示将隐藏未公开信息；无我的角色点击只提示先设置）。我的视角下：事实仅显示 `knows` 的；线索标题可见但 `note` 隐藏；他人档案 / tier / 目标 / 状况 / 携带 / 已知隐藏（只保留「在场」/ 地点 / 情绪 / 对你的关系）；计划中人物隐藏；状态变化抽屉与回合「状态变化 · n」只留我的变化或他人对我的关系变化（`StateDiff.targetId`；撤销仍用原始操作序号）。回合请求 `view: "player"` → `TurnRunner.playerView` → `buildStagePrompt` 仅在「有我的角色且我的视角」追加【我的视角】不主动剧透未公开事实 / 线索备注 / 他人秘密约束，`manifest.playerView` 记录；不改上下文 / 校验 / 事件 / 事实真源，快照与上下文检查器保持全量（当前阶段不防技术型剧透）。新增测试；真实 UI 与 OpenKodo 回合实测通过。
- **M3-2 第二人称叙述 +「你的」状态变化（已完成，建议 2）**：主演出 `buildStagePrompt` 只在说者＝「我的角色」时追加【第二人称叙述】（旁白 / 舞台说明 / 对白在指称 ta 时必须用「你」，不写「雷伊」或第三人称；不得替 ta 行动 / 决定 / 写台词；优先于文风中的第三人称口吻）；导演 / 旁白 / 其他角色说者保持原样；回合 `manifest.secondPerson` 记录。状态变化 / 关系变化：`view.ts` 的 `prioritizeDiffRows` 把涉及「你」的项置顶（保留原始操作序号供撤销）；`relationshipDiffParts` 将 setRelationship 显示为「塞拉斯 对你的信任（neutral → wary）0 → -10」或「你 对米拉的信任…」（缺 targetId 的旧数据退回通用关系展示）；我的变化的 `who` 用「你」，他人对我的关系按 `targetId === playerId` 判定；导演视角下同样置顶 + 第二人称（其他项保持第三人称与原序）；我的视角下沿用 M3-1 可见子集。新增测试；真实 OpenKodo UI 实测以「我 · 雷伊」发出的回合正文用「你」、无「雷伊」，`manifest.secondPerson: true`。
- **M3-3 每轮「轮到你了」+ 可点选行动（已完成，建议 3）**：新增独立接口 `POST /api/scripts/:id/suggestions`（不写库、不改正回合 / 事件 / 事实），只基于当前场最新回合与玩家可知信息（`knows` 事实、线索标题、在场角色名、我的目标 / 携带、最近 2 条回合正文），用 `summaryModel` 档位生成 2–3 个带代价 / 风险的行动方向（`buildSuggestionPrompt` / `parseSuggestionOptions`，不代写玩家台词或决定）；失败 502 不影响正回合。回合完成后前端异步请求（`suggestionSeq` 防过期、失败静默），在输入区上方显示「轮到你了 · 角色名」+ 选项：「点击选项」切换说者为我的角色、填入输入框并聚焦；每项右侧「发送」直接以我的角色提交该行动；`composer-hint` 有「行动建议：开/关」（`localStorage["lsp-suggestions"]`，默认开），区块内也可关闭；关闭 / 无建议时区块不显示，行为如原样；开关跨刷新持久。新增测试；真实 OpenKodo UI 实测 3 个带代价选项、填入 / 直接发送（第 4 回合成 9 blocks / speaker=rai / `status: ok`）、下一轮再生成、关闭与刷新持久化均通过。
- **M3-4 用户 persona（已完成，建议 4）**：本地全局用户档案（`GET/PUT /api/settings/persona`，存 settings 表；称呼 / 名字 / 代词 / 口头禅 / 雷点 / 扮演偏好，独立于剧本里的「我的角色」、跨剧本共用；合并式保存 + 长度上限）。`buildContext` 在规则预算内注入【用户档案】（预算不足则 dropped，不设置 / 空档案时上下文完全不变），并说明 NPC 可用设定称呼称呼用户。`PersonaModal`（首页 / 舞台顶栏 / 侧栏「用户档案（persona）」）可编辑；`导出剧本包时携带用户档案` 复选（localStorage，默认关）决定 `GET /export?includePersona=1` 是否写入 `persona.json`（默认不带；导入带档案的包恢复本机 persona 并响应 `personaImported`）。真实 OpenKodo 实测：保存「称呼 小岚 / 名字 阿岚 / 代词 ta / 口头禅 慢慢来，别急 / 雷点 / 扮演偏好」后回合 `manifest.systemText` 含全部字段，米拉对白实际说出「小岚，慢慢来，别急。…」。
- **M3-5 内心独白（已完成，建议 5）**：schema v6 新表 `inner_monologues` + `GET/POST/DELETE /api/scripts/:id/monologues`（仅当前分支 + 当前我的角色；无我的角色 GET 空、POST 400；保存不写回合 / 事件 / 状态）；输入区新增「心声 / 独白」模式（我的角色存在时可用；切模式后显示「本轮心声 · 我 · 角色名（仅你可见）」与专属 placeholder，保存调 `submitMonologue`）；右栏新增「心声」Tab（仅我的视角 + 我的角色可见；显示场次 / 时间 / 正文 / 删除；切导演视角自动隐藏并回角色 Tab）。「我的视角」公开回合把当前场最近 3 条心声作为私密【你的心声（仅你可见，其他角色不可知）】注入主演出 `manifest.systemText`（`manifest.privateNoteCount`），不进入公开 blocks / 场记 / 事件 / stateResult，非我的视角不读取。真实 OpenKodo 实测：记录心声后 turns/events 不变、feed 无心声；公开回合 `privateNoteCount: 1`、systemText 含心声、公开正文不含心声原句；UI 回看 / 删除成功。
- **M3-7 章末第一人称回顾（已完成，建议 7）**：复用 `summaries` 表（`kind = "recap:<角色id>"`、scope chapter/scene、来源区间与 M2 摘要同源），不写回章/场摘要、不进 FTS。`POST /api/scripts/:id/chapters/:chapterId/recap` / `.../scenes/:sceneId/recap`（仅在场 / 章结束后生成 / 重生成；我的角色有效）、`PATCH` 同路径 `{ text }` 编辑（保留来源区间与 model）。素材只用公开回合正文 + 玩家可知信息（`knows` 事实、未结线索标题、自己的目标 / 携带 / 关系），不含未公开事实、线索备注、他人状态或第三方摘要；`buildSummaryPrompt(kind:"recap")` 要求第二人称「你」、不是中立的第三方摘要、不得泄漏未给出的隐藏事实。快照按当前我的角色返回章/场 `recap / recapMeta`；编辑器「章 / 场」行新增「第一人称回顾（你的角色视角）」生成 / 重生成 / 保存按钮，我的视角舞台显示「章末回顾 · 你的视角」卡片（导演视角隐藏）。新增测试；真实 OpenKodo UI 实测：结束第一场（M2 场/章摘要生成）→ 生成章末回顾（以「你」叙述、无隐藏事实、区间 #1–#2 与章摘要一致）→ 编辑保存 → 重生成（新文本、区间保持、textarea 刷新）→ 我的视角舞台卡片显示 / 导演视角隐藏。
- **M3-10 场景氛围层（已完成，建议 10）**：schema v7 新列 `chapters.background`、`scenes.background` / `scenes.ambient`、`characters.avatar`（快照 / `.lspkg` 往返保留）；PATCH 校验背景（空 / `preset:…` / png·jpeg·webp·gif data URL ≤2MB）、环境音（"" / fog / rain / drone）、头像（图片 data URL ≤2MB，空串清除）。`atmosphere.ts`：4 个内置 SVG 背景预设（海雾码头 / 夜雨窗灯 / 炉火余温 / 雪原远山，全本地 data URL 无外链）+ 3 个环境音预设；`ambient.ts`：WebAudio 本地合成环境音（海雾风 / 夜雨 / 钟楼低鸣），默认关、必须点击才播放、无外链，`stop()` 渐隐。舞台场头背景（无素材保持原样式）、进入 / 切场次的 `.scene-transition` 转场动画（章名 / 场名 / 地点·时间，优先章幕背景，1.6s 自动消失，`prefers-reduced-motion` 隐藏）、`♪ 环境音：开/关` 一键开启 / 静音（离场自动停止；切换带环境音场次自动换音色）。角色头像显示于在场 chip / 对白 / 角色卡；编辑器新增「人物」Tab（头像上传 / 移除）与章 / 场行氛围背景（预设 / 上传 / 移除；场行加环境音下拉）。新增测试；真实 UI 实测背景、转场、环境音开与静音（toast「环境音已开启：夜雨」/「环境音已静音」）、头像显示、390px 移动端无横向溢出，控制台 0 错误。
- **M3-A 动态章节导演（已完成，原候选 A）**：schema v8 新增 `chapters.origin` / `scenes.origin`（manual / generated）与 `director_drafts` 草案表（不随 `.lspkg` 导出、不参与分支）；Repo 新增 / 更新支持 origin、入场 / 出场条件，`.lspkg` 导入保留 origin。LLM 新增收尾建议与草案提示词 / 解析（`performWrapHint` / `performDraft`，summaryModel 档位；脚本化适配器同步）；`packages/server/src/director.ts`：`askWrapHint`（只建议、不写库、不自动结束；同回合缓存、需新可用回合才再评估、每场最多 3 次，超出返回缓存并 `limitReached`，失败 502 不占次数）；草案生成 / 重抽 / 编辑 / 确认 / 废弃——未确认不入章场 / 回合 / 事件；引用校验（章 / 地点 / 角色必须存在，非法 AI 输出 502、非法编辑 400）；编辑标记 `edited`，重抽不覆盖已编辑草案（保留旧稿 + 另存新草案）；确认时再校验，场草案 `addScene(origin: generated)`（所属章若已结束则重新打开），章草案 `addChapter(origin: generated)`；废弃只改草案状态。HTTP：`POST /api/scripts/:id/scenes/:sceneId/wrap-hint`、`GET /api/scripts/:id/director/drafts`、`POST .../director/drafts/scene`（可带 `baseSceneId`）/`chapter`、`PATCH .../director/drafts/:draftId`、`POST .../confirm`、`POST .../discard`。前端：舞台 `.stage-actions` 新增「收尾建议」（`wrap-hint` 面板显示是否可收尾、理由、依据、评估次数 / 缓存 / 冷却；ready 只出现「结束本场…」按钮打开现有 EndSceneModal 二次确认，不自动结束；切场 / 返回首页 / 结束本场清空）；编辑器新增「动态导演」Tab（`packages/web/src/director-panel.tsx`：草案列表可切换已编辑旧稿、下一场 / 下一章表单、生成 / 重抽、保存修改、确认落库、废弃）；章 / 场行显示来源（手动创建 / 草案生成）。真实 OpenKudo 1214 实测：收尾建议 1/3 不 ready → 缓存 → 第 2/3 不 ready → 新回合后第 3/3 ready →「结束本场…」仅打开确认弹层（s1 仍 open）→ 确认结束触发真实 M2 摘要；生成 / 编辑 / 重抽（保留已编辑旧稿）/ 确认下一场 → 新场 origin=generated（场 2→3，章 / 回合 / 事件不变、旧场仍 done）；生成 / 编辑 / 确认下一章 → 新章 origin=generated（章 2→3）；废弃草案不创建内容；切到新场次舞台标题正确、收尾建议可用；控制台 0 错误；`tests/m3-director.test.mts`，全量测试通过；详见 [DESIGN.md §19.8](docs/DESIGN.md) 与 [ROADMAP.md](ROADMAP.md)。
- **M3 生态 · PNG / CHARX 角色卡（已完成）**：`packages/server/src/cards.ts` 导出 CCv3 角色卡（`buildCharacterCard` 将当前人物 profile / 设定库 / 规则 / 旁白口吻映射为 CCv3；`buildPngCard` 以 PNG 头像（无则内置 480×480 底图）为底并写入 `tEXt` 的 `ccv3`（base64 UTF-8 JSON，移除旧 ccv3 / chara）；`buildCharxCard` 写 zip 根 `card.json` + `assets/icon/images/icon.<ext>`，`data.assets` 用 `embeded://…`；`GET /api/scripts/:id/characters/:charId/card?format=json|png|charx` 下载，文件名 `人名.png / .charx / .json`）。前端 `packages/web/src/card-files.ts` 独立解析：PNG 校验签名 / 分块 / CRC、`ccv3` 优先于 `chara`；CHARX 读根 `card.json` 与首个 icon 的 `embeded://` 资产（≤2MB，防路径穿越）；按签名 / 扩展名识别。导入弹层「CCv3 角色卡」支持 `.json / .png / .charx`，预览显示格式（PNG（ccv3）/ CHARX（CCv3）/ JSON（CCv3））与图标；确认走既有 `/import/ccv3` 并可带 `avatar`（CHARX icon → 角色头像，非法 400 不落库；启用设定条目导入、禁用跳过、不覆盖已有角色）。编辑器「人物」Tab 每行新增导出格式下拉 + 导出角色卡链接。真实 UI 实测：雷伊头像上传后导出 PNG 22,443 字节（含 ccv3、3 条设定）/ CHARX 5,761 字节（icon.jpg、`embeded://`）/ JSON 正确；独立构造的外部 PNG「雾港访客」与 CHARX「带图标的访客」预览、确认导入，角色 + 初始状态 + 设定 + 图标头像（4354 字符 PNG）均入库；无效 PNG 报错且按钮禁用；控制台 0 错误；`tests/m3-cards.test.mts`，全量测试通过；详见 [DESIGN.md §19.9](docs/DESIGN.md)。
- **M3 生态 · 输出后处理 / 快捷指令 / 演出配置模板 / 主题（已完成）**：`packages/web/src/polish.ts` 纯函数 / 数据（`normalizeStageText`：去角色名前缀（按已知说者名）、外层引号（仅对白）、Markdown 强调 / 行内代码 / 标题与列表标记、零宽字符、折叠空白；`characterColor(id, index?)` 8 色稳定色板（按人物顺序，哈希兜底）；`QUICK_DIRECTIONS` 5 条（推进时间 / 描写环境 / 制造波折 / 透露线索 / 收束本场）；`PERFORMANCE_TEMPLATES` 5 套（克制悬疑 / 细腻沉浸 / 快节奏 / 轻松日常 / 黑色电影，各含 style / narratorTone）。`App.tsx`：舞台渲染接入展示层清洗与 `.dialogue.colored` + `--speaker-color`（名字 / 左边框 / 头像描边；纸页主题 color-mix 加深；lead 金色被角色色覆盖）；模型与网关弹层新增「舞台显示（立即生效）」：输出后处理 / 按角色着色（默认开，localStorage `lsp-postprocess` / `lsp-colors`，即时生效 + toast）；输入区 `.quick-actions` 重构：「让某人开口」轮换在场角色、切回导演指令并填入「让{名}开口：…」；新增 5 个快捷指令按钮（只填输入框不自动发送，保留 重生成上回合 / 上下文）。`manage.tsx` 剧本信息新增「演出配置模板」按钮行（5 个），只填入 `style` / `narratorTone`，保存剧本信息（既有 PATCH）后生效，不改规则 / 人物 / 事件。主题沿用既有夜幕 / 纸页双主题并验证与角色着色兼容。真实 UI 实测：先用回合正文编辑把米拉第一句改为 `米拉：“**这个时辰不会有人来码头。**…”`（原始数据保留）→ 默认开启时 4 条 `.dialogue.colored`，米拉 `rgb(125,211,252)` / 雷伊 `rgb(134,239,172)` / 塞拉斯 `rgb(253,164,175)`，展示清洗为「这个时辰不会有人来码头。你到底在找什么，雷伊？」；设置里取消两项 → colored 0、名字回主题金 `rgb(233,185,73)`、脏文本原样显示，localStorage off；重新勾选恢复清洗与着色；快捷指令 8 个按钮均按预期填值 / 轮换 / 切回导演指令；细腻沉浸模板填入文风与旁白口吻、保存后 API 更新且 rules 不变；切纸页主题 `data-theme=paper`、4 条着色仍各自不同、切回夜幕；控制台 0 错误；`tests/m3-polish.test.mts`，全量测试通过；详见 [DESIGN.md §19.10](docs/DESIGN.md)。
- **M3 生态 · 严格知识模式（已完成）**：`packages/server/src/strict.ts`（全局 settings key `strict_knowledge`；`buildStrictCharacterSystem` 单角色上下文：剧本 / 本场公开信息、在场人物名字、本人档案与状态、**仅该角色 `knows` 的事实内容**、本场已公开最近正文；不含世界事实全表 / 他人档案目标 / 线索备注 / 设定库 / 摘要）。`llm.ts` `StageRequest.strictCharacterId?` + `buildStagePrompt` 单人提示（只允许该角色一句 dialogue、只能用上文信息、可 `{blocks:[]}` 沉默）。`engine.ts`：开启时主演出只写旁白 / 动作（主演出的 dialogue 全部丢弃）；对 `scene.cast` 中非玩家、未归档、非 dead / missing / unconscious 的角色逐一调用主演出（单人上下文，每角色最多重试 2 次，仅接受该角色 dialogue 最多 2 条追加在主演出旁白动作之后）；记录 `manifest.strictKnowledge / strictCalls / strictCharacters（spoke / silent / failed）/ usage.strict`；失败或沉默不阻断回合；合并后照常场记校验一次。`onPhase` 增加 strict 阶段提示。HTTP `GET /api/settings/strict` / `PUT {enabled:boolean}`（非布尔 400）；`api.getStrict / saveStrict`；模型与网关弹层新增「严格知识模式（实验性）」checkbox（默认关，切换立即保存 + toast；说明成本约 1 次旁白 + 每角色 1 次 + 场记 1 次，全局开关不随 `.lspkg` 导出）。真实 UI 实测（OpenKudo 1214，清库，沉浸 + 我的角色雷伊）：设置勾选 → toast + API `{enabled:true}`；真实回合 123 秒 → Turn 03 仅主演出 3 条旁白 / 动作 + 米拉 / 塞拉斯各一条对白（无雷伊对白），`manifest.strictKnowledge=true`、`strictCalls=2`、`strictCharacters=[mira spoke, sela spoke]`、`usage.stage=1948 / strict=1829 / scribe=2130` tokens；刷新 UI 后 Turn 03 `.dialogue .name` = [米拉, 塞拉斯]；取消勾选 → toast + API false；控制台 0 错误；`tests/m3-strict.test.mts`，全量测试通过；详见 [DESIGN.md §19.11](docs/DESIGN.md)。
- **M3 生态 · 连续自动演出（已完成）**：服务端 `POST /api/scripts/:id/auto-run`（SSE：start `{runId,maxTurns,stopOnGoal}` / stage-preview `{index,maxTurns,preview}` / phase `{index,maxTurns,phase: stage|strict|scribe|wrap-hint}` / turn `{index,maxTurns,status,turn,diff}` / stop `{reason,turnsRun,goalHint?,error?}`）：校验场次存在（404）且未结束（400），maxTurns 默认 3、必须 1–5 整数，stopOnGoal 默认 true；循环用导演指令「自动演出（第 i/M 回合）：延续当前情境…不要替玩家角色做决定或发言。」、speaker=director，调用 `TurnRunner.runTurn`（每回合照常走严格知识模式 / 我的视角 / 场记 / 事件 / 记忆压缩）；硬停止：达到 maxTurns（reason max；先判断上限，最后一回合不再调用 `askWrapHint`）、非最后一回合的 `askWrapHint` 返回 ready（reason goal，带 goalHint，不自动结束本场；评估期间发 phase `wrap-hint`）、用户停止（`POST /api/scripts/:id/auto-run/stop` `{runId}` 标记 cancelled → 下一回合前 aborted，未知 runId 404）、回合 status != ok（reason error，落库失败回合）、本场结束 / 删除（scene-done / error）、连接断开（协作式 stop）。`autoRuns` 为进程内存 runId 表（每回合后清理）；停止为协作式，当前进行中的回合可能完成并写入历史，但不再发起下一回合。`api.postAutoRun` / `api.stopAutoRun`；`App.tsx` 的 `AutoRunNotice`（右上角固定非模态通知）：输入区「自动演出」按钮（busy / 已结束禁用）→ 设置最大回合 1–5（默认 3）与「可收尾建议返回可收尾时停止」（默认开）→ 运行中显示第 n/max 回合、已完成数、运行 ID，通知底部仅「停止自动演出」（运行中不显示关闭按钮）；自动演出中主演出的流式草稿通过 stage-preview 实时显示在舞台回合流与通知框内（仅展示；整段校验通过并写入历史后由 turn 事件 / 快照替换为正式回合），phase 显示当前阶段（主演出 / 严格角色 / 场记校验 / 收尾评估）与阶段已等待秒数；每回合 turn 事件刷新舞台；进入舞台 / 切场次 / 切分支 / 重新进入剧本时在快照渲染后即时滚到最新回合，用户向上翻阅历史时不抢滚动，仅位于底部附近（<160px）时流式草稿与回合刷新跟随贴底；结束后显示已完成回合数与友好结束说明（已按设定的回合数完成 / 场景目标已达成，可考虑收尾 / 已按你的操作提前结束 / 本场已结束 / 本轮未能完成），goal 展示可收尾建议卡片并提示需手动结束本场；改为右上角固定非模态通知（不遮挡舞台）；结束后可关闭通知。真实 UI 实测（OpenKudo 1214，demo 沉浸 + 我的角色雷伊）：第一轮设 1 回合 / 关目标停止 → 完成后「已完成 1 回合 / 停止原因：达到最大回合数」，舞台新增 Turn 03（自动演出第 1/1 回合，status ok、10 块），turns 2→3，`s1` 仍 open；第二轮设 3 回合 / 关目标停止 → 运行中点击「停止自动演出」→ 当前第 1/3 回合完成（Turn 04，8 块，status ok）后显示「已完成 1 回合 / 停止原因：用户已停止」，turns 3→4 且等待 4 秒仍为 4（未开始第 2 回合），`s1` open；控制台 0 错误；`tests/m3-auto.test.mts`，全量测试通过；详见 [DESIGN.md §19.12](docs/DESIGN.md)。
- **M3 生态 · 人工评审（已完成）**：`packages/server/src/review.ts`（固定 10 轮 `REVIEW_FIXED_TURNS`：7 条导演指令 + 3 条雷伊玩家行动，全部 view=player；`collectReviewTurn`、`reviewChecks` 确定性检查——状态 / 非法块 / 死亡或失踪 / 不在场 / 替玩家发言 / 角色说出自己不知道且未公开的事实（初始 knows / 事实表逐字匹配，公开后不误报）/ 旁白提前揭示玩家未知事实 / 未公开线索备注 / 重复句 / 格式残留 / 空回合 / 长度异常 / 重放不一致；`renderReviewMarkdown` 报告）。`llm.ts` 新增 `ReviewRequest / ReviewResponse`、`buildReviewPrompt`、`parseReviewResult` 与 `performReview`（OpenAI 适配器用 summaryModel temp 0.2；脚本化适配器确定性返回；容错 JSON、分数截断、缺 verdict 按分数推导）。`scripts/m3-review.mts`：内存库 `createScript(demoInput())` 0 回合 → 临时服务 → immersive + 雷伊 → 固定 10 轮 → `verifyReplay` → 确定性检查 → LLM 辅助评审 → 写 `docs/audit/m3-review-YYYYMMDD.md`（`--out` 可指定；不动磁盘 DB、不留服务）。真实运行（OpenKudo 1214）：10/10 回合 ok（块数 6/7/6/8/9/8/11/12/13/13、字数 354–810/回合、41–94 秒/轮，总计约 12 分钟），写入 10 回合；重放一致；确定性 一致性 0 / 知识泄露 0 / 文风 0；统计 93 块、旁白 2116 / 动作 1091 / 对白 1471 字、平均 468 字/回合、对白占比 31%。LLM 辅助评审 `warn`（88 / 80 / 80）；人工复核 **通过（WARN，非阻断）**：米拉提账本源于 Turn 09 固定输入要求（非越界）、括号格式为报告 `renderBlocks()` 展示包装假阳性；真实问题为动作 / 比喻重复与轻微调度 / 旁白补设定，记录为后续打磨项。报告：`docs/audit/m3-review-20261230.md`；`tests/m3-review.test.mts`，全量测试通过；详见 [DESIGN.md §19.13](docs/DESIGN.md)。
**当前状态**：M1–M4、工坊两章弧光、外部 Agent 写剧本、统一设置与偏好持久化、性能规划 PERF-1～7 均已完成（PERF-4 仅余 `max_tokens` / `reasoning` 效果验证与网关支持时的前缀缓存观察等可选验证）；当前无排期内必做项；仍后置：防技术型剧透（产品稳定后再评估，不是明确不做）与桌面壳 / 原生多供应商 / 向量检索 / 语音图像地图 / 联机等原有后置，详见 [ROADMAP.md](ROADMAP.md)。

## 运行

要求 Node ≥ 22.18（本机实测 26.15，直接运行 `.ts`，无需转译；仅用可擦除 TS 语法，不用参数属性/枚举）。

```bash
npm install          # 装 server/engine 类型依赖与 web（React + Vite）依赖
npm test             # engine + server + HTTP API 全部 node:test（含迁移测试）
npm run typecheck    # tsc --noEmit（packages、tests、scripts 全仓类型检查）
npm run accept:m0    # 20 轮假模型验收，写出 data/m0-acceptance.db 并打印摘要
npm run build:web    # 构建 packages/web/dist（server 托管）
npm start            # 启动 http://127.0.0.1:4173（首次自动种子演示剧本；读取 .env.local）
npm run dev:web      # 开发时 Vite dev（5173，/api 代理到 4173，需另开 npm start）
npm run audit:source -- <SillyTavern 仓库路径>   # 来源重合审计（只读外部仓库，有命中退出码 1）
```

> **Windows 一键启动**：双击仓库根目录的 [start.bat](start.bat)（或命令行运行 `start.bat`）。脚本会检查 Node.js ≥ 22.18、缺依赖时执行 `npm install`、缺 `packages/web/dist` 时执行 `npm run build:web`，然后启动服务并等 `/api/health` 就绪后自动打开浏览器；按 `Ctrl+C` 停止。设置环境变量 `LIVING_STAGE_NO_BROWSER=1` 可跳过自动打开浏览器，`PORT` 可改端口（默认 4173）。

> 模型网关：复制 `.env.example` 为 `.env.local` 填 `MAGPIE_BASE_URL` / `MAGPIE_API_KEY`（已 gitignore，不要把密钥写进文档或提交）；界面顶栏齿轮也可临时覆盖网关、三档模型并测试连接（API key 仅当前进程内有效、不落库，持久请写入 `.env.local`/环境变量）。


## 数据模型要点

| 概念 | 说明 |
| --- | --- |
| 剧本 / 章 / 场 | 静态结构；场记录地点、时间、氛围、目的、在场角色、进入/退出条件 |
| 角色状态卡 | `aliveStatus`（alive/injured/unconscious/dead/missing）、位置、情绪、目标、状态、物品、关系、已知事实 id |
| 人物表 | 层级（主演/常驻/章节人物/场次人物）+ 生命周期（planned/active/archived，归档≠死亡）+ 别名/目的/关联线索；群像（非角色）只作场次卡一行；详见 DESIGN §4.1 |
| 设定 LoreEntry | 静态资料，默认不常驻，按场次/角色/关键词检索注入，受 `lore` 预算上限约束 |
| 事件 Event | 只追加；所有动态状态是事件流在某序号的投影；回放等于投影有测试钉住 |
| 回合 Turn | 输入、说者、舞台块（旁白/对白/舞台说明）、本轮上下文 manifest |

死亡、受伤、移动都是状态字段和事件，不是正文里的一句话，因此压缩上下文不会丢。

## 单轮流水线与失败模式

1. 上下文编译器按预算组装（默认总 3500 token：必带四段 ≤1620，其余按 `recent`/`summary`/`lore` 上限分配；必带 1/2 段超分项上限时按上限截断并记 `dropped`，不整段删）。
2. 主演出调用产出舞台块，**不直接改状态**。
3. 场记独立调用，只输出结构化操作；每条须带 `evidence`（须在本轮正文逐字出现）。
4. 确定性校验：未知 id/地点/事实、非法枚举、死者/不在场、关系跳变（单轮一档）、信任变化（>20）整批拒绝；对白中的死者/不在场/未知说话者单独校验。
5. 合法才落库事件 + 投影快照 + diff；被拒/调用失败回合保留正文、不写状态、错误回显在回合记录里。

## 目录

```
packages/engine/src/    types.ts state.ts validate.ts context.ts index.ts
packages/server/src/    db.ts repo.ts llm.ts engine.ts settings.ts persona.ts demo.ts server.ts index.ts package.ts adventure.ts turn-edit.ts summaries.ts director.ts cards.ts strict.ts review.ts
packages/web/src/       main.tsx App.tsx manage.tsx director-panel.tsx card-files.ts polish.ts i18n.ts i18n-en.ts api.ts view.ts atmosphere.ts ambient.ts types.ts sprite.ts styles.css（React + Vite）
packages/web/           index.html vite.config.ts dist/（构建产物，不入库）
design/prototype/        M1 UI 原型（index.html）与截图（shots/）
design-system/           ui-ux-pro-max 生成的设计系统
docs/                   设计文档 DESIGN.md、UI 词表 i18n-glossary.md、audit/ 审计记录（含 m3-review-20261230.md）；scripts/m3-review.mts 人工评审脚本
ROADMAP.md              路线图（M1–M4 与验收）
AGENTS.md               项目规矩（版权红线 / 技术约束 / 验证命令）
scripts/audit-source.mts  来源重合审计
tests/                  多个 *.test.mts（engine / server / HTTP 与各里程碑集成测试）
scripts/m0-acceptance.mts
```

## 下一步（M4）

- M2 已完成；M3 建议 1（我的视角 / 导演视角）、建议 2（第二人称叙述 +「你的」状态变化）、建议 3（每轮「轮到你了」+ 可点选行动）、建议 4/5（用户 persona 与内心独白）、建议 7（章末第一人称回顾）、建议 10（场景氛围层）已完成——沉浸感与玩家视角建议 1–10 全部完成；
- **M4 剧本工坊已完成**（2026-12-30 MVP +「两章 · 完整弧光」）：[设计文档](docs/M4-WORKSHOP.md)、[两章弧光规划](docs/M4-WORKSHOP-ARC.md)（五步流程 / 公开引子与隐藏真相隔离 / `playable` 约束 / 两章 4–6 场完整弧光与终局真相）；实现：`packages/engine/src/workshop.ts`、`packages/server/src/workshop.ts`、`packages/web/src/workshop.tsx`、`tests/m4-workshop.test.mts`、`tests/m4-workshop-arc.test.mts`；首页「新建剧本 → AI 剧本工坊」进入；未确认前不写库，抽卡公开区 + 隐藏区分离，我的角色仅可从 playable 选择，发布为事务，`.lspkg` 保留 `source / tags / workshop`。设计图仍见 `design/prototype/m4-workshop.html` 与截图。
- **外部 Agent 写剧本已完成**（2026-12-31，见 [ROADMAP.md](ROADMAP.md)「追加：外部 Agent 写剧本」与 [docs/AUTHORING.md](docs/AUTHORING.md)）：通用 Agent 按 Authoring Draft v1 契约写 JSON → 纯校验 / 预览 / 导入；提供 Skill、零依赖 stdio MCP server、CLI 与内嵌 `POST /mcp` Streamable HTTP 端点；支持图片资产、更新 / 删除导入剧本（需确认）与 `npm run author:install` 一键安装（opencode / claude / cursor / dsh / magpie）。
- **统一设置与偏好持久化已完成**（2026-12-31）：首页 / 舞台 / 工坊顶栏只保留一个「设置」按钮，四个 Tab 集中所有设置（模型与网关含工坊生成模型、界面与舞台含主题 / 语言 / 舞台显示 / 行动建议、用户档案、外部 Agent 的 Skill + MCP 配置状态与安装）；界面 / 工坊偏好持久在服务端 SQLite `ui_preferences`（跨浏览器共享，旧 localStorage 自动迁移并作本机缓存镜像）。M3 评审记录的文风打磨项已在主演出提示词加入【演出打磨】约束（避免复读 / 舞台说明格式 / 旁白边界 / 调度连贯）。
- 仍为后置：防技术型剧透（后端按视角过滤、隐藏检查器全知内容、防泄露校验等，产品稳定后再评估，不是明确不做）+ 原有后置项。
