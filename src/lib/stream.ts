import type { ChatStreamEvent } from '../types';

const MALFORMED_CHUNK_ERROR = 'Received malformed response chunk from server.';

/**
 * Extracts a retry delay (in whole seconds) from standard rate-limit response headers:
 * - `Retry-After` (delta seconds or HTTP-date)
 * - `RateLimit-Reset` (delta seconds or Unix epoch timestamp in seconds)
 */
export function parseRetrySeconds(headers: Headers): number | null {
  const retryAfter = headers.get('Retry-After');
  if (retryAfter) {
    const trimmed = retryAfter.trim();
    if (/^\d+$/.test(trimmed)) {
      const seconds = Number(trimmed);
      if (Number.isFinite(seconds) && seconds > 0) {
        return Math.ceil(seconds);
      }
    } else {
      const dateMs = Date.parse(trimmed);
      if (Number.isFinite(dateMs)) {
        const diffSec = Math.ceil((dateMs - Date.now()) / 1000);
        if (diffSec > 0) {
          return diffSec;
        }
      }
    }
  }

  const rateLimitReset = headers.get('RateLimit-Reset');
  if (rateLimitReset) {
    const trimmed = rateLimitReset.trim();
    const numeric = Number(trimmed);
    if (Number.isFinite(numeric) && numeric > 0) {
      const seconds =
        numeric > 1_000_000_000
          ? Math.ceil(numeric - Date.now() / 1000)
          : Math.ceil(numeric);
      if (seconds > 0) {
        return seconds;
      }
    }
  }

  return null;
}

/**
 * Formats a user-facing rate-limit message using response headers when a reasonable
 * retry window (< 24h) is present, otherwise falling back to `fallback` or a default.
 */
export function formatRateLimitMessage(headers: Headers, fallback?: string): string {
  const waitSeconds = parseRetrySeconds(headers);
  if (waitSeconds !== null && waitSeconds < 86_400) {
    return `Rate limit reached — please wait ~${waitSeconds}s before retrying.`;
  }
  return fallback || 'Rate limit reached — please wait a moment before retrying.';
}

export interface NdjsonStreamParser {
  push(chunk: string): ChatStreamEvent[];
  flush(): ChatStreamEvent[];
}

function parseEventLine(rawLine: string): ChatStreamEvent | null {
  const trimmed = rawLine.trim();
  if (!trimmed) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new Error(MALFORMED_CHUNK_ERROR);
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(MALFORMED_CHUNK_ERROR);
  }

  const record = parsed as Record<string, unknown>;
  switch (record.type) {
    case 'meta':
      if (typeof record.model === 'string' && typeof record.fallbackUsed === 'boolean') {
        return {
          type: 'meta',
          model: record.model,
          fallbackUsed: record.fallbackUsed,
        };
      }
      break;
    case 'chunk':
      if (typeof record.text === 'string') {
        return { type: 'chunk', text: record.text };
      }
      break;
    case 'error':
      if (typeof record.error === 'string') {
        return { type: 'error', error: record.error };
      }
      break;
    case 'done':
      return { type: 'done' };
  }

  throw new Error(MALFORMED_CHUNK_ERROR);
}

/**
 * Creates a stateful NDJSON line parser for `POST /api/chat` response streams.
 * Buffers partial lines across chunk boundaries, handles `\r\n` and `\n` delimiters,
 * and throws `Error('Received malformed response chunk from server.')` on invalid JSON.
 */
export function createNdjsonLineParser(): NdjsonStreamParser {
  let lineBuffer = '';

  return {
    push(chunk: string): ChatStreamEvent[] {
      lineBuffer += chunk;
      const lines = lineBuffer.split('\n');
      lineBuffer = lines.pop() ?? '';

      const events: ChatStreamEvent[] = [];
      for (const line of lines) {
        const event = parseEventLine(line);
        if (event !== null) {
          events.push(event);
        }
      }
      return events;
    },

    flush(): ChatStreamEvent[] {
      const remaining = lineBuffer;
      lineBuffer = '';

      if (!remaining) {
        return [];
      }

      const events: ChatStreamEvent[] = [];
      for (const line of remaining.split('\n')) {
        const event = parseEventLine(line);
        if (event !== null) {
          events.push(event);
        }
      }
      return events;
    },
  };
}
