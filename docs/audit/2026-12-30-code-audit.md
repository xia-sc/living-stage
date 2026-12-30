# 幕间（Living Stage）代码审计报告

> **修复状态（2026-12-30 晚）**：本报告列出的 P0/P1/P2 与可执行 P3 已全部修复并补回归测试；逐项映射、验证结果与保留的设计限制见 `docs/audit/2026-12-30-audit-fixes.md`，变更摘要见仓库根 `CHANGELOG.md`。

- **日期**：2026-12-30
- **基线**：`cadb6c6`（审计开始时工作区干净）
- **性质**：只读代码审计 + 隔离环境 PoC；未修改源码/测试/配置
- **范围**：`packages/engine`、`packages/server`、`packages/web`、`scripts/`、`tests/`、根配置与文档（184 个跟踪文件；核心源码约 1 万行，另有 i18n 词表与测试）
- **基线验证**：`npm test` **95/95 通过**（0 skip / 0 todo）；`npm run typecheck` 通过；`npm run audit:source -- <SillyTavern 仓库路径>` 退出码 0（本次 0 命中，覆盖缺口见 P2-15）
- **验证环境**：全部 PoC 使用内存 SQLite（`:memory:`）与随机端口/临时文件，在系统临时目录（`<系统临时目录>/ls-audit-20261230/`）运行，不写入 `data/`

**作为前提、不计为缺陷的设计**：本地单用户软件、服务只监听 `127.0.0.1` 且默认无登录；1.0 前不承诺旧库/旧包/旧 API 兼容；「我的视角」是体验层软锁、不防技术型剧透；角色扮演内容可含成人/暴力文本；`.lspkg` 携带 `persona.json` 会写本机全局档案（DESIGN §19.4 已声明）；`mode` 仅元数据。

## 1. 结论摘要

**分级：P0 ×1、P1 ×5、P2 ×15、P3 若干组、加固建议若干。**

整体来看，主流程架构清晰：引擎为纯函数、状态由事件投影、写库收敛到仓储事务入口、上下文有预算与 manifest、脚本化测试覆盖了主路径。真正的风险集中在三处系统性薄弱环节：

1. **信任边界**：状态容器/查找使用普通对象并走原型链 → 原型污染 P0；HTTP 层不校验 Host/Origin/Content-Type；导入包被当成可信输入；
2. **异步一致性**：`await LLM` 前后缺少预留、互斥、二次校验与原子提交 → retry 失败丢失旧状态（P1）、并发回合/结束本场/收尾建议竞态、多步写入失败残留；
3. **校验完整性**：空正文/空 cast/畸形场记/失败空回合可静默通过，规则与场次分项预算未生效，导入字段与引用不校验；
4. 前端在多剧本/多分支/并发请求下没有请求身份校验 → 视图串写、旧响应覆盖、撤销重复。

**修复顺序**：立即修 P0-1 与 P1-1 ~ P1-5，并补对应回归测试；其次 P2 中的校验链、并发互斥、预算、导入字段与前端竞态；同时把 `tests/`、`scripts/` 纳入类型检查并扩充来源审计覆盖。

## 2. P0 发现

### P0-1 原型链 ID 可污染 `Object.prototype`（全进程、跨剧本，并可经缺省字段持久化到数据库）

- **位置**：`packages/engine/src/state.ts:29-91`（`applyOne` 对 `characters / threads / locations / facts` 下标读写）、`state.ts:55-73`、`state.ts:74-90`；`packages/engine/src/validate.ts:63-79`、`86-155`（`state.threads[threadId]`、`state.characters[cid]`、`loc in state.locations`、`!!state.facts[factId]` 均走原型链）；入口：`packages/server/src/engine.ts:186,230`（模型场记 → validate → appendEvent）、`packages/server/src/server.ts:447-453`（`POST /ops`）、`packages/server/src/package.ts:145-160`（导入时对事件直接 `applyOperations`，不校验）
- **证据**：
  - `state.ts:68-71`：`advanceThread threadId:"__proto__"` 时 `next.threads["__proto__"]` 命中 `Object.prototype`（真值），`t.status = d.status; t.note = d.note` 直接写到原型；`validate.ts:104` 对 `state.threads["__proto__"]` 判真，**无需空 cast** 即可通过校验。
  - `state.ts:74-90`：`setMood characterId:"__proto__"` → `c.mood = d.mood` 写原型；空 `cast` 时 `validate.ts:112` 的 `ctx.cast.length > 0` 短路使校验放行（空白剧本首场 `server.ts:202` 即 `cast: []`）。
  - 其他键：`constructor` / `toString` 可使 `validate.ts:136-155` 对 `cur.relationships.some` 抛 TypeError（500）；`loc in state.locations` 对 `"toString"` 等为 true。
  - `docs/DESIGN.md` 指出「存在性校验」是确定性校验的核心；这里的存在性判断全部可被原型键欺骗。
- **端到端复现（主审，`lead/poc5-proto.mts`、`poc6-diag.mts`）**：导出 demo `.lspkg` → 在 `events.json` 追加含 `advanceThread threadId:"__proto__", status:"resolved", note:"NOTE-POLLUTED"` 与 `setMood characterId:"__proto__", mood:"MOOD-POLLUTED"` 的事件，并重算 `manifest.files`（攻击者可自算）→ `importScriptPackage` 成功（新剧本 `script-mya1pfxg-s4ho6`）。随后：`({}).note === "NOTE-POLLUTED"`、`({}).mood === "MOOD-POLLUTED"`、`({}).status === "resolved"`，且 `Object.hasOwn({}, "note") === false`；接着向新剧本 `POST /threads {title:"后门线索"}`、`POST /scenes {chapterId:"c1", title:"新场"}`（均不传 note/mood），快照中分别得到 `note:"NOTE-POLLUTED"`、`mood:"MOOD-POLLUTED"`，已写进 DB；同一进程内 `fetch` 的 `Response.status` 也读成 `"resolved"`（说明依赖缺失属性的逻辑会被破坏）。
- **其他可达路径**：模型场记输出上述 op（提示注入或异常模型输出，校验放行）；`POST /api/scripts/:id/ops` 直接传（user 来源甚至不需要 evidence）；`server-io` 的 `poc-pollution.mts` 证明导入事务失败回滚后原型污染仍保留（SQLite 回滚不清理 JS 原型）。
- **影响**：进程级全局对象污染；跨请求/跨剧本影响所有状态与逻辑判断；通过服务端读取缺省字段落入 DB 后跨重启保留；畸形 ID 导致校验器抛异常（500）。属于「持久性跨剧本数据污染」。
- **修复建议**：
  1. `characters / locations / threads / facts` 改为 `Object.create(null)` 或 `Map`，所有读取用 `Object.hasOwn`；
  2. `validateOperations` / `applyOperations` 对 `__proto__`、`constructor`、`prototype`、`toString` 等 ID 键显式拒绝（统一 `isSafeId`），`in` 改为自有属性判断；
  3. `.lspkg` 导入重放前逐事件校验操作（ID 白名单 + 形状 + 枚举），并考虑禁止未知 op；
  4. 补回归测试：引擎、`/ops`、模型场记路径、`.lspkg` 导入、事务失败后原型保持干净。
- **置信度**：已确认（主审端到端 HTTP + 导入复现；子审计另复现 `/ops` 与模型场记路径）。

## 3. P1 发现

### P1-1 重生成（retry）先回滚旧状态再生成；新回合失败即丢旧状态，回滚还会吞掉回合后的用户事件

