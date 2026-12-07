# ResearchLens Firebase Authentication Migration Plan (Phase 0)

**Purpose:** Safe, zero-data-loss migration blueprint from custom `bcrypt` + `jsonwebtoken` authentication to **Firebase Authentication** (Firebase Client SDK + `firebase-admin` ID token verification), preserving all existing MongoDB projects, papers, analyses, plagiarism scans, and Jest test coverage.

---

## 1. Old Authentication Components Inventory

| Layer | Component / File | Current Responsibility | Migration Disposition |
| :--- | :--- | :--- | :--- |
| **Frontend State** | `client/src/contexts/AuthContext.jsx` | Reads/writes `localStorage('user' \| 'token')`, listens for `auth:expired`. | **Replace internals** with Firebase `onAuthStateChanged(auth, ...)` + backend `/api/auth/session` profile sync; remove static `localStorage` JWT storage. |
| **Frontend API Client** | `client/src/utils/api.js` | Reads `localStorage.getItem('token')`, attaches `Bearer` header, clears storage on `401`. | **Update** to dynamically await `auth.currentUser?.getIdToken()` (handles automatic 1-hour Firebase token refresh) and retry once with `getIdToken(true)` on `401`. |
| **Frontend Direct `fetch()` Bypasses** | `UploadAnalyze.jsx`, `AnalysisDashboard.jsx`, `Trends.jsx`, `GapAnalysis.jsx`, `Recommendations.jsx`, `PlagiarismChecker.jsx` | 12+ raw `fetch()` calls manually reading `localStorage.getItem('token')`. | **Refactor** to call a shared `getAuthHeaders()` / `fetchApi` helper so every request receives a fresh Firebase ID token. |
| **Frontend Auth Pages & Logout** | `Login.jsx`, `Register.jsx`, `Header.jsx`, `MobileDrawer.jsx`, `Sidebar.jsx`, `Projects.jsx` | Post credentials to `/api/auth/login` & `/register`; call `logout()`. | **Migrate** to `signInWithEmailAndPassword`, `createUserWithEmailAndPassword` (+ `updateProfile`), `signOut(auth)`, and optional Google OAuth / password reset. |
| **Backend Auth Routes & Controller** | `server/src/routes/auth.js`<br>`server/src/controllers/authController.js` | `POST /api/auth/register` and `POST /api/auth/login` using `bcrypt` and `jsonwebtoken`. | **Deprecate / Replace** with `GET /api/auth/me` (profile sync/lookup) and optional `POST /api/auth/sync` (display name / initial profile provisioning). |
| **Backend Auth Middleware** | `server/src/middleware/authMiddleware.js` | Verifies HS256 JWT (including hardcoded fallback secrets) and populates `req.user.id`. | **Replace** with `firebase-admin` `admin.auth().verifyIdToken(token)` + MongoDB `User` lookup/linking, preserving `req.user.id = dbUser._id.toString()`. |
| **Backend User Model** | `server/src/models/User.js` | `{ email, password (required), name }`. | **Extend safely**: add `firebaseUid` (`unique, sparse, index`), `authProvider`, and make `password` optional (`required: false`) so existing users keep working while Firebase users require no password hash in MongoDB. |

---

## 2. APIs Depending on Old Authentication

All user-facing project and paper endpoints depend on `requireAuth` (`server/src/middleware/authMiddleware.js`) setting `req.user.id`:

- **Projects & Analytics Router (`server/src/routes/projects.js`, mounted at `/api/projects` and `/projects`):**
  - `GET /api/projects`, `POST /api/projects`, `GET /api/projects/:id`
  - `GET /api/projects/:id/papers`, `POST /api/projects/:id/papers`
  - `GET /api/projects/:id/analysis`
  - `GET /api/projects/:id/trends`, `GET /api/projects/:id/trends/topics/:term`
  - `GET /api/projects/:id/gaps`, `POST /api/projects/:id/gaps/analyze`
  - `GET /api/projects/:id/recommendations`, `POST /api/projects/:id/recommendations`, `POST /api/projects/:id/recommendations/generate`
  - `POST /api/projects/:id/novelty`, `GET /api/projects/:id/novelty`
  - `GET /api/projects/:id/report`
  - All 8 endpoints under `/api/projects/:id/plagiarism/*`
