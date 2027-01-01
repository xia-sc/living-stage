# CHANGELOG

> 每个 bug / 审计修复在顶部记一条（现象 → 根因 → 修法）。1.0 之前允许破坏性变更。

## 2027-01-01 · `{{USER}}` 占位符扩展到 Authoring Draft / .lspkg；人物预设新增性格 / 背景 / 默认我的角色开关

- **需求**：导入的剧本包与通过 MCP / skill 写的 Authoring Draft 中出现 `{{USER}}` 时用人物预设（用户档案 persona）的名字替换；新增 MCP 工具返回人物预设信息；`{{USER}}` 人物默认是主要人物（对 ta 隐瞒隐藏真相），是否设为「我的角色」由用户决定；信息不全时 Agent 与用户商量。
- **人物预设**：`UserPersona` 新增 `personality` / `background`（各 300 字）与 `autoPlayerCharacter`（默认关；`PUT /api/settings/persona` 非布尔返回 400）；上下文注入包含新字段，且已设置我的角色时改为「玩家扮演的角色是 X + 玩家本人偏好」，不再用档案名覆盖角色名；设置弹层新增字段与开关（i18n-en 同步）；`.lspkg` 的 `persona.json` 读写新字段。
- **共享解析**：新增 `packages/engine/src/user-placeholder.ts`（`USER_NAME_MAX = 20`、`{{USER}}` 大小写/空白容忍、深度替换与克隆）；工坊、Authoring、剧本包共用。
- **Authoring Draft / MCP**：草案顶层新增 `userCharacterAsPlayer`（true / false / null 跟随 persona 开关）；`prepareAuthoringDraftUser` 在校验前替换文本与人物名，`ref` / `draftId` / 字段名不替换并校验拒绝；名字恰为 `{{USER}}` 的人物至多一位、替换后 ≤20 字且不可重名；导入自动加入第一场 cast 并 warning，初始知道受限事实仅 warning；我的角色优先级「显式 playerCharacterRef > userCharacterAsPlayer > persona 开关（默认关）」，`mode` 不自动变；缺 `persona.name` 阻断（422）不写库；导入 / 更新结果带 `userPlaceholder` 摘要；HTTP `/api/authoring/validate` 按当前 persona 预览。
- **MCP / Skill**：新增只读工具 `living_stage_get_persona`（返回全部字段 + `configured / hasName / missingFields`）；`validate_draft` / `preview_draft` 支持可选 `personaName` / `autoPlayerCharacter`；`import_draft` 本地预检遇到含占位符草案时交由服务端校验；guide、SKILL.md、references/authoring-draft.md、craft.md、docs/AUTHORING.md 更新，Skill 版本升至 **1.2.0**（`AUTHORING_SKILL_VERSION` 同步）并记录 CHANGELOG / 迁移说明。
- **.lspkg**：导入时检测整包 `{{USER}}` 并用名字替换（方案 A：包内 `persona.json` 名字优先，否则本机 persona；缺名字阻断）；全包 JSON 文本（设定 / 人物 / 回合 / 事件 / 摘要 / 状态 / 作者笔记）一致替换；无 `playerCharacterId` 且开关开时默认绑定 `{{USER}}` 人物；重名 / 多个 `{{USER}}` 人物报错；返回 `userPlaceholder` 摘要，前端 toast 显示替换名字。
- **测试**：新增 `tests/user-placeholder.test.mts`（共享解析 / persona 新字段与上下文去冲突 / Authoring 预处理与优先级 / .lspkg 全量替换与 persona 优先级与重名 / HTTP 导入更新与 MCP get_persona）；MCP 工具数 9 → 10；`npm test`（217 通过）/ `typecheck` / `build:web` 通过。

## 2027-01-01 · 上下文预算扩档：预设到 128k，自定义上限 100 万，压缩窗口同步放大

- `MAX_CONTEXT_BUDGET` 64,000 → 1,000,000；`CONTEXT_BUDGET_PRESETS` 更新为 3500 / 8000 / 16000 / 32000 / 64000 / 128000（默认仍 3500）。
- 设置 → 模型与网关 → 上下文预算：档位新增「加长上下文（32000）」「超长上下文（64000）」「128k 上下文（128000）」；自定义输入范围 1500–1000000；选择超过 64,000 token 时显示费用 / 首字延迟 / 模型窗口警告。i18n-en 同步。
- 自动压缩窗口随预算放大上限从 keep 48 / limit 72 提升到 keep 200 / limit 300（默认 3500 与 8000 / 16000 档位阈值不变），避免大预算被旧上限截断。
- `tests/context-budget.test.mts` 覆盖新档位分项缩放、100 万上限保存与校验；`typecheck` / `npm test`（213 通过）/ `build:web` 通过。

## 2027-01-01 · 被模型档位使用的供应商不可删除

- `SettingsModal.removeProvider` 新增占用检查：主演出 / 场记 / 剧情摘要 / 建议与评审 / 工坊任一档位选中该供应商且模型非空时拒绝删除并 toast；对应供应商卡片「删除」按钮禁用并显示「使用中」及提示（需先把模型档位切换到其他供应商）。默认供应商仍不显示删除按钮。
- `tests/provider-card.test.mts` 增补断言；`build:web` 已更新。

## 2027-01-01 · 设置保存成功不再关闭弹层，只弹出成功提示

- 设置弹层「模型与网关」的保存成功后移除 `onClose()`，弹层保持打开，底部弹出「模型配置已保存到本机」toast（popover 显示在原生 dialog 之上）；用户可继续编辑或手动关闭。用户档案页的「保存用户档案」同样保存后不关闭弹层，弹出「用户档案已保存…」提示。
- `tests/provider-card.test.mts` 增补保存行为断言；`build:web` 已更新。

## 2027-01-01 · 新增供应商改为统一入口：选择协议 + 选择启用模型

- 不再用「新增供应商 / 新增 Responses / 新增 Anthropic / 新增 Gemini」四个按协议预定的按钮直接创建。
- 设置 → 模型与网关只有一个「新增供应商」入口，展开创建表单：名称（可留空自动命名）、协议（OpenAI 兼容 / OpenAI Responses / Anthropic / Gemini，切换时联动默认网关地址）、网关地址、API 密钥、启用模型。
- 启用模型：可「测试连接并获取模型」（使用临时 providerId 避免误用其他供应商密钥），模型以可勾选标签展示（首次获取默认全选），也可手动添加模型名；供应商卡片同样提供“启用模型”勾选区、手动添加与已选计数，测试新模型后不再覆盖已有勾选。
- 模型档位下拉优先使用所选供应商的启用模型（defaultModels）；未启用任何模型时回退到测试连接结果 / 当前任务模型 / 手动输入。
- 修正 `/api/settings/model/test` 协议白名单遗漏 `openai-responses`，创建表单与供应商卡片测试连接都可选择该协议。
- i18n-en 同步；新增 `tests/provider-card.test.mts` 供应商创建断言；`typecheck` / `npm test`（213 通过）/ `build:web` 通过。

## 2027-01-01 · 供应商卡片不再重复显示相同的 id / protocol

- 现象：设置弹层默认供应商卡片头部出现两个相同的 `openai-compatible`。
- 根因：卡片同时渲染 `<code>{p.id}</code>` 与 `<code>{p.protocol}</code>`；默认供应商 id 恰好等于 protocol（`openai-compatible`），自定义供应商两者不同则分别有意义。
- 修法：仅在 `p.protocol !== p.id` 时渲染协议 badge，相同则只显示一个；新增 `tests/provider-card.test.mts`；`build:web` 已更新。

## 2027-01-01 · 点击遮罩不再关闭对话框 / 抽屉，避免误触

- 现象：所有对话框（设置、重新生成、分支回放、重新开始确认、工坊弹层等）与右侧抽屉（状态变化 / 上下文检查器 / 事件日志）在点击背后遮罩时会直接关闭，容易误触丢输入。
- 修法：移除 App `Modal`、manage `Dlg` 与自定义 `.ws-overlay`（重新开始确认）的点击遮罩关闭逻辑；`onScrimClick` 在抽屉打开时不再关闭抽屉；原生 `<dialog>` 的 Esc（`onCancel`）与各弹层关闭按钮保持可用，手机导航/窄屏右栏遮罩行为不变。工坊弹层原本就无遮罩点击关闭，保持不动。新增 `tests/dialog-backdrop.test.mts`；`build:web` 已更新。

## 2027-01-01 · 「重新生成上回合」弹窗支持多段输入

- 重新生成弹窗的单段输入框右侧新增 **＋ 加一段**：点击后把当前输入 / 说者转为第一段，并自动补一个「动作 / 环境」段；之后与导演台一致支持段类型选择（在场角色 / 我、动作 / 环境、旁白、导演指令）、增删段、上下移动与「切回单段」。
- 原回合已是多段输入时，弹窗直接以多段模式打开并保留分段；提交时把清理后的 `parts` 传给 `POST /turns/:id/retry`，一次重新生成仍只产生一个回合。切回单段后按首段类型恢复说者并将各段文本按行合并。
- 复用导演台 `.seg-row` / `.seg-kind` / `.seg-text` 样式（`.seg-text` 提升为通用样式）；弹窗增加 `.regen-head` / `.regen-modal-foot` 布局与窄屏适配；i18n-en 同步；`tests/multi-input.test.mts` 增补回归；`build:web` 已更新。

## 2027-01-01 · 新增 OpenAI Responses API 协议（openai-responses）

- 新增 `providers/responses.ts` 驱动：`POST /responses`（JSON + SSE 流式）与 `GET /models`；system/developer 消息合并为 `instructions`，其余走 `input`；`max_tokens` → `max_output_tokens`；`reasoning` → `reasoning.effort`（启用时省略 temperature）；JSON 模式 → `text.format:{type:"json_object"}`；只取 message 的 `output_text`（reasoning 项不进正文）；usage 解析 `input_tokens_details.cached_tokens` / `output_tokens_details.reasoning_tokens`。
- 协议与设置：`ProviderProtocol` 新增 `openai-responses`，环境变量 `OPENAI_RESPONSES_BASE_URL` / `OPENAI_RESPONSES_API_KEY`（默认 `https://api.openai.com/v1`）；registry / 多供应商路由 / 连接测试 / `reasoningMode` / `jsonMode` 通用支持；设置弹层新增「新增 Responses 供应商」按钮；i18n / glossary / README / README.en 同步。
- 测试：新增 `tests/provider-responses.test.mts`；`typecheck` / `npm test`（209 项）/ `build:web` 通过。

## 2027-01-01 · reasoning / thinking 参数按供应商协议映射

- 共享 `reasoning`（low / medium / high）不再只对 OpenAI 兼容生效：Anthropic 映射 `thinking: { type: "enabled", budget_tokens }`（1024 / 4096 / 8192；启用时省略 temperature，`max_tokens` 至少为 `budget_tokens + 1024`）；Gemini 映射 `generationConfig.thinkingConfig`（`thinkingBudget` 1024 / 4096 / 16384；`gemini-3*` 用 `thinkingLevel`，`includeThoughts: false`）；OpenAI 兼容继续 `reasoning_effort`。
- 供应商设置新增 `reasoningMode?: "auto" | "off"`（默认 auto 不写入存储；off 时不发送任何 reasoning / thinking 字段），设置弹层供应商卡片新增「发送推理参数」复选框；`TokenUsage.reasoningTokens` 解析 OpenAI `completion_tokens_details.reasoning_tokens` 与 Gemini `thoughtsTokenCount` 并进入用量合并与 `llm_call` 日志（日志只记档位与数值，不记推理文本）。
- 文案与文档：设置里「推理强度（reasoning_effort）」改为「推理强度（按协议映射）」并更新 help，同步 `i18n-en.ts`、`docs/i18n-glossary.md`、README / README.en；新增 `tests/provider-reasoning.test.mts`；`typecheck` / `npm test`（207 项）/ `build:web` 通过。

## 2027-01-01 · 设置面板的主题 / 连接方式按钮不再被拉宽

- 现象：设置 → 界面与舞台 → 主题里的「纸页」按钮被拉得很宽，「夜幕」却很窄；外部 Agent 的连接方式两按钮同样错位。
- 根因：后加的舞台多段输入样式用同一类名 `.seg-row` 定义了 `display: grid` 三列网格（`138px minmax(0,1fr) auto`），覆盖了原先按钮组 `.seg-row` 的 flex 布局，按钮成为网格子项被按列宽拉伸。
- 修法：把多段输入行（带 `data-group`）的 grid / 移动端规则限定为 `.seg-row[data-group]`，按钮组 `.seg-row` 恢复 content 宽度 flex 排布；`build:web` 已更新。

## 2026-12-31 · 状态校验失败显示原因 + 场记可召回非在场已有角色（recallCharacter）

