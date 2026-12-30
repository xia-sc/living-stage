# M4 剧本工坊（Workshop）设计文档

> 状态：**设计已评审定稿（2026-12-30），M4 MVP 已实现**（`packages/engine/src/workshop.ts`、`packages/server/src/workshop.ts`、`packages/web/src/workshop.tsx`、`tests/m4-workshop.test.mts`；验收记录见 §16）。五步流程与原型截图不变；评审修正（starterFacts 归属、secrets 语义、隐藏事实可达、隔离校验口径、发布幂等、重抽基线、第 4 顶层视图、`ScriptMeta.source` 命名）已合入本文。
> 设计图：[design/prototype/m4-workshop.html](../design/prototype/m4-workshop.html)（新文件，**不覆盖**既有 M1 原型 [design/prototype/index.html](../design/prototype/index.html)）；截图见 `design/prototype/shots/m4-workshop-*.png`。
> 依据：ROADMAP M4「剧本工坊（原候选 B）」轻量版；依赖 M3 已完成的动态章节导演、我的视角、严格知识模式、i18n 等。
> 评审：2026-12-30 设计评审见 [docs/audit/m4-workshop-design-review-20261230.md](audit/m4-workshop-design-review-20261230.md)（设计通过；8 点修正与 §14 11 项评审意见待产品 owner 定稿后实现）。

## 1. 一句话与结论

**一句话**：从一个念头出发，AI 抽出一张可编辑的「故事种子卡」（公开引子 + 人物 + 第一场 + 隐藏真相），作者挑选「我的角色」，再确认生成新剧本并进入第一场——不自动发布、不自动替用户做决定。

- 这是 **M4 轻量版**：一次产出一章一场的可编辑种子，用户确认后才落库；不是全自动写整本，也不是角色卡工坊。
- 工坊的价值不是「让模型写一段」，而是三件事：**从零到可玩第一场的启动成本**、**每个阶段都能改 / 重抽 / 不丢修改**、**公开引子与隐藏真相的强制隔离**。
- 设计图已按最终决定画出 5 个屏幕（灵感种子 / 抽卡结果 / 我的角色 / 草案预览 / 进入成功）+ 抽卡进行中状态；所有屏幕在 1 个可切换步骤的原型页中。

## 2. 目标、非目标与依赖

### 2.1 目标（MVP 验收时需全部满足）

1. 用户从一个可选点子的灵感种子（题材 / 基调 / 篇幅 / 分级 / 输出语言）启动；可选择随机点子。
2. 抽卡生成一张**公开引子**（标题 / 一句话前提 / 公开介绍 / 标签 / 风格与旁白口吻 / 规则 / 3–5 位人物公开简介 / 第一场公开信息）与一份**隐藏真相**（隐藏事实 / 线索真相 / 人物秘密与揭晓节奏）分离的草案。
3. 抽卡结果可编辑、可重抽；**用户的修改不被后续重抽覆盖**——分区重抽只替换未编辑字段、保留已编辑字段并提示；整卡重抽保留上一版（规则同 M3-A 草案）。
4. 用户从人物候选里选择**带 `playable` 标记的可扮演人物**作为「我的角色」（可改为不设 / 导演视角），看到进入后的默认视角说明；初始 knows 含隐藏事实的 NPC 不作为可扮演候选（防选完即剧透）。
5. 可编辑草案总览（剧本信息 / 人物与初始状态 / 第一章第一场 / 地点 / 设定 / 线索 / 事实与认知边界）→ 确认后**才**创建剧本并进入第一场；默认我的视角；未确认前不写正式库、不影响任何现有剧本。
6. 生成失败 / 取消 / 超时都能回退：保留已编辑文本，可重试，或「回到空白 / 演示剧本」手动创建；不产生半个剧本。
7. 新界面文案全部支持中文 / English（进入 `packages/web/src/i18n.ts` 的词表与 `i18n-en.ts`）；我的视角 / 隐藏真相 / 设计图均遵守 M3 既定边界。

### 2.2 非目标（本期不做）

- **不防技术型剧透**：开发者工具、读快照、上下文检查器、`.lspkg` 解包看到全量信息是当前预期行为；工坊只做面向普通用户的体验层软锁（默认我的视角 + 提示词约束 + 切导演视角确认）。**公开 / 隐藏的隔离是产品与数据边界，不是安全边界**；后端的按视角过滤、隐藏检查器、防泄露校验属于产品稳定后再评估的后续项。
- 不做多章多场长剧本自动生成（MVP 固定 1 章 1 场；后续可在工坊后用「动态章节导演」继续推进）。
- 不做独立角色卡工坊；不做文生图 / 配音 / 配乐生成；不做云同步、多用户协作；不自动发布或自动开始回合。
- 不生成真实 IP / 既有作品角色或仿写；不做「用人名 / 作品名」的模板化续写。
- 不在本轮实现任何 API / DB / UI 代码；第 7–9 节为实现时的设计约束，不是既成事实。

### 2.3 依赖与复用

| 依赖 | 用途 | 状态 |
| --- | --- | --- |
| `repo.createScript` / 现有角色、地点、章节、场次、设定、线索、事实写入 | 确认后一次性建本 | 已有（M0–M2） |
| `ScriptMeta.mode` / `playerCharacterId` | 选我的角色与默认视角 | 已有（M2-4 / M3-1） |
| `knows` + 我的视角（`view.ts`） | 玩家初始可知 / 界面隐藏 | 已有（M3-1） |
| 动态章节导演 | 开场后继续推进章节 | 已有（M3-A） |
| 严格知识模式（可选） | 体验层知识隔离加强 | 已有（M3-eco） |
| i18n（`__t` + `i18n-en.ts`） | 工坊新文案中 / 英 | 已有（i18n 追加） |
| `summaryModel` 档位与 OpenAI 适配器 | 工坊抽卡生成（约 1–2 次调用） | 已有 |

## 3. 术语与信息边界（核心）

| 术语 | 定义 | 约束 |
| --- | --- | --- |
| 灵感种子 Seed | 用户给的创意起点：点子 / 题材 / 基调 / 篇幅 / 分级 / 输出语言 / 随机种子 | 可选；不含隐藏真相；可随请求发给模型 |
| 抽卡 Draw | 一次模型生成，返回可编辑草案（不是已创建剧本） | 不写正式库；失败可重抽；可取消 |
| 故事种子卡 Card | 一次抽卡的完整结果：公开引子 + 人物 + 第一场 + 隐藏真相 | 只在前端会话 / 本地草稿中存在，确认前不发布 |
| 公开引子 Public Premise | 标题、一句话前提、`ScriptMeta.intro`（Markdown）、首页标签、风格 / 旁白口吻 / 规则、人物公开简介、第一场公开信息 | 会出现在首页 / 剧本介绍 / 我的视角；**绝不含隐藏真相** |
| 隐藏真相 Hidden Truth | 不在公开引子中出现的：隐藏事实内容与归属、线索 `note`（真相 / 谁在隐瞒）、人物秘密、揭晓节奏、终局反转 | 只给作者 / 导演视角；不进入 `intro` / 人物公开简介；玩家初始 `knows` 不包含（除显式公开项） |
| 我的角色 My Character | 由用户本人扮演的那个角色（`playerCharacterId`） | 只能从 `playable=true` 且初始 knows 不含隐藏事实的候选里选择；只有用户能扮演；AI 不代 ta 发言 / 行动 / 做决定；默认「我的视角」 |
| 锁定我的视角 | 进入第一场时默认 `mode=immersive` + 我的角色 + 「我的视角」；我的视角只显示 ta 已知（事实 `knows`、线索标题但隐藏备注、他人档案隐藏等）；切导演视角二次确认 + 提示词不主动剧透 | **体验层软锁，不防技术型读取**（不改事件 / 事实真源；快照 / 检查器仍全量） |
| 起草 / 草案 Draft | 可编辑的故事种子（公开 + 隐藏两区）；确认前只在前端会话 / 本地草稿 | 重抽不覆盖已编辑；确认才落库 |
| 发布（进入第一场）Publish | 用草案新建一个剧本（0 回合、初始状态、第一场）并进入舞台 | 事务化；失败不留半个剧本；来源标为 `workshop` |

### 3.1 公开 / 隐藏的隔离规则

