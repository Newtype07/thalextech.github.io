<script setup>
// Three throwaway variants on the existing app route. No production wiring.
import { computed, ref, onMounted, onUnmounted } from 'vue';
import { line, scaleLinear, extent } from 'd3';
import EntryHourSweepChart from './EntryHourSweepChart.vue';
import SweepColorControls from './SweepColorControls.vue';
const props = defineProps({ rows: Array, busy: Boolean, progress: String, error: String });
const variants = ['balanced', 'chart-first', 'compare'];
const names = ['Side by side', 'Chart first', 'Pin and compare'];
const url = new URL(location.href);
const variant = ref(variants.includes(url.searchParams.get('variant')) ? url.searchParams.get('variant') : 'balanced');
const selected = ref(8), pinned = ref(16), color = ref('totalPnl');
// Illustrative fallback lets the visual study be inspected before the real sweep completes.
const demo = Array.from({length:24}, (_,hour) => {
  const weeklyReturns = Array.from({length:104}, (_,i) => ({pnl: 95 + 85*Math.cos((hour-8)*Math.PI/12) + 390*Math.sin(i*1.73+hour*.08) + 180*Math.cos(i*.29) - (i===62 ? 2100 : 0)}));
  const pnl = weeklyReturns.reduce((sum,w)=>sum+w.pnl,0);
  const avg = pnl/104, sd = Math.sqrt(weeklyReturns.reduce((s,w)=>s+(w.pnl-avg)**2,0)/103);
  return {config:{entryHourUtc:hour}, weeklyReturns, pnl, sharpe:avg/sd*Math.sqrt(52)};
});
const rows = computed(()=> props.rows?.length === 24 && !props.busy ? props.rows : demo);
const real = computed(()=>rows.value !== demo);
const current = computed(()=>rows.value.find(r=>r.config.entryHourUtc===selected.value) || rows.value[0]);
const reference = computed(()=>rows.value.find(r=>r.config.entryHourUtc===pinned.value) || rows.value[0]);
const hour = h => String(h).padStart(2,'0')+':00';
const money = v => (v<0?'−':'')+'$'+(Math.abs(v)/1000).toFixed(1)+'k';
function cumulative(row) { let sum=0; return [0,...row.weeklyReturns.map(w=>sum+=w.pnl)]; }
const domain = computed(()=>extent(rows.value.flatMap(cumulative)));
const y = computed(()=>scaleLinear().domain(domain.value).nice().range([310,30]));
const x = (i,n)=>55 + i/Math.max(1,n-1)*650;
function path(row) {const values=cumulative(row); return line().x((v,i)=>x(i,values.length)).y(v=>y.value(v))(values);}
const ticks = computed(()=>y.value.ticks(4));
function choose(row) { selected.value = row.config.entryHourUtc; }
function change(delta) { variant.value=variants[(variants.indexOf(variant.value)+delta+3)%3]; url.searchParams.set('variant',variant.value); history.replaceState(null,'',url); }
function keyboard(e) {if(e.defaultPrevented || e.target.closest('input,textarea,select,[contenteditable], [role="button"]'))return; if(e.key==='ArrowLeft') change(-1); if(e.key==='ArrowRight') change(1);}
onMounted(()=>window.addEventListener('keydown',keyboard));
onUnmounted(()=>window.removeEventListener('keydown',keyboard));
</script>

