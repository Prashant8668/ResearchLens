/**
 * Phase 7 Reliability — Timeout, Controlled Retry, Bidirectional Fallback,
 * Caching, Duplicate Request Prevention & Gap/Summary Persistence Tests
 * Uses mocked external AI providers (zero real API quota consumed).
 */

jest.setTimeout(30000);

const request = require('supertest');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

jest.mock('axios');
jest.mock('@google/genai');

const axios = require('axios');
const { GoogleGenAI } = require('@google/genai');

const mockGenerateContent = jest.fn();
GoogleGenAI.mockImplementation(() => ({
  models: {
    generateContent: mockGenerateContent,
  },
}));

const app = require('../src/app');
const Project = require('../src/models/Project');
const Paper = require('../src/models/Paper');
const PaperAnalysis = require('../src/models/PaperAnalysis');
const GapResult = require('../src/models/GapResult');
const aiService = require('../src/services/aiService');
const { setupFirebaseTokenMock } = require('./helpers/firebaseTestAuth');

let mongoServer;
let tokenAlice = 'fb-p7-rel-alice';
let tokenBob = 'fb-p7-rel-bob';
let aliceId;
let bobId;
let projectAliceId;
let samplePaper;

const VALID_SUMMARY = {
  researchProblem: 'Long-context transformer attention scales quadratically.',
  objective: 'Achieve linear-time global sequence modeling.',
  methodology: 'Recurrent state-space parameterization over 16k sequences.',
  keyFindings: ['2.1x speedup on 16k benchmarks', 'Matches dense perplexity within 0.1'],
  limitations: ['Evaluated on English text benchmarks only'],
};

const VALID_GAP_PAYLOAD = {
  gaps: [
    {
      title: 'Cross-Lingual Generalization Gap',
      topic: 'Multilingual Scaling',
      category: 'Scope & Generalizability',
      gapType: 'Explicit Gap',
      description: 'Existing evaluation covers English benchmarks only.',
      whyItMatters: 'Non-English tokenization alters long-range dependency distributions.',
      suggestedDirection: 'Benchmark state-space models across multilingual corpora.',
      supportingPaperIndices: [1],
      evidenceExcerpts: ['Evaluated on English text benchmarks only'],
      confidenceScore: 0.86,
      confidenceRationale: 'Directly reported in Paper 1 limitations.',
      dataLimitations: 'Observed across 1 project paper.',
    },
  ],
  recommendations: [
    {
      title: 'Multilingual Long-Context Benchmark',
      researchQuestion: 'How do state-space models generalize across agglutinative languages at 16k context?',
      targetTopic: 'Multilingual NLP',
      possibleMethodology: 'Zero-shot and fine-tuned perplexity sweeps on multilingual benchmarks.',
      expectedContribution: 'Cross-lingual scaling baseline.',
      whyRecommended: 'Resolves single-language evaluation limitation.',
      supportingGapTitles: ['Cross-Lingual Generalization Gap'],
      supportingPaperIndices: [1],
      priority: 'High',
    },
  ],
};

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create({ binary: { version: '7.0.14' } });
  await mongoose.connect(mongoServer.getUri());

  setupFirebaseTokenMock({
    [tokenAlice]: { uid: 'uid-p7-rel-alice', email: 'alice.p7rel@example.com', name: 'Alice Rel', email_verified: true },
    [tokenBob]: { uid: 'uid-p7-rel-bob', email: 'bob.p7rel@example.com', name: 'Bob Rel', email_verified: true },
  });

  const meA = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${tokenAlice}`);
  aliceId = new mongoose.Types.ObjectId(meA.body.user.id);
  const meB = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${tokenBob}`);
  bobId = new mongoose.Types.ObjectId(meB.body.user.id);

  const proj = await Project.create({ name: 'Reliability Study', domain: 'NLP', userId: aliceId });
  projectAliceId = proj._id.toString();
});

afterAll(async () => {
  await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
});

beforeEach(async () => {
  await Promise.all([Paper.deleteMany({}), PaperAnalysis.deleteMany({}), GapResult.deleteMany({})]);
  await Project.findByIdAndUpdate(projectAliceId, { gapAnalysisStatus: 'NOT_STARTED', gapAnalysisError: null });
  jest.clearAllMocks();
  mockGenerateContent.mockReset();
  axios.post.mockReset();

  samplePaper = await Paper.create({
    projectId: projectAliceId,
    originalFilename: 'ssm_long_context.pdf',
    storedFilename: 'uuid-ssm-long-context.pdf',
    fileSizeBytes: 8192,
    status: 'COMPLETED',
    title: 'State-Space Models for Long Contexts',
    extractedText:
      'Long-context attention is memory bound. We evaluate state-space architectures across 16k tokens achieving 2.1x speedup. Limitations: Evaluated on English text benchmarks only.',
  });

  process.env.AI_PROVIDER = 'gemini';
  process.env.GEMINI_API_KEY = 'test-gemini-key';
  process.env.GEMINI_MODEL = 'gemini-3-flash-preview';
  process.env.GROQ_API_KEY = 'gsk_test_groq_key';
  process.env.GROQ_MODEL = 'openai/gpt-oss-120b';
  process.env.AI_FALLBACK_PROVIDER = 'groq';
  process.env.AI_REQUEST_TIMEOUT_MS = '200';
  process.env.AI_MAX_RETRIES = '2';
  process.env.AI_RETRY_BASE_DELAY_MS = '5';
  process.env.AI_MAX_RETRY_DURATION_MS = '200';
});

