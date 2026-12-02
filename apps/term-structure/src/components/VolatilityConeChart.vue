<script setup>
import * as d3 from "d3";
import { computed, onMounted, onUnmounted, ref } from "vue";

const props = defineProps({ points: { type: Array, required: true } });
const host = ref(null);
const hostWidth = ref(1120);
const panelGap = 24;
const stacked = computed(() => hostWidth.value < 800);
let observer;
onMounted(() => {
  const measure = () => {
    if (host.value?.clientWidth) hostWidth.value = host.value.clientWidth;
  };
  measure();
  observer = new ResizeObserver(measure);
  observer.observe(host.value);
});
onUnmounted(() => observer?.disconnect());

const percent = d3.format(".1%");
const exactPercent = d3.format(".2%");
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
const layout = computed(() => {
  const width = stacked.value ? hostWidth.value : (hostWidth.value - panelGap) / 2;
  const height = stacked.value ? 320 : 480;
  const bottom = height - 38;
  const x = d3.scalePoint(props.points.map(point => point.tenorDays), [48, width - 58]);
  const values = panels.value.flatMap(panel => panel.points.flatMap(point =>
    [point.sample.min, point.sample.max, point.current],
  )).filter(Number.isFinite);
  const [lo, hi] = d3.extent(values);
  const padding = Math.max(0.02, (hi - lo) * 0.1);
  const y = d3.scaleLinear(values.length ? [Math.max(0, lo - padding), hi + padding] : [0, 1], [bottom, 46]).nice(4);
  const tickStep = Math.max(1, Math.ceil(37 / (x.step() || 37)));
  const tenors = x.domain();
  const ticks = tenors.filter((_, i) => i === tenors.length - 1 ||
    (i % tickStep === 0 && i <= tenors.length - 1 - tickStep));
  return { width, height, bottom, x, y, ticks };
});

function curve(points, value) {
  const { x, y } = layout.value;
  return d3.line()
    .defined(point => Number.isFinite(value(point)))
    .x(point => x(point.tenor))
    .y(point => y(value(point)))(points);
}
const median = point => point.sample.median;
const current = point => point.current;
const hasData = point => point.sample.count > 0 || Number.isFinite(point.current);
function describe(point) {
  const { sample, tenor, current } = point;
  const latest = Number.isFinite(current) ? exactPercent(current) : "Unavailable";
  const historical = sample.count
    ? `Historical range ${exactPercent(sample.min)} to ${exactPercent(sample.max)}, median ${exactPercent(sample.median)}.`
    : "Historical range unavailable.";
  return `${tenor}D · Latest ${latest}. ${historical} ${sample.count} of ${sample.expectedCount} samples.`;
}
</script>

<template>
  <div ref="host" class="coneCharts" :class="{ stacked }">
    <svg v-for="panel in panels" :key="panel.key" :viewBox="`0 0 ${layout.width} ${layout.height}`"
      role="group" :aria-label="`${panel.label} by tenor, with latest values and historical ranges`">
      <text class="paneLabel" x="48" y="24">{{ panel.label }}</text>
      <template v-if="panel.points.some(hasData)">
        <text v-for="tick in layout.y.ticks(3)" :key="tick" class="tick"
          x="35" :y="layout.y(tick)" text-anchor="end" dominant-baseline="middle">{{ d3.format(".0%")(tick) }}</text>
        <text v-for="tenor in layout.ticks" :key="tenor" class="tick"
          :x="layout.x(tenor)" :y="layout.bottom + 23" text-anchor="middle">{{ tenor }}D</text>

        <g v-for="point in panel.points.filter(hasData)" :key="point.tenor" class="coneObservation"
          :transform="`translate(${layout.x(point.tenor)},0)`" tabindex="0" role="img" :aria-label="describe(point)">
          <title>{{ describe(point) }}</title>
          <rect x="-9" y="40" width="18" :height="layout.bottom - 34" fill="transparent" />
          <g v-if="point.sample.count" stroke="#646a73" stroke-width="1">
            <path :d="`M-4,${layout.y(point.sample.max)}H4M0,${layout.y(point.sample.max)}V${layout.y(point.sample.min)}M-4,${layout.y(point.sample.min)}H4`" fill="none" />
            <circle :cy="layout.y(point.sample.median)" r="2" fill="#a9abb6" stroke="none" />
          </g>
          <circle v-if="Number.isFinite(point.current)" :cy="layout.y(point.current)" r="2.8" fill="#f5f5f7" />
        </g>
        <path :d="curve(panel.points, median)" fill="none" stroke="#a9abb6" stroke-width="1"
          stroke-dasharray="4 4" pointer-events="none" />
        <path :d="curve(panel.points, current)" fill="none" stroke="#f5f5f7" stroke-width="1.5" pointer-events="none" />

        <text v-for="point in panel.points.filter(p => Number.isFinite(p.current)).slice(-1)" :key="point.tenor"
          class="coneLatest" :x="Math.min(layout.width - 6, layout.x(point.tenor) + 52)" :y="layout.y(point.current) - 9"
          text-anchor="end">{{ percent(point.current) }}</text>
      </template>
      <text v-else class="tick" x="50%" y="50%" text-anchor="middle">No observations</text>
    </svg>
  </div>
</template>

<style scoped>
.coneCharts { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 24px; }
.coneCharts.stacked { grid-template-columns: minmax(0, 1fr); }
svg { display: block; width: 100%; }
.paneLabel { fill: #e3e4e7; font-size: 13px; }
.tick { fill: #898e97; font-size: 11px; }
.coneLatest { fill: #f5f5f7; font-size: 11px; paint-order: stroke; stroke: #000; stroke-width: 4; }
.coneObservation:focus-visible { outline: none; }
.coneObservation:focus-visible > rect { stroke: #898e97; stroke-dasharray: 2 3; }
</style>
