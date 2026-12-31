# PERF-1 收尾规划：同 seed 模型对比 + truth 并行拆分评估（2026-12-31）

> 目标：把工坊轻量抽卡（当前 ~45 s）与两章弧光（~65 s）再降一档，同时不降低校验通过率与生成质量。
> 前置数据：[docs/audit/2026-12-31-perf-round2.md](audit/2026-12-31-perf-round2.md)（轻量 45.1 s = premise 16.1 s + truth 29.0 s；弧光 65.2 s = premise 15.9 + scenes 19.2 + truth 30.1，模型 `deepseek/deepseek-flash`）。宿主规划见 [docs/PERF-PLAN.md](PERF-PLAN.md)。
> 原则：**先换更快的模型，再决定是否拆并行**；任何优化都必须经过现有归一化 / 隔离 / playable / 引用 / 校验，且不新增 schema、不改 SSE 阶段契约、不破坏单调用回退。

## 现状判断

- 轻量抽卡是 **2 次串行**：`premise → truth`；两章是 **3 次串行**：`premise → scenes → truth`。`premise` 与 `truth` 有依赖（truth 需要公开引子），`scenes` 也依赖 `premise`，所以整阶段无法任意并行；唯一可并行的是 **truth 内部互不依赖的输出分组**。
- `truth` 单次 ~29–30 s，占轻量总耗时 ~64%；输出包含两组天然可分离内容：
  1. **核心秘密组**：`facts` / `threads` / `secrets`（谁瞒了什么、线索真相、人物秘密）
  2. **揭晓与结局组**：`revealPlan`（+ 两章模式 `ending`），只依赖公开区章节 / 场次 ref
- 同 seed 单次延迟波动大（历史 70.6 s vs 45.1 s），必须用固定 seed × 多次运行取 P50 / P90，不能凭一次数字换模型。
- 前端已有可选生成模型与 SSE 阶段进度；模型候选见 `packages/web/src/models.ts`：`deepseek/deepseek-flash`、`opencode-go/deepseek-v4.1-flash`、`commandcode/deepseek/deepseek-v4.1-flash`、`openkodo/deepseek-v4.1-flash-1214`、`auto/deepseek-v4.1-flash-1214`。

## 阶段 M · 同 seed 模型对比（先做，预计半天内跑完）

### M0 · 基准矩阵脚本
- 新增 `scripts/perf-workshop-matrix.mts`（`npm run perf:workshop-matrix -- --real`，默认拒绝联网；只用内存 SQLite、不写 `data/`；失败 / 429 / 模型不存在记录后继续，不中断整批）。
- 固定 3 个 seed（写入脚本常量，保证可复现）：
  1. 海港悬疑：`退潮后的海港，一座没人敲的钟楼自己响起三声。`（与现有基线同 seed）
  2. 温情日常：`老城区快要关门的面包店，店主决定把最后一天的面包送给谁。`
  3. 荒诞喜剧：`市政厅突然宣布，所有居民必须给自己的影子起一个正式名字。`
  每个 seed 固定 `genres / tones / rating / language`，并记录 seed 原文与参数。
- 每个矩阵单元记录：`model / seed / mode(light|arc) / run`、`wallMs / premiseMs / scenesMs / truthMs`、各阶段 `usage`、最终 status、warnings、重试次数、首轮校验是否成功、条目数量与总字数（内容质量代理指标）。
- 输出 Markdown 表 + 汇总 P50 / P90（写入 `docs/audit/2026-12-31-perf-workshop-matrix.md` 或执行日对应文件）；不进入 `npm test`。

### M1 · 冒烟筛选（低成本）
- 4 个候选模型 + 当前基线，每个模型跑：海港悬疑 × 轻量 × 1 次（共 5 次调用链）。
- 淘汰：报错 / 不支持 / 明显慢于基线或 `truth` 无改善 / 输出校验失败的模型；记录耗时与失败原因。

### M2 · 轻量矩阵（关键决策数据）
- 通过 M1 的模型 + 基线 × 3 个 seed × 轻量 × 2 次运行（最多 24 次抽卡，预计 ~15–20 分钟；单模型串行跑，避免网关并发互相拖慢）。
- 统计每模型：轻量总耗时 P50 / P90、`truth` P50 / P90、平均 tokens、首轮校验通过率、重试率、输出字数 / 条目数。

### M3 · 两章弧光复核
- M2 的前 1–2 名 + 基线 × 1–2 个 seed × 两章 × 2 次（约 4–8 次抽卡）。
- 确认两章模式下 `scenes` + `truth` 没变慢、`ending / revealPlan` 校验通过率与基线持平。

