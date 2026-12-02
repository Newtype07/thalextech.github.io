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
import BreakEvenChart from "./components/BreakEvenChart.vue";
import HistoryPeriodPicker from "./components/HistoryPeriodPicker.vue";
import CopyChartButton from "../../../lib/components/CopyChartButton.vue";
import StyledSelectMenu from "../../../lib/components/StyledSelectMenu.vue";
import {
  calcGreeks,
  fetchIndexHistory as fetchIndexHistoryRaw,
  fetchInstruments as fetchInstrumentsRaw,
  fetchMarkHistory,
} from "../../../lib/thalex.js";

import { createHistoryRequester } from "./lib/historyRequests.js";
import { fetchIndexHistoryInChunks } from "./lib/indexHistory.js";
import { aggregateIndexRows, indexSamplingForPeriod } from "./lib/indexSampling.js";
import { findSameStrikeInstrument } from "./lib/trackSelection.js";
import { findForwardProxy, buildParityForwardHistory } from "./lib/forwardParity.js";

const requestHistory = createHistoryRequester();
const fetchIndexHistory = (params) => {
  const requestId = loadRequestId;
  return fetchIndexHistoryInChunks(params, chunk => requestHistory(
    () => fetchIndexHistoryRaw({ ...chunk, requestOptions: { maxRetries: 0, timeoutMs: 45000 } }),
    { isCanceled: () => requestId !== loadRequestId, cacheKey: JSON.stringify(["index", chunk]) },
  ));
};
const fetchInstruments = () => requestHistory(() => fetchInstrumentsRaw());

const RESOLUTION_CONFIG = {
  900: { label: "15m", resolution: "15m", interval_seconds: 15 * 60 },
  3600: { label: "1h", resolution: "1h", interval_seconds: 60 * 60 },
  86400: { label: "1d", resolution: "1d", interval_seconds: 24 * 60 * 60 },
};
const DEFAULT_LOOKBACK_POINT_LIMIT = 360;
const MIN_PRICE_LOOKBACK_DAYS = 2;
const MIN_LOOKBACK_POINT_LIMIT = 120;
const MAX_LOOKBACK_POINT_LIMIT = 1440;
const MAX_HOURLY_LOOKBACK_POINT_LIMIT = 10000;
const SECONDS_PER_DAY = 24 * 60 * 60;
const MARK_HISTORY_REQUEST_POINT_LIMIT = 360;
const MAX_ABS_DELTA = 0.55;

const UNDERLYING_OPTIONS = [
  { value: "BTCUSD", label: "BTC" },
  { value: "ETHUSD", label: "ETH" },
];

const STRIKE_RANGE_OPTIONS = [
  { value: 0, label: "All" },
  ...[10, 30, 50].map(percent => ({
    value: percent,
    label: `±${percent}%`,
    menuLabel: `±${percent}% of spot`,
  })),
];

const ui = reactive({
  resolutionKey: "3600",
  indexResolution: "auto",
  optionMaturity: "",
  instrumentMaxPoints: DEFAULT_LOOKBACK_POINT_LIMIT,
  priceLookbackSeconds: null,
  loading: false,
  error: "",
});

