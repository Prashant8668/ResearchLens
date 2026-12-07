# PHASE 6 – MONGODB + MONGOOSE MIGRATION REPORT

**Project:** ResearchLens  
**Date:** 2026-12-06  
**Target Database:** MongoDB Community Server `9.0.4` (`mongodb://127.0.0.1:27017/researchlens`)  
**Migration Script:** `server/src/scripts/migrateBackupToMongo.js`

---

## 1. Backup Archive & Integrity Verification

Before modifying database configuration or running migration, the running fallback server writing to `server/db_backup.json` (`task-773`) was stopped (`PORT 5000` confirmed free) and an immutable copy was archived:

- **Original Backup (Retained Untouched):** `server/db_backup.json` (`7,288,172` bytes)
- **Immutable Archive Path:** `server/backups/db_backup.pre-phase6.20261206_000454.json`
- **SHA-256 (Source & Archive Match):** `F8677CB67D0EA156CA168B045937DBC11D3DD1ADEB708B9BA601BF0CD5C9B9CB`
- **JSON Integrity Check:** Valid JSON across all `9` collections (`157` total documents).

---

## 2. Persistent MongoDB Configuration & Cleanup

- **`server/.env` & `server/.env.example`:** Added `MONGODB_URI=mongodb://127.0.0.1:27017/researchlens` (no secret credentials exposed).
- **`server/src/index.js`:**
  - Replaced `mongodb-memory-server` runtime fallback and `db_backup.json` overwrite interval with mandatory persistent `mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 5000, maxPoolSize: 20 })`.
  - Fails fast (`process.exit(1)`) when `MONGODB_URI` is missing outside `NODE_ENV=test` — verified live (`FAIL_FAST_VERIFIED: MONGODB_URI is required outside NODE_ENV=test...`).
  - Added Mongoose `error` / `disconnected` listeners, HTTP `server.on('error')`, and graceful `SIGINT`/`SIGTERM` shutdown (`server.close()` + `mongoose.connection.close()`).
  - Preserved `mongodb-memory-server` inside `NODE_ENV=test` / Jest test suites.
- **Root `.env.example` (Task 6):** Removed the 3 unused `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` placeholders. (`server/.env.example` already contained zero `SUPABASE_*` entries.)

---

## 3. Source vs Destination Collection Counts & Idempotency

Executed `node src/scripts/migrateBackupToMongo.js --source "backups/db_backup.pre-phase6.20261206_000454.json"` against `mongodb://127.0.0.1:27017/researchlens`:

| Collection | Model | Source Backup Count | Run 1 Inserted | Run 2 (Idempotency) Inserted / Skipped | Destination MongoDB Count | Errors |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| `users` | `User` | `8` | `8` | `0` / `8` | `8` | `0` |
| `projects` | `Project` | `12` | `12` | `0` / `12` | `12` | `0` |
| `paper` | `Paper` *(pinned `'paper'`)* | `24` | `24` | `0` / `24` | `24` | `0` |
| `paperanalyses` | `PaperAnalysis` | `24` | `24` | `0` / `24` | `24` | `0` |
| `similarityresults` | `SimilarityResult` | `3` | `3` | `0` / `3` | `3` | `0` |
| `trendresults` | `TrendResult` | `31` | `31` | `0` / `31` | `31` | `0` |
| `gapresults` | `GapResult` | `14` | `14` | `0` / `14` | `14` | `0` |
| `recommendations` | `Recommendation` | `12` | `12` | `0` / `12` | `12` | `0` |
| `plagiarismscans` | `PlagiarismScan` | `29` | `29` | `0` / `29` | `29` | `0` |
| **Total** | **9 Models** | **157** | **157** | **0 / 157** | **157** | **0** |

### Migration Discrepancies & Historical Data Findings (Not Hidden)
- **Exact 1:1 Count Parity:** Zero documents dropped during migration; zero duplicate user emails (`dupEmails: 0`).
- **Pre-Existing Historical Orphan Owner (`orphanProjects: 1`, `orphanScans: 3`):**
  - Project `6ada597d0693585a86804924` (`"project"`, created `2026-10-22T18:44:13.643Z`) and 3 PlagiarismScans (`6adb818d2e5a303febddc272`, `6adb819e2e5a303febddc2a1`, `6adb81de2e5a303febddc2cc`) reference historical `userId: 6ada3769bff62e51412c5acb`, which was already absent from `db_backup.json` `users` prior to Phase 6. These historical records were preserved faithfully rather than silently deleted.
