<script setup>
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, shallowRef, watch } from "vue";
import CycleHoverPanel from "./components/CycleHoverPanel.vue";
import { computeZeroMtmContours } from "./lib/zeroMtmContours.js";
import { blackScholesPrice } from "./lib/optionPricing.js";
import GreekPnlChart from "./components/GreekPnlChart.vue";
import BootstrapChart from "./components/BootstrapChart.vue";
import SweepResultsChart from "./components/SweepResultsChart.vue";
import MaturityRollSweepChart from "./components/MaturityRollSweepChart.vue";
import { maturityRollSweepConfigs } from "./lib/maturityRollSweep.js";
import HedgeSweepChart from "./components/HedgeSweepChart.vue";
import { createSweepResultBuffer } from "./lib/sweepResultBuffer.js";
import { DEFAULT_SWEEP_COLOR } from "./lib/sweepColors.js";
import SweepColorControls from "./components/SweepColorControls.vue";
import { exportViewportToPng } from "./lib/exportViewport.js";
import { hedgeFrequencyHourSweepConfigs, HEDGE_FREQUENCY_HOUR_GRID } from "./lib/hedgeFrequencyHourSweep.js";
import EntryHourSweepChart from "./components/EntryHourSweepChart.vue";
import SweepPnlCurve from "./components/SweepPnlCurve.vue";
import HourSweepGridChart from "./components/HourSweepGridChart.vue";
import StrikeDeltaSweepChart from "./components/StrikeDeltaSweepChart.vue";
import { weekdayHourSweepConfigs } from "./lib/weekdayHourSweep.js";
import RunHeadlineMetrics from "./components/RunHeadlineMetrics.vue";
import CopyChartButton from "./components/CopyChartButton.vue";
import { equityDrawdown } from "./lib/equityDrawdown.js";
import WeeklyBacktestChart from "./components/WeeklyBacktestChart.vue";
import {
  hasWorkerDataset,
  runAttributionInWorker,
  runSingleInWorker,
  runSweepInWorker,
} from "./lib/backtestWorkerClient.js";
import { loadThalexHistory, loadThalexHistoryCoverage } from "./lib/thalexParquet.js";
import {
  BACKTEST_PERIOD_PRESETS,
  formatBacktestDate,
  formatBacktestMonth,
  formatBacktestPeriod,
  parseCustomBacktestPeriod,
  resolveBacktestPeriod,
  utcDate,
} from "./lib/backtestPeriod.js";
import { isUnderlyingHoldingStructure } from "./lib/underlyingHolding.js";
import { enrichAttributionCycles } from "./lib/attributionChart.js";
import { formatPnlUsd } from "./lib/formatPnlUsd.js";
import { getUnderlying, UNDERLYING_OPTIONS } from "./lib/underlyings.js";
import { buildDailyPnlRows } from "./lib/dailyPnl.js";
import {
  DEFAULT_BACKTEST_CONFIG,
  buildCycleDetail,
  computeMaxDrawdown,
  normalizeBacktestConfig,
  prepareCycleDetailData,
  requiredQuoteDteDays,
} from "./lib/weeklyStraddleBacktest.js";

import { hoursForConfig } from "./lib/backtestContract.js";
import { MATURITY_OPTIONS, CALENDAR_MATURITY_OPTIONS, maturityConfigOverrides } from "./lib/backtestMaturities.js";

const DEFAULT_MATURITY_DAYS = 7;
const DATA_RANGE_START = new Date(0);
const DATA_RANGE_END = new Date();
const DEFAULT_PERIOD = { start: DEFAULT_BACKTEST_CONFIG.start, end: DATA_RANGE_END };
const ALL_HISTORY = { id: "all" };
const DAILY_PNL_CYCLE_THRESHOLD = 24;
const underlying = ref("BTC");
const currentUnderlying = computed(() => getUnderlying(underlying.value));

const STRUCTURE_GROUPS = [
  { label: "Volatility", options: [
    { value: "straddle", label: "Straddle" },
    { value: "strangle", label: "Strangle" },
    { value: "butterfly", label: "Butterfly" },
    { value: "condor", label: "Condor" },
    { value: "calendar_spread", label: "Calendar spread" },
  ] },
  { label: "Directional", options: [
    { value: "call", label: "Call" },
    { value: "put", label: "Put" },
    { value: "call_spread", label: "Call spread" },
    { value: "put_spread", label: "Put spread" },
    { value: "risk_reversal", label: "Risk reversal" },
  ] },
  { label: "With underlying", options: [
    { value: "covered_call", label: "Covered call" },
    { value: "collar", label: "Collar" },
  ] },
];
const STRUCTURE_OPTIONS = STRUCTURE_GROUPS.flatMap(group => group.options);

const DELTA_OPTIONS = [
  { value: 0.05, label: "5D" },
  { value: 0.1, label: "10D" },
  { value: 0.15, label: "15D" },
  { value: 0.25, label: "25D" },
  { value: 0.35, label: "35D" },
  { value: 0.45, label: "45D" },
];
const DEFAULT_DELTA_OPTION = DELTA_OPTIONS.find(
  (option) => option.value === 0.25,
);

const WEEKDAY_OPTIONS = [
  { value: 1, label: "Monday" },
  { value: 2, label: "Tuesday" },
  { value: 3, label: "Wednesday" },
  { value: 4, label: "Thursday" },
  { value: 5, label: "Friday" },
  { value: 6, label: "Saturday" },
  { value: 0, label: "Sunday" },
];
const ENTRY_WEEKDAY_EVERY_DAY = -1;
const ENTRY_WEEKDAY_OPTIONS = [
  { value: ENTRY_WEEKDAY_EVERY_DAY, label: "Every day" },
  ...WEEKDAY_OPTIONS,
];

const HOUR_OPTIONS = Array.from({ length: 24 }, (_, hour) => ({
  value: hour,
  label: `${String(hour).padStart(2, "0")}:00`,
}));
const SERIAL_ANCHOR_WEEKDAY_OPTIONS = [
  { value: -1, label: "All" },
  ...WEEKDAY_OPTIONS,
];

const HEDGE_TOLERANCE_OPTIONS = [0.01, ...Array.from({ length: 10 }, (_, index) => (index + 1) / 20)];

const ui = reactive({
  structure: "straddle",
  maturityDays: DEFAULT_MATURITY_DAYS,
  targetDelta: 0.25,
  wingDelta: 0.1,
  entryWeekday: 5,
  entryHourUtc: 8,
  hedgeEnabled: true,
  hedgeIntervalHours: 24,
  hedgeMode: "time",
  hedgeDeltaTolerance: 0.05,
  hedgeDeltaThreshold: 0.05,
  hedgeThresholdPeriodHours: 24,
  hedgeThresholdTiming: "scheduled",
  exitMode: "after_days",
  exitHoldDays: 7,
  exitWeekday: 0,
  exitHourUtc: 20,
  longOption: false,
  investmentMode: "notional",
});

// Applying a sweep result also carries its expiry search window, so the
// resulting single run reproduces that cell. Manual entry/maturity changes
// return to the normal maturity settings.
const appliedSweepExpiry = ref(null);
const entryExpiryOverrides = computed(() => {
  const selected = appliedSweepExpiry.value;
  return selected && selected.maturityDays === ui.maturityDays
    && selected.entryWeekday === Number(ui.entryWeekday)
    && selected.entryHourUtc === Number(ui.entryHourUtc) ? selected.window : {};
});

const maxExitHoldDays = computed(() => {
  return currentMaturity.value.nearDays ?? currentMaturity.value.value;
});

const maturityOptions = computed(() =>
  ui.structure === "calendar_spread"
    ? CALENDAR_MATURITY_OPTIONS
    : MATURITY_OPTIONS,
);
const currentMaturity = computed(
  () =>
    maturityOptions.value.find(
      (option) => String(option.value) === String(ui.maturityDays),
    ) ||
    maturityOptions.value.find(
      (option) => option.value === DEFAULT_MATURITY_DAYS,
    ) ||
    maturityOptions.value[0],
);
const holdsUnderlying = computed(() => isUnderlyingHoldingStructure(ui.structure));
const isVerticalSpread = computed(() => ["call_spread", "put_spread"].includes(ui.structure));
const hasNearWingDeltas = computed(() => isVerticalSpread.value || ui.structure === "condor");
const hasWings = computed(() => hasNearWingDeltas.value || ui.structure === "butterfly");
const nearDeltaOptions = computed(() => DELTA_OPTIONS.filter(d => !hasNearWingDeltas.value || d.value > 0.05));
const wingDeltaOptions = computed(() => DELTA_OPTIONS.filter(d => ui.structure === "butterfly" || d.value < Number(ui.targetDelta)));
const showDelta = computed(
  () => !["straddle", "calendar_spread", "butterfly"].includes(ui.structure),
);
const hasDeltaSweep = computed(() => showDelta.value || ui.structure === "butterfly");
const rollDayRows = computed(() =>
  [[7, 14, 30, 60, 90, 180], [1, 2, 3, 4, 5, 6]]
    .map(row => row.filter(days => days <= maxExitHoldDays.value))
    .filter(row => row.length),
);

const openMenu = ref(null);
const appliedPeriod = shallowRef(ALL_HISTORY);
const periodDraft = reactive({ start: "", end: "" });
const historyCoverage = shallowRef(null);
const UTC_DAY_MS = 86_400_000;
const utcDay = timestamp => Math.floor(timestamp / UTC_DAY_MS);

watch(() => currentUnderlying.value.dataRoot, async (dataRoot, _, onCleanup) => {
  let current = true;
  onCleanup(() => { current = false; });
  historyCoverage.value = null;
  const coverage = await loadThalexHistoryCoverage(dataRoot).catch(() => null);
  if (!current) return;
  historyCoverage.value = coverage;
}, { immediate: true });

const periodLabel = computed(() => {
  const selection = appliedPeriod.value;
  return selection.id === "custom"
    ? formatBacktestPeriod(selection.range)
    : BACKTEST_PERIOD_PRESETS.find(({ id }) => id === selection.id).label;
});

async function runPeriodFor(dataRoot, selection) {
  if (selection.id === "custom") return selection.range;
  const coverage = await loadThalexHistoryCoverage(dataRoot).catch(() => null);
  const range = resolveBacktestPeriod(selection, coverage);
  if (range) return range;
  if (selection.id === "all") return DEFAULT_PERIOD;
  throw new Error("Available history could not be read for this preset. Choose All history or try again.");
}

function syncPeriodDraft() {
  const range = resolveBacktestPeriod(appliedPeriod.value, historyCoverage.value);
  periodDraft.start = range ? utcDate(range.start) : "";
  periodDraft.end = range ? utcDate(range.end) : "";
}

watch([appliedPeriod, historyCoverage], syncPeriodDraft, { immediate: true });

const periodSlider = computed(() => {
  const coverage = historyCoverage.value;
  if (!coverage) return null;
  const min = utcDay(+coverage.start);
  const max = utcDay(+coverage.end);
  const start = Math.max(min, Math.min(max, utcDay(Date.parse(periodDraft.start || utcDate(coverage.start)))));
  const end = Math.max(start, Math.min(max, utcDay(Date.parse(periodDraft.end || utcDate(coverage.end)))));
  const span = max - min || 1;
  return {
    min, max, start, end,
    style: {
      "--range-start": `${(start - min) / span * 100}%`,
      "--range-end": `${(end - min) / span * 100}%`,
    },
  };
});

const periodDatesEl = ref(null);
const periodStartLabelEl = ref(null);
const periodEndLabelEl = ref(null);
const periodCoverageLabelEl = ref(null);

function layoutPeriodDates() {
  const container = periodDatesEl.value;
  const startLabel = periodStartLabelEl.value;
  const endLabel = periodEndLabelEl.value;
  const coverageLabel = periodCoverageLabelEl.value;
  if (!container || !startLabel || !endLabel) return;
  const slider = periodSlider.value;
  if (!slider) return;
  const width = container.clientWidth;
  if (!width) return;
  const span = slider.max - slider.min || 1;
  const startX = (slider.start - slider.min) / span * width;
  const endX = (slider.end - slider.min) / span * width;
  const sw = startLabel.offsetWidth;
  const ew = endLabel.offsetWidth;
  const gap = 8;
  let startLeft = startX;
  let endLeft = endX;
  if (startLeft + sw / 2 + gap > endLeft - ew / 2) {
    if (startX <= width - endX) {
      endLeft = startLeft + sw / 2 + gap + ew / 2;
    } else {
      startLeft = endLeft - ew / 2 - gap - sw / 2;
    }
  }
  startLabel.style.left = `${startLeft}px`;
  endLabel.style.left = `${endLeft}px`;
  if (coverageLabel) {
    coverageLabel.style.visibility = "visible";
    const containerLeft = container.getBoundingClientRect().left;
    const coverageRight = coverageLabel.getBoundingClientRect().right - containerLeft;
    const startLeftEdge = startLabel.getBoundingClientRect().left - containerLeft;
    coverageLabel.style.visibility = coverageRight + gap > startLeftEdge ? "hidden" : "visible";
  }
}

watch([periodSlider, openMenu, periodDatesEl], async () => {
  await nextTick();
  layoutPeriodDates();
});

watch(periodDatesEl, (el, _prev, onCleanup) => {
  if (!el || typeof ResizeObserver === "undefined") return;
  const ro = new ResizeObserver(() => layoutPeriodDates());
  ro.observe(el);
  onCleanup(() => ro.disconnect());
});

const periodDaySpan = computed(() => {
  if (!periodDraft.start || !periodDraft.end) return null;
  const s = Date.parse(periodDraft.start);
  const e = Date.parse(periodDraft.end);
  if (!Number.isFinite(s) || !Number.isFinite(e)) return null;
  return Math.max(1, Math.round((e - s) / UTC_DAY_MS) + 1);
});

function slidePeriod(edge, event) {
  const value = Number(event.target.value);
  const { start, end } = periodSlider.value;
  const day = edge === "start" ? Math.min(value, end) : Math.max(value, start);
  event.target.value = day;
  periodDraft.start = utcDate(new Date((edge === "start" ? day : start) * UTC_DAY_MS));
  periodDraft.end = utcDate(new Date((edge === "end" ? day : end) * UTC_DAY_MS));
}

function selectPeriodPreset(id) {
  applyPeriod(id === "all" ? ALL_HISTORY : { id });
  syncPeriodDraft();
}

function applySliderPeriod() {
  const range = parseCustomBacktestPeriod(periodDraft.start, periodDraft.end);
  if (range) applyPeriod({ id: "custom", range });
}

function applyPeriod(selection) {
  const previous = appliedPeriod.value;
  if (previous.id === selection.id && (
    selection.id !== "custom" ||
    (+previous.range.start === +selection.range.start && +previous.range.end === +selection.range.end)
  )) return;

  appliedPeriod.value = selection;
  result.value = null;
  if (mode.value === "sweep") scheduleSweep();
  else if (mode.value === "single") scheduleBacktest();
}

let runDebounce = null;

const mode = ref("single");
const sweepDimension = ref("entry_hour");
const sweepResults = shallowRef([]);
const inspectedSweepKey = ref(null);
const sweepColorBy = ref(DEFAULT_SWEEP_COLOR);
const sweepRunning = ref(false);
const sweepProgress = ref("");
const sweepTiming = ref(null);
let sweepRunDebounce = null;
let sweepRerunPending = false;

const state = reactive({
  error: "",
  progress: "",
});

const result = ref(null);
let currentRunSequence = 0;

const SWEEP_DIMENSIONS = [
  { value: "entry_hour", label: "Entry hour" },
  { value: "entry_weekday", label: "Day of week" },
  { value: "maturity", label: "Maturity × roll" },
  { value: "hedge_frequency", label: "Hedge frequency" },
  { value: "hedge_tolerance", label: "Delta tolerance" },
  { value: "hedge_threshold", label: "Delta threshold" },
  { value: "delta_band", label: "Strike delta" },
];

