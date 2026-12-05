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