- 现象：`剑冢待嫁` 第 10 回合（导演指令「石门开启掌门入场」）状态校验未通过，界面只显示「状态校验未通过」看不到原因；原因是场记试图新建名为「玄尘」的场次人物，而已有角色「玄尘真人」的别名包含「玄尘」→ `duplicate-character: 人物名或别名已存在：玄尘`。当时掌门未在本场 cast 中，场记又没权限把已有角色召回入场。
- 修法：回合失败（非 replaced 的 state-rejected / stage-failed / scribe-failed）在回合元信息下显示失败原因列表（读取 `stateResult.errors[].message` 与 `stateResult.error`）。
- 新 op `recallCharacter { characterId, locationId? }`：允许模型场记在正文明确出现非在场已有角色入场/现身时召回 ta（已在本场或已死亡拒绝）；引擎自动把缺省 `locationId` 补为当前场次地点，并在成功事务内把角色加入场次 cast、`lifecycle` 置为 `active`，状态事件记录位置移动；该 op 不可撤销（与 introduceCharacter / addLocation 同类）。recomputeTurnState / 场记提示词同步支持。
- 场记提示词：非在场已有角色附带名字、别名与 lifecycle 信息（引擎传入 `characterInfo`），并明确「必须用已有 id 召回、绝不能另造 introduceCharacter」，避免别名误判为新人物；非在场已有角色仍不可做普通状态操作。`tests/scribe-recall.test.mts`；`build:web` / `typecheck` / `npm test` 通过。

## 2026-12-31 · 顶栏红色「重新开始」+ 二次确认「确认清空」双击生效

- 顶栏「导演视角」旁新增红色 **重新开始** 按钮；点击打开二次确认弹层，说明将清空本剧本全部上下文与游玩进度并把状态恢复到初始，操作不可撤销。
- 二次确认弹层的 **确认清空** 绑定 `onDoubleClick`，单击不触发清空；文案明确「需双击『确认清空』才会生效」。
- 后端新增 `POST /api/scripts/:id/reset`（`Repo.resetScriptProgress`，走脚本锁）：删除全部回合、事件、摘要、心声、导演草案与额外分支（保留主线）；状态快照重置为 `seq 0` 初始投影；章 / 场进度与摘要恢复初始；删除游玩中引入的角色并清理场次 cast；保留章、场、人物、地点、设定、线索、事实等静态资料；重建 FTS。`scripts` 中 `playerCharacterId` 若指向被删角色会清除。
- 前端 `confirmRestart`：中止在途回合 / 自动演出 / 请求，清理本地输入、多段输入、未读红点、折叠旧版本、撤销缓存与抽屉状态，切回主线首个场次并重载快照；新增 `tests/restart.test.mts`；i18n-en 同步；`build:web` 已更新。

## 2026-12-31 · 已重新生成的旧版本回合折叠 + 「重新生成」文案补「新」

- 现象：被标记为 replaced 的旧回合仍完整展示输入与正文，和有效回合混在一起，容易被误认为也进入了上下文。
- 修法：`status === "replaced"` 的回合默认折叠成一行元信息（`Turn · 说者 · 时间 · 已重新生成（旧版本） · 不进入上下文 · 展开旧版本`），点击展开 / 收起查看旧正文与输入；折叠时隐藏编辑正文与备选入口，展开后恢复。展开状态只存在本地 UI 状态，不影响上下文。
- 文案：界面 `重生成` 统一为 `重新生成`（「重新生成上回合」「已重新生成（旧版本）」「已重新生成上回合并重算状态」「重新生成章末回顾」等），同步 `i18n-en` 与 `docs/i18n-glossary.md`；新增 `tests/replaced-collapse.test.mts`；`build:web` 已更新。

## 2026-12-31 · 多段输入：一个回合内同时写角色 / 动作环境 / 旁白 / 导演指令

- 导演台新增「＋ 加一段」：单段输入可切到多段模式，每段选择身份（我 / 在场角色、动作 / 环境、旁白、导演指令），支持增删、上下移动，Ctrl + Enter 或发送按钮把整组段合并为 **1 个回合**（一次主演出、一次场记校验、一份状态变化）；「切回单段」保留原单段输入。单段模式 / 心声 / 快捷指令 / 行动建议行为不变。
- `TurnInputPart { kind: character | action | narration | director; characterId?; text }`：`POST /turns` 与 `/turns/:id/retry` 接受 `parts`（1–20 段、非空、字符角色必须在剧本内、总长 ≤20000，非法整批 400）；旧 `speaker + input` 路径兼容保留。回合存入 `turns.input_parts_json`（schema v9），`speaker` 多段时为 `multi`，`input` 为各段正文拼接。
- 提示词按段标注：玩家角色段启用第二人称与禁止 AI 替 ta 发话，其他角色段标角色名；动作 / 环境与旁白段要求视为已写定场景信息并续写；导演指令段只做指导、不原样入正文。严格知识模式 / swipe 备选 / 重生成 / 摘要 / 冒险书导出 / 行动建议 / `.lspkg` 往返保留多段输入。
- 前端：多段回合按段着色展示（角色金 / 动作青 / 旁白紫 / 导演蓝），重生成弹层可编辑分段；新增 `tests/multi-input.test.mts`；i18n-en 同步；`build:web` 已更新。

## 2026-12-31 · 状态变化面板不再每轮自动弹出：关闭时回合按钮红点提示，展开时自动刷新

- 现象：每轮结束只要有状态变化，右侧「本轮状态变化」抽屉就自动弹出，遮挡舞台并打断操作。
- 根因：回合完成回调在 `n > 0` 时无条件 `setDrawer({ kind: "diff", ... })`。
- 修法：抽出 `handleTurnDiff`：若 diff 抽屉当前已展开，则自动切换到新回合（无可见变化时也刷新为空列表）；若关闭，只在有新变化的回合「状态变化 · n」按钮右上角显示小红点（`.turn-diff.unread::after`，`--danger` 色）。点击该按钮才打开抽屉并清除红点；切剧本 / 场景 / 分支 / 回首页时清除未读。重生成完成沿用同一逻辑。新增 `tests/diff-unread.test.mts`；`build:web` 已更新。

## 2026-12-31 · 角色扮演消息右对齐聊天气泡 + 舞台字号放大

- 回合中由用户扮演角色发出的输入（`speaker` 非 director / narrator）改为右侧聊天气泡（`.input-line.user-msg`：右对齐、金色右边框、圆角气泡、显示「我 · 角色名」、独立大号字体）；LLM 输出保留左侧原样式，导演 / 旁白输入保持左侧原样式。
- 整体舞台字号放大：旁白 18→19.5px、对白 17.5→19.5px、动作说明 14→15.5px、输入行 12.5→15.5px（用户气泡 17.5px）、角色名 12→13px、回合元信息 10.5→11.5px；移动端对应字号与头像尺寸同步放大（旁白 18px / 对白 18px / 输入 15px）。
- `build:web` 已更新。

## 2026-12-31 · 行动建议外框对齐两栏；单剧本开关移到注入上限左侧

- 行动建议区域新增 `.turn-suggest-wrap`（与 composer-wrap 相同的左右 clamp 内边距）+ `.turn-suggest` max-width 800 / 居中，不再贴住左右两栏；窄屏同步 10px 内边距。
- 移除建议卡片右上角「关闭本剧行动建议」按钮；在底部 `.composer-hint` 的「注入上限」左侧新增「本剧行动建议」开关（`role=switch` 小滑杆，开启 / 关闭都调用 PATCH `suggestionsEnabled`，保存后刷新快照并 toast）；i18n / glossary 同步。

## 2026-12-31 · 项目内所有下拉列表统一为自定义 SelectCombo

- 新增 `packages/web/src/select-combo.tsx`（与模型下拉同款外观：圆角输入框 + 展开面板 + 选中勾选；支持受控 / defaultValue、隐藏 input name、id 关联 label、键盘方向键 / Enter / Space / Esc / Tab、点击外部关闭、禁用项、sm 尺寸）。
- 全项目 33 处原生 `<select>` 全部替换：设置（任务供应商 / 工坊供应商 / reasoning / 上下文预算 / 界面语言）、自动演出最大回合、新增人物层级、重生成说者、回合块类型与角色、剧本类型与我的角色、角色卡导出格式、章 / 场背景预设、场景所属章 / 地点、环境音、新场次所属章、线索状态、动态导演草案所属章 / 地点、工坊全部草稿字段与生成模型；新增上下文尺寸样式保持原布局。
- `build:web`、`typecheck`、`npm test` 通过。

## 2026-12-31 · 行动建议卡片内「关闭」改为只关闭本剧本

- 行动建议区域的「关闭行动建议」链接改为调用 `PATCH /api/scripts/:id { suggestionsEnabled: false }`，只关闭当前剧本（全局开关仍在 设置 → 界面与舞台）；按钮文案改为「关闭本剧行动建议」并提示重新开启入口；i18n / glossary 同步。

## 2026-12-31 · 单剧本行动建议开关

- `ScriptMeta.suggestionsEnabled?: boolean`（缺省 / true = 开启；false = 本剧本关闭）；`PATCH /api/scripts/:id` 接受布尔值校验（非布尔 400），`Repo.updateScriptMeta` 落库，`.lspkg` 导出 / 导入往返保留（`SCRIPT_FIELDS`）。
- 前端「编辑剧本资料 → 剧本信息」新增「启用本剧行动建议」复选框与说明；`canSuggest` 与回合结束后自动请求行动建议均同时检查单剧本开关与全局设置；历史数据 / 已有回合不受影响。
- 全局「行动建议」帮助补充单剧本关闭入口；i18n / glossary 同步；新增 `tests/script-suggestions-toggle.test.mts`；`build:web` 已更新。

## 2026-12-31 · 拆分「剧情摘要 / 建议与评审」档位；优化行动建议列表排版

- **任务路由**：新增 `assist` 档位（界面「建议与评审」），承担行动建议、收尾建议、导演草案、评审（`LlmTask = stage | scribe | summary | assist | workshop`）；`summary` 档位只负责场末 / 章末摘要与前情压缩；工坊未指定仍跟随 summary；旧设置缺少 `assist` 时自动回退到 summary 并在保存后落库；`multiProviderAdapter` / `openAIAdapter` / `settings.ts` / 前端设置状态与保存均支持 `assist`；补充多供应商路由测试。
- **设置界面**：模型档位新增「建议与评审」行；「摘要」改称「剧情摘要」并更新副标题与说明文案；帮助文案说明两档分工；`i18n-en` / `docs/i18n-glossary.md` / README / README.en 同步。
- **行动建议列表**：去掉 `max-height` 裁切与滚动条；每条改为编号圆标 + 卡片式选项（更大的内边距、圆角、悬停微抬升）+ 与选项垂直居中的 34px「发送」按钮；代价前加金色菱形标记；窄屏自适应（隐藏编号、按钮拉伸）；i18n 不新增可见文案。
- 验证：`npm test` 193 项通过，`typecheck`、`build:web` 通过。

## 2026-12-31 · 设置模型选择改为自定义下拉并说明摘要档位

- 现象：原生 `<datalist>` 下拉外观不可控、打开时只显示匹配项且与工坊输入重叠 → 修法：新增 `ModelCombo` 自定义 combobox（点击/聚焦显示全部候选，输入即时过滤并支持任意自定义模型名，方向键 / Enter / Esc / 点击外部关闭，选中高亮 + 勾选图标，主题适配样式）；主演出 / 场记 / 摘要 / 工坊模型全部替换；连接测试成功后把返回的模型列表并入候选并写入表单 `defaultModels`（保存时持久化，上限 50）。
- 模型档位下补充说明：摘要档位同时用于场末 / 章末摘要、前情压缩、行动建议、收尾建议、导演草案与评审；工坊默认跟随摘要；i18n / glossary 同步；`build:web` 已更新。

## 2026-12-31 · 澄清「作者开场不阻塞导入剧本更新」

- 问题：Agent 误以为 opening 落成第一回合后就无法整体更新 → 实际后端（`updateAuthoringDraft` + `isAuthoredOpeningTurn`）已允许仅含作者开场回合的剧本整体更新并重建开场，只是 Skill / MCP guide 仍有旧文案「尚无回合 / 事件 / 额外分支」→ 统一改为「尚无**真实游玩回合** / 事件 / 额外分支；作者开场回合不算真实回合、随草案重建」；同步 `SKILL.md`、`guide.ts`、`tools.ts`、`authoring-draft.md`、`docs/AUTHORING*.md`、服务端错误文案。
- `living_stage_get_script` 新增 `authoredOpeningTurns` / `realTurnsCount` / `branchesCount` / `canUpdateImportedScript` / `updateBlockedReason`，Agent 无需自行猜测回合计数；Skill 版本升至 **1.1.1**（无 schema 变更），CHANGELOG 记录迁移说明；测试同步（MCP ③ 验证仅作者开场可更新、有事故事件后不可更新）。

## 2026-12-31 · 修复 Toast 提醒被设置弹层遮挡

- 现象：在设置弹层里安装 Skill / 保存等操作后，底部 Toast（如「安装成功」）被弹层底部盖住一半 → 根因：Toast 是普通 fixed 元素，原生 `<dialog>` 位于浏览器 top layer，始终盖住普通层 → 修法：Toast 改为 `popover="manual"` 按需 `showPopover()` 进入 top layer（不支持 Popover API 的旧浏览器保持原 fixed 行为），并调整 `.toast` 的 popover 默认 inset / margin 样式；首页 / 工坊两处 Toast 统一用 `<Toast>` 组件。

## 2026-12-31 · Authoring Skill 版本号、旧版提醒与迁移说明