- **Papers Router (`server/src/routes/papers.js`, mounted at `/api/papers`):**
  - `GET /api/papers/:id`, `PATCH /api/papers/:id`, `DELETE /api/papers/:id`
  - `GET /api/papers/:id/analysis`
  - `POST /api/papers/:id/summary`, `GET /api/papers/:id/summary`
  - `POST /api/papers/:id/retry`, `POST /api/papers/:id/reprocess`
- **NLP Service (`nlp-service/app/main.py`):** No direct auth dependency; continues accepting internal Express requests on `127.0.0.1:8000` only after Express verifies Firebase authentication and project ownership.

---

## 3. Risks During Migration

| Risk | Severity | Root Cause in Current Codebase | Mitigation |
| :--- | :--- | :--- | :--- |
| **1. Firebase UID vs MongoDB `ObjectId` Mismatch** | **Critical** | Firebase UIDs are ~28-char alphanumeric strings, whereas `Project.userId` (`server/src/models/Project.js:4`), `PlagiarismScan.userId` (`PlagiarismScan.js:64`), and `server/src/index.js:48` (`new mongoose.Types.ObjectId(copy.userId)`) strictly require 24-hex `ObjectId`s. Passing Firebase `uid` directly as `req.user.id` will crash `Project.create` and `db_backup.json` restore. | Keep MongoDB `User._id` (`ObjectId`) as the internal foreign key (`req.user.id`). Add `firebaseUid` on `User` and resolve `firebaseUid -> User._id` inside `authMiddleware`. |
| **2. Existing Users & Data Orphaned** | **High** | `db_backup.json` contains existing `users` (with `bcrypt` hashes) owning `projects` and `plagiarismscans`. | Support dual-lookup / email-verified linking on first Firebase login (or import existing users into Firebase Auth using Firebase Admin `importUsers` with `BCRYPT` hash config). Only link by email when Firebase token has `email_verified: true`. |
| **3. Direct `fetch()` Calls Bypassing Token Refresh** | **High** | Firebase ID tokens expire every **1 hour** (vs current 24h JWT). Six frontend pages (`UploadAnalyze.jsx`, `AnalysisDashboard.jsx`, `Trends.jsx`, `GapAnalysis.jsx`, `Recommendations.jsx`, `PlagiarismChecker.jsx`) read `localStorage.getItem('token')` directly, which would send stale tokens or fail on `FormData` uploads. | Centralize all HTTP calls (including `FormData` uploads) onto an authenticated `fetchWithAuth` helper calling `await auth.currentUser.getIdToken()`. |
| **4. Hardcoded JWT Fallback Secrets Exposed** | **High** | `authMiddleware.js` lines 21–27 accept tokens signed with `'fallback_secret_for_tests_only'` and `'researchlens_secret_key_2026_jwt'`. | Remove fallback secrets during cutover; ensure they are never left active in production alongside Firebase verification. |
| **5. Breaking 13 Backend Jest Test Suites** | **Medium** | All 13 suites in `server/tests/` use `/api/auth/register` and `/api/auth/login` or `User` models directly. | Run Firebase Auth Emulator in tests or provide a clean dependency-injected `tokenVerifier` / `test`-mode adapter for Jest while verifying real Firebase Admin tokens in staging. |
| **6. Unconfigured Persistent MongoDB** | **Medium** | `MONGODB_URI` is unset in `server/.env`; server currently relies on `mongodb-memory-server` + 30s `db_backup.json` dump. | Verify `db_backup.json` persists new `firebaseUid` fields cleanly (or configure persistent `MONGODB_URI`) before migration cutover. |
| **7. Race Condition on First Login / `onAuthStateChanged`** | **Medium** | Protected routes immediately fire `/api/projects` upon `user` becoming non-null. If Firebase login succeeds before backend `User` provisioning finishes, `/api/projects` could race. | Have `authMiddleware` atomically upsert/link the `User` record (or await `/api/auth/me` inside `AuthContext` before setting `loading = false`). |

---

