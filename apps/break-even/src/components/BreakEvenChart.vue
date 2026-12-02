<script setup>
import * as d3 from "d3";
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { exportChartToPng } from "../../../../lib/export-png.js";
import { priceLabelPositions } from "../../../../lib/price-label-positions.js";
import { calcConditionalWinningPrice, calcConditionalSpreadWinningPrice, calcOptionNd2 } from "../lib/breakEvenSnapshot.js";
import IndexBreakEvenChart from "../../../../lib/components/IndexBreakEvenChart.vue";
import StyledSelectMenu from "../../../../lib/components/StyledSelectMenu.vue";
import { sparseUtcAxis } from "../../../../lib/components/sparseUtcAxis.js";

import { buildTrackProbabilityHistory } from "../lib/trackSelection.js";

const props = defineProps({
  tracks: { type: Array, default: () => [] },
  maturitySnapshots: { type: Array, default: () => [] },
  indexData: { type: Array, default: () => [] },
  indexProjectedData: { type: Array, default: () => [] },
  spotPrice: { type: Number, default: null },
  spotTs: { type: Number, default: null },
  expiryTs: { type: Number, default: null },
  forwardSnapshot: { type: Object, default: null },
  forwardHistory: { type: Array, default: () => [] },
  loading: { type: Boolean, default: false },
  selectedInstrument: { type: String, default: null },
  detailView: { type: String, default: "break-even" },
  overviewMetric: { type: String, default: "break-even" },
});

const shortLegStrike = ref(null);
watch(() => props.selectedInstrument, () => { shortLegStrike.value = null; });

const emit = defineEmits(["update:selectedInstrument"]);
const svgRef = ref(null);
let resizeObserver = null;
const selectedInstrument = computed({
  get: () => props.selectedInstrument,
  set: value => emit("update:selectedInstrument", value),
});
const detailView = computed(() => props.detailView);
const priceChartRef = ref(null);
const overviewPriceChartRef = ref(null);
const selectedTrack = computed(() => props.tracks.find(track => track.instrumentName === selectedInstrument.value));
const clearSelection = () => { selectedInstrument.value = null; };

const CHART_FONT_FAMILY = '"Helvetica Neue", Helvetica, -apple-system, sans-serif';
const formatPrice = d3.format(",.0f");
const formatProb = d3.format(".1%");
const winBrightness = d3.scalePow().exponent(0.55).domain([0, 1]).clamp(true);
const probabilityStops = [0, 0.05, 0.15, 0.30, 0.45, 1];
const probabilityColorScale = colors => d3.scaleLinear(probabilityStops, colors)
  .interpolate(d3.interpolateLab)
  .clamp(true);
const putProbabilityColor = probabilityColorScale([
  "#b96570", "#d46d79", "#f47784", "#ff928d", "#ffb4a1", "#ffe4d9",
]);
const callProbabilityColor = probabilityColorScale([
  "#3d936e", "#36ad7b", "#35cc89", "#54e99d", "#93f8b8", "#dcffea",
]);
const putLevelColor = d3.interpolateRgb("#6c3a3b", "#bb6961");
const callLevelColor = d3.interpolateRgb("#2b6048", "#4ba774");
const priceLabelColor = "#f5f5f7";

