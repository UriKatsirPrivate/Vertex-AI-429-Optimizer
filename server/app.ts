import express, {
  type Express,
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
} from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import path from 'path';
import { fileURLToPath } from 'url';
import { z } from 'zod';

import { AVAILABLE_MODELS, FALLBACK_MODEL, MAX_TEXT_CHARS, systemInstruction } from '../src/lib/constants';
import type { ChatContent, ChatStreamEvent } from '../src/types';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const ALLOWED_HTTP_METHODS = new Set(['GET', 'HEAD', 'POST']);
const MAX_HISTORY_TURNS = 40;
const MAX_PARTS_PER_TURN = 4;
const MAX_TOTAL_CHARS = 300_000;
const MAX_RETRY_DELAY_MS = 10_000;
const MAX_TRUST_PROXY_HOPS = 10;

const RATE_LIMIT_ERROR_RE = /429|RESOURCE_EXHAUSTED/i;
const PUBLIC_RATE_LIMIT_ERROR = 'Vertex AI rate limit exceeded. Please try again shortly.';
const PUBLIC_UPSTREAM_ERROR = 'Failed to generate response from Vertex AI.';
const PUBLIC_TIMEOUT_ERROR = 'Vertex AI request timed out. Please try again.';
const PUBLIC_MAX_OUTPUT_ERROR = 'Response exceeded maximum allowed output size.';
const PUBLIC_CONCURRENCY_LIMIT_ERROR =
  'Too many concurrent requests. Please wait for your active stream to finish.';

const SAFE_PATH_SEGMENT_RE = /^[a-zA-Z0-9_]+$/;

export interface StreamChunk {
  text?: string;
}

export interface ChatSession {
  sendMessageStream(params: { message: string }): Promise<AsyncIterable<StreamChunk>>;
}

export interface AIClientLike {
  chats: {
    create(params: {
      model: string;
      history: ChatContent[];
      config: {
        systemInstruction: string;
        temperature: number;
        tools: Array<{ googleSearch: Record<string, never> }>;
      };
    }): ChatSession;
  };
}

/**
 * Configuration options for {@link createApp}.
 *
 * Several options fall back to environment variables when omitted; option-only
 * fields (`rateLimitWindowMs`, `maxRetryAttempts`, `baseRetryDelayMs`, `distDir`)
 * have no environment-variable fallback and use built-in defaults.
 *
 * Note: `fallbackModel` is ignored (with a startup `console.warn` when
 * explicitly configured as a non-empty value) unless it is included in the
 * resolved `allowedModels` list.
 */
export interface CreateAppOptions {
  /** Vertex AI client (or test double) used to create streaming chat sessions. */
  aiClient: AIClientLike;
  /**
   * Permitted Vertex AI model IDs (trimmed and deduplicated).
   * Env fallback: `ALLOWED_MODELS` (comma-separated). Default: `AVAILABLE_MODELS`.
   */
  allowedModels?: string[];
  /**
   * Fallback model tried when the primary model exhausts 429 retries.
   * Env fallback: `FALLBACK_MODEL`. Default: `FALLBACK_MODEL`.
   * Ignored unless present in the resolved `allowedModels` list.
   */
  fallbackModel?: string;
  /**
   * Max `/api/chat` requests per client IP within `rateLimitWindowMs`.
   * Env fallback: `RATE_LIMIT_RPM`. Default: `20`.
   */
  rateLimitMax?: number;
  /**
   * Rate-limiter window duration in milliseconds (option-only; no env fallback).
   * Default: `60_000`.
   */
  rateLimitWindowMs?: number;
  /**
   * Max attempts per model on HTTP 429 / `RESOURCE_EXHAUSTED` errors before falling back
   * (option-only; no env fallback). Default: `3`.
   */
  maxRetryAttempts?: number;
  /**
   * Base backoff delay in milliseconds between 429 retries (`0` disables delay;
   * option-only; no env fallback). Default: `500`.
   */
  baseRetryDelayMs?: number;
  /**
   * Number of trusted reverse-proxy hops for Express `trust proxy` (bounded integer `0..10`;
   * `0` sets `trust proxy` to `false`).
   * Env fallback: `TRUST_PROXY_HOPS`. Default: `1`.
   */
  trustProxyHops?: number;
  /**
   * Per-request deadline in milliseconds covering retries and upstream streaming.
   * Env fallback: `UPSTREAM_TIMEOUT_MS`. Default: `90_000`.
   */
  upstreamTimeoutMs?: number;
  /**
   * Maximum concurrent in-flight `/api/chat` streams allowed per client IP.
   * Env fallback: `MAX_CONCURRENT_PER_IP`. Default: `2`.
   */
  maxConcurrentPerIp?: number;
  /**
   * Maximum cumulative output characters streamed per `/api/chat` request before aborting
   * with an NDJSON error frame.
   * Env fallback: `MAX_OUTPUT_CHARS`. Default: `200_000`.
   */
  maxOutputChars?: number;
  /**
   * Whether to serve built static SPA assets and the Express 5 catch-all route.
   * Env fallback: `NODE_ENV === 'production'`. Default: `false` (unless `NODE_ENV === 'production'`).
   */
  isProduction?: boolean;
  /**
   * Path to the built frontend directory served when `isProduction` is `true`
   * (option-only; no env fallback). Default: `path.resolve(__dirname, '../dist')`.
   */
  distDir?: string;
}

