import { money } from '../../lib/currency';
import { timeAgo } from '../../lib/market';

const eur0 = (n) => money(n, { digits: 0 });
const day = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const GROUP = { strong: 'Strong pressure down', mild: 'Mild pressure down', unclear: 'No clear direction', usual: 'What usually happens' };
const MARK = { down: 'pushes down', hold: 'holds it up' };

/**
 * Where the price is probably heading. Decided by the radar (market/forecast.ts), only shown here.
 * Deliberately looks nothing like the trend above it: no arrows, no green or red. That one is what
 * happened, this one is a guess with a track record.
 */
export default function ForecastSection({ data, error }) {
  if (!data) {
    return (
      <section className="mk-section">
        <h3>Forecast</h3>
        <div className="mk-unknown">No forecast · {error || 'the radar did not answer'}</div>
      </section>
    );
  }
  const { forecast: f, warning: w, skill, groups, live = [], tested = [] } = data;
  const counted = f.signals.filter(s => s.counted);
  const settled = live.reduce((n, l) => n + l.n, 0);
  return (
    <section className="mk-section">
      <h3>Forecast <span className="muted">· a guess, not a fact</span></h3>
      {w ? (
        <div className="fc-warn" role="status">
          <strong>Tickets are disappearing fast.</strong> {w.from.toLocaleString('en-US')} → {w.to.toLocaleString('en-US')} for sale
          in {w.overHours} hours, {w.zonePct === 0 ? 'and your zones had not moved yet' : `and your zones were already up ${w.zonePct}%`}. Seen {timeAgo(w.at)}.
        </div>
      ) : null}
      <div className="fc-box">
        <div className="fc-call">{f.title}</div>
        <div className="fc-line">{f.line}</div>
        {f.range ? (
          <div className="fc-line">
            {eur0(f.now)} now. By {day(f.targetDate)}, half of similar cases ended between <strong>{eur0(f.range.lo)}</strong> and <strong>{eur0(f.range.hi)}</strong>
          </div>
        ) : null}
        {f.stale ? <div className="pl-note">Based on a scan from {timeAgo(f.asOf)}.</div> : null}
      </div>

      {counted.length ? <SignalList title="Counts in the forecast" list={counted} marks /> : null}
      <SignalList title={counted.length ? 'Also known, for you to judge' : 'What we know, for you to judge'} list={f.signals.filter(s => !s.counted)} />
      <p className="muted mk-range">
        {counted.length ? 'The first group helped on past games. The rest has not predicted the price in our data yet.'
          : 'None of these predicted the price at this distance from the game in our data.'}
      </p>

      <details className="pl-fold">
        <summary>How good is this forecast?</summary>
        {skill ? (
          <p>
            8 or more days before the game: on {skill.n} past cases from {skill.games} games it had not seen, the price fell {skill.calledDown}% of the times it said “down”.
            Always saying “down” is right {skill.alwaysDown}% of the time, so the real gain is in how strong the pressure is:
          </p>
        ) : <p>Not enough past games to measure it yet.</p>}
        {groups ? (
          <table className="fc-table">
            <thead><tr><th>It said</th><th>Fell</th><th>Fell 5% or more</th><th>Rose 5% or more</th></tr></thead>
            <tbody>
              {['strong', 'mild', 'unclear'].map(k => (
                <tr key={k}><td>{GROUP[k]}</td><td>{groups[k].fell}%</td><td>{groups[k].fell5}%</td><td>{groups[k].rose5}%</td></tr>
              ))}
            </tbody>
          </table>
        ) : null}
        <p>{settled
          ? <>Since it went live: {live.map(l => `${GROUP[l.call] || l.call}, fell ${l.fell}% of ${l.n}`).join(' · ')}.</>
          : 'Since it went live: no forecast has reached its date yet.'}</p>
        {tested.length ? <p className="muted">Retested every day, and added only when they help on games the model has not seen: weather, tourist dates, London hotels, brokers, size of the game, recent price moves.</p> : null}
      </details>
    </section>
  );
}

function SignalList({ title, list, marks }) {
  return (
    <>
      <h4>{title}</h4>
      <ul className="fc-list">
        {list.map(s => (
          <li key={s.key}>
            <span>{s.label}</span>
            <span>{s.value}</span>
            {marks ? <span className="fc-mark">{s.value === 'no reading' ? 'no data' : MARK[s.lean] || 'neutral'}</span> : null}
          </li>
        ))}
      </ul>
    </>
  );
}
