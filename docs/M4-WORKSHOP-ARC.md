# M4 剧本工坊 ·「两章 · 完整弧光」规划稿

> 状态：**已实现（2026-12-30）**。对应第 1 步「两章 · 完整弧光」chip（已启用）。
> 依赖：M4 剧本工坊 MVP（`docs/M4-WORKSHOP.md`，已实现）+ M2 摘要 / 动态章节导演（M3-A）。§12 十项决策已由产品 owner 确认（按本稿建议执行）。实现记录见 §14。

## 1. 一句话与边界

**一句话**：用户在第 1 步选「两章 · 完整弧光」后，工坊生成一个**两章、共 4–6 场**的剧本种子：公开区含两章标题 / 目标 / 公开梗概与全部场次（地点 / 时间 / 氛围 / 目的 / 进入退出条件 / 在场人物 / 结构节拍），隐藏区含跨章隐藏事实、线索真相、人物秘密、带章场引用的揭晓节奏与终局真相（hidden ending）；确认后事务创建 2 章 N 场（全部 `open`、0 回合 0 事件），从第一场开始游玩。

**核心目标**
- 从「可玩第一场」升级为「可玩一个完整故事弧」：起势 → 升级 / 反转 → 高潮 → 收束都有预置的章场结构与终局方向。
- 保持 M4 已确认的所有边界：公开 / 隐藏物理分离、隔离校验、`playable` 约束、发布前不写库、0 回合 0 事件起步、不自动结束场次 / 不替玩家做决定。
- 轻量模式（一章一场）完全保持不变；两种长度共用同一套草案 / 校验 / 发布 / 重抽机制（仅章场数量与调用次数不同）。

**明确不做（本期）**
- 不生成正文 / 开场回合 / 自动演出；不自动结束任何章 / 场。
- 不做多结局 / 分支剧情图；不做三章以上长剧本；不做自动写整本小说。
- 不在游玩上下文里注入整份弧光大纲（当前只按场注入；防止剧透与挤占预算）。
- 不生成封面 / 插图 / 配音；不做服务端会话草稿。
- 章节 / 场次仍由 `ScriptMeta.source=workshop` 标记来源；不新增 schema 列（仍 v8）。

## 2. 用户流程（与 MVP 的差异）

1. **Step 1 灵感种子**：启用「两章 · 完整弧光」chip（去掉「规划中」与 disabled），与「一章一场 · 轻量」单选；默认仍为轻量（成本更低）。选择两章时提示「约 3 次摘要档位模型调用 · 30–60 秒」，进度层与阶段说明切换为 5 段（见 §6）。
2. **抽卡进度**（仅两章模式）：`understand → premise → cast → chapters → truth → validate → done`；两章模式 3 次模型调用，进度文案按 §6 显示。
3. **Step 2 抽卡结果**：公开引子 / 人物 / 章节与场次 / 隐藏真相四块：
   - 新增「章节与场次」编辑区：两章卡片（章标题 / 章目标 / 公开梗概 / 结构角色）内嵌 2–3 个场次卡片（场名 / 地点 / 时间 / 氛围 / 目的 / 进入条件 / 退出条件 / 结构节拍 / 在场人物 / 群像）；允许编辑字段、在 2–3 场范围内增删场次；场次顺序按数组顺序。
   - 隐藏真相区新增「终局真相（hidden ending）」；揭晓节奏项可标所属章 / 场（下拉选 `ch1/ch2/s1…`）。
   - 重抽按钮文案：`重抽章节与场次`（原「重抽第一场」）；单区重抽保留已编辑字段（locks，路径见 §5.4）；整卡重抽仍保留上一版 ≤3。
4. **Step 3 我的角色**：只展示 `playable` 且**在第一场初始在场**的角色（避免选完进不去第一场；见 §4.3）；默认选首个可用项；不设角色走导演视角。
5. **Step 4 草案预览**：总览显示 2 章 N 场与章节结构；右侧检查项增加「两章完整弧光（2 章、每章 2–3 场、终章有收束目标与终局真相）」「我的角色在第一场初始在场」；「这次会写入什么」动态显示 `2 章 · N 场`。
6. **确认发布 → Step 5 完成页**：显示默认视角、第一场（第一章 · 场名）、总章数 / 总场数；不自动写回合；进入舞台后从第一场开始，其余场次在左侧章场导航中可见、可按现有流程切场 / 结束场 / 使用动态导演。
7. **轻量模式**：除共用新草案结构（§3.2）外，流程、调用次数、按钮与文案保持原样（4 段进度、2 次调用）。

## 3. 草案数据模型（draft version 2）

### 3.1 长度枚举

`seed.length`：`"one_chapter_one_scene" | "two_chapter_arc"`（新增后者；`normalizeWorkshopSeed` 接受；其余字段不变）。

### 3.2 统一为 `public.chapters[]`（两种长度共用）

MVP 的 `public.openingScene` 单场结构升级为章节数组。草案 `version: 2`：