- `skills/living-stage-author/SKILL.md` frontmatter 新增 `version: 1.1.0`；新增 `skills/living-stage-author/CHANGELOG.md` 记录 1.0.0 → 1.1.0（opening 可选字段、无破坏性迁移、更新方法）；`packages/mcp/src/version.ts` 常量与 guide / CLI（`version` 命令）共用，测试校验同步。
- 安装器 `parseSkillVersion` 解析 SKILL.md 版本；`installAuthoring` / `inspectAuthoringInstall` 返回 `skillVersion` 与每客户端 `skill.version` / `latestVersion`，更新动作附 `v<旧> → v<新>` note。
- 设置 → 外部 Agent：状态显示已安装版本 / 需更新版本，检测到旧版时显示提醒（含「安装 / 更新」与 `npm run author:install -- --skills-only` 两种方法、重启会话、旧草案无需迁移、CHANGELOG 指引）；`agentStatus.skillVersion` 展示当前版本。
- 新文案同步 `i18n-en.ts` / `docs/i18n-glossary.md`；`docs/AUTHORING*.md`、AGENTS、CHANGELOG 同步；`mx-install` / `mx-authoring` 测试补充版本与升级断言；`build:web` 已更新。

## 2026-12-31 · Authoring Draft 支持作者开场（Skill / MCP / 导入引导）

- Authoring Draft v1 顶层新增可选 `opening[]`（≤12 块，每块 `kind: narration|action|dialogue` + `text`；对白 `characterRef` 必须在第一场 cast 且不能是 `playerCharacterRef`）；`parseAuthoringDraft` 校验 / 归一化 / 预览显示开场 / `materializeAuthoringDraft` 映射人物 id。
- 导入时把 `opening` 写入第一场第一回合（`manifest.opening: true, authoredOpening: true`，带初始上下文 manifest，无状态事件），玩家进第一场即可看到并可编辑 / 生成备选；无 `opening` 仍为 0 回合，界面保留「AI 写开场」与自己的输入。
- 更新导入剧本允许存在作者开场回合并随新草案重建（有真实回合 / 事件 / 分支仍拒绝）；`.lspkg` 往返保留开场回合；导入结果新增 `openingBlocks` 计数；作者开场回合在界面显示「作者开场」标签。
- 引导同步：`skills/living-stage-author/SKILL.md`、`references/authoring-draft.md`、`references/craft.md`、`examples/example-draft.json`、MCP `guide.ts` 与工具描述、`docs/AUTHORING.md` / `AUTHORING.en.md` 均加入作者开场要求与示例。
- 测试：`tests/mx-authoring.test.mts` 增开场校验 / 预览 / 导入 / 更新重建 / 真实回合拒绝，`tests/mx-mcp.test.mts` 同步计数；`build:web` 已更新。

## 2026-12-31 · 空场「AI 写开场」

- 新剧本首场（本场尚无回合）的空状态面板新增「AI 写开场」按钮：模型根据剧本前提、场次目的、在场角色与设定生成 2–4 块开场，作为第一回合走正常主演出 / 场记校验 / 事务落库与流式草稿；`turn.input` 留空，隐藏开场指令不展示，`manifest.opening=true` 并在回合上显示「AI 开场」标签；生成后可点「编辑正文」修改或生成备选；不点按钮也可以直接自己写第一句。
- `POST /api/scripts/:id/turns` 支持 `{ opening: true }`（空 input、固定导演说者、仅限本场无回合时，否则 400）；`TurnRunner` 新增 `opening` 与 `OPENING_INSTRUCTION`，普通回合行为不变。
- 新文案走 `__t` 并同步 `i18n-en.ts` / `docs/i18n-glossary.md`；新增 `tests/opening.test.mts`（TurnRunner + HTTP 空场开场 / 重复拒绝 / 自己写开场）；`build:web` 已更新。

## 2026-12-31 · 修复设置上下文预算后顶栏仍显示 3500

- 现象：在设置里把上下文预算改成 16000 并保存后，页面顶栏 / 输入区仍显示 `0 / 3500` → 根因：前端只在最近一回合的 `manifest.budget` 里读取预算，新剧本 / 尚无回合或刚改设置未跑新回合时回退到写死的 3500 → 修法：`publicSettings` 返回按 `contextBudget` 缩放后的 `contextBudgetPlan`；前端启动和保存模型设置后同步当前预算，顶栏 / 输入区 / lore 提示始终显示当前配置（检查器仍优先显示所选历史回合的实际 manifest）；新页面加载后即刻生效，下一回合实际使用同一份缩放预算。

## 2026-12-31 · 修复纸页主题下场头背景图文字看不清

- 现象：纸页主题下带背景图的场头（`stage-head.has-bg`）与转场层使用深色遮罩，但正文颜色仍是纸页的深色字，导致标题 / 元信息看不清、颜色发脏 → 根因：遮罩渐变写死为深色（rgba(7,8,16,…)），未按主题切换 → 修法：背景图改由 CSS 变量 `--stage-bg` / `--scene-bg` 传入，遮罩按主题切换（夜幕深色遮罩、纸页用纸色浅遮罩 `rgba(248,243,233,.92/.76)`），同步覆盖转场层。

## 2026-12-31 · 清理界面残留的 M2 里程碑字样

- 侧栏说明去掉「M2 · 」前缀；导演面板生成草案提示去掉「M2 」字样；同步 i18n / glossary；`build:web` 已更新。

## 2026-12-31 · 移除顶栏「M1 · 本地」原型徽章

- 首页与舞台顶栏的 `prototype-badge`（「M1 · 本地」，早期里程碑遗留标记）已移除，并删除对应 CSS、i18n 词条与 glossary 行；`build:web` 已更新。

## 2026-12-31 · 应用图标 D「双幕」

- 采用方案 D「双幕」（金色幕布 + 四角星 + 脚灯）：新增 `packages/web/public/favicon.svg`，`index.html` 改用该 SVG favicon（含 `theme-color`）；顶栏品牌标改为内联 `<BrandMark />`（首页与舞台同步），`.brand-mark` 样式改为容器阴影、SVG 自适应；`build:web` 已更新 `dist/favicon.svg`。

## 2026-12-31 · 缓存友好提示词顺序 + 缓存用量统计 + 运行日志

- **提示词布局**：`buildContext` 段落输出顺序改为按变化频率 `rules → scene → threads → lore → summary → states → recent`（稳定前缀在前，每回合必变的 recent 在末尾）；`buildStagePrompt` 把稳定演出规则/格式/打磨/角色与视角约束放在上下文之前，随说者变化的「第二人称叙述」放到 system 末尾；严格知识模式单人调用同样指令前置（文案「以下列出的信息」）。
- **缓存用量**：`TokenUsage` 新增可选 `cachedTokens` / `cacheWriteTokens`；OpenAI 兼容解析 `prompt_tokens_details.cached_tokens` 与 DeepSeek `prompt_cache_hit_tokens`，Anthropic 解析 `cache_read_input_tokens` / `cache_creation_input_tokens`（promptTokens 保持含缓存总量），Gemini 解析 `cachedContentTokenCount`；回合 `sumUsage` 同步累加。
- **日志模块**：新增 `packages/server/src/logger.ts`（JSONL 写 `data/logs/living-stage-YYYY-MM-DD.jsonl`，已 gitignore；`startServer` 默认启用，`LIVING_STAGE_LOG=0` 关闭，`LIVING_STAGE_LOG_DIR` 可改目录）；记录 `server_start` / `context_build` / `scene_memory_compress` / `llm_call`（含 `estPromptTokens`、usage、缓存字段、`cacheHitRatio`、耗时、`errorKind`）/ `turn_result`，不记提示词、正文、用户输入与密钥。
- **文档**：README / README.en 环境变量表补充日志变量；AGENTS 记录日志脱敏规则与提示词顺序约定。
- **测试**：新增 `tests/cache-stats.test.mts`（段顺序与提示前缀布局、三家供应商缓存字段解析、日志事件字段与脱敏/关闭后不写入）；`npm test` 190 项通过、`typecheck` / `build:web` 通过。

## 2026-12-31 · 可配置上下文预算档位 / 自定义上限

- **引擎**：新增 `MIN_CONTEXT_BUDGET=1500` / `MAX_CONTEXT_BUDGET=64000` / `CONTEXT_BUDGET_PRESETS` 与 `budgetForTotal(total)`（3500 返回默认分项；其他总量按权重等比缩放且分项之和等于总量；`maxCharacters` 固定 6）。
- **设置**：model settings v2 新增 `contextBudget`（默认 3500；保存校验 1500–64000 非法 400；publicSettings 返回；未配置时读 env `LIVING_STAGE_CONTEXT_BUDGET` 或回退默认）。
- **回合**：`TurnRunner` 未显式传 `input.budget` 时读取设置并传入；自动压缩窗口随 `recent` 预算缩放（默认 3500 仍 keep 8 / limit 12，上限 48 / 72），显式 `input.budget` 仍可覆盖。
- **设置界面**：模型与网关 Tab 新增「上下文预算」档位（精简 3500 / 标准 8000 / 长上下文 16000 / 自定义 1500–64000）与说明；i18n / glossary 同步。
- **测试**：新增 `tests/context-budget.test.mts`（分项缩放与注入量、设置持久化/校验/env 回退、TurnRunner 读取设置/显式覆盖/压缩窗口延后）；全量 187 项通过，`typecheck` / `build:web` 通过。

## 2026-12-31 · 顶栏 GitHub 链接

- 首页与舞台顶栏的「设置」按钮旁新增 GitHub 仓库图标链接（新窗口打开 `https://github.com/xia-sc/living-stage`）；图标雪碧新增 `i-github`，文案走 `__t` 并同步 `i18n-en.ts` / `docs/i18n-glossary.md`。

## 2026-12-31 · 多供应商可选 JSON mode（实测可用）

- **Provider 配置**：`providers[]` 新增可选 `jsonMode`（持久化 / 校验 / 公开设置返回 / 设置 UI 供应商卡片复选框）；默认关闭。
- **OpenAI 兼容**：仅对期望 JSON 的调用附加 `response_format: { type: "json_object" }`（主演出、场记、建议、收尾建议、草案、评审、工坊）；纯文本摘要与流式文本不附加；旧 `openAIAdapter` 同样遵守；关闭时不传。
- **Gemini**：仅对期望 JSON 的调用在 `generationConfig` 附加 `responseMimeType: "application/json"`；Anthropic 驱动忽略该选项（走提示词约束）。不替代确定性校验，模型仍可能返回非法 JSON 并按原有 schema 校验拒绝。
- **测试**：新增 `tests/json-mode.test.mts`（mock HTTP 验证 OpenAI response_format / Gemini responseMimeType 只加在 JSON 调用、开关生效、设置持久化）；全量 184 项通过，`typecheck` / `build:web` 通过。

## 2026-12-31 · 多供应商 Phase 2（Anthropic + Google Gemini 原生驱动）

- 新增 `packages/server/src/providers/http.ts`（共享大小上限 / 错误脱敏 / 超时取消 / SSE 事件读取）、`anthropic.ts`（Messages API 非流式 + SSE、usage、错误脱敏、`/v1/models`）、`gemini.ts`（generateContent / streamGenerateContent alt=sse、systemInstruction、generationConfig、usageMetadata、安全拦截映射、`/v1beta/models`）、`registry.ts`（按协议选择驱动）；OpenAI 驱动复用共享 HTTP 工具。
- 供应商协议扩展为 `openai-compatible | anthropic | gemini`；设置校验、多供应商路由、连接测试按协议调用对应驱动；环境变量补充 `ANTHROPIC_BASE_URL/API_KEY`、`GEMINI_BASE_URL/API_KEY`；测试连接支持未保存的新供应商（`providerId + protocol + baseUrl`）。
- 设置界面供应商区新增「新增 Anthropic 供应商」「新增 Gemini 供应商」按钮（默认地址与协议预设，协议标签展示）；i18n / glossary / README 同步。
- 测试新增 `tests/provider-anthropic.test.mts`、`tests/provider-gemini.test.mts` 与 `tests/multi-provider.test.mts` ④（协议配置 / 环境变量密钥 / 未保存供应商连接测试）；全部离线 mock HTTP。

## 2026-12-31 · 多供应商 Phase 0 + Phase 1（多 OpenAI 兼容实例 + 任务级路由）

