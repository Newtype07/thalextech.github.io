<script setup>
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import VolatilityConeChart from "./VolatilityConeChart.vue";
import StyledSelectMenu from "../../../../lib/components/StyledSelectMenu.vue";
import { buildVolatilityCone, CONE_LOOKBACKS } from "../volatility-cone.js";
import { loadVolatilityConeData } from "../volatility-cone-data.js";

const props = defineProps({ asset: String, current: { type: Array, default: () => [] }, asOf: Number, active: Boolean });
const lookback = ref("1y"), data = shallowRef(null), loading = ref(false), error = ref("");
const historyAsOf = ref(Date.now() / 1000);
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
const cone = computed(() => buildVolatilityCone({ data: data.value, current: props.current, asOf: props.asOf ?? historyAsOf.value, lookback: lookback.value }));
</script>

<template>
  <section class="conePanel" aria-label="Volatility cone" :aria-busy="loading">
    <Teleport v-if="active" defer to="#term-view-controls">
      <StyledSelectMenu id="cone-lookback" v-model="lookback" toolbar label="Lookback" :options="CONE_LOOKBACKS" />
      <button v-if="error" class="segment" type="button" @click="load">Retry history</button>
    </Teleport>
    <p v-if="loading" role="status">Loading Parquet volatility history…</p>
    <p v-else-if="error" role="alert">{{ error }}</p>
    <VolatilityConeChart v-else-if="data" :points="cone.points" />
  </section>
</template>

<style scoped>
.conePanel { margin: 0 clamp(12px, 2.5vw, 36px) 16px; color: #898e97; font-size: 12px; line-height: 1.6; }
</style>
