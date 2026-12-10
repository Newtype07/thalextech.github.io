<script setup>
import { computed, onMounted, onUnmounted, reactive, ref, shallowRef, watch } from "vue";
import ScreenshotActions from "../../../lib/components/ScreenshotActions.vue";
import PositionEditorDropdown from "../../../lib/components/PositionEditorDropdown.vue";
import ChartTimeline from "./components/ChartTimeline.vue";
import PositionBuilder from "../../../lib/components/PositionBuilder.vue";
import StyledSelectMenu from "../../../lib/components/StyledSelectMenu.vue";
import Greeks from "./components/Greeks.vue";
import IvChart from "./components/IvChart.vue";
import PayoffChart from "./components/PayoffChart.vue";
import PeriodRangePicker from "./components/PeriodRangePicker.vue";
import { buildPayoff } from "./payoff.js";
import { historicPayoffDistribution } from "./historic-distribution.js";
import { fetchIndexHistoryInChunks } from "../../../lib/indexHistory.js";
import {
  BACKTEST_PERIOD_PRESETS,
  formatBacktestPeriod,
  resolveBacktestPeriod,
} from "../../backtest/src/lib/backtestPeriod.js";
import { formatCombinationTitle } from "../../../lib/combination-title.js";
import { fetchAtmVolatility, fetchPayoffQuotes } from "./payoff-market.js";
import { requestThalex } from "../../../lib/thalex-rest.js";
import { buildScenarioSpotGrid } from "./scenario-range.js";
import {
  calcGreeks,
  fetchAllInstruments,
  fetchIndexHistory,
  fetchMarkHistory,
} from "../../../lib/thalex.js";

const RESOLUTION_CONFIG = {
  60: { label: "1m", resolution: "1m", interval_seconds: 60 },
  300: { label: "5m", resolution: "5m", interval_seconds: 5 * 60 },
  900: { label: "15m", resolution: "15m", interval_seconds: 15 * 60 },
  3600: { label: "1h", resolution: "1h", interval_seconds: 60 * 60 },
  86400: { label: "1d", resolution: "1d", interval_seconds: 24 * 60 * 60 },
};
const CHART_OPTIONS = [
  { value: "payoff", label: "Payoff" },
  { value: "delta", label: "Delta", symbol: "\u03b4" },
  { value: "gamma", label: "Gamma", symbol: "\u0393" },
  { value: "theta", label: "Theta", symbol: "\u0398" },
  { value: "vega", label: "Vega", symbol: "\u03c3" },
  { value: "vanna", label: "Vanna", symbol: "va" },
  { value: "charm", label: "Charm", symbol: "ch" },
  { value: "volga", label: "Volga", symbol: "vo" },
];

const LEG_COLOR_PALETTE = [
  "#00bf8c",
  "#f43f5e",
  "#60a5fa",
  "#f59e0b",
  "#34d399",
  "#e879f9",
  "#fb7185",
  "#a3e635",
];

const DEFAULT_VOL = 0.4;
const DEFAULT_T = 30 / 365.25;
const DEFAULT_MAX_POINTS_PER_FETCH = 360;
const MIN_POINTS_PER_FETCH = 120;
const MAX_POINTS_PER_FETCH = 1000;
const MARK_CONCURRENCY = 10;
const LOAD_DEBOUNCE_MS = 140;
const SCENARIO_POINT_COUNT = 91;
const SCENARIO_RANGE_STANDARD_DEVIATIONS = 3;
const CHARM_FD_STEP_SECONDS = 24 * 60 * 60;
const LEG_VOL_MULTIPLIERS = [0.6, 0.7, 0.8, 0.9, 1.1, 1.2, 1.3, 1.4];
const LEG_VOL_LINE_OPACITY = 0.28;
const TOTAL_VOL_LINE_OPACITY = 0.28;

const UNDERLYING_OPTIONS = [
  { value: "BTCUSD", label: "BTC" },
  { value: "ETHUSD", label: "ETH" },
];

const FALLBACK_SPOT_BY_UNDERLYING = {
  BTCUSD: 95_000,
  ETHUSD: 3_000,
};

const ui = reactive({
  chart: "payoff",
  resolutionKey: "900",
  maxPoints: DEFAULT_MAX_POINTS_PER_FETCH,
  timeProgress: 0,
  loading: false,
  error: "",
});

const isPayoff = computed(() => ui.chart === "payoff");
const isGreek = computed(() => !isPayoff.value);

const underlying = ref("BTCUSD");
const positionLegs = ref([]);
const allInstruments = ref([]);
const instruments = computed(() =>
  (allInstruments.value || []).filter(
    (instrument) =>
      instrument?.type === "option" && instrument?.underlying === underlying.value,
  ),
);
const tickerByInstrument = ref({});
const indexByName = ref({});
const indexHistoryRows = ref([]);
const markHistoryByInstrument = ref({});
const simulationRows = shallowRef([]);
const simulationAnchorTs = ref(null);
const simulationAnchorSpot = ref(null);
const chartRef = ref(null);
const payoffChartRef = ref(null);
const ivChartRef = ref(null);
const ivMaturityChoice = ref(null);
const showIvSkew = ref(false);
const payoffTimeProgress = ref(0);
const timelinePlaying = ref(false);
const payoffQuotes = ref({});
const payoffAtmIv = ref(null);
let payoffController = null;
const payoffState = computed(() => {
  try {
    const active = selectedOptionLegs.value.filter((leg) => clampQty(leg.qty) > 0);
    if (hasUnsupportedLegs.value) return { error: "Only option legs are supported." };
    if (active.length !== selectedLegInstruments.value.length) return { error: "Select a listed instrument for every active leg." };
    const legs = selectedLegInstruments.value.map((leg) => {
      const quote = payoffQuotes.value[leg.instrumentName];
      if (!quote) throw new Error(`Current quote unavailable for ${leg.instrumentName}.`);
      return {
        optionType: leg.optionType, strike: leg.strike,
        signedQty: leg.signedQty, expirationTs: leg.expirationTs,
        premium: quote.premium, forward: quote.forward, iv: quote.iv,
      };
    });
    return { data: buildPayoff(legs, Date.now() / 1000, { probabilityIv: payoffAtmIv.value }) };
  } catch (error) {
    return { error: error.message };
  }
});
const payoff = computed(() => payoffState.value.data ?? null);
const payoffFrame = computed(() => payoffTimeProgress.value === 0 ? null
  : payoff.value?.pointsAtProgress(payoffTimeProgress.value / 100) ?? null);
const payoffDuration = computed(() => payoff.value ? payoff.value.horizonTs - payoff.value.nowTs : 0);
const formatPrice = (value) => new Intl.NumberFormat("en-US", {
  style: "currency", currency: "USD", maximumFractionDigits: 0,
}).format(value);
const maxLossDisplay = computed(() => {
  if (!payoff.value) return "—";
  if (payoff.value.maxLoss === Infinity) return "Unbounded";
  return formatPrice(payoff.value.maxLoss);
});

const DISTRIBUTION_START = Math.floor(Date.parse("2024-09-01T00:00:00Z") / 1000);
const DAY_SECONDS = 86_400;
const distributionRows = shallowRef([]);
const distributionCoverage = shallowRef(null);
const distributionPeriod = shallowRef({ id: "all" });
const distributionStatus = ref("idle");
let distributionRequest = 0;

