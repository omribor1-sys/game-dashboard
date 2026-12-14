import { useEffect, useRef, useState } from 'react';
import { money } from '../../lib/currency';
import { pctText, pctClass, timeAgo, ALERT_LABEL, ACTION_LABEL } from '../../lib/market';
import { useMarket } from '../../context/MarketContext';
import PriceChart from './PriceChart';

const eur0 = (n) => money(n, { digits: 0 });

function ChangeChip({ label, change }) {
  const p = change ? change.pct : null;
  const title = change
    ? `${eur0(change.from)} → ${eur0(change.to)} since ${new Date(change.since).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`
      + (change.stock_pct != null ? ` · tickets listed ${change.stock_pct > 0 ? '+' : ''}${change.stock_pct}%` : '')
    : 'No reading that old yet';
  return (
    <div className={`mk-chip ${pctClass(p)}`} title={title}>
      <span className="mk-chip-label">{label}</span>
      <span className="mk-chip-val">{pctText(p)}</span>
      {change && change.stock_pct != null ? (
        <span className="mk-chip-sub">stock {change.stock_pct > 0 ? '+' : ''}{change.stock_pct}%</span>
      ) : null}
    </div>
  );
}

const STATUS_DOT = { fresh: 'ok', aging: 'warn', down: 'bad' };

function Channel({ name, ch, children }) {
  if (!ch) return null;
  return (
    <div className="mk-channel">
      <div className="mk-channel-head">
        <span className={`mk-dot ${STATUS_DOT[ch.status] || 'bad'}`} />
        <strong>{name}</strong>
        <span className="muted">{ch.ageMin != null ? `${ch.ageMin < 120 ? `${ch.ageMin}m` : `${Math.round(ch.ageMin / 60)}h`} old` : ''}</span>
      </div>
      {ch.status === 'down'
        ? <div className="mk-unknown">Unknown{ch.reason ? ` · ${ch.reason}` : ''}</div>
        : <div className="mk-channel-body">{children}</div>}
    </div>
  );
}

function IntelSection({ intel }) {
  if (!intel) return null;
  if (!intel.ok) {
    return (
      <section className="mk-section">
        <h3>Intelligence</h3>
        <div className="mk-unknown">Unknown · {intel.error}</div>
      </section>
    );
  }
  if (!intel.tracked) {
    return (
      <section className="mk-section">
        <h3>Intelligence</h3>
        <p className="muted">The radar is not tracking this game, so there are no zone prices, WhatsApp signals or alerts for it.</p>
        <a className="btn btn-ghost btn-sm" href={`${intel.url}/manage.html`} target="_blank" rel="noopener noreferrer">Add it in Intelligence ↗</a>
      </section>
    );
  }
  const card = intel.card;
  const reco = card?.reco;
  const ch = card?.channels || {};
  return (
    <section className="mk-section">
      <div className="mk-section-head">
        <h3>Intelligence</h3>
        <a className="mk-link" href={intel.game_url} target="_blank" rel="noopener noreferrer">Full deep-dive ↗</a>
      </div>

      {card ? (
        <>
          <div className={`mk-reco mk-reco-${reco?.action || 'none'}`}>
            <div className="mk-reco-action">{ACTION_LABEL[reco?.action] || 'No call'}</div>
            {reco?.why?.length ? <ul>{reco.why.map((w, i) => <li key={i}>{w}</li>)}</ul> : null}
            {reco?.caveat ? <div className="mk-reco-caveat">{reco.caveat}</div> : null}
            {reco?.basis === 'none' ? <div className="mk-reco-caveat">No fresh StubHub floor, so no recommendation.</div> : null}
          </div>
          <div className="mk-channels">
            <Channel name="StubHub" ch={ch.stubhub}>
              {ch.stubhub?.floorEur != null ? <>Floor <strong>{eur0(ch.stubhub.floorEur)}</strong></> : 'Floor unknown'}
              {ch.stubhub?.listings != null ? ` · ${ch.stubhub.listings} listed` : ''}
              {ch.stubhub?.changePct6h != null ? <span className={pctClass(ch.stubhub.changePct6h, 5)}> · {pctText(ch.stubhub.changePct6h)} 6h</span> : null}
            </Channel>
            <Channel name="tixdata" ch={ch.tixdata}>
              {ch.tixdata?.avgSaleEur != null ? <>Avg sale <strong>{eur0(ch.tixdata.avgSaleEur)}</strong></> : 'Avg sale unknown'}
              {ch.tixdata?.sales24h != null ? ` · ${ch.tixdata.sales24h} sold 24h` : ''}
              {ch.tixdata?.availableTickets != null ? ` · ${ch.tixdata.availableTickets} available` : ''}
            </Channel>
            <Channel name="LiveFootballTickets" ch={ch.lft}>
              {ch.lft?.floorEur != null ? <>Floor <strong>{eur0(ch.lft.floorEur)}</strong></> : 'Floor unknown'}
              {ch.lft?.premiumPct != null ? ` · ${ch.lft.premiumPct > 0 ? '+' : ''}${ch.lft.premiumPct}% vs StubHub` : ''}
            </Channel>
            <Channel name="WhatsApp brokers" ch={ch.whatsapp}>
              {ch.whatsapp?.signals24h != null ? `${ch.whatsapp.signals24h} signals 24h` : 'Signals unknown'}
              {ch.whatsapp?.wtb != null ? ` · ${ch.whatsapp.wtb} buy / ${ch.whatsapp.wts ?? 0} sell` : ''}
              {ch.whatsapp?.topBidEur != null ? <> · top bid <strong>{eur0(ch.whatsapp.topBidEur)}</strong></> : null}
            </Channel>
          </div>
        </>
      ) : <div className="mk-unknown">Market card unknown · {intel.card_error}</div>}

      <h4>Alerts for this game</h4>
      {intel.alerts == null ? <div className="mk-unknown">Unknown · {intel.alerts_error}</div>
        : intel.alerts.length === 0 ? <p className="muted">No alerts sent for this game.</p>
        : (
          <ul className="mk-list">
            {intel.alerts.map(a => (
              <li key={a.id}>
                <span>{ALERT_LABEL[a.type] || a.type}</span>
                <span className="mk-list-mid">{a.price != null ? eur0(a.price) : ''}{a.pct != null ? <span className={pctClass(a.pct, 1)}> {pctText(a.pct)}</span> : null}{a.rule ? <span className="muted"> · {a.rule}</span> : null}</span>
                <span className="muted">{timeAgo(a.at)}</span>
              </li>
            ))}
          </ul>
        )}

    </section>
  );
}