const availableSweepDimensions = computed(() =>
  SWEEP_DIMENSIONS.filter(
    (dimension) => (dimension.value !== "delta_band" || hasDeltaSweep.value)
      && (dimension.value !== "entry_weekday" || Number(ui.maturityDays) !== 1)
      && (dimension.value !== "hedge_frequency" || ui.hedgeMode === "time")
      && (dimension.value !== "hedge_tolerance" || ui.hedgeMode === "tolerance")
      && (dimension.value !== "hedge_threshold" || ui.hedgeMode === "threshold")
      && (!["hedge_frequency", "hedge_tolerance", "hedge_threshold"].includes(dimension.value) || !holdsUnderlying.value),
  ),
);
const sweepChartComponent = computed(() => ({
  hedge_frequency: HourSweepGridChart,
  hedge_tolerance: HedgeSweepChart,
  hedge_threshold: HedgeSweepChart,
  maturity: MaturityRollSweepChart,
  entry_hour: EntryHourSweepChart,
  entry_weekday: HourSweepGridChart,
  delta_band: StrikeDeltaSweepChart,
})[sweepDimension.value] || SweepResultsChart);


const formatUsd = { format: formatPnlUsd };

const formatNumber = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 2,
});

const requiredHours = computed(() => hoursForConfig(ui));
const requiredMaxDteDays = computed(() =>
  Math.max(
    Number(currentMaturity.value.maxDteDays) || 0,
    Number(entryExpiryOverrides.value.maxWeeklyDteDays) || 0,
    Number(currentMaturity.value.farDays) || 0,
  ),
);
const requiredDataKey = computed(
  () => `${underlying.value}|${requiredHours.value.join(",")}|dte:${requiredMaxDteDays.value}`,
);
let loadedDataKey = "";

const maxDrawdown = computed(() => {
  return computeMaxDrawdown(result.value?.cycleSummary);
});

const sweepConfigs = computed(() => {
  if (sweepDimension.value === "entry_hour") {
    return HOUR_OPTIONS.map((hour) => ({
      key: `hour-${hour.value}`,
      label: hour.label,
      overrides: { entryHourUtc: hour.value, hourlyOffset: hour.value },
    }));
  }
  if (sweepDimension.value === "entry_weekday") {
    return weekdayHourSweepConfigs(Number(currentMaturity.value.value));
  }
  if (sweepDimension.value === "maturity") {
    return maturityRollSweepConfigs(maturityOptions.value);
  }
  if (sweepDimension.value === "hedge_frequency") {
    return hedgeFrequencyHourSweepConfigs();
  }
  if (sweepDimension.value === "hedge_tolerance") {
    return HEDGE_TOLERANCE_OPTIONS.map(tolerance => ({
      key: `tolerance-${tolerance}`,
      label: `±${tolerance}`,
      overrides: { hedgeEnabled: true, hedgeMode: "tolerance", hedgeDeltaTolerance: tolerance },
    }));
  }
  if (sweepDimension.value === "hedge_threshold") {
    return HEDGE_TOLERANCE_OPTIONS.map(threshold => ({
      key: `threshold-${threshold}`,
      label: `±${threshold}`,
      overrides: {
        hedgeEnabled: true,
        hedgeMode: "threshold",
        hedgeDeltaThreshold: threshold,
        hedgeDeltaTolerance: 0,
        hedgeThresholdPeriodHours: Number(ui.hedgeThresholdPeriodHours),
        hedgeThresholdTiming: ui.hedgeThresholdTiming,
      },
    }));
  }
  if (!hasDeltaSweep.value) return [];
  return DELTA_OPTIONS.filter(delta => !hasNearWingDeltas.value || delta.value > Number(ui.wingDelta)).map((delta) => ({
    key: `delta-${delta.value}`,
    label: delta.label,
    overrides: ui.structure === "butterfly" ? { wingDelta: delta.value } : { targetDelta: delta.value },
  }));
});

const entryWeekdayOption = computed(
  () =>
    ENTRY_WEEKDAY_OPTIONS.find(
      (option) => option.value === Number(ui.entryWeekday),
    ) || WEEKDAY_OPTIONS[4],
);

const strategyLabels = computed(() => {
  const maturity = currentMaturity.value;
  const structure =
    STRUCTURE_OPTIONS.find((option) => option.value === ui.structure) ||
    STRUCTURE_OPTIONS[0];
  const delta =
    DELTA_OPTIONS.find((option) => option.value === Number(ui.targetDelta)) ||
    DEFAULT_DELTA_OPTION;
  const weekday = entryWeekdayOption.value;
  const side = holdsUnderlying.value ? "" : ui.longOption ? "Long" : "Short";
  const hour = String(ui.entryHourUtc).padStart(2, "0");
  const exitWeekday =
    WEEKDAY_OPTIONS.find((option) => option.value === Number(ui.exitWeekday)) ||
    WEEKDAY_OPTIONS[0];
  const exitHour = String(ui.exitHourUtc).padStart(2, "0");
  const option = ui.structure === "butterfly" ? `ATM / ${Number(ui.wingDelta) * 100}D wings` : hasNearWingDeltas.value ? `${delta.label}/${Number(ui.wingDelta) * 100}D` : showDelta.value ? `${delta.label} ${structure.label}` : "ATM";
  const entryLabel =
    weekday.value === ENTRY_WEEKDAY_EVERY_DAY
      ? `Daily ${hour}:00`
      : `${weekday.label.slice(0, 3)} ${hour}:00`;

  let chartStrategy = `${side} straddle ${maturity.label}`;
  if (hasNearWingDeltas.value) {
    chartStrategy = `${side} ${ui.structure === "condor" ? "iron condor" : structure.label.toLowerCase()} ${maturity.label} (${delta.label}/${Number(ui.wingDelta) * 100}D)`;
  } else if (ui.structure === "butterfly") {
    chartStrategy = `${side} iron butterfly ${maturity.label} (ATM / ${Number(ui.wingDelta) * 100}D wings)`;
  } else if (holdsUnderlying.value) {
    chartStrategy = `${structure.label} ${maturity.label} (${delta.label}), long underlying`;
  } else if (ui.structure === "strangle") {
    chartStrategy = `${side} strangle ${maturity.label} (${delta.label})`;
  } else if (ui.structure === "risk_reversal") {
    chartStrategy = `Risk reversal ${maturity.label} (${delta.label} call ${ui.longOption ? "long" : "short"} / put ${ui.longOption ? "short" : "long"})`;
  } else if (ui.structure === "call" || ui.structure === "put") {
    chartStrategy = `${side} ${ui.structure} ${maturity.label} (${delta.label})`;
  } else if (ui.structure === "calendar_spread") {
    chartStrategy = `${side} ATM calendar spread ${maturity.label}`;
  }

  return {
    instrument: `${underlying.value} · ${side} ${structure.label} · ${maturity.label} ${option}${ui.investmentMode === "btc" ? ` · 1 ${underlying.value}` : ""}`,
    entry: entryLabel,
    weekday: weekday.label,
    hedge: holdsUnderlying.value ? "Fixed underlying" : !ui.hedgeEnabled
      ? "Off"
      : ui.hedgeMode === "tolerance"
        ? `Delta ±${ui.hedgeDeltaTolerance}`
        : ui.hedgeMode === "threshold"
        ? `Thr ±${ui.hedgeDeltaThreshold}·${ui.hedgeThresholdPeriodHours}h`
        : ui.hedgeIntervalHours === 24
        ? `Daily ${hour}:00`
        : `Every ${ui.hedgeIntervalHours}h`,
    exit:
      ui.exitMode === "expiry"
        ? "Option expiry"
        : ui.exitMode === "weekly_schedule"
          ? `Pick close · ${exitWeekday.label.slice(0, 3)} ${exitHour}:00`
          : `Roll every ${ui.exitHoldDays}D`,
    chart: holdsUnderlying.value
      ? chartStrategy
      : `${chartStrategy}, ${ui.hedgeEnabled ? (ui.hedgeMode === "tolerance" ? `delta tolerance ±${ui.hedgeDeltaTolerance}` : ui.hedgeMode === "threshold" ? `delta threshold ±${ui.hedgeDeltaThreshold} per ${ui.hedgeThresholdPeriodHours}h` : `hedged every ${ui.hedgeIntervalHours}h`) : "unhedged"}`,
  };
});

// Single-run performance metrics
const finalPnlValue = computed(() => {
  if (!result.value?.summary) return "—";
  return formatUsd.format(result.value.summary.finalEquityUsd);
});

const sharpeValue = computed(() => {
  const s = result.value?.summary?.sharpeRatio;
  return Number.isFinite(s) ? formatNumber.format(s) : "—";
});

const formatReturnPercent = (value) =>
  Number.isFinite(value) ? `${formatNumber.format(value * 100)}%` : "—";
const annualizedReturnValue = computed(() =>
  formatReturnPercent(result.value?.summary?.annualizedMeanReturn),
);
const annualizedVolatilityValue = computed(() =>
  formatReturnPercent(result.value?.summary?.annualizedReturnVolatility),
);

const maxDdValue = computed(() => {
  if (!result.value) return "—";
  const notional = result.value.summary?.initialInvestmentUsd;
  if (!Number.isFinite(notional) || notional <= 0) return "—";
  return `${formatNumber.format(maxDrawdown.value / notional * 100)}%`;
});

// Chart data and titles
const chartRef = ref(null);
const sweepChartRef = ref(null);
const chartMode = ref("weekly");
const bootstrapBusy = ref(false);
const bootstrapMethod = ref("resample");
const attributionOrder = ref("time");
const attributionRows = ref([]);
const attributionCycleRows = ref([]);
const attributionLoading = ref(false);
const attributionError = ref("");
let attributionResult = null;
let attributionLoadPromise = null;
let attributionLoadResult = null;
let attributionDataResolution = null;
let attributionLoadResolution = null;
let currentAttributionSequence = 0;
const hoveredCycle = ref(null);
const cycleHoverAnchor = ref({ x: 0, y: 0 });
let cyclePreviewTimer;
let cyclePreviewCloseTimer;
const cycleDetailRows = ref([]);
const cycleDetailContours = ref(null);
const cycleDetailLoading = ref(false);
const cycleDetailError = ref("");
const cycleDetailCache = new Map();
let currentCycleDetailSequence = 0;
const cycleRows = computed(() => result.value?.cycleSummary || []);
const showDailyPnl = computed(
  () =>
    cycleRows.value.length > 0 &&
    cycleRows.value.length < DAILY_PNL_CYCLE_THRESHOLD,
);
const sweepShowDaily = computed(() => {
  const counts = sweepResults.value.map(row => row.observations).filter(Number.isFinite);
  if (!counts.length) return false;
  return Math.max(...counts) < DAILY_PNL_CYCLE_THRESHOLD;
});
const dailyPnlRows = computed(() =>
  buildDailyPnlRows({
    rows: attributionRows.value,
    // The attribution timeline contains closed cycles only. Let its first and
    // final observations define the chart bounds instead of padding cash days
    // at either edge of the requested market-data range.
  }),
);
const pnlChartRows = computed(() =>
  showDailyPnl.value ? dailyPnlRows.value : cycleRows.value,
);

const clearAttribution = () => {
  currentAttributionSequence += 1;
  attributionRows.value = [];
  attributionCycleRows.value = [];
  attributionLoading.value = false;
  attributionError.value = "";
  attributionResult = null;
  attributionLoadPromise = null;
  attributionLoadResult = null;
  attributionDataResolution = null;
  attributionLoadResolution = null;
};

const clearCycleDetail = ({ clearCache = false } = {}) => {
  currentCycleDetailSequence += 1;
  clearTimeout(cyclePreviewTimer);
  clearTimeout(cyclePreviewCloseTimer);
  hoveredCycle.value = null;
  cycleDetailRows.value = [];
  cycleDetailContours.value = null;
  cycleDetailLoading.value = false;
  cycleDetailError.value = "";
  if (clearCache) cycleDetailCache.clear();
};


const chartSubtitle = computed(() => {
  const weekday = entryWeekdayOption.value;
  const entryTime = `${String(ui.entryHourUtc).padStart(2, "0")}:00 UTC`;
  const exitWeekday =
    WEEKDAY_OPTIONS.find((o) => o.value === Number(ui.exitWeekday)) ||
    WEEKDAY_OPTIONS[0];
  const exit =
    ui.exitMode === "expiry"
      ? "Held to expiry"
      : ui.exitMode === "weekly_schedule"
        ? `Exited ${exitWeekday.label} at ${String(ui.exitHourUtc).padStart(2, "0")}:00 UTC; ${holdsUnderlying.value ? "underlying held between option positions" : "cash until next entry"}`
        : `Rolled every ${ui.exitHoldDays}D at ${entryTime}; expiry-first gaps allowed`;
  const sizing = holdsUnderlying.value
    ? `Hold 1 ${underlying.value} throughout; return on initial spot value`
    : ui.investmentMode === "btc"
      ? `1 ${underlying.value} per leg`
      : "$100k notional";
  const entryDay =
    weekday.value === ENTRY_WEEKDAY_EVERY_DAY ? "every day" : weekday.label;
  const expiryDetail = entryExpiryOverrides.value.maxWeeklyDteDays === 14 ? " · nearest listed expiry to 7D" : "";
  const strategyDetail = `Entered ${entryDay} at ${entryTime} · ${exit} · ${sizing}${expiryDetail}`;
  return chartMode.value === "weekly" && showDailyPnl.value
    ? `Daily UTC mark-to-market · ${strategyDetail}`
    : strategyDetail;
});

const chartSourceSubtitle = computed(() => {
  const period = result.value?.period;
  if (!period) return "Source: Thalex";
  return `Source: Thalex · Backtest: ${formatBacktestPeriod(period)}`;
});

const buildConfig = (overrides = {}) => {
  const m = currentMaturity.value;
  return normalizeBacktestConfig({
    ...maturityConfigOverrides(m),
    ...entryExpiryOverrides.value,
    structure: ui.structure,
    targetDelta: Number(ui.targetDelta),
    wingDelta: Number(ui.wingDelta),
    entryWeekday: Number(ui.entryWeekday),
    entryHourUtc: Number(ui.entryHourUtc),
    hourlyOffset: Number(ui.entryHourUtc),
    hedgeEnabled: ui.hedgeEnabled,
    hedgeIntervalHours: Number(ui.hedgeIntervalHours),
    hedgeMode: ui.hedgeMode,
    hedgeDeltaTolerance: ui.hedgeMode === "threshold" ? 0 : Number(ui.hedgeDeltaTolerance),
    hedgeDeltaThreshold: Number(ui.hedgeDeltaThreshold),
    hedgeThresholdPeriodHours: Number(ui.hedgeThresholdPeriodHours),
    hedgeThresholdTiming: ui.hedgeThresholdTiming,
    exitMode: ui.exitMode,
    exitHoldDays: Number(ui.exitHoldDays),
    exitWeekday: Number(ui.exitWeekday),
    exitHourUtc: Number(ui.exitHourUtc),
    longOption: ui.longOption,
    sizingMode: ui.investmentMode,
    btcQuantity: 1,
    includeGreekAttribution: false,
    ...overrides,
  });
};