```json
{
  "version": 2,
  "draftId": "wd-…",
  "seed": { "length": "two_chapter_arc", "…": "同 MVP" },
  "public": {
    "title": "…", "premise": "…", "intro": "…", "tags": ["…"], "style": "…", "narratorTone": "…", "rules": ["…"],
    "locations": [{ "ref": "l1", "name": "…", "description": "…" }],
    "cast": [{ "ref": "c1", "…": "同 MVP（含 playable / 初始状态）" }],
    "chapters": [
      {
        "ref": "ch1", "title": "第一章 · 退潮", "goal": "本章目的（公开向）", "synopsis": "公开梗概（2–3 句钩子，不揭真相）", "arcStage": "setup",
        "scenes": [
          { "ref": "s1", "title": "潮汐钟楼", "locationRef": "l1", "time": "退潮时分", "mood": "潮冷", "beat": "hook",
            "goal": "…", "entryCondition": "…", "exitCondition": "…", "onstageRefs": ["c1", "c2"], "ensemble": ["码头船工"] },
          { "ref": "s2", "title": "…", "…": "2–3 场" }
        ]
      },
      {
        "ref": "ch2", "title": "第二章 · …", "goal": "…", "synopsis": "…", "arcStage": "resolution",
        "scenes": [{ "ref": "s3", "beat": "turn", "…": "…" }, { "ref": "s4", "beat": "climax", "…": "…" }, { "ref": "s5", "beat": "resolution", "…": "…" }]
      }
    ],
    "starterLore": [], "starterFacts": []
  },
  "hidden": {
    "facts": [], "threads": [], "secrets": [],
    "revealPlan": [{ "stage": "hook", "text": "…", "chapterRef": "ch1", "sceneRef": "s1" }, { "stage": "mid", "text": "…", "sceneRef": "s3" }, { "stage": "twist", "text": "…", "sceneRef": "s4" }],
    "ending": { "text": "终局真相 / 真正结局", "goal": "玩家可达成 / 可看见的收束方向（可选公开目标）" }
  }
}
```

- **章节字段**：`ref`（`ch1`/`ch2`）、`title ≤40`、`goal ≤200`、`synopsis ≤400`（公开向梗概，不写隐藏真相）、`arcStage`（`setup | rising | turn | climax | resolution` 之一，用于作者总览与弧光结构检查）、`scenes`。
- **场次字段**：MVP `openingScene` 全字段 + `ref`、`beat`（`hook | setup | turn | climax | resolution`）；场次 `ref` 全局唯一（`s1…s6`），`order` 由数组顺序推导，不单独存字段。
- **隐藏新增**：`hidden.ending { text ≤600, goal? ≤200 }`；`hidden.revealPlan[]` 新增可选 `chapterRef / sceneRef`（必须指向存在章节 / 场次）；`stage` 保留 `hook / mid / twist / resolution` 等字符串。
- **数量约束**：
  - 轻量：`chapters.length === 1`、`chapters[0].scenes.length === 1`。
  - 两章：`chapters.length === 2`、每章 `scenes.length ∈ [2, 3]`（总 4–6 场，上限 6）；`ch2` 最后一场的 `beat` 必须为 `resolution`（或 `climax` 后紧接 `resolution`，校验允许最后一节拍为 `resolution`/`climax` 之一，推荐 `resolution`）；两章 `arcStage` 需覆盖 setup 与 resolution（提示词要求，校验 warning）。
  - 旧 MVP 字段 `openingScene` 在 v2 移除；轻量模式同样用 `chapters[0].scenes[0]` 表示（派生 `openingScene` 仅作发布兼容别名）。
- **本地草稿兼容**：读取 `lsp-workshop-drafts` 时把 `version: 1` 的草案一次性转换为 v2（单章单场，`title: "第一章"`，保留 baseline / previous）；服务端只接受 v2（1.0 前可破坏性变更）。转换失败 / 未知版本显示提示并丢弃。

### 3.3 章节 / 场次的公开与隐藏归属

- `public.chapters[].title / goal / synopsis`、场景各字段、`beat` 都是**玩家可见（我的视角）**的公开元数据：提示词要求「公开向、不写反转与真相」；隔离校验把章节 / 场次公开字段纳入与隐藏文本比对的范围（§4.4）。
- 真正的反转、伏笔回收、终局真相放 `hidden.ending`、`hidden.revealPlan[]`、`hidden.facts`、`hidden.threads.note`、`hidden.secrets`。章节 `synopsis` 与最终场 `exitCondition` 只描述玩家可感知的收束方向。
- 游玩上下文**不注入**整份 `chapters` 大纲与 `hidden.ending`：仍由 M2 上下文按当前场 / 当前在场角色 `knows` / 未结线索注入；`revealPlan / ending` 存入 `ScriptMeta.workshop`（随 `.lspkg` 导出）供作者查看与后续动态导演参考，不进入主演出提示词。
- **结局可达性**：终局真相必须落在可被主演出看到的数据里——至少一条隐藏事实被某 NPC `knownByRefs` 知道，或某条线索 `note` / 人物秘密文本提到终局关键；否则只记 warning（与隐藏事实可达性一致），避免「结局只写在 ending 里、游玩时模型不知道」。