describe('Phase 7 — AI Provider Reliability, Timeouts, Retries & Fallback', () => {
  test('1. Valid Gemini response generates summary and persists to MongoDB', async () => {
    mockGenerateContent.mockResolvedValueOnce({ text: JSON.stringify(VALID_SUMMARY) });

    const res = await request(app)
      .post(`/api/papers/${samplePaper._id}/summary`)
      .set('Authorization', `Bearer ${tokenAlice}`);

    expect(res.status).toBe(200);
    expect(res.body.aiProvider).toBe('gemini');
    expect(res.body.aiModel).toBe('gemini-3-flash-preview');
    expect(res.body.fallbackUsed).toBe(false);

    const saved = await PaperAnalysis.findOne({ paperId: samplePaper._id });
    expect(saved.summaryStatus).toBe('COMPLETED');
    expect(saved.structuredSummary.researchProblem).toBe(VALID_SUMMARY.researchProblem);
  });

  test('2. Gemini timeout triggers AbortController abort and falls back to Groq when configured', async () => {
    // Gemini hangs past AI_REQUEST_TIMEOUT_MS=200ms
    mockGenerateContent.mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve({ text: JSON.stringify(VALID_SUMMARY) }), 2000))
    );

    axios.post.mockResolvedValueOnce({
      data: {
        model: 'openai/gpt-oss-120b',
        choices: [{ message: { content: JSON.stringify(VALID_SUMMARY) } }],
      },
    });

    const res = await request(app)
      .post(`/api/papers/${samplePaper._id}/summary`)
      .set('Authorization', `Bearer ${tokenAlice}`);

    expect(res.status).toBe(200);
    expect(res.body.aiProvider).toBe('groq');
    expect(res.body.fallbackUsed).toBe(true);
    expect(res.body.fallbackReason).toMatch(/timed out/i);
  });

  test('3. Gemini timeout with fallback disabled returns structured 408 timeout error cleanly', async () => {
    process.env.AI_FALLBACK_PROVIDER = 'none';
    process.env.AI_MAX_RETRIES = '1';

    mockGenerateContent.mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve({ text: JSON.stringify(VALID_SUMMARY) }), 2000))
    );

    const res = await request(app)
      .post(`/api/papers/${samplePaper._id}/summary`)
      .set('Authorization', `Bearer ${tokenAlice}`);

    expect(res.status).toBe(408);
    expect(res.body.code).toBe('AI_TIMEOUT');
    expect(res.body.summaryStatus).toBe('FAILED');
    expect(axios.post).not.toHaveBeenCalled();
  });

  test('4. Gemini invalid API key (401) does NOT retry or trigger fallback', async () => {
    mockGenerateContent.mockRejectedValue({ status: 401, message: 'API_KEY_INVALID' });

    const res = await request(app)
      .post(`/api/papers/${samplePaper._id}/summary`)
      .set('Authorization', `Bearer ${tokenAlice}`);

    expect(res.status).toBe(401);
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
    expect(axios.post).not.toHaveBeenCalled();
  });

  test('5. Gemini invalid model name (404) does NOT retry or trigger fallback', async () => {
    mockGenerateContent.mockRejectedValue({ status: 404, message: 'models/bad-model is not found' });

    const res = await request(app)
      .post(`/api/papers/${samplePaper._id}/summary`)
      .set('Authorization', `Bearer ${tokenAlice}`);

    expect(res.status).toBe(404);
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
    expect(axios.post).not.toHaveBeenCalled();
  });

  test('6. Transient rate limit (429 RPM) & server error (503) trigger exponential retries before succeeding', async () => {
    mockGenerateContent
      .mockRejectedValueOnce({ status: 429, message: 'Rate limit RPM temporarily exceeded' })
      .mockRejectedValueOnce({ status: 503, message: 'Temporary upstream outage' })
      .mockResolvedValueOnce({ text: JSON.stringify(VALID_SUMMARY) });

    const res = await request(app)
      .post(`/api/papers/${samplePaper._id}/summary`)
      .set('Authorization', `Bearer ${tokenAlice}`);

    expect(res.status).toBe(200);
    expect(mockGenerateContent).toHaveBeenCalledTimes(3);
    expect(axios.post).not.toHaveBeenCalled();
  });

  test('7. Retry exhaustion triggers Groq fallback, or fails cleanly when fallback unavailable', async () => {
    process.env.AI_FALLBACK_PROVIDER = 'none';
    mockGenerateContent.mockRejectedValue({ status: 503, message: 'Service unavailable' });

    const failRes = await request(app)
      .post(`/api/papers/${samplePaper._id}/summary`)
      .set('Authorization', `Bearer ${tokenAlice}`);

    expect(failRes.status).toBe(503);
    expect(mockGenerateContent).toHaveBeenCalledTimes(3); // 1 initial + 2 retries
    expect(failRes.body.summaryStatus).toBe('FAILED');
  });

  test('8. Cached completed summary returns immediately without extra AI calls unless forceRegenerate=true', async () => {
    mockGenerateContent.mockResolvedValue({ text: JSON.stringify(VALID_SUMMARY) });

    const first = await request(app)
      .post(`/api/papers/${samplePaper._id}/summary`)
      .set('Authorization', `Bearer ${tokenAlice}`);
    expect(first.status).toBe(200);
    expect(first.body.cached).toBe(false);

    const second = await request(app)
      .post(`/api/papers/${samplePaper._id}/summary`)
      .set('Authorization', `Bearer ${tokenAlice}`);
    expect(second.status).toBe(200);
    expect(second.body.cached).toBe(true);
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);

    const regen = await request(app)
      .post(`/api/papers/${samplePaper._id}/summary`)
      .set('Authorization', `Bearer ${tokenAlice}`)
      .send({ forceRegenerate: true });
    expect(regen.status).toBe(200);
    expect(regen.body.cached).toBe(false);
    expect(mockGenerateContent).toHaveBeenCalledTimes(2);
  });

  test('9. Duplicate concurrent summary requests are rejected with 409', async () => {
    process.env.AI_REQUEST_TIMEOUT_MS = '5000';
    let releaseFirst = null;
    mockGenerateContent.mockImplementation(
      () => new Promise((resolve) => { releaseFirst = () => resolve({ text: JSON.stringify(VALID_SUMMARY) }); })
    );

    const req1Promise = request(app)
      .post(`/api/papers/${samplePaper._id}/summary`)
      .set('Authorization', `Bearer ${tokenAlice}`)
      .then((res) => res);

    // Wait deterministically until req1 enters mockGenerateContent
    while (!releaseFirst) {
      await new Promise((r) => setTimeout(r, 10));
    }

    const req2 = await request(app)
      .post(`/api/papers/${samplePaper._id}/summary`)
      .set('Authorization', `Bearer ${tokenAlice}`);

    expect(req2.status).toBe(409);
    expect(req2.body.summaryStatus).toBe('GENERATING');

    releaseFirst();
    const res1 = await req1Promise;
    expect(res1.status).toBe(200);
  });

  test('10. Research Gap Analysis uses Gemini and falls back cleanly to Groq + persists to MongoDB', async () => {
    // Gemini 504 -> falls back to Groq -> persists GapResult
    mockGenerateContent.mockRejectedValue({ status: 504, message: 'DEADLINE_EXCEEDED' });
    axios.post.mockResolvedValueOnce({
      data: {
        model: 'openai/gpt-oss-120b',
        choices: [{ message: { content: JSON.stringify(VALID_GAP_PAYLOAD) } }],
      },
    });

    const gapRes = await request(app)
      .post(`/api/projects/${projectAliceId}/gaps/analyze`)
      .set('Authorization', `Bearer ${tokenAlice}`);

    expect(gapRes.status).toBe(200);
    expect(gapRes.body.provider).toBe('groq');
    expect(gapRes.body.fallbackUsed).toBe(true);
    expect(gapRes.body.gapCount).toBe(1);

    const savedGaps = await GapResult.find({ projectId: projectAliceId });
    expect(savedGaps).toHaveLength(1);
    expect(savedGaps[0].title).toBe('Cross-Lingual Generalization Gap');
  });

  test('11. Firebase user ownership blocks cross-user access to summary and gap analysis', async () => {
    const crossSummary = await request(app)
      .post(`/api/papers/${samplePaper._id}/summary`)
      .set('Authorization', `Bearer ${tokenBob}`);
    expect([403, 404]).toContain(crossSummary.status);

    const crossGap = await request(app)
      .post(`/api/projects/${projectAliceId}/gaps/analyze`)
      .set('Authorization', `Bearer ${tokenBob}`);
    expect(crossGap.status).toBe(403);
  });

  test('12. validateConfiguration reports non-secret provider readiness accurately', () => {
    const cfg = aiService.validateConfiguration();
    expect(cfg.valid).toBe(true);
    expect(cfg.primaryProvider).toBe('gemini');
    expect(cfg.fallbackProvider).toBe('groq');
    expect(JSON.stringify(cfg)).not.toContain(process.env.GEMINI_API_KEY);
    expect(JSON.stringify(cfg)).not.toContain(process.env.GROQ_API_KEY);
  });
});
