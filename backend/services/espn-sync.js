'use strict';

// ESPN's public scoreboard feed: the source for the two English cups (FA Cup, Carabao Cup).
//
// Why this replaced TheSportsDB for the cups (2026-12-18): TheSportsDB's free key returns
// at most 3 events per day. The FA Cup third round is 32 ties over four days, so the old
// sync could never show more than ~12 of them, and the first and second rounds (33 and
// 13 ties on their busiest days) never arrived at all. On top of that its 10-day look-ahead
// meant a round drawn a month out stayed invisible until ten days before kickoff, so the
// FA Cup tab sat empty from mid-October.
//
// Verified 2026-12-18 on eng.fa: 2027-01-08..11 → 4 + 19 + 8 + 1 = all 32 third-round ties,
// 2026-11-07 → 33 first-round ties. No key, no per-day cap.

const db = require('../database');
const { sleep } = require('./football-data-client');
const { matchTeam, resetTeamIndex, canonTeam } = require('../utils/team-match');

const BASE = 'https://site.api.espn.com/apis/site/v2/sports/soccer';
const REQUEST_SPACING_MS = 400;
const DAYS_BACK = 3;       // results that landed after the last run
const DAYS_AHEAD = 60;     // a cup round is drawn ~4-5 weeks before it is played

// external_id is UNIQUE across every provider: football-data 6-7 digits, TheSportsDB
// lifted to 2e9, UEFA to 3e9, ESPN to 4e9.
const ID_OFFSET = 4_000_000_000;
// Rows TheSportsDB wrote for the cups, adopted or retired by this sync.
const SPORTSDB_MIN = 2_000_000_000;
const SPORTSDB_MAX = 3_000_000_000;

const COMPETITIONS = [
  { code: 'FAC', espn: 'eng.fa',         label: 'FA Cup' },
  { code: 'EFL', espn: 'eng.league_cup', label: 'Carabao Cup' },
];

