import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCycleDetail,
  buildCycleAttributionRows,
  buildPortfolioAttributionTimeline,
  computeMaxDrawdown,
  ENTRY_WEEKDAY_EVERY_DAY,
  nextWeeklyExitTs,
  normalizeBacktestConfig,
  prepareBacktestData,
  prepareCycleDetailData,
  requiredQuoteDteDays,
  runWeeklyStraddleBacktest,
  runWeeklyStraddleBacktestBatch,
} from "../src/lib/weeklyStraddleBacktest.js";
import { blackScholesGreeks, PRECOMPUTED_DELTA_SCALE } from "../src/lib/optionRisk.js";
import { blackScholesPrice } from "../src/lib/optionPricing.js";
import { markState } from "../src/lib/exactOptionAttribution.js";

const DAY_SECONDS = 86_400;

const buildParityFixture = () => {
  const entryDayTs = Date.UTC(2025, 5, 6, 0) / 1000;
  const expirationTs = Date.UTC(2025, 5, 13, 8) / 1000;
  const instruments = [
    {
      instrumentId: 0,
      name: "BTC-13JUN25-100000-C",
      expirationTs,
      strike: 100_000,
      optionType: "C",
    },
    {
      instrumentId: 1,
      name: "BTC-13JUN25-100000-P",
      expirationTs,
      strike: 100_000,
      optionType: "P",
    },
  ];
  const indexRows = [];
  const quoteSnapshots = [];
  for (let day = 0; day <= 7; day += 1) {
    for (const hour of [8, 9]) {
      const ts = entryDayTs + day * DAY_SECONDS + hour * 3_600;
      const indexPrice = 100_000 + day * 500 + hour;
      indexRows.push({ ts, indexPrice });
      if (ts >= expirationTs) continue;
      const entries = [];
      for (const instrument of instruments) {
        const intradayDeltaShift = hour === 9 ? 0.05 : 0;
        const delta = (instrument.optionType === "C" ? 0.55 : -0.45)
          + intradayDeltaShift;
        entries.push([
          instrument.instrumentId,
          4_000 - day * 250 + instrument.instrumentId * 50,
          0.55,
          delta * PRECOMPUTED_DELTA_SCALE,
        ]);
      }
      quoteSnapshots.push([ts, entries]);
    }
  }
  const config = normalizeBacktestConfig({
    start: new Date(entryDayTs * 1000),
    end: new Date(expirationTs * 1000),
    entryWeekday: 5,
    entryHourUtc: 8,
    hourlyOffset: 8,
    hedgeEnabled: true,
    hedgeIntervalHours: 24,
    holdToExpiry: true,
    targetDteDays: 7,
    minWeeklyDteDays: 4,
    maxWeeklyDteDays: 10,
  });
  return { indexRows, quoteSnapshots, instruments, config };
};

const buildOneDayMaturityFixture = () => {
  const entryTs = Date.UTC(2025, 5, 6, 8) / 1000;
  const oneDayExpirationTs = entryTs + DAY_SECONDS;
  const sevenDayExpirationTs = entryTs + 7 * DAY_SECONDS;
  const instruments = [
    {
      instrumentId: 0,
      name: "BTC-07JUN25-100000-C",
      expirationTs: oneDayExpirationTs,
      strike: 100_000,
      optionType: "C",
    },
    {
      instrumentId: 1,
      name: "BTC-07JUN25-100000-P",
      expirationTs: oneDayExpirationTs,
      strike: 100_000,
      optionType: "P",
    },
    {
      instrumentId: 2,
      name: "BTC-13JUN25-100000-C",
      expirationTs: sevenDayExpirationTs,
      strike: 100_000,
      optionType: "C",
    },
    {
      instrumentId: 3,
      name: "BTC-13JUN25-100000-P",
      expirationTs: sevenDayExpirationTs,
      strike: 100_000,
      optionType: "P",
    },
  ];
  const entryQuotes = instruments.map((instrument) => [
    instrument.instrumentId,
    instrument.expirationTs === oneDayExpirationTs ? 1_300 : 3_800,
    0.55,
    (instrument.optionType === "C" ? 0.52 : -0.48) * PRECOMPUTED_DELTA_SCALE,
  ]);
  const oneDayExitQuotes = instruments
    .filter((instrument) => instrument.expirationTs === sevenDayExpirationTs)
    .map((instrument) => [
      instrument.instrumentId,
      3_500,
      0.54,
      (instrument.optionType === "C" ? 0.54 : -0.46) * PRECOMPUTED_DELTA_SCALE,
    ]);
  const indexRows = [
    { ts: entryTs, indexPrice: 100_000 },
    { ts: oneDayExpirationTs, indexPrice: 101_000 },
    { ts: sevenDayExpirationTs, indexPrice: 102_000 },
  ];
  const quoteSnapshots = [
    [entryTs, entryQuotes],
    [oneDayExpirationTs, oneDayExitQuotes],
  ];
  const config = normalizeBacktestConfig({
    start: new Date(entryTs * 1000),
    end: new Date(sevenDayExpirationTs * 1000),
    entryWeekday: 5,
    entryHourUtc: 8,
    hourlyOffset: 8,
    exitMode: "after_days",
    exitHoldDays: 1,
    hedgeEnabled: false,
    targetDteDays: 1,
    minWeeklyDteDays: 0.25,
    maxWeeklyDteDays: 1.5,
  });
  return {
    indexRows,
    quoteSnapshots,
    instruments,
    config,
    oneDayExpirationTs,
    sevenDayExpirationTs,
  };
};

const buildMultiExpiryEntryHourFixture = () => {
  const startTs = Date.UTC(2025, 5, 6, 0) / 1000;
  const expirationTimestamps = [13, 20, 27, 4].map((day, index) =>
    Date.UTC(2025, index === 3 ? 6 : 5, day, 8) / 1000
  );
  const instruments = expirationTimestamps.flatMap((expirationTs, expirationIndex) => [
    {
      instrumentId: expirationIndex * 2,
      name: `BTC-W${expirationIndex + 1}-100000-C`,
      expirationTs,
      strike: 100_000,
      optionType: "C",
    },
    {
      instrumentId: expirationIndex * 2 + 1,
      name: `BTC-W${expirationIndex + 1}-100000-P`,
      expirationTs,
      strike: 100_000,
      optionType: "P",
    },
  ]);
  const endTs = expirationTimestamps.at(-1) + 3_600;
  const indexRows = [];
  const quoteSnapshots = [];
  for (let ts = startTs; ts <= endTs; ts += DAY_SECONDS) {
    for (const hour of [8, 9]) {
      const observationTs = ts + hour * 3_600;
      if (observationTs > endTs) continue;
      const elapsedDays = Math.floor((observationTs - startTs) / DAY_SECONDS);
      const indexPrice = 100_000 + elapsedDays * 230 + hour * 17;
      indexRows.push({ ts: observationTs, indexPrice });
      const entries = instruments
        .filter((instrument) => instrument.expirationTs > observationTs)
        .map((instrument) => {
          const dteDays = (instrument.expirationTs - observationTs) / DAY_SECONDS;
          const hourPremium = hour === 9 ? 180 : 0;
          const markPrice = 650 + dteDays * 320 + hourPremium + instrument.instrumentId * 11;
          const delta = instrument.optionType === "C" ? 0.55 : -0.45;
          return [
            instrument.instrumentId,
            markPrice,
            0.55,
            delta * PRECOMPUTED_DELTA_SCALE,
          ];
        });
      quoteSnapshots.push([observationTs, entries]);
    }
  }
  const config = normalizeBacktestConfig({
    start: new Date(startTs * 1000),
    end: new Date(endTs * 1000),
    entryWeekday: 5,
    entryHourUtc: 8,
    hourlyOffset: 8,
    exitMode: "after_days",
    exitHoldDays: 7,
    hedgeEnabled: false,
    targetDteDays: 7,
    minWeeklyDteDays: 4,
    maxWeeklyDteDays: 10,
  });
  return { indexRows, quoteSnapshots, instruments, config };
};