const runSweep = async () => {
  clearTimeout(sweepRunDebounce);
  sweepRunDebounce = null;
  if (!sweepConfigs.value.length) return;
  if (sweepRunning.value) {
    sweepRerunPending = true;
    return;
  }
  sweepRerunPending = false;
  sweepRunning.value = true;
  sweepResults.value = [];
  sweepTiming.value = null;
  state.error = "";
  const requestedUnderlying = underlying.value;
  const requestedDataRoot = currentUnderlying.value.dataRoot;
  const selection = appliedPeriod.value;
  const dimension = sweepDimension.value;
  const isCurrent = () => requestedUnderlying === underlying.value && selection === appliedPeriod.value && dimension === sweepDimension.value;
  const startedAt = performance.now();
  let resultBuffer;
  try {
    // Let the running state paint before data preparation and synchronous simulations begin.
    await new Promise((resolve) => setTimeout(resolve, 0));
    const period = await runPeriodFor(requestedDataRoot, selection);
    if (!isCurrent() || mode.value !== "sweep") return;
    const cells = sweepConfigs.value;
    const configs = cells.map((cell) => buildConfig({
      ...cell.overrides,
      ...period,
      includeGreekAttribution: false,
    }));
    const sweepHours = [...new Set(configs.flatMap(hoursForConfig))].sort((a, b) => a - b);
    const sweepHoursKey = sweepHours.join(",");
    const sweepMaxDteDays = Math.max(...configs.map(requiredQuoteDteDays));
    const sweepDataKey = `${requestedUnderlying}|${sweepHoursKey}|dte:${sweepMaxDteDays}`;
    const loadRequest = {
      start: DATA_RANGE_START,
      end: DATA_RANGE_END,
      hourlyOffsets: sweepHours,
      maxDteDays: sweepMaxDteDays,
      dataRoot: requestedDataRoot,
    };

    resultBuffer = createSweepResultBuffer(cells.length, rows => {
      if (isCurrent()) sweepResults.value = rows;
    });
    const buildSweepResult = (run, index) => {
      const cell = cells[index];
      const thisConfig = configs[index];
      const weeklyReturns = (run.cycleSummary || [])
        .filter(cycle => cycle.closed && Number.isFinite(cycle.cyclePnlUsd))
        .map(cycle => ({ pnl: cycle.cyclePnlUsd, entryTs: cycle.entryTs, exitTs: cycle.exitTs }));

      return {
        ...cell,
        config: thisConfig,
        missingHedgeRiskBars: run.cycleSummary.reduce((sum, cycle) => sum + cycle.missingHedgeRiskBars, 0),
        hedgeDataGapCount: run.cycleSummary.reduce((sum, cycle) => sum + cycle.hedgeDataGapCount, 0),
        sharpe: run.summary.sharpeRatio,
        pnl: run.summary.finalEquityUsd,
        optionPnl: run.summary.cumulativeOptionPnlUsd,
        hedgePnl: run.summary.cumulativeHedgePnlUsd,
        averageEntryDteDays: run.summary.meanEntryDteDays,
        averageHoldingPeriodDays: run.summary.meanHoldingPeriodDays,
        annualizedCyclesPerYear: run.summary.annualizedCyclesPerYear,
        averageEntryIv: run.summary.meanEntryImpliedVol,
        maxDrawdown: computeMaxDrawdown(run.cycleSummary),
        cycles: run.counts.closedCycles,
        observations: weeklyReturns.length,
        returnOnNotional: run.summary.cumulativeReturnOnNotional,
        weeklyReturns,
        dailyRunTimeline: run.dailyRunTimeline || [],
      };
    };

    const workerResult = await runSweepInWorker({
      datasetKey: sweepDataKey,
      loadRequest,
      prepareConfig: {
        ...configs[0],
        start: DATA_RANGE_START,
        end: DATA_RANGE_END,
      },
      configs,
      onProgress: ({ message }) => {
        if (isCurrent() && message) {
          sweepProgress.value = message;
        }
      },
      onResult: ({ index, result: run }) => {
        if (!isCurrent()) return;
        const row = buildSweepResult(run, index);
        if (row.cycles > 0 || row.rollDays != null) {
          resultBuffer.push(index, row);
        }
        sweepProgress.value = `Completed ${index + 1}/${cells.length} configurations`;
      },
    });
    if (isCurrent()) {
      sweepTiming.value = {
        period,
        loadMs: workerResult.timing.loadMs,
        prepareMs: workerResult.timing.prepareMs,
        runMs: workerResult.timing.runMs,
        totalMs: performance.now() - startedAt,
        reusedPreparedData: workerResult.timing.reusedPreparedData,
        cells: cells.length,
      };
      sweepProgress.value = "";
    }
  } catch (error) {
    if (isCurrent()) {
      state.error = error?.message || "Sweep failed";
    }
  } finally {
    resultBuffer?.flush();
    sweepRunning.value = false;
    if (requestedUnderlying !== underlying.value) sweepRerunPending = true;
    if (sweepRerunPending && mode.value === "sweep") {
      sweepRerunPending = false;
      void runSweep();
    }
  }
};

const scheduleSweep = () => {
  state.error = "";
  clearTimeout(sweepRunDebounce);
  if (mode.value !== "sweep") return;
  sweepResults.value = [];
  sweepTiming.value = null;
  if (!sweepRunning.value) sweepProgress.value = "";
  sweepRunDebounce = setTimeout(() => {
    sweepRunDebounce = null;
    if (mode.value === "sweep") void runSweep();
  }, 80);
};

const applySweepResult = (cell) => {
  if (["entry_weekday", "hedge_frequency"].includes(sweepDimension.value)) {
    appliedSweepExpiry.value = {
      maturityDays: ui.maturityDays, entryWeekday: cell.config.entryWeekday,
      entryHourUtc: cell.config.entryHourUtc,
      window: { minWeeklyDteDays: cell.config.minWeeklyDteDays, maxWeeklyDteDays: cell.config.maxWeeklyDteDays },
    };
  }
  if (sweepDimension.value === "entry_hour") {
    ui.entryHourUtc = cell.config.entryHourUtc;
  } else if (sweepDimension.value === "entry_weekday") {
    ui.entryWeekday = cell.config.entryWeekday;
    ui.entryHourUtc = cell.config.entryHourUtc;
  } else if (sweepDimension.value === "maturity") {
    ui.maturityDays = cell.maturityValue;
    ui.exitMode = "after_days";
    ui.exitHoldDays = cell.rollDays;
  } else if (sweepDimension.value === "hedge_frequency") {
    ui.entryHourUtc = cell.config.entryHourUtc;
    ui.hedgeEnabled = true;
    ui.hedgeMode = "time";
    ui.hedgeIntervalHours = cell.config.hedgeIntervalHours;
  } else if (sweepDimension.value === "hedge_tolerance") {
    ui.hedgeEnabled = true;
    ui.hedgeMode = "tolerance";
    ui.hedgeDeltaTolerance = cell.config.hedgeDeltaTolerance;
  } else if (sweepDimension.value === "hedge_threshold") {
    ui.hedgeEnabled = true;
    ui.hedgeMode = "threshold";
    ui.hedgeDeltaThreshold = cell.config.hedgeDeltaThreshold;
    ui.hedgeThresholdPeriodHours = cell.config.hedgeThresholdPeriodHours;
    ui.hedgeThresholdTiming = cell.config.hedgeThresholdTiming;
  } else if (sweepDimension.value === "delta_band") {
    if (ui.structure === "butterfly") ui.wingDelta = cell.config.wingDelta;
    else ui.targetDelta = cell.config.targetDelta;
  }
  mode.value = "single";
};

const switchMode = (nextMode) => {
  openMenu.value = null;
  const previousMode = mode.value;
  mode.value = nextMode;
  clearCycleDetail();
  if (nextMode === "single") {
    if (!result.value) scheduleBacktest();
    else if ((chartMode.value === "weekly" || chartMode.value === "bootstrap") && showDailyPnl.value) {
      void loadAttribution({ resolution: "hourly" });
    }
  } else if (nextMode === "sweep" && previousMode !== "sweep") {
    void runSweep();
  }
};

const selectSingleView = (nextChartMode) => {
  openMenu.value = null;
  chartMode.value = nextChartMode;
  mode.value = "single";
  clearCycleDetail();
  if (!result.value) scheduleBacktest();
  else if (nextChartMode === "greeks") void loadAttribution();
  else if ((nextChartMode === "weekly" || nextChartMode === "bootstrap") && showDailyPnl.value) {
    void loadAttribution({ resolution: "hourly" });
  }
  requestAnimationFrame(() => {
    if (document.activeElement instanceof HTMLElement)
      document.activeElement.blur();
  });
};

const exploreRun = (question) => {
  if (question === "attribution") {
    selectSingleView("greeks");
  } else {
    bootstrapMethod.value = question === "drawdown" ? "shuffle" : "resample";
    selectSingleView("bootstrap");
  }
};

const runCurrent = async () => {
  if (!hasWorkerDataset(loadedDataKey)) {
    await loadBacktest();
    return;
  }
  const runSequence = ++currentRunSequence;
  clearCycleDetail({ clearCache: true });
  clearAttribution();
  result.value = null;
  const selection = appliedPeriod.value;
  state.progress = "Running strategy";
  try {
    const period = await runPeriodFor(currentUnderlying.value.dataRoot, selection);
    if (runSequence !== currentRunSequence || selection !== appliedPeriod.value) return;
    const config = buildConfig(period);
    const response = await runSingleInWorker({
      datasetKey: loadedDataKey,
      config,
      onProgress: ({ message }) => {
        if (runSequence === currentRunSequence && message)
          state.progress = message;
      },
    });
    if (runSequence !== currentRunSequence || selection !== appliedPeriod.value) return;
    result.value = { ...response.result, period };
    state.progress = "";
    if (chartMode.value === "greeks") void loadAttribution();
    else if ((chartMode.value === "weekly" || chartMode.value === "bootstrap") && showDailyPnl.value) {
      void loadAttribution({ resolution: "hourly" });
    }
  } catch (error) {
    if (runSequence !== currentRunSequence || selection !== appliedPeriod.value) return;
    state.error = error?.message || "Backtest failed";
    state.progress = "";
  }
};

const loadAttribution = ({ resolution = "hourly" } = {}) => {
  const sourceResult = result.value;
  if (!sourceResult) return Promise.resolve();
  const hasRequiredResolution =
    attributionDataResolution === "hourly" ||
    attributionDataResolution === resolution;
  if (
    attributionResult === sourceResult &&
    attributionRows.value.length &&
    hasRequiredResolution
  ) {
    return Promise.resolve();
  }
  const pendingResolutionSatisfies =
    attributionLoadResolution === "hourly" ||
    attributionLoadResolution === resolution;
  if (
    attributionLoadPromise &&
    attributionLoadResult === sourceResult &&
    pendingResolutionSatisfies
  ) {
    return attributionLoadPromise;
  }

  const attributionSequence = ++currentAttributionSequence;
  attributionLoading.value = true;
  attributionError.value = "";
  attributionLoadResult = sourceResult;
  attributionLoadResolution = resolution;
  const request = (async () => {
    try {
      const range = sourceResult.period;
      const useHourlyData = resolution === "hourly";
      const hourlyDatasetKey = [
        underlying.value,
        "attribution-hourly",
        Math.floor(range.start.getTime() / 1_000),
        Math.floor(range.end.getTime() / 1_000),
        `dte:${requiredMaxDteDays.value}`,
      ].join("|");
      const response = await runAttributionInWorker({
        datasetKey: useHourlyData
          ? hourlyDatasetKey
          : loadedDataKey || requiredDataKey.value,
        loadRequest: useHourlyData
          ? {
              start: range.start,
              end: range.end,
              hourlyOffsets: Array.from({ length: 24 }, (_, hour) => hour),
              maxDteDays: requiredMaxDteDays.value,
              dataRoot: currentUnderlying.value.dataRoot,
            }
          : undefined,
        config: buildConfig({
          start: sourceResult.cycleSummary?.[0]?.holdingStartTs != null
            ? new Date(sourceResult.cycleSummary[0].holdingStartTs * 1000) : range.start,
          end: sourceResult.dataEnd || range.end,
        }),
      });
      if (
        attributionSequence !== currentAttributionSequence ||
        sourceResult !== result.value
      )
        return;
      attributionRows.value = response.result?.timeline || [];
      attributionCycleRows.value = enrichAttributionCycles(response.result?.cycles || [], sourceResult.cycleSummary || []);
      attributionResult = sourceResult;
      attributionDataResolution = resolution;
    } catch (error) {
      if (attributionSequence !== currentAttributionSequence) return;
      attributionError.value =
        error?.message || "Unable to calculate PnL attribution";
    } finally {
      if (attributionSequence === currentAttributionSequence) {
        attributionLoading.value = false;
      }
    }
  })();
  attributionLoadPromise = request;
  request.finally(() => {
    if (attributionLoadPromise === request) {
      attributionLoadPromise = null;
      attributionLoadResult = null;
      attributionLoadResolution = null;
    }
  });
  return request;
};

function keepCyclePreviewOpen() {
  clearTimeout(cyclePreviewCloseTimer);
}
function scheduleCyclePreviewClose() {
  clearTimeout(cyclePreviewCloseTimer);
  cyclePreviewCloseTimer = setTimeout(() => clearCycleDetail(), 200);
}
function previewCycle({ row, anchor }) {
  if (mainRunUpdating.value || !row) return;
  keepCyclePreviewOpen();
  if (hoveredCycle.value === row) return;
  clearTimeout(cyclePreviewTimer);
  currentCycleDetailSequence += 1;
  hoveredCycle.value = row;
  cycleHoverAnchor.value = anchor;
  cycleDetailRows.value = [];
  cycleDetailContours.value = null;
  cycleDetailError.value = "";
  cycleDetailLoading.value = true;
  // Brief dwell prevents sweeping across bars from loading every week.
  cyclePreviewTimer = setTimeout(() => loadCyclePreview(row), 120);
}
const loadCyclePreview = async (cycle) => {
  cycleDetailError.value = "";
  const detailSequence = ++currentCycleDetailSequence;
  const cacheKey = [
    underlying.value,
    cycle.entryTs,
    cycle.exitTs,
    cycle.hedgeEnabled,
    cycle.hedgeIntervalHours,
    cycle.hedgeMode,
    cycle.hedgeDeltaTolerance,
    cycle.hedgeMonitorSeconds,
    cycle.hedgePathSeed,
    cycle.hedgeCostBps,
    cycle.hedgeDeltaThreshold,
    cycle.hedgeThresholdPeriodHours,
    cycle.hedgeThresholdTiming,
  ].join("|");
  if (cycleDetailCache.has(cacheKey)) {
    const cached = cycleDetailCache.get(cacheKey);
    cycleDetailRows.value = cached.rows;
    cycleDetailContours.value = cached.contours;
    cycleDetailLoading.value = false;
    return;
  }

  cycleDetailLoading.value = true;
  cycleDetailRows.value = [];
  cycleDetailContours.value = null;
  try {
    const config = buildConfig({
      hedgeEnabled: cycle.hedgeEnabled,
      hedgeMode: cycle.hedgeMode,
      hedgeIntervalHours: cycle.hedgeIntervalHours,
      hedgeDeltaTolerance: cycle.hedgeDeltaTolerance,
      hedgeMonitorSeconds: cycle.hedgeMonitorSeconds,
      hedgePathSeed: cycle.hedgePathSeed,
      hedgeCostBps: cycle.hedgeCostBps,
      hedgeDeltaThreshold: cycle.hedgeDeltaThreshold,
      hedgeThresholdPeriodHours: cycle.hedgeThresholdPeriodHours,
      hedgeThresholdTiming: cycle.hedgeThresholdTiming,
      start: new Date((cycle.holdingStartTs ?? cycle.entryTs) * 1000),
      end: new Date((cycle.holdingEndTs ?? cycle.exitTs) * 1000),
    });
    const detailMaxDteDays = Math.max(
      ...cycle.legs.map((leg) => (leg.expirationTs - cycle.entryTs) / 86_400),
    );
    const loaded = await loadThalexHistory({
      start: config.start,
      end: config.end,
      hourlyOffsets: Array.from({ length: 24 }, (_, hour) => hour),
      maxDteDays: detailMaxDteDays,
      dataRoot: currentUnderlying.value.dataRoot,
    });
    if (detailSequence !== currentCycleDetailSequence) return;
    const detailData = prepareCycleDetailData({
      plan: cycle,
      indexRows: loaded.indexRows,
      quoteSnapshots: loaded.quoteSnapshots,
      instruments: loaded.artifact.instruments,
      config,
    });
    const rows = buildCycleDetail({
      plan: cycle,
      preparedData: detailData,
      config,
    });
    if (detailSequence !== currentCycleDetailSequence) return;
    const contours = computeZeroMtmContours({
      plan: cycle,
      preparedData: detailData,
      timestamps: rows.filter(row => row.ts >= cycle.entryTs && row.ts <= cycle.exitTs).map(row => row.ts),
      price: blackScholesPrice,
      surfaceMode: "sticky_strike",
    });
    cycleDetailCache.set(cacheKey, { rows, contours });
    cycleDetailRows.value = rows;
    cycleDetailContours.value = contours;
  } catch (error) {
    if (detailSequence !== currentCycleDetailSequence) return;
    cycleDetailError.value =
      error?.message || "Unable to load hourly cycle detail";
  } finally {
    if (detailSequence === currentCycleDetailSequence) {
      cycleDetailLoading.value = false;
    }
  }
};

