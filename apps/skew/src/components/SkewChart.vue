<script setup>
import * as d3 from "d3";
import { onBeforeUnmount, onMounted, ref, useId, watch } from "vue";
import { exportChartToPng } from "../../../../lib/export-png.js";
import { skewDateTicks, skewExtrema, skewExtremeSeries, skewTimeSeriesPath, TENOR_COLORS, tenorLegendLabel } from "./skew-curve.js";
const props = defineProps({
  data: { type: Object, required: true },
  visibleTenors: { type: Array, default: () => [] },
  indexSeries: { type: Array, default: () => [] },
  showIndex: Boolean,
  zoomed: Boolean,
  showSkewExtremes: Boolean,
  resolution: { type: String, default: "3m" },
  asset: String, deltaLabel: String,
  loading: Boolean,
});
const emit = defineEmits(["zoom"]);
const svgRef = ref(null);
const clipId = `skew-time-${useId()}`;
const signed = value => `${d3.format("+.2f")(value * 100)} vol pts`;
const price = d3.format("$,.0f");
const percent = d3.format("+.2%");
const closeDate = d3.utcFormat("%-d %b %Y");
const closeTime = d3.utcFormat("%-d %b %H:%M UTC");
const observationStamp = ts => (ts % 86400 === 0 ? closeDate : closeTime)(new Date(ts * 1000));
let resizeObserver;
let brushing = false;
let redrawPending = false;
const indexPins = new Set();
const skewPins = new Map();
const skewPinKey = point => `${point.tenorDays}:${point.ts}`;
const nearestIndexPoint = d3.bisector(point => point.ts).center;

function drawAnnotations(layer, annotations, width, panelBottom, removePin) {
  const extrema = layer.append("g").selectAll("g").data(annotations).join("g")
    .attr("class", item => item.pin ? `${item.kind}-pin` : `${item.kind}-extreme`)
    .attr("pointer-events", item => item.pin ? null : "none");
  extrema.filter(item => item.pin)
    .attr("role", "button").attr("tabindex", 0).attr("cursor", "pointer")
    .attr("aria-label", item => `Remove ${item.kind} label ${item.text}`)
    .on("click", (event, item) => {
      event.stopPropagation();
      removePin(item);
    })
    .on("keydown", (event, item) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      removePin(item);
    });
  extrema.append("circle").attr("cx", item => item.x).attr("cy", item => item.y)
    .attr("r", item => item.pin ? 2.5 : 3).attr("fill", item => item.color).attr("stroke", "#000").attr("stroke-width", 1);
  const placed = [];
  extrema.append("text").attr("fill", item => item.kind === "index" ? item.color : "#e8eaed")
    .attr("font-size", item => item.pin ? 10 : 11).attr("stroke", "#000").attr("stroke-width", 3).attr("paint-order", "stroke")
    .text(item => item.text).each(function(item) {
      const labelWidth = this.getComputedTextLength();
      const left = Math.max(8, Math.min(width - 8 - labelWidth, item.x - labelWidth / 2));
      const baseline = item.y + (item.above ? -13 : 19);
      const direction = item.above ? -1 : 1;
      const candidates = [0, direction * 15, -direction * 15, direction * 30, -direction * 30];
      const labelY = candidates.map(offset => baseline + offset).find(candidate =>
        (item.kind !== "skew" || (candidate - item.y) * direction >= 10) &&
        candidate > (item.labelTop ?? 12) && candidate < panelBottom + 8 && placed.every(other =>
          Math.abs(other.y - candidate) >= 15 || left + labelWidth + 6 <= other.left || other.right + 6 <= left)) ?? baseline;
      d3.select(this).attr("x", left).attr("y", labelY);
      placed.push({ left, right: left + labelWidth, y: labelY });
    });
}

