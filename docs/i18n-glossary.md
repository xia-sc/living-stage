# UI Glossary · 界面词表 (i18n / zh → en)

> Language / 语言: bilingual · 本表每行同时给出中文原文与英文译文（msgid = 中文原文；English = 运行时词表条目）。

- Generated: 2026-12-30 / 生成日期：2026-12-30
- Source / 来源：`packages/web/src/i18n-en.ts` (runtime message table, msgid = Chinese source)
- Purpose / 用途：UI language option (`中文` / `English`); every UI label, button, hint, aria-label, frontend quick direction / performance template and import parse error goes through `__t(msgid, vars?)`.
- Scope / 范围与边界：UI copy only. User data (script / character / scene names and content), AI generated prose and backend API error messages are not translated. Brand `幕` / `幕间` stays as-is in English UI (subtitle Living Stage); language names `中文` / `English` are fixed.
- Placeholders / 占位符：`{0}`, `{1}`, `{2}` are positional parameters (`__t(key, [a, b])`); English keeps the same numbered placeholders. Fragments (e.g. `'已导入 '`, `' · 设定条目 '`, `' 条'`) keep leading / trailing spaces and colon spacing for value concatenation.
- Stats / 统计：1505 entries; tested by `tests/m3-i18n.test.mts` (placeholder equality, no untranslated Chinese, full literal key coverage, manual constant coverage, runtime language switch and interpolation).

