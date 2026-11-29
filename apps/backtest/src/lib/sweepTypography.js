import { onBeforeUnmount, onMounted } from 'vue';

export function fitSweepTypography(svg) {
  const svgScale = svg.getCTM()?.a;
  if (!(svgScale > 0)) return;

  // Use the shared layout dimensions so each chart's viewBox can fit its own geometry.
  const width = svg.closest('.sweepChartLayout')?.clientWidth ?? svg.clientWidth;
  const heightLimit = parseFloat(getComputedStyle(svg).maxHeight) || Infinity;
  const displayScale = Math.min(1, width / 760, heightLimit / 700);
  const ratio = displayScale / svgScale;
  const center = svg.querySelector('.sweepReadout');
  if (center) {
    const { e: x, f: y } = center.transform.baseVal.getItem(0).matrix;
    center.setAttribute('transform', `translate(${x},${y}) scale(${ratio})`);
  }
  const rowSize = Math.min(11.2, width * 16 / 852) / svgScale;
  svg.querySelectorAll('[data-sweep-row-label]').forEach(label => label.setAttribute('font-size', rowSize));
  svg.setAttribute('stroke-width', ratio);
}

export function useSweepTypography(chartRef, fit = fitSweepTypography) {
  let observer;
  function fitChart() {
    if (!observer) return;
    const svg = chartRef.value?.querySelector('svg');
    if (svg) fit(svg);
  }
  onMounted(() => {
    observer = new ResizeObserver(fitChart);
    observer.observe(chartRef.value);
    // The common height limit can change even when a compact chart keeps its dimensions.
    window.addEventListener('resize', fitChart);
  });
  onBeforeUnmount(() => {
    observer?.disconnect();
    window.removeEventListener('resize', fitChart);
  });
  return fitChart;
}
