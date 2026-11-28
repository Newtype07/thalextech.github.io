import { blackScholesPrice } from "./optionPricing.js";
import { blackScholesDelta, normalizeVol, OPTION_PRICING_DAYS_PER_YEAR } from "./optionRisk.js";

const price = (leg, spot, ts, sigma) => blackScholesPrice(leg, spot, ts, sigma > 3 ? sigma * 100 : sigma);

// Calibrate to the actual accounting mark, rather than assume the provider's
// rounded IV exactly reproduces it under our pricing convention.
export function markState(leg, spot, ts, mark, quotedVol) {
  const fallback = Number.isFinite(quotedVol) ? normalizeVol(quotedVol) : 0;
  const intrinsic = leg.optionType === "C" ? Math.max(spot - leg.strike, 0) : Math.max(leg.strike - spot, 0);
  const tolerance = Math.max(1, spot) * 1e-12;
  if (ts >= leg.expirationTs) return { sigma: fallback, modelMark: intrinsic };
  if (Math.abs(price(leg, spot, ts, fallback) - mark) <= tolerance) return { sigma: fallback, modelMark: mark };
  const ceiling = leg.optionType === "C" ? spot : leg.strike;
  if (mark < intrinsic - tolerance || mark >= ceiling || !Number.isFinite(mark)) {
    return { sigma: fallback, modelMark: price(leg, spot, ts, fallback) };
  }
  if (mark <= intrinsic + tolerance) return { sigma: 0, modelMark: intrinsic };
  let low = 0, high = 16;
  if (price(leg, spot, ts, high) < mark) return { sigma: fallback, modelMark: price(leg, spot, ts, fallback) };
  for (let i = 0; i < 64; i++) {
    const mid = (low + high) / 2;
    if (price(leg, spot, ts, mid) < mark) low = mid; else high = mid;
  }
  const sigma = (low + high) / 2;
  return { sigma, modelMark: price(leg, spot, ts, sigma) };
}

// Exact waterfall: time, then IV, then spot. The linear spot term uses the
// opening option delta, matching the delta used to set the scheduled hedge.
export function exactOptionAttribution({ leg, previous, current }) {
  const before = markState(leg, previous.spot, previous.ts, previous.mark, previous.impliedVol);
  const after = markState(leg, current.spot, current.ts, current.mark, current.impliedVol);
  const timeMark = price(leg, previous.spot, current.ts, before.sigma);
  const volMark = price(leg, previous.spot, current.ts, after.sigma);
  const delta = leg.quantity * previous.delta * (current.spot - previous.spot);
  const theta = leg.quantity * (timeMark - before.modelMark);
  const vega = leg.quantity * (volMark - timeMark);
  const gamma = leg.quantity * (after.modelMark - volMark) - delta;
  const adjustment = leg.quantity * (current.mark - previous.mark) - theta - vega - gamma - delta;
  return { theta, vega, gamma, delta, adjustment };
}

// Entry-IV waterfall: holds σ fixed at its entry value for the whole cycle
// (sticky strike). Time → spot only; the gap between the quoted mark and the
// σ_entry model price is booked separately as IV mark-to-market and vanishes
// at expiry for every completed cycle. Hedge drift (added by the caller) uses
// the σ_entry linear delta here, so the vol-mismatch between the hedge sized
// off the quoted delta and the σ_entry delta lands in drift by design.
export function entryIvOptionAttribution({ leg, sigma, previous, current }) {
  const modelPrev = price(leg, previous.spot, previous.ts, sigma);
  const modelCurr = price(leg, current.spot, current.ts, sigma);
  const timeMark = price(leg, previous.spot, current.ts, sigma);
  const yearsToExpiry = (leg.expirationTs - previous.ts) / (OPTION_PRICING_DAYS_PER_YEAR * 86400);
  const entryDelta = blackScholesDelta({
    spot: previous.spot,
    strike: leg.strike,
    yearsToExpiry,
    impliedVol: sigma,
    optionType: leg.optionType,
  });
  const delta = Number.isFinite(entryDelta)
    ? leg.quantity * entryDelta * (current.spot - previous.spot)
    : 0;
  const theta = leg.quantity * (timeMark - modelPrev);
  const gamma = leg.quantity * (modelCurr - timeMark) - delta;
  const markChange = leg.quantity * (current.mark - previous.mark);
  const modelChange = leg.quantity * (modelCurr - modelPrev);
  const ivMtm = markChange - modelChange;
  return { theta, gamma, delta, ivMtm };
}