test("normalizeBacktestConfig applies defaults and coerces external input once", () => {
  const config = normalizeBacktestConfig({
    entryHourUtc: "12",
    entryWeekday: "2",
    hedgeIntervalHours: "99",
    exitHoldDays: "14.4",
    targetDelta: "-0.35",
    sizingMode: "unsupported",
  });

  assert.equal(config.entryHourUtc, 12);
  assert.equal(config.hourlyOffset, 12);
  assert.equal(config.entryWeekday, 2);
  assert.equal(config.hedgeIntervalHours, 24);
  assert.equal(config.exitHoldDays, 14);
  assert.equal(config.targetDelta, 0.35);
  assert.equal(config.sizingMode, "notional");
  assert.equal(
    normalizeBacktestConfig({ entryWeekday: ENTRY_WEEKDAY_EVERY_DAY }).entryWeekday,
    ENTRY_WEEKDAY_EVERY_DAY,
  );
  assert.equal(requiredQuoteDteDays({ maxWeeklyDteDays: 28 }), 28);
  assert.equal(
    requiredQuoteDteDays({ maxWeeklyDteDays: 10, farTargetDteDays: 30 }),
    10,
  );
  assert.equal(
    requiredQuoteDteDays({
      structure: "calendar_spread",
      maxWeeklyDteDays: 10,
      farTargetDteDays: 30,
    }),
    30,
  );
});

test("annualized return and volatility reconcile with Sharpe across sizing modes", () => {
  const fixture = buildMultiExpiryEntryHourFixture();
  for (const sizingMode of ["notional", "btc"]) {
    const result = runWeeklyStraddleBacktest({
      ...fixture,
      config: { ...fixture.config, sizingMode },
    });
    const returns = result.cycleSummary
      .filter((cycle) => cycle.closed)
      .map((cycle) => cycle.cycleReturnOnNotional);
    assert.ok(returns.length > 1);
    const average = returns.reduce((sum, value) => sum + value, 0) / returns.length;
    const variance = returns.reduce((sum, value) => sum + (value - average) ** 2, 0)
      / (returns.length - 1);
    const { summary } = result;
    assert.ok(Math.abs(summary.annualizedMeanReturn
      - average * summary.annualizedCyclesPerYear) < 1e-12);
    assert.ok(Math.abs(summary.annualizedReturnVolatility
      - Math.sqrt(variance * summary.annualizedCyclesPerYear)) < 1e-12);
    assert.ok(Math.abs(summary.annualizedMeanReturn / summary.annualizedReturnVolatility
      - summary.sharpeRatio) < 1e-12);
  }
});

test("annualized metrics handle single-cycle and empty runs", () => {
  const fixture = buildParityFixture();
  const single = runWeeklyStraddleBacktest(fixture);
  assert.ok(Number.isFinite(single.summary.annualizedMeanReturn));
  assert.ok(Number.isNaN(single.summary.annualizedReturnVolatility));
  const empty = runWeeklyStraddleBacktest({ ...fixture, quoteSnapshots: [] });
  assert.ok(Number.isNaN(empty.summary.annualizedMeanReturn));
  assert.ok(Number.isNaN(empty.summary.annualizedReturnVolatility));
});

test("notional sizing uses entry spot instead of option strike", () => {
  const fixture = buildParityFixture();
  const result = runWeeklyStraddleBacktest(fixture);
  const cycle = result.cycleSummary[0];
  const expectedQuantity = fixture.config.notionalUsd / cycle.entryIndexPrice;

  assert.notEqual(cycle.entryIndexPrice, cycle.strike);
  assert.ok(cycle.legs.every(
    (leg) => Math.abs(Math.abs(leg.quantity) - expectedQuantity) < 1e-12,
  ));
});

test("weekly exit schedule chooses the next UTC occurrence after entry", () => {
  const friday20 = Date.UTC(2025, 5, 6, 20) / 1000;
  assert.equal(
    nextWeeklyExitTs(friday20, 0, 20),
    Date.UTC(2025, 5, 8, 20) / 1000,
  );
  assert.equal(
    nextWeeklyExitTs(friday20, 5, 20),
    Date.UTC(2025, 5, 13, 20) / 1000,
  );
});

test("weekly schedule exits before expiry and waits for the next entry slot", () => {
  const fixture = buildParityFixture();
  const result = runWeeklyStraddleBacktest({
    ...fixture,
    config: {
      ...fixture.config,
      exitMode: "weekly_schedule",
      exitWeekday: 0,
      exitHourUtc: 8,
    },
  });
  assert.equal(result.cycleSummary.length, 1);
  assert.equal(
    result.cycleSummary[0].exitTs,
    Date.UTC(2025, 5, 8, 8) / 1000,
  );
  assert.equal(result.cycleSummary[0].exitAtExpiry, false);
});

test("fixed-day roll waits for the next configured entry slot after close", () => {
  const fixture = buildMultiExpiryEntryHourFixture();
  const result = runWeeklyStraddleBacktest({
    ...fixture,
    config: {
      ...fixture.config,
      exitMode: "after_days",
      exitHoldDays: 2,
    },
  });
  assert.ok(result.cycleSummary.length > 1);
  assert.ok(result.cycleSummary.every((cycle) =>
    new Date(cycle.entryTs * 1000).getUTCDay() === fixture.config.entryWeekday
  ));
  assert.ok(Math.abs(result.summary.meanHoldingPeriodDays - 2) < 1e-9);
  for (let index = 1; index < result.cycleSummary.length; index += 1) {
    assert.ok(result.cycleSummary[index].entryTs >= result.cycleSummary[index - 1].exitTs);
  }
});

