import * as d3 from 'd3';
import { buildHedgeSweep, HEDGE_FREQUENCY_OPTIONS } from './hedgeSweep.js';
import { createSweepColors } from './sweepColors.js';
import { appendSweepReadout, sweepPerformance } from './sweepReadout.js';

export function drawHedgeFrequencyChart(host, rows, onSelect, colorBy = 'sharpe') {
  host.replaceChildren();
  const results = buildHedgeSweep(rows).filter(row => !row.tolerance && row.observations > 0);
  const byInterval = new Map(results.map(row => [row.hedgeSetting, row]));
  const colors = createSweepColors(rows, colorBy);
  const svg = d3.select(host).append('svg').attr('viewBox', '-172 -312 520 350')
    .attr('font-family', '"Helvetica Neue", Helvetica, Arial, sans-serif')
    .attr('role', 'group')
    .attr('aria-label', `Hedge frequency sweep. Petal length grows logarithmically with the interval, from shortest at the top to longest at the right. Colour shows ${colors.label}. Select a petal to apply its interval.`);

  const innerRadius = 112;
  const radius = d3.scaleLog().domain([1, HEDGE_FREQUENCY_OPTIONS.at(-1).value]).range([205, 262]);
  const angleStep = Math.PI / (2 * HEDGE_FREQUENCY_OPTIONS.length);
  const petals = HEDGE_FREQUENCY_OPTIONS.map(({ value, label }, index) => {
    const startAngle = index * angleStep;
    return {
      value, label, result: byInterval.get(value),
      shape: { startAngle, endAngle: startAngle + angleStep, innerRadius, outerRadius: radius(value) },
    };
  });
  const ready = petals.filter(petal => petal.result);
  const best = d3.greatest(ready.filter(petal => Number.isFinite(petal.result.sharpe)), petal => petal.result.sharpe) ?? ready[0];
  if (!best) {
    svg.append('text').attr('x', 88).attr('y', -137).attr('text-anchor', 'middle')
      .attr('font-size', 19).attr('fill', '#a3a9b3').text('No results available');
    return;
  }

  const plot = svg.append('g');
  const arc = d3.arc();
  plot.append('path').attr('d', arc({ innerRadius: 0, outerRadius: innerRadius, startAngle: -Math.PI / 2, endAngle: Math.PI / 2 }))
    .attr('fill', '#090b0e');
  const readout = appendSweepReadout(svg, { y: -38 });
  const highlight = plot.append('path').attr('fill', '#41464e').attr('pointer-events', 'none');
  const labels = [];
  const buttons = [];

  function inspect(petal = best) {
    readout(`Every ${petal.label}`, petal.result);
    const { shape } = petal;
    highlight.attr('d', arc({ ...shape, innerRadius: shape.outerRadius + 4, outerRadius: shape.outerRadius + 10 }));
    labels.forEach(({ value, label }) => label.attr('fill', value === petal.value ? '#f0f1f3' : '#a3a9b3'));
  }

  petals.forEach(petal => {
    const { value, label, result, shape } = petal;
    const group = plot.append('g').attr('class', 'hedgePetal').attr('data-interval', value)
      .attr('role', 'button').attr('tabindex', result ? 0 : -1).attr('aria-disabled', !result);
    group.append('path').attr('d', arc(shape))
      .attr('fill', result ? colors.color(result) : '#16191e')
      .attr('stroke', '#090b0e').attr('stroke-width', 1);
    const angle = (shape.startAngle + shape.endAngle) / 2;
    const labelRadius = shape.outerRadius + 22;
    const intervalLabel = group.append('text').attr('class', 'hedgeIntervalLabel')
      .attr('x', Math.sin(angle) * labelRadius).attr('y', -Math.cos(angle) * labelRadius)
      .attr('text-anchor', 'middle').attr('dy', '.32em').attr('font-size', 16).text(label);
    labels.push({ value, label: intervalLabel });

    const detail = result
      ? `Every ${label} · ${sweepPerformance(result, { compact: false }).join(' · ')}${colorBy === 'sharpe' ? '' : ` · ${colors.label} ${colors.format(result)}`}`
      : `Every ${label} · No result`;
    group.append('title').text(detail);
    group.attr('aria-label', result ? `${detail}. Apply hedge frequency.` : detail);
    if (!result) return;
    const index = buttons.push(group.node()) - 1;
    group.style('cursor', 'pointer')
      .on('pointermove focus', () => inspect(petal))
      .on('pointerleave blur', () => inspect())
      .on('click', () => onSelect(result))
      .on('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onSelect(result);
        }
        const direction = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
        if (direction) {
          event.preventDefault();
          buttons[(index + direction + buttons.length) % buttons.length].focus();
        }
      });
  });
  inspect();
}
