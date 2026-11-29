<script setup>
import { computed } from 'vue';
import { DEFAULT_SWEEP_COLOR, SWEEP_COLOR_OPTIONS, createSweepColors, formatSweepMetric } from '../lib/sweepColors.js';
const props = defineProps({ modelValue: { type: String, default: DEFAULT_SWEEP_COLOR }, rows: { type: Array, default: () => [] } });
const emit = defineEmits(['update:modelValue']);
const colors = computed(() => createSweepColors(props.rows, props.modelValue));
const stops = computed(() => Array.from({ length: 9 }, (_, i) => colors.value.scale(colors.value.lo + (colors.value.hi - colors.value.lo) * i / 8)));
</script>
<template>
  <footer class="sweepColorControls">
    <div class="colorChoices" role="group" aria-label="Color by">
      <span class="colorLabel">Color by</span>
      <button v-for="option in SWEEP_COLOR_OPTIONS" :key="option.value" type="button" :class="{ active: modelValue === option.value }" :aria-pressed="modelValue === option.value" @click="emit('update:modelValue', option.value)">{{ option.label }}</button>
    </div>
    <div class="colorLegend" :aria-label="`${colors.label}: ${formatSweepMetric(colors.lo, modelValue)} to ${formatSweepMetric(colors.hi, modelValue)}`">
      <span>{{ formatSweepMetric(colors.lo, modelValue) }}</span>
      <div class="colorScale" aria-hidden="true"><i v-for="(stop, index) in stops" :key="index" :style="{ background: stop }"></i></div>
      <span>{{ formatSweepMetric(colors.hi, modelValue) }}</span>
    </div>
  </footer>
</template>
<style scoped>
.sweepColorControls { flex: none; padding-top: 8px; }
.colorChoices, .colorLegend { display: flex; justify-content: center; align-items: center; gap: 14px; }
.colorChoices { flex-wrap: wrap; row-gap: 0; }
.colorLabel { font-size: 12px; color: #69717c; }
button { font: inherit; font-size: 13px; color: #858c97; border: 0; background: transparent; padding: 5px 3px; cursor: pointer; }
button.active, button:hover { color: #f0f1f3; }
button:focus-visible { outline: 1px solid #858c97; outline-offset: 2px; }
.colorLegend { height: 16px; margin-top: 6px; font-size: 12px; color: #858c97; }
.colorLegend > span { flex: none; width: 64px; white-space: nowrap; font-variant-numeric: tabular-nums; }
.colorLegend > span:first-child { text-align: right; }
.colorLegend > span:last-child { text-align: left; }
.colorScale { flex: none; display: flex; gap: 1px; width: min(280px, 40vw); height: 7px; }
i { flex: 1; }
</style>
