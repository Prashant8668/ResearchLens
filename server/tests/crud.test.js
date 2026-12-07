const request = require('supertest');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const app = require('../src/app');
const User = require('../src/models/User');
const Project = require('../src/models/Project');
const { setupFirebaseTokenMock } = require('./helpers/firebaseTestAuth');

let mongoServer;
let firebaseAuthMock;

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create({ binary: { version: '7.0.14' } });
  const uri = mongoServer.getUri();
  await mongoose.connect(uri);

  firebaseAuthMock = setupFirebaseTokenMock({
    'firebase-crud-token-1': {
      uid: 'uid-crud-1',
      email: 'crud1@test.com',
      name: 'CRUD Researcher',
      email_verified: true,
    },
  });
});

afterAll(async () => {
  if (firebaseAuthMock?.spy) firebaseAuthMock.spy.mockRestore();
  await mongoose.disconnect();
  await mongoServer.stop();
});

afterEach(async () => {
  await Project.deleteMany({});
});

describe('Firebase Auth & Validation', () => {
  it('should confirm legacy /api/auth/register and /api/auth/login routes are removed (404)', async () => {
    const reg = await request(app)
      .post('/api/auth/register')
      .send({ email: 'dup@test.com', password: 'password123', name: 'Dup' });
    expect(reg.statusCode).toEqual(404);

    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: 'dup@test.com', password: 'password123' });
    expect(login.statusCode).toEqual(404);
  });

  it('should return 401 when accessing /api/auth/me or /api/projects without a Firebase token', async () => {
    const me = await request(app).get('/api/auth/me');
    expect(me.statusCode).toEqual(401);

    const projects = await request(app).get('/api/projects');
    expect(projects.statusCode).toEqual(401);
  });

  it('should return 400 when creating a project without a name even with a valid Firebase token', async () => {
    const res = await request(app)
      .post('/api/projects')
      .set('Authorization', 'Bearer firebase-crud-token-1')
      .send({ domain: 'Physics' });
    expect(res.statusCode).toEqual(400);
    expect(res.body.errors).toBeDefined();
  });

  it('should provision a passwordless Firebase User record on valid Firebase auth', async () => {
    const me = await request(app)
      .get('/api/auth/me')
      .set('Authorization', 'Bearer firebase-crud-token-1');
    expect(me.statusCode).toEqual(200);
    expect(me.body.user.uid).toEqual('uid-crud-1');

    const stored = await User.findOne({ firebaseUid: 'uid-crud-1' }).lean();
    expect(stored).toBeTruthy();
    expect(stored.password).toBeUndefined();
    expect(stored.authProvider).toEqual('firebase');
  });
});