const nowTs = ref(Math.floor(Date.now() / 1000));
const selectedMaturityTs = computed(() => Number(ui.optionMaturity));
const secondsToExpiry = computed(() => selectedMaturityTs.value - nowTs.value);
const defaultPriceResolution = computed(() =>
  secondsToExpiry.value > 0 && secondsToExpiry.value < 7 * SECONDS_PER_DAY ? "3600" : "86400",
);
const automaticPriceLookback = computed(() => {
  const daysToExpiry = secondsToExpiry.value / SECONDS_PER_DAY;
  if (daysToExpiry <= 2) return 7 * SECONDS_PER_DAY;
  if (daysToExpiry <= 14) return 30 * SECONDS_PER_DAY;
  if (daysToExpiry <= 60) return 90 * SECONDS_PER_DAY;
  return 180 * SECONDS_PER_DAY;
});
const underlying = ref("BTCUSD");
const selectedInstrument = ref(null);
const detailView = ref("break-even");
const overviewMetric = ref("break-even");
const strikeRangePercent = ref(0);
const overviewPriceActive = computed(() => !selectedInstrument.value);
const lastIntradayResolution = ref(ui.resolutionKey);
const priceViewActive = computed(() =>
  overviewPriceActive.value || (!!selectedInstrument.value && detailView.value === "break-even"),
);
const availableResolutionKeys = computed(() =>
  Object.keys(RESOLUTION_CONFIG).filter(key => key !== "86400" || priceViewActive.value),
);
watch(() => ui.resolutionKey, key => {
  if (key !== "86400") lastIntradayResolution.value = key;
}, { flush: "sync" });
watch([priceViewActive, overviewPriceActive, () => ui.optionMaturity, defaultPriceResolution], ([active]) => {
  if (active) {
    ui.resolutionKey = defaultPriceResolution.value;
  } else if (ui.resolutionKey === "86400") {
    ui.resolutionKey = lastIntradayResolution.value;
  }
}, { flush: "sync" });
const historyInterval = computed(() => RESOLUTION_CONFIG[ui.resolutionKey].interval_seconds);
const minLookbackPointLimit = computed(() => priceViewActive.value
  ? MIN_PRICE_LOOKBACK_DAYS * SECONDS_PER_DAY / historyInterval.value + 1
  : MIN_LOOKBACK_POINT_LIMIT,
);
const maxLookbackPointLimit = computed(() => ui.resolutionKey === "3600"
  ? MAX_HOURLY_LOOKBACK_POINT_LIMIT
  : MAX_LOOKBACK_POINT_LIMIT,
);
const historyPointLimit = computed({
  get: () => priceViewActive.value
    ? Math.round((ui.priceLookbackSeconds ?? automaticPriceLookback.value) / historyInterval.value) + 1
    : ui.instrumentMaxPoints,
  set: value => {
    if (priceViewActive.value) ui.priceLookbackSeconds = (value - 1) * historyInterval.value;
    else ui.instrumentMaxPoints = value;
  },
});
const allInstruments = ref([]);
const data = reactive({
  optionInstruments: [],
  index: [],
  markByInstrument: {},
});
const selectedOption = computed(() => data.optionInstruments.find(
  instrument => instrument.instrument_name === selectedInstrument.value,
));

const chartRef = ref(null);
const isInitializing = ref(true);
let loadRequestId = 0;
let nowTimer = null;

const maturityFormatter = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "2-digit",
  year: "2-digit",
  timeZone: "UTC",
});

const exportMaturityFormatter = new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
});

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

const maxPointsToFetch = computed(() => {
  const value = Math.floor(Number(historyPointLimit.value));
  if (!Number.isFinite(value)) return DEFAULT_LOOKBACK_POINT_LIMIT;
  return Math.max(
    minLookbackPointLimit.value,
    Math.min(maxLookbackPointLimit.value, value),
  );
});

const historySpan = computed(() => historyInterval.value * (maxPointsToFetch.value - 1));
const automaticIndexSampling = computed(() => indexSamplingForPeriod(historySpan.value));
const overviewIndexOptions = computed(() => [
  { value: "auto", label: `Auto · ${automaticIndexSampling.value.label}` },
  ...Object.values(RESOLUTION_CONFIG).filter(({ resolution }) =>
    indexSamplingForPeriod(historySpan.value, resolution).label === resolution)
    .map(({ resolution, label }) => ({ value: resolution, label })),
]);
const overviewIndexResolution = computed({
  get: () => overviewIndexOptions.value.some(option => option.value === ui.indexResolution)
    ? ui.indexResolution : "auto",
  set: value => { ui.indexResolution = value; },
});
const indexSampling = computed(() => {
  if (overviewPriceActive.value) {
    return indexSamplingForPeriod(historySpan.value, overviewIndexResolution.value);
  }
  return priceViewActive.value
    ? automaticIndexSampling.value
    : indexSamplingForPeriod(historySpan.value, RESOLUTION_CONFIG[ui.resolutionKey].resolution);
});
const barStart = (ts, interval) => Math.floor(ts / interval) * interval;
const historyEndTs = computed(() => barStart(nowTs.value, indexSampling.value.intervalSeconds));

const getLatestIndexPoint = (rows) => {
  if (!Array.isArray(rows) || !rows.length) return null;
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const row = rows[i];
    if (Number.isFinite(row?.ts) && Number.isFinite(row?.index_price_close)) {
      return row;
    }
  }
  return null;
};

const latestMarkValue = (row, fields) => {
  for (const field of fields) {
    const value = row?.[field];
    if (Number.isFinite(value)) return value;
  }
  return null;
};

