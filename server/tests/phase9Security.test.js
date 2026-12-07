/**
 * Phase 9 — Security Hardening & Regression Tests
 * Covers CORS allowlist/preflight, Firebase Auth & ownership isolation,
 * PDF upload validation, path traversal sanitization, error secret redaction,
 * and compiled frontend bundle secret absence.
 */

jest.setTimeout(90000);

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { setupFirebaseTokenMock } = require('./helpers/firebaseTestAuth');

let mongoServer;
let app;
let aiService;
let Project;
let Paper;

let user1Token;
let user2Token;
let user1ProjectId;
let user1PaperId;
const createdTestFiles = [];

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create({ binary: { version: '7.0.14' } });
  await mongoose.connect(mongoServer.getUri());

  app = require('../src/app');
  aiService = require('../src/services/aiService');
  Project = require('../src/models/Project');
  Paper = require('../src/models/Paper');

  user1Token = 'firebase-p9-sec-u1';
  user2Token = 'firebase-p9-sec-u2';
  setupFirebaseTokenMock({
    [user1Token]: { uid: 'uid-p9-sec-1', email: 'sec1_p9@example.com', name: 'Security Tester 1', email_verified: true },
    [user2Token]: { uid: 'uid-p9-sec-2', email: 'sec2_p9@example.com', name: 'Security Tester 2', email_verified: true },
  });

  await request(app).get('/api/auth/me').set('Authorization', `Bearer ${user1Token}`);
  await request(app).get('/api/auth/me').set('Authorization', `Bearer ${user2Token}`);

  const pRes = await request(app)
    .post('/api/projects')
    .set('Authorization', `Bearer ${user1Token}`)
    .send({ name: 'Phase 9 Security Project', domain: 'Security' });
  user1ProjectId = pRes.body._id;

  const paper = await Paper.create({
    projectId: user1ProjectId,
    title: 'Phase 9 Security Paper',
    originalFilename: 'p9_security.pdf',
    storedFilename: 'p9-sec-paper.pdf',
    extractedText: 'Sample security test document text covering zero-trust network architecture and TLS enforcement.',
    status: 'COMPLETED',
  });
  user1PaperId = paper._id.toString();
});

