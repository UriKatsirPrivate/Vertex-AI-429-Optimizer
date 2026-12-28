export interface SubmittedInputs {
  prompt: string;
  code: string;
  enableModelFallback: boolean;
  enableRegionalRouting: boolean;
}

/**
 * A single chat bubble rendered in the conversation panel.
 *
 * - `text` stores the canonical message text (the full prompt sent to the model
 *   for user turns, or the conversational summary/error for assistant turns).
 * - `displayText` optionally overrides what is rendered in the UI bubble (for
 *   example, a concise summary of the initial submission while `text` holds the
 *   full formatted prompt).
 */
export interface Message {
  id: string;
  role: 'user' | 'model';
  text: string;
  displayText?: string;
  isError?: boolean;
  retryRequest?: {
    textToSend: string;
    textToDisplay?: string;
    submittedInputs?: SubmittedInputs;
  };
  submittedInputs?: SubmittedInputs;
}

export interface ChatContent {
  role: 'user' | 'model';
  parts: { text: string }[];
}

export interface Artifacts {
  prompt: string;
  code: string;
  report: string;
  requirements: string;
  skill: string;
}

export type ArtifactTab = 'prompt' | 'code' | 'report' | 'skill' | 'integration' | 'tips';

export type StreamingSection = 'preamble' | 'prompt' | 'code' | 'report' | 'requirements' | 'skill' | null;

export interface ParsedArtifacts extends Artifacts {
  conversational: string;
  hasArtifacts: boolean;
  streamingSection: StreamingSection;
}

/**
 * NDJSON event frames emitted by `POST /api/chat`.
 *
 * Event ordering contract:
 * 1. Exactly one `meta` frame once the upstream stream is opened.
 * 2. Zero or more `chunk` frames carrying incremental text deltas.
 * 3. Exactly one terminal frame: `done` on clean completion, or `error` if
 *    streaming fails or exceeds output limits mid-flight.
 */
export type ChatStreamEvent =
  | { type: 'meta'; model: string; fallbackUsed: boolean }
  | { type: 'chunk'; text: string }
  | { type: 'error'; error: string }
  | { type: 'done' };
