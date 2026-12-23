import { dirOf, headline } from '../../lib/pulse';

/** "▼ Falling 10%": arrow, word and number together, so colour is never the only signal. */
export default function PulseTag({ state, pct, big = false }) {
  const d = dirOf(state);
  return (
    <span className={`pl-tag pl-${d.cls}${big ? ' pl-big' : ''}`}>
      <span aria-hidden="true">{d.icon}</span> {headline(state, pct)}
    </span>
  );
}
