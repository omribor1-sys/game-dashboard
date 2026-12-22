/** Last week of the price level as steps (a price holds until the next scan). Decorative: the row says it in words. */
export default function PulseSpark({ points, state, width = 72, height = 24 }) {
  if (!points || points.length < 2) return null;
  const xs = points.map(p => Date.parse(p[0])), ys = points.map(p => p[1]);
  const x0 = xs[0], x1 = xs[xs.length - 1];
  // At least a 10% tall scale: a 1% wobble must not look like a cliff.
  const mid = (Math.min(...ys) + Math.max(...ys)) / 2;
  const span = Math.max(Math.max(...ys) - Math.min(...ys), mid * 0.1);
  const X = (x) => 3 + ((x - x0) / (x1 - x0 || 1)) * (width - 8);
  const Y = (y) => height / 2 - ((y - mid) / span) * (height - 8);
  let d = `M${X(xs[0]).toFixed(1)} ${Y(ys[0]).toFixed(1)}`;
  for (let i = 1; i < xs.length; i++) d += `H${X(xs[i]).toFixed(1)}V${Y(ys[i]).toFixed(1)}`;
  return (
    <svg className={`pl-spark pl-${state}`} width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <path d={d} fill="none" strokeWidth="1.5" strokeLinejoin="round" />
      <circle cx={X(x1)} cy={Y(ys[ys.length - 1])} r="2.5" />
    </svg>
  );
}
