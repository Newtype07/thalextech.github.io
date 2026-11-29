<script setup>
import "./sweepChart.css";
import { createSweepColors, sweepMetricValue, formatSweepMetric, SWEEP_COLOR_OPTIONS } from "../lib/sweepColors.js";
import * as d3 from "d3";
import { computed, onMounted, ref, watch } from "vue";
import { buildWeekdayHourSweep, SWEEP_WEEKDAYS } from "../lib/weekdayHourSweep.js";
import { formatPnlUsd } from "../lib/formatPnlUsd.js";
import { exportTitledChart } from "../lib/exportTitledChart.js";


const props = defineProps({ colorBy: { type: String, default: "sharpe" }, rows: { type: Array, default: () => [] } });
const metricValue = result => sweepMetricValue(result, props.colorBy);
const metricLabel = computed(() => SWEEP_COLOR_OPTIONS.find(option => option.value === props.colorBy).label);
const formatMetric = value => formatSweepMetric(value, props.colorBy);
const emit = defineEmits(["select"]);
const chartRef = ref(null);
let activeKey;
const hourLabel = hour => `${String(hour).padStart(2, "0")}:00`;

function draw() {
  const host = chartRef.value;
  if (!host) return;
  host.replaceChildren();
  const cells = buildWeekdayHourSweep(props.rows);
  const valid = cells.filter(cell => cell.result);
  const colors = createSweepColors(props.rows, props.colorBy);
  const size = 800, cx = 400, cy = 390, inner = 92, outer = 320;
  const gap = .46, step = (Math.PI * 2 - gap) / 24, ringWidth = (outer - inner) / 7;
  const svg = d3.select(host).append("svg").attr("viewBox", `0 0 ${size} ${size}`)
    .attr("font-family", '"Helvetica Neue", Helvetica, Arial, sans-serif')
    .attr("role", "img").attr("aria-label", `Weekday and entry hour sweep in UTC. Color by ${metricLabel.value}.`);
  const plot = svg.append("g").attr("transform", `translate(${cx},${cy})`);
  const text = (parent, value, x, y, fill = "#989da7", fontSize = 13) => parent.append("text")
    .attr("x", x).attr("y", y).attr("fill", fill).attr("font-size", fontSize).attr("text-anchor", "middle").text(value);
  const arc = d3.arc();
  const position = cell => ({ startAngle: gap / 2 + cell.hour * step,
    endAngle: gap / 2 + (cell.hour + 1) * step,
    innerRadius: inner + cell.ring * ringWidth, outerRadius: inner + (cell.ring + 1) * ringWidth });
  const paths = plot.append("g").selectAll("path").data(cells).join("path")
    .attr("d", cell => arc(position(cell)))
    .attr("fill", cell => colors.color(cell.result))
    .attr("stroke", "#090b0e").attr("stroke-width", 1)
    .attr("data-cell", cell => cell.key).attr("role", "button")
    .attr("tabindex", cell => cell.result ? 0 : null).attr("aria-disabled", cell => !cell.result)
    .attr("aria-label", cell => `${cell.dayLabel} ${hourLabel(cell.hour)} UTC · ${cell.result ? `${metricLabel.value} ${formatMetric(metricValue(cell.result))}. Apply result.` : 'awaiting result'}`)
    .style("cursor", cell => cell.result ? "pointer" : "default");
  paths.append("title").text(cell => `${cell.dayLabel} ${hourLabel(cell.hour)} UTC · ${cell.result ? `${metricLabel.value} ${formatMetric(metricValue(cell.result))}` : 'awaiting result'}`);
  SWEEP_WEEKDAYS.forEach((day, ring) => text(plot, day.label, 0, -(inner + (ring + .5) * ringWidth) + 4, "#a0a6af", 12));
  for (let hour = 0; hour < 24; hour += 3) {
    const angle = gap / 2 + (hour + .5) * step;
    text(plot, String(hour).padStart(2, "0"), Math.sin(angle) * (outer + 20), -Math.cos(angle) * (outer + 20) + 4, "#a0a6af", 13);
  }
  const primary = text(plot, "", 0, 2, "#f0f1f3", 28);
  const secondary = text(plot, "", 0, 22, "#989da7", 11);
  const selection = plot.append("path").attr("fill", "#ffffff").attr("fill-opacity", .08).attr("pointer-events", "none");
  function inspect(cell, overview = false) {
    if (!cell) {
      primary.text('—');
      secondary.text('Awaiting results');
      selection.attr('d', null);
      return;
    }
    primary.text(`${cell.dayLabel} ${hourLabel(cell.hour)}`);
    secondary.text(overview ? `Best Sharpe ${formatSweepMetric(cell.result.sharpe, 'sharpe')}`
      : cell.result ? `${metricLabel.value} ${formatMetric(metricValue(cell.result))}` : "Awaiting result");
    selection.attr("d", !overview && cell.result ? arc(position(cell)) : null);
  }
  paths.on("pointermove focus", (_, cell) => { activeKey = cell.key; inspect(cell); })
    .on("pointerleave blur", () => showBest())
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
  const best = d3.greatest(valid.filter(cell => Number.isFinite(cell.result.sharpe)), cell => cell.result.sharpe);
  const showBest = () => { activeKey = undefined; inspect(best, true); };
  const selected = cells.find(cell => cell.key === activeKey);
  if (selected) inspect(selected);
  else showBest();
  svg.on("pointerleave", showBest).on("focusout", event => {
    if (!host.contains(event.relatedTarget)) showBest();
  });

}
onMounted(draw);
watch(() => [props.rows, props.colorBy], draw, { flush: "post" });
function exportPng(options = {}) {
  const svgEl = chartRef.value?.querySelector("svg");
  exportTitledChart({ ...options, svgEl, background: "#090b0e" });
}
defineExpose({ exportPng });
</script>

<template>
  <section class="ringLayout sweepChartLayout" aria-label="Entry hour by weekday sweep">
    <div ref="chartRef" class="ringCanvas sweepChartCanvas"></div>
  </section>
</template>

<style scoped>
.ringLayout { width: 100%; display: flex; flex-direction: column; align-items: center; }
.ringCanvas :deep(svg) { display: block; width: 100%; height: auto; }
.ringCanvas :deep(path:focus) { outline: none; }
</style>
