# 审计修复记录（2026-12-30）

对应审计报告：`docs/audit/2026-12-30-code-audit.md`。本次按“全部修复”执行：P0/P1/P2 与可执行 P3 均已处理并补回归测试；行为决策同步写入 `AGENTS.md`、`docs/DESIGN.md`（新增 §21 及 §18 相关修正）、`README.md`、`ROADMAP.md` 与 `CHANGELOG.md`。

## 验证结果（2026-12-30 最终工作树）

| 验证 | 结果 |
| --- | --- |
| `npm test` | **125 / 125 通过**，0 fail / skip / todo |
| `npm run typecheck` | 退出码 0（已覆盖 `packages`、`tests/**/*.mts`、`scripts/**/*.mts`） |
| `npm run build:web` | 成功（dist 已更新） |
| `npm run accept:m0` | `M0 验收通过` |
| `npm run audit:source -- <ST 路径>` | 退出码 1（3 长行 + 10 n-gram 通用样板命中，逐条说明见 `docs/audit/2026-12-30-st-overlap.md`）；扫描本仓库 84 文件 / ST 870 文件（7 目录） |
| `git diff --check` | 无输出 |

新增回归测试：`tests/audit-fix-engine.test.mts`（7 项）、`tests/audit-fix-core.test.mts`（10 项）、`tests/audit-fix-io.test.mts`（8 项）、`tests/audit-fix-web.test.mts`（4 项）；并扩展 `tests/m3-i18n.test.mts`、`tests/m3-view.test.mts` 等。

## 逐项映射

### P0

| 编号 | 修复 | 回归/证据 |
| --- | --- | --- |
| P0-1 原型链污染 | 状态映射改 null-prototype 容器；新增 `isSafeId`、`getOwn`/`hasOwnKey`、`hydrateState`；校验与应用双层拒绝 `__proto__`/`constructor`/`prototype` 等保留键与未知 op；`.lspkg` 导入逐事件 `validateOperations(source=system)` 并 hydrate baseState；repo 读取快照/分支 baseState 统一 `hydrateState`；导入失败事务回滚且原型不被污染 | `audit-fix-engine` P0 两项、`audit-fix-core` ③、`audit-fix-io` ③；原有 95 项全部仍过 |

### P1

| 编号 | 修复 | 回归/证据 |
| --- | --- | --- |
| P1-1 retry 先回滚 | retry 改为两阶段：在旧回合事件前状态上准备新回合并完成校验/场记；成功才在同一事务内回滚旧事件、标记旧回合 `replaced`、写新事件/人物/cast/新回合/stateResult；失败返回 200 + 失败 status/errors，不写新回合、不改旧状态与旧回合；旧事件之后已有新事件（含 user）→ 409；前端 RegenerateModal 失败保留弹窗并展示 `errors` | `audit-fix-core` ⑤；`m1-closeout` 重生成用例；web 重生成改动 |
| P1-2 removeFact 逆操作丢 knows | `invertOperations` 的 removeFact 逆操作改为 `addFact` + 逐角色 `learnFact`（恢复事件前 knows 集合）；rollback 生成的 removeFact 同样适用 | `audit-fix-engine` P1-2 |
| P1-3 `.lspkg` 完整性绕过 | 必需文件集合必须全部以 64 位 sha256 列入 `manifest.files`；清单项必须与包内文件（除 manifest.json）一一对应，未列出/额外文件一律拒绝（含未声明 `persona.json`）；`persona.json` 仅列入且校验通过才生效；封面必须列明、校验哈希、魔数与 ≤2MB | `audit-fix-io` ① |
| P1-4 `.lspkg` 先解压后限量 | `unzipSync` 改用 `filter`：解压前按中央目录 `originalSize` 做单文件（manifest 1MB、JSON 16MB、cover 2MB）、累计 64MB、条目数上限（16）与名称白名单检查，超限/重复/未知条目在解压前拒绝 | `audit-fix-io` ② |
| P1-5 本地 HTTP 无 Host/Origin/Content-Type 校验 | Host 白名单（127.0.0.1 / localhost / ::1，可用 `LIVING_STAGE_ALLOWED_HOSTS` 追加）；写请求校验同源 Origin/Referer 与 Sec-Fetch-Site（same-origin/none）；POST/PUT/PATCH 要求 `application/json`（带 Origin/Referer/Sec-Fetch-Site 的浏览器式请求即使无 body 也须显式 JSON 头；前端所有写请求统一带 `application/json`），`import/package` 要求 octet-stream/zip；静态加 CSP/nosniff/Referrer-Policy；非法 % 编码 400 | `audit-fix-core` ①、`audit-fix-web` ④，并按集成复核收紧 bodyless 浏览器写请求 |

