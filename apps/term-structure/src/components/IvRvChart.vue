<script setup>
import * as d3 from "d3";
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { exportChartToPng } from "../../../../lib/export-png.js";
import { sparseUtcAxis } from "../../../../lib/components/sparseUtcAxis.js";
import { priceLabelPositions } from "../../../../lib/price-label-positions.js";

const props = defineProps({
  rows: { type: Array, default: () => [] },
  loading: { type: Boolean, default: false },
  showIndex: { type: Boolean, default: false },
});

const svgRef = ref(null);
let resizeObserver;
const colors = { iv: "#f5f5f7", rv: "#999999", index: "#555555" };
const font = '"Helvetica Neue", Helvetica, -apple-system, sans-serif';
const percent = d3.format(".1%");
const compactPrice = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const hasSpread = row => Number.isFinite(row.iv) && Number.isFinite(row.rv);
const spreads = [
  { key: "iv-above", label: "IV above RV", edge: Math.min, opacity: 0.11 },
  { key: "rv-above", label: "RV above IV", edge: Math.max, opacity: 0.26 },
];

function spreadVertices(rows) {
  const vertices = [];
  for (const [index, row] of rows.entries()) {
    const previous = rows[index - 1];
    if (previous && hasSpread(previous) && hasSpread(row)) {
      const before = previous.rv - previous.iv;
      const after = row.rv - row.iv;
      if (before * after < 0) {
        const weight = before / (before - after);
        const cross = previous.iv + weight * (row.iv - previous.iv);
        const date = new Date(+previous.date + weight * (row.date - previous.date));
        vertices.push({ date, iv: cross, rv: cross });
      }
    }
    vertices.push(row);
  }
  return vertices;
}

defineExpose({
  exportPng(options = {}) {
    exportChartToPng({ element: svgRef.value, ...options });
  },
});

function styleAxis(group) {
  group.selectAll("path, line").remove();
  group.selectAll("text").attr("fill", "#898e97").style("font", `11px ${font}`);
}