### M · 选择标准（决策门槛）
- 优先：**首轮校验通过率 ≥ 基线（100%），且轻量总耗时 P50 ≤ 30 s（或比基线降 ≥25%）**。
- 次优：truth P50 ≤ 20 s 且轻量 P50 ≤ 35 s。
- 质量底线：无新的隔离 / 引用 / arc / ending 校验失败；条目数量不塌缩（例如隐藏事实 ≥1、两章 ending 必填）；抽查 1 条草案人工可读、与公开引子自洽。
- 只记录数据与“推荐模型”，**不静默改默认档位**（模型配置由用户设置 / `.env.local` 决定）；可更新工坊「生成模型」下拉排序、提示文案与文档推荐说明。

### M · 产出
- 实测矩阵报告；前端成本提示按新最优模型 / 现有基线再次校准；如最优模型显著更快，在 Step 1 模型提示与 `MODEL_SUGGESTIONS` 顺序中体现推荐（需 i18n 同步 + `build:web`）。

## 阶段 S · truth 拆两个并行子调用（仅当 M 阶段不达标时做）

**触发条件（满足任一）**：
1. M 阶段最优模型轻量 P50 仍 > 30 s 或 truth P50 仍 > 20 s；
2. 拆分预计让 truth 从 ~29 s 降到 ≤18–20 s，且首轮校验通过率不下降。

**拆分方式**：
- 两个子调用都输入同一份 `compactPublic` + seed（+ `userName` / `direction`，如适用），互不等待，`Promise.all` 并行：
  - **Part A `core`**：输出 `{ facts, threads, secrets }`（沿用现有 schema、数量、隔离、引用与知识边界规则）。
  - **Part B `reveal`**：输出 `{ revealPlan, ending? }`（两章模式必须 `ending.text`；只引用 `public.chapters[].ref / scenes[].ref` 与公开区事实，不引用尚未生成的 hidden ref）。
- 合并：`{ ...core, ...reveal }` 后走**同一套** `normalizeHiddenDraft → sanitizeWorkshopHiddenRefs → stripHiddenKnower → enforceWorkshopPlayable → validateWorkshopDraft`；不改任何校验强度。
- 一致性风险控制（核心风险：两半由不同调用生成，`revealPlan / ending` 可能与 `facts / secrets` 对不上）：
  - Part B 提示词要求“只依据公开区章节 / 场次与公开梗概给揭晓节奏与终局方向，不新增具体隐藏事实 ref、不写与公开区矛盾的新设定”；
  - 合并后由现有 `validateWorkshopDraft` 检查 arc / ending 可达性 / 隔离 / 引用；若失败，沿用外层 attempt 重试（只重试失败的一半或两半并行重试，实现时用确定性 mock 钉住）；
  - 人工抽查 2–3 份合并草案确认读起来自洽，再决定是否默认启用。
- 适配器接口（保持兼容，不破坏现有脚本化适配器与测试）：
  - 保留 `performWorkshopTruth(req)` 单调用为默认与回退；
  - 新增可选 `performWorkshopTruthPart?(req)`，`req.part: "core" | "reveal"`；OpenAI 适配器用同一个模型 / temperature 0.75 / 90 s 超时分别调用 `buildWorkshopTruthPrompt({ ...req, part })`；
  - 适配器缺 `performWorkshopTruthPart`（含现有脚本化适配器）→ 自动回退单调用；`runtimeScriptedAdapter` 补确定性 parts 实现供测试；
  - `generateHidden` 中：若启用拆分则并行两路，各自最多 2 次尝试；任一路最终失败则退回单调用一次（若仍失败按原 502/422 抛出），不写半份结果。
- 启用范围：
  - 只用于**初次抽卡**（`drawWorkshopDraft` 的 hidden 生成），轻量与两章都可用；
  - **不用于重抽**（`redrawWorkshopDraft` 的 hidden 区仍单调用），避免 `currentHidden` / locks 语义与拆分合并冲突；
  - SSE 阶段保持现有 `understand / premise / scenes / truth / validate / done`（truth 阶段内并行，不新增 phase），前端进度与取消 / 后台继续行为不变；取消信号传给两路。
