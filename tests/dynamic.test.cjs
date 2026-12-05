const {test}=require('node:test'),assert=require('node:assert/strict');
const L=require('../core.js'),I=require('../insights.js');
const it=a=>({...L.item(),actual:a,done:a!==null});
function prev(spent){ // 2026-11：收入 40000，預算 固定10000／三餐10000／其他4000／儲蓄16000
 const c=L.defaults();c.income=40000;c.budgets={fixed:10000,meals:10000,other:4000,savings:16000};c.savingTarget=16000;
 const ds=L.dates('2026-11');c.days[ds[0]]={meals:[it(spent.meals),it(0),it(0)],other:[{...it(spent.other),category:'娛樂',note:''}]};
 c.fixed.find(x=>x.id==='rent').budget=10000;c.fixed.find(x=>x.id==='rent').actual=spent.fixed;c.fixed.find(x=>x.id==='rent').done=true;return c;}
const base=()=>({version:1,savings:0,allocation:{fixed:25,meals:25,other:10,savings:40},cycles:{}});
test('動態分配：用不到的類別釋出比例給儲蓄；超支且沒餘裕的類別不亂搬',()=>{
 const s=base();s.cycles['2026-11']=prev({fixed:10000,meals:5000,other:1000});
 const d=I.dynamicAllocation(s,'2026-12');
 assert.equal(d.dynamic,true);assert.equal(d.basis,'2026-11');
 const sum=o=>o.fixed+o.meals+o.other+o.savings;assert.equal(sum(d.pct),100);
 assert.ok(d.pct.meals<25&&d.pct.other<10&&d.pct.savings>40);assert.equal(d.pct.fixed,25);
});
test('動態分配：超支類別由釋出比例與超額儲蓄補，單期最多 3%，且合計不變',()=>{
 const s=base();s.cycles['2026-11']=prev({fixed:10000,meals:3000,other:9000});
 const d=I.dynamicAllocation(s,'2026-12');
 assert.ok(d.pct.other>10&&d.pct.other<=13);assert.equal(d.pct.fixed+d.pct.meals+d.pct.other+d.pct.savings,100);
});
test('動態分配：2026-12 之前不調整；關閉或沒有基準比例時不動；上期沒資料維持基準',()=>{
 const s=base();s.cycles['2026-11']=prev({fixed:10000,meals:3000,other:1000});
 assert.equal(I.dynamicAllocation(s,'2026-11').dynamic,false);
 assert.deepEqual(JSON.parse(JSON.stringify(I.dynamicAllocation(s,'2026-12').pct)).fixed,25);
 s.dynamic={enabled:false,since:'2026-12'};assert.deepEqual(I.dynamicAllocation(s,'2026-12').pct,s.allocation);
 assert.equal(I.dynamicAllocation({version:1,cycles:{}},'2026-12').pct,null);
 const empty=base();assert.deepEqual(I.dynamicAllocation(empty,'2027-03').pct,empty.allocation);
});
test('動態分配逐期累積，並通過資料驗證',()=>{
 const s=base();s.cycles['2026-11']=prev({fixed:10000,meals:3000,other:1000});
 const c12=L.defaults();c12.income=40000;const d1=I.dynamicAllocation(s,'2026-12');c12.budgets=I.allocate(40000,d1.pct);c12.savingTarget=c12.budgets.savings;s.cycles['2026-12']=c12;
 const d2=I.dynamicAllocation(s,'2027-01');assert.equal(d2.basis,'2026-12');
 s.dynamic={enabled:true,since:'2026-12'};assert.doesNotThrow(()=>L.validate(s));
 s.dynamic={enabled:'y',since:'2026-12'};assert.throws(()=>L.validate(s));
});
test('每日額度動態：前面花多，後面每天變少；未記帳的日子算 0',()=>{
 const D=require('../daily.js'),c=L.defaults();c.income=40000;c.budgets={meals:3000,other:0,fixed:0,savings:0};
 const ds=L.dates('2026-11');c.days[ds[0]]={meals:[it(1000),it(0),it(0)],other:[]};
 const b=D.budgetStatus(c,'2026-11'),a=D.allowance(c,'2026-11',ds[1],b);
 assert.equal(a.daysLeft,29);assert.equal(a.meal,2000/29);
 assert.equal(D.summary(c,ds[0]).dailyMealBudget,100);assert.equal(D.summary(c,ds[0]).overspent,true);
});
test('收入沿用上一期、預算留空依比例算、固定支出用每月扣款合計；有填的不覆蓋',()=>{
 const s={version:1,savings:0,allocation:{fixed:25,meals:25,other:10,savings:40},recurringSince:'2026-12',
  recurring:[{id:'r1',group:'rent',name:'房租',amount:12000,day:5,since:'2026-12'}],cycles:{'2026-11':{...L.defaults(),income:40000}}};
 const p=I.plan(s,'2026-12','2026-12-06');
 assert.equal(p.cycle.income,40000);assert.equal(p.autoIncome,'2026-11');assert.equal(p.cycle.budgets.fixed,12000);
 assert.deepEqual(p.autoBudgets.sort(),['meals','other','savings']);
 const sum=p.cycle.budgets.meals+p.cycle.budgets.other+p.cycle.budgets.savings+p.cycle.budgets.fixed;assert.equal(sum,40000);
 const c12=L.defaults();c12.budgets={meals:5000,other:null,fixed:null,savings:null};s.cycles['2026-12']=c12;
 const q=I.plan(s,'2026-12','2026-12-06');assert.equal(q.cycle.budgets.meals,5000);assert.ok(!q.autoBudgets.includes('meals'));
 assert.equal(I.plan(s,'2026-11','2026-12-06').autoIncome,null);
 assert.ok(!('papply' in q));
});
test('預計可存統一照步調推估，沒有花費紀錄才用預算',()=>{
 const c=L.defaults();c.income=40000;c.budgets={meals:6000,other:3000,fixed:15000,savings:10000};
 assert.equal(I.pace(c,'2026-11','2026-11-01').projectedBasis,'budget');
 c.days['2026-11-05']={meals:[it(300),it(0),it(0)],other:[]};
 const p=I.pace(c,'2026-11','2026-11-06');assert.equal(p.projectedBasis,'pace');assert.equal(p.projectedSaving,40000-(300+150*28)-15000);
});
