import { money } from '../../lib/currency';
import { pickZone, gapPct } from '../../lib/market';

/**
 * "You: 6 listed · Shortside Lower €355 · #7 of 256 · floor €97 (+266%)".
 * mine: radar /api/market/my-position for this game. null = unknown (could not read).
 * Source: my StubHub listings (my-listings userscript) + the radar's like-for-like ranking.
 */
export default function MyPosition({ mine, rule, compact = false }) {
  if (mine === undefined) return null;
  if (mine === null) return <span className="my-pos my-pos-unknown">Your position: unknown</span>;
  if (!mine.qty) return <span className="my-pos my-pos-none">You: nothing listed</span>;
  const z = pickZone(mine, rule);
  const gap = gapPct(z);
  const others = mine.zones.length - 1;
  return (
    <span className="my-pos" title="Your active StubHub listings, ranked against comparable listings (same zone and quantity)">
      <strong>You:</strong> {mine.qty} listed
      {z ? <> · {z.zone} {money(z.priceEur, { digits: 0 })}</> : null}
      {z?.rank != null && z?.comparableCount ? <> · #{z.rank} of {z.comparableCount}</> : null}
      {z?.floorEur != null ? (
        <> · floor {money(z.floorEur, { digits: 0 })}
          {gap != null && gap !== 0 ? <span className={gap > 15 ? 'my-pos-above' : gap < 0 ? 'my-pos-below' : 'muted'}> ({gap > 0 ? '+' : ''}{gap}%)</span> : null}
        </>
      ) : z ? <span className="muted"> · no current ranking</span> : null}
      {!compact && others > 0 ? <span className="muted"> · +{others} more zone{others > 1 ? 's' : ''}</span> : null}
    </span>
  );
}