- 抽卡输出 JSON **强制分为 `public` 与 `hidden` 两个对象**（见 §7.2）；公开引子只能从 `public` 生成。
- 隐藏内容落库时：隐藏事实写入 `facts` 表，初始 `knows` 只分配给指定角色（玩家初始不包含，除非明确「公开已知」）；线索真相写入 `threads.note`（我的视角已隐藏 note）；人物秘密写入 `profile.privateNotes`（不进入公开 `profile.description`；后续可换专用字段）。
- **可扮演人物（playable）**：工坊在 `public.cast` 上标记 `playable`；初始 knows 不含任何隐藏事实、适合玩家代入的角色可为 true（至少 1 位）。公开事实 `starterFacts` 自动加入**所有 cast** 的初始 knows（公开公知）；隐藏事实只按 `hidden.facts[].knownByRefs` 分配，`playable` 不得出现在任何 `knownByRefs` 中。秘密 `hidden.secrets` 区分**秘密关于谁**（`subjectRef`，可为 playable——玩家角色的身世反转是允许的）与**谁知道**（`knownByRefs`，不得含 playable）。Step 3 只允许从 playable 中选我的角色，避免「选完即剧透」。
- 服务端在生成返回与确认发布前各做一次**确定性校验**：`hidden`（事实 / 秘密 / 线索备注 / 揭晓节奏）被大面积搬进 `public` 字段即拒绝（重试 1 次；仍失败返回 422，不落库）：隐藏文本 ≥8 字时最长连续公共子串须 ≥6 字且覆盖隐藏文本 ≥60%；<8 字时须 ≥80% 覆盖（整段包含）；公开描述里常见的短句复用不误报。
- 设计图里隐藏真相区使用独立的「PRIVATE · 仅作者与导演可见」密封面板，与公开引子卡片视觉分层；我的视角下不会展示该区。
- 切导演视角查看全知信息沿用现有确认提示；工坊结算页与第一场页面提示「我的视角是体验层软锁；切导演视角将看到全部隐藏设定」。

## 4. 用户流程（5 步 + 生成态）

```text
首页（剧本库）
   └─ ＋ 新建剧本 ── 选择：空白 / 演示剧本 / AI 剧本工坊（新入口）
        └─ 工坊（独立全屏流程，不改舞台布局）
             ① 灵感种子 →（抽卡 SSE 进度 / 可取消 / 约 10–30 秒）→
             ② 抽卡结果（公开引子 + 人物 + 隐藏真相；可编辑 / 局部或整卡重抽）→
             ③ 我的角色（只从 `playable` 可扮演人物里选；默认我的视角；可改为导演视角 / 不设角色）→
             ④ 草案预览（全部内容可编辑；发布检查；本地草稿）→
             ⑤ 确认创建（二次确认弹层）→ 成功页 → 进入第一场（新剧本，0 回合，初始状态）
```

- 入口：首页「新建剧本」沿用现有弹层，新增第三张卡「AI 剧本工坊 — 从一个念头抽出一部可玩的剧本」；也可直接打开工坊（空状态带示例灵感）。
- 退出：顶栏「返回剧本库」/ 浏览器后退 → 有未发布修改时二次确认「保存到本机草稿并离开 / 直接离开 / 继续编辑」；本地草稿恢复入口在工坊入口 / 最近草稿。
- 生成中取消 / 超时：保留上一次成功结果（若有）；从未成功则回 Step 1 且保留输入。

## 5. 逐屏设计（与设计图对应）

设计图：`design/prototype/m4-workshop.html`（新文件，**不覆盖** `design/prototype/index.html`；单文件 HTML/CSS/JS、无外链资源、离线可用；默认暗色夜幕，可切纸页主题；顶栏 `EN` 为 i18n 示意；5 步步骤条可直接点击；含抽卡进度层与确认弹层）。示例故事为原创《退潮之后》，与现有演示「雾港谜案」区分。以下逐屏描述以设计图当前实现为准；实现阶段在数据校验、重抽锁、完整编辑器字段等方面按 §7–§10 补足。

### 5.1 全局框架

- **视图**：工坊是独立全屏流程，实现为第 4 个顶层视图 `view: "workshop"`（当前首页仅有 `home | intro | stage`），实现时同步更新 `AGENTS.md` 的视图约定；不改舞台布局。
- 顶栏：品牌「幕 / 幕间 / LIVING STAGE」、面包屑「剧本库 / 工坊 / AI 剧本工坊」、设计稿徽章「设计稿 · M4」、状态徽章「AI 生成 · 可编辑」、右侧「EN」（语言切换示意）/ 主题切换 / 帮助。实现时帮助位置可并入「返回剧本库」与草稿离开确认。
- 标题区：`AI 剧本工坊` + 副标题「从一个念头，抽出一张可玩的故事种子卡。你可以改、可以重抽——确认之后才创建剧本。」+ 右侧徽章「AI 生成 · 可编辑」「轻量 MVP · 一章一场」「本地草稿 · 自动保存 / 草稿已修改 · 未保存 / 已创建 · 尚未写回合」。
- 步骤条（5 步，可点击跳转）：01 灵感种子 → 02 抽卡结果 → 03 我的角色 → 04 草案预览 → 05 进入第一场；当前步骤金色高亮并 `aria-current=step`，已完成步骤显示对勾。
- 底部固定动作条：左侧「AI 生成 · 可编辑」徽章 + 「第 N 步 / 共 5 步 · 本地草稿 · 自动保存 / 草稿已修改 · 未保存 / 创建完成 · 尚未写回合」；右侧按步骤显示「上一步」「保存草稿」「重抽整张（仅第 2 步）」与主按钮（抽一张故事卡 / 下一步：选择我的角色 / 预览草案 / 创建剧本并进入第一场 / 进入第一场）。原型中修改只在本地；正式实现按 §10 做本地草稿与离开确认。

### 5.2 ① 灵感种子（设计图 screen-1）

- 主栏：标语「不用先写完整设定，先告诉我你想看一个怎样的故事。」；`一个念头（选填）` 多行输入（示例：海港悬疑 + 民国奇谭）；题材 chips（海港悬疑 / 民国奇谭 / 山野志怪 / 都市怪谈 / 学院推理 / 旅途群像；最多选 2 个，可不选）+「换一个随机点子」；基调 chips（冷峻克制 / 潮湿宿命 / 荒诞幽默 / 温柔奇想 / 浓烈戏剧）；`篇幅` chips（「一章一场 · 轻量」推荐；「两章 · 完整弧光（规划）」灰置禁用，MVP 固定一章一场）；`内容分级` chips（全年龄 / 青春向）；`AI 输出语言` chips（简体中文 / English）；输入下方提示「写一句就够」。
- 侧栏三张卡：
  - 「抽卡会生成什么」5 行：公开引子 / 人物候选 3–5 位 / 第一场 / 隐藏真相 / 隔离校验；底部提示「AI 只生成可编辑草案，确认前不写入剧本库，也不动现有剧本」。
  - 「不想抽卡？」：从演示剧本开始 / 空白新建。
  - 「设计稿说明」：步骤条可直接跳转、草稿可编辑、重抽 / 重抽整张 / 创建确认可点击；指向本设计文档。
- 主按钮：「抽一张故事卡」；次入口：「从演示剧本开始」「空白新建」。
- 抽卡中状态（全屏进度层，背景不可操作）：eyebrow `Seed Card · Drafting`；标题「正在为你抽一张故事种子卡…」+ 说明；4 个阶段（读灵感种子 → 写公开引子与人物公开简介 → 搭第一场 → 分离隐藏真相）+ 进度条 + 成本 / 时间提示「一般 10–30 秒，约 1–2 次摘要档位模型调用」+「取消」/「后台继续」；取消回到第 1 步并保留输入（toast），ESC / 点击遮罩等同取消；进度结束后自动进入第 2 步并 toast。设计图为压缩演示阶段（实现可用 §8.1 的 SSE 细分阶段）。

### 5.3 ② 抽卡结果（设计图 screen-2）

- 主栏 · 公开引子卡（`PUBLIC PREMISE`，金描边）：徽章「公开引子 · 会出现在首页与剧本介绍」；可编辑标题（大号衬线）、一句话前提、公开介绍（设计图用纯文本编辑示意；实现用现有 `marked + DOMPurify` 渲染 Markdown）、题材 / 基调标签 + 校验徽章「公开引子 · 0 处隐藏真相泄露」、文风、旁白口吻、规则 / 写作边界 chips（含 + 添加）；右上「重抽公开引子」。下方第一场摘要卡：`第一章 · 退潮之后 / 第一场 · 潮汐钟楼`、地点、时间 / 氛围、本场目的、在场人物，徽章「第一场 · 已生成」。
- 人物候选（4 位，2×2）：公开简介可逐字编辑；姓名、层级建议（lead / recurring / arc）、身份、公开简介、初始位置 / 目标 / 情绪；沈砚标记「主演 · 可扮演」，其余 3 位为 NPC（是否在场开关、增删与上限 5 等在实现时补齐）。右上「重抽人物」。
- 隐藏真相（**全宽**，密封虚线面板，**默认折叠**；点「展开隐藏真相」先弹出二次确认（提示包含剧透），确认后才展开；「收起隐藏真相」无需确认；`PRIVATE · 仅作者与导演视角可见`）：设计图为三栏：
  - 左栏「世界真相 · 隐藏事实（3）」：内容可编辑、确定度提示、「谁知道」角色 chips（`hidden` 小标签区分）；事实归属到角色。
  - 中栏「线索真相（2）」：每条标题 / 状态 / 真相 note 与关联角色；下方「我的视角只显示」公开钩子胶囊（如「钟楼停在零点，没有人来修」）。
  - 右栏「人物秘密（2）」+「揭晓节奏」：每个角色 1 句不公开的秘密 / 隐瞒点及谁知道；揭晓节奏写第一场 → 中段 → 终局的节奏（对应 §7.2 `hidden.secrets` / `revealPlan`）。
  - 面板底部：校验徽章（隔离校验 / 公开简介未泄露秘密 / 玩家初始 knows = 2 条公开事实）、「查看公开 / 隐藏对照」、设计声明（我的视角不渲染该区，不注入提示词；当前阶段不防技术型读取）。
