# 幕间 Authoring Draft v1 — 字段参考

Authoring Draft 是一个 JSON 对象，描述一本尚未导入的幕间剧本。它在导入前不写库；校验通过后由幕间一次性事务创建剧本（无 `opening` 时 0 回合、有 `opening` 时 1 个作者开场回合；0 事件、1 条主线分支）。

- 所有 `ref` 是**草案内部引用名**：`^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$`，在各集合内唯一；不同集合可以同名。导入时自动映射成内部 id。
- 所有对象都**拒绝未知字段**，拼写错误会在校验时报出 `路径: 未知字段（允许：…）`。
- 可选字段传 `null` 等同省略（必填字段传 `null` 会报错）。
- 字符串会去掉首尾空白。数组中的空字符串会被忽略并去重。

## 顶层

| 字段 | 类型 | 必填 | 默认 | 说明 / 上限 |
| --- | --- | --- | --- | --- |
| `version` | `1` | 是 | — | 必须是数字 `1` |
| `draftId` | string | 是 | — | 稳定唯一草案 ID；`^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$`。**同 draftId 重复导入幂等返回已有剧本** |
| `title` | string | 是 | — | 剧本标题，≤120 字符 |
| `premise` | string | 是 | — | 一句话前提，≤2000 字符 |
| `intro` | string | 否 | `""` | 公开 Markdown 剧本介绍（首页介绍页展示；**不要剧透隐藏真相**），≤100000 字符 |
| `cover` | string | 否 | `""` | 首页封面图：`data:image/(png\|jpeg\|webp\|gif);base64,…`，解码后 ≤2MB；不支持外链 / SVG / 本地路径 |
| `mode` | `"director"` \| `"immersive"` | 否 | `"director"` | 导演剧本 / 沉浸剧本 |
| `playerCharacterRef` | ref \| null | 否 | `null` | 我的角色（人物 ref）。沉浸剧本必填；设置后该角色**必须在第一场 `cast` 中** |
| `userCharacterAsPlayer` | boolean \| null | 否 | `null` | 剧本里有人物名字恰为 `{{USER}}` 时，本次是否把 ta 设为我的角色：`true` 是 / `false` 否 / 省略（`null`）跟随用户档案的 `autoPlayerCharacter` 开关（默认关）；显式 `playerCharacterRef` 优先 |
| `tags` | string[] | 否 | `[]` | ≤20 条，每条 ≤40 字符 |
| `style` | string | 否 | `""` | 演出风格（主演出提示词），≤2000 字符 |
| `narratorTone` | string | 否 | `"第三人称"` | 旁白基调，≤300 字符 |
| `rules` | string[] | 否 | `[]` | 导演规则 / 文风约束，≤30 条，每条 ≤1000 字符 |
| `notes` | string | 否 | `""` | 作者笔记（仅保存，不进演出上下文），≤20000 字符 |
| `locations` | Location[] | 是 | — | 1–30 个 |
| `characters` | Character[] | 是 | — | 1–40 位 |
| `chapters` | Chapter[] | 是 | — | 1–12 章，每章至少 1 场；总场次 ≤60，每章 ≤20 场 |
| `lore` | Lore[] | 否 | `[]` | ≤60 条设定 / 世界书 |
| `threads` | Thread[] | 否 | `[]` | ≤40 条线索 |
| `facts` | Fact[] | 否 | `[]` | ≤80 条事实 |
| `opening` | OpeningBlock[] | 否 | `[]` | 第一场开场舞台块，≤12 块；导入后成为第一回合（无状态事件），玩家可编辑 |

## `{{USER}}` 占位符与用户档案