const getLatestMarkSnapshot = (rows) => {
  if (!Array.isArray(rows) || !rows.length) return null;
  let latestIv = null;
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const row = rows[i];
    const iv = latestMarkValue(row, ["iv_close", "iv_open"]);
    if (Number.isFinite(iv)) {
      latestIv = iv;
      break;
    }
  }

  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const row = rows[i];
    const ts = Number(row?.ts);
    const mark = Number(row?.mark_price_close);
    if (!Number.isFinite(ts) || !Number.isFinite(mark)) continue;
    const iv = latestMarkValue(row, ["iv_close", "iv_open"]);
    return {
      ts,
      mark,
      iv: Number.isFinite(iv) ? iv : latestIv,
    };
  }
  return null;
};

const getIntrinsicAtSpot = (optionType, strike, spot) => {
  if (optionType === "put") return Math.max(strike - spot, 0);
  return Math.max(spot - strike, 0);
};

const evolveMarkWithTheta = ({
  mark,
  optionType,
  strike,
  spot,
  iv,
  fromTs,
  toTs,
  expiryTs,
}) => {
  if (
    !Number.isFinite(mark) ||
    !Number.isFinite(fromTs) ||
    !Number.isFinite(toTs) ||
    !Number.isFinite(expiryTs)
  ) {
    return null;
  }

  const intrinsic = getIntrinsicAtSpot(optionType, strike, spot);
  let currentMark = Math.max(mark, intrinsic);
  let ts = fromTs;

  while (ts < toTs) {
    const remaining = expiryTs - ts;
    if (remaining <= 0) {
      currentMark = intrinsic;
      break;
    }

    const dtSeconds = Math.min(toTs - ts, remaining);
    let decay = null;

    if (Number.isFinite(iv) && iv > 0) {
      const theta = calcGreeks(
        spot,
        strike,
        Math.max(remaining, 1),
        iv,
        optionType,
      )?.theta;
      if (Number.isFinite(theta)) {
        decay = theta * (dtSeconds / SECONDS_PER_DAY);
      }
    }

    if (!Number.isFinite(decay)) {
      decay = ((intrinsic - currentMark) * dtSeconds) / remaining;
    }

    currentMark += decay;
    if (!Number.isFinite(currentMark) || currentMark < intrinsic) {
      currentMark = intrinsic;
    }
    ts += dtSeconds;
  }

  return Math.max(currentMark, intrinsic);
};

const buildHistoricalBreakEvenPoints = ({
  markRows,
  optionType,
  strike,
  spot,
  maxTs,
}) => {
  return (markRows || [])
    .filter(
      (row) =>
        Number.isFinite(row?.ts) &&
        Number.isFinite(row?.mark_price_close) &&
        row.ts <= maxTs,
    )
    .sort((a, b) => a.ts - b.ts)
    .map((row) => {
      const mark = row.mark_price_close;
      const rowIv = latestMarkValue(row, ["iv_close", "iv_open"]);
      const breakEven = optionType === "put" ? strike - mark : strike + mark;
      const move = breakEven - spot;
      return {
        ts: row.ts,
        date: new Date(row.ts * 1000),
        mark,
        iv: Number.isFinite(rowIv) ? rowIv : null,
        breakEven,
        move,
        movePct: spot !== 0 ? move / spot : null,
      };
    });
};

const optionMaturities = computed(() => {
  const expirations = Array.from(
    new Set(
      data.optionInstruments
        .map((instrument) => instrument?.expiration_ts)
        .filter((ts) => Number.isFinite(ts) && ts > 0),
    ),
  ).sort((a, b) => a - b);

  return expirations.map((ts) => {
    const date = maturityFormatter.format(new Date(ts * 1000));
    return { value: String(ts), label: `${date} UTC`, menuLabel: date };
  });
});

const optionInstrumentsForMaturity = computed(() => {
  const maturityTs = selectedMaturityTs.value;
  const byStrikeAndType = new Map();

  for (const instrument of data.optionInstruments) {
    if (instrument?.expiration_ts !== maturityTs) continue;
    const strike = instrument?.strike;
    const optionType = instrument?.option_type_normalized;
    if (!Number.isFinite(strike)) continue;
    if (optionType !== "call" && optionType !== "put") continue;

    const key = `${optionType}:${strike}`;
    const existing = byStrikeAndType.get(key);
    if (!existing) {
      byStrikeAndType.set(key, instrument);
      continue;
    }

    const candidateCreated = Number(instrument?.create_time_s);
    const existingCreated = Number(existing?.create_time_s);
    if (
      Number.isFinite(candidateCreated) &&
      (!Number.isFinite(existingCreated) || candidateCreated < existingCreated)
    ) {
      byStrikeAndType.set(key, instrument);
    }
  }

  return Array.from(byStrikeAndType.values()).sort((a, b) => a.strike - b.strike);
});

