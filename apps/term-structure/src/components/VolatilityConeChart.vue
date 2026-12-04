<script setup>
import * as d3 from "d3";
import { computed, onMounted, onUnmounted, ref } from "vue";
import { exportChartToPng } from "../../../../lib/export-png.js";
import { CONE_FAN_BANDS } from "../volatility-cone.js";

const props = defineProps({
  points: { type: Array, required: true },
  view: { type: String, required: true },
});
const host = ref(null);
const svgRef = ref(null);
const size = ref({ width: 1120, height: 480 });
let observer;
onMounted(() => {
  const measure = () => {
    const { clientWidth: width, clientHeight: height } = host.value;
    if (width && height && (width !== size.value.width || height !== size.value.height)) {
      size.value = { width, height };
    }
  };
  measure();
  observer = new ResizeObserver(measure);
  observer.observe(host.value);
});
onUnmounted(() => observer?.disconnect());
defineExpose({
  exportPng(options) {
    exportChartToPng({
      element: svgRef.value,
      scale: 3,
      ...options,
      prepareSvgClone: clone => clone.querySelectorAll("title, .coneHitArea").forEach(node => node.remove()),
    });
  },
});

const exactPercent = d3.format(".2%");
const historicalRanges = CONE_FAN_BANDS.filter(({ low }) => [5, 10, 25].includes(low));
const views = [
  { key: "implied", current: "currentIv", rank: "impliedRank", label: "Implied volatility" },
  { key: "realized", current: "currentRealized", rank: "realizedRank", label: "Realized volatility" },
];
const panels = computed(() => views.map(view => ({
  ...view,
  points: props.points.map(point => ({
    tenor: point.tenorDays,
    sample: point[view.key],
    current: point[view.current]?.iv,
    rank: point[view.rank],
  })),
})));
const panel = computed(() => panels.value.find(panel => panel.key === props.view));
const hasData = point => point.sample.count > 0 || Number.isFinite(point.current);
const layout = computed(() => {
  const { width, height } = size.value;
  const bottom = height - 38;
  const compact = width < 380;
  const legendY = compact ? 43 : 24;
  const points = panel.value.points;
  const tenors = points.slice(0, points.findLastIndex(hasData) + 1).map(point => point.tenor);
  const x = d3.scalePoint(tenors, [48, width - 32]);
  const values = panels.value.flatMap(panel => panel.points.flatMap(point =>
    [point.sample.p05, point.sample.p95, point.current],
  )).filter(Number.isFinite);
  const [lo, hi] = d3.extent(values);
  const padding = Math.max(0.02, (hi - lo) * 0.1);
  const top = legendY + 22;
  const y = d3.scaleLinear(values.length ? [Math.max(0, lo - padding), hi + padding] : [0, 1], [bottom, top]);
  const tickStep = Math.max(1, Math.ceil(37 / (x.step() || 37)));
  const ticks = tenors.filter((_, i) => i === tenors.length - 1 ||
    (i % tickStep === 0 && i <= tenors.length - 1 - tickStep));
  return { width, height, bottom, legendX: compact ? 48 : width - 32, legendY, compact, x, y, ticks };
});

