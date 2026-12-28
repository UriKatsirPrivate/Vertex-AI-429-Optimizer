import fs from 'fs';
import type { AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ChatStreamEvent } from '../src/types';
import { createApp, type AIClientLike, type CreateAppOptions, type StreamChunk } from './app';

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

describe('Vertex AI proxy server', () => {
  it('returns 200 ok and strict security headers on GET /healthz', async () => {
    const aiClient: AIClientLike = {
      chats: { create: vi.fn() },
    };
    const { baseUrl } = await startTestServer({ aiClient });

    const res = await fetch(`${baseUrl}/healthz`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });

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

  it('returns allowed models on GET /api/config', async () => {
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
    });
  });

  it('returns 405 Method Not Allowed for disallowed HTTP methods', async () => {
    const aiClient: AIClientLike = {
      chats: { create: vi.fn() },
    };
    const { baseUrl } = await startTestServer({ aiClient });

    const res = await fetch(`${baseUrl}/api/chat`, { method: 'DELETE' });
    expect(res.status).toBe(405);
    expect(res.headers.get('allow')).toBe('GET, HEAD, POST');
    expect(await res.json()).toEqual({ error: 'Method Not Allowed' });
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

  it('rejects non-string message (e.g., fileData array injection) with 400', async () => {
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
    expect(await res.json()).toEqual({ error: 'Invalid request payload.' });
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

    const resMessage = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gemini-helium',
        message: 'a'.repeat(100_001),
        history: [],
      }),
    });
    expect(resMessage.status).toBe(400);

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

  it('streams NDJSON meta + chunk + done frames cleanly on success', async () => {
    const sendMessageStream = vi.fn().mockResolvedValue(chunksFrom(['Hello ', 'world!']));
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

  it('sanitizes pre-stream internal errors and never leaks GCP project IDs', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});

    const createMock = vi.fn().mockReturnValue({
      sendMessageStream: vi
        .fn()
        .mockRejectedValue(new Error('Permission denied on projects/secret-gcp-project-123')),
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

    expect(res.status).toBe(502);
    const body = (await res.json()) as { error: string };
    expect(body).toEqual({ error: 'Failed to generate response from Vertex AI.' });
    expect(body.error).not.toContain('secret-gcp-project-123');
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
