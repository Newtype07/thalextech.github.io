<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from "vue";
import CopyChartButton from "../../../lib/components/CopyChartButton.vue";
import { downloadPng } from "../../../lib/export-png.js";
import MarketAssumptions from "../../../lib/components/MarketAssumptions.vue";
import { fetchForwardSnapshot } from "../../../lib/market-model/live-curve.js";
import type { MarketModel } from "../../../lib/market-model/path.js";
import SettingsSidePanel from "../../../lib/components/SettingsSidePanel.vue";
import CloudChart from "./components/CloudChart.vue";
import PositionBuilder from "../../../lib/components/PositionBuilder.vue";
import { formatCombinationTitle } from "../../../lib/combination-title.js";
import {
  CLOUD_CHART_WIDTH, CLOUD_CHART_HEIGHT, CLOUD_CHART_MARGIN, CLOUD_CHART_PLOT_WIDTH,
  CLOUD_CHART_HISTOGRAM_LEFT, CLOUD_CHART_HISTOGRAM_WIDTH, CLOUD_CHART_HISTOGRAM_GAP,
  CLOUD_CHART_CONE_LABEL_GUTTER_PX, type HistogramMode,
} from "./lib/cloudChartLayout";
import type { GBMParams } from "./lib/gbm";
import {
  defaultPathModelForUnderlying,
  type PathModelParams,
} from "./lib/pathModel";
import type { PositionLeg, OptionLeg } from "./lib/position";
import type { SimulationStats } from "./lib/simulation";
import {
  fetchInstruments,
  fetchLatestIndexPrice,
  fetchLatestMarkPrice,
  type ThalexInstrument,
} from "./lib/thalex";

const strategyChartLayout = {
  "--chart-aspect-ratio": CLOUD_CHART_WIDTH / CLOUD_CHART_HEIGHT,
  "--chart-content-left": `${100 * CLOUD_CHART_MARGIN.left / CLOUD_CHART_WIDTH}%`,
  "--histogram-left": `${100 * CLOUD_CHART_HISTOGRAM_LEFT / CLOUD_CHART_WIDTH}%`,
  "--histogram-width": `${100 * CLOUD_CHART_HISTOGRAM_WIDTH / CLOUD_CHART_WIDTH}%`,
  "--histogram-base-gap": `${100 * CLOUD_CHART_HISTOGRAM_GAP / CLOUD_CHART_WIDTH}%`,
  "--cone-label-gutter": `${CLOUD_CHART_CONE_LABEL_GUTTER_PX}px`,
  "--time-axis-width": `${100 * CLOUD_CHART_PLOT_WIDTH / CLOUD_CHART_WIDTH}%`,
};

const histogramOptions = [
  { value: "payoff", label: "Payoff", description: "Payoff distribution" },
  { value: "weighted", label: "Weighted payoff", description: "Weighted payoff" },
  { value: "price", label: "Price", description: "Price distribution" },
] as const;
const histogramMode = ref<HistogramMode>("payoff");
const chartOriginY = ref(50);

const defaultParams: GBMParams = {
  s0: 95_000,
  mu: 0.1,
  vol: 0.4,
  T: 14 / 365.25,
  dt: 1 / (365.25 * 24),
  rows: 5_000,
};
const driftBounds = { min: -5, max: 5 };
const volBounds = { min: 0.1, max: 1.2 };

const pendingParams = reactive<GBMParams>({ ...defaultParams });
const appliedParams = reactive<GBMParams>({ ...defaultParams });
const ROWS_MIN = 1_000;
const ROWS_MAX = 50_000;
const ROWS_STEP = 1_000;
const DRAWN_PATHS_MIN = 100;
const DRAWN_PATHS_MAX = 10_000;
const DRAWN_PATHS_STEP = 100;
const TIME_STEPS_MIN = 24;
const TIME_STEPS_MAX = 4000;
const TIME_STEPS_STEP = 24;
const SETTINGS_TOOLTIPS = {
  rows: "Total paths used to calculate the simulation outcomes.",
  timeSteps:
    "Number of simulation steps per path. Active stop levels may use finer sampling.",
  pathLimit:
    "Maximum sampled paths rendered in the cloud. This changes visual density, not the number of outcomes used for statistics.",
  binsMultiplier:
    "Multiplier for histogram resolution. Higher values create more, narrower bins without changing the simulation.",
} as const;
const EXPORT_WIDTH = 3200;
const EXPORT_HEIGHT = 1800;
const EXPORT_PADDING_X = 96;
const EXPORT_PADDING_Y = 84;
const EXPORT_HTML_FONT_SCALE = 1.05;

const generateSeed = (): number => Math.floor(Math.random() * 1_000_000_000);
const seed = ref(generateSeed());
const strategyRunning = ref(false), strategyError = ref("");
const marketSettings = ref<MarketModel>({ shape: "flat", dynamics: "stochastic", rv: .4, rvMultiplier: 1, lookbackDays: 90, profile: null });
const forwardSnapshot = ref<Awaited<ReturnType<typeof fetchForwardSnapshot>> | null>(null);
const forwardLoading = ref(false), forwardError = ref("");
let forwardController: AbortController | null = null;
async function refreshForwardCurve() {
  forwardController?.abort(); const controller = new AbortController(); forwardController = controller;
  forwardLoading.value = true; forwardError.value = "";
  try {
    const snapshot = await fetchForwardSnapshot({ instruments: instruments.value, spot: appliedParams.s0,
      asset: underlying.value.slice(0, 3), signal: controller.signal });
    if (!controller.signal.aborted) forwardSnapshot.value = snapshot;
  } catch (error) { if (!controller.signal.aborted) forwardError.value = error instanceof Error ? error.message : String(error); }
  finally { if (forwardController === controller) forwardLoading.value = false; }
}
function exportScenario() {
  const data = { version: 1, seed: seed.value, asset: underlying.value, params: { ...appliedParams },
    marketModel: effectiveMarketModel.value, forwardSnapshot: forwardSnapshot.value,
    legs: positionLegs.value, pricing: optionPricingByLegId.value, valuationTs: quoteValuationTs.value,
    modelVersion: "variance-schedule-v1", executionModel: "observed-price-v1" };
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const link = document.createElement("a"); link.href = url; link.download = `${underlying.value}-simulation-settings.json`; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const effectiveMarketModel = computed<MarketModel>(() => ({ ...marketSettings.value,
  manual: { volOfVol: pathModel.volOfVol, correlation: pathModel.correlation,
    jumpIntensity: pathModel.jumpIntensity, jumpMean: pathModel.jumpMean, jumpVol: pathModel.jumpVol, ...marketSettings.value.manual } }));
watch(() => marketSettings.value.rv, value => {
  if (Number.isFinite(value) && value >= 0) { appliedParams.vol = value; pendingParams.vol = value; }
});
watch(() => appliedParams.vol, value => { marketSettings.value.rv = value; });
const workspaceRef = ref<HTMLElement | null>(null);
const guideMu = ref<number | null>(null);
const guideVol = ref<number | null>(null);
const strategyStats = ref<SimulationStats | null>(null);

const formatSignedPayoff = (value: number | null | undefined): string => {
  if (value == null || !Number.isFinite(value)) return "—";
  const sign = value > 0 ? "+" : value < 0 ? "−" : "";
  const absolute = Math.abs(value);
  if (absolute >= 1_000_000)
    return `${sign}$${(absolute / 1_000_000).toFixed(1)}M`;
  if (absolute >= 1_000)
    return `${sign}$${(absolute / 1_000).toFixed(1)}k`;
  return `${sign}$${absolute.toFixed(absolute < 10 ? 1 : 0)}`;
};

const formatPriceWithDecimal = (value: number | null | undefined): string => {
  if (value == null || !Number.isFinite(value)) return "—";
  const absolute = Math.abs(value);
  if (absolute >= 1_000_000)
    return `$${(value / 1_000_000).toFixed(1)}M`;
  if (absolute >= 1_000) return `$${(value / 1_000).toFixed(1)}k`;
  return `$${value.toFixed(1)}`;
};

const formatProbability = (value: number | null | undefined): string => {
  if (value == null || !Number.isFinite(value)) return "—";
  return `${(value * 100).toFixed(1)}%`;
};
const pathModel = reactive<PathModelParams>(defaultPathModelForUnderlying("BTCUSD", appliedParams.T));
watch(() => marketSettings.value.dynamics, value => {
  pathModel.kind = value === "constant" ? "gbm" : "bates";
  pathModel.jumpsEnabled = value === "jumps";
});
watch(() => [pathModel.kind, pathModel.jumpsEnabled], () => {
  marketSettings.value.dynamics = pathModel.kind === "gbm" ? "constant" : pathModel.jumpsEnabled ? "jumps" : "stochastic";
});

watch(() => marketSettings.value.manual, manual => {
  if (manual) Object.assign(pathModel, manual);
});

const exportInProgress = ref(false);
const exportError = ref("");
const cloudPathLimit = ref(5_000);
const colorMinPercent = ref(15);
const colorMaxPercent = ref(85);
const histBinsMultiplier = ref(1);
const priceScaleMode = ref<"log" | "linear">("log");
const defaultTradeInitialized = ref(false);
const positionLegs = ref<PositionLeg[]>([
  {
    id: "leg-1",
    kind: "option",
    side: "buy",
    qty: 1,
    optionType: "call",
    strike: 70000,
    premium: 0,
    expiry: "27 Feb 26",
  },
  {
    id: "leg-2",
    kind: "option",
    side: "buy",
    qty: 1,
    optionType: "put",
    strike: 70000,
    premium: 0,
    expiry: "27 Feb 26",
  },
]);
const instruments = ref<ThalexInstrument[]>([]);
const tickerByInstrument = ref<
  Record<string, { data: unknown; fetchedAt: number }>
>({});
const indexByName = ref<Record<string, { data: unknown; fetchedAt: number }>>(
  {},
);

type OptionPricingInput = {
  iv: number | null;
  mark: number | null;
  expirationTs: number | null;
};

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));
const roundTo = (value: number, decimals: number): number => {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
};

const regenerate = (): void => {
  seed.value = generateSeed();
};
const applyParams = (): void => {
  Object.assign(appliedParams, pendingParams);
  regenerate();
};

