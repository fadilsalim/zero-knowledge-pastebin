const API_URL = (import.meta.env.VITE_API_URL || 'http://localhost:5000').replace(/\/+$/, '');

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function parseJsonSafe(res) {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

/**
 * Store only the encrypted payload and metadata on the server.
 * Plaintext, encryption keys, and passwords are never sent.
 */
export async function createPaste({
  ciphertext,
  iv,
  salt,
  isPasswordProtected,
  burnAfterReading,
  language,
  expiresAt,
}) {
  const res = await fetch(`${API_URL}/api/pastes`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ciphertext,
      iv,
      salt,
      isPasswordProtected,
      burnAfterReading,
      language,
      expiresAt,
    }),
  });

  const data = await parseJsonSafe(res);
  if (!res.ok) {
    throw new ApiError(data?.error || 'Failed to create paste.', res.status);
  }

  return { id: data.id, expiresAt: data.expiresAt };
}

// Short-lived request cache so React 19 StrictMode's dev double-mount shares a single fetch
// and never burns a "Burn After Reading" paste on the second render.
const pasteRequestCache = new Map();

export function clearPasteCache(id) {
  pasteRequestCache.delete(id);
}

export function fetchPasteOnce(id) {
  if (pasteRequestCache.has(id)) {
    return pasteRequestCache.get(id);
  }

  const promise = (async () => {
    const res = await fetch(`${API_URL}/api/pastes/${encodeURIComponent(id)}`, {
      cache: 'no-store',
    });
    const data = await parseJsonSafe(res);
    if (!res.ok) {
      throw new ApiError(data?.error || 'Paste not found or has expired.', res.status);
    }
    return data;
  })();

  pasteRequestCache.set(id, promise);

  promise
    .catch(() => {})
    .finally(() => {
      setTimeout(() => {
        if (pasteRequestCache.get(id) === promise) {
          pasteRequestCache.delete(id);
        }
      }, 5000);
    });

  return promise;
}