afterAll(async () => {
  for (const filePath of createdTestFiles) {
    try {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch {}
  }
  await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
});

describe('Phase 9 — CORS Hardening', () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalCorsOrigin = process.env.CORS_ORIGIN;
  const originalClientUrl = process.env.CLIENT_URL;

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
    if (originalCorsOrigin === undefined) delete process.env.CORS_ORIGIN;
    else process.env.CORS_ORIGIN = originalCorsOrigin;
    if (originalClientUrl === undefined) delete process.env.CLIENT_URL;
    else process.env.CLIENT_URL = originalClientUrl;
  });

  test('Allows configured localhost dev origin and returns ACAO header', async () => {
    process.env.NODE_ENV = 'test';
    const res = await request(app)
      .get('/api/health')
      .set('Origin', 'http://localhost:5173');

    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(res.headers['access-control-allow-credentials']).toBe('true');
  });

  test('Handles OPTIONS preflight cleanly for allowed origins', async () => {
    process.env.NODE_ENV = 'production';
    process.env.CORS_ORIGIN = 'https://researchlens.example.com';

    const res = await request(app)
      .options('/api/projects')
      .set('Origin', 'https://researchlens.example.com')
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'Content-Type, Authorization');

    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe('https://researchlens.example.com');
    expect(res.headers['access-control-allow-methods']).toContain('POST');
    expect(res.headers['access-control-allow-headers']).toContain('Authorization');
  });

  test('Rejects unauthorized origins with 403 and omits ACAO header', async () => {
    process.env.NODE_ENV = 'production';
    process.env.CORS_ORIGIN = 'https://researchlens.example.com';

    const res = await request(app)
      .get('/api/health')
      .set('Origin', 'https://evil-attacker.example.com');

    expect(res.status).toBe(403);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
    expect(res.body.error).toMatch(/cors/i);
  });

  test('Rejects unconfigured localhost origin in production and ignores wildcard *', async () => {
    process.env.NODE_ENV = 'production';
    process.env.CORS_ORIGIN = '*,https://researchlens.example.com';
    delete process.env.CLIENT_URL;

    const localhostRes = await request(app)
      .get('/api/health')
      .set('Origin', 'http://localhost:5173');

    expect(localhostRes.status).toBe(403);
    expect(localhostRes.headers['access-control-allow-origin']).toBeUndefined();

    const preflightReject = await request(app)
      .options('/api/projects')
      .set('Origin', 'https://unlisted.example.com')
      .set('Access-Control-Request-Method', 'GET');

    expect(preflightReject.status).toBe(403);
    expect(preflightReject.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('Phase 9 — Auth, Ownership, Upload & Error Redaction Security', () => {
  test('Protected endpoints reject missing, malformed, and forged HS256 tokens with 401', async () => {
    const missingRes = await request(app).get('/api/projects');
    expect(missingRes.status).toBe(401);

    const badRes = await request(app)
      .get('/api/projects')
      .set('Authorization', 'Bearer malformed.firebase.token');
    expect(badRes.status).toBe(401);

    const forgedJwt = `${Buffer.from('{"alg":"HS256"}').toString('base64url')}.${Buffer.from('{"uid":"spoof"}').toString('base64url')}.sig`;
    const hs256Res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${forgedJwt}`);
    expect(hs256Res.status).toBe(401);
  });

  test('User ownership enforces strict isolation on projects and papers', async () => {
    const crossProj = await request(app)
      .get(`/api/projects/${user1ProjectId}`)
      .set('Authorization', `Bearer ${user2Token}`);
    expect(crossProj.status).toBe(403);

    const crossPaper = await request(app)
      .get(`/api/papers/${user1PaperId}`)
      .set('Authorization', `Bearer ${user2Token}`);
    expect(crossPaper.status).toBe(404);
  });

  test('PDF upload validation rejects missing file, disallowed extensions, and wrong MIME types', async () => {
    const missingRes = await request(app)
      .post(`/api/projects/${user1ProjectId}/papers`)
      .set('Authorization', `Bearer ${user1Token}`);
    expect(missingRes.status).toBe(400);

    const txtRes = await request(app)
      .post(`/api/projects/${user1ProjectId}/papers`)
      .set('Authorization', `Bearer ${user1Token}`)
      .attach('pdfs', Buffer.from('not a pdf'), { filename: 'script.txt', contentType: 'text/plain' });
    expect(txtRes.status).toBe(400);

    const badMimeRes = await request(app)
      .post(`/api/projects/${user1ProjectId}/papers`)
      .set('Authorization', `Bearer ${user1Token}`)
      .attach('pdfs', Buffer.from('%PDF-1.4 fake'), { filename: 'spoofed.pdf', contentType: 'application/octet-stream' });
    expect(badMimeRes.status).toBe(400);
  });

  test('Path traversal characters in uploaded filename cannot escape UPLOAD_DIR', async () => {
    const { UPLOAD_DIR } = require('../src/middleware/upload');
    const uploadRes = await request(app)
      .post(`/api/projects/${user1ProjectId}/papers`)
      .set('Authorization', `Bearer ${user1Token}`)
      .attach('pdfs', Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF'), {
        filename: '../../server/src/app.pdf',
        contentType: 'application/pdf',
      });

    expect(uploadRes.status).toBe(201);
    const createdId = uploadRes.body.papers[0].id;
    const dbPaper = await Paper.findById(createdId);
    expect(dbPaper).toBeTruthy();
    expect(dbPaper.storedFilename).toMatch(/^[0-9a-f-]{36}\.pdf$/i);
    expect(dbPaper.storedFilename).not.toContain('..');
    expect(dbPaper.storedFilename).not.toContain('/');
    expect(dbPaper.storedFilename).not.toContain('\\');

    const storedPath = path.join(UPLOAD_DIR, dbPaper.storedFilename);
    createdTestFiles.push(storedPath);
    expect(storedPath.startsWith(path.resolve(UPLOAD_DIR))).toBe(true);

    // Allow background FastAPI connection attempt to settle before test teardown
    await new Promise((r) => setTimeout(r, 350));
  });

  test('Error sanitization and summary failure responses never expose API keys or Bearer tokens', async () => {
    const rawMsg = 'Upstream failed with AIzaSyDUMMYKEYFORTESTINGPURPOSESONLY12345 and gsk_dummysecretkey1234567890abcdef Bearer eyJhbGciOi.payload.sig';
    const sanitized = aiService.sanitizeErrorMessage(rawMsg);
    expect(sanitized).not.toContain('AIzaSyDUMMYKEY');
    expect(sanitized).not.toContain('gsk_dummysecretkey');
    expect(sanitized).not.toContain('eyJhbGciOi');

    const origGenSummary = aiService.generateStructuredSummary;
    const origIsConf = aiService.isConfigured;
    aiService.isConfigured = () => true;
    aiService.generateStructuredSummary = async () => {
      throw new aiService.AIServiceError(
        'Provider failure key=AIzaSySECRETLEAK12345678901234567890123',
        502,
        false,
        { code: 'AI_UPSTREAM_ERROR' }
      );
    };

    try {
      const res = await request(app)
        .post(`/api/papers/${user1PaperId}/summary`)
        .set('Authorization', `Bearer ${user1Token}`)
        .send({ forceRegenerate: true });

      expect(res.status).toBe(502);
      const serialized = JSON.stringify(res.body);
      expect(serialized).not.toContain('AIzaSySECRETLEAK');
      expect(serialized).not.toContain('stack');
    } finally {
      aiService.generateStructuredSummary = origGenSummary;
      aiService.isConfigured = origIsConf;
    }
  });

  test('Built frontend bundle contains no backend secret keys or connection strings', () => {
    const assetsDir = path.resolve(__dirname, '../../client/dist/assets');
    expect(fs.existsSync(assetsDir)).toBe(true);
    const jsFiles = fs.readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
    expect(jsFiles.length).toBeGreaterThan(0);

    const sensitiveEnvKeys = [
      process.env.GEMINI_API_KEY,
      process.env.GROQ_API_KEY,
      process.env.OPENAI_API_KEY,
      process.env.MONGODB_URI,
      process.env.FIREBASE_PRIVATE_KEY,
    ].filter((val) => val && val.trim().length > 10 && !val.startsWith('your'));

    for (const file of jsFiles) {
      const content = fs.readFileSync(path.join(assetsDir, file), 'utf8');
      expect(content).not.toContain('BEGIN PRIVATE KEY');
      expect(content).not.toContain('gsk_');
      expect(content).not.toContain('mongodb://');
      expect(content).not.toContain('mongodb+srv://');
      for (const secretVal of sensitiveEnvKeys) {
        expect(content).not.toContain(secretVal);
      }
    }
  });
});
