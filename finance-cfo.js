/* Executive dashboard and investor commitments. The ledger is the single source of actual cash. */
const CFO_INVESTOR_CATS=['Привлечённые средства','Возврат привлечённых средств','Проценты инвесторам'];
function cfoInvestorTx(t){return CFO_INVESTOR_CATS.includes(t.category)&&((t.category==='Привлечённые средства'&&t.type==='income'&&t.cash_only)||(t.category==='Возврат привлечённых средств'&&t.type==='expense'&&t.cash_only)||(t.category==='Проценты инвесторам'&&t.type==='expense'&&!t.cash_only))&&!t.source_mode&&!t.property_bonus_id}
function cfoInvestorRows(id){return state.transactions.filter(t=>t.investor_id===id&&cfoInvestorTx(t)).sort((a,b)=>a.date.localeCompare(b.date))}
function cfoDays(a,b){return Math.max(0,Math.round((Date.parse(b+'T00:00:00Z')-Date.parse(a+'T00:00:00Z'))/86400000))}
function cfoMonthDate(date,offset=0,day=null){
 const [y,m,d]=date.split('-').map(Number),x=new Date(Date.UTC(y,m-1+offset,1)),last=new Date(Date.UTC(x.getUTCFullYear(),x.getUTCMonth()+1,0)).getUTCDate();
 x.setUTCDate(Math.min(day??d,last));return x.toISOString().slice(0,10)
}
function cfoAnnualRate(x){return Number(x.rate)*(x.rate_basis==='monthly'?12:1)}
function cfoInterestAt(x,rows,date){
 const limit=date<x.due_at?date:x.due_at;
 const relevant=rows.filter(t=>t.date<=limit&&t.category!=='Проценты инвесторам'),rate=cfoAnnualRate(x)/100/365;
 let prev=null,bal=0,value=0;
 for(const t of relevant){if(prev)value+=Math.max(0,bal)*rate*cfoDays(prev,t.date);bal+=t.category==='Привлечённые средства'?Number(t.amount):-Number(t.amount);prev=t.date}
 if(prev)value+=Math.max(0,bal)*rate*cfoDays(prev,limit);
 return roundMoney(value)
}
function cfoInvestorBalance(x,date=today()){
 const rows=cfoInvestorRows(x.id),actual=rows.filter(t=>t.date<=date);
 const received=roundMoney(actual.filter(t=>t.category==='Привлечённые средства').reduce((a,t)=>a+Number(t.amount),0));
 const repaid=roundMoney(actual.filter(t=>t.category==='Возврат привлечённых средств').reduce((a,t)=>a+Number(t.amount),0));
 const paid=roundMoney(actual.filter(t=>t.category==='Проценты инвесторам').reduce((a,t)=>a+Number(t.amount),0));
 const accrued=cfoInterestAt(x,actual,date);
 return {rows,actual,received,repaid,paid,accrued,balance:roundMoney(received-repaid),interestDue:roundMoney(Math.max(0,accrued-paid))}
}
function cfoInvestorSchedule(x,now=today(),days=90){
 const end=addDays(now,days-1),m=cfoInvestorBalance(x,now),actual=m.actual;
 if(x.archived||!m.received)return [];
 const first=actual.find(t=>t.category==='Привлечённые средства')?.date;
 if(!first)return [];
 const dueDates=[];
 if(x.interest_schedule==='monthly'){const anchor=x.start_at>first?first:x.start_at;for(let n=1;n<=1200;n++){const d=cfoMonthDate(anchor,n);if(d>=x.due_at||d>end)break;if(d>first)dueDates.push(d)}}
 if(x.due_at<=end)dueDates.push(x.due_at);
 const result=[];let used=0;
 const future=m.rows.filter(t=>t.date>now),futureInterest=roundMoney(future.filter(t=>t.category==='Проценты инвесторам').reduce((a,t)=>a+Number(t.amount),0)),futurePrincipal=roundMoney(future.filter(t=>t.category==='Возврат привлечённых средств').reduce((a,t)=>a+Number(t.amount),0));
 const paid=m.paid+futureInterest;
 for(const due of dueDates){const cumulative=cfoInterestAt(x,actual,due),unpaid=roundMoney(Math.max(0,cumulative-paid-used));if(unpaid>0){used+=unpaid;result.push({kind:'investor',id:x.id,date:due,value:-unpaid,account:x.account_id,label:'Проценты: '+x.name,detail:'Проценты по договору',investorPayment:'interest',expected:true})}}
 if(x.due_at<=end&&m.balance>futurePrincipal)result.push({kind:'investor',id:x.id,date:x.due_at,value:-roundMoney(m.balance-futurePrincipal),account:x.account_id,label:'Возврат долга: '+x.name,detail:'Основной долг инвестору',investorPayment:'principal',expected:true});
 return result
}
function cfoInvestorEvents(now,days){if(!canManageInvestors())return [];return state.investors.flatMap(x=>cfoInvestorSchedule(x,now,days))}
function investorStatus(x,m){
 if(x.archived)return 'Архив';
 if(m.balance<0)return 'Погашено сверх полученного — проверьте';
 if(m.received===0)return 'Нет привязанного поступления';
 if(m.balance===0&&m.interestDue===0)return 'Погашен';
 if(x.due_at<today())return 'Просрочено';
 return 'Действует'
}
function renderInvestors(){
 const rows=state.investors||[],data=rows.map(x=>({x,m:cfoInvestorBalance(x)}));
 setMoney('investorReceived',data.reduce((n,{m})=>n+m.received,0));setMoney('investorOutstanding',data.reduce((n,{m})=>n+Math.max(0,m.balance),0));setMoney('investorAccrued',data.reduce((n,{m})=>n+m.interestDue,0));setMoney('investorPaid',data.reduce((n,{m})=>n+m.paid,0));
 $('investorRows').innerHTML=data.filter(({x})=>!x.archived||$('investorArchived').checked).map(({x,m})=>'<tr id="investor-row-'+esc(x.id)+'"><td><b>'+esc(x.name)+'</b><div class="statnote">'+esc(x.contract_ref||'Без номера')+' · '+fmtDate(x.start_at)+'</div><span class="finance-pill '+(x.due_at<today()&&m.balance>0?'alert':'neutral')+'">'+esc(investorStatus(x,m))+'</span></td><td>'+money(x.principal)+'</td><td>'+money(m.received)+'</td><td><b>'+money(m.balance)+'</b><div class="statnote">Проценты к оплате: '+money(m.interestDue)+'</div></td><td>'+strategyPct(Number(x.rate))+' '+(x.rate_basis==='monthly'?'в месяц':'годовых')+'<div class="statnote">'+(x.interest_schedule==='monthly'?'Ежемесячно':'В конце срока')+'</div></td><td>'+fmtDate(x.due_at)+'</td><td>'+money(m.paid)+'</td><td><div class="finance-row-actions">'+(canWrite()?'<button class="btn" onclick="editInvestor(\''+esc(x.id)+'\')">Договор</button><button class="btn" onclick="showInvestorOperations(\''+esc(x.id)+'\')">Операции</button><button class="btn" onclick="linkInvestorExisting(\''+esc(x.id)+'\')">Связать запись</button>'+(!x.archived?'<button class="btn" onclick="openInvestorPayment(\''+esc(x.id)+'\',\'received\')">＋ Поступление</button><button class="btn" onclick="openInvestorPayment(\''+esc(x.id)+'\',\'interest\')">Проценты</button><button class="btn payout" onclick="openInvestorPayment(\''+esc(x.id)+'\',\'principal\')">Возврат долга</button>':''):'')+'</div></td></tr>').join('')||'<tr><td colspan="8" class="empty">Создайте договор и свяжите уже внесённые поступления</td></tr>';
 const days=Number($('investorScheduleDays').value)||90,events=cfoInvestorEvents(today(),days).sort((a,b)=>a.date.localeCompare(b.date));
 $('investorScheduleRows').innerHTML=events.map(e=>'<tr><td>'+fmtDate(e.date)+(e.date<today()?'<div class="finance-pill alert">Просрочено</div>':'')+'</td><td>'+esc(state.investors.find(x=>x.id===e.id)?.name||'')+'</td><td>'+esc(e.detail)+'</td><td>'+money(-e.value)+'</td><td>'+cfoForecastAction(e)+'</td></tr>').join('')||'<tr><td colspan="5" class="empty">В выбранном периоде нет обязательств по привязанным договорам</td></tr>';
 const unlinked=canManageInvestors()?state.transactions.filter(t=>!t.investor_id&&cfoInvestorTx(t)&&t.date<=today()&&!cashDealRelated(t.id)):[];$('investorUnlinkedCount').textContent=unlinked.length+' записей · '+money(unlinked.reduce((n,t)=>n+Number(t.amount),0));
 $('investorUnlinkedRows').innerHTML=unlinked.map(t=>'<tr><td><b>'+esc(t.name)+'</b><div class="statnote">'+esc(t.category)+' · '+esc(accountName(t.account_id))+'</div></td><td>'+fmtDate(t.date)+'</td><td>'+money(t.amount)+'</td><td><button class="btn" onclick="linkOperationInvestor(\''+esc(t.id)+'\')">Связать с договором</button></td></tr>').join('')||'<tr><td colspan="4" class="empty">Нет непривязанных инвесторских операций</td></tr>';
}
function editInvestor(id=''){
 if(!canManageInvestors())return;const x=state.investors.find(i=>i.id===id),m=x?cfoInvestorBalance(x):null;
 openFinanceEditor(x?'Изменить договор инвестора':'Новый договор инвестора','Не создаёт поступления автоматически. Свяжите уже введённые операции или зарегистрируйте фактические движения.',[
 {key:'name',label:'ФИО инвестора',required:true,maxLength:240,value:x?.name},
 {key:'contract_ref',label:'Номер договора',maxLength:160,value:x?.contract_ref||''},
 {key:'principal',label:'Сумма по договору, ₽',type:'number',min:.01,max:1e12,step:.01,required:true,value:x?.principal},
 {key:'rate_basis',label:'Период ставки',type:'select',options:[['annual','Годовых'],['monthly','В месяц']],value:x?.rate_basis||'annual'},
 {key:'rate',label:'Простая ставка, %',type:'number',min:0,max:1000,step:.0001,required:true,value:x?.rate??''},
 {key:'start_at',label:'Дата начала договора',type:'date',value:x?.start_at||today(),required:true},
 {key:'due_at',label:'Срок погашения',type:'date',value:x?.due_at||addDays(today(),30),required:true},
 {key:'interest_schedule',label:'Когда платить проценты',type:'select',options:[['monthly','Ежемесячно'],['maturity','В конце срока']],value:x?.interest_schedule||'monthly'},
 {key:'account_id',label:'Планируемый счёт платежей',type:'select',options:accountOptions(true,x?.account_id),value:x?.account_id||''},
 {key:'note',label:'Примечание / особые условия',type:'textarea',maxLength:4000,value:x?.note||''},
 {key:'archived',label:'Архивировать (только погашенный или незаключённый договор)',type:'checkbox',value:x?.archived||false}
 ],v=>{
  if(!v.start_at||!v.due_at||v.due_at<v.start_at)throw Error('Срок возврата должен быть не раньше начала договора.');
  if(!Number.isFinite(Number(v.rate))||Number(v.rate)<0||Number(v.rate)>1000)throw Error('Проверьте процентную ставку.');
  if(v.archived&&m&&(m.balance!==0||m.interestDue>0))throw Error('Сначала погасите основной долг и проценты.');
  if(x&&m?.received&&v.start_at>m.actual.find(t=>t.category==='Привлечённые средства').date)throw Error('Дата начала не может быть позже первого поступления.');
  if(x&&m?.received&&(Number(v.rate)!==Number(x.rate)||v.rate_basis!==x.rate_basis||v.start_at!==x.start_at||v.due_at!==x.due_at||v.interest_schedule!==x.interest_schedule)&&!confirm('Изменение условий пересчитает график процентов по этому договору. Продолжить?'))return false;
  return savePlanningRow('finance_investors',id,{...v,name:checkedName(v.name),principal:checkedAmount(v.principal),rate:Number(v.rate),account_id:v.account_id||null},'Договор сохранён')
 })
}
function openInvestorPayment(id,kind,amount=null){
 if(!canManageInvestors())return;const x=state.investors.find(i=>i.id===id);if(!x||x.archived)return;const m=cfoInvestorBalance(x),income=kind==='received',principal=kind==='principal',cash=income||principal;
 openTx(income?'income':'expense',cash);$('txCategory').value=income?'Привлечённые средства':principal?'Возврат привлечённых средств':'Проценты инвесторам';$('txName').value=(income?'Привлечённые средства: ':principal?'Возврат долга: ':'Проценты инвестору: ')+x.name;$('txParty').value=x.name;$('txDirection').value='general';fillAccountSelect('txAccount',x.account_id||'');$('txInvestor').value=id;
 const suggestion=amount??(income?Math.max(0,Number(x.principal)-m.received):principal?Math.max(0,m.balance):m.interestDue);$('txAmount').value=suggestion>0?roundMoney(suggestion):'';syncTxAccounting()
}
function investorOptions(current=''){return [['','Без привязки'],...state.investors.filter(x=>!x.archived||x.id===current).map(x=>[x.id,x.name+(x.contract_ref?' · '+x.contract_ref:'')])]}
function cfoFillInvestorTx(record){fillOptions($('txInvestor'),investorOptions(record?.investor_id||''),record?.investor_id||'');cfoSyncInvestorTx()}
function cfoSyncInvestorTx(){const cat=$('txCategory').value;$('txInvestorField').classList.toggle('hidden',!CFO_INVESTOR_CATS.includes(cat)||!canManageInvestors())}
function cfoInvestorPayload(item){
 if(isManager()){item.investor_id=null;return item;}
 const id=CFO_INVESTOR_CATS.includes(item.category)?$('txInvestor').value||null:null;item.investor_id=id;
 if(id){
  const x=state.investors.find(a=>a.id===id);if(!x)throw Error('Выберите доступный договор.');
  if(item.date>today())throw Error('Фактическое движение по договору не может быть будущей датой.');
  if(item.date<x.start_at)throw Error('Фактическое поступление раньше даты договора.');
  if(!item.account_id)throw Error('Укажите денежный счёт для операции инвестора.');
  const others=cfoInvestorRows(id).filter(t=>t.id!==$('txId').value),received=others.filter(t=>t.category==='Привлечённые средства'&&t.date<=item.date).reduce((a,t)=>a+Number(t.amount),0),repaid=others.filter(t=>t.category==='Возврат привлечённых средств'&&t.date<=item.date).reduce((a,t)=>a+Number(t.amount),0);
  if(item.category==='Возврат привлечённых средств'&&Number(item.amount)>roundMoney(received-repaid))throw Error('Сумма возврата превышает непогашенный основной долг на выбранную дату.');
  if(item.category==='Привлечённые средства'&&Number(item.amount)+others.filter(t=>t.category==='Привлечённые средства').reduce((a,t)=>a+Number(t.amount),0)>Number(x.principal)&&!confirm('Поступления превысят сумму договора. Продолжить?'))throw Error('Поступление не сохранено.');
 }
 return item
}
function linkOperationInvestor(txId,preferred=''){
 if(!canManageInvestors())return;const t=state.transactions.find(x=>x.id===txId);if(!t||!cfoInvestorTx(t)||cashDealRelated(t.id))return;
 openFinanceEditor('Связать существующую операцию',t.name+' · '+money(t.amount)+'. Сумма и дата останутся прежними.',[{key:'investor',label:'Договор',type:'select',options:investorOptions(preferred||t.investor_id||''),required:true,value:preferred||t.investor_id||''}],v=>{
  const i=state.investors.find(a=>a.id===v.investor);if(!i)throw Error('Сначала создайте договор.');
  if(t.date>today()||t.category==='Привлечённые средства'&&t.date<i.start_at)throw Error('Проверьте дату договора и поступления.');
  return savePlanningRow('finance_transactions',t.id,{investor_id:i.id},'Операция привязана без изменения суммы')
 })
}
function linkInvestorExisting(id){
 if(!canManageInvestors())return;const x=state.investors.find(i=>i.id===id);if(!x)return;
 const unlinked=state.transactions.filter(t=>!t.investor_id&&cfoInvestorTx(t)&&!cashDealRelated(t.id)&&t.date<=today());
 if(!unlinked.length)return toast('Нет непривязанных операций');
 openFinanceEditor('Связать существующее движение',x.name+' · не создаёт новую запись.',[{key:'tx',label:'Операция',type:'select',options:[['','Выберите операцию'],...unlinked.map(txOption)],required:true}],v=>{
  const t=unlinked.find(a=>a.id===v.tx);if(!t)throw Error('Выберите операцию.');
  if(t.category==='Привлечённые средства'&&t.date<x.start_at)throw Error('Поступление раньше начала договора.');
  return savePlanningRow('finance_transactions',t.id,{investor_id:id},'Движение привязано к договору')
 })
}
function showInvestorOperations(id){
 const x=state.investors.find(a=>a.id===id);if(!x)return;const m=cfoInvestorBalance(x);
 const text=m.rows.map(t=>fmtDate(t.date)+' · '+t.category+' · '+money(t.amount)+' · '+accountName(t.account_id)).join('\n')||'Операции пока не привязаны.';
 openFinanceEditor('Движения по договору',x.name,[{key:'list',label:'Фактические операции',type:'textarea',value:text}],()=>true,'Закрыть');
}
function cfoInvestorBadge(t){if(!t.investor_id||!canWrite())return '';const x=state.investors.find(a=>a.id===t.investor_id);return x?'<div class="statnote">Договор: '+esc(x.name)+'</div>':''}
function cfoForecastAction(e){
 if(e.kind==='investor'&&canWrite())return '<button class="btn" onclick="openInvestorPayment(\''+esc(e.id)+'\',\''+e.investorPayment+'\','+roundMoney(-e.value)+')">Учесть платёж</button>';
 if(e.kind==='fixed'&&canManageOperations())return '<button class="btn" onclick="go(\'strategy\');strategyTab(\'fixed\')">Настроить</button>';
 return '';
}
/* Fixed plans: actual and manually planned amounts in the same month/category offset the recurring plan. */
function cfoFixedEvents(now,days){
 const c=strategyConfig(),end=addDays(now,days-1),out=[];
 const startMonth=now.slice(0,7)+'-01';
 for(let off=0;off<=Math.ceil(days/28);off++){const month=cfoMonthDate(startMonth,off,1),key=month.slice(0,7);if(month>end)break;
  const grouped=new Map();for(const f of c.fixed){if(f.amount===null||!Number(f.amount)||f.start_month&&key<f.start_month)continue;const group=grouped.get(f.category)||[];group.push(f);grouped.set(f.category,group)}
  for(const [category,items] of grouped){
   const actual=state.transactions.filter(t=>t.type==='expense'&&!t.cash_only&&t.category===category&&t.date.slice(0,7)===key&&(t.expense_kind==='fixed'||state.planned.some(p=>p.actual_transaction_id===t.id&&p.status==='paid')));
   const pending=state.planned.filter(p=>p.type==='expense'&&p.category===category&&p.due.slice(0,7)===key&&p.status==='pending');
   let credit=actual.reduce((n,t)=>n+Number(t.amount),0)+pending.reduce((n,p)=>n+Number(p.amount),0);
   for(const f of items.slice().sort((a,b)=>(a.due_day||32)-(b.due_day||32))){const amount=Math.max(0,roundMoney(Number(f.amount)-credit));credit=Math.max(0,roundMoney(credit-Number(f.amount)));if(!amount)continue;
    const date=f.due_day?cfoMonthDate(month,0,Number(f.due_day)):null;
    if(!date&&off>0)continue;
    if(date&&date>end)continue;
    out.push({kind:'fixed',id:f.id,date,account:null,label:f.name+' · '+key,value:-amount,detail:'Постоянный расход, остаток плана',expected:true});
   }
  }
 }
 return out
}
function cfoProjectedEvents(now,days){
 const s=strategyConfig().scenario,N=s.extraDeals;const out=[];
 if(N===null||N<=0||s.bonusShare===null||s.variable===null||s.bonusShare>0&&(s.principal===null||s.reward===null||s.cycle===null))return out;
 let all=0,bonus=0;
 for(let n=0;n<days;n++){
  const current=Math.floor((n+1)*N/30),count=current-all,bonusCurrent=Math.floor(current*s.bonusShare/100),issued=bonusCurrent-bonus;all=current;bonus=bonusCurrent;
  const date=addDays(now,n);
  if(count>0&&s.variable>0)out.push({kind:'scenario',id:'variable-'+n,date,account:null,label:'Прямые затраты новых сделок ('+count+')',value:-roundMoney(count*s.variable),detail:'Сценарий дополнительных сделок',expected:true});
  if(issued>0){if(s.principal>0)out.push({kind:'scenario',id:'issue-'+n,date,account:null,label:'Новые выдачи «Бонус» ('+issued+')',value:-roundMoney(issued*s.principal),detail:'Сценарий дополнительных сделок',expected:true});
   const total=issued*((s.principal||0)+(s.reward||0));if(total>0)out.push({kind:'scenario',id:'return-'+n,date:addDays(date,s.cycle),account:null,label:'Возврат новых «Бонусов» ('+issued+')',value:roundMoney(total),detail:'Сценарий: возврат капитала и вознаграждение, без комиссии застройщика',expected:true});
  }
 }
 return out
}
function cfoForecastOptions(){return {conservative:!!$('cfoRiskOverview').checked,scenario:!!$('cfoScenarioOverview').checked}}
function cfoForecastInteraction(origin){
 const from=origin==='calendar'?'Calendar':'Overview',to=origin==='calendar'?'Overview':'Calendar';
 for(const kind of ['Risk','Scenario'])$('cfo'+kind+to).checked=$('cfo'+kind+from).checked;
 renderCalendar(cashMovements());renderCfoOverview()
}
function cfoEventList(events,side){
 const selected=events.filter(e=>side==='in'?e.value>0:e.value<0).slice(0,6);
 return selected.map(e=>'<div class="cfo-list-row"><div><b>'+esc(e.label)+'</b><div class="statnote">'+(e.date?fmtDate(e.date):'Без даты')+' · '+esc(e.detail)+(e.date&&e.date<today()?' · Просрочено':'')+'</div></div><b class="'+(side==='in'?'positive':'')+'">'+money(Math.abs(e.value))+'</b></div>').join('')||'<div class="empty">Нет запланированных движений</div>'
}
function renderCfoOverview(){
 renderExpectedCompanyIncome();
 const now=today(),moves=cashMovements(),allCash=actualCash(moves),cashAccounts=state.accounts.filter(a=>a.kind==='cash'&&a.opening_date<=now),cash=cashAccounts.length?roundMoney(cashAccounts.reduce((n,a)=>n+accountBalance(a,moves),0)):null,c=strategyConfig(),f=strategyFixedInfo(c),tx=state.transactions.filter(t=>t.date<=now);
 setMoney('cfoCash',cash);$('cfoCashNote').textContent=allCash===null?'Начальный остаток не задан':'Все денежные счета: '+money(allCash);
 setMoney('cfoActive',activeFundingPrincipal());setMoney('cfoProfit',taxSummary(tx).before);$('cfoProfit').classList.toggle('finance-total-red',taxSummary(tx).before<0);
 $('cfoFixed').textContent=f.missing?money(f.total)+' + не задано':money(f.total);
 const month=Number(now.slice(5,7)),start=now.slice(0,4)+'-'+String(Math.floor((month-1)/3)*3+1).padStart(2,'0')+'-01',end=cfoMonthDate(start,3,1),q=taxSummary(tx.filter(t=>t.date>=start&&t.date<end)),target=c.scenario.target;
 $('cfoQuarterDate').textContent=fmtDate(start)+' — '+fmtDate(addDays(end,-1));setMoney('cfoQuarterTarget',target);setMoney('cfoQuarterNet',q.net);setMoney('cfoQuarterGap',q.net!==null&&target!==null?Math.max(0,target-q.net):null);
 const pct=q.net!==null&&target>0?Math.max(0,q.net/target*100):0;$('cfoQuarterProgress').querySelector('span').style.width=Math.min(100,pct)+'%';
 $('cfoQuarterNote').textContent=q.net===null?'Налоговая ставка не задана. Прибыль до налога квартала: '+money(q.before):'Выполнение цели '+strategyPct(pct)+' · управленческая оценка по внесённым операциям.';
 const opt=cfoForecastOptions(),models=[7,14,30].map(d=>({d,f:forecastModel(d,moves,now,opt)}));
 $('cfoForecastCards').innerHTML=models.map(({d,f})=>'<div class="cfo-forecast-card '+(f.firstGap?'is-risk':'')+'"><div class="statlabel">На '+d+' дней</div><div class="statvalue '+(f.balance!==null&&f.balance<0?'finance-total-red':'')+'">'+strategyFmt(f.balance)+'</div><div class="statnote">'+(f.start===null?'Нет начальных остатков':f.firstGap?'Дефицит '+money(-f.min)+' с '+fmtDate(f.firstGap):'Разрыв не прогнозируется')+'</div></div>').join('');
 const m=models[2].f,missing=m.unscheduled.length,unknown=state.bonuses.filter(x=>x.status!=='Возвращено'&&x.reward_unknown).length,unlinked=state.transactions.filter(t=>!t.investor_id&&cfoInvestorTx(t)&&t.date<=now).length;
 $('cfoForecastNote').textContent=(missing?'Без даты: '+missing+' обязательств/поступлений, не включены. ':'')+(unknown?'Неизвестное вознаграждение по '+unknown+' «Бонусам». ':'')+(canWrite()&&unlinked?'Инвесторские операции без договора: '+unlinked+'. ':'')+(!canWrite()?'Обязательства инвесторов доступны руководителю и бухгалтеру. ':'')+(opt.scenario?'Добавлены дополнительные незарегистрированные сделки; комиссии будущих гипотетических объектов не прогнозируются. ':'')+(opt.conservative?'Просроченные поступления исключены. ':'')+'Прогноз не гарантирует фактическое наличие денег.';
 const events=[...m.events,...m.unscheduled];$('cfoUpcomingIn').innerHTML=cfoEventList(events,'in');$('cfoUpcomingOut').innerHTML=cfoEventList(events,'out');
}
function cfoRenderSliders(s,growth,fixed){
 const deals=s.baseDeals===null||s.extraDeals===null?null:s.baseDeals+s.extraDeals;
 const set=(id,n,min,max,caption)=>{const el=$(id);el.min=String(min);el.max=String(max);el.value=String(n??min);$(caption).textContent=n===null?'Не задано':id==='cfoCycleRange'?n+' дн.':id==='cfoRateRange'?strategyPct(n):String(n);el.disabled=id==='cfoDealsRange'&&s.baseDeals===null};
 set('cfoDealsRange',deals,s.baseDeals??0,Math.max(60,(s.baseDeals||0)+30,deals||0),'cfoDealsLabel');set('cfoCycleRange',s.cycle,1,Math.max(60,s.cycle||0),'cfoCycleLabel');set('cfoRateRange',s.investorRate,0,Math.max(40,s.investorRate||0),'cfoRateLabel');
 const beforeTax=growth&&growth.interest!==null&&!fixed.missing?growth.pre-growth.interest:null;
 $('cfoQuickKPIs').innerHTML=[['Оборотный капитал на пике',growth?.capital??null],['Прибыль до налога / месяц',beforeTax],['Прибыль до налога / квартал',beforeTax===null?null:beforeTax*3],['Проценты инвесторам / год',growth?.interest==null?null:growth.interest*12]].map(([label,value])=>'<div class="card"><div class="statlabel">'+esc(label)+'</div><div class="statvalue">'+strategyFmt(value)+'</div></div>').join('');
 $('cfoQuickNote').textContent='Ставка годовых, капитал инвесторов '+strategyFmt(s.invested)+'. Расчёт прибыли включает введённые проценты, не включает налог. Оборотный капитал не включает денежный резерв.'+(fixed.missing?' Уточните постоянные расходы.':'')+(growth?.capital!=null&&s.invested!=null&&growth.capital>s.invested?' Дополнительный капитал оплачивается отдельно, если он будет привлечён.':'');
}
function cfoSlider(kind){
 if(kind==='deals'){const base=Number($('strategy-baseDeals').value);$('strategy-extraDeals').value=Math.max(0,Number($('cfoDealsRange').value)-base)}
 if(kind==='cycle')$('strategy-cycle').value=$('cfoCycleRange').value;
 if(kind==='rate')$('strategy-investorRate').value=$('cfoRateRange').value;
 renderStrategyForecast()
}
function cfoFundTarget(config,key,month){
 const manual=config.fundTargets?.[key];if(manual!==undefined&&manual!==null)return manual;
 if(key==='salary'||key==='ads'){const category=key==='salary'?'Зарплаты и персонал':'Маркетинг и реклама',rows=config.fixed.filter(x=>x.category===category);return rows.some(x=>x.amount===null)?null:roundMoney(rows.reduce((n,x)=>n+Number(x.amount||0),0))}
 if(key==='tax')return taxSummary(state.transactions.filter(t=>t.date.slice(0,7)===month&&t.date<=today())).estimate;
 return null
}
function editCfoFundTargets(){
 if(!canManageOperations())return;const c=strategyConfig();openFinanceEditor('Цели фондов на месяц','Для зарплаты и рекламы пустое поле означает план постоянных расходов, для налогов — расчётный налог за месяц. Для резерва и тестов пустое поле означает «цель не задана».',STRATEGY_FUNDS.map(([k,label])=>({key:k,label:label+', ₽ / месяц',type:'number',min:0,max:1e10,step:.01,value:c.fundTargets?.[k]??'',placeholder:'Авто / не задано'})),v=>saveStrategyPatch({fundTargets:Object.fromEntries(STRATEGY_FUNDS.map(([k])=>[k,strategyNum(v[k],0,1e10)]))}))
}

