# Phase 8 — Complete System Architecture Audit (`docs/PHASE8_SYSTEM_AUDIT.md`)

**Project:** ResearchLens  
**Audit Scope:** `client/`, `server/`, `nlp-service/`, `uploads/`, `docs/`  

---

## 1. High-Level System Architecture

| Layer | Expected Stack | Verified Implementation | Status |
| :--- | :--- | :--- | :--- |
| **Frontend** | React + Vite | React `19.2.8`, Vite `8.3.0`, React Router DOM `7.18.3`, Tailwind CSS `4.3.3`, Chart.js `4.5.1`, `jspdf` `4.2.1`, Firebase Web SDK `13.4.0` ([client/package.json](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/client/package.json)) | MATCH |
| **Backend API** | Node.js + Express.js | Express `5.2.1`, Helmet `8.3.0`, CORS `2.8.6`, Morgan `1.12.1`, Multer `2.4.0`, Express Validator `7.3.2`, Axios `1.20.0` ([server/package.json](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/server/package.json), [server/src/app.js](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/server/src/app.js)) | MATCH |
| **Database** | MongoDB + Mongoose | Local MongoDB `9.0.4` (`mongodb://127.0.0.1:27017/researchlens`) + Mongoose `8.24.5`; 9 Mongoose models in `server/src/models/` ([server/src/index.js](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/server/src/index.js)) | MATCH |
| **Authentication** | Firebase Auth + Firebase Admin SDK | Client uses Firebase Email/Password, Google Sign-In (`signInWithPopup`), `sendPasswordResetEmail`, `onAuthStateChanged` ([AuthContext.jsx](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/client/src/contexts/AuthContext.jsx)). Backend verifies ID tokens via `firebase-admin` `14.5.1` ([authMiddleware.js](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/server/src/middleware/authMiddleware.js)). Legacy bcrypt/JWT auth is absent. | MATCH |
| **AI Providers** | Google Gemini + Groq Fallback | `@google/genai` `2.28.0` (`gemini-3-flash-preview` default) with automatic Groq (`openai/gpt-oss-120b`) fallback via Axios + bounded `AbortController` timeouts & retries ([aiService.js](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/server/src/services/aiService.js)) | MATCH |
| **NLP Service** | Python + FastAPI | FastAPI + Uvicorn + PyMuPDF (`fitz`) + `winocr` + NLTK + `scikit-learn` TF-IDF/Cosine Similarity running on port `8000` ([nlp-service/app/main.py](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/nlp-service/app/main.py)) | MATCH |
| **File Storage** | PDF Upload & Local Storage | Multer disk storage to `UPLOAD_DIR` (`reasearch lens/uploads/`) using UUID `.pdf` filenames, `.pdf` extension + `application/pdf` MIME check, `MAX_PDF_SIZE_MB` (default `25MB`) ([upload.js](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/server/src/middleware/upload.js)) | MATCH |

---

## 2. Frontend Inventory (`client/src/`)

Defined routes in [App.jsx](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/client/src/App.jsx):

- **Public Routes (`PublicLayout`):**
  - `/` -> `Home.jsx` (Landing page)
  - `/login` -> `Login.jsx` (Email/Password login, Google Sign-In, Forgot Password modal/flow)
  - `/register` -> `Register.jsx` (Email/Password registration, Google Sign-In)
  - `/about` -> `About.jsx`
- **Protected Routes (`ProtectedRoute` -> checks Firebase Auth state):**
  - `/dashboard` -> `Projects.jsx` (Project list, create project, delete project if supported)
  - `/analyze` -> `UploadAnalyze.jsx` (Quick project/upload launcher)
  - `/projects/:projectId/upload` -> `UploadAnalyze.jsx` (PDF upload, processing status, retry/delete)
  - `/projects/:projectId/analysis` -> `AnalysisDashboard.jsx` (Extracted keywords, structured AI summary, regenerate/retry, fallback badge)
  - `/projects/:projectId/trends` -> `Trends.jsx` (Trend extraction Charts & topic drill-down)
  - `/projects/:projectId/gaps` -> `GapAnalysis.jsx` (AI/evidence research gap synthesis + error retry + fallback badge)
  - `/projects/:projectId/recommendations` -> `Recommendations.jsx` (Future direction recommendations + methodology details + regenerate)
  - `/projects/:projectId/novelty` -> `Novelty.jsx` (TF-IDF + Cosine Similarity screening against corpus)
  - `/projects/:projectId/plagiarism` -> `PlagiarismChecker.jsx` (Cross-paper/uploaded PDF plagiarism scan, history, detailed match sources)
  - `/projects/:projectId/report` -> `Report.jsx` (Client-side multi-section PDF report export using [generatePdfReport.js](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/client/src/utils/generatePdfReport.js) + `GET /api/projects/:id/report`)