function drawIndexPins(panel, pricePath, isolated, points, x, xPosition, priceY, { width, top, bottom }, extrema) {
  const layer = panel.append("g").attr("class", "index-annotations");
  const highlight = panel.append("circle").attr("class", "index-pin-preview")
    .attr("data-export-omit", "").attr("r", 3).attr("fill", "#a9abb6")
    .attr("pointer-events", "none").attr("display", "none");
  const coordinates = point => ({ x: xPosition(point.ts), y: priceY(point.price) });
  const annotation = point => ({
    ...coordinates(point), kind: "index", ts: point.ts,
    text: `${price(point.price)} · ${observationStamp(point.ts)}`,
  });
  function render() {
    layer.selectAll("*").remove();
    const pinned = points.filter(point => indexPins.has(point.ts)).map(point => ({
      ...annotation(point), pin: true, color: "#90949e",
      above: priceY(point.price) > top + 24, labelTop: top + 4,
    }));
    drawAnnotations(layer, [...extrema.filter(item => !indexPins.has(item.ts)), ...pinned], width, bottom, item => togglePin(item.ts));
  }
  function togglePin(ts) {
    if (!indexPins.delete(ts)) indexPins.add(ts);
    highlight.attr("display", "none");
    render();
  }
  function getPoint(event) {
    const [pixel] = d3.pointer(event, panel.node());
    return points[nearestIndexPoint(points, +x.invert(pixel) / 1000)];
  }
  function attachInteraction(selection, pointForEvent) {
    selection.attr("data-export-omit", "").attr("cursor", "pointer")
      .on("pointermove", (event, datum) => {
        const point = pointForEvent(event, datum);
        const { x, y } = coordinates(point);
        highlight.attr("cx", x).attr("cy", y).attr("display", indexPins.has(point.ts) ? "none" : null);
      })
      .on("pointerleave", () => highlight.attr("display", "none"))
      .on("click", (event, datum) => togglePin(pointForEvent(event, datum).ts));
  }
  const hitPath = panel.insert("path", ".index-annotations").attr("d", pricePath.attr("d"))
    .attr("fill", "none").attr("stroke", "transparent").attr("stroke-width", 18);
  const hitPoints = panel.insert("g", ".index-annotations").selectAll("circle").data(isolated).join("circle")
    .attr("cx", point => xPosition(point.ts)).attr("cy", point => priceY(point.price))
    .attr("r", 9).attr("fill", "transparent");
  attachInteraction(hitPath, getPoint);
  attachInteraction(hitPoints, (_, point) => point);
  render();
}

function drawSkewPins(svg, points, extrema, x, y, { width, left, right, top, bottom }) {
  const annotations = svg.append("g").attr("class", "skew-annotations");
  const preview = svg.append("circle").attr("data-export-omit", "").attr("class", "skew-pin-preview")
    .attr("r", 3).attr("stroke", "#000").attr("pointer-events", "none").attr("display", "none");
  const plotted = points.map(point => ({
    ...point, x: x(point.ts), y: y(point.skew), color: TENOR_COLORS[point.tenorDays],
  }));
  const nearest = d3.Delaunay.from(plotted, point => point.x, point => point.y);
  const automatic = new Map(extrema.map(item => [skewPinKey(item), item]));

  function render() {
    const pinned = plotted.filter(point => skewPins.has(skewPinKey(point))).map(point => ({
      ...point, kind: "skew", pin: true, above: point.skew >= 0,
      text: automatic.get(skewPinKey(point))?.text ??
        `${tenorLegendLabel(point.tenorDays)} · ${signed(point.skew)} · ${observationStamp(point.ts)}`,
    }));
    annotations.selectAll("*").remove();
    drawAnnotations(annotations, [...extrema.filter(item => !skewPins.has(skewPinKey(item))), ...pinned],
      width, bottom, toggle);
  }

  function toggle(point) {
    const key = skewPinKey(point);
    if (!skewPins.delete(key)) skewPins.set(key, point);
    preview.attr("display", "none");
    render();
  }

  function pointAt(event) {
    if (brushing || event.defaultPrevented) return null;
    const [px, py] = d3.pointer(event, svg.node());
    if (px < left - 4 || px > right + 4 || py < top || py > bottom) return null;
    const point = plotted[nearest.find(px, py)];
    return point && Math.hypot(point.x - px, point.y - py) <= 20 ? point : null;
  }

  svg.on("pointermove.skew-pin", event => {
    const point = pointAt(event);
    preview.attr("display", "none");
    if (point && !skewPins.has(skewPinKey(point))) {
      preview.attr("cx", point.x).attr("cy", point.y).attr("fill", point.color).attr("display", null);
    }
  }).on("pointerleave.skew-pin", () => preview.attr("display", "none"))
    .on("click.skew-pin", event => {
      const point = pointAt(event);
      if (point) toggle(point);
    });
  render();
}

