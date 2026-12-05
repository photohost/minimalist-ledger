const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),L=require('../core.js');
function app(seed=null){const values=new Map(),elements=new Map();if(seed!==null)values.set('minimalist-ledger-v1',seed);const element=()=>({textContent:'',innerHTML:'',value:'',style:{},classList:{toggle(){}},setAttribute(){},addEventListener(){},querySelectorAll(){return []}});const context=vm.createContext({Ledger:L,DailyLedger:require('../daily.js'),LedgerInsights:require('../insights.js'),LedgerAI:require('../ai.js'),document:{querySelector(s){if(!elements.has(s))elements.set(s,element());return elements.get(s);}},localStorage:{getItem:k=>values.get(k)??null,setItem(k,v){values.set(k,v);}},window:{addEventListener(){}},console,Intl,Date,JSON,Error,setTimeout,clearTimeout});vm.runInContext(fs.readFileSync(require.resolve('../app.js'),'utf8'),context);return {context,values,elements,run:s=>vm.runInContext(s,context)};}
test('儲存與重新載入可完整往返，前版保留',()=>{const a=app();a.run('commit({...state,savings:123})');const first=a.values.get('minimalist-ledger-v1');a.run('commit({...state,savings:456})');assert.equal(a.values.get('minimalist-ledger-v1-previous'),first);const b=app(a.values.get('minimalist-ledger-v1'));assert.equal(b.run('state.savings'),456);});
test('容量或權限錯誤不可改記憶體狀態，不能假裝已儲存',()=>{const a=app();a.run('localStorage.setItem=()=>{throw new Error("quota exceeded")}');assert.throws(()=>a.run('commit({...state,savings:123})'));assert.equal(a.run('state.savings'),null);assert.equal(a.values.get('minimalist-ledger-v1'),undefined);});
test('損壞資料不會被預設狀態覆寫',()=>{const a=app('{broken');assert.equal(a.run('blocked'),true);assert.throws(()=>a.run('commit(Ledger.initial())'));assert.equal(a.values.get('minimalist-ledger-v1'),'{broken');});
test('另一分頁修改時拒絕用舊資料覆寫',()=>{const a=app();a.values.set('minimalist-ledger-v1',JSON.stringify({...L.initial(),savings:789}));assert.throws(()=>a.run('commit({...state,savings:123})'));assert.equal(JSON.parse(a.values.get('minimalist-ledger-v1')).savings,789);});
test('使用者文字在 HTML 內轉義',()=>{const a=app();assert.equal(a.run('esc("<img src=x onerror=alert(1)>")'),'&lt;img src=x onerror=alert(1)&gt;');});
test('午夜帳期切換不會將已開啟表單存入新帳期',()=>{const a=app();a.run('$("#editor").showModal=()=>{};$("#editor").close=()=>{};selected="2026-11";show("測試","",c=>c.income=123);selected="2026-12";saveEditor()');assert.equal(a.run('state.cycles["2026-11"].income'),123);assert.equal(a.run('state.cycles["2026-12"]'),undefined);});

test('小光點評區：無花費不開放，未登入提示登入，已登入有花費才可點評；結果快取在本機並標示過期',async()=>{
 const a=app();
 a.run('currentView="analysis";googleMode=true;renderAi()');
 assert.match(a.run("$('#aiThread').innerHTML"),/還沒有花費/);assert.equal(a.run("$('#aiAsk').disabled"),true);
 a.run('const d=L.iso(new Date());const next=JSON.parse(JSON.stringify(state));const c=next.cycles[selected]||(next.cycles[selected]=L.defaults());c.days[d]={meals:[{budget:null,actual:120,done:true},{budget:null,actual:null,done:false},{budget:null,actual:null,done:false}],other:[]};state=next;googleMode=false;renderAi()');
 assert.match(a.run("$('#aiThread').innerHTML"),/登入 Google/);assert.equal(a.run("$('#aiAsk').disabled"),true);
 a.run('googleMode=true;renderAi()');
 assert.equal(a.run("$('#aiAsk').disabled"),false);assert.match(a.run("$('#aiThread').innerHTML"),/想知道我怎麼看/);
 a.run('aiSave(selected,{print:"舊",reply:"<b>記得省</b>"});renderAi()');
 const html=a.run("$('#aiThread').innerHTML");
 assert.match(html,/&lt;b&gt;記得省&lt;\/b&gt;/);assert.match(html,/更新前的點評/);assert.match(html,/xiaoguang\.png/);
 assert.equal(a.run("$('#aiAsk').textContent"),'重新點評');
});

