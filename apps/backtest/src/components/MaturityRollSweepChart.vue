<script setup>
import "./sweepChart.css";
import { onMounted, ref, watch } from 'vue';
import { drawMaturityRollChart } from '../lib/maturityRollChart.js';
import { exportTitledChart } from '../lib/exportTitledChart.js';
const props = defineProps({ colorBy: { type: String, default: "sharpe" }, rows: { type: Array, default: () => [] }, cells: { type: Array, default: () => [] } });
const emit = defineEmits(['select']);
const chartRef = ref(null);
const draw = () => { if (chartRef.value) drawMaturityRollChart(chartRef.value, props.rows, props.cells, row => emit('select', row), props.colorBy); };
watch(() => [props.rows, props.cells, props.colorBy], draw, { flush: 'post' });
onMounted(draw);
function exportPng(options = {}) {
  exportTitledChart({ ...options, svgEl: chartRef.value?.querySelector('svg'), background: '#090b0e' });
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