- 重抽规则（原型可点，遵循目标 §2.1.3）：
  - 「重抽公开引子」只替换标题 / 前提 / 介绍；**用户已编辑的字段保留，只更新未编辑字段**（原型记录编辑标记，toast 报告保留数量）；人物与隐藏真相不动。
  - 「重抽人物」只替换人物公开简介一组；已编辑的简介保留、其余更新；公开引子与隐藏真相不动。
  - 旧稿保留 / 撤销按 M3-A 草案规则由实现落地（原型以 toast 示意）；「重抽整张」先确认并把当前草案另存为旧稿，已编辑区块默认不覆盖。
- 侧栏三张卡：「这张种子卡」「接下来」「内容边界」；说明重抽规则、下一步路径、summary 档位生成（草案阶段，约 1–2 次调用）与提示词原创边界。
- 主按钮：「下一步：选择我的角色」；底栏还有「上一步」「保存草稿」「重抽整张」。

### 5.4 ③ 我的角色（设计图 screen-3）

- 标题「这次，你想成为谁？」；说明「本剧本有 1 位可扮演人物 · 也可以不设」；顶部说明选我的角色后的默认视角与体验层软锁。
- 人物候选（4 位，2×2）：**只有带 `playable` 标记的角色可选**。示例中沈砚金色选中态 +「我的角色」徽章 + 初始位置 / 目标 / 情绪；白禾、周伯川、陆晚舟为 NPC（灰置禁用，标「NPC · 不可扮演」）。防剧透约束：`playable` 只标给初始 knows 不含任何隐藏事实、适合玩家代入的角色；白禾 / 周伯川知道隐藏事实、陆晚舟知道账本真相，若可选会「选完即剧透」，故示例禁用（理由见说明卡）；MVP 不放开知情角色（§14 #9）。
- 可扮演候选与 NPC 区别、`playable` 校验见 §7.2 / §8.3；导演剧本可与我的角色组合（保留角色但默认导演视角）。
- 右侧「进入后的默认视角」卡：`DEFAULT VIEW` + `我的视角 · 沈砚`；说明我的视角隐藏内容：他人隐藏事实与秘密 / 线索备注（只显示标题与状态）/ 提示词不主动揭露；剧本类型单选：「沉浸剧本 · 我的视角（推荐）」/「导演剧本 · 导演视角（全知）」；切换导演视角确认说明卡；软锁提示「当前阶段不防技术型剧透（快照 / 开发者工具 / 检查器仍全量）」。按钮「不设置我的角色（切为导演视角）」/「重新选择沈砚为我的角色」。
- 选择影响（原型已联动）：选沈砚 → 默认 `mode=immersive`、`playerCharacterId=shen`、`我的视角 · 沈砚`；手动改「导演剧本」→ 保留我的角色但默认「导演视角（全知）」；不设我的角色 → 沉浸单选禁用、强制导演视角；第 4 步草案 / 确认弹层 / 成功页同步显示。进入第一场沿用现有顶栏「我的视角 / 导演视角」切换与确认。
- 底部说明卡：「为什么只有沈砚可以扮演？」「切到导演视角时会发生什么」。
- 主按钮：「预览草案」。

### 5.5 ④ 草案预览（设计图 screen-4）

- 标题「落库前的最后一次检查」（`STEP 04 · 草案预览`）+ 徽章「来源 workshop」+「完整编辑器」入口示意；说明全部可编辑、确认前不写正式库。
- 左列（分组卡片）：
  1. 剧本信息：标题 / 我的角色 / 剧本类型 / 一句话前提 / 公开介绍 / 文风 / 旁白口吻 / 规则；底部来源行「AI 工坊（workshop）· 种子 wd-7f3a21c · AI 初稿 + 人工编辑 · 草案 v1」。设计图示例未单列标签 / 演出模板 chips，实现时可加入（复用 M3 的 5 套模板）。
  2. 人物与初始状态（4）：公开简介（可编辑）/ 层级 / 我的角色徽章 / 初始位置 / 情绪 / 目标 / 携带 / 初始 knows——我的角色显示「初始 knows：2 条公开事实」，NPC 以 `隐藏 knows` 标签显示（不在公开区）。
  3. 第一章 · 第一场：章名 / 场名 / 地点 / 时间 / 氛围 / 在场人物 / 本场目的 / 开场钩子（进入后由主演出展开，不是已写正文）/ 退场条件。
  4. 地点（2）与设定（2）：设计图为只读卡片 +「添加地点 / 添加设定」按钮示意；实现时可展开编辑。
  5. 线索与隐藏真相（仅作者可见，PRIVATE）：2 条线索（状态 / 隐藏备注 / 我的视角只显示标题与状态）、隐藏事实 3 条、玩家初始 knows 2 条公开事实、人物秘密 2 条；右上「打开完整隐藏真相」。
  - 说明：设计图示例没有独立的「事实与初始认知」面板，事实归属体现在人物初始 knows 与隐藏真相区；实现时可独立成组。原型里剧本信息、公开简介与标题可编辑；我的角色 / 类型由第 3 步及单选驱动并在第 4 步同步显示；标题与第 2 屏双向同步。
- 右列「创建前检查」：5 项检查（公开引子与隐藏真相隔离 0 重叠；人物 / 地点 / 线索引用合法；第一场存在且我的角色初始在场；我的角色 & 初始视角；初始提示不主动揭露、其余按 knows 注入）；主按钮「创建剧本并进入第一场」；次按钮「仅保存为本地草稿」「返回修改抽卡」；来源行；说明「创建后进入新剧本第一场（回合 0），不会自动写回合，也不会自动开始演出」。
- 右列下方两张卡：「这次会写入什么」（1 本剧本 / 1 章 1 场 4 人物 2 地点 2 设定 / 2 线索 3 隐藏事实 2 玩家已知 / 不公开项；失败 / 取消 / 超时不产生半个剧本）与「确认后你会看到」（成功页 / 进入第一场按钮 / 首页出现新剧本）。
- 点击主按钮（或底栏主按钮）：二次确认弹层「创建剧本《退潮之后》？」——列表列我的角色 / 默认视角 / 剧本类型 / 第一场 / 来源；「再想想」取消回到第 4 步；「创建并进入」确认。原型确认只演示流程不写数据库；实现时确认后调发布 API（事务 / 幂等 / 失败保留草案，见 §7.3 / §8.4 / §9）。

### 5.6 ⑤ 进入第一场（设计图 screen-5，成功态）

- 成功页：eyebrow `STEP 05 · 创建完成` + 成功图标；标题「《退潮之后》已经准备好开场」；副标题「新剧本已创建，默认进入第一场 · 潮汐钟楼。你可以现在入场，也可以先看看剧本。」；四格摘要（我的角色 沈砚 · 主演 / 默认视角 我的视角 · 沈砚 / 第一场 第一章 · 潮汐钟楼 / 当前回合 0 · 未写回合）；第一场场景预览（回合 0 · 等待开场；开场钩子文本）；「尚未发生的事情」说明（没有自动写第一回合 / 自动开始连续演出 / 替你发消息；AI 生成内容标注来源：AI 工坊 · 可编辑；公开引子已放进首页、隐藏真相未进首页与人物公开简介；当前阶段不防技术型读取的说明）；来源行「AI 工坊（workshop）· 种子 wd-7f3a21c · 草案 v1」。
- 按钮：「进入第一场」主按钮（进入现有舞台；第一场 0 回合，等待用户第一句，或由现有舞台提供「让 AI 演开场」）；「打开剧本资料」「返回剧本库」次按钮。
- 不自动生成开场回合（设计决定）：种子是静态结构 + 初始状态，零回合起步；若以后在发布检查里显式勾选「由开场白生成初始回合」才写入第 1 回合——MVP 不做，避免伪造历史 / 破坏只追加语义。
- 来源可在首页卡片 / 编辑器标注（`ScriptMeta.source = "workshop"`）；原型不真实创建数据，「进入第一场」等按钮以 toast 示意。

## 6. 设计图与视觉规范