- **位置**：`packages/server/src/server.ts:527-541`；`packages/server/src/repo.ts:207-258`；`packages/server/src/engine.ts:125-143,179-201`；`packages/server/src/turn-edit.ts:138`（同型 rollback）
- **代码顺序**：先 `repo.rollback(branch.id, sr.eventSeq - 1)`，再 `repo.updateTurnStateResult(old.id, {status:"replaced"})`，之后才 `await runner.runTurn(...)`；`runTurn` 主演出/场记失败只 `insertTurn` 新失败回合，不写状态事件、不恢复旧状态。
- **实测（主审 `lead/poc.mts`、`poc2.mts`）**：
  - 正常回合写入 `addGoal("旧回合目标")` → 让主演出抛错 → `POST /turns/:id/retry` 返回 200 `status:"stage-failed"`；旧回合 `stateResult.status` 变 `replaced`，新增 `stage-failed` 回合，事件为 `model:addGoal` → `system:removeGoal`；`rai.goals` 中「旧回合目标」消失。
  - 回合 1 之后经 `/ops` 添加「用户后加」，再让 retry 成功（场记返回 0 操作）：`rai.goals` 只剩初始目标；事件序列 1 model、2 user、3 system（removeGoal×2）、4 model（空操作）。用户手动状态与旧回合效果均被抹掉。
- **影响**：模型失败/连续重试时丢失上一有效回合与之后用户手动修改；与 AGENTS「校验失败/模型失败不得写状态事件」「失败不得先改状态」的精神冲突（recompute 有此要求，retry 没有）。DESIGN §18.2 只对 recompute 注明「回合后的 system 事件可能被一并回退」，未覆盖 user 事件，也未覆盖 retry 失败语义。
- **修复**：新回合全部校验/场记通过后，再在同一事务里回滚旧事件、替换旧回合；失败保留旧回合与旧事件；rollback 只作用于该回合自身的操作（或拒绝/重放其后的 user/system 事件）；补失败与后续 user 事件回归测试。
- **置信度**：已确认。

### P1-2 `removeFact` 的逆操作不恢复角色 `knows`（声明的可逆操作实际丢数据）

- **位置**：`packages/engine/src/state.ts:50-54`（前向 `delete next.facts[d.factId]` 并把所有角色的 `knows` 过滤掉该 id）、`state.ts:173-177`（逆向只 `addFact`）；调用方 `packages/server/src/repo.ts:343-353`（revertOp）、`repo.ts:247-255`（rollback 生成 removeFact）
- **实测（`verify-engine.mts` A）**：`before.characters.rai.knows=["f1"]`、`facts.f1` 存在；应用 `removeFact` 后撤销：事实恢复，但 `rai.knows=[]`，原知识永久丢失。`repo.rollback` 生成的 `removeFact` 再被单操作撤销同样触发。
- **影响**：违背 AGENTS「当前可逆操作含 removeFact」；撤销/回退后角色知识面永久改变，且后续场记/严格模式会据此错误推断。
- **修复**：逆向时从 `before` 记录曾有该事实知识的角色集合并逐个 `learnFact` 恢复；或改变 `removeFact` 语义不在删除事实时隐式清空 `knows`（改为显式 forgetFact）；补 rollback→revert 链路测试。
- **置信度**：已确认。

### P1-3 `.lspkg` 完整性校验可绕过：清单可被删改、未列文件（含 `persona.json`）照常生效

- **位置**：`packages/server/src/package.ts:82-88`（只遍历 `manifest.files`；`expected` 非字符串直接 `continue`；不校验清单外文件）、`package.ts:88-103`（`readJson` 只查文件存在与 JSON 合法）、`package.ts:178`（写全局 persona）、`package.ts:121-179`（导入整体）
- **实测（`poc-package.mts` 与主审 `lead/poc.mts`）**：
  - 删除 `manifest.files["script.json"]` / `["lore.json"]` 后篡改对应内容 → 导入成功（标题/设定为篡改值）；
  - `manifest.files = {}` 时任何文件都不校验，导入仍成功；
  - 额外放入未列出的 `persona.json` 会被读取，`personaImported: true` 并覆盖本机全局 persona（实测 `{name:"被注入的档案", address:"恶意指令"}` 写入全局设置）；
  - `manifest.files["script.json"] = 123` 同样被跳过。
- **说明**：清单无签名，本身只能做自洽/防损坏检查，不能防恶意作者重算哈希；问题在于实现允许缺少必需条目、允许清单外文件生效，使完整性检查和「导出勾选才携带 persona」的边界形同虚设。
- **修复**：固定必需文件集合必须全部以字符串哈希列入 `manifest.files`；拒绝清单外文件（或至少拒绝未列出的 `persona.json`）；`hashList` 做键名/类型白名单；导入前逐文件校验；补篡改/缺清单/附件回归测试。
- **置信度**：已确认。

### P1-4 `.lspkg` 先整包解压再检查 64MB：压缩炸弹内存放大

- **位置**：`packages/server/src/package.ts:74-81`（第 76 行 `unzipSync(zipBytes)` 无 filter/累计上限；第 81 行才累加大小并判断 >64MB）；fflate 0.8.4 单条目允许 `originalSize <= 压缩大小 × 1032`
- **实测（`poc-bomb.mts`）**：正常导出包 + 80MB 全零 `junk.bin`，ZIP 仅 92,124 字节（约 911×）；`importScriptPackage` 返回「剧本包解压后过大」前，`unzipSync` 已实际分配 `junk.bin.length = 83,886,080`（约 426ms）。32MB 原始上限按 1032× 理论可造成约 33GB 级分配尝试。
- **影响**：导入恶意/损坏包可让服务进程在拒绝前消耗数百 MB 至数 GB 内存（OOM/停顿）；结合 P1-5 可被任意网页发起。
- **修复**：`unzipSync(zipBytes, { filter })` 在解压前按中央目录的 `originalSize` 做累计上限（如 manifest 1MB、单 JSON 16MB、资产 2MB、总 64MB）、限制条目数与名称白名单，只解压需要的条目；拒绝未知条目；保留 32MB 原始上限。
- **置信度**：已确认（放大机制实测；未压到实际 OOM）。

### P1-5 本地 HTTP 服务不校验 Host/Origin/Content-Type：任意网页可跨站简单 POST 写数据；DNS rebinding 可读全量数据

- **位置**：`packages/server/src/server.ts:53-64`（`readJson` 不检查 Content-Type，空 body 返回 `{}`）、`server.ts:160-168`（无 Origin/Host/Sec-Fetch-Site 校验）、`server.ts:193-231`、`server.ts:800-808`（仅监听 127.0.0.1）；`packages/server/src/demo.ts:10`（演示剧本 id 固定 `demo-wuhang`）
- **实测**：
  - 主审 `lead/poc.mts`：`POST /api/scripts`，`Content-Type: text/plain` + `Origin: http://evil.example`，JSON body → 201 创建剧本；
  - `poc-misc.mts`（server-io）：恶意 Origin + `text/plain` 的 `POST /api/scripts/import/package` → 201；`verify_a.mjs`：`POST /api/scripts/demo-wuhang/ops` 同法 → 200 且改写 `rai.mood`（`text/plain` 属 CORS 简单请求，不需要预检）；
  - `verify_a.mjs`：带 `Host: evil.example:<port>`、`Origin: http://evil.example` 的 `GET /api/scripts/demo-wuhang` → 200 返回完整快照（无 ACAO，普通跨源 fetch 读不到；但 DNS rebinding 指向 127.0.0.1 时页面被视作同源，Host 不被拒即可读）。
