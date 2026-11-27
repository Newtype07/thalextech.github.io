<script setup>
import { computed, onMounted, reactive, ref, watch } from "vue";
import CycleDetailChart from "./components/CycleDetailChart.vue";
import FairValueDistributionPanel from "./components/FairValueDistributionPanel.vue";
import GreekPnlChart from "./components/GreekPnlChart.vue";
import HedgePerformanceChart from "./components/HedgePerformanceChart.vue";
import IvRvChart from "./components/IvRvChart.vue";
import StyledSelectMenu from "./components/StyledSelectMenu.vue";
import VarianceStandardizedVrHeatmap from "./components/VarianceStandardizedVrHeatmap.vue";
import VarianceRatioDashboard from "./components/VarianceRatioDashboard.vue";
import WeekdayHourHeatmap from "./components/WeekdayHourHeatmap.vue";
import WeekdayRvBoxplot from "./components/WeekdayRvBoxplot.vue";
import SweepResultsChart from "./components/SweepResultsChart.vue";
import RunHeadlineMetrics from "./components/RunHeadlineMetrics.vue";
import { equityDrawdown } from "./lib/equityDrawdown.js";
import WeeklyBacktestChart from "./components/WeeklyBacktestChart.vue";
import {
  hasWorkerDataset,
  runAttributionInWorker,
  runSingleInWorker,
  runSweepInWorker,
} from "./lib/backtestWorkerClient.js";
import { loadThalexHistory } from "./lib/thalexParquet.js";
import { isUnderlyingHoldingStructure } from "./lib/underlyingHolding.js";
import { getUnderlying, UNDERLYING_OPTIONS } from "./lib/underlyings.js";
import { buildDailyPnlRows } from "./lib/dailyPnl.js";
import {
  buildIvRvChartRows,
  buildHourlyIvHeatmap,
  buildHourlyIvRows,
  buildHourlyIvWeekdayGroups,
  buildHourlyParkinsonRows,
  buildHourlyRvHeatmap,
  buildHourlyRvWeekdayGroups,
  loadIvRvHistory,
  summarizeIvRvRows,
  summarizeRvWeekdayGroups,
} from "./lib/ivRv.js";
import { blackScholesPrice } from "./lib/optionPricing.js";
import { computeZeroMtmContours } from "./lib/zeroMtmContours.js";
import { buildWeeklyPnlCsv, downloadCsv } from "./lib/weeklyPnlCsv.js";
import {
  buildForwardVarianceRatioSeasonality,
  calculateVarianceRatioDashboard,
  RETURN_ADJUSTMENT,
} from "./lib/serialCorrelation.js";
import {
  DEFAULT_BACKTEST_CONFIG,
  buildCycleDetail,
  computeMaxDrawdown,
  computeBreakEvens,
  normalizeBacktestConfig,
  prepareCycleDetailData,
  requiredQuoteDteDays,
} from "./lib/weeklyStraddleBacktest.js";

import { hoursForConfig } from "./lib/backtestContract.js";
import { MATURITY_OPTIONS, CALENDAR_MATURITY_OPTIONS, maturityConfigOverrides } from "./lib/backtestMaturities.js";

const DEFAULT_MATURITY_DAYS = 7;
const DATA_RANGE_START = new Date(DEFAULT_BACKTEST_CONFIG.start);
const DATA_RANGE_END = new Date();
const DATA_RANGE_MIN_MS = 24 * 60 * 60 * 1000;
const DATA_RANGE_RUN_DEBOUNCE_MS = 300;
const DATA_RANGE_LABEL_UPDATE_MS = 180;
const DAILY_PNL_CYCLE_THRESHOLD = 24;
const underlying = ref("BTC");
const currentUnderlying = computed(() => getUnderlying(underlying.value));

const STRUCTURE_OPTIONS = [
  { value: "straddle", label: "Straddle" },
  { value: "strangle", label: "Strangle" },
  { value: "risk_reversal", label: "Risk reversal" },
  { value: "call", label: "Call" },
  { value: "covered_call", label: "Covered call" },
  { value: "collar", label: "Collar" },
  { value: "butterfly", label: "Iron butterfly" },
  { value: "condor", label: "Iron condor" },
  { value: "put", label: "Put" },
  { value: "call_spread", label: "Call spread" },
  { value: "put_spread", label: "Put spread" },
  { value: "calendar_spread", label: "Calendar spread" },
];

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
const MONTH_OPTIONS = [
  { value: 0, label: "Jan" },
  { value: 1, label: "Feb" },
  { value: 2, label: "Mar" },
  { value: 3, label: "Apr" },
  { value: 4, label: "May" },
  { value: 5, label: "Jun" },
  { value: 6, label: "Jul" },
  { value: 7, label: "Aug" },
  { value: 8, label: "Sep" },
  { value: 9, label: "Oct" },
  { value: 10, label: "Nov" },
  { value: 11, label: "Dec" },
];
const ALL_MONTHS = MONTH_OPTIONS.map((month) => month.value);
const SERIAL_ANCHOR_WEEKDAY_OPTIONS = [
  { value: -1, label: "All" },
  ...WEEKDAY_OPTIONS,
];

const HEDGE_FREQUENCY_OPTIONS = [
  { value: 1, label: "1h" },
  { value: 2, label: "2h" },
  { value: 3, label: "3h" },
  { value: 4, label: "4h" },
  { value: 6, label: "6h" },
  { value: 8, label: "8h" },
  { value: 12, label: "12h" },
  { value: 24, label: "24h" },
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
  exitMode: "after_days",
  exitHoldDays: 7,
  exitWeekday: 0,
  exitHourUtc: 20,
  longOption: false,
  investmentMode: "notional",
});

const hedgeToleranceIndex = computed({
  get: () => HEDGE_TOLERANCE_OPTIONS.reduce((nearest, tolerance, index) =>
    Math.abs(tolerance - ui.hedgeDeltaTolerance)
      < Math.abs(HEDGE_TOLERANCE_OPTIONS[nearest] - ui.hedgeDeltaTolerance) ? index : nearest, 0),
  set: (index) => { ui.hedgeDeltaTolerance = HEDGE_TOLERANCE_OPTIONS[Number(index)]; },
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
const rollDayOptions = computed(() =>
  [1, 2, 3, 4, 5, 6, 7, 14, 30, 60, 90, 180].filter(
    (days) => days <= maxExitHoldDays.value,
  ),
);

const openMenu = ref(null);
const dataRangeStart = ref(0);
const dataRangeEnd = ref(100);
const displayedDataRangeStart = ref(dataRangeStart.value);
const displayedDataRangeEnd = ref(dataRangeEnd.value);
const dataRangeAvailableEnd = ref(new Date(DATA_RANGE_END));
const dataRangeSpanMs = computed(
  () => dataRangeAvailableEnd.value.getTime() - DATA_RANGE_START.getTime(),
);
const dataRangeMinGap = computed(
  () => Math.max(0.1, (DATA_RANGE_MIN_MS / dataRangeSpanMs.value) * 100),
);
const selectedDataRange = computed(() => ({
  start: new Date(
    DATA_RANGE_START.getTime() +
      (dataRangeSpanMs.value * dataRangeStart.value) / 100,
  ),
  end: new Date(
    DATA_RANGE_START.getTime() +
      (dataRangeSpanMs.value * dataRangeEnd.value) / 100,
  ),
}));
const displayedDataRange = computed(() => ({
  start: new Date(
    DATA_RANGE_START.getTime() +
      (dataRangeSpanMs.value * displayedDataRangeStart.value) / 100,
  ),
  end: new Date(
    DATA_RANGE_START.getTime() +
      (dataRangeSpanMs.value * displayedDataRangeEnd.value) / 100,
  ),
}));
const dataRangeStartModel = computed({
  get: () => dataRangeStart.value,
  set: (value) => {
    dataRangeStart.value = Math.max(
      0,
      Math.min(Number(value), dataRangeEnd.value - dataRangeMinGap.value),
    );
  },
});
const dataRangeEndModel = computed({
  get: () => dataRangeEnd.value,
  set: (value) => {
    dataRangeEnd.value = Math.min(
      100,
      Math.max(Number(value), dataRangeStart.value + dataRangeMinGap.value),
    );
  },
});
const dataRangeStyle = computed(() => ({
  "--range-start": `${dataRangeStart.value}%`,
  "--range-end": `${dataRangeEnd.value}%`,
}));
const isAllDataRange = computed(
  () => dataRangeStart.value === 0 && dataRangeEnd.value === 100,
);
const dataRangeDateFormatter = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const dataRangePillFormatter = new Intl.DateTimeFormat("en-GB", {
  month: "short",
  year: "2-digit",
  timeZone: "UTC",
});
const dataRangeLabel = computed(() => {
  if (
    displayedDataRangeStart.value === 0 &&
    displayedDataRangeEnd.value === 100
  )
    return "All";
  const range = displayedDataRange.value;
  return `${dataRangePillFormatter.format(range.start)} – ${dataRangePillFormatter.format(range.end)}`;
});
const dataRangeDetailLabel = computed(() => {
  const range = displayedDataRange.value;
  return `${dataRangeDateFormatter.format(range.start)} – ${dataRangeDateFormatter.format(range.end)}`;
});

let dataRangeLabelUpdateTimer = null;
function updateDisplayedDataRange() {
  displayedDataRangeStart.value = dataRangeStart.value;
  displayedDataRangeEnd.value = dataRangeEnd.value;
}

function scheduleDataRangeLabelUpdate() {
  if (dataRangeLabelUpdateTimer != null) return;
  dataRangeLabelUpdateTimer = setTimeout(() => {
    dataRangeLabelUpdateTimer = null;
    updateDisplayedDataRange();
  }, DATA_RANGE_LABEL_UPDATE_MS);
}

function resetDataRange() {
  dataRangeStart.value = 0;
  dataRangeEnd.value = 100;
  clearTimeout(dataRangeLabelUpdateTimer);
  dataRangeLabelUpdateTimer = null;
  updateDisplayedDataRange();
}

function toggleMenu(name) {
  openMenu.value = openMenu.value === name ? null : name;
}

function selectMaturity(value) {
  const previous = ui.maturityDays;
  ui.maturityDays = value;
  // 1D strategies default to a true daily roll at the entry hour.
  if (Number(value) === 1) {
    ui.entryWeekday = ENTRY_WEEKDAY_EVERY_DAY;
    if (ui.exitMode === "after_days") ui.exitHoldDays = 1;
    return;
  }
  if (
    Number(previous) === 1 &&
    Number(ui.entryWeekday) === ENTRY_WEEKDAY_EVERY_DAY
  ) {
    ui.entryWeekday = 5;
  }
}

// Close menu on outside click
watch(openMenu, (val) => {
  if (!val) return;
  const handler = (e) => {
    const targetPill = e.target.closest(".pill");
    if (!targetPill) {
      openMenu.value = null;
    }
    document.removeEventListener("click", handler);
  };
  setTimeout(() => {
    document.addEventListener("click", handler, { once: true });
  }, 0);
});

let runDebounce = null;
let dataRangeRunDebounce = null;

function updateHedgeInterval(val) {
  ui.hedgeIntervalHours = Number(val);
}

const hedgePct = computed(() => {
  const val = Number(ui.hedgeIntervalHours) || 1;
  return ((val - 1) / 23) * 100 + "%";
});

const mode = ref("single");
const ivRvChartRef = ref(null);
const ivRvSourceRows = ref([]);
const ivRvLoading = ref(false);
const ivRvError = ref("");
const ivRvTenor = ref(7);
const ivRvResolution = ref(24);
const ivRvShowIndex = ref(false);
const ivRvAlignForward = ref(false);
const ivRvRangeStart = ref(0);
const ivRvRangeEnd = ref(100);
const rvChartRef = ref(null);
const ivChartRef = ref(null);
const ivBoxplotRef = ref(null);
const rvBoxplotRef = ref(null);
const standardizedVrHeatmapRef = ref(null);
const showHeatmapDataLabels = ref(false);
const showIvHeatmapDataLabels = ref(false);
const rvHeatmapMetric = ref("average");
const ivHeatmapMetric = ref("average");
const varianceRatioRef = ref(null);
const serialAnchorHour = ref(8);
const serialAnchorWeekday = ref(5);
const rvBoxplotMonths = ref([...ALL_MONTHS]);
const ivBoxplotMonths = ref([...ALL_MONTHS]);
const rvRangeStart = ref(0);
const rvRangeEnd = ref(100);
const ivRangeStart = ref(0);
const ivRangeEnd = ref(100);
const IV_RV_TENORS = [7, 14, 30];
const IV_RV_RESOLUTIONS = [1, 4, 8, 24];
const fullIvRvRows = computed(() =>
  buildIvRvChartRows({
    rows: ivRvSourceRows.value,
    tenorDays: ivRvTenor.value,
    resolutionHours: ivRvResolution.value,
    alignForwardRv: ivRvAlignForward.value,
  }),
);
const ivRvExtent = computed(() => {
  const rows = fullIvRvRows.value;
  if (!rows.length) return null;
  return { min: rows[0].ts, max: rows.at(-1).ts };
});
const ivRvSelectedRange = computed(() => {
  const extent = ivRvExtent.value;
  if (!extent) return null;
  const span = extent.max - extent.min;
  return {
    start: extent.min + (span * ivRvRangeStart.value) / 100,
    end: extent.min + (span * ivRvRangeEnd.value) / 100,
  };
});
const ivRvRows = computed(() => {
  const range = ivRvSelectedRange.value;
  if (!range) return fullIvRvRows.value;
  return fullIvRvRows.value.filter(
    (row) => row.ts >= range.start && row.ts <= range.end,
  );
});
const ivRvRangeStartModel = computed({
  get: () => ivRvRangeStart.value,
  set: (value) => {
    ivRvRangeStart.value = Math.min(Number(value), ivRvRangeEnd.value - 0.1);
  },
});
const ivRvRangeEndModel = computed({
  get: () => ivRvRangeEnd.value,
  set: (value) => {
    ivRvRangeEnd.value = Math.max(Number(value), ivRvRangeStart.value + 0.1);
  },
});
const ivRvRangeStyle = computed(() => ({
  "--range-start": `${ivRvRangeStart.value}%`,
  "--range-end": `${ivRvRangeEnd.value}%`,
}));
const formatIvRvRangeDate = (ts) =>
  Number.isFinite(ts) ? new Date(ts * 1000).toISOString().slice(0, 10) : "—";
const ivRvRangeLabel = computed(() => {
  const range = ivRvSelectedRange.value;
  return range
    ? `${formatIvRvRangeDate(range.start)} – ${formatIvRvRangeDate(range.end)}`
    : "No range";
});
const ivRvSourceLatestLabel = computed(() => {
  const ts = ivRvSourceRows.value.at(-1)?.ts;
  return Number.isFinite(ts)
    ? `${new Date(ts * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC`
    : "—";
});
const ivRvStats = computed(() => summarizeIvRvRows(ivRvRows.value));
const formatVol = (value) =>
  Number.isFinite(value) ? `${(value * 100).toFixed(1)}%` : "—";
const aggregateVol = (values, metric) => {
  const sorted = values
    .filter(Number.isFinite)
    .sort((first, second) => first - second);
  if (!sorted.length) return Number.NaN;
  if (metric !== "median") {
    return sorted.reduce((sum, value) => sum + value, 0) / sorted.length;
  }
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
};
const ivHourlyRows = computed(() =>
  buildHourlyIvRows(ivRvSourceRows.value, ivRvTenor.value),
);
const ivExtent = computed(() =>
  ivHourlyRows.value.length
    ? { min: ivHourlyRows.value[0].ts, max: ivHourlyRows.value.at(-1).ts }
    : null,
);
const ivSelectedRange = computed(() => {
  const extent = ivExtent.value;
  if (!extent) return null;
  const span = extent.max - extent.min;
  return {
    start: extent.min + (span * ivRangeStart.value) / 100,
    end: extent.min + (span * ivRangeEnd.value) / 100,
  };
});
const ivFilteredRows = computed(() => {
  const range = ivSelectedRange.value;
  return range
    ? ivHourlyRows.value.filter(
        (row) => row.ts >= range.start && row.ts <= range.end,
      )
    : ivHourlyRows.value;
});
const ivRangeStartModel = computed({
  get: () => ivRangeStart.value,
  set: (value) => {
    ivRangeStart.value = Math.min(Number(value), ivRangeEnd.value - 0.1);
  },
});
const ivRangeEndModel = computed({
  get: () => ivRangeEnd.value,
  set: (value) => {
    ivRangeEnd.value = Math.max(Number(value), ivRangeStart.value + 0.1);
  },
});
const ivRangeStyle = computed(() => ({
  "--range-start": `${ivRangeStart.value}%`,
  "--range-end": `${ivRangeEnd.value}%`,
}));
const ivRangeLabel = computed(() => {
  const range = ivSelectedRange.value;
  return range
    ? `${formatIvRvRangeDate(range.start)} – ${formatIvRvRangeDate(range.end)}`
    : "No range";
});
const ivHeatmapCells = computed(() =>
  buildHourlyIvHeatmap(ivFilteredRows.value, {
    metric: ivHeatmapMetric.value,
  }),
);
const ivMeasureLabel = computed(
  () => `${ivRvTenor.value}D constant-maturity IV`,
);
const ivHeatmapMethodology =
  "Method: exact total-variance interpolation · open/open marks.";
const ivBoxplotRows = computed(() => {
  const selected = new Set((ivBoxplotMonths.value || []).map(Number));
  if (selected.size === MONTH_OPTIONS.length) return ivFilteredRows.value;
  return ivFilteredRows.value.filter(
    (row) => row.date instanceof Date && selected.has(row.date.getUTCMonth()),
  );
});
const ivBoxplotGroups = computed(() =>
  buildHourlyIvWeekdayGroups(ivBoxplotRows.value),
);
const ivWeekdayInsights = computed(() =>
  summarizeRvWeekdayGroups(ivBoxplotGroups.value),
);
const ivHeatmapInsights = computed(() => {
  const rows = ivFilteredRows.value.filter((row) => Number.isFinite(row.iv));
  const cells = ivHeatmapCells.value.filter((cell) =>
    Number.isFinite(cell.average),
  );
  if (!rows.length || !cells.length) return null;
  const ranked = cells
    .slice()
    .sort((first, second) => first.average - second.average);
  return {
    average: aggregateVol(
      rows.map((row) => row.iv),
      ivHeatmapMetric.value,
    ),
    lowest: ranked[0],
    highest: ranked.at(-1),
    count: rows.length,
  };
});
const rvHourlyRows = computed(() =>
  buildHourlyParkinsonRows(ivRvSourceRows.value),
);
const rvExtent = computed(() =>
  rvHourlyRows.value.length
    ? { min: rvHourlyRows.value[0].ts, max: rvHourlyRows.value.at(-1).ts }
    : null,
);
const rvSelectedRange = computed(() => {
  const extent = rvExtent.value;
  if (!extent) return null;
  const span = extent.max - extent.min;
  return {
    start: extent.min + (span * rvRangeStart.value) / 100,
    end: extent.min + (span * rvRangeEnd.value) / 100,
  };
});
const rvFilteredRows = computed(() => {
  const range = rvSelectedRange.value;
  return range
    ? rvHourlyRows.value.filter(
        (row) => row.ts >= range.start && row.ts <= range.end,
      )
    : rvHourlyRows.value;
});
const rvRangeStartModel = computed({
  get: () => rvRangeStart.value,
  set: (value) => {
    rvRangeStart.value = Math.min(Number(value), rvRangeEnd.value - 0.1);
  },
});
const rvRangeEndModel = computed({
  get: () => rvRangeEnd.value,
  set: (value) => {
    rvRangeEnd.value = Math.max(Number(value), rvRangeStart.value + 0.1);
  },
});
const rvRangeStyle = computed(() => ({
  "--range-start": `${rvRangeStart.value}%`,
  "--range-end": `${rvRangeEnd.value}%`,
}));
const rvRangeLabel = computed(() => {
  const range = rvSelectedRange.value;
  return range
    ? `${formatIvRvRangeDate(range.start)} – ${formatIvRvRangeDate(range.end)}`
    : "No range";
});
const rvWeekdayGroups = computed(() =>
  buildHourlyRvWeekdayGroups(rvFilteredRows.value),
);
const rvBoxplotRows = computed(() => {
  const selected = new Set((rvBoxplotMonths.value || []).map(Number));
  if (selected.size === MONTH_OPTIONS.length) return rvFilteredRows.value;
  return rvFilteredRows.value.filter(
    (row) => row.date instanceof Date && selected.has(row.date.getUTCMonth()),
  );
});
const rvBoxplotGroups = computed(() =>
  buildHourlyRvWeekdayGroups(rvBoxplotRows.value),
);
const rvHeatmapCells = computed(() =>
  buildHourlyRvHeatmap(rvFilteredRows.value, {
    metric: rvHeatmapMetric.value,
  }),
);
const rvFilteredSourceRows = computed(() =>
  ivRvSourceRows.value.filter((row) => {
    const range = rvSelectedRange.value;
    return !range || (row.ts >= range.start && row.ts <= range.end);
  }),
);
const standardizedVrHeatmapCells = computed(() =>
  buildForwardVarianceRatioSeasonality(rvFilteredSourceRows.value, {
    adjustment: RETURN_ADJUSTMENT.VARIANCE_STANDARDIZED,
  }),
);
const varianceRatioAnalysis = computed(() =>
  calculateVarianceRatioDashboard(rvFilteredSourceRows.value, {
    adjustment: RETURN_ADJUSTMENT.RAW,
    closeHour: serialAnchorHour.value,
    closeWeekday: serialAnchorWeekday.value,
    anchorMode: "start",
    bootstrapReplications: 400,
  }),
);
const serialAnchorWeekdayLabel = computed(
  () =>
    WEEKDAY_OPTIONS.find((option) => option.value === serialAnchorWeekday.value)
      ?.label || "All weekdays",
);
const selectStandardizedVrCell = ({ weekday, hour }) => {
  serialAnchorWeekday.value = weekday;
  serialAnchorHour.value = hour;
};
const rvWeekdayInsights = computed(() =>
  summarizeRvWeekdayGroups(rvWeekdayGroups.value),
);
const sweepDimension = ref("entry_hour");
const sweepResults = ref([]);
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
  { value: "maturity", label: "Maturity" },
  { value: "roll_frequency", label: "Roll frequency" },
  { value: "hedge_frequency", label: "Hedge frequency" },
  { value: "hedge_tolerance", label: "Hedge tolerance" },
  { value: "delta_band", label: "Strike delta" },
];

const availableSweepDimensions = computed(() =>
  SWEEP_DIMENSIONS.filter(
    (dimension) => (dimension.value !== "delta_band" || hasDeltaSweep.value)
      && (dimension.value !== "entry_weekday" || Number(ui.maturityDays) !== 1)
      && (!["hedge_frequency", "hedge_tolerance"].includes(dimension.value) || !holdsUnderlying.value),
  ),
);
const sweepDimensionLabel = computed(
  () =>
    SWEEP_DIMENSIONS.find(
      (dimension) => dimension.value === sweepDimension.value,
    )?.label || sweepDimension.value,
);

const formatUsd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});