### P2

| 编号 | 修复 | 回归/证据 |
| --- | --- | --- |
| P2-1 校验链静默放行 | model 来源 `turnText` 为空或 evidence 非正文子串即报错；`validateStageBlocks` 拒绝空 blocks；`normalizeOperations` 对畸形形状带错误标记并经 validate 报 `invalid-operations`（同时提供 `normalizeOperationsChecked`）；OpenAI `performScribe` 把原始 parsed 交给引擎校验；空 `cast` 不再跳过在场/死者校验；模型 `addFact` 不得覆盖已有 factId（`fact-exists`），user/system 允许；recompute 先 `normalizeEditedBlocks` | `audit-fix-engine` P2-1、`audit-fix-core` ③⑥ |
| P2-2 上下文预算 | 单份 `remaining` 记账，summary 额度扣除 lore；必带 1/2 段（rules/scene）超分项上限时按上限截断并写 `manifest.dropped`（永不整段删）；totalTokens 用最终 `systemText` 估算并包含分隔符；硬下限导致不可再砍时明确记录 | `audit-fix-engine` P2-2 |
| P2-3 撤销/重算覆盖后续值 | `revertOp` 改用 `invertOperationAt`（按事件内 op 前中间状态）并检查 op 当前仍生效（被后续改变/已撤销/不可逆/无变化 → 409/400），不再覆盖新值；`rollback` 对目标已无关系生成 `removeRelationship`；`setRelationship` 原无关系 → 逆操作 `removeRelationship`（新增 op，仅 user/system，模型禁用）；recompute/retry 若回合后有新事件拒绝 409；`addFact` 覆盖时逆操作恢复旧值 | `audit-fix-engine` P2-3、`audit-fix-core` ④⑤⑥ |
| P2-4 并发竞态 | 引入 per-Repo、按 scriptId 的 `withScriptLock` 串行化 turns/retry/recompute/swipe/end/rollback/ops/characters/import 等写路径（auto-run 每回合获取同一锁）；await 后事务内二次校验；`turns` 建 `(branch_id, idx)` 唯一索引，migrate 先按顺序重排旧库重复 idx 再建索引（schema 版本仍 8）；`askWrapHint` single-flight（同 key 并发共用一次 LLM 调用），成功才计数、失败不占次数 | `audit-fix-core` ⑦、`audit-fix-io` ⑤ |
| P2-5 请求体上限与 413 | `readJson` 默认 8MB（传图/import 端点按需放宽；`.lspkg` raw 32MB）；先查 Content-Length，超限返回 413 且 `Connection: close`、响应后销毁请求，后续请求正常 | `audit-fix-core` ②、`audit-fix-io` ①（导入 32MB 原样） |
| P2-6 导入/路由字段与引用校验 | `script.json` 字段白名单与类型；characters/chapters/scenes/locations/lore/threads/facts/branches/turns/summaries 逐项校验 id 安全唯一、枚举、长度、引用归属与跨引用；avatar/background 走与 server 等价的白名单（`normalizeCover`/`normalizeBackground`/`AMBIENT_IDS`）；`ambient` 枚举；`scenes/chapters/characters/...` 的 POST/PATCH 采用白名单字段 + 枚举 + 存在性/归属校验；未知字段忽略、非法 400 | `audit-fix-io` ③、`audit-fix-core` ⑧ |
| P2-7 swipe 校验与 strict 隔离 | `swipe/apply` 复用 `validateEditedTurnBlocks`（`normalizeEditedBlocks` + `validateStageBlocks(stateBeforeTurn, userOnly)`），非法备选 400；导入 turns/swipes 结构校验；strict 模式下 swipe 走逐角色隔离生成（复用 strictCharacterCandidates + `buildStrictCharacterSystem`，不复用全知 `manifest.systemText`），主演出仅旁白/动作；strict 单人 `{blocks:[]}` 合法记 silent（`parseStageResponse(raw, allowEmpty)`） | `audit-fix-core` ⑨⑩ |
| P2-8 不可信导入内容渲染 | 服务端导入字段白名单（同上）；前端 `safeImageSrc` 统一校验 png/jpeg/webp/gif base64 data URL 且解码 ≤2MB，所有 `<img>`（封面/头像/图标/预览）接入；`backgroundImageFor` 收紧为完整白名单 + 引号包裹；`renderMarkdown` 用 DOMPurify `USE_PROFILES:{html}`、禁 `style/background/poster/srcset` 与表单/嵌入/音视频标签，hook 限制 img 仅 data 图片、a 仅 http(s)/mailto/# 且加 `rel=noopener noreferrer`；服务端 CSP `img-src 'self' data:` 等 | `audit-fix-web` ①、`audit-fix-io` ③、`audit-fix-core` ① |
| P2-9 前端异步竞态 | `api.ts` 改为 `createApiClient(getOptions)` + React Context：每次请求显式带当前分支/AbortSignal，删除模块级 `activeBranchId`；`request/postTurnStream/postAutoRun` 支持取消；`loadSnapshot` 用请求序号 + scriptId/branchId 校验并 abort 旧请求；`submitTurn`/心声/撤销/提升/召回等完成时校验当前上下文；`enterStage/goHome/selectBranch/switchScript` 中止在途请求并清 busy/stagePreview/input/error；wrapHint 绑定 scriptId+branchId+sceneId+序号；BranchReplay 预览序号防竞态 | `audit-fix-web` ④、`m3-*` 前端相关测试与 `build:web` |
| P2-10 前端交互缺陷 | EventsPanel 仅打开时按 scriptId+branchId+refreshKey 拉取并支持取消；`undoAll` 跳过已撤销、逐项 try/catch、禁用不可逆项并提示成功/失败数；RegenerateModal 传 `isPlayerView` 与 `view`、说者下拉显示姓名/我标记并补齐当前 option、失败保留弹窗显示错误；首页加载失败显示错误横幅+重试+加载态；`EndSceneModal` 展示 `summaryErrors`；`api.endScene` 类型补齐 | web 修复 + `build:web` + 前端测试 |
| P2-11 前端资源消耗 | 新增 `archive.ts` 先扫中央目录（不实际解压）、限制条目数/累计 64MB/重复名、仅解压目标单条目；`parseCharxCard` 拒绝同名重复条目、card.json 4MB/图标 2MB 上限；`coverFromPackageFile` 仅解 `manifest.json`/封面并限大小；导入弹层与首页导入读取前先查 `file.size` 32MB | `audit-fix-web` ②③ |
| P2-12 章摘要跨分支 | `generateChapterSummary` 只用当前分支可用回合正文，不再优先/回退使用剧本级 `scenes.summary`；来源区间只覆盖当前分支实际使用回合；当前分支本章无可用回合 → 400。文档同步修正 DESIGN §18.1/§21 | `audit-fix-io` ④；`m2-memory`/`m3-recap` 等通过 |
| P2-13 多步写入非原子 | `POST /characters`、`PATCH /threads`、`POST locations`/`threads`、CCv3 导入、TurnRunner 提交（人物行+事件+cast+新回合/替换）、recompute/retry、`confirmDirectorDraft` 均包入 `inTransaction`；`deleteChapter`/`deleteScene`/`deleteLoreEntry` 也改为事务；增量为 per-Db `txDepth` WeakMap（不再模块全局） | `audit-fix-core` ⑧、`audit-fix-io` ⑧；集成补丁删除事务 |
| P2-14 API key 入库矛盾 | 按 AGENTS 改为不入库：`saveModelSettings` 不再持久化 apiKey（旧 DB 中 apiKey 忽略并在下次保存时剔除），改为 per-Repo WeakMap 内存覆盖（本次进程有效，重启失效）；`publicSettings` 不回显；测试断言更新；文档/设置说明同步 | `audit-fix-core` ⑨、`server-http` ⑥；README/DESIGN §21/AGENTS |
| P2-15 类型检查与来源审计 | `tsconfig.json` include 覆盖 `tests/**/*.mts`、`scripts/**/*.mts`；原有的 31 个测试/脚本类型错误全部修掉（含 `audit-fix-core` 对 RunTurnResult.context 类型兼容）；`scripts/audit-source.mts` 扩展到 7 个 ST 目录、修隐式 any、跳过二进制/超 2MB 并统计；本次审计记录写入 `docs/audit/2026-12-30-st-overlap.md` | `npm run typecheck` 退出码 0；`npx tsc --listFilesOnly` 已纳入 tests/scripts；来源审计记录 |

