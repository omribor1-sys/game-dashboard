'use strict';

// /api/intel/* — GameYield Intelligence inside the dashboard (behind the dashboard login).
//
//   GET /api/intel/overview        side panel: every radar game with its one direction (utils/pulse.js),
//                                  past alerts, from-price moves of games the radar does not
//                                  follow (local data, works when the radar is down)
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
const { sortPulses, countPulses, slimPulse } = require('../utils/pulse');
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
  // A spike's % is measured from the price at the start of its window (1h/6h/24h), not
  // from the previous scan, so "was" must be that price or the row contradicts itself.
  const spikeFrom = a.alert_type === 'velocity_spike' ? d.velocitySpike?.priceAtWindowStart : null;
  return {
    id: a.id,
    type: a.alert_type,
    at: a.sent_at || a.triggered_at,
    game_id: a.game_id,
    game_name: a.game_name,
    event_date: a.event_date,
    rule: a.rule_label,
    price: snap.cheapest_price ?? null,
    prev_price: spikeFrom ?? prev.cheapest_price ?? null,
    listings: snap.listing_count ?? null,
    pct: pctOf(a.alert_type, d),
    fixture_id: fixtureId ?? null,
  };
}

/** True once the game has kicked off. Unknown dates are kept (never hide on a guess). */
function isPast(dateIso, now = Date.now()) {
  const t = Date.parse(dateIso);
  return Number.isFinite(t) && t <= now;
}

/**
 * One row per game, direction and day. The radar fires one alert per watch rule, so a
 * single +40% move arrives as "rise (Shortside Lower)" + "rise (All sections)" + "spike".
 * Keep the strongest, newest-first order, and count the rest as extra signals.
 * Input is newest first (as the radar returns it).
 */
function groupAlerts(rows) {
  const out = [];
  const byKey = new Map();
  for (const a of rows) {
    const dir = a.pct == null ? `t:${a.type}` : a.pct >= 0 ? 'up' : 'down';
    const day = String(a.at || '').slice(0, 10);
    const key = `${a.game_id}|${dir}|${day}`;
    const g = byKey.get(key);
    if (!g) {
      const row = { ...a, signals: 1, rules: a.rule ? [a.rule] : [] };
      byKey.set(key, row); out.push(row);
      continue;
    }
    g.signals += 1;
    if (a.rule && !g.rules.includes(a.rule)) g.rules.push(a.rule);
    if (a.pct != null && (g.pct == null || Math.abs(a.pct) > Math.abs(g.pct))) {
      Object.assign(g, { id: a.id, type: a.type, price: a.price, prev_price: a.prev_price,
        pct: a.pct, rule: a.rule, listings: a.listings });
    }
  }
  return out;
}

const priceRows = db.prepare(`SELECT obs_at, min_price, tickets FROM stubhub_price_log
                              WHERE event_id=? ORDER BY obs_at`);

// Fixtures a radar game could be: from 2 days ago onwards (the radar keeps a game until kickoff).
const candidateFixtures = () => db.prepare(
  `SELECT id, home_team, away_team, kickoff_utc, sh_event_id FROM fixtures
   WHERE kickoff_utc >= ?`).all(new Date(Date.now() - 2 * 864e5).toISOString());

// The panel and the drawer read the direction from this one cached answer, so they cannot
// disagree. Games are scanned 1-3 times a day; 10 minutes is plenty and keeps radar DB traffic low.
const allPulses = () => intelGet('/api/market/pulse', { ttlMs: 10 * 60e3, keepMs: 6 * 3600e3 });

