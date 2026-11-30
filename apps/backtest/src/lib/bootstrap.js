import { mean, sampleStdDev } from './statistics.js';

export function bootstrapCycleSample(cycles) {
  const timestamp = cycle => cycle.holdingEndTs ?? new Date(cycle.exitTime).getTime() / 1000;
  const ordered = cycles.filter(cycle => cycle.closed && Number.isFinite(cycle.cyclePnlUsd))
    .sort((a, b) => timestamp(a) - timestamp(b));
  return {
    values: ordered.map(cycle => cycle.cyclePnlUsd),
    cycleReturns: ordered.map(cycle => cycle.cycleReturnOnNotional),
  };
}

export function bootstrapDailySample(dailyRows, notionalUsd) {
  const ordered = (dailyRows || []).filter(row => Number.isFinite(row.dailyPnlUsd))
    .slice().sort((a, b) => a.dayTs - b.dayTs);
  const notional = Number.isFinite(notionalUsd) && notionalUsd > 0 ? notionalUsd : null;
  return {
    values: ordered.map(row => row.dailyPnlUsd),
    cycleReturns: notional ? ordered.map(row => row.dailyPnlUsd / notional) : [],
  };
}

export function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let value = state;
    value = Math.imul(value ^ value >>> 15, value | 1);
    value ^= value + Math.imul(value ^ value >>> 7, value | 61);
    return ((value ^ value >>> 14) >>> 0) / 4294967296;
  };
}

export function pnlPath(values) {
  let cumulative = 0, peak = 0, maxDrawdown = 0;
  const path = [0];
  for (const value of values) {
    cumulative += value;
    peak = Math.max(peak, cumulative);
    maxDrawdown = Math.max(maxDrawdown, peak - cumulative);
    path.push(cumulative);
  }
  return { path, total: cumulative, maxDrawdown };
}

function quantile(sorted, probability) {
  if (!sorted.length) return Number.NaN;
  const position = (sorted.length - 1) * probability;
  const lower = Math.floor(position), upper = Math.ceil(position);
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}

function distributionStats(sorted) {
  return {
    average: mean(sorted),
    p10: quantile(sorted, .1), p25: quantile(sorted, .25), median: quantile(sorted, .5),
    p75: quantile(sorted, .75), p95: quantile(sorted, .95),
  };
}

function annualizedSharpe(returns, annualization) {
  if (returns.every(value => value === returns[0])) return Number.NaN;
  const volatility = sampleStdDev(returns);
  return volatility > 0 ? mean(returns) / volatility * annualization : Number.NaN;
}