test('雲端狀態徽章：每個字一格翻牌，字詞三字以內，並保留可讀的無障礙文字',async()=>{
 const a=app();
 assert.equal(a.run('JSON.stringify(Object.values(statusLabels))'),JSON.stringify(['讀取中','未登入','同步中','待同步','均最新']));
 assert.ok(a.run('Object.values(statusLabels).every(x=>Array.from(x).length<=3)'));
 a.run("badgeState='';syncBadge('latest')");
 const html=a.run("$('#syncBadge').innerHTML");
 assert.equal((html.match(/class="flap"/g)||[]).length,3);
 assert.equal((html.match(/flap-leaf-top/g)||[]).length,3);
 assert.match(html,/aria-label="均最新"/);assert.match(html,/is-latest/);
 assert.equal(a.run("$('#syncBadge').textContent"),'均最新');
});

test('分析頁新區塊：節奏、預備金與極簡指標都會繪製，期末結餘轉存只做一次',async()=>{
 const a=app();
 a.run(`currentView="analysis";const next=L.clone(state);next.savings=1000;const c=next.cycles['2026-09']=L.defaults();c.income=30000;c.budgets={meals:6000,other:3000,fixed:10000,savings:5000};
  c.days['2026-09-05']={meals:[{budget:null,actual:100,done:true},{budget:null,actual:0,done:true},{budget:null,actual:0,done:true}],other:[{category:'娛樂',note:'',budget:null,actual:400,done:true,want:true}]};state=next;selected='2026-09';renderAnalysis()`);
 assert.match(a.run("$('#paceBox').innerHTML"),/平均每日花費/);
 assert.match(a.run("$('#minimalBox').innerHTML"),/<strong>100%<\/strong>/);
 assert.match(a.run("$('#savingActions').innerHTML"),/29,500/);
 a.run("mutateState=(fn)=>{const n=L.clone(state);fn(n,n.cycles[selected]);state=n;};closeCycle();closeCycle()");
 assert.equal(a.run('state.savings'),30500);assert.equal(a.run("state.cycles['2026-09'].closed"),true);
});

test('固定支出：新增每月扣款後跨期自動帶入；改金額只影響之後；停止後下一期不再扣；舊資料可一鍵轉換',async()=>{
 const a=app();
 a.run("$('#editor').showModal=()=>{};$('#editor').close=()=>{};render=()=>{};for(const f of ['#ramount','#rthis'])$(f).dataset={};");
 a.run(`selected='2026-11';editRecurring(null,'utility');$('#rname').value='電費';$('#ramount').value='800';$('#rday').value='20';saveEditor()`);
 assert.equal(a.run('state.recurring.length'),1);assert.equal(a.run('state.recurringSince'),'2026-11');
 assert.equal(a.run("L.recurringItems(state,'2027-02','2027-03-01').length"),1);
 const id=a.run('state.recurring[0].id');
 a.run(`selected='2027-01';editRecurring('${id}');$('#rname').value='電費';$('#rday').value='20';$('#rthis').value='';$('#ramount').value='950';saveEditor()`);
 assert.equal(a.run("L.recurringItems(state,'2026-12','2027-01-01')[0].budget"),800);
 assert.equal(a.run("L.recurringItems(state,'2027-01','2027-02-01')[0].budget"),950);
 const id2=a.run("state.recurring.find(x=>!x.end).id");
 a.run(`selected='2027-02';editRecurring('${id2}');$('#rname').value='電費';$('#rday').value='20';$('#ramount').value='950';$('#rthis').value='1200';saveEditor()`);
 assert.equal(a.run(`state.cycles['2027-02'].recurring['${id2}'].amount`),1200);
 a.run(`globalThis.confirm=()=>true;mutateState=(fn)=>{const n=L.clone(state);n.cycles[selected]??=L.defaults();fn(n,n.cycles[selected]);state=n;};selected='2027-03';editRecurring('${id2}');$('#rstop').onclick()`);
 assert.equal(a.run("L.recurringItems(state,'2027-04','2027-05-01').length"),0);
 assert.ok(a.run("L.recurringItems(state,'2027-02','2027-03-01').length")===1);
 const b=app();
 b.run(`selected='2026-11';const n=L.clone(state);const c=n.cycles['2026-11']=L.defaults();c.fixed[0].budget=12000;c.fixed[0].date='2026-11-06';c.fixed[1].items=[{id:'s1',name:'影音',budget:390,actual:null,done:false,date:null}];state=n;
  mutateState=(fn)=>{const m=L.clone(state);m.cycles[selected]??=L.defaults();fn(m,m.cycles[selected]);state=m;};renderSettings()`);
 assert.match(b.run("$('#fixed').innerHTML"),/轉成每月自動扣款/);
 b.run('migrateRecurring()');
 assert.equal(b.run('JSON.stringify(state.recurring.map(x=>[x.group,x.name,x.amount,x.day]))'),JSON.stringify([['rent','房租',12000,6],['subscription','影音',390,5]]));
 assert.equal(b.run("L.stats({...L.effective(state,'2026-12','2026-12-07'),key:'2026-12'}).buckets.fixed.spent"),12390);
});