const chatPartSchema = z
  .object({
    text: z.string().max(MAX_TEXT_CHARS),
  })
  .strict();

const chatTurnSchema = z
  .object({
    role: z.enum(['user', 'model']),
    parts: z.array(chatPartSchema).min(1).max(MAX_PARTS_PER_TURN),
  })
  .strict();

const chatHistorySchema = z
  .array(chatTurnSchema)
  .max(MAX_HISTORY_TURNS)
  .superRefine((turns, ctx) => {
    if (turns.length === 0) {
      return;
    }
    if (turns[0].role !== 'user') {
      ctx.addIssue({
        code: 'custom',
        path: [0, 'role'],
        message: 'must start with a user turn',
      });
      return;
    }
    for (let i = 1; i < turns.length; i++) {
      if (turns[i].role === turns[i - 1].role) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'role'],
          message: 'must alternate between user and model turns',
        });
        return;
      }
    }
  });

const chatRequestSchema = z
  .object({
    model: z.string().trim().min(1),
    message: z.string().trim().min(1).max(MAX_TEXT_CHARS),
    history: chatHistorySchema.default([]),
  })
  .strict();

function resolveAllowedModels(override?: string[]): string[] {
  const raw =
    override && override.length > 0
      ? override
      : process.env.ALLOWED_MODELS
        ? process.env.ALLOWED_MODELS.split(',')
        : [...AVAILABLE_MODELS];

  const cleaned = Array.from(new Set(raw.map((m) => m.trim()).filter(Boolean)));
  return cleaned.length > 0 ? cleaned : [...AVAILABLE_MODELS];
}

function resolvePositiveInt(explicit: number | undefined, envVal: string | undefined, fallback: number): number {
  if (typeof explicit === 'number' && Number.isFinite(explicit) && explicit > 0) {
    return Math.floor(explicit);
  }
  if (envVal) {
    const parsed = Number(envVal);
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.floor(parsed);
    }
  }
  return fallback;
}

function resolveTrustProxyHops(
  explicit: number | undefined,
  envVal: string | undefined,
  fallback: number,
): number {
  const parseCandidate = (value: unknown): number | null => {
    if (typeof value === 'number') {
      return Number.isInteger(value) && value >= 0 && value <= MAX_TRUST_PROXY_HOPS ? value : null;
    }
    if (typeof value === 'string' && value.trim() !== '') {
      const parsed = Number(value.trim());
      return Number.isInteger(parsed) && parsed >= 0 && parsed <= MAX_TRUST_PROXY_HOPS ? parsed : null;
    }
    return null;
  };

  return parseCandidate(explicit) ?? parseCandidate(envVal) ?? fallback;
}

