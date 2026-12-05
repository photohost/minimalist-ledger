const {test}=require('node:test'),assert=require('node:assert/strict');
const L=require('../core.js'),I=require('../insights.js'),AI=require('../ai.js');
const it=(a,extra={})=>({...L.item(),actual:a,done:a!==null,...extra});
const day=(b,l,d,other=[])=>({meals:[it(b),it(l),it(d)],other});
function cycle(){const c=L.defaults();c.income=40000;c.budgets={meals:6000,other:3000,fixed:15000,savings:10000};c.savingTarget=10000;return c;}

test('今日可用＝（剩餘預算＋今天已花）÷ 剩餘天數，含今天',()=>{
 const c=cycle();c.days['2026-11-05']=day(100,200,300);c.days['2026-11-06']=day(0,0,0);
 const p=I.pace(c,'2026-11','2026-11-06');
 // 可支用 9000，已花 600，剩 8400；今天 0 元；11/06 到 12/04 共 29 天
 assert.equal(p.daysLeft,29);assert.equal(p.todayAllowance,Math.round(8400/29*100)/100);
 assert.equal(p.inCycle,true);assert.equal(p.finished,false);
});

test('步調推估：未記帳日視為 0 元，以已過日子平均推估',()=>{
 const c=cycle();c.days['2026-11-05']=day(100,200,300);
 const p=I.pace(c,'2026-11','2026-11-14');
 assert.equal(p.elapsed,10);assert.equal(p.avgDaily,60);
 assert.equal(p.projectedVariable,600+60*20);assert.equal(p.projectedOver,600+60*20-9000);
 assert.ok(p.savingRate>p.targetRate);
});

test('期末結算：儲蓄率用實際支出，計算結餘；零支出日與最長連續天數',()=>{
 const c=cycle();c.days['2026-11-05']=day(0,0,0);c.days['2026-11-06']=day(0,0,0);c.days['2026-11-07']=day(50,0,0);c.days['2026-11-08']=day(0,0,0);
 const p=I.pace(c,'2026-11','2026-12-10');
 assert.equal(p.finished,true);assert.equal(p.noSpendDays,29);assert.equal(p.longestNoSpend,27);
 assert.equal(p.leftover,40000-50);assert.equal(p.savingRate,Math.round((40000-50)/40000*10000)/100);assert.equal(p.todayAllowance,null);
});

test('極簡指標：想要佔比與訂閱每日持有成本',()=>{
 const c=cycle();c.days['2026-11-05']=day(null,null,null,[{...it(300,{want:true}),category:'娛樂',note:''},{...it(100),category:'車資',note:''}]);
 c.fixed.find(x=>x.id==='subscription').items=[{id:'s1',name:'影音',budget:300,actual:null,done:false,date:null}];
 const m=I.minimal(c,'2026-11');
 assert.equal(m.want,300);assert.equal(m.wantShare,75);assert.equal(m.subscriptionMonthly,300);assert.equal(m.subscriptionDaily,10);
});

test('最低生活成本：近三期，沒記的日子算 0 元，完全沒記的期別不採計；沒有歷史改用預算',()=>{
 const s={version:1,savings:60000,cycles:{}};
 const a=cycle();L.dates('2026-09').slice(0,20).forEach(d=>a.days[d]=day(100,100,100));
 const thin=cycle();const empty=cycle();thin.days['2026-10-05']=day(9999,0,0);
 s.cycles['2026-08']=empty;s.cycles['2026-09']=a;s.cycles['2026-10']=thin;s.cycles['2026-11']=cycle();
 const r=I.minLifeCost(s,'2026-11');
 assert.equal(r.basis,'history');assert.equal(r.cycles,2);assert.equal(r.value,Math.round(((300*20+15000)+(9999+15000))/2*100)/100);
 const e=I.emergency(s,'2026-11');assert.equal(e.target,6);assert.equal(e.months,Math.round(60000/r.value*100)/100);assert.equal(e.goal,Math.round(r.value*6*100)/100);
 const fresh={version:1,savings:null,cycles:{'2026-11':cycle()}};
 assert.deepEqual(I.minLifeCost(fresh,'2026-11'),{value:21000,basis:'budget',cycles:0});
 assert.equal(I.emergency(fresh,'2026-11').months,null);
});

