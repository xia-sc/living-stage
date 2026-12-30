# CHANGELOG

> 每个 bug / 审计修复在顶部记一条（现象 → 根因 → 修法）。1.0 之前允许破坏性变更。

## 2026-12-30 · 代码审计修复（依据 `docs/audit/2026-12-30-code-audit.md`）

### 安全与信任边界（引擎 / 服务端 / 导入）
- **P0-1 原型链 ID 污染**：现象：`__proto__` / `constructor` / `prototype` 作为角色、事实、线索等 id 可污染 `Object.prototype`，并随缺省字段持久化到数据库；根因：状态容器与查找用普通对象且全链路无 id 白名单；修法：状态容器改用无原型/安全键值语义，全链路拒绝保留键与非法 id，`.lspkg` 导入与事件重放再加一道校验，并补回归测试。
- **浏览器上下文写请求收紧（集成补记）**：现象：无 body 的浏览器式写请求可省略 Content-Type 走默认动作；根因：Content-Type 校验只在有 body 时执行；修法：凡带 Origin/Referer/Sec-Fetch-Site 标记的写请求即使无 body 也必须显式 JSON Content-Type，前端所有写请求统一带 `application/json`，补回归断言。
- **P1-5 本地 HTTP 无 Host/Origin/Content-Type 校验**：现象：任意网页可用 `text/plain` 跨站 POST 写数据，DNS rebinding 可读全量；根因：服务端不校验 Host / Origin / Content-Type；修法：Host 白名单（`127.0.0.1` / `localhost`），写请求校验同源 `Origin`/`Referer`/`Sec-Fetch-Site` 并要求 `application/json`，默认请求体上限 8MB，413 后关闭连接，非法百分号编码 400、未知资源 404，不回显内部 SQL 错误。
- **P2-14 API key 入库**：现象：界面保存的密钥明文写入 SQLite settings 表，与 AGENTS「不入库」矛盾；根因：`saveModelSettings` 持久化 `apiKey`；修法：API key 不再入库，只读 `.env.local`/环境变量或当前进程内 per-Repo 内存覆盖（重启后失效，stored settings 只存非密钥字段）；同步测试与 README/AGENTS。
- **P1-3 / P1-4 `.lspkg` 完整性与压缩炸弹**：现象：manifest 可删改、未列文件（含未声明的 `persona.json`）照常生效；先整包解压再判断 64MB，存在内存放大；根因：缺少必填文件集合/未知文件校验，解压无过滤；修法：manifest 必填文件精确校验、未知/未列文件一律拒绝；解压前按中央目录 `originalSize` 做单文件与累计上限检查并按白名单解压。
- **P2-6 / P2-8 导入字段校验与不可信内容渲染**：现象：场景/人物等 PATCH 可写入非法枚举与悬空引用，导入 turns/blocks 未校验；不可信包内容可借样式/外链进入 UI；根因：路由透传 body、缺少白名单与引用校验、前端渲染未限制；修法：PATCH 与导入统一白名单/枚举/长度/引用校验，前端渲染白名单化并禁外链与危险样式。

