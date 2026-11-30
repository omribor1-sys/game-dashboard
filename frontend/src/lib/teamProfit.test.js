import assert from 'node:assert';
import { homeTeam, profitTeam, gameTeams, profitByTeam, splitParts, splitIsStale, OTHER } from './teamProfit.js';
const h = (name, date) => homeTeam({ name, date });

// Home only: the same fixture belongs to whoever hosts it.
assert.strictEqual(h('Arsenal vs Manchester City'), 'Arsenal');
assert.strictEqual(h('Manchester City vs Arsenal'), 'Manchester City');
// Spellings merge, different clubs do not.
assert.strictEqual(h('Arsenal FC vs Hull City'), 'Arsenal');
assert.strictEqual(h('Newcastle vs West Ham'), h('Newcastle United FC vs Everton FC'));
assert.strictEqual(h('Tottenham vs Everton'), h('Tottenham Hotspur vs Everton FC'));
assert.strictEqual(h('FC Bayern Munich vs 1. FC Köln'), h('Bayern Munich vs Koln'));
assert.notStrictEqual(h('Manchester City vs X'), h('Manchester United vs X'));
assert.strictEqual(h('Manchester City VS Liverpool  - FA CUP'), 'Manchester City'); // quarter-final, Etihad
assert.strictEqual(h('Arsenal vs Borussia Dortmund - Emirates Cup'), 'Arsenal');
assert.strictEqual(h('Arsenal vs X - Champions League Semi-final'), 'Arsenal');
assert.strictEqual(h('England vs Spain - Nations League 2026-27'), 'England');
// No home club.
for (const n of ['Community Shield 2026 - Manchester City FC vs Arsenal FC', 'Chelsea vs Leeds United - FA Cup - Semi-final',
  'Detroit Lions vs New England Patriots - NFL Munich 2026', 'Arsenal vs X - Champions League Final', 'Bruno Mars London Tickets', 'Jay-Z London', ''])
  assert.strictEqual(h(n), OTHER, n);
assert.strictEqual(h('Manchester City vs Arsenal - Carabao Cup', '2026-03-22'), OTHER);

// Manual pick: only where there is no home club.
const semi = 'Chelsea vs Leeds United - FA Cup - Semi-final';
assert.deepStrictEqual(gameTeams({ name: 'Community Shield 2026 - Manchester City FC vs Arsenal FC' }), ['Manchester City', 'Arsenal']);
assert.deepStrictEqual(gameTeams({ name: semi }), ['Chelsea', 'Leeds United']);
assert.deepStrictEqual(gameTeams({ name: 'Jay-Z London' }), []);
assert.strictEqual(profitTeam({ name: semi }), OTHER);
assert.strictEqual(profitTeam({ name: semi, profit_team: 'Leeds United' }), 'Leeds United');
assert.strictEqual(profitTeam({ name: 'Arsenal vs Manchester City', profit_team: 'Manchester City' }), 'Arsenal');

// Both sides bought: the parts add up to the game, and a side with nothing disappears.
const base = { revenue: 800, cost: 390.1, eli: 10, tickets: 4 };
const sg = (s, extra) => ({ name: semi, total_revenue: 800, total_ticket_cost: 390.1, eli_cost: 10, tickets_sold: 4, net_profit: 399.9,
  profit_split: JSON.stringify({ team_a: 'Chelsea', team_b: 'Leeds United', base, ...s }), ...extra });
let sp = splitParts(sg({ revenue: 500, cost: 200.05, eli: 10, tickets: 3 }));
assert.deepStrictEqual(sp.map(p => [p.team, p.game.net_profit, p.game.total_revenue, p.game.total_ticket_cost, p.game.eli_cost, p.game.tickets_sold]),
  [['Chelsea', 289.95, 500, 200.05, 10, 3], ['Leeds United', 109.95, 300, 190.05, 0, 1]]);
sp = splitParts(sg({ revenue: 0, cost: 0, eli: 0, tickets: 0 }));
assert.deepStrictEqual(sp.map(p => [p.team, p.game.net_profit]), [['Leeds United', 399.9]]);
sp = splitParts(sg({ revenue: 800, cost: 390.1, eli: 10, tickets: 4 }));
assert.deepStrictEqual(sp.map(p => [p.team, p.game.net_profit]), [['Chelsea', 399.9]]);
sp = splitParts(sg({ revenue: 0, cost: 100, eli: 0, tickets: 0 })); // bought, sold nothing = a loss that must show
assert.deepStrictEqual(sp.map(p => [p.team, p.game.net_profit]), [['Chelsea', -100], ['Leeds United', 499.9]]);
assert.strictEqual(splitIsStale(sg({ revenue: 1, cost: 1, eli: 0, tickets: 1 })), false);
assert.strictEqual(splitIsStale(sg({ revenue: 1, cost: 1, eli: 0, tickets: 1 }, { total_revenue: 900 })), true);
assert.deepStrictEqual(splitParts(sg({}, { name: 'Arsenal vs Manchester City' })).map(p => p.team), ['Arsenal']); // home game never splits
assert.strictEqual(splitParts({ name: semi, profit_split: '{bad' })[0].team, OTHER);

// Totals reconcile, each game counted once.
const t = profitByTeam([
  { name: 'Arsenal vs Manchester City', total_revenue: 200, net_profit: 100, tickets_sold: 4 },
  { name: 'Arsenal FC vs Hull City', total_revenue: 100, net_profit: -10, tickets_sold: 2 },
  { name: 'Manchester City vs Arsenal', total_revenue: 50, net_profit: 5, tickets_sold: 1 },
  { name: 'Jay-Z London', total_revenue: 0, net_profit: -7, tickets_sold: 0 },
]);
const ars = t.find(x => x.team === 'Arsenal');
assert.strictEqual(t.reduce((s, x) => s + x.profit, 0), 88);
assert.strictEqual(t.reduce((s, x) => s + x.count, 0), 4);
assert.deepStrictEqual([ars.count, ars.profit, ars.margin, ars.avg, ars.wins, ars.losses], [2, 90, 30, 45, 1, 1]);
assert.strictEqual(t.find(x => x.team === OTHER).margin, null);
console.log('teamProfit ok');
