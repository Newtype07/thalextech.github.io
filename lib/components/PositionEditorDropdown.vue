<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";

defineProps<{ summary: string }>();
const editor = ref<HTMLDetailsElement | null>(null);

function closeOnOutsideClick(event: PointerEvent) {
  const panel = editor.value;
  const target = event.target;
  if (panel?.open && target instanceof Element
    && !panel.contains(target) && !target.closest(".styledSelectMenu")) {
    panel.open = false;
  }
}

function closeOnEscape(event: KeyboardEvent) {
  const panel = editor.value;
  if (!panel?.open) return;
  event.preventDefault();
  panel.open = false;
  panel.querySelector("summary")?.focus();
}

onMounted(() => document.addEventListener("pointerdown", closeOnOutsideClick));
onUnmounted(() => document.removeEventListener("pointerdown", closeOnOutsideClick));
</script>

<template>
  <details ref="editor" class="instrument-dropdown" @keydown.esc="closeOnEscape">
    <summary :title="summary">
      <span>{{ summary }}</span>
    </summary>
    <section class="instrument-editor" aria-label="Edit position">
      <slot />
    </section>
  </details>
</template>

<style scoped>
.instrument-dropdown {
  flex: 1;
  min-width: 0;
}

.instrument-dropdown > summary {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 9px;
  min-height: 34px;
  padding-inline: 5px;
  color: #e8eaed;
  cursor: pointer;
  list-style: none;
}

.instrument-dropdown > summary::-webkit-details-marker {
  display: none;
}

.instrument-dropdown > summary > span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 500;
}

.instrument-dropdown > summary::after {
  content: "";
  flex: none;
  width: 5px;
  height: 5px;
  border-right: 1px solid #898e97;
  border-bottom: 1px solid #898e97;
  transform: translateY(-2px) rotate(45deg);
}

.instrument-dropdown[open] > summary::after {
  transform: translateY(2px) rotate(225deg);
}

.instrument-dropdown > summary:focus-visible {
  outline: 1px solid #898e97;
  outline-offset: 3px;
}

.instrument-editor {
  position: absolute;
  top: calc(100% + 6px);
  inset-inline: max(16px, calc((100% - 1180px) / 2));
  z-index: 1;
  padding: 0 12px;
  max-height: min(460px, 62dvh);
  overflow: auto;
  border: 1px solid var(--color-border-strong, #353539);
  border-radius: 6px;
  background: #131316;
  box-shadow: 0 8px 24px rgb(0 0 0 / 48%);
}

</style>
