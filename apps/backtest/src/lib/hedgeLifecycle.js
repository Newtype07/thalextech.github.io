export const buildDecisionTimes = (plan, config) => {
  const times = new Set();
  const intervalMs =
    Math.max(1, Math.min(24, Math.round(config.hedgeIntervalHours))) *
    3_600_000;
  for (
    let hedgeMs = plan.entryTime.getTime();
    hedgeMs < plan.exitTime.getTime();
    hedgeMs += intervalMs
  ) {
    const hedgeTime = new Date(hedgeMs);
    if (hedgeTime < plan.exitTime) times.add(hedgeTime.getTime());
  }
  times.add(plan.exitTime.getTime());
  return [...times].sort((a, b) => a - b).map((ms) => new Date(ms));
};

export const advanceHedgePosition = ({
  quantity,
  previousPrice,
  pnlUsd,
  indexPrice,
  targetQuantity,
}) => {
  const nextPnlUsd =
    previousPrice != null && Number.isFinite(quantity) && Number.isFinite(indexPrice)
      ? pnlUsd + quantity * (indexPrice - previousPrice)
      : pnlUsd;
  const tradeQuantity = targetQuantity - quantity;
  return {
    quantity: targetQuantity,
    previousPrice: indexPrice,
    pnlUsd: nextPnlUsd,
    trade:
      Math.abs(tradeQuantity) > 1e-10
        ? {
            side: tradeQuantity > 0 ? "buy" : "sell",
            quantity: Math.abs(tradeQuantity),
            price: indexPrice,
          }
        : null,
  };
};

export const createHedgeReplay = ({ plan, config }) => {
  const thresholdMode = config.hedgeMode === "threshold";
  const toleranceMode = config.hedgeMode === "tolerance";
  const bandMode = config.hedgeEnabled && !plan.underlyingQuantity
    && (thresholdMode || toleranceMode);
  const scheduled = new Set(bandMode ? [] : buildDecisionTimes(plan, config).map(date => date.getTime() / 1000));
  const band = config.hedgeDeltaTolerance * plan.optionQuantityBtc;
  const threshold = config.hedgeDeltaThreshold * plan.optionQuantityBtc;
  const period = config.hedgeThresholdPeriodHours * 3600;
  let state = { quantity: 0, previousPrice: null, pnlUsd: 0 };
  let pending, previousTs, breachSince;
  return (row, risk = {}) => {
    const trades = [];
    let hedgeCostUsd = 0, intrabarGammaPnlUsd = 0;
    const execute = (price, targetQuantity, reason, ts, netDeltaBefore) => {
      state = advanceHedgePosition({ ...state, indexPrice: price, targetQuantity });
      if (!state.trade) return;
      const cost = state.trade.quantity * price * (config.hedgeCostBps ?? 0) / 10000;
      state.pnlUsd -= cost;
      hedgeCostUsd += cost;
      trades.push({ ...state.trade, ts, reason, intrabar: reason === "tolerance_trigger",
        netDeltaBefore, netDeltaAfter: Number.isFinite(netDeltaBefore) ? 0 : null });
    };
    const dataGap = bandMode && previousTs != null && row.ts - previousTs !== 3600;
    previousTs = row.ts;
    const invalidPrice = !(Number.isFinite(row.indexPrice) && row.indexPrice > 0);
    // Extremes-only tolerance heuristic: at each bar's close, place up to two
    // fills at the band-crossing prices if the bar's [low, high] reached them.
    // Caps at 2 band-triggered fills per bar, matching the exchange-side
    // "max 2 trades per hour" reality without walking a seeded sub-second path.
    if (pending && !dataGap && !invalidPrice && toleranceMode && band > 0 && Math.abs(pending.gamma) > 1e-12) {
      const { bar, delta, gamma } = pending;
      const close = Number.isFinite(bar.close) && bar.close > 0 ? bar.close : row.indexPrice;
      const high = Math.max(bar.high, close), low = Math.min(bar.low, close);
      const base = delta + state.quantity;
      const netAtHigh = base + gamma * (high - bar.indexPrice);
      const netAtLow = base + gamma * (low - bar.indexPrice);
      const fireBreach = (price) => {
        const optionDelta = delta + gamma * (price - bar.indexPrice);
        const net = optionDelta + state.quantity;
        execute(price, -optionDelta, "tolerance_trigger", bar.ts, net);
        intrabarGammaPnlUsd -= net * (row.indexPrice - price);
      };
      if (Math.max(netAtHigh, netAtLow) >= band) {
        fireBreach(bar.indexPrice + (band - base) / gamma);
      }
      if (Math.min(netAtHigh, netAtLow) <= -band) {
        fireBreach(bar.indexPrice + (-band - base) / gamma);
      }
    }
    pending = null;
    const exit = row.ts === plan.exitTs;
    const missingHedgeRange = bandMode && !exit && !(Number.isFinite(row.low) && Number.isFinite(row.high)
      && row.low > 0 && row.low <= row.indexPrice && row.high >= row.indexPrice);
    const missingHedgeRisk = bandMode && !exit && ![risk.delta, risk.gamma].every(Number.isFinite);
    if (!invalidPrice) {
      execute(row.indexPrice, state.quantity, "mark", row.ts);
      const net = risk.delta + state.quantity;
      let reason;
      if (exit) reason = "exit";
      else if (plan.underlyingQuantity > 0) reason = "entry";
      else if (config.hedgeEnabled && Number.isFinite(net)) {
        if (row.ts === plan.entryTs) reason = "entry";
        else if (!bandMode && scheduled.has(row.ts)) reason = "scheduled";
        else if (toleranceMode && band > 0 && Math.abs(net) >= band) reason = "tolerance_open";
        else if (thresholdMode && Math.abs(net) > threshold) {
          breachSince ??= row.ts;
          if (row.ts - breachSince >= period) reason = "threshold";
        } else if (thresholdMode) breachSince = null;
      }
      if (reason) {
        execute(row.indexPrice, exit ? 0 : plan.underlyingQuantity || -risk.delta, reason, row.ts, net);
        breachSince = null;
      }
      if (toleranceMode && !exit && !missingHedgeRange && !missingHedgeRisk) {
        pending = { bar: row, delta: risk.delta, gamma: risk.gamma };
      }
    }
    return { hedgePnlUsd: state.pnlUsd, hedgeQuantity: state.quantity,
      intervalEndHedgeQuantity: state.quantity, hedgeCostUsd, intrabarGammaPnlUsd,
      hedgeTrades: trades, hedgeTrade: trades[0] || null, dataGap, invalidPrice,
      missingHedgeRange, missingHedgeRisk };
  };
};