- **新设计图**：`design/prototype/m4-workshop.html`（新文件，**不覆盖** `design/prototype/index.html`）。单文件 HTML/CSS/JS、无外链资源、离线可用；含 5 步切换（步骤条可点）、可编辑字段（演示：标题 / 前提 / 介绍 / 文风 / 旁白口吻 / 公开简介 / 隐藏事实文本）、分区重抽并保留已编辑字段、隐藏真相折叠、人物 / 视角选择、创建前检查、确认弹层、成功页、抽卡进度层、夜幕 / 纸页主题切换、`EN` 语言示意。
- **视觉语言**：复用 `design-system/living-stage/tokens.css` / `MASTER.md`：夜幕 `#0F0F23` / 表面 `#131327` / 卡片 `#1B1B30` / 文字 `#F8FAFC` / 次文字 `#94A3B8` / 强调金 `#CA8A04` / 亮金 `#E9B949` / 边框 `#2C2C52` / 危险 `#F87171` / 成功 `#34D399`；纸页主题背景 `#F2ECE1`、卡片 `#FFFDF7`、文字 `#221D16`、强调 `#8A5A10`。标题衬线字体，正文无衬线；圆角 12–16px；低对比发光只做点缀。
- **布局**：1440 桌面：顶栏（约 58px）+ 标题 / 步骤条 + 内容最大宽 1260px（第 1 屏左主栏 + 右侧栏；第 2 屏公开引子左列 + 侧栏，隐藏真相全宽三栏；第 4 屏左列 + 右列检查区）；底部固定动作条。≤1024 平板：两列改单列、侧栏下移；≤720 手机（390）：单列、步骤条横向滚动、卡片与表单堆叠、动作条自动换行、隐藏真相保持密封视觉，无横向溢出。实测 390×844 五步流程 `scrollWidth = clientWidth`，768 / 1024 视口亦无横向滚动；1440 下第 2 / 4 屏需纵向滚动，属预期。
- **公开 / 隐藏视觉分层**：公开引子金描边卡片；隐藏真相密封面板用暗金 / 暗红调、虚线描边、`lock` / `eye` 图标、`PRIVATE · 仅作者与导演视角可见` 胶囊；秘密字段带 `hidden` 小标签与「我的视角只显示」公开钩子。两区分开标题、说明与校验徽章，不做成同一张表单；第 2 屏与第 4 屏均用密封视觉。
- **可访问性**：按钮与可点卡片 `cursor: pointer` 和可见焦点（2px `--ring`）；表单可见 label 或 `aria-label`；步骤条 `aria-current=step`；隐藏真相区用真实按钮可键盘展开（`aria-expanded` / `aria-controls`）；弹层 `role=dialog` / `aria-modal`，Esc 关闭、打开时聚焦主按钮；正文对比度 ≥ 4.5:1；动效 150–300ms，`prefers-reduced-motion` 关闭非必要动画；图标全部内联 SVG，不用 emoji、不外链图片 / 字体。禁用候选带 `disabled` 与 `title` 说明。
- **i18n**：设计中文为源；实现时每条新文案写入 `__t` 词表 + `i18n-en.ts`（并同步 `docs/i18n-glossary.md`）；设计图顶栏 `EN` 为示意（点击以 toast 说明）。抽卡正文输出语言由 Step 1 `AI 输出语言` 控制（中文 / English），与界面语言独立。
- **设计图截图**（本轮产出）：`design/prototype/shots/m4-workshop-seed-1440.png`、`m4-workshop-drawing-1440.png`、`m4-workshop-result-1440.png`、`m4-workshop-result-hidden-1440.png`、`m4-workshop-cast-1440.png`、`m4-workshop-draft-1440.png`、`m4-workshop-confirm-1440.png`、`m4-workshop-done-1440.png`、`m4-workshop-paper-1440.png`、`m4-workshop-mobile-390.png`、`m4-workshop-mobile-result-390.png`、`m4-workshop-mobile-done-390.png`。整页截图（result / draft）在临时取消固定底栏遮挡的静态布局下拍摄，页面实际交互仍为固定底栏。真实浏览器验收（Chromium，1440×900 与 390×844）：五步主流程、抽卡层、分区重抽保留编辑、隐藏区折叠、我的角色 / 视角切换、确认 / 取消、主题切换均通过；Console 0 错误。

## 7. 数据模型草案（实现时落地；本文不写代码）

### 7.1 剧本元数据（建议）

- `ScriptMeta` 新增可选字段（不新增 DB 列，写入现有 `scripts.meta_json`；实现时需确认 `updateScriptMeta` 保留未知字段并同步 `.lspkg`）：
  - `source?: "manual" | "demo" | "workshop"`（首页 / 编辑器 / 导出标注来源；缺省视为 manual / demo 现状。**不用 `origin`**，避免与既有 `chapters.origin` / `scenes.origin`（manual | generated）同名不同义；首页卡片展示来源徽章）；
  - `tags?: string[]`（题材 / 基调标签；首页卡片与编辑器资料编辑显示 / 可改，属新增小改动）；
  - `workshop?: { draftVersion: 1; draftId: string; seed: Seed; templateId?: string; model?: string; generatedAt?: string; edited: boolean }`（来源记录 / 复现 / 幂等查重；不参与游玩；随 `.lspkg` 导出）。
  - 角色隐藏信息：`profile.privateNotes?: string`（作者 / 导演视角可见，我的视角与公开简介不显示；实现时作为 profile JSON 约定即可，无需新列；编辑器人物 Tab 可编辑）；若产品稳定后需要机器可校验的公开度，再考虑 facts / threads 的 `visibility` 字段。
  - **必须同步**：`types.ts` 的 `ScriptMeta`、`repo.updateScriptMeta`（保留未知字段 + 合并新字段）、`package.ts` 的 `SCRIPT_FIELDS` 白名单（否则 `.lspkg` 导入被拒）与 manifest（可带 `source` / `workshop` 摘要）、`.lspkg` 往返测试。
- 复用：`mode`（immersive / director）、`playerCharacterId`、`style`、`narratorTone`、`rules`、`intro`（公开 Markdown）、`premise`；`chapters` / `scenes` / `characters` / `locations` / `lore` / `threads` / `facts` 全部沿用现有表。
- **字段归属约束**：`title / premise / intro / tags / style / narratorTone / rules` 只能来自公开引子；`profile.description / role / speechStyle` 公开；`profile.privateNotes`、隐藏 facts、threads.note 属于隐藏区；公开引子与隐藏区不得出现同一段未公开文本。

### 7.2 工坊草案 JSON（抽卡输出 / 前端编辑 / 发布输入共用）

```json
{
  "version": 1,
  "draftId": "wd-...",
  "seed": { "idea": "…", "genres": ["海港", "悬疑"], "tones": ["冷峻"], "length": "one_chapter_one_scene", "rating": "teen", "language": "zh" },
  "public": {
    "title": "退潮之后",
    "premise": "一句话前提…",
    "intro": "Markdown 公开介绍（只写钩子与公开信息，不出现隐藏真相）",
    "tags": ["海港", "悬疑"],
    "style": "冷峻、潮湿、有画面感",
    "narratorTone": "第三人称冷峻，只写可见可闻",
    "rules": ["不替玩家角色做决定", "隐藏真相不得主动剧透"],
    "locations": [{ "ref": "l1", "name": "旧钟楼", "description": "…" }],
    "cast": [{ "ref": "c1", "name": "沈砚", "role": "归乡的验尸人", "publicBio": "…", "personality": "…", "speechStyle": "…", "tier": "lead", "playable": true, "initialLocationRef": "l1", "mood": "警觉", "goals": ["…"], "inventory": ["…"], "onstage": true }],
    "openingScene": { "title": "潮汐钟楼", "locationRef": "l1", "time": "退潮时分", "mood": "潮冷", "goal": "…", "entryCondition": "…", "exitCondition": "…", "onstageRefs": ["c1", "c2"], "ensemble": ["…"] },
    "starterLore": [{ "ref": "lore1", "title": "潮汐钟楼的旧闻", "content": "公开设定…", "keys": ["钟楼", "潮汐"], "constant": false }],
    "starterFacts": [{ "ref": "f0", "content": "潮水退去后钟楼会响三声", "certainty": 0.9 }]
  },
  "hidden": {
    "facts": [{ "ref": "f1", "content": "账簿被藏在钟楼中层的零件柜里", "certainty": 0.9, "knownByRefs": ["c3"] }],
    "threads": [{ "ref": "t1", "title": "失踪的账簿", "status": "open", "note": "账簿被白禾藏进零件柜，为了不让父亲背锅。", "relatedRefs": ["c1", "c3"] }],
    "secrets": [{ "ref": "s1", "subjectRef": "c3", "text": "白禾知道账簿的下落，也清楚父亲当年替谁修过钟。", "knownByRefs": ["c4"] }],
    "revealPlan": [{ "stage": "hook", "text": "退潮时指针倒走三格" }, { "stage": "mid", "text": "无灯船与账簿去向" }, { "stage": "twist", "text": "地契签字人" }]
  }
}
```

