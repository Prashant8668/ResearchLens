# PHASE 5 – MONGODB ARCHITECTURE & SAFE MIGRATION PLAN

**Project:** ResearchLens  
**Date:** 2026-12-05  
**Target State:** Persistent MongoDB + Mongoose as the sole application database, local disk storage (`uploads/`) for PDF binaries, Firebase Authentication for identity, and stateless Python FastAPI (`:8000`) for NLP tasks.

---

## 1. Architecture Decision

| Layer | Recommended Production Architecture | Justification |
| :--- | :--- | :--- |
| **Application Database** | **MongoDB Community Server `9.0.4` (`mongodb://127.0.0.1:27017/researchlens`)** locally (with drop-in support for **MongoDB Atlas `mongodb+srv://...`** in hosted environments via `MONGODB_URI`) | MongoDB Server `9.0.4` is already installed, enabled (`Automatic`), and running on `127.0.0.1:27017` on this host. Zero cloud latency, full control, and trivial connection-string switch to Atlas for cloud deployment. |
| **ODM / Driver** | **Mongoose `^8.24.5`** (single shared connection pool initialized once in `server/src/index.js` before `app.listen`) | All 9 existing models, controllers, and services already run on Mongoose queries. |
| **Test Database** | Keep `mongodb-memory-server` in **`devDependencies`** for Jest integration tests (`NODE_ENV=test`), isolated from `server/db_backup.json` | Keeps automated test runs fast and isolated while production uses persistent `mongod`. |
| **Authentication** | **Firebase Authentication** (`research-lens-16f39`) + `firebase-admin` (unchanged) | Authentication stays decoupled from MongoDB; `authMiddleware.js` maps verified `decoded.uid` to `User._id` / `User.firebaseUid`. |
| **File Storage (PDFs)** | Keep **`uploads/` local disk storage** (`server/src/middleware/upload.js`, UUID `.pdf` filenames) | 590 PDFs (~123.94 MB) already reside cleanly on disk referenced by `Paper.storedFilename`; avoids BSON 16 MB document limits and bloat. |
| **NLP Service** | **Python FastAPI (`:8000`)** remains database-free | Communicates strictly over HTTP with Express (`:5000`); Express remains the single writer/reader of MongoDB. |

---

## 2. Step-by-Step Safe Migration Strategy

### Phase A: Pre-Migration Freeze & Backup (Before Cutover)
1. Stop any running Express instance so `server/db_backup.json` is quiescent.
2. Create an immutable timestamped archive copy of:
   - `server/db_backup.json` (`7,288,172` bytes across 9 collections, `157` total documents)
   - `uploads/` directory (`590` `.pdf` files, `129,964,557` bytes)
3. Verify MongoDB `9.0.4` service health (`127.0.0.1:27017`) and confirm target database `researchlens` is empty before seeding.

### Phase B: Idempotent Data Migration Script (`server/db_backup.json` -> MongoDB `researchlens`)
Run a dedicated migration script (in Phase 6) that processes collections in dependency order:
1. **`users` (8 docs):**
   - Preserve original `_id` (`ObjectId`), `email` (normalized lowercase), `name`, `createdAt`, `updatedAt`.
   - **Strip legacy `password` field completely** (never store or migrate old password hashes).
   - Set `authProvider: doc.firebaseUid ? 'firebase' : 'local'` and preserve `firebaseUid` if already linked.
   - Pre-existing local users seamlessly bind to their `firebaseUid` on their next verified Firebase sign-in (`email_verified === true` via Google or verified Email/Password).
2. **`projects` (12 docs):**
   - Preserve `_id`, `userId` (`ObjectId`), `name`, `domain`, `status`, gap/recommendation metadata, timestamps.
   - Populate `firebaseUid` when the referenced `User` already has `firebaseUid` set.
3. **`paper` (24 docs):**
   - Preserve `_id`, `projectId` (`ObjectId`), metadata, `storedFilename`, `originalFilename`, `extractedText`, `status`, timestamps.
   - Cross-check each `storedFilename` against `uploads/` on disk and log any missing PDF file warnings without aborting valid metadata migration.
4. **`paperanalyses` (24 docs):**
   - Preserve `_id`, `paperId` (`ObjectId`), `projectId` (`ObjectId`), `extractedKeywords[]`, `structuredSummary{}`, `summaryStatus`, timestamps.
