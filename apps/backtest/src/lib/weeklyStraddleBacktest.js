import {
  blackScholesGreeks,
  normalizeVol,
  OPTION_PRICING_DAYS_PER_YEAR,
  PRECOMPUTED_DELTA_SCALE,
} from "./optionRisk.js";
import { exactOptionAttribution, entryIvOptionAttribution, markState } from "./exactOptionAttribution.js";
import { createHedgeReplay, buildDecisionTimes } from "./hedgeLifecycle.js";
import { assignUnderlyingHolding, extendUnderlyingHoldingDetail, isUnderlyingHoldingStructure } from "./underlyingHolding.js";
import { mean, sampleStdDev } from "./statistics.js";
import { requiredQuoteDteDays, selectDteBuckets } from "./backtestHistoryRequirements.js";

export { requiredQuoteDteDays };

/** Enter at the configured hour on every weekday (daily roll). */
export const ENTRY_WEEKDAY_EVERY_DAY = -1;

export const DEFAULT_BACKTEST_CONFIG = {
  start: new Date("2024-10-07T09:00:00Z"),
  end: new Date(),
  hourlyOffset: 8,
  entryHourUtc: 8,
  entryWeekday: 5,
  hedgeEnabled: true,
  hedgeIntervalHours: 24,
  hedgeMode: "time",
  hedgeDeltaTolerance: 0.05,
  hedgeDeltaThreshold: 0.05,
  hedgeThresholdPeriodHours: 24,
  hedgeCostBps: 0,
  exitMode: "after_days",
  holdToExpiry: false,
  exitHoldDays: 7,
  exitWeekday: 0,
  exitHourUtc: 20,
  longOption: false,
  targetDteDays: 7,
  farTargetDteDays: 14,
  minWeeklyDteDays: 4,
  maxWeeklyDteDays: 10,
  notionalUsd: 100_000,
  sizingMode: "notional",
  btcQuantity: 1,
  structure: "straddle",
  targetDelta: 0.25,
  wingDelta: 0.1,
  includeGreekAttribution: false,
};

export const collectScheduleEntryCandidates = (entryCandidatesBySchedule, config) => {
  const schedule = entryCandidatesBySchedule || new Map();
  const hour = Number(config.entryHourUtc);
  if (config.entryWeekday === ENTRY_WEEKDAY_EVERY_DAY) {
    const merged = [];
    for (let weekday = 0; weekday < 7; weekday += 1) {
      const bucket = schedule.get(weekday * 24 + hour);
      if (bucket?.length) merged.push(...bucket);
    }
    return merged.sort((a, b) => a.ts - b.ts);
  }
  return schedule.get(Number(config.entryWeekday) * 24 + hour) || [];
};

export const normalizeBacktestConfig = (input = {}) => {
  const config = { ...DEFAULT_BACKTEST_CONFIG, ...input };
  const entryHour = Number(config.entryHourUtc);
  const hourlyOffset = Number(config.hourlyOffset);
  config.entryHourUtc = Number.isFinite(entryHour)
    ? entryHour
    : Number.isFinite(hourlyOffset)
      ? hourlyOffset
      : DEFAULT_BACKTEST_CONFIG.entryHourUtc;
  config.hourlyOffset = config.entryHourUtc;

  const entryWeekday = Number(config.entryWeekday);
  config.entryWeekday =
    entryWeekday === ENTRY_WEEKDAY_EVERY_DAY
    || (Number.isInteger(entryWeekday) && entryWeekday >= 0 && entryWeekday <= 6)
      ? entryWeekday
      : DEFAULT_BACKTEST_CONFIG.entryWeekday;
  config.hedgeEnabled = config.hedgeEnabled !== false;
  config.hedgeIntervalHours = Math.max(
    1,
    Math.min(24, Math.round(Number(config.hedgeIntervalHours) || 24)),
  );
  config.hedgeMode = ["threshold", "tolerance"].includes(config.hedgeMode) ? config.hedgeMode : "time";
  const thresholdMode = config.hedgeMode === "threshold";
  const tolerance = Number(input.hedgeDeltaTolerance ?? (thresholdMode ? 0.25 : 0.05));
  config.hedgeDeltaTolerance = Number.isFinite(tolerance) && (tolerance > 0 || (thresholdMode && tolerance === 0))
    ? tolerance : DEFAULT_BACKTEST_CONFIG.hedgeDeltaTolerance;
  for (const [field, min, max] of [["hedgeThresholdPeriodHours", 1, 168]]) {
    if (!Number.isInteger(config[field]) || config[field] < min || config[field] > max)
      throw new RangeError(`Invalid ${field}`);
  }
  if (!Number.isFinite(config.hedgeCostBps) || config.hedgeCostBps < 0
    || !Number.isFinite(config.hedgeDeltaThreshold) || config.hedgeDeltaThreshold <= 0
    || (thresholdMode && tolerance !== 0 && !(tolerance >= config.hedgeDeltaThreshold)))
    throw new RangeError("Invalid hedge cost or threshold");
  const requestedExitMode = input.exitMode;
  config.exitMode = ["after_days", "weekly_schedule", "expiry"].includes(requestedExitMode)
    ? requestedExitMode
    : input.holdToExpiry === true
      ? "expiry"
      : DEFAULT_BACKTEST_CONFIG.exitMode;
  config.holdToExpiry = config.exitMode === "expiry";
  config.exitHoldDays = Math.max(
    1,
    Math.round(Number(config.exitHoldDays) || DEFAULT_BACKTEST_CONFIG.exitHoldDays),
  );
  const exitWeekday = Number(config.exitWeekday);
  config.exitWeekday = Number.isInteger(exitWeekday) && exitWeekday >= 0 && exitWeekday <= 6
    ? exitWeekday
    : DEFAULT_BACKTEST_CONFIG.exitWeekday;
  const exitHour = Number(config.exitHourUtc);
  config.exitHourUtc = Number.isInteger(exitHour) && exitHour >= 0 && exitHour <= 23
    ? exitHour
    : DEFAULT_BACKTEST_CONFIG.exitHourUtc;
  config.longOption = Boolean(config.longOption);
  if (isUnderlyingHoldingStructure(config.structure)) {
    config.longOption = false;
    config.hedgeEnabled = false;
  }
  config.sizingMode = config.sizingMode === "btc" ? "btc" : "notional";
  config.btcQuantity = Math.max(
    0,
    Number(config.btcQuantity) || DEFAULT_BACKTEST_CONFIG.btcQuantity,
  );
  if (isUnderlyingHoldingStructure(config.structure)) {
    config.sizingMode = "btc";
    config.btcQuantity = 1;
  }
  config.targetDelta = Math.abs(
    Number(config.targetDelta) || DEFAULT_BACKTEST_CONFIG.targetDelta,
  );
  config.wingDelta = Math.abs(Number(config.wingDelta));
  if (["call_spread", "put_spread", "condor"].includes(config.structure)
    && !(config.wingDelta > 0 && config.wingDelta < config.targetDelta && config.targetDelta <= 0.5)) {
    throw new RangeError("Spread deltas must satisfy 0 < wing delta < near delta <= 0.5");
  }
  if (config.structure === "butterfly" && !(config.wingDelta > 0 && config.wingDelta < 0.5)) {
    throw new RangeError("Butterfly wing delta must satisfy 0 < wing delta < 0.5");
  }
  config.includeGreekAttribution = config.includeGreekAttribution === true;
  return config;
};

export const nextWeeklyExitTs = (entryTs, exitWeekday, exitHourUtc) => {
  if (![entryTs, exitWeekday, exitHourUtc].every(Number.isFinite)) return Number.NaN;
  const entry = new Date(entryTs * 1000);
  const daysAhead = (exitWeekday - entry.getUTCDay() + 7) % 7;
  let exitTs = Date.UTC(
    entry.getUTCFullYear(),
    entry.getUTCMonth(),
    entry.getUTCDate() + daysAhead,
    exitHourUtc,
  ) / 1000;
  if (exitTs <= entryTs) exitTs += 7 * 86_400;
  return exitTs;
};

export const computeMaxDrawdown = (rows = []) => {
  let peak = 0;
  let drawdown = 0;
  for (const row of rows) {
    const equity = Number(row.endingEquityUsd);
    if (!Number.isFinite(equity)) continue;
    peak = Math.max(peak, equity);
    drawdown = Math.min(drawdown, equity - peak);
  }
  return drawdown;
};

const buildAggregateQuotes = ({ quoteSnapshots, instruments, indexByTs }) => {
  const quotes = [];
  for (const [ts, entries] of quoteSnapshots) {
    const index = indexByTs.get(ts);
    if (!index) continue;
    for (const [instrumentId, markPrice, iv, deltaScaled] of entries) {
      const instrument = instruments[instrumentId];
      if (!instrument) continue;
      const dteDays = (instrument.expirationTs - ts) / 86_400;
      if (dteDays <= 0) continue;
      const delta = deltaScaled / PRECOMPUTED_DELTA_SCALE;
      if (!Number.isFinite(delta)) continue;
      quotes.push({
        ts,
        instrumentId,
        markPrice,
        expirationTs: instrument.expirationTs,
        strike: instrument.strike,
        optionType: instrument.optionType,
        indexPrice: index.indexPrice,
        dteDays,
        impliedVol: normalizeVol(iv),
        delta,
      });
    }
  }
  return quotes;
};

