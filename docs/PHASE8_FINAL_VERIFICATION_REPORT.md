# Phase 8 — Complete System Regression Testing & Final Verification Report

**Project:** ResearchLens  
**Database:** MongoDB `9.0.4` (`mongodb://127.0.0.1:27017/researchlens`)  
**Scope:** End-to-end architecture audit, automated regression, Firebase Auth, MongoDB integrity, PDF & research features (`A–H`), Gemini/Groq reliability, FastAPI NLP, security, performance, and production readiness.  

---

## Overall Status Matrix

| Area / Feature | Status | Key Evidence |
| :--- | :--- | :--- |
| 1. Architecture Alignment | **PASS** | Matches React+Vite, Express 5, MongoDB 9.0.4 + Mongoose, Firebase Auth/Admin, Gemini + Groq, FastAPI NLP ([PHASE8_SYSTEM_AUDIT.md](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/docs/PHASE8_SYSTEM_AUDIT.md)) |
| 2. Backend Regression Suite (`jest`) | **PASS** | `16 passed, 16 total` suites; `231 passed, 231 total` tests (`0` failed, `0` skipped) in `65.723 s` |
| 3. Frontend Lint & Build | **PASS** | `oxlint`: `0` errors (`45` pre-existing warnings); `vite build`: `2120` modules built in `1.80s` |
| 3b. Live Chrome Browser E2E | **NOT TESTED** | `chrome_devtools` failed (`DevToolsActivePort ENOENT` — Chrome remote debugging not active on host) |
| 4. Firebase Authentication & Isolation | **PASS** (API/E2E) / **PARTIAL** (Google Popup) | Register/Login/Reset/Refresh/Admin verification/`401` spoofing rejection/`403`/`404` isolation `PASS` live; interactive Google OAuth popup `NOT TESTED` headlessly |
| 5. MongoDB + Mongoose Verification | **PASS** | Connected (`20ms`), exact match to Phase 6 baseline (`157` docs across `9` collections), `0` password fields, `IXSCAN` indexes (`1` legacy orphan project documented, preserved untouched) |
| 6. PDF Upload, Extraction & Deletion | **PASS** | Missing (`400`), invalid MIME/ext (`400`), UUID storage, PyMuPDF `COMPLETED`, `DELETE /api/papers/:id` `200` + disk unlink, ownership enforcement |
| 7A. Keyword Extraction | **PASS** | Live `GET /api/papers/:id/analysis` (`200`, `50` keywords) & `/projects/:id/analysis` (`200`, `83` project keywords) |
| 7B. AI Summary & Caching | **PASS** | Live `POST /api/papers/:id/summary` `200` (`2647ms`, Groq fallback), repeat cached `200` (`11ms`, `cached: true`) |
| 7C. Similarity Screening (TF-IDF) | **PASS** | Live `POST /api/projects/:id/novelty` `200` (`24ms`, `score: 0.191`, `19.1%`, `Low`, `3` matched papers) |
| 7D. Plagiarism Checker | **PASS** | Live draft scan `POST /plagiarism/scan` `201` -> `COMPLETED`, `/results` `200` (`matchPercentage: 38.9`) |
| 7E. Research Trend Discovery | **PASS** | Live `GET /trends` `200` (`20` topics) & `/trends/topics/:term` `200` |
| 7F. Research Gap Analysis | **PASS** | Live `POST /gaps/analyze` `200` (`4` gaps, `18907ms`), empty project `INSUFFICIENT_DATA`, `409` duplicate guard verified |
| 7G. Recommendations | **PASS** | Live `POST /recommendations/generate` `200` (`4` recs), empty project `200` (`0` recs); provider propagation bug fixed |
| 7H. Report Generation | **PASS** | Live `GET /report` `200` + `generatePdfReport()` valid `%PDF-` output (`3` pages, `72,366` bytes) |
| 8. Gemini & Groq Reliability | **PASS** | Mocked timeout/retry/fallback/permanent-error tests + live fail-fast `429` daily-quota failover (`gemini-3-flash-preview` -> `openai/gpt-oss-120b`) |
| 9. FastAPI NLP Service (`:8000`) | **PASS** | `24/24` pytest unit tests (`4.28s`) + direct live `/health`, `/process-pdf`, path-traversal `404`, `/extract-keywords`, `/similarity-screening`, `422` invalid, `169KB` text (`37ms`) |
| 10. Security Audit | **PARTIAL** | Gitignore/bundle/password/auth checks `PASS`; scrubbed stale key in root `.env.example`; open findings: wildcard `cors()` & `npm audit` vulnerabilities (`1 critical` `proxy-addr` in server) |
| 11. Performance & Error Handling | **PASS** (API/DB) / **PARTIAL** (Client chunk) | DB `IXSCAN` `5ms`, NLP `5–82ms`, AI timeouts bounded, duplicate locks; Vite main chunk `1,227.61 kB` (>500 kB) |
| 12. Production Deployment Readiness | **PARTIAL** | Core stack verified; CORS pinning, `npm audit` patching, paid AI quotas, and bundle splitting recommended before public deploy |