const SVG_EXPORT_STYLE = `
  svg { font-family: "Helvetica Neue", Helvetica, -apple-system, sans-serif; }
  .mu-drift-line { stroke: #fff; }
  .mu-cone-fill { opacity: 1; }
  .mu-cone-edge { fill: none; stroke: rgba(255, 255, 255, 0.55); stroke-width: 1.5; }
  .axis text { fill: rgba(255, 255, 255, 0.44); font-size: 11px; }
  .axis path, .axis line, .hist-baseline { stroke: rgba(255, 255, 255, 0.18); }
  .break-even-band { fill: rgba(100, 116, 139, 0.12); }
  .break-even-region text { fill: #8b9198; stroke: #0a0b0e; stroke-width: 4; paint-order: stroke; font-size: 11px; }
  .axis .average-payoff-guide { stroke: rgba(226, 232, 240, 0.55); stroke-width: 1; stroke-dasharray: 3 5; }
  .axis .median-payoff-guide { stroke: rgba(148, 163, 184, 0.55); stroke-width: 1; stroke-dasharray: 7 4; }
  .axis .payoff-summary-label { fill: #8b9198; stroke: #0a0b0e; stroke-width: 4; paint-order: stroke; font-variant-numeric: tabular-nums; }
  .annotation-label-leader { stroke: rgba(148, 163, 184, 0.45); stroke-width: 1; }
`;

const isVisibleForExport = (element: Element): boolean => {
  if (!(element instanceof HTMLElement || element instanceof SVGElement))
    return false;
  if (element.matches(".histogram-tooltip, .histogram-switch, .simulation-status"))
    return false;
  const style = window.getComputedStyle(element);
  return (
    style.display !== "none" &&
    style.visibility !== "hidden" &&
    Number(style.opacity) !== 0
  );
};

const parseCssPixels = (value: string): number => {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

const canvasFontFromStyle = (
  style: CSSStyleDeclaration,
  scale: number,
): string => {
  const size = (parseCssPixels(style.fontSize) || 12) * scale;
  const fontStyle = style.fontStyle || "normal";
  const fontWeight = style.fontWeight || "400";
  const fontFamily =
    style.fontFamily || '"Helvetica Neue", Helvetica, sans-serif';
  return `${fontStyle} ${fontWeight} ${size}px ${fontFamily}`;
};

const isRenderableColor = (value: string): boolean =>
  !!value &&
  value !== "transparent" &&
  value !== "rgba(0, 0, 0, 0)" &&
  value !== "hsla(0, 0%, 0%, 0)";

const drawRoundedRect = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void => {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
};

const loadImage = (url: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () =>
      reject(new Error("Failed to render simulator export."));
    image.src = url;
  });

const svgElementToImage = (
  svgElement: SVGSVGElement,
  rasterScale: number,
): Promise<HTMLImageElement> => {
  const clone = svgElement.cloneNode(true) as SVGSVGElement;
  clone.querySelectorAll(".histogram-hover-highlight, .histogram-hover-paths")
    .forEach((part) => part.remove());
  if (!clone.getAttribute("xmlns")) {
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  }
  const rect = svgElement.getBoundingClientRect();
  // Rasterize vectors at their final pixel size, before canvas compositing.
  clone.setAttribute("width", String(Math.max(1, Math.ceil(rect.width * rasterScale))));
  clone.setAttribute("height", String(Math.max(1, Math.ceil(rect.height * rasterScale))));
  const style = document.createElementNS("http://www.w3.org/2000/svg", "style");
  style.textContent = SVG_EXPORT_STYLE;
  const defs = clone.querySelector("defs");
  if (defs) defs.insertBefore(style, defs.firstChild);
  else clone.insertBefore(style, clone.firstChild);
  const source = new XMLSerializer().serializeToString(clone);
  const blob = new Blob([source], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  return loadImage(url).finally(() => URL.revokeObjectURL(url));
};

const drawElementBox = (
  ctx: CanvasRenderingContext2D,
  element: Element,
  rootRect: DOMRect,
): void => {
  if (!(element instanceof HTMLElement || element instanceof SVGElement))
    return;
  const rect = element.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;
  const style = window.getComputedStyle(element);
  const x = rect.left - rootRect.left;
  const y = rect.top - rootRect.top;
  const radius = parseCssPixels(style.borderTopLeftRadius);
  if (isRenderableColor(style.backgroundColor)) {
    ctx.fillStyle = style.backgroundColor;
    drawRoundedRect(ctx, x, y, rect.width, rect.height, radius);
    ctx.fill();
  }
  const borderWidth = parseCssPixels(style.borderTopWidth);
  if (borderWidth > 0 && isRenderableColor(style.borderTopColor)) {
    ctx.strokeStyle = style.borderTopColor;
    ctx.lineWidth = borderWidth;
    drawRoundedRect(
      ctx,
      x + borderWidth / 2,
      y + borderWidth / 2,
      Math.max(0, rect.width - borderWidth),
      Math.max(0, rect.height - borderWidth),
      Math.max(0, radius - borderWidth / 2),
    );
    ctx.stroke();
  }
};

const drawText = (
  ctx: CanvasRenderingContext2D,
  text: string,
  rect: DOMRect,
  style: CSSStyleDeclaration,
  rootRect: DOMRect,
  fontScale: number,
): void => {
  const trimmed = text.replace(/\s+/g, " ").trim();
  if (!trimmed || rect.width <= 0 || rect.height <= 0) return;
  ctx.fillStyle = style.color || "#fff";
  ctx.font = canvasFontFromStyle(style, fontScale);
  ctx.textAlign =
    style.textAlign === "right"
      ? "right"
      : style.textAlign === "center"
        ? "center"
        : "left";
  ctx.textBaseline = "alphabetic";
  const fontSize = (parseCssPixels(style.fontSize) || 12) * fontScale;
  const x =
    rect.left -
    rootRect.left +
    (ctx.textAlign === "right"
      ? rect.width
      : ctx.textAlign === "center"
        ? rect.width / 2
        : 0);
  const y = rect.top - rootRect.top + rect.height / 2 + fontSize * 0.34;
  ctx.fillText(trimmed, x, y);
  ctx.textAlign = "left";
};

const drawFormValue = (
  ctx: CanvasRenderingContext2D,
  element: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
  rootRect: DOMRect,
  fontScale: number,
): void => {
  const rect = element.getBoundingClientRect();
  const style = window.getComputedStyle(element);
  const value =
    element instanceof HTMLSelectElement
      ? (element.selectedOptions[0]?.textContent ?? element.value)
      : element.value;
  const fontSize = (parseCssPixels(style.fontSize) || 12) * fontScale;
  const textAlign =
    style.textAlign === "right"
      ? "right"
      : style.textAlign === "center"
        ? "center"
        : "left";
  const x =
    rect.left -
    rootRect.left +
    (textAlign === "right"
      ? rect.width - 8
      : textAlign === "center"
        ? rect.width / 2
        : 8);
  const y = rect.top - rootRect.top + rect.height / 2 + fontSize * 0.35;
  ctx.fillStyle = style.color || "#fff";
  ctx.font = canvasFontFromStyle(style, fontScale);
  ctx.textAlign = textAlign;
  ctx.textBaseline = "alphabetic";
  ctx.fillText(value, x, y);
  ctx.textAlign = "left";
};

const renderElementToCanvas = async (
  ctx: CanvasRenderingContext2D,
  element: Element,
  rootRect: DOMRect,
  fontScale: number,
): Promise<void> => {
  if (!isVisibleForExport(element)) return;

  drawElementBox(ctx, element, rootRect);

  if (element instanceof HTMLCanvasElement) {
    const rect = element.getBoundingClientRect();
    const sourceWidth = Math.max(1, element.width);
    const sourceHeight = Math.max(1, element.height);
    const containScale = Math.min(
      rect.width / sourceWidth,
      rect.height / sourceHeight,
    );
    const drawWidth = sourceWidth * containScale;
    const drawHeight = sourceHeight * containScale;
    ctx.drawImage(
      element,
      rect.left - rootRect.left + (rect.width - drawWidth) / 2,
      rect.top - rootRect.top,
      drawWidth,
      drawHeight,
    );
    return;
  }

  if (element instanceof SVGSVGElement) {
    const rect = element.getBoundingClientRect();
    const transform = ctx.getTransform();
    const image = await svgElementToImage(element, Math.hypot(transform.a, transform.b));
    ctx.drawImage(
      image,
      rect.left - rootRect.left,
      rect.top - rootRect.top,
      rect.width,
      rect.height,
    );
    return;
  }

  if (
    element instanceof HTMLInputElement ||
    element instanceof HTMLSelectElement ||
    element instanceof HTMLTextAreaElement
  ) {
    drawFormValue(ctx, element, rootRect, fontScale);
  }

  for (const node of Array.from(element.childNodes)) {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent ?? "";
      if (!text.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const rect = range.getBoundingClientRect();
      range.detach();
      drawText(
        ctx,
        text,
        rect,
        window.getComputedStyle(element),
        rootRect,
        fontScale,
      );
    } else if (node instanceof Element) {
      await renderElementToCanvas(ctx, node, rootRect, fontScale);
    }
  }
};

const exportElementScreenshot = async (
  element: HTMLElement,
  title: string,
): Promise<Blob> => {
  await document.fonts?.ready;

  const rect = element.getBoundingClientRect();
  const width = Math.ceil(rect.width);
  const height = Math.ceil(rect.height);
  if (width <= 0 || height <= 0) throw new Error("The chart has no image dimensions.");

  const titleHeight = title ? 36 : 0;
  const availableWidth = EXPORT_WIDTH - EXPORT_PADDING_X * 2;
  const availableHeight = EXPORT_HEIGHT - EXPORT_PADDING_Y * 2;
  const fitScale = Math.min(
    availableWidth / width,
    availableHeight / (height + titleHeight),
  );
  const renderedWidth = width * fitScale;
  const renderedHeight = (height + titleHeight) * fitScale;
  const offsetX = (EXPORT_WIDTH - renderedWidth) / 2;
  const offsetY = (EXPORT_HEIGHT - renderedHeight) / 2;
  // HTML text is painted separately from the DOM snapshot, so let it scale
  // with the composition at the export resolution.
  const fontScale = EXPORT_HTML_FONT_SCALE;
  const output = document.createElement("canvas");
  output.width = EXPORT_WIDTH;
  output.height = EXPORT_HEIGHT;
  const ctx = output.getContext("2d");
  if (!ctx) throw new Error("Could not create the chart image.");
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, EXPORT_WIDTH, EXPORT_HEIGHT);
  ctx.save();
  ctx.translate(offsetX, offsetY);
  ctx.scale(fitScale, fitScale);
  if (title) {
    ctx.fillStyle = "#e8eaed";
    ctx.font = '500 15px "Helvetica Neue", Helvetica, sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(title, width / 2, 14, width);
    ctx.textAlign = "left";
    ctx.translate(0, titleHeight);
  }
  await renderElementToCanvas(ctx, element, rect, fontScale);
  ctx.restore();
  return new Promise((resolve, reject) => {
    output.toBlob(blob => {
      if (blob) resolve(blob);
      else reject(new Error("Could not encode the chart as PNG."));
    }, "image/png");
  });
};

