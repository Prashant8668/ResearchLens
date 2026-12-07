# PHASE 4 – COMPLETE AUTHENTICATION & APPLICATION INTEGRATION TEST REPORT

**Project:** ResearchLens  
**Date:** 2026-12-05  
**Scope:** End-to-end verification of Firebase Authentication (Phase 1–3 replacement), Backend Security, Full Application Features, Database Fallback & Restart Persistence, and Multi-Service Integration (`React :5173`, `Express :5000`, `FastAPI NLP :8000`, AI Providers).  
**Test Mode Distinction:** Each result explicitly distinguishes **LIVE** checks (real running servers & Google Identity Toolkit APIs) from **Automated (Mocked)** checks (`Jest`/`Supertest` + `MongoMemoryServer`, where noted) and **BLOCKED** interactive browser checks.

---

## 1. Environment & Service Health Overview

| Service | Endpoint / URL | Mode | Observed Status |
| :--- | :--- | :--- | :--- |
| React + Vite Frontend | `http://localhost:5173` | Live | **200 OK** (production `vite build` 2120 modules in `3.19s`; `oxlint` `0` errors) |
| Express Backend API | `http://localhost:5000/api/health` | Live | **200 OK** (`{"status":"ok","service":"server","nlp":{"status":"ok","url":"http://127.0.0.1:8000","error":null}}`) |
| Python FastAPI NLP Service | `http://127.0.0.1:8000/health` | Live | **200 OK** (`{"status":"ok","service":"nlp-service"}`; `pytest` `24/24` passing) |
| Database Storage | `MongoMemoryServer` (v7.0.14) + `server/db_backup.json` | Live Fallback | **Connected** (`MONGODB_URI` unset; restores/persists 9 collections automatically) |
| Firebase Auth Project | `research-lens-16f39` | Live | `VITE_FIREBASE_*` in `client/.env` matches `FIREBASE_PROJECT_ID` in `server/.env` |

---

## 2. Authentication Testing

| Test Name | Expected Result | Actual Result | Status | Evidence & Test Type | Remaining Issues |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Email Registration** | Firebase Auth registers user and returns UID + RS256 ID token; old `/api/auth/register` returns `404` | Firebase Identity Toolkit `accounts:signUp` returned UID + valid RS256 token (`aud: research-lens-16f39`); legacy `POST /api/auth/register` returned `404` | **PASS** | **LIVE** check against Firebase Identity Toolkit + `http://localhost:5000` (`AuthContext.jsx` `register` also verified in `client/` build) | None |
| **Email Login** | Firebase Auth signs in user and token works with Express `/api/auth/me` (`200`); old `/api/auth/login` returns `404` | `accounts:signInWithPassword` succeeded; `GET /api/auth/me` returned `200` (`authType: "firebase"`, `uidMatched: true`); legacy `POST /api/auth/login` returned `404` | **PASS** | **LIVE** check against Firebase Identity Toolkit + `http://localhost:5000/api/auth/me` | None |
| **Google Sign-In** | Clicking "Continue with Google" authenticates via `signInWithPopup` and redirects to `/dashboard` | Interactive Chrome UI popup flow could not run because Chrome remote debugging is not enabled (`ENOENT` on `DevToolsActivePort`). Verified `AuthContext.jsx` `loginWithGoogle()`, `googleProvider` config, and `authMiddleware.js` handling of `google.com` claims | **BLOCKED** (Live UI) | **BLOCKED** for interactive browser popup (`DevToolsActivePort` absent); backend `google.com` claim resolution **PASS (Automated/Mocked)** in `tests/phase2FirebaseAuth.test.js` & `tests/phase3FirebaseIntegration.test.js` | Requires manual browser confirmation or enabling `chrome://inspect/#remote-debugging` |
| **Logout** | `signOut(auth)` clears Firebase session, clears stale `localStorage` `'token'`/`'user'`, and blocks protected API calls | `AuthContext.jsx` `logout()` executes `signOut(auth)` and clears `localStorage`; unauthenticated `GET /api/projects` returns `401`. Interactive UI redirect check in Chrome not attached | **PASS** (Code & API) / **BLOCKED** (Live Chrome DOM) | Inspected `client/src/contexts/AuthContext.jsx` + `ProtectedRoute.jsx` + `api.js`; live unauthenticated `401` on `http://localhost:5000`; interactive Chrome click blocked by `DevToolsActivePort` absence | Manual browser UI redirect click recommended |
| **Forgot Password** | Firebase sends password reset email for registered email via `sendPasswordResetEmail` | Live Firebase `accounts:sendOobCode` (`PASSWORD_RESET`) returned `200 OK`; `Login.jsx` & `AuthContext.jsx` `resetPassword` verified | **PASS** | **LIVE** Firebase Identity Toolkit `PASSWORD_RESET` call returned HTTP `200` | Email inbox delivery not read programmatically |
| **Session Persistence** | Session refreshes/persists without `localStorage` JWTs | Firebase `securetoken.googleapis.com/v1/token` (`grant_type=refresh_token`) returned HTTP `200` with renewed ID token accepted by `/api/auth/me` (`200`); `api.js` no longer reads `localStorage.getItem('token')`; `AuthContext.jsx` uses `onAuthStateChanged` | **PASS** (Token Refresh & Code) / **BLOCKED** (Chrome reload) | **LIVE** token refresh check (`200`) + backend verification (`200`); browser F5 reload check requires interactive Chrome | Manual browser reload confirmation recommended |
| **Protected Routes** | Unauthenticated users/requests cannot access protected pages or APIs | Backend returns `401 Authentication required` on `/api/auth/me`, `/api/projects`, `/api/papers`; `App.jsx` wraps dashboard/project routes in `ProtectedRoute.jsx` | **PASS** | **LIVE** unauthenticated API probes (`401`) + **Automated** checks in `phase2FirebaseAuth.test.js` and `phase3FirebaseIntegration.test.js` | Interactive Chrome URL redirect to `/login` not visually attached |

