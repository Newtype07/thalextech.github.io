import { mean, sampleStdDev } from './statistics.js';

export function buildStrikeDeltaSweep(rows) {
  const unavailable = [];
  const observations = [];
  for (const row of rows) {
    // Butterfly sweeps vary wing delta; the other structures vary target delta.
    const delta = row.overrides?.targetDelta ?? row.overrides?.wingDelta ?? row.config?.targetDelta;
    const values = (row.weeklyReturns || []).map(week => week.pnl).filter(Number.isFinite);
    if (!Number.isFinite(delta) || delta <= 0 || delta > .5 || values.length < 2) {
      unavailable.push(row);
      continue;
    }
    observations.push({ ...row, delta, meanPnl: mean(values), volatility: sampleStdDev(values), observations: values.length });
  }
  observations.sort((a, b) => b.delta - a.delta);
  const totalVolatility = observations.reduce((sum, row) => sum + row.volatility, 0);
  let angle = -Math.PI / 2;
  const petals = observations.map(row => {
    const startAngle = angle;
    angle += totalVolatility > 0 ? Math.PI * row.volatility / totalVolatility : 0;
    return { ...row, startAngle, endAngle: angle };
  });
  const bestReturn = petals.reduce((best, row) => !best || row.meanPnl > best.meanPnl ? row : best, null);
  const bestSharpe = petals.filter(row => Number.isFinite(row.sharpe))
    .reduce((best, row) => !best || row.sharpe > best.sharpe ? row : best, null);
  return { petals, totalVolatility, bestReturn, bestSharpe, unavailable };
}