const loadBacktest = async () => {
  const runSequence = ++currentRunSequence;
  clearCycleDetail({ clearCache: true });
  clearAttribution();
  result.value = null;
  state.error = "";
  state.progress = "Loading data";
  const selection = appliedPeriod.value;
  try {
    const period = await runPeriodFor(currentUnderlying.value.dataRoot, selection);
    if (runSequence !== currentRunSequence || selection !== appliedPeriod.value) return;
    const config = buildConfig(period);
    const datasetKey = requiredDataKey.value;
    const response = await runSingleInWorker({
      datasetKey,
      loadRequest: {
        start: DATA_RANGE_START,
        end: DATA_RANGE_END,
        hourlyOffsets: requiredHours.value,
        maxDteDays: requiredMaxDteDays.value,
        dataRoot: currentUnderlying.value.dataRoot,
      },
      prepareConfig: {
        ...config,
        start: DATA_RANGE_START,
        end: DATA_RANGE_END,
      },
      config,
      onProgress: ({ message }) => {
        if (runSequence === currentRunSequence && message)
          state.progress = message;
      },
    });
    if (runSequence !== currentRunSequence || selection !== appliedPeriod.value) return;
    loadedDataKey = datasetKey;
    result.value = { ...response.result, period };
    state.progress = "";
    if (chartMode.value === "greeks") void loadAttribution();
    else if ((chartMode.value === "weekly" || chartMode.value === "bootstrap") && showDailyPnl.value) {
      void loadAttribution({ resolution: "hourly" });
    }
  } catch (error) {
    if (runSequence !== currentRunSequence || selection !== appliedPeriod.value) return;
    state.error = error?.message || "Backtest failed";
    state.progress = "";
  }
};

const scheduleBacktest = () => {
  state.error = "";
  clearTimeout(runDebounce);
  if (mode.value !== "single") return;
  runDebounce = setTimeout(() => {
    if (
      requiredDataKey.value !== loadedDataKey ||
      !hasWorkerDataset(requiredDataKey.value)
    ) {
      void loadBacktest();
    } else {
      void runCurrent();
    }
  }, 80);
};

let scheduledUiKey = "";
watch(
  () => [
    ui.maturityDays,
    ui.structure,
    ui.targetDelta,
    ui.wingDelta,
    ui.entryWeekday,
    ui.entryHourUtc,
    ui.hedgeEnabled,
    ui.hedgeIntervalHours,
    ui.hedgeMode,
    ui.hedgeDeltaTolerance,
    ui.hedgeDeltaThreshold,
    ui.hedgeThresholdPeriodHours,
    ui.hedgeThresholdTiming,
    ui.exitMode,
    ui.exitHoldDays,
    ui.exitWeekday,
    ui.exitHourUtc,
    ui.longOption,
    ui.investmentMode,
    entryExpiryOverrides.value.minWeeklyDteDays,
    entryExpiryOverrides.value.maxWeeklyDteDays,
  ],
  () => {
    if (holdsUnderlying.value) {
      ui.longOption = false;
      ui.hedgeEnabled = false;
      ui.investmentMode = "btc";
      if (["hedge_frequency", "hedge_tolerance", "hedge_threshold"].includes(sweepDimension.value)) sweepDimension.value = "entry_hour";
    }
    if (["hedge_frequency", "hedge_tolerance", "hedge_threshold"].includes(sweepDimension.value)) {
      sweepDimension.value = ui.hedgeMode === "tolerance" ? "hedge_tolerance"
        : ui.hedgeMode === "threshold" ? "hedge_threshold"
        : "hedge_frequency";
    }
    if (hasNearWingDeltas.value) {
      if (Number(ui.targetDelta) <= 0.05) ui.targetDelta = 0.1;
      if (Number(ui.wingDelta) >= Number(ui.targetDelta)) ui.wingDelta = wingDeltaOptions.value.at(-1).value;
    }
    const isCalendarMaturity = CALENDAR_MATURITY_OPTIONS.some(
      (option) => String(option.value) === String(ui.maturityDays),
    );
    if (ui.structure === "calendar_spread" && !isCalendarMaturity) {
      ui.maturityDays = CALENDAR_MATURITY_OPTIONS[0].value;
    } else if (ui.structure !== "calendar_spread" && isCalendarMaturity) {
      ui.maturityDays = DEFAULT_MATURITY_DAYS;
    }
    if (ui.exitHoldDays > maxExitHoldDays.value) {
      ui.exitHoldDays = maxExitHoldDays.value;
    }
    if (!hasDeltaSweep.value && sweepDimension.value === "delta_band") {
      sweepDimension.value = "entry_hour";
    }
    if (Number(ui.maturityDays) === 1 && sweepDimension.value === "entry_weekday") {
      sweepDimension.value = "entry_hour";
    }
    const uiKey = [
      ui.maturityDays,
      ui.structure,
      ui.targetDelta,
      ui.wingDelta,
      ui.entryWeekday,
      ui.entryHourUtc,
      ui.hedgeEnabled,
      ui.hedgeIntervalHours,
      ui.hedgeMode,
      ui.hedgeDeltaTolerance,
      ui.exitMode,
      ui.exitHoldDays,
      ui.exitWeekday,
      ui.exitHourUtc,
      ui.longOption,
      ui.investmentMode,
      entryExpiryOverrides.value.minWeeklyDteDays,
      entryExpiryOverrides.value.maxWeeklyDteDays,
    ].join("|");
    if (uiKey === scheduledUiKey) return;
    scheduledUiKey = uiKey;
    if (mode.value === "sweep") {
      scheduleSweep();
    } else if (mode.value === "single") {
      scheduleBacktest();
    } else {
      result.value = null;
    }
  },
);

watch(sweepDimension, () => {
  scheduleSweep();
});

function handleSavePng(options = {}) {
  if (chartExportDisabled.value) return options.onError?.(new Error("Wait for the results to finish."));
  const date = new Date().toISOString().slice(0, 10);
  const view = mode.value === "sweep" ? `sweep-${sweepDimension.value}`
    : ({ bootstrap: "bootstrap", greeks: "pnl-attribution" })[chartMode.value] || "backtest";
  return exportViewportToPng({
    filename: `${view}-${date}.png`,
    onError: error => { state.error = error.message; },
    ...options,
  });
}

function switchUnderlying(nextUnderlying) {
  if (nextUnderlying === underlying.value) return;
  underlying.value = nextUnderlying;
  result.value = null;
  clearCycleDetail({ clearCache: true });
  clearAttribution();
  if (mode.value === "single") void loadBacktest();
  else if (mode.value === "sweep") void runSweep();
}

const isMainRun = computed(() => mode.value === "single" && chartMode.value === "weekly");
const highlightDrawdown = ref(false);
// Commit a complete display snapshot so changes never clear the previous chart
// or combine new metrics with an attribution timeline from the previous run.
const runDisplay = ref(null);
const mainRunUpdating = computed(() => Boolean(state.progress || (showDailyPnl.value && attributionLoading.value)));
const chartExportDisabled = computed(() => mode.value === "single"
  ? mainRunUpdating.value || attributionLoading.value || !result.value || (chartMode.value === "bootstrap" && bootstrapBusy.value)
  : sweepRunning.value || !sweepResults.value.length);

watch([result, pnlChartRows, () => state.progress, attributionLoading], () => {
  if (!result.value || state.progress || (showDailyPnl.value && attributionLoading.value)) return;
  const drawdown = equityDrawdown(cycleRows.value);
  runDisplay.value = {
    drawdownInterval: drawdown.troughIndex < 0 ? null : {
      amount: drawdown.amount,
      notionalUsd: result.value.summary?.initialInvestmentUsd,
      start: drawdown.peakIndex < 0 ? cycleRows.value[0].entryTime : cycleRows.value[drawdown.peakIndex].exitTime,
      end: cycleRows.value[drawdown.troughIndex].exitTime,
    },
    rows: pnlChartRows.value,
    granularity: showDailyPnl.value ? "daily" : "cycle",
    summary: result.value.summary,
    startingNotionalLabel: result.value.summary.sizingMode === "btc"
      ? `${result.value.summary.btcQuantity} ${underlying.value} notional`
      : `${formatPnlUsd(result.value.summary.initialInvestmentUsd, { compact: true })} notional`,
    drawdown: drawdown.amount,
    source: chartSourceSubtitle.value,
  };
});
const toolbarInstrument = computed(() => strategyLabels.value.instrument
  .replace(`${underlying.value} · `, `${underlying.value} `)
  .replace("Short", "short").replace("Long", "long")
  .replace(STRUCTURE_OPTIONS.find(option => option.value === ui.structure)?.label || "",
    (STRUCTURE_OPTIONS.find(option => option.value === ui.structure)?.label || "").toLowerCase()));
let toolbarCloseTimer;
function cancelToolbarClose() {
  clearTimeout(toolbarCloseTimer);
}
function revealToolbar(name, event) {
  if (event.type === "pointerenter" && (event.pointerType !== "mouse" || event.buttons)) return;
  showToolbar(name, event.currentTarget.closest(".toolbarField"));
}
function showToolbar(name, field) {
  cancelToolbarClose();
  if (name === "period" && openMenu.value !== name) syncPeriodDraft();
  const bar = field.closest(".topBar").getBoundingClientRect();
  const label = field.querySelector(".toolbarTrigger .pillLabel, .toolbarTrigger .pillValue").getBoundingClientRect();
  field.style.setProperty("--toolbar-menu-anchor", `${label.left - bar.left}px`);
  openMenu.value = name;
}
function leaveToolbar(name, event) {
  if (event.buttons || event.currentTarget.querySelector(":focus-visible")) return;
  cancelToolbarClose();
  toolbarCloseTimer = setTimeout(() => {
    if (openMenu.value === name) openMenu.value = null;
  }, 300);
}
function blurToolbar(name, event) {
  if (openMenu.value === name && !event.currentTarget.contains(event.relatedTarget)) closeToolbar();
}
function closeToolbar() {
  cancelToolbarClose();
  openMenu.value = null;
}
function dismissToolbar(event) {
  event.currentTarget.querySelector(".toolbarTrigger")?.focus();
  closeToolbar();
}
function closeMenusOutside(event) {
  if (!event.target.closest(".toolbarField, .viewMenu")) closeToolbar();
}
onMounted(() => {
  loadBacktest();
  document.addEventListener("click", closeMenusOutside);
});
onUnmounted(() => {
  cancelToolbarClose();
  document.removeEventListener("click", closeMenusOutside);
  clearCycleDetail({ clearCache: true });
});
</script>

