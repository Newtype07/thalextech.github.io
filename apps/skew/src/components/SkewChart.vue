<script setup>
import * as d3 from "d3";
import { onBeforeUnmount, onMounted, ref, useId, watch } from "vue";
import { exportChartToPng } from "../../../../lib/export-png.js";
import { skewDateTicks, skewExtrema, skewTimeSeriesPath, TENOR_COLORS, tenorLegendLabel } from "./skew-curve.js";
const props = defineProps({
  data: { type: Object, required: true },
  visibleTenors: { type: Array, default: () => [] },
  indexPoints: { type: Array, default: () => [] },
  showIndex: Boolean,
  resolution: { type: String, default: "3m" },
  asset: String, deltaLabel: String,
  loading: Boolean,
});
const svgRef = ref(null);
const clipId = `skew-time-${useId()}`;
const signed = value => `${d3.format("+.2f")(value * 100)} vol pts`;
const price = d3.format("$,.0f");
const closeDate = d3.utcFormat("%-d %b %Y");
const closeTime = d3.utcFormat("%-d %b %H:%M UTC");
let resizeObserver;

function drawAnnotations(layer, annotations, width, panelBottom) {
  const extrema = layer.append("g").attr("pointer-events", "none").selectAll("g").data(annotations).join("g")
    .attr("class", item => `${item.kind}-extreme`);
  extrema.append("circle").attr("cx", item => item.x).attr("cy", item => item.y)
    .attr("r", 3).attr("fill", item => item.color).attr("stroke", "#000").attr("stroke-width", 1);
  const placed = [];
  extrema.append("text").attr("fill", item => item.kind === "index" ? "#a9abb6" : "#e8eaed")
    .attr("font-size", 11).attr("stroke", "#000").attr("stroke-width", 3).attr("paint-order", "stroke")
    .text(item => item.text).each(function(item) {
      const labelWidth = this.getComputedTextLength();
      const left = Math.max(8, Math.min(width - 8 - labelWidth, item.x - labelWidth / 2));
      const baseline = item.y + (item.above ? -13 : 19);
      const direction = item.above ? -1 : 1;
      const candidates = [0, direction * 15, -direction * 15, direction * 30, -direction * 30];
      const labelY = candidates.map(offset => baseline + offset).find(candidate =>
        candidate > 12 && candidate < panelBottom + 8 && placed.every(other =>
          Math.abs(other.y - candidate) >= 15 || left + labelWidth + 6 <= other.left || other.right + 6 <= left)) ?? baseline;
      d3.select(this).attr("x", left).attr("y", labelY);
      placed.push({ left, right: left + labelWidth, y: labelY });
    });
}

