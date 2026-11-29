import { HEDGE_FREQUENCY_OPTIONS } from './hedgeSweep.js';
import { hasSweepObservations } from './sweepColors.js';

const hourLabel = hour => `${String(hour).padStart(2, '0')}:00`;

const intervalsByHour = (makeCell) => HEDGE_FREQUENCY_OPTIONS.flatMap((interval, ring) =>
  Array.from({ length: 24 }, (_, hour) => makeCell(interval, hour, ring)));

export function hedgeFrequencyHourSweepConfigs() {
  return intervalsByHour((interval, hour) => ({
    key: `hedge-${interval.value}-hour-${hour}`,
    label: `${interval.label} · ${hourLabel(hour)}`,
    overrides: {
      hedgeEnabled: true,
      hedgeMode: 'time',
      hedgeIntervalHours: interval.value,
      entryHourUtc: hour,
      hourlyOffset: hour,
    },
  }));
}

export const HEDGE_FREQUENCY_HOUR_GRID = {
  label: 'Hedge frequency and entry hour',
  rings: HEDGE_FREQUENCY_OPTIONS,
  buildCells(rows) {
    const results = new Map();
    for (const row of rows) {
      if (row.config?.hedgeMode !== 'time' || !hasSweepObservations(row)) continue;
      results.set(`${row.config.hedgeIntervalHours}-${row.config.entryHourUtc}`, row);
    }
    return intervalsByHour((interval, hour, ring) => {
      const key = `${interval.value}-${hour}`;
      return { key, ring, hour, result: results.get(key) ?? null };
    });
  },
};