## 4. 生成、校验与重抽

### 4.1 调用形态（两章模式 3 次，轻量保持 2 次）

| 阶段 | 适配器方法 | 输入 | 输出 | 超时 / 温度 |
| --- | --- | --- | --- | --- |
| 1 公开引子 | `performWorkshopPremise`（已有） | `seed`（含 length=two_chapter_arc） | 标题 / 前提 / 公开介绍 / 标签 / 文风 / 旁白口吻 / 规则 / 地点 / 人物公开区 / 公开设定 / 公开事实 | summaryModel，90s，0.75 |
| 2 章节与场次 | **新增 `performWorkshopScenes?`** | `seed` + 第 1 步公开区（人物 / 地点 ref 列表、可选 `currentChapters` 用于重抽） | `{ chapters: [...] }`（2 章 × 2–3 场） | summaryModel，90s，0.7 |
| 3 隐藏真相 | `performWorkshopTruth`（已有，扩展） | `seed` + 公开区（含 chapters 摘要 ref / 标题）+ 可选 `currentHidden` | hidden.facts / threads / secrets / revealPlan（带 chapterRef / sceneRef）/ ending | summaryModel，90s，0.75 |

- 轻量模式仍只调 1 + 3（必要时不调 2，`chapters` 由公开区生成时固定 1 章 1 场；`performWorkshopScenes` 不需要实现也可用轻量模式）。
- 适配器缺 `performWorkshopScenes` 时：两章模式返回 501（提示「当前适配器不支持两章完整弧光，请切回轻量或改用 OpenAI 兼容网关」）；轻量模式仍可用。`runtimeScriptedAdapter` 增加确定性的两章示例（改 `scriptedWorkshopPremiseData` 或新增 `scriptedWorkshopScenesData` / `scriptedWorkshopHiddenData` 含 chapters / ending），供测试 / 无网络演示。
- 失败只重试失败阶段：第 1 步 schema / 公开区引用错误重试 1 次；第 2 步结构 / 引用错误重试 1 次；第 3 步隔离 / 隐藏引用 / playable 校验错误重试 1 次；仍失败 422 / 502，不落库不展示半成品。
- 成本：两章一次抽卡约 3 次 summaryModel 调用（轻量 2 次）；重抽公开引子 1 次、人物 1 次、章节与场次 1 次（`performWorkshopScenes`）、隐藏真相 1 次、整卡 3 次。UI 成本 / 时长提示按长度切换；`workshop.model` 记录本次模型。
- SSE 事件沿用 `phase` / `draft` / `error`：两章模式新增 phase `scenes`（第 2 步调用），阶段顺序 `understand → premise → cast → scenes → truth → validate → done`；轻量模式仍 `understand → premise → truth → validate → done`。

### 4.2 提示词（新增 / 扩展）

- **premise**：`seed.length === two_chapter_arc` 时说明「这将是一部两章完整弧光短篇，请准备能支撑两章的公开人物与地点（人物 3–5、地点 2–4，第一场登场人物与主要冲突先埋钩子）」，仍不写隐藏真相；仍要求 `playable` 角色适合玩家代入。
- **新增 scenes 提示词**（system + user）：
  - 只输出 `{ "chapters": [ … ] }` JSON；2 章，每章 2–3 场；`ch1` 起势 / 引入冲突与第一次转折，`ch2` 升级 / 高潮 / 收束；场景 `beat` 使用枚举；`arcStage` 使用枚举；ch2 最后一场必须是 `resolution`（或 `climax` 后收束）。
  - `ref` 规范：`ch1/ch2`、`s1..s6` 全局唯一；`locationRef` / `onstageRefs` 只能引用公开区已有 ref，不得编造；`onstageRefs` 非空；第一场 `onstageRefs` 必须包含全部 `playable=true` 角色（保证任意我的角色可选后都能进第一场）。
  - 公开向：章标题 / 目标 / 公开梗概 / 场次各字段不写隐藏真相、反转、终局；最后一场 `goal` / `exitCondition` 给出玩家可感知的收束目标即可。
  - 重抽时：保持章节数 / 每章场次数 / ref 与现有草案一致（模型只改内容）；保留用户锁定字段（服务端合并，提示词提供现有草案与锁说明）。
- **truth 提示词**（扩展）：输入含 `public.chapters`（标题 / 目标 / 场次 ref 与节拍）；要求输出 `hidden.ending`，`revealPlan` 分配到具体章 / 场（`chapterRef / sceneRef`），并说明「不照抄公开句、不把终局写进公开区」；`knownByRefs / subjectRef / relatedRefs` 只能用 cast ref（沿用已修规则）；隐藏事实 / 线索 / 秘密跨两章分布，尽量让终局真相由至少一个 NPC 知道或被线索备注提到。
- 提示词仍按 `seed.language` 控制输出语言；默认原创、内容分级与既有规则不变。

### 4.3 确定性校验增量（`packages/engine/src/workshop.ts`）

