import { ALERT_META, isWatch } from '../../lib/market';

/** "▲ Price rise" in green, "▼ Price drop" in red, plus a 👁 Watch tag on big moves. */
export default function AlertBadge({ type, pct, signals }) {
  const m = ALERT_META[type] || { icon: '•', label: type, dir: 'warn' };
  return (
    <span className="al-wrap">
      <span className={`al-badge al-badge-${m.dir}`}>
        <span className="al-badge-icon" aria-hidden="true">{m.icon}</span>{m.label}
      </span>
      {isWatch(pct) ? <span className="al-watch" title="Move of 25% or more">👁 Watch</span> : null}
      {signals > 1 ? <span className="al-signals" title="Several radar rules fired on the same move">{signals} signals</span> : null}
    </span>
  );
}