function drawIndexBrush(svg, x, { top, plotBottom, indexTop, axisY }, indexPoints, indexBand) {
  const [left, right] = x.range();
  const summary = svg.append("text").attr("class", "index-brush-summary")
    .attr("x", left).attr("y", indexTop - 9).attr("fill", "#a9abb6").attr("font-size", 11);
  const brushLayer = svg.append("g").attr("class", "skew-index-brush");
  function showCloses(closes) {
    const first = closes[0], last = closes.at(-1);
    summary.attr("data-export-omit", null).text(closes.length > 1
      ? `Index closes ${price(first.price)} → ${price(last.price)} · ${percent(last.price / first.price - 1)}`
      : first ? `Index close ${price(first.price)} · ${observationStamp(first.ts)}` : "No index closes in selection");
  }
  function showWindow() {
    if (props.zoomed) showCloses(indexPoints);
    else summary.attr("data-export-omit", "").text("Drag across skew to zoom both charts");
  }
  const brush = d3.brushX().extent([[left, top], [right, plotBottom]])
    .on("start", () => { brushing = true; })
    .on("brush end", event => {
      const { selection } = event;
      indexBand.attr("display", selection ? null : "none");
      const range = selection?.map(pixel => +x.invert(pixel) / 1000);
      if (selection) {
        indexBand.attr("x", selection[0]).attr("width", selection[1] - selection[0]);
        const [from, to] = range;
        showCloses(indexPoints.filter(point => point.ts >= from && point.ts <= to));
      } else showWindow();
      if (event.type === "end") {
        brushing = false;
        if (range) emit("zoom", range);
        else if (redrawPending) queueMicrotask(draw);
      }
    });
  indexBand.attr("y", indexTop).attr("height", axisY - indexTop);
  brushLayer.call(brush);
  brushLayer.select(".selection").attr("fill", "#e8eaed").attr("fill-opacity", 0.10)
    .attr("stroke", "#a9abb6").attr("stroke-opacity", 0.45);
  brushLayer.selectAll(".handle").attr("data-export-omit", "");
  showWindow();
}

