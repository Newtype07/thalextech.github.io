const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

const numericValue = (value) => value == null || value === "" ? Number.NaN : Number(value);

const finiteOrBlank = (value) => {
  const numeric = numericValue(value);
  return Number.isFinite(numeric) ? numeric : "";
};

const isoFromSeconds = (timestamp) => {
  const numeric = numericValue(timestamp);
  if (!Number.isFinite(numeric)) return "";
  const date = new Date(numeric * 1_000);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
};

const weekdayFromSeconds = (timestamp) => {
  const numeric = numericValue(timestamp);
  if (!Number.isFinite(numeric)) return "";
  const date = new Date(numeric * 1_000);
  return Number.isNaN(date.getTime()) ? "" : WEEKDAYS[date.getUTCDay()];
};

const meanFinite = (values) => {
  const finite = values.map(numericValue).filter(Number.isFinite);
  return finite.length
    ? finite.reduce((sum, value) => sum + value, 0) / finite.length
    : "";
};

const percentChange = (from, to) => {
  const start = numericValue(from);
  const end = numericValue(to);
  return Number.isFinite(start) && start !== 0 && Number.isFinite(end)
    ? ((end / start) - 1) * 100
    : "";
};

const greekValue = (attribution, cycle, key, nestedKey) => {
  const direct = numericValue(attribution?.[key]);
  if (Number.isFinite(direct)) return direct;
  return finiteOrBlank(cycle?.greekPnl?.[nestedKey]);
};

const difference = (from, to, scale = 1) =>
  finiteOrBlank((numericValue(to) - numericValue(from)) * scale);

const attributionKey = ({ entryTs, exitTs, cycle }) =>
  Number.isFinite(entryTs) && Number.isFinite(exitTs)
    ? `${entryTs}|${exitTs}`
    : Number(cycle);

const legColumns = (leg, legNumber, unit = "btc") => ({
  [`leg_${legNumber}_instrument`]: leg?.instrumentName || "",
  [`leg_${legNumber}_option_type`]: leg?.optionType || "",
  [`leg_${legNumber}_strike_usd`]: finiteOrBlank(leg?.strike),
  [`leg_${legNumber}_expiration_utc`]: isoFromSeconds(leg?.expirationTs),
  [`leg_${legNumber}_quantity_${unit}`]: finiteOrBlank(leg?.quantity),
  [`leg_${legNumber}_entry_mark_usd_per_${unit}`]: finiteOrBlank(leg?.entryPrice),
  [`leg_${legNumber}_exit_mark_usd_per_${unit}`]: finiteOrBlank(leg?.exitPrice),
  [`leg_${legNumber}_mark_change_usd_per_${unit}`]: difference(leg?.entryPrice, leg?.exitPrice),
  [`leg_${legNumber}_entry_iv_decimal`]: finiteOrBlank(leg?.entryImpliedVol),
  [`leg_${legNumber}_exit_iv_decimal`]: finiteOrBlank(leg?.exitImpliedVol),
  [`leg_${legNumber}_iv_change_points`]: difference(leg?.entryImpliedVol, leg?.exitImpliedVol, 100),
  [`leg_${legNumber}_entry_delta`]: finiteOrBlank(leg?.entryDelta),
  [`leg_${legNumber}_exit_delta`]: finiteOrBlank(leg?.exitDelta),
});

