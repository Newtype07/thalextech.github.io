<script setup>
import { createSweepColors, sweepMetricValue, formatSweepMetric, SWEEP_COLOR_OPTIONS } from "../lib/sweepColors.js";
import * as d3 from "d3";
import { onMounted, ref, watch } from "vue";
import { buildHedgeSweep } from "../lib/hedgeSweep.js";
import { formatPnlUsd } from "../lib/formatPnlUsd.js";
import { exportTitledChart } from "../lib/exportTitledChart.js";

const props = defineProps({ colorBy: { type: String, default: "sharpe" }, rows: { type: Array, default: () => [] } });
const emit = defineEmits(["select"]);
const chartRef = ref(null);
let activeKey;
const usd = value => formatPnlUsd(value, { compact: true });

function draw() {
  const host = chartRef.value;
  if (!host) return;
  host.replaceChildren();
  const rows = buildHedgeSweep(props.rows);
  const svg = d3.select(host).append("svg").attr("viewBox", "0 0 1200 900")
    .attr("font-family", '"Helvetica Neue", Helvetica, Arial, sans-serif')
    .attr("role", "img").attr("aria-label", "Hedge sweep orbits. More frequent hedging is inside. Ring thickness is completed-cycle P&L volatility. Filled share is the percentage of profitable cycles. Blue is positive mean P&L; red is negative. Select a ring to apply its setting.");
  const text = (value, x, y, color = "#858c97", size = 12, anchor = "middle") => svg.append("text")
    .attr("x", x).attr("y", y).attr("text-anchor", anchor).attr("fill", color).attr("font-size", size).text(value);
  if (!rows.length) {
    text("No hedge sweep results available", 600, 450);
    return;
  }
  const cx = 600, cy = 430, inner = 95, outer = 350, sweepAngle = Math.PI * 1.65;
  const radius = index => rows.length === 1 ? inner : inner + index * (outer - inner) / (rows.length - 1);
  const maxVolatility = d3.max(rows, row => row.volatility) || 1;
  const maxThickness = Math.min(18, rows.length > 1 ? (outer - inner) / (rows.length - 1) * .65 : 18);
  const thickness = row => Number.isFinite(row.volatility) ? 4 + (maxThickness - 4) * row.volatility / maxVolatility : 4;
  const colors = createSweepColors(props.rows, props.colorBy);
  const color = colors.color;
  const arc = d3.arc();
  const plot = svg.append("g").attr("transform", `translate(${cx},${cy})`);
  const best = rows.filter(row => Number.isFinite(colors.value(row)) && row.observations >= 2)
    .reduce((winner, row) => !winner || (props.colorBy === "volatility" ? colors.value(row) < colors.value(winner) : colors.value(row) > colors.value(winner)) ? row : winner, null);
  const settings = text("", cx - 40, cy + 2, "#f0f1f3", 25);
  const centerCaption = text("", cx - 40, cy - 23, "#858c97", 10);
  const centerSharpe = text("", cx - 40, cy + 24, "#b8bdc6", 11);
  const detail = text("", 600, 833, "#b8bdc6", 12);
  text(colors.label, cx - 12, cy - outer - 24, "#707782", 10, "end");
  const arcs = [];
  const labels = [];
  function inspect(row, inspecting = false) {
    activeKey = inspecting ? row?.key : undefined;
    const selected = row ?? best;
    centerCaption.text(inspecting ? "" : `Best ${colors.label}`);
    settings.text(selected?.label ?? "—");
    centerSharpe.text(selected ? `${colors.label} ${colors.format(selected)}` : "Unavailable");
    detail.text(inspecting && row ? `${row.label} · mean ${usd(row.meanPnl)} / cycle · σ ${usd(row.volatility)} · ${Number.isFinite(row.winRate) ? d3.format(".0%")(row.winRate) : "—"} profitable · ${row.observations} cycles`
      : `${rows[0].tolerance ? "Tighter tolerance" : "More frequent hedging"} inside · ${rows[0].tolerance ? "looser tolerance" : "less frequent hedging"} outside · click a ring to apply`);
    arcs.forEach(({ row: item, path }) => path.attr("stroke", item.key === activeKey ? "#f0f1f3" : "none").attr("stroke-width", .8));
    labels.forEach(({ row: item, label }) => label.attr("fill", item.key === activeKey ? "#f0f1f3" : "#b8bdc6"));
  }
  rows.forEach((row, index) => {
    const r = radius(index), width = thickness(row);
    const shape = { startAngle: 0, endAngle: sweepAngle, innerRadius: r - width / 2, outerRadius: r + width / 2 };
    const track = plot.append("path").attr("d", arc(shape)).attr("fill", "#24272c");
    const measured = row.observations > 0;
    const fill = plot.append("path").attr("d", arc({ ...shape, endAngle: measured ? sweepAngle * row.winRate : 0 }))
      .attr("fill", color(row));
    arcs.push({ row, path: fill });
    if (!measured) track.attr("fill", "#14171c");
    labels.push({ row, label: text(row.label, cx - 52, cy - r + 4, "#b8bdc6", 12, "end") });
    text(colors.format(row), cx - 12, cy - r + 4, "#858c97", 11, "end");
    const apply = () => emit("select", row);
    const hit = plot.append("g").attr("role", "button").attr("tabindex", 0).attr("data-orbit", index)
      .attr("aria-label", `${row.label}, ${row.observations} cycles, ${measured ? `${d3.format(".0%")(row.winRate)} profitable, mean P&L ${usd(row.meanPnl)}` : "P&L unavailable"}. Apply setting.`)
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
    hit.append("rect").attr("x", -130).attr("y", -r - hitWidth / 2).attr("width", 130).attr("height", hitWidth).attr("fill", "transparent");
    hit.append("title").text(`${row.label} · ${row.observations} completed cycles${row.observations < 2 ? " · volatility unavailable" : ""}`);
  });
  inspect(rows.find(row => row.key === activeKey), activeKey !== undefined);
  svg.on("pointerleave", () => inspect(null)).on("focusout", event => {
    if (!host.contains(event.relatedTarget)) inspect(null);
  });

}
onMounted(draw);
watch(() => [props.rows, props.colorBy], draw, { flush: "post" });
function exportPng(options = {}) {
  exportTitledChart({ ...options, svgEl: chartRef.value?.querySelector("svg"), background: "#090b0e" });
}
defineExpose({ exportPng });
</script>

<template>
  <section class="orbitLayout" aria-label="Hedge sweep orbits">
    <div ref="chartRef" class="orbitCanvas"></div>
  </section>
</template>

<style scoped>
.orbitLayout { width: 100%; display: flex; justify-content: center; overflow-x: auto; }
.orbitCanvas { width: min(100%, 1200px); min-width: 700px; }
.orbitCanvas :deep(svg) { display: block; width: 100%; height: auto; }
.orbitCanvas :deep(g:focus) { outline: none; }
</style>
