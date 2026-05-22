# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev              # Start Electron dev server with HMR
npm run dev:fresh        # Dev mode with temporary HERMES_HOME (clean state)
npm run build            # Typecheck + production build
npm run typecheck        # Full typecheck (node + web configs)
npm run lint             # ESLint across the project
npm run format           # Prettier across the project
npm run test             # Run all Vitest tests once
npm run test:watch       # Vitest in watch mode
npx vitest path/to/file  # Run a single test file or filter by name (-t)
```

Platform packaging: `npm run build:mac`, `npm run build:win`, `npm run build:linux`, `npm run build:rpm`

## Architecture

This is an **Electron 39 + React 19 + TypeScript** desktop app for Hermes Agent — a self-improving AI assistant. It uses `electron-vite` for build tooling, Tailwind CSS 4 for styling, `better-sqlite3` for local session storage with FTS5, and i18next for internationalization.

### Three layers (standard Electron)

- **`src/main/`** — Main process: all system access, IPC handlers, Hermes integration (gateway management, chat API, installer), config management. All IPC handlers are registered in a single monolithic `setupIPC()` function in `index.ts`
- **`src/preload/`** — Two entry points: `index.ts` (main preload) exposes `window.hermesAPI` and `window.electron` via `contextBridge`, `index.d.ts` declares the full typed API surface (~90 methods) for renderer use. `askpass.ts` is a separate preload entry for SSH askpass
- **`src/renderer/src/`** — React app: imported via `@renderer` alias (configured in both Vite and Vitest). Screens are in `screens/`, shared components in `components/`, shared hooks in `hooks/`

### Shared code (`src/shared/`)

The contract between main and renderer processes. Both sides import from here freely.

- **`attachments.ts`** — `Attachment` type, `AttachmentKind`, size limits (`MAX_IMAGE_BYTES: 20MB`, `MAX_TEXT_BYTES: 256KB`, `MAX_ATTACHMENTS_PER_MESSAGE: 10`), MIME allowlists (image: png/jpeg/webp/gif; text: 50+ extensions), and helpers (`isImageMime`, `isTextFile`, `getFileExtension`). Main process validates; renderer uses for preview/drag-drop
- **`i18n/`** — Shared `sharedI18n` i18next instance used by both the renderer's `I18nProvider` and the main process locale handler. `config.ts` defines 8 supported locales (`AppLocale`), with `zh-CN` as source/fallback/default. ~160 locale files across 20 namespaces (chat, settings, sessions, etc.)

### Three connection modes (central to the entire app)

Almost every IPC handler branches on connection mode (`local` | `remote` | `ssh`):

1. **Local** — A Python Hermes gateway process (`hermes-agent gateway`) spawns on `127.0.0.1:8642`. The desktop manages its lifecycle
2. **Remote** — HTTP calls to an external Hermes API server. No local Python process
3. **SSH** — SSH tunnel forwards a remote gateway port locally, plus SSH exec for file operations (config, sessions, skills, etc.)

`getConnectionConfig()` (in `config.ts`) reads `~/.hermes/desktop.json`. Mode routing in `hermes.ts` determines whether chat goes through the HTTP API or CLI fallback.

### Chat flow

1. Renderer calls `window.hermesAPI.sendMessage()` → IPC `send-message` handler
2. Main process lazy-starts the local gateway if needed, ensures SSH tunnel
3. `sendMessage()` in `hermes.ts` routes to `sendMessageViaApi()` (HTTP streaming to `/v1/chat/completions`) or `sendMessageViaCli()` (spawns Python CLI) as fallback
4. SSE streaming events (`chat-chunk`, `chat-done`, `chat-tool-progress`, `chat-usage`, `chat-error`) are pushed back to renderer via `event.sender.send()`

### IPC patterns

- **Channel naming:** `kebab-case` raw string literals, duplicated between `setupIPC()` and the preload bridge. No enum or constants registry
- **Request/response:** Standard `ipcMain.handle("channel-name", handler)` with `ipcRenderer.invoke("channel-name", ...args)` in the preload
- **Push events (main→renderer):** `event.sender.send("event-name", data)` in main; preload wraps `ipcRenderer.on(...)` into `on*` methods that return a cleanup function (unsubscribe). Push channels: `chat-chunk`, `chat-done`, `chat-tool-progress`, `chat-usage`, `chat-error`, `install-progress`, `update-available`, `update-download-progress`, etc.
- **All handlers** live in one `setupIPC()` function in `src/main/index.ts` (lines 324-1280)

### Renderer state management

No Redux, Zustand, or global store. State is intentionally minimalist:

- **`App.tsx`** — Top-level `useState` for screen routing (splash/welcome/installing/setup/main), `installError`, `connectionMode`
- **`Layout.tsx`** — Holds all workspace state: `view` (which of 14 screens), `messages` (ChatMessage[]), `currentSessionId`, `activeProfile`, update state — all plain `useState`. Tabs use a "lazy mount, display:none toggle" pattern via a `visitedViews` Set
- **Contexts:** `ThemeProvider` (light/dark/system, persisted to localStorage) and `I18nProvider` (locale, syncs with main process via IPC)
- **Chat hooks** (`screens/Chat/hooks/`) — 7 custom hooks: `useChatIPC`, `useChatActions`, `useChatScroll`, `useFastMode`, `useInputHistory`, `useLocalCommands`, `useModelConfig`. One shared hook: `useDiscoveredModels` in `hooks/`
- **No React Router** — single-page app with manual view switching

### Config management (`config.ts`)

- **`config.yaml`** — Active profile's YAML config. Read/written using indentation-aware YAML path resolution (dotted keys like `memory.provider`, `model.default`). Writes edit in-place, preserving whitespace and comments
- **`.env`** — Profile environment variables (API keys). `readEnv()` / `setEnvValue()` parse and edit
- **`auth.json`** — OAuth credential pool per profile
- **`desktop.json`** — Desktop-specific state (connection mode, remote URL, SSH config)
- Config reads are cached with a 5-second TTL, invalidated on write

### Profiles

Each named profile has its own directory under `~/.hermes/profiles/<name>/` with isolated `config.yaml`, `.env`, `memory.md`, `SOUL.md`, etc. Most IPC handlers accept an optional `profile` parameter. When omitted, the active profile is used.

### Key main process modules

- `hermes.ts` — Gateway lifecycle, chat API/CLI routing, SSE streaming, health polling, remote connection testing
- `config.ts` — YAML/env/JSON config read/write with caching, model config, credential pool, platform toggles
- `security.ts` — URL allowlists (`isAllowedExternalUrl`, `isAllowedAppNavigationUrl`), webview hardening (`hardenAttachedWebContents`), CSP management. Critical for Electron security posture
- `installer.ts` — Hermes Agent install, verification, doctor, update, backup/import, log reading
- `sessions.ts` — Session list/messages/delete/search with better-sqlite3 FTS5
- `skills.ts` — Install/uninstall/list skills (bundled + user-installed)
- `profiles.ts` — Profile CRUD with cloning support
- `cronjobs.ts` — Cron job management backed by `~/.hermes/cron/jobs.json`
- `ssh-remote.ts` — SSH exec wrapper for all remote file/config operations
- `ssh-tunnel.ts` — SSH tunnel management with health checking
- `claw3d.ts` — Hermes Office (3D interface) setup and process management

### Key renderer constants

`src/renderer/src/constants.ts` (~860 lines) is the app's dictionary: provider list (173+ providers with presets for LM Studio, Ollama, vLLM, llama.cpp), env var sections (~70 env vars), 16 messaging gateway platforms, install commands, and theme constants.

### Tests

Vitest with `jsdom` environment (`globals: true` in config), `@testing-library/react` for UI component tests, `vi.fn()` for mocking. Tests live in `tests/` and inline beside source (`src/**/*.test.ts`). Aliases `@renderer` and `@shared` are configured in `vitest.config.ts` (note: `@shared` only works in Vitest, not in the Vite/tsconfig builds — main process code uses relative paths for shared imports). The setup file is `src/renderer/src/test/setup.ts`.
