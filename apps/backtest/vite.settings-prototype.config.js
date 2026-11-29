// Throwaway prototype: compare expanded settings, inline sections, and the toolbar.
// Run from apps/backtest: npx vite --config vite.settings-prototype.config.js
import { defineConfig, mergeConfig } from "vite";
import baseConfig from "./vite.config.js";

const variants = ["expanded", "sections", "toolbar"];
const names = ["All settings", "Collapsible sections", "Toolbar"];

export default mergeConfig(baseConfig, defineConfig({
  plugins: [{
    name: "backtest-settings-prototype",
    apply: "serve",
    enforce: "pre",
    transform(source, id) {
      if (!id.endsWith("/src/App.vue")) return;
      return source
        .replace("const openMenu = ref(null);", `const openMenu = ref(null);
const prototypeVariants = ${JSON.stringify(variants)};
const prototypeNames = ${JSON.stringify(names)};
const prototypeUrl = new URL(window.location.href);
const requestedVariant = prototypeUrl.searchParams.get("variant");
const prototypeVariant = ref(prototypeVariants.includes(requestedVariant) ? requestedVariant : "expanded");
const prototypePane = computed(() => prototypeVariant.value !== "toolbar");
const prototypeSections = ref(["instrument"]);
function prototypeSectionOpen(name) {
  if (prototypeVariant.value === "expanded") return true;
  if (prototypeVariant.value === "sections") return prototypeSections.value.includes(name);
  return openMenu.value === name;
}
function changePrototypeVariant(direction) {
  const index = prototypeVariants.indexOf(prototypeVariant.value);
  prototypeVariant.value = prototypeVariants.at((index + direction) % prototypeVariants.length);
  prototypeUrl.searchParams.set("variant", prototypeVariant.value);
  history.replaceState(null, "", prototypeUrl);
  closeToolbar();
}
function prototypeArrow(event) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (event.target.closest("input, textarea, select, [contenteditable]")) return;
  if (event.key === "ArrowLeft") changePrototypeVariant(-1);
  if (event.key === "ArrowRight") changePrototypeVariant(1);
}
onMounted(() => window.addEventListener("keydown", prototypeArrow));
onUnmounted(() => window.removeEventListener("keydown", prototypeArrow));`)
        .replace("function revealToolbar(name, event) {", `function revealToolbar(name, event) {
  if (prototypePane.value) {
    if (prototypeVariant.value === "sections" && event.type === "click") {
      prototypeSections.value = prototypeSectionOpen(name)
        ? prototypeSections.value.filter(section => section !== name)
        : [...prototypeSections.value, name];
    }
    return;
  }`)
        .replace(/(function (?:revealInstrumentFromBelow|leaveToolbar|blurToolbar|dismissToolbar)\([^)]*\) \{)/g, "$1\n  if (prototypePane.value) return;")
        .replace("<main class=\"app\" :class=\"{", "<main class=\"app\" :data-settings-prototype=\"prototypeVariant\" :class=\"{")
        .replace('<div class="configPills">', '<Teleport defer to="#prototype-settings-pane" :disabled="!prototypePane"><div class="configPills">')
        .replace('<div class="spacer"></div>', '</Teleport><div class="spacer"></div>')
        .replaceAll(/openMenu === '(instrument|entry|hedge|exit|data)'/g, "prototypeSectionOpen('$1')")
        .replaceAll('class="toolbarTrigger', ':disabled="prototypeVariant === \'expanded\'" class="toolbarTrigger')
        .replace('<span class="pillValue" :title="`${strategyLabels.chart}', '<span v-if="prototypePane" class="pillLabel">Instrument</span><span class="pillValue" :title="`${strategyLabels.chart}')
        .replace('<div class="main">', `<aside v-show="prototypePane" id="prototype-settings-pane" aria-label="Backtest settings"></aside>
    <div class="main">`)
        .replace('<CycleHoverPanel v-if=', `<nav class="prototypeSwitcher" aria-label="Prototype layouts">
      <button type="button" aria-label="Previous layout" @click="changePrototypeVariant(-1)">←</button>
      <output>{{ prototypeNames[prototypeVariants.indexOf(prototypeVariant)] }}</output>
      <button type="button" aria-label="Next layout" @click="changePrototypeVariant(1)">→</button>
    </nav>
    <CycleHoverPanel v-if=`)
        .replace("</style>", `
[data-settings-prototype]:not([data-settings-prototype="toolbar"]) {
  display: grid;
  grid-template-columns: minmax(280px, 304px) minmax(0, 1fr);
  grid-template-rows: auto minmax(0, 1fr);
}
[data-settings-prototype] > .topBar { grid-column: 1 / -1; }
[data-settings-prototype]:not([data-settings-prototype="toolbar"]) > .main {
  width: auto; height: auto; min-width: 0; padding-inline: 24px;
}
#prototype-settings-pane {
  min-width: 0; min-height: 0; overflow: auto; padding: 0 18px 40px;
  border-right: 1px solid var(--color-border);
}
#prototype-settings-pane .configPills { display: grid; gap: 0; width: 100%; }
#prototype-settings-pane .toolbarField {
  order: initial; width: auto; min-width: 0; margin: 0; padding: 5px 0;
  border-bottom: 1px solid var(--color-border-subtle);
}
#prototype-settings-pane .toolbarTrigger { justify-content: space-between; width: 100%; padding-inline: 0; }
#prototype-settings-pane .toolbarTrigger:disabled { opacity: 1; cursor: default; }
#prototype-settings-pane .toolbarTrigger::after { display: none; }
#prototype-settings-pane .pillLabel { color: var(--color-text); }
#prototype-settings-pane .pillValue { color: #a0a7b1; font-size: 12px; font-weight: 400; }
#prototype-settings-pane .toolbarChoices {
  position: static; width: 100%; max-width: none; max-height: none; padding: 4px 0 8px;
  border: 0; background: none; box-shadow: none; backdrop-filter: none; overflow: visible;
}
#prototype-settings-pane .inst-field { grid-template-columns: minmax(0, 1fr); }
#prototype-settings-pane .inst-choices { gap: 2px 12px; }
#prototype-settings-pane .inst-choices.hourChoices { grid-template-columns: repeat(6, max-content); gap: 2px 8px; }
[data-settings-prototype="sections"] .toolbarTrigger .pillLabel::after { content: " +"; color: #a0a7b1; }
[data-settings-prototype="sections"] .toolbarTrigger[aria-expanded="true"] .pillLabel::after { content: " −"; }
.prototypeSwitcher {
  position: fixed; z-index: 50; bottom: 12px; left: 50%; transform: translateX(-50%);
  display: flex; align-items: center; gap: 14px; padding: 4px 6px;
  border-radius: 18px; background: #f1f2f5; color: #090b0e; font-size: 12px;
}
.prototypeSwitcher button {
  border: 0; border-radius: 12px; background: #e0e2e7; color: inherit;
  padding: 4px 8px; cursor: pointer; font: inherit;
}
@media (max-width: 760px) {
  [data-settings-prototype]:not([data-settings-prototype="toolbar"]) {
    height: auto; grid-template-columns: minmax(0, 1fr); grid-template-rows: auto auto auto;
  }
  #prototype-settings-pane { max-height: 48dvh; border-right: 0; border-bottom: 1px solid var(--color-border); }
  [data-settings-prototype]:not([data-settings-prototype="toolbar"]) > .main { padding: 14px 16px 44px; }
}
</style>`);
    },
  }],
}));