test("early rolls realize the difference from the entry-IV model price", () => {
  const fixture = buildParityFixture();
  const config = { ...fixture.config, hedgeEnabled: false, includeGreekAttribution: true };
  const rolled = runWeeklyStraddleBacktest({
    ...fixture,
    config: { ...config, exitMode: "after_days", exitHoldDays: 2 },
  });
  const [cycle] = rolled.cycleSummary;
  const [attribution] = buildCycleAttributionRows(rolled.cycleSummary);
  assert.equal(cycle.exitAtExpiry, false);
  const expectedIvPnl = cycle.legs.reduce((total, leg) => {
    const { sigma } = markState(leg, cycle.entryIndexPrice, cycle.entryTs, leg.entryPrice, leg.entryImpliedVol);
    const modelExit = blackScholesPrice(leg, cycle.exitIndexPrice, cycle.exitTs, sigma);
    return total + leg.quantity * (leg.exitPrice - modelExit);
  }, 0);
  assert.ok(Math.abs(expectedIvPnl) > 1);
  assert.ok(Math.abs(attribution.ivMtmPnlUsd - expectedIvPnl) < 1e-7);
  assert.ok(Math.abs(attribution.vegaPnlUsd) > 1);
  assert.ok(Math.abs(attribution.residualEntryIvPnlUsd) < 1e-7);
  assert.equal(cycle.hedgePnlUsd, 0);

  const expired = runWeeklyStraddleBacktest({ ...fixture, config });
  assert.ok(Math.abs(buildCycleAttributionRows(expired.cycleSummary)[0].ivMtmPnlUsd) < 1e-7);
});

test("a cached full dataset honors a narrower run end date", () => {
  const fixture = buildMultiExpiryEntryHourFixture();
  const preparedData = prepareBacktestData(fixture);
  const narrowConfig = {
    ...fixture.config,
    end: new Date(fixture.config.start.getTime() + 15 * DAY_SECONDS * 1000),
  };
  const cachedRun = runWeeklyStraddleBacktest({
    preparedData,
    config: narrowConfig,
  });
  const isolatedRun = runWeeklyStraddleBacktest({
    indexRows: fixture.indexRows,
    quoteSnapshots: fixture.quoteSnapshots,
    instruments: fixture.instruments,
    config: narrowConfig,
  });

  assert.deepEqual(
    cachedRun.cycleSummary.map((cycle) => cycle.entryTs),
    isolatedRun.cycleSummary.map((cycle) => cycle.entryTs),
  );
  assert.equal(cachedRun.dataEnd.getTime(), narrowConfig.end.getTime());
  assert.ok(cachedRun.counts.closedCycles > 0);
  assert.ok(
    cachedRun.cycleSummary.every(
      (cycle) => cycle.expiration.getTime() <= narrowConfig.end.getTime(),
    ),
  );
});

test("1D maturity selects daily options instead of rolling a 7D option after one day", () => {
  const fixture = buildOneDayMaturityFixture();
  const preparedData = prepareBacktestData(fixture);
  const oneDayResult = runWeeklyStraddleBacktest({
    preparedData,
    config: fixture.config,
  });

  assert.equal(oneDayResult.counts.closedCycles, 1);
  assert.equal(oneDayResult.cycleSummary[0].dteDays, 1);
  assert.equal(oneDayResult.cycleSummary[0].holdingPeriodDays, 1);
  assert.equal(oneDayResult.cycleSummary[0].exitAtExpiry, true);
  assert.equal(oneDayResult.cycleSummary[0].exitTs, fixture.oneDayExpirationTs);
  assert.ok(oneDayResult.cycleSummary[0].legs.every(
    (leg) => leg.expirationTs === fixture.oneDayExpirationTs,
  ));
  assert.ok(oneDayResult.cycleSummary[0].legs.every(
    (leg) => leg.instrumentName.startsWith("BTC-07JUN25"),
  ));

  const dailyRollOfSevenDayResult = runWeeklyStraddleBacktest({
    preparedData,
    config: {
      ...fixture.config,
      targetDteDays: 7,
      minWeeklyDteDays: 4,
      maxWeeklyDteDays: 10,
    },
  });
  assert.equal(dailyRollOfSevenDayResult.counts.closedCycles, 1);
  assert.equal(dailyRollOfSevenDayResult.cycleSummary[0].dteDays, 7);
  assert.equal(dailyRollOfSevenDayResult.cycleSummary[0].holdingPeriodDays, 1);
  assert.equal(dailyRollOfSevenDayResult.cycleSummary[0].exitAtExpiry, false);
  assert.ok(dailyRollOfSevenDayResult.cycleSummary[0].legs.every(
    (leg) => leg.expirationTs === fixture.sevenDayExpirationTs,
  ));
});

test("2D maturity selects a two-day expiry and skips unavailable maturities", () => {
  const fixture = buildOneDayMaturityFixture();
  const twoDayExpirationTs = fixture.oneDayExpirationTs + DAY_SECONDS;
  const config = {
    ...fixture.config,
    targetDteDays: 2,
    minWeeklyDteDays: 1.5,
    maxWeeklyDteDays: 2.5,
    exitHoldDays: 2,
  };
  const unavailable = runWeeklyStraddleBacktest({ ...fixture, config });
  assert.equal(unavailable.counts.closedCycles, 0);

  const result = runWeeklyStraddleBacktest({
    ...fixture,
    config,
    instruments: fixture.instruments.map((instrument) =>
      instrument.expirationTs === fixture.oneDayExpirationTs
        ? { ...instrument, expirationTs: twoDayExpirationTs, name: instrument.name.replace("07JUN25", "08JUN25") }
        : instrument),
    indexRows: fixture.indexRows.map((row) =>
      row.ts === fixture.oneDayExpirationTs ? { ...row, ts: twoDayExpirationTs } : row),
    quoteSnapshots: fixture.quoteSnapshots.map(([ts, quotes]) =>
      [ts === fixture.oneDayExpirationTs ? twoDayExpirationTs : ts, quotes]),
  });
  assert.equal(result.counts.closedCycles, 1);
  const cycle = result.cycleSummary[0];
  assert.equal(cycle.dteDays, 2);
  assert.equal(cycle.holdingPeriodDays, 2);
  assert.equal(cycle.exitAtExpiry, true);
  assert.equal(cycle.exitTs, twoDayExpirationTs);
  assert.ok(cycle.legs.every((leg) => leg.expirationTs === twoDayExpirationTs));
});

for (const dteDays of [1, 2]) {
  test(`every-day entry rolls a ${dteDays}D straddle across consecutive days at the same hour`, () => {
    const startDay = Date.UTC(2025, 5, 6, 8) / 1000; // Friday 08:00 UTC
    const instruments = Array.from({ length: 4 }, (_, day) =>
      ["C", "P"].map((optionType, leg) => ({
        instrumentId: day * 2 + leg,
        name: `BTC-D${day}-${optionType}`,
        expirationTs: startDay + (day + dteDays) * DAY_SECONDS,
        strike: 100_000,
        optionType,
      })),
    ).flat();
    const indexRows = Array.from({ length: 4 + dteDays }, (_, day) => ({
      ts: startDay + day * DAY_SECONDS,
      indexPrice: 100_000 + day * 200,
    }));
    const quoteSnapshots = indexRows.map(({ ts }, day) => [
      ts,
      instruments
        .filter(({ expirationTs }) => expirationTs > ts && expirationTs <= ts + dteDays * DAY_SECONDS)
        .map((instrument) => [
          instrument.instrumentId,
          1_200 - day * 20,
          0.5,
          (instrument.optionType === "C" ? 0.52 : -0.48) * PRECOMPUTED_DELTA_SCALE,
        ]),
    ]);

    const config = normalizeBacktestConfig({
      start: new Date(startDay * 1000),
      end: new Date(indexRows.at(-1).ts * 1000),
      entryWeekday: ENTRY_WEEKDAY_EVERY_DAY,
      entryHourUtc: 8,
      hourlyOffset: 8,
      exitMode: "after_days",
      exitHoldDays: 1,
      hedgeEnabled: false,
      targetDteDays: dteDays,
      minWeeklyDteDays: dteDays === 1 ? 0.25 : 1.5,
      maxWeeklyDteDays: dteDays + 0.5,
    });
    const result = runWeeklyStraddleBacktest({
      indexRows,
      quoteSnapshots,
      instruments,
      config,
    });

    assert.equal(result.counts.closedCycles, 4);
    assert.deepEqual(
      result.cycleSummary.map((cycle) => cycle.entryTs),
      [
        startDay,
        startDay + DAY_SECONDS,
        startDay + 2 * DAY_SECONDS,
        startDay + 3 * DAY_SECONDS,
      ],
    );
    assert.ok(result.cycleSummary.every((cycle) =>
      new Date(cycle.entryTs * 1000).getUTCHours() === 8
      && cycle.holdingPeriodDays === 1
      && cycle.dteDays === dteDays
      && cycle.exitAtExpiry === (dteDays === 1)
    ));
    // Friday through Monday — not Friday-only weekly entries.
    assert.deepEqual(
      result.cycleSummary.map((cycle) => new Date(cycle.entryTs * 1000).getUTCDay()),
      [5, 6, 0, 1],
    );
  });
}

