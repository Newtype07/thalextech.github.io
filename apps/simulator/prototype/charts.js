import {scaleLinear,range,max,quantileSorted} from 'd3'
import {avg,hedge,clamp} from './model.js'

const white='#fafafa', gray='#98989d', faint='#46464a', green='#56daa4', red='#ff727a'
export const fmt=x=>Math.round(x).toLocaleString('en-US')
export const usd=x=>(x<-.5?'−':x>=.5?'+':'')+'$'+fmt(Math.abs(x))
export const pct=x=>(x*100).toFixed(1)+'%'
const k=x=>Math.abs(x)<1000?fmt(x):+(x/1000).toFixed(1)+'k'
const scale=(a,b,c,d)=>scaleLinear([a,b],[c,d])
function pen(canvas){
  const w=canvas.clientWidth,h=canvas.clientHeight,r=Math.max(2,devicePixelRatio)
  canvas.width=w*r;canvas.height=h*r
  const c=canvas.getContext('2d')
  c.scale(r,r)
  c.font=(w<600?'10':'11.5')+'px "Helvetica Neue",Helvetica,Arial,sans-serif'
  c.lineJoin='round'
  function text(str,x,y,color=gray,align='left'){
    c.fillStyle=color;c.textAlign=align;c.fillText(str,x,y)
  }
  function line(a,b,x,y,color=faint,width=1){
    c.strokeStyle=color;c.lineWidth=width;c.beginPath();c.moveTo(a,b);c.lineTo(x,y);c.stroke()
  }
  function dot(x,y,r,color=white){
    c.fillStyle=color;c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fill()
  }
  function curve(list,x,y,color=white,width=1){
    c.beginPath();c.strokeStyle=color;c.lineWidth=width
    list.forEach((v,i)=>c.lineTo(x(v,i),y(v,i)))
    c.stroke()
  }
  return {c,w,h,line,text,dot,curve}
}
function smooth(data,width){
  const radius=Math.ceil(width*3.5)
  return data.map((_,i)=>{
    let v=0
    for(let j=-radius;j<=radius;j++) v+=(data[i+j]||0)*Math.exp(-.5*(j/width)**2)
    return v/(width*Math.sqrt(2*Math.PI))
  })
}
export function density(canvas,d,paths,pnl,cut,target,reveal,oncut){
  const {c,w,h,line,text,curve,dot}=pen(canvas)
  const left=w<600?31:47, end=w*.58, mid=w*.879, top=19, bottom=h-29
  const span=Math.round(d.spot*(d.spot<50000?.37:.265)/500)*500
  const lo=Math.round(d.spot/500)*500-span, hi=lo+span*2
  const x=scale(0,d.hours,left,end), y=scale(lo,hi,bottom,top)
  const n=Math.floor((bottom-top)/3.3),step=(hi-lo)/n
  const prices=range(n).map(i=>lo+(i+.5)*step), values=Array(n).fill(0), bins=values.slice()
  const bin=s=>Math.floor((s-lo)/step)
  for(const p of paths){
    const j=bin(p.s)
    if(j>=0&&j<n){values[j]+=p.w*pnl(p); bins[j]+=p.w}
  }

  const width=550/step, mine=smooth(bins,width),q=prices.map(s=>d.implied.reduce((a,p,i)=>a+p*Math.exp(-.5*((20000+i*250-s)/550)**2),0)/(width*Math.sqrt(2*Math.PI)))
  const dx=scale(0,Math.max(max(mine),max(q)),0,w*.155)
  const lim=max(values,Math.abs)||1, ex=scale(0,lim,0,w*.103)
  for(const v of y.ticks(7)) if(Math.abs(y(v)-y(cut))>17) text(k(v),left-10,y(v)+4,gray,'right')
  c.save();c.beginPath();c.rect(left,top,w-left,bottom-top);c.clip()
  // Cache the cloud when scrubbing the threshold. During weight edits, blend
  // one cached layer per view and side, so the trace geometry stays still.
  const signature=[w,h,canvas.width,canvas.height,target===null?'all':cut].join('/')
  if(canvas.signature!==signature){
    canvas.signature=signature
    canvas.layers=d.worlds.flatMap(a=>{
      const groups=target===null?[a.paths]:[a.paths.filter(p=>p.s<cut),a.paths.filter(p=>p.s>=cut)]
      return groups.filter(group=>group.length).map(group=>{
        const layer=document.createElement('canvas')
        layer.width=Math.ceil(end*2);layer.height=h*2
        const ctx=layer.getContext('2d')
        ctx.scale(2,2);ctx.strokeStyle='rgba(255,255,255,.083)';ctx.lineWidth=.68
        const n=Math.min(group.length,225)
        for(let i=0;i<n;i++){
          const p=group[Math.floor((i+.5)*group.length/n)]
          ctx.beginPath()
          p.series.forEach((v,j)=>ctx.lineTo(x(j),y(v)))
          ctx.stroke()
        }
        return {layer,group,n}
      })
    })
  }
  c.save()
  c.globalCompositeOperation='screen'
  for(const {layer,group,n} of canvas.layers){
    const opacity=group[0].w*group.length*1000/n
    for(let i=0;i<Math.min(5,opacity);i++){
      c.globalAlpha=Math.min(1,opacity-i)
      c.drawImage(layer,0,0,layer.width/2,h)
    }
  }
  c.restore()
  line(end,top,end,bottom,'#4b4b50',.7)
  line(mid,top,mid,bottom,'#434346',.7)
  for(let i=0;i<n;i++){
    const v=y(prices[i])
    line(end,v,end+dx(mine[i]),v,'#bdbdc1',1.45)
    line(mid,v,mid+ex(values[i]),v,values[i]>0?green:red,1.9)
  }
  curve(mine,p=>end+dx(p),(_,i)=>y(prices[i]),white,1.4)
  c.setLineDash([4,3]);curve(q,p=>end+dx(p),(_,i)=>y(prices[i]),'#a8a8ad',1.6);c.setLineDash([])
  if(reveal&&d.actual){
    curve(d.actual,(_,i)=>x(i),y,'#000',3.3)
    curve(d.actual,(_,i)=>x(i),y,white,1.65)
    dot(end,y(d.actual.at(-1)),3)
  }
  c.restore()
  dot(left,y(d.spot),2.6)
  text('BTC',left-10,10,gray,'right')
  text(w<600?'P':'Probability',end+3,10)
  text(w<600?'EV':'EV / $'+fmt(step)+' bin',mid,10,gray,'center')
  for(let t=0;t<=(d.hours===168&&w>=600?168:132);t+=w<600?72:24) text(t?'+'+t/24+'d':'Spot',x(t),h-6,gray,'center')
  if(d.hours!==168||w<600) text('Expiry',end,h-6,gray,'center')
  if(w>=600)text(pct(Math.max(max(mine),max(q))*1000/step)+' / $1k',end+w*.09,h-6,gray,'center')
  text('±$'+fmt(lim),mid,h-6,gray,'center')
  function threshold(v){
    const yy=y(v)
    line(left,yy,w,yy,'#eee',.85)
    dot(left,yy,3.8)
    text(k(v),left-10,yy+4,white,'right')
  }
  threshold(cut)
  canvas.style.cursor='ns-resize'
  canvas.onpointerdown=e=>{
    canvas.setPointerCapture(e.pointerId)
    const b=canvas.getBoundingClientRect()
    const move=e=>oncut(clamp(Math.round(y.invert(e.clientY-b.top)/500)*500,lo+1000,hi-1000))
    canvas.onpointermove=move
    canvas.onlostpointercapture=()=>canvas.onpointermove=null
    move(e)
  }
}

