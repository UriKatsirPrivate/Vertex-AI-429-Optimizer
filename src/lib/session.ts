import type { ArtifactTab, Artifacts, ChatContent, Message, SubmittedInputs } from '../types';

export interface PersistedSession {
  initialPrompt: string;
  initialCode: string;
  selectedPresetId: string;
  enableModelFallback: boolean;
  enableRegionalRouting: boolean;
  selectedModel: string;
  activeTab: ArtifactTab;
  messages: Message[];
  history: ChatContent[];
  artifacts: Artifacts;
  submittedCode: string;
}

const SESSION_STORAGE_KEY = 'vertex-ai-429-optimizer:session:v1';

const VALID_ARTIFACT_TABS: ReadonlySet<ArtifactTab> = new Set<ArtifactTab>([
  'prompt',
  'code',
  'report',
  'skill',
  'integration',
  'tips',
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function getSessionStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      return window.sessionStorage;
    }
    if (
      typeof globalThis !== 'undefined' &&
      'sessionStorage' in globalThis &&
      globalThis.sessionStorage
    ) {
      return globalThis.sessionStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function parseSubmittedInputs(value: unknown): SubmittedInputs | undefined {
  if (!isPlainObject(value)) {
    return undefined;
  }
  if (
    typeof value.prompt !== 'string' ||
    typeof value.code !== 'string' ||
    typeof value.enableModelFallback !== 'boolean' ||
    typeof value.enableRegionalRouting !== 'boolean'
  ) {
    return undefined;
  }
  return {
    prompt: value.prompt,
    code: value.code,
    enableModelFallback: value.enableModelFallback,
    enableRegionalRouting: value.enableRegionalRouting,
  };
}

function parseMessages(value: unknown): Message[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }

  const parsed: Message[] = [];
  for (const item of value) {
    if (!isPlainObject(item)) {
      continue;
    }
    if (
      typeof item.id !== 'string' ||
      (item.role !== 'user' && item.role !== 'model') ||
      typeof item.text !== 'string'
    ) {
      continue;
    }

    const isError = typeof item.isError === 'boolean' ? item.isError : undefined;

    // Filter out transient empty streaming assistant bubbles from mid-stream reloads
    if (item.role === 'model' && item.text.trim().length === 0 && !isError) {
      continue;
    }

    const message: Message = {
      id: item.id,
      role: item.role,
      text: item.text,
    };

    if (typeof item.displayText === 'string') {
      message.displayText = item.displayText;
    }
    if (isError !== undefined) {
      message.isError = isError;
    }

    const submittedInputs = parseSubmittedInputs(item.submittedInputs);
    if (submittedInputs) {
      message.submittedInputs = submittedInputs;
    }

    if (isPlainObject(item.retryRequest) && typeof item.retryRequest.textToSend === 'string') {
      const retrySubmittedInputs = parseSubmittedInputs(item.retryRequest.submittedInputs);
      message.retryRequest = {
        textToSend: item.retryRequest.textToSend,
        ...(typeof item.retryRequest.textToDisplay === 'string'
          ? { textToDisplay: item.retryRequest.textToDisplay }
          : {}),
        ...(retrySubmittedInputs ? { submittedInputs: retrySubmittedInputs } : {}),
      };
    }

    parsed.push(message);
  }

  return parsed;
}

function parseHistory(value: unknown): ChatContent[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }

  const parsed: ChatContent[] = [];
  for (const item of value) {
    if (!isPlainObject(item)) {
      continue;
    }
    if ((item.role !== 'user' && item.role !== 'model') || !Array.isArray(item.parts)) {
      continue;
    }

    const parts: { text: string }[] = [];
    for (const part of item.parts) {
      if (isPlainObject(part) && typeof part.text === 'string') {
        parts.push({ text: part.text });
      }
    }

    if (parts.length === 0) {
      if (
        item.role === 'model' &&
        parsed.length > 0 &&
        parsed[parsed.length - 1].role === 'user'
      ) {
        parsed.pop();
      }
      continue;
    }

    if (item.role === 'model' && parts.every((part) => part.text.trim().length === 0)) {
      if (parsed.length > 0 && parsed[parsed.length - 1].role === 'user') {
        parsed.pop();
      }
      continue;
    }

    if (item.role === 'model') {
      // Never start with a model turn or emit consecutive model turns
      if (parsed.length === 0 || parsed[parsed.length - 1].role !== 'user') {
        continue;
      }
      parsed.push({ role: 'model', parts });
    } else {
      // Replace any unpaired preceding user turn so consecutive user turns cannot occur
      if (parsed.length > 0 && parsed[parsed.length - 1].role === 'user') {
        parsed[parsed.length - 1] = { role: 'user', parts };
      } else {
        parsed.push({ role: 'user', parts });
      }
    }
  }

  // Drop any dangling trailing user turn so the next user message never creates consecutive user turns
  if (parsed.length > 0 && parsed[parsed.length - 1].role === 'user') {
    parsed.pop();
  }

  return parsed;
}

