# Research Paper Summary Generation — Groq Primary & Reliability Report

**Date:** 2026-12-07  
**Scope:** Research Paper Summary Generation ONLY (isolated from Gap Analysis, Recommendations, Similarity Screening, Plagiarism Checking, Trends, Project Deletion, MongoDB architecture, and Firebase Authentication).

---

## 1. Executive Summary

Research Paper Summary Generation in ResearchLens now routes **primarily to Groq (`openai/gpt-oss-120b`)** with **Google Gemini (`gemini-3-flash-preview`) as automatic secondary fallback**. General `AI_PROVIDER=gemini` remains untouched for Research Gap Analysis and Recommendations so only Summary Generation switches to Groq primary.

Key reliability, security, and quality improvements delivered:
1. **Isolated Summary AI Routing (`groq` Primary + `gemini` Fallback)**: All manual (`POST /api/papers/:id/summary`) and automatic upload-time background summaries route primarily to Groq (`openai/gpt-oss-120b` via `GROQ_API_KEY` / `GROQ_MODEL`) and fall back to Gemini (`GEMINI_API_KEY` / `GEMINI_MODEL`), using only the existing supported environment variables while `AI_PROVIDER=gemini` remains untouched for Gap Analysis and Recommendations.
2. **Live Model & Reasoning Token Audit**: Probed Groq `openai/gpt-oss-120b` directly with the configured credential. Observed that `openai/gpt-oss-120b` emits internal reasoning tokens alongside structured JSON (`reasoning_tokens` reported in `completion_tokens_details`). An overly tight `max_tokens` (e.g., `300`) caused `400 json_validate_failed` (`max completion tokens reached before generating a valid document`), whereas omitting a low cap lets `openai/gpt-oss-120b` return complete schema-compliant JSON cleanly in ~2s.
3. **MongoDB Cache Protection**: Fixed `generateAndPersistSummary()` so a failed `forceRegenerate` request NEVER overwrites an already `COMPLETED` `structuredSummary` or flips `summaryStatus` from `'COMPLETED'` to `'GENERATING'` / `'FAILED'`. Cached `COMPLETED` summaries are returned immediately without external AI calls (`cached: true`).
4. **Richer Grounded Summary Schema & Token Telemetry**: Extended `SYSTEM_PROMPT`, `validateStructuredSummary()`, and `PaperAnalysis` with additive optional fields (`researchTitle`, `datasetContext`, `conclusion`, `futureScope`, `aiModel`, `tokenUsage`) while maintaining 100% backward compatibility with all existing fields (`researchProblem`, `objective`, `methodology`, `keyFindings`, `limitations`) and preserving `extractedKeywords`.
5. **Frontend Cache-Safe Regeneration UI**: Updated `client/src/pages/AnalysisDashboard.jsx` to default the summary badge/actions to `summaryProvider` (`groq` / `openai/gpt-oss-120b`), render optional enriched sections and token count when available, and keep displaying the preserved cached summary beneath an inline Retry error banner if regeneration fails.

---

## 2. Live Groq Model Verification (`openai/gpt-oss-120b`)

| Check | Outcome | Observed Measurements |
|---|---|---|
| Low token cap probe (`max_tokens: 300`) | Failed as expected | HTTP `400`, `code: "json_validate_failed"`, `elapsedMs: 924`, reason: reasoning tokens consumed cap before JSON finished |
| Standard chat-completions probe (`temperature: 0.1`, `response_format: { type: "json_object" }`) | **PASS (`200 OK`)** | `model: "openai/gpt-oss-120b"`, `elapsedMs: 1991`, `prompt_tokens: 238`, `completion_tokens: 698` (`reasoning_tokens: 267`), `total_tokens: 936`, valid 9-field JSON returned |

---

## 3. Files Modified & Created

### Configuration
- **`server/.env`** *(existing supported env variables only)*: Retains `AI_PROVIDER=gemini` with `GROQ_API_KEY`, `GROQ_MODEL=openai/gpt-oss-120b`, `GEMINI_API_KEY`, and `GEMINI_MODEL=gemini-3-flash-preview`.
- **`server/.env.example`**: Documented `AI_PROVIDER`, `AI_FALLBACK_PROVIDER`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `GROQ_API_KEY`, and `GROQ_MODEL=openai/gpt-oss-120b` with placeholder values only (no secrets).

### Backend
- **`server/src/models/PaperAnalysis.js`**: Added optional `structuredSummary.researchTitle`, `structuredSummary.datasetContext`, `structuredSummary.conclusion`, `structuredSummary.futureScope`, top-level `aiModel`, and `tokenUsage`. Preserved all existing fields and indexes.
- **`server/src/services/aiService.js`**:
  - Added `getSummaryProvider()`, `getSummaryModel()`, `getSummaryFallbackProvider()`, `isSummaryConfigured()`.
  - Added `normalizeTokenUsage()` and `mergeTokenUsage()` to track prompt, completion, total, and reasoning tokens across single-pass and chunked summaries.
  - Updated `SYSTEM_PROMPT` and `validateStructuredSummary()` cleanly with backward compatibility.
- **`server/src/controllers/paperController.js`**:
  - Updated background upload trigger to use `aiService.isSummaryConfigured()`.
  - Updated `generateAndPersistSummary()` to resolve Summary primary (`groq`) + fallback (`gemini`), aggregate/persist `tokenUsage` and `aiModel`, preserve existing `extractedKeywords`, and protect existing `COMPLETED` summaries if `forceRegenerate` fails.
  - Updated `POST /api/papers/:id/summary`, `GET /api/papers/:id/summary`, and `GET /api/projects/:id/analysis` responses with `summaryProvider`, `summaryModel`, `tokenUsage`, `chunksProcessed`, and `existingSummaryPreserved`.