- **影响**：恶意网页可用 `no-cors` + `text/plain` 简单请求盲发 JSON，触发任意 POST 写操作（写状态、发回合/自动演出消耗 LLM、结束场、回滚、导入 `.lspkg`/CCv3、创建/修改数据等，空的 body 也会按 `{}` 执行部分默认动作）；响应虽不可读但副作用生效。若被 DNS rebinding，可同源读取 `/api/scripts*` 快照、事件、回合与 `export?includePersona=1`，还能改 `baseUrl` 后经 `POST /settings/model/test` 或回合把已存 API key 带往攻击者地址。
- **修复**：Host 白名单（`127.0.0.1[:port]`、`localhost[:port]`，可配置）；写请求校验 `Origin`/`Referer`/`Sec-Fetch-Site`（同源或缺失），并要求 `Content-Type: application/json` 或自定义头/CSRF token（触发预检）；`readJson` 对空 body 的写请求区分处理；不改变「本地无登录」定位也能阻挡跨站。
- **置信度**：已确认（POST/GET 行为真实 HTTP 复现；DNS rebinding 为标准同源绕过推理）。

## 4. P2 发现

### P2-1 校验链静默放行：空正文 / 空 cast / 畸形场记 / 失败空回合可写状态

- **位置/证据**：`validate.ts:49-53`（`turnText` 为空时 `else if (text && !text.includes(ev))` 跳过 evidence 包含检查）、`validate.ts:112-114,181`（仅 `cast.length > 0` 才检查不在场）、`validate.ts:27-31` + `llm.ts:517-518`（场记返回 `"garbage"` 或缺失 `operations` → `[]` → `{ok:true}`；`engine.ts:185-187` 当作成功写入 0 操作事件）、`validate.ts:54-62`（`addFact` 允许覆盖已有 fact）、`validate.ts:173-183`（`validateStageBlocks` 不拒空 blocks）。
- **实测**：主审 `poc2.mts`：场记 `operations:"not-an-array"` → 回合 `status:"ok"`、`event.operations.length=0`；空 blocks 回合同样 `ok` 并写事件；`verify_d.mjs`：以主演出失败的空回合调 recompute，场记给出 `evidence:"正文里根本没有这句话"` → 200、该回合被改为 `ok`、`rai.mood="凭空状态"`、新增 model 事件；`verify-engine2.mts`：空 cast 下模型可对任意既有角色操作/对白；`verify-engine.mts`：`turnText:""` + 不存在的 evidence → `{ok:true}`。
- **影响**：模型可在无正文依据下写状态；失败/空回合可被「重算」洗成 ok；场记格式错误或漏改被静默当成「无状态变化」；空白剧本首场 `cast: []`（`server.ts:202`）与新建未指定 cast 的场次天然命中。
- **修复**：model 来源要求 `turnText` 非空且 evidence 为子串；拒绝空 blocks/空合并结果；`normalizeOperations` / `performScribe` 对非数组/非对象报错并触发重试；`recomputeTurnState` 先走 `normalizeEditedBlocks`；空 cast 视为无人可行动；补单测。

### P2-2 上下文硬上限与裁剪顺序被破坏

- **位置**：`packages/engine/src/context.ts:178-192`（summary 的 `allow` 与条件未扣 lore：`remaining` 已扣 lore，但 `allow = min(budget.summary, budget.total - requiredTokens - recent)`）、`context.ts:82-116,195-199`（`add()` 的 `cap` 参数从未使用；rules/scene 分项 400/300 从未截断或记录；rulesBase 超限时 persona 反被误丢）、`context.ts:208-210`（total 未计段落分隔符）
- **实测（`verify-engine3.mts`）**：required=126、lore=500、recent=2703、total=3500 → `remaining=171`，却 `allow=300` → 输出 `total=3629/3500`，完整注入 lore 500 与 summary 300；`verify-engine4.mts`：rules=1674（上限 400）、scene=3255（上限 300），`dropped` 只有笼统「必带段落/总输入」，无分项超限记录。
- **影响**：违背 DESIGN §6「总上限 3500」「先砍 7→5→6」与 AGENTS「超限从低优先级裁剪并写 dropped」；manifest/检查器显示失真；长规则/场次卡挤光后续段预算。
- **修复**：统一一份 `remaining` 记账并严格按优先级扣减；`allow = min(budget.summary, remaining)`；对 rules/scene 超分项做截断或至少在 dropped/manifest 记录实际值与上限（并明确「必带永不裁」= 不整段删还是可截断）；补 `totalTokens <= budget.total` 与分项裁剪测试。

### P2-3 撤销/重算以「事件前状态」为准：覆盖后续新值、回滚越界、关系逆操作不完整

- **位置**：`repo.ts:343-354`（`before = stateAt(branchId, seq - 1)`，逆操作却作用于当前状态）、`state.ts:146-199`（无旧关系时 setRelationship 逆操作输出 neutral/0；addThread/advanceThread/addFact 逆操作依赖事件前 before）、`server.ts:536`（retry）、`turn-edit.ts:138`（recompute）、`repo.ts:207-258`（rollback 按当前 vs 目标状态 diff，不区分来源/归属）
- **实测**：
  - 主审 `poc4.mts`：回合 1 把 `mira.mood` 改「紧张」，回合 2 改「戒备」；撤销回合 1 的 op → 追加 `setMood 平静`，当前值从「戒备」被覆盖回「平静」；
  - `verify-engine.mts` C：同事件 `[move rai→tower, move rai→dock]` 只撤销 index 1 → 回到 dock（应为 tower）；B：原本无关系，setRelationship 撤销后残留 `neutral · 0` 关系项；
  - `verify_a.mjs`：最新回合后经 `/ops` 改 mood，recompute 后回到 seq-1 状态，用户修改被抹掉（DESIGN §18.2 只说明 system 事件可能被回退，未涵盖 user 事件）。
- **修复**：逐 op 维护中间状态，以该 op 执行前状态生成逆操作，或按当前状态做补偿；`setRelationship` 增加可逆的 `removeRelationship`；recompute/retry 仅回滚该回合事件并重放其后事件，或拒绝存在后续事件的重算/重试；补测试。

### P2-4 并发竞态：重复回合序号、重复结束本场、回合结束期间仍落库、收尾建议突破 3 次上限

- **位置**：`engine.ts:115-116`（`turnIndex = turns.length` 在 await 前）、`repo.ts:199-204` + `db.ts:23-24`（`turns` 无 `(branch_id, idx)` 唯一约束）、`server.ts:354-379,503-507,527-540,674-693`、`director.ts:31-47`（count 在 await 后才更新，无 in-flight 去重）
- **实测**：
  - 主审 `poc.mts`：两并发 `runTurn`（gate 同步放行）→ 两回合都 `index: 0`；
  - `verify_a.mjs`：两并发 `POST /turns` → 重复 `idx: 2`；两并发 `POST /scenes/s1/end`（延迟请求体）→ 两个 200 且各生成一次摘要；主审 `poc.mts`：end 请求先返回 done，随后在途回合仍 `status:"ok"` 并写入 `mood`/事件；
  - `poc-misc.mts`：已用 2 次收尾建议后并发 8 个 `askWrapHint` → LLM 被调 8 次（累计 10 次，全部返回 count=3、未 limitReached）。
