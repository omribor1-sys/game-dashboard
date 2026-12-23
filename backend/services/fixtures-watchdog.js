'use strict';

// Daily guard on the fixtures board, so a dead sync can never again sit unnoticed.
//
// 2026-12-18: the FA Cup tab was empty for two months (TheSportsDB cap, see espn-sync.js)
// and the Europa League had not been refreshed since Dec 5, while every sync "succeeded".
// Nothing compared what the board shows to what should be there. This does, for every
// active competition, and shouts on WhatsApp when one looks wrong.

const db = require('../database');

const STALE_HOURS = 36;          // every source syncs daily; a day and a half = missed runs
const AHEAD_DAYS = 60;           // a cup round is drawn ~4-5 weeks before it is played

// Out of season nothing is scheduled and nothing refreshes; checking then only cries wolf.
// European club football runs from August to the end of May.
function inSeason(d = new Date()) {
  const m = d.getUTCMonth();   // 0 = Jan
  return m >= 7 || m <= 4;
}

/**
 * @returns {{ok:boolean, checked_at:string, in_season:boolean, competitions:Array, problems:string[]}}
 */
function checkFixturesHealth(now = new Date()) {
  const nowIso = now.toISOString();
  const aheadIso = new Date(now.getTime() + AHEAD_DAYS * 86400000).toISOString();
  const season = inSeason(now);

  const seasons = db.prepare(
    "SELECT competition_code, name, COALESCE(source,'football-data') AS source FROM seasons WHERE active=1 ORDER BY sort_order"
  ).all();

  const competitions = [];
  const problems = [];
  for (const s of seasons) {
    const r = db.prepare(`
      SELECT COUNT(*) AS total,
             MAX(last_synced_at) AS last_synced_at,
             SUM(CASE WHEN kickoff_utc > ? AND kickoff_utc <= ? THEN 1 ELSE 0 END) AS upcoming,
             MIN(CASE WHEN kickoff_utc > ? THEN kickoff_utc END) AS next_kickoff
      FROM fixtures WHERE competition_code=?
    `).get(nowIso, aheadIso, nowIso, s.competition_code);

    // last_synced_at is SQLite CURRENT_TIMESTAMP ("YYYY-MM-DD HH:MM:SS", UTC)
    const last = r.last_synced_at ? new Date(String(r.last_synced_at).replace(' ', 'T') + 'Z') : null;
    const ageH = last ? Math.round((now - last) / 3600000) : null;
    const row = {
      code: s.competition_code, name: s.name, source: s.source,
      total: r.total || 0, upcoming: r.upcoming || 0, next_kickoff: r.next_kickoff || null,
      last_synced_at: r.last_synced_at || null, age_hours: ageH, problems: [],
    };

    if (season) {
      if (!row.total) row.problems.push('no fixtures at all');
      if (ageH === null || ageH > STALE_HOURS) {
        row.problems.push(`not synced for ${ageH === null ? 'ever' : `${Math.round(ageH / 24 * 10) / 10} days`}`);
      }
      if (!row.upcoming) row.problems.push(`0 games in the next ${AHEAD_DAYS} days`);
    }
    for (const p of row.problems) problems.push(`${row.code} (${row.source}): ${p}`);
    competitions.push(row);
  }

  return { ok: problems.length === 0, checked_at: nowIso, in_season: season, competitions, problems };
}

module.exports = { checkFixturesHealth, inSeason, STALE_HOURS, AHEAD_DAYS };