const buildDetailQuotes = ({
  quoteSnapshots,
  instruments,
  indexByTs,
  selectedExpirationTs,
}) => {
  const quotes = [];
  for (const [ts, entries] of quoteSnapshots) {
    const index = indexByTs.get(ts);
    if (!index) continue;
    for (const [instrumentId, markPrice, iv, deltaScaled] of entries) {
      const instrument = instruments[instrumentId];
      if (!instrument || !selectedExpirationTs.has(instrument.expirationTs)) continue;
      const dteDays = (instrument.expirationTs - ts) / 86_400;
      if (dteDays <= 0) continue;
      const risk = blackScholesGreeks({
        spot: index.indexPrice,
        strike: instrument.strike,
        yearsToExpiry: dteDays / OPTION_PRICING_DAYS_PER_YEAR,
        impliedVol: iv,
        optionType: instrument.optionType,
      });
      const delta = deltaScaled / PRECOMPUTED_DELTA_SCALE;
      if (!Number.isFinite(delta)) continue;
      quotes.push({
        ts,
        instrumentId,
        markPrice,
        expirationTs: instrument.expirationTs,
        strike: instrument.strike,
        optionType: instrument.optionType,
        indexPrice: index.indexPrice,
        dteDays,
        ...risk,
        delta,
      });
    }
  }
  return quotes;
};

const buildEntryExpirations = ({ entryCandidates, dataEnd, config }) => {
  const bestByEntryTs = new Map();
  const startTs = config.start.getTime() / 1000;
  const dataEndTs = Math.min(
    dataEnd.getTime() / 1000,
    config.end.getTime() / 1000,
  );
  for (const quote of entryCandidates) {
    if (
      quote.ts < startTs ||
      quote.ts > dataEndTs ||
      quote.dteDays < config.minWeeklyDteDays ||
      quote.dteDays > config.maxWeeklyDteDays ||
      quote.expirationTs > dataEndTs
    ) {
      continue;
    }

    const dteDistance = Math.abs(quote.dteDays - config.targetDteDays);
    const current = bestByEntryTs.get(quote.ts);
    if (
      !current ||
      dteDistance < current.dteDistance ||
      (dteDistance === current.dteDistance && quote.expirationTs < current.expirationTs)
    ) {
      bestByEntryTs.set(quote.ts, {
        entryTs: quote.ts,
        expirationTs: quote.expirationTs,
        entryDteDays: quote.dteDays,
        dteDistance,
      });
    }
  }
  return [...bestByEntryTs.values()].sort((a, b) => a.entryTs - b.entryTs);
};

const closestByDelta = ({ rows, targetDelta, indexPrice }) => {
  let selected = null;
  for (const row of rows) {
    const deltaDistance = Math.abs(row.delta - targetDelta);
    const strikeDistance = Math.abs(row.strike - indexPrice);
    if (
      !selected ||
      deltaDistance < selected.deltaDistance ||
      (deltaDistance === selected.deltaDistance &&
        strikeDistance < selected.strikeDistance) ||
      (deltaDistance === selected.deltaDistance &&
        strikeDistance === selected.strikeDistance &&
        row.strike < selected.row.strike)
    ) {
      selected = { row, deltaDistance, strikeDistance };
    }
  }
  return selected?.row || null;
};

const quantityForSpot = (config, spot) =>
  config.sizingMode === "btc"
    ? Math.max(0, Number(config.btcQuantity) || 1)
    : config.notionalUsd / spot;

// Select the pair together so a sparse chain cannot collapse both targets onto
// one strike. Tie-break by strikes to keep selection independent of quote order.
const selectVerticalLegs = ({ group, entryIndexPrice, config, optionType }) => {
  const isCall = (optionType || (config.structure === "put_spread" ? "P" : "C")) === "C";
  const rows = (isCall ? group.calls : [...group.putsByStrike.values()])
    .filter(row => Number.isFinite(row.delta)
      && (isCall ? row.strike >= entryIndexPrice : row.strike <= entryIndexPrice)
      && (config.structure !== "condor" || row.strike !== entryIndexPrice))
    .sort((a, b) => a.strike - b.strike);
  let selected = null;
  for (const near of rows) {
    for (const wing of rows) {
      if (!(isCall ? wing.strike > near.strike : wing.strike < near.strike)) continue;
      const metric = Math.abs(Math.abs(near.delta) - config.targetDelta)
        + Math.abs(Math.abs(wing.delta) - config.wingDelta);
      if (!selected || metric < selected.selectionMetric) {
        const quantity = quantityForSpot(config, entryIndexPrice);
        selected = {
          legs: [{ quote: near, quantity: -quantity }, { quote: wing, quantity }],
          sizingStrike: near.strike,
          selectionMetric: metric,
        };
      }
    }
  }
  return selected;
};

const selectButterflyLegs = ({ group, entryIndexPrice, config }) => {
  let selected = null;
  for (const call of [...group.calls].sort((a, b) => a.strike - b.strike)) {
    const put = group.putsByStrike.get(call.strike);
    if (!put) continue;
    const callWing = closestByDelta({
      rows: group.calls.filter(row => row.strike > call.strike),
      targetDelta: config.wingDelta,
      indexPrice: entryIndexPrice,
    });
    const putWing = closestByDelta({
      rows: [...group.putsByStrike.values()].filter(row => row.strike < call.strike),
      targetDelta: -config.wingDelta,
      indexPrice: entryIndexPrice,
    });
    if (!callWing || !putWing) continue;
    const strikeDistance = Math.abs(call.strike - entryIndexPrice);
    if (selected && strikeDistance >= selected.selectionMetric) continue;
    const quantity = quantityForSpot(config, entryIndexPrice);
    selected = {
      legs: [
        { quote: call, quantity: -quantity },
        { quote: put, quantity: -quantity },
        { quote: callWing, quantity },
        { quote: putWing, quantity },
      ],
      sizingStrike: call.strike,
      selectionMetric: strikeDistance,
    };
  }
  return selected;
};

const selectLegs = ({ group, entryIndexPrice, config }) => {
  if (config.structure === "butterfly") {
    return selectButterflyLegs({ group, entryIndexPrice, config });
  }
  if (config.structure === "condor") {
    const callSpread = selectVerticalLegs({ group, entryIndexPrice, config, optionType: "C" });
    const putSpread = selectVerticalLegs({ group, entryIndexPrice, config, optionType: "P" });
    if (!callSpread || !putSpread) return null;
    return {
      legs: [...callSpread.legs, ...putSpread.legs],
      sizingStrike: entryIndexPrice,
      selectionMetric: callSpread.selectionMetric + putSpread.selectionMetric,
    };
  }
  if (["call_spread", "put_spread"].includes(config.structure)) {
    return selectVerticalLegs({ group, entryIndexPrice, config });
  }
  if (config.structure === "straddle") {
    let selected = null;
    for (const call of group.calls) {
      const put = group.putsByStrike.get(call.strike);
      if (!put) continue;
      const strikeDistance = Math.abs(call.strike - entryIndexPrice);
      if (
        !selected ||
        strikeDistance < selected.strikeDistance ||
        (strikeDistance === selected.strikeDistance && call.strike < selected.call.strike)
      ) {
        selected = { call, put, strikeDistance };
      }
    }
    if (!selected) return null;
    const qty = quantityForSpot(config, entryIndexPrice);
    return {
      legs: [
        { quote: selected.call, quantity: -qty },
        { quote: selected.put, quantity: -qty },
      ],
      sizingStrike: selected.call.strike,
      selectionMetric: selected.strikeDistance,
    };
  }

  const targetDelta = Number.isFinite(Number(config.targetDelta))
    ? Math.abs(Number(config.targetDelta))
    : 0.25;
  const call = closestByDelta({
    rows: group.calls.filter((row) => row.strike >= entryIndexPrice),
    targetDelta,
    indexPrice: entryIndexPrice,
  }) || closestByDelta({
    rows: group.calls,
    targetDelta,
    indexPrice: entryIndexPrice,
  });
  const put = closestByDelta({
    rows: [...group.putsByStrike.values()].filter((row) => row.strike <= entryIndexPrice),
    targetDelta: -targetDelta,
    indexPrice: entryIndexPrice,
  }) || closestByDelta({
    rows: [...group.putsByStrike.values()],
    targetDelta: -targetDelta,
    indexPrice: entryIndexPrice,
  });

  if (config.structure === "call" || config.structure === "covered_call") {
    if (!call) return null;
    return {
      legs: [
        { quote: call, quantity: -quantityForSpot(config, entryIndexPrice) },
      ],
      sizingStrike: call.strike,
      selectionMetric: Math.abs(call.delta - targetDelta),
    };
  }
  if (config.structure === "put") {
    if (!put) return null;
    return {
      legs: [
        { quote: put, quantity: -quantityForSpot(config, entryIndexPrice) },
      ],
      sizingStrike: put.strike,
      selectionMetric: Math.abs(put.delta + targetDelta),
    };
  }
  if (!call || !put) return null;
  const callQty = -quantityForSpot(config, entryIndexPrice);
  const putAbsQty = quantityForSpot(config, entryIndexPrice);
  return {
    legs: [
      { quote: call, quantity: callQty },
      { quote: put, quantity: ["risk_reversal", "collar"].includes(config.structure) ? putAbsQty : -putAbsQty },
    ],
    sizingStrike: entryIndexPrice,
    selectionMetric:
      Math.abs(call.delta - targetDelta) + Math.abs(put.delta + targetDelta),
  };
};

