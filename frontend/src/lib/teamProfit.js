// Profit per club. Omri's rule (2026-12-01): a game counts ONLY for the HOME club.
// Games with no home club (Wembley cup ties, NFL abroad, concerts) go to the club Omri picks, else to OTHER, so the
// rows always add up to the same total as the per-game table.
// Pure module, no React. Names match exactly or via ALIASES; never fuzzily.

export const OTHER = 'Neutral venue / other events';

// Keys are lower-case, after the FC/AFC/CF affix is stripped.
const ALIASES = {
  'newcastle': 'Newcastle United',
  'newcastle utd': 'Newcastle United',
  'tottenham': 'Tottenham Hotspur',
  'spurs': 'Tottenham Hotspur',
  'man city': 'Manchester City',
  'man utd': 'Manchester United',
  'man united': 'Manchester United',
  'west ham': 'West Ham United',
  'brighton': 'Brighton & Hove Albion',
  'brighton and hove albion': 'Brighton & Hove Albion',
  'bayern': 'Bayern Munich',
  'bayern münchen': 'Bayern Munich',
  'leeds': 'Leeds United',
};

// Neutral games whose NAME does not say so. Key = "date|name" in lower case.
const NEUTRAL_GAMES = new Set([
  '2026-03-22|manchester city vs arsenal - carabao cup', // the final, Wembley
]);

function isNeutral(name, date) {
  const n = name.toLowerCase();
  if (NEUTRAL_GAMES.has(`${date}|${n}`)) return true;
  if (/community shield|super cup|\bnfl\b|world cup/.test(n)) return true;
  if (/fa cup/.test(n) && /semi[\s-]?finals?\b/.test(n)) return true;
  // A one-off final; other semi/quarter-finals are played at home.
  return /\bfinal\b/.test(n.replace(/(semi|quarter)[\s-]*finals?/g, ''));
}

function canonical(raw) {
  const club = raw.replace(/^(?:a?fc|cf) /i, '').replace(/ (?:a?fc|cf)$/i, '').trim();
  return ALIASES[club.toLowerCase()] || club;
}

// Both clubs in a game name, without the competition before or after them. [] = not a match.
export function gameTeams(game) {
  const m = String(game?.name || '').replace(/\s+/g, ' ').trim().match(/^(.+?) vs?\.? (.+)$/i);
  return m ? [canonical(m[1].split(' - ').pop()), canonical(m[2].split(' - ')[0])] : [];
}

// The club decided by the venue alone.
export function homeTeam(game) {
  const name = String(game?.name || '').replace(/\s+/g, ' ').trim();
  const [home] = gameTeams(game);
  return !home || isNeutral(name, game.date) ? OTHER : home;
}

// Omri picks the side he bought for when there is no home club. A pick never moves a home game.
export function profitTeam(game) {
  const home = homeTeam(game);
  return home === OTHER ? game.profit_team || OTHER : home;
}

const round2 = n => Math.round(n * 100) / 100;

export function profitByTeam(games) {
  const map = new Map();
  for (const g of games) {
    const team = profitTeam(g);
    if (!map.has(team)) map.set(team, []);
    map.get(team).push(g);
  }
  return [...map].map(([team, list]) => {
    const sum = k => round2(list.reduce((s, g) => s + (Number(g[k]) || 0), 0));
    const revenue = sum('total_revenue');
    const profit = sum('net_profit');
    return {
      team,
      games: [...list].sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))),
      count: list.length,
      tickets: sum('tickets_sold'),
      revenue,
      ticketCost: sum('total_ticket_cost'),
      eli: sum('eli_cost'),
      profit,
      margin: revenue > 0 ? round2((profit / revenue) * 100) : null,
      avg: round2(profit / list.length),
      wins: list.filter(g => g.net_profit > 0).length,
      losses: list.filter(g => g.net_profit < 0).length,
    };
  });
}