const latestIndexPoint = computed(() => getLatestIndexPoint(data.index));
const latestSpot = computed(() => latestIndexPoint.value?.index_price_close ?? null);
const latestSpotTs = computed(() => latestIndexPoint.value?.ts ?? null);
const forwardProxy = computed(() => findForwardProxy(latestSpot.value, optionInstrumentsForMaturity.value));
const parityForwardHistory = computed(() => {
  const proxy = forwardProxy.value;
  if (!proxy) return [];
  return buildParityForwardHistory(
    proxy,
    data.markByInstrument[proxy.callInstrumentName],
    data.markByInstrument[proxy.putInstrumentName],
  ).filter(point => point.ts <= selectedMaturityTs.value);
});
const forwardSnapshot = computed(() => parityForwardHistory.value.at(-1) ?? null);
const chartIndexData = computed(() =>
  data.index
    .filter(
      (row) =>
        Number.isFinite(row?.ts) && Number.isFinite(row?.index_price_close),
    )
    .sort((a, b) => a.ts - b.ts)
    .map((row) => ({
      ts: row.ts,
      date: new Date(row.ts * 1000),
      value: row.index_price_close,
      low: row.index_price_low,
      high: row.index_price_high,
    })),
);
const chartIndexProjectedData = computed(() => {
  const actual = chartIndexData.value;
  const expiryTs = selectedMaturityTs.value;
  if (!actual.length || !Number.isFinite(expiryTs)) return [];
  const last = actual[actual.length - 1];
  const expiryDate = new Date(expiryTs * 1000);
  if (!(expiryDate > last.date)) return [];
  return [
    { ts: last.ts, date: last.date, value: last.value },
    { ts: expiryTs, date: expiryDate, value: last.value },
  ];
});

const breakEvenTracks = computed(() => {
  const expiryTs = selectedMaturityTs.value;
  const spot = latestSpot.value;
  const spotTs = latestSpotTs.value;
  if (
    !Number.isFinite(expiryTs) ||
    !Number.isFinite(spot) ||
    !Number.isFinite(spotTs)
  ) {
    return [];
  }

  const tracks = [];

  for (const instrument of optionInstrumentsForMaturity.value) {
    const optionType = instrument.option_type_normalized;
    const strike = instrument.strike;
    const instrumentName = instrument.instrument_name;
    const markRows = data.markByInstrument[instrumentName] || [];
    const snapshot = getLatestMarkSnapshot(markRows);
    if (!snapshot) continue;

    const anchorTs = Math.max(spotTs, snapshot.ts);
    if (!Number.isFinite(anchorTs) || anchorTs > expiryTs) continue;
    const tteSeconds = Math.max(expiryTs - anchorTs, 1);
    const delta = calcGreeks(
      spot,
      strike,
      tteSeconds,
      snapshot.iv,
      optionType,
    )?.delta;
    const isSelected = instrumentName === selectedInstrument.value;
    if (!isSelected && (!Number.isFinite(delta) || Math.abs(delta) >= MAX_ABS_DELTA)) continue;
    const isOutOfMoney =
      optionType === "call" ? strike >= spot : strike <= spot;
    if (!isSelected && !isOutOfMoney) continue;

    // Price context displays the latest observed premium, without forecasting
    // its decay or loading an option's entire history.
    if (overviewPriceActive.value) {
      tracks.push({
        instrumentName,
        optionType,
        strike,
        referenceIv: snapshot.iv,
        currentBreakEven: optionType === "put" ? strike - snapshot.mark : strike + snapshot.mark,
        points: [],
      });
      continue;
    }

    let markAtAnchor = snapshot.mark;
    if (snapshot.ts < anchorTs) {
      markAtAnchor = evolveMarkWithTheta({
        mark: snapshot.mark,
        optionType,
        strike,
        spot,
        iv: snapshot.iv,
        fromTs: snapshot.ts,
        toTs: anchorTs,
        expiryTs,
      });
    }
    if (!Number.isFinite(markAtAnchor)) continue;

    const points = buildHistoricalBreakEvenPoints({
      markRows,
      optionType,
      strike,
      spot,
      maxTs: anchorTs,
    });

    tracks.push({
      instrumentName,
      optionType,
      strike,
      referenceIv: snapshot.iv,
      currentBreakEven: optionType === "put" ? strike - markAtAnchor : strike + markAtAnchor,
      points,
    });
  }

  return tracks.sort((a, b) => {
    if (a.strike !== b.strike) return a.strike - b.strike;
    if (a.optionType === b.optionType) return 0;
    return a.optionType === "call" ? -1 : 1;
  });
});

