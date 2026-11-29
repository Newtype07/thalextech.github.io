// Compare a replay given only candles with the trades on the generating tape.
// Optionally pass a previous hedgeLifecycle.js module to benchmark it as well.
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { createHedgeReplay } from "../src/lib/hedgeLifecycle.js";

const runs = 1024;
const hours = 8;
const gamma = -0.0002;
const initialSpot = 100_000;
const config = { hedgeMode: "tolerance", hedgeEnabled: true, hedgeIntervalHours: 1,
  hedgeDeltaTolerance: 0.05, hedgeMonitorSeconds: 60, hedgeCostBps: 1 };
const factories = { sampled: createHedgeReplay };
if (process.argv[2]) factories.previous = (await import(pathToFileURL(resolve(process.argv[2])))).createHedgeReplay;

let seed = 417361;
function uniform() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return (seed + 0.5) / 4294967296;
}

function ledger() {
  return { quantity: 0, cash: 0, fees: 0, turnover: 0, trades: 0 };
}
function fill(book, price, quantity) {
  if (Math.abs(quantity) <= 1e-10) return;
  const fee = price * Math.abs(quantity) * config.hedgeCostBps / 10_000;
  book.cash -= quantity * (price - initialSpot) + fee;
  book.quantity += quantity;
  book.fees += fee;
  book.turnover += Math.abs(quantity);
  book.trades++;
}
function cycle(entryTs) {
  const exitTs = entryTs + hours * 3600;
  const plan = { entryTs, exitTs, entryTime: new Date(entryTs * 1000), exitTime: new Date(exitTs * 1000),
    underlyingQuantity: 0, optionQuantityBtc: 1 };
  const engines = Object.entries(factories).map(([name, factory]) =>
    ({ name, step: factory({ plan, config }), book: ledger(), byHour: [] }));
  const reference = ledger();
  const closingPositions = [];
  let spot = initialSpot;
  for (let h = 0; h <= hours; h++) {
    const ts = entryTs + h * 3600;
    const open = spot;
    const delta = gamma * (open - initialSpot);
    let high = open, low = open;
    if (h === hours) fill(reference, spot, -reference.quantity);
    else {
      for (let t = 0; t < 3600; t++) {
        const net = gamma * (spot - initialSpot) + reference.quantity;
        if (t % config.hedgeMonitorSeconds === 0 && Math.abs(net) >= config.hedgeDeltaTolerance)
          fill(reference, spot, -net);
        spot += 10 * Math.sqrt(-2 * Math.log(uniform())) * Math.cos(2 * Math.PI * uniform());
        high = Math.max(high, spot);
        low = Math.min(low, spot);
      }
      closingPositions.push(reference.quantity);
    }
    for (const engine of engines) {
      const step = engine.step({ ts, indexPrice: open, high, low, close: spot }, { delta, gamma });
      for (const trade of step.hedgeTrades) {
        const quantity = trade.quantity * (trade.side === "buy" ? 1 : -1);
        fill(engine.book, trade.price, quantity);
        const hour = Math.floor((trade.ts - entryTs) / 3600);
        engine.byHour[hour] = (engine.byHour[hour] ?? 0) + quantity;
      }
    }
  }
  const result = { reference: { ...reference, pnlAbsError: 0, closingQuantityAbsError: 0 } };
  for (const { name, book, byHour } of engines) {
    let quantity = 0, closingQuantityAbsError = 0;
    closingPositions.forEach((actual, h) => {
      quantity += byHour[h] ?? 0;
      closingQuantityAbsError += Math.abs(quantity - actual) / hours;
    });
    result[name] = { ...book, pnlAbsError: Math.abs(book.cash - reference.cash), closingQuantityAbsError };
  }
  return result;
}

const means = {};
for (let i = 0; i < runs; i++) {
  for (const [name, metrics] of Object.entries(cycle(i * hours * 3600))) {
    means[name] ??= {};
    for (const [key, value] of Object.entries(metrics)) {
      if (key !== "quantity") means[name][key] = (means[name][key] ?? 0) + value / runs;
    }
  }
}
console.table(means);