const loadDistributionHistory = async (indexName) => {
  const request = ++distributionRequest;
  distributionStatus.value = "loading";
  distributionCoverage.value = null;
  distributionRows.value = [];
  try {
    const rows = await fetchIndexHistoryInChunks({
      index_name: indexName,
      resolution: "1d",
      from: DISTRIBUTION_START,
      to: Math.floor(Date.now() / 1000),
      count: 5000,
    }, fetchIndexHistory);
    if (request !== distributionRequest) return;
    const series = rows
      .map((row) => ({ ts: row.ts, close: row.index_price_close }))
      .filter((row) => Number.isFinite(row.ts) && Number.isFinite(row.close) && row.close > 0)
      .sort((a, b) => a.ts - b.ts);
    distributionRows.value = series;
    if (series.length < 2) {
      distributionStatus.value = "error";
      return;
    }
    distributionCoverage.value = {
      start: new Date(series[0].ts * 1000),
      end: new Date(series.at(-1).ts * 1000),
    };
    distributionStatus.value = "ready";
  } catch {
    if (request === distributionRequest) distributionStatus.value = "error";
  }
};

const historySummary = computed(() => {
  const result = payoff.value;
  const coverage = distributionCoverage.value;
  if (!result?.valueAt || !coverage) return null;
  const range = resolveBacktestPeriod(distributionPeriod.value, coverage);
  if (!range) return null;
  const horizonSeconds = Math.max(
    DAY_SECONDS,
    Math.round((result.horizonTs - Date.now() / 1000) / DAY_SECONDS) * DAY_SECONDS,
  );
  return {
    ...historicPayoffDistribution({
      rows: distributionRows.value,
      forward: result.forward,
      horizonSeconds,
      rangeStart: Math.floor(+range.start / 1000),
      rangeEnd: Math.floor(+range.end / 1000),
      valueAt: result.valueAt,
    }),
    horizonDays: horizonSeconds / DAY_SECONDS,
    range,
  };
});

const pWinDisplay = computed(() => Number.isFinite(payoff.value?.probabilityOfProfit)
  ? `${(payoff.value.probabilityOfProfit * 100).toFixed(1)}%` : "—");
const historyLabel = computed(() => {
  if (distributionStatus.value === "loading" || distributionStatus.value === "idle") return "History …";
  if (distributionStatus.value === "error") return "History unavailable";
  const summary = historySummary.value;
  if (!summary || summary.winRate === null) return "History n/a";
  return `History ${(summary.winRate * 100).toFixed(1)}%`;
});
const historyHint = computed(() => {
  const summary = historySummary.value;
  if (distributionStatus.value === "error") return "Thalex daily index history could not be loaded.";
  if (!summary) return "Historic win rate loads from the Thalex daily index.";
  if (summary.winRate === null) return "This period has no complete window of the position's length.";
  const selection = distributionPeriod.value;
  const periodLabel = selection.id === "custom"
    ? formatBacktestPeriod(summary.range)
    : BACKTEST_PERIOD_PRESETS.find(({ id }) => id === selection.id)?.label ?? "All history";
  const mean = formatPrice(summary.meanPnl);
  return `${(summary.winRate * 100).toFixed(1)}% of ${summary.count} daily ${summary.horizonDays}-day windows in ${periodLabel} finished with positive expiry P&L. Mean P&L ${mean}. Each window applies that historic index move to the current forward.`;
});
const pWinHint = computed(() => {
  if (payoffAtmIv.value === null) return "P(win) requires a current ATM IV for this expiry.";
  return "Implied probability of positive P&L before fees, using forward and ATM IV in a lognormal model."
    + (payoff.value?.mixedMaturities ? " Estimated at the first expiry, holding later legs' IVs and relative forwards unchanged." : " Measured at expiry.");
});

const maxReturnDisplay = computed(() => {
  if (!payoff.value) return "—";
  if (payoff.value.maxReturn === Infinity) return "Unbounded";
  return formatPrice(payoff.value.maxReturn);
});

const exportInstrumentTitle = computed(() => formatCombinationTitle(
  selectedLegInstruments.value,
  underlying.value === "ETHUSD" ? "Ethereum" : "Bitcoin",
));

const payoffExportMeta = computed(() => {
  if (!payoff.value) return null;
  const mixed = payoff.value.mixedMaturities;
  return {
    title: exportInstrumentTitle.value,
    subtitle: payoffFrame.value ? payoffFrameLabel.value : "",
    stats: [
      { label: mixed ? "Max Loss · shown range" : "Max Loss", value: maxLossDisplay.value, fill: "#ff1654" },
      { label: mixed ? "P(win) · first expiry est." : "P(win)", value: pWinDisplay.value, preserveCase: true },
      { label: mixed ? "Max Return · shown range" : "Max Return", value: maxReturnDisplay.value, fill: "#16B98E" },
    ],
  };
});

const payoffFrameLabel = computed(() => {
  if (payoffTimeProgress.value === 0) return "Now";
  if (payoffTimeProgress.value === 100) return "First expiry";
  return `${Math.floor(payoffTimeProgress.value)}% elapsed to first expiry`;
});

const isBootstrapping = ref(true);
let loadRequestId = 0;
let loadTimer = null;
const knownLegIds = new Set();

const newLegId = () => {
  const uuid = globalThis.crypto?.randomUUID?.();
  return uuid ?? `leg_${Math.random().toString(36).slice(2, 10)}`;
};

const normalizeTimestampSeconds = (value) => {
  const ts = Number(value);
  if (!Number.isFinite(ts)) return null;
  return ts > 1e12 ? Math.floor(ts / 1000) : Math.floor(ts);
};

const clampQty = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.abs(n);
};

const parseExpiryToSeconds = (expiry) => {
  if (!expiry || typeof expiry !== "string") return null;
  const parts = expiry.split(" ");
  if (parts.length < 3) return null;
  const [dayStr, monthStr, yearStr] = parts;
  const day = Number(dayStr);
  const year = Number(yearStr);
  if (!Number.isFinite(day) || !Number.isFinite(year)) return null;
  const monthIdx = new Date(`${monthStr} 1, 2000`).getMonth();
  if (!Number.isFinite(monthIdx)) return null;
  const fullYear = year < 100 ? 2000 + year : year;
  return Math.floor(Date.UTC(fullYear, monthIdx, day, 8, 0, 0) / 1000);
};

const pickNearestStrike = (strikes, reference) => {
  if (!strikes.length) return Math.round(reference / 1000) * 1000;
  const sorted = strikes.slice().sort((a, b) => a - b);
  let best = sorted[0];
  let bestDistance = Math.abs(best - reference);
  for (let i = 1; i < sorted.length; i += 1) {
    const strike = sorted[i];
    const distance = Math.abs(strike - reference);
    if (
      distance < bestDistance ||
      (distance === bestDistance && strike < best)
    ) {
      best = strike;
      bestDistance = distance;
    }
  }
  return best;
};

const formatExpiryFromTs = (ts) => {
  const date = new Date(Number(ts) * 1000);
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return "";
  const day = String(date.getUTCDate()).padStart(2, "0");
  const month = date.toLocaleString("en-US", {
    month: "short",
    timeZone: "UTC",
  });
  const year = String(date.getUTCFullYear()).slice(-2);
  return `${day} ${month} ${year}`;
};

const normalizeIv = (value) => {
  const iv = Number(value);
  if (!Number.isFinite(iv) || iv <= 0) return null;
  return iv > 3 ? iv / 100 : iv;
};

