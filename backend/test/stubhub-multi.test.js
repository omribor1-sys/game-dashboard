// Real shape of the multi-ticket StubHub sale email (2026-12, "You sold your tickets"), buyer replaced.
const assert = require('node:assert');
const { _parseStubHub: parse } = require('../services/gmail-importer');
const subject = 'You sold your tickets for Arsenal FC vs Real Madrid CF - Champions League 2026-2027 Tickets - Order# 288788000';
const body = `You\nsold your tickets!\n\n Hello\nomr,\n\n You sold your tickets!\n\n Make sure you can transfer\nthem by Mon,\n07/12/2026,\n00:00\nUTC\n\n    Your buyer\n\n   Test\nBuyer\n\n   buyer@example.com\n( buyer@example.com\n)\n\nSale info\nArsenal FC vs Real Madrid CF - Champions League 2026-2027 Tickets\n\n Wed,\n09/12/2026,\n20:00\nEurope/London\n\nEmirates Stadium,\nLondon,\nLondon\n OrderID\n#288788000\n\n2 ticket(s)\n\nLongside Upper 110\n\n Row\nGreatView\n\n | Seat(s)\nGeneral Admission\n\nPayment info\nSubtotal\n\n€1,190.00\nService fee\n\n€119.00\n\nPayment Total\n\n€1,047.20\n`;
const p = parse(subject, body);
console.log(JSON.stringify(p));
assert.strictEqual(p.order_number, '288788000');
assert.strictEqual(p.total_amount, 1047.2);
assert.strictEqual(p.ticket_quantity, 2);
assert.ok(/09\/12\/2026, 20:00/.test(p.game_datetime), p.game_datetime);
console.log('stubhub multi-ticket ok');
// Forwards / support replies keep the sale subject but have no payment: never an order.
assert.strictEqual(parse('Fwd: ' + subject, body), null);
assert.strictEqual(parse('Re: [#1578971] Fwd: ' + subject, body), null);
assert.strictEqual(parse(subject, body.replace(/Payment Total[\s\S]*$/, '')), null);
console.log('stubhub forward/no-amount ok');
