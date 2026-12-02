<script setup>
import * as d3 from "d3";
import { onBeforeUnmount, onMounted, ref, useId, watch } from "vue";
import { exportTitledChart } from "../lib/exportTitledChart.js";
import { ATTRIBUTION_ORDERS, buildDailyAttributionPoints, buildOrderedCumulativeAttribution, buildOrderedDailyAttribution, buildAttributionComposition, deltaPnlLabel } from "../lib/attributionChart.js";
import { formatPnlUsd } from "../lib/formatPnlUsd.js";
import { pnlTimeTicks } from "../lib/pnlTimeTicks.js";

const props = defineProps({
  rows: { type: Array, default: () => [] },
  cycleRows: { type: Array, default: () => [] },
  underlying: { type: String, default: "BTC" },
  granularity: { type: String, default: "cycle" },
  hedgeEnabled: Boolean,
});
const chartRef = ref(null);
const exportContainerRef = ref(null);
const order = defineModel("order", { type: String, default: "time" });
const clipPrefix = useId();
const FONT = '"Helvetica Neue", Helvetica, Arial, sans-serif';
const muted = "#989da7";
const compactMoney = value => formatPnlUsd(value, { compact: true, signed: true });
let resizeObserver;

const GREEK_SERIES = [
  { key: "cumulativeGammaThetaEntryIvPnlUsd", label: "Gamma–theta", positive: "#929aa7", negative: "#bf817b" },
  { key: "cumulativeNetDeltaEntryIvPnlUsd", positive: "#78b4ff", negative: "#ed8a7e" },
  { key: "cumulativeIvMtmPnlUsd", label: "IV mark-to-market", positive: "#c2e1ee", negative: "#f2c3ae" },
];

// Stepwise composition: every band spans its own cumulative contribution.
function drawAttributionSeries(svg, timeline, layers, x, pointX, height, small) {
  const values = layers.flatMap(layer => layer.points.flatMap(point => [point.base, point.end]));
  const [low, high] = d3.extent([0, ...values, ...timeline.map(row => row.cumulativeTotalPnlUsd).filter(Number.isFinite)]);
  const padding = (high - low || 1) * .06;
  const y = d3.scaleLinear().domain([low - padding, high + padding]).range([height - 46, 24]);
  const [left, right] = x.range();
  const width = Number(svg.attr('viewBox').split(' ')[2]);
  const label = (value, px, py, color, size = 12) => svg.append('text')
    .attr('x', px).attr('y', py).attr('fill', color).attr('font-size', size).text(value);
  svg.append('line').attr('x1', left).attr('x2', right).attr('y1', y(0)).attr('y2', y(0))
    .attr('stroke', '#777f8a').attr('stroke-opacity', .45).attr('stroke-dasharray', '2 4');
  label('$0', left - 12, y(0) + 4, '#777f8a', 11).attr('text-anchor', 'end');
  const defs = svg.append('defs');
  const endpoints = [];
  for (const layer of layers) {
    for (const [sign, color] of [[1, layer.positive], [-1, layer.negative]]) {
      const id = `${clipPrefix}-${layer.key}-${sign}-composition`;
      const gradient = defs.append('linearGradient').attr('id', id).attr('gradientUnits', 'userSpaceOnUse')
        .attr('x1', 0).attr('x2', 0).attr('y1', y(low - padding)).attr('y2', y(high + padding));
      gradient.append('stop').attr('offset', 0).attr('stop-color', color).attr('stop-opacity', sign > 0 ? .025 : .25);
      gradient.append('stop').attr('offset', 1).attr('stop-color', color).attr('stop-opacity', sign > 0 ? .25 : .025);
      svg.append('path').datum(layer.points).attr('d', d3.area().curve(d3.curveStepAfter)
        .x(point => pointX(point.row)).y0(point => y(point.base))
        .y1(point => y(point.base + (sign > 0 ? Math.max(0, point.value) : Math.min(0, point.value)))))
        .attr('fill', `url(#${id})`);
    }
    svg.append('path').datum(layer.points).attr('d', d3.line().curve(d3.curveStepAfter)
      .x(point => pointX(point.row)).y(point => y(point.end)))
      .attr('fill', 'none').attr('stroke', '#a1a8b3').attr('stroke-opacity', .7).attr('stroke-width', .8);
    const last = layer.points.at(-1);
    endpoints.push({ label: layer.label, value: last.value,
      y: y(layer.key === "cumulativeGammaThetaEntryIvPnlUsd" ? last.end : (last.base + last.end) / 2),
      color: last.value >= 0 ? layer.positive : layer.negative });
  }
  const totalLine = d3.line().curve(d3.curveStepAfter).defined(row => Number.isFinite(row.cumulativeTotalPnlUsd))
    .x(pointX).y(row => y(row.cumulativeTotalPnlUsd));
  svg.append('path').datum(timeline).attr('d', totalLine).attr('fill', 'none').attr('stroke', '#f0f1f3').attr('stroke-width', 1.5);
  const last = timeline.at(-1);
  svg.append('circle').attr('cx', pointX(last)).attr('cy', y(last.cumulativeTotalPnlUsd)).attr('r', 2.5).attr('fill', '#f0f1f3');
  endpoints.push({ label: 'Total', value: last.cumulativeTotalPnlUsd, y: y(last.cumulativeTotalPnlUsd), color: '#f0f1f3' });
  endpoints.sort((a, b) => a.y - b.y);
  endpoints.forEach((point, index) => { point.labelY = Math.max(point.y, index ? endpoints[index - 1].labelY + (small ? 34 : 28) : 24); });
  const overflow = Math.max(0, endpoints.at(-1).labelY - (height - 60));
  endpoints.forEach(point => {
    const py = point.labelY - overflow;
    const labelX = right + (small ? 18 : 64);
    label(point.label, labelX, py + 4, point.color, small ? 10 : 12);
    label(compactMoney(point.value), small ? labelX : width - 18, py + (small ? 17 : 4), point.color, small ? 10 : 12)
      .attr('text-anchor', small ? 'start' : 'end');
  });
  return { y };
}