test("fixed-day entry-hour sweeps preserve the selected hour across expiries", () => {
  const { indexRows, quoteSnapshots, instruments, config } = buildMultiExpiryEntryHourFixture();
  const preparedData = prepareBacktestData({
    indexRows,
    quoteSnapshots,
    instruments,
    config,
  });
  const results = [8, 9].map((entryHourUtc) =>
    runWeeklyStraddleBacktest({
      preparedData,
      config: {
        ...config,
        entryHourUtc,
        hourlyOffset: entryHourUtc,
      },
    })
  );

  assert.ok(results.every((result) => result.counts.closedCycles >= 3));
  results.forEach((result, index) => {
    const expectedHour = index === 0 ? 8 : 9;
    assert.ok(result.cycleSummary.every((cycle) =>
      new Date(cycle.entryTs * 1000).getUTCHours() === expectedHour
    ));
  });
  assert.ok(Math.abs(results[0].summary.meanEntryDteDays - 7) < 1e-9);
  assert.ok(Math.abs(results[1].summary.meanEntryDteDays - (7 - 1 / 24)) < 1e-9);
  assert.notDeepEqual(
    results[0].cycleSummary.map((cycle) => cycle.entryTs),
    results[1].cycleSummary.map((cycle) => cycle.entryTs),
  );
  assert.notDeepEqual(
    results[0].cycleSummary.map((cycle) => cycle.cyclePnlUsd),
    results[1].cycleSummary.map((cycle) => cycle.cyclePnlUsd),
  );
});

test("fixed-day entry-weekday sweeps preserve the selected weekday across every cycle", () => {
  const { indexRows, quoteSnapshots, instruments, config } = buildMultiExpiryEntryHourFixture();
  const preparedData = prepareBacktestData({
    indexRows,
    quoteSnapshots,
    instruments,
    config,
  });
  const weekdays = [1, 3, 5];
  const results = weekdays.map((entryWeekday) =>
    runWeeklyStraddleBacktest({
      preparedData,
      config: {
        ...config,
        entryWeekday,
        exitHoldDays: 2,
      },
    })
  );

  assert.ok(results.every((result) => result.counts.closedCycles >= 2));
  results.forEach((result, index) => {
    assert.ok(result.cycleSummary.every((cycle) =>
      new Date(cycle.entryTs * 1000).getUTCDay() === weekdays[index]
    ));
  });
  assert.equal(
    new Set(results.map((result) => JSON.stringify(
      result.cycleSummary.map((cycle) => cycle.entryTs),
    ))).size,
    weekdays.length,
  );
});

test("computeMaxDrawdown returns the largest peak-to-trough loss", () => {
  const rows = [100, 80, 120, 70].map((endingEquityUsd) => ({
    endingEquityUsd,
  }));

  assert.equal(computeMaxDrawdown(rows), -50);
  assert.equal(computeMaxDrawdown([
    rows[0],
    { endingEquityUsd: Number.NaN },
    ...rows.slice(1),
  ]), -50);
  assert.equal(computeMaxDrawdown(), 0);
});

test("portfolio attribution sums overlapping closed cycles and stays reconciled", () => {
  const cycle = (closed, points) => ({ closed, greekPnlTimeline: points });
  const point = (ts, indexPrice, total, delta, gammaTheta, vega, vanna, volga) => ({
    ts,
    indexPrice,
    intervalPnlUsd: total,
    netDeltaPnlUsd: delta,
    gammaThetaPnlUsd: gammaTheta,
    vegaPnlUsd: vega,
    vannaPnlUsd: vanna,
    volgaPnlUsd: volga,
    residualPnlUsd: total - delta - gammaTheta - vega - vanna - volga,
  });
  const rows = buildPortfolioAttributionTimeline([
    cycle(true, [
      point(1, 100, 0, 0, 0, 0, 0, 0),
      point(2, 101, 10, 2, 3, 1, 1, 1),
    ]),
    cycle(true, [
      point(2, 101, 4, 1, 1, 1, 0, 0),
      point(3, 102, -2, -1, 0, 0, 0, 0),
    ]),
    cycle(false, [point(3, 102, 999, 999, 0, 0, 0, 0)]),
  ]);

  assert.deepEqual(rows.map(({ ts, cumulativeTotalPnlUsd }) => ({
    ts,
    cumulativeTotalPnlUsd,
  })), [
    { ts: 1, cumulativeTotalPnlUsd: 0 },
    { ts: 2, cumulativeTotalPnlUsd: 14 },
    { ts: 3, cumulativeTotalPnlUsd: 12 },
  ]);
  for (const row of rows) {
    assert.equal(
      row.cumulativeTotalPnlUsd,
      row.cumulativeNetDeltaPnlUsd
        + row.cumulativeGammaThetaPnlUsd
        + row.cumulativeVegaPnlUsd
        + row.cumulativeVannaPnlUsd
        + row.cumulativeVolgaPnlUsd
        + row.cumulativeResidualPnlUsd,
    );
  }
});

test("cycle attribution rows expose compact reconciled component outcomes", () => {
  const rows = buildCycleAttributionRows([
    {
      cycle: 2,
      entryTs: 10,
      exitTs: 20,
      closed: true,
      cyclePnlUsd: 15,
      greekPnl: {
        netDelta: 2,
        gamma: 3,
        theta: 4,
        vega: 1,
        vanna: -1,
        volga: 2,
        residual: 999,
      },
      attributionSteps: 10,
      meanAttributionIntervalHours: 6,
    },
    {
      cycle: 3,
      entryTs: 20,
      exitTs: 30,
      closed: false,
      cyclePnlUsd: 999,
      greekPnl: { netDelta: 999 },
    },
  ]);

  assert.deepEqual(rows, [{
    cycle: 2,
    entryTs: 10,
    exitTs: 20,
    totalPnlUsd: 15,
    netDeltaPnlUsd: 2,
    gammaPnlUsd: 3,
    thetaPnlUsd: 4,
    gammaThetaPnlUsd: 7,
    vegaPnlUsd: 1,
    vannaPnlUsd: -1,
    volgaPnlUsd: 2,
    residualPnlUsd: 4,
    gammaThetaEntryIvPnlUsd: 0,
    gammaEntryIvPnlUsd: 0,
    thetaEntryIvPnlUsd: 0,
    netDeltaEntryIvPnlUsd: 0,
    ivMtmPnlUsd: 0,
    residualEntryIvPnlUsd: 15,
    attributionSteps: 10,
    meanAttributionIntervalHours: 6,
  }]);
});

