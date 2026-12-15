import { money } from '../../lib/currency';
import { pctText, pctClass, timeAgo, ACTION_LABEL, isWatch } from '../../lib/market';
import AlertBadge from './AlertBadge';
import MyPosition from './MyPosition';
import { useMarket } from '../../context/MarketContext';

const LEVEL_LABEL = { red: 'Red', orange: 'Orange', yellow: 'Yellow' };

function Section({ title, right, children }) {
  return (
    <section className="ip-section">
      <div className="ip-section-head"><h3>{title}</h3>{right}</div>
      {children}
    </section>
  );
}

/** Right-hand panel, on every page: radar status, alert levels, latest alerts, movers. */
export default function IntelPanel() {
  const { overview: o, overviewError, loadOverview, panelOpen, togglePanel, openFixture } = useMarket();
  if (!panelOpen) return null;

  const intel = o?.intel;
  const open = (fixtureId, fallbackUrl) => {
    if (fixtureId != null) openFixture(fixtureId);
    else if (fallbackUrl) window.open(fallbackUrl, '_blank', 'noopener');
  };

  return (
    <>
      <div className="ip-overlay" onClick={() => togglePanel(false)} />
      <aside className="intel-panel" aria-label="Market intelligence">
        <header className="ip-head">
          <div>
            <div className="ip-title">📡 Market Intelligence</div>
            <div className="ip-status">
              {overviewError && o ? <><span className="mk-dot bad" /> Refresh failed ({overviewError}) · showing data from {timeAgo(intel.checked_at)}</>
                : !o ? (overviewError ? <><span className="mk-dot bad" /> Dashboard API: {overviewError}</> : 'Loading…')
                : !intel.configured ? <><span className="mk-dot bad" /> Not connected yet (GY_INTEL_TOKEN missing)</>
                : intel.ok ? <><span className="mk-dot ok" /> Radar live · {timeAgo(intel.checked_at)}</>
                : <><span className="mk-dot bad" /> Radar unknown · {intel.error}</>}
            </div>
          </div>
          <div className="ip-head-actions">
            <button className="btn btn-ghost btn-sm" onClick={loadOverview} title="Refresh" aria-label="Refresh">↻</button>
            <button className="btn btn-ghost btn-sm" onClick={() => togglePanel(false)} title="Hide panel" aria-label="Hide panel">✕</button>
          </div>
        </header>

        {intel && (
          <a className="ip-open" href={`${intel.url}/`} target="_blank" rel="noopener noreferrer">
            Open GameYield Intelligence ↗
          </a>
        )}

        {o?.levels ? (
          <div className="ip-levels">
            {['red', 'orange', 'yellow'].map(l => (
              <div key={l} className={`ip-level ip-level-${l}`}>
                <strong>{o.levels.alertCounts[l]}</strong><span>{LEVEL_LABEL[l]}</span>
              </div>
            ))}
            <div className="ip-level"><strong>{o.levels.totalActive}</strong><span>Tracked</span></div>
          </div>
        ) : null}

        <Section title="Latest alerts">
          {!o ? null : o.alerts == null ? <div className="mk-unknown">Unknown · {o.alerts_error}</div>
            : o.alerts.length === 0 ? <p className="muted">No alerts sent recently.</p>
            : (
              <ul className="ip-list">
                {o.alerts.slice(0, 12).map(a => (
                  <li key={a.id}>
                    <button className={`ip-row${isWatch(a.pct) ? ' is-watch' : ''}`} onClick={() => open(a.fixture_id, `${intel.url}/game.html?id=${encodeURIComponent(a.game_id)}`)}>
                      <span className="ip-row-top">
                        <AlertBadge type={a.type} pct={a.pct} signals={a.signals} />
                        <span className="muted">{timeAgo(a.at)}</span>
                      </span>
                      <span className="ip-row-name">{a.game_name}</span>
                      <span className="ip-row-sub">
                        {a.price != null ? money(a.price, { digits: 0 }) : ''}
                        {a.prev_price != null && a.price != null ? <span className="muted"> (was {money(a.prev_price, { digits: 0 })})</span> : null}
                        {a.pct != null ? <span className={pctClass(a.pct, 1)}> {pctText(a.pct)}</span> : null}
                        {a.rules?.length ? <span className="muted"> · {a.rules.join(', ')}</span> : a.rule ? <span className="muted"> · {a.rule}</span> : null}
                      </span>
                      <MyPosition mine={a.mine} rule={a.rule} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
        </Section>

        <Section title="Biggest StubHub moves" right={<span className="muted ip-hint">vs ~7 days ago</span>}>
          {!o ? null : o.movers.length === 0 ? <p className="muted">No move measured yet.</p> : (
            <ul className="ip-list">
              {o.movers.map(m => (
                <li key={m.id}>
                  <button className={`ip-row${isWatch(m.sh_change_pct) ? ' is-watch' : ''}`} onClick={() => open(m.id)}>
                    <span className="ip-row-top">
                      <span className="ip-row-name">{m.home_team} vs {m.away_team}</span>
                      <span className={`ip-pct ${pctClass(m.sh_change_pct)}`}>{isWatch(m.sh_change_pct) ? '👁 ' : ''}{pctText(m.sh_change_pct)}</span>
                    </span>
                    <span className="ip-row-sub muted">
                      {(m.kickoff_local || '').split(',').slice(0, 2).join(',')} · from {money(m.sh_min_price, { digits: 0 })} · {m.sh_tickets} listed
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Section>

        {o?.tracked?.length ? (
          <Section title="Radar-tracked games">
            <ul className="ip-list">
              {o.tracked.map(g => (
                <li key={g.gameId}>
                  <button className="ip-row" onClick={() => open(g.fixture_id, `${intel.url}/game.html?id=${encodeURIComponent(g.gameId)}`)}>
                    <span className="ip-row-top">
                      <span className="ip-row-name"><span className={`ip-lvl-dot ip-level-${g.alertLevel}`} />{g.gameName}</span>
                      <span className="muted">{ACTION_LABEL[g.recommendedAction] || g.recommendedAction}</span>
                    </span>
                    <MyPosition mine={g.mine} compact />
                    {g.fixture_id == null
                      ? <span className="ip-row-sub muted">{o.match_ok ? 'Not on the season board · opens Intelligence' : 'Board link unknown right now · opens Intelligence'}</span>
                      : null}
                  </button>
                </li>
              ))}
            </ul>
          </Section>
        ) : null}
      </aside>
    </>
  );
}
