import * as d3 from 'd3';
import { buildHedgeSweep } from './hedgeSweep.js';
import { createSweepColors } from './sweepColors.js';
import { formatPnlUsd } from './formatPnlUsd.js';

const dayHours = 24;
const hourAngle = 2 * Math.PI / dayHours;

export function drawHedgeFrequencyChart(host, rows, onSelect, colorBy = 'sharpe') {
  host.replaceChildren();
  const rings = buildHedgeSweep(rows).filter(row => !row.tolerance);
  const measured = rings.filter(row => row.observations > 0);
  const colors = createSweepColors(rows, colorBy);
  const svg = d3.select(host).append('svg').attr('viewBox', '14 0 772 814')
    .attr('font-family', '"Helvetica Neue", Helvetica, Arial, sans-serif')
    .attr('role', 'group').attr('aria-label', 'Hedge frequency sweep');
  const text = (parent, value, x, y, size, fill = '#a3a9b3') => parent.append('text')
    .attr('x', x).attr('y', y).attr('font-size', size).attr('fill', fill)
    .attr('text-anchor', 'middle').text(value);
  if (!measured.length) {
    text(svg, 'No completed cycles', 400, 412, 19);
    return;
  }

  text(svg, 'Hedge checks clockwise from entry · Intervals in hours', 400, 20, 21).attr('class', 'hedgeChartKey');
  text(svg, `Width shows mean P&L per cycle · Colour shows ${colors.label}`, 400, 44, 21).attr('class', 'hedgeChartKey');

  const plot = svg.append('g').attr('transform', 'translate(400,430)');
  const radius = d3.scalePoint().domain(rings.map(row => row.hedgeSetting)).range([120, 365]);
  const thickness = d3.scaleLinear().domain(d3.extent(measured, row => row.meanPnl)).range([7, 22]);
  const centerTitle = text(plot, '', 0, -5, 34, '#f0f1f3');
  const centerMean = text(plot, '', 0, 18, 22);
  const centerDetail = text(plot, '', 0, 42, 20);
  const centerSample = text(plot, '', 0, 66, 18);

  function inspect(row) {
    centerTitle.attr('y', row ? -13 : -5).text(row?.label ?? '24h');
    centerMean.text(row ? `${formatPnlUsd(row.meanPnl)} per cycle` : 'FROM ENTRY');
    centerDetail.text(row && colorBy !== 'meanPnl' ? `${colors.label} ${colors.format(row)}` : '');
    centerSample.attr('y', colorBy === 'meanPnl' ? 42 : 66).text(row ? `${row.observations} completed cycles` : '');
  }
  inspect();

  const buttons = [];
  rings.forEach(row => {
    const r = radius(row.hedgeSetting);
    const ready = row.observations > 0;
    const gap = Math.asin(13 / r);
    const arc = d3.path();
    arc.arc(0, 0, r, Math.PI + gap, 3 * Math.PI - gap);
    const path = arc.toString();

    const group = plot.append('g').attr('class', 'hedgeRing')
      .attr('role', 'button').attr('tabindex', ready ? 0 : -1).attr('aria-disabled', !ready);
    group.append('path').attr('d', path).attr('fill', 'none')
      .attr('stroke', ready ? colors.color(row) : '#353b44')
      .attr('stroke-width', ready ? thickness(row.meanPnl) : 3);
    // Shift the clock half an hour so the label gap falls between check times.
    d3.range(0, dayHours, row.hedgeSetting).forEach(hour => {
      const angle = (hour - .5) * hourAngle - Math.PI / 2;
      group.append('circle').attr('class', 'hedgeCheck')
        .attr('cx', r * Math.cos(angle)).attr('cy', r * Math.sin(angle))
        .attr('r', 4).attr('fill', '#090b0e').attr('stroke', ready ? '#f0f1f3' : '#858c97')
        .attr('stroke-width', 1.4);
    });
    text(group, row.hedgeSetting, -r, -1, 22, '#f0f1f3').attr('class', 'hedgeRingLabel');
    const pnlLabel = formatPnlUsd(row.meanPnl, { compact: true });
    text(group, pnlLabel, -r, 12, 16)
      .attr('textLength', pnlLabel.length >= 4 ? 30 : null).attr('lengthAdjust', 'spacingAndGlyphs');

    const detail = ready
      ? `${row.label} · mean ${formatPnlUsd(row.meanPnl)} per cycle · ${colors.label} ${colors.format(row)} · ${row.observations} completed cycles`
      : `${row.label} · no completed cycles`;
    group.append('title').text(detail);
    group.attr('aria-label', ready ? `${detail}. Apply hedge frequency.` : detail);
    if (!ready) return;
    const index = buttons.push(group.node()) - 1;
    group.style('cursor', 'pointer')
      .on('pointerenter focus', () => inspect(row))
      .on('pointerleave blur', () => inspect())
      .on('click', () => onSelect(row))
      .on('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onSelect(row);
        }
        const direction = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
        if (direction) {
          event.preventDefault();
          buttons[(index + direction + buttons.length) % buttons.length].focus();
        }
      });
    group.append('path').attr('d', path).attr('fill', 'none')
      .attr('stroke', 'transparent').attr('stroke-width', 26);
  });
}
