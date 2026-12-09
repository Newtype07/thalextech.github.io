<script setup>
import {
  computed,
  nextTick,
  onMounted,
  onUnmounted,
  reactive,
  ref,
  shallowRef,
  watch,
} from "vue";
import DeltaHedgeControls from "../../../lib/components/DeltaHedgeControls.vue";
import DeltaHedgeToggle from "../../../lib/components/DeltaHedgeToggle.vue";
import ScreenshotActions from "../../../lib/components/ScreenshotActions.vue";
import StyledSelectMenu from "../../../lib/components/StyledSelectMenu.vue";
import SettingsSidePanel from "../../../lib/components/SettingsSidePanel.vue";
import { DEFAULT_HEDGE_POLICY } from "../../../lib/delta-hedging/index.js";
import { applyDeltaHedge, summarizeComboHedge } from "./delta-hedging.js";
import { tradeChartResolution } from "./chart-resolution.js";
import { tradeWindowRows } from "./trade-window.js";
import {
  comboHistoryPlan,
  createComboHistoryLoader,
  defaultHistoryResolution,
  historyPointsForDays,
  HISTORY_PAGE_SIZE,
  HISTORY_WINDOW_UNIT_SECONDS,
} from "./history.js";
import { formatCombinationTitle } from "../../../lib/combination-title.js";
import PositionEditorDropdown from "../../../lib/components/PositionEditorDropdown.vue";
import PositionBuilder from "../../../lib/components/PositionBuilder.vue";
import IndexMarkComboChart from "./components/Chart.vue";
import {
  calcGreeks,
  computeGreeksPnlSeries,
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
const MANUAL_RESOLUTIONS = Object.entries(RESOLUTION_CONFIG).map(
  ([value, cfg]) => ({
    value,
    label: cfg.label,
  }),
);
const HISTORY_PRESETS = [
  { label: "1D", days: 1 },
  { label: "3D", days: 3 },
  { label: "1W", days: 7 },
  { label: "1M", days: 30 },
  { label: "3M", days: 90 },
].map(({ label, days }) => ({ label, points: historyPointsForDays(days) }));
const DEFAULT_MAX_POINTS_PER_FETCH = historyPointsForDays(3);
const MIN_POINTS_PER_FETCH = historyPointsForDays(1);
const MAX_POINTS_PER_FETCH = 10000;
const DEFAULT_VOL = 0.4;
const DEFAULT_T = 30 / 365.25;
const MARK_CONCURRENCY = 2;
const LOAD_DEBOUNCE_MS = 140;
const HEDGE_OBSERVATION_SECONDS = 60;
const loadIndexHistory = createComboHistoryLoader(fetchIndexHistory);
const loadMarkHistory = createComboHistoryLoader(fetchMarkHistory);
const GREEK_EVOLUTION_POINT_COUNT = 101;

const UNDERLYING_OPTIONS = [
  { value: "BTCUSD", label: "BTC" },
  { value: "ETHUSD", label: "ETH" },
];

const ui = reactive({
  resolutionKey: "auto",
  maxPoints: DEFAULT_MAX_POINTS_PER_FETCH,
  showHigherOrderGreeks: false,
  loading: false,
  error: "",
});

const hedgePolicy = ref({ ...DEFAULT_HEDGE_POLICY, enabled: false, exit: "hold" });
const hedgeError = ref("");
const underlying = ref("BTCUSD");
const positionLegs = ref([]);

const allInstruments = ref([]);
const instrumentChoices = new Map();
const loadInstrumentChoices = async () => {
  const market = underlying.value;
  if (!instrumentChoices.has(market)) instrumentChoices.set(market,
    (await fetchAllInstruments({ underlying: market, instrument_type: "options" })) || []);
  if (underlying.value === market) allInstruments.value = instrumentChoices.get(market);
};
const instruments = computed(() =>
  (allInstruments.value || []).filter(
    (instrument) =>
      instrument?.type === "option" && instrument?.underlying === underlying.value,
  ),
);
const tickerByInstrument = ref({});
const indexByName = ref({});
// History snapshots are replaced as a whole; individual bars are immutable.
const indexSeries = shallowRef([]);
const comboBaseSeries = shallowRef([]);
const comboSeries = shallowRef([]);
const sourceIndexSeries = shallowRef([]);
const sourceComboSeries = shallowRef([]);
const sourceIntervalSeconds = ref(null);
const hedgeReady = computed(() => hedgePolicy.value.enabled && sourceIntervalSeconds.value === HEDGE_OBSERVATION_SECONDS);
const hedgeTrades = computed(() => sourceComboSeries.value.flatMap(row => row.hedge_fill
  ? [{ ...row.hedge_fill, barTs: row.ts }] : []));
const hedgeHistoryGaps = computed(() => sourceComboSeries.value.filter(row => row.hedge_quality?.gap || row.hedge_quality?.missingRisk).length);
const historyTo = ref(Math.floor(Date.now() / 60000) * 60 - 60);
const indexHistoryRows = shallowRef([]);
const markHistoryByInstrument = shallowRef({});
const chartAnchorTs = ref(null);
const chartRangeTs = ref(null);
const tradeSourceSeries = computed(() => tradeWindowRows(sourceComboSeries.value, chartRangeTs.value));
const hedgeSummary = computed(() => hedgeReady.value ? summarizeComboHedge(tradeSourceSeries.value) : null);
const pnlMoney = value => Number.isFinite(value)
  ? new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", signDisplay: "exceptZero", maximumFractionDigits: 2 }).format(value)
  : "—";
const costMoney = value => Number.isFinite(value)
  ? new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(value)
  : "—";
const chartLowerMode = ref("mark");
const chartRef = ref(null);
const historySettings = ref(null);
const historySettingsOpen = ref(false);

function closeHistorySettings(event) {
  if (!historySettingsOpen.value || historySettings.value?.contains(event.target)) return;
  historySettingsOpen.value = false;
}

function dismissHistorySettings() {
  if (!historySettingsOpen.value) return;
  historySettingsOpen.value = false;
  historySettings.value.querySelector("button")?.focus();
}

let loadRequestId = 0;
let loadTimer = null;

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

const formatExpiryFromTs = (expiryTs) => {
  const date = new Date(Number(expiryTs) * 1000);
  const day = String(date.getUTCDate()).padStart(2, "0");
  const month = date.toLocaleString("en-US", {
    month: "short",
    timeZone: "UTC",
  });
  const year = String(date.getUTCFullYear()).slice(-2);
  return `${day} ${month} ${year}`;
};

const newLegId = () => {
  const uuid = globalThis.crypto?.randomUUID?.();
  return uuid ?? `leg_${Math.random().toString(36).slice(2, 10)}`;
};

const normalizeOptionInstrument = (instrument) => {
  if (!instrument || typeof instrument !== "object") return null;
  const strike = Number(instrument.strike_price);
  const expiration = Number(instrument.expiration_timestamp);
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
        instrument.expiration_ts === expiryTs &&
        instrument.strike === strike &&
        instrument.option_type_normalized === optionType,
    ) || null
  );
};

