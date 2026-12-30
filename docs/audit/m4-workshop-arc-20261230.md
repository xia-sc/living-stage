# M4 剧本工坊「两章 · 完整弧光」真实模型冒烟记录（2026-12-30）

> 目的：验证两章完整弧光 3 阶段生成（公开引子 → 章节与场次 → 隐藏真相 / 终局）在真实模型下的结构、引用、隔离、playable 与终局可达性。
> 环境：本机 `.env.local`（OpenAI 兼容网关，模型走 summaryModel 档位，`deepseek/deepseek-flash`）；内存 SQLite，未修改 `data/`。
> 调用方式：`drawWorkshopDraft(repo, makeLlm(repo), seed)`，seed.length = `two_chapter_arc`，rating `teen`，language `zh`。

## 1. 固定输入

| # | 题材 / 基调 | 灵感种子 |
| --- | --- | --- |
| 0 | 海港悬疑 / 冷峻克制 | 两章海港悬疑：一位年轻记录员要查清退潮钟声背后的旧案。 |
| 1 | 山野志怪 / 温柔奇想 | 深山客栈的雨夜故事，两章内从怪事走向温暖收束。 |
| 2 | 民国奇谭 / 荒诞幽默 | 两块大洋买来一只会记账的旧怀表，引出两章荒诞追逐。 |

## 2. 结果

| # | 耗时 | 标题 | 章 / 场 | 人物 playable | 终局（hidden ending 开头） | warnings | 校验 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | 63s | 退潮钟 | 2 章：3 + 3 场（ch1 s1 hook → s2 setup → s3 turn；ch2 s4 turn → s5 climax → s6 resolution） | c1 | 「真正结局：凌晨潮水回到防波堤下。苏晚的抄本分成两份…」 | 0 | 通过 |
| 1 | 64s | 听雨居多出来的一位客人 | 2 章：3 + 3 场（同上节拍） | c1 | 「天亮前最后一更，阿萤把多出来的那副碗筷摆到桌子正中…」 | 0 | 通过 |
| 2 | 76s | 两块大洋，一只会记账的旧怀表 | 2 章：3 + 3 场（ch1 hook/setup/turn；ch2 setup/climax/resolution） | c1 | 「那只表不会记账。四十年前，望江楼前班主沈雁行遭了难…」 | 0 | 通过 |

- 三次生成全部通过 `validateWorkshopDraft`：2 章、每章 2–3 场、场次 ref 全局唯一（`s1..s6`）、终章末场 `beat=resolution`、`hidden.ending.text` 非空、`hidden.revealPlan` 全部指向存在的章 / 场（`ch1/s1`、`ch1/s3`、`ch2/s4`、`ch2/s5` 或 `ch2/s6`）、公开 / 隐藏隔离 0 泄露、所有 cast / location 引用合法、`playable` 角色不知情且第一场在场。
- 单次抽卡 63–76 秒（包含 3 次模型调用，实际首次生成均一次通过，未触发阶段重试）；可在 UI 成本提示「30–60 秒」的合理上界附近，后续可考虑把提示调为 30–80 秒（不阻断验收）。

## 3. 确定性检查与自动化覆盖

- 新增 `tests/m4-workshop-arc.test.mts`（4 组）：纯函数两章归一化 / 校验 / 隔离（章节梗概与 ending 泄露）/ playable 第一场兜底 / ending 可达性 warning / 提示词；HTTP 抽卡 3 次调用、SSE phase 顺序 `understand → premise → scenes → truth → validate → done`、缺 `performWorkshopScenes` 返回 501（轻量仍可用）、章节 / 隐藏阶段重试、`{{USER}}` 三阶段透传；重抽（章节场次锁、整场锁、不调用 premise、场次数不一致 422、hidden ending 锁）；发布（2 章 5 场、open、0 回合 0 事件、ending / revealPlan 映射真实 id、幂等、`.lspkg` 往返、篡改泄露 422 不落库）。
- 原有 `tests/m4-workshop.test.mts` 已更新为 draft v2 轻量 fixture 并保持通过；`tests/script-delete.test.mts`、`tests/m3-i18n.test.mts` 等全量测试通过。

## 4. 观察

- 真实模型稳定按 2 章 × 3 场输出，并自然包含 hook / setup / turn / climax / resolution 节拍；终局真相落在 `ending` 且与隐藏事实一致，隔离校验无误报。
- `packages/server/src/workshop.ts` 的重抽合并会保持已锁定的章标题 / 场次目标 / 整场 / ending；章节结构异常时返回 422 并保留原草案。

## 5. 人工复核

- 结构与一致性：自动校验通过（章场数量、节拍、引用、隔离、playable、ending / revealPlan 映射）。
- 正文质量：本次冒烟仅做结构 / 校验 / 耗时记录；逐字文风、两章因果连贯性与终局惊喜度的主观评分建议由产品 owner 抽样阅读三份输出后再补充（本记录不代填主观评分）。
- 已知边界：`hidden.ending` 与 `revealPlan` 仅存 `ScriptMeta.workshop`（作者 / 导出元数据），不注入游玩提示词；终局一致性依赖隐藏事实 / 线索备注被 NPC 知道（可达性 warning）。
