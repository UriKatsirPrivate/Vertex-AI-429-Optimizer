# Automating Vertex AI 429 fixes in Python code and prompts

*A tool that rewrites Python Gemini code and prompts to handle HTTP 429 errors on Vertex AI.*

Most teams respond to Vertex AI HTTP 429 (`Resource Exhausted`) errors by adding a retry loop with exponential backoff. Retries help with brief spikes, but they do not reduce token usage, spread load across regions or models, or cap client concurrency.

[Vertex-AI-429-Optimizer](https://github.com/UriKatsirPrivate/Vertex-AI-429-Optimizer) (live at [ratelimit.genaitools.cloud](https://ratelimit.genaitools.cloud/)) takes a prompt and a Python snippet and rewrites both to handle 429s. It generates updated Python code, a shorter prompt, `requirements.txt`, a strategy report explaining what was applied or skipped, an integration guide, and a `SKILL.md` file for coding agents, and displays static prompt tips in the UI.

## The seven strategies

Vertex AI quota is enforced per model and per region as requests per minute (RPM) and tokens per minute (TPM). The optimizer evaluates seven mitigations and can rewrite synchronous code to `asyncio` where needed for concurrency:

1. **Smart Retries.** Applies exponential backoff with jitter (for example, via `tenacity`) to retry transient 429s without synchronized retry storms.
2. **Global Model Routing and Regional Failover.** Uses Vertex AI's `global` endpoint, a regional failover loop, or both, so a saturated region does not block requests.
3. **Model Fallback.** Falls back from `gemini-helium` to `gemini-4-hydrogen` in the generated code when the primary model's quota is exhausted.
4. **Context Caching.** Caches repeated static context instead of re-sending it on every call, with a `try/except` fallback to non-cached requests when the input is below the model's minimum cacheable token threshold (typically 1,024–4,096+ tokens) or cache creation fails.
5. **Prompt Hygiene.** Cuts filler, uses short few-shot examples, and constrains output length to reduce input and output tokens per call.
6. **Traffic Shaping.** Adds client-side concurrency limits and rate limiters to smooth out bursts from batch jobs or concurrent workers.
7. **Async Execution Safety.** Handles existing event loops (such as in Jupyter notebooks) using `nest_asyncio` or a running-loop check when rewriting synchronous code to `asyncio`.

## How it works

The app sends your prompt, Python code, toggle constraints, and selected optimizer model to the backend, streams the optimizer model's structured output back into the UI, and keeps workspace state in browser `sessionStorage`.

The UI puts the inputs on the left (switching to a follow-up chat after generation) and six artifact tabs on the right.

You can paste your own prompt and code, drag and drop or upload a `.py` or `.txt` file, or pick one of four presets from the **Load Example** selector:

- **Large Document Q&A (Context Caching)** (default): a synchronous `analyze_document(query)` function that sends a 100,000-token policy document on every call.
- **High-Concurrency Batch Loop**: distinct short prompts with no shared context.
- **FastAPI Sync Endpoint**: a blocking `generate_content` call inside an `async` FastAPI route.
- **Blank**: empty inputs to start from scratch.

The states of two toggles (**Model Fallback** and **Regional Routing**) are passed in the request as `ENABLED` or `DISABLED` constraints, alongside a selector populated from `/api/config` to choose which model runs the optimizer itself (`gemini-helium` and `gemini-4-hydrogen` by default). When a toggle is disabled, the optimizer model is instructed to omit that logic from the code and note why in the report.

Clicking *Generate Artifacts* populates six tabs:

- **Optimized Prompt**: a shorter version of the input prompt with redundant wording removed.
- **Optimized Code**: rewritten Python implementing the enabled strategies, along with `requirements.txt`, and a **Code / Diff** toggle comparing the generated code line by line against your submitted input.
- **429 Report**: covers all seven strategies with code snippets or line numbers under *Implementation Detail* and expected impact under *Granular Impact Analysis*. Skipped or disabled strategies are still listed with the reason they were omitted.
- **Skill (`SKILL.md`)**: a `SKILL.md` file (YAML frontmatter with kebab-case `name` and trigger phrases, workflow, and output format) you can place in a coding agent's skills directory.
- **Integration Guide**: client-generated FastAPI and batch-processing (`asyncio.gather` or `ThreadPoolExecutor`) wrappers built from the generated function signature, plus Vertex AI ADC setup and monitoring notes.
- **Prompt Tips**: static notes on token-efficient prompting.

From each artifact tab, you can copy the output or download its individual file (including `prompt_tips.md`), or you can export the five generated artifacts as six files via **Download All (.zip)** (`optimized_code.py`, `requirements.txt`, `SKILL.md`, `optimized_prompt.md`, `429_report.md`, and `integration_guide.md`, splitting **Optimized Code** into the Python file and `requirements.txt`). **Prompt Tips** holds static notes rather than generated output and is excluded from the zip archive.

After generation, the left panel switches to chat for follow-up edits, with quick-action chips (*Convert to sync*, *Make backoff more aggressive*, *Add structured logging for 429s*, *Remove context caching*, *Target FastAPI dependency injection*) and a stop button to cancel generation mid-stream. Each turn merges into the previous state (`parsed.code || prev.code`) so unchanged tabs stay intact, and workspace state persists in `sessionStorage` across page reloads.

## Try it

If you are moving beyond basic retry loops on Vertex AI, this tool gives you a single place to combine backoff, routing, caching, prompt trimming, and client-side rate limits on a snippet and review what was applied or skipped. Browse the source code in the [Vertex-AI-429-Optimizer repository](https://github.com/UriKatsirPrivate/Vertex-AI-429-Optimizer), or try it live at [ratelimit.genaitools.cloud](https://ratelimit.genaitools.cloud/).

**Disclaimer:** This code is provided "as-is" as a demonstration only to illustrate a potential solution. The code does not constitute a Google product or service of any kind, and Google offers no support, warranties, or liability of any kind with its regard. Whoever chooses to use this code accepts all responsibility related to it, including for its implementation, use, and ongoing maintenance. For the avoidance of doubt, this code is not eligible for the Google Open Source Software Vulnerability Rewards Program.
