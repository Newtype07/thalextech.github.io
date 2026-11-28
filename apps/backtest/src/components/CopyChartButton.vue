<script setup>
import { onBeforeUnmount, ref } from "vue";
import { copyRenderedChartToClipboard } from "../../../../lib/export-png.js";

const props = defineProps({
  renderPng: { type: Function, required: true },
  disabled: Boolean,
  title: { type: String, default: "Copy chart image to clipboard" },
  text: { type: String, default: "" },
});
const emit = defineEmits(["error"]);
const copied = ref(false);
const busy = ref(false);
const error = ref("");
let resetTimer;
let disposed = false;
async function copy() {
  if (props.disabled || busy.value) return;
  clearTimeout(resetTimer);
  copied.value = false;
  error.value = "";
  busy.value = true;
  try {
    await copyRenderedChartToClipboard(props.renderPng);
    if (disposed) return;
    copied.value = true;
    resetTimer = setTimeout(() => { copied.value = false; }, 1200);
  } catch (cause) {
    if (disposed) return;
    error.value = cause?.message || "Could not copy image. Use Download PNG instead.";
    emit("error", cause);
  } finally {
    busy.value = false;
  }
}
onBeforeUnmount(() => { disposed = true; clearTimeout(resetTimer); });
</script>

<template>
  <button type="button" :disabled="disabled || busy" :aria-busy="busy"
    :title="copied ? 'Copied to clipboard' : error || title"
    :aria-label="copied ? 'Copied to clipboard' : error || title" @click="copy">
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path v-if="copied" d="m5 12 4 4L19 6" />
      <template v-else>
        <path d="M14.5 4l1.4 2H20a2 2 0 012 2v10a2 2 0 01-2 2H4a2 2 0 01-2-2V8a2 2 0 012-2h4.1l1.4-2h5z" />
        <circle cx="12" cy="13" r="4" />
      </template>
    </svg>
    <span v-if="text">{{ text }}</span>
    <span class="copyStatus" role="status" aria-live="polite">{{ copied ? 'Image copied to clipboard' : error }}</span>
  </button>
</template>

<style scoped>
.copyStatus { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
</style>