## 4. Safe Firebase Migration Plan (Phased Execution)

### Phase 1: Firebase Project & Credentials Setup (No Code Cutover)
1. Enable Email/Password (and optional Google) providers in Firebase Console.
2. Add frontend config env vars (`VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID`) to `client/.env` (and document in `.env.example`, never committing real credentials).
3. Add backend Firebase Admin credentials (`FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` or `GOOGLE_APPLICATION_CREDENTIALS`) to `server/.env` (gitignored).
4. Install `firebase` in `client/` and `firebase-admin` in `server/`.

### Phase 2: Backend Schema & Middleware Bridge (Zero Data Loss)
1. **Extend `server/src/models/User.js`:**
   - Add `firebaseUid: { type: String, unique: true, sparse: true, index: true }`.
   - Change `password` from `required: true` to `required: false`.
   - Add optional `authProvider: { type: String, default: 'local' }`.
2. **Create `server/src/config/firebaseAdmin.js`:** Initialize `firebase-admin` singleton from environment variables.
3. **Update `server/src/middleware/authMiddleware.js`:**
   - Primary path: Verify Bearer token with `admin.auth().verifyIdToken(token, true)` (checks revocation/expiry).
   - Resolve `User` by `firebaseUid`. If not found and `decoded.email_verified === true`, link existing `User` by `email` and set `firebaseUid`; otherwise create a new `User` document (`{ firebaseUid, email, name }`).
   - Assign `req.user = { id: dbUser._id.toString(), firebaseUid: decoded.uid, email: dbUser.email, name: dbUser.name }`.
   - *Transitional flag (optional during rollout only):* If `AUTH_ALLOW_LEGACY_JWT=true`, permit legacy `JWT_SECRET`-signed tokens (strictly removing hardcoded `'fallback_secret_for_tests_only'` and `'researchlens_secret_key_2026_jwt'`).
4. **Add `GET /api/auth/me` & `POST /api/auth/sync`** in `server/src/routes/auth.js` (protected by `requireAuth`) to return/update `{ id, name, email }` for the frontend `AuthContext`.

### Phase 3: Frontend Token Centralization & Firebase Auth Cutover
1. **Refactor direct `fetch()` calls first:** Update `UploadAnalyze.jsx`, `AnalysisDashboard.jsx`, `Trends.jsx`, `GapAnalysis.jsx`, `Recommendations.jsx`, and `PlagiarismChecker.jsx` to use a single shared `apiFetch` / `getAuthToken()` utility (eliminating all direct `localStorage.getItem('token')` reads).
2. **Initialize Firebase Client (`client/src/config/firebase.js`):** Configure `getAuth(app)`.
3. **Update `client/src/contexts/AuthContext.jsx`:**
   - Subscribe to `onAuthStateChanged(auth, async (fbUser) => ...)`.
   - When `fbUser` exists, fetch/sync profile via `GET /api/auth/me` before clearing `loading`.
   - Implement `logout` via `await signOut(auth)` (clearing any legacy `localStorage` keys).
4. **Update `Login.jsx` & `Register.jsx`:**
   - `Login.jsx`: `signInWithEmailAndPassword(auth, email, password)`.
   - `Register.jsx`: `createUserWithEmailAndPassword(auth, email, password)` + `updateProfile(cred.user, { displayName: name })` + sync name via `POST /api/auth/sync`.
   - Map Firebase error codes (`auth/invalid-credential`, `auth/email-already-in-use`, `auth/weak-password`) to user-friendly messages.

### Phase 4: User Migration, Hardening & Legacy Decommission
1. Migrate any existing `db_backup.json` / MongoDB users into Firebase Auth using `admin.auth().importUsers(...)` with `hash: { algorithm: 'BCRYPT' }` so existing users keep their exact passwords.
2. Remove `AUTH_ALLOW_LEGACY_JWT`, remove `/api/auth/login` and `/api/auth/register` (or return `410 Gone`), and remove `bcrypt` and `jsonwebtoken` if no longer needed.
3. Update `server/tests/` to run against Firebase Auth Emulator or mocked `verifyIdToken` verifier, and re-run full backend + frontend + E2E integration tests.
