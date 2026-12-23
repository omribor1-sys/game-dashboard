import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

// One market layer for the whole app: the side panel (direction of every game, past alerts) and the
// per-game drawer can be opened from any page — Dashboard, Fixtures, Orders.
const MarketCtx = createContext(null);

const REFRESH_MS = 2 * 60e3;
// Docked only where the main tables still fit beside it: at 1440-1600 (common laptops) the
// pinned panel squeezed Inventory until "See Inventory" was cut off.
const WIDE = '(min-width: 1680px)';

export function MarketProvider({ children }) {
  const [fixtureId, setFixtureId] = useState(null);
  const [overview, setOverview] = useState(null);
  const [overviewError, setOverviewError] = useState(null);
  const [panelOpen, setPanelOpen] = useState(() => {
    const saved = localStorage.getItem('gd_market_panel');
    if (saved != null) return saved === '1';
    return typeof window !== 'undefined' && window.matchMedia?.(WIDE).matches;
  });

  const loadOverview = useCallback(() => {
    fetch('/api/intel/overview', { credentials: 'include' })
      .then(r => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then(d => { setOverview(d); setOverviewError(null); })
      .catch(e => setOverviewError(e.message));
  }, []);

  useEffect(() => {
    loadOverview();
    const t = setInterval(() => { if (!document.hidden) loadOverview(); }, REFRESH_MS);
    return () => clearInterval(t);
  }, [loadOverview]);

  const togglePanel = useCallback((v) => {
    setPanelOpen(prev => {
      const next = typeof v === 'boolean' ? v : !prev;
      localStorage.setItem('gd_market_panel', next ? '1' : '0');
      return next;
    });
  }, []);

  // Stable identities: the drawer's effects depend on closeFixture, and every fixture card
  // reads this context, so a new object per 2-minute poll would refetch and re-render all.
  const closeFixture = useCallback(() => setFixtureId(null), []);
  const pulseByFixture = useMemo(
    () => new Map((overview?.tracked || []).filter(g => g.fixture_id != null).map(g => [g.fixture_id, g])), [overview]);
  const value = useMemo(() => ({
    pulseByFixture, fixtureId, openFixture: setFixtureId, closeFixture,
    overview, overviewError, loadOverview,
    panelOpen, togglePanel,
  }), [pulseByFixture, fixtureId, closeFixture, overview, overviewError, loadOverview, panelOpen, togglePanel]);
  return <MarketCtx.Provider value={value}>{children}</MarketCtx.Provider>;
}

export function useMarket() {
  const v = useContext(MarketCtx);
  if (!v) throw new Error('useMarket outside MarketProvider');
  return v;
}

/**
 * True when something the badge would count is unreadable: the dashboard API, the radar,
 * or its price list. Then the toggle shows "!", never a silent 0.
 */
export function marketUnknown(overview, overviewError) {
  if (overviewError) return true;
  if (!overview || !overview.intel || !overview.intel.configured) return false;
  return !overview.intel.ok;
}

/** His games whose price level moved 5% or more in the last 24h: the number on the panel toggle. */
export function movedToday(overview) {
  return (overview?.tracked || []).filter(g => g.mine?.qty && g.day && g.day.dir !== 'flat').length;
}