---

## 1. Project Architecture Verification — **PASS**

Inspected `client/`, `server/`, `nlp-service/`, `uploads/`, and `docs/` in full (documented in [PHASE8_SYSTEM_AUDIT.md](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/docs/PHASE8_SYSTEM_AUDIT.md)):
- **Frontend:** React `19.2.8` + Vite `8.3.0`, React Router DOM `7.18.3`, Tailwind CSS `4.3.3`, Chart.js, `jspdf` `4.2.1`, Firebase Web SDK `13.4.0`.
- **Backend:** Express `5.2.1`, Mongoose `8.24.5`, `firebase-admin` `14.5.1`, `@google/genai` `2.28.0`, Axios, Helmet, CORS, Multer, Morgan, Express Validator.
- **Database:** Local MongoDB `9.0.4` (`researchlens`), 9 Mongoose schemas, no SQL/Supabase/JSON-fallback storage active in runtime.
- **NLP:** Python `3.14.8` + FastAPI + Uvicorn + PyMuPDF (`fitz`) + `winocr` + NLTK + `scikit-learn`.

---

## 2. Backend Regression Test Results — **PASS**

Executed full backend test suite after the final edit (`$env:NODE_OPTIONS='--experimental-vm-modules'; npx jest --config jest.config.json --testTimeout=120000 --runInBand --forceExit`):
- **Total Suites:** `16 passed, 16 total` (`0` failed, `0` skipped)
- **Total Tests:** `231 passed, 231 total` (`0` failed, `0` skipped)
- **Duration:** `65.723 s`

Passed suites:
- `tests/phase2FirebaseAuth.test.js`
- `tests/phase3FirebaseIntegration.test.js`
- `tests/api.test.js`
- `tests/crud.test.js`
- `tests/paperDeletion.test.js`
- `tests/groqProvider.test.js`
- `tests/phase7Reliability.test.js`
- `tests/phase7.test.js`
- `tests/phase5.test.js`
- `tests/phase6.test.js`
- `tests/phase8.test.js`
- `tests/phase9.test.js`
- `tests/phase10.test.js`
- `tests/phase11.test.js`
- `tests/phase12.test.js`
- `tests/phase13.test.js`

---

## 3. Frontend Lint, Build & E2E Results

### Lint & Production Build — **PASS**
- `client/` `npm run lint` (`oxlint`): **0 errors**, `45` warnings (pre-existing hook dependency and unused-import lints).
- `client/` `npm run build` (`vite build`): **Passed** — `2120 modules transformed`, built in `1.80s`:
  - `dist/index.html` (`0.70 kB`)
  - `dist/assets/index-B7NpWgol.css` (`67.05 kB`)
  - `dist/assets/index-Co4Bx-Xo.js` (`1,227.61 kB`, gzip `370.52 kB`)

