<script setup>
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import VolatilityConeChart from "./VolatilityConeChart.vue";
import StyledSelectMenu from "../../../../lib/components/StyledSelectMenu.vue";
import ScreenshotActions from "../../../../lib/components/ScreenshotActions.vue";
import { copyRenderedChartToClipboard } from "../../../../lib/export-png.js";
import { buildVolatilityCone, CONE_LOOKBACKS, CONE_TENORS, dailyConeHistory } from "../volatility-cone.js";
import { loadVolatilityConeData } from "../volatility-cone-data.js";

const props = defineProps({ asset: String, current: { type: Array, default: () => [] }, asOf: Number, active: Boolean });
const lookback = ref("1y"), data = shallowRef(null), loading = ref(false), error = ref("");
const coneTabs = [
  { value: "implied", label: "IV" },
  { value: "realized", label: "RV" },
];
const selectedView = ref("implied");
const historyAsOf = ref(Date.now() / 1000);
function onTabKey(event) {
  const other = selectedView.value === "implied" ? 1 : 0;
  const next = { ArrowLeft: other, ArrowRight: other, Home: 0, End: 1 }[event.key];
  if (next == null) return;
  event.preventDefault();
  selectedView.value = coneTabs[next].value;
  event.currentTarget.querySelectorAll('[role="tab"]')[next].focus();
}
let controller;
async function load() {
  controller?.abort();
  const request = new AbortController();
  controller = request;
  historyAsOf.value = Date.now() / 1000;
  data.value = null;
  loading.value = true;
  error.value = "";
  try {
    const result = await loadVolatilityConeData(props.asset, { signal: request.signal });
    if (!request.signal.aborted) data.value = result;
  } catch (e) {
    if (!request.signal.aborted) error.value = e.message || String(e);
  } finally {
    if (!request.signal.aborted) loading.value = false;
  }
}
watch(() => props.asset, load, { immediate: true });
onBeforeUnmount(() => controller?.abort());
const chartTenors = CONE_TENORS.filter(tenor => tenor >= 7);
const asOf = computed(() => props.asOf ?? historyAsOf.value);
const chartPoints = computed(() => buildVolatilityCone({
  data: data.value,
  current: props.current,
  asOf: asOf.value,
  lookback: lookback.value,
}).points.filter(point => chartTenors.includes(point.tenorDays)));
const dailyHistory = computed(() => dailyConeHistory({
  data: data.value, asOf: asOf.value, lookback: lookback.value, tenors: chartTenors,
}));
const chart = ref(null);
function exportCone(options) {
  const period = CONE_LOOKBACKS.find(option => option.value === lookback.value);
  const { label } = coneTabs.find(tab => tab.value === selectedView.value);
  chart.value?.exportPng({
    filename: `${props.asset.toLowerCase()}-volatility-cone-${label.toLowerCase()}-${lookback.value}.png`,
    title: `${props.asset} · ${label} volatility cone · ${period.label}`,
    ...options,
  });
}
const copyCone = () => copyRenderedChartToClipboard(exportCone);
</script>

<template>
  <section class="conePanel" aria-label="Volatility cone" :aria-busy="loading">
    <Teleport v-if="active" defer to="#term-view-controls">
      <div class="toolbarGroup" role="tablist" aria-label="Volatility cone measure" @keydown="onTabKey">
        <button v-for="tab in coneTabs" :id="`cone-tab-${tab.value}`" :key="tab.value"
          type="button" class="segment" role="tab" aria-controls="cone-chart-panel"
          :aria-selected="selectedView === tab.value" :tabindex="selectedView === tab.value ? 0 : -1"
          @click="selectedView = tab.value">{{ tab.label }}</button>
      </div>
      <StyledSelectMenu id="cone-lookback" v-model="lookback" toolbar label="Lookback" :options="CONE_LOOKBACKS" />
      <button v-if="error" class="segment" type="button" @click="load">Retry history</button>
    </Teleport>
    <Teleport v-if="active" defer to="#term-view-actions">
      <ScreenshotActions toolbar :disabled="!chart" :save="() => exportCone()" :copy="copyCone" />
    </Teleport>
    <div id="cone-chart-panel" role="tabpanel" :aria-labelledby="`cone-tab-${selectedView}`">
      <p v-if="loading" role="status">Loading Parquet volatility history…</p>
      <p v-else-if="error" role="alert">{{ error }}</p>
      <VolatilityConeChart v-else-if="data" ref="chart" :points="chartPoints"
        :snapshots="dailyHistory[selectedView]" :view="selectedView" />
    </div>
  </section>
</template>

<style scoped>
.conePanel { margin: 0 clamp(12px, 2.5vw, 36px) 16px; color: #898e97; font-size: 12px; line-height: 1.6; }
</style>
