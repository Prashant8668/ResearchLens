# Phase 9 — Security Hardening & Performance Optimization Report

**Project:** ResearchLens  
**Database:** MongoDB `9.0.4` (`mongodb://127.0.0.1:27017/researchlens`)  
**Scope:** CORS hardening, backend & frontend dependency patching, Google Sign-In verification, frontend bundle optimization, AI provider security/reliability verification, and automated + live regression testing.

---

## Executive Summary Matrix

| Area | Status | Summary Evidence |
| :--- | :--- | :--- |
| 1. Configurable CORS Allowlist | **PASS** | Wildcard `cors()` replaced in [app.js](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/server/src/app.js); allows configured `CORS_ORIGIN` / `CORS_ALLOWED_ORIGINS` / `CLIENT_URL` + dev localhost in non-production, rejects unknown/wildcard origins with `403`, handles `OPTIONS` preflight (`204`). |
| 2. Backend Vulnerabilities (`--omit=dev`) | **PASS** | Reduced from **`9` (`1 critical`, `5 high`, `3 moderate`)** to **`0` vulnerabilities** (`server/` `npm audit --omit=dev`: `found 0 vulnerabilities`). |
| 3. Frontend Vulnerabilities (`--omit=dev`) | **PARTIAL** | Reduced from **`10` (`9 high`, `1 moderate`)** to **`4 high`** (only transitive `@grpc/grpc-js <=1.13.5` under unused `@firebase/firestore` inside `firebase@13.4.0`; `0 critical`; Vite, React Router, DOMPurify, follow-redirects resolved). |
| 4. Google Sign-In Verification | **PARTIAL** (API/Code) / **NOT TESTED** (Interactive Popup) | `accounts:createAuthUri` (`google.com`, `http://localhost:5173/login`) returned `200 OK`; `GoogleAuthProvider` + `signInWithPopup` + logout + UID mapping verified in source; Chrome interactive popup `NOT TESTED` (`DevToolsActivePort` unavailable). |
| 5. Frontend Bundle Optimization | **PASS** | `React.lazy()` + `<Suspense>` route splitting + unused `axios` removal cut main entry chunk by **65.2%** (`1,227.61 kB` -> **`426.71 kB`**, gzip `370.52 kB` -> `132.94 kB`), eliminating all `>500 kB` chunk warnings. |
| 6. AI Provider Security & Reliability | **PASS** | Keys server-only, `AIServiceError` + controllers sanitize error messages, daily-quota `429` fails fast to Groq fallback (`7.36s` summary, `15.75s` gaps live), no secrets in HTTP errors or frontend bundle. |
| 7. Security & Full Regression Tests | **PASS** | Jest `17 passed, 17 total` suites / `241 passed, 241 total` tests (`64.071 s`), NLP Python `pytest` `24 passed in 3.64s`, `oxlint` `0 errors`, `vite build` `2.12s`, live Express/FastAPI/MongoDB/Firebase checks `PASS`. |

---

## 1. CORS Changes — **PASS**

- **Root Issue Resolved:** `server/src/app.js` previously used `app.use(cors())`, allowing requests from any arbitrary origin.
- **Implemented Policy ([server/src/app.js](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/server/src/app.js)):**
  - Reads comma-separated origins from `CORS_ORIGIN`, `CORS_ALLOWED_ORIGINS`, and `CLIENT_URL`, strips trailing slashes, and rejects `*`.
  - In `NODE_ENV === 'production'`, **only** explicitly configured origins are allowed (`DEV_DEFAULT_ORIGINS` is disabled).
  - In non-production (`development` / `test`), standard Vite dev/preview localhost origins (`http://localhost:5173`, `http://127.0.0.1:5173`, `http://localhost:4173`, `http://127.0.0.1:4173`) are allowed alongside configured origins.
  - Non-browser/server requests without an `Origin` header remain permitted.
  - Preflight `OPTIONS` requests return `204` with `Access-Control-Allow-Methods: GET, POST, PUT, PATCH, DELETE, OPTIONS`, `Access-Control-Allow-Headers: Content-Type, Authorization`, and `credentials: true`.
  - Unauthorized origins fail with `403` (`{ error: "CORS origin not allowed" }`) and omit `Access-Control-Allow-Origin`.
