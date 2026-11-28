<script setup>
import * as d3 from "d3";
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from "vue";
import { exportTitledChart } from "../lib/exportTitledChart.js";
import { ATTRIBUTION_ORDERS, buildAttributionChart, buildOrderedCumulativeAttribution, buildNeutralIvRvAttribution } from "../lib/attributionChart.js";
import { formatPnlUsd } from "../lib/formatPnlUsd.js";

const props = defineProps({
  rows: { type: Array, default: () => [] },
  cycleRows: { type: Array, default: () => [] },
  underlying: { type: String, default: "BTC" },
  notionalUsd: Number,
});
const chartRef = ref(null);
const order = defineModel("order", { type: String, default: "time" });
const ivRvView = ref("cumulative");
const runTotal = computed(() => props.cycleRows.length ? d3.sum(props.cycleRows, row => Number.isFinite(row.totalPnlUsd) ? row.totalPnlUsd : 0) : NaN);
const clipPrefix = useId();
const FONT = '"Helvetica Neue", Helvetica, Arial, sans-serif';
const muted = "#989da7";
const compactMoney = value => formatPnlUsd(value, { compact: true, signed: true });
let resizeObserver;

const GREEK_SERIES = [
  { key: "gammaThetaPnlUsd", cumulativeKey: "cumulativeGammaThetaPnlUsd", label: "Gamma–theta", positive: "#69afff", negative: "#ed786d" },
  { key: "netDeltaPnlUsd", cumulativeKey: "cumulativeNetDeltaPnlUsd", label: "Hedge drift", positive: "#a9d4f2", negative: "#eea28d" },
  { key: "vegaPnlUsd", cumulativeKey: "cumulativeVegaPnlUsd", label: "Vega", positive: "#c2e1ee", negative: "#f2c3ae" },
  { key: "totalPnlUsd", cumulativeKey: "cumulativeTotalPnlUsd", label: "Total", total: true },
];

