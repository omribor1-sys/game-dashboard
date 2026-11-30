import { Fragment, useState } from 'react';
import { money } from '../lib/currency';
import { profitByTeam, homeTeam, gameTeams, parseSplit, splitIsStale, OTHER } from '../lib/teamProfit';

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

const SPLIT = '__split__';
const putJson = async (url, body) => {
  const r = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Not saved, try again');
  return j;
};

// Two columns, one per side. Typing one side fills the other with the rest of the game.
function SplitForm({ game, onDone, onCancel }) {
  const [a, b] = gameTeams(game);
  const saved = parseSplit(game);
  const fields = [['revenue', 'Revenue €', game.total_revenue], ['cost', 'Ticket cost €', game.total_ticket_cost],
    ['eli', 'Eli €', game.eli_cost], ['tickets', 'Tickets', game.tickets_sold]]
    .map(([k, label, t]) => [k, label, Math.round((t || 0) * 100) / 100]).filter(f => f[2] > 0);
  // Saved amounts belong to saved.team_a, which is always the first club in the name.
  const rest = (total, v) => String(Math.round((total - v) * 100) / 100);
  const [vals, setVals] = useState(() => Object.fromEntries(fields.map(([k, , t]) =>
    [k, saved ? [String(saved[k]), rest(t, saved[k])] : ['', '']])));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const ok = (k, total, v) => v !== '' && Number(v) >= 0 && Number(v) <= total && (k !== 'tickets' || Number.isInteger(Number(v)));
  const type = (k, total, side, v) => setVals(s => {
    const pair = [...s[k]];
    pair[side] = v;
    pair[1 - side] = ok(k, total, v) ? rest(total, Number(v)) : '';
    return { ...s, [k]: pair };
  });
  const valid = fields.every(([k, , t]) => ok(k, t, vals[k][0]) && ok(k, t, vals[k][1]));
  const profit = side => ['revenue', 'cost', 'eli'].reduce((s, k) => s + (k === 'revenue' ? 1 : -1) * Number(vals[k]?.[side] || 0), 0);

  const save = async () => {
    setSaving(true); setError(null);
    try {
      const num = k => Number(vals[k]?.[0] || 0);
      const j = await putJson(`/api/games/${game.id}/profit-split`,
        { team_a: a, team_b: b, revenue: num('revenue'), cost: num('cost'), eli: num('eli'), tickets: num('tickets') });
      onDone(j);
    } catch (e) { setError(e.message); setSaving(false); }
  };

  const grid = { display: 'grid', gridTemplateColumns: '88px 1fr 1fr', gap: 8, alignItems: 'center', fontSize: 12 };
  return (
    <div style={{ position: 'sticky', left: 12, width: 'min(520px, calc(100vw - 62px))', boxSizing: 'border-box', textAlign: 'left', whiteSpace: 'normal', padding: 14, background: '#fff', border: '1.5px solid #d1d5db', borderRadius: 10 }}>
      <div style={{ fontWeight: 700, marginBottom: 4 }}>{game.name}</div>
      <div style={{ fontSize: 12, color: '#6b7280', marginBottom: 10 }}>Type one side, the other fills in. 0 is fine. Amounts in EUR.</div>
      <div style={{ ...grid, fontWeight: 700, marginBottom: 6 }}><span />{[a, b].map(t => <span key={t}>{t}</span>)}</div>
      {fields.map(([k, label, t]) => (
        <div key={k} style={{ ...grid, marginBottom: 8 }}>
          <span>{label}<div style={{ color: '#6b7280', fontSize: 11 }}>of {t.toLocaleString('en-US')}</div></span>
          {[0, 1].map(side => (
            <input key={side} type="number" inputMode="decimal" min="0" max={t} step={k === 'tickets' ? 1 : 0.01}
              aria-label={`${label} ${[a, b][side]}`} value={vals[k][side]} onChange={e => type(k, t, side, e.target.value)}
              style={{ width: '100%', minWidth: 0, boxSizing: 'border-box', minHeight: 44, fontSize: 16, padding: '4px 8px', border: `1.5px solid ${vals[k][side] !== '' && !ok(k, t, vals[k][side]) ? '#dc2626' : '#d1d5db'}`, borderRadius: 8 }} />
          ))}
        </div>
      ))}
      <div style={{ ...grid, fontWeight: 700, margin: '4px 0 12px' }}>
        <span>Profit €</span>
        {[0, 1].map(s => <span key={s} style={tone(profit(s))}>{valid ? profit(s).toFixed(2) : '-'}</span>)}
      </div>
      {error && <div role="alert" style={{ color: '#dc2626', fontSize: 12, marginBottom: 8 }}>{error}</div>}
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="button" className="btn btn-primary" style={{ minHeight: 44, opacity: valid && !saving ? 1 : 0.5 }} disabled={!valid || saving} onClick={save}>{saving ? 'Saving' : 'Save split'}</button>
        <button type="button" className="btn" style={{ minHeight: 44 }} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

function TeamPicker({ game, teams, onAssign, onSplit }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const own = gameTeams(game);
  const rest = [...new Set([...teams, game.profit_team])].filter(t => t && t !== OTHER && !own.includes(t)).sort();
  const pick = async e => {
    if (e.target.value === SPLIT) return onSplit();
    const team = e.target.value || null;
    setSaving(true); setError(null);
    try {
      onAssign(await putJson(`/api/games/${game.id}/profit-team`, { team }));
    } catch {
      setError('Not saved, try again');
      setSaving(false);
      return;
    }
    setSaving(false);
  };
  return (
    <>
      <select value={parseSplit(game) ? SPLIT : game.profit_team || ''} disabled={saving} onChange={pick} aria-label={`Team for ${game.name}`}
        style={{ marginTop: 6, width: '100%', minHeight: 40, fontSize: 16, padding: '4px 6px', border: '1.5px solid #d1d5db', borderRadius: 8, background: '#fff', color: '#111827' }}>
        <option value="">Choose team</option>
        {own.map(t => <option key={t} value={t}>{t}</option>)}
        {own.length === 2 && <option value={SPLIT}>Split both sides</option>}
        {rest.length > 0 && <optgroup label="Other teams">{rest.map(t => <option key={t} value={t}>{t}</option>)}</optgroup>}
      </select>
      {parseSplit(game) && <button type="button" onClick={onSplit} style={{ ...bare, color: '#065f46', textDecoration: 'underline', minHeight: 44 }}>Edit split</button>}
      {splitIsStale(game) && <div role="status" style={{ color: '#92400e', fontSize: 11 }}>Game totals changed, check the split</div>}
      {error && <div role="alert" style={{ color: '#dc2626', fontSize: 11 }}>{error}</div>}
    </>
  );
}

export default function TeamPerformancePanel({ games, onAssign }) {
  const [sort, setSort] = useState({ key: 'profit', dir: -1 });
  const [open, setOpen] = useState(null);
  const [splitting, setSplitting] = useState(null); // game id whose split form is open

  const rows = profitByTeam(games).sort((a, b) => sort.dir * (sort.key === 'team'
    ? a.team.localeCompare(b.team)
    : ((a[sort.key] ?? -1e9) - (b[sort.key] ?? -1e9))));
  const teams = [...new Set(games.map(homeTeam))];
  const total = k => rows.reduce((s, r) => s + r[k], 0);
  const revenue = total('revenue');
  const profit = total('profit');
  const count = games.length; // a split game sits under two teams but is one game

  const toggleSort = key => setSort(s => ({ key, dir: s.key === key ? -s.dir : key === 'team' ? 1 : -1 }));

  return (
    <div style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: 12, overflow: 'hidden' }}>
      <div style={{ padding: '14px 18px', borderBottom: '1px solid #f3f4f6' }}>
        <div style={{ fontWeight: 700, fontSize: 14, color: '#111827' }}>Performance per Team</div>
        <div style={{ fontSize: 12, color: '#6b7280', marginTop: 2 }}>Home games only. Click a team to see its games. For Wembley and other neutral games, open the team and choose the side you bought, or split it.</div>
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
                  {isOpen && r.games.map((g, i) => {
                    const original = games.find(x => x.id === g.id) || g;
                    return (
                    <Fragment key={g.id ?? i}>
                    <tr style={{ background: '#f9fafb' }}>
                      <td style={{ ...td, ...first, background: '#f9fafb', paddingLeft: 28, fontSize: 12 }}>
                        {g.name}<div style={{ color: '#6b7280', fontSize: 11 }}>{fmtDate(g.date)}</div>
                        {g.id != null && homeTeam(g) === OTHER && <TeamPicker game={original} teams={teams} onAssign={j => { setSplitting(null); onAssign(j); }} onSplit={() => setSplitting(g.id)} />}
                      </td>
                      <td style={{ ...td, ...tone(g.net_profit) }}>{fmt(g.net_profit)}</td>
                      <td style={td}>{pct(g.margin_percent)}</td>
                      <td style={td} /><td style={td} /><td style={td} />
                      <td style={td}>{g.tickets_sold ?? '-'}</td>
                      <td style={td}>{fmt(g.total_revenue)}</td>
                      <td style={td}>{fmt(g.total_ticket_cost)}</td>
                      <td style={td}>{fmt(g.eli_cost)}</td>
                    </tr>
                    {splitting != null && splitting === g.id && (
                      <tr style={{ background: '#f9fafb' }}>
                        <td colSpan={COLS.length} style={{ ...td, textAlign: 'left' }}>
                          <SplitForm game={original} onCancel={() => setSplitting(null)} onDone={j => { setSplitting(null); onAssign(j); }} />
                        </td>
                      </tr>
                    )}
                    </Fragment>
                    );
                  })}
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
              <td style={td}>{games.filter(g => g.net_profit > 0).length} / {games.filter(g => g.net_profit < 0).length}</td>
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
