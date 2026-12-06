const assert = require('node:assert');
const { orderNumberOf, formatAlert, SALE_SUBJECT } = require('../services/import-health');
// The two subject forms that broke the importer, plus the other sale wording.
for (const s of ['You sold your ticket for Arsenal vs Fulham Tickets', 'You sold your tickets for Chelsea FC vs Liverpool FC Tickets', 'Your tickets have sold'])
  assert.ok(SALE_SUBJECT.test(s), s);
for (const s of ['Sold out soon: Arsenal', 'Your StubHub listing is live', 'Price alert']) assert.ok(!SALE_SUBJECT.test(s), s);
assert.strictEqual(orderNumberOf('x', 'blah OrderID #288782500 blah'), '288782500');
assert.strictEqual(orderNumberOf('You sold your tickets - Order# 288782614', ''), '288782614');
assert.strictEqual(orderNumberOf('You sold your tickets', 'no number here'), null);
const msg = formatAlert({ healed: 2, missing: [{ order: '1234567', date: '2026-12-01', subject: 'You sold your tickets for X' }], unreadable: [] });
assert.ok(msg.includes('2 StubHub sale') && msg.includes('1234567'));
assert.ok(formatAlert({ error: 'invalid_grant' }).includes('invalid_grant'));
console.log('import-health ok');