- **影响**：回合索引/排序/UI 错乱；重复摘要带来额外 LLM 成本并覆盖；已结束场次仍可被写状态；成本上限被绕过且可被 CSRF 放大。
- **修复**：按 script/branch 加异步互斥或乐观版本检查；所有 `await` 后、写事务内重检前置条件；`turns` 加 `UNIQUE(branch_id, idx)` 且 idx 在 `insertTurn` 事务内分配；`askWrapHint` 复用 in-flight Promise / await 前预占次数（失败回滚）；end-scene 的 done 检查与状态更新放同步临界区。

### P2-5 请求体上限与 413 后的连接处理

- **位置**：`server.ts:53-58`（默认 2MB）、`server.ts:210`（仅 `PATCH /scripts` 用 6MB）、`server.ts:417,456,726,736`（头像/CCv3/背景走默认 2MB）；`normalizeCover` 允许解码后 2MB（base64 约 2.67MB，加 JSON 更大）
- **实测（`verify_b.mjs` / `verify_c.mjs`）**：约 1.8MB 原始头像（body 约 2.52MB）→ `PATCH characters` 413、`POST import/ccv3` 413、`PATCH scenes {background}` 413；相同大小封面的 `PATCH /scripts` 200；1.2MB 头像 CCv3 → 201（即约 1.57MB 以上合法头像在多数路径必失败）。413 后同一 keep-alive 连接的下一次 `PATCH /scripts {cover:""}` 报 `fetch failed / read ECONNRESET`（`readJson` 提前 throw 未排空请求体，响应未 `Connection: close`）。
- **影响**：与文档承诺的 ≤2MB 头像/背景/导入头像不一致；413 后连接被复用破坏，用户看到后续保存随机网络错误。
- **修复**：为接收 data URL 的端点统一设置足够上限（如 6–8MB，或按原始字节上限换算 base64+JSON）；先检查 `Content-Length`；超限时返回 `Connection: close` 并排空/销毁；补 413 后续请求测试。

### P2-6 `.lspkg` 导入与场景/人物路由的字段、引用、类型校验缺失

- **位置**：`package.ts:122,136,139-140`（`script.json`、`characters.avatar`、`chapters.background`、`scenes.background`、`scenes.ambient` 原样入库）、`server.ts:730-738`（PATCH scenes 只校验 background/ambient）、`server.ts:390-399,421-444`（characters 的 `scope/lifecycle/scopeRef`、promote 的 `chapterId` 未校验）、`repo.ts:398-415`（`updateScene` 按 map 原样 put，无枚举/类型/存在性检查）、`server.ts:733`（`body.mood` 等缺省字段继承，见 P0-1）
- **实测**：
  - 主审 `poc.mts`：`PATCH /scenes/s1 {state:"not-a-state", order:"oops", chapterId:"nope", origin:"whatever"}` → 200；DB 原值 `state=not-a-state, ord=oops, chapter_id=nope, origin=whatever`（响应因 listScenes 归一化显示为 open/0/manual）；
  - `verify_a.mjs`：空白剧本 B `POST /scenes {chapterId:<demo 的章>, cast:["rai"], locationId:"dock"}` → 201，场景引用 demo 的章/人物/地点；`lifecycle:"whatever"` 可入库；`POST /characters` 传不存在 sceneId 仍 201。
- **影响**：跨剧本引用污染、孤儿/非法枚举、前端外链头像/背景注入（见 P2-8）、校验与展示不一致。
- **修复**：导入与 PATCH 共用白名单/枚举/长度校验（`normalizeCover`、`normalizeBackground`、`AMBIENT_IDS`、lifecycle/scope/origin 等）；引用字段按当前 `scriptId` 校验存在与归属；不直接透传 body 给 repo，PATCH 只 `pick` 允许键。

### P2-7 `swipe/apply` 不复核舞台块；strict 模式下 swipe 绕过逐角色知识隔离

- **位置**：`server.ts:516-524`（直接 `repo.updateTurnBody`，无校验）；`package.ts:166-167`（`turns.swipes` 原样入库）；`turn-edit.ts:63-84`（`generateSwipeBlocks` 直接用 `turn.manifest.systemText` 单次 `performStage`，未传 `strictCharacterId`、不按 strict 逐角色）
- **实测（`verify_a.mjs`）**：向最新回合 `swipes_json` 注入非法对白（archived 不在场的 `lao`）→ `POST /turns/:id/swipe/apply {index:0}` 200，`blocks` 变为非法对白；相同 blocks 走 `PATCH /turns/:id` 会 400。strict 路径为代码推导（未真实 LLM 端到端）。
- **修复**：apply 前基于 `stateBeforeTurn` 做 `normalizeEditedBlocks` + `validateStageBlocks(..., userOnly)`；导入时校验 turns/blocks/swipes；strict 下 swipe 复用逐角色调用流程，或在 UI/文档明确其为导演全知操作并在 strict 下禁用。

### P2-8 不可信导入内容进入前端渲染：外链请求与 UI 伪装（非 XSS）

- **位置**：`package.ts:136,139-140`（avatar/background/ambient 未校验）；`packages/web/src/App.tsx:1011,1065,1167`、`manage.tsx:483`（`<img src={c.avatar}>` 直出）；`atmosphere.ts:17-21`（仅前缀正则，可注入 `url("...` 内容）；`App.tsx:47-53,816`（marked + `DOMPurify.sanitize(html)` 默认允许 `style` 属性与远程 `<img>`，导入的 intro 可含 `style="position:fixed;inset:0;z-index:9999"` 覆盖层/外链图片）
- **实测**：主审 `poc.mts`/`poc2.mts` 导入 `avatar:"javascript:alert(document.domain)"`、`background:"http://evil.example/tracker.png"`、`ambient:"javascript:alert(1)"` 全部原样入库；web 审计确认 `<img src>` 直接使用；DOMPurify 会剥离脚本/on*/javascript:（因此不是 XSS），但不禁止 `style` 与远程图片。
- **影响**：打开恶意剧本即向攻击者发图片/CSS 请求（泄漏 IP/UA/时间）；`style` 可伪造界面诱导点击（进入剧本/导出/设置等）；`backgroundImageFor` 的宽松前缀匹配可让恶意 base64 前缀字符串破坏样式或加载额外资源（浏览器行为未实测）。
- **修复**：服务端导入字段走与 PATCH 相同的白名单；前端对 avatar/cover/background 统一校验 `^data:image/(png|jpeg|webp|gif);base64,` 且大小受限，非法回退占位；DOMPurify 加 `FORBID_ATTR: ["style"]` 并限制 img/src 协议或禁原始 HTML；服务端加 CSP（`img-src 'self' data:` 等）；导入时提示用户。

### P2-9 前端异步竞态与缺少取消

- **位置**：`App.tsx:433-440`（`loadSnapshot` 无 scriptId/请求序号校验）、`App.tsx:695-719`（`submitTurn` 在 await 后用旧闭包 `scriptId` 调 `loadSnapshot`、清 input、toast）、`App.tsx:382-391,456`（enterStage/effect）、`api.ts:8-16,91-140`（模块级 `activeBranchId`、无 AbortSignal）、`App.tsx:610-619`（wrapHint 过期响应仅按 sceneId）、`manage.tsx:150-196`（分支回放预览/建分支）
- **影响**：A 剧本回合进行中返回首页进入 B（空白剧本的 `s1/c1` 与 demo 同名）→ A 完成回调把 A 快照写进 B 画面（后续 API 却用 B 的 scriptId）；快速切分支/刷新乱序覆盖；离开页面后 LLM 仍消耗 token；`wrapHint` 过期响应串到同名场次；回放预览与高亮/建分支不一致；事件未加载完可 `fromSeq=0` 建分支。
- **修复**：用请求令牌（scriptId+branchId+请求序号）或 `AbortController`，完成时校验仍是当前上下文；`api` 每次显式带 branchId；切剧本/分支/卸载时 abort 在途流并清理；回放 `pick` 用序号丢弃旧响应，未加载时禁用建分支。

