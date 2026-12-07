# Phase 7 — AI Provider Reliability & Timeout Fix Report

**Project:** ResearchLens  
**Database:** MongoDB `9.0.4` (`researchlens` database)  
**Primary Provider:** Gemini (`gemini-3-flash-preview`)  
**Fallback Provider:** Groq (`openai/gpt-oss-120b`)  

---

## 1. Root Cause of Observed Timeouts

As documented in [AI_PROVIDER_RELIABILITY_AUDIT.md](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/docs/AI_PROVIDER_RELIABILITY_AUDIT.md), the live timeouts on `POST /api/papers/:id/summary` (15s) and `POST /api/projects/:id/gaps/analyze` (45s) had two interacting causes:

1. **Invalid / Stalling Primary Model:** `server/.env` was configured with `GEMINI_MODEL=gemini-3.8-flash`. Live diagnostic probes confirmed `gemini-3.8-flash` stalled at ~7.8–8.2s per call with `504 DEADLINE_EXCEEDED`, whereas `gemini-2.5-flash` and `gemini-2.5-flash-lite` returned `404` ("no longer available to new users").
2. **Unbounded Implicit SDK Retries Without Abort Timers:** `callGemini()` inside `server/src/services/aiService.js` invoked `@google/genai` (`2.28.0`) without `httpOptions.retryOptions: { attempts: 1 }`, without `httpOptions.timeout`, and without an `AbortController` `abortSignal`. Internally, `@google/genai` retried `[408, 429, 500, 502, 503, 504]` up to `5` attempts (`DEFAULT_RETRY_ATTEMPTS = 5`) with exponential delays up to `60s`, leaving HTTP connections hanging well past frontend/route timeouts while external retries kept running.

---

## 2. Files Modified & Added

### Configuration & Documentation
- `server/.env` & [server/.env.example](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/server/.env.example) — Set verified `GEMINI_MODEL=gemini-3-flash-preview`, `AI_FALLBACK_PROVIDER=groq`, `AI_REQUEST_TIMEOUT_MS=30000`, `AI_MAX_RETRIES=2`, `AI_RETRY_BASE_DELAY_MS=1000`, `AI_MAX_RETRY_DURATION_MS=20000` (secrets unchanged and never logged).
- [docs/AI_PROVIDER_RELIABILITY_AUDIT.md](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/docs/AI_PROVIDER_RELIABILITY_AUDIT.md) — Pre-implementation audit and live model probe findings.
- [docs/AI_PROVIDER_RELIABILITY_REPORT.md](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/docs/AI_PROVIDER_RELIABILITY_REPORT.md) — Final Phase 7 reliability verification report.

### Backend
- [server/src/services/aiService.js](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/server/src/services/aiService.js) — Added `validateConfiguration()`, `executeWithRetry()` with per-attempt `AbortController` timeouts + `Promise.race`, `@google/genai` SDK retry disabling (`retryOptions: { attempts: 1 }`), bounded exponential backoff with jitter and `Retry-After`/`retryDelay` parsing capped by `AI_MAX_RETRY_DURATION_MS`, non-retryable permanent/daily-quota error classification, non-secret `[AI Telemetry]` logging, `generateJsonWithAI()`, bidirectional `gemini <-> groq` fallback, dynamic `module.exports` dispatch for Jest spy compatibility, and bounded chunking (`MAX_CHUNKS = 6`).
- [server/src/index.js](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/server/src/index.js) — Logs `aiService.validateConfiguration()` status and non-secret warnings on server startup.
- [server/src/controllers/paperController.js](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/server/src/controllers/paperController.js) — Added `inFlightSummaryRequests` concurrent duplicate guard (`409`), completed-summary cache reuse unless `forceRegenerate: true`, and structured error codes / `fallbackReason`.
- [server/src/services/gapAnalysisService.js](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/server/src/services/gapAnalysisService.js) & [server/src/controllers/gapController.js](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/server/src/controllers/gapController.js) — Routed gap synthesis through `aiService.generateJsonWithAI()`, bounded `papersPayload` (`MAX_PAPERS_IN_PROMPT = 12` with snippet/summary truncation), added `inFlightGapAnalyses` lock (`409`), and surfaced `{ provider, model, fallbackUsed, fallbackReason }`.
- [server/src/services/recommendationService.js](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/server/src/services/recommendationService.js) — Unified AI recommendation synthesis on `aiService.generateJsonWithAI()`.