test("prepareBacktestData retains the index lookup used during preparation", () => {
  const indexRow = {
    ts: 1,
    indexPrice: 100,
  };
  const prepared = prepareBacktestData({
    indexRows: [indexRow],
    quoteSnapshots: [],
    instruments: [],
    config: { end: new Date("2026-01-02T00:00:00Z") },
  });

  assert.equal(prepared.indexes.indexByTs.get(1), indexRow);
  assert.equal("quoteSnapshots" in prepared, false);
  assert.equal("options" in prepared, false);
});

test("aggregate preparation keeps delta-only risk while detail preparation filters full Greeks by plan expiry", () => {
  const ts = Date.UTC(2025, 5, 6, 8) / 1000;
  const expirationTs = Date.UTC(2025, 5, 13, 8) / 1000;
  const otherExpirationTs = Date.UTC(2025, 5, 20, 8) / 1000;
  const indexRows = [{ ts, indexPrice: 100_000 }];
  const instruments = [
    {
      instrumentId: 0,
      name: "BTC-13JUN25-100000-C",
      expirationTs,
      strike: 100_000,
      optionType: "C",
    },
    {
      instrumentId: 1,
      name: "BTC-20JUN25-100000-C",
      expirationTs: otherExpirationTs,
      strike: 100_000,
      optionType: "C",
    },
  ];
  const quoteSnapshots = [[
    ts,
    [
      [0, 4_000, 0.55, 0.55 * PRECOMPUTED_DELTA_SCALE],
      [1, 5_000, 0.6, 0.58 * PRECOMPUTED_DELTA_SCALE],
    ],
  ]];
  const config = { end: new Date(Date.UTC(2025, 5, 13, 8)) };
  const args = { indexRows, quoteSnapshots, instruments, config };
  const aggregate = prepareBacktestData(args);
  const detail = prepareCycleDetailData({
    ...args,
    plan: { legs: [{ expirationTs }] },
  });

  assert.equal(aggregate.quotes.length, 2);
  assert.equal(aggregate.quotes[0].delta, 0.55);
  assert.equal(aggregate.quotes[0].impliedVol, 0.55);
  assert.equal("instrumentName" in aggregate.quotes[0], false);
  assert.equal(
    aggregate.indexes.quoteByTsInstrumentId.get(ts).get(0),
    aggregate.quotes[0],
  );
  assert.equal("gamma" in aggregate.quotes[0], false);
  assert.equal("vega" in aggregate.quotes[0], false);
  assert.equal("theta" in aggregate.quotes[0], false);
  assert.equal(detail.quotes.length, 1);
  assert.equal(detail.quotes[0].expirationTs, expirationTs);
  assert.equal("instrumentName" in detail.quotes[0], false);
  assert.equal(Number.isFinite(detail.quotes[0].gamma), true);
  assert.equal(Number.isFinite(detail.quotes[0].vega), true);
  assert.equal(Number.isFinite(detail.quotes[0].theta), true);
  assert.equal(Number.isFinite(detail.quotes[0].vanna), true);
  assert.equal(Number.isFinite(detail.quotes[0].volga), true);
  assert.equal(detail.quotes[0].impliedVol, 0.55);
});

test("batch runs match independent runs across entry hours", () => {
  const { indexRows, quoteSnapshots, instruments, config } = buildParityFixture();
  const preparedData = prepareBacktestData({
    indexRows,
    quoteSnapshots,
    instruments,
    config,
  });
  const configs = [8, 9].map((hour) => ({
    ...config,
    entryHourUtc: hour,
    hourlyOffset: hour,
  }));
  const independent = configs.map((runConfig) =>
    runWeeklyStraddleBacktest({ preparedData, config: runConfig }),
  );
  const batch = runWeeklyStraddleBacktestBatch({
    preparedData,
    runs: configs.map((runConfig) => ({ config: runConfig })),
  });

  assert.deepEqual(batch, independent);
  assert.ok(batch.every((run) => run.counts.closedCycles === 1));
  assert.ok(batch.every((run) => run.summary.meanEntryImpliedVol === 0.55));
  assert.ok(batch.every((run) =>
    Math.abs(
      run.summary.cumulativeOptionPnlUsd +
      run.summary.cumulativeHedgePnlUsd -
      run.summary.finalEquityUsd
    ) < 1e-9
  ));

  const selectedPlan = batch[0].cycleSummary[0];
  assert.ok(Number.isFinite(selectedPlan.exitIndexPrice));
  assert.ok(selectedPlan.legs.every((leg) =>
    Number.isInteger(leg.instrumentId) && leg.instrumentName.startsWith("BTC-")
  ));
  const sampledPrices = Array.from({ length: 8 }, (_, day) => 100_008 + day * 500);
  const sampledVariance = sampledPrices.slice(1).reduce((variance, price, index) => {
    const sampledReturn = Math.log(price / sampledPrices[index]);
    return variance + sampledReturn ** 2;
  }, 0);
  const expectedSampledVol = Math.sqrt(sampledVariance / (7 / 365));
  assert.ok(Math.abs(selectedPlan.sampledRealizedVol - expectedSampledVol) < 1e-12);
  assert.ok(Math.abs(batch[0].summary.meanSampledRealizedVol - expectedSampledVol) < 1e-12);

  const earlyExit = runWeeklyStraddleBacktest({
    preparedData,
    config: {
      ...configs[0],
      exitMode: "after_days",
      holdToExpiry: false,
      exitHoldDays: 2,
    },
  }).cycleSummary[0];
  assert.ok(earlyExit.legs.every((leg) => Number.isFinite(leg.exitPrice)));
  assert.ok(earlyExit.legs.every((leg) => leg.exitImpliedVol === 0.55));
  assert.ok(earlyExit.legs.every((leg) => Number.isFinite(leg.exitDelta)));
  assert.equal(
    earlyExit.exitOptionMarketValueUsd,
    earlyExit.legs.reduce((value, leg) => value + leg.quantity * leg.exitPrice, 0),
  );

  const unhedged = runWeeklyStraddleBacktest({
    preparedData,
    config: { ...configs[0], hedgeEnabled: false },
  });
  assert.ok(
    Math.abs(
      unhedged.cycleSummary[0].sampledRealizedVol -
      expectedSampledVol,
    ) < 1e-12,
  );
  assert.equal(unhedged.cycleSummary[0].sampledPathIntervalHours, 24);

  const detailPrepared = prepareCycleDetailData({
    indexRows,
    quoteSnapshots,
    instruments,
    config: configs[0],
    plan: selectedPlan,
  });
  const detailRows = buildCycleDetail({
    plan: selectedPlan,
    preparedData: detailPrepared,
    config: configs[0],
  });
  assert.ok(
    Math.abs(detailRows.at(-1).hedgePnlUsd - selectedPlan.hedgePnlUsd) < 1e-7,
  );

  const hourlyDetailRows = buildCycleDetail({
    plan: selectedPlan,
    preparedData: detailPrepared,
    config: { ...configs[0], hedgeIntervalHours: 1 },
  });
  assert.ok(
    hourlyDetailRows.filter((row) => row.hedgeTrade).length
      > detailRows.filter((row) => row.hedgeTrade).length,
  );

  const attributed = runWeeklyStraddleBacktest({
    preparedData,
    config: { ...configs[0], includeGreekAttribution: true },
  });
  const attributedCycle = attributed.cycleSummary[0];
  assert.deepEqual(Object.keys(attributedCycle.greekPnl), [
    "netDelta", "theta", "gamma", "vega", "vanna", "volga",
    "thetaEntryIv", "gammaEntryIv", "netDeltaEntryIv", "ivMtm",
    "residual", "residualEntryIv",
  ]);
  assert.ok(attributedCycle.attributionSteps > 0);
  const prevailingKeys = ["netDelta", "theta", "gamma", "vega", "vanna", "volga", "residual"];
  const prevailingTotal = prevailingKeys.reduce(
    (sum, key) => sum + attributedCycle.greekPnl[key], 0);
  assert.ok(Math.abs(prevailingTotal - attributedCycle.cyclePnlUsd) < 1e-9);
  const entryIvKeys = ["thetaEntryIv", "gammaEntryIv", "netDeltaEntryIv", "ivMtm", "residualEntryIv"];
  const entryIvTotal = entryIvKeys.reduce(
    (sum, key) => sum + attributedCycle.greekPnl[key], 0);
  assert.ok(Math.abs(entryIvTotal - attributedCycle.cyclePnlUsd) < 1e-9);
  assert.ok(attributedCycle.greekPnlTimeline.length > 1);
  assert.equal(attributedCycle.greekPnlTimeline[0].intervalPnlUsd, 0);
  const timelineTotal = attributedCycle.greekPnlTimeline
    .reduce((sum, point) => sum + point.intervalPnlUsd, 0);
  const timelineResidual = attributedCycle.greekPnlTimeline
    .reduce((sum, point) => sum + point.residualPnlUsd, 0);
  assert.ok(Math.abs(timelineTotal - attributedCycle.cyclePnlUsd) < 1e-9);
  assert.ok(Math.abs(timelineResidual - attributedCycle.greekPnl.residual) < 1e-9);
});