test('先存後花：比例無條件捨去，合計 100% 時零頭歸入儲蓄，總額不超過收入',()=>{
 assert.deepEqual(I.allocate(33333,{fixed:35,meals:25,other:15,savings:25}),{fixed:11666,meals:8333,other:4999,savings:8335});
 const part=I.allocate(10000,{fixed:30,meals:20,other:10,savings:20});assert.equal(part.savings,2000);
 const sum=o=>o.fixed+o.meals+o.other+o.savings;assert.equal(sum(I.allocate(33333,{fixed:35,meals:25,other:15,savings:25})),33333);
});

test('冷靜清單：48 小時前不能決定，放棄的金額累計為省下',()=>{
 const now=Date.UTC(2026,11,3);const s={wishlist:[{id:'a',name:'耳機',price:3000,addedAt:now-3600000,status:'waiting'},{id:'b',name:'外套',price:2000,addedAt:now-I.WISH_WAIT,status:'waiting'},{id:'c',name:'鞋',price:1500,addedAt:now-9e8,status:'skipped'},{id:'d',name:'書',price:400,addedAt:now-9e8,status:'bought'}]};
 const w=I.wishes(s,now);
 assert.equal(w.waiting[0].ready,false);assert.equal(w.waiting[0].hoursLeft,47);assert.equal(w.waiting[1].ready,true);
 assert.equal(w.saved,1500);assert.equal(w.decided.length,2);
});

test('資料驗證接受新欄位，拒絕錯誤格式；舊資料不受影響',()=>{
 const base=()=>({version:1,savings:null,cycles:{'2026-11':cycle()}});
 const ok=base();ok.allocation={fixed:35,meals:25,other:15,savings:25};ok.emergencyMonths=6;ok.wishlist=[{id:'a',name:'耳機',price:3000,addedAt:1,status:'waiting'}];
 ok.cycles['2026-11'].closed=true;ok.cycles['2026-11'].days['2026-11-05']=day(1,1,1,[{...it(5,{want:true}),category:'娛樂',note:''}]);
 assert.doesNotThrow(()=>L.validate(ok));assert.doesNotThrow(()=>L.validate(base()));
 const bad=[s=>s.allocation={fixed:60,meals:30,other:10,savings:10},s=>s.allocation={fixed:1.5,meals:0,other:0,savings:0},s=>s.emergencyMonths=0,s=>s.wishlist=[{id:'a',name:'',price:1,addedAt:1,status:'waiting'}],s=>s.wishlist=[{id:'a',name:'x',price:null,addedAt:1,status:'waiting'}],s=>s.wishlist=[{id:'a',name:'x',price:1,addedAt:1,status:'maybe'}],s=>s.cycles['2026-11'].closed='yes',s=>s.cycles['2026-11'].days['2026-11-05']=day(1,1,1,[{...it(5),want:'y',category:'娛樂',note:''}])];
 for(const f of bad){const s=base();f(s);assert.throws(()=>L.validate(s));}
});

test('小光彙總加入節奏與極簡指標',()=>{
 const s={version:1,savings:50000,cycles:{}},c=cycle();c.days['2026-11-05']=day(100,0,0,[{...it(300,{want:true}),category:'娛樂',note:''}]);s.cycles['2026-11']=c;
 const sum=AI.buildSummary(c,'2026-11','2026-11-06',s);
 assert.equal(sum.minimalism.wantSharePct,100);assert.equal(sum.minimalism.minLifeCost,21000);assert.ok(sum.pace.avgDailySpend>0);
 assert.ok(JSON.stringify(sum).length<6000);
});
