import { Fragment, useState } from 'react';
import { money } from '../lib/currency';
import { profitByTeam, homeTeam, gameTeams, OTHER } from '../lib/teamProfit';

const COLS = [
  ['team', 'Home team'], ['profit', 'Net Profit'], ['margin', 'Margin'], ['count', 'Games'],
  ['avg', 'Avg / Game'], ['wins', 'Won / Lost'], ['tickets', 'Tickets'],
  ['revenue', 'Revenue'], ['ticketCost', 'Ticket Cost'], ['eli', 'Eli'],
];
const fmt = n => (n == null ? '-' : money(n));
const pct = n => (n == null ? '-' : `${Number(n).toFixed(1)}%`);
const tone = n => ({ color: n < 0 ? '#dc2626' : '#065f46', fontWeight: 700 });
const fmtDate = d => (d ? String(d).split('-').reverse().join('/') : '-');

const th = {
  padding: '10px 12px', fontSize: 11, fontWeight: 700, color: '#6b7280', textTransform: 'uppercase',
  letterSpacing: '0.05em', whiteSpace: 'nowrap', textAlign: 'right', background: '#f9fafb', borderBottom: '2px solid #e5e7eb',
};
const td = { padding: '10px 12px', borderBottom: '1px solid #f3f4f6', fontSize: 13, textAlign: 'right', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' };
const first = { position: 'sticky', left: 0, zIndex: 1, textAlign: 'left', whiteSpace: 'normal', minWidth: 130, maxWidth: 260 };
const bare = { border: 0, background: 'none', padding: 0, font: 'inherit', color: 'inherit', cursor: 'pointer', textAlign: 'inherit', textTransform: 'inherit', letterSpacing: 'inherit' };

function TeamPicker({ game, teams, onAssign }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const own = gameTeams(game);
  const rest = [...new Set([...teams, game.profit_team])].filter(t => t && t !== OTHER && !own.includes(t)).sort();
  const pick = async e => {
    const team = e.target.value || null;
    setSaving(true); setError(null);
    try {
      const r = await fetch(`/api/games/${game.id}/profit-team`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ team }),
      });
      if (!r.ok) throw new Error();
      onAssign(game.id, team);
    } catch {
      setError('Not saved, try again');
      setSaving(false);
      return;
    }
    setSaving(false);
  };
  return (
    <>
      <select value={game.profit_team || ''} disabled={saving} onChange={pick} aria-label={`Team for ${game.name}`}
        style={{ marginTop: 6, width: '100%', minHeight: 40, fontSize: 16, padding: '4px 6px', border: '1.5px solid #d1d5db', borderRadius: 8, background: '#fff', color: '#111827' }}>
        <option value="">Choose team</option>
        {own.map(t => <option key={t} value={t}>{t}</option>)}
        {rest.length > 0 && <optgroup label="Other teams">{rest.map(t => <option key={t} value={t}>{t}</option>)}</optgroup>}
      </select>
      {error && <div role="alert" style={{ color: '#dc2626', fontSize: 11 }}>{error}</div>}
    </>
  );
}

export default function TeamPerformancePanel({ games, onAssign }) {
  const [sort, setSort] = useState({ key: 'profit', dir: -1 });
  const [open, setOpen] = useState(null);

  const rows = profitByTeam(games).sort((a, b) => sort.dir * (sort.key === 'team'
    ? a.team.localeCompare(b.team)
    : ((a[sort.key] ?? -1e9) - (b[sort.key] ?? -1e9))));
  const teams = [...new Set(games.map(homeTeam))];
  const total = k => rows.reduce((s, r) => s + r[k], 0);
  const revenue = total('revenue');
  const profit = total('profit');
  const count = total('count');

  const toggleSort = key => setSort(s => ({ key, dir: s.key === key ? -s.dir : key === 'team' ? 1 : -1 }));

  return (
    <div style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: 12, overflow: 'hidden' }}>
      <div style={{ padding: '14px 18px', borderBottom: '1px solid #f3f4f6' }}>
        <div style={{ fontWeight: 700, fontSize: 14, color: '#111827' }}>Performance per Team</div>
        <div style={{ fontSize: 12, color: '#6b7280', marginTop: 2 }}>Home games only. Click a team to see its games. For Wembley and other neutral games, open the team and choose the side you bought.</div>
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0 }}>
          <thead>
            <tr>
              {COLS.map(([key, label], i) => (
                <th key={key} style={{ ...th, ...(i === 0 ? first : null) }}
                  aria-sort={sort.key === key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
                  <button type="button" style={bare} onClick={() => toggleSort(key)}>
                    {label} {sort.key === key ? (sort.dir === 1 ? '↑' : '↓') : ''}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(r => {
              const isOpen = open === r.team;
              const bg = isOpen ? '#ecfdf5' : '#fff';
              return (
                <Fragment key={r.team}>
                  <tr onClick={() => setOpen(isOpen ? null : r.team)} style={{ cursor: 'pointer', background: bg }}>
                    <td style={{ ...td, ...first, background: bg, fontWeight: 600 }}>
                      <button type="button" aria-expanded={isOpen} style={bare}>{isOpen ? '▾' : '▸'} {r.team}</button>
                    </td>
                    <td style={{ ...td, ...tone(r.profit) }}>{fmt(r.profit)}</td>
                    <td style={td}>{pct(r.margin)}</td>
                    <td style={td}>{r.count}</td>
                    <td style={td}>{fmt(r.avg)}</td>
                    <td style={td}>{r.wins} / {r.losses}</td>
                    <td style={td}>{r.tickets}</td>
                    <td style={td}>{fmt(r.revenue)}</td>
                    <td style={td}>{fmt(r.ticketCost)}</td>
                    <td style={td}>{fmt(r.eli)}</td>
                  </tr>
                  {isOpen && r.games.map((g, i) => (
                    <tr key={g.id ?? i} style={{ background: '#f9fafb' }}>
                      <td style={{ ...td, ...first, background: '#f9fafb', paddingLeft: 28, fontSize: 12 }}>
                        {g.name}<div style={{ color: '#6b7280', fontSize: 11 }}>{fmtDate(g.date)}</div>
                        {g.id != null && homeTeam(g) === OTHER && <TeamPicker game={g} teams={teams} onAssign={onAssign} />}
                      </td>
                      <td style={{ ...td, ...tone(g.net_profit) }}>{fmt(g.net_profit)}</td>
                      <td style={td}>{pct(g.margin_percent)}</td>
                      <td style={td} /><td style={td} /><td style={td} />
                      <td style={td}>{g.tickets_sold ?? '-'}</td>
                      <td style={td}>{fmt(g.total_revenue)}</td>
                      <td style={td}>{fmt(g.total_ticket_cost)}</td>
                      <td style={td}>{fmt(g.eli_cost)}</td>
                    </tr>
                  ))}
                </Fragment>
              );
            })}
          </tbody>
          <tfoot>
            <tr style={{ background: '#f3f4f6' }}>
              <td style={{ ...td, ...first, background: '#f3f4f6', fontWeight: 700 }}>Total</td>
              <td style={{ ...td, ...tone(profit) }}>{fmt(profit)}</td>
              <td style={td}>{pct(revenue > 0 ? (profit / revenue) * 100 : null)}</td>
              <td style={td}>{count}</td>
              <td style={td}>{fmt(count ? profit / count : null)}</td>
              <td style={td}>{total('wins')} / {total('losses')}</td>
              <td style={td}>{total('tickets')}</td>
              <td style={td}>{fmt(revenue)}</td>
              <td style={td}>{fmt(total('ticketCost'))}</td>
              <td style={td}>{fmt(total('eli'))}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
