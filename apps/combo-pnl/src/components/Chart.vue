<script setup>
import * as d3 from "d3";
import { computed, nextTick, onMounted, onUnmounted, ref, useId, watch } from "vue";
import { snapTradeWindow } from "../trade-window.js";
import { copyChartToClipboard, exportChartToPng } from "../../../../lib/export-png.js";

const props = defineProps({
  indexData: { type: Array, default: () => [] },
  observationData: { type: Array, default: () => [] },
  timeRangeTs: { type: Array, default: null },
  comboData: { type: Array, default: () => [] },
  hedgeTrades: { type: Array, default: () => [] },
  hedgeEnabled: { type: Boolean, default: false },
  hedgeReady: { type: Boolean, default: false },
  showHigherOrderGreeks: { type: Boolean, default: false },
  optionInstrumentName: { type: String, default: "" },
  loading: { type: Boolean, default: false },
  lowerMode: { type: String, default: "mark" },
});
const emit = defineEmits([
  "update:timeAnchorTs",
  "update:timeRangeTs",
  "update:lowerMode",
]);

const svgRef = ref(null);
const chartWidth = ref(0);
const tooltip = ref(null);
const tooltipRef = ref(null);
const tooltipId = useId();
let tooltipTarget = null;
let chartObserver;
const SVG_FONT_FAMILY =
  '"Helvetica Neue", Helvetica, Arial, sans-serif';
const CHART_COLORS = Object.freeze({
  primaryText: "#ffffff",
  secondaryText: "#d7dae4",
  axisText: "#898e97",
  index: "#ffe4e8",
  positive: "#32e68a",
  negative: "#ff5c6c",
  gammaTheta: "#ff3b8d",
  vega: "#ffa45f",
  vanna: "#2dd4bf",
  charm: "#a3e635",
  vomma: "#ff8a3d",
  total: "#f4f6fb",
  residual: "#71ddff",
  delta: "#149dff",
  hedgeRealized: "#3ce8a0",
  hedgeUnrealized: "#ffb52e",
});

let brushedDomain = null;
let hiddenDetailSeriesKeys = new Set();
let lastEmittedTimeAnchorTs = null;
let lastEmittedTimeRangeKey = null;

const layout = {
  width: 1200,
  headerHeight: 46,
  plotHeight: 276,
  markPlotInset: 14,
  legendPlotInset: 48,
  panelGap: 34,
  margin: { top: 14, bottom: 46 },
};

const BOTTOM_MODE_OPTIONS = [
  { key: "mark", label: "Mark" },
  { key: "greeks", label: "Greeks P&L" },
  { key: "hedge", label: "Hedge P&L" },
];
const visibleModes = computed(() => BOTTOM_MODE_OPTIONS.filter(mode => mode.key !== "hedge" || props.hedgeEnabled));
// Reserve enough room for the HTML controls even when the SVG scales down.
const panelGap = computed(() => chartWidth.value > 0
  ? Math.max(layout.panelGap, Math.ceil(32 * layout.width / chartWidth.value))
  : layout.panelGap);
const endpointFontSize = computed(() => Math.max(12, Math.min(42,
  Math.round(10 * layout.width / (chartWidth.value || layout.width)),
)));
const sideMargin = computed(() => Math.max(76, Math.ceil(endpointFontSize.value * 4.5)));
const timeTickCount = computed(() => {
  const plotWidth = (layout.width - 2 * sideMargin.value) * (chartWidth.value || layout.width) / layout.width;
  return plotWidth < 480 ? 2 : 3;
});
const panelHeight = layout.margin.top + layout.plotHeight + layout.margin.bottom;
const bottomPanelY = computed(() => layout.headerHeight + panelHeight + panelGap.value);
// Leave room for the lower legends so switching modes keeps the chart frame stable.
const svgHeight = computed(() => bottomPanelY.value + panelHeight + layout.legendPlotInset);
const lowerToolbarTop = computed(() => `${100 * (bottomPanelY.value - panelGap.value / 2) / svgHeight.value}%`);

const DETAIL_SERIES_ORDER = [
  {
    key: "gammaTheta",
    label: "Gamma + Theta",
    color: CHART_COLORS.gammaTheta,
    strokeWidth: 1.15,
    areaOpacity: 0,
  },
  {
    key: "vega",
    label: "Vega",
    color: CHART_COLORS.vega,
    strokeWidth: 1.15,
    areaOpacity: 0,
  },
  {
    key: "vanna",
    label: "Vanna",
    color: CHART_COLORS.vanna,
    strokeWidth: 1.15,
    areaOpacity: 0,
  },
  {
    key: "charm",
    label: "Charm",
    color: CHART_COLORS.charm,
    strokeWidth: 1.15,
    areaOpacity: 0,
  },
  {
    key: "vomma",
    label: "Volga",
    color: CHART_COLORS.vomma,
    strokeWidth: 1.15,
    areaOpacity: 0,
  },
  {
    key: "total",
    label: "Total",
    color: CHART_COLORS.total,
    strokeWidth: 1.3,
    strokeDasharray: null,
    areaOpacity: 0,
  },
  {
    key: "residual",
    label: "Residual",
    color: CHART_COLORS.residual,
    strokeWidth: 1.15,
    areaOpacity: 0,
  },
  {
    key: "delta",
    label: "Delta (Net)",
    color: CHART_COLORS.delta,
    strokeWidth: 1.35,
    areaOpacity: 0.4,
  },
];
const DETAIL_SERIES_CONFIG = DETAIL_SERIES_ORDER.map((series) => ({ ...series }));
const HIGHER_ORDER_GREEK_KEYS = new Set(["vanna", "charm", "vomma"]);

