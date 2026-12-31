# External Agent Authoring: Authoring Draft + Skill + MCP

> Language / 语言: **English** · [中文](AUTHORING.md)

Goal: let any general-purpose Agent (Claude Code, Codex, OpenCode, Cursor, etc.) **write a playable script for Living Stage and import it directly**, instead of producing a story text that cannot be played.

## Recommendation

**One format + one pure validation core + three thin entry points**:

```
                    ┌──────────────────────────────────────┐
   General Agent ─► │ Skill (how to think / write: craft)  │
                    └──────────────┬───────────────────────┘
                                   │ produces Authoring Draft v1 (JSON)
                    ┌──────────────▼───────────────────────┐
                    │ packages/engine/authoring.ts         │ ← single validate / normalize / preview / creation plan (pure TS, zero IO)
                    └──────┬───────────────┬───────────────┘
              ┌────────────▼───┐     ┌─────▼───────────────────┐
              │ MCP server      │     │ CLI                      │
              │ (stdio or       │     │ scripts/living-stage-author.mts │
              │ embedded /mcp)  │     └─────┬───────────────────┘
              └────────┬───────┘           │
                       │ HTTP JSON API     │
                    ┌──▼───────────────────▼───┐
                    │ Living Stage server       │
                    │ POST /api/authoring/validate │
                    │ POST /api/authoring/import   │ → repo.createScript single transaction (0 events; opening may add 1 author opening turn)
                    │ POST /api/authoring/update   │ → in-place update only without real play turns / events / extra branches (authored opening rebuilt)
                    │ POST /api/authoring/delete   │ → Authoring-imported scripts only (requires confirmation)
                    │ POST /mcp                    │ → embedded MCP Streamable HTTP (stateless)
                    └──────────────────────────┘
```

- **Skill is responsible for "writing well"**: teaches the Agent Living Stage's chapters / scenes / dramatis personae / knowledge distribution / hidden truth / scene-card design, plus the validate–fix–import workflow. Skill sources live in `skills/living-stage-author/` (`SKILL.md` + `references/authoring-draft.md` + `references/craft.md` + `examples/example-draft.json` + `CHANGELOG.md`); `SKILL.md` frontmatter carries a `version`, and the app's Settings → External Agent shows installed versions and a reminder for outdated copies; migration notes live in the skill `CHANGELOG.md` (1.0 → 1.1 needs no draft migration).
- **MCP is responsible for "writing valid and importing"**: exposes validation / preview / import / update / delete / script queries as schema-defined tools so the Agent does not have to hand-craft curl requests or guess fields.
- **CLI is the portable fallback**: it shares the same client and validator with MCP; any host that can run commands can still use the full workflow without MCP support.
- **Authoring Draft v1** is the only artifact the Agent writes: ref-based, with no internal ids, no events and no turns. On import the server translates refs into internal ids and writes everything atomically; failures never leave half-created scripts, and repeated imports are idempotent by `draftId`.

## Why not a simpler direct approach

| Approach | Problem |
| --- | --- |
| Skill + existing granular HTTP CRUD (POST character / scene / fact…) | Every write request commits separately with no cross-request transaction, so failures leave partial data; `POST /characters` also writes an extra `introduceCharacter` event; initial `knows` / relationships / conditions / goals / inventory cannot be initialized as completely as `createScript`, requiring extra `ops` calls; order-sensitive and easy for an Agent to duplicate or break. |
| Have the Agent generate a `.lspkg` ZIP directly | `.lspkg` is a full archive (manifest hashes, initial-state, branches, events, turns, summaries, cover assets) aimed at export / backup rather than authoring from scratch; hand-crafting it easily breaks hashes / event sequence / state shapes, and errors only appear on import with no friendly per-field validation. |
| Reuse `WorkshopDraft v2` + `/api/workshop/*` | Workshop drafts target AI card drawing: fixed 1 chapter / 1 scene or 2 chapters / 4–6 scenes, 3–5 characters, 2–4 locations, mandatory playable / isolation / ending / revealPlan semantics, and no aliases, initial relationships, conditions, inventory and other full initial state; published scripts get `source: "workshop"`. Fits the workshop, not general authors. |
| No MCP, only HTTP API + Skill | Feasible, but the Agent must assemble tool schemas, validation feedback and "local service not running" hints by itself; MCP also lets clients without shell access use it and makes parameter shapes discoverable. |
| Only MCP, no Skill | The Agent can call tools but does not know how Living Stage plays: it may write a linear novel, put all truth into intro, turn extras into characters, or misunderstand knowledge distribution. Skill is half the quality. |

