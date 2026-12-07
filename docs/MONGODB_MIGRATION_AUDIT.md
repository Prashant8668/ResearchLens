# PHASE 5 – MONGODB MIGRATION & DATABASE AUDIT

**Project:** ResearchLens  
**Date:** 2026-12-05  
**Scope:** Full read-only database, storage, query, and service dependency audit prior to migrating completely to persistent MongoDB + Mongoose.

---

## 1. Executive Summary

- **Current Runtime Database:** ResearchLens already uses **Mongoose (`^8.24.5`)** models in Express, **not** Supabase or PostgreSQL. However, because `MONGODB_URI` is unset in `server/.env`, `server/src/index.js` starts in **`mongodb-memory-server` (`^9.5.0`, binary `7.0.14`) fallback mode**, restoring and saving JSON snapshots via `server/db_backup.json` (`7,288,172` bytes) every 30 seconds.
- **Installed Local MongoDB Service Discovered:** Windows service `MongoDB` (**MongoDB Community Server v9.0.4**, `StartMode: Auto`, `State: Running`) is already installed and listening on `127.0.0.1:27017` (`admin`, `config`, `local` databases present; no `researchlens` database created yet).
- **Supabase / PostgreSQL Status:** Zero Supabase or SQL dependencies exist in runtime code. Only unused template variables in root `.env.example` and historical architecture notes in `docs/` mention Supabase/PostgreSQL.
- **File & Report Storage:** Uploaded PDFs (`590` files, `129,964,557` bytes / ~123.94 MB) are stored locally in `uploads/` via Multer with UUID filenames — **not** in Supabase Storage and **not** as BSON blobs in MongoDB. PDF reports are generated client-side on demand by `jsPDF`.

---

## 2. Current Database Provider & Startup Flow

**Source Evidence:** `server/src/index.js` (lines 15–104), `server/package.json`, `server/.env`

1. `server/src/index.js` checks `process.env.MONGODB_URI`:
   - If set and reachable, connects via `mongoose.connect(process.env.MONGODB_URI)`.
   - Otherwise (`MONGODB_URI` currently unset in `server/.env`), spins up an ephemeral `MongoMemoryServer` (`7.0.14`), connects Mongoose, and bulk-inserts `server/db_backup.json` via `db.collection(colName).insertMany(convertedDocs)`, casting `_id`, `userId`, `projectId`, and `paperId` strings to `mongoose.Types.ObjectId`.
2. Once `app.listen(PORT)` succeeds, a 30-second interval (`saveBackupSnapshot`) plus `SIGINT`/`SIGTERM` shutdown hooks dump all collections back to `server/db_backup.json`.
3. **Host MongoDB Check (`Get-CimInstance Win32_Service` & `mongoose` probe):**
   - Service `MongoDB` (`"C:\Program Files\MongoDB\Server\9.0\bin\mongod.exe" --config "C:\Program Files\MongoDB\Server\9.0\bin\mongod.cfg" --service`) is `Running` on `127.0.0.1:27017` (version `9.0.4`).

---

## 3. Supabase & PostgreSQL Dependency Audit

Full codebase scan across `client/`, `server/`, `nlp-service/`, root config, and `docs/`:

| Category | Findings | File Paths & Evidence |
| :--- | :--- | :--- |
| **PostgreSQL / SQL / Supabase Packages** | **None (0 packages)** | Absent from `server/package.json`, `client/package.json`, and `nlp-service/requirements.txt` (no `@supabase/supabase-js`, `pg`, `prisma`, `sequelize`, `drizzle-orm`, `knex`, `sqlite3`) |
| **SQL / Migration / Schema Files** | **None (0 files)** | No `.sql`, `.prisma`, or `supabase/` directory exists in workspace |
| **Supabase Storage / PostgREST Calls** | **None (0 calls)** | Zero SDK imports or HTTP calls in `client/src/`, `server/src/`, or `nlp-service/` |
| **Obsolete Env Placeholders** | **3 unused keys** | `.env.example` (lines 5–7): `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` |
| **Historical Planning Docs** | **Documentation only** | `docs/ARCHITECTURE_DECISIONS.md` and `docs/IMPLEMENTATION_PLAN.md` discussed Supabase PostgreSQL vs MongoDB before MongoDB/Mongoose was implemented |

