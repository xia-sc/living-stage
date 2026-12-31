# 幕间 · M1 UI 原型说明（定稿）

> 状态：**已定稿（2026-12-30）**。用户已确认 5 条 UI 决策；`packages/web` 施工以本原型与 `design-system/living-stage/MASTER.md` 为准。
> 原型文件：`design/prototype/index.html`（单文件、零依赖、离线可打开；示例数据仅演示，不发请求、不写盘）。
> 设计系统来源：`design-system/living-stage/MASTER.md`、`tokens.css`、`tokens.json`（ui-ux-pro-max `--design-system` 生成）。

## 1. 已确认的设计决策

| # | 决策 | 落实 |
| --- | --- | --- |
| 1 | **保留「夜幕」「纸页」双主题并支持切换** | 顶栏月亮/太阳图标切换；默认夜幕；`localStorage` 记忆；两套令牌都维护（`[data-theme="paper"]`） |
| 2 | **桌面右栏默认收起**，点顶栏「活状态」打开 | 1440 宽默认两栏（左栏 + 舞台居中）；打开后 >1240 为第三栏推挤舞台；≤1240 为右侧抽屉（遮罩在背后，z-index 45） |
| 3 | **角色库 / 设定库 / 线索与事实 → 右栏分段 Tab** | 右栏 Tab：角色（在场状态卡） / 设定（静态资料与注入标记） / 线索与事实（未结线索 + 关键事实）；左栏资料入口打开右栏并选中对应 Tab |
| 4 | **状态变化入口只在每条回合上** | 回合元信息里的 `状态变化 · n` 按钮；右栏不再放「查看本轮状态变化」；点击开右侧 diff 抽屉 |
| 5 | **模型设置保持顶栏弹层** | 顶栏齿轮打开 `<dialog>`：网关地址、密钥不回显、三档模型、连接测试、reasoning/max_tokens 提醒 |

**命名**：顶层单位叫「剧本」（Script）。章、场、角色、地点、设定、线索、事实、回合与事件都是同一本剧本的组成部分；界面文案用「剧本」，代码/数据库用 `Script` / `scripts` / `scriptId` / `script_id`（旧称 作品/Work 已废弃，SQLite schema v2 自动迁移）。

### 1.1 人物表：层级与生命周期（2026-12-30 定稿）

- **层级**：主演 `lead`（全剧本、完整档案、全程跟踪，不自动退场）/ 常驻 `recurring`（全剧本，不在场也可召回）/ 章节人物 `arc`（一章/篇章，章末归档可提升）/ 场次人物 `bit`（一场，场末归档可提升）/ 群像 `ensemble`（不建角色，只作场次卡一行；被点名互动才具名化）。
- **生命周期**（与生死分开）：`planned` 已登记未出场 / `active` 活跃（在场由场次 present 决定）/ `archived` 已归档（不进入每轮上下文，保留档案与最后状态）。**归档≠死亡，退场≠死亡**；dead/missing 仍不能说话/行动，归档者召回后正常行动。
- **引入**：模型可当场引入场次人物（带正文 evidence、名字/别名唯一、每场上限默认 3、只能 bit 层级）；场末未提升的场次人物自动归档。
- **提升**：场末模型建议 + 用户确认（确认条：提升为章节人物 / 保持并归档 / 删除）；**用户也可随时直接提升任意角色**（场次→章节→常驻→主演），保留状态卡、只补档案。模型不能直接提升成主演/常驻。
- **召回**：用户可把未在场（常驻/章节）或已归档/计划中的人物召回到当前场（加入 present、位置设为当前场地点、恢复最后状态）；模型可建议但不主动召回。
- **群像**：码头脚夫 2–3 人只是场景一行描述，不建角色卡、不占角色状态卡预算；被点名（「酒保递来一张纸条」）才具名化为场次人物。
- **预算与记忆**：每轮只注入在场状态卡（≤6 人）；场/章摘要带「人物变动：新增/提升/归档/待回收」。

原型右栏「角色」Tab 已展示：在场卡片（主演/常驻/章节 徽章、编辑状态、塞拉斯的「提升为常驻」）；「其他人物」列表（老周 场次·已归档、莫里斯 章节·未在场、魏斯 章节·计划中，带「召回」「提升」按钮）；群像说明与场末人物确认条说明。

## 2. 设计系统摘要（来自 ui-ux-pro-max）

