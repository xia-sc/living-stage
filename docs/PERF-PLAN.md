# 性能优化规划（2026-12-31）

> 基线来自真实模型实测：[docs/audit/2026-12-31-perf-hotspots.md](audit/2026-12-31-perf-hotspots.md)（Magpie · `deepseek/deepseek-flash`，内存库，单次参考值）。本文件只排优先级与验收口径；具体实施逐项提交并补实测记录。
> 已落地：严格知识模式角色单人调用与主演出并发（2 角色严格回合 10.7 s → 9.4 s，`9e8ad0b`）。
> PERF-1 收尾（模型对比 + truth 并行拆分）的详细规划见 [docs/PERF-1-PLAN.md](PERF-1-PLAN.md)。

## 基线速览

| 链路 | 耗时 | 结论 |
| --- | --- | --- |
| 普通回合（主演出流式 + 场记） | ~6.7 s（stage 4.0 + scribe 2.7；首字 ~1.6 s） | 核心路径；场记依赖主演出正文，串行必要 |
| 严格知识模式（2 NPC） | ~9.4 s（优化后；main 5.9、strict 1.1/1.2 并发、scribe 3.5） | 主要调用已并发；需上限与限流保护 |
| 行动建议 / 场次摘要 / 收尾建议 | 2.3 s / 1.2 s / 1.3 s | 按需且不阻塞正回合，无需优先优化 |
| 工坊轻量抽卡（premise → truth） | **~70.6 s**（premise 22.3 + truth 48.3） | **最大热点**；truth 单次占 68% |
| 服务端 CPU / SQLite（上下文 / 投影 / 重放 / FTS） | <0.2 ms/op | 不是瓶颈，不做缓存 / 索引改造 |

## 优先级总览

| 编号 | 事项 | 优先级 | 预期收益 | 工作量 | 风险 |
| --- | --- | --- | --- | --- | --- |
| PERF-1 | 工坊抽卡延迟（尤其 truth） | P1 | 最高（目标同模型 P50 降 ≥30%） | M–L | 中（输出截断 / 质量下降需评估） |
| PERF-2 | 固定可复现的真实模型基准脚本 + 回合耗时可观测 | P1 | 支撑所有优化验收 | S | 低（默认不跑真实模型） |
| PERF-3 | 严格模式并发上限、限流与失败重试加固 | P1 | 多角色场景稳定，避免 429 放大延迟 | S–M | 低 |
| PERF-4 | 场记 / 主演出提示词与 token 瘦身、流式体验 | P2 | ~10–20% 核心回合耗时 | M | 中（不得降低校验正确率） |
| PERF-5 | 两章完整弧光工坊 3 次调用基线 + 时间提示校准 | P2 | 可见预期准确、复用 PERF-1 优化 | S | 低 |
| PERF-6 | 前端首屏包体 / 长回合流渲染 | P3 | 本地启动与长会话顺滑 | S–M | 低 |
| PERF-7 | 按需接口与场末摘要的感知等待 | P3 | 体感小幅提升 | S | 低 |

## PERF-1 · 工坊抽卡延迟（P1，最高优先）

**现状**：轻量模式 2 次调用 ~70.6 s，其中 `truth` 48.3 s；两章完整弧光 3 次调用预计更久；已有 SSE 阶段进度、后台继续 / 取消与「生成模型（可选）」下拉。

