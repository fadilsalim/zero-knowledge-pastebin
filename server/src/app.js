import cors from 'cors';
import express from 'express';
import mongoose from 'mongoose';
import Paste from './models/Paste.js';
import { createPastesRouter } from './routes/pastes.js';

const DB_STATES = {
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting',
};

function parseAllowedOrigins(clientUrl) {
  const raw = clientUrl || 'http://localhost:5173';
  return raw
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}

export function createApp({ PasteModel = Paste, clientUrl = process.env.CLIENT_URL } = {}) {
  const app = express();
  const allowedOrigins = parseAllowedOrigins(clientUrl);

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || allowedOrigins.includes('*') || allowedOrigins.includes(origin)) {
          return callback(null, true);
        }
        return callback(null, false);
      },
      methods: ['GET', 'POST', 'OPTIONS'],
      allowedHeaders: ['Content-Type'],
    })
  );

  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    const dbState = DB_STATES[mongoose.connection.readyState] || 'unknown';
    res.status(200).json({
      status: 'ok',
      db: dbState,
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/pastes', createPastesRouter(PasteModel));

  app.use((_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  app.use((err, _req, res, _next) => {
    if (err?.type === 'entity.parse.failed' || (err instanceof SyntaxError && err.status === 400)) {
      return res.status(400).json({ error: 'Invalid JSON payload.' });
    }
    if (process.env.NODE_ENV !== 'test') {
      console.error(err);
    }
    return res.status(500).json({ error: 'Internal server error.' });
  });

  return app;
}

export default createApp;
