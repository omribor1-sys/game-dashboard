'use strict';

// Up / down / stable per game. The radar decides it once (gameyield-intelligence
// apps/cloud/src/market/pulse.ts: StubHub p10, latest scan vs 7 days earlier) and this app only
// arranges it. Never compute a direction for a radar game here: two rules on two prices is how
// Tottenham - Bournemouth said "Sharp rise" on the panel and "Price falling" one click in
// (2026-12-22). price-trend.js is only for games the radar does not follow.

const DIRS = ['down', 'up', 'flat', 'unknown'];

/** Biggest move first, then stable games by size, then games without enough history. */
function sortPulses(list) {
  const group = (p) => (p.state === 'up' || p.state === 'down' ? 0 : p.state === 'flat' ? 1 : 2);
  return [...list].sort((a, b) => group(a) - group(b)
    || Math.abs(b.pct ?? 0) - Math.abs(a.pct ?? 0)
    || Date.parse(a.kickoff) - Date.parse(b.kickoff));
}

function countPulses(list) {
  const c = Object.fromEntries(DIRS.map(d => [d, 0]));
  for (const p of list) c[DIRS.includes(p.state) ? p.state : 'unknown'] += 1;
  return c;
}

/** What the browser needs: the Hebrew wording belongs to Telegram, the rest passes through. */
function slimPulse(p) {
  const { he, ...rest } = p;
  return rest;
}

module.exports = { sortPulses, countPulses, slimPulse };
