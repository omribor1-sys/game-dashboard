import {
  Chart as ChartJS, LinearScale, PointElement, LineElement, Tooltip, Legend, Filler,
} from 'chart.js';
import { Line } from 'react-chartjs-2';
import { money } from '../../lib/currency';
import { tsOf } from '../../lib/market';

ChartJS.register(LinearScale, PointElement, LineElement, Tooltip, Legend, Filler);

const fmtTick = (ms) => {
  const d = new Date(ms);
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Europe/London' });
};
const fmtFull = (ms) => new Date(ms).toLocaleString('en-GB', {
  day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London',
});

/**
 * series:      [[obs_at, price, tickets]]  StubHub from-price, every 6h (dashboard's own log)
 * radarSeries: [[hour,   price, listings]] optional second line (unused until the radar's
 *              price inference is rebuilt, see routes/intel.js). Numeric time axis, no adapter.
 */
export default function PriceChart({ series = [], radarSeries = null, height = 240 }) {
  const sh = series.map(([t, p]) => ({ x: tsOf(t), y: p })).filter(p => Number.isFinite(p.x));
  const stock = series.filter(r => r[2] != null).map(([t, , n]) => ({ x: tsOf(t), y: n }));
  const radar = (radarSeries || []).map(([t, p]) => ({ x: tsOf(t), y: p })).filter(p => Number.isFinite(p.x) && p.y > 0);

  if (sh.length + radar.length < 2) {
    return <div className="mk-chart-empty">Not enough readings for a chart yet. The StubHub price is logged every 6 hours.</div>;
  }

  const datasets = [
    {
      label: 'StubHub from-price', data: sh, yAxisID: 'y',
      borderColor: '#1D9E75', backgroundColor: 'rgba(29,158,117,0.08)', fill: true,
      borderWidth: 2, pointRadius: sh.length > 40 ? 0 : 2.5, tension: 0.25,
    },
  ];
  if (radar.length) {
    datasets.push({
      label: 'Radar floor (hourly)', data: radar, yAxisID: 'y',
      borderColor: '#6366f1', borderWidth: 1.5, pointRadius: 0, tension: 0.2,
    });
  }
  if (stock.length >= 2) {
    datasets.push({
      label: 'Tickets listed', data: stock, yAxisID: 'y1',
      borderColor: '#94a3b8', borderDash: [4, 4], borderWidth: 1.5, pointRadius: 0, tension: 0.25,
    });
  }

  const options = {
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: 'nearest', axis: 'x', intersect: false },
    plugins: {
      legend: { position: 'bottom', labels: { boxWidth: 12, font: { size: 11 } } },
      tooltip: {
        callbacks: {
          title: (items) => fmtFull(items[0].parsed.x),
          label: (c) => c.dataset.yAxisID === 'y1'
            ? ` ${c.parsed.y} tickets listed`
            : ` ${c.dataset.label}: ${money(c.parsed.y, { digits: 0 })}`,
        },
      },
    },
    scales: {
      x: { type: 'linear', ticks: { callback: fmtTick, maxTicksLimit: 7, font: { size: 11 } }, grid: { display: false } },
      y: { position: 'left', ticks: { callback: v => money(v, { digits: 0 }), font: { size: 11 } }, grid: { color: '#f1f5f9' } },
      y1: { position: 'right', display: stock.length >= 2, grid: { display: false }, ticks: { font: { size: 10 }, color: '#94a3b8' } },
    },
  };

  return (
    <div className="mk-chart" style={{ height }}>
      <Line data={{ datasets }} options={options} aria-label="Price history chart" role="img" />
    </div>
  );
}
