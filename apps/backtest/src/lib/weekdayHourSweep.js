import { sampleStdDev } from './statistics.js';

export const SWEEP_WEEKDAYS = [
  { value: 1, label: 'Mon' }, { value: 2, label: 'Tue' },
  { value: 3, label: 'Wed' }, { value: 4, label: 'Thu' },
  { value: 5, label: 'Fri' }, { value: 6, label: 'Sat' },
  { value: 0, label: 'Sun' },
];

export function weekdayHourSweepConfigs(maturityDays = 7) {
  // Weekly expiries straddle the 7D target as the entry day/hour moves.
  // Search both sides of the target instead of excluding Monday/Tuesday slots.
  const expiryWindow = maturityDays === 7
    ? { minWeeklyDteDays: 0, maxWeeklyDteDays: 14 } : {};
  return SWEEP_WEEKDAYS.flatMap(day => Array.from({ length: 24 }, (_, hour) => ({
    key: `weekday-${day.value}-hour-${hour}`,
    label: `${day.label} ${String(hour).padStart(2, '0')}:00`,
    overrides: { entryWeekday: day.value, entryHourUtc: hour, hourlyOffset: hour, ...expiryWindow },
  })));
}

export function buildWeekdayHourSweep(rows) {
  const results = new Map();
  for (const row of rows) {
    const day = row.config?.entryWeekday, hour = row.config?.entryHourUtc;
    if (!Number.isInteger(day) || day < 0 || day > 6 || !Number.isInteger(hour) || hour < 0 || hour > 23) continue;
    const values = (row.weeklyReturns || []).map(week => week.pnl).filter(Number.isFinite);
    if (!values.length) continue;
    const sorted = values.slice().sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    results.set(`${day}-${hour}`, { ...row,
      meanPnl: values.reduce((sum, value) => sum + value, 0) / values.length,
      medianPnl: sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2,
      volatility: sampleStdDev(values),
      observations: values.length,
      winRate: values.filter(value => value > 0).length / values.length,
    });
  }
  return SWEEP_WEEKDAYS.flatMap((day, ring) => Array.from({ length: 24 }, (_, hour) => ({
    day: day.value, dayLabel: day.label, ring, hour, key: `${day.value}-${hour}`,
    result: results.get(`${day.value}-${hour}`) ?? null,
  })));
}

export const WEEKDAY_HOUR_GRID = {
  label: 'Weekday and entry hour',
  rings: SWEEP_WEEKDAYS,
  buildCells: buildWeekdayHourSweep,
};