---

## 3. Backend Security Testing

| Test Name | Expected Result | Actual Result | Status | Evidence & Test Type | Remaining Issues |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Valid Firebase ID Token** | Express verifies RS256 Firebase ID token and attaches resolved `req.user` | `GET /api/auth/me` (`200`), `GET /api/projects` (`200`), `POST /api/projects` (`201`) succeeded with Google-issued RS256 token (`aud: research-lens-16f39`, `iss: https://securetoken.google.com/research-lens-16f39`) | **PASS** | **LIVE** end-to-end check on `http://localhost:5000` | None |
| **Invalid Token** | Malformed or forged HS256 JWT rejected with `401` | Malformed token (`not.a.firebase.token`) returned `401 Invalid or expired token`; forged HS256 JWT returned `401 Invalid or expired token` | **PASS** | **LIVE** calls to `http://localhost:5000/api/projects` + unmocked real SDK test in `phase2FirebaseAuth.test.js` | None |
| **Expired Token** | Expired Firebase ID token rejected with `401` and `TOKEN_EXPIRED` | Wait-free live expired Google RS256 minting is not possible without waiting 60m; `auth/id-token-expired` handler verified to return `401` (`code: 'TOKEN_EXPIRED'`) | **PASS** (Automated) / **BLOCKED** (60m wait live) | **Automated (Mocked)** in `server/tests/phase2FirebaseAuth.test.js` (`authMiddleware.js` lines 16-19, 89-91) | Live 1-hour natural expiry not waited out |
| **Missing Token** | Missing / non-Bearer / empty Bearer header rejected with `401` | Returned `401 Authentication required` | **PASS** | **LIVE** call to `http://localhost:5000/api/projects` + Jest suite | None |
| **Revoked Token** | Revoked token rejected with `401` (`TOKEN_REVOKED`) | `auth/id-token-revoked` returns `401` (`TOKEN_REVOKED`) in `authMiddleware.js`; however `verifyFirebaseIdToken(token)` runs with `checkRevoked = false` by default and live revocation testing requires Firebase Admin service account private credentials (`not configured` in `server/.env`) | **PASS** (Automated) / **BLOCKED** (Live revocation) | **Automated (Mocked)** in `phase2FirebaseAuth.test.js`; inspected `server/src/config/firebaseAdmin.js` (`checkRevoked = false` default) & `server/.env` | Enable `checkRevoked = true` and add backend service account credentials if strict real-time session revocation is required |
| **Firebase UID Verification** | `decoded.uid` verified server-side and linked to MongoDB `User._id` | `GET /api/auth/me` returned `uidMatched: true`, `authType: "firebase"`, valid 24-hex Mongo `ObjectId` | **PASS** | **LIVE** call to `http://localhost:5000/api/auth/me` + `phase2FirebaseAuth.test.js` | None |
| **User ID Spoofing Prevention** | Client-supplied `userId` in query or body ignored; cross-user reads return `403`/`404` | `POST /api/projects?userId=<bobId>` with `{ userId: <bobId> }` stored `userId === aliceObjectId` (`spoofingPrevented: true`); Bob reading Alice's project returned `403 Forbidden` | **PASS** | **LIVE** 2-user (`Alice` vs `Bob`) check on `http://localhost:5000` + `phase3FirebaseIntegration.test.js` | None |

