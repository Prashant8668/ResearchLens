const request = require('supertest');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const fs = require('fs');
const path = require('path');
const os = require('os');

jest.setTimeout(30000);

process.env.FIREBASE_PROJECT_ID = 'research-lens-16f39';

jest.mock('axios');

const app = require('../src/app');
const User = require('../src/models/User');
const Project = require('../src/models/Project');
const Paper = require('../src/models/Paper');
const PaperAnalysis = require('../src/models/PaperAnalysis');
const SimilarityResult = require('../src/models/SimilarityResult');
const TrendResult = require('../src/models/TrendResult');
const GapResult = require('../src/models/GapResult');
const Recommendation = require('../src/models/Recommendation');
const PlagiarismScan = require('../src/models/PlagiarismScan');
const { setupFirebaseTokenMock, buildFakeHs256Jwt } = require('./helpers/firebaseTestAuth');

let mongoServer;
let tmpDir;
let firebaseMock;

const VALID_PDF_BUF = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/MediaBox[0 0 3 3]>>endobj\nxref\n0 4\n0000000000 65535 f\n0000000009 00000 n\n0000000058 00000 n\n0000000115 00000 n\ntrailer<</Size 4/Root 1 0 R>>\nstartxref\n190\n%%EOF'
);

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create({ binary: { version: '7.0.14' } });
  await mongoose.connect(mongoServer.getUri());
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rl-phase3-'));
  process.env.UPLOAD_DIR = tmpDir;
});

afterEach(() => {
  jest.restoreAllMocks();
});

