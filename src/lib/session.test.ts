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
});