### Interactive Browser E2E — **NOT TESTED**
- Attempted live Chrome DevTools inspection against `http://127.0.0.1:5173/`, `:5000`, `:8000`.
- **Blocker:** `chrome_devtools` could not attach to Chrome (`DevToolsActivePort` missing at `C:\Users\Administrator\AppData\Local\Google\Chrome\User Data\DevToolsActivePort (ENOENT)`).
- Static route verification ([App.jsx](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/client/src/App.jsx), [Header.jsx](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/client/src/components/Header.jsx), [Sidebar.jsx](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/client/src/components/Sidebar.jsx)): confirmed `/`, `/login`, `/register`, `/about`, `/dashboard`, `/analyze`, and `/projects/:projectId/{upload,analysis,trends,gaps,recommendations,novelty,plagiarism,report}` exist; dedicated `/profile` and `/settings` routes are not implemented in the router (user identity and logout live in Header and Sidebar).

---

## 4. Firebase Authentication Verification — **PASS** (API/E2E) / **PARTIAL** (Google OAuth UI)

- **Live Identity Toolkit + Backend Verification:**
  - Email/Password Registration (`accounts:signUp`) & Login (`accounts:signInWithPassword`): **PASS**
  - Password Reset Email (`sendOobCode` `PASSWORD_RESET`): **PASS** (`200`)
  - Session Refresh Token exchange (`securetoken.googleapis.com/v1/token`): **PASS** (`200`)
  - `GET /api/auth/me` resolves MongoDB user matching verified Firebase `uid`: **PASS** (`200`, `uidMatches: true`)
  - Missing bearer token / malformed token / forged HS256 JWT rejected: **PASS** (`401`)
  - Expired/revoked token codes (`TOKEN_EXPIRED`, `TOKEN_REVOKED`): **PASS** (verified in `phase2FirebaseAuth.test.js`)
  - Removed legacy routes (`POST /api/auth/register`, `POST /api/auth/login`): **PASS** (`404`)
  - `userId` spoofing prevention (`?userId=<other>&body.userId=<other>`): **PASS** (`created.userId === authUser.id`)
  - Cross-user isolation (`GET /api/projects/:id` -> `403`, `GET /api/papers/:id` -> `404`): **PASS**
  - Firebase Admin SDK credentials remain strictly backend-only (`server/src/config/firebaseAdmin.js` + `server/.env`).
- **Google Sign-In Popup:** Configured via `GoogleAuthProvider` + `signInWithPopup` in [AuthContext.jsx](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/client/src/contexts/AuthContext.jsx), **NOT TESTED** interactively due to browser remote-debugging unavailability and interactive Google credential requirement.

---

## 5. MongoDB + Mongoose Verification — **PASS**

Audited live local MongoDB `9.0.4` (`researchlens`):
- **Connection & Latency:** Connected in `20ms`; `validate()` rejects missing required fields (`ValidationError`).
- **Collection Counts vs Phase 6 Baseline (`157` total documents):**

| Collection | Current Count | Phase 6 Baseline | Delta |
| :--- | :---: | :---: | :---: |
| `users` | 8 | 8 | 0 |
| `projects` | 12 | 12 | 0 |
| `paper` | 24 | 24 | 0 |
| `paperanalyses` | 24 | 24 | 0 |
| `similarityresults` | 3 | 3 | 0 |
| `trendresults` | 31 | 31 | 0 |
| `gapresults` | 14 | 14 | 0 |
| `recommendations` | 12 | 12 | 0 |
| `plagiarismscans` | 29 | 29 | 0 |

- **Schema & Integrity Audit:**
  - `usersWithPasswordField`: `0` (all legacy password fields absent)
  - `usersMissingTimestamps`, `projectsMissingTimestamps`, `papersMissingTimestamps`: `0`
  - `duplicateEmails`, `duplicateFirebaseUids`: `0`
  - `orphanPapers`: `0`
  - `projectsWithoutOwner`: **`1`** historical migrated record (`_id: 6ada597d0693585a86804924`, `name: "project"`, `userId: 6ada3769bff62e51412c5acb`, `firebaseUid: null`). Preserved untouched per data preservation rules.
- **Indexes & Execution Plan:** All 9 collections have Mongoose indexes synced (including unique `users.email_1`, unique sparse `users.firebaseUid_1`, unique `paperanalyses.paperId_1`, compound `projects.userId_1_createdAt_-1`); sample `projects.find({ userId })` explain used `IXSCAN` (`totalDocsExamined: 1`, `nReturned: 1`, `5ms`).

---

## 6. PDF Upload & Extraction Results — **PASS**

