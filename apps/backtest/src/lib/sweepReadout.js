import { format } from 'd3';
import { formatPnlUsd } from './formatPnlUsd.js';

const formatSharpe = format('.2f');

export function sweepPerformance(row, { compact = true } = {}) {
  const pnl = formatPnlUsd(row?.pnl, { compact });
  const sharpe = Number.isFinite(row?.sharpe) ? formatSharpe(row.sharpe) : '—';
  return [`Total ${pnl}`, `Sharpe ${sharpe}`];
}

export function appendSweepReadout(parent, { x = 0, y = 0, size = 20, settingSize = '1.3em' } = {}) {
  const group = parent.append('g').attr('class', 'sweepReadout')
    .attr('transform', `translate(${x},${y})`)
    .attr('font-size', size)
    .attr('text-anchor', 'middle')
    .attr('pointer-events', 'none');
  const setting = group.append('text').attr('y', -20).attr('font-size', settingSize).attr('fill', '#f0f1f3');
  const total = group.append('text').attr('y', 2).attr('font-size', '.9em').attr('fill', '#a3a9b3');
  const sharpe = group.append('text').attr('y', 22).attr('font-size', '.9em').attr('fill', '#a3a9b3');
  return (label, row) => {
    const [totalLabel, sharpeLabel] = sweepPerformance(row);
    setting.text(label);
    total.text(totalLabel);
    sharpe.text(sharpeLabel);
  };
}