const reportExportError = (error: unknown): void => {
  exportError.value = error instanceof Error ? error.message : "Could not export the chart.";
};

const handleSavePng = async ({
  onBlob,
  onError = reportExportError,
}: { onBlob?: (blob: Blob) => void; onError?: (error: unknown) => void } = {}): Promise<void> => {
  const exportRoot = workspaceRef.value;
  if (!exportRoot || exportInProgress.value) {
    onError(new Error("No chart is available to export right now."));
    return;
  }
  exportError.value = "";
  exportInProgress.value = true;
  try {
    const blob = await exportElementScreenshot(exportRoot, instrumentSummary.value);
    if (onBlob) onBlob(blob);
    else downloadPng(blob, "simulator-payoff.png");
  } catch (error) {
    onError(error);
  } finally {
    exportInProgress.value = false;
  }
};

const setMuFromChart = (mu: number): void => {
  if (!Number.isFinite(mu)) return;
  const clamped = clamp(mu, driftBounds.min, driftBounds.max);
  pendingParams.mu = roundTo(clamped, 2);
  applyParams();
};

const setVolFromChart = (vol: number): void => {
  if (!Number.isFinite(vol)) return;
  // Preserve quote precision so setting VRP to zero gives RV = IV.
  const next = clamp(vol, volBounds.min, volBounds.max);
  if (
    Math.abs(pendingParams.vol - next) < 1e-9 &&
    Math.abs(appliedParams.vol - next) < 1e-9
  ) {
    return;
  }
  pendingParams.vol = next;
  applyParams();
};

const setMuPercentFromInput = (percent: number): void => {
  if (!Number.isFinite(percent)) return;
  setMuFromChart(percent / 100);
};

const setVolPercentFromInput = (percent: number): void => {
  if (!Number.isFinite(percent)) return;
  setVolFromChart(percent / 100);
};

const selectNumericInput = (event: FocusEvent): void => {
  (event.currentTarget as HTMLInputElement | null)?.select();
};

const guideMuPercent = computed(() =>
  ((guideMu.value ?? pendingParams.mu) * 100).toFixed(2),
);
const guideVolPercent = computed(() =>
  ((guideVol.value ?? pendingParams.vol) * 100).toFixed(2),
);
const clampInt = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, Math.round(value)));
const simTimeSteps = ref(
  clampInt(
    Math.round(appliedParams.T / appliedParams.dt),
    TIME_STEPS_MIN,
    TIME_STEPS_MAX,
  ),
);
const setSimTimeSteps = (value: number): void => {
  const next = clampInt(
    Math.round(value / TIME_STEPS_STEP) * TIME_STEPS_STEP,
    TIME_STEPS_MIN,
    TIME_STEPS_MAX,
  );
  simTimeSteps.value = next;
  const nextDt = appliedParams.T / next;
  if (!Number.isFinite(nextDt) || nextDt <= 0) return;
  pendingParams.dt = nextDt;
  appliedParams.dt = nextDt;
  regenerate();
};

const setCloudPathLimit = (value: number): void => {
  if (!Number.isFinite(value)) return;
  const snapped = Math.round(value / DRAWN_PATHS_STEP) * DRAWN_PATHS_STEP;
  const hardClamped = clampInt(snapped, DRAWN_PATHS_MIN, DRAWN_PATHS_MAX);
  cloudPathLimit.value = clampInt(
    hardClamped,
    DRAWN_PATHS_MIN,
    Math.max(DRAWN_PATHS_MIN, appliedParams.rows),
  );
};

const setHistBinsMultiplier = (value: number): void => {
  if (!Number.isFinite(value)) return;
  const next = clamp(roundTo(value, 2), 1, 2);
  histBinsMultiplier.value = next;
};

// Draft text while a settings field is focused so typing is not clamped /
// reformatted on every keystroke (which made values "append" weirdly).
const settingsFieldDraft = ref<{ key: string; text: string } | null>(null);

const settingsFieldValue = (
  key: string,
  committed: number | string,
): string => {
  if (settingsFieldDraft.value?.key === key) {
    return settingsFieldDraft.value.text;
  }
  return String(committed);
};

const beginSettingsFieldEdit = (key: string, event: FocusEvent): void => {
  const input = event.target as HTMLInputElement;
  settingsFieldDraft.value = { key, text: input.value };
  // Replace existing value on the next keystroke instead of appending.
  requestAnimationFrame(() => {
    if (document.activeElement === input) input.select();
  });
};

const updateSettingsFieldDraft = (key: string, text: string): void => {
  settingsFieldDraft.value = { key, text };
};

const commitSettingsField = (
  key: string,
  commit: (value: number) => void,
): void => {
  if (settingsFieldDraft.value?.key !== key) return;
  const text = settingsFieldDraft.value.text.trim().replace(/,/g, "");
  settingsFieldDraft.value = null;
  if (
    text === "" ||
    text === "-" ||
    text === "+" ||
    text === "." ||
    text === "-." ||
    text === "+."
  ) {
    return;
  }
  const value = Number(text);
  if (!Number.isFinite(value)) return;
  commit(value);
};

const onSettingsFieldEnter = (event: KeyboardEvent): void => {
  (event.target as HTMLInputElement).blur();
};

const instrumentEditor = ref<HTMLDetailsElement | null>(null);

const handleSettingsPointerDown = (event: PointerEvent): void => {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const editor = instrumentEditor.value;
  if (editor?.open && !editor.contains(target) && !target.closest(".styledSelectMenu")) {
    editor.open = false;
  }
};

const handleSettingsKeydown = (event: KeyboardEvent): void => {
  if (event.key !== "Escape") return;
  settingsFieldDraft.value = null;
  const editor = instrumentEditor.value;
  if (editor?.open) {
    editor.open = false;
    editor.querySelector("summary")?.focus();
  }
};

const resetPathModel = (): void => {
  Object.assign(pathModel, defaultPathModelForUnderlying(underlying.value, appliedParams.T));
  marketSettings.value = { ...marketSettings.value, manual: undefined, profile: null };
};

const clampRows = (value: number): number => {
  const snapped = Math.round(value / ROWS_STEP) * ROWS_STEP;
  return clamp(snapped, ROWS_MIN, ROWS_MAX);
};

const applyRowsValue = (value: number): void => {
  const next = clampRows(value);
  if (pendingParams.rows === next && appliedParams.rows === next) return;
  pendingParams.rows = next;
  appliedParams.rows = next;
  regenerate();
};

const updateGuide = (payload: { mu: number; vol: number }): void => {
  guideMu.value = payload.mu;
  guideVol.value = payload.vol;
};
const parseExpiryToSeconds = (expiry?: string): number | null => {
  if (!expiry) return null;
  const parts = expiry.split(" ");
  if (parts.length < 3) return null;
  const [dayStr, monthStr, yearStr] = parts;
  const day = Number(dayStr);
  const year = Number(yearStr);
  if (!Number.isFinite(day) || !Number.isFinite(year)) return null;
  const monthIdx = new Date(`${monthStr} 1, 2000`).getMonth();
  if (!Number.isFinite(monthIdx)) return null;
  const fullYear = year < 100 ? 2000 + year : year;
  const date = new Date(Date.UTC(fullYear, monthIdx, day));
  return Math.floor(date.getTime() / 1000);
};

const asNumber = (value: unknown): number | null => {
  if (typeof value === "string") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  return null;
};

const extractTickerIV = (data: unknown): number | null => {
  if (!data || typeof data !== "object") return null;
  const record = data as Record<string, unknown>;
  const candidates = [
    record.iv_close,
    record.iv,
    record.mark_iv,
    record.implied_volatility,
  ];
  for (const candidate of candidates) {
    const value = asNumber(candidate);
    if (!Number.isFinite(value) || value <= 0) continue;
    return value > 3 ? value / 100 : value;
  }
  return null;
};

const extractTickerMark = (data: unknown): number | null => {
  if (!data || typeof data !== "object") return null;
  const record = data as Record<string, unknown>;
  const candidates = [
    record.mark_price_close,
    record.close,
    record.mark_price,
    record.mark,
    record.last,
  ];
  for (const candidate of candidates) {
    const value = asNumber(candidate);
    if (Number.isFinite(value)) return value;
  }
  return null;
};

type ResolvedInstrument = {
  instrument_name: string;
  index_name?: string;
  option_type?: "call" | "put";
  strike_price?: number;
  expiration_timestamp?: number;
  create_time?: number;
};

const monthMap: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

const parseInstrumentFromName = (name: string): ResolvedInstrument | null => {
  const match = name.match(/^[A-Z]+-(\d{2})([A-Z]{3})(\d{2})-(\d+)-([CP])$/);
  if (!match) return null;
  const [, dd, mmm, yy, strikeStr, cp] = match;
  const day = Number(dd);
  const month = monthMap[mmm.toLowerCase()];
  const year = 2000 + Number(yy);
  if (
    !Number.isFinite(day) ||
    !Number.isFinite(month) ||
    !Number.isFinite(year)
  )
    return null;
  const strike = Number(strikeStr);
  if (!Number.isFinite(strike)) return null;
  const expiration = Math.floor(Date.UTC(year, month, day, 8, 0, 0) / 1000);
  return {
    instrument_name: name,
    option_type: cp === "P" ? "put" : "call",
    strike_price: strike,
    expiration_timestamp: expiration,
  };
};

