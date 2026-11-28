import * as d3 from 'd3';
import { buildMaturityRollSweep } from './maturityRollSweep.js';

export function drawMaturityRollChart(host, rows, configs, onSelect = () => {}) {
  host.replaceChildren();
  const { cells, maturities, rolls, best } = buildMaturityRollSweep(rows, configs);
  const svg = d3.select(host).append('svg').attr('viewBox', '0 0 1200 700')
    .attr('font-family', '"Helvetica Neue", Helvetica, Arial, sans-serif')
    .attr('role', 'img').attr('aria-label', 'Maturity by roll frequency. Sectors: maturity, shorter left to longer right. Rings: roll interval, daily inside. Colour: Sharpe ratio, blue positive, red negative. Select a cell to apply both settings.');
  const text = (value, x, y, color = '#858c97', size = 12, anchor = 'middle') => svg.append('text')
    .attr('x', x).attr('y', y).attr('fill', color).attr('font-size', size).attr('text-anchor', anchor).text(value);
  text('Sectors: maturity, short → long · rings: roll interval, daily inside · colour: Sharpe', 600, 28);
  if (!cells.length) { text('No maturity × roll settings available', 600, 400); return; }
  const cx = 600, cy = 520, inner = 100, outer = 390;
  const band = (outer - inner) / rolls.length, sector = Math.PI / maturities.length;
  const max = d3.max(cells, cell => cell.status === 'ready' && Number.isFinite(cell.sharpe) ? Math.abs(cell.sharpe) : 0) || 1;
  const color = value => d3.interpolateRdBu(.5 + .36 * value / max);
  const sharpe = value => Number.isFinite(value) ? d3.format('.2f')(value) : '—';
  const plot = svg.append('g').attr('transform', `translate(${cx},${cy})`);
  const arc = d3.arc();
  const geometry = cell => ({ startAngle: -Math.PI / 2 + cell.sectorIndex * sector,
    endAngle: -Math.PI / 2 + (cell.sectorIndex + 1) * sector,
    innerRadius: inner + cell.ringIndex * band, outerRadius: inner + (cell.ringIndex + 1) * band });
  const centerSetting = text('', cx, cy - 28, '#f0f1f3', 16);
  const centerCaption = text('', cx, cy - 10, '#858c97', 9);
  const details = text('', 600, 580, '#b8bdc6', 12);
  const selection = plot.append('path').attr('fill', 'none').attr('stroke', '#f0f1f3').attr('stroke-width', 1.7).attr('pointer-events', 'none');
  function inspect(cell, hovered = false) {
    const selected = cell ?? best;
    centerSetting.text(selected ? `${selected.maturity.label} · ${selected.rollDays}D roll` : 'No results');
    centerCaption.text(hovered ? 'INSPECTING' : 'BEST SHARPE');
    details.text(selected ? selected.status === 'ready'
      ? `${selected.maturity.label} maturity · roll every ${selected.rollDays}D · ${sharpe(selected.sharpe)} Sharpe · ${selected.cycles} cycles`
      : `${selected.maturity.label} · ${selected.rollDays}D roll · ${({invalid:'Roll exceeds target maturity',pending:'Waiting for results',unavailable:'No usable completed-cycle result'})[selected.status]}`
      : 'Waiting for completed sweep results');
    selection.attr('d', selected ? arc(geometry(selected)) : null);
    selection.raise();
  }
  cells.forEach(cell => {
    const ready = cell.status === 'ready';
    const group = plot.append('g').attr('data-cell', `${cell.ringIndex}-${cell.sectorIndex}`)
      .attr('role', 'button').attr('tabindex', cell.status === 'invalid' ? -1 : 0).attr('aria-disabled', !ready)
      .attr('aria-label', `${cell.maturity.label}, roll ${cell.rollDays} days: ${ready ? `Sharpe ${sharpe(cell.sharpe)}. Apply both settings.` : cell.status}`)
      .style('cursor', ready ? 'pointer' : 'default').on('pointermove focus', () => inspect(cell, true))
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
    group.append('path').attr('d', arc(geometry(cell))).attr('fill', ready && Number.isFinite(cell.sharpe) ? color(cell.sharpe) : cell.status === 'invalid' ? '#101216' : '#22262d')
      .attr('stroke', '#090b0e').attr('stroke-width', 1.3);

  });
  maturities.forEach((maturity, index) => {
    const angle = -Math.PI / 2 + (index + .5) * sector;
    text(maturity.label, cx + Math.sin(angle) * (outer + 26), cy - Math.cos(angle) * (outer + 26), '#b8bdc6', 12);
  });
  rolls.forEach((days, index) => text(`${days}D`, cx - inner - (index + .5) * band, cy + 20, '#858c97', 10));
  text('ROLL', cx - outer - 20, cy + 20, '#707782', 9, 'end');
  // The legend uses the same symmetric, zero-centred scale as every cell.
  const legendLeft = 450, legendTop = 632, legendWidth = 300;
  for (let i = 0; i < 60; i++) svg.append('rect').attr('x', legendLeft + i * legendWidth / 60).attr('y', legendTop)
    .attr('width', legendWidth / 60 + .2).attr('height', 5).attr('fill', color(-max + (i + .5) * 2 * max / 60));
  text(sharpe(-max), legendLeft, legendTop + 21, '#858c97', 10, 'start');
  text('0', 600, legendTop + 21, '#858c97', 10);
  text(sharpe(max), legendLeft + legendWidth, legendTop + 21, '#858c97', 10, 'end');
  text('Sharpe · grey: unavailable or invalid · hover to inspect · click to apply', 600, 684, '#707782', 11);
  inspect(null);
  svg.on('pointerleave', () => inspect(null)).on('focusout', event => { if (!host.contains(event.relatedTarget)) inspect(null); });
}
