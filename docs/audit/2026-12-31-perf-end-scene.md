# 幕间 · PERF-7 结束本场等待体验实测（2026-12-31）

- **问题**：`POST /api/scenes/:id/end` 在返回前同步等待场末自动摘要（`maybeSummarizeAfterSceneEnd`）；若本章所有场次都已结束，还会串行生成章摘要。前端 `EndSceneModal` 点击「确认结束本场」后等待整个请求（按钮显示「结束中…」）。
- **环境**：Node 26.15 · 内存 SQLite · Magpie 网关 `deepseek/deepseek-flash` · `maxTokens=0` / `reasoning` 未设置（与之前性能实测同环境）。
- **方法**：`npm run perf:bench -- --real --scenarios end-scene,end-scene-mid`（每个场景先真实跑 1 个 setup 回合，再计时 `POST /api/scripts/:id/scenes/s1/end` 整个 HTTP 请求；`end-scene` 为本章最后一场，`end-scene-mid` 先在同章加一个未结束场次）。
- **工具扩展**：`scripts/perf-bench.mts` 新增 `end-scene` / `end-scene-mid` 场景（默认不联网，仅 `--real` 调用真实模型；内存库，不写 `data/`）。

## 实测结果（单次参考，模型延迟有波动）

| 场景 | 结束请求墙钟 | 摘要调用拆解 | 返回内容 |
| --- | --- | --- | --- |
| `end-scene-mid`（本章还有未结束场次，仅场摘要） | **1,874 ms** | `summary:scene` 1,869 ms（741 tok） | 场摘要生成，无章摘要 |
| `end-scene`（本章最后一场：场摘要 + 章摘要） | **4,411 ms** | `summary:scene` 1,187 ms（605 tok）→ `summary:chapter` 3,209 ms（1,073 tok），**串行** | 场摘要 + 章摘要，`summaryErrors=[]` |

- 结束本场的数据库事务本身可忽略（ms 级）；等待几乎全部来自同步摘要调用。
- 普通结束（仅场摘要）约 **1.9 s**；章末最后一场约 **4.4 s**，其中章摘要 3.2 s 占 73%。
- 前端确认弹层在请求期间一直保持「结束中…」，用户可感知到 2–4.5 s 的停顿；结束之后前端才 `loadSnapshot` 刷新。

## 结论 / 可选优化方向

1. **现状是否值得改**：普通场 1.9 s 尚可接受；章末最后一场 4.4 s 停顿明显，值得优化。
2. **低风险 · 并行生成场摘要与章摘要**：`generateChapterSummary` 只用本章各场可用回合正文（不读刚生成的场摘要，见 `summaries.ts`），两者无数据依赖；在 `maybeSummarizeAfterSceneEnd` 内用 `Promise.all` 并发，预计章末等待从 4.4 s 降至约 **3.2–3.5 s**（≈max(1.2, 3.2)），API 返回字段 / `summaryErrors` 语义 / 校验完全不变；需同步补并发 mock 测试（两段同时发起、错误仍分别归集、顺序无关）。
3. **体感更彻底 · 后台摘要**：先返回 `scene: done` 立即关闭弹层，摘要后台 best-effort 完成后通过既有快照 / 刷新读到；但这会改变「结束响应里同步带 `summary / chapterSummary / summaryErrors`」的既有 API 语义，前端需要轮询或事件刷新与失败提示路径，涉及 M2 摘要测试改造，风险与工作量明显更大，建议先做方案 2 并观察。
4. **不建议**：把摘要挪到用户之后打开回顾 / 摘要时才生成（会破坏 M2 长程记忆可用性）；关闭自动摘要（场末上下文会缺摘要）。

> 本轮仅实测与记录，未改动运行时代码；是否实施并行化 / 后台化待确认。

## 优化后复测（2026-12-31，已实施低风险并行化）

- 改动：`maybeSummarizeAfterSceneEnd` 在章末同时发起 `generateSceneSummary` 与 `generateChapterSummary`（两者只读当前分支回合正文，互不依赖），`Promise.all` 等待；返回字段与 `summaryErrors` 语义不变，错误仍按「场摘要 → 章摘要」顺序归集；`tests/m2-memory.test.mts` ②b 钉住并发（maxInFlight=2）与单段失败行为。
- 真实模型复测（同命令，2 次）：

| 场景 | 优化前 | 优化后第 1 次 | 优化后第 2 次 | 说明 |
| --- | --- | --- | --- | --- |
| `end-scene`（章末最后一场） | 4,411 ms | **2,434 ms** | **2,096 ms** | 墙钟 ≈ max(scene 2.42 s / chapter 1.97 s)、max(1.23 s / 2.08 s)，两段已重叠 |
| `end-scene-mid`（仅场摘要） | 1,874 ms | 1,041 ms | 1,273 ms | 单段无变化（摘要调用本身有波动） |

- 结论：章末最后一场结束等待从 ~4.4 s 降到 ~2.1–2.4 s（约 -45%～-52%）；API 返回 `summary / chapterSummary / summaryErrors` 与前端流程完全不变，无额外前端改动。
