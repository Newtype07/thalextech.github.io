import { isUnderlyingHoldingStructure } from "./underlyingHolding.js";

export function hoursForConfig(config) {
  if (isUnderlyingHoldingStructure(config.structure)
    || (config.hedgeEnabled && config.hedgeMode !== "time")) {
    return Array.from({ length: 24 }, (_, hour) => hour);
  }
  const hours = new Set([config.entryHourUtc, 8]);
  if (config.exitMode === "weekly_schedule") hours.add(config.exitHourUtc);
  if (config.hedgeEnabled) {
    const addCycle = (start) => {
      let hour = start;
      do {
        hours.add(hour);
        hour = (hour + config.hedgeIntervalHours) % 24;
      } while (hour !== start);
    };
    addCycle(config.entryHourUtc);
    if (config.exitMode === "after_days") addCycle(8);
  }
  return [...hours].sort((a, b) => a - b);
}

export const requiredQuoteDteDays = (config = {}) => Math.max(
  0,
  Number(config.maxWeeklyDteDays) || 0,
  config.structure === "calendar_spread"
    ? Number(config.farTargetDteDays) || 0
    : 0,
);

// A history request includes the whole bucket containing its requested maximum.
export const selectDteBuckets = (buckets, maxDteDays) => {
  if (!buckets.length || !Number.isFinite(Number(maxDteDays))) return buckets;
  const requestedMax = Math.max(0, Number(maxDteDays));
  const finalIndex = buckets.findIndex((bucket) => requestedMax <= bucket.maxInclusive);
  return finalIndex < 0 ? buckets : buckets.slice(0, finalIndex + 1);
};