const parseTimestampToSeconds = (value: unknown): number | null => {
  if (typeof value === "number" && Number.isFinite(value)) {
    const num = Number(value);
    return num > 1e12 ? Math.floor(num / 1000) : Math.floor(num);
  }
  if (typeof value === "string") {
    const asNumber = Number(value);
    if (Number.isFinite(asNumber)) {
      return asNumber > 1e12
        ? Math.floor(asNumber / 1000)
        : Math.floor(asNumber);
    }
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return Math.floor(parsed / 1000);
  }
  return null;
};

const formatExpiryFromTs = (tsSeconds: number): string => {
  const date = new Date(tsSeconds * 1000);
  const day = String(date.getUTCDate()).padStart(2, "0");
  const month = date.toLocaleString("en-US", {
    month: "short",
    timeZone: "UTC",
  });
  const year = String(date.getUTCFullYear()).slice(-2);
  return `${day} ${month} ${year}`;
};

const normalizeInstrument = (
  instrument: ThalexInstrument,
): ResolvedInstrument | null => {
  if (!instrument?.instrument_name) return null;
  const indexName = instrument.index_name ?? instrument.underlying;
  const optionTypeRaw = instrument.option_type?.toLowerCase?.();
  const optionType =
    optionTypeRaw === "p" || optionTypeRaw === "put"
      ? "put"
      : optionTypeRaw === "c" || optionTypeRaw === "call"
        ? "call"
        : undefined;
  const strike = Number(instrument.strike_price);
  let expiration = Number(instrument.expiration_timestamp);
  const createTime = parseTimestampToSeconds(instrument.create_time);
  if (Number.isFinite(expiration) && expiration > 1e12) {
    expiration = Math.floor(expiration / 1000);
  }
  if (optionType && Number.isFinite(strike) && Number.isFinite(expiration)) {
    return {
      instrument_name: instrument.instrument_name,
      index_name: indexName,
      option_type: optionType,
      strike_price: strike,
      expiration_timestamp: expiration,
      create_time: createTime ?? undefined,
    };
  }
  const parsed = parseInstrumentFromName(instrument.instrument_name);
  if (!parsed) return null;
  return {
    ...parsed,
    index_name: indexName,
    create_time: createTime ?? undefined,
  };
};

const normalizedOptionInstruments = computed<ResolvedInstrument[]>(() =>
  instruments.value
    .map((instrument) => normalizeInstrument(instrument))
    .filter((instrument): instrument is ResolvedInstrument => !!instrument),
);

const optionLegs = computed(() =>
  positionLegs.value.filter((leg): leg is OptionLeg => leg.kind === "option"),
);

const isTickerRequested = (name: string): boolean =>
  requestedInstrumentNames.value.includes(name);

const MARK_RETRY_DELAY_MS = 1500;
const MARK_RETRY_MAX = 2;
const markFetchInFlight = new Set<string>();
const markRetryTimers = new Map<string, ReturnType<typeof setTimeout>>();
const markRetryAttempts = new Map<string, number>();

const clearMarkRetry = (name: string): void => {
  const timer = markRetryTimers.get(name);
  if (timer) {
    clearTimeout(timer);
    markRetryTimers.delete(name);
  }
  markRetryAttempts.delete(name);
};

const setTickerSnapshot = (name: string, ticker: unknown): void => {
  tickerByInstrument.value = {
    ...tickerByInstrument.value,
    [name]: { data: ticker, fetchedAt: Date.now() },
  };
};

const fetchMarkSnapshot = async (name: string): Promise<boolean> => {
  if (markFetchInFlight.has(name)) return false;
  markFetchInFlight.add(name);
  try {
    const ticker = await fetchLatestMarkPrice(name);
    if (!ticker) return false;
    if (!isTickerRequested(name)) return false;
    setTickerSnapshot(name, ticker);
    clearMarkRetry(name);
    return true;
  } catch (error) {
    console.warn("Failed to fetch ticker", name, error);
    return false;
  } finally {
    markFetchInFlight.delete(name);
  }
};

const scheduleMarkRetry = (name: string): void => {
  if (markRetryTimers.has(name)) return;
  const attempts = markRetryAttempts.get(name) ?? 0;
  if (attempts >= MARK_RETRY_MAX) return;
  markRetryAttempts.set(name, attempts + 1);
  const timer = setTimeout(async () => {
    markRetryTimers.delete(name);
    if (!isTickerRequested(name)) {
      markRetryAttempts.delete(name);
      return;
    }
    if (tickerByInstrument.value[name]) {
      clearMarkRetry(name);
      return;
    }
    const ok = await fetchMarkSnapshot(name);
    if (!ok) scheduleMarkRetry(name);
  }, MARK_RETRY_DELAY_MS);
  markRetryTimers.set(name, timer);
};

const resolveInstrumentForLeg = (leg: OptionLeg): ResolvedInstrument | null => {
  const expirySeconds = parseExpiryToSeconds(leg.expiry);
  if (!expirySeconds) return null;
  const strike = Number(leg.strike);
  if (!Number.isFinite(strike)) return null;
  const type = leg.optionType?.toLowerCase();

  const candidates = normalizedOptionInstruments.value.filter((instrument) => {
    if (type && instrument.option_type?.toLowerCase() !== type) return false;
    if (Number(instrument.strike_price) !== strike) return false;
    if (!Number.isFinite(Number(instrument.expiration_timestamp))) return false;
    const diff = Math.abs(
      Number(instrument.expiration_timestamp) - expirySeconds,
    );
    return diff <= 12 * 60 * 60;
  });

  return candidates[0] ?? null;
};

const selectedInstruments = computed(
  () =>
    optionLegs.value
      .map(resolveInstrumentForLeg)
      .filter(Boolean) as ResolvedInstrument[],
);

const requestedInstrumentNames = computed(() =>
  Array.from(
    new Set(
      selectedInstruments.value.map((instrument) => instrument.instrument_name),
    ),
  ),
);

const selectedTradeLegs = computed(() =>
  optionLegs.value
    .map((leg) => {
      const instrument = resolveInstrumentForLeg(leg);
      if (!instrument?.instrument_name) return null;
      const qty = Math.max(0, Number(leg.qty) || 0);
      if (!qty) return null;
      return {
        instrument,
        signedQty: leg.side === "sell" ? -qty : qty,
      };
    })
    .filter(
      (
        entry,
      ): entry is {
        instrument: ResolvedInstrument;
        signedQty: number;
      } => Boolean(entry),
    ),
);

const tradeExpirationForInstrument = (
  instrument: ResolvedInstrument,
): string | null => {
  const fromName = instrument.instrument_name.match(/^[A-Z]+-(\d{2}[A-Z]{3}\d{2})-/);
  if (fromName?.[1]) return fromName[1];
  const ts = Number(instrument.expiration_timestamp);
  if (!Number.isFinite(ts)) return null;
  return formatExpiryFromTs(ts).replace(/\s+/g, "").toUpperCase();
};

const thalexUrl = computed(() => {
  if (!selectedTradeLegs.value.length) return undefined;
  const firstInstrument = selectedTradeLegs.value[0].instrument;
  const underlyingName = firstInstrument.index_name ?? underlying.value;
  const expiration = tradeExpirationForInstrument(firstInstrument);
  if (!expiration) return undefined;

  let url = `https://thalex.com/exchange/options?underlying=${underlyingName}&expiration=${expiration}`;

  selectedTradeLegs.value.forEach(({ instrument, signedQty }, index) => {
    url += `&instruments[${index}][0]=${instrument.instrument_name}&instruments[${index}][1]=${signedQty}`;
  });

  return url;
});

const UNDERLYING_OPTIONS = [
  { value: "BTCUSD", label: "BTC" },
  { value: "ETHUSD", label: "ETH" },
] as const;
type UnderlyingValue = (typeof UNDERLYING_OPTIONS)[number]["value"];

const underlying = ref<UnderlyingValue>("BTCUSD");

// Keep the default displayed move at 5/10 points when quotes set the horizon.
// A user-selected vol-of-vol continues to use its own model parameter.
watch(() => appliedParams.T, (nextT, previousT) => {
  const previousDefault = defaultPathModelForUnderlying(underlying.value, previousT).volOfVol;
  const nextDefault = defaultPathModelForUnderlying(underlying.value, nextT).volOfVol;
  if (Math.abs(pathModel.volOfVol - previousDefault) < 1e-9) pathModel.volOfVol = nextDefault;
});

const resolvedIndexNames = computed<string[]>(() => [underlying.value]);

const switchUnderlying = (next: UnderlyingValue): void => {
  if (next === underlying.value) return;
  if (!UNDERLYING_OPTIONS.some((opt) => opt.value === next)) return;
  underlying.value = next;
  forwardController?.abort(); forwardSnapshot.value = null; marketSettings.value.profile = null; marketSettings.value.manual = undefined;
  Object.assign(pathModel, defaultPathModelForUnderlying(next, appliedParams.T));
  positionLegs.value = [];
  defaultTradeInitialized.value = false;
};

const extractIndexPrice = (data: unknown): number | null => {
  if (!data || typeof data !== "object") return null;
  const record = data as Record<string, unknown>;
  const candidates = [
    record.index_price_close,
    record.close,
    record.index_price,
    record.price,
  ];
  for (const candidate of candidates) {
    const value = asNumber(candidate);
    if (Number.isFinite(value)) return value;
  }
  return null;
};

const indexDisplay = computed(() => {
  const name = resolvedIndexNames.value[0];
  if (!name) return null;
  const snapshot = indexByName.value[name];
  if (!snapshot) return null;
  const price = extractIndexPrice(snapshot.data);
  if (!Number.isFinite(price)) return null;
  return {
    name,
    price: Number(price),
    fetchedAt: snapshot.fetchedAt,
  };
});

const indexPriceLabel = computed(() => indexDisplay.value
  ? new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(indexDisplay.value.price)
  : "—",
);

const activeIndexName = computed<string | null>(
  () => resolvedIndexNames.value[0] ?? null,
);
const activeIndexSnapshot = computed<{
  data: unknown;
  fetchedAt: number;
} | null>(() => {
  const name = activeIndexName.value;
  if (!name) return null;
  return indexByName.value[name] ?? null;
});

