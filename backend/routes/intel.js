'use strict';

// /api/intel/* — GameYield Intelligence inside the dashboard (behind the dashboard login).
//
//   GET /api/intel/overview        side panel: radar status, alert levels, latest alerts,
//                                  biggest StubHub movers (local data, works when radar is down)
//   GET /api/intel/fixture/:id     one game: local price history + trend stats, and when the
//                                  radar tracks it, its market card and its alerts
//
// The local half never depends on the radar. Every radar part carries its own
// { ok, error } so the UI can say "unknown" for that part only.

const express = require('express');
const db = require('../database');
const { intelGet, configured, publicUrl } = require('../services/intel-client');
const { trendStats } = require('../utils/price-trend');
const { intelGameForFixture, fixtureIndex } = require('../utils/intel-match');
const { toUkLocalString } = require('../utils/fixtures-format');

const router = express.Router();

const parseJson = (v) => { if (v && typeof v === 'string') { try { return JSON.parse(v); } catch (_) { return null; } } return v || null; };

/** Signed % an alert carries, as the radar's own digest reads it (alerts/digest.ts pctOf). */
function pctOf(type, d) {
  const r1 = (v) => Math.round(v * 10) / 10;
  if (type === 'price_drop_pct' && typeof d.dropPercent === 'number') return -r1(d.dropPercent);
  if (type === 'price_rise_pct' && typeof d.risePercent === 'number') return r1(d.risePercent);
  if (type === 'velocity_spike' && typeof d.velocitySpike?.risePct === 'number') return r1(d.velocitySpike.risePct);
  return null;
}

/** Short, readable alert row. alert_data is the radar's AlertContext (string or object). */
function slimAlert(a, fixtureId) {
  const d = parseJson(a.alert_data) || {};
  const snap = d.snapshot || {};
  const prev = d.previousSnapshot || {};
  return {
    id: a.id,
    type: a.alert_type,
    at: a.sent_at || a.triggered_at,
    game_id: a.game_id,
    game_name: a.game_name,
    event_date: a.event_date,
    rule: a.rule_label,
    price: snap.cheapest_price ?? null,
    prev_price: prev.cheapest_price ?? null,
    listings: snap.listing_count ?? null,
    pct: pctOf(a.alert_type, d),
    fixture_id: fixtureId ?? null,
  };
}

const priceRows = db.prepare(`SELECT obs_at, min_price, tickets FROM stubhub_price_log
                              WHERE event_id=? ORDER BY obs_at`);

// Fixtures a radar game could be: from 2 days ago onwards (the radar keeps a game until kickoff).
const candidateFixtures = () => db.prepare(
  `SELECT id, home_team, away_team, kickoff_utc, sh_event_id FROM fixtures
   WHERE kickoff_utc >= ?`).all(new Date(Date.now() - 2 * 864e5).toISOString());

router.get('/overview', async (req, res) => {
  const [kpis, alerts, games] = await Promise.all([
    intelGet('/api/market/kpis'),
    intelGet('/api/market/alerts?limit=20'),
    intelGet('/api/games', { ttlMs: 5 * 60e3 }),
  ]);

  const idx = games.ok ? fixtureIndex(games.data, candidateFixtures()) : new Map();
  const fid = (gameId) => idx.get(String(gameId)) ?? null;

  // Movers: upcoming games whose StubHub from-price moved most, from our own 6h log.
  // Thin markets (<20 tickets) move on one listing, so they are left out, like the HOT flag.
  const movers = db.prepare(`
    SELECT id, home_team, away_team, kickoff_utc, competition_code, sh_min_price, sh_tickets,
           sh_change_pct, sh_change_days, sh_checked_at
    FROM fixtures
    WHERE kickoff_utc > ? AND sh_change_pct IS NOT NULL AND COALESCE(sh_tickets,0) >= 20
      AND sh_checked_at > ?   -- a fixture StubHub stopped updating is not a current move
    ORDER BY ABS(sh_change_pct) DESC LIMIT 8`).all(new Date().toISOString(), new Date(Date.now() - 18 * 3600e3).toISOString())
    .map(r => ({ ...r, kickoff_local: toUkLocalString(r.kickoff_utc) }));

  res.json({
    intel: {
      configured: configured(),
      url: publicUrl(),
      ok: kpis.ok,
      error: kpis.error,
      checked_at: new Date().toISOString(),
    },
    levels: kpis.ok ? kpis.data.global : null,
    // match_ok false = we could not read the radar's game list, so "not on the board" is unknown
    match_ok: games.ok,
    tracked: kpis.ok ? kpis.data.games.map(g => ({ ...g, fixture_id: fid(g.gameId) })) : null,
    alerts: alerts.ok ? alerts.data.map(a => slimAlert(a, fid(a.game_id))) : null,
    alerts_error: alerts.ok ? null : alerts.error,
    movers,
  });
});

router.get('/fixture/:id', async (req, res) => {
  const fx = db.prepare('SELECT * FROM fixtures WHERE id=?').get(Number(req.params.id));
  if (!fx) return res.status(404).json({ error: 'Fixture not found' });

  const rows = fx.sh_event_id ? priceRows.all(fx.sh_event_id) : [];
  const local = {
    has_stubhub: !!fx.sh_event_id,
    url: fx.sh_url || null,
    series: rows.map(r => [r.obs_at, r.min_price, r.tickets]),
    stats: trendStats(rows),
  };

  const base = {
    fixture: {
      id: fx.id, home_team: fx.home_team, away_team: fx.away_team, competition_code: fx.competition_code,
      kickoff_utc: fx.kickoff_utc, kickoff_local: toUkLocalString(fx.kickoff_utc),
      is_hot: !!fx.is_hot, hot_reason: fx.hot_reason, hot_source: fx.hot_source,
    },
    local,
  };

  const games = await intelGet('/api/games', { ttlMs: 5 * 60e3 });
  if (!games.ok) return res.json({ ...base, intel: { ok: false, error: games.error, url: publicUrl() } });
  const g = intelGameForFixture(fx, games.data);
  if (!g) return res.json({ ...base, intel: { ok: true, tracked: false, url: publicUrl() } });

  const id = encodeURIComponent(g.id);
  // Deliberately NOT pulled: /api/market/events and /api/market/game/:id/trend. Both read
  // the radar's inference layer, which REBUILD-PLAN §4.1 lists as still wrong (duplicate
  // events, "sold" that is not a sale, phantom ~100% swings from mixing per-ticket and
  // per-transaction prices). The chart uses this app's own StubHub log instead. Add them
  // back once the radar's Phase 2 rebuild lands.
  const [card, alerts, days] = await Promise.all([
    intelGet(`/api/games/${id}/market-card`),
    intelGet(`/api/market/alerts?gameId=${id}&limit=10`),
    // game_day: one row per 24h before kickoff, from the radar's listing ledger (sh_scrapes)
    // and real sales. The clean series, unlike the price_snapshots inference.
    intelGet(`/api/market/game/${id}/days`),
  ]);
  res.json({
    ...base,
    intel: {
      ok: true, tracked: true, url: publicUrl(), game_id: g.id, game_name: g.name,
      game_url: `${publicUrl()}/game.html?id=${id}`,
      card: card.ok ? card.data : null, card_error: card.error,
      alerts: alerts.ok ? alerts.data.map(a => slimAlert(a, fx.id)) : null, alerts_error: alerts.error,
      days: days.ok ? days.data : null, days_error: days.error,
    },
  });
});

module.exports = router;
module.exports._slimAlert = slimAlert;
