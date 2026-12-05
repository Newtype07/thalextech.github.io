<script setup>
import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
} from "vue";
import SkewChart from "./components/SkewChart.vue";
import StyledSelectMenu from "../../../lib/components/StyledSelectMenu.vue";
import ScreenshotActions from "../../../lib/components/ScreenshotActions.vue";
import { copyRenderedChartToClipboard } from "../../../lib/export-png.js";
import { TENOR_COLORS, tenorLegendLabel } from "./components/skew-curve.js";
import { fetchOptionChain, fetchLiveQuotes, fetchSkewHistory } from "./market-data.js";
import { DELTAS, buildCurrentSkew, buildHistoricalSkew, rankCurrentSkew } from "./skew.js";
import { getThalexQueueStatus } from "./thalex-rest.js";
import { TENORS, tenorLabel, constantMaturityCurve, constantMaturityHistory } from "./constant-maturity.js";
import { availableSamplingWindow, buildSkewTimeSeries, HISTORY_VIEWS, historyWindow, indexPriceWindow, mergeSkewHistory, zoomHistoryWindow } from "./skew-timeseries.js";

const asset = ref("BTC");
const delta = ref("25");
const selectedDelta = computed(() => DELTAS.find(d => d.value === delta.value).delta);
const resolution = ref("3m");
const preparedHistory = shallowRef({});
const visibleTenors = ref([7, 30, 90, 180]);
const showIndex = ref(false);
const zoomRange = shallowRef(null);
const showSkewExtremes = ref(false);
const indexBars = shallowRef([]);
const referenceTime = ref(null);
const overviewWindow = computed(() => historyWindow(resolution.value, referenceTime.value));
const requestedWindow = computed(() => zoomRange.value
  ? zoomHistoryWindow(zoomRange.value, overviewWindow.value, referenceTime.value)
  : overviewWindow.value);
const live = shallowRef([]),
  history = shallowRef([]);
const loading = ref(false),
  historyLoading = ref(false),
  historyWarnings = ref([]),
  error = ref(""),
  warnings = ref([]);
const liveProgress = ref({ checked: 0, total: 0 });
const liveReceived = ref(0);
const historyActivity = shallowRef(null);
const queueStatus = shallowRef(getThalexQueueStatus());
const statusTime = ref(Date.now());
const cooldownSeconds = computed(() => Math.max(
  0,
  Math.ceil((queueStatus.value.blockedUntil - statusTime.value) / 1000),
));
const fetching = computed(() => loading.value || historyLoading.value);
const activeHistory = computed(() => historyActivity.value?.active || []);
const chart = ref(null);
const copyImage = () => copyRenderedChartToClipboard(callbacks => chart.value.exportPng(callbacks));
let controller, historyController, statusTimer;
let currentChain = [];
const historicalSlices = computed(() => buildHistoricalSkew({
  quotes: history.value, delta: selectedDelta.value, limit: Infinity,
}));
const historicalSeries = computed(() => mergeSkewHistory(
  preparedHistory.value[delta.value] || [], constantMaturityHistory(historicalSlices.value),
));
const chartWindow = computed(() => {
  const window = requestedWindow.value;
  if (!zoomRange.value) return window;
  const timestamps = new Set(indexBars.value.map(bar => bar.ts + 3600));
  for (const point of historicalSeries.value) timestamps.add(point.ts);
  return availableSamplingWindow(window, overviewWindow.value, timestamps);
});
const currentSeries = computed(() => constantMaturityCurve(
  buildCurrentSkew(live.value.map(q => ({ ...q, ts: referenceTime.value })), selectedDelta.value),
  referenceTime.value,
));
const sampledHistory = computed(() => buildSkewTimeSeries({ history: historicalSeries.value, tenors: TENORS,
  asOf: referenceTime.value, view: resolution.value }).series.flatMap(s => s.points.filter(Boolean)));