const formatNumber = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 2,
});

const requiredHours = computed(() => hoursForConfig(ui));
const requiredMaxDteDays = computed(() =>
  Math.max(
    Number(currentMaturity.value.maxDteDays) || 0,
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
    return WEEKDAY_OPTIONS.map((weekday) => ({
      key: `weekday-${weekday.value}`,
      label: weekday.label,
      overrides: { entryWeekday: weekday.value },
    }));
  }
  if (sweepDimension.value === "maturity") {
    return maturityOptions.value.map((maturity) => ({
      key: `maturity-${maturity.value}`,
      label: maturity.label,
      maturityValue: maturity.value,
      overrides: maturityConfigOverrides(maturity),
    }));
  }
  if (sweepDimension.value === "hedge_frequency") {
    return HEDGE_FREQUENCY_OPTIONS.map((frequency) => ({
      key: `hedge-${frequency.value}`,
      label: frequency.label,
      overrides: { hedgeEnabled: true, hedgeMode: "time", hedgeIntervalHours: frequency.value },
    }));
  }
  if (sweepDimension.value === "roll_frequency") {
    return rollDayOptions.value.map((days) => ({
      key: `roll-${days}`,
      label: `${days}D`,
      overrides: { exitMode: "after_days", exitHoldDays: days },
    }));
  }
  if (sweepDimension.value === "hedge_tolerance") {
    return HEDGE_TOLERANCE_OPTIONS.map(tolerance => ({
      key: `tolerance-${tolerance}`,
      label: `±${tolerance}`,
      overrides: { hedgeEnabled: true, hedgeMode: "tolerance", hedgeDeltaTolerance: tolerance },
    }));
  }
  if (!hasDeltaSweep.value) return [];
  return DELTA_OPTIONS.filter(delta => !hasNearWingDeltas.value || delta.value > Number(ui.wingDelta)).map((delta) => ({
    key: `delta-${delta.value}`,
    label: delta.label,
    overrides: ui.structure === "butterfly" ? { wingDelta: delta.value } : { targetDelta: delta.value },
  }));
});

const sweepInsights = computed(() => {
  const rows = sweepResults.value.filter((row) => Number.isFinite(row.pnl));
  if (!rows.length) return null;
  let bestPnl = rows[0];
  let bestSharpe = null;
  let profitable = 0;
  const pnlValues = [];
  for (const row of rows) {
    if (row.pnl > bestPnl.pnl) bestPnl = row;
    if (
      Number.isFinite(row.sharpe) &&
      (!bestSharpe || row.sharpe > bestSharpe.sharpe)
    ) {
      bestSharpe = row;
    }
    if (row.pnl > 0) profitable += 1;
    pnlValues.push(row.pnl);
  }
  const sortedPnl = pnlValues.sort((a, b) => a - b);
  const middle = Math.floor(sortedPnl.length / 2);
  const medianPnl =
    sortedPnl.length % 2
      ? sortedPnl[middle]
      : (sortedPnl[middle - 1] + sortedPnl[middle]) / 2;
  return {
    bestPnl,
    bestSharpe,
    medianPnl,
    profitable,
    total: rows.length,
  };
});

const entryWeekdayOption = computed(
  () =>
    ENTRY_WEEKDAY_OPTIONS.find(
      (option) => option.value === Number(ui.entryWeekday),
    ) || WEEKDAY_OPTIONS[4],
);

const exitModeExplanation = computed(() => {
  const entryWeekday = entryWeekdayOption.value;
  const exitWeekday =
    WEEKDAY_OPTIONS.find((option) => option.value === Number(ui.exitWeekday)) ||
    WEEKDAY_OPTIONS[0];
  const hourLabel = `${String(ui.entryHourUtc).padStart(2, "0")}:00`;
  const entryTime =
    entryWeekday.value === ENTRY_WEEKDAY_EVERY_DAY
      ? `daily ${hourLabel}`
      : `${entryWeekday.label.slice(0, 3)} ${hourLabel}`;
  const exitTime = `${exitWeekday.label.slice(0, 3)} ${String(ui.exitHourUtc).padStart(2, "0")}:00`;

  if (ui.exitMode === "expiry") {
    return `Keep each position open until its option expiry. Re-enter only at the first ${entryTime} UTC entry after it has closed.`;
  }
  if (ui.exitMode === "weekly_schedule") {
    if (entryWeekday.value === ENTRY_WEEKDAY_EVERY_DAY) {
      return `Close at the next ${exitTime} UTC after entry, then re-enter at the next daily ${hourLabel} UTC slot. If the option expires first, close at expiry.`;
    }
    const entryHourOfWeek =
      Number(ui.entryWeekday) * 24 + Number(ui.entryHourUtc);
    const exitHourOfWeek = Number(ui.exitWeekday) * 24 + Number(ui.exitHourUtc);
    let holdingHours = (exitHourOfWeek - entryHourOfWeek + 7 * 24) % (7 * 24);
    if (holdingHours === 0) holdingHours = 7 * 24;
    const days = Math.floor(holdingHours / 24);
    const hours = holdingHours % 24;
    const duration = [days ? `${days}d` : "", hours ? `${hours}h` : ""]
      .filter(Boolean)
      .join(" ");
    return `Close at the next ${exitTime} UTC after entry (${duration} later), then stay in cash until the next ${entryTime} entry. If the option expires first, close at expiry.`;
  }
  if (entryWeekday.value === ENTRY_WEEKDAY_EVERY_DAY) {
    return `Target a roll every ${ui.exitHoldDays} calendar day${ui.exitHoldDays === 1 ? "" : "s"} at ${hourLabel} UTC every day. If the option expires first, close at expiry and reopen at the next daily entry hour.`;
  }
  return `Target a roll every ${ui.exitHoldDays} calendar day${ui.exitHoldDays === 1 ? "" : "s"} at the configured entry hour, re-entering only on ${entryWeekday.label}s. If the option expires first, close at expiry and wait until that entry hour before reopening.`;
});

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
    instrument: `${underlying.value} · ${side} ${structure.label} · ${maturity.label} ${option} · ${ui.investmentMode === "btc" ? `1 ${underlying.value}` : "$100k"}`,
    entry: entryLabel,
    weekday: weekday.label,
    hedge: holdsUnderlying.value ? "Fixed underlying" : !ui.hedgeEnabled
      ? "Off"
      : ui.hedgeMode === "tolerance"
        ? `Delta ±${ui.hedgeDeltaTolerance}`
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
      : `${chartStrategy}, ${ui.hedgeEnabled ? (ui.hedgeMode === "tolerance" ? `delta tolerance ±${ui.hedgeDeltaTolerance}` : `hedged every ${ui.hedgeIntervalHours}h`) : "unhedged"}`,
  };
});

