<script setup>
import { bisector, extent, format, line, pointer, scaleLinear } from "d3";
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from "vue";
import { copyChartToClipboard, exportChartToPng } from "../../../../lib/export-png.js";
import { fetchStrikeVolatility } from "../payoff-market.js";

const props = defineProps({
  asset: { type: String, required: true },
  instruments: { type: Array, required: true },
  maturity: { type: Object, default: null },
  bootstrapping: Boolean,
});

const svgRef = ref(null);
const width = ref(1000);
const points = shallowRef([]);
const activeIndex = ref(-1);
const loading = ref(false);
const failed = ref(false);
const refreshCount = ref(0);
let resizeObserver;

const plotted = computed(() => points.value.filter(({ iv }) => iv !== null));
const hasData = computed(() => plotted.value.length > 0);
const activePoint = computed(() => plotted.value[activeIndex.value]);
const seriesLabel = computed(() => `${props.asset} · ${props.maturity?.label} · Mark IV`);
const exactStrike = format("$,.6~f");
const exactIv = format(".1%");
const findNearest = bisector(({ strike }) => strike).center;

const layout = computed(() => {
  const w = width.value;
  const height = Math.max(200, Math.min(280, w / 2));
  return {
    height,
    left: Math.max(44, w * 130 / 1800),
    right: w * (1 - 220 / 1800),
    top: Math.max(36, height * 90 / 900),
    bottom: height - Math.max(40, height * 80 / 900),
  };
});

const scales = computed(() => {
  const { left, right, top, bottom } = layout.value;
  const [minStrike, maxStrike] = extent(plotted.value, ({ strike }) => strike);
  const [minIv, maxIv] = extent(plotted.value, ({ iv }) => iv);
  const strikePad = (maxStrike - minStrike || minStrike) * 0.035;
  const ivPad = (maxIv - minIv || maxIv) * 0.08;
  return {
    x: scaleLinear([minStrike - strikePad, maxStrike + strikePad], [left, right]),
    y: scaleLinear([Math.max(0, minIv - ivPad), maxIv + ivPad], [bottom, top]),
  };
});
const chartLine = computed(() => line()
  .defined(({ iv }) => iv !== null)
  .x(({ strike }) => scales.value.x(strike))
  .y(({ iv }) => scales.value.y(iv))(points.value));
const strikeTicks = computed(() => {
  const { x } = scales.value;
  const [min, max] = x.domain();
  const compact = max >= 1000 && max - min >= 1000;
  const count = width.value < 550 ? 4 : 7;
  const tickFormat = compact ? x.tickFormat(count, "$s") : x.tickFormat(count, "$,~f");
  return x.ticks(count).map((value) => ({
    value,
    label: tickFormat(value),
  }));
});
const ivTicks = computed(() => {
  const { y } = scales.value;
  const tickFormat = y.tickFormat(4, "%");
  return y.ticks(4).map((value) => ({ value, label: tickFormat(value) }));
});
const emptyMessage = computed(() => {
  if (loading.value) return "Loading mark IV…";
  if (failed.value) return "Could not load mark IV.";
  if (!props.maturity) return "No listed maturities.";
  return "No mark IV available for this maturity.";
});

watch(
  [() => props.instruments, () => props.maturity?.value, () => props.bootstrapping, refreshCount],
  async ([instruments, expiry, bootstrapping], _, onCleanup) => {
    const controller = new AbortController();
    const { signal } = controller;
    onCleanup(() => controller.abort());
    points.value = [];
    activeIndex.value = -1;
    failed.value = false;
    loading.value = bootstrapping || Boolean(expiry);
    if (bootstrapping || !expiry) return;
    try {
      const curve = await fetchStrikeVolatility(instruments, expiry, signal);
      if (!signal.aborted) points.value = curve;
    } catch {
      if (!signal.aborted) failed.value = true;
    } finally {
      if (!signal.aborted) loading.value = false;
    }
  },
  { immediate: true },
);

onMounted(() => {
  resizeObserver = new ResizeObserver(([entry]) => {
    if (entry.contentRect.width > 0) width.value = entry.contentRect.width;
  });
  resizeObserver.observe(svgRef.value);
});
onUnmounted(() => resizeObserver?.disconnect());

