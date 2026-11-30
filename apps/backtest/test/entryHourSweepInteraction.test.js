import fs from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as d3 from 'd3';
import { createSweepColors, DEFAULT_SWEEP_COLOR } from '../src/lib/sweepColors.js';
import {buildEntryHourSweep} from '../src/lib/entryHourSweep.js';
import { appendSweepReadout, sweepPerformance } from '../src/lib/sweepReadout.js';
class Element {
 constructor(tag,doc){this.tagName=tag;this.ownerDocument=doc;this.namespaceURI='http://www.w3.org/2000/svg';this.children=[];this.style={setProperty(){}};this.attributes={};this.listeners={};this.textContent='';}
 appendChild(node){this.children.push(node);node.parentNode=this;return node;}
 setAttribute(k,v){this.attributes[k]=String(v)}
 getAttribute(k){return this.attributes[k]}
 removeAttribute(k){delete this.attributes[k]}
 addEventListener(k,v){this.listeners[k]=v}
 removeEventListener(k){delete this.listeners[k]}
 replaceChildren(){this.children=[]}
 contains(node){return this===node||this.children.some(child=>child.contains(node))}
 querySelector(s){return this.children.flatMap(child=>[child, ...child.all()]).find(child=>s==='svg'?child.tagName==='svg':child.getAttribute('data-hour')===s.match(/"(\d+)"/)?.[1])}
 all(){return this.children.flatMap(child=>[child,...child.all()])}
}
// Exercise the component's actual D3 drawing and event handlers with a tiny
// SVG DOM double. No browser or rendering engine is involved.
const source = fs.readFileSync(new URL('../src/components/EntryHourSweepChart.vue', import.meta.url), 'utf8')
  .split('<script setup>')[1].split('</script>')[0].replace(/^import .*;\n/gm, '');
const setup = new Function('d3', 'ref', 'computed', 'defineProps', 'defineEmits', 'defineExpose', 'onMounted', 'watch', 'buildEntryHourSweep', 'appendSweepReadout', 'sweepPerformance', 'exportTitledChart', 'createSweepColors', 'DEFAULT_SWEEP_COLOR', 'useSweepTypography',
  source + '\nreturn { draw, chartRef };');
const row = hour => ({ key: `hour-${hour}`, config: { entryHourUtc: hour }, pnl: hour === 8 ? 200 : 100, sharpe: 1, weeklyReturns: [{ pnl: 100 }] });
function mount(rows) {
  const doc = { createElementNS(_, tag) { return new Element(tag, doc); } };
  const host = new Element('div', doc);
  const props = { rows };
  const events = [];
  const chart = setup(d3, value => ({ value }), calculate => ({ get value() { return calculate(); } }), () => props, () => (name, result) => events.push([name, result?.key]), () => {}, () => {}, () => {}, buildEntryHourSweep, appendSweepReadout, sweepPerformance, () => {}, createSweepColors, DEFAULT_SWEEP_COLOR, () => () => {});
  chart.chartRef.value = host;
  chart.draw();
  return { host, props, chart, events };
}
const shows = (host, label) => host.all().some(node => node.tagName === 'text' && node.textContent === label);
const send = (node, type) => node.listeners[type]?.call(node, { type });

test('streamed results update the default immediately despite stationary-pointer entry events', () => {
  const { host, props, chart } = mount([row(0)]);
  send(host.querySelector('[data-hour="0"]'), 'pointerenter');
  props.rows = [row(0), row(8)];
  chart.draw();
  assert.ok(shows(host, '08:00'));
  assert.ok(shows(host, 'Total $200'));
  assert.ok(shows(host, 'Sharpe 1.00'));
});

test('deliberate pointer movement inspects an hour, then leaving restores the latest winner', () => {
  const { host, props, chart, events } = mount([row(0)]);
  send(host.querySelector('[data-hour="0"]'), 'pointermove');
  props.rows = [row(0), row(8)];
  chart.draw();
  assert.ok(shows(host, '00:00'));
  send(host.querySelector('svg'), 'pointerleave');
  assert.ok(shows(host, '08:00'));
  assert.deepEqual(events.slice(-2), [['inspect', 'hour-0'], ['inspect', 'hour-8']]);
});

test('keyboard focus can still inspect a different hour', () => {
  const { host } = mount([row(0), row(8)]);
  assert.ok(shows(host, '08:00'));
  send(host.querySelector('[data-hour="0"]'), 'focus');
  assert.ok(shows(host, '00:00'));
});
