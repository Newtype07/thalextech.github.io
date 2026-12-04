<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from "vue";

const props = defineProps({
  modelValue: { type: Number, required: true },
  automatic: { type: Boolean, default: null },
  minPoints: { type: Number, required: true },
  maxPoints: { type: Number, required: true },
  intervalSeconds: { type: Number, required: true },
  endTs: { type: Number, required: true },
  previewResolution: { type: Function, default: null },
});
const emit = defineEmits(["update:modelValue", "use-auto"]);

const DAY = 24 * 60 * 60;
const PRESET_DAYS = [2, 7, 30, 90, 180, 365, 730];
const numberFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
});

const root = ref(null);
const trigger = ref(null);
const open = ref(false);
const draftPoints = ref(null);
const points = computed(() => draftPoints.value ?? props.modelValue);
const spanSeconds = count => (count - 1) * props.intervalSeconds;
const formatSpan = (count) => {
  const hours = spanSeconds(count) / 3600;
  return hours < 48
    ? `${numberFormat.format(hours)}h`
    : `${numberFormat.format(hours / 24)}d`;
};
const formatDate = ts => dateFormat.format(new Date(ts * 1000));
const draftResolution = computed(() => draftPoints.value === null
  ? null : props.previewResolution?.(spanSeconds(draftPoints.value)));
const startDate = computed(() => formatDate(props.endTs - spanSeconds(points.value)));
const endDate = computed(() => formatDate(props.endTs));
const presets = computed(() => [
  ...PRESET_DAYS.map(days => ({
    label: days === 365 ? "1y" : days === 730 ? "2y" : `${days}d`,
    count: Math.round(days * DAY / props.intervalSeconds) + 1,
  })).filter(({ count }) => count >= props.minPoints && count < props.maxPoints),
  { label: "Max", count: props.maxPoints },
]);

const sliderOffset = computed(() => props.maxPoints - points.value);
const sliderMax = computed(() => props.maxPoints - props.minPoints);
const sliderStyle = computed(() => ({
  "--range-start": `${100 * sliderOffset.value / (props.maxPoints - 1)}%`,
  "--range-end": "100%",
  "--fixed-end-fraction": (props.minPoints - 1) / (props.maxPoints - 1),
}));

const close = () => {
  open.value = false;
  draftPoints.value = null;
};
const dismiss = () => {
  close();
  trigger.value?.focus();
};
const handleOutsidePointer = event => {
  if (open.value && !root.value?.contains(event.target)) close();
};
const handleFocusOut = event => {
  if (!root.value?.contains(event.relatedTarget)) close();
};
const commit = count => {
  draftPoints.value = null;
  emit("update:modelValue", count);
};
watch(() => [props.modelValue, props.intervalSeconds, props.maxPoints], () => {
  draftPoints.value = null;
});

onMounted(() => document.addEventListener("pointerdown", handleOutsidePointer));
onUnmounted(() => document.removeEventListener("pointerdown", handleOutsidePointer));
</script>

<template>
  <div ref="root" class="periodPicker" @focusout="handleFocusOut" @keydown.esc.stop.prevent="dismiss">
    <button
      ref="trigger"
      class="toolbarTrigger"
      type="button"
      :aria-expanded="open"
      :aria-controls="open ? 'history-period' : undefined"
      @click="open ? close() : open = true"
    >
      <span class="pillLabel">Period</span>
      <span class="pillValue">{{ automatic && draftPoints === null ? 'Auto · ' : '' }}{{ formatSpan(points) }}</span>
    </button>

    <div v-if="open" id="history-period" class="toolbarChoices periodChoices" role="region" aria-label="History period">
      <div class="periodPresets" role="group" aria-label="Period presets">
        <button
          v-if="automatic !== null"
          type="button"
          class="toolbarOption"
          :class="{ active: automatic }"
          :aria-pressed="automatic"
          @click="$emit('use-auto')"
        >Auto</button>
        <button
          v-for="{ label, count } in presets"
          :key="count"
          type="button"
          class="toolbarOption"
          :class="{ active: !automatic && count === modelValue }"
          :aria-pressed="!automatic && count === modelValue"
          @click="commit(count)"
        >{{ label }}</button>
      </div>
      <div class="lookback" :style="sliderStyle">
        <div class="periodSpan">{{ formatSpan(points) }}<template v-if="draftResolution"> · {{ draftResolution }} candles</template></div>
        <div class="periodSlider">
          <input
            type="range"
            min="0"
            :max="sliderMax"
            :value="sliderOffset"
            aria-label="History start"
            :aria-valuetext="`${startDate} UTC, ${formatSpan(points)} lookback${draftResolution ? `, ${draftResolution} candles` : ''}`"
            @input="draftPoints = maxPoints - $event.target.valueAsNumber"
            @change="commit(maxPoints - $event.target.valueAsNumber)"
          />
        </div>
        <div class="periodDates">
          <span class="periodDateStart">{{ startDate }}</span>
          <span class="periodDateEnd">{{ endDate }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.toolbarTrigger .pillLabel { color: #898e97; }
.periodChoices {
  position: absolute;
  top: calc(64px + 3px);
  right: 16px;
  width: min(460px, calc(100% - 32px));
  padding: 18px clamp(14px, 3.6vw, 22px);
}
.periodPresets { display: flex; flex-wrap: wrap; gap: 4px 18px; }
.lookback { margin-top: 14px; }
.periodSpan, .periodDates {
  color: #b6bac2;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.periodSpan { text-align: center; }
.periodDates {
  position: relative;
  height: 16px;
  margin-top: 6px;
  white-space: nowrap;
}
.periodDateStart {
  position: absolute;
  left: clamp(0px, calc(var(--range-start) - 36px), calc(100% - 167px));
}
.periodDateEnd {
  position: absolute;
  right: 0;
  color: #898e97;
}
.lookback .periodSlider input {
  width: calc(100% - (100% - var(--thumb-size)) * var(--fixed-end-fraction));
}
.periodSlider::after {
  content: "";
  position: absolute;
  top: calc(50% - 3px);
  right: calc(var(--thumb-size) / 2 - 3px);
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #898e97;
  pointer-events: none;
}
@media (pointer: coarse) {
  .periodPresets .toolbarOption { min-height: 44px; }
}
</style>

<style scoped src="./toolbar.css"></style>
<style scoped src="./periodSlider.css"></style>
