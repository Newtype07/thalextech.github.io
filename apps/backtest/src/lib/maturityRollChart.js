import * as d3 from 'd3';
import { createSweepColors } from './sweepColors.js';
import { buildMaturityRollSweep } from './maturityRollSweep.js';

export function drawMaturityRollChart(host, rows, configs, onSelect = () => {}, colorBy = 'sharpe') {
  host.replaceChildren();
  const { cells, maturities, rolls } = buildMaturityRollSweep(rows, configs);
  const svg = d3.select(host).append('svg').attr('viewBox', '0 176 800 435')
    .attr('font-family', '"Helvetica Neue", Helvetica, Arial, sans-serif')
    .attr('role', 'img').attr('aria-label', 'Maturity by roll frequency. Sectors: maturity, shorter left to longer right. Rings: roll interval, daily inside. Colour: selected sweep metric. Select a cell to apply both settings.');
  const text = (value, x, y, color = '#858c97', size = 18, anchor = 'middle') => svg.append('text')
    .attr('x', x).attr('y', y).attr('fill', color).attr('font-size', size).attr('text-anchor', anchor).text(value);
  if (!cells.length) { text('No maturity × roll settings available', 400, 393); return; }
  const cx = 400, cy = 565, inner = 100, outer = 340;
  const band = (outer - inner) / rolls.length, sector = Math.PI / maturities.length;
  const colors = createSweepColors(rows, colorBy);
  const best = cells.filter(cell => cell.status === 'ready' && Number.isFinite(colors.value(cell))).reduce((winner, cell) => !winner || (colorBy === 'volatility' ? colors.value(cell) < colors.value(winner) : colors.value(cell) > colors.value(winner)) ? cell : winner, null);
  const plot = svg.append('g').attr('transform', `translate(${cx},${cy})`);
  const arc = d3.arc();
  const geometry = cell => ({ startAngle: -Math.PI / 2 + cell.sectorIndex * sector,
    endAngle: -Math.PI / 2 + (cell.sectorIndex + 1) * sector,
    innerRadius: inner + cell.ringIndex * band, outerRadius: inner + (cell.ringIndex + 1) * band });
  const centerSetting = text('', cx, cy - 32, '#f0f1f3', 34);
  const centerCaption = text('', cx, cy - 9, '#a3a9b3', 17);
  const selection = plot.append('path').attr('fill', '#ffffff').attr('fill-opacity', .08).attr('pointer-events', 'none');
  function inspect(cell) {
    const selected = cell ?? best;
    centerSetting.text(selected ? selected.maturity.label : 'No results');
    centerCaption.text(selected ? selected.status === 'ready'
      ? `${selected.rollDays}D roll · ${colors.label} ${colors.format(selected)}`
      : ({ invalid: 'Invalid pair', pending: 'Pending', unavailable: 'Unavailable' })[selected.status]
      : '');
    selection.attr('d', cell?.status === 'ready' ? arc(geometry(cell)) : null);
    selection.raise();
  }
  cells.forEach(cell => {
    const ready = cell.status === 'ready';
    const group = plot.append('g').attr('data-cell', `${cell.ringIndex}-${cell.sectorIndex}`)
      .attr('role', 'button').attr('tabindex', cell.status === 'invalid' ? -1 : 0).attr('aria-disabled', !ready)
      .attr('aria-label', `${cell.maturity.label}, roll ${cell.rollDays} days: ${ready ? `${colors.label} ${colors.format(cell)}. Apply both settings.` : cell.status}`)
      .style('cursor', ready ? 'pointer' : 'default').on('pointermove focus', () => inspect(cell))
      .on('pointerleave blur', () => inspect(null))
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
    text(maturity.label, cx + Math.sin(angle) * (outer + 26), cy - Math.cos(angle) * (outer + 26), '#a3a9b3', 20);
  });
  rolls.forEach((days, index) => {
    const labelY = cy + 20 + (index % 2) * 20;
    text(`${days}D`, cx - inner - (index + .5) * band, labelY, '#a3a9b3', 17);
  });
  text('Roll', cx - outer - 20, cy + 23, '#858c97', 17, 'end');
  inspect(null);
  svg.on('pointerleave', () => inspect(null)).on('focusout', event => { if (!host.contains(event.relatedTarget)) inspect(null); });
}