- `ref` 仅在草案内部使用（`c1`、`l1`、`f1`、`t1`…）；确认发布时由服务端映射为正式 id（或保留 `ref` 作为 id，需全局唯一；工坊每次建新剧本，正式 id 可用 `c-<uuid>` 或短 slug；草案内不直接信任客户端 id）。
- 数量与长度限制（服务端校验，MVP）：人物 3–5（至少 2 位公开简介完整、至少 1 位 `playable=true`）；地点 2–4；设定 ≤ 6；公开事实 ≤ 3；隐藏事实 ≤ 5；线索 ≤ 4；秘密 ≤ 5；揭晓节奏 ≤ 4 条；标题 ≤ 40 字；前提 ≤ 80；intro ≤ 1200；人物名 ≤ 20；publicBio ≤ 200；scene.goal ≤ 200；fact / thread note ≤ 300；禁止引用草案外的 id。
- `starterFacts`（公开事实，≤3）**自动加入所有 cast 的初始 `knows`**（公开公知）；`hidden.facts` 只加入 `knownByRefs` 指定角色的 `knows`，玩家初始不包含。**不设 `initialKnownFactRefs` 字段**（与「公开事实默认全知」重复且易错）。
- **可扮演约束**：`playable=true` 的角色不得出现在任何 `hidden.facts[].knownByRefs` 或 `hidden.secrets[].knownByRefs` 中（其 knows 不含任何隐藏事实）；**可以作为 `hidden.secrets[].subjectRef`**（秘密关于 ta 而 ta 不知情）；至少 1 位 `playable`，推荐主角。Step 3 只能从 `playable=true` 中选 `myCharacterRef`；NPC 可持有隐藏 knows。
- **隐藏事实可达性（warning，非阻断）**：每条 `hidden.facts` 至少应被一位 NPC 的 `knownByRefs` 知道，或被某条 `thread.note` / `secret.text` / `revealPlan.text` 提到；否则主演出模型没有任何途径看到这条真相（状态卡只按 `knows` 注入事实，`context.ts`），后续无法一致铺垫 / 揭晓。校验产出 `warnings[]` 但允许发布（作者可自行修正或忽略）。

### 7.3 发布落库映射

| 草案字段 | 落库 | 说明 |
| --- | --- | --- |
| public.title / premise / intro / tags / style / narratorTone / rules | scripts.meta（含 `mode`、`playerCharacterId`、`source: "workshop"`、`workshop` 元数据） | `mode` 由 Step 3 决定 |
| public.cast | characters + initial_state | profile：role / description=publicBio / personality / speechStyle / privateNotes（取自 hidden.secrets）；state：location / mood / goals / inventory / aliveStatus=alive / knows（starter + 自己的隐藏 facts）；lifecycle=active |
| public.locations | locations | name / description；exits 可留空或后续由动态导演补充 |
| 第一章 + public.openingScene | chapters（1 条）+ scenes（1 条，ord 0） | chapter title 例如「第一章 · 退潮之后」；scene.chapterId 指向新章；cast = onstageRefs 映射；ensemble 保留；state=open |
| public.starterLore | lore | title / content / keys / constant（保持公开设定） |
| hidden.facts | facts | content / certainty；id 生成；不自动写入玩家 knows；knownByRefs 映射到角色初始 knows |
| hidden.threads | threads | title / status / note（作者真相备注）、relatedCharacters；我的视角只显示标题与状态 |
| hidden.secrets | characters.profile.privateNotes（写到 `subjectRef` 对应角色） | 一条秘密可对应多个 subject；同一角色多条秘密拼接写入 `<subjectRef>.profile.privateNotes`；我的视角不显示；导演视角 / 作者编辑器可见；不进公开 intro / 简介 |
| hidden.revealPlan / seed / model / edited | scripts.meta.workshop | 来源 / 审计 / 可选重抽参考；不参与游玩注入；可随 `.lspkg` 导出 |
| public.cast[].playable | 仅草案 / 校验用（可选写入 scripts.meta.workshop.playableRefs） | 不落为角色字段；Step 3 与发布校验使用 |
| 我的角色（Step 3） | scripts.meta.playerCharacterId + mode | 只能从 `public.cast` 中 `playable=true` 且初始 knows 不含隐藏事实的角色里选；选了我的视角：mode=immersive；不设 / 选导演模式：导演视角；校验见 §8.3 |

- **事务**：发布在一个事务里写完上述表行 + 初始状态 + `source`，成功后返回 `{ scriptId, branchId, firstSceneId, firstChapterId }`；任一步失败全部回滚（不产生半个剧本）。0 回合、0 事件（设计决定）；第一场等待用户第一条输入（或由现有舞台提供「让 AI 演开场」按钮）。
- **重复发布（幂等，不建内存表）**：请求带 `draft`（含 `draftId`）；服务端先按 `meta.workshop.draftId` 查现有剧本，命中直接返回同一 `{ scriptId, branchId, firstChapterId, firstSceneId }`（200，幂等，重启后仍有效）；未命中再事务 `createScript`。前端按钮 loading 禁用兜底并发；同 `draftId` 并发双写以事务内查重 + 唯一性检查兜底（409 可重试）。

## 8. LLM 生成与校验设计

### 8.1 调用形态（建议）

- 使用 `summaryModel || scribeModel || stageModel` 档位（现有模型设置；不新增档位）；温度 0.7–0.8（创意）；输出 JSON（无 Markdown fence；解析器容错 code fence / 前后说明）；超时 90s / 次。
- **推荐 2 次调用（分阶段降低漂移）**：
  1. `performWorkshopPremise`：输入 seed → 输出 `public.title / premise / intro / tags / style / narratorTone / rules / locations / cast（公开部分）/ openingScene（含地点、目标）/ starterLore / starterFacts`；SSE 阶段 `premise`。
  2. `performWorkshopTruth`：输入公开区 + seed（+ 可选已编辑的公开区摘要）→ 输出 `hidden.facts / threads / secrets / revealPlan` + `knownByRefs`（引用已有 ref）、每人物 `playable` 标记（至少 1 位 true）；可另给 `suggestedPlayerRef` 建议，但以确定校验为准；SSE 阶段 `truth`。
  - 备选单次调用输出完整 `public + hidden`（省 1 次、JSON 复杂、失败率高、重抽要全重写）；MVP 建议 2 次，失败只重试失败阶段；重抽公开区时隐藏区重新校验或要求同步重生成（防公开与隐藏不一致）。
- SSE 事件（建议）：`phase`（understand / premise / cast / truth / validate / done）、`preview`（可选）、`draft`（完整草案）、`error`（可重试 / 不可重试）；`POST /api/workshop/draw` 可返回 SSE 或非流式 JSON（与现有 `turns` / `auto-run` 风格一致）；取消为协作式（客户端断开 / cancel 标记）。重抽单区用 `POST /api/workshop/redraw`。
- **重抽方向（direction，可选）**：`POST /api/workshop/redraw` 接受 `direction?: string`（trim 后 ≤300 字符，否则 400）；作为「【用户微调方向】…」附在对应阶段提示词（public / cast / scene → premise 提示词；hidden → truth 提示词）并明确仅作写作方向、仍须遵守 JSON 结构 / 数量 / 长度 / 公开隐藏隔离 / 引用 / playable 规则；`WorkshopPremiseRequest / WorkshopTruthRequest` 增 `direction?`；前端 Step 2 工具栏下新增「重抽方向（可选）」输入框（300 字限制、重抽中禁用），对该步所有单区 / 整卡重抽生效。
- 成本提示（UI）：`约 1–2 次摘要档位调用（推荐分阶段 2 次）· 10–30 秒`；重抽单区约 1 次调用。记录 `workshop` 元数据（model / generatedAt）但不暴露密钥。
- **指定模型（可选）**：Step 1 增「生成模型（可选）」输入框（带当前 settings 的 summary / stage / scribe 模型 datalist 建议，`localStorage["lsp-workshop-model"]` 记住）；`POST /api/workshop/draw` / `/redraw` / `/publish` 接受可选 `model`（trim 后 1–200 字符，仅允许 `[A-Za-z0-9._:/@+-]`，否则 400）；适配器用 `req.model || summaryModel || scribeModel || stageModel`；发布记入 `ScriptMeta.workshop.model`；留空沿用模型设置的摘要档位模型。

### 8.2 提示词政策（实现时写入 system / user）

