# ZeroBin — Zero-Knowledge Pastebin

- **Live Demo (Vercel):** [https://zero-knowledge-pastebin-omega.vercel.app](https://zero-knowledge-pastebin-omega.vercel.app)
- **Backend API (Render):** [https://zerobin-api.onrender.com/api/health](https://zerobin-api.onrender.com/api/health)

> **Note:** The backend runs on Render's free tier and spins down after 15 minutes of inactivity. The first request may take 30–50 seconds to wake up.

ZeroBin is a zero-knowledge, end-to-end encrypted pastebin built with the MERN stack. All encryption and decryption run strictly inside the browser using the native **Web Crypto API (`crypto.subtle`)**, so the server and MongoDB database never see plaintext, encryption keys, or passwords—only opaque ciphertext and metadata.

---

## Features

### Core (MVP)
- **Client-side AES-256-GCM encryption** — built solely on native `crypto.subtle` (zero external crypto libraries) with a fresh 256-bit key and 12-byte random IV per paste.
- **URL `#fragment` key delivery** — standard links use `/p/:id#SECRET_KEY`. Because browsers never transmit URL fragments in HTTP requests, the decryption key stays strictly client-side.
- **Auto-expiring pastes** — choose `10 mins`, `1 hour`, or `1 day`. Expiration is enforced both at query time (`expiresAt > now`) and automatically in MongoDB via a TTL index (`expireAfterSeconds: 0`).
- **Server-side zero-knowledge guard** — `POST /api/pastes` strictly whitelists encrypted fields and rejects payloads containing `plaintext`, `content`, `text`, `key`, `encryptionKey`, `password`, or `passphrase`.
- **Cryptographically random IDs** — unique 8-character URL-safe `shortId` generated via `crypto.randomBytes(6).toString('base64url')`.

### Bonus Features (Brownie Points)
- **Password Protection (PBKDF2-SHA256)** — optionally protect a paste with a password instead of putting the key in the URL. The browser derives a 256-bit AES-GCM key using PBKDF2-SHA256 (`100,000` iterations) and a random 16-byte salt. Shareable links contain only `/p/:id`, and wrong-password retries execute locally without re-fetching from the server.
- **Syntax Highlighting (`highlight.js`)** — dark-mode code viewer powered by `highlight.js/lib/core` with `github-dark` styling supporting `plaintext`, `javascript`, `python`, `cpp`, `java`, `html`, `css`, `json`, and `bash`.
- **Atomic Burn-After-Reading (`findOneAndDelete`)** — `GET /api/pastes/:id` atomically fetches and deletes one-time pastes using `Paste.findOneAndDelete({ shortId: id, burnAfterReading: true, expiresAt: { $gt: now } })` so two simultaneous requests can never both read the same paste. Paired with React 19 `StrictMode` request deduplication on the client so dev double-renders never prematurely destroy a paste.

---

## Architecture

Plaintext and keys never cross the network boundary:

```text
+----------------------------------+         HTTPS          +---------------------------+
|         BROWSER (Client)         |   (ciphertext only)    |    SERVER (Express API)   |
|----------------------------------|                        |---------------------------|
|                                  |                        |                           |
|  CREATE FLOW                     |                        |                           |
|  1. Plaintext + random 256-bit   |                        |  POST /api/pastes         |
|     AES-GCM key & 12-byte IV     | ---------------------> |  - Rejects plaintext/keys |
|     (or PBKDF2 key + 16B salt)   |  { ciphertext, iv,     |  - Generates 8-char ID    |
|  2. Encrypt locally in browser   |    salt, metadata }    |  - Saves to MongoDB Atlas |
|  3. Build share link:            | <--------------------- |    (TTL index on          |
|     /p/:id#SECRET_KEY            |  { id, expiresAt }     |     expiresAt)            |
|     (or /p/:id for password)     |                        |                           |
|                                  |                        |                           |
|  VIEW FLOW                       |                        |  GET /api/pastes/:id      |
|  4. Browser strips #SECRET_KEY   | ---------------------> |  1. findOneAndDelete      |
|     and sends ONLY :id           |  GET /api/pastes/:id   |     (burnAfterReading)    |
|  5. Decrypt locally using        | <--------------------- |  2. Fallback: findOne     |
|     #SECRET_KEY or password      |  { ciphertext, iv,     |     (normal paste)        |
|                                  |    salt, metadata }    |  3. 404 if gone/expired   |
+----------------------------------+                        +-------------+-------------+
                                                                          |
                                                                          v
                                                            +---------------------------+
                                                            |       MongoDB Atlas       |
                                                            |  Opaque ciphertext + TTL  |
                                                            +---------------------------+
```

---

## Tech Stack

| Layer | Technologies |
| --- | --- |
| **Frontend (`/client`)** | React 19, Vite 6, Tailwind CSS v4, React Router 7, Web Crypto API (`crypto.subtle`), `highlight.js` |
| **Backend (`/server`)** | Node.js (ESM), Express 4, Mongoose 8, MongoDB Atlas, `cors`, `dotenv` |
| **Hosting** | Vercel (`/client`, SPA rewrite in `client/vercel.json`) · Render (`/server`) |

---

## API Endpoints

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Returns server status, MongoDB connection state, and timestamp. |
| `POST` | `/api/pastes` | Stores encrypted payload + metadata only. Returns `201 { id, expiresAt }`. |
| `GET` | `/api/pastes/:id` | Atomically deletes & returns burn-after-reading pastes, or fetches active normal pastes (`Cache-Control: no-store`). Returns `404` if missing, burned, or expired. |

---

## Local Setup

### Prerequisites
- Node.js `20+` and `npm`
- A MongoDB connection string (MongoDB Atlas or a local MongoDB instance)

### 1. Start the Backend (`/server`)

```bash
cd server
cp .env.example .env
# Edit .env and set MONGODB_URI (and optionally PORT, CLIENT_URL)
npm install
npm run dev
```

Run server unit tests:

```bash
npm test
```

### 2. Start the Frontend (`/client`)

In a second terminal:

```bash
cd client
cp .env.example .env
# Defaults to VITE_API_URL=http://localhost:5000
npm install
npm run dev
```

Run client crypto tests and verify production build:

```bash
npm test
npm run build
```

> **Deployment Note:** `client/vercel.json` includes a catch-all rewrite to `/index.html` so direct navigation to `/p/:id` routes cleanly on Vercel without returning a 404.

---

## How to Verify Zero-Knowledge

You can verify in seconds that plaintext and decryption keys never leave your browser:

1. Open your browser's **DevTools → Network** tab.
2. Create a paste containing a recognizable secret string (e.g., `super-secret-value-123`).
3. Inspect the **`POST /api/pastes`** request **Payload** tab:
   - You will see only Base64 `ciphertext`, `iv`, optional `salt`, and metadata (`isPasswordProtected`, `burnAfterReading`, `language`, `expiresAt`).
   - Your plaintext, `#SECRET_KEY`, and password do **not** appear anywhere in the request.
4. Open the generated `/p/:id#SECRET_KEY` link and inspect the **`GET /api/pastes/:id`** request:
   - The request URL ends at `/api/pastes/:id`—the `#SECRET_KEY` fragment is stripped by the browser and never transmitted over HTTP.
   - The response body contains only the encrypted `ciphertext` and `iv`, which the browser decrypts locally.
5. *(Optional)* Change a single character of `#SECRET_KEY` in the address bar and reload:
   - AES-GCM authentication fails and the UI refuses to display corrupted output.