function expectedCompanyIncome(now=today()){
 let bonus=0,developer=0,other=0;
 for(const x of state.bonuses)if(x.status!=='Возвращено'&&!x.reward_unknown)bonus+=Math.max(0,Number(x.reward)||0);
 for(const x of state.deals)if(x.status!=='Возвращено')developer+=Math.max(0,Number(x.fee)||0);
 const models=state.bonuses.map(x=>propertyCommissionModel(x,now));
 const fromProperties=roundMoney(models.reduce((n,m)=>n+(m.unbooked||0),0));
 developer+=fromProperties;
 const add=(cat,amount)=>{if(cat==='Комиссия застройщика')developer+=amount;else if(cat==='Доход программы «Бонус»')bonus+=amount;else other+=amount};
 for(const p of state.planned)if(p.status==='pending'&&p.type==='income'&&!cashIncomeCats.includes(p.category))add(p.category,Number(p.amount)||0);
 for(const t of state.transactions)if(t.type==='income'&&!t.cash_only&&t.date>now)add(t.category,Number(t.amount)||0);
 const undated=models.filter(m=>m.unbooked>0&&!m.date),unknown=state.bonuses.filter(x=>x.status!=='Возвращено'&&x.reward_unknown).length;
 return {bonus:roundMoney(bonus),developer:roundMoney(developer),other:roundMoney(other),total:roundMoney(bonus+developer+other),fromProperties,undated:undated.length,undatedAmount:roundMoney(undated.reduce((n,m)=>n+m.unbooked,0)),unknown}
}
function renderExpectedCompanyIncome(){
 const m=expectedCompanyIncome();
 for(const [prefix,suffix] of [['expectedIncome',''],['incomeExpected','']]){
  for(const [label,key] of [['Total','total'],['Bonus','bonus'],['Developer','developer'],['Other','other']])setMoney(prefix+label,m[key]);
  $(prefix+'Note').textContent=(m.undated?'Комиссии объектов без даты: '+money(m.undatedAmount)+' ('+m.undated+'). Укажите срок в «Объектах», чтобы включить их в прогноз кассы. ':'')+(m.unknown?'Вознаграждение не уточнено по '+m.unknown+' сделкам «Бонуса». ':'')+'Все известные ожидаемые доходы, без ограничения периода и без возврата основного долга.';
 }
}
function openPropertyRecord(id){
 if(!state.bonuses.some(x=>x.id===id))return;
 go('properties');$('propertySearch').value='';$('propertyShowAll').checked=true;renderCfoProperties();
 const row=$('finance-row-property-'+id);if(row){row.scrollIntoView({behavior:'smooth',block:'center'});row.classList.add('linked-highlight');setTimeout(()=>row.classList.remove('linked-highlight'),2200)}
}

