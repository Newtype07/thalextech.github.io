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
const svgRef = ref(null), tooltipVisible = ref(false), tooltipText = ref(""), tooltipStyle = ref({});
const clipId = `skew-time-${useId()}`;
const stamp = d3.utcFormat("%d %b %Y %H:%M UTC");
const signed = value => `${d3.format("+.2f")(value * 100)} vol pts`;
let hideTimer, resizeObserver;
function keepTooltip() { clearTimeout(hideTimer); }
function hideTooltip(immediate = false) {
  clearTimeout(hideTimer);
  if (immediate) tooltipVisible.value = false;
  else hideTimer = setTimeout(() => { tooltipVisible.value = false; }, 100);
}
function showTooltip(event, text) {
  clearTimeout(hideTimer);
  const bounds = event.currentTarget.getBoundingClientRect();
  const width = Math.min(440, window.innerWidth - 24);
  const clientX = Number.isFinite(event.clientX) ? event.clientX : bounds.left + bounds.width / 2;
  const clientY = Number.isFinite(event.clientY) ? event.clientY : bounds.bottom;
  tooltipStyle.value = {
    width: `${width}px`,
    left: `${Math.max(12, Math.min(clientX + 16, window.innerWidth - width - 12))}px`,
    top: `${Math.max(12, Math.min(clientY + 16, window.innerHeight - 280))}px`,
    maxHeight: `${Math.max(100, window.innerHeight - 32)}px`,
  };
  tooltipText.value = text; tooltipVisible.value = true;
}
function draw() {
  if (!svgRef.value) return;
  const host = svgRef.value.parentElement;
  const W = Math.max(360, host.clientWidth || 1200);
  const H = host.clientHeight || 620;
  const margin = { top: 42, right: 24, bottom: 44, left: 24 };
  const plotRight = W - margin.right, plotBottom = H - margin.bottom;
  hideTooltip(true);
  const svg = d3.select(svgRef.value);
  svg.selectAll("*").remove();
  svg.attr("viewBox", `0 0 ${W} ${H}`).style("min-width", `${W}px`)
    .attr("font-family", '"Helvetica Neue", Helvetica, Arial, sans-serif');
  svg.append("rect").attr("width", W).attr("height", H).attr("fill", "#000");

  const visible = props.data.series.filter(s => props.visibleTenors.includes(s.tenorDays));
  const points = visible.flatMap(s => s.points.filter(Boolean));
  if (!points.length || !props.data.timestamps.length) {
    svg.append("text").attr("x", W / 2).attr("y", H / 2).attr("text-anchor", "middle")
      .attr("fill", "#777b83").attr("font-size", 15)
      .text(!props.visibleTenors.length ? "Select a tenor" : props.loading ? "Loading skew history…" : "No observations available for this history window.");
    return;
  }
  let from = props.data.from, to = props.data.to;
  if (from === to) { from -= 1800; to += 1800; }
  const x = d3.scaleUtc([new Date(from * 1000), new Date(to * 1000)], [margin.left, plotRight]);
  const xPosition = ts => x(new Date(ts * 1000));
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
  // Price has its own scale and stays behind the skew curves, without another line.
  const indexPoints = props.indexPoints.filter(p => p.ts >= from && p.ts <= to && Number.isFinite(p.price) && p.price > 0);
  const indexByTime = new Map(indexPoints.map(p => [p.ts, p.price]));
  if (props.showIndex && indexPoints.length) {
    const lowPoint = d3.least(indexPoints, p => p.price);
    const highPoint = d3.greatest(indexPoints, p => p.price);
    const priceLow = lowPoint.price, priceHigh = highPoint.price;
    const pricePad = Math.max((priceHigh - priceLow) * 0.12, priceHigh * 0.005);
    const priceY = d3.scaleLinear([priceLow - pricePad, priceHigh + pricePad], [plotBottom, margin.top]);
    svg.append("g").attr("class", "index-scatter").attr("pointer-events", "none")
      .selectAll("circle").data(indexPoints).join("circle")
      .attr("cx", p => xPosition(p.ts)).attr("cy", p => priceY(p.price))
      .attr("r", 2).attr("fill", "#b2bac9").attr("fill-opacity", 0.3);
    for (const point of priceLow === priceHigh ? [highPoint] : [highPoint, lowPoint]) {
      const label = priceLow === priceHigh ? "Index" : point === highPoint ? "Index high" : "Index low";
      annotations.push({ kind: "index", x: xPosition(point.ts), y: priceY(point.price),
        above: point === highPoint, color: "#8993a3", text: `${label} ${d3.format("$,.0f")(point.price)}` });
    }
  }
  svg.append("line").attr("x1", margin.left).attr("x2", plotRight)
    .attr("y1", y(0)).attr("y2", y(0)).attr("stroke", "#292b30");
  const { interval, format } = skewDateTicks(props.resolution);
  const bottomAxis = svg.append("g").attr("class", "skew-date-ticks").attr("transform", `translate(0,${plotBottom})`)
    .call(d3.axisBottom(x).ticks(interval).tickFormat(format).tickSize(0).tickPadding(12));
  bottomAxis.select(".domain").remove();
  bottomAxis.selectAll("text").attr("fill", "#898e97").attr("font-size", 11);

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
        .attr("width", Math.max(0, W - margin.right - left)).attr("height", H - margin.top - margin.bottom)
        .attr("fill", "#adb7ca").attr("fill-opacity", 0.045).attr("pointer-events", "none");
      svg.append("text").attr("data-export-omit", "").attr("x", W - margin.right - 12).attr("y", margin.top + 18)
        .attr("text-anchor", "end").attr("fill", "#b3bac7").attr("font-size", 11)
        .text("Updating recent history…");
    }
  }
  // Clip every series to the plotting region, including live endpoints.
  svg.append("defs").append("clipPath").attr("id", clipId).append("rect")
    .attr("x", margin.left - 4).attr("y", margin.top).attr("width", W - margin.left - margin.right + 8)
    .attr("height", H - margin.top - margin.bottom);
  const curves = svg.append("g").attr("clip-path", `url(#${clipId})`)
    .selectAll("g").data(visible, s => s.tenorDays).join("g").attr("class", "tenor-series");
  curves.append("path").attr("class", "tenor-line").attr("d", s => skewTimeSeriesPath(s.points, xPosition, y, anchors))
    .attr("fill", "none").attr("stroke", s => TENOR_COLORS[s.tenorDays]).attr("stroke-width", 1.65);
  const extrema = svg.append("g").attr("pointer-events", "none").selectAll("g").data(annotations).join("g")
    .attr("class", item => `${item.kind}-extreme`);
  extrema.append("circle").attr("cx", item => item.x).attr("cy", item => item.y)
    .attr("r", 3).attr("fill", item => item.color).attr("stroke", "#000").attr("stroke-width", 1);
  const placed = [];
  extrema.append("text").attr("fill", item => item.kind === "index" ? "#8993a3" : "#e8eaed")
    .attr("font-size", 11).attr("stroke", "#000").attr("stroke-width", 3).attr("paint-order", "stroke")
    .text(item => item.text).each(function(item) {
      const width = this.getComputedTextLength();
      const left = Math.max(8, Math.min(W - 8 - width, item.x - width / 2));
      const baseline = item.y + (item.above ? -10 : 16);
      const direction = item.above ? -1 : 1;
      const candidates = [0, direction * 15, -direction * 15, direction * 30, -direction * 30];
      const labelY = candidates.map(offset => baseline + offset).find(candidate =>
        candidate > 12 && candidate < plotBottom + 8 && placed.every(other =>
          Math.abs(other.y - candidate) >= 15 || left + width + 6 <= other.left || other.right + 6 <= left)) ?? baseline;
      d3.select(this).attr("x", left).attr("y", labelY);
      placed.push({ left, right: left + width, y: labelY });
    });

  const crosshair = svg.append("g").attr("data-export-omit", "").attr("display", "none").attr("pointer-events", "none");
  crosshair.append("line").attr("y1", margin.top).attr("y2", H - margin.bottom)
    .attr("stroke", "#858a95").attr("stroke-dasharray", "3 5").attr("stroke-opacity", 0.65);
  const inspect = (event, index) => {
    const ts = props.data.timestamps[index];
    const rows = visible.map(s => ({ tenorDays: s.tenorDays, point: s.points[index] }));
    crosshair.attr("display", null).select("line").attr("x1", xPosition(ts)).attr("x2", xPosition(ts));
    crosshair.selectAll("circle").data(rows.filter(row => row.point)).join("circle")
      .attr("cx", xPosition(ts)).attr("cy", row => y(row.point.skew)).attr("r", 3)
      .attr("fill", row => TENOR_COLORS[row.tenorDays]).attr("stroke", "#0a0b0e").attr("stroke-width", 1);
    showTooltip(event, [stamp(new Date(ts * 1000)),
      ...rows.map(row => `${tenorLegendLabel(row.tenorDays)} · ${row.point ? signed(row.point.skew) : "Unavailable"}`),
      ...(props.showIndex ? [`${props.asset} index · ${indexByTime.has(ts) ? `$${d3.format(",.2f")(indexByTime.get(ts))}` : "Unavailable"}`] : []),
      rows.some(row => row.point?.live) ? "Latest: live marks" : "Closing mark IV · Constant delta / maturity",
      "Observed values · Lines visually smoothed",
    ].join("\n"));
  };
  let inspectedIndex = props.data.timestamps.length - 1;
  svg.append("rect").attr("data-export-omit", "").attr("fill", "transparent")
    .attr("x", margin.left).attr("y", margin.top).attr("width", W - margin.left - margin.right)
    .attr("height", H - margin.top - margin.bottom).attr("tabindex", 0)
    .attr("aria-label", "Inspect skew over time. Use left and right arrows to move between timestamps.")
    .on("pointermove", event => {
      const [px] = d3.pointer(event, svgRef.value);
      inspectedIndex = d3.bisectCenter(props.data.timestamps, x.invert(px).getTime() / 1000);
      inspect(event, inspectedIndex);
    })
    .on("pointerleave blur", () => { crosshair.attr("display", "none"); hideTooltip(); })
    .on("focus", event => inspect(event, inspectedIndex))
    .on("keydown", event => {
      if (event.key === "Escape") { crosshair.attr("display", "none"); hideTooltip(true); }
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        inspectedIndex = Math.max(0, Math.min(props.data.timestamps.length - 1, inspectedIndex + (event.key === "ArrowRight" ? 1 : -1)));
        inspect(event, inspectedIndex);
      }
    });
}
onMounted(() => {
  draw();
  if (typeof ResizeObserver !== "undefined" && svgRef.value?.parentElement) {
    resizeObserver = new ResizeObserver(draw);
    resizeObserver.observe(svgRef.value.parentElement);
  }
});
onBeforeUnmount(() => {
  clearTimeout(hideTimer);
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
    <svg ref="svgRef" role="img" :aria-label="`${asset} ${deltaLabel} call-minus-put skew over time, with red-to-blue lines for each constant tenor${showIndex ? ' and background index-price dots on a separate USD scale' : ''}`"></svg>
  </div>
  <Teleport to="body">
    <div v-if="tooltipVisible" class="source-tooltip" role="tooltip" :style="tooltipStyle"
      @mouseenter="keepTooltip" @mouseleave="hideTooltip()">{{ tooltipText }}</div>
  </Teleport>
</template>
<style scoped>
.source-tooltip {
  position: fixed; z-index: 1000; overflow-y: auto; box-sizing: border-box;
  padding: 16px 18px; border: 1px solid #414751; border-radius: 8px;
  background: #15181d; color: #f0f2f5; box-shadow: 0 10px 32px rgba(0,0,0,.5);
  font-family: "Helvetica Neue", Helvetica, Arial, sans-serif;
  font-size: 13px; line-height: 1.7; white-space: pre-line;
}
</style>
