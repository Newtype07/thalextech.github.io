import { withSweepMetrics } from './sweepColors.js';

// Attach lazy color metrics, and coalesce worker bursts before Vue
// redraws the full sweep. Flush on completion so the last cells are never lost.
export function createSweepResultBuffer(size, publish) {
  const rows = new Array(size);
  let frame = null, version = 0, publishedVersion = 0;
  function flush() {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    if (publishedVersion === version) return;
    publishedVersion = version;
    publish(rows.filter(Boolean));
  }
  return {
    push(index, row) {
      rows[index] = withSweepMetrics(row);
      version++;
      if (publishedVersion === 0) flush();
      else if (frame === null) frame = requestAnimationFrame(flush);
    },
    flush,
  };
}
