(function(root){
 'use strict';
 const L=typeof module!=='undefined'&&module.exports?require('./core.js'):root.Ledger;
 function shift(date,amount){const d=new Date(date+'T12:00:00');d.setDate(d.getDate()+amount);return L.iso(d);}
const round=L.round;
 function budgetStatus(c,key,precomputed){
  const s=precomputed??L.stats({...c,key}),days=L.dates(key).length,mealBudget=s.buckets.meals.budget,otherBudget=s.buckets.other.budget;
  const fixedReserve=round(Math.max(s.buckets.fixed.budget??0,L.fixedRows(c).reduce((n,x)=>n+Math.max(x.budget??0,x.actual??0),0)));
  const savings=c.budgets?c.budgets.savings:c.savingTarget;
  const configured=mealBudget!==null&&otherBudget!==null?round(mealBudget+otherBudget):null;
  const incomePool=c.income!==null&&savings!==null?round(c.income-savings-fixedReserve):null;
  const pool=configured!==null&&incomePool!==null?Math.min(configured,incomePool):configured??incomePool;
  return {mealBudget,days,fixedReserve,pool,dailyMealBudget:mealBudget===null?null:mealBudget/days,dailyTotalBudget:pool===null?null:pool/days,remainingMeals:mealBudget===null?null:round(mealBudget-s.buckets.meals.spent),remainingTotal:pool===null?null:round(pool-s.buckets.meals.spent-s.buckets.other.spent)};
 }
 // 某一天的動態額度：（預算－這天之前已花）÷ 從這天起剩下的天數（含這天）。前面花多，後面每天就變少。
 // 未記帳的日子算 0 元；未指定日期的舊支出視為已花。
 function allowance(c,key,date,b){
  const ds=L.dates(key),left=ds.filter(d=>d>=date).length;if(!left)return {meal:b.dailyMealBudget,total:b.dailyTotalBudget,daysLeft:0};
  let meals=0,other=(c.undatedOther||[]).reduce((n,x)=>n+(x.actual??0),0);
  for(const d of ds){if(d>=date)break;const day=c.days[d];if(!day)continue;meals+=day.meals.reduce((n,x)=>n+(x.actual??0),0);other+=day.other.reduce((n,x)=>n+(x.actual??0),0);}
  return {meal:b.mealBudget===null?null:Math.max(0,(b.mealBudget-meals)/left),total:b.pool===null?null:Math.max(0,(b.pool-meals-other)/left),daysLeft:left};
 }
 function summary(c,date){
  const d=c.days[date]||{meals:[L.item(),L.item(),L.item()],other:[]};
  const others=d.other;
  const entries=d.meals.map((x,i)=>({...x,name:L.mealNames[i],kind:String(i)}));
  entries.push({name:'其他',kind:'other',actual:others.some(x=>x.actual!==null)?others.reduce((n,x)=>n+(x.actual??0),0):null,budget:others.some(x=>x.budget!==null)?others.reduce((n,x)=>n+(x.budget??0),0):null,done:others.length>0&&others.every(x=>x.done)});
  const spent=Math.round(entries.reduce((n,x)=>n+(x.actual??0),0)*100)/100;
  const cycle=L.stats({...c,key:L.cycleKey(new Date(date+'T12:00:00'))});
  const budgets=budgetStatus(c,L.cycleKey(new Date(date+'T12:00:00')),cycle),mealSpent=round(d.meals.reduce((n,x)=>n+(x.actual??0),0));
  const a=allowance(c,L.cycleKey(new Date(date+'T12:00:00')),date,budgets);
  const overspent=(a.meal!==null&&mealSpent>a.meal+0.000001)||(a.total!==null&&spent>a.total+0.000001);
  return {entries,spent,mealSpent,cycleSpent:cycle.spent,cycleBudget:cycle.budget,ratio:a.meal>0?mealSpent/a.meal*100:null,incomplete:cycle.unknown>0,...budgets,averageMeal:budgets.dailyMealBudget,averageTotal:budgets.dailyTotalBudget,dailyMealBudget:a.meal,dailyTotalBudget:a.total,daysLeft:a.daysLeft,overspent};
 }
 function watchDay(onChange,{now=()=>new Date(),setTimer=setTimeout,clearTimer=clearTimeout}={}){
  let last=L.iso(now()),timer;
  function check(){const current=L.iso(now());if(current!==last){last=current;onChange(current);}return current;}
  function schedule(){clearTimer(timer);const d=now(),next=new Date(d.getFullYear(),d.getMonth(),d.getDate()+1);timer=setTimer(()=>{check();schedule();},Math.max(1,next-d+50));timer?.unref?.();}
  schedule();return {check,stop(){clearTimer(timer);}};
 }
 const api={shift,allowance,summary,budgetStatus,watchDay};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.DailyLedger=api;
})(typeof globalThis!=='undefined'?globalThis:this);
