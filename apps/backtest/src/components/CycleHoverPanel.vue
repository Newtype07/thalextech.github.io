<script setup>
import * as d3 from "d3";
import { computed, onMounted, onUnmounted, reactive, ref, watch } from "vue";
import { deltaPnlLabel, isMaterialVolatilityPnl } from "../lib/attributionChart.js";
import { cyclePreviewPosition } from "../lib/cyclePreviewPosition.js";
import { cycleCardTitle, pairedContourBands } from "../lib/cycleCard.js";
import { formatPnlUsd } from "../lib/formatPnlUsd.js";
import { buildContourPolylines } from "../lib/zeroMtmContours.js";

const props = defineProps({
  cycle: { type: Object, required: true },
  rows: { type: Array, default: () => [] },
  contours: { type: Object, default: null },
  loading: Boolean,
  error: String,
  anchor: { type: Object, required: true },
  underlying: { type: String, default: "BTC" },
});
const emit = defineEmits(["enter", "leave", "close"]);
const canvas = ref(null);
const viewport = reactive({ width: window.innerWidth, height: window.innerHeight });
const title = computed(() => cycleCardTitle(props.cycle, props.underlying));
const date = d3.utcFormat("%d %b %Y");
const period = computed(() => `${date(new Date(props.cycle.entryTime))} – ${date(new Date(props.cycle.exitTime))} UTC`);
const money = value => formatPnlUsd(value, { signed: true });
const attribution = computed(() => {
  const last = props.rows.at(-1);
  const { hedgeEnabled, underlyingQuantity, cyclePnlUsd } = props.cycle;
  const holdsUnderlying = underlyingQuantity > 0;
  let deltaHelp = "Opening option delta times the spot move, attributed hourly.";
  let totalHelp = "Option P&L for this cycle.";
  if (hedgeEnabled) {
    deltaHelp = "Opening option delta times the spot move plus hedge P&L, attributed hourly.";
    totalHelp = "Option plus hedge P&L for this cycle.";
  } else if (holdsUnderlying) {
    deltaHelp = "Opening option delta times the spot move plus P&L from the underlying holding, attributed hourly.";
    totalHelp = "Option P&L plus P&L from the underlying holding for this cycle.";
  }
  const metrics = [
    { label: "Total P&L", value: cyclePnlUsd, help: totalHelp },
    { label: "Theta", value: last?.cumulativeThetaPnlUsd, help: "Exact time revaluation from hourly observations, holding spot and IV fixed." },
    { label: "Gamma", value: last?.cumulativeGammaPnlUsd, help: "Exact nonlinear spot revaluation after time and IV, excluding the opening delta contribution." },
  ];
  if (isMaterialVolatilityPnl(last?.cumulativeVegaPnlUsd, cyclePnlUsd)) {
    metrics.push({ label: "Vega P&L", value: last.cumulativeVegaPnlUsd, help: "Hourly volatility revaluation, including vanna and volga interactions." });
  }
  if (Math.abs(last?.cumulativeNetDeltaMtmUsd || 0) > 1e-7) {
    metrics.push({ label: deltaPnlLabel(hedgeEnabled), value: last.cumulativeNetDeltaMtmUsd, help: deltaHelp });
  }
  return metrics;
});
const panelBox = computed(() => cyclePreviewPosition(props.anchor, viewport));
const panelStyle = computed(() => Object.fromEntries(
  Object.entries(panelBox.value).map(([key, value]) => [key, `${value}px`]),
));
const priceLabel = value => Math.abs(value) >= 1000 ? `${d3.format(".1f")(value / 1000)}k` : d3.format(",.0f")(value);