export function isRateLimitError(err: unknown): boolean {
  if (typeof err === 'string') {
    return RATE_LIMIT_ERROR_RE.test(err);
  }
  if (typeof err !== 'object' || err === null) {
    return false;
  }
  const record = err as Record<string, unknown>;
  if (record.status === 429 || record.code === 429 || record.statusCode === 429) {
    return true;
  }
  if (typeof record.status === 'string' && RATE_LIMIT_ERROR_RE.test(record.status)) {
    return true;
  }
  if (typeof record.message === 'string' && RATE_LIMIT_ERROR_RE.test(record.message)) {
    return true;
  }
  if (typeof record.error === 'object' && record.error !== null) {
    return isRateLimitError(record.error);
  }
  return false;
}

function computeBackoffMs(baseDelayMs: number, attempt: number): number {
  if (baseDelayMs <= 0) {
    return 0;
  }
  const expDelay = Math.min(baseDelayMs * Math.pow(2, attempt), MAX_RETRY_DELAY_MS);
  const jitter = Math.floor(Math.random() * expDelay);
  return Math.min(Math.floor(expDelay / 2) + jitter, MAX_RETRY_DELAY_MS);
}

function sleepWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted || ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

class RequestAbortedError extends Error {
  constructor(public readonly reason: 'timeout' | 'disconnect') {
    super(reason === 'timeout' ? 'Upstream request timed out' : 'Client disconnected');
    this.name = 'RequestAbortedError';
  }
}

