const request = require('supertest');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { buildFakeHs256Jwt } = require('./helpers/firebaseTestAuth');

process.env.FIREBASE_PROJECT_ID = 'research-lens-16f39';

const app = require('../src/app');
const firebaseAdmin = require('../src/config/firebaseAdmin');
const User = require('../src/models/User');
const Project = require('../src/models/Project');

let mongoServer;

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
});

afterEach(() => {
  jest.restoreAllMocks();
});

afterAll(async () => {
  await mongoose.disconnect();
  if (mongoServer) {
    await mongoServer.stop();
  }
});

describe('Phase 2 - Firebase Admin Token Verification & Protected Routes', () => {
  beforeEach(async () => {
    await Promise.all([User.deleteMany({}), Project.deleteMany({})]);
  });

  test('Public health route remains accessible without authentication', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
  });

  test('Missing or malformed Authorization header returns 401 across protected APIs', async () => {
    const noHeader = await request(app).get('/api/projects');
    expect(noHeader.status).toBe(401);
    expect(noHeader.body.error).toBe('Authentication required');

    const badScheme = await request(app)
      .get('/api/projects')
      .set('Authorization', 'Basic abc123');
    expect(badScheme.status).toBe(401);

    const emptyBearer = await request(app)
      .post('/api/projects')
      .set('Authorization', 'Bearer   ')
      .send({ name: 'Should Fail' });
    expect(emptyBearer.status).toBe(401);

    const papersNoAuth = await request(app).get('/api/papers/000000000000000000000000/status');
    expect(papersNoAuth.status).toBe(401);
  });

  test('Real Firebase Admin SDK rejects malformed tokens, legacy HS256 JWTs, and removed legacy routes', async () => {
    const malformedRes = await request(app)
      .get('/api/projects')
      .set('Authorization', 'Bearer not-a-real-firebase-token');
    expect(malformedRes.status).toBe(401);
    expect(malformedRes.body.error).toBe('Invalid or expired token');

    // Legacy password-based auth endpoints must be completely removed
    const oldRegisterRes = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Legacy User', email: 'legacy@example.com', password: 'password123' });
    expect(oldRegisterRes.status).toBe(404);

    const oldLoginRes = await request(app)
      .post('/api/auth/login')
      .send({ email: 'legacy@example.com', password: 'password123' });
    expect(oldLoginRes.status).toBe(404);

    const forgedJwt = buildFakeHs256Jwt({ id: 'spoofed-id' });
    const forgedRes = await request(app)
      .get('/api/projects')
      .set('Authorization', `Bearer ${forgedJwt}`);
    expect(forgedRes.status).toBe(401);
    expect(forgedRes.body.error).toBe('Invalid or expired token');
  });

  test('Expired and revoked Firebase ID tokens return 401 with distinct error codes', async () => {
    jest.spyOn(firebaseAdmin, 'verifyFirebaseIdToken').mockRejectedValueOnce(
      Object.assign(new Error('Firebase ID token has expired'), { code: 'auth/id-token-expired' })
    );

    const expiredRes = await request(app)
      .get('/api/projects')
      .set('Authorization', 'Bearer expired.firebase.token');
    expect(expiredRes.status).toBe(401);
    expect(expiredRes.body.code).toBe('TOKEN_EXPIRED');

    jest.spyOn(firebaseAdmin, 'verifyFirebaseIdToken').mockRejectedValueOnce(
      Object.assign(new Error('Firebase ID token has been revoked'), { code: 'auth/id-token-revoked' })
    );

    const revokedRes = await request(app)
      .get('/api/projects')
      .set('Authorization', 'Bearer revoked.firebase.token');
    expect(revokedRes.status).toBe(401);
    expect(revokedRes.body.code).toBe('TOKEN_REVOKED');
  });

  test('Valid Firebase ID token grants access to /api/auth/me, GET /api/projects, and POST /api/projects', async () => {
    const aliceClaims = {
      uid: 'firebase-uid-alice-001',
      email: 'alice@example.com',
      email_verified: true,
      name: 'Alice Researcher',
      firebase: { sign_in_provider: 'google.com' },
    };

    jest.spyOn(firebaseAdmin, 'verifyFirebaseIdToken').mockResolvedValue(aliceClaims);

    const meRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', 'Bearer valid-alice-token');
    expect(meRes.status).toBe(200);
    expect(meRes.body.user.uid).toBe(aliceClaims.uid);
    expect(meRes.body.user.email).toBe('alice@example.com');
    expect(meRes.body.user.authType).toBe('firebase');
    expect(mongoose.Types.ObjectId.isValid(meRes.body.user.id)).toBe(true);

    const listEmptyRes = await request(app)
      .get('/api/projects')
      .set('Authorization', 'Bearer valid-alice-token');
    expect(listEmptyRes.status).toBe(200);
    expect(listEmptyRes.body).toEqual([]);

    // Attempt to spoof userId in body and query parameters
    const spoofedOwnerId = new mongoose.Types.ObjectId().toString();
    const createRes = await request(app)
      .post(`/api/projects?userId=${spoofedOwnerId}`)
      .set('Authorization', 'Bearer valid-alice-token')
      .send({
        name: 'Transformer Survey',
        domain: 'Machine Learning',
        userId: spoofedOwnerId,
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.name).toBe('Transformer Survey');
    expect(createRes.body.userId).toBe(meRes.body.user.id);
    expect(createRes.body.userId).not.toBe(spoofedOwnerId);

    const listRes = await request(app)
      .get('/api/projects')
      .set('Authorization', 'Bearer valid-alice-token');
    expect(listRes.status).toBe(200);
    expect(listRes.body).toHaveLength(1);
    expect(listRes.body[0]._id).toBe(createRes.body._id);
  });

  test('User-specific data isolation prevents cross-user access and preserves legacy verified accounts', async () => {
    const tokenMap = {
      'token-alice': {
        uid: 'uid-alice',
        email: 'alice.iso@example.com',
        email_verified: true,
        name: 'Alice',
      },
      'token-bob': {
        uid: 'uid-bob',
        email: 'bob.iso@example.com',
        email_verified: true,
        name: 'Bob',
      },
    };

    jest.spyOn(firebaseAdmin, 'verifyFirebaseIdToken').mockImplementation(async (token) => {
      if (!tokenMap[token]) {
        throw Object.assign(new Error('Invalid token'), { code: 'auth/argument-error' });
      }
      return tokenMap[token];
    });

    const aliceCreate = await request(app)
      .post('/api/projects')
      .set('Authorization', 'Bearer token-alice')
      .send({ name: 'Alice Private Project' });
    expect(aliceCreate.status).toBe(201);

    const bobCreate = await request(app)
      .post('/api/projects')
      .set('Authorization', 'Bearer token-bob')
      .send({ name: 'Bob Private Project' });
    expect(bobCreate.status).toBe(201);

    const bobList = await request(app)
      .get('/api/projects')
      .set('Authorization', 'Bearer token-bob');
    expect(bobList.status).toBe(200);
    expect(bobList.body).toHaveLength(1);
    expect(bobList.body[0].name).toBe('Bob Private Project');

    const bobReadsAlice = await request(app)
      .get(`/api/projects/${aliceCreate.body._id}`)
      .set('Authorization', 'Bearer token-bob');
    expect(bobReadsAlice.status).toBe(403);

    // Existing legacy user with existing project seamlessly links when email_verified is true
    const legacyUser = await User.create({
      email: 'migrated@example.com',
      authProvider: 'local',
      name: 'Migrated Researcher',
    });
    await Project.create({
      name: 'Pre-Firebase Existing Project',
      userId: legacyUser._id,
    });

    tokenMap['token-migrated'] = {
      uid: 'uid-migrated-firebase',
      email: 'migrated@example.com',
      email_verified: true,
      name: 'Migrated Researcher',
    };

    const migratedProjects = await request(app)
      .get('/api/projects')
      .set('Authorization', 'Bearer token-migrated');
    expect(migratedProjects.status).toBe(200);
    expect(migratedProjects.body).toHaveLength(1);
    expect(migratedProjects.body[0].name).toBe('Pre-Firebase Existing Project');

    const linkedUser = await User.findById(legacyUser._id);
    expect(linkedUser.firebaseUid).toBe('uid-migrated-firebase');

    // Unverified email claim must NOT take over an existing email account
    tokenMap['token-unverified-attacker'] = {
      uid: 'uid-attacker-999',
      email: 'alice.iso@example.com',
      email_verified: false,
      name: 'Attacker',
    };
    const hijackRes = await request(app)
      .get('/api/projects')
      .set('Authorization', 'Bearer token-unverified-attacker');
    expect(hijackRes.status).toBe(403);
  });
});
