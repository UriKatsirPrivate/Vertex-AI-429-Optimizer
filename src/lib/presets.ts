import {
  CODE_WITH_CONTEXT,
  CODE_WITHOUT_CONTEXT,
  PROMPT_WITH_CONTEXT,
  PROMPT_WITHOUT_CONTEXT,
} from './constants';

export interface ExamplePreset {
  id: string;
  label: string;
  description: string;
  prompt: string;
  code: string;
}

const PROMPT_SYNC_FASTAPI =
  'Optimize this FastAPI endpoint to prevent HTTP 429 Resource Exhausted errors under concurrent traffic.\nEach request currently blocks the event loop with a synchronous Gemini API call and lacks retries, traffic shaping, or regional failover.';

const CODE_SYNC_FASTAPI = `import os
from fastapi import FastAPI
from pydantic import BaseModel
from google import genai

app = FastAPI()
client = genai.Client(api_key=os.environ.get("GEMINI_API_KEY"))

class TicketRequest(BaseModel):
    ticket_id: str
    customer_message: str

@app.post("/triage")
async def triage_ticket(payload: TicketRequest):
    # Blocking sync call inside an async FastAPI route with no retries or traffic shaping
    prompt = (
        "Hello! You are a helpful customer support assistant. Please read the support "
        "ticket below carefully and classify its priority as LOW, MEDIUM, HIGH, or URGENT, "
        f"along with a brief explanation.\\n\\nTicket {payload.ticket_id}:\\n{payload.customer_message}"
    )
    response = client.models.generate_content(
        model="gemini-2.5-pro",
        contents=prompt,
    )
    return {"ticket_id": payload.ticket_id, "triage": response.text}`;

export const EXAMPLE_PRESETS: readonly ExamplePreset[] = [
  {
    id: 'large-context',
    label: 'Large Document Q&A (Context Caching)',
    description: 'Repeated concurrent queries over the same large document — ideal for Context Caching.',
    prompt: PROMPT_WITH_CONTEXT,
    code: CODE_WITH_CONTEXT,
  },
  {
    id: 'high-concurrency-batch',
    label: 'High-Concurrency Batch Loop',
    description: 'High-throughput concurrent calls with distinct short prompts and no shared context.',
    prompt: PROMPT_WITHOUT_CONTEXT,
    code: CODE_WITHOUT_CONTEXT,
  },
  {
    id: 'sync-fastapi',
    label: 'FastAPI Sync Endpoint',
    description: 'Blocking FastAPI route invoking generate_content directly without retries or traffic shaping.',
    prompt: PROMPT_SYNC_FASTAPI,
    code: CODE_SYNC_FASTAPI,
  },
  {
    id: 'blank',
    label: 'Blank (Start from scratch)',
    description: 'Start with an empty prompt and code editor to paste your own workload.',
    prompt: '',
    code: '',
  },
] as const;

export const REFINEMENT_CHIPS: readonly string[] = [
  'Convert to sync',
  'Make backoff more aggressive',
  'Add structured logging for 429s',
  'Remove context caching',
  'Target FastAPI dependency injection',
] as const;

export interface StrategySummary {
  id: string;
  number: string;
  title: string;
  description: string;
  toggleKey?: 'modelFallback' | 'regionalRouting';
}

export const STRATEGY_SUMMARIES: readonly StrategySummary[] = [
  {
    id: 'smart-retries',
    number: '01',
    title: 'Smart Retries',
    description: 'Exponential backoff with full jitter targeting HTTP 429 and transient 5xx responses.',
  },
  {
    id: 'regional-routing',
    number: '02',
    title: 'Global Model Routing & Regional Failover',
    description: 'Routes through the Vertex AI global endpoint with automatic regional failover loops.',
    toggleKey: 'regionalRouting',
  },
  {
    id: 'model-fallback',
    number: '03',
    title: 'Model Fallback',
    description: 'Gracefully degrades to a secondary Gemini model when primary quota is exhausted.',
    toggleKey: 'modelFallback',
  },
  {
    id: 'context-caching',
    number: '04',
    title: 'Context Caching',
    description: 'Caches large repeated system/document prefixes with safe fallback when below token minimums.',
  },
  {
    id: 'prompt-hygiene',
    number: '05',
    title: 'Prompt Hygiene',
    description: 'Trims filler wording and constrains output verbosity to minimize TPM quota consumption.',
  },
  {
    id: 'traffic-shaping',
    number: '06',
    title: 'Traffic Shaping',
    description: 'Smooths bursty workloads with concurrency semaphores and token-bucket rate pacing.',
  },
  {
    id: 'async-execution',
    number: '07',
    title: 'Async Execution',
    description: 'Uses non-blocking client.aio calls with event-loop-safe helpers for notebooks and APIs.',
  },
] as const;
