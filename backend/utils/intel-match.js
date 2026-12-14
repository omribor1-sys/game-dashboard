'use strict';

// Which season-board fixture is which Intelligence game.
// 1. StubHub event id — both systems store it, so this is exact.
// 2. Otherwise both clubs equal after canonicalisation AND kickoff within 36h. Never one
//    club alone, never a shared kickoff alone (on a final matchday every game shares one).

const { canonTeam } = require('./team-match');
const WINDOW_MS = 36 * 3600e3;

function sidesOf(name) {
  const core = String(name || '').replace(/\s+-\s+[^-]+$/, '');
  const p = core.split(/\s+(?:vs\.?|v)\s+/i);
  if (p.length !== 2 || !p[0].trim() || !p[1].trim()) return null;
  return { home: canonTeam(p[0].trim()), away: canonTeam(p[1].trim()) };
}

function sameGame(fixture, game) {
  // Both sides know their StubHub event: the ids decide, both ways. Two different events
  // with the same clubs (hospitality, women's team) must not merge on the name.
  if (fixture.sh_event_id != null && game.stubhub_event_id != null) {
    return String(fixture.sh_event_id) === String(game.stubhub_event_id);
  }
  const s = sidesOf(game.name);
  if (!s || !fixture.kickoff_utc || !game.event_date) return false;
  const dt = Math.abs(Date.parse(fixture.kickoff_utc) - Date.parse(game.event_date));
  if (!(dt <= WINDOW_MS)) return false;
  return canonTeam(fixture.home_team) === s.home && canonTeam(fixture.away_team) === s.away;
}

/** The Intelligence game for one fixture, preferring an exact event-id hit. */
function intelGameForFixture(fixture, games) {
  const list = games || [];
  const exact = list.find(g => fixture.sh_event_id != null && g.stubhub_event_id != null
    && String(g.stubhub_event_id) === String(fixture.sh_event_id));
  return exact || list.find(g => sameGame(fixture, g)) || null;
}

/** Map intel game id → fixture id over a candidate fixture list. */
function fixtureIndex(games, fixtures) {
  const out = new Map();
  for (const g of games || []) {
    const list = fixtures || [];
    const f = list.find(fx => fx.sh_event_id != null && g.stubhub_event_id != null
                         && String(fx.sh_event_id) === String(g.stubhub_event_id))
      || list.find(fx => sameGame(fx, g));
    if (f) out.set(String(g.id), f.id);
  }
  return out;
}

module.exports = { sidesOf, sameGame, intelGameForFixture, fixtureIndex };
