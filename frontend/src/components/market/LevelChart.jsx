import {
  Chart as ChartJS, LinearScale, PointElement, LineElement, Tooltip, Filler,
} from 'chart.js';
import { Line } from 'react-chartjs-2';
import { convert, sym } from '../../lib/currency';

ChartJS.register(LinearScale, PointElement, LineElement, Tooltip, Filler);

const cash = (v) => `${sym()}${Math.round(v).toLocaleString('en-US')}`;   // values are already converted
const DAY = 864e5;
const LINE = '#334155';   // neutral ink: direction is said in words, the line only shows the path
const tick = (ms) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Europe/London' });
const full = (ms) => new Date(ms).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' });

/** Vertical hairline at the hovered scan. */
const crosshair = {
  id: 'crosshair',
  afterDatasetsDraw(chart) {
    const a = chart.tooltip?.getActiveElements?.()[0];
    if (!a) return;
    const { ctx, chartArea: { top, bottom } } = chart;
    ctx.save(); ctx.strokeStyle = '#cbd5e1'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(a.element.x, top); ctx.lineTo(a.element.x, bottom); ctx.stroke(); ctx.restore();
  },
};

/**
 * series: [[iso, p10, tickets]] from the radar, every complete StubHub scan.
 * Steps, not slopes: the price held between two scans. The shaded part is the 7-day window
 * the headline compares, so the picture and the words show the same thing.
 */
export default function LevelChart({ series, fromAt, days, height = 200 }) {
  const all = (series || []).map(([t, p, n]) => ({ x: Date.parse(t), y: convert(p), n }));
  if (all.length < 2) return <div className="mk-chart-empty">Not enough scans for a chart yet.</div>;
  const last = all[all.length - 1];
  const shown = days ? all.filter(p => p.x >= last.x - days * DAY) : all;
  const pts = shown.length > 1 ? shown : all;
  const since = fromAt ? Date.parse(fromAt) : Infinity;
  const ys = pts.map(p => p.y), lo = Math.min(...ys), hi = Math.max(...ys);
  const pad = Math.max((hi - lo) * 0.15, hi * 0.04);

  const data = { datasets: [
    { data: pts, stepped: 'before', clip: 8, borderColor: LINE, borderWidth: 2, fill: false,
      pointRadius: (c) => (c.dataIndex === pts.length - 1 ? 4 : 0), pointHoverRadius: 5,
      pointBackgroundColor: LINE, pointBorderColor: '#fff', pointBorderWidth: 2 },
    { data: pts.filter(p => p.x >= since), stepped: 'before', borderWidth: 0, pointRadius: 0, pointHoverRadius: 0,
      fill: 'start', backgroundColor: 'rgba(51,65,85,0.10)' },
  ] };
  const options = {
    responsive: true, maintainAspectRatio: false, animation: false, layout: { padding: { right: 8 } },
    interaction: { mode: 'nearest', axis: 'x', intersect: false },
    plugins: {
      legend: { display: false },
      tooltip: {
        filter: (i) => i.datasetIndex === 0, displayColors: false,
        callbacks: {
          title: (i) => (i[0] ? cash(i[0].parsed.y) : ''),
          label: (c) => full(c.parsed.x),
          afterLabel: (c) => (c.raw.n != null ? `${c.raw.n.toLocaleString('en-US')} tickets for sale` : ''),
        },
      },
    },
    scales: {
      x: { type: 'linear', min: pts[0].x, max: last.x, ticks: { callback: tick, maxTicksLimit: 6, font: { size: 11 } }, grid: { display: false } },
      y: { suggestedMin: lo - pad, suggestedMax: hi + pad, ticks: { callback: cash, maxTicksLimit: 5, font: { size: 11 } }, grid: { color: '#eef2f7' }, border: { display: false } },
    },
  };
  return (
    <div className="mk-chart" style={{ height }}>
      <Line data={data} options={options} plugins={[crosshair]} role="img"
            aria-label={`StubHub price level from ${tick(pts[0].x)} to ${tick(last.x)}, now ${cash(last.y)}`} />
    </div>
  );
}
