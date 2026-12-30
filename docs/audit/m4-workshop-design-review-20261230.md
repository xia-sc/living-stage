# M4 剧本工坊设计评审（2026-12-30）

> 评审对象：[docs/M4-WORKSHOP.md](../M4-WORKSHOP.md) + [design/prototype/m4-workshop.html](../../design/prototype/m4-workshop.html)（+ 12 张截图、NOTES §10.21）。
> 评审方式：文档通读 + 对照现有代码（`types.ts` / `repo.ts` / `package.ts` / `context.ts` / `view.ts` / `App.tsx` / `llm.ts` / `strict.ts` / `server.ts`）+ 原型静态检查。
> 结论：**设计通过，可以进入实现**；有 8 处需在实现前定稿的修正 / 澄清（不改五步流程与视觉），§14 的 11 项建议全部通过（3 项带修正）。产品 owner 确认后把 §14 标为已定稿。

## 1. 已对照代码核实「可行」的前提

| 设计假设 | 核对结果 |
| --- | --- |
| 发布可一次性事务落库、0 回合 0 事件 | `repo.createScript`（`packages/server/src/repo.ts:65`）单事务写 meta / characters / locations / chapters / scenes / lore / threads / facts + snapshot seq 0，不写事件与回合；发布直接映射 `CreateScriptInput` 即可，无需新 repo 方法 |
| `ScriptMeta` 承载新字段、不动 schema | 字段在 `scripts.meta_json`（`packages/engine/src/types.ts:43`）；`updateScriptMeta`（`repo.ts:405`）用 `{...cur}` 保留未知字段，但按白名单逐字段更新，新字段需要显式加入；schema 仍 v8 |
| `.lspkg` 保留 `origin / tags / workshop` | **需改**：`package.ts:33` 的 `SCRIPT_FIELDS` 是导入白名单（`assertKnownFields`），不加会被拒绝；`manifest`（`package.ts:216`）可顺带带来源 |
| 人物秘密可放 `profile.privateNotes`，无新列 | `CharacterMeta.profile` 为任意 `Record<string, unknown>`（`types.ts:23`）；舞台 / 人物卡只渲染 `profile.role`（`App.tsx:1395/1516/1543`），不会误展示 privateNotes；我的视角他人卡 masked 已不渲染档案；编辑器人物 Tab 需补 privateNotes 编辑与显示 |
| 初始事实按 `knows` 注入、隐藏真相不进公开上下文 | 状态卡只按角色 `knows` 列事实内容（`context.ts:150`）；未结线索会把 `threads.note` 注入主演出 prompt（`context.ts:169`，M3 既定行为，靠提示词约束不剧透）；我的视角 UI 隐藏 note |
| 发布后进入第一场默认我的视角 | `view.ts` 的 `defaultViewMode` 按 `mode=immersive + playerCharacterId` 自动判我的视角，首次 `loadSnapshot` 初始化即可，无需额外锁定字段 |
| 原型可用 | 无外链资源（仅内联 SVG / data URI）；12 张截图齐全；与文档描述一致 |
| 模型调用可复用 | `LLMAdapter` 已有可选 `performDraft? / performReview?` 模式（`llm.ts:69–71`）可照抄；`summaryModel \|\| scribeModel \|\| stageModel` 档位现成 |

另：`.lspkg` 导入始终新建 `scriptId`，工坊 `workshop` meta 随 `script.json` 往返，不需要改事件 seq 映射。

## 2. 需在实现前定稿的设计修正（8 点）

1. **`starterFacts` 的初始 knows 归属含糊，且 `initialKnownFactRefs` 冗余。**
   §7.2 写「starterFacts 默认加入玩家初始 knows」，但：不设我的角色（导演模式）时给谁？`initialKnownFactRefs` 又只准引用 starterFacts，和「默认加入」重复，还多一个模型容易写错的引用字段。
   **建议**：删掉 `initialKnownFactRefs`，规则定死为「公开事实 = 全体公知」：每个 cast 初始 `knows` = 全部 `starterFacts` ∪ 自己名下的 `hidden.facts[].knownByRefs`。模型少填一个字段，校验少一类错误。
