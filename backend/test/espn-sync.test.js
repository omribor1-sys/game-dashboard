const assert = require('node:assert');
const { parseEvent, ID_OFFSET } = require('../services/espn-sync');

const ev = (status, homeScore, awayScore, extra = {}) => ({
  id: '401938983',
  date: '2027-01-10T12:00Z',
  season: { slug: 'third-round' },
  status: { type: status },
  competitions: [{ competitors: [
    { homeAway: 'home', score: homeScore, winner: extra.homeWin || false, team: { displayName: 'Coventry City' } },
    { homeAway: 'away', score: awayScore, winner: extra.awayWin || false, team: { displayName: 'Barrow' } },
  ] }],
});

// ESPN shows "0"-"0" for a game that has not started. That must not become a 0-0 result.
const pre = parseEvent(ev({ name: 'STATUS_SCHEDULED', state: 'pre', completed: false }, '0', '0'));
assert.strictEqual(pre.status, 'SCHEDULED');
assert.strictEqual(pre.home_score, null);
assert.strictEqual(pre.winner, null);
assert.strictEqual(pre.kickoff, '2027-01-10T12:00:00.000Z');
assert.strictEqual(pre.home_team, 'Coventry City');
assert.strictEqual(pre.away_team, 'Barrow');
assert.strictEqual(pre.stage, 'Third Round');
assert.strictEqual(pre.espn_id, 401938983);

const fin = parseEvent(ev({ name: 'STATUS_FULL_TIME', state: 'post', completed: true }, '2', '1'));
assert.strictEqual(fin.status, 'FINISHED');
assert.deepStrictEqual([fin.home_score, fin.away_score, fin.winner], [2, 1, 'HOME_TEAM']);

// Level on goals, settled on penalties: the side ESPN marks as winner goes through.
const pens = parseEvent(ev({ name: 'STATUS_FINAL_PEN', state: 'post', completed: true }, '3', '3', { awayWin: true }));
assert.deepStrictEqual([pens.home_score, pens.away_score, pens.winner], [3, 3, 'AWAY_TEAM']);

const pp = parseEvent(ev({ name: 'STATUS_POSTPONED', state: 'post', completed: false }, '0', '0'));
assert.strictEqual(pp.status, 'POSTPONED');
assert.strictEqual(pp.home_score, null);

// ESPN ids must land in their own range, clear of TheSportsDB (2e9) and UEFA (3e9).
assert.ok(ID_OFFSET + 401938983 > 3_000_000_000 + 1e9 - 1);

assert.strictEqual(parseEvent({ id: '1', competitions: [] }), null);

console.log('espn-sync: all assertions passed');
