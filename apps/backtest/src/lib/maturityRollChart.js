import * as d3 from 'd3';
import { createSweepColors, DEFAULT_SWEEP_COLOR } from './sweepColors.js';
import { buildMaturityRollSweep } from './maturityRollSweep.js';
import { appendSweepReadout, sweepPerformance } from './sweepReadout.js';
import { fitSweepTypography } from './sweepTypography.js';

const LABEL_SIZE = 20;
const MAX_DISPLAY_LABEL_SIZE = 14;
const INNER_RADIUS = 92;
const OUTER_RADIUS = 320;
const CENTER_X = 400;
const CENTER_Y = 390;
const GAP = 0.3;
const READOUT_INSET = 8;

function fitMaturityReadout(svg) {
  for (const label of svg.querySelectorAll('.sweepReadout text')) {
    label.removeAttribute('textLength');
    const { y, height } = label.getBBox();
    const edge = Math.max(Math.abs(y), Math.abs(y + height));
    const width = 2 * (Math.sqrt(Math.max(0, INNER_RADIUS ** 2 - edge ** 2)) - READOUT_INSET);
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
  const svg = d3.select(host).append('svg').attr('viewBox', '44 35 712 720')
    .attr('font-family', '"Helvetica Neue", Helvetica, Arial, sans-serif')
    .attr('font-size', LABEL_SIZE)
    .attr('role', 'img').attr('aria-label', 'Maturity by roll frequency. Sectors: maturity, shortest clockwise from the top. Rings: roll interval, daily inside. Colour: selected sweep metric. Select a cell to apply both settings.');
  const cx = CENTER_X, cy = CENTER_Y, inner = INNER_RADIUS, outer = OUTER_RADIUS;
  if (!cells.length) {
    svg.append('text').attr('x', cx).attr('y', cy).attr('fill', '#858c97')
      .attr('font-size', '18px').attr('text-anchor', 'middle')
      .text('No maturity × roll settings available');
    return svg.node();
  }
  const band = (outer - inner) / rolls.length;
  const sector = (Math.PI * 2 - GAP) / maturities.length;
  const colors = createSweepColors(rows, colorBy);
  const readyCells = cells.filter(cell => cell.status === 'ready');
  const best = colors.best(readyCells) ?? readyCells[0];
  const plot = svg.append('g').attr('transform', `translate(${cx},${cy})`);
  const arc = d3.arc();
  const geometry = cell => ({ startAngle: GAP / 2 + cell.sectorIndex * sector,
    endAngle: GAP / 2 + (cell.sectorIndex + 1) * sector,
    innerRadius: inner + cell.ringIndex * band, outerRadius: inner + (cell.ringIndex + 1) * band });
  const readout = appendSweepReadout(plot);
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
        const offsets = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] };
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
  const labelText = (value, x, y, color = '#a3a9b3', size = LABEL_SIZE, anchor = 'middle') => plot.append('text')
    .attr('x', x).attr('y', y).attr('fill', color).attr('font-size', `${size / LABEL_SIZE}em`).attr('text-anchor', anchor).text(value);
  maturities.forEach((maturity, index) => {
    const angle = GAP / 2 + (index + .5) * sector;
    labelText(maturity.label, Math.sin(angle) * (outer + 24), -Math.cos(angle) * (outer + 24) + 5);
  });
  rolls.forEach((days, index) => {
    labelText(`${days}D`, 0, -(inner + (index + .5) * band) + 5, '#a3a9b3', 16)
      .attr('data-sweep-row-label', '')
      .attr('data-roll-label-height', band - 3);
  });
  inspect(null);
  svg.on('pointerleave', () => inspect(null)).on('focusout', event => { if (!host.contains(event.relatedTarget)) inspect(null); });
  return svg.node();
}
