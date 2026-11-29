<script setup>
import "./sweepChart.css";
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { drawHedgeBoxes } from '../lib/hedgeBoxChart.js';
import { exportTitledChart } from '../lib/exportTitledChart.js';
const props = defineProps({ colorBy: { type: String, default: "sharpe" }, rows: { type: Array, default: () => [] } });
const emit = defineEmits(['select']);
const chartRef = ref(null);
let observer;
const draw = () => { if (chartRef.value) drawHedgeBoxes(chartRef.value, props.rows, row => emit('select', row), props.colorBy); };
onMounted(() => { observer = new ResizeObserver(draw); observer.observe(chartRef.value); draw(); });
onBeforeUnmount(() => observer?.disconnect());
watch(() => [props.rows, props.colorBy], draw, { flush: 'post' });
function exportPng(options = {}) {
  exportTitledChart({ ...options, svgEl: chartRef.value?.querySelector('svg'), background: '#090b0e' });
}
defineExpose({ exportPng });
</script>
<template>
  <section class="boxLayout sweepChartLayout" aria-label="Hedge frequency box plots"><div ref="chartRef" class="boxCanvas sweepChartCanvas"></div></section>
</template>
<style scoped>
.boxLayout { width: 100%; display: flex; flex-direction: column; }
.boxCanvas :deep(svg) { display: block; width: 100%; height: auto; }
.boxCanvas :deep(g:focus) { outline: none; }
.boxCanvas :deep(g:focus-visible .boxTarget) { stroke: #ffffff55; stroke-width: 1; }
</style>
