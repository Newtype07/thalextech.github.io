<script setup>
import * as d3 from "d3";
import { onBeforeUnmount, onMounted, ref, useId, watch } from "vue";
import { exportTitledChart } from "../lib/exportTitledChart.js";
import { ATTRIBUTION_ORDERS, buildAttributionChart, orderAttributionCycles, visibleAttributionPanels } from "../lib/attributionChart.js";
import { formatPnlUsd } from "../lib/formatPnlUsd.js";
import { pnlBarSlots } from "../lib/pnlBarSlots.js";

const props = defineProps({
  rows: { type: Array, default: () => [] },
  cycleRows: { type: Array, default: () => [] },
  underlying: { type: String, default: "BTC" },
  notionalUsd: Number,
});
const chartRef = ref(null);
const order = defineModel("order", { type: String, default: "time" });
const clipPrefix = useId();
const FONT = '"Helvetica Neue", Helvetica, Arial, sans-serif';
const muted = "#989da7";
const compactMoney = value => formatPnlUsd(value, { compact: true, signed: true });
const money = formatPnlUsd;
const date = d3.utcFormat("%d %b %Y");
let resizeObserver;

function draw() {
  const host = chartRef.value;
  if (!host) return;
  host.replaceChildren();
  const { timeline, cycles: chronological } = buildAttributionChart(props.rows, props.cycleRows, props.notionalUsd);
  const cycles = orderAttributionCycles(chronological, order.value);
  const ordering = ATTRIBUTION_ORDERS.find(option => option.value === order.value) || ATTRIBUTION_ORDERS[0];
  const isTime = ordering.value === "time";
  const bounds = host.getBoundingClientRect();
  const width = Math.max(320, bounds.width);
  const height = Math.max(500, bounds.height);
  const small = width < 700;
  const labelX = small ? 0 : 28;
  const left = small ? 100 : Math.min(234, width * .18);
  const right = width - (small ? 65 : 94);
  const svg = d3.select(host).append("svg").attr("viewBox", `0 0 ${width} ${height}`)
    .attr("width", "100%").attr("height", "100%").attr("font-family", FONT)
    .attr("role", "img")
    .attr("aria-label", `Attribution ordered by ${ordering.value === "underlying" ? props.underlying + " weekly move" : ordering.label}. ${isTime ? props.underlying + " price index in USD" : "Ordering metric sorted low to high"}, with per-cycle gamma–theta, hedge drift, and vega PnL in USD. All bar panels share a dollar scale. Bar color shows total cycle PnL: blue for positive, red for negative.`);
  if (!timeline.length) {
    svg.append("text").attr("x", width / 2).attr("y", height / 2).attr("text-anchor", "middle")
      .attr("fill", muted).attr("font-size", 12).text("No attribution data");
    return;
  }
  const startTs = Math.min(timeline[0].ts, chronological[0]?.entryTs ?? Infinity);
  const endTs = Math.max(timeline.at(-1).ts, chronological.at(-1)?.exitTs ?? -Infinity);
  const x = d3.scaleUtc().domain([new Date(startTs * 1000), new Date((endTs > startTs ? endTs : startTs + 86400) * 1000)]).range([left, right]);
  const initialPrice = timeline[0].indexPrice;
  const indexedValues = timeline.map(row => row.indexPrice);
  const [low, high] = d3.extent(indexedValues);
  const padding = (high - low || 1) * .08;
  const y = d3.scaleLinear().domain([low - padding, high + padding]).range([height * .35, 16]);
  const label = (text, px, py, color = muted, size = 12) => svg.append("text")
    .attr("x", px).attr("y", py).attr("fill", color).attr("font-size", size).text(text);
  const xRank = index => left + (right - left) * (index + .5) / Math.max(1, cycles.length);
  if (isTime) {
    label(`${props.underlying} index`, labelX, 28);
    label("Time · USD", labelX, 45, "#777f8a", 11);
    const baselineY = y(initialPrice);
    svg.append("line").attr("x1", left).attr("x2", right).attr("y1", baselineY).attr("y2", baselineY)
      .attr("stroke", "#414650").attr("stroke-dasharray", "2 3");
    const area = d3.area().x(row => x(new Date(row.ts * 1000)))
      .y0(baselineY).y1(row => y(row.indexPrice));
    svg.append("path").datum(timeline).attr("d", area).attr("fill", "#9daac0").attr("fill-opacity", .13);
    const line = d3.line().x(row => x(new Date(row.ts * 1000))).y(row => y(row.indexPrice));
    svg.append("path").datum(timeline).attr("d", line).attr("fill", "none")
      .attr("stroke", "#d8dce4").attr("stroke-width", 1.1);
    label(formatPnlUsd(initialPrice, { compact: true }), left - 12, baselineY + 4, muted, 11).attr("text-anchor", "end");
    const last = timeline.at(-1);
    label(formatPnlUsd(last.indexPrice, { compact: true }), right + 10, y(last.indexPrice) + 4, muted, 11);
  } else {
    const key = ordering.key;
    const finite = cycles.map((row, index) => ({ value: row[key], index })).filter(point => Number.isFinite(point.value));
    const missing = cycles.length - finite.length;
    const metricName = order.value === "underlying" ? `${props.underlying} weekly move` : ordering.label;
    label(metricName, labelX, 28);
    label("Sorted, low → high", labelX, 45, "#777f8a", 11);
    if (missing) label(`${missing} unavailable (at right)`, labelX, 62, "#777f8a", 10);
    const formatMetric = value => order.value === "total" ? compactMoney(value)
      : order.value === "iv_rv" ? `${d3.format("+.1f")(value * 100)} pp` : d3.format("+.0%")(value);
    if (finite.length) {
      const [lo, hi] = d3.extent([0, ...finite.map(point => point.value)]);
      const pad = (hi - lo || 1) * .08;
      const metricY = d3.scaleLinear().domain([lo - pad, hi + pad]).range([height * .35, 16]);
      const zeroY = metricY(0);
      svg.append("line").attr("x1", left).attr("x2", right).attr("y1", zeroY).attr("y2", zeroY)
        .attr("stroke", "#414650").attr("stroke-dasharray", "2 3");
      const area = d3.area().x(point => xRank(point.index)).y0(zeroY).y1(point => metricY(point.value));
      svg.append("path").datum(finite).attr("d", area).attr("fill", "#9daac0").attr("fill-opacity", .13);
      const line = d3.line().x(point => xRank(point.index)).y(point => metricY(point.value));
      svg.append("path").datum(finite).attr("d", line).attr("fill", "none").attr("stroke", "#d8dce4").attr("stroke-width", 1.1);
      const first = finite[0], last = finite.at(-1);
      label(formatMetric(first.value), left - 12, metricY(first.value) + 4, muted, 11).attr("text-anchor", "end");
      label(formatMetric(last.value), xRank(last.index) + 12, metricY(last.value) + 4, muted, 11);
      const crossingIndex = finite.findIndex(point => point.value >= 0);
      if (crossingIndex > 0 && finite[0].value < 0) {
        const before = finite[crossingIndex - 1], after = finite[crossingIndex];
        const zeroX = xRank(before.index) + (xRank(after.index) - xRank(before.index)) * -before.value / (after.value - before.value);
        svg.append("line").attr("x1", zeroX).attr("x2", zeroX).attr("y1", 0).attr("y2", height - 32)
          .attr("stroke", "#5b6370").attr("stroke-opacity", .5).attr("stroke-dasharray", "2 4");
        label(order.value === "total" ? "$0" : order.value === "iv_rv" ? "0 pp" : "0%", zeroX + 6, zeroY - 6, "#858d99", 10);
      }
    } else label("No values available", left, height * .18, muted, 12);
  }

  // One shared USD scale across panels; one shared color per cycle across Greeks.
  const panels = visibleAttributionPanels(cycles);
  const magnitude = d3.max(cycles, row => d3.max(panels, panel => Math.abs(row[panel.key]))) || 1;
  const minPnl = Math.min(0, d3.min(cycles, row => row.totalPnlUsd) || 0);
  const maxPnl = Math.max(0, d3.max(cycles, row => row.totalPnlUsd) || 0);
  const color = d3.scaleDiverging(d3.interpolateRdBu).domain([Math.min(-Number.EPSILON, minPnl), 0, Math.max(Number.EPSILON, maxPnl)]);
  const slots = isTime ? pnlBarSlots(cycles, x, left, right)
    : cycles.map((_, index) => ({ left: left + (right - left) * index / cycles.length, right: left + (right - left) * (index + 1) / cycles.length }));
  const panelHeight = height * .51 / Math.max(1, panels.length);
  const radius = panelHeight * .42;
  const defs = svg.append("defs");
  panels.forEach((panel, panelIndex) => {
    const center = height * .43 + panelHeight * (panelIndex + .5);
    const total = d3.sum(cycles, row => Number.isFinite(row[panel.key]) ? row[panel.key] : 0);
    label(panel.label, labelX, center - 2, muted, small ? 10 : 12);
    label(compactMoney(total), labelX, center + 15, "#707782", small ? 10 : 12);
    svg.append("line").attr("x1", left).attr("x2", right).attr("y1", center).attr("y2", center).attr("stroke", "#ffffff").attr("stroke-opacity", .07);
    cycles.forEach((row, index) => {
      const value = row[panel.key];
      if (!Number.isFinite(value)) return;
      const slot = slots[index];
      const barHeight = Math.max(.5, Math.abs(value) / magnitude * radius);
      const top = value >= 0 ? center - barHeight : center;
      const clipId = `${clipPrefix}-${panelIndex}-${index}`;
      defs.append("clipPath").attr("id", clipId).append("rect")
        .attr("x", slot.left).attr("y", top).attr("width", slot.right - slot.left).attr("height", barHeight);
      svg.append("rect").attr("x", slot.left).attr("y", top).attr("width", slot.right - slot.left).attr("height", barHeight)
        .attr("fill", color(row.totalPnlUsd)).attr("stroke", "#000").attr("stroke-width", .5)
        .attr("clip-path", `url(#${clipId})`).attr("tabindex", 0).attr("role", "img")
        .attr("aria-label", `${date(row.exitTime)} · ${panel.label} ${money(value)} · Total cycle PnL ${money(row.totalPnlUsd)}`)
        .append("title").text(`${date(row.exitTime)} · ${panel.label} ${money(value)}\nTotal cycle PnL ${money(row.totalPnlUsd)}`);
    });
  });
  if (isTime) {
    const years = d3.utcYear.range(new Date(startTs * 1000), new Date((endTs + 1) * 1000));
    const useYears = endTs - startTs > 365 * 86400 && years.length;
    (useYears ? years : x.ticks(small ? 3 : 6)).forEach(time => label(d3.utcFormat(useYears ? "%Y" : "%b %y")(time), x(time), height - 6, muted, 12).attr("text-anchor", "middle"));
  } else {
    label(ordering.extremes[0], left, height - 6, "#777f8a", 11);
    label(ordering.extremes[1], right, height - 6, "#777f8a", 11).attr("text-anchor", "end");
  }
}
onMounted(() => { resizeObserver = new ResizeObserver(draw); resizeObserver.observe(chartRef.value); });
onBeforeUnmount(() => resizeObserver?.disconnect());
watch(() => [props.rows, props.cycleRows, props.notionalUsd, props.underlying, order.value], draw, { flush: "post" });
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
    </div>
    <div ref="chartRef" class="greekChart"></div>
  </div>