const computeScenarioGreeks = (spot, strike, tteSeconds, iv, optionType) => {
  const base = calcGreeks(spot, strike, tteSeconds, iv, optionType);
  const volga = Number.isFinite(base?.vomma) ? Number(base.vomma) : null;

  let charm = null;
  const tauSeconds = Number(tteSeconds);
  if (
    Number.isFinite(base?.delta) &&
    Number.isFinite(tauSeconds) &&
    tauSeconds > 0
  ) {
    const shiftedTte = Math.max(60, tauSeconds - CHARM_FD_STEP_SECONDS);
    if (shiftedTte < tauSeconds) {
      const shifted = calcGreeks(spot, strike, shiftedTte, iv, optionType);
      if (Number.isFinite(shifted?.delta)) {
        const daysElapsed = (tauSeconds - shiftedTte) / (24 * 60 * 60);
        if (daysElapsed > 0) {
          charm = (Number(shifted.delta) - Number(base.delta)) / daysElapsed;
        }
      }
    } else {
      charm = 0;
    }
  }

  return {
    ...base,
    charm,
    volga,
  };
};

const extractMarkIv = (row) =>
  normalizeIv(
    row?.iv_close ?? row?.iv ?? row?.mark_iv ?? row?.implied_volatility,
  );

const extractMarkTs = (row) => normalizeTimestampSeconds(row?.ts);

const extractIndexClose = (row) => {
  const close = Number(
    row?.index_price_close ?? row?.close ?? row?.price ?? row?.index,
  );
  return Number.isFinite(close) ? close : null;
};

const extractIndexTs = (row) => normalizeTimestampSeconds(row?.ts);

const sortRowsByTs = (rows) =>
  (rows || [])
    .filter((row) => Number.isFinite(normalizeTimestampSeconds(row?.ts)))
    .slice()
    .sort(
      (a, b) =>
        normalizeTimestampSeconds(a?.ts) - normalizeTimestampSeconds(b?.ts),
    );

const findLastRow = (rows) =>
  Array.isArray(rows) && rows.length ? rows[rows.length - 1] : null;

const findLastAtOrBefore = (rows, anchorTs) => {
  const normalizedAnchor = normalizeTimestampSeconds(anchorTs);
  if (!Number.isFinite(normalizedAnchor)) return findLastRow(rows);
  if (!Array.isArray(rows) || !rows.length) return null;
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const ts = normalizeTimestampSeconds(rows[i]?.ts);
    if (Number.isFinite(ts) && ts <= normalizedAnchor) return rows[i];
  }
  return rows[0] ?? null;
};

const runWithConcurrency = async (items, limit, worker) => {
  const safeLimit = Math.max(1, Math.floor(limit));
  const queue = [...items];
  const workers = Array.from(
    { length: Math.min(safeLimit, queue.length) },
    async () => {
      while (queue.length) {
        const next = queue.shift();
        await worker(next);
      }
    },
  );
  await Promise.all(workers);
};

const normalizeOptionInstrument = (instrument) => {
  if (!instrument || typeof instrument !== "object") return null;
  const strike = Number(instrument.strike_price);
  const expiration = normalizeTimestampSeconds(instrument.expiration_timestamp);
  const optionType = (instrument.option_type || "").toLowerCase();
  const type = (instrument.type || instrument.kind || "").toLowerCase();
  if (!instrument.instrument_name) return null;
  const isOption = type === "option" || type === "options" || optionType;
  if (!isOption) return null;
  if (!Number.isFinite(strike) || !Number.isFinite(expiration)) return null;
  return {
    ...instrument,
    strike,
    expiration_ts: expiration,
    option_type_normalized:
      optionType === "put" || optionType === "p" ? "put" : "call",
  };
};

const parsedOptionInstruments = computed(() =>
  (instruments.value || [])
    .map((instrument) => normalizeOptionInstrument(instrument))
    .filter(Boolean)
    .sort((a, b) => a.expiration_ts - b.expiration_ts || a.strike - b.strike),
);

const ivMaturityOptions = computed(() => {
  const now = Date.now() / 1000;
  return [...new Set(parsedOptionInstruments.value
    .filter(({ expiration_ts, strike }) => expiration_ts > now && strike > 0)
    .map(({ expiration_ts }) => expiration_ts))]
    .map((value) => ({ value, label: formatExpiryFromTs(value) }));
});
const ivMaturity = computed(() => {
  const options = ivMaturityOptions.value;
  return options.find(({ value }) => value === ivMaturityChoice.value)
    ?? options.find(({ value }) => selectedLegInstruments.value.some((leg) => leg.expirationTs === value))
    ?? options[0];
});

const selectedOptionLegs = computed(() =>
  (positionLegs.value || []).filter((leg) => leg?.kind === "option"),
);

const hasUnsupportedLegs = computed(() =>
  (positionLegs.value || []).some((leg) => leg?.kind !== "option"),
);

const resolveInstrumentForLeg = (leg) => {
  const expiryTs = parseExpiryToSeconds(leg.expiry);
  const strike = Number(leg.strike);
  const optionType = (leg.optionType || "").toLowerCase();
  if (!Number.isFinite(expiryTs) || !Number.isFinite(strike)) return null;
  if (optionType !== "call" && optionType !== "put") return null;

  return (
    parsedOptionInstruments.value.find(
      (instrument) =>
        instrument.option_type_normalized === optionType &&
        instrument.strike === strike &&
        Math.abs(instrument.expiration_ts - expiryTs) <= 12 * 60 * 60,
    ) || null
  );
};

const selectedLegInstruments = computed(() => {
  const result = [];
  let paletteIndex = 0;
  for (const leg of selectedOptionLegs.value) {
    const instrument = resolveInstrumentForLeg(leg);
    if (!instrument?.instrument_name) continue;
    const qty = clampQty(leg.qty);
    if (!qty) continue;
    const side = String(leg.side || "buy").toLowerCase();
    const isSell = side === "sell";
    const sideSign = isSell ? -1 : 1;
    result.push({
      legId: leg.id,
      legLabel: `${isSell ? "Sell" : "Buy"} ${qty} ${instrument.instrument_name}`,
      color: LEG_COLOR_PALETTE[paletteIndex % LEG_COLOR_PALETTE.length],
      instrumentName: instrument.instrument_name,
      signedQty: sideSign * qty,
      optionType: instrument.option_type_normalized,
      strike: Number(instrument.strike),
      expirationTs: Number(instrument.expiration_ts),
      expiryLabel: formatExpiryFromTs(instrument.expiration_ts),
      underlying: instrument.underlying,
    });
    paletteIndex += 1;
  }
  return result;
});

const strikeOptionsForLeg = (leg) => {
  const expiryTs = parseExpiryToSeconds(leg?.expiry);
  const optionType = String(leg?.optionType || "").toLowerCase();
  if (!Number.isFinite(expiryTs)) return [];
  if (optionType !== "call" && optionType !== "put") return [];
  return Array.from(
    new Set(
      parsedOptionInstruments.value
        .filter(
          (instrument) =>
            instrument.option_type_normalized === optionType &&
            Math.abs(instrument.expiration_ts - expiryTs) <= 12 * 60 * 60,
        )
        .map((instrument) => Number(instrument.strike))
        .filter(Number.isFinite),
    ),
  ).sort((a, b) => a - b);
};

const selectedInstrumentNames = computed(() =>
  Array.from(
    new Set(selectedLegInstruments.value.map((entry) => entry.instrumentName)),
  ),
);

const activeIndexName = computed(() => underlying.value);

const indexDisplay = computed(() => {
  const snapshot = indexByName.value[activeIndexName.value];
  if (!snapshot) return null;
  const price = extractIndexClose(snapshot.data);
  if (!Number.isFinite(price)) return null;
  return {
    price,
    fetchedAt: snapshot.fetchedAt,
  };
});

const spot = computed(() => {
  const live = Number(indexDisplay.value?.price);
  if (Number.isFinite(live) && live > 0) return live;
  return FALLBACK_SPOT_BY_UNDERLYING[underlying.value] ?? 95_000;
});