**计划步骤（按顺序，每步先量后改）**：
1. **补基线**：固定 3 个 seed（悬疑 / 温情 / 荒诞）分别跑轻量 2 次与两章 3 次，记录每次调用耗时 / completion tokens / 重试次数 / 校验失败率；对比候选模型（当前 4 个模型）在同一 seed 上的 P50 延迟，给出推荐模型（不改默认档位前先记录）。
2. **Truth 输出预算与提示词瘦身**：检查 `performWorkshopTruth` 的 system / user prompt 与输出字段（hidden facts / threads / secrets / ending / revealPlan），在保持契约与校验不变的前提下压缩重复说明、要求简洁文本；评估给 summaryModel / truth 设置安全 `max_tokens` 或结构化截断重试策略（**注意**：截断 JSON 会触发重试，必须先把上限设得足够宽并测 P90，不能把失败率抬高）。目标：同模型 `truth` P50 降 ≥30%，校验失败率不升。
3. **必要时拆 truth 并行子调用（仅当 2 不足）**：若单次 truth 仍 >25 s，评估拆为两个互不依赖的调用（如公开/隐藏事实与线索 secrets 一组；`ending` + `revealPlan` 一组，均只依赖 public/chapters），`Promise.all` 合并后再走现有归一化 / 隔离 / 可达性校验；需先确认 ref 与 `revealPlan` 映射不引入新失败模式，并保留单调用作为回退。
4. **前端预期**：抽卡进度层显示已等待秒数 / 当前阶段耗时（已有 5 段阶段与说明）；根据第 1 步实测校准轻量 / 两章的成本提示文案（当前提示 10–30 s / 30–60 s，真实模型可能更久）。

**验收**：同模型同 seed 轻量抽卡 P50 ≤45 s（或相对基线降 ≥30%），两章模式相对新基线不回归；校验失败率不升；SSE phase 顺序与取消 / 后台继续行为不变；`tests/m4-workshop*.test.mts` 全过 + 补一条并发子调用（若做）纯函数测试。

**不做**：不为了速度降低 playable / 隔离 / 引用校验强度；不把生成改为非结构化流式直出（必须经现有校验与可编辑草案）。

## PERF-2 · 可复现基准与回合耗时字段（P1）

**目的**：这次数据来自一次性脚本；后续优化需要可重复对比。

- 新增 `scripts/perf-bench.mts`（或 `scripts/perf-hotspots.mts`）：内存库 `createScript(demoInput())`，可指定 `--model` / `--scenarios turn,strict,suggestions,summary,wrap-hint,workshop`；默认需显式开关（如 `PERF_REAL=1`）才发真实模型请求，输出 Markdown 表并可选写入 `docs/audit/perf-YYYYMMDD.md`；**不进入 `npm test`**、不修改 `data/`。
- 回合 manifest 增可选耗时字段（如 `timings: { stageMs?, firstTokenMs?, strictMs?, scribeMs?, totalMs? }`），仅结构日志 / 观测，不改变提示词、事件与状态；上下文检查器 / 回合元信息不展示正文。
- 基线 / 回归：优化前后用同一 seed 与模型跑两次取中位数，把结果写进对应 audit 记录。

**验收**：脚本可独立运行并退出清理；`npm test` / `typecheck` 不依赖网络；manifest 字段不影响现有断言。

## PERF-3 · 严格模式并发上限与限流加固（P1）

**现状**：角色单人调用已与主演出并发；当前对全部 eligible 角色一次性 `Promise.all`（最多 6 个）。

- 加并发上限（建议 4，常量集中配置），超出排队；结果仍按 `eligibleIds` / cast 顺序合并，`strictCharacters` 顺序不变。
- 为角色单人调用失败重试增加轻量退避（如 200–400 ms，仍每角色最多 2 次尝试）；对 429 / 网络错误更友好，不改变失败降级语义（失败记 `failed` 不阻断回合）。
- 用 4–6 名在场 NPC 的场次实测并发前后耗时与失败率；目标：6 NPC 场景总耗时近似 `max(main, strictBatch) + scribe`，不因并发出现批量 429 失败。
- 测试：在 `tests/m3-strict.test.mts` 增加并发上限（4+ 角色最多同时 N 个在途）与退避 / 顺序 / 失败降级的确定性 mock 测试（不 sleep 过久，可用假定时器或注入 retryDelay）。

**验收**：已有 4 条严格测试保持通过 + 新测试；不改变 SSE phase 顺序、合并顺序与 `usage.strict` 汇总。

