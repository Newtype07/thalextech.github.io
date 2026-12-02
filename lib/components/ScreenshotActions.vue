<script setup>
import { onUnmounted, reactive } from "vue";

const props = defineProps({
  disabled: Boolean,
  toolbar: Boolean,
  save: { type: Function, required: true },
  copy: { type: Function, required: true },
});

const copyState = reactive({ busy: false, copied: false, error: "" });
let copyFeedbackTimer;
let unmounted = false;

async function copyImage() {
  if (props.disabled || copyState.busy) return;
  clearTimeout(copyFeedbackTimer);
  copyState.busy = true;
  copyState.copied = false;
  copyState.error = "";

  try {
    await props.copy();
    if (unmounted) return;
    copyState.copied = true;
    copyFeedbackTimer = setTimeout(() => { copyState.copied = false; }, 3000);
  } catch (error) {
    copyState.error = error?.name === "NotAllowedError"
      ? "Clipboard access was blocked. Allow clipboard access or use Save PNG."
      : error?.message || "Could not copy the image. Use Save PNG instead.";
  } finally {
    copyState.busy = false;
  }
}

onUnmounted(() => {
  unmounted = true;
  clearTimeout(copyFeedbackTimer);
});
</script>

<template>
  <div class="screenshotActions" :class="{ 'screenshotActions--toolbar': toolbar }">
    <div class="buttons">
      <slot />
      <button type="button" class="iconButton" :disabled="disabled" @click="save" aria-label="Save PNG" title="Save PNG">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h3l2-3h8l2 3h3a2 2 0 0 1 2 2z" /><circle cx="12" cy="13" r="4" /></svg>
      </button>
      <button type="button" class="iconButton" :class="{ copySuccess: copyState.copied }" :disabled="copyState.busy || disabled" :aria-busy="copyState.busy" @click="copyImage" :aria-label="copyState.busy ? 'Copying image' : copyState.copied ? 'Image copied' : 'Copy image to clipboard'" :title="copyState.busy ? 'Copying image…' : copyState.copied ? 'Image copied' : 'Copy image to clipboard'">
        <svg v-if="copyState.copied" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12l4 4L19 6" /></svg>
        <svg v-else viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="13" rx="2" /><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h3" /></svg>
      </button>
    </div>
    <p v-if="copyState.error" class="copyFeedbackError" role="alert">{{ copyState.error }}</p>
  </div>
</template>

<style scoped>
.screenshotActions { min-width: 0; }
.buttons { display: flex; align-items: center; justify-content: flex-end; gap: 6px; }
.copyFeedbackError { margin: 0; color: #ff8282; font-size: 12px; text-align: right; }
.iconButton:disabled { opacity: 0.5; cursor: default; }
.iconButton {
  width: 36px;
  height: 36px;
  padding: 0;
  border: none;
  background: rgba(255, 255, 255, 0.05);
  color: rgba(226, 232, 240, 0.75);
  border-radius: 999px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.iconButton:hover:not(:disabled) { color: #fff; background: rgba(255, 255, 255, 0.09); }
.iconButton.copySuccess { color: #00bf8c; }
.iconButton svg { width: 17px; height: 17px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
.screenshotActions--toolbar .iconButton { width: 30px; height: 34px; border-radius: 6px; background: transparent; color: #70767d; }
.screenshotActions--toolbar .iconButton:hover:not(:disabled) { background: #ffffff08; color: #f0f1f3; }
.screenshotActions--toolbar .copySuccess { color: #3aaa7a; }
</style>
