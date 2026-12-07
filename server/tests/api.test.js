const request = require('supertest');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const app = require('../src/app');
const User = require('../src/models/User');
const Project = require('../src/models/Project');
const { setupFirebaseTokenMock, buildFakeHs256Jwt } = require('./helpers/firebaseTestAuth');

let mongoServer;
const token1 = 'firebase-api-token-1';
const token2 = 'firebase-api-token-2';
let firebaseAuthMock;

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create({ binary: { version: '7.0.14' } });
  const uri = mongoServer.getUri();
  await mongoose.connect(uri);

  firebaseAuthMock = setupFirebaseTokenMock({
    [token1]: { uid: 'uid-api-u1', email: 'u1@t.com', name: 'U1', email_verified: true },
    [token2]: { uid: 'uid-api-u2', email: 'u2@t.com', name: 'U2', email_verified: true },
  });

  await request(app).get('/api/auth/me').set('Authorization', 'Bearer ' + token1);
  await request(app).get('/api/auth/me').set('Authorization', 'Bearer ' + token2);
});

afterAll(async () => {
  if (firebaseAuthMock?.spy) firebaseAuthMock.spy.mockRestore();
  await mongoose.disconnect();
  await mongoServer.stop();
});

afterEach(async () => {
  await Project.deleteMany({});
});

describe('API Endpoints (Firebase Auth Only)', () => {
  describe('Legacy Auth Removal & Firebase Me Route', () => {
    it('should return 404 for removed legacy /api/auth/register and /api/auth/login', async () => {
      const reg = await request(app)
        .post('/api/auth/register')
        .send({ email: 'test_new@test.com', password: 'password123', name: 'Test User' });
      expect(reg.statusCode).toEqual(404);

      const login = await request(app)
        .post('/api/auth/login')
        .send({ email: 'u1@t.com', password: 'password123' });
      expect(login.statusCode).toEqual(404);
    });

    it('should return authenticated Firebase user profile from GET /api/auth/me', async () => {
      const res = await request(app)
        .get('/api/auth/me')
        .set('Authorization', 'Bearer ' + token1);
      expect(res.statusCode).toEqual(200);
      expect(res.body.user.uid).toEqual('uid-api-u1');
      expect(res.body.user.authType).toEqual('firebase');
      expect(res.body.user).not.toHaveProperty('password');
    });
  });

  describe('Firebase Auth Middleware', () => {
    it('should reject missing token', async () => {
      const res = await request(app).get('/api/projects');
      expect(res.statusCode).toEqual(401);
    });

    it('should reject invalid token and forged HS256 JWT', async () => {
      const res = await request(app).get('/api/projects').set('Authorization', 'Bearer invalidtoken');
      expect(res.statusCode).toEqual(401);

      const forgedRes = await request(app)
        .get('/api/projects')
        .set('Authorization', 'Bearer ' + buildFakeHs256Jwt({ id: 'u1' }));
      expect(forgedRes.statusCode).toEqual(401);
    });
  });

  describe('Project Routes & Authorization', () => {
    it('should create a project attached to authenticated Firebase user', async () => {
      const res = await request(app)
        .post('/api/projects')
        .set('Authorization', 'Bearer ' + token1)
        .send({ name: 'My Research', domain: 'AI' });
      expect(res.statusCode).toEqual(201);
      expect(res.body.name).toEqual('My Research');
      const u1 = await User.findOne({ firebaseUid: 'uid-api-u1' });
      expect(res.body.userId).toEqual(u1._id.toString());
    });

    it('should fetch user specific projects', async () => {
      await request(app).post('/api/projects').set('Authorization', 'Bearer ' + token1).send({ name: 'P1' });
      const res = await request(app).get('/api/projects').set('Authorization', 'Bearer ' + token1);
      expect(res.statusCode).toEqual(200);
      expect(res.body.length).toBeGreaterThan(0);
    });

    it('should forbid user2 from accessing user1 project', async () => {
      const createRes = await request(app).post('/api/projects').set('Authorization', 'Bearer ' + token1).send({ name: 'P1' });
      const pId = createRes.body._id;

      const res = await request(app).get('/api/projects/' + pId).set('Authorization', 'Bearer ' + token2);
      expect(res.statusCode).toEqual(403);
    });
  });
});