const selectCalendarLegs = ({ nearGroup, farGroup, entryIndexPrice, config }) => {
  let selected = null;
  for (const nearCall of nearGroup.calls) {
    const nearPut = nearGroup.putsByStrike.get(nearCall.strike);
    const farCall = farGroup.calls.find((quote) => quote.strike === nearCall.strike);
    const farPut = farGroup.putsByStrike.get(nearCall.strike);
    if (!nearPut || !farCall || !farPut) continue;
    const strikeDistance = Math.abs(nearCall.strike - entryIndexPrice);
    if (!selected || strikeDistance < selected.strikeDistance) {
      selected = { nearCall, nearPut, farCall, farPut, strikeDistance };
    }
  }
  if (!selected) return null;
  const quantity = quantityForSpot(config, entryIndexPrice);
  return {
    // Base orientation is the short calendar. The Side toggle reverses all legs.
    legs: [
      { quote: selected.nearCall, quantity },
      { quote: selected.nearPut, quantity },
      { quote: selected.farCall, quantity: -quantity },
      { quote: selected.farPut, quantity: -quantity },
    ],
    sizingStrike: selected.nearCall.strike,
    selectionMetric: selected.strikeDistance,
  };
};

const buildQuoteLookup = (quotes) => {
  const quoteByTsInstrumentId = new Map();
  for (const quote of quotes) {
    let quotesAtTs = quoteByTsInstrumentId.get(quote.ts);
    if (!quotesAtTs) {
      quotesAtTs = new Map();
      quoteByTsInstrumentId.set(quote.ts, quotesAtTs);
    }
    quotesAtTs.set(quote.instrumentId, quote);
  }
  return quoteByTsInstrumentId;
};

const quoteAt = (quoteByTsInstrumentId, ts, instrumentId) =>
  quoteByTsInstrumentId.get(ts)?.get(instrumentId);

const openingPortfolioRisk = (legQuotes, indexRow, includeGamma) => {
  if (!legQuotes.every(({ quote }) => Number.isFinite(quote?.delta))) {
    return { delta: Number.NaN, gamma: Number.NaN };
  }
  const delta = legQuotes.reduce((total, { leg, quote }) => total + leg.quantity * quote.delta, 0);
  const gamma = includeGamma ? legQuotes.reduce((total, { leg, quote }) => {
    const legGamma = Number.isFinite(quote.gamma) ? quote.gamma : blackScholesGreeks({
      spot: indexRow.indexPrice,
      strike: leg.strike,
      yearsToExpiry: (leg.expirationTs - indexRow.ts) / (OPTION_PRICING_DAYS_PER_YEAR * 86_400),
      impliedVol: quote.impliedVol,
      optionType: leg.optionType,
    }).gamma;
    return total + leg.quantity * legGamma;
  }, 0) : Number.NaN;
  return { delta, gamma };
};

const buildQuoteGroups = (quotes) => {
  const quoteGroupsByEntry = new Map();
  const expiryGroupsByEntry = new Map();
  for (const quote of quotes) {
    let groupsAtEntry = quoteGroupsByEntry.get(quote.ts);
    if (!groupsAtEntry) {
      groupsAtEntry = new Map();
      quoteGroupsByEntry.set(quote.ts, groupsAtEntry);
    }
    let group = groupsAtEntry.get(quote.expirationTs);
    if (!group) {
      group = {
        calls: [],
        putsByStrike: new Map(),
        expirationTs: quote.expirationTs,
        dteDays: quote.dteDays,
      };
      groupsAtEntry.set(quote.expirationTs, group);
      if (!expiryGroupsByEntry.has(quote.ts)) expiryGroupsByEntry.set(quote.ts, []);
      expiryGroupsByEntry.get(quote.ts).push(group);
    }
    if (quote.optionType === "C") {
      group.calls.push(quote);
    } else if (quote.optionType === "P") {
      group.putsByStrike.set(quote.strike, quote);
    }
  }
  const entryCandidates = [...quoteGroupsByEntry.values()]
    .flatMap((groupsAtEntry) => [...groupsAtEntry.values()])
    .map((group) => group.calls[0] || group.putsByStrike.values().next().value)
    .filter(Boolean);
  const scheduleKeyByTs = new Map();
  const entryCandidatesBySchedule = new Map();
  for (const quote of entryCandidates) {
    let scheduleKey = scheduleKeyByTs.get(quote.ts);
    if (scheduleKey == null) {
      const date = new Date(quote.ts * 1000);
      scheduleKey = date.getUTCDay() * 24 + date.getUTCHours();
      scheduleKeyByTs.set(quote.ts, scheduleKey);
    }
    if (!entryCandidatesBySchedule.has(scheduleKey)) {
      entryCandidatesBySchedule.set(scheduleKey, []);
    }
    entryCandidatesBySchedule.get(scheduleKey).push(quote);
  }
  return {
    quoteGroupsByEntry,
    expiryGroupsByEntry,
    entryCandidatesBySchedule,
  };
};

const buildEntryPlan = ({
  quotes,
  entryExpirations,
  config,
  quoteGroups,
  instrumentNamesById = [],
  maxQuoteDteDays,
}) => {
  const { quoteGroupsByEntry, expiryGroupsByEntry } =
    quoteGroups || buildQuoteGroups(quotes);

  // entryExpirations is ordered by entryTs; this loop preserves that order.
  const plans = [];
  let positionAvailableAtMs = Number.NEGATIVE_INFINITY;
  for (const entry of entryExpirations) {
    const entryTimeMs = entry.entryTs * 1000;
    const expirationMs = entry.expirationTs * 1000;
    const entryDate = new Date(entryTimeMs);
    if (entryDate.getUTCHours() !== config.entryHourUtc) continue;
    if (
      config.entryWeekday !== ENTRY_WEEKDAY_EVERY_DAY
      && entryDate.getUTCDay() !== config.entryWeekday
    ) {
      continue;
    }
    // This is a single-position strategy. Skip candidate entries while the
    // previously accepted trade is still open. A same-timestamp close/reopen
    // is allowed.
    if (entryTimeMs < positionAvailableAtMs) continue;

    const group = quoteGroupsByEntry.get(entry.entryTs)?.get(entry.expirationTs);
    if (!group) continue;
    const entryIndexPrice =
      group.calls[0]?.indexPrice ?? [...group.putsByStrike.values()][0]?.indexPrice;
    let selected;
    if (config.structure === "calendar_spread") {
      const farGroup = (expiryGroupsByEntry.get(entry.entryTs) || [])
        .filter((candidate) => candidate.expirationTs > entry.expirationTs
          && candidate.dteDays <= maxQuoteDteDays)
        .sort((a, b) =>
          Math.abs(a.dteDays - config.farTargetDteDays) -
          Math.abs(b.dteDays - config.farTargetDteDays)
        )[0];
      selected = farGroup
        ? selectCalendarLegs({ nearGroup: group, farGroup, entryIndexPrice, config })
        : null;
    } else {
      selected = selectLegs({ group, entryIndexPrice, config });
    }
    if (selected) {
      const legs = selected.legs.map(({ quote, quantity }) => ({
        instrumentId: quote.instrumentId,
        instrumentName:
          instrumentNamesById[quote.instrumentId] || `Instrument ${quote.instrumentId}`,
        optionType: quote.optionType,
        strike: quote.strike,
        expiration: new Date(quote.expirationTs * 1000),
        expirationTs: quote.expirationTs,
        entryPrice: quote.markPrice,
        entryDelta: quote.delta,
        entryImpliedVol: quote.impliedVol,
        quantity: config.longOption ? -quantity : quantity,
      }));
      const entryOptionCashflowUsd = -legs.reduce(
        (cashflow, leg) => cashflow + leg.quantity * leg.entryPrice,
        0,
      );
      let requestedExitMs;
      if (config.exitMode === "expiry") {
        requestedExitMs = expirationMs;
      } else if (config.exitMode === "weekly_schedule") {
        requestedExitMs = nextWeeklyExitTs(
          entry.entryTs,
          config.exitWeekday,
          config.exitHourUtc,
        ) * 1000;
      } else {
        requestedExitMs = entryTimeMs +
          Math.max(1, Math.round(config.exitHoldDays)) * 86_400_000;
      }
      const exitMs = Math.min(requestedExitMs, expirationMs);
      const entryTime = new Date(entryTimeMs);
      const expiration = new Date(expirationMs);
      const exitTime = new Date(exitMs);
      plans.push({
        hourlyOffset: config.hourlyOffset,
        entryHourUtc: config.entryHourUtc,
        entryWeekday: config.entryWeekday,
        hedgeEnabled: config.hedgeEnabled,
        hedgeIntervalHours: config.hedgeIntervalHours,
        hedgeMode: config.hedgeMode,
        hedgeDeltaTolerance: config.hedgeDeltaTolerance,
        hedgeCostBps: config.hedgeCostBps,
        hedgeDeltaThreshold: config.hedgeDeltaThreshold,
        hedgeThresholdPeriodHours: config.hedgeThresholdPeriodHours,
        hedgeModel: config.hedgeMode === "time" ? "scheduled" : "ohlc_sampled_band_v1",
        exitMode: config.exitMode,
        holdToExpiry: config.holdToExpiry,
        exitHoldDays: config.exitHoldDays,
        exitWeekday: config.exitWeekday,
        exitHourUtc: config.exitHourUtc,
        structure: config.structure,
        underlyingQuantity: isUnderlyingHoldingStructure(config.structure) ? -legs[0].quantity : 0,
        longOption: config.longOption,
        targetDelta: config.targetDelta,
        wingDelta: config.wingDelta,
        entryTime,
        entryTs: entry.entryTs,
        expiration,
        expirationTs: entry.expirationTs,
        exitTime,
        exitTs: exitMs / 1000,
        exitAtExpiry: exitMs === expirationMs,
        dteDays: entry.entryDteDays,
        strike: selected.sizingStrike,
        legs,
        entryIndexPrice,
        notionalUsd: config.notionalUsd,
        sizingMode: config.sizingMode,
        btcQuantity: config.btcQuantity,
        investmentUsd: config.sizingMode === "btc"
          ? config.btcQuantity * entryIndexPrice
          : config.notionalUsd,
        optionQuantityBtc: Math.abs(legs[0]?.quantity || 0),
        entryOptionCashflowUsd,
        selectionMetric: selected.selectionMetric,
      });
      positionAvailableAtMs = exitMs;
    }
  }

  return plans.map((plan, index) => ({
    ...plan,
    cycle: index + 1,
    entryStraddleMark: plan.legs.reduce((total, leg) => total + leg.entryPrice, 0),
    premiumReceivedUsd: plan.entryOptionCashflowUsd,
  }));
};

