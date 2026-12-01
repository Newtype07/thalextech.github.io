const DAY_MS = 86_400_000;
const DAILY_CHART_MAX_DAYS = 180;

export function usesDailyChartResolution(period) {
  if (!period) return false;
  const { start, end } = period;
  const days = Math.floor(end / DAY_MS) - Math.floor(start / DAY_MS) + 1;
  return days >= 1 && days <= DAILY_CHART_MAX_DAYS;
}

export const BACKTEST_PERIOD_PRESETS = [
  { id: "all", label: "All history" },
  { id: "12m", label: "12 months" },
  { id: "180d", label: "180 days", days: 180 },
  { id: "90d", label: "90 days", days: 90 },
];

const dateFormatter = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

const monthFormatter = new Intl.DateTimeFormat("en-GB", {
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

export const utcDate = (date) => date.toISOString().slice(0, 10);

export const formatBacktestDate = (date) => dateFormatter.format(date);

export const formatBacktestMonth = (date) => monthFormatter.format(date);

export const formatBacktestPeriod = ({ start, end }) =>
  `${formatBacktestDate(start)} – ${formatBacktestDate(end)}`;

export function parseCustomBacktestPeriod(startDay, endDay) {
  const start = new Date(`${startDay}T00:00:00.000Z`);
  const end = new Date(`${endDay}T23:59:59.999Z`);
  if (!Number.isFinite(+start) || !Number.isFinite(+end) ||
      utcDate(start) !== startDay || utcDate(end) !== endDay || start > end) {
    return null;
  }
  return { start, end };
}

export function resolveBacktestPeriod(selection, coverage) {
  if (selection.id === "custom") return selection.range;
  if (selection.id === "all") return coverage;
  if (!coverage) return null;

  const end = coverage.end;
  const endDay = new Date(`${utcDate(end)}T00:00:00.000Z`);
  let start;
  const preset = BACKTEST_PERIOD_PRESETS.find(({ id }) => id === selection.id);
  if (preset?.days) {
    start = new Date(endDay.getTime() - (preset.days - 1) * DAY_MS);
  } else {
    const year = endDay.getUTCFullYear() - 1;
    const month = endDay.getUTCMonth();
    const lastDayOfMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    start = new Date(Date.UTC(year, month, Math.min(endDay.getUTCDate(), lastDayOfMonth)));
  }
  return { start: start < coverage.start ? coverage.start : start, end };
}
