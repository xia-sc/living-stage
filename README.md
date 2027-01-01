# 幕间 · Living Stage

> **把故事写成可演的剧本，而不是一串聊天气泡。**
> 本地运行、数据自持的 AI 互动叙事软件 —— 章、场、人物、线索、事实、回合与事件都在同一本「剧本」里，所有状态变化可追溯、可回放、可分支。

**版本**：0.1.0 · **开源协议**：[Apache License 2.0](LICENSE) · 中文 / English 界面 · 无需云端账号 · 数据保存在本机

**语言**：[English](README.en.md) · 中文

**[🚀 快速开始](#快速开始)**

---

## 项目介绍

**幕间（Living Stage）** 是一款可以在本机独立运行的 AI 互动叙事工具。它把传统角色扮演里的「对话记录」重新组织成一部**可演出的剧本**：

- **戏剧结构**：剧本包含 **章 → 场 → 舞台演出**。每一场有地点、时间、氛围、目的、在场人物与进出条件，回合发生在具体的场次里，而不是一条无限滚动的聊天。
- **可信的世界状态**：人物的生死、受伤、位置、情绪、目标、物品、关系、已知事实，都由**只追加的事件流**投影出来；模型写正文，但只有通过确定性校验的「场记操作」才能改变世界。
- **长程记忆不丢状态**：上下文压缩只压缩旧正文，**状态卡、事件流与未结线索永不压缩**；再长的故事也不会因为「聊太久」而忘记谁受伤了、谁在哪儿、钥匙在谁手上。
- **本地优先**：界面（React + Vite）与本机 Node 服务通信，数据存本机 SQLite，图片 / 头像 / 背景都以本机 data URL 保存；API key 不写入数据库、不进日志。
- **自由接入模型**：通过 OpenAI 兼容接口连接任意网关或模型服务；支持 OpenAI 兼容、OpenAI Responses、Anthropic 与 Google Gemini 原生协议，可配置多个供应商并为主演出 / 场记 / 剧情摘要 / 建议与评审 / 工坊任务分别指定供应商与模型，流式输出实时显示草稿；没有真实模型时也能用内置演示与脚本化适配器完整体验。

一本剧本就是一个自包含的创作与游玩单位，可以导出为私有剧本包 `.lspkg` 分享、备份或迁移。

---

## 核心优势

| 优势 | 说明 |
| --- | --- |
| **剧本级叙事，而非聊天气泡** | 章、场、人物表、群像、地点、设定、线索、事实、回合与事件统一归属一本剧本；舞台正文区分旁白、对白与舞台说明。 |
| **事件流驱动，状态完全可追溯** | 动态状态的唯一真源是事件流投影；回退、撤销、重做、分支与回放都通过追加新事件完成，不删除历史。 |
| **确定性校验挡住「模型乱改」** | 主演出只写正文，场记独立输出带正文依据 `evidence` 的结构化操作；未知引用、死人开口、不在场角色、编造证据等整批拒绝，校验失败不会写入状态。 |
| **长程记忆可靠** | 场末 / 章末摘要、前情压缩、FTS5 设定检索与章末第一人称回顾；状态卡与事件流永远不被压缩。 |
| **沉浸感工具完整** | 我的角色、我的视角 / 导演视角、第二人称叙述、玩家档案 persona、内心独白、每轮行动建议、严格知识模式（各角色独立上下文）。 |
| **AI 创作与外部 Agent 双通道** | 内置 AI 剧本工坊从一句灵感生成可编辑剧本种子；也可由外部 Agent 通过 Skill + MCP / CLI 按 Authoring Draft 规范写剧本并导入。 |
| **本地安全边界** | 仅监听 `127.0.0.1`；校验 Host / 同源 / Content-Type / 请求体上限；密钥不回显、不入库、不进日志；预览草稿不入库，整段校验通过才落盘。 |
| **轻量、可移植、成本可控** | 单进程 Node 服务 + 单文件 SQLite，无原生编译依赖；三档模型与 `max_tokens` / `reasoning` 可调；流式输出、并发角色调用、按需建议 / 摘要不阻塞主流程。 |

---

## 界面预览

<p align="center">
  <img src="design/prototype/shots/m2-library-mode-1440.png" alt="剧本库首页" width="49%">
  <img src="design/prototype/shots/m3-atmosphere-stage-1440.png" alt="舞台演出与状态栏" width="49%">
</p>
<p align="center">
  <img src="design/prototype/shots/m3-suggestions-1440.png" alt="每轮行动建议与我的视角" width="49%">
  <img src="design/prototype/shots/m3-director-drafts-1440.png" alt="动态章节导演草案" width="49%">
</p>
<p align="center">
  <img src="design/prototype/shots/m4-workshop-result-1440.png" alt="AI 剧本工坊：可编辑种子卡与隐藏真相" width="66%">
</p>

> 截图来自本机演示剧本与脚本化 / 真实模型测试；界面支持中文 / English 与夜幕 / 纸页双主题。

---

## 功能介绍

### 1. 舞台与核心玩法

- **主演出 + 场记分离**：主演出负责旁白 / 对白 / 舞台说明；场记根据正文提取状态变化（位置、情绪、生死、目标、物品、关系、事实、线索）并为每条操作附正文证据。
- **流式草稿**：主演出流式输出时在舞台实时显示可读草稿，整段校验通过并落库后由正式回合替换（草稿不参与状态与撤销）。
- **回合编辑与分支**：编辑正文、生成 / 应用 swipe 备选、独立重算状态、回退上一回合 / 单操作撤销、任意历史序号创建分支、事件时间线回放与预览。
- **我的角色（仅用户扮演）**：指定一个角色由你本人扮演；AI 不能替 ta 写对白、做决定，你的输入以 ta 的身份生效。
- **我的视角 / 导演视角**：沉浸剧本默认按「我的角色」可知范围展示事实、线索与状态变化；导演视角全知，切换需确认。
- **第二人称叙述与「你的」状态变化**：以我的角色发言时，舞台叙述用「你」称呼你；关系与状态变化面板优先突出涉及你的条目。
- **每轮行动建议**：回合结束后异步生成 2–3 个带代价 / 风险的行动方向，可一键填入或直接发送；只使用玩家可知信息，不写回状态。
- **内心独白**：仅你可见的私密心声，可注入主演出作为隐秘信息，不进入公开正文、场记或事件。
- **严格知识模式**：开启后主演出只写旁白 / 动作，每个在场 NPC 用独立上下文并发生成对白——只知道自己 `knows` 的事实，不会串台。
- **连续自动演出**：AI 连演 1–5 回合，可设置「可收尾时停止」；运行中实时显示阶段与草稿，随时手动停止，不自动结束本场。
- **动态章节导演**：AI 给出本场可收尾建议，并可按需生成下一场 / 下一章草案；草案经你编辑确认后才写入剧本。
- **场末确认与收尾**：结束本场前确认新引入场次人物的去向（提升 / 归档）；结束后自动并行生成场摘要与章摘要，失败不影响结束。

### 2. 剧本库与编辑

- **首页剧本库**：卡片展示封面、简介、类型、章 / 场 / 人物数；单击查看 Markdown 介绍页，双击直接进入舞台。
- **资料编辑器**：可视化编辑剧本信息、章、场、人物表、地点、设定、线索与事实；支持封面、头像、场景背景图、环境音、演出文风模板与第一人称回顾。
- **人物表**：主演 / 常驻 / 章节人物 / 场次人物四级，区分「归档 / 计划中 / 未在场」与生死状态；群像只作为场次卡一行，必要时才具名化为场次人物。
- **世界书 / 设定**：设定条目按关键词与条件由 FTS5 检索注入上下文，受预算约束，不常驻消耗 token。
- **CCv3 角色卡**：按公开 CCv3 规范导入 / 导出 JSON、PNG（`ccv3` 文本块）与 CHARX，支持把导入角色头像写入人物卡。
- **冒险书**：按当前分支导出 Markdown 或自包含 HTML（全文本转义、无脚本），包含人物、地点、章场摘要、回合正文与设定附录。

### 3. AI 剧本工坊

从一句灵感出发，五步得到一本可玩的剧本：

1. **灵感种子**：题材、基调、篇幅（轻量 1 章 1 场 / 两章完整弧光 2 章 4–6 场）、分级、输出语言与可选生成模型。
2. **抽卡生成**：SSE 实时展示阶段进度；公开引子与隐藏真相分离生成，两章模式额外生成章节与场次结构。
3. **我的角色**：只可从不知情的可扮演角色（playable）中选择，确保初始知识边界。
4. **可编辑草案**：所有字段可改；支持按分区重抽并锁定已编辑字段；草稿只保存在本机浏览器，**发布前不写正式库**。
5. **发布**：校验通过后单事务创建剧本（0 回合 0 事件），随后可直接进入第一场。

### 4. 外部 Agent 写剧本

让本机已有的通用 Agent（opencode / claude / cursor / dsh / magpie 等）为幕间写剧本：

- 通过 **Skill** 指导 Agent 生成符合 `Authoring Draft` 规范的 JSON（ref 化人物、地点、章场、设定、隐藏事实、线索、秘密与可选图片资产）。
- 纯 TS 校验核心负责解析、校验、预览与创建计划；支持逐个校验、导入（幂等 draftId）、更新与删除（需确认），导入后为 0 回合可玩剧本。
- 提供零依赖 **stdio MCP server**、CLI 与内嵌 **Streamable HTTP MCP** 端点（`POST /mcp`）。
- 在「设置 → 外部 Agent」可查看各客户端 Skill / MCP 配置状态并一键安装 / 更新，也支持命令行安装。

详见 [docs/AUTHORING.md](docs/AUTHORING.md)。

### 5. 长程记忆与氛围

- **摘要体系**：场末摘要、章末摘要、超长场次前情压缩、章末 / 场末第一人称回顾；摘要带来源回合与事件区间，可随时重生成。
- **FTS5 检索**：中文单字 + 二元组、拉丁整词的应用层索引，用于设定与摘要检索。
- **场景氛围**：章 / 场背景图（本机图片或内置 SVG 预设）、角色头像、切场转场动画；环境音使用 WebAudio 本地合成（默认关闭，点击开启，无外链资源）。
- **输出后处理**：可选的展示层文本清洗与按角色着色，不修改落库原文。
- **主题与语言**：夜幕 / 纸页双主题；中文 / English 界面实时切换；偏好保存在本机服务端 `ui_preferences`，跨浏览器共享。
- **统一设置**：顶栏「设置」集中管理多供应商模型与网关（供应商列表、任务级分配、连接测试）、界面与舞台、用户档案（persona）、外部 Agent 安装。

### 6. 导入导出与备份

- **`.lspkg` 私有剧本包**：ZIP 归档，含 manifest 校验、完整剧本数据、全部分支 / 事件 / 回合 / 摘要与 `assets/` 图片；导入始终创建新剧本，不覆盖现有数据。
- **多入口导入**：空白新建、演示剧本、AI 剧本工坊、外部 Agent、`.lspkg` 剧本包、CCv3 角色卡、世界书 JSON。

---

## 使用方法

### 环境要求

- **Node.js ≥ 22.18**（推荐 22 LTS 或更新版本，内置 `node:sqlite` 与原生 TypeScript 运行支持）
- 现代浏览器（Chrome / Edge / Firefox / Safari）
- 可选：任意兼容 OpenAI `/v1/chat/completions` 的模型网关或云服务

### 快速开始

```bash
# 1. 获取源码后进入项目目录
cd living-stage

# 2. 安装依赖
npm install

# 3. 构建前端（首次或缺 dist 时需要）
npm run build:web

# 4. 启动本机服务
npm start
```

打开 **http://127.0.0.1:4173** 即可使用。首次启动会自动建立数据库并种子演示剧本「雾港谜案」（带示例回合，无需模型也能先看舞台）。

Windows 用户也可以直接双击根目录的 `start.bat`；Linux / macOS 可运行 `./start.sh`：均会自动检查 Node 版本、安装依赖、按需构建前端、启动服务并打开浏览器（`Ctrl+C` 停止）。

### 配置模型（可选但推荐）

没有真实模型时可使用演示 / 脚本化模式；接入真实模型推荐写入 `.env.local`：

```bash
cp .env.example .env.local
```

填写：

```env
BASE_URL=http://127.0.0.1:3425/v1
API_KEY=你的密钥
# 可选：三档模型与生成参数
LIVING_STAGE_STAGE_MODEL=deepseek/deepseek-flash
LIVING_STAGE_SCRIBE_MODEL=deepseek/deepseek-flash
LIVING_STAGE_SUMMARY_MODEL=deepseek/deepseek-flash
LIVING_STAGE_TEMPERATURE=0.8
LIVING_STAGE_MAX_TOKENS=0
LIVING_STAGE_REASONING=
LIVING_STAGE_CONTEXT_BUDGET=3500
```

也可以在界面顶栏「设置 → 模型与网关」里配置多个 OpenAI 兼容 / OpenAI Responses / Anthropic / Gemini 供应商、主演出 / 场记 / 剧情摘要 / 建议与评审 / 工坊任务的供应商与模型、`max_tokens`、按协议映射的推理强度（可逐供应商关闭）与逐供应商连接测试；界面输入的 API key 只对当前进程生效、不写入数据库，持久保存请写入 `.env.local` 或环境变量。

> `BASE_URL` 可以指向任意兼容 OpenAI 的接口，`API_KEY` 对应其访问密钥；不要把真实密钥提交到版本库。`.env.local` 与 `data/` 已在 `.gitignore` 中忽略。

### 第一次使用

1. **首页（剧本库）**：查看已有剧本；点击卡片看介绍，双击直接进入舞台；右上角「＋ 新建剧本」可创建空白、演示剧本或进入「AI 剧本工坊」，也可导入 `.lspkg` 剧本包。
2. **进入剧本**：左侧切换章 / 场，中间是舞台回合流，输入区可切换说者（导演指令 / 旁白 / 角色）并发送行动；顶栏「状态」打开右栏查看人物、设定、线索与事实；「设置」统一管理所有选项。
3. **想快速看效果**：先打开演示剧本，或在「设置 → 模型与网关」测试连接后发一轮；输入框上方有快捷导演指令与「自动演出」。
4. **沉浸式游玩**：在「编辑剧本资料 → 剧本信息」或右栏人物卡设置「我的角色」，沉浸剧本会自动进入「我的视角」；输入区支持「轮到你了」行动建议与「心声」模式。
5. **编辑与分支**：右侧「状态」中可编辑人物 / 线索 / 事实；每条回合上有编辑正文、重生成、swipe、撤销等操作；「分支与回放」可按事件序号创建分支或回退。

### 使用 AI 剧本工坊

首页「＋ 新建剧本 → AI 剧本工坊」，或首页右上角「运行流程」可查看架构与回合流程说明。

1. 填写一个念头（可选题材 / 基调 / 篇幅 / 分级 / 输出语言；念头里写 `{{USER}}` 会使用用户档案名字创建可扮演角色）。
2. 点击「抽一张故事卡」，查看阶段进度；生成后可逐区修改或重抽，已编辑字段可锁定保留。
3. 选择一个不知情的可扮演角色作为「我的角色」，预览校验结果后点击创建并进入第一场。

### 使用外部 Agent 写剧本

在「设置 → 外部 Agent」勾选客户端并一键安装 Skill + MCP（支持 HTTP 或 stdio）。随后让 Agent 按 `Authoring Draft` 规范生成剧本 JSON 并调用 MCP / CLI 校验与导入；也可以手动运行：

```bash
npm run author:install
node scripts/living-stage-author.mts validate <draft.json>
node scripts/living-stage-author.mts preview <draft.json>
node scripts/living-stage-author.mts import <draft.json>
```

完整字段规范、Skill 说明与工具列表见 [docs/AUTHORING.md](docs/AUTHORING.md)。

### 开发与测试

```bash
npm run dev:web          # Vite 开发服务器（5173），/api 代理到 4173；需另开 npm start
npm test                 # 全量 node:test（engine / server / HTTP 集成）
npm run typecheck        # tsc --noEmit
npm run accept:m0        # 20 轮脚本化模型验收（写出 data/m0-acceptance.db）
```

### 性能基准（需要真实模型时显式开启）

```bash
# 核心链路：turn / strict / suggestions / summary / wrap-hint / end-scene / workshop 等
npm run perf:bench -- --real --scenarios turn,strict,end-scene

# 工坊同 seed 模型对比矩阵（m1 冒烟 / m2 轻量 / m3 两章弧光）
npm run perf:workshop-matrix -- --real --stage m1
```

基准默认拒绝联网、使用内存 SQLite，不写入 `data/`；只有显式传入 `--real`（或设置 `PERF_REAL=1`）才会调用真实模型。实测记录与优化结论不随开源仓库发布。

### 环境变量

| 变量 | 说明 |
| --- | --- |
| `PORT` | 服务端口（默认 `4173`） |
| `LIVING_STAGE_DATA_DIR` | 数据目录（默认 `./data`） |
| `LIVING_STAGE_NO_BROWSER` | `start.bat` 专用：设为 `1` 不自动打开浏览器 |
| `BASE_URL` / `API_KEY` | 默认 OpenAI 兼容模型网关地址与密钥 |
| `ANTHROPIC_BASE_URL` / `ANTHROPIC_API_KEY` | Anthropic 供应商地址（默认 `https://api.anthropic.com`）与密钥 |
| `GEMINI_BASE_URL` / `GEMINI_API_KEY` | Google Gemini 供应商地址（默认 `https://generativelanguage.googleapis.com`）与密钥 |
| `OPENAI_RESPONSES_BASE_URL` / `OPENAI_RESPONSES_API_KEY` | OpenAI Responses 供应商地址（默认 `https://api.openai.com/v1`）与密钥 |
| `LIVING_STAGE_PROVIDER_<ID>_API_KEY` | 其他自定义供应商（界面新增，ID 大写、非字母数字转 `_`）的密钥；也可用界面本次会话临时覆盖 |
| `LIVING_STAGE_STAGE_MODEL` / `SCRIBE_MODEL` / `SUMMARY_MODEL` | 主演出 / 场记 / 摘要档位模型 |
| `LIVING_STAGE_MAX_TOKENS` / `LIVING_STAGE_REASONING` | 输出上限（≤0 不传）与推理强度（low / medium / high；按供应商协议映射到 `reasoning_effort` / Responses `reasoning.effort` / Anthropic extended thinking / Gemini `thinkingConfig`，可在供应商卡片关闭发送） |
| `LIVING_STAGE_CONTEXT_BUDGET` | 每轮动态故事上下文总预算（默认 3500；界面可选精简 3500 / 标准 8000 / 长上下文 16000 / 自定义 1500–64000） |
| `LIVING_STAGE_LOG` | 启动服务时写结构化 JSONL 运行日志（默认开启；`0` / `off` 关闭；日志在 `data/logs/`，已 gitignore，只记用量与耗时，不记正文与密钥） |
| `LIVING_STAGE_LOG_DIR` | 运行日志目录（默认 `data/logs`） |
| `LIVING_STAGE_LLM=scripted` | 使用脚本化假适配器（离线演示 / 自动化） |

---

## 项目结构

```text
packages/
  engine/   纯 TypeScript、零 IO：类型、状态投影、校验、上下文编译、检索、工坊 / Authoring 纯逻辑
  server/   node:http API + SSE、SQLite 仓储、回合引擎、模型适配器、摘要 / 记忆、打包 / 角色卡 / 剧本工坊编排
  web/      React 19 + Vite 8 前端（剧本库、舞台、工坊、编辑器、设置、i18n）
  mcp/      零依赖 stdio MCP server（供外部 Agent 写剧本 / 管理剧本）
skills/
  living-stage-author/  外部 Agent 写作 Skill 与参考（craft 指南、Authoring Draft 规范、示例）
scripts/                 验收、性能基准、模型矩阵、外部 Agent CLI、安装器等脚本
tests/                   node:test 测试（引擎 / 服务端 / HTTP API / 各功能集成）
docs/                    公开文档（外部 Agent 写剧本指南、界面中英文对照表）
design/                  原型与截图
data/                    本机 SQLite 数据库与运行时数据（不入库）
```

**技术栈**：Node.js（原生 `node:http` / `node:sqlite` / `node:test`）、TypeScript（直接运行，无构建服务端）、React 19、Vite 8、fflate（ZIP）、marked + DOMPurify（安全 Markdown）。数据库 schema 当前为 v8；1.0 前允许破坏性变更，升级若遇到旧库不兼容可删除 `data/` 重新种子。

**设计原则**：同一语义只写一份实现；状态变更必须通过统一事务入口且事件只追加；模型只通过适配器访问；密钥与正文不进入日志。

---

## 文档与记录

- [docs/AUTHORING.md](docs/AUTHORING.md) — 外部 Agent 写剧本（Authoring Draft + Skill + MCP / CLI）· [English](docs/AUTHORING.en.md)
- [docs/i18n-glossary.md](docs/i18n-glossary.md) — 界面文案中英文对照表（bilingual）
- [CONTRIBUTING.md](CONTRIBUTING.md) — 贡献指南 · [SECURITY.md](SECURITY.md) — 安全策略 · [NOTICE](NOTICE) — 第三方依赖声明
- [CHANGELOG.md](CHANGELOG.md) — 变更记录
- [design/prototype/](design/prototype/) — UI 原型、运行流程图与截图

> 详细设计方案、路线图、审计报告与性能实测记录不随开源仓库发布。

---

## 开源协议

本项目基于 [Apache License 2.0](LICENSE) 开源（第三方组件许可见 [NOTICE](NOTICE)）。

```text
Copyright 2026 Living Stage contributors

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
```

---

## 参与贡献

欢迎通过 Issue / Pull Request 提交问题、剧本示例、模型适配或界面改进：

1. Fork 本仓库并创建特性分支；
2. 提交前运行 `npm test`、`npm run typecheck`；改动前端时再运行 `npm run build:web`；
3. 新增界面文案同时更新中文原文与英文词表；改动状态字段时同步类型、投影、校验与回滚逻辑并补测试；
4. 在 PR 中说明动机、行为变化与验证结果。

一起把「幕间」做成更好用的本地互动叙事工具。