function draw() {
  const element = canvas.value;
  if (!element) return;
  element.replaceChildren();
  if (props.loading || props.error) return;
  const rows = props.rows.filter(row => Number.isFinite(row.indexPrice)).slice().sort((a, b) => a.ts - b.ts);
  if (!rows.length) return;
  const { width, height } = element.getBoundingClientRect();
  if (!width || !height) return;
  const small = width < 500;
  const left = small ? 8 : 32;
  const right = width - (small ? 46 : 88);
  const top = 16;
  const bottom = height - 36;
  const start = Math.min(rows[0].ts, props.cycle.entryTs);
  const end = Math.max(rows.at(-1).ts, props.cycle.exitTs);
  const x = d3.scaleUtc().domain([new Date(start * 1000), new Date(end * 1000)]).range([left, right]);
  const contourRows = props.contours?.contours || [];
  const bands = pairedContourBands(contourRows);
  const contourLines = buildContourPolylines(contourRows, "base");
  const trades = rows.flatMap(row => (row.hedgeTrades || (row.hedgeTrade ? [row.hedgeTrade] : []))
    .map(trade => ({ ...trade, ts: trade.ts ?? row.ts }))).filter(trade => Number.isFinite(trade.price));
  const values = [
    ...rows.map(row => row.indexPrice),
    ...trades.map(trade => trade.price),
    ...contourLines.flatMap(segment => segment.map(point => point.spot)),
  ];
  const [low, high] = d3.extent(values);
  const padding = (high - low || Math.abs(low) || 1) * .09;
  const y = d3.scaleLinear().domain([low - padding, high + padding]).range([bottom, top]);
  const tradeDescription = trades.length
    ? props.cycle.hedgeEnabled ? " Quantity-scaled buy and sell hedge markers." : " Underlying purchase marker."
    : "";
  const svg = d3.select(element).append("svg").attr("width", "100%").attr("height", "100%")
    .attr("viewBox", `0 0 ${width} ${height}`).attr("role", "img")
    .attr("aria-label", `${title.value}, ${period.value}. Hourly index price in USD and sticky-strike zero-MTM contours.${tradeDescription}`);

  // Fill only between an actual pair of model roots; do not bridge topology changes.
  const area = d3.area().x(point => x(new Date(point.t * 1000)))
    .y0(point => y(point.lower)).y1(point => y(point.upper));
  bands.forEach(segment => svg.append("path").datum(segment).attr("d", area)
    .attr("fill", "#ffffff").attr("fill-opacity", .04).attr("stroke", "#43464c").attr("stroke-width", .9));
  const contourLine = d3.line().x(point => x(new Date(point.t * 1000))).y(point => y(point.spot));
  contourLines.forEach(segment => svg.append("path").datum(segment).attr("d", contourLine)
    .attr("fill", "none").attr("stroke", "#43464c").attr("stroke-width", .9));
  if (contourLines.length) {
    const captionPoint = bands[0]?.[Math.floor(bands[0].length * .18)];
    svg.append("text").attr("x", captionPoint ? x(new Date(captionPoint.t * 1000)) : left)
      .attr("y", captionPoint ? Math.max(12, y(captionPoint.upper) - 8) : 12)
      .attr("fill", "#898e97").attr("font-size", small ? 10 : 11).text("Zero MTM, sticky strike");
  }
  const priceLine = d3.line().x(row => x(new Date(row.ts * 1000))).y(row => y(row.indexPrice)).curve(d3.curveStepAfter);
  svg.append("path").datum(rows).attr("d", priceLine).attr("fill", "none")
    .attr("class", "cycle-price-path").attr("stroke", "#eff0f2").attr("stroke-width", 1.25);
  const radius = d3.scaleSqrt().domain([0, d3.max(trades, trade => Math.abs(trade.quantity)) || 1]).range([0, small ? 6 : 7]);
  svg.append("g").selectAll("circle").data(trades).join("circle")
    .attr("cx", trade => x(new Date(trade.ts * 1000))).attr("cy", trade => y(trade.price))
    .attr("r", trade => Math.max(2.5, radius(Math.abs(trade.quantity))))
    .attr("fill", trade => trade.side === "buy" ? "#32d58c" : "#fa5360");

  const lastPair = bands.at(-1)?.at(-1);
  const terminalPair = lastPair?.t === end ? lastPair : null;
  const labels = terminalPair ? [
    { value: terminalPair.upper, primary: false },
    { value: terminalPair.lower, primary: false },
  ] : [];
  labels.push({ value: rows.at(-1).indexPrice, primary: true });
  labels.sort((a, b) => y(a.value) - y(b.value));
  let previousY = -Infinity;
  labels.forEach(label => {
    const labelY = Math.max(y(label.value) + 4, previousY + 15);
    previousY = labelY;
    svg.append("text").attr("x", right + (small ? 8 : 10)).attr("y", labelY)
      .attr("fill", label.primary ? "#eff0f2" : "#898e97").attr("font-size", small ? 9 : 10)
      .text(priceLabel(label.value));
  });
  const ticks = end - start <= 8 * 86400 ? d3.utcDay.range(new Date(start * 1000), new Date((end + 1) * 1000)) : x.ticks(small ? 3 : 6);
  const stride = Math.max(1, Math.ceil(ticks.length / (small ? 3 : 7)));
  ticks.filter((_, index) => index % stride === 0).forEach(time => svg.append("text")
    .attr("x", x(time)).attr("y", height - 5).attr("text-anchor", "middle")
    .attr("fill", "#898e97").attr("font-size", small ? 9 : 10).text(d3.utcFormat("%d %b")(time)));
}
function resize() { viewport.width = window.innerWidth; viewport.height = window.innerHeight; }
function leaveFocus(event) { if (!event.currentTarget.contains(event.relatedTarget)) emit("leave"); }
let observer;
onMounted(() => { observer = new ResizeObserver(draw); observer.observe(canvas.value); window.addEventListener("resize", resize); });
onUnmounted(() => { observer?.disconnect(); window.removeEventListener("resize", resize); });
watch(() => [props.rows, props.contours, props.loading, props.error], draw, { flush: "post" });
</script>