const getFetchedReferenceSpot = () => {
  const fromIndex = Number(indexDisplay.value?.price);
  if (Number.isFinite(fromIndex) && fromIndex > 0) return fromIndex;
  const fromAnchor = Number(simulationAnchorSpot.value);
  if (Number.isFinite(fromAnchor) && fromAnchor > 0) return fromAnchor;
  return null;
};

const maxPointsPerFetch = computed(() => {
  const points = Math.floor(Number(ui.maxPoints));
  if (!Number.isFinite(points)) return DEFAULT_MAX_POINTS_PER_FETCH;
  return Math.max(MIN_POINTS_PER_FETCH, Math.min(MAX_POINTS_PER_FETCH, points));
});

const getTimestampRange = () => {
  const now = Math.floor(Date.now() / 1000);
  const resolutionConfig = RESOLUTION_CONFIG[ui.resolutionKey];
  const resolution = resolutionConfig?.resolution;
  const seconds =
    resolutionConfig?.interval_seconds ?? Number(ui.resolutionKey) ?? 0;
  const safeSeconds = Number.isFinite(seconds) && seconds > 0 ? seconds : 900;
  const to = now - (now % safeSeconds);
  return {
    resolution,
    from: to - safeSeconds * (maxPointsPerFetch.value - 1),
    to,
  };
};

const loadInitialIndexSnapshot = async () => {
  const indexName = underlying.value;
  const result = await requestThalex("index", { underlying: indexName });
  const price = Number(result.price);
  if (!Number.isFinite(price) || price <= 0) throw new Error("Current index is unavailable.");
  indexByName.value = {
    [indexName]: { data: { index_price_close: price }, fetchedAt: Date.now() },
  };
};

const seedDefaultLegs = () => {
  if (selectedOptionLegs.value.length) return;
  const options = parsedOptionInstruments.value;
  if (!options.length) return;

  const now = Math.floor(Date.now() / 1000);
  const target = now + 30 * 24 * 60 * 60;
  const upcoming = options.filter(
    (instrument) => instrument.expiration_ts > now,
  );
  const source = upcoming.length ? upcoming : options;
  const expiries = Array.from(
    new Set(source.map((instrument) => instrument.expiration_ts)),
  ).sort((a, b) => a - b);
  if (!expiries.length) return;

  let chosenExpiry = expiries[0];
  let bestDiff = Math.abs(chosenExpiry - target);
  for (const expiryTs of expiries) {
    const diff = Math.abs(expiryTs - target);
    if (diff < bestDiff) {
      chosenExpiry = expiryTs;
      bestDiff = diff;
    }
  }

  const forExpiry = source.filter(
    (instrument) => instrument.expiration_ts === chosenExpiry,
  );
  const callStrikes = Array.from(
    new Set(
      forExpiry
        .filter((instrument) => instrument.option_type_normalized === "call")
        .map((instrument) => instrument.strike),
    ),
  ).sort((a, b) => a - b);
  const putStrikes = Array.from(
    new Set(
      forExpiry
        .filter((instrument) => instrument.option_type_normalized === "put")
        .map((instrument) => instrument.strike),
    ),
  ).sort((a, b) => a - b);
  const fallbackStrikes = Array.from(
    new Set(forExpiry.map((instrument) => instrument.strike)),
  ).sort((a, b) => a - b);

  const referenceSpot = getFetchedReferenceSpot() ?? spot.value;
  const callStrike = pickNearestStrike(
    callStrikes.length ? callStrikes : fallbackStrikes,
    referenceSpot,
  );
  const putStrike = pickNearestStrike(
    putStrikes.length ? putStrikes : fallbackStrikes,
    referenceSpot,
  );
  const expiryLabel = formatExpiryFromTs(chosenExpiry);

  positionLegs.value = [
    {
      id: newLegId(),
      kind: "option",
      side: "buy",
      qty: 1,
      optionType: "call",
      strike: callStrike,
      premium: 0,
      expiry: expiryLabel,
    },
    {
      id: newLegId(),
      kind: "option",
      side: "buy",
      qty: 1,
      optionType: "put",
      strike: putStrike,
      premium: 0,
      expiry: expiryLabel,
    },
  ];
};

const rebuildBuilderSnapshots = (anchorTs = null) => {
  const nextTickerByInstrument = {};
  for (const instrumentName of selectedInstrumentNames.value) {
    const rows = markHistoryByInstrument.value[instrumentName] || [];
    const row = findLastAtOrBefore(rows, anchorTs) || findLastRow(rows);
    if (!row) continue;
    const ts = extractMarkTs(row);
    nextTickerByInstrument[instrumentName] = {
      data: {
        ...row,
        ts: Number.isFinite(ts) ? ts : row.ts,
      },
      fetchedAt: Number.isFinite(ts) ? ts * 1000 : Date.now(),
    };
  }
  tickerByInstrument.value = nextTickerByInstrument;

  const indexName = activeIndexName.value;
  if (!indexName) {
    indexByName.value = {};
    return;
  }
  const indexRow =
    findLastAtOrBefore(indexHistoryRows.value, anchorTs) ||
    findLastRow(indexHistoryRows.value);
  const indexClose = extractIndexClose(indexRow);
  const indexTs = extractIndexTs(indexRow);
  if (indexRow && Number.isFinite(indexClose)) {
    indexByName.value = {
      [indexName]: {
        data: {
          ...indexRow,
          index_price_close: indexClose,
          ts: Number.isFinite(indexTs) ? indexTs : indexRow?.ts,
        },
        fetchedAt: Number.isFinite(indexTs) ? indexTs * 1000 : Date.now(),
      },
    };
  } else {
    indexByName.value = {};
  }
};

const secondsToFirstExpiry = (legs, anchorTs) =>
  Math.max(0, Math.min(...legs.map((leg) => leg.expirationTs)) - anchorTs);

const greekDuration = computed(() => simulationAnchorTs.value === null || !selectedLegInstruments.value.length
  ? 0 : secondsToFirstExpiry(selectedLegInstruments.value, simulationAnchorTs.value));

