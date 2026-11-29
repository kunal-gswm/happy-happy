import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { BrowserRouter, HashRouter, Link, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { MotionConfig } from 'framer-motion';
import { Bell, Bookmark, Compass, Download, FolderOpen, Home, Search, User, WifiOff } from 'lucide-react';
import { api } from './api/client.js';
import { Sidebar } from './components/Sidebar.js';
import { BrandLogo, BrandSplash } from './components/BrandLogo.js';
import { HomePage } from './pages/HomePage.js';

const DiscoverPage = lazy(() =>
  import('./pages/DiscoverPage.js').then((m) => ({ default: m.DiscoverPage }))
);
const MediaDetailPage = lazy(() =>
  import('./pages/MediaDetailPage.js').then((m) => ({ default: m.MediaDetailPage }))
);
const LibraryPage = lazy(() =>
  import('./pages/LibraryPage.js').then((m) => ({ default: m.LibraryPage }))
);
const DownloadsPage = lazy(() =>
  import('./pages/DownloadsPage.js').then((m) => ({ default: m.DownloadsPage }))
);
const WatchlistPage = lazy(() =>
  import('./pages/WatchlistPage.js').then((m) => ({ default: m.WatchlistPage }))
);
const HistoryPage = lazy(() =>
  import('./pages/HistoryPage.js').then((m) => ({ default: m.HistoryPage }))
);
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage.js').then((m) => ({ default: m.SettingsPage }))
);
const ContinueWatchingPage = lazy(() =>
  import('./pages/ContinueWatchingPage.js').then((m) => ({ default: m.ContinueWatchingPage }))
);
const LiveTvPage = lazy(() =>
  import('./pages/LiveTvPage.js').then((m) => ({ default: m.LiveTvPage }))
);

class RouteErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean; message?: string }
> {
  state = { hasError: false, message: undefined as string | undefined };

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="neu-raised rounded-[20px] p-8 text-center space-y-3">
          <div className="text-[16px] font-semibold text-[#CE8585]">Failed to load view</div>
          <p className="text-[13px] text-[#A0A5AD]">{this.state.message}</p>
          <button
            onClick={() => window.location.reload()}
            className="neu-btn rounded-[10px] px-4 py-2 text-[13px] font-medium text-[#F0F1F3]"
          >
            Reload
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function RouteFallback() {
  return (
    <div className="space-y-6 pb-12">
      <div className="neu-raised h-64 animate-pulse rounded-[20px]" />
      <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-5">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="neu-raised aspect-[2/3] animate-pulse rounded-[16px]" />
        ))}
      </div>
    </div>
  );
}

