import { visitIntrabarPrices } from "./intrabarPath.js";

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
  const intrabar = config.hedgeEnabled && !plan.underlyingQuantity
    && (thresholdMode || config.hedgeMode === "tolerance");
  const scheduled = new Set(intrabar ? [] : buildDecisionTimes(plan, config).map(date => date.getTime() / 1000));
  const band = config.hedgeDeltaTolerance * plan.optionQuantityBtc;
  const threshold = config.hedgeDeltaThreshold * plan.optionQuantityBtc;
  const period = config.hedgeThresholdPeriodHours * 3600;
  const seconds = config.hedgeMonitorSeconds ?? 60;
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
    const dataGap = intrabar && previousTs != null && row.ts - previousTs !== 3600;
    const priorTs = previousTs;
    previousTs = row.ts;
    const invalidPrice = !(Number.isFinite(row.indexPrice) && row.indexPrice > 0);
    if (pending && !dataGap && !invalidPrice) {
      const { bar, delta, gamma } = pending;
      const close = Number.isFinite(bar.close) && bar.close > 0 ? bar.close : row.indexPrice;
      const high = Math.max(bar.high, close), low = Math.min(bar.low, close);
      const openingQuantity = state.quantity;
      const maxNet = Math.max(...[low, high].map(price =>
        Math.abs(delta + openingQuantity + gamma * (price - bar.indexPrice))));
      if (thresholdMode || maxNet >= band) {
        visitIntrabarPrices({ ...bar, high, low }, close, seconds, config.hedgePathSeed ?? 1, (price, ts) => {
          const optionDelta = delta + gamma * (price - bar.indexPrice);
          const net = optionDelta + state.quantity;
          if (band > 0 && Math.abs(net) >= band) {
            execute(price, -optionDelta, "tolerance_trigger", ts, net);
            intrabarGammaPnlUsd -= net * (row.indexPrice - price);
            breachSince = null;
          } else if (thresholdMode) {
            if (Math.abs(net) <= threshold) breachSince = null;
            else breachSince ??= ts;
          }
        });
      }
    } else breachSince = null;
    pending = null;
    const exit = row.ts === plan.exitTs;
    const missingHedgeRange = intrabar && !exit && !(Number.isFinite(row.low) && Number.isFinite(row.high)
      && row.low > 0 && row.low <= row.indexPrice && row.high >= row.indexPrice);
    const missingHedgeRisk = intrabar && !exit && ![risk.delta, risk.gamma].every(Number.isFinite);
    if (!invalidPrice) {
      execute(row.indexPrice, state.quantity, "mark", row.ts);
      const net = risk.delta + state.quantity;
      let reason;
      if (exit) reason = "exit";
      else if (plan.underlyingQuantity > 0) reason = "entry";
      else if (config.hedgeEnabled && Number.isFinite(net)) {
        if (row.ts === plan.entryTs) reason = "entry";
        else if (!intrabar && scheduled.has(row.ts)) reason = "scheduled";
        else if (intrabar && band > 0 && Math.abs(net) >= band) reason = "tolerance_open";
        else if (thresholdMode && Math.abs(net) > threshold) {
          breachSince ??= row.ts;
          const due = config.hedgeThresholdTiming === "scheduled"
            ? Math.floor((row.ts - plan.entryTs) / period) > Math.floor((priorTs - plan.entryTs) / period)
            : row.ts - breachSince >= period;
          if (due) reason = "threshold";
        } else if (thresholdMode) breachSince = null;
      }
      if (reason) {
        execute(row.indexPrice, exit ? 0 : plan.underlyingQuantity || -risk.delta, reason, row.ts, net);
        breachSince = null;
      }
      if (intrabar && !exit && !missingHedgeRange && !missingHedgeRisk) {
        pending = { bar: row, delta: risk.delta, gamma: risk.gamma };
      }
    }
    return { hedgePnlUsd: state.pnlUsd, hedgeQuantity: state.quantity,
      intervalEndHedgeQuantity: state.quantity, hedgeCostUsd, intrabarGammaPnlUsd,
      hedgeTrades: trades, hedgeTrade: trades[0] || null, dataGap, invalidPrice,
      missingHedgeRange, missingHedgeRisk };
  };
};
