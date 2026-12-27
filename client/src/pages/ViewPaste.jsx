import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import { ApiError, clearPasteCache, fetchPasteOnce } from '../utils/api.js';
import { decrypt, decryptWithPassword } from '../utils/crypto.js';
import { getLanguageLabel, highlightCode } from '../utils/highlight.js';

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
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function ViewPaste() {
  const { id } = useParams();
  const [retryCount, setRetryCount] = useState(0);

  const [status, setStatus] = useState('loading'); // 'loading' | 'locked' | 'decrypted' | 'error'
  const [slowLoad, setSlowLoad] = useState(false);
  const [paste, setPaste] = useState(null);
  const [plaintext, setPlaintext] = useState('');
  const [error, setError] = useState(null);

  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const [isDecrypting, setIsDecrypting] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    setSlowLoad(false);
    setError(null);
    setPassword('');
    setPasswordError('');
    setCopied(false);

    const slowTimer = setTimeout(() => {
      if (!cancelled) setSlowLoad(true);
    }, 3000);

    fetchPasteOnce(id)
      .then(async (data) => {
        if (cancelled) return;
        setPaste(data);

        if (data.isPasswordProtected) {
          setStatus('locked');
          return;
        }

        const key = window.location.hash.slice(1).trim();
        if (!key) {
          setError({
            type: 'missing-key',
            title: 'Decryption Key Missing',
            message:
              'This paste requires the secret key after the # symbol in the link. Make sure you copied the full URL including the fragment.',
          });
          setStatus('error');
          return;
        }

        try {
          const decrypted = await decrypt(data.ciphertext, data.iv, key);
          if (cancelled) return;
          setPlaintext(decrypted);
          setStatus('decrypted');
        } catch {
          if (cancelled) return;
          setError({
            type: 'invalid-key',
            title: 'Unable to Decrypt Paste',
            message:
              'The decryption key in the URL fragment appears invalid or corrupted, or the encrypted payload was tampered with.',
          });
          setStatus('error');
        }
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 404) {
          setError({
            type: 'not-found',
            title: 'Paste Not Found',
            message:
              'This paste does not exist, has expired, or was already destroyed after being read.',
          });
        } else {
          setError({
            type: 'network',
            title: 'Unable to Reach Server',
            message:
              err?.message || 'A network error occurred while fetching the encrypted paste.',
          });
        }
        setStatus('error');
      })
      .finally(() => {
        clearTimeout(slowTimer);
      });

    return () => {
      cancelled = true;
      clearTimeout(slowTimer);
    };
  }, [id, retryCount]);

  async function handleUnlock(event) {
    event.preventDefault();
    setPasswordError('');

    if (!password) {
      setPasswordError('Please enter the password to decrypt this paste.');
      return;
    }

    setIsDecrypting(true);
    try {
      const decrypted = await decryptWithPassword(
        paste.ciphertext,
        paste.iv,
        paste.salt,
        password
      );
      setPlaintext(decrypted);
      setPassword('');
      setStatus('decrypted');
    } catch (err) {
      setPasswordError(err?.message || 'Incorrect password. Please try again.');
    } finally {
      setIsDecrypting(false);
    }
  }

  function handleRetry() {
    clearPasteCache(id);
    setRetryCount((prev) => prev + 1);
  }

  async function handleCopyCode() {
    try {
      await copyText(plaintext);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard may be blocked in restricted contexts; fail silently.
    }
  }

  const highlightedHtml = useMemo(() => {
    if (status !== 'decrypted' || !paste) return null;
    return highlightCode(plaintext, paste.language);
  }, [status, paste, plaintext]);

  if (status === 'loading') {
    return (
      <main className="mx-auto max-w-2xl px-4 py-20 text-center sm:px-6">
        <div className="mx-auto mb-5 h-10 w-10 animate-spin rounded-full border-2 border-slate-700 border-t-emerald-400" />
        <h1 className="text-lg font-medium text-slate-100">
          Fetching encrypted paste...
        </h1>
        <p className="mt-2 text-sm text-slate-400">
          Decryption happens locally in your browser once loaded.
        </p>
        {slowLoad && (
          <div className="mx-auto mt-6 max-w-md rounded-xl border border-slate-800 bg-slate-900/80 px-4 py-3 text-xs leading-relaxed text-slate-400">
            Waking up the backend server—free-tier cold starts can sometimes take up to 30 seconds. Hang tight!
          </div>
        )}
      </main>
    );
  }

  if (status === 'locked' && paste) {
    return (
      <main className="mx-auto max-w-lg px-4 py-12 sm:px-6">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 shadow-2xl shadow-black/40 sm:p-8">
          <div className="mb-5 flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
              <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
                <path d="M7 11V7a5 5 0 0 1 10 0v4" />
              </svg>
            </div>
            <div>
              <h1 className="text-xl font-semibold text-slate-100">Password Required</h1>
              <p className="text-xs text-slate-400">
                Enter the password to decrypt this paste locally.
              </p>
            </div>
          </div>

          {paste.burnAfterReading && (
            <div className="mb-5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs leading-relaxed text-amber-200">
              <strong className="font-semibold text-amber-300">Burn After Reading:</strong>{' '}
              This encrypted paste has already been deleted from the server. Keep this tab open while you enter the password—you can retry as many times as needed without re-fetching.
            </div>
          )}

          <form onSubmit={handleUnlock} className="space-y-4">
            <div>
              <label htmlFor="unlock-password" className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
                Password
              </label>
              <div className="relative">
                <input
                  id="unlock-password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (passwordError) setPasswordError('');
                  }}
                  autoFocus
                  autoComplete="current-password"
                  placeholder="Enter decryption password"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 py-2.5 pl-3.5 pr-16 text-sm text-slate-100 placeholder-slate-500 outline-none focus:border-emerald-500/60"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded px-2 py-0.5 text-xs text-slate-400 hover:text-slate-200"
                >
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>
            </div>

            {passwordError && (
              <div
                role="alert"
                className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300"
              >
                {passwordError}
              </div>
            )}

            <button
              type="submit"
              disabled={isDecrypting}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isDecrypting ? (
                <>
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                  Decrypting...
                </>
              ) : (
                'Decrypt Paste'
              )}
            </button>
          </form>
        </div>
      </main>
    );
  }

  if (status === 'error' && error) {
    const isWarning = error.type === 'missing-key';
    return (
      <main className="mx-auto max-w-lg px-4 py-14 sm:px-6">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 text-center shadow-2xl shadow-black/40 sm:p-8">
          <div
            className={`mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl border ${
              isWarning
                ? 'border-amber-500/30 bg-amber-500/10 text-amber-400'
                : 'border-rose-500/30 bg-rose-500/10 text-rose-400'
            }`}
          >
            <svg className="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="10" />
              <line x1="12" x2="12" y1="8" y2="12" />
              <line x1="12" x2="12.01" y1="16" y2="16" />
            </svg>
          </div>
          <h1 className="text-xl font-semibold text-slate-100">{error.title}</h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-400">{error.message}</p>

          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            {error.type === 'network' && (
              <button
                type="button"
                onClick={handleRetry}
                className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm font-medium text-slate-100 transition hover:bg-slate-700"
              >
                Try Again
              </button>
            )}
            <Link
              to="/"
              className="rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-medium text-white transition hover:bg-emerald-500"
            >
              Create New Paste
            </Link>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      {paste?.burnAfterReading && (
        <div
          role="status"
          className="mb-5 flex items-start gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200"
        >
          <svg className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z" />
          </svg>
          <div>
            <p className="font-semibold text-amber-300">Burned After Reading</p>
            <p className="text-xs text-amber-200/90">
              This paste has been permanently deleted from the server. Make sure to copy or save anything you need before closing this tab.
            </p>
          </div>
        </div>
      )}

      <div className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/70 shadow-2xl shadow-black/40">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-slate-900 px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md border border-slate-700 bg-slate-800 px-2.5 py-0.5 text-xs font-medium text-slate-200">
              {getLanguageLabel(paste?.language)}
            </span>
            <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-medium text-emerald-300">
              {paste?.isPasswordProtected ? 'PBKDF2 + AES-256-GCM' : 'AES-256-GCM'}
            </span>
            {!paste?.burnAfterReading && paste?.expiresAt && (
              <span className="text-xs text-slate-500">
                Expires {formatExpiry(paste.expiresAt)}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopyCode}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                copied
                  ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                  : 'border-slate-700 bg-slate-800 text-slate-200 hover:border-slate-600 hover:bg-slate-700'
              }`}
            >
              {copied ? (
                <>
                  <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M20 6 9 17l-5-5" />
                  </svg>
                  Copied!
                </>
              ) : (
                <>
                  <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
                    <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
                  </svg>
                  Copy Code
                </>
              )}
            </button>
            <Link
              to="/"
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-600 hover:text-slate-100"
            >
              New Paste
            </Link>
          </div>
        </div>

        <div className="overflow-x-auto bg-[#0d1117] p-4 sm:p-5">
          {highlightedHtml !== null ? (
            <pre className="m-0 font-mono text-sm leading-relaxed">
              <code
                className={`hljs language-${paste.language}`}
                dangerouslySetInnerHTML={{ __html: highlightedHtml }}
              />
            </pre>
          ) : (
            <pre className="m-0 whitespace-pre-wrap break-words font-mono text-sm leading-relaxed text-slate-200">
              <code>{plaintext}</code>
            </pre>
          )}
        </div>
      </div>
    </main>
  );
}