- **Validation & Ownership:** Missing file rejected (`400`), non-PDF `.txt` MIME/extension rejected (`400`), cross-user paper read blocked (`404`).
- **Storage & Extraction:** Uploaded 3 synthetic PDFs (`201`), persisted UUID `.pdf` filenames in `uploads/` and metadata in MongoDB, FastAPI PyMuPDF extracted text for all 3 (`status: "COMPLETED"`).
- **Duplicate Upload:** Uploading a matching filename creates a new independent paper with a new UUID filename (`201`, `"1 paper(s) queued for processing"`), preventing disk overwrites.
- **Safe Deletion:** `DELETE /api/papers/:id` (`200`) deletes MongoDB `Paper`, `PaperAnalysis`, pulls references across `SimilarityResult`/`GapResult`/`Recommendation`, and unlinks the stored PDF via `fs.unlinkSync(filePath)`. Temporary uploaded PDFs cleanly removed after testing.

---

## 7. Research Analysis Features (`A–H`) — **PASS**

Executed live end-to-end against Express (`:5000`), FastAPI (`:8000`), and MongoDB `9.0.4` (all temporary test projects/users cleaned up afterward):
- **A. Keyword Extraction:** `GET /api/papers/:id/analysis` returned `200` (`50` extracted keywords); `GET /api/projects/:id/analysis` returned `200` (`83` project keywords).
- **B. AI Summary:** `POST /api/papers/:id/summary` (`forceRegenerate: true`) completed in `2647ms` (`200`, `aiProvider: "groq"`, `aiModel: "openai/gpt-oss-120b"`, `fallbackUsed: true`); repeat call returned `cached: true` in `11ms` (`200`); persisted in `paperanalyses`.
- **C. Similarity Analysis:** `POST /api/projects/:id/novelty` returned `200` (`24ms`, `overallSimilarityScore: 0.191`, `overallSimilarityPercentage: 19.1`, `interpretation: "Low"`, `3` matched papers); persisted in `similarityresults`.
- **D. Plagiarism Checker:** `POST /api/projects/:id/plagiarism/scan` returned `201` -> scan reached `COMPLETED` -> `GET .../results` returned `200` with `38.9%` similarity match; persisted in `plagiarismscans`.
- **E. Research Trend Discovery:** `GET /api/projects/:id/trends` returned `200` (`20` `topicTrends`), and `GET /api/projects/:id/trends/topics/:term` returned `200`.
- **F. Research Gap Analysis:** `POST /api/projects/:id/gaps/analyze` returned `200` (`18907ms`, `4` gaps, `provider: "groq"`, `fallbackUsed: true`); empty project returned `INSUFFICIENT_DATA`; concurrent trigger returned `409 GAP_ANALYSIS_IN_PROGRESS`.
- **G. Recommendation System:** `POST /api/projects/:id/recommendations/generate` returned `200` (`4` recommendations); empty project returned `200` with `0` recommendations. Fixed top-level `provider` attribution mismatch in [recommendationService.js](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/server/src/services/recommendationService.js) so fallback provider is reported accurately.
- **H. Report Generation:** `GET /api/projects/:id/report` returned `200` (`21,130` bytes JSON), and client `generatePdfReport()` generated a valid `%PDF-` document (`3` pages, `72,366` bytes).

---

## 8. Gemini & Groq Reliability Results — **PASS**

- **Live Primary (`gemini-3-flash-preview`):** Previously verified healthy (`200 OK` in `1796–2087ms`); during Phase 8 live testing the configured Free Tier key had hit Google's daily `20` requests/day quota (`429 RESOURCE_EXHAUSTED`, `GenerateRequestsPerDayPerProjectPerModel-FreeTier`).
- **Fail-Fast & Fallback Behavior:** Daily-quota `429` failed fast on attempt `1/3` (`~350–585ms`, zero retry sleep) and automatically routed to Groq (`openai/gpt-oss-120b`). When Groq Free Tier (`8000` TPM) rate-limited bursts (`429 AI_RATE_LIMIT`), bounded `Retry-After` backoff (`4000ms–17000ms` capped by `AI_MAX_RETRY_DURATION_MS`) recovered on attempt `2/3` or routed to deterministic gap synthesis cleanly without hanging or leaking keys.
- **Automated Coverage:** `phase7Reliability.test.js` (`12` tests), `phase7.test.js`, and `groqProvider.test.js` verify timeout aborts, invalid API key (`401` non-retryable), `404` non-retryable, dual-provider outage, retry exhaustion, and cache reuse.