router.get('/overview', async (req, res) => {
  const [pulses, alerts, games, pos] = await Promise.all([
    allPulses(),
    intelGet('/api/market/alerts?limit=60'),
    intelGet('/api/games', { ttlMs: 5 * 60e3 }),
    intelGet('/api/market/my-position', { ttlMs: 2 * 60e3 }),
  ]);
  // Omri's own listings + rank per game. null = could not read it (shown as unknown, not "none").
  const mine = (gameId) => (pos.ok ? pos.data.games?.[gameId] || { qty: 0, listings: 0, zones: [] } : null);

  const idx = games.ok ? fixtureIndex(games.data, candidateFixtures()) : new Map();
  const fid = (gameId) => idx.get(String(gameId)) ?? null;

  // The radar can keep a game "active" for a while after kickoff. Finished games are noise.
  const tracked = pulses.ok
    ? sortPulses(pulses.data.filter(p => !isPast(p.kickoff)))
        .map(p => ({ ...slimPulse(p), fixture_id: fid(p.gameId), mine: mine(p.gameId) }))
    : null;

  // Movers: upcoming games whose StubHub from-price moved most, from our own 6h log. Only games
  // the radar does not follow: for those it does, this is a second, noisier opinion.
  // Thin markets (<20 tickets) move on one listing, so they are left out, like the HOT flag.
  const followed = new Set([...idx.values()]);
  const movers = db.prepare(`
    SELECT id, home_team, away_team, kickoff_utc, competition_code, sh_min_price, sh_tickets,
           sh_change_pct, sh_change_days, sh_checked_at
    FROM fixtures
    WHERE kickoff_utc > ? AND sh_change_pct IS NOT NULL AND COALESCE(sh_tickets,0) >= 20
      AND sh_checked_at > ?   -- a fixture StubHub stopped updating is not a current move
    ORDER BY ABS(sh_change_pct) DESC LIMIT 60`).all(new Date().toISOString(), new Date(Date.now() - 18 * 3600e3).toISOString())
    .filter(r => !followed.has(r.id)).slice(0, 8)
    .map(r => ({ ...r, kickoff_local: toUkLocalString(r.kickoff_utc) }));

  res.json({
    intel: {
      configured: configured(),
      url: publicUrl(),
      ok: pulses.ok,
      error: pulses.error,          // set together with ok:true = last good answer, see checked_at
      checked_at: pulses.fetched_at || new Date().toISOString(),
    },
    counts: tracked ? countPulses(tracked) : null,
    // match_ok false = we could not read the radar's game list, so "not on the board" is unknown
    match_ok: games.ok,
    tracked,
    alerts: alerts.ok
      ? groupAlerts(alerts.data.filter(a => !isPast(a.event_date)).map(a => slimAlert(a, fid(a.game_id))))
          .slice(0, 15).map(a => ({ ...a, mine: mine(a.game_id) }))
      : null,
    mine_error: pos.ok ? null : pos.error,
    mine_synced_at: pos.ok ? pos.data.last_sync : null,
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
  const [pulses, history, card, alerts, days, pos, forecast] = await Promise.all([
    allPulses(),
    intelGet(`/api/market/game/${id}/pulse`, { ttlMs: 10 * 60e3 }),
    intelGet(`/api/games/${id}/market-card`),
    intelGet(`/api/market/alerts?gameId=${id}&limit=10`),
    // game_day: one row per 24h before kickoff, from the radar's listing ledger (sh_scrapes)
    // and real sales. The clean series, unlike the price_snapshots inference.
    intelGet(`/api/market/game/${id}/days`),
    intelGet('/api/market/my-position', { ttlMs: 2 * 60e3 }),
    // Where the price is probably heading, decided by the radar (market/forecast.ts). Shown as is.
    intelGet(`/api/market/game/${id}/forecast`),
  ]);
  const pulse = pulses.ok ? pulses.data.find(p => p.gameId === g.id) : null;
  res.json({
    ...base,
    intel: {
      ok: true, tracked: true,
      pulse: pulse ? slimPulse(pulse) : null,
      pulse_error: pulses.ok ? (pulse ? null : 'the radar has no price scans for this game') : pulses.error,
      series: history.ok ? history.data.series : null, series_error: history.error,
      forecast: forecast.ok ? forecast.data : null, forecast_error: forecast.error,
      url: publicUrl(), game_id: g.id, game_name: g.name,
      game_url: `${publicUrl()}/game.html?id=${id}`,
      card: card.ok ? card.data : null, card_error: card.error,
      alerts: alerts.ok ? groupAlerts(alerts.data.map(a => slimAlert(a, fx.id))) : null, alerts_error: alerts.error,
      days: days.ok ? days.data : null, days_error: days.error,
      mine: pos.ok ? (pos.data.games?.[g.id] || { qty: 0, listings: 0, zones: [] }) : null, mine_error: pos.error,
      mine_synced_at: pos.ok ? pos.data.last_sync : null,
    },
  });
});

module.exports = router;
module.exports._slimAlert = slimAlert;
module.exports._groupAlerts = groupAlerts;
module.exports._isPast = isPast;
