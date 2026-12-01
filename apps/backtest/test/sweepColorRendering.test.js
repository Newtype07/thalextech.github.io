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
const modules=['entryHourSweep','weekdayHourSweep','strikeDeltaSweep','hedgeSweep','sweepColors','sweepReadout','maturityRollSweep','backtestMaturities','maturityRollChart','hedgeFrequencyHourSweep'];
const bindings={d3,formatPnlUsd,ref:v=>({value:v}),computed:fn=>({get value(){return fn();}}),onMounted:()=>{},onBeforeUnmount:()=>{},watch:()=>{},defineEmits:()=>()=>{},defineExpose:()=>{},exportTitledChart:()=>{}};
bindings.useSweepTypography = () => () => {};
for(const name of modules) Object.assign(bindings,await import(`${root}/src/lib/${name}.js`));
const configCells=bindings.maturityRollSweepConfigs(bindings.MATURITY_OPTIONS.slice(0,4));
const pnl=(i)=>Array.from({length:20},(_,j)=>({pnl:Math.sin(j)*100*(i+1)+i*10-30}));
const row=(key,i,config,extra={})=>({key,label:key,config,pnl:5000+i*100,sharpe:i/4-1,cycles:20,annualizedCyclesPerYear:52,weeklyReturns:pnl(i),...extra});
const fixtures={
EntryHourSweepChart:Array.from({length:24},(_,i)=>row(String(i),i,{entryHourUtc:i})),
HourSweepGridChart:bindings.SWEEP_WEEKDAYS.flatMap(day=>Array.from({length:24},(_,i)=>row(`${day.value}-${i}`,i,{entryWeekday:day.value,entryHourUtc:i}))),
StrikeDeltaSweepChart:[.1,.2,.3,.4,.5].map((delta,i)=>row(String(delta),i,{targetDelta:delta})),
HedgeSweepChart:[.01,.05,.1,.2,.3,.5].map((t,i)=>row(String(t),i,{hedgeMode:'tolerance',hedgeDeltaTolerance:t})),
HedgeFrequencyHour:bindings.hedgeFrequencyHourSweepConfigs().map((cell,i)=>row(cell.key,i,cell.overrides)),
MaturityRollSweepChart:configCells.map((cell,i)=>row(cell.key,i,{...cell.overrides},{...cell})),
};
for(const [name,rows] of Object.entries(fixtures)) for(const metric of bindings.SWEEP_COLOR_OPTIONS) test(`${name}: color by ${metric.label}`, () => {
 const frequency = name === 'HedgeFrequencyHour';
 const props={rows:rows.map(bindings.withSweepMetrics),colorBy:metric.value,cells:configCells,grid:frequency ? bindings.HEDGE_FREQUENCY_HOUR_GRID : null};
 const component = frequency ? 'HourSweepGridChart' : name;
 const src=fs.readFileSync(`${root}/src/components/${component}.vue`,'utf8').split('<script setup>')[1].split('</script>')[0].replace(/^import .*;\n/gm,'');
 const env={...bindings,defineProps:()=>props};
 const setup=new Function(...Object.keys(env),src+'\nreturn {draw,chartRef};');
 const chart=setup(...Object.values(env));
 const target=new Element('div',doc); target.getBoundingClientRect=()=>({width:1200,height:520});
 chart.chartRef.value=target;chart.draw();
 assert.ok(target.children.length, 'chart renders an SVG');
 const nodes = node => [node, ...node.children.flatMap(nodes)];
 const readout = nodes(target).find(node => node.attributes.class === 'sweepReadout');
 assert.match(readout.children[1].textContent, /^Total \$[\d.]+k$/);
 assert.match(readout.children[2].textContent, /^Sharpe −?\d+\.\d{2}$/);
 const expected = bindings.createSweepColors(props.rows, metric.value).color(props.rows.at(-1));
 assert.ok(nodes(target).some(node => node.attributes.fill === expected || node.attributes.stroke === expected), 'actual data marks use the shared scale, not a fixed metric');
});

test('hedge frequency sweeps every interval and hour and indexes results by both', () => {
 const configs = bindings.hedgeFrequencyHourSweepConfigs();
 assert.equal(configs.length, 192);
 assert.equal(new Set(configs.map(cell => cell.key)).size, 192);
 const one = configs.find(cell => cell.key === 'hedge-1-hour-8');
 const daily = configs.find(cell => cell.key === 'hedge-24-hour-8');
 assert.deepEqual(daily.overrides, {
  hedgeEnabled: true, hedgeMode: 'time', hedgeIntervalHours: 24, entryHourUtc: 8, hourlyOffset: 8,
 });
 const early = row(one.key, 0, one.overrides);
 const late = row(daily.key, 1, daily.overrides);
 const cells = bindings.HEDGE_FREQUENCY_HOUR_GRID.buildCells([late, early]);
 assert.equal(cells[0].key, '1-0');
 assert.equal(cells[8].result, early);
 assert.equal(cells.find(cell => cell.key === '24-8').result, late);
 assert.equal(cells.find(cell => cell.key === '24-9').result, null);
 assert.equal(cells.at(-1).ring, 7);
});

