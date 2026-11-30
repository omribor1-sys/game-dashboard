import assert from 'node:assert';
import { homeTeam, profitTeam, gameTeams, profitByTeam, OTHER } from './teamProfit.js';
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