- 量测验收：
  - truth 墙钟 ≈ max(core, reveal) + 合并校验，目标 truth P50 ≤ 20 s（从 ~29 s 降 ≥30%）；
  - 轻量总耗时 P50 ≤ 35 s、两章 ≤ 50 s；
  - 首轮校验通过率不低于单调用基线；无 schema 变更；
  - 新脚本 / 基准补充 `truth:core`、`truth:reveal` 分项耗时与 tokens（两路总 tokens 可能上升，需在报告中记录成本权衡）。
- 测试（`tests/m4-workshop*.test.mts`，全部确定性 mock / 不联网）：
  1. 提示词：拆分后两半各自 schema / 约束 / 隔离 / 引用规则完整；不出现另一半的输出要求；
  2. 并发：两路在任一路 resolve 前都已发起（mock 记录 started 顺序）；
  3. 合并与顺序：合并结果与完整 hidden 结构等价，归一化 / 引用清洗 / playable 兜底照常执行；
  4. 局部失败：单路首次失败后重试成功；两路都失败时退回单调用并成功；单调用也失败时返回原错误且不落库；
  5. 回退：适配器缺 `performWorkshopTruthPart` 时保持现有单调用行为（现有 17+ 工坊测试不改语义全过）；
  6. 重抽 hidden 仍走单调用、locks 保留不变。

## 实施顺序与工作量

| 步骤 | 内容 | 工作量 | 产出 |
| --- | --- | --- | --- |
| 1 | `scripts/perf-workshop-matrix.mts` + seed 常量 + 汇总表 | S–M | 可重复矩阵工具 |
| 2 | 跑 M1 → M2 → M3 并写 audit 报告 | S–M（等待时间为主） | 模型对比数据与推荐结论 |
| 3 | 决定是否进入阶段 S（对照门槛） | S | 决策记录（写回本文件 / PERF-PLAN） |
| 4 | （条件性）实现 truth 拆分 + 适配器 + 回退 + 测试 | M | 代码 + 测试 + 实测 |
| 5 | 更新工坊提示 / 推荐模型说明 / i18n / 文档、`build:web` | S | UI 与文档同步 |

## 明确不做 / 边界

- **不并行 premise → truth / scenes → truth**：有真实数据依赖，不能为速度破坏校验与引用关系。
- **不并行主演出与场记、不改变隔离 / playable / 引用 / evidence 校验**：与既有红线一致。
- **不在重抽路径引入拆分**：locks 与局部合并复杂，收益主要在初次抽卡。
- **不把两个并行子调用直接当最终草案**：必须先合并再走现有完整校验与人工可编辑流程，发布前仍不写库。
- **不静默改用户模型默认值**：模型对比只给推荐与前端提示，默认档位仍由用户设置。
- **不为了延迟牺牲质量**：若拆分后校验通过率下降或人工抽查不自洽，保留单调用方案并只采用更快的模型结论。

## 执行结果（2026-12-31）

- **阶段 M 已完成**，详见 [docs/audit/2026-12-31-perf-workshop-matrix.md](audit/2026-12-31-perf-workshop-matrix.md)：
  - M1 冒烟：commandcode（101.5 s）与 auto（78.5 s）淘汰；opencode-go、openkodo 与 deepseek 进入 M2。
  - M2 轻量矩阵（3 seeds × 2 次）：deepseek/deepseek-flash 6/6 成功、首轮 100%、墙钟 P50 40.3 s、truth P50 17.7 s，全面领先或持平；openkodo 首轮仅 67%、P90 78.4 s；opencode-go P50 54.3 s。**不换模型**（保持 deepseek/deepseek-flash）。
  - M3 两章弧光（deepseek，4 次）：单调用成功 4/4、首轮 50%（1 次 scenes 重试 + 1 次 premise 重试）、墙钟 P50 65.9 s / P90 81.5 s、truth P50 24.4 s。
- **阶段 S 已评估并否决**：按本规划临时实现 `performWorkshopTruthPart` 两路并行后实测——轻量 harbor 40.8 s（单调用 38.6 s，truth 23.7 vs 22.5 s）、两章 P50 60.1 s（单调用 65.9 s，差值在波动内；truth P50 25.2 vs 24.4 s），但平均 tokens 26,089 vs 18,510（+41%）。延迟下限由单次调用固定开销主导，拆分无稳定收益且增加 token 成本与维护面，**实验代码与拆分测试已回退，只保留单调用**。
- **PERF-1 结论**：模型与 truth 并行两个方向均已完成验证；保持单调用与当前默认模型，矩阵脚本（`npm run perf:workshop-matrix -- --real --stage m1|m2|m3`）留作后续新模型复测。