- 文本字段与人物 `name` 可以写 `{{USER}}`（大小写不敏感、容忍空白）；导入 / 更新时用用户档案（persona）的 `name` 替换并固定，之后改档案名不会自动更新。替换后名字最多 20 字符，不能与其他人物重名。
- `ref` / `draftId` / 字段名（含 `profile` 对象键）里写 `{{USER}}` 不替换，校验直接拒绝。
- 人物名恰为 `{{USER}}`：最多一位；默认是主要人物（建议 `tier: "lead"`），**对 ta 隐瞒隐藏真相**（不要写进受限事实的 `knownByRefs`；程序警告但不自动改）。导入时若不在第一场 `cast` 会自动加入并 warning。
- 是否设为「我的角色」：显式 `playerCharacterRef` 优先；否则看 `userCharacterAsPlayer`；再否则跟随用户档案 `autoPlayerCharacter` 开关（默认关）。`mode` 不自动变（用户要代入玩才设 `immersive`）。
- 写含 `{{USER}}` 的剧本前先调 `living_stage_get_persona` 读取 `name / personality / background / address / pronouns / catchphrase / petPeeves / playPreferences / autoPlayerCharacter`；信息不全（尤其缺 `name`）先和用户商量，不要编造名字。缺 `name` 时导入会报错且不写库。
- 校验 / 预览工具可传可选 `personaName`、`autoPlayerCharacter` 预览替换后的结果。

## Opening（顶层 `opening[]`，第一场开场，可选、推荐）

导入时自动写成第一场的第一回合（无状态事件、不改初始状态），玩家进入第一场就能看到并可直接点「编辑正文」修改；不写时玩家可在界面点「AI 写开场」或自己输入第一句。请写既定情境与可回应的钩子，不要替玩家角色发言 / 做决定，不要一次揭底。

| 字段 | 类型 | 必填 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `kind` | `"narration"` \| `"action"` \| `"dialogue"` | 是 | — | 旁白 / 动作或舞台说明 / 对白 |
| `text` | string | 是 | — | 非空，≤2000 字符（每块） |
| `characterRef` | ref | 仅 dialogue | — | 说话人物 ref；必须在第一场 `cast` 中，且不能是 `playerCharacterRef` |

示例：

```json
"opening": [
  { "kind": "narration", "text": "退潮后的旧码头泛着湿冷的铁锈味……" },
  { "kind": "action", "text": "周伯把一只卷了边的信封压在缆桩上。" },
  { "kind": "dialogue", "characterRef": "zhou", "text": "你终于回来了。" }
]
```

- 建议 2–6 块，第一块多用 `narration` 建立时间 / 地点 / 氛围，再让在场角色自然登场或开口。
- 对白角色必须在第一场 `cast` 中；`playerCharacterRef`（我的角色）不得出现在 opening 对白里。
- 与 `intro` 一样不得泄底；只写玩家可见的开场画面。

## Location（`locations[]`）

| 字段 | 类型 | 必填 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `ref` | ref | 是 | — | 地点引用名，集合内唯一 |
| `name` | string | 是 | — | ≤80 字符 |
| `description` | string | 否 | `""` | ≤4000 字符 |
| `exits` | ref[] | 否 | `[]` | 通向哪些地点（必须存在）；≤50 |
| `conditions` | string[] | 否 | `[]` | 地点状况，≤20 条，每条 ≤200 字符 |

## Chapter（`chapters[]`）与 Scene（`chapters[].scenes[]`）

Chapter：

| 字段 | 类型 | 必填 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `ref` | ref | 是 | — | 章引用名，章集合内唯一 |
| `title` | string | 是 | — | ≤80 字符 |
| `goal` | string | 否 | `""` | 本章目标，≤4000 字符 |
| `synopsis` | string | 否 | `""` | 本章梗概（作者侧），≤4000 字符 |
| `background` | string | 否 | `""` | 章幕背景：内置预设 `preset:<id>`（如 `preset:ember`）或图片 data URL（png/jpeg/webp/gif，≤2MB） |
| `scenes` | Scene[] | 是 | — | 至少 1 场，≤20 场 |

Scene：

