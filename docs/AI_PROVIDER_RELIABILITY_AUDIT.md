# PHASE 7 – AI PROVIDER RELIABILITY AUDIT

**Project:** ResearchLens  
**Date:** 2026-12-06  
**Scope:** Pre-fix root-cause audit of `POST /api/papers/:id/summary` (15s timeout) and `POST /api/projects/:id/gaps/analyze` (45s timeout) against MongoDB `9.0.4`, `@google/genai` (`2.28.0`), Groq REST API, Express controllers, and React UI.

---

## 1. Inspected Components & Configuration

| Component | File Path | Observed Configuration / Behavior |
| :--- | :--- | :--- |
| **Environment Variables** | `server/.env`, `server/.env.example` | `AI_PROVIDER=gemini`, `GEMINI_MODEL=gemini-3.8-flash`, `GROQ_MODEL=openai/gpt-oss-120b`; both `GEMINI_API_KEY` and `GROQ_API_KEY` are configured on backend only. No `AI_REQUEST_TIMEOUT_MS` or `AI_MAX_RETRIES` set yet. |
| **AI Service Abstraction** | `server/src/services/aiService.js` | Supports `callGemini`, `callGroq`, and `callOpenAI`. `DEFAULT_CONFIG.geminiModel = 'gemini-3.8-flash'`, `timeoutMs = 60000` (used by Groq/OpenAI Axios calls only), `maxRetries = 2`. |
| **Summary Controller & Pipeline** | `server/src/controllers/paperController.js` | `generateSummary` calls `generateAndPersistSummary()` unconditionally (no cached summary reuse when already `COMPLETED`; no concurrent in-flight lock beyond setting `summaryStatus = 'GENERATING'`). Uses `chunkText()` (`maxChunkChars: 16000`, `chunkOverlapChars: 1000`). |
| **Gap Analysis Service & Controller** | `server/src/controllers/gapController.js`, `server/src/services/gapAnalysisService.js` | `synthesizeGapsWithAI` sends compact `papersPayload` (`limitations`/`futureWork` snippets + existing `PaperAnalysis` summaries). Calls `aiService.callGemini()` directly (`if (provider === 'gemini')`) with **no Groq fallback** and **no Groq primary support**. |
| **Recommendation Service** | `server/src/services/recommendationService.js` | `synthesizeRecommendationsWithAI` similarly checks only `gemini` / `openai` without Groq or provider fallback. |
| **Gemini SDK Internals** | `server/node_modules/@google/genai/dist/node/index.cjs` | Uses `p-retry` internally with `DEFAULT_RETRY_ATTEMPTS = 5` (1 initial + 4 retries), `DEFAULT_RETRY_INITIAL_DELAY = 1.0s`, `DEFAULT_RETRY_MAX_DELAY = 60.0s`, `DEFAULT_RETRY_EXP_BASE = 2`, retrying status codes `[408, 429, 500, 502, 503, 504]`. |
| **Frontend AI Pages** | `client/src/pages/AnalysisDashboard.jsx`, `GapAnalysis.jsx`, `Recommendations.jsx` | Track loading flags (`generatingSummaryId`, `analyzing`, `generating`), display error states, and include `ai-provider-badge`. Lack clear fallback indicator, client fetch timeout/abort safety, and consistent timeout messaging across GapAnalysis (`alert(...)` on failure). |

---

## 2. Live Diagnostic Probes (Actual Backend Keys, 10s Timeout, Single Attempt)

| Probe | Target | Latency | Observed Result |
| :--- | :--- | :---: | :--- |
| `models.list()` (`@google/genai`) | Google Gemini API | `7,712 ms` | Succeeded; listed available flash/pro models (`gemini-3-flash-preview`, `gemini-3.1-flash-lite`, `gemini-3.8-flash`, etc.). |
| `generateContent` | `gemini-3.8-flash` (previously configured) | `7,835–8,239 ms` | **504 `DEADLINE_EXCEEDED`** (`Deadline expired before operation could complete`) on single-attempt calls (plus `429 RESOURCE_EXCEEDED` when daily free-tier limit 20 was previously reached). |
| `generateContent` | `gemini-2.5-flash` / `gemini-2.5-flash-lite` | `146–281 ms` | **404 `NOT_FOUND`** (*"This model ... is no longer available to new users"*). |
| `generateContent` | `gemini-3-flash-preview` | `2,087 ms` | **200 OK** (`{"ok": true}`). |
| Groq Chat Completions | `openai/gpt-oss-120b` (`GROQ_API_KEY`) | `1,108 ms` | **200 OK** (`{"ok": true}`). |

---

## 3. Confirmed Root Causes of Timeouts

1. **Missing SDK Timeout & Hidden 5-Attempt SDK Retry Loop in `callGemini()`:**
   - `callGemini()` instantiated `new GoogleGenAI({ apiKey })` without `httpOptions.timeout`, without `httpOptions.retryOptions: { attempts: 1 }`, and without an `AbortController` (`config.abortSignal`).
   - Because `@google/genai` defaults to `5` internal retry attempts with exponential backoff up to `60s` delay on `[408, 429, 500, 502, 503, 504]`, a slow/504 response from `gemini-3.8-flash` (~8s/attempt × 5 + backoff) hung the Express endpoint for **`45s–90s+`**, triggering our Phase 6 client timeouts (`15s` on summary, `45s` on gaps).
2. **Configured Default Model (`gemini-3.8-flash`) Experiencing Upstream `504 DEADLINE_EXCEEDED`:**
   - Live probing confirmed `gemini-3.8-flash` is stalling upstream (`504 DEADLINE_EXCEEDED`), whereas `gemini-3-flash-preview` completes in ~`2s` (verified before updating `server/.env`).
3. **Missing Bidirectional Gemini ↔ Groq Fallback & Gap/Recommendation Provider Integration:**
   - `generateStructuredSummary()` only routed `groq -> gemini`, leaving `AI_PROVIDER=gemini` with **zero fallback** to configured `GROQ_API_KEY` (which responded in `1.1s`).
   - `synthesizeGapsWithAI` (`gapAnalysisService.js`) and `synthesizeRecommendationsWithAI` (`recommendationService.js`) called `callGemini()` directly and had **zero Groq support** and **zero fallback** when Gemini failed.
4. **No Request Deduplication or Cached Summary Fast-Path:**
   - `POST /api/papers/:id/summary` did not return an already-`COMPLETED` summary when `forceRegenerate` was omitted/false, nor did it block concurrent duplicate `POST` calls while generation was already in flight.
5. **Retry Logic Gaps:**
   - `callGemini()` had no `Retry-After` handling, no jitter, no total retry duration budget, and no structured per-attempt telemetry logging; permanent errors needed strict non-retry guards alongside timeout abort errors.
