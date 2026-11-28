<script setup>
import * as d3 from "d3";
import { onMounted, onUnmounted, ref, useId, watch } from "vue";
import { exportTitledChart } from "../lib/exportTitledChart.js";
import { formatPnlUsd } from "../lib/formatPnlUsd.js";
import { pnlBarSlots } from "../lib/pnlBarSlots.js";
import { equityDrawdown } from "../lib/equityDrawdown.js";

const props = defineProps({
  rows: { type: Array, default: () => [] },
  granularity: { type: String, default: "cycle" },
  startingNotionalLabel: { type: String, default: "" },
  highlightDrawdown: Boolean,
  drawdownInterval: Object,
  updating: Boolean,
  activeCycle: { type: Object, default: null },
});
const emit = defineEmits(["preview", "preview-end"]);
const chartRef = ref(null);
const barClipPrefix = useId();
const FONT = '"Helvetica Neue", Helvetica, Arial, sans-serif';
const usd = formatPnlUsd;
const compactUsd = value => formatPnlUsd(value, { compact: true });
const date = d3.utcFormat("%d %b %Y");
const entryDate = row => new Date(row.entryTime);
const pointDate = row => new Date(row.exitTime || row.entryTime);

function draw() {
  const element = chartRef.value;
  if (!element) return;
  element.replaceChildren();
  const rows = props.rows.filter(r => Number.isFinite(r.endingEquityUsd))
    .slice().sort((a, b) => entryDate(a) - entryDate(b));
  const { width: measuredWidth, height: measuredHeight } = element.getBoundingClientRect();
  const width = Math.max(280, measuredWidth);
  const height = Math.max(300, measuredHeight);
  const small = width < 600;
  const left = small ? 62 : 74;
  const right = width - (small ? 68 : 105);
  const top = 22;
  const equityBottom = height * .72;
  const barZero = height * .86;
  const barRadius = height * .075;
  const svg = d3.select(element).append("svg")
    .attr("viewBox", `0 0 ${width} ${height}`).attr("width", "100%").attr("height", "100%")
    .attr("font-family", FONT).attr("role", "group")
    .attr("aria-label", `${props.granularity === "daily" ? "Daily" : "Per-cycle"} PnL bars and cumulative PnL. Bars use an independent dollar scale.`);
  if (!rows.length) {
    svg.append("text").attr("x", width / 2).attr("y", height / 2).attr("text-anchor", "middle")
      .attr("fill", "#898e97").attr("font-size", 13).text("No completed cycles in this period");
    return;
  }
  const start = entryDate(rows[0]);
  const end = pointDate(rows.at(-1));
  const x = d3.scaleUtc().domain([start, end > start ? end : new Date(+start + 86400000)]).range([left, right]);
  const [min, max] = d3.extent([0, ...rows.map(r => r.endingEquityUsd)]);
  const span = max - min || 1;
  const y = d3.scaleLinear().domain([min - span * .025, max + span * .08]).range([equityBottom, top]);
  const points = [{ time: start, value: 0 }, ...rows.map(r => ({ time: pointDate(r), value: r.endingEquityUsd }))];
  const line = d3.line().x(p => x(p.time)).y(p => y(p.value)).curve(d3.curveStepAfter);
  const localDrawdown = equityDrawdown(rows);
  const dd = props.drawdownInterval !== undefined ? props.drawdownInterval : (localDrawdown.troughIndex >= 0 ? {
    amount: localDrawdown.amount,
    start: localDrawdown.peakIndex < 0 ? start : pointDate(rows[localDrawdown.peakIndex]),
    end: pointDate(rows[localDrawdown.troughIndex]),
  } : null);
  svg.append("path").datum(points).attr("d", line).attr("fill", "none").attr("stroke", "#f0f1f3").attr("stroke-width", 1.6);
  if (dd) {
    const ddStart = new Date(dd.start);
    const ddEnd = new Date(dd.end);
    const valueAt = time => points[Math.max(0, d3.bisector(p => p.time).right(points, time) - 1)].value;
    const segment = [{ time: ddStart, value: valueAt(ddStart) },
      ...points.filter(p => p.time > ddStart && p.time < ddEnd),
      { time: ddEnd, value: valueAt(ddEnd) }];
    svg.append("path").datum(segment)
      .attr("d", line).attr("fill", "none").attr("stroke", props.highlightDrawdown ? "#9297a0" : "#505256")
      .attr("stroke-width", props.highlightDrawdown ? 2.4 : 1.7);
  }
  const labels = svg.append("g").attr("font-size", small ? 11 : 13).attr("fill", "#898e97");
  const notionalLabel = labels.append("text").attr("x", left - 12).attr("y", y(0) + 4)
    .attr("text-anchor", "end").attr("fill", "#f0f1f3");
  notionalLabel.append("tspan").text(props.startingNotionalLabel.replace(/\s+notional$/, ""));
  if (props.startingNotionalLabel) notionalLabel.append("tspan")
    .attr("x", left - 12).attr("dy", small ? 12 : 14)
    .attr("font-size", small ? 8.5 : 9.5).text("notional");
  const last = points.at(-1);
  svg.append("circle").attr("cx", x(last.time)).attr("cy", y(last.value)).attr("r", 3).attr("fill", "#f0f1f3");
  svg.append("text").attr("x", right + 12).attr("y", y(last.value) + 5)
    .attr("font-size", small ? 13 : 17).attr("font-weight", 600).attr("fill", "#f0f1f3").text(compactUsd(last.value));
  const years = d3.utcYear.range(start, new Date(+end + 1));
  const ticks = years.length && +end - +start > 365 * 86400000 ? years : x.ticks(small ? 3 : 5);
  ticks.forEach(time => labels.append("text").attr("x", x(time)).attr("y", height - 12)
    .attr("text-anchor", "middle").text(d3.utcFormat(years.length && +end - +start > 365 * 86400000 ? "%Y" : "%b %y")(time)));

  // A separate symmetric scale keeps cycle gains/losses legible without
  // implying their heights share the cumulative PnL scale above.
  const magnitude = d3.max(rows, r => Math.abs(r.cyclePnlUsd || 0)) || 1;
  const barY = d3.scaleLinear().domain([-magnitude, magnitude]).range([barZero + barRadius, barZero - barRadius]);
  const positive = d3.scaleLinear().domain([0, magnitude]).range(["#c6dce9", "#4d88bd"]);
  const negative = d3.scaleLinear().domain([0, magnitude]).range(["#f3c9b8", "#a92832"]);

  const cursor = svg.append("g").attr("display", "none").attr("pointer-events", "none");
  const dot = cursor.append("circle").attr("r", 3).attr("fill", "#fff");
  const tip = cursor.append("g");
  tip.append("rect").attr("width", small ? 214 : 244).attr("height", 70).attr("rx", 6).attr("fill", "#15171b").attr("stroke", "#30343a");
  const tipDate = tip.append("text").attr("x", 12).attr("y", 19).attr("fill", "#949aa4").attr("font-size", 11);
  const tipEquity = tip.append("text").attr("x", 12).attr("y", 39).attr("fill", "#f0f1f3").attr("font-size", 13);
  const tipPnl = tip.append("text").attr("x", 12).attr("y", 57).attr("fill", "#b2b8c1").attr("font-size", 11);
  function inspect(row) {
    const cx = x(pointDate(row));
    cursor.attr("display", null).raise();
    dot.attr("cx", cx).attr("cy", y(row.endingEquityUsd));
    tip.attr("transform", `translate(${Math.max(0, Math.min(width - (small ? 216 : 246), cx + 14))},${Math.max(top, Math.min(equityBottom - 75, y(row.endingEquityUsd) - 80))})`);
    tipDate.text(date(pointDate(row)));
    tipEquity.text(`Cumulative PnL  ${usd(row.endingEquityUsd)}`);
    tipPnl.text(`${props.granularity === "daily" ? "Daily" : "Cycle"} PnL  ${usd(row.cyclePnlUsd || 0)}`);
  }
  svg.append("rect").attr("x", left).attr("y", top).attr("width", right - left).attr("height", equityBottom - top)
    .attr("fill", "transparent").on("pointermove", event => {
      const time = x.invert(d3.pointer(event)[0]);
      const index = d3.bisector(pointDate).center(rows, time);
      inspect(rows[index]);
    }).on("pointerleave", () => cursor.attr("display", "none"));
  const barClips = svg.append("defs");
  const slots = pnlBarSlots(rows, x, left, right);
  rows.forEach((row, index) => {
    const value = row.cyclePnlUsd || 0;
    const { left: hitLeft, right: hitRight } = slots[index];
    const barTop = Math.min(barZero, barY(value));
    const barHeight = Math.max(.7, Math.abs(barY(value) - barZero));
    const clipId = `${barClipPrefix}-bar-${index}`;
    // Clip the fill, border, and blur to this slot, including the hover stroke.
    barClips.append("clipPath").attr("id", clipId).append("rect")
      .attr("x", hitLeft).attr("y", barTop).attr("width", hitRight - hitLeft).attr("height", barHeight);
    svg.append("rect").datum(row).attr("class", "pnl-bar").attr("clip-path", `url(#${clipId})`)
      .attr("x", hitLeft).attr("y", barTop)
      .attr("width", hitRight - hitLeft).attr("height", barHeight)
      .attr("fill", value < 0 ? negative(-value) : positive(value)).attr("pointer-events", "none");
    function preview(event) {
      highlightBar(row);
      if (props.updating) return;
      if (props.granularity !== "cycle") { inspect(row); return; }
      cursor.attr("display", "none");
      const bounds = event.currentTarget.getBoundingClientRect();
      emit("preview", { row, anchor: { x: bounds.x + bounds.width / 2, y: bounds.y } });
    }
    svg.append("rect").attr("x", hitLeft).attr("y", barZero - barRadius)
      .attr("width", hitRight - hitLeft).attr("height", barRadius * 2).attr("fill", "transparent")
      .attr("tabindex", 0).attr("role", props.granularity === "daily" ? "img" : "button")
      .attr("aria-label", `${date(pointDate(row))}: ${usd(value)} ${props.granularity} PnL; cumulative PnL ${usd(row.endingEquityUsd)}${props.granularity === "cycle" ? "; preview weekly hedge PnL" : ""}`)
      .attr("aria-haspopup", props.granularity === "cycle" ? "dialog" : null)
      .style("cursor", "default")
      .on("pointerenter focus", preview)
      .on("pointerleave blur", () => { cursor.attr("display", "none"); highlightBar(props.activeCycle); emit("preview-end"); })
      .on("click", preview)
      .on("keydown", event => {
        if ((event.key === "Enter" || event.key === " ") && props.granularity === "cycle" && !props.updating) {
          event.preventDefault(); preview(event);
        }
      });
  });
  highlightBar(props.activeCycle);
  if (props.highlightDrawdown && dd) {
    const drawdownLabel = Number.isFinite(dd.notionalUsd) && dd.notionalUsd > 0
      ? d3.format(".1%")(dd.amount / dd.notionalUsd)
      : usd(dd.amount);
    svg.append("text").attr("x", (left + right) / 2).attr("y", 14).attr("text-anchor", "middle")
      .attr("fill", "#a7adb7").attr("font-size", small ? 10 : 12)
      .text(`Max drawdown ${drawdownLabel} · ${date(new Date(dd.start))} – ${date(new Date(dd.end))}`);
  }
}
// Highlight marks without rebuilding the SVG or moving keyboard focus.
function highlightBar(active) {
  const svg = d3.select(chartRef.value).select("svg");
  svg.classed("is-inspecting", Boolean(active));
  svg.selectAll(".pnl-bar").classed("is-active", row => row === active);
}
watch(() => props.activeCycle, highlightBar);
let resizeObserver;
onMounted(() => { resizeObserver = new ResizeObserver(draw); resizeObserver.observe(chartRef.value); });
onUnmounted(() => resizeObserver?.disconnect());
watch(() => [props.rows, props.granularity, props.startingNotionalLabel, props.highlightDrawdown, props.drawdownInterval, props.updating], draw);

