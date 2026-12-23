'use strict';

// What the "Sync now" button runs.
//
// Until 2026-12-18 the button always called football-data's sync, which skips every
// competition football-data does not write (FA Cup, Carabao Cup, Champions League,
// Europa League) and also the "All comps" tab. It answered 200 with nothing done, and
// the page ignored the answer anyway, so pressing it on the FA Cup tab looked like a
// sync and did nothing. Each competition now goes to the source that actually writes it,
// and a sync that read zero matches or hit an error is reported as a failure.

const db = require('../database');

const SOURCE_LABEL = { 'football-data': 'football-data.org', espn: 'ESPN', uefa: 'UEFA' };

function sourceOf(code) {
  const r = db.prepare('SELECT source FROM seasons WHERE competition_code=?').get(code);
  return r ? (r.source || 'football-data') : null;
}

function activeCodes() {
  return db.prepare('SELECT competition_code FROM seasons WHERE active=1 ORDER BY sort_order').all()
    .map(r => r.competition_code);
}

// Normalise each provider's per-competition result to one shape.
function rowsFrom(summary, source) {
  if (!summary) return [];
  if (summary.skipped) return [{ code: null, source, fetched: 0, inserted: 0, updated: 0, error: summary.reason || 'skipped' }];
  return (summary.perCompetition || []).map(r => ({
    code: r.code,
    source,
    fetched: r.fetched || 0,
    inserted: r.inserted || 0,
    updated: r.updated || 0,
    error: r.error || (r.failed_days ? `${r.failed_days} day(s) failed to load` : null),
  }));
}

/**
 * @param {string} code competition code, or 'ALL' / empty for every active competition
 * @returns {{ok:boolean, results:Array, message:string}}
 */
async function syncCompetition(code) {
  const codes = (!code || code === 'ALL') ? activeCodes() : [code];
  const bySource = new Map();
  const unknown = [];
  for (const c of codes) {
    const src = sourceOf(c);
    if (!src) { unknown.push(c); continue; }
    if (!bySource.has(src)) bySource.set(src, []);
    bySource.get(src).push(c);
  }

  const results = unknown.map(c => ({ code: c, source: null, fetched: 0, inserted: 0, updated: 0, error: 'unknown competition' }));

  for (const [src, list] of bySource) {
    try {
      if (src === 'football-data') {
        const { syncFixtures } = require('./fixtures-sync');
        if (list.length === 1) results.push(...rowsFrom(await syncFixtures({ competition_code: list[0] }), src));
        else results.push(...rowsFrom(await syncFixtures(), src));
      } else if (src === 'espn') {
        const { syncEspnCups } = require('./espn-sync');
        results.push(...rowsFrom(await syncEspnCups({ codes: list }), src));
      } else if (src === 'uefa') {
        const { syncUefa } = require('./uefa-sync');
        results.push(...rowsFrom(await syncUefa({ codes: list }), src));
      } else {
        list.forEach(c => results.push({ code: c, source: src, fetched: 0, inserted: 0, updated: 0, error: `no sync for source "${src}"` }));
      }
    } catch (e) {
      list.forEach(c => results.push({ code: c, source: src, fetched: 0, inserted: 0, updated: 0, error: e.message }));
    }
  }

  // A provider can silently return nothing for a competition we asked about.
  for (const c of codes) {
    if (!unknown.includes(c) && !results.some(r => r.code === c)) {
      results.push({ code: c, source: sourceOf(c), fetched: 0, inserted: 0, updated: 0, error: 'source returned nothing for this competition' });
    }
  }

  // Reading zero matches is a failure, not a quiet success: every competition we track
  // has fixtures in its window, so 0 means the source did not answer properly.
  for (const r of results) {
    if (!r.error && r.fetched === 0) r.error = 'read 0 matches from the source';
  }

  const ok = results.length > 0 && results.every(r => !r.error);
  const message = results.map(r => {
    const src = SOURCE_LABEL[r.source] || r.source || '?';
    return r.error
      ? `${r.code}: FAILED (${src}) - ${r.error}`
      : `${r.code}: ${r.fetched} read from ${src}, ${r.inserted} new, ${r.updated} updated`;
  }).join(' · ');

  return { ok, results, message };
}

module.exports = { syncCompetition };
