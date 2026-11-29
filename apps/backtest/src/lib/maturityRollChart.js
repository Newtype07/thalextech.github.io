import * as d3 from 'd3';
import { createSweepColors } from './sweepColors.js';
import { buildMaturityRollSweep } from './maturityRollSweep.js';

export function drawMaturityRollChart(host, rows, configs, onSelect = () => {}, colorBy = 'sharpe') {
  host.replaceChildren();
  const { cells, maturities, rolls } = buildMaturityRollSweep(rows, configs);
  const svg = d3.select(host).append('svg').attr('viewBox', '0 0 1200 560')
    .attr('font-family', '"Helvetica Neue", Helvetica, Arial, sans-serif')
    .attr('role', 'img').attr('aria-label', 'Maturity by roll frequency. Sectors: maturity, shorter left to longer right. Rings: roll interval, daily inside. Colour: selected sweep metric. Select a cell to apply both settings.');
  const text = (value, x, y, color = '#858c97', size = 12, anchor = 'middle') => svg.append('text')
    .attr('x', x).attr('y', y).attr('fill', color).attr('font-size', size).attr('text-anchor', anchor).text(value);
  if (!cells.length) { text('No maturity × roll settings available', 600, 400); return; }
  const cx = 600, cy = 520, inner = 100, outer = 390;
  const band = (outer - inner) / rolls.length, sector = Math.PI / maturities.length;
  const colors = createSweepColors(rows, colorBy);
  const best = cells.filter(cell => cell.status === 'ready' && Number.isFinite(colors.value(cell))).reduce((winner, cell) => !winner || (colorBy === 'volatility' ? colors.value(cell) < colors.value(winner) : colors.value(cell) > colors.value(winner)) ? cell : winner, null);
  const plot = svg.append('g').attr('transform', `translate(${cx},${cy})`);
  const arc = d3.arc();
  const geometry = cell => ({ startAngle: -Math.PI / 2 + cell.sectorIndex * sector,
    endAngle: -Math.PI / 2 + (cell.sectorIndex + 1) * sector,
    innerRadius: inner + cell.ringIndex * band, outerRadius: inner + (cell.ringIndex + 1) * band });
  const centerSetting = text('', cx, cy - 28, '#f0f1f3', 16);
  const centerCaption = text('', cx, cy - 10, '#989faa', 11);
  const selection = plot.append('path').attr('fill', 'none').attr('stroke', '#f0f1f3').attr('stroke-width', 1.7).attr('pointer-events', 'none');
  function inspect(cell) {
    const selected = cell ?? best;
    centerSetting.text(selected ? `${selected.maturity.label} · ${selected.rollDays}D roll` : 'No results');
    centerCaption.text(selected ? selected.status === 'ready'
      ? `${colors.label} ${colors.format(selected)}`
      : ({ invalid: 'Invalid pair', pending: 'Pending', unavailable: 'Unavailable' })[selected.status]
      : '');
    selection.attr('d', selected ? arc(geometry(selected)) : null);
    selection.raise();
  }
  cells.forEach(cell => {
    const ready = cell.status === 'ready';
    const group = plot.append('g').attr('data-cell', `${cell.ringIndex}-${cell.sectorIndex}`)
      .attr('role', 'button').attr('tabindex', cell.status === 'invalid' ? -1 : 0).attr('aria-disabled', !ready)
      .attr('aria-label', `${cell.maturity.label}, roll ${cell.rollDays} days: ${ready ? `${colors.label} ${colors.format(cell)}. Apply both settings.` : cell.status}`)
      .style('cursor', ready ? 'pointer' : 'default').on('pointermove focus', () => inspect(cell))
      .on('click', () => { if (ready) onSelect(cell); })
      .on('keydown', event => {
        if (['Enter', ' '].includes(event.key)) { event.preventDefault(); if (ready) onSelect(cell); }
        const offsets = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [1, 0], ArrowDown: [-1, 0] };
        if (offsets[event.key]) {
          event.preventDefault();
          const [dr, ds] = offsets[event.key];
          let r = cell.ringIndex + dr, s = cell.sectorIndex + ds;
          while (r >= 0 && r < rolls.length && s >= 0 && s < maturities.length) {
            if (cells.find(item => item.ringIndex === r && item.sectorIndex === s)?.status !== 'invalid') {
              plot.select(`[data-cell="${r}-${s}"]`).node()?.focus(); break;
            }
            r += dr; s += ds;
          }
        }
      });
    group.append('path').attr('d', arc(geometry(cell))).attr('fill', ready ? colors.color(cell) : cell.status === 'invalid' ? '#101216' : '#22262d')
      .attr('stroke', '#090b0e').attr('stroke-width', 1.3);

  });
  maturities.forEach((maturity, index) => {
    const angle = -Math.PI / 2 + (index + .5) * sector;
    text(maturity.label, cx + Math.sin(angle) * (outer + 26), cy - Math.cos(angle) * (outer + 26), '#b8bdc6', 12);
  });
  rolls.forEach((days, index) => text(`${days}D`, cx - inner - (index + .5) * band, cy + 20, '#858c97', 10));
  text('Roll', cx - outer - 20, cy + 20, '#707782', 9, 'end');
  inspect(null);
  svg.on('pointerleave', () => inspect(null)).on('focusout', event => { if (!host.contains(event.relatedTarget)) inspect(null); });
}
