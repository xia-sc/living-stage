# AGENTS.md — 幕间（Living Stage）项目规矩

本项目是一个独立本地的 AI 互动叙事软件（工作名「幕间」）。先读 `README.md`（当前状态）。本文件只保留「不知道就会改坏」的规矩。

**命名**：顶层单位叫**剧本（Script）**——章、场、角色、地点、设定、线索、事实、回合与事件都是同一本剧本的组成部分。界面/文档用「剧本」，代码/数据库用 `Script` / `scripts` / `scriptId` / `script_id`；旧称 作品 / Work / `works` / `work_id` 已废弃，不要再引入。引用 ST 的「角色卡」时只表示 CCv3 导入来源，不代表本项目的单位。

**人物表（dramatis personae）**：角色分四级——主演 `lead` / 常驻 `recurring` / 章节人物 `arc` / 场次人物 `bit`；群像 `ensemble` 不是角色，只作场次卡一行，被点名互动才具名化。`lifecycle`（planned/active/archived）与 `aliveStatus` 分开：**归档≠死亡，退场≠死亡**。模型只能引入场次人物（带正文 evidence、名字/别名唯一、每场新引入上限默认 3），不能直接提升成主演/常驻；场末模型可建议提升，用户确认；**用户可随时直接提升任意角色**，也可把未在场/归档/计划中人物**召回**到当前场（恢复最后状态）。上下文只注入在场状态卡（最多 6），未在场/归档不进每轮预算；场/章摘要必须带「人物变动」。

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
- **提交前检查**：改动含大段文本/逻辑时，运行 `npm run audit:source -- <SillyTavern 仓库路径>`（文本长行与 token n-gram 重合审计），确认没有新增长片段命中并记录结论。命中需说明或重写。
- 新增第三方依赖时确认其许可证（不与 AGPL-3.0 冲突、不在源码里夹带来源不明素材）。

判断准则：**设计理念可学，表达形式必须自己写。** 拿不准时问：「这段文字/图片/代码是我们自己写的，还是从 ST 拷的？」后者一律不用。

## 2. 技术约束