function AppShell() {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [searchFocused, setSearchFocused] = useState(false);
  const [quickSearch, setQuickSearch] = useState('');
  const [appState, setAppState] = useState<'initializing' | 'ready' | 'offline' | 'backend_unavailable'>('initializing');
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    let active = true;
    const check = async () => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        if (active) setAppState('offline');
        return;
      }
      try {
        await api.getHealth();
        if (active) setAppState('ready');
      } catch {
        if (active) setAppState('backend_unavailable');
      }
    };
    void check();

    const onOnline = () => void check();
    const onOffline = () => setAppState('offline');
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      active = false;
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  if (appState === 'initializing') {
    return <BrandSplash label="Connecting to Happy Happy..." />;
  }

  const handleQuickSearch = (e: React.FormEvent) => {
    e.preventDefault();
    navigate(quickSearch.trim() ? `/discover?q=${encodeURIComponent(quickSearch.trim())}` : '/discover');
  };

  return (
    <div className="flex min-h-screen bg-[#17191D] text-[#F0F1F3]">
      <Sidebar collapsed={sidebarCollapsed} onToggle={() => setSidebarCollapsed((c) => !c)} />

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-[72px] items-center justify-between gap-4 bg-[#17191D]/90 px-5 backdrop-blur-md md:px-10">
          <div className="flex flex-1 items-center gap-3">
            <Link to="/" className="shrink-0 md:hidden" aria-label="Happy Happy Home">
              <BrandLogo variant="icon" size="sm" />
            </Link>
            {location.pathname !== '/discover' && (
              <form
                onSubmit={handleQuickSearch}
                className={`relative transition-all duration-200 ${
                  searchFocused ? 'w-full max-w-xl' : 'w-full max-w-sm'
                }`}
              >
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#707782]" />
                <input
                  type="text"
                  value={quickSearch}
                  onFocus={() => setSearchFocused(true)}
                  onBlur={() => setSearchFocused(false)}
                  onChange={(e) => setQuickSearch(e.target.value)}
                  placeholder="Search movies, series, anime..."
                  className="neu-recessed w-full rounded-[12px] py-2.5 pl-10 pr-4 text-[13px] text-[#F0F1F3] placeholder-[#707782] transition-shadow focus:outline-none focus:ring-1 focus:ring-[#A8B9D1]/40"
                />
              </form>
            )}

            <div className="hidden items-center gap-1.5 lg:flex">
              {[
                { label: 'All', to: '/discover' },
                { label: 'Movies', to: '/movies' },
                { label: 'Series', to: '/series' },
                { label: 'Anime', to: '/anime' },
              ].map((cat) => {
                const isActive = location.pathname === cat.to;
                return (
                  <Link
                    key={cat.to}
                    to={cat.to}
                    className={`rounded-[8px] px-3 py-1.5 text-[12px] font-medium transition-all ${
                      isActive
                        ? 'neu-pressed text-[#A8B9D1]'
                        : 'neu-btn text-[#A0A5AD] hover:text-[#F0F1F3]'
                    }`}
                  >
                    {cat.label}
                  </Link>
                );
              })}
            </div>
          </div>

          <div className="flex items-center gap-3">
            {(appState === 'offline' || appState === 'backend_unavailable') && (
              <Link
                to="/library"
                className="neu-recessed inline-flex items-center gap-1.5 rounded-[10px] px-3 py-1.5 text-[11px] font-medium text-[#D4AD76]"
                title="Local Library remains available offline"
              >
                <WifiOff className="h-3.5 w-3.5" />
                {appState === 'offline' ? 'Offline — Local Ready' : 'Backend Unavailable'}
              </Link>
            )}
            <Link
              to="/downloads"
              title="Downloads & Activity"
              className="neu-btn flex h-9 w-9 items-center justify-center rounded-[10px] text-[#A0A5AD] hover:text-[#F0F1F3]"
            >
              <Bell className="h-4 w-4" />
            </Link>
            <Link
              to="/settings"
              title="Profile & Settings"
              className="neu-btn flex h-9 w-9 items-center justify-center rounded-[10px] text-[#A8B9D1]"
            >
              <User className="h-4 w-4" />
            </Link>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 px-5 pt-2 md:px-10">
          <RouteErrorBoundary>
            <Suspense fallback={<RouteFallback />}>
              <Routes>
                <Route path="/" element={<HomePage />} />
                <Route
                  path="/movies"
                  element={<DiscoverPage defaultCategory="movie" heading="Movies" />}
                />
                <Route
                  path="/series"
                  element={<DiscoverPage defaultCategory="series" heading="TV Shows" />}
                />
                <Route path="/live-tv" element={<LiveTvPage />} />
                <Route
                  path="/anime"
                  element={<DiscoverPage defaultCategory="anime" heading="Anime" />}
                />
                <Route
                  path="/discover"
                  element={<DiscoverPage defaultCategory="all" heading="Discover & Search" />}
                />
                <Route path="/media/:id" element={<MediaDetailPage />} />
                <Route path="/library" element={<LibraryPage />} />
                <Route path="/watchlist" element={<WatchlistPage />} />
                <Route path="/continue" element={<ContinueWatchingPage />} />
                <Route path="/downloads" element={<DownloadsPage />} />
                <Route path="/history" element={<HistoryPage />} />
                <Route path="/settings" element={<SettingsPage />} />
              </Routes>
            </Suspense>
          </RouteErrorBoundary>
        </main>

        <nav className="sticky bottom-0 z-30 flex items-center justify-around bg-[#14161A]/95 py-2.5 shadow-[0_-6px_18px_rgba(0,0,0,0.45)] backdrop-blur md:hidden">
          <Link to="/" className="flex flex-col items-center gap-1 text-[10px] text-[#A0A5AD]">
            <Home className="h-4 w-4" /> Home
          </Link>
          <Link
            to="/discover"
            className="flex flex-col items-center gap-1 text-[10px] text-[#A0A5AD]"
          >
            <Compass className="h-4 w-4" /> Discover
          </Link>
          <Link
            to="/library"
            className="flex flex-col items-center gap-1 text-[10px] text-[#A0A5AD]"
          >
            <FolderOpen className="h-4 w-4" /> Library
          </Link>
          <Link
            to="/watchlist"
            className="flex flex-col items-center gap-1 text-[10px] text-[#A0A5AD]"
          >
            <Bookmark className="h-4 w-4" /> Watchlist
          </Link>
          <Link
            to="/downloads"
            className="flex flex-col items-center gap-1 text-[10px] text-[#A0A5AD]"
          >
            <Download className="h-4 w-4" /> Downloads
          </Link>
        </nav>
      </div>
    </div>
  );
}

export function App() {
  const isFileProtocol = typeof window !== 'undefined' && window.location.protocol === 'file:';
  const Router = isFileProtocol ? HashRouter : BrowserRouter;

  return (
    <MotionConfig reducedMotion="user">
      <Router>
        <AppShell />
      </Router>
    </MotionConfig>
  );
}