export function paired(canvas,d,paths,trade,fee,rule,bps,chosen,twin,reveal,onpick){
  const {c,w,h,line,text,curve,dot}=pen(canvas)
  const left=w<550?44:62, right=w-17, bottom=h*.56
  const pool=paths.filter(p=>p.w>0)
  const q=(fn,v)=>quantileSorted(pool.map(fn).sort((a,b)=>a-b),v)
  const s=reveal?d.actual.at(-1):d.spot
  const x=scale(Math.min(q(p=>p.s,.002),s,chosen.s)-400,Math.max(q(p=>p.s,.998),s,chosen.s)+400,left,right)
  const plain=s=>trade.payoff(s)-fee
  const p=reveal?{s,series:d.actual}:chosen
  const log=hedge(d,trade,p.series,rule,bps,true)
  const net=plain(p.s)+log.net
  const twinNet=twin?plain(twin.s)+hedge(d,trade,twin.series,rule,bps).net:0
  const bounds=[twinNet,...x.domain().map(plain),...trade.legs.map(l=>plain(l[1])),net,0]
  const y=scale(Math.min(...bounds,q(p=>p.net,.003))-200,Math.max(...bounds,q(p=>p.net,.997))+200,bottom,12)
  for(const v of y.ticks(5)) text((v<0?'−':'')+k(Math.abs(v)),left-9,y(v)+4,gray,'right')
  for(const v of x.ticks(w<560?4:8)) text(k(v),x(v),bottom+18,gray,'center')
  line(left,y(0),right,y(0))
  c.save();c.beginPath();c.rect(left,0,right-left,bottom);c.clip()
  for(const a of pool) dot(x(a.s),y(a.net),1.05,'rgba(255,255,255,'+Math.min(.9,.26*a.w*paths.length)+')')
  curve([...x.domain(),...trade.legs.map(l=>l[1])].sort((a,b)=>a-b),x,v=>y(plain(v)),'#99999d',1.3)
  const color=log.net>0?green:red
  line(x(p.s),y(plain(p.s)),x(p.s),y(net),color,1.4)
  dot(x(p.s),y(plain(p.s)),3,white);dot(x(p.s),y(net),4.3,color)
  c.restore()
  const low=Math.min(...p.series,...(twin?.series??[])),high=Math.max(...p.series,...(twin?.series??[]))
  const time=scale(0,d.hours,left,right),price=scale(low,high,h-27,bottom+66)
  text(reveal?'Observed BTC':d.worlds[p.i].name+'  ·  Path '+(p.j+1),left,bottom+47,white)
  text(w>580?log.count+' fills    ·    $'+fmt(log.fees)+' cost    ·    Hedge '+usd(log.net):usd(log.net),right,bottom+47,color,'right')
  text(k(high),left-9,price(high)+4,gray,'right');text(k(low),left-9,price(low)+4,gray,'right')
  if(twin&&!reveal){
    curve(twin.series,(_,i)=>time(i),price,'#929297',1.25)
    dot(x(twin.s),y(twinNet),4,'#aaa')
  }
  curve(p.series,(_,i)=>time(i),price,white,1.15)
  for(const fill of log.fills) dot(time(fill.time/3600),price(fill.price),2.45,fill.amount>0?green:red)
  for(let i=0;i<=168;i+=w<500?48:24) text(i?'+'+i/24+'d':'Entry',time(i),h-4,gray,'center')
  canvas.onpointerdown=e=>{
    if(e.offsetY>bottom+14)return
    let near,dist=Infinity
    for(const a of pool){
      const metric=(x(a.s)-e.offsetX)**2+(y(a.net)-e.offsetY)**2
      if(metric<dist){dist=metric;near=a}
    }
    onpick(near)
  }
  return {net,plain:plain(p.s),s:p.s}
}

