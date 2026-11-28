import { maturityConfigOverrides } from './backtestMaturities.js';
import { mean } from './statistics.js';

export const ROLL_DAYS = [1, 2, 3, 4, 5, 6, 7, 14, 30, 60, 90, 180];

export function maturityRollSweepConfigs(maturities) {
  return maturities.flatMap(maturity => ROLL_DAYS.filter(days => days <= (maturity.nearDays ?? maturity.value)).map(days => ({
    key: `maturity-${maturity.value}-roll-${days}`,
    label: `${maturity.label} · roll ${days}D`,
    maturityValue: maturity.value,
    maturityLabel: maturity.label,
    rollDays: days,
    overrides: { ...maturityConfigOverrides(maturity), exitMode: 'after_days', exitHoldDays: days },
  })));
}

export function buildMaturityRollSweep(rows, configs) {
  const results = new Map(rows.map(row => [row.key, row]));
  const maturities = [...new Map(configs.map(cell => [cell.maturityValue, { value: cell.maturityValue, label: cell.maturityLabel }])).values()];
  const rolls = [...new Set(configs.map(cell => cell.rollDays))].sort((a, b) => a - b);
  const planned = new Map(configs.map(cell => [`${cell.maturityValue}|${cell.rollDays}`, cell]));
  const cells = rolls.flatMap((rollDays, ringIndex) => maturities.map((maturity, sectorIndex) => {
    const plan = planned.get(`${maturity.value}|${rollDays}`);
    const row = plan && results.get(plan.key);
    const pnl = (row?.weeklyReturns ?? []).map(cycle => cycle.pnl).filter(Number.isFinite);
    const cyclesPerYear = row?.annualizedCyclesPerYear;
    const meanWeeklyPnl = pnl.length && Number.isFinite(cyclesPerYear) && cyclesPerYear > 0 ? mean(pnl) * cyclesPerYear / 52 : NaN;
    return { ...plan, ...row, maturity, rollDays, ringIndex, sectorIndex, meanWeeklyPnl,
      status: !plan ? 'invalid' : !row ? 'pending' : !Number.isFinite(meanWeeklyPnl) ? 'unavailable' : 'ready' };
  }));
  const best = cells.filter(cell => cell.status === 'ready' && Number.isFinite(cell.sharpe)).reduce((winner, cell) => !winner || cell.sharpe > winner.sharpe ? cell : winner, null);
  return { cells, maturities, rolls, best };
}
