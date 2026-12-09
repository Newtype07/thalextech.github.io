<script setup>
import { computed, nextTick, onBeforeUnmount, ref } from "vue";

const props = defineProps({
  modelValue: { type: [String, Number], default: "" },
  label: { type: String, required: true },
  id: { type: String, required: true },
  toolbar: { type: Boolean, default: false },
  columns: { type: Number, default: 1 },
  options: { type: Array, default: () => [] },
});

const emit = defineEmits(["update:modelValue"]);

const open = ref(false);
const rootRef = ref(null);
const triggerRef = ref(null);
const menuRef = ref(null);
const menuStyle = ref({});

const selectedIndex = computed(() =>
  props.options.findIndex(
    (option) => String(option.value) === String(props.modelValue),
  ),
);

const selectedLabel = computed(
  () => props.options[selectedIndex.value]?.label ?? String(props.modelValue),
);

const enabledOptions = computed(() => props.options.filter((option) => !option.disabled));

const updateMenuPosition = () => {
  const trigger = triggerRef.value;
  if (!trigger) return;
  const label = trigger.labels?.[0];
  const anchor = label?.contains(trigger) ? label
    : label?.parentElement?.contains(trigger) ? label.parentElement : trigger;
  const rect = anchor.getBoundingClientRect();
  const viewportPadding = 8;
  const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
  const width = Math.min(
    Math.max(rect.width, menuRef.value?.getBoundingClientRect().width ?? 0),
    viewportWidth - viewportPadding * 2,
  );
  const left = Math.min(
    Math.max(viewportPadding, rect.left),
    viewportWidth - width - viewportPadding,
  );
  menuStyle.value = {
    top: `${rect.bottom + 6}px`,
    left: `${left}px`,
    minWidth: `${Math.min(rect.width, viewportWidth - viewportPadding * 2)}px`,
    maxWidth: `${viewportWidth - viewportPadding * 2}px`,
    maxHeight: `${Math.min(260, Math.max(100, window.innerHeight - rect.bottom - 16))}px`,
  };
};

const removeOverlayListeners = () => {
  window.removeEventListener("resize", updateMenuPosition);
  window.removeEventListener("scroll", updateMenuPosition, true);
  document.removeEventListener("pointerdown", handleDocumentPointerDown);
};

const close = () => {
  open.value = false;
  removeOverlayListeners();
};

const handleDocumentPointerDown = (event) => {
  const target = event.target;
  if (!(target instanceof Node)) return;
  if (rootRef.value?.contains(target) || menuRef.value?.contains(target)) return;
  close();
};

const addOverlayListeners = () => {
  window.addEventListener("resize", updateMenuPosition);
  window.addEventListener("scroll", updateMenuPosition, true);
  document.addEventListener("pointerdown", handleDocumentPointerDown);
};

const focusOption = async (index) => {
  const count = enabledOptions.value.length;
  if (!count) return;
  if (!open.value) {
    open.value = true;
    addOverlayListeners();
  }
  await nextTick();
  updateMenuPosition();
  const buttons = menuRef.value?.querySelectorAll('[role="option"]:not(:disabled)');
  const safeIndex = Math.max(0, Math.min(count - 1, index));
  const button = buttons?.[safeIndex];
  button?.focus({ preventScroll: true });
  button?.scrollIntoView({ block: "nearest" });
};

const moveOption = (event, option) => {
  const count = enabledOptions.value.length;
  const index = enabledOptions.value.indexOf(option);
  const columns = props.columns;
  const offsets = { ArrowUp: -columns, ArrowDown: columns, ArrowLeft: -1, ArrowRight: 1 };
  const offset = offsets[event.key];
  if (!offset) return;
  const horizontal = event.key === "ArrowLeft" || event.key === "ArrowRight";
  if (horizontal && columns === 1) return;
  event.preventDefault();
  const next = index + offset;
  if (columns === 1) {
    void focusOption((next + count) % count);
  } else if (next >= 0 && next < count) {
    void focusOption(next);
  }
};

const openAtSelection = () => {
  void focusOption(enabledOptions.value.indexOf(props.options[selectedIndex.value]));
};

const selectOption = (option) => {
  emit("update:modelValue", option.value);
  close();
  triggerRef.value?.focus();
};

const handleFocusOut = (event) => {
  const nextTarget = event.relatedTarget;
  if (!(nextTarget instanceof Node)) {
    close();
    return;
  }
  if (
    !rootRef.value?.contains(nextTarget) &&
    !menuRef.value?.contains(nextTarget)
  ) {
    close();
  }
};

const handleEscape = (event) => {
  if (!open.value) return;
  event.stopPropagation();
  event.preventDefault();
  close();
  triggerRef.value?.focus();
};

onBeforeUnmount(removeOverlayListeners);
</script>