function exportPng({
  filename = "backtest.png",
  scale = 4,
  padding = 24,
  title = "",
  subtitle = "",
  source = "",
  metrics = [],
  onBlob,
  onError,
} = {}) {
  const container = chartRef.value;
  const svgEl = container ? container.querySelector("svg") : null;
  exportTitledChart({
    svgEl,
    onBlob,
    onError,
    title,
    subtitle,
    source,
    metrics,
    filename,
    scale,
    padding,
    background: "#090b0e",
  });
}

defineExpose({ exportPng });
</script>
<template><div ref="chartRef" class="chart"></div></template>
<style scoped>
.chart { flex: 1; min-height: 300px; position: relative; display: flex; }
.chart :deep(svg) { display: block; width: 100%; height: 100%; overflow: visible; }
.chart :deep(rect[tabindex]) { outline: none; }
.chart :deep(.pnl-bar) { stroke: #000; stroke-width: .5; paint-order: fill stroke; transition: opacity 140ms ease, filter 140ms ease; }
.chart :deep(.is-inspecting .pnl-bar:not(.is-active)) { opacity: .6; }
.chart :deep(.pnl-bar.is-active) { stroke: #eff0f2; stroke-width: 3.2; paint-order: fill stroke; opacity: 1; filter: none; }
@media(prefers-reduced-motion: reduce) { .chart :deep(.pnl-bar) { transition: none; } }
</style>