- 产品类型：Theater/Cinema + 写作工具 → **App Shell** 模式；密度 7/10、动效 4/10、变化度 6/10。
- 风格：**Dark Mode (OLED)** 延伸为「夜幕剧院」：深靛底 `#0F0F23`、卡片 `#1B1B30`、聚光金 `#CA8A04 / #E9B949`、正文 `#F8FAFC`、次要文字 `#94A3B8`。
- 排版：标题用衬线（Cormorant Garamond 回退 Georgia/宋体），UI 用无衬线（Noto Sans SC / 微软雅黑）；**剧本正文（旁白/对白）用衬线**，是舞台阅读感的主要来源；原型不加载外链字体，全部走系统字体回退，离线可用。
- 动效：抽屉/弹层 160–280ms 缓动；`prefers-reduced-motion` 全部关闭。
- 图标：自绘内联 SVG 线条图标（`<symbol>` + `<use>`），不用 emoji 当图标；图标按钮均有 aria-label。
- 对比度：正文/次要文字对比度 ≥ 4.5:1；焦点环统一 2px `--ring`；桌面控件 ≥ 36px。

## 3. 界面结构（桌面 1440 默认：右栏收起）

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ 顶栏：幕间 | 剧本/章/场 面包屑 | 上下文 1754/3500 ▓ | 活状态 | 日志 主题 设置 │
├──────────────┬─────────────────────────────────────────────────┬─────────────┤
│ 左栏 274px   │ 中栏（舞台，max 800px 居中）                     │ 右栏（可选） │
│ 剧本卡       │ 场头：章·场、标题「旧码头」、分支/回退/结束本场   │ 点顶栏打开   │
│ 剧本·章与场  │ 元信息：地点/时间/氛围/视角；目的；在场角色 chip  │ Tab: 角色    │
│  01 雾港     │ ───────────────────────────────────────────────  │ 设定 / 线索  │
│   i 旧码头 ◀ │ 剧本流：回合 01 02 03 …                          │ 与事实       │
│   ii 灯塔地窖│   输入行 → 旁白 / 对白 / 舞台说明                │              │
│   iii 钟楼下 │   回合元信息 + 「状态变化 · n」（唯一入口）        │              │
│ 02 退潮      │                                                  │              │
│ 资料：角色库 │ ───────────────────────────────────────────────  │              │
│ 设定库       │ 导演台：说者 chips（导演/旁白/扮演某人）          │              │
│ 线索与事实   │        输入框 + 快捷指令 + 发送                  │              │
│ 导入角色卡   │        回合数 / 注入上限提示                     │              │
│ 模型与网关   │                                                  │              │
└──────────────┴─────────────────────────────────────────────────┴─────────────┘
```

- **左栏**：剧本卡（切换剧本）、「剧本 · 章与场」树（进行中/未开场/锁定的场次、章折叠）、资料入口（角色库 / 设定库 / 线索与事实 点击打开右栏对应 Tab；另有 导入角色卡、模型与网关）。
- **中栏**：场头（标题、状态、分支/回退/结束本场、地点/时间/氛围/视角、本场目的、在场角色 chip）；剧本流按回合展示（先用户输入，再旁白/对白/舞台说明；衬线正文、首段首字下沉）；每个回合带 `状态变化 · n`；底部导演台。
- **右栏（默认收起）**：顶栏「活状态」按钮打开（`aria-expanded`）；桌面 >1240 为第三栏推挤舞台；≤1240 为抽屉（遮罩层级 40，抽屉 45）。头部关闭按钮可收起；Esc 收起。面板内 3 个 Tab（`role=tablist`，左右方向键切换）：角色 / 设定 / 线索与事实。
- **导演台**：说者切换 chips（导演指令 / 旁白 / 扮演雷伊 / 扮演米拉 / 扮演塞拉斯）；输入框（Ctrl+Enter 发送）；快捷指令（推进时间、让某人开口、重生成上回合、上下文）；回合数 / 注入上限提示。

## 4. 覆盖的弹层与抽屉

| 界面 | 触发 | 说明 |
| --- | --- | --- |
| 状态变化抽屉（右侧 470px） | 每条回合上的「状态变化 · n」 | 逐条 diff（角色、字段、前值 → 后值、正文证据、事件 #seq、操作序号）；每条可撤销、可全部撤销；说明撤销 = 追加 system 事件，不删历史 |
| 上下文检查器（右侧 640px） | 顶栏预算 chip / 快捷指令 / 右栏底部 | 1754 / 3500 token、进度条、各段用量/上限/占比/说明（必带 1–4 标记）、裁剪顺序说明、可展开注入文本预览、dropped 预览 |
| 模型与网关弹层 | 顶栏齿轮 / 左栏 / 侧栏 | 网关地址（默认 `http://127.0.0.1:3425/v1`）、API 密钥（不回显）、三档模型下拉（主演出/场记/摘要，选项为 Magpie 实测 5 个模型）、连接测试（原型模拟）、reasoning/max_tokens 提醒 |
| 导入角色卡 CCv3 弹层 | 左栏「导入角色卡…」 | 拖放区 + 选择文件 + 示例解析预览（角色档案 1、设定条目 2、开场白 1）；按公开规范独立解析、导入为初始状态事件 |
| 主题切换 | 顶栏月亮/太阳图标 | 保留夜幕 / 纸页两套主题切换（默认夜幕，`localStorage` 记忆） |
| 右栏 Tab：角色 | 顶栏「活状态」/ 左栏角色库 | 人物表：在场角色状态卡（头像、名字、身份、状态徽章、层级徽章、地点/情绪/目标/状况/携带/关系/已知事实、编辑状态、提升为常驻）；其他人物（已归档 / 未在场 / 计划中，带 召回 / 提升）；群像（非角色）；场末人物确认条 |
| 右栏 Tab：设定 | 右栏 Tab / 左栏设定库 | 剧本静态资料：海雾（本轮已注入 · 96）、港务规矩（未注入）、世界规则（常驻 · 42 token）+ 说明「默认不常驻，按场次检索注入，受 lore 500 token 上限约束」 |
| 右栏 Tab：线索与事实 | 右栏 Tab / 左栏线索与事实 | 未结线索（进行中 / 已推进）+ 关键事实（知：某人） |