| 字段 | 类型 | 必填 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `ref` | ref | 是 | — | 场引用名，**所有章共享一个场命名空间**，必须全局唯一 |
| `title` | string | 是 | — | ≤80 字符 |
| `locationRef` | ref | 否 | 第一个地点 | 场次地点，必须存在 |
| `time` | string | 否 | `""` | 时间描述，≤60 字符 |
| `mood` | string | 否 | `""` | 氛围，≤60 字符 |
| `goal` | string | 否 | `""` | 本场要发生 / 达成的可观察目标，≤500 字符 |
| `entryCondition` | string | 否 | `""` | 进入本场的前提，≤500 字符 |
| `exitCondition` | string | 否 | `""` | 本场结束 / 转场的条件，≤500 字符 |
| `cast` | ref[] | 是 | — | 在场人物 ref；**至少 1 位**，必须存在 |
| `ensemble` | string[] | 否 | `[]` | 群像 / 背景人群描述（**不是人物**），≤12 条，每条 ≤60 字符 |
| `background` | string | 否 | `""` | 场头背景：`preset:<id>` 或图片 data URL（png/jpeg/webp/gif，≤2MB） |
| `ambient` | `""` \| `"fog"` \| `"rain"` \| `"drone"` | 否 | `""` | 场次环境音（本地合成；空 = 关） |

## Character（`characters[]`）

| 字段 | 类型 | 必填 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `ref` | ref | 是 | — | 人物引用名，集合内唯一 |
| `name` | string | 是 | — | ≤100 字符 |
| `aliases` | string[] | 否 | `[]` | 别名 / 称呼，≤20 条，每条 ≤100 字符 |
| `tier` | `"lead"` \| `"recurring"` \| `"arc"` \| `"bit"` | 否 | `"recurring"` | 主演 / 常驻 / 章节人物 / 场次人物 |
| `scope` | `"script"` \| `"chapter"` \| `"scene"` | 否 | 按 tier：arc→chapter、bit→scene、其他→script | 人物归属范围 |
| `scopeRef` | ref \| null | 否 | arc→第一章、bit→第一场、script→`null` | 对应章 / 场 ref；`scope=script` 时必须为空 |
| `lifecycle` | `"planned"` \| `"active"` \| `"archived"` | 否 | `"active"` | 归档≠死亡；计划中 / 归档人物仍可存在但不在场 |
| `purpose` | string | 否 | `""` | 叙事功能，≤500 字符 |
| `profile` | object | 否 | `{}` | 自由档案对象，JSON ≤16000 字符；不能含 `__proto__` / `constructor` / `prototype` 键。约定字段：`role`、`description`、`personality`、`speechStyle`、`privateNotes`（作者私记 / 秘密，不主动公开） |
| `relatedThreadRefs` | ref[] | 否 | `[]` | 相关线索 ref，必须存在 |
| `avatar` | string | 否 | `""` | 头像 / 立绘：图片 data URL（png/jpeg/webp/gif，≤2MB）；不支持外链 / SVG |
| `initial` | object | 否 | 见下 | 导入时的初始状态 |

`initial`：

| 字段 | 类型 | 必填 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `aliveStatus` | `"alive"` \| `"injured"` \| `"unconscious"` \| `"dead"` \| `"missing"` | 否 | `"alive"` | 生死 / 意识状态 |
| `locationRef` | ref | 否 | 第一场地点，否则第一个地点 | 初始位置，必须存在 |
| `mood` | string | 否 | `""` | 初始情绪，≤100 字符 |
| `goals` | string[] | 否 | `[]` | 初始目标，≤10 条，每条 ≤200 字符 |
| `conditions` | string[] | 否 | `[]` | 状况 / 伤病 / 标记，≤20 条，每条 ≤200 字符 |
| `inventory` | string[] | 否 | `[]` | 携带物品，≤30 条，每条 ≤200 字符 |
| `relationships` | Relationship[] | 否 | `[]` | ≤30 条；目标不能是自己，且必须存在；同一目标只写一条 |

Relationship：`{ "targetRef": ref, "stance": "ally" | "friendly" | "neutral" | "wary" | "hostile", "trust": -100..100 }`
（`stance` 默认 `neutral`，`trust` 默认 `0`。）

> 人物的初始 `knows`（知道哪些事实）**不在这里写**，由 `facts[].knownByRefs` 统一推导，避免两处不一致。

## Lore（`lore[]`，设定 / 世界书）

