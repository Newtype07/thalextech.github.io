// Fixed paper rule. The current session's future tape is never an input to forecast().
import {blackScholesGreeks} from '../../../../lib/black-scholes.ts'
import {createDeltaHedge} from '../../../../lib/delta-hedging/index.js'

export const sampleSize = 30
const mean = a => a.reduce((x,y) => x + y, 0) / a.length

function matches(now, history) {
  // Select on the pre-entry state only. The older cohort excludes all recent replays.
  const scales = now.features.map((_,j) => {
    const data = history.map(d => d.features[j])
    const center = mean(data)
    return Math.sqrt(mean(data.map(v => (v-center)**2))) || 1
  })
  function distance(day) {
    return day.features.reduce((d,v,j) => d + ((v-now.features[j])/scales[j])**2, 0)
  }
  return history.slice().sort((a,b) => distance(a)-distance(b)).slice(0, sampleSize)
}

// Replay continuous sessions, keeping spot returns and relative held-strike IV moves together.
// One shared long hedge determines both sides, since the assumed trading costs are symmetric.
export function settle(now, past, trace = false) {
  const {spot, strike, iv, mark} = now
  const tape = past.tape
  const scale = spot / tape.spot[0]
  const engine = createDeltaHedge({timing:'scheduled', period:3600, threshold:0, tolerance:0, hedgeBps:1})
  const fills = []
  let hedge
  for (let h=0; h<=24; h++) {
    const price = tape.spot[h*12]*scale
    const vol = h===24 ? 0 : iv*tape.iv[h]/tape.iv[0]
    const call = blackScholesGreeks(price, strike, (24-h)/8766, vol, 0, 'call')
    hedge = engine.observe({time:h*3600, price, delta:h===24?0:2*call.delta-1,
      phase:h===0?'entry':h===24?'exit':'observe'})
    if (trace && hedge.fill) fills.push(hedge.fill)
  }
  const settlement = tape.settle*scale
  const intrinsic = Math.abs(settlement-strike)
  const value = intrinsic+hedge.grossPnl
  const cost = spot*.001+hedge.fees
  return {past, value, cost, buy:value-cost-mark, sell:mark-value-cost, settlement,
    intrinsic, hedge:hedge.grossPnl, fills}
}

function evaluate(now, cohort) {
  const paths = cohort.map(day => settle(now, day))
  function stress(side) {
    const pnls = paths.map(p => p[side])
    const ev = mean(pnls)
    return {ev, floor:(ev*paths.length - Math.max(...pnls))/(paths.length-1)}
  }
  return {paths, buy:stress('buy'), sell:stress('sell')}
}

export function forecast(now, history) {
  const older = history.slice(0, -sampleSize)
  const recent = evaluate(now, history.slice(-sampleSize))
  const similar = evaluate(now, matches(now,older))
  const buy = Math.min(recent.buy.floor, similar.buy.floor)
  const sell = Math.min(recent.sell.floor, similar.sell.floor)
  const outside = [0,1].some(j => {
    const rv = older.map(d => d.features[j])
    return now.features[j] < Math.min(...rv) || now.features[j] > Math.max(...rv)
  })
  const side = outside ? 'pass' : buy>0 ? 'buy' : sell>0 ? 'sell' : 'pass'
  return {now,recent,similar,outside,side,buy,sell}
}

export function walkForward(archive) {
  const history=[], results=[]
  for(const day of archive){
    const {tape,...now} = day
    if(history.length>=365){
      const f=forecast(now,history.slice(-365))
      const actual=tape ? settle(now,day) : null
      results.push({...f,actual})
    }
    if(tape) history.push(day)
  }
  return results
}

// A second, exploratory veto. Past proposals are scored even if vetoed. Today's
// held-out result only enters memory after recording today's decision.
export function review(results) {
  const prior={buy:[],sell:[]}
  for (const r of results) {
    const calls = prior[r.side] || []
    const record = calls.length ? mean(calls) : null
    const block = r.outside ? 'range' : r.side==='pass' ? 'price'
      : calls.length<20 ? 'few' : record<=0 ? 'loss' : null
    r.decision = {block, action:block?'pass':r.side, record, count:calls.length}
    if (r.actual && r.side!=='pass') calls.push(r.actual[r.side]*100000/r.now.spot)
  }
  return results
}
