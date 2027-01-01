// 精简 schema 指南（无 Skill 文件的 MCP 客户端也能从工具获得）；完整说明见 docs/AUTHORING.md 与 skills/living-stage-author/references/。
import { AUTHORING_SKILL_VERSION } from "./version.ts";
export const AUTHORING_GUIDE = `# 幕间 Authoring Draft v1（写给外部 Agent · Skill v${AUTHORING_SKILL_VERSION}）

把一个 JSON 对象交给 living_stage_validate_draft 校验，通过后交给 living_stage_import_draft 直接导入为幕间新剧本。
不要生成内部 id、回合、事件或状态变更历史——这些由幕间在导入时生成（唯一例外：顶层 opening 可选数组用来写第一场开场，导入时自动落为第一回合，无状态事件）。所有引用用你自定的 ref（字母数字开头，可含 _ -，≤40 字符）。

## 顶层字段
- version: 1（必填）
- draftId: 稳定唯一 ID（必填，字母数字开头，可含 . _ : -；重复导入同一 draftId 返回已有剧本，不会重复创建）
- title, premise: 必填；intro: Markdown 公开介绍；mode: "director"（默认）| "immersive"
- playerCharacterRef: 我的角色 ref（沉浸剧本必填；必须在第一场 cast 中）
- userCharacterAsPlayer: 可选布尔值。剧本里有人物名字恰为 {{USER}} 时，本次是否把 ta 设为我的角色：true 是 / false 否 / 省略则跟随用户档案（persona）的默认开关（默认关）。显式 playerCharacterRef 优先。
- tags[], style, narratorTone, rules[], notes（作者笔记）
- opening[]（可选，推荐）：第一场开场舞台块，按顺序 1–12 块，每块 kind + text（≤2000 字）：
  - {"kind":"narration","text":"旁白"}
  - {"kind":"action","text":"舞台说明 / 动作"}
  - {"kind":"dialogue","characterRef":"人物 ref","text":"对白"}（角色必须在第一场 cast 中，且不能是 playerCharacterRef）
  - 开场是既定情境与钩子：2–6 块即可，不要替玩家 / 我的角色说话或做决定，不要一次揭底；导入后玩家可以编辑正文或继续输入。没有 opening 时玩家可在界面点「AI 写开场」或自己写第一句。

## locations[]
- ref(必填), name(必填), description, exits[地点 ref], conditions[]
- 至少 1 个；场次和人物默认位置都在 locations 内。

## chapters[]（至少 1 章，每章至少 1 场）
- ref, title(必填), goal, synopsis
- scenes[]: ref, title(必填), locationRef（缺省为第一个地点）, time, mood, goal, entryCondition, exitCondition,
  cast[人物 ref，必填且至少 1 位], ensemble[群像描述字符串]

## characters[]（至少 1 位）
- ref, name(必填), aliases[], tier: lead|recurring|arc|bit（默认 recurring）, scope: script|chapter|scene（默认按 tier）,
  scopeRef（arc/bit 缺省为第一章/第一场）, lifecycle: planned|active|archived（默认 active）,
  purpose, profile{role, description, personality, speechStyle, privateNotes, …自由对象},
  relatedThreadRefs[线索 ref]
- initial{ aliveStatus: alive|injured|unconscious|dead|missing（默认 alive）, locationRef（缺省第一场地点）, mood,
  goals[], conditions[], inventory[], relationships[{ targetRef, stance: ally|friendly|neutral|wary|hostile, trust: -100..100 }] }

## lore[]（设定 / 世界书，按关键词或常驻注入）
- ref, title, content, keys[], constant(boolean)

## threads[]（未结线索）
- ref, title, status: open|advanced|resolved|abandoned, note, relatedCharacterRefs[]

## facts[]（事实与知识分布）
- ref, content, certainty: 0..1（默认 0.8）, knownByRefs:
  - 省略或 null = 所有人物初始都知道（公开事实）
  - ["角色 ref", …] = 只有列出的人物初始知道
  - [] = 初始无人知道（隐藏真相，等待演出中发现）
- 各人物初始 knows 由 facts.knownByRefs 自动推导，不要手写。
- 隐藏真相不要写进 intro / 公开简介；人物私密档案可放 profile.privateNotes（仅作者侧可见）。

- 可选图片资产（均只接受内嵌 base64 data URL，png/jpeg/webp/gif，解码后 ≤2MB；不接受外链 / SVG / 本地路径）：
  - 顶层 cover：首页封面
  - characters[].avatar：人物头像 / 立绘
  - chapters[].background：章幕背景（preset:<id> 或 data URL）
  - scenes[].background：场头背景（preset:<id> 或 data URL）；scenes[].ambient："" | fog | rain | drone

## {{USER}} 占位符与人物预设（推荐）
用户在想法里写了 {{USER}}，或说「有一个 {{USER}} 的角色」时：
1. 先调用 living_stage_get_persona 读取用户档案（人物预设：name / personality / background / address / pronouns / catchphrase / petPeeves / playPreferences / autoPlayerCharacter）。返回的 missingFields 标出缺失字段；信息不全时先和用户商量（缺 name 必须问名字或请用户到幕间「设置 → 用户档案」填写，不要编造替代名；缺 personality / background 时问用户性格、背景、说话方式，用户不补充再用合理默认并说明）。
2. 草案里人物 name 直接写 "{{USER}}"（文本里也可写 {{USER}}）：导入 / 更新时会用用户档案中的名字替换（大小写不敏感、容忍空白），之后不再随档案改名自动更新。不要写在 ref / draftId / 字段名里（会被校验拒绝）。替换后名字最多 20 字符，且不能与其他人物重名。
3. 这个 {{USER}} 人物是主要人物（建议 tier: "lead"），其 profile.personality / speechStyle / description 参考用户档案（personality / address / pronouns / catchphrase / background / playPreferences）；**对 ta 隐瞒隐藏真相**：不要把它写进任何受限事实的 knownByRefs，不要在 intro / 公开简介 / 开场泄底；程序会给 warning 提醒但不静默改动。
4. 是否设为「我的角色」交给用户：先看用户档案 autoPlayerCharacter 开关（默认关）并/或直接问用户「要把 {{USER}} 设为你的角色吗？」。用户要 → 草案显式写 playerCharacterRef（指向该人物 ref）；用户不要 → 写 userCharacterAsPlayer: false（会覆盖全局开关）；没表态则省略，导入时按全局开关。mode 不自动改：用户要代入玩（沉浸剧本）时再设 mode: "immersive" 并确保 playerCharacterRef 在第一场 cast。名字为 {{USER}} 的人物不在第一场 cast 时导入会自动加入并 warning。
5. 校验 / 预览时可用 living_stage_validate_draft / living_stage_preview_draft 的可选参数 personaName（与 autoPlayerCharacter）看到替换后的名字与我的角色效果；实际替换在 living_stage_import_draft / update 时按当时档案执行。缺 persona.name 时导入会直接报错、不写库。

## 校验规则（常见错误）
- 未知字段会被拒绝（拼写错误直接报错）；引用必须存在且 ref 各自命名空间内唯一。
- 每个场次 cast 至少 1 人；所有地点 / 人物 / 线索 / 事实引用必须可解析。
- 沉浸剧本必须有 playerCharacterRef，且该角色必须在第一场 cast 中。
- 图片资产 data URL 不合法 / 超过 2MB 会直接报错；草案 JSON 含图片后请求体上限 32MB。
- opening 的 dialogue.characterRef 必须存在且在第一场 cast 中，不能是 playerCharacterRef；不合法的开场块会被直接拒绝。
- 建议先用 living_stage_validate_draft 看 errors / warnings 与 preview（preview 会显示开场），修完再导入。
- 更新已有导入剧本（living_stage_update_imported_script）与删除导入剧本（living_stage_delete_imported_script）是破坏性操作：必须先把影响告诉用户、获得明确同意后传 confirm: true；仅能操作由 Authoring Draft 导入且尚无**真实游玩回合** / 事件 / 额外分支的剧本。opening 生成的作者开场回合会自动随新草案重建，不算真实游玩回合，不会阻塞更新；用 living_stage_get_script 的 canUpdateImportedScript / realTurnsCount / authoredOpeningTurns / eventsCount / branchesCount 判断。
推荐内容尺度：1–3 章、每章 2–4 场、3–6 位人物、2–4 个地点、4–8 条事实（至少 1 条受限事实）、2–4 条线索，并为第一场写 2–6 块 opening 开场。
`;
