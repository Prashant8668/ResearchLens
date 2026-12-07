import React, { Suspense, lazy } from 'react';
import { BrowserRouter as Router, Routes, Route } from 'react-router-dom';
import { AuthProvider } from './contexts/AuthContext';
import ProtectedRoute from './components/ProtectedRoute';
import PublicLayout from './layouts/PublicLayout';
import SidebarLayout from './layouts/SidebarLayout';

const Home = lazy(() => import('./pages/Home'));
const Login = lazy(() => import('./pages/Login'));
const Register = lazy(() => import('./pages/Register'));
const About = lazy(() => import('./pages/About'));
const Projects = lazy(() => import('./pages/Projects'));
const UploadAnalyze = lazy(() => import('./pages/UploadAnalyze'));
const AnalysisDashboard = lazy(() => import('./pages/AnalysisDashboard'));
const Trends = lazy(() => import('./pages/Trends'));
const GapAnalysis = lazy(() => import('./pages/GapAnalysis'));
const Novelty = lazy(() => import('./pages/Novelty'));
const Report = lazy(() => import('./pages/Report'));
const Recommendations = lazy(() => import('./pages/Recommendations'));
const PlagiarismChecker = lazy(() => import('./pages/PlagiarismChecker'));

function PageLoader() {
  return (
    <div className="min-h-[60vh] flex items-center justify-center bg-dark-bg text-text-secondary">
      <div className="flex flex-col items-center gap-3">
        <div className="w-8 h-8 rounded-full border-2 border-brand-primary border-t-transparent animate-spin" />
        <span className="text-sm font-medium">Loading view...</span>
      </div>
    </div>
  );
}

function App() {
  return (
    <AuthProvider>
      <Router>
        <Suspense fallback={<PageLoader />}>
          <Routes>
            {/* Public Routes */}
            <Route element={<PublicLayout />}>
              <Route path="/" element={<Home />} />
              <Route path="/login" element={<Login />} />
              <Route path="/register" element={<Register />} />
              <Route path="/about" element={<About />} />
            </Route>

            {/* Protected Routes */}
            <Route element={<ProtectedRoute />}>
              <Route element={<PublicLayout />}>
                <Route path="/dashboard" element={<Projects />} />
              </Route>

              <Route path="/projects/:projectId" element={<SidebarLayout />}>
                <Route path="upload" element={<UploadAnalyze />} />
                <Route path="analysis" element={<AnalysisDashboard />} />
                <Route path="trends" element={<Trends />} />
                <Route path="gaps" element={<GapAnalysis />} />
                <Route path="recommendations" element={<Recommendations />} />
                <Route path="novelty" element={<Novelty />} />
                <Route path="plagiarism" element={<PlagiarismChecker />} />
                <Route path="report" element={<Report />} />
              </Route>

              <Route path="/analyze" element={<SidebarLayout />}>
                <Route index element={<UploadAnalyze />} />
              </Route>
            </Route>
          </Routes>
        </Suspense>
      </Router>
    </AuthProvider>
  );
}

export default App;
