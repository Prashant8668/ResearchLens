/**
 * Summary Generation Reliability — Groq Primary (openai/gpt-oss-120b) & Gemini Secondary Fallback
 * Verifies:
 *  - Summary Generation uses Groq (openai/gpt-oss-120b) primary even while AI_PROVIDER=gemini
 *  - Token usage & enriched structured fields persisted in MongoDB PaperAnalysis
 *  - Groq 429 rate-limit / quota -> Gemini fallback
 *  - Groq timeout -> Gemini fallback
 *  - Both Groq and Gemini unavailable -> bounded error (no indefinite retry)
 *  - Permanent 401 credential failure -> fails immediately without retry/key leak
 *  - Cached COMPLETED summary returned without AI calls
 *  - Failed regeneration preserves previously COMPLETED cached summary in MongoDB
 *  - Long text chunking + consolidation & token aggregation
 *  - Firebase ownership + 409 duplicate concurrent request guard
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
const aiService = require('../src/services/aiService');
const { setupFirebaseTokenMock } = require('./helpers/firebaseTestAuth');

let mongoServer;
const tokenOwner = 'fb-sum-groq-owner';
const tokenOther = 'fb-sum-groq-other';
let ownerId;
let projectId;
let samplePaper;

const FULL_GROQ_SUMMARY = {
  researchTitle: 'Sub-Quadratic Sparse Attention for Long-Context Academic Retrieval',
  researchProblem: 'Standard dense self-attention scales quadratically with document length.',
  objective: 'Achieve sub-quadratic retrieval memory without losing ranking recall.',
  methodology: 'Block-sparse windowed self-attention integrated into a dense bi-encoder retriever.',
  datasetContext: '12,000 English-only ArXiv CS papers up to 8K tokens.',
  keyFindings: [
    'Reduced GPU memory consumption by 61% compared with dense attention',
    'Maintained 98.4% recall@10 on academic retrieval benchmarks',
  ],
  conclusion: 'Block-sparse windowed attention provides practical long-context academic search.',
  limitations: ['Fixed block size sensitivity', 'Evaluated on English-only CS corpus'],
  futureScope: ['Adaptive block sizing', 'Multilingual citation graph pretraining'],
};

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create({ binary: { version: '7.0.14' } });
  await mongoose.connect(mongoServer.getUri());

  setupFirebaseTokenMock({
    [tokenOwner]: { uid: 'uid-sum-groq-owner', email: 'sum.owner@example.com', name: 'Owner', email_verified: true },
    [tokenOther]: { uid: 'uid-sum-groq-other', email: 'sum.other@example.com', name: 'Other', email_verified: true },
  });

  const meOwner = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${tokenOwner}`);
  await request(app).get('/api/auth/me').set('Authorization', `Bearer ${tokenOther}`);
  ownerId = new mongoose.Types.ObjectId(meOwner.body.user.id);

  const proj = await Project.create({ name: 'Groq Summary Suite', domain: 'IR', userId: ownerId });
  projectId = proj._id.toString();
});

afterAll(async () => {
  await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
});

beforeEach(async () => {
  await Promise.all([Paper.deleteMany({}), PaperAnalysis.deleteMany({})]);
  jest.clearAllMocks();
  mockGenerateContent.mockReset();
  axios.post.mockReset();

  samplePaper = await Paper.create({
    projectId,
    originalFilename: 'sparse_attention.pdf',
    storedFilename: 'uuid-sparse-attention.pdf',
    fileSizeBytes: 15360,
    status: 'COMPLETED',
    title: 'Sub-Quadratic Sparse Attention',
    extractedText:
      'Standard self-attention scales quadratically with document length. We evaluate block-sparse attention on 12,000 ArXiv papers reducing GPU memory by 61% while maintaining 98.4% recall@10.',
  });

  // Omit AI_PROVIDER override so getSummaryProvider defaults to Groq primary -> Gemini fallback
  // while getActiveProvider() stays gemini for non-summary features
  delete process.env.AI_PROVIDER;
  process.env.AI_FALLBACK_PROVIDER = 'gemini';
  process.env.GROQ_API_KEY = 'gsk_test_groq_primary_key_12345';
  process.env.GROQ_MODEL = 'openai/gpt-oss-120b';
  process.env.GEMINI_API_KEY = 'AIzaTestGeminiFallbackKey123456789012345';
  process.env.GEMINI_MODEL = 'gemini-3-flash-preview';
  process.env.AI_REQUEST_TIMEOUT_MS = '250';
  process.env.AI_MAX_RETRIES = '1';
  process.env.AI_RETRY_BASE_DELAY_MS = '5';
  process.env.AI_MAX_RETRY_DURATION_MS = '200';
});

afterEach(() => {
  delete process.env.GROQ_API_KEY;
  delete process.env.GROQ_MODEL;
  delete process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_MODEL;
  process.env.AI_PROVIDER = 'gemini';
  process.env.AI_FALLBACK_PROVIDER = 'none';
});

describe('Summary Generation — Groq Primary (openai/gpt-oss-120b) + Gemini Secondary Fallback', () => {
  test('1. Summary uses Groq (openai/gpt-oss-120b) primary even while general AI_PROVIDER remains gemini', async () => {
    expect(aiService.getActiveProvider()).toBe('gemini');
    expect(aiService.getSummaryProvider()).toBe('groq');
    expect(aiService.getSummaryModel()).toBe('openai/gpt-oss-120b');

    axios.post.mockResolvedValueOnce({
      data: {
        model: 'openai/gpt-oss-120b',
        choices: [{ message: { content: JSON.stringify(FULL_GROQ_SUMMARY) } }],
        usage: {
          prompt_tokens: 240,
          completion_tokens: 510,
          total_tokens: 750,
          completion_tokens_details: { reasoning_tokens: 120 },
        },
      },
    });

    const res = await request(app)
      .post(`/api/papers/${samplePaper._id}/summary`)
      .set('Authorization', `Bearer ${tokenOwner}`);

    expect(res.status).toBe(200);
    expect(axios.post).toHaveBeenCalledTimes(1);
    expect(mockGenerateContent).not.toHaveBeenCalled();

    const [url, body] = axios.post.mock.calls[0];
    expect(url).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect(body.model).toBe('openai/gpt-oss-120b');

    expect(res.body.aiProvider).toBe('groq');
    expect(res.body.aiModel).toBe('openai/gpt-oss-120b');
    expect(res.body.fallbackUsed).toBe(false);
    expect(res.body.cached).toBe(false);
    expect(res.body.tokenUsage).toEqual({
      promptTokens: 240,
      completionTokens: 510,
      totalTokens: 750,
      reasoningTokens: 120,
    });
    expect(res.body.structuredSummary.researchTitle).toBe(FULL_GROQ_SUMMARY.researchTitle);
    expect(res.body.structuredSummary.datasetContext).toBe(FULL_GROQ_SUMMARY.datasetContext);
    expect(res.body.structuredSummary.conclusion).toBe(FULL_GROQ_SUMMARY.conclusion);
    expect(res.body.structuredSummary.futureScope).toEqual(FULL_GROQ_SUMMARY.futureScope);

    const saved = await PaperAnalysis.findOne({ paperId: samplePaper._id });
    expect(saved.summaryStatus).toBe('COMPLETED');
    expect(saved.aiProvider).toBe('groq');
    expect(saved.aiModel).toBe('openai/gpt-oss-120b');
    expect(saved.tokenUsage.totalTokens).toBe(750);
  });

  test('2. Groq 429 rate-limit automatically falls back to Gemini and persists metadata', async () => {
    axios.post.mockRejectedValue({
      response: {
        status: 429,
        data: { error: { message: 'Rate limit exceeded for openai/gpt-oss-120b', code: 'rate_limit_exceeded' } },
      },
    });

    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify(FULL_GROQ_SUMMARY),
      usageMetadata: { promptTokenCount: 220, candidatesTokenCount: 380, totalTokenCount: 600 },
    });

    const res = await request(app)
      .post(`/api/papers/${samplePaper._id}/summary`)
      .set('Authorization', `Bearer ${tokenOwner}`);

    expect(res.status).toBe(200);
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
    expect(res.body.aiProvider).toBe('gemini');
    expect(res.body.aiModel).toBe('gemini-3-flash-preview');
    expect(res.body.fallbackUsed).toBe(true);
    expect(res.body.primaryProvider).toBe('groq');
    expect(res.body.fallbackReason).toMatch(/rate limit/i);
    expect(res.body.tokenUsage.totalTokens).toBe(600);
  });

  test('3. Groq timeout triggers AbortController abort and falls back cleanly to Gemini', async () => {
    axios.post.mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve({ data: {} }), 2000))
    );

    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify(FULL_GROQ_SUMMARY),
      usageMetadata: { promptTokenCount: 210, candidatesTokenCount: 340, totalTokenCount: 550 },
    });

    const res = await request(app)
      .post(`/api/papers/${samplePaper._id}/summary`)
      .set('Authorization', `Bearer ${tokenOwner}`);

    expect(res.status).toBe(200);
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
    expect(res.body.aiProvider).toBe('gemini');
    expect(res.body.fallbackUsed).toBe(true);
    expect(res.body.fallbackReason).toMatch(/timed out/i);
  });

  test('4. Both Groq and Gemini unavailable fails cleanly with meaningful error and bounded retries', async () => {
    axios.post.mockRejectedValue({
      response: { status: 429, data: { error: { message: 'Groq quota exhausted' } } },
    });
    mockGenerateContent.mockRejectedValue({
      status: 429,
      message: 'RESOURCE_EXHAUSTED: Gemini daily quota exhausted',
    });

    const res = await request(app)
      .post(`/api/papers/${samplePaper._id}/summary`)
      .set('Authorization', `Bearer ${tokenOwner}`);

    expect(res.status).toBe(429);
    expect(res.body.summaryStatus).toBe('FAILED');
    expect(res.body.error).toMatch(/Primary provider \(Groq\) failed.*Fallback provider \(Gemini\) also failed/i);
    expect(res.body.error).not.toContain(process.env.GROQ_API_KEY);
    expect(res.body.error).not.toContain(process.env.GEMINI_API_KEY);
  });

  test('5. Groq 401 invalid API key fails immediately without retry, fallback, or key exposure', async () => {
    const secretKey = process.env.GROQ_API_KEY;
    axios.post.mockRejectedValueOnce({
      response: { status: 401, data: { error: { message: `Invalid key ${secretKey}` } } },
    });

    const res = await request(app)
      .post(`/api/papers/${samplePaper._id}/summary`)
      .set('Authorization', `Bearer ${tokenOwner}`);

    expect(res.status).toBe(401);
    expect(axios.post).toHaveBeenCalledTimes(1);
    expect(mockGenerateContent).not.toHaveBeenCalled();
    expect(res.body.error).not.toContain(secretKey);
  });

  test('6. Cached COMPLETED summary returns immediately without invoking Groq or Gemini', async () => {
    await PaperAnalysis.create({
      paperId: samplePaper._id,
      projectId,
      aiProvider: 'groq',
      aiModel: 'openai/gpt-oss-120b',
      tokenUsage: { promptTokens: 200, completionTokens: 300, totalTokens: 500 },
      summaryStatus: 'COMPLETED',
      structuredSummary: {
        ...FULL_GROQ_SUMMARY,
        provider: 'groq',
        model: 'openai/gpt-oss-120b',
        generatedAt: new Date(),
      },
    });

    const res = await request(app)
      .post(`/api/papers/${samplePaper._id}/summary`)
      .set('Authorization', `Bearer ${tokenOwner}`);

    expect(res.status).toBe(200);
    expect(res.body.cached).toBe(true);
    expect(res.body.aiProvider).toBe('groq');
    expect(res.body.aiModel).toBe('openai/gpt-oss-120b');
    expect(res.body.tokenUsage.totalTokens).toBe(500);
    expect(axios.post).not.toHaveBeenCalled();
    expect(mockGenerateContent).not.toHaveBeenCalled();
  });

  test('7. Failed forceRegenerate MUST preserve previously COMPLETED cached summary in MongoDB', async () => {
    await PaperAnalysis.create({
      paperId: samplePaper._id,
      projectId,
      aiProvider: 'groq',
      aiModel: 'openai/gpt-oss-120b',
      summaryStatus: 'COMPLETED',
      structuredSummary: {
        ...FULL_GROQ_SUMMARY,
        provider: 'groq',
        model: 'openai/gpt-oss-120b',
        generatedAt: new Date(),
      },
    });

    axios.post.mockRejectedValue({
      response: { status: 429, data: { error: { message: 'Groq rate limit reached' } } },
    });
    mockGenerateContent.mockRejectedValue({
      status: 503,
      message: 'Gemini temporarily unavailable',
    });

    const res = await request(app)
      .post(`/api/papers/${samplePaper._id}/summary`)
      .set('Authorization', `Bearer ${tokenOwner}`)
      .send({ forceRegenerate: true });

    expect(res.status).toBe(503);
    expect(res.body.existingSummaryPreserved).toBe(true);
    expect(res.body.summaryStatus).toBe('COMPLETED');

    const persisted = await PaperAnalysis.findOne({ paperId: samplePaper._id });
    expect(persisted.summaryStatus).toBe('COMPLETED');
    expect(persisted.summaryError).toBeNull();
    expect(persisted.structuredSummary.researchProblem).toBe(FULL_GROQ_SUMMARY.researchProblem);
  });

  test('8. Long PDF triggers bounded multi-chunk Groq passes and aggregates token usage', async () => {
    const longBody = 'Section on sparse block attention experiments and ablation findings across long sequences. '.repeat(240);
    const chunks = aiService.chunkText(longBody);
    expect(chunks.length).toBeGreaterThan(1);

    axios.post.mockImplementation(async () => ({
      data: {
        model: 'openai/gpt-oss-120b',
        choices: [{ message: { content: JSON.stringify(FULL_GROQ_SUMMARY) } }],
        usage: { prompt_tokens: 100, completion_tokens: 150, total_tokens: 250 },
      },
    }));

    const result = await aiService.generateStructuredSummary(longBody, {
      provider: 'groq',
      fallbackProvider: 'gemini',
      paperTitle: 'Long Context Study',
    });

    expect(result.provider).toBe('groq');
    expect(result.chunksProcessed).toBe(chunks.length);
    // chunks passes + 1 consolidation pass
    expect(axios.post).toHaveBeenCalledTimes(chunks.length + 1);
    expect(result.tokenUsage.totalTokens).toBe((chunks.length + 1) * 250);
  });

  test('9. Firebase ownership isolation & duplicate concurrent summary 409 guard', async () => {
    const unauthRes = await request(app).post(`/api/papers/${samplePaper._id}/summary`);
    expect(unauthRes.status).toBe(401);

    const otherUserRes = await request(app)
      .post(`/api/papers/${samplePaper._id}/summary`)
      .set('Authorization', `Bearer ${tokenOther}`);
    expect([403, 404]).toContain(otherUserRes.status);

    process.env.AI_REQUEST_TIMEOUT_MS = '5000';
    let resolveFirst = null;
    axios.post.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirst = resolve;
        })
    );

    const firstReq = request(app)
      .post(`/api/papers/${samplePaper._id}/summary`)
      .set('Authorization', `Bearer ${tokenOwner}`)
      .then((res) => res);

    while (!resolveFirst) {
      await new Promise((r) => setTimeout(r, 10));
    }

    const duplicateReq = await request(app)
      .post(`/api/papers/${samplePaper._id}/summary`)
      .set('Authorization', `Bearer ${tokenOwner}`);

    expect(duplicateReq.status).toBe(409);

    resolveFirst({
      data: {
        model: 'openai/gpt-oss-120b',
        choices: [{ message: { content: JSON.stringify(FULL_GROQ_SUMMARY) } }],
        usage: { prompt_tokens: 120, completion_tokens: 200, total_tokens: 320 },
      },
    });

    const firstRes = await firstReq;
    expect(firstRes.status).toBe(200);
    expect(firstRes.body.aiProvider).toBe('groq');
  });
});