5. **`similarityresults` (3 docs), `trendresults` (31 docs), `gapresults` (14 docs), `recommendations` (12 docs), `plagiarismscans` (29 docs):**
   - Preserve all `_id`s and foreign key references (`projectId`, `userId`, `submittedPaperId`, `supportingPapers[].paperId`, `checkedPapers[].id`), converting all 24-hex strings to strict BSON `ObjectId`s and ISO timestamp strings to BSON `Date`s.
6. Use idempotent bulk upserts (`$setOnInsert` keyed by `_id`) so re-running the script is safe and non-destructive.
7. Run `Model.syncIndexes()` on all 9 Mongoose models after import to enforce unique and compound query indexes.

### Phase C: Validation & Integrity Verification
Execute automated post-migration audit checks comparing source `db_backup.json` against live MongoDB `researchlens`:
- **Exact Count Parity:** Verify per-collection counts (`users: 8`, `projects: 12`, `paper: 24`, `paperanalyses: 24`, `similarityresults: 3`, `trendresults: 31`, `gapresults: 14`, `recommendations: 12`, `plagiarismscans: 29`).
- **Password Scrub Check:** Confirm `db.collection('users').countDocuments({ password: { $exists: true } }) === 0`.
- **Referential Integrity Check:** Verify zero orphaned `Project.userId`, `Paper.projectId`, `PaperAnalysis.paperId`, or `PlagiarismScan.projectId` references.
- **File Reference Check:** Verify `Paper.storedFilename` entries resolve in `uploads/`.
- **Restart Persistence Check:** Restart Express backend connected to `MONGODB_URI=mongodb://127.0.0.1:27017/researchlens` (with in-memory fallback disabled in production mode), create/read/delete a test record, restart again, and verify persistence directly in `mongod`.

### Phase D: Application Connection Switch & Legacy Cleanup (Phase 6)
1. Configure `MONGODB_URI=mongodb://127.0.0.1:27017/researchlens` in `server/.env` and add `MONGODB_URI` to `server/.env.example`.
2. Update `server/src/index.js`:
   - Connect directly to `MONGODB_URI` with explicit pool/timeout options (`serverSelectionTimeoutMS: 5000`, `maxPoolSize: 20`).
   - Fail fast in production/development if `MONGODB_URI` is missing or unreachable instead of silently falling back to volatile in-memory storage (keep `mongodb-memory-server` in `devDependencies` for Jest tests only, unless an explicit `ALLOW_INMEMORY_DB_FALLBACK=true` emergency flag is passed).
   - Remove the 30-second `db_backup.json` overwrite loop once live MongoDB is active, archiving `server/db_backup.json` safely rather than deleting data.
3. Remove unused `SUPABASE_*` placeholders from root `.env.example` (after migration verification).

---

## 3. Risks, Mitigations & Rollback Plan

| Risk | Severity | Mitigation |
| :--- | :--- | :--- |
| **Silent fallback masking DB outage** | **High** | Update `server/src/index.js` in Phase 6 so `MONGODB_URI` connection errors exit loudly instead of silently reverting to empty in-memory MongoDB. |
| **Pluralization mismatch (`paper` vs `papers`)** | **High** | Pin collection name `'paper'` explicitly in `server/src/models/Paper.js` (`mongoose.model('Paper', paperSchema, 'paper')`) so Mongoose always matches the 24 existing `paper` documents. |
| **Orphan `uploads/` files or unreferenced test files** | **Low** | `uploads/` contains `590` PDFs (~124 MB) from prior phases and test runs while active `paper` docs number 24. Migrate only valid records cleanly; never bulk-delete `uploads/` until audited. |
| **Legacy local users without `firebaseUid`** | **Medium** | Preserve existing `User._id` and `email` during migration; `authMiddleware.js` already links `firebaseUid` safely on verified Firebase login (`email_verified === true`). |
| **Rollback Plan** | **Low** | Keep archived pre-migration `server/db_backup.json` untouched on disk. If cutover fails, stop Express, verify `db_backup.json` archive integrity, and revert `server/.env` / `server/src/index.js` while fixing MongoDB issues. Zero changes to Firebase Auth or `uploads/` are needed to roll back. |
