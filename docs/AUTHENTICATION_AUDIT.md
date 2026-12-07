# ResearchLens Authentication Audit (Phase 0)

**Audit Scope:** Complete inspection and verification of the existing authentication and authorization implementation across the React/Vite frontend, Node.js/Express backend, MongoDB persistence layer, and Python FastAPI NLP service prior to Firebase migration.  
**Constraints Observed:** Zero source code modifications, zero file deletions, zero database schema changes, and zero secret/credential exposure.

---

## 1. Current Authentication Architecture

ResearchLens currently uses a **stateless, custom email/password + JWT Bearer authentication** model hosted in the Node.js/Express backend (`server/`), paired with `localStorage`-backed client state in the React/Vite SPA (`client/`). The Python FastAPI NLP microservice (`nlp-service/`) has no authentication layer and is treated as a trusted internal service called only by the Express backend.

```text
+-----------------------+       HTTPS/HTTP + Bearer JWT       +-------------------------+
|   React / Vite SPA    | ----------------------------------> |   Express API Server    |
|  AuthContext +        |   POST /api/auth/register           |  authController.js      |
|  localStorage(token,  |   POST /api/auth/login              |  authMiddleware.js      |
|  user)                |   Authorization: Bearer <jwt>       |  bcrypt + jsonwebtoken  |
+-----------------------+                                     +-------------------------+
                                                                   |               |
                                                      Mongoose     |               | Internal HTTP
                                                      ObjectId     v               v (No Auth)
                                                              +---------+    +----------------+
                                                              | MongoDB |    | FastAPI NLP    |
                                                              | (Memory |    | Service        |
                                                              | + JSON) |    | :8000          |
                                                              +---------+    +----------------+
```

---

## 2. Frontend Authentication Implementation

### 2.1 Login, Register, Logout & Protected Routes

| Component / Page | File Path | Evidence & Behavior |
| :--- | :--- | :--- |
| **Login Page** | `client/src/pages/Login.jsx` (lines 9–60) | Submits `{ email, password }` via `fetchApi('/api/auth/login', { method: 'POST' })`. On `200`, calls `login(data.user, data.token)` from `AuthContext` and navigates to `/dashboard`. Displays `err.message` inline on failure. |
| **Register Page** | `client/src/pages/Register.jsx` (lines 9–65) | Submits `{ name, email, password }` (HTML `minLength={6}`) via `fetchApi('/api/auth/register', { method: 'POST' })`. Auto-logs in by calling `login(data.user, data.token)` and navigates to `/dashboard`. |
| **Logout Controls** | `client/src/components/Header.jsx` (lines 16–19, 44–46)<br>`client/src/components/MobileDrawer.jsx` (lines 12–16, 39)<br>`client/src/components/Sidebar.jsx` (lines 16–21, 65–67) | All three UI navigation components invoke `logout()` from `AuthContext` and `navigate('/')`. Logout is purely client-side; no backend endpoint is called. |
| **Protected Route Guard** | `client/src/components/ProtectedRoute.jsx` (lines 5–12)<br>`client/src/App.jsx` (lines 35–54) | Checks `const { user, loading } = useContext(AuthContext)`. While `loading` is true, renders `Loading...`. Otherwise renders `<Outlet />` if `user` is truthy or `<Navigate to="/login" replace />`. Protects `/dashboard`, `/projects/:projectId/*` (`upload`, `analysis`, `trends`, `gaps`, `recommendations`, `novelty`, `plagiarism`, `report`), and `/analyze`. |
| **Public Routes** | `client/src/App.jsx` (lines 27–32) | `/`, `/login`, `/register`, and `/about` render under `PublicLayout` without auth guards. |

### 2.2 Authentication Context, Hooks & API Services

