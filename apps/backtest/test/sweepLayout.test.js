import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Vue from 'vue';
import { compile, parse } from '@vue/compiler-dom';
import { renderToString } from '@vue/server-renderer';
import { formatBacktestPeriod } from '../src/lib/backtestPeriod.js';

const app = readFileSync(new URL('../src/App.vue', import.meta.url), 'utf8');
const start = app.indexOf('<div v-else-if="mode === \'sweep\'" class="sweepPanel">');
const end = app.indexOf('\n\n        <div v-if="mode === \'single\'" class="chartContext">', start);
const template = app.slice(start, end).replace('v-else-if="mode === \'sweep\'" ', '');
const render = new Function('Vue', compile(template, { mode: 'function', prefixIdentifiers: true }).code)(Vue);
const elements = node => node.children.filter(child => child.type === 1);
const shell = {
 setup: () => ({ formatBacktestPeriod }),
 props: ['sweepRunning', 'sweepProgress', 'sweepResults', 'sweepTiming', 'sweepChartComponent', 'sweepColorBy', 'sweepDimension', 'sweepConfigs', 'state', 'applySweepResult'],
 components: {
  TestChart: { render: () => Vue.h('div', 'Chart') },
  SweepColorControls: { render: () => Vue.h('footer', 'Color choices') },
 },
 render,
};
const initial = {
 sweepRunning: true, sweepProgress: 'Preparing sweep…', sweepResults: [], sweepTiming: null,
 sweepChartComponent: 'TestChart', sweepColorBy: 'sharpe', sweepDimension: 'entry_hour', sweepConfigs: [], state: {error:''}, applySweepResult() {},
};

test('loading, streamed results, completion, and errors keep the same chart/footer/status rows', async () => {
 const states = [
  initial,
  {...initial, sweepResults: [{key:'first'}]},
  {...initial, sweepRunning:false, sweepResults:[{key:'first'}, {key:'last'}], sweepTiming:{
    cells:24, totalMs:130, runMs:80, reusedPreparedData:true,
    period:{start:new Date('2025-01-01'),end:new Date('2025-06-30')},
  }},
  {...initial, sweepRunning:false, state:{error:'Sweep failed'}},
 ];
 for (const props of states) {
  const html = await renderToString(Vue.createSSRApp(shell, props));
  const root = elements(parse(html))[0];
  const rows = elements(root).map(node => node.props.find(prop => prop.name === 'class')?.value?.content);
  assert.deepEqual(rows, ['sweepStage', 'sweepFooter', 'sweepPerformance']);
 }
});
