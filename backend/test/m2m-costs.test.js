const assert = require('node:assert');
const { costsByEvent } = require('../utils/m2m-costs');

const fixtures = [
  { sh_event_id: 111, home_team: 'Arsenal FC', away_team: 'Manchester United FC', kickoff_utc: '2026-12-20T17:30:00Z' },
  { sh_event_id: 222, home_team: 'Manchester City FC', away_team: 'Arsenal FC', kickoff_utc: '2027-01-31T16:30:00Z' },
];
const rows = [
  { game_name: 'Arsenal vs Manchester United', game_date: '2026-12-20', category: 'Longside Lower', buy_price: 200 },
  { game_name: 'Arsenal vs Manchester United', game_date: '2026-12-20', category: 'longside lower ', buy_price: 300 },
  { game_name: 'Arsenal vs Manchester United', game_date: '2026-12-20', category: 'Shortside Upper', buy_price: 150 },
  // wrong date (a different meeting of the same clubs) - must not attach to 111
  { game_name: 'Arsenal vs Manchester United', game_date: '2027-04-10', category: 'Longside Lower', buy_price: 999 },
  // one club only - never a match
  { game_name: 'Arsenal vs Chelsea', game_date: '2026-12-20', category: 'Longside Lower', buy_price: 999 },
  // no price / no category - ignored
  { game_name: 'Arsenal vs Manchester United', game_date: '2026-12-20', category: 'Longside Lower', buy_price: 0 },
  { game_name: 'Arsenal vs Manchester United', game_date: '2026-12-20', category: null, buy_price: 120 },
  { game_name: 'Man City vs Arsenal', game_date: '2027-01-31', category: 'Longside Upper', buy_price: 180 },
];
const out = costsByEvent(rows, fixtures);
const find = (id, cat) => out.find(o => o.sh_event_id === id && o.category.toLowerCase() === cat);
assert.deepStrictEqual(find('111', 'longside lower'), { sh_event_id: '111', category: 'Longside Lower', unsold: 2, avg_buy_eur: 250, max_buy_eur: 300 });
assert.strictEqual(find('111', 'shortside upper').avg_buy_eur, 150);
assert.strictEqual(find('222', 'longside upper').unsold, 1);
assert.strictEqual(out.length, 3);
assert.deepStrictEqual(costsByEvent([], fixtures), []);
console.log('m2m-costs tests passed');