在现有校验基础上增加：
1. **形状 / 数量**：`version === 2`；`seed.length` 合法；按长度校验章数与每章场次数（§3.2）；字段长度上限（章节 / 场景新增字段）；ref 在各自集合唯一（章 ref 集合、全局场 ref 集合）；场 `beat` / 章 `arcStage` 枚举合法。
2. **引用**：每场 `locationRef ∈ locations`；`onstageRefs ⊆ cast` 且非空；章节 / 场次 `ref` 在 `revealPlan.chapterRef/sceneRef` 中存在；其余引用沿用 MVP。
3. **第一场 / 我的角色**：第一场 `onstageRefs` 至少包含 1 位 `playable`；发布时 `myCharacterRef` 必须在第一场 `onstageRefs` 中（MVP 已有，现扩展到多场结构）；Step 3 候选项同步过滤为 `playable && 第一场 onstage`。两章模式若某后续场未包含任何 `playable` 只 warning（玩家可通过动态导演 / 召回调入）。
4. **隔离**：隐藏文本集合新增 `hidden.ending.text`（及 `ending.goal` 若提供）；公开字段集合新增章节 `title/goal/synopsis`、场景 `title/time/mood/goal/entryCondition/exitCondition/ensemble`、`tags` 等；沿用「mask 人名 / 地名 / starterFacts 原文后，最长连续公共子串 ≥6 字且覆盖隐藏文本 ≥60%（短文本 ≥80% / 整段包含）」判据。
5. **弧光结构**：两章模式要求 `chapters.length === 2`、每章 2–3 场、`ch2` 最后一场 `beat` 为 `resolution`（或 `climax`，warning 建议 resolution）、`hidden.ending.text` 非空；`revealPlan.length ≥ 2` 且至少覆盖 `ch2` 的 mid/twist 之一（warning 级，不阻断）；`ending` 关键真相是否落入 hidden fact/thread note 用可达性 warning（§3.3）。
6. **`playable` 兜底**：沿用 `enforceWorkshopPlayable`（只保留不知情者，无标记时取首个 eligible 优先 lead）；额外保证第一场 `onstageRefs` 含全部 `playable` 或至少 1 位可被 Step 3 选择——生成后归一化时把 `playable` 且第一场不在场的角色：若第一场无任何 playable ∩ onstage，则把首个 playable 加入第一场 `onstageRefs`（或把第一场原有非 playable 替换？规则：把该 playable 追加进 `opening scene onstageRefs`，并同步 cast.onstage；若超 cast 上限无此限制，onstage 可 > cast）。更简单：校验要求第一场 `onstageRefs` 包含至少 1 位 `playable`；生成归一化时缺则自动追加首个 `playable`（并保持总数 ≤ cast 上限，onstageRefs 不设上限）；Step 3 只展示第一场在场的 `playable`。
7. 校验结果沿用 `{ ok, errors, warnings, publicLeak, checks }`，`checks` 增加 `arc`（两章模式下有效，轻量恒 true）；错误文案中文，前端用 status 展示（i18n 负责 UI 文案）。
8. 公开区引用错误（`workshopPublicRefErrors`）扩展检查章节 / 场次引用；新增 `workshopScenesErrors` 用于第 2 步独立重试归因。

### 4.4 重抽与合并

- `section` 枚举保持 `public | cast | scene | hidden | all`：其中 `scene` 在两章模式表示「章节与场次」（第 2 步 `performWorkshopScenes`）；轻量模式仍等价于单场重抽。
- 锁路径：章节 `public.chapters.<i>.<field>`、章节内场次 `public.chapters.<i>.scenes.<j>.<field>`、场次增删 / 长度变化记 `public.chapters` 整体锁；隐藏沿用 `hidden.facts.<i>` / `hidden.threads.<i>` / `hidden.secrets.<i>` / `hidden.revealPlan.<i>`，`hidden.ending` 整体锁。
- 服务端合并：保持章节数 / 各章场次数 / ref 稳定；被锁字段保留旧值；未锁字段用新生成；重新跑 §4.3 校验，失败重试 1 次后 422；`enforceWorkshopPlayable` 再次兜底。
- 客户端 `computeLocks` 适配嵌套 chapters/scenes；`generatedBaseline` / `previous`（≤3）逻辑不变；增删场次后重建 deck 并保留 baseline 对齐（新增场次 baseline = 新生成，删除场次丢弃对应锁）。

## 5. 发布落库映射（`publishWorkshopDraft`）