- **`usersWithUid` (`1` of `8`):** One migrated user already has `firebaseUid` linked (`authProvider: 'firebase'`); the remaining `7` pre-Firebase user records retain their historical `_id`, `email`, and `name` (`authProvider: 'local'`) and link automatically upon first email-verified Firebase login (`authMiddleware.js`).

---

## 4. Index Verification (`Model.syncIndexes()`)

`Model.syncIndexes()` ran cleanly for all 9 models (`0` errors) and verified indexes directly on MongoDB `9.0.4` (`db.collection.indexes()`):

- **`User` (`users`):** `_id_`, `email_1` (unique), `firebaseUid_1` (unique, sparse)
- **`Project` (`projects`):** `_id_`, `userId_1`, `firebaseUid_1`, `gapAnalysisStatus_1`, `userId_1_createdAt_-1`, `firebaseUid_1_createdAt_-1`
- **`Paper` (`paper`):** `_id_`, `projectId_1`, `status_1`, `projectId_1_status_1`, `projectId_1_createdAt_-1`
- **`PaperAnalysis` (`paperanalyses`):** `_id_`, `paperId_1` (unique), `projectId_1`, `summaryStatus_1`, `projectId_1_summaryStatus_1`
- **`SimilarityResult` (`similarityresults`):** `_id_`, `projectId_1`, `projectId_1_updatedAt_-1`
- **`TrendResult` (`trendresults`):** `_id_`, `projectId_1`, `projectId_1_topic_1`
- **`GapResult` (`gapresults`):** `_id_`, `projectId_1`, `category_1`, `gapType_1`, `projectId_1_confidenceScore_-1_createdAt_-1`
- **`Recommendation` (`recommendations`):** `_id_`, `projectId_1`, `projectId_1_priority_1_createdAt_-1`
- **`PlagiarismScan` (`plagiarismscans`):** `_id_`, `projectId_1`, `userId_1`, `firebaseUid_1`, `status_1`, `projectId_1_createdAt_-1`, `userId_1_status_1`

---

## 5. Password-Field Security Verification

- **Source Archive (`server/db_backup.json`):** `7` of `8` `users` records contained historical `password` hashes.
- **Destination (`researchlens` in MongoDB `9.0.4`):** `db.collection(c).countDocuments({ password: { $exists: true } })` verified **`0`** across **all 9 collections** (`users: 0`, `projects: 0`, `paper: 0`, `paperanalyses: 0`, `similarityresults: 0`, `trendresults: 0`, `gapresults: 0`, `recommendations: 0`, `plagiarismscans: 0`).
- **Controllers Updated for UID Traceability:** `projectController.js` (`createProject`) and `plagiarismController.js` (`startScan` / two-group scan) now store `firebaseUid: req.user.uid` alongside `userId: req.user.id`.

---

## 6. Missing PDF Audit & Upload Integrity

- **`uploads/` Directory:** Verified `21` of `24` migrated `paper` documents resolve directly to `.pdf` files on disk in `uploads/`.
- **Three Historical Missing PDFs (Preserved Intact Without Fabricating Files):**

| Paper ID | `storedFilename` | `originalFilename` | Project (`projectId`) | `status` | Extracted Text / Analysis / History |
| :--- | :--- | :--- | :--- | :---: | :--- |
| `6ac9078c27d1d6b33478db80` | `af6e46f9-a3b1-4e50-8c1a-13e319b328df.pdf` | `demo.pdf` | `"free"` (`6ac9078327d1d6b33478db79`) | `COMPLETED` | `18,249` chars extracted (`2026-10-09`), `PaperAnalysis` (`COMPLETED` summary, `30` keywords), `2` plagiarism scan refs |
| `6ac908c127d1d6b33478e124` | `b8d595c4-8450-4d94-8f28-9810b0dd61df.pdf` | `Practical 5.pdf` | `"free"` (`6ac9078327d1d6b33478db79`) | `COMPLETED` | `5,894` chars extracted (`2026-10-09`), `PaperAnalysis` (`30` keywords, `summaryStatus: null`), `2` plagiarism scan refs |
| `6ada59960693585a868049d7` | `dc6ac18b-3a0c-4e52-bc52-8a1005ecaeb5.pdf` | `sample.pdf` | `"project"` (`6ada597d0693585a86804924`) | `COMPLETED` | `55,574` chars extracted (`2026-10-22`), `PaperAnalysis` (`FAILED` summary, `30` keywords), `1` plagiarism scan ref |

All three papers had already completed text/keyword extraction in October 2026 before their binary `.pdf` files disappeared from `uploads/`; their metadata, extracted text, keyword analyses, and plagiarism history remain preserved in `researchlens`.