const rankHistory = computed(() => sampledHistory.value.filter(point => point.ts % overviewWindow.value.step === 0));
const rankedCurrent = computed(() => rankCurrentSkew(currentSeries.value, rankHistory.value, "tenorDays"));
const timeSeries = computed(() => buildSkewTimeSeries({
  history: historicalSeries.value, tenors: TENORS,
  current: referenceTime.value <= chartWindow.value.to || !zoomRange.value ? rankedCurrent.value : [],
  asOf: referenceTime.value, window: chartWindow.value,
}));
const indexCloses = computed(() => new Map(indexBars.value
  .filter(bar => Number.isFinite(bar.close) && bar.close > 0)
  .map(bar => [bar.ts + 3600, { ts: bar.ts + 3600, price: bar.close }])));
const indexWindow = computed(() => {
  const scheduled = indexPriceWindow(chartWindow.value);
  if (scheduled === chartWindow.value) return scheduled;
  return availableSamplingWindow(scheduled, chartWindow.value, indexCloses.value);
});
const indexSeries = computed(() => showIndex.value
  ? indexWindow.value.timestamps.map(ts => indexCloses.value.get(ts))
  : []);
const visibleObservations = computed(() => timeSeries.value.series
  .filter(s => visibleTenors.value.includes(s.tenorDays)).reduce((n, s) => n + s.points.filter(Boolean).length, 0));
const expectedHistoryCount = computed(() => chartWindow.value.timestamps.length * visibleTenors.value.length);
const loadedHistoryCount = computed(() => timeSeries.value.series
  .filter(s => visibleTenors.value.includes(s.tenorDays)).reduce((n, s) => n + s.points.filter(p => p && !p.live).length, 0));
