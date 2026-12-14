// Small display helpers shared by the market drawer and the side panel.

export function pctText(p) {
  if (p == null) return '—';
  return `${p > 0 ? '▲' : p < 0 ? '▼' : ''} ${p > 0 ? '+' : ''}${p}%`;
}

// Price up = red, down = green: same colours as the fixture card's StubHub line.
export function pctClass(p, quietUnder = 10) {
  if (p == null) return 'mk-flat';
  if (Math.abs(p) < quietUnder) return 'mk-flat';
  return p > 0 ? 'mk-up' : 'mk-down';
}

export function timeAgo(iso, now = Date.now()) {
  if (!iso) return '';
  const m = Math.round((now - Date.parse(iso)) / 60000);
  if (!Number.isFinite(m)) return '';
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

export const ALERT_LABEL = {
  price_drop_pct: '📉 Price drop',
  price_below_threshold: '🎯 Below target',
  price_rise_pct: '📈 Price rise',
  price_above_threshold: '🚀 Above target',
  new_cheapest: '🆕 New cheapest',
  inventory_depletion: '🔥 Stock draining',
  my_listing_missing: '⚠️ My listing gone',
  velocity_spike: '🚨 Price spike',
};

export const ACTION_LABEL = { raise: 'Raise price', hold: 'Hold', sell: 'Sell now', none: 'No call' };

/** obs_at "2026-12-14T06" or an ISO string → ms */
export function tsOf(s) {
  if (!s) return NaN;
  return Date.parse(String(s).length === 13 ? `${s}:00:00Z` : s);
}
