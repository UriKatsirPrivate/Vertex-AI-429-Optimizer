import fs from 'fs';
import type { AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MAX_TEXT_CHARS } from '../src/lib/constants';
import type { ChatStreamEvent } from '../src/types';
import {
  createApp,
  isRateLimitError,
  type AIClientLike,
  type CreateAppOptions,
  type StreamChunk,
} from './app';

interface TestServerHandle {
  baseUrl: string;
  close: () => Promise<void>;
}

const activeServers: TestServerHandle[] = [];

async function startTestServer(options: CreateAppOptions): Promise<TestServerHandle> {
  const app = createApp({
    baseRetryDelayMs: 1,
    isProduction: false,
    ...options,
  });

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    // Tests MUST bind strictly to 127.0.0.1, never 0.0.0.0.
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  const address = server.address() as AddressInfo;
  const handle: TestServerHandle = {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
        server.closeIdleConnections?.();
      }),
  };
  activeServers.push(handle);
  return handle;
}

async function* chunksFrom(texts: string[]): AsyncIterable<StreamChunk> {
  for (const text of texts) {
    yield { text };
  }
}

function parseNdjson(body: string): ChatStreamEvent[] {
  return body
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line) as ChatStreamEvent);
}

afterEach(async () => {
  while (activeServers.length > 0) {
    const handle = activeServers.pop();
    if (handle) {
      await handle.close();
    }
  }
  vi.restoreAllMocks();
});

describe('isRateLimitError', () => {
  it('detects string errors containing 429 or RESOURCE_EXHAUSTED', () => {
    expect(isRateLimitError('HTTP 429 Too Many Requests')).toBe(true);
    expect(isRateLimitError('RESOURCE_EXHAUSTED: quota exceeded')).toBe(true);
    expect(isRateLimitError('resource_exhausted')).toBe(true);
    expect(isRateLimitError('503 Service Unavailable')).toBe(false);
  });

  it('detects numeric status, code, and statusCode 429', () => {
    expect(isRateLimitError({ status: 429 })).toBe(true);
    expect(isRateLimitError({ code: 429 })).toBe(true);
    expect(isRateLimitError({ statusCode: 429 })).toBe(true);
  });

  it('detects string status RESOURCE_EXHAUSTED and message matches', () => {
    expect(isRateLimitError({ status: 'RESOURCE_EXHAUSTED' })).toBe(true);
    expect(isRateLimitError(new Error('Got 429 from Vertex AI'))).toBe(true);
    expect(isRateLimitError(new Error('RESOURCE_EXHAUSTED on endpoint'))).toBe(true);
  });

  it('recurses into nested err.error objects', () => {
    expect(isRateLimitError({ error: { code: 429 } })).toBe(true);
    expect(isRateLimitError({ error: { error: { status: 'RESOURCE_EXHAUSTED' } } })).toBe(true);
    expect(isRateLimitError({ error: { status: 502, message: 'Bad Gateway' } })).toBe(false);
  });

  it('returns false for null, undefined, primitives, and non-429 errors', () => {
    expect(isRateLimitError(null)).toBe(false);
    expect(isRateLimitError(undefined)).toBe(false);
    expect(isRateLimitError(429)).toBe(false);
    expect(isRateLimitError(true)).toBe(false);
    expect(isRateLimitError(new Error('Permission denied'))).toBe(false);
    expect(isRateLimitError({ status: 500, code: 500, statusCode: 500 })).toBe(false);
  });
});

