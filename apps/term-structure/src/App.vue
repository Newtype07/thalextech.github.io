<script setup>
import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
} from "vue";
import TermStructureChart from "./components/TermStructureChart.vue";
import SpotVolChart from "./components/SpotVolChart.vue";
import IvRvPanel from "./components/IvRvPanel.vue";
import VolatilityConePanel from "./components/VolatilityConePanel.vue";
import ScreenshotActions from "../../../lib/components/ScreenshotActions.vue";
import StyledSelectMenu from "../../../lib/components/StyledSelectMenu.vue";
import { copyRenderedChartToClipboard } from "../../../lib/export-png.js";
import {
  realizedByExpiry,
  realizedForwardByExpiry,
} from "./realized-volatility.js";
import {
  fetchOptionChain,
  fetchLiveQuotes,
  fetchHistoricalQuotes,
  HISTORY_LIMIT,
} from "./market-data.js";
import { buildCurrentSeries, buildHistoricalSeries, rankCurrentCurve, selectLiveQuotes, SLICES } from "./volatility.js";
import {
  toForwardHistory,
  toForwardCurrent,
  VOLATILITY_VIEWS,
} from "./forward-volatility.js";
import { getThalexQueueStatus } from "./thalex-rest.js";
import { buildTermSnapshots, SNAPSHOT_RESOLUTIONS } from "./term-snapshots.js";
const asset = ref("BTC"),
  slice = ref("atm");
const source = ref("mark");
const activeTab = ref("curve"), coneVisited = ref(false), ivRvVisited = ref(false);
watch(activeTab, tab => {
  if (tab === "cone") coneVisited.value = true;
  if (tab === "iv-rv") ivRvVisited.value = true;
});
const coneCurrent = computed(() => buildCurrentSeries(live.value, "atm"));
const volatilityView = ref("iv");
const expiries = ref([]),
  referenceTime = ref(null);
const showRealized = ref(false);
const chartStyle = ref("scatter");
const snapshotResolution = ref("weekly");
const snapshotOptions = SNAPSHOT_RESOLUTIONS.filter(option => option.value !== "monthly");
const indexBars = shallowRef([]),
  coverage = ref(null);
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
const copyCurveImage = () =>
  copyRenderedChartToClipboard((callbacks) => chart.value.exportPng(callbacks));
let controller, historyController, statusTimer;
const currentChain = shallowRef([]);
const selectedLive = computed(() => selectLiveQuotes(live.value, source.value));
const bookFallbackCount = computed(
  () =>
    live.value.filter((q) => !(q.bookIv > 0 && Number.isFinite(q.bookIv)))
      .length,
);
const historicalSeries = computed(() =>
  buildHistoricalSeries({
    history: history.value,
    slice: slice.value,
    limit: HISTORY_LIMIT,
    expiries: expiries.value,
  }),
);
const expirySeries = computed(() => ({
  current: rankCurrentCurve(buildCurrentSeries(selectedLive.value, slice.value), historicalSeries.value),
  history: historicalSeries.value,
}));
const forwardHistory = computed(() => toForwardHistory(historicalSeries.value, expiries.value));
const series = computed(() =>
  volatilityView.value === "forward"
    ? { ...toForwardCurrent(
        expirySeries.value.current,
        forwardHistory.value.history,
        expiries.value,
        referenceTime.value,
      ), negativeHistoryCount: forwardHistory.value.negativeHistoryCount }
    : expirySeries.value,
);
const snapshots = computed(() => chartStyle.value === "lines"
  ? buildTermSnapshots(
      volatilityView.value === "forward" ? forwardHistory.value.history : historicalSeries.value,
      expiries.value,
      referenceTime.value,
      snapshotResolution.value,
    )
  : []);