| Item | File Path | Evidence & Behavior |
| :--- | :--- | :--- |
| **AuthContext & AuthProvider** | `client/src/contexts/AuthContext.jsx` (lines 3–46) | Exports `AuthContext` and `AuthProvider` with `{ user, login, logout, loading }`. On mount (lines 9–20), reads `localStorage.getItem('user')` and `localStorage.getItem('token')`, parses JSON `user`, and immediately sets `user` state **without verifying token signature or expiration against the backend**. Listens for custom window event `'auth:expired'` (lines 22–26) to clear React `user` state. |
| **Unused Scaffold Directories** | `client/src/context/`, `client/src/hooks/`, `client/src/services/` | Verified empty directories; no custom `useAuth` hook or dedicated `authService.js` exists. Components consume `useContext(AuthContext)` directly. |
| **Central API Helper (`fetchApi`)** | `client/src/utils/api.js` (lines 1–51) | Reads `localStorage.getItem('token')` (line 6), attaches `'Authorization': 'Bearer ' + token` (line 9), and sets `'Content-Type': 'application/json'`. On HTTP `401` for non-auth endpoints (lines 38–43), removes `'token'` and `'user'` from `localStorage` and dispatches `new Event('auth:expired')`. |
| **Direct `fetch()` Bypasses (Inconsistency)** | `client/src/pages/UploadAnalyze.jsx` (lines 70–76, 121–125, 165–168, 249–253, 312–320, 334–339, 382–393)<br>`client/src/pages/AnalysisDashboard.jsx` (lines 214–221)<br>`client/src/pages/Trends.jsx` (lines 153–174)<br>`client/src/pages/GapAnalysis.jsx` (lines 98–105)<br>`client/src/pages/Recommendations.jsx` (lines 93–100)<br>`client/src/pages/PlagiarismChecker.jsx` (lines 393–400) | Six pages bypass `fetchApi` for mutations, polling, or `FormData` uploads and read `localStorage.getItem('token')` directly to build `Authorization: 'Bearer ' + token`. These calls **do not** trigger the `401 -> auth:expired` session cleanup handler. |
| **Token Error Fallback in Projects** | `client/src/pages/Projects.jsx` (lines 79–91) | If `error` contains `'token'`, shows a manual `"Log In Again"` button that clears `localStorage` and navigates to `/login`. |

---

## 3. Backend Authentication Implementation

### 3.1 Routes, Controllers & Middleware

| Layer | File Path | Evidence & Behavior |
| :--- | :--- | :--- |
| **App Route Mounting** | `server/src/app.js` (lines 24–33) | Mounts `/api/auth` (`authRoutes`), `/api/projects` (`projectRoutes`), `/projects` (legacy unprefixed alias to `projectRoutes`), `/api/papers` (`paperRoutes`), and `/api` (`healthRoutes`). |
| **Auth Router** | `server/src/routes/auth.js` (lines 1–8) | Exposes only two endpoints: `POST /api/auth/register` and `POST /api/auth/login`. No `/me`, `/logout`, `/refresh`, or password-reset routes exist. |
| **Auth Controller** | `server/src/controllers/authController.js` (lines 6–79) | `register` validates `email` (`isEmail().normalizeEmail()`), `password` (`isLength({ min: 6 })`), and `name` (`notEmpty().trim()`). Checks duplicate email (`User.findOne({ email })`), hashes password, saves `User`, and returns `201` with `{ user: { id, name, email }, token }`. `login` validates `email` and non-empty `password`, compares hash, and returns `200` with `{ user: { id, name, email }, token }`, or `401` (`Invalid credentials`). |
| **Auth Middleware (`requireAuth`)** | `server/src/middleware/authMiddleware.js` (lines 3–39) | Requires `req.headers.authorization` starting with `'Bearer '`. Verifies JWT and sets `req.user = { ...decoded, id: (decoded.id || decoded.userId || decoded._id || '').toString() }`. Returns `401` (`Authentication required`) if missing/empty, or `401` (`Invalid or expired token`) if verification fails. Does **not** query `User` in MongoDB to verify the user still exists. |

### 3.2 Password Hashing, Comparison & JWT Generation / Verification

- **Password Hashing:** `bcrypt` (`^6.0.0`) with `bcrypt.genSalt(10)` and `bcrypt.hash(password, salt)` in `server/src/controllers/authController.js` (lines 22–23). Stored hashes in `db_backup.json` use `$2b$` prefix (60-character bcrypt format).
- **Password Comparison:** `bcrypt.compare(password, user.password)` in `server/src/controllers/authController.js` (line 65).
- **JWT Generation:** `jsonwebtoken` (`^9.0.3`) in `server/src/controllers/authController.js` (lines 37 and 71):
  ```js
  jwt.sign({ id: user._id }, process.env.JWT_SECRET || 'fallback_secret_for_tests_only', { expiresIn: '1d' })
  ```
