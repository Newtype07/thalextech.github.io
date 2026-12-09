<script setup>
import { computed, getCurrentInstance, ref, watch, onBeforeUnmount } from "vue";
import { loadCalibrationProfile } from "../market-model/profiles.js";
import StyledSelectMenu from "./StyledSelectMenu.vue";
const props = defineProps({ modelValue: { type: Object, required: true }, asset: { type: String, required: true },
  forwardAvailable: { type: Boolean, default: false }, showManual: { type: Boolean, default: true },
  showForwardRatio: { type: Boolean, default: true }, showHeading: { type: Boolean, default: true },
  compact: { type: Boolean, default: false },
  manualDefaults: { type: Object, default: () => ({ volOfVol: .5, correlation: 0, jumpIntensity: 0, jumpMean: 0, jumpVol: 0 }) } });
const emit = defineEmits(["update:modelValue"]);
const loading = ref(false), message = ref(""), estimate = ref(null);
const settings = computed(() => props.modelValue);
const manual = computed(() => ({ ...props.manualDefaults, ...settings.value.manual }));
const fieldId = `market-assumptions-${getCurrentInstance().uid}`;
const shapeOptions = computed(() => [
  { value: "flat", label: "Flat RV" },
  { value: "forward", label: "Live forward curve", disabled: !props.forwardAvailable },
]);
const dynamicsOptions = [
  { value: "constant", label: "Deterministic variance" },
  { value: "stochastic", label: "Stochastic variance" },
  { value: "jumps", label: "Stochastic variance + jumps" },
];
const lookbackOptions = [30, 90, 180, 365].map(days => ({ value: days, label: `${days} days` }));
let controller;
function update(key, value) { emit("update:modelValue", { ...settings.value, [key]: value }); }
async function load() {
  controller?.abort(); controller = new AbortController(); const current = controller;
  loading.value = true; message.value = ""; estimate.value = null;
  try {
    const profile = await loadCalibrationProfile({ asset: props.asset, lookbackDays: settings.value.lookbackDays ?? 90, signal: current.signal });
    if (current.signal.aborted) return;
    estimate.value = profile;
    if (profile.status !== "ready") message.value = profile.message;
    // Estimates are applied explicitly, so a background response cannot overwrite an override.
  } catch (error) { if (!current.signal.aborted) message.value = error.message; }
  finally { if (current === controller) loading.value = false; }
}
function applyEstimate() {
  if (!estimate.value || estimate.value.status === "unavailable") return;
  emit("update:modelValue", { ...settings.value, profile: estimate.value,
    rv: estimate.value.rv, dynamics: estimate.value.status === "ready" ? settings.value.dynamics : "constant" });
}
watch([() => props.asset, () => settings.value.lookbackDays ?? 90], () => {
  if (settings.value.profile) update("profile", null);
  load();
}, { immediate: true });
onBeforeUnmount(() => controller?.abort());
const date = ts => new Date(ts * 1000).toISOString().slice(0, 10);
</script>

