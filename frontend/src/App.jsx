import { BrowserRouter, Routes, Route, NavLink, useLocation, Navigate } from 'react-router-dom';
import { useState, useEffect } from 'react';
import { CURRENCIES, setCurrency, selectedCurrency, rateInfo, loadRates, useCurrency } from './lib/currency';
import { AuthProvider, useAuth } from './context/AuthContext';
import Dashboard from './pages/Dashboard';
import UploadGame from './pages/UploadGame';
import GameDetail from './pages/GameDetail';
import Inventory from './pages/Inventory';
import Orders from './pages/Orders';
import AddInventory from './pages/AddInventory';
import BulkImport from './pages/BulkImport';
import Login from './pages/Login';
import ResetPassword from './pages/ResetPassword';
import SeasonFixtures from './pages/SeasonFixtures';
import Eli from './pages/Eli';
import { MarketProvider, useMarket, alertBadgeCount, marketUnknown } from './context/MarketContext';
import IntelPanel from './components/market/IntelPanel';
import MarketDrawer from './components/market/MarketDrawer';

// ── Protected route wrapper ──────────────────────────────────────────────────

function ProtectedRoute({ children }) {
  const { user } = useAuth();
  if (user === undefined) {
    // Still loading — show blank (avoids flash)
    return <div style={{ minHeight: '100vh', background: '#0f1117' }} />;
  }
  if (!user) return <Navigate to="/login" replace />;
  return children;
}

// ── Currency switch (display only; data stays EUR) ──────────────────────────

function CurrencySwitch() {
  useCurrency();
  const sel = selectedCurrency(), fx = rateInfo();
  const when = fx ? new Date(fx.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : null;
  return (
    <div style={{ marginTop: 'auto', padding: '12px 16px', borderTop: '1px solid #2a2d3a' }}>
      <div className="sidebar-section-label" style={{ padding: 0, marginBottom: 6 }}>Currency</div>
      <div role="radiogroup" aria-label="Display currency" style={{ display: 'flex', gap: 4, background: '#0f1117', borderRadius: 8, padding: 3 }}>
        {Object.entries(CURRENCIES).map(([c, s]) => (
          <button key={c} role="radio" aria-checked={sel === c} onClick={() => setCurrency(c)}
            style={{ flex: 1, minHeight: 32, border: 0, borderRadius: 6, cursor: 'pointer', fontSize: 13, fontWeight: 600,
              background: sel === c ? '#1D9E75' : 'transparent', color: sel === c ? '#fff' : '#94a3b8' }}>
            {s} {c}
          </button>
        ))}
      </div>
      <div style={{ fontSize: 11, color: '#64748b', marginTop: 6, lineHeight: 1.4 }}>
        {fx
          ? <>BOI rate {when}: €1 = £{fx.perEur.GBP.toFixed(4)} = ₪{fx.perEur.ILS.toFixed(4)}{fx.stale ? ' (stale)' : ''}</>
          : sel !== 'EUR' ? 'Rates unavailable - showing EUR' : 'Data is stored in EUR'}
      </div>
    </div>
  );
}

// ── Sidebar ───────────────────────────────────────────────────────────────────

function Sidebar({ open, onClose }) {
  const location = useLocation();
  const { user, logout } = useAuth();

  return (
    <>
      <div className={`overlay ${open ? 'show' : ''}`} onClick={onClose} />
      <nav className={`sidebar ${open ? 'open' : ''}`}>
        <div className="sidebar-logo">
          <h1>⚽ Game Profitability</h1>
          <span>Dashboard</span>
        </div>
        <div className="sidebar-nav">
          {/* ── Analytics ─────────────────────────────── */}
          <div className="sidebar-section-label">Analytics</div>

          <NavLink to="/" end className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`} onClick={onClose}>
            <svg width="16" height="16" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
              <rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/>
              <rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>
            </svg>
            Dashboard
          </NavLink>

          <NavLink to="/upload" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`} onClick={onClose}>
            <svg width="16" height="16" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
              <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/>
              <polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>
            </svg>
            Add Game
          </NavLink>

          <NavLink to="/eli" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`} onClick={onClose}>
            <svg width="16" height="16" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
              <rect x="2" y="5" width="20" height="14" rx="2"/><line x1="2" y1="10" x2="22" y2="10"/>
              <circle cx="17" cy="14.5" r="1.5"/>
            </svg>
            Eli Debt
          </NavLink>

          {/* ── Inventory ─────────────────────────────── */}
          <div className="sidebar-section-label" style={{ marginTop: 8 }}>Inventory</div>

          <NavLink to="/inventory" end className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`} onClick={onClose}>
            <svg width="16" height="16" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
              <rect x="2" y="7" width="20" height="14" rx="2"/>
              <path d="M16 7V5a2 2 0 00-2-2h-4a2 2 0 00-2 2v2"/>
              <line x1="12" y1="12" x2="12" y2="16"/><line x1="10" y1="14" x2="14" y2="14"/>
            </svg>
            All Inventory
          </NavLink>

          <NavLink to="/orders" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`} onClick={onClose}>
            <svg width="16" height="16" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
              <path d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2"/>
              <rect x="9" y="3" width="6" height="4" rx="1"/>
              <line x1="9" y1="12" x2="15" y2="12"/><line x1="9" y1="16" x2="12" y2="16"/>
            </svg>
            Orders
          </NavLink>

          {/* ── Season ────────────────────────────── */}
          <div className="sidebar-section-label" style={{ marginTop: 8 }}>Season</div>

          <NavLink to="/fixtures" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`} onClick={onClose}>
            <svg width="16" height="16" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>
            Season Fixtures
          </NavLink>

          {/* ── Market (GameYield Intelligence, inside this dashboard) ── */}
          <div className="sidebar-section-label" style={{ marginTop: 8 }}>Market</div>
          <MarketNav onClose={onClose} />
        </div>

        <CurrencySwitch />

        {/* ── User / Logout ─────────────────────────── */}
        {user && (
          <div style={{
            padding: '16px',
            borderTop: '1px solid #2a2d3a',
          }}>
            <div style={{ fontSize: 12, color: '#64748b', marginBottom: 8 }}>
              Signed in as <strong style={{ color: '#94a3b8' }}>{user.username}</strong>
            </div>
            <button
              onClick={() => { logout(); onClose(); }}
              style={{
                width: '100%',
                padding: '8px 12px',
                background: 'transparent',
                border: '1px solid #2a2d3a',
                borderRadius: 6,
                color: '#94a3b8',
                fontSize: 13,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                <path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4"/>
                <polyline points="16 17 21 12 16 7"/>
                <line x1="21" y1="12" x2="9" y2="12"/>
              </svg>
              Sign Out
            </button>
          </div>
        )}
      </nav>
    </>
  );
}