// Resampling estimates outcomes under the observed marginal distribution;
// permutation tests timing conditional on exactly the same set of cycle P&Ls.
export function simulateBootstrap(values, {
  method = 'resample', count = 10000, seed = 42, cycleReturns, cyclesPerYear, blockSize = 1,
} = {}) {
  if (values.length < 4 || !values.every(Number.isFinite)) throw new Error('At least four finite completed-cycle P&Ls are needed.');
  if (!['resample', 'gaussian', 'shuffle'].includes(method)) throw new Error('Unknown simulation method.');
  if (!Number.isInteger(count) || count < 1 || count > 100000) throw new Error('Invalid simulation count.');
  if (!Number.isInteger(blockSize) || blockSize < 1) throw new Error('Invalid block size.');
  const random = seededRandom(seed);
  const average = mean(values), sigma = sampleStdDev(values), n = values.length;
  const actual = pnlPath(values);
  const checkpoints = [...new Set(Array.from({ length: Math.min(n, 120) + 1 }, (_, i) => Math.round(i * n / Math.min(n, 120))))];
  const columns = checkpoints.map(() => new Float64Array(count));
  const totals = [], drawdowns = [], paths = [], timing = [];
  // Resampled paths keep the observed cadence, since draws do not carry dates.
  const annualization = Math.sqrt(cyclesPerYear);
  const sampleReturns = method === 'resample' && annualization > 0 && Number.isFinite(annualization)
    && cycleReturns?.length === n && cycleReturns.every(Number.isFinite)
    ? new Array(n) : null;
  const simulatedSharpes = [];
  const split = Math.floor(n / 2);
  const earlyLate = sample => mean(sample.slice(0, split)) - mean(sample.slice(split));
  const observedTiming = earlyLate(values);
  const permute = (randomSource = random) => {
    const sample = values.slice();
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(randomSource() * (i + 1));
      [sample[i], sample[j]] = [sample[j], sample[i]];
    }
    return sample;
  };
  for (let run = 0; run < count; run++) {
    let sample;
    if (method === 'shuffle') sample = permute();
    else if (method === 'resample') {
      // Circular block bootstrap: with blockSize > 1, draw contiguous blocks
      // to preserve short-range autocorrelation (e.g. intra-cycle daily P&L).
      sample = new Array(n);
      if (blockSize === 1) {
        for (let step = 0; step < n; step++) {
          const index = Math.floor(random() * n);
          sample[step] = values[index];
          if (sampleReturns) sampleReturns[step] = cycleReturns[index];
        }
      } else {
        let filled = 0;
        while (filled < n) {
          const start = Math.floor(random() * n);
          const take = Math.min(blockSize, n - filled);
          for (let k = 0; k < take; k++) {
            const index = (start + k) % n;
            sample[filled + k] = values[index];
            if (sampleReturns) sampleReturns[filled + k] = cycleReturns[index];
          }
          filled += take;
        }
      }
      if (sampleReturns) {
        const sharpe = annualizedSharpe(sampleReturns, annualization);
        if (Number.isFinite(sharpe)) simulatedSharpes.push(sharpe);
      }
    }
    else sample = values.map(() => average + sigma * Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random()));
    const result = pnlPath(sample);
    if (method === 'shuffle') {
      // Fix floating-point summation noise at the shared terminal value.
      result.total = actual.total;
      result.path[n] = actual.total;
    }
    checkpoints.forEach((step, index) => { columns[index][run] = result.path[step]; });
    if (run < 100) paths.push(result.path);
    totals.push(result.total);
    drawdowns.push(result.maxDrawdown);
    if (method === 'shuffle') timing.push(earlyLate(sample));
  }
  const bands = columns.map((column, index) => {
    column.sort();
    return { step: checkpoints[index], p05: quantile(column, .05), p25: quantile(column, .25), median: quantile(column, .5), p75: quantile(column, .75), p95: quantile(column, .95) };
  });
  totals.sort((a, b) => a - b);
  simulatedSharpes.sort((a, b) => a - b);
  const sortedDrawdowns = drawdowns.slice().sort((a, b) => a - b);
  const worstDecileDrawdown = quantile(sortedDrawdowns, .9);
  let drawdownExample = null;
  if (method === 'shuffle') {
    const exampleIndex = drawdowns.reduce((best, value, index) => Math.abs(value - worstDecileDrawdown) < Math.abs(drawdowns[best] - worstDecileDrawdown) ? index : best, 0);
    // Replay only the selected path, avoiding storage of all 10,000 paths.
    const replay = seededRandom(seed);
    let sample;
    for (let index = 0; index <= exampleIndex; index++) sample = permute(replay);
    const example = pnlPath(sample);
    example.path[n] = actual.total;
    let peakIndex = 0, worst = 0, start = 0, trough = 0;
    example.path.forEach((value, index) => {
      if (value > example.path[peakIndex]) peakIndex = index;
      if (example.path[peakIndex] - value > worst) {
        worst = example.path[peakIndex] - value; start = peakIndex; trough = index;
      }
    });
    drawdownExample = { path: example.path, peakIndex: start, troughIndex: trough, maxDrawdown: worst };
  }
  return {
    method, count, seed, observations: n, actual, mean: average, volatility: sigma,
    paths, bands, totals, drawdowns: sortedDrawdowns, drawdownExample,
    finalPnlStats: distributionStats(totals),
    sharpeStats: sampleReturns ? {
      actual: annualizedSharpe(cycleReturns, annualization),
      paths: simulatedSharpes.length,
      ...distributionStats(simulatedSharpes),
    } : null,
    medianDrawdown: quantile(sortedDrawdowns, .5), worstDecileDrawdown,
    lossProbability: totals.filter(total => total < 0).length / count,
    drawdownPercentile: drawdowns.filter(value => value <= actual.maxDrawdown).length / count,
    earlyMean: mean(values.slice(0, split)), lateMean: mean(values.slice(split)), observedTiming,
    timingPValue: method === 'shuffle' ? (1 + timing.filter(value => Math.abs(value) >= Math.abs(observedTiming)).length) / (count + 1) : null,
  };
}
