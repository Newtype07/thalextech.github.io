export function buildEntryHourSweep(rows) {
  const byHour = new Map();
  for (const row of rows) {
    const hour = Number(row.config?.entryHourUtc);
    if (!Number.isInteger(hour) || hour < 0 || hour > 23) continue;
    const values = (row.weeklyReturns || []).map(week => week.pnl).filter(Number.isFinite);
    if (!values.length) continue;
    byHour.set(hour, {
      ...row, hour, meanPnl: values.reduce((sum, value) => sum + value, 0) / values.length,
      observations: values.length,
    });
  }
  return Array.from({ length: 24 }, (_, hour) => ({ hour, result: byHour.get(hour) ?? null }));
}

export function bestEntryHourByPnl(hours) {
  return hours.reduce((best, { result }) => {
    if (!Number.isFinite(result?.pnl)) return best;
    return !best || result.pnl > best.pnl ? result : best;
  }, null);
}
