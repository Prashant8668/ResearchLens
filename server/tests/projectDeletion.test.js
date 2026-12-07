/**
 * Project Delete Functionality Tests
 * Covers auth, ownership/spoofing prevention, cascading child deletion,
 * exclusive vs shared PDF file cleanup, and preservation of unrelated projects.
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
let Project;
let Paper;
let PaperAnalysis;
let SimilarityResult;
let TrendResult;
let GapResult;
let Recommendation;
let PlagiarismScan;
let uploadDir;

let user1Token;
let user2Token;
const tempFilesToCleanup = [];

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create({ binary: { version: '7.0.14' } });
  await mongoose.connect(mongoServer.getUri());

  app = require('../src/app');
  Project = require('../src/models/Project');
  Paper = require('../src/models/Paper');
  PaperAnalysis = require('../src/models/PaperAnalysis');
  SimilarityResult = require('../src/models/SimilarityResult');
  TrendResult = require('../src/models/TrendResult');
  GapResult = require('../src/models/GapResult');
  Recommendation = require('../src/models/Recommendation');
  PlagiarismScan = require('../src/models/PlagiarismScan');
  uploadDir = require('../src/middleware/upload').UPLOAD_DIR;

  user1Token = 'firebase-projdel-u1';
  user2Token = 'firebase-projdel-u2';
  setupFirebaseTokenMock({
    [user1Token]: { uid: 'uid-projdel-1', email: 'projdel1@example.com', name: 'Project Owner One', email_verified: true },
    [user2Token]: { uid: 'uid-projdel-2', email: 'projdel2@example.com', name: 'Project Owner Two', email_verified: true },
  });

  await request(app).get('/api/auth/me').set('Authorization', `Bearer ${user1Token}`);
  await request(app).get('/api/auth/me').set('Authorization', `Bearer ${user2Token}`);
});

afterAll(async () => {
  for (const filePath of tempFilesToCleanup) {
    try {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch {}
  }
  await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
});

describe('DELETE /api/projects/:id — Secure Project Deletion', () => {
  test('Rejects unauthenticated request with 401 and nonexistent/malformed IDs with 404', async () => {
    const fakeId = new mongoose.Types.ObjectId().toString();

    const noAuthRes = await request(app).delete(`/api/projects/${fakeId}`);
    expect(noAuthRes.status).toBe(401);

    const notFoundRes = await request(app)
      .delete(`/api/projects/${fakeId}`)
      .set('Authorization', `Bearer ${user1Token}`);
    expect(notFoundRes.status).toBe(404);

    const malformedRes = await request(app)
      .delete('/api/projects/not-a-valid-object-id')
      .set('Authorization', `Bearer ${user1Token}`);
    expect(malformedRes.status).toBe(404);
  });

  test('Prevents cross-user deletion even with userId spoofing and preserves target project', async () => {
    const createRes = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${user1Token}`)
      .send({ name: 'User1 Protected Project', domain: 'Security' });
    expect(createRes.status).toBe(201);
    const projectId = createRes.body._id;
    const ownerUserId = createRes.body.userId;

    const spoofDelete = await request(app)
      .delete(`/api/projects/${projectId}?userId=${ownerUserId}`)
      .set('Authorization', `Bearer ${user2Token}`)
      .send({ userId: ownerUserId });

    expect(spoofDelete.status).toBe(403);
    const stillExists = await Project.findById(projectId);
    expect(stillExists).not.toBeNull();
  });

  test('Deletes project with associated papers, all analysis collections, and exclusive PDF files while leaving unrelated projects intact', async () => {
    const pTargetRes = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${user1Token}`)
      .send({ name: 'Project To Delete', domain: 'NLP' });
    const targetId = pTargetRes.body._id;

    const pKeepRes = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${user1Token}`)
      .send({ name: 'Unrelated Intact Project', domain: 'Vision' });
    const keepId = pKeepRes.body._id;

    const exclusivePdfName = `test_projdel_excl_${Date.now()}.pdf`;
    const keepPdfName = `test_projdel_keep_${Date.now()}.pdf`;
    const exclusivePdfPath = path.join(uploadDir, exclusivePdfName);
    const keepPdfPath = path.join(uploadDir, keepPdfName);
    fs.writeFileSync(exclusivePdfPath, Buffer.from('%PDF-1.4\n%%EOF'));
    fs.writeFileSync(keepPdfPath, Buffer.from('%PDF-1.4\n%%EOF'));
    tempFilesToCleanup.push(exclusivePdfPath, keepPdfPath);

    const targetPaper = await Paper.create({
      projectId: targetId,
      originalFilename: 'target.pdf',
      storedFilename: exclusivePdfName,
      status: 'COMPLETED',
      extractedText: 'Sample text for cascade delete test.',
    });
    const keepPaper = await Paper.create({
      projectId: keepId,
      originalFilename: 'keep.pdf',
      storedFilename: keepPdfName,
      status: 'COMPLETED',
      extractedText: 'Keep this paper intact.',
    });

    await PaperAnalysis.create({
      paperId: targetPaper._id,
      projectId: targetId,
      extractedKeywords: [{ term: 'transformer', score: 2.1, rank: 1 }],
      summaryStatus: 'COMPLETED',
    });
    await PaperAnalysis.create({
      paperId: keepPaper._id,
      projectId: keepId,
      extractedKeywords: [{ term: 'vision', score: 1.9, rank: 1 }],
      summaryStatus: 'COMPLETED',
    });

    await SimilarityResult.create({
      projectId: targetId,
      targetTopic: 'Sparse Attention',
      overallSimilarityScore: 22,
    });
    await TrendResult.create({
      projectId: targetId,
      topic: 'transformer',
      growthTrend: 'Stable',
    });
    await GapResult.create({
      projectId: targetId,
      title: 'Memory Scaling Gap',
      topic: 'transformer',
      description: 'Memory bottleneck observed across extended sequence benchmarks.',
      whyItMatters: 'Prevents scaling long-context reasoning beyond 128k tokens.',
      suggestedDirection: 'Benchmark quantized sparse KV routing under multi-node setups.',
      category: 'Empirical / Evaluation',
      gapType: 'Explicit Gap',
    });
    await Recommendation.create({
      projectId: targetId,
      title: 'Sparse KV Compression',
      researchDirection: 'Sub-linear attention caches',
      researchQuestion: 'How do quantized KV caches scale?',
      possibleMethodology: 'Controlled empirical ablation across 32k to 128k contexts.',
      expectedContribution: 'Lower memory footprint without perplexity regression.',
      whyRecommended: 'Directly mitigates memory scaling limits in transformer inference.',
    });
    await PlagiarismScan.create({
      projectId: targetId,
      userId: pTargetRes.body.userId,
      paperTitle: 'Draft Scan',
      originalFilename: 'draft.pdf',
      status: 'COMPLETED',
    });

    const delRes = await request(app)
      .delete(`/api/projects/${targetId}`)
      .set('Authorization', `Bearer ${user1Token}`);

    expect(delRes.status).toBe(200);
    expect(delRes.body.success).toBe(true);
    expect(delRes.body.deletedCounts.papers).toBe(1);
    expect(delRes.body.deletedCounts.paperAnalyses).toBe(1);
    expect(delRes.body.deletedCounts.similarityResults).toBe(1);
    expect(delRes.body.deletedCounts.trendResults).toBe(1);
    expect(delRes.body.deletedCounts.gapResults).toBe(1);
    expect(delRes.body.deletedCounts.recommendations).toBe(1);
    expect(delRes.body.deletedCounts.plagiarismScans).toBe(1);
    expect(delRes.body.deletedCounts.filesRemoved).toBe(1);

    // Target records and exclusive file are gone
    expect(await Project.findById(targetId)).toBeNull();
    expect(await Paper.countDocuments({ projectId: targetId })).toBe(0);
    expect(await PaperAnalysis.countDocuments({ projectId: targetId })).toBe(0);
    expect(await SimilarityResult.countDocuments({ projectId: targetId })).toBe(0);
    expect(await TrendResult.countDocuments({ projectId: targetId })).toBe(0);
    expect(await GapResult.countDocuments({ projectId: targetId })).toBe(0);
    expect(await Recommendation.countDocuments({ projectId: targetId })).toBe(0);
    expect(await PlagiarismScan.countDocuments({ projectId: targetId })).toBe(0);
    expect(fs.existsSync(exclusivePdfPath)).toBe(false);

    // Unrelated project, analysis, and disk file remain completely intact
    expect(await Project.findById(keepId)).not.toBeNull();
    expect(await Paper.countDocuments({ projectId: keepId })).toBe(1);
    expect(await PaperAnalysis.countDocuments({ projectId: keepId })).toBe(1);
    expect(fs.existsSync(keepPdfPath)).toBe(true);
  });

  test('Preserves shared PDF file on disk until the last referencing project is deleted', async () => {
    const p1Res = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${user1Token}`)
      .send({ name: 'Shared File Project A', domain: 'AI' });
    const p2Res = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${user2Token}`)
      .send({ name: 'Shared File Project B', domain: 'AI' });

    const sharedFilename = `test_shared_pdf_${Date.now()}.pdf`;
    const sharedPath = path.join(uploadDir, sharedFilename);
    fs.writeFileSync(sharedPath, Buffer.from('%PDF-1.4\n%%EOF'));
    tempFilesToCleanup.push(sharedPath);

    await Paper.create({
      projectId: p1Res.body._id,
      originalFilename: 'shared.pdf',
      storedFilename: sharedFilename,
      status: 'COMPLETED',
    });
    await Paper.create({
      projectId: p2Res.body._id,
      originalFilename: 'shared.pdf',
      storedFilename: sharedFilename,
      status: 'COMPLETED',
    });

    // Delete first project: DB records removed, shared disk file MUST survive
    const del1 = await request(app)
      .delete(`/api/projects/${p1Res.body._id}`)
      .set('Authorization', `Bearer ${user1Token}`);
    expect(del1.status).toBe(200);
    expect(del1.body.deletedCounts.filesRemoved).toBe(0);
    expect(fs.existsSync(sharedPath)).toBe(true);

    // Delete second project: last reference gone, disk file is safely removed
    const del2 = await request(app)
      .delete(`/api/projects/${p2Res.body._id}`)
      .set('Authorization', `Bearer ${user2Token}`);
    expect(del2.status).toBe(200);
    expect(del2.body.deletedCounts.filesRemoved).toBe(1);
    expect(fs.existsSync(sharedPath)).toBe(false);
  });
});