<template>
  <Teleport to="body">
    <section class="cyclePreview" :class="{ compactPreview: panelBox.width < 700 }" :style="panelStyle" role="dialog" aria-modal="false" aria-label="Weekly cycle detail"
      @mouseenter="emit('enter')" @mouseleave="emit('leave')" @focusin="emit('enter')" @focusout="leaveFocus" @keydown.esc.stop="emit('close')">
      <header class="previewHeader">
        <h2>{{ title }}</h2>
        <div class="previewAttribution" aria-label="Cycle PnL attribution">
          <span v-for="metric in attribution" :key="metric.label" :aria-label="`${metric.label} ${money(metric.value)}. ${metric.help}`">{{ metric.label }} <span>{{ money(metric.value) }}</span></span>
        </div>
      </header>
      <div class="previewPlot" :aria-busy="loading">
        <div ref="canvas" class="previewCanvas"></div>
        <div v-if="loading" class="previewStatus" role="status">Loading cycle detail…</div>
        <div v-else-if="error" class="previewStatus previewError" role="alert">{{ error }}</div>
        <div v-else-if="!rows.length" class="previewStatus">No hourly detail available</div>
      </div>
    </section>
  </Teleport>
</template>

<style scoped>
.cyclePreview { position: fixed; z-index: 100; display: flex; flex-direction: column; padding: 24px 24px 44px; background: #111418; border: 0; border-radius: 12px; color: #eff0f2; font-family: "Helvetica Neue", Helvetica, Arial, sans-serif; overflow: auto; }
.previewHeader { text-align: center; flex: none; padding: 0 20px; }
h2 { margin: 0; font-size: 16px; font-weight: 650; letter-spacing: -.25px; line-height: 1.25; overflow-wrap: anywhere; }
.previewAttribution { display: flex; flex-wrap: wrap; justify-content: center; column-gap: 24px; row-gap: 6px; margin-top: 10px; color: #898e97; font-size: 12px; line-height: 1.3; font-variant-numeric: tabular-nums; }
.previewAttribution > span { white-space: nowrap; }
.previewPlot { flex: 1; min-height: 130px; position: relative; display: flex; margin-top: 36px; }
.previewCanvas { flex: 1; min-width: 0; }
.previewCanvas :deep(svg) { display: block; font-family: inherit; }
.previewStatus { position: absolute; inset: 0; display: grid; place-content: center; color: #898e97; font-size: 12px; text-align: center; }
.previewError { color: #fa5360; }
.compactPreview { padding: 22px 14px 30px; }
.compactPreview .previewHeader { padding: 0 12px; }
.compactPreview h2 { font-size: 14px; }
.compactPreview .previewAttribution { font-size: 11px; column-gap: 12px; }
.compactPreview .previewPlot { margin-top: 26px; }
</style>