const normalizeComboPoints = (rows, useHedgedMark = false) =>
  (rows || [])
    .map((row) => {
      const ts = Number(row?.ts);
      const date =
        row?.date instanceof Date ? row.date : new Date(Number(row?.ts) * 1000);
      if (
        !Number.isFinite(ts) ||
        !(date instanceof Date) ||
        Number.isNaN(date.getTime())
      ) {
        return null;
      }
      const optionMarkClose = Number(row?.mark_price_close ?? NaN);
      const hedgedMarkClose = Number(row?.hedged_mark_price_close ?? NaN);
      return {
        ts,
        date,
        mark_price_close:
          useHedgedMark && Number.isFinite(hedgedMarkClose)
            ? hedgedMarkClose
            : optionMarkClose,
        option_mark_price_close: optionMarkClose,
        hedged_mark_price_close: hedgedMarkClose,
        index_price_close: Number(row?.index_price_close),
        iv_close: Number.isFinite(row?.iv_close) ? Number(row.iv_close) : NaN,
        iv_eff_close: Number.isFinite(row?.iv_eff_close)
          ? Number(row.iv_eff_close)
          : Number.isFinite(row?.iv_close)
            ? Number(row.iv_close)
            : NaN,
        combined_gamma: Number.isFinite(row?.combined_gamma)
          ? Number(row.combined_gamma)
          : NaN,
        PL: Number(row?.PL),
        delta_PL: Number(row?.delta_PL),
        gamma_theta_PL: Number(row?.gamma_theta_PL),
        vega_PL: Number(row?.vega_PL),
        vanna_PL: Number(row?.vanna_PL),
        charm_PL: Number(row?.charm_PL),
        vomma_PL: Number(row?.vomma_PL),
        residual_PL: Number(row?.residual_PL),
        hedge_PL: Number(row?.hedge_PL),
        hedge_cumulative_PL: Number(row?.hedge_cumulative_PL ?? NaN),
        hedge_realized_cumulative: Number(row?.hedge_realized_cumulative),
        hedge_unrealized: Number(row?.hedge_unrealized),
        hedge_fill: row?.hedge_fill ?? null,
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.ts - b.ts);

const normalizeSeriesPoints = (rows, valueKey = "value") =>
  (rows || [])
    .map((row) => {
      const ts = Number(row?.ts);
      const date =
        row?.date instanceof Date ? row.date : new Date(Number(row?.ts) * 1000);
      const value = Number(row?.[valueKey]);
      if (
        !Number.isFinite(ts) ||
        !(date instanceof Date) ||
        Number.isNaN(date.getTime()) ||
        !Number.isFinite(value)
      ) {
        return null;
      }
      return { ts, date, value };
    })
    .filter(Boolean)
    .sort((a, b) => a.ts - b.ts);

const buildMarkTrendSegments = (points, baselineMark) => {
  const validPoints = (points || []).filter(
    (point) =>
      point?.date instanceof Date &&
      !Number.isNaN(point.date.getTime()) &&
      Number.isFinite(point.mark_price_close),
  );
  if (validPoints.length < 2) return [];

  const segments = [];
  const appendSegment = (color, segmentPoints) => {
    if (!segmentPoints || segmentPoints.length < 2) return;
    const last = segments[segments.length - 1];
    if (last && last.color === color) {
      const merged = [...last.points];
      const firstNew = segmentPoints[0];
      const lastExisting = merged[merged.length - 1];
      const sameFirst =
        lastExisting?.date?.getTime?.() === firstNew?.date?.getTime?.() &&
        lastExisting?.mark_price_close === firstNew?.mark_price_close;
      merged.push(...(sameFirst ? segmentPoints.slice(1) : segmentPoints));
      last.points = merged;
      return;
    }
    segments.push({ color, points: segmentPoints });
  };

  const colorForPoint = (point) =>
    point.mark_price_close > baselineMark
      ? CHART_COLORS.positive
      : CHART_COLORS.negative;

  for (let i = 0; i < validPoints.length - 1; i += 1) {
    const start = validPoints[i];
    const end = validPoints[i + 1];
    const startColor = colorForPoint(start);
    const endColor = colorForPoint(end);

    if (
      startColor === endColor ||
      end.mark_price_close === start.mark_price_close
    ) {
      appendSegment(startColor, [start, end]);
      continue;
    }

    const ratio =
      (baselineMark - start.mark_price_close) /
      (end.mark_price_close - start.mark_price_close);
    const clampedRatio = Math.max(0, Math.min(1, ratio));
    const startMs = start.date.getTime();
    const endMs = end.date.getTime();
    const crossMs = startMs + (endMs - startMs) * clampedRatio;
    const crossPoint = {
      ...start,
      date: new Date(crossMs),
      mark_price_close: baselineMark,
    };

    appendSegment(startColor, [start, crossPoint]);
    appendSegment(endColor, [crossPoint, end]);
  }

  return segments;
};

const formatDate = d3.utcFormat("%d %b %y %H:%M");
const formatBoundaryPrice = d3.format("$,.2f");
const formatEndpointPrice = d3.format("$,.0f");
const formatSignedPnl = d3.format("+$,.2f");
const formatShortPnl = d3.format("+$,.0f");
const formatCompactPnl = d3.format("+$.3~s");
const formatEndpointDate = d3.utcFormat("%-d %b %H:%M");
const formatRoi = (pnl, initialMark) => {
  const roi = pnl / Math.abs(initialMark);
  return Number.isFinite(initialMark) && Number.isFinite(roi) ? d3.format("+.2%")(roi) : null;
};
const formatAxisDay = d3.utcFormat("%-d %b");
const formatAxisMonth = d3.utcFormat("%b %y");

function hideTooltip() {
  tooltipTarget?.removeAttribute("aria-describedby");
  tooltipTarget = null;
  tooltip.value = null;
}

async function showTooltip(target, content) {
  hideTooltip();
  tooltipTarget = target;
  target.setAttribute("aria-describedby", tooltipId);
  tooltip.value = content;
  await nextTick();
  if (target !== tooltipTarget || !tooltipRef.value) return;

  const gap = 8;
  const anchor = target.getBoundingClientRect();
  const box = tooltipRef.value;
  box.style.left = `${Math.max(gap, Math.min(anchor.left, window.innerWidth - box.offsetWidth - gap))}px`;
  const below = anchor.bottom + gap;
  const top = below + box.offsetHeight <= window.innerHeight - gap
    ? below
    : anchor.top - gap - box.offsetHeight;
  box.style.top = `${Math.max(gap, Math.min(top, window.innerHeight - box.offsetHeight - gap))}px`;
  box.style.visibility = "visible";
}

function attachTooltip(selection, describe) {
  selection
    .attr("tabindex", 0)
    .classed("chart-tooltip-target", true)
    .on("pointerenter.tooltip focus.tooltip", (event, datum) => {
      showTooltip(event.currentTarget, describe(datum));
    })
    .on("pointerleave.tooltip blur.tooltip", (event) => {
      if (event.currentTarget === tooltipTarget) hideTooltip();
    })
    .on("keydown.tooltip", (event) => {
      if (event.key === "Escape") hideTooltip();
    });
}

function drawTimeAxis(group, x, baseline) {
  const ticks = x.ticks(timeTickCount.value).filter(time => +time === +d3.utcDay.floor(time));
  const format = ticks.some(time => time.getUTCDate() !== 1) ? formatAxisDay : formatAxisMonth;
  group.append("g")
    .attr("class", "chart-time-axis")
    .attr("fill", CHART_COLORS.axisText)
    .attr("font-size", endpointFontSize.value * .9)
    .attr("text-anchor", "middle")
    .selectAll("text")
    .data(ticks)
    .join("text")
    .attr("x", x)
    .attr("y", baseline + Math.max(15, endpointFontSize.value))
    .text(format)
    .call(attachTooltip, time => ({ title: `${formatDate(time)} UTC` }));
}

function drawSeriesEndpoints(group, points, { x, y, value, caption = "", endOutcome = null }) {
  const first = points[0];
  const last = points.at(-1);
  if (!first) return;
  const annotations = [{ point: first, side: "start" }];
  if (last !== first) annotations.push({ point: last, side: "end" });
  const fontSize = endpointFontSize.value;
  const labels = group.append("g").attr("class", "series-endpoints");
  annotations.forEach(({ point, side }) => {
    const start = side === "start";
    const outcome = start ? null : endOutcome;
    const note = start ? caption : outcome?.caption;
    const px = x(point.date);
    const py = y(value(point));
    const labelX = px + (start ? -1 : 1) * Math.max(8, fontSize * 0.45);
    labels.append("circle")
      .attr("cx", px).attr("cy", py).attr("r", Math.max(2.4, fontSize * .15))
      .attr("fill", start ? CHART_COLORS.secondaryText : CHART_COLORS.primaryText)
      .attr("pointer-events", "none");
    const text = labels.append("text")
      .attr("class", "series-endpoint")
      .attr("data-side", side)
      .attr("x", labelX).attr("y", py + fontSize * 0.32)
      .attr("text-anchor", start ? "end" : "start")
      .attr("fill", CHART_COLORS.primaryText)
      .attr("font-size", fontSize);
    text.append("tspan").text(formatEndpointPrice(value(point)));
    if (note) {
      text.append("tspan")
        .attr("x", labelX).attr("dy", fontSize * 1.25)
        .attr("class", outcome ? "mark-pnl" : null)
        .attr("fill", outcome?.color ?? CHART_COLORS.axisText)
        .attr("font-size", fontSize * (outcome ? .9 : .78))
        .text(note);
    }
    text.call(attachTooltip, () => ({
      title: outcome?.title ?? formatBoundaryPrice(value(point)),
      detail: `${formatDate(point.date)} UTC`,
      rows: outcome?.rows,
    }));
  });
}

function markOutcome(first, last, hedged) {
  const initialMark = first.option_mark_price_close;
  const markChange = last.option_mark_price_close - initialMark;
  const hedgePnl = hedged ? last.hedge_cumulative_PL : 0;
  // The replay starts with an empty ledger. Include entry execution costs in P&L.
  const pnl = markChange + hedgePnl;
  if (!Number.isFinite(pnl)) return null;

  const visiblePnl = Math.abs(pnl) >= 1000 ? formatCompactPnl(pnl)
    : Math.abs(pnl) >= 1 ? formatShortPnl(pnl)
      : pnl === 0 ? formatEndpointPrice(0) : formatSignedPnl(pnl);
  const rows = [
    { label: "Entry mark", value: formatBoundaryPrice(initialMark) },
    { label: "Exit mark", value: formatBoundaryPrice(last.option_mark_price_close) },
  ];
  if (hedged) {
    rows.push(
      { label: "Option mark change", value: formatSignedPnl(markChange) },
      { label: "Hedge P&L after costs", value: formatSignedPnl(hedgePnl) },
    );
  }
  rows.push({ label: hedged ? "Total P&L" : "Mark change", value: pnl === 0 ? formatBoundaryPrice(0) : formatSignedPnl(pnl) });
  const roi = formatRoi(pnl, initialMark);
  if (roi) rows.push({ label: "ROI on entry mark", value: roi });
  return {
    title: hedged ? "Hedged P&L" : "Mark P&L",
    caption: `Δ ${visiblePnl}`,
    color: pnl > 0 ? CHART_COLORS.positive : pnl < 0 ? CHART_COLORS.negative : CHART_COLORS.primaryText,
    rows,
  };
}

function truncateCanvasText(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let truncated = `${text}...`;
  while (truncated.length > 4 && ctx.measureText(truncated).width > maxWidth) {
    truncated = `${truncated.slice(0, -4)}...`;
  }
  return truncated;
}

function splitPositionTitle(title) {
  const matches = title.match(/[+-][^\s]+\s+[^\s]+/g);
  return matches?.length ? matches : [title];
}

function buildExportTitleLines({ ctx, title, maxWidth, maxLines = 2 }) {
  const lines = [];
  const pieces = splitPositionTitle(title);

  let current = "";
  for (const piece of pieces) {
    const next = current ? `${current} ${piece}` : piece;
    if (ctx.measureText(next).width <= maxWidth || !current) {
      current = next;
      continue;
    }
    lines.push(current);
    current = piece;
    if (lines.length === maxLines) break;
  }
  if (current && lines.length < maxLines) lines.push(current);

  if (lines.length) {
    lines[lines.length - 1] = truncateCanvasText(
      ctx,
      lines[lines.length - 1],
      maxWidth,
    );
  }

  return lines;
}

function drawExportPageTitle({ ctx, width, padding, pageTitle }) {
  const title = String(pageTitle || "").trim();
  if (!title) return;

  const maxWidth = width + padding * 2 - 48;
  const [positionTitle = "", subtitle = ""] = title
    .split(/\n+/)
    .map((line) => line.trim());

  ctx.save();
  ctx.fillStyle = "#fff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `600 16px ${SVG_FONT_FAMILY}`;

  const lines = buildExportTitleLines({
    ctx,
    title: positionTitle,
    maxWidth,
  });
  const lineHeight = 19;
  const hasSubtitle = Boolean(subtitle);
  const startY = lines.length > 1 || hasSubtitle ? 18 : 32;
  lines.forEach((line, index) => {
    ctx.fillText(line, width / 2 + padding, startY + index * lineHeight);
  });
  if (hasSubtitle) {
    ctx.fillStyle = CHART_COLORS.secondaryText;
    ctx.font = `400 13px ${SVG_FONT_FAMILY}`;
    ctx.fillText(
      truncateCanvasText(ctx, subtitle, maxWidth),
      width / 2 + padding,
      startY + lines.length * lineHeight,
    );
  }
  ctx.restore();
}

function pngOptions({
  filename = "combo-pnl.png",
  scale = 4,
  padding = 24,
  pageTitle = "",
} = {}) {
  const exportPadding = String(pageTitle || "").trim()
    ? Math.max(padding, 82)
    : padding;

  return {
    element: svgRef.value,
    filename,
    scale,
    padding: exportPadding,
    prepareSvgClone: (clone) => {
      clone.querySelectorAll("[data-export-exclude]").forEach((node) => node.remove());
    },
    drawBefore: ({ ctx, width, padding: resolvedPadding }) => {
      drawExportPageTitle({
        ctx,
        width,
        padding: resolvedPadding,
        pageTitle,
      });
    },
  };
}

defineExpose({
  exportPng: (options) => exportChartToPng(pngOptions(options)),
  copyImage: (options) => copyChartToClipboard(pngOptions(options)),
});

const isHiddenSeries = (key) => hiddenDetailSeriesKeys.has(key);

const toggleDetailSeries = (key) => {
  if (!key) return;
  if (hiddenDetailSeriesKeys.has(key)) {
    hiddenDetailSeriesKeys.delete(key);
  } else {
    hiddenDetailSeriesKeys.add(key);
  }
  render();
};

const emitTimeAnchorIfChanged = (
  indexPoints,
  domain = null,
  emitRange = false,
) => {
  const points = Array.isArray(indexPoints) ? indexPoints : [];
  if (!points.length) {
    if (lastEmittedTimeAnchorTs !== null) {
      emit("update:timeAnchorTs", null);
      lastEmittedTimeAnchorTs = null;
    }
    if (emitRange && lastEmittedTimeRangeKey !== null) {
      emit("update:timeRangeTs", null);
      lastEmittedTimeRangeKey = null;
    }
    return;
  }

  const observations = props.observationData.length ? props.observationData : points;
  const nextRange = domain ? snapTradeWindow(observations, domain.map(date => date.getTime() / 1000)) : null;
  const nextAnchorTs = nextRange?.[0] ?? observations[0]?.ts ?? null;
  if (nextAnchorTs !== lastEmittedTimeAnchorTs) {
    emit("update:timeAnchorTs", nextAnchorTs);
    lastEmittedTimeAnchorTs = nextAnchorTs;
  }
  if (emitRange) {
    const nextRangeKey = nextRange?.join(":") ?? null;
    if (nextRangeKey !== lastEmittedTimeRangeKey) {
      emit("update:timeRangeTs", nextRange);
      lastEmittedTimeRangeKey = nextRangeKey;
    }
  }
};

const render = () => {
  const svgEl = svgRef.value;
  if (!svgEl) return;
  hideTooltip();

  brushedDomain = props.timeRangeTs?.map(ts => new Date(ts * 1000)) ?? null;
  lastEmittedTimeRangeKey = props.timeRangeTs?.join(":") ?? null;

  const index = normalizeSeriesPoints(props.indexData, "index_price_close");
  const combo = normalizeComboPoints(props.comboData, props.hedgeReady);
  const executions = (props.hedgeTrades.length
    ? props.hedgeTrades.map(fill => ({ date: new Date((fill.barTs ?? fill.time) * 1000), hedge_fill: fill }))
    : combo.filter(point => point.hedge_fill))
    .filter(point => Number.isFinite(point.date.getTime()) && Number.isFinite(point.hedge_fill?.price) && point.hedge_fill.price > 0);

  const margin = sideMargin.value;
  const innerWidth = layout.width - 2 * margin;
  const lowerPlotTop = props.lowerMode === "mark" ? layout.markPlotInset : layout.legendPlotInset;
  const lowerPlotBottom = lowerPlotTop + layout.plotHeight;
  const lowerPlotCenter = (lowerPlotTop + lowerPlotBottom) / 2;
  const totalHeight = svgHeight.value;
  const topPanelY = layout.headerHeight;

  const svg = d3
    .select(svgRef.value)
    .attr("viewBox", `0 0 ${layout.width} ${totalHeight}`)
    .attr("width", "100%")
    .style("display", "block")
    .style("height", "auto")
    .style("font-family", SVG_FONT_FAMILY)
    .attr("role", "group")
    .attr("aria-label", props.hedgeReady
      ? "Index price and combination analytics. Green circles mark hedge buys; red circles mark hedge sells."
      : "Index price and combination analytics.");

  svg.selectAll("*").remove();
  svg
    .append("rect")
    .attr("x", 0)
    .attr("y", 0)
    .attr("width", layout.width)
    .attr("height", totalHeight)
    .attr("fill", "#000");

  if (!index.length) {
    emitTimeAnchorIfChanged([], null, true);
    if (props.loading) return;
    svg
      .append("text")
      .attr("x", layout.width / 2)
      .attr("y", totalHeight / 2)
      .attr("text-anchor", "middle")
      .attr("fill", CHART_COLORS.secondaryText)
      .style("font-size", "14px")
      .text("No data for this range.");
    return;
  }

  const xDomain = d3.extent(index, (point) => point.date);
  const yDomain = d3.extent([
    ...index.map(point => point.value),
    ...(props.hedgeReady ? executions.filter(point => point.date >= xDomain[0] && point.date <= xDomain[1]).map(point => point.hedge_fill.price) : []),
  ]);

  const xTop = d3.scaleUtc().domain(xDomain).range([0, innerWidth]);
  const yTop = d3
    .scaleLinear()
    .domain(yDomain)
    .nice()
    .range([layout.plotHeight, 0]);

  const topGroup = svg
    .append("g")
    .attr(
      "transform",
      `translate(${margin},${topPanelY + layout.margin.top})`,
    );

  drawTimeAxis(topGroup, xTop, layout.plotHeight);

  const topLine = d3
    .line()
    .x((point) => xTop(point.date))
    .y((point) => yTop(point.value))
    .curve(d3.curveMonotoneX);

  topGroup
    .append("path")
    .datum(index)
    .attr("fill", "none")
    .attr("stroke", CHART_COLORS.index)
    .attr("stroke-width", 1.5)
    .attr("d", topLine);

  const bottomPanelGroup = svg
    .append("g")
    .attr("transform", `translate(0,${bottomPanelY.value})`);

  const drawBottom = (domain = null, isBrushPreview = false) => {
    bottomPanelGroup.selectAll("*").remove();

    const domainStart = domain?.[0] ?? xDomain?.[0];
    const domainEnd = domain?.[1] ?? xDomain?.[1];

    const comboFiltered = combo
      .filter((point) => point.date >= domainStart && point.date <= domainEnd)
      .sort((a, b) => a.date - b.date);

    const plotGroup = bottomPanelGroup
      .append("g")
      .attr(
        "transform",
        `translate(${margin},${layout.margin.top})`,
      );

    if (!comboFiltered.length || (props.lowerMode === "hedge" && !props.hedgeReady)) {
      if (props.loading) return;
      const emptyMessageByMode = {
        mark: "No mark data in selected range",
        greeks: "No Greeks P&L data in selected range",
        hedge: "No hedge P&L data in selected range",
      };
      plotGroup
        .append("text")
        .attr("x", innerWidth / 2)
        .attr("y", lowerPlotCenter)
        .attr("text-anchor", "middle")
        .attr("fill", CHART_COLORS.secondaryText)
        .style("font-size", "10px")
        .text(emptyMessageByMode[props.lowerMode] || "No data in selected range");
      return;
    }

    if (props.lowerMode === "mark") {
      const markPoints = comboFiltered.filter(point => Number.isFinite(point.mark_price_close));
      if (!markPoints.length) {
        plotGroup
          .append("text")
          .attr("x", innerWidth / 2)
          .attr("y", lowerPlotCenter)
          .attr("text-anchor", "middle")
          .attr("fill", CHART_COLORS.secondaryText)
          .style("font-size", "10px")
          .text("No mark data in selected range");
        return;
      }

      const xBottom = d3
        .scaleUtc()
        .domain(d3.extent(markPoints, (point) => point.date))
        .range([0, innerWidth]);
      const [minMark, maxMark] = d3.extent(
        markPoints,
        (point) => point.mark_price_close,
      );
      let yMin = Number.isFinite(minMark) ? minMark : 0;
      let yMax = Number.isFinite(maxMark) ? maxMark : 0;
      if (yMin === yMax) {
        const pad = yMin === 0 ? 1 : Math.abs(yMin) * 0.05;
        yMin -= pad;
        yMax += pad;
      }
      const yPad = Math.max((yMax - yMin) * 0.08, 1);
      const yBottom = d3
        .scaleLinear()
        .domain([yMin - yPad, yMax + yPad])
        .nice()
        .range([lowerPlotBottom, lowerPlotTop]);

      drawTimeAxis(plotGroup, xBottom, lowerPlotBottom);

      const initialMark = Number(markPoints[0]?.option_mark_price_close);
      const baselineMark = Number.isFinite(initialMark) ? initialMark : 0;

      const gradientIdSuffix = Math.random().toString(36).slice(2, 9);
      const gradientAboveId = `mark-above-${gradientIdSuffix}`;
      const gradientBelowId = `mark-below-${gradientIdSuffix}`;
      const defs = bottomPanelGroup.append("defs");

      const gradientAbove = defs
        .append("linearGradient")
        .attr("id", gradientAboveId)
        .attr("x1", "0%")
        .attr("x2", "0%")
        .attr("y1", "0%")
        .attr("y2", "100%");
      gradientAbove
        .append("stop")
        .attr("offset", "0%")
        .attr("stop-color", CHART_COLORS.positive)
        .attr("stop-opacity", 0.42);
      gradientAbove
        .append("stop")
        .attr("offset", "55%")
        .attr("stop-color", CHART_COLORS.positive)
        .attr("stop-opacity", 0.22);
      gradientAbove
        .append("stop")
        .attr("offset", "100%")
        .attr("stop-color", CHART_COLORS.positive)
        .attr("stop-opacity", 0.06);

      const gradientBelow = defs
        .append("linearGradient")
        .attr("id", gradientBelowId)
        .attr("x1", "0%")
        .attr("x2", "0%")
        .attr("y1", "0%")
        .attr("y2", "100%");
      gradientBelow
        .append("stop")
        .attr("offset", "0%")
        .attr("stop-color", CHART_COLORS.negative)
        .attr("stop-opacity", 0.06);
      gradientBelow
        .append("stop")
        .attr("offset", "45%")
        .attr("stop-color", CHART_COLORS.negative)
        .attr("stop-opacity", 0.22);
      gradientBelow
        .append("stop")
        .attr("offset", "100%")
        .attr("stop-color", CHART_COLORS.negative)
        .attr("stop-opacity", 0.42);

      const areaAbove = d3
        .area()
        .x((point) => xBottom(point.date))
        .y0(yBottom(baselineMark))
        .y1((point) => yBottom(point.mark_price_close))
        .curve(d3.curveMonotoneX)
        .defined(
          (point) =>
            Number.isFinite(point.mark_price_close) &&
            point.mark_price_close >= baselineMark,
        );

      const areaBelow = d3
        .area()
        .x((point) => xBottom(point.date))
        .y0(yBottom(baselineMark))
        .y1((point) => yBottom(point.mark_price_close))
        .curve(d3.curveMonotoneX)
        .defined(
          (point) =>
            Number.isFinite(point.mark_price_close) &&
            point.mark_price_close < baselineMark,
        );

      const line = d3
        .line()
        .x((point) => xBottom(point.date))
        .y((point) => yBottom(point.mark_price_close))
        .curve(d3.curveMonotoneX)
        .defined((point) => Number.isFinite(point.mark_price_close));
      const lineSegments = buildMarkTrendSegments(markPoints, baselineMark);

      plotGroup
        .append("path")
        .datum(markPoints)
        .attr("fill", `url(#${gradientAboveId})`)
        .attr("stroke", "none")
        .attr("d", areaAbove);

      plotGroup
        .append("path")
        .datum(markPoints)
        .attr("fill", `url(#${gradientBelowId})`)
        .attr("stroke", "none")
        .attr("d", areaBelow);

      plotGroup
        .append("g")
        .selectAll("path.mark-trend-line")
        .data(lineSegments)
        .join("path")
        .attr("class", "mark-trend-line")
        .attr("fill", "none")
        .attr("stroke", (segment) => segment.color)
        .attr("stroke-width", 1.5)
        .attr("stroke-linecap", "round")
        .attr("stroke-linejoin", "round")
        .attr("d", (segment) => line(segment.points));

      drawSeriesEndpoints(plotGroup, markPoints, {
        x: xBottom, y: yBottom, value: point => point.mark_price_close,
        // While dragging, the displayed hedge history still belongs to the last committed range.
        endOutcome: props.hedgeReady && isBrushPreview
          ? null
          : markOutcome(markPoints[0], markPoints.at(-1), props.hedgeReady),
      });

      return;
    }

    if (props.lowerMode === "hedge") {
      const hedgePoints = comboFiltered.map((point) => {
        const realized = Number.isFinite(point.hedge_realized_cumulative)
          ? point.hedge_realized_cumulative
          : 0;
        const unrealized = Number.isFinite(point.hedge_unrealized)
          ? point.hedge_unrealized
          : 0;
        const total = Number.isFinite(point.hedge_cumulative_PL)
          ? point.hedge_cumulative_PL
          : realized + unrealized;
        return {
          date: point.date,
          realized,
          unrealized,
          total,
        };
      });
      // The replay already starts with a fresh ledger at trade entry. Rebasing
      // against an older hedge would hide entry costs and inherit old exposure.
      const rebasedHedgePoints = hedgePoints;

      const xBottom = d3
        .scaleUtc()
        .domain(d3.extent(rebasedHedgePoints, (point) => point.date))
        .range([0, innerWidth]);
      const yValues = rebasedHedgePoints.flatMap((point) => [
        point.realized,
        point.unrealized,
        point.total,
      ]);
      let yMin = Math.min(0, ...yValues);
      let yMax = Math.max(0, ...yValues);
      if (yMin === yMax) {
        const pad = yMin === 0 ? 0.0001 : Math.abs(yMin) * 0.1;
        yMin -= pad;
        yMax += pad;
      }
      const yBottom = d3
        .scaleLinear()
        .domain([yMin, yMax])
        .nice()
        .range([lowerPlotBottom, lowerPlotTop]);

      drawTimeAxis(plotGroup, xBottom, lowerPlotBottom);

      const line = d3
        .line()
        .x((point) => xBottom(point.date))
        .y((point) => yBottom(point.value))
        .curve(d3.curveMonotoneX);

      const hedgeSeries = [
        {
          key: "realized",
          label: "Realized",
          color: CHART_COLORS.hedgeRealized,
          strokeDasharray: null,
          values: rebasedHedgePoints.map((point) => ({
            date: point.date,
            value: point.realized,
          })),
        },
        {
          key: "unrealized",
          label: "Unrealized",
          color: CHART_COLORS.hedgeUnrealized,
          strokeDasharray: null,
          values: rebasedHedgePoints.map((point) => ({
            date: point.date,
            value: point.unrealized,
          })),
        },
        {
          key: "total",
          label: "Total",
          color: CHART_COLORS.total,
          strokeDasharray: null,
          values: rebasedHedgePoints.map((point) => ({
            date: point.date,
            value: point.total,
          })),
        },
      ];

      plotGroup
        .append("g")
        .selectAll("path.hedge-line")
        .data(hedgeSeries)
        .join("path")
        .attr("class", "hedge-line")
        .attr("fill", "none")
        .attr("stroke", (series) => series.color)
        .attr("stroke-width", 1.35)
        .attr("stroke-linecap", "round")
        .attr("stroke-linejoin", "round")
        .attr("stroke-dasharray", (series) => series.strokeDasharray)
        .attr("d", (series) => line(series.values));

      drawSeriesEndpoints(plotGroup, rebasedHedgePoints, {
        x: xBottom, y: yBottom, value: point => point.total,
      });

      const legendLineLength = 18;
      const legendLabelOffset = 6;
      const legendColGap = 120;
      const legendTextMaxWidth = 84;
      const legendItemWidth =
        legendLineLength + legendLabelOffset + legendTextMaxWidth;
      const legendTotalWidth = 2 * legendColGap + legendItemWidth;
      const legendX = layout.width - margin - legendTotalWidth;
      const legendY = 16;

      const legendGroup = bottomPanelGroup
        .append("g")
        .attr("transform", `translate(${legendX},${legendY})`);

      const legendItems = legendGroup
        .selectAll("g.hedge-legend-item")
        .data(hedgeSeries)
        .join("g")
        .attr("class", "hedge-legend-item")
        .attr("transform", (_d, i) => `translate(${i * legendColGap},0)`);

      legendItems
        .append("line")
        .attr("x1", 0)
        .attr("y1", 0)
        .attr("x2", legendLineLength)
        .attr("y2", 0)
        .attr("stroke", (d) => d.color)
        .attr("stroke-width", 1.35)
        .attr("stroke-dasharray", (d) => d.strokeDasharray)
        .attr("stroke-linecap", "round");

      legendItems
        .append("text")
        .attr("x", legendLineLength + legendLabelOffset)
        .attr("y", 3)
        .attr("fill", CHART_COLORS.secondaryText)
        .style("font-size", "11px")
        .style("font-family", SVG_FONT_FAMILY)
        .style("font-weight", 500)
        .text((d) => d.label);

      return;
    }

    const cumulative = {
      total: 0,
      delta: 0,
      gammaTheta: 0,
      vega: 0,
      vanna: 0,
      charm: 0,
      vomma: 0,
      residual: 0,
    };
    const seriesByKey = {
      total: [],
      delta: [],
      gammaTheta: [],
      vega: [],
      vanna: [],
      charm: [],
      vomma: [],
      residual: [],
    };

    comboFiltered.forEach((point, indexPoint) => {
      const date = point.date;
      if (indexPoint === 0) {
        const entryHedgePnl = Number.isFinite(point.hedge_cumulative_PL) ? point.hedge_cumulative_PL : 0;
        cumulative.total = entryHedgePnl;
        cumulative.delta = entryHedgePnl;
        seriesByKey.total.push({ date, value: entryHedgePnl });
        seriesByKey.delta.push({ date, value: entryHedgePnl });
        seriesByKey.gammaTheta.push({ date, value: 0 });
        seriesByKey.vega.push({ date, value: 0 });
        seriesByKey.vanna.push({ date, value: 0 });
        seriesByKey.charm.push({ date, value: 0 });
        seriesByKey.vomma.push({ date, value: 0 });
        seriesByKey.residual.push({ date, value: 0 });
        return;
      }

      const optionDeltaPL = Number.isFinite(point.delta_PL) ? point.delta_PL : 0;
      const optionGammaThetaPL = Number.isFinite(point.gamma_theta_PL)
        ? point.gamma_theta_PL
        : 0;
      const hedgePL = Number.isFinite(point.hedge_PL) ? point.hedge_PL : 0;
      const deltaPL = optionDeltaPL + hedgePL;
      const gammaThetaPL = optionGammaThetaPL;
      const vegaPL = Number.isFinite(point.vega_PL) ? point.vega_PL : 0;
      const vannaPL = Number.isFinite(point.vanna_PL) ? point.vanna_PL : 0;
      const charmPL = Number.isFinite(point.charm_PL) ? point.charm_PL : 0;
      const vommaPL = Number.isFinite(point.vomma_PL) ? point.vomma_PL : 0;
      const residualPL = Number.isFinite(point.residual_PL)
        ? point.residual_PL
        : 0;
      const totalPL = Number.isFinite(point.PL)
        ? point.PL
        : deltaPL +
          gammaThetaPL +
          vegaPL +
          vannaPL +
          charmPL +
          vommaPL +
          residualPL;

      cumulative.delta += deltaPL;
      cumulative.gammaTheta += gammaThetaPL;
      cumulative.vega += vegaPL;
      cumulative.vanna += vannaPL;
      cumulative.charm += charmPL;
      cumulative.vomma += vommaPL;
      cumulative.residual += residualPL;
      cumulative.total += totalPL;

      seriesByKey.total.push({ date, value: cumulative.total });
      seriesByKey.delta.push({ date, value: cumulative.delta });
      seriesByKey.gammaTheta.push({ date, value: cumulative.gammaTheta });
      seriesByKey.vega.push({ date, value: cumulative.vega });
      seriesByKey.vanna.push({ date, value: cumulative.vanna });
      seriesByKey.charm.push({ date, value: cumulative.charm });
      seriesByKey.vomma.push({ date, value: cumulative.vomma });
      seriesByKey.residual.push({ date, value: cumulative.residual });
    });

    const detailSeriesConfig = props.showHigherOrderGreeks
      ? DETAIL_SERIES_CONFIG
      : DETAIL_SERIES_CONFIG.filter(
          (series) => !HIGHER_ORDER_GREEK_KEYS.has(series.key),
        );
    const seriesList = detailSeriesConfig.map((series) => ({
      ...series,
      values: seriesByKey[series.key] || [],
    }));
    const visibleSeries = seriesList.filter((series) => !isHiddenSeries(series.key));
    const seriesPoints = visibleSeries.flatMap((series) =>
      (series.values || []).filter(
        (point) =>
          point?.date instanceof Date &&
          !Number.isNaN(point.date.getTime()) &&
          Number.isFinite(point.value),
      ),
    );

    if (!seriesPoints.length) {
      plotGroup
        .append("text")
        .attr("x", innerWidth / 2)
        .attr("y", lowerPlotCenter)
        .attr("text-anchor", "middle")
        .attr("fill", CHART_COLORS.secondaryText)
        .style("font-size", "10px")
        .text("No Greeks P&L data in selected range");
      return;
    }

    const xBottom = d3
      .scaleUtc()
      .domain(d3.extent(comboFiltered, (point) => point.date))
      .range([0, innerWidth]);
    let yMin = Math.min(0, ...seriesPoints.map((point) => point.value));
    let yMax = Math.max(0, ...seriesPoints.map((point) => point.value));
    if (yMin === yMax) {
      const pad = yMin === 0 ? 0.0001 : Math.abs(yMin) * 0.1;
      yMin -= pad;
      yMax += pad;
    }

    const yBottom = d3
      .scaleLinear()
      .domain([yMin, yMax])
      .nice()
      .range([lowerPlotBottom, lowerPlotTop]);

    drawTimeAxis(plotGroup, xBottom, lowerPlotBottom);

    const line = d3
      .line()
      .x((point) => xBottom(point.date))
      .y((point) => yBottom(point.value))
      .curve(d3.curveMonotoneX);

    const deltaSeries = seriesList.find((series) => series.key === "delta");
    const deltaPoints = (deltaSeries?.values || []).filter(
      (point) =>
        point?.date instanceof Date &&
        !Number.isNaN(point.date.getTime()) &&
        Number.isFinite(point.value),
    );
    const deltaGradientId = `delta-area-${Math.random().toString(36).slice(2, 9)}`;
    const deltaDefs = bottomPanelGroup.append("defs");
    const deltaGradient = deltaDefs
      .append("linearGradient")
      .attr("id", deltaGradientId)
      .attr("x1", "0%")
      .attr("x2", "0%")
      .attr("y1", "0%")
      .attr("y2", "100%");
    const deltaColor = deltaSeries?.color || CHART_COLORS.delta;
    deltaGradient
      .append("stop")
      .attr("offset", "0%")
      .attr("stop-color", deltaColor)
      .attr("stop-opacity", 0.52);
    deltaGradient
      .append("stop")
      .attr("offset", "55%")
      .attr("stop-color", deltaColor)
      .attr("stop-opacity", 0.3);
    deltaGradient
      .append("stop")
      .attr("offset", "100%")
      .attr("stop-color", deltaColor)
      .attr("stop-opacity", 0.1);

    const deltaArea = d3
      .area()
      .x((point) => xBottom(point.date))
      .y0(yBottom(0))
      .y1((point) => yBottom(point.value))
      .curve(d3.curveMonotoneX);
    if (!isHiddenSeries("delta") && deltaPoints.length > 1) {
      plotGroup
        .append("path")
        .datum(deltaPoints)
        .attr("fill", `url(#${deltaGradientId})`)
        .attr("stroke", "none")
        .attr("d", deltaArea);
    }

    const lineSeries = seriesList.map((series) => ({
      ...series,
      points: (series.values || []).filter(
        (point) =>
          point?.date instanceof Date &&
          !Number.isNaN(point.date.getTime()) &&
          Number.isFinite(point.value),
      ),
    }));

    plotGroup
      .append("g")
      .selectAll("path.greeks-line")
      .data(lineSeries)
      .join("path")
      .attr("class", "greeks-line")
      .attr("fill", "none")
      .attr("stroke", (series) => series.color)
      .attr("stroke-width", (series) => series.strokeWidth || 1)
      .attr("stroke-linecap", "round")
      .attr("stroke-linejoin", "round")
      .attr("stroke-dasharray", (series) => series.strokeDasharray)
      .attr("stroke-opacity", 0.95)
      .attr("display", (series) => (!isHiddenSeries(series.key) ? null : "none"))
      .attr("d", (series) => line(series.points));

    if (!isHiddenSeries("total")) {
      const roi = formatRoi(cumulative.total, comboFiltered[0]?.option_mark_price_close);
      drawSeriesEndpoints(plotGroup, seriesByKey.total, {
        x: xBottom, y: yBottom, value: point => point.value,
        endOutcome: roi ? {
          title: `Total P&L · ${formatBoundaryPrice(cumulative.total)}`,
          rows: [{ label: "ROI on entry mark", value: roi }],
        } : null,
      });
    }

    const legendLineLength = 18;
    const legendLabelOffset = 6;
    const legendRowGap = 20;
    const legendColGap = 130;
    const legendCols = 3;
    const legendTextMaxWidth = 84;
    const legendItemWidth =
      legendLineLength + legendLabelOffset + legendTextMaxWidth;
    const legendTotalWidth = (legendCols - 1) * legendColGap + legendItemWidth;
    const legendX = layout.width - margin - legendTotalWidth;
    const legendY = 16;

    const legendGroup = bottomPanelGroup
      .append("g")
      .attr("transform", `translate(${legendX},${legendY})`);

    const legendItems = legendGroup
      .selectAll("g.detail-legend-item")
      .data(seriesList)
      .join((enter) => {
        const item = enter.append("g").attr("class", "detail-legend-item");
        item.append("line").attr("stroke-linecap", "round");
        item.append("text");
        return item;
      });

    legendItems.attr("transform", (_d, i) => {
      const col = i % legendCols;
      const row = Math.floor(i / legendCols);
      return `translate(${col * legendColGap},${row * legendRowGap})`;
    });

    legendItems
      .select("line")
      .attr("x1", 0)
      .attr("y1", 0)
      .attr("x2", legendLineLength)
      .attr("y2", 0)
      .attr("stroke", (d) => d.color)
      .attr("stroke-width", (d) => d.strokeWidth || 1.1)
      .attr("stroke-dasharray", (d) => d.strokeDasharray)
      .attr("stroke-opacity", (d) => (isHiddenSeries(d.key) ? 0.28 : 1));

    legendItems
      .select("text")
      .attr("x", legendLineLength + legendLabelOffset)
      .attr("y", 3)
      .attr("fill", CHART_COLORS.secondaryText)
      .style("font-size", "11px")
      .style("font-family", SVG_FONT_FAMILY)
      .style("font-weight", 500)
      .text((d) => d.label)
      .attr("fill-opacity", (d) => (isHiddenSeries(d.key) ? 0.45 : 1));

    legendItems
      .attr("role", "button")
      .style("cursor", "pointer")
      .attr("opacity", (d) => (isHiddenSeries(d.key) ? 0.6 : 1))
      .on("click", (event, d) => {
        event.stopPropagation();
        toggleDetailSeries(d.key);
      });
  };

  const brush = d3
    .brushX()
    .extent([
      [0, 0],
      [innerWidth, layout.plotHeight],
    ])
    .filter((event) => !event.ctrlKey && !event.button && event.detail < 2)
    .on("brush", (event) => {
      if (!event.sourceEvent) return;
      hideTooltip();
      const domain = event.selection?.map(xTop.invert) ?? null;
      drawTradeSpotlight(domain);
      drawBottom(domain, true);
    })
    .on("end", (event) => {
      if (!event.sourceEvent) return;
      const domain = event.selection?.map(xTop.invert) ?? null;
      // Restore the outcome even if the drag snapped back to the same range.
      drawBottom(brushedDomain);
      emitTimeAnchorIfChanged(index, domain, true);
    });

  const brushGroup = topGroup.append("g").attr("class", "brush").attr("data-export-exclude", "");
  brushGroup.call(brush);
  // The trade is the bright area; the brush itself must not darken it.
  brushGroup.selectAll(".selection").attr("fill", "transparent").attr("stroke", "none");
  // Keep the resize hit areas without drawing vertical bars over the chart.
  brushGroup.selectAll(".handle").attr("fill", "transparent").attr("stroke", "none");
  brushGroup.on("dblclick", () => {
    brushGroup.call(brush.move, null);
    emitTimeAnchorIfChanged(index, null, true);
  });
  if (brushedDomain) brushGroup.call(brush.move, brushedDomain.map(xTop));

  if (props.hedgeReady) {
    // History points use bar-start timestamps. Place each execution on the
    // corresponding closing-price observation, and show its actual fill time.
    const hedgeTrades = executions.filter((point) => {
      const fill = point.hedge_fill;
      return fill && Number.isFinite(fill.amount) && fill.amount !== 0 &&
        Number.isFinite(fill.price) && fill.price > 0 && Number.isFinite(fill.time) &&
        point.date >= xDomain[0] && point.date <= xDomain[1];
    });
    const asset = props.optionInstrumentName.replace(/USD$/, "");
    const fillTime = d3.utcFormat("%Y-%m-%d %H:%M:%S UTC");
    topGroup.append("g")
      .attr("class", "hedge-trades")
      .selectAll("circle")
      .data(hedgeTrades)
      .join("circle")
      .attr("class", "hedge-trade-dot")
      .attr("data-side", (point) => point.hedge_fill.amount > 0 ? "buy" : "sell")
      .attr("aria-label", (point) => point.hedge_fill.amount > 0 ? "Hedge buy" : "Hedge sell")
      .attr("cx", (point) => xTop(point.date))
      .attr("cy", (point) => yTop(point.hedge_fill.price))
      .attr("r", 4.5)
      .attr("fill", (point) => point.hedge_fill.amount > 0 ? CHART_COLORS.positive : CHART_COLORS.negative)
      .attr("stroke", "#000")
      .attr("stroke-width", .8)
      .call(attachTooltip, (point) => {
        const fill = point.hedge_fill;
        return {
          title: `${fill.amount > 0 ? "Buy" : "Sell"} ${d3.format(".6~f")(Math.abs(fill.amount))} ${asset}`,
          detail: fillTime(new Date(fill.time * 1000)),
          rows: [
            { label: "Fill price", value: formatBoundaryPrice(fill.price) },
            { label: "Trigger", value: fill.reason },
          ],
        };
      });

    const legend = svg.append("g")
      .attr("class", "hedge-trade-legend");
    [{ label: "Hedge buy", color: CHART_COLORS.positive },
      { label: "Hedge sell", color: CHART_COLORS.negative }].forEach((item, i) => {
      legend.append("circle").attr("cx", i * 100).attr("cy", 0).attr("r", 4).attr("fill", item.color);
      legend.append("text").attr("x", i * 100 + 9).attr("y", 3)
        .attr("fill", CHART_COLORS.secondaryText).style("font-size", "10px").text(item.label);
    });
    const legendBounds = legend.node().getBBox?.();
    const legendCenter = legendBounds?.width ? legendBounds.x + legendBounds.width / 2 : 80;
    legend.attr("transform", `translate(${layout.width / 2 - legendCenter},20)`);
  }

  const tradeBackground = topGroup.insert("rect", ":first-child")
    .attr("class", "trade-window-background").attr("pointer-events", "none")
    .attr("y", 0).attr("height", layout.plotHeight).attr("fill", "#202020")
    .attr("display", "none");
  const spotlight = topGroup.append("g").attr("class", "trade-window-spotlight").attr("pointer-events", "none");
  const boundaryPrices = new Map((props.observationData.length ? props.observationData : index)
    .map(point => [Number(point.ts), Number(point.index_price_close ?? point.value)]));
  const indexEndpoints = topGroup.append("g");
  drawSeriesEndpoints(indexEndpoints, index, {
    x: xTop, y: yTop, value: point => point.value, caption: "Index",
  });
  function drawTradeSpotlight(domain) {
    indexEndpoints.attr("display", domain ? "none" : null);
    spotlight.selectAll("*").remove();
    tradeBackground.attr("display", domain ? null : "none");
    if (!domain) return;
    const [entryX, exitX] = domain.map(date => Math.max(0, Math.min(innerWidth, xTop(date))));
    tradeBackground.attr("x", entryX).attr("width", exitX - entryX);
    spotlight.attr("data-entry-ts", domain[0].getTime() / 1000)
      .attr("data-exit-ts", domain[1].getTime() / 1000);
    [{ x: 0, width: entryX, opacity: 0.78 },
      { x: exitX, width: innerWidth - exitX, opacity: 0.65 }].forEach(shade => {
      spotlight.append("rect").attr("class", "trade-history-shade")
        .attr("x", shade.x).attr("y", 0).attr("width", shade.width).attr("height", layout.plotHeight + 26)
        .attr("fill", "#000").attr("fill-opacity", shade.opacity);
    });
    const observations = props.observationData.length ? props.observationData : index;
    const snappedRange = snapTradeWindow(observations, domain.map(date => date.getTime() / 1000));
    const times = snappedRange?.map(ts => new Date(ts * 1000)) ?? domain;
    const stackedLabels = exitX - entryX < 340;
    const stackedX = Math.min(entryX + 6, Math.max(0, innerWidth - 340));
    [{ x: stackedLabels ? stackedX : entryX + 6, label: "Entry", time: times[0], anchor: "start", y: stackedLabels ? -21 : -8 },
      { x: stackedLabels ? stackedX : exitX - 6, label: "Exit", time: times[1], anchor: stackedLabels ? "start" : "end", y: -8 }].forEach(boundary => {
      const price = boundaryPrices.get(boundary.time.getTime() / 1000);
      const priceLabel = Number.isFinite(price) && price > 0 ? ` · ${formatBoundaryPrice(price)}` : "";
      spotlight.append("text").attr("class", "trade-boundary-label")
        .attr("x", boundary.x).attr("y", boundary.y)
        .attr("text-anchor", boundary.anchor).attr("fill", CHART_COLORS.secondaryText)
        .style("font-size", "10px").text(`${boundary.label} · ${formatEndpointDate(boundary.time)} UTC${priceLabel}`)
        .call(attachTooltip, () => ({
          title: `${boundary.label}${priceLabel}`,
          detail: `${formatDate(boundary.time)} UTC`,
        }));
    });
  }
  brushGroup.raise();
  topGroup.select(".hedge-trades").raise();
  drawTradeSpotlight(brushedDomain);
  drawBottom(brushedDomain);
  emitTimeAnchorIfChanged(index, brushedDomain, false);
};

watch(
  () => [
    props.indexData,
    props.observationData,
    props.timeRangeTs,
    props.comboData,
    props.hedgeTrades,
    props.hedgeReady,
    props.optionInstrumentName,
    props.loading,
    props.lowerMode,
    panelGap.value,
    endpointFontSize.value,
    timeTickCount.value,
    props.showHigherOrderGreeks,
  ],
  () => {
    render();
  },
);

onMounted(() => {
  window.addEventListener("scroll", hideTooltip, true);
  chartObserver = new ResizeObserver(([entry]) => {
    chartWidth.value = entry.contentRect.width;
  });
  chartObserver.observe(svgRef.value.parentElement);
  render();
});

onUnmounted(() => {
  window.removeEventListener("scroll", hideTooltip, true);
  chartObserver?.disconnect();
});
</script>

<template>
  <div class="chartFrame">
    <div v-if="$slots['index-controls']" class="indexToolbar">
      <slot name="index-controls" />
    </div>
    <div class="chartContainer">
      <svg ref="svgRef" class="chartSvg" />
      <div v-if="indexData.length" class="lowerToolbar" :style="{ top: lowerToolbarTop }">
        <div class="toolbar-asset-switch chartModes" role="group" aria-label="Lower chart">
          <button
            v-for="mode in visibleModes"
            :key="mode.key"
            type="button"
            class="toolbarOption"
            :class="{ active: lowerMode === mode.key }"
            :aria-pressed="lowerMode === mode.key"
            @click="emit('update:lowerMode', mode.key)"
          >{{ mode.label }}</button>
        </div>
        <slot name="lower-controls" />
      </div>
    </div>
    <Teleport to="body">
      <div v-if="tooltip" :id="tooltipId" ref="tooltipRef" class="chartTooltip" role="tooltip">
        <div class="tooltipTitle">{{ tooltip.title }}</div>
        <div v-if="tooltip.detail" class="tooltipDetail">{{ tooltip.detail }}</div>
        <dl v-if="tooltip.rows" class="tooltipRows">
          <div v-for="{ label, value } in tooltip.rows" :key="label">
            <dt>{{ label }}</dt>
            <dd>{{ value }}</dd>
          </div>
        </dl>
      </div>
    </Teleport>
  </div>
</template>

<style scoped src="../../../../lib/components/toolbar.css"></style>

<style scoped>
.chartFrame { position: relative; }

.indexToolbar {
  position: relative;
  z-index: 2;
  min-height: 28px;
  padding-inline: 5px;
}

@container combo-workspace (min-width: 681px) {
  .indexToolbar {
    position: absolute;
    top: 0;
    inset-inline-start: 0;
  }
}

.chartContainer {
  width: 100%;
  margin: 0;
  border: 0;
  background: transparent;
  overflow: visible;
  position: relative;
}

.chartSvg {
  width: 100%;
  height: auto;
  display: block;
  background: #000;
}

.chartSvg :deep(.chart-tooltip-target) {
  cursor: help;
  pointer-events: visiblePainted;
}

.chartSvg :deep(.chart-tooltip-target:focus-visible) {
  outline: 1px solid #898e97;
  outline-offset: 3px;
}

.chartTooltip {
  position: fixed;
  z-index: 1000;
  inset: 0 auto auto 0;
  visibility: hidden;
  box-sizing: border-box;
  max-width: calc(100vw - 16px);
  padding: 9px 12px;
  border: 1px solid #34383e;
  border-radius: 6px;
  background: #15171a;
  color: #eef0f2;
  font: 400 12px/1.45 "Helvetica Neue", Helvetica, Arial, sans-serif;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
}

.tooltipTitle { font-weight: 500; }
.tooltipDetail { color: #a6abb4; }
.tooltipRows { display: grid; gap: 4px; margin: 8px 0 0; }
.tooltipRows > div { display: flex; justify-content: space-between; gap: 16px; }
.tooltipRows dt { color: #b7bbc3; }
.tooltipRows dd { margin: 0; white-space: nowrap; }

.lowerToolbar {
  position: absolute;
  inset-inline: 8px;
  transform: translateY(calc(-50% + 5px));
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-family: "Helvetica Neue", Helvetica, Arial, sans-serif;
  pointer-events: none;
}

.lowerToolbar > * { pointer-events: auto; }
.chartModes { gap: clamp(8px, 2cqi, 20px); }
.chartModes .toolbarOption { padding-inline: 0; cursor: pointer; }

@container combo-workspace (max-width: 550px) {
  .lowerToolbar { inset-inline: 0; }
  .chartModes .toolbarOption { font-size: 11px; }
}
</style>