// Overlapping contributions on a shared dollar scale, with explicit value fields.
function drawAttributionSeries(svg, timeline, seriesFields, x, pointX, height, small, endpointSides = ["right"]) {
  const series = seriesFields.filter(series => series.total || timeline.some(row => Number.isFinite(row[series.key]) && Math.abs(row[series.key]) > 1e-7));
  const values = series.flatMap(series => timeline.map(row => row[series.key]).filter(Number.isFinite));
  const [low, high] = d3.extent([0, ...values]);
  const padding = (high - low || 1) * .04;
  const y = d3.scaleLinear().domain([low - padding, high + padding]).range([height - 46, 14]);
  const [left, right] = x.range();
  const label = (text, px, py, color, size = 12) => svg.append("text")
    .attr("x", px).attr("y", py).attr("fill", color).attr("font-size", size).text(text);
  svg.append("line").attr("x1", left).attr("x2", right).attr("y1", y(0)).attr("y2", y(0))
    .attr("stroke", "#777f8a").attr("stroke-opacity", .65).attr("stroke-dasharray", "2 4");
  if (!endpointSides.includes("left")) label("$0", left - 12, y(0) + 4, "#777f8a", 11).attr("text-anchor", "end");
  const defs = svg.append("defs");
  for (const [sign, top, bottom] of [["positive", y(high + padding), y(0)], ["negative", y(0), y(low - padding)]]) {
    defs.append("clipPath").attr("id", `${clipPrefix}-cumulative-${sign}`).append("rect")
      .attr("x", left).attr("y", top).attr("width", right - left).attr("height", bottom - top);
  }
  // A shared dollar distance controls opacity on both sides of zero.
  // Stops sample the convex ramp; shape size never changes its normalization.
  const maxDistance = Math.max(Math.abs(low - padding), Math.abs(high + padding));
  const areaSize = entry => d3.sum(timeline.slice(1), (row, index) => {
    const previous = timeline[index];
    if (!Number.isFinite(row[entry.key]) || !Number.isFinite(previous[entry.key])) return 0;
    return (Math.abs(row[entry.key]) + Math.abs(previous[entry.key])) / 2
      * Math.abs(pointX(row) - pointX(previous));
  });
  const fills = svg.append("g");
  const areaSeries = series.filter(entry => !entry.total)
    .map(entry => ({ ...entry, areaSize: areaSize(entry) }))
    .sort((a, b) => b.areaSize - a.areaSize);
  for (const { key, positive, negative } of areaSeries) {
    for (const [sign, color, edge] of [[1, positive, high + padding], [-1, negative, low - padding]]) {
      const gradientId = `${clipPrefix}-${key}-${sign}-fill`;
      const gradient = defs.append("linearGradient").attr("id", gradientId)
        .attr("gradientUnits", "userSpaceOnUse")
        .attr("x1", 0).attr("x2", 0).attr("y1", y(0)).attr("y2", y(edge));
      for (let step = 0; step <= 32; step++) {
        const fraction = step / 32;
        gradient.append("stop").attr("offset", fraction)
          .attr("stop-color", color)
          .attr("stop-opacity", .25 * Math.pow(Math.abs(edge) * fraction / maxDistance, 1.5));
      }
      const area = d3.area().curve(d3.curveMonotoneX).defined(row => Number.isFinite(row[key]))
        .x(pointX).y0(y(0)).y1(row => y(row[key]));
      fills.append("path").datum(timeline).attr("d", area).attr("fill", `url(#${gradientId})`)
        .attr("clip-path", `url(#${clipPrefix}-cumulative-${sign > 0 ? "positive" : "negative"})`);
    }
  }
  // All strokes sit above the fills, with the total last for clear hierarchy.
  const endpoints = [];
  for (const seriesEntry of series) {
    const { key, total, positive, negative, lineColor } = seriesEntry;
    const valid = timeline.filter(row => Number.isFinite(row[key]));
    if (!valid.length) continue;
    const line = d3.line().curve(d3.curveMonotoneX).defined(row => Number.isFinite(row[key])).x(pointX).y(row => y(row[key]));
    // Split by the shared zero axis so color always represents the sign of P&L.
    const path = line(timeline);
    if (total || lineColor) {
      svg.append("path").attr("d", path).attr("fill", "none").attr("stroke", lineColor || "#f0f1f3").attr("stroke-width", total ? 1.15 : .85);
    } else {
      for (const [sign, color] of [["positive", positive], ["negative", negative]]) {
        svg.append("path").attr("d", path).attr("fill", "none").attr("stroke", color).attr("stroke-width", .85)
          .attr("clip-path", `url(#${clipPrefix}-cumulative-${sign})`);
      }
    }
    for (const side of endpointSides) {
      const point = side === "left" ? valid[0] : valid.at(-1);
      endpoints.push({ ...seriesEntry, side, value: point[key], y: y(point[key]) });
    }
  }
  for (const side of endpointSides) {
    const labels = endpoints.filter(point => point.side === side).sort((a, b) => a.y - b.y);
    labels.forEach((point, index) => { point.labelY = Math.max(point.y, index ? labels[index - 1].labelY + 32 : 20); });
    const overflow = Math.max(0, (labels.at(-1)?.labelY ?? 0) - (height - 56));
    labels.forEach(point => {
      const py = point.labelY - overflow;
      const px = side === "left" ? left - 12 : right + 10;
      const anchor = side === "left" ? "end" : "start";
      label(point.label, px, py - 3, point.total ? "#f0f1f3" : point.lineColor || (point.value >= 0 ? point.positive : point.negative), small ? 10 : 12)
        .attr("text-anchor", anchor);
      label(compactMoney(point.value), px, py + 12, "#777f8a", small ? 10 : 11).attr("text-anchor", anchor);
    });
  }
  return { y, series };
}