---

## 4. Application Integration Testing (All Major ResearchLens Features)

| Test Name | Expected Result | Actual Result | Status | Evidence & Test Type | Remaining Issues |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Create & Manage Research Projects** | Authenticated user creates and lists own projects | `POST /api/projects` returned `201`; `GET /api/projects` returned created project scoped to owner | **PASS** | **LIVE** `http://localhost:5000/api/projects` | None |
| **PDF Upload** | Upload multi-file research PDFs (`multipart/form-data`) | `POST /api/projects/:id/papers` with 2 synthetic academic PDFs returned `201` and persisted files/records | **PASS** | **LIVE** `http://localhost:5000/api/projects/:id/papers` | None |
| **PDF Text Extraction** | Python FastAPI (`:8000`) PyMuPDF extracts text and marks papers `COMPLETED` | Both uploaded PDFs reached `status: "COMPLETED"` with `759` and `758` extracted characters | **PASS** | **LIVE** `Express :5000` -> `FastAPI :8000 /process-pdf` -> `GET /api/projects/:id/papers` | None |
| **Keyword Extraction** | Extracted text analyzed by FastAPI NLP keyword extractor and aggregated per project | `GET /api/papers/:id/analysis` returned `200` with `50` keywords (`['quantum', 'circuits', 'error', 'fault-tolerant', 'future']`); `GET /api/projects/:id/analysis` returned `200` with `89` aggregated keywords | **PASS** | **LIVE** `FastAPI :8000` + `Express :5000` (`pytest` `18/18` keyword unit tests also pass) | None |
| **AI-Generated Summaries** | `POST /api/papers/:id/summary` produces structured summary via configured AI provider (`gemini`) | Live `POST /api/papers/:id/summary` returned **`429`** (`Gemini quota or rate limit exceeded`: Free Tier `limit: 20` requests/day exhausted on `gemini-3.8-flash`); `GET /api/papers/:id/summary` returned `200` (`summaryProvider: null`). Groq primary + Gemini fallback logic passes under mocked tests (`groqProvider.test.js`, `phase7.test.js`) | **FAIL** (Live Gemini quota) / **PASS** (Mocked Groq+Gemini) | **LIVE** `POST /api/papers/:id/summary` hit Google Gemini `429 RESOURCE_EXHAUSTED` quota limit; **Automated (Mocked)** fallback passed in `groqProvider.test.js` | External Gemini Free Tier daily quota exhausted (`AI_PROVIDER=gemini` does not automatically fall back to Groq when Gemini returns 429) |
| **Similarity Screening** | TF-IDF & cosine similarity against uploaded project corpus (`:8000`) | `POST /api/projects/:id/novelty` returned `200` (`similarityScore: 0.1978`) | **PASS** | **LIVE** `Express :5000` -> `FastAPI :8000 /similarity` (`pytest` `6/6` similarity tests also pass) | None |
| **Plagiarism Checking** | Upload draft PDF sharing verbatim sentences with paper 1 and compute match percentage | `POST /api/projects/:id/plagiarism/scan` returned `201`; scan completed (`status: "COMPLETED"`), returning `matchPercentage: 33.3` on `GET .../results` (`200`) | **PASS** | **LIVE** `Express :5000` + `FastAPI :8000` plagiarism pipeline + `phase13.test.js` | None |
| **Research Trend Discovery** | Topic frequencies and timeline extracted for project corpus | `GET /api/projects/:id/trends` returned `200` (`topKeywords: 30`, `topicTrends: 20`, `totalEligiblePapers: 2`, `status: "ALL_YEARS_MISSING"` on minimal synthetic PDFs lacking formal publication-year metadata lines) | **PASS** | **LIVE** `http://localhost:5000/api/projects/:id/trends` + `phase9.test.js` (multi-year trajectory tests pass) | Synthetic 1-page PDFs tested lacked parsed publication year headers (`ALL_YEARS_MISSING`) |
| **Research Gap Analysis** | Gap synthesis across corpus papers (`POST /api/projects/:id/gaps/analyze`) | Returned `200` with `1` structured research gap via deterministic fallback engine after Gemini `429` | **PASS** | **LIVE** `http://localhost:5000/api/projects/:id/gaps/analyze` + `phase10.test.js` | Live AI gap synthesis deferred to deterministic fallback due to Gemini `429` quota |
| **Recommendations** | Actionable future directions (`POST /api/projects/:id/recommendations`) | Returned `200` with `2` recommendations via deterministic fallback engine after Gemini `429` | **PASS** | **LIVE** `http://localhost:5000/api/projects/:id/recommendations`; **Note:** `phase11.test.js` had 1 Jest `45s` timeout failure on an unmocked Gemini `503`/`429` retry test | External Gemini rate limit (`429`) causes fallback to deterministic recommendations |
| **PDF Report Generation** | `GET /api/projects/:id/report` + client `generatePdfReport()` builds valid PDF | `GET /api/projects/:id/report` returned `200`; `generatePdfReport()` produced valid `%PDF-` document (`59,921` bytes, `2` pages, `researchlens_report_quantum_ml_2023.pdf`) | **PASS** | **LIVE** backend report JSON + real `client/src/utils/generatePdfReport.js` (`jsPDF`) + `phase12.test.js` | Browser download trigger UI not clicked (Chrome DevTools blocked) |

