import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  decrypt,
  decryptWithPassword,
  encrypt,
  encryptWithPassword,
} from '../src/utils/crypto.js';

function flipOneByte(base64, index = 0) {
  const bytes = Buffer.from(base64, 'base64');
  bytes[index] ^= 0xff;
  return bytes.toString('base64');
}

describe('Standard mode (random 256-bit AES-GCM key)', () => {
  it('round-trips ASCII, multi-line code, empty string, and Unicode/emoji', async () => {
    const samples = [
      'hello zero-knowledge world',
      'const secret = () => {\n  return "line 2\\nline 3";\n};',
      '',
      'Confidential: 日本語, العربية, café, 🔒🗝️🚀',
    ];

    for (const text of samples) {
      const { ciphertext, iv, key } = await encrypt(text);
      assert.match(key, /^[A-Za-z0-9_-]{43}$/);
      assert.equal(Buffer.from(iv, 'base64').length, 12);
      assert.equal(await decrypt(ciphertext, iv, key), text);
    }
  });

  it('produces unique keys, IVs, and ciphertexts for identical plaintexts', async () => {
    const first = await encrypt('same secret text');
    const second = await encrypt('same secret text');

    assert.notEqual(first.key, second.key);
    assert.notEqual(first.iv, second.iv);
    assert.notEqual(first.ciphertext, second.ciphertext);
  });

  it('round-trips large payloads (150 KB) cleanly', async () => {
    const large = 'A'.repeat(150 * 1024);
    const { ciphertext, iv, key } = await encrypt(large);
    assert.equal(await decrypt(ciphertext, iv, key), large);
  });

  it('fails cleanly with a wrong key, tampered ciphertext, or tampered IV', async () => {
    const { ciphertext, iv, key } = await encrypt('integrity check');
    const other = await encrypt('other secret');

    await assert.rejects(
      () => decrypt(ciphertext, iv, other.key),
      /Decryption failed: invalid key or corrupted ciphertext\./
    );

    const tamperedCipher = flipOneByte(ciphertext, 0);
    await assert.rejects(
      () => decrypt(tamperedCipher, iv, key),
      /Decryption failed: invalid key or corrupted ciphertext\./
    );

    const tamperedIv = flipOneByte(iv, 0);
    await assert.rejects(
      () => decrypt(ciphertext, tamperedIv, key),
      /Decryption failed: invalid key or corrupted ciphertext\./
    );
  });
});

describe('Password mode (PBKDF2-SHA256 100,000 iterations + AES-GCM)', () => {
  it('round-trips ASCII and Unicode plaintext with 16-byte salt and 12-byte IV', async () => {
    const samples = ['password protected secret', 'Secret 🔐 — café 日本語'];
    const password = 'correct horse battery staple';

    for (const text of samples) {
      const { ciphertext, iv, salt } = await encryptWithPassword(text, password);
      assert.equal(Buffer.from(salt, 'base64').length, 16);
      assert.equal(Buffer.from(iv, 'base64').length, 12);
      assert.equal(await decryptWithPassword(ciphertext, iv, salt, password), text);
    }
  });

  it('produces unique salts, IVs, and ciphertexts for identical input', async () => {
    const first = await encryptWithPassword('repeat me', 'same-password');
    const second = await encryptWithPassword('repeat me', 'same-password');

    assert.notEqual(first.salt, second.salt);
    assert.notEqual(first.iv, second.iv);
    assert.notEqual(first.ciphertext, second.ciphertext);
  });

  it('throws a clean error on wrong password, tampered ciphertext, tampered salt, or tampered IV', async () => {
    const { ciphertext, iv, salt } = await encryptWithPassword('top secret', 'my-strong-password');

    await assert.rejects(
      () => decryptWithPassword(ciphertext, iv, salt, 'wrong-password'),
      /incorrect password/i
    );

    const tamperedCipher = flipOneByte(ciphertext, 0);
    await assert.rejects(
      () => decryptWithPassword(tamperedCipher, iv, salt, 'my-strong-password'),
      /Decryption failed: incorrect password or corrupted ciphertext\./
    );

    const tamperedSalt = flipOneByte(salt, 0);
    await assert.rejects(
      () => decryptWithPassword(ciphertext, iv, tamperedSalt, 'my-strong-password'),
      /Decryption failed: incorrect password or corrupted ciphertext\./
    );

    const tamperedIv = flipOneByte(iv, 0);
    await assert.rejects(
      () => decryptWithPassword(ciphertext, tamperedIv, salt, 'my-strong-password'),
      /Decryption failed: incorrect password or corrupted ciphertext\./
    );
  });

  it('rejects empty passwords', async () => {
    await assert.rejects(
      () => encryptWithPassword('secret', ''),
      /Password must be a non-empty string\./
    );
    await assert.rejects(
      () => decryptWithPassword('YWJj', 'AAAAAAAAAAAAAAAA', 'AAAAAAAAAAAAAAAAAAAAAA==', ''),
      /Password must be a non-empty string\./
    );
  });
});