function draw() {
  const host = chartRef.value;
  if (!host) return;
  host.replaceChildren();
  const { cycles: chronological } = buildAttributionChart([], props.cycleRows, props.notionalUsd);
  const ordering = ATTRIBUTION_ORDERS.find(option => option.value === order.value) || ATTRIBUTION_ORDERS[0];
  const isTime = ordering.value === "time";
  const isNeutral = ordering.value === "iv_rv";
  const perWeek = isNeutral && ivRvView.value === "weekly";
  const bounds = host.getBoundingClientRect();
  const width = Math.max(320, bounds.width);
  const height = Math.max(500, bounds.height);
  const small = width < 700;
  const left = small ? (isNeutral ? 96 : 38) : Math.min(234, width * .18);
  const right = width - (small ? 98 : 128);
  const svg = d3.select(host).append("svg").attr("viewBox", `0 0 ${width} ${height}`)
    .attr("width", "100%").attr("height", "100%").attr("font-family", FONT)
    .attr("role", "img")
    .attr("aria-label", `${perWeek ? "Per-week" : "Cumulative weekly"} P&L attribution ordered by ${ordering.label}, in USD. Gamma–theta, hedge drift and vega overlap on one shared dollar axis. Each Greek has its own blue shade for gains and red shade for losses. The white line is total strategy P&L.`);
  if (!chronological.length) {
    svg.append("text").attr("x", width / 2).attr("y", height / 2).attr("text-anchor", "middle")
      .attr("fill", muted).attr("font-size", 12).text("No attribution data");
    return;
  }
  const label = (text, px, py, color = muted, size = 12) => svg.append("text")
    .attr("x", px).attr("y", py).attr("fill", color).attr("font-size", size).text(text);
  const neutral = isNeutral ? buildNeutralIvRvAttribution(chronological) : null;
  const points = neutral ? neutral.points : buildOrderedCumulativeAttribution(chronological, ordering.value);
  if (isTime) {
    const startTs = points[0].ts;
    const endTs = points.at(-1).ts;
    const x = d3.scaleUtc().domain([new Date(startTs * 1000), new Date((endTs > startTs ? endTs : startTs + 86400) * 1000)]).range([left, right]);
    drawAttributionSeries(svg, points, GREEK_SERIES.map(series => ({ ...series, key: series.cumulativeKey })), x, row => x(new Date(row.ts * 1000)), height, small);
    const years = d3.utcYear.range(x.domain()[0], new Date((endTs + 1) * 1000));
    const useYears = endTs - startTs > 365 * 86400 && years.length;
    (useYears ? years : x.ticks(small ? 3 : 6)).forEach(time =>
      label(d3.utcFormat(useYears ? "%Y" : "%b %y")(time), x(time), height - 8)
        .attr("text-anchor", "middle"));
    return;
  }
  if (neutral && !neutral.leftCount && !neutral.rightCount) {
    label("No IV − RV observations available", width / 2, height / 2).attr("text-anchor", "middle");
    return;
  }
  const x = d3.scaleLinear().domain([0, Math.max(1, points.length - 1)]).range([left, right]);
  const seriesFields = GREEK_SERIES.map(series => ({ ...series,
    key: perWeek ? series.key : series.cumulativeKey,
    ...(isNeutral ? { lineColor: series.total ? "#f0f1f3" : series.key === "vegaPnlUsd" ? series.negative : series.positive } : {}),
  }));
  const observations = perWeek ? points.filter(point => !point.anchor) : points;
  const sides = neutral ? [...(neutral.leftCount ? ["left"] : []), ...(neutral.rightCount ? ["right"] : [])] : ["right"];
  const { y, series } = drawAttributionSeries(svg, observations, seriesFields, x, row => x(row.rank), height, small, sides);
  if (perWeek) {
    for (const entry of series) {
      svg.append("g").selectAll("circle").data(observations.filter(point => Number.isFinite(point[entry.key])))
        .join("circle").attr("cx", point => x(point.rank)).attr("cy", point => y(point[entry.key])).attr("r", 1.5)
        .attr("fill", entry.lineColor).append("title")
        .text(point => `${d3.utcFormat("%d %b %Y")(point.exitTime)} · ${entry.label} ${formatPnlUsd(point[entry.key])}`);
    }
  }
  const finite = points.filter(point => Number.isFinite(point.axisValue));
  const missing = neutral ? neutral.unavailable.length : points.slice(1).filter(point => !Number.isFinite(point.axisValue)).length;
  const formatMetric = value => ordering.value === "total" ? compactMoney(value)
    : ordering.value === "iv_rv" ? `${d3.format("+.0f")(value * 100).replace("+0", "0")} vol pts`
    : d3.format("+.0%")(value).replace("+0%", "0%");
  const crossing = finite.findIndex(point => point.axisValue >= 0);
  let zeroRank = neutral?.anchorRank;
  if (neutral || (crossing >= 0 && finite[0].axisValue <= 0)) {
    const after = finite[Math.max(0, crossing)], before = finite[Math.max(0, crossing - 1)];
    if (!neutral) zeroRank = after.axisValue === before.axisValue ? after.rank
      : before.rank + (after.rank - before.rank) * -before.axisValue / (after.axisValue - before.axisValue);
    svg.append("line").attr("x1", x(zeroRank)).attr("x2", x(zeroRank)).attr("y1", 14).attr("y2", height - 46)
      .attr("stroke", "#777f8a").attr("stroke-opacity", .45).attr("stroke-dasharray", "2 4");
    if (neutral) {
      if (!small) {
        label(`← RV > IV · ${neutral.leftCount} weeks`, left + 4, 12, "#777f8a", 10);
        label(`IV ≥ RV · ${neutral.rightCount} weeks →`, right - 4, 12, "#777f8a", 10).attr("text-anchor", "end");
      }
      label(perWeek ? "IV = RV" : "IV = RV · all lines start here", x(zeroRank) + 7, 25, "#777f8a", small ? 9 : 10);
      if (!perWeek) svg.append("circle").attr("cx", x(zeroRank)).attr("cy", y(0)).attr("r", 3).attr("fill", "#f0f1f3");
    } else label(ordering.value === "underlying" ? `${props.underlying} move` : ordering.label, x(zeroRank) + 6, 25, "#777f8a", 11);
  }
  // Equal spacing represents sorted weeks; ticks name the observed metric at each rank.
  const ticks = [];
  if (finite.length) {
    const last = finite.at(-1).rank;
    for (let i = 0; i <= (small ? 2 : 4); i++) {
      const rank = Math.round(last * i / (small ? 2 : 4));
      const point = points[rank];
      if (Number.isFinite(point?.axisValue)) ticks.push({ rank, value: point.axisValue });
    }
    if (zeroRank !== undefined) {
      for (let i = ticks.length - 1; i >= 0; i--) {
        if (Math.abs(x(ticks[i].rank) - x(zeroRank)) < 65) ticks.splice(i, 1);
      }
      ticks.push({ rank: zeroRank, value: 0 });
    }
  }
  const seen = new Set();
  ticks.forEach(tick => {
    if (seen.has(tick.rank)) return;
    seen.add(tick.rank);
    label(formatMetric(tick.value), x(tick.rank), height - 25, muted, 11).attr("text-anchor", "middle");
  });
  const footer = neutral
    ? missing ? `${missing} weeks unclassified · ${compactMoney(d3.sum(neutral.unavailable, row => row.totalPnlUsd))} excluded from arms`
      : `IV − RV, vol points (ranked) · ${perWeek ? "weekly P&L" : "cumulative from neutral"}`
    : missing ? `Sorted weeks · ${missing} unavailable at right (included in totals)` : "Sorted weeks · cumulative P&L";
  label(footer, (left + right) / 2, height - 1, "#707782", 11)
    .attr("text-anchor", "middle");
}
onMounted(() => { resizeObserver = new ResizeObserver(draw); resizeObserver.observe(chartRef.value); });
onBeforeUnmount(() => resizeObserver?.disconnect());
watch(() => [props.rows, props.cycleRows, props.notionalUsd, props.underlying, order.value, ivRvView.value], draw, { flush: "post" });
function exportPng({ filename = "greek-pnl-attribution.png", scale = 4, padding = 24, title = "", subtitle = "", source = "", metrics = [] } = {}) {
  const svgEl = chartRef.value?.querySelector("svg");
  if (svgEl) exportTitledChart({ svgEl, title, subtitle, source, metrics, filename, scale, padding, background: "#090b0e" });
}
defineExpose({ exportPng });
</script>
<template>
  <div class="attributionLayout">
    <div class="orderToolbar" role="group" aria-label="Attribution x-axis order">
      <span class="orderLabel">Order</span>
      <button v-for="option in ATTRIBUTION_ORDERS" :key="option.value" type="button"
        :class="{ active: order === option.value }" :aria-pressed="order === option.value"
        :title="option.value === 'iv_rv' ? 'Entry IV minus hedge-sampled realized volatility, both annualized' : undefined"
        @click="order = option.value">{{ option.label }}</button>
      <div v-if="order === 'iv_rv'" class="viewToolbar" role="group" aria-label="Attribution view">
        <span class="orderLabel">View</span>
        <button type="button" :class="{ active: ivRvView === 'cumulative' }" :aria-pressed="ivRvView === 'cumulative'" @click="ivRvView = 'cumulative'">Cumulative</button>
        <button type="button" :class="{ active: ivRvView === 'weekly' }" :aria-pressed="ivRvView === 'weekly'" @click="ivRvView = 'weekly'">Per week</button>
      </div>
    </div>
    <div v-if="order === 'iv_rv'" class="runTotal">Run P&L <span>{{ compactMoney(runTotal) }}</span></div>
    <div ref="chartRef" class="greekChart"></div>
  </div>
