const INDEX_INTERVALS = [
  ["1m", 60],
  ["5m", 300],
  ["15m", 900],
  ["30m", 1800],
  ["1h", 3600],
  ["2h", 7200],
  ["4h", 14400],
  ["6h", 21600],
  ["12h", 43200],
  ["1d", 86400],
];
const HOURLY_SECONDS = 3600;
const TARGET_PLOT_POINTS = 3000;
const MAX_REQUEST_POINTS = 35000;

export function indexSamplingForPeriod(seconds, resolution) {
  const requested = INDEX_INTERVALS.find(([label, interval]) =>
    label === resolution && Math.floor(seconds / interval) < MAX_REQUEST_POINTS);
  const [label, bucketSeconds] = requested ?? INDEX_INTERVALS.find(([, interval]) =>
    seconds / interval < TARGET_PLOT_POINTS) ?? INDEX_INTERVALS.at(-1);
  // Thalex has no multi-hour bars. Group hourly candles on UTC boundaries.
  return bucketSeconds > HOURLY_SECONDS && bucketSeconds < 86400
    ? { label, resolution: "1h", intervalSeconds: HOURLY_SECONDS, bucketSeconds }
    : { label, resolution: label, intervalSeconds: bucketSeconds, bucketSeconds };
}

export function aggregateIndexRows(rows, bucketSeconds) {
  const buckets = [];
  let previousBucket;
  for (const row of rows) {
    const bucket = Math.floor(row.ts / bucketSeconds);
    if (bucket !== previousBucket) {
      buckets.push({ ...row });
      previousBucket = bucket;
      continue;
    }
    const last = buckets[buckets.length - 1];
    last.ts = row.ts;
    last.index_price_close = row.index_price_close;
    last.index_price_low = Math.min(last.index_price_low, row.index_price_low);
    last.index_price_high = Math.max(last.index_price_high, row.index_price_high);
  }
  return buckets;
}
