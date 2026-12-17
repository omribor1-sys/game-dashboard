'use strict';

// What Omri paid per ticket, per upcoming game and category, keyed by the StubHub event id
// the radar (gameyield-cloud) also stores. The radar uses it as a floor under the price it
// suggests: it must never tell him to list below what the seat cost him.
//
// Inventory rows carry only a game name and a date, so a row is tied to a season-board
// fixture the same strict way the market drawer ties fixtures to radar games: both clubs
// equal after canonicalisation AND kickoff within 36h. A row that matches nothing is left
// out, never guessed.

const { sidesOf } = require('./intel-match');
const { canonTeam } = require('./team-match');

const WINDOW_MS = 36 * 3600e3;

/** Pure: inventory rows + fixtures -> [{ sh_event_id, category, unsold, avg_buy_eur, max_buy_eur }]. */
function costsByEvent(rows, fixtures) {
  const fxs = (fixtures || []).filter(f => f.sh_event_id != null && f.kickoff_utc);
  const fixtureFor = (name, date) => {
    const s = sidesOf(name);
    const t = Date.parse(String(date || '').slice(0, 10) + 'T12:00:00Z');
    if (!s || !Number.isFinite(t)) return null;
    return fxs.find(f => Math.abs(Date.parse(f.kickoff_utc) - t) <= WINDOW_MS
      && canonTeam(f.home_team) === s.home && canonTeam(f.away_team) === s.away) || null;
  };
  const groups = new Map();
  for (const r of rows || []) {
    const price = Number(r.buy_price);
    if (!(price > 0) || !r.category) continue;
    const fx = fixtureFor(r.game_name, r.game_date);
    if (!fx) continue;
    const key = `${fx.sh_event_id}|${String(r.category).trim().toLowerCase()}`;
    const g = groups.get(key) || { sh_event_id: String(fx.sh_event_id), category: String(r.category).trim(), prices: [] };
    g.prices.push(price);
    groups.set(key, g);
  }
  return [...groups.values()].map(g => ({
    sh_event_id: g.sh_event_id,
    category: g.category,
    unsold: g.prices.length,
    avg_buy_eur: Math.round((g.prices.reduce((a, b) => a + b, 0) / g.prices.length) * 100) / 100,
    max_buy_eur: Math.max(...g.prices),
  }));
}

/** Unsold inventory of games from today on, tied to their fixtures. */
function loadCosts(db) {
  const today = new Date().toISOString().slice(0, 10);
  const rows = db.prepare(
    `SELECT game_name, game_date, category, buy_price FROM inventory
      WHERE COALESCE(status, '') <> 'Sold' AND buy_price > 0 AND game_date >= ?`).all(today);
  const fixtures = db.prepare(
    `SELECT sh_event_id, home_team, away_team, kickoff_utc FROM fixtures
      WHERE sh_event_id IS NOT NULL AND kickoff_utc >= ?`).all(today);
  return costsByEvent(rows, fixtures);
}

module.exports = { costsByEvent, loadCosts };
