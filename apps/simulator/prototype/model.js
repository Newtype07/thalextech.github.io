// Fixed snapshots for the throwaway decision prototype. Nothing here requests live quotes.
import weeks from './weeks.json' with {type:'json'}
import {createMarketProcess} from '../../../lib/market-model/path.js'
import {blackScholesGreeks} from '../../../lib/black-scholes.ts'
import {createDeltaHedge} from '../../../lib/delta-hedging/index.js'
import {randomLcg, randomNormal, sum} from 'd3'

export {weeks}
export const N = 2000, year = 365.25 * 24
export const clamp = (x,l,h) => Math.min(h,Math.max(l,x))
export const avg = (paths,fn) => sum(paths,p=>p.w*fn(p))
export const nearest = (a,v) => a.reduce((r,x)=> Math.abs(x-v)<Math.abs(r-v)?x:r)
export function makeWeek(index){
  const d=weeks[index], hours=176-d.hr
  const strikes=Object.keys(d.front).map(Number)
  const near=ratio=>nearest(strikes,d.spot*ratio)
  const k=near(1), down=near(.94), up=near(1.06), low=near(.88), high=near(1.12)
  const strategies=[
    ['Long straddle',[1,k,'C'],[1,k,'P']],
    ['Short straddle',[-1,k,'C'],[-1,k,'P']],
    ['Long strangle',[1,down,'P'],[1,up,'C']],
    ['Put spread',[1,down,'P'],[-1,low,'P']],
    ['Call spread',[1,up,'C'],[-1,high,'C']],
    ['Risk reversal',[-1,down,'P'],[1,up,'C']],
    ['Reverse risk reversal',[1,down,'P'],[-1,up,'C']],
    ['Iron condor',[1,low,'P'],[-1,down,'P'],[-1,up,'C'],[1,high,'C']],
    ['Long put',[1,down,'P']],
    ['Long call',[1,up,'C']]
  ].map(([name,...legs],id)=>{
    const premium=sum(legs,([n,k,type])=>n*d.front[k][type])
    const payoff=s=>{
      let value=-premium
      for(const [n,k,cp] of legs) value+=n*Math.max(0,cp==='C'?s-k:k-s)
      return value
    }
    return {name,id,legs,premium,payoff}
  })
  const worlds=d.fit.map(({days,rv,variance},i)=>{
    const v=variance??d.fit[1].variance
    return {name:i===4?'Custom':days+'d',rv:rv*100,rho:v.rho,sigma:v.sigma,mu:0,weight:20,variance:v}
  })
  const calendars=strikes.filter(k=>d.back[k] && Math.abs(k/d.spot-1)<.15)
  const backExpiry=Date.UTC(2026,11,25,8)/1000
  const backT=(backExpiry-d.ts-hours*3600)/(year*3600)
  return {...d,hours,k,strategies,worlds,calendars,backT}
}

// Keep identical shocks across fits and edits for paired comparisons.
export function simulate(d,i){
  const a=d.worlds[i]
  const rng=randomLcg(271136), draw=randomNormal.source(rng)()
  const tape=new Float64Array(2*d.hours)
  const variance={...a.variance,rho:a.rho,sigma:a.sigma}
  const engine=createMarketProcess({horizon:d.hours*3600,rv:a.rv/100,dynamics:'stochastic',
    profile:{status:'ready',variance,jumps:{intensity:0,logMean:0,logStdDev:0,logSecondMoment:0,compensatorMean:0}}})
  a.paths=Array.from({length:N},(_,j)=>{
    const series=new Float64Array(d.hours+1), state=engine.createState(d.spot)
    // Two normals per hour, no jumps. Pair adjacent paths, also for the error estimate.
    let index=0
    const normal=j%2 ? ()=>-tape[index++] : ()=>tape[index++]=draw()
    series[0]=d.spot
    for(let t=0;t<d.hours;t++) series[t+1]=engine.advance(state,t*3600,3600,normal,rng,a.mu/100)
    return {s:state.spot,series,i,j}
  })
}

