import * as d3 from 'd3';
import { formatPnlUsd } from './formatPnlUsd.js';

const money = value => formatPnlUsd(value, { compact: true });
const formatSharpe = d3.format('.2f');

function drawResampleReadout(svg, result, { left, pnlRight, sharpeRight, top }) {
  const group = svg.append('g').attr('role', 'group')
    .attr('aria-label', 'Final P&L and annualized Sharpe summary');
  const label = (value, x, y, color, anchor = 'start') => group.append('text')
    .attr('x', x).attr('y', y).attr('fill', color).attr('font-size', 12)
    .attr('text-anchor', anchor).text(value);
  const headerColor = '#a9afb9';
  label('Final P&L', pnlRight, top, headerColor, 'end');
  label('Annualized Sharpe', sharpeRight, top, headerColor, 'end');

  const { finalPnlStats, sharpeStats } = result;
  const rows = [
    { name: 'Actual', pnl: result.actual.total, sharpe: sharpeStats?.actual },
    ...[['Average', 'average'], ['P10', 'p10'], ['P25', 'p25'], ['Median', 'median'], ['P75', 'p75'], ['P95', 'p95']]
      .map(([name, key]) => ({ name, pnl: finalPnlStats[key], sharpe: sharpeStats?.[key] })),
  ];
  rows.forEach(({ name, pnl, sharpe }, index) => {
    const y = top + 28 * (index + 1) + (index >= 2 ? 8 : 0);
    const color = index === 0 ? '#f0f1f3' : headerColor;
    label(name, left, y, color);
    label(money(pnl), pnlRight, y, color, 'end');
    label(Number.isFinite(sharpe) ? formatSharpe(sharpe) : '—', sharpeRight, y, color, 'end');
  });
  label('Percentiles ranked separately', left, top + 232, '#858c97');
  if (sharpeStats && sharpeStats.paths < result.count) {
    label('Sharpe uses paths with nonzero volatility', left, top + 250, '#858c97');
  }
}