export default function MarketDrawer() {
  const { fixtureId, closeFixture } = useMarket();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const closeRef = useRef(null);

  // Data: refetch only when the game changes.
  useEffect(() => {
    if (fixtureId == null) return undefined;
    let live = true;
    setData(null); setError(null);
    fetch(`/api/intel/fixture/${fixtureId}`, { credentials: 'include' })
      .then(async r => {
        if (r.ok) return r.json();
        let msg = `HTTP ${r.status}`;
        try { const b = await r.json(); if (b && b.error) msg = b.error; } catch (_) { /* HTML error page */ }
        throw new Error(msg);
      })
      .then(d => { if (live) setData(d); })
      .catch(e => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [fixtureId]);

  // Keyboard + focus: Escape closes; focus goes to ✕ on open and back to the opener on close.
  useEffect(() => {
    if (fixtureId == null) return undefined;
    const opener = document.activeElement;
    const onKey = (e) => { if (e.key === 'Escape') closeFixture(); };
    document.addEventListener('keydown', onKey);
    closeRef.current?.focus();
    return () => {
      document.removeEventListener('keydown', onKey);
      if (opener && typeof opener.focus === 'function' && document.contains(opener)) opener.focus();
    };
  }, [fixtureId, closeFixture]);

  if (fixtureId == null) return null;
  const fx = data?.fixture;
  const local = data?.local;
  const st = local?.stats;

  return (
    <>
      <div className="mk-overlay" onClick={closeFixture} />
      <aside className="mk-drawer" role="dialog" aria-modal="true" aria-label="Game market">
        <header className="mk-drawer-head">
          <div>
            <div className="mk-title">{fx ? `${fx.home_team} vs ${fx.away_team}` : 'Loading…'}</div>
            {fx ? <div className="muted">{fx.kickoff_local} · {fx.competition_code}</div> : null}
          </div>
          <button ref={closeRef} className="btn btn-ghost btn-sm" onClick={closeFixture} aria-label="Close">✕</button>
        </header>

        {error ? <div className="error-box">{error}</div> : !data ? <div className="loading">Loading…</div> : (
          <div className="mk-drawer-body">
            {fx.is_hot && fx.hot_reason ? <div className="mk-hot">{fx.hot_reason}</div> : null}

            <section className="mk-section">
              {!local.has_stubhub ? (
                <p className="muted">No StubHub event is matched to this fixture yet, so there is no price history. Matching runs every 6 hours for English clubs' games.</p>
              ) : !st ? (
                <p className="muted">Matched to StubHub, but no price has been logged yet.</p>
              ) : (
                <>
                  <div className="mk-price-row">
                    <div>
                      <div className="mk-price">{eur0(st.latest.price)}</div>
                      <div className="muted">
                        StubHub from-price, before fees
                        {st.latest.tickets != null ? ` · ${st.latest.tickets} tickets listed` : ''}
                        {st.stale ? <span className="mk-stale"> · as of {timeAgo(st.latest.at)}</span> : ` · ${timeAgo(st.latest.at)}`}
                      </div>
                    </div>
                    <div className={`mk-verdict mk-verdict-${st.direction}`}>{st.verdict}</div>
                  </div>
                  <div className="mk-chips">
                    <ChangeChip label="24h" change={st.change24h} />
                    <ChangeChip label="7 days" change={st.change7d} />
                    <ChangeChip label="Since tracking" change={st.changeAll} />
                  </div>
                  <PriceChart series={local.series} />
                  <div className="mk-range muted">
                    Range {eur0(st.low)} to {eur0(st.high)} over {st.readings} readings
                    {local.url ? <> · <a className="mk-link" href={local.url} target="_blank" rel="noopener noreferrer">Open on StubHub ↗</a></> : null}
                  </div>
                </>
              )}
            </section>

            <IntelSection intel={data.intel} />
          </div>
        )}
      </aside>
    </>
  );
}