const winColor = (optionType, probability) => {
  if (!Number.isFinite(probability)) return "#acaeb5";
  return (optionType === "put" ? putProbabilityColor : callProbabilityColor)(probability);
};
const levelColor = (optionType, probability) => {
  if (!Number.isFinite(probability)) return "#555861";
  return (optionType === "put" ? putLevelColor : callLevelColor)(winBrightness(probability));
};
const timeToExpiry = computed(() => {
  const valuationTs = props.forwardSnapshot?.ts;
  return Number.isFinite(props.expiryTs) && Number.isFinite(valuationTs)
    ? props.expiryTs - valuationTs : null;
});
const getWinProbability = track => {
  if (!track) return null;
  return calcOptionNd2({
    optionType: track.optionType,
    spot: props.forwardSnapshot?.value ?? null,
    strike: track.currentBreakEven,
    iv: track.referenceIv,
    tauSeconds: timeToExpiry.value,
  });
};
const selectedWinProbability = computed(() => {
  const track = selectedTrack.value;
  if (!track) return null;
  return calcOptionNd2({
    optionType: track.optionType,
    spot: props.forwardSnapshot?.value ?? null,
    strike: effectiveBreakEven.value ?? track.currentBreakEven,
    iv: track.referenceIv,
    tauSeconds: timeToExpiry.value,
  });
});
const getBreakEvenTooltip = track => {
  if (!track) return "";
  const isPut = track.optionType === "put";
  return `BE — terminal index price at which expiry profit is zero (strike ${isPut ? "−" : "+"} premium). Fees excluded.`;
};
const getWinProbabilityTooltip = track => {
  if (!track) return "";
  const isPut = track.optionType === "put";
  const forward = props.forwardSnapshot;
  const input = forward
    ? `Forward ${formatPrice(forward.value)}, inferred as K + call − put at strike ${formatPrice(forward.strike)} (first strike above spot).`
    : "Forward unavailable: matching call and put marks are required at the first strike above spot.";
  return `P(win) — model probability of finishing ${isPut ? "below" : "above"} BE at expiry. Lognormal, zero rates, option IV held constant. ${input}`;
};
const selectedBreakEvenTooltip = computed(() => getBreakEvenTooltipForSelection(selectedTrack.value));
const selectedWinProbabilityTooltip = computed(() => getWinProbabilityTooltip(selectedTrack.value));
const shortLegCandidates = computed(() => {
  const track = selectedTrack.value;
  if (!track) return [];
  const isPut = track.optionType === "put";
  return (props.maturitySnapshots || [])
    .filter(snap => snap.optionType === track.optionType)
    .filter(snap => Number.isFinite(snap.mark) && snap.mark >= 0)
    .filter(snap => isPut ? snap.strike < track.strike : snap.strike > track.strike)
    .sort((a, b) => isPut ? b.strike - a.strike : a.strike - b.strike);
});
const shortLegOptions = computed(() => [
  { value: "", label: "None" },
  ...shortLegCandidates.value.map(candidate => ({
    value: candidate.strike,
    label: `${formatPrice(candidate.strike)} · premium ${formatPrice(candidate.mark)}`,
  })),
]);
const shortLegSnapshot = computed(() => {
  const strike = Number(shortLegStrike.value);
  if (!Number.isFinite(strike)) return null;
  return shortLegCandidates.value.find(snap => snap.strike === strike) || null;
});
const spreadMetrics = computed(() => {
  const track = selectedTrack.value;
  const shortLeg = shortLegSnapshot.value;
  if (!track || !shortLeg) return null;
  const isPut = track.optionType === "put";
  const longPremium = isPut
    ? track.strike - track.currentBreakEven
    : track.currentBreakEven - track.strike;
  const netPremium = longPremium - shortLeg.mark;
  const breakEven = isPut ? track.strike - netPremium : track.strike + netPremium;
  const awp = calcConditionalSpreadWinningPrice({
    optionType: track.optionType,
    spot: props.forwardSnapshot?.value ?? null,
    longStrike: track.strike,
    shortStrike: shortLeg.strike,
    iv: track.referenceIv,
    tauSeconds: timeToExpiry.value,
  });
  const maxProfit = Math.abs(shortLeg.strike - track.strike) - netPremium;
  return { breakEven, awp, netPremium, longPremium, maxProfit, shortLeg };
});
const effectiveBreakEven = computed(() => spreadMetrics.value?.breakEven ?? selectedTrack.value?.currentBreakEven ?? null);
const getWinningPrice = track => {
  if (!track) return null;
  const spread = spreadMetrics.value;
  if (spread && spread.shortLeg && Number.isFinite(spread.awp)) return spread.awp;
  return calcConditionalWinningPrice({
    optionType: track.optionType,
    spot: props.forwardSnapshot?.value ?? null,
    strike: track.strike,
    iv: track.referenceIv,
    tauSeconds: timeToExpiry.value,
  });
};
const getWinningPriceTooltip = track => {
  if (!track) return "";
  const isPut = track.optionType === "put";
  const spread = spreadMetrics.value;
  if (spread) {
    return `AWP — density-weighted average terminal index price given the spread finishes ITM, with the terminal price capped at the short strike.`;
  }
  return `AWP — density-weighted average terminal index price given the option finishes ${isPut ? "below" : "above"} the strike. Includes partial payoffs below premium.`;
};
const getBreakEvenTooltipForSelection = track => {
  if (!track) return "";
  const spread = spreadMetrics.value;
  if (!spread) return getBreakEvenTooltip(track);
  const isPut = track.optionType === "put";
  return `Spread BE — long ${formatPrice(track.strike)} / short ${formatPrice(spread.shortLeg.strike)}. Net premium ${formatPrice(spread.netPremium)}, max profit ${formatPrice(spread.maxProfit)} ${isPut ? "below" : "above"} ${formatPrice(spread.shortLeg.strike)}.`;
};
const selectedWinningPriceLevels = computed(() => {
  const track = selectedTrack.value;
  const levels = [];
  const value = getWinningPrice(track);
  if (Number.isFinite(value)) {
    levels.push({
      id: "average-winning-price",
      value,
      label: `AWP = ${formatPrice(value)}`,
      color: levelColor(track.optionType, selectedWinProbability.value),
      labelColor: priceLabelColor,
      tooltip: getWinningPriceTooltip(track),
    });
  }
  const spread = spreadMetrics.value;
  if (spread && Number.isFinite(spread.shortLeg.strike)) {
    const isPut = track.optionType === "put";
    levels.push({
      id: "short-leg-strike",
      value: spread.shortLeg.strike,
      label: `Short ${isPut ? "P" : "C"} ${formatPrice(spread.shortLeg.strike)}`,
      color: "#fbbf24",
      tooltip: `Short strike — payoff caps here. ${isPut ? "Below" : "Above"} it, the spread pays its max of ${formatPrice(spread.maxProfit)}.`,
    });
  }
  return levels;
});
const overviewLevels = computed(() => props.tracks.map(track => {
  const probability = getWinProbability(track);
  const probabilityText = Number.isFinite(probability) ? formatProb(probability) : "n/a";
  const showAwp = props.overviewMetric === "awp";
  const value = showAwp ? getWinningPrice(track) : track.currentBreakEven;
  const priceText = `${track.optionType === "put" ? "P" : "C"} ${formatPrice(track.strike)} · ${formatPrice(value)}`;
  return {
    id: track.instrumentName,
    value,
    label: `${priceText} · ${probabilityText}`,
    labelColor: priceLabelColor,
    labelSegments: [
      { text: priceText },
      { text: " · ", color: "#9599a2" },
      { text: probabilityText, color: winColor(track.optionType, probability) },
    ],
    tooltip: `${showAwp ? "AWP" : "BE"} ${formatPrice(value)} · P(win) ${probabilityText}\n\n${showAwp ? getWinningPriceTooltip(track) : getBreakEvenTooltip(track)}\n\n${getWinProbabilityTooltip(track)}`,
    color: levelColor(track.optionType, probability),
    opacity: 1,
  };
}).filter(level => Number.isFinite(level.value)));
const selectedSubtitle = computed(() => {
  const track = selectedTrack.value;
  if (!track) return "";
  const probabilityAboveStrike = calcOptionNd2({
    optionType: "call",
    spot: props.forwardSnapshot?.value ?? null,
    strike: track.strike,
    iv: track.referenceIv,
    tauSeconds: timeToExpiry.value,
  });
  const probability = Number.isFinite(probabilityAboveStrike) ? formatProb(probabilityAboveStrike) : "n/a";
  const winProbability = Number.isFinite(selectedWinProbability.value) ? formatProb(selectedWinProbability.value) : "n/a";
  const label = `${track.optionType === "put" ? "Put" : "Call"} ${formatPrice(track.strike)}`;
  return `${label} · P(win) ${winProbability} · N(d2) ${probability}`;
});
const selectedSubtitleTooltip = computed(() => `${selectedWinProbabilityTooltip.value}\n` +
  `N(d2) — model probability of finishing above the strike. Same model, strike threshold instead of BE.`,
);