- **Environment Documentation:** Added `CORS_ORIGIN` and `CLIENT_URL` documentation to [server/.env.example](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/server/.env.example) and configured `CORS_ORIGIN=http://localhost:5173,http://127.0.0.1:5173` in `server/.env`.
- **Live Verification Against `:5000`:**
  - `Origin: http://localhost:5173` -> `200`, `Access-Control-Allow-Origin: http://localhost:5173`
  - `OPTIONS /api/projects` (`Origin: http://127.0.0.1:5173`) -> `204`, `Access-Control-Allow-Origin: http://127.0.0.1:5173`
  - `Origin: https://malicious.example.net` -> `403`, `Access-Control-Allow-Origin: null` (absent)

---

## 2. Backend Dependency Vulnerability Fixes — **PASS**

- **Baseline (`server/` `npm audit --omit=dev`):** `9` vulnerabilities (`1 critical`, `5 high`, `3 moderate`).
- **Actions Taken Without `--force`:**
  - Ran `npm audit fix` in `server/`, updating without major breaking upgrades:
    - `proxy-addr`: `2.0.7` -> `2.0.8` (**critical** `GHSA-jqcg-44mw-7w3h` resolved)
    - `mongoose`: `8.24.5` -> `8.24.12` (+ `mquery` `5.0.0` -> `5.0.1`, resolving 6 advisories)
    - `multer`: `2.4.0` -> `2.5.0` (resolving DoS advisory)
    - `body-parser`: `2.3.0` -> `2.4.0` (preserving Express `5.2.1`)
    - `ws`: `8.22.0` -> `8.23.1`
    - `follow-redirects`: `1.16.1` -> `1.16.3`
    - `ip-address`: `10.7.3` -> `10.7.7`
    - `qs`: `6.16.0` -> `6.17.1`
    - `cross-spawn`: `7.0.6` -> `7.1.2` (dev dependency critical resolved)
  - Replaced `uuid@8.3.2` (only used in [upload.js](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/server/src/middleware/upload.js)) with Node native `crypto.randomUUID()` and uninstalled `uuid`.
- **Result (`server/` `npm audit --omit=dev`):** **`found 0 vulnerabilities`**.

---

## 3. Frontend Dependency Vulnerability Fixes — **PARTIAL**

- **Baseline (`client/` `npm audit --omit=dev`):** `10` vulnerabilities (`0 critical`, `9 high`, `1 moderate`).
- **Actions Taken Without `--force`:**
  - Ran `npm audit fix` in `client/`, upgrading:
    - `vite`: `8.3.0` -> `8.4.1` (+ `rolldown` `1.2.8` -> `1.3.4`)
    - `react-router` & `react-router-dom`: `7.18.3` -> `7.18.7`
    - `dompurify`: `3.4.16` -> `3.5.1`
    - `source-map-js`: `1.2.1` -> `1.3.0`
    - `postcss`: `8.5.28` -> `8.5.34`
    - `nanoid`: `3.3.19` -> `3.3.20`
    - `set-cookie-parser`: `2.7.2` -> `2.7.3`
  - Uninstalled unused `axios` (eliminating `follow-redirects` from client tree) while keeping used dependencies (`tailwind-merge` retained after `Input.jsx` import check).
- **Result (`client/` `npm audit --omit=dev`):** **`4 high` vulnerabilities remaining** (`0 critical`).

---

## 4. Remaining Audit Findings

1. **Client Transitive `@grpc/grpc-js <=1.13.5` (4 high via `@firebase/firestore` -> `firebase@13.4.0`):** `npm audit` suggests `npm audit fix --force` which would downgrade `firebase` to `9.14.0` (breaking change). ResearchLens's client bundle uses only `firebase/auth` (not Firestore), so `@firebase/firestore` is neither imported nor bundled into `dist/`. No breaking downgrade was forced.
2. **Server Dev-Only Transitive `glob`/`minimatch` (18 moderate under `jest@30.5.2`):** Dev/test tooling only; absent from `--omit=dev` production dependencies.

---

## 5. Google Sign-In Verification — **PARTIAL** (Config/Code) / **NOT TESTED** (Interactive Popup)