- 你是互动叙事剧本的工坊编剧：根据用户的灵感种子，创作一部**原创**短篇互动剧本种子（输出语言按 seed）；必须原创，不模仿 / 不引用任何现有作品、角色、IP、真实人物；不输出外部作品名 / 角色名 / 台词改写。
- 只输出严格 JSON（按 §7.2 schema）；不要 Markdown 代码块 / 解释 / 前后缀；遵守所有长度与数量限制。
- **公开 / 隐藏强制分开**：`public` 只写首页 / 剧本介绍 / 玩家第一眼能看到的钩子与公开人物简介；不得出现隐藏事实、线索真相、人物秘密、揭晓节奏或「真相是…」；`hidden` 集中写真相、谁知道什么、线索备注、人物秘密、揭晓节奏；`public` 与 `hidden` 不得出现同一段未公开文本。
- 人物 3–5；公开简介 ≤ 2 句且不得泄露秘密；至少 1 位主角建议作为我的角色；所有人物默认知道全部公开 `starterFacts`；隐藏事实 `knownByRefs` 只给应当知道的 NPC（可无人知道，但应尽量让每条隐藏事实至少被一位 NPC 知道或在线索 / 秘密 / 揭晓节奏中提及）；秘密 `knownByRefs` 只给知情 NPC。
- 可扮演性：给 `public.cast[]` 标 `playable`；仅初始 knows 不含任何隐藏事实、适合玩家代入的角色可标 true（至少 1 位，通常为主角）；知情者 / 清算者标 false 作为 NPC。秘密的 `subjectRef` 可以是 playable（如玩家角色的身世），但 `knownByRefs` 不得含 playable。不要为了凑可扮演数量而把知道秘密的角色标 true。
- 一致性：不得让未出场角色出现在初始场上；不安排主角开局死亡或失能；线索 note 与事实一致；不凭空添加未列 ID；固定 1 章 1 场；地点引用已有 refs。
- 内容分级：按 seed.rating 控制语言与暴力程度；拒绝违法、仇恨、露骨性内容、真实人物 / 现实事件指控。
- 重抽单区：只重新生成该区；保留用户已改内容 / 锁定标记（`locks`）；不得修改未指定重抽的区块。
- **`{{USER}}` 占位符**：用户提供的提示词（Step 1「一个念头」与 Step 2「重抽方向」）里出现 `{{USER}}`（不区分大小写、容忍花括号内空白）时，服务端读取全局用户档案 `persona.name`：缺失名字 → 400「提示词包含 {{USER}}，请先在用户档案（persona）中填写名字」（不调用模型）；名字 >20 字符 → 400（角色名上限）；否则把占位符替换为档案名字写进发给模型的 seed.idea / direction，并在请求上带 `userName`：premise 提示词要求 `public.cast` 创建一位名字精确等于该名字的 `playable=true` 角色并加入第一场 `onstageRefs`，truth 提示词禁止把 ta 列入 `knownByRefs`；归一化后再由 `ensureUserCharacter` 兜底（存在则置 `playable=true` 并加入第一场；缺失则用模型给出的用户角色或按 persona 字段自动创建 `role=旅人 / tier=lead / playable` 角色；cast 已满 5 人时替换末尾非可扮演角色的 ref 保持引用有效），生成隐藏区后 `stripHiddenKnower` 清除其 `knownByRefs`，确保 `enforceWorkshopPlayable` 保留其为可扮演可选角色。重抽方向使用时在 public / cast / scene / all 重抽同样替换并确保角色存在；hidden 重抽只替换方向中的名字（已有角色时传 `userName` 规则）。不含占位符时不读取 persona、不注入用户名、不额外添加角色。

### 8.3 确定性校验（服务端，LLM 返回后与发布前各跑一次）

1. JSON 可解析、对象 / 字段类型 / 数量 / 长度符合 §7.2；不合法 → 重试 1 次；仍失败 → 422 可读错误 + 回退（手动 / 空白）。
2. 引用校验：cast.initialLocationRef / openingScene.locationRef ∈ locations；onstageRefs / facts[].knownByRefs / secrets[].subjectRef / secrets[].knownByRefs / relatedRefs ∈ cast；不存在未知 ref；每个 ref 唯一。
3. **公开 / 隐藏隔离（确定性口径）**：先把 public 与 hidden 两侧统一 mask 掉 cast 姓名 / 别名、地点名、`starterFacts` 原文（隐藏文本里提到公开人物名 / 地名是正常的，不能当泄露），再去空白与标点规范化；若公开区字段（title / premise / intro / tags / publicBio / personality / speechStyle / goals / inventory / 地点 / openingScene 各字段 / starterLore / starterFacts）与任一隐藏文本（facts.content / secrets.text / threads.note / revealPlan.text）的最长连续公共子串达到 **≥6 字且覆盖隐藏文本 ≥60%**（隐藏文本 <8 字时须 **≥80% 覆盖**，即整段包含）→ 视为泄露，拒绝并重试 1 次；仍失败返回 422。隐藏备注自然复用一句公开描写（如 8 字短句出现在 ~60 字备注里）不误报。公开人物简介中不应出现 privateNotes / secret 内容。语义级改写泄露无法靠确定性规则兜底，由提示词 + 重试 + 人工抽检负责。
4. 初始状态校验：每个 cast 有初始位置、aliveStatus=alive、lifecycle=active；至少 1 位 `playable=true`；`playable=true` 角色不得出现在 `hidden.facts[].knownByRefs` 与 `hidden.secrets[].knownByRefs` 中（可作为 `subjectRef`）；第一场 onstage 至少 1 人；无重复姓名；隐藏事实不得与 starterFacts 重复；knownByRefs / subjectRef 不引用不存在角色。
5. **`playable` 确定性派生兜底**：`eligible = cast 中不出现在任何 hidden.facts[].knownByRefs / hidden.secrets[].knownByRefs 的角色`；若模型标记的 `playable=true` 集合与 eligible 无交集（或缺失），取首个 eligible（优先 tier=lead）置为 `playable=true`；若 eligible 为空 → 校验失败重试 1 次。任何情况下不把知情 NPC 标为可扮演。
6. **可达性 warning**：每条 `hidden.facts` 至少被一位 NPC `knownByRefs` 知道，或被某条 `thread.note` / `secret.text` / `revealPlan.text` 提到；否则记入 `warnings[]`（不阻断发布）。
7. 发布时再次校验：草案结构 / 引用 / 隔离 / `playable` 规则 / `myCharacterRef` 为空或为 `playable=true` 的人物 / mode 合法（`myCharacterRef` 非空且 mode=immersive 才进我的视角；mode=immersive 但无 `myCharacterRef` → 400）；任何编辑后需重新通过校验；失败不改库；返回 `warnings[]`。

### 8.4 失败、重试与成本

- 抽卡失败 / 超时 → 保留 seed 与已编辑内容；提示「重试 / 返回修改 / 空白创建」；重试最多 2 次（可手动继续）。
- 单区重抽失败 → 保留旧内容并提示；不丢已编辑。
- 隔离校验失败 → 自动重试 1 次（提示「正在确保隐藏真相不进入公开引子」）；仍失败 → 不展示新草案（保留上一版），返回 422。
- 发布失败（服务端 / 校验） → 不创建任何剧本；保留草案，可重试或手动空白创建。
- 成本：约 2 次 / 次抽卡；整卡重抽 2 次；单区重抽 1 次；发布 0 次；UI 显示说明；记录 usage 到日志（不记内容 / 密钥）。

## 9. API 草案（实现时再落地；本轮不写代码）

| 方法 / 路径 | 用途 | 请求 | 响应 |
| --- | --- | --- | --- |
| `POST /api/workshop/draw` | 抽卡（SSE 或 JSON） | `{ seed, model?, locks?, draftId? }` | SSE：`phase` / `draft` / `error`；或 `{ draft, warnings? }` |
| `POST /api/workshop/redraw` | 单区 / 整卡重抽 | `{ draftId?, draft, section: public\|cast\|scene\|hidden\|all, locks?, seed, model?, direction? }` | 更新后的 `draft` / `{ draft, warnings? }`；已编辑区默认保留（`locks`）；`direction` 为本次微调方向（≤300 字符） |
| `POST /api/workshop/validate`（可选） | 编辑后的实时校验 | `{ draft, myCharacterRef?, mode? }` | `{ ok, errors[], warnings[], publicLeak: bool }` |
| `POST /api/workshop/publish` | 确认创建剧本 | `{ draft, myCharacterRef?: string\|null, mode: immersive\|director, model? }` | 201（新建）/ 200（同 `draftId` 幂等返回已有）`{ scriptId, branchId, firstChapterId, firstSceneId, warnings? }`；400/409/422 错误 JSON |
| `GET /api/workshop/drafts`（可选） | 本地 / 服务端恢复草稿 | — | 草稿列表（后续服务端会话；MVP 前端 localStorage 可不需要） |
- 错误风格沿用现有 `{ error: string }`（英文界面错误映射在实现时定）；安全：请求体上限沿用 JSON 上限；提示输入截断；intro Markdown 延续现有 `marked + DOMPurify`；图片不在 MVP；日志仅结构（耗时 / 模型 / 错误码），不记内容 / 密钥。
- 模型适配：`LLMAdapter` 新增可选 `performWorkshopPremise? / performWorkshopTruth?`（或 `performWorkshop` 单次）；`runtimeScriptedAdapter` 提供确定性草案供测试 / 演示；`openAIAdapter` 使用 summaryModel 档位；模仿 `performDraft` / `performReview` 的解析 + JSON 失败重试模式。