const visibleTracks = computed(() => {
  const tracks = breakEvenTracks.value;
  const spot = latestSpot.value;
  if (!overviewPriceActive.value || !strikeRangePercent.value || !Number.isFinite(spot)) return tracks;

  const maxDistance = spot * strikeRangePercent.value / 100;
  return tracks.filter(track => Math.abs(track.strike - spot) <= maxDistance);
});

const maturitySnapshots = computed(() => {
  const snapshots = [];
  for (const instrument of optionInstrumentsForMaturity.value) {
    const snapshot = getLatestMarkSnapshot(data.markByInstrument[instrument.instrument_name]);
    if (!snapshot || !Number.isFinite(snapshot.mark)) continue;
    snapshots.push({
      instrumentName: instrument.instrument_name,
      optionType: instrument.option_type_normalized,
      strike: instrument.strike,
      mark: snapshot.mark,
      iv: Number.isFinite(snapshot.iv) ? snapshot.iv : null,
    });
  }
  return snapshots;
});

const chartExportDisabled = computed(() => ui.loading || !!ui.error || (
  selectedInstrument.value
    ? !breakEvenTracks.value.some(track => track.instrumentName === selectedInstrument.value)
    : !breakEvenTracks.value.length
));

async function fetchMarkHistoriesByInstrument({
  instruments,
  resolution,
  intervalSeconds,
  from,
  to,
  requestId,
  onInstrumentRows = null,
}) {
  const queue = (instruments || []).filter(
    (instrument) => typeof instrument?.instrument_name === "string",
  );

  if (!queue.length) {
    return { rowsByInstrument: {} };
  }

  const rowsByInstrument = {};
  let cursor = 0;
  const chunkSpanSeconds =
    Math.max(1, MARK_HISTORY_REQUEST_POINT_LIMIT - 1) *
    Math.max(1, Math.floor(Number(intervalSeconds) || 1));

  const buildChunkRanges = () => {
    const ranges = [];
    let chunkFrom = from;
    while (chunkFrom <= to) {
      const chunkTo = Math.min(to, chunkFrom + chunkSpanSeconds);
      ranges.push([chunkFrom, chunkTo]);
      if (chunkTo >= to) break;
      chunkFrom = chunkTo + Math.max(1, Math.floor(Number(intervalSeconds) || 1));
    }
    return ranges;
  };

  const fetchInstrumentRows = async (instrumentName) => {
    const ranges = buildChunkRanges();
    const mergedRows = [];

    for (const [chunkFrom, chunkTo] of ranges) {
      const fetchedRows = await requestHistory(
        () => fetchMarkHistory({
          instrument_name: instrumentName,
          resolution,
          from: chunkFrom,
          to: chunkTo,
          count: Math.min(MARK_HISTORY_REQUEST_POINT_LIMIT,
            Math.floor((chunkTo - chunkFrom) / intervalSeconds) + 1),
          requestOptions: { timeoutMs: 45000, maxRetries: 0 },
        }),
        {
          isCanceled: () => requestId !== loadRequestId,
          cacheKey: JSON.stringify(["mark", instrumentName, resolution, chunkFrom, chunkTo]),
        },
      );

      if (requestId !== loadRequestId) return [];

      if (Array.isArray(fetchedRows) && fetchedRows.length) {
        mergedRows.push(...fetchedRows);
      }
    }

    return mergedRows
      .filter((row) => Number.isFinite(row?.ts))
      .sort((a, b) => a.ts - b.ts)
      .filter((row, index, rows) => {
        if (index === 0) return true;
        return row.ts !== rows[index - 1].ts;
      });
  };

  const worker = async () => {
    while (cursor < queue.length) {
      if (requestId !== loadRequestId) return;
      const currentIndex = cursor;
      cursor += 1;
      const instrument = queue[currentIndex];
      const instrumentName = instrument.instrument_name;

      let rows = [];
      try {
        const fetchedRows = await fetchInstrumentRows(instrumentName);
        rows = Array.isArray(fetchedRows) ? fetchedRows : [];
        if (requestId !== loadRequestId) return;
      } catch (error) {
        if (requestId !== loadRequestId) return;
        throw new Error(`Incomplete data: failed to load ${instrumentName}: ${error.message}`, { cause: error });
      }

      rowsByInstrument[instrumentName] = rows;
      onInstrumentRows?.(rows, {
        instrumentName,
        index: currentIndex,
        total: queue.length,
      });
    }
  };

  await worker();
  return { rowsByInstrument };
}

