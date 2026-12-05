<script setup>
import { computed, nextTick, reactive, ref, watch } from "vue";
import {
  BACKTEST_PERIOD_PRESETS,
  formatBacktestDate,
  formatBacktestMonth,
  formatBacktestPeriod,
  parseCustomBacktestPeriod,
  resolveBacktestPeriod,
  utcDate,
} from "../../../backtest/src/lib/backtestPeriod.js";

const period = defineModel({ required: true });
const props = defineProps({
  coverage: { type: Object, default: null },
});

const open = ref(false);
const root = ref(null);
const draft = reactive({ start: "", end: "" });
const datesEl = ref(null);
const startLabelEl = ref(null);
const endLabelEl = ref(null);
const coverageLabelEl = ref(null);
const UTC_DAY_MS = 86_400_000;
const utcDay = (timestamp) => Math.floor(timestamp / UTC_DAY_MS);

const label = computed(() => {
  const selection = period.value;
  if (!selection) return "All history";
  return selection.id === "custom"
    ? formatBacktestPeriod(selection.range)
    : BACKTEST_PERIOD_PRESETS.find(({ id }) => id === selection.id)?.label ?? "All history";
});

function syncDraft() {
  const range = resolveBacktestPeriod(period.value, props.coverage);
  draft.start = range ? utcDate(range.start) : "";
  draft.end = range ? utcDate(range.end) : "";
}

watch([period, () => props.coverage], syncDraft, { immediate: true });

const slider = computed(() => {
  const coverage = props.coverage;
  if (!coverage) return null;
  const min = utcDay(+coverage.start);
  const max = utcDay(+coverage.end);
  const start = Math.max(min, Math.min(max, utcDay(Date.parse(draft.start || utcDate(coverage.start)))));
  const end = Math.max(start, Math.min(max, utcDay(Date.parse(draft.end || utcDate(coverage.end)))));
  const span = max - min || 1;
  return {
    min, max, start, end,
    style: {
      "--range-start": `${(start - min) / span * 100}%`,
      "--range-end": `${(end - min) / span * 100}%`,
    },
  };
});

const daySpan = computed(() => {
  if (!draft.start || !draft.end) return null;
  const start = Date.parse(draft.start);
  const end = Date.parse(draft.end);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  return Math.max(1, Math.round((end - start) / UTC_DAY_MS) + 1);
});

function layoutDates() {
  const container = datesEl.value;
  const startLabel = startLabelEl.value;
  const endLabel = endLabelEl.value;
  const coverageLabel = coverageLabelEl.value;
  const current = slider.value;
  if (!container || !startLabel || !endLabel || !current) return;
  const width = container.clientWidth;
  if (!width) return;
  const span = current.max - current.min || 1;
  const startX = (current.start - current.min) / span * width;
  const endX = (current.end - current.min) / span * width;
  const startWidth = startLabel.offsetWidth;
  const endWidth = endLabel.offsetWidth;
  const gap = 8;
  let startLeft = startX;
  let endLeft = endX;
  if (startLeft + startWidth / 2 + gap > endLeft - endWidth / 2) {
    if (startX <= width - endX) endLeft = startLeft + startWidth / 2 + gap + endWidth / 2;
    else startLeft = endLeft - endWidth / 2 - gap - startWidth / 2;
  }
  startLabel.style.left = `${startLeft}px`;
  endLabel.style.left = `${endLeft}px`;
  if (coverageLabel) {
    coverageLabel.style.visibility = "visible";
    const containerLeft = container.getBoundingClientRect().left;
    const coverageRight = coverageLabel.getBoundingClientRect().right - containerLeft;
    const startEdge = startLabel.getBoundingClientRect().left - containerLeft;
    coverageLabel.style.visibility = coverageRight + gap > startEdge ? "hidden" : "visible";
  }
}

watch([slider, open, datesEl], async () => {
  await nextTick();
  layoutDates();
});

watch(datesEl, (el, _prev, onCleanup) => {
  if (!el || typeof ResizeObserver === "undefined") return;
  const observer = new ResizeObserver(() => layoutDates());
  observer.observe(el);
  onCleanup(() => observer.disconnect());
});

function selectPreset(id) {
  period.value = id === "all" ? { id: "all" } : { id };
  syncDraft();
}

