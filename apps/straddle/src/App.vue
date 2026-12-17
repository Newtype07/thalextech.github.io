<script setup>
import {
  computed,
  nextTick,
  onMounted,
  onUnmounted,
  reactive,
  ref,
  watch,
} from "vue";
import { buildInitiallyHedgedThetaCone, buildThetaCone } from "./theta-cone.js";
import { getAvailableStraddles } from "./straddle-selection.js";
import { coneExpiryMarkerLabel, coneMarkerLabel, coneMarkerOffsets } from "./cone-markers.js";
import StyledSelectMenu from "./components/StyledSelectMenu.vue";
import HistoryPeriodPicker from "../../../lib/components/HistoryPeriodPicker.vue";
import CopyChartButton from "../../../lib/components/CopyChartButton.vue";
import { indexStrokeForDensity } from "../../../lib/components/indexStrokeForDensity.js";
import {
  automaticPnlLookbackFor,
  automaticResolutionFor,
  fetchStraddleIndexHistory,
  fetchStraddleMarkHistory,
  MAX_STRADDLE_LOOKBACK_SECONDS,
} from "./straddle-history.js";
import OptionPnlChart from "./components/OptionPnlChart.vue";
import PnlAttribution from "./components/PnlAttribution.vue";
import { buildStraddlePnlHistory } from "./pnl-history.js";
import { exportStraddlePnlToPng } from "./export-pnl.js";
import { PNL_SUBPLOT_GAP } from "./pnl-chart-layout.js";
import StraddleBreakEvenChart from "./components/StraddleBreakEvenChart.vue";
import {
  fetchIndexHistory,
  fetchInstruments,
  fetchLatestIndexPrice,
  fetchMarkHistory,
  InvalidHistoryResponseError,
} from "../../../lib/thalex.js";

const RESOLUTION_CONFIG = {
  60: { label: "1m", resolution: "1m", interval_seconds: 60 },
  300: { label: "5m", resolution: "5m", interval_seconds: 5 * 60 },
  900: { label: "15m", resolution: "15m", interval_seconds: 15 * 60 },
  3600: { label: "1h", resolution: "1h", interval_seconds: 60 * 60 },
  14400: { label: "4h", resolution: "4h", interval_seconds: 4 * 60 * 60 },
  86400: { label: "1d", resolution: "1d", interval_seconds: 24 * 60 * 60 },
};
const MAX_HISTORY_POINT_LIMIT = 10000;
const MIN_AUTO_SPOT_LOOKBACK_SECONDS = 30 * 24 * 60 * 60;
const pnlSubplotGap = `${PNL_SUBPLOT_GAP}px`;
const ALL_MATURITIES_FORWARD_SECONDS = 30 * 24 * 60 * 60;
const ALL_MATURITIES_BREAK_EVEN_FORWARD_SECONDS = 60 * 24 * 60 * 60;
const DEFAULT_CIRCLE_SIZE = 4;
const MIN_CIRCLE_SIZE = 2;
const MAX_CIRCLE_SIZE = 12;
const MIN_DATA_DATE = new Date("2025-09-30T00:00:00Z");
const ALL_MATURITIES_VALUE = "all";
const ALL_MATURITIES_MARK_POINTS = 30;
const ALL_MATURITIES_MARK_INTERVAL_SECONDS = 60;
const PUT_BREAK_EVEN_COLOR = "#ca6660";
const CALL_BREAK_EVEN_COLOR = "#3aaa7a";
const PRICE_LABEL_COLOR = "#e3e4e7";
const BREAK_EVEN_MAX_OPACITY = 0.9;
const BREAK_EVEN_MIN_OPACITY = 0.3;
const CONE_MODE_TOOLTIP = "Curves show the prices needed to break even when closing at each date; at expiry they reach strike ± premium. Assumes constant implied volatility, zero rates and no fees, from the latest loaded index close. The cone can be asymmetric when the straddle has directional exposure.";

const INITIAL_HEDGE_TOOLTIP = "Offsets each straddle’s initial delta with a fixed underlying hedge. Both cone edges start at the current price. Break-evens include the hedge’s profit or loss, so expiry levels differ from strike ± premium. The hedge is not rebalanced. Assumes constant implied volatility, zero rates and no fees.";

const UNDERLYING_OPTIONS = [
  { value: "BTCUSD", label: "BTC" },
  { value: "ETHUSD", label: "ETH" },
];

const ui = reactive({
  resolutionChoice: "auto",
  optionMaturity: "",
  optionStrike: "",
  mode: "breakeven",
  coneMode: false,
  hedgeInitialDelta: false,
  showDayMarkers: true,
  circleSize: DEFAULT_CIRCLE_SIZE,
  loading: false,
  error: "",
});
const isConeMode = computed(() => ui.mode === "breakeven" && ui.coneMode);
const isInitiallyHedgedCone = computed(() => isConeMode.value && ui.hedgeInitialDelta);
const chartMode = computed(() => isConeMode.value ? "cone" : ui.mode);
const chartModes = [
  { value: "breakeven", label: "Break-even" },
  { value: "cone", label: "Theta cone", tooltip: CONE_MODE_TOOLTIP },
  { value: "straddle", label: "Straddle P&L" },
];
function selectChartMode(mode) {
  ui.mode = mode === "cone" ? "breakeven" : mode;
  if (mode !== "straddle") ui.coneMode = mode === "cone";
  closeSettings();
}
const underlying = ref("BTCUSD");
const allInstruments = ref([]);
const data = reactive({
  optionInstruments: [],
  callMark: {},
  putMark: {},
  index: {},
});
const allMaturityMarks = ref({});
const chartRef = ref(null);
const straddleWorkspaceRef = ref(null);
const pnlRange = ref(null);
const breakEvenChartRef = ref(null);
const settingsMenuRef = ref(null);
const settingsButtonRef = ref(null);
const settingsOpen = ref(false);
const isInitializing = ref(true);
let prefetchedIndexForInitialLoad = null;
let loadRequestId = 0;
let pendingStrikeRetry = null;

