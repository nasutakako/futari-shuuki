import { useEffect, type ReactNode } from 'react';
import { HashRouter, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { CalendarDays, Home as HomeIcon, PenLine, Settings as SettingsIcon } from 'lucide-react';
import { AuthProvider, useAuth } from './state/auth';
import { AppDataProvider, useAppData } from './state/appData';
import { NotificationsProvider } from './state/notifications';
import { FeedbackProvider, NotificationToast } from './components/feedback';
import { LoadingScreen } from './components/ui';
import { HomePage } from './pages/Home';
import { CalendarPage } from './pages/Calendar';
import { RecordPage } from './pages/Record';
import { SettingsPage } from './pages/Settings';
import { LoginPage } from './pages/Login';
import { OnboardingPage } from './pages/Onboarding';
import { NotificationsPage } from './pages/Notifications';
import { PrivacyPage, TermsPage } from './pages/Legal';

function BottomNav() {
  const items = [
    { to: '/', label: 'ホーム', icon: HomeIcon, end: true },
    { to: '/calendar', label: 'カレンダー', icon: CalendarDays },
    { to: '/record', label: '記録', icon: PenLine },
    { to: '/settings', label: '設定', icon: SettingsIcon },
  ];
  return (
    <nav className="bottom-nav" aria-label="メインメニュー">
      {items.map(({ to, label, icon: Icon, end }) => (
        <NavLink key={to} to={to} end={end} className={({ isActive }) => (isActive ? 'active' : '')}>
          <Icon aria-hidden />
          <span>{label}</span>
        </NavLink>
      ))}
    </nav>
  );
}

function ThemeApplier() {
  const { profile } = useAppData();
  const pref = profile?.theme ?? 'system';
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const dark = pref === 'dark' || (pref === 'system' && mq.matches);
      document.documentElement.dataset.theme = dark ? 'dark' : 'light';
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#171615' : '#f6f3ee');
    };
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [pref]);
  return null;
}

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

/** ログイン・初期設定が済んでいるかで表示を切り替える */
function Gate({ children }: { children: ReactNode }) {
  const { user, initializing } = useAuth();
  if (initializing) return <LoadingScreen />;
  if (!user) return <LoginPage />;
  return (
    <AppDataProvider>
      <ThemeApplier />
      <ProfileGate>{children}</ProfileGate>
    </AppDataProvider>
  );
}

function ProfileGate({ children }: { children: ReactNode }) {
  const { profile, profileLoading, dataError } = useAppData();
  const { signOut } = useAuth();
  if (profileLoading) return <LoadingScreen />;
  if (!profile && dataError) {
    return (
      <div className="page no-nav">
        <div className="banner banner-danger">{dataError.message}</div>
        <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
          <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
            再読み込み
          </button>
          <button type="button" className="btn btn-outline" onClick={() => void signOut()}>
            ログアウト
          </button>
        </div>
      </div>
    );
  }
  if (!profile || !profile.role) return <OnboardingPage />;
  return (
    <NotificationsProvider>
      {children}
      <NotificationToast />
      <BottomNav />
    </NotificationsProvider>
  );
}

export default function App() {
  return (
    <HashRouter>
      <ScrollToTop />
      <FeedbackProvider>
        <AuthProvider>
          <div className="app">
            <Routes>
              <Route path="/privacy" element={<PrivacyPage />} />
              <Route path="/terms" element={<TermsPage />} />
              <Route
                path="*"
                element={
                  <Gate>
                    <Routes>
                      <Route path="/" element={<HomePage />} />
                      <Route path="/calendar" element={<CalendarPage />} />
                      <Route path="/record" element={<RecordPage />} />
                      <Route path="/settings" element={<SettingsPage />} />
                      <Route path="/notifications" element={<NotificationsPage />} />
                      <Route path="*" element={<HomePage />} />
                    </Routes>
                  </Gate>
                }
              />
            </Routes>
          </div>
        </AuthProvider>
      </FeedbackProvider>
    </HashRouter>
  );
}
