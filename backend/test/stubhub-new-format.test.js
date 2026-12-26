// StubHub sale email as it looks since 2026-12-10 (real layout, buyer and links replaced).
// "2 ticket(s)" became "2 tickets", the date lost its slashes and time zone, and "Seat(s)" is gone.
// The old patterns matched none of it and every order was silently stored as 1 ticket with no date.
const assert = require('node:assert');
const { _parseStubHub: parse } = require('../services/gmail-importer');
const { formatAlert } = require('../services/import-health');
const subject = 'You sold your tickets for Arsenal FC vs Manchester United Tickets - Order# 288800000';
const mail = ({ qty = '2 tickets', date = 'Sun,\n20 Dec 2026, 16:30', intro = '' } = {}) =>
  `You\nsold your tickets!\n\nHello omr,\n\nYou\nsold your tickets!\n\n${intro}Your buyer\n\nTest Buyer\n\nbuyer@example.com\n\nHow to transfer these\ntickets:\n\n   1.\nGo to your original ticket provider\naccount and select the tickets you sold\n\nSale\ninfo\n\nArsenal FC vs Manchester United Tickets\n\n${date}\n\nEmirates Stadium, London\n\nOrderID #288800000\n\n${qty}\n\nLongside Upper Central 91\n\nRow Veryclose | General admission\n\nPayment info\n\nSubtotal\n€530.00\n\nService fee\n€53.00\n\nPayment Total\n€466.40\n`;

const p = parse(subject, mail());
assert.strictEqual(p.ticket_quantity, 2);
assert.strictEqual(p.game_datetime, 'Sun, 20/12/2026, 16:30');
assert.strictEqual(p.game_date.getTime(), new Date(2026, 11, 20, 16, 30).getTime());
assert.strictEqual(p.category, 'Longside Upper Central 91');
assert.strictEqual(p.row_seat, 'Row Veryclose | General admission');
assert.strictEqual(p.total_amount, 466.4);

assert.strictEqual(parse(subject, mail({ qty: '1 ticket' })).ticket_quantity, 1);
assert.strictEqual(parse(subject, mail({ qty: '12 tickets' })).ticket_quantity, 12);
// single-digit day is stored with two digits, like every other order of the same game
assert.strictEqual(parse(subject, mail({ date: 'Sat,\n2 Jan 2027, 15:00' })).game_datetime, 'Sat, 02/01/2027, 15:00');
// the transfer deadline comes first in the mail and must never be taken for the game date
for (const d of ['Wed, 16/12/2026, 00:00 UTC', 'Wed, 16 Dec 2026, 00:00 UTC'])
  assert.strictEqual(parse(subject, mail({ intro: `Make sure you can transfer them by ${d}\n\n` })).game_datetime, 'Sun, 20/12/2026, 16:30');
// the HTML fallback arrives as one line
assert.strictEqual(parse(subject, mail().replace(/\s+/g, ' ')).ticket_quantity, 2);

// The next format change must be heard: unknown stays unknown, it is not "1 ticket".
const odd = parse(subject, mail({ qty: 'Two seats', date: 'Next Sunday' }));
assert.strictEqual(odd.ticket_quantity, null);
assert.strictEqual(odd.game_datetime, null);
const msg = formatAlert({ missing: [], unreadable: [], incomplete: [{ source: 'StubHub', order: '288800000', lacks: 'quantity + game date' }] });
assert.ok(msg.includes('288800000') && msg.includes('quantity + game date'), msg);

// Orders stored before the fix are completed from the same email. Money and read orders stay as they are.
const db = require('../database');
const { fillUnread } = require('../services/gmail-importer');
db.exec('BEGIN');
try {
  const add = db.prepare("INSERT INTO orders (buyer_name, order_number, sales_channel, total_amount, ticket_quantity, game_datetime) VALUES ('t', ?, 'StubHub', 466.4, ?, ?)");
  const get = n => db.prepare('SELECT total_amount, ticket_quantity, game_datetime, row_seat FROM orders WHERE order_number = ?').get(n);
  add.run('test-unread', 1, null);
  add.run('test-read', 3, 'Sun, 20/12/2026, 16:30');
  assert.strictEqual(fillUnread({ ...p, order_number: 'test-unread', total_amount: 1 }), true);
  assert.deepStrictEqual({ ...get('test-unread') }, { total_amount: 466.4, ticket_quantity: 2, game_datetime: 'Sun, 20/12/2026, 16:30', row_seat: 'Row Veryclose | General admission' });
  assert.strictEqual(fillUnread({ ...p, order_number: 'test-unread' }), false);
  assert.strictEqual(fillUnread({ ...p, order_number: 'test-read' }), false);
  assert.strictEqual(Number(get('test-read').ticket_quantity), 3);
  add.run('test-odd', 1, null);
  assert.strictEqual(fillUnread({ ...odd, order_number: 'test-odd' }), false);
} finally { db.exec('ROLLBACK'); }
console.log('stubhub new format ok');
