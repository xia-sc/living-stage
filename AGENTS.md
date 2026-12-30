# AGENTS.md — 幕间（Living Stage）项目规矩

本项目是一个独立本地的 AI 互动叙事软件（工作名「幕间」）。先读 `docs/DESIGN.md`（设计方案）、`ROADMAP.md`（路线图）与 `README.md`（当前状态）。本文件只保留「不知道就会改坏」的规矩。

**命名**：顶层单位叫**剧本（Script）**——章、场、角色、地点、设定、线索、事实、回合与事件都是同一本剧本的组成部分。界面/文档用「剧本」，代码/数据库用 `Script` / `scripts` / `scriptId` / `script_id`；旧称 作品 / Work / `works` / `work_id` 已废弃，不要再引入。引用 ST 的「角色卡」时只表示 CCv3 导入来源，不代表本项目的单位。

**人物表（dramatis personae）**：角色分四级——主演 `lead` / 常驻 `recurring` / 章节人物 `arc` / 场次人物 `bit`；群像 `ensemble` 不是角色，只作场次卡一行，被点名互动才具名化。`lifecycle`（planned/active/archived）与 `aliveStatus` 分开：**归档≠死亡，退场≠死亡**。模型只能引入场次人物（带正文 evidence、名字/别名唯一、每场新引入上限默认 3），不能直接提升成主演/常驻；场末模型可建议提升，用户确认；**用户可随时直接提升任意角色**，也可把未在场/归档/计划中人物**召回**到当前场（恢复最后状态）。上下文只注入在场状态卡（最多 6），未在场/归档不进每轮预算；场/章摘要必须带「人物变动」。详见 `docs/DESIGN.md` §4.1。

## 1. 版权红线（最高优先级）

SillyTavern（下称 ST）以 **AGPL-3.0** 发布。本项目**不是** ST 的插件、外壳或衍生作品，也不建立任何包含 ST 代码的衍生关系。

- **可以参考**：ST 的抽象设计理念、功能逻辑、算法思想、产品思路（例如：本地运行、数据自持；角色卡作为可迁移的角色档案；世界书按关键词/条件按需注入；群聊里多角色轮流发言；swipe/重生成/编辑的交互习惯；摘要与长期记忆的产品思路）。
- **严禁直接复用**以下会引发版权争议的内容：
  - ST 的源代码（任何文件、函数、测试、fixture；整段照抄、改个变量名或拆成多文件同样禁止）；
  - ST 的提示词、系统文案、界面文案、错误提示、示例文本；
  - ST 的图片、图标、字体、主题、示例角色卡、示例世界书、预设文件、聊天记录；
  - ST 的 README / 文档正文大段文字。
- **允许引用**：项目名（SillyTavern）、许可证名（AGPL-3.0）、公开规范名（如 CCv3 角色卡规范）、公开 API/协议名（OpenAI 兼容）。文档中需要说明其仅为事实性提及。
- **导入/兼容**：对接 ST 格式时必须依据公开规范**独立实现**；不得从 ST 仓库拷贝解析代码、常量表或测试样例。不确定某个片段是否沿用自 ST 时，宁可重写。
- **提交前检查**：改动含大段文本/逻辑时，运行 `npm run audit:source -- <SillyTavern 仓库路径>`（文本长行与 token n-gram 重合审计），确认没有新增长片段命中；在 `docs/audit/` 记录结论。命中需说明或重写。
- 新增第三方依赖时确认其许可证（不与 AGPL-3.0 冲突、不在源码里夹带来源不明素材）。

判断准则：**设计理念可学，表达形式必须自己写。** 拿不准时问：「这段文字/图片/代码是我们自己写的，还是从 ST 拷的？」后者一律不用。

## 2. 技术约束