## PERF-4 · 核心回合提示词与流式体验（P2）

**现状**：普通回合 stage ~4.0 s + scribe ~2.7 s；首字 ~1.6 s。场记 promptTokens ~1.4k、completion ~0.5k；主演出 promptTokens ~1k、completion ~0.6k。

- 先量 prompt token 构成（系统固定段 / 状态卡 / 最近正文 / 场记 schema 重复说明），找出可无损压缩的冗余说明；目标场记 prompt/completion tokens 降 ~15–20%，主演出提示词不删关键规则（我的视角、第二人称、演出打磨、严格知识等）。
- 评估 `max_tokens` 合理上限与 `reasoning` 档位对延迟 / 成本的影响（只用配置验证，不改默认；在模型设置提示里记录建议）。
- 调查 prompt 前缀缓存：确认系统消息中稳定前缀（规则 / 世界观）顺序是否利供应商缓存；若网关返回 cached tokens，记录命中率，不做投机改造。
- 流式：保持 40 ms 预览节流；首字延迟属供应商 TTFT，前端已立即显示等待态，无客户端可优化项。
- 测试：更新受影响提示词断言；保持证据校验、确定性校验与所有状态不变量。

**验收**：同模型同场景回合 P50 降 ≥10%（或不劣化且 token 降 ≥15%）；校验失败率不升；`tests/` 全过、`typecheck`、`build:web`。

## PERF-5 · 两章完整弧光工坊基线（P2）

- 为两章 3 次调用（premise → scenes → truth）补真实模型基线（与 PERF-1 同一批 seed），记录各阶段耗时 / tokens / 重试。
- 校准抽卡页成本提示（当前 30–60 s）与实际耗时 / 模型选择的关系；可在 `workshop.tsx` 显示当前所选模型与已等待秒数（不改变流程）。
- 若 PERF-1 的 truth 优化或并行拆分落地，两章模式同样受益并回归。

**验收**：两章真实模型冒烟记录进 `docs/audit/`；提示文案与实测一致；`tests/m4-workshop-arc.test.mts` 通过。

## PERF-6 · 前端首屏包体与长会话渲染（P3）

- 当前 Vite 构建主 JS ~708 KB（gzip 223 KB），有 chunk >500 KB 警告；本地应用首开慢于热刷新。
- 评估按需加载 `workshop.tsx`、`manage.tsx`（编辑器 / 导入 / 事件 / 分支弹层）与 `director-panel.tsx`；拆分后检查首屏加载与 Vite 警告。
- 若长会话（>100 回合）滚动 / 切换卡顿，再评估回合列表窗口化或静态块缓存；先量后用，不做无数据重构。
- 不引入新 UI 依赖；不改交互与视觉。

**验收**：首屏主 chunk ≤500 KB（或明确记录收益不足）；`build:web` 通过；`tests/m3-i18n.test.mts` 通过。

## PERF-7 · 按需接口与场末感知等待（P3）

- 行动建议（2.3 s）、摘要（1.2 s）、收尾建议（1.3 s）都已异步 / 按需且不阻塞正回合，保持现状；补一条「正回合不等待建议 / 摘要」的回归断言即可。
- 调查结束本场（`POST /scenes/:id/end`）是否等待自动摘要导致点击后多等 ~1–3 s；若体感明显，评估先返回结束结果、摘要后台 best-effort 完成并刷新（需保持失败回传 `summaryErrors` 的既有语义 / 测试）。

**验收**：不破坏 M2 摘要与 M3 回顾测试；如改为后台完成，需有状态刷新路径与回归测试。

## 建议顺序与里程碑