for (const structure of ['covered_call', 'collar']) {
  for (const priceStep of [-2_000, 2_000]) {
    for (const exitMode of ['expiry', 'after_days']) {
      test(`${structure} includes fixed underlying at ${exitMode}, spot step ${priceStep}`, () => {
        const fixture = buildParityFixture();
        const entryTs = fixture.indexRows[0].ts;
        fixture.indexRows = fixture.indexRows.map(row => ({
          ...row,
          indexPrice: 100_000 + priceStep * (row.ts - entryTs) / DAY_SECONDS,
        }));
        const config = {
          ...fixture.config,
          structure,
          longOption: true,
          hedgeEnabled: true,
          sizingMode: 'btc',
          btcQuantity: 2,
          exitMode,
          exitHoldDays: 2,
        };
        const result = runWeeklyStraddleBacktest({ ...fixture, config });
        const cycle = result.cycleSummary[0];
        assert.ok(cycle.closed);
        assert.equal(cycle.legs.length, structure === 'collar' ? 2 : 1);
        if (structure === 'collar') {
          assert.equal(cycle.legs[1].optionType, 'P');
          assert.equal(cycle.legs[1].quantity, 1);
        }
        assert.equal(cycle.legs[0].optionType, 'C');
        assert.equal(cycle.legs[0].quantity, -1);
        assert.equal(cycle.underlyingQuantity, 1);
        assert.equal(cycle.hedgeEnabled, false);
        const underlyingPnl = cycle.holdingEndPrice - cycle.holdingStartPrice;
        assert.equal(cycle.hedgePnlUsd, underlyingPnl);
        assert.equal(cycle.cyclePnlUsd, cycle.shortOptionPnlUsd + underlyingPnl);
        if (exitMode === 'expiry') {
          const put = structure === 'collar' ? cycle.legs[1] : null;
          const payoff = (cycle.legs[0].entryPrice
            + Math.min(cycle.exitIndexPrice, cycle.legs[0].strike) - cycle.entryIndexPrice)
            + (put ? Math.max(put.strike - cycle.exitIndexPrice, 0) - put.entryPrice : 0);
          assert.ok(Math.abs(cycle.cyclePnlUsd - payoff) < 1e-8);
        }
        const preparedData = prepareCycleDetailData({ ...fixture, config, plan: cycle });
        const detail = buildCycleDetail({ plan: cycle, preparedData, config });
        assert.ok(detail.every(row => row.hedgeQuantity === 1));
        assert.equal(detail.at(-1).hedgeQuantity, 1);
        assert.ok(Math.abs(detail.at(-1).totalPnlUsd - cycle.cyclePnlUsd) < 1e-8);
      });
    }
  }
}

const buildVerticalFixture = (optionType, exitSpot = 100_000) => {
  const entryTs = Date.UTC(2025, 5, 6, 8) / 1000;
  const expirationTs = entryTs + 7 * DAY_SECONDS;
  const sign = optionType === 'C' ? 1 : -1;
  const instruments = [0, 1, 2].map(instrumentId => ({
    instrumentId, name: `spread-${optionType}-${instrumentId}`, optionType,
    strike: 100_000 + sign * (instrumentId + 1) * 5_000, expirationTs,
  }));
  return {
    instruments,
    indexRows: [{ ts: entryTs, indexPrice: 100_000 },
      { ts: entryTs + 2 * DAY_SECONDS, indexPrice: 101_000 },
      { ts: expirationTs, indexPrice: exitSpot }],
    quoteSnapshots: [
      [entryTs, instruments.map((row, i) => [i, [2000, 900, 400][i], 0.55,
        sign * [0.25, 0.15, 0.1][i] * PRECOMPUTED_DELTA_SCALE])],
      [entryTs + 2 * DAY_SECONDS, instruments.map((row, i) => [i, [1800, 800, 300][i], 0.55,
        sign * [0.25, 0.15, 0.1][i] * PRECOMPUTED_DELTA_SCALE])],
    ],
    config: { start: new Date(entryTs * 1000), end: new Date(expirationTs * 1000),
      structure: optionType === 'C' ? 'call_spread' : 'put_spread',
      entryWeekday: 5, entryHourUtc: 8, exitMode: 'expiry', hedgeEnabled: false,
      sizingMode: 'btc', btcQuantity: 2, targetDelta: 0.25, wingDelta: 0.1 },
  };
};