2. **`hidden.secrets.ownerRef` 语义与 playable 约束冲突。**
   §8.3 规定 playable 不得出现在 `secrets.ownerRef`，等于禁止「玩家角色自己就是秘密对象 / 身世反转」（悬疑最常见的钩子）。
   **建议**：secrets 改为 `{ ref, subjectRef, text, knownByRefs }`（或保留 `ownerRef` 但在文中明确定义为「谁知道」）：**playable 不得作为知情者（`knownByRefs`），但可以作为秘密对象（`subjectRef`）**；校验只约束知情，不约束 subject。
3. **隐藏事实可能永远不进任何上下文。**
   状态卡的 facts 只在某角色 `knows` 中才出现（`context.ts:150`）；若某条 `hidden.facts` 没人 knows、也没写进任何 `thread.note / secret / revealPlan`，主演出模型永远看不到这条真相，后续无法一致地铺垫或揭晓。
   **建议**：发布前确定性校验加 **warning（非阻断）**：每条 hidden fact 至少被一位 NPC know，或被某条 thread note / secret / revealPlan 提到；提示词同步要求。
4. **隔离校验的误报。**
   隐藏文本通常含角色名 / 地名（例：「白禾知道账簿的下落」），公开区也有「白禾」；裸子串或 8 字重合会误报。
   **建议**：口径写成唯一算法——先把 public / hidden 两侧统一 mask 掉 cast 姓名 / 别名、地点名、starterFacts 原文，再去空白标点规范化，按「连续 ≥ 8 字重合或 ≥ 80% 覆盖」判定；正反例写进 `parse/validate` 纯函数测试。语义级改写泄露仍靠提示词 + 重试 + 人工抽检（文档已写，保留）。
5. **发布幂等不建服务端内存表。**
   §7.3 / §9 的「409 或返回已创建 id」需要落点。**建议**：把 `workshop.draftId` 写进 meta（本来就有）；publish 先按 `meta.workshop.draftId` 查现有剧本，命中直接返回同一 `{scriptId, branchId, firstChapterId, firstSceneId}`（200，幂等），未命中再 `createScript`；并发由事务 + 查重兜底。重启后仍幂等。
6. **重抽的「已编辑」判定与上一版恢复。**
   别用「touch 过」布尔（改回原值后仍被锁）。**建议**：每个区块 / 字段保存 `generatedBaseline`，`edited = 当前值 !== baseline`；单区重抽只覆盖 `edited=false` 的字段，覆盖后刷新 baseline；整卡重抽先把当前草案压入本地 `previousDrafts`（≤3 份）再生成。上一版恢复、离开确认都只走 localStorage，不写 DB。
7. **工坊是第 4 个顶层视图，设计稿未写。**
   当前首页三视图 `home | intro | stage`（AGENTS.md / `App.tsx`）。**建议**：明写新增 `view: "workshop"`（或全屏 overlay）及与「新建剧本」弹层第三张卡的跳转关系；实现时同步更新 AGENTS.md 的视图约定。
8. **命名与配套（次要，不阻断）**：
   - `ScriptMeta.origin` 与既有 `chapters.origin / scenes.origin`（`manual | generated`）同名不同义，建议 ScriptMeta 用 `source: "manual" | "demo" | "workshop"`；若保留 `origin`，`.lspkg` manifest 与类型注释必须区分，避免编辑器混淆。
   - `tags` 需首页卡片 + 编辑器资料编辑支持（现有资料编辑没有 tags 字段，属新增小改动）。
   - `workshop` meta 不含封面，localStorage 3 份无配额压力。
   - 发布后 `createScript` 建的章节 / 场景 origin 走默认 `manual`（createScript 的 INSERT 未写 origin 列），与工坊来源记录（meta.source）不冲突，不必改表。

## 3. §14 待确认决策逐条评审意见