- **版本策略（2026-12-30）**：以 1.0 为界——1.0 之前**不承诺兼容、允许一切破坏性变更**（SQLite schema / 表字段、HTTP API、类型与 `ScriptMeta` 字段、剧本包格式、前端状态都可直接改）；不要为旧库、旧包、旧导出格式或旧 API 写兼容层或迁移（现有迁移代码是历史遗留，可不维护；需要时删 `data/` 清库重新种子）。1.0 后再谈兼容与迁移。
- Node ≥ 22.18（本机实测 26.15）。源码直接运行 `.ts`/`.mts`，**只用可擦除 TS 语法**：不用 `enum`、`namespace`、构造函数参数属性（`constructor(private x)`）等需要转译的语法。
- 测试用内置 `node:test` + `node:assert/strict`，文件命名 `*.test.mts`，`npm test` 跑 `tests/*.test.mts`；不得在测试内 spawn 子进程或调真实 LLM。
- 数据库用 Node 内置 `node:sqlite`（`DatabaseSync`），不引入原生编译依赖；表结构 `SCHEMA_VERSION = 7`（v1→v3 为历史迁移；v3→v4 新增 `summaries` / `search_fts`；v4→v5 给 `branches` 加 `parent_branch_id`、给 `turns` 加 `swipes_json`；v5→v6 新增 `inner_monologues` 私密心声表；v6→v7 给 `chapters` 加 `background`、给 `scenes` 加 `background` / `ambient`、给 `characters` 加 `avatar`；用 `ensureColumn` 幂等补列属历史遗留，按版本策略可不维护）。1.0 前改表 / 列可直接破坏性变更，不必写兼容迁移；1.0 后再要求迁移与迁移测试。
- HTTP 服务在 `packages/server/src/server.ts`：原生 `node:http`，不引框架；JSON API + SSE（回合 `Accept: text/event-stream` 返回 status/result 事件）；静态托管 `packages/web/dist`（`npm run build:web` 后 `npm start`）。测试关闭 server 用 `closeAllConnections()`，避免 keep-alive 挂住。
- 模型设置 `packages/server/src/settings.ts`：优先级 stored settings > process.env > `.env.local` > 默认；接口不回显 API key，日志不记密钥；`POST /api/settings/model/test` 真实请求 `/models`。M2-3 增 `maxTokens`（`max_tokens`，≤0 不传；env `LIVING_STAGE_MAX_TOKENS`）与 `reasoning`（`reasoning_effort`：low/medium/high，否则不传；env `LIVING_STAGE_REASONING`），publicSettings 返回它们，前端设置弹层可改。
- 前端 `packages/web`：React 19 + Vite 8（`src/App.tsx` 单文件 + `api.ts`/`types.ts`/`sprite.ts`/`styles.css` 从原型提取）；界面以 `design/prototype/index.html` 定稿为准；改完必须 `npm run build:web`，否则 `npm start` 仍托管旧 dist。首页三个视图 `view: "home" | "intro" | "stage"`：启动进剧本库；卡片单击 280ms 进介绍页、双击取消定时器直接 `enterStage`；介绍 Markdown 存 `ScriptMeta.intro`，用 `marked` + `DOMPurify` 渲染（不要自己拼 HTML）；封面存 `ScriptMeta.cover`（png/jpeg/webp/gif 的 base64 data URL ≤2MB），卡片有图用 `img.cover-bg`（cover + 暗色遮罩），无图回退渐变色块。
- 回合主演出/场记失败各允许一次自动重试；场记输出必须按 schema 严格校验并带正文 evidence，校验失败不写状态事件（已测）。
- UI 以定稿原型为准：`design/prototype/index.html` + `design-system/living-stage/MASTER.md`；5 条决策（双主题默认夜幕、右栏默认收起顶栏打开、右栏三 Tab、状态变化入口只在回合上、模型设置顶栏弹层）见 `design/prototype/NOTES.md` 与 `ROADMAP.md` 决策记录。改 UI 先读这两份。
- 模型网关默认读取本机 `.env.local`（`MAGPIE_BASE_URL` / `MAGPIE_API_KEY` 等，已 gitignore），界面不回显密钥。
- 分层：`packages/engine` **纯 TS、零 IO、零环境依赖**（状态投影、校验、上下文编译、检索）；`packages/server` 负责落库、事务、LLM 适配；`packages/web`（M1）只消费引擎与 server。同一语义只写一份实现。
- 状态变更必须走 `Repo.appendEvent` / `TurnRunner` 同一事务入口，事件**只追加**；回退/撤销写成新的 system 事件，不删历史；分支互不影响。
- 动态状态的唯一真源是事件流投影（`replay`）。改状态字段时必须同时改 `types.ts`、`state.ts`（`applyOne`/`diffOperations`）、`validate.ts`、`repo.ts`（`rollback` 差异）并补测试。
- 上下文编译器必须保证：必带 1–4 段（规则、场次卡、状态卡、未结线索）永不裁；超限从低优先级（设定检索 → 最旧原文 → 摘要）开始砍，并写入 `manifest.dropped`。
- 校验失败/模型调用失败：回合正文可保留，**不得写状态事件**，错误回显在回合记录，不静默吞。
- 日志只记结构（id、错误码、耗时），不记正文与密钥；网关密钥走 `.env.local`/环境变量，不入库、不进日志。

