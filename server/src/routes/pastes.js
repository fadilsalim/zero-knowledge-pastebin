import express from 'express';
import Paste, { generateShortId } from '../models/Paste.js';

const DEFAULT_TTL_SECONDS = 24 * 60 * 60; // 24 hours
const MAX_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days
const MAX_LANGUAGE_LENGTH = 50;
const MAX_ID_RETRIES = 5;

const FORBIDDEN_FIELDS = [
  'plaintext',
  'content',
  'text',
  'key',
  'encryptionKey',
  'password',
  'passphrase',
];

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.length > 0;
}

export function createPastesRouter(PasteModel = Paste) {
  const router = express.Router();

  router.post('/', async (req, res, next) => {
    try {
      if (!isPlainObject(req.body)) {
        return res.status(400).json({ error: 'Request body must be a JSON object.' });
      }

      const forbiddenPresent = FORBIDDEN_FIELDS.find(
        (field) => Object.prototype.hasOwnProperty.call(req.body, field) && req.body[field] != null
      );
      if (forbiddenPresent) {
        return res.status(400).json({
          error: 'Zero-knowledge violation: server does not accept plaintext, keys, or passwords.',
        });
      }

      const { ciphertext, iv } = req.body;
      if (!isNonEmptyString(ciphertext)) {
        return res.status(400).json({ error: 'ciphertext must be a non-empty string.' });
      }
      if (!isNonEmptyString(iv)) {
        return res.status(400).json({ error: 'iv must be a non-empty string.' });
      }

      const isPasswordProtected = Boolean(req.body.isPasswordProtected);
      const burnAfterReading = Boolean(req.body.burnAfterReading);

      let salt = null;
      if (isPasswordProtected) {
        if (!isNonEmptyString(req.body.salt)) {
          return res.status(400).json({
            error: 'salt must be a non-empty string when isPasswordProtected is true.',
          });
        }
        salt = req.body.salt;
      } else if (isNonEmptyString(req.body.salt)) {
        salt = req.body.salt;
      }

      let language = 'plaintext';
      if (req.body.language !== undefined) {
        if (typeof req.body.language !== 'string') {
          return res.status(400).json({ error: 'language must be a string.' });
        }
        const trimmed = req.body.language.trim();
        if (trimmed.length > MAX_LANGUAGE_LENGTH) {
          return res.status(400).json({
            error: `language must be at most ${MAX_LANGUAGE_LENGTH} characters.`,
          });
        }
        language = trimmed.length > 0 ? trimmed : 'plaintext';
      }

      const nowMs = Date.now();
      const maxExpiresMs = nowMs + MAX_TTL_SECONDS * 1000;
      let expiresAt;

      if (req.body.expiresAt !== undefined) {
        const parsed = new Date(req.body.expiresAt);
        if (Number.isNaN(parsed.getTime())) {
          return res.status(400).json({ error: 'expiresAt must be a valid date.' });
        }
        if (parsed.getTime() <= nowMs) {
          return res.status(400).json({ error: 'expiresAt must be in the future.' });
        }
        if (parsed.getTime() > maxExpiresMs) {
          return res.status(400).json({ error: 'expiresAt cannot exceed 30 days from now.' });
        }
        expiresAt = parsed;
      } else if (req.body.expiresIn !== undefined) {
        if (
          typeof req.body.expiresIn !== 'number' ||
          !Number.isFinite(req.body.expiresIn) ||
          req.body.expiresIn <= 0 ||
          req.body.expiresIn > MAX_TTL_SECONDS
        ) {
          return res.status(400).json({
            error: `expiresIn must be a positive number up to ${MAX_TTL_SECONDS} seconds.`,
          });
        }
        expiresAt = new Date(nowMs + req.body.expiresIn * 1000);
      } else {
        expiresAt = new Date(nowMs + DEFAULT_TTL_SECONDS * 1000);
      }

      let paste;
      let lastError;
      for (let attempt = 0; attempt < MAX_ID_RETRIES; attempt += 1) {
        try {
          paste = await PasteModel.create({
            shortId: generateShortId(),
            ciphertext,
            iv,
            salt,
            isPasswordProtected,
            burnAfterReading,
            language,
            expiresAt,
          });
          break;
        } catch (err) {
          if (err?.code === 11000) {
            lastError = err;
            continue;
          }
          throw err;
        }
      }

      if (!paste) {
        throw lastError || new Error('Failed to generate a unique paste ID.');
      }

      return res.status(201).json({
        id: paste.shortId,
        expiresAt: paste.expiresAt,
      });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/:id', async (req, res, next) => {
    try {
      const { id } = req.params;
      res.set('Cache-Control', 'no-store');

      const now = new Date();
      let paste = await PasteModel.findOneAndDelete({
        shortId: id,
        burnAfterReading: true,
        expiresAt: { $gt: now },
      });

      if (!paste) {
        paste = await PasteModel.findOne({
          shortId: id,
          burnAfterReading: false,
          expiresAt: { $gt: now },
        });
      }

      if (!paste) {
        return res.status(404).json({ error: 'Paste not found or has expired.' });
      }

      return res.status(200).json({
        id: paste.shortId,
        ciphertext: paste.ciphertext,
        iv: paste.iv,
        salt: paste.salt,
        isPasswordProtected: paste.isPasswordProtected,
        burnAfterReading: paste.burnAfterReading,
        language: paste.language,
        expiresAt: paste.expiresAt,
        createdAt: paste.createdAt,
      });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

export default createPastesRouter;
