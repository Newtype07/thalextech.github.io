// Shared by the chart renderer and the timeline aligned to the path plot.
export const CLOUD_CHART_WIDTH = 1200;
export const CLOUD_CHART_HEIGHT = 600;
export const CLOUD_CHART_MARGIN = { top: 18, right: 46, bottom: 38, left: 26 };
export const CLOUD_CHART_HISTOGRAM_WIDTH = 324;
export const CLOUD_CHART_HISTOGRAM_GAP = 12;
export const CLOUD_CHART_CONE_LABEL_GUTTER_PX = 46;
export const CLOUD_CHART_PLOT_WIDTH = CLOUD_CHART_WIDTH
  - CLOUD_CHART_MARGIN.left - CLOUD_CHART_MARGIN.right
  - CLOUD_CHART_HISTOGRAM_WIDTH - CLOUD_CHART_HISTOGRAM_GAP;

export const CLOUD_CHART_HISTOGRAM_LEFT = CLOUD_CHART_MARGIN.left + CLOUD_CHART_PLOT_WIDTH + CLOUD_CHART_HISTOGRAM_GAP;

export type HistogramMode = "payoff" | "price" | "weighted";