function raceWithAbort<T>(
  promise: Promise<T>,
  signal: AbortSignal,
  getReason: () => 'timeout' | 'disconnect',
): Promise<T> {
  if (signal.aborted) {
    promise.catch(() => {});
    return Promise.reject(new RequestAbortedError(getReason()));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      promise.catch(() => {});
      reject(new RequestAbortedError(getReason()));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

function computeTotalChars(message: string, history: ChatContent[]): number {
  let total = message.length;
  for (const turn of history) {
    for (const part of turn.parts) {
      total += part.text.length;
    }
  }
  return total;
}

function formatIssuePath(pathSegments: PropertyKey[]): string {
  if (pathSegments.length === 0) {
    return '';
  }
  const formatted: string[] = [];
  for (const segment of pathSegments) {
    if (typeof segment === 'number' && Number.isInteger(segment) && segment >= 0) {
      if (formatted.length > 0) {
        formatted[formatted.length - 1] = `${formatted[formatted.length - 1]}[${segment}]`;
      } else {
        formatted.push(`[${segment}]`);
      }
    } else if (typeof segment === 'string' && SAFE_PATH_SEGMENT_RE.test(segment)) {
      formatted.push(segment);
    }
  }
  return formatted.join('.');
}

function formatValidationError(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) {
    return 'Invalid request payload.';
  }

  const field = formatIssuePath(issue.path);
  const prefix = field ? `${field} ` : '';

  switch (issue.code) {
    case 'unrecognized_keys':
      return field
        ? `Invalid request payload: ${field} contains an unrecognized field.`
        : 'Invalid request payload: unrecognized field.';
    case 'invalid_type':
      return field
        ? `Invalid request payload: ${field} has an invalid type.`
        : 'Invalid request payload: expected a JSON object.';
    case 'invalid_value':
      if (field.endsWith('.role') || field === 'role') {
        return `Invalid request payload: ${field} must be "user" or "model".`;
      }
      return field
        ? `Invalid request payload: ${field} has an invalid value.`
        : 'Invalid request payload: invalid value.';
    case 'too_small': {
      const origin = 'origin' in issue ? issue.origin : undefined;
      const min = 'minimum' in issue ? Number(issue.minimum) : undefined;
      if (min === 1 && (origin === 'string' || origin === 'array')) {
        return `Invalid request payload: ${prefix}must not be empty.`;
      }
      if (origin === 'array' && typeof min === 'number') {
        return `Invalid request payload: ${prefix}must contain at least ${min} item(s).`;
      }
      if (origin === 'string' && typeof min === 'number') {
        return `Invalid request payload: ${prefix}must be at least ${min} character(s).`;
      }
      return `Invalid request payload: ${prefix}is too small.`;
    }
    case 'too_big': {
      const origin = 'origin' in issue ? issue.origin : undefined;
      const max = 'maximum' in issue ? Number(issue.maximum) : undefined;
      if (origin === 'array' && typeof max === 'number') {
        return `Invalid request payload: ${prefix}must not exceed ${max} items.`;
      }
      if (origin === 'string' && typeof max === 'number') {
        return `Invalid request payload: ${prefix}must not exceed ${max} characters.`;
      }
      return `Invalid request payload: ${prefix}is too large.`;
    }
    case 'custom': {
      const detail = issue.message || 'is invalid';
      return `Invalid request payload: ${prefix}${detail}.`.replace(/\.+$/, '.');
    }
    default:
      return field ? `Invalid request payload: ${field} is invalid.` : 'Invalid request payload.';
  }
}

interface ChatHandlerConfig {
  aiClient: AIClientLike;
  allowedModelSet: ReadonlySet<string>;
  effectiveFallbackModel: string | null;
  maxRetryAttempts: number;
  baseRetryDelayMs: number;
  upstreamTimeoutMs: number;
  maxConcurrentPerIp: number;
  maxOutputChars: number;
}

function createChatHandler(config: ChatHandlerConfig): RequestHandler {
  const {
    aiClient,
    allowedModelSet,
    effectiveFallbackModel,
    maxRetryAttempts,
    baseRetryDelayMs,
    upstreamTimeoutMs,
    maxConcurrentPerIp,
    maxOutputChars,
  } = config;

  const activeRequestsByIp = new Map<string, number>();

  return async (req: Request, res: Response): Promise<void> => {
    const parsed = chatRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: formatValidationError(parsed.error) });
      return;
    }

    const { model, message, history } = parsed.data;
    if (!allowedModelSet.has(model)) {
      res.status(400).json({ error: 'Unsupported model requested.' });
      return;
    }

    // Reconstruct clean plain objects so zero extra properties ever reach Vertex AI.
    const sanitizedHistory: ChatContent[] = history.map((turn) => ({
      role: turn.role,
      parts: turn.parts.map((part) => ({ text: part.text })),
    }));
    const sanitizedMessage = message;

    if (computeTotalChars(sanitizedMessage, sanitizedHistory) > MAX_TOTAL_CHARS) {
      res.status(400).json({ error: 'Conversation exceeds maximum allowed character budget.' });
      return;
    }

    const clientKey = req.ip || 'unknown';
    const currentInFlight = activeRequestsByIp.get(clientKey) ?? 0;
    if (currentInFlight >= maxConcurrentPerIp) {
      res.status(429).json({ error: PUBLIC_CONCURRENCY_LIMIT_ERROR });
      return;
    }
    activeRequestsByIp.set(clientKey, currentInFlight + 1);

    let clientDisconnected = false;
    let timedOut = false;
    const abortController = new AbortController();
    const getAbortReason = (): 'timeout' | 'disconnect' => (timedOut ? 'timeout' : 'disconnect');

    const markDisconnected = () => {
      if (!res.writableEnded) {
        clientDisconnected = true;
        abortController.abort();
      }
    };
    res.on('close', markDisconnected);
    req.on('aborted', markDisconnected);

    const timeoutTimer = setTimeout(() => {
      if (!res.writableEnded && !clientDisconnected) {
        timedOut = true;
        abortController.abort();
      }
    }, upstreamTimeoutMs);
    timeoutTimer.unref?.();

    try {
      const modelsToTry: string[] = [model];
      if (effectiveFallbackModel && effectiveFallbackModel !== model) {
        modelsToTry.push(effectiveFallbackModel);
      }

      let stream: AsyncIterable<StreamChunk> | null = null;
      let activeModel = model;
      let fallbackUsed = false;
      let lastError: unknown = null;

      for (let modelIndex = 0; modelIndex < modelsToTry.length; modelIndex++) {
        const candidateModel = modelsToTry[modelIndex];

        for (let attempt = 0; attempt < maxRetryAttempts; attempt++) {
          if (clientDisconnected || timedOut) {
            break;
          }
          try {
            const chat = aiClient.chats.create({
              model: candidateModel,
              history: sanitizedHistory,
              config: {
                systemInstruction,
                temperature: 0.2,
                tools: [{ googleSearch: {} }],
              },
            });
            stream = await raceWithAbort(
              chat.sendMessageStream({ message: sanitizedMessage }),
              abortController.signal,
              getAbortReason,
            );
            activeModel = candidateModel;
            fallbackUsed = modelIndex > 0;
            lastError = null;
            break;
          } catch (err) {
            if (err instanceof RequestAbortedError || clientDisconnected || timedOut) {
              break;
            }
            lastError = err;
            if (!isRateLimitError(err)) {
              break;
            }
            const hasMoreAttempts = attempt + 1 < maxRetryAttempts;
            if (hasMoreAttempts) {
              const delayMs = computeBackoffMs(baseRetryDelayMs, attempt);
              console.warn(
                `[api/chat] 429 on model=${candidateModel} (attempt ${attempt + 1}/${maxRetryAttempts}), retrying in ${delayMs}ms`,
              );
              await sleepWithAbort(delayMs, abortController.signal);
            } else if (modelIndex + 1 < modelsToTry.length) {
              console.warn(
                `[api/chat] 429 retries exhausted on model=${candidateModel}, falling back to ${modelsToTry[modelIndex + 1]}`,
              );
            }
          }
        }

        if (stream || clientDisconnected || timedOut) {
          break;
        }
        if (!isRateLimitError(lastError)) {
          break;
        }
      }

      if (clientDisconnected) {
        return;
      }

      if (timedOut) {
        console.error(`[api/chat] upstream timeout after ${upstreamTimeoutMs}ms before stream started`);
        res.status(504).json({ error: PUBLIC_TIMEOUT_ERROR });
        return;
      }

      if (!stream) {
        console.error('[api/chat] error:', lastError);
        if (isRateLimitError(lastError)) {
          res.status(429).json({ error: PUBLIC_RATE_LIMIT_ERROR });
        } else {
          res.status(502).json({ error: PUBLIC_UPSTREAM_ERROR });
        }
        return;
      }

      const writeEvent = (event: ChatStreamEvent): void => {
        if (!clientDisconnected && !res.writableEnded) {
          res.write(`${JSON.stringify(event)}\n`);
        }
      };

      res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();

      writeEvent({
        type: 'meta',
        model: activeModel,
        fallbackUsed,
      });

      const iterator = stream[Symbol.asyncIterator]();
      let totalOutputChars = 0;
      let exceededOutputLimit = false;

      try {
        while (true) {
          if (clientDisconnected) {
            break;
          }
          const next = await raceWithAbort(iterator.next(), abortController.signal, getAbortReason);
          if (next.done) {
            break;
          }
          const chunk = next.value;
          if (chunk?.text) {
            if (totalOutputChars + chunk.text.length > maxOutputChars) {
              exceededOutputLimit = true;
              writeEvent({ type: 'error', error: PUBLIC_MAX_OUTPUT_ERROR });
              res.end();
              break;
            }
            totalOutputChars += chunk.text.length;
            writeEvent({ type: 'chunk', text: chunk.text });
          }
        }
        if (!exceededOutputLimit && !clientDisconnected && !timedOut && !res.writableEnded) {
          writeEvent({ type: 'done' });
          res.end();
        }
      } catch (streamErr) {
        if (streamErr instanceof RequestAbortedError) {
          if (streamErr.reason === 'timeout' && !clientDisconnected && !res.writableEnded) {
            console.error(`[api/chat] upstream timeout after ${upstreamTimeoutMs}ms mid-stream`);
            writeEvent({ type: 'error', error: PUBLIC_TIMEOUT_ERROR });
            res.end();
          }
        } else {
          console.error('[api/chat] error:', streamErr);
          const safeMessage = isRateLimitError(streamErr)
            ? PUBLIC_RATE_LIMIT_ERROR
            : PUBLIC_UPSTREAM_ERROR;
          if (!clientDisconnected && !res.writableEnded) {
            writeEvent({ type: 'error', error: safeMessage });
            res.end();
          }
        }
      } finally {
        if (typeof iterator.return === 'function') {
          Promise.resolve(iterator.return()).catch(() => {});
        }
      }
    } finally {
      clearTimeout(timeoutTimer);
      res.off('close', markDisconnected);
      req.off('aborted', markDisconnected);
      const remaining = (activeRequestsByIp.get(clientKey) ?? 1) - 1;
      if (remaining <= 0) {
        activeRequestsByIp.delete(clientKey);
      } else {
        activeRequestsByIp.set(clientKey, remaining);
      }
    }
  };
}