for (const type of ['C', 'P']) {
  test(`${type} spread selects ordered same-expiry strikes and bounded expiry payoff`, () => {
    for (const spot of [70_000, 90_000, 100_000, 110_000, 130_000]) {
      for (const longOption of [false, true]) {
        const fixture = buildVerticalFixture(type, spot);
        const run = runWeeklyStraddleBacktest({ ...fixture, config: { ...fixture.config, longOption } });
        const cycle = run.cycleSummary[0];
        assert.ok(cycle.closed);
        const [near, wing] = cycle.legs;
        assert.equal(near.instrumentId, 0);
        assert.equal(wing.instrumentId, 2);
        assert.equal(near.expirationTs, wing.expirationTs);
        assert.equal(near.quantity, longOption ? 2 : -2);
        assert.equal(wing.quantity, -near.quantity);
        const intrinsic = strike => Math.max(type === 'C' ? spot - strike : strike - spot, 0);
        const expected = near.quantity * (intrinsic(near.strike) - near.entryPrice)
          + wing.quantity * (intrinsic(wing.strike) - wing.entryPrice);
        assert.equal(cycle.cyclePnlUsd, expected);
        assert.ok(Math.abs(expected) <= 2 * Math.abs(wing.strike - near.strike));
      }
    }
  });
  test(`${type} spread closes early using both marks and sizes by notional`, () => {
    const fixture = buildVerticalFixture(type);
    const config = { ...fixture.config, exitMode: 'after_days', exitHoldDays: 2,
      sizingMode: 'notional', notionalUsd: 50_000 };
    const cycle = runWeeklyStraddleBacktest({ ...fixture, config }).cycleSummary[0];
    assert.equal(cycle.legs[0].quantity, -0.5);
    assert.equal(cycle.legs[1].quantity, 0.5);
    assert.equal(cycle.cyclePnlUsd, 50);
    const preparedData = prepareCycleDetailData({ ...fixture, config, plan: cycle });
    assert.equal(buildCycleDetail({ plan: cycle, preparedData, config }).at(-1).totalPnlUsd, 50);
  });
  test(`${type} spread skips chains with only one eligible strike`, () => {
    const fixture = buildVerticalFixture(type);
    fixture.quoteSnapshots = fixture.quoteSnapshots.map(([ts, rows]) => [ts, rows.slice(0, 1)]);
    assert.equal(runWeeklyStraddleBacktest(fixture).cycleSummary.length, 0);
  });
}

test('vertical spread delta targets must be positive and ordered', () => {
  for (const wingDelta of [0, 0.25, 0.3, NaN]) {
    assert.throws(() => normalizeBacktestConfig({ structure: 'call_spread', targetDelta: 0.25, wingDelta }), RangeError);
  }
});

test('spread selection remains distinct and deterministic when both targets prefer one strike', () => {
  const fixture = buildVerticalFixture('C');
  fixture.config.targetDelta = 0.2;
  fixture.config.wingDelta = 0.19;
  const select = input => runWeeklyStraddleBacktest(input).cycleSummary[0].legs.map(leg => leg.strike);
  const strikes = select(fixture);
  assert.ok(strikes[1] > strikes[0]);
  fixture.quoteSnapshots = fixture.quoteSnapshots.map(([ts, rows]) => [ts, [...rows].reverse()]);
  assert.deepEqual(select(fixture), strikes);
});

for (const structure of ['covered_call', 'collar']) {
  test(`${structure} carries one unit across entry gaps and the final uncovered period`, () => {
    const fixture = buildMultiExpiryEntryHourFixture();
    const first = fixture.indexRows[0];
    // Add an observed price before the first option entry, then leave five-day gaps at rolls.
    fixture.indexRows.unshift({ ts: first.ts - 3_600, indexPrice: 80_000 });
    const config = { ...fixture.config, structure, sizingMode: 'notional',
      notionalUsd: 500_000, btcQuantity: 3, exitHoldDays: 2, includeGreekAttribution: true };
    const result = runWeeklyStraddleBacktest({ ...fixture, config });
    const cycles = result.cycleSummary;
    assert.ok(cycles.length > 1);
    assert.ok(cycles.every(cycle => cycle.underlyingQuantity === 1 && cycle.legs[0].quantity === -1));
    const initialSpot = fixture.indexRows[0].indexPrice;
    const finalSpot = fixture.indexRows.at(-1).indexPrice;
    assert.equal(result.summary.initialInvestmentUsd, initialSpot);
    assert.equal(result.summary.cumulativeHedgePnlUsd, finalSpot - initialSpot);
    assert.equal(result.summary.finalEquityUsd,
      result.summary.cumulativeOptionPnlUsd + finalSpot - initialSpot);
    assert.equal(result.summary.cumulativeReturnOnNotional, result.summary.finalEquityUsd / initialSpot);
    assert.ok(cycles.every(cycle => cycle.investmentUsd === initialSpot));
    assert.equal(cycles.at(-1).holdingEndTs, fixture.indexRows.at(-1).ts);
    const timeline = buildPortfolioAttributionTimeline(cycles);
    assert.ok(Math.abs(timeline.at(-1).cumulativeTotalPnlUsd - result.summary.finalEquityUsd) < 1e-7);
    const gapPoint = timeline.find(point => point.ts > cycles[0].exitTs && point.ts < cycles[1].entryTs);
    assert.ok(gapPoint);
    for (const cycle of cycles) {
      const preparedData = prepareCycleDetailData({ ...fixture, config, plan: cycle });
      const detail = buildCycleDetail({ plan: cycle, preparedData, config });
      assert.ok(detail.every(row => row.hedgeQuantity === 1 && row.hedgeTrade?.side !== 'sell'));
      assert.ok(detail.every(row => row.dateTime.getTime() === row.ts * 1000));
      assert.equal(detail.filter(row => row.hedgeTrade).length, cycle.cycle === 1 ? 1 : 0);
      assert.ok(Math.abs(detail.at(-1).totalPnlUsd - cycle.cyclePnlUsd) < 1e-7);
    }
    const preparedData = prepareBacktestData({ ...fixture, config });
    const batch = runWeeklyStraddleBacktestBatch({ preparedData, runs: [{ config }] });
    assert.equal(batch[0].summary.finalEquityUsd, result.summary.finalEquityUsd);
  });
}

test('fixed-unit aggregate return uses the initial cycle investment', () => {
  const fixture = buildMultiExpiryEntryHourFixture();
  const result = runWeeklyStraddleBacktest({ ...fixture,
    config: { ...fixture.config, sizingMode: 'btc', btcQuantity: 1 } });
  assert.equal(result.summary.cumulativeReturnOnNotional,
    result.summary.finalEquityUsd / result.cycleSummary[0].investmentUsd);
});


