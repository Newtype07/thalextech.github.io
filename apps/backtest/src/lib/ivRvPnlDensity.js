const FIELDS = ['gammaThetaEntryIvPnlUsd', 'ivMtmPnlUsd', 'netDeltaEntryIvPnlUsd', 'totalPnlUsd'];
const sumFields = rows => Object.fromEntries(FIELDS.map(key => [key,
  rows.reduce((sum, row) => sum + (Number.isFinite(row[key]) ? row[key] : 0), 0),
]));

export function integratePnlDensity(points, key) {
  let area = 0;
  for (let index = 1; index < points.length; index++) {
    area += (points[index - 1][key] + points[index][key]) / 2
      * (points[index].spreadVolPoints - points[index - 1].spreadVolPoints);
  }
  return area;
}

// A signed, P&L-weighted Gaussian density, not a conditional weekly average.
// Normalize each week's kernel on the displayed grid before applying its P&L.
// The same weights across Greeks preserve both their integrals and additivity.
export function buildIvRvPnlDensity(cycles, { bandwidth = 2, samples = 601 } = {}) {
  if (!(Number.isFinite(bandwidth) && bandwidth > 0)) throw new RangeError('Bandwidth must be positive');
  if (!Number.isInteger(samples) || samples < 3) throw new RangeError('At least three samples are required');
  const valid = cycles.filter(row => Number.isFinite(row.ivRvSpread));
  const unavailable = cycles.filter(row => !Number.isFinite(row.ivRvSpread));
  const observations = valid.map(row => row.ivRvSpread * 100);
  const extent = Math.max(30, Math.ceil(observations.reduce((max, value) => Math.max(max, Math.abs(value)), 0) / 5) * 5);
  const domain = [-extent, extent];
  const totals = sumFields(valid);
  if (!valid.length) return { points: [], observations, domain, bandwidth, totals, unavailable, unclassifiedTotals: sumFields(unavailable) };
  const points = Array.from({ length: samples }, (_, index) => ({
    spreadVolPoints: -extent + index * 2 * extent / (samples - 1),
    ...Object.fromEntries(FIELDS.map(key => [key, 0])),
  }));
  const step = 2 * extent / (samples - 1);
  for (const row of valid) {
    const spread = row.ivRvSpread * 100;
    const weights = points.map(point => Math.exp(-.5 * ((point.spreadVolPoints - spread) / bandwidth) ** 2));
    const normalization = step * weights.reduce((sum, weight, index) =>
      sum + weight * (index === 0 || index === samples - 1 ? .5 : 1), 0);
    for (let index = 0; index < points.length; index++) {
      const weight = weights[index] / normalization;
      for (const key of FIELDS) {
        if (Number.isFinite(row[key])) points[index][key] += row[key] * weight;
      }
    }
  }
  return { points, observations, domain, bandwidth, totals, unavailable, unclassifiedTotals: sumFields(unavailable) };
}
