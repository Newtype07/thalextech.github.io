import {scaleLinear, extent, quantileSorted} from 'd3'
import {settle} from './forecast.js'

const white='#eeeeef', grey='#8d9198', faint='#55585d', pos='#56d79f', neg='#fa6c79'
const num = new Intl.NumberFormat('en-US', {maximumFractionDigits:0})
export const usd = n => '$'+num.format(Math.abs(n))
export const signed = n => (n<-.5?'−':n>=.5?'+':'')+usd(n)
export const pct = n => (100*n).toFixed(1)+'%'
export const date = (d, year=false) => new Date(d+'T08:00:00Z').toLocaleDateString('en-GB',
  {timeZone:'UTC',day:'numeric',month:'short',year:year?'numeric':undefined})
const short = n => n<1000 ? usd(n) : '$'+(n/1000).toFixed(1)+'k'
const scale=(a,b,c,d)=>scaleLinear([a,b],[c,d])
const clamp=(v,a,b)=>Math.max(a,Math.min(v,b))
function closest(rows,score){
  let dist=Infinity, row
  for (const a of rows) {
    const v=score(a)
    if(v<dist){dist=v; row=a}
  }
  return row
}

export function paint(canvas){
  const w=canvas.clientWidth,h=canvas.clientHeight,r=Math.max(devicePixelRatio,2)
  const narrow=w<650, font=narrow?10.5:12
  const left=narrow?16:Math.max(58,w*.05), right=w-(narrow?55:Math.max(76,w*.08)), top=28, base=h-42
  if(canvas.width!==Math.round(w*r)||canvas.height!==Math.round(h*r)){
    canvas.width=w*r;canvas.height=h*r
  }
  const c=canvas.getContext('2d')
  c.setTransform(r,0,0,r,0,0)
  c.clearRect(0,0,w,h)
  c.lineJoin='round'
  function text(str,x,y,color=grey,align='left',size=font){
    c.fillStyle=color;c.textAlign=align
    c.font=size+'px "Helvetica Neue",Helvetica,Arial,sans-serif'
    c.fillText(str,x,y)
  }
  function dot(x,y,r,color=white){
    c.fillStyle=color;c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fill()
  }
  function line(x1,y1,x2,y2,color=faint,width=.8){
    c.strokeStyle=color;c.lineWidth=width;c.beginPath();c.moveTo(x1,y1);c.lineTo(x2,y2);c.stroke()
  }
  function curve(rows,x,y,color=white,width=1.2){
    c.strokeStyle=color;c.lineWidth=width;c.beginPath()
    rows.forEach((v,i)=>c.lineTo(x(v,i),y(v,i)))
    c.stroke()
  }
  function dash(on){c.setLineDash(on?[3,4]:[])}
  return {w,h,narrow,left,right,top,base,text,dot,line,curve,dash}
}