const axisStyle = (axisG) => {
  axisG.selectAll("line").remove();
  axisG.selectAll("path").remove();
  axisG
    .selectAll("text")
    .attr("fill", "#70767d")
    .style("font-size", "12px")
    .style("font-family", CHART_FONT_FAMILY);
};

function exportPng({ filename = "break-even.png", scale = 4, padding = 24, title, onBlob, onError } = {}) {
  const options = { filename, scale, padding, title, onBlob, onError };
  const priceChart = selectedInstrument.value ? priceChartRef.value : overviewPriceChartRef.value;
  if (priceChart) {
    priceChart.exportPng(options);
    return;
  }
  exportChartToPng({
    ...options,
    element: selectedTrack.value && detailView.value === "probability" ? svgRef.value : null,
  });
}

defineExpose({ exportPng });

function render() {
  const svgEl = svgRef.value;
  if (!svgEl) return;

  const svg = d3.select(svgEl);
  svg.selectAll("*").remove();
  const selected = selectedTrack.value;
  if (!selected || detailView.value !== "probability") return;

  const bounds = svgEl.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return;
  const { width, height } = bounds;
  const margin = { top: 48, right: width < 560 ? 110 : 132, bottom: 42, left: width < 560 ? 18 : 34 };
  const innerWidth = Math.max(1, width - margin.left - margin.right);
  const innerHeight = height - margin.top - margin.bottom;

  svg.attr("viewBox", `0 0 ${width} ${height}`);
  svg.attr("preserveAspectRatio", "xMidYMid meet");

  svg
    .append("rect")
    .attr("width", width)
    .attr("height", height)
    .attr("fill", "black");

  svg.append("text")
    .attr("x", width / 2).attr("y", 24)
    .attr("text-anchor", "middle").attr("fill", "#70767d")
    .style("font-size", "12px").style("font-family", CHART_FONT_FAMILY)
    .text(selectedSubtitle.value);

  const indexActual = (props.indexData || []).filter(
    (point) => point?.date instanceof Date && Number.isFinite(point?.value),
  );
  const probabilityLabel = selected?.optionType === "put" ? "N(-d2)" : "N(d2)";
  const probabilityColor = "#f5f5f7";
  const probabilityHistory = buildTrackProbabilityHistory(selected, indexActual, props.expiryTs, props.forwardHistory);
  if (!probabilityHistory.length) {
    svg.append("text").attr("x", width / 2).attr("y", height / 2)
      .attr("text-anchor", "middle").attr("fill", "#aaa")
      .text("No matching historical IV, index, and parity marks available for this selection.");
    return;
  }

  let [domainStart, domainEnd] = d3.extent(probabilityHistory, point => point.date);
  if (+domainStart === +domainEnd) {
    // Center a lone observation using the loaded history's sampling interval.
    const interval = d3.min(d3.pairs(indexActual, (a, b) => +b.date - +a.date).filter(value => value > 0));
    const padding = (interval ?? 60 * 60 * 1000) / 2;
    domainStart = new Date(+domainStart - padding);
    domainEnd = new Date(+domainEnd + padding);
  }
  const visibleIndex = indexActual.filter(point => point.date >= domainStart && point.date <= domainEnd);
  const yValues = visibleIndex.map(point => point.value);

  const minValue = d3.min(yValues) ?? 0;
  const maxValue = d3.max(yValues) ?? 1;
  const range = Math.max(maxValue - minValue, Math.abs(maxValue) * 0.02, 1);
  const domainMin = minValue - range * 0.08;
  const domainMax = maxValue + range * 0.08;

  const x = d3.scaleUtc().domain([domainStart, domainEnd]).range([0, innerWidth]);
  const y = d3
    .scaleLinear()
    .domain([domainMin, domainMax])
    .nice()
    .range([innerHeight, 0]);

  const g = svg
    .append("g")
    .attr("transform", `translate(${margin.left},${margin.top})`);

  g.append("g")
    .attr("transform", `translate(0,${innerHeight})`)
    .call(sparseUtcAxis(d3.axisBottom(x), innerWidth))
    .call(axisStyle);

  const [minProbability, maxProbability] = d3.extent(probabilityHistory, point => point.probability);
  const probabilitySpan = maxProbability - minProbability;
  const probabilityPadding = probabilitySpan > 0
    ? probabilitySpan * 0.1
    : Math.max(Math.abs(maxProbability) * 0.01, 1e-12);
  const probabilityDomain = Number.isFinite(minProbability)
    ? [Math.max(0, minProbability - probabilityPadding), Math.min(1, maxProbability + probabilityPadding)]
    : [0, 1];
  const probabilityY = d3.scaleLinear().domain(probabilityDomain).nice(5).range([innerHeight, 0]);
  probabilityY.domain(probabilityY.domain().map(value => Math.max(0, Math.min(1, value))));
  const latestProbability = probabilityHistory[probabilityHistory.length - 1].probability;
  const latestProbabilityY = probabilityY(latestProbability);
  g.append("line")
    .attr("class", "latestProbabilityLevel")
    .attr("x1", 0).attr("x2", innerWidth)
    .attr("y1", latestProbabilityY).attr("y2", latestProbabilityY)
    .attr("stroke", probabilityColor).attr("stroke-width", 1)
    .attr("opacity", 0.6).attr("pointer-events", "none");
  const historicalIndexLine = d3.line()
    .x(point => x(point.date))
    .y(point => y(point.value))
    .curve(d3.curveBasis);
  g.append("path").datum(visibleIndex)
    .attr("class", "historicalIndexLine").attr("fill", "none")
    .attr("stroke", "#858b94").attr("stroke-width", 2)
    .attr("stroke-linecap", "round").attr("stroke-linejoin", "round")
    .attr("pointer-events", "none").attr("d", historicalIndexLine);
  if (visibleIndex.length === 1) {
    const point = visibleIndex[0];
    g.append("circle").attr("cx", x(point.date)).attr("cy", y(point.value))
      .attr("r", 2).attr("fill", "#858b94");
  }
  const probabilityLine = d3.line()
    .x(point => x(point.date))
    .y(point => probabilityY(point.probability))
    .curve(d3.curveBasis);
  g.append("path").datum(probabilityHistory)
    .attr("class", "probabilityLine").attr("fill", "none")
    .attr("stroke", probabilityColor).attr("stroke-width", 2)
    .attr("stroke-linecap", "round").attr("stroke-linejoin", "round")
    .attr("d", probabilityLine);
  if (probabilityHistory.length === 1) {
    const point = probabilityHistory[0];
    g.append("circle").attr("cx", x(point.date)).attr("cy", probabilityY(point.probability))
      .attr("r", 2).attr("fill", probabilityColor);
  }
  const labels = [{
    text: `${probabilityLabel} ${formatProb(latestProbability)}`,
    x: innerWidth + 10,
    y: latestProbabilityY,
    color: probabilityColor,
  }];
  const latestVisibleSpot = visibleIndex.at(-1);
  if (latestVisibleSpot) {
    labels.push({
      text: `Spot ${formatPrice(latestVisibleSpot.value)}`,
      x: x(latestVisibleSpot.date) + 10,
      y: y(latestVisibleSpot.value),
      color: "#858b94",
    });
  }
  const positions = priceLabelPositions(labels.map(label => label.y), 8, innerHeight - 8);
  g.selectAll(".endLabel")
    .data(labels)
    .join("text")
    .attr("class", "endLabel")
    .attr("x", label => label.x)
    .attr("y", (_, index) => positions[index])
    .attr("dominant-baseline", "middle")
    .attr("fill", label => label.color)
    .attr("paint-order", "stroke").attr("stroke", "#000").attr("stroke-width", 3)
    .attr("pointer-events", "none")
    .style("font-size", "12px").style("font-family", CHART_FONT_FAMILY)
    .text(label => label.text);
}