export function weigh(d,cut,target){
  const paths=d.worlds.flatMap(a=>a.paths)
  const mass=sum(d.worlds,a=>a.weight)
  for(const p of paths) p.prior=p.w=d.worlds[p.i].weight/(mass*N)
  const base=sum(d.worlds,a=>a.weight*a.paths.filter(p=>p.s<cut).length)/(mass*N)
  const prob=base>1e-10 && base<1-1e-10 ? target??base : base
  if(prob!==base) for(const p of paths) p.w*=p.s<cut?prob/base:(1-prob)/(1-base)
  const q=sum(d.implied,(v,i)=>20000+i*250<cut?v:0)
  return {paths,base,prob,q}
}
export function stats(paths,fn){
  const values=paths.map(p=>({p,v:fn(p)})).sort((a,b)=>a.v-b.v)
  let ev=0,win=0,left=.05,es=0
  const sums=[0,0,0,0,0],weights=sums.slice()
  for(const {p,v} of values){
    ev+=p.w*v
    if(v>0) win+=p.w
    if(left>0){const w=Math.min(left,p.w); es+=v*w; left-=w}
    sums[p.i]+=p.w*v
    weights[p.i]+=p.w
  }
  const byFit=sums.map((v,i)=>weights[i]>0?v/weights[i]:null)
  const active=byFit.filter(v=>v!==null)
  return {ev,win,es:es/.05,byFit,worst:Math.min(...active),positive:active.filter(v=>v>0).length,total:active.length}
}
export function breakeven(paths,cut,pnl,base){
  const below=avg(paths,p=>p.s<cut?pnl(p):0)
  const lo=sum(paths,p=>p.s<cut?p.prior*pnl(p):0)/base
  const hi=sum(paths,p=>p.s>=cut?p.prior*pnl(p):0)/(1-base)
  const root=hi/(hi-lo)
  return {below,lo,root:root>=0&&root<=1?root:null}
}
export function hedge(d,trade,series,rule,bps,trace=false){
  const band=rule.startsWith('Δ')
  const h=createDeltaHedge({timing:'scheduled',period:3600*(band?1:parseInt(rule)),threshold:band?Number(rule.slice(1))/100:0,tolerance:0,hedgeBps:bps})
  const fills=[]
  let row
  for(let t=0;t<=d.hours;t++){
    const price=series[t]
    let delta=0
    if(t<d.hours) for(const [n,k,cp] of trade.legs)
      delta+=n*blackScholesGreeks(price,k,(d.hours-t)/year,d.front[k].iv,0,cp==='C'?'call':'put').delta
    row=h.observe({time:t*3600,price,delta,phase:t===0?'entry':t===d.hours?'exit':'observe'})
    if(trace&&row.fill) fills.push(row.fill)
  }
  return {net:row.netPnl,fees:row.fees,count:row.tradeCount,fills}
}

export function calendar(d,k,cost){
  const debit=d.back[k].C-d.front[k].C
  const value=(price,iv)=>blackScholesGreeks(price,k,d.backT,iv/100,0,'call').price-Math.max(0,price-k)-debit-cost*2
  function zero(price){
    let lo=0,hi=300
    for(let i=0;i<20;i++){
      const mid=(lo+hi)/2
      if(value(price,mid)>0) hi=mid
      else lo=mid
    }
    return hi
  }
  return {debit,value,zero,cost:cost*2}
}

// Cluster by independent shock pair across all five views. With a fixed tail
// probability the two conditional means have separate normalizations.
export function errorOfMean(paths,fn,ev,cut,override){
  const pairSums=new Float64Array(N/2)
  const centers=[ev,ev]
  if(override!==null){
    const mass=[0,0],total=[0,0]
    for(const p of paths){
      const i=+(p.s<cut)
      mass[i]+=p.w;total[i]+=p.w*fn(p)
    }
    for(let i=0;i<2;i++)if(mass[i])centers[i]=total[i]/mass[i]
  }
  for(const p of paths)pairSums[p.j>>1]+=p.w*(fn(p)-centers[+(p.s<cut)])
  return Math.sqrt(sum(pairSums,v=>v*v)*pairSums.length/(pairSums.length-1))
}

// Move probability from the most favorable views into the least favorable
// until the mix is at zero EV. Each transfer uses the largest available gap.
export function challenge(d,s){
  const direction=Math.sign(s.ev)
  const order=s.byFit.map((v,i)=>({i,v:v*direction})).filter(({i})=>s.byFit[i]!==null).sort((a,b)=>b.v-a.v)
  const sink=order.pop()
  if(!direction||sink.v>=0)return null
  let remaining=Math.abs(s.ev)*100,moved=0
  const weights=d.worlds.map(a=>a.weight)
  for(const {v,i} of order){
    if(v<=sink.v||remaining<=1e-8)break
    const amount=Math.min(weights[i],remaining/(v-sink.v))
    weights[i]-=amount;weights[sink.i]+=amount
    remaining-=amount*(v-sink.v);moved+=amount
  }
  return {weights,moved,name:d.worlds[sink.i].name}
}

// Re-start the entry process from each observed spot with the remaining
// horizon. Use common path prefixes and fixed entry weights, no tail edits.
export function holdingSeries(d,trade,fee){
  const active=d.worlds.filter(a=>a.weight>0)
  return d.actual.map((observed,t)=>{
    const spot=t===0?d.spot:observed
    const remaining=d.hours-t
    const mark=remaining?sum(trade.legs,([n,k,cp])=>n*d.marks[k+cp][t]):trade.payoff(spot)+trade.premium
    const close=mark-trade.premium-fee
    const views=active.map(a=>{
      let value=0
      for(const p of a.paths)value+=trade.payoff(spot*p.series[remaining]/d.spot)
      return {name:a.name,net:remaining?value/N-fee-close:0,w:a.weight/100}
    })
    const extra=sum(views,v=>v.w*v.net)
    return {t,spot,mark,close,views,extra,total:close+extra}
  })
}