1. **阶段 A（先量）**：PERF-2 基准脚本 + 回合 timings；跑一次完整基线（含两章工坊）。
2. **阶段 B（最大收益）**：PERF-1 truth 瘦身 / 输出预算 → 若仍慢再拆并行；PERF-5 两章基线校准同步。
3. **阶段 C（稳定性）**：PERF-3 严格模式并发上限 / 退避 + 多角色实测。
4. **阶段 D（核心路径）**：PERF-4 提示词 / token 瘦身与缓存调查。
5. **阶段 E（打磨）**：PERF-6 前端拆包 / 长会话、PERF-7 感知等待；按实测决定是否动手。

## 明确不做 / 不做优化

- **不并行主演出与场记**：场记必须基于主演出正文与 evidence 做确定性状态校验，并行会破坏校验与状态一致性。
- **不缓存 / 跳过模型输出**：每次生成仍走完整校验、重试与落库流程；不把模型结果直接当状态。
- **不做服务端 CPU / SQLite 优化**：实测 <0.2 ms/op，瓶颈全是模型延迟。
- **不为了延迟削弱**：我的视角 / 严格知识隔离 / 隐藏真相隔离 / playable / 可编辑草案与用户确认边界都不改。
- **不新增重型依赖**：基准脚本与优化只用 Node 内置与现有库。

## 进展（2026-12-31 第一轮）

- **PERF-2 已完成**：`scripts/perf-bench.mts` + `npm run perf:bench -- --real`（默认不联网，内存库不写 `data/`，支持 `--model / --scenarios / --out`）；回合 manifest 增 `timings`（stageMs / firstTokenMs / strictMs / scribeMs / totalMs），由 `tests/m3-strict.test.mts` ⑤ 钉住。
- **PERF-3 已完成**：`strictConcurrency` 默认 4 的 worker 池限制在途角色调用 + `strictRetryDelayMs` 默认 150 ms 重试退避，结果按 cast 顺序合并；测试 ⑤ 验证同时在途 ≤2（传 strictConcurrency=2）与顺序 / 用量 / timings。
- **PERF-1 第一轮**：`buildWorkshopTruthPrompt` 改送 `compactPublic`（去掉 style / narratorTone / rules / 部分人物与场次冗余字段）+ 输出「篇幅精简」约束；真实模型实测轻量抽卡 **45.1 s**（premise 16.1 s + truth 29.0 s，较基线 70.6 s 下降约 36%）、两章弧光 **65.2 s**（premise 15.9 + scenes 19.2 + truth 30.1）。仍待模型对比与（若需要）并行 truth 子调用。
- **PERF-5 基线**：两章弧光已进基准脚本，基线见上；前端「10–30 s / 30–60 s」成本提示仍待按模型校准。
- 其余（PERF-4 提示词瘦身、PERF-6 前端拆包、PERF-7 感知等待）未动。

## 进展（第二轮 · PERF-4 提示词瘦身）

- 新增 `buildScribePrompt`（纯函数）：在场角色完整状态卡、其余角色精简 `id@location/aliveStatus`，并压缩场记系统说明；demo 场景 system 2,662 → 2,204 字（-17%）。
- `buildStagePrompt` 压缩重复措辞（保留【演出打磨】【我的视角】【第二人称叙述】【用户角色】与全部硬规则）：附加规则 1,114 → 967 字（-13%）。
- 真实模型实测（`docs/audit/2026-12-31-perf-round2.md`）：普通回合 prompt tokens 2,357 → 2,099（-11%），total tokens 3,445 → 2,934（-15%）；严格模式 total -13%；校验 / 状态 / 事件不变，`tests/m3-review.test.mts` ⑥ 钉住。
- `max_tokens` / `reasoning` 已有配置，不改默认；前缀缓存命中率因网关未返回 cached tokens 未测，不做投机改造。

## 进展（第三轮 · PERF-5 完成）

