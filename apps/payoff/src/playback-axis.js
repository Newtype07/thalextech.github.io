import { scaleLinear, tickFormat, tickStep } from "d3";

const TICK_COUNT = 4;
const RESPONSE_MS = 150;
export const PLAYBACK_SETTLE_MS = 4 * RESPONSE_MS;

export function createPlaybackAxis(render) {
  let domain;
  let tickSpacing;
  let previousTime;
  let previousKey;
  let frame = null;

  function cancel() {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
  }

  function redraw(playing) {
    if (!playing) {
      cancel();
      render();
    } else if (frame === null) {
      frame = requestAnimationFrame(() => {
        frame = null;
        render();
      });
    }
  }

  function scale(target, range, { playing, key }) {
    const now = performance.now();
    const y = scaleLinear(target, range).nice();
    const fitted = y.domain();
    if (!playing || !domain || key !== previousKey) {
      domain = fitted;
      tickSpacing = tickStep(...domain, TICK_COUNT);
    } else {
      const weight = 1 - Math.exp(-(now - previousTime) / RESPONSE_MS);
      const tolerance = (fitted[1] - fitted[0]) * 0.001;
      domain = domain.map((value, i) => Math.abs(value - fitted[i]) <= tolerance
        ? fitted[i]
        : value + (fitted[i] - value) * weight);
      const intervals = (domain[1] - domain[0]) / tickSpacing;
      if (intervals < 2.4 || intervals > 8) tickSpacing = tickStep(...domain, TICK_COUNT);
      if (domain.some((value, i) => value !== fitted[i])) redraw(true);
    }
    previousTime = now;
    previousKey = key;

    y.domain(domain);
    const first = Math.ceil(domain[0] / tickSpacing - 1e-10);
    const last = Math.floor(domain[1] / tickSpacing + 1e-10);
    const ticks = Array.from({ length: Math.max(0, last - first + 1) }, (_, index) =>
      (first + index) * tickSpacing);
    const format = tickFormat(...domain, (domain[1] - domain[0]) / tickSpacing);
    return { y, ticks, format };
  }

  return { redraw, scale, cancel };
}
