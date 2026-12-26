// Words for the one market direction (backend/utils/pulse.js). The radar decides the direction;
// nothing in the browser recomputes it.
export const DIR = {
  up:      { icon: '▲', word: 'Rising',      cls: 'up' },
  down:    { icon: '▼', word: 'Falling',     cls: 'down' },
  flat:    { icon: '▬', word: 'Stable',      cls: 'flat' },
  unknown: { icon: '?', word: 'No data yet', cls: 'unknown' },
};
export const dirOf = (d) => DIR[d] || DIR.unknown;

export const daysText = (hours) => { const d = Math.max(1, Math.round(hours / 24)); return `${d} day${d > 1 ? 's' : ''}`; };
export const signed = (pct) => (pct == null ? '' : pct === 0 ? '0%' : `${pct > 0 ? '+' : '−'}${Math.abs(pct)}%`);

/** "Falling 10%", "Stable" - the headline, the same string on every screen. */
export function headline(state, pct) {
  const d = dirOf(state);
  return state === 'up' || state === 'down' ? `${d.word} ${Math.abs(pct)}%` : d.word;
}

/** The trend row of one of his zones. The radar keeps pairs and fours in one zone apart. */
export function zoneTrend(pulse, zone) {
  const same = (pulse?.zones || []).filter(z => z.zone.toLowerCase() === String(zone.zone).toLowerCase());
  return same.find(z => z.comparator === zone.comparator) || same[0] || null;
}

/** Why a zone has no direction, in a few words. */
export function zoneNoTrend(z) {
  if (!z) return 'not measured yet';
  if (z.thin) return `only ${z.rivals} rivals, too few`;
  return 'collecting, 2+ days needed';
}

/** His zones that have a direction, biggest move first: what the panel row has room for. */
export const movingZones = (pulse) => (pulse.zones || []).filter(z => z.move)
  // Sold out of a zone since the scan: it is no longer my area.
  .filter(z => !pulse.mine?.zones || pulse.mine.zones.some(m => m.zone.toLowerCase() === z.zone.toLowerCase()))
  .sort((a, b) => Math.abs(b.move.pct) - Math.abs(a.move.pct));

export const isMine = (g) => !!(g.mine && g.mine.qty);

/** My zone with the best place, or null when none is ranked. */
export const bestRank = (mine) => (mine?.zones || []).filter(z => z.rank != null).sort((a, b) => a.rank - b.rank)[0] || null;
