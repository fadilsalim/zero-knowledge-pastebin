import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { createPaste } from '../utils/api.js';
import { encrypt, encryptWithPassword } from '../utils/crypto.js';
import { getLanguageLabel, LANGUAGES } from '../utils/highlight.js';

const EXPIRY_OPTIONS = [
  { label: '10 mins', ms: 10 * 60 * 1000 },
  { label: '1 hour', ms: 60 * 60 * 1000 },
  { label: '1 day', ms: 24 * 60 * 60 * 1000 },
];

async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  document.execCommand('copy');
  document.body.removeChild(textarea);
}

function formatExpiry(isoString) {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return 'Unknown';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function CreatePaste() {
  const [content, setContent] = useState('');
  const [language, setLanguage] = useState('plaintext');
  const [expiryMs, setExpiryMs] = useState(EXPIRY_OPTIONS[1].ms); // Default: 1 hour
  const [burnAfterReading, setBurnAfterReading] = useState(false);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const [copied, setCopied] = useState(false);

  const stats = useMemo(() => {
    const lines = content.length === 0 ? 0 : content.split('\n').length;
    return { lines, chars: content.length };
  }, [content]);

  function handleEditorKeyDown(event) {
    if (event.key === 'Tab') {
      event.preventDefault();
      const target = event.currentTarget;
      const start = target.selectionStart;
      const end = target.selectionEnd;
      const next = `${content.slice(0, start)}  ${content.slice(end)}`;
      setContent(next);
      requestAnimationFrame(() => {
        target.selectionStart = start + 2;
        target.selectionEnd = start + 2;
      });
    }
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setError('');

    if (content.trim().length === 0) {
      setError('Please enter some text or code before creating a paste.');
      return;
    }

    setIsSubmitting(true);
    try {
      const expiresAt = new Date(Date.now() + expiryMs).toISOString();
      const usePassword = password.length > 0;

      let encrypted;
      let isPasswordProtected = false;
      let salt = null;

      if (usePassword) {
        encrypted = await encryptWithPassword(content, password);
        isPasswordProtected = true;
        salt = encrypted.salt;
      } else {
        encrypted = await encrypt(content);
      }

      const created = await createPaste({
        ciphertext: encrypted.ciphertext,
        iv: encrypted.iv,
        salt,
        isPasswordProtected,
        burnAfterReading,
        language,
        expiresAt,
      });

      const shareUrl = isPasswordProtected
        ? `${window.location.origin}/p/${created.id}`
        : `${window.location.origin}/p/${created.id}#${encrypted.key}`;

      setResult({
        id: created.id,
        shareUrl,
        expiresAt: created.expiresAt,
        isPasswordProtected,
        burnAfterReading,
        language,
      });
      setCopied(false);
    } catch (err) {
      setError(err?.message || 'Could not encrypt and upload paste. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleCopy() {
    if (!result?.shareUrl) return;
    try {
      await copyText(result.shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('Failed to copy automatically. Please select the link and copy it manually.');
    }
  }

  function handleReset() {
    setResult(null);
    setContent('');
    setPassword('');
    setShowPassword(false);
    setBurnAfterReading(false);
    setError('');
    setCopied(false);
  }

  if (result) {
    return (
      <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 shadow-2xl shadow-black/40 sm:p-8">
          <div className="mb-6 flex items-start gap-4">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
              <svg
                className="h-6 w-6"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M20 6 9 17l-5-5" />
              </svg>
            </div>
            <div>
              <h1 className="text-xl font-semibold text-slate-100 sm:text-2xl">
                Encrypted Paste Created
              </h1>
              <p className="mt-1 text-sm text-slate-400">
                Your content was encrypted in the browser. Only the ciphertext was sent to the server.
              </p>
            </div>
          </div>

          <div className="mb-5 flex flex-wrap gap-2">
            <span className="rounded-full border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-xs font-medium text-slate-300">
              {getLanguageLabel(result.language)}
            </span>
            <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-300">
              {result.isPasswordProtected ? 'Password Protected (PBKDF2)' : 'Key in URL Fragment'}
            </span>
            {result.burnAfterReading && (
              <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-300">
                Burn After Reading
              </span>
            )}
            <span className="rounded-full border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-xs font-medium text-slate-400">
              Expires {formatExpiry(result.expiresAt)}
            </span>
          </div>

          <label htmlFor="share-link" className="mb-2 block text-xs font-medium uppercase tracking-wider text-slate-400">
            Shareable Link
          </label>
          <div className="flex flex-col gap-2.5 sm:flex-row">
            <input
              id="share-link"
              type="text"
              readOnly
              value={result.shareUrl}
              onFocus={(e) => e.target.select()}
              className="flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 font-mono text-sm text-emerald-300 outline-none focus:border-emerald-500/60"
            />
            <button
              type="button"
              onClick={handleCopy}
              className={`inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-medium transition ${
                copied
                  ? 'bg-emerald-500 text-slate-950'
                  : 'bg-emerald-600 text-white hover:bg-emerald-500'
              }`}
            >
              {copied ? (
                <>
                  <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M20 6 9 17l-5-5" />
                  </svg>
                  Copied!
                </>
              ) : (
                <>
                  <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
                    <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
                  </svg>
                  Copy Link
                </>
              )}
            </button>
          </div>

          {error && (
            <p className="mt-3 text-sm text-rose-400">{error}</p>
          )}

          <div className="mt-6 rounded-xl border border-slate-800 bg-slate-950/70 p-4 text-xs leading-relaxed text-slate-400">
            <p className="font-medium text-slate-300">Keep this safe:</p>
            <p className="mt-1">
              {result.isPasswordProtected
                ? 'Share the link and password separately. The server cannot reset or recover a forgotten password.'
                : 'The decryption key after # never leaves the browser. If you lose the full link, the paste cannot be recovered.'}
            </p>
            {result.burnAfterReading && (
              <p className="mt-2 font-medium text-amber-300">
                Burn After Reading is enabled—do not open this link yourself unless you want to permanently destroy the paste.
              </p>
            )}
          </div>

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleReset}
              className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm font-medium text-slate-100 transition hover:border-slate-600 hover:bg-slate-700"
            >
              Create New Paste
            </button>
            {!result.burnAfterReading && (
              <Link
                to={`/p/${result.id}${result.isPasswordProtected ? '' : result.shareUrl.slice(result.shareUrl.indexOf('#'))}`}
                className="rounded-xl border border-slate-800 px-4 py-2.5 text-sm font-medium text-slate-300 transition hover:border-slate-700 hover:text-slate-100"
              >
                Open Paste &rarr;
              </Link>
            )}
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6 sm:py-10">
      <div className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-100 sm:text-3xl">
          Share encrypted text &amp; code
        </h1>
        <p className="mt-1.5 text-sm text-slate-400">
          Encrypted in your browser with AES-256-GCM before anything leaves your device.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-5">
        {/* Editor Card */}
        <div className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/70 shadow-xl shadow-black/30">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-slate-900 px-4 py-2.5">
            <div className="flex items-center gap-2.5">
              <label htmlFor="language-select" className="text-xs font-medium text-slate-400">
                Syntax
              </label>
              <select
                id="language-select"
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs font-medium text-slate-200 outline-none focus:border-emerald-500/60"
              >
                {LANGUAGES.map((lang) => (
                  <option key={lang.value} value={lang.value}>
                    {lang.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="font-mono text-xs text-slate-500">
              {stats.lines} {stats.lines === 1 ? 'line' : 'lines'} &middot; {stats.chars} chars
            </div>
          </div>

          <textarea
            id="paste-editor"
            value={content}
            onChange={(e) => setContent(e.target.value)}
            onKeyDown={handleEditorKeyDown}
            placeholder="Paste your secret notes, config, or source code here..."
            spellCheck={false}
            className="min-h-[300px] w-full resize-y bg-slate-950/60 p-4 font-mono text-sm leading-relaxed text-slate-100 placeholder-slate-600 outline-none focus:bg-slate-950/80 sm:min-h-[360px]"
          />
        </div>

        {/* Settings Grid */}
        <div className="grid gap-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-5 md:grid-cols-2">
          {/* Expiry */}
          <div>
            <span className="mb-2 block text-xs font-medium uppercase tracking-wider text-slate-400">
              Expiration
            </span>
            <div className="grid grid-cols-3 gap-2">
              {EXPIRY_OPTIONS.map((option) => {
                const active = expiryMs === option.ms;
                return (
                  <button
                    key={option.label}
                    type="button"
                    onClick={() => setExpiryMs(option.ms)}
                    className={`rounded-lg border px-3 py-2 text-xs font-medium transition ${
                      active
                        ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300'
                        : 'border-slate-700/80 bg-slate-950/60 text-slate-300 hover:border-slate-600 hover:text-slate-100'
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Optional Password */}
          <div>
            <label htmlFor="paste-password" className="mb-2 block text-xs font-medium uppercase tracking-wider text-slate-400">
              Password <span className="normal-case text-slate-500">(optional)</span>
            </label>
            <div className="relative">
              <input
                id="paste-password"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Leave blank to put key in URL #fragment"
                autoComplete="new-password"
                className="w-full rounded-lg border border-slate-700/80 bg-slate-950/60 py-2 pl-3 pr-16 text-sm text-slate-100 placeholder-slate-500 outline-none focus:border-emerald-500/60"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded px-2 py-0.5 text-xs text-slate-400 hover:text-slate-200"
              >
                {showPassword ? 'Hide' : 'Show'}
              </button>
            </div>
            <p className="mt-1.5 text-[11px] text-slate-500">
              {password.length > 0
                ? 'Derives key locally using PBKDF2-SHA256 (100,000 iterations).'
                : 'Generates a random 256-bit key embedded only after # in the link.'}
            </p>
          </div>

          {/* Burn After Reading Toggle */}
          <div className="flex items-center justify-between gap-4 rounded-xl border border-slate-800 bg-slate-950/50 px-4 py-3 md:col-span-2">
            <div>
              <p className="text-sm font-medium text-slate-200">Burn After Reading</p>
              <p className="text-xs text-slate-400">
                Permanently deletes the paste from the server immediately after the first view.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={burnAfterReading}
              aria-label="Burn After Reading"
              onClick={() => setBurnAfterReading((prev) => !prev)}
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition ${
                burnAfterReading
                  ? 'border-amber-500/60 bg-amber-500'
                  : 'border-slate-700 bg-slate-800'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition ${
                  burnAfterReading ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-300"
          >
            {error}
          </div>
        )}

        <div className="flex flex-col items-stretch justify-between gap-3 sm:flex-row sm:items-center">
          <p className="text-xs text-slate-500">
            Zero-knowledge guarantee: the server never sees your plaintext or encryption key.
          </p>
          <button
            type="submit"
            disabled={isSubmitting}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-6 py-3 text-sm font-semibold text-white shadow-lg shadow-emerald-950/50 transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isSubmitting ? (
              <>
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                Encrypting &amp; Uploading...
              </>
            ) : (
              <>
                <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
                  <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                </svg>
                Encrypt &amp; Create Paste
              </>
            )}
          </button>
        </div>
      </form>
    </main>
  );
}
