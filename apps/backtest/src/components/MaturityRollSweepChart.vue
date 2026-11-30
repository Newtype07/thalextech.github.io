<script setup>
import "./sweepChart.css";
import { DEFAULT_SWEEP_COLOR } from "../lib/sweepColors.js";
import { onMounted, ref, watch } from 'vue';
import { drawMaturityRollChart, fitMaturityRollTypography } from '../lib/maturityRollChart.js';
import { useSweepTypography } from '../lib/sweepTypography.js';
import { exportTitledChart } from '../lib/exportTitledChart.js';
const props = defineProps({ colorBy: { type: String, default: DEFAULT_SWEEP_COLOR }, rows: { type: Array, default: () => [] }, cells: { type: Array, default: () => [] } });
const emit = defineEmits(['select', 'inspect']);
const chartRef = ref(null);
let svg;
const fitTypography = useSweepTypography(chartRef, fitMaturityRollTypography);
function draw() {
  if (!chartRef.value) return;
  svg = drawMaturityRollChart(
    chartRef.value, props.rows, props.cells,
    row => emit('select', row), props.colorBy, row => emit('inspect', row),
  );
  fitTypography();
}
watch(() => [props.rows, props.cells, props.colorBy], draw, { flush: 'post' });
onMounted(draw);
function exportPng(options = {}) {
  exportTitledChart({ ...options, svgEl: svg, background: '#090b0e' });
}
defineExpose({ exportPng });
</script>
<template>
  <section class="halfRingLayout sweepChartLayout" aria-label="Maturity by roll frequency sweep"><div ref="chartRef" class="halfRingCanvas sweepChartCanvas"></div></section>
</template>
<style scoped>
.halfRingLayout { width: 100%; display: flex; justify-content: center; overflow-x: auto; }
.halfRingCanvas :deep(svg) { display: block; width: 100%; height: auto; }
.halfRingCanvas :deep(g:focus) { outline: none; }
</style>