const selectedLegInstruments = computed(() => {
  const result = [];

  for (const leg of selectedOptionLegs.value) {
    const instrument = resolveInstrumentForLeg(leg);
    if (!instrument?.instrument_name) continue;
    const qty = clampQty(leg.qty);
    if (!qty) continue;
    const side = String(leg.side || "buy").toLowerCase();
    const isSell = side === "sell";
    const sideSign = isSell ? -1 : 1;
    result.push({
      label: `${isSell ? "Sell" : "Buy"} ${qty} ${instrument.instrument_name}`,
      instrumentName: instrument.instrument_name,
      signedQty: sideSign * qty,
      optionType: instrument.option_type_normalized,
      strike: Number(instrument.strike),
      expirationTs: Number(instrument.expiration_ts),
      underlying: instrument.underlying,
      expiryDate: instrument.expiry_date
    });
  }

  return result;
});

const instrumentSummary = computed(() => formatCombinationTitle(
  selectedLegInstruments.value,
  underlying.value === "BTCUSD" ? "Bitcoin" : "Ethereum",
));

const selectedInstrumentNames = computed(() =>
  Array.from(
    new Set(selectedLegInstruments.value.map((entry) => entry.instrumentName)),
  ),
);

const formatSignedLegQty = (value) => {
  const qty = Math.abs(Number(value));
  if (!Number.isFinite(qty)) return "0";
  return Number.isInteger(qty)
    ? String(qty)
    : qty.toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
};

const exportPageTitle = computed(() =>
  [
    selectedLegInstruments.value
      .map((entry) => {
        const signedQty = Number(entry.signedQty);
        const sign = signedQty < 0 ? "-" : "+";
        return `${sign}${formatSignedLegQty(signedQty)} ${entry.instrumentName}`;
      })
      .join(" "),
    hedgePolicy.value.enabled
      ? `Delta hedge: threshold ${hedgePolicy.value.threshold}, tolerance ${hedgePolicy.value.tolerance}, period ${hedgePolicy.value.period / 60} min`
      : "",
  ]
    .filter(Boolean)
    .join("\n"),
);

const activeIndexName = computed(() => underlying.value);

const chartSubtitle = computed(() => {
  const rows = indexSeries.value;
  if (!rows.length) return "";
  const fmt = new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "UTC",
  });
  const from = fmt.format(rows[0].date);
  const to = fmt.format(rows[rows.length - 1].date);
  return `${from} - ${to}`;
});

const screenshotOptions = computed(() => ({
  filename: `combo-pnl-${activeResolutionLabel.value}.png`,
  pageTitle: exportPageTitle.value,
}));

const handleSavePng = () => chartRef.value?.exportPng(screenshotOptions.value);
const handleCopyImage = () => chartRef.value.copyImage(screenshotOptions.value);

const indexDisplay = computed(() => {
  const snapshot = indexByName.value[activeIndexName.value];
  if (!snapshot) return null;
  const data = snapshot.data;
  const price = Number(data?.index_price_close ?? data?.close ?? data?.price);
  if (!Number.isFinite(price)) return null;
  return {
    price,
    fetchedAt: snapshot.fetchedAt,
  };
});

const FALLBACK_SPOT_BY_UNDERLYING = {
  BTCUSD: 95_000,
  ETHUSD: 3_000,
};

const spot = computed(() => {
  const live = Number(indexDisplay.value?.price);
  if (Number.isFinite(live) && live > 0) return live;
  return FALLBACK_SPOT_BY_UNDERLYING[underlying.value] ?? 95_000;
});

const pickNearestStrike = (strikes, targetPrice) => {
  if (!strikes?.length) return null;
  let chosenStrike = Number(strikes[0]);
  let bestDistance = Math.abs(chosenStrike - targetPrice);
  for (let i = 1; i < strikes.length; i += 1) {
    const strike = Number(strikes[i]);
    const distance = Math.abs(strike - targetPrice);
    if (distance < bestDistance || (distance === bestDistance && strike < chosenStrike)) {
      chosenStrike = strike;
      bestDistance = distance;
    }
  }
  return chosenStrike;
};

const thalexUrl = computed(() => {
  if (selectedLegInstruments.value.length === 0) {
    return undefined;
  }

  let url = "https://thalex.com/exchange/options";

  for (let i = 0; i < selectedLegInstruments.value.length; i++) {
    const { signedQty, instrumentName, underlying, expiryDate } = selectedLegInstruments.value[i];

    if (i === 0) {
      url += `?underlying=${underlying}&expiration=${expiryDate}`;
    }

    url += `&instruments[${i}][0]=${instrumentName}&instruments[${i}][1]=${signedQty}`;
  }

  return url;
});

