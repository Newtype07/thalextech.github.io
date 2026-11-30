<script setup>
import { computed, onMounted, onUnmounted, ref } from "vue";
import { curveStepAfter, line, scaleLinear, scaleUtc } from "d3";
import { formatPnlUsd } from "../lib/formatPnlUsd.js";
import { pnlTimeTicks } from "../lib/pnlTimeTicks.js";

const props = defineProps({
  rows: { type: Array, required: true },
  inspectedKey: { type: String, default: null },
  daily: { type: Boolean, default: false },
});

const host = ref(null);
const size = ref({ width: 0, height: 0 });
let observer;
onMounted(() => {
  observer = new ResizeObserver(([entry]) => {
    const { width, height } = entry.contentRect;
    size.value = { width, height };
  });
  observer.observe(host.value);
});
onUnmounted(() => observer?.disconnect());

// Derive the series and shared domains when sweep results arrive.
const series = computed(() => {
  const byKey = new Map();
  let start = Infinity, end = -Infinity, low = 0, high = 0;
  for (const row of props.rows) {
    const daily = props.daily ? (row.dailyRunTimeline || []).filter(point =>
      Number.isFinite(point.ts) && Number.isFinite(point.cumulativePnlUsd)) : [];
    let points;
    if (daily.length) {
      points = daily.map(point => ({ time: point.ts * 1000, pnl: point.cumulativePnlUsd }));
    } else {
      const cycles = row.weeklyReturns
        .filter(cycle => Number.isFinite(cycle.entryTs) && Number.isFinite(cycle.exitTs))
        .sort((a, b) => a.exitTs - b.exitTs);
      if (!cycles.length) continue;
      const first = Math.min(...cycles.map(cycle => cycle.entryTs)) * 1000;
      let pnl = 0;
      points = [{ time: first, pnl: 0 }];
      for (const cycle of cycles) {
        pnl += cycle.pnl;
        points.push({ time: cycle.exitTs * 1000, pnl });
      }
    }
    if (!points.length) continue;
    for (const point of points) {
      low = Math.min(low, point.pnl);
      high = Math.max(high, point.pnl);
    }
    start = Math.min(start, points[0].time);
    end = Math.max(end, points.at(-1).time);
    byKey.set(row.key, points);
  }
  return { byKey, start, end, low, high };
});

const plot = computed(() => {
  const { width, height } = size.value;
  const { byKey, start, end, low, high } = series.value;
  if (!byKey.size || width <= 100 || height <= 60) return null;
  const right = width - 66;
  const span = high - low || 1;
  const x = scaleUtc().domain([start, Math.max(end, start + 1000)]).range([12, right]);
  const y = scaleLinear().domain([low - span * .06, high + span * .06]).range([height - 28, 10]);
  const path = line().x(point => x(point.time)).y(point => y(point.pnl)).curve(curveStepAfter);
  // Cache the SVG geometry for the current results and size. Hover just looks
  // up the bright path, leaving the background and scales alone.
  const paths = new Map(Array.from(byKey, ([key, points]) => [key, path(points)]));
  return {
    right,
    x,
    y,
    paths,
    ghostPath: Array.from(paths.values()).join(""),
    ticks: pnlTimeTicks(x, Math.max(2, Math.floor((right - 12) / 115))),
  };
});
const points = computed(() => series.value.byKey.get(props.inspectedKey));
const last = computed(() => points.value?.at(-1));
</script>

<template>
  <div ref="host" class="sweepPnlCurve">
    <svg
      v-if="plot"
      :viewBox="`0 0 ${size.width} ${size.height}`"
      role="img"
      aria-label="Cumulative P&L of the inspected sweep result"
    >
      <line x1="12" :x2="plot.right" :y1="plot.y(0)" :y2="plot.y(0)" stroke="#34373d" />
      <path :d="plot.ghostPath" fill="none" stroke="#a3a9b3" stroke-opacity=".22" aria-hidden="true" />
      <template v-if="last">
        <path :d="plot.paths.get(inspectedKey)" fill="none" stroke="#f0f1f3" stroke-width="1.6" />
        <circle :cx="plot.x(last.time)" :cy="plot.y(last.pnl)" r="2.5" fill="#f0f1f3" />
        <text :x="plot.x(last.time) + 8" :y="plot.y(last.pnl) + 4" fill="#f0f1f3">
          {{ formatPnlUsd(last.pnl, { compact: true }) }}
        </text>
      </template>
      <text v-for="{ time, label } in plot.ticks" :key="+time"
        :x="plot.x(time)" :y="size.height - 8" text-anchor="middle" fill="#898e97">
        {{ label }}
      </text>
    </svg>
  </div>
</template>

<style scoped>
.sweepPnlCurve { position: relative; }
svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  font: 12px "Helvetica Neue", Helvetica, Arial, sans-serif;
  font-variant-numeric: tabular-nums;
}
</style>