const hedgeDiagnostics = computed(() => {
  if (result.value?.cycleSummary?.[0]?.hedgeMode !== "tolerance") return "";
  const cycles = result.value?.cycleSummary || [];
  const total = key => cycles.reduce((sum, cycle) => sum + (Number(cycle[key]) || 0), 0);
  const messages = [];
  if (total("missingHedgeRangeBars")) messages.push(`${total("missingHedgeRangeBars")} hours without usable high/low for trigger execution.`);
  if (total("missingHedgeRiskBars")) messages.push(`${total("missingHedgeRiskBars")} hours without usable opening delta/gamma.`);
  if (total("hedgeDataGapCount")) messages.push(`${total("hedgeDataGapCount")} gaps in hourly observations.`);
  return messages.join(" ");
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
const distributionViewMode = ref("time");
const attributionRows = ref([]);
const attributionCycleRows = ref([]);
const attributionLoading = ref(false);
const attributionError = ref("");
const csvExporting = ref(false);
let attributionResult = null;
let attributionLoadPromise = null;
let attributionLoadResult = null;
let attributionDataResolution = null;
let attributionLoadResolution = null;
let currentAttributionSequence = 0;
const selectedCycle = ref(null);
const cycleDetailRows = ref([]);
const cycleBreakEvens = ref(null);
const cycleContours = ref(null);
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
  selectedCycle.value = null;
  cycleDetailRows.value = [];
  cycleBreakEvens.value = null;
  cycleContours.value = null;
  cycleDetailLoading.value = false;
  cycleDetailError.value = "";
  if (clearCache) cycleDetailCache.clear();
};

const chartTitle = computed(() => {
  if (selectedCycle.value) {
    const entry = new Date(selectedCycle.value.entryTime).toLocaleDateString(
      "en-GB",
      {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      },
    );
    return `${entry} cycle · hourly detail`;
  }
  return chartMode.value === "weekly" && showDailyPnl.value
    ? `${strategyLabels.value.chart} · daily PnL`
    : strategyLabels.value.chart;
});

const chartSubtitle = computed(() => {
  if (selectedCycle.value) {
    const legs = selectedCycle.value.legs
      .map((leg) => leg.instrumentName)
      .join(" · ");
    if (cycleBreakEvens.value) {
      const be = cycleBreakEvens.value;
      const fmt = (v) =>
        Number.isFinite(v)
          ? v.toLocaleString("en-US", { maximumFractionDigits: 0 })
          : null;
      const parts = [];
      if (Number.isFinite(be.lower)) parts.push(`BE low ${fmt(be.lower)}`);
      if (Number.isFinite(be.upper)) parts.push(`BE high ${fmt(be.upper)}`);
      if (parts.length) return `${legs}  ·  ${parts.join(" / ")}`;
    }
    return legs;
  }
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
  const strategyDetail = `Entered ${entryDay} at ${entryTime} · ${exit} · ${sizing}`;
  return chartMode.value === "weekly" && showDailyPnl.value
    ? `Daily UTC mark-to-market · ${strategyDetail}`
    : strategyDetail;
});

const chartSourceSubtitle = computed(() => {
  if (!result.value) return "Source: Thalex";
  const start = selectedDataRange.value.start;
  const end = result.value.dataEnd || new Date();
  const formatPeriodDate = (date) =>
    date.toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    });
  return `Source: Thalex · Backtest: ${formatPeriodDate(start)} – ${formatPeriodDate(end)}`;
});

