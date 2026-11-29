// Approximate conditional sampling. Match the open and close locations within
// the range of a one-second Brownian walk, then pin all four candle prices.
let templates;
function buildTemplates() {
  let seed = 829317;
  const uniform = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed + 0.5) / 4294967296;
  };
  const result = [];
  while (result.length < 2048) {
    const path = new Float32Array(3601);
    let low = 0, high = 0;
    for (let i = 1; i <= 3600; i++) {
      path[i] = path[i - 1] + Math.sqrt(-2 * Math.log(uniform())) * Math.cos(2 * Math.PI * uniform());
      low = Math.min(low, path[i]);
      high = Math.max(high, path[i]);
    }
    const close = path[3600];
    // Reflect all templates to the up-close orientation.
    if (close < 0) {
      for (let i = 1; i <= 3600; i++) path[i] *= -1;
      [low, high] = [-high, -low];
    }
    if (low === 0 || high === path[3600] || path[3600] === 0) continue;
    result.push({ path, low, high, openFraction: -low / (high - low),
      range: (high - low) / 60, closeFraction: (path[3600] - low) / (high - low) });
  }
  return result;
}

export function visitIntrabarPrices({ indexPrice: open, low, high, ts }, close, seconds, seed, visit) {
  if (low === high) return;
  templates ??= buildTemplates();
  const direction = close >= open ? 1 : -1;
  const bottom = direction > 0 ? low : -high;
  const top = direction > 0 ? high : -low;
  const start = direction * open, end = direction * close;
  const variance = 0.5 * (high - low) ** 2 - (2 * Math.log(2) - 1) * (close - open) ** 2;
  const range = (high - low) / Math.sqrt(variance);
  const a = (start - bottom) / (top - bottom), b = (end - bottom) / (top - bottom);
  // Sample a reproducible subset before nearest-neighbour matching. Strategies
  // and overlapping cycles see the same tape for a given timestamp and seed.
  let hash = Math.imul((ts ^ seed) >>> 0, 0x45d9f3b);
  hash = Math.imul(hash ^ (hash >>> 16), 0x45d9f3b);
  const offset = (hash ^ (hash >>> 16)) >>> 0;
  let best, distance = Infinity;
  for (let i = 0; i < 768; i++) {
    const candidate = templates[(offset + i * 37) % templates.length];
    const error = (candidate.openFraction - a) ** 2 + (candidate.closeFraction - b) ** 2
      + 0.5 * Math.log(candidate.range / range) ** 2;
    if (error < distance) { best = candidate; distance = error; }
  }
  const finish = best.path[3600];
  for (let t = seconds; t < 3600; t += seconds) {
    const x = best.path[t];
    let price;
    if (x <= 0) price = start + (bottom - start) * x / best.low;
    else if (x <= finish) price = start + (end - start) * x / finish;
    else price = end + (top - end) * (x - finish) / (best.high - finish);
    visit(direction * price, ts + t);
  }
}