<template>
  <main class="app" :class="{ liveRun: isMainRun, sweepView: mode === 'sweep', attributionView: mode === 'single' && chartMode === 'greeks', bootstrapView: mode === 'single' && chartMode === 'bootstrap', cycleCardOpen: hoveredCycle }" @keydown.esc="closeToolbar(); clearCycleDetail()">
    <!-- Top bar -->
    <div class="topBar">
      <div class="configPills">
        <!-- Instrument -->
        <div
          class="toolbarField instrumentPill"
          @pointerenter="cancelToolbarClose()"
          @pointerleave="leaveToolbar('instrument', $event)"
          @focusin="revealToolbar('instrument', $event)"
          @focusout="blurToolbar('instrument', $event)"
          @keydown.esc.stop.prevent="dismissToolbar"
        >
          <button type="button" class="toolbarTrigger instrumentTrigger"
            aria-controls="instrument-choices" :aria-expanded="openMenu === 'instrument'"
            @pointerenter="revealToolbar('instrument', $event)"
            @click="revealToolbar('instrument', $event)">
            <span class="pillValue" :title="`${strategyLabels.chart} · ${chartSubtitle}`">{{ toolbarInstrument }}</span>
          </button>
          <Transition name="toolbarChoices">
          <div
            v-if="openMenu === 'instrument'"
            id="instrument-choices"
            class="toolbarChoices"
            role="region"
            aria-label="Instrument choices"
            @click.stop
          >
            <div class="inst-field">
              <span class="inst-label">Underlying</span>
              <div class="inst-choices side-choices" role="group" aria-label="Underlying">
                <button
                  v-for="option in UNDERLYING_OPTIONS"
                  :key="option.value"
                  type="button"
                  :class="['inst-choice', { active: underlying === option.value }]"
                  :aria-pressed="underlying === option.value"
                  @click="switchUnderlying(option.value)"
                >
                  {{ option.value }}
                </button>
              </div>
            </div>
            <div v-if="!holdsUnderlying" class="inst-field">
              <span class="inst-label">Side</span>
              <div class="inst-choices side-choices" role="group" aria-label="Side">
                <button type="button"
                  :class="['inst-choice', { active: !ui.longOption }]"
                  :aria-pressed="!ui.longOption" @click="ui.longOption = false"
                >
                  Short
                </button>
                <button type="button"
                  :class="['inst-choice', { active: ui.longOption }]"
                  :aria-pressed="ui.longOption" @click="ui.longOption = true"
                >
                  Long
                </button>
              </div>
            </div>
            <div v-for="group in STRUCTURE_GROUPS" :key="group.label" class="inst-field">
              <span class="inst-label">{{ group.label }}</span>
              <div class="inst-choices structure-choices" role="group" :aria-label="`${group.label} structures`">
                <button type="button"
                  v-for="s in group.options"
                  :key="s.value"
                  :class="['inst-choice', { active: ui.structure === s.value }]"
                  :aria-pressed="ui.structure === s.value" @click="ui.structure = s.value"
                >
                  {{ s.label }}
                </button>
              </div>
            </div>
            <div class="inst-field">
              <span class="inst-label">Maturity</span>
              <div class="inst-choices maturity-choices" :class="{ 'calendar-maturities': ui.structure === 'calendar_spread' }" role="group" aria-label="Maturity">
                <button type="button"
                  v-for="m in maturityOptions"
                  :key="m.value"
                  :class="[
                    'inst-choice',
                    { active: String(ui.maturityDays) === String(m.value) },
                  ]"
                  :aria-pressed="String(ui.maturityDays) === String(m.value)" @click="ui.maturityDays = m.value"
                >
                  {{ m.label }}
                </button>
              </div>
            </div>
            <div v-if="showDelta" class="inst-field">
              <span class="inst-label">{{ hasNearWingDeltas ? "Near strike delta" : "Delta" }}</span>
              <div class="inst-choices delta-choices" role="group" :aria-label="hasNearWingDeltas ? 'Near strike delta' : 'Delta'">
                <button type="button"
                  v-for="d in nearDeltaOptions"
                  :key="d.value"
                  :class="[
                    'inst-choice',
                    { active: Number(ui.targetDelta) === d.value },
                  ]"
                  :aria-pressed="Number(ui.targetDelta) === d.value" @click="ui.targetDelta = d.value"
                >
                  {{ d.label }}
                </button>
              </div>
            </div>
            <div v-if="hasWings" class="inst-field">
              <span class="inst-label">Wing strike delta</span>
              <div class="inst-choices delta-choices" role="group" aria-label="Wing strike delta">
                <button type="button" v-for="d in wingDeltaOptions" :key="d.value"
                  :class="['inst-choice', { active: Number(ui.wingDelta) === d.value }]"
                  :aria-pressed="Number(ui.wingDelta) === d.value" @click="ui.wingDelta = d.value">{{ d.label }}</button>
              </div>
            </div>
            <div v-if="!holdsUnderlying" class="inst-field">
              <span class="inst-label">Investment amount</span>
              <div class="inst-choices side-choices" role="group" aria-label="Investment amount">
                <button type="button"
                  :class="[
                    'inst-choice',
                    { active: ui.investmentMode === 'notional' },
                  ]"
                  :aria-pressed="ui.investmentMode === 'notional'" @click="ui.investmentMode = 'notional'"
                >
                  $100k notional
                </button>
                <button type="button"
                  :class="[
                    'inst-choice',
                    { active: ui.investmentMode === 'btc' },
                  ]"
                  :aria-pressed="ui.investmentMode === 'btc'" @click="ui.investmentMode = 'btc'"
                >
                  1 {{ underlying }}
                </button>
              </div>
            </div>
          </div>
          </Transition>
        </div>

        <!-- Entry -->
        <div
          class="toolbarField entryPill"
          @pointerenter="cancelToolbarClose()"
          @pointerleave="leaveToolbar('entry', $event)"
          @focusin="revealToolbar('entry', $event)"
          @focusout="blurToolbar('entry', $event)"
          @keydown.esc.stop.prevent="dismissToolbar"
        >
          <button type="button" class="toolbarTrigger"
            aria-controls="entry-choices" :aria-expanded="openMenu === 'entry'"
            @pointerenter="revealToolbar('entry', $event)"
            @click="revealToolbar('entry', $event)">
          <span class="pillLabel">Entry</span>
          <span class="pillValue">{{ strategyLabels.entry }}</span>
          </button>
          <Transition name="toolbarChoices">
          <div
            v-if="openMenu === 'entry'"
            id="entry-choices"
            class="toolbarChoices"
            role="region"
            aria-label="Entry settings"
            @click.stop
          >
            <div class="inst-field">
              <span class="inst-label">Entry day</span>
              <div class="inst-choices entryWeekdays" role="group" aria-label="Entry day">
                <button v-for="day in WEEKDAY_OPTIONS" :key="day.value" type="button"
                  class="inst-choice" :class="{ active: Number(ui.entryWeekday) === day.value }"
                  :aria-pressed="Number(ui.entryWeekday) === day.value" @click="ui.entryWeekday = day.value">
                  {{ day.label.slice(0, 3) }}
                </button>
              </div>
            </div>
            <div class="inst-field">
              <span class="inst-label">Entry hour · UTC</span>
              <div class="inst-choices hourChoices" role="group" aria-label="Entry hour in UTC">
                <button v-for="hour in HOUR_OPTIONS" :key="hour.value" type="button"
                  class="inst-choice" :class="{ active: ui.entryHourUtc === hour.value }"
                  :aria-pressed="ui.entryHourUtc === hour.value" @click="ui.entryHourUtc = hour.value">{{ hour.label }}</button>
              </div>
            </div>
          </div>
          </Transition>
        </div>

        <!-- Hedge -->
        <div
          class="toolbarField hedgePill"
          @pointerenter="cancelToolbarClose()"
          @pointerleave="leaveToolbar('hedge', $event)"
          @focusin="revealToolbar('hedge', $event)"
          @focusout="blurToolbar('hedge', $event)"
          @keydown.esc.stop.prevent="dismissToolbar"
        >
          <button type="button" class="toolbarTrigger"
            aria-controls="hedge-choices" :aria-expanded="openMenu === 'hedge'"
            @pointerenter="revealToolbar('hedge', $event)"
            @click="revealToolbar('hedge', $event)">
          <span class="pillLabel">Hedge</span>
          <span class="pillValue">{{ strategyLabels.hedge }}</span>
          </button>
          <Transition name="toolbarChoices">
          <div v-if="openMenu === 'hedge'" id="hedge-choices" class="toolbarChoices" role="region" aria-label="Hedge choices" @click.stop>
            <div class="inst-field">
              <span class="inst-label">Hedge</span>
              <div class="inst-choices" role="group" aria-label="Hedge enabled">
                <button type="button" class="inst-choice" :class="{ active: !ui.hedgeEnabled }"
                  :aria-pressed="!ui.hedgeEnabled" :disabled="holdsUnderlying" @click="ui.hedgeEnabled = false">Off</button>
                <button type="button" class="inst-choice" :class="{ active: ui.hedgeEnabled }"
                  :aria-pressed="ui.hedgeEnabled" :disabled="holdsUnderlying" @click="ui.hedgeEnabled = true">On</button>
              </div>
            </div>
            <div v-if="!holdsUnderlying" class="inst-field">
              <span class="inst-label">Method</span>
              <div class="inst-choices" role="group" aria-label="Hedge method">
                <button type="button" class="inst-choice" :class="{ active: ui.hedgeMode === 'time' }"
                  :aria-pressed="ui.hedgeMode === 'time'" :disabled="!ui.hedgeEnabled" @click="ui.hedgeMode = 'time'">Time-based</button>
                <button type="button" class="inst-choice" :class="{ active: ui.hedgeMode === 'tolerance' }"
                  :aria-pressed="ui.hedgeMode === 'tolerance'" :disabled="!ui.hedgeEnabled" @click="ui.hedgeMode = 'tolerance'">Delta tolerance</button>
                <button type="button" class="inst-choice" :class="{ active: ui.hedgeMode === 'threshold' }"
                  :aria-pressed="ui.hedgeMode === 'threshold'" :disabled="!ui.hedgeEnabled" @click="ui.hedgeMode = 'threshold'">Delta threshold</button>
              </div>
            </div>
            <div v-if="ui.hedgeMode === 'time' || holdsUnderlying" class="inst-field">
              <span class="inst-label">Frequency</span>
              <div class="inst-choices hourChoices" role="group" aria-label="Hedge frequency in hours">
                <button v-for="hours in 24" :key="hours" type="button" class="inst-choice"
                  :class="{ active: ui.hedgeIntervalHours === hours }" :aria-pressed="ui.hedgeIntervalHours === hours"
                  :disabled="!ui.hedgeEnabled" @click="ui.hedgeIntervalHours = hours">{{ hours }}h</button>
              </div>
            </div>
            <template v-else-if="ui.hedgeMode === 'tolerance'">
              <div class="inst-field">
                <span class="inst-label">Delta tolerance</span>
                <div class="inst-choices" role="group" aria-label="Hedge delta tolerance">
                  <button v-for="tolerance in HEDGE_TOLERANCE_OPTIONS" :key="tolerance" type="button" class="inst-choice"
                    :class="{ active: ui.hedgeDeltaTolerance === tolerance }" :aria-pressed="ui.hedgeDeltaTolerance === tolerance"
                    :disabled="!ui.hedgeEnabled" @click="ui.hedgeDeltaTolerance = tolerance">±{{ tolerance }}</button>
                </div>
              </div>
            </template>
            <template v-else-if="ui.hedgeMode === 'threshold'">
              <div class="inst-field">
                <span class="inst-label">Delta threshold</span>
                <div class="inst-choices" role="group" aria-label="Hedge delta threshold">
                  <button v-for="threshold in HEDGE_TOLERANCE_OPTIONS" :key="threshold" type="button" class="inst-choice"
                    :class="{ active: ui.hedgeDeltaThreshold === threshold }" :aria-pressed="ui.hedgeDeltaThreshold === threshold"
                    :disabled="!ui.hedgeEnabled" @click="ui.hedgeDeltaThreshold = threshold">±{{ threshold }}</button>
                </div>
              </div>
              <div class="inst-field">
                <span class="inst-label">Period</span>
                <div class="inst-choices hourChoices" role="group" aria-label="Hedge threshold period in hours">
                  <button v-for="hours in 24" :key="hours" type="button" class="inst-choice"
                    :class="{ active: ui.hedgeThresholdPeriodHours === hours }" :aria-pressed="ui.hedgeThresholdPeriodHours === hours"
                    :disabled="!ui.hedgeEnabled" @click="ui.hedgeThresholdPeriodHours = hours">{{ hours }}h</button>
                </div>
              </div>
              <div class="inst-field">
                <span class="inst-label">Timing</span>
                <div class="inst-choices" role="group" aria-label="Hedge threshold timing">
                  <button type="button" class="inst-choice" :class="{ active: ui.hedgeThresholdTiming === 'scheduled' }"
                    :aria-pressed="ui.hedgeThresholdTiming === 'scheduled'" :disabled="!ui.hedgeEnabled"
                    @click="ui.hedgeThresholdTiming = 'scheduled'">Scheduled</button>
                  <button type="button" class="inst-choice" :class="{ active: ui.hedgeThresholdTiming === 'timer' }"
                    :aria-pressed="ui.hedgeThresholdTiming === 'timer'" :disabled="!ui.hedgeEnabled"
                    @click="ui.hedgeThresholdTiming = 'timer'">Sustained breach</button>
                </div>
              </div>
            </template>
          </div>
          </Transition>
        </div>

        <!-- Exit -->
        <div
          class="toolbarField exitPill"
          @pointerenter="cancelToolbarClose()"
          @pointerleave="leaveToolbar('exit', $event)"
          @focusin="revealToolbar('exit', $event)"
          @focusout="blurToolbar('exit', $event)"
          @keydown.esc.stop.prevent="dismissToolbar"
        >
          <button type="button" class="toolbarTrigger"
            aria-controls="exit-choices" :aria-expanded="openMenu === 'exit'"
            @pointerenter="revealToolbar('exit', $event)"
            @click="revealToolbar('exit', $event)">
          <span class="pillLabel">{{ ui.exitMode === "after_days" ? "Roll" : "Exit" }}</span>
          <span class="pillValue">{{ ui.exitMode === "after_days" ? `${ui.exitHoldDays}D` : strategyLabels.exit }}</span>
          </button>
          <Transition name="toolbarChoices">
          <div
            v-if="openMenu === 'exit'"
            id="exit-choices"
            class="toolbarChoices"
            role="region"
            aria-label="Exit settings"
            @click.stop
          >
            <div class="inst-field">
              <span class="inst-label">Close position</span>
              <div class="inst-choices" role="group" aria-label="Close position">
                <button type="button" class="inst-choice" :class="{ active: ui.exitMode === 'after_days' }"
                  :aria-pressed="ui.exitMode === 'after_days'" @click="ui.exitMode = 'after_days'">Roll</button>
                <button type="button" class="inst-choice" :class="{ active: ui.exitMode === 'expiry' }"
                  :aria-pressed="ui.exitMode === 'expiry'" @click="ui.exitMode = 'expiry'">Option expiry</button>
                <button type="button" class="inst-choice" :class="{ active: ui.exitMode === 'weekly_schedule' }"
                  :aria-pressed="ui.exitMode === 'weekly_schedule'" @click="ui.exitMode = 'weekly_schedule'">Pick close</button>
              </div>
            </div>
            <div v-if="ui.exitMode === 'after_days'" class="inst-field rollInterval">
              <span class="inst-label">Roll every</span>
              <div class="rollDayRows" role="group" aria-label="Roll interval">
                <div v-for="row in rollDayRows" :key="row[0]" class="inst-choices">
                  <button v-for="days in row" :key="days" type="button" class="inst-choice"
                    :class="{ active: ui.exitHoldDays === days }" :aria-pressed="ui.exitHoldDays === days"
                    @click="ui.exitHoldDays = days">{{ days }}D</button>
                </div>
              </div>
            </div>
            <template v-else-if="ui.exitMode === 'weekly_schedule'">
              <div class="inst-field">
                <span class="inst-label">Close day</span>
                <div class="inst-choices" role="group" aria-label="Close day">
                  <button v-for="day in WEEKDAY_OPTIONS" :key="day.value" type="button" class="inst-choice"
                    :class="{ active: Number(ui.exitWeekday) === day.value }" :aria-pressed="Number(ui.exitWeekday) === day.value"
                    @click="ui.exitWeekday = day.value">{{ day.label.slice(0, 3) }}</button>
                </div>
              </div>
              <div class="inst-field">
                <span class="inst-label">Close hour · UTC</span>
                <div class="inst-choices hourChoices" role="group" aria-label="Close hour in UTC">
                  <button v-for="hour in HOUR_OPTIONS" :key="hour.value" type="button" class="inst-choice"
                    :class="{ active: ui.exitHourUtc === hour.value }" :aria-pressed="ui.exitHourUtc === hour.value"
                    @click="ui.exitHourUtc = hour.value">{{ hour.label }}</button>
                </div>
              </div>
            </template>
          </div>
          </Transition>
        </div>
      </div>

      <div class="spacer"></div>

      <div class="segmented">
        <button
          type="button"
          :class="['segment', { active: mode === 'sweep' }]"
          @click="mode === 'sweep' ? selectSingleView('weekly') : switchMode('sweep')"
        >
          {{ mode === 'sweep' ? 'Back to backtest' : 'Sweep' }}
        </button>
      </div>
      <div class="toolbarField periodPill"
        @pointerenter="cancelToolbarClose()"
        @pointerleave="leaveToolbar('period', $event)"
        @focusin="revealToolbar('period', $event)"
        @focusout="blurToolbar('period', $event)"
        @keydown.esc.stop.prevent="dismissToolbar">
        <button type="button" class="toolbarTrigger"
          aria-controls="period-choices" :aria-expanded="openMenu === 'period'"
          @pointerenter="revealToolbar('period', $event)"
          @click="revealToolbar('period', $event)">
          <span class="pillLabel">Period</span>
          <span class="pillValue">{{ periodLabel }}</span>
        </button>
        <Transition name="toolbarChoices">
          <div v-if="openMenu === 'period'" id="period-choices" class="toolbarChoices periodChoices"
            role="region" aria-label="Backtest period">
            <div class="inst-choices periodPresets" role="group" aria-label="Period presets">
              <button v-for="{ id, label } in BACKTEST_PERIOD_PRESETS" :key="id" type="button"
                class="inst-choice" :class="{ active: id === appliedPeriod.id }"
                :aria-pressed="id === appliedPeriod.id"
                :disabled="id !== 'all' && !historyCoverage"
                @click="selectPeriodPreset(id)">
                {{ label }}
              </button>
            </div>
            <div class="periodSliderGroup">
              <div class="periodSpanRow" :style="periodSlider?.style">
                <span v-if="periodDaySpan" class="periodSpan">{{ periodDaySpan }} days</span>
              </div>
              <div class="periodSlider" :style="periodSlider?.style">
                <input v-for="edge in ['start', 'end']" :key="edge" type="range"
                  :min="periodSlider?.min ?? 0" :max="periodSlider?.max ?? 1"
                  :value="periodSlider?.[edge] ?? (edge === 'start' ? 0 : 1)" :disabled="!periodSlider"
                  :aria-label="`Backtest period ${edge}`" :aria-valuetext="periodDraft[edge]"
                  @input="slidePeriod(edge, $event)" @change="applySliderPeriod" />
              </div>
              <div ref="periodDatesEl" class="periodDates" :style="periodSlider?.style">
                <span v-if="historyCoverage" ref="periodCoverageLabelEl" class="periodCoverageStart">{{ formatBacktestMonth(historyCoverage.start) }}</span>
                <time v-if="periodDraft.start" ref="periodStartLabelEl" class="periodDateStart" :datetime="periodDraft.start">{{ formatBacktestDate(Date.parse(periodDraft.start)) }}</time>
                <time v-if="periodDraft.end" ref="periodEndLabelEl" class="periodDateEnd" :datetime="periodDraft.end">{{ formatBacktestDate(Date.parse(periodDraft.end)) }}</time>
              </div>
            </div>
          </div>
        </Transition>
      </div>
      <div class="topActions">
        <button
          class="saveButton topSaveButton"
          type="button"
          :disabled="chartExportDisabled"
          title="Download screenshot as PNG"
          aria-label="Download PNG"
          @click="handleSavePng()"
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M12 3v12" />
            <path d="M8 11l4 4 4-4" />
            <path d="M5 20h14" />
          </svg>
        </button>
        <CopyChartButton class="saveButton topSaveButton"
          :disabled="chartExportDisabled" :render-png="handleSavePng"
          @error="state.error = $event.message" />
      </div>
    </div>

    <div class="main">
      <RunHeadlineMetrics v-if="isMainRun" :summary="runDisplay?.summary" :drawdown="runDisplay?.drawdown"
        @highlight-drawdown="highlightDrawdown = $event" @explore="exploreRun" />
      <!-- Left metrics column -->
      <div v-if="mode === 'single' && chartMode === 'weekly'" class="metricsColumn">
        <template v-if="mode === 'single'">
          <div class="metric" tabindex="0" aria-describedby="metric-tooltip-1">
            <span id="metric-tooltip-1" class="metricTooltip" role="tooltip">Total cumulative strategy PnL in USD, including option and hedge PnL. This is profit or loss, not the account balance.</span>
            <div class="metricValue">{{ finalPnlValue }}</div>
            <div class="metricLabel">Final PnL</div>
          </div>
          <div class="metric" tabindex="0" aria-describedby="metric-tooltip-2">
            <span id="metric-tooltip-2" class="metricTooltip" role="tooltip">Arithmetic mean cycle return on entry notional, annualized using observed cycles per year. Not compounded CAGR.</span>
            <div class="metricValue">{{ annualizedReturnValue }}</div>
            <div class="metricLabel">Ann. return</div>
          </div>
          <div class="metric" tabindex="0" aria-describedby="metric-tooltip-3">
            <span id="metric-tooltip-3" class="metricTooltip" role="tooltip">Sample standard deviation of cycle returns on entry notional, scaled by the square root of observed cycles per year. Assumes uncorrelated cycle returns; variable holding periods make this approximate.</span>
            <div class="metricValue">{{ annualizedVolatilityValue }}</div>
            <div class="metricLabel">Ann. volatility</div>
          </div>
          <div class="metric" tabindex="0" aria-describedby="metric-tooltip-4">
            <span id="metric-tooltip-4" class="metricTooltip" role="tooltip">Annualized mean cycle return on entry notional divided by annualized cycle return volatility. Assumes a zero risk-free rate.</span>
            <div class="metricValue">{{ sharpeValue }}</div>
            <div class="metricLabel">Sharpe</div>
          </div>
          <div class="metric" tabindex="0" aria-describedby="metric-tooltip-5">
            <span id="metric-tooltip-5" class="metricTooltip" role="tooltip">Largest peak-to-trough cumulative PnL loss as a percentage of notional, measured at cycle ends from an initial PnL of zero. Fixed-unit strategies use initial investment value as notional. Does not capture intra-cycle drawdowns.</span>
            <div class="metricValue maxdd">{{ maxDdValue }}</div>
            <div class="metricLabel">Max drawdown</div>
          </div>
        </template>

      </div>

      <!-- Chart area -->
      <div class="chartColumn" :aria-busy="isMainRun && mainRunUpdating">
        <div v-if="mode === 'single' && !isMainRun" class="backtestReturn">
          <button type="button" @click="selectSingleView('weekly')">Back to backtest</button>
        </div>
        <div v-if="mode === 'sweep'" class="sweepVariableToolbar" role="group" aria-label="Sweep dimension">
          <button
            v-for="dimension in availableSweepDimensions"
            :key="dimension.value"
            type="button"
            :class="{ active: sweepDimension === dimension.value }"
            :aria-pressed="sweepDimension === dimension.value"
            :disabled="sweepRunning"
            @click="sweepDimension = dimension.value"
          >
            {{ dimension.label }}
          </button>
        </div>
        <div v-if="isMainRun && mainRunUpdating && runDisplay" class="updatingState" role="status">Updating results…</div>
        <div v-if="mode !== 'sweep' && state.error" class="cycleDetailState error">
          {{ state.error }}
        </div>
        <div
          v-else-if="mode === 'single' && state.progress && !result && !runDisplay"
          class="cycleDetailState"
        >
          {{ state.progress }}
        </div>
        <div
          v-else-if="
            mode === 'single' &&
            chartMode === 'weekly' &&
            showDailyPnl &&
            attributionLoading && !runDisplay
          "
          class="cycleDetailState"
        >
          Preparing daily PnL…
        </div>
        <div
          v-else-if="
            mode === 'single' &&
            chartMode === 'weekly' &&
            showDailyPnl &&
            attributionError
          "
          class="cycleDetailState error"
        >
          {{ attributionError }}
        </div>
        <WeeklyBacktestChart
          v-else-if="
            mode === 'single' && chartMode === 'weekly'
          "
          ref="chartRef"
          :rows="runDisplay?.rows || []"
          :granularity="runDisplay?.granularity || 'cycle'"
          :starting-notional-label="runDisplay?.startingNotionalLabel"
          :highlight-drawdown="highlightDrawdown"
          :drawdown-interval="runDisplay?.drawdownInterval"
          :updating="mainRunUpdating"
          :active-cycle="hoveredCycle"
          @preview="previewCycle"
          @preview-end="scheduleCyclePreviewClose"
        />
        <div
          v-else-if="
            mode === 'single' &&
            chartMode === 'greeks' &&
            attributionLoading
          "
          class="cycleDetailState"
        >
          Calculating PnL attribution…
        </div>
        <div
          v-else-if="
            mode === 'single' &&
            chartMode === 'greeks' &&
            attributionError
          "
          class="cycleDetailState error"
        >
          {{ attributionError }}
        </div>
        <BootstrapChart
          v-model:method="bootstrapMethod"
          v-else-if="mode === 'single' && chartMode === 'bootstrap'"
          ref="chartRef"
          :cycles="result?.cycleSummary || []"
          :cycles-per-year="result?.summary?.annualizedCyclesPerYear"
          :daily="showDailyPnl"
          :daily-rows="dailyPnlRows"
          :notional-usd="result?.summary?.initialInvestmentUsd"
          :block-size="7"
          :updating="Boolean(state.progress) || (showDailyPnl && attributionLoading)"
          @busy="bootstrapBusy = $event"
        />
        <GreekPnlChart
          v-model:order="attributionOrder"
          v-else-if="
            mode === 'single' && chartMode === 'greeks'
          "
          ref="chartRef"
          :rows="attributionRows"
          :cycle-rows="attributionCycleRows"
          :granularity="showDailyPnl ? 'daily' : 'cycle'"
          :underlying="underlying"
          :hedge-enabled="result?.cycleSummary?.[0]?.hedgeEnabled"
        />
        <div v-else-if="mode === 'sweep'" class="sweepPanel">
          <div class="sweepStage" :aria-busy="sweepRunning">
            <div v-if="state.error" class="sweepEmpty error" role="alert">{{ state.error }}</div>
            <component
              :is="sweepChartComponent"
              v-else-if="sweepResults.length"
              :key="sweepDimension"
              ref="sweepChartRef"
              :rows="sweepResults"
              :color-by="sweepColorBy"
              v-bind="sweepDimension === 'maturity' ? { cells: sweepConfigs }
                : sweepDimension === 'hedge_frequency' ? { grid: HEDGE_FREQUENCY_HOUR_GRID } : {}"
              @select="applySweepResult"
              @inspect="inspectedSweepKey = $event?.key ?? null"
            />
            <div v-else-if="sweepRunning" class="sweepEmpty" role="status">
              {{ sweepProgress || "Preparing sweep…" }}
            </div>
            <div v-else class="sweepEmpty">
              No sweep results are available.
            </div>
            <SweepPnlCurve
              v-if="!state.error && sweepResults.length"
              :rows="sweepResults"
              :inspected-key="inspectedSweepKey"
              :daily="sweepShowDaily"
            />
          </div>
          <div class="sweepFooter">
            <SweepColorControls v-model="sweepColorBy" :rows="sweepResults" />
          </div>
          <div class="sweepPerformance">
            <span v-if="sweepTiming">
              {{ formatBacktestPeriod(sweepTiming.period) }} · {{ sweepTiming.cells }} runs in
              {{ (sweepTiming.totalMs / 1000).toFixed(2) }}s · strategy
              {{ (sweepTiming.runMs / 1000).toFixed(2) }}s ·
              {{
                sweepTiming.reusedPreparedData
                  ? "reused loaded data"
                  : `load ${(sweepTiming.loadMs / 1000).toFixed(2)}s · prepare ${(sweepTiming.prepareMs / 1000).toFixed(2)}s`
              }}
            </span>
          </div>
        </div>

        <div v-if="mode === 'single'" class="chartContext">
          <span>{{ (isMainRun ? runDisplay?.source : null) || chartSourceSubtitle }}</span>
        </div>
      </div>
    </div>
    <CycleHoverPanel v-if="hoveredCycle && mode === 'single'"
      :cycle="hoveredCycle" :rows="cycleDetailRows" :contours="cycleDetailContours" :loading="cycleDetailLoading"
      :error="cycleDetailError" :anchor="cycleHoverAnchor" :underlying="underlying"
      @close="clearCycleDetail()" />
  </main>
