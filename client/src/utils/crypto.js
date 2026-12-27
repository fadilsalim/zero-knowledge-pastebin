// Zero-knowledge client-side encryption helpers built solely on the native Web Crypto API.

const AES_ALGORITHM = 'AES-GCM';
const AES_KEY_LENGTH = 256;
const AES_KEY_BYTE_LENGTH = 32;
const IV_BYTE_LENGTH = 12; // 96-bit nonce recommended for AES-GCM
const SALT_BYTE_LENGTH = 16; // 128-bit salt for PBKDF2
export const PBKDF2_ITERATIONS = 100_000;
const PBKDF2_HASH = 'SHA-256';
const BASE64_CHUNK_SIZE = 0x8000; // 32 KB chunks avoid call-stack limits on large pastes

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function getSubtleCrypto() {
  const webCrypto = globalThis.crypto;
  if (!webCrypto?.subtle || !webCrypto?.getRandomValues) {
    throw new Error('Web Crypto API is not available in this environment.');
  }
  return webCrypto;
}

// Convert binary bytes to standard Base64 in chunks so large payloads never overflow the stack.
function bytesToBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += BASE64_CHUNK_SIZE) {
    const chunk = bytes.subarray(i, i + BASE64_CHUNK_SIZE);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

// Decode standard Base64 into a Uint8Array.
function base64ToBytes(base64) {
  let binary;
  try {
    binary = atob(base64);
  } catch {
    throw new Error('Invalid Base64 input.');
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

// Encode bytes as URL-safe Base64URL without padding (safe inside a URL #fragment).
function bytesToBase64Url(bytes) {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

// Decode unpadded Base64URL back into raw bytes.
function base64UrlToBytes(base64Url) {
  if (typeof base64Url !== 'string' || base64Url.length === 0) {
    throw new Error('Invalid Base64URL key.');
  }
  const remainder = base64Url.length % 4;
  if (remainder === 1) {
    throw new Error('Invalid Base64URL key length.');
  }
  const padded = base64Url
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(base64Url.length + ((4 - remainder) % 4), '=');
  return base64ToBytes(padded);
}

// Derive a non-extractable 256-bit AES-GCM key from a password and salt using PBKDF2-SHA256.
async function derivePasswordKey(password, salt, usages) {
  const { subtle } = getSubtleCrypto();

  // Import the UTF-8 password bytes as a PBKDF2 base key.
  const baseKey = await subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  // Stretch the password into a 256-bit AES-GCM key.
  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations: PBKDF2_ITERATIONS,
      hash: PBKDF2_HASH,
    },
    baseKey,
    { name: AES_ALGORITHM, length: AES_KEY_LENGTH },
    false,
    usages
  );
}

/**
 * Standard mode: encrypt UTF-8 plaintext with a random 256-bit AES-GCM key and 12-byte IV.
 * Returns { ciphertext, iv, key } where key is Base64URL-encoded for safe placement in URL #fragments.
 */
export async function encrypt(plaintext) {
  if (typeof plaintext !== 'string') {
    throw new Error('Plaintext must be a string.');
  }

  const webCrypto = getSubtleCrypto();

  // 1. Generate a fresh extractable 256-bit AES-GCM key.
  const key = await webCrypto.subtle.generateKey(
    { name: AES_ALGORITHM, length: AES_KEY_LENGTH },
    true,
    ['encrypt', 'decrypt']
  );

  // 2. Generate a fresh 12-byte random IV.
  const iv = webCrypto.getRandomValues(new Uint8Array(IV_BYTE_LENGTH));

  // 3. Encrypt the UTF-8 encoded plaintext (AES-GCM appends the 128-bit authentication tag).
  const encryptedBuffer = await webCrypto.subtle.encrypt(
    { name: AES_ALGORITHM, iv },
    key,
    encoder.encode(plaintext)
  );

  // 4. Export the raw key bytes as Base64URL for the client-only URL fragment.
  const rawKeyBuffer = await webCrypto.subtle.exportKey('raw', key);

  return {
    ciphertext: bytesToBase64(new Uint8Array(encryptedBuffer)),
    iv: bytesToBase64(iv),
    key: bytesToBase64Url(new Uint8Array(rawKeyBuffer)),
  };
}

/**
 * Standard mode: decrypt Base64 ciphertext using the Base64 IV and Base64URL key.
 */
export async function decrypt(ciphertextB64, ivB64, keyBase64Url) {
  if (
    typeof ciphertextB64 !== 'string' ||
    ciphertextB64.length === 0 ||
    typeof ivB64 !== 'string' ||
    ivB64.length === 0 ||
    typeof keyBase64Url !== 'string' ||
    keyBase64Url.length === 0
  ) {
    throw new Error('Ciphertext, IV, and key must be non-empty strings.');
  }

  const { subtle } = getSubtleCrypto();

  // 1. Decode key, IV, and ciphertext back to bytes and check expected lengths.
  const keyBytes = base64UrlToBytes(keyBase64Url);
  if (keyBytes.length !== AES_KEY_BYTE_LENGTH) {
    throw new Error('Decryption failed: invalid key or corrupted ciphertext.');
  }
  const iv = base64ToBytes(ivB64);
  if (iv.length !== IV_BYTE_LENGTH) {
    throw new Error('Decryption failed: invalid key or corrupted ciphertext.');
  }
  const ciphertextBytes = base64ToBytes(ciphertextB64);

  // 2. Import the raw key as a non-extractable AES-GCM decryption key.
  const key = await subtle.importKey(
    'raw',
    keyBytes,
    { name: AES_ALGORITHM },
    false,
    ['decrypt']
  );

  // 3. Decrypt and authenticate; AES-GCM throws if the key, IV, or ciphertext was altered.
  try {
    const decryptedBuffer = await subtle.decrypt(
      { name: AES_ALGORITHM, iv },
      key,
      ciphertextBytes
    );
    return decoder.decode(decryptedBuffer);
  } catch {
    throw new Error('Decryption failed: invalid key or corrupted ciphertext.');
  }
}

/**
 * Password mode: derive a 256-bit AES-GCM key via PBKDF2-SHA256 (100,000 iterations)
 * with a random 16-byte salt and 12-byte IV, then encrypt UTF-8 plaintext.
 * Returns { ciphertext, iv, salt } encoded as Base64.
 */
export async function encryptWithPassword(plaintext, password) {
  if (typeof plaintext !== 'string') {
    throw new Error('Plaintext must be a string.');
  }
  if (typeof password !== 'string' || password.length === 0) {
    throw new Error('Password must be a non-empty string.');
  }

  const webCrypto = getSubtleCrypto();

  // 1. Generate a fresh 16-byte salt and 12-byte IV.
  const salt = webCrypto.getRandomValues(new Uint8Array(SALT_BYTE_LENGTH));
  const iv = webCrypto.getRandomValues(new Uint8Array(IV_BYTE_LENGTH));

  // 2. Derive the AES-GCM encryption key from the password and salt.
  const key = await derivePasswordKey(password, salt, ['encrypt']);

  // 3. Encrypt the UTF-8 plaintext.
  const encryptedBuffer = await webCrypto.subtle.encrypt(
    { name: AES_ALGORITHM, iv },
    key,
    encoder.encode(plaintext)
  );

  return {
    ciphertext: bytesToBase64(new Uint8Array(encryptedBuffer)),
    iv: bytesToBase64(iv),
    salt: bytesToBase64(salt),
  };
}

/**
 * Password mode: re-derive the AES-GCM key from salt + password and decrypt Base64 ciphertext.
 * Throws a clean error if the password is incorrect or the ciphertext/IV/salt was tampered with.
 */
export async function decryptWithPassword(ciphertextB64, ivB64, saltB64, password) {
  if (
    typeof ciphertextB64 !== 'string' ||
    ciphertextB64.length === 0 ||
    typeof ivB64 !== 'string' ||
    ivB64.length === 0 ||
    typeof saltB64 !== 'string' ||
    saltB64.length === 0
  ) {
    throw new Error('Ciphertext, IV, and salt must be non-empty strings.');
  }
  if (typeof password !== 'string' || password.length === 0) {
    throw new Error('Password must be a non-empty string.');
  }

  const { subtle } = getSubtleCrypto();

  // 1. Decode salt, IV, and ciphertext back to bytes and check expected lengths.
  const salt = base64ToBytes(saltB64);
  if (salt.length !== SALT_BYTE_LENGTH) {
    throw new Error('Decryption failed: incorrect password or corrupted ciphertext.');
  }
  const iv = base64ToBytes(ivB64);
  if (iv.length !== IV_BYTE_LENGTH) {
    throw new Error('Decryption failed: incorrect password or corrupted ciphertext.');
  }
  const ciphertextBytes = base64ToBytes(ciphertextB64);

  // 2. Re-derive the AES-GCM key from the provided password and stored salt.
  const key = await derivePasswordKey(password, salt, ['decrypt']);

  // 3. Decrypt and authenticate; throw a clean user-facing error on any mismatch.
  try {
    const decryptedBuffer = await subtle.decrypt(
      { name: AES_ALGORITHM, iv },
      key,
      ciphertextBytes
    );
    return decoder.decode(decryptedBuffer);
  } catch {
    throw new Error('Decryption failed: incorrect password or corrupted ciphertext.');
  }
}