afterAll(async () => {
  await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
  if (tmpDir && fs.existsSync(tmpDir)) {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

describe('Phase 3 - Firebase-Only Authentication & Full Application Integration', () => {
  const tokenAlice = 'fb-p3-alice';
  const tokenBob = 'fb-p3-bob';

  beforeEach(async () => {
    await Promise.all([
      User.deleteMany({}),
      Project.deleteMany({}),
      Paper.deleteMany({}),
      PaperAnalysis.deleteMany({}),
      SimilarityResult.deleteMany({}),
      TrendResult.deleteMany({}),
      GapResult.deleteMany({}),
      Recommendation.deleteMany({}),
      PlagiarismScan.deleteMany({}),
    ]);

    firebaseMock = setupFirebaseTokenMock({
      [tokenAlice]: { uid: 'fb-uid-alice', email: 'alice.p3@example.com', name: 'Alice P3', email_verified: true },
      [tokenBob]: { uid: 'fb-uid-bob', email: 'bob.p3@example.com', name: 'Bob P3', email_verified: true },
    });
  });

  test('Legacy password auth routes, dependencies, and User password fields are removed', async () => {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../package.json'), 'utf8'));
    expect(pkg.dependencies.bcrypt).toBeUndefined();
    expect(pkg.dependencies.jsonwebtoken).toBeUndefined();

    const oldReg = await request(app)
      .post('/api/auth/register')
      .send({ name: 'X', email: 'x@example.com', password: 'password123' });
    expect(oldReg.status).toBe(404);

    const oldLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'x@example.com', password: 'password123' });
    expect(oldLogin.status).toBe(404);

    const fakeJwtRes = await request(app)
      .get('/api/projects')
      .set('Authorization', `Bearer ${buildFakeHs256Jwt({ id: 'old-id' })}`);
    expect(fakeJwtRes.status).toBe(401);
  });

  test('Firebase authentication protects and isolates all application feature modules', async () => {
    // 1. Identity & Project Creation
    const meAlice = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${tokenAlice}`);
    expect(meAlice.status).toBe(200);
    expect(meAlice.body.user.uid).toBe('fb-uid-alice');

    const projRes = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${tokenAlice}`)
      .send({ name: 'Phase 3 End-to-End Study', domain: 'Computer Science' });
    expect(projRes.status).toBe(201);
    const projectId = projRes.body._id;
    const aliceObjectId = new mongoose.Types.ObjectId(meAlice.body.user.id);
    await Project.findByIdAndUpdate(projectId, { gapAnalysisStatus: 'COMPLETED' });

    // 2. PDF Upload route requires auth & ownership
    const noAuthUpload = await request(app)
      .post(`/api/projects/${projectId}/papers`)
      .attach('pdfs', VALID_PDF_BUF, 'sample.pdf');
    expect(noAuthUpload.status).toBe(401);

    const bobUpload = await request(app)
      .post(`/api/projects/${projectId}/papers`)
      .set('Authorization', `Bearer ${tokenBob}`)
      .attach('pdfs', VALID_PDF_BUF, 'sample.pdf');
    expect(bobUpload.status).toBe(403);

    // Seed paper & analysis artifacts owned by Alice's project to verify every protected module API
    const paper = await Paper.create({
      projectId,
      title: 'Neural Scaling Analysis',
      authors: ['Alice P3'],
      publicationYear: 2025,
      originalFilename: 'neural.pdf',
      storedFilename: 'neural_stored.pdf',
      status: 'COMPLETED',
      extractedText: 'Neural scaling laws demonstrate predictable loss reductions across model size and compute budget.',
    });

    await PaperAnalysis.create({
      paperId: paper._id,
      projectId,
      keywords: [{ keyword: 'scaling laws', score: 0.92, frequency: 4 }],
      structuredSummary: {
        researchProblem: 'Compute allocation',
        objective: 'Optimize scaling',
        methodology: 'Empirical sweeps',
        keyFindings: ['Power-law behavior'],
        limitations: ['Fixed dataset'],
        provider: 'groq',
        model: 'llama-3.3-70b-versatile',
      },
    });

    await SimilarityResult.create({
      projectId,
      targetTopic: 'Neural Scaling Laws',
      researchIdea: 'Scaling compact models',
      overallSimilarityScore: 15,
      similarityScore: 0.15,
      interpretation: 'Low',
      totalPapersAnalyzed: 1,
      similarPapers: [],
    });

    await TrendResult.create({
      projectId,
      topic: 'scaling laws',
      yearlyData: [{ year: 2025, count: 4 }],
      growthTrend: 'Increasing',
      status: 'Stable',
      insight: 'Emerging scaling focus',
    });

    await GapResult.create({
      projectId,
      title: 'Small-scale regimes',
      topic: 'scaling laws',
      description: 'Limited evaluation of compact parameter regimes',
      whyItMatters: 'Compact regimes determine edge deployment feasibility',
      suggestedDirection: 'Benchmark 10M-100M models across standardized corpora',
      category: 'Empirical / Evaluation',
      gapType: 'Corpus-Based Opportunity',
    });

    await Recommendation.create({
      projectId,
      title: 'Benchmark compact scaling laws',
      researchQuestion: 'How do neural scaling laws hold below 100M parameters?',
      possibleMethodology: 'Controlled empirical sweep across model depths and datasets',
      expectedContribution: 'Establishes small-regime compute optimality bounds',
      whyRecommended: 'Directly addresses underexplored compact regime',
      groundingLevel: 'CORPUS_INFERRED',
    });

    await PlagiarismScan.create({
      projectId,
      userId: aliceObjectId,
      paperTitle: 'Draft Manuscript',
      originalFilename: 'draft.pdf',
      comparisonScope: 'PROJECT_CORPUS',
      status: 'COMPLETED',
      totalSourcesCompared: 1,
      matchPercentage: 0,
    });

    const protectedEndpoints = [
      ['get', `/api/projects/${projectId}`],
      ['get', `/api/projects/${projectId}/papers`],
      ['get', `/api/papers/${paper._id}/summary`],
      ['get', `/api/papers/${paper._id}/analysis`],
      ['get', `/api/projects/${projectId}/analysis`],
      ['get', `/api/projects/${projectId}/novelty`],
      ['get', `/api/projects/${projectId}/plagiarism/scans`],
      ['get', `/api/projects/${projectId}/plagiarism/summary`],
      ['get', `/api/projects/${projectId}/trends`],
      ['get', `/api/projects/${projectId}/gaps`],
      ['get', `/api/projects/${projectId}/recommendations`],
      ['get', `/api/projects/${projectId}/report`],
    ];

    for (const [method, url] of protectedEndpoints) {
      // Unauthenticated -> 401
      const unauthRes = await request(app)[method](url);
      expect(unauthRes.status).toBe(401);

      // Cross-user (Bob authenticated with valid Firebase token) -> 403 Forbidden (or 404 on paper routes that hide existence)
      const bobRes = await request(app)[method](url).set('Authorization', `Bearer ${tokenBob}`);
      expect([403, 404]).toContain(bobRes.status);

      // Owner (Alice authenticated with valid Firebase token) -> 200
      const aliceRes = await request(app)[method](url).set('Authorization', `Bearer ${tokenAlice}`);
      expect(aliceRes.status).toBe(200);
    }

    // Verify AI Summary & Recommendation POST endpoints also reject unauth (401) & cross-user (403/404)
    const bobSummaryPost = await request(app)
      .post(`/api/papers/${paper._id}/summary`)
      .set('Authorization', `Bearer ${tokenBob}`);
    expect([403, 404]).toContain(bobSummaryPost.status);

    const bobGapPost = await request(app)
      .post(`/api/projects/${projectId}/gaps/analyze`)
      .set('Authorization', `Bearer ${tokenBob}`);
    expect(bobGapPost.status).toBe(403);

    const bobRecPost = await request(app)
      .post(`/api/projects/${projectId}/recommendations`)
      .set('Authorization', `Bearer ${tokenBob}`);
    expect(bobRecPost.status).toBe(403);
  });

  test('Preserves legacy user records and existing projects without migrating old passwords', async () => {
    const legacyUser = await User.create({
      email: 'legacy.researcher@example.com',
      name: 'Legacy Researcher',
      authProvider: 'local',
    });

    await Project.create({
      name: 'Legacy Historical Thesis',
      domain: 'Physics',
      userId: legacyUser._id,
    });

    // 1. Unverified email claim cannot link or access legacy record
    firebaseMock.registerToken('fb-legacy-unverified', {
      uid: 'uid-legacy-new',
      email: 'legacy.researcher@example.com',
      name: 'Legacy Researcher',
      email_verified: false,
    });
    const unverifiedRes = await request(app)
      .get('/api/projects')
      .set('Authorization', 'Bearer fb-legacy-unverified');
    expect(unverifiedRes.status).toBe(403);

    // 2. Verified Firebase login (Google Sign-In or verified Email) safely links firebaseUid and preserves projects
    firebaseMock.registerToken('fb-legacy-verified', {
      uid: 'uid-legacy-new',
      email: 'legacy.researcher@example.com',
      name: 'Legacy Researcher',
      email_verified: true,
      firebase: { sign_in_provider: 'google.com' },
    });
    const verifiedRes = await request(app)
      .get('/api/projects')
      .set('Authorization', 'Bearer fb-legacy-verified');
    expect(verifiedRes.status).toBe(200);
    expect(verifiedRes.body).toHaveLength(1);
    expect(verifiedRes.body[0].name).toBe('Legacy Historical Thesis');

    const updatedUser = await User.findById(legacyUser._id).lean();
    expect(updatedUser.firebaseUid).toBe('uid-legacy-new');
    expect(updatedUser.password).toBeUndefined();
  });
});