### Frontend
- [client/src/pages/AnalysisDashboard.jsx](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/client/src/pages/AnalysisDashboard.jsx) — Added `65000ms` request `AbortController` timeout, duplicate submission guard, `{ forceRegenerate }` option on Regenerate/Retry, clear timeout error messaging, and `(Fallback provider)` indicator.
- [client/src/pages/GapAnalysis.jsx](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/client/src/pages/GapAnalysis.jsx) — Added `65000ms` request `AbortController` timeout, inline dismissible error banner with Retry button (replacing `alert()`), and `(Fallback provider)` badge.
- [client/src/pages/Recommendations.jsx](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/client/src/pages/Recommendations.jsx) — Added `65000ms` request `AbortController` timeout and inline dismissible error banner with Retry button (replacing `alert()`).

### Tests
- [server/tests/phase7Reliability.test.js](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/server/tests/phase7Reliability.test.js) — 12 reliability tests covering `validateConfiguration()`, timeout abort + Gemini→Groq fallback on summary and gap analysis, non-retryable permanent `401`/`404` & daily quota exhaustion behavior, transient retry recovery, cached summary fast-path, `forceRegenerate`, concurrent `409` duplicate guards, and cross-user ownership checks.
- [server/tests/phase7.test.js](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/server/tests/phase7.test.js), [server/tests/groqProvider.test.js](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/server/tests/groqProvider.test.js), and [server/tests/phase10.test.js](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/server/tests/phase10.test.js) — Isolated external quota/fallback variance during deterministic unit/idempotency tests.

---

## 3. Verified Models & Reliability Configuration

Live diagnostic probes (`10s` timeout, `attempts: 1`) confirmed:
- `gemini-3-flash-preview` — **Working (`200 OK`, `1796ms`–`2087ms`)**
- `gemini-3.5-flash-lite` — **Working (`200 OK`, `2335ms`)**
- `gemini-3.1-flash-lite` — **Working (`200 OK`, `6675ms`)**
- `gemini-3.8-flash` — Rejected / stalling (`504 DEADLINE_EXCEEDED` at `~7.8s–8.2s`)
- `gemini-2.5-flash` / `gemini-2.5-flash-lite` — Rejected (`404`, unavailable to new users)
- Groq `openai/gpt-oss-120b` — **Working (`200 OK`, `1108ms` diagnostic probe; `1246ms`–`4705ms` live endpoints)**

Active configuration verified at Express startup (`[AI Config]` log):
- `primary=gemini` (`gemini-3-flash-preview`, `configured=true`)
- `fallback=groq` (`openai/gpt-oss-120b`, `configured=true`)
- `timeoutMs=30000`, `maxRetries=2`, `AI_RETRY_BASE_DELAY_MS=1000`, `AI_MAX_RETRY_DURATION_MS=20000`

---

## 4. Timeout, Retry, Telemetry & Fallback Behavior

- **Controlled Timeouts:** Every AI provider call runs under a bounded `AbortController` timeout (`30000ms` default) paired with Axios `signal`/`timeout` (for Groq/OpenAI) and `@google/genai` `httpOptions: { timeout, abortSignal, retryOptions: { attempts: 1 } }`.
- **Smart Retry Classification:** Retries happen only for transient errors (`AI_TIMEOUT`, `408`, `500`, `502`, `503`, `504`, network resets, and short per-minute `429` bursts) with exponential backoff + jitter capped at `AI_MAX_RETRY_DURATION_MS`. Permanent errors (`400`, `401`, `403`, `404`) and Free Tier daily quota exhaustion (`GenerateRequestsPerDayPerProjectPerModel-FreeTier` / multi-hour `retryDelay`) fail fast on attempt `1` without futile sleeping.
- **Bidirectional Fallback:** Both `generateStructuredSummary()` and `generateJsonWithAI()` route transient/rate-limit primary failures automatically between `gemini` and `groq`, returning exact `provider`, `model`, `fallbackUsed`, `primaryProvider`, and sanitized `fallbackReason` metadata without leaking credentials.
- **Sanitized Telemetry:** `[AI Telemetry]` logs only `{ provider, model, attempt, durationMs, status, errorCategory, finalStatus }` and `sanitizeErrorMessage()` strips API keys and Bearer tokens.

---

## 5. Live End-to-End Verification Against MongoDB `9.0.4`

