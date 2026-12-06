const assert = require('node:assert');
const { orderNumberOf, formatAlert, SALE_SUBJECT } = require('../services/import-health');
// The two subject forms that broke the importer, plus the other sale wording.
for (const s of ['You sold your ticket for Arsenal vs Fulham Tickets', 'You sold your tickets for Chelsea FC vs Liverpool FC Tickets', 'Your tickets have sold'])
  assert.ok(SALE_SUBJECT.test(s), s);
for (const s of ['Sold out soon: Arsenal', 'Your StubHub listing is live', 'Price alert']) assert.ok(!SALE_SUBJECT.test(s), s);
assert.strictEqual(orderNumberOf('x', 'blah OrderID #288782500 blah'), '288782500');
assert.strictEqual(orderNumberOf('You sold your tickets - Order# 288782614', ''), '288782614');
assert.strictEqual(orderNumberOf('You sold your tickets', 'no number here'), null);
const msg = formatAlert({ healed: 2, missing: [{ source: 'StubHub', order: '1234567', date: '2026-12-01', subject: 'You sold your tickets for X' }], unreadable: [] });
assert.ok(msg.includes('1 sale(s)') && msg.includes('StubHub 1234567'), msg);
assert.ok(formatAlert({ error: 'invalid_grant' }).includes('invalid_grant'));
console.log('import-health ok');
// FTN + Ticombo order numbers read as the DB stores them.
const { SOURCES } = require('../services/import-health');
const ftn = SOURCES.find(s => s.name === 'FootballTicketNet');
assert.ok(ftn.sale.test('Your tickets have been sold on FootballTicketNet - Order TK-410625053 - Tottenham Hotspur vs Arsenal'));
assert.strictEqual(orderNumberOf('Your tickets have been sold on FootballTicketNet - Order TK-410625053 - Tottenham Hotspur vs Arsenal', '', ftn.order), 'TK-410625053');
assert.strictEqual(orderNumberOf('Your tickets have been sold on FootballTicketNet - Order  1602091 - Manchester City vs Liverpool FC', '', ftn.order), '1602091');
const tic = SOURCES.find(s => s.name === 'Ticombo');
assert.strictEqual(orderNumberOf('Your tickets are sold for X', 'blah Order #: 1iWmCojyOc blah', tic.order), '1iWmCojyOc');
console.log('import-health sources ok');
