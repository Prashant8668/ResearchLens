const path = require('path');
const fs = require('fs');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });

const mongoose = require('mongoose');

const User = require('../models/User');
const Project = require('../models/Project');
const Paper = require('../models/Paper');
const PaperAnalysis = require('../models/PaperAnalysis');
const SimilarityResult = require('../models/SimilarityResult');
const TrendResult = require('../models/TrendResult');
const GapResult = require('../models/GapResult');
const Recommendation = require('../models/Recommendation');
const PlagiarismScan = require('../models/PlagiarismScan');

const ALL_MODELS = [
  User,
  Project,
  Paper,
  PaperAnalysis,
  SimilarityResult,
  TrendResult,
  GapResult,
  Recommendation,
  PlagiarismScan,
];

const COLLECTION_ORDER = [
  'users',
  'projects',
  'paper',
  'paperanalyses',
  'similarityresults',
  'trendresults',
  'gapresults',
  'recommendations',
  'plagiarismscans',
];

function toObjectIdIfValid(val) {
  if (!val) return val;
  if (val instanceof mongoose.Types.ObjectId) return val;
  if (typeof val === 'string' && /^[a-f0-9]{24}$/i.test(val)) {
    return new mongoose.Types.ObjectId(val);
  }
  return val;
}

function toDateIfValid(val) {
  if (!val) return val;
  if (val instanceof Date) return val;
  if (typeof val === 'string') {
    const parsed = new Date(val);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return val;
}

function normalizeDocument(colName, rawDoc, userUidMap) {
  const doc = { ...rawDoc };

  // Convert standard ObjectId keys
  for (const key of ['_id', 'userId', 'projectId', 'paperId', 'submittedPaperId']) {
    if (doc[key]) doc[key] = toObjectIdIfValid(doc[key]);
  }

  // Convert standard Date keys
  for (const key of [
    'createdAt',
    'updatedAt',
    'keywordsExtractedAt',
    'lastGapAnalysisAt',
    'lastRecommendationAnalysisAt',
  ]) {
    if (doc[key]) doc[key] = toDateIfValid(doc[key]);
  }

  if (colName === 'users') {
    // Never migrate or store legacy password hashes
    delete doc.password;
    if (doc.email) doc.email = String(doc.email).trim().toLowerCase();
    if (doc.name) doc.name = String(doc.name).trim();
    doc.authProvider = doc.firebaseUid ? 'firebase' : (doc.authProvider || 'local');
  }

  if (colName === 'projects' || colName === 'plagiarismscans') {
    const uidFromUser = doc.userId ? userUidMap.get(String(doc.userId)) : null;
    if (!doc.firebaseUid && uidFromUser) {
      doc.firebaseUid = uidFromUser;
    }
  }

  if (colName === 'paperanalyses' && doc.structuredSummary?.generatedAt) {
    doc.structuredSummary = {
      ...doc.structuredSummary,
      generatedAt: toDateIfValid(doc.structuredSummary.generatedAt),
    };
  }

  if (colName === 'similarityresults' && Array.isArray(doc.similarPapers)) {
    doc.similarPapers = doc.similarPapers.map((sp) => ({
      ...sp,
      paperId: sp.paperId ? toObjectIdIfValid(sp.paperId) : sp.paperId,
    }));
  }

  if ((colName === 'gapresults' || colName === 'recommendations') && Array.isArray(doc.supportingPapers)) {
    doc.supportingPapers = doc.supportingPapers.map((sp) => ({
      ...sp,
      paperId: sp.paperId ? toObjectIdIfValid(sp.paperId) : sp.paperId,
    }));
  }

  if (colName === 'recommendations') {
    if (Array.isArray(doc.evidenceExcerpts)) {
      doc.evidenceExcerpts = doc.evidenceExcerpts.map((ex) => ({
        ...ex,
        paperId: ex.paperId ? toObjectIdIfValid(ex.paperId) : ex.paperId,
      }));
    }
    if (doc.provenance?.generatedAt) {
      doc.provenance = {
        ...doc.provenance,
        generatedAt: toDateIfValid(doc.provenance.generatedAt),
      };
    }
  }

  if (colName === 'plagiarismscans' && Array.isArray(doc.comparisonSummary?.checkedPapers)) {
    doc.comparisonSummary = {
      ...doc.comparisonSummary,
      checkedPapers: doc.comparisonSummary.checkedPapers.map((cp) => ({
        ...cp,
        id: cp.id ? toObjectIdIfValid(cp.id) : cp.id,
      })),
    };
  }

  return doc;
}

async function runMigration() {
  const mongoUri = (process.env.MONGODB_URI || '').trim();
  if (!mongoUri) {
    throw new Error('MONGODB_URI must be set before running migration.');
  }

  const argSourceIdx = process.argv.indexOf('--source');
  const sourcePath =
    argSourceIdx !== -1 && process.argv[argSourceIdx + 1]
      ? path.resolve(process.argv[argSourceIdx + 1])
      : path.resolve(__dirname, '../../db_backup.json');

  if (!fs.existsSync(sourcePath)) {
    throw new Error(`Backup source file not found: ${sourcePath}`);
  }

  const backupData = JSON.parse(fs.readFileSync(sourcePath, 'utf8'));

  await mongoose.connect(mongoUri, { serverSelectionTimeoutMS: 5000 });
  const db = mongoose.connection.db;
  const dbName = db.databaseName;
  console.log(`[Migration] Connected to MongoDB database: ${dbName}`);
  console.log(`[Migration] Reading source backup: ${sourcePath}`);

  const userUidMap = new Map();
  for (const u of backupData.users || []) {
    if (u._id && u.firebaseUid) {
      userUidMap.set(String(u._id), u.firebaseUid);
    }
  }

  const stats = {};

  for (const colName of COLLECTION_ORDER) {
    const rawDocs = Array.isArray(backupData[colName]) ? backupData[colName] : [];
    const colStats = {
      sourceCount: rawDocs.length,
      insertedCount: 0,
      updatedCount: 0,
      skippedCount: 0,
      errors: [],
    };

    const collection = db.collection(colName);

    for (const rawDoc of rawDocs) {
      try {
        const doc = normalizeDocument(colName, rawDoc, userUidMap);
        const existingById = doc._id ? await collection.findOne({ _id: doc._id }) : null;

        if (existingById) {
          // Idempotent safety: do not blindly overwrite existing production records;
          // only strip any accidentally present legacy password or backfill missing firebaseUid
          if (colName === 'users' && Object.prototype.hasOwnProperty.call(existingById, 'password')) {
            await collection.updateOne({ _id: existingById._id }, { $unset: { password: '' } });
            colStats.updatedCount += 1;
          } else {
            colStats.skippedCount += 1;
          }
          continue;
        }

        if (colName === 'users' && doc.email) {
          const existingByEmail = await collection.findOne({ email: doc.email });
          if (existingByEmail) {
            colStats.skippedCount += 1;
            continue;
          }
        }

        await collection.insertOne(doc);
        colStats.insertedCount += 1;
      } catch (err) {
        colStats.errors.push({
          id: rawDoc?._id ? String(rawDoc._id) : 'unknown',
          message: err.message,
        });
      }
    }

    const destCount = await collection.countDocuments();
    stats[colName] = { ...colStats, destinationCount: destCount };
  }

  // Synchronize all Mongoose model indexes
  const indexSummary = {};
  for (const Model of ALL_MODELS) {
    await Model.syncIndexes();
    const indexes = await Model.collection.indexes();
    indexSummary[Model.modelName] = {
      collection: Model.collection.name,
      indexes: indexes.map((idx) => ({ name: idx.name, key: idx.key, unique: Boolean(idx.unique), sparse: Boolean(idx.sparse) })),
    };
  }

  // Verify security & file integrity invariants
  const usersWithPassword = await db.collection('users').countDocuments({ password: { $exists: true } });

  const uploadsDir = process.env.UPLOAD_DIR
    ? path.resolve(process.env.UPLOAD_DIR)
    : path.resolve(__dirname, '../../../uploads');
  const migratedPapers = await db.collection('paper').find({}, { projection: { storedFilename: 1, originalFilename: 1, status: 1 } }).toArray();
  const missingFiles = [];
  let validFiles = 0;
  for (const p of migratedPapers) {
    if (p.storedFilename && fs.existsSync(path.join(uploadsDir, p.storedFilename))) {
      validFiles += 1;
    } else {
      missingFiles.push({
        paperId: String(p._id),
        storedFilename: p.storedFilename,
        originalFilename: p.originalFilename,
        status: p.status,
      });
    }
  }

  console.log('\n=== MIGRATION SUMMARY ===');
  console.log(JSON.stringify({ dbName, stats, usersWithPassword, uploadsCheck: { totalPapers: migratedPapers.length, validFiles, missingFiles }, indexSummary }, null, 2));

  await mongoose.disconnect();
}

runMigration().catch(async (err) => {
  console.error('[Migration] Fatal error:', err);
  try {
    await mongoose.disconnect();
  } catch (_) {}
  process.exit(1);
});