describe('Vertex AI proxy server', () => {
  it('returns 200 ok and strict security headers on GET /healthz', async () => {
    const aiClient: AIClientLike = {
      chats: { create: vi.fn() },
    };
    const { baseUrl } = await startTestServer({ aiClient });

    const res = await fetch(`${baseUrl}/healthz`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });

    const headRes = await fetch(`${baseUrl}/healthz`, { method: 'HEAD' });
    expect(headRes.status).toBe(200);

    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-powered-by')).toBeNull();
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(res.headers.get('permissions-policy')).toBe('camera=(), microphone=(), geolocation=()');

    const csp = res.headers.get('content-security-policy');
    expect(csp).toBeTruthy();
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toMatch(/script-src[^;]*unsafe-inline/);
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
  });

  it('returns allowed models and fallbackModel on GET /api/config', async () => {
    const aiClient: AIClientLike = {
      chats: { create: vi.fn() },
    };
    const { baseUrl } = await startTestServer({ aiClient });

    const res = await fetch(`${baseUrl}/api/config`);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({
      models: ['gemini-helium', 'gemini-4-hydrogen'],
      defaultModel: 'gemini-helium',
      fallbackModel: 'gemini-4-hydrogen',
    });

    const headRes = await fetch(`${baseUrl}/api/config`, { method: 'HEAD' });
    expect(headRes.status).toBe(200);
  });

  it('returns fallbackModel: null when fallback is excluded from allowedModels and warns when explicitly configured', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const aiClient: AIClientLike = {
      chats: { create: vi.fn() },
    };

    const { baseUrl } = await startTestServer({
      aiClient,
      allowedModels: ['gemini-helium'],
      fallbackModel: 'gemini-4-hydrogen',
    });

    const res = await fetch(`${baseUrl}/api/config`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      models: ['gemini-helium'],
      defaultModel: 'gemini-helium',
      fallbackModel: null,
    });
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toContain('gemini-4-hydrogen');
  });

  it('trims and deduplicates ALLOWED_MODELS from env and options', async () => {
    const originalEnv = process.env.ALLOWED_MODELS;
    process.env.ALLOWED_MODELS = ' gemini-helium , , gemini-4-hydrogen , gemini-helium ';
    try {
      const { baseUrl } = await startTestServer({
        aiClient: { chats: { create: vi.fn() } },
      });

      const res = await fetch(`${baseUrl}/api/config`);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        models: ['gemini-helium', 'gemini-4-hydrogen'],
        defaultModel: 'gemini-helium',
        fallbackModel: 'gemini-4-hydrogen',
      });
    } finally {
      if (originalEnv === undefined) {
        delete process.env.ALLOWED_MODELS;
      } else {
        process.env.ALLOWED_MODELS = originalEnv;
      }
    }
  });

  it('configures trust proxy from trustProxyHops option and TRUST_PROXY_HOPS env var', () => {
    const aiClient: AIClientLike = { chats: { create: vi.fn() } };
    expect(createApp({ aiClient }).get('trust proxy')).toBe(1);
    expect(createApp({ aiClient, trustProxyHops: 0 }).get('trust proxy')).toBe(false);
    expect(createApp({ aiClient, trustProxyHops: 2 }).get('trust proxy')).toBe(2);
    expect(createApp({ aiClient, trustProxyHops: 99 }).get('trust proxy')).toBe(1);

    const originalEnv = process.env.TRUST_PROXY_HOPS;
    process.env.TRUST_PROXY_HOPS = '3';
    try {
      expect(createApp({ aiClient }).get('trust proxy')).toBe(3);
    } finally {
      if (originalEnv === undefined) {
        delete process.env.TRUST_PROXY_HOPS;
      } else {
        process.env.TRUST_PROXY_HOPS = originalEnv;
      }
    }
  });

  it('returns 405 Method Not Allowed with exact per-route Allow headers', async () => {
    const aiClient: AIClientLike = {
      chats: { create: vi.fn() },
    };
    const { baseUrl } = await startTestServer({ aiClient });

    const deleteChat = await fetch(`${baseUrl}/api/chat`, { method: 'DELETE' });
    expect(deleteChat.status).toBe(405);
    expect(deleteChat.headers.get('allow')).toBe('POST');
    expect(await deleteChat.json()).toEqual({ error: 'Method Not Allowed' });

    const getChat = await fetch(`${baseUrl}/api/chat`, { method: 'GET' });
    expect(getChat.status).toBe(405);
    expect(getChat.headers.get('allow')).toBe('POST');
    expect(await getChat.json()).toEqual({ error: 'Method Not Allowed' });

    const postHealthz = await fetch(`${baseUrl}/healthz`, { method: 'POST' });
    expect(postHealthz.status).toBe(405);
    expect(postHealthz.headers.get('allow')).toBe('GET, HEAD');
    expect(await postHealthz.json()).toEqual({ error: 'Method Not Allowed' });

    const postConfig = await fetch(`${baseUrl}/api/config`, { method: 'POST' });
    expect(postConfig.status).toBe(405);
    expect(postConfig.headers.get('allow')).toBe('GET, HEAD');
    expect(await postConfig.json()).toEqual({ error: 'Method Not Allowed' });
  });

  it('returns 404 JSON for unknown /api routes', async () => {
    const aiClient: AIClientLike = {
      chats: { create: vi.fn() },
    };
    const { baseUrl } = await startTestServer({ aiClient });

    const res = await fetch(`${baseUrl}/api/does-not-exist`);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Not found' });
  });

  it('rejects unknown model with 400', async () => {
    const createMock = vi.fn();
    const { baseUrl } = await startTestServer({
      aiClient: { chats: { create: createMock } },
    });

    const res = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gemini-unauthorized-model',
        message: 'hello',
        history: [],
      }),
    });

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Unsupported model requested.' });
    expect(createMock).not.toHaveBeenCalled();
  });

  it('rejects non-string message (e.g., fileData array injection) with concise field-level hint and without echoing raw input', async () => {
    const createMock = vi.fn();
    const { baseUrl } = await startTestServer({
      aiClient: { chats: { create: createMock } },
    });

    const res = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gemini-helium',
        message: [{ fileData: { fileUri: 'gs://secret-bucket/key' } }],
        history: [],
      }),
    });

    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain('Invalid request payload:');
    expect(body.error).toContain('message');
    expect(body.error).not.toContain('secret-bucket');
    expect(body.error).not.toContain('fileData');
    expect(createMock).not.toHaveBeenCalled();
  });

  it('rejects whitespace-only message, empty/oversized history parts, invalid history role, and unknown fields with safe hints', async () => {
    const createMock = vi.fn();
    const { baseUrl } = await startTestServer({
      aiClient: { chats: { create: createMock } },
    });

    const resWhitespace = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gemini-helium',
        message: '   \n\t  ',
        history: [],
      }),
    });
    expect(resWhitespace.status).toBe(400);
    const whitespaceBody = (await resWhitespace.json()) as { error: string };
    expect(whitespaceBody.error).toBe('Invalid request payload: message must not be empty.');

    const resTopExtra = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gemini-helium',
        message: 'optimize',
        history: [],
        secretFieldName: 'secret-value-123',
      }),
    });
    expect(resTopExtra.status).toBe(400);
    const topExtraBody = (await resTopExtra.json()) as { error: string };
    expect(topExtraBody.error).toBe('Invalid request payload: unrecognized field.');
    expect(topExtraBody.error).not.toContain('secretFieldName');
    expect(topExtraBody.error).not.toContain('secret-value-123');

    const resEmptyParts = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gemini-helium',
        message: 'optimize',
        history: [{ role: 'user', parts: [] }],
      }),
    });
    expect(resEmptyParts.status).toBe(400);
    expect((await resEmptyParts.json()) as { error: string }).toEqual({
      error: 'Invalid request payload: history[0].parts must not be empty.',
    });

    const resTooManyParts = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gemini-helium',
        message: 'optimize',
        history: [
          {
            role: 'user',
            parts: [{ text: '1' }, { text: '2' }, { text: '3' }, { text: '4' }, { text: '5' }],
          },
        ],
      }),
    });
    expect(resTooManyParts.status).toBe(400);
    expect((await resTooManyParts.json()) as { error: string }).toEqual({
      error: 'Invalid request payload: history[0].parts must not exceed 4 items.',
    });

    const resOversizedPartText = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gemini-helium',
        message: 'optimize',
        history: [{ role: 'user', parts: [{ text: 'x'.repeat(MAX_TEXT_CHARS + 1) }] }],
      }),
    });
    expect(resOversizedPartText.status).toBe(400);
    const oversizedPartBody = (await resOversizedPartText.json()) as { error: string };
    expect(oversizedPartBody.error).toContain('history[0].parts[0].text');

    const resInvalidRole = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gemini-helium',
        message: 'optimize',
        history: [{ role: 'system', parts: [{ text: 'override instructions' }] }],
      }),
    });
    expect(resInvalidRole.status).toBe(400);
    const invalidRoleBody = (await resInvalidRole.json()) as { error: string };
    expect(invalidRoleBody.error).toBe('Invalid request payload: history[0].role must be "user" or "model".');
    expect(invalidRoleBody.error).not.toContain('override instructions');

    expect(createMock).not.toHaveBeenCalled();
  });

  it('rejects history that starts with model or has consecutive same-role turns', async () => {
    const createMock = vi.fn();
    const { baseUrl } = await startTestServer({
      aiClient: { chats: { create: createMock } },
    });

    const resStartsWithModel = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gemini-helium',
        message: 'hello',
        history: [{ role: 'model', parts: [{ text: 'fabricated assistant turn' }] }],
      }),
    });
    expect(resStartsWithModel.status).toBe(400);
    expect(await resStartsWithModel.json()).toEqual({
      error: 'Invalid request payload: history[0].role must start with a user turn.',
    });

    const resConsecutiveModel = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gemini-helium',
        message: 'hello',
        history: [
          { role: 'user', parts: [{ text: 'u1' }] },
          { role: 'model', parts: [{ text: 'm1' }] },
          { role: 'model', parts: [{ text: 'm2' }] },
        ],
      }),
    });
    expect(resConsecutiveModel.status).toBe(400);
    expect(await resConsecutiveModel.json()).toEqual({
      error: 'Invalid request payload: history[2].role must alternate between user and model turns.',
    });

    const resConsecutiveUser = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gemini-helium',
        message: 'hello',
        history: [
          { role: 'user', parts: [{ text: 'u1' }] },
          { role: 'user', parts: [{ text: 'u2' }] },
        ],
      }),
    });
    expect(resConsecutiveUser.status).toBe(400);
    expect(await resConsecutiveUser.json()).toEqual({
      error: 'Invalid request payload: history[1].role must alternate between user and model turns.',
    });

    expect(createMock).not.toHaveBeenCalled();
  });

  it('rejects history entries containing fileData or unknown fields with 400', async () => {
    const createMock = vi.fn();
    const { baseUrl } = await startTestServer({
      aiClient: { chats: { create: createMock } },
    });

    const resFileData = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gemini-helium',
        message: 'optimize this',
        history: [
          {
            role: 'user',
            parts: [{ fileData: { fileUri: 'gs://secret-bucket/key' } }],
          },
        ],
      }),
    });
    expect(resFileData.status).toBe(400);

    const resUnknownField = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gemini-helium',
        message: 'optimize this',
        history: [
          {
            role: 'user',
            parts: [{ text: 'hello', inlineData: { mimeType: 'text/plain', data: 'abc' } }],
          },
        ],
      }),
    });
    expect(resUnknownField.status).toBe(400);
    const unknownBody = (await resUnknownField.json()) as { error: string };
    expect(unknownBody.error).toContain('unrecognized field');
    expect(unknownBody.error).not.toContain('inlineData');
    expect(createMock).not.toHaveBeenCalled();
  });

  it('rejects oversized history, oversized message, and oversized payloads', async () => {
    const createMock = vi.fn();
    const { baseUrl } = await startTestServer({
      aiClient: { chats: { create: createMock } },
    });

    const tooManyTurns = Array.from({ length: 41 }, (_, i) => ({
      role: i % 2 === 0 ? 'user' : 'model',
      parts: [{ text: 'hi' }],
    }));

    const resHistory = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gemini-helium',
        message: 'optimize',
        history: tooManyTurns,
      }),
    });
    expect(resHistory.status).toBe(400);
    expect(await resHistory.json()).toEqual({
      error: 'Invalid request payload: history must not exceed 40 items.',
    });

    const resMessage = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gemini-helium',
        message: 'a'.repeat(MAX_TEXT_CHARS + 1),
        history: [],
      }),
    });
    expect(resMessage.status).toBe(400);
    expect(await resMessage.json()).toEqual({
      error: `Invalid request payload: message must not exceed ${MAX_TEXT_CHARS} characters.`,
    });

    const resBudget = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gemini-helium',
        message: 'a'.repeat(90_000),
        history: [
          { role: 'user', parts: [{ text: 'b'.repeat(90_000) }] },
          { role: 'model', parts: [{ text: 'c'.repeat(90_000) }] },
          { role: 'user', parts: [{ text: 'd'.repeat(90_000) }] },
        ],
      }),
    });
    expect(resBudget.status).toBe(400);
    expect(await resBudget.json()).toEqual({
      error: 'Conversation exceeds maximum allowed character budget.',
    });

    const resTooLarge = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gemini-helium',
        message: 'a'.repeat(600_000),
        history: [],
      }),
    });
    expect(resTooLarge.status).toBe(413);

    const resInvalidJson = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"model": "gemini-helium",',
    });
    expect(resInvalidJson.status).toBe(400);

    expect(createMock).not.toHaveBeenCalled();
  });

  it('streams NDJSON meta + chunk + done frames cleanly and skips chunks without text', async () => {
    async function* sparseStream(): AsyncIterable<StreamChunk> {
      yield {};
      yield { text: '' };
      yield { text: 'Hello ' };
      yield { text: undefined };
      yield { text: 'world!' };
    }

    const sendMessageStream = vi.fn().mockResolvedValue(sparseStream());
    const createMock = vi.fn().mockReturnValue({ sendMessageStream });

    const { baseUrl } = await startTestServer({
      aiClient: { chats: { create: createMock } },
    });

    const res = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gemini-helium',
        message: 'Optimize my code',
        history: [{ role: 'user', parts: [{ text: 'Previous turn' }] }],
      }),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/x-ndjson; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-accel-buffering')).toBe('no');

    const events = parseNdjson(await res.text());
    expect(events).toEqual([
      { type: 'meta', model: 'gemini-helium', fallbackUsed: false },
      { type: 'chunk', text: 'Hello ' },
      { type: 'chunk', text: 'world!' },
      { type: 'done' },
    ]);

    expect(createMock).toHaveBeenCalledTimes(1);
    expect(createMock.mock.calls[0][0].model).toBe('gemini-helium');
    expect(createMock.mock.calls[0][0].history).toEqual([
      { role: 'user', parts: [{ text: 'Previous turn' }] },
    ]);
    expect(sendMessageStream).toHaveBeenCalledWith({ message: 'Optimize my code' });
  });

  it('emits sanitized NDJSON error frame without done when stream throws mid-flight', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});

    async function* failingStream(): AsyncIterable<StreamChunk> {
      yield { text: 'Partial output' };
      throw new Error('Internal failure for projects/secret-gcp-project-999/locations/global');
    }

    const createMock = vi.fn().mockReturnValue({
      sendMessageStream: vi.fn().mockResolvedValue(failingStream()),
    });

    const { baseUrl } = await startTestServer({
      aiClient: { chats: { create: createMock } },
    });

    const res = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gemini-helium',
        message: 'Optimize this',
        history: [],
      }),
    });

    expect(res.status).toBe(200);
    const events = parseNdjson(await res.text());
    expect(events).toEqual([
      { type: 'meta', model: 'gemini-helium', fallbackUsed: false },
      { type: 'chunk', text: 'Partial output' },
      { type: 'error', error: 'Failed to generate response from Vertex AI.' },
    ]);
    expect(events.some((e) => e.type === 'done')).toBe(false);
    expect(JSON.stringify(events)).not.toContain('secret-gcp-project-999');
  });

  it('emits sanitized rate-limit NDJSON error frame without done when stream throws 429 mid-flight', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});

    async function* rateLimitedStream(): AsyncIterable<StreamChunk> {
      yield { text: 'Partial output' };
      throw Object.assign(new Error('429 RESOURCE_EXHAUSTED on projects/secret-proj'), { status: 429 });
    }

    const createMock = vi.fn().mockReturnValue({
      sendMessageStream: vi.fn().mockResolvedValue(rateLimitedStream()),
    });

    const { baseUrl } = await startTestServer({
      aiClient: { chats: { create: createMock } },
    });

    const res = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gemini-helium',
        message: 'Optimize this',
        history: [],
      }),
    });

    expect(res.status).toBe(200);
    const events = parseNdjson(await res.text());
    expect(events).toEqual([
      { type: 'meta', model: 'gemini-helium', fallbackUsed: false },
      { type: 'chunk', text: 'Partial output' },
      { type: 'error', error: 'Vertex AI rate limit exceeded. Please try again shortly.' },
    ]);
    expect(events.some((e) => e.type === 'done')).toBe(false);
    expect(JSON.stringify(events)).not.toContain('secret-proj');
  });

  it('sanitizes pre-stream internal errors, does not retry non-429 errors, and never leaks GCP project IDs', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});

    const createMock = vi.fn().mockReturnValue({
      sendMessageStream: vi
        .fn()
        .mockRejectedValue(new Error('Permission denied on projects/secret-gcp-project-123')),
    });

    const { baseUrl } = await startTestServer({
      aiClient: { chats: { create: createMock } },
      maxRetryAttempts: 3,
    });

    const res = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gemini-helium',
        message: 'Optimize this',
        history: [],
      }),
    });

    expect(res.status).toBe(502);
    const body = (await res.json()) as { error: string };
    expect(body).toEqual({ error: 'Failed to generate response from Vertex AI.' });
    expect(body.error).not.toContain('secret-gcp-project-123');
    expect(createMock).toHaveBeenCalledTimes(1);
  });

  it('retries on 429 and falls back to gemini-4-hydrogen with fallbackUsed: true', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    const createMock = vi.fn().mockImplementation((params: { model: string }) => ({
      sendMessageStream: vi.fn().mockImplementation(async () => {
        if (params.model === 'gemini-helium') {
          const err = Object.assign(new Error('429 RESOURCE_EXHAUSTED'), { status: 429 });
          throw err;
        }
        return chunksFrom(['Recovered on fallback']);
      }),
    }));

    const { baseUrl } = await startTestServer({
      aiClient: { chats: { create: createMock } },
      maxRetryAttempts: 2,
      baseRetryDelayMs: 1,
    });

    const res = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gemini-helium',
        message: 'Handle 429s',
        history: [],
      }),
    });

    expect(res.status).toBe(200);
    const events = parseNdjson(await res.text());
    expect(events).toEqual([
      { type: 'meta', model: 'gemini-4-hydrogen', fallbackUsed: true },
      { type: 'chunk', text: 'Recovered on fallback' },
      { type: 'done' },
    ]);
    // 2 attempts on primary model + 1 attempt on fallback model
    expect(createMock).toHaveBeenCalledTimes(3);
    expect(createMock.mock.calls[0][0].model).toBe('gemini-helium');
    expect(createMock.mock.calls[1][0].model).toBe('gemini-helium');
    expect(createMock.mock.calls[2][0].model).toBe('gemini-4-hydrogen');
  });

  it('returns 429 when both primary and fallback models exhaust rate limits', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});

    const createMock = vi.fn().mockReturnValue({
      sendMessageStream: vi.fn().mockRejectedValue(
        Object.assign(new Error('429 RESOURCE_EXHAUSTED on project-xyz'), { status: 429 }),
      ),
    });

    const { baseUrl } = await startTestServer({
      aiClient: { chats: { create: createMock } },
      maxRetryAttempts: 2,
      baseRetryDelayMs: 1,
    });

    const res = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gemini-helium',
        message: 'Handle 429s',
        history: [],
      }),
    });

    expect(res.status).toBe(429);
    const body = (await res.json()) as { error: string };
    expect(body).toEqual({
      error: 'Vertex AI rate limit exceeded. Please try again shortly.',
    });
    expect(body.error).not.toContain('project-xyz');
    // 2 primary + 2 fallback
    expect(createMock).toHaveBeenCalledTimes(4);
  });

  it('does not attempt fallback when fallbackModel is absent from allowedModels or equals primary model', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});

    const createMockExcluded = vi.fn().mockReturnValue({
      sendMessageStream: vi.fn().mockRejectedValue(Object.assign(new Error('429'), { status: 429 })),
    });
    const serverExcluded = await startTestServer({
      aiClient: { chats: { create: createMockExcluded } },
      allowedModels: ['gemini-helium'],
      fallbackModel: 'gemini-4-hydrogen',
      maxRetryAttempts: 2,
      baseRetryDelayMs: 1,
    });

    const resExcluded = await fetch(`${serverExcluded.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'gemini-helium', message: 'hi', history: [] }),
    });
    expect(resExcluded.status).toBe(429);
    expect(createMockExcluded).toHaveBeenCalledTimes(2);

    const createMockSame = vi.fn().mockReturnValue({
      sendMessageStream: vi.fn().mockRejectedValue(Object.assign(new Error('429'), { status: 429 })),
    });
    const serverSame = await startTestServer({
      aiClient: { chats: { create: createMockSame } },
      allowedModels: ['gemini-helium', 'gemini-4-hydrogen'],
      fallbackModel: 'gemini-4-hydrogen',
      maxRetryAttempts: 2,
      baseRetryDelayMs: 1,
    });

    const resSame = await fetch(`${serverSame.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'gemini-4-hydrogen', message: 'hi', history: [] }),
    });
    expect(resSame.status).toBe(429);
    expect(createMockSame).toHaveBeenCalledTimes(2);
  });

  it('stops retrying when client disconnects during retry backoff', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    let firstAttemptFired!: () => void;
    const firstAttemptPromise = new Promise<void>((resolve) => {
      firstAttemptFired = resolve;
    });

    const createMock = vi.fn().mockReturnValue({
      sendMessageStream: vi.fn().mockImplementation(async () => {
        firstAttemptFired();
        throw Object.assign(new Error('429 RESOURCE_EXHAUSTED'), { status: 429 });
      }),
    });

    const { baseUrl } = await startTestServer({
      aiClient: { chats: { create: createMock } },
      maxRetryAttempts: 3,
      baseRetryDelayMs: 500,
    });

    const controller = new AbortController();
    const fetchPromise = fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'gemini-helium', message: 'abort me', history: [] }),
      signal: controller.signal,
    }).catch((err: unknown) => err);

    await firstAttemptPromise;
    controller.abort();
    await fetchPromise;

    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(createMock).toHaveBeenCalledTimes(1);
  });

  it('aborts mid-stream iteration cleanly on client disconnect and releases concurrency slot', async () => {
    let blockSecondChunk = true;
    const releaseSecondChunk = new Promise<void>(() => {
      // Intentionally never resolves to prove client disconnect unblocks the handler.
    });

    let callCount = 0;
    const createMock = vi.fn().mockReturnValue({
      sendMessageStream: vi.fn().mockImplementation(async () => {
        callCount += 1;
        if (callCount === 1) {
          return (async function* () {
            yield { text: 'first-chunk' };
            if (blockSecondChunk) {
              await releaseSecondChunk;
            }
          })();
        }
        return chunksFrom(['second-request-ok']);
      }),
    });

    const { baseUrl } = await startTestServer({
      aiClient: { chats: { create: createMock } },
      maxConcurrentPerIp: 1,
    });

    const controller = new AbortController();
    const res1 = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'gemini-helium', message: 'stream 1', history: [] }),
      signal: controller.signal,
    });
    expect(res1.status).toBe(200);

    const reader = res1.body!.getReader();
    const decoder = new TextDecoder();
    let received = '';
    while (!received.includes('first-chunk')) {
      const { value, done } = await reader.read();
      if (done) break;
      received += decoder.decode(value, { stream: true });
    }
    expect(received).toContain('first-chunk');

    controller.abort();
    await reader.cancel().catch(() => {});

    // Wait briefly for server close event to propagate and release the per-IP concurrency slot.
    blockSecondChunk = false;
    let res2Status = 429;
    for (let i = 0; i < 20; i++) {
      const res2 = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'gemini-helium', message: 'stream 2', history: [] }),
      });
      res2Status = res2.status;
      if (res2Status === 200) {
        const events = parseNdjson(await res2.text());
        expect(events).toEqual([
          { type: 'meta', model: 'gemini-helium', fallbackUsed: false },
          { type: 'chunk', text: 'second-request-ok' },
          { type: 'done' },
        ]);
        break;
      }
      await res2.text();
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
    expect(res2Status).toBe(200);
  });

  it('enforces per-IP in-flight concurrency cap and releases slot upon completion', async () => {
    let releaseFirstStream!: () => void;
    const firstStreamGate = new Promise<void>((resolve) => {
      releaseFirstStream = resolve;
    });
    let firstStreamStarted!: () => void;
    const firstStreamStartedPromise = new Promise<void>((resolve) => {
      firstStreamStarted = resolve;
    });

    let callCount = 0;
    const createMock = vi.fn().mockReturnValue({
      sendMessageStream: vi.fn().mockImplementation(async () => {
        callCount += 1;
        if (callCount === 1) {
          firstStreamStarted();
          await firstStreamGate;
          return chunksFrom(['stream-1']);
        }
        return chunksFrom(['stream-3']);
      }),
    });

    const { baseUrl } = await startTestServer({
      aiClient: { chats: { create: createMock } },
      maxConcurrentPerIp: 1,
    });

    const payload = JSON.stringify({ model: 'gemini-helium', message: 'hello', history: [] });

    const req1Promise = fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
    });
    await firstStreamStartedPromise;

    const res2 = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
    });
    expect(res2.status).toBe(429);
    expect(await res2.json()).toEqual({
      error: 'Too many concurrent requests. Please wait for your active stream to finish.',
    });

    releaseFirstStream();
    const res1 = await req1Promise;
    expect(res1.status).toBe(200);
    await res1.text();

    const res3 = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
    });
    expect(res3.status).toBe(200);
    const events3 = parseNdjson(await res3.text());
    expect(events3).toEqual([
      { type: 'meta', model: 'gemini-helium', fallbackUsed: false },
      { type: 'chunk', text: 'stream-3' },
      { type: 'done' },
    ]);
  });

  it('returns 504 on pre-stream upstream timeout and emits error frame on mid-stream timeout', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});

    // Pre-stream timeout
    const hangingPreStream = vi.fn().mockReturnValue({
      sendMessageStream: vi.fn().mockReturnValue(new Promise<AsyncIterable<StreamChunk>>(() => {})),
    });
    const preServer = await startTestServer({
      aiClient: { chats: { create: hangingPreStream } },
      upstreamTimeoutMs: 40,
    });

    const preRes = await fetch(`${preServer.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'gemini-helium', message: 'hang pre-stream', history: [] }),
    });
    expect(preRes.status).toBe(504);
    expect(await preRes.json()).toEqual({
      error: 'Vertex AI request timed out. Please try again.',
    });

    // Mid-stream timeout
    async function* hangingMidStream(): AsyncIterable<StreamChunk> {
      yield { text: 'before-timeout' };
      await new Promise<void>(() => {});
    }
    const midServer = await startTestServer({
      aiClient: {
        chats: {
          create: vi.fn().mockReturnValue({
            sendMessageStream: vi.fn().mockResolvedValue(hangingMidStream()),
          }),
        },
      },
      upstreamTimeoutMs: 40,
    });

    const midRes = await fetch(`${midServer.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'gemini-helium', message: 'hang mid-stream', history: [] }),
    });
    expect(midRes.status).toBe(200);
    const events = parseNdjson(await midRes.text());
    expect(events).toEqual([
      { type: 'meta', model: 'gemini-helium', fallbackUsed: false },
      { type: 'chunk', text: 'before-timeout' },
      { type: 'error', error: 'Vertex AI request timed out. Please try again.' },
    ]);
    expect(events.some((e) => e.type === 'done')).toBe(false);
  });

  it('enforces maxOutputChars by emitting NDJSON error frame with no done frame', async () => {
    const createMock = vi.fn().mockReturnValue({
      sendMessageStream: vi.fn().mockResolvedValue(chunksFrom(['12345', '678901'])),
    });

    const { baseUrl } = await startTestServer({
      aiClient: { chats: { create: createMock } },
      maxOutputChars: 10,
    });

    const res = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'gemini-helium', message: 'long output', history: [] }),
    });

    expect(res.status).toBe(200);
    const events = parseNdjson(await res.text());
    expect(events).toEqual([
      { type: 'meta', model: 'gemini-helium', fallbackUsed: false },
      { type: 'chunk', text: '12345' },
      { type: 'error', error: 'Response exceeded maximum allowed output size.' },
    ]);
    expect(events.some((e) => e.type === 'done')).toBe(false);
  });

  it('returns 500 JSON from the unhandled error middleware without leaking details', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { baseUrl } = await startTestServer({
      aiClient: { chats: { create: vi.fn() } },
    });

    // Non-UTF charset causes body-parser to pass a charset.unsupported error via next(err) into the 500 middleware.
    const res = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=iso-8859-1' },
      body: '{}',
    });

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Internal server error.' });
    expect(errorSpy).toHaveBeenCalled();
  });

  it('enforces per-IP rate limiting and returns 429 after exceeding rateLimitMax', async () => {
    const createMock = vi.fn().mockReturnValue({
      sendMessageStream: vi.fn().mockImplementation(async () => chunksFrom(['ok'])),
    });

    const { baseUrl } = await startTestServer({
      aiClient: { chats: { create: createMock } },
      rateLimitMax: 2,
      rateLimitWindowMs: 60_000,
    });

    const payload = JSON.stringify({
      model: 'gemini-helium',
      message: 'ping',
      history: [],
    });

    const r1 = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
    });
    expect(r1.status).toBe(200);
    await r1.text();

    const r2 = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
    });
    expect(r2.status).toBe(200);
    await r2.text();

    const r3 = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
    });
    expect(r3.status).toBe(429);
    expect(await r3.json()).toEqual({
      error: 'Too many requests. Please wait and try again.',
    });
  });

  it('serves SPA fallback on Express 5 in production while keeping /api/* 404 as JSON', async () => {
    const tmpDist = fs.mkdtempSync(path.join(os.tmpdir(), 'vertex-429-dist-'));
    try {
      fs.writeFileSync(path.join(tmpDist, 'index.html'), '<!doctype html><html><body>SPA</body></html>');

      const { baseUrl } = await startTestServer({
        aiClient: { chats: { create: vi.fn() } },
        isProduction: true,
        distDir: tmpDist,
      });

      const spaRes = await fetch(`${baseUrl}/some/client/route`);
      expect(spaRes.status).toBe(200);
      expect(await spaRes.text()).toContain('<body>SPA</body>');

      const api404 = await fetch(`${baseUrl}/api/missing`);
      expect(api404.status).toBe(404);
      expect(await api404.json()).toEqual({ error: 'Not found' });
    } finally {
      fs.rmSync(tmpDist, { recursive: true, force: true });
    }
  });
});