function parseArtifacts(value: unknown): Artifacts | undefined {
  if (!isPlainObject(value)) {
    return undefined;
  }
  if (
    typeof value.prompt !== 'string' ||
    typeof value.code !== 'string' ||
    typeof value.report !== 'string' ||
    typeof value.requirements !== 'string' ||
    typeof value.skill !== 'string'
  ) {
    return undefined;
  }
  return {
    prompt: value.prompt,
    code: value.code,
    report: value.report,
    requirements: value.requirements,
    skill: value.skill,
  };
}

/**
 * Loads non-sensitive UI draft and workspace state from sessionStorage.
 * Validates the parsed structure defensively and filters transient empty streaming bubbles.
 */
export function loadSessionState(): Partial<PersistedSession> | null {
  const storage = getSessionStorage();
  if (!storage) {
    return null;
  }

  try {
    const raw = storage.getItem(SESSION_STORAGE_KEY);
    if (!raw) {
      return null;
    }

    const parsed: unknown = JSON.parse(raw);
    if (!isPlainObject(parsed)) {
      return null;
    }

    const result: Partial<PersistedSession> = {};

    if (typeof parsed.initialPrompt === 'string') {
      result.initialPrompt = parsed.initialPrompt;
    }
    if (typeof parsed.initialCode === 'string') {
      result.initialCode = parsed.initialCode;
    }
    if (typeof parsed.selectedPresetId === 'string') {
      result.selectedPresetId = parsed.selectedPresetId;
    }
    if (typeof parsed.enableModelFallback === 'boolean') {
      result.enableModelFallback = parsed.enableModelFallback;
    }
    if (typeof parsed.enableRegionalRouting === 'boolean') {
      result.enableRegionalRouting = parsed.enableRegionalRouting;
    }
    if (typeof parsed.selectedModel === 'string') {
      result.selectedModel = parsed.selectedModel;
    }
    if (
      typeof parsed.activeTab === 'string' &&
      VALID_ARTIFACT_TABS.has(parsed.activeTab as ArtifactTab)
    ) {
      result.activeTab = parsed.activeTab as ArtifactTab;
    }
    if (typeof parsed.submittedCode === 'string') {
      result.submittedCode = parsed.submittedCode;
    }

    const messages = parseMessages(parsed.messages);
    if (messages !== undefined) {
      result.messages = messages;
    }

    const history = parseHistory(parsed.history);
    if (history !== undefined) {
      result.history = history;
    }

    const artifacts = parseArtifacts(parsed.artifacts);
    if (artifacts !== undefined) {
      result.artifacts = artifacts;
    }

    return Object.keys(result).length > 0 ? result : null;
  } catch {
    return null;
  }
}

/**
 * Persists non-sensitive draft and UI workspace state into sessionStorage.
 * Never persists auth tokens or credentials.
 */
export function saveSessionState(state: PersistedSession): void {
  const storage = getSessionStorage();
  if (!storage) {
    return;
  }

  try {
    const payload: PersistedSession = {
      initialPrompt: state.initialPrompt,
      initialCode: state.initialCode,
      selectedPresetId: state.selectedPresetId,
      enableModelFallback: state.enableModelFallback,
      enableRegionalRouting: state.enableRegionalRouting,
      selectedModel: state.selectedModel,
      activeTab: state.activeTab,
      messages: state.messages,
      history: state.history,
      artifacts: state.artifacts,
      submittedCode: state.submittedCode,
    };
    storage.setItem(SESSION_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or restricted-environment errors gracefully
  }
}

export function clearSessionState(): void {
  const storage = getSessionStorage();
  if (!storage) {
    return;
  }

  try {
    storage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // Ignore restricted-environment errors gracefully
  }
}