- **Provider 抽象**：新增 `packages/server/src/providers/`（`types.ts` 统一 ProviderDriver / 请求 / 流式 / usage / 配置类型；`openai.ts` 承接现有 OpenAI 兼容 transport + `/models`；`multi.ts` 按任务档位路由 provider + model）；`llm.ts` 抽出 `createLlmAdapter(transport)`，`openAIAdapter` 保持为薄包装，现有提示词 / 解析 / 流式 / 错误行为不变。
- **设置 v2**：`settings.ts` 支持 `version: 2`（`activeProviderId` / `providers[]` / `assignments{stage,scribe,summary,workshop?}` / 共享 `temperature/maxTokens/reasoning`）；旧扁平 settings 读取时归一（不读旧 apiKey、不写库）；校验 provider id / protocol / baseUrl / 引用 / 模型名，非法整批 400。
- **密钥安全**：API key 仍不写入 SQLite；per-Repo × per-provider 进程内覆盖；自定义供应商支持 `LIVING_STAGE_PROVIDER_<ID>_API_KEY` 环境变量；接口只返回每供应商 `hasApiKey`。
- **连接测试**：`POST /api/settings/model/test` 支持可选 `{ providerId, baseUrl, apiKey }`，逐供应商请求 `/models`，不落库。
- **前端设置**：模型与网关 Tab 改为供应商卡片（名称 / 网关地址 / API 密钥 / 连接测试 / 删除 / 新增自定义 OpenAI 兼容） + 主演出 / 场记 / 摘要任务（供应商 + 模型输入 + datalist） + 工坊可选档位（跟随摘要）+ 共享成本限制 + 严格知识模式；新文案已同步 `i18n-en.ts` / `docs/i18n-glossary.md`；`build:web` 已更新。
- **测试**：新增 `tests/multi-provider.test.mts`（v2 设置校验 / 密钥不落库 / 旧扁平归一 / 双 mock 网关任务路由与流式 / 逐供应商连接测试 / 自定义环境变量密钥 / 单供应商回归）；`npm test` 179 项全过、`typecheck` 通过。

## 2026-12-31 · 0.1.0 发布准备

- `package.json` 补齐 Git 仓库信息（repository / homepage / bugs，指向 GitHub `xia-sc/living-stage`）；各 workspace 包同步 repository。
- 新增 `.github/workflows/ci.yml`（Node 22：npm ci → typecheck → test → build:web）。
- 新增 `SECURITY.md`、`CONTRIBUTING.md`、`NOTICE`（第三方组件许可说明）。
- 新增 Linux / macOS 启动脚本 `start.sh`（与 start.bat 对等：Node 检查 / 依赖 / 构建 / 启动 / 自动打开浏览器 / Ctrl+C 停止）；README 中英文补充说明。
- 新增英文文档 `docs/AUTHORING.en.md`（与中文版互链）；`docs/i18n-glossary.md` 表头说明双语化；README 文档区补充 CONTRIBUTING / SECURITY / NOTICE 与英文链接。

## 2026-12-31 · 版本 0.1.0

- 根目录与各 workspace（engine / server / web / mcp）`package.json` 及 `package-lock.json` 版本统一为 `0.1.0`；`GET /api/health` 增加 `version` 字段；README / 英文 README 标注版本。
- 修正 `docs/AUTHORING.md` 中的本机绝对路径示例为通用占位路径。

## 2026-12-31 · 补充英文 README

- 新增 `README.en.md`（项目介绍 / 优势 / 截图 / 功能 / 使用方法 / 结构 / 文档 / 协议 / 贡献）；中英文 README 顶部互加语言切换链接与 Quick Start 锚点。

## 2026-12-31 · 发布前截图集精简

- `design/prototype/shots/` 从 98 张精简为 25 张精选截图（约 6.3 MB，移除 73 张历史迭代 / 重复截图约 17.2 MB）；保留原型关键页、README 展示图、主要内容功能与主题示例。
- 重写 `design/prototype/NOTES.md` 第 8 / 10 节截图索引，确保所有公开文件不再引用已删除截图。

## 2026-12-31 · 发布前脱敏扫描

- 全仓跟踪文件扫描：无真实密钥 / 私钥 / 外部邮箱 / 个人路径；`.env.local`、`data/`、本地私有文档与 `dist/` 均未入库并已被忽略。
- 清理测试中形似密钥的假 `sk-` 样本与可疑 apiKey 字面量为显式 `unit-test-api-key`（避免 GitHub 等 secret scanning 误报）；更新运行流程图与原型中的旧 `MAGPIE_BASE_URL` / `MAGPIE_API_KEY` 为 `BASE_URL` / `API_KEY`，并泛化网关展示名称。
- 重新构建 `dist`（`build:web`）。

## 2026-12-31 · AGENTS 精简 + README 界面预览

- `AGENTS.md` 删除「文档与记录」及已完成的逐功能记录，仅保留版权红线、技术约束与验证命令。
- `README.md` 增加「界面预览」截图区（剧本库、舞台、行动建议 / 我的视角、动态章节导演、AI 剧本工坊），并移除私有文档链接、修正目录结构中的 docs 说明。

## 2026-12-31 · ROADMAP 移出公开仓库

- 将 `ROADMAP.md` 从 Git 跟踪移除（本地保留）；README 文档区移除路线图链接并更新说明。

## 2026-12-31 · 设计与审计文档移出公开仓库

- 将 `docs/DESIGN.md`、`docs/M4-WORKSHOP*.md`、`docs/PERF*-PLAN.md` 与 `docs/audit/` 从 Git 跟踪移除（本地保留）；`docs/` 保留开源文档 `AUTHORING.md` 与 `i18n-glossary.md`。
- 更新 AGENTS / README / 原型备注 / 脚本提示中的内部路径引用。

## 2026-12-31 · 网关环境变量改名 BASE_URL / API_KEY

- 模型网关地址与密钥环境变量由旧前缀改为通用的 `BASE_URL` / `API_KEY`（`settings.ts` 读取、`.env.example`、界面帮助文案、i18n 词表 / glossary、README、AGENTS、ROADMAP、基准脚本提示）；本机 `.env.local` 同步改名保留原值。
- `tests/m2-stream.test.mts` ② 补 `BASE_URL` / `API_KEY` 环境变量解析断言。

## 2026-12-31 · README 重写与 Apache-2.0 开源协议

- 重写 `README.md`：聚焦项目介绍、核心优势、功能介绍（舞台玩法 / 编辑与导入导出 / AI 剧本工坊 / 外部 Agent / 记忆与氛围）、使用方法（快速开始、模型配置、首次使用、开发测试、性能基准、环境变量）、项目结构与文档导航；移除与外部参考项目相关的历史说明。
- 新增根目录 `LICENSE`（Apache License 2.0 全文），根 / web / mcp 的 `package.json` 与 `package-lock.json` 添加 `license: "Apache-2.0"`。

## 2026-12-31 · 首页增加「运行流程」入口

- 运行流程图页面作为静态页 `packages/web/public/flow.html`（构建后 `/flow.html`）；首页操作区新增「运行流程」链接按钮（新标签页打开），文案走 `__t` 并同步 `i18n-en.ts` / `docs/i18n-glossary.md`；`build:web` 已更新。

## 2026-12-31 · PERF-7 场末自动摘要并行（结束本场等待减半）

- **现象**：章末最后一场点击「确认结束本场」后等待约 4.4 s（场摘要 1.2 s + 章摘要 3.2 s 串行）。
- **根因**：`maybeSummarizeAfterSceneEnd` 串行 await 场摘要后才生成章摘要，但 `generateChapterSummary` 只用本章各场回合正文，并不依赖场摘要结果。
- **修法**：两段摘要用 `Promise.all` 并行发起；返回 `summary / chapterSummary / summaryErrors` 结构与错误顺序（场→章）不变；`tests/m2-memory.test.mts` ②b 验证同时发起（maxInFlight=2）与单段失败仍返回另一段。
- **复测**：章末结束 4,411 ms → 2,434 / 2,096 ms（约 -45%～-52%，墙钟 ≈ max(场摘要, 章摘要)）；普通结束（仅场摘要）1,041 / 1,273 ms；前端无改动。

## 2026-12-31 · PERF-7 结束本场等待实测

- `scripts/perf-bench.mts` 新增 `end-scene` / `end-scene-mid` 场景（内存库不写 data/，默认不联网，仅 `--real` 调真实模型），用于量测结束本场 HTTP 墙钟与场末 / 章末摘要调用拆解。
- 真实模型实测（本地审计记录）：`end-scene-mid` **1,874 ms**（`summary:scene` 1,869 ms）；`end-scene` 章末最后一场 **4,411 ms**（`summary:scene` 1,187 ms + `summary:chapter` 3,209 ms 串行 → 占 73%）。数据库事务可忽略。
- 评估：章末停顿明显，首选低风险并行化（场摘要与章摘要无数据依赖，API / `summaryErrors` 语义不变，预计降至 ~3.2 s）；后台摘要需改响应语义与前端刷新，后置。本轮仅实测，未改运行时代码；PERF-PLAN / ROADMAP 已记录。

## 2026-12-31 · PERF-1 收尾：模型对比矩阵与 truth 并行拆分评估

- 新增 `scripts/perf-workshop-matrix.mts`（`npm run perf:workshop-matrix -- --real --stage m1|m2|m3`）：固定 3 个 seed（harbor / tender / absurd）、内存库不写 `data/`、默认拒绝联网；记录逐次运行、失败重试、tokens、墙钟与 P50/P90 汇总。
- 模型对比（本地审计记录）：`deepseek/deepseek-flash` 轻量 P50 40.3 s / truth P50 17.7 s / 首轮 100%（6/6），两章 P50 65.9 s（4/4，首轮 50%）；openkodo 首轮 67% + P90 78.4 s，opencode-go 较慢，commandcode / auto 冒烟淘汰；**保持当前模型不变**。
- truth 拆分并行经真实模型验证：两章 truth P50 25.2 vs 24.4 s、轻量 23.7 vs 22.5 s，tokens 两章 26,089 vs 18,510（+41%）——无稳定收益且成本上升；实验性拆分代码与测试已回退，保留单调用路径。
- 文档：PERF-1-PLAN 执行结果、PERF-PLAN 第五轮进展、ROADMAP 勾选 PERF-1；前端提示 30–60 / 60–120 秒与实测一致，无需改 UI。

## 2026-12-31 · PERF-1 收尾规划（文档）

- 新增性能收尾规划文档：先做同 seed 模型对比（`scripts/perf-workshop-matrix.mts`、3 个固定 seed、M1 冒烟 / M2 轻量矩阵 / M3 两章复核、P50/P90 与校验通过率门槛）；仅在不达标时把 truth 拆为 `core(facts/threads/secrets)` 与 `reveal(revealPlan/ending)` 两个并行子调用，走同一套归一化 / 校验 / 回退，不动重抽与 SSE 阶段；含适配器接口、测试清单与不做边界；PERF-PLAN / ROADMAP 已链接。

## 2026-12-31 · PERF-6 前端拆包（首屏 chunk < 500 kB）

- `packages/web/src/App.tsx`：`Workshop` 与 `manage.tsx` 的 7 个弹层（编辑器 / 导入 / 添加人物 / 结束本场 / 事件 / 分支回放 / 重生成 / 回合编辑）改为 `React.lazy` 按需加载，分别放入 `Suspense`（工坊首载显示「加载幕间…」，弹层 fallback `null`）；事件抽屉 `EventsPanel` 同样按需加载。
- `packages/web/vite.config.ts`：通过 `rolldownOptions.output.codeSplitting.groups` 将 react / react-dom / scheduler 与 marked / dompurify 拆为独立 vendor chunk。
- 构建结果（`npm run build:web`）：主应用 JS **709.8 kB → 261.5 kB**（gzip 223 → 88 kB），react chunk 217.5 kB、markdown 104.6 kB、workshop 61.2 kB（按需）、manage 67.3 kB（按需）；不再有 >500 kB 警告；无交互 / 视觉 / 依赖变化。

## 2026-12-31 · PERF-5 工坊耗时提示校准与抽卡等待反馈

- 工坊抽卡成本提示按真实模型实测校准：轻量「一般 30–60 秒（视所选模型），约 1–2 次模型调用」、两章完整弧光「一般 60–120 秒（视所选模型），约 3 次模型调用」（原 10–30 / 30–60 秒与实测 45 / 65 秒不符）；抽卡弹层同口径。
- 抽卡进行中的弹层与后台抽卡提示 chip 显示当前所用模型与「已等待 N 秒」（每秒刷新，仅展示，不改流程）；新增文案同步 `i18n-en.ts` 与 `docs/i18n-glossary.md` 并 `build:web`。

## 2026-12-31 · 性能规划第二轮：核心回合提示词瘦身（PERF-4 第一轮）

- **场记提示词**：提取纯函数 `buildScribePrompt`（`packages/server/src/llm.ts`）；在场角色给完整状态卡，非在场 / 不可操作角色只给 `id@location/aliveStatus`；压缩系统说明措辞，保留全部 op、evidence 与用户角色约束（demo 场景 system 2,662 → 2,204 字，-17%）。
- **主演出提示词**：精简 `buildStagePrompt` 中重复的用户角色 / 视角 / 第二人称 / 演出打磨措辞，保留全部约束段与硬规则（附加规则 1,114 → 967 字，-13%）。
- **真实模型实测**（本地审计记录）：普通回合 prompt tokens 2,357 → 2,099（-11%），total tokens 3,445 → 2,934（-15%），墙钟 5.7 s；严格模式 total tokens -13%。
- `tests/m3-review.test.mts` ⑥ 钉住 prompt 契约、精简状态卡与长度上限。

## 2026-12-31 · 性能规划第一轮：基准脚本 + 工坊 truth 瘦身 + 严格并发上限 / 退避 + 回合 timings

