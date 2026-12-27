import assert from 'node:assert/strict';
import http from 'node:http';
import { afterEach, describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import Paste, { generateShortId, pasteSchema } from '../src/models/Paste.js';

function createAtomicMockPasteModel() {
  const docs = new Map();
  const queryLog = [];

  const matches = (doc, filter) => {
    if (filter.shortId !== undefined && doc.shortId !== filter.shortId) return false;
    if (
      filter.burnAfterReading !== undefined &&
      doc.burnAfterReading !== filter.burnAfterReading
    ) {
      return false;
    }
    if (filter.expiresAt?.$gt !== undefined) {
      if (!(doc.expiresAt instanceof Date) || !(doc.expiresAt > filter.expiresAt.$gt)) {
        return false;
      }
    }
    return true;
  };

  return {
    docs,
    queryLog,
    async create(data) {
      if (docs.has(data.shortId)) {
        const err = new Error('Duplicate key error');
        err.code = 11000;
        throw err;
      }
      const doc = {
        ...data,
        createdAt: new Date(),
      };
      docs.set(doc.shortId, doc);
      return doc;
    },
    async findOneAndDelete(filter) {
      queryLog.push({ op: 'findOneAndDelete', filter });
      // Synchronous check + delete before any await guarantees single-winner atomicity
      for (const [key, doc] of docs.entries()) {
        if (matches(doc, filter)) {
          docs.delete(key);
          return doc;
        }
      }
      return null;
    },
    async findOne(filter) {
      queryLog.push({ op: 'findOne', filter });
      for (const doc of docs.values()) {
        if (matches(doc, filter)) {
          return doc;
        }
      }
      return null;
    },
  };
}

async function startTestServer(app) {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}

describe('Paste Mongoose model', () => {
  it('defines all required fields, types, and defaults', () => {
    const paths = pasteSchema.paths;

    assert.equal(paths.shortId.instance, 'String');
    assert.equal(paths.shortId.options.required, true);
    assert.equal(paths.shortId.options.unique, true);

    assert.equal(paths.ciphertext.instance, 'String');
    assert.equal(paths.ciphertext.options.required, true);

    assert.equal(paths.iv.instance, 'String');
    assert.equal(paths.iv.options.required, true);

    assert.equal(paths.salt.instance, 'String');
    assert.equal(paths.salt.options.default, null);

    assert.equal(paths.isPasswordProtected.instance, 'Boolean');
    assert.equal(paths.isPasswordProtected.options.default, false);

    assert.equal(paths.burnAfterReading.instance, 'Boolean');
    assert.equal(paths.burnAfterReading.options.default, false);

    assert.equal(paths.language.instance, 'String');
    assert.equal(paths.language.options.default, 'plaintext');

    assert.equal(paths.expiresAt.instance, 'Date');
    assert.equal(paths.expiresAt.options.required, true);

    const sample = new Paste({
      ciphertext: 'abc123',
      iv: 'iv123',
      expiresAt: new Date(Date.now() + 60_000),
    });
    assert.equal(sample.salt, null);
    assert.equal(sample.isPasswordProtected, false);
    assert.equal(sample.burnAfterReading, false);
    assert.equal(sample.language, 'plaintext');
    assert.equal(sample.shortId.length, 8);
    assert.match(sample.shortId, /^[A-Za-z0-9_-]{8}$/);
    assert.equal(sample.validateSync(), undefined);
  });

  it('generateShortId produces unique 8-char URL-safe random IDs', () => {
    const ids = new Set();
    for (let i = 0; i < 100; i += 1) {
      const id = generateShortId();
      assert.equal(id.length, 8);
      assert.match(id, /^[A-Za-z0-9_-]{8}$/);
      ids.add(id);
    }
    assert.equal(ids.size, 100);
  });

  it('configures a TTL index on expiresAt with expireAfterSeconds: 0', () => {
    const indexes = pasteSchema.indexes();
    const ttlIndex = indexes.find(
      ([fields, options]) => fields.expiresAt === 1 && options?.expireAfterSeconds === 0
    );
    assert.ok(ttlIndex, 'Expected TTL index { expiresAt: 1 }, { expireAfterSeconds: 0 }');
  });
});

describe('Server API', () => {
  let activeServer;

  afterEach(async () => {
    if (activeServer) {
      await activeServer.close();
      activeServer = null;
    }
  });

  it('GET /api/health returns 200 with status, db, and timestamp', async () => {
    const app = createApp({ PasteModel: createAtomicMockPasteModel() });
    activeServer = await startTestServer(app);

    const res = await fetch(`${activeServer.baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, 'ok');
    assert.equal(typeof body.db, 'string');
    assert.ok(!Number.isNaN(Date.parse(body.timestamp)));
  });

  it('enforces CORS configured via CLIENT_URL', async () => {
    const app = createApp({
      PasteModel: createAtomicMockPasteModel(),
      clientUrl: 'https://allowed.example.com',
    });
    activeServer = await startTestServer(app);

    const allowedRes = await fetch(`${activeServer.baseUrl}/api/health`, {
      headers: { Origin: 'https://allowed.example.com' },
    });
    assert.equal(
      allowedRes.headers.get('access-control-allow-origin'),
      'https://allowed.example.com'
    );

    const blockedRes = await fetch(`${activeServer.baseUrl}/api/health`, {
      headers: { Origin: 'https://evil.example.com' },
    });
    assert.equal(blockedRes.headers.get('access-control-allow-origin'), null);
  });

  it('POST /api/pastes stores only encrypted payload and metadata and returns { id, expiresAt }', async () => {
    const mockModel = createAtomicMockPasteModel();
    const app = createApp({ PasteModel: mockModel });
    activeServer = await startTestServer(app);

    const expiresAt = new Date(Date.now() + 3600_000).toISOString();
    const res = await fetch(`${activeServer.baseUrl}/api/pastes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ciphertext: 'encrypted-base64-data',
        iv: 'random-iv-base64',
        salt: 'random-salt-base64',
        isPasswordProtected: true,
        burnAfterReading: false,
        language: 'javascript',
        expiresAt,
        extraIgnoredField: 'should-not-be-stored',
      }),
    });

    assert.equal(res.status, 201);
    const body = await res.json();
    assert.equal(body.id.length, 8);
    assert.equal(body.expiresAt, expiresAt);
    assert.deepEqual(Object.keys(body).sort(), ['expiresAt', 'id']);

    const stored = mockModel.docs.get(body.id);
    assert.ok(stored);
    assert.equal(stored.ciphertext, 'encrypted-base64-data');
    assert.equal(stored.iv, 'random-iv-base64');
    assert.equal(stored.salt, 'random-salt-base64');
    assert.equal(stored.isPasswordProtected, true);
    assert.equal(stored.burnAfterReading, false);
    assert.equal(stored.language, 'javascript');
    assert.equal('extraIgnoredField' in stored, false);
  });

  it('POST /api/pastes rejects forbidden plaintext/key/password fields and invalid payloads', async () => {
    const mockModel = createAtomicMockPasteModel();
    const app = createApp({ PasteModel: mockModel });
    activeServer = await startTestServer(app);

    const forbiddenPayloads = [
      { ciphertext: 'c', iv: 'i', plaintext: 'secret' },
      { ciphertext: 'c', iv: 'i', key: 'raw-key' },
      { ciphertext: 'c', iv: 'i', password: 'pw' },
    ];
    for (const payload of forbiddenPayloads) {
      const res = await fetch(`${activeServer.baseUrl}/api/pastes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      assert.equal(res.status, 400);
    }

    const missingCipher = await fetch(`${activeServer.baseUrl}/api/pastes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ iv: 'i' }),
    });
    assert.equal(missingCipher.status, 400);

    const missingIv = await fetch(`${activeServer.baseUrl}/api/pastes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ciphertext: 'c' }),
    });
    assert.equal(missingIv.status, 400);

    const missingSalt = await fetch(`${activeServer.baseUrl}/api/pastes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ciphertext: 'c',
        iv: 'i',
        isPasswordProtected: true,
      }),
    });
    assert.equal(missingSalt.status, 400);

    const pastDate = await fetch(`${activeServer.baseUrl}/api/pastes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ciphertext: 'c',
        iv: 'i',
        expiresAt: new Date(Date.now() - 10_000).toISOString(),
      }),
    });
    assert.equal(pastDate.status, 400);

    const expiresInRes = await fetch(`${activeServer.baseUrl}/api/pastes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ciphertext: 'c',
        iv: 'i',
        expiresIn: 600,
      }),
    });
    assert.equal(expiresInRes.status, 201);
    const created = await expiresInRes.json();
    assert.ok(new Date(created.expiresAt).getTime() > Date.now());
  });

  it('GET /api/pastes/:id runs findOneAndDelete first then findOne for regular pastes', async () => {
    const mockModel = createAtomicMockPasteModel();
    const app = createApp({ PasteModel: mockModel });
    activeServer = await startTestServer(app);

    const createRes = await fetch(`${activeServer.baseUrl}/api/pastes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ciphertext: 'cipher-regular',
        iv: 'iv-regular',
        burnAfterReading: false,
        expiresIn: 3600,
      }),
    });
    const { id } = await createRes.json();

    const first = await fetch(`${activeServer.baseUrl}/api/pastes/${id}`);
    assert.equal(first.status, 200);
    assert.equal(first.headers.get('cache-control'), 'no-store');
    const firstBody = await first.json();
    assert.equal(firstBody.id, id);
    assert.equal(firstBody.ciphertext, 'cipher-regular');
    assert.equal(firstBody.iv, 'iv-regular');
    assert.equal(firstBody.salt, null);
    assert.equal(firstBody.isPasswordProtected, false);
    assert.equal(firstBody.burnAfterReading, false);
    assert.equal(firstBody.language, 'plaintext');

    assert.equal(mockModel.queryLog.length, 2);
    assert.equal(mockModel.queryLog[0].op, 'findOneAndDelete');
    assert.equal(mockModel.queryLog[0].filter.shortId, id);
    assert.equal(mockModel.queryLog[0].filter.burnAfterReading, true);
    assert.ok(mockModel.queryLog[0].filter.expiresAt.$gt instanceof Date);

    assert.equal(mockModel.queryLog[1].op, 'findOne');
    assert.equal(mockModel.queryLog[1].filter.shortId, id);
    assert.equal(mockModel.queryLog[1].filter.burnAfterReading, false);
    assert.ok(mockModel.queryLog[1].filter.expiresAt.$gt instanceof Date);

    const second = await fetch(`${activeServer.baseUrl}/api/pastes/${id}`);
    assert.equal(second.status, 200);
  });

  it('GET /api/pastes/:id atomically deletes burn-after-reading pastes on concurrent requests', async () => {
    const mockModel = createAtomicMockPasteModel();
    const app = createApp({ PasteModel: mockModel });
    activeServer = await startTestServer(app);

    const createRes = await fetch(`${activeServer.baseUrl}/api/pastes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ciphertext: 'cipher-burn',
        iv: 'iv-burn',
        burnAfterReading: true,
        expiresIn: 3600,
      }),
    });
    const { id } = await createRes.json();

    const [res1, res2] = await Promise.all([
      fetch(`${activeServer.baseUrl}/api/pastes/${id}`),
      fetch(`${activeServer.baseUrl}/api/pastes/${id}`),
    ]);

    const statuses = [res1.status, res2.status].sort();
    assert.deepEqual(statuses, [200, 404]);
    assert.equal(mockModel.docs.has(id), false);

    const winnerBody = await (res1.status === 200 ? res1 : res2).json();
    assert.equal(winnerBody.ciphertext, 'cipher-burn');
    assert.equal(winnerBody.burnAfterReading, true);
  });

  it('GET /api/pastes/:id returns 404 for expired and non-existent pastes', async () => {
    const mockModel = createAtomicMockPasteModel();
    const app = createApp({ PasteModel: mockModel });
    activeServer = await startTestServer(app);

    mockModel.docs.set('expd1234', {
      shortId: 'expd1234',
      ciphertext: 'old-cipher',
      iv: 'old-iv',
      salt: null,
      isPasswordProtected: false,
      burnAfterReading: false,
      language: 'plaintext',
      expiresAt: new Date(Date.now() - 1000),
      createdAt: new Date(Date.now() - 5000),
    });

    const expiredRes = await fetch(`${activeServer.baseUrl}/api/pastes/expd1234`);
    assert.equal(expiredRes.status, 404);

    const missingRes = await fetch(`${activeServer.baseUrl}/api/pastes/nope1234`);
    assert.equal(missingRes.status, 404);
  });
});