function slide(edge, event) {
  const value = Number(event.target.value);
  const current = slider.value;
  if (!current) return;
  const day = edge === "start" ? Math.min(value, current.end) : Math.max(value, current.start);
  event.target.value = day;
  draft.start = utcDate(new Date((edge === "start" ? day : current.start) * UTC_DAY_MS));
  draft.end = utcDate(new Date((edge === "end" ? day : current.end) * UTC_DAY_MS));
}

function commitSlider() {
  const range = parseCustomBacktestPeriod(draft.start, draft.end);
  if (range) period.value = { id: "custom", range };
}

function onFocusOut(event) {
  if (!root.value?.contains(event.relatedTarget)) open.value = false;
}
</script>

<template>
  <div ref="root" class="periodField" @focusout="onFocusOut" @keydown.esc.stop.prevent="open = false">
    <button type="button" class="toolbarTrigger" aria-controls="payoff-period-choices" :aria-expanded="open" @click="open = !open">
      <span class="pillLabel">Period</span>
      <span class="pillValue">{{ label }}</span>
    </button>
    <div v-if="open" id="payoff-period-choices" class="toolbarChoices periodChoices" role="region" aria-label="History period">
      <div class="inst-choices periodPresets" role="group" aria-label="Period presets">
        <button v-for="{ id, label: presetLabel } in BACKTEST_PERIOD_PRESETS" :key="id" type="button"
          class="inst-choice" :class="{ active: id === period?.id }" :aria-pressed="id === period?.id"
          :disabled="id !== 'all' && !coverage" @click="selectPreset(id)">
          {{ presetLabel }}
        </button>
      </div>
      <div class="periodSliderGroup">
        <div class="periodSpanRow" :style="slider?.style">
          <span v-if="daySpan" class="periodSpan">{{ daySpan }} days</span>
        </div>
        <div class="periodSlider" :style="slider?.style">
          <input v-for="edge in ['start', 'end']" :key="edge" type="range"
            :min="slider?.min ?? 0" :max="slider?.max ?? 1"
            :value="slider?.[edge] ?? (edge === 'start' ? 0 : 1)" :disabled="!slider"
            :aria-label="`History period ${edge}`" :aria-valuetext="draft[edge]"
            @input="slide(edge, $event)" @change="commitSlider" />
        </div>
        <div ref="datesEl" class="periodDates" :style="slider?.style">
          <span v-if="coverage" ref="coverageLabelEl" class="periodCoverageStart">{{ formatBacktestMonth(coverage.start) }}</span>
          <time v-if="draft.start" ref="startLabelEl" class="periodDateStart" :datetime="draft.start">{{ formatBacktestDate(Date.parse(draft.start)) }}</time>
          <time v-if="draft.end" ref="endLabelEl" class="periodDateEnd" :datetime="draft.end">{{ formatBacktestDate(Date.parse(draft.end)) }}</time>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.periodField { position: relative; justify-self: end; min-width: 0; }
.pillLabel { color: #898e97; font-size: 13px; }
.pillValue { color: #f1f2f5; font-size: 13px; }
.periodChoices {
  --toolbar-menu-gutter: 16px;
  --toolbar-menu-width: min(460px, calc(100vw - 32px));
  position: absolute;
  z-index: 30;
  top: calc(100% + 3px);
  right: 0;
  width: var(--toolbar-menu-width);
  padding: 18px 22px;
  color-scheme: dark;
}
.periodPresets { display: flex; flex-wrap: wrap; gap: 4px 18px; }
.periodSliderGroup {
  --thumb-size: 28px;
  --slider-inset: calc(var(--thumb-size) / 2);
  margin-top: 14px;
}
.periodSpanRow { position: relative; height: 16px; margin-inline: var(--slider-inset); }
.periodSpan {
  position: absolute;
  left: calc((var(--range-start, 0%) + var(--range-end, 0%)) / 2);
  transform: translateX(-50%);
  color: #b6bac2;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.periodDates {
  position: relative;
  margin-top: 6px;
  margin-inline: var(--slider-inset);
  height: 16px;
  color: #b6bac2;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.periodCoverageStart {
  position: absolute;
  left: 0;
  transform: translateX(calc(-1 * var(--slider-inset)));
  color: #6c727c;
  white-space: nowrap;
}
.periodDateStart, .periodDateEnd {
  position: absolute;
  transform: translateX(-50%);
  color: #f1f2f5;
  white-space: nowrap;
}
.periodDateStart { left: var(--range-start, 0%); }
.periodDateEnd { left: var(--range-end, 100%); }
</style>

<style scoped src="../../../../lib/components/toolbar.css"></style>
<style scoped src="../../../../lib/components/periodSlider.css"></style>
