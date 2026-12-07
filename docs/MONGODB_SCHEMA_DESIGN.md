# PHASE 5 – TARGET MONGODB & MONGOOSE SCHEMA DESIGN

**Project:** ResearchLens  
**Date:** 2026-12-05  
**Authentication Identity:** Firebase Authentication (`decoded.uid` verified by `firebase-admin`)  
**Target Database:** MongoDB (`researchlens` database on MongoDB Community Server `9.0.4` or MongoDB Atlas via `MONGODB_URI`)

---

## 1. Entity Mapping: Conceptual Entities vs Project Models

The audit shows that ResearchLens already implements 9 active Mongoose models matching its feature modules, with two important architectural observations:
1. **Extracted Keywords + AI Research Summary** share a strict 1:1 relationship with `Paper` and are already co-located in **`PaperAnalysis` (`paperanalyses`)**, avoiding redundant joins and preserving existing controller contracts.
2. **Generated Reports** are currently assembled dynamically by `GET /api/projects/:id/report` and rendered to `.pdf` in browser memory via `jsPDF`, so a separate `GeneratedReport` collection is **not** required unless future requirements add persisted report snapshots/audit logs.

| Requested Conceptual Entity | Concrete Mongoose Model | MongoDB Collection Name | Recommendation |
| :--- | :--- | :--- | :--- |
| `User` | `User` (`server/src/models/User.js`) | `users` | **Retain & Harden** (`firebaseUid` primary lookup, drop legacy password handling) |
| `ResearchProject` | `Project` (`server/src/models/Project.js`) | `projects` | **Retain + Add `firebaseUid` & Index** |
| `ResearchPaper` | `Paper` (`server/src/models/Paper.js`) | `paper` *(preserve existing collection name)* | **Retain + Add Compound Indexes** (keep binary PDFs in `uploads/`) |
| `ExtractedKeyword` + `ResearchSummary` | `PaperAnalysis` (`server/src/models/PaperAnalysis.js`) | `paperanalyses` | **Retain Unified Model** (clean 1:1 per `paperId`, zero unnecessary collection split) |
| `SimilarityAnalysis` | `SimilarityResult` (`server/src/models/SimilarityResult.js`) | `similarityresults` | **Retain + Add Latest-Sort Index** |
| `PlagiarismAnalysis` | `PlagiarismScan` (`server/src/models/PlagiarismScan.js`) | `plagiarismscans` | **Retain + Add `firebaseUid` & Status Indexes** |
| `ResearchTrend` | `TrendResult` (`server/src/models/TrendResult.js`) | `trendresults` | **Retain + Add Compound Index** |
| `ResearchGap` | `GapResult` (`server/src/models/GapResult.js`) | `gapresults` | **Retain + Add Sort Index** |
| `Recommendation` | `Recommendation` (`server/src/models/Recommendation.js`) | `recommendations` | **Retain + Add Sort Index** |
| `GeneratedReport` | *Not currently stored* (`getReport` dynamic + `jsPDF`) | *None (Optional future `generatedreports`)* | **Do Not Create Unneeded Collection** unless server-side report history is requested |

---

## 2. User Identity & Ownership Strategy (`firebaseUid` + `ObjectId`)

- **Authoritative Auth Identifier:** `firebaseUid` (verified from Firebase ID token `decoded.uid` inside `authMiddleware.js`).
- **Foreign Key Preservation:** Existing 12 `Project` records and 29 `PlagiarismScan` records reference `User._id` (`ObjectId`). Keeping `_id: ObjectId` as the internal relational join key while indexing `User.firebaseUid` (`unique: true, sparse: true`) ensures:
  1. Zero breakage across existing APIs (`project.userId`, `plagiarismScan.userId`, ownership checks).
  2. Clean verified-email linking for the 8 pre-Firebase `users` records when they sign in via Firebase (`Google` or email-verified login).
  3. Optional `firebaseUid: { type: String, index: true }` denormalized onto newly created `Project` and `PlagiarismScan` documents for direct UID traceability and auditing.

---

## 3. Detailed Target Mongoose Schemas, Validation & Indexes