function toggleTenor(tenor) {
  visibleTenors.value = visibleTenors.value.includes(tenor)
    ? visibleTenors.value.filter(t => t !== tenor)
    : TENORS.filter(t => t === tenor || visibleTenors.value.includes(t));
}
const deltaLabel = computed(() => `${delta.value}Δ`);
const fmt = (ts) =>
  new Date(ts * 1000).toLocaleString("en-GB", {
    timeZone: "UTC",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
const fetchDetails = computed(() => [
  fetching.value ? "Updating data" : "Fetch finished",
  `Live quotes: ${liveReceived.value} usable; ${liveProgress.value.checked}/${liveProgress.value.total} checked.`,
  historyActivity.value
    ? `History: ${historyActivity.value.completedExpiries}/${historyActivity.value.totalExpiries} expiries checked; ${historyActivity.value.completedChecks} ranges checked.`
    : "History pending.",
  ...activeHistory.value.map(item => `Checking ${item.name}: ${fmt(item.from)} — ${fmt(item.to)} UTC`),
  ...(fetching.value && cooldownSeconds.value ? [`API cooldown: ${cooldownSeconds.value}s remaining.`] : []),
].join("\n"));
const sourceNotes = computed(() => [
  ...warnings.value,
  ...historyWarnings.value,
  ...(error.value ? [error.value] : []),
]);
const expiryLabel = (ts) =>
  new Date(ts * 1000).toLocaleDateString("en-GB", {
    timeZone: "UTC",
    day: "2-digit",
    month: "short",
    year: "2-digit",
  });

const signed = value => `${value > 0 ? "+" : ""}${(value * 100).toFixed(2)}`;
const detailRows = computed(() => {
  const current = new Map(rankedCurrent.value.map(p => [p.tenorDays, p]));
  const counts = new Map();
  for (const point of rankHistory.value)
    counts.set(point.tenorDays, (counts.get(point.tenorDays) || 0) + 1);
  return TENORS.map(tenorDays => current.get(tenorDays) || { tenorDays, count: counts.get(tenorDays) || 0 });
});

async function loadHistory(chain, nextAsset, asOf) {
  historyController?.abort();
  const current = new AbortController();
  historyController = current;
  const parentSignal = controller?.signal;
  const cancel = () => current.abort();
  parentSignal?.addEventListener("abort", cancel, { once: true });
  if (parentSignal?.aborted) current.abort();
  const { signal } = current;
  const active = () => !signal.aborted;
  historyLoading.value = true;
  historyWarnings.value = [];
  historyActivity.value = null;
  const window = requestedWindow.value;
  const indexWindow = indexPriceWindow(window);
  try {
    const past = await fetchSkewHistory(chain, nextAsset, {
      delta: selectedDelta.value,
      liveIvs: () => new Map(live.value.map(q => [q.name, q.iv])),
      signal,
      asOf,
      // Fetch finer target closes while retaining coverage for the overview.
      window: { ...window, from: overviewWindow.value.from },
      indexTimestamps: indexWindow === window ? undefined : indexWindow.timestamps,
      onActivity: (activity) => {
        if (!active()) return;
        historyActivity.value = activity;
      },
      onUpdate: (data) => {
        if (!active()) return;
        history.value = data.quotes;
        preparedHistory.value = data.preparedHistory || {};
        indexBars.value = data.indexBars || [];
      },
    });
    if (!active()) return;
    history.value = past.quotes;
    preparedHistory.value = past.preparedHistory || {};
    indexBars.value = past.indexBars || [];
    if (past.rateLimitWarning)
      historyWarnings.value.push(past.rateLimitWarning);
    if (past.warning) historyWarnings.value.push(past.warning);
    if (past.failures.length)
      historyWarnings.value.push(
        `${past.failures.length} option histories failed. Available cached history is still shown; refresh to retry.`,
      );
    if (!past.quotes.length && !Object.values(past.preparedHistory || {}).some(points => points.length))
      historyWarnings.value.push("No historical IV observations returned.");
  } catch (error) {
    if (active())
      historyWarnings.value.push(
        `History update failed: ${error.message || error}. Any history already loaded remains visible.`,
      );
  } finally {
    parentSignal?.removeEventListener("abort", cancel);
    if (historyController === current) historyLoading.value = false;
  }
}

async function load(nextAsset = asset.value) {
  const switchingAsset = nextAsset !== asset.value;
  controller?.abort();
  currentChain = [];
  const currentController = new AbortController();
  controller = currentController;
  const { signal } = currentController;
  if (switchingAsset) zoomRange.value = null;
  asset.value = nextAsset;
  loading.value = true;
  liveProgress.value = { checked: 0, total: 0 };
  liveReceived.value = 0;
  error.value = "";
  warnings.value = [];
  historyWarnings.value = [];
  historyActivity.value = null;
  if (switchingAsset) {
    live.value = [];
    history.value = [];
    preparedHistory.value = {};
    indexBars.value = [];
    referenceTime.value = null;
  }
  const active = () => !signal.aborted;
  try {
    const chain = await fetchOptionChain(nextAsset, signal);
    signal.throwIfAborted();
    if (!chain.length)
      throw new Error(`No live ${nextAsset} option expiries returned`);
    currentChain = chain;
    liveProgress.value = { checked: 0, total: chain.length };
    referenceTime.value = Date.now() / 1000;
    let liveTimer = null,
      pendingLive = [];
    const publishLive = (quotes) => {
      if (!active()) return;
      liveReceived.value = quotes.length;
      pendingLive = quotes;
      if (quotes.length === chain.length) {
        clearTimeout(liveTimer);
        liveTimer = null;
        if (active()) live.value = quotes;
      } else if (liveTimer == null)
        liveTimer = setTimeout(() => {
          liveTimer = null;
          if (active()) live.value = pendingLive;
        }, 50);
    };
    signal.addEventListener("abort", () => clearTimeout(liveTimer), {
      once: true,
    });
    const loadLive = async () => {
      try {
        const snapshot = await fetchLiveQuotes(chain, {
          signal,
          onProgress: (checked, total) => {
            if (active()) liveProgress.value = { checked, total };
          },
          onQuotes: publishLive,
        });
        if (!active()) return;
        clearTimeout(liveTimer);
        liveTimer = null;
        live.value = snapshot.quotes;
        liveReceived.value = snapshot.quotes.length;
        if (snapshot.rateLimitWarning) warnings.value.push(snapshot.rateLimitWarning);
        if (snapshot.failures.length)
          warnings.value.push(
            `${snapshot.failures.length} live option quotes unavailable. The curve uses the remaining quotes.`,
          );
        if (!snapshot.quotes.length)
          warnings.value.push(
            "No fresh live IVs returned. Historical observations remain visible; refresh to retry.",
          );
      } catch (e) {
        if (active()) error.value = e.message || String(e);
      }
    };
    await Promise.allSettled([
      loadLive(),
      loadHistory(chain, nextAsset, referenceTime.value),
    ]);
    signal.throwIfAborted();
  } catch (e) {
    if (active()) error.value = e.message || String(e);
  } finally {
    if (active()) {
      loading.value = false;
    }
  }
}
onMounted(() => {
  load();
  statusTimer = setInterval(() => {
    if (!fetching.value) return;
    statusTime.value = Date.now();
    queueStatus.value = getThalexQueueStatus();
  }, 1000);
});
watch([resolution, showIndex], () => { zoomRange.value = null; }, { flush: "sync" });
watch([resolution, delta, zoomRange], () => {
  if (currentChain.length) void loadHistory(currentChain, asset.value, referenceTime.value);
});
onBeforeUnmount(() => {
  controller?.abort();
  historyController?.abort();
  clearInterval(statusTimer);
});
</script>

<template>
  <main class="app">
    <header class="topBar">
      <div class="toolbar">
        <div class="toolbarGroup" role="group" aria-label="Underlying">
          <button v-for="coin in ['BTC', 'ETH']" :key="coin" type="button"
            class="segment"
            :aria-pressed="asset === coin" @click="asset !== coin && load(coin)">{{ coin }}</button>
        </div>
        <div class="toolbarGroup skewControls" role="group" aria-label="Skew chart controls">
          <StyledSelectMenu id="delta" v-model="delta" toolbar label="Delta" :options="DELTAS" />
          <StyledSelectMenu id="resolution" v-model="resolution" toolbar label="History" :options="HISTORY_VIEWS" />
          <button class="segment" type="button" :aria-pressed="showIndex" @click="showIndex = !showIndex">Index price</button>
          <button class="segment" type="button" :aria-pressed="showSkewExtremes"
            @click="showSkewExtremes = !showSkewExtremes">Skew extremes</button>
          <div class="toolbarGroup tenorControls" role="group" aria-label="Visible tenors">
            <button v-for="tenor in TENORS" :key="tenor" type="button" class="segment"
              :style="{ '--tenor-color': TENOR_COLORS[tenor] }" :aria-pressed="visibleTenors.includes(tenor)"
              @click="toggleTenor(tenor)">{{ tenorLegendLabel(tenor) }}</button>
          </div>
        </div>
        <div class="toolbarActions">
          <button class="segment" type="button" :title="fetchDetails" @click="load()">{{ fetching ? 'Restart fetch' : 'Refresh' }}</button>
          <ScreenshotActions toolbar :disabled="!chart || !visibleObservations"
            :save="() => chart.exportPng()" :copy="copyImage" />
        </div>
      </div>
    </header>

    <div v-if="zoomRange" class="zoomControls">
      <button class="segment" type="button" @click="zoomRange = null">Reset zoom</button>
    </div>

    <section class="chartPanel" aria-label="Constant-maturity constant-delta skew" :aria-busy="fetching">
      <SkewChart ref="chart" :data="timeSeries" :visible-tenors="visibleTenors"
        :resolution="resolution" :asset="asset" :delta-label="deltaLabel"
        :show-index="showIndex" :index-series="indexSeries"
        :zoomed="!!zoomRange" @zoom="zoomRange = $event"
        :show-skew-extremes="showSkewExtremes"
        :loading="fetching" />
    </section>

    <div class="dataFootnotes">
      <p :title="fetchDetails" role="status">{{ fetching ? (cooldownSeconds ? `API cooldown · ${cooldownSeconds}s` : 'Updating data…') : error ? 'Update incomplete' : 'Snapshot loaded' }}
        · {{ visibleTenors.length }} constant-tenor series · {{ chartWindow.sampling }} · {{ loadedHistoryCount }}/{{ expectedHistoryCount }} historical observations
        <template v-if="showIndex && indexWindow.step !== chartWindow.step"> · Index {{ indexWindow.sampling.toLowerCase() }}</template>
        <template v-if="!fetching && chartWindow.step > requestedWindow.step"> · Finer closes unavailable</template></p>
      <p>Call IV − put IV at the same absolute delta · Volatility points · Positive: calls richer · Negative: puts richer</p>
      <p>Constant maturity · Constant {{ deltaLabel }} · Call/put total variance interpolated separately before subtraction.</p>
      <details v-if="sourceNotes.length"><summary>Data notices · {{ sourceNotes.length }}</summary>
        <p v-for="note in sourceNotes" :key="note">{{ note }}</p>
      </details>
    </div>

    <details v-if="referenceTime" class="expiryDetails">
      <summary>Constant-tenor detail · {{ TENORS.length }} tenors · {{ deltaLabel }} call − put</summary>
      <div class="table-scroll">
        <table>
          <thead><tr><th>TENOR</th><th>BRACKETING EXPIRIES (UTC)</th><th>CALL IV</th><th>PUT IV</th>
            <th>SKEW (VOL PTS)</th><th>HISTORICAL PERCENTILE</th><th>WINDOW OBSERVATIONS</th></tr></thead>
          <tbody><tr v-for="p in detailRows" :key="p.tenorDays">
            <td>{{ tenorLabel(p.tenorDays) }}</td>
            <td>{{ p.nearExpiry == null ? 'Unavailable' : expiryLabel(p.nearExpiry) + (p.nearExpiry === p.farExpiry ? '' : ' → ' + expiryLabel(p.farExpiry)) }}</td>
            <td>{{ p.callIv == null ? '—' : (p.callIv * 100).toFixed(2) + '%' }}</td>
            <td>{{ p.putIv == null ? '—' : (p.putIv * 100).toFixed(2) + '%' }}</td>
            <td class="iv-cell">{{ p.skew == null ? 'Unavailable' : signed(p.skew) }}</td>
            <td><div v-if="p.rank != null" class="rank-cell"><div class="rank-track"><i :style="{ width: p.rank + '%' }"></i></div>
              <span>{{ p.rank.toFixed(0) }}th</span></div><span v-else>—</span></td>
            <td>{{ p.count == null ? '—' : p.count.toLocaleString() }}</td>
          </tr></tbody>
        </table>
      </div>
    </details>
    <details class="methodDetails">
      <summary>Method</summary>
      <p>Each point is {{ deltaLabel }} call IV minus {{ deltaLabel }} put IV at a fixed remaining maturity:
        7, 14, 30, 60, 90 or 180 calendar days. Each listed expiry first interpolates same-side variance to the target
        Black–Scholes spot delta, using zero rates/carry and a 365.25-day year. This approximates exchange forward delta.</p>
      <p>For each fixed tenor, interpolate call and put total variance (IV² × time to expiry) separately between bracketing expiries,
        recover each wing’s IV, then subtract. Every historical timestamp uses its own time to expiry and the contracts available then,
        including contracts expired today. There is no extrapolation in delta or maturity, no linear interpolation of skew,
        and no borrowing from other timestamps.</p>
      <p>The chart shows skew through time, one line per fixed tenor. Red identifies shorter tenors; blue identifies longer tenors.
        History buckets use calendar months/years: 1Y and 6M sample daily, 3M every six hours, 1M every two hours, and 1W hourly.
        Source closes are aligned to UTC; the default is 3 months. Parquet-derived constant-tenor series load before API updates; only the uncovered tail is fetched.
        Each window also shows the latest completed hourly close. Use the tenor buttons to show or hide each curve.
        Percentiles use equally spaced observations in the selected history window.</p>
      <p>Live marks are collected as a snapshot and update on refresh. Historical points also use closing mark IV.</p>
      <p>The overview uses smooth curves that pass through every sampled close. The zoomed view connects each sampled close with straight segments.
        The window high and low across visible tenors
        are marked at their observed values and UTC timestamps. Percentiles use the original observations.
        Index price adds a panel below skew on the same UTC date axis, with the highest and lowest sampled closes labeled in USD.
        The one-year index overview uses six-hourly closes and includes the latest completed hourly close.
        Click a skew observation or the index line to pin its value and time. Click the pinned point or label again to remove it. Pinned labels appear in chart exports.
        Drag across the skew panel to zoom both panels and load finer sampled closes where available. Reset zoom returns to the selected history window.
        Skew extremes traces the lowest negative and highest positive observations across visible tenors at each timestamp.</p>
    </details>
  </main>
</template>
