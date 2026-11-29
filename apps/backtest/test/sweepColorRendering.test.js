import fs from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as d3 from 'd3';
import { formatPnlUsd } from '../src/lib/formatPnlUsd.js';
class Element {
 constructor(tag,doc){this.tagName=tag;this.ownerDocument=doc;this.namespaceURI='http://www.w3.org/2000/svg';this.children=[];this.style={setProperty(){}};this.attributes={};this.listeners={};this.textContent='';}
 appendChild(node){this.children.push(node);node.parentNode=this;return node;}
 insertBefore(node,next){const i=this.children.indexOf(next);if(i<0)return this.appendChild(node);this.children.splice(i,0,node);node.parentNode=this;return node;}
 setAttribute(k,v){this.attributes[k]=String(v)}
 getAttribute(k){return this.attributes[k]}
 removeAttribute(k){delete this.attributes[k]}
 addEventListener(k,v){this.listeners[k]=v}
 removeEventListener(k){delete this.listeners[k]}
 replaceChildren(){this.children=[]}
 querySelectorAll(){return []}
 compareDocumentPosition(){return 0}
 contains(node){return this===node||this.children.some(child=>child.contains(node))}
}
const doc = { createElementNS(_,tag) { return new Element(tag,doc) } };

const root = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const modules=['entryHourSweep','weekdayHourSweep','strikeDeltaSweep','hedgeSweep','sweepColors','maturityRollSweep','backtestMaturities','maturityRollChart','hedgeFrequencyChart'];
const bindings={d3,formatPnlUsd,ref:v=>({value:v}),computed:fn=>({get value(){return fn();}}),onMounted:()=>{},onBeforeUnmount:()=>{},watch:()=>{},defineEmits:()=>()=>{},defineExpose:()=>{},exportTitledChart:()=>{}};
for(const name of modules) Object.assign(bindings,await import(`${root}/src/lib/${name}.js`));
const configCells=bindings.maturityRollSweepConfigs(bindings.MATURITY_OPTIONS.slice(0,4));
const pnl=(i)=>Array.from({length:20},(_,j)=>({pnl:Math.sin(j)*100*(i+1)+i*10-30}));
const row=(key,i,config,extra={})=>({key,label:key,config,sharpe:i/4-1,cycles:20,annualizedCyclesPerYear:52,weeklyReturns:pnl(i),...extra});
const fixtures={
EntryHourSweepChart:Array.from({length:24},(_,i)=>row(String(i),i,{entryHourUtc:i})),
WeekdayHourSweepChart:bindings.SWEEP_WEEKDAYS.flatMap(day=>Array.from({length:24},(_,i)=>row(`${day.value}-${i}`,i,{entryWeekday:day.value,entryHourUtc:i}))),
StrikeDeltaSweepChart:[.1,.2,.3,.4,.5].map((delta,i)=>row(String(delta),i,{targetDelta:delta})),
HedgeSweepChart:[.01,.05,.1,.2,.3,.5].map((t,i)=>row(String(t),i,{hedgeMode:'tolerance',hedgeDeltaTolerance:t})),
HedgeFrequencyChart:[1,2,3,4,6,8,12,24].map((h,i)=>row(`${h}h`,i,{hedgeMode:'time',hedgeIntervalHours:h})),
MaturityRollSweepChart:configCells.map((cell,i)=>row(cell.key,i,{...cell.overrides},{...cell})),
};
for(const [name,rows] of Object.entries(fixtures)) for(const metric of bindings.SWEEP_COLOR_OPTIONS) test(`${name}: color by ${metric.label}`, () => {
 const props={rows:rows.map(bindings.withSweepMetrics),colorBy:metric.value,cells:configCells};
 const src=fs.readFileSync(`${root}/src/components/${name}.vue`,'utf8').split('<script setup>')[1].split('</script>')[0].replace(/^import .*;\n/gm,'');
 const env={...bindings,defineProps:()=>props};
 const setup=new Function(...Object.keys(env),src+'\nreturn {draw,chartRef};');
 const chart=setup(...Object.values(env));
 const target=new Element('div',doc); target.getBoundingClientRect=()=>({width:1200,height:520});
 chart.chartRef.value=target;chart.draw();
 assert.ok(target.children.length, 'chart renders an SVG');
 const nodes = node => [node, ...node.children.flatMap(nodes)];
 const expected = bindings.createSweepColors(props.rows, metric.value).color(props.rows.at(-1));
 assert.ok(nodes(target).some(node => node.attributes.fill === expected || node.attributes.stroke === expected), 'actual data marks use the shared scale, not a fixed metric');
});

