# Living Stage · 幕间

> **Turn stories into playable scripts, not endless chat bubbles.**
> A local-first, self-hosted AI interactive narrative application — chapters, scenes, characters, threads, facts, turns and events all live inside one **Script**, and every state change is traceable, replayable and branchable.

**Version**: 0.1.0 · **License**: [Apache License 2.0](LICENSE) · Chinese / English UI · No cloud account required · Data stays on your machine

**Language**: [中文](README.md) · English

**[🚀 Quick Start](#quick-start)**

---

## Overview

**Living Stage (幕间)** is an AI interactive narrative tool that runs entirely on your own machine. It reorganizes the "chat transcript" of traditional role-playing into a **playable script**:

- **Dramatic structure**: a script is organized as **chapter → scene → stage performance**. Each scene has a location, time, mood, goal, present characters and entry/exit conditions; turns happen inside a specific scene instead of an endless scrolling chat.
- **Trustworthy world state**: a character's life/death status, injuries, location, mood, goals, inventory, relationships and known facts are projected from an **append-only event stream**. The model writes prose, but only deterministic-validated "scribe operations" can change the world.
- **Long-term memory without losing state**: context compression only compresses old prose; **state cards, the event stream and open threads are never compressed**. No matter how long the story runs, it will not "forget" who is hurt, where someone is, or who holds the key.
- **Local-first**: the UI (React + Vite) talks to a local Node service; data lives in local SQLite; images/avatars/backgrounds are stored as local data URLs. API keys are never written to the database or logs.
- **Bring your own model**: connect any OpenAI-compatible gateway or model service through one interface. Supports OpenAI-compatible, OpenAI Responses, Anthropic and Google Gemini native protocols; configure multiple providers and assign provider + model independently to stage / scribe / story summary / suggestions & review / workshop tasks, with streaming preview. Even without a real model, built-in demo and scripted adapters provide a complete experience.

A script is a self-contained creation and play unit. It can be exported as a private `.lspkg` package for sharing, backup or migration.

---

## Why Living Stage

| Advantage | Details |
| --- | --- |
| **Script-level narrative, not chat bubbles** | Chapters, scenes, dramatis personae, ensemble, locations, lore, threads, facts, turns and events all belong to one script; stage prose distinguishes narration, dialogue and action. |
| **Event-sourced and fully traceable** | The append-only event stream is the single source of truth for dynamic state; rollback, undo, redo, branching and replay are all implemented by appending new events, never deleting history. |
| **Deterministic validation stops rogue model edits** | The stage model only writes prose; the scribe independently outputs structured operations backed by quoted `evidence`. Unknown references, dead speakers, absent characters, fabricated evidence and similar errors reject the whole batch, and failed validation never writes state. |
| **Reliable long-term memory** | Scene / chapter summaries, rolling memory compression, FTS5 lore retrieval and first-person chapter recaps; state cards and events are never compressed. |
| **Complete immersion toolkit** | My Character, My View / Director View, second-person narration, player persona, inner monologue, per-turn action suggestions, and Strict Knowledge Mode (isolated per-character contexts). |
| **Two authoring channels** | Built-in AI Script Workshop turns a one-line idea into an editable script seed; external Agents can also write scripts via Skill + MCP / CLI following the Authoring Draft spec. |
| **Local security boundary** | Binds `127.0.0.1` only; validates Host / same-origin / Content-Type / body limits; keys are never echoed, stored or logged; streaming drafts are never persisted, and only fully validated turns are committed. |
| **Lightweight, portable, cost-aware** | One Node process + one SQLite file, no native build dependencies; three model tiers plus `max_tokens` / `reasoning`; streaming, concurrent character calls, and on-demand suggestions / summaries never block the main turn. |

---

## Screenshots

<p align="center">
  <img src="design/prototype/shots/m2-library-mode-1440.png" alt="Script library home" width="49%">
  <img src="design/prototype/shots/m3-atmosphere-stage-1440.png" alt="Stage and status rail" width="49%">
</p>
<p align="center">
  <img src="design/prototype/shots/m3-suggestions-1440.png" alt="Turn suggestions and My View" width="49%">
  <img src="design/prototype/shots/m3-director-drafts-1440.png" alt="Dynamic chapter director drafts" width="49%">
</p>
<p align="center">
  <img src="design/prototype/shots/m4-workshop-result-1440.png" alt="AI Script Workshop: editable seed card and hidden truth" width="66%">
</p>

> Screenshots come from the local demo script and scripted / real-model test runs. The UI supports Chinese / English and Night / Paper themes.

---

## Features

### 1. Stage and core gameplay

- **Stage + Scribe separation**: the stage model writes narration / dialogue / action; the scribe extracts state changes (location, mood, life status, goals, inventory, relationships, facts, threads) and attaches prose evidence to every operation.
- **Streaming draft**: while the stage model streams, a readable preview appears on the stage in real time; it is replaced by the official turn only after full validation and persistence (drafts never affect state or undo).
- **Turn editing and branching**: edit prose, generate / apply swipe alternatives, independently recompute state, roll back the last turn / undo individual operations, branch from any historical sequence number, and replay / preview the event timeline.
- **My Character (user-only)**: assign a character to be played by you; the AI cannot write dialogue or make decisions for them, and your input acts as that character.
- **My View / Director View**: immersive scripts default to what "My Character" knows for facts, threads and state changes; Director View is omniscient and switching requires confirmation.
- **Second-person narration and "your" state changes**: when you speak as My Character, the stage addresses you as "you"; relationship and state-diff panels prioritize entries involving you.
- **Per-turn action suggestions**: after a turn, asynchronously generate 2–3 action directions with costs / risks, ready to fill in or send directly. Only player-known information is used, and nothing is written back to state.
- **Inner monologue**: a private note visible only to you that can be injected into the stage model as secret context, never entering public prose, the scribe or events.
- **Strict Knowledge Mode**: the stage model writes only narration / action; each present NPC is called concurrently with an isolated context containing only the facts that character `knows`, so knowledge cannot leak between characters.
- **Auto-run**: let the AI play 1–5 turns automatically, optionally stop when wrap-up is suggested. Watch phases and streaming drafts live, stop manually at any time; the scene is never ended automatically.
- **Dynamic chapter director**: the AI suggests whether the current scene is ready to wrap up, and can draft the next scene / chapter; drafts are written into the script only after you edit and confirm.
- **Scene end confirmation and wrap-up**: before ending a scene, confirm the fate of newly introduced bit characters (promote / archive); after ending, scene and chapter summaries are generated in parallel without blocking the end action.

### 2. Script library and editing

- **Library home**: cards show cover, premise, type and chapter / scene / character counts; single-click opens a Markdown intro page, double-click enters the stage directly.
- **Script editor**: edit script info, chapters, scenes, dramatis personae, locations, lore, threads and facts; configure covers, avatars, scene backgrounds, ambient sound, performance style templates and first-person recaps.
- **Dramatis personae**: four tiers — lead / recurring / arc / bit — separating "archived / planned / off-stage" from alive status; ensemble is a scene-card line and only becomes a named bit character when needed.
- **World book / lore**: lore entries are injected into context via FTS5 keyword retrieval under budget limits instead of consuming tokens permanently.
- **CCv3 character cards**: import / export JSON, PNG (`ccv3` text chunk) and CHARX according to the public CCv3 spec; imported card icons can be saved as character avatars.
- **Adventure book**: export the current branch as Markdown or self-contained HTML (fully escaped, no scripts), including characters, locations, chapter / scene summaries, turn prose and lore appendices.

### 3. AI Script Workshop

From one line of inspiration to a playable script in five steps:

1. **Seed**: genre, tone, length (lightweight 1 chapter / 1 scene, or two-chapter full arc with 2 chapters / 4–6 scenes), rating, output language and optional generation model.
2. **Draw**: SSE shows stage progress; the public premise and hidden truth are generated separately, and two-chapter mode adds chapter / scene structure.
3. **My Character**: choose only from playable characters who do not know hidden truth, preserving the initial knowledge boundary.
4. **Editable draft**: edit any field; redraw by section while locking edited fields; drafts live only in the local browser and are **never written to the library before publishing**.
5. **Publish**: after validation, create the script in one transaction (0 turns, 0 events), then enter the first scene directly.

### 4. External Agent authoring

Let general-purpose Agents already on your machine (opencode / claude / cursor / dsh / magpie, etc.) write scripts for Living Stage:

- A **Skill** guides the Agent to produce JSON conforming to the `Authoring Draft` spec (ref-based characters, locations, chapters / scenes, lore, hidden facts, threads, secrets and optional image assets).
- A pure-TS validation core handles parsing, validation, preview and creation plans; supports validation, idempotent import by `draftId`, and confirmed update / delete. Imported scripts start with 0 turns and are immediately playable.
- Provides a zero-dependency **stdio MCP server**, a CLI, and an embedded **Streamable HTTP MCP** endpoint (`POST /mcp`).
- **Settings → External Agent** shows each client's Skill / MCP status and supports one-click install / update; command-line installation is also available.

See [docs/AUTHORING.md](docs/AUTHORING.md) for the full spec.

### 5. Long-term memory and atmosphere

- **Summaries**: scene summaries, chapter summaries, rolling memory compression for long scenes, and first-person chapter / scene recaps; summaries retain their source turn and event ranges and can be regenerated at any time.
- **FTS5 retrieval**: application-level index with CJK single characters + bigrams and Latin words, used for lore and summary retrieval.
- **Scene atmosphere**: chapter / scene background images (local uploads or built-in SVG presets), character avatars, scene transition animation; ambient sound is synthesized locally with WebAudio (off by default, click to enable, no external resources).
- **Output post-processing**: optional display-layer text cleanup and per-character coloring that never modifies stored source text.
- **Themes and languages**: Night / Paper themes; instant Chinese / English UI switching; preferences are stored in local server `ui_preferences` and shared across browsers.
- **Unified settings**: the top-bar Settings dialog consolidates multi-provider models & gateways (provider list, task assignments, connection tests), UI & stage, player persona, and external Agent installation.

### 6. Import, export and backup

- **`.lspkg` private script package**: a ZIP archive with manifest checks, complete script data, all branches / events / turns / summaries and `assets/` images; importing always creates a new script and never overwrites existing data.
- **Multiple entry points**: blank script, demo script, AI Script Workshop, external Agent, `.lspkg` package, CCv3 character card, world book JSON.

---

## Usage

### Requirements

- **Node.js ≥ 22.18** (22 LTS or newer recommended; provides built-in `node:sqlite` and native TypeScript execution)
- A modern browser (Chrome / Edge / Firefox / Safari)
- Optional: any gateway or cloud service compatible with OpenAI `/v1/chat/completions`

### Quick Start

```bash
# 1. Enter the project directory after obtaining the source
cd living-stage

# 2. Install dependencies
npm install

# 3. Build the frontend (needed on first run or when dist is missing)
npm run build:web

# 4. Start the local server
npm start
```

Open **http://127.0.0.1:4173**. On first launch the database is created automatically and seeded with the demo script "雾港谜案" (with sample turns, so you can explore the stage even without a real model).

On Windows you can double-click `start.bat` in the project root; on Linux / macOS run `./start.sh`. Both check the Node version, install dependencies, build the frontend if needed, start the server and open the browser (`Ctrl+C` to stop).

### Configure a model (optional but recommended)

The demo / scripted mode works without a real model. For a real model, create `.env.local`:

```bash
cp .env.example .env.local
```

Fill in:

```env
BASE_URL=http://127.0.0.1:3425/v1
API_KEY=your-api-key
# Optional: model tiers and generation parameters
LIVING_STAGE_STAGE_MODEL=deepseek/deepseek-flash
LIVING_STAGE_SCRIBE_MODEL=deepseek/deepseek-flash
LIVING_STAGE_SUMMARY_MODEL=deepseek/deepseek-flash
LIVING_STAGE_TEMPERATURE=0.8
LIVING_STAGE_MAX_TOKENS=0
LIVING_STAGE_REASONING=
LIVING_STAGE_CONTEXT_BUDGET=3500
```

You can also configure multiple OpenAI-compatible / OpenAI Responses / Anthropic / Gemini providers, provider + model assignments for the stage / scribe / story summary / suggestions & review / workshop tasks, `max_tokens`, protocol-mapped reasoning effort (can be turned off per provider) and per-provider connection tests under **Settings → Model & Gateway**. API keys entered in the UI apply only to the current process and are not written to the database; for persistence write them to `.env.local` or environment variables.

> `BASE_URL` can point to any OpenAI-compatible endpoint, and `API_KEY` is its access key. Never commit real keys. `.env.local` and `data/` are ignored by `.gitignore`.

### First run

1. **Home (script library)**: browse existing scripts; click a card for its intro, double-click to enter the stage; **+ New Script** in the top right creates a blank or demo script, opens the AI Script Workshop, or imports a `.lspkg` package.
2. **Enter a script**: switch chapters / scenes on the left; the stage turn feed is in the center; the composer lets you choose a speaker (director prompt / narrator / character) and send an action. The top-bar **Status** opens the right rail with characters, lore, threads and facts; **Settings** manages all options.
3. **Try it quickly**: open the demo script, or test the connection under **Settings → Model & Gateway** and send a turn; quick director prompts and **Auto-run** sit above the composer.
4. **Immersive play**: set **My Character** in **Edit Script Info → Script Info** or from a character card in the right rail; immersive scripts automatically enter My View. The composer supports **Your Turn** suggestions and an **Inner Monologue** mode.
5. **Edit and branch**: edit characters / threads / facts from the Status rail; each turn offers edit prose, regenerate, swipe and undo; **Branches & Replay** can branch from or roll back to any event sequence number.

### Using the AI Script Workshop

Choose **+ New Script → AI Script Workshop** on the home page; the **Runtime Flow** button in the top right of the home page opens the architecture and turn flow diagram.

1. Enter an idea (optionally choose genre / tone / length / rating / output language; writing `{{USER}}` in the idea creates a playable character using the name from your persona).
2. Click **Draw a Story Card** and watch stage progress; after generation, edit any section or redraw it while locking edited fields.
3. Pick a playable character who does not know hidden truth as **My Character**, review validation results, then create and enter the first scene.

### Using an external Agent

In **Settings → External Agent**, tick clients and install Skill + MCP in one click (HTTP or stdio supported). Then ask the Agent to generate script JSON following the `Authoring Draft` spec and validate / import via MCP or CLI; you can also run manually:

```bash
npm run author:install
node scripts/living-stage-author.mts validate <draft.json>
node scripts/living-stage-author.mts preview <draft.json>
node scripts/living-stage-author.mts import <draft.json>
```

See [docs/AUTHORING.md](docs/AUTHORING.md) for the complete field spec, Skill guide and tool list.

### Development and tests

```bash
npm run dev:web          # Vite dev server (5173), /api proxied to 4173; run npm start separately
npm test                 # full node:test suite (engine / server / HTTP integration)
npm run typecheck        # tsc --noEmit
npm run accept:m0        # 20-turn scripted-model acceptance (writes data/m0-acceptance.db)
```

### Performance benchmarks (real model requires explicit opt-in)

```bash
# Core paths: turn / strict / suggestions / summary / wrap-hint / end-scene / workshop, etc.
npm run perf:bench -- --real --scenarios turn,strict,end-scene

# Workshop same-seed model matrix (m1 smoke / m2 lightweight / m3 two-chapter arc)
npm run perf:workshop-matrix -- --real --stage m1
```

Benchmarks refuse network access by default and use in-memory SQLite, never writing to `data/`; real model calls happen only with explicit `--real` (or `PERF_REAL=1`). Measurement notes and optimization conclusions are not published in this repository.

### Environment variables

| Variable | Description |
| --- | --- |
| `PORT` | Server port (default `4173`) |
| `LIVING_STAGE_DATA_DIR` | Data directory (default `./data`) |
| `LIVING_STAGE_NO_BROWSER` | For `start.bat`: set to `1` to skip opening the browser |
| `BASE_URL` / `API_KEY` | Default OpenAI-compatible gateway URL and key |
| `ANTHROPIC_BASE_URL` / `ANTHROPIC_API_KEY` | Anthropic provider URL (default `https://api.anthropic.com`) and key |
| `GEMINI_BASE_URL` / `GEMINI_API_KEY` | Google Gemini provider URL (default `https://generativelanguage.googleapis.com`) and key |
| `OPENAI_RESPONSES_BASE_URL` / `OPENAI_RESPONSES_API_KEY` | OpenAI Responses provider URL (default `https://api.openai.com/v1`) and key |
| `LIVING_STAGE_PROVIDER_<ID>_API_KEY` | API key for other custom providers added in the UI (ID uppercased, non-alphanumerics → `_`); UI also supports session-only overrides |
| `LIVING_STAGE_STAGE_MODEL` / `SCRIBE_MODEL` / `SUMMARY_MODEL` | Stage / scribe / summary model tiers |
| `LIVING_STAGE_MAX_TOKENS` / `LIVING_STAGE_REASONING` | Output limit (≤0 omitted) and reasoning effort (low / medium / high; mapped per provider protocol to `reasoning_effort` / Responses `reasoning.effort` / Anthropic extended thinking / Gemini `thinkingConfig`, and can be turned off per provider) |
| `LIVING_STAGE_CONTEXT_BUDGET` | Per-turn dynamic story context budget (default 3500; UI presets Compact 3500 / Standard 8000 / Long context 16000 / custom 1500–64000) |
| `LIVING_STAGE_LOG` | Write structured JSONL runtime logs when starting the server (on by default; `0` / `off` disables; files under gitignored `data/logs/`, metadata and timings only, never prompts or keys) |
| `LIVING_STAGE_LOG_DIR` | Runtime log directory (default `data/logs`) |
| `LIVING_STAGE_LLM=scripted` | Use the scripted mock adapter (offline demo / automation) |

---

## Project Structure

```text
packages/
  engine/   Pure TypeScript, zero IO: types, state projection, validation, context builder, retrieval, workshop / authoring logic
  server/   node:http API + SSE, SQLite repository, turn engine, model adapters, summaries / memory, packaging / character cards / workshop orchestration
  web/      React 19 + Vite 8 frontend (script library, stage, workshop, editor, settings, i18n)
  mcp/      Zero-dependency stdio MCP server (external Agents write / manage scripts)
skills/
  living-stage-author/  Authoring Skill and references for external Agents (craft guide, Authoring Draft spec, examples)
scripts/                 Acceptance, benchmarks, model matrix, external Agent CLI, installer and other scripts
tests/                   node:test suite (engine / server / HTTP API / feature integration)
docs/                    Public docs (external Agent authoring guide, UI i18n glossary)
design/                  Prototypes and screenshots
data/                    Local SQLite database and runtime data (not tracked)
```

**Tech stack**: Node.js (native `node:http` / `node:sqlite` / `node:test`), TypeScript (run directly, no server build), React 19, Vite 8, fflate (ZIP), marked + DOMPurify (safe Markdown). Database schema is currently v8; breaking changes are allowed before 1.0 — if an old local database becomes incompatible, delete `data/` and reseed.

**Design principles**: one semantic implementation only; all state changes go through one transactional entry point and events are append-only; models are accessed only through adapters; secrets and prose never enter logs.

---

## Documentation

- [docs/AUTHORING.md](docs/AUTHORING.md) — external Agent authoring (Chinese) · [docs/AUTHORING.en.md](docs/AUTHORING.en.md) — English guide
- [docs/i18n-glossary.md](docs/i18n-glossary.md) — bilingual UI glossary
- [CONTRIBUTING.md](CONTRIBUTING.md) — contributing guide · [SECURITY.md](SECURITY.md) — security policy · [NOTICE](NOTICE) — third-party notices
- [CHANGELOG.md](CHANGELOG.md) — change log
- [design/prototype/](design/prototype/) — UI prototypes, runtime flow diagram and screenshots

> Detailed design documents, roadmap, audit reports and performance measurements are not published in this repository.

---

## License

This project is licensed under the [Apache License 2.0](LICENSE) (see [NOTICE](NOTICE) for third-party components).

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

## Contributing

Issues and Pull Requests for bugs, example scripts, model adapters or UI improvements are welcome:

1. Fork the repository and create a feature branch;
2. Before submitting, run `npm test` and `npm run typecheck`; for frontend changes also run `npm run build:web`;
3. When adding UI copy, update both the Chinese source and the English message table; when changing state fields, update types, projection, validation and rollback logic together with tests;
4. Describe the motivation, behavior changes and verification in the PR.

Let's make Living Stage a better local interactive narrative tool together.
