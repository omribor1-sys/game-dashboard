import assert from 'node:assert';
import { headline, daysText, signed, zoneTrend, zoneNoTrend, movingZones, bestRank } from './pulse.js';

assert.strictEqual(headline('down', -10), 'Falling 10%');
assert.strictEqual(headline('flat', -3), 'Stable');         // a small number never dresses up as a move
assert.strictEqual(headline('unknown', null), 'No data yet');
assert.strictEqual(daysText(167), '7 days');
assert.strictEqual(daysText(24), '1 day');
assert.strictEqual(signed(-9), '−9%');
assert.strictEqual(signed(0), '0%');

const p = { zones: [
  { zone: 'Longside Lower', comparator: 'q4|together', rivals: 99, thin: false, move: null },
  { zone: 'Longside Lower', comparator: 'q2|together', rivals: 310, thin: false, move: { dir: 'up', pct: 7 } },
  { zone: 'Kat. 4', comparator: 'q2|together', rivals: 12, thin: true, move: null },
] };
assert.strictEqual(zoneTrend(p, { zone: 'longside lower', comparator: 'q2|together' }).rivals, 310);
assert.strictEqual(zoneTrend(p, { zone: 'Shortside Upper' }), null);
assert.strictEqual(zoneNoTrend(p.zones[2]), 'only 12 rivals, too few');
assert.strictEqual(movingZones(p).length, 1);
assert.strictEqual(movingZones({ ...p, mine: { zones: [{ zone: 'longside lower' }] } }).length, 1);
assert.strictEqual(movingZones({ ...p, mine: { zones: [] } }).length, 0);
assert.strictEqual(bestRank({ zones: [{ rank: null }, { rank: 6 }, { rank: 3 }] }).rank, 3);
assert.strictEqual(bestRank(null), null);
console.log('pulse.test: all assertions passed');