- **JWT Verification & Fallback Secret Vulnerability:** In `server/src/middleware/authMiddleware.js` (lines 14–28), verification first attempts `process.env.JWT_SECRET || 'fallback_secret_for_tests_only'`, then falls back to verifying against hardcoded secrets `['fallback_secret_for_tests_only', 'researchlens_secret_key_2026_jwt']`.
- **Empirical Verification Results (Live & Middleware Tests):**
  - `POST /api/auth/register` (invalid inputs -> `400`; valid -> `201` + JWT without password; duplicate email -> `400`): **Verified PASS**.
  - `POST /api/auth/login` (wrong password -> `401`; valid -> `200` + JWT): **Verified PASS**.
  - `requireAuth` edge-case test run against `server/src/middleware/authMiddleware.js`:
    - Missing header / `Token abc` / empty `Bearer ` -> `401 Authentication required`.
    - Expired JWT (`expiresIn: -10`) -> `401 Invalid or expired token`.
    - Valid JWT signed with `JWT_SECRET` -> `next()` called with `req.user.id`.
    - **CRITICAL FINDING:** Tokens forged using hardcoded `'fallback_secret_for_tests_only'` or `'researchlens_secret_key_2026_jwt'` **succeeded (`statusCode: 200`, `nextCalled: true`)** even though `JWT_SECRET` is configured in `server/.env`.

---

## 4. Session, Token Storage & User ID Propagation

- **Session Model:** Purely stateless 24-hour (`1d`) JWTs. No server-side session table, refresh token rotation, or token revocation/blacklist exists.
- **Client Storage:** Raw JWT stored at `localStorage['token']` and user profile JSON (`{ id, name, email }`) stored at `localStorage['user']` (`client/src/contexts/AuthContext.jsx` lines 30–31).
- **User ID Propagation to Backend:**
  - The frontend does **not** pass `userId` in API request bodies or URLs; it sends `Authorization: Bearer <token>`.
  - `requireAuth` extracts `decoded.id || decoded.userId || decoded._id` into `req.user.id` (`server/src/middleware/authMiddleware.js` line 36).
  - Controllers use `req.user.id` exclusively for queries, project creation (`userId: req.user.id` in `projectController.js` line 37), scan attribution (`plagiarismController.js` lines 77, 193, 466), and ownership checks (`project.userId.toString() === userId.toString()`).

---

## 5. Protected API Routes & Dependent Features

### Public Routes
- `POST /api/auth/register` (`server/src/routes/auth.js`)
- `POST /api/auth/login` (`server/src/routes/auth.js`)
- `GET /api/health` (`server/src/routes/health.js`)

### Protected Routes (All enforce `router.use(requireAuth)`)
1. **Projects & Project-Scoped Features** (`server/src/routes/projects.js`, mounted at `/api/projects` and `/projects` in `server/src/app.js` lines 30–31):
   - `GET /api/projects` (`getProjects` — filters `{ userId: req.user.id }`)
   - `POST /api/projects` (`createProject` — assigns `userId: req.user.id`)
   - `GET /api/projects/:id` (`getProjectById` — ownership enforced)
   - `GET /api/projects/:id/papers` (`paperController.getPapersByProject` — ownership enforced via `getOwnedProject`)
   - `POST /api/projects/:id/papers` (`paperController.uploadPapers` — ownership enforced via `getOwnedProject`)
   - All sub-routes below line 40 execute `router.use('/:id', projectController.enforceProjectOwnership)`:
     - `POST /api/projects/:id/analyze` & `POST /api/projects/:id/similarity` (legacy stubs)
     - `GET /api/projects/:id/trends` & `GET /api/projects/:id/trends/topics/:term`
     - `GET /api/projects/:id/gaps` & `POST /api/projects/:id/gaps/analyze`
     - `GET /api/projects/:id/recommendations`, `POST /api/projects/:id/recommendations`, `POST /api/projects/:id/recommendations/generate`
     - `GET /api/projects/:id/report`
     - `GET /api/projects/:id/analysis`
     - `POST /api/projects/:id/novelty` & `GET /api/projects/:id/novelty`
     - `POST /api/projects/:id/plagiarism/scan`, `GET /api/projects/:id/plagiarism/scans`, `GET /api/projects/:id/plagiarism/scans/:scanId`, `GET /api/projects/:id/plagiarism/scans/:scanId/status`, `GET /api/projects/:id/plagiarism/scans/:scanId/results`, `DELETE /api/projects/:id/plagiarism/scans/:scanId`, `POST /api/projects/:id/plagiarism/scans/:scanId/cancel`, `GET /api/projects/:id/plagiarism/summary`
