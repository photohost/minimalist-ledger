/* 日常留白 — local-first ledger with Google Drive sync; no external dependencies. */
'use strict';
const L=Ledger, $=s=>document.querySelector(s), LOCAL_KEY='minimalist-ledger-v1', ACCOUNT_KEY='minimalist-ledger-account';
// 字型樣式表以 media=print 非阻塞載入；腳本在此切換生效（取代內嵌 onload，以符合 CSP）。
{const font=document.querySelector('link[data-font]');if(font)font.media='all';}
// Reopen straight into the ledger this browser used last, so recording never waits for the cloud session.
function lastLedgerKey(){try{const key=localStorage.getItem(ACCOUNT_KEY);return typeof key==='string'&&key.startsWith(LOCAL_KEY+'-drive-')&&localStorage.getItem(key)!==null?key:LOCAL_KEY;}catch{return LOCAL_KEY;}}
let KEY=lastLedgerKey(),BACKUP=KEY+'-previous',ledgerStorage=localStorage,googleMode=false,accountSwitching=false;
let state=L.initial(), raw=null, blocked=false, selected=L.cycleKey(), editing=null;
let selectedDate=L.iso(new Date()),editingCycle=selected;
let currentView='daily';
const D=DailyLedger;
const I=LedgerInsights;
const AI=LedgerAI;
const money=n=>n===null?'—':new Intl.NumberFormat('zh-TW',{maximumFractionDigits:2}).format(n);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const statusLabels={login:'讀取中',guest:'未登入',syncing:'同步中',pending:'待同步',latest:'均最新'};
let badgeState='';
// 一般狀態文字（設定視窗等）：靜態呈現，不做動畫。
function syncText(element,message,phase=''){
 if(!element)return;element.textContent=message;
 if(!phase)return;
 const label=statusLabels[phase],detail=message===label?'':message;
 element.innerHTML='<span class="sync-coin is-'+phase+'" role="img" aria-label="'+label+'">'+esc(label)+'</span>'+(detail?'<span class="sync-detail"> · '+esc(detail)+'</span>':'');
}
// 雲端狀態徽章：翻牌（Split Flap）。每字一格，上下兩半，中間分隔線；
// 狀態改變時由左到右依序翻過隨機字，最後停在正確的字上。
const FLAP_POOL=Array.from('未登入同步中均最新讀取待記帳留白日月年金額支出收入預算儲蓄更新完成已');
const FLAP_STEP=80,FLAP_GAP=130;
let badgeLabel='',flapRun=0,flapLoop=null;
const flapHalf=(cls,char)=>'<span class="flap-half '+cls+'"><i>'+esc(char)+'</i></span>';
function flapMarkup(label,phase,from){
 return '<span class="sync-flaps is-'+phase+'" role="img" aria-label="'+label+'">'+Array.from(label).map((char,index)=>{
  const start=from?from[index]??'':char;
  return '<span class="flap" aria-hidden="true">'+flapHalf('flap-top',start)+flapHalf('flap-bottom',start)+flapHalf('flap-leaf-top',start)+flapHalf('flap-leaf-bottom',start)+'</span>';
 }).join('')+'</span>';
}
function flapStep(cell,from,to){
 const [top,bottom,leafTop,leafBottom]=Array.from(cell.children),set=(half,char)=>{half.firstChild.textContent=char;};
 for(const half of [leafTop,leafBottom])half.getAnimations?.().forEach(a=>a.cancel());
 set(top,to);set(bottom,from);set(leafTop,from);set(leafBottom,to);
 leafTop.style.visibility=leafBottom.style.visibility='visible';
 leafTop.animate([{transform:'rotateX(0deg)'},{transform:'rotateX(-90deg)'}],{duration:FLAP_STEP/2,easing:'ease-in',fill:'forwards'});
 leafBottom.animate([{transform:'rotateX(90deg)'},{transform:'rotateX(0deg)'}],{duration:FLAP_STEP/2,delay:FLAP_STEP/2,easing:'ease-out',fill:'both'});
 return ()=>{set(bottom,to);leafTop.style.visibility=leafBottom.style.visibility='hidden';};
}
function flapPlay(root,label,from){
 const cells=Array.from(root.children),token=++flapRun,alive=()=>flapRun===token&&root.isConnected&&!document.hidden;
 cells.forEach((cell,index)=>{
  const final=Array.from(label)[index],laps=5+index*2;let current=from?from[index]??'':final;
  const sequence=[];let last=current;
  for(let n=0;n<laps;n++){let pick;do pick=FLAP_POOL[Math.floor(Math.random()*FLAP_POOL.length)];while(pick===last);sequence.push(pick);last=pick;}
  sequence.push(final);
  sequence.forEach((char,n)=>setTimeout(()=>{
   if(!alive()){if(flapRun===token&&root.isConnected)for(const x of cell.children)x.firstChild.textContent=final;return;}
   const done=flapStep(cell,current,char);current=char;setTimeout(()=>{if(root.isConnected)done();},FLAP_STEP);
  },index*FLAP_GAP+n*FLAP_STEP));
 });
}
const canFlap=root=>typeof setInterval==='function'&&typeof root.querySelectorAll==='function'&&typeof document.createElement==='function'&&typeof document.createElement('i').animate==='function'&&!(typeof matchMedia==='function'&&matchMedia('(prefers-reduced-motion: reduce)').matches);
function flapBadge(element,label,phase){
 if(!element)return;
 if(flapLoop){clearInterval(flapLoop);flapLoop=null;}flapRun++;
 const from=badgeLabel?Array.from(badgeLabel):null;
 element.textContent=label;
 element.innerHTML=flapMarkup(label,phase,from);
 badgeLabel=label;
 const root=element.firstChild;
 if(!canFlap(element)||document.hidden)return;
 flapPlay(root,label,from);
 // 進行中（讀取中、同步中）每幾秒再翻一次，表示仍在運作。
 if(phase==='syncing'||phase==='login')flapLoop=setInterval(()=>{if(root.isConnected&&!document.hidden)flapPlay(root,label,Array.from(label));else clearInterval(flapLoop);},3200);
}
function syncBadge(phase=''){
 if(!phase)phase=googleMode?'pending':'guest';
 if(phase===badgeState)return;
 badgeState=phase;
 flapBadge($('#syncBadge'),statusLabels[phase],phase);
}
function toast(s){$('#notice').textContent=s;$('#notice').hidden=false;clearTimeout(toast.timer);toast.timer=setTimeout(()=>$('#notice').hidden=true,6000);toast.timer?.unref?.();}
try{raw=ledgerStorage.getItem(KEY);if(raw!==null)state=L.migrate(JSON.parse(raw));}catch(e){blocked=true;$('#saveStatus').textContent='無法讀取資料：請先匯出原始資料，或匯入有效備份';}
function plan(){return I.plan(state,selected,L.iso(new Date()));}
function cycle(){return plan().cycle;}
function rawCycle(){return state.cycles[selected]||L.defaults();}
function commit(candidate,fromCloud=false){
 if(accountSwitching)throw Error("正在切換帳號，請稍候再記帳。");
 if(blocked)throw Error('目前儲存不可用，請先匯出原始資料並匯入有效備份。');
 candidate=L.migrate(candidate);
 if(ledgerStorage.getItem(KEY)!==raw)throw Error('另一個分頁已更新資料。請先重新整理，再輸入本次變更。');
 const next=JSON.stringify(candidate);
 if(raw!==null)ledgerStorage.setItem(BACKUP,raw);
 ledgerStorage.setItem(KEY,next);raw=next;state=candidate;
 $('#saveStatus').textContent='已儲存於此瀏覽器 · '+new Date().toLocaleTimeString('zh-TW',{hour:'2-digit',minute:'2-digit'});
 if(!fromCloud)queueCloud();
}
function download(data,name){const u=URL.createObjectURL(new Blob([data],{type:'application/json'})),a=document.createElement('a');a.href=u;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),1000);}
// 只重畫目前看得到的分頁；切換分頁時 setView 會再呼叫一次，所以隱藏分頁不需要提前更新。
function render(){
 renderDaily();
 if(currentView==='overview')renderOverview();
 else if(currentView==='analysis')renderAnalysis();
 else if(currentView==='settings')renderSettings();
}
function renderOverview(){
 const c=cycle(),ds=L.dates(selected),s=L.stats({...c,key:selected});$('#month').value=selected;
 $('#periodTitle').textContent=`${selected.slice(0,4)} 年 ${Number(selected.slice(5))} 月`;
 $('#periodRange').textContent=ds[0].replaceAll('-','.')+' — '+ds.at(-1).replaceAll('-','.');
 $('#calendarLegend').textContent=`本期 ${ds[0].slice(5).replace('-','/')} 至 ${ds.at(-1).slice(5).replace('-','/')} · 共 ${ds.length} 天`;
 const reserve=D.budgetStatus(c,selected),p=I.pace(c,selected,L.iso(new Date()));
 const cards=[['支出預算',c.budgets&&['meals','other','fixed'].every(k=>c.budgets[k]===null)?null:s.budget,'三餐＋其他＋固定支出'],['已花費',s.spent,'依實際金額累計，含固定付款'],['剩餘總預算',reserve.remainingTotal,'已預留固定支出 NT$'+money(reserve.fixedReserve)+' 與儲蓄；未知費用未預留'],['本期預計可存',p.projectedSaving,p.projectedBasis==='actual'?'本期已結束：收入 − 實際支出':p.projectedBasis==='pace'?'收入 − 照目前步調推估的總支出':'尚無花費紀錄，暫以預算估計'],['儲蓄預算',s.savingTarget,'獨立預留，不計入消費']];
 $('#metrics').innerHTML=cards.map(([label,n,note])=>`<div class="metric"><p class="muted">${label}</p><strong class="${n<0?'negative':''}">${money(n)}</strong><small>${note}</small></div>`).join('');
 $('#goalProgress').value=state.savings??0;$('#goalProgress').setAttribute('aria-label','目前已存金額，目標二十萬元');
 $('#goalText').textContent=state.savings===null?'目前存款待設定 · 尚無實際進度':`已存 NT$${money(state.savings)} · ${(state.savings/200000*100).toFixed(1)}%`;
 $('#goalNote').textContent=state.savings===null||p.projectedSaving===null?'設定目前存款與本期收入後，可查看預計期末總額。':`預計期末存款 NT$${money(state.savings+p.projectedSaving)}（目前存款＋本期預計可存）`;
 let html='';for(let n=0;n<new Date(ds[0]+'T12:00:00').getDay();n++)html+='<span class="calendar-empty" aria-hidden="true"></span>';
 for(const date of ds){const rows=L.breakdown(c,date),spent=rows.reduce((n,x)=>n+x.actual,0);const amount=spent>=10000?new Intl.NumberFormat('zh-TW',{notation:'compact',maximumFractionDigits:1}).format(spent):money(spent);html+=`<button class="calendar-day ${date===L.iso(new Date())?'today':''} ${date.slice(0,7)===selected?'':'next-month'}" data-day="${date}" aria-label="${date}，${rows.length?'花費 '+money(spent)+' 元':'尚無紀錄'}"><span>${Number(date.slice(8))}</span><small>${rows.length?esc(amount):'—'}</small></button>`;}$('#calendar').innerHTML=html;
}
function renderSettings(){
 const c=cycle(),s=L.stats({...c,key:selected}),ds=L.dates(selected);
 $('#settingsPeriod').textContent=`${selected.slice(0,4)} 年 ${Number(selected.slice(5))} 月 · ${ds[0].slice(5).replace('-','/')} 至 ${ds.at(-1).slice(5).replace('-','/')}`;
 $('#settingsMonth').value=selected;
 renderFixed(c);
 $('#budgetSummary').textContent=c.budgets?`支出預算 NT$${money(s.budget)} · 儲蓄 NT$${money(s.savingTarget)} · ${s.unknown?'尚有預算未設定':'配置合計 NT$'+money(s.allocation)}`:'目前沿用舊明細預算，請設定四類預算。';
 { const P=plan(),names={meals:'三餐',other:'其他',fixed:'固定',savings:'儲蓄'},extra=[];if(P.autoIncome)extra.push(`收入沿用 ${P.autoIncome}`);if(P.autoBudgets.length)extra.push(P.autoBudgets.map(k=>names[k]).join('、')+`依${P.dyn.dynamic?'動態':''}比例自動計算`);if(extra.length)$('#budgetSummary').textContent+=' · '+extra.join(' · '); }
 $('#budgetSummary').classList.toggle('negative',c.income!==null&&s.allocation>c.income);
 if(c.income!==null&&s.allocation>c.income)$('#budgetSummary').textContent+=' · 配置超過收入 NT$'+money(s.allocation-c.income);
 $('#allocationSummary').textContent=state.allocation?`分配比例：儲蓄 ${state.allocation.savings}% · 固定 ${state.allocation.fixed}% · 三餐 ${state.allocation.meals}% · 其他 ${state.allocation.other}% · 預備金目標 ${state.emergencyMonths??6} 個月`:'尚未設定分配比例：可先決定儲蓄比例，再依比例填入預算。';
 $('#legacyRecords').innerHTML=c.undatedOther?.length?`<details><summary>舊支出（未指定日期）</summary><p class="muted">以下保留於「其他」統計，不自行指定日期或畫入每日趨勢。</p><ul class="expense-list">${c.undatedOther.map(x=>`<li><div>${esc(x.note)}<small>預算 ${money(x.budget)}</small></div><span>實際 ${money(x.actual)}</span></li>`).join('')}</ul></details>`:'';
}