const maturityFormatter = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "2-digit",
  year: "2-digit",
  timeZone: "UTC",
});
const strikeFormatter = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 0,
});
const compactPriceFormatter = new Intl.NumberFormat("en-US", {
  notation: "compact",
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const formatChartPrice = value => Math.abs(value) >= 1000
  ? compactPriceFormatter.format(value).toLowerCase()
  : strikeFormatter.format(value);


const pnlManualLookback = ref(null);
const breakEvenManualLookback = ref(null);
const activeManualLookback = () => ui.mode === "straddle" ? pnlManualLookback : breakEvenManualLookback;
const isAutomaticPeriod = computed(() => activeManualLookback().value === null);
const pnlNow = ref(Date.now() / 1000);
watch(() => ui.mode === "straddle" && isAutomaticPeriod.value, (automatic, _, onCleanup) => {
  if (!automatic) return;
  const updateNow = () => { pnlNow.value = Date.now() / 1000; };
  updateNow();
  const timer = setInterval(updateNow, 60_000);
  onCleanup(() => clearInterval(timer));
});
const requestedLookback = computed(() => {
  if (ui.mode === "straddle") {
    return pnlManualLookback.value ?? automaticPnlLookbackFor(selectedMaturityTs.value - pnlNow.value);
  }
  const forwardSpan = isAllMaturities.value
    ? ALL_MATURITIES_FORWARD_SECONDS
    : selectedMaturityTs.value - Date.now() / 1000;
  const automatic = Math.max(MIN_AUTO_SPOT_LOOKBACK_SECONDS, 2 * forwardSpan);
  return isConeMode.value ? automatic : breakEvenManualLookback.value ?? automatic;
});
const historyPointLimit = interval => ui.mode === "breakeven"
  ? Math.max(MAX_HISTORY_POINT_LIMIT, Math.ceil(MIN_AUTO_SPOT_LOOKBACK_SECONDS / interval) + 1)
  : MAX_HISTORY_POINT_LIMIT;
const supportedResolutions = computed(() => Object.entries(RESOLUTION_CONFIG).filter(([, config]) =>
  Math.round(requestedLookback.value / config.interval_seconds) + 1 <= historyPointLimit(config.interval_seconds),
));
const resolutionSelection = computed({
  get: () => supportedResolutions.value.some(([key]) => key === ui.resolutionChoice) ? ui.resolutionChoice : "auto",
  set: value => { ui.resolutionChoice = value; },
});
const resolutionKey = computed(() => {
  if (resolutionSelection.value !== "auto") return resolutionSelection.value;
  return automaticResolutionFor(requestedLookback.value);
});
const resolutionOptions = computed(() => [
  { value: "auto", label: resolutionSelection.value === "auto" ? `Auto · ${RESOLUTION_CONFIG[resolutionKey.value].label}` : "Auto" },
  ...supportedResolutions.value.map(([value, { label }]) => ({ value, label })),
]);
const historyInterval = computed(() => RESOLUTION_CONFIG[resolutionKey.value].interval_seconds);
const periodPointCount = computed(() => Math.max(2, Math.round(requestedLookback.value / historyInterval.value) + 1));
const periodPointLimit = computed(() =>
  Math.max(periodPointCount.value + 1, Math.ceil(MAX_STRADDLE_LOOKBACK_SECONDS / historyInterval.value) + 1),
);
const maxPointsToFetch = computed(() => breakEvenTimeWindow.value?.pointCount
  ?? Math.min(MAX_HISTORY_POINT_LIMIT, periodPointCount.value));

function updatePeriod(pointCount) {
  activeManualLookback().value = (pointCount - 1) * historyInterval.value;
  ui.resolutionChoice = "auto";
}

function useAutoPeriod() {
  activeManualLookback().value = null;
  ui.resolutionChoice = "auto";
}

const chartCircleSize = computed(() => {
  const value = Number(ui.circleSize);
  if (!Number.isFinite(value)) return DEFAULT_CIRCLE_SIZE;
  return Math.max(MIN_CIRCLE_SIZE, Math.min(MAX_CIRCLE_SIZE, value));
});

const toggleSettings = async () => {
  settingsOpen.value = !settingsOpen.value;
  if (settingsOpen.value) {
    await nextTick();
    settingsButtonRef.value?.focus?.();
  }
};

const closeSettings = () => {
  settingsOpen.value = false;
};

const handleDocumentPointerDown = (event) => {
  if (!settingsOpen.value) return;
  const target = event?.target;
  if (!(target instanceof Node)) return;
  if (settingsMenuRef.value?.contains(target) || settingsButtonRef.value?.contains(target)) return;
  closeSettings();
};

const normalizeCreateTimeSeconds = (value) => {
  const ts = Number(value);
  if (!Number.isFinite(ts) || ts <= 0) return null;
  return ts;
};

const normalizeOptionInstrument = (instrument) => {
  if (!instrument || typeof instrument !== "object") return instrument;
  return {
    ...instrument,
    create_time_s: normalizeCreateTimeSeconds(
      instrument.create_time ?? instrument.create_time_ms,
    ),
    expiration_ts: Number(instrument.expiration_timestamp),
    strike: Number(instrument.strike_price),
    option_type_normalized: (instrument.option_type || "call").toLowerCase(),
  };
};

const getOldestOptionInstrument = (instruments) => {
  let oldest = null;
  for (const instrument of instruments || []) {
    const created = Number(instrument?.create_time_s);
    if (!oldest || created < Number(oldest.create_time_s)) {
      oldest = instrument;
    }
  }
  return oldest;
};

const getMiddleStrikeValue = (strikes) => {
  if (!strikes?.length) return "";
  const midIndex = Math.floor(strikes.length / 2);
  return strikes[midIndex]?.value ?? "";
};

const getLatestIndexClose = (rows) => {
  if (!rows?.length) return null;
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const value = rows[i]?.index_price_close;
    if (Number.isFinite(value)) return value;
  }
  return null;
};

const getTimestampRange = () => {
  const now = Math.floor(Date.now() / 1000);
  const resolutionConfig = RESOLUTION_CONFIG[resolutionKey.value];
  const resolution = resolutionConfig?.resolution;
  const seconds =
    resolutionConfig?.interval_seconds ?? Number(resolutionKey.value) ?? 0;
  const safeSeconds = Number.isFinite(seconds) && seconds > 0 ? seconds : 3600;
  const to = now - (now % safeSeconds) - (resolution === "4h" ? 3600 : 0);
  return {
    resolution,
    from: to - safeSeconds * (maxPointsToFetch.value - 1),
    to,
  };
};

const optionMaturities = computed(() => {
  const expirations = Array.from(
    new Set(
      data.optionInstruments
        .map((instrument) => instrument?.expiration_ts)
        .filter((ts) => Number.isFinite(ts) && ts > 0),
    ),
  ).sort((a, b) => a - b);
  return expirations.map(ts => {
    const date = maturityFormatter.format(new Date(ts * 1000));
    return { value: String(ts), label: `${date} UTC`, menuLabel: date };
  });
});

const isAllMaturities = computed(() => ui.optionMaturity === ALL_MATURITIES_VALUE);
const selectedMaturityTs = computed(() => Number(ui.optionMaturity));
const selectedStrike = computed(() => Number(ui.optionStrike));
const availableStraddles = computed(() =>
  getAvailableStraddles(data.optionInstruments, Math.floor(Date.now() / 1000)),
);
const allMaturityStraddles = computed(() =>
  availableStraddles.value.filter(straddle => straddle.strike === selectedStrike.value),
);
const breakEvenTimeWindow = computed(() => {
  if (ui.mode !== "breakeven") return null;
  const interval = historyInterval.value;
  const rows = data.index[resolutionKey.value] || [];
  const entryTs = rows.reduce((latest, row) =>
    Number.isFinite(row?.ts) && Number.isFinite(row?.index_price_close)
      ? Math.max(latest, row.ts) : latest, 0) || Math.floor(Date.now() / 1000 / interval) * interval;
  const allMaturitiesHorizon = isConeMode.value
    ? ALL_MATURITIES_FORWARD_SECONDS : ALL_MATURITIES_BREAK_EVEN_FORWARD_SECONDS;
  const to = isAllMaturities.value ? entryTs + allMaturitiesHorizon : selectedMaturityTs.value;
  const forwardSpan = to - entryTs;
  if (!Number.isFinite(forwardSpan) || forwardSpan <= 0) return null;

  const lookbackBasis = isAllMaturities.value ? ALL_MATURITIES_FORWARD_SECONDS : forwardSpan;
  const automaticSpan = Math.max(MIN_AUTO_SPOT_LOOKBACK_SECONDS, 2 * lookbackBasis);
  const targetSpan = isConeMode.value ? automaticSpan : breakEvenManualLookback.value ?? automaticSpan;
  const intervals = isConeMode.value ? Math.ceil(targetSpan / interval) : Math.round(targetSpan / interval);
  const pointCount = Math.min(historyPointLimit(interval), Math.max(2, intervals + 1));
  return {
    from: entryTs - (isConeMode.value ? targetSpan : interval * (pointCount - 1)),
    to,
    pointCount,
  };
});
const breakEvenTimeDomain = computed(() => breakEvenTimeWindow.value
  ? [new Date(breakEvenTimeWindow.value.from * 1000), new Date(breakEvenTimeWindow.value.to * 1000)]
  : null);

const maturityDropdownOptions = computed(() => {
  const base = optionMaturities.value;
  if (ui.mode === "breakeven" && base.length > 1) {
    return [{ value: ALL_MATURITIES_VALUE, label: "All maturities" }, ...base];
  }
  return base;
});

const optionStrikes = computed(() => {
  const pairs = isAllMaturities.value ? availableStraddles.value
    : availableStraddles.value.filter(straddle => straddle.expiryTs === selectedMaturityTs.value);
  return [...new Set(pairs.map(straddle => straddle.strike))]
    .sort((a, b) => a - b)
    .map(strike => ({ value: String(strike), label: strikeFormatter.format(strike) }));
});

function getNextHigherStrike(threshold) {
  return optionStrikes.value.find((option) => Number(option.value) > threshold)?.value;
}

const noHigherStrikeMessage = "No higher strike with option history is available for this maturity. Select a strike to continue.";

const selectedCallInstrument = computed(() => {
  const maturityTs = selectedMaturityTs.value;
  const strike = selectedStrike.value;
  return (
    data.optionInstruments.find((instrument) => {
      const expirationMatch = instrument?.expiration_ts === maturityTs;
      const strikeMatch = instrument?.strike === strike;
      const typeMatch = instrument?.option_type_normalized === "call";
      return expirationMatch && strikeMatch && typeMatch;
    }) || null
  );
});

const selectedPutInstrument = computed(() => {
  const maturityTs = selectedMaturityTs.value;
  const strike = selectedStrike.value;
  return (
    data.optionInstruments.find((instrument) => {
      const expirationMatch = instrument?.expiration_ts === maturityTs;
      const strikeMatch = instrument?.strike === strike;
      const typeMatch = instrument?.option_type_normalized === "put";
      return expirationMatch && strikeMatch && typeMatch;
    }) || null
  );
});

const optionInstrumentName = computed(() => {
  const callName = selectedCallInstrument.value?.instrument_name || "";
  if (!callName) return "";
  const parts = callName.split("-");
  if (parts.length >= 2) {
    return `${parts[0]}-${parts[1]}-STRADDLE`;
  }
  return `${callName}-STRADDLE`;
});

const underlyingLabel = computed(
  () =>
    UNDERLYING_OPTIONS.find((option) => option.value === underlying.value)
      ?.label || underlying.value,
);
const breakEvenSubtitle = computed(() => isAllMaturities.value
  ? `${allMaturityStraddles.value.length} of ${optionMaturities.value.length} maturities at this strike`
  : "");
const chartExportTitle = computed(() => {
  const expiry = isAllMaturities.value ? "All maturities"
    : maturityFormatter.format(new Date(selectedMaturityTs.value * 1000));
  const strike = strikeFormatter.format(selectedStrike.value);
  const view = isInitiallyHedgedCone.value ? "Hedged theta cone"
    : chartModes.find(mode => mode.value === chartMode.value).label;
  return `${underlyingLabel.value} · ${expiry} · ${strike} · ${view}`;
});

function breakEvenEndpointLabel(date, side, value) {
  const arrow = side === "low" ? "↓" : "↑";
  const price = formatChartPrice(value);
  const color = side === "low" ? PUT_BREAK_EVEN_COLOR : CALL_BREAK_EVEN_COLOR;
  return {
    color,
    label: `${date} ${arrow} ${price}`,
    labelColor: PRICE_LABEL_COLOR,
    labelOpacity: 1,
    labelSegments: [
      { text: date },
      { text: ` ${arrow} `, color },
      { text: price },
    ],
  };
}

const allMaturityBreakEvenLevels = computed(() => {
  if (!isAllMaturities.value) return [];
  const marks = allMaturityMarks.value;
  const straddles = allMaturityStraddles.value;
  const spot = getLatestIndexClose(data.index[resolutionKey.value] || []);

  const entries = [];
  for (const s of straddles) {
    const call = marks[s.callInstrumentName];
    const put = marks[s.putInstrumentName];
    if (!Number.isFinite(call) || !Number.isFinite(put)) continue;
    const straddleMark = call + put;
    entries.push({
      expiryTs: s.expiryTs,
      low: s.strike - straddleMark,
      high: s.strike + straddleMark,
      date: maturityFormatter.format(new Date(s.expiryTs * 1000)),
    });
  }
  if (!entries.length) return [];

  const distances = Number.isFinite(spot)
    ? entries.flatMap((e) => [Math.abs(e.low - spot), Math.abs(e.high - spot)])
    : [];
  const minDist = distances.length ? Math.min(...distances) : 0;
  const maxDist = distances.length ? Math.max(...distances) : 0;
  const opacityFor = (value) => {
    if (!Number.isFinite(spot) || maxDist <= minDist) return BREAK_EVEN_MAX_OPACITY;
    const t = (Math.abs(value - spot) - minDist) / (maxDist - minDist);
    return BREAK_EVEN_MAX_OPACITY - (BREAK_EVEN_MAX_OPACITY - BREAK_EVEN_MIN_OPACITY) * t;
  };

  const levels = [];
  for (const e of entries) {
    levels.push({
      id: `be-low-${e.expiryTs}`,
      value: e.low,
      ...breakEvenEndpointLabel(e.date, "low", e.low),
      opacity: opacityFor(e.low),
      expiryTs: e.expiryTs,
    });
    levels.push({
      id: `be-high-${e.expiryTs}`,
      value: e.high,
      ...breakEvenEndpointLabel(e.date, "high", e.high),
      opacity: opacityFor(e.high),
      expiryTs: e.expiryTs,
    });
  }
  return levels;
});

const latestMarkValue = (rows, fields) => {
  for (let i = (rows?.length || 0) - 1; i >= 0; i -= 1) {
    for (const field of fields) {
      const value = rows[i]?.[field];
      if (Number.isFinite(value)) return value;
    }
  }
  return null;
};

const latestMarkClose = (rows) => latestMarkValue(rows, ["mark_price_close"]);

const breakEvenMetrics = computed(() => {
  const strike = selectedStrike.value;
  if (!Number.isFinite(strike)) return null;
  const callClose = latestMarkClose(data.callMark[resolutionKey.value] || []);
  const putClose = latestMarkClose(data.putMark[resolutionKey.value] || []);
  if (!Number.isFinite(callClose) || !Number.isFinite(putClose)) return null;
  const straddleMark = callClose + putClose;
  return {
    straddleMark,
    breakEvenLow: strike - straddleMark,
    breakEvenHigh: strike + straddleMark,
  };
});

const breakEvenActualData = computed(() =>
  (data.index[resolutionKey.value] || [])
    .filter((row) => Number.isFinite(row?.ts) && Number.isFinite(row?.index_price_close))
    .sort((a, b) => a.ts - b.ts)
    .slice(-maxPointsToFetch.value)
    .filter(row => !breakEvenTimeWindow.value || row.ts >= breakEvenTimeWindow.value.from)
    .map((row) => ({
      date: new Date(row.ts * 1000),
      value: row.index_price_close,
      low: row.index_price_low,
      high: row.index_price_high,
    })),
);

const breakEvenProjectedData = computed(() => {
  const actual = breakEvenActualData.value;
  if (!actual.length) return [];
  const targetTs = breakEvenTimeWindow.value?.to;
  if (!Number.isFinite(targetTs)) return [];
  const lastActual = actual[actual.length - 1];
  const targetDate = new Date(targetTs * 1000);
  if (!(targetDate > lastActual.date)) return [];
  return [
    { date: lastActual.date, value: lastActual.value },
    { date: targetDate, value: lastActual.value },
  ];
});

const breakEvenCurrentIndex = computed(() => {
  const actual = breakEvenActualData.value;
  return actual.length ? actual[actual.length - 1].value : null;
});

const thetaCones = computed(() => {
  if (!isConeMode.value) return [];
  const actual = breakEvenActualData.value;
  const latest = actual[actual.length - 1];
  if (!latest) return [];
  const entryTs = latest.date.getTime() / 1000;
  const chartEnd = breakEvenTimeWindow.value?.to;
  const entries = isAllMaturities.value
    ? allMaturityStraddles.value.map(straddle => ({
        ...straddle,
        premium: Number.isFinite(allMaturityMarks.value[straddle.callInstrumentName]) &&
          Number.isFinite(allMaturityMarks.value[straddle.putInstrumentName])
          ? allMaturityMarks.value[straddle.callInstrumentName] + allMaturityMarks.value[straddle.putInstrumentName]
          : NaN,
      }))
    : [{ expiryTs: selectedMaturityTs.value, strike: selectedStrike.value,
        premium: breakEvenMetrics.value?.straddleMark }];
  return entries.flatMap(entry => {
    const buildCone = isInitiallyHedgedCone.value ? buildInitiallyHedgedThetaCone : buildThetaCone;
    const visibleEnd = Math.min(entry.expiryTs, chartEnd ?? entry.expiryTs);
    const visibleDuration = visibleEnd - entryTs;
    const cone = buildCone({
      spot: latest.value, strike: entry.strike, premium: entry.premium,
      entryTs, expiryTs: entry.expiryTs,
      holdingPeriods: [visibleDuration, ...(ui.showDayMarkers ? coneMarkerOffsets(visibleDuration) : [])],
    });
    return cone ? [{
      ...cone, id: String(entry.expiryTs), expiryTs: entry.expiryTs,
      points: cone.points.filter(point => point.date.getTime() <= visibleEnd * 1000),
    }] : [];
  });
});

const coneDayMarkers = computed(() => {
  if (!ui.showDayMarkers || !thetaCones.value.length) return [];
  const cone = thetaCones.value.reduce((longest, candidate) =>
    candidate.expiryTs > longest.expiryTs ? candidate : longest);
  const entry = cone.points[0];
  const terminal = cone.points[cone.points.length - 1];
  const duration = (terminal.date.getTime() - entry.date.getTime()) / 1000;
  const markers = coneMarkerOffsets(duration).flatMap(seconds => {
    const point = cone.points.find(candidate =>
      candidate.date.getTime() === entry.date.getTime() + seconds * 1000);
    return point ? [{
      id: `hold-${seconds}`, date: point.date, low: point.low, high: point.high,
      referenceValue: breakEvenCurrentIndex.value, label: coneMarkerLabel(seconds),
    }] : [];
  });
  return [...markers, {
    id: "hold-expiry", date: terminal.date, low: terminal.low, high: terminal.high,
    referenceValue: breakEvenCurrentIndex.value, label: coneExpiryMarkerLabel(duration),
  }];
});

const chartBreakEvenLevels = computed(() => {
  if (!isConeMode.value) return allMaturityBreakEvenLevels.value;
  return thetaCones.value.flatMap(cone => {
    const terminal = cone.points[cone.points.length - 1];
    const expiry = new Date(cone.expiryTs * 1000);
    const labelBasis = terminal.date < expiry ? "Break-even after holding for 30 days" : "Expiry break-even";
    return ["low", "high"].map(side => ({
      id: `be-${side}-${cone.expiryTs}`,
      expiryTs: cone.expiryTs,
      value: terminal[side],
      ...breakEvenEndpointLabel(maturityFormatter.format(expiry), side, terminal[side]),
      opacity: 0.8,
      tooltip: isInitiallyHedgedCone.value
        ? `${labelBasis}, including a fixed hedge of the initial delta. Assumes constant implied volatility and excludes fees.`
        : `${labelBasis}. Assumes constant implied volatility and excludes fees.`,
      points: cone.points.map(point => ({ date: point.date, value: point[side] })),
    }));
  });
});
const coneUnavailableCount = computed(() => isConeMode.value
  ? (isAllMaturities.value ? allMaturityStraddles.value.length : 1) - thetaCones.value.length
  : 0);

const canSavePng = computed(() =>
  ui.mode === "straddle"
    ? mainSeries.value.length > 0
    : breakEvenActualData.value.length > 0,
);


const mainSeries = computed(() => {
  const index = data.index[resolutionKey.value] || [];
  const callMark = data.callMark[resolutionKey.value] || [];
  const putMark = data.putMark[resolutionKey.value] || [];
  const callByTs = new Map();
  const putByTs = new Map();
  let callMinTs = null;
  let callMaxTs = null;
  let putMinTs = null;
  let putMaxTs = null;

  for (const row of callMark) {
    const ts = row?.ts;
    if (!Number.isFinite(ts)) continue;
    callByTs.set(ts, row);
    if (callMinTs == null || ts < callMinTs) callMinTs = ts;
    if (callMaxTs == null || ts > callMaxTs) callMaxTs = ts;
  }
  for (const row of putMark) {
    const ts = row?.ts;
    if (!Number.isFinite(ts)) continue;
    putByTs.set(ts, row);
    if (putMinTs == null || ts < putMinTs) putMinTs = ts;
    if (putMaxTs == null || ts > putMaxTs) putMaxTs = ts;
  }

  const result = [];
  for (const point of index) {
    const ts = point?.ts;
    if (!Number.isFinite(ts)) continue;
    if (ts * 1000 < MIN_DATA_DATE.getTime()) continue;
    if (
      Number.isFinite(callMinTs) &&
      Number.isFinite(callMaxTs) &&
      (ts < callMinTs || ts > callMaxTs)
    ) {
      continue;
    }
    if (
      Number.isFinite(putMinTs) &&
      Number.isFinite(putMaxTs) &&
      (ts < putMinTs || ts > putMaxTs)
    ) {
      continue;
    }

    const callPoint = callByTs.get(ts);
    const putPoint = putByTs.get(ts);
    if (!callPoint || !putPoint) continue;

    const straddleMark =
      Number.isFinite(callPoint.mark_price_close) &&
      Number.isFinite(putPoint.mark_price_close)
        ? callPoint.mark_price_close + putPoint.mark_price_close
        : null;
    if (!Number.isFinite(straddleMark)) continue;

    result.push({
      ...point,
      date: new Date(ts * 1000),
      iv_close: Number.isFinite(callPoint.iv_close) ? callPoint.iv_close : null,
      option_mark_price: straddleMark,
    });
  }
  return result.slice(-maxPointsToFetch.value);
});

const straddlePnlHistory = computed(() => {
  const series = mainSeries.value;
  const from = pnlRange.value?.from ?? series[0]?.ts;
  const to = pnlRange.value?.to ?? series.at(-1)?.ts;
  return buildStraddlePnlHistory({
    index: (data.index[resolutionKey.value] || []).filter(row => row.ts >= from && row.ts <= to),
    callMark: data.callMark[resolutionKey.value] || [],
    putMark: data.putMark[resolutionKey.value] || [],
    callInstrument: selectedCallInstrument.value,
    putInstrument: selectedPutInstrument.value,
    intervalSeconds: RESOLUTION_CONFIG[resolutionKey.value].interval_seconds,
  });
});

const fetchChartIndexHistory = (params, requestId) =>
  fetchStraddleIndexHistory(params, () => requestId === loadRequestId);

async function loadAllMaturities() {
  const requestId = ++loadRequestId;
  ui.loading = true;
  ui.error = "";

  const { resolution, from, to } = getTimestampRange();
  // Chart resolution controls the lookback, not the age of the entry prices.
  // A newly listed maturity may have minute marks before its first daily candle.
  const markTo = Math.floor(Date.now() / 1000 / ALL_MATURITIES_MARK_INTERVAL_SECONDS) * ALL_MATURITIES_MARK_INTERVAL_SECONDS;
  const markFrom = markTo - ALL_MATURITIES_MARK_INTERVAL_SECONDS * (ALL_MATURITIES_MARK_POINTS - 1);
  const snapshotRange = { resolution: "1m", from: markFrom, to: markTo, count: ALL_MATURITIES_MARK_POINTS };

  try {
    const [history, recentIndex] = await Promise.all([
      fetchChartIndexHistory({ index_name: underlying.value, resolution, from, to, count: maxPointsToFetch.value }, requestId),
      fetchIndexHistory({ index_name: underlying.value, ...snapshotRange }),
    ]);
    if (requestId !== loadRequestId) return;
    const snapshot = recentIndex.filter(row => Number.isFinite(row?.ts) && Number.isFinite(row?.index_price_close))
      .sort((a, b) => a.ts - b.ts).at(-1);
    if (!snapshot) throw new Error("No recent index price available for the all-maturities snapshot.");
    const index = [...history.filter(row => row.ts < snapshot.ts), snapshot];

    const straddles = allMaturityStraddles.value;

    if (!straddles.length) {
      data.index[resolutionKey.value] = index;
      allMaturityMarks.value = {};
      return;
    }

    const names = [];
    for (const s of straddles) names.push(s.callInstrumentName, s.putInstrumentName);
    const results = await Promise.all(
      names.map((name) =>
        fetchMarkHistory({
          instrument_name: name,
          ...snapshotRange,
        }).catch(() => []),
      ),
    );
    if (requestId !== loadRequestId) return;

    const marks = {};
    results.forEach((rows, i) => {
      // Mixing spot and option closes from different times can put the premium
      // below intrinsic value and make an otherwise valid cone impossible to fit.
      const close = rows.find(row => row.ts === snapshot.ts)?.mark_price_close;
      if (Number.isFinite(close)) marks[names[i]] = close;
    });
    data.index[resolutionKey.value] = index;
    allMaturityMarks.value = marks;
  } catch (e) {
    if (requestId !== loadRequestId) return;
    ui.error = e instanceof Error ? e.message : String(e);
  } finally {
    if (requestId === loadRequestId) {
      ui.loading = false;
    }
  }
}

async function load({ callInstrument, putInstrument, allowStrikeFallback }) {
  if (!callInstrument && !putInstrument) return;
  const requestId = ++loadRequestId;

  ui.loading = true;
  ui.error = "";

  const { resolution, from, to } = getTimestampRange();
  const canUsePrefetchedIndex =
    prefetchedIndexForInitialLoad &&
    prefetchedIndexForInitialLoad.resolutionKey === resolutionKey.value &&
    prefetchedIndexForInitialLoad.maxPoints === maxPointsToFetch.value;
  const prefetchedIndex = canUsePrefetchedIndex
    ? prefetchedIndexForInitialLoad.rows
    : null;
  if (canUsePrefetchedIndex) {
    prefetchedIndexForInitialLoad = null;
  }

  try {
    const indexName =
      callInstrument?.underlying || putInstrument?.underlying || underlying.value;
    const callName = callInstrument?.instrument_name || "";
    const putName = putInstrument?.instrument_name || "";

    const loadMark = async (instrument_name) => {
      if (!instrument_name) return [];
      try {
        const parameters = {
          instrument_name,
          resolution,
          from,
          to,
          count: Math.min(maxPointsToFetch.value, MAX_HISTORY_POINT_LIMIT),
        };
        return await fetchStraddleMarkHistory(parameters, () => requestId === loadRequestId, ui.mode === "straddle");
      } catch (error) {
        if (allowStrikeFallback && error instanceof InvalidHistoryResponseError) return [];
        throw error;
      }
    };

    const indexPromise = prefetchedIndex
      ? Promise.resolve(prefetchedIndex)
      : fetchChartIndexHistory({
          index_name: indexName,
          resolution,
          from,
          to,
          count: maxPointsToFetch.value,
        }, requestId);

    const [mainIndex, callMark, putMark] = await Promise.all([
      indexPromise,
      loadMark(callName),
      loadMark(putName),
    ]);

    if (requestId !== loadRequestId) return;

    if (allowStrikeFallback && (!callMark.length || !putMark.length)) {
      const higherStrike = getNextHigherStrike(selectedStrike.value);
      if (!higherStrike) throw new Error(noHigherStrikeMessage);
      pendingStrikeRetry = { maturity: ui.optionMaturity, strike: higherStrike };
      ui.optionStrike = higherStrike;
      return;
    }

    data.index[resolutionKey.value] = mainIndex || [];
    data.callMark[resolutionKey.value] = callMark || [];
    data.putMark[resolutionKey.value] = putMark || [];
  } catch (e) {
    if (requestId !== loadRequestId) return;
    ui.error = e instanceof Error ? e.message : String(e);
    data.index = {};
    data.callMark = {};
    data.putMark = {};
  } finally {
    if (requestId === loadRequestId) {
      ui.loading = false;
    }
  }
}

function handleSelectBreakEven(id) {
  if (!isAllMaturities.value) return;
  const match = /^be-(?:low|high)-(\d+)$/.exec(String(id));
  if (!match) return;
  const expiryTs = match[1];
  const straddle = allMaturityStraddles.value.find((s) => String(s.expiryTs) === expiryTs);
  if (!straddle) return;
  ui.optionMaturity = expiryTs;
  ui.optionStrike = String(straddle.strike);
}

function renderChartPng(callbacks = {}) {
  const base = isAllMaturities.value
    ? `straddle-${selectedStrike.value}-all-maturities`
    : optionInstrumentName.value || "straddle";
  const filenameBase = resolutionKey.value ? `${base}-${resolutionKey.value}` : base;
  const options = { ...callbacks, filename: `${filenameBase}.png` };
  if (ui.mode !== "straddle") options.title = chartExportTitle.value;
  if (ui.mode === "straddle" && pnlRange.value) {
    exportStraddlePnlToPng(straddleWorkspaceRef.value, options);
    return;
  }

  const chart = ui.mode === "straddle" ? chartRef.value : breakEvenChartRef.value;
  if (!chart) {
    callbacks.onError?.(new Error("No chart is available to export."));
    return;
  }
  if (ui.mode !== "straddle") {
    const suffix = isInitiallyHedgedCone.value ? "theta-cone-initial-hedge" : isConeMode.value ? "theta-cone" : "break-even";
    options.filename = `${filenameBase}-${suffix}.png`;
  }
  chart.exportPng(options);
}

const rebuildOptionInstruments = () => {
  data.optionInstruments = (allInstruments.value || [])
    .filter((i) => i?.type === "option" && i?.underlying === underlying.value)
    .map(normalizeOptionInstrument)
    .sort(
      (a, b) =>
        (a.expiration_ts || 0) - (b.expiration_ts || 0) ||
        (a.strike || 0) - (b.strike || 0),
    );
};

const selectDefaultStrike = (spot) => {
  const indexPrice = Number.isFinite(spot?.index_price_close)
    ? spot.index_price_close
    : getLatestIndexClose(data.index[resolutionKey.value]);
  if (!Number.isFinite(indexPrice)) {
    ui.optionStrike = getMiddleStrikeValue(optionStrikes.value);
    return;
  }
  ui.optionStrike = getNextHigherStrike(indexPrice) ?? "";
  if (!ui.optionStrike && optionStrikes.value.length) {
    ui.error = "No listed straddle strike is above spot. Select a strike to continue.";
  }
};

const switchUnderlying = async (next) => {
  if (next === underlying.value) return;
  if (!UNDERLYING_OPTIONS.some((opt) => opt.value === next)) return;
  const previousMaturity = ui.optionMaturity;
  loadRequestId += 1;
  ui.loading = true;
  ui.error = "";
  underlying.value = next;
  data.callMark = {};
  data.putMark = {};
  data.index = {};
  ui.optionMaturity = "";
  ui.optionStrike = "";
  prefetchedIndexForInitialLoad = null;
  isInitializing.value = true;
  try {
    rebuildOptionInstruments();
    const prefetchedResolutionKey = resolutionKey.value;
    const { resolution, from, to } = getTimestampRange();
    const pointCount = maxPointsToFetch.value;
    const [prefetchedIndex, spot] = await Promise.all([
      fetchChartIndexHistory({
        index_name: next,
        resolution,
        from,
        to,
        count: pointCount,
      }, loadRequestId),
      fetchLatestIndexPrice(next).catch(() => null),
    ]);
    data.index[prefetchedResolutionKey] = prefetchedIndex || [];
    prefetchedIndexForInitialLoad = {
      resolutionKey: prefetchedResolutionKey,
      maxPoints: pointCount,
      rows: prefetchedIndex || [],
    };

    const expiries = optionMaturities.value
      .map((option) => Number(option.value))
      .filter((ts) => Number.isFinite(ts));

    let preservedMaturity = "";
    if (previousMaturity === ALL_MATURITIES_VALUE) {
      preservedMaturity = ALL_MATURITIES_VALUE;
    } else if (previousMaturity && expiries.includes(Number(previousMaturity))) {
      preservedMaturity = previousMaturity;
    }

    if (preservedMaturity) {
      ui.optionMaturity = preservedMaturity;
    } else {
      const nowSeconds = Math.floor(Date.now() / 1000);
      const oneWeekAhead = nowSeconds + 7 * 24 * 60 * 60;
      const upcomingExpiries = expiries.filter((ts) => ts > nowSeconds);
      const candidateExpiries = upcomingExpiries.length ? upcomingExpiries : expiries;
      const closestExpiry = candidateExpiries.reduce((best, ts) => {
        if (!Number.isFinite(best)) return ts;
        const bestDistance = Math.abs(best - oneWeekAhead);
        const currentDistance = Math.abs(ts - oneWeekAhead);
        return currentDistance < bestDistance ? ts : best;
      }, NaN);
      if (Number.isFinite(closestExpiry)) {
        ui.optionMaturity = String(closestExpiry);
      }
    }
    selectDefaultStrike(spot);
  } finally {
    isInitializing.value = false;
    ui.loading = false;
  }
};

onMounted(async () => {
  document.addEventListener("pointerdown", handleDocumentPointerDown);
  ui.loading = true;
  try {
    const prefetchedResolutionKey = resolutionKey.value;
    const { resolution, from, to } = getTimestampRange();
    const pointCount = maxPointsToFetch.value;
    const [fetchedInstruments, prefetchedIndex, spot] = await Promise.all([
      fetchInstruments(),
      fetchChartIndexHistory({
        index_name: underlying.value,
        resolution,
        from,
        to,
        count: pointCount,
      }, loadRequestId),
      fetchLatestIndexPrice(underlying.value).catch(() => null),
    ]);

    allInstruments.value = fetchedInstruments || [];
    rebuildOptionInstruments();

    const nowSeconds = Math.floor(Date.now() / 1000);
    const oneWeekAhead = nowSeconds + 7 * 24 * 60 * 60;
    const expiries = optionMaturities.value
      .map((option) => Number(option.value))
      .filter((ts) => Number.isFinite(ts));
    const upcomingExpiries = expiries.filter((ts) => ts > nowSeconds);
    const candidateExpiries = upcomingExpiries.length ? upcomingExpiries : expiries;
    const closestExpiry = candidateExpiries.reduce((best, ts) => {
      if (!Number.isFinite(best)) return ts;
      const bestDistance = Math.abs(best - oneWeekAhead);
      const currentDistance = Math.abs(ts - oneWeekAhead);
      return currentDistance < bestDistance ? ts : best;
    }, NaN);
    if (Number.isFinite(closestExpiry)) {
      ui.optionMaturity = String(closestExpiry);
    }

    data.index[prefetchedResolutionKey] = prefetchedIndex || [];
    prefetchedIndexForInitialLoad = {
      resolutionKey: prefetchedResolutionKey,
      maxPoints: pointCount,
      rows: prefetchedIndex || [],
    };

    selectDefaultStrike(spot);
  } finally {
    isInitializing.value = false;
    ui.loading = false;
  }
});

onUnmounted(() => {
  document.removeEventListener("pointerdown", handleDocumentPointerDown);
});


watch(
  optionMaturities,
  (maturities) => {
    if (!maturities.length) {
      ui.optionMaturity = "";
      return;
    }
    const maturityValues = maturities.map((maturity) => maturity.value);
    if (maturityValues.includes(ui.optionMaturity) ||
        (ui.optionMaturity === ALL_MATURITIES_VALUE && ui.mode === "breakeven" && maturities.length > 1)) return;
    const oldest = getOldestOptionInstrument(data.optionInstruments);
    ui.optionMaturity =
      oldest && Number.isFinite(oldest.expiration_ts)
        ? String(oldest.expiration_ts)
        : maturities[0].value;
  },
  { immediate: true },
);

watch(
  [() => ui.optionMaturity, optionStrikes],
  ([maturity, strikes], [previousMaturity]) => {
    if (isInitializing.value) return;
    if (strikes.some((strike) => strike.value === ui.optionStrike)) return;
    if (maturity !== previousMaturity && ui.optionStrike && !isAllMaturities.value) {
      const higherStrike = getNextHigherStrike(selectedStrike.value);
      if (higherStrike) ui.optionStrike = higherStrike;
      return;
    }
    if (!strikes.length) {
      ui.optionStrike = "";
      return;
    }
    selectDefaultStrike();
  },
);

watch(
  () => [
    ui.mode,
    resolutionKey.value,
    ui.optionMaturity,
    ui.optionStrike,
    maxPointsToFetch.value,
  ],
  async ([, , maturity, strike], [, , previousMaturity, previousStrike]) => {
    const allowStrikeFallback = Boolean(
      (maturity !== previousMaturity && previousStrike) ||
      (pendingStrikeRetry?.maturity === maturity && pendingStrikeRetry?.strike === strike),
    );
    pendingStrikeRetry = null;

    if (isAllMaturities.value) {
      await loadAllMaturities();
      return;
    }
    const callInstrument = selectedCallInstrument.value;
    const putInstrument = selectedPutInstrument.value;
    if (!callInstrument && !putInstrument) {
      if (allowStrikeFallback && maturity && strike) {
        loadRequestId += 1;
        ui.loading = false;
        ui.error = noHigherStrikeMessage;
        data.callMark = {};
        data.putMark = {};
      }
      return;
    }
    await load({ callInstrument, putInstrument, allowStrikeFallback });
  },
  { immediate: false },
);


watch(
  () => ui.mode,
  (mode) => {
    if (mode === "straddle" && ui.optionMaturity === ALL_MATURITIES_VALUE) {
      const nowSeconds = Math.floor(Date.now() / 1000);
      const oneWeekAhead = nowSeconds + 7 * 24 * 60 * 60;
      const expiries = optionMaturities.value
        .map((option) => Number(option.value))
        .filter((ts) => Number.isFinite(ts));
      const upcoming = expiries.filter((ts) => ts > nowSeconds);
      const candidates = upcoming.length ? upcoming : expiries;
      const closest = candidates.reduce((best, ts) => {
        if (!Number.isFinite(best)) return ts;
        return Math.abs(ts - oneWeekAhead) < Math.abs(best - oneWeekAhead) ? ts : best;
      }, NaN);
      if (Number.isFinite(closest)) ui.optionMaturity = String(closest);
    }
  },
);
</script>

<template>
  <main class="app">
    <header class="topBar" @keydown.esc="closeSettings">
      <div class="toolbar" role="group" aria-label="Chart controls">
        <div class="toolbarGroup" role="group" aria-label="Underlying">
          <button
            v-for="opt in UNDERLYING_OPTIONS"
            :key="opt.value"
            type="button"
            class="segment"
            :aria-pressed="underlying === opt.value"
            :disabled="ui.loading && underlying !== opt.value"
            @click="switchUnderlying(opt.value)"
          >{{ opt.label }}</button>
        </div>

        <StyledSelectMenu
          id="option-maturity"
          v-model="ui.optionMaturity"
          toolbar
          label="Maturity"
          :columns="3"
          :options="maturityDropdownOptions"
        />
        <StyledSelectMenu
          id="option-strike"
          v-model="ui.optionStrike"
          toolbar
          label="Strike"
          :columns="3"
          :options="optionStrikes"
        />
        <StyledSelectMenu
          id="resolution"
          v-model="resolutionSelection"
          toolbar
          label="Resolution"
          :options="resolutionOptions"
        />

        <div class="toolbarGroup" role="group" aria-label="Chart mode">
          <button
            v-for="{ value, label, tooltip } in chartModes"
            :key="value"
            type="button"
            class="segment"
            :aria-pressed="chartMode === value"
            :title="tooltip"
            @click="selectChartMode(value)"
          >{{ label }}</button>
        </div>

        <div class="toolbarActions">
          <HistoryPeriodPicker
            v-if="!isConeMode"
            :model-value="periodPointCount"
            :automatic="isAutomaticPeriod"
            :min-points="2"
            :max-points="periodPointLimit"
            :interval-seconds="historyInterval"
            :end-ts="getTimestampRange().to"
            :preview-resolution="span => RESOLUTION_CONFIG[automaticResolutionFor(span)].label"
            @update:model-value="updatePeriod"
            @use-auto="useAutoPeriod"
          />
          <button
            v-if="isConeMode || ui.mode === 'straddle'"
            ref="settingsButtonRef"
            class="segment"
            type="button"
            :aria-expanded="settingsOpen"
            :aria-controls="settingsOpen ? 'straddle-chart-settings' : undefined"
            @click="toggleSettings"
          >Settings</button>
          <button
            class="segment iconButton"
            type="button"
            aria-label="Download PNG"
            title="Download PNG"
            :disabled="ui.loading || !canSavePng"
            @click="renderChartPng()"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M12 3v12M8 11l4 4 4-4M5 20h14" />
            </svg>
          </button>
          <CopyChartButton class="segment iconButton" :disabled="ui.loading || !canSavePng" :render-png="renderChartPng" />
        </div>
      </div>

      <div v-if="settingsOpen" id="straddle-chart-settings" ref="settingsMenuRef" class="toolbarChoices settingsDropdown" role="region" aria-label="Chart settings">
        <template v-if="isConeMode">
          <label class="settingsRow" title="Measure each break-even move from today’s spot. In all maturities, markers follow the longest displayed cone.">
            <span>Day markers from spot</span>
            <input v-model="ui.showDayMarkers" type="checkbox" role="switch" />
          </label>
          <label class="settingsRow" :title="INITIAL_HEDGE_TOOLTIP">
            <span>Hedge initial delta</span>
            <input v-model="ui.hedgeInitialDelta" type="checkbox" role="switch" :aria-description="INITIAL_HEDGE_TOOLTIP" />
          </label>
        </template>
        <template v-else-if="ui.mode === 'straddle'">
          <label class="settingsRow" for="straddle-circle-size">Circle size <span>{{ chartCircleSize.toFixed(1) }}</span></label>
          <input
            id="straddle-circle-size"
            v-model.number="ui.circleSize"
            type="range"
            :min="MIN_CIRCLE_SIZE"
            :max="MAX_CIRCLE_SIZE"
            step="0.5"
          />
        </template>
      </div>
      <div v-if="ui.error" class="error">{{ ui.error }}</div>
    </header>

    <div class="chartPanel">
      <p v-if="isConeMode && !ui.loading && coneUnavailableCount" class="coneNote" role="status">
        {{ coneUnavailableCount }} cone(s) unavailable: missing prices, expired maturity,
        or premium outside the model’s supported range.
      </p>
      <div
        v-if="ui.mode === 'straddle'"
        ref="straddleWorkspaceRef"
        class="straddleWorkspace"
        :class="{ 'straddleWorkspace--selected': pnlRange }"
      >
        <OptionPnlChart
          ref="chartRef"
          :data="mainSeries"
          @select-range="pnlRange = $event"
          :compact="Boolean(pnlRange)"
          :circle-size="chartCircleSize"
          :loading="ui.loading"
        />
        <aside v-if="pnlRange" class="pnlPane" aria-label="Selected straddle P&L">
          <PnlAttribution
            :history="straddlePnlHistory"
            :loading="ui.loading"
          />
        </aside>
      </div>
      <StraddleBreakEvenChart
        v-else
        ref="breakEvenChartRef"
        fit-container
        minimal-axes
        title=""
        background-color="#000"
        :index-stroke-width="indexStrokeForDensity"
        :break-even-stroke-width="1"
        :break-even-label-color="PRICE_LABEL_COLOR"
        :price-labels-on-right="!isAllMaturities && !isConeMode"
        :actual-data="breakEvenActualData"
        :projected-data="breakEvenProjectedData"
        :break-even-low="isAllMaturities || isConeMode ? null : breakEvenMetrics?.breakEvenLow"
        :break-even-high="isAllMaturities || isConeMode ? null : breakEvenMetrics?.breakEvenHigh"
        :break-even-levels="chartBreakEvenLevels"
        :range-bands="thetaCones"
        :range-measurements="coneDayMarkers"
        :price-formatter="formatChartPrice"
        :time-domain="breakEvenTimeDomain"
        :current-index="breakEvenCurrentIndex"
        :expiry-ts="isAllMaturities ? null : selectedMaturityTs"
        :subtitle="breakEvenSubtitle"
        :loading="ui.loading"
        @select-break-even="handleSelectBreakEven"
      />
    </div>
  </main>
</template>

<style scoped>
.app {
  max-width: none;
  min-height: 100dvh;
  padding: 0;
  font-family: "Helvetica Neue", Helvetica, sans-serif;
}

.chartPanel { position: relative; }

.straddleWorkspace {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-items: start;
}

.straddleWorkspace--selected {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  column-gap: v-bind(pnlSubplotGap);
}
.pnlPane { min-width: 0; }

@media (max-width: 900px) {
  .straddleWorkspace--selected { grid-template-columns: minmax(0, 1fr); }
}

@media (min-width: 960px) {
  .app {
    height: 100dvh;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }

  .topBar { flex-shrink: 0; }
  .chartPanel {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
  }

  .straddleWorkspace {
    flex: 1;
    min-height: 0;
    grid-template-rows: minmax(0, 1fr);
    align-items: stretch;
  }
}

.settingsDropdown {
  position: absolute;
  top: 67px;
  right: 16px;
  width: min(280px, calc(100% - 32px));
  padding: 18px 22px;
  color: #a9abb6;
  font-size: 13px;
}

.settingsRow {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.settingsRow + .settingsRow { margin-top: 12px; }
.settingsDropdown input { accent-color: #b6bac2; }
.settingsDropdown input[type="range"] { width: 100%; margin-top: 10px; }

.coneNote, .error {
  margin: 0;
  padding: 8px 34px;
  color: #a9abb6;
  font-size: 12px;
}

.error { color: #f87171; }
</style>

<style scoped src="../../../lib/components/chartToolbar.css"></style>
<style scoped src="../../../lib/components/toolbar.css"></style>