<template>
  <section class="market-assumptions" :class="{ 'has-heading': showHeading }" aria-label="Market assumptions">
    <h3 v-if="showHeading">Market assumptions</h3>
    <div class="market-fields">
      <div class="market-field">
        <label :for="`${fieldId}-shape`">Volatility shape</label>
        <StyledSelectMenu :id="`${fieldId}-shape`" label="Volatility shape" :model-value="settings.shape"
          :options="shapeOptions" @update:model-value="update('shape', $event)" />
      </div>
      <div class="market-field">
        <label :for="`${fieldId}-dynamics`">Path dynamics</label>
        <StyledSelectMenu :id="`${fieldId}-dynamics`" label="Path dynamics" :model-value="settings.dynamics"
          :options="dynamicsOptions" @update:model-value="update('dynamics', $event)" />
      </div>
      <label v-if="settings.shape === 'flat'">Flat RV · %<input :value="Number.isFinite(settings.rv) ? Number((settings.rv * 100).toFixed(2)) : ''" type="number" min="0" step="0.01" required
        @input="update('rv', $event.target.value === '' ? NaN : Number($event.target.value) / 100)" /></label>
      <label v-else-if="showForwardRatio">RV / forward IV<input :value="settings.rvMultiplier" type="number" min="0" step="any" required
        @input="update('rvMultiplier', $event.target.value === '' ? NaN : Number($event.target.value))" /></label>
      <div class="market-field">
        <label :for="`${fieldId}-lookback`">Historical lookback</label>
        <StyledSelectMenu :id="`${fieldId}-lookback`" label="Historical lookback" :model-value="settings.lookbackDays ?? 90"
          :options="lookbackOptions" @update:model-value="update('lookbackDays', $event)" />
      </div>
    </div>
    <p v-if="loading" role="status">Loading historical estimates…</p>
    <template v-if="compact">
      <div v-if="settings.profile" class="calibration-summary">
        <span>{{ settings.profile.lookbackDays }}-day estimates active</span>
        <button type="button" @click="update('profile', null)">Use manual dynamics</button>
      </div>
      <div v-else-if="estimate && estimate.status !== 'unavailable'" class="calibration-summary">
        <span :title="`Through ${date(estimate.asOf)} · ${(estimate.training.coverage * 100).toFixed(2)}% coverage`">
          Estimated RV {{ (estimate.rv * 100).toFixed(1) }}%
        </span>
        <button type="button" @click="applyEstimate">Use historical estimates</button>
      </div>
    </template>
    <template v-else>
      <template v-if="estimate && estimate.status !== 'unavailable'">
        <p>{{ asset }} · {{ estimate.lookbackDays }} days through {{ date(estimate.asOf) }} · {{ (estimate.training.coverage * 100).toFixed(2) }}% coverage.</p>
        <p>RV {{ (estimate.rv * 100).toFixed(1) }}%<template v-if="estimate.variance"> · Realized correlation {{ estimate.variance.rho.toFixed(2) }} ·
          Vol of vol {{ estimate.variance.sigma.toFixed(1) }} · Jumps {{ estimate.jumps.intensity.toFixed(1) }}/year</template>.</p>
        <button type="button" @click="applyEstimate">Use historical estimates</button>
      </template>
      <p v-if="settings.profile">Using {{ settings.profile.lookbackDays }}-day realized calibration through {{ date(settings.profile.asOf) }}.
        <button type="button" @click="update('profile', null)">Use manual dynamics</button></p>
      <p v-else>Manual dynamics. Historical estimates are applied only when selected.</p>
    </template>
    <div v-if="showManual && !settings.profile && settings.dynamics !== 'constant'" class="market-fields">
      <label>Vol of vol<input :value="Number.isFinite(manual.volOfVol) ? manual.volOfVol.toFixed(1) : ''" type="number" min="0" step="0.1"
        @input="update('manual', { ...manual, volOfVol: Number($event.target.value) })" /></label>
      <label>Realized correlation<input :value="manual.correlation" type="number" min="-1" max="1" step=".01"
        @input="update('manual', { ...manual, correlation: Number($event.target.value) })" /></label>
      <template v-if="settings.dynamics === 'jumps'">
        <label>Jumps / year<input :value="manual.jumpIntensity" type="number" min="0" step="any"
          @input="update('manual', { ...manual, jumpIntensity: Number($event.target.value) })" /></label>
        <label>Jump log mean<input :value="manual.jumpMean" type="number" step="any"
          @input="update('manual', { ...manual, jumpMean: Number($event.target.value) })" /></label>
        <label>Jump log std dev<input :value="manual.jumpVol" type="number" min="0" step="any"
          @input="update('manual', { ...manual, jumpVol: Number($event.target.value) })" /></label>
      </template>
    </div>
    <p v-if="message" class="market-message">{{ message }}</p>
    <p v-if="!compact && settings.dynamics === 'jumps'">Jump variance shares the RV budget with diffusion. Jump intensity is capped when it would use more than 35% of an interval's variance.</p>
    <p v-if="!compact">Correlation uses realized return and variance shocks. The volatility shape sets when variance occurs; option IV follows the app's marking assumptions.</p>
    <slot />
  </section>
</template>

<style scoped>
.market-assumptions { color: #e8eaed; font-size: 12px; }
.market-assumptions.has-heading { border-top: 1px solid #292929; padding-top: 14px; margin-top: 18px; }
h3 { font-size: 12px; font-weight: 600; margin: 0 0 12px; }
.market-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px 12px; }
.market-field, label { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
label { color: #a4a8af; font-size: 11px; }
input, .market-field :deep(.styledSelectTrigger) {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  height: 32px;
  padding: 0 8px;
  border: 1px solid transparent;
  border-bottom-color: #3a3b40;
  border-radius: 4px;
  background: #1a1b1f;
  color: #f1f2f5;
  font: inherit;
  font-size: 12px;
}
.market-field :deep(.styledSelectTrigger) { gap: 6px; text-align: left; }
input { appearance: textfield; text-align: right; font-variant-numeric: tabular-nums; }
input::-webkit-inner-spin-button, input::-webkit-outer-spin-button { appearance: none; margin: 0; }
input:hover, .market-field :deep(.styledSelectTrigger:hover) { background: #202126; }
input:focus, .market-field :deep(.styledSelectTrigger[aria-expanded="true"]) {
  border-color: #666b75;
  outline: none;
}
button {
  border: 0;
  background: transparent;
  padding: 3px 0;
  color: #d3d5da;
  font: inherit;
  text-decoration: underline;
  text-underline-offset: 3px;
  cursor: pointer;
}
button:hover { color: #fff; }
p, :slotted(p) { color: #999; line-height: 1.6; font-size: 11px; }
.market-message { color: #e6be7c; }
.calibration-summary {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 4px 12px;
  margin: 12px 0;
  color: #a4a8af;
  font-size: 11px;
}
.calibration-summary button { text-decoration: none; }
.calibration-summary button:hover { text-decoration: underline; }
</style>
