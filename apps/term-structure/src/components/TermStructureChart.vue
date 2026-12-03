<script setup>
import * as d3 from "d3";
import { onBeforeUnmount, onMounted, ref, useId, watch } from "vue";
import { exportChartToPng } from "../../../../lib/export-png.js";
const props = defineProps({
  current: Array,
  expiries: { type: Array, default: () => [] },
  history: Array,
  chartStyle: { type: String, default: "scatter" },
  snapshots: { type: Array, default: () => [] },
  snapshotResolution: { type: String, default: "" },
  asset: String,
  sliceLabel: String,
  view: { type: String, default: "iv" },
  loading: Boolean,
  realized: { type: Array, default: () => [] },
});
const svgRef = ref(null);
const snapshotClipId = `term-snapshots-${useId()}`;
const tooltipVisible = ref(false);
const tooltipText = ref("");
const tooltipStyle = ref({});
const tooltipId = "term-structure-source-tooltip";
let tooltipHideTimer, resizeObserver;
const date = d3.utcFormat("%d %b %y"),
  stamp = d3.utcFormat("%d %b %Y %H:%M UTC");
let renderedHistory = null;
let historyScaleKey = "";
let cachedHistoryLayer = null;
function keepSourceTooltip() {
  clearTimeout(tooltipHideTimer);
}
function hideSourceTooltip(immediate = false) {
  keepSourceTooltip();
  if (immediate) tooltipVisible.value = false;
  else tooltipHideTimer = setTimeout(() => { tooltipVisible.value = false; }, 150);
}
function showTooltip(event, text) {
  keepSourceTooltip();
  const bounds = event.currentTarget.getBoundingClientRect();
  const width = Math.min(720, window.innerWidth - 24);
  const top = Math.min(bounds.bottom + 10, window.innerHeight - 140);
  tooltipStyle.value = {
    width: `${width}px`,
    left: `${Math.max(12, Math.min(bounds.left + bounds.width / 2 - width / 2, window.innerWidth - width - 12))}px`,
    top: `${Math.max(12, top)}px`,
    maxHeight: `${Math.max(100, window.innerHeight - top - 16)}px`,
  };
  tooltipText.value = text;
  tooltipVisible.value = true;
}
function dismissSourceTooltip(event) {
  if (event.key === "Escape") hideSourceTooltip(true);
}
function draw() {
  if (!svgRef.value) return;
  const svg = d3.select(svgRef.value);
  const linesMode = props.chartStyle === "lines";
  const host = svgRef.value.parentElement;
  const expiries = props.expiries.length
    ? props.expiries
    : [
        ...new Set([...props.current, ...props.history].map((p) => p.expiry)),
      ].sort((a, b) => a - b);
  // Keep each expiry date and IV value legible on narrow, scrollable charts.
  const margin = { top: linesMode ? 48 : 36, right: 30, bottom: 44, left: linesMode ? 112 : 66 };
  const minWidth = expiries.length * 48 + margin.left + margin.right;
  const W = Math.max(host?.clientWidth || 1280, minWidth);
  const H = host?.clientHeight || 600;
  const expiryAxisY = H - margin.bottom;
  const plotBottom = expiryAxisY - 42;
  const plottedHistory = linesMode
    ? props.snapshots.flatMap(snapshot => snapshot.points.filter(Boolean))
    : props.history;
  const plottedCurrent = linesMode ? [] : props.current;
  // Retain the large dot cloud across live-quote and status updates.
  let historyLayer = svg.select(".history-cloud");
  if (historyLayer.empty() && cachedHistoryLayer) historyLayer = cachedHistoryLayer;
  historyLayer.remove();
  svg.selectAll("*").remove();
  svg
    .attr("viewBox", `0 0 ${W} ${H}`)
    .style("min-width", `${W}px`)
    .attr(
      "font-family",
      '"Helvetica Neue", Helvetica, -apple-system, sans-serif',
    );
  svg.append("rect").attr("width", W).attr("height", H).attr("fill", "#000000");
  if (
    !plottedCurrent.length &&
    !plottedHistory.length &&
    !props.realized.some((p) => p.iv != null)
  ) {
    renderedHistory = null;
    historyScaleKey = "";
    cachedHistoryLayer = linesMode ? historyLayer : null;
    svg
      .append("text")
      .attr("x", W / 2)
      .attr("y", H / 2)
      .attr("text-anchor", "middle")
      .attr("fill", "#70767d")
      .attr("font-size", 16)
      .text(
        props.loading
          ? "Fetching live term structure…"
          : linesMode
            ? "No historical snapshots available for the selected period."
            : props.view === "forward"
            ? "No forward vol available. Both adjacent expiries and nonnegative forward variance are required."
            : "No interpolated IV available. Try ATM, Live marks or refresh.",
      );
    return;
  }
  const positions = new Map(expiries.map((expiry, index) => [expiry, index]));
  const shortDate = d3.utcFormat("%-d %b");
  const periodLabel = (expiry) => {
    const index = positions.get(expiry);
    return props.view === "forward"
      ? `${index ? shortDate(new Date(expiries[index - 1] * 1000)) : "Now"} → ${date(new Date(expiry * 1000))}`
      : date(new Date(expiry * 1000));
  };
  const x = d3
    .scalePoint(expiries, [margin.left, W - margin.right])
    .padding(0.48);
  const snapshotCeiling = linesMode && props.view === "iv" ? 1 : Infinity;
  const highlightedPoints = linesMode && props.view === "forward" ? props.snapshots
    .filter(snapshot => snapshot.highlightLabel || snapshot.ageIndex === 0)
    .flatMap(snapshot => snapshot.points.filter(Boolean)) : [];
  const linePoints = linesMode
    ? (highlightedPoints.length ? highlightedPoints : plottedHistory)
    : plottedCurrent;
  const ivValues = linePoints.map(point => point.iv).filter(Number.isFinite);
  const rvPoints = props.realized.filter(point => Number.isFinite(point.iv));
  let offScaleRv;
  if (!linesMode && ivValues.length && rvPoints.length >= 3) {
    const peak = d3.greatest(rvPoints, point => point.iv);
    const otherValues = [...ivValues, ...rvPoints.filter(point => point !== peak).map(point => point.iv)];
    const [low, high] = d3.extent(otherValues);
    // Keep an isolated RV spike off the scale if the gap would more than double
    // the range of the other quotes. Require at least ten vol points of separation.
    if (peak.iv - high > Math.max(high - low, 0.1)) offScaleRv = peak;
  }
  const inRangeRv = point => Number.isFinite(point.iv) && point !== offScaleRv;
  const lineValues = [...ivValues, ...rvPoints.filter(inRangeRv).map(point => point.iv)];
  // The scatter cloud provides context. Only use its range before either line is available.
  const [lo, hi] = lineValues.length ? d3.extent(lineValues) : d3.extent(plottedHistory, point => point.iv);
  // Calculate padding from the visible range so off-scale values cannot expand the lower bound.
  const scaleLow = lo >= snapshotCeiling ? snapshotCeiling - 0.05 : lo;
  const scaleHigh = Math.min(hi, snapshotCeiling);
  const plotHeight = plotBottom - margin.top;
  const snapshotPadding = Math.max(0.05, 20 / Math.max(150, plotHeight));
  const pad = Math.max((scaleHigh - scaleLow) * (linesMode ? snapshotPadding : 0.12), 0.015);
  const extraPadding = linesMode ? 0 : 0.05;
  const y = d3
    .scaleLinear(
      [Math.max(0, scaleLow * (1 - extraPadding) - pad), Math.min(snapshotCeiling, scaleHigh * (1 + extraPadding) + pad)],
      [plotBottom, margin.top],
    );
  const volTickCount = Math.max(3, Math.min(6, Math.floor(plotHeight / 140)));
  const styleAxis = axis => {
    axis.select(".domain").remove();
    axis.selectAll("text").attr("fill", "#898e97").attr("font-size", 11);
  };
  const volAxis = svg.append("g").attr("class", "vol-ticks")
    .attr("transform", `translate(${margin.left},0)`)
    .call(d3.axisLeft(y).ticks(volTickCount, "%")
      .tickSizeInner(-(W - margin.left - margin.right)).tickSizeOuter(0).tickPadding(12))
    .call(styleAxis);
  volAxis.selectAll("line").attr("stroke", "#1c1c20");
  svg.append("g").attr("class", "expiry-ticks")
    .attr("transform", `translate(0,${expiryAxisY})`)
    .call(d3.axisBottom(x)
      .tickFormat(expiry => shortDate(new Date(expiry * 1000))).tickSize(0).tickPadding(12))
    .call(styleAxis);

  if (!linesMode) {
    historyLayer = historyLayer.empty()
      ? svg.append("g").attr("class", "history-cloud")
      : svg.append(() => historyLayer.node());
    const jitterWidth = Math.min(x.step() * 0.14, 20);
    // Stable decorative jitter: timestamps never change vertical observations.
    const jitter = (p) =>
      ((Math.sin(p.ts * 0.013 + p.expiry * 0.007) * 43758.5453) % 1) *
      jitterWidth;
    const scaleKey = JSON.stringify([expiries, x.range(), y.domain(), y.range(), props.view]);
    if (renderedHistory !== props.history || historyScaleKey !== scaleKey) {
      const [minIv, maxIv] = y.domain();
      const describeObservation = (p) =>
        `${periodLabel(p.expiry)} · ${(p.iv * 100).toFixed(2)}%\nHourly close: ${stamp(new Date(p.ts * 1000))}${p.clamped ? "\nNearest-strike ATM fallback in an IV input" : ""}`;
      const dotX = point => x(point.expiry) + jitter(point);
      const visibleHistory = props.history.filter(point => point.iv >= minIv && point.iv <= maxIv);
      historyLayer
        .selectAll("circle")
        .data(visibleHistory, p => `${p.expiry}:${p.ts}`)
        .join(enter => {
          const circle = enter.append("circle");
          circle.append("title");
          return circle;
        })
        .attr("cx", dotX)
        .attr("cy", (p) => y(p.iv))
        .attr("r", 1.8)
        .attr("fill", "#ffffff")
        .attr("fill-opacity", 0.24)
        .select("title").text(describeObservation);
      renderedHistory = props.history;
      historyScaleKey = scaleKey;
    }
  }
  cachedHistoryLayer = historyLayer.empty() ? null : historyLayer;
  const line = d3
    .line()
    .defined((p) => p != null)
    .x((p) => x(p.expiry))
    .y((p) => y(p.iv))
    .curve(d3.curveMonotoneX);
  if (linesMode && props.snapshots.length) {
    const [minIv, maxIv] = y.domain();
    const visibleSnapshotPoint = point => point && point.iv >= minIv && point.iv <= maxIv;
    const [historyLow, historyHigh] = d3.extent(plottedHistory, point => point.iv);
    const highLabel = props.view === "iv" ? `↑ IV up to ${d3.format(".1%")(historyHigh)} (off scale)`
      : `↑ Faint snapshots up to ${d3.format(".1%")(historyHigh)}`;
    const offScaleNotes = [
      { show: historyHigh > maxIv, y: margin.top - 10, text: highLabel },
      { show: historyLow < minIv, y: plotBottom + 18, text: `↓ Faint snapshots down to ${d3.format(".1%")(historyLow)}` },
    ].filter(note => note.show);
    if (offScaleNotes.length) {
      svg.append("clipPath").attr("id", snapshotClipId).append("rect")
        .attr("y", margin.top).attr("width", W).attr("height", plotHeight);
      svg.append("g").attr("class", "snapshot-off-scale").selectAll("text").data(offScaleNotes).join("text")
        .attr("x", W - margin.right).attr("y", note => note.y)
        .attr("text-anchor", "end").attr("fill", "#898e97").attr("font-size", 11)
        .text(note => note.text);
    }
    // Draw context first and selected stages on top, with today's close last.
    const ordered = [
      ...props.snapshots.filter(snapshot => !snapshot.highlightLabel),
      ...props.snapshots.filter(snapshot => snapshot.highlightLabel).sort((a, b) => a.ts - b.ts),
    ];
    const oldestAge = Math.max(1, ...props.snapshots.map(snapshot => snapshot.ageIndex));
    const contextOpacity = props.snapshotResolution === "daily" ? 0.095 : 0.065;
    const brightness = snapshot => snapshot.ageIndex === 0 ? 1
      : snapshot.highlightLabel ? 0.4 + 0.38 * (1 - snapshot.ageIndex / oldestAge) : contextOpacity;
    const curves = svg.append("g").attr("class", "snapshot-curves")
      .attr("clip-path", offScaleNotes.length ? `url(#${snapshotClipId})` : null)
      .selectAll("g").data(ordered, snapshot => snapshot.ts).join("g")
      .attr("class", snapshot => `snapshot-curve${snapshot.highlightLabel ? " snapshot-highlight" : ""}`)
      .attr("data-timestamp", snapshot => snapshot.ts)
      .attr("opacity", brightness)
      .on("mouseenter.snapshot", (event, snapshot) => showTooltip(event, [
        `Historical ${props.view === "forward" ? "forward vol" : "IV"} snapshot: ${stamp(new Date(snapshot.ts * 1000))}`,
        ...snapshot.points.map((point, index) => point
          ? `${periodLabel(point.expiry)}: ${(point.iv * 100).toFixed(2)}%`
          : `${periodLabel(expiries[index])}: unavailable`),
      ].join("\n")))
      .on("mouseleave.snapshot", () => hideSourceTooltip());
    curves.append("path")
      .attr("class", "snapshot-line")
      .attr("d", snapshot => {
        // A term-structure curve joins the observations that actually exist.
        // Keep forward-interval gaps, where skipping a bucket changes meaning.
        const points = props.view === "iv" ? snapshot.points.filter(Boolean) : snapshot.points;
        const available = points.filter(Boolean);
        if (available.length === 1)
          return `M${x(available[0].expiry) - 3},${y(available[0].iv)}h6`;
        return line(points);
      })
      .attr("fill", "none")
      .attr("stroke", "#ffffff")
      .attr("stroke-width", snapshot => snapshot.ageIndex === 0 ? 1.6 : snapshot.highlightLabel ? 1.1 : 0.75);
    curves.filter(snapshot => snapshot.highlightLabel)
      .selectAll("circle").data(snapshot => snapshot.points.filter(Boolean))
      .join("circle")
      .attr("cx", point => x(point.expiry))
      .attr("cy", point => y(point.iv))
      .attr("r", 2)
      .attr("fill", "#ffffff");

    const latestPoints = ordered.findLast(snapshot => snapshot.ageIndex === 0)?.points.filter(visibleSnapshotPoint) ?? [];
    const valueOffset = Math.min(7, x.step() * 0.16);
    svg.append("g").selectAll("text").data(latestPoints).join("text")
      .attr("class", "iv-value")
      .attr("x", point => x(point.expiry) + valueOffset).attr("y", point => y(point.iv) - 16)
      .attr("text-anchor", "middle").attr("fill", "#f5f5f7").attr("font-size", 11)
      .attr("stroke", "#000").attr("stroke-width", 4).attr("paint-order", "stroke")
      .text(point => d3.format(".1%")(point.iv));

    const labels = ordered.filter(snapshot => snapshot.highlightLabel).flatMap(snapshot => {
      const first = snapshot.points.find(visibleSnapshotPoint);
      return first ? [{ snapshot, x: x(first.expiry), anchorY: y(first.iv), labelY: y(first.iv) }] : [];
    }).sort((a, b) => a.anchorY - b.anchorY);
    if (labels.length) {
      const labelLayer = svg.append("g").attr("class", "snapshot-labels");
      // One gutter keeps labels out of every curve, including snapshots whose
      // first available maturity is later than the others.
      const labelX = d3.min(labels, label => label.x) - 16;
      const fontSize = 10;
      const text = labelLayer.selectAll("text").data(labels).join("text")
        .attr("x", labelX)
        .attr("y", 0)
        .attr("dominant-baseline", "middle")
        .attr("text-anchor", "end")
        .attr("font-size", fontSize)
        .attr("fill", "#ffffff")
        .attr("fill-opacity", label => Math.max(0.55, brightness(label.snapshot)))
        .text(label => label.snapshot.highlightLabel);
      text.each(function(label) {
        const bounds = this.getBBox?.();
        label.height = bounds?.height || fontSize;
        label.centerOffset = bounds?.height ? bounds.y + bounds.height / 2 : 0;
      });
      // Pack colliding labels symmetrically around their anchors. Subtracting
      // the required clearance turns this into an ordered cluster average.
      const clusters = [];
      labels.forEach((label, index) => {
        label.offset = index ? labels[index - 1].offset + (labels[index - 1].height + label.height) / 2 + 6 : 0;
        clusters.push({ sum: label.anchorY - label.offset, items: [label] });
        while (clusters.length > 1) {
          const right = clusters.at(-1), left = clusters.at(-2);
          if (left.sum / left.items.length <= right.sum / right.items.length) break;
          clusters.splice(-2, 2, { sum: left.sum + right.sum, items: [...left.items, ...right.items] });
        }
      });
      const lower = margin.top + labels[0].height / 2;
      const upper = plotBottom - labels.at(-1).height / 2 - labels.at(-1).offset;
      for (const cluster of clusters) {
        const center = Math.max(lower, Math.min(upper, cluster.sum / cluster.items.length));
        for (const label of cluster.items) label.labelY = center + label.offset;
      }
      text.attr("y", label => label.labelY - label.centerOffset)
        .append("title").text(label => stamp(new Date(label.snapshot.ts * 1000)));
      labelLayer.selectAll("path").data(labels.filter(label => Math.abs(label.labelY - label.anchorY) > 3 || label.x - 16 > labelX))
        .join("path")
        .attr("d", label => `M${labelX + 4},${label.labelY}H${label.x - 10}L${label.x},${label.anchorY}`)
        .attr("fill", "none").attr("stroke", "#ffffff").attr("stroke-opacity", 0.3)
        .attr("stroke-width", 0.75);
    }
  }
  if (props.realized.length) {
    const describeRv = (p) =>
      `${periodLabel(p.expiry)} · RV ${(p.iv * 100).toFixed(2)}%\nGarman–Klass · ${p.count}/${p.hours} hourly bars (${(p.coverage * 100).toFixed(2)}%)${p.partial ? "\nEstimated from available bars; missing hours skipped" : ""}\n${stamp(new Date(p.start * 1000))} — ${stamp(new Date(p.end * 1000))}`;
    const rvLayer = svg.append("g").attr("class", "rv-line");
    const rvLine = d3
      .line()
      .defined(inRangeRv)
      .x((p) => x(p.expiry))
      .y((p) => y(p.iv))
      .curve(d3.curveMonotoneX);
    rvLayer
      .append("path")
      .datum(props.realized)
      .attr("d", rvLine)
      .attr("fill", "none")
      .attr("stroke", "#000000")
      .attr("stroke-width", 5)
      .attr("stroke-dasharray", "6 5");
    rvLayer
      .append("path")
      .datum(props.realized)
      .attr("d", rvLine)
      .attr("fill", "none")
      .attr("stroke", "#e8eaed")
      .attr("stroke-width", 1.5)
      .attr("stroke-dasharray", "6 5");
    rvLayer
      .selectAll("circle")
      .data(rvPoints.filter(inRangeRv))
      .join("circle")
      .attr("cx", (p) => x(p.expiry))
      .attr("cy", (p) => y(p.iv))
      .attr("r", 4)
      .attr("fill", "#000000")
      .attr("stroke", "#e8eaed")
      .attr("stroke-width", 1.5)
      .append("title")
      .text(describeRv);
    if (offScaleRv) {
      const marker = svg.append("g").attr("class", "rv-off-scale");
      marker.append("text")
        .attr("x", x(offScaleRv.expiry)).attr("y", margin.top - 10)
        .attr("text-anchor", "middle").attr("fill", "#a9abb6").attr("font-size", 11)
        .text(`↑ RV ${d3.format(".1%")(offScaleRv.iv)} (off scale)`);
      marker.append("title").text(describeRv(offScaleRv));
    }
  }
  if (!linesMode) {
    const currentByExpiry = new Map(props.current.map((p) => [p.expiry, p]));
    const currentPath = expiries.map((expiry) => currentByExpiry.get(expiry));
    svg
      .append("path")
      .datum(currentPath)
      .attr("d", line)
      .attr("fill", "none")
      .attr("stroke", "#000000")
      .attr("stroke-width", 4);
    svg
      .append("path")
      .datum(currentPath)
      .attr("d", line)
      .attr("fill", "none")
      .attr("stroke", "#f5f5f7")
      .attr("stroke-width", 1.65);
    const current = svg.append("g").selectAll("g").data(props.current).join("g");
    current
      .append("circle")
      .attr("cx", (p) => x(p.expiry))
      .attr("cy", (p) => y(p.iv))
      .attr("r", 3.5)
      .attr("fill", "#fff")
      .attr("stroke", "#000000")
      .attr("stroke-width", 2);
    current
      .append("text")
      .attr("class", "iv-value")
      .attr("x", (p) => x(p.expiry))
      .attr("y", (p) => y(p.iv) - 10)
      .attr("fill", "#f5f5f7")
      .attr("font-size", 11)
      .attr("text-anchor", "middle")
      .attr("stroke", "#000000")
      .attr("stroke-width", 4)
      .attr("paint-order", "stroke")
      .text((p) => `${(p.iv * 100).toFixed(1)}%`);
    current
      .append("title")
      .text(
        (p) =>
          `${periodLabel(p.expiry)} · Live ${(p.iv * 100).toFixed(2)}%\n${p.count} historical observations · ${p.rank == null ? "No rank" : p.rank.toFixed(1) + " percentile"}${p.clamped ? "\nNearest-strike ATM fallback in an IV input" : ""}`,
      );
    const lastRv = rvPoints.findLast(inRangeRv);
    if (lastRv) {
      const rvY = y(lastRv.iv);
      const pairedIv = currentByExpiry.get(lastRv.expiry);
      const ivY = pairedIv ? y(pairedIv.iv) : Infinity;
      const labelY = rvY + 15 <= ivY ? rvY - 10 : Math.max(rvY, ivY) + 15;
      svg.append("text").attr("class", "rv-value")
        .attr("x", x(lastRv.expiry)).attr("y", labelY)
        .attr("text-anchor", "middle").attr("fill", "#a9abb6").attr("font-size", 11)
        .attr("stroke", "#000000").attr("stroke-width", 4).attr("paint-order", "stroke")
        .text(`RV ${d3.format(".1%")(lastRv.iv)}`);
    }
  }
  if (!props.history.length)
    svg
      .append("text")
      .attr("data-export-omit", "")
      .attr("x", W - margin.right)
      .attr("y", H - 20)
      .attr("text-anchor", "end")
      .attr("fill", "#70767d")
      .attr("font-size", 11)
      .text(props.loading ? "History loading…" : "No history available");
}
onMounted(() => {
  draw();
  document.addEventListener("keydown", dismissSourceTooltip);
  if (typeof ResizeObserver !== "undefined" && svgRef.value?.parentElement) {
    resizeObserver = new ResizeObserver(draw);
    resizeObserver.observe(svgRef.value.parentElement);
  }
});
onBeforeUnmount(() => {
  clearTimeout(tooltipHideTimer);
  resizeObserver?.disconnect();
  document.removeEventListener("keydown", dismissSourceTooltip);
});
watch(
  () => [
    props.current,
    props.expiries,
    props.history,
    props.chartStyle,
    props.snapshots,
    props.snapshotResolution,
    props.view,
    props.asset,
    props.sliceLabel,
    props.loading,
    props.realized,
  ],
  draw,
);
defineExpose({
  exportPng: ({ onBlob, onError } = {}) =>
    exportChartToPng({
      element: svgRef.value,
      filename: `${props.asset}-${props.sliceLabel.replaceAll(/[^a-z0-9]/gi, "-")}-term-structure-${props.view}-${props.chartStyle}${props.chartStyle === "lines" ? `-${props.snapshotResolution}` : ""}.png`,
      background: "#000000",
      title: `${props.asset} · ${props.sliceLabel} ${props.view === "forward" ? "forward volatility" : "IV"} · ${props.chartStyle === "lines" ? "Historical snapshots" : "Term structure"}`,
      scale: 3,
      onBlob,
      onError,
      // Export only the SVG; page controls, details and data-status footnotes stay outside it.
      prepareSvgClone: (clone) => {
        clone
          .querySelectorAll("[data-export-omit], title")
          .forEach((node) => node.remove());
      },
    }),
});
</script>
<template>
  <div class="chart-scroll">
    <svg
      ref="svgRef"
      role="img"
      :aria-label="`${asset} ${sliceLabel} ${view === 'forward' ? 'forward volatility' : 'IV'} term structure with historical ${chartStyle === 'lines' ? 'snapshot lines' : 'dot clouds'}`"
    ></svg>
  </div>
  <Teleport to="body">
    <div
      v-if="tooltipVisible"
      :id="tooltipId"
      class="source-tooltip"
      role="tooltip"
      tabindex="0"
      :style="tooltipStyle"
      @mouseenter="keepSourceTooltip"
      @mouseleave="hideSourceTooltip()"
      @focusin="keepSourceTooltip"
      @focusout="hideSourceTooltip()"
      @keydown.esc="hideSourceTooltip(true)"
    >{{ tooltipText }}</div>
  </Teleport>
</template>

<style scoped>
.source-tooltip {
  position: fixed;
  z-index: 1000;
  box-sizing: border-box;
  overflow-y: auto;
  padding: 18px 20px;
  border: 1px solid #414751;
  border-radius: 8px;
  background: #15181d;
  color: #f0f2f5;
  box-shadow: 0 10px 32px rgba(0, 0, 0, 0.5);
  font-family: "Helvetica Neue", Helvetica, -apple-system, sans-serif;
  font-size: 14px;
  font-weight: 400;
  line-height: 1.65;
  white-space: pre-line;
  overflow-wrap: anywhere;
  cursor: default;
}
</style>