const buildSimulationRows = (selected, indexRows, markByInstrument) => {
  if (!selected.length || !indexRows.length) {
    return {
      rows: [],
      anchorTs: null,
      anchorSpot: null,
    };
  }

  const latestIndexRow = findLastRow(indexRows);
  const latestIndexTs = extractIndexTs(latestIndexRow);
  const latestSpot = extractIndexClose(latestIndexRow);
  if (!Number.isFinite(latestIndexTs) || !Number.isFinite(latestSpot)) {
    return {
      rows: [],
      anchorTs: null,
      anchorSpot: null,
    };
  }

  let anchorTs = latestIndexTs;
  for (const leg of selected) {
    const markRows = markByInstrument[leg.instrumentName] || [];
    const latestMarkRow = findLastRow(markRows);
    const latestMarkTs = extractMarkTs(latestMarkRow);
    if (!Number.isFinite(latestMarkTs)) {
      throw new Error(`Missing mark history for ${leg.instrumentName}.`);
    }
    anchorTs = Math.min(anchorTs, latestMarkTs);
  }

  const anchorIndexRow =
    findLastAtOrBefore(indexRows, anchorTs) || latestIndexRow;
  const anchorSpotRaw = extractIndexClose(anchorIndexRow);
  const anchorSpot =
    Number.isFinite(anchorSpotRaw) && anchorSpotRaw > 0
      ? anchorSpotRaw
      : latestSpot;
  const fastForwardRatio = Math.max(
    0,
    Math.min(1, Number(ui.timeProgress) / 100),
  );
  const elapsedSeconds = secondsToFirstExpiry(selected, anchorTs) * fastForwardRatio;
  const scenarios = buildScenarioSpotGrid({
    spot: anchorSpot,
    anchorTs,
    expirationTimestamps: selected.map((leg) => leg.expirationTs),
    pointCount: SCENARIO_POINT_COUNT,
    annualizedVol: DEFAULT_VOL,
    standardDeviations: SCENARIO_RANGE_STANDARD_DEVIATIONS,
  }).map((scenario) => {
    const scenarioSpot = Number(scenario.scenarioSpot);
    const scenarioM =
      Number.isFinite(anchorSpot) && anchorSpot > 0
        ? scenarioSpot / anchorSpot
        : null;
    return {
      ...scenario,
      scenarioSpot,
      scenarioM,
      scenarioShiftPct:
        Number.isFinite(anchorSpot) && anchorSpot > 0
          ? (scenarioSpot / anchorSpot - 1) * 100
          : null,
    };
  });

  const absQtySum = selected.reduce(
    (sum, leg) => sum + Math.abs(Number(leg.signedQty) || 0),
    0,
  );
  const weightedStrikeSum = selected.reduce(
    (sum, leg) =>
      sum + Math.abs(Number(leg.signedQty) || 0) * Number(leg.strike),
    0,
  );
  const comboReferenceStrike =
    absQtySum > 0 && Number.isFinite(weightedStrikeSum)
      ? weightedStrikeSum / absQtySum
      : anchorSpot;

  const totals = scenarios.map((scenario) => ({
    ...scenario,
    delta: 0,
    gamma: 0,
    theta: 0,
    vega: 0,
    vanna: 0,
    charm: 0,
    volga: 0,
  }));
  const totalVolOverlaysByMultiplier = new Map(
    LEG_VOL_MULTIPLIERS.map((multiplier) => [
      multiplier,
      scenarios.map((scenario) => ({
        ...scenario,
        delta: 0,
        gamma: 0,
        theta: 0,
        vega: 0,
        vanna: 0,
        charm: 0,
        volga: 0,
      })),
    ]),
  );

  const rows = [];
  for (const leg of selected) {
    const markRows = markByInstrument[leg.instrumentName] || [];
    const anchorMarkRow =
      findLastAtOrBefore(markRows, anchorTs) || findLastRow(markRows);
    if (!anchorMarkRow) {
      throw new Error(
        `No mark snapshot for ${leg.instrumentName} at anchor time.`,
      );
    }

    let iv = extractMarkIv(anchorMarkRow);
    if (!Number.isFinite(iv)) {
      let ivSum = 0;
      let ivCount = 0;
      for (const row of markRows) {
        const nextIv = extractMarkIv(row);
        if (!Number.isFinite(nextIv)) continue;
        ivSum += nextIv;
        ivCount += 1;
      }
      iv = ivCount ? ivSum / ivCount : DEFAULT_VOL;
    }

    const markTs = extractMarkTs(anchorMarkRow);
    const referenceTs = Number.isFinite(markTs) ? markTs : anchorTs;
    const tteSeconds = Math.max(60, leg.expirationTs - anchorTs - elapsedSeconds);
    for (let i = 0; i < scenarios.length; i += 1) {
      const scenario = scenarios[i];
      const scenarioSpot = Number(scenario.scenarioSpot);
      if (!Number.isFinite(scenarioSpot) || scenarioSpot <= 0) continue;
      const scenarioShiftPct =
        Number.isFinite(anchorSpot) && anchorSpot > 0
          ? (scenarioSpot / anchorSpot - 1) * 100
          : null;
      const greeks = computeScenarioGreeks(
        scenarioSpot,
        leg.strike,
        tteSeconds,
        iv,
        leg.optionType,
      );
      if (!Number.isFinite(greeks?.delta)) continue;

      const signedDelta = Number(leg.signedQty) * Number(greeks.delta);
      const signedGamma = Number(leg.signedQty) * Number(greeks.gamma);
      const signedTheta = Number(leg.signedQty) * Number(greeks.theta);
      const signedVega = Number(leg.signedQty) * Number(greeks.vega);
      const signedVanna = Number(leg.signedQty) * Number(greeks.vanna);
      const signedCharm = Number(leg.signedQty) * Number(greeks.charm);
      const signedVolga = Number(leg.signedQty) * Number(greeks.volga);

      rows.push({
        leg_id: leg.legId,
        leg_label: leg.legLabel,
        leg_color: leg.color,
        line_opacity: 0.9,
        is_total: false,
        instrument_name: leg.instrumentName,
        option_type: leg.optionType,
        signed_qty: leg.signedQty,
        strike: leg.strike,
        expiry_date: leg.expiryLabel,
        tte: tteSeconds,
        iv_close: iv,
        ts: referenceTs,
        anchor_ts: anchorTs,
        anchor_spot: anchorSpot,
        index_price_close: scenarioSpot,
        scenario_shift_pct: scenarioShiftPct,
        m: scenario.scenarioM,
        delta: signedDelta,
        gamma: signedGamma,
        theta: signedTheta,
        vega: signedVega,
        vanna: signedVanna,
        charm: signedCharm,
        volga: signedVolga,
      });
      totals[i].delta += Number.isFinite(signedDelta) ? signedDelta : 0;
      totals[i].gamma += Number.isFinite(signedGamma) ? signedGamma : 0;
      totals[i].theta += Number.isFinite(signedTheta) ? signedTheta : 0;
      totals[i].vega += Number.isFinite(signedVega) ? signedVega : 0;
      totals[i].vanna += Number.isFinite(signedVanna) ? signedVanna : 0;
      totals[i].charm += Number.isFinite(signedCharm) ? signedCharm : 0;
      totals[i].volga += Number.isFinite(signedVolga) ? signedVolga : 0;

      for (const ivMultiplier of LEG_VOL_MULTIPLIERS) {
        const ivScenario = Math.max(1e-6, Number(iv) * ivMultiplier);
        const greeksAtScenarioIv = computeScenarioGreeks(
          scenarioSpot,
          leg.strike,
          tteSeconds,
          ivScenario,
          leg.optionType,
        );
        if (!Number.isFinite(greeksAtScenarioIv?.delta)) continue;

        rows.push({
          leg_id: `${leg.legId}-iv-${ivMultiplier.toFixed(2)}`,
          leg_label: leg.legLabel,
          leg_color: leg.color,
          line_opacity: LEG_VOL_LINE_OPACITY,
          line_width: 1.2,
          legend_hidden: true,
          is_total: false,
          instrument_name: leg.instrumentName,
          option_type: leg.optionType,
          signed_qty: leg.signedQty,
          strike: leg.strike,
          expiry_date: leg.expiryLabel,
          tte: tteSeconds,
          iv_close: ivScenario,
          ts: referenceTs,
          anchor_ts: anchorTs,
          anchor_spot: anchorSpot,
          index_price_close: scenarioSpot,
          scenario_shift_pct: scenarioShiftPct,
          m: scenario.scenarioM,
          delta: Number(leg.signedQty) * Number(greeksAtScenarioIv.delta),
          gamma: Number(leg.signedQty) * Number(greeksAtScenarioIv.gamma),
          theta: Number(leg.signedQty) * Number(greeksAtScenarioIv.theta),
          vega: Number(leg.signedQty) * Number(greeksAtScenarioIv.vega),
          vanna: Number(leg.signedQty) * Number(greeksAtScenarioIv.vanna),
          charm: Number(leg.signedQty) * Number(greeksAtScenarioIv.charm),
          volga: Number(leg.signedQty) * Number(greeksAtScenarioIv.volga),
        });

        const totalOverlay = totalVolOverlaysByMultiplier.get(ivMultiplier);
        if (totalOverlay) {
          totalOverlay[i].delta +=
            Number(leg.signedQty) * Number(greeksAtScenarioIv.delta);
          totalOverlay[i].gamma +=
            Number(leg.signedQty) * Number(greeksAtScenarioIv.gamma);
          totalOverlay[i].theta +=
            Number(leg.signedQty) * Number(greeksAtScenarioIv.theta);
          totalOverlay[i].vega +=
            Number(leg.signedQty) * Number(greeksAtScenarioIv.vega);
          totalOverlay[i].vanna +=
            Number(leg.signedQty) * Number(greeksAtScenarioIv.vanna);
          totalOverlay[i].charm +=
            Number(leg.signedQty) * Number(greeksAtScenarioIv.charm);
          totalOverlay[i].volga +=
            Number(leg.signedQty) * Number(greeksAtScenarioIv.volga);
        }
      }
    }
  }

  for (const total of totals) {
    rows.push({
      leg_id: "combo-total",
      leg_label: "Combo",
      leg_color: "#f8fafc",
      is_total: true,
      instrument_name: "COMBO",
      option_type: "mix",
      signed_qty: 1,
      strike: comboReferenceStrike,
      expiry_date: "Mixed",
      tte: null,
      iv_close: null,
      ts: anchorTs,
      anchor_ts: anchorTs,
      anchor_spot: anchorSpot,
      index_price_close: total.scenarioSpot,
      scenario_shift_pct: total.scenarioShiftPct,
      m: total.scenarioM,
      delta: total.delta,
      gamma: total.gamma,
      theta: total.theta,
      vega: total.vega,
      vanna: total.vanna,
      charm: total.charm,
      volga: total.volga,
    });
  }
  for (const ivMultiplier of LEG_VOL_MULTIPLIERS) {
    const totalOverlay = totalVolOverlaysByMultiplier.get(ivMultiplier) || [];
    for (const total of totalOverlay) {
      rows.push({
        leg_id: `combo-total-iv-${ivMultiplier.toFixed(2)}`,
        leg_label: "Combo",
        leg_color: "#f8fafc",
        line_opacity: TOTAL_VOL_LINE_OPACITY,
        line_width: 1.2,
        legend_hidden: true,
        is_total: true,
        instrument_name: "COMBO",
        option_type: "mix",
        signed_qty: 1,
        strike: comboReferenceStrike,
        expiry_date: "Mixed",
        tte: null,
        iv_close: null,
        ts: anchorTs,
        anchor_ts: anchorTs,
        anchor_spot: anchorSpot,
        index_price_close: total.scenarioSpot,
        scenario_shift_pct: total.scenarioShiftPct,
        m: total.scenarioM,
        delta: total.delta,
        gamma: total.gamma,
        theta: total.theta,
        vega: total.vega,
        vanna: total.vanna,
        charm: total.charm,
        volga: total.volga,
      });
    }
  }

  return {
    rows,
    anchorTs,
    anchorSpot,
  };
};