### P3 与其他发现（分组）

- **前端与 i18n**：`ALIVE_LABEL`/`TIER_LABEL` 使用点 `__t`、状态变化证据/必带等 CSS `content` 中文改由 JSX + `__t` 输出、导入预览格式标签走 `__t`；`i18n-en.ts` 补 19 条英文并同步 `docs/i18n-glossary.md`（现共 1019 条，与文案一致），intro 兜底译文保留 `\n\n> `；`tests/m3-i18n.test.mts` 扩展到 JSX 文本/属性、CSS content、显示映射常量、首尾换行与空译文；AutoRunModal StrictMode `mountedRef` 修复；wrapHint/BranchReplay 竞态与未加载禁用建分支；关闭抽屉/移动端侧栏 `inert`；管理 Tab `role=tab`/`aria-controls`/方向键；Modal/Dlg 用 `useId` 唯一标题 id；正文/设定/事实等加 `overflow-wrap:anywhere`；首页上传大小预检；切剧本/分支清空输入草稿。
- **服务端 / LLM / SSE**：`/turns` SSE 检查 `res.destroyed`、异常发 `error` 事件再 `end`、连接关闭经 `AbortController` 传入 `StageRequest/ScribeRequest.signal` 中止在途 LLM 且不写回合并释放锁；auto-run 保持协作式停止（按 DESIGN §19.12 设计）；`extractStagePreview` 改为节流（40ms）不再每片全量重扫；LLM 响应体 16MB、SSE 单行 1MB、内容 2M 字符上限，错误体 ≤1KB 并脱敏 key/Bearer；`strict {"blocks":[]}` 合法；非法 % 编码/未知资源 400/404；`rollback`/`swipe:apply` 参数只接受整数（null/字符串/布尔拒绝）；`deleteScene` 清 `inner_monologues`；`reviewChecks` 同回合按块累积 `publicText`，`m3-review.mts` 按各回合当时状态计算死亡/失踪角色（`deadIdsByTurn`）；`Content-Disposition` 用 RFC 5987 编码器（额外转义 `'()*!~`，附 ASCII fallback）；角色卡头像导出校验 PNG/JPEG/WebP/GIF 魔数，CHARX 图标路径限定在安全范围内。
- **引擎低影响项**：未知字段拒绝、`setRelationship.stance` 必填、`certainty/trust` 严格数值、`diffOperations` 无变化 op 标 `noop`（保持下标一一对应）、逆操作 id 唯一、`replay` 内部排序防御、`estimateTokens` astral 修正、`retrieveLore` 拉丁词按词边界降噪；FTS 安全模糊测试继续通过。
- **文档与工程卫生**：README 去掉精确测试计数、schema 标 v8、tests 清单更新并补「审计修复后的行为」；ROADMAP 勾选 M2-3、标注旧 `.script.json` 历史并加修复小节；`docs/DESIGN.md` 顶部状态更新为 M0–M3 完成、新增 §21 行为决策并修正 §18.1/§18.2 旧描述；`AGENTS.md` 安装注释、密钥/HTTP/校验新规则与去精确计数；`.env.example` 补 `LIVING_STAGE_TEMPERATURE`、`LIVING_STAGE_LLM=scripted`；`.gitignore` 整体忽略 `data/`（保留 `.gitkeep`）；新增 `CHANGELOG.md` 顶部记录本次修复（现象→根因→修法）；旧来源审计记录标注为 M0 历史快照并去除本机绝对路径；`design/prototype/NOTES.md` 去掉过期精确词条数。

