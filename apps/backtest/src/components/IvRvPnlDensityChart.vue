<script setup>
import * as d3 from "d3";
import { onMounted, onBeforeUnmount, ref, useId, watch } from "vue";
import { buildIvRvPnlDensity, integratePnlDensity } from "../lib/ivRvPnlDensity.js";
import { formatPnlUsd } from "../lib/formatPnlUsd.js";

const props = defineProps({ cycles: { type: Array, default: () => [] } });
const hostRef = ref(null);
const prefix = useId();
let observer;
const SERIES = [
  { key: "gammaThetaEntryIvPnlUsd", label: "Gamma–theta", color: "#5c9fe9" },
  { key: "ivMtmPnlUsd", label: "IV mark-to-market", color: "#e0786e" },
  { key: "netDeltaEntryIvPnlUsd", label: "Hedge drift", color: "#a9cee9" },
  { key: "totalPnlUsd", label: "Total", color: "#f0f1f3", total: true },
];
const compact = value => formatPnlUsd(value, { compact: true, signed: true });
function draw() {
  const host = hostRef.value;
  if (!host) return;
  host.replaceChildren();
  const width = Math.max(320, host.getBoundingClientRect().width);
  const height = Math.max(480, host.getBoundingClientRect().height);
  const small = width < 900;
  const model = buildIvRvPnlDensity(props.cycles);
  const { points, observations, totals, domain } = model;
  const svg = d3.select(host).append("svg").attr("viewBox", `0 0 ${width} ${height}`)
    .attr("font-family", '"Helvetica Neue", Helvetica, Arial, sans-serif').attr("role", "img")
    .attr("aria-label", "P&L contribution density by actual IV minus RV spread. Horizontal units are vol points; vertical units are USD per vol point. The signed area under each curve equals its labelled total. Bottom ticks show observed weeks. White is total P&L.");
  const text = (value, x, y, color = "#858c97", size = 11) => svg.append("text")
    .attr("x", x).attr("y", y).attr("fill", color).attr("font-size", size).text(value);
  if (!points.length) {
    text("No IV − RV observations available", width / 2, height / 2).attr("text-anchor", "middle");
    if (model.unavailable.length) text(`${model.unavailable.length} weeks lack IV − RV values`, width / 2, height / 2 + 20).attr("text-anchor", "middle");
    return;
  }
  const series = SERIES.filter(entry => entry.total || points.some(point => Math.abs(point[entry.key]) > 1e-7));
  const top = small ? 116 : 34, bottom = height - 80;
  const left = small ? 24 : Math.min(320, width * .23), right = width - (small ? 20 : 44);
  const x = d3.scaleLinear().domain(domain).range([left, right]);
  const [lo, hi] = d3.extent([0, ...series.flatMap(entry => points.map(point => point[entry.key]))]);
  const padding = (hi - lo || 1) * .1;
  const y = d3.scaleLinear().domain([lo - padding, hi + padding]).range([bottom, top]);
  const magnitude = Math.max(Math.abs(lo - padding), Math.abs(hi + padding));
  const zero = y(0);
  svg.append("line").attr("x1", left).attr("x2", right).attr("y1", zero).attr("y2", zero)
    .attr("stroke", "#777f8a").attr("stroke-opacity", .4).attr("stroke-width", .7);
  svg.append("line").attr("x1", x(0)).attr("x2", x(0)).attr("y1", top - 8).attr("y2", bottom)
    .attr("stroke", "#777f8a").attr("stroke-opacity", .5).attr("stroke-dasharray", "2 4");
  text("← RV above IV", left, top - 15, "#777f8a", 10);
  text("IV = RV", x(0), top - 15, "#777f8a", 10).attr("text-anchor", "middle");
  text("IV above RV →", right, top - 15, "#777f8a", 10).attr("text-anchor", "end");
  const defs = svg.append("defs");
  for (const [sign, a, b] of [["positive", top, zero], ["negative", zero, bottom]]) {
    defs.append("clipPath").attr("id", `${prefix}-${sign}`).append("rect")
      .attr("x", left).attr("y", a).attr("width", right - left).attr("height", b - a);
  }
  // Linear segments on a dense, already-smoothed grid retain the exact
  // trapezoidal integral. Extra spline interpolation would change that area.
  const area = entry => d3.area().x(point => x(point.spreadVolPoints)).y0(zero).y1(point => y(point[entry.key]))(points);
  const fills = series.filter(entry => !entry.total).slice().sort((a, b) =>
    integratePnlDensity(points.map(point => ({ ...point, value: Math.abs(point[b.key]) })), 'value')
    - integratePnlDensity(points.map(point => ({ ...point, value: Math.abs(point[a.key]) })), 'value'));
  for (const entry of fills) {
    for (const [sign, edge] of [["positive", hi + padding], ["negative", lo - padding]]) {
      const id = `${prefix}-${entry.key}-${sign}`;
      const gradient = defs.append("linearGradient").attr("id", id).attr("gradientUnits", "userSpaceOnUse")
        .attr("x1", 0).attr("x2", 0).attr("y1", zero).attr("y2", y(edge));
      for (let step = 0; step <= 32; step++) {
        const fraction = step / 32;
        gradient.append("stop").attr("offset", fraction).attr("stop-color", entry.color)
          .attr("stop-opacity", .25 * Math.pow(Math.abs(edge) * fraction / magnitude, 1.5));
      }
      svg.append("path").attr("d", area(entry)).attr("fill", `url(#${id})`).attr("clip-path", `url(#${prefix}-${sign})`);
    }
  }
  for (const entry of series) {
    const line = d3.line().x(point => x(point.spreadVolPoints)).y(point => y(point[entry.key]));
    svg.append("path").datum(points).attr("d", line).attr("fill", "none").attr("stroke", entry.color)
      .attr("stroke-width", entry.total ? 1.15 : 1);
  }
  const rugY = height - 62;
  svg.append("g").selectAll("line").data(observations).join("line")
    .attr("x1", value => x(value)).attr("x2", value => x(value)).attr("y1", rugY).attr("y2", rugY + 8)
    .attr("stroke", "#989da7").attr("stroke-opacity", .35).attr("stroke-width", .75);
  for (const tick of x.ticks(small ? 6 : 12)) {
    text(tick > 0 ? `+${tick}` : String(tick), x(tick), height - 34).attr("text-anchor", "middle");
  }
  text("IV − RV, vol points", (left + right) / 2, height - 14).attr("text-anchor", "middle");
  // A single signed bar and number per Greek summarize the full area.
  const totalMagnitude = d3.max(series, entry => Math.abs(totals[entry.key])) || 1;
  const legendZero = small ? 0 : left * .52;
  const barScale = small ? null : d3.scaleLinear().domain([-totalMagnitude, totalMagnitude]).range([-left * .27, left * .27]);
  if (!small) svg.append("line").attr("x1", legendZero).attr("x2", legendZero).attr("y1", top + 40).attr("y2", bottom - 20)
    .attr("stroke", "#777f8a").attr("stroke-opacity", .4).attr("stroke-width", .7);
  series.forEach((entry, index) => {
    if (small) {
      const px = 16 + index % 2 * (width / 2), py = 20 + Math.floor(index / 2) * 28;
      text(`${entry.label} ${compact(totals[entry.key])}`, px, py, entry.color, 10);
    } else {
      const py = top + 64 + index * (bottom - top - 110) / Math.max(1, series.length - 1);
      const bar = barScale(totals[entry.key]);
      text(entry.label, 6, py + 4, entry.total ? "#f0f1f3" : "#989da7", 12);
      svg.append("rect").attr("x", legendZero + Math.min(0, bar)).attr("y", py - 7)
        .attr("width", Math.abs(bar)).attr("height", 14).attr("fill", entry.color).attr("fill-opacity", .8);
      text(compact(totals[entry.key]), legendZero + Math.max(0, bar) + 6, py + 4, "#858c97", 10);
    }
  });
  text(`USD / vol point · ${model.bandwidth} vol-point smoothing`, left, height - 1, "#707782", 10);
  if (model.unavailable.length) text(`${model.unavailable.length} weeks unclassified (${compact(model.unclassifiedTotals.totalPnlUsd)} excluded)`, right, height - 1, "#707782", 10).attr("text-anchor", "end");
}
onMounted(() => { observer = new ResizeObserver(draw); observer.observe(hostRef.value); });
onBeforeUnmount(() => observer?.disconnect());
watch(() => props.cycles, draw, { flush: "post" });
</script>

<template><div ref="hostRef" class="densityChart"></div></template>
<style scoped>
.densityChart { flex: 1; width: 100%; height: 100%; min-width: 0; min-height: 480px; }
.densityChart :deep(svg) { display: block; width: 100%; height: 100%; }
</style>
