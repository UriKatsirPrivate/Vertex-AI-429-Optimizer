# Vertex AI 429 Optimizer

A specialized tool designed to automatically optimize your Python code and prompts to reduce HTTP 429 (Resource Exhausted) errors when calling Gemini models on Vertex AI.

## Overview

When scaling generative AI applications, hitting rate limits (HTTP 429) is a common challenge. Vertex AI 429 Optimizer acts as an expert Google Cloud AI Architect, taking your initial prompt and sample code and rewriting them to implement enterprise-grade rate-limit resilience best practices.

## Key Resilience Strategies Implemented

The optimizer evaluates and applies seven strategies to your code (and explicitly explains why any omitted strategy was skipped):

1. **Smart Retries**: Implements exponential backoff with jitter using libraries like `tenacity` to gracefully handle transient errors without triggering a thundering herd.
2. **Global Model Routing**: Uses the `global` endpoint and regional failover loops to route traffic to alternative geographic regions when a regional quota pool is exhausted.
3. **Model Fallback**: Automatically degrades to a faster, higher-capacity model (e.g., from `gemini-helium` to `gemini-4-hydrogen`) during severe rate limiting.
4. **Context Caching**: Optimizes large document processing with the Gemini Context Caching API (for payloads above the target model's minimum token threshold, typically 1,024–4,096+ tokens) with an automatic non-cached fallback, cutting token consumption and latency.
5. **Prompt Hygiene**: Refines prompts to be more token-efficient so more requests fit inside the same tokens-per-minute budget.
6. **Traffic Shaping**: Adds concurrency controls and rate limiters to smooth out client-generated traffic spikes.
7. **Async Execution**: Ensures `asyncio`-based implementations run cleanly in both standard Python scripts and pre-existing event loops (such as Jupyter notebooks via `nest_asyncio`).

## Generated Artifacts

Upon submitting your code and prompt, the tool streams and organizes artifacts across tabs (every artifact tab includes copy, per-file download, **Download All (.zip)**, and a fullscreen reader dialog):

* **Optimized Prompt**: Your original prompt, refined for efficiency and clarity.
* **Optimized Code**: Rewritten Python implementing the enabled resilience strategies, paired with `requirements.txt` and a **Code / Diff** toggle comparing the output against your submitted code.
* **429 Report**: A detailed breakdown of how each of the seven strategies was implemented (or why it was omitted) and its expected impact on reducing 429 errors.
* **Skill Files**: A reusable `SKILL.md` file that packages these rate-limiting best practices as an AI agent skill.
* **Integration Guide**: A client-generated, step-by-step guide showing how to wire the generated function into a production FastAPI endpoint or batch processing pipeline.
* **Prompt Tips**: Static guidance on token-efficient prompting.

## Getting Started

### Prerequisites

* Node.js (v22 recommended)
* A Google Cloud project with the Vertex AI API enabled
* Authenticated Application Default Credentials: run `gcloud auth application-default login` (no API key is used — the backend talks to Vertex AI via ADC, and a dedicated least-privilege service account is used in production)

### Installation

1. Clone the repository.
2. Install dependencies:
   ```bash
   npm install
   ```
3. Create a `.env` file in the root directory (see `.env.example`) with your GCP project:
   ```env
   GOOGLE_CLOUD_PROJECT=your-gcp-project-id
   GOOGLE_CLOUD_LOCATION=global
   ```

Optional backend environment variables (also documented in `.env.example`):

* `PORT` — Server listening port (default: `8080`).
* `ALLOWED_MODELS` — Comma-separated allowlist of selectable Vertex AI models (default: `gemini-helium,gemini-4-hydrogen`).
* `FALLBACK_MODEL` — Fallback model used automatically by the backend if the primary model exhausts 429 retries (default: `gemini-4-hydrogen`).
* `RATE_LIMIT_RPM` — Per-IP request limit per minute for `/api/chat` (default: `20`).

### Running the Development Server

This app has two parts: a Vite dev server for the frontend and an Express 5 backend that proxies calls to Vertex AI using your local ADC credentials (the frontend never talks to Vertex AI or holds any credentials directly). Start both with:

```bash
npm run dev
```

The application will be available at `http://localhost:3000` (the Vite dev server proxies `/api` requests to the backend on port `8080`).

### Testing & Type Checking

```bash
npm run lint   # Strict TypeScript checks for both client (tsconfig.app.json) and server (tsconfig.server.json)
npm test       # Run the Vitest test suite
```

### Running in Production

Build both the frontend (`dist/`) and the bundled backend (`dist-server/index.mjs`), then start the production Node server:

```bash
npm run build
npm run start
```

The Express backend serves the static frontend, streams NDJSON responses on `POST /api/chat` (with Zod input validation, per-IP rate limiting, and backend 429 exponential backoff + automatic fallback), and exposes:

* `GET /healthz` — Liveness/readiness health check.
* `GET /api/config` — Public runtime configuration (`models` and `defaultModel`).

### Deploying to Cloud Run

Use [`deploy.sh`](./deploy.sh) to build from the multi-stage non-root `Dockerfile` and deploy to Cloud Run with a dedicated least-privilege service account granted **only** `roles/aiplatform.user` (never the default Compute Engine service account):

```bash
export GOOGLE_CLOUD_PROJECT="your-gcp-project-id"

gcloud iam service-accounts create vertex-ai-429-optimizer \
  --project "${GOOGLE_CLOUD_PROJECT}" \
  --display-name "Vertex AI 429 Optimizer (Cloud Run)"

gcloud projects add-iam-policy-binding "${GOOGLE_CLOUD_PROJECT}" \
  --member "serviceAccount:vertex-ai-429-optimizer@${GOOGLE_CLOUD_PROJECT}.iam.gserviceaccount.com" \
  --role "roles/aiplatform.user"

./deploy.sh
```

See the comments in [`deploy.sh`](./deploy.sh) for optional overrides (`DEPLOY_REGION`, `DEPLOY_SERVICE_ACCOUNT`, `DEPLOY_MEMORY`, `DEPLOY_MAX_INSTANCES`, `DEPLOY_ALLOW_UNAUTHENTICATED`, etc.).

## Usage

1. **Provide Inputs**: Paste your prompt and Python snippet into the left panel, upload or drag-and-drop a `.py` / `.txt` file, or pick a preset from **Load Example** (*Large Document Q&A*, *High-Concurrency Batch Loop*, *FastAPI Sync Endpoint*, or *Blank*).
2. **Configure Strategies**: Toggle **Model Fallback** and **Regional Routing** and choose your model.
3. **Generate**: Click **Generate Artifacts** (you can stop generation mid-stream at any time).
4. **Review & Iterate**: Inspect each tab (including the **Code / Diff** view in Optimized Code), then use the follow-up chat or quick-action refinement chips to request adjustments. Workspace state persists in `sessionStorage` across reloads.
5. **Export**: Copy from any tab, download individual artifact files, export everything at once via **Download All (.zip)**, or open the fullscreen dialog.

## Tech Stack

* **Frontend**: React 19, TypeScript, Vite, Tailwind CSS, Lucide React
* **Backend**: Express 5, TypeScript (bundled with `esbuild`), Zod, Helmet, `express-rate-limit`
* **AI Integration**: `@google/genai` SDK (Vertex AI mode via Application Default Credentials)
* **Markdown & Highlighting**: `react-markdown`, `remark-gfm`, `react-syntax-highlighter` (`PrismLight`)
* **Testing**: Vitest