const resetSeriesState = () => {
  simulationRows.value = [];
  indexHistoryRows.value = [];
  markHistoryByInstrument.value = {};
  simulationAnchorTs.value = null;
  simulationAnchorSpot.value = null;
  tickerByInstrument.value = {};
  indexByName.value = {};
};

const recomputeSimulationFromCache = () => {
  const selected = selectedLegInstruments.value;
  if (!selected.length || !indexHistoryRows.value.length) {
    simulationRows.value = [];
    simulationAnchorTs.value = null;
    simulationAnchorSpot.value = null;
    return;
  }
  try {
    const { rows, anchorTs, anchorSpot } = buildSimulationRows(
      selected,
      indexHistoryRows.value,
      markHistoryByInstrument.value,
    );
    simulationRows.value = rows;
    simulationAnchorTs.value = anchorTs;
    simulationAnchorSpot.value = anchorSpot;
    if (!rows.length) {
      ui.error = "No simulation data available for the selected legs.";
    }
  } catch (error) {
    ui.error = error instanceof Error ? error.message : String(error);
    simulationRows.value = [];
    simulationAnchorTs.value = null;
    simulationAnchorSpot.value = null;
  }
};

const loadPayoff = async () => {
  const requestId = ++loadRequestId;
  payoffController?.abort();
  payoffController = new AbortController();
  payoffQuotes.value = {};
  payoffAtmIv.value = null;
  tickerByInstrument.value = {};
  ui.error = "";
  if (hasUnsupportedLegs.value || !selectedInstrumentNames.value.length) {
    ui.loading = false;
    return;
  }
  ui.loading = true;
  const selected = [...selectedLegInstruments.value];
  const chain = parsedOptionInstruments.value;
  const names = [...selectedInstrumentNames.value];
  const indexName = activeIndexName.value;
  try {
    const quotes = await fetchPayoffQuotes(names, payoffController.signal);
    if (requestId !== loadRequestId) return;
    payoffQuotes.value = quotes;
    tickerByInstrument.value = Object.fromEntries(Object.entries(quotes).map(([name, q]) => [name, {
      data: { mark_price: q.premium, iv: q.iv, ts: q.timestamp }, fetchedAt: q.timestamp * 1000,
    }]));
    const quote = quotes[names[0]];
    if (quote) indexByName.value = {
      [indexName]: { data: { index_price_close: quote.spot }, fetchedAt: quote.timestamp * 1000 },
    };
    const expiry = Math.min(...selected.map((leg) => leg.expirationTs));
    const first = selected.find((leg) => leg.expirationTs === expiry);
    const atmIv = await fetchAtmVolatility(
      chain, expiry, quotes[first.instrumentName].forward,
      quotes, payoffController.signal,
    );
    if (requestId !== loadRequestId) return;
    payoffAtmIv.value = atmIv;
  } catch (error) {
    if (requestId === loadRequestId) ui.error = error.message;
  } finally {
    if (requestId === loadRequestId) ui.loading = false;
  }
};

const loadSeries = async () => {
  if (!isGreek.value) return loadPayoff();
  payoffController?.abort();
  const requestId = ++loadRequestId;

  if (hasUnsupportedLegs.value) {
    ui.error = "Only option legs are supported.";
    ui.loading = false;
    resetSeriesState();
    return;
  }

  const selected = selectedLegInstruments.value;
  if (!selected.length) {
    ui.error = "";
    ui.loading = false;
    resetSeriesState();
    return;
  }

  const { resolution, from, to } = getTimestampRange();
  ui.loading = true;
  ui.error = "";

  try {
    const indexRows = await fetchIndexHistory({
      index_name: activeIndexName.value,
      resolution,
      from,
      to,
    });

    const markByInstrument = {};
    await runWithConcurrency(
      selectedInstrumentNames.value,
      MARK_CONCURRENCY,
      async (instrumentName) => {
        markByInstrument[instrumentName] =
          (await fetchMarkHistory({
            instrument_name: instrumentName,
            resolution,
            from,
            to,
          })) || [];
      },
    );

    if (requestId !== loadRequestId) return;

    const sortedIndexRows = sortRowsByTs(indexRows);
    const sortedMarkByInstrument = {};
    for (const [instrumentName, rows] of Object.entries(markByInstrument)) {
      sortedMarkByInstrument[instrumentName] = sortRowsByTs(rows);
    }

    indexHistoryRows.value = sortedIndexRows;
    markHistoryByInstrument.value = sortedMarkByInstrument;
    recomputeSimulationFromCache();
  } catch (error) {
    if (requestId !== loadRequestId) return;
    ui.error = error instanceof Error ? error.message : String(error);
    resetSeriesState();
  } finally {
    if (requestId === loadRequestId) {
      ui.loading = false;
    }
  }
};