---

## 9. FastAPI NLP Service Results — **PASS**

- **Pytest Unit Tests (`nlp-service/tests/`):** `24 passed in 4.28s` (`test_keywords.py` + `test_similarity.py`).
- **Live FastAPI Direct Probes (`http://127.0.0.1:8000`):**
  - `GET /health` -> `200` (`{"status": "ok", "service": "nlp-service"}`, `62ms`)
  - `POST /process-pdf` (valid PDF) -> `200` (`82ms`, text extracted)
  - `POST /process-pdf` (corrupted file) -> `200` with structured `CORRUPTED_PDF` error
  - `POST /process-pdf` (`stored_filename: "../../server/.env"`) -> `404` (basename sanitization prevented traversal)
  - `POST /extract-keywords` -> `200` (`5ms`, `16` terms; `169,600`-char large text in `37ms`)
  - `POST /similarity-screening` -> `200` (`14ms`, `score: 0.2696`)
  - Invalid request body -> `422` Pydantic validation error
  - Express `GET /api/health` confirmed live server ↔ NLP connectivity.

---

## 10. Security Audit Results — **PARTIAL**

- **Git Tracking & Env Secrets:** `.gitignore` properly ignores `.env`, `uploads/*`, `db_backup.json`. `git ls-files` confirmed `server/.env`, `client/.env`, `db_backup.json`, and `uploads/*.pdf` are untracked.
  - **Issue Found & Fixed:** Git-tracked root [.env.example](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/.env.example) contained an old example `GEMINI_API_KEY` token and stale `gemini-3.8-flash` model; replaced with placeholder `your-gemini-api-key` and `gemini-3-flash-preview`.
- **Frontend Bundle Inspection:** Scanned `client/dist/assets/*.js`; zero server secrets (`gsk_`, `BEGIN PRIVATE KEY`, `mongodb://`, live `GEMINI_API_KEY`, or Firebase Admin credentials) appear in the bundle (only intended public Firebase Web App config and UI instructional placeholder text `GEMINI_API_KEY=your_key`).
- **Runtime Security Controls:** Helmet security headers active, Multer enforces `.pdf` + `application/pdf` + `25MB` max size, MongoDB `users` stores zero passwords, `[AI Telemetry]` redacts API keys and bearer tokens, Firebase Admin verifies all protected routes.
- **Open Security Findings:**
  1. **Wildcard CORS:** `server/src/app.js` uses `app.use(cors())` without origin restrictions.
  2. **`npm audit --omit=dev` Vulnerabilities:**
     - `server/`: **9 vulnerabilities (`1 critical`, `5 high`, `3 moderate`)** — `proxy-addr` (`critical`, IP spoofing GHSA-jqcg-44mw-7w3h), `mongoose`, `multer`, `body-parser`, `follow-redirects`, `ws`, `ip-address`, `qs`, `uuid`.
     - `client/`: **10 vulnerabilities (`0 critical`, `9 high`, `1 moderate`)** — `vite`, `source-map-js`, `react-router` / `react-router-dom`, etc.

---

## 11. Performance & Error Handling Findings

- **API & DB Timings:** Auth `/me` ~3–4ms (after first JWKS warm-up ~248ms), Project list/CRUD ~4–10ms, MongoDB `IXSCAN` ~5ms, NLP keyword/similarity endpoints `5–37ms`, PDF extraction `82ms`, AI summary cache hit `11ms`, live Groq fallback summary `2.6s`, live Groq fallback gap synthesis `18.9s` (including `8s`/`13s` rate-limit backoff).
- **Concurrency & Shutdown:** Duplicate guards (`inFlightSummaryRequests`, `inFlightGapAnalyses`) return `409 Conflict` cleanly; `server/src/index.js` implements `SIGINT`/`SIGTERM` graceful HTTP + Mongoose shutdown.
- **Bottlenecks & Observations:**
  - Frontend main JS bundle (`index-Co4Bx-Xo.js`) is `1,227.61 kB` (>500 kB Vite chunk warning).
  - Earlier background Express daemon (`task-1279`) exited once unexpectedly with code `1` during rapid sequential tests; subsequent live E2E run (`task-1320`/`task-1323`) completed cleanly without crash.
  - Some legacy backend Jest suites (`phase5`, `phase6`, `phase8`, `phase13`) still fire unmocked background async summarization/gap tasks after test completion when `paper` uploads run inside tests, producing benign `"Cannot log after tests are done"` / `MongoNotConnectedError` console warnings (`--forceExit` exits cleanly).