export const buildCycleDetail = (args) => {
  const rows = buildOptionCycleDetail(args);
  return isUnderlyingHoldingStructure(args.plan?.structure)
    ? extendUnderlyingHoldingDetail(rows, args.plan, args.preparedData?.indexRows || [])
    : rows;
};

const buildOptionCycleDetail = ({ plan, preparedData, config: inc = {} }) => {
  if (!plan || !preparedData) return [];
  const config = normalizeBacktestConfig(inc);
  const indexRows = (preparedData.indexRows || [])
    .filter((row) => row.ts >= plan.entryTs && row.ts <= plan.exitTs)
    .sort((a, b) => a.ts - b.ts);
  const quoteByTsInstrumentId = preparedData.indexes?.quoteByTsInstrumentId
    || buildQuoteLookup(preparedData.quotes || []);
  const replayHedge = createHedgeReplay({ plan, config });

  let previousIndexPrice = null;
  let previousTs = null;
  let previousLegQuotes = null;
  let previousTotalPnlUsd = null;
  let previousHedgePnlUsd = 0;
  let cumulativeThetaPnlUsd = 0;
  let cumulativeGammaPnlUsd = 0;
  let cumulativeVegaPnlUsd = 0;
  let cumulativeVannaPnlUsd = 0;
  let cumulativeVolgaPnlUsd = 0;
  let cumulativeNetDeltaMtmUsd = 0;
  let cumulativeResidualPnlUsd = 0;
  let cumulativeThetaEntryIvPnlUsd = 0;
  let cumulativeGammaEntryIvPnlUsd = 0;
  let cumulativeNetDeltaEntryIvMtmUsd = 0;
  let cumulativeIvMtmUsd = 0;

  // σ_entry per leg: fit once from the entry quote (sticky strike). This is
  // the vol you actually sold; theta, gamma and the linear delta term for the
  // entry-IV series are all evaluated at this σ for the whole cycle.
  const legEntrySigmas = plan.legs.map((leg) => {
    const spot = Number(plan.entryIndexPrice);
    const ts = Number(plan.entryTs);
    const entryMark = Number(leg.entryPrice);
    const entryIv = Number(leg.entryImpliedVol);
    if (![spot, ts, entryMark].every(Number.isFinite)) {
      return Number.isFinite(entryIv) ? normalizeVol(entryIv) : Number.NaN;
    }
    const fitted = markState(leg, spot, ts, entryMark, entryIv);
    return Number.isFinite(fitted.sigma) && fitted.sigma > 0
      ? fitted.sigma
      : Number.isFinite(entryIv) ? normalizeVol(entryIv) : Number.NaN;
  });

  return indexRows.map((indexRow) => {
    const legQuotes = plan.legs.map((leg) => {
      const quote = quoteAt(quoteByTsInstrumentId, indexRow.ts, leg.instrumentId);
      if (!quote || Number.isFinite(quote.gamma) && Number.isFinite(quote.vanna)) {
        return { leg, quote };
      }
      const yearsToExpiry = (leg.expirationTs - indexRow.ts) /
        (OPTION_PRICING_DAYS_PER_YEAR * 86_400);
      const risk = blackScholesGreeks({
        spot: indexRow.indexPrice,
        strike: leg.strike,
        yearsToExpiry,
        impliedVol: quote.impliedVol,
        optionType: leg.optionType,
      });
      return { leg, quote: { ...risk, ...quote } };
    });
    const hedgeStep = replayHedge(indexRow, openingPortfolioRisk(
      legQuotes, indexRow, config.hedgeMode !== "time",
    ));
    const { hedgePnlUsd } = hedgeStep;

    const legMarks = legQuotes.map(({ leg, quote }) => {
      const expiresNow = indexRow.ts === leg.expirationTs;
      const mark = expiresNow
        ? (leg.optionType === "C"
            ? Math.max(indexRow.indexPrice - leg.strike, 0)
            : Math.max(leg.strike - indexRow.indexPrice, 0))
        : quote?.markPrice;
      return { leg, mark };
    });
    const hasMarks = legMarks.every(({ mark }) => Number.isFinite(mark));
    const optionPnlUsd = hasMarks
      ? plan.entryOptionCashflowUsd + legMarks.reduce(
          (value, { leg, mark }) => value + leg.quantity * mark,
          0,
        )
      : Number.NaN;

    const totalPnlUsd = Number.isFinite(optionPnlUsd) ? optionPnlUsd + hedgePnlUsd : Number.NaN;
    let thetaPnlIncrementUsd = 0;
    let gammaPnlIncrementUsd = 0;
    let vegaPnlIncrementUsd = 0;
    let deltaPnlIncrementUsd = 0;
    let thetaEntryIvIncrementUsd = 0;
    let gammaEntryIvIncrementUsd = 0;
    let deltaEntryIvLinearIncrementUsd = 0;
    let ivMtmIncrementUsd = 0;
    if (
      previousIndexPrice != null &&
      previousTs != null &&
      previousLegQuotes?.length === plan.legs.length
    ) {
      // Hedge execution is unchanged. Attribute every observed interval under
      // both conventions: the prevailing-IV waterfall (time -> IV -> spot) and
      // an entry-IV waterfall that freezes σ at its cycle-entry value. The
      // hedge drift bucket combines the hedge ledger increment with the linear
      // delta term from each convention respectively.
      const fixedHedgePnl = hedgePnlUsd - previousHedgePnlUsd - hedgeStep.intrabarGammaPnlUsd + hedgeStep.hedgeCostUsd;
      deltaPnlIncrementUsd = fixedHedgePnl;
      gammaPnlIncrementUsd = hedgeStep.intrabarGammaPnlUsd;
      gammaEntryIvIncrementUsd = hedgeStep.intrabarGammaPnlUsd;
      deltaEntryIvLinearIncrementUsd = 0;
      plan.legs.forEach((leg, index) => {
        const previousQuote = previousLegQuotes[index];
        const currentQuote = legQuotes[index]?.quote;
        const currentMark = legMarks[index].mark;
        if (![previousQuote?.markPrice, previousQuote?.delta, currentMark].every(Number.isFinite)) return;
        const parts = exactOptionAttribution({
          leg,
          previous: { spot: previousIndexPrice, ts: previousTs, mark: previousQuote.markPrice,
            impliedVol: previousQuote.impliedVol, delta: previousQuote.delta },
          current: { spot: indexRow.indexPrice, ts: indexRow.ts, mark: currentMark,
            impliedVol: currentQuote?.impliedVol ?? previousQuote.impliedVol },
        });
        thetaPnlIncrementUsd += parts.theta;
        vegaPnlIncrementUsd += parts.vega;
        gammaPnlIncrementUsd += parts.gamma;
        deltaPnlIncrementUsd += parts.delta;
        const sigma = legEntrySigmas[index];
        if (Number.isFinite(sigma) && sigma > 0) {
          const entryParts = entryIvOptionAttribution({
            leg, sigma,
            previous: { spot: previousIndexPrice, ts: previousTs, mark: previousQuote.markPrice },
            current: { spot: indexRow.indexPrice, ts: indexRow.ts, mark: currentMark },
          });
          thetaEntryIvIncrementUsd += entryParts.theta;
          gammaEntryIvIncrementUsd += entryParts.gamma;
          deltaEntryIvLinearIncrementUsd += entryParts.delta;
          ivMtmIncrementUsd += entryParts.ivMtm;
        }
      });
      cumulativeThetaPnlUsd += thetaPnlIncrementUsd;
      cumulativeGammaPnlUsd += gammaPnlIncrementUsd;
      cumulativeVegaPnlUsd += vegaPnlIncrementUsd;
      cumulativeNetDeltaMtmUsd += deltaPnlIncrementUsd;
      cumulativeThetaEntryIvPnlUsd += thetaEntryIvIncrementUsd;
      cumulativeGammaEntryIvPnlUsd += gammaEntryIvIncrementUsd;
      cumulativeNetDeltaEntryIvMtmUsd += fixedHedgePnl + deltaEntryIvLinearIncrementUsd;
      cumulativeIvMtmUsd += ivMtmIncrementUsd;
      if (Number.isFinite(previousTotalPnlUsd) && Number.isFinite(totalPnlUsd)) {
        cumulativeResidualPnlUsd +=
          totalPnlUsd - previousTotalPnlUsd -
          deltaPnlIncrementUsd - thetaPnlIncrementUsd -
          gammaPnlIncrementUsd - vegaPnlIncrementUsd;
      }
    }

    if (previousIndexPrice == null) cumulativeResidualPnlUsd -= hedgeStep.hedgeCostUsd;
    previousIndexPrice = indexRow.indexPrice;
    previousTs = indexRow.ts;
    previousLegQuotes = legQuotes.map(({ quote }) => quote);
    previousTotalPnlUsd = totalPnlUsd;
    previousHedgePnlUsd = hedgePnlUsd;
    return {
      ts: indexRow.ts,
      dateTime: new Date(indexRow.ts * 1000),
      indexPrice: indexRow.indexPrice,
      legMarks: legMarks.map(({ leg, mark }) => ({ instrumentName: leg.instrumentName, mark })),
      combinedMark: hasMarks ? legMarks.reduce((total, { mark }) => total + mark, 0) : Number.NaN,
      optionPnlUsd,
      hedgePnlUsd,
      totalPnlUsd,
      cumulativeThetaPnlUsd,
      cumulativeGammaPnlUsd,
      cumulativeVegaPnlUsd,
      cumulativeVannaPnlUsd,
      cumulativeVolgaPnlUsd,
      cumulativeNetDeltaMtmUsd,
      cumulativeResidualPnlUsd,
      cumulativeThetaEntryIvPnlUsd,
      cumulativeGammaEntryIvPnlUsd,
      cumulativeNetDeltaEntryIvMtmUsd,
      cumulativeIvMtmUsd,
      ...hedgeStep,
    };
  });
};