<template>
  <div
    ref="rootRef"
    class="styledSelect"
    @focusout="handleFocusOut"
    @keydown.esc="handleEscape"
  >
    <button
      :id="id"
      ref="triggerRef"
      :class="toolbar ? 'toolbarTrigger' : 'styledSelectTrigger'"
      type="button"
      aria-haspopup="listbox"
      :aria-label="toolbar && selectedLabel ? `${label}: ${selectedLabel}` : label"
      :aria-expanded="open"
      :aria-controls="open ? `${id}-menu` : undefined"
      @click="open ? close() : openAtSelection()"
      @keydown.down.prevent="openAtSelection"
      @keydown.up.prevent="openAtSelection"
    >
      <span v-if="toolbar" class="pillLabel">{{ label }}</span>
      <span :class="toolbar ? 'pillValue' : 'styledSelectValue'">{{ selectedLabel }}</span>
      <span v-if="!toolbar" class="styledSelectChevron" aria-hidden="true"></span>
    </button>

    <Teleport to="body">
      <div
        v-if="open"
        :id="`${id}-menu`"
        ref="menuRef"
        :class="[
          toolbar ? 'toolbarChoices toolbarSelectMenu' : 'styledSelectMenu',
          { selectGrid: columns > 1 },
        ]"
        :style="[menuStyle, { '--select-columns': columns }]"
        role="listbox"
        :aria-label="label"
        @focusout="handleFocusOut"
        @keydown.esc="handleEscape"
      >
        <button
          v-for="(option, index) in options"
          :key="String(option.value)"
          type="button"
          role="option"
          :disabled="option.disabled"
          :aria-selected="index === selectedIndex"
          :aria-label="option.menuLabel ? option.label : undefined"
          :class="{ active: index === selectedIndex, toolbarOption: toolbar }"
          @click="selectOption(option)"
          @keydown="moveOption($event, option)"
          @keydown.home.prevent="focusOption(0)"
          @keydown.end.prevent="focusOption(enabledOptions.length - 1)"
        >
          <span>{{ option.menuLabel ?? option.label }}</span>
          <span
            v-if="!toolbar"
            class="styledSelectCheck"
            aria-hidden="true"
          >{{ index === selectedIndex ? '✓' : '' }}</span>
        </button>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.styledSelect {
  min-width: 0;
}

.toolbarTrigger .pillLabel { color: #898e97; }

.toolbarSelectMenu {
  position: fixed;
  z-index: 1000;
  width: max-content;
  display: flex;
  flex-wrap: wrap;
  gap: 4px 18px;
  overflow: auto;
  padding: 18px clamp(14px, 3.6vw, 22px);
  font: 14px "Helvetica Neue", Helvetica, sans-serif;
}

.selectGrid {
  display: grid;
  grid-template-columns: repeat(var(--select-columns), minmax(0, 1fr));
  gap: 5px clamp(6px, 2vw, 18px);
}

.toolbarSelectMenu.selectGrid .toolbarOption {
  min-width: 0;
  padding-inline: 5px;
  white-space: normal;
  font-variant-numeric: tabular-nums;
}

@media (pointer: coarse) {
  .toolbarSelectMenu.selectGrid .toolbarOption { min-height: 44px; }
}

.styledSelectTrigger {
  min-width: 0;
  height: 22px;
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--color-text, var(--text, #e8e8ea));
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.styledSelectTrigger:focus-visible {
  outline: 1px solid rgba(255, 255, 255, 0.6);
  outline-offset: 3px;
  border-radius: 3px;
}

.styledSelectValue {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.styledSelectChevron {
  flex: none;
  width: 6px;
  height: 6px;
  margin-right: 2px;
  border-right: 1px solid currentColor;
  border-bottom: 1px solid currentColor;
  color: var(--color-text-muted, var(--muted, #a9abb6));
  transform: translateY(-2px) rotate(45deg);
}

.styledSelectMenu {
  box-sizing: border-box;
  position: fixed;
  width: max-content;
  max-width: calc(100vw - 16px);
  z-index: 1000;
  overflow-x: hidden;
  overflow-y: auto;
  padding: 4px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 6px;
  background: #14161a;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.42);
  color: #e8e8ea;
  font-family: "Helvetica Neue", Helvetica, -apple-system, sans-serif;
}

.styledSelectMenu button {
  box-sizing: border-box;
  width: 100%;
  min-height: 30px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 5px 9px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: #c9cbd1;
  font: inherit;
  font-size: 12px;
  text-align: left;
  white-space: normal;
  cursor: pointer;
}

.styledSelectMenu button > span:first-child {
  min-width: 0;
  overflow-wrap: anywhere;
}

.styledSelectMenu button:hover:not(:disabled),
.styledSelectMenu button:focus-visible {
  background: rgba(255, 255, 255, 0.07);
  color: #fff;
  outline: none;
}

.styledSelectMenu button.active {
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
}

.styledSelectMenu button:disabled {
  opacity: 0.4;
  cursor: default;
}

.styledSelectCheck {
  flex: 0 0 12px;
  color: #fff;
}
</style>

<style scoped src="./toolbar.css"></style>