## 10. 状态、草稿保存与异常

- **前端状态机**：`idle → drawing → result → casting → draft → confirming → publishing → done | error`；任何阶段可回上一步（保留数据）；`drawing` 可取消（协作式，最多等当前调用返回 / 断开 SSE）。
- **本地草稿**：`localStorage["lsp-workshop-drafts"]`（列表，最多 3 份，带 `schemaVersion: 1`）：编辑防抖保存（≤ 1 次 / 500ms）；工坊入口显示「继续上次草稿（标题 / 时间）」；发布成功或明确丢弃后清除；不使用服务端表（MVP），不污染 `data/` SQLite；草案自身小（无封面）不担心配额。
- **编辑标记与重抽基线**：草案每个可编辑字段 / 区块记录 `generatedBaseline`（模型上次生成值）；`edited = 当前值 !== baseline`（改回原值自动解除锁定，不用 touch 布尔）；单区重抽只覆盖 `edited=false` 的字段并刷新 baseline；整卡重抽先把当前草案压入本地 `previousDrafts`（≤3 份）再生成，可恢复上一版。
- **离开 / 变更确认**：有未保存修改时关闭 / 返回 → 弹层「保存到本机草稿并离开 / 离开 / 继续编辑」；发布中不允许退出（或确认放弃但保留草案）。
- **刷新**：草稿恢复；发布成功后不再恢复（或记录 scriptId 引导前往）。
- **空 / 失败态**：无草稿 / 抽卡失败 / 校验失败 / 发布失败 / 网络断开；每个状态有明确文案与下一步（重试 / 返回修改 / 空白创建 / 返回剧本库）。

## 11. 验收标准（实现阶段）与测试计划

### 11.1 验收清单（实现时验证）

- [ ] 首页「新建剧本」可进入 AI 剧本工坊；5 步均可返回 / 前进；未发布前不写 DB（验证 scripts / characters / facts / events 无新增）。
- [ ] 种子输入 → SSE / 非流式抽卡：进度、可取消、失败可重试；约 2 次 summaryModel 调用；脚本化适配器可确定性测试。
- [ ] 生成结果含公开引子与隐藏真相分离；隐藏原文不在 public 区出现（确定性校验）。
- [ ] 编辑：所有字段可改；修改后重抽单区 / 整卡不覆盖已编辑（或显式确认覆盖）；保留上一版可恢复。
- [ ] 人物选择：3–5 位候选，至少 1 位 `playable`；只能从 playable 中选我的角色（其余 NPC 灰置禁用）；发布后 playerCharacterId / mode=immersive / 默认 player 视角正确；不设角色走导演视角。
- [ ] 草案总览显示全部结构，发布检查有效；确认后事务创建 1 章 1 场 + 人物 + 地点 + 设定 + 线索 + 事实 + 初始状态（0 回合 / 0 事件），进入第一场可读；`ScriptMeta.source=workshop`；失败不产生半成品；同 `draftId` 重复发布返回同一剧本。
- [ ] 所有 cast 初始 knows 含全部公开 starterFacts；hidden facts 只给 knownByRefs；秘密 `subjectRef` 可为 playable、`knownByRefs` 不含 playable；`playable` 确定性兜底生效。
- [ ] 我的视角：玩家初始 knows 不含隐藏事实；线索备注 / 人物 privateNotes / 其他角色档案隐藏；切导演视角有确认；不防技术型读取的说明在 UI 可见。
- [ ] 本地草稿：切页 / 刷新后恢复；发布后清除；离开确认生效。
- [ ] i18n：新增 UI 文案全部有 `__t` key 与英文条目；i18n-en.ts / docs/i18n-glossary.md 更新；测试通过；中 / 英切换后工坊全英文（数据 / 生成内容除外）。
- [ ] 响应式：1440 / 1024 / 768 / 390 无横向滚动；键盘可达；focus 可见；prefers-reduced-motion；夜幕 / 纸页主题。
- [ ] 失败回退：抽卡失败、隔离校验失败、发布失败、取消、网络断开均有可操作提示；可返回空白创建。
- [ ] 边界与安全：无外部作品名 / 真实人物 / 仿写；内容分级生效；日志不记录正文 / 密钥；来源审计 0 命中。

### 11.2 测试计划（实现时新增，建议 `tests/m4-workshop.test.mts`）

- **纯函数**：parseWorkshopDraft（容错 code fence / 前后说明 / 非法 JSON / 缺字段 / 超长截断）、validateWorkshopDraft（引用 / 数量 / 长度 / 隔离 / 初始 knows / playable 约束）、buildWorkshopPublicPreview（只显示公开区）。
- **隔离**：隐藏事实 / 线索 note / 秘密大面积出现在公开字段 → 拒绝；人物名 / 别名 / 地点名 / starterFacts 原文在两侧同时出现不误报（先 mask 再比对）；最长连续公共子串 ≥6 字且覆盖隐藏文本 ≥60%（短文本 ≥80% / 整段包含）判定；长隐藏文本里复用公开短句不误报；public 中允许 public starter facts。
- **HTTP / SSE**：mock LLM（performWorkshopPremise / performWorkshopTruth）→ 抽卡进度 / draft / 校验；失败重试；单区重抽保留编辑；取消；422 错误不落库。
- **发布**：mock draft → POST /api/workshop/publish 建本 → 快照 1 章 1 场、人物 knows（starterFacts 全体 + hidden knownByRefs）、facts / threads、初始状态、默认视角；失败回滚；同 draftId 重复提交幂等（200 返回同一 scriptId）；.lspkg 导出导入保留 source / tags / workshop。
- **真实模型冒烟（人工验收）**：固定 3 个 seed（悬疑 / 温情 / 荒诞；中文 / 英文各 1）抽卡 2 次；人工评审一致性 / 知识泄露（公开区是否泄露隐藏）/ 文风 / 可玩性；记录报告 `docs/audit/m4-workshop-*.md`。
- **UI 验收**：1440 / 390 截图；五步可点击；Console 0 错误；键盘 & 主题；中 / 英切换；离开 / 刷新恢复。

## 12. 风险与缓解

| 风险 | 缓解 |
| --- | --- |
| LLM JSON 漂移 / 字段缺失 / 引用不存在 | 严格 schema + 2 次分阶段调用 + 服务端确定校验 + 重试 1 次 + 422 可回退；前端编辑后重新校验 |
| 隐藏真相进入公开引子 / 人物简介 | 输出 schema 物理分离 + 校验隐藏原文不出现在 public + 重试 + 不展示失败草案；人工抽查 |
| 生成内容同质 / 平庸 / 套路 | 种子可给题材 / 基调 / 点子；随机灵感；可重抽单区与整卡；温度与多样性提示；真实模型评审迭代 |
| 仿写 / IP / 内容分级风险 | 提示词强制原创与分级；用户可见 AI 生成标注；人工抽检；后续可加敏感词 / 引用检查 |
| 重抽覆盖用户修改 | 锁定 / 保留规则（同 M3-A）：只重抽未编辑区域；覆盖需显式确认并保留上一版 |
| 用户等 10–30 秒放弃 | SSE 阶段进度 + 预计耗时 + 取消 / 重试；失败可空白创建；单区重抽更快 |
| 成本不可控 | summary 档位、每抽 2 次调用、重抽单区 1 次、限制长度 / 数量、日志 usage |
| 发布产生半个剧本 / 重复创建 | 事务写入 + 幂等键 + 前端 loading 禁用 + 失败回滚 |
| 与 M3 能力冲突（我的视角 / 严格模式 / 动态导演 / i18n） | 复用现有接口与词表；我的视角不防技术读取；工坊产出走相同事件 / 摘要 / 事实来源；新文案全量 i18n |
| 范围蔓延（多章 / 图像 / 语音 / 服务端会话） | 明确非目标与分期（§13）；MVP 只做 1 章 1 场 + 本地草稿 |

## 13. 分期（建议，非承诺日期）

- **MVP（M4 先做）**：§5 五步 + 抽卡 2 次阶段 / SSE、公开隐藏隔离、编辑与单区 / 整卡重抽保留、我的角色选择与默认我的视角、草案预览与发布事务、本地草稿、i18n、响应式、mock + 真实模型验收。
- **P1（有反馈后）**：服务端会话 / 跨设备草稿；更精细的局部重抽锁；多套演出模板 / 题材预设；示例灵感库；发布后可一键「让 AI 演开场」；质量评分 / 复用上一季角色。
- **两章 · 完整弧光（已实现 2026-12-30）**：见 [docs/M4-WORKSHOP-ARC.md](M4-WORKSHOP-ARC.md)（2 章 × 2–3 场、3 次调用、草案 v2 `chapters[]`、hidden ending / revealPlan 映射、增删场次与锁、发布 2 章 N 场；真实模型 3 seed 冒烟见 `docs/audit/m4-workshop-arc-20261230.md`）。
- **P2 / 后置**：多章多场长剧本、更多语言输出、图像 / 配音（仍后置）、按视角过滤与隐藏检查器（产品稳定后再评估，不承诺）、草稿分享、内容审核自动化。

