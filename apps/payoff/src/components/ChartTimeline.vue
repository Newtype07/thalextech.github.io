<script setup>
import { computed, onBeforeUnmount, watch } from "vue";
import { PLAYBACK_SETTLE_MS } from "../playback-axis.js";

const props = defineProps({
  duration: { type: Number, default: 0 },
  disabled: Boolean,
});
const progress = defineModel({ type: Number, default: 0 });
const playing = defineModel("playing", { type: Boolean, default: false });
const PLAYBACK_MS = 3000;
let frame = null;

const timeLabel = computed(() => {
  if (progress.value === 0) return "Now";
  if (progress.value === 100) return "First expiry";
  const minutes = Math.max(1, Math.ceil(props.duration * (1 - progress.value / 100) / 60));
  const units = [[1440, "d"], [60, "h"], [1, "m"]];
  const [size, unit] = units.find(([size]) => minutes >= size);
  const amount = Math.floor(minutes / size);
  const hours = unit === "d" ? Math.floor(minutes % 1440 / 60) : 0;
  return `${amount}${unit}${hours ? ` ${hours}h` : ""} left`;
});

function pause() {
  if (frame !== null) cancelAnimationFrame(frame);
  frame = null;
  playing.value = false;
}

function togglePlayback() {
  if (playing.value) {
    pause();
    return;
  }
  const initialProgress = progress.value === 100 ? 0 : progress.value;
  progress.value = initialProgress;
  playing.value = true;
  let startTime;
  const tick = (now) => {
    startTime ??= now;
    const elapsed = now - startTime;
    progress.value = Math.min(100, initialProgress + elapsed * 100 / PLAYBACK_MS);
    if (elapsed >= PLAYBACK_MS * (1 - initialProgress / 100) + PLAYBACK_SETTLE_MS) pause();
    else frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
}

function scrub(event) {
  pause();
  progress.value = Number(event.target.value);
}

watch(() => props.disabled, (disabled) => { if (disabled) pause(); });
onBeforeUnmount(pause);
</script>

<template>
  <div class="timeline" role="group" aria-label="Chart time playback">
    <button
      type="button" class="play" :disabled="disabled"
      :aria-label="playing ? 'Pause time' : 'Play time'" :title="playing ? 'Pause time' : 'Play time'"
      @click="togglePlayback"
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path v-if="playing" d="M5 3h2v10H5zm4 0h2v10H9z" />
        <path v-else d="M5 2.5 13 8l-8 5.5z" />
      </svg>
    </button>
    <input
      type="range" min="0" max="100" :step="playing ? 'any' : 1" :value="progress" :disabled="disabled"
      :style="{ '--progress': `${progress}%` }" aria-label="Time to first expiry" :aria-valuetext="timeLabel" @input="scrub"
    />
    <output aria-hidden="true">{{ timeLabel }}</output>
  </div>
</template>

<style scoped>
.timeline {
  display: grid;
  grid-template-columns: 11ch minmax(0, 1fr) 11ch;
  align-items: center;
  gap: 12px;
  width: min(100%, 480px);
  margin-inline: auto;
  color: #b6bac2;
  font: 12px/1.3 "Helvetica Neue", Helvetica, Arial, sans-serif;
}
button { border: 0; background: transparent; color: inherit; cursor: pointer; font: inherit; padding: 5px 0; }
button:hover:not(:disabled) { color: #fff; }
button:disabled { opacity: .4; cursor: default; }
.play { display: grid; place-items: center; justify-self: end; width: 28px; height: 28px; color: #fff; }
.play svg { width: 16px; height: 16px; fill: currentColor; }
input { appearance: none; width: 100%; min-width: 0; height: 24px; margin: 0; background: transparent; cursor: pointer; }
input:disabled { opacity: .4; cursor: default; }
input::-webkit-slider-runnable-track {
  height: 2px;
  background: linear-gradient(to right, #ddd var(--progress), #515151 var(--progress));
}
input::-moz-range-track { height: 2px; background: #515151; }
input::-moz-range-progress { height: 2px; background: #ddd; }
input::-webkit-slider-thumb {
  appearance: none; box-sizing: border-box; width: 9px; height: 9px; margin-top: -3.5px;
  background: #fff; border: 0; border-radius: 50%;
}
input::-moz-range-thumb { box-sizing: border-box; width: 9px; height: 9px; background: #fff; border: 0; border-radius: 50%; }
output { white-space: nowrap; font-variant-numeric: tabular-nums; }
button:focus-visible, input:focus-visible { outline: 1px solid #aaa; outline-offset: 3px; }
</style>