## 5. 交互细节与无障碍

- 弹层用原生 `<dialog>.showModal()`：焦点进入、Tab 陷阱、Esc 关闭、关闭后焦点回到触发按钮。
- 抽屉手动焦点陷阱：打开聚焦关闭按钮，Tab 在抽屉内循环，Esc 关闭并还原焦点；背景 `#appRoot` 用 `inert` 隔离；点击遮罩关闭。
- 右栏 Tab 使用 `role="tablist" / role="tab" / role="tabpanel"`、`aria-selected`、`aria-controls`、`tabindex` 管理；支持 ←/→/Home/End。
- 顶栏「活状态」按钮有 `aria-controls="rail"` 与 `aria-expanded`；打开/关闭时同步 aria-label（打开/收起活状态面板）。
- 图标按钮全部有 `aria-label`；当前场次 `aria-current="true"`；说者 chips 用 `aria-pressed`；章折叠 `aria-expanded/aria-controls`；预算 chip aria-label 带数字。
- 发送演示：空输入时聚焦输入框 + toast；提交后 950ms 模拟「主演出与场记校验中…」并追加演示回合（Turn 04），回合数更新；原型不调用真实模型。
- Toast 底部居中、`aria-live="polite"`，2.8 秒消失，用于所有未实现入口的反馈，避免死按钮。
- 移动端（390×844 实测）：顶栏收为菜单 + 品牌 + 预算缩写（`1754 / 3500`）+ 活状态/日志/主题/设置图标；≤940 状态按钮隐藏文字；无横向溢出；左右栏均为抽屉，层级 45 高于遮罩 40。

## 6. 施工口径（M1-3 / 后续）

- `packages/web`（React + Vite）按本原型实现：左栏 + 舞台两栏为默认布局；右栏为可开合第三栏（>1240）/抽屉（≤1240），内容为三个 Tab。
- 主题两套令牌都保留，默认 `night`；用户切换写入 `localStorage`。
- 状态变化入口只在每条回合上；右栏不重复放。
- 模型与网关设置保持顶栏弹层（不另做设置页）。
- 人物表：右栏「角色」Tab 实现层级徽章、其他人物（已归档/未在场/计划中）、召回/提升按钮、群像、场末人物确认条；引入/提升/归档/召回写成事件（introduceCharacter / promoteCharacter / archiveCharacter / recallCharacter）。
- 所有破坏性/未实现入口仍须给出可见反馈（toast/对话框），不静默。

## 7. 原型内不真实的部分（勿当实现）

- 所有示例数据（剧本/角色/回合/状态/事件号/用量数字）均为手写常量。
- 发送消息、重生成、推进时间、连接测试、导入、保存设置均为界面演示（toast/本地 DOM 变化），不调用模型、不读写文件或数据库。
- 模型选项来自 2026-12-29 对 Magpie `/v1/models` 的实测；密钥字段仅展示「已从本机环境加载（原型不回显）」。
- 切剧本 / 切场次 / 分支 / 回退 / 结束本场 / 编辑角色等为占位入口（toast）。

## 8. 截图（`shots/`）

- `shots/stage-dark-1440.png` 夜幕主界面（默认右栏收起，1440）
- `shots/stage-paper-1440.png` 纸页主题（1440）
- `shots/rail-roles-1440.png` 右栏·角色 Tab（在场卡片与层级徽章）
- `shots/rail-people-1440.png` 右栏·角色 Tab 下半（其他人物、召回/提升、群像、场末确认条）
- `shots/rail-lore-1440.png` 右栏·设定 Tab
- `shots/rail-threads-1440.png` 右栏·线索与事实 Tab
- `shots/diff-drawer-1440.png` 状态变化抽屉
- `shots/inspector-1440.png` 上下文检查器（旧版列宽截图，实际以原型为准）
- `shots/settings-modal-1440.png` 模型与网关弹层
- `shots/import-modal-1440.png` CCv3 导入弹层
- `shots/stage-demo-turn-1440.png` 发送演示回合（旧版带右栏截图）
- `shots/stage-mobile-390.png` 移动端夜幕（390，默认收起右栏）
- `shots/mobile-nav-390.png` 移动端左侧导航抽屉
- `shots/mobile-rail-390.png` 移动端右栏活状态抽屉