- **基准脚本**：新增 `scripts/perf-bench.mts`（`npm run perf:bench -- --real`，显式 `--real` / `PERF_REAL=1` 才联网；内存库不写 `data/`；支持 `turn / strict / suggestions / summary / wrap-hint / workshop / workshop-arc`、`--model`、`--out`）。实测：轻量抽卡 45.1 s（premise 16.1 + truth 29.0）、两章弧光 65.2 s（premise 15.9 + scenes 19.2 + truth 30.1）。
- **工坊 truth**：`buildWorkshopTruthPrompt` 只送隐藏区需要的公开字段（`compactPublic`，不重复 style / narratorTone / rules 等）并追加「篇幅精简」说明；契约 / 校验 / 隔离不变。
- **严格模式并发上限 / 退避**：`RunTurnInput.strictConcurrency`（默认 4）限制在途角色调用、`strictRetryDelayMs`（默认 150 ms）重试前退避；结果仍按 cast 顺序合并。
- **回合 timings**：manifest 记录 `timings: { stageMs, firstTokenMs, strictMs, scribeMs, totalMs }`（仅观测，不影响状态 / 事件 / 校验）；`tests/m3-strict.test.mts` ⑤ 钉住并发上限与 timings。

## 2026-12-31 · 性能优化规划（后续排期）

- 新增性能优化规划文档：基于真实模型实测（本地审计记录）把可优化项排为 PERF-1…7（P1 工坊 truth / 基准与 timings / 严格并发上限；P2 核心回合提示词瘦身 / 两章基线；P3 前端拆包 / 感知等待），含基线、目标、验收、不做边界；ROADMAP 增加待排期小节、README 文档列表补链接。

## 2026-12-31 · 真实模型性能热点实测 + 严格知识模式并发优化

- **实测**：用真实模型（Magpie · `deepseek/deepseek-flash`）在内存库实测核心链路并记录到本地审计记录：普通回合 ~6.7 s（主演出 4.0 s + 场记 2.7 s，流式首字 ~1.6 s）、行动建议 ~2.3 s、场次摘要 ~1.2 s、收尾建议 ~1.3 s、严格模式 ~10.7 s（主演出 6.4 s + 角色单人 2.1 s 串行 + 场记 2.2 s）、工坊轻量抽卡 ~70.6 s（premise 22.3 s + truth 48.3 s，最大热点）；CPU 微基准（buildContext / stateAt / verifyReplay / retrieveLore）<0.2 ms/op，服务端不是瓶颈。
- **优化**：`packages/server/src/engine.ts` 严格知识模式改为把各角色单人调用与主演出**并发发起**（`Promise.all`），结果仍按 `eligibleIds` / cast 顺序合并、`strictCharacters` / `usage.strict` 语义不变；`onPhase("strict")` 仍在主演出完成后、scribe 前发出保持 SSE 阶段顺序；主演出失败 / 中止时先 await strictPromise 收尾。实测 2 名角色严格回合 10.7 s → 9.4 s（约省 1.3–2 s，角色越多收益越大）。`tests/m3-strict.test.mts` 新增 ④ 并发 mock 测试（验证主演出与各角色调用同时发起、反序完成仍按 cast 合并、用量汇总）。`npm test` / `typecheck` 通过。其他结论：工坊抽卡是最大热点（已有进度 / 取消 / 可选模型，后续可优化模型与输出长度）；场记依赖主演出正文，串行必要。

## 2026-12-31 · 零散打磨：文档同步 + M3 评审文风约束

- **文档同步**：README「下一步（M4）」更新 M4 剧本工坊两章完整弧光、外部 Agent（dsh / magpie / 设置 → 外部 Agent）、顶栏统一设置与服务端偏好持久化；ROADMAP 追加「统一设置与偏好持久化」小节并更新 Authoring 后续扩展；`docs/AUTHORING.md`「已实现」补 dsh / magpie / 设置界面；M3 人工评审记录中补充人工复核与后续打磨说明。
- **M3 评审文风打磨**：`packages/server/src/llm.ts` 的 `buildStagePrompt` 追加【演出打磨】约束（避免复读同一动作 / 标志性手势 / 比喻 / 句式；action 只写动作本身不再套「（…）」；narration 只写可闻可见、不直接宣读心理 / 不用「像是…」猜测 / 不补当前场景尚未揭示的设定；角色位置姿态与话题变化需自然交代、新话题先由在场角色提出）；`renderBlocks` 对已带外层括号的动作不再重复包裹（消除评审报告的「（（…））」假阳性）。`tests/m3-review.test.mts` 新增 ⑤ 断言提示词与渲染行为。`npm test` / `typecheck` 通过。

## 2026-12-31 · 「生成模型（可选）」改为与上面三档一致的下拉列表

- **现象**：设置 → 模型与网关里「生成模型（可选）」是带 datalist 的文本输入框，UI 与上方主演出 / 场记 / 摘要三个 select 不一致；工坊第 1 步同样不是下拉。
- **修法**：设置弹层与工坊第 1 步的该字段都改为原生 `<select className="input">` / `<select>`：首项为「留空使用摘要档位模型（{当前摘要模型}）」，其余选项为预置模型 + 当前三档模型 + 已存值（`suggestedModels` 合并去重）；共享偏好存储与 `lsp-workshop-model-change` 同步逻辑不变。`npm test`（171 项）/ `typecheck` / `build:web` 通过。

## 2026-12-31 · 外部 Agent 配置支持 DeepSeek Harness (dsh) 与 Magpie

- **需求**：设置的「外部 Agent」Tab 与安装器支持 dsh 和 magpie。
- **改法**：`packages/mcp/src/install.ts` 的 `InstallClient` 扩展为 `opencode / claude / cursor / dsh / magpie`：dsh → Skill 复制到 `~/.dsh/skills/living-stage-author`，MCP 以带标记的 `- insert:` 管理块写入各 `~/.dsh/profiles/*/cordis.patch.yml`（`@deepseek-ai/dsh-mcp-client`，`streamable-http` + url 或 stdio `node <server.ts>` + `LIVING_STAGE_URL`；重复安装只保留一份，保留原文件内容），`dshPatchFiles` 找不到 profile 时按 `desktop` 写入，状态按管理块是否与当前 transport/baseUrl 一致判定 configured / outdated / missing；magpie 通过可注入 `magpieRunner`（默认 spawn 本机 `magpie` 命令）调用 CLI：MCP `library mcp show/rm/add living-stage <url|node serverPath> agents=dsh,opencode --local` + `library sync`，Skill 先复制到 `~/.agents/skills/living-stage-author` 再 `library skill take-over living-stage-author`（已存在则覆盖 library skill 目录并 `library sync`）；状态只读 `~/.config/magpie/library.json`（`mcp` 条目与期望条目 deep-equal；`skills` 含条目且目录与源一致）；dsh / magpie 仅支持用户级（`--scope project` 时动作 skipped）。`packages/web` 的外部 Agent Tab 增加 dsh / magpie 勾选与状态展示（类型 `AuthorInstallClient` 扩展、默认全选）；`scripts/author-install.mts` usage 更新。`tests/mx-install.test.mts` 增加 ⑧（dsh 管理块 / 保留原内容 / 幂等 / 切换 transport / 状态；magpie 用 fake runner 模拟 Library 全流程与幂等；project scope 跳过），并用临时目录 + fake runner 保证测试不 spawn 子进程。同步 AGENTS / docs/AUTHORING.md / i18n-en / glossary。`npm test`（171 项）/ `typecheck` / `build:web` 通过；另以临时 home + 临时 XDG_CONFIG_HOME 实测本机真实 magpie CLI 的 dsh + magpie 安装 / 状态 / 幂等 / 切换 stdio 正常。

## 2026-12-31 · 设置新增「外部 Agent」Tab：Skill + Authoring Draft + MCP / CLI 配置进界面

- **需求**：把外部 Agent 写剧本的 Skill / Authoring Draft / MCP / CLI 配置也放到统一设置里，不必手动跑 `npm run author:install` 或拼配置。
- **改法**：`packages/mcp/src/install.ts` 新增 `inspectAuthoringInstall`（只读检查各客户端 Skill / MCP 状态）；`packages/server/src/server.ts` 新增 `GET /api/authoring/install/status`（`transport` / `scope` 查询参数）与 `POST /api/authoring/install`（使用当前 Host 生成 baseUrl，返回 `{ install, status }`；`AppOptions` 新增 `authorHome / authorProjectRoot` 供测试隔离）；`packages/web/src/App.tsx` 的 `SettingsModal` 新增第 4 个 Tab「外部 Agent」（`api.authoringInstallStatus` / `api.installAuthoring`）：连接方式 http / stdio、客户端勾选 opencode / claude / cursor、安装 / 更新按钮、逐客户端 Skill / MCP 状态与路径、MCP 端点、stdio 命令、CLI 命令与 Authoring Draft 说明；`api.ts` / `types.ts` 增对应类型与方法；`styles.css` 增 `.agent-*` 样式；`i18n-en.ts` / `docs/i18n-glossary.md` 增 29 条文案；`tests/mx-install.test.mts` 新增 ⑦ API 测试（临时 home，不触碰真实目录）；同步 AGENTS / docs/AUTHORING.md。`npm test` / `typecheck` / `build:web` 通过。

## 2026-12-31 · 界面 / 工坊设置与自定义题材基调持久到本机（跨浏览器共享）

- **现象**：工坊「自定义题材 / 基调」、主题、界面语言、行动建议、舞台显示、导出携带 persona、工坊生成模型、右栏宽度等都只存浏览器 `localStorage`；换浏览器或清缓存后设置全部丢失。
- **根因**：所有偏好只写浏览器端缓存，没有落到本机服务端存储。
- **修法**：新增 `packages/server/src/preferences.ts`（settings key `ui_preferences` 校验 / 归一化 / 合并保存；HTTP `GET/PUT /api/settings/preferences`，非法字段 400 整批拒绝）；新增 `packages/web/src/preferences.ts`（`loadPreferences` 首次读取 `stored=false` 时自动把旧 localStorage 值迁移写入服务端，`stored=true` 以服务端为准并镜像回 localStorage 作缓存；`updatePreferences` 乐观更新 + 失败回滚 + 共享 Promise；`DEFAULT_UI_PREFERENCES`）；`App.tsx` 主题 / 语言 / 行动建议 / 后处理 / 角色着色 / 右栏宽度 / 导出携带 / 工坊生成模型全部改走服务端偏好；`workshop.tsx` 自定义题材 / 基调与生成模型改走 `updatePreferences`（localStorage 仅镜像与迁移）；新增 `tests/ui-preferences.test.mts`（HTTP 默认 / 合并 / 校验 400 / 跨浏览器镜像 / 迁移 / 回滚）；同步 AGENTS / i18n-en / glossary。`npm test` / `typecheck` / `build:web` 通过。

## 2026-12-31 · 工坊「生成模型（可选）」无法选择 & 复制到统一设置

- **现象**：AI 剧本工坊第 1 步「生成模型（可选）」输入框点开没有可选模型；该配置也只能在工坊填写。
- **根因**：datalist 选项只取 `api.getSettings()` 的三档模型去重结果（三档常是同一个模型 → 只有 1 个选项，未加载前为空）；且预置模型列表 `MODEL_OPTIONS` 私有在 `App.tsx`，工坊未共用。
- **修法**：新增 `packages/web/src/models.ts`：统一 `MODEL_SUGGESTIONS`（5 个预置模型）、`suggestedModels(extra)` 合并去重、`readStoredWorkshopModel / writeStoredWorkshopModel`（`localStorage["lsp-workshop-model"]` + `lsp-workshop-model-change` 事件）。工坊 Step 1 datalist 初始即有 5 个预置模型并合并三档模型与已存值，设置弹层「模型与网关」新增同名字段（与摘要档位下方的说明）共享同一存储与保存流程；两处监听事件实时同步。`App.tsx` 的模型下拉也改用同一 `MODEL_SUGGESTIONS`。`i18n-en.ts` / glossary / AGENTS 同步；`npm test` / `typecheck` / `build:web` 通过。

## 2026-12-31 · 设置 → 用户档案：导出携带 checkbox 排版错位

- **现象**：设置弹层「用户档案」Tab 里「导出剧本包时携带用户档案…」一行 checkbox 被拉得很宽、文字被挤窄，排版异常。
- **根因**：`.manage-fields input { width: 100%; padding: 6px 8px; ... }` 同时命中了 checkbox，checkbox 在 flex 行里撑满宽度；该行原为临时 inline flex，未套 `.check-row` 样式。
- **修法**：该行改为 `div.mf-full.check-row` 并把文案放进 `<span>`；`styles.css` 增加 `.manage-fields .check-row` 行布局与 `.manage-fields input[type="checkbox"] { width: auto; height: auto; padding: 0; margin: 3px 0 0; flex: none; accent-color: var(--accent); }` 重置。`npm test` / `typecheck` / `npm run build:web` 通过。

## 2026-12-31 · 设置项集中到顶栏统一「设置」弹层

