import * as d3 from 'd3';
import { createSweepColors, DEFAULT_SWEEP_COLOR } from './sweepColors.js';
import { buildMaturityRollSweep } from './maturityRollSweep.js';
import { appendSweepReadout, sweepPerformance } from './sweepReadout.js';
import { fitSweepTypography } from './sweepTypography.js';

const LABEL_SIZE = 20;
const MAX_DISPLAY_LABEL_SIZE = 14;
const INNER_RADIUS = 110;
const OUTER_RADIUS = 380;
const CENTER_Y = 425;
const READOUT_INSET = 8;

function fitMaturityReadout(svg) {
  for (const label of svg.querySelectorAll('.sweepReadout text')) {
    label.removeAttribute('textLength');
    const { y, height } = label.getBBox();
    // Keep each horizontal line within the opening of the right-facing fan.
    const edge = Math.max(Math.abs(y), Math.abs(y + height));
    const width = Math.sqrt(Math.max(0, INNER_RADIUS ** 2 - edge ** 2)) - 2 * READOUT_INSET;
    if (width > 0 && label.getComputedTextLength() > width) {
      label.setAttribute('lengthAdjust', 'spacingAndGlyphs');
      label.setAttribute('textLength', width);
    }
  }
}

export function fitMaturityRollTypography(svg) {
  const scale = svg.getCTM()?.a;
  if (!(scale > 0)) return;
  svg.setAttribute('font-size', Math.min(LABEL_SIZE, MAX_DISPLAY_LABEL_SIZE / scale));
  fitSweepTypography(svg);
  fitMaturityReadout(svg);
  for (const label of svg.querySelectorAll('[data-roll-label-height]')) {
    label.setAttribute('font-size', Math.min(
      Number(label.getAttribute('font-size')), Number(label.dataset.rollLabelHeight),
    ));
  }
}

export function drawMaturityRollChart(host, rows, configs, onSelect = () => {}, colorBy = DEFAULT_SWEEP_COLOR, onInspect = () => {}) {
  host.replaceChildren();
  const { cells, maturities, rolls } = buildMaturityRollSweep(rows, configs);
  const svg = d3.select(host).append('svg').attr('viewBox', '-54 0 518 850')
    .attr('font-family', '"Helvetica Neue", Helvetica, Arial, sans-serif')
    .attr('font-size', LABEL_SIZE)
    .attr('role', 'img').attr('aria-label', 'Maturity by roll frequency. Sectors: maturity, shortest at the top. Rings: roll interval, daily inside. Colour: selected sweep metric. Select a cell to apply both settings.');
  const text = (value, x, y, color = '#858c97', size = 18, anchor = 'middle') => svg.append('text')
    .attr('x', x).attr('y', y).attr('fill', color).attr('font-size', `${size / LABEL_SIZE}em`).attr('text-anchor', anchor).text(value);
  if (!cells.length) {
    text('No maturity × roll settings available', 190, CENTER_Y);
    return svg.node();
  }
  const cy = CENTER_Y, inner = INNER_RADIUS, outer = OUTER_RADIUS;
  const band = (outer - inner) / rolls.length, sector = Math.PI / maturities.length;
  const colors = createSweepColors(rows, colorBy);
  const readyCells = cells.filter(cell => cell.status === 'ready');
  const best = colors.best(readyCells) ?? readyCells[0];
  const plot = svg.append('g').attr('transform', `translate(0,${cy})`);
  const arc = d3.arc();
  const geometry = cell => ({ startAngle: cell.sectorIndex * sector,
    endAngle: (cell.sectorIndex + 1) * sector,
    innerRadius: inner + cell.ringIndex * band, outerRadius: inner + (cell.ringIndex + 1) * band });
  const readout = appendSweepReadout(svg, { x: READOUT_INSET, y: cy, anchor: 'start' });
  const selection = plot.append('path').attr('fill', '#ffffff').attr('fill-opacity', .08).attr('pointer-events', 'none');
  let inspectedCell;
  function inspect(cell) {
    if (cell === inspectedCell) return;
    inspectedCell = cell;
    const selected = cell ?? best;
    onInspect(selected?.status === 'ready' ? selected : null);
    const label = selected ? `${selected.maturity.label} × ${selected.rollDays}D` : 'No results';
    readout(label, selected?.status === 'ready' ? selected : null);
    if (svg.node().getCTM?.()) fitMaturityReadout(svg.node());
    selection.attr('d', cell?.status === 'ready' ? arc(geometry(cell)) : null);
    selection.raise();
  }
  cells.forEach(cell => {
    const ready = cell.status === 'ready';
    const group = plot.append('g').attr('data-cell', `${cell.ringIndex}-${cell.sectorIndex}`)
      .attr('role', 'button').attr('tabindex', cell.status === 'invalid' ? -1 : 0).attr('aria-disabled', !ready)
      .attr('aria-label', `${cell.maturity.label}, roll ${cell.rollDays} days: ${ready ? `${sweepPerformance(cell, { compact: false }).join(' · ')}. Apply both settings.` : cell.status}`)
      .style('cursor', ready ? 'pointer' : 'default').on('pointermove focus', () => inspect(cell))
      .on('pointerleave blur', () => inspect(null))
      .on('click', () => { if (ready) onSelect(cell); })
      .on('keydown', event => {
        if (['Enter', ' '].includes(event.key)) { event.preventDefault(); if (ready) onSelect(cell); }
        const offsets = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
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
      .attr('stroke', '#090b0e');

  });
  maturities.forEach((maturity, index) => {
    const angle = (index + .5) * sector;
    text(maturity.label, Math.sin(angle) * (outer + 26), cy - Math.cos(angle) * (outer + 26) + 5, '#a3a9b3', LABEL_SIZE);
  });
  rolls.forEach((days, index) => {
    text(`${days}D`, -10, cy - inner - (index + .5) * band, '#a3a9b3', 16, 'end')
      .attr('dominant-baseline', 'central')
      .attr('data-sweep-row-label', '')
      .attr('data-roll-label-height', band - 3);
  });
  text('Roll', -10, cy - outer - 10, '#858c97', 16, 'end').attr('data-sweep-row-label', '');
  inspect(null);
  svg.on('pointerleave', () => inspect(null)).on('focusout', event => { if (!host.contains(event.relatedTarget)) inspect(null); });
  return svg.node();
}