// One trace up to the observation, then intact, rebased historical paths.
// The fan never rescales to a future outcome while that outcome is hidden.
export function fan(g,r,prior,show,active){
  const {w,h,left,right,top,base,dot,text,line,curve,narrow}=g
  const {now,recent,similar,actual}=r
  const branches=[...recent.paths,...similar.paths]
  const last=prior?.tape?.spot
  const future=show&&actual ? actual.past.tape.spot : null
  const x=scale(-288,288,left,right)
  const join=x(0)
  const project=p=>p.past.tape.spot.map(s=>s*now.spot/p.past.tape.spot[0])
  const paths=branches.map(p=>({p,series:project(p)}))
  const [lo,hi]=extent([...(last||[]),...paths.flatMap(a=>a.series),...(future||[])])
  const y=scale(lo,hi,base-8,top+6)
  const point=active?.p
  if(last){
    curve(last,(_,i)=>x(i-288),y,white,1.35)
    dot(left,y(last[0]),2)
    if(w>=1060)text(usd(last[0]),left-9,y(last[0])+4,'#bfc1c5','right')
  }
  for(const a of paths){
    curve(a.series,(_,i)=>x(i),y,point||future?'#dbdfe712':'#e4e6ed52',narrow?.65:.85)
    dot(right,y(a.series.at(-1)),1.18,point||future?'#888b9238':'#bbbfc49a')
  }
  if(!point&&!future){
    const endings=paths.map(a=>a.series.at(-1)).sort((a,b)=>a-b)
    const labels=[.9,.5,.1].map(q=>{
      const v=quantileSorted(endings,q)
      return {q,v,at:y(v)}
    })
    let lastY=-100
    for(const {q,v,at} of labels){
      const ty=Math.max(at,lastY+(narrow?26:31))
      lastY=ty
      line(right+2,at,right+10,ty,grey)
      text(narrow?short(v):usd(v),right+14,ty+3,'#c6c8cb')
      text('P'+Math.round(q*100),right+14,ty+16,grey,'left',narrow?9:10)
    }
  }
  if(point||future){
    const a=point || actual
    const values=point?project(a):future
    curve(values,(_,i)=>x(i),y,white,1.45)
    if(point){
      for(const f of settle(now,a.past,true).fills){
        const direction=r.buy>r.sell?1:-1
        dot(x(f.time/300),y(f.price),2.3,direction*f.amount>0?pos:neg)
      }
    }
    const endY=y(values.at(-1))
    dot(right,endY,2.4)
    text(narrow?short(values.at(-1)):usd(values.at(-1)),right+9,endY+4,white)
  }
  dot(join,y(now.spot),3.1)
  const near=last?.slice(-Math.ceil(288*55/(join-left)))??[now.spot]
  const above=y(Math.max(...near))-15
  const below=y(Math.min(...near))+21
  const labelY=y(now.spot)-above<=below-y(now.spot)||below>base?above:below
  text(usd(now.spot),join-5,labelY,white,'right')
  const labels=narrow?[-288,0,288]:[-288,-144,0,144,288]
  labels.forEach(v=>text(v===0?'08:00 UTC':v===288?date(r.expiry):v===-288?date(prior?.day||now.day):'20:00',x(v),h-12,v?grey:white,v===-288?'left':'center'))
  return (mx,my)=>{
    if(show||mx<join+7||mx>right+18||my>base+14)return null
    const idx=clamp(Math.round(x.invert(mx)),0,288)
    const a=closest(paths,t=>Math.abs(y(t.series[idx])-my))
    return Math.abs(y(a.series[idx])-my)<20?{p:a.p,idx}:null
  }
}

// A fixed-width column for each replay, ordered by the credit required to sell
// or the debit affordable to buy. Each dot is a complete day, not an IV guess.
export function prices(g,r,active){
  const {left,right,top,base,w,h,line,text,curve,dot,dash,narrow}=g
  const side=r.buy>r.sell?'buy':'sell'
  const isBuy=side==='buy'
  const direction=isBuy?1:-1
  const mark=r.now.mark
  const bound=p=>p.value+direction*(-p.cost)
  const groups=[r.recent,r.similar]
  const max=Math.max(mark,...groups.flatMap(a=>a.paths.map(bound)))
  const min=Math.min(0,...groups.flatMap(a=>a.paths.map(bound)))
  const y=scale(min,max,base-10,top+18)
  const span=(right-left)/(narrow?2.16:2.33)
  const hits=[]
  dash(true);line(left,y(mark),right,y(mark),'#b2b4ba');dash(false)
  text('Mark',right+9,y(mark)-4)
  text(usd(mark),right+9,y(mark)+10,white)
  groups.forEach((group,i)=>{
    const start=i?right-span:left, end=start+span
    const sorted=group.paths.slice().sort((a,b)=>bound(a)-bound(b))
    const x=scale(0,sorted.length-1,start+4,end-4)
    const limit=mark+group[side].floor*direction
    sorted.forEach((p,j)=>{
      const x0=x(j),y0=y(bound(p))
      const dropped=isBuy?j===sorted.length-1:j===0
      line(x0,y(mark),x0,y0,dropped?'#393a3d':'#63676c',narrow?.65:1)
      dot(x0,y0,p===active?.p?4:2.15,dropped?'#707277':white)
      if(dropped)dot(x0,y0,1.15,'#000')
      hits.push({p,x:x0,y:y0})
    })
    line(start,y(limit),end,y(limit),white,1.45)
    const mid=(start+end)/2
    text(i?'30 similar starts':'Last 30 sessions',mid,h-23,'#d7d9de','center')
    text((isBuy?'Max. debit ':'Min. credit ')+(limit<0?'−':'')+usd(isBuy?Math.floor(limit):Math.ceil(limit)),mid,h-7,grey,'center')
  })
  for(const v of y.ticks(4)) if(!narrow&&Math.abs(y(v)-y(mark))>19)
    text(v<0?'−'+usd(v):usd(v),left-12,y(v)+3,grey,'right')
  return (mx,my)=>{
    const a=closest(hits,b=>Math.abs(b.x-mx))
    return Math.abs(a.x-mx)<span/50&&my<base+6?a:null
  }
}