// ── Market nav: panel toggle with the 24h alert count, and the radar's own site ──

function MarketNav({ onClose }) {
  const { panelOpen, togglePanel, overview, overviewError } = useMarket();
  const n = alertBadgeCount(overview);
  const down = marketUnknown(overview, overviewError);
  return (
    <>
      <button type="button" className={`nav-item nav-button ${panelOpen ? 'active' : ''}`}
              onClick={() => { togglePanel(); onClose(); }} aria-pressed={panelOpen}>
        <svg width="16" height="16" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path d="M3 12h4l3-8 4 16 3-8h4"/></svg>
        Prices &amp; Alerts
        {down ? <span className="nav-badge nav-badge-down" title="Prices or alerts could not be read right now">!</span>
          : n > 0 ? <span className="nav-badge" title={`${n} alerts in the last 24h`}>{n}</span> : null}
      </button>
      <a className="nav-item" href={(overview && overview.intel && overview.intel.url) || 'https://gameyield-cloud.fly.dev'}
         target="_blank" rel="noopener noreferrer" onClick={onClose}>
        <svg width="16" height="16" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path d="M14 3h7v7M10 14L21 3M21 14v5a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2h5"/></svg>
        Intelligence ↗
      </a>
    </>
  );
}

function MarketToggle() {
  const { panelOpen, togglePanel, overview, overviewError } = useMarket();
  if (panelOpen) return null;
  const n = alertBadgeCount(overview);
  const down = marketUnknown(overview, overviewError);
  return (
    <button className="market-toggle" onClick={() => togglePanel(true)} aria-label="Show prices and alerts panel">
      📡 Prices &amp; Alerts{down ? <span className="nav-badge nav-badge-down">!</span> : n > 0 ? <span className="nav-badge">{n}</span> : null}
    </button>
  );
}

function Layout({ children }) {
  const { panelOpen } = useMarket();
  return (
    <div className={`layout ${panelOpen ? 'intel-pinned' : ''}`}>
      {children}
    </div>
  );
}

// ── App shell (inside AuthProvider) ──────────────────────────────────────────

function AppShell() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const { user } = useAuth();
  useCurrency(); // re-render every page when the display currency or rates change
  useEffect(() => { if (user) loadRates(); }, [user]);

  return (
    <Routes>
      {/* Public routes */}
      <Route path="/login" element={user ? <Navigate to="/" replace /> : <Login />} />
      <Route path="/reset-password" element={<ResetPassword />} />

      {/* Protected routes */}
      <Route path="/*" element={
        <ProtectedRoute>
          <MarketProvider>
          <Layout>
            <button className="menu-toggle" onClick={() => setSidebarOpen(v => !v)} aria-label="Menu">
              <svg width="18" height="18" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                <line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/>
              </svg>
            </button>
            <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />
            <main className="main">
              <Routes>
                <Route path="/" element={<Dashboard />} />
                <Route path="/upload" element={<UploadGame />} />
                <Route path="/game/:id" element={<GameDetail />} />
                <Route path="/inventory" element={<Inventory />} />
                <Route path="/inventory/add" element={<AddInventory />} />
                <Route path="/inventory/bulk-import" element={<BulkImport />} />
                <Route path="/orders" element={<Orders />} />
                <Route path="/eli" element={<Eli />} />
                <Route path="/fixtures" element={<SeasonFixtures />} />
              </Routes>
            </main>
            <MarketToggle />
            <IntelPanel />
            <MarketDrawer />
          </Layout>
          </MarketProvider>
        </ProtectedRoute>
      } />
    </Routes>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <AppShell />
      </AuthProvider>
    </BrowserRouter>
  );
}
