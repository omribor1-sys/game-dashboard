// Small display helpers shared by the market drawer and the side panel.

export function pctText(p) {
  if (p == null) return '—';
  return `${p > 0 ? '▲' : p < 0 ? '▼' : ''} ${p > 0 ? '+' : ''}${p}%`;
}

// Omri sells, so a rising price is good news: up = green, down = red (everywhere).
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

// icon + words + direction (drives the badge colour). "up" = good for a seller.
export const ALERT_META = {
  price_rise_pct:        { icon: '▲', label: 'Price rise',      dir: 'up' },
  velocity_spike:        { icon: '⚡', label: 'Sharp rise',      dir: 'up' },
  price_above_threshold: { icon: '▲', label: 'Above target',    dir: 'up' },
  inventory_depletion:   { icon: '🔥', label: 'Stock draining',  dir: 'up' },
  price_drop_pct:        { icon: '▼', label: 'Price drop',      dir: 'down' },
  price_below_threshold: { icon: '▼', label: 'Below target',    dir: 'down' },
  new_cheapest:          { icon: '▼', label: 'New cheapest',    dir: 'down' },
  my_listing_missing:    { icon: '⚠', label: 'My listing gone', dir: 'warn' },
};

/** obs_at "2026-12-14T06" or an ISO string → ms */
export function tsOf(s) {
  if (!s) return NaN;
  return Date.parse(String(s).length === 13 ? `${s}:00:00Z` : s);
}

/** My price vs the like-for-like floor, in %. null when either is missing. */
export function gapPct(z) {
  if (!z || z.priceEur == null || !z.floorEur) return null;
  return Math.round(((z.priceEur - z.floorEur) / z.floorEur) * 100);
}
