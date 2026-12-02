export function indexStrokeForDensity(pointCount, plotWidth) {
  const pixelsPerStep = plotWidth / Math.max(1, pointCount - 1);
  return Math.min(1.7, 0.8 + 0.6 * pixelsPerStep);
}