Therefore the recommendation is: **Skill (craft) + Authoring Draft (stable contract) + shared validation core + MCP / CLI dual entry**. MCP is not mandatory — if only one entry can be supported, keep **Skill + CLI** (covers every Agent that can run commands); MCP adds a typed experience for MCP-capable hosts.

## Authoring Draft v1

Full field table / defaults / limits: [`skills/living-stage-author/references/authoring-draft.md`](../skills/living-stage-author/references/authoring-draft.md); writing craft: [`references/craft.md`](../skills/living-stage-author/references/craft.md); complete example: [`examples/example-draft.json`](../skills/living-stage-author/examples/example-draft.json). Core design:

- `version: 1`, `draftId` (idempotency key), `title`, `premise`, `intro`, `mode`, `playerCharacterRef`, `tags`, `style`, `narratorTone`, `rules`, `notes`.
- `locations[]` (with `exits`), `chapters[].scenes[]` (scene cards: `locationRef` / `time` / `mood` / `goal` / `entryCondition` / `exitCondition` / `cast` / `ensemble`).
- `characters[]`: four-level `tier`, `scope` / `scopeRef`, `lifecycle`, `aliases`, `purpose`, free-form `profile` (recommended keys `role` / `description` / `personality` / `speechStyle` / `privateNotes`), `relatedThreadRefs`, `initial` (`aliveStatus` / `locationRef` / `mood` / `goals` / `conditions` / `inventory` / `relationships`).
- `opening[]` (optional, recommended): first-scene opening stage blocks (`narration` / `action` / `dialogue`, ≤12 blocks, ≤2000 chars each); dialogue `characterRef` must be in the first scene `cast` and cannot be `playerCharacterRef`, and must not speak for the player character. On import it becomes the first turn of the first scene (no state event) with initial context manifest; the player can edit / generate alternatives. When omitted, the player can use "AI writes opening" or type the first line in the app.
- `lore[]`, `threads[]`, `facts[]`; fact `knownByRefs` directly expresses knowledge distribution: omitted / `null` = initially known by all characters (public), array = known only by listed characters, `[]` = initially known by nobody (hidden truth). Character initial `knows` is derived automatically from facts to avoid two inconsistent sources.
- **Image assets (optional)**: top-level `cover` (library cover), `characters[].avatar`, `chapters[].background`, `scenes[].background` (`preset:<id>` or data URL), `scenes[].ambient` (`"" | fog | rain | drone`). Images accept only png / jpeg / webp / gif base64 data URLs, decoded size ≤2MB each (no http links / SVG / local paths); consistent with existing cover / avatar / background validation and editable later in the Living Stage editor.
- All references use Agent-defined ASCII `ref` values (independent namespace per collection); on import they map to internal ids and `ref → id` mapping is stored in `ScriptMeta.authoring.refs`. No internal ids, turns, events or state-change history are written by the author.
- Unknown fields are rejected with paths; errors use `path: reason` for easy Agent correction. Warnings do not block (e.g. hidden fact known by nobody initially, first scene cast contains archived / unconscious characters, character not present in any scene).
- Friendly defaults: `mode` defaults to `director`; `tier` defaults to `recurring`; `arc` / `bit` `scopeRef` defaults to first chapter / first scene; scene location and initial character location default to first location / first scene location; `facts[].certainty` defaults to `0.8`.
- Hard validation: every scene `cast` has at least 1 character; all references exist; immersive scripts must have `playerCharacterRef` in first scene `cast`; `scope=script` cannot carry `scopeRef`; relationships cannot target self; `profile` cannot contain `__proto__` / `constructor` / `prototype` keys; image asset format and size checks.
- Except for the author opening turn created from `opening`, does not include turns / events / summaries / workshop fields.

## Server API

Implementation: `packages/engine/src/authoring.ts` (pure functions: `parseAuthoringDraft` / `validateAuthoringDraft` / `buildAuthoringPreview` / `materializeAuthoringDraft`) and `packages/server/src/authoring.ts` (idempotency + transaction + update / delete).

