import { money } from '../../lib/currency';
import { pctText, pctClass, timeAgo, ALERT_META } from '../../lib/market';
import { DIR, daysText, signed, headline, movingZones, isMine, bestRank } from '../../lib/pulse';
import PulseTag from './PulseTag';
import PulseSpark from './PulseSpark';
import { useMarket } from '../../context/MarketContext';

const eur0 = (n) => money(n, { digits: 0 });
const dayText = (iso) => new Date(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Europe/London' });
const shortName = (n) => n.split(' - ')[0].replace(/\b(FC|AFC)\b ?/g, '').replace(/ +/g, ' ').trim();

/** One game: which way, how much, his own area. Everything else is one click away. */
function GameRow({ g, onOpen, external }) {
  const zones = movingZones(g);
  // From the same rows as the drawer, so the rank is at the price I ask now.
  const best = bestRank(g.mine);
  return (
    <li>
      <button className="ip-row pl-row" onClick={onOpen}>
        <span className="ip-row-top">
          <span className="ip-row-name">{shortName(g.name)}</span>
          <PulseTag state={g.state} pct={g.pct} />
        </span>
        <span className="pl-row-body">
          <span className="ip-row-sub">
            <span className="muted">{dayText(g.kickoff)}</span>
            {g.pct != null ? <> · {eur0(g.from)} → {eur0(g.to)}{daysText(g.windowHours) !== '7 days' ? ` in ${daysText(g.windowHours)}` : ''}</> : null}
            {g.day && g.day.dir !== 'flat' ? <> · <strong className="pl-nowrap">24h {signed(g.day.pct)}</strong></> : null}
          </span>
          <PulseSpark points={g.spark} state={g.state} />
        </span>
        {zones.length ? (
          <span className="pl-mine">Your area: {zones.slice(0, 2).map((z, i) => (
            <span key={`${z.zone}${z.comparator}`}>{i ? ' · ' : ''}{z.zone} <strong className="pl-nowrap"><span className={`pl-ink-${z.move.dir}`} aria-hidden="true">{DIR[z.move.dir].icon}</span> {signed(z.move.pct)}</strong></span>
          ))}{zones.length > 2 ? ` · +${zones.length - 2} more` : ''}</span>
        ) : null}
        {isMine(g) ? (
          <span className="ip-row-sub muted">{g.mine.qty} of yours listed{best ? ` · best rank #${best.rank} of ${best.comparableCount + 1}` : ''}</span>
        ) : null}
        {!g.confirmed ? <span className="pl-note">One-scan jump, the next scan will settle it</span> : null}
        {g.stale ? <span className="pl-note">Last scanned {timeAgo(g.at)}</span> : null}
        {external ? <span className="ip-row-sub muted">Opens in Intelligence ↗</span> : null}
      </button>
    </li>
  );
}

function Games({ list, open }) {
  return <ul className="ip-list">{list.map(g => <GameRow key={g.gameId} g={g} external={g.fixture_id == null} onOpen={() => open(g)} />)}</ul>;
}

function Fold({ title, count, children }) {
  return <details className="pl-fold"><summary>{title}{count != null ? <span className="muted"> ({count})</span> : null}</summary>{children}</details>;
}

/** Right-hand panel, on every page: where every price is going, his games first. */
export default function IntelPanel() {
  const { overview: o, overviewError, loadOverview, panelOpen, togglePanel, openFixture } = useMarket();
  if (!panelOpen) return null;

  const intel = o?.intel;
  const gameUrl = (id) => `${intel.url}/game.html?id=${encodeURIComponent(id)}`;
  const open = (g) => (g.fixture_id != null ? openFixture(g.fixture_id) : window.open(gameUrl(g.gameId), '_blank', 'noopener'));

  const tracked = o?.tracked || [];
  // null = his listings could not be read: then every game counts as "his", none is hidden.
  const mineKnown = !o?.mine_error;
  const mine = mineKnown ? tracked.filter(isMine) : tracked;
  const rest = mineKnown ? tracked.filter(g => !isMine(g)) : [];
  const moving = (l) => l.filter(g => g.state === 'up' || g.state === 'down');
  const quiet = (l) => l.filter(g => g.state === 'flat' || g.state === 'unknown');
  const count = (l, d) => l.filter(g => g.state === d).length;
  const nowOf = new Map(tracked.map(g => [g.gameId, g]));

  return (
    <>
      <div className="ip-overlay" onClick={() => togglePanel(false)} />
      <aside className="intel-panel" aria-label="Market direction">
        <header className="ip-head">
          <div>
            <div className="ip-title">Where prices are going</div>
            <div className="ip-status">
              {overviewError && o ? <><span className="mk-dot bad" /> Refresh failed ({overviewError}) · showing data from {timeAgo(intel.checked_at)}</>
                : !o ? (overviewError ? <><span className="mk-dot bad" /> Dashboard API: {overviewError}</> : 'Loading…')
                : !intel.configured ? <><span className="mk-dot bad" /> Not connected yet (GY_INTEL_TOKEN missing)</>
                : intel.ok && intel.error ? <><span className="mk-dot warn" /> Radar not answering · data from {timeAgo(intel.checked_at)}</>
                : intel.ok ? <><span className="mk-dot ok" /> StubHub, last 7 days</>
                : <><span className="mk-dot bad" /> Radar unknown · {intel.error}</>}
            </div>
          </div>
          <div className="ip-head-actions">
            <button className="btn btn-ghost btn-sm" onClick={loadOverview} title="Refresh" aria-label="Refresh">↻</button>
            <button className="btn btn-ghost btn-sm" onClick={() => togglePanel(false)} title="Hide panel" aria-label="Hide panel">✕</button>
          </div>
        </header>

        {o?.tracked ? (
          <>
            <div className="pl-counts">
              {['down', 'flat', 'up'].map(d => (
                <div key={d} className={`pl-count pl-${d}`}>
                  <strong><span aria-hidden="true">{DIR[d].icon}</span> {count(mine, d)}</strong><span>{DIR[d].word}</span>
                </div>
              ))}
            </div>
            <section className="ip-section">
              <div className="ip-section-head"><h3>{mineKnown ? 'Your games' : 'All games'}</h3><span className="muted ip-hint">biggest move first</span></div>
              {!mineKnown ? <div className="mk-unknown">Your listings: unknown · {o.mine_error}</div> : null}
              {mine.length === 0 ? <p className="muted">You have no active StubHub listing right now.</p>
                : moving(mine).length ? <Games list={moving(mine)} open={open} />
                : <p className="muted">No price moved 5% or more this week.</p>}
              {quiet(mine).length ? <Fold title="Stable" count={quiet(mine).length}><Games list={quiet(mine)} open={open} /></Fold> : null}
            </section>
            {rest.length ? (
              <Fold title="Other games on the radar" count={rest.length}><Games list={rest} open={open} /></Fold>
            ) : null}
          </>
        ) : null}

        {o?.movers?.length ? (
          <Fold title="Games the radar doesn't follow" count={o.movers.length}>
            <p className="muted pl-foldnote">Cheapest single ticket vs about a week ago. One seller can move it.</p>
            <ul className="ip-list">
              {o.movers.map(m => (
                <li key={m.id}>
                  <button className="ip-row" onClick={() => openFixture(m.id)}>
                    <span className="ip-row-top">
                      <span className="ip-row-name">{shortName(`${m.home_team} vs ${m.away_team}`)}</span>
                      <span className={`ip-pct ${pctClass(m.sh_change_pct)}`}>{pctText(m.sh_change_pct)}</span>
                    </span>
                    <span className="ip-row-sub muted">{dayText(m.kickoff_utc)} · from {eur0(m.sh_min_price)} · {m.sh_tickets} listed</span>
                  </button>
                </li>
              ))}
            </ul>
          </Fold>
        ) : null}

        {o ? (
          <Fold title="Past alerts" count={o.alerts?.length}>
            {o.alerts == null ? <div className="mk-unknown">Unknown · {o.alerts_error}</div>
              : o.alerts.length === 0 ? <p className="muted">No alerts sent recently.</p> : (
                <>
                  <p className="muted pl-foldnote">What was sent at the time, on the cheapest ticket. "Now" is the direction today.</p>
                  <ul className="ip-list">
                    {o.alerts.map(a => {
                      const now = nowOf.get(a.game_id);
                      return (
                        <li key={a.id}>
                          <button className="ip-row" onClick={() => open({ fixture_id: a.fixture_id, gameId: a.game_id })}>
                            <span className="ip-row-top">
                              <span className="ip-row-name">{shortName(a.game_name)}</span>
                              <span className="muted">{timeAgo(a.at)}</span>
                            </span>
                            <span className="ip-row-sub muted">
                              Was: {(ALERT_META[a.type]?.label || a.type).toLowerCase()}
                              {a.pct != null ? ` ${signed(Math.round(a.pct))}` : ''}
                              {a.price != null ? `, ${a.prev_price != null ? `${eur0(a.prev_price)} → ` : ''}${eur0(a.price)}` : ''}
                              {a.rule ? ` (${a.rule})` : ''}
                            </span>
                            {now ? <span className="ip-row-sub">Now: <strong>{DIR[now.state].icon} {headline(now.state, now.pct)}</strong></span> : null}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
          </Fold>
        ) : null}

        {intel ? <a className="mk-link pl-open" href={`${intel.url}/`} target="_blank" rel="noopener noreferrer">Open GameYield Intelligence ↗</a> : null}
      </aside>
    </>
  );
}