function drawEntryGap(svg, cycles, width, height) {
  const valid = cycles.filter(row => Number.isFinite(row.entryGap) && Number.isFinite(row.totalPnlUsd));
  const thresholds = [-0.10, 0, 0.10, 0.20];
  const names = ["< −10", "−10 to <0", "0 to <10", "10 to <20", "≥ 20"];
  const groups = names.map((name, index) => {
    const trades = valid.filter(row => d3.bisectRight(thresholds, +row.entryGap.toFixed(10)) === index);
    return { name, count: trades.length, mean: d3.mean(trades, row => row.totalPnlUsd) };
  });
  const label = (value, x, y, color = muted) => svg.append("text")
    .attr("x", x).attr("y", y).attr("font-size", 12).attr("fill", color).text(value);
  svg.attr("aria-label", "Average trade P&L by entry IV minus trailing seven-day realized volatility");
  label("Entry IV − prior 7D RV (vol pts)", 12, 24);
  label("Average P&L per trade (USD)", 12, 46);
  const max = d3.max(groups, group => Math.abs(group.mean)) || 1;
  const x = d3.scaleLinear().domain([-max, max]).range([88, width - 94]);
  svg.append("line").attr("x1", x(0)).attr("x2", x(0)).attr("y1", 68)
    .attr("y2", height - 60).attr("stroke", "#525761");
  groups.forEach((group, i) => {
    const y = 90 + i * (height - 180) / 4;
    label(group.name, 12, y);
    if (group.count) svg.append("rect").attr("x", Math.min(x(0), x(group.mean)))
      .attr("y", y - 10).attr("height", 12).attr("width", Math.abs(x(group.mean) - x(0))).attr("fill", "#eeeeee");
    label(group.count ? compactMoney(group.mean) : "—", width - 84, y, "#eeeeee");
    label(group.count + (group.count === 1 ? " trade" : " trades"), width - 84, y + 17);
  });
  if (valid.length < cycles.length) label((cycles.length - valid.length) + " trades with incomplete data excluded", 12, height - 14);
}

