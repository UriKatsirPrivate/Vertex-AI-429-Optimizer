# Beyond Exponential Backoff: Automating Vertex AI 429 Resilience

*A tool that rewrites Python Gemini code and prompts to handle HTTP 429 errors on Vertex AI.*

Most teams respond to Vertex AI HTTP 429 (`Resource Exhausted`) errors by adding a retry loop with exponential backoff. Retries help with brief spikes, but they do not reduce token usage, spread load across regions or models, or cap client concurrency.

[Vertex-AI-429-Optimizer](https://github.com/UriKatsirPrivate/Vertex-AI-429-Optimizer) (live at [ratelimit.genaitools.cloud](https://ratelimit.genaitools.cloud/)) takes a prompt and a Python snippet and rewrites both to handle 429s. It outputs the updated code, a shorter prompt, `requirements.txt`, a strategy report explaining what was applied or skipped, an integration guide, and a `SKILL.md` file for coding agents.

## The seven strategies

Vertex AI quota is enforced per model and per region as requests per minute (RPM) and tokens per minute (TPM). The optimizer evaluates seven mitigations:

1. **Smart Retries.** Exponential backoff with jitter (for example via `tenacity`) to retry transient 429s without synchronized retry storms.
2. **Global Model Routing and Regional Failover.** Uses Vertex AI’s `global` endpoint, a regional failover loop, or both, so a saturated region does not block requests.
3. **Model Fallback.** Falls back from `gemini-helium` to `gemini-4-hydrogen` when the primary model’s quota is exhausted.
4. **Context Caching.** Caches repeated static context instead of re-sending it on every call, with a `try/except` fallback to non-cached requests when the input is below the model’s minimum cacheable token threshold (typically 1,024–4,096+ tokens) or cache creation fails.
5. **Prompt Hygiene.** Cuts filler, uses short few-shot examples, and constrains output length to reduce input and output tokens per call.
6. **Traffic Shaping.** Adds client-side concurrency limits and rate limiters to smooth out bursts from batch jobs or concurrent workers.
7. **Async Execution Safety.** Handles existing event loops (such as Jupyter notebooks) using `nest_asyncio` or a running-loop check when rewriting synchronous code to `asyncio`.

## How it works

The UI has inputs and follow-up chat on the left, and six artifact tabs on the right.

You can paste your own prompt and code, drag-and-drop or upload a `.py` or `.txt` file, or pick one of four presets from the **Load Example** selector:

- **Large Document Q&A (Context Caching)** (default): a synchronous `analyze_document(query)` function that sends a 100,000-token policy document on every call.
- **High-Concurrency Batch Loop**: distinct short prompts with no shared context.
- **FastAPI Sync Endpoint**: a blocking `generate_content` call inside an `async` FastAPI route.
- **Blank**: empty inputs to start from scratch.

Two toggles (**Model Fallback** and **Regional Routing**) are passed in the request as `ENABLED` or `DISABLED` constraints, alongside a model selector populated from `/api/config` (`gemini-helium` and `gemini-4-hydrogen` by default). When a toggle is disabled, the model is instructed to omit that logic from the code and note why in the report.

Clicking *Generate Artifacts* populates six tabs:

- **Optimized Prompt**: A shorter version of the input prompt with redundant wording removed.
- **Optimized Code**: Rewritten Python implementing the enabled strategies, along with `requirements.txt`, and a **Code / Diff** toggle comparing the generated code line-by-line against your submitted input.
- **429 Report**: Covers all seven strategies with code snippets or line numbers under *Implementation Detail* and expected impact under *Granular Impact Analysis*. Skipped or disabled strategies are still listed with the reason they were omitted.
- **Skill (`SKILL.md`)**: A `SKILL.md` file (YAML frontmatter with kebab-case `name` and trigger phrases, workflow, and output format) you can place in a coding agent’s skills directory.
- **Integration Guide**: Client-generated FastAPI and batch-processing (`asyncio.gather` or `ThreadPoolExecutor`) wrappers built from the generated function signature, plus Vertex AI ADC setup and monitoring notes.
- **Prompt Tips**: Static notes on token-efficient prompting.

Each artifact tab supports copying, downloading its individual file, or exporting everything together via **Download All (.zip)** (`optimized_code.py`, `requirements.txt`, `SKILL.md`, `optimized_prompt.md`, `429_report.md`, and `integration_guide.md`).

After generation, the left panel switches to chat for follow-up edits, with quick-action chips (*Convert to sync*, *Make backoff more aggressive*, *Add structured logging for 429s*, *Remove context caching*, *Target FastAPI dependency injection*) and a stop button to cancel mid-stream. Each turn merges over the previous state (`parsed.code || prev.code`) so unchanged tabs stay intact, and workspace state persists in `sessionStorage` across page reloads.

Source code is in the [Vertex-AI-429-Optimizer repository](https://github.com/UriKatsirPrivate/Vertex-AI-429-Optimizer), and a live instance is available at [ratelimit.genaitools.cloud](https://ratelimit.genaitools.cloud/).

**Disclaimer:** This code is provided “as-is” as a demonstration only to illustrate a potential solution. The code does not constitute a Google product or service of any kind, and Google offers no support, warranties, or liability of any kind with its regard. Whoever chooses to use this code accepts all responsibility related to it, including for its implementation, use, and ongoing maintenance. For the avoidance of doubt, this code is not eligible for the Google Open Source Software Vulnerability Rewards Program.