- **需求**：设置入口与开关分散在首页 / 舞台 / 工坊顶栏（语言、主题、用户档案、模型与网关）、侧栏底部与输入区（行动建议），集中为一处放在顶栏。
- **改法**：`packages/web/src/App.tsx` 的 `HomeHeader` / 舞台顶栏 / `workshop.tsx` 顶栏各只保留一个「设置」按钮（图标 sliders，`aria-label="设置"`）；`SettingsModal` 改为 Tab 弹层（复用 `.manage-tabs` / `.rail-tab`）：「模型与网关」（原有网关 / 密钥 / 模型档位 / 成本限制 / 严格知识模式 / 连接测试）、「界面与舞台」（界面语言、主题夜幕 / 纸页、舞台显示输出后处理 / 按角色着色、行动建议开关）、「用户档案（persona）」（原 `PersonaModal` 字段与导出携带，`PersonaModal` 从 `manage.tsx` 移除）；各 Tab 独立 footer（模型 / 用户档案保存关闭，界面与舞台立即生效仅关闭）；移除顶栏语言 / 主题 / 用户档案 / 模型图标、侧栏底部用户档案与模型与网关按钮、输入区 `行动建议：开/关` 开关（保留自动演出按钮与建议区「关闭行动建议」）；`Workshop` props 去掉 theme / lang / onToggle*，改为 onSettings，并在工坊视图渲染同一设置弹层与 SPRITE；`styles.css` 加 `.seg-row` 主题按钮选中样式；`i18n-en.ts` 与 `docs/i18n-glossary.md` 补 10 条新文案（设置 / 设置分区 / 界面与舞台 / 主题 / 夜幕 / 纸页 / 说明等）；同步 AGENTS。`npm test`（165 项）/ `typecheck` / `npm run build:web` 通过。

## 2026-12-31 · Authoring 扩展：图片资产、更新 / 删除导入剧本、内嵌 HTTP MCP、安装器

- **需求**：完成 Authoring Draft 列出的四项后续可选扩展——图片资产、MCP 更新 / 删除（需用户确认）、把 MCP 内嵌到幕间服务的 Streamable HTTP 端点、一键安装 Skill / MCP 配置脚本。
- **改法**：
  - 资产：`packages/engine/src/authoring.ts` 新增 `cover` / `characters[].avatar` / `chapters[].background` / `scenes[].background` / `scenes[].ambient` 解析校验（png/jpeg/webp/gif base64 data URL ≤2MB 或 `preset:<id>`；环境音 `""|fog|rain|drone`），预览标注，`materializeAuthoringDraft` 写入快照字段；`Repo.createScript` 插入 avatar / background / ambient / origin；导入记录 `ScriptMeta.authoring.refs` 映射（`package.ts` 支持 `updatedAt` / `refs` 往返）。
  - 更新 / 删除：`packages/server/src/authoring.ts` 新增 `updateAuthoringDraft`（校验、draftId 冲突 409、有回合/事件/额外分支 409、同 ref 保留 id、整体替换）与 `deleteAuthoringScript`（仅 authoring 剧本）；`Repo.replaceScriptContent` 单事务替换内容 / 初始状态 / 基线 / seq 0 / FTS；HTTP `POST /api/authoring/update`、`POST /api/authoring/delete` 均要求 `confirmed: true`；authoring JSON 请求体上限 32MB。
  - MCP / CLI：新增 `living_stage_update_imported_script`、`living_stage_delete_imported_script`（`confirm: true` 前本地拒绝不发请求）；CLI 加 `update` / `delete --confirm`。
  - HTTP MCP：`packages/server/src/server.ts` 新增 `POST /mcp`（无状态 Streamable HTTP，复用 `handleRpcMessage` / `TOOLS`；通知 202；GET 405；DELETE 200；沿用本地安全边界与 32MB 上限）。
  - 安装器：`packages/mcp/src/install.ts` + `scripts/author-install.mts` + `npm run author:install`（opencode / claude / cursor；user / project；http / stdio；合并保留原配置、幂等、dry-run、非法 JSON 保护）。
  - 文档 / Skill：`docs/AUTHORING.md`、`skills/living-stage-author/SKILL.md`、`references/authoring-draft.md`、`packages/mcp/src/guide.ts`、AGENTS / ROADMAP / README 同步；更新 README / ROADMAP 中的扩展状态。
  - 测试：`tests/mx-authoring.test.mts`（⑦–⑩ 资产 / 更新 / 删除 / lspkg 资产往返）、`tests/mx-mcp.test.mts`（④ 更新删除确认门禁、⑤ 内嵌 `/mcp`）、新增 `tests/mx-install.test.mts`；`npm test` / `typecheck` 通过。

## 2026-12-31 · 外部 Agent 写剧本并导入：Authoring Draft + Skill + MCP + CLI

- **需求**：让通用 Agent 能为幕间写剧本并直接导入幕间；评估方案后落地「一份 Authoring Draft 契约 + 纯校验核心 + Skill / MCP / CLI 三个薄入口」。
- **改法**：新增 `packages/engine/src/authoring.ts`（v1 草案解析 / 校验 / 默认值 / 引用解析 / 预览 / 创建计划；`knownByRefs` 表达知识分布，人物初始 `knows` 自动推导；未知字段拒绝、每场 cast≥1、沉浸必须有我的角色且在第一场；预览标注隐藏真相 / 作者私记）；`packages/server/src/authoring.ts` 按 `ScriptMeta.authoring.draftId` 幂等并调用 `repo.createScript` 单事务落库（0 回合 0 事件，含初始位置 / 情绪 / 目标 / 条件 / 物品 / 关系 / 知识）；HTTP `POST /api/authoring/validate`、`POST /api/authoring/import`；`ScriptMeta.authoring` 随 `.lspkg` 导出 / 导入保留（`package.ts` 的 `SCRIPT_FIELDS` 加 `authoring`）。新增零依赖 stdio MCP server `packages/mcp/`（`living_stage_authoring_guide / validate_draft / preview_draft / import_draft / list_scripts / get_script / health`，`LIVING_STAGE_URL` 默认 `http://127.0.0.1:4173`）与共用 client 的 CLI `scripts/living-stage-author.mts`（validate / preview / import / guide）；新增 `skills/living-stage-author/`（SKILL.md + 字段参考 + 写作指南 + 可校验示例）与 `docs/AUTHORING.md`；同步 README / AGENTS / DESIGN §23 / 测试 `tests/mx-authoring.test.mts`、`tests/mx-mcp.test.mts`。`npm test` / `typecheck` 通过。

## 2026-12-30 · M4 剧本工坊「两章 · 完整弧光」

- **需求**：启用第 1 步「两章 · 完整弧光」，从一章一场升级为两章 4–6 场的完整故事弧（起势 → 升级 / 反转 → 高潮 → 收束），含跨章隐藏真相与终局。
- **实现**：草案统一升级 v2：`public.chapters[]`（2 章 × 每章 2–3 场，`arcStage` / `beat` / 地点 / 时间 / 氛围 / 目的 / 进出条件 / 在场 / 群像）、`hidden.ending { text, goal? }`、`revealPlan.chapterRef/sceneRef`、`checks.arc`；两章抽卡 3 次调用（`performWorkshopPremise → 新增 performWorkshopScenes → performWorkshopTruth`，SSE 加 `scenes` 阶段，缺 scenes 适配器 501，轻量仍 2 次）；校验章场数量、终章 resolution、ending 非空与可达性 warning、revealPlan 引用、隔离覆盖章场公开字段与 ending、第一场 ≥1 位 playable；`enforceWorkshopPlayable` 第一场 playable 兜底。重抽 `scene` 在两章模式只调 scenes 并支持章 / 场次字段锁、整场锁、ending 锁（场次数不一致重试后 422）；发布事务写 2 章 N 场（全局 order、全部 open、0 回合 0 事件），`ScriptMeta.workshop` 持久化 `ending` 与映射真实 chapterId/sceneId 的 `revealPlan`，返回 `chapterCount/sceneCount`，幂等与 `.lspkg` 往返保留。前端启用篇幅 chip 与两章 5 段进度 / 成本提示、章节与场次编辑器（增删场次 2–3）、终局与 revealPlan 章场编辑、Step 3 仅展示 `playable` 且第一场在场、Step 4 弧光检查项、完成页章场统计、localStorage v1 草稿自动迁移；`@` i18n 词表与 glossary 同步。新增 `tests/m4-workshop-arc.test.mts` 4 组、更新 `m4-workshop.test.mts` v2；真实模型 3 个 seed 冒烟全部通过（63–76 秒/次，报告 本地审计记录）；`npm test`（144 项）/ `typecheck` / `build:web` 与浏览器两章流程验收通过。

## 2026-12-30 · 工坊支持 `{{USER}}` 占位符：用用户档案名字创建可扮演角色

- **需求**：用户在提示词里写 `{{USER}}` 时，用用户档案（persona）中的名字创建一个可选（可扮演）角色。
- **改法**：Step 1「一个念头」与 Step 2「重抽方向」提示 `{{USER}}` 用法（读取 `GET /api/settings/persona` 显示当前档案名字 / 未填写）；服务端在 `drawWorkshopDraft` / `redrawWorkshopDraft` 解析 `{{USER}}`（大小写不敏感、容忍空白）并替换为 `persona.name`，通过请求 `userName` 让 premise 提示词要求创建同名 `playable=true` 且第一场在场的角色、truth 提示词禁止把 ta 列入隐藏知情者；`ensureUserCharacter` 做确定性兜底（模型已生成同名角色则置 playable + 入第一场；未生成则用模型给出的角色或按 persona 字段创建 `旅人 / lead` 角色；cast 已满 5 时替换末尾非可扮演角色并沿用其 ref），`stripHiddenKnower` 清除其隐藏知情关系确保 `enforceWorkshopPlayable` 保留为可选角色。缺 persona 名字或名字 >20 字符返回 400（不调用模型）；不含占位符不读 persona / 不注入用户名。重抽支持 public/cast/scene/all 创建角色、hidden 替换名字；新增文案 `__t` / `i18n-en.ts` / glossary；测试覆盖占位符替换、兜底创建、重抽方向、大小写、缺名字 / 过长 400 与无占位符不注入。

## 2026-12-30 · 工坊「隐藏真相」默认折叠，展开需二次确认

- **需求**：隐藏真相区包含剧透，默认展开容易误看；改为默认折叠并加展开确认。
- **改法**：`HiddenEditor` 初始 `open=false`；折叠状态显示提示「默认折叠以防剧透；展开前会再次确认。」；点击「展开隐藏真相」弹出 `role=dialog` 二次确认（说明将显示隐藏事实 / 线索真相 / 人物秘密 / 揭晓节奏，若以我的视角游玩请确认），取消 / 确认展开后才展开；「收起隐藏真相」直接折叠无需确认；Step 2 / Step 4 各自默认折叠；新增文案补齐 `__t` / `i18n-en.ts` / glossary。

## 2026-12-30 · 工坊重抽支持填写微调方向

- **需求**：Step 2 的重抽（公开引子 / 人物 / 第一场 / 隐藏真相 / 整张）只能整体重生成，用户无法告诉模型想往哪个方向微调。
- **改法**：Step 2 重抽按钮下方新增「重抽方向（可选）」输入框（300 字上限、重抽中禁用，提示仅本次使用且不覆盖隔离与引用规则）；`workshopRedraw` / `POST /api/workshop/redraw` 增可选 `direction`（trim 后 ≤300 字符、非字符串或超长 400），`WorkshopPremiseRequest / WorkshopTruthRequest` 增 `direction?`；对应阶段提示词追加「【用户微调方向】…」并声明只作写作方向、JSON / 数量 / 长度 / 公开隐藏隔离 / 引用 / playable 规则不变；测试覆盖提示词、HTTP 透传、空串忽略与非法 400；新增文案 `__t` / `i18n-en.ts` / glossary。同步确认 本地内部文档 十项决策并记录两章重抽沿用同一参数。

## 2026-12-30 · 剧本库支持删除剧本（二次确认）

- **需求**：剧本库与介绍页无法删除不需要的剧本。
- **改法**：新增 `Repo.deleteScript(scriptId)`（单事务清理 `search_fts / inner_monologues / director_drafts / summaries / turns / state_snapshots / events / branches / characters / locations / chapters / scenes / lore_entries / threads / facts / scripts`，保留 `settings` 与其他剧本）与 `DELETE /api/scripts/:id`（存在校验 404、脚本锁、清理同剧本自动演出标记）；首页每张卡片右上新增 `.script-delete`「删除」按钮（不触发卡片单击 / 双击），介绍页新增「删除剧本」；点击后弹出 `role=dialog` 二次确认弹层，说明将永久删除全部内容、不可撤销，列出取消 / 确认删除，删除中禁用按钮并显示「删除中…」、失败回显，成功后刷新列表并 toast「已删除剧本《标题》」。新增 `tests/script-delete.test.mts`（删除清空全部附属表、分支快照、FTS，保留另一本剧本；重复删除 / 不存在 404）。`npm test` / `typecheck` / `build:web` 通过，浏览器实测首页删除与取消流程。

## 2026-12-30 · 抽卡进度弹层为每个阶段补充说明文字

- **需求**：抽卡进度层只有 4 个阶段名（读灵感种子 / 写公开引子与人物公开简介 / 搭第一场 / 分离隐藏真相），用户不清楚每一步具体在做什么、现在进行到哪儿。
- **改法**：每个阶段改为「序号 + 阶段名 + 状态徽章（已完成 / 进行中 / 等待中）+ 一句说明」——分别说明理解题材基调与输出语言、写标题/前提/介绍/文风与人物简介、安排第一场地点时间氛围目的与在场人物、生成隐藏事实/线索/秘密/揭晓节奏并校验不泄露；弹层顶部新增动态状态行按 SSE `phase` 显示当前动作（整理灵感 / 第 1 次调用生成公开区 / 第 2 次调用分离隐藏真相 / 校验隔离与引用并可能重试 / 收尾整理）；`aria-live` 播报；新增文案补齐 `__t` / `i18n-en.ts` / glossary。

