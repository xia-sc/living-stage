# 幕间 · 真实模型性能热点实测（2026-12-31）

- **目的**：用真实模型跑核心链路，找出延迟热点并判断是否值得优化。
- **环境**：Node 26.15 · 内存 SQLite（`openDatabase(":memory:")`）· 本机 Magpie 网关 `http://127.0.0.1:3425/v1` · 主演出 / 场记 / 摘要均使用 `deepseek/deepseek-flash`，`maxTokens=0`、`reasoning` 未设置。单次实测，模型延迟本身有波动，数字仅作量级参考。
- **方法**：`repo.createScript(demoInput())`（0 回合）→ 设为 immersive + 我的角色雷伊 → `TurnRunner` + `openAIAdapter`（外层计时包装）；行动建议 / 场次摘要 / 收尾建议经 `createApp` 临时端口真实 HTTP 调用；CPU 微基准 500 次平均；工坊调用 `drawWorkshopDraft` 轻量模式（premise → truth 2 次调用）。
- **数据文件**：临时脚本已删除，不修改 `data/`。

## 实测结果

| 场景 | 墙钟耗时 | 分项（真实模型调用） | Token / 备注 |
| --- | --- | --- | --- |
| 普通回合（主演出流式 + 场记） | 6,720 ms | stage 4,030 ms · scribe 2,682 ms | stage 1,581（p971/c610）· scribe 1,864（p1386/c478）· 377 字 |
| 流式首字延迟 | 1,557 ms | 首个非空 chunk 1,557 ms（总 5,256 ms 的另一回合） | 250 chunks / 454 字 |
| 行动建议（`POST /suggestions`） | 2,341 ms | suggestions 2,330 ms | 3 个选项 |
| 场次摘要（`POST /scenes/s1/summary`） | 1,223 ms | summary 1,218 ms | 97 字 |
| 收尾建议（`POST /wrap-hint`） | 1,334 ms | wrap-hint 1,332 ms | — |
| 严格知识模式（优化前） | 10,748 ms | main 6,392 · strict:mira 814 · strict:sela 1,299（串行）· scribe 2,239 | 4,349 tokens（stage 1,548 + strict 1,082 + scribe 1,719） |
| 严格知识模式（优化后） | 9,383 ms | strict:mira 1,131 / strict:sela 1,236 与 main 5,853 并发 · scribe 3,515 | 5,239 tokens；主要收益是串行的 strict 段（~2.1 s）与主演出重叠，角色越多收益越大 |
| 工坊轻量抽卡（premise → truth） | 70,568 ms | premise 22,287 ms · truth 48,266 ms | 1 章 1 场 5 人物；SSE 已有阶段进度与取消 |
| CPU 微基准 | — | buildContext 0.039 ms · stateAt 0.086 ms · verifyReplay 0.191 ms · retrieveLore 0.024 ms（每 op） | 服务端 CPU / DB 不是瓶颈 |

> 注：场次回顾（recap）与场次草案（director draft）在 0 回合未结束场次下按规则返回 400，未做真实调用；已有 SSE 进度 / 取消的工坊与自动演出按设计仍为串行多次调用。

## 热点结论与优化

1. **已优化 · 严格知识模式并发**：原实现主演出完成后逐个 `await` 角色单人调用；现改为各角色单人调用与主演出**并发发起**（`Promise.all`），完成后按 `eligibleIds` / cast 顺序合并对白、记录 `strictCharacters` 与汇总 `usage.strict`，`onPhase("strict")` 仍在主演出完成后、scribe 前发出（SSE 阶段顺序不变），主演出失败 / 中止时先 `await` 收尾避免悬挂请求。`tests/m3-strict.test.mts` ④ 用并发 mock 钉住。实测 2 名角色从 10.7 s → 9.4 s（波动内约省 1.3–2 s；角色更多时收益更大）。
2. **最大热点 · 工坊抽卡（~70 s）**：两次 summaryModel 调用（尤其 truth ~48 s）是当前最慢链路。已有阶段进度 / 后台继续 / 取消与「生成模型（可选）」；后续可评估选择更快模型、压缩 truth 输出结构或提示词、限制 maxTokens，或把非依赖的附带文本拆出。本轮不改，避免牺牲生成质量。
3. **核心回合串行是必要的**：主演出流式首字 ~1.6 s、整回合 ~5–7 s；场记依赖主演出正文与证据校验，不能并行（除非放弃确定性证据校验 / 改校验模型，不建议）。成本主要在模型延迟，不在服务端。
4. **按需调用（建议 / 摘要 / 收尾建议）1–2.3 s**：均不阻塞正回合（建议在正回合成功后才异步请求），无需优化；不要把它们并入正回合同步流程。
5. **CPU / DB 可忽略**：上下文编译、状态投影、重放校验、FTS 检索均 <0.2 ms/op；没有值得做的服务端缓存 / 索引改造。
6. **展示层已做对的事**：`extractStagePreview` 40 ms 节流 + 结束补发，流式等待体验明显好于整段等待；状态卡与事件流不压缩，上下文有 3500 token 上限，成本不会随回合线性膨胀。