---

## 5. Database & Fallback Testing

| Test Name | Expected Result | Actual Result | Status | Evidence & Test Type | Remaining Issues |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Existing DB Connection & Fallback Identification** | Identify active DB configuration without changing architecture | `MONGODB_URI` is unset in `server/.env`; `server/src/index.js` runs **`mongodb-memory-server` (v7.0.14)** fallback and restores/persists snapshots via `server/db_backup.json` (`8` users, `12` projects, `23` papers, `22` analyses, `3` similarity, `31` trends, `11` gaps, `10` recommendations, `27` plagiarism scans in pre-test baseline) | **PASS** | **LIVE** inspection of `server/src/index.js`, `server/db_backup.json`, and startup logs | Running on `mongodb-memory-server` fallback (`db_backup.json`) rather than external persistent MongoDB until future migration phase |
| **User-Specific Project Ownership** | Authenticated user only reads/creates/modifies own projects | Verified on live server (`Alice` vs `Bob`: `403` cross-user rejection) and `phase3FirebaseIntegration.test.js` | **PASS** | **LIVE** + **Automated** | None |
| **Data Persistence Across Backend Restart** | Newly created projects remain accessible after killing and restarting Express backend | Created `"Phase 4 Restart Persistence Final"` on clean backend (`PID 22704`), observed `[Backup pid=22704] Saved snapshot (projects=13)` and `PRE_RESTART_COUNT: 13`, killed backend, booted new backend (`task-762`), and `GET /api/projects` + `GET /api/projects/:id` returned `200` with `"Phase 4 Restart Persistence Final"` | **PASS** (after Phase 4 fix) | **LIVE** multi-cycle restart verification (pre-existing user backup cleanly restored afterward and temp Firebase users deleted) | Initial test exposed an orphan-process overwrite race fixed in Section 6 |

