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

export function parseSplit(game) {
  if (!game?.profit_split || homeTeam(game) !== OTHER) return null;
  try { return JSON.parse(game.profit_split); } catch { return null; }
}

// The game's amounts moved since the split was entered (e.g. it was re-closed): ask Omri to re-check.
export function splitIsStale(game) {
  const s = parseSplit(game);
  return !!s && [['revenue', 'total_revenue'], ['cost', 'total_ticket_cost'], ['eli', 'eli_cost'], ['tickets', 'tickets_sold']]
    .some(([k, col]) => Math.abs((s.base?.[k] || 0) - (game[col] || 0)) > 0.01);
}

// A game bought on both sides becomes one part per side. Side B is the remainder, so the parts
// always add up to the game. A side that got nothing at all is left out.
export function splitParts(game) {
  const s = parseSplit(game);
  if (!s) return [{ team: profitTeam(game), game }];
  const n = v => Number(v) || 0;
  const part = (revenue, cost, eli, tickets, profit) => ({
    ...game, total_revenue: round2(revenue), total_ticket_cost: round2(cost), eli_cost: round2(eli), tickets_sold: tickets,
    net_profit: round2(profit), margin_percent: revenue > 0 ? round2((profit / revenue) * 100) : null,
  });
  const profitA = s.revenue - s.cost - s.eli;
  const a = part(s.revenue, s.cost, s.eli, s.tickets, profitA);
  const b = part(n(game.total_revenue) - s.revenue, n(game.total_ticket_cost) - s.cost, n(game.eli_cost) - s.eli,
    n(game.tickets_sold) - s.tickets, n(game.net_profit) - profitA);
  const parts = [{ team: s.team_a, game: a }, { team: s.team_b, game: b }]
    .filter(p => p.game.total_revenue || p.game.total_ticket_cost || p.game.eli_cost || p.game.tickets_sold || p.game.net_profit);
  return parts.length ? parts : [{ team: OTHER, game }];
}

export function profitByTeam(games) {
  const map = new Map();
  for (const g of games) {
    for (const p of splitParts(g)) {
      if (!map.has(p.team)) map.set(p.team, []);
      map.get(p.team).push(p.game);
    }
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