let propertySelected=new Set(),propertySelectionOwner=null,propertyVisibleIds=[];
function syncPropertySelection(){
 const owner=user?.id||null;if(owner!==propertySelectionOwner||!canWrite()){propertySelected.clear();propertySelectionOwner=owner}
 const valid=new Set(state.bonuses.map(x=>x.id));for(const id of propertySelected)if(!valid.has(id))propertySelected.delete(id);
 const v=propertyVisibleIds.filter(id=>propertySelected.has(id)).length,count=propertySelected.size,all=valid.size,hidden=count-v;
 $('propertySelectionCount').textContent='Выбрано: '+count+(hidden?' · вне списка: '+hidden:'');
 const box=$('propertySelectVisible');box.checked=propertyVisibleIds.length>0&&v===propertyVisibleIds.length;box.indeterminate=v>0&&v<propertyVisibleIds.length;box.disabled=!canWrite()||!propertyVisibleIds.length;
 $('propertyClearSelection').disabled=!canWrite()||!count;$('propertyBulkSelected').disabled=!canWrite()||!count;$('propertyBulkAll').disabled=!canWrite()||!all;
 $('propertyBulkAll').textContent='Применить ко всем ('+all+')';
}
function togglePropertySelected(id,checked){
 if(!canWrite())return;if(checked)propertySelected.add(id);else propertySelected.delete(id);
 const row=$('finance-row-property-'+id);if(row)row.classList.toggle('property-bulk-selected',checked);syncPropertySelection()
}
function selectVisibleProperties(checked){if(!canWrite())return;for(const id of propertyVisibleIds){if(checked)propertySelected.add(id);else propertySelected.delete(id)}renderCfoProperties()}
function clearPropertySelection(){propertySelected.clear();renderCfoProperties()}
function propertyBulkPatch(v,rows){
 const patch={};
 if(v.setDue){const date=v.due||null;if(date&&!propertyCommissionDue({commission_due:date}))throw Error('Укажите корректную дату выплаты.');patch.commission_due=date}
 if(v.setDeveloper){const name=String(v.developer||'').trim();if(name.length>200)throw Error('Название застройщика слишком длинное.');patch.developer=name}
 if(v.setAccount){const account=v.account||null;if(account&&!state.accounts.some(a=>a.id===account&&a.active))throw Error('Выберите действующий счёт.');patch.commission_account_id=account}
 if(v.setRate){
  const rate=strategyNum(v.rate,0,1e9);if(rate===null||roundMoney(rate)!==rate||!['sqm','object'].includes(v.mode))throw Error('Укажите ставку или фиксированную сумму комиссии (от 0 ₽).');
  if(v.mode==='sqm'){const missing=rows.filter(x=>{const a=bonusPropertyDetails(x).area;return typeof a!=='number'||!Number.isFinite(a)||a<=0||a>100000});if(missing.length)throw Error('Укажите площадь у объектов: '+missing.slice(0,3).map(x=>x.name).join(', ')+(missing.length>3?' и ещё '+(missing.length-3):'')+'.')}
  patch.mode=v.mode;patch.rate=rate;
 }
 if(!Object.keys(patch).length)throw Error('Отметьте хотя бы один параметр для изменения.');
 return patch
}
function propertyBulkPreview(rows,patch){
 const before=rows.map(x=>propertyCommissionModel(x)),after=rows.map(x=>propertyCommissionModel({...x,property_details:{...bonusPropertyDetails(x),...patch}}));
 const total=(items,key)=>roundMoney(items.reduce((n,x)=>n+(x[key]??0),0));
 return {expectedBefore:total(before,'expected'),expectedAfter:total(after,'expected'),outstandingBefore:total(before,'outstanding'),outstandingAfter:total(after,'outstanding'),unknownAfter:after.filter(x=>x.expected===null).length,booked:before.filter(x=>x.paid>0||x.bookedFuture>0).length}
}
function openPropertyBulkEdit(all=false){
 if(!canWrite()||busy)return;syncPropertySelection();
 const rows=state.bonuses.filter(x=>all||propertySelected.has(x.id));if(!rows.length)return toast('Выберите объекты.');
 if(rows.length>1000)return toast('За один раз можно изменить не более 1000 объектов. Используйте выбор.');
 const items=rows.map(x=>({id:x.id,updated_at:x.updated_at})),scope=all?'Все '+rows.length+' объектов, в том числе скрытые фильтром.':'Выбрано '+rows.length+' объектов'+(rows.some(x=>!propertyVisibleIds.includes(x.id))?', включая скрытые фильтром.':'.');
 const fields=[
  {key:'setDue',label:'Изменить ожидаемую дату выплаты',type:'checkbox',value:false},{key:'due',label:'Общая дата выплаты',type:'date',note:'Пустая дата снимет ранее установленный срок.'},
  {key:'setRate',label:'Изменить условия комиссии',type:'checkbox',value:false},{key:'mode',label:'Способ расчёта комиссии',type:'select',options:[['sqm','Ставка за м²'],['object','Фиксированная сумма за объект']],value:'sqm'},{key:'rate',label:'Ставка / сумма, ₽',type:'number',min:0,max:1e9,step:.01,value:'',placeholder:'Например, 5000'},
  {key:'setAccount',label:'Изменить денежный счёт выплаты',type:'checkbox',value:false},{key:'account',label:'Денежный счёт',type:'select',options:accountOptions(true,''),value:''},
  {key:'setDeveloper',label:'Изменить застройщика',type:'checkbox',value:false},{key:'developer',label:'Застройщик',maxLength:200,placeholder:'Название компании'}
 ];
 openFinanceEditor('Массовое изменение объектов',scope+' Отметьте только параметры, которые необходимо изменить. Фактические поступления и прочие данные не затрагиваются.',fields,v=>{
  const patch=propertyBulkPatch(v,rows),p=propertyBulkPreview(rows,patch);
  const changes=[];if(v.setDue)changes.push('Дата: '+(patch.commission_due?fmtDate(patch.commission_due):'Без даты'));if(v.setRate)changes.push('Комиссия: '+money(patch.rate)+(patch.mode==='sqm'?' / м²':' / объект'));if(v.setAccount)changes.push('Счёт: '+(patch.commission_account_id?accountName(patch.commission_account_id):'Без счёта'));if(v.setDeveloper)changes.push('Застройщик: '+(patch.developer||'Не указан'));
  let msg='Применить изменения к '+rows.length+' объектам?\n\n'+changes.join('\n');
  if(v.setRate)msg+='\n\nОжидаемый остаток комиссии: '+money(p.outstandingBefore)+' → '+money(p.outstandingAfter)+(p.booked?'\nПо '+p.booked+' объектам уже имеются поступления; фактические операции сохранятся.':'');
  if(!confirm(msg))return false;
  return withAction(async()=>{const result=ensure(await api.rpc('finance_bulk_edit_properties',{p_items:items,p_patch:patch,p_confirm_booked:!!(v.setRate&&p.booked)}));if(!Array.isArray(result)||result.length!==rows.length){await loadState();toast('Изменения переданы. Проверьте обновлённые данные.');return}for(const row of result)mergeServerRow('finance_bonuses',row);propertySelected.clear();redrawConfirmed();toast('Изменено объектов: '+result.length)});
 },'Применить');
 const controls=Object.fromEntries(fields.map(f=>[f.key,$('financeEdit-'+f.key)]));
 if(!controls.setDue)return;
 const preview=document.createElement('div');preview.className='property-bulk-preview';preview.setAttribute('aria-live','polite');$('financeEditorFields').append(preview);
 const refresh=()=>{
  controls.due.disabled=!controls.setDue.checked;controls.mode.disabled=controls.rate.disabled=!controls.setRate.checked;controls.account.disabled=!controls.setAccount.checked;controls.developer.disabled=!controls.setDeveloper.checked;
  controls.rate.required=controls.setRate.checked;const v=Object.fromEntries(fields.map(f=>[f.key,f.type==='checkbox'?controls[f.key].checked:controls[f.key].value]));
  try{const patch=propertyBulkPatch(v,rows),p=propertyBulkPreview(rows,patch);preview.classList.remove('invalid');preview.textContent='Объектов: '+rows.length+'\nОжидаемая комиссия: '+money(p.expectedBefore)+' → '+money(p.expectedAfter)+'\nК получению: '+money(p.outstandingBefore)+' → '+money(p.outstandingAfter)+(p.unknownAfter?'\nКомиссия не рассчитана: '+p.unknownAfter:'')+(v.setRate&&p.booked?'\nВнимание: по '+p.booked+' объектам уже внесены поступления.':'')}
  catch(e){preview.classList.add('invalid');preview.textContent=e.message}
 };
 for(const control of Object.values(controls)){control.addEventListener('input',refresh);control.addEventListener('change',refresh)}refresh()
}
function renderCfoProperties(){
 const rows=state.bonuses.map(x=>{const m=propertyCommissionModel(x);return {...m,known:!!(m.p.title||m.p.address||m.p.developer||m.p.area||m.expected!==null||m.paid||m.bookedFuture)}}),known=rows.filter(r=>r.known);
 $('propertyCount').textContent=known.length+' / '+rows.length;
 setMoney('propertyExpected',known.reduce((n,r)=>n+(r.expected||0),0));setMoney('propertyPaid',known.reduce((n,r)=>n+r.paid,0));setMoney('propertyOutstanding',known.reduce((n,r)=>n+(r.outstanding||0),0));
 const query=$('propertySearch').value.trim().toLowerCase(),shown=rows.filter(r=>($('propertyShowAll').checked||r.known)&&[r.x.name,r.p.title,r.p.developer,r.p.address].join(' ').toLowerCase().includes(query));
 propertyVisibleIds=shown.map(r=>r.x.id);syncPropertySelection();
 $('propertyRows').innerHTML=shown.map(({x,p,expected,paid,outstanding,bookedFuture,date,account,unbooked})=>'<tr id="finance-row-property-'+esc(x.id)+'"'+(propertySelected.has(x.id)?' class="property-bulk-selected"':'')+'><td>'+(canWrite()?'<label class="property-row-check"><input type="checkbox" aria-label="Выбрать объект '+esc(x.name)+'" '+(propertySelected.has(x.id)?'checked':'')+' onchange="togglePropertySelected(\''+esc(x.id)+'\',this.checked)"><b>'+esc(x.name)+'</b></label>':'<b>'+esc(x.name)+'</b>')+'<div class="statnote">'+esc(p.title||p.address||'Характеристики не заданы')+'</div></td><td>'+esc(p.developer||'—')+'</td><td>'+esc([p.type,p.area?p.area+' м²':'',p.rooms?p.rooms+' комн.':'',p.floor?'этаж '+p.floor:''].filter(Boolean).join(' · ')||'—')+'</td><td>'+strategyFmt(p.price??null)+'</td><td>'+strategyFmt(expected)+'</td><td>'+money(paid)+'<div class="statnote">Осталось: '+strategyFmt(outstanding)+'</div>'+(bookedFuture>0?'<div class="statnote">Записано будущей датой: '+money(bookedFuture)+'</div>':'')+'</td><td>'+(date?fmtDate(date):'<span class="statnote">Не задана</span>')+(date&&date<today()&&unbooked>0?'<div class="finance-pill alert">Просрочено</div>':'')+(account?'<div class="statnote">'+esc(accountName(account))+'</div>':'')+(canWrite()?'<div><button class="finance-link" onclick="editPropertySchedule(\''+esc(x.id)+'\')">'+(date?'Изменить срок':'Указать срок')+'</button></div>':'')+'</td><td>'+bonusPropertyActions(x)+'</td></tr>').join('')||'<tr><td colspan="8" class="empty">Объекты не найдены. Включите сделки без характеристик, чтобы заполнить данные.</td></tr>';
}