function openDateDetails(date){
 const key=L.cycleKey(new Date(date+'T12:00:00')),c=state.cycles[key]||L.defaults(),rows=L.breakdown(c,date),sum=rows.reduce((n,x)=>n+x.actual,0);
 $('#detailsTitle').textContent=date.replaceAll('-',' / ');$('#detailsBody').innerHTML=rows.length?`<ul class="expense-list">${rows.map(x=>`<li><div><strong>${esc(x.name)}</strong><small>${esc(x.category)}</small></div><span>NT$ ${money(x.actual)}</span></li>`).join('')}</ul>`:'<p class="empty-state">這一天尚無實際支出紀錄。</p>';
 $('#detailsTotal').textContent='當日總花費 NT$ '+money(sum);$('#detailsEdit').onclick=()=>{$('#dayDetails').close();selectedDate=date;setView('daily');};$('#dayDetails').showModal();
}
$('#detailsClose').onclick=()=>$('#dayDetails').close();
function renderAnalysis(){
 const c=cycle(),a=I.analyze(c,selected),s=a.stats,colors=['#a15e4b','#81917b','#676f7d'],names=['三餐開銷','其他','固定支出'],keys=['meals','other','fixed'],circ=2*Math.PI*52;let offset=0;
 const rings=keys.map((key,i)=>{const value=s.buckets[key].spent,length=s.spent?value/s.spent*circ:0;const html=`<circle cx="80" cy="80" r="52" fill="none" stroke="${colors[i]}" stroke-width="18" stroke-dasharray="${length} ${circ-length}" stroke-dashoffset="${-offset}" transform="rotate(-90 80 80)"><title>${names[i]}：${money(value)} 元</title></circle>`;offset+=length;return html;}).join('');
 $('#spendingChart').innerHTML=`<svg viewBox="0 0 160 160" role="img" aria-label="本期支出分布：${keys.map((k,i)=>names[i]+money(s.buckets[k].spent)+'元').join('、')}"><circle cx="80" cy="80" r="52" fill="none" stroke="#e5ded2" stroke-width="18"/>${rings}<text x="80" y="75" text-anchor="middle" font-size="12">${s.spent?'本期支出':'尚無支出'}</text><text x="80" y="99" text-anchor="middle" font-size="18">${money(s.spent)}</text></svg><ul class="chart-legend">${keys.map((k,i)=>`<li><span class="color-key" style="background:${colors[i]}"></span><span>${names[i]}</span><strong>NT$ ${money(s.buckets[k].spent)}</strong><small>${s.spent?(s.buckets[k].spent/s.spent*100).toFixed(1):'0'}%</small></li>`).join('')}</ul>`;
 $('#budgetChart').innerHTML=keys.map((k,i)=>{const b=s.buckets[k],ratio=b.budget>0?b.spent/b.budget*100:null;return `<div class="budget-bar-row"><div><span>${names[i]}</span><small>${money(b.spent)} / ${money(b.budget)}</small></div><div class="budget-track"><span style="width:${ratio===null?0:Math.min(100,ratio)}%;background:${ratio>100?'#ad493d':colors[i]}"></span></div><p class="${ratio>100?'negative':'muted'}">${b.budget===null?'預算未設定':b.budget===0?(b.spent?'無配置，已有花費':'未配置'):ratio.toFixed(1)+'%'+(ratio>100?' · 已超支':'')}</p></div>`;}).join('')+`<div class="saving-plan"><span>儲蓄預算 NT$ ${money(s.savingTarget)}</span><p class="muted">本期預計可存 NT$ ${money(s.projected)}；為估計值，不代表已實際存入。</p></div>`;
 const max=Math.max(...a.daily.map(x=>x.cumulative),1),xy=i=>[20+i*280/(a.daily.length-1),124-a.daily[i].cumulative/max*100],points=a.daily.map((x,i)=>xy(i).join(',')).join(' '),today=L.iso(new Date());
 $('#trendChart').innerHTML=`<svg viewBox="0 0 320 160" role="img" aria-label="已指定日期的累計支出趨勢，合計 ${money(a.daily.at(-1).cumulative)} 元"><path d="M20 24V124H300" fill="none" stroke="#b9ad9d"/><polyline points="${points}" fill="none" stroke="#a15e4b" stroke-width="2.5"/><text x="20" y="148" font-size="12">${a.daily[0].date.slice(5).replace('-','/')}</text><text x="300" y="148" text-anchor="end" font-size="12">${a.daily.at(-1).date.slice(5).replace('-','/')}</text><text x="20" y="16" font-size="12">NT$ ${money(a.daily.at(-1).cumulative)}</text></svg><p class="muted">僅計三餐與其他；固定支出另列，不畫入每日趨勢。未記帳的日子視為 0 元；未指定日期的舊支出不畫入。</p>`;
 $('#categoryTable').innerHTML=a.categories.length?`<table><caption>其他支出分類</caption><thead><tr><th>分類</th><th>實際金額</th></tr></thead><tbody>${a.categories.map(x=>`<tr><td>${esc(x.name)}</td><td>NT$ ${money(x.spent)}</td></tr>`).join('')}</tbody></table>`:'<p class="empty-state">尚無「其他」分類消費，記帳後即時更新。</p>';
 $('#analysisNote').textContent=`${selected} · ${s.unknown?'預算尚未設定完整；':''}僅統計實際輸入的消費，不含儲蓄。`;
 $('#analysisMonth').value=selected;
 renderPlan();
 renderAi();
}
// 本期節奏、儲蓄與預備金、極簡指標、冷靜清單。
const card=(label,value,note='',bad=false)=>`<div class="plan-card${bad?' negative':''}"><span>${label}</span><strong>${value}</strong>${note?`<small>${note}</small>`:''}</div>`;
const nt=n=>n===null?'—':'NT$ '+money(n);
const pctText=n=>n===null?'—':n.toFixed(n%1?1:0)+'%';
function renderPlan(){
 const c=cycle(),today=L.iso(new Date()),p=I.pace(c,selected,today),m=I.minimal(c,selected),e=I.emergency(state,selected),w=I.wishes(state);
 $('#paceBox').innerHTML=[
  card('今日可用',p.inCycle?nt(p.todayAllowance):'—',p.inCycle?(p.todayAllowance===null?'設定三餐與其他預算後計算':`剩餘預算 ÷ 剩下 ${p.daysLeft} 天（含今天）；今天已花 ${nt(p.todaySpent)}`):'不是目前這一期',p.todayAllowance!==null&&p.todaySpent>p.todayAllowance),
  card('照目前步調，期末花費',nt(p.projectedVariable),p.projectedVariable===null?'記帳後才能推估':p.projectedOver===null?'三餐與其他；預算未設定':p.projectedOver>0?`超出預算 ${nt(p.projectedOver)}，該踩煞車了`:`在預算內，還有 ${nt(-p.projectedOver)}`,p.projectedOver>0),
  card('平均每日花費',nt(p.avgDaily),`三餐＋其他，${p.elapsed} 天平均；未記帳的日子算 0 元`),
  card(p.finished?'本期儲蓄率':'預估儲蓄率',pctText(p.savingRate),p.targetRate===null?'設定收入與儲蓄預算後比較':`目標 ${pctText(p.targetRate)}`,p.savingRate!==null&&p.targetRate!==null&&p.savingRate<p.targetRate)
 ].join('');
 const basis=e.basis==='history'?`近 ${e.cycles} 期三餐＋固定支出平均`:e.basis==='budget'?'暫用本期三餐＋固定預算':'有記帳的期別結束後自動計算';
 const dyn=plan().dyn,pct=dyn.pct,base=state.allocation;
 $('#savingBox').innerHTML=[
  card('最低生活成本（每期）',nt(e.value),basis),
  card('緊急預備金',e.months===null?'—':e.months.toFixed(1)+' 個月',e.goal===null?'需要最低生活成本與目前存款':`目標 ${e.target} 個月 · ${nt(e.goal)}${e.months!==null&&e.months<e.target?`，還差 ${nt(Math.max(0,e.goal-state.savings))}`:'，已達成'}`,e.months!==null&&e.months<e.target),
  card(dyn.dynamic?'分配比例（動態）':'分配比例',pct?`存 ${pct.savings}%`:'未設定',pct?`${plan().fixed!==null?'固定用扣款合計':`固定 ${pct.fixed}%`} · 三餐 ${pct.meals}% · 其他 ${pct.other}%${dyn.changed?`（基準 存 ${base.savings}% · 餐 ${base.meals}% · 他 ${base.other}%）`:''}`:'在「設定」設定比例，先存再花')
 ].join('');
 $('#savingActions').innerHTML=(c.closed?'<p class="muted">本期結餘已轉入目前存款。</p>':p.leftover>0?`<button type="button" id="closeCycle">把本期結餘 ${nt(p.leftover)} 加入目前存款</button>`:'')
  +(dyn.dynamic&&dyn.basis?`<p class="muted">動態調整依據 ${dyn.basis} 這一期：${dyn.notes.map(esc).join('；')}。</p>`:dyn.dynamic?'<p class="muted">動態分配從 2026-12 起：上一期要有收入與四類預算，才會依儲蓄進度與預算消耗調整。</p>':'')
;
 if($('#closeCycle'))$('#closeCycle').onclick=closeCycle;
 $('#minimalBox').innerHTML=[
  card('「想要」佔其他',pctText(m.wantShare),m.otherSpent?`想要 ${nt(m.want)} / 其他 ${nt(m.otherSpent)}；記「其他」時可勾選`:'尚無「其他」花費'),
  card('零支出日',p.noSpendDays+' 天',`最長連續 ${p.longestNoSpend} 天`),
  card('訂閱持有成本',m.subscriptions?nt(m.subscriptionDaily)+' / 天':'—',m.subscriptions?`${m.subscriptions} 筆，每期 ${nt(m.subscriptionMonthly)}；每期檢查還要不要續`:'沒有訂閱'),
  card('冷靜清單省下',nt(w.saved),'放棄購買的累計金額')
 ].join('');
 $('#wishBox').innerHTML=(w.waiting.length||w.decided.length)?`<ul class="wish-list">${w.waiting.map(x=>`<li><div><strong>${esc(x.name)}</strong><small>${nt(x.price)} · ${x.ready?'冷靜期已過，還想要嗎？':`再等 ${x.hoursLeft} 小時`}</small></div><span class="wish-actions">${x.ready?`<button type="button" data-wish="bought" data-id="${esc(x.id)}">買了</button><button type="button" data-wish="skipped" data-id="${esc(x.id)}">不買了</button>`:''}<button type="button" data-wish="remove" data-id="${esc(x.id)}" aria-label="移除 ${esc(x.name)}">移除</button></span></li>`).join('')}${w.decided.map(x=>`<li class="decided"><div><strong>${esc(x.name)}</strong><small>${nt(x.price)} · ${x.status==='skipped'?'已放棄，省下':'已購買'}</small></div></li>`).join('')}</ul>`:'<p class="empty-state">清單是空的。下次想衝動購物時，先放進來。</p>';
}
function mutateState(fn){try{const next=L.clone(state);next.cycles[selected]??=L.defaults();fn(next,next.cycles[selected]);commit(next);render();}catch(e){toast(e.message||'儲存失敗，請匯出備份後重試。');}}
function closeCycle(){if(cycle().closed)return;const p=I.pace(cycle(),selected,L.iso(new Date()));if(!(p.leftover>0))return;mutateState((s,c)=>{if(c.closed)return;s.savings=Math.round(((s.savings??0)+p.leftover)*100)/100;c.closed=true;});toast(`已把 ${nt(p.leftover)} 加入目前存款。`);}
$('#wishBox').onclick=e=>{const b=e.target.closest('button[data-wish]');if(!b)return;const id=b.dataset.id,act=b.dataset.wish;
 mutateState(s=>{s.wishlist=(s.wishlist||[]).flatMap(x=>x.id!==id?[x]:act==='remove'?[]:[{...x,status:act}]);});
 if(act==='bought')toast('記得到當天的「其他」記上這筆，並勾選「想要」。');};
