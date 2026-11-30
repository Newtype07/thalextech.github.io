<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { bootstrapCycleSample, bootstrapDailySample } from '../lib/bootstrap.js';
import { drawBootstrapChart } from '../lib/bootstrapChart.js';
import { exportTitledChart } from '../lib/exportTitledChart.js';

const props = defineProps({
  cycles: { type: Array, default: () => [] },
  cyclesPerYear: Number,
  updating: Boolean,
  daily: { type: Boolean, default: false },
  dailyRows: { type: Array, default: () => [] },
  notionalUsd: Number,
  blockSize: { type: Number, default: 1 },
});
const emit = defineEmits(['busy']);
const view = ref('paths');
const method = defineModel('method', { type: String, default: 'resample' });
const seed = ref(42);
const simulation = ref(null);
const running = ref(false);
const error = ref('');
const chartRef = ref(null);
const sample = computed(() => props.daily
  ? bootstrapDailySample(props.dailyRows, props.notionalUsd)
  : bootstrapCycleSample(props.cycles));
const annualizationPeriods = computed(() => props.daily ? 365 : props.cyclesPerYear);
const effectiveBlockSize = computed(() => Math.max(1, Math.min(props.blockSize, Math.max(1, sample.value.values.length))));
const effectiveMethod = computed(() => view.value === 'timing' ? 'shuffle' : method.value);
const views = [{ value: 'paths', label: 'PnL paths' }, { value: 'timing', label: 'Timing of edge' }];
const methods = [{ value: 'shuffle', label: 'Shuffle order' }, { value: 'resample', label: 'Bootstrap with replacement' }];
let worker;
let resizeObserver;
const draw = () => {
  if (chartRef.value) drawBootstrapChart(chartRef.value, simulation.value, view.value);
};
onMounted(() => {
  resizeObserver = new ResizeObserver(draw);
  resizeObserver.observe(chartRef.value);
});
function setBusy(value) { running.value = value; emit('busy', value); }
function simulate() {
  worker?.terminate();
  worker = null;
  simulation.value = null;
  chartRef.value?.replaceChildren();
  error.value = '';
  setBusy(false);
  const { values, cycleReturns } = sample.value;
  if (props.updating || values.length < 4) return;
  setBusy(true);
  try {
    const current = new Worker(new URL('../lib/bootstrap.worker.js', import.meta.url), { type: 'module' });
    worker = current;
    current.onmessage = ({ data }) => {
      if (worker !== current) return;
      current.terminate();
      worker = null;
      simulation.value = data.result ?? null;
      error.value = data.error ?? '';
      setBusy(false);
    };
    current.onerror = () => {
      if (worker !== current) return;
      current.terminate(); worker = null;
      error.value = 'Could not run the simulation. Try a new sample.';
      setBusy(false);
    };
    current.postMessage({
      values,
      options: { method: effectiveMethod.value, count: 10000, seed: seed.value, cycleReturns, cyclesPerYear: annualizationPeriods.value, blockSize: effectiveBlockSize.value },
    });
  } catch (cause) { error.value = cause.message; setBusy(false); }
}
watch([sample, effectiveMethod, seed, annualizationPeriods, effectiveBlockSize, () => props.updating], simulate, { immediate: true });
watch([simulation, view], async () => {
  await nextTick();
  draw();
}, { flush: 'post' });
onBeforeUnmount(() => { worker?.terminate(); resizeObserver?.disconnect(); emit('busy', false); });
function exportPng(options = {}) {
  if (running.value || props.updating || !simulation.value) return options.onError?.(new Error('Wait for the simulation to finish.'));
  exportTitledChart({ ...options, svgEl: chartRef.value?.querySelector('svg'), background: '#090b0e', subtitle: `${views.find(item => item.value === view.value).label}` });
}
defineExpose({ exportPng });
</script>

<template>
  <section class="bootstrapLayout" aria-label="Bootstrap analysis" :aria-busy="running || updating">
    <div class="toolbar">
    <div class="choices" role="group" aria-label="Bootstrap view">
      <button v-for="item in views" :key="item.value" type="button" :class="{ active: view === item.value }" :aria-pressed="view === item.value" @click="view = item.value">{{ item.label }}</button>
    </div>
    <div v-if="view !== 'timing'" class="choices secondary" role="group" aria-label="Simulation model">
      <template v-if="view !== 'timing'">
        <button v-for="item in methods" :key="item.value" type="button" :class="{ active: method === item.value }" :aria-pressed="method === item.value" @click="method = item.value">{{ item.label }}</button>
      </template>
    </div>
    </div>
    <p v-if="updating || running" class="status" role="status">{{ updating ? 'Updating strategy returns…' : 'Simulating 10,000 paths…' }}</p>
    <p v-else-if="error" class="status" role="alert">{{ error }}</p>
    <p v-else-if="sample.values.length < 4" class="status">At least four completed cycles are needed.</p>
    <div ref="chartRef" class="canvas"></div>

  </section>
</template>

<style scoped>
.bootstrapLayout { width: 100%; display: flex; flex: 1; flex-direction: column; min-height: 0; }
.toolbar { display: flex; flex: none; flex-wrap: wrap; align-items: center; justify-content: center; gap: 8px 32px; margin-bottom: 12px; }
.choices { display: flex; flex: none; justify-content: center; flex-wrap: wrap; gap: 18px; padding: 4px 0; }
.choices button { font: inherit; font-size: 12px; border: 0; background: transparent; color: #858c97; padding: 7px 4px; cursor: pointer; }
.choices button.active, .choices button:hover { color: #f1f2f5; }
.choices button:focus-visible { outline: 1px solid #858c97; outline-offset: 2px; }
.secondary { gap: 14px; }
.secondary button, .secondary span { font-size: 11px; }
.secondary span { color: #858c97; padding: 7px 4px; }
.canvas { width: 100%; overflow-x: auto; }
.canvas :deep(svg) { display: block; width: 100%; min-width: 700px; height: auto; }
.canvas :deep(.bootstrapResample) { min-width: 0; }
@media (min-width: 961px) {
  .canvas { flex: 1; height: 0; min-height: 0; overflow: hidden; }
  .canvas :deep(svg) { width: 100%; height: 100%; min-width: 0; }
}
.status { color: #989da7; text-align: center; margin: 80px 0; font-size: 13px; }
.assumptions { color: #707782; font-size: 11px; line-height: 1.6; text-align: center; margin: 12px auto 0; max-width: 950px; }
</style>
