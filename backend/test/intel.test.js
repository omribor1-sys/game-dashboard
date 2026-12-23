const assert = require('node:assert');
const { trendStats, verdictOf } = require('../utils/price-trend');
const { sidesOf, sameGame, intelGameForFixture } = require('../utils/intel-match');

// ── price-trend ─────────────────────────────────────────────────────────────
const NOW = Date.parse('2026-12-14T12:00:00Z');
const slot = (hAgo) => new Date(NOW - hAgo * 3600e3).toISOString().slice(0, 13);

assert.strictEqual(trendStats([]), null);                       // no reading → nothing, not zeros
assert.strictEqual(trendStats(null), null);

// One reading: a price, but no trend and an honest "not enough history".
let t = trendStats([{ obs_at: slot(0), min_price: 100, tickets: 50 }], NOW);
assert.strictEqual(t.latest.price, 100);
assert.strictEqual(t.change24h, null);
assert.strictEqual(t.change7d, null);
assert.strictEqual(t.changeAll, null);
assert.strictEqual(t.direction, 'unknown');

// Week of history: rising price + draining stock = demand.
const week = [
  { obs_at: slot(8 * 24), min_price: 100, tickets: 200 },
  { obs_at: slot(7 * 24), min_price: 105, tickets: 180 },   // the 7d baseline (newest ≥7d old)
  { obs_at: slot(30), min_price: 120, tickets: 120 },        // the 24h baseline
  { obs_at: slot(6), min_price: 130, tickets: 100 },
  { obs_at: slot(0), min_price: 140, tickets: 90 },
];
t = trendStats([...week].reverse(), NOW);                     // order-independent
assert.strictEqual(t.latest.price, 140);
assert.strictEqual(t.change7d.from, 105);
assert.strictEqual(t.change7d.pct, 33.3);
assert.strictEqual(t.change24h.from, 120);
assert.strictEqual(t.change24h.pct, 16.7);
assert.strictEqual(t.changeAll.pct, 40);
assert.strictEqual(t.change7d.stock_pct, -50);
assert.strictEqual(t.direction, 'up');
assert.match(t.verdict, /Strong demand/);
assert.strictEqual(t.high, 140);
assert.strictEqual(t.low, 100);
assert.strictEqual(t.stale, false);

// 3 days of history only: 7d is null (never a shorter window passed off as 7d),
// verdict falls back to the whole history.
t = trendStats([{ obs_at: slot(72), min_price: 200, tickets: 50 }, { obs_at: slot(0), min_price: 150, tickets: 90 }], NOW);
assert.strictEqual(t.change7d, null);
assert.strictEqual(t.changeAll.pct, -25);
assert.strictEqual(t.direction, 'down');
assert.match(t.verdict, /Supply growing/);

// Old data is flagged, not presented as current.
t = trendStats([{ obs_at: slot(48), min_price: 90, tickets: 10 }], NOW);
assert.strictEqual(t.stale, true);

// Small moves stay quiet.
assert.deepStrictEqual(verdictOf({ pct: 4, stock_pct: 2 }), { direction: 'flat', text: 'Steady' });
assert.strictEqual(verdictOf(null).direction, 'unknown');

// ── intel-match ─────────────────────────────────────────────────────────────
assert.deepStrictEqual(sidesOf('Arsenal vs Chelsea'), { home: sidesOf('Arsenal FC v Chelsea').home, away: sidesOf('Arsenal FC v Chelsea').away });
assert.strictEqual(sidesOf('Community Shield'), null);

const fx = { id: 7, home_team: 'Arsenal FC', away_team: 'Chelsea FC', kickoff_utc: '2026-12-20T17:30:00.000Z', sh_event_id: 555 };
// exact StubHub id wins even when the name is unparseable
assert.ok(sameGame(fx, { id: 'a', name: 'Big London derby', event_date: '2027-01-01T00:00:00Z', stubhub_event_id: '555' }));
// team pair + kickoff within 36h
assert.ok(sameGame(fx, { id: 'b', name: 'Arsenal vs Chelsea', event_date: '2026-12-20T17:30:00Z', stubhub_event_id: null }));
// same teams, reverse fixture → not the same game
assert.ok(!sameGame(fx, { id: 'c', name: 'Chelsea vs Arsenal', event_date: '2026-12-20T17:30:00Z' }));
// same teams, a month apart (cup replay, return leg) → not the same game
assert.ok(!sameGame(fx, { id: 'd', name: 'Arsenal vs Chelsea', event_date: '2027-01-25T17:30:00Z' }));
// one club alone never matches, even at the same kickoff
assert.ok(!sameGame(fx, { id: 'e', name: 'Arsenal vs Everton', event_date: '2026-12-20T17:30:00Z' }));

// both ids known and different → never the same game, whatever the names say
assert.ok(!sameGame(fx, { id: 'h', name: 'Arsenal vs Chelsea - Hospitality', event_date: '2026-12-20T17:30:00Z', stubhub_event_id: 556 }));

const games = [
  { id: 'x', name: 'Arsenal vs Chelsea', event_date: '2026-12-20T17:30:00Z', stubhub_event_id: null },
  { id: 'y', name: 'Renamed in radar', event_date: '2026-12-20T17:30:00Z', stubhub_event_id: 555 },
];
assert.strictEqual(intelGameForFixture(fx, games).id, 'y');   // exact id preferred over a name match
assert.strictEqual(intelGameForFixture({ ...fx, sh_event_id: null }, games).id, 'x');
assert.strictEqual(intelGameForFixture(fx, []), null);

