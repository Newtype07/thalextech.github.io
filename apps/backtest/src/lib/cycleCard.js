export function cycleCardTitle(cycle, underlying = "BTC") {
  const instruments = [...new Set((cycle.legs || [])
    .map(leg => leg.instrumentName?.replace(/-[CP]$/, ""))
    .filter(Boolean))];
  let instrument = instruments.join(" / ") || underlying;
  const prefix = instruments[0]?.split("-").slice(0, -1).join("-");
  if (prefix && instruments.every(name => name.startsWith(`${prefix}-`))) {
    instrument = `${prefix}-${instruments.map(name => name.slice(prefix.length + 1)).join("/")}`;
  }
  return `${instrument} ${(cycle.structure || "options").replaceAll("_", " ")}`;
}

// Only shade between a continuous pair of roots. A butterfly can have four
// roots; joining its outermost roots would imply a region the model did not find.
export function pairedContourBands(contours) {
  const segments = [];
  let active = [];
  const flush = () => { if (active.length > 1) segments.push(active); active = []; };
  for (const row of contours.filter(row => row.scenario === "base").slice().sort((a, b) => a.t - b.t)) {
    if (row.roots.length !== 2 || !Number.isFinite(row.t) || !row.roots.every(Number.isFinite)) {
      flush();
      continue;
    }
    active.push({ t: row.t, lower: Math.min(...row.roots), upper: Math.max(...row.roots) });
  }
  flush();
  return segments;
}
