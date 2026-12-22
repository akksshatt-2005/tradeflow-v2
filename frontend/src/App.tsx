import React, { useState, useEffect } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import ErrorBoundary from './components/ErrorBoundary';
import Login from './pages/Login';
import Signup from './pages/Signup';
import SelectCompany from './pages/SelectCompany';
// Include the dashboard shell in the entry bundle so a deployment during
// session restoration cannot strand the tab on a removed dashboard chunk.
import Dashboard from './pages/Dashboard';
const SuperAdminPortal = React.lazy(() => import('./pages/SuperAdminPortal'));

function MainApp() {
  const { user, activeCompany, loading, connectionFailed, connectionStep, elapsed, canRetry, willRetry, reconnect, showLogin } = useAuth();
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  const [forceCompanySelection, setForceCompanySelection] = useState(false);
  const [isSuperAdminRoute, setIsSuperAdminRoute] = useState(() => {
    return window.location.pathname.startsWith('/superadmin') ||
      window.location.pathname.startsWith('/admin') ||
      window.location.hash === '#superadmin';
  });

  useEffect(() => {
    const handlePopState = () => {
      setIsSuperAdminRoute(
        window.location.pathname.startsWith('/superadmin') ||
        window.location.pathname.startsWith('/admin') ||
        window.location.hash === '#superadmin'
      );
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Separate SuperAdmin Licensing Dashboard
  if (isSuperAdminRoute) {
    return (
      <SuperAdminPortal
        onBackToApp={() => {
          window.history.pushState({}, '', '/');
          setIsSuperAdminRoute(false);
        }}
      />
    );
  }

  if (loading || connectionFailed) {
    return (
      <div style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: '#f8fafc',
        color: '#64748b',
        fontSize: '13px'
      }}>
        <div role="status" style={{ textAlign: 'center', padding: 24 }}>
          <strong style={{ color: '#172e48', fontSize: 18 }}>
            {connectionFailed ? 'Couldn’t connect to TradeFlow' : 'Connecting to TradeFlow…'}
          </strong>
          <p>{connectionFailed
            ? (willRetry ? 'Retrying automatically in 10 seconds.' : 'Try again when you’re ready, or sign in.')
            : connectionStep}</p>
          {loading && elapsed >= 3 && <p aria-live="off">{elapsed} seconds elapsed</p>}
          {(connectionFailed || (canRetry && elapsed >= 5)) && <button type="button" onClick={reconnect}
            style={{ padding: '10px 22px', borderRadius: 8, border: 0, color: 'white', background: '#1559ac', cursor: 'pointer' }}>
            Retry connection
          </button>}
          {connectionFailed && <button type="button" onClick={showLogin}
            style={{ padding: '10px 16px', background: 'transparent', border: 0, color: '#1559ac', cursor: 'pointer' }}>
            Sign in instead
          </button>}
        </div>
      </div>
    );
  }

  // If not logged in
  if (!user) {
    return (
      <div>
        {authMode === 'login' ? (
          <Login onSwitchToSignup={() => setAuthMode('signup')} />
        ) : (
          <Signup onSwitchToLogin={() => setAuthMode('login')} />
        )}
      </div>
    );
  }

  // If logged in but no active company selected or user requested switcher view
  if (!activeCompany || forceCompanySelection) {
    return (
      <div>
        <SelectCompany onCompanySelected={() => setForceCompanySelection(false)} />
      </div>
    );
  }

  // Authenticated Dashboard
  return (
    <div>
      <Dashboard onSwitchCompany={() => setForceCompanySelection(true)} />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary fallbackTitle="TradeFlow encountered an unexpected error">
      <AuthProvider>
        <React.Suspense fallback={<div role="status">Loading workspace…</div>}>
          <MainApp />
        </React.Suspense>
      </AuthProvider>
    </ErrorBoundary>
  );
}