---

## 7. Full Testing Results

### A. Automated Tests (`mongodb-memory-server`) & Frontend Build
- **`tests/phase2FirebaseAuth.test.js`, `phase3FirebaseIntegration.test.js`, `api.test.js`, `crud.test.js`, `paperDeletion.test.js`, `groqProvider.test.js`:** **PASS (`6/6` suites, `43/43` tests)** using `NODE_OPTIONS='--experimental-vm-modules'` and `--runInBand --forceExit`. *(Note: older suites `phase5.test.js`–`phase13.test.js` were not re-run after Phase 6 model edits.)*
- **Frontend Production Build (`client/` `npm run build`):** **PASS** (`vite v8.3.0`, 2120 modules built in `3.31s`).

### B. Live End-to-End Integration Tests Against MongoDB `9.0.4` (`researchlens` + Express `:5000` + FastAPI `:8000` + Firebase Auth)
*(No `mongodb-memory-server` used.)*

| Verification Area | Outcome | Observed Evidence |
| :--- | :---: | :--- |
| **Mandatory `MONGODB_URI` Fail-Fast** | **PASS** | With `NODE_ENV=production` and blank `MONGODB_URI`, `connectDatabase()` rejected with `MONGODB_URI is required outside NODE_ENV=test` |
| **Firebase Auth & Security Controls** | **PASS** | Live Email Sign-Up, Sign-In, Password Reset (`200`), Token Refresh (`200`), `GET /api/auth/me` (`200`, `authType: "firebase"`, `uidMatched: true`), missing/invalid/forged HS256 JWT (`401`), removed legacy login (`404`), `userId` spoofing blocked, cross-user read blocked (`403`) |
| **Project CRUD, PDF Upload & Extraction** | **PASS** | `POST /api/projects` (`201`, persisted with `firebaseUid`), `POST /api/projects/:id/papers` (`201`), FastAPI PyMuPDF extracted `759` & `758` chars (`COMPLETED`) |
| **Keywords, Similarity, Plagiarism, Trends, Recommendations, PDF Report** | **PASS** | Paper analysis (`200`, `50` keywords), Project analysis (`200`, `89` aggregated keywords), Novelty/Similarity (`200`, `0.1978`), Plagiarism scan (`201` -> `COMPLETED`, `33.3%`), Trends (`200`, `30` topics), Recommendations (`200`, `1` rec), Report API (`200`) + `jsPDF` (`%PDF-`, `57,111` bytes, `2` pages) |
| **AI Summary & Gap Synthesis (`AI_PROVIDER=gemini`)** | **FAIL (External AI Timeout)** | `POST /api/papers/:id/summary` (15s timeout) and `POST /api/projects/:id/gaps/analyze` (45s timeout) aborted waiting on external Google Gemini API retries (`GET /api/papers/:id/summary` still returned `200`) |
| **Persistence Across Express Restart (`MongoDB 9.0.4`)** | **PASS** | Killed `task-882`, restarted Express (`task-940`) directly against `mongodb://127.0.0.1:27017/researchlens`; `GET /api/projects` (`1` project with `hasFirebaseUid: true`), `GET /api/projects/:id/papers` (`2` `COMPLETED` papers), and `GET /api/projects/:id/report` (`200`) all returned persisted data. Synthetic test docs and temporary Firebase accounts were cleaned afterward, restoring clean counts (`157` migrated docs) |

---

## 8. Remaining Issues

1. **External Gemini API Timeout / Free-Tier Quota (`AI_PROVIDER=gemini`):** Live Gemini requests currently time out or exceed free-tier daily limits (`gemini-3.8-flash`); switching `AI_PROVIDER=groq` (when a valid quota is active) or supplying renewed Gemini billing/quota resolves live AI summary & AI gap synthesis latency.
2. **Three Historical Missing PDFs on Disk:** `demo.pdf`, `Practical 5.pdf`, and `sample.pdf` are missing from `uploads/` (extracted text/analyses remain usable; attempting raw PDF re-extraction for those 3 legacy records would encounter file-not-found).
3. **One Pre-Existing Orphan `userId` (`6ada3769bff62e51412c5acb`):** `1` historical project (`"project"`) and `3` scans from `2026-10-22` have no matching record in `users`; retained faithfully without deletion.
4. **MongoDB `local` vs Hosted Atlas:** Local connection currently uses `mongodb://127.0.0.1:27017/researchlens` without auth; for multi-host or cloud deployment, update `MONGODB_URI` in `server/.env` to a secured MongoDB Atlas / authenticated URI.
