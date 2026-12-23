import { useEffect, useRef, useState } from 'react';
import { money } from '../../lib/currency';
import { pctText, pctClass, timeAgo, ALERT_META, gapPct } from '../../lib/market';
import { DIR, daysText, signed, headline, zoneTrend, zoneNoTrend } from '../../lib/pulse';
import PulseTag from './PulseTag';
import LevelChart from './LevelChart';
import ForecastSection from './ForecastSection';
import { useMarket } from '../../context/MarketContext';
import PriceChart from './PriceChart';
import DaysTable from './DaysTable';

const eur0 = (n) => money(n, { digits: 0 });
// The radar writes some channel reasons in Hebrew; the drawer is English.
const LFT_REASON = { 'אין רצפה מ־LFT': 'no fresh LFT price (last scrape failed or is too old)' };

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
        ? <div className="mk-unknown">Unknown{ch.reason ? <> · <bdi>{LFT_REASON[ch.reason] || ch.reason}</bdi></> : ''}</div>
        : <div className="mk-channel-body">{children}{ch.status === 'aging' && ch.reason ? <div className="muted mk-chip-sub"><bdi>{ch.reason}</bdi></div> : null}</div>}
    </div>
  );
}

function IntelSection({ intel, local, gameName }) {
  if (!intel) return null;
  const shUrl = local?.url;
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
        {shUrl ? (
          <a className="btn btn-ghost btn-sm" target="_blank" rel="noopener noreferrer"
             href={`${intel.url}/manage.html?add=${encodeURIComponent(shUrl)}&name=${encodeURIComponent(gameName || '')}`}>
            Add this game to the radar ↗
          </a>
        ) : (
          <>
            <p className="muted">This game has no StubHub page linked yet, so it cannot be added automatically. Paste its StubHub URL in Intelligence.</p>
            <a className="btn btn-ghost btn-sm" href={`${intel.url}/manage.html`} target="_blank" rel="noopener noreferrer">Open Intelligence ↗</a>
          </>
        )}
      </section>
    );
  }
  const ch = intel.card?.channels || {};
  const p = intel.pulse;
  // Pairs on LFT vs pairs on StubHub. The radar's own premiumPct compares LFT pairs with LFT
  // singles, so it read "0%" while LFT was 50% dearer (Tottenham - Bournemouth, 2026-12-22).
  const shPair = ch.stubhub?.status !== 'down' ? ch.stubhub?.floorEur : null;
  const lftGap = shPair && ch.lft?.floorEur != null ? Math.round((ch.lft.floorEur / shPair - 1) * 100) : null;
  return (
    <>
      <PulseSection intel={intel} />
      <ForecastSection data={intel.forecast} error={intel.forecast_error} />

      <section className="mk-section">
        <h3>Your listings</h3>
        <MyZones intel={intel} />
      </section>

      <section className="mk-section">
        <Fold title="Cheapest prices and other markets">
          <p className="muted pl-foldnote">Single cheapest offers. One seller can move them, so the direction above doesn't use them.</p>
          {intel.card ? (
            <div className="mk-channels">
              <Channel name="StubHub" ch={ch.stubhub}>
                {ch.stubhub?.floorEur != null ? <>Cheapest pair <strong>{eur0(ch.stubhub.floorEur)}</strong></> : 'Cheapest pair unknown'}
                {local?.stats ? <div className="muted">Any quantity from {eur0(local.stats.latest.price)}, {timeAgo(local.stats.latest.at)}</div> : null}
              </Channel>
              {/* tixdata deliberately not shown: Omri dropped it (2026-12-15), its feed died 2026-09-09. */}
              <Channel name="LiveFootballTickets" ch={ch.lft}>
                {ch.lft?.floorEur != null ? <>Cheapest pair <strong>{eur0(ch.lft.floorEur)}</strong></> : 'Cheapest pair unknown'}
                {lftGap != null ? <div className="muted">{lftGap === 0 ? 'same as' : `${Math.abs(lftGap)}% ${lftGap > 0 ? 'above' : 'below'}`} StubHub's pair</div> : null}
              </Channel>
              <Channel name="WhatsApp brokers" ch={ch.whatsapp}>
                {ch.whatsapp?.wtb != null ? `24h: ${ch.whatsapp.wtb} want to buy, ${ch.whatsapp.wts ?? 0} to sell`
                  : ch.whatsapp?.signals24h != null ? `${ch.whatsapp.signals24h} signals 24h` : 'Signals unknown'}
                {ch.whatsapp?.topBidEur != null ? <> · top bid <strong>{eur0(ch.whatsapp.topBidEur)}</strong></> : null}
              </Channel>
            </div>
          ) : <div className="mk-unknown">Unknown · {intel.card_error}</div>}
        </Fold>

        <Fold title="Day by day">
          {intel.days == null ? <div className="mk-unknown">Unknown · {intel.days_error}</div> : <DaysTable data={intel.days} />}
        </Fold>

        <Fold title="Past alerts" count={intel.alerts?.length}>
          {intel.alerts == null ? <div className="mk-unknown">Unknown · {intel.alerts_error}</div>
            : intel.alerts.length === 0 ? <p className="muted">No alerts sent for this game.</p>
            : (
              <>
                <p className="muted pl-foldnote">What was sent at the time, on the cheapest ticket.{p ? <> Now: <strong>{DIR[p.state].icon} {headline(p.state, p.pct)}</strong>.</> : null}</p>
                <ul className="mk-list">
                  {intel.alerts.map(x => (
                    <li key={x.id}>
                      <span>{ALERT_META[x.type]?.label || x.type}{x.pct != null ? ` ${signed(Math.round(x.pct))}` : ''}</span>
                      <span className="mk-list-mid muted">{x.price != null ? `${x.prev_price != null ? `${eur0(x.prev_price)} → ` : ''}${eur0(x.price)}` : ''}{x.rule ? ` · ${x.rule}` : ''}</span>
                      <span className="muted">{timeAgo(x.at)}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
        </Fold>
        <a className="mk-link pl-open" href={intel.game_url} target="_blank" rel="noopener noreferrer">Full deep-dive in Intelligence ↗</a>
        {local?.url ? <a className="mk-link pl-open" href={local.url} target="_blank" rel="noopener noreferrer">Open on StubHub ↗</a> : null}
      </section>
    </>
  );
}

function Fold({ title, count, children }) {
  return <details className="pl-fold"><summary>{title}{count != null ? <span className="muted"> ({count})</span> : null}</summary>{children}</details>;
}

function Stat({ label, move, value, sub }) {
  return (
    <div className="mk-chip">
      <span className="mk-chip-label">{label}</span>
      <span className="mk-chip-val">{move ? <><span className={`pl-ink-${move.dir}`} aria-hidden="true">{DIR[move.dir].icon}</span> {signed(move.pct)}</> : value ?? '—'}</span>
      <span className="mk-chip-sub">{sub}</span>
    </div>
  );
}

/** The answer (same words as the panel), the three numbers behind it, and the path. */
function PulseSection({ intel }) {
  const [days, setDays] = useState(14);
  const p = intel.pulse;
  if (!p) return <section className="mk-section"><div className="mk-unknown">Direction unknown · {intel.pulse_error}</div></section>;
  const known = p.state !== 'unknown';
  return (
    <section className="mk-section">
      <div className="pl-hero">
        <PulseTag state={p.state} pct={p.pct} big />
        <div className="pl-hero-sub">
          {known ? <>StubHub price level went from <strong>{eur0(p.from)}</strong> to <strong>{eur0(p.to)}</strong> in {daysText(p.windowHours)}</>
            : 'Needs at least two days of scans to say where the price is going'}
        </div>
      </div>
      {!p.confirmed ? <div className="pl-note">One-scan jump. The next scan will settle it.</div> : null}
      {p.stale ? <div className="pl-note">Last scanned {timeAgo(p.at)}, so this may be out of date.</div> : null}
      <div className="mk-chips">
        <Stat label={known ? daysText(p.windowHours) : '7 days'} move={known ? { dir: p.state, pct: p.pct } : null} sub={known ? `${eur0(p.from)} → ${eur0(p.to)}` : 'not enough scans'} />
        <Stat label="24 hours" move={p.day} sub={p.day ? `${eur0(p.day.from)} → ${eur0(p.day.to)}` : 'no scan a day ago'} />
        <div className="mk-chip">
          <span className="mk-chip-label">Tickets for sale</span>
          <span className="mk-chip-val">{p.tickets != null ? p.tickets.toLocaleString('en-US') : '—'}</span>
          <span className="mk-chip-sub">{p.supply ? (p.supply.dir === 'flat' ? 'about the same' : `${Math.abs(p.supply.pct)}% ${p.supply.pct > 0 ? 'more' : 'fewer'}`) + ` in ${daysText(p.supply.hours)}` : 'change unknown'}</span>
        </div>
      </div>
      <div className="pl-range" role="group" aria-label="Chart range">
        {[[7, '7 days'], [14, '14 days'], [0, 'All']].map(([d, l]) => (
          <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)}>{l}</button>
        ))}
      </div>
      {intel.series ? <LevelChart series={intel.series} fromAt={p.fromAt} days={days} /> : <div className="mk-unknown">Chart unknown · {intel.series_error}</div>}
      <p className="muted mk-range">
        Price level = the price the cheapest 10% of all StubHub tickets are at or below. Shaded = the days compared above.
        It says what happened, not what will: in our own history the next two days went the same way only about half the time.
      </p>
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
  const tracked = !!data?.intel?.tracked;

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
            {/* A StubHub-made hot reason is a from-price move: next to the direction it is a second opinion. */}
            {fx.is_hot && fx.hot_reason && !(tracked && fx.hot_source === 'stubhub') ? <div className="mk-hot">Hot tag: {fx.hot_reason}</div> : null}

            {tracked ? null : <section className="mk-section">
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
                        Cheapest single ticket on StubHub, before fees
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
            </section>}

            <IntelSection intel={data.intel} local={local} gameName={data.fixture ? `${data.fixture.home_team} vs ${data.fixture.away_team}` : ''} />
          </div>
        )}
      </aside>
    </>
  );
}

/** Why one of my listings has no rank (gameyield-intelligence market/my-zones.ts). */
const UNSEEN = {
  new: 'new, rank after the next scan',
  hidden: 'not seen in the last scan, check that buyers can see it',
  old_scan: 'last scan is over 2 days old',
};

/** Every zone I list in: qty, my price, rank among comparable listings, the comparable floor. */
function MyZones({ intel }) {
  const mine = intel.mine;
  if (mine == null) return <div className="mk-unknown">Unknown · {intel.mine_error}</div>;
  if (!mine.zones?.length) return <p className="muted">You have no active StubHub listing for this game.</p>;
  return (
    <>
      <ul className="pl-zones">
        {mine.zones.map(z => {
          const g = gapPct(z);
          const t = zoneTrend(intel.pulse, z);
          return (
            <li key={z.zone}>
              <span className="ip-row-top">
                <strong>{z.zone}</strong>
                {t?.move ? <PulseTag state={t.move.dir} pct={t.move.pct} /> : <span className="muted">Trend: {zoneNoTrend(t)}</span>}
              </span>
              <span>
                You: {eur0(z.priceEur)} x{z.qty}
                {z.rank != null ? <> · <strong>#{z.rank}</strong> of {z.comparableCount + 1}</> : ` · ${UNSEEN[z.unseen?.[0]?.why] || 'rank unknown'}`}
                {z.rank === 1 ? ' · you are the cheapest' : g != null ? ` · cheapest ${eur0(z.floorEur)}, you are ${g}% above` : ''}
              </span>
              {z.scanPriceEur != null ? <span className="muted">You changed the price after the scan (was {eur0(z.scanPriceEur)}). The rank is at your new price, against the rivals of that scan.</span> : null}
              {(z.unseen || []).filter(u => !(z.rank == null && z.unseen.length === 1)).map((u, i) => (
                <span className="muted" key={i}>Also yours: {eur0(u.priceEur)} x{u.qty}, {UNSEEN[u.why] || UNSEEN.hidden}</span>
              ))}
              {t?.move ? <span className="muted">10 cheapest rivals: {eur0(t.move.from)} → {eur0(t.move.to)} in {daysText(t.move.hours)}</span> : null}
            </li>
          );
        })}
      </ul>
      <p className="muted mk-range">Each zone follows only the listings that compete with yours, so it can go the other way than the whole market. Your listings come from your StubHub seller account (last sync {intel.mine_synced_at ? new Date(intel.mine_synced_at).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' }) : 'unknown'}).</p>
    </>
  );
}
