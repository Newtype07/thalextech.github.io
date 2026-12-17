// A second Simulator prototype. One decision, one chart, no parameter controls.
import archive from './archive.json' with {type:'json'}
import {review, walkForward} from './forecast.js'
import {paint,fan,prices,rangeChart,history,usd,signed,pct,date} from './drawing.js'

const $ = sel=>document.querySelector(sel)
const canvas=$('canvas'), tip=$('#tip')
const tests=review(walkForward(archive))
const scored=tests.filter(d=>d.actual)
const proposals=scored.filter(d=>d.side!=='pass')
const allowed=proposals.filter(d=>d.decision.action!=='pass')
const result=d=>d.actual[d.side]*1e5/d.now.spot
function track(filtered,source=scored){
  let cumulative=0
  return source.map(d=>{
    const side=filtered?d.decision.action:d.side
    const net=side==='pass'?0:result(d)
    cumulative+=net
    return {...d,side,net,sum:cumulative}
  })
}
const records=track(false)
const filteredRecords=track(true)
const cost=proposals.reduce((sum,d)=>sum+d.actual.cost*1e5/d.now.spot,0)/proposals.length
const sum=rows=>rows.reduce((s,d)=>s+result(d),0)
const average=rows=>sum(rows)/rows.length
const params=new URLSearchParams(location.search)
let idx=tests.findIndex(t=>t.now.day===params.get('day'))
if(idx<0)idx=tests.length-1
let page='fan', revealed=false, hover=null, pinned=false, hit
let r, pool, prior, earlier
const amount=n=>n<0?'−'+usd(n):usd(n)
const money=n=>'<span class="'+(n<0?'down':'up')+'">'+signed(n)+'</span>'
const button=(id,name)=>'<button data-go="'+id+'">'+name+'</button>'
const contract=n=>usd(n.strike).slice(1)+' straddle'
const sideName=s=>s==='sell'?'Sell':s==='buy'?'Buy':'Pass'
const paperNet=d=>d.decision.action==='pass'?0:d.actual[d.decision.action]
const testSide=()=>r.buy>r.sell?'buy':'sell'

function session(i){
  idx=i
  const test=tests[i]
  const at=archive.findIndex(a=>a.day===test.now.day)
  pool=archive.slice(0,at).filter(a=>a.tape).slice(-365)
  const older=pool.slice(0,335)
  const indexRV=[1,0].find(j=>{
    const v=older.map(a=>a.features[j])
    return test.now.features[j]>Math.max(...v)||test.now.features[j]<Math.min(...v)
  })
  const expiry=new Date(Date.parse(test.now.day)+86400000).toISOString().slice(0,10)
  prior=archive[at-1]
  if(Date.parse(prior.day)!==Date.parse(test.now.day)-86400000)prior=null
  r={...test,expiry,indexRV}
  earlier=track(false,scored.filter(d=>d.now.day<r.now.day && d.side===r.side))
  revealed=false
  const url=new URL(location.href)
  url.searchParams.set('day',r.now.day)
  window.history.replaceState(null,'',url)
  openPage('fan')
}