- **Code & Identity Toolkit Verification (`PASS`):**
  - Inspected [AuthContext.jsx](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/client/src/contexts/AuthContext.jsx) and [Login.jsx](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/client/src/pages/Login.jsx): `GoogleAuthProvider` + `signInWithPopup`, `onAuthStateChanged` session persistence, Firebase UID mapping (`mapFirebaseUser`), and `signOut` logout remain cleanly wired.
  - Queried Firebase Identity Toolkit `accounts:createAuthUri` with `providerId: "google.com"` and `continueUri: "http://localhost:5173/login"`: returned **`200 OK`**, `hasAuthUri: true`, `error: null`, confirming Google provider & `localhost` authorized domain are enabled on Firebase project `research-lens-16f39`.
  - Backend Firebase UID resolution & provisioning verified via `/api/auth/me` (`200`, `uidMatched: true`).
- **Interactive Browser Popup (`NOT TESTED`):** Real Google OAuth popup flow in Chrome could not be exercised because Chrome remote debugging (`DevToolsActivePort`) was unavailable on the host.

---

## 6. Frontend Bundle Size Before & After — **PASS**

- **Optimizations Applied:**
  - Converted all route pages in [client/src/App.jsx](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/client/src/App.jsx) (`Home`, `Login`, `Register`, `About`, `Projects`, `UploadAnalyze`, `AnalysisDashboard`, `Trends`, `GapAnalysis`, `Novelty`, `Report`, `Recommendations`, `PlagiarismChecker`) to `React.lazy()` with a theme-matched `<Suspense fallback={<PageLoader />}>`.
  - Uninstalled unused `axios` from `client/package.json`.

| Metric / Asset | Before Optimization (Vite 8.3.0) | After Optimization (Vite 8.4.1) | Change |
| :--- | :---: | :---: | :---: |
| **Main Entry Bundle (`index-*.js`)** | **`1,227.61 kB`** (`370.52 kB` gzip) | **`426.71 kB`** (`132.94 kB` gzip) | **`-65.2%`** (`-800.90 kB`) |
| `generatePdfReport-*.js` (lazy on `/report`) | Bundled into entry (`>500 kB` warn) | `410.41 kB` (`133.19 kB` gzip) | Split cleanly |
| `Trends-*.js` / Chart.js (lazy on `/trends`) | Bundled into entry (`>500 kB` warn) | `202.16 kB` (`67.57 kB` gzip) | Split cleanly |
| `html2canvas-*.js` | `199.48 kB` (`46.77 kB` gzip) | `199.22 kB` (`46.48 kB` gzip) | Async chunk |
| Route Page Chunks (Home, Login, Gaps, etc.) | Bundled into entry | `1.62 kB – 34.17 kB` each | On-demand |
| `index-*.css` | `67.05 kB` (`11.22 kB` gzip) | `67.13 kB` (`11.23 kB` gzip) | Unchanged |
| **Chunks > 500 kB Warning** | 1 warning | **0 warnings** | Resolved |

---

## 7. AI Provider Verification & Error Redaction — **PASS**

- Verified API keys remain strictly inside `server/.env` and excluded from Git and `client/dist/assets/*.js`.
- Hardened `AIServiceError` constructor in [aiService.js](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/server/src/services/aiService.js) plus HTTP error responses in [paperController.js](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/server/src/controllers/paperController.js) and [gapController.js](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/server/src/controllers/gapController.js) to sanitize messages via `sanitizeErrorMessage()` before database or HTTP response serialization (bug caught and fixed while writing `phase9Security.test.js`).
- Live test confirmed Gemini Free Tier `429 RESOURCE_EXHAUSTED` failed fast without infinite retries and automatically completed via Groq (`openai/gpt-oss-120b`): Summary in `7.36s` (`200 OK`) and Gap Analysis (`4` gaps) in `15.75s` (`200 OK`).

---

## 8. Final Test Results

- **Backend Full Jest Suite:** **`17 passed, 17 total`** suites; **`241 passed, 241 total`** tests (`0` failed, `0` skipped) in `64.071 s`, including new [phase9Security.test.js](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/server/tests/phase9Security.test.js) (`10/10` security tests).
- **Frontend Lint & Build (`client/`):**
  - `npm run lint` (`oxlint`): **`0` errors** (`45` pre-existing warnings).
  - `npm run build`: **Passed** (`2120` modules in `2.12s`, `0` chunk size warnings).