const seedDefaultLegs = () => {
  if (selectedOptionLegs.value.length) return;
  const options = parsedOptionInstruments.value;
  if (!options.length) return;

  const now = Math.floor(Date.now() / 1000);
  const latestChartCandleTs = getTimestampRange().to;
  // A new expiry can appear in all_instruments before its first mark candle.
  const optionsWithMarkCoverage = options.filter((instrument) => {
    const createTs = normalizeTimestampSeconds(
      instrument.create_time ?? instrument.create_time_ms,
    );
    return !Number.isFinite(createTs) || createTs <= latestChartCandleTs;
  });
  const defaultableOptions = optionsWithMarkCoverage.length
    ? optionsWithMarkCoverage
    : options;
  const target =
    now + Math.max(1, Math.round(DEFAULT_T * 365.25)) * 24 * 60 * 60;
  const upcoming = defaultableOptions.filter(
    (instrument) => instrument.expiration_ts > now,
  );
  const source = upcoming.length ? upcoming : defaultableOptions;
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

  const referenceSpot = spot.value;
  const callStrike = pickNearestStrike(
    callStrikes.length ? callStrikes : fallbackStrikes,
    referenceSpot,
  );
  const putStrike = pickNearestStrike(
    putStrikes.length ? putStrikes : fallbackStrikes,
    referenceSpot,
  );
  if (!Number.isFinite(callStrike) || !Number.isFinite(putStrike)) return;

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

const maxPointsPerFetch = computed(() => {
  const points = Math.floor(Number(ui.maxPoints));
  if (!Number.isFinite(points)) return DEFAULT_MAX_POINTS_PER_FETCH;
  return Math.max(MIN_POINTS_PER_FETCH, Math.min(MAX_POINTS_PER_FETCH, points));
});

const historyDays = computed(() => (maxPointsPerFetch.value - 1) * HISTORY_WINDOW_UNIT_SECONDS / 86400);
const historyLabel = computed(() => HISTORY_PRESETS.find(preset => preset.points === maxPointsPerFetch.value)?.label
  ?? `${historyDays.value.toFixed(1)}d`);

const autoResolutionKey = computed(() => defaultHistoryResolution(maxPointsPerFetch.value));
const activeResolutionConfig = computed(() => RESOLUTION_CONFIG[ui.resolutionKey] ?? RESOLUTION_CONFIG[autoResolutionKey.value]);
const activeResolutionSeconds = computed(() => activeResolutionConfig.value.interval_seconds);
const activeResolutionLabel = computed(() => activeResolutionConfig.value.label);
const resolutionOptions = computed(() => [
  { value: "auto", label: `Auto · ${RESOLUTION_CONFIG[autoResolutionKey.value].label}` },
  ...MANUAL_RESOLUTIONS,
]);

function selectHistoryPoints(points) {
  ui.maxPoints = points;
  ui.resolutionKey = "auto";
}

const getTimestampRange = () => comboHistoryPlan({
  historyTo: historyTo.value, points: maxPointsPerFetch.value,
  resolution: activeResolutionConfig.value.resolution, intervalSeconds: activeResolutionSeconds.value,
  hedgeEnabled: hedgePolicy.value.enabled,
});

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

const normalizeTimestampSeconds = (value) => {
  const ts = Number(value);
  if (!Number.isFinite(ts)) return null;
  return ts > 1e12 ? Math.floor(ts / 1000) : Math.floor(ts);
};

const sortRowsByTs = (rows) =>
  (rows || [])
    .filter((row) => Number.isFinite(normalizeTimestampSeconds(row?.ts)))
    .slice()
    .sort(
      (a, b) =>
        normalizeTimestampSeconds(a?.ts) - normalizeTimestampSeconds(b?.ts),
    );

const loadInitialAnchoredIndexSnapshot = async () => {
  const indexName = underlying.value;
  try {
    const { resolution, intervalSeconds, from, to } = getTimestampRange();
    // Only the first page is needed to choose strikes at the history anchor.
    // The full load reuses this page while fetching the remaining streams.
    const firstPageEnd = (Math.floor(from / (HISTORY_PAGE_SIZE * intervalSeconds)) + 1) * HISTORY_PAGE_SIZE * intervalSeconds;
    const rows = await loadIndexHistory({
      index_name: indexName,
      resolution,
      intervalSeconds,
      from,
      to: Math.min(to, firstPageEnd - intervalSeconds),
    });
    const sorted = sortRowsByTs(rows);
    if (!sorted.length) return;
    indexHistoryRows.value = sorted;
    const anchored = sorted[0];
    const price = Number(
      anchored?.index_price_close ?? anchored?.close ?? anchored?.price,
    );
    if (!Number.isFinite(price)) return;
    const ts = normalizeTimestampSeconds(anchored?.ts);
    indexByName.value = {
      [indexName]: {
        data: {
          ...anchored,
          index_price_close: price,
          ts: Number.isFinite(ts) ? ts : anchored.ts,
        },
        fetchedAt: Number.isFinite(ts) ? ts * 1000 : Date.now(),
      },
    };
  } catch {
    // Non-fatal: if snapshot fetch fails, seedDefaultLegs falls back to spot.
  }
};

const getAnchorRow = (rows, anchorTs) => {
  if (!rows?.length) return null;
  if (!Number.isFinite(anchorTs)) return rows[0] ?? null;
  const normalizedAnchorTs = normalizeTimestampSeconds(anchorTs);
  if (!Number.isFinite(normalizedAnchorTs)) return rows[0] ?? null;
  const firstAtOrAfter = rows.find(
    (row) => normalizeTimestampSeconds(row?.ts) >= normalizedAnchorTs,
  );
  return firstAtOrAfter ?? rows[rows.length - 1] ?? null;
};

const getLastRowAtOrBefore = (rows, anchorTs) => {
  const normalizedAnchorTs = normalizeTimestampSeconds(anchorTs);
  if (!rows?.length || !Number.isFinite(normalizedAnchorTs)) return null;
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const rowTs = normalizeTimestampSeconds(rows[i]?.ts);
    if (Number.isFinite(rowTs) && rowTs <= normalizedAnchorTs) {
      return rows[i];
    }
  }
  return null;
};

const normalizeIv = (value) => {
  const iv = Number(value);
  if (!Number.isFinite(iv) || iv <= 0) return null;
  return iv > 3 ? iv / 100 : iv;
};

const resolveGreekEvolutionState = (anchorTs, label) => {
  const indexRow = getAnchorRow(indexHistoryRows.value, anchorTs);
  const indexPrice = Number(
    indexRow?.index_price_close ?? indexRow?.close ?? indexRow?.price,
  );
  const ts = normalizeTimestampSeconds(indexRow?.ts ?? anchorTs);
  if (!Number.isFinite(indexPrice) || !Number.isFinite(ts)) return null;

  const selected = selectedLegInstruments.value;
  const legs = selected
    .map((leg) => {
      const markRow = getAnchorRow(
        markHistoryByInstrument.value[leg.instrumentName] || [],
        ts,
      );
      const iv = normalizeIv(
        markRow?.iv_close ??
          markRow?.iv ??
          markRow?.mark_iv ??
          markRow?.implied_volatility,
      );
      if (!Number.isFinite(iv)) return null;
      return {
        signedQty: Number(leg.signedQty),
        strike: Number(leg.strike),
        expirationTs: Number(leg.expirationTs),
        optionType: leg.optionType,
        iv,
      };
    })
    .filter(Boolean);

  if (!legs.length || legs.length !== selected.length) return null;
  const hedgeRow = hedgeReady.value
    ? getLastRowAtOrBefore(sourceComboSeries.value, ts)
    : null;
  const hedgeRatio = Number(hedgeRow?.hedge_ratio);
  return {
    label,
    ts,
    indexPrice,
    legs,
    hedgeRatio: Number.isFinite(hedgeRatio) ? hedgeRatio : 0,
  };
};