## 9. 如何打开

直接双击 `design/prototype/index.html`（`file://`）即可；或在本目录 `python -m http.server 4173` 后访问 `http://127.0.0.1:4173/index.html`。无需构建、无外链资源。

## 10. M1 实测截图（真实 packages/web + Magpie）

- `shots/m1-app-stage-1440.png` 真实应用默认舞台（种子 2 回合 + 真实 Magpie 回合）
- `shots/m1-app-rail-1440.png` 右栏人物表（真实数据，含米拉学到的事实/目标）
- `shots/m1-app-diff-1440.png` 状态变化抽屉（真实回合 7 条操作与证据）
- `shots/m1-app-inspector-1440.png` 上下文检查器（721/3500、7 段用量、注入文本预览）
- `shots/m1-app-settings-1440.png` 模型与网关弹层（真实连接测试：5 个模型）
- `shots/m1-app-after-send-1440.png` UI 发送真实回合并自动打开 diff 抽屉
- `shots/m1-app-mobile-390.png` 真实应用移动端（390 宽，右栏抽屉与人物表）

### 10.1 首页剧本库与剧本介绍（2026-12-30 追加）

- `shots/m1-home-1440.png` 首页剧本库（卡片、章/场/人物数、内联新建、单击看介绍/双击直接进入）
- `shots/m1-intro-1440.png` 剧本介绍页（由本机 `.md` 载入并保存的 Markdown 渲染：h1/h2/列表/引用）
- `shots/m1-editor-intro-1440.png` 编辑剧本资料 → 剧本信息（Markdown 介绍文本域与「载入 Markdown 文件…」）
- `shots/m1-home-mobile-390.png` / `shots/m1-intro-mobile-390.png` 390 宽移动端首页与介绍页（无横向溢出）

### 10.2 首页封面背景图（2026-12-30 再追加）

- `shots/m1-home-cover-1440.png` 首页卡片使用本机图片封面（图片铺满 + 暗色遮罩保证标题可读；无封面时仍为渐变色块）
- `shots/m1-editor-cover-1440.png` 编辑剧本资料 → 剧本信息 的「首页封面图片」设置（预览、选择本机图片、从剧本包读取封面、移除封面）
- `shots/m1-home-cover-mobile-390.png` 390 宽首页有封面卡片（无横向溢出）

### 10.3 我的角色（2026-12-30 再追加）

- `shots/m1-player-1440.png` 右栏雷伊人物卡「我的角色」徽标与说者行金色「我 · 雷伊」、占位文案「以 雷伊 的身份说话或行动……」
- `shots/m1-player-turn-1440.png` 以「我 · 雷伊」身份发一轮真实 Magpie 回合（Turn 03，AI 只让塞拉斯/米拉对白，无 rai 对白）
- `shots/m1-editor-player-1440.png` 编辑剧本资料 → 剧本信息 的「我的角色（只有你能扮演）」下拉

### 10.4 M2-1 长程记忆（2026-12-30；真实 OpenKodo 1214 + Magpie）

- `shots/m2-scene-summary-1440.png` 编辑剧本资料 → 场：由 OpenKodo 生成的场摘要（来源事件 #1–#2，「重生成场摘要」）
- `shots/m2-chapter-summary-1440.png` 章页：OpenKodo 生成的章摘要（来源事件 #1–#2）
- `shots/m2-context-summary-1440.png` 上下文检查器：真实回合注入「本章摘要 110/300」「设定检索 77/500」（FTS5 命中的「海雾」设定）

### 10.5 M2-2 回放 / 分支 / 回合编辑（2026-12-30；真实 OpenKodo 1214 + Magpie）

- `shots/m2-branch-replay-1440.png` 分支与回放弹层：事件时间线、事件 #1 的状态预览（雷伊警觉 / 米拉平静 / 塞拉斯惊惧）、新建分支
- `shots/m2-branch-stage-1440.png` 切换到「支线 A」的舞台：分支基线状态 + 支线独有回合（主线仍保留 2 回合）
- `shots/m2-turn-edit-1440.png` 编辑回合弹层：舞台块编辑、保存 / 重算按钮、swipe 备选（真实 OpenKodo 生成）与采用入口

### 10.6 M2-3 流式与成本（2026-12-30；真实 OpenKodo 1214 + Magpie）