| 草案 | 落库 | 说明 |
| --- | --- | --- |
| `public.chapters[]` | `chapters` 表（2 条，`ord 0/1`） | 标题 / 目标 / 梗概；`state: open`；`origin` 仍沿用默认（manual，来源用 `ScriptMeta.source=workshop`；`origin` 枚举不扩） |
| `public.chapters[].scenes[]` | `scenes` 表（N 条，全局 `ord` 按章序 + 场内序 0..N-1） | `chapterId` 对应章；`cast` = `onstageRefs` 映射；`ensemble`；全部 `state: open`、`summary: ""`；`order` 全局连续 |
| `public.openingScene` 旧字段 | 无（v2 由 `chapters[0].scenes[0]` 派生） | 兼容旧测试 / 旧 fixture 的 `openingScene` 仅在读取时派生，不落库 |
| `hidden.ending` / `hidden.revealPlan` | `ScriptMeta.workshop.ending` / `workshop.revealPlan`（带映射后的真实 `chapterId / sceneId`） | 仅作者元数据，不参与游玩注入；随 `.lspkg` 导出；修复 MVP 未持久化 revealPlan 的缺口 |
| 其余（meta / 人物 / 地点 / 设定 / 线索 / 事实 / knows / privateNotes） | 与 MVP 相同 | 单事务 `createScript`；0 回合 0 事件 |
| 发布返回 | `{ scriptId, branchId, firstChapterId, firstSceneId, chapterCount, sceneCount, warnings? }` | 幂等按 `draftId` 返回同一剧本；错误 400/409/422 |

- `ScriptMeta.workshop` 增可选 `ending` / `revealPlan`（`draftVersion: 2`；旧字段保留）；`package.ts` 的 `SCRIPT_FIELDS` / manifest / 导入往返自然保留 `workshop`（无需改白名单），补测试。
- **游玩上下文**：不改 `buildContext` / 状态卡 / 线索注入规则；每场只注入当前场次卡与在场角色；`dynamic director`（M3-A）照常可在已有章节内追加场次 / 追加章，不会自动触发。章节结束后的 M2 final 摘要按现有逻辑生成（用户结束章节 / 场次时）。
- 首场固定为 `chapters[0].scenes[0]`，进入舞台后默认当前场 = 第一场；其余场次用户可在左侧章场导航切换 / 结束后进入下一场；没有自动推进。

## 6. 进度层与前端界面

- 第 1 步「篇幅」chip：`一章一场 · 轻量` 与 `两章 · 完整弧光` 可选；下方成本 / 时长提示切换：
  - 轻量：`约 1–2 次摘要档位调用 · 10–30 秒`
  - 两章：`约 3 次摘要档位调用 · 30–60 秒`
- 两章抽卡进度层 5 段（每段带说明 + 状态徽章 + 顶部当前动作）：
  1. **读灵感种子**：理解题材、基调、分级、输出语言与篇幅。
  2. **写公开引子与人物公开简介**：标题 / 前提 / 公开介绍 / 文风与 3–5 位人物简介。
  3. **搭两章结构与场次**：起势与升级、两章目标、4–6 场的地点 / 氛围 / 目的与在场人物。
  4. **分离隐藏真相与终局**：隐藏事实、线索真相、人物秘密、跨章揭晓节奏与终局真相。
  5. **校验隔离与弧光**：公开 / 隐藏隔离、引用、两章结构与第一场可进入性校验。
  - 轻量保持 4 段（与现实现一致）。`phase` 文案用 `__t` + `i18n-en.ts`。
- **Step 2 编辑器**：
  - 「章节与场次」组件：两张章节卡片（章标题 / 目标 / 公开梗概 / 结构角色 select），每章内场次卡片（标题、beat select、地点 select、时间 / 氛围 / 目的 / 进入 / 退出、初始在场 RefChips、群像逗号）；章内「添加场次 / 删除场次」（保持 2–3 场；轻量模式仍固定 1 章 1 场，不显示增删）；场次 ref 自动生成且保持稳定。
  - 侧栏/工具栏重抽按钮按长度显示「重抽章节与场次」；锁定路径适配嵌套字段；「恢复上一版」保留。
  - 隐藏区新增终局真相编辑（文本 / 可选收束目标）与揭晓节奏的章 / 场下拉。
- **Step 3**：候选列表过滤为 `playable && 第一场在场`；说明文案增加「两章模式将在同一剧本内预置两章场次，仍从第一场开始，不会自动写回合或自动推进」。
- **Step 4**：新增章节总览（2 章标题、目标、场次数、beat 标签）与检查项「两章完整弧光结构」「我的角色在第一场初始在场」「终局真相可达（warning）」；写入清单显示 `2 章 · N 场`；确认弹层显示章 / 场数量。
- **Step 5 完成页**：显示 `2 章 · N 场`、第一场、我的角色与默认视角；仍显示「尚未发生的事情」（无自动回合一 / 自动演出 / 自动推进场次）。
- 响应式 / 主题 / a11y 沿用 `.ws-*`；新增章节 / 场次卡片在 1440 / 1024 / 768 / 390 无横向溢出；新增文案全量 `__t` + `i18n-en.ts` + `docs/i18n-glossary.md`。

## 7. 失败、重试与成本

- 3 次调用任一失败：只重试对应阶段 1 次；两次失败 → 502（调用失败）或 422（结构 / 校验失败，保留上一版草案 / 输入，不展示半成品）；可取消 / 后台继续沿用。
- 两章 draft 校验失败信息按阶段归因：公开区 → 重试 premise；章节 / 场次 → `performWorkshopScenes`；隐藏 / 隔离 / ending → truth；避免两次都白跑。
- 单区重抽成本：public 1 次、cast 1 次、scene（章节与场次）1 次、hidden 1 次；整卡 3 次。
- 沿用 90s/次超时、`usage` 记日志（仅结构）、失败不写库；`workshop.model` 记录本次模型。

