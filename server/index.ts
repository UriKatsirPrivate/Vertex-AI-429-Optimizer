import 'dotenv/config';
import { GoogleGenAI } from '@google/genai';

import { createApp } from './app';

const PROJECT = process.env.GOOGLE_CLOUD_PROJECT;
const LOCATION = process.env.GOOGLE_CLOUD_LOCATION || 'global';

if (!PROJECT) {
  throw new Error('GOOGLE_CLOUD_PROJECT is required. Set it in your .env file.');
}

// Vertex AI mode uses Application Default Credentials (gcloud ADC locally,
// the attached service account on Cloud Run) -- no API key is ever handled.
const ai = new GoogleGenAI({ vertexai: true, project: PROJECT, location: LOCATION });

const app = createApp({ aiClient: ai });

const port = Number(process.env.PORT) || 8080;
const server = app.listen(port, () => {
  console.log(`Vertex AI proxy server listening on port ${port}`);
});

// Keep-alive timeout slightly above Google Cloud Load Balancer's 60s default to prevent 502 races.
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;

let isShuttingDown = false;
const shutdown = (signal: NodeJS.Signals) => {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;
  console.log(`Received ${signal}. Shutting down gracefully...`);

  const forceExitTimer = setTimeout(() => {
    console.error('Graceful shutdown timed out after 10s; forcing exit.');
    process.exit(1);
  }, 10_000);
  forceExitTimer.unref();

  server.close((err) => {
    clearTimeout(forceExitTimer);
    if (err) {
      console.error('Error while closing HTTP server:', err);
      process.exit(1);
    }
    process.exit(0);
  });
  server.closeIdleConnections?.();
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
