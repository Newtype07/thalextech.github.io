// Cycle-end drawdown includes the initial zero-PnL point as a possible peak.
export function equityDrawdown(rows) {
  let peak = 0;
  let peakIndex = -1;
  let worst = { amount: 0, peakIndex: -1, troughIndex: -1 };
  rows.forEach((row, index) => {
    const equity = row.endingEquityUsd;
    if (!Number.isFinite(equity)) return;
    if (equity > peak) {
      peak = equity;
      peakIndex = index;
    }
    if (equity - peak < worst.amount) {
      worst = { amount: equity - peak, peakIndex, troughIndex: index };
    }
  });
  return worst;
}