| 字段 | 类型 | 必填 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `ref` | ref | 是 | — | 设定引用名，集合内唯一 |
| `title` | string | 是 | — | ≤200 字符 |
| `content` | string | 是 | — | 非空，≤20000 字符 |
| `keys` | string[] | 否 | `[]` | 触发关键词，≤50 条，每条 ≤100 字符 |
| `constant` | boolean | 否 | `false` | 是否每轮常驻注入（否则按关键词检索） |

## Thread（`threads[]`，未结线索）

| 字段 | 类型 | 必填 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `ref` | ref | 是 | — | 线索引用名，集合内唯一 |
| `title` | string | 是 | — | ≤200 字符 |
| `status` | `"open"` \| `"advanced"` \| `"resolved"` \| `"abandoned"` | 否 | `"open"` | 初始状态 |
| `note` | string | 否 | `""` | 线索备注（我的视角下对玩家隐藏），≤4000 字符 |
| `relatedCharacterRefs` | ref[] | 否 | `[]` | 相关人物，必须存在；≤30 |

## Fact（`facts[]`，事实与知识分布）

| 字段 | 类型 | 必填 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `ref` | ref | 是 | — | 事实引用名，集合内唯一 |
| `content` | string | 是 | — | 非空，≤4000 字符 |
| `certainty` | number | 否 | `0.8` | 0–1 |
| `knownByRefs` | ref[] \| null | 否 | `null`（=所有人物） | 初始谁知道这条事实，见下 |

`knownByRefs` 语义：

- **省略或 `null`**：公开事实——所有人物初始都知道（也视为“公开”）。
- **`["charA", "charB"]`**：只有列出的人物初始知道（受限事实 / 秘密）。
- **`[]`**：初始无人知道（隐藏真相；校验会给 warning 但不阻断）。

事实的 `knownByRefs` 必须引用存在的人物。**隐藏真相不要写进 `intro`、公开简介或 `premise`；需要作者记录的背景写进 `profile.privateNotes` 或 `notes`。** 人物私记不会放进演出上下文。

## 常见校验错误与修法

| 错误 | 修法 |
| --- | --- |
| `xxx: 未知字段（允许：…）` | 删除多余字段或按允许列表改名 |
| `ref 不合法` | 用 ASCII slug：字母数字开头，只含字母数字 `_ -`，≤40 字符 |
| `重复的…ref` | 每个集合内 ref 唯一；章 / 场 ref 在整个草案内唯一 |
| `引用了不存在的地点/人物/线索/场/章` | 检查拼写；先确保被引用对象已在对应数组里 |
| `至少需要 1 位在场人物` | 每个 scene 的 `cast` 至少填 1 个人物 ref |
| `沉浸剧本（mode=immersive）必须设置 playerCharacterRef` | 加 `playerCharacterRef`，或改 `mode: "director"` |
| `我的角色必须在第一场 cast 中` | 把 `playerCharacterRef` 对应 ref 加进第一场 `cast` |
| `scope=script 时 scopeRef 必须为空` | 删掉 script 级人物的 `scopeRef`，或改 scope |
| `不能把关系目标设为本人` | 关系只能指向其他人物 |
| `包含不安全的键` | `profile` 里删掉 `__proto__` / `constructor` / `prototype` |
| `cover / avatar / background: 需为 … base64 data URL` | 只接受 png/jpeg/webp/gif 的 data URL（不支持 http 外链 / SVG / 本地路径）；背景可用 `preset:<id>` |
| `图片过大（解码后最多 2MB）` | 缩小 / 压缩图片后重新 base64；单张 ≤2MB，草案 JSON 含图片后总请求体 ≤32MB |
| `ambient: 不在允许范围` | 只能是 `""` / `"fog"` / `"rain"` / `"drone"` |
| `opening[i].characterRef 引用了不存在的人物` / `对白角色必须在第一场 cast 中` | 把该人物 ref 加进第一场 `cast`，或改用第一场在场人物 |
| `开场对白不能替我的角色发言` | 删掉 `playerCharacterRef` 的 opening 对白，只写旁白 / 动作 / 其他 NPC 对白 |
| `opening[i].kind 只能是 narration / dialogue / action` | 检查 `kind` 拼写；对白块必须带 `characterRef` 与 `text` |

## 更新与删除已有导入剧本