const buildConfig = (overrides = {}) => {
  const m = currentMaturity.value;
  const range = selectedDataRange.value;
  return normalizeBacktestConfig({
    start: range.start,
    end: range.end,
    ...maturityConfigOverrides(m),
    structure: ui.structure,
    targetDelta: Number(ui.targetDelta),
    wingDelta: Number(ui.wingDelta),
    entryWeekday: Number(ui.entryWeekday),
    entryHourUtc: Number(ui.entryHourUtc),
    hourlyOffset: Number(ui.entryHourUtc),
    hedgeEnabled: ui.hedgeEnabled,
    hedgeIntervalHours: Number(ui.hedgeIntervalHours),
    hedgeMode: ui.hedgeMode,
    hedgeDeltaTolerance: Number(ui.hedgeDeltaTolerance),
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
  // Let the running state paint before data preparation and synchronous simulations begin.
  await new Promise((resolve) => setTimeout(resolve, 0));
  const cells = sweepConfigs.value;
  const configs = cells.map((cell) =>
    buildConfig({
      ...cell.overrides,
      includeGreekAttribution: false,
    }),
  );
  const sweepHours = [
    ...new Set(
      configs.flatMap(hoursForConfig),
    ),
  ].sort((a, b) => a - b);
  const sweepHoursKey = sweepHours.join(",");
  const sweepMaxDteDays = Math.max(...configs.map(requiredQuoteDteDays));
  const sweepDataKey = `${requestedUnderlying}|${sweepHoursKey}|dte:${sweepMaxDteDays}`;
  const startedAt = performance.now();
  try {
    const loadRequest = {
      start: DATA_RANGE_START,
      end: DATA_RANGE_END,
      hourlyOffsets: sweepHours,
      maxDteDays: sweepMaxDteDays,
      dataRoot: requestedDataRoot,
    };

    const progressiveResults = new Array(cells.length);
    const buildSweepResult = (run, index) => {
      const cell = cells[index];
      const thisConfig = configs[index];
      const weeklyReturns = (run.cycleSummary || []).map((cycle) => ({
        pnl: Number(cycle.cyclePnlUsd) || 0,
        hour: thisConfig.entryHourUtc,
        entryDate: cycle.entryTime,
      }));

      return {
        ...cell,
        config: thisConfig,
        hedgePathScenarios: run.summary.hedgePathScenarios,
        missingHedgeRiskBars: run.cycleSummary.reduce((sum, cycle) => sum + cycle.missingHedgeRiskBars, 0),
        hedgeDataGapCount: run.cycleSummary.reduce((sum, cycle) => sum + cycle.hedgeDataGapCount, 0),
        sharpe: run.summary.sharpeRatio,
        pnl: run.summary.finalEquityUsd,
        optionPnl: run.summary.cumulativeOptionPnlUsd,
        hedgePnl: run.summary.cumulativeHedgePnlUsd,
        averageEntryDteDays: run.summary.meanEntryDteDays,
        averageHoldingPeriodDays: run.summary.meanHoldingPeriodDays,
        averageEntryIv: run.summary.meanEntryImpliedVol,
        averageSampledRealizedVol: run.summary.meanSampledRealizedVol,
        maxDrawdown: computeMaxDrawdown(run.cycleSummary),
        cycles: run.counts.closedCycles,
        returnOnNotional: run.summary.cumulativeReturnOnNotional,
        weeklyReturns,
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
        if (requestedUnderlying === underlying.value && message) {
          sweepProgress.value = message;
        }
      },
      onResult: ({ index, result: run }) => {
        if (requestedUnderlying !== underlying.value) return;
        const row = buildSweepResult(run, index);
        if (row.weeklyReturns.some(({ pnl }) => pnl !== 0)) {
          progressiveResults[index] = row;
        }
        sweepResults.value = progressiveResults.filter(Boolean);
        sweepProgress.value = `Completed ${index + 1}/${cells.length} configurations`;
      },
    });
    if (requestedUnderlying === underlying.value) {
      sweepTiming.value = {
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
    if (requestedUnderlying === underlying.value) {
      state.error = error?.message || "Sweep failed";
    }
  } finally {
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
  if (sweepDimension.value === "entry_hour") {
    ui.entryHourUtc = cell.config.entryHourUtc;
  } else if (sweepDimension.value === "entry_weekday") {
    ui.entryWeekday = cell.config.entryWeekday;
  } else if (sweepDimension.value === "maturity") {
    ui.maturityDays = cell.maturityValue;
  } else if (sweepDimension.value === "hedge_frequency") {
    ui.hedgeEnabled = true;
    ui.hedgeMode = "time";
    ui.hedgeIntervalHours = cell.config.hedgeIntervalHours;
  } else if (sweepDimension.value === "roll_frequency") {
    ui.exitMode = "after_days";
    ui.exitHoldDays = cell.config.exitHoldDays;
  } else if (sweepDimension.value === "hedge_tolerance") {
    ui.hedgeEnabled = true;
    ui.hedgeMode = "tolerance";
    ui.hedgeDeltaTolerance = cell.config.hedgeDeltaTolerance;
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
  selectedCycle.value = null;
  if (nextMode === "single") {
    if (!result.value) scheduleBacktest();
    else if (chartMode.value === "weekly" && showDailyPnl.value) {
      void loadAttribution({ resolution: "hourly" });
    }
  } else if (nextMode === "sweep" && previousMode !== "sweep") {
    void runSweep();
  } else if (
    ["iv-rv", "rv", "iv"].includes(nextMode) &&
    !ivRvSourceRows.value.length
  ) {
    loadIvRv();
  }
};

const selectSingleView = (nextChartMode) => {
  openMenu.value = null;
  chartMode.value = nextChartMode;
  mode.value = "single";
  selectedCycle.value = null;
  if (!result.value) scheduleBacktest();
  else if (nextChartMode === "greeks") void loadAttribution();
  else if (nextChartMode === "weekly" && showDailyPnl.value) {
    void loadAttribution({ resolution: "hourly" });
  }
  requestAnimationFrame(() => {
    if (document.activeElement instanceof HTMLElement)
      document.activeElement.blur();
  });
};

const STUDY_MODES = ["rv", "iv", "iv-rv"];
const selectStudy = (nextMode) => {
  switchMode(nextMode);
  requestAnimationFrame(() => {
    if (document.activeElement instanceof HTMLElement)
      document.activeElement.blur();
  });
};

const loadIvRv = async () => {
  if (ivRvLoading.value) return;
  ivRvLoading.value = true;
  ivRvError.value = "";
  const requestedUnderlying = underlying.value;
  try {
    const rows = await loadIvRvHistory({
      dataRoot: currentUnderlying.value.dataRoot,
    });
    if (requestedUnderlying === underlying.value) ivRvSourceRows.value = rows;
  } catch (error) {
    if (requestedUnderlying === underlying.value) {
      ivRvError.value = error?.message || "Unable to load IV/RV data";
    }
  } finally {
    if (requestedUnderlying === underlying.value) ivRvLoading.value = false;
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
  const config = buildConfig();
  state.progress = "Running strategy";
  try {
    const response = await runSingleInWorker({
      datasetKey: loadedDataKey,
      config,
      onProgress: ({ message }) => {
        if (runSequence === currentRunSequence && message)
          state.progress = message;
      },
    });
    if (runSequence !== currentRunSequence) return;
    result.value = response.result;
    state.progress = "";
    if (chartMode.value === "greeks") void loadAttribution();
    else if (chartMode.value === "weekly" && showDailyPnl.value) {
      void loadAttribution({ resolution: "hourly" });
    }
  } catch (error) {
    if (runSequence !== currentRunSequence) return;
    state.error = error?.message || "Backtest failed";
    state.progress = "";
  }
};

const loadAttribution = ({ resolution = "strategy" } = {}) => {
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
      const range = selectedDataRange.value;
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
        config: buildConfig(),
      });
      if (
        attributionSequence !== currentAttributionSequence ||
        sourceResult !== result.value
      )
        return;
      attributionRows.value = response.result?.timeline || [];
      attributionCycleRows.value = response.result?.cycles || [];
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

const closeCycleDetail = () => {
  clearCycleDetail();
};

const handleCycleSelect = async (cycle) => {
  if (!cycle || cycleDetailLoading.value) return;
  selectedCycle.value = cycle;
  cycleBreakEvens.value = computeBreakEvens(cycle);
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
  ].join("|");
  if (cycleDetailCache.has(cacheKey)) {
    const cached = cycleDetailCache.get(cacheKey);
    cycleDetailRows.value = cached.rows;
    cycleContours.value = cached.contours;
    return;
  }

  cycleDetailLoading.value = true;
  cycleDetailRows.value = [];
  try {
    const config = buildConfig({
      hedgeEnabled: cycle.hedgeEnabled,
      hedgeMode: cycle.hedgeMode,
      hedgeIntervalHours: cycle.hedgeIntervalHours,
      hedgeDeltaTolerance: cycle.hedgeDeltaTolerance,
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
    const contours = computeZeroMtmContours({
      plan: cycle,
      preparedData: detailData,
      timestamps: rows.filter(row => row.ts >= cycle.entryTs && row.ts <= cycle.exitTs).map((row) => row.ts),
      price: blackScholesPrice,
      surfaceMode: "sticky_strike",
    });
    if (detailSequence !== currentCycleDetailSequence) return;
    cycleDetailCache.set(cacheKey, { rows, contours });
    cycleDetailRows.value = rows;
    cycleContours.value = contours;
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
  try {
    const config = buildConfig();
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
    if (runSequence !== currentRunSequence) return;
    loadedDataKey = datasetKey;
    result.value = response.result;
    if (
      isAllDataRange.value &&
      response.result?.dataEnd instanceof Date &&
      response.result.dataEnd < dataRangeAvailableEnd.value
    ) {
      dataRangeAvailableEnd.value = new Date(response.result.dataEnd);
    }
    state.progress = "";
    if (chartMode.value === "greeks") void loadAttribution();
    else if (chartMode.value === "weekly" && showDailyPnl.value) {
      void loadAttribution({ resolution: "hourly" });
    }
  } catch (error) {
    if (runSequence !== currentRunSequence) return;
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
    ui.exitMode,
    ui.exitHoldDays,
    ui.exitWeekday,
    ui.exitHourUtc,
    ui.longOption,
    ui.investmentMode,
  ],
  () => {
    if (holdsUnderlying.value) {
      ui.longOption = false;
      ui.hedgeEnabled = false;
      ui.investmentMode = "btc";
      if (["hedge_frequency", "hedge_tolerance"].includes(sweepDimension.value)) sweepDimension.value = "entry_hour";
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
    if (!ui.hedgeEnabled && chartMode.value === "hedge") {
      chartMode.value = "weekly";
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

watch([dataRangeStart, dataRangeEnd], () => {
  scheduleDataRangeLabelUpdate();
  clearTimeout(dataRangeRunDebounce);
  dataRangeRunDebounce = setTimeout(() => {
    dataRangeRunDebounce = null;
    if (mode.value === "sweep") {
      scheduleSweep();
    } else if (mode.value === "single") {
      scheduleBacktest();
    }
  }, DATA_RANGE_RUN_DEBOUNCE_MS);
});

watch(sweepDimension, () => {
  scheduleSweep();
});

async function handleExportCsv() {
  const sourceResult = result.value;
  if (!sourceResult?.cycleSummary?.length || csvExporting.value) return;
  csvExporting.value = true;
  try {
    await loadAttribution();
    if (sourceResult !== result.value) return;
    const csv = buildWeeklyPnlCsv(
      sourceResult.cycleSummary,
      attributionResult === sourceResult ? attributionCycleRows.value : [],
      { underlying: underlying.value },
    );
    if (!csv) return;
    const date = new Date().toISOString().slice(0, 10);
    downloadCsv({
      csv,
      filename: `${underlying.value.toLowerCase()}-backtest-weekly-pnl-${date}.csv`,
    });
  } finally {
    csvExporting.value = false;
  }
}

function handleSavePng() {
  const date = new Date().toISOString().slice(0, 10);

  if (mode.value === "iv-rv") {
    if (!ivRvChartRef.value || !ivRvRows.value.length) return;
    ivRvChartRef.value.exportPng({
      filename: `rv-iv-${ivRvTenor.value}d-${ivRvResolution.value}h${ivRvAlignForward.value ? "-shifted" : ""}${ivRvShowIndex.value ? "-index" : ""}-${date}.png`,
      scale: 4,
      padding: 24,
    });
    return;
  }

  if (mode.value === "rv") {
    saveRvHeatmap(date);
    return;
  }

  if (mode.value === "iv") {
    saveIvHeatmap(date);
    return;
  }

  if (mode.value === "sweep") {
    if (!sweepChartRef.value) return;
    const filename = `sweep-${sweepDimension.value}-${date}.png`;
    sweepChartRef.value.exportPng({
      title: `Parameter Sweep: ${sweepDimensionLabel.value}`,
      subtitle: chartSubtitle.value,
      source: chartSourceSubtitle.value,
      filename,
      scale: 4,
      padding: 24,
    });
    return;
  }

  if (!chartRef.value) return;

  const filename = selectedCycle.value
    ? `cycle-detail-${date}.png`
    : chartMode.value === "greeks"
      ? `pnl-attribution-${date}.png`
      : chartMode.value === "distribution"
        ? `fair-value-distribution-${date}.png`
        : chartMode.value === "hedge"
          ? `hedge-performance-${date}.png`
          : `backtest-${date}.png`;
  chartRef.value.exportPng({
    filename,
    scale: 4,
    title: chartTitle.value,
    subtitle: chartSubtitle.value,
    source: chartSourceSubtitle.value,
    metrics:
      selectedCycle.value || chartMode.value !== "weekly"
        ? []
        : [
            { label: "FINAL PNL", value: finalPnlValue.value },
            { label: "ANN. RETURN", value: annualizedReturnValue.value },
            { label: "ANN. VOLATILITY", value: annualizedVolatilityValue.value },
            { label: "SHARPE", value: sharpeValue.value },
            { label: "MAX DRAWDOWN", value: maxDdValue.value, muted: true },
          ],
  });
}

function saveRvHeatmap(date = new Date().toISOString().slice(0, 10)) {
  if (!rvWeekdayInsights.value) return;
  const chart = rvChartRef.value;
  if (!chart) return;
  chart.exportPng({
    filename: `rv-hourly-heatmap-${date}.png`,
    scale: 4,
    padding: 24,
  });
}

function saveIvHeatmap(date = new Date().toISOString().slice(0, 10)) {
  if (!ivHeatmapInsights.value || !ivChartRef.value) return;
  ivChartRef.value.exportPng({
    filename: `iv-${ivRvTenor.value}d-hourly-heatmap-${date}.png`,
    scale: 4,
    padding: 24,
  });
}

function saveIvBoxplot(date = new Date().toISOString().slice(0, 10)) {
  if (!ivBoxplotRef.value || !ivWeekdayInsights.value) return;
  ivBoxplotRef.value.exportPng({
    filename: `iv-${ivRvTenor.value}d-weekday-boxplot-${date}.png`,
    scale: 4,
    padding: 24,
  });
}

function saveRvBoxplot(date = new Date().toISOString().slice(0, 10)) {
  if (!rvBoxplotRef.value || !rvWeekdayInsights.value) return;
  rvBoxplotRef.value.exportPng({
    filename: `rv-weekday-boxplot-${date}.png`,
    scale: 4,
    padding: 24,
  });
}

function saveStandardizedVrHeatmap(
  date = new Date().toISOString().slice(0, 10),
) {
  if (
    !standardizedVrHeatmapRef.value ||
    !standardizedVrHeatmapCells.value.length
  )
    return;
  standardizedVrHeatmapRef.value.exportPng({
    filename: `${underlying.value.toLowerCase()}-variance-standardized-vr24-heatmap-${date}.png`,
    scale: 4,
    padding: 24,
  });
}

function saveVarianceRatio(date = new Date().toISOString().slice(0, 10)) {
  if (!varianceRatioRef.value || !varianceRatioAnalysis.value.sampleSize)
    return;
  varianceRatioRef.value.exportPng({
    filename: `${underlying.value.toLowerCase()}-forward-variance-ratio-raw-${serialAnchorWeekdayLabel.value.toLowerCase()}-${String(serialAnchorHour.value).padStart(2, "0")}utc-${date}.png`,
    scale: 4,
    padding: 24,
  });
}

function switchUnderlying(nextUnderlying) {
  if (nextUnderlying === underlying.value) return;
  underlying.value = nextUnderlying;
  dataRangeAvailableEnd.value = new Date(DATA_RANGE_END);
  result.value = null;
  ivRvSourceRows.value = [];
  ivRvError.value = "";
  ivRvLoading.value = false;
  clearCycleDetail({ clearCache: true });
  clearAttribution();
  if (mode.value === "single") void loadBacktest();
  else if (mode.value === "sweep") void runSweep();
  else void loadIvRv();
}

const isMainRun = computed(() => mode.value === "single" && chartMode.value === "weekly" && !selectedCycle.value);
const highlightDrawdown = ref(false);
// Commit a complete display snapshot so changes never clear the previous chart
// or combine new metrics with an attribution timeline from the previous run.
const runDisplay = ref(null);
const mainRunUpdating = computed(() => Boolean(state.progress || (showDailyPnl.value && attributionLoading.value)));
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
    drawdown: drawdown.amount,
    source: chartSourceSubtitle.value,
  };
});
const toolbarInstrument = computed(() => strategyLabels.value.instrument
  .replace(`${underlying.value} · `, `${underlying.value} `)
  .replace("Short", "short").replace("Long", "long")
  .replace(STRUCTURE_OPTIONS.find(option => option.value === ui.structure)?.label || "",
    (STRUCTURE_OPTIONS.find(option => option.value === ui.structure)?.label || "").toLowerCase()));
function closeMenusOutside(event) {
  if (!event.target.closest(".pill, .viewMenu")) openMenu.value = null;
}
onMounted(loadBacktest);
</script>

<template>
  <main class="app" :class="{ liveRun: isMainRun }" @click="closeMenusOutside" @keydown.esc="openMenu = null">
    <!-- Top bar -->
    <div class="topBar">
      <div class="configPills">
        <!-- Instrument -->
        <div
          class="pill instrumentPill"
          style="position: relative"
          role="button"
          tabindex="0"
          aria-haspopup="dialog"
          :aria-expanded="openMenu === 'instrument'"
          @keydown.enter.self.prevent="toggleMenu('instrument')"
          @keydown.space.self.prevent="toggleMenu('instrument')"
          @keydown.esc="openMenu = null"
          @click="toggleMenu('instrument')"
        >
          <span class="pillValue" :title="`${strategyLabels.chart} · ${chartSubtitle}`">{{ toolbarInstrument }}</span>
          <div
            v-if="openMenu === 'instrument'"
            class="dropdown instrument-dropdown"
            role="dialog"
            aria-label="Instrument settings"
            @click.stop
          >
            <div class="inst-field">
              <label class="inst-label">Underlying</label>
      <div class="underlyingPicker">
        <select
          :value="underlying"
          aria-label="Underlying"
          @change="switchUnderlying($event.target.value)"
        >
          <option v-for="option in UNDERLYING_OPTIONS" :key="option.value" :value="option.value">
            {{ option.label }}
          </option>
        </select>
      </div>
            </div>
            <div v-if="!holdsUnderlying" class="inst-field">
              <label class="inst-label">Side</label>
              <div class="inst-choices side-choices">
                <button type="button"
                  :class="['inst-choice', { active: !ui.longOption }]"
                  @click="ui.longOption = false"
                >
                  Short
                </button>
                <button type="button"
                  :class="['inst-choice', { active: ui.longOption }]"
                  @click="ui.longOption = true"
                >
                  Long
                </button>
              </div>
            </div>
            <div class="inst-field">
              <label class="inst-label">Structure</label>
              <div class="inst-choices structure-choices">
                <button type="button"
                  v-for="s in STRUCTURE_OPTIONS"
                  :key="s.value"
                  :class="['inst-choice', { active: ui.structure === s.value }]"
                  @click="ui.structure = s.value"
                >
                  {{ s.label }}
                </button>
              </div>
            </div>
            <div class="inst-field">
              <label class="inst-label">Maturity</label>
              <div class="inst-choices maturity-choices">
                <button type="button"
                  v-for="m in maturityOptions"
                  :key="m.value"
                  :class="[
                    'inst-choice',
                    { active: String(ui.maturityDays) === String(m.value) },
                  ]"
                  @click="selectMaturity(m.value)"
                >
                  {{ m.label }}
                </button>
              </div>
            </div>
            <div v-if="showDelta" class="inst-field">
              <label class="inst-label">{{ hasNearWingDeltas ? "Near strike delta" : "Delta" }}</label>
              <div class="inst-choices delta-choices">
                <button type="button"
                  v-for="d in nearDeltaOptions"
                  :key="d.value"
                  :class="[
                    'inst-choice',
                    { active: Number(ui.targetDelta) === d.value },
                  ]"
                  @click="ui.targetDelta = d.value"
                >
                  {{ d.label }}
                </button>
              </div>
            </div>
            <div v-if="hasWings" class="inst-field">
              <label class="inst-label">Wing strike delta</label>
              <div class="inst-choices delta-choices">
                <button type="button" v-for="d in wingDeltaOptions" :key="d.value"
                  :class="['inst-choice', { active: Number(ui.wingDelta) === d.value }]"
                  @click="ui.wingDelta = d.value">{{ d.label }}</button>
              </div>
              <p v-if="isVerticalSpread">Same expiry, two distinct out-of-the-money strikes. Short sells the near strike and buys the wing; Long reverses both legs. Closest combined delta match; skips entries without a valid pair.</p>
            </div>
            <p v-if="ui.structure === 'butterfly'">Iron butterfly: Short sells an ATM call and put and buys a call above and a put below. Long reverses all four legs. Wing delta selects the protective strikes; skips entries without all four legs.</p>
            <p v-if="ui.structure === 'condor'">Iron condor: Short sells an out-of-the-money call and put and buys farther wings. Long reverses all four legs. Closest combined delta match on each side; skips entries without four ordered strikes.</p>
            <p v-if="ui.structure === 'collar'">Own 1 {{ underlying }}, sell a call, and buy a put at the selected absolute delta. The underlying stays invested through rolls and gaps.</p>
            <div v-if="!holdsUnderlying" class="inst-field">
              <label class="inst-label">Investment amount</label>
              <div class="inst-choices side-choices">
                <button type="button"
                  :class="[
                    'inst-choice',
                    { active: ui.investmentMode === 'notional' },
                  ]"
                  @click="ui.investmentMode = 'notional'"
                >
                  $100k notional
                </button>
                <button type="button"
                  :class="[
                    'inst-choice',
                    { active: ui.investmentMode === 'btc' },
                  ]"
                  @click="ui.investmentMode = 'btc'"
                >
                  1 {{ underlying }}
                </button>
              </div>
            </div>
          </div>
        </div>

        <!-- Entry -->
        <div
          class="pill entryPill"
          style="position: relative"
          role="button"
          tabindex="0"
          aria-haspopup="dialog"
          :aria-expanded="openMenu === 'entry'"
          @keydown.enter.self.prevent="toggleMenu('entry')"
          @keydown.space.self.prevent="toggleMenu('entry')"
          @keydown.esc="openMenu = null"
          @click="toggleMenu('entry')"
        >
          <span class="pillLabel">Entry</span>
          <span class="pillValue">{{ strategyLabels.entry }}</span>
          <div
            v-if="openMenu === 'entry'"
            class="dropdown entry-dropdown"
            role="dialog"
            aria-label="Entry settings"
            @click.stop
          >
            <label class="inst-label" style="margin-bottom: 3px"
              >Entry days</label
            >
            <div class="inst-choices weekday-choices">
              <button type="button"
                v-for="w in ENTRY_WEEKDAY_OPTIONS"
                :key="w.value"
                :class="[
                  'inst-choice',
                  { active: Number(ui.entryWeekday) === w.value },
                ]"
                @click="ui.entryWeekday = w.value"
              >
                {{
                  w.value === ENTRY_WEEKDAY_EVERY_DAY
                    ? "Daily"
                    : w.label.slice(0, 3)
                }}
              </button>
            </div>
            <div class="entry-picker">
              <div class="entry-picker__header">
                <span class="entry-picker__day">{{
                  strategyLabels.weekday
                }}</span>
                <span class="entry-picker__time"
                  >{{ String(ui.entryHourUtc).padStart(2, "0") }}:00</span
                >
              </div>
              <div class="hour-grid">
                <button
                  v-for="h in 24"
                  :key="h - 1"
                  :class="{ active: ui.entryHourUtc === h - 1 }"
                  @click="
                    ui.entryHourUtc = h - 1;
                    openMenu = null;
                  "
                >
                  {{ String(h - 1).padStart(2, "0") }}
                </button>
              </div>
            </div>
          </div>
        </div>

        <!-- Hedge -->
        <div
          class="pill hedgePill"
          style="position: relative"
          role="button"
          tabindex="0"
          aria-haspopup="dialog"
          :aria-expanded="openMenu === 'hedge'"
          @keydown.enter.self.prevent="toggleMenu('hedge')"
          @keydown.space.self.prevent="toggleMenu('hedge')"
          @keydown.esc="openMenu = null"
          @click="toggleMenu('hedge')"
        >
          <span class="pillLabel">Hedge</span>
          <span class="pillValue">{{ strategyLabels.hedge }}</span>
          <div v-if="openMenu === 'hedge'" class="dropdown" @click.stop>
            <p v-if="holdsUnderlying">Holds 1 {{ underlying }} continuously across the selected date range, including gaps between option positions. Returns use its initial value; premiums are not reinvested.</p>
            <div class="freq-toggle-row">
              <span class="freq-row__label">Hedge</span>
              <label class="toggle-switch">
                <input type="checkbox" v-model="ui.hedgeEnabled" :disabled="holdsUnderlying" />
                <span class="toggle-slider"></span>
              </label>
            </div>
            <div v-if="!holdsUnderlying" class="hedge-mode-choices">
              <button type="button" :class="{ active: ui.hedgeMode === 'time' }" :disabled="!ui.hedgeEnabled" @click="ui.hedgeMode = 'time'">Time-based</button>
              <button type="button" :class="{ active: ui.hedgeMode === 'tolerance' }" :disabled="!ui.hedgeEnabled" @click="ui.hedgeMode = 'tolerance'">Delta tolerance</button>
            </div>
            <template v-if="ui.hedgeMode === 'time' || holdsUnderlying">
              <label class="freq-row__label" for="freq">Frequency</label>
              <input
                id="freq"
                class="freq-slider"
                type="range"
                min="1"
                max="24"
                step="1"
                :value="ui.hedgeIntervalHours"
                @input="updateHedgeInterval(Number($event.target.value))"
                :style="{ '--pct': hedgePct }"
                :disabled="!ui.hedgeEnabled"
                @change="openMenu = null"
              />
              <div class="freq-footer">
                <span class="freq-footer__edge">1h</span>
                <span class="freq-footer__value"
                  >Every {{ ui.hedgeIntervalHours }}h</span
                >
                <span class="freq-footer__edge">24h</span>
              </div>
            </template>
            <template v-else>
              <label class="freq-row__label" for="hedge-tolerance">Delta tolerance</label>
              <input id="hedge-tolerance" class="freq-slider" type="range" min="0" :max="HEDGE_TOLERANCE_OPTIONS.length - 1" step="1"
                v-model.number="hedgeToleranceIndex" :disabled="!ui.hedgeEnabled"
                :aria-valuetext="`Delta tolerance ±${ui.hedgeDeltaTolerance}`"
                :style="{ '--pct': `${hedgeToleranceIndex / (HEDGE_TOLERANCE_OPTIONS.length - 1) * 100}%` }" />
              <div class="freq-footer">
                <span class="freq-footer__edge">0.01</span>
                <span class="freq-footer__value">±{{ ui.hedgeDeltaTolerance }}</span>
                <span class="freq-footer__edge">0.5</span>
              </div>
              <p class="hedge-model-note">Opening delta, gamma, and the existing hedge set spot-price limits. Assume the nearer touched limit fills first, flatten delta there, then recalculate the opposite limit and check the other extreme. Each hedge — at open or intrabar — flattens net delta to zero rather than returning to the band edge. Equal distances use the lower-price limit first. Maximum two hedge trades per hour, including any opening hedge.</p>
              <p v-if="hedgeDiagnostics" class="hedge-model-note">{{ hedgeDiagnostics }}</p>
            </template>
          </div>
        </div>

        <!-- Exit -->
        <div
          class="pill exitPill"
          style="position: relative"
          role="button"
          tabindex="0"
          aria-haspopup="dialog"
          :aria-expanded="openMenu === 'exit'"
          @keydown.enter.self.prevent="toggleMenu('exit')"
          @keydown.space.self.prevent="toggleMenu('exit')"
          @keydown.esc="openMenu = null"
          @click="toggleMenu('exit')"
        >
          <span class="pillLabel">{{ ui.exitMode === "after_days" ? "Roll" : "Exit" }}</span>
          <span class="pillValue">{{ ui.exitMode === "after_days" ? `${ui.exitHoldDays}D` : strategyLabels.exit }}</span>
          <div
            v-if="openMenu === 'exit'"
            class="dropdown exit-dropdown"
            role="dialog"
            aria-label="Exit settings"
            @click.stop
          >
            <label class="freq-row__label">Close position</label>
            <div class="inst-choices exit-mode-choices">
              <button
                type="button"
                :class="[
                  'inst-choice',
                  { active: ui.exitMode === 'after_days' },
                ]"
                @click="ui.exitMode = 'after_days'"
              >
                Roll
              </button>
              <button
                type="button"
                :class="['inst-choice', { active: ui.exitMode === 'expiry' }]"
                @click="ui.exitMode = 'expiry'"
              >
                Option expiry
              </button>
              <button
                type="button"
                :class="[
                  'inst-choice',
                  { active: ui.exitMode === 'weekly_schedule' },
                ]"
                @click="ui.exitMode = 'weekly_schedule'"
              >
                Pick close
              </button>
            </div>
            <p class="exit-mode-explanation">{{ exitModeExplanation }}</p>
            <div v-if="ui.exitMode === 'after_days'" class="exit-mode-detail">
              <label class="freq-row__label">Roll every</label>
              <div class="inst-choices exit-day-choices">
                <button
                  v-for="days in rollDayOptions"
                  :key="days"
                  type="button"
                  :class="['inst-choice', { active: ui.exitHoldDays === days }]"
                  @click="
                    ui.exitHoldDays = days;
                    openMenu = null;
                  "
                >
                  {{ days }}D
                </button>
              </div>
            </div>
            <div
              v-else-if="ui.exitMode === 'weekly_schedule'"
              class="exit-mode-detail"
            >
              <label class="freq-row__label">Pick close day</label>
              <div class="inst-choices weekday-choices">
                <button
                  v-for="weekday in WEEKDAY_OPTIONS"
                  :key="weekday.value"
                  type="button"
                  :class="[
                    'inst-choice',
                    { active: Number(ui.exitWeekday) === weekday.value },
                  ]"
                  @click="ui.exitWeekday = weekday.value"
                >
                  {{ weekday.label.slice(0, 3) }}
                </button>
              </div>
              <div class="entry-picker exit-time-picker">
                <div class="entry-picker__header">
                  <span class="entry-picker__day">Pick close time</span>
                  <span class="entry-picker__time"
                    >{{ String(ui.exitHourUtc).padStart(2, "0") }}:00</span
                  >
                </div>
                <div class="hour-grid">
                  <button
                    v-for="hour in 24"
                    :key="hour - 1"
                    type="button"
                    :class="{ active: ui.exitHourUtc === hour - 1 }"
                    @click="
                      ui.exitHourUtc = hour - 1;
                      openMenu = null;
                    "
                  >
                    {{ String(hour - 1).padStart(2, "0") }}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Data range -->
        <div
          class="pill dataPill"
          style="position: relative"
          role="button"
          tabindex="0"
          aria-haspopup="dialog"
          :aria-expanded="openMenu === 'data'"
          @keydown.enter.self.prevent="toggleMenu('data')"
          @keydown.space.self.prevent="toggleMenu('data')"
          @keydown.esc="openMenu = null"
          @click="toggleMenu('data')"
        >
          <span class="pillLabel">Data</span>
          <span class="pillValue">{{ dataRangeLabel }}</span>
          <div
            v-if="openMenu === 'data'"
            class="dropdown data-dropdown"
            role="dialog"
            aria-label="Data settings"
            @click.stop
          >
            <div class="dataRangeHeader">
              <span class="freq-row__label">Backtest period</span>
              <button
                type="button"
                class="dataRangeReset"
                :disabled="isAllDataRange"
                @click="resetDataRange"
              >
                All data
              </button>
            </div>
            <div class="dataRangeValue">{{ dataRangeDetailLabel }}</div>
            <div class="dateRangeSlider dataRangeSlider" :style="dataRangeStyle">
              <span class="dateRangeTrack" aria-hidden="true"></span>
              <span class="dateRangeSelection" aria-hidden="true"></span>
              <input
                v-model.number="dataRangeStartModel"
                class="dateRangeInput"
                type="range"
                min="0"
                max="100"
                step="0.1"
                aria-label="Backtest period start"
                :aria-valuetext="dataRangeDateFormatter.format(selectedDataRange.start)"
              />
              <input
                v-model.number="dataRangeEndModel"
                class="dateRangeInput"
                type="range"
                min="0"
                max="100"
                step="0.1"
                aria-label="Backtest period end"
                :aria-valuetext="dataRangeDateFormatter.format(selectedDataRange.end)"
              />
            </div>
            <div class="dataRangeEndpoints">
              <span>{{ dataRangeDateFormatter.format(DATA_RANGE_START) }}</span>
              <span>{{ dataRangeDateFormatter.format(dataRangeAvailableEnd) }}</span>
            </div>
            <p class="dataRangeHint">
              Drag either handle to limit every backtest result to that period.
            </p>
          </div>
        </div>
      </div>

      <div class="spacer"></div>

      <div class="segmented">
        <div class="viewMenu">
          <button
            type="button"
            :class="[
              'segment',
              'viewMenuTrigger',
              { active: mode === 'single' },
            ]"
            aria-haspopup="menu"
            :aria-expanded="openMenu === 'single-view'"
            @click="mode === 'single' ? toggleMenu('single-view') : switchMode('single')"
          >
            <span>Single run</span>
          </button>
          <div v-if="openMenu === 'single-view'" class="viewDropdown" role="menu" aria-label="Single run view">
            <div class="viewDropdownSurface">
              <button
                type="button"
                role="menuitem"
                :class="{ active: mode === 'single' && chartMode === 'weekly' }"
                @click="selectSingleView('weekly')"
              >
                {{ showDailyPnl ? "Daily PnL" : "PnL by cycle" }}
              </button>
              <button
                type="button"
                role="menuitem"
                :class="{ active: mode === 'single' && chartMode === 'greeks' }"
                @click="selectSingleView('greeks')"
              >
                PnL attribution
              </button>
              <button
                v-if="ui.hedgeEnabled"
                type="button"
                role="menuitem"
                :class="{ active: mode === 'single' && chartMode === 'hedge' }"
                @click="selectSingleView('hedge')"
              >
                Hedge performance
              </button>
              <button
                type="button"
                role="menuitem"
                :class="{
                  active: mode === 'single' && chartMode === 'distribution',
                }"
                @click="selectSingleView('distribution')"
              >
                Distribution
              </button>
            </div>
          </div>
        </div>
        <button
          type="button"
          :class="['segment', { active: mode === 'sweep' }]"
          @click="switchMode('sweep')"
        >
          Sweep
        </button>
        <div class="viewMenu">
          <button
            type="button"
            :class="[
              'segment',
              'viewMenuTrigger',
              { active: STUDY_MODES.includes(mode) },
            ]"
            aria-haspopup="menu"
            :aria-expanded="openMenu === 'study-view'"
            @click="STUDY_MODES.includes(mode) ? toggleMenu('study-view') : switchMode('rv')"
          >
            <span>Study</span>
          </button>
          <div v-if="openMenu === 'study-view'" class="viewDropdown" role="menu" aria-label="Study view">
            <div class="viewDropdownSurface">
              <button
                type="button"
                role="menuitem"
                :class="{ active: mode === 'rv' }"
                @click="selectStudy('rv')"
              >
                RV
              </button>
              <button
                type="button"
                role="menuitem"
                :class="{ active: mode === 'iv' }"
                @click="selectStudy('iv')"
              >
                IV
              </button>
              <button
                type="button"
                role="menuitem"
                :class="{ active: mode === 'iv-rv' }"
                @click="selectStudy('iv-rv')"
              >
                IV-RV
              </button>
            </div>
          </div>
        </div>
      </div>
      <div class="topActions">
        <button
          v-if="mode === 'single'"
          class="saveButton topSaveButton"
          type="button"
          :disabled="csvExporting || attributionLoading || !cycleRows.length"
          :title="
            csvExporting
              ? 'Preparing CSV…'
              : 'Export one attribution-ready row per closed cycle as CSV'
          "
          aria-label="Export CSV"
          @click="handleExportCsv"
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
        <button
          class="saveButton topSaveButton"
          type="button"
          title="Save current chart as PNG"
          aria-label="Save PNG"
          :disabled="
            mode === 'single'
              ? mainRunUpdating || cycleDetailLoading || attributionLoading
              : mode === 'sweep'
                ? sweepRunning || !sweepResults.length
                : mode === 'rv'
                  ? ivRvLoading || !rvWeekdayInsights
                  : mode === 'iv'
                    ? ivRvLoading || !ivHeatmapInsights
                    : ivRvLoading || !ivRvRows.length
          "
          @click="handleSavePng"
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
            <path
              d="M14.5 4l1.4 2H20a2 2 0 012 2v10a2 2 0 01-2 2H4a2 2 0 01-2-2V8a2 2 0 012-2h4.1l1.4-2h5z"
            />
            <circle cx="12" cy="13" r="4" />
          </svg>
        </button>
      </div>
    </div>

    <div class="main">
      <RunHeadlineMetrics v-if="isMainRun" :summary="runDisplay?.summary" :drawdown="runDisplay?.drawdown"
        @highlight-drawdown="highlightDrawdown = $event" />
      <!-- Left metrics column -->
      <div class="metricsColumn">
        <template v-if="mode === 'single'">
          <div class="metric" tabindex="0" aria-describedby="metric-tooltip-1">
            <span id="metric-tooltip-1" class="metricTooltip" role="tooltip">Total cumulative strategy PnL in USD, including option and hedge PnL. This is profit or loss, not the account balance.</span>
            <div class="metricValue">{{ finalPnlValue }}</div>
            <div class="metricLabel">FINAL PNL</div>
          </div>
          <div class="metric" tabindex="0" aria-describedby="metric-tooltip-2">
            <span id="metric-tooltip-2" class="metricTooltip" role="tooltip">Arithmetic mean cycle return on entry notional, annualized using observed cycles per year. Not compounded CAGR.</span>
            <div class="metricValue">{{ annualizedReturnValue }}</div>
            <div class="metricLabel">ANN. RETURN</div>
          </div>
          <div class="metric" tabindex="0" aria-describedby="metric-tooltip-3">
            <span id="metric-tooltip-3" class="metricTooltip" role="tooltip">Sample standard deviation of cycle returns on entry notional, scaled by the square root of observed cycles per year. Assumes uncorrelated cycle returns; variable holding periods make this approximate.</span>
            <div class="metricValue">{{ annualizedVolatilityValue }}</div>
            <div class="metricLabel">ANN. VOLATILITY</div>
          </div>
          <div class="metric" tabindex="0" aria-describedby="metric-tooltip-4">
            <span id="metric-tooltip-4" class="metricTooltip" role="tooltip">Annualized mean cycle return on entry notional divided by annualized cycle return volatility. Assumes a zero risk-free rate.</span>
            <div class="metricValue">{{ sharpeValue }}</div>
            <div class="metricLabel">SHARPE</div>
          </div>
          <div class="metric" tabindex="0" aria-describedby="metric-tooltip-5">
            <span id="metric-tooltip-5" class="metricTooltip" role="tooltip">Largest peak-to-trough cumulative PnL loss as a percentage of notional, measured at cycle ends from an initial PnL of zero. Fixed-unit strategies use initial investment value as notional. Does not capture intra-cycle drawdowns.</span>
            <div class="metricValue maxdd">{{ maxDdValue }}</div>
            <div class="metricLabel">MAX DRAWDOWN</div>
          </div>
        </template>
        <template v-else-if="mode === 'sweep' && sweepInsights">
          <div class="metric" tabindex="0" aria-describedby="metric-tooltip-6">
            <span id="metric-tooltip-6" class="metricTooltip" role="tooltip">Parameter setting with the highest cumulative strategy PnL among the completed sweep runs. The label below shows its PnL in USD.</span>
            <div class="metricValue">{{ sweepInsights.bestPnl.label }}</div>
            <div class="metricLabel">
              BEST PNL · {{ formatUsd.format(sweepInsights.bestPnl.pnl) }}
            </div>
          </div>
          <div class="metric" tabindex="0" aria-describedby="metric-tooltip-7">
            <span id="metric-tooltip-7" class="metricTooltip" role="tooltip">Parameter setting with the highest finite annualized Sharpe ratio among the completed sweep runs. Sharpe uses cycle returns on entry notional and a zero risk-free rate.</span>
            <div class="metricValue">
              {{ sweepInsights.bestSharpe?.label || "—" }}
            </div>
            <div class="metricLabel">
              BEST SHARPE ·
              {{
                sweepInsights.bestSharpe
                  ? formatNumber.format(sweepInsights.bestSharpe.sharpe)
                  : "—"
              }}
            </div>
          </div>
          <div class="metric" tabindex="0" aria-describedby="metric-tooltip-8">
            <span id="metric-tooltip-8" class="metricTooltip" role="tooltip">Number of sweep runs with positive PnL out of all runs with valid PnL. The USD value below is the median PnL across those valid runs.</span>
            <div class="metricValue">
              {{ sweepInsights.profitable }}/{{ sweepInsights.total }}
            </div>
            <div class="metricLabel">
              PROFIT · {{ formatUsd.format(sweepInsights.medianPnl) }}
            </div>
          </div>
        </template>
        <template v-else-if="mode === 'iv-rv' && ivRvStats">
          <div class="metric" tabindex="0" aria-describedby="metric-tooltip-9">
            <span id="metric-tooltip-9" class="metricTooltip" role="tooltip">Mean annualized at-the-money implied volatility for the selected tenor over the displayed observations.</span>
            <div class="metricValue">{{ formatVol(ivRvStats.averageIv) }}</div>
            <div class="metricLabel">AVERAGE ATM IV</div>
          </div>
          <div class="metric" tabindex="0" aria-describedby="metric-tooltip-10">
            <span id="metric-tooltip-10" class="metricTooltip" role="tooltip">Mean annualized Parkinson realized volatility, estimated from high-low price ranges, over the displayed observations.</span>
            <div class="metricValue">{{ formatVol(ivRvStats.averageRv) }}</div>
            <div class="metricLabel">AVERAGE PARKINSON RV</div>
          </div>
          <div class="metric" tabindex="0" aria-describedby="metric-tooltip-11">
            <span id="metric-tooltip-11" class="metricTooltip" role="tooltip">Mean implied volatility minus mean Parkinson realized volatility over the displayed observations. The difference is in percentage points.</span>
            <div class="metricValue">{{ formatVol(ivRvStats.difference) }}</div>
            <div class="metricLabel">AVERAGE IV MINUS RV</div>
          </div>
        </template>
        <template v-else-if="mode === 'rv' && rvWeekdayInsights">
          <div class="metric" tabindex="0" aria-describedby="metric-tooltip-12">
            <span id="metric-tooltip-12" class="metricTooltip" role="tooltip">Mean annualized hourly Parkinson realized volatility across the observations included in the weekday analysis.</span>
            <div class="metricValue">
              {{ formatVol(rvWeekdayInsights.average) }}
            </div>
            <div class="metricLabel">AVERAGE HOURLY RV</div>
          </div>
          <div class="metric" tabindex="0" aria-describedby="metric-tooltip-13">
            <span id="metric-tooltip-13" class="metricTooltip" role="tooltip">Weekday with the lowest median annualized hourly Parkinson realized volatility. The label below shows that median.</span>
            <div class="metricValue">{{ rvWeekdayInsights.lowest.label }}</div>
            <div class="metricLabel">
              LOWEST MEDIAN · {{ formatVol(rvWeekdayInsights.lowest.median) }}
            </div>
          </div>
          <div class="metric" tabindex="0" aria-describedby="metric-tooltip-14">
            <span id="metric-tooltip-14" class="metricTooltip" role="tooltip">Weekday with the highest median annualized hourly Parkinson realized volatility. The label below shows that median.</span>
            <div class="metricValue">{{ rvWeekdayInsights.highest.label }}</div>
            <div class="metricLabel">
              HIGHEST MEDIAN · {{ formatVol(rvWeekdayInsights.highest.median) }}
            </div>
          </div>
        </template>
        <template v-else-if="mode === 'iv' && ivHeatmapInsights">
          <div class="metric" tabindex="0" aria-describedby="metric-tooltip-15">
            <span id="metric-tooltip-15" class="metricTooltip" role="tooltip">{{ `${ivHeatmapMetric === 'median' ? 'Median' : 'Mean'} annualized ${ivMeasureLabel} across the filtered observations.` }}</span>
            <div class="metricValue">
              {{ formatVol(ivHeatmapInsights.average) }}
            </div>
            <div class="metricLabel">
              {{ ivHeatmapMetric === "median" ? "MEDIAN" : "AVERAGE" }}
              {{ ivMeasureLabel }}
            </div>
          </div>
          <div class="metric" tabindex="0" aria-describedby="metric-tooltip-16">
            <span id="metric-tooltip-16" class="metricTooltip" role="tooltip">UTC weekday and hour bucket with the lowest selected mean or median constant-maturity implied volatility over the filtered observations.</span>
            <div class="metricValue">
              {{ ivHeatmapInsights.lowest.weekdayLabel }}
              {{ String(ivHeatmapInsights.lowest.hour).padStart(2, "0") }}:00
            </div>
            <div class="metricLabel">
              LOWEST BUCKET · {{ formatVol(ivHeatmapInsights.lowest.average) }}
            </div>
          </div>
          <div class="metric" tabindex="0" aria-describedby="metric-tooltip-17">
            <span id="metric-tooltip-17" class="metricTooltip" role="tooltip">UTC weekday and hour bucket with the highest selected mean or median constant-maturity implied volatility over the filtered observations.</span>
            <div class="metricValue">
              {{ ivHeatmapInsights.highest.weekdayLabel }}
              {{ String(ivHeatmapInsights.highest.hour).padStart(2, "0") }}:00
            </div>
            <div class="metricLabel">
              HIGHEST BUCKET ·
              {{ formatVol(ivHeatmapInsights.highest.average) }}
            </div>
          </div>
        </template>
      </div>

      <!-- Chart area -->
      <div class="chartColumn" :aria-busy="isMainRun && mainRunUpdating">
        <div v-if="mode === 'single' && !isMainRun" class="chartHeader">
          <div class="chartTitleRow">
            <button
              v-if="selectedCycle"
              class="backButton"
              type="button"
              @click="closeCycleDetail"
              title="Back to cycles"
            >
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2.25"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path d="M15 18l-6-6 6-6" />
              </svg>
            </button>
            <div class="chartTitle">
              <span>{{ chartTitle }}</span>
            </div>
          </div>
          <div class="chartSubtitle">{{ chartSubtitle }}</div>
          <div class="chartSourceSubtitle">{{ chartSourceSubtitle }}</div>
        </div>

        <div v-else-if="mode === 'sweep'" class="sweepHeader">
          <div>
            <div class="chartTitle">Parameter sweep</div>
            <div
              v-if="!sweepResults.length && !sweepRunning"
              class="chartSubtitle"
            >
              Compare one dimension while holding the current strategy settings
              fixed.
            </div>
          </div>
          <div class="sweepControls">
            <div
              class="sweepDimensionControl"
              role="group"
              aria-label="Sweep dimension"
            >
              <button
                v-for="dimension in availableSweepDimensions"
                :key="dimension.value"
                type="button"
                :class="{ active: sweepDimension === dimension.value }"
                :disabled="sweepRunning"
                @click="sweepDimension = dimension.value"
              >
                {{ dimension.label }}
              </button>
            </div>
          </div>
        </div>
        <div v-else-if="mode === 'iv-rv'" class="sweepHeader">
          <div>
            <div class="chartTitle">{{ underlying }} ATM IV vs Parkinson RV</div>
            <div class="chartSubtitle">
              Hourly source data through {{ ivRvSourceLatestLabel }} · RV uses the
              {{ ivRvAlignForward ? "following" : "trailing" }} tenor window
            </div>
          </div>
          <div class="ivRvRangeInline">
            <span class="ivRvRangeLabel">{{ ivRvRangeLabel }}</span>
            <div class="ivRvRangeControl">
              <div class="dateRangeSlider" :style="ivRvRangeStyle">
                <span class="dateRangeTrack" aria-hidden="true"></span>
                <span class="dateRangeSelection" aria-hidden="true"></span>
                <input
                  v-model.number="ivRvRangeStartModel"
                  class="dateRangeInput"
                  type="range"
                  min="0"
                  max="100"
                  step="0.1"
                  aria-label="Chart period start"
                />
                <input
                  v-model.number="ivRvRangeEndModel"
                  class="dateRangeInput"
                  type="range"
                  min="0"
                  max="100"
                  step="0.1"
                  aria-label="Chart period end"
                />
              </div>
            </div>
          </div>
          <div class="sweepControls">
            <div
              class="sweepDimensionControl"
              role="group"
              aria-label="Volatility tenor"
            >
              <button
                v-for="tenor in IV_RV_TENORS"
                :key="tenor"
                type="button"
                :class="{ active: ivRvTenor === tenor }"
                @click="ivRvTenor = tenor"
              >
                {{ tenor }}D
              </button>
            </div>
            <div
              class="sweepDimensionControl"
              role="group"
              aria-label="Chart sampling resolution"
            >
              <button
                v-for="resolution in IV_RV_RESOLUTIONS"
                :key="resolution"
                type="button"
                :class="{ active: ivRvResolution === resolution }"
                @click="ivRvResolution = resolution"
              >
                {{ resolution }}h
              </button>
            </div>
            <div
              class="sweepDimensionControl"
              role="group"
              aria-label="Chart overlays"
            >
              <button
                type="button"
                :class="{ active: ivRvShowIndex }"
                :aria-pressed="ivRvShowIndex"
                @click="ivRvShowIndex = !ivRvShowIndex"
              >
                Index
              </button>
              <button
                type="button"
                :class="{ active: ivRvAlignForward }"
                :aria-pressed="ivRvAlignForward"
                title="Compare each IV point with realized volatility over the following tenor"
                @click="ivRvAlignForward = !ivRvAlignForward"
              >
                Shift RV
              </button>
            </div>
          </div>
        </div>
        <div v-if="isMainRun && mainRunUpdating && runDisplay" class="updatingState" role="status">Updating results…</div>
        <div v-if="state.error" class="cycleDetailState error">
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
            !selectedCycle &&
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
            !selectedCycle &&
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
            mode === 'single' && !selectedCycle && chartMode === 'weekly'
          "
          ref="chartRef"
          :rows="runDisplay?.rows || []"
          :granularity="runDisplay?.granularity || 'cycle'"
          :highlight-drawdown="highlightDrawdown"
          :drawdown-interval="runDisplay?.drawdownInterval"
          :updating="mainRunUpdating"
          @select="handleCycleSelect"
        />
        <HedgePerformanceChart
          v-else-if="
            mode === 'single' && !selectedCycle && chartMode === 'hedge'
          "
          ref="chartRef"
          :rows="cycleRows"
          @select="handleCycleSelect"
        />
        <div
          v-else-if="
            mode === 'single' &&
            !selectedCycle &&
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
            !selectedCycle &&
            chartMode === 'greeks' &&
            attributionError
          "
          class="cycleDetailState error"
        >
          {{ attributionError }}
        </div>
        <GreekPnlChart
          v-else-if="
            mode === 'single' && !selectedCycle && chartMode === 'greeks'
          "
          ref="chartRef"
          :rows="attributionRows"
          :cycle-rows="attributionCycleRows"
          :underlying="underlying"
        />
        <FairValueDistributionPanel
          v-else-if="
            mode === 'single' && !selectedCycle && chartMode === 'distribution'
          "
          ref="chartRef"
          v-model:view-mode="distributionViewMode"
          :rows="cycleRows"
          :hedge-enabled="ui.hedgeEnabled"
          :underlying="underlying"
        />
        <div
          v-else-if="mode === 'single' && cycleDetailLoading"
          class="cycleDetailState"
        >
          Loading hourly detail…
        </div>
        <div
          v-else-if="mode === 'single' && cycleDetailError"
          class="cycleDetailState error"
        >
          {{ cycleDetailError }}
        </div>
        <CycleDetailChart
          v-else-if="mode === 'single'"
          ref="chartRef"
          :rows="cycleDetailRows"
          :break-evens="cycleBreakEvens"
          :zero-mtm-contours="cycleContours"
          :underlying="underlying"
        />

        <div v-else-if="mode === 'sweep'" class="sweepPanel">
          <div v-if="sweepRunning && !sweepResults.length" class="sweepEmpty">
            {{ sweepProgress || "Preparing sweep…" }}
          </div>

          <SweepResultsChart
            v-else-if="sweepResults.length"
            ref="sweepChartRef"
            class="sweepHistogram"
            :rows="sweepResults"
            :dimension="sweepDimension"
            :dimension-label="sweepDimensionLabel"
            @select="applySweepResult"
          />
          <div v-else class="sweepEmpty">
            No sweep results are available. Results include PnL, Sharpe,
            drawdown, and sample size.
          </div>
          <div v-if="sweepTiming" class="sweepPerformance">
            {{ sweepTiming.cells }} runs in
            {{ (sweepTiming.totalMs / 1000).toFixed(2) }}s · strategy
            {{ (sweepTiming.runMs / 1000).toFixed(2) }}s ·
            {{
              sweepTiming.reusedPreparedData
                ? "reused loaded data"
                : `load ${(sweepTiming.loadMs / 1000).toFixed(2)}s · prepare ${(sweepTiming.prepareMs / 1000).toFixed(2)}s`
            }}
          </div>
        </div>

        <div v-else-if="mode === 'iv-rv'" class="sweepPanel">
          <div v-if="ivRvError" class="sweepEmpty">{{ ivRvError }}</div>
          <IvRvChart
            v-else
            ref="ivRvChartRef"
            class="sweepHistogram"
            :rows="ivRvRows"
            :loading="ivRvLoading"
            :show-index="ivRvShowIndex"
          />
        </div>

        <div v-else-if="mode === 'iv'" class="sweepPanel rvCombinedPanel">
          <div v-if="ivRvError" class="sweepEmpty">{{ ivRvError }}</div>
          <div v-else class="rvCombinedCharts">
            <section class="rvChartSection rvHeatmapSection">
              <div class="rvSectionHeader">
                <div
                  class="sweepDimensionControl"
                  role="group"
                  aria-label="IV tenor"
                >
                  <button
                    v-for="tenor in IV_RV_TENORS"
                    :key="tenor"
                    type="button"
                    :class="{ active: ivRvTenor === tenor }"
                    @click="ivRvTenor = tenor"
                  >
                    {{ tenor }}D
                  </button>
                </div>
                <div class="ivRvRangeInline rvHeatmapRange">
                  <span class="ivRvRangeLabel">{{ ivRangeLabel }}</span>
                  <div class="ivRvRangeControl">
                    <div class="dateRangeSlider" :style="ivRangeStyle">
                      <span class="dateRangeTrack" aria-hidden="true"></span>
                      <span
                        class="dateRangeSelection"
                        aria-hidden="true"
                      ></span>
                      <input
                        v-model.number="ivRangeStartModel"
                        class="dateRangeInput"
                        type="range"
                        min="0"
                        max="100"
                        step="0.1"
                        aria-label="IV data period start"
                      />
                      <input
                        v-model.number="ivRangeEndModel"
                        class="dateRangeInput"
                        type="range"
                        min="0"
                        max="100"
                        step="0.1"
                        aria-label="IV data period end"
                      />
                    </div>
                  </div>
                </div>
                <div class="rvSectionActions">
                  <div
                    class="sweepDimensionControl heatmapMetricControl"
                    role="group"
                    aria-label="IV heatmap metric"
                  >
                    <button
                      type="button"
                      :class="{ active: ivHeatmapMetric === 'average' }"
                      @click="ivHeatmapMetric = 'average'"
                    >
                      Avg
                    </button>
                    <button
                      type="button"
                      :class="{ active: ivHeatmapMetric === 'median' }"
                      @click="ivHeatmapMetric = 'median'"
                    >
                      Median
                    </button>
                  </div>
                  <button
                    class="rvScreenshotButton rvDataLabelsButton"
                    :class="{ active: showIvHeatmapDataLabels }"
                    type="button"
                    :aria-pressed="showIvHeatmapDataLabels"
                    title="Show IV values in each heatmap cell"
                    @click="showIvHeatmapDataLabels = !showIvHeatmapDataLabels"
                  >
                    Data labels
                  </button>
                  <button
                    class="rvScreenshotButton"
                    type="button"
                    :disabled="ivRvLoading || !ivHeatmapInsights"
                    title="Save IV heatmap as PNG"
                    @click="saveIvHeatmap()"
                  >
                    <svg
                      width="13"
                      height="13"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="1.8"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      aria-hidden="true"
                    >
                      <path
                        d="M14.5 4l1.4 2H20a2 2 0 012 2v10a2 2 0 01-2 2H4a2 2 0 01-2-2V8a2 2 0 012-2h4.1l1.4-2h5z"
                      />
                      <circle cx="12" cy="13" r="4" />
                    </svg>
                    Screenshot
                  </button>
                </div>
              </div>
              <WeekdayHourHeatmap
                ref="ivChartRef"
                :cells="ivHeatmapCells"
                :loading="ivRvLoading"
                :aggregate-label="
                  ivHeatmapMetric === 'median' ? 'Median' : 'Mean'
                "
                :legend-label="`${ivHeatmapMetric === 'median' ? 'Median' : 'Avg'} ${ivRvTenor}D IV`"
                loading-message="Loading hourly implied volatility…"
                empty-message="No hourly implied-volatility observations."
                :aria-label="`${ivMeasureLabel} by weekday and UTC hour`"
                gradient-id="iv-hourly-red-gradient"
                :show-data-labels="showIvHeatmapDataLabels"
                :chart-title="`${underlying} ${ivMeasureLabel.toUpperCase()} · WEEKDAY × UTC HOUR`"
                :methodology="ivHeatmapMethodology"
              />
            </section>
            <section class="rvChartSection rvBoxplotSection">
              <div class="rvBoxplotToolbar">
                <div class="rvSectionActions">
                  <StyledSelectMenu
                    v-model="ivBoxplotMonths"
                    label="Months"
                    :options="MONTH_OPTIONS"
                    multiple
                    all-selected-label="All"
                  />
                  <button
                    class="rvScreenshotButton"
                    type="button"
                    :disabled="ivRvLoading || !ivWeekdayInsights"
                    title="Save weekday IV boxplot as PNG"
                    @click="saveIvBoxplot()"
                  >
                    <svg
                      width="13"
                      height="13"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="1.8"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      aria-hidden="true"
                    >
                      <path
                        d="M14.5 4l1.4 2H20a2 2 0 012 2v10a2 2 0 01-2 2H4a2 2 0 01-2-2V8a2 2 0 012-2h4.1l1.4-2h5z"
                      />
                      <circle cx="12" cy="13" r="4" />
                    </svg>
                    Screenshot
                  </button>
                </div>
              </div>
              <WeekdayRvBoxplot
                ref="ivBoxplotRef"
                :groups="ivBoxplotGroups"
                :loading="ivRvLoading"
                :chart-title="`${underlying} ${ivMeasureLabel.toUpperCase()} · DISTRIBUTION BY WEEKDAY`"
                methodology="Box = middle 50% · line = median · whiskers = 1.5× IQR · fill = mean IV"
                :y-axis-label="ivMeasureLabel"
                loading-message="Loading weekday implied volatility…"
                empty-message="No weekday implied-volatility observations."
                :aria-label="`${ivMeasureLabel} distribution by weekday`"
              />
            </section>
          </div>
        </div>

        <div v-else-if="mode === 'rv'" class="sweepPanel rvCombinedPanel">
          <div v-if="ivRvError" class="sweepEmpty">{{ ivRvError }}</div>
          <div v-else class="rvCombinedCharts">
            <section class="rvChartSection rvHeatmapSection">
              <div class="rvSectionHeader">
                <div class="ivRvRangeInline rvHeatmapRange">
                  <span class="ivRvRangeLabel">{{ rvRangeLabel }}</span>
                  <div class="ivRvRangeControl">
                    <div class="dateRangeSlider" :style="rvRangeStyle">
                      <span class="dateRangeTrack" aria-hidden="true"></span>
                      <span
                        class="dateRangeSelection"
                        aria-hidden="true"
                      ></span>
                      <input
                        v-model.number="rvRangeStartModel"
                        class="dateRangeInput"
                        type="range"
                        min="0"
                        max="100"
                        step="0.1"
                        aria-label="RV data period start"
                      />
                      <input
                        v-model.number="rvRangeEndModel"
                        class="dateRangeInput"
                        type="range"
                        min="0"
                        max="100"
                        step="0.1"
                        aria-label="RV data period end"
                      />
                    </div>
                  </div>
                </div>
                <div class="rvSectionActions">
                  <div
                    class="sweepDimensionControl heatmapMetricControl"
                    role="group"
                    aria-label="RV heatmap metric"
                  >
                    <button
                      type="button"
                      :class="{ active: rvHeatmapMetric === 'average' }"
                      @click="rvHeatmapMetric = 'average'"
                    >
                      Avg
                    </button>
                    <button
                      type="button"
                      :class="{ active: rvHeatmapMetric === 'median' }"
                      @click="rvHeatmapMetric = 'median'"
                    >
                      Median
                    </button>
                  </div>
                  <button
                    class="rvScreenshotButton rvDataLabelsButton"
                    :class="{ active: showHeatmapDataLabels }"
                    type="button"
                    :aria-pressed="showHeatmapDataLabels"
                    title="Show values in both heatmaps"
                    @click="showHeatmapDataLabels = !showHeatmapDataLabels"
                  >
                    Data labels
                  </button>
                  <button
                    class="rvScreenshotButton"
                    type="button"
                    :disabled="ivRvLoading || !rvWeekdayInsights"
                    title="Save heatmap as PNG"
                    @click="saveRvHeatmap()"
                  >
                    <svg
                      width="13"
                      height="13"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="1.8"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      aria-hidden="true"
                    >
                      <path
                        d="M14.5 4l1.4 2H20a2 2 0 012 2v10a2 2 0 01-2 2H4a2 2 0 01-2-2V8a2 2 0 012-2h4.1l1.4-2h5z"
                      />
                      <circle cx="12" cy="13" r="4" />
                    </svg>
                    Screenshot
                  </button>
                </div>
              </div>
              <WeekdayHourHeatmap
                ref="rvChartRef"
                :cells="rvHeatmapCells"
                :loading="ivRvLoading"
                :aggregate-label="
                  rvHeatmapMetric === 'median' ? 'Median' : 'Mean'
                "
                :legend-label="
                  rvHeatmapMetric === 'median'
                    ? 'Median RV (ann.)'
                    : 'Avg RV (ann.)'
                "
                :measure-label="`${rvHeatmapMetric === 'median' ? 'Median' : 'Mean'} annualized hourly RV`"
                :show-data-labels="showHeatmapDataLabels"
                chart-title="HOURLY REALIZED VOLATILITY · WEEKDAY × UTC HOUR"
                :methodology="`Method: ${rvHeatmapMetric === 'median' ? 'median' : 'mean'} annualized Parkinson RV within each UTC weekday/hour bucket; raw 1h observations.`"
              />
            </section>
            <section class="rvChartSection rvBoxplotSection">
              <div class="rvBoxplotToolbar">
                <div class="rvSectionActions">
                  <StyledSelectMenu
                    v-model="rvBoxplotMonths"
                    label="Months"
                    :options="MONTH_OPTIONS"
                    multiple
                    all-selected-label="All"
                  />
                  <button
                    class="rvScreenshotButton"
                    type="button"
                    :disabled="ivRvLoading || !rvWeekdayInsights"
                    title="Save weekday RV boxplot as PNG"
                    @click="saveRvBoxplot()"
                  >
                    <svg
                      width="13"
                      height="13"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="1.8"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      aria-hidden="true"
                    >
                      <path
                        d="M14.5 4l1.4 2H20a2 2 0 012 2v10a2 2 0 01-2 2H4a2 2 0 01-2-2V8a2 2 0 012-2h4.1l1.4-2h5z"
                      />
                      <circle cx="12" cy="13" r="4" />
                    </svg>
                    Screenshot
                  </button>
                </div>
              </div>
              <WeekdayRvBoxplot
                ref="rvBoxplotRef"
                :groups="rvBoxplotGroups"
                :loading="ivRvLoading"
              />
            </section>
            <section class="rvChartSection rvSecondaryAnalysisSection">
              <div class="rvSecondaryHeatmapBlock">
                <div class="rvSecondaryHeatmapToolbar">
                  <button
                    class="rvScreenshotButton"
                    type="button"
                    :disabled="
                      ivRvLoading || !standardizedVrHeatmapCells.length
                    "
                    title="Save variance-standardized VR(24) heatmap as PNG"
                    @click="saveStandardizedVrHeatmap()"
                  >
                    <svg
                      width="13"
                      height="13"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="1.8"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      aria-hidden="true"
                    >
                      <path
                        d="M14.5 4l1.4 2H20a2 2 0 012 2v10a2 2 0 01-2 2H4a2 2 0 01-2-2V8a2 2 0 012-2h4.1l1.4-2h5z"
                      />
                      <circle cx="12" cy="13" r="4" />
                    </svg>
                    Screenshot
                  </button>
                </div>
                <div class="rvSecondaryHeatmap">
                  <VarianceStandardizedVrHeatmap
                    ref="standardizedVrHeatmapRef"
                    :cells="standardizedVrHeatmapCells"
                    :loading="ivRvLoading"
                    :show-data-labels="showHeatmapDataLabels"
                    @select="selectStandardizedVrCell"
                  />
                </div>
              </div>
              <div class="rvTermStructureBlock">
                <div class="rvTermStructureToolbar">
                  <div class="rvSectionActions">
                    <StyledSelectMenu
                      v-model="serialAnchorWeekday"
                      label="Entry weekday"
                      :options="SERIAL_ANCHOR_WEEKDAY_OPTIONS"
                    />
                    <StyledSelectMenu
                      v-model="serialAnchorHour"
                      label="Entry hour UTC"
                      :options="HOUR_OPTIONS"
                    />
                    <button
                      class="rvScreenshotButton"
                      type="button"
                      :disabled="
                        ivRvLoading || !varianceRatioAnalysis.sampleSize
                      "
                      title="Save variance-ratio analysis as PNG"
                      @click="saveVarianceRatio()"
                    >
                      <svg
                        width="13"
                        height="13"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.8"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        aria-hidden="true"
                      >
                        <path
                          d="M14.5 4l1.4 2H20a2 2 0 012 2v10a2 2 0 01-2 2H4a2 2 0 01-2-2V8a2 2 0 012-2h4.1l1.4-2h5z"
                        />
                        <circle cx="12" cy="13" r="4" />
                      </svg>
                      Screenshot
                    </button>
                  </div>
                </div>
                <VarianceRatioDashboard
                  ref="varianceRatioRef"
                  :analysis="varianceRatioAnalysis"
                  :loading="ivRvLoading"
                  :underlying="underlying"
                />
              </div>
            </section>
          </div>
        </div>
        <div v-if="isMainRun" class="chartContext">
          <span>{{ runDisplay?.source || "Source: Thalex" }}</span>
          <span>{{ runDisplay?.granularity === "daily" ? "Daily" : "Cycle" }} PnL bars use an independent scale</span>
        </div>
      </div>
    </div>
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

