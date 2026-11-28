<script setup>
import * as d3 from "d3";
import { onMounted, ref, watch } from "vue";
import { buildEntryHourSweep, bestEntryHourByPnl } from "../lib/entryHourSweep.js";
import { formatPnlUsd } from "../lib/formatPnlUsd.js";
import { exportTitledChart } from "../lib/exportTitledChart.js";

const props = defineProps({ rows: { type: Array, default: () => [] } });
const emit = defineEmits(["select"]);
const chartRef = ref(null);
let activeHour;
const hourLabel = hour => `${String(hour).padStart(2, "0")}:00`;
const sharpeLabel = value => Number.isFinite(value) ? d3.format(".2f")(value) : "—";

function draw() {
  const host = chartRef.value;
  if (!host) return;
  host.replaceChildren();
  const hours = buildEntryHourSweep(props.rows);
  const results = hours.flatMap(hour => hour.result ? [hour.result] : []);
  const size = 800, cx = 400, cy = 390, outer = 340;
  const min = Math.min(0, d3.min(results, row => row.meanPnl) ?? 0);
  const max = Math.max(0, d3.max(results, row => row.meanPnl) ?? 0);
  // Negative results extend inward from the shared zero radius.
  const radius = d3.scaleLinear().domain(min === max ? [0, 1] : [min, max]).range([72, 296]);
  const baseline = radius(0);
  const median = d3.median(results, row => row.meanPnl);
  const sharpes = results.map(row => row.sharpe).filter(Number.isFinite);
  const lo = d3.min(sharpes) ?? 0, hi = d3.max(sharpes) ?? 0;
  const mid = d3.median(sharpes) ?? 0;
  const color = lo === hi ? () => "#a8bdd5" : d3.scaleDiverging(t => d3.interpolateRdBu(.12 + .76 * t)).domain([lo, mid, hi]).clamp(true);
  const svg = d3.select(host).append("svg").attr("viewBox", `0 0 ${size} ${size}`)
    .attr("role", "img").attr("aria-label", "Entry hour sweep in UTC. Petal length shows mean weekly P&L; red to blue shows relative Sharpe. Dashed ring shows median mean weekly P&L. Select an hour to apply its strategy.")
    .attr("font-family", '"Helvetica Neue", Helvetica, Arial, sans-serif');
  const plot = svg.append("g").attr("transform", `translate(${cx},${cy})`);
  const text = (parent, value, x, y, fill = "#989da7", fontSize = 11) => parent.append("text")
    .attr("x", x).attr("y", y).attr("fill", fill).attr("font-size", fontSize).attr("text-anchor", "middle").text(value);
  const tau = Math.PI * 2, step = tau / 24;
  // Segmented outer ring follows the clock; midnight sits at twelve o'clock.
  for (let sector = 0; sector < 3; sector++) {
    plot.append("path").attr("d", d3.arc().innerRadius(outer).outerRadius(outer)(
      { startAngle: sector * tau / 3 - step / 2 + .03, endAngle: (sector + 1) * tau / 3 - step / 2 - .05 }))
      .attr("fill", "none").attr("stroke", "#30353d").attr("stroke-width", .75);
  }
  const arc = d3.arc();
  const petals = plot.append("g");
  hours.forEach(({ hour, result }) => {
    const angle = hour * step;
    const r = result ? radius(result.meanPnl) : baseline;
    const shape = { startAngle: angle - step / 2, endAngle: angle + step / 2,
      innerRadius: Math.min(baseline, r), outerRadius: Math.max(baseline, r) };
    if (result) petals.append("path").attr("d", arc(shape))
      .attr("fill", Number.isFinite(result.sharpe) ? color(result.sharpe) : "#626974")
      .attr("stroke", "#090b0e").attr("stroke-width", 1.2);
    text(plot, String(hour).padStart(2, "0"), Math.sin(angle) * (outer - 23), -Math.cos(angle) * (outer - 23) + 4);
  });
  if (min < 0) plot.append("circle").attr("r", baseline).attr("fill", "none")
    .attr("stroke", "#737b87").attr("stroke-opacity", .45).attr("stroke-width", .65);
  if (Number.isFinite(median)) plot.append("circle").attr("r", radius(median)).attr("fill", "none")
    .attr("stroke", "#d8dde5").attr("stroke-opacity", .65).attr("stroke-width", .75).attr("stroke-dasharray", "1.5 4");
  const primary = text(plot, "", 0, 2, "#f0f1f3", 26);
  const secondary = text(plot, "", 0, 22, "#989da7", 9).attr("letter-spacing", 1.3);
  const footer = text(svg, "", cx, 763, "#858c97", 11);
  const selection = plot.append("path").attr("fill", "#ffffff").attr("fill-opacity", .08).attr("pointer-events", "none");
  function inspect(hour) {
    const row = hours[hour]?.result;
    primary.text(hourLabel(hour));
    secondary.text(row ? `SHARPE ${sharpeLabel(row.sharpe)}` : "NOT AVAILABLE");
    footer.text(row ? `Mean weekly P&L ${formatPnlUsd(row.meanPnl)} · ${row.observations} observations · UTC · click to apply` : "No result for this hour yet");
    selection.attr("d", arc({ startAngle: hour * step - step / 2, endAngle: hour * step + step / 2, innerRadius: 72, outerRadius: outer - 40 }));
  }
  const best = bestEntryHourByPnl(hours) ?? results[0];
  const showBest = () => { activeHour = undefined; inspect(best?.hour ?? 0); };
  inspect(hours[activeHour]?.result ? activeHour : best?.hour ?? 0);
  svg.on("pointerleave", showBest).on("focusout", event => {
    if (!host.contains(event.relatedTarget)) showBest();
  });
  hours.forEach(({ hour, result }) => {
    const target = plot.append("path").attr("d", arc({ startAngle: hour * step - step / 2, endAngle: hour * step + step / 2, innerRadius: 72, outerRadius: outer - 8 }))
      .attr("fill", "transparent").attr("tabindex", result ? 0 : null).attr("role", "button")
      .attr("aria-disabled", !result).attr("aria-label", result ? `${hourLabel(hour)} UTC: mean weekly P&L ${formatPnlUsd(result.meanPnl)}, Sharpe ${sharpeLabel(result.sharpe)}. Apply result.` : `${hourLabel(hour)} UTC: no result`)
      .style("cursor", result ? "pointer" : "default")
      // A redraw can generate pointerenter under a stationary cursor. Only
      // deliberate pointer movement or keyboard focus should override the best.
      .on("pointermove focus", () => { activeHour = hour; inspect(hour); })
      .on("click", () => { if (result) emit("select", result); })
      .on("keydown", event => {
        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); if (result) emit("select", result); }
        if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
          event.preventDefault();
          const next = (hour + (event.key === "ArrowRight" ? 1 : 23)) % 24;
          plot.select(`[data-hour="${next}"]`).node()?.focus();
        }
      }).attr("data-hour", hour);
    target.append("title").text(result ? `${hourLabel(hour)} UTC · mean weekly P&L ${formatPnlUsd(result.meanPnl)} · Sharpe ${sharpeLabel(result.sharpe)}` : "Awaiting result");
  });
}
onMounted(draw);
watch(() => props.rows, draw, { flush: "post" });
function exportPng(options = {}) {
  const svgEl = chartRef.value?.querySelector("svg");
  if (svgEl) exportTitledChart({ ...options, svgEl, background: "#090b0e" });
}
defineExpose({ exportPng });
</script>

<template>
  <section class="dialLayout" aria-label="Entry hour sweep">
    <p>Petal = mean weekly P&L · colour = Sharpe, red → blue · dashed = sweep median</p>
    <div ref="chartRef" class="dialCanvas"></div>
  </section>
</template>

<style scoped>
.dialLayout { width: 100%; display: flex; flex-direction: column; align-items: center; }
p { margin: 0 12px 8px; font-size: 12px; text-align: center; color: #7c838e; line-height: 1.6; }
.dialCanvas { width: min(100%, 820px, max(420px, calc(100dvh - 220px))); }
.dialCanvas :deep(svg) { display: block; width: 100%; height: auto; }
.dialCanvas :deep(path:focus) { outline: none; }
@media(max-width: 600px) { p { font-size: 11px; } .dialCanvas { width: 100%; } }
</style>
