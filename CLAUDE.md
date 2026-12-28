# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm install         # install dependencies
npm run dev         # start Vite dev server (client, :3000) + Express API server (:8080) together
npm run dev:client  # just the Vite dev server
npm run dev:server  # just the Express API server (tsx watch)
npm run build       # build frontend (vite build -> dist/) and bundle backend (esbuild -> dist-server/index.mjs)
npm run start       # NODE_ENV=production node dist-server/index.mjs (serves dist/ and /api from one process)
npm run preview     # preview the frontend production build (static only, no /api backend)
npm run lint        # strict type-check across both client and server (tsconfig.app.json + tsconfig.server.json)
npm test            # run Vitest unit/integration tests (vitest run)
npm run clean       # remove build outputs
```

Requires a `.env` file (see `.env.example`) with `GOOGLE_CLOUD_PROJECT` (and optionally `GOOGLE_CLOUD_LOCATION`, default `global`, plus `ALLOWED_MODELS`, `FALLBACK_MODEL`, and `RATE_LIMIT_RPM`). Auth is via Application Default Credentials — `gcloud auth application-default login` locally, or a dedicated least-privilege service account (`roles/aiplatform.user`) in production. There is no API key anywhere in this app.

## Architecture

This is a React 19 SPA with a thin Express 5 backend that proxies chat requests to Vertex AI. The frontend never talks to Vertex AI directly and holds no credentials.

- **`server/app.ts`** — Express 5 application factory (`createApp`), cleanly separated from socket binding for testability. Configures `helmet` security headers, per-IP rate limiting on `/api/chat` (`express-rate-limit`, `RATE_LIMIT_RPM` default `20`), strict `zod` request validation (model allowlist via `ALLOWED_MODELS`, text-only `message`/`history`, payload size limits), and exposes:
  - `GET /healthz` — health probe.
  - `GET /api/config` — returns configured `models` and `defaultModel`.
  - `POST /api/chat` — stateless Vertex AI chat proxy using the `@google/genai` SDK (`vertexai: true`, via ADC) with `systemInstruction` from `src/lib/constants.ts`. Handles backend 429 exponential backoff retries and automatic fallback to `FALLBACK_MODEL` (default `gemini-4-hydrogen`), streams responses as newline-delimited JSON (`application/x-ndjson`), and aborts cleanly on client disconnect.
- **`server/index.ts`** — HTTP server entrypoint. Instantiates `createApp()`, mounts static serving of `dist/` with SPA fallback in `NODE_ENV=production`, binds `PORT`, and handles graceful `SIGTERM`/`SIGINT` shutdown. Compiled to `dist-server/index.mjs` by `esbuild` during `npm run build` so production runs directly on `node` without `tsx`.
- **`src/App.tsx`** — top-level UI shell: resizable two-panel layout (input/chat on the left, scrollable artifact tab bar on the right: Optimized Prompt, Optimized Code, 429 Report, Skill, Integration Guide, Prompt Tips). Owns conversation `history`, artifact state, form inputs, `AbortController` cancellation on reset/unmount, NDJSON frame parsing, and `requestAnimationFrame`-throttled stream state updates.
- **`src/components/*`** — modular React 19 UI components:
  - `MarkdownRenderer` — `react-markdown` + `remark-gfm` with `react-syntax-highlighter` (`PrismLight` with selective language registration for lean bundles).
  - `ArtifactContent` — shared renderer for artifact panes (main view and fullscreen modal) with `CopyButton` on every artifact tab.
  - `CopyButton` — clipboard copy control with visual confirmation state.
  - `ToggleSwitch` — accessible toggle control for resilience strategy flags.
  - `FullscreenDialog` — native HTML `<dialog>` fullscreen viewer for artifacts.
- **`src/lib/constants.ts`** — the actual "product": `systemInstruction` is the large prompt that tells Gemini how to behave (an "expert Google Cloud AI Architect" persona) and dictates the exact `## 1.`–`## 5.` markdown heading contract the model must follow in every response. Also holds the example prompt/code pairs shown in the initial form (`PROMPT_WITH_CONTEXT`/`CODE_WITH_CONTEXT` and the `_WITHOUT_CONTEXT` variants), the static `PROMPT_TIPS_MD`, and `generateIntegrationGuide()` which builds the "Integration Guide" tab client-side by regex-extracting the function name/async-ness out of the model's generated code and splicing it into a FastAPI/batch-processing template.
- **`src/lib/parser.ts`** — `parseArtifacts()` regex-splits the streamed model response on the `## 1. Optimized Prompt` / `## 2. Optimized Code` / `## 3. 429 Error Reduction Report` / `## 4. requirements.txt` / `## 5. Skill Files` headings (in that fixed order) to populate the artifact tabs and separate out the conversational preamble shown in chat.
- **Tests (`vitest`)** — unit and integration test coverage run via `npm test` (including parser extraction, server validation/rate limiting/retry-fallback/NDJSON streaming, and integration guide generation).

### Data flow

1. User fills in the initial prompt/code form (or a chat follow-up) in `App.tsx`.
2. `handleSend` `fetch`es `POST /api/chat` (with an `AbortController` signal) sending `{ model, history, message }`. Vite's dev server proxies `/api` to Express per `vite.config.ts`.
3. `server/app.ts` validates the payload with `zod`, enforces the model allowlist and rate limit, creates a fresh `ai.chats.create({ model, history, config: { systemInstruction, tools: [{ googleSearch: {} }] } })`, and streams `chat.sendMessageStream(...)` frames as NDJSON (`application/x-ndjson`). On 429 errors, the backend retries with exponential backoff and falls back to `FALLBACK_MODEL` if needed.
4. The client reads the NDJSON stream via `response.body.getReader()`, decodes frames, and schedules `requestAnimationFrame`-throttled re-parses via `parseArtifacts()` to progressively populate the chat bubble and all five artifact fields. Once the stream completes, the turn is appended to `history` as `{ role: 'user', ... }` / `{ role: 'model', ... }` pairs.
5. Artifacts persist across chat turns — a later message that omits a heading keeps the previous value (`parsed.X || prev.X`), so the model is instructed to always re-emit all five sections.

### Coupling to watch when editing

- `systemInstruction`'s output-format contract (the exact `## N. <Title>` headings/order) and the regexes in `src/lib/parser.ts` must stay in sync — changing one without the other breaks artifact extraction.
- The system instruction hardcodes model-naming constraints (`gemini-helium` as primary and `gemini-4-hydrogen` as fallback; explicitly forbids `gemini-1.5`/`gemini-2.5`/Gemini 3 models) and specific `google-genai` SDK usage patterns (e.g. `types.CreateCachedContentConfig`, `client.aio.models.generate_content`, `types.Part(text=...)`) — these are deliberate pins, not stale examples.
- `generateIntegrationGuide()` derives the Python function name/sync-vs-async from the model's generated code via regex (`async def`/`def` matching), so it only works correctly if the model's output defines a single top-level function to wrap.
- The backend is stateless by design — the full conversation `history` round-trips from the client on every request rather than being kept in server-side session state, so there's no session store to worry about (and no cross-user leakage risk from shared server state).
- TypeScript config is split into `tsconfig.app.json` (browser/React) and `tsconfig.server.json` (Node/Express), both with `strict: true`. Always verify changes with `npm run lint && npm test && npm run build`.