watch(
  () => [
    props.tracks,
    props.indexData,
    props.indexProjectedData,
    props.spotPrice,
    props.spotTs,
    props.expiryTs,
    props.forwardSnapshot,
    props.forwardHistory,
    props.title,
    props.subtitle,
    props.loading,
    selectedInstrument.value,
    detailView.value,
  ],
  () => render(),
  { deep: true },
);

onMounted(() => {
  render();
  resizeObserver = new ResizeObserver(render);
  resizeObserver.observe(svgRef.value);
});
onUnmounted(() => resizeObserver?.disconnect());
</script>

<template>
  <div class="chartWrap" @keydown.esc="clearSelection">
    <Teleport defer to="#short-leg-toolbar">
      <StyledSelectMenu
        v-if="selectedTrack && detailView === 'break-even' && shortLegCandidates.length"
        id="short-leg"
        :model-value="shortLegStrike ?? ''"
        toolbar
        label="Short leg"
        :options="shortLegOptions"
        @update:model-value="shortLegStrike = $event === '' ? null : $event"
      />
    </Teleport>
    <IndexBreakEvenChart
      v-if="!selectedInstrument"
      class="priceChart"
      fit-container
      minimal-axes
      background-color="#000"
      ref="overviewPriceChartRef"
      :actual-data="indexData"
      :projected-data="indexProjectedData"
      :break-even-levels="overviewLevels"
      :break-even-stroke-width="1.25"
      :index-stroke-width="2"
      :index-curve="d3.curveNatural"
      :current-index="spotPrice"
      :expiry-ts="expiryTs"
      title=""
      :loading="loading"
      @select-break-even="selectedInstrument = $event"
    />
    <IndexBreakEvenChart
      v-if="selectedTrack && detailView === 'break-even'"
      class="priceChart"
      fit-container
      minimal-axes
      background-color="#000"
      :key="selectedInstrument"
      ref="priceChartRef"
      :actual-data="indexData"
      :projected-data="indexProjectedData"
      :break-even-low="selectedTrack.optionType === 'put' ? effectiveBreakEven : null"
      :break-even-high="selectedTrack.optionType === 'call' ? effectiveBreakEven : null"
      :break-even-low-label="spreadMetrics ? 'Spread BE' : 'BE'"
      :break-even-high-label="spreadMetrics ? 'Spread BE' : 'BE'"
      :break-even-low-tooltip="selectedBreakEvenTooltip"
      :break-even-high-tooltip="selectedBreakEvenTooltip"
      :break-even-stroke-color="levelColor(selectedTrack.optionType, selectedWinProbability)"
      :break-even-label-color="priceLabelColor"
      :reference-levels="selectedWinningPriceLevels"
      price-labels-on-right
      :break-even-stroke-width="1.5"
      :index-stroke-width="2"
      :index-curve="d3.curveNatural"
      :current-index="spotPrice"
      :expiry-ts="expiryTs"
      title=""
      :subtitle="selectedSubtitle"
      :subtitle-tooltip="selectedSubtitleTooltip"
      :loading="loading"
    />
    <div v-if="selectedInstrument && !selectedTrack" class="selectionEmpty" role="status">{{ loading ? 'Loading selected instrument history…' : 'No history available for this strike and maturity.' }}</div>
    <svg v-show="selectedTrack && detailView === 'probability'" ref="svgRef" class="chartSvg" />
    <div v-if="loading && selectedTrack && detailView === 'probability'" class="overlay" role="status">Loading...</div>
  </div>
</template>

<style scoped>
.selectionEmpty { min-height: 320px; display: grid; place-items: center; color: #aaa; font-size: 14px; }
.chartWrap {
  position: relative;
  border-radius: 14px;
  overflow: hidden;
  background: #000;
}

.chartSvg {
  display: block;
  width: 100%;
  height: max(540px, calc(100dvh - 64px));
}

@media (min-width: 960px) {
  .chartWrap {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
  }

  .priceChart { flex: 1; min-height: 0; }
  .chartSvg { flex: 1; height: 0; min-height: 0; }
}

.overlay {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  color: #fff;
  background: color-mix(in oklab, #000, transparent 40%);
  font-size: 14px;
}
</style>
