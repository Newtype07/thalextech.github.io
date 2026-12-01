<script setup>
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import IvRvChart from "./IvRvChart.vue";
import ScreenshotActions from "../../../../lib/components/ScreenshotActions.vue";
import { copyRenderedChartToClipboard } from "../../../../lib/export-png.js";
import { buildIvRvChartRows, loadIvRvHistory } from "../../../../lib/volatility-history/iv-rv.js";

const props = defineProps({ asset: { type: String, required: true } });
const ivRvChartRef = ref(null);
const ivRvSourceRows = shallowRef([]);
const ivRvLoading = ref(false);
const ivRvError = ref("");
const ivRvTenor = ref(7);
const ivRvResolution = ref(24);
const ivRvShowIndex = ref(false);
const ivRvAlignForward = ref(false);
const ivRvRangeStart = ref(0);
const ivRvRangeEnd = ref(100);
const IV_RV_TENORS = [7, 14, 30];
const IV_RV_RESOLUTIONS = [1, 4, 8, 24];
const fullIvRvRows = computed(() =>
  buildIvRvChartRows({
    rows: ivRvSourceRows.value,
    tenorDays: ivRvTenor.value,
    resolutionHours: ivRvResolution.value,
    alignForwardRv: ivRvAlignForward.value,
  }),
);
const ivRvExtent = computed(() => {
  const rows = fullIvRvRows.value;
  if (!rows.length) return null;
  return { min: rows[0].ts, max: rows.at(-1).ts };
});
const ivRvSelectedRange = computed(() => {
  const extent = ivRvExtent.value;
  if (!extent) return null;
  const span = extent.max - extent.min;
  return {
    start: extent.min + (span * ivRvRangeStart.value) / 100,
    end: extent.min + (span * ivRvRangeEnd.value) / 100,
  };
});
const ivRvRows = computed(() => {
  const range = ivRvSelectedRange.value;
  if (!range) return fullIvRvRows.value;
  return fullIvRvRows.value.filter(
    (row) => row.ts >= range.start && row.ts <= range.end,
  );
});
const ivRvRangeStartModel = computed({
  get: () => ivRvRangeStart.value,
  set: (value) => {
    ivRvRangeStart.value = Math.min(Number(value), ivRvRangeEnd.value - 0.1);
  },
});
const ivRvRangeEndModel = computed({
  get: () => ivRvRangeEnd.value,
  set: (value) => {
    ivRvRangeEnd.value = Math.max(Number(value), ivRvRangeStart.value + 0.1);
  },
});
const ivRvRangeStyle = computed(() => ({
  "--range-start": `${ivRvRangeStart.value}%`,
  "--range-end": `${ivRvRangeEnd.value}%`,
}));
const formatIvRvRangeDate = (ts) =>
  Number.isFinite(ts) ? new Date(ts * 1000).toISOString().slice(0, 10) : "—";
const ivRvRangeLabel = computed(() => {
  const range = ivRvSelectedRange.value;
  return range
    ? `${formatIvRvRangeDate(range.start)} – ${formatIvRvRangeDate(range.end)}`
    : "No range";
});

let controller;
async function load() {
  controller?.abort();
  const request = new AbortController();
  controller = request;
  ivRvSourceRows.value = [];
  ivRvLoading.value = true;
  ivRvError.value = "";
  try {
    const rows = await loadIvRvHistory({
      dataRoot: `history-cache/${props.asset.toLowerCase()}`,
      signal: request.signal,
    });
    if (!request.signal.aborted) ivRvSourceRows.value = rows;
  } catch (error) {
    if (!request.signal.aborted) ivRvError.value = error.message || String(error);
  } finally {
    if (!request.signal.aborted) ivRvLoading.value = false;
  }
}
watch(() => props.asset, load, { immediate: true });
onBeforeUnmount(() => controller?.abort());
function exportIvRvPng({ onBlob, onError } = {}) {
  const date = new Date().toISOString().slice(0, 10);
  ivRvChartRef.value.exportPng({
    filename: `${props.asset.toLowerCase()}-rv-iv-${ivRvTenor.value}d-${ivRvResolution.value}h${ivRvAlignForward.value ? "-shifted" : ""}${ivRvShowIndex.value ? "-index" : ""}-${date}.png`,
    scale: 4,
    padding: 24,
    onBlob,
    onError,
  });
}
const copyIvRvImage = () => copyRenderedChartToClipboard(exportIvRvPng);
</script>