### P2-10 前端状态与交互缺陷

- **EventsPanel 陈旧**：`manage.tsx:110-113` 的 `useEffect([scriptId])`；`App.tsx:1323-1329` 常驻挂载。发回合/撤销/切分支后事件日志不刷新；切分支后仍显示旧分支事件。修复：依赖 branchId/事件版本/最新回合，或在抽屉打开时拉取。
- **全部撤销**：`App.tsx:742-746` 不跳过 `undoneOps`、无双层 try/catch；实测同一 `(seq, opIndex)` 连续 revert 均成功追加事件（web 子审计），已撤销项会被再次逆操作并可能覆盖新状态；不可逆 op（`introduceCharacter`）会 400 中断后续；`rollbackLatest`（748-761）有跳过/捕获而 `undoAll` 没有。修复：跳过已撤销、逐项 try/catch、禁用不可逆项按钮、按成功/失败计数提示。
- **重生成丢 view**：`manage.tsx:92-98` 的 `api.retryTurn(scriptId, turn.id, { input, speaker })` 未传 `view`；`App.tsx:1336` 未传 `isPlayerView`。我的视角下重生成得到 `manifest.playerView=false`、提示词缺【我的视角】不剧透约束，与正常回合不一致。修复：RegenerateModal 接收 `isPlayerView` 并传 `view: isPlayerView ? "player" : "director"`。
- **说者下拉**：`manage.tsx:93-94` 显示角色 id 而非姓名、无「我·名字」、不在当前 cast 的旧 speaker 无对应 option（界面显示首项但 state 未变）。修复：传 characters/playerId/姓名，补齐当前 speaker 选项。
- **首页错误不显示**：`App.tsx:381,452-455` 只 `setError`，首页 JSX（795-877）无 error 渲染 → 加载失败误显示「还没有剧本」空态。修复：错误横幅+重试；区分 loading/error/empty。
- **summaryErrors 被丢弃**：`manage.tsx:60-70` 只读 `resolved`；服务端 `server.ts:691-693` 会返回 `summaryErrors`，前端未展示。修复：toast 提示摘要生成失败及重生成路径。

### P2-11 前端资源消耗：CHARX 重复条目放大、本地包读取无预检

- **位置**：`packages/web/src/card-files.ts:69-95`（filter 只限制单条目 `originalSize`，同名 `card.json` 可多份，每份 ≤4MB 都被解压并覆盖 `files[name]`；icon 同理）、`manage.tsx:341-355`（`coverFromPackageFile` 直接 `unzipSync` 整包，无 filter/累计上限，仅查文件 32MB）、`App.tsx:215-217`（`.json` 先 `await f.text()`、PNG/CHARX 先 `arrayBuffer()`，32MB 校验在读取之后）
- **实测（`poc-charx.mts`）**：40 个同名 `card.json`（各 4MB，合法 JSON+空格）压缩为 170,622 字节，`parseCharxCard` 成功且期间解压 160MB（约 477ms）；按 32MB 上限可构造数 GB 解压。
- **修复**：先读中央目录（不实际解压）按名称去重（重复名拒绝或只取首个）、限制条目数与累计 `originalSize`，只解压选中的单条目；`coverFromPackageFile` 用 filter 只解 manifest/封面并限大小；文件选择后先检查 `file.size` 再读取。

### P2-12 章摘要在分支 B 生成时混用主线场摘要作为内容、却标注分支 B 区间

- **位置**：`packages/server/src/summaries.ts:75-84`：只要 `sc.summary` 非空且存在 `finalMeta`（按 script/scope/ref 查询，无分支维度）就直接用 `sc.summary`，不论当前分支该场是否有回合；`rangeOfTurns(allTurns)` 却取自当前分支回合。`repo.ts:492-508` 的 `scenes.summary` 与 summary 元数据按剧本级保存。
- **实测（`poc-misc.mts`）**：主线为 s1 生成场摘要「主线场摘要XYZ」；创建分支 B 跑一轮「分支B独有输入QWER」；在 B 生成章摘要，捕获的 LLM 输入只含「主线场摘要XYZ」、不含 B 回合输入，返回 `fromSeq=toSeq=3`（B 的回合事件序号）。
- **影响**：分支剧情摘要张冠李戴、溯源错误。修复：章摘要只使用当前分支回合内容（或按 branch 存摘要/带 branch_id）；不要把无分支的 `scenes.summary` 与分支回合区间混用；如坚持剧本级摘要，元数据需指向其自身来源并与 UI 说明一致。

### P2-13 多步写入非原子：失败请求留下半截数据

- **位置**：`server.ts:464-472`（import/ccv3：addLoreEntries → addCharacter → applyUserOps）；`server.ts:390-399`（POST characters：先写人物行再 applyUserOps）；`server.ts:766-776`（PATCH threads：先 updateThreadMeta 再 applyUserOps）；`engine.ts:226-243`（TurnRunner：addCharacter → appendEvent → insertTurn 三步）；`turn-edit.ts:139-147`；`director.ts:185-199`（confirmDraft：addScene/updateChapter/草稿状态）；`repo.ts:391-397,416-422`（deleteChapter/deleteScene 多语句无事务）
- **实测（`verify_c.mjs`）**：空白剧本先把 s1 `locationId` 改为 `"nowhere"`，再 `POST /characters {name:"半截人物",sceneId:"s1"}` → 500「用户操作非法」，但快照已出现该人物行；`PATCH /threads/t1 {title:"被改标题", status:"bogus"}` → 500 但标题已改。import/ccv3 失败残留角色/设定为代码路径确认。
- **修复**：把关联多步写入包进 `inTransaction` 并先完成校验；TurnRunner 让 `appendEvent + insertTurn + 人物行` 同一事务（或补偿）；删除也包事务；失败转 400 并回滚。

### P2-14 模型 API key 明文写入 SQLite，与 AGENTS「密钥不入库」矛盾

- **位置**：`packages/server/src/settings.ts:90-94`（`toStore.apiKey = patch.apiKey.trim()` → `repo.setSetting("model", toStore)`）；`server.ts:172`（PUT 接收 apiKey）；`tests/server-http.test.mts:138-155` 断言 settings 表中保存了 key；对照 `AGENTS.md`「网关密钥走 `.env.local`/环境变量，不入库、不进日志」与接口不回显 key 的约定。
- **影响**：通过界面保存的 key 以明文常驻 `data/living-stage.db`（备份/同步/本机其他进程可读），与规矩冲突；不随 `.lspkg` 导出，也不是网络暴露面。
- **修复（二选一并同步测试/文档）**：(a) 允许本机 SQLite 存 key（建议系统凭据库/DPAPI，至少显式告知并保护 data 目录），修订 AGENTS/README；(b) 严守规矩：不持久化 apiKey，只读环境/`.env.local`，同步改测试与设置弹层说明。

### P2-15 类型检查未覆盖测试与脚本；来源审计目录覆盖不足