const defaultStraddleSpec = computed<{ strike: number; expiry: string } | null>(
  () => {
    const spot = Number(indexDisplay.value?.price);
    // Wait for a live index spot so ATM is selected from real market level.
    if (!Number.isFinite(spot) || spot <= 0) return null;

    const instrumentsForIndex = normalizedOptionInstruments.value.filter(
      (instrument) => {
        if (!activeIndexName.value) return true;
        return instrument.index_name === activeIndexName.value;
      },
    );
    const source = instrumentsForIndex.length
      ? instrumentsForIndex
      : normalizedOptionInstruments.value;
    if (!source.length) return null;

    let targetExpiryTs: number | null = null;
    let oldestCreate = Number.POSITIVE_INFINITY;
    for (const instrument of source) {
      const create = Number(instrument.create_time);
      const expiryTs = Number(instrument.expiration_timestamp);
      if (!Number.isFinite(create) || !Number.isFinite(expiryTs)) continue;
      if (create < oldestCreate) {
        oldestCreate = create;
        targetExpiryTs = expiryTs;
      }
    }
    if (!Number.isFinite(targetExpiryTs)) {
      const fallbackExpiries = source
        .map((instrument) => Number(instrument.expiration_timestamp))
        .filter((ts) => Number.isFinite(ts));
      if (!fallbackExpiries.length) return null;
      targetExpiryTs = Math.min(...fallbackExpiries);
    }
    if (!Number.isFinite(targetExpiryTs)) return null;

    const expiryInstruments = source.filter(
      (instrument) =>
        Number(instrument.expiration_timestamp) === targetExpiryTs,
    );
    const callStrikes = new Set<number>();
    const putStrikes = new Set<number>();
    for (const instrument of expiryInstruments) {
      const strike = Number(instrument.strike_price);
      if (!Number.isFinite(strike)) continue;
      if (instrument.option_type === "call") callStrikes.add(strike);
      if (instrument.option_type === "put") putStrikes.add(strike);
    }

    const strikes = Array.from(callStrikes).filter((strike) =>
      putStrikes.has(strike),
    );
    if (!strikes.length) {
      strikes.push(
        ...expiryInstruments
          .map((instrument) => Number(instrument.strike_price))
          .filter((strike) => Number.isFinite(strike)),
      );
    }
    if (!strikes.length) return null;

    let nearestStrike = strikes[0];
    let bestDistance = Math.abs(nearestStrike - spot);
    for (let i = 1; i < strikes.length; i += 1) {
      const strike = strikes[i];
      const distance = Math.abs(strike - spot);
      if (
        distance < bestDistance ||
        (distance === bestDistance && strike < nearestStrike)
      ) {
        nearestStrike = strike;
        bestDistance = distance;
      }
    }

    return {
      strike: nearestStrike,
      expiry: formatExpiryFromTs(Number(targetExpiryTs)),
    };
  },
);

const optionPricingByLegId = computed<Record<string, OptionPricingInput>>(
  () => {
    const map: Record<string, OptionPricingInput> = {};
    for (const leg of optionLegs.value) {
      const instrument = resolveInstrumentForLeg(leg);
      const tickerSnapshot =
        instrument?.instrument_name != null
          ? tickerByInstrument.value[instrument.instrument_name]
          : null;
      const expirationFromInstrument = Number(instrument?.expiration_timestamp);
      const expirationTs = Number.isFinite(expirationFromInstrument)
        ? expirationFromInstrument
        : parseExpiryToSeconds(leg.expiry);

      map[leg.id] = {
        iv: extractTickerIV(tickerSnapshot?.data),
        mark: extractTickerMark(tickerSnapshot?.data),
        expirationTs,
      };
    }
    return map;
  },
);

const instrumentSummary = computed(() => formatCombinationTitle(
  optionLegs.value.flatMap((leg) => {
    const expirationTs = optionPricingByLegId.value[leg.id]?.expirationTs;
    return expirationTs == null ? [] : [{
      expirationTs,
      strike: leg.strike,
      optionType: leg.optionType,
      signedQty: (leg.side === "sell" ? -1 : 1) * leg.qty,
    }];
  }),
  underlying.value === "BTCUSD" ? "Bitcoin" : "Ethereum",
));

const strategyStatsRow = computed(() => {
  const stats = strategyStats.value;
  if (!stats) return null;
  const breakEvens = (stats.breakEvenPrices ?? [])
    .slice(0, 2)
    .map((price) => formatPriceWithDecimal(price));
  return {
    expectedPnl: formatSignedPayoff(stats.meanPayoff),
    profitChance: formatProbability(stats.winRate),
    median: formatSignedPayoff(stats.medianPayoff),
    lowerBreakEven: breakEvens[0] ?? null,
    upperBreakEven: breakEvens.length > 1 ? breakEvens[breakEvens.length - 1] : null,
  };
});

watch(() => [marketSettings.value.shape, instruments.value.length, underlying.value], () => {
  if (marketSettings.value.shape === "forward" && instruments.value.length && !forwardSnapshot.value && !forwardLoading.value)
    refreshForwardCurve();
});
onUnmounted(() => forwardController?.abort());

const strategySimulationReady = computed(() => {
  if (marketSettings.value.shape === "forward" && !forwardSnapshot.value) return false;
  if (!defaultTradeInitialized.value) return false;
  if (optionLegs.value.length > 0 && instruments.value.length === 0) {
    return false;
  }
  return optionLegs.value.every((leg) => {
    const instrument = resolveInstrumentForLeg(leg);
    if (!instrument) return true;
    const snapshot = tickerByInstrument.value[instrument.instrument_name];
    const pricing = optionPricingByLegId.value[leg.id];
    return (
      snapshot != null &&
      Number.isFinite(pricing?.iv) &&
      Number(pricing?.iv) > 0 &&
      Number.isFinite(pricing?.mark)
    );
  });
});

const quoteValuationTs = computed<number>(() => {
  const fetchedAtMs: number[] = [];
  const indexFetchedAt = activeIndexSnapshot.value?.fetchedAt;
  if (Number.isFinite(indexFetchedAt)) {
    fetchedAtMs.push(Number(indexFetchedAt));
  }

  for (const name of requestedInstrumentNames.value) {
    const fetchedAt = tickerByInstrument.value[name]?.fetchedAt;
    if (Number.isFinite(fetchedAt)) {
      fetchedAtMs.push(Number(fetchedAt));
    }
  }

  if (!fetchedAtMs.length) {
    return Math.floor(Date.now() / 1000);
  }

  // Use the oldest available quote timestamp so all inputs are valued on the same as-of clock.
  return Math.floor(Math.min(...fetchedAtMs) / 1000);
});

const dayFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const hourFormat = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
const chartTimeTicks = computed(() => {
  const start = quoteValuationTs.value * 1000;
  const duration = appliedParams.T * 365.25 * 86_400_000;
  return Array.from({ length: 7 }, (_, index) => {
    const date = new Date(start + duration * index / 6);
    const endpoint = index === 0 || index === 6;
    if (duration < 3 * 86_400_000) {
      return endpoint ? `${dayFormat.format(date)} ${hourFormat.format(date)}` : hourFormat.format(date);
    }
    return dayFormat.format(date);
  });
});

const shortestExpiryDays = computed<number | null>(() => {
  const nowTs = Math.floor(Date.now() / 1000);
  const expiries = optionLegs.value
    .map((leg) => {
      const instrumentExpiry = Number(
        resolveInstrumentForLeg(leg)?.expiration_timestamp,
      );
      if (Number.isFinite(instrumentExpiry)) return instrumentExpiry;
      return parseExpiryToSeconds(leg.expiry);
    })
    .filter((ts): ts is number => Number.isFinite(ts) && ts > nowTs);
  if (!expiries.length) return null;
  const minTs = Math.min(...expiries);
  const days = Math.ceil((minTs - nowTs) / (24 * 60 * 60));
  return Math.max(1, days);
});

watch(
  () => indexDisplay.value?.price,
  (price) => {
    if (!Number.isFinite(price)) return;
    const next = Number(price);
    if (Math.abs(appliedParams.s0 - next) < 1e-9) return;
    pendingParams.s0 = next;
    appliedParams.s0 = next;
    regenerate();
  },
  { immediate: true },
);

watch(
  defaultStraddleSpec,
  (spec) => {
    if (defaultTradeInitialized.value || !spec) return;
    positionLegs.value = [
      {
        id: "leg-1",
        kind: "option",
        side: "buy",
        qty: 1,
        optionType: "call",
        strike: spec.strike,
        premium: 0,
        expiry: spec.expiry,
      },
      {
        id: "leg-2",
        kind: "option",
        side: "buy",
        qty: 1,
        optionType: "put",
        strike: spec.strike,
        premium: 0,
        expiry: spec.expiry,
      },
    ];
    defaultTradeInitialized.value = true;
  },
  { immediate: true },
);

watch(
  shortestExpiryDays,
  (minDays) => {
    if (!Number.isFinite(minDays) || minDays == null) return;
    const nextT = Number(minDays) / 365.25;
    const nextDt = nextT / simTimeSteps.value;
    if (
      Math.abs(appliedParams.T - nextT) < 1e-9 &&
      Math.abs(appliedParams.dt - nextDt) < 1e-12
    )
      return;
    pendingParams.T = nextT;
    appliedParams.T = nextT;
    if (Number.isFinite(nextDt) && nextDt > 0) {
      pendingParams.dt = nextDt;
      appliedParams.dt = nextDt;
    }
    regenerate();
  },
  { immediate: true },
);

watch(
  () => appliedParams.rows,
  (rows) => {
    if (cloudPathLimit.value > rows) {
      cloudPathLimit.value = clampInt(rows, DRAWN_PATHS_MIN, DRAWN_PATHS_MAX);
    }
  },
  { immediate: true },
);

onUnmounted(() => {
  document.removeEventListener("pointerdown", handleSettingsPointerDown);
  document.removeEventListener("keydown", handleSettingsKeydown);
  for (const timer of markRetryTimers.values()) {
    clearTimeout(timer);
  }
  markRetryTimers.clear();
  markRetryAttempts.clear();
  markFetchInFlight.clear();
});

onMounted(async () => {
  document.addEventListener("pointerdown", handleSettingsPointerDown);
  document.addEventListener("keydown", handleSettingsKeydown);
  try {
    instruments.value = await fetchInstruments();
  } catch (error) {
    console.error("Failed to load Thalex instruments", error);
  }
});