const greekEvolutionData = computed(() => {
  const history = indexHistoryRows.value || [];
  if (!history.length || !selectedLegInstruments.value.length) return [];

  const explicitRange = Array.isArray(chartRangeTs.value)
    ? chartRangeTs.value.map(normalizeTimestampSeconds)
    : [];
  const firstTs = normalizeTimestampSeconds(history[0]?.ts);
  const lastTs = normalizeTimestampSeconds(history[history.length - 1]?.ts);
  const startTs = Number.isFinite(explicitRange[0])
    ? explicitRange[0]
    : firstTs;
  const endTs = Number.isFinite(explicitRange[1]) ? explicitRange[1] : lastTs;
  const states = [
    resolveGreekEvolutionState(startTs, "Start"),
    resolveGreekEvolutionState(endTs, "End"),
  ].filter(Boolean);
  if (states.length !== 2) return [];

  const domainReferences = [
    ...states.map((state) => state.indexPrice),
    ...selectedLegInstruments.value.map((leg) => Number(leg.strike)),
  ].filter((value) => Number.isFinite(value) && value > 0);
  if (!domainReferences.length) return [];

  const minReference = Math.min(...domainReferences);
  const maxReference = Math.max(...domainReferences);
  const minPrice = Math.max(1, minReference * 0.65);
  const maxPrice = maxReference * 1.35;
  const scenarioPrices = Array.from(
    { length: GREEK_EVOLUTION_POINT_COUNT },
    (_unused, index) =>
      minPrice +
      ((maxPrice - minPrice) * index) /
        Math.max(1, GREEK_EVOLUTION_POINT_COUNT - 1),
  );
  scenarioPrices.push(...states.map((state) => state.indexPrice));
  const uniquePrices = Array.from(
    new Set(scenarioPrices.map((price) => Number(price.toFixed(8)))),
  ).sort((a, b) => a - b);

  return states.map((state) => {
    const points = uniquePrices.map((price) => {
      const totals = {
        delta: state.hedgeRatio,
        gamma: 0,
        theta: 0,
        vega: 0,
      };
      for (const leg of state.legs) {
        const tteSeconds = leg.expirationTs - state.ts;
        if (!Number.isFinite(tteSeconds) || tteSeconds <= 0) continue;
        const greeks = calcGreeks(
          price,
          leg.strike,
          tteSeconds,
          leg.iv,
          leg.optionType,
        );
        for (const key of Object.keys(totals)) {
          const value = Number(greeks?.[key]);
          if (Number.isFinite(value)) {
            totals[key] += leg.signedQty * value;
          }
        }
      }
      return { price, ...totals };
    });

    return {
      label: state.label,
      ts: state.ts,
      indexPrice: state.indexPrice,
      points,
    };
  });
});

const resolveEffectiveAnchorTs = () => {
  const explicitAnchor = normalizeTimestampSeconds(chartAnchorTs.value);
  if (Number.isFinite(explicitAnchor)) return explicitAnchor;
  const firstIndexTs = normalizeTimestampSeconds(
    indexHistoryRows.value?.[0]?.ts,
  );
  return Number.isFinite(firstIndexTs) ? firstIndexTs : null;
};