<template>
  <section class="blend" :class="variant">
    <header class="study"><span>DESIGN STUDY · {{ names[variants.indexOf(variant)] }}</span><span>{{ real ? 'Current backtest · all 24 entry hours' : 'Illustrative data · not backtest results' }}</span></header>
    <div class="workspace">
      <aside class="sweep">
        <div class="section-label"><span>Entry hour <small>UTC · all 24 hours</small></span><span>01 / Explore</span></div>
        <EntryHourSweepChart :rows="rows" :color-by="color" @select="choose" />
        <div class="sweep-legend"><SweepColorControls v-model="color" :rows="rows" /></div>
        <p class="instruction">Hover to inspect. Click an hour to hold its curve.</p>
        <div class="selection"><span>Selected <strong>{{ hour(selected) }}</strong></span><span>Chart stays fixed while you explore</span></div>
        <div v-if="variant==='chart-first'" class="rail-note"><p>Keep the full clock in view.</p><p>Move between hours without reopening settings. The larger canvas stays devoted to the curve.</p></div>
        <div v-if="variant==='compare'" class="pin-controls"><button @click="pinned=selected">Pin {{ hour(selected) }} as reference</button><p>Then choose another hour on the clock.</p></div>
      </aside>
      <article class="detail">
        <div class="section-label"><span>{{ variant==='compare' ? 'Compare entry hours' : 'Cumulative P&L' }} <small>USD · closed cycles</small></span><span>02 / Inspect</span></div>
        <div class="metrics"><div><small>{{ hour(selected) }} UTC · selected</small><strong>{{ money(current.pnl) }}</strong></div><div><small>Sharpe</small><strong>{{ current.sharpe.toFixed(2) }}</strong></div><div v-if="variant==='compare'"><small>{{ hour(pinned) }} UTC · pinned</small><strong class="muted">{{ money(reference.pnl) }}</strong></div><div v-else><small>Closed cycles</small><strong>{{ current.weeklyReturns.length }}</strong></div></div>
        <svg class="curve" viewBox="0 0 790 370" role="img" :aria-label="`Cumulative P&L for entry at ${hour(selected)} UTC`">
          <text v-for="t in ticks" :key="t" x="0" :y="y(t)+4">{{ money(t) }}</text>
          <line x1="55" x2="705" :y1="y(0)" :y2="y(0)" stroke="#333" />
          <path v-if="variant==='compare'" :d="path(reference)" fill="none" stroke="#777" stroke-width="1.5" stroke-dasharray="4 4" />
          <path :d="path(current)" fill="none" stroke="#f5f5f5" stroke-width="1.6" />
          <text x="720" :y="y(current.pnl)+4" class="end-label">{{ hour(selected) }}</text>
          <text v-for="f in [0,.25,.5,.75,1]" :key="f" :x="55+f*650" y="344" text-anchor="middle">{{ Math.round(f*current.weeklyReturns.length) }}</text>
          <text x="705" y="365" text-anchor="end">Closed cycle</text>
        </svg>
        <div v-if="variant==='compare'" class="comparison"><span>Solid · {{ hour(selected) }} selected</span><span>Dashed · {{ hour(pinned) }} pinned</span><span>Difference {{ money(current.pnl-reference.pnl) }}</span></div>
        <div v-else class="cycle-bars"><div class="section-label"><span>Cycle P&L <small>USD · same cycle order</small></span></div><svg viewBox="0 0 790 90" role="img" aria-label="Profit and loss per closed cycle"><line x1="55" x2="705" y1="40" y2="40" stroke="#333"/><line v-for="(w,i) in current.weeklyReturns" :key="i" :x1="x(i,current.weeklyReturns.length)" :x2="x(i,current.weeklyReturns.length)" y1="40" :y2="40-w.pnl/Math.max(...rows.flatMap(r=>r.weeklyReturns.map(v=>Math.abs(v.pnl))))*35" :stroke="w.pnl>=0?'#9db5aa':'#b18e8e'" stroke-width="2"/></svg></div>
        <footer>Same scale across all hours · no chart changes on hover</footer>
      </article>
    </div>
    <p class="status" role="status">{{ error || (busy ? progress || 'Loading current sweep…' : real ? 'Current app data loaded. Click the clock to explore.' : 'Design preview uses illustrative cycles.') }}</p>
    <nav class="switcher" aria-label="Design variants"><button aria-label="Previous design" @click="change(-1)">←</button><span>{{ variants.indexOf(variant)+1 }} / 3</span><button v-for="(v,i) in variants" :key="v" :aria-pressed="variant===v" @click="change(i-variants.indexOf(variant))">{{ names[i] }}</button><button aria-label="Next design" @click="change(1)">→</button></nav>
  </section>