watch(
  requestedInstrumentNames,
  async (names) => {
    if (!names.length) {
      for (const name of Array.from(markRetryTimers.keys())) {
        clearMarkRetry(name);
      }
      return;
    }
    const active = new Set(names);
    for (const name of Array.from(markRetryTimers.keys())) {
      if (!active.has(name)) clearMarkRetry(name);
    }
    await Promise.all(
      names.map(async (name) => {
        if (tickerByInstrument.value[name]) return;
        const ok = await fetchMarkSnapshot(name);
        if (!ok) scheduleMarkRetry(name);
      }),
    );
  },
  { immediate: true },
);

watch(
  resolvedIndexNames,
  async (names) => {
    if (!names.length) return;
    const updates: Record<string, { data: unknown; fetchedAt: number }> = {
      ...indexByName.value,
    };
    await Promise.all(
      names.map(async (name) => {
        if (updates[name]) return;
        try {
          const indexPrice = await fetchLatestIndexPrice(name);
          if (indexPrice)
            updates[name] = { data: indexPrice, fetchedAt: Date.now() };
        } catch (error) {
          console.warn("Failed to fetch index price", name, error);
        }
      }),
    );
    indexByName.value = updates;
  },
  { immediate: true },
);
</script>

<template>
  <div class="settings-workspace">
  <main class="app-main">
    <header class="top-bar">
      <div class="top-bar-content">
        <div class="wordmark">Simulator</div>
        <div class="underlying-toggle" role="group" aria-label="Underlying">
          <button
            v-for="opt in UNDERLYING_OPTIONS"
            :key="opt.value"
            type="button"
            class="underlying-button"
            :class="{ 'underlying-button--active': underlying === opt.value }"
            @click="switchUnderlying(opt.value)"
          >
            {{ opt.label }}
          </button>
        </div>
        <details ref="instrumentEditor" class="instrument-dropdown">
          <summary :title="instrumentSummary">
            <span>{{ instrumentSummary }}</span>
          </summary>
          <section class="instrument-editor" aria-label="Edit position">
            <PositionBuilder
              v-model:legs="positionLegs"
              :spot="appliedParams.s0"
              :vol="appliedParams.vol"
              :T="appliedParams.T"
              :instruments="instruments"
              :tickerByInstrument="tickerByInstrument"
              :indexName="activeIndexName"
              :show-index-summary="false"
              :show-combination-title="false"
              :indexPrice="indexDisplay?.price ?? null"
              :indexFetchedAt="activeIndexSnapshot?.fetchedAt ?? null"
            />
          </section>
        </details>
        <div class="strategy-configure">
          <SettingsSidePanel target="#simulator-settings-dock" title="Simulation settings">
            <MarketAssumptions v-model="marketSettings" :asset="underlying.slice(0, 3)" :forward-available="true" :show-heading="false" :manual-defaults="effectiveMarketModel.manual">
              <template v-if="marketSettings.shape === 'forward'">
                <button class="market-action" type="button" :disabled="forwardLoading" @click="refreshForwardCurve">{{ forwardLoading ? 'Loading live curve…' : 'Refresh live curve' }}</button>
                <p v-if="forwardSnapshot">Captured {{ new Date(forwardSnapshot.asOf * 1000).toISOString() }} · {{ forwardSnapshot.nodes.length }} expiries.</p>
                <p v-if="forwardError" role="alert">{{ forwardError }}</p>
              </template>
            </MarketAssumptions>
            <button type="button" class="market-action" @click="resetPathModel">Reset path model</button>
            <div class="settings-section settings-section--graph">
              <div class="settings-section-heading">
                <span>Simulation and display</span>
              </div>
              <div class="settings-fields">
                <div class="sim-settings-row">
                  <span>Price scale</span>
                  <div class="price-scale-toggle" role="group" aria-label="Price scale">
                    <button
                      v-for="mode in (['linear', 'log'] as const)"
                      :key="mode"
                      type="button"
                      :class="{ 'is-active': priceScaleMode === mode }"
                      :aria-pressed="priceScaleMode === mode"
                      :title="mode === 'log' ? 'Equal percentage moves take equal vertical space' : 'Equal dollar moves take equal vertical space'"
                      @click="priceScaleMode = mode"
                    >{{ mode === 'log' ? 'Log' : 'Linear' }}</button>
                  </div>
                </div>
                <label class="sim-settings-row has-settings-tooltip" :data-tooltip="SETTINGS_TOOLTIPS.rows">
                  <span>Simulated paths</span>
                  <input
                    class="sim-settings-input"
                    type="text"
                    inputmode="numeric"
                    autocomplete="off"
                    :aria-description="SETTINGS_TOOLTIPS.rows"
                    :value="settingsFieldValue('rows', appliedParams.rows)"
                    @focus="beginSettingsFieldEdit('rows', $event)"
                    @input="updateSettingsFieldDraft('rows', ($event.target as HTMLInputElement).value)"
                    @blur="commitSettingsField('rows', applyRowsValue)"
                    @keydown.enter="onSettingsFieldEnter"
                  />
                </label>
                <label
                  class="sim-settings-row has-settings-tooltip"
                  :data-tooltip="SETTINGS_TOOLTIPS.timeSteps"
                >
                  <span>Time steps</span>
                  <input
                    class="sim-settings-input"
                    type="text"
                    inputmode="numeric"
                    autocomplete="off"
                    spellcheck="false"
                    :aria-description="SETTINGS_TOOLTIPS.timeSteps"
                    :value="
                      settingsFieldValue(
                        'timeSteps',
                        simTimeSteps,
                      )
                    "
                    @focus="beginSettingsFieldEdit('timeSteps', $event)"
                    @input="
                      updateSettingsFieldDraft(
                        'timeSteps',
                        ($event.target as HTMLInputElement).value,
                      )
                    "
                    @blur="
                      commitSettingsField('timeSteps', setSimTimeSteps)
                    "
                    @keydown.enter="onSettingsFieldEnter"
                  />
                </label>
                <label
                  class="sim-settings-row has-settings-tooltip"
                  :data-tooltip="SETTINGS_TOOLTIPS.pathLimit"
                >
                  <span>Paths drawn</span>
                  <input
                    class="sim-settings-input"
                    type="text"
                    inputmode="numeric"
                    autocomplete="off"
                    spellcheck="false"
                    :aria-description="SETTINGS_TOOLTIPS.pathLimit"
                    :value="
                      settingsFieldValue(
                        'pathLimit',
                        cloudPathLimit,
                      )
                    "
                    @focus="beginSettingsFieldEdit('pathLimit', $event)"
                    @input="
                      updateSettingsFieldDraft(
                        'pathLimit',
                        ($event.target as HTMLInputElement).value,
                      )
                    "
                    @blur="
                      commitSettingsField('pathLimit', setCloudPathLimit)
                    "
                    @keydown.enter="onSettingsFieldEnter"
                  />
                </label>
                <label
                  class="sim-settings-row has-settings-tooltip"
                  :data-tooltip="SETTINGS_TOOLTIPS.binsMultiplier"
                >
                  <span>Histogram bins</span>
                  <span class="settings-input-unit">
                    <i>×</i>
                    <input
                      class="sim-settings-input"
                      type="text"
                      inputmode="decimal"
                      autocomplete="off"
                      spellcheck="false"
                      :aria-description="SETTINGS_TOOLTIPS.binsMultiplier"
                      :value="
                        settingsFieldValue(
                          'binsMultiplier',
                          histBinsMultiplier,
                        )
                      "
                      @focus="beginSettingsFieldEdit('binsMultiplier', $event)"
                      @input="
                        updateSettingsFieldDraft(
                          'binsMultiplier',
                          ($event.target as HTMLInputElement).value,
                        )
                      "
                      @blur="
                        commitSettingsField(
                          'binsMultiplier',
                          setHistBinsMultiplier,
                        )
                      "
                      @keydown.enter="onSettingsFieldEnter"
                    />
                  </span>
                </label>
              </div>
            </div>
            <button class="market-action scenario-export" type="button" @click="exportScenario">Export scenario settings</button>
          </SettingsSidePanel>
        </div>
        <div class="chart-export-actions">
          <button
            class="chart-export-button"
            type="button"
            :disabled="exportInProgress"
            :title="exportError || 'Download screenshot as PNG'"
            aria-label="Download PNG"
            @click="handleSavePng()"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M12 3v12M8 11l4 4 4-4M5 20h14" />
            </svg>
          </button>
          <CopyChartButton class="chart-export-button" :disabled="exportInProgress" :render-png="handleSavePng" @error="reportExportError" />
          <span v-if="exportError" class="chart-export-error" role="status">{{ exportError }}</span>
        </div>
        <a
          v-if="thalexUrl"
          :href="thalexUrl"
          class="trade-thalex-button"
          target="_blank"
          rel="noopener"
        >
          Trade on Thalex
        </a>
      </div>
    </header>

    <div ref="workspaceRef" class="workspace-container">
      <div class="simulation-main" :style="strategyChartLayout">
        <div class="simulation-frame">
          <div class="histogram-switch" role="group" aria-label="Distribution view">
            <button
              v-for="option in histogramOptions"
              :key="option.value"
              type="button"
              :aria-label="option.description"
              :title="option.description"
              :aria-pressed="histogramMode === option.value"
              @click="histogramMode = option.value"
            >{{ option.label }}</button>
          </div>

          <div class="chart-inputs" role="group" aria-label="Simulation inputs" :style="{ '--chart-origin-y': `${chartOriginY}%` }">
            <label class="chart-meta-assumption chart-drift">
              <span class="chart-meta-key">Drift</span>
              <span class="chart-meta-edit-value">
                <input
                  class="chart-meta-input"
                  type="number"
                  :min="driftBounds.min * 100"
                  :max="driftBounds.max * 100"
                  step="0.1"
                  :value="guideMuPercent"
                  aria-label="Annual drift percentage"
                  @focus="selectNumericInput"
                  @change="
                    setMuPercentFromInput(
                      Number(($event.target as HTMLInputElement).value),
                    )
                  "
                  @keydown.enter="
                    ($event.currentTarget as HTMLInputElement).blur()
                  "
                />
                <span class="chart-meta-unit">%</span>
              </span>
            </label>
            <span class="chart-meta-index">
              <span class="chart-meta-key" :title="activeIndexName ?? underlying">Index</span>
              <span class="chart-meta-value">{{ indexPriceLabel }}</span>
            </span>
            <label class="chart-meta-assumption chart-volatility">
              <span class="chart-meta-key">Volatility</span>
              <span class="chart-meta-edit-value">
                <input
                  class="chart-meta-input"
                  type="number"
                  :min="volBounds.min * 100"
                  :max="volBounds.max * 100"
                  step="0.1"
                  :value="guideVolPercent"
                  aria-label="Annual volatility percentage"
                  @focus="selectNumericInput"
                  @change="
                    setVolPercentFromInput(
                      Number(($event.target as HTMLInputElement).value),
                    )
                  "
                  @keydown.enter="
                    ($event.currentTarget as HTMLInputElement).blur()
                  "
                />
                <span class="chart-meta-unit">%</span>
              </span>
            </label>
          </div>

          <section class="chart-section">
            <CloudChart
              v-if="strategySimulationReady"
              :market-model="effectiveMarketModel"
              :forward-nodes="forwardSnapshot?.nodes"
              :priceScale="priceScaleMode"
              :seed="seed"
              :params="appliedParams"
              :pathModel="pathModel"
              :valuationTs="quoteValuationTs"
              :samplePathLimit="cloudPathLimit"
              :muMin="driftBounds.min"
              :muMax="driftBounds.max"
              :volMin="volBounds.min"
              :volMax="volBounds.max"
              :hist-mode="histogramMode"
              :histogramOpacity="0.9"
              :colorMin="colorMinPercent / 100"
              :colorMax="colorMaxPercent / 100"
              :histBinsMultiplier="histBinsMultiplier"
              :legs="positionLegs"
              :optionPricingByLegId="optionPricingByLegId"
              @set-mu="setMuFromChart"
              @set-vol="setVolFromChart"
              @guide-update="updateGuide"
              @origin-y="chartOriginY = $event"
              @simulation-start="strategyRunning = true; strategyError = ''"
              @simulation-error="strategyError = $event; strategyRunning = false"
              @stats-update="strategyStats = $event; strategyRunning = false"
            />
            <div v-else class="strategy-chart-loading">
              Loading selected option quotes…
            </div>
          </section>

          <dl v-if="strategyStatsRow" class="headline-metrics" aria-label="Strategy outcome summary">
            <div class="headline-metric">
              <dt>Chance of profit</dt>
              <dd>{{ strategyStatsRow.profitChance }}</dd>
            </div>
            <div v-if="strategyStatsRow.upperBreakEven" class="headline-metric headline-metric--break-even">
              <dt>Upper break-even</dt>
              <dd>{{ strategyStatsRow.upperBreakEven }}</dd>
            </div>
            <div class="headline-metric headline-metric--expected">
              <dt>Expected P&amp;L</dt>
              <dd>{{ strategyStatsRow.expectedPnl }}</dd>
            </div>
            <div class="headline-metric">
              <dt>Median</dt>
              <dd>{{ strategyStatsRow.median }}</dd>
            </div>
            <div v-if="strategyStatsRow.lowerBreakEven" class="headline-metric headline-metric--break-even">
              <dt>{{ strategyStatsRow.upperBreakEven ? 'Lower break-even' : 'Break-even' }}</dt>
              <dd>{{ strategyStatsRow.lowerBreakEven }}</dd>
            </div>
          </dl>

          <ol v-if="strategySimulationReady" class="chart-time-axis" aria-label="Simulation timeline (UTC)">
            <li v-for="(label, index) in chartTimeTicks" :key="index">{{ label }}</li>
          </ol>
        </div>

        <p v-if="strategyError" class="simulation-status" role="alert">{{ strategyError }}</p>
        <p v-else-if="strategyRunning" class="simulation-status" role="status">Updating simulation…</p>

      </div>
    </div>
  </main>
  <div id="simulator-settings-dock" class="settings-dock"></div>
  </div>