</template>
<style scoped>
.attributionLayout { display: flex; flex-direction: column; flex: 1; min-width: 0; min-height: 540px; }
.orderToolbar { display: flex; flex: none; justify-content: center; align-items: center; gap: 12px; min-height: 32px; margin-bottom: 12px; }
.orderLabel { font-size: 12px; color: #6f7783; margin-right: 4px; }
.orderToolbar button { font: inherit; font-size: 12px; color: #989da7; border: 0; background: transparent; padding: 6px 8px; cursor: pointer; border-radius: 4px; transition: color 120ms ease; }
.orderToolbar button.active, .orderToolbar button:hover { color: #f1f2f5; }
.orderToolbar button:focus-visible { outline: none; background: #ffffff0d; color: #f1f2f5; }
.greekChart { display: flex; flex: 1; min-width: 0; min-height: 480px; position: relative; }
@media(max-width: 600px) { .orderToolbar { flex-wrap: wrap; gap: 4px; } .orderToolbar button { font-size: 11px; padding-inline: 6px; } }
@media(prefers-reduced-motion: reduce) { .orderToolbar button { transition: none; } }
.greekChart :deep(svg) { display: block; width: 100%; height: 100%; }
.greekChart :deep(rect:focus-visible) { outline: 1px solid #989da7; outline-offset: 1px; }
</style>