test('hedge frequency rings show scheduled checks and rank thickness by signed mean P&L', () => {
 const hourly = row('1h', 0, { hedgeIntervalHours: 1 }, { weeklyReturns: [{ pnl: 25 }] });
 const daily = row('24h', 1, { hedgeIntervalHours: 24 }, { weeklyReturns: [{ pnl: -50 }] });
 const host = new Element('div', doc);
 let applied;
 bindings.drawHedgeFrequencyChart(host, [daily, hourly], result => { applied = result; });
 const plot = host.children[0].children.find(node => node.tagName === 'g');
 const [inner, outer] = plot.children.filter(node => node.attributes.role === 'button');
 const marks = ring => ring.children.filter(node => node.tagName === 'circle');
 assert.equal(marks(inner).length, 24);
 assert.equal(marks(outer).length, 1);
 assert.ok(Number(inner.children[0].attributes['stroke-width']) > Number(outer.children[0].attributes['stroke-width']));
 assert.match(outer.attributes['aria-label'], /mean −\$50 per cycle/);
 outer.listeners.click.call(outer, {});
 assert.equal(applied.config.hedgeIntervalHours, 24);
});

test('weekday × hour starts at best Sharpe, inspects on movement, and returns to the best', () => {
 const props = { colorBy: 'volatility', rows: [
  row('first', 0, {entryWeekday:1,entryHourUtc:0}, {sharpe:1}),
  row('best', 1, {entryWeekday:3,entryHourUtc:14}, {sharpe:4}),
  row('fixed', 2, {entryWeekday:5,entryHourUtc:8}, {sharpe:2}),
 ] };
 const src = fs.readFileSync(`${root}/src/components/WeekdayHourSweepChart.vue`, 'utf8').split('<script setup>')[1].split('</script>')[0].replace(/^import .*;\n/gm, '');
 const env = {...bindings, defineProps: () => props};
 const chart = new Function(...Object.keys(env), src + '\nreturn {draw,chartRef};')(...Object.values(env));
 const target = new Element('div', doc);
 chart.chartRef.value = target;
 const nodes = node => [node, ...node.children.flatMap(nodes)];
 const labels = () => nodes(target).map(node => node.textContent);
 chart.draw();
 assert.ok(labels().includes('Wed 14:00'));
 assert.ok(labels().includes('Best Sharpe 4.00'));
 // Streaming results update the overview rather than pinning the first result.
 props.rows[0].sharpe = 5;
 chart.draw();
 assert.ok(labels().includes('Best Sharpe 5.00'));
 const svg = target.children[0];
 const cell = nodes(target).find(node => node.attributes['data-cell'] === '5-8');
 assert.equal(cell.listeners.pointerenter, undefined);
 cell.listeners.pointermove.call(cell, {});
 assert.ok(labels().includes('Fri 08:00'));
 assert.ok(!labels().some(label => label.startsWith('Best Sharpe')));
 svg.listeners.pointerleave.call(svg, {});
 assert.ok(labels().includes('Mon 00:00'));
 assert.ok(labels().includes('Best Sharpe 5.00'));
 cell.listeners.focus.call(cell, {});
 assert.ok(labels().includes('Fri 08:00'));
 svg.listeners.focusout.call(svg, {relatedTarget:null});
 assert.ok(labels().includes('Best Sharpe 5.00'));
 props.rows = [];
 chart.draw();
 assert.ok(labels().includes('Awaiting results'));
 assert.ok(!labels().includes('Mon 00:00'));
});

for (const name of ['EntryHourSweepChart', 'WeekdayHourSweepChart', 'MaturityRollSweepChart']) {
 test(`${name}: soft tile emphasis appears only during inspection`, () => {
  const props = { rows: fixtures[name].map(bindings.withSweepMetrics), colorBy: 'sharpe', cells: configCells };
  const src = fs.readFileSync(`${root}/src/components/${name}.vue`, 'utf8').split('<script setup>')[1].split('</script>')[0].replace(/^import .*;\n/gm, '');
  const env = {...bindings, defineProps: () => props};
  const chart = new Function(...Object.keys(env), src + '\nreturn {draw,chartRef};')(...Object.values(env));
  const target = new Element('div', doc);
  chart.chartRef.value = target;
  chart.draw();
  const nodes = node => [node, ...node.children.flatMap(nodes)];
  const all = nodes(target);
  const emphasis = all.find(node => node.attributes['fill-opacity'] === '0.08');
  const cell = all.find(node => node.attributes.role === 'button' && node.attributes['aria-disabled'] === 'false');
  assert.ok(emphasis, 'uses the hourly soft-fill emphasis');
  assert.equal(emphasis.attributes.stroke, undefined, 'no white border');
  assert.equal(emphasis.attributes.d, undefined, 'no initial selection');
  assert.equal(cell.listeners.pointerenter, undefined, 'redraw does not start inspection');
  cell.listeners.pointermove.call(cell, {});
  assert.ok(emphasis.attributes.d, 'pointer movement emphasizes a tile');
  cell.listeners.pointerleave.call(cell, {});
  assert.equal(emphasis.attributes.d, undefined, 'leaving the tile clears emphasis');
  cell.listeners.focus.call(cell, {});
  assert.ok(emphasis.attributes.d, 'keyboard focus emphasizes a tile');
  cell.listeners.blur.call(cell, {});
  assert.equal(emphasis.attributes.d, undefined, 'blur clears emphasis');
 });
}