## 8. 与现有能力的配合

- **动态章节导演（M3-A）**：两章与场次都是普通 `chapters / scenes` 行，状态 `open`；用户可照常在某场用「收尾建议 / 结束本场」、动态导演追加下一场或下一章。动态导演生成的是 `origin=generated` 草案；工坊预置章节仍 `manual`（来源看 `ScriptMeta.source=workshop`）。
- **我的视角**：`view.ts` 现有过滤不变；两章公开章节 / 场次元数据对所有视角可见；`hidden.ending / revealPlan` 仅 `workshop` 元数据，编辑器 / 导出可见，不进入我的视角快照展示（需确认 `buildSnapshot` 只返回 `script` 全量 meta，前端我的视角不渲染 `workshop` 内部字段；`workshop` 含 seed/ending 属技术型可读，按既有「不防技术型读取」说明）。
- **M2 摘要 / 压缩**：每章 / 每场独立摘要，场末 / 章末按既有流程；不会预生成摘要。
- **剧本包 `.lspkg`**：2 章 N 场、`workshop.ending/revealPlan` 自然随导出导入；导入仍新建 `scriptId` 并映射章节 / 场次 id；测试覆盖。
- **i18n**：所有新增 UI 文案；后端错误消息保持中文原文。
- **来源审计**：新增提示词全部自行撰写；不引入外部 IP / 作品。

## 9. 验收标准（实现时）

- [x] 第 1 步可选两章；选两章后进度层显示 5 段与对应说明，成本提示为 3 次调用；轻量模式行为 / 进度 / 调用次数不变。
- [x] 两章抽卡走 `performWorkshopPremise → performWorkshopScenes → performWorkshopTruth`，SSE phase 顺序正确；任一阶段失败只重试该阶段且不落库；缺 `performWorkshopScenes` 且选两章 → 501 可读提示，切轻量仍可用。
- [x] 草案 v2 `chapters[]`：2 章 × 2–3 场；引用合法；`beat/arcStage` 枚举；`hidden.ending` 与 `revealPlan` 引用校验；隔离校验覆盖章节 / 场次公开字段与 `ending`。
- [x] 重抽锁定：修改章标题 / 场次目标 / 隐藏 ending 后重抽对应区，已编辑字段保留；整卡 / 上一版恢复可用；增删场次后锁与基线正确。
- [x] 发布：事务创建 2 章 N 场 + 人物 / 地点 / 设定 / 线索 / 事实 + 初始状态，全部场 `state=open`、0 回合 0 事件；`firstChapterId/firstSceneId` 正确；`workshop.ending/revealPlan` 写入 meta 并映射真实 id；同 `draftId` 幂等。
- [x] 我的角色：Step 3 只显示第一场在场的 `playable`；发布后默认我的视角 / 导演视角符合选择；进入舞台默认第一场，左侧显示两章与全部场次可切换。
- [x] `.lspkg` 导出导入保留 2 章 N 场与 `workshop.ending/revealPlan`；`source/tags` 等不回归。
- [x] 边界：章节 / 场次可见元数据不泄露隐藏真相；`ending` 可达性 warning 生效；隐藏区 / 我的视角不暴露 `ending`（除技术型读取）。
- [x] 测试：新增 `tests/m4-workshop-arc.test.mts`（纯函数校验 / 隔离 / playable / 归一化 / 契约；HTTP 3 调用 + SSE phase + 阶段重试；重抽锁；发布 / 幂等 / `.lspkg`；旧 v1 本地草稿转换 / 轻量回归）；`tests/m4-workshop.test.mts` 更新为 v2 轻量 fixture 并保持全绿；i18n 词表测试；`build:web`。
- [x] 真实模型冒烟（人工）：固定 3 个 seed（悬疑 / 温情 / 荒诞；中文 / 英文各 1）跑两章抽卡；人工评审两章因果连贯性、场次衔接、章节公开概要是否泄露隐藏、终局真相是否可达、文风与可玩性；输出 `docs/audit/m4-workshop-arc-YYYYMMDD.md`，记录耗时 / token。**（2026-12-31 补齐：实际执行 3 个中文 seed——海港悬疑 / 山野志怪 / 民国奇谭——全部通过，63–76 秒/次、0 异常，见 `docs/audit/m4-workshop-arc-20261230.md`；未另跑英文 seed。）**

## 10. 测试计划补充（实现时）