### 回合 / 状态 / 校验（引擎与服务端）
- **P1-1 retry 丢状态**：现象：retry 先回滚旧回合再生成，新回合失败会丢失旧状态并吞掉回合后的用户事件；根因：调用模型前先改状态；修法：先生成并校验新回合与场记操作，成功后才原子替换旧回合事件；回合之后已有新事件时拒绝 retry。
- **P1-2 removeFact 撤销丢 knows**：现象：撤销 `removeFact` 只恢复事实，角色 `knows` 永久丢失；根因：逆向操作未恢复 `knows`；修法：撤销时恢复各角色原 `knows` 并补测试。
- **P2-1 校验链静默放行**：现象：空正文 / 空 cast / 畸形场记 / 失败空回合仍可落状态；根因：正文为空时跳过 evidence 包含检查、空 cast 跳过在场校验、场记非数组被当作空操作；修法：model 来源要求正文非空且 evidence 为子串，拒绝空舞台与畸形场记，空 cast 仍执行死者/在场校验，recompute 先走 `normalizeEditedBlocks`。
- **P2-2 上下文预算与必带语义**：现象：实际注入超总预算、裁剪顺序被破坏；根因：剩余预算与各段配额记账不一致；修法：统一 `remaining` 严格扣减、不超总预算；必带 1/2 段（规则、场次卡）超分项上限时按上限截断并记入 `manifest.dropped`（必带 1–4 永不整段删）。
- **P2-3 撤销/重算覆盖后续值**：现象：撤销旧 op 会覆盖后续新值、单 op 逆操作不完整、recompute 抹掉回合后的 user 事件；根因：以事件前状态生成逆操作且无条件回滚；修法：按 op 执行前状态/当前状态补偿生成逆操作，旧 op 目标已被后续事件改变则报冲突；`setRelationship` 完整可逆（含移除原不存在的关系）；`recompute`/`retry` 在回合后已有新事件时拒绝（409）。
- **P2-4 并发与幂等**：现象：并发回合可产生重复回合序号、重复结束本场、结束本场期间仍落库、收尾建议突破每场 3 次上限；根因：`await LLM` 前后无预留/互斥/唯一约束；修法：回合序号与场次状态做唯一约束/事务互斥与二次校验，收尾建议在途评估计入上限。
- **模型 addFact 不覆盖既有事实**：现象：模型可用 `addFact` 改写既有世界真相；根因：`addFact` 无存在性校验；修法：model 来源 `addFact` 遇已存在 factId 报 `fact-exists` 并整批拒绝；user/system 显式操作允许修订。
- **P2-5 请求体上限与 413 连接处理**：现象：传图端点 413、相同体积封面 200，413 后连接状态异常；根因：各端点上限不一致、未先检查 Content-Length 且未排空/关闭；修法：统一默认 JSON 请求体上限 8MB（传图端点按需放宽），先检查 Content-Length，超限返回 413 并 `Connection: close`。
- **P2-7 strict 下 swipe 绕过隔离 / apply 不复核**：现象：strict 模式 swipe 复用全知 `manifest.systemText`，`swipe/apply` 可写入未校验的非法舞台块；根因：swipe 生成未走逐角色隔离、apply 未复核；修法：strict 下 swipe 逐角色隔离生成（不复用全知上下文），apply 与正文编辑共用 `normalizeEditedBlocks` + `validateStageBlocks(stateBeforeTurn, userOnly)`；strict 单人调用允许空 `blocks` 表示沉默。
- **P2-12 章摘要分支混用**：现象：在分支 B 生成章摘要时混用主线场摘要却标注 B 区间；根因：场摘要查询未按分支；修法：章摘要素材与区间统一取当前分支。
- **P2-13 多步写入非原子**：现象：失败请求留下半截数据；根因：多步 repo 写入未包事务；修法：相关写入包入事务，失败回滚。

### 前端 / i18n（web）
- **P2-8 / P2-9 / P2-10 / P2-11**：导入内容渲染白名单化（禁外链/危险样式）；请求令牌丢弃过期响应，修复视图串写、事件面板陈旧、全部撤销跳过已撤销项与逐项错误处理、重生成透传 `view`、StrictMode 下 AutoRunModal 假卡死、输入草稿跨剧本残留、可访问性与移动端溢出；CHARX 重复条目资源放大与本地包读取预检。
- **P3 i18n**：补齐使用点 `__t`（映射 / JSX / CSS content）、英文 intro 兜底块前缀、语言切换 toast 等文案入词表；i18n 测试扩展到命名占位符、JSX 属性/文本与映射引用（详见 `docs/i18n-glossary.md` 与 tests）。

### 测试 / 工具 / 文档
- **P2-15 类型检查与来源审计**：`tsconfig.json` 的 include 改为覆盖 `tests/**/*.mts` 与 `scripts/**/*.mts`（`scripts/audit-source.mts` 隐式 any 已修；测试类型错误在集成阶段修复）；`scripts/audit-source.mts` 扩展扫描 ST 的 `public/scripts`、`public/locales`、`public/css`、`public/lib`、`src`、`default`、`tests`，跳过二进制与 >2MB 文件并输出统计。
- **文档与工程卫生**：清理 README / ROADMAP / docs/DESIGN / AGENTS 中的精确测试计数并修正漂移（README schema v8 与 tests 清单、ROADMAP 勾选 M2-3 与 `.lspkg` 封面读取、DESIGN 顶部状态更新并新增 §21 行为决策）；`.env.example` 补 `LIVING_STAGE_TEMPERATURE` 与 `LIVING_STAGE_LLM=scripted`；`.gitignore` 整体忽略 `data/`（保留 `data/.gitkeep`）；新增 `CHANGELOG.md`。