- 前端工坊成本提示按真实实测校准：轻量 30–60 秒、两章弧光 60–120 秒（原 10–30 / 30–60 与实测 45.1 s / 65.2 s 不符），并注明视所选模型；抽卡弹层同口径。
- 抽卡弹层与「正在后台抽卡…」chip 显示当前模型与「已等待 N 秒」（每秒刷新，仅展示，不改 SSE 阶段 / 取消 / 后台继续流程）；i18n 文案与 glossary 同步，`build:web` 已更新 dist。

## 进展（第四轮 · PERF-6 完成）

- `App.tsx` 懒加载 `Workshop`、`manage.tsx` 全部弹层与 `EventsPanel`（`React.lazy` + `Suspense`，接口不变）；`vite.config.ts` 用 `rolldownOptions.output.codeSplitting.groups` 拆出 react / markdown chunk。
- 构建：主应用 JS 709.8 kB（gzip 223 kB）→ 261.5 kB（gzip 88 kB）；react 217.5 kB、markdown 104.6 kB、workshop 61.2 kB（按需）、manage 67.3 kB（按需），>500 kB 警告消失；`npm test` / `typecheck` / `build:web` 通过。
- 长会话窗口化：暂无 >100 回合实测卡顿证据，按「先量后用」暂不做。

## 进展（第五轮 · PERF-1 收尾：模型对比完成、并行拆分否决）

- 新增矩阵工具 `scripts/perf-workshop-matrix.mts`（`npm run perf:workshop-matrix -- --real --stage m1|m2|m3`；内存库 / 不写 data/ / 固定 3 seed）。
- 实测结论（[docs/audit/2026-12-31-perf-workshop-matrix.md](audit/2026-12-31-perf-workshop-matrix.md)）：`deepseek/deepseek-flash` 仍是最佳（轻量 P50 40.3 s / truth P50 17.7 s / 首轮 100%；两章 P50 65.9 s）；openkodo 首轮 67% + P90 78.4 s，opencode-go 较慢，commandcode / auto 冒烟即淘汰。
- truth 两路并行拆分经真实模型验证无稳定延迟收益（两章 truth P50 25.2 vs 24.4 s；轻量 23.7 vs 22.5 s），tokens 两章 +41%，已回退实验代码，保留单调用。
- PERF-1 完成；前端提示 30–60 / 60–120 秒与实测一致。

## 进展（第六轮 · PERF-7 实测完成，待决定是否优化）

- 扩展 `scripts/perf-bench.mts` 场景 `end-scene`（本章最后一场 → 场摘要 + 章摘要）与 `end-scene-mid`（同章还有未结束场次 → 仅场摘要）；实测记录 [docs/audit/2026-12-31-perf-end-scene.md](audit/2026-12-31-perf-end-scene.md)。
- 实测：普通结束等待 **1.87 s**（仅 `summary:scene` 1.87 s）；章末最后一场 **4.41 s**（`summary:scene` 1.19 s + `summary:chapter` 3.21 s 串行）；数据库事务可忽略。
- 评估：章末停顿明显值得优化但本轮未改运行时代码；首选低风险并行化（场摘要与章摘要无数据依赖，`Promise.all` 预计 4.4 → ~3.2 s，API / `summaryErrors` 语义不变）；后台摘要需改同步响应语义与前端刷新路径，风险更高，后置。

## 进展（第七轮 · PERF-7 完成：场末摘要并行）

- `summaries.ts` 的 `maybeSummarizeAfterSceneEnd` 改为场末同时发起场摘要与章摘要（两段输入都来自当前分支回合正文，互不依赖）；返回字段 / `summaryErrors` 语义不变、错误顺序仍为场→章；`tests/m2-memory.test.mts` ②b 钉住并发与单段失败。
- 真实模型复测：章末最后一场结束等待 4,411 ms → **2,434 / 2,096 ms**（约 -45%～-52%，墙钟 ≈ max(场摘要, 章摘要)）；普通结束（仅场摘要）约 1.0–1.3 s。前端无改动。
- 后台摘要方案仍不做（需改同步响应语义与前端刷新路径，收益小于风险）。