function inspectPointer(event) {
  const [x, y] = pointer(event, svgRef.value);
  const { left, right, top, bottom } = layout.value;
  activeIndex.value = x < left || x > right || y < top || y > bottom
    ? -1
    : findNearest(plotted.value, scales.value.x.invert(x));
}

function inspectKey(event, step) {
  if (!hasData.value) return;
  event.preventDefault();
  const last = plotted.value.length - 1;
  activeIndex.value = activeIndex.value === -1
    ? (step > 0 ? 0 : last)
    : Math.max(0, Math.min(last, activeIndex.value + step));
}

const pngOptions = () => ({
  element: svgRef.value,
  filename: `payoff-iv-${props.asset.toLowerCase()}-${props.maturity.value}.png`,
  padding: 24,
  prepareSvgClone: (clone) => clone.querySelector("[data-inspection]")?.remove(),
});

defineExpose({
  hasData,
  loading,
  refresh: () => { refreshCount.value++; },
  exportPng: () => exportChartToPng(pngOptions()),
  copyImage: () => copyChartToClipboard(pngOptions()),
});
</script>

<template>
  <div class="ivChart">
    <svg
      ref="svgRef"
      :viewBox="`0 0 ${width} ${layout.height}`"
      :tabindex="hasData ? 0 : undefined"
      :aria-label="hasData ? `${seriesLabel} by strike. Use the arrow keys to inspect strikes.` : undefined"
      font-family="Helvetica Neue, Helvetica, Arial, sans-serif"
      @pointermove="hasData && inspectPointer($event)"
      @pointerdown="hasData && inspectPointer($event)"
      @pointerleave="activeIndex = -1"
      @blur="activeIndex = -1"
      @keydown.left="inspectKey($event, -1)"
      @keydown.right="inspectKey($event, 1)"
    >
      <template v-if="hasData">
        <title>{{ seriesLabel }} by strike</title>
        <desc>Call and put mark IVs are averaged in variance when both are available.</desc>
        <g fill="#8a8a8a" font-size="10">
          <text :x="layout.left" :y="layout.top - 15">{{ seriesLabel }}</text>
          <text v-for="{ value, label } in ivTicks" :key="value" :x="layout.left - 10"
            :y="scales.y(value)" dy=".32em" text-anchor="end">{{ label }}</text>
          <text v-for="{ value, label } in strikeTicks" :key="value" :x="scales.x(value)"
            :y="layout.bottom + 15" text-anchor="middle">{{ label }}</text>
          <text :x="(layout.left + layout.right) / 2" :y="layout.height - 8" text-anchor="middle">Strike</text>
        </g>
        <path :d="chartLine" fill="none" stroke="#f1f3f8" stroke-width="1.25" />
        <circle v-for="point in plotted" :key="point.strike"
          :cx="scales.x(point.strike)" :cy="scales.y(point.iv)" r="2" fill="#f1f3f8" />
        <g v-if="activePoint" data-inspection>
          <circle :cx="scales.x(activePoint.strike)" :cy="scales.y(activePoint.iv)"
            r="4" fill="#000" stroke="#fff" stroke-width="1.5" />
          <text :x="layout.right" :y="layout.top - 15" text-anchor="end" fill="#f1f3f8" font-size="11">
            {{ exactStrike(activePoint.strike) }} · {{ exactIv(activePoint.iv) }}
          </text>
        </g>
      </template>
    </svg>
    <p v-if="!hasData" class="chartStatus" role="status">{{ emptyMessage }}</p>
    <span v-if="hasData" class="srOnly" aria-live="polite">
      {{ activePoint ? `Strike ${exactStrike(activePoint.strike)}, IV ${exactIv(activePoint.iv)}` : "" }}
    </span>
  </div>
</template>

<style scoped>
.ivChart { position: relative; background: #000; }
svg { display: block; width: 100%; }
svg:focus-visible { outline: 1px solid #8a8a8a; outline-offset: -1px; }
.chartStatus { position: absolute; inset: 0; display: grid; place-items: center; margin: 0; color: #8a8a8a; font-size: 13px; }
.srOnly { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
</style>