2. **Papers** (`server/src/routes/papers.js`, mounted at `/api/papers`):
   - All routes enforce ownership via `getOwnedPaper` (which looks up `Paper.findById(id)` -> `Project.findById(paper.projectId)` -> `project.userId.toString() === userId.toString()`):
   - `GET /api/papers/:id`
   - `GET /api/papers/:id/analysis`
   - `POST /api/papers/:id/summary` & `GET /api/papers/:id/summary`
   - `POST /api/papers/:id/retry` & `POST /api/papers/:id/reprocess`
   - `PATCH /api/papers/:id` & `DELETE /api/papers/:id`

---

## 6. Database User Storage & Schema Coupling

- **User Model (`server/src/models/User.js`):**
  ```js
  { email: { type: String, required: true, unique: true }, password: { type: String, required: true }, name: { type: String, required: true } } // + timestamps
  ```
- **Current Database Runtime (`server/src/index.js` lines 18–77):**
  - `MONGODB_URI` is not configured in `server/.env`. At startup, the server falls back to `mongodb-memory-server` (`7.0.14`) and loads/persists `server/db_backup.json` every 30 seconds.
  - Current `db_backup.json` holds `users` (7 documents with `_id`, `email`, `$2b$` bcrypt `password`, `name`, `createdAt`, `updatedAt`, `__v`), `projects` (`userId` referencing `User._id`), and `plagiarismscans` (`userId` referencing `User._id`).
- **Schema Coupling to `ObjectId`:**
  - `server/src/models/Project.js` (line 4): `userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true }`
  - `server/src/models/PlagiarismScan.js` (lines 63–68): `userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true }`
  - `server/src/index.js` (line 48): On JSON restore, `if (copy.userId && typeof copy.userId === 'string') copy.userId = new mongoose.Types.ObjectId(copy.userId);` — assumes `userId` is always a valid 24-character hex `ObjectId` string!

---

## 7. Authentication Dependencies & Environment Variables

### Dependencies
- **Backend (`server/package.json`):** `bcrypt` (`^6.0.0`), `jsonwebtoken` (`^9.0.3`), `express-validator` (`^7.3.2`), `mongoose` (`^8.24.5`), `dotenv` (`^17.4.2`). (`firebase-admin` is not installed.)
- **Frontend (`client/package.json`):** `react-router-dom` (`^7.18.3`), `axios` (`^1.20.0`, unused by UI pages). (`firebase` client SDK is not installed.)
- **NLP Service (`nlp-service/requirements.txt`):** `fastapi`, `uvicorn[standard]`, `pymupdf`, `winocr`, `nltk`, `scikit-learn`. No auth libraries.

### Environment Variables (Values Masked)
- `server/.env`: `JWT_SECRET` (set, 35 chars), `PORT`, `NLP_SERVICE_URL`, `PYTHON_SERVICE_URL` (`MONGODB_URI` unset).
- `server/.env.example`: `PORT`, `JWT_SECRET`.
- Root `.env.example`: `JWT_SECRET`, `CLIENT_URL`, `PYTHON_SERVICE_URL`, plus unused `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`.
- `client/.env`: `VITE_API_URL=http://localhost:5000`.

---

## 8. Cross-Service Authentication Dependencies (Frontend <-> Backend <-> NLP Service)

1. **Frontend -> Backend:** Coupled via `Authorization: Bearer <token>` and the JSON response contract `{ user, token }` on `/api/auth/login` and `/api/auth/register`.
2. **Backend -> NLP Service (`http://127.0.0.1:8000`):** Zero authentication coupling. `paperController.js`, `projectController.js`, `plagiarismService.js`, and `health.js` call FastAPI endpoints (`/health`, `/process-pdf/`, `/extract-keywords/`, `/similarity-screening`) directly with no API key, internal secret, or user/JWT forwarding. All tenant/user authorization happens inside Express prior to calling FastAPI.
3. **Test Suite Coupling (`server/tests/`):** All 13 backend Jest test suites (`api.test.js`, `crud.test.js`, `paperDeletion.test.js`, `phase5.test.js`–`phase13.test.js`, `groqProvider.test.js`) authenticate against `/api/auth/register` and `/api/auth/login` or create `User` documents directly with `bcrypt` and `ObjectId`s.