function draw() {
  const host = chartRef.value;
  if (!host) return;
  host.replaceChildren();
  const ordering = ATTRIBUTION_ORDERS.find(option => option.value === order.value) || ATTRIBUTION_ORDERS[0];
  const isTime = ordering.value === "time";
  const daily = props.granularity === "daily";
  const bounds = host.getBoundingClientRect();
  const width = Math.max(320, bounds.width);
  const height = Math.max(500, bounds.height);
  const small = width < 700;
  const left = small ? 38 : Math.max(64, width * .07);
  const right = width - (small ? 130 : 300);
  const svg = d3.select(host).append("svg").attr("viewBox", `0 0 ${width} ${height}`)
    .attr("width", "100%").attr("height", "100%").attr("font-family", FONT)
    .attr("role", "img");
  if (!daily && ordering.value === "iv_rv") {
    drawEntryGap(svg, props.cycleRows, width, height);
    return;
  }
  const points = daily
    ? buildOrderedDailyAttribution(props.rows, props.cycleRows, ordering.value)
    : buildOrderedCumulativeAttribution(props.cycleRows, ordering.value);
  if (!points.length) {
    svg.attr("aria-label", "No attribution data");
    svg.append("text").attr("x", width / 2).attr("y", height / 2).attr("text-anchor", "middle")
      .attr("fill", muted).attr("font-size", 12).text("No attribution data");
    return;
  }
  const label = (text, px, py, color = muted, size = 12) => svg.append("text")
    .attr("x", px).attr("y", py).attr("fill", color).attr("font-size", size).text(text);
  const layers = buildAttributionComposition(points).filter(layer => layer.visible).map(layer => {
    const series = GREEK_SERIES.find(series => series.key === layer.key);
    return { ...layer, ...series, label: series.label ?? deltaPnlLabel(props.hedgeEnabled) };
  });
  const contributions = layers.length ? ` Bands show ${layers.map(layer => layer.label).join(", ")}.` : "";
  svg.attr("aria-label", `Cumulative P&L attribution ordered by ${ordering.label}, in USD.${daily ? " One step per UTC day." : ""}${contributions} The white line shows total strategy P&L.`);
  if (isTime) {
    const startTs = points[0].ts;
    const endTs = points.at(-1).ts;
    const x = d3.scaleUtc().domain([new Date(startTs * 1000), new Date((endTs > startTs ? endTs : startTs + 86400) * 1000)]).range([left, right]);
    drawAttributionSeries(svg, points, layers, x, row => x(new Date(row.ts * 1000)), height, small);
    pnlTimeTicks(x, Math.max(2, Math.floor((right - left) / 115))).forEach(({ time, label: date }) =>
      label(date, x(time), height - 8)
        .attr("text-anchor", "middle"));
    return;
  }
  const x = d3.scaleLinear().domain([0, Math.max(1, points.length - 1)]).range([left, right]);
  drawAttributionSeries(svg, points, layers, x, row => x(row.rank), height, small);
  const finite = points.filter(point => Number.isFinite(point.axisValue));
  const missing = points.slice(1).filter(point => !Number.isFinite(point.axisValue)).length;
  const formatMetric = value => ordering.value === "iv_rv" ? `${d3.format("+.0f")(value * 100).replace("+0", "0")} vol pts`
    : d3.format("+.0%")(value).replace("+0%", "0%");
  const crossing = finite.findIndex(point => point.axisValue >= 0);
  let zeroRank;
  if (crossing >= 0 && finite[0].axisValue <= 0) {
    const after = finite[Math.max(0, crossing)], before = finite[Math.max(0, crossing - 1)];
    zeroRank = after.axisValue === before.axisValue ? after.rank
      : before.rank + (after.rank - before.rank) * -before.axisValue / (after.axisValue - before.axisValue);
    svg.append("line").attr("x1", x(zeroRank)).attr("x2", x(zeroRank)).attr("y1", 14).attr("y2", height - 46)
      .attr("stroke", "#777f8a").attr("stroke-opacity", .45).attr("stroke-dasharray", "2 4");
    label(ordering.value === "underlying" ? `${props.underlying} move` : ordering.label, x(zeroRank) + 6, 25, "#777f8a", 11);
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
  const unit = daily ? "days" : "weeks";
  const footer = missing ? `Sorted ${unit} · ${missing} unavailable at right (included in totals)` : `Sorted ${unit} · cumulative P&L`;
  label(footer, (left + right) / 2, height - 1, "#707782", 11)
    .attr("text-anchor", "middle");
}
onMounted(() => { resizeObserver = new ResizeObserver(draw); resizeObserver.observe(exportContainerRef.value); });
onBeforeUnmount(() => resizeObserver?.disconnect());
watch(() => [props.rows, props.cycleRows, props.granularity, props.underlying, props.hedgeEnabled, order.value], draw, { flush: "post" });
function exportPng({ filename = "greek-pnl-attribution.png", scale = 4, padding = 24, title = "", subtitle = "", source = "", metrics = [], onBlob, onError } = {}) {
  const svgEl = exportContainerRef.value?.querySelector("svg");
  exportTitledChart({ svgEl, onBlob, onError, title, subtitle, source, metrics, filename, scale, padding, background: "#090b0e" });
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
    </div>
    <div ref="exportContainerRef" class="greekChart">
      <div ref="chartRef" class="chartCanvas"></div>
    </div>
  </div>
</template>
<style scoped>
.attributionLayout { display: flex; flex-direction: column; flex: 1; min-width: 0; min-height: 540px; }
.orderToolbar { display: flex; flex-wrap: wrap; flex: none; justify-content: center; align-items: center; gap: 12px; min-height: 32px; margin-bottom: 12px; }
.orderLabel { font-size: 12px; color: #6f7783; margin-right: 4px; }
.orderToolbar button { font: inherit; font-size: 12px; color: #989da7; border: 0; background: transparent; padding: 6px 8px; cursor: pointer; border-radius: 4px; transition: color 120ms ease; }
.orderToolbar button.active, .orderToolbar button:hover { color: #f1f2f5; }
.orderToolbar button:focus-visible { outline: none; background: #ffffff0d; color: #f1f2f5; }
.greekChart { display: flex; flex: 1; min-width: 0; min-height: 480px; position: relative; }
@media(max-width: 600px) { .orderToolbar { flex-wrap: wrap; gap: 4px; } .orderToolbar button { font-size: 11px; padding-inline: 6px; } }
@media(prefers-reduced-motion: reduce) { .orderToolbar button { transition: none; } }
.chartCanvas { flex: 1; min-width: 0; width: 100%; height: 100%; min-height: 480px; }
.greekChart :deep(svg) { display: block; width: 100%; height: 100%; }
</style>
