import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createNdjsonLineParser,
  formatRateLimitMessage,
  parseRetrySeconds,
} from './stream';

describe('createNdjsonLineParser', () => {
  it('parses meta, chunk, error, and done events across split reads and CRLF endings', () => {
    const parser = createNdjsonLineParser();

    expect(parser.push('{"type":"meta","model":"gemini-he')).toEqual([]);
    expect(
      parser.push('lium","fallbackUsed":false}\r\n{"type":"chunk","text":"Hello')
    ).toEqual([{ type: 'meta', model: 'gemini-helium', fallbackUsed: false }]);

    expect(
      parser.push(' world"}\n\n{"type":"error","error":"Quota hit"}\r\n{"type":"do')
    ).toEqual([
      { type: 'chunk', text: 'Hello world' },
      { type: 'error', error: 'Quota hit' },
    ]);

    expect(parser.push('ne"}')).toEqual([]);
    expect(parser.flush()).toEqual([{ type: 'done' }]);
    expect(parser.flush()).toEqual([]);
  });

  it('flushes a trailing non-newline-terminated event and ignores empty buffers', () => {
    const parser = createNdjsonLineParser();

    expect(parser.flush()).toEqual([]);
    expect(parser.push('   \r\n  \n')).toEqual([]);
    expect(parser.push('{"type":"chunk","text":"tail"}')).toEqual([]);
    expect(parser.flush()).toEqual([{ type: 'chunk', text: 'tail' }]);
  });

  it('throws on malformed JSON or invalid event frames', () => {
    const parser1 = createNdjsonLineParser();
    expect(() => parser1.push('{not-json}\n')).toThrow(
      'Received malformed response chunk from server.'
    );

    const parser2 = createNdjsonLineParser();
    expect(() => parser2.push('{"type":"unknown"}\n')).toThrow(
      'Received malformed response chunk from server.'
    );

    const parser3 = createNdjsonLineParser();
    parser3.push('{truncated');
    expect(() => parser3.flush()).toThrow(
      'Received malformed response chunk from server.'
    );
  });
});

describe('parseRetrySeconds & formatRateLimitMessage', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('parses integer Retry-After seconds', () => {
    const headers = new Headers({ 'Retry-After': ' 45 ' });
    expect(parseRetrySeconds(headers)).toBe(45);
    expect(formatRateLimitMessage(headers)).toBe(
      'Rate limit reached — please wait ~45s before retrying.'
    );
  });

  it('parses HTTP-date Retry-After headers relative to current time', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));

    const futureHeaders = new Headers({
      'Retry-After': 'Thu, 01 Jan 2026 00:01:30 GMT',
    });
    expect(parseRetrySeconds(futureHeaders)).toBe(90);

    const pastHeaders = new Headers({
      'Retry-After': 'Wed, 31 Dec 2025 23:59:00 GMT',
    });
    expect(parseRetrySeconds(pastHeaders)).toBeNull();
  });

  it('parses RateLimit-Reset delta seconds and Unix epoch timestamps', () => {
    vi.useFakeTimers();
    const nowMs = Date.parse('2026-01-01T00:00:00.000Z');
    vi.setSystemTime(nowMs);

    const deltaHeaders = new Headers({ 'RateLimit-Reset': '22.4' });
    expect(parseRetrySeconds(deltaHeaders)).toBe(23);

    const epochSec = Math.floor(nowMs / 1000) + 120;
    const epochHeaders = new Headers({ 'RateLimit-Reset': String(epochSec) });
    expect(parseRetrySeconds(epochHeaders)).toBe(120);

    const pastEpochHeaders = new Headers({
      'RateLimit-Reset': String(Math.floor(nowMs / 1000) - 5),
    });
    expect(parseRetrySeconds(pastEpochHeaders)).toBeNull();
  });

  it('prefers Retry-After over RateLimit-Reset when both are valid', () => {
    const headers = new Headers({
      'Retry-After': '15',
      'RateLimit-Reset': '60',
    });
    expect(parseRetrySeconds(headers)).toBe(15);
  });

  it('falls back gracefully when headers are absent, invalid, or >= 24 hours', () => {
    const emptyHeaders = new Headers();
    expect(parseRetrySeconds(emptyHeaders)).toBeNull();
    expect(formatRateLimitMessage(emptyHeaders)).toBe(
      'Rate limit reached — please wait a moment before retrying.'
    );
    expect(formatRateLimitMessage(emptyHeaders, 'Custom server message')).toBe(
      'Custom server message'
    );

    const hugeDelayHeaders = new Headers({ 'Retry-After': '90000' });
    expect(parseRetrySeconds(hugeDelayHeaders)).toBe(90000);
    expect(formatRateLimitMessage(hugeDelayHeaders, 'Try again tomorrow.')).toBe(
      'Try again tomorrow.'
    );
  });
});
