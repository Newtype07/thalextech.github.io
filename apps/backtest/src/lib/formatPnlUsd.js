const whole = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const compactNumber = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
export function formatPnlUsd(value, { compact = false, signed = false } = {}) {
  if (!Number.isFinite(value)) return "—";
  if (Math.abs(value) < .5) return "$0";
  const sign = value < 0 ? "−" : signed ? "+" : "";
  const amount = compact && Math.abs(value) >= 1000
    ? compactNumber.format(Math.abs(value)).toLowerCase() : whole.format(Math.abs(value));
  return `${sign}$${amount}`;
}