- **版本策略（2026-12-30）**：以 1.0 为界——1.0 之前**不承诺兼容、允许一切破坏性变更**（SQLite schema / 表字段、HTTP API、类型与 `ScriptMeta` 字段、剧本包格式、前端状态都可直接改）；不要为旧库、旧包、旧导出格式或旧 API 写兼容层或迁移（现有迁移代码是历史遗留，可不维护；需要时删 `data/` 清库重新种子）。1.0 后再谈兼容与迁移。
- Node ≥ 22.18（本机实测 26.15）。源码直接运行 `.ts`/`.mts`，**只用可擦除 TS 语法**：不用 `enum`、`namespace`、构造函数参数属性（`constructor(private x)`）等需要转译的语法。
- 测试用内置 `node:test` + `node:assert/strict`，文件命名 `*.test.mts`，`npm test` 跑 `tests/*.test.mts`；不得在测试内 spawn 子进程或调真实 LLM。
- 数据库用 Node 内置 `node:sqlite`（`DatabaseSync`），不引入原生编译依赖；表结构 `SCHEMA_VERSION = 8`（v1→v3 为历史迁移；v3→v4 新增 `summaries` / `search_fts`；v4→v5 给 `branches` 加 `parent_branch_id`、给 `turns` 加 `swipes_json`；v5→v6 新增 `inner_monologues` 私密心声表；v6→v7 给 `chapters` 加 `background`、给 `scenes` 加 `background` / `ambient`、给 `characters` 加 `avatar`；v7→v8 新增 `director_drafts` 草案表并给 `chapters` / `scenes` 加 `origin`（manual / generated，默认 manual）；用 `ensureColumn` 幂等补列属历史遗留，按版本策略可不维护）。1.0 前改表 / 列可直接破坏性变更，不必写兼容迁移；1.0 后再要求迁移与迁移测试。
- HTTP 服务在 `packages/server/src/server.ts`：原生 `node:http`，不引框架；JSON API + SSE（回合 `Accept: text/event-stream` 返回 status/result 事件）；静态托管 `packages/web/dist`（`npm run build:web` 后 `npm start`）。测试关闭 server 用 `closeAllConnections()`，避免 keep-alive 挂住。
- 模型设置 `packages/server/src/settings.ts`：优先级 stored settings > process.env > `.env.local` > 默认；接口不回显 API key，日志不记密钥；**API key 不写入 SQLite**（仅当前进程内 per-Repo 内存覆盖，重启后失效；持久请写入 `.env.local`/环境变量；stored settings 只保存非密钥模型字段）；`POST /api/settings/model/test` 真实请求 `/models`。M2-3 增 `maxTokens`（`max_tokens`，≤0 不传；env `LIVING_STAGE_MAX_TOKENS`）与 `reasoning`（`reasoning_effort`：low/medium/high，否则不传；env `LIVING_STAGE_REASONING`），publicSettings 返回它们，前端设置弹层可改。上下文预算 `contextBudget`（默认 3500，1500–64000；env `LIVING_STAGE_CONTEXT_BUDGET`）存 model settings v2，前端可选档位（3500/8000/16000/自定义）；`TurnRunner` 未显式传 `input.budget` 时读取设置并用 `budgetForTotal` 按比例缩放分项（`maxCharacters` 固定 6），自动压缩窗口随 `recent` 预算缩放（keep 8→上限 48、limit 12→上限 72，默认 3500 保持 8/12）。
- 前端 `packages/web`：React 19 + Vite 8（`src/App.tsx` 单文件 + `api.ts`/`types.ts`/`sprite.ts`/`styles.css` 从原型提取）；界面以 `design/prototype/index.html` 定稿为准；改完必须 `npm run build:web`，否则 `npm start` 仍托管旧 dist。首页三个视图 `view: "home" | "intro" | "stage"`：启动进剧本库；卡片单击 280ms 进介绍页、双击取消定时器直接 `enterStage`；介绍 Markdown 存 `ScriptMeta.intro`，用 `marked` + `DOMPurify` 渲染（不要自己拼 HTML）；封面存 `ScriptMeta.cover`（png/jpeg/webp/gif 的 base64 data URL ≤2MB），卡片有图用 `img.cover-bg`（cover + 暗色遮罩），无图回退渐变色块。
- 回合主演出/场记失败各允许一次自动重试；场记输出必须按 schema 严格校验并带正文 evidence，校验失败不写状态事件（已测）。
- UI 以定稿原型为准：`design/prototype/index.html` + `design-system/living-stage/MASTER.md`；5 条决策（双主题默认夜幕、右栏默认收起顶栏打开、右栏三 Tab、状态变化入口只在回合上、模型设置顶栏弹层）见 `design/prototype/NOTES.md`。改 UI 先读这两份。
- 模型网关默认读取本机 `.env.local`（`BASE_URL` / `API_KEY` 等，已 gitignore），界面不回显密钥。
- 分层：`packages/engine` **纯 TS、零 IO、零环境依赖**（状态投影、校验、上下文编译、检索）；`packages/server` 负责落库、事务、LLM 适配；`packages/web`（M1）只消费引擎与 server。同一语义只写一份实现。
- 状态变更必须走 `Repo.appendEvent` / `TurnRunner` 同一事务入口，事件**只追加**；回退/撤销写成新的 system 事件，不删历史；分支互不影响。Authoring Skill 版本号写在 `skills/living-stage-author/SKILL.md` frontmatter `version`，与 `packages/mcp/src/version.ts` 的 `AUTHORING_SKILL_VERSION` 保持一致（mx-authoring 测试校验）；更新 Skill 必须同步 `skills/living-stage-author/CHANGELOG.md` 的版本与迁移说明；安装器 / 设置 → 外部 Agent 通过 `parseSkillVersion` 对比已安装与最新版本并提示旧版（「需更新」），`install.ts` 返回 `skillVersion` 与每客户端 `version / latestVersion`。外部 Agent 的 Authoring Draft v1 可选顶层 `opening[]` 是第一场作者开场（narration/action/dialogue，对白角色须在第一场 cast 且非 playerCharacterRef）；导入时写为第一场第一回合（`manifest.opening=true, authoredOpening=true`，带初始上下文，无事件），更新导入剧本时作者开场回合随草案重建，不计入「已有真实回合」限制；`openingBlocks` 随导入结果返回；`get_script` 返回 `canUpdateImportedScript` / `realTurnsCount` / `authoredOpeningTurns` / `updateBlockedReason`，更新限制是「无真实游玩回合 / 事件 / 额外分支」，作者开场回合不算真实回合。
- 动态状态的唯一真源是事件流投影（`replay`）。改状态字段时必须同时改 `types.ts`、`state.ts`（`applyOne`/`diffOperations`）、`validate.ts`、`repo.ts`（`rollback` 差异）并补测试。
- 上下文编译器必须保证：必带 1–4 段（规则、场次卡、状态卡、未结线索）永不整段裁；其中必带 1/2 段（规则、场次卡）超分项上限时按上限截断并记入 `manifest.dropped`；超限从低优先级（设定检索 → 最旧原文 → 摘要）开始砍，并写入 `manifest.dropped`。
- 校验失败/模型调用失败：回合正文可保留，**不得写状态事件**，错误回显在回合记录，不静默吞。
- 日志只记结构（id、错误码、耗时），不记正文与密钥；网关密钥走 `.env.local`/环境变量，或界面本次进程内临时覆盖（仅内存、不写 SQLite、重启失效），不入库、不进日志。结构化 JSONL 运行日志由 `packages/server/src/logger.ts` 写 `data/logs/living-stage-YYYY-MM-DD.jsonl`（`data/*` / `data/logs/` 已 gitignore；`LIVING_STAGE_LOG=0|off` 关闭、`LIVING_STAGE_LOG_DIR` 可改目录；startServer 默认启用）；只记事件名、task、provider/model、token 用量（含 `cachedTokens` / `cacheWriteTokens` / `cacheHitRatio`）、耗时与 errorKind，严禁写入提示词、正文、用户输入或密钥。提示词前缀缓存布局：上下文段顺序固定为按变化频率 `rules → scene → threads → lore → summary → states → recent`，主演出/严格单人提示的稳定指令在前、上下文在后、随说者变化的第二人称规则最后；改顺序需同步 `tests/cache-stats.test.mts`。
- 本地 HTTP 安全边界：默认 JSON 请求体上限 8MB（传图端点按需放宽，`.lspkg` 原始字节上限 32MB）；校验 `Host`（仅 `127.0.0.1` / `localhost`）与写请求的同源 `Origin`/`Referer`/`Sec-Fetch-Site`，写请求要求 `Content-Type: application/json`（带浏览器上下文标记的请求即使无 body 也须显式 JSON 头；前端写请求统一带 JSON 头）；非法百分号编码与未知资源返回 400/404，不泄漏内部 SQL 错误；请求体超限返回 413 并关闭连接。
- 状态与校验补充：模型 `addFact` 不得覆盖既有事实 id（user/system 允许显式修订）；`cast` 为空时仍执行死者/在场校验；空正文 / 空舞台 / 畸形场记不落状态；撤销旧 op 若目标已被后续事件改变则报冲突（不覆盖后续值）；`recompute` / `retry` 若回合之后已有新事件则拒绝；`removeFact` 的撤销须恢复角色 `knows`；strict 模式下 swipe 逐角色隔离（不复用全知 `manifest.systemText`），`swipe/apply` 与正文编辑使用同一套舞台块校验。模型场记的额外说明字段（如 `evidence_note`、op 内多余字段）在归一化阶段丢弃（`sanitizeModelOperations`，校验器仍严格拒绝未知字段）；`evidence` 支持去空白/标点后的匹配与极小抄写误差的近似定位（4–40 字、编辑距离 ≤1，≥14 字时 ≤2），明显编造仍整批拒绝。

## 3. 验证命令

```bash
npm install          # 安装根与 web 工作区依赖（typescript/@types/node + fflate + React/Vite/DOMPurify/marked 等）
npm test             # engine + server 全部单测/集成测试
npm run typecheck    # tsc --noEmit
npm run accept:m0    # 20 轮假模型 M0 验收（写 data/m0-acceptance.db）
npm run audit:source -- <SillyTavern 仓库路径>   # ST 来源重合审计（只读外部仓库；扫描 public/scripts、public/locales、public/css、public/lib、src、default、tests）
```

- 改代码后至少跑 `npm test` 与 `npm run typecheck`。
- 新测试文件自动被 `tests/*.test.mts` 收录。
- 每个 bug 修完加回归测试，并在 `CHANGELOG.md` 顶部记一条（现象 → 根因 → 修法）。
- `data/` 与 `node_modules/` 不入库。
