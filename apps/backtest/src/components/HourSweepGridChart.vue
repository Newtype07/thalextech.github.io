<script setup>
import "./sweepChart.css";
import { createSweepColors, DEFAULT_SWEEP_COLOR } from "../lib/sweepColors.js";
import * as d3 from "d3";
import { onMounted, ref, watch } from "vue";
import { WEEKDAY_HOUR_GRID } from "../lib/weekdayHourSweep.js";
import { appendSweepReadout, sweepPerformance } from "../lib/sweepReadout.js";
import { useSweepTypography } from "../lib/sweepTypography.js";
import { exportTitledChart } from "../lib/exportTitledChart.js";


const props = defineProps({
  colorBy: { type: String, default: DEFAULT_SWEEP_COLOR },
  rows: { type: Array, default: () => [] },
  grid: { type: Object, default: null },
});
const emit = defineEmits(["select", "inspect"]);
const chartRef = ref(null);
const fitTypography = useSweepTypography(chartRef);
let activeKey;
const hourLabel = hour => `${String(hour).padStart(2, "0")}:00`;

let updateResults;
function mountGrid() {
  const host = chartRef.value;
  if (!host) return;
  host.replaceChildren();
  const { rings, label: gridLabel, buildCells, sectorCount, sectorLabel, sectorAxisLabel, sectorAxisStep } = props.grid ?? WEEKDAY_HOUR_GRID;
  const sectors = sectorCount ?? 24;
  const sectorText = sectorLabel ?? hourLabel;
  const axisText = sectorAxisLabel ?? (sector => String(sector).padStart(2, "0"));
  const axisStep = sectorAxisStep ?? 3;
  let best;
  const cx = 400, cy = 390, inner = 92, outer = 320;
  const gap = .46, step = (Math.PI * 2 - gap) / sectors, ringWidth = (outer - inner) / rings.length;
  const svg = d3.select(host).append("svg").attr("viewBox", "44 35 712 720")
    .attr("font-family", '"Helvetica Neue", Helvetica, Arial, sans-serif')
    .attr("role", "img");
  const plot = svg.append("g").attr("transform", `translate(${cx},${cy})`);
  const label = (value, x, y, fill) => plot.append("text")
    .attr("x", x).attr("y", y).attr("fill", fill).attr("font-size", 16).attr("text-anchor", "middle").text(value);
  const arc = d3.arc();
  const position = cell => ({ startAngle: gap / 2 + cell.hour * step,
    endAngle: gap / 2 + (cell.hour + 1) * step,
    innerRadius: inner + cell.ring * ringWidth, outerRadius: inner + (cell.ring + 1) * ringWidth });
  const setting = cell => `${rings[cell.ring].label} ${sectorText(cell.hour)}`;
  const describe = cell => `${setting(cell)} UTC · ${cell.result ? sweepPerformance(cell.result, { compact: false }).join(" · ") : "Awaiting result"}`;
  const paths = plot.append("g").selectAll("path").data(buildCells([])).join("path")
    .attr("d", cell => arc(position(cell)))
    .attr("stroke", "#090b0e")
    .attr("data-cell", cell => cell.key).attr("role", "button")
    .attr("aria-disabled", true);
  paths.append("title");
  rings.forEach((option, ring) => {
    label(option.label, 0, -(inner + (ring + .5) * ringWidth) + 4, "#989da7").attr("data-sweep-row-label", "");
  });
  for (let hour = 0; hour < sectors; hour += axisStep) {
    const angle = gap / 2 + (hour + .5) * step;
    label(axisText(hour), Math.sin(angle) * (outer + 20), -Math.cos(angle) * (outer + 20) + 6, "#989da7");
  }
  const readout = appendSweepReadout(plot);
  const selection = plot.append("path").attr("fill", "#ffffff").attr("fill-opacity", .08).attr("pointer-events", "none");
  function inspect(cell, overview = false) {
    emit("inspect", cell?.result);
    readout(cell ? setting(cell) : "Awaiting results", cell?.result);
    selection.attr("d", !overview && cell?.result ? arc(position(cell)) : null);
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
        const ring = rings[(cell.ring + direction[0] + rings.length) % rings.length].value;
        const hour = (cell.hour + direction[1] + sectors) % sectors;
        plot.select(`[data-cell="${ring}-${hour}"]`).node()?.focus();
      }
    });
  function showBest() { activeKey = undefined; inspect(best, true); }
  updateResults = () => {
    const cells = buildCells(props.rows);
    const colors = createSweepColors(props.rows, props.colorBy);
    svg.attr("aria-label", `${gridLabel} sweep in UTC. Color by ${colors.label}.`);
    paths.each(function(previous, index) {
      const cell = cells[index];
      const path = d3.select(this).datum(cell);
      const fill = colors.color(cell.result);
      if (this.getAttribute("fill") !== fill) path.attr("fill", fill);
      if (previous.result === cell.result && this.getAttribute("aria-label") != null) return;
      const description = describe(cell);
      path.attr("tabindex", cell.result ? 0 : null).attr("aria-disabled", !cell.result)
        .attr("aria-label", cell.result ? `${description}. Apply result.` : description)
        .style("cursor", cell.result ? "pointer" : "default");
      this.children[0].textContent = description;
    });
    const valid = cells.filter(cell => cell.result);
    best = colors.best(valid, cell => cell.result) ?? valid[0];
    const selected = cells.find(cell => cell.key === activeKey);
    if (selected) inspect(selected);
    else showBest();
  };
  svg.on("pointerleave", showBest).on("focusout", event => {
    if (!host.contains(event.relatedTarget)) showBest();
  });
  fitTypography();
}
function draw() {
  if (!updateResults) mountGrid();
  updateResults?.();
}
onMounted(draw);
watch(() => [props.rows, props.colorBy, props.grid], ([, colorBy, grid], [, previousColor, previousGrid]) => {
  if (grid !== previousGrid) updateResults = undefined;
  if (grid !== previousGrid || colorBy !== previousColor) activeKey = undefined;
  draw();
}, { flush: "post" });
function exportPng(options = {}) {
  const svgEl = chartRef.value?.querySelector("svg");
  exportTitledChart({ ...options, svgEl, background: "#090b0e" });
}
defineExpose({ exportPng });
</script>

<template>
  <section class="ringLayout sweepChartLayout" :aria-label="`${(grid ?? WEEKDAY_HOUR_GRID).label} sweep`">
    <div ref="chartRef" class="ringCanvas sweepChartCanvas"></div>
  </section>
</template>

<style scoped>
.ringLayout { width: 100%; display: flex; flex-direction: column; align-items: center; }
.ringCanvas :deep(svg) { display: block; width: 100%; height: auto; }
.ringCanvas :deep(path:focus) { outline: none; }
</style>