- **NLP Python Tests (`nlp-service/`):** **`24 passed in 3.64s`** (`test_keywords.py`, `test_similarity.py`).
- **Dependency Audits (`--omit=dev`):**
  - `server/`: **`0` vulnerabilities**
  - `client/`: **`4 high` vulnerabilities** (all in transitive `@grpc/grpc-js` under `@firebase/firestore`; `0 critical`)
- **Live Stack Verification (`:5000` + `:8000` + MongoDB `9.0.4` + Firebase Auth):**
  - `GET /api/health` (`Origin: http://localhost:5173`): `200`, `nlp.status: "ok"`, ACAO returned.
  - `OPTIONS /api/projects` (`Origin: http://127.0.0.1:5173`): `204`, ACAO returned.
  - `GET /api/health` (`Origin: https://malicious.example.net`): `403`, ACAO omitted.
  - `GET /api/auth/me`: `200`, `uidMatched: true`.
  - Live `POST /api/papers/:id/summary`: `200` (`7363ms`, `groq`).
  - Live `POST /api/projects/:id/gaps/analyze`: `200` (`15746ms`, `4` gaps, `groq`).
  - MongoDB `researchlens` post-cleanup baseline intact (`157` migrated records preserved across all `9` collections).

---

## 9. Files Modified in Phase 9

- [server/src/app.js](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/server/src/app.js) — Strict configurable `CORS_ORIGIN` / `CORS_ALLOWED_ORIGINS` / `CLIENT_URL` allowlist, preflight `OPTIONS` handling, wildcard rejection, `403` CORS error handler.
- [server/.env.example](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/server/.env.example) & `server/.env` — Added `CORS_ORIGIN` and `CLIENT_URL` configuration.
- [server/src/middleware/upload.js](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/server/src/middleware/upload.js) — Replaced `uuid` dependency with Node built-in `crypto.randomUUID()`.
- [server/package.json](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/server/package.json) & `server/package-lock.json` — Removed `uuid` and patched `proxy-addr`, `mongoose`, `multer`, `body-parser`, `ws`, `follow-redirects`, `ip-address`, `qs`, `cross-spawn`.
- [client/package.json](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/client/package.json) & `client/package-lock.json` — Removed unused `axios` and patched `vite`, `react-router`, `react-router-dom`, `dompurify`, `source-map-js`, `postcss`, `nanoid`, `set-cookie-parser`.
- [client/src/App.jsx](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/client/src/App.jsx) — Route-level `React.lazy()` code splitting + `<Suspense>` loader fallback.
- [server/src/services/aiService.js](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/server/src/services/aiService.js), [server/src/controllers/paperController.js](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/server/src/controllers/paperController.js), [server/src/controllers/gapController.js](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/server/src/controllers/gapController.js) — Enforced secret redaction in `AIServiceError` and API error responses.
- [server/tests/phase9Security.test.js](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/server/tests/phase9Security.test.js) — Added `10` Phase 9 security regression tests.
- [docs/PHASE9_SECURITY_PERFORMANCE_REPORT.md](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/docs/PHASE9_SECURITY_PERFORMANCE_REPORT.md) — Phase 9 verification report.

---

## 10. Remaining Security Risks & Notes

1. **Client Transitive `@grpc/grpc-js` (`4 high`):** Remains inside `@firebase/firestore` bundled in `firebase@13.4.0`. Unused by ResearchLens's `firebase/auth`-only client, and cannot be removed by npm without a breaking `firebase` downgrade or Firebase releasing an upstream SDK update.
2. **Production Origin Configuration Requirement:** Before deploying externally, set `NODE_ENV=production` and configure the exact HTTPS production frontend origin(s) in `CORS_ORIGIN` and Firebase Authorized Domains.
3. **Interactive Chrome Google Sign-In Verification Pending:** `signInWithPopup` should be smoke-tested manually or with Chrome remote debugging enabled (`chrome://inspect/#remote-debugging`) before public release.
4. **AI Free-Tier Quotas:** Production traffic should use paid-tier Gemini/Groq API keys to prevent Free Tier throttling (`20` RPD Gemini / `8,000` TPM Groq).