</template>

<style scoped>
:global(:root) {
  --color-bg: #090b0e;
  --color-surface: #131316;
  --color-surface-raised: #1a1a1f;
  --color-text: #e8eaed;
  --color-text-muted: #70767d;
  --color-accent: #7dd3fc;
  --color-border-subtle: rgba(255, 255, 255, 0.06);
  --color-border: rgba(255, 255, 255, 0.09);
  --color-border-strong: rgba(255, 255, 255, 0.2);
  --color-overlay: rgba(0, 0, 0, 0.5);
}

:global(*) {
  box-sizing: border-box;
}

:global(body) {
  margin: 0;
  min-width: 320px;
  background: var(--color-bg);
  color: var(--color-text);
  font-family:
    "Helvetica Neue",
    Helvetica,
    -apple-system,
    sans-serif;
  color-scheme: dark;
}

.app {
  max-width: none;
  width: 100%;
  height: 100dvh;
  min-height: 600px;
  padding: 0;
  background: var(--color-bg);
  display: flex;
  flex-direction: column;
}

.topBar {
  display: flex;
  align-items: center;
  height: 64px;
  padding: 0 12px 8px 5px;
  border-bottom: 1px solid var(--color-border-subtle);
  gap: 15px;
  flex-shrink: 0;
}

.divider {
  width: 1px;
  height: 20px;
  background: rgba(255, 255, 255, 0.08);
}

.configPills {
  display: flex;
  gap: 8px;
  min-width: 0;
}

.instrumentPill {
  order: 0;
}
.hedgePill {
  order: 1;
}
.entryPill {
  order: 2;
}
.exitPill {
  order: 3;
}
.pill {
  display: flex;
  gap: 7px;
  align-items: center;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  padding: 9px 11px;
  font-size: 14px;
  background: transparent;
  color: inherit;
  cursor: pointer;
  position: relative;
  overflow: visible;
}

.pill:hover {
  border-color: var(--color-border-strong);
}

/* Ensure controls are visible and usable on hover */
.pill select,
.pill input {
  cursor: pointer;
}

.pill select,
.pill input[type="range"],
.pill input[type="checkbox"] {
  font-size: 11px;
  background: #000;
  color: #fff;
  border: 1px solid var(--color-border-strong);
  border-radius: 4px;
  padding: 2px 6px;
  cursor: pointer;
  appearance: none;
  -webkit-appearance: none;
  -moz-appearance: none;
}

.pill select option,
.dropdown select option {
  background: var(--color-bg);
  color: var(--color-text);
}

/* In dropdowns, no borders on inner inputs */
.dropdown select {
  border: 1px solid rgba(255, 255, 255, 0.1);
  background: var(--color-bg);
  color: var(--color-text);
  padding: 6px 8px;
  width: 100%;
  margin-bottom: 4px;
  border-radius: 4px;
  appearance: none;
  -webkit-appearance: none;
  -moz-appearance: none;
  font-size: 12px;
  color-scheme: dark;
}

.dropdown .freq-toggle-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;
}

.pillLabel {
  color: #70767d;
  font-size: 14px;
  line-height: 1;
  white-space: nowrap;
}

.pillValue {
  color: #e8eaed;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
}

.pillValue.off {
  color: #565c63;
}

.dropdown {
  position: absolute;
  top: 100%;
  left: 0;
  min-width: 340px;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.5);
  background: #0a0b0e;
  padding: 10px;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.15);
  z-index: 10;
}



/* Ensure no inner borders on dropdown content */
.dropdown .freq-toggle-row,
.dropdown .freq-row__label,
.dropdown .freq-footer {
  border: none;
}

/* Base dropdown selects are styled via the .dropdown select rule above */

.entry-dropdown {
  min-width: 340px;
  background: #0f0f12;
  border: 1px solid rgba(255, 255, 255, 0.09);
  border-radius: 18px;
  padding: 10px;
  box-shadow:
    0 24px 60px -12px rgba(0, 0, 0, 0.8),
    0 0 0 1px rgba(255, 255, 255, 0.02);
}

.exit-dropdown {
  width: 340px;
  background: #0f0f12;
  border-color: rgba(255, 255, 255, 0.09);
  border-radius: 12px;
}

.exit-mode-choices {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  margin-top: 5px;
}

.exit-mode-choices .inst-choice {
  width: 100%;
  font: inherit;
}

.exit-mode-detail {
  margin-top: 12px;
}

.exit-mode-explanation {
  margin: 9px 2px 0;
  color: #8b9198;
  font-size: 11px;
  line-height: 1.45;
}

.exit-time-picker {
  margin-top: 8px;
}

.entry-picker {
  margin-top: 10px;
  background: transparent;
}

.entry-picker__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 14px;
  background: #131316;
  border: 1px solid rgba(255, 255, 255, 0.07);
  border-radius: 12px;
  margin: 2px 2px 8px;
}

.entry-picker__day {
  font-size: 13px;
  font-weight: 600;
  color: #e7e7ea;
}

.entry-picker__time {
  font-size: 12px;
  font-weight: 500;
  color: #71717a;
  font-variant-numeric: tabular-nums;
}

.hour-grid {
  display: grid;
  grid-template-columns: repeat(8, 1fr);
  gap: 2px;
  padding: 1px 1px 1px;
}

.hour-grid button {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 6px 0;
  background: #131316;
  color: #e7e7ea;
  border: 1px solid rgba(255, 255, 255, 0.07);
  border-radius: 4px;
  cursor: pointer;
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  transition:
    background 0.12s,
    border-color 0.12s;
}

.hour-grid button:hover {
  background: #1a1a1f;
  border-color: rgba(255, 255, 255, 0.16);
}

.hour-grid button.active {
  background: #f4f4f5;
  color: #0a0a0b;
  border-color: #f4f4f5;
  font-weight: 700;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.5);
}

.inst-field {
  background: transparent;
  border-radius: 0;
  padding: 0;
  margin-bottom: 16px;
}
.inst-field:last-child {
  margin-bottom: 0;
}

.inst-label {
  display: block;
  color: #70767d;
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.5px;
  text-transform: none;
  margin-bottom: 4px;
}

.inst-choices {
  display: flex;
  gap: 4px;
}

.side-choices {
  gap: 0;
}
.side-choices .inst-choice {
  font-family: inherit;
  flex: 1;
  border-radius: 0;
}
.side-choices .inst-choice:first-child {
  border-radius: 3px 0 0 3px;
}
.side-choices .inst-choice:last-child {
  border-radius: 0 3px 3px 0;
  border-left: none;
}
.side-choices .inst-choice + .inst-choice {
  margin-left: -1px;
}

.delta-choices {
  gap: 0;
}
.delta-choices .inst-choice {
  font-family: inherit;
  flex: 1;
  border-radius: 0;
}
.delta-choices .inst-choice:first-child {
  border-radius: 3px 0 0 3px;
}
.delta-choices .inst-choice:last-child {
  border-radius: 0 3px 3px 0;
  border-left: none;
}
.delta-choices .inst-choice + .inst-choice {
  margin-left: -1px;
}

.weekday-choices .inst-choice {
  font-size: 10px;
  padding: 4px 2px;
}

.exit-day-choices {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px;
}

.exit-day-choices .inst-choice {
  width: 100%;
  font: inherit;
}

.inst-choice {
  font-family: inherit;
  flex: 1;
  text-align: center;
  padding: 5px 6px;
  font-size: 11px;
  background: #0a0b0e;
  color: #e8eaed;
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: 3px;
  cursor: pointer;
  transition: all 0.1s;
  user-select: none;
}

.inst-choice:hover:not(.is-disabled) {
  background: #111114;
  border-color: rgba(255, 255, 255, 0.3);
}

.inst-choice.active {
  background: #7dd3fc;
  color: #000;
  border-color: #7dd3fc;
  font-weight: 500;
}

.inst-choice.is-disabled {
  opacity: 0.45;
  cursor: not-allowed;
  background: #0a0b0e;
}

/* Frequency Dropdown Menu styles from spec */
.freq-menu {
  position: relative;
  font-family: var(
    --font,
    "Inter Tight",
    -apple-system,
    BlinkMacSystemFont,
    "Segoe UI",
    sans-serif
  );
  -webkit-font-smoothing: antialiased;
  width: auto;
}