| # | 决策点 | 评审意见 | 说明 |
| --- | --- | --- | --- |
| 1 | 选了我的角色是否强制沉浸 | **通过**（按文档建议） | 默认 immersive；允许切导演剧本文本，但 mode=director 时默认导演视角（与 `view.ts` 现状一致） |
| 2 | 是否必须选我的角色才能发布 | **通过** | 不强制；不设 → mode=director / 导演视角；发布校验拒绝「immersive 但无我的角色」 |
| 3 | 抽卡 2 次还是 1 次 | **通过（2 次）** | 失败只重试失败阶段；重抽 public 区后重跑隔离校验；重抽单区 1 次调用 |
| 4 | 人物秘密落 `profile.privateNotes` 还是新字段 | **通过（privateNotes）** | 无 schema 变更；编辑器人物 Tab 可编辑；我的视角不显示 |
| 5 | 新 meta 字段放 meta JSON 还是 schema v9 列 | **通过（meta JSON）** | 保持 v8；必须同步 `types.ts / updateScriptMeta / package.ts SCRIPT_FIELDS / manifest / .lspkg 往返测试`；建议字段名 `source`（见修正 8） |
| 6 | 本地草稿份数 / 服务端会话 | **通过** | localStorage 列表 ≤3 份 + `schemaVersion`；MVP 无服务端会话 |
| 7 | 是否生成开场回合 | **通过（不生成）** | 0 回合 0 事件，不伪造只追加历史 |
| 8 | 是否生成首页封面 | **通过（不生成）** | 留空渐变，编辑器可后补 |
| 9 | 是否放宽知情角色为可扮演 | **通过 + 修正** | MVP 保持只允许不知情角色；但 **playable 可作为秘密的 subject，不可作为 knower**（修正 2）；可多位 playable，不得为凑数放宽 |
| 10 | 输出语言是否独立于界面语言 | **通过** | `seed.language: zh \| en` 独立；prompt 强制输出语言；长度上限统一按字符 |
| 11 | `playable` 生成方式 | **通过 + 修正** | 模型标记 + 校验兜底；兜底用确定性派生：`eligible = cast 中 knows 不含 hidden 的角色`，若模型标记 ∩ eligible 为空 → 取首个 eligible（优先 lead）；保证 ≥1 且不把知情 NPC 标为可扮演 |

## 4. 实现阶段触点清单（供开工核对）

- 类型 / 数据：`packages/engine/src/types.ts`（ScriptMeta.source/tags/workshop）。
- 服务：`repo.ts`（updateScriptMeta 合并新字段）、`package.ts`（SCRIPT_FIELDS + manifest）、`llm.ts`（`performWorkshopPremise? / performWorkshopTruth?`，OpenAI 走 summaryModel，脚本化适配器给确定性草案）、新 `packages/server/src/workshop.ts`（parse / validate / isolate / mergeLocks / publish 映射）、`server.ts`（`/api/workshop/draw` SSE、`/redraw`、`/validate` 可选、`/publish`；沿用 Host / Origin / JSON 头 / 体积限制）。
- 前端：新 `packages/web/src/workshop.tsx` + `App.tsx` 第 4 视图 + 「新建剧本」第三张卡（`manage.tsx`）+ localStorage 草稿；新文案全量 `__t` + `i18n-en.ts` + `docs/i18n-glossary.md`；首页 tags / 来源标注；编辑器人物 Tab 的 privateNotes。
- 测试：新 `tests/m4-workshop.test.mts`（按设计稿 §11.2）+ 扩 `m3-i18n` 词表检查；改完 `npm test` / `npm run typecheck` / `npm run build:web`。
- 真实模型冒烟：`docs/audit/m4-workshop-<日期>.md`（3 个 seed + 人工复核）。

## 5. 评审结论

- 设计文档与原型自洽、可实施，复用面成立；五步流程、公开 / 隐藏分离、`playable` 约束与现有 M3 体验层一致。
- 上述 8 点修正与 §14 11 项决议确认后即可开工；无需新增 schema 列、无需新依赖、无需兼容层。
- 评审后待办：~~owner 确认 → 更新 `M4-WORKSHOP.md` §14 为「已确认」~~ → **2026-12-30 已确认：8 点修正已合入 `docs/M4-WORKSHOP.md`，§14 已定稿，进入实现。**
