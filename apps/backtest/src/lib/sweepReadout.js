import { format } from 'd3';
import { formatPnlUsd } from './formatPnlUsd.js';

const formatSharpe = format('.2f');
const readoutLines = [
  { y: -20, size: 25, color: '#f0f1f3' },
  { y: 2, size: 17, color: '#a3a9b3' },
  { y: 22, size: 17, color: '#a3a9b3' },
];

export function sweepPerformance(row, { compact = true } = {}) {
  const pnl = formatPnlUsd(row?.pnl, { compact });
  const sharpe = Number.isFinite(row?.sharpe) ? formatSharpe(row.sharpe) : '—';
  return [`Total ${pnl}`, `Sharpe ${sharpe}`];
}

export function sizeSweepReadout(group, scale) {
  readoutLines.forEach(({ y, size }, index) => {
    const line = group.children[index];
    line.setAttribute('y', y * scale);
    line.setAttribute('font-size', size * scale);
  });
}

export function appendSweepReadout(parent, { x = 0, y = 0, anchor = 'middle' } = {}) {
  const group = parent.append('g').attr('class', 'sweepReadout')
    .attr('transform', `translate(${x},${y})`)
    .attr('text-anchor', anchor)
    .attr('pointer-events', 'none');
  const [setting, total, sharpe] = readoutLines.map(({ y, size, color }) =>
    group.append('text').attr('y', y).attr('font-size', size).attr('fill', color));
  return (label, row) => {
    const [totalLabel, sharpeLabel] = sweepPerformance(row);
    setting.text(label);
    total.text(totalLabel);
    sharpe.text(sharpeLabel);
  };
}