- 纯函数：`normalizePublicDraft`（chapters / beat / arcStage / 2–3 场上限 / 自动补第一场 playable 在场）、`normalizeHiddenDraft`（ending / revealPlan 章场引用 / 自动去重）、`validateWorkshopDraft`（长度模式门禁、章场数量与引用、第一场 playable、隔离覆盖新增字段、ending 非空、warning）、`workshopPublicRefErrors` / `workshopScenesErrors`、`buildWorkshopPublicPreview`（不含 ending / hidden）。
- 重抽合并：嵌套锁路径；章节 / 场次数稳定；模型改 ref 时重试；`hidden.ending` 锁定；增删场次。
- HTTP：draw 3 调用计数与 phase 顺序（SSE / JSON）；缺方法 501；中途失败重试；validate；publish 2 章 N 场 snapshot 断言（章 / 场 / ord / cast / state / turns / events / meta.workshop）；幂等；`.lspkg` 往返。
- UI 验收：1440 / 1024 / 768 / 390；五段进度；章节内增删场次；Step 3 过滤；确认弹层章场数；完成页；中英文切换；控制台 0 错误。

## 11. 分阶段实施建议

1. **阶段 A（纯函数 / schema v2）**：`packages/engine/src/workshop.ts` 升级 v2（chapters[]、normalize / validate / 隔离 / playable / preview / locks helper）、v1→v2 本地草稿转换、单测；同步轻量 fixture 与 M4 测试。
2. **阶段 B（服务与适配器）**：`performWorkshopScenes?`、提示词扩展（premise / scenes / truth + ending）、`drawWorkshopDraft` 3 调用与阶段重试、SSE phase `scenes`、redraw 合并嵌套锁、publish 2 章 N 场与 workspace meta、`runtimeScriptedAdapter` 两章 fixture、运行期脚本化冒烟。
3. **阶段 C（前端）**：Step 1 启用 chip 与成本提示；进度层 5 段；章节 / 场次编辑器与增删；隐藏 ending / revealPlan 引用编辑；Step 3 过滤；Step 4 / 5 总览与检查；i18n / glossary / 响应式。
4. **阶段 D（验收）**：`tests/m4-workshop-arc.test.mts`、全量测试 / typecheck / build:web、真实模型 3 个 seed 评审报告 `docs/audit/m4-workshop-arc-*.md`、文档（M4-WORKSHOP §16 / AGENTS / README / ROADMAP / CHANGELOG）同步。

## 12. 已确认决策（2026-12-30 产品 owner 确认，按本稿建议执行）

| # | 决策 | 已确认结论 |
| --- | --- | --- |
| 1 | 固定两章还是可配章节数？ | **固定两章**；三章以上后续另评估（不扩 MVP） |
| 2 | 每章场次数 | **每章 2–3 场**（总 4–6），允许用户编辑时在 2–3 内增删 |
| 3 | 调用次数 | **3 次**（公开 → 章节场次 → 隐藏真相）；接受比轻量多 1 次调用与 30–60s 等待 |
| 4 | 草案结构是否统一 v2（所有长度都用 `chapters[]`） | **统一 v2**，删 `openingScene`；旧本地 v1 草稿自动转换 |
| 5 | 章节公开元数据是否全部可见 / 需隐藏？ | **公开向**（提示词 + 隔离校验保证不泄真相）；`synopsis` 不写反转；真相反转放 `hidden.ending / revealPlan`；不新增 my-view 隐藏规则 |
| 6 | 第一场与可扮演角色的关系 | **Step 3 只展示 `playable` 且第一场在场的角色**；生成归一化保证第一场至少 1 位 `playable` 在场（可自动追加） |
| 7 | `hidden.ending` / `revealPlan` 是否注入游玩上下文？ | **不注入**；存 `ScriptMeta.workshop` 供作者 / 导出 / 后续动态导演参考；终局真相需同时落到可注入的隐藏事实 / 线索备注（warning） |
| 8 | 章节 / 场次 `origin` | 保持 `manual`（现有枚举）；来源统一用 `ScriptMeta.source=workshop`；不扩 `manual\|generated` 枚举 |
| 9 | 预览层是否区分两章？ | Step 2 / 4 章节卡片 + 场次卡片；Step 4 显示 `2 章 · N 场` 与弧光结构检查；Step 5 显示总章场数 |
| 10 | 真实模型成本与耗时验收线 | 3 次调用、单次 ≤90s、总体目标 ≤90s；固定 3 seed 评审记录耗时 / token；失败自动重试 1 次阶段 |

> 追加记录（2026-12-30 新反馈）：所有重抽操作（公开引子 / 人物 / 第一场 / 隐藏真相 / 整张、以及两章模式的 chapter/scene 重抽）都需要一个**重抽方向输入框**，用户可填写希望模型在哪些方向微调（如更克制 / 少对白 / 加强悬念）；该方向仅作为本次重抽的写作方向提示传给对应阶段的模型，代入现有 MVP 重抽路径（`POST /api/workshop/redraw` 的 `direction?`），不改变隔离 / 引用 / 数量校验，也不覆盖已编辑字段锁定规则。两章实现时沿用同一参数与输入框。
>
> 追加记录（2026-12-30 新反馈）：`{{USER}}` 占位符已加入 MVP 工坊（seed.idea 与 redraw direction）：替换为用户档案 persona 名字并确保生成 playable 且第一场在场的可选角色（含兜底创建）；两章实现时 premise / scenes / truth 阶段沿用同一 `userName` 规则，Step 3 候选过滤（playable ∩ 第一场 onstage）需包含该角色。