const buildToleranceFixture = () => {
  const { instruments, config: base } = buildParityFixture();
  const entryTs = base.start.getTime() / 1000 + 8 * 3_600;
  const exitTs = instruments[0].expirationTs;
  const indexRows = [];
  const quoteSnapshots = [];
  for (let ts = entryTs; ts <= exitTs; ts += 3_600) {
    const hour = (ts - entryTs) / 3_600;
    const indexPrice = 100_000 + 400 * Math.sin(hour / 4);
    indexRows.push({ ts, indexPrice, high: indexPrice + 1_000, low: indexPrice - 1, close: indexPrice });
    if (ts === exitTs) continue;
    quoteSnapshots.push([ts, instruments.map(instrument => {
      const risk = blackScholesGreeks({
        spot: indexPrice, strike: instrument.strike,
        yearsToExpiry: (exitTs - ts) / (365 * DAY_SECONDS), impliedVol: 0.55,
        optionType: instrument.optionType,
      });
      return [instrument.instrumentId, 4_000 - hour * 10, 0.55, Math.round(risk.delta * PRECOMPUTED_DELTA_SCALE)];
    })]);
  }
  // Deliberately ambiguous, missing-range, and missing-risk hours.
  indexRows[1].high += 10_000;
  indexRows[1].low -= 10_000;
  delete indexRows[2].high;
  quoteSnapshots[3][1].pop();
  return { instruments, indexRows, quoteSnapshots,
    config: { ...base, hedgeMode: "tolerance", hedgeDeltaTolerance: 0.05 } };
};

test("tolerance summary, detail, execution ledger and attribution agree on hourly OHLC", () => {
  const fixture = buildToleranceFixture();
  const preparedData = prepareBacktestData(fixture);
  const result = runWeeklyStraddleBacktest({ preparedData, config: fixture.config });
  const cycle = result.cycleSummary[0];
  const detailPrepared = prepareCycleDetailData({ ...fixture, plan: cycle });
  const detail = buildCycleDetail({ plan: cycle, preparedData: detailPrepared, config: fixture.config });
  const trades = detail.flatMap(row => row.hedgeTrades);
  assert.ok(trades.some(trade => trade.intrabar));
  assert.ok(detail.some(row => row.hedgeTrades.length > 2));
  assert.equal(cycle.hedgeTradeCount, trades.length);
  assert.equal(cycle.missingHedgeRangeBars, 1);
  assert.equal(cycle.missingHedgeRiskBars, 1);
  assert.equal(cycle.sampledPathIntervalHours, 1);
  assert.equal(cycle.hedgeModel, "ohlc_sampled_band_v1");
  assert.ok(Math.abs(detail.at(-1).hedgePnlUsd - cycle.hedgePnlUsd) < 1e-9);
  assert.ok(Math.abs(detail.at(-1).totalPnlUsd - cycle.cyclePnlUsd) < 1e-9);
  const ledgerPnl = trades.reduce((sum, trade) => sum
    + (trade.side === "buy" ? 1 : -1) * trade.quantity * (cycle.exitIndexPrice - trade.price), 0);
  assert.ok(Math.abs(ledgerPnl - cycle.hedgePnlUsd) < 1e-8);
  const attributed = runWeeklyStraddleBacktest({ preparedData,
    config: { ...fixture.config, includeGreekAttribution: true } }).cycleSummary[0];
  assert.ok(Math.abs(attributed.hedgePnlUsd - cycle.hedgePnlUsd) < 1e-9);
  const prevailingKeys = ["netDelta", "theta", "gamma", "vega", "vanna", "volga", "residual"];
  const prevailingTotal = prevailingKeys.reduce(
    (sum, key) => sum + attributed.greekPnl[key], 0);
  assert.ok(Math.abs(prevailingTotal - cycle.cyclePnlUsd) < 1e-8);
  const entryIvKeys = ["thetaEntryIv", "gammaEntryIv", "netDeltaEntryIv", "ivMtm", "residualEntryIv"];
  const entryIvTotal = entryIvKeys.reduce(
    (sum, key) => sum + attributed.greekPnl[key], 0);
  assert.ok(Math.abs(entryIvTotal - cycle.cyclePnlUsd) < 1e-8);
});

test("tolerance runs ignore the time interval and a cached dataset respects the selected mode", () => {
  const fixture = buildToleranceFixture();
  const preparedData = prepareBacktestData(fixture);
  const run = config => runWeeklyStraddleBacktest({ preparedData, config });
  const first = run({ ...fixture.config, hedgeIntervalHours: 1 });
  const second = run({ ...fixture.config, hedgeIntervalHours: 24 });
  assert.equal(first.summary.cumulativeHedgePnlUsd, second.summary.cumulativeHedgePnlUsd);
  const timed = run({ ...fixture.config, hedgeMode: "time" });
  assert.notEqual(timed.summary.cumulativeHedgePnlUsd, second.summary.cumulativeHedgePnlUsd);
  assert.deepEqual(run(fixture.config), second);
});

test("normalization defaults to scheduled hedging and a positive 0.05 tolerance", () => {
  const defaults = normalizeBacktestConfig();
  assert.equal(defaults.hedgeMode, "time");
  assert.equal(defaults.hedgeDeltaTolerance, 0.05);
  assert.equal(normalizeBacktestConfig({ hedgeMode: "tolerance", hedgeDeltaTolerance: "0.025" }).hedgeDeltaTolerance, 0.025);
  for (const value of [0, -1, null, "", "invalid", Infinity]) {
    assert.equal(normalizeBacktestConfig({ hedgeDeltaTolerance: value }).hedgeDeltaTolerance, 0.05);
  }
  assert.equal(normalizeBacktestConfig({ hedgeMode: "unknown" }).hedgeMode, "time");
});


test("tolerance primary uses OHLC trigger fills and reports missing ranges", () => {
  const fixture = buildToleranceFixture();
  const observed = runWeeklyStraddleBacktest(fixture);
  const openingOnly = runWeeklyStraddleBacktest({ ...fixture,
    indexRows: fixture.indexRows.map(({ ts, indexPrice }) => ({ ts, indexPrice })),
  });
  assert.notEqual(openingOnly.summary.cumulativeHedgePnlUsd, observed.summary.cumulativeHedgePnlUsd);
  assert.ok(openingOnly.cycleSummary[0].missingHedgeRangeBars > 0);
  assert.equal(openingOnly.cycleSummary[0].intrabarGammaPnlUsd, 0);

});

test("threshold summary and detail agree for hour-sharded history with nonzero fees", () => {
  const data = buildToleranceFixture();
  // Prepared history shards group observations by UTC hour across days.
  const indexRows = data.indexRows.slice().sort((a, b) => a.ts % DAY_SECONDS - b.ts % DAY_SECONDS);
  const config = { ...data.config, hedgeMode: "threshold", hedgeCostBps: 3,
    hedgeDeltaThreshold: 0.02, hedgeThresholdPeriodHours: 1 };
  const cycle = runWeeklyStraddleBacktest({ ...data, indexRows, config }).cycleSummary[0];
  const detail = buildCycleDetail({ plan: cycle, config,
    preparedData: prepareCycleDetailData({ ...data, indexRows, config, plan: cycle }) });
  assert.ok(detail.some(row => row.hedgeTrades.some(trade => trade.reason === "threshold")));
  assert.equal(cycle.hedgeDataGapCount, 0);
  assert.ok(cycle.hedgeCostUsd > 0);
  assert.ok(Math.abs(cycle.hedgePnlUsd - detail.at(-1).hedgePnlUsd) < 1e-8);
  assert.ok(Math.abs(cycle.hedgeCostUsd - detail.reduce((sum, r) => sum + r.hedgeCostUsd, 0)) < 1e-8);
});
