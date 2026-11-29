<script setup>
import "./sweepChart.css";
import { onMounted, ref, watch } from 'vue';
import { drawHedgeFrequencyChart } from '../lib/hedgeFrequencyChart.js';
import { useSweepTypography } from '../lib/sweepTypography.js';
import { exportTitledChart } from '../lib/exportTitledChart.js';
const props = defineProps({ colorBy: { type: String, default: "sharpe" }, rows: { type: Array, default: () => [] } });
const emit = defineEmits(['select']);
const chartRef = ref(null);
const fitTypography = useSweepTypography(chartRef);
function draw() {
  if (!chartRef.value) return;
  drawHedgeFrequencyChart(chartRef.value, props.rows, row => emit('select', row), props.colorBy);
  fitTypography();
}
onMounted(draw);
watch(() => [props.rows, props.colorBy], draw, { flush: 'post' });
function exportPng(options = {}) {
  exportTitledChart({ ...options, svgEl: chartRef.value?.querySelector('svg'), background: '#090b0e' });
}
defineExpose({ exportPng });
</script>
<template>
  <div class="frequencyLayout sweepChartLayout">
    <div ref="chartRef" class="frequencyCanvas sweepChartCanvas"></div>
  </div>
</template>
<style scoped>
.frequencyLayout { width: 100%; display: flex; flex-direction: column; }
.frequencyCanvas { --sweep-chart-width: 520px; }
.frequencyCanvas :deep(svg) { display: block; width: 100%; height: auto; }
.frequencyCanvas :deep(.hedgePetal:focus) { outline: none; }
.frequencyCanvas :deep(.hedgePetal:focus-visible .hedgeIntervalLabel) { text-decoration: underline; }
</style>
