export interface SubmittedInputs {
  prompt: string;
  code: string;
  enableModelFallback: boolean;
  enableRegionalRouting: boolean;
}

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

export interface ParsedArtifacts extends Artifacts {
  conversational: string;
  hasArtifacts: boolean;
}

export type ArtifactTab = 'prompt' | 'code' | 'report' | 'skill' | 'integration' | 'tips';

export type StreamingSection = 'preamble' | 'prompt' | 'code' | 'report' | 'requirements' | 'skill' | null;

export type ChatStreamEvent =
  | { type: 'chunk'; text: string }
  | { type: 'meta'; model: string; fallbackUsed?: boolean }
  | { type: 'error'; error: string }
  | { type: 'done' };