</template>
<style scoped>
.attributionLayout { display: flex; flex-direction: column; flex: 1; min-width: 0; min-height: 540px; }
.orderToolbar { display: flex; flex-wrap: wrap; flex: none; justify-content: center; align-items: center; gap: 12px; min-height: 32px; margin-bottom: 12px; }
.viewToolbar { display: flex; align-items: center; gap: 8px; margin-left: 16px; }
.runTotal { text-align: center; color: #777f8a; font-size: 11px; margin-bottom: 8px; }
.runTotal span { color: #f0f1f3; margin-left: 6px; }
.orderLabel { font-size: 12px; color: #6f7783; margin-right: 4px; }
.orderToolbar button { font: inherit; font-size: 12px; color: #989da7; border: 0; background: transparent; padding: 6px 8px; cursor: pointer; border-radius: 4px; transition: color 120ms ease; }
.orderToolbar button.active, .orderToolbar button:hover { color: #f1f2f5; }
.orderToolbar button:focus-visible { outline: none; background: #ffffff0d; color: #f1f2f5; }
.greekChart { display: flex; flex: 1; min-width: 0; min-height: 480px; position: relative; }
@media(max-width: 600px) { .orderToolbar { flex-wrap: wrap; gap: 4px; } .orderToolbar button { font-size: 11px; padding-inline: 6px; } }
@media(prefers-reduced-motion: reduce) { .orderToolbar button { transition: none; } }
.greekChart :deep(svg) { display: block; width: 100%; height: 100%; }
</style>