- **类型检查**：`tsconfig.json:19-24` include 为 `tests/**/*.ts`（不匹配 `*.test.mts`）且不含 `scripts/**/*.mts`；`npx tsc --listFilesOnly` 中 tests/scripts 为 0 个文件；临时纳入两者后出现 **31 个类型错误**（`scripts/audit-source.mts` 17 个隐式 any；tests 中 engine 3、m2-package 1、m3-director 1、m3-i18n 4、m3-review 1、m3-view 2、server 2；例如 `tests/m3-view.test.mts:76` 的 `initCharacter("sela")` 少传参数、`tests/server.test.mts:66` 访问不存在的 `.budget`）。`npm run typecheck` 的「通过」不覆盖测试/脚本。
- **来源审计**：`scripts/audit-source.mts:33-34` 只扫 ST 的 `public/scripts` 与 `src`；ST 的 `default/`（示例卡/预设/世界书，约 200 文件）、`public/locales`（18）、`public/css`（36）、`public/lib`（30）、`tests/`（116）未扫；`docs/audit/2026-12-29-st-overlap.md` 仍写 22 文件/1310 行/11978 n-gram 与旧 README 行号；本次实跑 `ourFiles 77 / stFiles 529 / ourLongLines 11955 / exactLineHits 0 / ourNgrams 161138 / ngramHits 0`。未发现实际复用证据，但工具对版权红线高风险目录存在盲区，M1–M3/i18n 之后也没有新的来源审计记录（AGENTS 要求 `docs/audit/` 记录结论）。
- **修复**：include 改为 `tests/**/*.mts`、`scripts/**/*.mts`（或拆 `tsconfig.test.json`）并修完 31 个错误；扩展来源审计到 `default/`、`public/locales|css|lib`、`tests/` 并重跑、写新记录、修正旧记录；把测试/脚本类型检查纳入 `npm run typecheck`。

## 5. P3 与其他发现（简表）

### 5.1 i18n 与前端体验

- **英文界面残留中文**：`App.tsx:1011`（`ALIVE_LABEL[statusKey]` 未包 `__t`）、`App.tsx:1195`（`TIER_LABEL[c.tier]`）、`styles.css:371,389`（CSS `content:"证据："` / `"必带"`）、`App.tsx:201,222`（预览格式标签 `JSON（CCv3）` 等未走 `__t`）。现有测试只扫 `__t` 字面量，所以未发现。修复：使用点包 `__t`/改 JSX、补英文词条；测试扩到 JSX 文本/属性、映射引用与 CSS。
- **英文 intro 兜底格式**：`i18n-en.ts` 中 key `\n\n> 进入剧本后…` 的译文丢了 `\n\n> ` 前缀，`App.tsx:816` 空介绍时英文引用块退化为行内 `>`。修复译文保留控制前缀；测试校验首尾 `\n` 保留。
- **AutoRunModal 开发模式卡死**：`App.tsx:267-268` 的 `mountedRef` 只在 cleanup 置 false；React StrictMode（`main.tsx`）mount→cleanup→remount 后始终为 false，SSE 的 `start/turn/stop` 全被丢弃、弹层卡在运行中；生产构建正常。修复：effect setup 中重置 `mountedRef.current = true`。
- **过期响应串显**：`wrapHint` 仅按 `sceneId` 匹配（`App.tsx:610-619,1016`），切到同名场次（如另一空白剧本的 `s1`）会串显建议；`BranchReplayModal` 回放预览竞态、事件未加载完可 `fromSeq=0` 建分支（`manage.tsx:150-196`）。
- **可访问性/响应式**：关闭的抽屉与移动端侧栏只用 transform 移出屏外仍可 Tab 聚焦（`styles.css:352-354,444-445,451-452`；`aria-hidden` 不防聚焦）；管理 tab 缺 `role=tab`/方向键、`Modal/Dlg` 固定 `id="dialog-title"`/`"mng-title"`；正文/设定/事实等缺 `overflow-wrap:anywhere`，长无空格串可撑破移动布局（待渲染验证）；首页 `.lspkg` 上传无客户端大小预检（`App.tsx:413-419`）。
- **输入草稿跨剧本残留**：主输入框 `input` 只在回合成功/建议填充/手动输入时变，切剧本/分支不清空，私密草稿会显示在另一剧本输入框（未自动发送）。

### 5.2 服务端 / LLM / SSE 细节

- **SSE `/turns`**：`sendEvent` 只查 `writableEnded` 未查 `destroyed`（`server.ts:365`）；客户端断开后 `runTurn` 不中止 LLM 且回合照常写入库（`verify_b.mjs` 实测）；异常且已发送 headers 时只 `res.end()`，不发 `error` 事件，前端无法区分异常与正常结束。`/auto-run` 的 `send` 有检查 `destroyed`。
- **`extractStagePreview`** 对每个分片重跑整个 raw 的全局正则（`llm.ts:210-229`），长输出 O(n²) CPU。
- **strict 模式空输出**：提示允许角色返回 `{"blocks":[]}`，但 `parseStageResponse` 空数组返回 null → 抛错 → 记 `failed` 而非 `silent`，并多一次重试（`llm.ts:102,432-433`；`engine.ts:156-163`）。
- **状态码/错误泄漏**：非法百分号编码（`%E0%A4%A`）静态/接口路径抛 `URIError` → 500 `URI malformed`（`server.ts:91,168`）；大量 `PATCH` 不存在资源/非法参数返回 500 而非 404/400（repo 直接 `throw new Error`，`server.ts:154-157` 原样回传 `e.message`，包含 `UNIQUE constraint failed: scripts.id` 等内部信息）。
- **`Number(null) === 0`**：`POST /rollback {seq:null}`、`POST /swipe/apply {index:null}` 会回退到 seq 0 / 应用第 0 个备选（`server.ts:485-486,519-520`）；应严格校验整数类型。
- **评审脚本误报**：`review.ts:45-69` 在同一回合内检查每个 block 时 `publicText` 尚未累积该回合前序 block，导致「先公开后复述」被误报（PoC）；`scripts/m3-review.mts:42-45` 用最终状态构造 `deadIds` 回看全部历史回合，前期正常对白可能被追溯判为「已死角色发言」。
- **孤儿与约束**：`deleteScene` 不清理该场 `inner_monologues`（`repo.ts:416-422`），删除后 `GET /monologues` 仍返回孤儿心声；`turns` 无 `(branch_id, idx)` 唯一约束；表无外键（`PRAGMA foreign_keys=ON` 无约束可生效）；`inTransaction` 的 `txDepth` 是模块级全局（`db.ts:92-100`），同进程多 DB 嵌套事务会误合并。
- **LLM 响应/错误大小**：错误体先 `await res.text()` 全读再截 300 字（`llm.ts:142,160`），`res.json()` 与流式累积无体积上限；错误消息（含模型原始输出）经 `String(e.message)` 回显到 422/502/回合 errors。
- **Content-Disposition**：`filename*` 用 `encodeURIComponent`，`'()*` 等不符合 RFC 5987 attr-char（无 CRLF/引号注入；个别客户端行为待验证）。

### 5.3 引擎细节（低影响）