## 14. 待确认决策（2026-12-30 评审通过，已定稿）

> 评审记录：[docs/audit/m4-workshop-design-review-20261230.md](audit/m4-workshop-design-review-20261230.md)。11 项全部确认如下（含评审修正），实现按此执行。

1. 选定「我的角色」后默认 `mode=immersive`、默认我的视角；允许改选导演剧本（`mode=director`，保留我的角色但默认导演视角）；不设我的角色 → 强制导演视角。
2. 不必须选我的角色才能发布；主路径推荐设置。发布校验拒绝「`mode=immersive` 但无 `myCharacterRef`」。
3. 抽卡 **2 次调用**（`performWorkshopPremise` 公开区 → `performWorkshopTruth` 隐藏区）；失败只重试失败阶段；单区重抽 1 次；重抽公开区后重跑隔离校验。
4. 人物秘密落 `profile.privateNotes`（无 schema 变更；我的视角不显示；编辑器人物 Tab 可编辑）；一条秘密对象可为多人，按 `subjectRef` 写入；语义区分 `subjectRef`（谁是秘密对象，可为 playable）与 `knownByRefs`（谁知道，不含 playable）。
5. `ScriptMeta` 新增 `source?: "manual" | "demo" | "workshop"` / `tags?: string[]` / `workshop?: {...}`，放 meta JSON（schema 保持 v8）；字段名用 `source` 不用 `origin`；同步 `types.ts / updateScriptMeta / package.ts SCRIPT_FIELDS / manifest / .lspkg 往返测试`；`tags` 在首页与资料编辑可改。
6. 本地草稿只走 `localStorage["lsp-workshop-drafts"]`（≤3 份 + schemaVersion + `generatedBaseline` + `previousDrafts`），无服务端会话。
7. 不生成开场回合：0 回合 0 事件起步，不伪造只追加历史。
8. 不生成首页封面：留空渐变，可后续编辑器上传。
9. `playable` 仅给初始 knows 不含任何隐藏事实的角色（MVP 不放开知情角色）；秘密对象可以是 playable，但 `knownByRefs` 不得含 playable；playable 可多位，至少 1 位，不得为凑数放宽。
10. 输出语言独立于界面语言：`seed.language: "zh" | "en"`；提示词强制输出语言；长度上限统一按字符计。
11. `playable` 由模型标记 + 确定性校验兜底：`eligible = 不在任何 hidden knownByRefs 中的角色`；模型标记与 eligible 无交集或缺失 → 取首个 eligible（优先 lead）；eligible 为空 → 重试 1 次；任何情况下不把知情 NPC 标为可扮演。

## 15. 设计产物索引

- 设计文档：`docs/M4-WORKSHOP.md`（本文件）
- 设计图：`design/prototype/m4-workshop.html`（新文件，不覆盖 `design/prototype/index.html`）
- 截图（主要）：`design/prototype/shots/m4-workshop-seed-1440.png`、`m4-workshop-drawing-1440.png`、`m4-workshop-result-1440.png`、`m4-workshop-cast-1440.png`、`m4-workshop-draft-1440.png`、`m4-workshop-done-1440.png`、`m4-workshop-mobile-390.png`
- 截图（补充）：`m4-workshop-result-hidden-1440.png`、`m4-workshop-confirm-1440.png`、`m4-workshop-paper-1440.png`、`m4-workshop-mobile-result-390.png`、`m4-workshop-mobile-done-390.png`
- 截图备注：整页截图（result / draft）为临时取消固定底栏遮挡的静态布局拍摄，页面实际交互仍为固定底栏；真实浏览器验收 Chromium 1440×900 与 390×844，Console 0 错误。
- 关联：`ROADMAP.md`（M4 工坊条目）、`DESIGN.md`（全局设计 / M3 已有能力）、`design-system/living-stage/`（tokens）、`design/prototype/NOTES.md`（设计稿截图说明）

- 评审记录：[docs/audit/m4-workshop-design-review-20261230.md](audit/m4-workshop-design-review-20261230.md)（2026-12-30 通过，§14 已定稿）。

> 注：§14 已确认，按本稿实现 M4 剧本工坊 MVP；实现细节可再按代码现状微调，但不再改变信息边界与已确认决策。

## 16. 实现与验收记录（2026-12-30）

- **实现**：`packages/engine/src/workshop.ts`（归一化 / 校验 / 隔离 / playable 兜底 / 公开预览）、`packages/server/src/workshop.ts`（抽卡 / 重抽合并 / 发布事务与幂等）、`packages/server/src/llm.ts`（`performWorkshopPremise? / performWorkshopTruth?` + 提示词 + 脚本化草案）、`packages/server/src/server.ts`（`/api/workshop/draw|redraw|validate|publish`）、`packages/web/src/workshop.tsx` + `styles.css`（五步流程、本地草稿、离开确认、四语言文案 `__t` / `i18n-en.ts` / glossary）、`manage.tsx`（剧本 `tags`、人物 `privateNotes`）、`App.tsx`（第 4 视图 `workshop` 与首页入口）、`types.ts`（`ScriptMeta.source / tags / workshop`）、`repo.ts`（`updateScriptMeta` 合并新字段）、`package.ts`（`SCRIPT_FIELDS` / manifest / 往返保留）。
- **自动化**：`tests/m4-workshop.test.mts`（7 组：纯函数归一化；校验 / 隔离 / 引用 / playable / 可达性 warning；playable 兜底与预览、提示词；HTTP 抽卡 JSON + SSE + 重试 + 失败不落库 + 适配器缺失 501；重抽单区 + locks 保留 + 隐藏项锁 + 非法草案 400；校验端点 + 发布事务 / 幂等 / 方向校验 / 标签 PATCH；`.lspkg` 往返保留 source / tags / workshop）。`npm test`、`npm run typecheck`、`npm run build:web` 通过。
- **真实模型实测与修正（2026-12-30）**：对 3 个 seed 直接调用真实模型两阶段生成，实测失败类型为：① 公开事实与隐藏事实同名 ref（已改为按集合命名空间判重 + 发布分集合 id 映射）；② 隐藏备注自然复用公开介绍短句（如「报房价一分不多收」）导致隔离误报（已改为最长连续公共子串 ≥6 字且覆盖隐藏文本 ≥60% 才判泄露；3 个 seed 重测 3/3 通过，约 47–50 秒/次）；③ 模型把地点 ref `l1` 写进 `relatedRefs / knownByRefs`（生成后 `sanitizeWorkshopHiddenRefs` 过滤为仅保留 cast ref，提示词明确 relatedRefs 只能填人物）；④ 公开区引用错误仅重试公开区（`workshopPublicRefErrors`）。另增「生成模型（可选）」输入与接口 `model?` 透传。
- **追加（2026-12-30）：两章 · 完整弧光已实现**：按 [docs/M4-WORKSHOP-ARC.md](M4-WORKSHOP-ARC.md) 实现 draft v2（`public.chapters[]`、`hidden.ending`、`revealPlan.chapterRef/sceneRef`）、3 次调用（premise → `performWorkshopScenes` → truth）与 5 段进度、章节场次编辑器与增删场次、Step 3 仅 `playable ∩ 第一场 onstage`、发布 2 章 N 场（0 回合 0 事件）与 `workshop.ending/revealPlan` 映射、本地 v1 草稿自动迁移；真实模型 3 seed 冒烟通过（`docs/audit/m4-workshop-arc-20261230.md`，63–76 秒/次）。视图草案 schema 仍为 v2 统一 `chapters[]`。
- **追加（2026-12-30 新反馈）：{{USER}} 占位符**：Step 1 念头输入与 Step 2 重抽方向下方显示提示（读取 `GET /api/settings/persona` 显示当前档案名字或「尚未填写」）；含 `{{USER}}` 时服务端用 `persona.name` 替换并确保生成可选（`playable`、第一场在场、不知道隐藏真相）角色（含兜底创建 / cast 满 5 替换）；单测覆盖替换、兜底、重抽方向、缺名字 / 过长 400、不含占位符不注入。
- **追加（2026-12-30 新反馈）**：所有重抽（公开引子 / 人物 / 第一场 / 隐藏真相 / 整张）共用 Step 2 的「重抽方向（可选）」输入框，填写后随 `direction` 传给对应阶段模型作为本次微调写作方向（≤300 字符，校验失败 400），不改变隔离 / 引用 / 数量 / 锁定规则；重抽期间输入与按钮一起禁用。提示词测试与 HTTP 透传测试已覆盖。
- **边界**：MVP 只做一章一场 + 0 回合 0 事件；不生成封面 / 开场回合；不防技术型读取（体验层软锁）；草稿只在本机 localStorage；真实模型冒烟（固定 3 个 seed + 人工复核）按 §11.2 另开任务执行。