## 2026-12-30 · 重抽进行中仍可点「下一步」进入后续步骤

- **现象**：第 2 步重抽（如重抽公开引子）期间底栏「下一步：选择我的角色」仍可点击，可在请求未返回时进入第 3/4 步。
- **根因**：防重入只拦了重抽按钮本身（`doRedraw` 的 `redrawing` 判断与工具栏按钮 disabled），底栏下一步 / 上一步、步骤条与第 4 步发布按钮没有绑定 `redrawing`；重抽期间字段也仍可编辑，可能与返回结果竞争。
- **修法**：`goStep` 在 `redrawing` 时直接返回；步骤条所有步骤、底栏「上一步 / 下一步 / 预览草案 / 创建剧本并进入第一场」、恢复上一版按钮、第 4 步主按钮均在重抽中禁用，下一步按钮重抽时显示「重抽中…」并 `aria-busy`；第 2 步编辑区用 `<fieldset disabled={!!redrawing}>` 锁住输入与锁定按钮；补 `.ws-fieldset` 样式；`npm run typecheck` / `npm test` / `npm run build:web` 通过。

## 2026-12-30 · 剧本工坊隔离校验误报、relatedRefs 填地点 ref、支持指定生成模型

- **现象**：真实模型抽卡报 `公开引子中出现了隐藏真相内容（公开 / 隐藏隔离校验未通过）`；另有 `线索 relatedRefs 引用了不存在的人物：l2`；工坊无法在页面里指定生成模型。
- **根因**：① 隔离校验用「任意连续 ≥8 字重合」即判泄露，模型在隐藏备注里自然复用一句公开介绍短句（8 字，占长备注 <15%）被误报；② 模型把地点 ref `l1/l2` 填进 `relatedRefs / knownByRefs`（应只填人物 ref）；③ 工坊固定用 summaryModel，无请求级模型参数。
- **修法**：隔离判据改为「隐藏文本 ≥8 字时最长连续公共子串 ≥6 字且覆盖 ≥60%；<8 字时 ≥80% 覆盖 / 整段包含」，公开描写短句复用不再误报，整段/大面积搬运隐藏事实仍拦截；生成归一化后用 `sanitizeWorkshopHiddenRefs` 过滤 `knownByRefs / relatedRefs` 仅保留 cast ref，公开区引用错误用 `workshopPublicRefErrors` 单独重试公开区，提示词明确 relatedRefs 只能填人物 ref 且不要照抄公开句；`draw / redraw / publish` 支持可选 `model`（校验字符集与长度，OpenAI 适配器 `req.model || summaryModel || scribeModel || stageModel`，发布记入 `workshop.model`）；前端 Step 1 新增「生成模型（可选）」输入（settings 三档模型 datalist 建议，`localStorage["lsp-workshop-model"]`），抽卡 / 重抽 / 发布透传。真实模型 3 个 seed 实测重跑 3/3 通过（约 47–50 秒/次）；新增回归测试（短句复用不误报、窄 ref 清洗、公开区引用错误、模型透传与非法模型 400）。

## 2026-12-30 · 剧本工坊抽卡报「重复的 ref：f1」/「f2」

- **现象**：真实模型抽卡失败，报 `剧本工坊草案校验未通过：重复的 ref：f1；重复的 ref：f2`。
- **根因**：校验把所有 ref 放在同一个全局集合里判重，模型给公开事实（`starterFacts`）和隐藏事实（`hidden.facts`）都编了 `f1`/`f2` 时被误判重复；发布映射也共用一张 `refToId` Map，同名 ref 会互相覆盖导致 knows / 事实 id 串号。
- **修法**：ref 改为按集合命名空间判重（地点 / 人物 / 设定 / 公开事实 / 隐藏事实 / 线索 / 秘密各自唯一，同集合内重复仍拒绝）；发布按集合各建独立 id 映射（castIds / locIds / starterFactIds / hiddenFactIds / threadIds / loreIds），场景 / knows / 关联人物 / 地点正确翻译；模型生成归一化时对不作为引用目标的集合（公开事实、设定、隐藏事实、线索、秘密）内部重复 ref 自动去重（`f1,f1 → f1,f2`），公开区 cast / 地点重复 ref 直接触发重试；新增回归测试（跨集合同名 ref 校验通过、发布 id 不串、同集合重复仍拒绝、归一化自动去重）。

## 2026-12-30 · 剧本工坊自定义题材 / 基调选中后文字颜色异常

- **现象**：添加自定义题材 / 基调并自动选中后，自定义 chip 文字变成深色（选中色 `--accent-ink`）却仍落在透明深色底上，几乎看不见；未选中项也随包装容器继承色不一致。
- **根因**：`.ws-chip-wrap .ws-chip { background: transparent }` 与 `.ws-chip.on` 同优先级且写在后面，覆盖了选中态的亮金背景；颜色仍取 `.ws-chip.on` 的 `--accent-ink`，造成深色字配透明深底。
- **修法**：自定义 chip 的选中态上移到包装容器 `.ws-chip-wrap.on`（亮金底 + `--accent-ink` 文字 / 边框 / 删除按钮），内部 chip 与删除 `×` 继承 `color: inherit`；未选中时包装与 chip 使用 `--text-2`；删除按钮 hover 仍为危险色。`npm run typecheck` / `npm run build:web` 通过。

## 2026-12-30 · 剧本工坊题材 / 基调支持自定义与删除

- **需求**：工坊第 1 步题材 / 基调内置建议太少，无法输入自己的题材与基调。
- **改法**：第 1 步题材 / 基调 chip 组新增自定义输入 +「添加」（回车也可提交）；自定义项保存到 `localStorage["lsp-workshop-custom-genres"]` / `["lsp-workshop-custom-tones"]`（各自最多 12 条），显示为可选中 chip 并带可删除 ×（删除同时从已选 seed 中移除）；内置建议与自定义项不重复；题材最多选 2 个（已满时只添加到可选列表并提示），基调最多选 1 个（添加即选中）；自定义值按用户数据处理不翻译，界面新增文案补齐 `__t` / `i18n-en.ts` / glossary。

## 2026-12-30 · M4 剧本工坊（MVP）

- **新增**：独立全屏五步流程 `AI 剧本工坊`（灵感种子 → 抽卡结果 → 我的角色 → 草案预览 → 进入第一场），首页「新建剧本」增第三入口；未确认前不写正式库，抽卡（公开区 + 隐藏区 2 次 `summaryModel` 调用，SSE 阶段进度 / 取消）、单区 / 整卡重抽（`generatedBaseline` 判定已编辑、locks 保留、上一版恢复 ≤3）、本地草稿 `localStorage["lsp-workshop-drafts"]`（≤3 份、离开确认、发布后清除）。
- **数据与边界**：`packages/engine/src/workshop.ts`（零 IO）：`normalizeWorkshopSeed / normalizePublicDraft / normalizeHiddenDraft / validateWorkshopDraft / detectPublicLeak / enforceWorkshopPlayable / buildWorkshopPublicPreview`；公开 / 隐藏隔离校验先 mask 人物名 / 地点名 / starterFacts 再按 ≥8 字重合或 ≥80% 覆盖判定；`playable` 确定性派生（不知情者优先 lead）；隐藏事实可达性 warning 非阻断；秘密区分 `subjectRef`（可为 playable）与 `knownByRefs`（不含 playable）；所有 cast 初始 knows 含全部公开事实 + 自己名下隐藏事实。
- **服务**：`packages/server/src/workshop.ts`（`drawWorkshopDraft / redrawWorkshopDraft / publishWorkshopDraft`）、`llm.ts`（`performWorkshopPremise? / performWorkshopTruth?` 提示词与 OpenAI 适配器 90s 超时、脚本化确定性草案）、`server.ts` 新增 `POST /api/workshop/draw`（SSE 或 JSON）、`/redraw`、`/validate`、`/publish`（校验 → `draftId` 幂等返回已有 → 事务 `createScript` 建 1 章 1 场 + 人物 / 地点 / 设定 / 线索 / 事实 / 初始 knows + `profile.privateNotes`，0 回合 0 事件）；`ScriptMeta` 新增 `source: "manual" | "demo" | "workshop"` / `tags` / `workshop`（meta JSON，schema 仍 v8），`PATCH /api/scripts/:id` 支持 `tags`；`package.ts` 白名单 / manifest / 导入往返保留 `source / tags / workshop`。
- **前端**：`packages/web/src/workshop.tsx` + `styles.css` `.ws-*`（夜幕 / 纸页、1440 / 1024 / 768 / 390 响应式、reduced-motion）；编辑器「剧本信息」增标签、「人物」Tab 增 `privateNotes` 编辑；首页与剧本资料显示 `source / tags`；全部新文案 `__t` + `i18n-en.ts` + glossary。
- **测试**：新增 `tests/m4-workshop.test.mts`（纯函数 / 隔离 / playable / 提示词 / HTTP JSON+SSE / 重试 / 重抽保留 / 校验 / 发布事务与幂等 / `.lspkg` 往返）；`npm test`、`npm run typecheck`、`npm run build:web` 通过。

## 2026-12-30 · 状态栏角色卡「已知」改为分条折叠列表

- **现象**：状态栏角色卡把几十条「已知」事实用「；」拼成一整段，阅读累、卡片被撑得很长。
- **修法**：新增 `KnownFacts` 组件与 `.char-known*` 样式：独立分隔区 + 条数计数，逐条圆点列表（11.5px / 1.65 行距、可断词），默认显示前 3 条，超过时显示「展开全部（{0} 条）」/「收起」按钮（`aria-expanded`，每卡本地 state，不写库）；我的视角下他人卡 `masked` 仍不显示已知；i18n 新增「展开全部（{0} 条）」英文与 glossary，同步 DESIGN / AGENTS。真实浏览器验证列表条数、展开 / 收起切换与无横向溢出。

## 2026-12-30 · 「活状态」更名「状态」并支持调整状态栏宽度

- **需求**：顶栏与右栏标题「活状态」易与人物状态混淆；右栏固定 344px，长内容或小屏时无法按需调宽。
- **改法**：界面文案「活状态」统一改为「状态」（顶栏按钮 / 右栏标题 / 无障碍标签 / 空场提示 / tooltip / 检查器说明 / 演示剧本提示；英文为 Status）；新增 `packages/web/src/rail-width.ts`（宽度纯函数：默认 344、280–680、随视口给左栏 274px + 舞台 560px 留空、`localStorage["lsp-rail-width"]` 解析），`.workarea` 第三列改用 `--rail-width`；右栏左边缘 `.rail-resizer`（`role=separator`）支持鼠标 / 触屏拖动、键盘 ←/→ ±16（Shift ±48）、Home/End、Enter 或双击复位默认，拖动中直接改 CSS 变量不触发整页重渲染、松手写入 state 与 localStorage；窄屏 ≤1240 不显示拖动条并保持抽屉 `min(350px, 92vw)`；新增 `tests/m3-rail-width.test.mts`。真实浏览器验证（1440）：默认 344、拖动到 444 时舞台宽度 822→722 即时联动、←/→ ±16、双击复位 344、刷新后保留 424、End/Home 夹到 606/280、窄屏 1100 为固定 350 抽屉且拖动条隐藏、回到 1440 恢复 424，全程无横向溢出。

## 2026-12-30 · 进入剧本 / 切换场次不自动定位到最新回合

- **现象**：新进入剧本（包括重新进入、切场次 / 分支）时舞台滚动条停在旧位置，需要手动滚很久才能看到最新对话；自动演出完成后也看不到最新回合。
- **根因**：舞台只在存在流式草稿（`autoRunPreview` / `stagePreview`）且 `autoRunNearBottomRef` 为 true 时设置 `scrollTop`，进入舞台与快照加载后从未滚动；流式贴底还受 CSS `scroll-behavior: smooth` 影响而滞后。另外场次按钮直接调用 `setSceneId` 未同步 `sceneIdRef`。
- **修法**：新增 `scrollStageToBottom()`（临时覆盖平滑滚动、即时滚到底）与 `pendingStageScrollRef`：进入舞台 / 切剧本 / 切场次 / 切分支时把“贴近底部”重置为 true 并挂起贴底，`loadSnapshot` 成功且用户原本在底部附近（或刚切换上下文）时置位，由 `useLayoutEffect([view, snap, sceneId])` 在 DOM 提交后滚到最新；流式草稿与快照刷新（普通回合与自动演出 `turn` 后）在 `autoRunNearBottomRef` 为 true 时跟随贴底，用户向上翻阅历史时不抢滚动；场次按钮改用 `setSceneNow` 同步 `sceneIdRef`。真实浏览器验证（临时数据副本 + 慢速流式 mock）：进入与重新进入后距底 0；滚到顶部后自动演出草稿与完成后仍停在顶部；底部启动自动演出与普通对话在流式与完成后距底 0；`npm test` / `typecheck` / `build:web` 通过。