- `validateOperations` 宽松点：未知字段未拒绝（DESIGN §5 说未知字段整批拒绝）；`setRelationship` 缺 `stance` 默认 neutral；`certainty` 用 `Number()` 强转会让字符串进入 state（后续 `!==` 比较漂移）；`diffOperations` 对无实际变化的 op 也产出 `before === after` 行；`invertOperations` 对缺省 id 生成重复 `"undo-undefined"`；`replay` 依赖事件升序（公共函数层面）；`estimateTokens` 对 astral 字符偏大；`retrieveLore` 子串启发式过召回（FTS 已是主路径）。
- FTS `buildSearchGrams/buildFtsQuery` 在引号、FTS 操作符、超长、空串、Ext-B、假名等模糊输入下，实测无语法错误/异常（设计上安全）。

### 5.4 文档与工程卫生

- **文档写入精确计数且已漂移**（违反 AGENTS §4「只写量级」）：`README.md:57-62` 仍写「全量 93 项通过」（本次实测 95；还有 78/81/84/87/90）；`README.md:34` 写 schema **v4** 而 `db.ts:6` 为 8；`README.md:117` tests 只列 4 个文件，实际 22 个；`ROADMAP.md:67` M2-3 仍未勾选；`ROADMAP.md:53-54` 仍描述旧 `.script.json` 封面读取；`docs/DESIGN.md:3` 顶部只写到 M1 完成（与 M1–M3 已完成不符）；`docs/DESIGN.md:472,476`、`docs/i18n-glossary.md:8`、`ROADMAP.md` 多处精确计数。
- `AGENTS.md:48` 的 `npm install  # 仅 typescript / @types/node` 过时（有 fflate、React、Vite 等）；`AGENTS.md:57` 要求每个 bug 记 `CHANGELOG.md`，但仓库根无 `CHANGELOG.md`。
- `.env.example` 缺 `LIVING_STAGE_TEMPERATURE`（`settings.ts:63` 读取）与 `LIVING_STAGE_LLM=scripted`（`settings.ts:99`，测试/离线模式）等说明。
- `.gitignore` 只忽略 `*.db` / `*.db-*`，未整体忽略 `data/`（AGENTS 要求 data 不入库；当前无跟踪文件，但非 db 文件未来会入库）。
- 跟踪文档含本机绝对路径（`AGENTS.md:52`、`docs/audit/2026-12-29-st-overlap.md:9-10` 的盘符绝对路径）；测试占位 apiKey 可改名更明确。`docs/audit/2026-12-29-st-overlap.md` 引用的 README 行号/描述已过期（如称 README 不再以 ST 类比，但 `README.md:5` 仍有）。

## 6. 已核查且未发现问题的方面（覆盖摘要）

- **测试基线**：`npm test` 95/95 通过、0 skip/todo；22 个测试文件全部使用 `node:test` + `node:assert/strict`；未发现恒真断言、`child_process`/`spawn` 子进程、真实 LLM 或外网调用；HTTP 测试均 `closeAllConnections()`；数据库全用 `:memory:`；未发现测试依赖 `.env.local`。
- **FTS**：`buildSearchGrams` / `buildFtsQuery` 对特殊字符/超长/空串/Ext-B 等输入无语法错误；MATCH 用绑定参数；bm25 排序正常；设定增改删与 final 摘要的 FTS 同步、`memory`/recap 不进 FTS 且不写回均正确。
- **事件投影与不变量**：有序事件下 `replay` 与逐步 `apply` 一致；`cloneState` 不共享引用；`applyOperations` 不修改入参；不可逆 op（`introduceCharacter`/`addLocation`）按声明跳过；userOnly 角色对白在引擎与调用方均硬拒；死亡/在场校验在 cast 非空时生效（空 cast 例外见 P2-1）。
- **分支与仓储隔离**：`branchForRequest` / `resolveBranch` 校验分支属于剧本；用 B 的 URL 带 A 分支头被拒；repo 查询普遍带 `script_id`/分支作用域，未发现跨剧本读/改越权；director 草案查询带 `script_id`。删除章/场的 turn 引用检查、FTS/摘要清理存在（孤儿心声见 P3）。
- **静态托管**：`%2e%2e`、`..%2f`、`..%5c`、`%00` 等未能逃出 dist（`resolve` + `startsWith(distDir + sep)` 有效）；SPA 回退与 MIME 正常。未发现任意文件读/写。
- **冒险书导出**：HTML 所有插值经 `escHtml`，无 script/外链；Markdown 按设计不转义；分支归属校验；format 白名单。**角色卡导出/解析**：PNG 签名、chunk 长度/CRC、tEXt ccv3 优先/回退、CHARX 根 `card.json` 与路径字符限制、单条目大小、32MB 文件上限；导出无外链、不写库/不调 LLM；`Content-Disposition` 无 CRLF/引号注入（RFC 5987 细节见 P3）。
- **严格模式主流程**：`strict.ts` 单人上下文仅本人档案/状态、own knows 事实、公开场景与最近正文；TurnRunner 对非玩家/未归档/非 dead/missing/unconscious 的角色逐个调用、只取该角色 ≤2 条对白；失败不阻断；usage/manifest 记录；设置仅 `=== true` 生效、PUT 强制布尔。严格模式下 swipe 例外见 P2-7。
- **回顾 / persona**：第一人称 recap 素材仅玩家可知（knows 事实、线索标题、自身目标/携带/关系），不含未公开事实/线索 note/他人档案/第三方摘要；要求场/章 done；按 playerId 存储；快照按当前 `playerCharacterId` 附带或 null；PATCH 保留来源区间/model；persona 仅规则预算内注入、空档案上下文不变、字段截断上限正确；`.lspkg` 默认不带 persona。
- **`.lspkg` 基本往返**：14 个 JSON + `assets/cover.*`、sha256 清单、新 `scriptId`、branchId/turnId 映射、seqMap 重写 fromSeq / stateResult.eventSeq / diff[].seq / 摘要 turn 与 seq、按分支 baseState 重放快照、FTS 重建、数据库事务失败回滚；重复导入不覆盖。完整性/尺寸/字段问题见 P1-3、P1-4、P2-6。
- **LLM 适配器基本行为**：120s 超时、流式跨 chunk 行缓冲、`[DONE]`、非 SSE 回退 JSON、usage 映射、`max_tokens`/`reasoning_effort` 条件字段、`publicSettings` 不回显 key、凭据不写日志、错误不打印 Authorization；`buildChatBody` 统一；运行期无正文/密钥日志。
- **自动演出**：`autoRuns` 在 finally 清理、stop 校验 scriptId、按回合检查 cancelled/clientClosed、`send` 检查 destroyed、SSE 的 start/每回合/stop 事件与硬停止原因与文档一致（前端 StrictMode 问题见 P3）。
- **前端 XSS 面（除 P2-8 的样式/外链）**：全量搜索 `dangerouslySetInnerHTML` 仅常量 `SPRITE` 与 `renderMarkdown`（marked + DOMPurify，默认剥离 script/on*/javascript:，不含 target）；其余业务文本均 React 文本节点；`Icon` 的 `<use href>` 为常量；`api.ts` 全部方法与 server 路由/响应字段对齐；`e.currentTarget` 均在 await 前保存；受控输入与 `data-row` 读取正确；音频仅 WebAudio 本地合成、默认关闭、停止/清理正确；object URL 1s 后 revoke。
- **i18n 静态对齐**：EN 1000 条与源码 `__t` 字面量（943）+ 动态 key（57）双向核对：0 缺失、0 孤儿、0 占位符错配；`docs/i18n-glossary.md` 与 EN 1000/1000 一致；模块级映射在使用点调用 `__t`；运行中英文残留仅见 P3 所列。**行动建议 / 心声 / 视角**：建议接口不写库、`suggestionSeq` 丢弃过期响应、`speaker` 强制 playerId、切角色/分支/提交前重置；心声 Tab 仅我的视角、私密内容未入 blocks/事件；`view.ts` 纯函数保留原始 index，符合 AGENTS。
- **供应链/卫生**：fflate 0.8.4 MIT；React/Vite/marked MIT；DOMPurify MPL-2.0 OR Apache-2.0；TypeScript Apache-2.0；`node_modules/`、`data/*.db`、`dist/`、`.env.local` 未入库；无 `sk-` 真实密钥；锁文件含 integrity；M4 工坊在 `packages/` 无业务实现、文档未称已实现；Node 版本要求 ≥22.18 与实际相符。
- **其他前端**：面板/抽屉 `aria-modal`、Esc、720/940/1240 断点样式存在；主题/语言切换更新 `document.documentElement.lang` / `document.title`；`prefers-reduced-motion` 规则存在（对关闭抽屉的 Tab 聚焦问题见 P3）。