.underlyingPicker {
  flex: none;
}

.underlyingPicker select {
  appearance: none;
  width: 57px;
  height: 38px;
  padding: 0;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  background: #111214;
  color: var(--color-text);
  font: 600 16px "Helvetica Neue", Helvetica, sans-serif;
  text-align: center;
  cursor: pointer;
}

.underlyingPicker select:focus-visible {
  outline: 1px solid var(--color-text-muted);
  outline-offset: 3px;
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
.dataPill {
  order: 4;
  box-sizing: border-box;
  width: 198px;
}

.dataPill .pillValue {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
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

.instrument-dropdown {
  width: min(460px, calc(100vw - 20px));
  min-width: min(460px, calc(100vw - 20px));
  left: -1px;
  right: auto;
  background: #0a0b0e;
  border: 0;
  border-radius: 0;
  box-shadow: none;
  padding: 14px 12px;
}

/* Make the content inside instrument dropdown scale horizontally to the new width */
.instrument-dropdown .inst-field {
  width: 100%;
}
.instrument-dropdown .inst-choices {
  width: 100%;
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

.data-dropdown {
  right: 0;
  left: auto;
  box-sizing: border-box;
  width: 390px;
  min-width: 0;
  max-width: calc(100vw - 20px);
  min-height: 160px;
  padding: 15px 16px 13px;
  border-color: rgba(255, 255, 255, 0.09);
  border-radius: 12px;
  background: #0f0f12;
}

.dataRangeHeader,
.dataRangeEndpoints {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.dataRangeReset {
  padding: 4px 7px;
  border: 0;
  border-radius: 5px;
  background: rgba(255, 255, 255, 0.07);
  color: #cfd2d6;
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}

.dataRangeReset:disabled {
  color: #555b62;
  cursor: default;
}

.dataRangeValue {
  height: 18px;
  margin-top: 13px;
  color: #e8eaed;
  font-size: 13px;
  line-height: 18px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.dataRangeSlider {
  margin-top: 12px;
}

.pill .data-dropdown input.dateRangeInput {
  -webkit-appearance: none;
  appearance: none;
  position: absolute;
  inset: 0;
  width: 100%;
  height: 26px;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
  pointer-events: none;
}

.dataRangeEndpoints {
  margin-top: 3px;
  color: #626870;
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}

.dataRangeEndpoints span {
  white-space: nowrap;
}

.dataRangeHint {
  margin: 11px 0 0;
  color: #777d85;
  font-size: 11px;
  line-height: 1.4;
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
  text-transform: uppercase;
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

.structure-choices,
.maturity-choices {
  gap: 0;
}
.structure-choices .inst-choice,
.maturity-choices .inst-choice {
  font-family: inherit;
  flex: 1;
  border-radius: 0;
}
.structure-choices .inst-choice {
  display: flex;
  align-items: center;
  justify-content: center;
  line-height: 1.15;
}
.structure-choices .inst-choice:first-child,
.maturity-choices .inst-choice:first-child {
  border-radius: 3px 0 0 3px;
}
.structure-choices .inst-choice:last-child,
.maturity-choices .inst-choice:last-child {
  border-radius: 0 3px 3px 0;
  border-left: none;
}
.structure-choices .inst-choice + .inst-choice,
.maturity-choices .inst-choice + .inst-choice {
  margin-left: -1px;
}

.structure-choices {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0;
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: 4px;
}
.structure-choices .inst-choice {
  margin: 0;
  border-radius: 0;
  border: 0;
}
.structure-choices .inst-choice:nth-child(3n + 2),
.structure-choices .inst-choice:nth-child(3n + 3) {
  margin-left: 0;
  border-left: 1px solid rgba(255, 255, 255, 0.18);
}
.structure-choices .inst-choice:nth-child(n + 4) {
  margin-top: 0;
  border-top: 1px solid rgba(255, 255, 255, 0.18);
}

.maturity-choices {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0;
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: 4px;
}
.maturity-choices .inst-choice {
  margin: 0;
  border: 0;
  border-radius: 0;
}
.maturity-choices .inst-choice:nth-child(3n + 2),
.maturity-choices .inst-choice:nth-child(3n + 3) {
  margin-left: 0;
  border-left: 1px solid rgba(255, 255, 255, 0.18);
}
.maturity-choices .inst-choice:nth-child(n + 4) {
  margin-top: 0;
  border-top: 1px solid rgba(255, 255, 255, 0.18);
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
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, 0.055);
  border-radius: 8px;
  background: #090a0d;
}

.rvCombinedPanel {
  overflow: hidden;
}

.rvCombinedPanel :deep(.styledSelect) {
  font-size: 10px;
}
.rvCombinedPanel :deep(.styledSelectMenu button) {
  font-size: 11px;
}
.rvCombinedPanel :deep(.styledSelectCheck) {
  font-size: 12px;
}

.rvCombinedCharts {
  --study-edge-x: 18px;
  --study-edge-y: 16px;
  --study-section-gap: 24px;
  --study-divider-offset: 12px;
  height: 100%;
  min-height: 0;
  overflow-y: auto;
  padding: var(--study-edge-y) var(--study-edge-x) 28px;
}

.rvChartSection {
  width: 100%;
  min-width: 0;
  height: 470px;
  display: flex;
  flex-direction: column;
}

.rvHeatmapSection {
  --heatmap-plot-left: max(84px, calc((100% - 1186px) / 2));
  height: 544px;
  position: relative;
}

.rvHeatmapSection :deep(.chartWrap) {
  margin-top: 0;
}

.rvHeatmapSection .rvSectionHeader {
  position: absolute;
  z-index: 8;
  top: 0;
  right: 0;
  left: 0;
  min-height: 0;
  padding: 0;
  display: grid;
  grid-template-columns: auto auto;
  grid-template-rows: 30px 24px;
  justify-content: end;
  align-items: center;
  column-gap: 7px;
  row-gap: 8px;
  pointer-events: none;
}

.rvHeatmapSection .rvSectionHeader > .sweepDimensionControl {
  grid-column: 1;
  grid-row: 1;
  pointer-events: auto;
}

.rvHeatmapSection .rvSectionActions {
  grid-column: 2;
  grid-row: 1;
  pointer-events: auto;
}

.rvHeatmapSection .rvHeatmapRange {
  position: absolute;
  top: 60px;
  left: var(--heatmap-plot-left);
  margin: 0;
  pointer-events: auto;
}

.rvBoxplotSection {
  height: 450px;
  position: relative;
  margin-top: var(--study-section-gap);
}

.rvBoxplotSection::before {
  content: "";
  position: absolute;
  top: calc(-1 * var(--study-divider-offset));
  left: 0;
  right: 0;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
}

.rvBoxplotToolbar {
  position: absolute;
  z-index: 8;
  top: 0;
  right: 0;
}

.rvSecondaryAnalysisSection {
  height: auto;
  min-height: 750px;
  position: relative;
  margin-top: var(--study-section-gap);
}

.rvSecondaryAnalysisSection::before {
  content: "";
  position: absolute;
  top: calc(-1 * var(--study-divider-offset));
  left: 0;
  right: 0;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
}

.rvSectionHeader {
  flex: 0 0 auto;
  min-height: 30px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 0 12px;
}

.rvSecondaryHeatmapBlock {
  position: relative;
}

.rvSecondaryHeatmap {
  display: flex;
  flex: 0 0 486px;
  width: 100%;
  min-width: 0;
  height: 486px;
}

.rvSecondaryHeatmapToolbar {
  position: absolute;
  z-index: 8;
  top: 0;
  right: 0;
  min-height: 0;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  padding: 0;
}

.rvTermStructureBlock {
  position: relative;
  margin-top: var(--study-section-gap);
}

.rvTermStructureBlock::before {
  content: "";
  position: absolute;
  top: calc(-1 * var(--study-divider-offset));
  left: 0;
  right: 0;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
}

.rvTermStructureToolbar {
  min-height: 30px;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  padding: 0 0 8px;
}

.rvSectionActions {
  display: flex;
  align-items: center;
  gap: 7px;
}

.rvScreenshotButton {
  height: 24px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0 9px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 5px;
  background: rgba(255, 255, 255, 0.025);
  color: #8f949b;
  font: inherit;
  font-size: 11.5px;
  cursor: pointer;
}

.rvScreenshotButton:hover:not(:disabled) {
  border-color: rgba(255, 255, 255, 0.2);
  background: rgba(255, 255, 255, 0.06);
  color: #f2f3f5;
}

.rvScreenshotButton:disabled {
  cursor: default;
  opacity: 0.45;
}

.rvDataLabelsButton.active {
  border-color: rgba(255, 255, 255, 0.28);
  background: rgba(255, 255, 255, 0.12);
  color: #f2f3f5;
}

.rvChartSection :deep(.chartWrap) {
  flex: 1;
  height: auto;
}

.sweepHistogram {
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: auto;
}

.sweepEmpty {
  height: 100%;
  display: grid;
  place-items: center;
  color: #666c73;
  font-size: 13px;
}

.sweepPerformance {
  position: absolute;
  right: 12px;
  bottom: 8px;
  padding: 5px 8px;
  border-radius: 5px;
  background: rgba(10, 11, 14, 0.88);
  color: #626870;
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
}

.ivRvRangeControl {
  width: 220px;
}

.ivRvRangeInline {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-left: auto;
}

.rvHeatmapRange {
  height: 24px;
  margin-left: 0;
}

.ivRvRangeLabel {
  color: #626870;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.dateRangeSlider {
  position: relative;
  height: 18px;
}

.dateRangeTrack,
.dateRangeSelection {
  position: absolute;
  top: 7px;
  height: 3px;
  border-radius: 999px;
  pointer-events: none;
}

.dateRangeTrack {
  left: 0;
  right: 0;
  background: rgba(245, 245, 245, 0.2);
}

.dateRangeSelection {
  left: var(--range-start);
  right: calc(100% - var(--range-end));
  background: #d8dadd;
}

.dateRangeInput {
  -webkit-appearance: none;
  appearance: none;
  position: absolute;
  inset: 0;
  width: 100%;
  height: 18px;
  margin: 0;
  background: transparent;
  pointer-events: none;
}

.dateRangeInput:focus {
  outline: none;
}
.dateRangeInput::-webkit-slider-runnable-track {
  height: 3px;
  background: transparent;
}
.dateRangeInput::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 8px;
  height: 8px;
  margin-top: -2.5px;
  border: 0;
  border-radius: 50%;
  background: #f5f5f7;
  cursor: pointer;
  pointer-events: auto;
}
.dateRangeInput::-moz-range-track {
  height: 3px;
  background: transparent;
}
.dateRangeInput::-moz-range-thumb {
  width: 8px;
  height: 8px;
  border: 0;
  border-radius: 50%;
  background: #f5f5f7;
  cursor: pointer;
  pointer-events: auto;
}

.dataRangeSlider {
  height: 26px;
}

.dataRangeSlider .dateRangeTrack,
.dataRangeSlider .dateRangeSelection {
  top: 11px;
  height: 4px;
}

.dataRangeSlider .dateRangeSelection {
  background: #fff;
}

.dataRangeSlider .dateRangeInput {
  height: 26px;
}

.dataRangeSlider .dateRangeInput::-webkit-slider-thumb {
  width: 14px;
  height: 14px;
  margin-top: -5px;
  border: 2px solid #0f0f12;
  background: #fff;
  box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.32);
}

.dataRangeSlider .dateRangeInput::-moz-range-thumb {
  width: 14px;
  height: 14px;
  border: 2px solid #0f0f12;
  background: #fff;
  box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.32);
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
  text-transform: uppercase;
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
  text-transform: uppercase;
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

  .dataPill {
    width: 140px;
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
  .dataPill { width: auto; }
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
  .hedgePill .dropdown, .exitPill .dropdown, .dataPill .dropdown { left: auto; right: 0; }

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
.topBar { padding: 0 34px; gap: 22px; border-bottom: 0; height: 64px; }
.configPills { gap: 22px; align-items: center; }
.pill { border-color: transparent; border-radius: 5px; padding: 8px 5px; gap: 8px; transition: background 120ms, color 120ms; }
.pill:hover, .pill:focus-visible, .pill[aria-expanded="true"] { background: #ffffff08; border-color: transparent; outline: none; }
.pill:focus-visible { outline: 1px solid #767c86; outline-offset: 3px; }
.pillLabel { color: #898e97; font-size: 14px; }
.pillValue { font-size: 14px; font-weight: 400; }
.instrumentPill { min-width: 0; }
.instrumentPill > .pillValue { font-weight: 650; overflow: hidden; text-overflow: ellipsis; }
.dataPill { width: auto; }
.segmented { background: transparent; padding: 0; gap: 8px; }
.segment { font-weight: 400; font-size: 14px; padding-inline: 10px; transition: background 120ms, color 120ms; }
.segment.active { background: transparent; color: #f0f1f3; }
.segment:hover, .segment:focus-visible { background: #ffffff08; color: #f0f1f3; }
.viewDropdown { visibility: visible; opacity: 1; pointer-events: auto; transform: none; }
.topSaveButton { border-color: transparent; width: 30px; height: 32px; color: #898e97; }
.topSaveButton:hover { border-color: transparent; background: #ffffff08; color: #f0f1f3; }
.topActions { gap: 14px; }
.dropdown { top: calc(100% + 8px); }
.instrument-dropdown { border: 1px solid #282b30; border-radius: 8px; background: #101216; }
.instrument-dropdown .underlyingPicker select { height: 30px; width: 70px; font-size: 13px; }
.liveRun .main { flex-direction: column; padding: 0 62px 42px; gap: 16px; }
.liveRun .metricsColumn { display: none; }
.liveRun .chartColumn { position: relative; gap: 0; }
.chartContext { display: flex; justify-content: space-between; gap: 16px; font-size: 10px; line-height: 1.4; color: #626974; padding: 8px 74px 0; }
.updatingState { position: absolute; top: 0; right: 32px; color: #a0a7b1; font-size: 11px; z-index: 2; }
@media(max-width: 1280px) {
  .topBar { padding-inline: 22px; gap: 14px; }
  .configPills { gap: 12px; }
  .pill { padding: 8px 3px; }
  .pillLabel, .pillValue { font-size: 12px; }
  .segment { font-size: 13px; padding-inline: 7px; }
  .segmented { gap: 2px; }
  .topActions { gap: 6px; }
}
@media(max-width: 1080px) {
  .topBar { height: auto; min-height: 64px; flex-wrap: wrap; padding: 14px 22px; gap: 10px; }
  .configPills { flex-wrap: wrap; }
  .dataPill { width: auto; }
}
@media(max-width: 960px) {
  .configPills { order: 0; width: 100%; gap: 8px 16px; }
  .topBar .spacer { display: none; }
  .segmented { margin-right: auto; }
  .liveRun .main { padding: 0 22px 28px; gap: 8px; }
  .liveRun .chartColumn { min-height: 460px; height: 60dvh; flex: none; }
  .chartContext { padding-inline: 28px; flex-wrap: wrap; gap: 3px; }
  .updatingState { right: 0; }
}
@media(max-width: 600px) {
  .instrumentPill { flex-basis: 100%; }
  .instrumentPill > .pillValue { font-size: 14px; }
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

</style>
