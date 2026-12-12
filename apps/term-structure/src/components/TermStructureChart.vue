<script setup>
import * as d3 from "d3";
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from "vue";
import { exportChartToPng } from "../../../../lib/export-png.js";
const props = defineProps({
  current: Array,
  expiries: { type: Array, default: () => [] },
  history: Array,
  asOf: Number,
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
const hoveredPoint = ref(null);
const snapshotClipId = `term-snapshots-${useId()}`;
let resizeObserver;
const date = d3.utcFormat("%d %b %y"),
  stamp = d3.utcFormat("%d %b %Y %H:%M UTC");
const formatIndex = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format;
const DAY = 86400;
const TRAIL_DAYS = 7;
const IV_LABEL_SIZE = 9;
const windowStart = computed(() => props.asOf - TRAIL_DAYS * DAY);
const listedExpiries = computed(() => props.expiries.length
  ? props.expiries
  : [...new Set([...props.current, ...props.history].map(point => point.expiry))].sort((a, b) => a - b));
const liveExpiries = computed(() => listedExpiries.value.filter(expiry => expiry > props.asOf));
const trailHistory = computed(() => {
  const live = new Set(liveExpiries.value);
  return props.history.filter(point =>
    live.has(point.expiry) && point.ts <= props.asOf && point.ts > windowStart.value &&
    Number.isFinite(point.iv),
  ).sort((a, b) => a.ts - b.ts);
});
const trailVols = computed(() => d3.sort(trailHistory.value.map(point => point.iv)));
let renderedHistory = null;
let historyScaleKey = "";
let cachedHistoryLayer = null;
let pointArrivals = new Map();
let motionContext = "";
const MOTION_MS = 300;
function fadeIn(node, elapsed = 0) {
  node.animate?.([{ opacity: 0.4 + 0.6 * (elapsed / MOTION_MS) }, { opacity: 1 }], MOTION_MS - elapsed);
}
function draw() {
  if (!svgRef.value) return;
  const svg = d3.select(svgRef.value);
  hoveredPoint.value = null;
  svg.on(".observation", null);
  const linesMode = props.chartStyle === "lines";
  const host = svgRef.value.parentElement;
  const expiries = linesMode ? listedExpiries.value : liveExpiries.value;
  // Keep each expiry date and IV value legible on narrow, scrollable charts.
  const margin = { top: linesMode ? 48 : 66, right: 30, bottom: 44, left: linesMode ? 112 : 52 };
  const minWidth = Math.max(linesMode ? 0 : 350, expiries.length * (linesMode ? 48 : 52) + margin.left + margin.right);
  const W = Math.max(host?.clientWidth || 1280, minWidth);
  const H = host?.clientHeight || 600;
  const expiryAxisY = H - margin.bottom;
  const plotBottom = expiryAxisY - 42;
  const plottedHistory = linesMode
    ? props.snapshots.flatMap(snapshot => snapshot.points.filter(Boolean))
    : trailHistory.value;
  const plottedCurrent = linesMode ? [] : props.current.filter(point => expiries.includes(point.expiry));
  const plottedRv = linesMode ? [] : props.realized.filter(point => expiries.includes(point.expiry));
  const previousArrivals = pointArrivals;
  pointArrivals = new Map();
  const context = JSON.stringify([props.asset, props.chartStyle, props.view, props.sliceLabel]);
  const animate = context === motionContext &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === false;
  motionContext = context;
  const now = window.performance.now();
  function revealArrivals(selection, key) {
    selection.each(function(datum) {
      const id = key(datum, this);
      const arrival = animate ? (previousArrivals.has(id) ? previousArrivals.get(id) : now) : null;
      const elapsed = arrival === null ? MOTION_MS : now - arrival;
      // Preserve the original arrival time when another batch redraws the SVG.
      pointArrivals.set(id, elapsed < MOTION_MS ? arrival : null);
      if (elapsed < MOTION_MS) fadeIn(this, elapsed);
    });
  }
  // Retain the trail layer across live-quote and status updates.
  let historyLayer = svg.select(".history-trails");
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
    !plottedRv.some((p) => p.iv != null)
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
  const x = d3.scalePoint(expiries, [margin.left, W - margin.right]).padding(linesMode ? 0.48 : 0.85);
  const highlightedPoints = linesMode && props.view === "forward" ? props.snapshots
    .filter(snapshot => snapshot.highlightLabel || snapshot.ageIndex === 0)
    .flatMap(snapshot => snapshot.points.filter(Boolean)) : [];
  const linePoints = linesMode
    ? (highlightedPoints.length ? highlightedPoints : plottedHistory)
    : plottedCurrent;
  const ivValues = linePoints.map(point => point.iv).filter(Number.isFinite);
  const rvPoints = plottedRv.filter(point => Number.isFinite(point.iv));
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
  if (!linesMode) {
    const values = trailVols.value;
    // Fit the middle 90% of historical dots, keeping live IV and in-range RV
    // in the domain. Use actual ranks so interpolation cannot pull in a spike.
    if (values.length >= 3) {
      const trim = Math.max(1, Math.floor(values.length * 0.05));
      lineValues.push(values[trim], values[values.length - 1 - trim]);
    } else if (!lineValues.length) {
      lineValues.push(...values);
    }
  }
  const [lo, hi] = d3.extent(lineValues);
  const plotHeight = plotBottom - margin.top;
  const snapshotPadding = Math.max(0.05, 20 / Math.max(150, plotHeight));
  const pad = Math.max((hi - lo) * (linesMode ? snapshotPadding : 0.12), 0.015);
  const extraPadding = linesMode ? 0 : 0.05;
  const y = d3
    .scaleLinear(
      [Math.max(0, lo * (1 - extraPadding) - pad), hi * (1 + extraPadding) + pad],
      [plotBottom, margin.top],
    );
  const [minIv, maxIv] = y.domain();
  const visibleObservation = point => point && point.iv >= minIv && point.iv <= maxIv;
  const trailWidth = Math.min(120, x.step() * 0.8);
  const age = point => (props.asOf - point.ts) / (TRAIL_DAYS * DAY);
  const observationX = point => x(point.expiry) - (linesMode ? 0 : trailWidth * age(point));
  const volTickCount = Math.max(linesMode ? 3 : 4, Math.min(6, Math.floor(plotHeight / 140)));
  const styleAxis = axis => {
    axis.select(".domain").remove();
    axis.selectAll("text").attr("fill", "#898e97").attr("font-size", 11);
  };
  const volAxis = svg.append("g").attr("class", "vol-ticks")
    .attr("transform", `translate(${margin.left},0)`)
    .call(d3.axisLeft(y).ticks(volTickCount, "%")
      .tickSizeInner(linesMode ? -(W - margin.left - margin.right) : 0).tickSizeOuter(0).tickPadding(12))
    .call(styleAxis);
  volAxis.selectAll("line").attr("stroke", "#1c1c20");
  svg.append("g").attr("class", "expiry-ticks")
    .attr("transform", `translate(0,${expiryAxisY})`)
    .call(d3.axisBottom(x).tickFormat(expiry => shortDate(new Date(expiry * 1000))).tickSize(0).tickPadding(12))
    .call(styleAxis);

  if (!linesMode) {
    historyLayer = historyLayer.empty()
      ? svg.append("g").attr("class", "history-trails")
      : svg.append(() => historyLayer.node());
    const scaleKey = JSON.stringify([expiries, props.asOf, x.range(), y.domain(), y.range(), props.view]);
    if (renderedHistory !== plottedHistory || historyScaleKey !== scaleKey) {
      // Each trail ends at its expiry's live x position. Leave some space
      // between the start of the trail and the preceding expiry marker.
      historyLayer
        .selectAll("circle")
        .data(plottedHistory.filter(visibleObservation), p => `${p.expiry}:${p.ts}`)
        .join(enter => {
          const circle = enter.append("circle");
          if (animate) circle.each(function() {
            fadeIn(this);
          });
          return circle;
        })
        .attr("cx", observationX)
        .attr("cy", (p) => y(p.iv))
        .attr("r", 1.5)
        .attr("fill", "#b0b0b0")
        .attr("fill-opacity", p => 0.2 + 0.6 * (1 - age(p)));
      renderedHistory = plottedHistory;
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
    const [historyLow, historyHigh] = d3.extent(plottedHistory, point => point.iv);
    const offScaleNotes = [
      { show: historyHigh > maxIv, y: margin.top - 10, text: `↑ Faint snapshots up to ${d3.format(".1%")(historyHigh)}` },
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
    const contextOpacity = props.snapshotResolution === "daily" ? 0.11 : 0.08;
    const brightness = snapshot => snapshot.ageIndex === 0 ? 1
      : snapshot.highlightLabel ? 0.4 + 0.38 * (1 - snapshot.ageIndex / oldestAge) : contextOpacity;
    const snapshotLayer = svg.append("g").attr("class", "snapshot-curves")
      .attr("clip-path", offScaleNotes.length ? `url(#${snapshotClipId})` : null);
    const curves = snapshotLayer
      .selectAll("g").data(ordered, snapshot => snapshot.ts).join("g")
      .attr("class", snapshot => `snapshot-curve${snapshot.highlightLabel ? " snapshot-highlight" : ""}`)
      .attr("data-timestamp", snapshot => snapshot.ts)
      .attr("opacity", brightness);
    const snapshotPoints = snapshot => props.view === "iv" ? snapshot.points.filter(Boolean) : snapshot.points;
    curves.append("path")
      .attr("class", "snapshot-line")
      .attr("d", snapshot => {
        // A term-structure curve joins the observations that actually exist.
        // Keep forward-interval gaps, where skipping a bucket changes meaning.
        const points = snapshotPoints(snapshot);
        const available = points.filter(Boolean);
        if (available.length === 1)
          return `M${x(available[0].expiry) - 3},${y(available[0].iv)}h6`;
        return line(points);
      })
      .attr("fill", "none")
      .attr("stroke", "#ffffff")
      .attr("stroke-width", snapshot => snapshot.ageIndex === 0 ? 1.6 : snapshot.highlightLabel ? 1.1 : 0.75)
      .call(revealArrivals, snapshot => `snapshot:${snapshot.ts}`);
    curves.filter(snapshot => snapshot.highlightLabel)
      .selectAll("circle").data(snapshot => snapshot.points.filter(Boolean))
      .join("circle")
      .attr("cx", point => x(point.expiry))
      .attr("cy", point => y(point.iv))
      .attr("r", 2)
      .attr("fill", "#ffffff")
      .call(revealArrivals, (point, node) => `snapshot-dot:${d3.select(node.parentNode).datum().ts}:${point.expiry}`);

    const latestSnapshot = ordered.findLast(snapshot => snapshot.ageIndex === 0);
    const latestPoints = latestSnapshot?.points.filter(visibleObservation) ?? [];
    const valueOffset = Math.min(7, x.step() * 0.16);
    svg.append("g").selectAll("text").data(latestPoints).join("text")
      .attr("class", "iv-value")
      .attr("x", point => x(point.expiry) + valueOffset).attr("y", point => y(point.iv) - 16)
      .attr("text-anchor", "middle").attr("fill", "#f5f5f7").attr("font-size", IV_LABEL_SIZE)
      .attr("stroke", "#000").attr("stroke-width", 4).attr("paint-order", "stroke")
      .text(point => d3.format(".1%")(point.iv))
      .call(revealArrivals, point => `value:${latestSnapshot.ts}:${point.expiry}`);

    const labels = ordered.filter(snapshot => snapshot.highlightLabel).flatMap(snapshot => {
      const first = snapshot.points.find(visibleObservation);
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
      text.attr("y", label => label.labelY - label.centerOffset);
      labelLayer.selectAll("path").data(labels.filter(label => Math.abs(label.labelY - label.anchorY) > 3 || label.x - 16 > labelX))
        .join("path")
        .attr("d", label => `M${labelX + 4},${label.labelY}H${label.x - 10}L${label.x},${label.anchorY}`)
        .attr("fill", "none").attr("stroke", "#ffffff").attr("stroke-opacity", 0.3)
        .attr("stroke-width", 0.75);
    }
  }
  if (plottedRv.length) {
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
      .datum(plottedRv)
      .attr("d", rvLine)
      .attr("fill", "none")
      .attr("stroke", "#000000")
      .attr("stroke-width", 5)
      .attr("stroke-dasharray", "6 5");
    rvLayer
      .append("path")
      .datum(plottedRv)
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
    const currentByExpiry = new Map(plottedCurrent.map((p) => [p.expiry, p]));
    const currentPath = expiries.map((expiry) => currentByExpiry.get(expiry));
    const pathPoints = props.view === "iv" ? currentPath.filter(Boolean) : currentPath;
    const liveLayer = svg.append("g");
    liveLayer
      .append("path")
      .datum(pathPoints)
      .attr("d", line)
      .attr("fill", "none")
      .attr("stroke", "#000000")
      .attr("stroke-width", 4);
    liveLayer
      .append("path")
      .attr("class", "live-curve")
      .datum(pathPoints)
      .attr("d", line)
      .attr("fill", "none")
      .attr("stroke", "#f5f5f7")
      .attr("stroke-width", 1.65);
    const current = svg.append("g").attr("class", "current-quotes")
      .selectAll("g").data(plottedCurrent).join("g")
      .call(revealArrivals, point => `live:${point.expiry}`);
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
      .attr("font-size", IV_LABEL_SIZE)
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
      const labelY = rvY + 38 <= ivY ? rvY - 10 : Math.max(rvY, ivY) + 15;
      svg.append("text").attr("class", "rv-value")
        .attr("x", x(lastRv.expiry)).attr("y", labelY)
        .attr("text-anchor", "middle").attr("fill", "#a9abb6").attr("font-size", 11)
        .attr("stroke", "#000000").attr("stroke-width", 4).attr("paint-order", "stroke")
        .text(`RV ${d3.format(".1%")(lastRv.iv)}`);
    }
  }
  if (!plottedHistory.length)
    svg
      .append("text")
      .attr("data-export-omit", "")
      .attr("x", W - margin.right)
      .attr("y", linesMode ? H - 20 : 24)
      .attr("text-anchor", "end")
      .attr("fill", "#70767d")
      .attr("font-size", 11)
      .text(props.loading ? "History loading…" : "No history available");

  if (plottedHistory.length) {
    let observations;
    const indicator = svg.append("circle")
      .attr("data-export-omit", "").attr("pointer-events", "none")
      .attr("r", 3.5).attr("fill", "#17191d").attr("stroke", "#f5f5f7")
      .attr("visibility", "hidden");
    const hideObservation = () => {
      hoveredPoint.value = null;
      indicator.attr("visibility", "hidden");
    };
    svg.on("pointermove.observation", event => {
      if (event.target.closest(".current-quotes, .rv-line, .rv-off-scale")) return hideObservation();
      observations ??= d3.quadtree(
        plottedHistory.filter(visibleObservation),
        observationX,
        point => y(point.iv),
      );
      const [mx, my] = d3.pointer(event, svgRef.value);
      const point = observations.find(mx, my, 9);
      if (!point) return hideObservation();
      indicator.attr("cx", observationX(point)).attr("cy", y(point.iv)).attr("visibility", "visible");
      hoveredPoint.value = {
        vol: d3.format(".2%")(point.iv),
        time: stamp(new Date(point.ts * 1000)),
        index: Number.isFinite(point.spot) && point.spot > 0 ? formatIndex(point.spot) : null,
        left: Math.max(8, Math.min(event.clientX + 12, window.innerWidth - 220)),
        top: Math.max(8, event.clientY + (event.clientY + 82 < window.innerHeight ? 12 : -74)),
      };
    }).on("pointerleave.observation", hideObservation);
  }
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
watch(
  () => [
    props.current,
    props.expiries,
    props.history,
    props.asOf,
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
  exportPng: ({ onBlob, onError } = {}) => {
    return exportChartToPng({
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
    });
  },
});
</script>
<template>
  <div class="chart-scroll">
    <svg
      ref="svgRef"
      role="img"
      :aria-label="`${asset} ${sliceLabel} ${view === 'forward' ? 'forward volatility' : 'IV'} term structure with historical ${chartStyle === 'lines' ? 'snapshot lines' : 'expiry trails, oldest to newest within each expiry'}`"
    ></svg>
  </div>
  <Teleport to="body">
    <dl v-if="hoveredPoint" class="observation-tooltip" role="tooltip"
      :style="{ left: `${hoveredPoint.left}px`, top: `${hoveredPoint.top}px` }">
      <dt>Timestamp</dt><dd>{{ hoveredPoint.time }}</dd>
      <dt>{{ view === 'forward' ? 'Forward vol' : 'IV' }}</dt><dd>{{ hoveredPoint.vol }}</dd>
      <template v-if="hoveredPoint.index">
        <dt>Index</dt><dd>{{ hoveredPoint.index }}</dd>
      </template>
    </dl>
  </Teleport>
</template>

<style scoped>
.observation-tooltip {
  position: fixed;
  z-index: 20;
  pointer-events: none;
  box-sizing: border-box;
  width: 212px;
  margin: 0;
  padding: 8px 10px;
  border: 1px solid #34363c;
  border-radius: 6px;
  background: #17191d;
  color: #b7bac3;
  font: 11px/1.35 "Helvetica Neue", Helvetica, sans-serif;
  font-variant-numeric: tabular-nums;
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: 4px 10px;
}
.observation-tooltip dd {
  margin: 0;
  text-align: right;
  color: #f5f5f7;
}
</style>
