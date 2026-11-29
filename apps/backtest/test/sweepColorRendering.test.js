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
const modules=['entryHourSweep','weekdayHourSweep','strikeDeltaSweep','hedgeSweep','sweepColors','maturityRollSweep','backtestMaturities','maturityRollChart','hedgeBoxChart'];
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
HedgeFrequencyBoxChart:[1,2,3,4,6,8,12,24].map((h,i)=>row(`${h}h`,i,{hedgeMode:'time',hedgeIntervalHours:h})),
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