Authoring Draft JSON request body limit is raised to **32MB** to allow embedded images (default API limit 8MB).

### `POST /api/authoring/validate`

Body: `{ "draft": <AuthoringDraft> }`. Does not write the database. Response:

```json
{
  "ok": true,
  "errors": [],
  "warnings": ["Fact initially known by nobody (knownByRefs is empty): …"],
  "summary": { "mode": "immersive", "chapters": 1, "scenes": 3, "characters": 4, "locations": 3, "lore": 2, "threads": 3, "facts": 6, "publicFacts": 3, "hiddenFacts": 3, "openingBlocks": 3, "playerCharacterRef": "lin", "playerCharacter": "林砚" },
  "preview": "# 《…》\n…"
}
```

Validation failure still returns 200 with `ok: false` and empty `preview`; missing `draft` returns 400.

### `POST /api/authoring/import`

Body: `{ "draft": <AuthoringDraft> }`.

- Validation failure → 422 (no writes).
- New `draftId` → `201`, `{ scriptId, branchId, firstChapterId, firstSceneId, title, chapterCount, sceneCount, characterCount, locationCount, loreCount, threadCount, factCount, openingBlocks, created: true, warnings }`.
- Existing script with same `draftId` (`ScriptMeta.authoring.draftId`) → `200`, returns existing script result with `created: false`, no changes.
- Import goes through `repo.createScript` single transaction: meta (`source: "manual"`, `cover?`, `authoring: { version: 1, draftId, importedAt, notes?, refs }`), all character initial state (location / mood / goals / conditions / inventory / relationships / `knows` / avatar), locations (with `exits`), chapters (with background), scenes (`order` globally, background and ambient), lore (with FTS index), threads, facts; if the draft has `opening`, writes the first turn of the first scene (`manifest.opening: true, authoredOpening: true`, with initial context, no event; otherwise 0 turns), 0 events, 1 main branch. `authoring` metadata (including `updatedAt` / `refs`) round-trips through `.lspkg` export / import (`SCRIPT_FIELDS` in `package.ts` includes `authoring`).

### `POST /api/authoring/update`

Body: `{ "scriptId": "…", "confirmed": true, "draft": <AuthoringDraft> }`.

- `confirmed` must be strictly `true` (otherwise 400), to ensure user confirmation and prevent Agents from overwriting by mistake.
- Only scripts with `ScriptMeta.authoring` may be updated (otherwise 400); missing script → 404; validation failure → 422; new `draftId` already used by another script → 409.
- Only scripts with **no real turns / events / extra branches** (besides main) may be updated (the authored opening turn created from `opening` is rebuilt with the draft and does not count as real play; otherwise 409; import a new script with a new `draftId` instead).
- Replaces content with the new draft as a whole: entities with the same `ref` keep original internal ids (through `authoring.refs`), new refs get new ids, omitted entities are removed; rebuilds initial state, main branch base state, seq 0 snapshot and FTS; preserves original `importedAt`, writes `updatedAt` and new `refs`, and updates `draftId` to the new draft's `draftId`.
- Returns `200` with the same counts as import (including `openingBlocks`) + `created: false, updated: true, warnings`.

### `POST /api/authoring/delete`

Body: `{ "scriptId": "…", "confirmed": true }`.

- `confirmed` must be strictly `true` (otherwise 400).
- Only scripts with `ScriptMeta.authoring` may be deleted (other scripts → 400; ask the user to delete them in the Living Stage UI); missing → 404; also clears that script's autoRun flags.
- Cascades inside a transaction to delete the entire script and all attached data (same as `Repo.deleteScript`); returns `200 { ok: true, scriptId, title, draftId }`. Irreversible.