const scheduleLoad = () => {
  if (loadTimer) clearTimeout(loadTimer);
  loadTimer = setTimeout(() => {
    loadTimer = null;
    loadSeries();
  }, LOAD_DEBOUNCE_MS);
};

const chartLoading = computed(
  () => ui.loading && simulationRows.value.length === 0,
);

const handleSavePng = () => {
  if (isPayoff.value) payoffChartRef.value?.exportPng({ meta: payoffExportMeta.value });
  else chartRef.value?.exportPng({ filename: `payoff-${ui.chart}.png` });
};

const handleCopyImage = () => {
  if (isPayoff.value) return payoffChartRef.value.copyImage({ meta: payoffExportMeta.value });
  return chartRef.value.copyImage();
};

watch(positionLegs, () => { payoffTimeProgress.value = 0; });
watch(() => ui.chart, () => {
  timelinePlaying.value = false;
  ui.timeProgress = 0;
});
const handleRefresh = loadSeries;

watch(
  () => [isGreek.value, ui.resolutionKey, maxPointsPerFetch.value, positionLegs.value],
  () => {
    if (isBootstrapping.value) return;
    scheduleLoad();
  },
  { deep: true },
);

watch(
  () => ui.timeProgress,
  () => {
    if (isBootstrapping.value) return;
    if (ui.loading || !isGreek.value) return;
    recomputeSimulationFromCache();
  },
);

watch(
  () => positionLegs.value,
  (legs) => {
    if (!Array.isArray(legs)) return;
    const activeIds = new Set(
      legs.map((leg) => leg?.id).filter((id) => typeof id === "string"),
    );
    for (const id of Array.from(knownLegIds)) {
      if (!activeIds.has(id)) knownLegIds.delete(id);
    }

    let mutated = false;
    const nextLegs = legs.map((leg) => {
      const legId = leg?.id;
      if (typeof legId !== "string" || knownLegIds.has(legId)) return leg;

      if (leg?.kind !== "option") return leg;
      const strikes = strikeOptionsForLeg(leg);
      if (!strikes.length) return leg;
      const reference = getFetchedReferenceSpot();
      if (!Number.isFinite(reference) || reference <= 0) return leg;
      const currentStrike = Number(leg.strike);
      const preferredStrike = pickNearestStrike(strikes, reference);
      if (!Number.isFinite(preferredStrike)) return leg;
      knownLegIds.add(legId);

      if (preferredStrike !== currentStrike) {
        mutated = true;
        return { ...leg, strike: preferredStrike };
      }

      return leg;
    });

    if (mutated) {
      positionLegs.value = nextLegs;
    }
  },
  { deep: true },
);

watch(
  () => [
    selectedInstrumentNames.value,
    activeIndexName.value,
    indexHistoryRows.value,
    markHistoryByInstrument.value,
    simulationAnchorTs.value,
  ],
  () => {
    if (isGreek.value) rebuildBuilderSnapshots(simulationAnchorTs.value);
  },
  { deep: true },
);

const switchUnderlying = async (next) => {
  if (next === underlying.value) return;
  if (!UNDERLYING_OPTIONS.some((opt) => opt.value === next)) return;
  ++loadRequestId;
  payoffController?.abort();
  payoffQuotes.value = {};
  ivMaturityChoice.value = null;
  underlying.value = next;
  loadDistributionHistory(next);
  positionLegs.value = [];
  indexByName.value = {};
  indexHistoryRows.value = [];
  markHistoryByInstrument.value = {};
  tickerByInstrument.value = {};
  simulationRows.value = [];
  simulationAnchorTs.value = null;
  simulationAnchorSpot.value = null;
  isBootstrapping.value = true;
  try {
    await loadInitialIndexSnapshot();
    seedDefaultLegs();
    if (loadTimer) {
      clearTimeout(loadTimer);
      loadTimer = null;
    }
    await loadSeries();
  } catch (error) {
    ui.error = error instanceof Error ? error.message : String(error);
  } finally {
    isBootstrapping.value = false;
  }
};

onMounted(async () => {
  loadDistributionHistory(underlying.value);
  try {
    allInstruments.value = (await fetchAllInstruments()) || [];

    await loadInitialIndexSnapshot();
    seedDefaultLegs();
    await loadSeries();
  } catch (error) {
    ui.error = error instanceof Error ? error.message : String(error);
  } finally {
    isBootstrapping.value = false;
  }
});

onUnmounted(() => {
  ++loadRequestId;
  ++distributionRequest;
  payoffController?.abort();
  if (loadTimer) clearTimeout(loadTimer);
});
</script>

