import * as d3 from 'd3';
import { createSweepColors, DEFAULT_SWEEP_COLOR } from './sweepColors.js';
import { buildMaturityRollSweep } from './maturityRollSweep.js';
import { appendSweepReadout, sweepPerformance } from './sweepReadout.js';
import { fitSweepTypography } from './sweepTypography.js';

const LABEL_SIZE = 20;
const MAX_DISPLAY_LABEL_SIZE = 14;
const INNER_RADIUS = 110;
const CENTER_X = 400;
const BASELINE_Y = 565;

function fitMaturitySetting(svg) {
  const center = svg.querySelector('.sweepReadout');
  if (!center) return;
  const setting = center.querySelector('text');
  setting.removeAttribute('textLength');
  const block = center.getBBox();
  const settingTop = setting.getBBox().y;
  const textWidth = setting.getComputedTextLength();
  const padding = 4;
  const halfway = textWidth / 2 + padding;
  const centeredY = -4 * INNER_RADIUS / (3 * Math.PI) - (block.y + block.height / 2);

  // Move long headings toward the wider part of the semicircle before condensing them.
  const lowestY = -padding - block.y - block.height;
  const wideEnoughY = -Math.sqrt(Math.max(0, INNER_RADIUS ** 2 - halfway ** 2)) - settingTop;
  const y = Math.min(lowestY, Math.max(centeredY, wideEnoughY));
  center.setAttribute('transform', `translate(${CENTER_X},${BASELINE_Y + y})`);
  const top = y + settingTop;
  const width = 2 * Math.sqrt(Math.max(0, INNER_RADIUS ** 2 - top ** 2)) - 2 * padding;
  if (width > 0 && textWidth > width) {
    setting.setAttribute('lengthAdjust', 'spacingAndGlyphs');
    setting.setAttribute('textLength', width);
  }
}

export function fitMaturityRollTypography(svg) {
  const scale = svg.getCTM()?.a;
  if (!(scale > 0)) return;
  // The wide viewBox can magnify labels more than the full-circle sweeps.
  svg.setAttribute('font-size', Math.min(LABEL_SIZE, MAX_DISPLAY_LABEL_SIZE / scale));
  fitSweepTypography(svg);
  fitMaturitySetting(svg);
  const labels = [...svg.querySelectorAll('[data-roll-label-width]')];
  labels.forEach(label => label.removeAttribute('textLength'));
  // Keep each label within its ring's width, even when the font varies.
  const crowded = labels.filter(label => label.getComputedTextLength() > Number(label.dataset.rollLabelWidth));
  crowded.forEach(label => label.setAttribute('textLength', label.dataset.rollLabelWidth));
}

export function drawMaturityRollChart(host, rows, configs, onSelect = () => {}, colorBy = DEFAULT_SWEEP_COLOR) {
  host.replaceChildren();
  const { cells, maturities, rolls } = buildMaturityRollSweep(rows, configs);
  const svg = d3.select(host).append('svg').attr('viewBox', '-26 140 852 455')
    .attr('font-family', '"Helvetica Neue", Helvetica, Arial, sans-serif')
    .attr('font-size', LABEL_SIZE)
    .attr('role', 'img').attr('aria-label', 'Maturity by roll frequency. Sectors: maturity, shorter left to longer right. Rings: roll interval, daily inside. Colour: selected sweep metric. Select a cell to apply both settings.');
  const text = (value, x, y, color = '#858c97', size = 18, anchor = 'middle') => svg.append('text')
    .attr('x', x).attr('y', y).attr('fill', color).attr('font-size', `${size / LABEL_SIZE}em`).attr('text-anchor', anchor).text(value);
  if (!cells.length) {
    text('No maturity × roll settings available', 400, 393);
    return svg.node();
  }
  const cx = CENTER_X, cy = BASELINE_Y, inner = INNER_RADIUS, outer = 380;
  const band = (outer - inner) / rolls.length, sector = Math.PI / maturities.length;
  const colors = createSweepColors(rows, colorBy);
  const readyCells = cells.filter(cell => cell.status === 'ready');
  const best = readyCells.filter(cell => Number.isFinite(colors.value(cell))).reduce((winner, cell) => !winner || (colorBy === 'volatility' ? colors.value(cell) < colors.value(winner) : colors.value(cell) > colors.value(winner)) ? cell : winner, null) ?? readyCells[0];
  const plot = svg.append('g').attr('transform', `translate(${cx},${cy})`);
  const arc = d3.arc();
  const geometry = cell => ({ startAngle: -Math.PI / 2 + cell.sectorIndex * sector,
    endAngle: -Math.PI / 2 + (cell.sectorIndex + 1) * sector,
    innerRadius: inner + cell.ringIndex * band, outerRadius: inner + (cell.ringIndex + 1) * band });
  const readout = appendSweepReadout(svg, { x: cx, y: cy - 37 });
  const selection = plot.append('path').attr('fill', '#ffffff').attr('fill-opacity', .08).attr('pointer-events', 'none');
  function inspect(cell) {
    const selected = cell ?? best;
    const label = selected ? `${selected.maturity.label} × ${selected.rollDays}D` : 'No results';
    readout(label, selected?.status === 'ready' ? selected : null);
    if (svg.node().getCTM?.()) fitMaturitySetting(svg.node());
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
      .attr('stroke', '#090b0e');

  });
  maturities.forEach((maturity, index) => {
    const angle = -Math.PI / 2 + (index + .5) * sector;
    text(maturity.label, cx + Math.sin(angle) * (outer + 26), cy - Math.cos(angle) * (outer + 26), '#a3a9b3', LABEL_SIZE);
  });
  const rollLabelY = cy + 20;
  rolls.forEach((days, index) => {
    text(`${days}D`, cx - inner - (index + .5) * band, rollLabelY, '#a3a9b3', 16)
      .attr('data-sweep-row-label', '')
      .attr('data-roll-label-width', band - 3)
      .attr('lengthAdjust', 'spacingAndGlyphs');
  });
  text('Roll', cx - outer - 10, rollLabelY, '#858c97', 16, 'end').attr('data-sweep-row-label', '');
  inspect(null);
  svg.on('pointerleave', () => inspect(null)).on('focusout', event => { if (!host.contains(event.relatedTarget)) inspect(null); });
  return svg.node();
}
