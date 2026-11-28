<script setup>
import * as d3 from "d3";
import { computed, onMounted, ref, watch } from "vue";
import { buildWeekdayHourSweep, SWEEP_WEEKDAYS } from "../lib/weekdayHourSweep.js";
import { formatPnlUsd } from "../lib/formatPnlUsd.js";
import { exportTitledChart } from "../lib/exportTitledChart.js";

import StyledSelectMenu from "./StyledSelectMenu.vue";

const colorBy = ref("sharpe");
const colorOptions = [{value:"sharpe",label:"Sharpe"},{value:"meanPnl",label:"Mean P&L"},{value:"medianPnl",label:"Median P&L"},{value:"volatility",label:"Volatility"}];
const metricLabel = computed(() => colorOptions.find(option => option.value === colorBy.value).label);
const metricValue = result => result?.[colorBy.value];
const formatMetric = value => Number.isFinite(value) ? colorBy.value === "sharpe" ? d3.format(".2f")(value) : formatPnlUsd(value, {compact:true}) : "—";

const props = defineProps({ rows: { type: Array, default: () => [] } });
const emit = defineEmits(["select"]);
const chartRef = ref(null);
let activeKey = "5-8";
const hourLabel = hour => `${String(hour).padStart(2, "0")}:00`;

function draw() {
  const host = chartRef.value;
  if (!host) return;
  host.replaceChildren();
  const cells = buildWeekdayHourSweep(props.rows);
  const valid = cells.filter(cell => cell.result);
  const means = valid.map(cell => metricValue(cell.result)).filter(Number.isFinite);
  const lo = d3.min(means) ?? 0, hi = d3.max(means) ?? 0;
  const mid = d3.median(means) ?? 0;
  const color = lo === hi ? () => "#c5cbd1"
    : d3.scaleDiverging(t => d3.interpolateRdBu(.12 + .76 * (colorBy.value === "volatility" ? 1 - t : t))).domain([lo, mid, hi]).clamp(true);
  const size = 800, cx = 400, cy = 365, inner = 92, outer = 320;
  const gap = .46, step = (Math.PI * 2 - gap) / 24, ringWidth = (outer - inner) / 7;
  const svg = d3.select(host).append("svg").attr("viewBox", `0 0 ${size} 780`)
    .attr("font-family", '"Helvetica Neue", Helvetica, Arial, sans-serif')
    .attr("role", "img").attr("aria-label", `Weekday and entry hour sweep in UTC. Color by ${metricLabel.value}.`);
  const plot = svg.append("g").attr("transform", `translate(${cx},${cy})`);
  const text = (parent, value, x, y, fill = "#989da7", fontSize = 11) => parent.append("text")
    .attr("x", x).attr("y", y).attr("fill", fill).attr("font-size", fontSize).attr("text-anchor", "middle").text(value);
  const arc = d3.arc();
  const position = cell => ({ startAngle: gap / 2 + cell.hour * step,
    endAngle: gap / 2 + (cell.hour + 1) * step,
    innerRadius: inner + cell.ring * ringWidth, outerRadius: inner + (cell.ring + 1) * ringWidth });
  const paths = plot.append("g").selectAll("path").data(cells).join("path")
    .attr("d", cell => arc(position(cell)))
    .attr("fill", cell => Number.isFinite(metricValue(cell.result)) ? color(metricValue(cell.result)) : "#191d23")
    .attr("stroke", "#090b0e").attr("stroke-width", 1)
    .attr("data-cell", cell => cell.key).attr("role", "button")
    .attr("tabindex", cell => cell.result ? 0 : null).attr("aria-disabled", cell => !cell.result)
    .attr("aria-label", cell => `${cell.dayLabel} ${hourLabel(cell.hour)} UTC · ${cell.result ? `${metricLabel.value} ${formatMetric(metricValue(cell.result))}. Apply result.` : 'awaiting result'}`)
    .style("cursor", cell => cell.result ? "pointer" : "default");
  paths.append("title").text(cell => `${cell.dayLabel} ${hourLabel(cell.hour)} UTC · ${cell.result ? `${metricLabel.value} ${formatMetric(metricValue(cell.result))}` : 'awaiting result'}`);
  SWEEP_WEEKDAYS.forEach((day, ring) => text(plot, day.label, 0, -(inner + (ring + .5) * ringWidth) + 4, "#a0a6af", 10));
  for (let hour = 0; hour < 24; hour += 3) {
    const angle = gap / 2 + (hour + .5) * step;
    text(plot, String(hour).padStart(2, "0"), Math.sin(angle) * (outer + 20), -Math.cos(angle) * (outer + 20) + 4, "#a0a6af", 11);
  }
  const primary = text(plot, "", 0, 2, "#f0f1f3", 22);
  const secondary = text(plot, "", 0, 23, "#989da7", 11);
  const marker = plot.append("circle").attr("r", 4).attr("fill", "#090b0e").attr("stroke", "#f0f1f3").attr("stroke-width", 1.3).attr("pointer-events", "none");
  const footer = text(svg, "", cx, 751, "#858c97", 11);
  function inspect(cell) {
    activeKey = cell.key;
    primary.text(`${cell.dayLabel} ${hourLabel(cell.hour)}`);
    secondary.text(cell.result ? `${metricLabel.value} ${formatMetric(metricValue(cell.result))}` : "Awaiting result");
    const [px, py] = arc.centroid(position(cell));
    marker.attr("cx", px).attr("cy", py).attr("visibility", cell.result ? "visible" : "hidden");
    footer.text(cell.result ? `${cell.result.observations} observations · UTC · click to apply day and hour` : "No result for this day and hour yet");
  }
  paths.on("pointerenter focus", (_, cell) => inspect(cell))
    .on("click", (_, cell) => { if (cell.result) emit("select", cell.result); })
    .on("keydown", (event, cell) => {
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); if (cell.result) emit("select", cell.result); }
      const directions = { ArrowRight: [0, 1], ArrowLeft: [0, -1], ArrowUp: [1, 0], ArrowDown: [-1, 0] };
      const direction = directions[event.key];
      if (direction) {
        event.preventDefault();
        const day = SWEEP_WEEKDAYS[(cell.ring + direction[0] + 7) % 7].value;
        const hour = (cell.hour + direction[1] + 24) % 24;
        plot.select(`[data-cell="${day}-${hour}"]`).node()?.focus();
      }
    });
  const selected = cells.find(cell => cell.key === activeKey && cell.result)
    ?? d3.greatest(valid, cell => colorBy.value === "volatility" ? -metricValue(cell.result) : metricValue(cell.result)) ?? cells[0];
  inspect(selected);
  // The discrete legend states actual P&L values, including all-positive sweeps.
  const legendWidth = 240, legendLeft = cx - legendWidth / 2, legendY = 711;
  for (let index = 0; index < 9; index++) {
    svg.append("rect").attr("x", legendLeft + index * legendWidth / 9).attr("y", legendY)
      .attr("width", legendWidth / 9 - 1).attr("height", 6).attr("fill", color(lo + (hi - lo) * index / 8));
  }
  text(svg, formatMetric(lo), legendLeft - 10, legendY + 6, "#858c97", 10).attr("text-anchor", "end");
  text(svg, formatMetric(hi), legendLeft + legendWidth + 10, legendY + 6, "#858c97", 10).attr("text-anchor", "start");
}
onMounted(draw);
watch(() => [props.rows, colorBy.value], draw, { flush: "post" });
function exportPng(options = {}) {
  const svgEl = chartRef.value?.querySelector("svg");
  exportTitledChart({ ...options, svgEl, background: "#090b0e", subtitle: `Color by ${metricLabel.value}` });
}
defineExpose({ exportPng });
</script>

<template>
  <section class="ringLayout" aria-label="Entry hour by weekday sweep">
    <header class="colorControl"><StyledSelectMenu v-model="colorBy" label="Color by" :options="colorOptions" /></header>
    <div ref="chartRef" class="ringCanvas"></div>
  </section>
</template>

<style scoped>
.ringLayout { width: 100%; display: flex; flex-direction: column; align-items: center; }
.colorControl { flex: none; margin-bottom: 12px; position: relative; z-index: 2; }
.ringCanvas { width: min(100%, 820px, max(420px, calc(100dvh - 180px))); }
.ringCanvas :deep(svg) { display: block; width: 100%; height: auto; }
.ringCanvas :deep(path:focus) { outline: none; }
@media(max-width: 600px) { .ringCanvas { width: 100%; } }
</style>