### 3.1 `User` (`users`)
- **Fields:**
  - `_id`: `ObjectId` (auto)
  - `firebaseUid`: `String` (`unique: true, sparse: true, index: true, trim: true`)
  - `email`: `String` (`required: true, unique: true, lowercase: true, trim: true`)
  - `name`: `String` (`required: true, trim: true, maxlength: 120`)
  - `authProvider`: `String` (`enum: ['local', 'firebase'], default: 'firebase'`) — `'local'` retained only for historical pre-link records until first verified Firebase sign-in
  - `timestamps`: `createdAt`, `updatedAt`
- **Indexes:** `{ firebaseUid: 1 }` (unique, sparse), `{ email: 1 }` (unique)
- **Security:** `password` field omitted from schema and stripped during migration.

### 3.2 `Project` / `ResearchProject` (`projects`)
- **Fields:**
  - `_id`: `ObjectId`
  - `userId`: `ObjectId` (`ref: 'User', required: true, index: true`)
  - `firebaseUid`: `String` (`index: true, default: null`) *(verified owner UID for audit/direct query)*
  - `name`: `String` (`required: true, trim: true, maxlength: 200`)
  - `domain`: `String` (`default: 'General Research', trim: true`)
  - `status`: `String` (`enum: ['PENDING', 'ANALYZED'], default: 'PENDING'`)
  - `gapAnalysisStatus`: `String` (`enum: ['NOT_STARTED', 'RUNNING', 'COMPLETED', 'FAILED'], default: 'NOT_STARTED'`)
  - `gapAnalysisError`: `String` (`default: null`)
  - `lastGapAnalysisAt`: `Date` (`default: null`)
  - `gapCount`: `Number` (`default: 0, min: 0`)
  - `recommendationCount`: `Number` (`default: 0, min: 0`)
  - `lastRecommendationAnalysisAt`: `Date` (`default: null`)
  - `timestamps`: `true`
- **Indexes:**
  - `{ userId: 1, createdAt: -1 }` (user project dashboard listing)
  - `{ firebaseUid: 1, createdAt: -1 }`

### 3.3 `Paper` / `ResearchPaper` (`paper`)
- **Collection Name Note:** Preserve `'paper'` via `mongoose.model('Paper', paperSchema)` (or explicit 3rd argument `'paper'` so behavior is invariant across Mongoose upgrades and matches existing `db_backup.json` `'paper'` records).
- **Fields:** `projectId` (`ObjectId` ref `Project`, `required: true`), `title`, `authors[]`, `abstract`, `publicationYear` (`Number`, validated optional integer range), `originalFilename` (`required: true`), `storedFilename` (`required: true` — UUID `.pdf` in `uploads/`), `fileSizeBytes` (`Number`, `min: 0`), `status` (`['QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED']`), `processingError`, `extractedText`, `timestamps: true`.
- **Indexes:**
  - `{ projectId: 1, status: 1 }` (fast completed-corpus counts & queries)
  - `{ projectId: 1, createdAt: -1 }`

### 3.4 `PaperAnalysis` (Unified `ExtractedKeyword` + `ResearchSummary`, `paperanalyses`)
- **Fields:**
  - `paperId`: `ObjectId` (`ref: 'Paper', required: true, unique: true`)
  - `projectId`: `ObjectId` (`ref: 'Project', required: true, index: true`)
  - **Keywords:** `extractedKeywords: [{ term: String, score: Number, rank: Number }]`, `keywordsExtractedAt: Date`
  - **Structured AI Summary:** `structuredSummary: { researchProblem, objective, methodology, keyFindings: [String], limitations: [String], model, provider, generatedAt }`, `aiProvider: String`, `summaryStatus: ['NOT_STARTED', 'GENERATING', 'COMPLETED', 'FAILED']`, `summaryError: String`
  - `timestamps`: `true`
- **Indexes:**
  - `{ paperId: 1 }` (unique)
  - `{ projectId: 1, summaryStatus: 1 }`

