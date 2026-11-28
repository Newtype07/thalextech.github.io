// Shared boundaries keep the visible bars, clipping, and hover targets adjacent.
export function pnlBarSlots(rows, project, left, right) {
  // A cycle's bar is centered on its holding period, not on its closing PnL
  // timestamp. Exit-centered bins add half a cycle to the first bar and remove
  // half a cycle from the last bar at the plot edges.
  const centers = rows.map(row => {
    const start = new Date(row.entryTime).getTime();
    const end = new Date(row.exitTime || row.entryTime).getTime();
    return project(new Date((start + end) / 2));
  });
  return centers.map((center, index) => ({
    left: index === 0 ? left : (centers[index - 1] + center) / 2,
    right: index === centers.length - 1 ? right : (center + centers[index + 1]) / 2,
  }));
}
