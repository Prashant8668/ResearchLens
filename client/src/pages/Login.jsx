import React, { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { Loader, MailCheck, ArrowLeft } from 'lucide-react';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Input } from '../components/ui/Input';
import { useAuth } from '../hooks/useAuth';

function GoogleIcon() {
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
      />
    </svg>
  );
}

export default function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);
  const [resetMessage, setResetMessage] = useState(null);
  const [isResetMode, setIsResetMode] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);

  const { user, loading: authLoading, login, loginWithGoogle, resetPassword, isFirebaseConfigured } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const redirectTo = location.state?.from?.pathname || '/dashboard';

  if (!authLoading && user) {
    return <Navigate to={redirectTo} replace />;
  }

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(null);
    setResetMessage(null);
    setIsLoading(true);

    try {
      await login(email, password);
      navigate(redirectTo, { replace: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setIsLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setResetMessage(null);
    setIsGoogleLoading(true);

    try {
      await loginWithGoogle();
      navigate(redirectTo, { replace: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setIsGoogleLoading(false);
    }
  };

  const handlePasswordReset = async (e) => {
    e.preventDefault();
    setError(null);
    setResetMessage(null);
    setIsLoading(true);

    try {
      await resetPassword(email);
      setResetMessage('Password reset email sent. Please check your inbox and spam folder.');
    } catch (err) {
      setError(err.message);
    } finally {
      setIsLoading(false);
    }
  };

  const isBusy = isLoading || isGoogleLoading;

  return (
    <div className="flex-1 flex items-center justify-center p-4 bg-dark-bg">
      <Card className="w-full max-w-md p-8 md:p-10 shadow-lg">
        <h2 className="text-3xl font-bold text-text-primary mb-8 text-center tracking-tight">
          {isResetMode ? 'Reset Password' : 'Log In'}
        </h2>

        {!isFirebaseConfigured && (
          <div className="mb-4 p-3 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-300 text-xs text-center">
            Firebase Web configuration is not set yet. Add <code className="font-mono">VITE_FIREBASE_*</code> variables to <code className="font-mono">client/.env</code>.
          </div>
        )}

        {error && (
          <div className="mb-4 p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-red-400 text-sm text-center">
            {error}
          </div>
        )}

        {resetMessage && (
          <div className="mb-4 p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-sm text-center flex items-center justify-center gap-2">
            <MailCheck size={16} className="shrink-0" />
            <span>{resetMessage}</span>
          </div>
        )}

        {isResetMode ? (
          <form className="flex flex-col gap-6" onSubmit={handlePasswordReset}>
            <p className="text-sm text-text-muted text-center -mt-2">
              Enter your account email and we will send you a password reset link.
            </p>
            <div>
              <label className="block text-sm font-semibold text-text-secondary mb-2 uppercase tracking-wide">
                Email
              </label>
              <Input
                type="email"
                placeholder="name@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={isBusy}
                required
              />
            </div>
            <Button variant="primary" className="w-full py-3 text-base mt-1 flex items-center justify-center gap-2" type="submit" disabled={isBusy}>
              {isLoading && <Loader size={16} className="animate-spin" />}
              {isLoading ? 'Sending reset link...' : 'Send Reset Email'}
            </Button>
            <button
              type="button"
              onClick={() => {
                setIsResetMode(false);
                setError(null);
                setResetMessage(null);
              }}
              disabled={isBusy}
              className="text-sm text-text-muted hover:text-text-primary transition-colors flex items-center justify-center gap-1.5"
            >
              <ArrowLeft size={14} /> Back to Log In
            </button>
          </form>
        ) : (
          <>
            <form className="flex flex-col gap-6" onSubmit={handleSubmit}>
              <div>
                <label className="block text-sm font-semibold text-text-secondary mb-2 uppercase tracking-wide">
                  Email
                </label>
                <Input
                  type="email"
                  placeholder="name@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={isBusy}
                  required
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="block text-sm font-semibold text-text-secondary uppercase tracking-wide">
                    Password
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setIsResetMode(true);
                      setError(null);
                      setResetMessage(null);
                    }}
                    disabled={isBusy}
                    className="text-xs font-medium text-brand-primary hover:text-brand-bright transition-colors"
                  >
                    Forgot password?
                  </button>
                </div>
                <Input
                  type="password"
                  placeholder="&bull;&bull;&bull;&bull;&bull;&bull;&bull;&bull;"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={isBusy}
                  required
                />
              </div>
              <Button
                variant="primary"
                className="w-full py-3 text-base mt-2 flex items-center justify-center gap-2"
                type="submit"
                disabled={isBusy}
              >
                {isLoading && <Loader size={16} className="animate-spin" />}
                {isLoading ? 'Logging in...' : 'Log In'}
              </Button>
            </form>

            <div className="relative my-6">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-dark-border" />
              </div>
              <div className="relative flex justify-center text-xs uppercase tracking-wider">
                <span className="bg-dark-card px-3 text-text-muted font-semibold">Or</span>
              </div>
            </div>

            <Button
              type="button"
              variant="secondary"
              className="w-full py-3 text-sm font-semibold flex items-center justify-center gap-2.5"
              onClick={handleGoogleSignIn}
              disabled={isBusy}
            >
              {isGoogleLoading ? <Loader size={16} className="animate-spin" /> : <GoogleIcon />}
              {isGoogleLoading ? 'Signing in with Google...' : 'Continue with Google'}
            </Button>
          </>
        )}

        <p className="text-center text-sm font-medium text-text-muted mt-8">
          Don't have an account?{' '}
          <Link to="/register" className="text-brand-primary hover:text-brand-bright transition-colors">
            Sign up
          </Link>
        </p>
      </Card>
    </div>
  );
}
