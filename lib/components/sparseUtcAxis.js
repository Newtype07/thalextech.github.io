export function sparseUtcAxis(axis, width) {
  const scale = axis.scale();
  const count = width < 360 ? 2 : width < 720 ? 3 : 4;
  const ticks = scale.ticks(count);
  const step = Math.max(1, Math.ceil(ticks.length / count));
  const [start, end] = scale.domain();
  const day = 24 * 60 * 60 * 1000;
  const spacing = ticks.length > 1 ? (ticks[1] - ticks[0]) * step : end - start;
  const format = end - start > 365 * day ? "%b %Y"
    : spacing < day ? "%-d %b %H:%M" : "%-d %b";

  return axis
    .tickValues(ticks.filter((_, index) => index % step === 0))
    .tickFormat(scale.tickFormat(count, format))
    .tickSize(0)
    .tickPadding(12);
}