export function drawBootstrapChart(host, result, view) {
  host.replaceChildren();
  if (!result) return;
  const bounds = host.getBoundingClientRect();
  const width = Math.max(320, bounds.width || 1200);
  const small = width < 700;
  const timing = view === 'timing';
  const resample = !timing && result.method === 'resample';
  const stackReadout = resample && small;
  const height = Math.max(stackReadout ? 560 : resample ? 310 : 280, bounds.height || 640);
  const svg = d3.select(host).append('svg').attr('viewBox', `0 0 ${width} ${height}`)
    .attr('width', '100%').attr('height', '100%')
    .attr('font-family', '"Helvetica Neue", Helvetica, Arial, sans-serif')
    .attr('role', 'img').attr('aria-label', `Bootstrap ${view}. Actual strategy in white; simulations in grey. Path views use steps at completed-cycle ends; the dashed guide is fitted expected P&L. All values in USD.`);
  if (resample) {
    svg.classed('bootstrapResample', true)
      .attr('aria-label', 'Bootstrap P&L paths in USD. The summary compares final P&L and annualized Sharpe percentiles.');
  }
  const left = small ? 38 : Math.max(64, width * .07);
  const right = width - (stackReadout ? 18 : small ? 130 : 300);
  const top = 24;
  const bottom = height - (stackReadout ? 330 : 46);
  const text = (value, x, y, color = '#858c97', size = 12, anchor = 'start') => svg.append('text')
    .attr('x', x).attr('y', y).attr('fill', color).attr('font-size', size).attr('text-anchor', anchor).text(value);
  const numericScale = (values, range) => {
    const lo = d3.min(values), hi = d3.max(values), pad = (hi - lo) * .05 || Math.max(1, Math.abs(lo) * .01);
    return d3.scaleLinear().domain([lo - pad, hi + pad]).range(range);
  };
  function axes(x, xFormat, xNote) {
    x.ticks(5).forEach(value => text(xFormat(value), x(value), bottom + 25, '#7c838e', 11, 'middle'));
    text(xNote, right, bottom + 42, '#707782', 11, 'end');
  }
  function reference(x1, x2, y1, y2) {
    svg.append('line').attr('x1', x1).attr('x2', x2).attr('y1', y1).attr('y2', y2)
      .attr('stroke', '#777f8a').attr('stroke-opacity', .7).attr('stroke-dasharray', '2 4');
  }
  const trend = step => timing ? result.actual.total * step / result.observations : 0;
  const actual = result.actual.path.map((pnl, step) => ({ step, pnl: pnl - trend(step) }));
  const bands = result.bands.map(point => ({ ...point, p05: point.p05 - trend(point.step), p25: point.p25 - trend(point.step), p75: point.p75 - trend(point.step), p95: point.p95 - trend(point.step) }));
  const paths = result.paths.map(path => path.map((pnl, step) => ({ step, pnl: pnl - trend(step) })));
  const example = !timing && result.method === 'shuffle' ? result.drawdownExample : null;
  const examplePoints = example?.path.map((pnl, step) => ({ step, pnl })) ?? [];
  const x = d3.scaleLinear().domain([0, result.observations]).range([left, right]);
  const y = numericScale([0, ...actual.map(point => point.pnl), ...bands.flatMap(point => [point.p05, point.p95]), ...paths.flatMap(path => path.map(point => point.pnl)), ...examplePoints.map(point => point.pnl)], [bottom, top]);
  reference(left, right, y(0), y(0));
  const line = d3.line().curve(d3.curveStepAfter).x(point => x(point.step)).y(point => y(point.pnl));
  paths.forEach(path => svg.append('path').datum(path).attr('d', line).attr('fill', 'none').attr('stroke', '#a9afb9').attr('stroke-opacity', .14).attr('stroke-width', .65));
  if (example && example.maxDrawdown > 0) {
    const red = '#df826f';
    svg.append('path').datum(examplePoints).attr('d', line).attr('fill', 'none').attr('stroke', red).attr('stroke-opacity', .7).attr('stroke-width', 1.1);
    svg.append('path').datum(examplePoints.slice(example.peakIndex, example.troughIndex + 1)).attr('d', line)
      .attr('fill', 'none').attr('stroke', red).attr('stroke-width', 1.8);
    const trough = examplePoints[example.troughIndex], peak = examplePoints[example.peakIndex];
    svg.append('line').attr('x1', x(trough.step)).attr('x2', x(trough.step)).attr('y1', y(peak.pnl)).attr('y2', y(trough.pnl))
      .attr('stroke', red).attr('stroke-opacity', .45).attr('stroke-dasharray', '2 4').attr('stroke-width', .8);
    svg.append('circle').attr('cx', x(trough.step)).attr('cy', y(trough.pnl)).attr('r', 3).attr('fill', red);
    const alignRight = x(trough.step) > right - 190;
    const caption = `p90 drawdown −${money(example.maxDrawdown)}`;
    const labelX = x(trough.step) + (alignRight ? -8 : 8);
    const labelWidth = caption.length * 6;
    const labelLeft = alignRight ? labelX - labelWidth : labelX;
    const labelRight = alignRight ? labelX : labelX + labelWidth;
    const labelY = [20, 40, 60, -20, -40, -60].map(offset => y(trough.pnl) + offset)
      .find(candidate => candidate > top + 12 && candidate < bottom + 10
        && !actual.some(point => x(point.step) >= labelLeft - 8 && x(point.step) <= labelRight + 8 && Math.abs(y(point.pnl) - candidate) < 16))
      ?? Math.min(bottom + 10, y(trough.pnl) + 20);
    const note = text(caption, labelX, labelY, red, 11, alignRight ? 'end' : 'start');
    note.append('title').text(`A real shuffled path closest to the 90th-percentile maximum drawdown (${money(result.worstDecileDrawdown)}). Red marks its peak-to-trough loss; all shuffled paths retain the same final P&L.`);
  }
  if (!timing && result.method !== 'shuffle') {
    // Both resampling and the Gaussian fit have this expected slope; for
    // permutations it is the conditional expectation given the observed set.
    svg.append('line').attr('x1', x(0)).attr('x2', x(result.observations))
      .attr('y1', y(0)).attr('y2', y(result.mean * result.observations))
      .attr('stroke', '#b2b8c2').attr('stroke-opacity', .8).attr('stroke-width', 1)
      .attr('stroke-dasharray', '5 5');
  }
  svg.append('path').datum(actual).attr('d', line).attr('fill', 'none').attr('stroke', '#f0f1f3').attr('stroke-width', 1.8).attr('stroke-linejoin', 'round');
  axes(x, d3.format('d'), 'Cycles');
  if (timing) {
    if (result.timingPValue < .05) {
      const message = result.observedTiming > 0 ? 'P&L unusually concentrated in the first half' : 'P&L unusually concentrated in the second half';
      const note = text(message, left + 12, top + 12, '#b8bdc6', 12);
      note.append('title').text(`Two-sided permutation test of the difference in mean cycle P&L between halves: p = ${d3.format('.3f')(result.timingPValue)}. “Unusual” uses a 5% threshold under exchangeable cycle P&Ls; this does not establish a change in the underlying edge.`);
    }
    const firstHalf = `First half ${money(result.earlyMean)} / cycle`;
    const secondHalf = `Second half ${money(result.lateMean)} / cycle`;
    if (width < 400) {
      text(firstHalf, left + 12, top + 32, '#858c97', 11);
      text(secondHalf, left + 12, top + 46, '#858c97', 11);
    } else {
      text(`${firstHalf} · ${secondHalf}`, left + 12, top + 32, '#858c97', 11);
    }
  }
  if (!timing) {
    const endY = y(result.actual.total);
    svg.append('circle').attr('cx', right).attr('cy', endY).attr('r', 3).attr('fill', '#f0f1f3');
    if (resample) {
      drawResampleReadout(svg, result, {
        left: stackReadout ? left : right + 26,
        pnlRight: width - 145,
        sharpeRight: width - 18,
        top: stackReadout ? bottom + 66 : Math.max(top + 10, (height - 250) * .35),
      });
    } else if (result.method === 'shuffle') {
      text('Same final P&L', right + 18, endY - 15, '#858c97', 10);
      text(money(result.actual.total), right + 18, endY + 5, '#f0f1f3', 16);
    } else {
      const stats = result.finalPnlStats;
      const labels = [
        { label: 'Average', value: stats.average }, { label: 'Median', value: stats.median },
        { label: 'P25', value: stats.p25 }, { label: 'P75', value: stats.p75 },
        { label: 'P10', value: stats.p10 }, { label: 'P95', value: stats.p95 },
        { label: 'Actual', value: result.actual.total, actual: true },
      ].map(item => ({ ...item, target: y(item.value), position: y(item.value) })).sort((a, b) => a.target - b.target);
      // Keep nearby quantile labels legible without changing the data scale.
      for (let i = 1; i < labels.length; i++) labels[i].position = Math.max(labels[i].position, labels[i - 1].position + 24);
      labels.at(-1).position = Math.min(bottom, labels.at(-1).position);
      for (let i = labels.length - 2; i >= 0; i--) labels[i].position = Math.min(labels[i].position, labels[i + 1].position - 24);
      labels.forEach(item => {
        const color = item.actual ? '#f0f1f3' : '#989faa';
        text(item.label, right + 44, item.position + 4, color, 11);
        text(money(item.value), width - 18, item.position + 4, color, 12, 'end');
      });
    }
  }
  return svg.node();
}