*(Per Phase 5 rules, `.env.example` and historical docs remain unmodified in this audit phase.)*

---

## 4. Existing MongoDB / Mongoose Implementation & Data Inventory

### A. Active Mongoose Models (`server/src/models/`) vs `server/db_backup.json`

| Mongoose Model | File Path | Actual Mongo Collection (`model.collection.name`) | Docs in `server/db_backup.json` | Key Fields & References |
| :--- | :--- | :--- | :---: | :--- |
| `User` | `server/src/models/User.js` | `users` | `8` | `email` (unique), `name`, `firebaseUid` (unique, sparse), `authProvider` (`'local' \| 'firebase'`). *(Historical docs in `db_backup.json` still hold legacy `password` strings not present in active Mongoose schema.)* |
| `Project` | `server/src/models/Project.js` | `projects` | `12` | `userId` (`ObjectId` ref `User`), `name`, `domain`, `status`, `gapAnalysisStatus`, `gapAnalysisError`, `lastGapAnalysisAt`, `gapCount`, `recommendationCount`, `lastRecommendationAnalysisAt` |
| `Paper` | `server/src/models/Paper.js` | `paper` *(note singular!)* | `24` | `projectId` (`ObjectId` ref `Project`), `title`, `authors[]`, `abstract`, `publicationYear`, `originalFilename`, `storedFilename`, `fileSizeBytes`, `status`, `processingError`, `extractedText` |
| `PaperAnalysis` | `server/src/models/PaperAnalysis.js` | `paperanalyses` | `24` | `paperId` (unique ref `Paper`), `projectId` (ref `Project`), `extractedKeywords[]`, `keywordsExtractedAt`, `structuredSummary{}`, `aiProvider`, `summaryStatus`, `summaryError`, legacy `summary`, `methodology`, `limitations[]` |
| `SimilarityResult` | `server/src/models/SimilarityResult.js` | `similarityresults` | `3` | `projectId` (ref `Project`), `targetTopic`, `researchIdea`, `overallSimilarityScore`, `similarityScore`, `interpretation`, `statusBadge`, `matchingKeywords[]`, `similarPapers[]`, `thresholdsUsed{}`, `rawResults` |
| `TrendResult` | `server/src/models/TrendResult.js` | `trendresults` | `31` | `projectId` (ref `Project`), `topic`, `yearlyData[]`, `growthTrend`, `status`, `insight` |
| `GapResult` | `server/src/models/GapResult.js` | `gapresults` | `14` | `projectId` (ref `Project`), `title`, `topic`, `category`, `gapType`, `description`, `whyItMatters`, `suggestedDirection`, `supportingPapers[]`, `confidenceScore`, `confidenceRationale`, `dataLimitations`, `isPotentialGap` |
| `Recommendation` | `server/src/models/Recommendation.js` | `recommendations` | `12` | `projectId` (ref `Project`), `title`, `researchDirection`, `researchQuestion`, `targetTopic`, `groundingLevel`, `methodologyDetails{}`, `possibleMethodology`, `expectedContribution`, `whyRecommended`, `limitations`, `supportingGaps[]`, `evidenceExcerpts[]`, `supportingPapers[]`, `sourceType`, `priority`, `provenance{}` |
| `PlagiarismScan` | `server/src/models/PlagiarismScan.js` | `plagiarismscans` | `29` | `projectId`, `userId` (ref `User`), `submittedPaperId` (ref `Paper`), `paperTitle`, `originalFilename`, `comparisonScope`, `comparisonMode`, `selectedPapers[]`, `pairwiseComparisons[]`, `matchingPassages[]`, `candidateSources[]`, `matchPercentage`, `exclusions{}`, `comparisonSummary{}` |

---

## 5. Controllers, Services & Database Queries Audit

