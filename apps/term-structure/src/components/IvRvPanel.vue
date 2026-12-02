<script setup>
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import IvRvChart from "./IvRvChart.vue";
import StyledSelectMenu from "../../../../lib/components/StyledSelectMenu.vue";
import ScreenshotActions from "../../../../lib/components/ScreenshotActions.vue";
import { copyRenderedChartToClipboard } from "../../../../lib/export-png.js";
import { buildIvRvChartRows, loadIvRvHistory } from "../../../../lib/volatility-history/iv-rv.js";

const props = defineProps({ asset: { type: String, required: true }, active: Boolean });
const ivRvChartRef = ref(null);
const ivRvSourceRows = shallowRef([]);
const ivRvLoading = ref(false);
const ivRvError = ref("");
const ivRvTenor = ref(7);
const ivRvResolution = ref(24);
const ivRvShowIndex = ref(false);
const ivRvAlignForward = ref(false);
const periodPresets = [
  { id: "all", label: "All history" },
  { id: 365, label: "Last 365 days" },
  { id: 180, label: "Last 180 days" },
  { id: 90, label: "Last 90 days" },
  { id: 30, label: "Last 30 days" },
];
const period = ref("all");
const periodOpen = ref(false);
const periodPicker = ref(null);
const periodTrigger = ref(null);
const ivRvRangeStart = ref(0);
const ivRvRangeEnd = ref(100);
const IV_RV_TENORS = [7, 14, 30].map(value => ({ value, label: `${value}D` }));
const IV_RV_RESOLUTIONS = [1, 4, 8, 24].map(value => ({ value, label: `${value}h` }));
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
  if (period.value !== "custom") {
    const start = period.value === "all" ? extent.min : Math.max(extent.min, extent.max - period.value * 86400);
    return { start, end: extent.max };
  }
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
const sliderRange = computed(() => {
  const extent = ivRvExtent.value;
  const selected = ivRvSelectedRange.value;
  if (!extent || extent.min === extent.max) return { start: 0, end: 100 };
  const percentage = ts => 100 * (ts - extent.min) / (extent.max - extent.min);
  return { start: percentage(selected.start), end: percentage(selected.end) };
});
function slidePeriod(edge, event) {
  const { start, end } = sliderRange.value;
  const value = Number(event.target.value);
  ivRvRangeStart.value = edge === "start" ? Math.min(value, end - 0.1) : start;
  ivRvRangeEnd.value = edge === "end" ? Math.max(value, start + 0.1) : end;
  period.value = "custom";
}
const ivRvRangeStyle = computed(() => ({
  "--range-start": `${sliderRange.value.start}%`,
  "--range-end": `${sliderRange.value.end}%`,
}));
const dateFormatter = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const formatRangeDate = ts => Number.isFinite(ts) ? dateFormatter.format(ts * 1000) : "—";
const periodLabel = computed(() => periodPresets.find(item => item.id === period.value)?.label ?? "Custom");
function closeOutsidePeriod(event) {
  const target = event.type === "focusout" ? event.relatedTarget : event.target;
  if (periodOpen.value && !periodPicker.value?.contains(target)) periodOpen.value = false;
}
function dismissPeriod() {
  periodOpen.value = false;
  periodTrigger.value?.focus();
}
watch(() => props.active, () => { periodOpen.value = false; });
onMounted(() => document.addEventListener("pointerdown", closeOutsidePeriod));
onBeforeUnmount(() => document.removeEventListener("pointerdown", closeOutsidePeriod));

