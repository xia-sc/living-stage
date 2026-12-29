# 幕间 / Living Stage

独立本地的 AI 互动叙事软件（工作名「幕间」）。本地运行、数据自持，可导入通用 CCv3 角色卡；把叙事单位从「聊天气泡」改为「章 → 场 → 舞台演出」，把人物状态从静态设定改为**事件流投影的可追溯事实**，压缩只压对白原文、不压状态，因此长程游玩不会压缩后失忆。

**顶层单位叫「剧本」（Script）**：就像 ST 用「角色卡」封装一组人设，幕间把章、场、角色、地点、设定、线索、事实、回合与事件都装进同一本剧本；界面、文档、代码与数据库统一使用「剧本 / Script / `scripts` / `scriptId`」。

## 文档与规矩

- 设计方案：[docs/DESIGN.md](docs/DESIGN.md)
- 路线图：[ROADMAP.md](ROADMAP.md)
- M1 UI 原型（已定稿）：[design/prototype/index.html](design/prototype/index.html)（说明见 [design/prototype/NOTES.md](design/prototype/NOTES.md)，设计系统见 `design-system/living-stage/`）
- 项目规矩（含借鉴边界与版权红线）：[AGENTS.md](AGENTS.md)
- 来源重合审计记录：[docs/audit/2026-12-29-st-overlap.md](docs/audit/2026-12-29-st-overlap.md)

**版权红线**：SillyTavern 为 AGPL-3.0；本项目只参考其抽象设计理念、功能逻辑、算法思想与产品思路，**严禁直接复用其代码、图片、提示词/界面文案、示例卡与示例世界书**。详见 AGENTS.md 第 1 节；提交前用 `npm run audit:source -- <SillyTavern 路径>` 检查。

## 当前状态：M0 骨架已完成

M0 用假 LLM 适配器跑通了核心 loop：

- `packages/engine`（纯 TS，零 IO）：类型、事件回放/状态投影、确定性 delta 校验（死人/不在场/证据/幅度/枚举）、上下文编译器（按优先级组装、超预算从低优先级砍、必带 1–4 段永不裁）、设定检索。
- `packages/server`：`node:sqlite`（Node ≥22.5 内置）迁移与仓储、单轮流水线 `上下文编译 → 主演出 → 场记提取 → 校验 → 落库事件 + diff`、分支/回退（只追加不删历史）、OpenAI 兼容适配器与假适配器。
- `scripts/m0-acceptance.mts`：20 轮假模型验收。
- 术语统一：顶层单位由 作品/Work 改名为 **剧本/Script**；SQLite schema 升到 v2，旧 v1 库自动重命名表与列（`works`→`scripts`、`work_id`→`script_id`）。
- M1 UI 原型已定稿（5 条决策已确认）：保留夜幕/纸页双主题切换（默认夜幕）；右栏默认收起、顶栏「活状态」打开；右栏分 Tab（角色/设定/线索与事实）；状态变化入口只在每条回合上；模型设置保持顶栏弹层。
- 尚未做（M1 施工）：`packages/web`（React + Vite）、真实模型接入界面、剧本/章/场/角色编辑接口与 UI、CCv3 解析导入。`packages/web` 目前仅为占位。

## 运行

要求 Node ≥ 22.18（本机实测 26.15，直接运行 `.ts`，无需转译；仅用可擦除 TS 语法，不用参数属性/枚举）。

```bash
npm install          # 只装 typescript / @types/node（类型检查用）
npm test             # engine + server 全部 node:test（含 schema v2 迁移测试）
npm run typecheck    # tsc --noEmit
npm run accept:m0    # 20 轮假模型验收，写出 data/m0-acceptance.db 并打印摘要
npm run audit:source -- <SillyTavern 仓库路径>   # 来源重合审计（只读外部仓库，有命中退出码 1）
```

## 数据模型要点

| 概念 | 说明 |
| --- | --- |
| 剧本 / 章 / 场 | 静态结构；场记录地点、时间、氛围、目的、在场角色、进入/退出条件 |
| 角色状态卡 | `aliveStatus`（alive/injured/unconscious/dead/missing）、位置、情绪、目标、状态、物品、关系、已知事实 id |
| 设定 LoreEntry | 静态资料，默认不常驻，按场次/角色/关键词检索注入，受 `lore` 预算上限约束 |
| 事件 Event | 只追加；所有动态状态是事件流在某序号的投影；回放等于投影有测试钉住 |
| 回合 Turn | 输入、说者、舞台块（旁白/对白/舞台说明）、本轮上下文 manifest |

死亡、受伤、移动都是状态字段和事件，不是正文里的一句话，因此压缩上下文不会丢。

## 单轮流水线与失败模式

1. 上下文编译器按预算组装（默认总 3500 token：必带四段 ≤1620，其余按 `recent`/`summary`/`lore` 上限分配）。
2. 主演出调用产出舞台块，**不直接改状态**。
3. 场记独立调用，只输出结构化操作；每条须带 `evidence`（须在本轮正文逐字出现）。
4. 确定性校验：未知 id/地点/事实、非法枚举、死者/不在场、关系跳变（单轮一档）、信任变化（>20）整批拒绝；对白中的死者/不在场/未知说话者单独校验。
5. 合法才落库事件 + 投影快照 + diff；被拒/调用失败回合保留正文、不写状态、错误回显在回合记录里。

## 目录

```
packages/engine/src/    types.ts state.ts validate.ts context.ts index.ts
packages/server/src/    db.ts repo.ts llm.ts engine.ts index.ts
packages/web/           占位（M1）
design/prototype/        M1 UI 原型（index.html）与截图（shots/）
design-system/           ui-ux-pro-max 生成的设计系统
docs/                   设计文档 DESIGN.md、audit/ 审计记录
ROADMAP.md              路线图（M1–M4 与验收）
AGENTS.md               项目规矩（版权红线 / 技术约束 / 验证命令）
scripts/audit-source.mts  来源重合审计
tests/                  engine.test.mts server.test.mts
scripts/m0-acceptance.mts
```

## 下一步（M1 施工）

UI 原型已定稿（见上）；按 [ROADMAP.md](ROADMAP.md) 的 M1-1 → M1-4 施工：

- `packages/server` HTTP API + SSE；`packages/web`（React + Vite）按原型实现舞台、右栏 Tab、双主题、顶栏活状态开关与设置/导入弹层；
- 接入本机 Magpie 网关（主演出 / 场记 / 摘要三档）与连接测试；
- 剧本/章/场/角色/地点/设定/线索/事实的编辑接口与 UI；
- 导入通用 CCv3 角色卡 JSON（按公开规范独立解析）→ 角色档案 + 设定库；
- 上下文检查器、回合重生成 / 编辑 / 撤销。