async function load() {
  const maturityTs = selectedMaturityTs.value;
  if (!Number.isFinite(maturityTs)) return;

  const requestId = ++loadRequestId;
  ui.loading = true;
  ui.error = "";

  const instrumentName = selectedInstrument.value;
  const maturityInstruments = instrumentName
    ? optionInstrumentsForMaturity.value.filter(instrument => instrument.instrument_name === instrumentName)
    : optionInstrumentsForMaturity.value;
  if (instrumentName && !maturityInstruments.length) {
    ui.error = "The selected strike and option type are unavailable for this maturity. Choose another maturity or return to price context.";
    ui.loading = false;
    return;
  }
  const now = Math.floor(Date.now() / 1000);
  const span = historySpan.value;
  const sampling = indexSampling.value;
  const indexTo = barStart(now, sampling.intervalSeconds);
  const markConfig = RESOLUTION_CONFIG[overviewPriceActive.value ? lastIntradayResolution.value : ui.resolutionKey];
  const markTo = barStart(now, markConfig.interval_seconds);
  const markFrom = overviewPriceActive.value
    ? markTo - 23 * markConfig.interval_seconds
    : markTo - span;
  try {
    const indexRows = await fetchIndexHistory({
      index_name: underlying.value,
      resolution: sampling.resolution,
      from: indexTo - span,
      to: indexTo,
      count: Math.floor(span / sampling.intervalSeconds) + 1,
    });

    if (requestId !== loadRequestId) return;
    data.index = sampling.bucketSeconds === sampling.intervalSeconds
      ? indexRows
      : aggregateIndexRows(indexRows, sampling.bucketSeconds);
    if (!instrumentName) data.markByInstrument = {};

    // Detail views still need both proxy legs, even when the selected option
    // has a different strike. Their histories also supply historical forwards.
    const proxy = forwardProxy.value;
    const historyInstruments = instrumentName
      ? optionInstrumentsForMaturity.value.filter(instrument =>
        instrument.instrument_name === instrumentName ||
        instrument.instrument_name === proxy?.callInstrumentName ||
        instrument.instrument_name === proxy?.putInstrumentName)
      : maturityInstruments;
    const { rowsByInstrument } =
      await fetchMarkHistoriesByInstrument({
        instruments: historyInstruments,
        resolution: markConfig.resolution,
        intervalSeconds: markConfig.interval_seconds,
        from: markFrom,
        to: markTo,
        requestId,
        onInstrumentRows: (rows, { instrumentName }) => {
          if (requestId !== loadRequestId) return;
          data.markByInstrument[instrumentName] = rows;
        },
      });

    if (requestId !== loadRequestId) return;

    data.markByInstrument = instrumentName
      ? { ...data.markByInstrument, ...rowsByInstrument }
      : rowsByInstrument || {};

  } catch (error) {
    if (requestId !== loadRequestId) return;
    ui.error = error instanceof Error ? error.message : String(error);
  } finally {
    if (requestId === loadRequestId) {
      ui.loading = false;
    }
  }
}

function renderChartPng(callbacks = {}) {
  if (!chartRef.value) {
    callbacks.onError?.(new Error("No chart is available to export."));
    return;
  }
  const expiryTs = selectedMaturityTs.value;
  const datePart = Number.isFinite(expiryTs)
    ? new Date(expiryTs * 1000).toISOString().slice(0, 10)
    : "expiry";
  const view = overviewPriceActive.value
    ? (overviewMetric.value === "awp" ? "Average win prices" : "Break-evens")
    : (detailView.value === "probability" ? "Probability" : "Break-even");
  const maturity = exportMaturityFormatter.format(new Date(expiryTs * 1000));
  const title = `${underlying.value.slice(0, -3)} · ${maturity} · ${view}`;
  chartRef.value.exportPng({
    ...callbacks,
    title,
    filename: `break-even-${underlying.value}-${datePart}-${ui.resolutionKey}.png`,
  });
}

