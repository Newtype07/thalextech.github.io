<script setup>
import * as d3 from "d3";
import { computed, onMounted, onUnmounted, ref, useId } from "vue";
import { exportChartToPng } from "../../../../lib/export-png.js";

const props = defineProps({ points: { type: Array, required: true }, view: { type: String, required: true } });
const host = ref(null);
const svgRef = ref(null);
const plotClipId = useId();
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
const percentileBands = [
  { lower: "p05", upper: "p95", label: "P5–P95", opacity: 0.06 },
  { lower: "p10", upper: "p90", label: "P10–P90", opacity: 0.10 },
  { lower: "p25", upper: "p75", label: "P25–P75", opacity: 0.17 },
];
const historicalCurves = [
  { field: "median", label: "Median", stroke: "#a9abb6", dash: "4 4" },
  { field: "average", label: "Average", stroke: "#858b94", dash: "1 3" },
];
const views = [
  { key: "implied", current: "currentIv", label: "Implied volatility" },
  { key: "realized", current: "currentRealized", label: "Realized volatility" },
];
const panels = computed(() => views.map(view => ({
  ...view,
  points: props.points.map(point => ({
    tenor: point.tenorDays,
    sample: point[view.key],
    current: point[view.current]?.iv,
  })),
})));
const panel = computed(() => panels.value.find(panel => panel.key === props.view));
const hasData = point => point.sample.count > 0 || Number.isFinite(point.current);
const layout = computed(() => {
  const { width, height } = size.value;
  const bottom = height - 38;
  const compact = width < 380;
  const legendX = compact ? 48 : width - 196;
  const legendY = compact ? 43 : 24;
  const points = panel.value.points;
  const tenors = points.slice(0, points.findLastIndex(hasData) + 1).map(point => point.tenor);
  const x = d3.scalePoint(tenors, [48, width - 32]);
  const { lower, upper } = percentileBands[0];
  const values = panels.value.flatMap(panel => panel.points.flatMap(point =>
    [point.sample[lower], point.sample[upper], point.current],
  )).filter(Number.isFinite);
  const [lo, hi] = d3.extent(values);
  const padding = Math.max(0.02, (hi - lo) * 0.1);
  const top = legendY + 22;
  const y = d3.scaleLinear(values.length ? [Math.max(0, lo - padding), hi + padding] : [0, 1], [bottom, top]);
  const tickStep = Math.max(1, Math.ceil(37 / (x.step() || 37)));
  const ticks = tenors.filter((_, i) => i === tenors.length - 1 ||
    (i % tickStep === 0 && i <= tenors.length - 1 - tickStep));
  return { width, height, top, bottom, legendX, legendY, x, y, ticks };
});

function curve(points, value) {
  const { x, y } = layout.value;
  return d3.line()
    .defined(point => Number.isFinite(value(point)))
    .x(point => x(point.tenor))
    .y(point => y(value(point)))(points);
}
const current = point => point.current;
function percentileArea(points, { lower, upper }) {
  const { x, y } = layout.value;
  return d3.area()
    .defined(({ sample }) => Number.isFinite(sample[lower]) && Number.isFinite(sample[upper]))
    .x(point => x(point.tenor))
    .y0(({ sample }) => y(sample[lower]))
    .y1(({ sample }) => y(sample[upper]))(points);
}
function describe(point) {
  const { sample, tenor, current } = point;
  const latest = Number.isFinite(current) ? exactPercent(current) : "Unavailable";
  const historical = sample.count
    ? [
      `Historical range ${exactPercent(sample.min)} to ${exactPercent(sample.max)}`,
      ...percentileBands.map(({ lower, upper, label }) => `${label} ${exactPercent(sample[lower])} to ${exactPercent(sample[upper])}`),
      ...historicalCurves.map(({ field, label }) => `${label} ${exactPercent(sample[field])}`),
    ].join(". ") + "."
    : "Historical range unavailable.";
  return `${tenor}D · Latest ${latest}. ${historical} ${sample.count} of ${sample.expectedCount} samples.`;
}
</script>

<template>
  <div ref="host" class="coneChart">
    <svg ref="svgRef" :viewBox="`0 0 ${size.width} ${size.height}`" role="group" :aria-label="`${panel.label} cone`"
      font-family="Helvetica Neue, Helvetica, sans-serif" font-size="11" fill="#898e97">
      <defs>
        <clipPath :id="plotClipId">
          <rect :y="layout.top" :width="layout.width" :height="layout.bottom - layout.top" />
        </clipPath>
      </defs>
      <g class="conePlot"
        role="group" :aria-label="`${panel.label} by tenor, with latest values, historical ranges, and percentile bands`">
        <text x="48" y="24" fill="#e3e4e7" font-size="13">{{ panel.label }}</text>
        <template v-if="panel.points.some(hasData)">
          <g v-for="(band, index) in percentileBands" :key="band.label"
            :transform="`translate(${layout.legendX + index * 64},${layout.legendY})`">
            <rect v-for="layer in percentileBands.slice(0, index + 1)" :key="layer.label"
              y="-8" width="8" height="8" fill="#fff" :fill-opacity="layer.opacity" />
            <text x="12">{{ band.label }}</text>
          </g>
          <text v-for="tick in layout.y.ticks(3)" :key="tick" class="tick"
            x="35" :y="layout.y(tick)" text-anchor="end" dominant-baseline="middle">{{ d3.format(".0%")(tick) }}</text>
          <text v-for="tenor in layout.ticks" :key="tenor" class="tick"
            :x="layout.x(tenor)" :y="layout.bottom + 23" text-anchor="middle">{{ tenor }}D</text>

          <path v-for="band in percentileBands" :key="band.label" :data-percentile-band="band.label"
            :d="percentileArea(panel.points, band)" fill="#fff" :fill-opacity="band.opacity" pointer-events="none" />
          <g v-for="point in panel.points.filter(hasData)" :key="point.tenor" class="coneObservation"
            :transform="`translate(${layout.x(point.tenor)},0)`" tabindex="0" role="img" :aria-label="describe(point)">
            <title>{{ describe(point) }}</title>
            <rect class="coneHitArea" x="-9" y="40" width="18" :height="layout.bottom - 34" fill="transparent" />
            <circle v-if="point.sample.count" :cy="layout.y(point.sample.median)" r="2" fill="#a9abb6" />
            <circle v-if="Number.isFinite(point.current)" :cy="layout.y(point.current)" r="2.8" fill="#f5f5f7" />
          </g>
          <g :clip-path="`url(#${plotClipId})`" pointer-events="none">
            <path v-for="{ field, stroke, dash } in historicalCurves" :key="field" :stroke-dasharray="dash"
              :d="curve(panel.points, point => point.sample[field])" fill="none" :stroke="stroke" stroke-width="0.8" />
          </g>
          <path :d="curve(panel.points, current)" fill="none" stroke="#f5f5f7" stroke-width="1.5" pointer-events="none" />
        </template>
        <text v-else :x="layout.width / 2" :y="layout.height / 2" text-anchor="middle">No observations</text>
      </g>
    </svg>
  </div>
</template>

<style scoped>
.coneChart {
  position: relative;
  width: min(100%, 1100px, max(680px, 120dvh));
  min-height: 340px;
  aspect-ratio: 2;
  margin-inline: auto;
}
svg { position: absolute; inset: 0; display: block; width: 100%; height: 100%; }
.coneObservation:focus-visible { outline: none; }
.coneObservation:focus-visible > rect { stroke: #898e97; stroke-dasharray: 2 3; }
</style>