.freq-trigger {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  padding: 7px 13px;
  background: var(--surface, #131316);
  border: 1px solid var(--border, rgba(255, 255, 255, 0.09));
  border-radius: 8px;
  color: var(--text, #f4f4f5);
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition:
    background 0.15s,
    border-color 0.15s;
  min-width: 120px;
}
.freq-trigger:hover {
  background: var(--surface-hover, #1a1a1f);
  border-color: var(--border-hover, rgba(255, 255, 255, 0.14));
}
.freq-trigger__lead {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
}
.freq-trigger__dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #7dd3fc;
  box-shadow: 0 0 6px #7dd3fc;
}

.freq-panel {
  position: absolute;
  top: 100%;
  left: 0;
  margin-top: 4px;
  background: var(--panel, #0f0f12);
  border: 1px solid var(--border, rgba(255, 255, 255, 0.09));
  border-radius: 18px;
  padding: 8px;
  box-shadow:
    0 24px 60px -12px rgba(0, 0, 0, 0.8),
    0 0 0 1px rgba(255, 255, 255, 0.02);
  z-index: 10;
  min-width: 220px;
}
.freq-menu[data-open="false"] .freq-panel {
  display: none;
}

.freq-row {
  padding: 12px 10px 10px;
  border-radius: 12px;
  transition: background 0.15s;
}
.freq-row:hover {
  background: var(--row-hover, rgba(255, 255, 255, 0.02));
}
.freq-row__label {
  display: block;
  margin-bottom: 12px;
  color: var(--text-2, #e7e7ea);
  font-size: 12px;
  font-weight: 600;
}

.freq-slider {
  -webkit-appearance: none;
  -moz-appearance: none;
  appearance: none;
  width: 100%;
  height: 22px;
  background: transparent;
  outline: none;
  border: none;
  box-shadow: none;
  cursor: pointer;
  --pct: 32%;
}
.freq-slider::-webkit-slider-runnable-track {
  height: 6px;
  border-radius: 99px;
  background: linear-gradient(
    to right,
    var(--fill, #f4f4f5) 0 var(--pct),
    var(--track, #2b2b30) var(--pct) 100%
  );
}
.freq-slider::-moz-range-track {
  height: 6px;
  border-radius: 99px;
  background: var(--track, #2b2b30);
}
.freq-slider::-moz-range-progress {
  height: 6px;
  border-radius: 99px;
  background: var(--fill, #f4f4f5);
}
.freq-slider::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 14px;
  height: 14px;
  margin-top: -4px;
  border-radius: 50%;
  border: none;
  background: var(--handle, #ffffff);
  box-shadow:
    0 1px 4px rgba(0, 0, 0, 0.5),
    0 0 0 1px rgba(0, 0, 0, 0.06);
}
.freq-slider::-moz-range-thumb {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  border: none;
  background: var(--handle, #ffffff);
  box-shadow:
    0 1px 4px rgba(0, 0, 0, 0.5),
    0 0 0 1px rgba(0, 0, 0, 0.06);
}

.freq-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 10px;
}
.freq-footer__edge {
  color: var(--text-muted, #71717a);
  font-size: 11px;
  font-weight: 500;
}
.freq-footer__value {
  padding: 4px 10px;
  background: var(--surface-hover, #1a1a1f);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 8px;
  color: var(--text, #f4f4f5);
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.hedge-mode-choices { display: flex; gap: 6px; margin-bottom: 14px; }
.hedge-mode-choices button { flex: 1; border: 1px solid #444; border-radius: 5px; background: #222; color: #bbb; padding: 7px; cursor: pointer; font: inherit; }
.hedge-mode-choices button.active { border-color: #7dd3fc; color: #7dd3fc; }
.hedge-mode-choices button:disabled { opacity: 0.5; cursor: not-allowed; }
.hedge-model-note { max-width: 250px; color: #aaa; font-size: 11px; line-height: 1.5; margin: 12px 0 0; }

/* More padding below toggle and slider */
.freq-toggle-row {
  margin-bottom: 16px;
}

.freq-row .freq-slider {
  margin-bottom: 8px;
}

/* Nice round toggle switch */
.toggle-switch {
  position: relative;
  display: inline-block;
  width: 36px;
  height: 20px;
}

.toggle-switch input {
  opacity: 0;
  width: 0;
  height: 0;
}

.toggle-slider {
  position: absolute;
  cursor: pointer;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background-color: #333;
  border-radius: 20px;
  transition: 0.3s;
  border: 1px solid rgba(255, 255, 255, 0.2);
}

.toggle-slider:before {
  position: absolute;
  content: "";
  height: 14px;
  width: 14px;
  left: 2px;
  bottom: 2px;
  background-color: white;
  border-radius: 50%;
  transition: 0.3s;
}

.toggle-switch input:checked + .toggle-slider {
  background-color: #7dd3fc;
  border-color: #7dd3fc;
}

.toggle-switch input:checked + .toggle-slider:before {
  transform: translateX(16px);
}

/* Grey out slider when hedging is off */
.freq-slider:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.freq-slider:disabled::-webkit-slider-thumb {
  background: #666;
}

.freq-slider:disabled::-moz-range-thumb {
  background: #666;
}

.spacer {
  flex: 1;
}

.segmented {
  display: flex;
  align-items: center;
  height: 38px;
  flex: none;
  box-sizing: border-box;
  background: rgba(255, 255, 255, 0.05);
  border-radius: 8px;
  padding: 2px;
}

.segment {
  border: 0;
  background: transparent;
  font-family: inherit;
  font-size: 15px;
  font-weight: 600;
  color: #70767d;
  height: 34px;
  padding: 0 13px;
  line-height: 1;
  border-radius: 6px;
  cursor: pointer;
}

.segment.active {
  background: rgba(255, 255, 255, 0.1);
  color: #e8eaed;
}

.viewMenu {
  position: relative;
  height: 34px;
}

.viewMenuTrigger {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
}

.viewMenuTrigger svg {
  color: #70767d;
  transition: transform 120ms ease;
}

.viewMenu:hover .viewMenuTrigger svg,
.viewMenu:focus-within .viewMenuTrigger svg {
  transform: rotate(180deg);
}

.viewDropdown {
  position: absolute;
  top: 100%;
  right: 0;
  width: 184px;
  padding-top: 8px;
  visibility: hidden;
  opacity: 0;
  pointer-events: none;
  transform: translateY(-3px);
  transition:
    opacity 100ms ease,
    transform 100ms ease,
    visibility 100ms;
  z-index: 30;
}

.viewMenu:hover .viewDropdown,
.viewMenu:focus-within .viewDropdown {
  visibility: visible;
  opacity: 1;
  pointer-events: auto;
  transform: translateY(0);
}

.viewDropdownSurface {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 5px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 8px;
  background: #0f0f12;
  box-shadow: 0 16px 38px rgba(0, 0, 0, 0.58);
}

.viewDropdown button {
  width: 100%;
  padding: 8px 10px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: #8b9198;
  font: inherit;
  font-size: 11px;
  font-weight: 500;
  text-align: left;
  cursor: pointer;
}

.viewDropdown button:hover,
.viewDropdown button:focus-visible {
  background: rgba(255, 255, 255, 0.06);
  color: #e8eaed;
  outline: none;
}

.viewDropdown button.active {
  background: rgba(255, 255, 255, 0.1);
  color: #e8eaed;
}

.sweepHeader {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  min-height: 44px;
  padding: 0 4px 5px;
}

.sweepHeader .chartTitle,
.sweepHeader .chartSubtitle {
  text-align: left;
}

.sweepHeader .chartTitle {
  font-size: 17px;
}
.sweepHeader .chartSubtitle {
  font-size: 15px;
}

.sweepControls {
  display: flex;
  align-items: center;
  gap: 8px;
}

.sweepDimensionControl {
  display: flex;
  align-items: center;
  height: 30px;
  box-sizing: border-box;
  padding: 2px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 7px;
  background: #0d0e11;
}

.sweepDimensionControl button {
  height: 24px;
  box-sizing: border-box;
  border: 0;
  border-radius: 5px;
  padding: 0 11px;
  background: transparent;
  color: #747a82;
  font:
    500 12px/1 "Helvetica Neue",
    Helvetica,
    -apple-system,
    sans-serif;
  cursor: pointer;
  transition:
    background 0.12s,
    color 0.12s,
    border-color 0.12s;
}

.sweepDimensionControl button:hover:not(:disabled) {
  color: #d8dadd;
  background: rgba(255, 255, 255, 0.045);
}

.sweepDimensionControl button.active {
  color: #f0f1f2;
  background: rgba(255, 255, 255, 0.1);
}

.sweepDimensionControl button:disabled {
  cursor: default;
  opacity: 0.5;
}

.sweepPanel {
  --sweep-plot-height: 38vw;
  --sweep-column-gap: clamp(16px, 3vw, 52px);
  flex: 1;
  display: grid;
  grid-template-rows: minmax(0, 1fr) auto auto;
  gap: 4px;
  min-width: 0;
  min-height: 0;
  width: min(94%, 1920px);
  max-height: calc(var(--sweep-plot-height) + 92px);
  margin: auto;
}
.sweepPanel:has(.petalLayout) { --sweep-plot-height: 21vw; }
.sweepStage {
  display: grid;
  grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
  gap: var(--sweep-column-gap);
  align-items: center;
  min-width: 0;
  min-height: 0;
}
.sweepStage > :deep(.sweepChartLayout),
.sweepStage > .sweepPnlCurve {
  height: min(100%, var(--sweep-plot-height));
  min-width: 0;
}
.sweepStage :deep(.sweepChartCanvas),
.sweepStage :deep(.sweepChartCanvas svg) {
  height: 100%;
}
.sweepEmpty {
  display: grid;
  grid-column: 1 / -1;
  align-self: stretch;
  place-items: center;
  padding: 16px;
  color: #666c73;
  font-size: 13px;
  text-align: center;
}
.sweepEmpty.error { color: #d99595; }
.sweepFooter { width: calc((100% - var(--sweep-column-gap)) * .4); min-width: 0; }
.sweepFooter :deep(.colorScale) { flex: 0 1 280px; }
.sweepPerformance {
  color: #626870;
  font-size: 10px;
  line-height: 14px;
  text-align: right;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
}

.configCluster {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  min-width: 0;
}

.modeToggle button,
.field select,
.runButton {
  height: 36px;
  border: 1px solid #35353a;
  border-radius: 6px;
  background: #111114;
  color: #f4f4f5;
  font: inherit;
  outline: none;
}

.modeToggle {
  display: inline-flex;
  gap: 4px;
  padding: 3px;
  border: 1px solid #303035;
  border-radius: 8px;
  background: #0d0d10;
}

.modeToggle button {
  height: 30px;
  padding: 0 13px;
  border: 0;
  background: transparent;
  color: #a6a6ad;
  cursor: pointer;
  font-weight: 600;
}

.modeToggle button.active {
  background: #c7ddff;
  color: #163f7d;
}

.main {
  flex: 1;
  display: flex;
  align-items: stretch;
  gap: 8px;
  padding: 14px 44px 16px 20px;
  min-height: 0;
  height: 0; /* allow flex child to grow */
}

.metricsColumn {
  display: flex;
  flex-direction: column;
  gap: 38px;
  width: 194px;
  flex: none;
  padding-top: 54px;
}

.metric {
  position: relative;
  cursor: default;
  display: flex;
  flex-direction: column;
  gap: 5px;
  white-space: nowrap;
  background: transparent;
  border: none;
  padding: 0;
  min-height: auto;
}

.metricTooltip {
  position: absolute;
  top: 0;
  left: calc(100% + 8px);
  z-index: 100;
  width: 280px;
  max-width: calc(100vw - 220px);
  padding: 10px 12px;
  border: 1px solid #343941;
  border-radius: 6px;
  background: #181c22;
  box-shadow: 0 4px 16px #0006;
  color: #e8eaed;
  font-size: 12px;
  line-height: 1.5;
  white-space: normal;
  pointer-events: none;
  visibility: hidden;
  opacity: 0;
}

.metric:hover .metricTooltip,
.metric:focus-visible .metricTooltip {
  visibility: visible;
  opacity: 1;
}

.metric:focus-visible {
  outline: 1px solid #70767d;
  outline-offset: 4px;
}

.metricValue {
  font-size: 28px;
  font-weight: 300;
  line-height: 1.2;
  letter-spacing: -0.3px;
  color: #e8eaed;
}

.metricValue.maxdd {
  color: #9aa0a6;
}

.metricLabel {
  font-size: 15px;
  letter-spacing: 1.2px;
  text-transform: none;
  color: #70767d;
}

.chartColumn {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 20px;
  min-height: 0;
}

.backtestReturn { display: flex; flex: none; justify-content: center; padding: 0 0 8px; }
.backtestReturn button { border: 0; background: transparent; color: #898e97; font: inherit; font-size: 11px; padding: 8px 16px; cursor: pointer; opacity: 0; transition: opacity 180ms ease, color 120ms ease; }
.backtestReturn:hover button, .backtestReturn:focus-within button { opacity: 1; }
.attributionView .backtestReturn button, .bootstrapView .backtestReturn button { opacity: 1; }
.backtestReturn button:hover, .backtestReturn button:focus-visible { color: #f1f2f5; }
.backtestReturn button:focus-visible { outline: 1px solid #898e97; outline-offset: 2px; }
@media(hover: none), (pointer: coarse) { .backtestReturn button { opacity: 1; } }
@media(prefers-reduced-motion: reduce) { .backtestReturn button { transition: none; } }

.chartHeader {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 7px;
  flex: none;
  text-align: center;
}

.chartTitle {
  width: 100%;
  text-align: center;
  font-size: 19px;
  font-weight: 600;
  letter-spacing: -0.3px;
  color: #e8eaed;
}

.chartSubtitle {
  font-size: 18px;
  line-height: 1.35;
  color: #70767d;
}

.chartSourceSubtitle {
  font-size: 18px;
  line-height: 1.35;
  color: #70767d;
}

.chartTitleRow {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  padding: 0 36px;
}

.backButton {
  position: absolute;
  left: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 6px;
  background: transparent;
  color: #70767d;
  cursor: pointer;
  transition: all 0.1s;
}

.backButton:hover {
  color: #7dd3fc;
  border-color: rgba(125, 211, 252, 0.3);
  background: rgba(255, 255, 255, 0.03);
}

.saveButton {
  flex: none;
  font-size: 11px;
  font-weight: 600;
  padding: 3px 9px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 4px;
  background: transparent;
  color: #70767d;
  cursor: pointer;
  transition: all 0.1s;
}

.saveButton:hover {
  color: #7dd3fc;
  border-color: rgba(125, 211, 252, 0.3);
  background: rgba(255, 255, 255, 0.03);
}

.topSaveButton {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 38px;
  box-sizing: border-box;
  padding: 0;
  border-radius: 6px;
}

.topSaveButton svg {
  width: 18px;
  height: 18px;
}

.topActions {
  flex: none;
  display: flex;
  align-items: center;
  gap: 7px;
}

.saveButton:disabled {
  opacity: 0.4;
  cursor: default;
}

.cycleDetailState {
  flex: 1;
  display: grid;
  place-items: center;
  color: #70767d;
  font-size: 13px;
}

.cycleDetailState.error {
  color: #f87171;
}

.strategyHeader {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 18px;
  min-width: 0;
  margin-bottom: 18px;
}

.strategyHeader p,
.strategyHeader h2 {
  margin: 0;
  letter-spacing: 0;
}

.strategyHeader p {
  flex: 0 0 auto;
  color: #8d8d96;
  font-size: 12px;
  font-weight: 700;
  text-transform: none;
}

.strategyHeader h2 {
  min-width: 0;
  color: #f5f5f7;
  font-size: 20px;
  font-weight: 650;
  line-height: 1.25;
  text-align: right;
}

.chartPanel {
  width: 100%;
  min-height: 620px;
  margin-bottom: 20px;
  padding: 12px;
  border: 1px solid #23232a;
  border-radius: 8px;
  background: #08080a;
}

.status {
  display: flex;
  min-height: 520px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: #a6a6ad;
  text-align: center;
}

.status strong {
  color: #f4f4f5;
  font-size: 16px;
  font-weight: 650;
}

.status.error strong {
  color: #ff6b7a;
}

.runFacts {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}

.runFacts span {
  min-height: 34px;
  padding: 8px 12px;
  border: 1px solid #2c2c31;
  border-radius: 6px;
  color: #d2d2d8;
  background: #101014;
  font-size: 13px;
}

.positive {
  color: #66d38f;
}

.negative {
  color: #e46578;
}

@media (max-width: 1280px) {
  .topBar {
    padding-inline: 16px;
    gap: 12px;
  }

  .configPills {
    gap: 6px;
  }

  .pill {
    gap: 5px;
    padding: 6px 9px;
    font-size: 11px;
  }

  .pillLabel {
    font-size: 12px;
  }

  .segment {
    padding-inline: 10px;
  }
}

@media (max-width: 1080px) {
  .topBar {
    padding-inline: 12px;
    gap: 8px;
  }

  .divider {
    display: none;
  }

  .configPills {
    gap: 4px;
  }

  .pill {
    gap: 4px;
    padding: 5px 7px;
    font-size: 10px;
  }

  .pillLabel {
    font-size: 11px;
  }

  .segment {
    padding-inline: 8px;
  }
}

@media (max-width: 960px) {
  .app { height: auto; min-height: 100dvh; }
  .topBar { height: auto; min-height: 64px; flex-wrap: wrap; padding: 10px 12px; }
  .configPills { order: 4; width: 100%; flex-wrap: wrap; gap: 8px; }
  .pill { font-size: 12px; padding: 10px; }
  .pillLabel { font-size: 12px; }
  .main { height: auto; flex-direction: column; padding: 20px 12px; gap: 24px; }
  .metricsColumn { position: relative; width: 100%; flex-direction: row; flex-wrap: wrap; gap: 20px 28px; padding-top: 0; }
  .metricValue { font-size: 24px; }
  .metricLabel { font-size: 10px; }
  .metric { position: static; }
  .metricTooltip { left: 0; top: 100%; max-width: calc(100vw - 24px); }
  .chartColumn { flex: auto; min-height: 480px; }
  .chartTitle { font-size: 17px; }
  .chartSubtitle, .chartSourceSubtitle { font-size: 13px; }
  .dropdown { min-width: min(340px, calc(100vw - 24px)); max-width: calc(100vw - 24px); }
  .hedgePill .dropdown, .exitPill .dropdown { left: auto; right: 0; }

  .header {
    align-items: flex-start;
    flex-direction: column;
    padding: 16px;
  }

  .configCluster {
    width: 100%;
    justify-content: flex-start;
  }

  .workspace {
    grid-template-columns: 1fr;
  }

  .rail {
    min-height: auto;
    border-right: 0;
    border-bottom: 1px solid #26262a;
  }

  .strategyHeader {
    align-items: stretch;
    flex-direction: column;
  }

  .strategyHeader h2 {
    text-align: left;
  }

  .chartPanel {
    padding: 10px;
  }
}
/* The shared toolbar is intentionally quiet; interactive states reveal targets. */
.topBar { --toolbar-inline-padding: 34px; padding: 0 var(--toolbar-inline-padding); gap: 22px; border-bottom: 0; height: 64px; }
.configPills { gap: 28px; align-items: center; }
.pill { border-color: transparent; border-radius: 5px; padding: 8px 5px; gap: 8px; transition: background 120ms, color 120ms; }
.pill:hover, .pill:focus-visible, .pill[aria-expanded="true"] { background: #ffffff08; border-color: transparent; outline: none; }
.pill:focus-visible { outline: 1px solid #767c86; outline-offset: 3px; }
.pillLabel { color: #898e97; font-size: 14px; }
.pillValue { font-size: 14px; font-weight: 400; }
.instrumentPill { min-width: 0; }
.segmented { background: transparent; padding: 0; gap: 8px; }
.segment { font-weight: 400; font-size: 14px; padding-inline: 10px; transition: background 120ms, color 120ms; }
.segment.active { background: transparent; color: #f0f1f3; }
.segment:hover, .segment:focus-visible { background: #ffffff08; color: #f0f1f3; }
.viewDropdown { visibility: visible; opacity: 1; pointer-events: auto; transform: none; }
.topSaveButton { border-color: transparent; width: 30px; height: 32px; color: #898e97; }
.topSaveButton:hover { border-color: transparent; background: #ffffff08; color: #f0f1f3; }
.topActions { gap: 14px; }
.dropdown { top: calc(100% + 8px); }
.liveRun .main { flex-direction: column; padding: 0 62px 42px; gap: 16px; }
.liveRun .metricsColumn { display: none; }
.liveRun .chartColumn { position: relative; gap: 0; }
.chartContext { display: flex; justify-content: space-between; gap: 16px; font-size: 10px; line-height: 1.4; color: #626974; padding: 8px 74px 0; }
.updatingState { position: absolute; top: 0; right: 32px; color: #a0a7b1; font-size: 11px; z-index: 2; }
@media(max-width: 1280px) {
  .topBar { --toolbar-inline-padding: 22px; gap: 14px; }
  .configPills { gap: 16px; }
  .pill { padding: 8px 3px; }
  .pillLabel, .pillValue { font-size: 12px; }
  .segment { font-size: 13px; padding-inline: 7px; }
  .segmented { gap: 2px; }
  .topActions { gap: 6px; }
}
@media(max-width: 1080px) {
  .topBar { height: auto; min-height: 64px; flex-wrap: wrap; padding: 14px var(--toolbar-inline-padding); gap: 10px; }
  .configPills { flex-wrap: wrap; }
}
@media(max-width: 960px) {
  .configPills { order: 0; width: 100%; gap: 10px 18px; }
  .topBar .spacer { display: none; }
  .segmented { margin-right: auto; }
  .liveRun .main { padding: 0 22px 28px; gap: 8px; }
  .liveRun .chartColumn { min-height: 460px; height: 60dvh; flex: none; }
  .chartContext { padding-inline: 28px; flex-wrap: wrap; gap: 3px; }
  .updatingState { right: 0; }
}
@media(max-width: 600px) {
  .instrumentPill { flex-basis: 100%; }
  .instrumentTrigger .pillValue { font-size: 14px; }
  .pillLabel, .pillValue { font-size: 12px; }
  .liveRun .main { padding-inline: 16px; }
  .liveRun .chartColumn { min-height: 400px; }
  .chartContext { font-size: 9px; }
  .dropdown { max-width: calc(100vw - 44px); min-width: min(340px, calc(100vw - 44px)); }
  .configPills { position: relative; }
  .configPills .pill { position: static !important; }
  .configPills .dropdown { left: 0; right: auto; top: calc(100% + 8px); }
}
@media(prefers-reduced-motion: reduce) { .pill, .segment { transition: none; } }

/* The card is teleported outside these layers and remains sharp and bright. */
.topBar, .main { transition: filter 160ms ease; }
.cycleCardOpen > .topBar, .cycleCardOpen > .main { filter: blur(1px) brightness(.6); }
@media(prefers-reduced-motion: reduce) { .topBar, .main { transition: none; } }
.app.sweepView {
  height: 100dvh;
  min-height: 0;
}
.sweepView .main { height: 0; flex: 1; padding: 4px 16px 12px; }
.sweepView .chartColumn { flex: 1; gap: 4px; min-height: 0; }
@media (max-width: 700px) {
  .app.sweepView { height: auto; min-height: 100dvh; }
  .sweepView .main { height: auto; }
  .sweepPanel { grid-template-rows: auto auto auto; width: 100%; max-height: none; margin: 0; }
  .sweepStage { grid-template-columns: minmax(0, 1fr); }
  .sweepStage > :deep(.sweepChartLayout) { height: min(82vw, 420px); }
  .sweepStage > .sweepPnlCurve { height: 250px; }
  .sweepEmpty { min-height: 160px; }
  .sweepFooter { width: 100%; }
}
.sweepVariableToolbar { display: flex; flex: none; justify-content: center; align-items: center; flex-wrap: wrap; gap: 12px; min-height: 32px; }
.sweepVariableToolbar button { font: inherit; font-size: 14px; color: #989da7; border: 0; background: transparent; padding: 6px 8px; cursor: pointer; border-radius: 4px; transition: color 120ms ease; }
.sweepVariableToolbar button.active, .sweepVariableToolbar button:hover:not(:disabled) { color: #f1f2f5; }
.sweepVariableToolbar button:focus-visible { outline: none; background: #ffffff0d; color: #f1f2f5; }
.sweepVariableToolbar button:disabled { cursor: default; opacity: .5; }
@media(max-width: 600px) { .sweepVariableToolbar { gap: 4px; } .sweepVariableToolbar button { font-size: 12px; padding-inline: 6px; } }
@media(prefers-reduced-motion: reduce) { .sweepVariableToolbar button { transition: none; } }
@media(max-width: 600px) { .sweepView .main { padding-inline: 8px; } }
.attributionView .main { padding: 24px 36px 18px; gap: 0; }
.attributionView .chartColumn { gap: 0; }
@media(max-width: 960px) {
  .app.attributionView { height: auto; min-height: 100dvh; }
  .attributionView .main { padding: 20px 16px; }
  .attributionView .chartColumn { height: max(600px, calc(100dvh - 160px)); }
}
.bootstrapView .main { padding: 24px 36px 18px; }
.bootstrapView .chartColumn { width: 100%; gap: 0; }
@media(max-width: 960px) { .bootstrapView .main { padding: 20px 16px; } }
@media (min-width: 961px) {
  .app.bootstrapView { height: 100dvh; min-height: 0; }
  .bootstrapView .main { flex: 1; height: 0; min-height: 0; padding: 24px 36px 18px; }
  .bootstrapView .chartColumn { flex: 1; min-height: 0; gap: 12px; }
}
/* Keep the cards inside the toolbar's edges as the pills wrap. */
.topBar { --toolbar-menu-gutter: 16px; position: relative; z-index: 30; background: var(--color-bg); }
.topBar .configPills { position: static; }
.toolbarField { padding: 14px 8px; margin: -14px -8px; }
.periodPill { min-width: 0; margin-inline-start: auto; }
.toolbarTrigger { position: relative; display: flex; align-items: center; gap: 8px; max-width: 100%; overflow: visible; white-space: nowrap; padding: 8px 5px; border: 0; background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.toolbarTrigger .pillLabel { flex-shrink: 0; }
.toolbarTrigger .pillValue { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.instrumentTrigger .pillValue { font-weight: 650; }
.toolbarTrigger:hover .pillLabel, .toolbarTrigger[aria-expanded="true"] .pillLabel { color: #f1f2f5; }
.toolbarTrigger:focus-visible { outline: 1px solid #898e97; outline-offset: 4px; }
.toolbarChoices {
  --toolbar-menu-width: min(var(--toolbar-menu-preferred-width, 460px), 100% - 2 * var(--toolbar-menu-gutter));
  --toolbar-menu-offset: 3px;
  --toolbar-menu-max-height: calc(100dvh - 100% - var(--toolbar-menu-offset) - var(--toolbar-menu-gutter));
  position: absolute;
  z-index: 2;
  top: calc(100% + var(--toolbar-menu-offset));
  left: clamp(var(--toolbar-menu-gutter), var(--toolbar-menu-anchor), 100% - var(--toolbar-menu-gutter) - var(--toolbar-menu-width));
  width: max-content;
  max-width: var(--toolbar-menu-width);
  min-height: min(clamp(140px, 18dvh, 172px), var(--toolbar-menu-max-height));
  max-height: var(--toolbar-menu-max-height);
  padding: 18px clamp(14px, 3.6vw, 22px);
  border: 1px solid var(--color-border);
  border-radius: 6px;
  background: var(--color-surface);
  box-shadow: 0 8px 24px rgb(0 0 0 / 48%);
  overflow-y: auto;
  cursor: default;
}
#instrument-choices { --toolbar-menu-preferred-width: 410px; }
#instrument-choices .inst-choices {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px;
}
#instrument-choices .maturity-choices { grid-template-columns: repeat(4, minmax(0, 1fr)); }
#instrument-choices .calendar-maturities { grid-template-columns: repeat(2, minmax(0, 1fr)); }
#instrument-choices .delta-choices { grid-template-columns: repeat(3, minmax(0, 1fr)); }
#instrument-choices .inst-choice {
  padding: 5px 6px;
  text-align: center;
  white-space: normal;
}
#instrument-choices .inst-choice:focus-visible { outline-offset: 0; }
#entry-choices, #hedge-choices { --toolbar-menu-preferred-width: 500px; }
#instrument-choices, #hedge-choices, #entry-choices { width: var(--toolbar-menu-width); }
#entry-choices .inst-field + .inst-field { margin-top: 20px; }
.toolbarChoices .inst-choices.entryWeekdays {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  column-gap: 4px;
}
.toolbarChoices .inst-field.rollInterval { margin-top: 20px; }
.rollDayRows { display: grid; gap: 6px; }
.toolbarChoices .inst-field { display: grid; grid-template-columns: 102px minmax(0, 1fr); align-items: baseline; gap: 6px 18px; margin: 0; }
.toolbarChoices .inst-field + .inst-field { margin-top: 12px; }
.toolbarChoices .inst-label { margin: 0; color: #898e97; font-size: 12px; font-weight: 400; letter-spacing: 0; }
.toolbarChoices .inst-choices { display: flex; flex-wrap: wrap; gap: 4px 18px; width: auto; overflow: visible; border: 0; border-radius: 0; }
.toolbarChoices .inst-choices .inst-choice { display: inline-block; flex: none; margin: 0; padding: 5px 0; border: 0; border-radius: 0; background: transparent; color: #858c97; box-shadow: none; font: inherit; font-size: 13px; font-weight: 400; line-height: 1.5; text-align: left; white-space: nowrap; transition: color 120ms ease; }
.toolbarChoices .inst-choice.active, .toolbarChoices .inst-choice:hover:not(:disabled), .toolbarChoices .inst-choice:focus-visible { color: #f1f2f5; background: transparent; }
.toolbarChoices .inst-choice:focus-visible { outline: 1px solid #898e97; outline-offset: 4px; }
.toolbarChoices .inst-choice:disabled { opacity: .35; cursor: default; }
.toolbarChoices.periodChoices {
  left: auto;
  right: min(var(--toolbar-inline-padding), 100% - var(--toolbar-menu-gutter) - var(--toolbar-menu-width));
  width: var(--toolbar-menu-width);
  color-scheme: dark;
}
.periodSliderGroup {
  --thumb-size: 28px;
  --slider-inset: calc(var(--thumb-size) / 2);
  margin-top: 14px;
}
.periodSpanRow {
  position: relative;
  height: 16px;
  margin-inline: var(--slider-inset);
}
.periodSpan {
  position: absolute;
  left: calc((var(--range-start, 0%) + var(--range-end, 0%)) / 2);
  transform: translateX(-50%);
  color: #b6bac2;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.periodDates {
  position: relative;
  margin-top: 6px;
  margin-inline: var(--slider-inset);
  height: 16px;
  color: #b6bac2;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.periodCoverageStart {
  position: absolute;
  left: 0;
  transform: translateX(calc(-1 * var(--slider-inset)));
  color: #6c727c;
  white-space: nowrap;
}
.periodDateStart, .periodDateEnd {
  position: absolute;
  transform: translateX(-50%);
  color: #f1f2f5;
  white-space: nowrap;
}
.periodDateStart { left: var(--range-start, 0%); }
.periodDateEnd { left: var(--range-end, 100%); }
.periodSlider {
  --thumb-size: 28px;
  position: relative;
  height: var(--thumb-size);
}
.periodSlider::before {
  content: "";
  position: absolute;
  inset-inline: calc(var(--thumb-size) / 2);
  top: calc(50% - 1px);
  height: 2px;
  background: linear-gradient(to right, #353940 var(--range-start, 0%), #aeb3bc 0 var(--range-end, 0%), #353940 0);
}
.periodSlider input {
  appearance: none;
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  background: transparent;
  pointer-events: none;
  --thumb-background: radial-gradient(circle, #e6e9ef 0 5px, transparent 5.5px);
}
.periodSlider input:focus, .periodSlider input:active { z-index: 1; }
.periodSlider input:focus-visible { outline-offset: 2px; }
.periodSlider input:disabled { --thumb-background: none; }
.periodSlider input::-webkit-slider-runnable-track { height: var(--thumb-size); background: transparent; }
.periodSlider input::-moz-range-track { height: var(--thumb-size); background: transparent; }
.periodSlider input::-webkit-slider-thumb {
  appearance: none;
  width: var(--thumb-size);
  height: var(--thumb-size);
  background: var(--thumb-background);
  cursor: ew-resize;
  pointer-events: auto;
}
.periodSlider input::-moz-range-thumb {
  width: var(--thumb-size);
  height: var(--thumb-size);
  border: 0;
  background: var(--thumb-background);
  cursor: ew-resize;
  pointer-events: auto;
}
@media (pointer: coarse) {
  .periodPresets .inst-choice { min-height: 44px; }
}
.toolbarChoices-enter-active { transition: opacity 140ms ease; }
.toolbarChoices-leave-active { transition: opacity 180ms ease; }
.toolbarChoices-enter-from, .toolbarChoices-leave-to { opacity: 0; }
.toolbarChoices-leave-active { pointer-events: none; }
@media(prefers-reduced-motion: reduce) { .toolbarChoices-enter-active, .toolbarChoices-leave-active, .toolbarChoices .inst-choice { transition: none; } }
.toolbarChoices .inst-choices.hourChoices { display: grid; grid-template-columns: repeat(6, max-content); gap: 4px 12px; }
#entry-choices .hourChoices, #hedge-choices .hourChoices { column-gap: min(20px, 6%); }
@media(max-width: 500px) {
  .toolbarChoices .inst-field { grid-template-columns: minmax(0, 1fr); }
  .toolbarChoices .inst-choices { column-gap: 14px; }
}
</style>
