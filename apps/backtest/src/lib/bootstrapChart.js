import * as d3 from 'd3';
import { formatPnlUsd } from './formatPnlUsd.js';

const money = value => formatPnlUsd(value, { compact: true });
export function drawBootstrapChart(host, result, view) {
  host.replaceChildren();
  if (!result) return;
  const svg = d3.select(host).append('svg').attr('viewBox', '0 0 1200 640')
    .attr('font-family', '"Helvetica Neue", Helvetica, Arial, sans-serif')
    .attr('role', 'img').attr('aria-label', `Bootstrap ${view}. Actual strategy in white; simulations in grey. Path views use steps at completed-cycle ends; the dashed guide is fitted expected P&L. All values in USD.`);
  const left = 55, right = result.method === 'shuffle' ? 1035 : 950, top = 45, bottom = 525;
  const text = (value, x, y, color = '#858c97', size = 12, anchor = 'start') => svg.append('text')
    .attr('x', x).attr('y', y).attr('fill', color).attr('font-size', size).attr('text-anchor', anchor).text(value);
  const numericScale = (values, range) => {
    const lo = d3.min(values), hi = d3.max(values), pad = (hi - lo) * .05 || Math.max(1, Math.abs(lo) * .01);
    return d3.scaleLinear().domain([lo - pad, hi + pad]).range(range);
  };
  function axes(x, xFormat, xNote) {
    x.ticks(5).forEach(value => text(xFormat(value), x(value), bottom + 25, '#7c838e', 11, 'middle'));
    text(xNote, right, bottom + 48, '#707782', 11, 'end');
  }
  function reference(x1, x2, y1, y2) {
    svg.append('line').attr('x1', x1).attr('x2', x2).attr('y1', y1).attr('y2', y2)
      .attr('stroke', '#777f8a').attr('stroke-opacity', .7).attr('stroke-dasharray', '2 4');
  }
  const timing = view === 'timing';
  const trend = step => timing ? result.actual.total * step / result.observations : 0;
  const actual = result.actual.path.map((pnl, step) => ({ step, pnl: pnl - trend(step) }));
  const bands = result.bands.map(point => ({ ...point, p05: point.p05 - trend(point.step), p25: point.p25 - trend(point.step), p75: point.p75 - trend(point.step), p95: point.p95 - trend(point.step) }));
  const paths = result.paths.map(path => path.map((pnl, step) => ({ step, pnl: pnl - trend(step) })));
  const x = d3.scaleLinear().domain([0, result.observations]).range([left, right]);
  const y = numericScale([0, ...actual.map(point => point.pnl), ...bands.flatMap(point => [point.p05, point.p95]), ...paths.flatMap(path => path.map(point => point.pnl))], [bottom, top]);
  reference(left, right, y(0), y(0));
  const line = d3.line().curve(d3.curveStepAfter).x(point => x(point.step)).y(point => y(point.pnl));
  paths.forEach(path => svg.append('path').datum(path).attr('d', line).attr('fill', 'none').attr('stroke', '#a9afb9').attr('stroke-opacity', .14).attr('stroke-width', .65));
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
  const note = text(`Worst 10% drawdown  ${money(result.worstDecileDrawdown)}`, left + 12, top + 12, '#b8bdc6', 12);
  note.append('title').text('90th percentile of maximum peak-to-trough loss across all simulated paths, measured at cycle ends.');
  text(`Actual  ${money(result.actual.maxDrawdown)}`, left + 12, top + 32, '#707782', 11);
  if (!timing) {
    const endY = y(result.actual.total);
    svg.append('circle').attr('cx', right).attr('cy', endY).attr('r', 3).attr('fill', '#f0f1f3');
    if (result.method === 'shuffle') {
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
      // Keep nearby quantiles legible while their leaders retain the true scale.
      for (let i = 1; i < labels.length; i++) labels[i].position = Math.max(labels[i].position, labels[i - 1].position + 24);
      labels.at(-1).position = Math.min(bottom, labels.at(-1).position);
      for (let i = labels.length - 2; i >= 0; i--) labels[i].position = Math.min(labels[i].position, labels[i + 1].position - 24);
      text('Final P&L · USD', right + 44, top - 10, '#707782', 10);
      labels.forEach(item => {
        const color = item.actual ? '#f0f1f3' : '#989faa';
        svg.append('path').attr('d', `M${right + 5},${item.target}L${right + 24},${item.target}L${right + 36},${item.position}`)
          .attr('fill', 'none').attr('stroke', color).attr('stroke-opacity', .45).attr('stroke-width', .7);
        text(item.label, right + 44, item.position + 4, color, 11);
        text(money(item.value), 1160, item.position + 4, color, 12, 'end');
      });
    }
  } else {
    text(`P&L vs constant pace · first half ${money(result.earlyMean)} / cycle · second half ${money(result.lateMean)} / cycle`, 600, 590, '#858c97', 11, 'middle');
  }
  return svg.node();
}
