<script setup>
import "./sweepChart.css";
import { createSweepColors, DEFAULT_SWEEP_COLOR } from "../lib/sweepColors.js";
import * as d3 from "d3";
import { computed, onMounted, ref, watch } from "vue";
import { buildHedgeSweep } from "../lib/hedgeSweep.js";
import { appendSweepReadout, sweepPerformance } from "../lib/sweepReadout.js";
import { useSweepTypography } from "../lib/sweepTypography.js";
import { exportTitledChart } from "../lib/exportTitledChart.js";

const props = defineProps({ colorBy: { type: String, default: DEFAULT_SWEEP_COLOR }, rows: { type: Array, default: () => [] } });
const emit = defineEmits(["select", "inspect"]);
const chartRef = ref(null);
const fitTypography = useSweepTypography(chartRef);
const petals = computed(() => buildHedgeSweep(props.rows));
let activeKey;

function draw() {
  const host = chartRef.value;
  if (!host) return;
  host.replaceChildren();
  const slots = petals.value;
  if (!slots.length) return;
  const results = slots.filter(row => row.observations > 0);
  const cx = 400, cy = 390, inner = 84, outer = 340;
  const min = Math.min(0, d3.min(results, row => row.meanPnl) ?? 0);
  const max = Math.max(0, d3.max(results, row => row.meanPnl) ?? 0);
  const radius = d3.scaleLinear().domain(min === max ? [0, 1] : [min, max]).range([inner, 296]);
  const baseline = radius(0);
  const median = d3.median(results, row => row.meanPnl);
  const colors = createSweepColors(props.rows, props.colorBy);
  const svg = d3.select(host).append("svg").attr("viewBox", "46 40 708 700")
    .attr("role", "img").attr("aria-label", "Delta hedge sweep dial")
    .attr("font-family", '"Helvetica Neue", Helvetica, Arial, sans-serif');
  const plot = svg.append("g").attr("transform", `translate(${cx},${cy})`);
  const tau = Math.PI * 2, step = tau / slots.length;
  const arc = d3.arc();
  const petalGroup = plot.append("g");
  slots.forEach((row, index) => {
    const angle = index * step;
    const r = row.observations > 0 ? radius(row.meanPnl) : baseline;
    const shape = { startAngle: angle - step / 2, endAngle: angle + step / 2,
      innerRadius: Math.min(baseline, r), outerRadius: Math.max(baseline, r) };
    if (row.observations > 0) petalGroup.append("path").attr("d", arc(shape))
      .attr("fill", colors.color(row))
      .attr("stroke", "#090b0e").attr("stroke-width", 1.2);
    plot.append("text")
      .attr("x", Math.sin(angle) * (outer - 23)).attr("y", -Math.cos(angle) * (outer - 23) + 4)
      .attr("fill", "#989da7").attr("font-size", 16).attr("text-anchor", "middle")
      .text(row.label);
  });
  if (min < 0) plot.append("circle").attr("r", baseline).attr("fill", "none")
    .attr("stroke", "#737b87").attr("stroke-opacity", .45).attr("stroke-width", .65);
  if (Number.isFinite(median)) plot.append("circle").attr("r", radius(median)).attr("fill", "none")
    .attr("stroke", "#d8dde5").attr("stroke-opacity", .65).attr("stroke-width", .75).attr("stroke-dasharray", "1.5 4");
  const readout = appendSweepReadout(plot, { y: 9 });
  const selection = plot.append("path").attr("fill", "#ffffff").attr("fill-opacity", .08).attr("pointer-events", "none");
  function inspect(index, inspecting = false) {
    const row = slots[index];
    emit("inspect", row?.observations ? row : null);
    readout(row?.label ?? "No results", row?.observations ? row : null);
    selection.attr("d", inspecting && row?.observations ? arc({ startAngle: index * step - step / 2, endAngle: index * step + step / 2, innerRadius: inner, outerRadius: outer - 40 }) : null);
  }
  const best = colors.best(results) ?? results[0];
  const bestIndex = Math.max(0, slots.findIndex(row => row.key === best?.key));
  const showBest = () => { activeKey = undefined; inspect(bestIndex); };
  const activeIndex = slots.findIndex(row => row.key === activeKey);
  inspect(activeIndex >= 0 ? activeIndex : bestIndex, activeIndex >= 0);
  svg.on("pointerleave", showBest).on("focusout", event => {
    if (!host.contains(event.relatedTarget)) showBest();
  });
  slots.forEach((row, index) => {
    const description = `${row.label} · ${row.observations > 0 ? sweepPerformance(row, { compact: false }).join(" · ") : "Awaiting result"}`;
    const apply = () => { if (row.observations > 0) emit("select", row); };
    const target = plot.append("path").attr("d", arc({ startAngle: index * step - step / 2, endAngle: index * step + step / 2, innerRadius: inner, outerRadius: outer - 8 }))
      .attr("fill", "transparent").attr("tabindex", row.observations > 0 ? 0 : null).attr("role", "button")
      .attr("aria-disabled", !row.observations).attr("aria-label", row.observations > 0 ? `${description}. Apply result.` : description)
      .style("cursor", row.observations > 0 ? "pointer" : "default")
      .on("pointermove focus", () => { activeKey = row.key; inspect(index, true); })
      .on("pointerleave blur", showBest)
      .on("click", apply)
      .on("keydown", event => {
        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); apply(); }
        if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
          event.preventDefault();
          const next = (index + (event.key === "ArrowRight" ? 1 : slots.length - 1)) % slots.length;
          plot.select(`[data-slot="${next}"]`).node()?.focus();
        }
      }).attr("data-slot", index);
    target.append("title").text(description);
  });
  fitTypography();
}
onMounted(draw);
watch(() => [props.rows, props.colorBy], ([, colorBy], [, previous]) => {
  if (colorBy !== previous) activeKey = undefined;
  draw();
}, { flush: "post" });
function exportPng(options = {}) {
  const svgEl = chartRef.value?.querySelector("svg");
  exportTitledChart({ ...options, svgEl, background: "#090b0e" });
}
defineExpose({ exportPng });
</script>

<template>
  <section class="dialLayout sweepChartLayout" aria-label="Delta hedge sweep dial">
    <div ref="chartRef" class="dialCanvas sweepChartCanvas"></div>
  </section>
</template>

<style scoped>
.dialLayout { width: 100%; display: flex; flex-direction: column; align-items: center; }
.dialCanvas :deep(svg) { display: block; width: 100%; height: auto; }
.dialCanvas :deep(path:focus) { outline: none; }
</style>