export function calendarFan(canvas,d,paths,cal,strike,ivAt,reveal,setSpot,selected){
  const {c,w,h,line,text,curve,dot}=pen(canvas)
  const left=w<550?43:58,right=w-(w<550?25:76),bottom=h*.72
  const x=scale(d.spot*.75,d.spot*1.25,left,right)
  const low=Math.max(5,Math.round(d.back[strike].iv*20)*5-30),high=low+65
  const xs=[...range(...x.domain(),65),strike,x.domain()[1]].sort((a,b)=>a-b)
  const f=s=>cal.value(s,ivAt(s))
  const y=scale(Math.min(cal.value(x.domain()[0],low),cal.value(x.domain()[1],low),...xs.map(f),-cal.debit-200),Math.max(cal.value(strike,high),...xs.map(f))+400,bottom,12)
  for(const v of y.ticks(6)) text((v<0?'−':'')+k(Math.abs(v)),left-9,y(v)+4,gray,'right')
  line(left,y(0),right,y(0))
  for(let iv=low;iv<=high;iv+=2.5) curve(xs,x,s=>y(cal.value(s,iv)),'rgba(230,230,230,'+(.15+.45*(iv-low)/(high-low))+')',.8)
  for(const iv of [low,high]) text(iv+'% IV',x(strike)+5,y(cal.value(strike,iv))-6,gray)
  curve(xs,x,s=>y(f(s)),white,1.9)
  const bins=Array(105).fill(0)
  for(const p of paths){
    const j=Math.floor((x(p.s)-left)/(right-left)*bins.length)
    if(j>=0&&j<bins.length)bins[j]+=p.w
  }
  const base=h-27,bw=(right-left)/bins.length,amp=max(bins)
  text('P',left-9,base-4,gray,'right')
  text(pct(amp),left-9,bottom+26,gray,'right')
  bins.forEach((v,i)=>line(left+bw*(i+.5),base,left+bw*(i+.5),base-v/amp*(base-bottom-22),'#aaa',bw*.58))
  for(const v of x.ticks(w<600?4:8)) text(k(v),x(v),h-5,gray,'center')
  line(x(selected),10,x(selected),base,'#aaa',.8)
  dot(x(selected),y(f(selected)),4)
  if(reveal){
    const a=d.actual.at(-1),v=d.back[strike].exit.C-Math.max(0,a-strike)-cal.debit-cal.cost
    dot(x(a),y(v),4,v>0?green:red)
    text('Mark '+usd(v),x(a)+9,y(v)-8,white)
  }
  canvas.onpointerdown=e=>{
    canvas.setPointerCapture(e.pointerId)
    const move=e=>setSpot(clamp(Math.round(x.invert(e.offsetX)/100)*100,...x.domain()))
    canvas.onpointermove=move;canvas.onlostpointercapture=()=>canvas.onpointermove=null;move(e)
  }
}

