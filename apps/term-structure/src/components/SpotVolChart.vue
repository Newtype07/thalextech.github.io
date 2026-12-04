<script setup>
import * as d3 from "d3";
import { computed, onMounted, onUnmounted, ref } from "vue";
import ScreenshotActions from "../../../../lib/components/ScreenshotActions.vue";
import { copyRenderedChartToClipboard, exportChartToPng } from "../../../../lib/export-png.js";

const props = defineProps({
  asset: { type: String, required: true },
  history: { type: Array, required: true },
  expiries: { type: Array, required: true },
  asOf: Number,
  sliceLabel: String,
  loading: Boolean,
});

const HOUR = 3600;
const WEEK = 7 * 24 * HOUR;
const date = seconds => new Date(seconds * 1000);
const formatExpiry = d3.utcFormat("%-d %b %Y");
const formatClose = d3.utcFormat("%-d %b %H:%M UTC");
const dollars = d3.format("$,.2f");
const volatility = d3.format(".1%");
const legendDate = d3.utcFormat("%-d %b %y");

const host = ref(null);
const svg = ref(null);
const width = ref(1120);
const height = ref(560);
let observer;
onMounted(() => {
  const measure = () => {
    const { clientWidth, clientHeight } = host.value;
    if (clientWidth && clientHeight) {
      width.value = clientWidth;
      height.value = clientHeight;
    }
  };
  measure();
  observer = new ResizeObserver(measure);
  observer.observe(host.value);
});
onUnmounted(() => observer?.disconnect());

const maturities = computed(() => {
  if (!Number.isFinite(props.asOf)) return [];
  const end = Math.floor(props.asOf / HOUR) * HOUR;
  const byExpiry = d3.group(props.history.filter(({ ts, spot, iv }) =>
    ts > end - WEEK && ts <= end && Number.isFinite(spot) && spot > 0 && Number.isFinite(iv),
  ), point => point.expiry);
  return props.expiries.flatMap((expiry, index) => {
    const points = byExpiry.get(expiry);
    const rank = index / Math.max(1, props.expiries.length - 1);
    // Use the blue and red arms of RdBu, skipping its pale midpoint.
    const colorPosition = 0.82 - 0.38 * rank - (rank >= 0.5 ? 0.26 : 0);
    return points ? [{
      expiry,
      label: formatExpiry(date(expiry)),
      color: d3.interpolateRdBu(colorPosition),
      points,
    }] : [];
  });
});
const requestedExpiries = ref(new Set());
const selected = computed(() => maturities.value.filter(({ expiry }) => requestedExpiries.value.has(expiry)));
const shown = computed(() => selected.value.length ? selected.value : maturities.value);
function toggleExpiry(expiry) {
  const next = new Set(selected.value.map(maturity => maturity.expiry));
  if (next.has(expiry)) next.delete(expiry);
  else next.add(expiry);
  requestedExpiries.value = next;
}

const left = 51;
const legendWidth = 91;
const legendRowHeight = 32;
const columns = computed(() => Math.max(1, Math.floor(width.value / legendWidth)));
const legendSpace = computed(() => 32 + Math.ceil(maturities.value.length / columns.value) * legendRowHeight);
const minChartHeight = computed(() => 240 + legendSpace.value);
const layout = computed(() => {
  const observations = shown.value.flatMap(({ points }) => points);
  const [low, high] = d3.extent(observations, point => point.spot);
  const [minIv, maxIv] = d3.extent(observations, point => point.iv);
  const pricePad = Math.max((high - low) * 0.05, high * 0.001);
  const ivPad = Math.max((maxIv - minIv) * 0.05, 0.004);
  const right = width.value - 28;
  const chartHeight = Math.max(height.value, minChartHeight.value);
  const bottom = chartHeight - legendSpace.value;
  const x = d3.scaleLinear([Math.max(0, low - pricePad), high + pricePad], [left, right]);
  const y = d3.scaleLinear([Math.max(0, minIv - ivPad), maxIv + ivPad], [bottom, 16]);
  const xCount = Math.max(3, Math.min(6, Math.floor((right - left) / 80)));
  const yCount = 4;
  const legend = maturities.value.map((maturity, index) => {
    const row = Math.floor(index / columns.value);
    const entries = Math.min(columns.value, maturities.value.length - row * columns.value);
    return {
      expiry: maturity.expiry,
      color: maturity.color,
      selected: requestedExpiries.value.has(maturity.expiry),
      label: legendDate(date(maturity.expiry)),
      x: (width.value - entries * legendWidth) / 2 + (index % columns.value) * legendWidth + 8,
      y: bottom + 48 + row * legendRowHeight,
    };
  });

  return {
    height: chartHeight,
    x, y, legend, bottom,
    priceTicks: x.ticks(xCount),
    ivTicks: y.ticks(yCount),
    priceFormat: x.tickFormat(xCount, low >= 10000 ? "$s" : "$,f"),
    ivFormat: y.tickFormat(yCount, "%"),
  };
});

