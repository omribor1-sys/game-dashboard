'use strict';

// Trend maths for one StubHub event's "from" price history (stubhub_price_log, one row per
// 6h slot). Pure functions, no DB: the market drawer and the tests both call these.
//
// Same baseline rule as services/stubhub-hot.js, so the drawer and the HOT flag never
// disagree: a window's baseline is the NEWEST reading at least that old. No reading that
// old means no number for that window (null), never a shorter window passed off as it.

const MOVE_PCT = 10;    // price move worth calling a direction (same as stubhub-hot insight)
const STOCK_PCT = 20;   // listed-tickets move worth mentioning
const STALE_HOURS = 18; // cron runs every 6h; three missed runs = the number is old

const slotMs = (obsAt) => Date.parse(obsAt.length === 13 ? `${obsAt}:00:00Z` : obsAt);

function pct(now, base) {
  if (!(now > 0) || !(base > 0)) return null;
  return Math.round(((now - base) / base) * 1000) / 10;
}

/** Newest point at or before `cutoffMs`, or null. `points` ascending by t. */
function baselineBefore(points, cutoffMs) {
  let hit = null;
  for (const p of points) { if (p.t <= cutoffMs) hit = p; else break; }
  return hit;
}

function windowChange(points, latest, hours) {
  const base = baselineBefore(points, latest.t - hours * 3600e3);
  if (!base) return null;
  return {
    pct: pct(latest.price, base.price),
    from: base.price,
    to: latest.price,
    stock_pct: base.tickets != null && latest.tickets != null ? pct(latest.tickets, base.tickets) : null,
    since: new Date(base.t).toISOString(),
  };
}

/**
 * One sentence a person can act on. Silence ("Steady") when nothing moved enough.
 * Reads the 7-day window, or the whole history while there is less than a week.
 */
function verdictOf(change) {
  if (!change || change.pct == null) return { direction: 'unknown', text: 'Not enough history yet' };
  const p = change.pct, s = change.stock_pct;
  const stockDrain = s != null && s <= -STOCK_PCT;
  const stockGrow = s != null && s >= STOCK_PCT;
  if (p >= MOVE_PCT) {
    return { direction: 'up', text: stockDrain ? 'Strong demand: price rising while stock sells out' : 'Price rising' };
  }
  if (p <= -MOVE_PCT) {
    return { direction: 'down', text: stockGrow ? 'Supply growing: price falling as more tickets get listed' : 'Price falling' };
  }
  if (stockDrain) return { direction: 'flat', text: 'Price steady, stock selling' };
  if (stockGrow) return { direction: 'flat', text: 'Price steady, more tickets listed' };
  return { direction: 'flat', text: 'Steady' };
}

/**
 * rows: [{ obs_at, min_price, tickets }] from stubhub_price_log, any order.
 * Returns null when there is no reading at all.
 */
function trendStats(rows, nowMs = Date.now()) {
  const points = (rows || [])
    .map(r => ({ t: slotMs(r.obs_at), price: Number(r.min_price), tickets: r.tickets == null ? null : Number(r.tickets) }))
    .filter(p => Number.isFinite(p.t) && p.price > 0)
    .sort((a, b) => a.t - b.t);
  if (!points.length) return null;

  const latest = points[points.length - 1];
  const first = points[0];
  const prices = points.map(p => p.price);
  const change24h = windowChange(points, latest, 24);
  const change7d = windowChange(points, latest, 7 * 24);
  const changeAll = points.length > 1 ? {
    pct: pct(latest.price, first.price), from: first.price, to: latest.price,
    stock_pct: first.tickets != null && latest.tickets != null ? pct(latest.tickets, first.tickets) : null,
    since: new Date(first.t).toISOString(),
  } : null;
  const verdict = verdictOf(change7d || changeAll);
  const ageHours = (nowMs - latest.t) / 3600e3;

  return {
    latest: { at: new Date(latest.t).toISOString(), price: latest.price, tickets: latest.tickets },
    high: Math.max(...prices),
    low: Math.min(...prices),
    readings: points.length,
    change24h, change7d, changeAll,
    direction: verdict.direction,
    verdict: verdict.text,
    stale: ageHours > STALE_HOURS,
    age_hours: Math.round(ageHours * 10) / 10,
  };
}

module.exports = { trendStats, verdictOf, baselineBefore, pct, MOVE_PCT, STOCK_PCT, STALE_HOURS };