const buildGreekAttributionByCycle = ({ entryPlan, preparedData, config }) => {
  const attributionByCycle = new Map();
  for (const plan of entryPlan) {
    const rows = buildCycleDetail({ plan, preparedData, config });
    const last = rows.at(-1);
    if (!last || !Number.isFinite(last.totalPnlUsd)) continue;
    const greekPnl = {
      netDelta: Number(last.cumulativeNetDeltaMtmUsd) || 0,
      theta: Number(last.cumulativeThetaPnlUsd) || 0,
      gamma: Number(last.cumulativeGammaPnlUsd) || 0,
      vega: Number(last.cumulativeVegaPnlUsd) || 0,
      vanna: Number(last.cumulativeVannaPnlUsd) || 0,
      volga: Number(last.cumulativeVolgaPnlUsd) || 0,
      thetaEntryIv: Number(last.cumulativeThetaEntryIvPnlUsd) || 0,
      gammaEntryIv: Number(last.cumulativeGammaEntryIvPnlUsd) || 0,
      netDeltaEntryIv: Number(last.cumulativeNetDeltaEntryIvMtmUsd) || 0,
      ivMtm: Number(last.cumulativeIvMtmUsd) || 0,
    };
    const prevailingKeys = ["netDelta", "theta", "gamma", "vega", "vanna", "volga"];
    const explainedPnl = prevailingKeys.reduce((sum, key) => sum + greekPnl[key], 0);
    greekPnl.residual = last.totalPnlUsd - explainedPnl;
    const entryIvExplained = greekPnl.thetaEntryIv + greekPnl.gammaEntryIv
      + greekPnl.netDeltaEntryIv + greekPnl.ivMtm;
    greekPnl.residualEntryIv = last.totalPnlUsd - entryIvExplained;
    const greekPnlTimeline = rows.map((row, index) => {
      const previous = rows[index - 1];
      const difference = (key) => previous
        ? (Number(row[key]) || 0) - (Number(previous[key]) || 0)
        : 0;
      const intervalPnlUsd = previous
        ? (Number(row.totalPnlUsd) || 0) - (Number(previous.totalPnlUsd) || 0)
        : 0;
      const netDeltaPnlUsd = difference("cumulativeNetDeltaMtmUsd");
      const gammaThetaPnlUsd = difference("cumulativeGammaPnlUsd")
        + difference("cumulativeThetaPnlUsd");
      const vegaPnlUsd = difference("cumulativeVegaPnlUsd");
      const vannaPnlUsd = difference("cumulativeVannaPnlUsd");
      const volgaPnlUsd = difference("cumulativeVolgaPnlUsd");
      const residualPnlUsd = intervalPnlUsd - netDeltaPnlUsd - gammaThetaPnlUsd
        - vegaPnlUsd - vannaPnlUsd - volgaPnlUsd;
      const netDeltaEntryIvPnlUsd = difference("cumulativeNetDeltaEntryIvMtmUsd");
      const gammaThetaEntryIvPnlUsd = difference("cumulativeGammaEntryIvPnlUsd")
        + difference("cumulativeThetaEntryIvPnlUsd");
      const ivMtmPnlUsd = difference("cumulativeIvMtmUsd");
      const residualEntryIvPnlUsd = intervalPnlUsd - netDeltaEntryIvPnlUsd
        - gammaThetaEntryIvPnlUsd - ivMtmPnlUsd;
      return {
        ts: row.ts,
        indexPrice: row.indexPrice,
        intervalPnlUsd,
        netDeltaPnlUsd,
        gammaThetaPnlUsd,
        vegaPnlUsd,
        vannaPnlUsd,
        volgaPnlUsd,
        residualPnlUsd,
        netDeltaEntryIvPnlUsd,
        gammaThetaEntryIvPnlUsd,
        ivMtmPnlUsd,
        residualEntryIvPnlUsd,
      };
    });
    const attributionSteps = Math.max(0, rows.length - 1);
    attributionByCycle.set(plan.cycle, {
      greekPnl,
      greekPnlTimeline,
      attributionSteps,
      meanAttributionIntervalHours: attributionSteps
        ? (rows.at(-1).ts - rows[0].ts) / 3_600 / attributionSteps
        : Number.NaN,
    });
  }
  return attributionByCycle;
};

const PORTFOLIO_ATTRIBUTION_FIELDS = [
  ["intervalPnlUsd", "cumulativeTotalPnlUsd"],
  ["netDeltaPnlUsd", "cumulativeNetDeltaPnlUsd"],
  ["gammaThetaPnlUsd", "cumulativeGammaThetaPnlUsd"],
  ["vegaPnlUsd", "cumulativeVegaPnlUsd"],
  ["vannaPnlUsd", "cumulativeVannaPnlUsd"],
  ["volgaPnlUsd", "cumulativeVolgaPnlUsd"],
  ["residualPnlUsd", "cumulativeResidualPnlUsd"],
  ["netDeltaEntryIvPnlUsd", "cumulativeNetDeltaEntryIvPnlUsd"],
  ["gammaThetaEntryIvPnlUsd", "cumulativeGammaThetaEntryIvPnlUsd"],
  ["ivMtmPnlUsd", "cumulativeIvMtmPnlUsd"],
  ["residualEntryIvPnlUsd", "cumulativeResidualEntryIvPnlUsd"],
];

export const buildPortfolioAttributionTimeline = (cycleSummary = []) => {
  const incrementsByTs = new Map();
  for (const cycle of cycleSummary) {
    if (!cycle?.closed) continue;
    for (const point of cycle.greekPnlTimeline || []) {
      const ts = Number(point?.ts);
      if (!Number.isFinite(ts)) continue;
      let bucket = incrementsByTs.get(ts);
      if (!bucket) {
        bucket = {
          ts,
          indexPrice: Number.NaN,
          ...Object.fromEntries(
            PORTFOLIO_ATTRIBUTION_FIELDS.map(([incrementKey]) => [incrementKey, 0]),
          ),
        };
        incrementsByTs.set(ts, bucket);
      }
      if (Number.isFinite(point.indexPrice)) bucket.indexPrice = Number(point.indexPrice);
      for (const [incrementKey] of PORTFOLIO_ATTRIBUTION_FIELDS) {
        bucket[incrementKey] += Number(point[incrementKey]) || 0;
      }
    }
  }

  const cumulative = Object.fromEntries(
    PORTFOLIO_ATTRIBUTION_FIELDS.map(([, cumulativeKey]) => [cumulativeKey, 0]),
  );
  return [...incrementsByTs.values()]
    .sort((first, second) => first.ts - second.ts)
    .map((bucket) => {
      for (const [incrementKey, cumulativeKey] of PORTFOLIO_ATTRIBUTION_FIELDS) {
        cumulative[cumulativeKey] += bucket[incrementKey];
      }
      return {
        ts: bucket.ts,
        indexPrice: bucket.indexPrice,
        ...cumulative,
      };
    });
};