test('weekday grid defers reading cycle P&L until a sample-based metric is selected', () => {
 let reads = 0;
 const props = { colorBy: 'totalPnl', rows: [bindings.withSweepMetrics(row('mon', 0, {
  entryWeekday: 1, entryHourUtc: 8,
 }, { observations: 3, weeklyReturns: [0, 10, 20].map(value => ({ get pnl() { reads++; return value; } })) }))] };
 const src = fs.readFileSync(`${root}/src/components/HourSweepGridChart.vue`, 'utf8').split('<script setup>')[1].split('</script>')[0].replace(/^import .*;\n/gm, '');
 const env = {...bindings, defineProps: () => props};
 const chart = new Function(...Object.keys(env), src + '\nreturn {draw,chartRef};')(...Object.values(env));
 chart.chartRef.value = new Element('div', doc);
 chart.draw();
 assert.equal(reads, 0, 'Total P&L uses the existing run total');
 props.colorBy = 'sharpe';
 chart.draw();
 assert.equal(reads, 0, 'Sharpe uses the existing run result');
 props.colorBy = 'medianPnl';
 chart.draw();
 assert.equal(reads, 3, 'The sample is read only when a sample-based metric is selected');
 props.colorBy = 'totalPnl';
 chart.draw();
 props.colorBy = 'medianPnl';
 chart.draw();
 assert.equal(reads, 3, 'Switching back reuses the cached metric');
});

test('weekday × hour follows the active ranking and returns to it after inspection', () => {
 const props = { colorBy: 'sharpe', rows: [
  row('first', 0, {entryWeekday:1,entryHourUtc:0}, {sharpe:1}),
  row('best', 1, {entryWeekday:3,entryHourUtc:14}, {sharpe:4}),
  row('fixed', 2, {entryWeekday:5,entryHourUtc:8}, {sharpe:2}),
 ] };
 const src = fs.readFileSync(`${root}/src/components/HourSweepGridChart.vue`, 'utf8').split('<script setup>')[1].split('</script>')[0].replace(/^import .*;\n/gm, '');
 let redraw;
 const env = {...bindings, defineProps: () => props, watch: (_, update) => { redraw = update; }};
 const chart = new Function(...Object.keys(env), src + '\nreturn {draw,chartRef};')(...Object.values(env));
 const target = new Element('div', doc);
 chart.chartRef.value = target;
 const nodes = node => [node, ...node.children.flatMap(nodes)];
 const labels = () => nodes(target).map(node => node.textContent);
 chart.draw();
 const initialCell = nodes(target).find(node => node.attributes['data-cell'] === '5-8');
 assert.ok(labels().includes('Wed 14:00'));
 assert.ok(labels().includes('Sharpe 4.00'));
 assert.ok(labels().includes('Total $5.1k'));
 props.colorBy = 'totalPnl';
 redraw([props.rows, props.colorBy], [props.rows, 'sharpe']);
 assert.ok(labels().includes('Fri 08:00'));
 props.colorBy = 'sharpe';
 redraw([props.rows, props.colorBy], [props.rows, 'totalPnl']);
 // Streaming results update the overview rather than pinning the first result.
 props.rows[0].sharpe = 5;
 chart.draw();
 assert.ok(labels().includes('Sharpe 5.00'));
 const svg = target.children[0];
 const cell = nodes(target).find(node => node.attributes['data-cell'] === '5-8');
 assert.equal(cell, initialCell, "streaming and recoloring preserve the interactive SVG node");
 assert.equal(cell.listeners.pointerenter, undefined);
 cell.listeners.pointermove.call(cell, {});
 assert.ok(labels().includes('Fri 08:00'));
 assert.ok(labels().includes('Sharpe 2.00'));
 assert.ok(labels().includes('Total $5.2k'));
 svg.listeners.pointerleave.call(svg, {});
 assert.ok(labels().includes('Mon 00:00'));
 assert.ok(labels().includes('Sharpe 5.00'));
 cell.listeners.focus.call(cell, {});
 assert.ok(labels().includes('Fri 08:00'));
 svg.listeners.focusout.call(svg, {relatedTarget:null});
 assert.ok(labels().includes('Sharpe 5.00'));
 props.rows = [];
 chart.draw();
 assert.ok(labels().includes('Awaiting results'));
 assert.ok(!labels().includes('Mon 00:00'));
});

for (const name of ['EntryHourSweepChart', 'HourSweepGridChart', 'MaturityRollSweepChart']) {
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