const rebuildOptionInstruments = () => {
  data.optionInstruments = (allInstruments.value || [])
    .filter((instrument) => instrument?.type === "option")
    .filter((instrument) => instrument?.underlying === underlying.value)
    .map(normalizeOptionInstrument)
    .sort(
      (a, b) =>
        (a.expiration_ts || 0) - (b.expiration_ts || 0) ||
        (a.strike || 0) - (b.strike || 0),
    );
};

const pickDefaultMaturity = () => {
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
  return Number.isFinite(closestExpiry) ? String(closestExpiry) : "";
};

const switchUnderlying = async (next) => {
  if (next === underlying.value) return;
  if (!UNDERLYING_OPTIONS.some((opt) => opt.value === next)) return;
  loadRequestId += 1;
  underlying.value = next;
  data.index = [];
  data.markByInstrument = {};
  ui.optionMaturity = "";
  isInitializing.value = true;
  try {
    rebuildOptionInstruments();
    ui.optionMaturity = pickDefaultMaturity();
  } catch (error) {
    ui.error = `Unable to load complete data: ${error.message}`;
  } finally {
    await nextTick();
    isInitializing.value = false;
    if (ui.optionMaturity) {
      await load();
    }
  }
};

onMounted(async () => {
  nowTs.value = Math.floor(Date.now() / 1000);
  nowTimer = window.setInterval(() => {
    nowTs.value = Math.floor(Date.now() / 1000);
  }, 30_000);

  try {
    allInstruments.value = await fetchInstruments() || [];
    rebuildOptionInstruments();
    ui.optionMaturity = pickDefaultMaturity();
  } catch (error) {
    ui.error = `Unable to load complete data: ${error.message}`;
  } finally {
    await nextTick();
    isInitializing.value = false;
    if (ui.optionMaturity) {
      await load();
    }
  }
});

onUnmounted(() => {
  loadRequestId += 1;
  if (nowTimer) {
    window.clearInterval(nowTimer);
    nowTimer = null;
  }
});

watch(
  optionMaturities,
  (maturities) => {
    if (!maturities.length) {
      ui.optionMaturity = "";
      return;
    }

    const maturityValues = maturities.map((maturity) => maturity.value);
    if (maturityValues.includes(ui.optionMaturity)) return;

    const oldest = getOldestOptionInstrument(data.optionInstruments);
    ui.optionMaturity =
      oldest && Number.isFinite(oldest.expiration_ts)
        ? String(oldest.expiration_ts)
        : maturities[0].value;
  },
  { immediate: true },
);

watch(
  underlying,
  () => { selectedInstrument.value = null; },
  { flush: "sync" },
);

watch(() => ui.optionMaturity, () => {
  if (!selectedInstrument.value) return;
  const matchingInstrument = findSameStrikeInstrument(selectedOption.value, optionInstrumentsForMaturity.value);
  // Keep the selection intent if this expiry has no matching strike, so a
  // subsequent maturity change can find it without returning to the overview.
  if (matchingInstrument) selectedInstrument.value = matchingInstrument.instrument_name;
}, { flush: "sync" });

watch(selectedInstrument, (instrumentName, previous) => {
  if (instrumentName && !previous) detailView.value = "break-even";
}, { flush: "sync" });

watch(
  () => [ui.resolutionKey, ui.optionMaturity, maxPointsToFetch.value, selectedInstrument.value,
    indexSampling.value.label],
  async () => {
    if (isInitializing.value) return;
    if (!ui.optionMaturity) return;
    await load();
  },
  { immediate: false },
);
</script>