| Module / File | Collections Accessed | Ownership / Access Control Pattern | Key Mongoose Operations |
| :--- | :--- | :--- | :--- |
| `server/src/middleware/authMiddleware.js` | `User` | Verifies Firebase ID token (`firebaseAdmin.verifyFirebaseIdToken`) -> resolves `decoded.uid` via `User.findOne({ firebaseUid })` or verified-email match -> sets `req.user.id = user._id.toString()` | `findOne`, `create`, `save` |
| `server/src/controllers/authController.js` | *(none directly; uses `req.user`)* | Protected by `requireAuth` (`GET /api/auth/me`) | Returns `req.user` |
| `server/src/controllers/projectController.js` | `Project`, `Paper`, `PaperAnalysis`, `SimilarityResult`, `TrendResult`, `GapResult`, `Recommendation` | Queries `{ userId: req.user.id }` or validates `project.userId.toString() === req.user.id.toString()`; `createProject` forces `userId: req.user.id` | `find`, `findById`, `save`, `countDocuments`, `findOne().sort({ updatedAt: -1 })`, `findOneAndUpdate`, `deleteMany`, `insertMany` |
| `server/src/controllers/paperController.js` | `Project`, `Paper`, `PaperAnalysis`, `SimilarityResult`, `GapResult`, `Recommendation`, `TrendResult` | `getOwnedProject` / `getOwnedPaper` validate `project.userId === req.user.id`; cascades paper deletion cleanup across derived analysis collections & unlinks PDF from `uploads/` | `find`, `findById`, `findByIdAndUpdate`, `findOne`, `findOneAndUpdate`, `findByIdAndDelete`, `deleteMany`, `updateMany` |
| `server/src/controllers/gapController.js` & `services/gapAnalysisService.js` | `Project`, `Paper`, `PaperAnalysis`, `GapResult`, `Recommendation` | Controller checks `enforceOwnership(project, req.user.id)` | `findById`, `find`, `countDocuments`, `deleteMany`, `insertMany`, `findByIdAndUpdate` |
| `server/src/controllers/recommendationController.js` & `services/recommendationService.js` | `Project`, `Paper`, `PaperAnalysis`, `GapResult`, `Recommendation` | Controller checks `enforceOwnership(project, req.user.id)` | `findById`, `find`, `countDocuments`, `deleteMany`, `insertMany`, `findByIdAndUpdate` |
| `server/src/controllers/plagiarismController.js` & `services/plagiarismService.js` | `Project`, `Paper`, `PlagiarismScan` | Enforces ownership on `projectId` and stores `userId` (`ObjectId`) on every `PlagiarismScan` | `findById`, `findOne`, `find`, `save`, `findByIdAndUpdate`, `findOneAndDelete` |

---

## 6. Storage Responsibilities & File Handling Audit

| Responsibility | Current Implementation | Provider / Location | Notes |
| :--- | :--- | :--- | :--- |
| **Application Structured Data & Extracted Text** | Mongoose ODM -> `MongoMemoryServer` + `server/db_backup.json` | Local memory + JSON dump (Target: MongoDB `researchlens` DB) | Stores metadata, `extractedText`, keywords, summaries, similarity, plagiarism evidence, trends, gaps, recommendations |
| **Uploaded PDF Files** | `multer.diskStorage` (`server/src/middleware/upload.js`) | Local filesystem: `uploads/` (`590` PDFs, `123.94 MB`, UUID filenames, max `25 MB`/file) | MongoDB should **not** store raw PDF binary blobs in BSON documents (16 MB BSON limit); keep `uploads/` disk storage (with `storedFilename` in MongoDB) |
| **Plagiarism Draft PDF Uploads** | Temporary upload via `upload.js` + `plagiarismController.js` | Local filesystem (`uploads/`) + `PlagiarismScan` document | Same local storage pipeline |
| **AI-Generated Reports (`GeneratedReport`)** | Dynamic JSON aggregation (`projectController.getReport`) -> client-side PDF (`client/src/utils/generatePdfReport.js` using `jsPDF`) | Browser client memory (downloaded locally on demand) | Currently no server-side PDF report files or `GeneratedReport` collection exist |
| **Authentication Identity & Credentials** | Firebase Authentication (`research-lens-16f39`) + `firebase-admin` | Google Firebase Auth (`client/src/config/firebase.js`, `server/src/config/firebaseAdmin.js`) | Passwords/OAuth sessions remain 100% in Firebase; MongoDB stores only identity profile linkage (`firebaseUid`, `email`, `name`) |
| **Python FastAPI NLP Service** | Stateless REST endpoints (`/health`, `/process-pdf`, `/extract-keywords`, `/similarity`) | `nlp-service/app/main.py` (`fastapi`, `pymupdf`, `winocr`, `nltk`, `scikit-learn`) | Zero database connections; reads PDF from local `upload_dir` path passed by Express and returns JSON |