| # | 中文（msgid） | English |
| --- | --- | --- |
| 1 | \n\n> 进入剧本后，在「编辑剧本资料 → 剧本信息」里可以编辑剧本介绍，或载入一个本机 Markdown 文件。 | \n\n> After entering the script, you can edit the script intro under "Edit script data → Script info", or load a local Markdown file. |
| 2 |  · 本轮注入  |  · Injected this turn  |
| 3 |  · 当前 |  · current |
| 4 |  · 归档： |  · Archived:  |
| 5 |  · 基准场次： |  · Base scene:  |
| 6 |  · 基准章： |  · Base chapter:  |
| 7 |  · 来源事件 # |  · Source events # |
| 8 |  · 目标： |  · Goals:  |
| 9 |  · 设定条目  |  · lore:  |
| 10 |  · 事件 # |  · Event # |
| 11 |  · 提升： |  · Promoted:  |
| 12 |  · 信任  |  · Trust  |
| 13 |  · 已知： |  · Known:  |
| 14 |  · 证据： |  · Evidence:  |
| 15 |  · AI 连演数回合；硬停止：最大回合 / 场景目标达成 / 用户打断 |  · AI plays several turns in a row; hard stops: max turns / scene goal reached / user interrupt |
| 16 |  本轮裁剪记录见下方。 |  This turn's trim log is shown below. |
| 17 |  次评估 |  evaluation |
| 18 |  当前未触发裁剪，dropped 为空。 |  No trimming triggered; dropped is empty. |
| 19 |  到本场 |  to this scene |
| 20 |  的身份说话或行动……（Ctrl + Enter 发送） |  … (Ctrl + Enter to send) |
| 21 |  分叉 |  on current branch |
| 22 |  分出） | ) |
| 23 |  个模型 ·  |  models ·  |
| 24 |  回合正文与备选 |  text and alternatives |
| 25 |  开口 |  speak |
| 26 |  块角色 |  block character |
| 27 |  块类型 |  block type |
| 28 |  块正文 |  block text |
| 29 |  条 |  entries |
| 30 |  条事实 |  facts |
| 31 |  项 |  items |
| 32 |  项；历史保留） |  items; history kept) |
| 33 |  项状态变化 |  state changes |
| 34 |  已经是主演 |  is already a lead |
| 35 | ，点「保存剧本信息」生效 | , click "Save Script Info" to apply |
| 36 | ，上限  | , limit  |
| 37 | ，无外链，默认关闭） | , no external links, off by default) |
| 38 | ；点击切换视角 | ; click to switch view |
| 39 | ：{0}。不建角色卡、不占角色状态卡预算；被点名互动时才具名化为场次人物。 | : {0}. No character cards are created and no character status card budget is used; they only become named scene characters when called out for interaction. |
| 40 | ：本场新具名人物（场次人物）→ 模型建议提升为章节人物 / 保持并自动归档；用户点「提升」或「归档」确认。任意人物也可在上方列表随时召回或直接提升。 | : ：Newly named characters in this scene (scene characters) → the model suggests promoting them to chapter characters / keeping and auto-archiving them; you confirm by clicking "Promote" or "Archive". Any character can also be recalled or promoted directly from the list above at any time. |
| 41 | ：仅显示 ta 已知的事实与可见的关系变化；线索备注、他人档案与计划中人物已隐藏。 | : shows only facts they know and visible relationship changes; thread notes, other characters' profiles, and planned characters are hidden. |
| 42 | ？将以逆操作追加一条 system 事件（历史保留），当前状态回到该序号投影。 | ? A system event will be appended as an inverse operation (history preserved), and current state will return to the projection at that seq. |
| 43 | ” · 场末由你确认新具名场次人物的去向（模型只给建议） | ” · At scene end, you decide the fate of newly named scene characters (the model only suggests) |
| 44 | （本场结束后可生成） | (Available after this scene ends) |
| 45 | （本场尚未开始。在下方写下第一条导演指令，或先从右栏「状态 → 角色」查看人物表与设定。） | (This scene hasn't started yet. Write the first director instruction below, or check the cast and lore in the right panel under "Status → Characters".) |
| 46 | （本轮未记录系统提示文本） | (No system prompt text recorded for this turn) |
| 47 | （草案生成） | (draft-generated) |
| 48 | （草案生成）。已编辑的草案在重抽时保留、另存新草案；可废弃或切换后确认旧草案。 | (draft-generated). Edited drafts are kept when re-rolling, with a new draft saved separately; you can discard or switch and confirm an older draft. |
| 49 | （场次人物） | (Scene characters) |
| 50 | （此前 {0}条事件） | ({0} events before this) |
| 51 | （从 # |  (forked from # |
| 52 | （点「保存剧本信息」生效） | (click "Save Script Info" to apply) |
| 53 | （还没有简介） | (No synopsis yet) |
| 54 | （来源：草案生成） | (source: draft generation) |
| 55 | （历史保留） | (history preserved) |
| 56 | （没有一句话目的） | (No one-line purpose) |
| 57 | （旁白） | (Narration) |
| 58 | （起点 # | (starts at # |
| 59 | （尚未生成；点「生成场末回顾」） | (Not generated yet; click “Generate scene recap”) |
| 60 | （尚未生成；点「生成章末回顾」） | (Not generated yet; click Generate Chapter Recap) |
| 61 | （尚未生成） | (Not generated yet) |
| 62 | （未写简介） | (no premise) |
| 63 | （未指定地点） | (No location specified) |
| 64 | （我的视角） | (My view) |
| 65 | （无） | (None) |
| 66 | （无）本轮未触发任何裁剪。 | (None) No trimming was triggered this turn. |
| 67 | （无标题） | (Untitled) |
| 68 | （无状态操作） | (No state operations) |
| 69 | （先在「剧本信息」设置「我的角色」） | (Set Player Character in Script Info first) |
| 70 | （已达每场上限，未再次评估） | (Scene limit reached; not re-evaluated) |
| 71 | （已结束；确认后重开） | (ended; confirm to reopen) |
| 72 | （章结束后可生成） | (Available after the chapter ends) |
| 73 | （这本剧本还没有写介绍。） | (This script has no introduction yet.) |
| 74 | （只有你能扮演） | (only you can play) |
| 75 | {0}场 | {0} scenes |
| 76 | {0}回合 | {0} turns |
| 77 | {0}人 | {0} characters |
| 78 | {0}条 | {0} entries |
| 79 | {0}位人物 | {0} characters |
| 80 | {0}章 | {0} chapters |
| 81 | {0}章 · {1}场 · {2} | {0} chapters · {1} scenes · {2} |
| 82 | 「保存正文」只改文字，不改状态；「重算状态」重跑场记并追加新事件（旧事件保留在历史里）。 | "Save text" only changes the text, not the state; "Recompute state" reruns the scene log and appends new events (old events stay in history). |
| 83 | 」，准备切换 | ", preparing to switch |
| 84 | 」：单击查看介绍，双击直接进入 | ": click to view intro, double-click to enter directly |
| 85 | 」？（其下不能有场次） | ”? (It must have no scenes under it) |
| 86 | 」？（已有回合的场次不能删除） | "? (Scenes with turns cannot be deleted) |
| 87 | 」的心里话（仅你可见，不会出现在舞台正文，不影响状态）……（Ctrl + Enter 保存） | ’s inner thoughts (only you can see this; won't appear in stage text or affect state)… (Ctrl + Enter to save) |
| 88 | / {0}token 上限 · {1}% | / {0} token cap · {1}% |
| 89 | ← 返回剧本库 | ← Back to Script Library |
| 90 | ＋ 添加舞台块 | ＋ Add stage block |
| 91 | ＋ 新建剧本 | ＋ New Script |
| 92 | ＋ 新增 | + Add |
| 93 | ｜旁白： | \| Narration:  |
| 94 | ｜文风： | \| Style:  |
| 95 | ｜constant · 每轮必带 | \| constant · included every turn |
| 96 | 0 = 不传（由模型决定） | 0 = omitted (model decides) |
| 97 | 按角色分别调用主演出：只给每个角色注入 ta 自己 knows 的事实、自身状态、公开场景与最近正文；其他角色档案 / 未知事实 / 线索备注 / 设定库 / 摘要不进入该角色调用（成本更高） | Calls the main performance separately per character: injects only the facts that character knows, its own state, the public scene, and recent text; other character profiles / unknown facts / thread notes / lorebook / summaries are excluded from that call (higher cost) |
| 98 | 按角色着色 | Color by character |
| 99 | 按角色着色：对白按角色使用不同颜色（名字 / 左边框 / 头像描边）；关闭则沿用主题金色 | Per-character colors: gives each character's dialogue its own color (name / left border / avatar outline); when off, the theme gold is used |
| 100 | 按角色着色已关闭 | Character coloring disabled |
| 101 | 按角色着色已开启 | Character coloring enabled |
| 102 | 按剧本类型筛选 | Filter by script type |
| 103 | 按需检索 | On demand |
| 104 | 把 CCv3 角色卡（JSON / PNG / CHARX）拖到这里 | Drag a CCv3 character card (JSON / PNG / CHARX) here |
| 105 | 把世界书 JSON 拖到这里 | Drag a lorebook JSON here |
| 106 | 扮演  | Playing  |
| 107 | 扮演偏好 | Play preferences |
| 108 | 扮演偏好（希望的氛围 / 互动方式） | Roleplay preferences (desired atmosphere / interaction style) |
| 109 | 保持场次并归档 | Keep in Scene & Archive |
| 110 | 保存 | Save |
| 111 | 保存并重算状态 | Save and recompute state |
| 112 | 保存草案修改 | Save draft changes |
| 113 | 保存场末回顾失败： | Failed to save scene recap:  |
| 114 | 保存回顾 | Save recap |
| 115 | 保存剧本信息 | Save script info |
| 116 | 保存失败： | Save failed:  |
| 117 | 保存心声（仅你可见） | Save inner monologue (visible only to you) |
| 118 | 保存用户档案 | Save persona |
| 119 | 保存章末回顾失败： | Failed to save chapter recap:  |
| 120 | 保存正文 | Save text |
| 121 | 保存中… | Saving… |
| 122 | 备选 {0} | Alt {0} |
| 123 | 备注 | Note |
| 124 | 备注（可选） | Note (optional) |
| 125 | 背景已更新 | Background updated |
| 126 | 被裁掉的段落（dropped · {0}） | Trimmed sections (dropped · {0}) |
| 127 | 本场进行中 | Scene in progress |
| 128 | 本场可收尾建议 | Wrap hint for this scene |
| 129 | 本场没有登记在场角色。 | No onstage characters registered for this scene. |
| 130 | 本场没有新引入的场次人物（场次人物）。确认后本场标记为「已结束」，之后不能再发送回合。 | No new scene characters were introduced in this scene. After confirming, this scene will be marked "Ended" and no more turns can be sent. |
| 131 | 本场没有在场角色 | No characters on stage in this scene |
| 132 | 本场目的 | Scene purpose |
| 133 | 本场尚未结束 | This scene hasn't ended yet |
| 134 | 本场未登记在场角色 | No onstage characters registered for this scene |
| 135 | 本场未设置环境音 | No ambient sound set for this scene |
| 136 | 本场未设置环境音（在「编辑剧本资料 → 场」的「环境音」里选择） | No ambient sound set for this scene (choose one under "Ambient Sound" in "Edit Script Data → Scenes") |
| 137 | 本场未设置环境音（在编辑剧本资料 → 场 里选择） | No ambient sound set for this scene (choose in Edit Script Data → Scene) |
| 138 | 本场未自动结束；如需收尾，请关闭此通知后在舞台点击「结束本场」并确认。 | This scene was not ended automatically; to wrap up, close this notice and click "End Scene" on the stage to confirm. |
| 139 | 本场已结束 | This scene has ended |
| 140 | 本场已结束，不能再发送回合 | This scene has ended; no more turns can be sent |
| 141 | 本场已结束，不能再记录心声 | This scene has ended; no more inner voice entries |
| 142 | 本场已结束，不能重算状态 | This scene has ended; state cannot be recomputed |
| 143 | 本场已结束：只能编辑正文 / 备选，不能重算状态。 | This scene has ended: you can only edit the text / alternatives, not recompute state. |
| 144 | 本场已结束或不可用 | Scene ended or unavailable |
| 145 | 本场暂无群像登记 | No ensemble registered for this scene |
| 146 | 本回合没有与你相关或你已知的状态变化。 | No state changes relevant to you or known to you this turn. |
| 147 | 本回合没有状态变化。 | No state changes this turn. |
| 148 | 本机默认网关，来自 .env.local 的 BASE_URL；可在此覆盖。 | Default local gateway from BASE_URL in .env.local; can be overridden here. |
| 149 | 本机图片会压缩为 JPEG（≤2MB）；也可从 .lspkg 剧本包读取 assets/cover 作为封面 | Local images are compressed to JPEG (≤2MB); you can also read assets/cover from a .lspkg script package as the cover |
| 150 | 本轮上下文各段落用量 | Context usage by section for this turn |
| 151 | 本轮输入 | This turn's input |
| 152 | 本轮输入（可修改） | This turn's input (editable) |
| 153 | 本轮说者 | Speaker this turn |
| 154 | 本轮完成 | Turn complete |
| 155 | 本轮完成 · 状态变化  | Turn complete · state changes  |
| 156 | 本轮未通过校验 | Turn failed validation |
| 157 | 本轮未通过校验： | Turn failed validation:  |
| 158 | 本轮心声 | This turn's inner voice |
| 159 | 本轮状态变化 | State changes this turn |
| 160 | 本章尚未结束 | Chapter not finished yet |
| 161 | 本章摘要 | Chapter summary |
| 162 | 必带 1 | Required 1 |
| 163 | 必带 2 | Required 2 |
| 164 | 必带 3 | Required 3 |
| 165 | 必带 4 | Required 4 |
| 166 | 编辑第  | Edit turn  |
| 167 | 编辑回合 · Turn  | Edit Turn · Turn  |
| 168 | 编辑剧本资料 | Edit Script Details |
| 169 | 编辑正文 | Edit text |
| 170 | 便宜 / 快 | Cheap / fast |
| 171 | 标题 | Title |
| 172 | 表，不会写回合 / 事件 / 章场；只有「确认落库」才创建章 / 场并标记来源 | table and don't write turns / events / chapters or scenes; only "Confirm & save" creates the chapter / scene and marks the source as |
| 173 | 不设置（只当导演或旁观） | Not set (director or spectator only) |
| 174 | 不是合法的 .lspkg 剧本包（ZIP 读取失败） | Not a valid .lspkg script package (ZIP read failed) |
| 175 | 不是合法的 CHARX（ZIP）文件 | Not a valid CHARX (ZIP) file |
| 176 | 不是合法的 JSON 文件 | Not a valid JSON file |
| 177 | 不是合法的 PNG 文件 | Not a valid PNG file |
| 178 | 裁剪顺序（超预算时）： | Trim order (when over budget):  |
| 179 | 采用备选失败： | Failed to apply alternative:  |
| 180 | 采用为正文 | Adopt as text |
| 181 | 采用中… | Applying… |
| 182 | 操作失败： | Operation failed:  |
| 183 | 草案场次标题 | Draft scene title |
| 184 | 草案出场条件 | Draft exit condition |
| 185 | 草案地点 | Draft location |
| 186 | 草案氛围 | Draft mood |
| 187 | 草案目的 | Draft goal |
| 188 | 草案群像 | Draft ensemble |
| 189 | 草案入场条件 | Draft entry condition |
| 190 | 草案生成（generated） | Generated from draft (generated) |
| 191 | 草案时间 | Draft time |
| 192 | 草案所属章 | Draft chapter |
| 193 | 草案已保存并标记为已编辑；重抽不会覆盖它 | Draft saved and marked as edited; regenerating won't overwrite it |
| 194 | 草案章标题 | Draft chapter title |
| 195 | 草案章梗概 | Draft chapter synopsis |
| 196 | 草案章目标 | Draft chapter goal |
| 197 | 测试连接 | Test connection |
| 198 | 测试中… | Testing… |
| 199 | 层级 | Tier |
| 200 | 查看本轮  | View this turn's  |
| 201 | 查看本轮实际注入文本（系统部分） | View the actual injected text this turn (system part) |
| 202 | 常驻 | Constant |
| 203 | 常驻（每轮必带） | Constant (included every turn) |
| 204 | 场 | Scenes |
| 205 | 场次 | Scene |
| 206 | 场次标题 | Scene title |
| 207 | 场次环境音 | Scene ambient sound |
| 208 | 场次进行中 | Scene in progress |
| 209 | 场次卡 | Scene card |
| 210 | 场次人物（默认） | Scene character (default) |
| 211 | 场次已保存 | Scene saved |
| 212 | 场次已删除 | Scene deleted |
| 213 | 场记 | Continuity |
| 214 | 场记模型 | Scribe model |
| 215 | 场记提取 · {0}条操作{1} | Extracted by script supervisor · {0} operations{1} |
| 216 | 场景目标达成：除最后一回合外，每回合后调用可收尾建议，若返回「可考虑收尾」则停止（不会自动结束本场；受每场 3 次评估上限影响） | Scene goal reached: except on the last turn, calls wrap hint after each turn; stops if it returns "consider wrapping" (does not end the scene automatically; subject to the limit of 3 evaluations per scene) |
| 217 | 场景目标已达成，可考虑收尾 | Scene goal reached — consider wrapping up |
| 218 | 场末 | End of scene |
| 219 | 场末 / 章末 | Scene end / chapter end |
| 220 | 场末第一人称回顾内容 | End-of-scene first-person recap content |
| 221 | 场末回顾已保存 | Scene recap saved |
| 222 | 场末回顾已生成 | Scene recap generated |
| 223 | 场末回顾已重新生成 | Scene recap regenerated |
| 224 | 场末确认条 | End-of-scene confirm bar |
| 225 | 场头背景（可选：内置素材或本机图片，≤2MB；无素材时保持现样式） | Scene header background (optional: built-in asset or local image, ≤2MB; keeps current style if none) |
| 226 | 场头背景已设置 | Scene header background set |
| 227 | 场头背景已移除 | Scene header background removed |
| 228 | 场头背景预设 | Scene header background preset |
| 229 | 场摘要已生成 | Scene summary generated |
| 230 | 超出预算 | Over budget |
| 231 | 潮湿、宿命、光影对比强烈的黑色电影质感 | Noir texture: damp, fatalistic, stark light-shadow contrast |
| 232 | 潮湿、宿命感、光影对比 | Damp, fatalistic, strong light-shadow contrast |
| 233 | 撤销 | Undo |
| 234 | 撤销不会删除历史事件；它会以一条新的 system 事件把对应字段恢复为变化前的值。同一回合的其余操作不受影响。 | Undo does not delete history events; it restores the affected fields to their pre-change values via a new system event. Other operations in the same turn are unaffected. |
| 235 | 撤销规则： | Undo rule:  |
| 236 | 撤销失败： | Revert failed:  |
| 237 | 沉浸剧本 | Immersive script |
| 238 | 沉浸剧本（以我的角色为中心） | Immersive script (centered on my character) |
| 239 | 称呼 | Form of address |
| 240 | 称呼（NPC 怎么称呼你） | Form of address (how NPCs call you) |
| 241 | 成本与输出限制 | Cost & output limits |
| 242 | 出场条件 | Exit condition |
| 243 | 初始在场角色 | Initially present characters |
| 244 | 初始在场角色（只能引用剧本已有角色） | Initially present characters (must reference existing characters in the script) |
| 245 | 处理中… | Processing… |
| 246 | 创建分支失败： | Failed to create branch:  |
| 247 | 创建后加入当前场次（{0}） | Add to current scene after creation ({0}) |
| 248 | 创建中… | Creating… |
| 249 | 次带 5 | Next 5 |
| 250 | 次带 6 | Next 6 |
| 251 | 从此序号建分支 | Branch from this sequence |
| 252 | 从当前分支最新事件序号 # | Fork from latest event # |
| 253 | 从当前尾部建分支 | Branch from current tail |
| 254 | 从剧本包读取封面… | Read cover from script package… |
| 255 | 达到上限立即停止，不会再发起下一回合（可选 1–5）。 | Stops immediately upon reaching the limit without starting another turn (1–5). |
| 256 | 已按设定的回合数完成 | Completed the configured number of turns |
| 257 | 打开 | Open |
| 258 | 打开状态面板 | Open status panel |
| 259 | 打开上下文检查器，已用  | Open context inspector, used  |
| 260 | 打开章场导航 | Open chapter & scene navigation |
| 261 | 代词 | Pronouns |
| 262 | 代价：{0} | Cost: {0} |
| 263 | 待确认草案 | Drafts awaiting confirmation |
| 264 | 单独重算状态 | Recompute state only |
| 265 | 单击查看介绍 | Click to view intro |
| 266 | 单击查看介绍 · 双击直接进入 | Click to view intro · Double-click to enter |
| 267 | 单击剧本查看介绍，双击直接进入演出。每一本剧本都包含自己的章、场、人物表、地点、设定、线索与事实。 | Click a script to view its introduction, or double-click to enter the performance directly. Each script includes its own chapters, scenes, cast, locations, lore, threads, and facts. |
| 268 | 当前 | Current |
| 269 | 当前： | Current:  |
| 270 | 当前：{0}{1} | Current: {0}{1} |
| 271 | 当前分支（在「分支」里切换 / 新建） | Current branch (switch / create in “Branches”) |
| 272 | 当前分支还没有事件，从初始状态基线分叉 | Current branch has no events yet; forking from the initial state baseline |
| 273 | 当前分支尚无事件。 | No events in this branch yet. |
| 274 | 当前浏览器不支持环境音播放 | This browser doesn't support ambient sound playback |
| 275 | 当前筛选为「{0}」；可在剧本资料的「剧本信息」里切换类型，或切回「全部」。 | Current filter: “{0}”; switch the type in Script Info under Script Details, or switch back to “All”. |
| 276 | 当前位置 | Current location |
| 277 | 导出角色卡 | Export character card |
| 278 | 导出角色卡： | Export character card:  |
| 279 | 导出剧本包 .lspkg | Export Script Package .lspkg |
| 280 | 导出剧本包时携带用户档案 | Include persona when exporting script package |
| 281 | 导出剧本包时携带用户档案（默认不携带；导入带档案的包会写入本机用户档案） | Include persona when exporting script package (off by default; importing a package with persona writes it to this device) |
| 282 | 导出冒险书失败 HTTP  | Adventure book export failed HTTP  |
| 283 | 导出冒险书失败： | Failed to export adventure book:  |
| 284 | 导出失败 HTTP  | Export failed HTTP  |
| 285 | 导出失败： | Export failed:  |
| 286 | 导入 .lspkg 私有剧本包 | Import .lspkg private script package |
| 287 | 导入角色并创建初始状态 | Import character and create initial state |
| 288 | 导入角色卡… | Import Character Card… |
| 289 | 导入剧本包 | Import script package |
| 290 | 导入类型 | Import type |
| 291 | 导入失败： | Import failed:  |
| 292 | 导入世界书到设定库 | Import lorebook into lore |
| 293 | 导入中… | Importing… |
| 294 | 导入资料 | Import data |
| 295 | 导演 | Director |
| 296 | 导演剧本 | Director script |
| 297 | 导演剧本（全知视角） | Director script (omniscient view) |
| 298 | 导演视角 | Director view |
| 299 | 导演视角 · 全知：显示全部事实、线索备注、人物档案与状态变化。 | Director view · Omniscient: shows all facts, thread notes, character profiles, and state changes. |
| 300 | 导演台 | Director console |
| 301 | 导演指令 | Director Instruction |
| 302 | 得知事实 | Learn fact |
| 303 | 地点 | Location |
| 304 | 地点已保存 | Location saved |
| 305 | 等待开始… | Waiting to start… |
| 306 | 第  | #  |
| 307 | 第 {0}场 | Scene {0} |
| 308 | 第三人称冷峻，只描述可见可闻的事，不直接宣读人物心理 | Cool third-person: describe only what can be seen and heard; do not state characters' inner thoughts directly |
| 309 | 第三人称冷峻而带宿命感，强调光影、雨雾与人物停顿 | Third-person, cold and fatalistic; emphasize light and shadow, rain and mist, and characters' pauses |
| 310 | 第一人称回顾（你的角色视角，仅我的视角可见）{0} | First-person recap (your character's view, visible only in My View){0} |
| 311 | 点击「停止自动演出」后不会再开始下一回合；当前进行中的回合可能仍会完成并写入历史。关闭通知在运行中等同于停止，不会直接关闭。 | After clicking "Stop Auto-Play", no further turn will start; the turn currently in progress may still finish and be written to history. Closing the notice while running is treated as stopping, not dismissing. |
| 312 | 点击上方任一事件，预览「该序号时」的状态，并可从该序号建分支或回退；也可以在顶部输入名字从当前尾部建分支。 | Click any event above to preview the state at that sequence, and create a branch or roll back from that point; you can also enter a name at the top to branch from the current tail. |
| 313 | 点击右上角「＋ 新建剧本」，创建一本空白剧本开始搭建世界；也可以先建一本演示剧本看看示例，或导入 .lspkg 私有剧本包。 | Click “＋ New Script” in the top-right to create a blank script and start building your world; you can also create a demo script to see an example, or import a .lspkg private script package. |
| 314 | 动态导演 | Dynamic Director |
| 315 | 动态章节导演：本场收尾建议在舞台场头；这里生成下一场 / 下一章草案。草案只存在 | Dynamic Chapter Director: this scene's wrap hint is at the top of the stage; generate the next scene / next chapter draft here. Drafts are stored only in the |
| 316 | 读取场末人物… | Loading scene-end characters… |
| 317 | 读取场末人物失败： | Failed to load scene-end characters:  |
| 318 | 读取封面失败： | Failed to read cover:  |
| 319 | 读取回放状态… | Loading replay state… |
| 320 | 读取模型设置… | Loading model settings… |
| 321 | 读取设置失败： | Failed to load settings:  |
| 322 | 读取事件日志… | Loading event log… |
| 323 | 读取事件失败： | Failed to load events:  |
| 324 | 读取事件失败：{0} | Failed to load events: {0} |
| 325 | 读取事件中… | Loading events… |
| 326 | 读取图片失败 | Failed to read image |
| 327 | 读取用户档案… | Loading persona… |
| 328 | 读取用户档案失败： | Failed to load user profile:  |
| 329 | 短句、强推进、少铺陈 | Short sentences, strong momentum, minimal setup |
| 330 | 段落 | Section |
| 331 | 对{0}的信任（{1} → {2}） | Trust in {0} ({1} → {2}) |
| 332 | 对白 | Dialogue |
| 333 | 对你 | You |
| 334 | 发送 | Send |
| 335 | 发送本轮输入 | Send this turn's input |
| 336 | 返回剧本库 | Back to Script Library |
| 337 | 返回行动 / 对白 | Back to action / dialogue |
| 338 | 非回合 | Non-turn |
| 339 | 非回合事件 | Non-turn event |
| 340 | 废弃草案 | Discard draft |
| 341 | 废弃中… | Discarding… |
| 342 | 分支 | Branch |
| 343 | 分支 · {0} | Branch · {0} |
| 344 | 分支切换 | Branch switch |
| 345 | 分支与回放 | Branches and replay |
| 346 | 氛围 | Mood |
| 347 | 氛围 · {0} | Mood · {0} |
| 348 | 封面加载失败： | Failed to load cover:  |
| 349 | 封面与介绍可在剧本内「编辑剧本资料 → 剧本信息」设置：封面可用本机图片或 .lspkg 剧本包里的图片，都没有时显示渐变色块；介绍可直接编辑或载入 Markdown 文件。剧本包以 .lspkg 导出 / 导入，冒险书可导出 Markdown / HTML。 | Cover and intro can be set in the script under “Edit Script Details → Script Info”: the cover can use a local image or an image from a .lspkg script package; if neither is available, a gradient block is shown. The intro can be edited directly or loaded from a Markdown file. Script packages export/import as .lspkg, and adventure books can be exported as Markdown / HTML. |
| 350 | 服务器未返回结果 | Server returned no result |
| 351 | 该回合已被替换 | This turn has been replaced |
| 352 | 感官与环境细节优先 | Prioritize sensory and environmental details |
| 353 | 梗概 | Synopsis |
| 354 | 共 {0}本 · 当前显示 {1}本 | Scripts: {0} · Showing {1} |
| 355 | 关 | Off |
| 356 | 关闭 | Close |
| 357 | 关闭上下文检查器 | Close context inspector |
| 358 | 关闭事件日志 | Close event log |
| 359 | 关闭行动建议 | Close action suggestions |
| 360 | 关闭状态变化面板 | Close state changes panel |
| 361 | 关键词：{0}{1} | Keywords: {0}{1} |
| 362 | 关键词（逗号分隔） | Keywords (comma-separated) |
| 363 | 关键词与常驻标记按公开世界书 JSON 格式读取；不拷贝任何外部示例数据。 | Keywords and always-on flags are read per the public worldbook JSON format; no external sample data is copied. |
| 364 | 关键事实 | Key facts |
| 365 | 关系 | Relationships |
| 366 | 规则 · 文风 | Rules · Style |
| 367 | 还可以继续探索 | You can keep exploring |
| 368 | 还没有草案。点上面的按钮生成；草案只有确认后才会落库。 | No drafts yet. Click the button above to generate one; drafts are only saved after you confirm. |
| 369 | 还没有回合记录。先在舞台演一轮，检查器会记录每段注入、用量与裁剪。 | No turn records yet. Run a turn on stage first; the inspector will record each injected section, usage, and trimming. |
| 370 | 还没有记录心声。在输入区切到「心声 / 独白」写下只对自己说的话。 | No inner voice entries yet. Switch to "Inner Voice / Monologue" in the input area to write what you only say to yourself. |
| 371 | 还没有剧本 | No scripts yet |
| 372 | 海雾风 | Sea-fog wind |
| 373 | 海雾码头 | Sea Fog Pier |
| 374 | 黑色电影 | Noir |
| 375 | 环境音：{0} | Ambient sound: {0} |
| 376 | 环境音（内置合成，无外链，默认关，一键静音） | Ambient sound (built-in synthesis, no external links, off by default, one-click mute) |
| 377 | 环境音已关闭 | Ambient sound off |
| 378 | 环境音已关闭，点击开启 | Ambient sound off, click to turn on |
| 379 | 环境音已静音 | Ambient sound muted |
| 380 | 环境音已开启，点击一键静音 | Ambient sound on, click to mute |
| 381 | 环境音已开启： | Ambient sound on:  |
| 382 | 环境音已设置 | Ambient sound set |
| 383 | 缓存 · 未再次评估 | Cached · not re-evaluated |
| 384 | 回放预览失败： | Replay preview failed:  |
| 385 | 回顾内容不能为空 | Recap content cannot be empty |
| 386 | 回合  | Turn  |
| 387 | 回合 {0} | Turn {0} |
| 388 | 回合 {0}· {1} | Turn {0} · {1} |
| 389 | 本轮未能完成 | This turn could not be completed |
| 390 | 回退 | Roll back |
| 391 | 回退 = 追加 system 逆操作；不删除历史事件与回合。 | Rollback = appends a system inverse operation; historical events and turns are not deleted. |
| 392 | 回退到此序号 | Roll back to this seq |
| 393 | 回退到事件序号 # | Roll back to event # |
| 394 | 回退失败： | Rollback failed:  |
| 395 | 回退中… | Rolling back… |
| 396 | 昏迷 | Unconscious |
| 398 | 或点击选择文件（CCv3 角色卡支持 .json / .png / .charx；世界书支持 .json）· 解析在本机完成 | Or click to choose a file (CCv3 character cards support .json / .png / .charx; worldbooks support .json) · Parsing happens locally |
| 399 | 基于当前进度生成下一章的标题 / 目标 / 梗概 | Generate the next chapter's title, goal, and synopsis from current progress |
| 400 | 基于最近已结束的场次与摘要 / 事实 / 线索 / 人物状态 | Based on the most recently ended scene plus summaries, facts, threads, and character states |
| 401 | 计划中 | Planned |
| 402 | 记录心声失败 | Failed to record inner voice |
| 403 | 记录心声失败： | Failed to record inner voice:  |
| 404 | 记录心声中… | Recording inner voice… |
| 405 | 加载草案失败： | Failed to load draft:  |
| 406 | 加载剧本列表失败： | Failed to load script list:  |
| 407 | 加载剧本失败： | Failed to load script:  |
| 408 | 加载幕间… | Loading 幕间… |
| 409 | 加载失败： | Load failed:  |
| 410 | 简介（卡片预览一句话） | Synopsis (one line for card preview) |
| 411 | 建议：{0} | Suggestion: {0} |
| 412 | 渐变色块（默认） | Gradient block (default) |
| 413 | 将打开结束确认与人物去留选择；取消不会结束本场 | Opens end confirmation and character exit choices; canceling won't end the scene |
| 414 | 角色 | Characters |
| 415 | 角色  | Character  |
| 416 | 角色档案 1 个 → 初始状态卡（alive / 首场地 / 目标：{0}） | 1 character profile → initial state card (alive / first scene / goal: {0}) |
| 417 | 角色卡 base64 解码失败 | Character card base64 decode failed |
| 418 | 角色卡不是合法 UTF-8 文本 | Character card is not valid UTF-8 text |
| 419 | 角色卡导出格式： | Character card export format:  |
| 420 | 角色卡缺少 name 字段 | Character card is missing the name field |
| 421 | 角色卡图标预览 | Character card icon preview |
| 422 | 角色卡文件过大（上限 32MB） | Character card file is too large (32MB limit) |
| 423 | 角色卡需要 JSON 对象 | Character card must be a JSON object |
| 424 | 角色库 | Character Library |
| 425 | 节奏利落，多写行动与后果，少写静态描写 | Crisp pacing: focus on action and consequences; minimize static description |
| 426 | 结束本场 | End scene |
| 427 | 结束本场 · 人物确认 | End Scene · Confirm Characters |
| 428 | 结束本场… | End scene… |
| 429 | 结束本场失败： | Failed to end scene:  |
| 430 | 结束中… | Ending… |
| 431 | 解除状况 | Clear condition |
| 432 | 解析按公开 CCv3 规范独立实现，不拷贝外部项目的解析代码或示例卡；导入后生成初始事件（source: user），可撤销。 | Parsing is implemented independently against the public CCv3 spec, without copying external projects' parser code or sample cards; import creates initial events (source: user) and can be undone. |
| 433 | 解析失败： | Parse failed:  |
| 434 | 解析预览：{0} | Parse preview: {0} |
| 435 | 解析预览：世界书 | Parse preview: worldbook |
| 436 | 界面语言 | Interface language |
| 437 | 仅找到 chara（CCv2 兼容块），按当前规范转换 | Only chara (CCv2 compatibility chunk) found; converting per current spec |
| 438 | 进入剧本 | Enter Script |
| 439 | 进行中 | In progress |
| 440 | 剧本 · {0}章 · {1}场 | Script · {0} chapters · {1} scenes |
| 441 | 剧本 · 章与场 | Script · Chapters & Scenes |
| 442 | 剧本 · SCRIPT | Script · SCRIPT |
| 443 | 剧本「 | Script " |
| 444 | 剧本包 (.lspkg) 已开始下载 | Script package (.lspkg) download started |
| 445 | 剧本包里的封面超过 2MB 上限 | The cover in the script package exceeds the 2MB limit |
| 446 | 剧本包里没有封面图片（assets/cover） | The script package has no cover image (assets/cover) |
| 447 | 剧本包里缺少封面资产： | Cover asset missing from script package:  |
| 448 | 剧本的章与场 | Script chapters and scenes |
| 449 | 剧本介绍 · SCRIPT INTRODUCTION | Script Introduction · SCRIPT INTRODUCTION |
| 450 | 剧本介绍（Markdown） | Script description (Markdown) |
| 451 | 剧本库 | Script library |
| 452 | 剧本库 /  | Script library /  |
| 453 | 剧本类型 | Script type |
| 454 | 剧本类型用于剧本库标记与筛选（导演 / 沉浸）。沉浸剧本建议同时设置「我的角色」；动态章节导演草案在「动态导演」分区生成、编辑，确认后才落库。 | Script type is used for library tags and filtering (Director / Immersive). For immersive scripts, it is recommended to also set My Character; dynamic chapter director drafts are generated and edited in the Dynamic Director section and saved only after confirmation. |
| 455 | 剧本设定 | Script lore |
| 456 | 剧本信息 | Script Info |
| 457 | 剧本信息已保存 | Script info saved |
| 458 | 剧本资料 | Script Details |
| 459 | 剧本资料分段 | Script data sections |
| 460 | 剧本资料分区 | Script data sections |
| 461 | 剧本资料面板 | Script data panel |
| 462 | 开 | On |
| 463 | 开口：就当前的情境说一句自然的话。 | Speak: Say something natural about the current situation. |
| 464 | 开启后主演出只写旁白与动作，各在场 NPC 的对白由各自的独立调用生成（约 1 次旁白 + 每角色 1 次 + 场记 1 次）；全局开关，存在本机 settings（不随剧本包导出）；关闭即回到原单次主演出。 | When on, the main performance writes only narration and action; each present NPC's dialogue is generated by its own separate call (about 1 narration + 1 per character + 1 script supervisor); this is a global switch stored in local settings (not exported with script packages); turning it off returns to the original single main performance. |
| 465 | 开始自动演出 | Start Auto-Play |
| 466 | 可导入设定条目 {0}条 → 设定库（enabled=false 的条目会跳过） | Importable lore entries: {0} → lorebook (entries with enabled=false are skipped) |
| 467 | 可砍 7 | Droppable 7 |
| 468 | 可考虑收尾 | Consider wrapping up |
| 469 | 可收尾建议返回可收尾时停止 | Stop when wrap hint returns ready to wrap |
| 470 | 可选 | Optional |
| 471 | 可在右栏「状态」的人物表里把 ta 召回 / 加入本场 | You can recall / add them to this scene from the cast list under "Status" on the right |
| 472 | 克制、有画面感、第三人称冷峻 | Restrained, visual, cool third-person |
| 473 | 克制悬疑 | Restrained suspense |
| 474 | 口头禅 | Catchphrase |
| 475 | 口头禅 / 说话习惯 | Catchphrase / speech habits |
| 476 | 跨剧本共用的「你」：称呼、名字、代词、口头禅、雷点与扮演偏好，独立于剧本里的「我的角色」；不设置时不影响游玩。 | A shared "you" across scripts: form of address, name, pronouns, catchphrases, pet peeves, and play preferences—independent of the script's "My Character"; leaving it unset doesn't affect play. |
| 477 | 快节奏 | Fast-paced |
| 478 | 快捷指令： | Quick command:  |
| 479 | 快捷指令：让某人开口 | Quick command: Have someone speak |
| 480 | 来源：{0} | Source: {0} |
| 481 | 雷点 | Pet peeves |
| 482 | 雷点（请避免的称呼 / 桥段 / 内容） | Pet peeves (forms of address / tropes / content to avoid) |
| 483 | 冷峻、有画面感、少直述心理 | Stark, visual, avoid stating thoughts directly |
| 484 | 连接测试 | Connection test |
| 485 | 连接失败： | Connection failed:  |
| 486 | 连续自动演出 | Continuous auto-play |
| 487 | 两项仅影响舞台显示，保存在本机浏览器；原文与事件流保持原样，可随时关闭对照。 | Both options affect stage display only and are stored in this browser; original text and the event stream stay unchanged, and you can turn them off anytime to compare. |
| 488 | 临时人物 | Temporary Character |
| 489 | 浏览器不支持图片处理 | This browser does not support image processing |
| 490 | 炉火余温 | Embers |
| 491 | 轮到你了 · {0} | Your turn · {0} |
| 492 | 轮到你了 · 行动建议 | Your turn · Action suggestions |
| 493 | 冒险书 HTML | Adventure Book HTML |
| 494 | 冒险书 HTML 已开始下载 | Adventure book HTML download started |
| 495 | 冒险书 Markdown | Adventure Book Markdown |
| 496 | 冒险书 Markdown 已开始下载 | Adventure book Markdown download started |
| 497 | 没有该类型的剧本 | No scripts of this type |
| 498 | 没有可回退的回合 | No turn to revert |
| 499 | 没有可重新生成的回合 | No turn available to regenerate |
| 500 | 没有其他人物。 | No other characters. |
| 501 | 每一本剧本包含自己的章、场、人物表、地点、设定、线索、事实、回合与事件 | Each script has its own chapters, scenes, cast, locations, lore, threads, facts, turns, and events |
| 502 | 密钥只写本机配置；前端永远读不到明文，接口也不回显。 | The key is only written to local config; the frontend never sees it in plaintext, and the API never echoes it. |
| 503 | 描述 | Description |
| 504 | 描述（可选） | Description (optional) |
| 505 | 描写环境 | Describe environment |
| 506 | 描写环境：补充当前地点的感官细节，让氛围更清晰。 | Describe environment: add sensory details to the current location to make the atmosphere clearer. |
| 507 | 名称 | Name |
| 508 | 名字 | Name |
| 509 | 模板只填充「文风」与「旁白口吻」两个字段，不修改规则、人物或已有事件；保存后主演出提示词与后续回合采用新的演出口径。 | The template only fills the Writing style and Narrator tone fields; it does not change rules, characters, or existing events. After saving, the main performance prompt and subsequent turns use the new performance direction. |
| 510 | 模型档位 | Model tiers |
| 511 | 模型来源 · 证据片段已通过校验 | Model-sourced · evidence snippets verified |
| 512 | 模型配置已保存到本机 | Model settings saved on this device |
| 513 | 模型与网关 | Model & Gateway |
| 514 | 模型与网关设置 | Model & Gateway Settings |
| 515 | 默认 | Default |
| 516 | 默认（不传） | Default (omit) |
| 517 | 默认场次人物（bit）会加入本场并在场末确认归档或提升；也可直接建为章节/常驻/主演 | By default a scene character (bit) joins this scene and is confirmed for archiving or promotion at scene end; you can also create it directly as chapter/regular/lead |
| 518 | 目标 | Goals |
| 519 | 目标（可选） | Goal (optional) |
| 520 | 目的 | Purpose |
| 521 | 幕 | 幕 |
| 522 | 幕间 | 幕间 |
| 523 | 内容 | Content |
| 524 | 内置合成环境音（ | Built-in synthesized ambient sound ( |
| 525 | 你 | You |
| 526 | 你的角色 | Your character |
| 527 | 你的剧本 | Your Scripts |
| 528 | 你的名字（可选） | Your name (optional) |
| 529 | 你的心声 | Your inner voice |
| 530 | 旁白 | Narration |
| 531 | 旁白（无角色） | Narration (no character) |
| 532 | 旁白口吻 | Narrator tone |
| 533 | 评估中… | Evaluating… |
| 534 | 其他人物 | Other characters |
| 535 | 其他硬停止：用户点击「停止自动演出」、回合失败 / 未通过校验、本场已结束或不可用。自动回合的说者固定为导演指令，不会替你的角色发言；每回合正常写入历史与事件，可用回退 / 分支 / 回合编辑处理。开启严格知识模式时会自动按角色分别调用。 | Other hard stops: user clicks "Stop Auto-Play", a turn fails / fails validation, or the scene has ended or is unavailable. Auto turns always use the Director Instruction speaker and never speak for your character; each turn is written to history and events as usual and can be handled with rollback / branch / turn edit. When Strict Knowledge Mode is on, calls are made separately per character. |
| 536 | 切换到导演视角（全知）会显示全部人物档案、线索备注与未公开事实，可能破坏沉浸体验。确定切换？ | Switching to Director View (omniscient) will reveal all character profiles, thread notes, and unrevealed facts, which may hurt immersion. Switch anyway? |
| 537 | 切换到心声 / 内心独白模式 | Switch to inner voice / inner monologue mode |
| 538 | 切换到行动 / 对白模式 | Switch to action / dialogue mode |
| 539 | 切换到夜幕主题 | Switch to Night theme |
| 540 | 切换到纸页主题 | Switch to Paper theme |
| 541 | 切换分支失败： | Failed to switch branch:  |
| 542 | 切换界面语言 | Switch interface language |
| 543 | 切换界面语言只影响界面标签与提示；剧本内容、AI 输出与后端错误消息保持原文。设置保存在本机浏览器。 | Switching the interface language only affects UI labels and prompts; script content, AI output, and backend error messages stay in their original language. The setting is saved in your local browser. |
| 544 | 切换严格知识模式失败： | Failed to toggle strict knowledge mode:  |
| 545 | 切回我的视角后，只显示 | After switching back to My View, only what |
| 546 | 轻松日常 | Relaxed everyday |
| 547 | 轻松自然的旁白，允许生活化对话与幽默 | Relaxed, natural narration, with room for everyday dialogue and humor |
| 548 | 情绪 | Mood |
| 549 | 请求失败 | Request failed |
| 550 | 请求失败： | Request failed:  |
| 551 | 请先创建一个章 | Please create a chapter first |
| 552 | 取消 | Cancel |
| 553 | 取消我的角色 | Clear my character |
| 554 | 全部 | All |
| 555 | 全部撤销 | Undo all |
| 556 | 缺少 name 字段（不是 CCv3 角色卡？） | Missing name field (not a CCv3 character card?) |
| 557 | 确定性（0..1） | Certainty (0..1) |
| 558 | 确认后会创建新场次（origin = generated）；若所属章已结束会重新打开；现有场次 / 回合 / 事件不会被修改。废弃不会创建任何东西。 | Confirming will create a new scene (origin = generated); if its chapter has ended, it will be reopened; existing scenes / turns / events will not be modified. Discarding creates nothing. |
| 559 | 确认后会追加新章（origin = generated）；不会改动现有章 / 场 / 回合 / 事件。废弃不会创建任何东西。 | Confirming will append a new chapter (origin = generated); existing chapters / scenes / turns / events will not be changed. Discarding creates nothing. |
| 560 | 确认结束本场 | Confirm End Scene |
| 561 | 确认落库为下一场 | Confirm & save as next scene |
| 562 | 确认落库为下一章 | Confirm & save as next chapter |
| 563 | 确认失败： | Confirmation failed:  |
| 564 | 确认中… | Confirming… |
| 565 | 群像（非角色，每行一条） | Ensemble (non-characters, one per line) |
| 566 | 群像（非角色） | Ensemble (non-character) |
| 567 | 让 | Have |
| 568 | 让 AI 依据本场进度建议是否适合收尾；只建议，不会自动结束本场 | Ask the AI to suggest whether this scene is ready to wrap up based on its progress; it only suggests and never ends the scene automatically |
| 569 | 让某人开口 | Have someone speak |
| 570 | 人物 | Characters |
| 571 | 人物名 | Character name |
| 572 | 人物确认处 | Character confirmation |
| 573 | 如：阿岚 / 小岚 | e.g. A-Lan / Xiao Lan |
| 574 | 如：老周、酒保 | e.g. Old Zhou, Bartender |
| 575 | 如：码头更夫 | e.g. Docks watchman |
| 576 | 如：他 / 她 / ta | e.g. he / she / they |
| 577 | 入场条件 | Entry condition |
| 578 | 删除 | Delete |
| 579 | 删除场次「 | Delete scene " |
| 580 | 删除设定「 | Delete lore " |
| 581 | 删除事实 | Delete fact |
| 582 | 删除线索 | Delete clue |
| 583 | 删除心声失败： | Failed to delete inner voice:  |
| 584 | 删除章「 | Delete chapter “ |
| 585 | 删除这条心声 | Delete this inner monologue |
| 586 | 上传场头背景图片 | Upload scene header background image |
| 587 | 上传失败： | Upload failed:  |
| 588 | 上传头像 / 立绘 | Upload avatar / portrait |
| 589 | 上传头像： | Upload avatar:  |
| 590 | 上传图片 | Upload image |
| 591 | 上传章幕背景图片 | Upload chapter background image |
| 592 | 上下文 | Context |
| 593 | 上下文检查器 | Context inspector |
| 594 | 上一回合没有可回退的操作 | No revertable operations in the previous turn |
| 595 | 上一回合没有可回退的状态事件 | No revertable state events in the previous turn |
| 596 | 上移 | Move up |
| 597 | 尚未测试 | Not tested yet |
| 598 | 尚未选择回合 | No turn selected yet |
| 599 | 尚无回合 | No turns yet |
| 600 | 尚无设定条目。 | No lore entries yet. |
| 601 | 尚无事件。 | No events yet. |
| 602 | 设定 | Lore |
| 603 | 设定标题 | Lore title |
| 604 | 设定检索 | Lore search |
| 605 | 设定库 | Lorebook |
| 606 | 设定内容 | Lore content |
| 607 | 设定是剧本的静态资料，默认不常驻；只有按场次检索命中的条目才注入，并受 lore {0}token 上限约束。 | Lore is static reference material for the script and is not loaded by default; only entries matched by per-scene retrieval are injected, subject to the lore {0} token limit. |
| 608 | 设定条目 {0}条 → 设定库（默认不常驻，按场次检索） | {0} lore entries → lorebook (not always-on by default; retrieved per scene) |
| 609 | 设定已保存 | Lore saved |
| 610 | 设定已删除 | Lore deleted |
| 611 | 设为我的角色 | Set as my character |
| 612 | 设置我的角色失败： | Failed to set my character:  |
| 613 | 身份 / 职业 | Identity / Role |
| 614 | 生成备选（LLM） | Generate alternative (LLM) |
| 615 | 生成备选失败： | Failed to generate alternative:  |
| 616 | 生成备选中… | Generating alternative… |
| 617 | 生成场末回顾 | Generate scene recap |
| 618 | 生成场末回顾失败： | Failed to generate scene recap:  |
| 619 | 生成场摘要 | Generate scene summary |
| 620 | 生成场摘要失败： | Failed to generate scene summary:  |
| 621 | 生成下一场草案 | Generate next scene draft |
| 622 | 生成下一章草案 | Generate next chapter draft |
| 623 | 生成章末回顾 | Generate chapter recap |
| 624 | 生成章末回顾失败： | Failed to generate chapter recap:  |
| 625 | 生成章摘要 | Generate chapter summary |
| 626 | 生成章摘要失败： | Failed to generate chapter summary:  |
| 627 | 生成中… | Generating… |
| 628 | 失踪 | Missing |
| 629 | 时间 | Time |
| 630 | 实时 | Live |
| 631 | 世界书 JSON | Worldbook JSON |
| 632 | 事件 #{0}· 操作 {1}/{2}· {3} | Event #{0} · Operation {1}/{2} · {3} |
| 633 | 事件 #{0}时的状态投影 | State projection at event #{0} |
| 634 | 事件回放（点击预览该序号状态） | Event replay (click to preview the state at that sequence) |
| 635 | 事件流只追加不删；回退写成 system 逆操作。分支从指定序号的状态基线分叉，之后事件 / 回合互相独立；章节、场次等静态资料与场次结束状态为剧本级共享。 | The event stream is append-only; rollbacks are written as inverse system operations. A branch forks from the state baseline at a given seq; events/turns are independent afterward. Static data such as chapters and scenes, along with scene-end state, are shared at the script level. |
| 636 | 事件日志 | Event log |
| 637 | 事件只追加：回合操作（model）与你的撤销/编辑（user/system）都会出现在这里；模型回合的 diff 通过每条回合上的「状态变化」进入。 | Events are append-only: turn actions (model) and your undos/edits (user/system) all appear here; model turn diffs enter via "State changes" on each turn. |
| 638 | 事实 | Facts |
| 639 | 事实 {0}条 · 线索 {1}条 | Facts: {0} · Threads: {1} |
| 640 | 事实内容 | Fact content |
| 641 | 事实已保存 | Fact saved |
| 642 | 视角 · 第三人称 | POV · Third person |
| 643 | 收起 | Collapse |
| 644 | 收起状态面板 | Collapse status panel |
| 645 | 收束本场 | Wrap up this scene |
| 646 | 收束本场：让场面朝本场目的自然收拢，并留下下一步的悬念。 | Wrap up this scene: let the scene naturally converge toward its purpose and leave a hook for what comes next. |
| 647 | 收尾建议 | Wrap hint |
| 648 | 收尾建议失败： | Wrap hint failed:  |
| 649 | 收尾建议已生成（建议仅供参考，不会自动结束本场） | Wrap hint generated (for reference only; this scene won't end automatically) |
| 650 | 手动编辑舞台块并保存（不改状态）；生成 / 采用 swipe 备选；最新回合可独立重算状态（重跑场记 → 校验 → 追加新事件；历史只增不删）。 | Manually edit and save stage blocks (state unchanged); generate / apply swipe alternatives; the latest turn can independently recompute state (rerun recorder → validate → append new events; history is append-only). |
| 651 | 手动创建（manual） | Manually created (manual) |
| 652 | 首页封面图片（优先用图片，未设置则用渐变色块） | Home cover image (image takes priority; gradient block if unset) |
| 653 | 首页封面预览 | Home cover preview |
| 654 | 受伤 | Injured |
| 655 | 输出 token 上限 | Output token limit |
| 656 | 输出后处理 | Post-process output |
| 657 | 输出后处理：清洗 AI 输出的角色名前缀、外层引号、Markdown 标记与多余空白（仅展示层，不改原文 / 存档） | Output post-processing: strips AI-emitted character-name prefixes, outer quotes, Markdown markup, and extra whitespace (display layer only; original text / saves unchanged) |
| 658 | 输出后处理已关闭（显示原始文本） | Output post-processing disabled (showing raw text) |
| 659 | 输出后处理已开启 | Output post-processing enabled |
| 660 | 输入不能为空 | Input cannot be empty |
| 661 | 双击直接进入 → | Double-click to enter → |
| 662 | 说明 | Notes |
| 663 | 说者 | Speaker |
| 664 | 死亡 | Dead |
| 665 | 所属章 | Chapter |
| 666 | 套用演出模板： | Apply performance template:  |
| 667 | 提升 | Promote |
| 668 | 提升失败： | Promotion failed:  |
| 669 | 提升为常驻 | Promote to Recurring |
| 670 | 提升为章节 | Promote to Chapter |
| 671 | 提升为章节人物 | Promote to Chapter Character |
| 672 | 提升为主演 | Promote to Lead |
| 673 | 提示： | Tip:  |
| 674 | 提示：也可以回到剧本库，双击这张卡片直接进入演出。 | Tip: You can also return to the Script Library and double-click this card to enter the performance directly. |
| 675 | 填入输入框： | Fill into input:  |
| 676 | 贴近人物感受，多写环境与细微动作，少做总结 | Stay close to the characters' feelings; focus on environment and subtle actions; avoid summarizing |
| 677 | 停止条件 | Stop Conditions |
| 678 | 停止原因：{0} | Stop reason: {0} |
| 679 | 停止自动演出 | Stop auto-play |
| 680 | 头像已更新 | Avatar updated |
| 681 | 头像已移除 | Avatar removed |
| 682 | 透露线索 | Reveal a clue |
| 683 | 透露线索：让一个在场角色不经意透露与当前目的相关的线索。 | Reveal a clue: have a character present inadvertently drop a clue related to the current goal. |
| 684 | 图片过大（超过 20MB） | Image too large (over 20MB) |
| 685 | 图片无法解码 | Image could not be decoded |
| 686 | 图片压缩后仍超过 2MB，请换一张更小的图片 | Image is still over 2MB after compression; please use a smaller image |
| 687 | 推进时间 | Advance time |
| 688 | 推进时间：让场景自然过渡，写出环境的细微变化。 | Advance time: let the scene transition naturally and show subtle changes in the environment. |
| 689 | 推理强度 | Reasoning effort |
| 690 | 推理强度（按协议映射） | Reasoning effort (mapped per protocol) |
| 691 | 网关地址 | Gateway URL |
| 692 | 未结线索 | Open threads |
| 693 | 未开场 | Not started |
| 694 | 未命名剧本 | Untitled Script |
| 695 | 未设置（来自 .env.local 或在此输入） | Not set (from .env.local or enter here) |
| 696 | 未选择场次 | No scene selected |
| 697 | 未在场 | Not present |
| 698 | 未找到 entries（不是世界书 JSON？） | No entries found (not a worldbook JSON?) |
| 699 | 未知 | Unknown |
| 700 | 未知地点 | Unknown location |
| 701 | 位置 | Location |
| 702 | 温暖、口语、轻微幽默 | Warm, conversational, lightly humorous |
| 703 | 温暖、口语化、轻微幽默 | Warm, conversational, lightly humorous |
| 704 | 文风 | Writing style |
| 705 | 文件过大（超过 32MB） | File too large (over 32MB) |
| 706 | 文件为空 | File is empty |
| 707 | 我 | Me |
| 708 | 我 ·  | Me ·  |
| 709 | 我 · {0}（仅你可见） | Me · {0} (visible only to you) |
| 710 | 我的角色 | My character |
| 711 | 我的角色（只有你能扮演；AI 不会替 ta 说话或做决定） | My character (only you can play; the AI won't speak or decide for them) |
| 712 | 我的角色「{0}」未在本场 | My character "{0}" is not in this scene |
| 713 | 我的角色还没有已知的事实。 | My character has no known facts yet. |
| 714 | 我的视角 ·  | My view ·  |
| 715 | 我的视角 · 仅显示「{0}」已知的事实；线索备注已隐藏。 | My View · Showing only facts known to "{0}"; thread notes are hidden. |
| 716 | 我的视角 · 仅显示与你相关或你已知的状态变化；其他人的状态、线索备注与未公开事实已隐藏。 | My View · Showing only state changes that involve you or that you know about; other characters' state, thread notes, and unrevealed facts are hidden. |
| 717 | 我的视角按「我的角色」可知范围呈现；导演视角看全局 | My view shows only what my character would know; director view shows the whole picture |
| 718 | 无背景 / 默认样式 | No background / default style |
| 719 | 无场次 | No scene |
| 720 | 无法识别的角色卡格式（支持 .json / .png / .charx） | Unrecognized character card format (supports .json / .png / .charx) |
| 721 | 无环境音（默认关） | No ambient sound (off by default) |
| 722 | 舞台 | Stage |
| 723 | 舞台说明 | Action |
| 724 | 舞台说明（无角色） | Action (no character) |
| 725 | 舞台显示（立即生效） | Stage display (applies immediately) |
| 726 | 物品 | Item |
| 727 | 细腻、重感官与环境氛围 | Nuanced, with emphasis on sensory and environmental atmosphere |
| 728 | 细腻沉浸 | Immersive detail |
| 729 | 下一场 | Next scene |
| 730 | 下一场草案 | Next scene draft |
| 731 | 下一场草案以最近已结束的场次为基准；不会改动现有章场 | The next scene draft is based on the most recently ended scene; existing chapters and scenes won't be changed |
| 732 | 下一章 | Next chapter |
| 733 | 下一章草案 | Next chapter draft |
| 734 | 下移 | Move down |
| 735 | 先撤销该回合写入的状态事件，再用相同或修改后的输入重跑主演出与场记；旧回合标记为已替换，历史只追加。 | First undoes the state events written by that turn, then re-runs the main performance and scene clerk with the same or revised input; the old turn is marked as replaced, and history is append-only. |
| 736 | 先结束一场后，才能生成下一场草案 | End a scene first to generate the next scene draft |
| 737 | 先砍 设定检索 → 再砍 最近原文里最旧的（至少保留最近 3 条）→ 再砍 摘要。必带 1–4 段永不裁剪。{0} | Lore retrieval is cut first → then the oldest entries in the recent transcript (keeping at least the 3 most recent) → then summaries. Required sections 1–4 are never trimmed. {0} |
| 738 | 先写下你的心声 | Write down your inner voice first |
| 739 | 先写一句导演指令或角色行动 | Write a director instruction or character action first |
| 740 | 先在「编辑剧本资料 → 剧本信息」设置「我的角色」，才能记录心声 | Set "My Character" under "Edit Script Data → Script Info" before recording an inner voice |
| 741 | 先在「编辑剧本资料 → 剧本信息」设置「我的角色」，才能使用我的视角 | Set "My Character" under "Edit Script Data → Script Info" before using My View |
| 742 | 线索 | Threads |
| 743 | 线索标题 | Thread title |
| 744 | 线索已保存 | Thread saved |
| 745 | 线索与事实 | Threads & Facts |
| 746 | 携带 | Carrying |
| 747 | 写下「 | Write |
| 748 | 写一句导演指令，或让角色开口……（Ctrl + Enter 发送） | Write a director instruction, or have a character speak… (Ctrl + Enter to send) |
| 749 | 心声 | Inner monologue |
| 750 | 心声 / 独白 | Inner voice / monologue |
| 751 | 新场次标题 | New scene title |
| 752 | 新地点名称 | New location name |
| 753 | 新分支名 | New branch name |
| 754 | 新分支名（可选） | New branch name (optional) |
| 755 | 新建空白剧本 | New Blank Script |
| 756 | 新建失败： | Creation failed:  |
| 757 | 新建演示剧本 | New Demo Script |
| 758 | 新剧本标题 | New script title |
| 759 | 新剧本标题（可留空） | New script title (optional) |
| 760 | 新人物 | New character |
| 761 | 新事实内容 | New fact content |
| 762 | 新线索标题 | New thread title |
| 763 | 新增场次 | Add scene |
| 764 | 新增地点 | Add location |
| 765 | 新增目标 | Add goal |
| 766 | 新增人物 | Add Character |
| 767 | 新增设定 | Add lore entry |
| 768 | 新增失败： | Add failed:  |
| 769 | 新增事实 | Add fact |
| 770 | 新增线索 | Add thread |
| 771 | 新增章 | Add chapter |
| 772 | 新增中… | Adding… |
| 773 | 新章标题 | New chapter title |
| 774 | 行动建议 | Action suggestions |
| 775 | 行动建议：{0} | Action suggestion: {0} |
| 776 | 需要标题与内容 | Title and content required |
| 777 | 需要地点名称 | Location name required |
| 778 | 需要人物名 | Character name required |
| 779 | 需要事实内容 | Fact content required |
| 780 | 需要先结束至少一场（草案以最近已结束的场次为基准） | End at least one scene first (drafts are based on the most recently ended scene) |
| 781 | 需要先在「剧本信息」设置「我的角色」 | Set Player Character in Script Info first |
| 782 | 需要线索标题 | Thread title required |
| 783 | 需要新场次标题 | New scene title is required |
| 784 | 需要章标题 | Chapter title required |
| 785 | 选择 CCv3 角色卡文件（JSON / PNG / CHARX） | Select a CCv3 character card file (JSON / PNG / CHARX) |
| 786 | 选择本机图片… | Choose local image… |
| 787 | 选择世界书 JSON 文件 | Select a lorebook JSON file |
| 788 | 选中后，说者行会显示「我 · 角色名」；该人物需在当前场出场才能发言（可在右栏人物表召回或加入本场）。主演出与场记不会替 ta 发言或决定 ta 的行动；历史回合不受影响。 | Once selected, the speaker row shows "Me · Character Name"; the character must be present in the current scene to speak (you can recall them from the character list in the right panel or add them to this scene). The main performance and scene notes won't speak or decide actions for them; past turns are unaffected. |
| 789 | 雪原远山 | Snowy Mountains |
| 790 | 严格知识模式 | Strict knowledge mode |
| 791 | 严格知识模式（实验性） | Strict knowledge mode (experimental) |
| 792 | 严格知识模式已关闭 | Strict knowledge mode disabled |
| 793 | 严格知识模式已开启（按角色分别调用；成本更高） | Strict knowledge mode enabled (separate calls per character; higher cost) |
| 794 | 演出配置模板（一键套用文风与旁白口吻，再点「保存剧本信息」生效） | Performance preset template (apply writing style and narrator tone in one click, then click "Save script info" to apply) |
| 795 | 演出失败 | Staging failed |
| 796 | 演示剧本 | Demo Script |
| 797 | 夜雨 | Night rain |
| 798 | 夜雨窗灯 | Rainy Night Window |
| 799 | 一句话目的 | One-line purpose |
| 800 | 依据：{0} | Basis: {0} |
| 801 | 移除背景 | Remove background |
| 802 | 移除封面 | Remove cover |
| 803 | 移除目标 | Remove goal |
| 804 | 移除头像 | Remove avatar |
| 805 | 移除物品 | Remove item |
| 806 | 移除状况 | Remove condition |
| 807 | 遗忘事实 | Forget fact |
| 808 | 已保存（留空则保持不变；不回显） | Saved (leave blank to keep; never displayed) |
| 809 | 已保存正文并重算状态 · 状态变化  | Text saved and state recomputed · State changes  |
| 810 | 已编辑 | Edited |
| 811 | 已编辑（重抽会另存新草案，不会覆盖） | Edited (regenerating saves a new draft and won't overwrite) |
| 812 | 已采用备选为正文（未重算状态） | Alternative applied as text (state not recomputed) |
| 813 | 已撤销 | Undone |
| 814 | 已撤销：写入 system 事件，可再回退 | Undone: system event written, can be reverted again |
| 815 | 已创建分支「 | Created branch " |
| 816 | 已从剧本包读取封面，点「保存剧本信息」生效 | Cover read from script package. Click "Save Script Info" to apply |
| 817 | 已导入  | Imported  |
| 818 | 已导入剧本包： | Script package imported:  |
| 819 | 已导入世界书 · 设定条目  | Imported worldbook · lore:  |
| 820 | 已废弃草案（未创建任何章 / 场） | Draft discarded (no chapters or scenes created) |
| 821 | 已复用上次收尾建议 | Reused the last wrap hint |
| 822 | 已关闭，点击开启 | Off — click to turn on |
| 823 | 已归档 | Archived |
| 824 | 已回退到 # | Rolled back to # |
| 825 | 已回退上一回合的状态变化（ | Reverted previous turn's state changes ( |
| 826 | 已记下你的心声（仅你可见） | Inner voice saved (visible only to you) |
| 827 | 已结束 | Ended |
| 828 | 已开启，点击关闭 | On — click to turn off |
| 829 | 已连接 ·  | Connected ·  |
| 830 | 已切到导演视角（全知） | Switched to Director View (omniscient) |
| 831 | 已切到我的视角 ·  | Switched to My View ·  |
| 832 | 已切换分支 | Switched branch |
| 833 | 已取消我的角色 | Cleared my character |
| 834 | 已全部撤销 | All undone |
| 835 | 已确认并创建场次： | Confirmed and created scene:  |
| 836 | 已确认并创建章节： | Confirmed and created chapter:  |
| 837 | 已删除这条心声 | Inner voice deleted |
| 838 | 已设为我的角色： | Set as my character:  |
| 839 | 已生成备选（swipe） | Alternative generated (swipe) |
| 840 | 已生成下一场草案；确认后才创建场次（不污染现有章场 / 事件） | Next scene draft generated; the scene is only created after you confirm (won't affect existing chapters, scenes, or events) |
| 841 | 已生成下一章草案；确认后才创建章节 | Next chapter draft generated; the chapter is only created after you confirm |
| 842 | 已失效引用：{0}（请重选） | Stale reference: {0} (please reselect) |
| 843 | 已套用演出模板： | Applied performance template:  |
| 844 | 已提升： | Promoted:  |
| 845 | 已填入：让  | Inserted: Have  |
| 846 | 已推进 | Advanced |
| 847 | 已完成 {0}回合 | {0} turns completed |
| 848 | 已新建空白剧本 | Created blank script |
| 849 | 已新建演示剧本 | Created demo script |
| 850 | 已新增  | Added  |
| 851 | 已新增场次 | Scene added |
| 852 | 已新增地点 | Location added |
| 853 | 已新增设定 | Lore added |
| 854 | 已新增事实 | Fact added |
| 855 | 已新增线索 | Thread added |
| 856 | 已新增章 | Chapter added |
| 857 | 已选封面，点「保存剧本信息」生效 | Cover selected. Click "Save Script Info" to apply |
| 858 | 已移除封面，点「保存剧本信息」生效 | Cover removed. Click "Save Script Info" to apply |
| 859 | 已载入  | Loaded  |
| 860 | 已召回  | Recalled  |
| 861 | 已知 | Knows |
| 862 | 已知的事实、线索与关系；未公开信息将被隐藏。确定切换？ | knows will be shown — facts, threads, and relationships; undisclosed information will be hidden. Switch anyway? |
| 863 | 已重新生成（旧版本） | Regenerated (old version) |
| 864 | 已重新生成上回合并重算状态 | Regenerated the previous turn and recalculated state |
| 865 | 已重算本回合状态 · 状态变化  | Turn state recomputed · State changes  |
| 866 | 以  | Speak or act as  |
| 867 | 引入人物 | Introduce character |
| 868 | 硬规则（每行一条） | Hard rules (one per line) |
| 869 | 用户 | User |
| 870 | 用户档案（persona） | User Profile (persona) |
| 871 | 用户档案已保存（跨剧本共用；导出剧本包会携带） | User profile saved (shared across scripts; included when exporting a script package) |
| 872 | 用户档案已保存（跨剧本共用；导出剧本包默认不携带） | User profile saved (shared across scripts; not included by default when exporting a script package) |
| 873 | 用户档案只存本机、跨剧本共用；以【用户档案】在规则预算内注入上下文（不设置时不注入）。导出剧本包默认不携带；勾选后包内会包含 persona.json。 | Persona is stored only on this device and shared across scripts; it is injected into context as [Persona] within the rules budget (not injected if unset). Not included when exporting a script package by default; if checked, the package will contain persona.json. |
| 874 | 已按你的操作提前结束 | Ended early at your request |
| 875 | 用量 / 上限 | Usage / cap |
| 876 | 预算内 · 无裁剪 | Within budget · no trimming |
| 877 | 预算内 · 有裁剪 | Within budget · trimmed |
| 878 | 运行 ID：{0}· 每个回合完成后舞台会刷新。 | Run ID: {0} · The stage refreshes after each turn completes. |
| 879 | 再建演示剧本 | Create another demo script |
| 880 | 在场 | Present |
| 881 | 在场角色 | Characters present |
| 882 | 在右侧面板打开角色库 | Open character library in the right panel |
| 883 | 在右侧面板打开设定库 | Open lorebook in the right panel |
| 884 | 在右侧面板打开线索与事实 | Open threads and facts in the right panel |
| 885 | 载入 Markdown 文件… | Load Markdown file… |
| 886 | 载入后显示在剧本首页介绍页；也支持直接粘贴/编辑 | Shown on the script's home intro page after loading; you can also paste/edit directly |
| 887 | 暂无备选。 | No alternatives yet. |
| 888 | 暂无事实。 | No facts yet. |
| 889 | 暂无未结线索。 | No open threads. |
| 890 | 增删改章、场、地点、设定、线索、事实与剧本信息；所有修改即时落本机 SQLite。 | Add, edit, or delete chapters, scenes, locations, lore, threads, facts, and script info; all changes are written to local SQLite immediately. |
| 891 | 摘要 | Summary |
| 892 | 摘要：{0}{1} | Summary: {0}{1} |
| 893 | 摘要模型 | Summary model |
| 894 | 占比 | Share |
| 895 | 章 | Chapters |
| 896 | 章标题 | Chapter title |
| 897 | 章节 | Chapter |
| 898 | 章节人物 | Chapter character |
| 899 | 章末第一人称回顾 | End-of-chapter first-person recap |
| 900 | 章末第一人称回顾内容 | End-of-chapter first-person recap content |
| 901 | 章末回顾 · 你的视角 | Chapter recap · My view |
| 902 | 章末回顾已保存 | Chapter recap saved |
| 903 | 章末回顾已生成 | Chapter recap generated |
| 904 | 章末回顾已重新生成 | Chapter recap regenerated |
| 905 | 章幕背景（可选：内置素材或本机图片，≤2MB；无素材时保持现样式） | Chapter/scene background (optional: built-in asset or local image, ≤2MB; keeps current style if none) |
| 906 | 章幕背景已设置 | Chapter background set |
| 907 | 章幕背景已移除 | Chapter background removed |
| 908 | 章幕背景预设 | Chapter background preset |
| 909 | 章已保存 | Chapter saved |
| 910 | 章已删除 | Chapter deleted |
| 911 | 章摘要已生成 | Chapter summary generated |
| 912 | 召回 | Recall |
| 913 | 召回失败： | Recall failed:  |
| 914 | 真实请求 /models。Magpie 上的 DeepSeek 带 reasoning：max_tokens 太小会被推理 token 吃光，主演出要留足或读取 reasoning_content。 | Makes a real request to /models. DeepSeek on Magpie includes reasoning: too-small max_tokens gets consumed by reasoning tokens, so give the main performance enough or read reasoning_content. |
| 915 | 正常 | Normal |
| 916 | 正文已保存，但状态重算失败： | Text saved, but state recompute failed:  |
| 917 | 正文已保存，状态重算失败 | Text saved; state recompute failed |
| 918 | 正文已保存（未重算状态） | Text saved (state not recomputed) |
| 919 | 正在停止… | Stopping… |
| 920 | 正在准备行动建议… | Preparing action suggestions… |
| 921 | 正在自动演出：第 {0}/{1}回合…（已完成 {2}回合） | Auto-playing: turn {0}/{1}… ({2} turns completed) |
| 922 | 知：{0} | Known: {0} |
| 923 | 直接发送： | Send directly:  |
| 924 | 只保存在本机、仅当前「我的角色」可见（{0}）；不进入舞台正文，也不改变状态与事件。 | Stored only on this device and visible only to the current "My Character" ({0}); it does not enter the stage text and does not change state or events. |
| 925 | 只有一个剧本 | Only one script |
| 926 | 只有最新回合支持重算状态 | Only the latest turn supports state recomputation |
| 927 | 只有最新回合支持重算状态；其它回合可编辑正文与备选。 | Only the latest turn supports state recomputation; other turns allow editing text and alternatives. |
| 928 | 只支持 PNG / JPEG / WebP / GIF 图片 | Only PNG / JPEG / WebP / GIF images are supported |
| 929 | 只追加的事件流 · model / user / system · 新事件在上 | Append-only event stream · model / user / system · newest first |
| 930 | 制造波折 | Introduce a complication |
| 931 | 制造波折：引入一个意外或阻碍，让局面朝更难的方向发展。 | Introduce a complication: bring in an unexpected event or obstacle that makes things harder. |
| 932 | 质量优先 | Quality first |
| 933 | 钟楼低鸣 | Bell tower drone |
| 934 | 重抽下一场草案 | Regenerate next scene draft |
| 935 | 重抽下一章草案 | Regenerate next chapter draft |
| 936 | 重新生成 | Regenerate |
| 937 | 重新生成场末回顾 | Regenerate scene recap |
| 938 | 重新生成场摘要 | Regenerate scene summary |
| 939 | 重新生成上回合 | Regenerate last turn |
| 940 | 重新生成失败： | Regeneration failed:  |
| 941 | 重新生成完成，但本轮未通过校验 | Regeneration completed, but this turn failed validation |
| 942 | 重新生成章末回顾 | Regenerate chapter recap |
| 943 | 重新生成章摘要 | Regenerate chapter summary |
| 944 | 重算中… | Recomputing… |
| 945 | 重算状态失败： | State recompute failed:  |
| 946 | 主线 | Main |
| 947 | 主演 | Lead |
| 948 | 主演出 | Main performance |
| 949 | 主演出 / 场记 / 摘要共用限制；max_tokens ≤ 0 或 reasoning 留空时不发送对应字段。按供应商协议映射：OpenAI 兼容 reasoning_effort、Anthropic extended thinking、Gemini thinkingConfig；会提高延迟与费用，推理 token 占用输出预算；不支持时留默认或关闭该供应商的「发送推理参数」。 | Shared limits for main performance / script supervisor / summary; if max_tokens ≤ 0 or reasoning is blank, that field isn't sent. Mapped per provider protocol: OpenAI-compatible reasoning_effort, Anthropic extended thinking, Gemini thinkingConfig; it increases latency and cost and reasoning tokens consume the output budget; if unsupported, leave it at default or turn off "Send reasoning params" for that provider. |
| 950 | 主演出流式草稿 · 整段 JSON 校验通过前不入库 | Lead streaming draft · Not saved until the full JSON validates |
| 951 | 主演出流式生成中… | Streaming main performance… |
| 952 | 主演出模型 | Main performance model |
| 953 | 主演出与场记生成中…（约几十秒） | Generating main performance and scene clerk… (takes a few dozen seconds) |
| 954 | 主演出与场记校验中… | Lead performer and script supervisor checking… |
| 955 | 注入上限 | Injection cap |
| 956 | 状况 | Conditions |
| 957 | 状态 | Status |
| 958 | 状态变化 · {0} | State changes · {0} |
| 959 | 状态校验未通过 | State validation failed |
| 960 | 状态由场记提取并经代码校验；你的操作会记为事件，同样可撤销。 | State is extracted by the script supervisor and verified by code; your actions are recorded as events and can be undone the same way. |
| 961 | 资料 | Resources |
| 962 | 自动演出 | Auto-play |
| 963 | 自动演出没有返回事件流 | Auto-play did not return an event stream |
| 964 | 自动演出失败： | Auto-play failed:  |
| 965 | 已完成的回合已写入历史与事件；可以继续在舞台游玩，或用回退 / 分支 / 回合编辑调整。 | Completed turns have been written to history and events; you can keep playing on the stage, or adjust with rollback / branch / turn edit. |
| 966 | 自动演出最大回合数 | Max auto-play turns |
| 967 | 最大回合数（硬停止） | Max turns (hard stop) |
| 968 | 最近原文 | Recent text |
| 969 | abandoned · 放弃 | abandoned · Abandoned |
| 970 | advanced · 已推进 | advanced · Advanced |
| 971 | AI 草案 | AI draft |
| 972 | AI 草案（未编辑） | AI draft (unedited) |
| 973 | API 密钥 | API key |
| 974 | CCv3 角色卡 | CCv3 character card |
| 975 | CCv3 角色卡（JSON / PNG / CHARX）或世界书 JSON · 按公开规范独立解析 · 只转换一次 | CCv3 character card (JSON / PNG / CHARX) or worldbook JSON · parsed independently per public spec · one-time conversion |
| 976 | ccv3 块无效，已回退 chara 兼容块 | ccv3 chunk is invalid; fell back to the chara compatibility chunk |
| 977 | CHARX 的 card.json 不是合法 JSON | CHARX card.json is not valid JSON |
| 978 | CHARX 的 card.json 过大（上限 4MB） | CHARX card.json is too large (4MB limit) |
| 979 | CHARX 角色卡 | CHARX character card |
| 980 | CHARX 缺少根目录 card.json | CHARX is missing root card.json |
| 981 | CHARX 图标超过 2MB，已忽略头像 | CHARX icon exceeds 2MB; avatar ignored |
| 982 | CHARX 图标路径不安全或无效，已忽略 | CHARX icon path is unsafe or invalid; ignored |
| 983 | CHARX 图标资产读取失败，已忽略 | Failed to read CHARX icon asset; ignored |
| 984 | CHARX ZIP 读取失败： | Failed to read CHARX ZIP:  |
| 985 | LIBRARY · 剧本库 | LIBRARY · Script Library |
| 987 | 数据存本机 SQLite；模型密钥只存本机。剧本包 .lspkg · 冒险书 Markdown / HTML。 | Data stored locally in SQLite; model keys stay on this device. Script package .lspkg · Adventure book Markdown / HTML. |
| 988 | open · 进行中 | open · In progress |
| 989 | OpenAI 兼容连接 · 密钥只存本机，不写日志、不回显 | OpenAI-compatible connection · API key stored on this device only; never logged or displayed |
| 990 | PNG 分块 CRC 校验失败： | PNG chunk CRC check failed:  |
| 991 | PNG 分块长度越界（文件可能损坏） | PNG chunk length out of bounds (file may be corrupted) |
| 992 | PNG 角色卡 | PNG character card |
| 993 | PNG 角色卡数据不是合法 JSON | PNG character card data is not valid JSON |
| 994 | PNG 缺少 IEND 结束块 | PNG is missing the IEND end chunk |
| 995 | PNG 中未找到 ccv3 / chara 角色卡数据 | No ccv3 / chara character card data found in PNG |
| 996 | png/jpeg/webp/gif，本机压缩为 JPEG（≤2MB）；显示在角色卡、对白头像与在场角色处。 | png/jpeg/webp/gif, compressed locally to JPEG (≤2MB); shown on character cards, dialogue avatars, and present characters. |
| 997 | resolved · 已解决 | resolved · Resolved |
| 998 | swipe 备选 | Swipe alternatives |
| 999 | swipe 只生成另一种舞台演出备选，不改状态；采用后如需要请再重算状态。 | Swipe only generates another stage performance alternative and does not change state; if you adopt it, recompute state when needed. |
| 1000 | token · Ctrl + Enter 发送 | token · Ctrl + Enter to send |
| 1001 | JSON（CCv3） | JSON (CCv3) |
| 1002 | PNG（ccv3） | PNG (ccv3) |
| 1003 | CHARX（CCv3） | CHARX (CCv3) |
| 1004 | 文件过大（上限 32MB） | File too large (max 32MB) |
| 1005 | 没有可撤销的操作（{0} 项不可逆或失败） | No operations could be undone ({0} irreversible or failed) |
| 1006 | 已撤销 {0} 项，{1} 项未能撤销 | Undid {0} operations; {1} could not be undone |
| 1007 | 重试 | Retry |
| 1008 | 加载剧本列表… | Loading script list… |
| 1009 | 证据： | Evidence:  |
| 1010 | 该操作不可撤销 | This operation cannot be undone |
| 1011 | 不可撤销 | Irreversible |
| 1012 | 必带 | Required |
| 1013 | ZIP 条目过多 | Too many ZIP entries |
| 1014 | ZIP 包含重复条目： | ZIP contains duplicate entry:  |
| 1015 | ZIP 解压后过大 | ZIP is too large after decompression |
| 1016 | 不是合法的 .lspkg 剧本包： | Invalid .lspkg script package:  |
| 1017 | 剧本包的 manifest.json 过大 | manifest.json in the script package is too large |
| 1018 | CHARX ZIP 不合法： | Invalid CHARX ZIP:  |
| 1019 |  · 摘要生成失败： |  · Summary generation failed:  |
| 1020 | 严格知识模式：按角色分别生成对白… | Strict knowledge mode: generating dialogue per character… |
| 1021 | 主演出完成，场记校验中… | Main performance complete; validating with the scene clerk… |
| 1022 | 实时草稿 · 整段校验通过后写入历史 | Live draft · written to history only after the full response passes validation |
| 1023 | 连续自动演出 · 实时草稿（整段校验通过并写入历史前仅作展示） | Continuous auto-play · live draft (display only until validation passes and it is written to history) |
| 1024 | 正在评估是否可收尾… | Evaluating whether the scene is ready to wrap up… |
| 1025 | 已等待 {0} 秒 | Waited {0}s |
| 1026 | 调整状态栏宽度 | Resize status panel width |
| 1027 | 拖动调整宽度（双击恢复默认） | Drag to resize (double-click to reset) |
| 1028 | 展开全部（{0} 条） | Show all ({0}) |
| 1029 | 生成失败 | Generation failed |
| 1030 | 服务器未返回草案 | Server did not return a draft |
| 1031 | AI 工坊 | AI Workshop |
| 1032 | AI 剧本工坊 | AI Script Workshop |
| 1033 | 题材 / 基调标签（逗号分隔，显示在首页卡片） | Genre / tone tags (comma-separated, shown on library card) |
| 1034 | 人物秘密（仅作者 / 导演可见，我的视角不显示） | Character secret (author/director only; hidden in My View) |
| 1035 | 人物秘密： | Character secret:  |
| 1036 | 人物秘密已保存 | Character secret saved |
| 1037 | 保存人物秘密 | Save character secret |
| 1038 | 公开引子 | Public premise |
| 1039 | 会出现在首页与剧本介绍 | Shown on library card and script intro |
| 1040 | 一句话前提 | One-line premise |
| 1041 | 公开介绍（Markdown） | Public intro (Markdown) |
| 1042 | 题材 / 基调标签（逗号分隔） | Genre / tone tags (comma-separated) |
| 1043 | 规则 / 写作边界（每行一条） | Rules / writing boundaries (one per line) |
| 1044 | 地点（{0}） | Locations ({0}) |
| 1045 | 地点名称 | Location name |
| 1046 | 公开描述 | Public description |
| 1047 | 公开设定（{0}） | Public lore ({0}) |
| 1048 | 公开事实（{0} · 所有人物初始已知） | Public facts ({0} · known to all characters initially) |
| 1049 | 公开事实 | Public fact |
| 1050 | 人物候选 | Character candidates |
| 1051 | 只有「可扮演」人物能被选为我的角色 | Only playable characters can be chosen as My Character |
| 1052 | 可扮演 | Playable |
| 1053 | NPC · 不可扮演 | NPC · Not playable |
| 1054 | 姓名 | Name |
| 1055 | 身份 | Role |
| 1056 | 公开简介 | Public bio |
| 1057 | 性格 | Personality |
| 1058 | 说话风格 | Speech style |
| 1059 | 初始位置 | Initial location |
| 1060 | 初始情绪 | Initial mood |
| 1061 | 初始目标（逗号分隔） | Initial goals (comma-separated) |
| 1062 | 携带物（逗号分隔） | Inventory (comma-separated) |
| 1063 | 第一场 | Opening scene |
| 1064 | 第一章 · 第一场 | Chapter 1 · Scene 1 |
| 1065 | 场名 | Scene title |
| 1066 | 群像（逗号分隔） | Ensemble (comma-separated) |
| 1067 | 进入条件 | Entry condition |
| 1068 | 退出条件 | Exit condition |
| 1069 | 初始在场人物 | Initially present characters |
| 1070 | 隐藏真相 | Hidden truth |
| 1071 | PRIVATE · 仅作者与导演视角可见 | PRIVATE · Author & Director View only |
| 1072 | 收起隐藏真相 | Collapse hidden truth |
| 1073 | 展开隐藏真相 | Expand hidden truth |
| 1074 | 隐藏事实 / 线索备注 / 人物秘密 / 揭晓节奏不会进入公开引子与首页；我的视角只显示线索标题与公开钩子。当前阶段不防技术型读取（快照与开发者工具仍全量）。 | Hidden facts / thread notes / character secrets / reveal plan never enter the public premise or library page; My View only shows thread titles and public hooks. This stage does not defend against technical reads (snapshot and devtools remain complete). |
| 1075 | 隐藏事实（{0}） | Hidden facts ({0}) |
| 1076 | 隐藏事实内容 | Hidden fact content |
| 1077 | 谁知道 | Who knows |
| 1078 | 隐藏事实知情者 | Hidden fact knowers |
| 1079 | 锁定此项 | Lock this item |
| 1080 | 线索真相（{0}） | Thread truths ({0}) |
| 1081 | 真相备注（我的视角隐藏） | Truth note (hidden in My View) |
| 1082 | 关联人物 | Related characters |
| 1083 | 人物秘密（{0}） | Character secrets ({0}) |
| 1084 | 秘密关于谁 | Secret is about |
| 1085 | 秘密内容 | Secret text |
| 1086 | 谁知道（不得含可扮演人物） | Who knows (must exclude playable characters) |
| 1087 | 揭晓节奏（{0}） | Reveal plan ({0}) |
| 1088 | 阶段 | Stage |
| 1089 | 节奏内容 | Reveal text |
| 1090 | 已抽出一张故事种子卡，可编辑或重抽；确认前不会写入剧本库。 | A seed card was drawn; you can edit or redraw it. Nothing is written to the script library before confirmation. |
| 1091 | 已取消抽卡，输入已保留。 | Drawing cancelled; your input is kept. |
| 1092 | 抽卡失败： | Draw failed:  |
| 1093 | 重抽整张故事卡？当前版本会保存为上一版，已编辑的字段会保留。 | Redraw the whole card? The current version will be kept as the previous version, and edited fields will be preserved. |
| 1094 | 已重抽：{0}（保留已编辑字段 {1} 处） | Redrawn: {0} (kept {1} edited field(s)) |
| 1095 | 重抽失败： | Redraw failed:  |
| 1096 | 已恢复上一版。 | Restored the previous version. |
| 1097 | 已锁定此项（重抽时保留） | Locked this item (kept on redraw) |
| 1098 | 已丢弃本地草稿。 | Local draft discarded. |
| 1099 | 公开引子与隐藏真相隔离（0 处重叠） | Public premise and hidden truth are isolated (0 overlaps) |
| 1100 | 人物 / 地点 / 线索引用合法 | Character / location / thread references are valid |
| 1101 | 第一场存在且我的角色初始在场 | The opening scene exists and My Character is initially onstage |
| 1102 | 我的角色与初始视角有效（只有可扮演人物能被选） | My Character and initial view are valid (only playable characters can be chosen) |
| 1103 | 初始知识边界正确（玩家初始 knows 不含隐藏事实） | Initial knowledge boundary is correct (player's initial knows exclude hidden facts) |
| 1104 | 读灵感种子 | Read inspiration seed |
| 1105 | 写公开引子与人物公开简介 | Write public premise and character bios |
| 1106 | 搭第一场 | Build the opening scene |
| 1107 | 分离隐藏真相 | Separate hidden truth |
| 1108 | 灵感种子 | Inspiration seed |
| 1109 | 抽卡结果 | Draw result |
| 1110 | 草案预览 | Draft preview |
| 1111 | 进入第一场 | Enter opening scene |
| 1112 | 剧本库 / 工坊 / AI 剧本工坊 | Script Library / Workshop / AI Script Workshop |
| 1113 | AI 生成 · 可编辑 | AI Generated · Editable |
| 1114 | 纸 | Paper |
| 1115 | 夜 | Night |
| 1116 | 工坊步骤 | Workshop steps |
| 1117 | 提示（不阻断发布） | Notice (does not block publishing) |
| 1118 | 不用先写完整设定，先告诉我你想看一个怎样的故事。 | You do not need a full setting yet; just tell me what kind of story you want. |
| 1119 | 从一个念头出发，AI 抽出一张可编辑的故事种子卡；确认之后才创建剧本并进入第一场。 | Start from a thought; AI draws an editable seed card. A script is created and you enter the opening scene only after you confirm. |
| 1120 | 一个念头（选填） | A thought (optional) |
| 1121 | 例如：海港悬疑 + 民国奇谭 | e.g. Harbor mystery + Republic-era occult |
| 1122 | 题材（最多 2 个，可不选） | Genre (up to 2, optional) |
| 1123 | 基调（最多 1 个） | Tone (up to 1) |
| 1124 | 篇幅 | Length |
| 1125 | 一章一场 · 轻量（MVP） | One chapter, one scene · Light (MVP) |
| 1126 | 两章 · 完整弧光（规划中） | Two chapters · Full arc (planned) |
| 1127 | 内容分级 | Content rating |
| 1128 | 全年龄 | All ages |
| 1129 | 青春向 | Teen |
| 1130 | AI 输出语言 | AI output language |
| 1131 | AI 输出语言（独立于界面语言） | AI output language (independent of UI language) |
| 1132 | 简体中文 | Simplified Chinese |
| 1133 | English | English |
| 1134 | 抽一张故事卡 | Draw a story card |
| 1135 | 换一个随机点子 | Random idea |
| 1136 | 从演示剧本开始 | Start from demo script |
| 1137 | 空白新建 | Blank script |
| 1138 | 一般 10–30 秒，约 1–2 次摘要档位模型调用；取消会保留输入。 | Usually 10–30 seconds, about 1–2 summary-tier model calls; cancelling keeps your input. |
| 1139 | 抽卡会生成什么 | What the draw generates |
| 1140 | 公开引子：标题 / 一句话前提 / 公开介绍 / 标签 / 文风 / 规则 | Public premise: title / one-line premise / public intro / tags / style / rules |
| 1141 | 人物候选 3–5 位（公开简介；仅部分可扮演） | 3–5 character candidates (public bios; only some are playable) |
| 1142 | 第一场：地点 / 时间 / 氛围 / 目的 / 在场人物 | Opening scene: location / time / mood / goal / present characters |
| 1143 | 隐藏真相：隐藏事实 / 线索备注 / 人物秘密 / 揭晓节奏 | Hidden truth: hidden facts / thread notes / character secrets / reveal plan |
| 1144 | 隔离校验：隐藏真相不进入公开引子 | Isolation check: hidden truth never enters the public premise |
| 1145 | AI 只生成可编辑草案，确认前不写入剧本库，也不动现有剧本。 | AI only generates an editable draft; nothing is written to the script library or existing scripts before confirmation. |
| 1146 | 最近的本地草稿 | Recent local drafts |
| 1147 | （未命名） | (untitled) |
| 1148 | 继续上次草稿 | Resume last draft |
| 1149 | 丢弃 | Discard |
| 1150 | 草稿只保存在本机浏览器；发布成功后自动清除。 | Drafts stay in this browser only and are cleared after publishing. |
| 1151 | 不想抽卡？ | Do not want to draw? |
| 1152 | 也可以从首页新建空白剧本或演示剧本，或在首页「新建剧本」里选择 AI 剧本工坊。 | You can also create a blank or demo script from the library, or choose AI Script Workshop under New Script. |
| 1153 | 抽卡结果：可编辑的故事种子卡 | Draw result: an editable story seed card |
| 1154 | 修改只存在本地草稿；已修改的字段在重抽时会被保留（改回原文自动解锁）。发布前不写正式库。 | Edits live only in the local draft; edited fields are preserved on redraw (changing back to the original unlocks them). Nothing is written to the library before publishing. |
| 1155 | 重抽中… | Redrawing… |
| 1156 | 重抽公开引子 | Redraw public premise |
| 1157 | 重抽人物 | Redraw characters |
| 1158 | 重抽第一场 | Redraw opening scene |
| 1159 | 重抽隐藏真相 | Redraw hidden truth |
| 1160 | 重抽整张 | Redraw whole card |
| 1161 | 已编辑字段 {0} 处（重抽时保留）：{1} | {0} edited field(s) kept on redraw: {1} |
| 1162 | 恢复上一版 | Restore previous version |
| 1163 | 可恢复的上一版：{0} 份 | Previous versions available: {0} |
| 1164 | 这次，你想成为谁？ | Who do you want to be this time? |
| 1165 | 本剧本有 {0} 位可扮演人物 · 也可以不设。只有带「可扮演」标记的角色可选；知情 NPC 不可扮演（防选完即剧透）。 | This script has {0} playable character(s) · you may also choose none. Only characters marked Playable can be chosen; informed NPCs are not playable (prevents spoilers on selection). |
| 1166 | 选择为我的角色 | Choose as My Character |
| 1167 | 初始位置：{0} · 情绪：{1} | Initial location: {0} · Mood: {1} |
| 1168 | 不设置我的角色（切为导演视角） | Do not set My Character (use Director View) |
| 1169 | 重新选择 | Re-select |
| 1170 | 进入后的默认视角 | Default view after entering |
| 1171 | 我的视角 · {0} | My View · {0} |
| 1172 | 导演视角（全知） | Director View (omniscient) |
| 1173 | 沉浸剧本 · 我的视角（推荐） | Immersive script · My View (recommended) |
| 1174 | 导演剧本 · 导演视角（全知） | Director script · Director View (omniscient) |
| 1175 | 我的视角会隐藏：他人档案与隐藏事实 / 人物秘密 / 线索备注（只显示标题与状态）；提示词也会约束不主动揭露。切导演视角会看到全部隐藏设定。 | My View hides: other characters' profiles and hidden facts / character secrets / thread notes (only title and status are shown); prompts also instruct not to reveal proactively. Switching to Director View reveals all hidden settings. |
| 1176 | 当前阶段不防技术型剧透：快照 / 开发者工具 / 上下文检查器仍为全量；我的视角是体验层软锁。 | This stage does not defend against technical spoilers: snapshot / devtools / context inspector remain complete; My View is a soft experience-layer lock. |
| 1177 | 导演剧本也可以保留我的角色，但默认导演视角。 | A director script may also keep My Character, but defaults to Director View. |
| 1178 | 为什么只有可扮演人物可选？ | Why can only playable characters be selected? |
| 1179 | 初始 knows 含隐藏事实的角色如果可选，玩家选完就会立刻接触真相；工坊把这些角色标为 NPC，只允许不知情、适合代入的角色作为我的角色。 | If a character whose initial knows include hidden facts were selectable, choosing them would reveal the truth immediately; the workshop marks them as NPCs and only allows uninformed, immersive characters as My Character. |
| 1180 | 落库前的最后一次检查 | Final check before saving to the library |
| 1181 | 全部内容可在这里再次编辑；确认创建前不会写正式库。创建后进入新剧本第一场（0 回合，不自动写回合、不自动开始演出）。 | All content can be edited again here; nothing is written to the library before confirmation. After creation you enter the new script's opening scene (0 turns, no auto turn, no auto play). |
| 1182 | 创建前检查 | Pre-publish checks |
| 1183 | 校验中… | Validating… |
| 1184 | 校验错误（{0}） | Validation errors ({0}) |
| 1185 | 不设置（导演视角） | Not set (Director View) |
| 1186 | 默认视角 | Default view |
| 1187 | 第一章 · {0} | Chapter 1 · {0} |
| 1188 | 来源 | Source |
| 1189 | AI 工坊（workshop） | AI Workshop (workshop) |
| 1190 | 创建剧本并进入第一场 | Create script and enter opening scene |
| 1191 | 仅保存为本地草稿 | Save as local draft only |
| 1192 | 返回修改抽卡 | Back to edit draw |
| 1193 | 创建后进入新剧本第一场（回合 0），不会自动写回合，也不会自动开始演出。 | After creation you enter the new script's opening scene (turn 0); no turn is written and no play starts automatically. |
| 1194 | 这次会写入什么 | What will be written |
| 1195 | 1 本剧本 · 1 章 1 场 | 1 script · 1 chapter, 1 scene |
| 1196 | {0} 位人物 · {1} 个地点 · {2} 条设定 | {0} characters · {1} locations · {2} lore entries |
| 1197 | {0} 条线索 · {1} 条隐藏事实 · {2} 条公开事实 | {0} threads · {1} hidden facts · {2} public facts |
| 1198 | 公开引子进首页；隐藏真相不进首页与人物公开简介 | Public premise goes to the library; hidden truth does not enter the library or public bios |
| 1199 | 创建完成 | Created |
| 1200 | 《{0}》已经准备好开场 | "{0}" is ready to open |
| 1201 | 新剧本已创建，默认进入第一场 · {0}。你可以现在入场，也可以先看看剧本。 | The new script was created; you will enter the opening scene · {0} by default. You can enter now or look at the script first. |
| 1202 | 未设置 | Not set |
| 1203 | 当前回合 | Current turn |
| 1204 | 0 · 尚未写回合 | 0 · No turns yet |
| 1205 | 尚未发生的事情 | What has not happened |
| 1206 | 没有自动写第一回合，也没有自动开始连续演出 | No first turn was written automatically, and auto-play did not start |
| 1207 | 没有替你发消息或替任何角色做决定 | Nothing was sent for you and no character made decisions for you |
| 1208 | 公开引子已放进首页；隐藏真相未进入首页与人物公开简介 | The public premise is in the library; hidden truth did not enter the library or public character bios |
| 1209 | 当前阶段不防技术型读取：快照与检查器仍为全量 | This stage does not defend against technical reads: snapshot and inspector remain complete |
| 1210 | 来源：AI 工坊（workshop）· {0} | Source: AI Workshop (workshop) · {0} |
| 1211 | 第 {0} 步 / 共 5 步 | Step {0} / 5 |
| 1212 | 本地草稿 · 自动保存 | Local draft · autosaved |
| 1213 | 尚未抽卡 | No card drawn yet |
| 1214 | 已创建 · 尚未写回合 | Created · No turns yet |
| 1215 | 上一步 | Previous step |
| 1216 | 保存草稿 | Save draft |
| 1217 | 正在抽卡… | Drawing… |
| 1218 | 下一步：选择我的角色 | Next: choose My Character |
| 1219 | 预览草案 | Preview draft |
| 1220 | 正在抽卡 | Drawing |
| 1221 | SEED CARD · DRAFTING | SEED CARD · DRAFTING |
| 1222 | 正在为你抽一张故事种子卡… | Drawing a story seed card for you… |
| 1223 | 一般 10–30 秒，约 1–2 次摘要档位模型调用。可以取消并保留输入。 | Usually 10–30 seconds, about 1–2 summary-tier model calls. You can cancel and keep your input. |
| 1224 | 后台继续 | Continue in background |
| 1225 | 正在后台抽卡… | Drawing in background… |
| 1226 | 查看进度 | View progress |
| 1227 | 确认创建剧本 | Confirm script creation |
| 1228 | 创建剧本《{0}》？ | Create script "{0}"? |
| 1229 | 再想想 | Think again |
| 1230 | 创建并进入 | Create and enter |
| 1231 | 确认后事务创建 1 章 1 场与初始状态（0 回合 / 0 事件）；失败不会产生半个剧本。 | After confirmation, 1 chapter, 1 scene and initial state are created in a transaction (0 turns / 0 events); failure never leaves half a script. |
| 1232 | 离开确认 | Leave confirmation |
| 1233 | 要离开剧本工坊吗？ | Leave the Script Workshop? |
| 1234 | 当前草案有未发布的内容。可以保存到本机草稿后离开，或直接离开；草稿只保存在本机浏览器。 | The current draft has unpublished content. You can save it as a local draft and leave, or leave directly; drafts stay in this browser only. |
| 1235 | 保存到本机草稿并离开 | Save local draft and leave |
| 1236 | 直接离开 | Leave directly |
| 1237 | 继续编辑 | Keep editing |
| 1238 | 海港悬疑 | Harbor Mystery |
| 1239 | 民国奇谭 | Republic-era Occult |
| 1240 | 山野志怪 | Mountain Folklore |
| 1241 | 都市怪谈 | Urban Legend |
| 1242 | 学院推理 | Academy Mystery |
| 1243 | 旅途群像 | Road Ensemble |
| 1244 | 冷峻克制 | Stark & Restrained |
| 1245 | 潮湿宿命 | Damp & Fatalistic |
| 1246 | 荒诞幽默 | Absurd Humor |
| 1247 | 温柔奇想 | Gentle Wonder |
| 1248 | 浓烈戏剧 | Intense Drama |
| 1249 | 场次人物 | Bit Character |
| 1250 | 未结 | Open |
| 1251 | 推进 | Advanced |
| 1252 | 已解决 | Resolved |
| 1253 | 搁置 | Abandoned |
| 1254 | 钩子 | Hook |
| 1255 | 中段 | Midpoint |
| 1256 | 反转 | Twist |
| 1257 | 整张故事卡 | Whole card |
| 1258 | 删除自定义选项：{0} | Remove custom option: {0} |
| 1259 | 添加 | Add |
| 1260 | 题材最多选 2 个；自定义题材已添加到可选列表。 | You can pick up to 2 genres; the custom genre was added to the available list. |
| 1261 | 自定义题材已达上限（{0} 个）。 | Custom genre limit reached ({0}). |
| 1262 | 自定义基调已达上限（{0} 个）。 | Custom tone limit reached ({0}). |
| 1263 | 自定义题材 | Custom genre |
| 1264 | 自定义基调 | Custom tone |
| 1265 | 生成模型（可选） | Generation model (optional) |
| 1266 | 留空使用摘要档位模型（{0}） | Leave blank to use the summary-tier model ({0}) |
| 1267 | 留空使用摘要档位模型 | Leave blank to use the summary-tier model |
| 1268 | 抽卡与重抽都会使用这个模型；留空沿用模型设置里的摘要档位模型。只影响本次工坊调用。 | This model is used for drawing and redrawing; leave blank to use the summary-tier model from model settings. It only affects this workshop call. |
| 1269 | 理解你的题材、基调、分级与输出语言。 | Understand your genre, tone, rating, and output language. |
| 1270 | 写标题、一句话前提、公开介绍、文风与 3–5 位人物的公开简介。 | Write the title, one-line premise, public intro, style, and public bios for 3–5 characters. |
| 1271 | 安排第一场的地点、时间、氛围、目的与初始在场人物。 | Set up the opening scene's location, time, mood, goal, and initially present characters. |
| 1272 | 生成隐藏事实、线索真相、人物秘密与揭晓节奏，并校验不泄露到公开引子。 | Generate hidden facts, thread truths, character secrets, and the reveal plan, and check they do not leak into the public premise. |
| 1273 | 正在整理你的灵感种子… | Organizing your inspiration seed… |
| 1274 | 正在生成公开引子与人物公开简介（第 1 次调用）… | Generating the public premise and character bios (call 1)… |
| 1275 | 正在分离隐藏真相（第 2 次调用）… | Separating the hidden truth (call 2)… |
| 1276 | 正在校验公开引子与隐藏真相的隔离与引用，必要时自动重试一次… | Checking public/hidden isolation and references; retrying automatically once if needed… |
| 1277 | 正在收尾整理草案… | Finalizing the draft… |
| 1278 | 已完成 | Done |
| 1279 | 等待中 | Waiting |
| 1280 | 已删除剧本《{0}》 | Deleted script "{0}" |
| 1281 | 删除失败： | Delete failed:  |
| 1282 | 删除剧本 | Delete script |
| 1283 | 删除剧本：{0} | Delete script: {0} |
| 1284 | 删除剧本确认 | Confirm script deletion |
| 1285 | 删除剧本《{0}》？ | Delete script "{0}"? |
| 1286 | 将永久删除该剧本的全部内容：章、场、人物、地点、设定、线索、事实、分支、回合、事件、摘要与工坊来源信息；此操作不可撤销。 | This permanently deletes everything in the script: chapters, scenes, characters, locations, lore, threads, facts, branches, turns, events, summaries, and workshop source info. This cannot be undone. |
| 1287 | 删除中… | Deleting… |
| 1288 | 确认删除 | Confirm delete |
| 1289 | 重抽方向（可选） | Redraw direction (optional) |
| 1290 | 告诉模型想在哪方面微调，例如：更克制、少对白、加强悬念… | Tell the model how to fine-tune, e.g. more restrained, less dialogue, stronger suspense… |
| 1291 | 仅本次重抽使用；不会覆盖上面的隔离与引用规则。 | Used for this redraw only; it does not override the isolation and reference rules above. |
| 1292 | 默认折叠以防剧透；展开前会再次确认。 | Collapsed by default to avoid spoilers; expanding asks for confirmation again. |
| 1293 | 展开隐藏真相确认 | Confirm revealing hidden truth |
| 1294 | 隐藏真相包含剧透 | Hidden truth contains spoilers |
| 1295 | 展开后将显示隐藏事实、线索真相、人物秘密与揭晓节奏；如果你正在以「我的视角」游玩，请确认你想提前看到答案。 | Expanding will show hidden facts, thread truths, character secrets, and the reveal plan; if you are playing in My View, confirm you want to see the answers in advance. |
| 1296 | 确认展开 | Reveal |
| 1297 | 提示：在念头里写 {{USER}} 会使用用户档案中的名字「{0}」创建一个可扮演角色。 | Tip: writing {{USER}} in the idea uses the name "{0}" from your user profile to create a playable character. |
| 1298 | 提示：在念头里写 {{USER}} 会使用用户档案中的名字创建一个可扮演角色（尚未在用户档案填写名字）。 | Tip: writing {{USER}} in the idea uses the name from your user profile to create a playable character (no name is set in your user profile yet). |
| 1299 | 重抽方向里也可以写 {{USER}}：会替换为用户档案中的名字，并在重抽公开引子 / 人物 / 场次时确保创建一个可扮演角色。 | You can also write {{USER}} in the redraw direction: it is replaced with the name from your user profile, and redrawing the public premise / characters / scene ensures a playable character is created. |
| 1300 | 铺垫 | Setup |
| 1301 | 转折 | Turn |
| 1302 | 高潮 | Climax |
| 1303 | 收束 | Resolution |
| 1304 | 起势 | Setup |
| 1305 | 升级 | Rising |
| 1306 | 结构节拍 | Story beat |
| 1307 | 新场次 | New scene |
| 1308 | 章节与场次 | Chapters & scenes |
| 1309 | {0} 章 · {1} 场 | {0} chapter(s) · {1} scene(s) |
| 1310 | 两章完整弧光：每章 2–3 场；章标题 / 目标 / 公开梗概与场次字段都对玩家可见，不要写入隐藏真相或反转。 | Two-chapter full arc: 2–3 scenes per chapter; chapter titles / goals / public synopses and scene fields are visible to players — do not include hidden truth or twists. |
| 1311 | 第 {0} 章 | Chapter {0} |
| 1312 | 结构角色 | Arc stage |
| 1313 | 章目标（公开向） | Chapter goal (public-facing) |
| 1314 | 公开梗概（不写反转与真相） | Public synopsis (no twists or truth) |
| 1315 | 第 {0} 场 · {1} | Scene {0} · {1} |
| 1316 | 删除场次 | Remove scene |
| 1317 | 添加场次 | Add scene |
| 1318 | 所属章（可选） | Chapter (optional) |
| 1319 | （不指定） | (Unspecified) |
| 1320 | 所属场（可选） | Scene (optional) |
| 1321 | 终局真相（hidden ending） | Hidden ending |
| 1322 | 终局真相（仅作者 / 导演可见） | Hidden ending (author / director only) |
| 1323 | 玩家可感知的收束目标（可选） | Player-facing ending goal (optional) |
| 1324 | 终局真相不会进入公开引子或游玩提示词；请确保关键真相也写入隐藏事实 / 线索备注，否则主演出可能不知道结局。 | The hidden ending never enters the public premise or play prompts; make sure the key truth is also written into hidden facts / thread notes, or the stage model may not know the ending. |
| 1325 | 两章完整弧光结构（2 章、每章 2–3 场、终章收束与终局真相） | Two-chapter full arc structure (2 chapters, 2–3 scenes each, resolution and hidden ending) |
| 1326 | 搭两章结构与场次 | Build two-chapter structure and scenes |
| 1327 | 分离隐藏真相与终局 | Separate hidden truth and ending |
| 1328 | 校验隔离与弧光 | Validate isolation and arc |
| 1329 | 安排两章目标与 4–6 场：每场的地点、时间、氛围、目的与在场人物。 | Plan two chapter goals and 4–6 scenes: location, time, mood, goal, and present characters for each. |
| 1330 | 生成跨章隐藏事实、线索真相、人物秘密、跨章揭晓节奏与终局真相。 | Generate cross-chapter hidden facts, thread truths, character secrets, reveal plan, and the hidden ending. |
| 1331 | 校验公开 / 隐藏隔离、章节场次引用、两章结构与第一场可进入性。 | Check public/hidden isolation, chapter/scene references, two-chapter structure, and opening-scene accessibility. |
| 1332 | 正在搭建两章结构与 4–6 场（第 2 次调用）… | Building two-chapter structure and 4–6 scenes (call 2)… |
| 1333 | 正在分离隐藏真相与终局（第 3 次调用）… | Separating hidden truth and ending (call 3)… |
| 1334 | 正在校验公开 / 隐藏隔离、章节场次引用与两章结构，必要时自动重试一次… | Checking public/hidden isolation, chapter/scene references, and two-chapter structure; retrying automatically once if needed… |
| 1335 | 一章一场 · 轻量 | One chapter, one scene · Light |
| 1336 | 两章 · 完整弧光 | Two chapters · Full arc |
| 1337 | 两章完整弧光：一般 30–60 秒，约 3 次摘要档位模型调用；取消会保留输入。 | Two-chapter full arc: usually 30–60 seconds, about 3 summary-tier model calls; cancelling keeps your input. |
| 1338 | 两章结构：2 章 × 每章 2–3 场（共 4–6 场）与结构节拍 | Two-chapter structure: 2 chapters × 2–3 scenes each (4–6 total) with story beats |
| 1339 | 隐藏真相：跨章隐藏事实 / 线索备注 / 人物秘密 / 揭晓节奏 / 终局真相 | Hidden truth: cross-chapter hidden facts / thread notes / character secrets / reveal plan / hidden ending |
| 1340 | 重抽章节与场次 | Redraw chapters & scenes |
| 1341 | 本剧本有 {0} 位可扮演人物（且在第一场初始在场）· 也可以不设。只有可扮演人物可选；知情 NPC 不可扮演（防选完即剧透）。 | This script has {0} playable character(s) present in the opening scene · you may also choose none. Only playable characters can be chosen; informed NPCs are not playable (prevents spoilers on selection). |
| 1342 | 第一场没有可扮演人物在场：请返回上一步调整人物或第一场在场人物。 | No playable character is present in the opening scene: go back and adjust the characters or opening scene cast. |
| 1343 | 其余人物为 NPC · 不可扮演。 | Other characters are NPCs · not playable. |
| 1344 | 章节 / 场次 | Chapters / scenes |
| 1345 | 1 本剧本 · {0} 章 {1} 场 | 1 script · {0} chapter(s) {1} scene(s) |
| 1346 | 设置 | Settings |
| 1347 | 设置分区 | Settings sections |
| 1348 | 界面、舞台显示、行动建议、模型与网关与用户档案集中在这里；密钥只存本机，不写日志、不回显 | Interface, stage display, action suggestions, model & gateway, and user profile are gathered here; API keys stay on this device only and are never logged or echoed. |
| 1349 | 界面与舞台 | Interface & stage |
| 1350 | 主题 | Theme |
| 1351 | 夜幕 | Night |
| 1352 | 纸页 | Paper |
| 1353 | 保留夜幕 / 纸页双主题；默认夜幕，选择保存在本机浏览器。 | Two themes are kept: Night / Paper; Night is the default and the choice is saved in this browser. |
| 1354 | 行动建议：每轮结束后给出 2–3 个带代价的可选行动；生成失败不影响正回合，关闭后不再请求 / 显示。 | Action suggestions: after each turn, offer 2–3 optional actions with costs; failures never affect the real turn, and when off nothing is requested or shown. |
| 1356 | 生成模型（可选）与 AI 剧本工坊第 1 步共享：抽卡与重抽都会使用这个模型；留空沿用摘要档位模型，只影响工坊调用。 | The optional generation model is shared with Step 1 of the AI Script Workshop: draws and redraws use this model; leave empty to use the summary-tier model. It only affects workshop calls. |
| 1357 | 保存设置失败： | Failed to save settings:  |
| 1358 | 外部 Agent | External Agent |
| 1359 | 将 Authoring Draft、Skill 与 MCP / CLI 配置集中在这里，让外部 Agent 能为幕间写剧本并导入。 | Gather Authoring Draft, Skill, and MCP / CLI configuration here so external agents can write scripts for Living Stage and import them. |
| 1360 | 连接方式 | Connection |
| 1361 | HTTP（内嵌 /mcp 端点，推荐） | HTTP (embedded /mcp endpoint, recommended) |
| 1362 | stdio（本地子进程） | stdio (local subprocess) |
| 1363 | HTTP 直接连接幕间服务器 /mcp（免去额外进程）；stdio 由客户端启动 node 子进程。 | HTTP connects directly to the Living Stage server /mcp endpoint (no extra process); stdio launches a node subprocess from the client. |
| 1364 | 写入的客户端 | Clients to configure |
| 1365 | 安装 / 更新 Skill 与 MCP 配置 | Install / update Skill & MCP config |
| 1366 | 写入中… | Writing… |
| 1367 | 会把 skills/living-stage-author 复制到对应客户端的 skills 目录，并合并写入其 MCP 配置（保留其他设置与服务）。 | Copies skills/living-stage-author into each client's skills folder and merges the MCP config entry (keeping other settings and servers). |
| 1368 | 安装状态 | Install status |
| 1369 | 读取安装状态… | Loading install status… |
| 1370 | Skill：{0} | Skill: {0} |
| 1371 | MCP：{0} | MCP: {0} |
| 1372 | 已安装 | Installed |
| 1373 | 需更新 | Outdated |
| 1374 | 未安装 | Not installed |
| 1375 | 不适用 | Not applicable |
| 1376 | 已配置 | Configured |
| 1377 | 未配置 | Not configured |
| 1378 | 配置错误 | Config error |
| 1379 | MCP 端点 / CLI | MCP endpoint / CLI |
| 1380 | MCP 端点： | MCP endpoint:  |
| 1381 | stdio 命令： | stdio command:  |
| 1382 | Authoring Draft 字段与说明见 docs/AUTHORING.md 与 skills/living-stage-author/；外部 Agent 按契约生成 JSON 后用 MCP 工具或 CLI 校验并导入。 | See docs/AUTHORING.md and skills/living-stage-author/ for Authoring Draft fields and guidance; external agents generate JSON per the contract, then validate and import via MCP tools or the CLI. |
| 1383 | 请至少选择一个客户端 | Select at least one client |
| 1384 | Skill 与 MCP 配置已写入（{0} 项更新） | Skill & MCP config written ({0} updated) |
| 1385 | Skill 与 MCP 配置已是最新 | Skill & MCP config is already up to date |
| 1386 | 读取外部 Agent 配置状态失败： | Failed to load external agent config status:  |
| 1387 | 会把 skills/living-stage-author 复制到对应客户端的 skills 目录，并合并写入其 MCP 配置（保留其他设置与服务）。dsh 写入 ~/.dsh/profiles/*/cordis.patch.yml；magpie 通过本机 magpie CLI 写入 Library 与同步。 | Copies skills/living-stage-author into each client's skills folder and merges the MCP config entry (keeping other settings and servers). dsh writes ~/.dsh/profiles/*/cordis.patch.yml; magpie writes and syncs the Library through the local magpie CLI. |
| 1400 | 当前模型：{0} | Current model: {0} |
| 1401 | 摘要档位模型 | summary-tier model |
| 1402 | 摘要档位（{0}） | summary tier ({0}) |
| 1403 | 一般 30–60 秒，约 1–2 次模型调用。可以取消并保留输入。 | Usually 30–60 seconds, about 1–2 model calls. You can cancel and keep your input. |
| 1404 | 两章完整弧光：一般 60–120 秒，约 3 次模型调用。可以取消并保留输入。 | Two-chapter full arc: usually 60–120 seconds, about 3 model calls. You can cancel and keep your input. |
| 1405 | 一般 30–60 秒（视所选模型），约 1–2 次模型调用；取消会保留输入。 | Usually 30–60 seconds (depending on the selected model), about 1–2 model calls; cancelling keeps your input. |
| 1406 | 两章完整弧光：一般 60–120 秒（视所选模型），约 3 次模型调用；取消会保留输入。 | Two-chapter full arc: usually 60–120 seconds (depending on the selected model), about 3 model calls; cancelling keeps your input. |
| 1410 | 运行流程 | Runtime flow |
| 1411 | 查看项目运行流程图 | View the project runtime flow diagram |
| 1400 | 自定义网关 | Custom gateway |
| 1401 | 供应商 | Providers |
| 1402 | 可配置多个 OpenAI 兼容网关；主演出 / 场记 / 摘要 / 工坊任务可分别选择供应商与模型。密钥只保存在本机环境变量或本次会话内存，不写入数据库。 | Configure multiple OpenAI-compatible gateways; stage / scribe / summary / workshop tasks can each pick a provider and model. API keys stay in local environment variables or session memory only and are never written to the database. |
| 1403 | 供应商名称 | Provider name |
| 1404 | 供应商网关地址 | Provider gateway URL |
| 1405 | 供应商 API 密钥 | Provider API key |
| 1406 | 新增供应商 | Add provider |
| 1407 | 密钥只写本次会话内存；持久配置请写入 .env.local 或环境变量（自定义供应商使用 LIVING_STAGE_PROVIDER_<ID>_API_KEY；OpenAI Responses 可用 OPENAI_RESPONSES_API_KEY）。 | Keys are only written to this session's memory; for persistence write them to .env.local or environment variables (custom providers use LIVING_STAGE_PROVIDER_<ID>_API_KEY; OpenAI Responses can use OPENAI_RESPONSES_API_KEY). |
| 1408 | 任务供应商 | Task provider |
| 1409 | 任务模型 | Task model |
| 1410 | 工坊（可选） | Workshop (optional) |
| 1411 | 工坊供应商 | Workshop provider |
| 1412 | 跟随摘要 | Follow summary |
| 1413 | 工坊模型 | Workshop model |
| 1414 | AI 剧本工坊 Step 1 的「生成模型（可选）」是本次调用的模型覆盖；留空时使用这里的工坊档位（未指定则跟随摘要）。 | The optional generation model in Script Workshop Step 1 overrides just that call; leave it blank to use this Workshop task assignment (or follow Summary if unset). |
| 1420 | Anthropic | Anthropic |
| 1421 | Google Gemini | Google Gemini |
| 1422 | 新增 Anthropic 供应商 | Add Anthropic provider |
| 1423 | 新增 Gemini 供应商 | Add Gemini provider |
| 1425 | Anthropic / Gemini 供应商可使用 ANTHROPIC_API_KEY / GEMINI_API_KEY；协议由供应商类型决定，无需手填。 | Anthropic / Gemini providers can use ANTHROPIC_API_KEY / GEMINI_API_KEY; the protocol is determined by the provider type. |
| 1430 | JSON 模式 | JSON mode |
| 1431 | JSON 模式（实验性）：对需要 JSON 的调用附加 response_format / text.format / responseMimeType；Anthropic 忽略；不替代校验，部分网关可能不支持 | JSON mode (experimental): adds response_format / text.format / responseMimeType to JSON-expecting calls; ignored for Anthropic; does not replace validation and some gateways may not support it |
| 1440 | GitHub 仓库 | GitHub repository |
| 1441 | 上下文预算 | Context budget |
| 1442 | 档位 | Preset |
| 1443 | 精简（3500 token） | Compact (3500 tokens) |
| 1444 | 标准（8000 token） | Standard (8000 tokens) |
| 1445 | 长上下文（16000 token） | Long context (16000 tokens) |
| 1446 | 自定义 | Custom |
| 1447 | 自定义上限 | Custom limit |
| 1448 | 自定义上下文 token 上限 | Custom context token limit |
| 1449 | 每轮注入的动态故事上下文上限（规则、场次卡、在场状态卡、未结线索、最近原文、摘要、设定检索）；各分项按比例缩放，切换后从下一回合生效。预算越大越连贯，但输入费用与延迟也越高；超长场次仍会自动压缩前情摘要。 | Per-turn cap for dynamic story context (rules, scene card, present character cards, open threads, recent turns, summaries, lore retrieval); sub-budgets scale proportionally and changes apply from the next turn. Larger budgets improve continuity but raise input cost and latency; long scenes still auto-compress into a scene memory summary. |
| 1450 | 上下文预算需在 1500–64000 之间 | Context budget must be between 1500 and 64000 |
| 1451 | 上下文预算档位 | Context budget preset |
| 1452 | 本场尚未开始 | This scene has not started yet |
| 1453 | 可以让 AI 根据剧本前提、本场目的与在场角色写一段开场；也可以直接在下方写下你自己的想法，或先从右栏查看人物与设定。 | Let AI write an opening based on the script premise, scene goal and present cast; or write your own first line below, or review the cast and lore in the right panel first. |
| 1454 | AI 正在写开场… | AI is writing the opening… |
| 1455 | AI 写开场 | AI writes opening |
| 1456 | 生成后成为第一回合，可点回合上的「编辑正文」修改或生成备选；不生成也可以直接自己写第一句。 | It becomes Turn 1; use Edit text on the turn to revise it or generate alternatives. You can also skip it and write the first line yourself. |
| 1457 | AI 开场已生成 · 可点「编辑正文」修改或生成备选 | AI opening generated · use Edit text to revise or generate alternatives |
| 1458 | AI 开场 | AI opening |
| 1459 | 作者开场 | Author opening |
| 1460 | 最新 v{0} | Latest v{0} |
| 1461 | 当前 Skill 版本：v{0}；更新后请重启 Agent 会话；旧草案无需迁移。 | Current Skill version: v{0}; restart Agent sessions after updating; existing drafts need no migration. |
| 1462 | 检测到旧版 Skill（{0} 个客户端） | Outdated Skill detected ({0} clients) |
| 1463 | 最新版本 v{0}。请点上方「安装 / 更新 Skill 与 MCP 配置」，或在幕间仓库运行 npm run author:install -- --skills-only，然后重启 Agent 会话。旧草案无需迁移；新版新增可选开场 opening 字段，详见 skills/living-stage-author/CHANGELOG.md。 | Latest version v{0}. Click 'Install / update Skill and MCP config' above, or run npm run author:install -- --skills-only in the Living Stage repo, then restart Agent sessions. Existing drafts need no migration; the new version adds an optional opening field (see skills/living-stage-author/CHANGELOG.md). |
| 1464 | 展开模型列表 | Expand model list |
| 1465 | 没有匹配的模型；直接输入即可使用自定义模型 | No matching models; type any name to use a custom model |
| 1466 | 剧情摘要 | Story summary |
| 1467 | 建议与评审 | Suggestions & review |
| 1468 | 场末 / 章末 / 前情压缩 | Scene / chapter / memory compression |
| 1469 | 行动建议 / 收尾 / 评审 / 草案 | Suggestions / wrap / review / drafts |
| 1470 | 可配置多个 OpenAI 兼容网关、OpenAI Responses、Anthropic 与 Gemini 供应商；主演出 / 场记 / 剧情摘要 / 建议与评审 / 工坊任务可分别选择供应商与模型。密钥只保存在本机环境变量或本次会话内存，不写入数据库。 | Configure multiple OpenAI-compatible gateways, OpenAI Responses, Anthropic and Gemini providers; assign provider and model separately for stage / script supervisor / story summary / suggestions & review / workshop tasks. Keys stay in local environment variables or this session's memory and are never written to the database. |
| 1471 | 剧情摘要档位用于场末 / 章末摘要与前情压缩；建议与评审档位用于行动建议、收尾建议、导演草案与评审；工坊未单独指定时跟随剧情摘要。 | The story summary tier handles scene/chapter summaries and scene-memory compression; the suggestions & review tier handles action suggestions, wrap hints, director drafts and review; workshop falls back to story summary when not assigned separately. |
| 1472 | 启用本剧行动建议 | Enable action suggestions for this script |
| 1473 | 关闭后本剧本每轮结束不再请求或显示「轮到你了 · 行动建议」；设置里的全局行动建议开关仍然有效；不影响已有回合与历史数据。 | When off, this script will no longer request or show 'Your turn · action suggestions' after each turn; the global suggestions toggle in Settings still applies; existing turns and history are unaffected. |
| 1474 | 仅在设置了「我的角色」且本场未结束时生效；全局开关保存在本机浏览器；也可在「编辑剧本资料 → 剧本信息」为单个剧本关闭行动建议。 | Only applies when My Character is set and the scene is not finished; the global toggle is stored in this browser; you can also disable action suggestions per script in Edit Script Info. |
| 1475 | 关闭本剧行动建议 | Disable suggestions for this script |
| 1476 | 只关闭本剧本的行动建议；全局开关在 设置 → 界面与舞台 | Only disables action suggestions for this script; the global toggle is in Settings → Interface & Stage |
| 1477 | 已关闭本剧本的行动建议（可在编辑剧本资料 → 剧本信息重新开启） | Action suggestions disabled for this script (re-enable in Edit Script Info → Script info) |
| 1478 | 关闭行动建议失败： | Failed to disable action suggestions:  |
| 1479 | 本剧行动建议 | Script suggestions |
| 1480 | 只控制本剧本的行动建议；全局开关在 设置 → 界面与舞台 | Only controls action suggestions for this script; the global toggle is in Settings → Interface & Stage |
| 1481 | 已开启本剧本的行动建议 | Action suggestions enabled for this script |
| 1482 | 已关闭本剧本的行动建议 | Action suggestions disabled for this script |
| 1483 | 切换行动建议失败： | Failed to toggle action suggestions:  |
| 1484 | 发送推理参数 | Send reasoning params |
| 1485 | 发送推理参数（关闭 = 不发送 reasoning_effort / thinking 字段；网关不支持时可关） | Send reasoning params (off = never send reasoning_effort / thinking fields; turn off if the gateway doesn't support them) |
| 1486 | OpenAI Responses | OpenAI Responses |
| 1487 | 新增 Responses 供应商 | Add Responses provider |