export const buildCycleAttributionRows = (cycleSummary = []) =>
  cycleSummary
    .filter((cycle) => (
      cycle?.closed
      && Number.isFinite(cycle.exitTs)
      && Number.isFinite(cycle.cyclePnlUsd)
      && cycle.greekPnl
    ))
    .map((cycle) => {
      const netDeltaPnlUsd = Number(cycle.greekPnl.netDelta) || 0;
      const gammaPnlUsd = Number(cycle.greekPnl.gamma) || 0;
      const thetaPnlUsd = Number(cycle.greekPnl.theta) || 0;
      const gammaThetaPnlUsd = gammaPnlUsd + thetaPnlUsd;
      const vegaPnlUsd = Number(cycle.greekPnl.vega) || 0;
      const vannaPnlUsd = Number(cycle.greekPnl.vanna) || 0;
      const volgaPnlUsd = Number(cycle.greekPnl.volga) || 0;
      const totalPnlUsd = Number(cycle.cyclePnlUsd);
      const residualPnlUsd = totalPnlUsd - netDeltaPnlUsd - gammaThetaPnlUsd
        - vegaPnlUsd - vannaPnlUsd - volgaPnlUsd;
      const thetaEntryIvPnlUsd = Number(cycle.greekPnl.thetaEntryIv) || 0;
      const gammaEntryIvPnlUsd = Number(cycle.greekPnl.gammaEntryIv) || 0;
      const gammaThetaEntryIvPnlUsd = thetaEntryIvPnlUsd + gammaEntryIvPnlUsd;
      const netDeltaEntryIvPnlUsd = Number(cycle.greekPnl.netDeltaEntryIv) || 0;
      const ivMtmPnlUsd = Number(cycle.greekPnl.ivMtm) || 0;
      const residualEntryIvPnlUsd = totalPnlUsd - gammaThetaEntryIvPnlUsd
        - netDeltaEntryIvPnlUsd - ivMtmPnlUsd;
      return {
        cycle: cycle.cycle,
        entryTs: Number(cycle.entryTs),
        exitTs: Number(cycle.exitTs),
        totalPnlUsd,
        netDeltaPnlUsd,
        gammaPnlUsd,
        thetaPnlUsd,
        gammaThetaPnlUsd,
        vegaPnlUsd,
        vannaPnlUsd,
        volgaPnlUsd,
        residualPnlUsd,
        gammaThetaEntryIvPnlUsd,
        gammaEntryIvPnlUsd,
        thetaEntryIvPnlUsd,
        netDeltaEntryIvPnlUsd,
        ivMtmPnlUsd,
        residualEntryIvPnlUsd,
        attributionSteps: cycle.attributionSteps,
        meanAttributionIntervalHours: cycle.meanAttributionIntervalHours,
      };
    })
    .sort((first, second) => first.exitTs - second.exitTs);

export function computeBreakEvens(plan) {
  if (!plan || !Array.isArray(plan.legs) || plan.legs.length === 0) return null;
  const cashflow = plan.entryOptionCashflowUsd;
  if (!Number.isFinite(cashflow)) return null;

  // We solve: sum(leg.quantity * intrinsic(S)) + cashflow === 0
  // i.e. payoff(S) === -cashflow
  const target = -cashflow;

  const legs = plan.legs.filter((l) => Number.isFinite(l.strike) && (l.optionType === "C" || l.optionType === "P"));

  const payoff = (S) => {
    let sum = 0;
    for (const leg of legs) {
      const intr = leg.optionType === "C"
        ? Math.max(0, S - leg.strike)
        : Math.max(0, leg.strike - S);
      sum += (Number(leg.quantity) || 0) * intr;
    }
    return sum;
  };

  const strikes = legs.map((l) => l.strike);
  const minK = Math.min(...strikes);
  const maxK = Math.max(...strikes);
  const center = Number.isFinite(plan.entryIndexPrice) ? plan.entryIndexPrice : (minK + maxK) / 2;

  // Wide search range
  const low = Math.min(minK * 0.3, center * 0.4, 1000);
  const high = Math.max(maxK * 2.5, center * 2.0, 300000);
  const steps = 600;

  let prevS = low;
  let prevVal = payoff(prevS) - target;

  const roots = [];

  for (let i = 1; i <= steps; i++) {
    const s = low + ((high - low) * i) / steps;
    const val = payoff(s) - target;
    if (prevVal * val < 0 || (prevVal === 0 && val !== 0)) {
      // linear interpolate root
      const root = prevS - (prevVal * (s - prevS)) / (val - prevVal || 1);
      if (Number.isFinite(root) && root > 0) roots.push(root);
    }
    prevS = s;
    prevVal = val;
  }

  if (roots.length === 0) {
    // No crossing found. Could be always in the money or out.
    // Return nulls; caller can decide.
    return { lower: null, upper: null };
  }

  roots.sort((a, b) => a - b);

  // Dedup close roots
  const unique = [];
  for (const r of roots) {
    if (!unique.length || Math.abs(r - unique[unique.length - 1]) > 1) unique.push(r);
  }

  let lower = unique[0] ?? null;
  let upper = unique[unique.length - 1] ?? null;

  // For single-root cases (directional), assign appropriately
  if (unique.length === 1) {
    // If payoff at very low S suggests we need higher S to break even
    const lowPay = payoff(low);
    if (lowPay < target) {
      lower = null;
      upper = unique[0];
    } else {
      lower = unique[0];
      upper = null;
    }
  }

  // Clamp obviously bad values
  const reasonableMin = Math.max(100, center * 0.1);
  const reasonableMax = center * 4;
  if (lower != null && (lower < reasonableMin || lower > reasonableMax)) lower = null;
  if (upper != null && (upper < reasonableMin || upper > reasonableMax)) upper = null;

  return { lower, upper };
}

