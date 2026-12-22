import { money } from '../../lib/currency';
import { googleCalendarUrl } from './calendarLinks';
import { useMarket } from '../../context/MarketContext';
import PulseTag from '../market/PulseTag';
import PulseSpark from '../market/PulseSpark';
import { pctText, pctClass } from '../../lib/market';

const TICKET_LABEL = {
  unknown: 'Unknown',
  not_yet: 'Not yet',
  on_sale: 'On sale',
  bought: 'Bought',
  closed: 'Closed',
};

const TICKET_BADGE = {
  unknown: 'badge-gray',
  not_yet: 'badge-amber',
  on_sale: 'badge-green',
  bought: 'badge-blue',
  closed: 'badge-gray',
};

const HOT_TIER_LABEL = { elite: 'Elite', high: 'High', notable: 'Notable' };
const HOT_TIER_CLASS = { elite: 'hot-elite', high: 'hot-high', notable: 'hot-notable' };

function eur(n, signed = false) {
  return money(Number(n) || 0, { signed });
}

// 14-day from-price trend. Needs 2+ readings to say anything; one dot is not a trend.
function Sparkline({ points }) {
  if (!points || points.length < 2) return null;
  const W = 72, H = 18;
  const ys = points.map(p => p[1]);
  const lo = Math.min(...ys), hi = Math.max(...ys), span = hi - lo || 1;
  const d = points.map((p, i) =>
    `${(i / (points.length - 1)) * W},${H - 1 - ((p[1] - lo) / span) * (H - 2)}`).join(' ');
  const rising = ys[ys.length - 1] > ys[0];
  return (
    <svg className={`sh-spark ${rising ? 'up' : 'down'}`} width={W} height={H} viewBox={`0 0 ${W} ${H}`}
         role="img" aria-label={`From-price ${money(ys[0], { digits: 0 })} → ${money(ys[ys.length - 1], { digits: 0 })}`}>
      <title>{`${money(ys[0], { digits: 0 })} → ${money(ys[ys.length - 1], { digits: 0 })} (low ${money(lo, { digits: 0 })}, high ${money(hi, { digits: 0 })})`}</title>
      <polyline points={d} fill="none" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

function Crest({ url, tla }) {
  if (url) {
    return (
      <img
        className="crest"
        src={url}
        alt={tla || ''}
        width="26"
        height="26"
        loading="lazy"
        onError={e => { e.target.style.display = 'none'; }}
      />
    );
  }
  return <span className="crest crest-fallback">{tla || '?'}</span>;
}

export default function FixtureCard({ fx, trackedTeamIds, onEdit }) {
  const { openFixture, pulseByFixture } = useMarket();
  const pulse = pulseByFixture.get(fx.id);   // the radar's direction; without it, the from-price move
  const homeTracked = trackedTeamIds.has(fx.home_team_id);
  const awayTracked = trackedTeamIds.has(fx.away_team_id);
  const isTracked = homeTracked || awayTracked;
  const isDimmed = !isTracked && !fx.is_hot;
  const isPrimaryHome = !!fx.home_primary;

  const matchTitle = `${fx.home_team} vs ${fx.away_team}`;
  const hasScore = Number.isInteger(fx.home_score) && Number.isInteger(fx.away_score);
  // bold the winning side once a result is in
  const teamCls = (tracked, side) => [
    'team', tracked ? 'on' : '',
    hasScore && fx.winner === `${side}_TEAM` ? 'won' : '',
  ].filter(Boolean).join(' ');

  // Split kickoff_local: "Fri, 21/08/2026, 20:00" → date "Fri, 21/08/2026" + time "20:00"
  const kickoffParts = (fx.kickoff_local || '').split(',').map(s => s.trim());
  const kickoffDate = kickoffParts.slice(0, 2).join(', ') || '—';
  const kickoffTime = kickoffParts[2] || '';

  function openCalendar(kind) {
    const isTickets = kind === 'tickets';
    const start = isTickets ? fx.tickets_onsale_at : fx.kickoff_utc;
    if (!start) return;
    const title = isTickets ? `🎟️ Tickets: ${matchTitle}` : matchTitle;
    window.open(
      googleCalendarUrl({ title, startUtc: start, details: fx.tickets_info || '', location: '' }),
      '_blank',
      'noopener'
    );
  }

  const cardClasses = [
    'fixture-card card',
    isDimmed ? 'dim' : 'tracked',
    isPrimaryHome ? 'primary-home' : '',
  ].filter(Boolean).join(' ');

  return (
    <div className={cardClasses}>
      {/* Main row: date/time | teams (inline) | badges | meta. Horizontal on desktop, wraps on mobile. */}
      <div className="fc-main">
        <div className="fc-when">
          <span className="fc-date">{kickoffDate}</span>
          {kickoffTime && <span className="fc-time">{kickoffTime}</span>}
        </div>

        <div className="fc-teams">
          <span className="fc-side home">
            <Crest url={fx.home_crest} tla={fx.home_tla} />
            <span className={teamCls(homeTracked, 'HOME')}>{fx.home_team || '—'}</span>
          </span>
          {hasScore ? (
            <span className="fc-score" title={fx.status === 'FINISHED' ? 'Full time' : fx.status}>
              {fx.home_score}<span className="fc-score-dash">–</span>{fx.away_score}
            </span>
          ) : (
            <span className="fc-vs">VS</span>
          )}
          <span className="fc-side away">
            <span className={teamCls(awayTracked, 'AWAY')}>{fx.away_team || '—'}</span>
            <Crest url={fx.away_crest} tla={fx.away_tla} />
          </span>
        </div>

        <div className="fc-tags">
          {isTracked ? (
            <span className={`badge ${homeTracked ? 'badge-green' : 'badge-gray'}`}>
              {homeTracked ? '🏠 Home' : '✈️ Away'}
            </span>
          ) : null}
          {fx.last_changed_at ? (
            <span className="fc-changed" title={`Moved from ${fx.previous_kickoff_local || '—'} to ${fx.kickoff_local || '—'}`}>⚠️</span>
          ) : null}
          {fx.is_hot && !(pulse && fx.hot_source === 'stubhub') ? (() => {
            // StubHub price moves carry their direction in hot_score's sign: a drop is a buy.
            const move = fx.hot_source === 'stubhub' ? (fx.hot_score < 0 ? 'drop' : 'rise') : null;
            return (
              <span className={`hot-badge ${move === 'drop' ? 'hot-drop' : HOT_TIER_CLASS[fx.hot_tier] || 'hot-notable'}`} title={fx.hot_reason || ''}>
                {move === 'drop' ? `📉 Drop ${Math.round(fx.hot_score)}%`
                  : move === 'rise' ? `📈 Rising +${Math.round(fx.hot_score)}%`
                  : `🔥 ${HOT_TIER_LABEL[fx.hot_tier] || 'Hot'}`}
              </span>
            );
          })() : null}
        </div>

        <span className="fc-meta">
          {fx.competition_code}
          {fx.matchday ? ` · MW ${fx.matchday}` : ''}
          {fx.stage && fx.stage !== 'REGULAR_SEASON' ? ` · ${fx.stage.replace(/_/g, ' ')}` : ''}
        </span>
      </div>

      {/* Hot reason line */}
      {fx.is_hot && fx.hot_reason && !(pulse && fx.hot_source === 'stubhub') ? <div className="fc-hot-reason">{fx.hot_source === 'stubhub' ? '' : '🔥 '}{fx.hot_reason}</div> : null}

      {/* StubHub from-price (no fees, as StubHub shows it) + 14-day trend + one insight, only when something moved. */}
      {fx.sh_min_price != null ? (() => {
        const ageH = fx.sh_checked_at ? (Date.now() - Date.parse(fx.sh_checked_at)) / 36e5 : Infinity;
        const up = /^▲|selling/.test(fx.sh_insight || '');   // price up or stock draining = heating
        return (
          <div className="fc-stubhub">
            <a href={fx.sh_url} target="_blank" rel="noopener noreferrer"
               title={`Cheapest ticket on StubHub, before fees${fx.sh_tickets != null ? ` · ${fx.sh_tickets} listed` : ''}`}>
              🎫 StubHub from <strong>{money(fx.sh_min_price, { digits: 0 })}</strong>
            </a>
            <button type="button" className="sh-trend-btn" onClick={() => openFixture(fx.id)}
                    title="Open price history, trend and Intelligence for this game">
              {pulse ? <><PulseSpark points={pulse.spark} state={pulse.state} width={64} height={20} /><PulseTag state={pulse.state} pct={pulse.pct} /></> : <Sparkline points={fx.sh_series} />}
              {pulse ? null : fx.sh_change_pct != null
                ? <span className={`sh-chip ${pctClass(fx.sh_change_pct)}`}>{pctText(fx.sh_change_pct)}{fx.sh_change_days ? ` · ${fx.sh_change_days}d` : ''}</span>
                : <span className="sh-chip mk-flat">trend</span>}
            </button>
            {!pulse && fx.sh_insight && /stock/.test(fx.sh_insight) ? <span className={up ? 'sh-up' : 'sh-down'}>{fx.sh_insight.split(' · ').filter(x => /stock/.test(x)).join(' · ')}</span> : null}
            {ageH > 24 ? <span className="sh-stale">as of {new Date(fx.sh_checked_at).toLocaleDateString('en-GB')}</span> : null}
          </div>
        );
      })() : null}

      {/* Closed-game P&L (only present once the game has been closed with costs) */}
      {fx.pnl ? (
        <div className={`fc-pnl ${fx.pnl.net_profit >= 0 ? 'pos' : 'neg'}`} title={fx.pnl.game_name}>
          <span className="fc-pnl-main">
            {fx.pnl.net_profit >= 0 ? '📈' : '📉'} {eur(fx.pnl.net_profit, true)}
          </span>
          <span className="fc-pnl-sub">
            Revenue {eur(fx.pnl.revenue)} · Cost {eur(fx.pnl.cost)}
            {fx.pnl.margin_percent != null ? ` · ${fx.pnl.margin_percent}%` : ''}
            {fx.pnl.tickets_sold != null ? ` · ${fx.pnl.tickets_sold} tickets` : ''}
          </span>
        </div>
      ) : null}

      {/* Foot: ticket status + actions */}
      <div className="fc-foot">
        <div className="fc-tickets">
          <span className={`badge ${TICKET_BADGE[fx.tickets_status] || 'badge-gray'}`}>
            🎟️ {TICKET_LABEL[fx.tickets_status] || '—'}
          </span>
          {fx.tickets_onsale_local && <span className="fc-ticket-date">· {fx.tickets_onsale_local}</span>}
          {fx.manually_overridden ? <span className="fc-edited">edited</span> : null}
        </div>

        <div className="fc-actions">
          <button className="btn btn-ghost btn-sm" onClick={() => openCalendar('match')} title="Add match reminder to calendar" disabled={!fx.kickoff_utc}>📅 Match</button>
          {fx.tickets_onsale_at && (
            <button className="btn btn-ghost btn-sm" onClick={() => openCalendar('tickets')} title="Add ticket purchase reminder to calendar">🎟️ Tickets</button>
          )}
          <button className="btn btn-ghost btn-sm" onClick={() => openFixture(fx.id)} title="Price history, trend and Intelligence">📊 Market</button>
          <button className="btn btn-ghost btn-sm" onClick={() => onEdit(fx)} title="Edit fixture">✎ Edit</button>
        </div>
      </div>
    </div>
  );
}