- `shots/m2-stream-preview-1440.png` 主演出流式草稿实时画面（虚线框「主演出流式草稿 · 整段 JSON 校验通过前不入库」，输入保留、底栏「主演出流式生成中…」）
- `shots/m2-settings-cost-1440.png` 模型与网关弹层：三档 OpenKodo 1214 + 成本与输出限制（max_tokens 4096 / reasoning medium）

### 10.7 M2-4 剧本类型与私有剧本包（2026-12-30；真实 OpenKodo 1214 + Magpie）

- `shots/m2-library-mode-1440.png` 首页剧本库：卡片「导演剧本」类型标签、全部 / 导演剧本 / 沉浸剧本筛选与「导入剧本包」入口
- `shots/m2-script-mode-1440.png` 编辑剧本资料 → 剧本信息：剧本类型选「沉浸剧本（以我的角色为中心）」，说明与 .lspkg 封面读取入口
- `shots/m2-imported-library-1440.png` 从 .lspkg 导入后的剧本库（共 3 本 · 全部为沉浸剧本）：原剧本与导入副本的封面还原（封面图 / 渐变色块），底部「已导入剧本包：雾港谜案」

### 10.8 M3-1 我的视角 / 导演视角（2026-12-30；真实 OpenKodo 1214 + Magpie）

- `shots/m3-my-view-1440.png` 我的视角 · 雷伊：顶栏视角芯片；右栏线索与事实仅显示雷伊已知的事实（1/3）、线索标题无备注；角色 tab 与 banner 过滤
- `shots/m3-director-view-1440.png` 导演视角 · 全知：线索备注与全部事实恢复、人物档案 / 目标 / 已知恢复、计划中魏斯可见
- `shots/m3-real-turn-1440.png` 我的视角下用「我 · 雷伊」发出的真实回合（OpenKodo）：`manifest.playerView: true`、8 blocks、status ok
- `shots/m3-player-diff-1440.png` 本轮状态变化（我的视角）：全部 12 项 diff 中只显示 2 条雷伊「得知事实」（原操作序号 8/12、12/12），标「场记提取 · 2 条操作（我的视角）」

### 10.9 M3-2 第二人称叙述 +「你的」状态变化（2026-12-30；真实 OpenKodo 1214 + Magpie）

- `shots/m3-second-person-turn-1440.png` 以「我 · 雷伊」发出的真实回合（OpenKodo）：旁白 / 动作以「你」称呼雷伊（「你的手按上米拉的肋侧时…」），回合按钮「状态变化 · 1」
- `shots/m3-second-person-diff-player-1440.png` 我的视角下自动打开的状态变化抽屉：3 项中仅显示 1 条「你 得知事实」（原操作 2/3），其余隐藏
- `shots/m3-second-person-diff-director-1440.png` 导演视角下同一回合：3 条全部显示，涉及「你」的项置顶且 `who=你`（操作 2/3），其余为场记 / 米拉并保持原序

### 10.10 M3-3 每轮「轮到你了」+ 可点选行动（2026-12-30；真实 OpenKodo 1214 + Magpie）

- `shots/m3-suggestions-1440.png` 真实回合结束后的行动建议：输入区上方「轮到你了 · 雷伊」+ 3 个带代价选项（绕到灯塔背面… / 留下追问换班习惯… / 让米拉察觉…），每项右侧「发送」，底部「行动建议：开」
- `shots/m3-suggestions-off-1440.png` 关闭行动建议后的同页：建议条消失、输入框与说者恢复原样、底部「行动建议：关」（localStorage 持久）

### 10.11 M3-4/5 用户 persona 与内心独白（2026-12-30；真实 OpenKodo 1214 + Magpie）

- `shots/m3-persona-1440.png` 用户档案（persona）弹层：称呼 小岚 / 名字 阿岚 / 代词 ta / 口头禅 慢慢来，别急 / 雷点 不要叫我老板 / 扮演偏好 轻松悬疑，别太血腥；勾选「导出剧本包时携带用户档案」
- `shots/m3-monologue-1440.png` 我的视角下的心声模式与右栏「心声 1」Tab：本轮心声 我 · 雷伊（仅你可见）、保存心声 toast；记录「我怀疑塞拉斯在撒谎，钥匙一定不在他身上。」（旧码头 · 时间 · 删除）
- `shots/m3-monologue-empty-1440.png` 删除心声后的右栏空态（心声 0 条、turns / events 仍 4/4）

### 10.12 M3-7 章末第一人称回顾（2026-12-30；真实 OpenKodo 1214 + Magpie）

- `shots/m3-recap-editor-1440.png` 编辑剧本资料 → 章：第一人称回顾（你的角色视角，仅我的视角可见）· 来源事件 #1–#2，回顾正文（「你带着钟楼黄铜钥匙去了旧码头…」）、重生成章末回顾 / 保存回顾按钮；下方保留 M2 中立的章摘要
- `shots/m3-recap-stage-1440.png` 我的视角舞台：章头下方「章末回顾 · 你的视角 / 第一章 · 雾港」卡片（重生成后的新回顾文本，以「你」叙述）；切导演视角隐藏