## 需要留意的行为变化（已写入 AGENTS / DESIGN §21）

1. **API key 不入库**：只读 `.env.local`/环境变量，或在当前进程内通过界面/接口临时覆盖（per-Repo 内存，重启后失效）。
2. **模型 `addFact` 不得覆盖既有事实**；修订既有事实请走用户/系统显式操作（PATCH/ops）。
3. **retry 失败不写新回合、不改旧状态/旧回合**；前端在重生成弹窗中显示失败原因，旧回合保持可用。
4. **recompute/retry 若回合后已有新事件（user/system）则 409**；不再越界回滚（DESIGN §18.2 旧限制已更新）。
5. **章摘要只基于当前分支可用回合**；当前分支本章无回合时返回 400，不再混用剧本级场摘要与分支区间。
6. **strict 模式 swipe 逐角色隔离**；strict 单人输出空 `blocks` 表示沉默（silent），不会记 failed。
7. **HTTP 写请求**：Host 白名单 + 同源 Origin/Referer/Sec-Fetch-Site；带浏览器上下文标记的写请求即使无 body 也必须显式 `application/json`（前端所有写请求统一带 JSON 头）；非浏览器、无 body 的 CLI 请求可省略 Content-Type；`.lspkg` 导入用 `application/octet-stream`/zip。
8. **默认 JSON 请求体上限 8MB**；`.lspkg` 原始字节 32MB；413 后关闭连接。
9. **错误码语义**：repo 不存在 404；业务校验 400；冲突/后续事件/已覆盖撤销 409；体过大 413；Content-Type 不符 415；未知内部错误统一 500 `服务器内部错误` 且不回显内部 SQL/JS 错误。
10. **数据库 schema 版本仍 8**：未新增列；新增 `turns(branch_id, idx)` 唯一索引，旧库若有重复 idx 会在启动迁移时按原顺序（idx、created_at、rowid）重排后建索引。

## 未纳入本次修复/保留的设计边界

- **自动演出停止/断线仍是协作式**（当前回合允许完成写入、不再发起下一回合；不强制中止在途 LLM）——这是 DESIGN §19.12 与 `m3-auto` 的既定行为；`/turns` SSE 已支持断线取消。
- **无浏览器真实 E2E / 无真实 LLM 验收**：前端修复由类型检查、构建、纯函数/解析测试与代码路径验证；可选的 UI 复验与真实模型验证未在本次审计修复中执行。
- **来源审计仍是启发式**：3 + 10 处通用样板命中已逐条说明，不构成复用证据；工具不能证明语义层面的独立创作；跳过了 2 个 >2MB 的 ST 文件。
- **历史迁移代码**：按 AGENTS 1.0 前版本策略，未新增旧格式/旧 API 兼容层；仅保留原有 v1→v8 迁移并在其上补 turn idx 去重建索引。
- 临时 PoC 脚本位于 `<系统临时目录>/ls-audit-20261230/`，未纳入仓库；修复后的回归断言已写入 `tests/audit-fix-*.test.mts`。
