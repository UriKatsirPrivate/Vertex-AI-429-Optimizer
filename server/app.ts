import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import path from 'path';
import { fileURLToPath } from 'url';
import { z } from 'zod';

import { AVAILABLE_MODELS, FALLBACK_MODEL, systemInstruction } from '../src/lib/constants';
import type { ChatContent, ChatStreamEvent } from '../src/types';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const ALLOWED_HTTP_METHODS = new Set(['GET', 'HEAD', 'POST']);
const MAX_TEXT_CHARS = 100_000;
const MAX_HISTORY_TURNS = 40;
const MAX_PARTS_PER_TURN = 4;
const MAX_TOTAL_CHARS = 300_000;
const MAX_RETRY_DELAY_MS = 10_000;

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

export interface CreateAppOptions {
  aiClient: AIClientLike;
  allowedModels?: string[];
  fallbackModel?: string;
  rateLimitMax?: number;
  rateLimitWindowMs?: number;
  maxRetryAttempts?: number;
  baseRetryDelayMs?: number;
  isProduction?: boolean;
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

const chatRequestSchema = z
  .object({
    model: z.string().trim().min(1),
    message: z.string().trim().min(1).max(MAX_TEXT_CHARS),
    history: z.array(chatTurnSchema).max(MAX_HISTORY_TURNS).default([]),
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

export function isRateLimitError(err: unknown): boolean {
  if (typeof err === 'string') {
    return /429|RESOURCE_EXHAUSTED/i.test(err);
  }
  if (typeof err !== 'object' || err === null) {
    return false;
  }
  const record = err as Record<string, unknown>;
  if (record.status === 429 || record.code === 429 || record.statusCode === 429) {
    return true;
  }
  if (typeof record.status === 'string' && /429|RESOURCE_EXHAUSTED/i.test(record.status)) {
    return true;
  }
  if (typeof record.message === 'string' && /429|RESOURCE_EXHAUSTED/i.test(record.message)) {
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

function computeTotalChars(message: string, history: ChatContent[]): number {
  let total = message.length;
  for (const turn of history) {
    for (const part of turn.parts) {
      total += part.text.length;
    }
  }
  return total;
}

export function createApp(options: CreateAppOptions): Express {
  const { aiClient } = options;
  const allowedModelsList = resolveAllowedModels(options.allowedModels);
  const allowedModelSet = new Set(allowedModelsList);
  const fallbackModel = (options.fallbackModel ?? process.env.FALLBACK_MODEL ?? FALLBACK_MODEL).trim();
  const rateLimitMax = resolvePositiveInt(options.rateLimitMax, process.env.RATE_LIMIT_RPM, 20);
  const rateLimitWindowMs = resolvePositiveInt(options.rateLimitWindowMs, undefined, 60_000);
  const maxRetryAttempts = resolvePositiveInt(options.maxRetryAttempts, undefined, 3);
  const baseRetryDelayMs =
    typeof options.baseRetryDelayMs === 'number' && Number.isFinite(options.baseRetryDelayMs) && options.baseRetryDelayMs >= 0
      ? options.baseRetryDelayMs
      : 500;
  const isProduction = options.isProduction ?? process.env.NODE_ENV === 'production';
  const distDir = options.distDir ?? path.resolve(__dirname, '../dist');

  const app = express();
  app.disable('x-powered-by');
  // Trust the first proxy hop (Cloud Run / Google Cloud Load Balancer) for accurate client IP rate limiting.
  app.set('trust proxy', 1);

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

  app.use((req, res, next) => {
    if (!ALLOWED_HTTP_METHODS.has(req.method)) {
      res.setHeader('Allow', 'GET, HEAD, POST');
      res.status(405).json({ error: 'Method Not Allowed' });
      return;
    }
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

  app.get('/healthz', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({ status: 'ok' });
  });

  // TODO(security): Public demo endpoint; protect behind Cloud IAP or OAuth2/OIDC if deployed for private/internal use.
  app.get('/api/config', configRateLimiter, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      models: allowedModelsList,
      defaultModel: allowedModelsList[0],
    });
  });

  // TODO(security): Public demo endpoint; protect behind Cloud IAP or OAuth2/OIDC if deployed for private/internal use.
  app.post('/api/chat', chatRateLimiter, async (req, res) => {
    const parsed = chatRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid request payload.' });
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

    let clientDisconnected = false;
    const abortController = new AbortController();
    const markDisconnected = () => {
      if (!res.writableEnded) {
        clientDisconnected = true;
        abortController.abort();
      }
    };
    res.on('close', markDisconnected);
    req.on('aborted', markDisconnected);

    const modelsToTry: string[] = [model];
    if (fallbackModel && fallbackModel !== model && allowedModelSet.has(fallbackModel)) {
      modelsToTry.push(fallbackModel);
    }

    let stream: AsyncIterable<StreamChunk> | null = null;
    let activeModel = model;
    let fallbackUsed = false;
    let lastError: unknown = null;

    for (let modelIndex = 0; modelIndex < modelsToTry.length; modelIndex++) {
      const candidateModel = modelsToTry[modelIndex];

      for (let attempt = 0; attempt < maxRetryAttempts; attempt++) {
        if (clientDisconnected) {
          return;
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
          stream = await chat.sendMessageStream({ message: sanitizedMessage });
          activeModel = candidateModel;
          fallbackUsed = modelIndex > 0;
          lastError = null;
          break;
        } catch (err) {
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

      if (stream || clientDisconnected) {
        break;
      }
      if (!isRateLimitError(lastError)) {
        break;
      }
    }

    if (clientDisconnected) {
      return;
    }

    if (!stream) {
      console.error('[api/chat] error:', lastError);
      if (isRateLimitError(lastError)) {
        res.status(429).json({ error: 'Vertex AI rate limit exceeded. Please try again shortly.' });
      } else {
        res.status(502).json({ error: 'Failed to generate response from Vertex AI.' });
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

    try {
      for await (const chunk of stream) {
        if (clientDisconnected) {
          break;
        }
        if (chunk.text) {
          writeEvent({ type: 'chunk', text: chunk.text });
        }
      }
      if (!clientDisconnected && !res.writableEnded) {
        writeEvent({ type: 'done' });
        res.end();
      }
    } catch (streamErr) {
      console.error('[api/chat] error:', streamErr);
      const safeMessage = isRateLimitError(streamErr)
        ? 'Vertex AI rate limit exceeded. Please try again shortly.'
        : 'Failed to generate response from Vertex AI.';
      if (!clientDisconnected && !res.writableEnded) {
        writeEvent({ type: 'error', error: safeMessage });
        res.end();
      }
    }
  });

  app.use('/api', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(404).json({ error: 'Not found' });
  });

  if (isProduction) {
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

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