- **`server/src/index.js`**: Logged `[AI Config]` with `summaryPrimary` and `summaryFallback` status alongside general `primary`/`fallback`.

### Frontend
- **`client/src/pages/AnalysisDashboard.jsx`**:
  - Resolved summary badge/action provider from `analysis.summaryProvider || analysis.aiProvider || 'groq'`.
  - Displayed optional `researchTitle`, `datasetContext`, `conclusion`, `futureScope`, and `tokenUsage.totalTokens` in the existing Summary card style.
  - Displayed failed regeneration errors in a non-destructive banner above the preserved cached summary with a **Retry** button instead of hiding the existing summary.

### Automated Tests
- **`server/tests/summaryGroqPrimary.test.js`** *(New, 9 tests)*: Covers Groq `openai/gpt-oss-120b` primary routing with `AI_PROVIDER=gemini`, token persistence, `429` -> Gemini fallback, timeout -> Gemini fallback, dual-provider failure without infinite retry or secret leakage, `401` immediate failure without fallback, cached `COMPLETED` hit without AI call, `forceRegenerate` failure cache preservation in MongoDB, long multi-chunk PDF summarization + token aggregation, and Firebase ownership + `409` concurrent guard.
- **`server/tests/phase7.test.js`** & **`server/tests/phase7Reliability.test.js`**: Preserved legacy Gemini-primary test assertions via existing `AI_PROVIDER` test overrides.

---

## 4. Verification Results

### 4.1 Targeted AI & Summary Jest Test Suites
- Command: `npx jest tests/phase7.test.js tests/phase7Reliability.test.js tests/groqProvider.test.js tests/summaryGroqPrimary.test.js --runInBand` (`NODE_OPTIONS='--experimental-vm-modules'`)
- Result: **4 passed, 4 total suites | 59 passed, 59 total tests** (`21.336 s`, 0 failed, 0 skipped).

### 4.2 Complete Backend Jest Regression Suite
- Command: `npx jest --config jest.config.json --runInBand --testTimeout=120000` (`NODE_OPTIONS='--experimental-vm-modules'`)
- Result: **19 passed, 19 total suites | 254 passed, 254 total tests** (`108.852 s`, 0 failed, 0 skipped).
- Passing suites: `phase11.test.js`, `phase5.test.js`, `phase7Reliability.test.js`, `phase6.test.js`, `groqProvider.test.js`, `phase13.test.js`, `phase7.test.js`, `summaryGroqPrimary.test.js`, `phase2FirebaseAuth.test.js`, `phase12.test.js`, `phase9Security.test.js`, `paperDeletion.test.js`, `phase9.test.js`, `phase3FirebaseIntegration.test.js`, `phase10.test.js`, `projectDeletion.test.js`, `phase8.test.js`, `api.test.js`, `crud.test.js`.
- Note: The outer `npx jest` command exited with code `1` after reporting all 254 tests passed due to an existing asynchronous background `runGapAnalysisForProject` task warning triggered during test teardown in an unrelated older suite (`gapAnalysisService.js:734`).

### 4.3 Frontend Lint & Build
- `npm run lint` (`oxlint`): **0 errors**, 45 pre-existing warnings (`177ms`, 44 files).
- `npm run build` (`vite build`): **PASS** (`✓ built in 3.61s`, `dist/assets/AnalysisDashboard-*.js` built cleanly).

### 4.4 Live End-to-End API Verification (MongoDB 9.0.4 + Real Firebase Auth + Live Groq API)
Executed end-to-end against local MongoDB `9.0.4` (`database: researchlens`), real Firebase ID token (`Identity Toolkit`), Express backend, and live Groq API (`openai/gpt-oss-120b`), with all temporary test records deleted afterward:
- **`POST /api/papers/:id/summary` (Live Generation)**:
  - HTTP `200`, elapsed `2118 ms` (Express route timing `2082.669 ms`)
  - `aiProvider: "groq"`, `aiModel: "openai/gpt-oss-120b"`, `fallbackUsed: false`, `cached: false`
  - `tokenUsage`: `promptTokens: 846`, `completionTokens: 683` (`reasoningTokens: 361`), `totalTokens: 1529`
  - All 9 structured sections (`researchTitle`, `researchProblem`, `objective`, `methodology`, `datasetContext`, `keyFindings` [3], `conclusion`, `limitations` [2], `futureScope` [1]) generated and stored.
- **`POST /api/papers/:id/summary` (Repeated Request / Cache Hit)**:
  - HTTP `200`, elapsed `18 ms` (Express route timing `14.046 ms`)
  - `cached: true`, `aiProvider: "groq"`, `aiModel: "openai/gpt-oss-120b"`
- **`GET /api/papers/:id/summary`**:
  - HTTP `200` (Express route timing `11.928 ms`), `summaryStatus: "COMPLETED"`, `cached: true`, persisted `tokenUsageTotal: 1529`.

---

## 5. Security & Scope Checklist

- **API Key Hygiene**: `GROQ_API_KEY` and `GEMINI_API_KEY` are kept strictly in `server/.env`, redacted by `aiService.sanitizeErrorMessage()`, never committed to `server/.env.example`, and never leaked in API error responses or test/report output.
- **No Unrelated Changes**: Gap Analysis, Recommendations, Similarity Screening, Plagiarism Checker, Trends, Project Delete, MongoDB configuration, and Firebase Authentication remain functionally unchanged.