let controller;
async function load() {
  controller?.abort();
  const request = new AbortController();
  controller = request;
  ivRvSourceRows.value = [];
  ivRvError.value = "";
  ivRvLoading.value = true;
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
    title: `${props.asset} · ${ivRvTenor.value}D IV vs ${ivRvAlignForward.value ? "forward" : "trailing"} RV`,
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
    <Teleport v-if="active" defer to="#term-view-controls">
      <StyledSelectMenu id="iv-rv-tenor" v-model="ivRvTenor" toolbar label="Tenor" :options="IV_RV_TENORS" />
      <StyledSelectMenu id="iv-rv-sampling" v-model="ivRvResolution" toolbar label="Sampling" :options="IV_RV_RESOLUTIONS" />
      <div ref="periodPicker" class="ivRvPeriod" @focusout="closeOutsidePeriod" @keydown.esc.stop.prevent="dismissPeriod">
        <button ref="periodTrigger" class="toolbarTrigger" type="button"
          :aria-expanded="periodOpen" :aria-controls="periodOpen ? 'iv-rv-period' : undefined"
          @click="periodOpen = !periodOpen">
          <span class="pillLabel">Period</span>
          <span class="pillValue">{{ periodLabel }}</span>
        </button>
        <div v-if="periodOpen" id="iv-rv-period" class="toolbarChoices periodChoices" role="region" aria-label="IV and RV history period">
          <div class="periodPresets" role="group" aria-label="Period presets">
            <button v-for="preset in periodPresets" :key="preset.id" type="button"
              class="toolbarOption" :class="{ active: period === preset.id }"
              :aria-pressed="period === preset.id" :disabled="!ivRvExtent" @click="period = preset.id">
              {{ preset.label }}
            </button>
          </div>
          <div v-if="ivRvSelectedRange" class="ivRvRangeControl">
            <div class="dateRangeSlider" :style="ivRvRangeStyle">
              <span class="dateRangeTrack" aria-hidden="true"></span>
              <span class="dateRangeSelection" aria-hidden="true"></span>
              <input v-for="edge in ['start', 'end']" :key="edge" class="dateRangeInput"
                type="range" min="0" max="100" step="0.1" :value="sliderRange[edge]"
                :aria-label="`Chart period ${edge}`" :aria-valuetext="formatRangeDate(ivRvSelectedRange[edge])"
                :disabled="ivRvExtent.min === ivRvExtent.max" @input="slidePeriod(edge, $event)" />
            </div>
            <div class="ivRvRangeDates">
              <span>{{ formatRangeDate(ivRvSelectedRange.start) }}</span>
              <span>{{ formatRangeDate(ivRvSelectedRange.end) }}</span>
            </div>
          </div>
        </div>
      </div>
      <button type="button" class="segment" :aria-pressed="ivRvShowIndex" @click="ivRvShowIndex = !ivRvShowIndex">Index</button>
      <button type="button" class="segment" :aria-pressed="ivRvAlignForward"
        title="Compare each IV point with realized volatility over the following tenor"
        @click="ivRvAlignForward = !ivRvAlignForward">Shift RV</button>
    </Teleport>
    <Teleport v-if="active" defer to="#term-view-actions">
      <button class="segment" type="button" @click="load">{{ ivRvLoading ? 'Restart load' : 'Refresh' }}</button>
      <ScreenshotActions toolbar :disabled="!ivRvChartRef || ivRvLoading || !ivRvRows.length"
        :save="() => exportIvRvPng()" :copy="copyIvRvImage" />
    </Teleport>
    <p v-if="ivRvError" role="alert">{{ ivRvError }}</p>
    <IvRvChart v-else ref="ivRvChartRef" class="historyChart" :rows="ivRvRows" :loading="ivRvLoading" :show-index="ivRvShowIndex" />
    <details v-if="ivRvRows.length" class="ivRvMethod">
      <summary>Data sources</summary>
      <p>Hourly Parquet history · opening ATM IV · {{ ivRvTenor }}D {{ ivRvAlignForward ? 'subsequent' : 'trailing' }} Parkinson RV · annualized, 365.25 days</p>
    </details>
  </section>
</template>

<style scoped>
.ivRvPanel { padding: 0 22px 12px; }
.historyChart { height: max(360px, calc(100dvh - 164px)); }
.ivRvMethod, p { color: #70767d; font-size: 12px; }
.ivRvPeriod .pillLabel { color: #898e97; }
.periodChoices {
  position: absolute;
  top: 100%;
  left: 50%;
  transform: translateX(-50%);
  z-index: 20;
  width: min(460px, calc(100% - 24px));
  padding: 14px 18px;
}
.periodPresets { display: flex; flex-wrap: wrap; gap: 4px 16px; }
.ivRvRangeControl { margin-top: 12px; }
.ivRvRangeDates { display: flex; justify-content: space-between; color: #b6bac2; font-size: 12px; }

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

.dateRangeInput:focus-visible {
  outline: 1px solid #898e97;
  outline-offset: 3px;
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


@media (max-width: 600px) { .ivRvPanel { padding-inline: 14px; } }
</style>
<style scoped src="../../../../lib/components/toolbar.css"></style>
