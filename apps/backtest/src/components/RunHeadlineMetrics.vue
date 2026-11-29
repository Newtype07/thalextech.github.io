<script setup>
import { computed } from 'vue';
import { formatPnlUsd } from '../lib/formatPnlUsd.js';
const props = defineProps({ summary: Object, drawdown: Number });
const emit = defineEmits(['highlight-drawdown', 'explore']);
const usd = formatPnlUsd;
const drawdownReturn = computed(() => {
  const notional = props.summary?.initialInvestmentUsd;
  return Number.isFinite(props.drawdown) && Number.isFinite(notional) && notional > 0
    ? props.drawdown / notional
    : null;
});
const percent = (value, digits) => new Intl.NumberFormat('en-US', {
  style: 'percent', minimumFractionDigits: digits, maximumFractionDigits: digits,
}).format(value).replace('-', '−');
const metrics = computed(() => [
  { label: 'Annual return', question: 'Where does it come from?', analysis: 'attribution', value: Number.isFinite(props.summary?.annualizedMeanReturn) ? `${Math.round(props.summary.annualizedMeanReturn * 100)}%` : '—', detail: `${Number.isFinite(props.summary?.annualizedMeanReturn) ? (props.summary.annualizedMeanReturn * 100).toFixed(2) + '% · ' : ''}Arithmetic mean return on entry notional, annualized. Not compounded CAGR.` },
  { label: 'Sharpe', question: 'How lucky?', analysis: 'luck', value: Number.isFinite(props.summary?.sharpeRatio) ? props.summary.sharpeRatio.toFixed(1) : '—', detail: `${Number.isFinite(props.summary?.sharpeRatio) ? props.summary.sharpeRatio.toFixed(2) + ' · ' : ''}Annualized mean return divided by annualized return volatility, with a zero risk-free rate.` },
  { label: 'Max drawdown', question: 'How bad could it get?', analysis: 'drawdown', value: drawdownReturn.value !== null ? percent(drawdownReturn.value, 1) : '—', detail: `${drawdownReturn.value !== null ? percent(drawdownReturn.value, 2) + ' (' + usd(props.drawdown) + ') · ' : ''}Largest peak-to-trough cumulative PnL loss as a percentage of notional, measured at cycle ends from an initial PnL of zero. Fixed-unit strategies use initial investment value as notional. Excludes intra-cycle losses. The grey curve segment marks this interval.` },
]);
</script>
<template>
  <div class="headlineMetrics" aria-label="Backtest performance">
    <div v-for="(metric, index) in metrics" :key="metric.label" class="headlineMetric"
      @mouseenter="index === 2 && emit('highlight-drawdown', true)" @mouseleave="emit('highlight-drawdown', false)"
      @focusin="index === 2 && emit('highlight-drawdown', true)" @focusout="emit('highlight-drawdown', false)">
      <div class="headlineReading" tabindex="0" :aria-describedby="`headline-help-${index}`">
        <div class="headlineValue">{{ metric.value }}</div>
        <div class="headlineLabel">{{ metric.label }}</div>
      </div>
      <button type="button" class="headlineQuestion" :disabled="!summary"
        @click="emit('explore', metric.analysis)">
        {{ metric.question }}
      </button>
      <div :id="`headline-help-${index}`" class="headlineHelp" role="tooltip">{{ metric.detail }}</div>
    </div>
  </div>
</template>
<style scoped>
.headlineMetrics { display: flex; flex: none; justify-content: center; gap: clamp(48px, 6vw, 100px); padding: 62px 0 22px; }
.headlineMetric { position: relative; text-align: center; cursor: default; padding: 20px 24px; margin: -20px -24px; }
.headlineReading { outline-offset: 8px; }
.headlineValue { font-size: 28px; font-weight: 400; letter-spacing: -1px; line-height: 1.2; font-variant-numeric: tabular-nums; }
.headlineLabel { font-size: 11px; color: #898e97; margin-top: 8px; }
.headlineQuestion { display: block; margin: 6px auto 0; padding: 4px 0; border: 0; background: transparent; color: #898e97; font: inherit; font-size: 11px; line-height: 1.4; white-space: nowrap; cursor: pointer; opacity: 0; pointer-events: none; transition: opacity 180ms ease, color 120ms ease; }
.headlineMetric:hover .headlineQuestion, .headlineMetric:focus-within .headlineQuestion { opacity: 1; pointer-events: auto; }
.headlineQuestion:hover:not(:disabled), .headlineQuestion:focus-visible { color: #f1f2f5; }
.headlineQuestion:focus-visible { outline: 1px solid #898e97; outline-offset: 4px; }
.headlineQuestion:disabled { cursor: default; }
.headlineHelp { visibility: hidden; opacity: 0; position: absolute; top: calc(100% + 12px); left: 50%; transform: translateX(-50%); width: 260px; padding: 12px 14px; border: 1px solid #282b30; border-radius: 8px; background: #121417; color: #c3c6cc; font-size: 12px; line-height: 1.5; text-align: left; z-index: 20; pointer-events: none; transition: opacity 120ms; }
.headlineReading:hover ~ .headlineHelp { visibility: visible; opacity: 1; transition-delay: 650ms; }
.headlineReading:focus-visible ~ .headlineHelp { visibility: visible; opacity: 1; }
@media(max-width: 600px) {
  .headlineMetrics { gap: 0; justify-content: space-between; padding: 28px 0 20px; }
  .headlineValue { font-size: 24px; }
  .headlineLabel { font-size: 11px; }
  .headlineMetric { padding-inline: 6px; margin-inline: -6px; }
  .headlineQuestion { font-size: 10px; white-space: normal; max-width: 112px; min-height: 36px; }
  .headlineHelp { width: 220px; }
  .headlineMetric:first-child .headlineHelp { left: 0; transform: none; }
  .headlineMetric:last-child .headlineHelp { left: auto; right: 0; transform: none; }
}
@media(hover: none), (pointer: coarse) { .headlineQuestion { opacity: 1; pointer-events: auto; } }
@media(prefers-reduced-motion: reduce) { .headlineHelp, .headlineQuestion { transition: none; } }
</style>