</template>

<style scoped>
.blend{background:#000;color:#eee;min-height:calc(100dvh - 60px);padding:26px 40px 84px;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;box-sizing:border-box;overflow:auto}.study{display:flex;justify-content:space-between;color:#777;font-size:11px;letter-spacing:.04em;margin-bottom:46px}.workspace{display:grid;grid-template-columns:minmax(340px, .9fr) minmax(460px,1.15fr);gap:60px;max-width:1600px;margin:auto}.section-label{font-size:13px;display:flex;justify-content:space-between;align-items:center;color:#d6d6d6}.section-label>span+span{font-size:10px;color:#666}.section-label small{font-size:11px;color:#777;margin-left:10px}.sweep{min-width:0}.sweep :deep(.dialCanvas){max-width:560px;margin:12px auto 0}.sweep-legend{display:flex;justify-content:center;transform:scale(.88)}.instruction{font-size:12px;color:#888;text-align:center;margin:22px 0}.selection{display:flex;justify-content:space-between;align-items:center;font-size:11px;color:#777;padding-top:20px;border-top:1px solid #222}.selection strong{font-size:14px;color:#eee;margin-left:12px;font-weight:400}.detail{min-width:0;padding-top:0}.metrics{display:flex;gap:48px;margin-top:52px;margin-bottom:25px}.metrics small{display:block;color:#888;font-size:11px;margin-bottom:9px}.metrics strong{font-size:29px;font-weight:400;letter-spacing:-1px}.metrics .muted{color:#888}.curve{width:100%;margin:0;overflow:visible}svg text{font-family:inherit;fill:#777;font-size:11px}svg .end-label{fill:#eee}.cycle-bars{margin-top:30px}.cycle-bars svg{width:100%;margin-top:10px}.detail footer{font-size:11px;color:#666;margin-top:15px}.status{color:#666;font-size:11px;margin:36px 0 0}.switcher{position:fixed;bottom:18px;left:50%;transform:translateX(-50%);display:flex;gap:8px;align-items:center;background:#eee;color:#111;padding:7px 10px;border-radius:30px;white-space:nowrap;z-index:100;font-size:11px}.switcher button{font:inherit;background:transparent;border:0;border-radius:20px;color:inherit;padding:8px 12px;cursor:pointer}.switcher button[aria-pressed=true]{background:#111;color:white}.switcher span{padding:0 8px;color:#777}.chart-first .workspace{grid-template-columns:290px minmax(0,1fr);gap:75px}.chart-first .selection{flex-direction:column;align-items:flex-start;gap:12px}.chart-first .metrics{margin-top:30px}.chart-first .curve{max-height:440px}.rail-note{font-size:12px;color:#888;line-height:1.7;margin-top:40px}.compare .workspace{grid-template-columns: minmax(320px,.7fr) minmax(500px,1.3fr)}.compare .detail{padding-top:0}.compare .curve{margin-top:24px}.pin-controls{margin-top:26px;font-size:12px;color:#777}.pin-controls button{background:none;color:#eee;border:1px solid #555;padding:10px 16px;font:inherit;cursor:pointer}.comparison{display:flex;gap:25px;font-size:11px;color:#888;margin-top:28px}.compare .selection>span+span{display:none}@media(max-width:900px){.blend{padding:24px 20px 100px}.workspace,.chart-first .workspace,.compare .workspace{grid-template-columns:1fr;gap:40px}.sweep :deep(.dialCanvas){max-width:420px}.study{gap:20px;margin-bottom:30px}.switcher{gap:0;max-width:95vw}.switcher button{padding:8px}.metrics{gap:30px}.rail-note{display:none}}
</style>