// ── fetch ───────────────────────────────────────────────────────────────────
async function fetchDay(league, ymd) {
  const d = ymd.replace(/-/g, '');
  const res = await fetch(`${BASE}/${league}/scoreboard?dates=${d}&limit=200`, {
    headers: { 'User-Agent': 'game-dashboard/1.0', Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`espn HTTP ${res.status} for ${league} on ${ymd}`);
  const data = await res.json();
  return Array.isArray(data.events) ? data.events : [];
}

// "third-round" → "Third Round"
function stageOf(ev) {
  const slug = ev.season && ev.season.slug;
  if (!slug) return null;
  return slug.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

/**
 * Turn one ESPN event into our fixture shape. Pure, so it can be tested without a network.
 * ESPN reports "0" as the score of a game that has not started, so scores are only read
 * once the status says the game is completed.
 */
function parseEvent(ev) {
  const comp = ev.competitions && ev.competitions[0];
  if (!comp || !Array.isArray(comp.competitors)) return null;
  const home = comp.competitors.find(c => c.homeAway === 'home');
  const away = comp.competitors.find(c => c.homeAway === 'away');
  if (!home || !away) return null;

  const st = (ev.status && ev.status.type) || {};
  let status = 'SCHEDULED';
  if (st.completed) status = 'FINISHED';
  else if (st.state === 'in') status = 'IN_PLAY';
  else if (/POSTPONED/.test(st.name || '')) status = 'POSTPONED';
  else if (/CANCEL/.test(st.name || '')) status = 'CANCELLED';

  let hs = null, as = null, winner = null;
  if (status === 'FINISHED') {
    hs = Number.parseInt(home.score, 10);
    as = Number.parseInt(away.score, 10);
    if (!Number.isFinite(hs) || !Number.isFinite(as)) { hs = null; as = null; }
    // A tie settled on penalties is level on goals; ESPN marks who went through.
    if (hs !== null) {
      winner = home.winner ? 'HOME_TEAM' : away.winner ? 'AWAY_TEAM'
        : hs > as ? 'HOME_TEAM' : as > hs ? 'AWAY_TEAM' : 'DRAW';
    }
  }

  return {
    espn_id: Number(ev.id),
    kickoff: ev.date ? new Date(ev.date).toISOString() : null,
    home_team: (home.team && home.team.displayName) || null,
    away_team: (away.team && away.team.displayName) || null,
    status, home_score: hs, away_score: as, winner,
    stage: stageOf(ev),
  };
}

// ── upsert ──────────────────────────────────────────────────────────────────
const getFixture = db.prepare('SELECT * FROM fixtures WHERE external_id=?');
const insertFixture = db.prepare(`
  INSERT INTO fixtures
    (external_id, season_id, competition_code, matchday, stage, home_team_id, away_team_id,
     home_team, away_team, kickoff_utc, status, is_tracked,
     home_score, away_score, winner, tickets_status, last_synced_at)
  VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unknown', CURRENT_TIMESTAMP)
`);
// Ticket fields are never touched. A hand-edited kickoff is never overwritten.
const updateKeepKickoff = db.prepare(`
  UPDATE fixtures SET stage=?, status=?, home_team=?, away_team=?,
    home_team_id=?, away_team_id=?, is_tracked=?, home_score=?, away_score=?, winner=?,
    last_synced_at=CURRENT_TIMESTAMP
  WHERE external_id=?
`);
const updateWithKickoff = db.prepare(`
  UPDATE fixtures SET stage=?, status=?, home_team=?, away_team=?,
    home_team_id=?, away_team_id=?, is_tracked=?, home_score=?, away_score=?, winner=?,
    kickoff_utc=?, previous_kickoff_utc=?, last_changed_at=?, last_synced_at=CURRENT_TIMESTAMP
  WHERE external_id=?
`);
// Same tie already written by TheSportsDB: take it over instead of duplicating it, so
// any ticket info or hand edit on it survives the switch of source.
const sportsdbCandidates = db.prepare(`
  SELECT * FROM fixtures
  WHERE competition_code=? AND external_id >= ? AND external_id < ?
    AND kickoff_utc >= ? AND kickoff_utc <= ?
`);
const adoptRow = db.prepare('UPDATE fixtures SET external_id=? WHERE id=?');
const isTrackedRow = db.prepare('SELECT is_tracked FROM teams WHERE api_team_id=?');
const tracked = (id) => {
  if (!id) return 0;
  const r = isTrackedRow.get(id);
  return r && r.is_tracked ? 1 : 0;
};

function seasonIdFor(code) {
  const r = db.prepare('SELECT id FROM seasons WHERE competition_code=?').get(code);
  return r ? r.id : null;
}

function ymdRange(fromYmd, toYmd) {
  const out = [];
  const end = new Date(`${toYmd}T00:00:00Z`).getTime();
  for (let t = new Date(`${fromYmd}T00:00:00Z`).getTime(); t <= end; t += 86400000) {
    out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}

function defaultWindow() {
  const now = Date.now();
  const from = new Date(now - DAYS_BACK * 86400000).toISOString().slice(0, 10);
  const to = new Date(now + DAYS_AHEAD * 86400000).toISOString().slice(0, 10);
  return { from, to };
}

function findSportsdbTwin(code, fx) {
  if (!fx.kickoff) return null;
  const t = new Date(fx.kickoff).getTime();
  const lo = new Date(t - 36 * 3600000).toISOString();
  const hi = new Date(t + 36 * 3600000).toISOString();
  const h = canonTeam(fx.home_team), a = canonTeam(fx.away_team);
  return sportsdbCandidates.all(code, SPORTSDB_MIN, SPORTSDB_MAX, lo, hi)
    .find(r => canonTeam(r.home_team) === h && canonTeam(r.away_team) === a) || null;
}

/**
 * Pull a day window for every ESPN-backed cup and upsert it.
 * @param {{from?:string, to?:string, retireSportsdb?:boolean, codes?:string[]}} opts
 *   codes: only these competitions (default both cups).
 *   from/to: YYYY-MM-DD, default today-3 .. today+60. A backfill passes the season start.
 *   retireSportsdb: after the walk, delete TheSportsDB rows inside the walked days that no
 *   ESPN tie claimed. Only rows nobody touched by hand (no manual edit, no ticket info).
 */
async function syncEspnCups(opts = {}) {
  resetTeamIndex();
  const win = defaultWindow();
  const days = ymdRange(opts.from || win.from, opts.to || win.to);
  const summary = {
    window: { from: days[0], to: days[days.length - 1], days: days.length },
    perCompetition: [],
    totals: { inserted: 0, updated: 0, adopted: 0, retired: 0, rescheduled: 0, unmatched: 0 },
    errors: [],
  };

  const comps = opts.codes ? COMPETITIONS.filter(c => opts.codes.includes(c.code)) : COMPETITIONS;
  for (const comp of comps) {
    const result = { code: comp.code, fetched: 0, inserted: 0, updated: 0, adopted: 0, retired: 0, rescheduled: 0, unmatched: 0, failed_days: 0 };
    const seasonId = seasonIdFor(comp.code);

    for (const ymd of days) {
      let events;
      try {
        events = await fetchDay(comp.espn, ymd);
      } catch (e) {
        result.failed_days++;
        summary.errors.push(`${comp.code} ${ymd}: ${e.message}`);
        await sleep(REQUEST_SPACING_MS);
        continue;
      }
      for (const ev of events) {
        const fx = parseEvent(ev);
        if (!fx || !Number.isFinite(fx.espn_id)) continue;
        result.fetched++;
        const externalId = ID_OFFSET + fx.espn_id;

        const homeId = matchTeam(fx.home_team);
        const awayId = matchTeam(fx.away_team);
        // One unknown side is routine in a cup (non-league clubs). Both unknown means the
        // tie is unreachable by any team filter, which is worth shouting about.
        if (!homeId && !awayId) {
          result.unmatched++;
          summary.errors.push(`no team matched in ${comp.code}: "${fx.home_team}" vs "${fx.away_team}"`);
        }
        const isTr = (tracked(homeId) || tracked(awayId)) ? 1 : 0;

        let existing = getFixture.get(externalId);
        if (!existing) {
          const twin = findSportsdbTwin(comp.code, fx);
          if (twin) {
            adoptRow.run(externalId, twin.id);
            existing = getFixture.get(externalId);
            result.adopted++;
          }
        }

        if (!existing) {
          insertFixture.run(externalId, seasonId, comp.code, fx.stage, homeId, awayId,
            fx.home_team, fx.away_team, fx.kickoff, fx.status, isTr,
            fx.home_score, fx.away_score, fx.winner);
          result.inserted++;
        } else if (existing.manually_overridden || !fx.kickoff) {
          updateKeepKickoff.run(fx.stage, fx.status, fx.home_team, fx.away_team, homeId, awayId,
            isTr, fx.home_score, fx.away_score, fx.winner, externalId);
          result.updated++;
        } else {
          const moved = existing.kickoff_utc && existing.kickoff_utc !== fx.kickoff;
          updateWithKickoff.run(fx.stage, fx.status, fx.home_team, fx.away_team, homeId, awayId,
            isTr, fx.home_score, fx.away_score, fx.winner, fx.kickoff,
            moved ? existing.kickoff_utc : existing.previous_kickoff_utc,
            moved ? new Date().toISOString() : existing.last_changed_at,
            externalId);
          result.updated++;
          if (moved) result.rescheduled++;
        }
      }
      await sleep(REQUEST_SPACING_MS);
    }

    // Retire only when every day of the window was read: a failed day proves nothing.
    if (opts.retireSportsdb && result.failed_days === 0 && result.fetched > 0) {
      const r = db.prepare(`
        DELETE FROM fixtures
        WHERE competition_code=? AND external_id >= ? AND external_id < ?
          AND kickoff_utc >= ? AND kickoff_utc < ?
          AND COALESCE(manually_overridden,0)=0 AND tickets_source IS NULL
          AND COALESCE(tickets_info,'')=''
      `).run(comp.code, SPORTSDB_MIN, SPORTSDB_MAX,
        `${days[0]}T00:00:00.000Z`,
        new Date(new Date(`${days[days.length - 1]}T00:00:00Z`).getTime() + 86400000).toISOString());
      result.retired = Number(r.changes) || 0;
    }

    for (const k of ['inserted', 'updated', 'adopted', 'retired', 'rescheduled', 'unmatched']) {
      summary.totals[k] += result[k];
    }
    summary.perCompetition.push(result);
  }

  console.log('[espn-sync] done:', JSON.stringify(summary.totals),
    summary.errors.length ? `errors: ${summary.errors.length}` : '');
  return summary;
}

module.exports = { syncEspnCups, parseEvent, COMPETITIONS, ID_OFFSET };
