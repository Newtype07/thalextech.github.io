export const PNL_SUBPLOT_GAP = 48;
export const PNL_AXIS_FONT_SIZE = 12;
export const PNL_LABEL_FONT_SIZE = 13;
export const PNL_PLOT_TOP = 108;
export const PNL_PLOT_BOTTOM_INSET = 42;

export function pnlChartHeight(width, availableHeight) {
  return availableHeight || (width < 560 ? 500 : 620);
}