## 3. 验证命令

```bash
npm install          # 仅 typescript / @types/node
npm test             # engine + server 全部单测/集成测试
npm run typecheck    # tsc --noEmit
npm run accept:m0    # 20 轮假模型 M0 验收（写 data/m0-acceptance.db）
npm run audit:source -- E:\git\SillyTavern   # ST 来源重合审计（只读外部仓库）
```

- 改代码后至少跑 `npm test` 与 `npm run typecheck`。
- 新测试文件自动被 `tests/*.test.mts` 收录。
- 每个 bug 修完加回归测试，并在 `CHANGELOG.md` 顶部记一条（现象 → 根因 → 修法）。
- `data/` 与 `node_modules/` 不入库。

## 4. 文档与记录

- 设计方案：`docs/DESIGN.md`；路线图：`ROADMAP.md`；UI 原型与决策：`design/prototype/NOTES.md`；设计系统：`design-system/living-stage/MASTER.md`；审计记录：`docs/audit/<日期>-<主题>.md`；当前状态：`README.md`。
- 文档只写会漂移的量级，不写精确计数（计数以 `npm test` 实测为准）。
- 新增「明确不做」的结论写回 `docs/DESIGN.md` 对应小节，不在多份文档重复维护。

- 收尾后的关键约束：新增/修改 op 必须同时改 `types.ts / state.ts(apply, diff, invert) / validate.ts / repo.rollback` 并补测试；当前可逆操作含 `addFact/removeFact、addThread/advanceThread/removeThread、learnFact/forgetFact、move/setMood/setAliveStatus/关系/条件/目标/物品`，`introduceCharacter/addLocation` 不可逆。
- 模型引入场次人物只能在 TurnRunner 中预建人物行并限额（仅 bit/scene、name+evidence、名字/别名唯一、每场 3 人）；场末 preview/end 与重生成（仅最后回合、旧回合 replaced）都在 `server.ts`，已结束本场返回 400 且 UI 禁用导演台。
- 前端管理类弹层集中在 `packages/web/src/manage.tsx`（新增人物、场末确认、重生成、事件列表、剧本库、剧本资料编辑）；`ImportModal` 支持 CCv3 与世界书两种模式；改完 `npm run build:web`。
- 首页封面：`ScriptMeta.cover` 只接受 png/jpeg/webp/gif 的 base64 data URL（≤2MB，`server.ts` 的 `normalizeCover` 校验，空串清除）；`PATCH /api/scripts/:id` 的 `readJson` 上限 6MB；私有剧本包 `.lspkg`（ZIP）把封面存为 `assets/cover.*`（`manifest.cover` 引用，`script.json` 不内嵌）；编辑器「从剧本包读取封面…」解析本地 `.lspkg`（`manifest.cover` 或 `assets/cover.*`，≤2MB），不修改剧本包；本机图片在浏览器用 canvas 压成 JPEG（最长边 1600px）。
- 首页与剧本资料：`GET /api/scripts` 返回真实 `chapterCount/sceneCount/characterCount`；`PATCH /api/scripts/:id` 可存 `intro`（Markdown 剧本介绍）；编辑器「载入 Markdown 文件…」只读取本机文件文本填入文本域、保存后才写库（不改原文件）；`manage.tsx` 的 `.manage-row` 必须带 `data-row`（保存函数用 `closest("[data-row]")` 取行），异步读文件前先保存 `e.currentTarget` 引用（React 事件对象在 await 后失效会取到 null）。
- 我的角色（仅用户扮演）：`ScriptMeta.playerCharacterId`（空串清除；PATCH 校验角色存在）。`TurnRunner` 把解析出的 `playerId` 传给 `performStage`（`StageRequest.playerId`）、`validateStageBlocks(..., userOnly)` 与 `ScribeRequest.playerId`；`validateStageBlocks` 对 user-only 角色的 dialogue 报 `user-only-speaker`（整轮 state-rejected）；`buildStagePrompt` 必须把 playerId 从「本轮可对白角色」名单排除并写明「严禁为用户角色输出 dialogue、不得代替 ta 发言/行动/做决定」；`runtimeScriptedAdapter` 选对白角色时跳过 playerId。改说者或舞台校验时不要移除这些约束。
- M2-1 长程记忆：摘要存 `summaries`（带 from/to turn id、起止事件 seq、model、createdAt；final 同时写回 `scenes.summary` / `chapters.summary` 并进 FTS；memory 仅存表与上下文，不进 FTS）。摘要走 `summaryModel`：新增 LLM 调用必须实现 `LLMAdapter.performSummary?`（OpenAI 适配器真正调用；脚本化 / 运行时适配器给确定性文本）；`POST /scenes/:id/end` 自动摘要失败只回传 `summaryErrors` 不阻断本场结束；`POST /scenes/:id/summary` 与 `/chapters/:id/summary` 重生成；快照 / 导出通过 `summaryMeta` 带来源。FTS：`search_fts` 的 `grams` 由 `buildSearchGrams` 生成（CJK 单字 + 二元组、拉丁整词）；所有设定增改删（`createScript` / `addLoreEntries` / `updateLoreEntry` / `deleteLoreEntry`）和摘要保存 / 删除必须同步 upsert / delete；查询用 `buildFtsQuery` + bm25；`TurnRunner` 用 `searchLoreByFts` + constant 兜底，失败回退 `retrieveLore`。自动压缩窗口：`RECENT_KEEP = 8`、`UNCOVERED_LIMIT = 12`，未覆盖回合超过上限时增量生成 scene memory 摘要（失败回退旧裁剪，不影响本轮）；状态卡与事件流永不压缩。改这些时同步 `tests/m2-memory.test.mts`。
- M2-2 分支 / 回放 / 回合编辑：API 客户端用 `setActiveBranch` + `X-Branch-Id` 统一指定分支；服务端所有 `/api/scripts/:id/*` 用 `branchForRequest`（头 > `?branch` > 主线）解析分支，分支操作必须传 `branchId`（runTurn / applyUserOps / summaries / rollback / events / snapshot / export 等），不要回退成 `getMainBranch`。分支只隔离事件 / 状态 / 回合；章节 / 场次 / 人物表元数据 / 场次结束状态仍剧本级共享；`createBranch` 的基线是源分支 `fromSeq` 状态投影，不复制回合 / 事件。回合编辑：`PATCH /turns/:id` 只改 `blocks_json`（先 `normalizeEditedBlocks` + `validateStageBlocks(stateBeforeTurn)` 校验，含 userOnly）；`recompute` 仅最新回合且本场未结束，必须先校验 blocks + 场记 ops，全部通过后才 `rollback` 旧事件并 `appendEvent` 新事件 + 更新 stateResult，失败不得先改状态。swipe 存在 `turns.swipes_json`，生成复用原 `manifest.systemText` 并加备选指令、校验后只存不改正文 / 状态；apply 交换 blocks 与 swipes。改这些同步 `tests/m2-branch-edit.test.mts`。
- M2-3 流式与成本：OpenAI 适配器的 `performStage(req, onToken?)` 有 `onToken` 时走 `callChatStream`（SSE delta，容忍行跨 chunk；非 SSE 响应回退 JSON），无回调仍 `callChat`；所有 chat 调用用 `buildChatBody`（含 max_tokens / reasoning_effort 条件字段）。`TurnRunner` 累积原始分片后通过 `extractStagePreview(raw, characterNames)` 产生可读草稿并调用 `onStagePreview`；它只是展示，**绝不能把草稿写入回合 / 事件 / 状态**，最终仍用整段 raw 解析 + `validateStageBlocks` / `validateOperations`。SSE `/turns` 先发 `stage-preview`（仅在预览变化时）与 `status`（stage → scribe），最后 `result`；前端 `postTurnStream(..., onStagePreview?)` 处理该事件，`App` 只在 `busy && stagePreview` 时渲染 `.stage-stream`，finally 清空。usage（`promptTokens/completionTokens/totalTokens`）写入回合 `manifest.usage.stage / .scribe`（供应商返回才有）。改这些同步 `tests/m2-stream.test.mts`。
- M2-4 剧本类型 / 私有剧本包 / 冒险书：`ScriptMeta.mode`（director 缺省 / immersive；PATCH 校验，列表 / 快照 / 包 manifest 携带）只作类型元数据与剧本库标签 / 筛选，沉浸的视角过滤与体验软锁属 M3，别把 mode 当成已接入校验 / 上下文。`.lspkg`（fflate ZIP；旧 `.script.json` 不再导出 / 不支持导入）：`manifest.json`（format `living-stage-package`、version 1、mode、cover、files sha256）+ 14 个 JSON + `assets/cover.*`；`package.ts` 导出整本（全部分支 / 事件 / 回合 / 摘要），导入（`POST /api/scripts/import/package`，原始字节 ≤32MB）校验 ZIP / manifest / 版本 / 逐文件哈希 / 封面并**始终新建 scriptId**（不覆盖 / 合并），事件按全库自增 `events.seq` 建立 seqMap 重写 fromSeq / `stateResult.eventSeq` / `diff[].seq`，按分支 baseState 重放 `state_snapshots`，重建摘要 / 事实 / 线索 / FTS（事务失败回滚）；`lastChangedSeq` 等序号字段导入后以映射的新 seq 为准。冒险书 `adventure.ts` 按 `X-Branch-Id` 当前分支生成 Markdown / 自包含 HTML（所有插值转义、无 script），`GET /api/scripts/:id/adventure?format=md|html`。改这些同步 `tests/m2-package.test.mts` 并 `build:web`。
- M3-1 我的视角 / 导演视角（体验层软锁，不防技术型）：`packages/web/src/view.ts` 是唯一纯函数来源（usablePlayerId / defaultViewMode / resolvePlayerView / visibleFactsForView / visibleThreadsForView / visibleOthersForView / visibleDiffRows / relationshipsForView）；沉浸剧本 + 可用我的角色默认我的视角，导演剧本 / 无我的角色默认导演视角；`viewInitRef` 只在进入剧本首次 `loadSnapshot` 初始化（`enterStage` 重置），切分支 / 刷新不重置；顶栏 `.view-toggle` 双向 `window.confirm`（无我的角色点击只 toast 提示去资料设置）。我的视角下：事实仅 `knows`；`threads.note` 隐藏；计划中人物隐藏；他人角色卡隐藏档案 / tier / 目标 / 状况 / 携带 / 已知（只留「在场」/ 地点 / 情绪 / 对你的关系 / 「对你」）；`StateDiff.targetId` 由 `diffOperations` 对 `setRelationship` 填充；`visibleDiffRows` 只留 `characterId === playerId` 或 `kind === setRelationship && targetId === playerId`，返回的 `index` 必须是**原始 diff 下标**（撤销 / undoneOps 用原下标），`undoAll` 按全量 diff。回合 `POST /turns` 与 `/retry` body `view: "player"` → `TurnRunner.playerView` → `manifest.playerView`，`buildStagePrompt` 仅在有 `playerId` 且 `playerView` 时追加【我的视角】不主动剧透约束；**不要**按视角裁剪快照 / `buildContext` / 上下文检查器 / 事件真源（不防技术型剧透，后置）；swipe / 重算 / 编辑属导演操作，未接 view。改这些同步 `tests/m3-view.test.mts` 并 `build:web`。
- M3-2 第二人称 /「你的」状态变化：`buildStagePrompt` 的第二人称规则只在 `player && req.speaker === player.id` 时追加（导演 / 旁白 / 其他角色不加；与 `playerView` 独立、可同时出现）；仍不得代 ta 行动 / 决定 / 写台词；`TurnRunner` 的 manifest 记 `secondPerson: !!playerId && input.speaker === playerId`。`view.ts` 的 `prioritizeDiffRows` 只排序不改 `index`（撤销必须仍用原始 diff 下标）；`relationshipDiffParts` 依赖 `StateDiff.targetId`（缺 targetId 的旧数据返回 null，退回通用关系展示）；diff 面板 `who` 对 `characterId === playerId` 用「你」，关系文案为 `对{你/对方}的信任（beforeStance → afterStance）` + 数值 before → after。改这些同步 `tests/m3-second-person.test.mts`。
- M3-3 每轮行动建议：独立接口 `POST /api/scripts/:id/suggestions`（body `sceneId` / `turnId?`；`api.suggestions` 自动带 `X-Branch-Id`）。必须基于运行分支最新回合且属于该场（409）、我的角色已设（400）、场未结束；只用玩家可知信息（`knows` 事实 / 线索标题，不含 note / 他人状态 / 未公开真相）构建 `buildSuggestionPrompt`；`parseSuggestionOptions` 仅接受 2–3 条（text ≤80、cost ≤60）；OpenAI 用 `summaryModel` 档位；`performSuggestions?` 是适配器可选方法（缺 → 501）。**建议接口绝不能写库或改回合 / 事件 / 事实**，失败 502。前端仅在 `submitTurn` 成功后异步请求（前置条件 `suggestionsOn && myCharacter && playerInCast && !sceneDone`；`suggestionSeq` 丢弃过期响应；`resetSuggestions` 在进入 / 回首页 / 切分支 / 切角色 / 提交开始时清）；`submitTurn(opts?: { text?, speaker? })` 供建议「填入 / 直接发送」复用，发送建议时 speaker 必须是 `playerId`；失败前端静默不显示、不得影响已落库正回合；「行动建议」开关存 `localStorage["lsp-suggestions"]`（默认开），关闭或无建议时区块不渲染（行为如原样）。改这些同步 `tests/m3-suggestions.test.mts` 并 `build:web`。
- M3-4/5 用户 persona 与内心独白：persona 存 settings key `persona`（全局、跨剧本；`getPersona/savePersona` 合并式保存并截长；不设置 / 空档案时上下文完全不变）；`buildContext` 的 `personaLineForContext` 只在 `budget.rules` 剩余内注入（超预算记 dropped，不挤占既有规则）；`GET/PUT /api/settings/persona`；`.lspkg` 的 `persona.json` 只由 `exportScriptPackage(..., { includePersona: true })`（`/export?includePersona=1`）且 persona 非空时写入（哈希进 manifest）；导入带 `persona.json` 的包会写本机 settings persona 并返回 `personaImported`，默认包不碰本机档案；前端「导出携带」存 `localStorage["lsp-package-persona"]`。内心独白在 schema v6 的 `inner_monologues`（script / branch / scene / character / text / created_at）：GET 无我的角色返回空、只按当前分支 + 当前 `playerCharacterId` 过滤（切换我的角色后旧角色不可见）；POST 需有效我的角色 + 未结束场 + 非空 ≤1000；DELETE 校验同一角色 / 分支，非本人返回 404；**保存 / 删除心声绝不写回合 / 事件 / 状态**；`TurnRunner` 只在 `playerId && input.playerView === true` 时取当前场最近 3 条心声拼入 `systemText` 的私密【你的心声（仅你可见，其他角色不可知）】并记 `manifest.privateNoteCount` —— **不得进入公开 blocks / 输入 / stateResult / 事件**，非我的视角不读取；前端心声模式仅我的角色可用、右栏「心声」Tab 仅 `isPlayerView && myCharacter` 加载 / 显示（导演视角自动收回角色 Tab），删除即时更新；建议选项 / 提交行动时把输入模式切回 act。改这些同步 `tests/m3-persona-monologue.test.mts` 并 `build:web`。
- M3-7 章末第一人称回顾：复用 summaries 表、不改 schema，`kind = "recap:<playerId>"`（按我的角色），scope chapter / scene，refId 仍为章 / 场 id；`SummaryMeta.kind` 是 string，`saveSummary` / `getSummaryMeta` 的 kind 放宽但**只有 kind === "final" 才写回 scenes/chapters.summary 并进 FTS**（recap 不进 FTS、不影响 M2 摘要）；`Repo.getRecap(scriptId, playerId, scope, refId)`。`generateSceneRecap` 要求 scene.state === "done"，`generateChapterRecap` 要求 chapter.state === "done" 或本章所有场次 done，且 playerCharacterId 有效；素材只用当前分支公开回合正文（renderTurnText + clipForSummary）+ 玩家可知信息（`knows` 事实内容、未结线索标题、自己的目标 / 携带 / 关系），**绝不能注入未公开事实 / 线索 note / 他人状态档案 / 第三方 M2 摘要**；`buildSummaryPrompt(kind:"recap")` 要求第二人称「你」、非中立第三方摘要、不泄漏未给出隐藏事实；来源区间用 `rangeOfTurns` 与 M2 final 摘要同源。HTTP：POST/PATCH `/scenes/:id/recap`、`/chapters/:id/recap`（未结束 / 无我的角色 → 400；未生成 / 非当前角色的回顾 → 404；编辑空 / >1800 → 400；PATCH 保留原来源区间与 model）。`buildSnapshot` 按当前 `playerCharacterId` 给 chapters / scenes 附 `recap / recapMeta`（无角色或非本人角色为 null）。前端编辑器 `.recap-block`（生成 / 重生成 / 保存；textarea 用 `key` 绑定回顾文本刷新）；舞台 `.chapter-recap` 只在 `isPlayerView && myCharacter` 显示。不自动生成，不阻断结束本场。改这些同步 `tests/m3-recap.test.mts` 并 `build:web`。
- M3-10 场景氛围层：schema v7 的 `chapters.background`、`scenes.background` / `scenes.ambient`、`characters.avatar`（Repo 映射 / update* 接受，快照与 `.lspkg` 导出 / 导入 INSERT 同步保留）；PATCH 校验用 `normalizeCover`（png/jpeg/webp/gif base64 ≤2MB；空串清除）与 `BACKGROUND_PRESET_RE`（`preset:<id>`），`ambient` 仅 `"" | fog | rain | drone`（非法 400）。`packages/web/src/atmosphere.ts` 是内置背景（本地 SVG data URL，无外链）+ 环境音预设唯一来源，`backgroundImageFor` 对空 / 未知 / 外链返回空串（无素材保持现样式）。`packages/web/src/ambient.ts` 只用 WebAudio 本地合成环境音（无外链、无上传 BGM、默认 `ambientOn=false`、必须用户点击 `toggleAmbient` 启动；`enterStage/goHome` 停止并置 false；切场 / 环境音变化时若已开启由 `ambientSceneKeyRef` 切换音色；`stop()` 渐隐关闭）。舞台 `.stage-head.has-bg` 用 `linear-gradient(...), url(...)`，`.scene-transition` 在进入 / 切场次时由 `sceneTransition` 触发（章 / 场 / 地点·时间，优先章幕背景，1.6s 动画，`prefers-reduced-motion` 隐藏）；头像只在在场 chip / 对白 / 角色卡显示（无则首字）；编辑器「人物」Tab 上传 / 移除头像 + 章 / 场行 `.atmo-field` 预设 / 上传 / 移除背景与场环境音下拉（复用 `fileToCover` 压缩 JPEG；`api.updateCharacter` 已加）；移动端 `@media (max-width:720px)` 保证不溢出。**不要**引入任何外链图片 / 音频，也不要把环境音默认开启或自动播放。改这些同步 `tests/m3-atmosphere.test.mts` 并 `build:web`。