function describe(point) {
  return `${dollars(point.spot)} spot · ${volatility(point.iv)} IV · ${formatClose(date(point.ts))}`;
}

function exportSpotVol(callbacks) {
  exportChartToPng({
    element: svg.value,
    filename: `${props.asset.toLowerCase()}-spot-vol.png`,
    scale: Math.min(3, 4096 / (Math.max(width.value, layout.value.height) + 32)),
    prepareSvgClone: clone => clone.querySelectorAll("title").forEach(node => node.remove()),
    ...callbacks,
  });
}
const copySpotVol = () => copyRenderedChartToClipboard(exportSpotVol);
</script>

<template>
  <section class="spotVol" aria-label="Spot price versus implied volatility" :aria-busy="loading">
    <Teleport defer to="#term-view-actions">
      <ScreenshotActions toolbar :disabled="!svg" :save="() => exportSpotVol()" :copy="copySpotVol" />
    </Teleport>
    <div ref="host" class="spotVolPlot" :style="{ minHeight: `${minChartHeight}px` }">
      <svg v-if="shown.length" ref="svg" :viewBox="`0 0 ${width} ${layout.height}`" role="group"
        :aria-label="`${asset} spot index versus ${sliceLabel} implied volatility by expiry`"
        font-family="Helvetica Neue, Helvetica, sans-serif" font-size="11" fill="#a8a8a8">
        <g class="spotVolAxes">
          <text v-for="tick in layout.ivTicks" :key="tick" :x="left - 10" :y="layout.y(tick)"
            text-anchor="end" dominant-baseline="middle">{{ layout.ivFormat(tick) }}</text>
          <text v-for="tick in layout.priceTicks" :key="tick" :x="layout.x(tick)" :y="layout.bottom + 18"
            text-anchor="middle">{{ layout.priceFormat(tick) }}</text>
        </g>
        <g v-for="maturity in shown" :key="maturity.expiry" :fill="maturity.color" class="spotVolSeries">
          <circle v-for="point in maturity.points" :key="point.ts" :cx="layout.x(point.spot)" :cy="layout.y(point.iv)"
            r="5" fill-opacity="0.5" stroke="#fff" stroke-width="0.2">
            <title>{{ maturity.label }} expiry · {{ describe(point) }}</title>
          </circle>
        </g>
        <g role="group" aria-label="Expiries">
          <g v-for="item in layout.legend" :key="item.expiry" :transform="`translate(${item.x},${item.y})`"
            :class="{ expiryKey: maturities.length > 1 }" :role="maturities.length > 1 ? 'button' : undefined"
            :tabindex="maturities.length > 1 ? 0 : undefined" :aria-label="item.label"
            :aria-pressed="maturities.length > 1 ? item.selected : undefined"
            @click="toggleExpiry(item.expiry)" @keydown.enter.prevent="toggleExpiry(item.expiry)"
            @keydown.space.prevent="toggleExpiry(item.expiry)">
            <rect class="expiryHitArea" x="-7" y="-14" width="87" height="28" rx="4" fill="transparent" />
            <rect x="-1" y="-3" width="6" height="6" rx="3" :stroke="item.color"
              :fill="!selected.length || item.selected ? item.color : 'none'" />
            <text x="10" dominant-baseline="middle"
              :fill="item.selected ? '#f1f1f1' : '#a8a8a8'">{{ item.label }}</text>
          </g>
        </g>
      </svg>
      <p v-else class="spotVolStatus" role="status">
        {{ loading ? 'Loading historical observations…' : 'No hourly observations in this window.' }}
      </p>
    </div>
  </section>
</template>

<style scoped>
.spotVol {
  flex: 1;
  display: flex;
  flex-direction: column;
  margin-bottom: 12px;
  padding-inline: clamp(12px, 2.5vw, 36px);
}
.spotVolPlot { flex: 1; position: relative; }
.spotVol svg { position: absolute; inset: 0; display: block; width: 100%; height: 100%; }
.expiryKey { cursor: pointer; }
.expiryKey:hover > .expiryHitArea { fill: #ffffff10; }
.expiryKey:focus-visible { outline: none; }
.expiryKey:focus-visible > .expiryHitArea { stroke: #8e8e8e; }
.spotVolStatus { margin: 16px 0 0 43px; color: #8e8e8e; font-size: 12px; }
</style>