export function holding(canvas,rows,now,reveal,change){
  const {c,w,h,line,text,curve,dot}=pen(canvas)
  const left=w<600?42:60,right=w-20,split=h*.52,base=h-27
  const x=scale(0,rows.length-1,left,right),point=rows[now]
  const seen=rows.slice(0,now+1),data=reveal?rows:seen
  const marks=data.flatMap(r=>[r.close,r.total])
  const ev=data.flatMap(r=>r.views.map(v=>v.net))
  const y=scale(Math.min(0,...marks)-80,Math.max(0,...marks)+80,split,12).nice(5)
  const z=scale(Math.min(0,...ev)-50,Math.max(0,...ev)+50,base,split+59).nice(4)
  for(const [a,count] of [[y,4],[z,3]]){
    for(const v of a.ticks(count))text((v<0?'−':'')+k(Math.abs(v)),left-9,a(v)+4,gray,'right')
    line(left,a(0),right,a(0),faint)
  }
  for(const r of seen)line(x(r.t),y(r.close),x(r.t),y(r.total),r.extra>0?'#31866a':'#ae4149',Math.max(1,(right-left)/230))
  curve(seen,r=>x(r.t),r=>y(r.total),'#adadb2',1.25)
  curve(data,r=>x(r.t),r=>y(r.close),white,1.55)
  text('Remaining EV  ·  USD',left,split+34,white)
  text(w<510?'Views in grey':'Individual views in grey  /  blend in white',right,split+34,gray,'right')
  point.views.forEach((v,i)=>curve(seen,r=>x(r.t),r=>z(r.views[i].net),'#717177',.9))
  curve(seen,r=>x(r.t),r=>z(r.extra),white,1.75)
  const nx=x(now)
  for(const [a,b] of [[6,split],[split+51,base]])line(nx,a,nx,b,'#a5a5a7',.8)
  dot(nx,y(point.close),3.7)
  dot(nx,z(point.extra),3.7,point.extra>=0?green:red)
  for(let t=0;t<=168;t+=w<600?48:24)text(t?'+'+t/24+'d':'Entry',x(t),h-4,gray,'center')
  if(w<600)text('+7d',right,h-4,gray,'center')
  if(reveal)dot(right,y(rows.at(-1).close),3)
  canvas.style.cursor='ew-resize'
  canvas.onpointerdown=e=>{
    canvas.setPointerCapture(e.pointerId)
    const move=e=>change(clamp(Math.round(x.invert(e.offsetX)),0,rows.length-1))
    canvas.onpointermove=move;canvas.onlostpointercapture=()=>canvas.onpointermove=null;move(e)
  }
}
