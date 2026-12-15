import { money } from '../../lib/currency';

const eur0 = (n) => (n == null ? '—' : money(n, { digits: 0 }));
const n0 = (n) => (n == null ? '—' : String(n));

function Idx({ v }) {
  if (v == null) return null;
  const pct = v - 100;
  if (Math.abs(pct) < 5) return null;
  return <span className={pct > 0 ? 'mk-up' : 'mk-down'}> {pct > 0 ? '▲' : '▼'}{Math.abs(pct)}%</span>;
}

/**
 * The radar's game-day rows: one line per 24h window before kickoff. Supply and price come from
 * every StubHub listing (not one watch rule); sold from real market sales when that feed covers
 * the game, otherwise "?" (unknown), never 0.
 */
export default function DaysTable({ data }) {
  const days = (data?.days || []).filter(r => r.d >= 0).slice(-14);   // nearest 14 windows
  if (!days.length) return <p className="muted">No daily rows yet for this game.</p>;
  const covered = data.sold_covered;
  return (
    <>
      <div className="mk-days-wrap">
        <table className="mk-days">
          <thead>
            <tr>
              <th title="Days to kickoff">T-</th>
              <th title="Tickets listed on StubHub (every listing)">Supply</th>
              <th title="10th-percentile listing price: the cheap end, robust to one odd seller">Cheap end</th>
              <th title="Median listing price: the whole market">Median</th>
              <th title="Tickets that really sold in this 24h window">Sold</th>
              <th title="WhatsApp brokers: want to sell / want to buy">Brokers</th>
            </tr>
          </thead>
          <tbody>
            {[...days].reverse().map(r => (
              <tr key={r.d}>
                <td>{r.d}d</td>
                <td>{n0(r.supply)}<Idx v={r.supplyIdx} /></td>
                <td>{eur0(r.p10)}<Idx v={r.p10Idx} /></td>
                <td>{eur0(r.median)}</td>
                <td>{covered ? <>{n0(r.sold)}{r.soldMedian != null ? <span className="muted"> @ {eur0(r.soldMedian)}</span> : null}</> : <span className="muted" title="No sales feed for this game">?</span>}</td>
                <td>{(r.wts || r.wtb) ? `${r.wts ?? 0} / ${r.wtb ?? 0}` : <span className="muted">—</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted mk-days-note">
        ▲▼ = change vs the same game about 2 weeks before kickoff.
        {covered ? '' : ' Sold "?" = no sales feed covers this game, so sales are unknown, not zero.'}
      </p>
    </>
  );
}