- **Account / Navigation Components:** [Header.jsx](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/client/src/components/Header.jsx) and [Sidebar.jsx](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/client/src/components/Sidebar.jsx) display the authenticated user's name (`user.name`) and Logout action. Dedicated `/profile` or `/settings` pages are not part of the existing router.

---

## 3. Backend API Inventory (`server/src/`)

- **Auth (`routes/auth.js` -> `/api/auth`):**
  - `GET /api/auth/me` (`requireAuth`) -> resolves/provisions MongoDB `User` keyed by verified Firebase `uid` ([authMiddleware.js](file:///c:/Users/Administrator/Desktop/reasearch%20lens%20(2)/reasearch%20lens/server/src/middleware/authMiddleware.js)).
- **Health (`routes/health.js` -> `/api/health`):**
  - `GET /api/health` -> reports backend status and live FastAPI NLP service connectivity.
- **Projects (`routes/projects.js` -> `/api/projects`, `/projects`):**
  - `GET /`, `POST /`, `GET /:id`
  - `GET /:id/papers`, `POST /:id/papers` (Multer `pdfs` array up to 20 files, `25MB`/file limit)
  - Project ownership enforced via `projectController.enforceProjectOwnership`:
    - `POST /:id/analyze`
    - `POST /:id/similarity`, `POST /:id/novelty`, `GET /:id/novelty`
    - `GET /:id/trends`, `GET /:id/trends/topics/:term`
    - `GET /:id/gaps`, `POST /:id/gaps/analyze`
    - `GET /:id/recommendations`, `POST /:id/recommendations`, `POST /:id/recommendations/generate`
    - `GET /:id/report`, `GET /:id/analysis`
    - `POST /:id/plagiarism/scan`, `GET /:id/plagiarism/scans`, `GET /:id/plagiarism/scans/:scanId`, `GET /:id/plagiarism/scans/:scanId/status`, `GET /:id/plagiarism/scans/:scanId/results`, `DELETE /:id/plagiarism/scans/:scanId`, `POST /:id/plagiarism/scans/:scanId/cancel`, `GET /:id/plagiarism/summary`
- **Papers (`routes/papers.js` -> `/api/papers`):**
  - `GET /:id`, `GET /:id/analysis`, `POST /:id/summary`, `GET /:id/summary`, `POST /:id/retry`, `POST /:id/reprocess`, `PATCH /:id`, `DELETE /:id`.
- **Database Models (`server/src/models/`):**
  - `User`, `Project`, `Paper`, `PaperAnalysis`, `SimilarityResult`, `TrendResult`, `GapResult`, `Recommendation`, `PlagiarismScan`.
  - No legacy `password` or `passwordHash` fields exist on `User`.

---

## 4. NLP Microservice Inventory (`nlp-service/app/`)

- `GET /health` -> health check
- `POST /process-pdf` -> PyMuPDF text extraction + metadata (`title`, `authors`, `year`) + `winocr` fallback for scanned PDFs; detects corrupted/empty/unextractable PDFs; protects against path traversal via `os.path.basename`.
- `POST /extract-keywords` -> NLTK preprocessing/tokenization/stopword removal + ranked keyword extraction (`top_n`, max 50).
- `POST /similarity-screening` (`/novelty`) -> `scikit-learn` `TfidfVectorizer` (1–2 ngrams, sublinear TF) + `cosine_similarity` scoring and threshold classification.

---

## 5. Architecture Consistency Conclusion

All 6 architectural layers (React+Vite, Express+Node.js, MongoDB+Mongoose, Firebase Auth+Admin SDK, Gemini+Groq AI reliability layer, and Python+FastAPI NLP microservice) are active, connected cleanly, and match the Phase 1–7 specifications without conflicting legacy stacks.