Executed against running Express (`http://localhost:5000`), FastAPI NLP (`http://127.0.0.1:8000`), Firebase Authentication, and MongoDB `9.0.4` (`researchlens`):

1. **Service Health & Startup:**
   - `GET /api/health` returned `200` (`status: "ok"`, `nlp.status: "ok"`).
   - Express startup confirmed `Connected to MongoDB (database: researchlens)` and `[AI Config] primary=gemini (gemini-3-flash-preview, configured=true), fallback=groq (openai/gpt-oss-120b, configured=true), timeoutMs=30000, maxRetries=2`.
2. **Live Summary Endpoint (`POST /api/papers/:id/summary`):**
   - Primary provider (`gemini` / `gemini-3-flash-preview`) hit Google's Free Tier daily limit (`429 RESOURCE_EXHAUSTED`, limit `20` requests/day, `durationMs=369`, `errorCategory=AI_QUOTA_EXHAUSTED`), failed fast on attempt `1/3`, and automatically fell back to Groq (`openai/gpt-oss-120b`, `durationMs=1246`).
   - API response: **`200 OK` in `1637ms`** (eliminating the prior `15s` timeout), `summaryStatus: "COMPLETED"`, `aiProvider: "groq"`, `aiModel: "openai/gpt-oss-120b"`, `fallbackUsed: true`, `primaryProvider: "gemini"`, `cached: false`.
   - Immediate repeat call to `POST /api/papers/:id/summary`: **`200 OK` in `9ms`** with `cached: true`.
3. **Live Research Gap Analysis Endpoint (`POST /api/projects/:id/gaps/analyze`):**
   - When background gap analysis from paper upload was still running, a concurrent request returned **`409 Conflict` in `7ms`** (`code: "GAP_ANALYSIS_IN_PROGRESS"`), confirming the duplicate lock.
   - Once background processing settled, `POST /api/projects/:id/gaps/analyze` routed Gemini daily quota (`152ms`) to Groq fallback (`4705ms`) and returned **`200 OK` in `4886ms`** (eliminating the prior `45s` timeout), with `analysisStatus: "COMPLETED"`, `eligiblePaperCount: 2`, `gapCount: 4`, `recommendationCount: 1`, `provider: "groq"`, `model: "openai/gpt-oss-120b"`, `fallbackUsed: true`.
4. **MongoDB `9.0.4` Persistence & Data Safety:**
   - Verified directly in database `researchlens`: `paperanalyses.summaryStatus === "COMPLETED"`, `structuredSummary.provider === "groq"`, `structuredSummary.model === "openai/gpt-oss-120b"`, `gapresults` count `4`, `recommendations` count `1`, `projects.gapAnalysisStatus === "COMPLETED"`.
   - Synthetic test user, project, paper, analyses, gaps, recommendations, uploaded PDFs, and temporary Firebase test user were removed cleanly; all **157 baseline migrated records** remained intact (`users: 8`, `projects: 12`, `paper: 24`, `paperanalyses: 24`, `similarityresults: 3`, `trendresults: 31`, `gapresults: 14`, `recommendations: 12`, `plagiarismscans: 29`).

---

## 6. Automated Regression & Frontend Build Verification

- **Backend Full Regression Suite (`NODE_OPTIONS='--experimental-vm-modules' npx jest --config jest.config.json --testTimeout=120000 --runInBand --forceExit`):**
  - **Test Suites:** `16 passed, 16 total`
  - **Tests:** `231 passed, 231 total` (`68.357 s`)
- **Frontend Verification (`client/`):**
  - `npm run lint` (`oxlint`): `0 errors` (`45` pre-existing warnings in unrelated files)
  - `npm run build` (`vite build`): Passed (`2120 modules transformed`, `1.85s`)

---

## 7. Remaining Observations

- The currently configured Gemini API key is on Google's **Free Tier**, which enforces a strict `20` requests/day quota on `gemini-3-flash-preview` (`GenerateRequestsPerDayPerProjectPerModel-FreeTier`). During live testing after diagnostic probes and Jest runs consumed that daily budget, Gemini returned `429 RESOURCE_EXHAUSTED` and ResearchLens automatically completed all requests in ~1.6–4.9s via Groq (`openai/gpt-oss-120b`).
- Once the Gemini key's daily Free Tier window resets (or if upgraded to a paid tier), `gemini-3-flash-preview` serves primary traffic in ~1.8–2.1s, while Groq remains active as automatic fallback if Gemini rate-limits or stalls.
