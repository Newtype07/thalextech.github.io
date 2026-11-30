<script setup>
import "./sweepChart.css";
import { createSweepColors, DEFAULT_SWEEP_COLOR } from "../lib/sweepColors.js";
import * as d3 from "d3";
import { computed, onMounted, ref, watch } from "vue";
import { buildHedgeSweep } from "../lib/hedgeSweep.js";
import { formatPnlUsd } from "../lib/formatPnlUsd.js";
import { appendSweepReadout, sweepPerformance } from "../lib/sweepReadout.js";
import { useSweepTypography } from "../lib/sweepTypography.js";
import { exportTitledChart } from "../lib/exportTitledChart.js";

const props = defineProps({ colorBy: { type: String, default: DEFAULT_SWEEP_COLOR }, rows: { type: Array, default: () => [] } });
const emit = defineEmits(["select", "inspect"]);
const chartRef = ref(null);
const fitTypography = useSweepTypography(chartRef);
const hedgeRows = computed(() => buildHedgeSweep(props.rows));
let activeKey;
const usd = value => formatPnlUsd(value, { compact: true });

function draw() {
  const host = chartRef.value;
  if (!host) return;
  host.replaceChildren();
  const rows = hedgeRows.value;
  const svg = d3.select(host).append("svg").attr("viewBox", "36 4 728 781")
    .attr("font-family", '"Helvetica Neue", Helvetica, Arial, sans-serif')
    .attr("role", "img").attr("aria-label", "Hedge sweep orbits. More frequent hedging is inside. Ring thickness is completed-cycle P&L volatility. Filled share is the percentage of profitable cycles. Blue is positive mean P&L; red is negative. Select a ring to apply its setting.");
  const text = (value, x, y, color = "#858c97", size = 18, anchor = "middle") => svg.append("text")
    .attr("x", x).attr("y", y).attr("text-anchor", anchor).attr("fill", color).attr("font-size", size).text(value);
  if (!rows.length) {
    text("No hedge sweep results available", 400, 400);
    return;
  }
  const cx = 400, cy = 390, inner = 92, outer = 340, sweepAngle = Math.PI * 1.65;
  const radius = index => rows.length === 1 ? inner : inner + index * (outer - inner) / (rows.length - 1);
  const maxVolatility = d3.max(rows, row => row.volatility) || 1;
  const maxThickness = Math.min(18, rows.length > 1 ? (outer - inner) / (rows.length - 1) * .65 : 18);
  const thickness = row => Number.isFinite(row.volatility) ? 4 + (maxThickness - 4) * row.volatility / maxVolatility : 4;
  const colors = createSweepColors(props.rows, props.colorBy);
  const color = colors.color;
  const arc = d3.arc();
  const plot = svg.append("g").attr("transform", `translate(${cx},${cy})`);
  const measuredRows = rows.filter(row => row.observations > 0);
  const best = colors.best(measuredRows) ?? measuredRows[0];
  const readout = appendSweepReadout(plot);
  const arcs = [];
  const labels = [];
  function inspect(row, inspecting = false) {
    activeKey = inspecting ? row?.key : undefined;
    const selected = row ?? best;
    emit("inspect", selected?.observations ? selected : null);
    readout(selected?.label ?? "No results", selected?.observations ? selected : null);
    arcs.forEach(({ row: item, path }) => path.attr("stroke", item.key === activeKey ? "#f0f1f3" : "none").attr("stroke-width", .8));
    labels.forEach(({ row: item, label }) => label.attr("fill", item.key === activeKey ? "#f0f1f3" : "#b8bdc6"));
  }
  rows.forEach((row, index) => {
    const r = radius(index), width = thickness(row);
    const shape = { startAngle: 0, endAngle: sweepAngle, innerRadius: r - width / 2, outerRadius: r + width / 2 };
    const track = plot.append("path").attr("d", arc(shape)).attr("fill", "#24272c");
    const measured = row.observations > 0;
    const fill = plot.append("path").attr("d", arc({ ...shape, endAngle: measured ? sweepAngle * colors.fill(row) : 0 }))
      .attr("fill", color(row));
    arcs.push({ row, path: fill });
    if (!measured) track.attr("fill", "#14171c");
    labels.push({ row, label: text(row.label, cx - 76, cy - r + 12, "#b8bdc6", 18, "end") });
    text(colors.format(row), cx - 12, cy - r + 12, "#a3a9b3", 16, "end");
    const apply = () => emit("select", row);
    const detail = measured ? `${row.label} · ${sweepPerformance(row, { compact: false }).join(" · ")} · ${d3.format(".0%")(row.winRate)} profitable, mean P&L ${usd(row.meanPnl)}, volatility ${usd(row.volatility)}`
      : `${row.label} · P&L unavailable`;
    const hit = plot.append("g").attr("role", "button").attr("tabindex", 0).attr("data-orbit", index)
      .attr("aria-label", `${detail}. Apply setting.`)
      .style("cursor", "pointer").on("pointermove focus", () => inspect(row, true)).on("click", apply)
      .on("keydown", event => {
        if (["Enter", " "].includes(event.key)) { event.preventDefault(); apply(); }
        if (["ArrowUp", "ArrowDown"].includes(event.key)) {
          event.preventDefault();
          const next = (index + (event.key === "ArrowDown" ? 1 : rows.length - 1)) % rows.length;
          plot.select(`[data-orbit="${next}"]`).node()?.focus();
        }
      });
    const hitWidth = Math.min(24, rows.length > 1 ? (outer - inner) / (rows.length - 1) : 24);
    hit.append("path").attr("d", arc({ ...shape, innerRadius: r - hitWidth / 2, outerRadius: r + hitWidth / 2 }))
      .attr("fill", "transparent");
    hit.append("rect").attr("x", -150).attr("y", -r - hitWidth / 2).attr("width", 150).attr("height", hitWidth).attr("fill", "transparent");
    hit.append("title").text(detail);
  });
  inspect(rows.find(row => row.key === activeKey), activeKey !== undefined);
  svg.on("pointerleave", () => inspect(null)).on("focusout", event => {
    if (!host.contains(event.relatedTarget)) inspect(null);
  });
  fitTypography();
}
onMounted(draw);
watch(() => [props.rows, props.colorBy], ([, colorBy], [, previous]) => {
  if (colorBy !== previous) activeKey = undefined;
  draw();
}, { flush: "post" });
function exportPng(options = {}) {
  exportTitledChart({ ...options, svgEl: chartRef.value?.querySelector("svg"), background: "#090b0e" });
}
defineExpose({ exportPng });
</script>

<template>
  <section class="orbitLayout sweepChartLayout" aria-label="Hedge sweep orbits">
    <div ref="chartRef" class="orbitCanvas sweepChartCanvas"></div>
  </section>
</template>

<style scoped>
.orbitLayout { width: 100%; display: flex; justify-content: center; overflow-x: auto; }
.orbitCanvas :deep(svg) { display: block; width: 100%; height: auto; }
.orbitCanvas :deep(g:focus) { outline: none; }
</style>
