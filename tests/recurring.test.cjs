const {test}=require('node:test'),assert=require('node:assert/strict');
const L=require('../core.js'),I=require('../insights.js');
const book=()=>{const s=L.initial();s.recurringSince='2026-11';s.recurring=[
 {id:'rent',group:'rent',name:'房租',amount:12000,day:5,since:'2026-11'},
 {id:'power',group:'utility',name:'電費',amount:800,day:20,since:'2026-11'},
 {id:'net',group:'utility',name:'網路',amount:599,day:2,since:'2026-11'},
 {id:'music',group:'subscription',name:'音樂',amount:149,day:31,since:'2026-11'}];return s;};

test('扣款日換算到記帳週期（5 日到次月 4 日），沒有該日改當月最後一天',()=>{
 assert.equal(L.debitDate('2026-11',5),'2026-11-05');assert.equal(L.debitDate('2026-11',4),'2026-12-04');
 assert.equal(L.debitDate('2026-11',31),'2026-11-30');assert.equal(L.debitDate('2027-02',30),'2027-02-28');
 assert.equal(L.debitDate('2026-12',1),'2027-01-01');
});

test('新的一期不必重設：範本自動帶入，到扣款日才計入實際支出',()=>{
 const s=book();
 const c=L.effective(s,'2027-03','2027-03-10');
 const rows=L.fixedRows(c);
 assert.equal(rows.length,4);
 assert.equal(rows.find(x=>x.id==='rent').actual,12000);
 assert.equal(rows.find(x=>x.id==='power').actual,null);
 assert.equal(rows.find(x=>x.id==='power').date,'2027-03-20');
 const st=L.stats({...c,key:'2027-03'});
 assert.equal(st.buckets.fixed.spent,12000);assert.equal(st.buckets.fixed.budget,13548);
 assert.equal(L.stats({...L.effective(s,'2027-03','2027-04-10'),key:'2027-03'}).buckets.fixed.spent,13548);
 assert.deepEqual(L.recurringGroups.map(g=>c.fixed.find(x=>x.id===g.id).items.length),[1,2,1]);
});

test('本期調整金額或不扣，只影響該期；固定支出預算已手動設定時不覆蓋',()=>{
 const s=book();s.cycles['2026-12']=L.defaults();s.cycles['2026-12'].recurring={power:{amount:1350},music:{amount:null,skip:true}};
 const rows=L.recurringItems(s,'2026-12','2027-01-10');
 assert.equal(rows.find(x=>x.id==='power').actual,1350);assert.ok(rows.find(x=>x.id==='power').adjusted);
 assert.equal(rows.some(x=>x.id==='music'),false);
 assert.equal(L.recurringItems(s,'2027-01','2027-02-10').find(x=>x.id==='power').actual,800);
 s.cycles['2026-12'].budgets={meals:null,other:null,fixed:20000,savings:null};
 assert.equal(L.effective(s,'2026-12').budgets.fixed,20000);
});

test('啟用前的期別保留原本逐期資料；範本有起訖期別',()=>{
 const s=book();const old=s.cycles['2026-10']=L.defaults();Object.assign(old.fixed[0],{budget:10000,actual:10000,done:true});
 assert.equal(L.effective(s,'2026-10'),old);
 assert.equal(L.stats({...L.effective(s,'2026-10'),key:'2026-10'}).buckets.fixed.spent,10000);
 s.recurring[0].end='2026-12';s.recurring.push({id:'rent2',group:'rent',name:'房租',amount:13000,day:5,since:'2027-01'});
 assert.equal(L.recurringItems(s,'2026-12','2027-01-10').find(x=>x.group==='rent').actual,12000);
 assert.equal(L.recurringItems(s,'2027-01','2027-02-10').find(x=>x.group==='rent').actual,13000);
});

test('驗證：接受範本與每期調整，拒絕錯誤格式',()=>{
 const s=book();s.cycles['2026-11']=L.defaults();s.cycles['2026-11'].recurring={power:{amount:900,skip:false}};
 assert.doesNotThrow(()=>L.validate(JSON.parse(JSON.stringify(s))));
 const bad=[x=>x.recurring[0].day=0,x=>x.recurring[0].day=32,x=>x.recurring[0].group='food',x=>x.recurring[0].amount=null,x=>x.recurring[0].name=' ',x=>x.recurring[1].id='rent',x=>x.recurring[0].end='2026-10',x=>x.recurringSince='2026/11',x=>x.cycles['2026-11'].recurring={power:{amount:-1}},x=>x.cycles['2026-11'].recurring={power:{skip:'y'}}];
 for(const f of bad){const x=L.clone(s);f(x);assert.throws(()=>L.validate(x));}
});

test('最低生活成本與分析使用自動扣款後的固定支出',()=>{
 const s=book();const c=s.cycles['2026-11']=L.defaults();
 for(const d of L.dates('2026-11'))c.days[d]={meals:[{budget:null,actual:100,done:true},L.item(),L.item()],other:[]};
 s.cycles['2026-12']=L.defaults();
 assert.equal(I.minLifeCost(s,'2026-12').value,100*30+13548);
});
