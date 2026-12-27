import crypto from 'node:crypto';
import mongoose from 'mongoose';

export function generateShortId() {
  return crypto.randomBytes(6).toString('base64url');
}

export const pasteSchema = new mongoose.Schema(
  {
    shortId: {
      type: String,
      required: true,
      unique: true,
      default: generateShortId,
    },
    ciphertext: {
      type: String,
      required: true,
    },
    iv: {
      type: String,
      required: true,
    },
    salt: {
      type: String,
      default: null,
    },
    isPasswordProtected: {
      type: Boolean,
      default: false,
    },
    burnAfterReading: {
      type: Boolean,
      default: false,
    },
    language: {
      type: String,
      default: 'plaintext',
      trim: true,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
  }
);

pasteSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const Paste = mongoose.models.Paste || mongoose.model('Paste', pasteSchema);

export default Paste;