### 10.13 M3-10 场景氛围层（2026-12-30；真实 UI 验收）

- `shots/m3-atmosphere-stage-1440.png` 我的视角舞台：场头背景（内置「海雾码头」SVG data URL 叠加暗色渐变）、`♪ 环境音：开`（开启「夜雨」时 toast + aria-pressed）、角色头像显示在在场 chip / 对白 / 角色卡
- `shots/m3-atmosphere-editor-1440.png` 编辑器「场」行：场头背景（预览 / 预设下拉「无背景 + 海雾码头 / 夜雨窗灯 / 炉火余温 / 雪原远山」/ 上传图片 / 移除背景）与场次环境音（无环境音 / 海雾风 / 夜雨 / 钟楼低鸣）
- `shots/m3-atmosphere-avatar-1440.png` 编辑器「人物」Tab：角色头像预览、上传头像 / 立绘、移除头像（本机 PNG 压缩为 JPEG data URL）
- `shots/m3-atmosphere-transition-1440.png` 重新进入带素材章节时的章 / 场转场覆盖层（章名 / 场名 / 地点 · 时间，背景优先使用章幕背景，1.6s 自动淡出）
- `shots/m3-atmosphere-mobile-390.png` 移动端 390px：有背景场头 + 环境音按钮在视口内，无横向溢出（scrollWidth 390）

### 10.14 M3-A 动态章节导演（2026-12-30；真实 OpenKudo 1214 + Magpie）

- `shots/m3-director-wrap-hint-1440.png` 我的视角舞台「收尾建议」结果面板：「可考虑收尾 / 第 3/3 次评估 / 收起」+ 理由 + 依据引文 +「结束本场…」按钮与说明（点击只打开结束确认弹层，不自动结束本场；同回合再点返回缓存）
- `shots/m3-director-drafts-1440.png` 编辑器「动态导演」Tab：草案列表（新「灯塔地窖 · 账本与塔上脚步」AI 草案与「灯塔地窖 · 账本与楼上的脚步声（我改）」已编辑旧稿并存，重抽保留旧稿）+ 下一场草案表单（场次标题 / 所属章 / 地点 / 时间 / 氛围 / 目的 / 入场 / 出场 / 初始在场角色 checkbox / 群像）+ 保存草案修改 / 确认落库为下一场 / 废弃草案
- `shots/m3-director-chapter-1440.png` 「动态导演」Tab 的下一章草案（真实模型输出「第三章 · 楼梯上的脚步」：章标题 / 目标 / 梗概，可编辑）
- `shots/m3-director-origin-1440.png` 确认落库后的「场」Tab：新场次来源显示「来源：草案生成（generated）」，既有场次为「来源：手动创建（manual）」
- `shots/m3-director-generated-stage-1440.png` 关闭编辑器后在舞台切到新生成的场次「灯塔地窖 · 账本与楼上的脚步声（我改）」（进行中，我的视角 · 雷伊，收尾建议按钮可用）

### 10.15 M3 生态 · PNG / CHARX 角色卡（2026-12-30；真实 UI 验收，本地 scripted）

- `shots/m3-cards-export-1440.png` 编辑剧本资料「人物」Tab：雷伊行上传头像（toast「头像已更新」）后新增导出格式下拉（PNG 角色卡 / CHARX 角色卡 / CCv3 JSON）与「导出角色卡」链接
- `shots/m3-cards-import-png-1440.png` 导入资料弹层：选择独立构造的 PNG 外部规范样例 card-visitor.png → 预览「雾港访客 / PNG（ccv3）」、1 个角色档案 + 1 条设定、导入按钮
- `shots/m3-cards-import-charx-1440.png` 导入资料弹层：选择 CHARX 样例 card-icon.charx → 预览「带图标的访客 / CHARX（CCv3）」、图标缩略图（56px）、1 条设定、导入按钮

### 10.16 M3 生态打磨（2026-12-30；真实 UI 验收，本地 scripted）

- `shots/m3-polish-stage-1440.png` 舞台：按角色着色开启（米拉蓝 / 雷伊绿 / 塞拉斯粉，名字 / 左边框 / 头像描边），米拉被编辑过的含 `米拉：“**…**”` 对白在展示层清洗为「这个时辰不会有人来码头。你到底在找什么，雷伊？」；输入区快捷指令行（让某人开口 / 推进时间 / 描写环境 / 制造波折 / 透露线索 / 收束本场 / 重生成上回合 / 上下文）
- `shots/m3-polish-settings-1440.png` 模型与网关弹层「舞台显示（立即生效）」：输出后处理 / 按角色着色两个 checkbox 默认勾选与说明
- `shots/m3-polish-editor-template-1440.png` 编辑剧本资料 → 剧本信息：演出配置模板行（克制悬疑 / 细腻沉浸 / 快节奏 / 轻松日常 / 黑色电影），点击「细腻沉浸」后文风 / 旁白口吻输入框已填入对应文案
- `shots/m3-polish-paper-1440.png` 纸页主题下舞台：data-theme=paper、4 条角色着色仍各自不同（color-mix 加深），快捷指令与输入区不变