<template>
  <div class="appRoot">
    <div v-if="ui.error || (isPayoff && !ui.loading && payoffState.error)" class="error" role="alert">
      {{ ui.error || payoffState.error }}
    </div>

    <main class="workspaceShell">
      <div class="topControlRow">
        <div class="toolbar-asset-switch" role="group" aria-label="Underlying">
          <button
            v-for="opt in UNDERLYING_OPTIONS"
            :key="opt.value"
            type="button"
            class="toolbarOption"
            :class="{ active: underlying === opt.value }"
            :aria-pressed="underlying === opt.value"
            :disabled="ui.loading && underlying !== opt.value"
            @click="switchUnderlying(opt.value)"
          >
            {{ opt.label }}
          </button>
        </div>
        <PositionEditorDropdown :summary="exportInstrumentTitle">
          <PositionBuilder
            v-model:legs="positionLegs"
            :spot="spot"
            :vol="DEFAULT_VOL"
            :T="DEFAULT_T"
            :show-tte="true"
            :instruments="instruments"
            :ticker-by-instrument="tickerByInstrument"
            :index-name="activeIndexName"
            :index-price="indexDisplay?.price ?? null"
            :index-fetched-at="indexDisplay?.fetchedAt ?? null"
            :show-combination-title="false"
          />
          <details class="ivSkew" @toggle="showIvSkew = $event.target.open">
            <summary>IV skew by strike</summary>
            <template v-if="showIvSkew">
              <div class="ivTools">
                <StyledSelectMenu
                  v-if="ivMaturity"
                  :label="`IV maturity: ${ivMaturity.label}`"
                  :options="ivMaturityOptions"
                  :model-value="ivMaturity.value"
                  @update:model-value="ivMaturityChoice = $event"
                />
                <ScreenshotActions :disabled="!ivChartRef?.hasData"
                  :save="() => ivChartRef?.exportPng()" :copy="() => ivChartRef?.copyImage()">
                  <button type="button" class="ivRefresh" :disabled="!ivMaturity || ivChartRef?.loading"
                    @click="ivChartRef?.refresh()">Refresh IV</button>
                </ScreenshotActions>
              </div>
              <IvChart
                ref="ivChartRef" :instruments="parsedOptionInstruments" :maturity="ivMaturity"
                :asset="underlying.slice(0, 3)" :bootstrapping="isBootstrapping"
              />
            </template>
          </details>
        </PositionEditorDropdown>
        <ScreenshotActions
          class="viewActions"
          :disabled="ui.loading || (isPayoff ? !payoff : !simulationRows.length)"
          :save="handleSavePng"
          :copy="handleCopyImage"
        >
          <button type="button" class="iconButton" :disabled="ui.loading" @click="handleRefresh" aria-label="Refresh" title="Refresh">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 2v6h-6" /><path d="M3 12a9 9 0 0 1 15-6.7L21 8" /><path d="M3 22v-6h6" /><path d="M21 12a9 9 0 0 1-15 6.7L3 16" /></svg>
          </button>
        </ScreenshotActions>
      </div>
      <div class="chartControlRow">
        <div class="greekSymbolGrid" role="group" aria-label="Chart">
          <button v-for="option in CHART_OPTIONS" :key="option.value" type="button" class="greekSymbolButton" :class="{ active: ui.chart === option.value }" :aria-pressed="ui.chart === option.value" :aria-label="option.label" :title="option.label" @click="ui.chart = option.value">
            <svg v-if="option.value === 'payoff'" class="payoffSymbol" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7 L11 17 L21 5" /></svg>
            <template v-else>{{ option.symbol }}</template>
          </button>
        </div>
        <PeriodRangePicker v-if="isPayoff" v-model="distributionPeriod" class="periodSlot" :coverage="distributionCoverage" />
      </div>
      <div class="chartShell">
        <div v-if="isPayoff" class="payoffSummary" aria-live="polite">
          <div><span>{{ payoff?.mixedMaturities ? 'Max Loss · shown range' : 'Max Loss' }}</span><strong class="lossValue">{{ maxLossDisplay }}</strong></div>
          <div :title="pWinHint"><span class="probabilityLabel">P(win)</span><strong>{{ pWinDisplay }}</strong><span class="historyWin" :title="historyHint">{{ historyLabel }}</span></div>
          <div><span>{{ payoff?.mixedMaturities ? 'Max Return · shown range' : 'Max Return' }}</span><strong class="returnValue">{{ maxReturnDisplay }}</strong></div>
        </div>
        <PayoffChart v-if="isPayoff" ref="payoffChartRef" :payoff="payoff"
          :frame="payoffFrame" :frame-label="payoffFrameLabel" :asset="underlying.slice(0, 3)" :loading="ui.loading" :playing="timelinePlaying">
          <template v-if="payoff?.decayCurves.length" #controls>
            <ChartTimeline v-model="payoffTimeProgress" v-model:playing="timelinePlaying" :duration="payoffDuration" :disabled="ui.loading" />
          </template>
        </PayoffChart>
        <Greeks
          v-else
          ref="chartRef"
          :data="simulationRows"
          title=""
          subtitle=""
          :loading="chartLoading"
          :playing="timelinePlaying"
          :greek="ui.chart"
          :asset="underlying === 'ETHUSD' ? 'ETH' : 'BTC'"
        >
          <template #controls>
            <ChartTimeline :key="ui.chart" v-model="ui.timeProgress" v-model:playing="timelinePlaying"
              :duration="greekDuration" :disabled="ui.loading || !simulationRows.length || !greekDuration" />
          </template>
        </Greeks>
      </div>
    </main>
  </div>
</template>

<style scoped src="../../../lib/components/toolbar.css"></style>
<style scoped>
.viewActions { justify-self: end; }
.payoffSummary { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 24px; padding: 18px var(--chart-right-pct) 20px var(--chart-left-pct); background: #000; border-top: 1px solid #262626; border-bottom: 1px solid #262626; }
.payoffSummary div { display: flex; flex-direction: column; gap: 10px; min-width: 0; text-align: left; }
.payoffSummary div:nth-child(2) { text-align: center; }
.payoffSummary div:last-child { text-align: right; }
.payoffSummary span { font-size: 9px; color: #8A8A8A; text-transform: uppercase; letter-spacing: 0.14em; font-weight: 500; }
.payoffSummary .probabilityLabel, .payoffSummary .historyWin { text-transform: none; letter-spacing: 0; }
.payoffSummary .historyWin { font-size: 11px; color: #b6bac2; }
.payoffSummary strong { font-size: 20px; font-weight: 300; letter-spacing: -0.01em; color: #fff; overflow-wrap: anywhere; }
.payoffSummary .returnValue { color: #00bf8c; }
.payoffSummary .lossValue { color: #ff1654; }
button:disabled { opacity: 0.5; cursor: default; }
@media (max-width: 650px) { .payoffSummary { padding: 14px 0; gap: 10px; }.payoffSummary strong { font-size: 16px; }.payoffSummary span { font-size: 8px; } }

.appRoot {
  max-width: 1320px;
  margin: 0 auto;
  padding: 28px 40px 40px;
  color: #e8e8ea;
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.workspaceShell {
  --control-radius: 8px;
  --toolbar-side-min: 120px;
  --chart-left-pct: 7.22%;
  --chart-right-pct: 12.22%;
  width: 100%;
  max-width: 1160px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.topControlRow,
.chartControlRow {
  display: grid;
  grid-template-columns: minmax(var(--toolbar-side-min), 1fr) minmax(0, 3fr) minmax(var(--toolbar-side-min), 1fr);
  align-items: center;
  gap: 16px;
  padding-inline: var(--chart-left-pct) var(--chart-right-pct);
  width: 100%;
  box-sizing: border-box;
}

.topControlRow {
  position: relative;
  z-index: 4;
}

.periodSlot { grid-column: 3; }

.toolbar-asset-switch { justify-self: start; }

.greekSymbolGrid {
  grid-column: 2;
  justify-self: center;
  display: inline-grid;
  grid-auto-flow: column;
  gap: 8px;
}

.greekSymbolButton {
  border: 1px solid rgba(255, 255, 255, 0.1);
  background: transparent;
  color: rgba(226, 232, 240, 0.55);
  font-size: 12px;
  line-height: 1;
  width: 36px;
  height: 36px;
  border-radius: var(--control-radius);
  cursor: pointer;
}

.greekSymbolButton.active {
  color: #fff;
  background: rgba(255, 255, 255, 0.14);
  border-color: rgba(255, 255, 255, 0.2);
  font-weight: 600;
}
.greekSymbolButton:hover:not(:disabled):not(.active) { color: #fff; background: rgba(255, 255, 255, 0.06); }
.greekSymbolButton:focus-visible { outline: 1px solid #999; outline-offset: 2px; }
.payoffSymbol { display: block; width: 16px; height: 16px; margin: auto; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }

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
.iconButton svg { width: 17px; height: 17px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }

.topControlRow :deep(.instrument-editor:has(.ivSkew[open])) { max-height: min(680px, 68dvh); }
.ivSkew { margin: 0 8px 12px; color: #e8eaed; font-size: 13px; }
.ivSkew > summary { width: fit-content; padding: 8px 0; cursor: pointer; }
.ivSkew > summary:focus-visible { outline: 1px solid #aaa; outline-offset: 3px; }
.ivTools { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-block: 4px 8px; }
.ivRefresh { border: 0; background: transparent; color: #ccc; cursor: pointer; font: inherit; }
.ivRefresh:hover:not(:disabled) { color: #fff; }

.chartShell {
  margin-top: 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: 100%;
}

.error {
  color: #ff8282;
  font-size: 14px;
}

@media (max-width: 900px) {
  .appRoot {
    padding: 18px 14px 20px;
    gap: 14px;
  }

  .topControlRow, .chartControlRow { gap: 6px; }
}

@media (max-width: 760px) {
  .topControlRow, .chartControlRow { padding-inline: 0; }
  .greekSymbolGrid {
    grid-column: 1 / -1;
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 6px;
  }
}

@media (max-width: 550px) {
  .workspaceShell { --toolbar-side-min: 98px; }
  .viewActions :deep(.buttons) { gap: 4px; }
  .viewActions :deep(.iconButton) { width: 30px; }
  .greekSymbolButton { width: 32px; height: 32px; }
}
</style>