### 3.5 `SimilarityResult` / `SimilarityAnalysis` (`similarityresults`)
- **Fields:** `projectId` (`ref: 'Project', required: true`), `targetTopic` (`required: true`), `researchIdea`, `overallSimilarityScore` (`0–100`), `similarityScore` (`0–1`), `interpretation` (`['High', 'Moderate', 'Low', 'high', 'moderate', 'low']`), `interpretationText`, `explanation`, `statusBadge`, `matchingKeywords[]`, `totalPapersAnalyzed`, `thresholdsUsed: { high, moderate }`, `similarPapers[]`, `rawResults`, `timestamps: true`.
- **Indexes:**
  - `{ projectId: 1, updatedAt: -1 }` (matches `findOne({ projectId }).sort({ updatedAt: -1 })`)

### 3.6 `PlagiarismScan` / `PlagiarismAnalysis` (`plagiarismscans`)
- **Fields:** `projectId` (`ref: 'Project', required: true`), `userId` (`ref: 'User', required: true`), `firebaseUid` (`String`, indexed), `submittedPaperId` (`ref: 'Paper'`), `paperTitle` (`required: true`), `originalFilename` (`required: true`), `comparisonScope` (`['PROJECT_CORPUS', 'EXTERNAL_SOURCES']`), `status` (`['QUEUED', 'EXTRACTING', 'COMPARING', 'VERIFYING', 'COMPLETED', 'FAILED', 'CANCELLED']`), `progress` (`0–100`), `currentStage`, `error`, `comparisonMode`, `selectedPairs[]`, `paper1Group[]`, `paper2Group[]`, `selectedPapers[]`, `pairwiseComparisons[]`, `totalSubmittedTokens`, `matchedTokens`, `matchPercentage`, `distinctSourceCount`, `matchingPassageCount`, `exclusions{}`, `matchingPassages[]`, `candidateSources[]`, `comparisonSummary{}`, `timestamps: true`.
- **Indexes:**
  - `{ projectId: 1, createdAt: -1 }`
  - `{ userId: 1, status: 1 }` (active concurrent scan guard in `plagiarismController.startScan`)

### 3.7 `TrendResult` / `ResearchTrend` (`trendresults`)
- **Fields:** `projectId` (`ref: 'Project', required: true`), `topic` (`required: true`), `yearlyData: [{ year, count }]`, `growthTrend`, `status`, `insight`, `timestamps: true`.
- **Indexes:**
  - `{ projectId: 1, topic: 1 }`

### 3.8 `GapResult` / `ResearchGap` (`gapresults`)
- **Fields:** `projectId` (`ref: 'Project', required: true`), `title` (`required: true`), `topic` (`required: true`), `category`, `gapType`, `description` (`required: true`), `whyItMatters` (`required: true`), `suggestedDirection` (`required: true`), `supportingPapers[]`, `confidenceScore` (`0–1`), `confidenceRationale`, `dataLimitations`, `isPotentialGap`, `timestamps: true`.
- **Indexes:**
  - `{ projectId: 1, confidenceScore: -1, createdAt: -1 }`

### 3.9 `Recommendation` (`recommendations`)
- **Fields:** `projectId` (`ref: 'Project', required: true`), `title` (`required: true`), `researchDirection`, `researchQuestion` (`required: true`), `targetTopic`, `groundingLevel` (`['EXPLICIT_GAP_GROUNDED', 'CORPUS_INFERRED', 'AI_HYPOTHESIS']`), `methodologyDetails{}`, `possibleMethodology` (`required: true`), `expectedContribution` (`required: true`), `whyRecommended` (`required: true`), `limitations`, `supportingGaps[]`, `evidenceExcerpts[]`, `supportingPapers[]`, `sourceType`, `priority` (`['High', 'Medium', 'Low']`), `provenance{}`, `timestamps: true`.
- **Indexes:**
  - `{ projectId: 1, priority: 1, createdAt: -1 }`

### 3.10 Optional Future Entity: `GeneratedReport` (`generatedreports`)
- **Current Necessity:** **Not needed right now.** `GET /api/projects/:id/report` dynamically joins current project papers, analyses, similarity, trends, gaps, and recommendations, and `client/src/utils/generatePdfReport.js` builds the `.pdf` client-side.
- **If Persisted Audit History Is Added Later:** Store lightweight metadata only (`projectId`, `userId`, `firebaseUid`, `paperId`, `title`, `reportSnapshot` or `checksum`, `createdAt`) with index `{ projectId: 1, userId: 1, createdAt: -1 }` — keeping PDF file bytes client-generated or on disk rather than inside BSON.
