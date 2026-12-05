(function(root){
 'use strict';
 const L=typeof module!=='undefined'&&module.exports?require('./core.js'):root.Ledger;
 const D=typeof module!=='undefined'&&module.exports?require('./daily.js'):root.DailyLedger;
 const round=n=>Math.round(n*100)/100,WISH_WAIT=48*3600*1000;
 const dayRecorded=d=>!!d&&(d.meals.some(x=>x.actual!==null)||d.other.some(x=>x.actual!==null));
 const daySpent=d=>d?round(d.meals.reduce((n,x)=>n+(x.actual??0),0)+d.other.reduce((n,x)=>n+(x.actual??0),0)):0;
 function analyze(c,key){
  const stats=L.stats({...c,key}),dates=L.dates(key),daily=dates.map(date=>({date,recorded:dayRecorded(c.days[date]),spent:Math.round(L.breakdown(c,date).reduce((n,x)=>n+x.actual,0)*100)/100}));
  const categories={};for(const x of [...Object.values(c.days).flatMap(d=>d.other),...(c.undatedOther||[])])categories[x.category]=(categories[x.category]||0)+(x.actual??0);
  let cumulative=0;daily.forEach(x=>{cumulative=Math.round((cumulative+x.spent)*100)/100;x.cumulative=cumulative;});
  return {stats,daily,categories:Object.entries(categories).map(([name,spent])=>({name,spent:Math.round(spent*100)/100})).filter(x=>x.spent>0).sort((a,b)=>b.spent-a.spent),undated:[...L.fixedRows(c).filter(x=>x.date===null),...(c.undatedOther||[])].reduce((n,x)=>n+(x.actual??0),0)};
 }
 function monthDates(key){const [y,m]=key.split('-').map(Number),last=new Date(y,m,0).getDate();return Array.from({length:last},(_,i)=>`${key}-${String(i+1).padStart(2,'0')}`);}
 // 本期節奏：今日可用（剩餘預算÷剩餘天數）、依步調推估期末花費、記帳完整率、儲蓄率、零支出日。
 // 未記帳的日子是「未知」不是 0：推估時以已記帳日的平均補上。
 function pace(c,key,today){
  const dates=L.dates(key),s=L.stats({...c,key}),b=D.budgetStatus(c,key,s),inCycle=dates.includes(today),finished=today>dates.at(-1);
  const past=dates.filter(d=>d<=today),recorded=past.filter(d=>dayRecorded(c.days[d])),future=dates.filter(d=>d>today).length;
  const datedSpent=round(past.reduce((n,d)=>n+daySpent(c.days[d]),0)),variableSpent=round(s.buckets.meals.spent+s.buckets.other.spent);
  const perDay=recorded.length?datedSpent/recorded.length:null,todaySpent=inCycle?daySpent(c.days[today]):0;
  const projectedVariable=finished?variableSpent:perDay===null?null:round(variableSpent+perDay*(future+past.length-recorded.length));
  const projectedTotal=projectedVariable===null?null:round(projectedVariable+Math.max(b.fixedReserve,s.buckets.fixed.spent));
  const savings=c.budgets?c.budgets.savings:c.savingTarget;
  const savingRate=!c.income?null:finished?round((c.income-s.spent)/c.income*100):projectedTotal===null?null:round((c.income-projectedTotal)/c.income*100);
  let streak=0,longest=0,noSpend=0;
  for(const d of past){const day=c.days[d];if(dayRecorded(day)&&daySpent(day)===0){noSpend++;streak++;longest=Math.max(longest,streak);}else streak=0;}
  return {days:dates.length,elapsed:past.length,daysLeft:inCycle?dates.filter(d=>d>=today).length:0,inCycle,finished,
   todaySpent,todayAllowance:inCycle&&b.remainingTotal!==null?round((b.remainingTotal+todaySpent)/dates.filter(d=>d>=today).length):null,
   pool:b.pool,variableSpent,projectedVariable,projectedOver:b.pool===null||projectedVariable===null?null:round(projectedVariable-b.pool),
   recordedDays:recorded.length,recordRate:past.length?round(recorded.length/past.length*100):null,
   savingRate,targetRate:!c.income||savings===null?null:round(savings/c.income*100),noSpendDays:noSpend,longestNoSpend:longest,
   leftover:finished&&c.income!==null?round(c.income-s.spent):null};
 }
 // 極簡指標：「想要」佔「其他」的比例，以及訂閱的每日持有成本。
 function minimal(c,key){
  const others=[...Object.values(c.days).flatMap(d=>d.other),...(c.undatedOther||[])];
  const otherSpent=round(others.reduce((n,x)=>n+(x.actual??0),0)),want=round(others.filter(x=>x.want).reduce((n,x)=>n+(x.actual??0),0));
  const subs=L.fixedRows(c).filter(x=>x.parent==='subscription'),monthly=round(subs.reduce((n,x)=>n+(x.actual??x.budget??0),0));
  return {otherSpent,want,wantShare:otherSpent?round(want/otherSpent*100):null,subscriptions:subs.length,subscriptionMonthly:monthly,subscriptionDaily:round(monthly/L.dates(key).length)};
 }
 // 最低生活成本：近三期（記帳超過半期）的三餐＋固定支出，三餐依記帳天數換算成整期；沒有歷史時改用本期預算。
 function minLifeCost(state,key){
  const values=[];
  for(const k of Object.keys(state.cycles).filter(k=>k<key).sort().slice(-3)){
   const c=L.effective(state,k),ds=L.dates(k),rec=ds.filter(d=>dayRecorded(c.days[d])).length;if(rec<ds.length/2)continue;
   const s=L.stats({...c,key:k});values.push(s.buckets.meals.spent/rec*ds.length+Math.max(s.buckets.fixed.spent,s.buckets.fixed.budget??0));
  }
  if(values.length)return {value:round(values.reduce((n,x)=>n+x,0)/values.length),basis:'history',cycles:values.length};
  const b=state.cycles[key]?L.effective(state,key).budgets:null;
  return b&&b.meals!==null&&b.fixed!==null?{value:round(b.meals+b.fixed),basis:'budget',cycles:0}:{value:null,basis:null,cycles:0};
 }
 function emergency(state,key){
  const cost=minLifeCost(state,key),target=state.emergencyMonths??6;
  return {...cost,target,months:state.savings!==null&&cost.value>0?round(state.savings/cost.value):null,goal:cost.value===null?null:round(cost.value*target)};
 }
 // 先存後花：依百分比換算預算，全部無條件捨去；比例合計 100% 時，零頭歸入儲蓄。
 function allocate(income,pct){
  const out={};for(const k of ['fixed','meals','other','savings'])out[k]=Math.floor(income*pct[k]/100);
  if(['fixed','meals','other','savings'].reduce((n,k)=>n+pct[k],0)===100)out.savings+=income-out.fixed-out.meals-out.other-out.savings;
  return out;
 }
 function wishes(state,now=Date.now()){
  const list=state.wishlist||[];
  return {waiting:list.filter(w=>w.status==='waiting').map(w=>({...w,ready:now-w.addedAt>=WISH_WAIT,hoursLeft:Math.max(0,Math.ceil((w.addedAt+WISH_WAIT-now)/3600000))})),
   decided:list.filter(w=>w.status!=='waiting').sort((a,b)=>b.addedAt-a.addedAt).slice(0,5),saved:round(list.filter(w=>w.status==='skipped').reduce((n,w)=>n+w.price,0))};
 }
 const api={analyze,monthDates,pace,minimal,minLifeCost,emergency,allocate,wishes,WISH_WAIT};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.LedgerInsights=api;
})(typeof globalThis!=='undefined'?globalThis:this);
