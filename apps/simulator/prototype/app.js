// Five throwaway Simulator workflows on /prototype/?variant=A … E.
// Which decision would bring a trader back every morning?
import {holdingSeries,errorOfMean,challenge,weeks,makeWeek,simulate,weigh,stats,breakeven,avg,hedge,calendar,nearest,clamp,N} from './model.js'
import {holding,density,paired,calendarFan,fmt,usd,pct} from './charts.js'
import {sum} from 'd3'

const $=s=>document.querySelector(s)
const views={A:'Distribution',B:'Trades',C:'Hedge',D:'Calendar',E:'Hold?'}
const keys=Object.keys(views)
const params=new URLSearchParams(location.search)
let view=keys.includes(params.get('variant'))?params.get('variant'):'A'
let week=Number(params.get('week'))||0
if(!weeks[week]) week=0
let twin,d,trade,fit,cut,target,fee,rule,bps,chosen,strike,iv,skew,spot,reveal,sort,cache,weighted
const sign=v=>Math.abs(v)<.5?'':v>0?'green':'red'
const money=v=>'<span class="'+sign(v)+'">'+usd(v)+'</span>'
const date=d=>d.day.slice(-2)+' '+(d.day.includes('-11-')?'Nov':'Dec')
const expiry=d=>d.exp.slice(0,2)+' '+(d.exp.includes('NOV')?'Nov':'Dec')
const compact=v=>+(v/1000).toFixed(1)+'k'
const legs=t=>t.legs.map(([n,k,cp])=>(n<0?'−':'+')+compact(k)+cp).join('  ')
const optionFee=t=>fee*t.legs.length
const profit=t=>p=>t.payoff(p.s)-optionFee(t)
const metric=(name,v)=>'<div class="metric"><span>'+v+'</span><small>'+name+'</small></div>'
const pair=(name,v)=>'<div class="pair"><span>'+name+'</span><b>'+v+'</b></div>'
const btn=(action,title,cls='')=>'<button class="'+cls+'" data-action="'+action+'">'+title+'</button>'
const select=(key,choices,value,label)=>'<select aria-label="'+label+'" id="'+key+'">'+choices.map(([id,text])=>'<option value="'+id+'" '+(value===id?'selected':'')+'>'+text+'</option>').join('')+'</select>'
const slider=(key,label,value,lo,hi,step,display,inline=false)=>{
  const input='<input type="range" aria-label="'+label+'" id="'+key+'" min="'+lo+'" max="'+hi+'" step="'+step+'" value="'+value+'" style="--p:'+clamp(100*(value-lo)/(hi-lo),0,100)+'%">'
  return inline?'<label class="inline"><span>'+label+'</span>'+input+'<b>'+display+'</b></label>':'<label class="range">'+pair(label,display)+input+'</label>'
}
const chart=legend=>'<div class="legend">'+legend+'</div><div class="chart"><canvas id="chart"></canvas></div><div class="note" id="readout"></div>'
const key=(name,cls='')=>'<span><i class="line '+cls+'"></i>'+name+'</span>'
const odds=v=>v===null?'No crossing':pct(v)
function reset(){
  hour=120;historyRows=null;decision=null
  d=makeWeek(week)
  d.worlds.forEach((_,i)=>simulate(d,i))
  trade=d.strategies[0];fit=4;fee=10;cut=Math.round(.94*d.spot/500)*500;target=null
  rule='Δ10';bps=1;chosen=null;cache=null
  strike=nearest(d.calendars,d.spot);iv=d.back[strike].iv*100;skew=0;spot=strike
  sort='ev';reveal=false;twin=null
}
function updateUrl(){
  const url=new URL(location.href)
  url.searchParams.set('variant',view);url.searchParams.set('week',week)
  history.replaceState(null,'',url)
}
function navigate(id){
  decision=null;view=id;updateUrl();render();$('main').scrollTo(0,0)
}
function header(){
  const dateMenu=select('week',weeks.map((a,i)=>[i,date(a)+' → '+expiry(a)+' 26']),week,'Thalex snapshot and expiry')
  const menu=view==='D'?select('strike',d.calendars.map(k=>[k,compact(k)+' call calendar']),strike,'Calendar strike'):
    select('trade',d.strategies.map(t=>[t.id,t.name+'   '+legs(t)]),trade.id,'Option strategy')
  $('header').innerHTML='<div class="asset"><b>BTC</b> <span class="soft">'+fmt(d.spot)+'</span></div>'+dateMenu+menu+
    '<span class="spacer"></span>'+btn('method','Method')+btn('reset','Reset')+
    (d.actual?btn('reveal',reveal?'Hide outcome':'Reveal week ↗','outline '+(reveal?'active':'')):'<small>Outcome unavailable</small>')
  $('nav').innerHTML='<button aria-label="Previous view" class="arrow" data-action="prev">←</button>'+
    keys.map(id=>btn(id,'<i>'+id+'</i>'+views[id],id===view?'active':'')).join('')+
    '<button aria-label="Next view" class="arrow" data-action="next">→</button>'
}
function costControl(){return slider('fee','Friction / leg',fee,0,100,1,'$'+fee)}
function foot(){
  const override=target===null||view==='E'?'':btn('clear','P below '+compact(cut)+' set to '+pct(weighted.prob)+'  ×','link')
  $('footer').innerHTML='<div class="row"><span>Thalex marks · '+date(d)+' 2026, 0'+d.hr+':00 UTC</span><span>10,000 paths · USD per 1× combo</span><span>$'+fee+' / option leg</span>'+override+'</div>'+
    '<div class="row">'+(view==='D'?'−'+expiry(d)+' / +25 Dec · calls':view==='B'?btn('equal','Equal weights ↺'):'')+'<span>Historical prototype</span></div>'
}
function summary(s,detail,value,fn=profit(trade)){
  const se=errorOfMean(weighted.paths,fn,s.ev,cut,target)
  $('#metrics').innerHTML=metric('Expected P&L',money(s.ev)+' <small title="One Monte Carlo standard error, not model uncertainty">± $'+fmt(se)+' SE</small>')+metric('Profit probability',pct(s.win))+metric('Mean of worst 5%',usd(s.es))+
    metric('Positive EV',s.positive+' / '+s.total+' <small>views</small>')+metric(detail,value)
}
function showA(){
  const {paths,base,prob,q}=weighted,pnl=profit(trade)
  const s=stats(paths,pnl),{below,root,lo}=breakeven(paths,cut,pnl,base)
  const realized=reveal?pnl({s:d.actual.at(-1)}):null
  summary(s,reveal?'Observed expiry proxy':trade.premium>0?'Entry debit · marks':'Entry credit · marks',
    reveal?money(realized)+' at '+fmt(d.actual.at(-1)):'$'+fmt(Math.abs(trade.premium)))

  side=`
    <section>
      <div class="section-title">BTC below $${fmt(cut)} ${target!==null?btn('clear','Restore ↺'):''}</div>
      ${pair('Market implied',pct(q))}
      ${slider('prob','My probability',prob*100,0,100,.01,pct(prob))}
      ${pair('EV from below',money(below))}
      ${pair('EV from above',money(s.ev-below))}
      ${pair('Break-even probability',root===null?odds(root):btn('zero',odds(root),'link'))}
      <div class="help">${base<.005||base>.995?'Sparse sample near this threshold. Move inward to stress the odds.':root===null?'Both sides have the same EV sign.':(lo>0?'Above ':'Below ')+pct(root)+' gives positive EV with each side’s path mix fixed.'}</div>
    </section>
    <section><div class="section-title">View weights ${btn('B','Edit views ↗')}</div>
    ${d.worlds.map((a,i)=>slider('weight'+i,a.name,a.weight,0,100,.1,Math.round(a.weight)+'%',true)).join('')}
    </section>`

  $('#readout').innerHTML='<span>Drag the horizontal line to choose a tail. Change its probability to reweight the paths.</span>'+
    (root===null?'':btn('zero','Set EV to zero ↗','link'))
  density($('#chart'),d,paths,pnl,cut,target,reveal,v=>{
    if(v!==cut){cut=v;target=null;refresh()}
  })
}
function glyph(t){
  const marks=[d.spot*.84,...t.legs.map(l=>l[1]),d.spot*1.16].sort((a,b)=>a-b)
  const a=marks.map(t.payoff),lo=Math.min(...a),hi=Math.max(...a),y=v=>27-(v-lo)/(hi-lo)*24
  return '<svg width="61" height="31" viewBox="0 0 61 31"><path stroke="#444" d="M1 '+y(0)+'h59"/><polyline fill="none" stroke="#dedede" stroke-width="1.1" points="'+marks.map((v,i)=>[2+56*(v-marks[0])/(marks.at(-1)-marks[0]),y(a[i])].join(' '))+'"/></svg>'
}
function showB(){
  const {paths}=weighted, a=d.worlds[fit]
  const all=d.strategies.map(t=>({...stats(paths,profit(t)),t}))
  const active=all[trade.id]
  summary(active,reveal?'Observed expiry proxy':'Lowest view EV',reveal?money(profit(trade)({s:d.actual.at(-1)})):money(active.worst))
  const shift=target===null?challenge(d,active):null
  const rows=all.sort((a,b)=>b[sort]-a[sort])
  const heading=(id,text)=>'<th>'+btn('sort'+id,text+(sort===id?' ↓':''),sort===id?'active':'')+'</th>'
  $('#plot').innerHTML=`<div class="table-wrap"><table><thead><tr><th>Expiry payoff</th>
    ${d.worlds.map((a,i)=>'<th>'+btn('fit'+i,a.name,fit===i?'active':'')+'</th>').join('')}
    ${heading('ev','EV')}${heading('worst','Lowest')}${heading('es','Tail 5%')}${reveal?'<th>Outcome</th>':''}
    </tr></thead><tbody>${rows.map(s=>`<tr tabindex="0" data-action="trade${s.t.id}" class="${s.t===trade?'chosen':''}">
      <td>${glyph(s.t)}${s.t.name}<small>${legs(s.t)}</small></td>
      ${s.byFit.map((v,i)=>'<td style="color:'+(i===fit?'#fff':'#999')+'">'+(v===null?'–':usd(v))+'</td>').join('')}
      <td>${money(s.ev)}</td><td>${usd(s.worst)}</td><td>${usd(s.es)}</td>
      ${reveal?'<td>'+money(profit(s.t)({s:d.actual.at(-1)}))+'</td>':''}
      </tr>`).join('')}</tbody></table></div>
    <div class="note">Select a row, then follow it into ${btn('A','Distribution ↗','link')} ${btn('C','Hedge ↗','link')}
    <span class="spacer">Column values are EV in USD · tail is mean P&L</span></div>`
  side=`
    <section><div class="section-title">Edit view ${btn('restore','Reset view')}</div>
    <div class="fits">${d.worlds.map((v,i)=>btn('fit'+i,v.name,fit===i?'active link':'')).join('')}</div>
    ${slider('rv','Annual RV',a.rv,10,160,.1,a.rv.toFixed(1)+'%')}
    ${slider('mu','Annual drift',a.mu,-400,400,5,a.mu+'%')}
    ${slider('rho','Spot / variance ρ',a.rho,-.95,.95,.01,a.rho.toFixed(2))}
    ${slider('sigma','Vol of variance ξ',a.sigma,0,3,.01,a.sigma.toFixed(2))}
    ${slider('weight'+fit,'Weight',a.weight,0,100,.1,a.weight.toFixed(1)+'%')}
    <div class="help">Seeded from ${d.fit[fit].days}d RV and ${d.fit[fit].variance?d.fit[fit].days:30}d variance dynamics. Changing a view reprices every row.</div></section>
    <section>${costControl()}${pair('Break-even cost / leg',active.ev+optionFee(trade)<0?'None':'$'+fmt((active.ev+optionFee(trade))/trade.legs.length))}</section>
    <section>${target!==null?btn('clear','Clear tail override to stress weights ↗','link'):Math.abs(active.ev)<.5?btn('equal','Restore equal weights ↗','link'):shift?btn('challenge','Erase EV ↗','link'):''}
      <div class="help">${target!==null?'':Math.abs(active.ev)<.5?'At break-even.':shift?'Minimum shift to break even is '+shift.moved.toFixed(1)+'% of the mix into '+shift.name+'.':'No mix of active views flips the sign.'}</div></section>`
}
function showC(){
  const {paths}=weighted,pnl=profit(trade)
  if(twin&&twin.w===0)twin=null
  const id=[trade.id,rule].join('/')
  if(id!==cache){
    for(const p of paths){
      const h=hedge(d,trade,p.series,rule,1)
      p.gross=h.net+h.fees;p.unit=h.fees;p.count=h.count
    }
    cache=id
  }
  for(const p of paths){p.fees=bps*p.unit;p.net=pnl(p)+p.gross-p.fees}
  const s=stats(paths,p=>p.net),u=stats(paths,pnl)
  if(!chosen||chosen.w===0||!paths.includes(chosen)){
    twin=null
    const score=p=>Math.abs(p.s-d.spot)+Math.abs(p.net-s.ev)
    chosen=paths.reduce((a,b)=>b.w>0&&(!a||score(b)<score(a))?b:a,null)
  }
  const pairedResult=paired($('#chart'),d,paths,trade,optionFee(trade),rule,bps,chosen,twin,reveal,a=>{
    chosen=a;twin=null;reveal=false;render()
  })
  summary(s,reveal?'Observed hedge proxy':'EV change vs unhedged',money(reveal?pairedResult.net:s.ev-u.ev),p=>p.net)
  $('#readout').innerHTML=`<span>BTC ${fmt(pairedResult.s)}</span><span>Unhedged ${money(pairedResult.plain)}</span><span>Hedged ${money(pairedResult.net)}</span>
    ${twin&&!reveal?'<span>Grey twin · BTC '+fmt(twin.s)+' · hedged '+money(trade.payoff(twin.s)-optionFee(trade)+hedge(d,trade,twin.series,rule,bps).net)+'</span>':''}
    <span class="spacer"><span class="green">●</span> Buy &nbsp; <span class="red">●</span> Sell</span>`
  side=`<section><div class="section-title">Rebalance to zero</div>
    <div class="split">${['1h','6h','24h','Δ5','Δ10','Δ20'].map(v=>btn('rule'+v,v,v===rule?'active':'')).join('')}</div>
    ${slider('bps','Cost per side',bps,0,10,.1,bps.toFixed(1)+' bp')}
    ${pair('Mean fills',avg(paths,p=>p.count).toFixed(1))}
    ${pair('Mean hedge cost','$'+fmt(avg(paths,p=>p.fees)))}
    <div class="help">${rule.startsWith('Δ')?'Check hourly. Trade when |net Δ| exceeds '+(parseInt(rule.slice(1))/100).toFixed(2)+' BTC.':'Rebalance every '+rule+'.'} Neutralize at entry and unwind at expiry.</div>
    </section>
    <section><div class="section-title">On identical paths</div>
    ${pair('Unhedged EV',money(u.ev))}${pair('Hedged EV',money(s.ev))}
    ${pair('Change in worst 5% mean',money(s.es-u.es))}
    ${pair('Hedge improved P&L',pct(avg(paths,p=>+(p.net>pnl(p)))))}
    </section>
    <section><div class="section-title">Inspect a path</div>
    <div class="split">${btn('saved','Most helped ↗')}${btn('hurt','Most hurt ↗')}${btn('twin','Twin ↗')}</div>
    <div class="help">Twin finds the largest hedge difference within $150 of this finish.</div></section>`
}
function showD(){
  const {paths}=weighted
  const cal=calendar(d,strike,fee)
  const ivAt=s=>clamp(iv+skew*(s/d.spot-1)*10,1,250)
  const s=stats(paths,p=>cal.value(p.s,ivAt(p.s)))
  const end=d.actual?.at(-1)
  const flatAtZero=cal.zero(spot)-skew*(spot/d.spot-1)*10
  const actual=reveal?d.back[strike].exit.C-Math.max(0,end-strike)-cal.debit-cal.cost:0
  summary(s,reveal?'Observed calendar proxy':'Entry debit · marks',reveal?money(actual):'$'+fmt(cal.debit),p=>cal.value(p.s,ivAt(p.s)))
  calendarFan($('#chart'),d,paths,cal,strike,ivAt,reveal,v=>{spot=v;refresh()},spot)
  $('#readout').innerHTML=`Drag across spot to find the required back IV. <span class="spacer">${reveal?'Observed back IV '+pct(d.back[strike].exit.iv)+' at '+fmt(end):'Back leg has '+Math.round(d.backT*365.25)+'d left'}</span>`
  side=`<section><div class="section-title">At front expiry ${btn('flat','Reset IV')}</div>
    ${slider('iv','Back IV at flat spot',iv,5,160,.1,iv.toFixed(1)+'%')}
    ${slider('skew','IV pts per +10% spot',skew,-25,25,.5,(skew>0?'+':'')+skew.toFixed(1))}
    ${pair('Entry back IV',pct(d.back[strike].iv))}
    ${pair('Entry front IV',pct(d.front[strike].iv))}
    </section>
    <section><div class="section-title">BTC at $${fmt(spot)} ${btn('pin','Pin strike')}</div>
    ${pair('Assumed back IV',ivAt(spot).toFixed(1)+'%')}
    ${pair('Break-even back IV',flatAtZero>=5&&flatAtZero<=160?btn('match',cal.zero(spot).toFixed(1)+'%','link'):cal.zero(spot).toFixed(1)+'%')}
    ${pair('Calendar P&L',money(cal.value(spot,ivAt(spot))))}
    <div class="help">The grey curves hold back IV constant. The white curve uses your response to spot. The bars show your terminal spot probabilities.</div></section>
    <section>${costControl()}</section>`
}
let hour=120,historyRows,decision=null
function showE(){
  if(!d.actual){
    $('#metrics').innerHTML=metric('Hold or close','No subsequent marks')
    $('#plot').innerHTML='<div class="row">Select a completed week. '+btn('past0','27 Nov ↗','link')+btn('past1','20 Nov ↗','link')+'</div>'
    side=''
    return
  }
  historyRows??=holdingSeries(d,trade,optionFee(trade))
  const r=historyRows[hour],last=historyRows.at(-1)
  const diff=last.close-r.close
  const timestamp=new Date((d.ts+hour*3600)*1000)
  const when=timestamp.toLocaleString('en-GB',{timeZone:'UTC',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})+' UTC'
  $('#metrics').innerHTML=metric('If closed at mark',money(r.close))+metric('Remaining EV',money(r.extra))+
    metric('Expected total if held',money(r.total))+metric('Positive remaining EV',r.views.filter(v=>v.net>0).length+' / '+r.views.length+' <small>views</small>')+
    metric('BTC at decision',fmt(r.spot))
  side=`<section><div class="section-title">${when}</div>
    ${slider('hour','Decision time',hour,0,d.hours,1,(d.hours-hour)+'h left')}
    <div class="split">${btn('yesterday','← 24h')}${btn('tomorrow','24h →')}</div>
    </section>
    <section><div class="section-title">Hold minus close</div>
    ${r.views.map(v=>pair(v.name,money(v.net))).join('')}
    <div class="help">Entry assumptions held fixed. Each hour uses the observed spot, remaining time and new marks. ${target!==null?'Tail override omitted.':''}</div>
    </section>
    <section>${reveal?(decision?pair(decision==='hold'?'You held':'You closed',money(decision==='hold'?last.close:r.close)):'')+pair('At expiry',money(last.close))+pair('Holding added',money(diff))+btn('reveal','Hide outcome ↺','link'):
      '<div class="section-title">What would you do?</div><div class="row">'+btn('exit','Close here','outline')+btn('hold','Hold to expiry','outline')+'</div>'}
    </section>`
  $('#readout').innerHTML=`<span>${reveal?'White continues to the settlement proxy.':'Drag to replay the week. The future stays hidden.'}</span>
    <span class="spacer">Entry mark ${usd(trade.premium)} &nbsp; / &nbsp; Current ${usd(r.mark)}</span>`
  holding($('#chart'),historyRows,hour,reveal,v=>{if(v!==hour){hour=v;decision=null;refresh()}})
}
function render(){
  historyRows=null
  if(view==='E'&&d.actual)$('#plot').innerHTML=chart('P&L · USD'+key('Close now')+key('Expected if held','gray')+'<span class="spacer">Holding adds <b class="green">+</b> / <b class="red">−</b></span>')
  drive=null
  header()
  if(view==='A') $('#plot').innerHTML=chart('BTC paths · '+(d.hours===168?'7 days':'7d 3h')+key('My distribution')+key('Market implied','dash')+'<span class="spacer">EV contribution <b class="red">−</b> / <b class="green">+</b></span>')
  if(view==='C') $('#plot').innerHTML=chart('P&L at expiry · USD'+key('Unhedged','gray')+'<span>• Hedged</span><span class="spacer">Click a point to replay its path</span>')
  if(view==='D') $('#plot').innerHTML=chart('Calendar P&L · USD'+key('My IV response')+key('Fixed IV · 2.5 pt steps','gray'))
  refresh()
}
function refresh(){
  weighted=weigh(d,cut,target)
  const current=$('aside')
  const temp=document.createElement('aside')
  const show={A:showA,B:showB,C:showC,D:showD,E:showE}
  show[view]()
  temp.innerHTML=side
  // Do not unmount the active range input during a drag.
  if(drive && current.querySelector('#'+drive) && temp.querySelector('#'+drive)){
    const input=current.querySelector('#'+drive)
    const old=input.closest('label'), fresh=temp.querySelector('#'+drive).closest('label')
    input.style.cssText=fresh.querySelector('input').style.cssText
    old.querySelector('b').textContent=fresh.querySelector('b').textContent
    const replacePeers=(a,b)=>{
      const peers=[...b.children]
      Array.from(a.children).forEach((el,i)=>{
        if(el===old)return
        if(el.contains(old))replacePeers(el,peers[i])
        else if(peers[i])el.replaceWith(peers[i])
      })
    }
    replacePeers(current,temp)
  }else current.replaceWith(temp)
  if(view==='A')$('#prob').disabled=weighted.base<=1e-10||weighted.base>=1-1e-10
  foot()
}
let side
function changeWeight(i,v){
  const rest=d.worlds.filter((_,j)=>i!==j),total=sum(rest,a=>a.weight)
  rest.forEach(a=>a.weight=(100-v)*(total?a.weight/total:1/rest.length))
  d.worlds[i].weight=v
}
let drive=null
document.addEventListener('input',e=>{
  if(e.target.type!=='range')return
  const id=e.target.id,v=Number(e.target.value)
  drive=id
  if(id==='hour'){hour=v;decision=null}
  else if(id.startsWith('weight'))changeWeight(Number(id.slice(-1)),v)
  else if(id==='prob')target=v/100
  else if(id==='fee')fee=v
  else if(id==='bps')bps=v
  else if(id==='iv')iv=v
  else if(id==='skew')skew=v
  else {d.worlds[fit][id]=v; simulate(d,fit);cache=null}
  refresh()
})
document.addEventListener('change',e=>{
  const id=e.target.id, v=Number(e.target.value)
  if(e.target.type==='range'){drive=null;return}
  if(id==='week'){week=v;reset();updateUrl()}
  if(id==='trade'){trade=d.strategies[v];decision=null}
  if(id==='strike'){strike=v;iv=d.back[strike].iv*100;spot=strike}
  render()
})
function act(action){
  if(keys.includes(action))return navigate(action)
  if(action==='prev'||action==='next')return navigate(keys[(keys.indexOf(view)+(action==='prev'?keys.length-1:1))%keys.length])
  if(action==='method')return explain()
  if(action==='close')return $('dialog').close()
  if(action==='reset')reset()
  if(action==='past0'||action==='past1'){week=Number(action.at(-1));reset();updateUrl()}
  if(action==='yesterday'||action==='tomorrow'){hour=clamp(hour+(action==='yesterday'?-24:24),0,d.hours);decision=null}
  if(action==='hold'||action==='exit'){decision=action;reveal=true}
  if(action==='reveal'){reveal=!reveal;twin=null;decision=null}
  if(action==='clear')target=null
  if(action==='zero')target=breakeven(weighted.paths,cut,profit(trade),weighted.base).root
  if(action.startsWith('trade'))trade=d.strategies[Number(action.slice(5))]
  if(action.startsWith('fit'))fit=Number(action.slice(3))
  if(action.startsWith('sort'))sort=action.slice(4)
  if(action.startsWith('rule'))rule=action.slice(4)
  if(action==='restore'){
    const w=d.worlds[fit].weight
    d.worlds[fit]=makeWeek(week).worlds[fit];d.worlds[fit].weight=w
    simulate(d,fit);cache=null
  }
  if(action==='equal')d.worlds.forEach(a=>a.weight=20)
  if(action==='challenge'){
    const shift=challenge(d,stats(weighted.paths,profit(trade)))
    d.worlds.forEach((a,i)=>a.weight=shift.weights[i])
    return navigate('A')
  }
  if(action==='match')iv=calendar(d,strike,fee).zero(spot)-skew*(spot/d.spot-1)*10
  if(action==='pin')spot=strike
  if(action==='flat'){iv=d.back[strike].iv*100;skew=0}
  if(['saved','hurt','twin'].includes(action)){
    const diff=p=>p.net-profit(trade)(p)
    const finish=reveal?d.actual.at(-1):chosen.s
    const base=reveal?hedge(d,trade,d.actual,rule,bps).net:diff(chosen)
    twin=action==='twin'?(reveal?{s:finish,series:d.actual}:chosen):null
    const score=p=>action==='twin'?Math.abs(diff(p)-base):action==='saved'?diff(p):-diff(p)
    const options=weighted.paths.filter(p=>p.w>0&&(action!=='twin'||Math.abs(p.s-finish)<=150))
    if(options.length) chosen=options.reduce((a,b)=>score(b)>score(a)?b:a)
    if(chosen===twin)twin=null
    reveal=false
  }
  render()
}
document.addEventListener('click',e=>{
  const el=e.target.closest('[data-action]')
  if(el)act(el.dataset.action)
})
document.addEventListener('keydown',e=>{
  if($('dialog').open||e.target.matches('input,textarea,select,[contenteditable]')||e.metaKey||e.altKey||e.ctrlKey)return
  if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();act(e.key==='ArrowRight'?'next':'prev')}
  if(e.key==='Enter'&&e.target.matches('tr'))act(e.target.dataset.action)
})
function explain(){
  $('dialog').innerHTML=`<div class="pair"><h3>What’s being priced?</h3>${btn('close','Close ×')}</div>
  <p><b>Archived Thalex marks</b> · ${date(d)} 2026, 0${d.hr}:00 UTC to ${expiry(d)}, 08:00 UTC. Index and option marks are the previous hourly bar’s close. One BTC per leg, no discounting. Friction of $${fee} per option leg covers the full holding period. Marks are not fills.</p>
  <p><b>Market</b> · A smooth nonnegative risk-neutral distribution fits ${Object.keys(d.front).length} call marks on a $250 grid with unit mass and a parity forward of $${fmt(d.forward)}. RMS price error $${d.rmse.toFixed(2)}. Thin wings depend on the fit. This is a pricing reference, not a frequency forecast. <a href="https://www.bankofengland.co.uk/-/media/boe/files/ccbs/resources/deriving-option-implied-probability-densities-for-foreign-exchange-markets.pdf" target="_blank" rel="noopener">Method background ↗</a></p>
  <p><b>Views</b> · Each starts with trailing hourly BTC realized volatility, zero drift and the app’s stochastic variance calibration, without jumps. 7d and Custom (14d RV) borrow 30d variance dynamics. Each view runs ${fmt(N)} hourly paths using common shocks. SE is one estimated Monte Carlo standard error, grouped by the 1,000 independent antithetic pairs across views. It excludes model uncertainty. All five start equally weighted. Windows overlap. The positive count measures sensitivity, not confidence. Erase EV moves the least weight required between active views to reach break-even, starting with the largest EV spread.</p>
  <p><b>Distribution</b> · Path opacity reflects the weight of each view and tail, capped for sparse samples. Both terminal densities use $550 Gaussian smoothing, with a peak scale per $1k. The red and green bars show each unsmoothed bin’s contribution to net EV. Plots crop distant tails. Metrics include all paths. Moving the rule clears the probability override. Overriding it rescales paths within each side proportionally across all views. Weights shown are before this adjustment.</p>
  <p><b>Trades</b> · All columns use the adjusted path weights. Lowest is the smallest active view EV. Tail is average P&L in the worst 5% of outcomes. Glyphs auto-scale by row. Compare risk before comparing raw dollars. Monte Carlo noise matters near zero.</p>
  <p><b>Hedge</b> · Fixed entry IV by strike, zero-rate Black–Scholes delta, index fills with a cost on turnover. No funding, basis, latency or margin. Dots show simulated expiry P&L. Colour on the vertical link shows hedge impact. Lower dots mark buys and sells.</p>
  <p><b>Calendar</b> · Long 25 Dec call, short front call, same strike. The back call is repriced at front expiry using a user-defined IV response (clipped to 1–250%). No independent IV shocks.</p>
  <p><b>Hold?</b> · Compare closing at the observed mark with the conditional expected expiry payoff. Restart the entry dynamics at the observed spot using the remaining hours, holding prior weights fixed. No terminal tail override, hedge or recalibration. Both choices assume the same total option costs. The gap is remaining EV before any incremental exit slippage.</p>
  <p><b>Reveal</b> · Recorded hourly index path, final index as settlement proxy and, for calendars, recorded back mark. The hedge is reconstructed. No future observations enter the fits. A single outcome cannot validate EV.</p>`
  $('dialog').showModal()
}
let resize
window.addEventListener('resize',()=>{clearTimeout(resize);resize=setTimeout(render,80)})
reset();render()
