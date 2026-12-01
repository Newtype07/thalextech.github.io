import { hasSweepObservations } from './sweepColors.js';

const PERIOD_HOURS = [1, 2, 4, 8, 12, 24];

const thresholdRings = thresholds => thresholds.map(value => ({ value, label: `±${value}` }));

const forEachCell = (thresholds, makeCell) => thresholdRings(thresholds).flatMap((threshold, ring) =>
  PERIOD_HOURS.map((period, sector) => makeCell(threshold, period, ring, sector)));

export function hedgeThresholdPeriodSweepConfigs(thresholds) {
  return forEachCell(thresholds, (threshold, period) => ({
    key: `threshold-${threshold.value}-period-${period}`,
    label: `${threshold.label} · ${period}h`,
    overrides: {
      hedgeEnabled: true,
      hedgeMode: 'threshold',
      hedgeDeltaThreshold: threshold.value,
      hedgeDeltaTolerance: 0,
      hedgeThresholdPeriodHours: period,
    },
  }));
}

export function hedgeThresholdPeriodGrid(thresholds) {
  const rings = thresholdRings(thresholds);
  return {
    label: 'Delta threshold and period',
    rings,
    sectorCount: PERIOD_HOURS.length,
    sectorLabel: sector => `${PERIOD_HOURS[sector]}h`,
    sectorAxisLabel: sector => `${PERIOD_HOURS[sector]}h`,
    sectorAxisStep: 1,
    buildCells(rows) {
      const results = new Map();
      for (const row of rows) {
        if (row.config?.hedgeMode !== 'threshold' || !hasSweepObservations(row)) continue;
        results.set(`${row.config.hedgeDeltaThreshold}-${row.config.hedgeThresholdPeriodHours}`, row);
      }
      return forEachCell(thresholds, (threshold, period, ring, sector) => {
        const key = `${threshold.value}-${period}`;
        return { key, ring, hour: sector, result: results.get(key) ?? null };
      });
    },
  };
}