$('#wishAdd').onclick=()=>show('加入冷靜清單',`<label>想買的東西<input id="wishName" maxlength="80" placeholder="例如：新耳機"></label>${num('價格','wishPrice',null)}<p class="hint">48 小時後再決定要不要買。清單會跟帳目一起同步。</p>`,(c,s)=>{
 const name=$('#wishName').value.trim(),price=read('wishPrice');if(!name)throw Error('請輸入名稱。');if(price===null)throw Error('請輸入價格。');
 s.wishlist=[...(s.wishlist||[]),{id:'w'+Date.now().toString(36)+Math.random().toString(36).slice(2,6),name,price,addedAt:Date.now(),status:'waiting'}];
 if(s.wishlist.length>100)s.wishlist=s.wishlist.filter(x=>x.status==='waiting').concat(s.wishlist.filter(x=>x.status!=='waiting').slice(-(100-s.wishlist.filter(x=>x.status==='waiting').length)));});
function editAllocation(){const p=state.allocation||{fixed:35,meals:25,other:15,savings:25},field=(label,id,v,max)=>`<label>${label}<input type="number" inputmode="numeric" id="${id}" min="1" max="${max}" step="1" value="${v}"></label>`;
 show('比例分配與預備金目標',`<p class="hint">先決定要存多少，剩下的才分給生活。比例由你決定，以下預設只是起點，不是理財建議。從 2026-12 起，四類預算沒填的就依這組比例自動計算；已設定每月扣款時，固定支出用扣款合計，其餘三類依比例分配剩下的錢。</p><div class="fields">${field('儲蓄 %','ps',p.savings,100)}${field('固定支出 %（有每月扣款時改用實際扣款合計）','pf',p.fixed,100)}${field('三餐 %','pm',p.meals,100)}${field('其他 %','po',p.other,100)}</div>${field('緊急預備金目標（幾個月的最低生活成本）','pe',state.emergencyMonths??6,36)}<label class="want-toggle"><input type="checkbox" id="pdyn"${I.dynamicSetting(state).enabled?' checked':''}>每期依儲蓄進度與預算消耗動態調整比例（從 ${I.dynamicSetting(state).since} 起，每期最多挪 3%）</label>`,(c,s)=>{
  const n=id=>{const v=Number($('#'+id).value);if(!Number.isInteger(v)||v<0)throw Error('比例請填 0 以上的整數。');return v;};
  const pct={savings:n('ps'),fixed:n('pf'),meals:n('pm'),other:n('po')},sum=pct.savings+pct.fixed+pct.meals+pct.other,months=Number($('#pe').value);
  if(sum>100)throw Error(`比例合計 ${sum}%，不能超過 100%。`);if(!Number.isInteger(months)||months<1||months>36)throw Error('預備金目標請填 1 到 36 個月。');
  s.allocation=pct;s.emergencyMonths=months;s.dynamic={enabled:$('#pdyn').checked,since:I.dynamicSetting(state).since};
 });}