export const buildWeeklyPnlExportRows = (
  cycles = [],
  attributionCycles = [],
  { underlying = "BTC", period } = {},
) => {
  const unit = String(underlying || "BTC").toLowerCase();
  const closedCycles = cycles.filter((cycle) => cycle && cycle.closed !== false);
  const attributionByCycle = new Map(
    attributionCycles.map((cycle) => [attributionKey(cycle), cycle]),
  );
  const maxLegs = Math.max(0, ...closedCycles.map((cycle) => cycle?.legs?.length || 0));
  const runStart = isoFromSeconds(period?.start?.getTime() / 1_000);
  const runEnd = isoFromSeconds(period?.end?.getTime() / 1_000);

  return closedCycles.map((cycle) => {
    const legs = cycle.legs || [];
    // The attribution replay can number cycles differently if quote coverage differs.
    const attribution = attributionByCycle.get(attributionKey(cycle))
      ?? attributionByCycle.get(Number(cycle.cycle));
    const entryIv = meanFinite(legs.map((leg) => leg.entryImpliedVol));
    const exitIv = meanFinite(legs.map((leg) => leg.exitImpliedVol));
    const entryIndex = finiteOrBlank(cycle.entryIndexPrice);
    const exitIndex = finiteOrBlank(cycle.exitIndexPrice);
    const gammaPnl = greekValue(attribution, cycle, "gammaPnlUsd", "gamma");
    const thetaPnl = greekValue(attribution, cycle, "thetaPnlUsd", "theta");
    const directGammaThetaPnl = numericValue(attribution?.gammaThetaPnlUsd);
    const gammaEntryIvPnl = greekValue(attribution, cycle, "gammaEntryIvPnlUsd", "gammaEntryIv");
    const thetaEntryIvPnl = greekValue(attribution, cycle, "thetaEntryIvPnlUsd", "thetaEntryIv");
    const directGammaThetaEntryIvPnl = numericValue(attribution?.gammaThetaEntryIvPnlUsd);
    const row = {
      cycle: finiteOrBlank(cycle.cycle),
      underlying: unit.toUpperCase(),
      run_start_utc: runStart,
      run_end_utc: runEnd,
      structure: cycle.structure || "",
      side: cycle.longOption ? "long" : "short",
      entry_time_utc: isoFromSeconds(cycle.entryTs),
      entry_weekday_utc: weekdayFromSeconds(cycle.entryTs),
      exit_time_utc: isoFromSeconds(cycle.exitTs),
      exit_weekday_utc: weekdayFromSeconds(cycle.exitTs),
      expiration_time_utc: isoFromSeconds(cycle.expirationTs),
      holding_period_days: finiteOrBlank(cycle.holdingPeriodDays),
      entry_dte_days: finiteOrBlank(cycle.dteDays),
      exit_mode: cycle.exitMode || "",
      exit_at_expiry: cycle.exitAtExpiry === true,
      hedge_enabled: cycle.hedgeEnabled === true,
      hedge_mode: cycle.hedgeEnabled ? cycle.hedgeMode || "time" : "off",
      hedge_delta_tolerance: cycle.hedgeEnabled && cycle.hedgeMode === "tolerance"
        ? finiteOrBlank(cycle.hedgeDeltaTolerance) : "",
      hedge_delta_threshold: cycle.hedgeEnabled && cycle.hedgeMode === "threshold"
        ? finiteOrBlank(cycle.hedgeDeltaThreshold) : "",
      hedge_threshold_period_hours: cycle.hedgeEnabled && cycle.hedgeMode === "threshold"
        ? finiteOrBlank(cycle.hedgeThresholdPeriodHours) : "",
      hedge_trade_count: finiteOrBlank(cycle.hedgeTradeCount),
      hedge_model: cycle.hedgeModel || "",
      hedge_cost_usd: finiteOrBlank(cycle.hedgeCostUsd),
      [`hedge_turnover_${unit}`]: finiteOrBlank(cycle.hedgeTurnoverBtc),
      intrabar_gamma_pnl_usd: finiteOrBlank(cycle.intrabarGammaPnlUsd),
      missing_hedge_range_hours: finiteOrBlank(cycle.missingHedgeRangeBars),
      missing_hedge_risk_hours: finiteOrBlank(cycle.missingHedgeRiskBars),
      hedge_data_gaps: finiteOrBlank(cycle.hedgeDataGapCount),
      hedge_interval_hours: cycle.hedgeEnabled && !["tolerance", "threshold"].includes(cycle.hedgeMode)
        ? finiteOrBlank(cycle.hedgeIntervalHours)
        : "",
      sizing_mode:
        cycle.sizingMode === "btc" ? unit : cycle.sizingMode || "",
      requested_notional_usd: finiteOrBlank(cycle.notionalUsd),
      [`configured_${unit}_quantity`]: finiteOrBlank(cycle.btcQuantity),
      investment_usd: finiteOrBlank(cycle.investmentUsd),
      [`underlying_holding_quantity_${unit}`]: finiteOrBlank(cycle.underlyingQuantity),
      underlying_holding_start_utc: isoFromSeconds(cycle.holdingStartTs),
      underlying_holding_end_utc: isoFromSeconds(cycle.holdingEndTs),
      underlying_holding_start_price_usd: finiteOrBlank(cycle.holdingStartPrice),
      underlying_holding_end_price_usd: finiteOrBlank(cycle.holdingEndPrice),
      [`option_quantity_${unit}`]: finiteOrBlank(cycle.optionQuantityBtc),
      entry_index_price_usd: entryIndex,
      exit_index_price_usd: exitIndex,
      index_move_usd: entryIndex !== "" && exitIndex !== "" ? exitIndex - entryIndex : "",
      index_return_pct: percentChange(entryIndex, exitIndex),
      absolute_index_return_pct: (() => {
        const value = percentChange(entryIndex, exitIndex);
        return value === "" ? "" : Math.abs(value);
      })(),
      [`entry_structure_mark_usd_per_${unit}`]: finiteOrBlank(cycle.entryStraddleMark),
      [`exit_structure_mark_usd_per_${unit}`]: finiteOrBlank(cycle.exitStructureMark),
      [`structure_mark_change_usd_per_${unit}`]: difference(cycle.entryStraddleMark, cycle.exitStructureMark),
      mean_entry_iv_decimal: entryIv,
      mean_exit_iv_decimal: exitIv,
      mean_iv_change_points:
        entryIv !== "" && exitIv !== "" ? (exitIv - entryIv) * 100 : "",
      entry_option_market_value_usd: finiteOrBlank(cycle.entryOptionMarketValueUsd),
      exit_option_market_value_usd: finiteOrBlank(cycle.exitOptionMarketValueUsd),
      entry_option_cashflow_usd: finiteOrBlank(cycle.entryOptionCashflowUsd),
      option_pnl_usd: finiteOrBlank(cycle.shortOptionPnlUsd),
      hedge_pnl_usd: finiteOrBlank(cycle.hedgePnlUsd),
      total_pnl_usd: finiteOrBlank(cycle.cyclePnlUsd),
      cycle_return_pct: finiteOrBlank(numericValue(cycle.cycleReturnOnNotional) * 100),
      ending_equity_usd: finiteOrBlank(cycle.endingEquityUsd),
      sampled_realized_vol_decimal: finiteOrBlank(cycle.sampledRealizedVol),
      trailing_seven_day_realized_vol_decimal: finiteOrBlank(cycle.trailingSevenDayRealizedVol),
      sampled_realized_variance: finiteOrBlank(cycle.sampledRealizedVariance),
      sampled_return_count: finiteOrBlank(cycle.sampledReturnCount),
      attribution_steps: finiteOrBlank(
        attribution?.attributionSteps ?? cycle.attributionSteps,
      ),
      attribution_interval_hours: finiteOrBlank(
        attribution?.meanAttributionIntervalHours ?? cycle.meanAttributionIntervalHours,
      ),
      net_delta_pnl_usd: greekValue(attribution, cycle, "netDeltaPnlUsd", "netDelta"),
      gamma_pnl_usd: gammaPnl,
      theta_pnl_usd: thetaPnl,
      gamma_theta_pnl_usd: Number.isFinite(directGammaThetaPnl)
        ? directGammaThetaPnl
        : gammaPnl !== "" && thetaPnl !== "" ? gammaPnl + thetaPnl : "",
      vega_pnl_usd: greekValue(attribution, cycle, "vegaPnlUsd", "vega"),
      vanna_pnl_usd: greekValue(attribution, cycle, "vannaPnlUsd", "vanna"),
      volga_pnl_usd: greekValue(attribution, cycle, "volgaPnlUsd", "volga"),
      residual_pnl_usd: greekValue(attribution, cycle, "residualPnlUsd", "residual"),
      gamma_entry_iv_pnl_usd: gammaEntryIvPnl,
      theta_entry_iv_pnl_usd: thetaEntryIvPnl,
      gamma_theta_entry_iv_pnl_usd: Number.isFinite(directGammaThetaEntryIvPnl)
        ? directGammaThetaEntryIvPnl
        : gammaEntryIvPnl !== "" && thetaEntryIvPnl !== "" ? gammaEntryIvPnl + thetaEntryIvPnl : "",
      net_delta_entry_iv_pnl_usd: greekValue(attribution, cycle, "netDeltaEntryIvPnlUsd", "netDeltaEntryIv"),
      iv_mark_to_market_pnl_usd: greekValue(attribution, cycle, "ivMtmPnlUsd", "ivMtm"),
      residual_entry_iv_pnl_usd: greekValue(attribution, cycle, "residualEntryIvPnlUsd", "residualEntryIv"),
    };
    for (let index = 0; index < maxLegs; index += 1) {
      Object.assign(row, legColumns(legs[index], index + 1, unit));
    }
    return row;
  });
};

const escapeCsvCell = (value) => {
  const text = value == null ? "" : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

export const serializeCsv = (rows = []) => {
  if (!rows.length) return "";
  const columns = Object.keys(rows[0]);
  return [
    columns.join(","),
    ...rows.map((row) => columns.map((column) => escapeCsvCell(row[column])).join(",")),
  ].join("\r\n");
};

export const buildWeeklyPnlCsv = (
  cycles = [],
  attributionCycles = [],
  options = {},
) => serializeCsv(buildWeeklyPnlExportRows(cycles, attributionCycles, options));

export const downloadCsv = ({ csv, filename }) => {
  const blob = new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
};
