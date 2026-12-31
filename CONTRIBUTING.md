# Contributing to Living Stage

Thanks for your interest in improving Living Stage (幕间)!

## Ways to contribute

- Report bugs or propose features via GitHub Issues.
- Submit example scripts, model adapter improvements, translations, UI polish,
  or documentation fixes via Pull Requests.
- Share reproducible feedback with your Node version, OS, model provider and
  steps to reproduce.

## Development setup

```bash
npm install
npm run build:web
npm test
npm run typecheck
```

- Node.js **22.18+** is required (native TypeScript execution and `node:sqlite`).
- Run the app locally with `npm start` (http://127.0.0.1:4173) or `start.bat` / `start.sh`.
- Frontend dev server: `npm run dev:web` (port 5173, proxies `/api` to 4173).

## Pull Request checklist

- [ ] `npm test` passes
- [ ] `npm run typecheck` passes
- [ ] `npm run build:web` passes when frontend files changed
- [ ] Tests added / updated for bug fixes and behavior changes
- [ ] UI copy uses `__t("中文", vars?)` and has a matching entry in
      `packages/web/src/i18n-en.ts` (plus `docs/i18n-glossary.md`); English
      README/docs updated when applicable
- [ ] No real API keys, credentials, personal paths or private data are committed
- [ ] State-changing fields update types, projection, validation and rollback
      logic together with tests
- [ ] Explain the motivation, behavior changes and verification in the PR

## Code conventions

- Use erasable TypeScript syntax only (no `enum`, `namespace`, constructor
  parameter properties); Node runs `.ts` files directly.
- Core engine (`packages/engine`) must stay pure TypeScript with zero IO.
- Events are append-only; never delete history. All state changes go through the
  transactional repository / turn-runner entry points.
- Tests use built-in `node:test` + `node:assert/strict` and must not spawn
  subprocesses or call real LLMs.
- Keep changes consistent with existing naming and structure in the surrounding
  code; avoid adding heavy dependencies.

## License

By contributing, you agree that your contributions will be licensed under the
Apache License, Version 2.0 (see `LICENSE`).