### 10.17 M3 严格知识模式（2026-12-30；真实 OpenKudo 1214 + Magpie）

- `shots/m3-strict-settings-1440.png` 模型与网关弹层「严格知识模式（实验性）」区：checkbox 已勾选，说明按角色分别调用、只注入该角色 knows 事实 / 自身状态 / 公开正文，成本约 1 次旁白 + 每角色 1 次 + 场记 1 次、全局开关不随剧本包导出
- `shots/m3-strict-turn-1440.png` 我的视角舞台 Turn 03（沉浸 + 我的角色雷伊）：主演出 3 条旁白 / 动作 + 米拉、塞拉斯各一条对白（无雷伊对白；米拉「我认得一把钥匙，是钟楼的…」、塞拉斯「…门锁的划痕是新的…」），角色着色开启（米拉蓝 / 塞拉斯粉）

### 10.18 M3 连续自动演出（2026-12-30；真实 OpenKudo 1214 + Magpie）

- `shots/m3-auto-setup-1440.png` 舞台输入区「自动演出」→ 连续自动演出设置弹层：最大回合 select（1–5，默认 3）、停止条件「可收尾建议返回可收尾时停止」勾选（默认开）、其他硬停止说明、取消 / 开始自动演出
- `shots/m3-auto-done-1440.png` 真实模型 1 回合上限完成：弹层结果「已完成 1 回合 / 停止原因：达到最大回合数」与已停止说明
- `shots/m3-auto-aborted-1440.png` 第二次（上限 3 回合）运行中点击停止：完成当前第 1/3 回合后弹层结果「已完成 1 回合 / 停止原因：用户已停止」，未开始第二回合
- `shots/m3-auto-stage-1440.png` 关闭弹层后的舞台：新增 Turn 03（输入「自动演出（第 1/1 回合）：…」）、旁白 / 动作 / 对白正常展示

### 10.19 M3 人工评审（固定 10 轮长场景；2026-12-30；真实 OpenKudo 1214）

- 报告：`internal-docs/audit/m3-review-20261230.md`（固定 10 轮输入、确定性检查、统计、LLM 辅助评审表、逐轮正文、人工复核记录）
- 结果：10/10 回合 ok、事件重放一致；确定性检查 一致性 0 / 知识泄露 0 / 文风 0；93 个舞台块、旁白 2116 / 动作 1091 / 对白 1471 字、平均 468 字/回合、对白占比 31%
- LLM 辅助评审 warn（一致性 88 / 知识 80 / 文风 80）；人工复核：**通过（WARN，非阻断）**——米拉提账本源于固定 Turn 09 输入明确要求（非知识越界）；括号 / 旁白前缀混排为报告 `renderBlocks()` 展示包装假阳性；真实问题为动作 / 比喻重复（齿轮、按肋侧、提灯）与轻微调度 / 旁白补设定，记录为后续打磨项
- 无 UI 截图（评审为脚本 + Markdown 报告）；脚本 `scripts/m3-review.mts`（内存库 + 临时端口，不改 data、不留服务）

### 10.20 UI 国际化（i18n：中文 / English，2026-12-30；本地 scripted 验收）

- `shots/i18n-en-home-1440.png` 英文首页：语言按钮「中」、`lang=en`、title `Living Stage · Interactive Narrative`、Script Library / Your Scripts / Import script package / ＋ New Script / All / Director script / Immersive script / Scripts: 1 · Showing 1；数据「雾港谜案」保持中文
- `shots/i18n-en-stage-1440.png` 英文舞台：Director view / Branch / Roll back / Wrap hint / End scene / Ambient sound: Off；快捷指令 Have someone speak / Advance time / Describe environment / Introduce a complication / Reveal a clue / Wrap up this scene / Regenerate last turn / Context；侧栏 Edit Script Details / Export Script Package .lspkg / …；composer hint Injection cap 3500 token · Ctrl + Enter to send · Auto-play；数据「旧码头」保持中文
- `shots/i18n-en-editor-1440.png` 英文「Script Details」编辑器：9 个 Tab（Script Info / Chapters / Scenes / Dynamic Director / Characters / Location / Lore / Threads / Facts）、场景行标签英文（Source / Scene title / Chapter / Location / Time / Mood / Purpose / Initially present characters / Ensemble / Scene header background / Ambient sound）
- `shots/i18n-en-settings-1440.png` 英文「Model & Gateway」弹层：Model tiers / Cost & output limits / Interface language / Stage display (applies immediately) / Strict knowledge mode (experimental) / Connection test
- `shots/i18n-zh-stage-1440.png` 切回中文后的舞台（`lang=zh-CN`、`lsp-lang=zh`、导演视角、快捷指令中文、hint「注入上限 3500 token」、toast 已切换为中文）
- 词表：`docs/i18n-glossary.md`（与 `i18n-en.ts` 同源，条目随词表同步）；测试 `tests/m3-i18n.test.mts`