HTTP write requests follow existing local security boundaries: browserless clients send `Content-Type: application/json`, Host must be loopback; MCP / CLI call `127.0.0.1` directly without extra auth (consistent with Living Stage's local API model).

## MCP server (stdio and embedded Streamable HTTP)

Location: `packages/mcp/` (`@living-stage/mcp`). Node ≥22 runs `.ts` directly with **zero third-party dependencies** (minimal JSON-RPC 2.0 implementation supporting `initialize` / `notifications/initialized` / `ping` / `tools/list` / `tools/call`). Environment variable `LIVING_STAGE_URL` overrides server URL (default `http://127.0.0.1:4173`).

| Tool | Purpose | Writes DB / needs running server |
| --- | --- | --- |
| `living_stage_authoring_guide` | Compact schema, semantics and rules | No |
| `living_stage_validate_draft` | Offline draft validation returning `ok / errors / warnings / summary / preview` | No |
| `living_stage_preview_draft` | Author-side Markdown preview | No |
| `living_stage_import_draft` | Local precheck → `POST /api/authoring/import` transactional import (idempotent) | Yes, server must run |
| `living_stage_update_imported_script` | Local precheck → `POST /api/authoring/update` whole-script update; rejected unless `confirm: true` | Yes, server must run |
| `living_stage_delete_imported_script` | `POST /api/authoring/delete` deletes Authoring-imported script; rejected unless `confirm: true` | Yes, server must run |
| `living_stage_list_scripts` | List scripts (verify results / duplicate names) | No (read-only server) |
| `living_stage_get_script` | Read script snapshot (omits turn / event prose, returns counts) | No (read-only server) |
| `living_stage_health` | Check Living Stage server is online | No (read-only server) |

Update / delete tools when `confirm !== true` **return a local error and send no HTTP request**; server endpoints also require `confirmed: true`. Tool descriptions instruct the Agent to explain impact to the user and obtain explicit consent before passing `confirm: true`.

### Option 1: Embedded Streamable HTTP endpoint (recommended, no stdio process)

Living Stage itself exposes a stateless **Streamable HTTP** MCP endpoint: `POST http://127.0.0.1:4173/mcp`.

- Accepts single or batch JSON-RPC 2.0 (`Content-Type: application/json`) and reuses the same `handleRpcMessage` / `TOOLS` as stdio; tools calling this server automatically use current `Host` as base URL.
- Notification-only requests return `202` with empty body; normal requests return `200 application/json` (object for single, array for batch); `DELETE /mcp` returns `{ ok: true }` (stateless, no session); `GET /mcp` returns `405` (no server-push stream).
- Same local security boundary as `/api/*`: loopback Host only, same-origin / `Content-Type: application/json` on writes (non-JSON → 415); request body limit 32MB (supports drafts with embedded images).

Client config examples:

OpenCode (`~/.config/opencode/opencode.json`, `mcp.servers` shape matches local config):

```json
{
  "mcp": {
    "servers": {
      "living-stage": {
        "type": "remote",
        "url": "http://127.0.0.1:4173/mcp"
      }
    }
  }
}
```

Claude Code / generic `mcpServers` (`~/.claude.json` or project `.mcp.json`):

```json
{
  "mcpServers": {
    "living-stage": {
      "type": "http",
      "url": "http://127.0.0.1:4173/mcp"
    }
  }
}
```

Cursor (`~/.cursor/mcp.json` or project `.cursor/mcp.json`) uses `mcpServers.living-stage = { "type": "http", "url": "http://127.0.0.1:4173/mcp" }`.

DeepSeek Harness (dsh) and magpie are handled separately by the installer (see one-click install / settings UI below): dsh writes `@deepseek-ai/dsh-mcp-client` streamable-http / stdio insert blocks into `~/.dsh/profiles/*/cordis.patch.yml`; magpie uses its local `magpie` CLI to write its Library (`living-stage` MCP server and `living-stage-author` Skill) and sync to agents.

### Option 2: stdio process

```bash
node packages/mcp/src/server.ts     # or npm run mcp
```

stdio config example (replace path with your Living Stage directory):

```json
{
  "mcpServers": {
    "living-stage": {
      "command": "node",
      "args": ["<path-to-living-stage>/packages/mcp/src/server.ts"],
      "env": { "LIVING_STAGE_URL": "http://127.0.0.1:4173" }
    }
  }
}
```

OpenCode stdio form: `mcp.servers["living-stage"] = { "type": "local", "command": ["node", "<path-to-living-stage>/packages/mcp/src/server.ts"], "environment": { "LIVING_STAGE_URL": "http://127.0.0.1:4173" } }`.

## CLI (without MCP)

```bash
node scripts/living-stage-author.mts validate <draft.json> [--json]
node scripts/living-stage-author.mts preview <draft.json>
node scripts/living-stage-author.mts import <draft.json> [--url http://127.0.0.1:4173]
node scripts/living-stage-author.mts update <scriptId> <draft.json> --confirm [--url http://127.0.0.1:4173]
node scripts/living-stage-author.mts delete <scriptId> --confirm [--url http://127.0.0.1:4173]
node scripts/living-stage-author.mts guide
```

`validate` / `preview` / `import` / `update` share the local validation and HTTP client in `packages/mcp/src/client.ts`; file argument `-` reads from stdin. `import` / `update` validate locally first and skip HTTP requests if validation fails. `update` / `delete` without `--confirm` are rejected with an explanation and do nothing.

## Installing Skill and MCP (one-click / manual)

### One-click installer `npm run author:install`

Implementation: `packages/mcp/src/install.ts` (pure function core) + `scripts/author-install.mts` (thin CLI).

```bash
npm run author:install
npm run author:install -- --clients opencode,claude --transport http --url http://127.0.0.1:4173
npm run author:install -- --scope project --transport stdio
npm run author:install -- --dry-run
```

- Default (`--scope user`) copies `skills/living-stage-author/` into each client's skills directory and writes MCP config:
  - OpenCode: `~/.config/opencode/opencode.json` → `mcp.servers.living-stage`; Skill at `~/.config/opencode/skills/living-stage-author`
  - Claude: `~/.claude.json` → `mcpServers.living-stage`; Skill at `~/.claude/skills/living-stage-author`
  - Cursor: `~/.cursor/mcp.json` → `mcpServers.living-stage` (Cursor does not use `SKILL.md`; Skill reports skipped with a note)
  - DeepSeek Harness (dsh): Skill at `~/.dsh/skills/living-stage-author`; MCP appends a managed `- insert:` block to `~/.dsh/profiles/*/cordis.patch.yml` (`@deepseek-ai/dsh-mcp-client`, `serverName: "living-stage"`, `streamable-http` + url for http, `node <server.ts>` + `LIVING_STAGE_URL` for stdio); repeated installs keep a single managed block and preserve other content
  - Magpie: operates its Library through local `magpie` CLI (`library skill take-over living-stage-author` or overwrite library skill dir + `library sync`; `library mcp show/rm/add living-stage <url|node server.ts> agents=dsh,opencode --local` + `library sync`; http writes `url`, stdio writes `command: node` / `args` / `env.LIVING_STAGE_URL`); matching `magpie library.json` MCP entry with `agents: ["dsh","opencode"]` and `local: true` counts as configured
- Default `--transport http` writes embedded endpoint `http://127.0.0.1:4173/mcp` (OpenCode `{ "type": "remote", "url": … }`; Claude / Cursor `{ "type": "http", "url": … }`; dsh `streamable-http`; magpie `transport: "http"`); `--transport stdio` writes `node <repo>/packages/mcp/src/server.ts` and `LIVING_STAGE_URL`.
- `--scope project` applies only to OpenCode / Claude / Cursor (`.opencode/skills/`, `.claude/skills/`, `opencode.json`, `.mcp.json`, `.cursor/mcp.json`); dsh / magpie are user-scope only (skipped in project scope); `--clients` limits clients (`opencode,claude,cursor,dsh,magpie`); `--skills-only` / `--mcp-only` do only that part; `--dry-run` prints without writing; `--home` / `--project` override directories (tests).
- Merging config preserves other fields and other MCP servers; existing identical entries report `unchanged` (idempotent); config files may contain JSONC comments / trailing commas (normalized to standard JSON on write); invalid JSON errors and **leaves the original file untouched**. Restart open client sessions to apply.

### Settings UI (Living Stage → top bar Settings → External Agent)

The same installer is wired into the Settings dialog: inspect OpenCode / Claude Code / Cursor / DeepSeek Harness (dsh) / Magpie Skill and MCP status (installed / outdated / missing / not supported; configured / outdated / missing / error), tick clients, pick transport (embedded HTTP `/mcp` or stdio), click "Install / update Skill and MCP config" to write. It also shows the MCP endpoint, stdio command and CLI command. dsh / magpie support user scope only.

- `GET /api/authoring/install/status?transport=http|stdio&scope=user|project`: read-only status + `mcpUrl` / `serverPath` (`createApp` `AppOptions.authorHome / authorProjectRoot` allow tests to inject temp dirs).
- `POST /api/authoring/install`: body `{ clients?, transport?, scope?, skillOnly?, mcpOnly? }`; baseUrl uses current request Host; returns `{ install, status }`.

### Manual Skill installation

Skill source directory: `skills/living-stage-author/` (`SKILL.md` is the entry; `references/` and `examples/` travel with the directory).

- OpenCode (global): copy / link the entire directory to `~/.config/opencode/skills/living-stage-author` (Windows: `C:\Users\<you>\.config\opencode\skills\living-stage-author`); project `.opencode/skills/` also works.
- Claude Code: copy to `~/.claude/skills/living-stage-author` (or project `.claude/skills/`).
- DeepSeek Harness (dsh): copy to `~/.dsh/skills/living-stage-author`; MCP is written by installer to `~/.dsh/profiles/*/cordis.patch.yml`.
- Magpie: use `magpie library` CLI to write Library (`living-stage` MCP server and `living-stage-author` Skill) and sync to agents.
- Other hosts supporting Agent Skills (`SKILL.md` + `name` / `description` frontmatter) can place it in their own skills directory.

The Skill documents both MCP-first and CLI-fallback usage; the Agent can still complete the full flow without MCP configured.

## End-to-end usage (for users / Agents)

1. Start Living Stage in its directory: `npm start` (default `http://127.0.0.1:4173`).
2. Run `npm run author:install` (or install manually), restart the Agent session so it loads the `living-stage-author` Skill and `living-stage` MCP.
3. Tell the Agent: "Write a two-chapter harbor-mystery immersive script for Living Stage; I play the returning investigator."
4. The Agent follows the Skill: set boundaries → write Authoring Draft JSON → iterate with `living_stage_validate_draft` → `living_stage_import_draft` → report `scriptId`.
5. Open the Living Stage home page to see and enter the new script. To modify an imported script that has not been played, ask the Agent to revise the draft and call `living_stage_update_imported_script` (needs your confirmation); to delete, `living_stage_delete_imported_script` (needs your confirmation).

## Tests

- `tests/mx-authoring.test.mts`: example validation / preview / errors & defaults / image assets (cover / avatar / background / ambient) validation & persistence / HTTP validate & import full-state assertions / idempotency and 422 no-write / incremental update (same ref keeps id, omitted removed, new entities, confirmation gate, 409 after turns) / delete (confirmation gate, Authoring scripts only) / `.lspkg` round-trip preserving `authoring` and assets.
- `tests/mx-mcp.test.mts`: JSON-RPC dispatch, offline tools, server-not-running hints, health / import / idempotency / list / get on a real local server, update / delete confirmation gate, embedded Streamable HTTP `/mcp` endpoint (initialize / notification 202 / tools / batch / 415 / 405 / DELETE).
- `tests/mx-install.test.mts`: one-click installer (user-scope default three clients, merge preserving other servers, idempotent unchanged, project scope + stdio, dry-run, skills-only / mcp-only, invalid JSON protection, dsh managed block & status / transport switching, magpie Library path with mock CLI, settings API).

## Boundaries and future work

- **Implemented**: Authoring Draft v1 image assets (cover / avatar / chapter & scene backgrounds / ambient; only base64 data URLs ≤2MB or built-in background presets, no external links / SVG / local files); MCP / CLI / HTTP update (whole replacement, only without real play turns / events / extra branches; authored opening turns are rebuilt, same ref keeps id) and delete (Authoring-imported scripts only), all requiring user confirmation (`confirm: true` / `confirmed: true` / `--confirm`); embedded stateless Streamable HTTP MCP endpoint `POST /mcp`; `npm run author:install` and Settings → External Agent one-click install of Skill + MCP config (opencode / claude / cursor / dsh / magpie).
- **Boundaries / not done**: update is not field-level patch — it rebuilds initial entities from the new draft and does not preserve later user edits to those entities; scripts with existing real play (real turns / events / branches) cannot be updated / deleted through this tool (an authored opening turn alone does not block update) — import a new script with a new `draftId` and pick in the Living Stage UI. Embedded `/mcp` is stateless (no GET SSE stream / session resume), returns JSON instead of SSE stream. Installer supports opencode / claude / cursor / dsh (DeepSeek Harness) / magpie (operates its Library through local `magpie` CLI); dsh / magpie are user-scope only, others support user / project scopes. Magpie integration requires the `magpie` command installed locally (missing command errors on write). Image assets never read local file paths; large images enlarge draft JSON (request limit 32MB).