// Binary search: first index with ts >= target in an ascending-ts array.
const lowerBoundByTs = (rows, target) => {
  let lo = 0, hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (rows[mid].ts < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
};

const buildPathMetricsByCycle = ({
  entryPlan,
  quotes,
  indexRows,
  config,
  indexByTs,
  quoteByTsInstrumentId,
}) => {
  const hedgePnlByCycle = new Map(entryPlan.map(p => [p.cycle, 0]));
  const realizedMetricsByCycle = new Map();

  const indexMap = indexByTs || new Map(indexRows.map(r => [r.ts, r]));
  const qmap = config.hedgeEnabled
    ? quoteByTsInstrumentId || buildQuoteLookup(quotes)
    : null;

  for (const plan of entryPlan) {
    // Sample realized variance on the same grid used by the strategy. The
    // distribution benchmark only consumes the resulting cycle state, not the
    // historical path itself.
    const pathIntervalHours = config.hedgeEnabled
      ? (config.hedgeMode !== "time" ? 1 : config.hedgeIntervalHours)
      : 24;
    const decisions = buildDecisionTimes(plan, {
      ...config,
      hedgeIntervalHours: pathIntervalHours,
    });
    const replayHedge = createHedgeReplay({ plan, config });
    let hedgePnlUsd = 0;
    let hedgeTradeCount = 0;
    let hedgeCostUsd = 0, intrabarGammaPnlUsd = 0, hedgeTurnoverBtc = 0;
    let missingHedgeRangeBars = 0;
    let missingHedgeRiskBars = 0;
    let hedgeDataGapCount = 0;
    let previousSamplePrice = null;
    let sampledRealizedVariance = 0;
    let sampledReturnCount = 0;
    for (const ht of decisions) {
      const ts = ht.getTime() / 1000;
      const idx = indexMap.get(ts);
      const indexPrice = idx?.indexPrice;
      if (Number.isFinite(indexPrice) && indexPrice > 0) {
        if (Number.isFinite(previousSamplePrice) && previousSamplePrice > 0) {
          const sampledReturn = Math.log(indexPrice / previousSamplePrice);
          sampledRealizedVariance += sampledReturn ** 2;
          sampledReturnCount += 1;
        }
        previousSamplePrice = indexPrice;
      } else {
        previousSamplePrice = null;
      }
    }
    let hedgeRows;
    if (config.hedgeMode !== "time" && config.hedgeEnabled) {
      // indexRows is sorted ascending by ts; slice by binary-searched bounds
      // instead of scanning + sorting the full year of hourly bars per cycle.
      const start = lowerBoundByTs(indexRows, plan.entryTs);
      const end = lowerBoundByTs(indexRows, plan.exitTs + 1);
      hedgeRows = indexRows.slice(start, end);
    } else {
      hedgeRows = decisions.map(date => indexMap.get(date.getTime() / 1000)).filter(Boolean);
    }
    for (const row of hedgeRows) {
      if (!config.hedgeEnabled) break;
      const legQuotes = plan.legs.map(leg => ({ leg, quote: quoteAt(qmap, row.ts, leg.instrumentId) }));
      const risk = openingPortfolioRisk(legQuotes, row, config.hedgeMode !== "time");
      const step = replayHedge(row, risk);
      hedgePnlUsd = step.hedgePnlUsd;
      hedgeTradeCount += step.hedgeTrades.length;
      hedgeCostUsd += step.hedgeCostUsd;
      intrabarGammaPnlUsd += step.intrabarGammaPnlUsd;
      hedgeTurnoverBtc += step.hedgeTrades.reduce((sum, trade) => sum + trade.quantity, 0);
      missingHedgeRangeBars += Number(Boolean(step.missingHedgeRange));
      missingHedgeRiskBars += Number(Boolean(step.missingHedgeRisk));
      hedgeDataGapCount += Number(Boolean(step.dataGap));
    }
    const holdingYears = (plan.exitTime.getTime() - plan.entryTime.getTime()) /
      (365 * 86_400_000);
    const daySeconds = 86400;
    let trailingVariance = 0;
    for (let day = 0; day < 7; day++) {
      const end = plan.entryTs - day * daySeconds;
      const previous = indexMap.get(end - daySeconds)?.indexPrice;
      const current = indexMap.get(end)?.indexPrice;
      if (!(previous > 0 && current > 0)) {
        trailingVariance = NaN;
        break;
      }
      trailingVariance += Math.log(current / previous) ** 2;
    }
    realizedMetricsByCycle.set(plan.cycle, {
      trailingSevenDayRealizedVol: Math.sqrt(trailingVariance * 365 / 7),
      sampledRealizedVariance,
      sampledRealizedVol:
        sampledReturnCount > 0 && holdingYears > 0
          ? Math.sqrt(sampledRealizedVariance / holdingYears)
          : Number.NaN,
      sampledReturnCount,
      sampledPathIntervalHours: pathIntervalHours,
      hedgeTradeCount,
      hedgeCostUsd, intrabarGammaPnlUsd, hedgeTurnoverBtc,
      missingHedgeRangeBars,
      missingHedgeRiskBars,
      hedgeDataGapCount,
    });
    // The fixed underlying is carried for the entire cycle, without rebalancing.
    const underlyingPnl = plan.underlyingQuantity > 0
      ? plan.underlyingQuantity * (
          (plan.holdingEndPrice ?? indexMap.get(plan.exitTs)?.indexPrice)
          - (plan.holdingStartPrice ?? plan.entryIndexPrice))
      : 0;
    hedgePnlByCycle.set(plan.cycle, hedgePnlUsd + underlyingPnl);
  }
  return { hedgePnlByCycle, realizedMetricsByCycle };
};

const buildCycleSummary = ({
  entryPlan,
  hedgePnlByCycle,
  realizedMetricsByCycle,
  greekAttributionByCycle,
  indexRows,
  quotes,
  config,
  indexByTs,
  quoteByTsInstrumentId,
}) => {
  const indexMap = indexByTs || new Map(indexRows.map((row) => [row.ts, row]));
  const quoteMap = quoteByTsInstrumentId || buildQuoteLookup(quotes);
  let endingEquityUsd = 0;
  return entryPlan.map((plan) => {
    const settlementIndexPrice = indexMap.get(plan.exitTs)?.indexPrice ?? Number.NaN;
    const legs = plan.legs.map((leg) => {
      const expiresAtExit = leg.expirationTs === plan.exitTs;
      const payoff = leg.optionType === "C"
        ? Math.max(settlementIndexPrice - leg.strike, 0)
        : Math.max(leg.strike - settlementIndexPrice, 0);
      const quote = quoteAt(quoteMap, plan.exitTs, leg.instrumentId);
      return {
        ...leg,
        exitPrice: expiresAtExit ? payoff : quote?.markPrice ?? Number.NaN,
        exitImpliedVol: expiresAtExit ? Number.NaN : quote?.impliedVol ?? Number.NaN,
        exitDelta: expiresAtExit ? Number.NaN : quote?.delta ?? Number.NaN,
      };
    });
    const optionSettlementValueUsd = legs.reduce(
      (value, leg) => value + leg.quantity * leg.exitPrice,
      0,
    );
    const shortOptionPnlUsd =
      plan.entryOptionCashflowUsd + optionSettlementValueUsd;
    const hedgePnlUsd = hedgePnlByCycle.get(plan.cycle) ?? 0;
    const realizedMetrics = realizedMetricsByCycle.get(plan.cycle) || {};
    const greekAttribution = greekAttributionByCycle?.get(plan.cycle) || {};
    const cyclePnlUsd = shortOptionPnlUsd + hedgePnlUsd;
    const closed = Number.isFinite(settlementIndexPrice)
      && legs.every((leg) => Number.isFinite(leg.exitPrice))
      && Number.isFinite(cyclePnlUsd);
    if (closed) endingEquityUsd += cyclePnlUsd;
    return {
      ...plan,
      legs,
      exitIndexPrice: settlementIndexPrice,
      exitStructureMark: legs.reduce((total, leg) => total + leg.exitPrice, 0),
      entryOptionMarketValueUsd: -plan.entryOptionCashflowUsd,
      exitOptionMarketValueUsd: optionSettlementValueUsd,
      holdingPeriodDays: (plan.exitTs - plan.entryTs) / 86_400,
      shortOptionPnlUsd,
      hedgePnlUsd,
      ...realizedMetrics,
      ...greekAttribution,
      cyclePnlUsd,
      cycleReturnOnNotional: cyclePnlUsd / plan.investmentUsd,
      endingEquityUsd,
      closed,
    };
  });
};

export const buildBacktestIndexes = (preparedData, indexByTs) => {
  const indexRows = preparedData?.indexRows || [];
  const quotes = preparedData?.quotes || [];
  return {
    indexByTs: indexByTs || new Map(indexRows.map((row) => [row.ts, row])),
    quoteByTsInstrumentId: buildQuoteLookup(quotes),
    quoteGroups: buildQuoteGroups(quotes),
  };
};

const prepareDataWindow = ({
  indexRows = [],
  quoteSnapshots = [],
  config: inc = {},
}) => {
  const config = normalizeBacktestConfig(inc);
  let maxTs = 0;
  for (const row of indexRows) maxTs = Math.max(maxTs, row.ts || 0);
  for (const [ts] of quoteSnapshots) maxTs = Math.max(maxTs, ts || 0);
  const configuredEndTs = config.end.getTime() / 1000;
  const dataEnd = new Date(Math.min(configuredEndTs, maxTs || configuredEndTs) * 1000);
  const indexByTs = new Map(indexRows.map((row) => [row.ts, row]));
  return { dataEnd, indexByTs };
};

export const prepareBacktestData = ({
  indexRows = [],
  quoteSnapshots = [],
  instruments = [],
  dteBuckets = [],
  config = {},
}) => {
  const { dataEnd, indexByTs } = prepareDataWindow({ indexRows, quoteSnapshots, config });
  const quotes = buildAggregateQuotes({ quoteSnapshots, instruments, indexByTs });
  const preparedData = {
    // History arrives in hour shards. Hedge replay uses chronological slices.
    indexRows: indexRows.slice().sort((a, b) => a.ts - b.ts),
    quotes,
    dataEnd,
    dteBuckets,
    instrumentNamesById: instruments.map((instrument) => instrument.name),
  };
  preparedData.indexes = buildBacktestIndexes(preparedData, indexByTs);
  return preparedData;
};

export const prepareCycleDetailData = ({
  plan,
  indexRows = [],
  quoteSnapshots = [],
  instruments = [],
  config = {},
}) => {
  const selectedExpirationTs = new Set(
    (plan?.legs || [])
      .map((leg) => Number(leg.expirationTs))
      .filter(Number.isFinite),
  );
  if (!selectedExpirationTs.size) {
    throw new Error("Cycle detail preparation requires a selected plan with expirations");
  }
  const { dataEnd, indexByTs } = prepareDataWindow({ indexRows, quoteSnapshots, config });
  const quotes = buildDetailQuotes({
    quoteSnapshots,
    instruments,
    indexByTs,
    selectedExpirationTs,
  });
  return {
    indexRows,
    quotes,
    dataEnd,
    instrumentNamesById: instruments.map((instrument) => instrument.name),
  };
};

export const runWeeklyStraddleBacktest = ({
  indexRows,
  quoteSnapshots,
  instruments,
  dteBuckets,
  preparedData,
  config: inc = {},
}) => {
  const config = normalizeBacktestConfig(inc);
  const c = config;
  const p = preparedData || prepareBacktestData({
    indexRows,
    quoteSnapshots,
    instruments,
    dteBuckets,
    config,
  });
  const {
    indexRows: pi = [],
    quotes,
    dataEnd: preparedDataEnd,
    dteBuckets: loadedDteBuckets = [],
    instrumentNamesById = [],
  } = p;
  const dataEnd = new Date(
    Math.min(preparedDataEnd.getTime(), c.end.getTime()),
  );
  const indexes = p.indexes || buildBacktestIndexes(p);
  // Fixed weekday/hour (or every day at that hour). Do not fall through to
  // another weekday when a slot is missing — weekday sweeps would otherwise
  // converge onto the same trades.
  const entryCandidates = collectScheduleEntryCandidates(
    indexes.quoteGroups.entryCandidatesBySchedule,
    c,
  );

  const entryExpirations = buildEntryExpirations({
    entryCandidates,
    dataEnd,
    config: c,
  });
  let entryPlan = buildEntryPlan({
    quotes,
    entryExpirations,
    config: c,
    quoteGroups: indexes.quoteGroups,
    instrumentNamesById,
    maxQuoteDteDays: selectDteBuckets(loadedDteBuckets, requiredQuoteDteDays(c))
      .at(-1)?.maxInclusive ?? Infinity,
  });
  if (isUnderlyingHoldingStructure(c.structure)) {
    entryPlan = assignUnderlyingHolding(entryPlan, pi, c.start, dataEnd);
  }
  const { hedgePnlByCycle, realizedMetricsByCycle } = buildPathMetricsByCycle({
    entryPlan,
    quotes,
    indexRows: pi,
    config: c,
    indexByTs: indexes.indexByTs,
    quoteByTsInstrumentId: indexes.quoteByTsInstrumentId,
  });
  const greekAttributionByCycle = c.includeGreekAttribution
    ? buildGreekAttributionByCycle({ entryPlan, preparedData: { ...p, indexes }, config: c })
    : new Map();
  const cycleSummary = buildCycleSummary({
    entryPlan,
    hedgePnlByCycle,
    realizedMetricsByCycle,
    greekAttributionByCycle,
    indexRows: pi,
    quotes,
    config: c,
    indexByTs: indexes.indexByTs,
    quoteByTsInstrumentId: indexes.quoteByTsInstrumentId,
  });
  const closedCycles = cycleSummary.filter((row) => row.closed);
  let cumulativeOptionPnlUsd = 0;
  let cumulativeHedgePnlUsd = 0;
  const entryImpliedVols = [];
  const sampledRealizedVols = [];
  for (const cycle of closedCycles) {
    if (Number.isFinite(cycle.shortOptionPnlUsd)) {
      cumulativeOptionPnlUsd += cycle.shortOptionPnlUsd;
    }
    if (Number.isFinite(cycle.hedgePnlUsd)) {
      cumulativeHedgePnlUsd += cycle.hedgePnlUsd;
    }
    if (Number.isFinite(cycle.sampledRealizedVol)) {
      sampledRealizedVols.push(cycle.sampledRealizedVol);
    }
    for (const leg of cycle.legs) {
      if (Number.isFinite(leg.entryImpliedVol)) entryImpliedVols.push(leg.entryImpliedVol);
    }
  }
  const cycleReturns = closedCycles
    .map((row) => row.cycleReturnOnNotional)
    .filter(Number.isFinite);
  const entryDtes = cycleSummary
    .map((row) => row.dteDays)
    .filter(Number.isFinite);
  const holdingPeriods = closedCycles
    .map((row) => row.holdingPeriodDays)
    .filter(Number.isFinite);
  const cycleMeanReturn = mean(cycleReturns);
  const cycleReturnVol = sampleStdDev(cycleReturns);
  const firstEntryMs = closedCycles[0]?.holdingStartTs != null
    ? closedCycles[0].holdingStartTs * 1000 : closedCycles[0]?.entryTime?.getTime();
  const lastExitMs = closedCycles.at(-1)?.holdingEndTs != null
    ? closedCycles.at(-1).holdingEndTs * 1000 : closedCycles.at(-1)?.exitTime?.getTime();
  const observedYears =
    Number.isFinite(firstEntryMs) && Number.isFinite(lastExitMs) && lastExitMs > firstEntryMs
      ? (lastExitMs - firstEntryMs) / (365 * 86_400_000)
      : Number.NaN;
  const annualizedCyclesPerYear =
    Number.isFinite(observedYears) && observedYears > 0
      ? cycleReturns.length / observedYears
      : Number.NaN;
  const annualizedMeanReturn = cycleMeanReturn * annualizedCyclesPerYear;
  const annualizedReturnVolatility = cycleReturns.length > 1
    ? cycleReturnVol * Math.sqrt(annualizedCyclesPerYear)
    : Number.NaN;
  const finalEquityUsd = closedCycles.at(-1)?.endingEquityUsd ?? Number.NaN;
  const initialInvestmentUsd = config.sizingMode === "btc"
    ? closedCycles[0]?.investmentUsd ?? Number.NaN
    : config.notionalUsd;

  const dailyRunTimeline = buildDailyRunTimeline({
    cycleSummary,
    indexRows: pi,
    quoteByTsInstrumentId: indexes.quoteByTsInstrumentId,
  });

  return {
    dataEnd,
    counts: { closedCycles: closedCycles.length },
    cycleSummary,
    dailyRunTimeline,
    summary: {
      finalEquityUsd,
      initialInvestmentUsd,
      cumulativeReturnOnNotional: finalEquityUsd / initialInvestmentUsd,
      annualizedMeanReturn,
      annualizedReturnVolatility,
      sharpeRatio:
        cycleReturns.length > 1 &&
        cycleReturnVol > 0 &&
        Number.isFinite(annualizedCyclesPerYear)
          ? (cycleMeanReturn / cycleReturnVol) * Math.sqrt(annualizedCyclesPerYear)
          : Number.NaN,
      annualizedCyclesPerYear,
      meanEntryDteDays: mean(entryDtes),
      meanHoldingPeriodDays: mean(holdingPeriods),
      meanSampledRealizedVol: mean(sampledRealizedVols),
      cumulativeOptionPnlUsd,
      cumulativeHedgePnlUsd,
      meanEntryImpliedVol: mean(entryImpliedVols),
      notionalUsdPerCycle: config.notionalUsd,
      sizingMode: config.sizingMode,
      btcQuantity: config.btcQuantity,
    },
  };
};

// Daily portfolio-P&L step timeline for the whole run. Intra-cycle days use
// option mark-to-market from existing quotes (no new backtest math); cycle P&L
// is realized at the exit day. Hedge intra-cycle drift is not decomposed by
// day — it lands with the cycle's realized P&L on its exit day.
const DAILY_TIMELINE_DAY_SECONDS = 86_400;

const buildDailyRunTimeline = ({ cycleSummary, indexRows, quoteByTsInstrumentId }) => {
  const closed = cycleSummary.filter(cycle => cycle.closed && Number.isFinite(cycle.cyclePnlUsd))
    .slice().sort((a, b) => a.entryTs - b.entryTs);
  if (!closed.length) return [];
  const rowsByDay = new Map();
  for (const row of indexRows) {
    if (!Number.isFinite(row.ts)) continue;
    const dayTs = Math.floor(row.ts / DAILY_TIMELINE_DAY_SECONDS) * DAILY_TIMELINE_DAY_SECONDS;
    if (!rowsByDay.has(dayTs)) rowsByDay.set(dayTs, row);
  }
  const firstDay = Math.floor(closed[0].entryTs / DAILY_TIMELINE_DAY_SECONDS) * DAILY_TIMELINE_DAY_SECONDS;
  const timeline = [{ ts: firstDay, cumulativePnlUsd: 0 }];
  let cumulativeRealized = 0;
  for (const cycle of closed) {
    const entryDay = Math.floor(cycle.entryTs / DAILY_TIMELINE_DAY_SECONDS) * DAILY_TIMELINE_DAY_SECONDS;
    const exitDay = Math.floor(cycle.exitTs / DAILY_TIMELINE_DAY_SECONDS) * DAILY_TIMELINE_DAY_SECONDS;
    for (let dayTs = entryDay + DAILY_TIMELINE_DAY_SECONDS; dayTs < exitDay; dayTs += DAILY_TIMELINE_DAY_SECONDS) {
      const row = rowsByDay.get(dayTs);
      if (!row) continue;
      const marks = cycle.legs.map(leg => {
        const quote = quoteAt(quoteByTsInstrumentId, row.ts, leg.instrumentId);
        return quote?.markPrice;
      });
      if (!marks.every(Number.isFinite)) continue;
      const optionPnl = cycle.entryOptionCashflowUsd + cycle.legs.reduce((sum, leg, i) => sum + leg.quantity * marks[i], 0);
      if (!Number.isFinite(optionPnl)) continue;
      timeline.push({ ts: dayTs, cumulativePnlUsd: cumulativeRealized + optionPnl });
    }
    cumulativeRealized += cycle.cyclePnlUsd;
    timeline.push({ ts: exitDay, cumulativePnlUsd: cumulativeRealized });
  }
  return timeline;
};

export const runWeeklyStraddleBacktestBatch = ({ preparedData, runs }) => {
  const indexes = preparedData.indexes || buildBacktestIndexes(preparedData);
  const sharedPreparedData = { ...preparedData, indexes };
  return runs.map(({ config }) => runWeeklyStraddleBacktest({
    preparedData: sharedPreparedData,
    config,
  }));
};