## 7. 修复优先级建议

**0）立即（安全红线 / 数据完整性）**
1. P0-1 原型污染：状态容器 null-prototype/Map + 全链路 ID 白名单 + 导入重放校验 + 回归测试。
2. P1-1 retry 原子化；P1-2 removeFact 逆操作；P1-3 `.lspkg` 必填清单与未知文件策略；P1-4 解压前限量；P1-5 Host/Origin/Content-Type 防护（先加同源/类型/Host 白名单，风险低收益高）。

**1）短期（数据一致性与信任边界）**
- P2-1 校验链收口；P2-2 预算记账；P2-3 撤销/回滚语义；P2-4 互斥/唯一约束/预占次数；P2-5 请求体与连接；P2-6 字段/引用校验；P2-7 swipe 校验与 strict；P2-8 导入渲染白名单；P2-9 前端请求令牌/取消；P2-12 章摘要分支；P2-13 多步事务；P2-14 密钥策略决策；P2-15 typecheck 与来源审计扩展。
- 为每个 P0/P1/P2 补回归测试（当前 95 项测试全绿，但均未覆盖这些路径）。

**2）中期（体验与工程卫生）**
- P2-10 / P2-11 前端交互与资源限制；P3 列表；README/ROADMAP/DESIGN 清理；`.gitignore` / `.env.example` / CHANGELOG；UI 可访问性。

## 8. 需要产品/维护者决策的点

1. **API key 存储**（P2-14）：改规矩（允许本机 SQLite/建议系统凭据库）还是改实现（不入库）？
2. **`addFact` 覆盖既有事实**：模型是否允许改写世界真相？若否，`validateOperations` 对已存在 factId 报 `fact-exists`，修订走显式用户/编辑 op。
3. **必带 1/2 的分项预算**：DESIGN §6 的 400/300 是「可截断上限」还是仅参考？需统一「必带永不裁」与「分项上限」的语义及 manifest 展示。
4. **撤销旧操作语义**：撤销旧回合的某个 op 是否应覆盖后来对同一字段的修改？如需保留后续修改，逆操作须按当前状态补偿/重放后续事件；recompute/retry 对回合后事件（尤其 user）如何处理也需定案。
5. **strict 模式下的 swipe / 重算 / 编辑**：属导演全知操作还是必须逐角色隔离？目前 swipe 按全知，需明确。
6. **本地服务安全边界**：是否接受给本地 API 增加 Origin/Host/Content-Type 校验（可能影响非浏览器第三方客户端，可保留配置开关或文档说明）。

## 9. 审计方法、覆盖与局限

- **分工**：五个并行子审计分别覆盖：引擎（`packages/engine`）；服务端文件/包（`package.ts`、`cards.ts`、`adventure.ts`、`summaries.ts`、`director.ts`、`review.ts`、`settings.ts`、`persona.ts`、`strict.ts` 隔离部分、`card-files.ts`）；服务端回合/HTTP（`server.ts` 全部路由、`engine.ts`、`llm.ts`、`turn-edit.ts`、`strict.ts`、`db.ts`、`repo.ts` 相关语义）；前端（`packages/web/src` 全部及样式）；规范/测试/来源审计/文档/供应链。主审另行阅读 `repo.ts`/`db.ts`/`server.ts`/`package.ts`/`adventure.ts`/`cards.ts`/`settings.ts`/`engine.ts`/`turn-edit.ts`/`state.ts`/`validate.ts`/前端关键段，并用隔离 PoC 独立复核。
- **验证方式**：基线 `npm test`、`npm run typecheck`；`npx tsc --listFilesOnly` + 临时 tsconfig（纳入 tests/scripts）；`npm run audit:source -- <SillyTavern 仓库路径>`（只读外部仓库）；临时脚本用 Node 26 直接运行 `.mts`（类型擦除）、内存 `node:sqlite`、随机端口 HTTP、`fflate` 构造/解析包。未修改仓库源码/测试；工作区在写入本报告前保持干净。
- **未覆盖/局限**：未调用真实 LLM 或真实网关；未做真实浏览器 E2E/DOM 复现（前端并发、StrictMode、可访问性、CSS 溢出为代码级/静态验证）；未做多进程同库并发/压力测试；未审计 `node_modules` 内部（fflate 只核对 `unzipSync` 的 1032× 与 `originalSize` 行为）；未逐条通读全部 1000 条英文译文与约 2500 行历史验收文档（只核对当前状态/规则/易漂移点）；来源审计为启发式（不做语义相似判定，未做 ST 文件逐文件人工比对，不排除语义复用，但本次未发现实际复用证据）；未运行 `accept:m0` / `build:web` / `m3-review`（会写 data/ 或需真实模型/浏览器，且审计只读）；未读取 `.env.local` 内容（避免接触真实密钥）。
- **过程说明**：审计开始时（2026-12-30 晚）Windows 沙箱授权失败，用户将权限切到完全访问后继续；未改动外部 DSH 插件目录 或 `<SillyTavern 仓库路径>`。

## 10. 附录：复现材料索引（临时目录，非仓库文件）

- **主审**：`<系统临时目录>/ls-audit-20261230/lead/poc.mts`（并发、retry、endRace、PATCH 场景、lspkg 哈希/字段、CSRF）、`poc2.mts`（retry 吞后续 user op、畸形场记、avatar 导入、空舞台）、`poc3.mts`/`poc4.mts`（重复建演示 500、旧 op 撤销覆盖）、`poc5-proto.mts`/`poc6-diag.mts`（lspkg 原型污染端到端与落库）。
- **子审计**：`verify_a.mjs`、`verify_b.mjs`、`verify_c.mjs`、`verify_d.mjs`（服务端 HTTP）；`verify-engine*.mts`（引擎）；`poc-package.mts` / `poc-pollution.mts` / `poc-bomb.mts` / `poc-charx.mts` / `poc-misc.mts`（包、摘要、导演、CHARX、CCv3）；`scan-i18n*.mjs` / `i18n-audit.mjs`（i18n）；`secret-scan.mjs`（敏感模式扫描）。
- **子审计原始报告（更细行号与证据）**：同目录 `engine.md`、`server-io.md`、`server-core.md`、`web.md`、`standards.md`；本报告为去重后的统一版。

---

*本报告由主审整合五个并行方向的结果并独立复核关键 P0/P1；所有“已确认”项均有代码位置与/或临时 PoC 支持，未复现的项已标注“待验证/代码推导”。*