## 2026-12-30 · 自动演出草稿输出后的长停顿（收尾建议 / 阶段反馈）

- **现象**：自动演出实时草稿最后一个字输出完后，页面会停顿很久才出现正式回合，感觉像在渲染页面。
- **根因**：停顿来自草稿之后的非流式 LLM 调用：场记 `performScribe`（本机最近几轮 completion tokens 远超主演出：stage 约 560–940，scribe 约 2200–2700），以及 `stopOnGoal` 下 `askWrapHint` 的收尾评估——旧逻辑连达到 `maxTurns` 的最后一回合也会先调用收尾建议、后判断上限；期间通知只显示「场记校验中…」，没有耗时反馈。实测快照接口 237KB 约 78ms，前端刷新不是瓶颈。
- **修法**：自动循环先判断 `turnsRun >= maxTurns` 再决定是否调用 `askWrapHint`（最后一回合不再多调一次，reason 仍为 `max`）；未达上限的收尾评估发 `phase { phase: "wrap-hint" }`，前端显示「正在评估是否可收尾…」与当前阶段已等待秒数（`AutoRunElapsed`，每 0.5s 刷新，阶段切换 / 回合完成时重置）；场记提示词要求 evidence 只摘约 8–30 字原句、不要额外说明字段；停止条件说明改为「除最后一回合外」。新增 `M3 自动演出 ⑥` 回归测试，同步 i18n 词条 / glossary / README / DESIGN §19.12 / AGENTS。

## 2026-12-30 · 场记多余字段与 evidence 轻微抄写误差容错

- **现象**：自动演出第 2/3 回合因「操作包含未知字段：evidence_note；evidence 未在本轮正文中找到：进来的人还没出来」整轮 `state-rejected`，自动演出按 `error` 停止；实际正文是「进**去**的人还没出来」，模型多写了一个 `evidence_note` 并抄错一个字。
- **根因**：严格的未知字段校验直接拒绝模型常见的附加说明字段；evidence 只做逐字 `includes`，单个形近/同音字抄错就整批拒绝。
- **修法**：引擎新增 `sanitizeModelOperations`，在 `TurnRunner` 场记校验与回合重算前丢弃模型操作顶层及 op 内的未知字段（校验器对归一化结果仍严格拒绝未知字段）；evidence 判定增加去空白/标点匹配与近似定位（3 字种子候选窗口 + 编辑距离 ≤1，≥14 字时 ≤2，仅 4–40 字证据），明显编造仍报 `evidence-not-found` 并整批拒绝；事件只保存归一化后的操作。新增引擎单测（`P2-1 补`）与自动演出端到端回归（`M3 自动演出 ⑤`）。

## 2026-12-30 · 连续自动演出实时流式输出

- **现象**：自动演出进行中页面只有一个 spinner，用户看不到 AI 正在生成什么，反馈很差。
- **根因**：`auto-run` SSE 只在每回合完成后发 `turn` 事件；`TurnRunner` 已有 `onStagePreview` / `onPhase` 流式能力，但自动演出循环未接入。
- **修法**：`server.ts` 自动演出每回合传 `onStagePreview`（40ms 节流 + 结束补发）与 `onPhase`，SSE 新增 `stage-preview { index, maxTurns, preview }` 与 `phase { index, maxTurns, phase }` 事件；前端 `AutoRunNotice` 将草稿实时交给父级 `autoRunPreview` 渲染在舞台回合流底部（`.auto-run-stage-stream`，贴近底部时自动贴底滚动），并在通知框内 `.auto-run-live` 同步显示限高实时草稿；`phase` 显示主演出 / 严格角色 / 场记校验阶段；正式 `turn` 到达或停止 / 失败 / 卸载时清空草稿并保留已写入的正式回合。草稿仅展示、不入库。

## 2026-12-30 · 连续自动演出改为右上角通知

- **现象**：连续自动演出使用居中模态弹层，运行中只显示 spinner 与停止按钮，整屏被遮挡且弹层内大面积空白（通用 `.boot` 的 `min-height: 100vh` 被套进 `Modal`）。
- **根因**：把设置 / 进度 / 结果 UI 直接放进通用模态弹层，并复用了整页启动样式。
- **修法**：改为 `AutoRunNotice`（`section.auto-run-notice`，固定右上角、非模态、无遮罩/焦点陷阱）：设置（最大回合、目标达成停止）、进度、停止按钮、结果、可收尾建议与错误全部显示在通知框内；运行中只保留「停止自动演出」、不显示关闭按钮，设置/结束阶段可关闭；新增紧凑 `.auto-run-progress` spinner 与通知样式、移动端适配与 reduced-motion；同步 i18n 与 README / DESIGN §19.12 / AGENTS 描述；完成态文案使用中性友好措辞（「已按设定的回合数完成」「已按你的操作提前结束」等，移除「停止原因 / 自动演出已停止」表达；仅真正 error 时显示错误横幅与「本轮未能完成」）。

## 2026-12-30 · 代码审计修复（依据 本地审计记录）

### 安全与信任边界（引擎 / 服务端 / 导入）
- **P0-1 原型链 ID 污染**：现象：`__proto__` / `constructor` / `prototype` 作为角色、事实、线索等 id 可污染 `Object.prototype`，并随缺省字段持久化到数据库；根因：状态容器与查找用普通对象且全链路无 id 白名单；修法：状态容器改用无原型/安全键值语义，全链路拒绝保留键与非法 id，`.lspkg` 导入与事件重放再加一道校验，并补回归测试。
- **浏览器上下文写请求收紧（集成补记）**：现象：无 body 的浏览器式写请求可省略 Content-Type 走默认动作；根因：Content-Type 校验只在有 body 时执行；修法：凡带 Origin/Referer/Sec-Fetch-Site 标记的写请求即使无 body 也必须显式 JSON Content-Type，前端所有写请求统一带 `application/json`，补回归断言。
- **P1-5 本地 HTTP 无 Host/Origin/Content-Type 校验**：现象：任意网页可用 `text/plain` 跨站 POST 写数据，DNS rebinding 可读全量；根因：服务端不校验 Host / Origin / Content-Type；修法：Host 白名单（`127.0.0.1` / `localhost`），写请求校验同源 `Origin`/`Referer`/`Sec-Fetch-Site` 并要求 `application/json`，默认请求体上限 8MB，413 后关闭连接，非法百分号编码 400、未知资源 404，不回显内部 SQL 错误。
- **P2-14 API key 入库**：现象：界面保存的密钥明文写入 SQLite settings 表，与 AGENTS「不入库」矛盾；根因：`saveModelSettings` 持久化 `apiKey`；修法：API key 不再入库，只读 `.env.local`/环境变量或当前进程内 per-Repo 内存覆盖（重启后失效，stored settings 只存非密钥字段）；同步测试与 README/AGENTS。
- **P1-3 / P1-4 `.lspkg` 完整性与压缩炸弹**：现象：manifest 可删改、未列文件（含未声明的 `persona.json`）照常生效；先整包解压再判断 64MB，存在内存放大；根因：缺少必填文件集合/未知文件校验，解压无过滤；修法：manifest 必填文件精确校验、未知/未列文件一律拒绝；解压前按中央目录 `originalSize` 做单文件与累计上限检查并按白名单解压。
- **P2-6 / P2-8 导入字段校验与不可信内容渲染**：现象：场景/人物等 PATCH 可写入非法枚举与悬空引用，导入 turns/blocks 未校验；不可信包内容可借样式/外链进入 UI；根因：路由透传 body、缺少白名单与引用校验、前端渲染未限制；修法：PATCH 与导入统一白名单/枚举/长度/引用校验，前端渲染白名单化并禁外链与危险样式。

### 回合 / 状态 / 校验（引擎与服务端）
- **P1-1 retry 丢状态**：现象：retry 先回滚旧回合再生成，新回合失败会丢失旧状态并吞掉回合后的用户事件；根因：调用模型前先改状态；修法：先生成并校验新回合与场记操作，成功后才原子替换旧回合事件；回合之后已有新事件时拒绝 retry。
- **P1-2 removeFact 撤销丢 knows**：现象：撤销 `removeFact` 只恢复事实，角色 `knows` 永久丢失；根因：逆向操作未恢复 `knows`；修法：撤销时恢复各角色原 `knows` 并补测试。
- **P2-1 校验链静默放行**：现象：空正文 / 空 cast / 畸形场记 / 失败空回合仍可落状态；根因：正文为空时跳过 evidence 包含检查、空 cast 跳过在场校验、场记非数组被当作空操作；修法：model 来源要求正文非空且 evidence 为子串，拒绝空舞台与畸形场记，空 cast 仍执行死者/在场校验，recompute 先走 `normalizeEditedBlocks`。
- **P2-2 上下文预算与必带语义**：现象：实际注入超总预算、裁剪顺序被破坏；根因：剩余预算与各段配额记账不一致；修法：统一 `remaining` 严格扣减、不超总预算；必带 1/2 段（规则、场次卡）超分项上限时按上限截断并记入 `manifest.dropped`（必带 1–4 永不整段删）。
- **P2-3 撤销/重算覆盖后续值**：现象：撤销旧 op 会覆盖后续新值、单 op 逆操作不完整、recompute 抹掉回合后的 user 事件；根因：以事件前状态生成逆操作且无条件回滚；修法：按 op 执行前状态/当前状态补偿生成逆操作，旧 op 目标已被后续事件改变则报冲突；`setRelationship` 完整可逆（含移除原不存在的关系）；`recompute`/`retry` 在回合后已有新事件时拒绝（409）。
- **P2-4 并发与幂等**：现象：并发回合可产生重复回合序号、重复结束本场、结束本场期间仍落库、收尾建议突破每场 3 次上限；根因：`await LLM` 前后无预留/互斥/唯一约束；修法：回合序号与场次状态做唯一约束/事务互斥与二次校验，收尾建议在途评估计入上限。
- **模型 addFact 不覆盖既有事实**：现象：模型可用 `addFact` 改写既有世界真相；根因：`addFact` 无存在性校验；修法：model 来源 `addFact` 遇已存在 factId 报 `fact-exists` 并整批拒绝；user/system 显式操作允许修订。
- **P2-5 请求体上限与 413 连接处理**：现象：传图端点 413、相同体积封面 200，413 后连接状态异常；根因：各端点上限不一致、未先检查 Content-Length 且未排空/关闭；修法：统一默认 JSON 请求体上限 8MB（传图端点按需放宽），先检查 Content-Length，超限返回 413 并 `Connection: close`。
- **P2-7 strict 下 swipe 绕过隔离 / apply 不复核**：现象：strict 模式 swipe 复用全知 `manifest.systemText`，`swipe/apply` 可写入未校验的非法舞台块；根因：swipe 生成未走逐角色隔离、apply 未复核；修法：strict 下 swipe 逐角色隔离生成（不复用全知上下文），apply 与正文编辑共用 `normalizeEditedBlocks` + `validateStageBlocks(stateBeforeTurn, userOnly)`；strict 单人调用允许空 `blocks` 表示沉默。
- **P2-12 章摘要分支混用**：现象：在分支 B 生成章摘要时混用主线场摘要却标注 B 区间；根因：场摘要查询未按分支；修法：章摘要素材与区间统一取当前分支。
- **P2-13 多步写入非原子**：现象：失败请求留下半截数据；根因：多步 repo 写入未包事务；修法：相关写入包入事务，失败回滚。

### 前端 / i18n（web）
- **P2-8 / P2-9 / P2-10 / P2-11**：导入内容渲染白名单化（禁外链/危险样式）；请求令牌丢弃过期响应，修复视图串写、事件面板陈旧、全部撤销跳过已撤销项与逐项错误处理、重生成透传 `view`、StrictMode 下 AutoRunModal 假卡死、输入草稿跨剧本残留、可访问性与移动端溢出；CHARX 重复条目资源放大与本地包读取预检。
- **P3 i18n**：补齐使用点 `__t`（映射 / JSX / CSS content）、英文 intro 兜底块前缀、语言切换 toast 等文案入词表；i18n 测试扩展到命名占位符、JSX 属性/文本与映射引用（详见 `docs/i18n-glossary.md` 与 tests）。

### 测试 / 工具 / 文档
- **P2-15 类型检查与来源审计**：`tsconfig.json` 的 include 改为覆盖 `tests/**/*.mts` 与 `scripts/**/*.mts`（`scripts/audit-source.mts` 隐式 any 已修；测试类型错误在集成阶段修复）；`scripts/audit-source.mts` 扩展扫描 ST 的 `public/scripts`、`public/locales`、`public/css`、`public/lib`、`src`、`default`、`tests`，跳过二进制与 >2MB 文件并输出统计。
- **文档与工程卫生**：清理 README / ROADMAP / docs/DESIGN / AGENTS 中的精确测试计数并修正漂移（README schema v8 与 tests 清单、ROADMAP 勾选 M2-3 与 `.lspkg` 封面读取、DESIGN 顶部状态更新并新增 §21 行为决策）；`.env.example` 补 `LIVING_STAGE_TEMPERATURE` 与 `LIVING_STAGE_LLM=scripted`；`.gitignore` 整体忽略 `data/`（保留 `data/.gitkeep`）；新增 `CHANGELOG.md`。
