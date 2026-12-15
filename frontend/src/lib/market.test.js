import assert from 'node:assert';
import { pctText, pctClass, timeAgo, tsOf, ALERT_META, isWatch } from './market.js';

assert.strictEqual(pctText(null), '—');
assert.strictEqual(pctText(12.5), '▲ +12.5%');
assert.strictEqual(pctText(-8), '▼ -8%');
assert.strictEqual(pctClass(4), 'mk-flat');      // under 10% is not a move
assert.strictEqual(pctClass(15), 'mk-up');
assert.strictEqual(pctClass(-15), 'mk-down');
assert.strictEqual(pctClass(null), 'mk-flat');
const now = Date.parse('2026-12-14T12:00:00Z');
assert.strictEqual(timeAgo('2026-12-14T11:30:00Z', now), '30m ago');
assert.strictEqual(timeAgo('2026-12-13T12:00:00Z', now), '24h ago');
assert.strictEqual(timeAgo('2026-12-10T12:00:00Z', now), '4d ago');
assert.strictEqual(tsOf('2026-12-14T06'), Date.parse('2026-12-14T06:00:00Z'));
assert.strictEqual(ALERT_META.price_rise_pct.dir, 'up');
assert.strictEqual(ALERT_META.price_drop_pct.dir, 'down');
assert.strictEqual(isWatch(-25), true);
assert.strictEqual(isWatch(24.9), false);
assert.strictEqual(isWatch(null), false);
console.log('market.test: all assertions passed');