## 13. 风险与缓解

| 风险 | 缓解 |
| --- | --- |
| 3 次调用 JSON 更大、漂移更多 | 分阶段输出（公开 / 章场 / 隐藏），每阶段严格 schema + 重试；公开区先行校验 ref；`performWorkshopScenes` 输入只给必要 ref 列表 |
| 两章剧情断档 / 章 2 没有真正推进 | scenes 提示词明确 ch1 起势与转折、ch2 升级 / 高潮 / 收束；校验要求 2 章、每章 2–3 场、终章含 resolution；真实模型人工评审 |
| 章节梗概 / 场次目标剧透隐藏真相 | 提示词禁止 + 隔离校验纳入章节 / 场次公开字段与 ending；公开区只写钩子与收束方向 |
| 终局真相只存在 `ending` 里，主演出不知道 | 可达性 warning 要求终局关键落入隐藏事实 / 线索备注；真实评审检查 |
| 第一场没安排可扮演角色导致无法进入 | 生成归一化自动保证第一场 ≥1 playable；Step 3 过滤为 playable ∩ 第一场；发布校验 |
| 用户改场次后 ref / 锁混乱 | ref 自动生成稳定；增删场次在 2–3 限制内；服务端按章 / 场次索引 + ref 合并；校验+重试 |
| 本地草稿 v1 不兼容 | 一次性 v1→v2 转换；解析失败提示并丢弃；不要求服务端兼容旧版本 |
| 成本 / 等待加倍导致流失 | 仅用户主动选两章才 3 次调用；进度 5 段 + 阶段说明 + 可取消 / 后台继续；轻量默认不变 |
| 范围蔓延 | 本期严格限定两章 / 4–6 场 / 无正文；三章、多结局、自动演出不纳入 |

## 14. 实现记录与验收（2026-12-30）

- **实现**：
  - `packages/engine/src/workshop.ts`：draft v2（`version: 2`、`seed.length: one_chapter_one_scene | two_chapter_arc`、`public.chapters[]`、`hidden.ending`、`revealPlan.chapterRef/sceneRef`、`checks.arc`）；`normalizeChaptersDraft`（2 章 × 每章 2–3 场、ref 规范 `ch1/ch2` 与 `s1..s6`）、`normalizePublicDraft`（兼容 premise 的 openingScene 包装与 chapters）、`firstSceneOf`、两章校验（章场数量、beat / arcStage、ending、revealPlan 引用、隔离覆盖章节 / 场次公开字段与 ending、第一场 ≥1 位 playable、ending 可达性 warning）、`enforceWorkshopPlayable` 第一场 playable 兜底。
  - `packages/server/src/llm.ts`：`performWorkshopScenes?`、`buildWorkshopScenesPrompt`、两章版 `buildWorkshopTruthPrompt`（ending + 章场引用）、premise 两章提示、`scriptedWorkshopChaptersData` / `scriptedWorkshopHiddenData(arc)`。
  - `packages/server/src/workshop.ts`：`drawWorkshopDraft` 两章 3 阶段（`premise → scenes → truth`，阶段重试、场景结构错误重试 scenes）、`redrawWorkshopDraft`（两章 scene 重抽只调 scenes；章节 / 场次字段锁、整场锁、hidden ending 锁；场次数不一致 422）、`publishWorkshopDraft`（2 章 N 场、全局 order、`ScriptMeta.workshop.ending / revealPlan` 映射真实 chapterId / sceneId、返回 `chapterCount / sceneCount`、幂等、`.lspkg` 往返保留）。
  - `packages/web/src/workshop.tsx` / `styles.css`：第 1 步篇幅 chip 可选与成本提示；两章 5 段进度与动态状态行；章节与场次编辑器（章标题 / 目标 / 梗概 / 结构角色，场次 beat / 增删 2–3 场）；隐藏区终局真相与 revealPlan 章场选择；Step 3 仅展示 `playable` 且第一场在场角色；Step 4 弧光检查项与章场计数；完成页章场统计；本地草稿 v1→v2 自动迁移；全部新增文案 `__t` / `i18n-en.ts` / `docs/i18n-glossary.md`。
- **测试**：新增 `tests/m4-workshop-arc.test.mts` 4 组；更新 `tests/m4-workshop.test.mts` 为 v2 并保持通过；全量 `npm test`（144 项）、`npm run typecheck`、`npm run build:web` 通过。
- **真实模型冒烟**：3 个 seed（海港悬疑 / 山野志怪 / 民国奇谭，中文）全部通过，63–76 秒/次、0 异常、无 warnings；记录见 `docs/audit/m4-workshop-arc-20261230.md`。
- **浏览器验收**：scripted 模式走通两章：选篇幅 → 抽卡 → Step 2 显示 2 章 5 场、隐藏区默认折叠 / 二次确认后可见 ending → Step 3 候选 → Step 4 6 项检查全通过 → 发布 → 完成页显示 2 章 5 场；控制台 0 错误。