function draw() {
  if (!svgRef.value) return;
  if (brushing) {
    redrawPending = true;
    return;
  }
  redrawPending = false;
  const host = svgRef.value.parentElement;
  const W = Math.max(360, host.clientWidth || 1200);
  const H = host.clientHeight || 620;
  const margin = { top: 42, right: 24, bottom: 44, left: 24 };
  const plotRight = W - margin.right, axisY = H - margin.bottom;
  const svg = d3.select(svgRef.value);
  svg.on(".skew-pin", null).selectAll("*").remove();
  svg.attr("viewBox", `0 0 ${W} ${H}`).style("min-width", `${W}px`)
    .attr("font-family", '"Helvetica Neue", Helvetica, Arial, sans-serif');
  svg.append("rect").attr("width", W).attr("height", H).attr("fill", "#000");

  const visible = props.data.series.filter(s => props.visibleTenors.includes(s.tenorDays));
  const points = visible.flatMap(s => s.points.filter(Boolean));
  const { timestamps } = props.data;
  const indexSeries = props.indexSeries;
  const indexPoints = indexSeries.filter(Boolean);
  const indexTop = axisY - Math.max(96, (axisY - margin.top) * 0.30);
  const indexVisible = indexPoints.length > 0 || (props.showIndex && props.zoomed);
  const plotBottom = indexVisible ? indexTop - 34 : axisY;
  if (!points.length) {
    svg.append("text").attr("x", W / 2).attr("y", (margin.top + plotBottom) / 2).attr("text-anchor", "middle")
      .attr("fill", "#777b83").attr("font-size", 15)
      .text(!props.visibleTenors.length ? "Select a tenor" : props.loading ? "Loading skew history…" : "No observations available for this history window.");
  }
  if (!timestamps.length || (!points.length && !indexVisible)) return;
  let from = props.data.from, to = props.data.to;
  if (from === to) { from -= 1800; to += 1800; }
  const x = d3.scaleUtc([new Date(from * 1000), new Date(to * 1000)], [margin.left, plotRight]);
  const xPosition = ts => x(new Date(ts * 1000));
  const { interval, format } = skewDateTicks(props.resolution);
  const bottomAxis = svg.append("g").attr("class", "skew-date-ticks").attr("transform", `translate(0,${axisY})`)
    .call(d3.axisBottom(x).ticks(props.zoomed ? Math.max(2, Math.floor((plotRight - margin.left) / 115)) : interval)
      .tickFormat(props.zoomed ? null : format).tickSize(0).tickPadding(12));
  bottomAxis.select(".domain").remove();
  bottomAxis.selectAll("text").attr("fill", "#898e97").attr("font-size", 11);

  let indexBand;
  if (indexVisible) indexBand = svg.append("rect").attr("class", "index-brush-band")
    .attr("fill", "#e8eaed").attr("fill-opacity", 0.10).attr("display", "none");
  if (indexPoints.length) {
    const low = d3.least(indexPoints, point => point.price);
    const high = d3.greatest(indexPoints, point => point.price);
    const pad = Math.max((high.price - low.price) * 0.08, high.price * 0.005);
    const priceY = d3.scaleLinear([low.price - pad, high.price + pad], [axisY - 16, indexTop + 12]);
    const indexPanel = svg.append("g").attr("class", "index-panel");
    const pricePath = indexPanel.append("path").attr("class", "index-price-line").datum(indexSeries)
      .attr("d", d3.line().defined(Boolean).x(point => xPosition(point.ts)).y(point => priceY(point.price)))
      .attr("fill", "none").attr("stroke", "#898e97").attr("stroke-width", 1.15);
    const isolated = indexSeries.filter((point, i) => point && !indexSeries[i - 1] && !indexSeries[i + 1]);
    indexPanel.append("g").selectAll("circle")
      .data(isolated).join("circle")
      .attr("cx", point => xPosition(point.ts)).attr("cy", point => priceY(point.price)).attr("r", 1.5).attr("fill", "#898e97");
    const extrema = low.price === high.price ? [high] : [high, low];
    const annotations = extrema.map(point => {
      const label = low.price === high.price ? "Index" : point === high ? "Index high" : "Index low";
      return { kind: "index", ts: point.ts, x: xPosition(point.ts), y: priceY(point.price), above: point === high,
        color: "#a9abb6", text: `${label} ${price(point.price)} · ${observationStamp(point.ts)}` };
    });
    drawIndexPins(indexPanel, pricePath, isolated, indexPoints, x, xPosition, priceY,
      { width: W, top: indexTop, bottom: axisY }, annotations);
  }
  if (!points.length) {
    if (indexBand) drawIndexBrush(svg, x, { top: margin.top, plotBottom, indexTop, axisY }, indexPoints, indexBand);
    return;
  }
  const pointKeys = new Set(points.map(skewPinKey));
  const retainedPins = [...skewPins.values()].filter(point =>
    props.visibleTenors.includes(point.tenorDays) && point.ts >= from && point.ts <= to && !pointKeys.has(skewPinKey(point)));
  const selectable = [...points, ...retainedPins];
  const [lo, hi] = d3.extent([0, ...selectable.map(p => p.skew)]);
  const pad = Math.max((hi - lo) * 0.12, 0.005);
  const y = d3.scaleLinear([lo - pad, hi + pad], [plotBottom, margin.top]);
  const { low, high } = skewExtrema(points);
  const annotations = (high ? [high, low] : []).map(point => ({
    kind: "skew", ts: point.ts, tenorDays: point.tenorDays, x: xPosition(point.ts), y: y(point.skew), above: point.skew >= 0,
    color: TENOR_COLORS[point.tenorDays],
    text: `${point === high ? "High" : "Low"} ${tenorLegendLabel(point.tenorDays)} · ${signed(point.skew)} · ${observationStamp(point.ts)}`,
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
  curves.append("path").attr("class", "tenor-line")
    .attr("d", s => skewTimeSeriesPath(s.points, xPosition, y, { smooth: !props.zoomed }))
    .attr("fill", "none").attr("stroke", s => TENOR_COLORS[s.tenorDays]).attr("stroke-width", 1.65);
  if (props.showSkewExtremes) {
    const extremes = skewExtremeSeries(timestamps, visible);
    const overlay = svg.append("g").attr("class", "skew-extremes-overlay")
      .attr("clip-path", `url(#${clipId})`).attr("opacity", 0.55).attr("pointer-events", "none");
    overlay.selectAll("path").data(extremes).join("path")
      .attr("d", d3.line().defined(Boolean).x(point => xPosition(point.ts)).y(point => y(point.skew)))
      .attr("fill", "none").attr("stroke", "#e8eaed").attr("stroke-width", 1.1).attr("stroke-dasharray", "4 4");
    overlay.selectAll("circle")
      .data(extremes.flatMap(series => series.filter((point, i) => point && !series[i - 1] && !series[i + 1])))
      .join("circle").attr("cx", point => xPosition(point.ts)).attr("cy", point => y(point.skew))
      .attr("r", 1.5).attr("fill", "#e8eaed");
  }
  if (indexBand) drawIndexBrush(svg, x, { top: margin.top, plotBottom, indexTop, axisY }, indexPoints, indexBand);
  drawSkewPins(svg, selectable, annotations, xPosition, y,
    { width: W, left: margin.left, right: plotRight, top: margin.top, bottom: plotBottom });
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
watch(() => [props.data, props.resolution, props.visibleTenors, props.asset, props.deltaLabel, props.loading, props.showIndex, props.indexSeries, props.showSkewExtremes, props.zoomed], draw);
watch(() => props.asset, () => indexPins.clear(), { flush: "sync" });
watch(() => [props.asset, props.deltaLabel], () => skewPins.clear(), { flush: "sync" });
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
    <svg ref="svgRef" role="group" :aria-label="`${asset} ${deltaLabel} call-minus-put skew over time, with red-to-blue lines for each constant tenor${showSkewExtremes ? ', dashed lines for the lowest negative and highest positive skew' : ''}${showIndex ? ' and an index-price panel below, sharing the date axis. Click the index line to pin a price label.' : ''}. Click near a skew observation to pin its label.`"></svg>
  </div>
</template>