function message(){
  const {block,action,count,record}=r.decision
  const mark=usd(r.now.mark), side=testSide(), verb=sideName(side)
  if(block==='range'){
    const period=r.indexRV?'7d':'24h'
    const rv=r.now.features[r.indexRV]
    const vs=pool.slice(0,335).map(a=>a.features[r.indexRV])
    const high=rv>Math.max(...vs)
    return [period+' RV '+pct(rv)+' &nbsp;·&nbsp; Comparison '+(high?'high ':'low ')+pct(high?Math.max(...vs):Math.min(...vs)),'range']
  }
  if(block==='loss')return ['Previous '+count+' '+r.side+' signals averaged '+signed(record)+' per $100k.','earlier']
  if(block==='few')return ['Only '+count+' of 20 required '+r.side+' calls have settled.','price']
  if(block==='price')return ['Mark '+mark+' &nbsp;·&nbsp; Buy below '+usd(Math.floor(r.now.mark+r.buy))+' or sell above '+usd(Math.ceil(r.now.mark-r.sell))+'.','price']
  const threshold=action==='buy'?Math.floor(r.now.mark+r.buy):Math.ceil(r.now.mark-r.sell)
  return ['Mark '+mark+'  ·  '+verb+(action==='sell'?' above ':' below ')+usd(threshold)+' with hourly hedging.','price']
}
function setAnswer(title,subtitle,link){
  $('#answer').innerHTML='<h1>'+title+'</h1>'+(link
    ?button(link,subtitle+'<span class="more">›</span>'):'<p>'+subtitle+'</p>')
}
function foot(note,actions){
  $('#note').textContent=note
  $('#actions').innerHTML=actions
}
function openPage(which){
  page=which
  hover=null;pinned=false;tip.hidden=true
  const {now,decision,actual}=r
  const inRecord=page==='record'||page==='veto'
  $('#contract').innerHTML=inRecord?'<strong>BTC straddle · 1D ATM</strong>':
    '<strong>BTC · '+contract(now)+'</strong><span class="hedge"><em>Expiry</em>'+date(r.expiry)+'</span>'
  $('.date').style.visibility=inRecord?'hidden':'visible'
  $('#record').textContent=inRecord?'Back to replay':'Track record'
  $('#choose').innerHTML=date(now.day,true)+'<span>08:00 UTC</span>'
  $('#prev').disabled=idx===0
  $('#next').disabled=idx===tests.length-1
  $('#day').value=now.day
  const back=button('fan','Back to decision')
  if(page==='earlier'){
    setAnswer(signed(decision.record)+' per '+r.side+' signal','Through '+date(earlier.at(-1).now.day,true)+' · '+decision.count+' settled proposals at $100k each')
    foot('Thalex · Cumulative paper P&L before this session',back+button('price','Price the paths ›'))
  }else if(page==='veto'){
    setAnswer(signed(sum(allowed))+' on '+allowed.length+' trades','Requiring a profitable prior record still lost money.')
    foot('Exploratory filter added after the initial test · $100k per trade',button('record','All proposals')+button('example','Replay first trade ›'))
  }else if(inRecord){
    setAnswer(signed(average(proposals))+' per proposal',signed(average(proposals)+cost)+' gross · '+usd(cost)+' costs · '+proposals.length+' proposals at $100k each')
    foot('Thalex · Cumulative paper P&L · Rings mark the '+allowed.length+' calls left after the veto',button('veto','What survived? ›'))
  }else if(page==='range'){
    setAnswer(r.indexRV?'7-day realized volatility':'24-hour realized volatility','A replay cannot test a regime outside its sample.')
    foot('Annualized · Previous 365 complete sessions · White marks the recent sample',back+button('price','Price the paths ›'))
  }else if(page==='price'){
    const side=testSide(), action=side==='buy'?'debit':'credit'
    const limit=side==='buy'?Math.floor(now.mark+r.buy):Math.ceil(now.mark-r.sell)
    const reason=decision.block==='range'?'No trade at this volatility.':
      decision.block==='loss'?'The prior record vetoes this trade.':decision.block==='few'?'There are too few prior calls.':
      decision.block==='price'?'The mark is inside the no-trade range.':'Both samples clear costs.'
    setAnswer((side==='buy'?'Maximum ':'Minimum ')+action+' '+amount(limit),'Mark '+usd(now.mark)+' · '+reason)
    foot('Each dot is one break-even '+action+'. The line is the mean after dropping the best day.',back+button('method','Calculation ›'))
  }else{
    if(revealed&&actual){
      const side=decision.action==='pass'?testSide():decision.action
      const pnl=actual[side]
      const title=decision.action==='pass'?'Pass · $0':sideName(side)+' · '+money(paperNet(r))
      const whatIf=decision.action==='pass'?(side==='sell'?'Selling':'Buying')+' would have '+(pnl<0?'lost ':'earned ')+usd(pnl)+'. ':''
      setAnswer(title,whatIf+'Settlement proxy '+usd(actual.settlement)+'.')
    }else{
      const [copy,link]=message()
      setAnswer(decision.action==='pass'?'Pass':sideName(decision.action)+' the '+contract(now),copy,link)
    }
    const note=revealed?'Thalex · Observed BTC in white · 1 BTC per leg · Hourly hedge':
      'Thalex · Paper replay · '+(prior?.tape?'Previous 24h and ':'')+'60 historical replays'
    foot(note,button('price','Price the paths')+(actual?button('reveal',revealed?'Hide outcome':'Reveal outcome ›'):''))
  }
  canvas.style.cursor=''
  canvas.setAttribute('aria-label', $('#answer').innerText+' '+$('#note').innerText)
  draw()
}
function draw(){
  const g=paint(canvas)
  if(page==='fan')hit=fan(g,r,prior,revealed,hover)
  if(page==='price')hit=prices(g,r,hover)
  if(page==='range')hit=rangeChart(g,r,pool,hover)
  if(page==='earlier')hit=history(g,earlier,hover)
  if(page==='record'||page==='veto')hit=history(g,page==='veto'?filteredRecords:records,hover)
}
function inspect(x,y){
  const next=hit(x,y)
  const update=hover?.p!==next?.p||hover?.row!==next?.row
  hover=next
  if(update)draw()
  canvas.style.cursor=hover?'pointer':'default'
  tip.hidden=!hover
  if(!hover)return
  let info
  if(['record','veto','earlier'].includes(page)){
    const a=hover.row
    info='<span>'+date(a.now.day,true)+'</span><br>'+(a.side==='pass'?'No proposal':sideName(a.side)+' · '+money(a.net))+'<br><span>Open replay ›</span>'
  }else if(page==='range'){
    info='<span>'+date(hover.row.day,true)+'</span><br>'+pct(hover.row.features[r.indexRV])
  }else{
    const p=hover.p
    const side=testSide()
    const label=r.recent.paths.includes(p)?'Recent':'Similar start'
    const v=page==='price'?'Break-even '+amount(p.value+(side==='sell'?p.cost:-p.cost)):
      sideName(side)+' · '+money(p[side])
    info='<span>'+label+' · '+date(p.past.day,true)+'</span><br>'+v+
       '<br><span>'+(page==='price'?'See path ›':pinned?'Click to release':'Click to pin')+'</span>'
  }
  tip.innerHTML=info
  const tw=tip.offsetWidth,th=tip.offsetHeight
  tip.style.left=Math.max(0,x+tw+16>canvas.clientWidth?x-tw-14:x+14)+'px'
  tip.style.top=Math.min(canvas.clientHeight-th,Math.max(0,y-th-10))+'px'
}
function clear(){
  if(pinned&&page==='fan'){openPage('fan');return}
  hover=null;pinned=false;tip.hidden=true;canvas.style.cursor='';draw()
}
canvas.onpointermove=e=>{if(!pinned&&e.pointerType!=='touch')inspect(e.offsetX,e.offsetY)}
canvas.onpointerleave=()=>{if(!pinned)clear()}
canvas.onclick=e=>{
  if(pinned){clear();return}
  inspect(e.offsetX,e.offsetY)
  if(!hover)return
  if(['record','veto','earlier'].includes(page)){session(tests.findIndex(a=>a.now.day===hover.row.now.day));return}
  if(page==='price'){
    const item=hover
    revealed=false;openPage('fan');hover=item;pinned=true;draw()
    $('#note').innerHTML=date(item.p.past.day,true)+' · '+sideName(testSide())+' '+money(item.p[testSide()])+' · Green buys / red sells · Click to release'
    return
  }
  pinned=true
  if(page==='fan')$('#note').textContent='Hourly hedge · Green buys / red sells · Click to release'
  inspect(e.offsetX,e.offsetY)
}
function go(name){
  if(name==='method')return $('#method').click()
  if(name==='reveal'){revealed=!revealed;return openPage('fan')}

  if(name==='example')return session(tests.indexOf(allowed[0]))
  openPage(name)
}
document.addEventListener('click',e=>{
  const b=e.target.closest('button[data-go]')
  if(b)go(b.dataset.go)
})
function change(by){
  const i=idx+by
  if(i>=0&&i<tests.length)session(i)
}
$('#prev').onclick=()=>change(-1)
$('#next').onclick=()=>change(1)
$('#day').min=tests[0].now.day
$('#day').max=tests.at(-1).now.day
$('#day').tabIndex=-1
$('#choose').onclick=()=>$('#day').showPicker()
$('#day').onchange=e=>{
  const i=tests.findLastIndex(d=>d.now.day<=e.target.value)
  if(i>=0)session(i)
}
$('#record').onclick=()=>openPage(page==='record'||page==='veto'?'fan':'record')
$('#method').onclick=()=>$('dialog').showModal()
$('#close').onclick=()=>$('dialog').close()
$('#audit').textContent=scored.length+' scored sessions from '+date(tests[0].now.day,true)+' to '+date(tests.at(-1).now.day,true)+'. '+(tests.length-scored.length)+' decision lacks a complete outcome. The original '+proposals.length+' proposals averaged '+signed(average(proposals))+' per $100k. The extra veto left '+allowed.length+' trades with a combined '+signed(sum(allowed))+'. Returns use constant $100k entry notional per trade, without compounding.'
document.addEventListener('keydown',e=>{
  if($('dialog').open||e.metaKey||e.altKey||e.ctrlKey||e.target.matches('input'))return
  if(e.key==='Escape'){
    if(pinned)clear()
    else if(page!=='fan')openPage('fan')
    else if(revealed)go('reveal')
  }
  if(!['record','veto'].includes(page)&&['ArrowLeft','ArrowRight'].includes(e.key))change(e.key==='ArrowRight'?1:-1)
})
window.addEventListener('resize',()=>{tip.hidden=true;clear()})
session(idx)