const { fixtureIndex } = require('../utils/intel-match');
const fx2 = { id: 8, home_team: 'Arsenal FC', away_team: 'Chelsea FC', kickoff_utc: '2026-12-20T17:30:00.000Z', sh_event_id: null };
// exact id wins over an earlier name-only candidate
assert.strictEqual(fixtureIndex([{ id: 'y', name: 'Arsenal vs Chelsea', event_date: '2026-12-20T17:30:00Z', stubhub_event_id: 555 }], [fx2, fx]).get('y'), 7);

// slimAlert: rounded %, velocity_spike carries its own rise
const { _slimAlert, _groupAlerts, _isPast } = (() => { try { return require('../routes/intel'); } catch (e) { return {}; } })();
if (_slimAlert) {
  assert.strictEqual(_slimAlert({ alert_type: 'price_rise_pct', alert_data: '{"risePercent":13.636363}' }).pct, 13.6);
  assert.strictEqual(_slimAlert({ alert_type: 'velocity_spike', alert_data: { velocitySpike: { risePct: 41.25 } } }).pct, 41.3);
  assert.strictEqual(_slimAlert({ alert_type: 'price_drop_pct', alert_data: { dropPercent: 20 } }).pct, -20);
  assert.strictEqual(_slimAlert({ alert_type: 'new_cheapest', alert_data: null }).pct, null);
  // a spike's "was" is its window-start price, so €45 +60.7% reads "was €28", not "was €45"
  const sp = _slimAlert({ alert_type: 'velocity_spike', alert_data: { snapshot: { cheapest_price: 45 }, previousSnapshot: { cheapest_price: 45 }, velocitySpike: { risePct: 60.7, priceAtWindowStart: 28 } } });
  assert.strictEqual(sp.prev_price, 28);

  // one move, three rules -> one row, strongest kept, 3 signals
  const g = _groupAlerts([
    { id: 1, game_id: 'L', type: 'price_rise_pct', at: '2026-12-13T10:00Z', pct: 40, rule: 'Shortside Lower x2' },
    { id: 2, game_id: 'L', type: 'velocity_spike', at: '2026-12-13T09:00Z', pct: 41, rule: 'All sections' },
    { id: 3, game_id: 'L', type: 'price_rise_pct', at: '2026-12-13T08:00Z', pct: 40, rule: 'All sections' },
    { id: 4, game_id: 'L', type: 'price_drop_pct', at: '2026-12-13T07:00Z', pct: -20, rule: 'All sections' },
    { id: 5, game_id: 'A', type: 'price_rise_pct', at: '2026-12-13T07:00Z', pct: 18, rule: 'All sections' },
  ]);
  assert.strictEqual(g.length, 3);
  assert.strictEqual(g[0].signals, 3);
  assert.strictEqual(g[0].pct, 41);
  assert.strictEqual(g[0].type, 'velocity_spike');
  assert.deepStrictEqual(g[0].rules, ['Shortside Lower x2', 'All sections']);
  assert.strictEqual(g[1].pct, -20);

  const now = Date.parse('2026-12-15T12:00:00Z');
  assert.strictEqual(_isPast('2026-12-14T19:00:00Z', now), true);
  assert.strictEqual(_isPast('2026-12-16T19:00:00Z', now), false);
  assert.strictEqual(_isPast(null, now), false);   // unknown date is kept, never hidden on a guess
} else {
  throw new Error('routes/intel failed to load');
}

// ── pulse: arranges the radar's answer, never changes it ─────────────────────
const { sortPulses, countPulses, slimPulse } = require('../utils/pulse');
const ps = [
  { gameId: 'flat', state: 'flat', pct: -4, kickoff: '2026-12-26T15:00:00Z' },
  { gameId: 'none', state: 'unknown', pct: null, kickoff: '2026-12-26T15:00:00Z' },
  { gameId: 'up', state: 'up', pct: 7, kickoff: '2026-12-26T15:00:00Z' },
  { gameId: 'down', state: 'down', pct: -23, kickoff: '2026-12-30T15:00:00Z', he: { title: 'x' }, en: { title: 'Falling' } },
];
assert.deepStrictEqual(sortPulses(ps).map(p => p.gameId), ['down', 'up', 'flat', 'none']);
assert.deepStrictEqual(countPulses(ps), { down: 1, up: 1, flat: 1, unknown: 1 });
assert.deepStrictEqual(Object.keys(slimPulse(ps[3])).sort(), ['en', 'gameId', 'kickoff', 'pct', 'state']);

// A failing radar keeps its last good answer with its real age; without keepMs it is unknown.
(async () => {
  process.env.GY_INTEL_TOKEN = 'test';
  const { intelGet, clearCache } = require('../services/intel-client');
  const realFetch = global.fetch;
  clearCache();
  global.fetch = async () => new Response('[1]', { status: 200 });
  const first = await intelGet('/x', { ttlMs: 0, keepMs: 60e3 });
  global.fetch = async () => new Response('', { status: 500 });
  const kept = await intelGet('/x', { ttlMs: 0, keepMs: 60e3 });
  assert.deepStrictEqual([kept.ok, kept.data, kept.error, kept.fetched_at], [true, [1], 'Intelligence HTTP 500', first.fetched_at]);
  global.fetch = async () => new Response('[1]', { status: 200 });
  await intelGet('/y', { ttlMs: 0 });
  global.fetch = async () => new Response('', { status: 500 });
  const dropped = await intelGet('/y', { ttlMs: 0 });
  assert.deepStrictEqual([dropped.ok, dropped.data], [false, null]);
  global.fetch = realFetch;
  console.log('intel tests passed');
})().catch(e => { console.error(e); process.exit(1); });