function curve(points, value) {
  const { x, y } = layout.value;
  return d3.line()
    .defined(point => Number.isFinite(value(point)))
    .x(point => x(point.tenor))
    .y(point => y(value(point)))(points);
}
const current = point => point.current;
const median = point => point.sample.median;
function bandPath(points, { lower, upper }) {
  const { x, y } = layout.value;
  return d3.area()
    .defined(({ sample }) => Number.isFinite(sample[lower]) && Number.isFinite(sample[upper]))
    .x(point => x(point.tenor))
    .y0(({ sample }) => y(sample[lower]))
    .y1(({ sample }) => y(sample[upper]))(points);
}
function describe(point) {
  const { sample, tenor, current, rank } = point;
  const latest = Number.isFinite(current) ? exactPercent(current) : "Unavailable";
  const historical = sample.count
    ? [
      `Historical range ${exactPercent(sample.min)} to ${exactPercent(sample.max)}`,
      ...historicalRanges.map(({ low, high, lower, upper }) => `P${low}–P${high} ${exactPercent(sample[lower])} to ${exactPercent(sample[upper])}`),
      `Median ${exactPercent(sample.median)}`,
      `Average ${exactPercent(sample.average)}`,
    ].join(". ") + "."
    : "Historical range unavailable.";
  const percentile = Number.isFinite(rank) ? ` Historical percentile ${rank.toFixed(1)}.` : "";
  return `${tenor}D · Latest ${latest}.${percentile} ${historical} ${sample.count} of ${sample.expectedCount} samples.`;
}
</script>

<template>
  <div ref="host" class="coneChart">
    <svg ref="svgRef" :viewBox="`0 0 ${size.width} ${size.height}`" role="group" :aria-label="`${panel.label} cone`"
      font-family="Helvetica Neue, Helvetica, sans-serif" font-size="11" fill="#898e97">
      <g class="conePlot"
        role="group" :aria-label="`${panel.label} by tenor, with a historical percentile fan, median and latest values`">
        <text x="48" y="24" fill="#e3e4e7" font-size="13">{{ panel.label }}</text>
        <template v-if="panel.points.some(hasData)">
          <text v-if="panel.points.some(point => point.sample.count)" :x="layout.legendX" :y="layout.legendY"
            :text-anchor="layout.compact ? 'start' : 'end'">P5–P95 fan · 5-point steps · white latest</text>
          <text v-for="tick in layout.y.ticks(3)" :key="tick" class="tick"
            x="35" :y="layout.y(tick)" text-anchor="end" dominant-baseline="middle">{{ d3.format(".0%")(tick) }}</text>
          <text v-for="tenor in layout.ticks" :key="tenor" class="tick"
            :x="layout.x(tenor)" :y="layout.bottom + 23" text-anchor="middle">{{ tenor }}D</text>

          <g pointer-events="none">
            <path v-for="band in CONE_FAN_BANDS" :key="band.low" :data-percentile-band="`P${band.low}–P${band.high}`"
              :d="bandPath(panel.points, band)" fill="#fff" fill-opacity="0.075" />
            <path class="coneMedian" :d="curve(panel.points, median)" fill="none"
              stroke="#b4b4b4" stroke-width="0.8" />
          </g>
          <path :d="curve(panel.points, current)" fill="none" stroke="#f5f5f7" stroke-width="1.5" pointer-events="none" />
          <g v-for="point in panel.points.filter(hasData)" :key="point.tenor" class="coneObservation"
            :transform="`translate(${layout.x(point.tenor)},0)`" tabindex="0" role="img" :aria-label="describe(point)">
            <title>{{ describe(point) }}</title>
            <rect class="coneHitArea" x="-9" y="40" width="18" :height="layout.bottom - 34" fill="transparent" />
            <template v-if="Number.isFinite(point.current)">
              <circle :cy="layout.y(point.current)" r="2.8" fill="#f5f5f7" />
              <text v-if="Number.isFinite(point.rank)" class="coneRank" :y="layout.y(point.current) - 12"
                text-anchor="middle" fill="#dedee0" :font-size="layout.compact ? 10 : 11"
                pointer-events="none">P{{ Math.round(point.rank) }}</text>
            </template>
          </g>
        </template>
        <text v-else :x="layout.width / 2" :y="layout.height / 2" text-anchor="middle">No observations</text>
      </g>
    </svg>
  </div>
</template>

<style scoped>
.coneChart { height: max(340px, calc(100dvh - 144px)); }
svg { display: block; width: 100%; height: 100%; }
.coneObservation:focus-visible { outline: none; }
.coneObservation:focus-visible > rect { stroke: #898e97; stroke-dasharray: 2 3; }
</style>