<template>
  <section class="ivRvPanel" aria-label="IV minus RV history" :aria-busy="ivRvLoading">
    <div class="historyControls">
      <div class="ivRvRangeInline">
        <span class="ivRvRangeLabel">{{ ivRvRangeLabel }}</span>
        <div class="ivRvRangeControl">
          <div class="dateRangeSlider" :style="ivRvRangeStyle">
            <span class="dateRangeTrack" aria-hidden="true"></span>
            <span class="dateRangeSelection" aria-hidden="true"></span>
            <input
              v-model.number="ivRvRangeStartModel"
              class="dateRangeInput"
              type="range"
              min="0"
              max="100"
              step="0.1"
              aria-label="Chart period start"
            />
            <input
              v-model.number="ivRvRangeEndModel"
              class="dateRangeInput"
              type="range"
              min="0"
              max="100"
              step="0.1"
              aria-label="Chart period end"
            />
          </div>
        </div>
      </div>
      <div class="historyOptions">
        <div
          class="historyOptionGroup"
          role="group"
          aria-label="Volatility tenor"
        >
          <span class="studyControlLabel">Tenor</span>
          <button
            v-for="tenor in IV_RV_TENORS"
            :key="tenor"
            type="button"
            :class="{ active: ivRvTenor === tenor }"
            :aria-pressed="ivRvTenor === tenor"
            @click="ivRvTenor = tenor"
          >
            {{ tenor }}D
          </button>
        </div>
        <div
          class="historyOptionGroup"
          role="group"
          aria-label="Chart sampling resolution"
        >
          <span class="studyControlLabel">Sampling</span>
          <button
            v-for="resolution in IV_RV_RESOLUTIONS"
            :key="resolution"
            type="button"
            :class="{ active: ivRvResolution === resolution }"
            :aria-pressed="ivRvResolution === resolution"
            @click="ivRvResolution = resolution"
          >
            {{ resolution }}h
          </button>
        </div>
        <div
          class="historyOptionGroup"
          role="group"
          aria-label="Chart overlays"
        >
          <button
            type="button"
            :class="{ active: ivRvShowIndex }"
            :aria-pressed="ivRvShowIndex"
            @click="ivRvShowIndex = !ivRvShowIndex"
          >
            Index
          </button>
          <button
            type="button"
            :class="{ active: ivRvAlignForward }"
            :aria-pressed="ivRvAlignForward"
            title="Compare each IV point with realized volatility over the following tenor"
            @click="ivRvAlignForward = !ivRvAlignForward"
          >
            Shift RV
          </button>
        </div>
      </div>

      <button class="saveButton" type="button" @click="load">{{ ivRvLoading ? 'Restart load' : 'Refresh history' }}</button>
      <ScreenshotActions
        :disabled="!ivRvChartRef || ivRvLoading || !ivRvRows.length"
        :save="() => exportIvRvPng()"
        :copy="copyIvRvImage"
      />
    </div>
    <p v-if="ivRvError" role="alert">{{ ivRvError }}</p>
    <IvRvChart v-else ref="ivRvChartRef" class="historyChart" :rows="ivRvRows" :loading="ivRvLoading" :show-index="ivRvShowIndex" />
    <p class="historyMethod">Hourly Parquet history · opening ATM IV · {{ ivRvTenor }}D {{ ivRvAlignForward ? 'subsequent' : 'trailing' }} Parkinson RV · annualized, 365.25 days</p>
  </section>
</template>

<style scoped>
.ivRvPanel { padding: 18px 28px; }
.historyControls, .historyOptions, .historyOptionGroup { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.historyControls { gap: 16px; }
.historyOptionGroup button { background: transparent; color: #70767d; border: 0; padding: 6px; cursor: pointer; font: inherit; font-size: 12px; }
.historyOptionGroup button.active { color: #e8eaed; }
.studyControlLabel { color: #70767d; font-size: 11px; }
.historyChart { height: min(68vh, 760px); min-height: 360px; margin-top: 16px; }
.historyMethod, p { color: #70767d; font-size: 11px; }

.ivRvRangeControl {
  width: 220px;
}

.ivRvRangeInline {
  display: flex;
  align-items: center;
  gap: 10px;

}

.ivRvRangeLabel {
  color: #626870;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.dateRangeSlider {
  position: relative;
  height: 18px;
}

.dateRangeTrack,
.dateRangeSelection {
  position: absolute;
  top: 7px;
  height: 3px;
  border-radius: 999px;
  pointer-events: none;
}

.dateRangeTrack {
  left: 0;
  right: 0;
  background: rgba(245, 245, 245, 0.2);
}

.dateRangeSelection {
  left: var(--range-start);
  right: calc(100% - var(--range-end));
  background: #d8dadd;
}

.dateRangeInput {
  -webkit-appearance: none;
  appearance: none;
  position: absolute;
  inset: 0;
  width: 100%;
  height: 18px;
  margin: 0;
  background: transparent;
  pointer-events: none;
}

.dateRangeInput:focus {
  outline: none;
}
.dateRangeInput::-webkit-slider-runnable-track {
  height: 3px;
  background: transparent;
}
.dateRangeInput::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 8px;
  height: 8px;
  margin-top: -2.5px;
  border: 0;
  border-radius: 50%;
  background: #f5f5f7;
  cursor: pointer;
  pointer-events: auto;
}
.dateRangeInput::-moz-range-track {
  height: 3px;
  background: transparent;
}
.dateRangeInput::-moz-range-thumb {
  width: 8px;
  height: 8px;
  border: 0;
  border-radius: 50%;
  background: #f5f5f7;
  cursor: pointer;
  pointer-events: auto;
}


@media (max-width: 600px) { .ivRvPanel { padding: 14px; } .ivRvRangeInline { flex-wrap: wrap; } }
</style>
