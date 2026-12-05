(function(root){
 'use strict';
 const L=typeof module!=='undefined'&&module.exports?require('./core.js'):root.Ledger;
 const D=typeof module!=='undefined'&&module.exports?require('./daily.js'):root.DailyLedger;
 const round=n=>Math.round(n*100)/100,WISH_WAIT=48*3600*1000;
 const dayRecorded=d=>!!d&&(d.meals.some(x=>x.actual!==null)||d.other.some(x=>x.actual!==null));
 const daySpent=d=>d?round(d.meals.reduce((n,x)=>n+(x.actual??0),0)+d.other.reduce((n,x)=>n+(x.actual??0),0)):0;
 function analyze(c,key){
  const stats=L.stats({...c,key}),dates=L.dates(key),daily=dates.map(date=>({date,spent:Math.round(L.breakdown(c,date).reduce((n,x)=>n+x.actual,0)*100)/100}));
  const categories={};for(const x of [...Object.values(c.days).flatMap(d=>d.other),...(c.undatedOther||[])])categories[x.category]=(categories[x.category]||0)+(x.actual??0);
  let cumulative=0;daily.forEach(x=>{cumulative=Math.round((cumulative+x.spent)*100)/100;x.cumulative=cumulative;});
  return {stats,daily,categories:Object.entries(categories).map(([name,spent])=>({name,spent:Math.round(spent*100)/100})).filter(x=>x.spent>0).sort((a,b)=>b.spent-a.spent),undated:[...L.fixedRows(c).filter(x=>x.date===null),...(c.undatedOther||[])].reduce((n,x)=>n+(x.actual??0),0)};
 }
 function monthDates(key){const [y,m]=key.split('-').map(Number),last=new Date(y,m,0).getDate();return Array.from({length:last},(_,i)=>`${key}-${String(i+1).padStart(2,'0')}`);}
 // 本期節奏：今日可用（剩餘預算÷剩餘天數）、依步調推估期末花費與可存、平均每日花費、儲蓄率、零支出日。
 // 沒有記帳的日子一律視為 0 支出（三餐未記＝沒花）：推估以已過日子的平均乘上剩餘天數。
 function pace(c,key,today){
  const dates=L.dates(key),s=L.stats({...c,key}),b=D.budgetStatus(c,key,s),inCycle=dates.includes(today),finished=today>dates.at(-1);
  const past=dates.filter(d=>d<=today),future=dates.filter(d=>d>today).length;
  const datedSpent=round(past.reduce((n,d)=>n+daySpent(c.days[d]),0)),variableSpent=round(s.buckets.meals.spent+s.buckets.other.spent);
  const perDay=past.length?datedSpent/past.length:null,todaySpent=inCycle?daySpent(c.days[today]):0;
  const projectedVariable=finished?variableSpent:perDay===null?null:round(variableSpent+perDay*future);
  const projectedTotal=projectedVariable===null?null:round(projectedVariable+Math.max(b.fixedReserve,s.buckets.fixed.spent));
  const savings=c.budgets?c.budgets.savings:c.savingTarget;
  const savingRate=!c.income?null:finished?round((c.income-s.spent)/c.income*100):projectedTotal===null?null:round((c.income-projectedTotal)/c.income*100);
  let streak=0,longest=0,noSpend=0;
  for(const d of past){const day=c.days[d];if(daySpent(day)===0){noSpend++;streak++;longest=Math.max(longest,streak);}else streak=0;}
  return {days:dates.length,elapsed:past.length,daysLeft:inCycle?dates.filter(d=>d>=today).length:0,inCycle,finished,
   todaySpent,todayAllowance:inCycle&&b.remainingTotal!==null?round((b.remainingTotal+todaySpent)/dates.filter(d=>d>=today).length):null,
   pool:b.pool,variableSpent,projectedVariable,projectedOver:b.pool===null||projectedVariable===null?null:round(projectedVariable-b.pool),
   avgDaily:perDay===null?null:round(perDay),
   savingRate,targetRate:!c.income||savings===null?null:round(savings/c.income*100),noSpendDays:noSpend,longestNoSpend:longest,
   leftover:finished&&c.income!==null?round(c.income-s.spent):null,
   projectedSaving:c.income===null?null:finished?round(c.income-s.spent):projectedTotal===null?s.projected:round(c.income-projectedTotal),
   projectedBasis:finished?'actual':projectedTotal===null?'budget':'pace'};
 }
 // 極簡指標：「想要」佔「其他」的比例，以及訂閱的每日持有成本。
 function minimal(c,key){
  const others=[...Object.values(c.days).flatMap(d=>d.other),...(c.undatedOther||[])];
  const otherSpent=round(others.reduce((n,x)=>n+(x.actual??0),0)),want=round(others.filter(x=>x.want).reduce((n,x)=>n+(x.actual??0),0));
  const subs=L.fixedRows(c).filter(x=>x.parent==='subscription'),monthly=round(subs.reduce((n,x)=>n+(x.actual??x.budget??0),0));
  return {otherSpent,want,wantShare:otherSpent?round(want/otherSpent*100):null,subscriptions:subs.length,subscriptionMonthly:monthly,subscriptionDaily:round(monthly/L.dates(key).length)};
 }
 // 最低生活成本：近三期（有記帳的期別）的三餐＋固定支出，沒記的日子視為 0 元；沒有歷史時改用本期預算。
 function minLifeCost(state,key){
  const values=[];
  for(const k of Object.keys(state.cycles).filter(k=>k<key).sort().slice(-3)){
   const c=L.effective(state,k),ds=L.dates(k),rec=ds.filter(d=>dayRecorded(c.days[d])).length;if(!rec)continue;
   const s=L.stats({...c,key:k});values.push(s.buckets.meals.spent+Math.max(s.buckets.fixed.spent,s.buckets.fixed.budget??0));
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
 // fixed 有值時（已設定每月扣款），固定支出直接用扣款合計，剩下的錢再依儲蓄／三餐／其他的比例分配。
 function allocate(income,pct,fixed=null){
  const keys=['fixed','meals','other','savings'],full=keys.reduce((n,k)=>n+pct[k],0)===100,out={};
  if(fixed===null){
   for(const k of keys)out[k]=Math.floor(income*pct[k]/100);
   if(full)out.savings+=income-out.fixed-out.meals-out.other-out.savings;
   return out;
  }
  const rest=Math.max(0,income-fixed),w=100-pct.fixed;out.fixed=round(fixed);
  for(const k of ['meals','other','savings'])out[k]=w>0?Math.floor(rest*pct[k]/w):0;
  if(full||w<=0)out.savings=round(out.savings+rest-out.meals-out.other-out.savings);
  return out;
 }
 // 已設定每月扣款的期別：固定支出＝本期扣款合計（含本期調整與不扣）；否則回傳 null，改用比例。
 function fixedAmount(state,key){return L.usesRecurring(state,key)?round(L.recurringItems(state,key).reduce((n,x)=>n+x.budget,0)):null;}
 // 收入沿用：本期沒填收入時，沿用最近一期有填的收入。
 function carriedIncome(state,key){
  for(const k of Object.keys(state.cycles).filter(k=>k<key).sort().reverse())if(state.cycles[k].income!==null&&state.cycles[k].income!==undefined)return {income:state.cycles[k].income,from:k};
  return null;
 }
 // 動態分配：每期依「上一期」的儲蓄進度與三餐、其他的預算消耗占比，微調下一期的分配比例。
 // 從 2026-12（12/5 起的這一期）開始；每期每類最多搬動 3 個百分點，合計比例不變。
 // 固定支出是承諾不是習慣，不參與動態調整；有每月扣款時直接用扣款合計。
 // 同一天起，收入沒填會沿用上一期，四類預算沒填會依（動態）比例自動算出；都只是推導，不寫回帳本。
 const DYNAMIC_SINCE='2026-12',BUCKET_NAME={meals:'三餐',other:'其他'};
 const dynamicSetting=state=>state.dynamic||{enabled:true,since:DYNAMIC_SINCE};
 const shiftKey=(key,n)=>{const [y,m]=key.split('-').map(Number),d=new Date(y,m-1+n,1);return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`;};
 // 計算用的週期：套用每月扣款、收入沿用、依比例自動算出預算。
 function resolve(state,key,pct,today){
  const c=L.effective(state,key,today),raw=state.cycles[key],out={cycle:c,autoIncome:null,autoBudgets:[]};
  if(key<dynamicSetting(state).since)return out;
  let income=c.income;
  if(income===null){const carry=carriedIncome(state,key);if(carry){income=carry.income;out.autoIncome=carry.from;}}
  let budgets=c.budgets,savingTarget=c.savingTarget;out.autoBudgets=[];
  // 每一類各自判斷：你填了就用你的，留空才依比例算出（0 代表刻意不配置，不會被蓋掉）。
  if(pct&&income>0){
   const a=allocate(income,pct,fixedAmount(state,key)),own=raw?.budgets||{};
   budgets={};for(const k of L.budgetKeys){const mine=own[k]??null;budgets[k]=mine!==null?mine:k==='fixed'&&c.budgets?.fixed!=null?c.budgets.fixed:a[k];if(mine===null&&!(k==='fixed'&&c.budgets?.fixed!=null))out.autoBudgets.push(k);}
   if(own.savings==null&&!raw?.budgets&&raw?.savingTarget!=null){budgets.savings=raw.savingTarget;out.autoBudgets=out.autoBudgets.filter(k=>k!=='savings');}
   savingTarget=budgets.savings;
  }
  out.cycle={...c,income,budgets,savingTarget};
  return out;
 }
 function cycleResult(state,key,pct){
  if(!state.cycles[key])return null;
  const c=resolve(state,key,pct).cycle;if(!c.income||c.income<=0||!c.budgets||c.budgets.savings===null)return null;
  const s=L.stats({...c,key}),fixed=fixedAmount(state,key);
  // 比例對應的基數：有每月扣款時，比例只分配扣完固定後剩下的錢。
  const base=fixed===null||!pct||pct.fixed>=100?c.income:Math.max(1,c.income-fixed)*100/(100-pct.fixed);
  return {income:c.income,base,savings:c.budgets.savings,leftover:round(c.income-s.spent),buckets:s.buckets};
 }
 function adjustAllocation(pct,res){
  const out={...pct},notes=[],pts=v=>v/(res.base??res.income)*100,need={};let pool=0;
  for(const k of ['other','meals']){
   const b=res.buckets[k];if(!b||b.budget===null||b.budget<=0)continue;
   if(b.spent<=b.budget*0.85){
    const rel=Math.min(3,Math.floor(pts(b.budget-b.spent)/2),out[k]-Math.ceil(pts(b.spent)));
    if(rel>0){out[k]-=rel;pool+=rel;notes.push(`${BUCKET_NAME[k]}上期只用了預算的 ${Math.round(b.spent/b.budget*100)}%，比例調降 ${rel}%`);}
   }else if(b.spent>b.budget){
    need[k]=Math.min(3,Math.ceil(pts(b.spent-b.budget)));notes.push(`${BUCKET_NAME[k]}上期超出預算 ${Math.round((b.spent/b.budget-1)*100)}%`);
   }
  }
  const behind=res.leftover<res.savings;let surplus=behind?0:Math.max(0,Math.floor(pts(res.leftover-res.savings)));
  for(const k of Object.keys(need)){
   const fromPool=Math.min(need[k],pool);out[k]+=fromPool;pool-=fromPool;
   const fromSavings=Math.min(need[k]-fromPool,surplus,3,out.savings);out[k]+=fromSavings;out.savings-=fromSavings;surplus-=fromSavings;
   if(fromPool+fromSavings>0)notes.push(`${BUCKET_NAME[k]}比例調升 ${fromPool+fromSavings}%`);
   else notes.push(`${BUCKET_NAME[k]}沒有可挪的餘裕，比例不變，請先控制花費`);
  }
  if(pool>0){out.savings+=pool;notes.push(`釋出的 ${pool}% 全數加到儲蓄`);}
  notes.push(behind?`上期儲蓄 ${Math.round(res.leftover).toLocaleString('en-US')} 低於目標 ${Math.round(res.savings).toLocaleString('en-US')}`:'上期儲蓄達標');
  return {pct:out,notes};
 }
 function dynamicAllocation(state,key){
  const base=state.allocation,set=dynamicSetting(state);
  if(!base)return {pct:null,dynamic:false,notes:[],basis:null};
  if(!set.enabled||key<set.since)return {pct:{...base},dynamic:false,notes:[],basis:null};
  let pct={...base},notes=[],basis=null;
  const span=Math.min(60,Math.max(0,(Number(key.slice(0,4))-Number(set.since.slice(0,4)))*12+Number(key.slice(5))-Number(set.since.slice(5))));
  for(let i=0;i<=span;i++){
   const k=shiftKey(set.since,i),prev=shiftKey(k,-1),res=cycleResult(state,prev,pct);
   if(!res){notes=[];basis=null;continue;}
   const r=adjustAllocation(pct,res);pct=r.pct;notes=r.notes;basis=prev;
  }
  return {pct,dynamic:true,notes,basis,changed:['fixed','meals','other','savings'].some(k=>pct[k]!==base[k])};
 }
 // 畫面與分析用的本期資料：動態比例＋收入沿用＋自動預算。
 function plan(state,key,today){const dyn=dynamicAllocation(state,key);return {...resolve(state,key,dyn.pct,today),dyn,fixed:fixedAmount(state,key)};}
 function wishes(state,now=Date.now()){
  const list=state.wishlist||[];
  return {waiting:list.filter(w=>w.status==='waiting').map(w=>({...w,ready:now-w.addedAt>=WISH_WAIT,hoursLeft:Math.max(0,Math.ceil((w.addedAt+WISH_WAIT-now)/3600000))})),
   decided:list.filter(w=>w.status!=='waiting').sort((a,b)=>b.addedAt-a.addedAt).slice(0,5),saved:round(list.filter(w=>w.status==='skipped').reduce((n,w)=>n+w.price,0))};
 }
 const api={analyze,monthDates,pace,minimal,minLifeCost,emergency,allocate,wishes,WISH_WAIT,dynamicAllocation,adjustAllocation,dynamicSetting,plan,resolve,carriedIncome,fixedAmount};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.LedgerInsights=api;
})(typeof globalThis!=='undefined'?globalThis:this);