<template>
  <div class="app">
    <header class="topBar">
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
          :options="optionMaturities"
        />
        <StyledSelectMenu
          v-if="overviewPriceActive"
          id="index-resolution"
          v-model="overviewIndexResolution"
          toolbar
          label="Index"
          :options="overviewIndexOptions"
        />
        <StyledSelectMenu
          v-else
          id="resolution"
          v-model="ui.resolutionKey"
          toolbar
          label="Option resolution"
          :options="availableResolutionKeys.map(value => ({ value, label: RESOLUTION_CONFIG[value].label }))"
        />

        <div v-if="overviewPriceActive" class="toolbarGroup" role="group" aria-label="Price levels">
          <button type="button" class="segment" :aria-pressed="overviewMetric === 'break-even'" @click="overviewMetric = 'break-even'">Break-even</button>
          <button type="button" class="segment" :aria-pressed="overviewMetric === 'awp'" @click="overviewMetric = 'awp'">Average win prices</button>
        </div>
        <div v-else class="toolbarGroup" role="group" aria-label="Instrument chart view">
          <button type="button" class="segment" :aria-pressed="detailView === 'break-even'" @click="detailView = 'break-even'">Break-even</button>
          <button type="button" class="segment" :aria-pressed="detailView === 'probability'" @click="detailView = 'probability'">Probability</button>
        </div>

        <StyledSelectMenu
          v-if="overviewPriceActive"
          id="strike-range"
          v-model="strikeRangePercent"
          toolbar
          label="Strikes"
          :options="STRIKE_RANGE_OPTIONS"
        />

        <div id="short-leg-toolbar" />
        <button v-if="selectedInstrument" class="segment" type="button" @click="selectedInstrument = null">Back to overview</button>

        <div class="toolbarActions">
          <HistoryPeriodPicker
            :model-value="maxPointsToFetch"
            :automatic="priceViewActive ? ui.priceLookbackSeconds === null : null"
            :min-points="minLookbackPointLimit"
            :max-points="maxLookbackPointLimit"
            :interval-seconds="historyInterval"
            :end-ts="historyEndTs"
            @update:model-value="historyPointLimit = $event"
            @use-auto="ui.priceLookbackSeconds = null"
          />
          <button
            class="segment iconButton"
            type="button"
            title="Download PNG"
            aria-label="Download PNG"
            @click="renderChartPng()"
            :disabled="chartExportDisabled"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M12 3v12M8 11l4 4 4-4M5 20h14" />
            </svg>
          </button>
          <CopyChartButton class="segment iconButton" :disabled="chartExportDisabled" :render-png="renderChartPng" />
        </div>
      </div>

      <div v-if="ui.error" class="error">{{ ui.error }}</div>
    </header>

    <div class="chartWrap">
      <BreakEvenChart
        ref="chartRef"
        v-model:selected-instrument="selectedInstrument"
        :detail-view="detailView"
        :overview-metric="overviewMetric"
        :tracks="visibleTracks"
        :maturity-snapshots="maturitySnapshots"
        :index-data="chartIndexData"
        :index-projected-data="chartIndexProjectedData"
        :spot-price="latestSpot"
        :spot-ts="latestSpotTs"
        :forward-snapshot="forwardSnapshot"
        :forward-history="parityForwardHistory"
        :expiry-ts="selectedMaturityTs"
        :loading="ui.loading"
      />
    </div>
  </div>
</template>

<style scoped>
.app {
  max-width: none;
  padding: 0;
  font-family: "Helvetica Neue", Helvetica, sans-serif;
}

.topBar {
  position: relative;
  z-index: 30;
}

.toolbar {
  display: flex;
  align-items: center;
  gap: 22px;
  height: 64px;
  padding: 0 34px;
  font-size: 14px;
  overflow-x: auto;
  scrollbar-width: thin;
  scrollbar-color: #3a3b40 transparent;
}

.toolbar > * { flex: none; }
.toolbar > :empty { display: none; }

.toolbarGroup, .toolbarActions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.toolbarActions {
  margin-inline-start: auto;
  gap: 14px;
}

.segment {
  height: 34px;
  padding: 0 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #70767d;
  font: inherit;
  font-size: 14px;
  white-space: nowrap;
  cursor: pointer;
  transition: background 120ms, color 120ms;
}

.segment[aria-pressed="true"], .segment[aria-expanded="true"] { color: #f0f1f3; }
.segment:hover:not(:disabled), .segment:focus-visible { background: #ffffff08; color: #f0f1f3; }
.segment:focus-visible { outline: 1px solid #898e97; outline-offset: 3px; }
.segment:disabled { opacity: 0.35; cursor: default; }
.iconButton { position: relative; display: grid; place-items: center; width: 30px; padding: 0; }
.iconButton svg { width: 18px; height: 18px; }

.chartWrap { position: relative; }

@media (prefers-reduced-motion: reduce) {
  .segment { transition: none; }
}

@media (max-width: 1280px) {
  .toolbar { padding-inline: 22px; gap: 14px; font-size: 12px; }
  .segment { font-size: 13px; padding-inline: 7px; }
}

@media (min-width: 960px) {
  .app {
    height: 100dvh;
    min-height: 680px;
    display: flex;
    flex-direction: column;
  }

  .topBar { flex-shrink: 0; }

  .app > .chartWrap {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
  }
}

</style>

<style scoped src="../../../lib/components/toolbar.css"></style>
