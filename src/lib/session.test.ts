import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearSessionState,
  loadSessionState,
  saveSessionState,
  type PersistedSession,
} from './session';

const STORAGE_KEY = 'vertex-ai-429-optimizer:session:v1';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? (store.get(key) ?? null) : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

function makeSampleSession(): PersistedSession {
  return {
    initialPrompt: 'Optimize this script for 429s.',
    initialCode: 'print("hello")',
    selectedPresetId: 'large-context',
    enableModelFallback: true,
    enableRegionalRouting: false,
    selectedModel: 'gemini-helium',
    activeTab: 'code',
    messages: [
      { id: 'u1', role: 'user', text: 'Optimize this script', displayText: 'Optimize' },
      { id: 'm1', role: 'model', text: 'Here is your optimized code.' },
    ],
    history: [
      { role: 'user', parts: [{ text: 'Optimize this script' }] },
      { role: 'model', parts: [{ text: 'Here is your optimized code.' }] },
    ],
    artifacts: {
      prompt: 'Short prompt',
      code: '```python\nprint("ok")\n```',
      report: '## Report',
      requirements: 'google-genai',
      skill: '---\nname: opt\n---',
    },
    submittedCode: 'print("hello")',
  };
}

describe('session persistence', () => {
  let storage: Storage;

  beforeEach(() => {
    storage = createMemoryStorage();
    vi.stubGlobal('window', { sessionStorage: storage });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('round-trips save, load, and clear using window.sessionStorage', () => {
    const sample = makeSampleSession();

    saveSessionState(sample);
    expect(storage.getItem(STORAGE_KEY)).not.toBeNull();

    const loaded = loadSessionState();
    expect(loaded).toEqual(sample);

    clearSessionState();
    expect(storage.getItem(STORAGE_KEY)).toBeNull();
    expect(loadSessionState()).toBeNull();
  });

  it('returns null gracefully on corrupt JSON or non-object payloads', () => {
    storage.setItem(STORAGE_KEY, '{not valid json');
    expect(loadSessionState()).toBeNull();

    storage.setItem(STORAGE_KEY, JSON.stringify(['array', 'payload']));
    expect(loadSessionState()).toBeNull();

    storage.setItem(STORAGE_KEY, JSON.stringify({ unrelated: 123 }));
    expect(loadSessionState()).toBeNull();
  });

  it('filters out empty in-flight model messages and empty model history entries on load', () => {
    const sample = makeSampleSession();
    sample.messages.push(
      { id: 'streaming-empty', role: 'model', text: '' },
      { id: 'streaming-whitespace', role: 'model', text: '   \n\t  ' },
      { id: 'model-error', role: 'model', text: '', isError: true }
    );
    sample.history.push({ role: 'model', parts: [{ text: '   ' }] });

    saveSessionState(sample);
    const loaded = loadSessionState();

    expect(loaded?.messages).toEqual([
      { id: 'u1', role: 'user', text: 'Optimize this script', displayText: 'Optimize' },
      { id: 'm1', role: 'model', text: 'Here is your optimized code.' },
      { id: 'model-error', role: 'model', text: '', isError: true },
    ]);
    expect(loaded?.history).toEqual([
      { role: 'user', parts: [{ text: 'Optimize this script' }] },
      { role: 'model', parts: [{ text: 'Here is your optimized code.' }] },
    ]);
  });

  it('validates activeTab and artifacts defensively', () => {
    storage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        initialPrompt: 'valid prompt',
        activeTab: 'not-a-real-tab',
        artifacts: { prompt: 'ok', code: 123 },
        enableModelFallback: 'not-a-boolean',
      })
    );

    const loaded = loadSessionState();
    expect(loaded).toEqual({
      initialPrompt: 'valid prompt',
    });
  });

  it('handles storage exceptions without throwing', () => {
    const throwingStorage: Storage = {
      ...createMemoryStorage(),
      getItem() {
        throw new Error('SecurityError');
      },
      setItem() {
        throw new Error('QuotaExceededError');
      },
      removeItem() {
        throw new Error('SecurityError');
      },
    };
    vi.stubGlobal('window', { sessionStorage: throwingStorage });

    expect(() => saveSessionState(makeSampleSession())).not.toThrow();
    expect(loadSessionState()).toBeNull();
    expect(() => clearSessionState()).not.toThrow();
  });

  it('handles mixed valid/invalid messages and strips malformed retryRequest and submittedInputs', () => {
    const validInputs = {
      prompt: 'p',
      code: 'c',
      enableModelFallback: true,
      enableRegionalRouting: false,
    };

    storage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        messages: [
          null,
          'not-an-object',
          { id: 123, role: 'user', text: 'bad id' },
          { id: 'bad-role', role: 'system', text: 'bad role' },
          { id: 'bad-text', role: 'user', text: 42 },
          {
            id: 'u1',
            role: 'user',
            text: 'valid user',
            displayText: 999,
            submittedInputs: { prompt: 'missing fields' },
            retryRequest: { textToSend: 123 },
          },
          {
            id: 'm1',
            role: 'model',
            text: 'Error occurred',
            isError: true,
            submittedInputs: validInputs,
            retryRequest: {
              textToSend: 'retry me',
              textToDisplay: 'Retry',
              submittedInputs: { prompt: 123 },
            },
          },
          {
            id: 'm2',
            role: 'model',
            text: 'Valid with full retry',
            retryRequest: {
              textToSend: 'retry full',
              submittedInputs: validInputs,
            },
          },
        ],
      })
    );

    const loaded = loadSessionState();
    expect(loaded?.messages).toEqual([
      { id: 'u1', role: 'user', text: 'valid user' },
      {
        id: 'm1',
        role: 'model',
        text: 'Error occurred',
        isError: true,
        submittedInputs: validInputs,
        retryRequest: {
          textToSend: 'retry me',
          textToDisplay: 'Retry',
        },
      },
      {
        id: 'm2',
        role: 'model',
        text: 'Valid with full retry',
        retryRequest: {
          textToSend: 'retry full',
          submittedInputs: validInputs,
        },
      },
    ]);
  });

  it('drops the paired preceding user turn when stripping an empty model turn in history', () => {
    storage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        history: [
          { role: 'user', parts: [{ text: 'first prompt' }] },
          { role: 'model', parts: [{ text: 'first reply' }] },
          { role: 'user', parts: [{ text: 'interrupted prompt' }] },
          { role: 'model', parts: [{ text: '   \n\t ' }] },
        ],
      })
    );

    const loaded = loadSessionState();
    expect(loaded?.history).toEqual([
      { role: 'user', parts: [{ text: 'first prompt' }] },
      { role: 'model', parts: [{ text: 'first reply' }] },
    ]);
  });

  it('normalizes alternating user/model history turns and filters malformed history items', () => {
    storage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        history: [
          null,
          { role: 'system', parts: [{ text: 'ignored' }] },
          { role: 'model', parts: [{ text: 'leading model ignored' }] },
          { role: 'user', parts: [{ text: 'orphaned user 1' }] },
          { role: 'user', parts: [{ text: 'paired user 2' }] },
          { role: 'model', parts: [{ text: 'valid reply 2' }, { text: 123 }] },
          { role: 'model', parts: [{ text: 'consecutive model ignored' }] },
          { role: 'user', parts: [] },
          { role: 'user', parts: [{ text: 'aborted mid-stream user' }] },
          { role: 'model', parts: [{ text: '' }] },
          { role: 'user', parts: [{ text: 'dangling trailing user' }] },
        ],
      })
    );

    const loaded = loadSessionState();
    expect(loaded?.history).toEqual([
      { role: 'user', parts: [{ text: 'paired user 2' }] },
      { role: 'model', parts: [{ text: 'valid reply 2' }] },
    ]);
  });

  it('falls back to globalThis.sessionStorage when window is undefined', () => {
    const fallbackStorage = createMemoryStorage();
    vi.stubGlobal('window', undefined);
    vi.stubGlobal('sessionStorage', fallbackStorage);

    const sample = makeSampleSession();
    saveSessionState(sample);

    expect(fallbackStorage.getItem(STORAGE_KEY)).not.toBeNull();
    expect(loadSessionState()).toEqual(sample);

    clearSessionState();
    expect(fallbackStorage.getItem(STORAGE_KEY)).toBeNull();
  });
});