/**
 * Builds and configures the Express proxy application for Vertex AI streaming chat.
 *
 * Environment variable fallbacks (used when the matching option in {@link CreateAppOptions} is omitted):
 * - `ALLOWED_MODELS` — comma-separated model allowlist (default: `AVAILABLE_MODELS`)
 * - `FALLBACK_MODEL` — fallback model on 429 exhaustion (default: `FALLBACK_MODEL`; ignored unless in `allowedModels`)
 * - `RATE_LIMIT_RPM` — max `/api/chat` requests per window per IP (default: `20`)
 * - `TRUST_PROXY_HOPS` — trusted reverse-proxy hop count `0..10` (default: `1`; `0` disables `trust proxy`)
 * - `UPSTREAM_TIMEOUT_MS` — per-request upstream timeout in ms (default: `90_000`)
 * - `MAX_CONCURRENT_PER_IP` — max concurrent in-flight `/api/chat` streams per IP (default: `2`)
 * - `MAX_OUTPUT_CHARS` — max streamed output characters per request (default: `200_000`)
 * - `NODE_ENV` — serves static SPA assets when `'production'`
 *
 * Option-only fields (no env-var fallback): `rateLimitWindowMs` (`60_000`),
 * `maxRetryAttempts` (`3`), `baseRetryDelayMs` (`500`), and `distDir` (`../dist`).
 */