export function rangeChart(g,r,pool,active){
  const {left,right,top,base,w,h,line,text,curve,dot,dash,narrow}=g
  const rows=[...pool,r.now], old=rows.slice(0,335)
  const iv=r.indexRV
  const value=a=>a.features[iv]
  const smallest=Math.min(...old.map(value)), largest=Math.max(...old.map(value))
  const extreme=value(r.now)>largest ? largest:smallest
  const x=scale(0,rows.length-1,left,right), y=scale(0,Math.max(...rows.map(value))*1.06,base,top)
  const draw=(items,offset,col)=>curve(items,(_,i)=>x(i+offset),v=>y(value(v)),col,1.3)
  draw(old,0,'#a5a8af')
  draw(rows.slice(334),334,white)
  line(x(334),top,x(334),base,'#3b3d40')
  dash(true);line(left,y(extreme),right,y(extreme),grey);dash(false)
  text((value(r.now)>largest?'High ':'Low ')+pct(extreme),left,y(extreme)-10,'#c5c6ca')
  dot(right,y(value(r.now)),3)
  text(pct(value(r.now)),right+9,y(value(r.now))+3,white)
  for(const i of [0,167,334]) text(i===334?'Last 30':date(rows[i].day),x(i),h-12,grey,i===0?'left':'center')
  if(active){dot(x(active.i),y(value(active.row)),3.6)}
  return mx=>{const i=clamp(Math.round(x.invert(mx)),0,rows.length-1);return {i,row:rows[i]}}
}

export function history(g,rows,hover){
  const {left,right,base,w,h,line,text,dot,curve,narrow}=g
  const end=base-h*.19
  const x=scale(0,rows.length-1,left,right)
  const [bottom,high]=extent([0,...rows.map(a=>a.sum)])
  const y=scale(bottom,high,end,29)
  const barY=base-h*.09, max=Math.max(...rows.map(a=>Math.abs(a.net)))
  const stroke=Math.max(.6,(right-left)/rows.length*.79)
  line(left,y(0),right,y(0),'#333')
  const steps=rows.flatMap((row,i)=>[{i,sum:rows[i-1]?.sum??0},{i,sum:row.sum}])
  curve(steps,v=>x(v.i),v=>y(v.sum),white,1.45)
  for(const [i,row] of rows.entries()){
    if(row.net)line(x(i),barY,x(i),barY-row.net/max*h*.1,row.net>0?pos:neg,stroke)
    if(row.decision.action!=='pass'){
      dot(x(i),y(row.sum),4.3,white);dot(x(i),y(row.sum),2.7,'#000')
    }
  }
  const final=rows.at(-1).sum
  dot(right,y(final),2.4)
  text(narrow?(final<0?'−':'+')+short(Math.abs(final)):signed(final),right+8,y(final)+4,white)
  for(const i of [0,Math.floor(rows.length/2),rows.length-1])
    text(date(rows[i].now.day,true),x(i),h-12,grey,i===0?'left':i===rows.length-1?'right':'center')
  if(hover){
    const {row,i}=hover
    line(x(i),24,x(i),base,'#606268')
    dot(x(i),y(row.sum),3.5,white)
  }
  return (mx,my)=>{
    const ring=rows.findIndex((a,j)=>a.decision.action!=='pass'&&Math.hypot(x(j)-mx,y(a.sum)-my)<6)
    const i=ring>=0?ring:clamp(Math.round(x.invert(mx)),0,rows.length-1)
    return {i,row:rows[i]}
  }
}