</template>

<style scoped>
.simulation-status { color: #999; font-size: 11px; }
.market-action { color: #d3d5da; background: transparent; border: 0; padding: 3px 0; cursor: pointer; font: inherit; text-decoration: underline; text-underline-offset: 3px; }
.market-action:hover:not(:disabled) { color: #fff; }
.market-action:disabled { opacity: 0.6; cursor: default; }
.scenario-export { margin-top: 12px; }
:global(:root) {
  --color-bg: #0a0b0e;
  --color-surface: #131316;
  --color-surface-raised: #1a1a1f;
  --color-text: #e8eaed;
  --color-text-muted: #70767d;
  --color-accent: #7dd3fc;
  --color-border-subtle: rgba(255, 255, 255, 0.06);
  --color-border: rgba(255, 255, 255, 0.09);
  --color-border-strong: rgba(255, 255, 255, 0.2);
}

:global(body) {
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

.app-main {
  container-type: inline-size;
  container-name: simulator-workspace;
  /* One centered workspace for the editor and the complete chart group. */
  --workspace-max-width: 2200px;
  --text-primary: var(--color-text);
  --text-muted: var(--color-text-muted);
  display: flex;
  flex-direction: column;
  gap: 0;
  width: 100%;
  height: 100dvh;
  min-height: 0;
  background: var(--color-bg);
  font-family:
    "Helvetica Neue",
    Helvetica,
    -apple-system,
    sans-serif;
}

.app-main :deep(:focus-visible) {
  outline: none;
}

:deep(input),
:deep(textarea),
:deep(button) {
  font-family: inherit;
}

:deep(button) {
  appearance: none;
  border: none;
  border-radius: 0;
  padding: 0;
  font-weight: inherit;
  font-size: inherit;
  color: inherit;
  background: none;
  cursor: pointer;
  box-shadow: none;
}

.instrument-dropdown {
  flex: 1;
  min-width: 0;
}

.instrument-dropdown > summary {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 9px;
  min-height: 34px;
  padding-inline: 5px;
  color: #e8eaed;
  cursor: pointer;
  list-style: none;
}

.instrument-dropdown > summary::-webkit-details-marker {
  display: none;
}

.instrument-dropdown > summary > span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 500;
}

.instrument-dropdown > summary::after {
  content: "";
  flex: none;
  width: 5px;
  height: 5px;
  border-right: 1px solid #898e97;
  border-bottom: 1px solid #898e97;
  transform: translateY(-2px) rotate(45deg);
}

.instrument-dropdown[open] > summary::after {
  transform: translateY(2px) rotate(225deg);
}

.instrument-dropdown > summary:focus-visible {
  outline: 1px solid #898e97;
  outline-offset: 3px;
}

.instrument-editor {
  position: absolute;
  top: calc(100% + 6px);
  inset-inline: max(16px, calc((100% - 1180px) / 2));
  z-index: 1;
  padding: 0 12px;
  max-height: min(460px, 62dvh);
  overflow: auto;
  border: 1px solid var(--color-border-strong);
  border-radius: 6px;
  background: #131316;
  box-shadow: 0 8px 24px rgb(0 0 0 / 48%);
}

.strategy-configure {
  flex: none;
}

.top-bar {
  --top-control-height: 32px;
  position: relative;
  z-index: 40;
  width: 100%;
  border-bottom: 1px solid rgba(255, 255, 255, 0.06);
  flex-shrink: 0;
}

.top-bar-content {
  display: flex;
  align-items: center;
  width: 100%;
  height: 58px;
  margin: 0 auto;
  padding: 0 28px;
  gap: 20px;
}

.workspace-container {
  box-sizing: border-box;
  width: 100%;
  max-width: var(--workspace-max-width);
  margin: 0 auto;
  padding: 0 clamp(16px, 1.7vw, 36px) 16px;
  display: flex;
  flex: 1;
  min-height: 0;
}

.wordmark {
  font-size: 14px;
  font-weight: 600;
  color: var(--color-text);
}

.underlying-toggle {
  box-sizing: border-box;
  height: var(--top-control-height);
  display: inline-flex;
  align-items: center;
  overflow: hidden;
  padding: 0;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: transparent;
}

.underlying-button {
  box-sizing: border-box;
  height: 100%;
  background: transparent;
  color: var(--color-text-muted);
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  padding: 0 14px;
  border-radius: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.underlying-button + .underlying-button {
  border-left: 1px solid var(--color-border);
}

.underlying-button:hover:not(.underlying-button--active) {
  color: var(--color-text);
  background: var(--color-surface);
}

.underlying-button--active {
  background: var(--color-surface);
  color: var(--color-text);
  font-weight: 600;
}

.trade-thalex-button {
  box-sizing: border-box;
  height: var(--top-control-height);
  padding: 0 13px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: transparent;
  color: var(--color-text);
  font-size: 12px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 1;
  text-decoration: none;
  white-space: nowrap;
}

.trade-thalex-button:hover {
  border-color: var(--color-border-strong);
}

.simulation-main {
  --chart-label-color: #898e97;
  --chart-label-size: 11px;
  container-type: size;
  position: relative;
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  min-height: 0;
}

.simulation-frame {
  --input-rail-width: clamp(64px, 6cqw, 94px);
  --outcome-rail-width: clamp(96px, 8cqw, 116px);
  --frame-top: clamp(14px, 2.4vh, 30px);
  --frame-row-gap: 4px;
  --distribution-row-height: 28px;
  --timeline-row-height: 25px;
  --available-chart-height: max(180px, 100cqh - var(--frame-top) - var(--distribution-row-height) - var(--timeline-row-height) - 2 * var(--frame-row-gap));
  display: grid;
  flex: none;
  width: 100%;
  max-width: calc(var(--available-chart-height) * var(--chart-aspect-ratio) + var(--input-rail-width) + var(--outcome-rail-width));
  grid-template-columns: var(--input-rail-width) minmax(0, 1fr) var(--outcome-rail-width);
  grid-template-rows: var(--distribution-row-height) auto var(--timeline-row-height);
  grid-template-areas:
    ". distributions ."
    "inputs chart outcomes"
    ". timeline .";
  margin: var(--frame-top) auto 0;
  row-gap: var(--frame-row-gap);
}

.chart-inputs {
  grid-area: inputs;
  position: relative;
  font-size: 12px;
  line-height: 16px;
}

.chart-inputs > * {
  position: absolute;
  inset-inline-end: 0;
  top: var(--chart-origin-y, 50%);
  transform: translateY(-8px);
}

.chart-inputs > .chart-drift {
  top: calc(var(--chart-origin-y, 50%) - 50px);
}

.chart-inputs > .chart-volatility {
  top: calc(var(--chart-origin-y, 50%) + 50px);
}

.chart-inputs .chart-meta-index,
.chart-inputs .chart-meta-assumption {
  flex-direction: column-reverse;
  align-items: flex-end;
  gap: 3px;
  margin: 0;
}

.chart-meta-edit-value {
  display: inline-flex;
  align-items: baseline;
  font-variant-numeric: tabular-nums;
}

.chart-inputs .chart-meta-input {
  width: 7ch;
  padding: 1px 3px;
}

.chart-inputs .chart-meta-unit {
  margin-left: 0;
}

.chart-time-axis {
  grid-area: timeline;
  box-sizing: border-box;
  width: var(--time-axis-width);
  margin: 0 0 0 var(--chart-content-left);
  padding: 10px 0 0;
  display: flex;
  justify-content: space-between;
  list-style: none;
  border-top: 1px solid var(--color-border-subtle);
  color: var(--chart-label-color);
  font-size: var(--chart-label-size);
  line-height: 14px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.chart-time-axis li:last-child {
  color: #e8eaed;
}

.histogram-switch {
  --extra-gutter: max(0px, var(--cone-label-gutter) - var(--histogram-base-gap));
  grid-area: distributions;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  justify-items: center;
  align-items: center;
  width: max(228px, var(--histogram-width) - var(--extra-gutter));
  margin-inline-start: calc(var(--histogram-left) + (var(--histogram-width) + var(--extra-gutter)) / 2);
  transform: translateX(-50%);
}

.simulation-status {
  position: absolute;
  inset: 0 0 auto;
  z-index: 3;
  margin: 0;
  text-align: center;
}

.histogram-switch button {
  min-height: var(--distribution-row-height);
  padding: 2px 0;
  color: #898e97;
  font-size: 11px;
  white-space: nowrap;
  border-bottom: 1px solid transparent;
}

.histogram-switch button:hover,
.histogram-switch button[aria-pressed="true"] {
  color: #f1f2f5;
}

.histogram-switch button[aria-pressed="true"] {
  border-bottom-color: #727780;
}

.histogram-switch button:focus-visible {
  outline: 1px solid #898e97;
  outline-offset: 3px;
}

.headline-metrics {
  grid-area: outcomes;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  gap: clamp(12px, 2.4vh, 24px);
  margin: 0;
  padding-inline-start: clamp(8px, 1cqw, 14px);
  border-inline-start: 1px solid var(--color-border-subtle);
  font-variant-numeric: tabular-nums;
}

.headline-metric {
  display: flex;
  flex-direction: column-reverse;
  gap: 4px;
}

.headline-metric dt {
  color: #898e97;
  font-size: 11px;
}

.headline-metric dd {
  margin: 0;
  font-size: 12px;
  font-weight: 400;
  line-height: 1.2;
}

.headline-metric--expected dd {
  font-weight: 600;
}

.headline-metric--break-even {
  display: none;
}

.chart-meta-index {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  margin-right: 4px;
  flex-shrink: 0;
}

.chart-meta-key {
  color: #70767d;
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.5px;
}

.chart-meta-value {
  color: #e8eaed;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

.chart-meta-assumption {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  cursor: text;
}

.chart-meta-input {
  box-sizing: content-box;
  width: 46px;
  padding: 3px 4px;
  border: 1px solid transparent;
  border-radius: 4px;
  outline: 0;
  background: transparent;
  color: #e8eaed;
  font: inherit;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  text-align: right;
  appearance: textfield;
}

.chart-meta-assumption:hover .chart-meta-input,
.chart-meta-input:focus {
  border-color: rgba(255, 255, 255, 0.12);
  background: rgba(255, 255, 255, 0.05);
  color: #e8eaed;
}

.chart-meta-input::-webkit-inner-spin-button,
.chart-meta-input::-webkit-outer-spin-button {
  margin: 0;
  -webkit-appearance: none;
}

.chart-meta-unit {
  margin-left: -4px;
  color: #e8eaed;
  font-weight: 500;
}

.chart-export-actions {
  position: relative;
  display: flex;
  flex-shrink: 0;
  gap: 4px;
}

.chart-export-actions .chart-export-button {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  border-radius: 6px;
  color: #a4a8af;
}

.chart-export-actions .chart-export-button:hover:not(:disabled) {
  background: var(--color-surface);
  color: #f1f2f5;
}

.chart-export-actions .chart-export-button:focus-visible {
  outline: 1px solid #898e97;
  outline-offset: 2px;
}

.chart-export-button:disabled {
  opacity: 0.45;
}

.chart-export-error {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  width: max-content;
  max-width: 220px;
  padding: 8px 10px;
  border: 1px solid var(--color-border);
  border-radius: 6px;
  background: var(--color-surface);
  color: #e8eaed;
  font-size: 11px;
}

.settings-section {
  padding: 12px 1px 2px;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
}

.settings-section--graph {
  margin-top: 10px;
}

.settings-section-heading {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 9px;
}

.settings-section-heading > span {
  color: #d8dde5;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.02em;
  text-transform: uppercase;
}

.settings-section-heading small {
  color: #666d76;
  font-size: 8px;
  font-weight: 500;
}

.price-scale-toggle {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 3px;
  padding: 3px;
  border-radius: 7px;
  background: rgba(255, 255, 255, 0.055);
}

.price-scale-toggle button {
  height: 26px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: #777f89;
  font-size: 10px;
  font-weight: 600;
}

.price-scale-toggle button:hover {
  color: #d8dde5;
}

.price-scale-toggle button.is-active {
  background: rgba(255, 255, 255, 0.105);
  color: #e8eaed;
}

.has-settings-tooltip {
  position: relative;
}

.has-settings-tooltip::after {
  position: absolute;
  bottom: calc(100% + 6px);
  left: 0;
  z-index: 90;
  width: 224px;
  padding: 8px 9px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 6px;
  background: #15181e;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.42);
  color: #c9cfd8;
  content: attr(data-tooltip);
  font-size: 9px;
  font-style: normal;
  font-weight: 500;
  line-height: 1.45;
  letter-spacing: 0;
  text-align: left;
  text-transform: none;
  white-space: normal;
  pointer-events: none;
  opacity: 0;
  visibility: hidden;
  transform: translateY(3px);
  transition:
    opacity 100ms ease,
    transform 100ms ease,
    visibility 100ms ease;
}

.has-settings-tooltip:hover::after,
.has-settings-tooltip:focus-visible::after,
.has-settings-tooltip:focus-within::after {
  opacity: 1;
  visibility: visible;
  transform: translateY(0);
  transition-delay: 160ms;
}

.settings-fields {
  display: grid;
  gap: 7px;
  transition: opacity 120ms ease;
}

.sim-settings-row {
  display: grid;
  grid-template-columns: 1fr auto;
  align-items: center;
  column-gap: 10px;
  min-height: 28px;
  color: #969da7;
  font-size: 10px;
  font-weight: 500;
  letter-spacing: 0;
}

.sim-settings-row > span:first-child {
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
}

.sim-settings-row i {
  color: #666d76;
  font-size: 8px;
  font-style: normal;
  font-weight: 500;
}

.sim-settings-input {
  width: 84px;
  height: 28px;
  padding: 0 8px;
  border-radius: 5px;
  border: 1px solid rgba(255, 255, 255, 0.11);
  background: rgba(255, 255, 255, 0.045);
  color: #e5e9ef;
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  text-align: right;
  appearance: textfield;
  -moz-appearance: textfield;
}

.sim-settings-input:focus {
  border-color: rgba(255, 255, 255, 0.32);
  outline: none;
}

.sim-settings-input:disabled {
  cursor: default;
  color: #777e87;
}

.sim-settings-input::-webkit-inner-spin-button,
.sim-settings-input::-webkit-outer-spin-button {
  -webkit-appearance: none;
  margin: 0;
}

.settings-input-unit {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: 5px;
}

.chart-section {
  grid-area: chart;
  position: relative;
  width: 100%;
  min-height: 0;
  aspect-ratio: var(--chart-aspect-ratio);
  --chart-header-height: 0px;
}

.strategy-chart-loading {
  position: absolute;
  top: var(--chart-header-height);
  right: 0;
  bottom: 0;
  left: 0;
  display: grid;
  place-items: center;
  color: var(--text-muted);
  font-size: 10px;
}

@media (max-width: 900px) {
  .top-bar-content {
    padding: 0 16px;
    gap: 12px;
  }

  .workspace-container {
    padding-right: 16px;
    padding-left: 16px;
  }
}

@container simulator-workspace (max-width: 1100px) {
  .top-bar-content:has(.instrument-dropdown) {
    flex-wrap: wrap;
    min-height: 58px;
    height: auto;
    row-gap: 4px;
    padding-block: 8px 4px;
  }

  .instrument-dropdown {
    flex: 0 0 100%;
    order: 1;
  }
}

@container simulator-workspace (max-width: 720px) {
  .simulation-frame {
    max-width: none;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto var(--distribution-row-height) auto var(--timeline-row-height) auto;
    grid-template-areas: "inputs" "distributions" "chart" "timeline" "outcomes";
    row-gap: 12px;
    margin-top: 16px;
  }

  .chart-inputs {
    display: flex;
  }

  .chart-inputs > * {
    position: static;
    transform: none;
  }

  .histogram-switch {
    width: min(100%, 248px);
    margin-inline: auto;
    transform: none;
  }

  .chart-inputs,
  .headline-metrics {
    flex-direction: row;
    justify-content: space-evenly;
    align-items: baseline;
    gap: 10px 14px;
    border: 0;
    padding: 0;
  }

  .chart-inputs .chart-meta-index,
  .chart-inputs .chart-meta-assumption,
  .headline-metric {
    align-items: center;
  }

  .headline-metrics {
    flex-wrap: wrap;
    text-align: center;
  }

  .headline-metric--break-even {
    display: flex;
  }

  .chart-section :deep(.strategy-break-even-labels) {
    display: none;
  }

  .chart-time-axis li:nth-child(even) {
    display: none;
  }
}

@container simulator-workspace (max-width: 640px) {
  .top-bar-content {
    flex-wrap: wrap;
    height: auto;
    min-height: 58px;
    padding-top: 10px;
    padding-bottom: 10px;
  }

  .trade-thalex-button {
    margin-left: 0;
  }

  .workspace-container {
    padding-inline: 16px;
  }

}

</style>

<style>
body {
  font-family: "Helvetica Neue", Helvetica, -apple-system, sans-serif;
}
</style>