const sliceLabel = computed(
  () => SLICES.find((s) => s.value === slice.value).label,
);
const realized = computed(() =>
  (volatilityView.value === "forward"
    ? realizedForwardByExpiry
    : realizedByExpiry)(expiries.value, indexBars.value, referenceTime.value),
);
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
  ...sourceNotes.value,
].join("\n"));
const sourceNotes = computed(() => [
  ...warnings.value,
  ...historyWarnings.value,
  ...(chartStyle.value === "scatter" && source.value === "book" && bookFallbackCount.value
    ? [`${bookFallbackCount.value} options have no usable book midpoint and use mark IV.`] : []),
  ...(volatilityView.value === "forward" && series.value.unavailable.length
    ? [`${series.value.unavailable.length} forward intervals unavailable; gaps are left unfilled.`] : []),
]);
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
  coverage.value = null;
  try {
    const past = await fetchHistoricalQuotes(chain, nextAsset, {
      signal,
      asOf,
      slice: slice.value,
      onActivity: (activity) => {
        if (!active()) return;
        historyActivity.value = activity;
        coverage.value = activity.coverage;
      },
      onUpdate: (data) => {
        if (!active()) return;
        history.value = data.quotes;
        indexBars.value = data.indexBars;
      },
    });
    if (!active()) return;
    history.value = past.quotes;
    indexBars.value = past.indexBars;
    coverage.value = past.coverage;
    if (past.rateLimitWarning)
      historyWarnings.value.push(past.rateLimitWarning);
    if (past.warning) historyWarnings.value.push(past.warning);
    if (past.failures.length)
      historyWarnings.value.push(
        `${past.failures.length} option histories failed. Available cached history is still shown; refresh to retry.`,
      );
    if (!past.quotes.length)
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
  const currentController = new AbortController();
  controller = currentController;
  const { signal } = currentController;
  asset.value = nextAsset;
  loading.value = true;
  liveProgress.value = { checked: 0, total: 0 };
  liveReceived.value = 0;
  error.value = "";
  warnings.value = [];
  currentChain.value = [];
  if (switchingAsset) {
    live.value = [];
    history.value = [];
    indexBars.value = [];
    expiries.value = [];
    referenceTime.value = null;
    coverage.value = null;
  }
  const active = () => !signal.aborted;
  try {
    const chain = await fetchOptionChain(nextAsset, signal);
    signal.throwIfAborted();
    if (!chain.length)
      throw new Error(`No live ${nextAsset} option expiries returned`);
    currentChain.value = chain;
    liveProgress.value = { checked: 0, total: chain.length };
    expiries.value = [...new Set(chain.map((i) => i.expiry))].sort(
      (a, b) => a - b,
    );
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
        if (active()) {
          live.value = quotes;
        }
      } else if (liveTimer == null)
        liveTimer = setTimeout(() => {
          liveTimer = null;
          if (active()) {
            live.value = pendingLive;
          }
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
watch(slice, () => {
  if (currentChain.value.length)
    void loadHistory(currentChain.value, asset.value, referenceTime.value);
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
      <div class="toolbar" :class="{ spotVolToolbar: activeTab === 'spot-vol' }">
        <div class="toolbarGroup" role="group" aria-label="Underlying">
          <button v-for="coin in ['BTC', 'ETH']" :key="coin" type="button" class="segment"
            :aria-pressed="asset === coin" @click="asset !== coin && load(coin)">{{ coin }}</button>
        </div>
        <div class="toolbarGroup" role="tablist" aria-label="Volatility workspace">
          <button v-for="tab in [{ value: 'curve', label: 'Term structure' }, { value: 'spot-vol', label: 'Spot-Vol' }, { value: 'cone', label: 'Volatility cone' }, { value: 'iv-rv', label: 'IV − RV' }]"
            :id="`tab-${tab.value}`" :key="tab.value" type="button" role="tab" class="segment"
            :aria-selected="activeTab === tab.value" :aria-controls="`panel-${tab.value}`"
            @click="activeTab = tab.value">{{ tab.label }}</button>
        </div>
        <div class="toolbarActions">
          <button v-if="activeTab !== 'iv-rv'" class="segment" type="button" :title="fetchDetails" @click="load()">
            {{ fetching ? "Restart fetch" : "Refresh" }}
          </button>
          <ScreenshotActions v-if="activeTab === 'curve'" toolbar
            :disabled="!chart || (!series.current.length && !series.history.length)"
            :save="() => chart.exportPng()" :copy="copyCurveImage" />
          <div v-else id="term-view-actions" class="toolbarGroup"></div>
        </div>
      </div>
    </header>

    <div id="term-view-controls" class="viewToolbar" role="group" aria-label="View controls">
      <template v-if="activeTab === 'curve'">
        <StyledSelectMenu id="volatility-view" v-model="volatilityView" toolbar label="Volatility" :options="VOLATILITY_VIEWS" />
        <StyledSelectMenu id="slice" v-model="slice" toolbar label="Slice" :options="SLICES" />
        <div class="toolbarGroup" role="group" aria-label="Chart style">
          <button type="button" class="segment" :aria-pressed="chartStyle === 'scatter'" @click="chartStyle = 'scatter'">Scatter</button>
          <button type="button" class="segment" :aria-pressed="chartStyle === 'lines'" @click="chartStyle = 'lines'">Lines</button>
        </div>
        <StyledSelectMenu v-if="chartStyle === 'lines'" id="snapshot-resolution" v-model="snapshotResolution"
          toolbar label="Period" :options="snapshotOptions" />
        <template v-else>
          <StyledSelectMenu id="source" v-model="source" toolbar label="Source"
            :options="[{ value: 'mark', label: 'Live marks' }, { value: 'book', label: 'Book midpoint', menuLabel: 'Book midpoint / mark fallback' }]" />
          <button type="button" class="segment" :aria-pressed="showRealized" @click="showRealized = !showRealized"
            title="Show duration-matched realized volatility from hourly OHLC">RV</button>
        </template>
      </template>
      <StyledSelectMenu v-else-if="activeTab === 'spot-vol'" id="spot-vol-slice" v-model="slice"
        toolbar label="Slice" :options="SLICES" />
    </div>

    <div id="panel-curve" v-show="activeTab === 'curve'" role="tabpanel" aria-labelledby="tab-curve">
      <p v-if="error" class="dataStatus" role="alert">{{ error }}</p>
      <section class="chartPanel" aria-label="Volatility term structure" :aria-busy="fetching">
        <TermStructureChart
          ref="chart"
          :current="series.current"
          :expiries="expiries"
          :history="series.history"
          :as-of="referenceTime"
          :snapshots="snapshots"
          :chart-style="chartStyle"
          :snapshot-resolution="chartStyle === 'lines' ? snapshotResolution : ''"
          :asset="asset"
          :slice-label="sliceLabel"
          :view="volatilityView"
          :loading="loading || historyLoading"
          :realized="chartStyle === 'scatter' && showRealized ? realized : []"
        />
      </section>
    </div>
    <div v-if="activeTab === 'spot-vol'" id="panel-spot-vol" role="tabpanel" aria-labelledby="tab-spot-vol">
      <p v-if="error" class="dataStatus" role="alert">{{ error }}</p>
      <SpotVolChart :key="asset" :asset="asset" :history="historicalSeries" :expiries="expiries"
        :as-of="referenceTime" :slice-label="slice === 'atm' ? 'ATM' : sliceLabel" :loading="fetching" />
    </div>
    <div v-if="coneVisited" id="panel-cone" v-show="activeTab === 'cone'" role="tabpanel" aria-labelledby="tab-cone">
      <VolatilityConePanel :asset="asset" :current="coneCurrent" :as-of="referenceTime" :active="activeTab === 'cone'" />
    </div>
    <div v-if="ivRvVisited" id="panel-iv-rv" v-show="activeTab === 'iv-rv'" role="tabpanel" aria-labelledby="tab-iv-rv">
      <IvRvPanel :asset="asset" :active="activeTab === 'iv-rv'" />
    </div>
  </main>
</template>