const rebuildBuilderSnapshots = () => {
  const nextTickerByInstrument = {};
  const effectiveAnchorTs = resolveEffectiveAnchorTs();

  for (const instrumentName of selectedInstrumentNames.value) {
    const rows = markHistoryByInstrument.value[instrumentName] || [];
    const row = getAnchorRow(rows, effectiveAnchorTs);
    if (!row) continue;
    const ts = normalizeTimestampSeconds(row?.ts);
    const markClose = Number(
      row?.mark_price_close ?? row?.close ?? row?.mark_price,
    );
    const ivClose = Number(
      row?.iv_close ?? row?.iv ?? row?.mark_iv ?? row?.implied_volatility,
    );
    const data = { ...row };
    if (Number.isFinite(ts)) data.ts = ts;
    if (Number.isFinite(markClose)) data.mark_price_close = markClose;
    if (Number.isFinite(ivClose)) data.iv_close = ivClose;
    nextTickerByInstrument[instrumentName] = {
      data,
      fetchedAt: Number.isFinite(ts) ? ts * 1000 : Date.now(),
    };
  }
  tickerByInstrument.value = nextTickerByInstrument;

  const indexName = activeIndexName.value;
  if (!indexName) {
    indexByName.value = {};
    return;
  }
  const indexRow = getAnchorRow(indexHistoryRows.value, effectiveAnchorTs);
  const indexClose = Number(
    indexRow?.index_price_close ?? indexRow?.close ?? indexRow?.price,
  );
  const indexTs = normalizeTimestampSeconds(indexRow?.ts);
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

const rebuildChartSeries = () => {
  indexSeries.value = tradeChartResolution(sourceIndexSeries.value, activeResolutionSeconds.value, chartRangeTs.value);
  comboSeries.value = tradeChartResolution(sourceComboSeries.value, activeResolutionSeconds.value, chartRangeTs.value);
};
const clearChartSeries = () => {
  sourceIntervalSeconds.value = null;
  sourceIndexSeries.value = [];
  sourceComboSeries.value = [];
  comboBaseSeries.value = [];
  rebuildChartSeries();
};
const rebuildDisplayedComboSeries = () => {
  try {
    sourceComboSeries.value = hedgeReady.value
      ? applyDeltaHedge(comboBaseSeries.value, hedgePolicy.value, HEDGE_OBSERVATION_SECONDS, chartRangeTs.value)
      : [...comboBaseSeries.value];
    rebuildChartSeries();
    hedgeError.value = "";
  } catch (error) { hedgeError.value = error.message; }
};

const loadSeries = async () => {
  const requestId = ++loadRequestId;

  if (hasUnsupportedLegs.value) {
    clearChartSeries();
    ui.error = "Only option legs are supported in Option Strike.";
    indexSeries.value = [];
    comboBaseSeries.value = [];
    comboSeries.value = [];
    indexHistoryRows.value = [];
    markHistoryByInstrument.value = {};
    tickerByInstrument.value = {};
    indexByName.value = {};
    return;
  }

  const selected = selectedLegInstruments.value;
  // Freeze this run's selection; no other instrument may request mark history.
  const selectedNames = [...new Set(selected.map(leg => leg.instrumentName))];
  if (!selected.length) {
    clearChartSeries();
    ui.error = "";
    indexSeries.value = [];
    comboBaseSeries.value = [];
    comboSeries.value = [];
    indexHistoryRows.value = [];
    markHistoryByInstrument.value = {};
    tickerByInstrument.value = {};
    indexByName.value = {};
    return;
  }

  const { resolution, intervalSeconds, from, to } = getTimestampRange();
  ui.loading = true;
  ui.error = "";

  try {
    const markByInstrument = {};
    const [indexRows] = await Promise.all([loadIndexHistory({
      index_name: activeIndexName.value,
      resolution,
      intervalSeconds,
      from,
      to,
    }, () => requestId === loadRequestId), runWithConcurrency(
      selectedNames,
      MARK_CONCURRENCY,
      async (instrumentName) => {
        markByInstrument[instrumentName] =
          (await loadMarkHistory({
            instrument_name: instrumentName,
            resolution,
            intervalSeconds,
            from,
            to,
          }, () => requestId === loadRequestId)) || [];
      },
    )]);

    if (requestId !== loadRequestId) return;

    indexHistoryRows.value = sortRowsByTs(indexRows);
    const sortedMarkByInstrument = {};
    for (const [instrumentName, rows] of Object.entries(markByInstrument)) {
      sortedMarkByInstrument[instrumentName] = sortRowsByTs(rows);
    }
    markHistoryByInstrument.value = sortedMarkByInstrument;
    rebuildBuilderSnapshots();

    const indexByTs = new Map(
      (indexRows || [])
        .map((row) => [Number(row?.ts), row])
        .filter(([ts, row]) => Number.isFinite(ts) && row),
    );

    const legSeries = selected
      .map((entry) => {
        const map = new Map();
        for (const row of markByInstrument[entry.instrumentName] || []) {
          const ts = Number(row?.ts);
          const markClose = row?.mark_price_close == null ? NaN : Number(row.mark_price_close);
          const ivClose = row?.iv_close == null ? NaN : Number(row.iv_close);
          if (!Number.isFinite(ts) || !Number.isFinite(markClose)) continue;
          map.set(ts, {
            markClose,
            ivClose: Number.isFinite(ivClose) ? ivClose : null,
          });
        }

        const greeksPnlSeries = computeGreeksPnlSeries({
          mark: markByInstrument[entry.instrumentName] || [],
          index: indexRows || [],
          instrument: {
            strike_price: Number(entry.strike),
            expiration_timestamp: Number(entry.expirationTs),
            option_type: entry.optionType,
          },
        });
        const greeksPnlByTs = new Map();
        for (const point of greeksPnlSeries) {
          const ts = Number(point?.ts);
          if (!Number.isFinite(ts)) continue;
          greeksPnlByTs.set(ts, point);
        }

        return {
          signedQty: entry.signedQty,
          label: entry.label,
          optionType: entry.optionType,
          strike: entry.strike,
          expirationTs: entry.expirationTs,
          byTs: map,
          greeksPnlByTs,
        };
      })
      .filter((entry) => entry.byTs.size > 0);

    if (legSeries.length !== selected.length) {
      clearChartSeries();
      indexSeries.value = [];
      comboBaseSeries.value = [];
      comboSeries.value = [];
      ui.error = "Missing mark history for one or more selected legs.";
      rebuildBuilderSnapshots();
      return;
    }

    const baseTs = Array.from(legSeries[0].byTs.keys()).sort((a, b) => a - b);
    const top = [];
    const bottom = [];

    for (const ts of baseTs) {
      if (!legSeries.every((entry) => entry.byTs.has(ts))) continue;
      const indexRow = indexByTs.get(ts);
      const indexClose = indexRow?.index_price_close == null ? NaN : Number(indexRow.index_price_close);
      if (!Number.isFinite(indexClose) || indexClose <= 0) continue;

      let totalMark = 0;
      let ivSum = 0;
      let ivCount = 0;
      let totalPL = 0;
      let totalDeltaPL = 0;
      let totalGammaThetaPL = 0;
      let totalVegaPL = 0;
      let totalVannaPL = 0;
      let totalCharmPL = 0;
      let totalVommaPL = 0;
      let totalResidualPL = 0;
      let totalCombinedDelta = 0;
      let totalCombinedGamma = 0;
      let hasPL = false;
      let hasDeltaPL = false;
      let hasGammaThetaPL = false;
      let hasVegaPL = false;
      let hasVannaPL = false;
      let hasCharmPL = false;
      let hasVommaPL = false;
      let hasResidualPL = false;
      let validDeltaLegs = 0;
      let hasCombinedGamma = false;
      for (const entry of legSeries) {
        const point = entry.byTs.get(ts);
        totalMark += entry.signedQty * Number(point.markClose);
        if (Number.isFinite(point.ivClose)) {
          ivSum += Number(point.ivClose);
          ivCount += 1;
        }

        const legPnlPoint = entry.greeksPnlByTs.get(ts);
        const signedQty = Number(entry.signedQty);
        if (Number.isFinite(legPnlPoint?.PL)) {
          totalPL += signedQty * Number(legPnlPoint.PL);
          hasPL = true;
        }
        if (Number.isFinite(legPnlPoint?.delta_PL)) {
          totalDeltaPL += signedQty * Number(legPnlPoint.delta_PL);
          hasDeltaPL = true;
        }
        if (Number.isFinite(legPnlPoint?.gamma_theta_PL)) {
          totalGammaThetaPL += signedQty * Number(legPnlPoint.gamma_theta_PL);
          hasGammaThetaPL = true;
        }
        if (Number.isFinite(legPnlPoint?.vega_PL)) {
          totalVegaPL += signedQty * Number(legPnlPoint.vega_PL);
          hasVegaPL = true;
        }
        if (Number.isFinite(legPnlPoint?.vanna_PL)) {
          totalVannaPL += signedQty * Number(legPnlPoint.vanna_PL);
          hasVannaPL = true;
        }
        if (Number.isFinite(legPnlPoint?.charm_PL)) {
          totalCharmPL += signedQty * Number(legPnlPoint.charm_PL);
          hasCharmPL = true;
        }
        if (Number.isFinite(legPnlPoint?.vomma_PL)) {
          totalVommaPL += signedQty * Number(legPnlPoint.vomma_PL);
          hasVommaPL = true;
        }
        if (Number.isFinite(legPnlPoint?.residual_PL)) {
          totalResidualPL += signedQty * Number(legPnlPoint.residual_PL);
          hasResidualPL = true;
        }
        const remaining = entry.expirationTs - ts - intervalSeconds;
        const closingRisk = remaining <= 0 ? { delta: 0, gamma: 0 }
          : Number.isFinite(point.ivClose) && point.ivClose > 0
            ? calcGreeks(indexClose, entry.strike, remaining, point.ivClose, entry.optionType)
            : { delta: null, gamma: null };
        if (Number.isFinite(closingRisk.delta)) {
          totalCombinedDelta += signedQty * closingRisk.delta;
          validDeltaLegs++;
        }
        if (Number.isFinite(closingRisk.gamma)) {
          totalCombinedGamma += signedQty * closingRisk.gamma;
          hasCombinedGamma = true;
        }
      }

      const date = new Date(ts * 1000);
      const ivClose = ivCount > 0 ? ivSum / ivCount : null;
      top.push({
        ts,
        date,
        index_price_open: Number(indexRow?.index_price_open),
        index_price_close: indexClose,
        iv_close: ivClose,
      });

      bottom.push({
        ts,
        date,
        index_price_open: Number(indexRow?.index_price_open),
        index_price_close: indexClose,
        mark_price_close: totalMark,
        iv_close: ivClose,
        PL: hasPL ? totalPL : null,
        delta_PL: hasDeltaPL ? totalDeltaPL : null,
        gamma_theta_PL: hasGammaThetaPL ? totalGammaThetaPL : null,
        vega_PL: hasVegaPL ? totalVegaPL : null,
        vanna_PL: hasVannaPL ? totalVannaPL : null,
        charm_PL: hasCharmPL ? totalCharmPL : null,
        vomma_PL: hasVommaPL ? totalVommaPL : null,
        residual_PL: hasResidualPL ? totalResidualPL : null,
        combined_delta: validDeltaLegs === legSeries.length ? totalCombinedDelta : null,
        combined_gamma: hasCombinedGamma ? totalCombinedGamma : null,
      });
    }

    sourceIntervalSeconds.value = intervalSeconds;
    sourceIndexSeries.value = top;
    comboBaseSeries.value = bottom;
    rebuildDisplayedComboSeries();

    if (!indexSeries.value.length || !comboSeries.value.length) {
      ui.error = "No overlapping index/mark history for selected legs.";
    }
    rebuildBuilderSnapshots();
  } catch (error) {
    if (requestId !== loadRequestId) return;
    clearChartSeries();
    ui.error = error instanceof Error ? error.message : String(error);
    indexSeries.value = [];
    comboBaseSeries.value = [];
    comboSeries.value = [];
    indexHistoryRows.value = [];
    markHistoryByInstrument.value = {};
    tickerByInstrument.value = {};
    indexByName.value = {};
  } finally {
    if (requestId === loadRequestId) {
      ui.loading = false;
    }
  }
};

const scheduleLoad = () => {
  // Stop obsolete pagination during the debounce, rather than when it ends.
  loadRequestId++;
  if (loadTimer) clearTimeout(loadTimer);
  loadTimer = setTimeout(() => {
    loadTimer = null;
    loadSeries();
  }, LOAD_DEBOUNCE_MS);
};

watch(positionLegs, scheduleLoad, { deep: true });
watch(maxPointsPerFetch, () => {
  chartRangeTs.value = null;
  chartAnchorTs.value = null;
  scheduleLoad();
});

watch(
  () => hedgePolicy.value,
  () => {
    const required = hedgePolicy.value.enabled ? HEDGE_OBSERVATION_SECONDS : activeResolutionSeconds.value;
    if (sourceIntervalSeconds.value === null || sourceIntervalSeconds.value > required) scheduleLoad();
    rebuildDisplayedComboSeries();
  },
);
watch(activeResolutionSeconds, () => {
  const required = hedgePolicy.value.enabled ? HEDGE_OBSERVATION_SECONDS : activeResolutionSeconds.value;
  if (sourceIntervalSeconds.value === null || sourceIntervalSeconds.value > required) scheduleLoad();
  rebuildChartSeries();
});
watch(chartRangeTs, rebuildDisplayedComboSeries);

watch(
  () => [
    chartAnchorTs.value,
    selectedInstrumentNames.value,
    activeIndexName.value,
    indexHistoryRows.value,
    markHistoryByInstrument.value,
  ],
  () => {
    rebuildBuilderSnapshots();
  },
);

const switchUnderlying = async (next) => {
  if (next === underlying.value) return;
  if (!UNDERLYING_OPTIONS.some((opt) => opt.value === next)) return;
  underlying.value = next;
  clearChartSeries();
  positionLegs.value = [];
  chartRangeTs.value = null;
  indexHistoryRows.value = [];
  indexByName.value = {};
  markHistoryByInstrument.value = {};
  tickerByInstrument.value = {};
  indexSeries.value = [];
  comboBaseSeries.value = [];
  comboSeries.value = [];
  await loadInstrumentChoices();
  await loadInitialAnchoredIndexSnapshot();
  seedDefaultLegs();
  await nextTick();
  if (loadTimer) {
    clearTimeout(loadTimer);
    loadTimer = null;
  }
  await loadSeries();
};

onMounted(async () => {
  document.addEventListener("pointerdown", closeHistorySettings);
  ui.loading = true;
  try {
    await loadInstrumentChoices();
    await loadInitialAnchoredIndexSnapshot();
    seedDefaultLegs();
    // Let the leg watcher schedule before clearing its redundant initial load.
    await nextTick();
    if (loadTimer) {
      clearTimeout(loadTimer);
      loadTimer = null;
    }
    await loadSeries();
  } catch (error) {
    ui.error = error instanceof Error ? error.message : String(error);
  } finally {
    ui.loading = false;
  }
});

onUnmounted(() => {
  loadRequestId++;
  if (loadTimer) clearTimeout(loadTimer);
  document.removeEventListener("pointerdown", closeHistorySettings);
});
</script>

<template>
  <div class="settings-workspace combo-workspace">
  <div class="appRoot">
    <header class="comboHeader">
      <PositionEditorDropdown class="comboPosition" :summary="instrumentSummary">
        <PositionBuilder
          v-model:legs="positionLegs"
          :spot="spot"
          :vol="DEFAULT_VOL"
          :T="DEFAULT_T"
          :instruments="instruments"
          :ticker-by-instrument="tickerByInstrument"
          :index-name="activeIndexName"
          :show-combination-title="false"
          :index-price="indexDisplay?.price ?? null"
          :index-fetched-at="indexDisplay?.fetchedAt ?? null"
        />
      </PositionEditorDropdown>
      <div class="primaryControls">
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
        <div class="chartControls">
          <button
            class="toolbarTrigger"
            type="button"
            aria-label="Delta hedge"
            :aria-pressed="hedgePolicy.enabled"
            @click="hedgePolicy = { ...hedgePolicy, enabled: !hedgePolicy.enabled }"
          >
            <span class="pillLabel">Delta hedge</span>
            <span class="hedgeState">{{ hedgePolicy.enabled ? "On" : "Off" }}</span>
            <span class="historyLoadingDots" :class="{ 'is-loading': ui.loading }" aria-hidden="true">
              <span></span><span></span><span></span>
            </span>
          </button>
          <span class="historyLoadingStatus" role="status">
            {{ ui.loading ? (hedgePolicy.enabled && !hedgeReady ? "Loading hedge history" : "Loading mark history") : "" }}
          </span>
          <SettingsSidePanel target="#combo-settings-dock" title="Hedge settings">
            <template #header-actions>
              <DeltaHedgeToggle :model-value="hedgePolicy.enabled" @update:model-value="hedgePolicy = { ...hedgePolicy, enabled: $event }" />
            </template>
            <DeltaHedgeControls v-model="hedgePolicy" :asset="underlying.slice(0, 3)" :observation-seconds="HEDGE_OBSERVATION_SECONDS" :show-toggle="false">
              <section v-if="hedgePolicy.enabled && hedgeSummary" class="hedge-run-summary" aria-label="Selected trade hedge results">
                <dl class="hedge-pnl-breakdown">
                  <div><dt>Option P&amp;L</dt><dd>{{ pnlMoney(hedgeSummary.optionPnl) }}</dd></div>
                  <div><dt>Hedge P&amp;L · after execution costs</dt><dd>{{ pnlMoney(hedgeSummary.hedgePnl) }}</dd></div>
                  <div class="hedge-pnl-total"><dt>Total P&amp;L</dt><dd>{{ pnlMoney(hedgeSummary.totalPnl) }}</dd></div>
                </dl>
                <p>{{ hedgeSummary.triggers.period }} hedges triggered by period · {{ hedgeSummary.triggers.tolerance }} by tolerance.</p>
                <p>Modeled execution costs: {{ costMoney(hedgeSummary.executionCosts) }}.</p>
              </section>
              <template #explanation>
                <div v-if="hedgePolicy.enabled && hedgeSummary" class="hedge-run-explanation">
                  <p>Hedge trading P&amp;L before costs: {{ pnlMoney(hedgeSummary.grossHedgePnl) }}.
                    Modeled execution costs: {{ costMoney(hedgeSummary.executionCosts) }}. Exchange trading fees are not separately itemized.</p>
                  <p>Entry: {{ hedgeSummary.triggers.entry }} · Exit: {{ hedgeSummary.triggers.exit }}<template v-if="hedgeSummary.triggers.other"> · Other: {{ hedgeSummary.triggers.other }}</template> · {{ hedgeSummary.fills }} fills in total.</p>
                  <p>For the selected trade window. Total P&amp;L = option P&amp;L + hedge P&amp;L after execution costs.
                    Option P&amp;L is mark-to-mark; option execution costs, funding and basis are excluded.
                    Chart {{ activeResolutionLabel }}; hedging stays on the one-minute replay.</p>
                </div>
              </template>
              <p v-if="hedgePolicy.enabled && hedgeHistoryGaps" class="hedge-run-summary" role="status">
                {{ hedgeHistoryGaps }} gaps or missing risk observations. The threshold timer restarts after each gap; missing prices or risk are not interpolated.
              </p>
            </DeltaHedgeControls>
          </SettingsSidePanel>
        </div>
      </div>
      <div class="headerActions">
        <ScreenshotActions
          toolbar
          :disabled="ui.loading || !comboSeries.length || !chartRef"
          :save="handleSavePng"
          :copy="handleCopyImage"
        />
        <a v-if="thalexUrl" :href="thalexUrl" class="tradeThalexButton" target="_blank" rel="noopener">
          Trade on Thalex
        </a>
      </div>
    </header>
    <p v-if="hedgeError" class="error" role="alert">{{ hedgeError }}</p>
    <p v-if="!ui.loading && ui.error" class="error" role="alert">{{ ui.error }}</p>

    <IndexMarkComboChart
      ref="chartRef"
      :index-data="indexSeries"
      :observation-data="sourceIndexSeries"
      :time-range-ts="chartRangeTs"
      :combo-data="comboSeries"
      :hedge-trades="hedgeTrades"
      :delta-hedge-enabled="hedgeReady"
      :option-instrument-name="activeIndexName"
      :subtitle="chartSubtitle"
      :loading="ui.loading"
      v-model:lower-mode="chartLowerMode"
      :show-higher-order-greeks="ui.showHigherOrderGreeks"
      :greek-evolution-data="greekEvolutionData"
      @update:time-anchor-ts="chartAnchorTs = $event"
      @update:time-range-ts="chartRangeTs = $event"
    >
      <template #index-controls>
        <div class="indexControls" role="group" aria-label="Index chart controls">
          <div ref="historySettings" class="settingsWrap" @keydown.esc.stop="dismissHistorySettings">
            <button
              class="toolbarTrigger"
              type="button"
              :aria-expanded="historySettingsOpen"
              :aria-controls="historySettingsOpen ? 'combo-history-settings' : undefined"
              @click="historySettingsOpen = !historySettingsOpen"
            >
              <span class="pillLabel">History</span>
              <span>{{ historyLabel }}</span>
            </button>
            <div v-if="historySettingsOpen" id="combo-history-settings" class="toolbarChoices settingsDropdown">
              <div class="inst-choices historyPresets" role="group" aria-label="History presets">
                <button
                  v-for="preset in HISTORY_PRESETS"
                  :key="preset.label"
                  type="button"
                  class="inst-choice"
                  :class="{ active: maxPointsPerFetch === preset.points }"
                  :aria-pressed="maxPointsPerFetch === preset.points"
                  @click="selectHistoryPoints(preset.points)"
                >{{ preset.label }}</button>
              </div>
              <label class="settingsHint" for="combo-history-window">
                <span>Custom window</span>
                <output for="combo-history-window">{{ Number(historyDays.toFixed(1)) }} days</output>
              </label>
              <input
                id="combo-history-window"
                :value="maxPointsPerFetch"
                class="settingsSlider"
                type="range"
                :min="MIN_POINTS_PER_FETCH"
                :max="MAX_POINTS_PER_FETCH"
                :aria-valuetext="`${Number(historyDays.toFixed(1))} days`"
                @input="selectHistoryPoints(Number($event.target.value))"
              />
            </div>
          </div>
          <StyledSelectMenu
            id="combo-resolution"
            v-model="ui.resolutionKey"
            label="Resolution"
            :options="resolutionOptions"
            toolbar
          />
        </div>
      </template>
      <template #lower-controls>
        <button
          v-if="chartLowerMode === 'greeks'"
          class="toolbarTrigger higherGreeks"
          type="button"
          aria-label="Show higher-order Greeks"
          :aria-pressed="ui.showHigherOrderGreeks"
          @click="ui.showHigherOrderGreeks = !ui.showHigherOrderGreeks"
        >Higher order</button>
      </template>
    </IndexMarkComboChart>
  </div>
  <div id="combo-settings-dock" class="settings-dock"></div>
  </div>
</template>

<style scoped src="../../../lib/components/toolbar.css"></style>

<style scoped>
.combo-workspace { --settings-panel-width: 50vw; }
.hedge-run-summary { color: #aaa; font-size: 11px; line-height: 1.6; margin-top: 20px; }
.hedge-run-explanation { color: #aaa; font-size: 11px; line-height: 1.6; }
.hedge-run-summary p, .hedge-run-explanation p { margin: 10px 0 0; }
.hedge-pnl-breakdown { margin: 0; color: #ddd; }
.hedge-pnl-breakdown > div { display: flex; justify-content: space-between; gap: 16px; padding: 5px 0; }
.hedge-pnl-breakdown dd { margin: 0; white-space: nowrap; font-variant-numeric: tabular-nums; }
.hedge-pnl-total { border-top: 1px solid #353539; margin-top: 4px; color: #fff; }
.appRoot {
  container: combo-workspace / inline-size;
  max-width: 1320px;
  min-height: 100vh;
  margin: 0 auto;
  padding: 8px 32px 32px;
  color: #e8e8ea;
}

.comboHeader {
  display: grid;
  grid-template-areas: "controls position actions";
  grid-template-columns: minmax(315px, 1fr) minmax(0, 1.4fr) minmax(315px, 1fr);
  align-items: center;
  min-height: 46px;
  position: relative;
  z-index: 30;
  gap: 3px 12px;
  margin-bottom: 14px;
  border-bottom: 1px solid #ffffff0f;
  font: 13px "Helvetica Neue", Helvetica, Arial, sans-serif;
}

.comboPosition { grid-area: position; }
.comboPosition :deep(summary > span) { font-size: 14px; }

.primaryControls, .chartControls, .headerActions {
  display: flex;
  align-items: center;
  gap: 10px;
}

.primaryControls { grid-area: controls; justify-self: start; }
.headerActions { grid-area: actions; justify-self: end; gap: 8px; }

.chartControls .pillLabel, .indexControls .pillLabel { color: #898e97; }
.chartControls :deep(.toolbarTrigger), .higherGreeks { padding-inline: 3px; }
.chartControls :deep(.settings-panel-trigger) { font-size: 13px; padding-inline: 3px; }
.settingsWrap { position: relative; }
.indexControls {
  display: flex;
  align-items: center;
  gap: 12px;
  font: 12px "Helvetica Neue", Helvetica, Arial, sans-serif;
}

.indexControls :deep(.toolbarTrigger) { padding: 5px 3px; }

.higherGreeks { color: #898e97; }
.higherGreeks:hover, .higherGreeks[aria-pressed="true"] { color: #f1f2f5; }

.settingsDropdown {
  position: absolute;
  top: calc(100% + 6px);
  inset-inline-start: 0;
  z-index: 20;
  width: 240px;
  padding: 14px;
  color: #a4a8af;
  font-size: 12px;
}

.historyPresets {
  display: flex;
  justify-content: space-between;
  gap: 6px;
  margin-bottom: 12px;
}

.historyPresets button { cursor: pointer; }

.higherGreeks {
  font: 12px "Helvetica Neue", Helvetica, Arial, sans-serif;
}

.tradeThalexButton {
  box-sizing: border-box;
  min-height: 32px;
  padding: 0 12px;
  border: 1px solid #ffffff1a;
  border-radius: 7px;
  background: transparent;
  color: #f0f1f4;
  font-size: 11px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 1;
  text-decoration: none;
  white-space: nowrap;
}

.settingsHint {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 7px;
}

.settingsHint output {
  color: #eee;
  font-variant-numeric: tabular-nums;
}

.settingsSlider {
  -webkit-appearance: none;
  appearance: none;
  width: 100%;
  height: 24px;
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
}

.settingsSlider:focus-visible {
  outline: 1px solid #999;
  outline-offset: 2px;
}

.settingsSlider::-webkit-slider-runnable-track {
  height: 4px;
  background: #4b4b50;
  border-radius: 4px;
}

.settingsSlider::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 14px;
  height: 14px;
  margin-top: -5px;
  border-radius: 50%;
  border: none;
  background: #ddd;
}

.settingsSlider::-moz-range-track {
  height: 4px;
  background: #4b4b50;
  border-radius: 4px;
}

.settingsSlider::-moz-range-thumb {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  border: none;
  background: #ddd;
}

.hedgeControls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
  margin: 0;
  padding: 20px 12px;
}

.deltaHedgeButton {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  height: 28px;
  padding: 0;
  margin: 0;
  line-height: 1;
  border-radius: 999px;
  border: none;
  background: transparent;
  color: rgba(226, 232, 240, 0.7);
  font-size: 10px;
  cursor: pointer;
  box-shadow: none;
}

.deltaHedgeButton:hover {
  color: #fff;
}

.deltaHedgeButtonActive {
  color: #8ad5a1;
}

.hedgeFrequencyControl {
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  height: 28px;
  margin: 0;
  line-height: 1;
  gap: 6px;
  min-width: 150px;
  color: rgba(226, 232, 240, 0.72);
  font-size: 10px;
  font-weight: 600;
}

.hedgeFrequencyControlDisabled {
  opacity: 0.45;
}

.hedgeFrequencyLabel,
.hedgeFrequencyValue {
  flex: 0 0 auto;
  font-variant-numeric: tabular-nums;
}

.hedgeFrequencyValue {
  min-width: 20px;
  color: #8ad5a1;
}

.hedgeFrequencySlider {
  -webkit-appearance: none;
  appearance: none;
  flex: 1 1 auto;
  min-width: 64px;
  height: 14px;
  display: block;
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
}

.hedgeFrequencySlider:disabled {
  cursor: default;
}

.hedgeFrequencySlider:focus {
  outline: none;
}

.hedgeFrequencySlider::-webkit-slider-runnable-track {
  height: 2px;
  background: rgba(245, 245, 245, 0.42);
  border-radius: 999px;
}

.hedgeFrequencySlider::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 8px;
  height: 8px;
  margin-top: -3px;
  border-radius: 50%;
  border: none;
  background: #f5f5f7;
}

.hedgeFrequencySlider::-moz-range-track {
  height: 2px;
  background: rgba(245, 245, 245, 0.42);
  border-radius: 999px;
}

.hedgeFrequencySlider::-moz-range-thumb {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  border: none;
  background: #f5f5f7;
}



.hedgeState { min-width: 19px; }

.historyLoadingDots {
  display: inline-flex;
  flex: none;
  gap: 2px;
  color: #a4a8af;
  visibility: hidden;
}

.historyLoadingDots.is-loading { visibility: visible; }

.historyLoadingDots span {
  width: 3px;
  height: 3px;
  border-radius: 50%;
  background: currentColor;
  opacity: 0.65;
}

.historyLoadingDots.is-loading span { animation: history-loading-pulse 1.2s ease-in-out infinite; }
.historyLoadingDots span:nth-child(2) { animation-delay: 150ms; }
.historyLoadingDots span:nth-child(3) { animation-delay: 300ms; }

@keyframes history-loading-pulse {
  0%, 60%, 100% { opacity: 0.3; }
  30% { opacity: 1; }
}

@media (prefers-reduced-motion: reduce) {
  .historyLoadingDots.is-loading span { animation: none; }
}

.historyLoadingStatus {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

.error {
  color: #ff8282;
}

@media (max-width: 900px) {
  .appRoot { padding: 6px 14px 20px; }
}

@container combo-workspace (max-width: 900px) {
  .comboHeader { grid-template-columns: auto minmax(0, 1fr) auto; }
}

@container combo-workspace (max-width: 680px) {
  .comboHeader {
    grid-template-areas:
      "position position"
      "controls actions";
    grid-template-columns: minmax(0, 1fr) auto;
    padding-bottom: 4px;
  }

  .chartControls { gap: clamp(2px, 1cqi, 8px); }
  .chartControls :deep(.toolbarTrigger),
  .chartControls :deep(.settings-panel-trigger) { font-size: 12px; }
  .chartControls :deep(.toolbarTrigger) { gap: 5px; }
  .higherGreeks { font-size: 11px; }
}

@container combo-workspace (max-width: 475px) {
  .comboHeader {
    grid-template-areas:
      "position position"
      "assets actions"
      "hedge hedge";
  }

  .primaryControls { display: contents; }
  .primaryControls > .toolbar-asset-switch { grid-area: assets; justify-self: start; }
  .chartControls { grid-area: hedge; }
}
</style>
