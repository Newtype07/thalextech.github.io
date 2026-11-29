<script setup>
import "./sweepChart.css";
import { onMounted, ref, watch } from 'vue';
import { drawHedgeFrequencyChart } from '../lib/hedgeFrequencyChart.js';
import { exportTitledChart } from '../lib/exportTitledChart.js';
const props = defineProps({ colorBy: { type: String, default: "sharpe" }, rows: { type: Array, default: () => [] } });
const emit = defineEmits(['select']);
const chartRef = ref(null);
const draw = () => { if (chartRef.value) drawHedgeFrequencyChart(chartRef.value, props.rows, row => emit('select', row), props.colorBy); };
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
.frequencyCanvas :deep(svg) { display: block; width: 100%; height: auto; }
.frequencyCanvas :deep(.hedgeRing:focus) { outline: none; }
.frequencyCanvas :deep(.hedgeRing:focus-visible .hedgeRingLabel) { text-decoration: underline; }
@media (max-width: 600px) {
  .frequencyCanvas :deep(.hedgeChartKey) { font-size: 22px; }
}
</style>
