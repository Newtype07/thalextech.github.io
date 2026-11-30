<script setup>
import "./sweepChart.css";
import { createSweepColors, DEFAULT_SWEEP_COLOR } from "../lib/sweepColors.js";
import * as d3 from "d3";
import { computed, onMounted, ref, watch } from "vue";
import { buildStrikeDeltaSweep } from "../lib/strikeDeltaSweep.js";
import { formatPnlUsd } from "../lib/formatPnlUsd.js";
import { appendSweepReadout, sweepPerformance } from "../lib/sweepReadout.js";
import { useSweepTypography } from "../lib/sweepTypography.js";
import { exportTitledChart } from "../lib/exportTitledChart.js";

const props = defineProps({ colorBy: { type: String, default: DEFAULT_SWEEP_COLOR }, rows: { type: Array, default: () => [] } });
const emit = defineEmits(["select", "inspect"]);
const chartRef = ref(null);
const fitTypography = useSweepTypography(chartRef);
const strikeModel = computed(() => buildStrikeDeltaSweep(props.rows));
let activeDelta;
const deltaLabel = value => `${d3.format('.2f')(value)}Δ`;
function draw() {
  const host = chartRef.value;
  if (!host) return;
  host.replaceChildren();
  const { petals, bestReturn, totalVolatility, unavailable } = strikeModel.value;
  const svg = d3.select(host).append("svg").attr("viewBox", "-10 164 820 420")
    .attr("font-family", '"Helvetica Neue", Helvetica, Arial, sans-serif')
    .attr("role", "img").attr("aria-label", "Strike delta sweep. Petal length is mean weekly P&L; angular width is proportional to weekly P&L standard deviation. Colour shows the selected metric. The white arc marks the best mean P&L; dark caps show shortfall. Select a petal to apply its delta.");
  const text = (parent, value, x, y, color = "#989da7", size = 18) => parent.append("text")
    .attr("x", x).attr("y", y).attr("text-anchor", "middle").attr("fill", color).attr("font-size", size).text(value);
  if (!petals.length || !totalVolatility) {
    text(svg, petals.length ? "All settings have zero measured weekly volatility" : "At least two completed observations per delta are needed", 400, 400);
    return;
  }
  const cx = 400, cy = 565, inner = 86, outer = 340;
  const plot = svg.append("g").attr("transform", `translate(${cx},${cy})`);
  const lo = Math.min(0, d3.min(petals, row => row.meanPnl));
  const hi = Math.max(0, bestReturn.meanPnl);
  if (unavailable.length || lo < 0) {
    svg.attr("viewBox", unavailable.length && lo < 0 ? "-10 164 820 472" : "-10 164 820 448");
  }
  const radius = d3.scaleLinear().domain(lo === hi ? [0, 1] : [lo, hi]).range([inner, outer]);
  const zero = radius(0), bestRadius = radius(bestReturn.meanPnl);
  const colors = createSweepColors(props.rows, props.colorBy);
  const best = colors.best(petals) ?? bestReturn;
  const arc = d3.arc();
  // Dark caps and filled petals use the very same radial and angular scales.
  for (const row of petals) {
    const tip = radius(row.meanPnl);
    plot.append("path").attr("d", arc({ ...row, innerRadius: Math.min(zero, bestRadius), outerRadius: Math.max(zero, bestRadius) }))
      .attr("fill", "#15191e").attr("stroke", "#090b0e").attr("stroke-width", 1.2);
    if (row.volatility > 0) {
      plot.append("path").attr("d", arc({ ...row, innerRadius: Math.min(zero, tip), outerRadius: Math.max(zero, tip) }))
        .attr("fill", colors.color(row))
        .attr("stroke", "#090b0e").attr("stroke-width", 1.2);
    } else {
      // A zero-volatility setting has no angular width; keep it as a spoke.
      plot.append("line").attr("x1", Math.sin(row.startAngle) * zero).attr("y1", -Math.cos(row.startAngle) * zero)
        .attr("x2", Math.sin(row.startAngle) * tip).attr("y2", -Math.cos(row.startAngle) * tip)
        .attr("stroke", colors.color(row)).attr("stroke-width", 1);
    }
    const center = (row.startAngle + row.endAngle) / 2;
    const labelRadius = outer + 38;
    text(plot, deltaLabel(row.delta), Math.sin(center) * labelRadius, -Math.cos(center) * labelRadius + 5, "#a3a9b3", 19);
  }
  plot.append("path").attr("d", arc({ innerRadius: bestRadius, outerRadius: bestRadius, startAngle: -Math.PI / 2, endAngle: Math.PI / 2 }))
    .attr("fill", "none").attr("stroke", "#f0f1f3").attr("stroke-width", 1.2);
  if (lo < 0) {
    plot.append("path").attr("d", arc({ innerRadius: zero, outerRadius: zero, startAngle: -Math.PI / 2, endAngle: Math.PI / 2 }))
      .attr("fill", "none").attr("stroke", "#989da7").attr("stroke-opacity", .5).attr("stroke-dasharray", "2 4");
    text(svg, "Losses extend inward from the dashed $0 arc", cx, cy + 31, "#a3a9b3", 18);
  }
  plot.append("line").attr("x1", -outer - 16).attr("x2", outer + 16).attr("y1", 0).attr("y2", 0)
    .attr("stroke", "#414650").attr("stroke-width", .7);
  const selection = plot.append("path").attr("fill", "#ffffff").attr("fill-opacity", .06).attr("pointer-events", "none");
  const readout = appendSweepReadout(plot, { y: -29 });
  function inspect(row) {
    emit("inspect", row);
    readout(deltaLabel(row.delta), row);
    selection.attr("d", arc({ ...row, innerRadius: inner, outerRadius: outer }));
  }
  const showBest = () => { activeDelta = undefined; inspect(best); };
  inspect(petals.find(row => row.delta === activeDelta) ?? best);
  svg.on("pointerleave", showBest).on("focusout", event => { if (!host.contains(event.relatedTarget)) showBest(); });
  petals.forEach((row, index) => {
    const detail = `${deltaLabel(row.delta)} · ${sweepPerformance(row, { compact: false }).join(" · ")} · mean weekly P&L ${formatPnlUsd(row.meanPnl)} · weekly volatility ${formatPnlUsd(row.volatility)} · shortfall ${formatPnlUsd(bestReturn.meanPnl - row.meanPnl)}/wk`;
    plot.append("path").attr("d", arc({ startAngle: row.startAngle - (row.volatility === 0 ? .01 : 0), endAngle: row.endAngle + (row.volatility === 0 ? .01 : 0), innerRadius: inner, outerRadius: outer }))
      .attr("fill", "transparent").attr("role", "button").attr("tabindex", 0).attr("data-petal", index)
      .attr("aria-label", `${detail}. Apply result.`)
      .style("cursor", "pointer").on("pointermove focus", () => { activeDelta = row.delta; inspect(row); })
      .on("click", () => emit("select", row))
      .on("keydown", event => {
        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); emit("select", row); }
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          event.preventDefault();
          const next = (index + (event.key === "ArrowRight" ? 1 : petals.length - 1)) % petals.length;
          plot.select(`[data-petal="${next}"]`).node()?.focus();
        }
      }).append("title").text(detail);
  });
  if (unavailable.length) text(svg, `${unavailable.length} settings lack enough observations to estimate volatility`, cx, cy + (lo < 0 ? 55 : 31), "#a3a9b3", 18);
  fitTypography();
}
onMounted(draw);
watch(() => [props.rows, props.colorBy], ([, colorBy], [, previous]) => {
  if (colorBy !== previous) activeDelta = undefined;
  draw();
}, { flush: "post" });
function exportPng(options = {}) {
  exportTitledChart({ ...options, svgEl: chartRef.value?.querySelector("svg"), background: "#090b0e" });
}
defineExpose({ exportPng });
</script>

<template>
  <section class="petalLayout sweepChartLayout" aria-label="Strike delta sweep">
    <div ref="chartRef" class="petalCanvas sweepChartCanvas"></div>
  </section>
</template>
<style scoped>
.petalLayout { width: 100%; display: flex; flex-direction: column; align-items: center; }
p { margin: 0 12px 8px; font-size: 12px; text-align: center; color: #7c838e; line-height: 1.6; }
.petalCanvas :deep(svg) { display: block; width: 100%; height: auto; }
.petalCanvas :deep(path:focus) { outline: none; }
@media(max-width: 600px) { p { font-size: 11px; } }
</style>