function draw() {
  if (!svgRef.value) return;
  const host = svgRef.value.parentElement;
  const W = Math.max(360, host.clientWidth || 1200);
  const H = host.clientHeight || 620;
  const margin = { top: 42, right: 24, bottom: 44, left: 24 };
  const plotRight = W - margin.right, axisY = H - margin.bottom;
  const svg = d3.select(svgRef.value);
  svg.selectAll("*").remove();
  svg.attr("viewBox", `0 0 ${W} ${H}`).style("min-width", `${W}px`)
    .attr("font-family", '"Helvetica Neue", Helvetica, Arial, sans-serif');
  svg.append("rect").attr("width", W).attr("height", H).attr("fill", "#000");

  const visible = props.data.series.filter(s => props.visibleTenors.includes(s.tenorDays));
  const points = visible.flatMap(s => s.points.filter(Boolean));
  const { timestamps } = props.data;
  const pricesByTime = new Map(props.showIndex ? props.indexPoints
    .filter(point => Number.isFinite(point.price) && point.price > 0)
    .map(point => [point.ts, point]) : []);
  const indexSeries = timestamps.map(ts => pricesByTime.get(ts));
  const indexPoints = indexSeries.filter(Boolean);
  const indexTop = axisY - Math.max(96, (axisY - margin.top) * 0.30);
  const plotBottom = indexPoints.length ? indexTop - 34 : axisY;
  if (!points.length) {
    svg.append("text").attr("x", W / 2).attr("y", (margin.top + plotBottom) / 2).attr("text-anchor", "middle")
      .attr("fill", "#777b83").attr("font-size", 15)
      .text(!props.visibleTenors.length ? "Select a tenor" : props.loading ? "Loading skew history…" : "No observations available for this history window.");
  }
  if (!timestamps.length || (!points.length && !indexPoints.length)) return;
  let from = props.data.from, to = props.data.to;
  if (from === to) { from -= 1800; to += 1800; }
  const x = d3.scaleUtc([new Date(from * 1000), new Date(to * 1000)], [margin.left, plotRight]);
  const xPosition = ts => x(new Date(ts * 1000));
  const { interval, format } = skewDateTicks(props.resolution);
  const bottomAxis = svg.append("g").attr("class", "skew-date-ticks").attr("transform", `translate(0,${axisY})`)
    .call(d3.axisBottom(x).ticks(interval).tickFormat(format).tickSize(0).tickPadding(12));
  bottomAxis.select(".domain").remove();
  bottomAxis.selectAll("text").attr("fill", "#898e97").attr("font-size", 11);

  if (indexPoints.length) {
    const low = d3.least(indexPoints, point => point.price);
    const high = d3.greatest(indexPoints, point => point.price);
    const pad = Math.max((high.price - low.price) * 0.08, high.price * 0.005);
    const priceY = d3.scaleLinear([low.price - pad, high.price + pad], [axisY - 16, indexTop + 12]);
    const indexPanel = svg.append("g").attr("class", "index-panel");
    indexPanel.append("path").attr("class", "index-price-line").datum(indexSeries)
      .attr("d", d3.line().defined(Boolean).x(point => xPosition(point.ts)).y(point => priceY(point.price)))
      .attr("fill", "none").attr("stroke", "#898e97").attr("stroke-width", 1.15);
    indexPanel.append("g").selectAll("circle")
      .data(indexSeries.filter((point, i) => point && !indexSeries[i - 1] && !indexSeries[i + 1])).join("circle")
      .attr("cx", point => xPosition(point.ts)).attr("cy", point => priceY(point.price)).attr("r", 1.5).attr("fill", "#898e97");
    const extrema = low.price === high.price ? [high] : [high, low];
    drawAnnotations(indexPanel, extrema.map(point => {
      const label = low.price === high.price ? "Index" : point === high ? "Index high" : "Index low";
      const date = new Date(point.ts * 1000);
      const stamp = point.ts % 86400 === 0 ? closeDate(date) : closeTime(date);
      return { kind: "index", x: xPosition(point.ts), y: priceY(point.price), above: point === high,
        color: "#a9abb6", text: `${label} ${price(point.price)} · ${stamp}` };
    }), W, axisY);
  }
  if (!points.length) return;
  const [lo, hi] = d3.extent([0, ...points.map(p => p.skew)]);
  const pad = Math.max((hi - lo) * 0.12, 0.005);
  const y = d3.scaleLinear([lo - pad, hi + pad], [plotBottom, margin.top]);
  const { lows, high } = skewExtrema(points);
  const anchors = new Set(high ? [high, ...lows] : []);
  const annotations = Array.from(anchors, point => ({
    kind: "skew", x: xPosition(point.ts), y: y(point.skew), above: point === high,
    color: TENOR_COLORS[point.tenorDays],
    text: `${point === high ? "High" : "Low"} ${tenorLegendLabel(point.tenorDays)} · ${signed(point.skew)}`,
  }));
  svg.append("line").attr("x1", margin.left).attr("x2", plotRight)
    .attr("y1", y(0)).attr("y2", y(0)).attr("stroke", "#292b30");

  // Distinguish an unfinished recent backfill from an actual source-data hole.
  // Show the cached curves immediately; do not draw a fabricated bridge to live.
  if (props.loading) {
    let last = props.data.timestamps.length - 1;
    if (visible.some(s => s.points[last]?.live)) last--;
    if (last >= 0 && visible.some(s => !s.points[last])) {
      let start = last;
      while (start > 0 && visible.some(s => !s.points[start - 1])) start--;
      const left = xPosition(props.data.timestamps[Math.max(0, start - 1)]);
      svg.append("rect").attr("data-export-omit", "").attr("x", left).attr("y", margin.top)
        .attr("width", Math.max(0, plotRight - left)).attr("height", plotBottom - margin.top)
        .attr("fill", "#adb7ca").attr("fill-opacity", 0.045).attr("pointer-events", "none");
      svg.append("text").attr("data-export-omit", "").attr("x", W - margin.right - 12).attr("y", margin.top + 18)
        .attr("text-anchor", "end").attr("fill", "#b3bac7").attr("font-size", 11)
        .text("Updating recent history…");
    }
  }
  // Clip every series to the plotting region, including live endpoints.
  svg.append("defs").append("clipPath").attr("id", clipId).append("rect")
    .attr("x", margin.left - 4).attr("y", margin.top).attr("width", W - margin.left - margin.right + 8)
    .attr("height", plotBottom - margin.top);
  const curves = svg.append("g").attr("clip-path", `url(#${clipId})`)
    .selectAll("g").data(visible, s => s.tenorDays).join("g").attr("class", "tenor-series");
  curves.append("path").attr("class", "tenor-line").attr("d", s => skewTimeSeriesPath(s.points, xPosition, y, anchors))
    .attr("fill", "none").attr("stroke", s => TENOR_COLORS[s.tenorDays]).attr("stroke-width", 1.65);
  drawAnnotations(svg, annotations, W, plotBottom);
}
onMounted(() => {
  draw();
  if (typeof ResizeObserver !== "undefined" && svgRef.value?.parentElement) {
    resizeObserver = new ResizeObserver(draw);
    resizeObserver.observe(svgRef.value.parentElement);
  }
});
onBeforeUnmount(() => {
  resizeObserver?.disconnect();
});
watch(() => [props.data, props.resolution, props.visibleTenors, props.asset, props.deltaLabel, props.loading, props.showIndex, props.indexPoints], draw);
defineExpose({ exportPng: (options = {}) => exportChartToPng({
  element: svgRef.value,
  filename: `${props.asset}-${props.deltaLabel.replace("Δ", "delta")}-skew-history-${props.resolution}.png`,
  background: "#000", scale: 3,
  title: `${props.asset} · ${props.deltaLabel} call IV − put IV · Skew`,
  ...options,
  prepareSvgClone: clone => clone.querySelectorAll("[data-export-omit], title").forEach(node => node.remove()),
}) });
</script>
<template>
  <div class="chart-scroll">
    <svg ref="svgRef" role="img" :aria-label="`${asset} ${deltaLabel} call-minus-put skew over time, with red-to-blue lines for each constant tenor${showIndex ? ' and an index-price panel below, sharing the date axis' : ''}`"></svg>
  </div>
</template>