function render() {
  if (!svgRef.value) return;
  const svg = d3.select(svgRef.value);
  svg.selectAll("*").remove();
  const host = svgRef.value.parentElement;
  const width = Math.max(280, host?.clientWidth || 1000);
  const height = Math.max(380, host?.clientHeight || 620);
  const margin = { top: 38, right: width < 550 ? 73 : 98, bottom: 36, left: width < 550 ? 39 : 47 };
  const innerWidth = width - margin.left - margin.right;
  const innerHeight = height - margin.top - margin.bottom;
  svg.attr("viewBox", `0 0 ${width} ${height}`);
  svg.append("rect").attr("width", width).attr("height", height).attr("fill", "#000");

  const rows = (props.rows || []).filter((row) => row.date instanceof Date);
  if (!rows.length) {
    svg.append("text")
      .attr("x", width / 2).attr("y", height / 2).attr("text-anchor", "middle")
      .attr("fill", "#666c73").style("font", `12px ${font}`)
      .text(props.loading ? "Loading hourly IV/RV data…" : "No IV/RV observations in this range.");
    return;
  }

  const observations = rows.flatMap(({ date, iv, rv }) =>
    [iv, rv].filter(Number.isFinite).map(value => ({ date, value })));
  const low = d3.least(observations, point => point.value);
  const high = d3.greatest(observations, point => point.value);
  const pad = Math.max(0.01, ((high?.value ?? 1) - (low?.value ?? 0)) * 0.08);
  const x = d3.scaleUtc().domain(d3.extent(rows, (row) => row.date)).range([0, innerWidth]);
  const indexRows = props.showIndex ? rows.filter((row) => Number.isFinite(row.close)) : [];
  const volBottom = indexRows.length ? innerHeight * 0.73 : innerHeight;
  const indexTop = volBottom + 24;
  const y = d3.scaleLinear()
    .domain([Math.max(0, (low?.value ?? 0) - pad), (high?.value ?? 1) + pad]).range([volBottom, 0]);
  const indexExtent = d3.extent(indexRows, (row) => row.close);
  const indexPad = indexRows.length ? Math.max(1, (indexExtent[1] - indexExtent[0]) * 0.08) : 0;
  const y2 = indexRows.length
    ? d3.scaleLinear().domain([indexExtent[0] - indexPad, indexExtent[1] + indexPad]).range([innerHeight, indexTop])
    : null;
  const chart = svg.append("g").attr("transform", `translate(${margin.left},${margin.top})`);

  chart.append("g").attr("class", "date-ticks").attr("transform", `translate(0,${innerHeight})`)
    .call(sparseUtcAxis(d3.axisBottom(x), innerWidth)).call(styleAxis);

  const vertices = spreadVertices(rows);
  const key = svg.append("g").attr("class", "spread-key")
    .attr("transform", `translate(${width / 2 - 99},18)`);
  key.selectAll("g").data(spreads).join("g")
    .attr("transform", (_, index) => `translate(${index * 106},0)`)
    .call(items => {
      items.append("rect").attr("width", 12).attr("height", 7).attr("y", -6)
        .attr("fill", "#fff").attr("fill-opacity", spread => spread.opacity);
      items.append("text").attr("x", 18).attr("fill", "#898e97").style("font", `11px ${font}`)
        .text(spread => spread.label);
    });
  chart.append("g").attr("class", "volatility-spread").selectAll("path")
    .data(spreads).join("path").attr("data-spread", spread => spread.key)
    .attr("fill", "#fff").attr("fill-opacity", spread => spread.opacity)
    .attr("d", spread => d3.area().defined(hasSpread)
      .x(row => x(row.date)).y0(row => y(row.iv))
      .y1(row => y(spread.edge(row.iv, row.rv)))(vertices));

  const line = (key) => d3.line().defined((row) => Number.isFinite(row[key]))
    .x((row) => x(row.date)).y((row) => y(row[key]));
  for (const key of ["rv", "iv"]) {
    chart.append("path").datum(rows).attr("class", `volatility-${key}`).attr("fill", "none").attr("stroke", colors[key])
      .attr("stroke-width", key === "iv" ? 1.55 : 1.05).attr("d", line(key));
  }
  if (low?.value < high?.value) {
    chart.append("g").attr("class", "volatility-extrema").selectAll("text")
      .data([{ ...high, label: "High", offset: -9 }, { ...low, label: "Low", offset: 14 }]).join("text")
      .attr("x", point => x(point.date))
      .attr("y", point => y(point.value) + point.offset)
      .attr("text-anchor", point => x(point.date) < 30 ? "start" : x(point.date) > innerWidth - 30 ? "end" : "middle")
      .attr("fill", "#898e97").style("font", `11px ${font}`)
      .attr("stroke", "#000").attr("stroke-width", 3).attr("paint-order", "stroke")
      .text(point => `${point.label} ${percent(point.value)}`);
  }
  if (y2) {
    chart.append("path").datum(rows).attr("class", "index-strip")
      .attr("fill", "none").attr("stroke", colors.index).attr("stroke-width", 1.1)
      .attr("d", d3.line().defined(row => Number.isFinite(row.close))
        .x(row => x(row.date)).y(row => y2(row.close)));
    const first = indexRows[0];
    chart.append("text").attr("x", -7).attr("y", y2(first.close))
      .attr("text-anchor", "end").attr("dominant-baseline", "middle")
      .attr("fill", "#898e97").style("font", `11px ${font}`)
      .text(compactPrice.format(first.close).toLowerCase());
  }

  const endpoints = [
    { key: "iv", label: "IV" },
    { key: "rv", label: "RV" },
  ].flatMap(({ key, label }) => {
    const row = rows.findLast(row => Number.isFinite(row[key]));
    return row ? [{ key, row, text: `${label} ${percent(row[key])}`, y: y(row[key]) }] : [];
  });
  const labelYs = priceLabelPositions(endpoints.map(endpoint => endpoint.y), 4, volBottom - 4, 15);
  endpoints.forEach((endpoint, i) => { endpoint.labelY = labelYs[i]; });
  if (y2) {
    const row = indexRows.at(-1);
    const price = compactPrice.format(row.close).toLowerCase();
    endpoints.push({ key: "index", row, text: `Index ${price}`, y: y2(row.close), labelY: y2(row.close) });
  }
  const endLabels = chart.append("g").attr("class", "series-endpoints").selectAll("g").data(endpoints).join("g");
  endLabels.filter(endpoint => innerWidth - x(endpoint.row.date) < 24 && Math.abs(endpoint.labelY - endpoint.y) > 2)
    .append("path")
    .attr("d", endpoint => `M${x(endpoint.row.date) + 2},${endpoint.y}L${innerWidth + 5},${endpoint.labelY}`)
    .attr("fill", "none").attr("stroke", "#666c73").attr("stroke-width", 0.75);
  endLabels.append("text")
    .attr("x", innerWidth + 8).attr("y", endpoint => endpoint.labelY).attr("dominant-baseline", "middle")
    .attr("fill", endpoint => endpoint.key === "iv" ? colors.iv : "#898e97").style("font", `11px ${font}`)
    .text(endpoint => endpoint.text);

  const hover = chart.append("g").style("pointer-events", "none");
  const bisect = d3.bisector((row) => row.ts).center;
  chart.append("rect").attr("width", innerWidth).attr("height", innerHeight).attr("fill", "transparent")
    .on("mousemove", (event) => {
      hover.selectAll("*").remove();
      const [px] = d3.pointer(event);
      const ts = x.invert(px).getTime() / 1000;
      const row = rows[Math.max(0, Math.min(rows.length - 1, bisect(rows, ts)))];
      const xpos = x(row.date);
      hover.append("line").attr("x1", xpos).attr("x2", xpos).attr("y2", innerHeight)
        .attr("stroke", "rgba(255,255,255,.22)");
      for (const key of ["iv", "rv"]) if (Number.isFinite(row[key])) {
        hover.append("circle").attr("cx", xpos).attr("cy", y(row[key])).attr("r", 4)
          .attr("fill", colors[key]).attr("stroke", "#090a0d");
      }
      if (y2 && Number.isFinite(row.close)) {
        hover.append("circle").attr("cx", xpos).attr("cy", y2(row.close)).attr("r", 3)
          .attr("fill", "#898e97").attr("stroke", "#000");
      }
      const formatSourceDate = (date) => date instanceof Date && Number.isFinite(date.getTime())
        ? d3.utcFormat("%Y-%m-%d %H:%M UTC")(date)
        : "—";
      const boxWidth = Math.min(292, width - margin.left - 10);
      const preferredBoxX = xpos > innerWidth / 2 ? xpos - boxWidth - 12 : xpos + 12;
      const boxX = Math.max(0, Math.min(width - margin.left - boxWidth, preferredBoxX));
      const box = hover.append("g").attr("transform", `translate(${boxX},12)`);
      box.append("rect").attr("width", boxWidth).attr("height", y2 ? 95 : 76).attr("rx", 6)
        .attr("fill", "rgba(8,9,12,.95)").attr("stroke", "rgba(255,255,255,.12)");
      box.append("text").attr("x", 11).attr("y", 20).attr("fill", "#d7dade").style("font", `11px ${font}`)
        .text(`Chart: ${formatSourceDate(row.date)}`);
      [["iv", "ivDate", "ATM IV"], ["rv", "rvDate", "Parkinson RV"]].forEach(([key, dateKey, label], index) => {
        box.append("text").attr("x", 11).attr("y", 42 + index * 19).attr("fill", colors[key]).style("font", `11px ${font}`)
          .text(`${label} · ${formatSourceDate(row[dateKey])}: ${Number.isFinite(row[key]) ? d3.format(".2%")(row[key]) : "—"}`);
      });
      if (y2) {
        box.append("text").attr("x", 11).attr("y", 80).attr("fill", "#f2f3f5").style("font", `11px ${font}`)
          .text(`Index: ${Number.isFinite(row.close) ? d3.format(",.0f")(row.close) : "—"}`);
      }
    }).on("mouseleave", () => hover.selectAll("*").remove());
}

watch(() => [props.rows, props.loading, props.showIndex], render, { deep: true });
onMounted(() => {
  render();
  resizeObserver = new ResizeObserver(render);
  if (svgRef.value?.parentElement) resizeObserver.observe(svgRef.value.parentElement);
});
onBeforeUnmount(() => resizeObserver?.disconnect());
</script>

<template>
  <div class="chartWrap"><svg ref="svgRef" class="chartSvg" role="img" aria-label="ATM IV versus realized volatility"></svg></div>
</template>

<style scoped>
.chartWrap, .chartSvg { width: 100%; height: 100%; min-width: 0; min-height: 0; display: block; }
</style>