---

## 6. Bug Found & Fixed During Phase 4

### Bug: Orphan `server/src/index.js` Backup Overwrite Race (`EADDRINUSE`)
- **Symptom Observed:** During the initial persistence-across-restart test, `server/db_backup.json` reverted to an older 11-project state shortly after `task-730` saved 13 projects.
- **Root Cause:**
  1. In `server/src/index.js`, the 30-second `setInterval` snapshot writer was started *before* `app.listen(PORT)` succeeded, and `server` had no `error` listener (`EADDRINUSE`).
  2. When a secondary terminal `npm start` (`PID 13336` at `9:57:46 PM`) hit port `5000` conflict, it remained alive in the event loop via the 30-second `setInterval` and continuously overwrote `server/db_backup.json` with its stale in-memory snapshot.
- **Fix Implemented (`server/src/index.js`):**
  1. Moved `setInterval(saveBackupSnapshot, 30000)` **inside** the `app.listen(PORT, () => ...)` callback so only the single instance exclusively owning port `5000` can write `db_backup.json`.
  2. Added `server.on('error', ...)` to log and exit (`process.exit(1)`) on listen failure instead of staying alive as a zombie writer.
  3. Added `SIGINT`/`SIGTERM` `gracefulShutdown` hook to flush a final snapshot on clean exit.
  4. Stopped the lingering orphan `9:57 PM` process (`PID 13336`/`532`/`2948`/`12344`) and verified restart persistence cleanly.
- **Post-Fix Regression Verification:**
  - `NODE_OPTIONS='--experimental-vm-modules' npx jest tests/phase2FirebaseAuth.test.js tests/phase3FirebaseIntegration.test.js --runInBand` -> **PASS (`2/2` suites, `9/9` tests)** after the final edit to `server/src/index.js`.
  - Clean live restart test -> **PASS (`PRE_RESTART_COUNT: 13` -> `AFTER_RESTART_PROJECTS: 1`, `200 OK`)**.

---

## 7. Remaining Issues & Recommendations

1. **External Gemini Free-Tier Quota Exhausted (`429 RESOURCE_EXHAUSTED`):**
   - `server/.env` sets `AI_PROVIDER=gemini` (`gemini-3.8-flash`), which currently returns Google Free Tier `429` (limit `20` requests/day). `gapAnalysisService` and `recommendationService` degrade cleanly to deterministic outputs, while `POST /api/papers/:id/summary` returns `429` until quota resets or `AI_PROVIDER` is switched to `groq` (`llama-3.3-70b-versatile` / `openai/gpt-oss-120b` with Gemini fallback).
   - Also caused 1 automated test failure in `tests/phase11.test.js` (`Single Paper Corpus Preliminary Framing`) due to `45000ms` Jest timeout during live Gemini retries.
2. **Interactive Chrome Browser Flows (`BLOCKED` in automation):**
   - Because Chrome DevTools remote debugging (`DevToolsActivePort`) was not active, Google Sign-In popup, Forgot Password form interaction, Logout UI redirect, and browser F5 reload persistence could not be driven in Chrome directly. Backend + token refresh + React build/code were verified, and manual click-through on `http://localhost:5173` is recommended.
3. **Token Revocation Default (`checkRevoked = false`):**
   - `firebaseAdmin.js` verifies RS256 signatures, issuer, audience, and expiry via `FIREBASE_PROJECT_ID` (`research-lens-16f39`) without `checkRevoked = true` or Admin service account credentials. Real-time session revocation enforcement would require adding service account credentials and enabling `checkRevoked = true`.
4. **Database Architecture:**
   - System still uses `mongodb-memory-server` + `db_backup.json` periodic snapshots per scope rules ("Do not start MongoDB migration"). Ensure only one backend instance runs against `server/db_backup.json` (enforced on port `5000` by the `index.js` fix).