export function createApp(options: CreateAppOptions): Express {
  const { aiClient } = options;
  const allowedModelsList = resolveAllowedModels(options.allowedModels);
  const allowedModelSet = new Set(allowedModelsList);

  const explicitFallbackModel = options.fallbackModel ?? process.env.FALLBACK_MODEL;
  const rawFallbackModel = (explicitFallbackModel ?? FALLBACK_MODEL).trim();
  const effectiveFallbackModel =
    rawFallbackModel && allowedModelSet.has(rawFallbackModel) ? rawFallbackModel : null;

  if (explicitFallbackModel !== undefined && rawFallbackModel !== '' && !effectiveFallbackModel) {
    console.warn(
      `[server] Configured fallbackModel "${rawFallbackModel}" is not in allowedModels; fallback disabled.`,
    );
  }

  const rateLimitMax = resolvePositiveInt(options.rateLimitMax, process.env.RATE_LIMIT_RPM, 20);
  const rateLimitWindowMs = resolvePositiveInt(options.rateLimitWindowMs, undefined, 60_000);
  const maxRetryAttempts = resolvePositiveInt(options.maxRetryAttempts, undefined, 3);
  const baseRetryDelayMs =
    typeof options.baseRetryDelayMs === 'number' && Number.isFinite(options.baseRetryDelayMs) && options.baseRetryDelayMs >= 0
      ? options.baseRetryDelayMs
      : 500;
  const trustProxyHops = resolveTrustProxyHops(options.trustProxyHops, process.env.TRUST_PROXY_HOPS, 1);
  const upstreamTimeoutMs = resolvePositiveInt(options.upstreamTimeoutMs, process.env.UPSTREAM_TIMEOUT_MS, 90_000);
  const maxConcurrentPerIp = resolvePositiveInt(options.maxConcurrentPerIp, process.env.MAX_CONCURRENT_PER_IP, 2);
  const maxOutputChars = resolvePositiveInt(options.maxOutputChars, process.env.MAX_OUTPUT_CHARS, 200_000);
  const isProduction = options.isProduction ?? process.env.NODE_ENV === 'production';
  const distDir = options.distDir ?? path.resolve(__dirname, '../dist');

  const app = express();
  app.disable('x-powered-by');
  // Trust configured proxy hops (default 1 for Cloud Run) for accurate client IP rate limiting.
  // Multi-instance Cloud Run deployments behind an External Cloud Load Balancer should pair this
  // with TRUST_PROXY_HOPS=2 and Cloud Armor for cross-instance rate limiting.
  app.set('trust proxy', trustProxyHops === 0 ? false : trustProxyHops);

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          scriptSrcAttr: ["'none'"],
          // TODO(security): react-syntax-highlighter applies inline styles for syntax token colors
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:'],
          fontSrc: ["'self'"],
          connectSrc: ["'self'"],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
        },
      },
      frameguard: { action: 'deny' },
      referrerPolicy: { policy: 'no-referrer' },
    }),
  );

  app.use((_req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  app.use(express.json({ limit: '512kb' }));

  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (typeof err === 'object' && err !== null) {
      const bodyErr = err as { type?: string; status?: number; statusCode?: number };
      if (bodyErr.type === 'entity.too.large' || bodyErr.status === 413 || bodyErr.statusCode === 413) {
        res.status(413).json({ error: 'Request payload is too large.' });
        return;
      }
      if (bodyErr.type === 'entity.parse.failed' || (err instanceof SyntaxError && bodyErr.status === 400)) {
        res.status(400).json({ error: 'Invalid JSON payload.' });
        return;
      }
    }
    next(err);
  });

  const chatRateLimiter = rateLimit({
    windowMs: rateLimitWindowMs,
    max: rateLimitMax,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many requests. Please wait and try again.' },
  });

  const configRateLimiter = rateLimit({
    windowMs: rateLimitWindowMs,
    max: Math.max(rateLimitMax * 5, 100),
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many requests. Please wait and try again.' },
  });

  const chatHandler = createChatHandler({
    aiClient,
    allowedModelSet,
    effectiveFallbackModel,
    maxRetryAttempts,
    baseRetryDelayMs,
    upstreamTimeoutMs,
    maxConcurrentPerIp,
    maxOutputChars,
  });

  app.get('/healthz', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({ status: 'ok' });
  });
  app.all('/healthz', (_req, res) => {
    res.setHeader('Allow', 'GET, HEAD');
    res.setHeader('Cache-Control', 'no-store');
    res.status(405).json({ error: 'Method Not Allowed' });
  });

  // TODO(security): Public demo endpoint; protect behind Cloud IAP or OAuth2/OIDC if deployed for private/internal use.
  app.get('/api/config', configRateLimiter, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      models: allowedModelsList,
      defaultModel: allowedModelsList[0],
      fallbackModel: effectiveFallbackModel,
    });
  });
  app.all('/api/config', (_req, res) => {
    res.setHeader('Allow', 'GET, HEAD');
    res.setHeader('Cache-Control', 'no-store');
    res.status(405).json({ error: 'Method Not Allowed' });
  });

  // TODO(security): Public demo endpoint; protect behind Cloud IAP or OAuth2/OIDC if deployed for private/internal use.
  app.post('/api/chat', chatRateLimiter, chatHandler);
  app.all('/api/chat', (_req, res) => {
    res.setHeader('Allow', 'POST');
    res.setHeader('Cache-Control', 'no-store');
    res.status(405).json({ error: 'Method Not Allowed' });
  });

  app.use('/api', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'TRACE' || req.method === 'TRACK') {
      res.setHeader('Allow', 'GET, HEAD, POST');
      res.status(405).json({ error: 'Method Not Allowed' });
      return;
    }
    res.status(404).json({ error: 'Not found' });
  });

  if (isProduction) {
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.use((req, res, next) => {
    if (!ALLOWED_HTTP_METHODS.has(req.method)) {
      res.setHeader('Allow', 'GET, HEAD');
      res.status(405).json({ error: 'Method Not Allowed' });
      return;
    }
    next();
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[server] unhandled error:', err);
    if (res.headersSent) {
      res.end();
      return;
    }
    res.status(500).json({ error: 'Internal server error.' });
  });

  return app;
}