- `living_stage_update_imported_script` / CLI `update <scriptId> <draft.json> --confirm`：用新草案**整体替换**一个由 Authoring Draft 导入的剧本（同 `ref` 的实体保留原内部 id，新 ref 新建，草案里省略的实体被移除；保留 `importedAt`，写 `updatedAt` 与 `refs` 映射）。仅允许尚无**真实游玩回合** / 事件 / 额外分支的剧本；作者开场回合会随新草案重建，不算真实回合（可用 `living_stage_get_script` 的 `canUpdateImportedScript` 判断）；否则返回 409，请用新 `draftId` 导入新剧本。
- `living_stage_delete_imported_script` / CLI `delete <scriptId> --confirm`：删除一个由 Authoring Draft 导入的剧本及其全部数据（不可恢复）；非 Authoring 导入的剧本返回 400，由用户在幕间界面删除。
- 两者都必须先向用户说明并获得明确同意，再传 `confirm: true`（CLI 加 `--confirm`）；未确认时不会发请求 / 不执行。

## 明确不包含

- 不写回合、事件、分支、摘要、心声、状态变更历史（导入后由幕间产生）。
- 不读取本地图片文件或 http 外链；图片资产只接受内嵌 base64 data URL（≤2MB）或内置背景预设 `preset:<id>`。
- 不支持工坊的 `seed` / `hidden.revealPlan` / `ending` 字段；需要隐藏真相用 `facts[].knownByRefs`、`profile.privateNotes` 与 `notes` 表达。
- 更新不支持增量 patch / 保留用户对初始实体的后续编辑器改动：更新会按新草案整体重建内容（仅无真实游玩回合 / 事件 / 额外分支时可更新；作者开场会重建）；已有真实演出的剧本请用新 `draftId` 导入新版本，再在幕间界面里取舍。

## 最小可用例子

```json
{
  "version": 1,
  "draftId": "minimal-room-1",
  "title": "雨夜来客",
  "premise": "暴雨困住客栈，敲门的人没有影子。",
  "mode": "director",
  "locations": [{ "ref": "inn", "name": "山间客栈", "description": "只剩一盏油灯还亮着。" }],
  "characters": [
    { "ref": "owner", "name": "掌柜", "tier": "lead", "profile": { "role": "客栈掌柜", "privateNotes": "掌柜知道门外的人是谁。" },
      "initial": { "mood": "不安", "goals": ["撑到天亮"], "inventory": ["油灯"] } },
    { "ref": "guest", "name": "戴斗笠的客人", "tier": "recurring", "profile": { "role": "不速之客" },
      "initial": { "mood": "沉默", "goals": ["借宿一晚"] } }
  ],
  "chapters": [
    { "ref": "ch1", "title": "第一章 · 雨夜", "goal": "弄清来客的来历。", "scenes": [
      { "ref": "s1", "title": "敲门声", "locationRef": "inn", "time": "深夜", "mood": "潮湿、不安",
        "goal": "掌柜开门迎进来客，并发现对方没有影子。", "entryCondition": "雨夜，客栈里只有掌柜一人。", "exitCondition": "来客入座，油灯忽明忽暗。",
        "cast": ["owner", "guest"], "ensemble": ["门外的风雨"] }
    ] }
  ],
  "lore": [{ "ref": "lore-road", "title": "山路", "content": "这条山路入夜后常有人迷路。", "keys": ["山路", "雨夜"], "constant": false }],
  "threads": [{ "ref": "shadow", "title": "没有影子的来客", "status": "open", "note": "油灯下能看到所有人的影子，除了来客。", "relatedCharacterRefs": ["owner", "guest"] }],
  "facts": [
    { "ref": "f-rain", "content": "暴雨已经下了三天，山路被冲断了。", "certainty": 0.95 },
    { "ref": "f-noshadow", "content": "来客在油灯下没有影子。", "certainty": 0.85, "knownByRefs": ["owner"] },
    { "ref": "f-truth", "content": "来客三年前死在这条山路上，每年雨夜回来找一盏灯。", "certainty": 0.7, "knownByRefs": [] }
  ]
}
```