### 10.21 M4 剧本工坊设计稿（2026-12-30；设计文档 + 新设计图，未实现）

- 设计文档：`../../internal-docs/M4-WORKSHOP.md`（五步流程、公开引子与隐藏真相隔离、`playable` 可扮演约束、schema / LLM / API 草案、验收清单与待确认决策）。
- 设计图：`m4-workshop.html`（**新文件，不覆盖 `index.html`**；单文件、零依赖、离线可打开；原创示例《退潮之后》；5 步 + 抽卡进度层 + 确认弹层；夜幕 / 纸页主题；`EN` 语言示意）。**本轮没有修改 `packages/` 业务代码。**
- 可点交互（Chromium 真实浏览器验收：1440×900、1024、768、390×844；Console 0 错误、无横向滚动）：
  - 步骤条 / 上一步 / 主按钮走完 5 步；抽卡进度层可取消 / 自动完成；步骤 1 题材 chips 上限 2、随机点子、规划中的「两章」禁用。
  - 第 2 屏：公开引子 / 人物公开简介可编辑；重抽公开引子或人物时**保留已编辑字段**并 toast 报告保留数量；隐藏真相为全宽三栏（隐藏事实 / 线索真相 / 人物秘密 + 揭晓节奏），可收起。
  - 第 3 屏：仅沈砚（`playable`）可选，另 3 位灰置 NPC；「不设置我的角色」切为导演视角并禁用沉浸单选；导演单选 / 恢复与第 4 步、确认弹层、成功页信息联动。
  - 第 4 屏：标题与第 2 屏双向同步、创建前检查；确认弹层「再想想」留在第 4 步；确认后进入第 5 屏；成功页「进入第一场」等以 toast 示意（不写库、不自动写回合）。
  - 主题切换：夜幕 ↔ 纸页；移动端底部动作条自动换行、步骤条横向滚动、文本框内容自适应高度。
- 截图：
  - `shots/m4-workshop-seed-1440.png` 第 1 屏灵感种子（题材 / 基调 / 篇幅 / 分级 / 输出语言 / 一个念头 + 侧栏说明）
  - `shots/m4-workshop-drawing-1440.png` 抽卡进行中（4 阶段 + 进度条 + 取消 / 后台继续）
  - `shots/m4-workshop-result-1440.png` 第 2 屏整页（公开引子 + 人物候选 + 全宽三栏隐藏真相 + 侧栏；去固定底栏遮挡的静态布局拍摄）
  - `shots/m4-workshop-result-hidden-1440.png` 第 2 屏滚到隐藏真相区域（PRIVATE 密封视觉、公开钩子、校验徽章）
  - `shots/m4-workshop-cast-1440.png` 第 3 屏我的角色（仅沈砚可选 / NPC 灰置；默认视角与类型单选；切导演视角说明）
  - `shots/m4-workshop-draft-1440.png` 第 4 屏整页（剧本信息 / 人物与初始状态 / 第一场 / 地点与设定 / 线索与隐藏真相 + 创建前检查；静态布局拍摄）
  - `shots/m4-workshop-confirm-1440.png` 确认弹层（我的角色 / 默认视角 / 剧本类型 / 第一场 / 来源）
  - `shots/m4-workshop-done-1440.png` 第 5 屏成功页（未自动写回合说明 / 场景预览 / 进入第一场按钮 / 来源）
  - `shots/m4-workshop-paper-1440.png` 纸页主题（第 2 屏，比例 / 文字色与夜幕的主题对照）
  - `shots/m4-workshop-mobile-390.png` 390×844 移动端第 1 屏（顶部换行 / 步骤条横向滚动 / 底部动作条）
  - `shots/m4-workshop-mobile-result-390.png` 移动端第 2 屏（单列、文本框自适应，无横向溢出）
  - `shots/m4-workshop-mobile-done-390.png` 移动端第 5 屏成功页
- 说明：设计图为方案稿而非实现；数据模型 / API 以 `internal-docs/M4-WORKSHOP.md` 为准；§14 已于 2026-12-30 评审定稿（评审记录 `internal-docs/audit/m4-workshop-design-review-20261230.md`），进入实现。