---

## 12. Production Readiness Assessment — **PARTIAL**

The core ResearchLens stack (Firebase Auth, MongoDB `9.0.4`, Express API, FastAPI NLP, Gemini/Groq reliability fallback, PDF processing, and frontend build) is **functional and regression-clean**, but requires the following hardening before public production deployment:
1. Pin `cors({ origin: process.env.CORS_ORIGIN })` instead of wildcard `*`.
2. Patch critical/high `npm audit` dependencies (`proxy-addr`, `mongoose`, `multer`, `body-parser`) and verify regression tests after upgrade.
3. Upgrade Gemini/Groq credentials from Free Tier (`20` RPD Gemini / `8,000` TPM Groq) so concurrent multi-paper AI summarization/gap synthesis avoids rate limits.
4. Run live Chrome interactive E2E pass (including interactive Google Sign-In popup verification) once Chrome remote debugging is available.

---

## 13. Files Modified in Phase 8

- [server/src/services/recommendationService.js](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/server/src/services/recommendationService.js) — Propagate actual AI provider (`finalRecs[0]?.provenance?.generatedBy`) in `generateRecommendationsForProject()` instead of reporting primary provider when fallback occurred.
- [.env.example](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/.env.example) — Replaced exposed sample `GEMINI_API_KEY` and stale `gemini-3.8-flash` model with placeholders and `gemini-3-flash-preview`.
- [docs/PHASE8_SYSTEM_AUDIT.md](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/docs/PHASE8_SYSTEM_AUDIT.md) — Complete system architecture audit.
- [docs/PHASE8_FINAL_VERIFICATION_REPORT.md](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/docs/PHASE8_FINAL_VERIFICATION_REPORT.md) — Final Phase 8 verification report.

---

## 14. Known Issues

1. **Interactive Chrome E2E Not Executed in Phase 8:** Blocked on host because Chrome remote debugging (`DevToolsActivePort`) was unavailable (`NOT TESTED`).
2. **Legacy Orphan Project Record:** `projects._id = 6ada597d0693585a86804924` (`"project"`) references missing user `6ada3769bff62e51412c5acb`; preserved untouched per data safety rules.
3. **Free-Tier AI Rate Limits:** Current Gemini API key hits `20` requests/day Free Tier limit on `gemini-3-flash-preview`; Groq fallback (`openai/gpt-oss-120b`) has `8,000` TPM Free Tier ceiling.
4. **Dependency Vulnerabilities:** `server/` `npm audit` reports `1 critical` (`proxy-addr`) + `5 high`; `client/` reports `9 high`.
5. **Large Client Bundle Chunk:** `dist/assets/index-Co4Bx-Xo.js` is `1,227.61 kB`.

---

## 15. Recommended Next Steps

1. Enable Chrome remote debugging (`chrome://inspect/#remote-debugging`) and execute interactive frontend E2E walkthrough including Google Sign-In popup.
2. Restrict CORS in `server/src/app.js` using a `CORS_ORIGIN` allowlist for production domains and authorized Firebase Hosting domains.
3. Run vetted dependency updates (`npm audit fix` on `server/` and `client/` without breaking major APIs) followed by re-running the 16-suite Jest test suite.
4. Provision production-tier Gemini / Groq API keys for sustained concurrent workloads.
5. Add route-based React `lazy()` code splitting in `client/src/App.jsx` to bring JS chunks under `500 kB`.
6. Decide whether to clean up or reassign legacy orphan project `6ada597d0693585a86804924` during maintenance.