$('#allocationEdit').onclick=editAllocation;
// 頭像跟著主程式的版本號走，才能長期快取；發新版自動換新網址。
const AVATAR='xiaoguang.png'+((document.querySelector('script[src*="app.bundle.js"]')?.src||'').match(/[?&]v=[\d.]+/)?.[0].replace('&','?')||'');
// 小光點評：只送彙總（金額、日期、分類），結果只存在這個瀏覽器。
let aiBusy=false,aiError='';
const aiCacheKey=()=>KEY+'-xiaoguang';
function aiSaved(){try{return JSON.parse(localStorage.getItem(aiCacheKey())||'{}');}catch{return {};}}
function aiSave(cycleKey,entry){try{const all=aiSaved();all[cycleKey]=entry;const keys=Object.keys(all).sort().slice(-6);localStorage.setItem(aiCacheKey(),JSON.stringify(Object.fromEntries(keys.map(k=>[k,all[k]]))));}catch{}}
const botBubble=text=>`<div class="chat-row bot"><img class="chat-avatar" src="${AVATAR}" alt="" width="44" height="44"><div class="chat-body"><span class="chat-name">小光</span><p class="chat-bubble">${esc(text)}</p></div></div>`;
const meBubble=text=>`<div class="chat-row me"><p class="chat-bubble">${esc(text)}</p></div>`;
function renderAi(){
 const box=$('#aiThread');if(!box)return;
 const summary=AI.buildSummary(cycle(),selected,L.iso(new Date()),state),print=AI.fingerprint(summary),saved=aiSaved()[selected],ask=$('#aiAsk');
 let html;
 if(aiBusy)html=meBubble('幫我點評這期開銷')+'<div class="chat-row bot"><img class="chat-avatar" src="${AVATAR}" alt="" width="44" height="44"><div class="chat-body"><span class="chat-name">小光</span><p class="chat-bubble typing" aria-label="小光正在看帳"><i></i><i></i><i></i></p></div></div>';
 else if(!AI.hasData(summary))html=botBubble('這期還沒有花費可以點評。先記幾筆，我再來挑毛病。');
 else if(aiError)html=meBubble('幫我點評這期開銷')+botBubble(aiError);
 else if(saved)html=meBubble('幫我點評這期開銷')+botBubble(saved.reply)+(saved.print===print?'':'<p class="chat-stale">帳目已更新，這是更新前的點評。</p>');
 else html=botBubble(googleMode?'想知道我怎麼看這期的帳？按下面的按鈕，我會挑出該省的地方。':'登入 Google 之後，我才能幫你點評這期的帳。');
 box.innerHTML=html;
 ask.disabled=aiBusy||!googleMode||!AI.hasData(summary);
 ask.textContent=aiBusy?'小光看帳中…':saved?'重新點評':'請小光點評';
 box.scrollTop=box.scrollHeight;
}
async function askAi(){
 if(aiBusy||!googleMode)return;
 const cycleKey=selected,summary=AI.buildSummary(cycle(),cycleKey,L.iso(new Date()),state);
 if(!AI.hasData(summary))return;
 aiBusy=true;aiError='';renderAi();
 try{aiSave(cycleKey,{print:AI.fingerprint(summary),reply:await AI.requestReview(summary)});}
 catch(e){aiError=e.message||'小光暫時無法點評，請稍後再試。';}
 finally{aiBusy=false;if(currentView==='analysis')renderAi();}
}
$('#aiAsk').onclick=askAi;
function show(title,body,onSave){if(accountSwitching){toast("正在切換帳號，請稍候。");return;}editingCycle=selected;$('#editTitle').textContent=title;$('#editBody').innerHTML=body;$('#editError').textContent='';editing=onSave;$('#editor').showModal();}
function num(label,id,value,fieldClass='',hint=''){
 const legacy=value!=null&&!Number.isInteger(value);
 const cents=legacy?Math.round(value*100):0;
 const keys=[['＋','加'],['－','減'],['×','乘'],['÷','除'],['＝','計算結果']];
 return `<div class="amount-field"><label>${label}<input ${id?'id="'+id+'"':''} class="amount-input ${fieldClass}" type="text" inputmode="numeric" autocomplete="off" maxlength="80" value="${legacy?'':value??''}" ${legacy?'data-original="'+value+'"':''} placeholder="${legacy?'原有 '+Math.floor(cents/100)+' 元 '+cents%100+' 分':esc(hint||'未知，留空')}"></label>
 ${legacy?'<button type="button" class="clear-original">清除原金額</button>':''}
 <div class="amount-keys" role="group" aria-label="${label}運算">${keys.map(([key,name])=>`<button type="button" data-op="${key}" aria-label="${name}">${key}</button>`).join('')}</div></div>`;
}
function readAmount(input){
 if(input.value===''&&input.dataset.original!==undefined)return Number(input.dataset.original);
 try{return L.calculateAmount(input.value);}catch(error){input.focus();throw error;}
}
function read(id){return readAmount($('#'+id));}
function forgetOriginal(input){
 if(input.dataset.original===undefined)return;
 delete input.dataset.original;
 input.placeholder='未知，留空';
 input.closest('.amount-field').querySelector('.clear-original')?.remove();
}
const editBody=$('#editBody');
editBody.addEventListener('focusin',event=>{
 if(!event.target.matches('.amount-input'))return;
 editBody.querySelector('.amount-field.active')?.classList.remove('active');
 event.target.closest('.amount-field').classList.add('active');
});
const validAmountChars=text=>/^[0-9+*/-]*$/.test(L.normalizeAmount(text));
const inputHint='金額只能輸入整數，可用 ＋、－、×、÷ 計算。';
editBody.addEventListener('beforeinput',event=>{
 if(event.target.matches('.amount-input')&&event.data&&!validAmountChars(event.data)){
  event.preventDefault();$('#editError').textContent=inputHint;
 }
});
editBody.addEventListener('paste',event=>{
 const input=event.target;
 if(!input.matches('.amount-input'))return;
 const pasted=event.clipboardData?.getData('text');
 if(pasted==null)return;
 if(!validAmountChars(pasted)||input.value.length-(input.selectionEnd-input.selectionStart)+pasted.length>80){
  event.preventDefault();$('#editError').textContent=inputHint+' 算式最長 80 字。';
 }
});
editBody.addEventListener('input',event=>{
 const input=event.target;
 if(!input.matches('.amount-input'))return;
 if(!validAmountChars(input.value)){
  input.value=input.dataset.lastValue??input.defaultValue;
  $('#editError').textContent=inputHint;return;
 }
 input.dataset.lastValue=input.value;
 forgetOriginal(input);$('#editError').textContent='';
});
function applyAmountKey(input,key){
 try{
  if(key==='＝'){
   if(input.value==='')return;
   input.value=String(L.calculateAmount(input.value));
  }else{
   const start=input.selectionStart,end=input.selectionEnd;
   if(input.value.length-(end-start)>=80)throw Error('算式最長 80 字。');
   input.setRangeText(key,start,end,'end');
  }
  input.dataset.lastValue=input.value;forgetOriginal(input);$('#editError').textContent='';
 }catch(error){$('#editError').textContent=error.message;}
 input.focus();
}
editBody.addEventListener('click',event=>{
 const button=event.target.closest('[data-op],.clear-original');
 if(!button)return;
 const input=button.closest('.amount-field').querySelector('.amount-input');
 if(button.classList.contains('clear-original')){forgetOriginal(input);input.focus();return;}
 applyAmountKey(input,button.dataset.op);
});
editBody.addEventListener('keydown',event=>{
 if(event.key==='='&&event.target.matches('.amount-input')){event.preventDefault();applyAmountKey(event.target,'＝');}
});
function checkbox(id,done){return `<label class="check"><input type="checkbox" id="${id}" ${done?'checked':''}>已完成（須填實際金額；無支出可填 0）</label>`;}
function readItem(prefix){const x={budget:read(prefix+'b'),actual:read(prefix+'a'),done:$('#'+prefix+'d').checked};if(x.done&&x.actual===null)throw Error('勾選完成前，請填寫實際金額。');return x;}
function editMeal(date,index){const x=cycle().days[date]?.meals[index]||L.item();show(date+' · '+L.mealNames[index],`${num('實際金額','ma',x.actual)}<p class="hint">按儲存即記帳；填 0 表示沒有花費，留空則清除這筆金額。</p>`,c=>{const actual=read('ma');L.day(c,date).meals[index]={...x,actual,done:actual!==null};});}
const options=selected=>(L.dailyCategories.includes(selected)?L.dailyCategories:[selected,...L.dailyCategories]).map(x=>`<option ${x===selected?'selected':''}>${esc(x)}</option>`).join('');
function detailRow(x={category:'其他',note:'',...L.item()}){return `<div class="detail-row" data-budget="${x.budget??''}"><div class="row-top"><select aria-label="分類">${options(x.category)}</select><button type="button" class="remove">移除</button></div><label>說明<input class="note" maxlength="200" value="${esc(x.note)}" placeholder="例如：咖啡、回診"></label>${num('實際金額','',x.actual,'actual')}<label class="want-toggle"><input type="checkbox" class="want"${x.want?' checked':''}>這筆是「想要」，不是「需要」</label></div>`;}
function editOther(date){const c=cycle(),rows=c.days[date]?.other||[];show(date+' · 其他',`<p class="hint">只記錄每日額外花費。房租與訂閱請到「設定」，不在此重複記錄。信用卡僅記未曾入帳的消費。</p><div id="rows">${rows.map(detailRow).join('')}</div><button type="button" id="addRow">新增明細</button>`,draft=>{
 const list=[];for(const row of $('#rows').children){const actual=readAmount(row.querySelector('.actual'));const x={category:row.querySelector('select').value,note:row.querySelector('.note').value,budget:row.dataset.budget===''?null:Number(row.dataset.budget),actual,done:actual!==null};if(row.querySelector('.want').checked)x.want=true;list.push(x);}L.day(draft,date).other=list;
 });
 $('#addRow').onclick=()=>$('#rows').insertAdjacentHTML('beforeend',detailRow());
 $('#rows').onclick=e=>{if(e.target.classList.contains('remove'))e.target.closest('.detail-row').remove();};
}
const prevKey=key=>{const [y,m]=key.split('-').map(Number),d=new Date(y,m-2,1);return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`;};
const legacyFixed=c=>L.fixedRows(c).filter(x=>x.budget!==null||x.actual!==null);
function renderFixed(c){
 if(!L.usesRecurring(state,selected)&&state.recurringSince){
  $('#fixed').innerHTML='<p class="muted">這一期在啟用每月自動扣款之前，以下為當期逐筆記錄。</p>'+c.fixed.map(x=>{const t=L.fixedTotal(x);return `<button class="fixed-card" data-fixed="${esc(x.id)}"><strong>${x.name}</strong><span>${x.id==='subscription'?t.count+' 筆訂閱 · ':''}每期金額 ${t.budget===null?'未設定':'NT$'+money(t.budget)}　實際 ${t.actual===null?'未填':'NT$'+money(t.actual)}</span></button>`;}).join('');return;}
 const today=L.iso(new Date()),items=L.recurringItems(state,selected,today),overrides=state.cycles[selected]?.recurring||{},legacy=state.recurringSince?[]:legacyFixed(rawCycle());
 $('#fixed').innerHTML=(legacy.length?`<div class="recurring-migrate"><p class="muted">這一期已有 ${legacy.length} 筆逐期記錄的房租／訂閱。轉成每月自動扣款後，之後每一期都會自動帶入。</p><button type="button" id="recurringMigrate">轉成每月自動扣款</button></div>`:'')+L.recurringGroups.map(g=>{
  const list=L.activeRecurring(state,selected).filter(x=>x.group===g.id);
  return `<div class="recurring-group"><h4>${g.name}</h4>${list.map(x=>{const row=items.find(y=>y.id===x.id),o=overrides[x.id]||{},date=L.debitDate(selected,x.day).slice(5).replace('-','/');
   const status=o.skip?'本期不扣':row.done?`已於 ${date} 扣款`:`${date} 將扣款`;
   return `<button type="button" class="fixed-card${o.skip?' skipped':''}" data-recurring="${esc(x.id)}"><strong>${esc(x.name)}</strong><span>每月 ${x.day} 日 · NT$ ${money(x.amount)}${row&&row.adjusted?` · 本期 NT$ ${money(row.budget)}`:''} · ${status}</span></button>`;}).join('')||'<p class="muted empty-line">尚未設定</p>'}<button type="button" class="recurring-add" data-add="${g.id}">新增${g.name}項目</button></div>`;}).join('');
}
const recurringHints={rent:['房租','管理費','車位'],utility:['電費','水費','瓦斯','網路','手機','管理費'],subscription:['影音串流','音樂','雲端空間','軟體','健身房']};
function editRecurring(id,group){
 const x=(state.recurring||[]).find(y=>y.id===id),g=L.recurringGroups.find(y=>y.id===(x?.group||group)),o=state.cycles[selected]?.recurring?.[id]||{};
 show((x?'編輯':'新增')+g.name+'項目',`<p class="hint">每月固定扣款，之後每一期都會自動帶入；到扣款日自動計入固定支出。若當月沒有該日（例如 31 日），改在當月最後一天。</p>
 <label>名稱<input id="rname" maxlength="40" list="rnames" value="${esc(x?.name||(g.id==='rent'?'房租':''))}" placeholder="例如：${recurringHints[g.id][0]}"></label><datalist id="rnames">${recurringHints[g.id].map(n=>`<option value="${n}">`).join('')}</datalist>
 <div class="fields">${num('每月金額','ramount',x?.amount??null)}<label>每月扣款日<input id="rday" type="number" inputmode="numeric" min="1" max="31" step="1" value="${x?.day??5}"></label></div>
 ${x?`<h4 class="recurring-sub">只調整 ${selected} 這一期</h4>${num('本期金額（留空＝與每月金額相同）','rthis',o.amount??null)}<label class="want-toggle"><input type="checkbox" id="rskip"${o.skip?' checked':''}>本期不扣款</label><button type="button" id="rstop" class="danger-link">停止這項扣款</button>`:''}`,(c,s)=>{
  const name=$('#rname').value.trim(),amount=read('ramount'),day=Number($('#rday').value);
  if(!name)throw Error('請填寫名稱。');if(amount===null)throw Error('請填寫每月金額。');if(!Number.isInteger(day)||day<1||day>31)throw Error('扣款日請填 1 到 31。');
  s.recurring??=[];s.recurringSince??=selected;if(s.recurringSince>selected)s.recurringSince=selected;
  if(!x){s.recurring.push({id:'r'+Date.now().toString(36)+Math.random().toString(36).slice(2,6),group:g.id,name,amount,day,since:selected});return;}
  let tpl=s.recurring.find(y=>y.id===id);tpl.name=name;
  if((tpl.amount!==amount||tpl.day!==day)&&tpl.since<selected){
   // 金額或扣款日改變：舊設定保留給過去的期別，新設定從這一期開始，過去的帳不會被改寫。
   const next={...tpl,id:'r'+Date.now().toString(36)+Math.random().toString(36).slice(2,6),amount,day,since:selected};delete next.end;
   tpl.end=prevKey(selected);s.recurring.push(next);if(c.recurring?.[id]){c.recurring[next.id]=c.recurring[id];delete c.recurring[id];}tpl=next;
  }else Object.assign(tpl,{amount,day});
  const thisAmount=read('rthis'),skip=$('#rskip').checked;c.recurring??={};
  if(thisAmount===null&&!skip)delete c.recurring[tpl.id];else c.recurring[tpl.id]={amount:thisAmount,skip};
  if(!Object.keys(c.recurring).length)delete c.recurring;
 });
 if($('#rstop'))$('#rstop').onclick=()=>{if(!confirm(`停止「${x.name}」之後，下一期起不再扣款；已扣款的期別保留。確定？`))return;
  mutateState((s,c)=>{const tpl=s.recurring.find(y=>y.id===id),paid=L.debitDate(selected,tpl.day)<=L.iso(new Date());tpl.end=paid?selected:prevKey(selected);if(tpl.end<tpl.since)s.recurring=s.recurring.filter(y=>y.id!==id);if(c.recurring){delete c.recurring[id];if(!Object.keys(c.recurring).length)delete c.recurring;}});
  $('#editor').close();toast('已停止這項扣款。');};
}
function migrateRecurring(){
 const legacy=legacyFixed(rawCycle());if(!legacy.length)return;
 mutateState(s=>{s.recurring??=[];s.recurringSince=selected;
  for(const x of legacy){const group=x.parent==='subscription'||x.id==='subscription'?'subscription':x.category==='水電網路'?'utility':'rent';
   s.recurring.push({id:'r'+Date.now().toString(36)+Math.random().toString(36).slice(2,6),group,name:(x.name||'').slice(0,40)||L.recurringGroups.find(g=>g.id===group).name,amount:x.budget??x.actual,day:x.date?Number(x.date.slice(8)):5,since:selected});}});
 toast('已轉成每月自動扣款，請確認每筆的扣款日。');
}
$('#fixed').addEventListener('click',e=>{const r=e.target.closest('[data-recurring]'),a=e.target.closest('[data-add]');if(e.target.id==='recurringMigrate')migrateRecurring();else if(r)editRecurring(r.dataset.recurring);else if(a)editRecurring(null,a.dataset.add);});
function editFixed(id,date){if(id==='subscription')return editSubscriptions(date);const x=cycle().fixed.find(x=>x.id===id),ds=L.dates(selected);show(x.name+' · 固定支出',`<p class="hint">整期只計算一次；實際金額為累計付款。此筆明細預算不會與「固定支出」分類預算重複相加。</p><div class="fields">${num('每期金額（預算）','fb',x.budget)}${num('實際金額（累計）','fa',x.actual)}</div><label>付款日（可留空）<input type="date" id="fdate" min="${ds[0]}" max="${ds.at(-1)}" value="${date||x.date||''}"></label>${checkbox('fd',x.done)}`,c=>{const y=c.fixed.find(y=>y.id===id);Object.assign(y,readItem('f'),{date:$('#fdate').value||null});});}
function editSettings(){const c=rawCycle(),P=plan(),auto=P.cycle,own=c.budgets||{meals:null,other:null,fixed:null,savings:c.savingTarget??null},on=selected>=I.dynamicSetting(state).since,pct=P.dyn.pct;
 const hint=k=>P.autoBudgets.includes(k)?`留空＝自動 ${money(auto.budgets[k])}`:k==='fixed'&&P.fixed!==null?`留空＝每月扣款合計 ${money(P.fixed)}`:'未知，留空';
 const pctLine=pct?`目前${P.dyn.dynamic?'動態':''}比例：儲蓄 ${pct.savings}% · 三餐 ${pct.meals}% · 其他 ${pct.other}%${P.fixed!==null?' · 固定支出用每月扣款合計':` · 固定 ${pct.fixed}%`}`:'尚未設定分配比例';
 show('預算與分配',`<p class="hint">${selected} 這一期。${on?'收入留空會沿用上一期；四類預算留空，會依比例自動計算；有填的就照你填的。0 代表刻意不配置。':'留空表示未知，0 表示不配置。'}</p>${num('本期實領收入','income',c.income,'',P.autoIncome?`留空＝沿用 ${P.autoIncome} 的 ${money(auto.income)}`:'未知，留空')}<div class="fields">${num('三餐開銷','bmeals',own.meals,'',hint('meals'))}${num('其他','bother',own.other,'',hint('other'))}${num('固定支出','bfixed',own.fixed,'',hint('fixed'))}${num('儲蓄','bsavings',own.savings,'',hint('savings'))}</div><p class="hint">${esc(pctLine)}</p><div class="dialog-actions-inline"><button type="button" id="fillAllocation"${pct?'':' disabled'}>依比例填入上面欄位</button><button type="button" id="openAllocation">調整分配比例</button></div><p class="hint">配置合計＝三類支出預算＋儲蓄；超過收入仍可儲存，系統會提醒。</p>`,draft=>{draft.income=read('income');draft.budgets={meals:read('bmeals'),other:read('bother'),fixed:read('bfixed'),savings:read('bsavings')};draft.savingTarget=draft.budgets.savings;});
 $('#fillAllocation').onclick=()=>{let income;try{income=read('income');}catch{income=null;}income??=auto.income;if(!(income>0)){toast('請先填本期收入。');return;}const a=I.allocate(income,pct,P.fixed);for(const [id,k] of [['bmeals','meals'],['bother','other'],['bsavings','savings']])$('#'+id).value=a[k];if(P.fixed===null)$('#bfixed').value=a.fixed;};
 $('#openAllocation').onclick=()=>{$('#editor').close();editAllocation();};
}
function subscriptionRow(x,date){const ds=L.dates(selected);return `<div class="subscription-row" data-id="${esc(x?.id||'sub-'+Date.now()+'-'+Math.random().toString(36).slice(2))}"><div class="row-top"><label>訂閱內容<input class="sub-name" maxlength="80" value="${esc(x?.name||'')}" placeholder="例如：音樂服務"></label><button type="button" class="sub-remove">移除</button></div><div class="fields">${num('每期金額（預算）','',x?.budget,'sub-budget')}${num('實際付款（累計）','',x?.actual,'sub-actual')}</div><label>付款日期<input class="sub-date" type="date" min="${ds[0]}" max="${ds.at(-1)}" value="${x?.date||date||''}"></label><label class="check"><input class="sub-done" type="checkbox" ${x?.done?'checked':''}>本期已付清</label></div>`;}
function editSubscriptions(date){
 const sub=cycle().fixed.find(x=>x.id==='subscription');show('訂閱明細',`<p class="hint">自行新增訂閱名稱與每期金額。填「每期金額」只代表預算；付款後再填實際金額。每筆只計一次。</p><div id="subscriptions">${(sub.items||[]).map(x=>subscriptionRow(x)).join('')}</div><button type="button" id="addSubscription">新增訂閱</button>`,c=>{
  const list=[];for(const row of $('#subscriptions').children){const amount=sel=>readAmount(row.querySelector(sel));const x={id:row.dataset.id,name:row.querySelector('.sub-name').value.trim(),budget:amount('.sub-budget'),actual:amount('.sub-actual'),date:row.querySelector('.sub-date').value||null,done:row.querySelector('.sub-done').checked};if(!x.name)throw Error('請填寫每筆訂閱內容，或移除空白列。');if(x.done&&x.actual===null)throw Error('已付清訂閱必須填寫實際金額。');list.push(x);}const x=c.fixed.find(x=>x.id==='subscription');Object.assign(x,{budget:null,actual:null,done:false,date:null,items:list});
 });
 $('#addSubscription').onclick=()=>$('#subscriptions').insertAdjacentHTML('beforeend',subscriptionRow(null,date));
 $('#subscriptions').onclick=e=>{if(e.target.classList.contains('sub-remove')){const row=e.target.closest('.subscription-row');const paid=row.querySelector('.sub-actual');if((paid.value!==''||paid.dataset.original!==undefined)&&!confirm('移除後，本期統計會扣掉這筆訂閱的付款金額。確定移除？'))return;row.remove();}};
}
function saveEditor(){try{const candidate=L.clone(state);candidate.cycles[editingCycle]??=L.defaults();editing(candidate.cycles[editingCycle],candidate);commit(candidate);$('#editor').close();render();return true;}catch(e){$('#editError').textContent=e.message||'儲存失敗，請匯出備份後重試。';return false;}}
$('#editForm').onsubmit=e=>{e.preventDefault();saveEditor();};$('#close').onclick=$('#cancel').onclick=()=>$('#editor').close();
$('#calendar').onclick=e=>{const b=e.target.closest('[data-day]');if(b)openDateDetails(b.dataset.day);};
$('#fixed').onclick=e=>{const b=e.target.closest('[data-fixed]');if(b)editFixed(b.dataset.fixed);};
function move(delta){const [y,m]=selected.split('-').map(Number),d=new Date(y,m-1+delta,5),key=L.cycleKey(d);if(+key.slice(0,4)<1900||+key.slice(0,4)>2200)return;selected=key;render();}
$('#prev').onclick=()=>move(-1);$('#next').onclick=()=>move(1);$('#today').onclick=()=>{selected=L.cycleKey();render();};$('#month').min='1900-01';$('#month').max='2200-12';$('#month').onchange=e=>{if(e.target.checkValidity()&&e.target.value){selected=e.target.value;render();}};
for(const id of ['settingsMonth','analysisMonth']){$('#'+id).min='1900-01';$('#'+id).max='2200-12';$('#'+id).onchange=e=>{if(e.target.checkValidity()&&e.target.value){selected=e.target.value;render();}};}
$('#settings').onclick=editSettings;$('#goalEdit').onclick=()=>show('更新目前存款',`${num('目前已存金額（所有週期共用）','savings',state.savings)}<p class="hint">請填入你目前已存下的金額；本工具不會將月結餘自動加入存款。期末估計＝此金額＋所選本期預計可存，請於期初更新基準，避免重複加上已存入的金額。未知時留空。</p>`,(c,s)=>{s.savings=read('savings');});
$('#export').onclick=()=>download(blocked?(raw||JSON.stringify(state)):JSON.stringify(state,null,2),`minimalist-${L.iso(new Date())}${blocked?'-recovery':''}.json`);
$('#import').onclick=()=>$('#file').click();$('#file').onchange=async e=>{const file=e.target.files[0];if(!file)return;const importKey=KEY,importRaw=raw;try{if(file.size>10*1024*1024)throw Error('備份上限為 10 MB。');const candidate=L.validate(JSON.parse(await file.text()));if(KEY!==importKey||raw!==importRaw)throw Error('帳號或帳目已變更，請重新選擇備份。');if(!confirm(`備份包含 ${Object.keys(candidate.cycles).length} 個週期。匯入會取代所有目前帳目；系統會先下載目前資料備份。確定匯入？`))return;
 if(raw!==null)download(raw,`minimalist-before-import-${Date.now()}.json`);
 const previousBlocked=blocked;blocked=false;try{commit(candidate);}catch(err){blocked=previousBlocked;throw err;}render();toast('備份已匯入。');}catch(err){toast(err.message||'匯入失敗，原資料保持不變。');}finally{e.target.value='';}};
window.addEventListener('storage',e=>{if(e.key===KEY){toast('另一分頁已變更資料，請重新整理後繼續。');$('#saveStatus').textContent='資料已在另一分頁變更，請重新整理';}});
function renderDaily(){
 const key=L.cycleKey(new Date(selectedDate+'T12:00:00')),c=I.plan(state,key,L.iso(new Date())).cycle,s=D.summary(c,selectedDate),date=new Date(selectedDate+'T12:00:00');
 $('#dayTitle').textContent=`${date.getMonth()+1} 月 ${date.getDate()} 日`;
 $('#dayWeek').textContent=`${date.getFullYear()} 年 · 星期${'日一二三四五六'[date.getDay()]}`;
 const isToday=selectedDate===L.iso(new Date());
 $('#dailyCard').classList.toggle('is-other-day',!isToday);$('#dailyCard').classList.toggle('is-over-budget',s.overspent);
 $('#dayBadge').textContent=s.overspent?'當日超支':isToday?'今天':'非今日';
 $('#dayEntries').innerHTML=s.entries.map((x,i)=>`<button class="daily-entry ${x.actual!==null?'done':''}" data-kind="${x.kind}" aria-label="${selectedDate} ${x.name}"><span class="entry-symbol" aria-hidden="true">${['早','午','晚','＋'][i]}</span><span class="daily-entry-copy"><strong>${x.name}</strong><span>${x.actual!==null?'NT$ '+money(x.actual):'點選記帳'}</span></span><span class="entry-status" aria-label="編輯金額">＋</span></button>`).join('');
 $('#daySpent').textContent='NT$ '+money(s.spent);
 $('#dayBudget').textContent=s.dailyMealBudget===null?'尚未設定三餐預算':s.dailyMealBudget===0?(s.mealSpent?'三餐未配置 · 已超支':'三餐未配置'): `當日三餐額度已用 ${s.ratio.toFixed(1)}%`;
 $('#dayRemainingMeals').textContent='本期剩餘三餐預算 NT$ '+money(s.remainingMeals);
 $('#dayRemainingTotal').textContent='本期剩餘總預算 NT$ '+money(s.remainingTotal);
 $('#dayRemainingMeals').classList.toggle('negative',s.remainingMeals<0);$('#dayRemainingTotal').classList.toggle('negative',s.remainingTotal<0);
 $('#dayBudgetNote').textContent=s.dailyTotalBudget===null&&s.dailyMealBudget===null?'設定預算後顯示當日額度':`當日額度（剩餘預算 ÷ 剩 ${s.daysLeft} 天）· 三餐 ${money(s.dailyMealBudget)} / 總額 ${money(s.dailyTotalBudget)}`;
 $('#dayBudget').classList.toggle('negative',s.ratio!==null&&s.ratio>100);
 $('#dayPrev').disabled=selectedDate<='1900-01-01';$('#dayNext').disabled=selectedDate>='2200-12-31';
}
function openDayEntry(date,kind){selected=L.cycleKey(new Date(date+'T12:00:00'));kind==='other'?editOther(date):editMeal(date,Number(kind));}
function changeDay(date,animate=true){if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||date<'1900-01-01'||date>'2200-12-31')return;selectedDate=date;renderDaily();if(animate&&typeof matchMedia==='function'&&!matchMedia('(prefers-reduced-motion: reduce)').matches)$('#dailyCard').animate?.([{opacity:.35,transform:'translateY(8px)'},{opacity:1,transform:'translateY(0)'}],{duration:180});}
const viewPanels={daily:'dailyView',overview:'overview',analysis:'analysisView',settings:'settingsView',about:'aboutView'};
function setView(view){
 if(!Object.hasOwn(viewPanels,view))return;
 if(currentView==='daily'&&['overview','analysis','settings'].includes(view))selected=L.cycleKey(new Date(selectedDate+'T12:00:00'));
 currentView=view;
 for(const [name,id] of Object.entries(viewPanels)){const active=name===view;$('#'+id).hidden=!active;$('#tab-'+name).setAttribute('aria-selected',String(active));$('#tab-'+name).tabIndex=active?0:-1;}
 render();
 if(view==='daily'&&typeof maybePromptLogin==='function')maybePromptLogin();
}
for(const name of Object.keys(viewPanels)){
 const tab=$('#tab-'+name);tab.onclick=()=>setView(name);
 tab.onkeydown=e=>{const names=Object.keys(viewPanels),index=names.indexOf(name);let next;if(e.key==='ArrowRight')next=(index+1)%names.length;else if(e.key==='ArrowLeft')next=(index+names.length-1)%names.length;else if(e.key==='Home')next=0;else if(e.key==='End')next=names.length-1;else return;e.preventDefault();setView(names[next]);$('#tab-'+names[next]).focus();};
}
$('#dayEntries').onclick=e=>{const b=e.target.closest('[data-kind]');if(b)openDayEntry(selectedDate,b.dataset.kind);};
$('#dayPrev').onclick=()=>changeDay(D.shift(selectedDate,-1));$('#dayNext').onclick=()=>changeDay(D.shift(selectedDate,1));$('#dayToday').onclick=()=>changeDay(L.iso(new Date()));
const dayWatcher=D.watchDay(date=>{changeDay(date);if(!$('#overview').hidden){selected=L.cycleKey(new Date(date+'T12:00:00'));render();}toast('新的一天，已翻到今天的記帳卡片。');});
window.addEventListener('focus',()=>dayWatcher.check());document.addEventListener?.('visibilitychange',()=>{if(!document.hidden)dayWatcher.check();});
render();
if(blocked)toast('無法讀取本機帳目，請到「設定」匯出原始資料或匯入有效備份。');

function currentJSON(){return JSON.stringify(state);}
function queueCloud(){
 if(googleMode){googleQueue();return;}
 syncBadge('pending');
}
