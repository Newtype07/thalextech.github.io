import * as d3 from 'd3';
import { createSweepColors } from './sweepColors.js';
import { buildHedgeBoxes } from './hedgeSweep.js';
import { formatPnlUsd } from './formatPnlUsd.js';

export function drawHedgeBoxes(host, rows, onSelect = () => {}, colorBy = 'sharpe') {
  host.replaceChildren();
  const boxes = buildHedgeBoxes(rows);
  const measured = boxes.filter(row => row.observations > 0);
  const bounds = host.getBoundingClientRect();
  const width = Math.max(320, bounds.width || 1200), height = Math.max(280, bounds.height || 650);
  const left = width < 700 ? 45 : 70, right = width - 30, top = 24, bottom = height - 45;
  const svg = d3.select(host).append('svg').attr('viewBox', `0 0 ${width} ${height}`).attr('width', '100%').attr('height', '100%')
    .attr('font-family', '"Helvetica Neue", Helvetica, Arial, sans-serif').attr('role', 'img')
    .attr('aria-label', 'Hedge frequency P&L distributions. Boxes: middle 50% of completed cycles; whiskers: fifth to 95th percentile; line: median; white dot: mean. Color: selected sweep metric. Select a frequency to apply it.');
  const text = (value, x, y, anchor = 'middle') => svg.append('text').attr('x', x).attr('y', y)
    .attr('text-anchor', anchor).attr('fill', '#858c97').attr('font-size', 11).text(value);
  if (!measured.length) { text('No completed cycles', width / 2, height / 2); return; }
  const x = d3.scaleBand().domain(boxes.map(row => row.key)).range([left, right]).padding(.4);
  const values = measured.flatMap(row => row.values);
  const lo = Math.min(0, d3.min(values)), hi = Math.max(0, d3.max(values)), pad = (hi - lo) * .06 || 1;
  const y = d3.scaleLinear().domain([lo - pad, hi + pad]).range([bottom, top]);
  const colors = createSweepColors(rows, colorBy);
  svg.append('line').attr('x1', left).attr('x2', right).attr('y1', y(0)).attr('y2', y(0))
    .attr('stroke', '#747c88').attr('stroke-opacity', .6).attr('stroke-dasharray', '2 4');
  [...new Set([0, ...y.ticks(3)])].forEach(value => text(formatPnlUsd(value, { compact: true, signed: true }), left - 12, y(value) + 4, 'end'));
  boxes.forEach((row, index) => {
    const cx = x(row.key) + x.bandwidth() / 2, boxWidth = Math.min(56, x.bandwidth());
    text(row.label, cx, bottom + 27);
    if (!row.observations) return;
    const fill = colors.color(row);
    const group = svg.append('g').attr('role', 'button').attr('tabindex', 0).attr('data-box', index)
      .attr('aria-label', `${row.label}: median ${formatPnlUsd(row.median)}, mean ${formatPnlUsd(row.meanPnl)}, Sharpe ${Number.isFinite(row.sharpe) ? row.sharpe.toFixed(2) : 'unavailable'}. Apply hedge frequency.`)
      .style('cursor', 'pointer').on('click', () => onSelect(row)).on('keydown', event => {
        if (['Enter', ' '].includes(event.key)) { event.preventDefault(); onSelect(row); }
        if (['ArrowLeft', 'ArrowRight'].includes(event.key)) {
          event.preventDefault();
          const direction = event.key === 'ArrowRight' ? 1 : -1;
          for (let step = 1; step < boxes.length; step++) {
            const next = (index + step * direction + boxes.length) % boxes.length;
            if (boxes[next].observations) { svg.select(`[data-box="${next}"]`).node()?.focus(); break; }
          }
        }
      });
    group.append('rect').attr('class', 'boxTarget').attr('x', cx - x.step() / 2).attr('y', top)
      .attr('width', x.step()).attr('height', bottom - top + 30).attr('fill', 'transparent');
    group.append('line').attr('x1', cx).attr('x2', cx).attr('y1', y(row.p05)).attr('y2', y(row.p95)).attr('stroke', fill).attr('stroke-width', 1.4);
    group.append('rect').attr('x', cx - boxWidth / 2).attr('y', y(row.q3)).attr('width', boxWidth)
      .attr('height', Math.max(0, y(row.q1) - y(row.q3))).attr('fill', fill);
    group.append('line').attr('x1', cx - boxWidth / 2).attr('x2', cx + boxWidth / 2)
      .attr('y1', y(row.median)).attr('y2', y(row.median)).attr('stroke', '#090b0e').attr('stroke-width', 1.4);
    group.append('circle').attr('cx', cx).attr('cy', y(row.meanPnl)).attr('r', 3).attr('fill', '#f0f1f3');
    row.outliers.forEach(value => group.append('circle').attr('cx', cx).attr('cy', y(value)).attr('r', 1.6).attr('fill', fill).attr('fill-opacity', .7));
    group.append('title').text(`${row.label} · P&L / completed cycle, USD\n5–95%: ${formatPnlUsd(row.p05)} to ${formatPnlUsd(row.p95)}\nMiddle 50%: ${formatPnlUsd(row.q1)} to ${formatPnlUsd(row.q3)}\nMedian ${formatPnlUsd(row.median)} · mean ${formatPnlUsd(row.meanPnl)}\nSharpe ${Number.isFinite(row.sharpe) ? row.sharpe.toFixed(2) : '—'}`);
  });
}
