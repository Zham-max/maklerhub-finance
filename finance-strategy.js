/* Finance strategy: planning only, no ledger mutations except explicit operations. */
const STRATEGY_FUNDS=[['salary','Зарплата'],['ads','Реклама'],['reserve','Непредвиденные расходы'],['tests','Тесты гипотез'],['tax','Налоги']];
const STRATEGY_DEFAULT_FIXED=[{id:'salary-plan',name:'Зарплата',category:'Зарплаты и персонал',amount:null},{id:'office-plan',name:'Аренда офиса',category:'Офисные расходы',amount:null}];
const STRATEGY_SCENARIO_FIELDS=[
 ['baseDeals','Сделок сейчас / месяц',null,0,10000,1],['extraDeals','Дополнительные сделки / месяц',15,0,10000,1],['bonusShare','Доля сделок с «Бонусом», %',null,0,100,.01],
 ['principal','Средняя выдача на «Бонус», ₽',null,0,1000000000,.01],['reward','Среднее вознаграждение «Бонуса», ₽',null,0,1000000000,.01],['cycle','Оборот займа, дней',7,1,365,1],
 ['devShare','Доля сделок с комиссией застройщика, %',null,0,100,.01],['devMode','Способ комиссии','sqm'],['area','Средняя площадь, м²',null,0,100000,.01],['devRate','Комиссия, ₽ за м² / объект',5000,0,1000000000,.01],
 ['variable','Прямые переменные затраты / сделку, ₽',null,0,1000000000,.01],['otherCapital','Другое финансирование в обороте, ₽',0,0,10000000000,.01],
 ['peak','Коэффициент пиковых выдач',1.2,1,10,.01],['bufferMonths','Запас постоянных затрат, мес.',1,0,12,.1],['extraReserve','Дополнительный денежный резерв, ₽',0,0,10000000000,.01],
 ['invested','Капитал инвесторов, ₽',null,0,10000000000,.01],['investorRate','Ставка инвесторам, % годовых (простая)',null,0,1000,.01],['target','Цель чистой прибыли / квартал, ₽',15000000,0,10000000000,.01]
];
function strategyNum(v,min=0,max=1e12){if(v===null||v===undefined||v==='')return null;const n=Number(v);return Number.isFinite(n)&&n>=min&&n<=max?n:null}
function strategyDefaults(){return Object.fromEntries(STRATEGY_SCENARIO_FIELDS.map(f=>[f[0],f[2]]))}
function strategyConfig(){
 const raw=state.strategy_config&&typeof state.strategy_config==='object'&&!Array.isArray(state.strategy_config)?state.strategy_config:{};
 const fixed=Array.isArray(raw.fixed)?raw.fixed.filter(x=>x&&typeof x.id==='string'&&typeof x.name==='string'&&typeof x.category==='string').map(x=>({...x,amount:strategyNum(x.amount,0,1e10),due_day:Number.isInteger(strategyNum(x.due_day,1,31))?Number(x.due_day):null,start_month:/^\d{4}-\d{2}$/.test(x.start_month||'')?x.start_month:null})):STRATEGY_DEFAULT_FIXED.map(x=>({...x}));
 const scenario=strategyDefaults();
 for(const f of STRATEGY_SCENARIO_FIELDS){if(!Object.prototype.hasOwnProperty.call(raw.scenario||{},f[0]))continue;scenario[f[0]]=f[0]==='devMode'?(raw.scenario[f[0]]==='object'?'object':'sqm'):strategyNum(raw.scenario[f[0]],f[3],f[4])}
 const versions=(Array.isArray(raw.fundVersions)?raw.fundVersions:[]).filter(v=>v&&/^\d{4}-\d{2}-\d{2}$/.test(v.date)&&v.rates&&STRATEGY_FUNDS.every(([k])=>strategyNum(v.rates[k]??(k==='tax'?0:null),0,100)!==null)&&STRATEGY_FUNDS.reduce((s,[k])=>s+Number(v.rates[k]??0),0)<=100.000001).map(v=>({date:v.date,rates:Object.fromEntries(STRATEGY_FUNDS.map(([k])=>[k,Number(v.rates[k]??0)]))})).sort((a,b)=>a.date.localeCompare(b.date));
 return {fixed,scenario,fundVersions:versions,fundTargets:Object.fromEntries(STRATEGY_FUNDS.map(([k])=>[k,strategyNum(raw.fundTargets?.[k],0,1e10)]))}
}
function strategyTab(key){if(isManager()&&key==='growth')key='fixed';for(const id of ['growth','fixed','funds']){$('strategy-'+id).classList.toggle('hidden',id!==key);const b=document.querySelector('[data-strategy-tab="'+id+'"]');b.classList.toggle('primary',key===id);b.setAttribute('aria-pressed',String(key===id))}if($('page-strategy').classList.contains('active'))document.querySelectorAll('.navbtn[data-page="strategy"]').forEach(b=>{const active=(b.dataset.strategyLink||'growth')===key;b.classList.toggle('active',active);if(active)$('crumb').textContent=b.textContent.trim()})}
async function saveStrategyPatch(patch){
 if(!canManageOperations()||(isManager()&&Object.keys(patch).some(k=>!['fixed','fundVersions','fundTargets'].includes(k))))return false;
 return withAction(async()=>{
  if(isManager()){mergeSettings(await managerSettings(patch));redrawConfirmed();toast('Финансовый план сохранён');return;}
  const latest=ensure(await api.from('finance_settings').select('strategy_config,updated_at').eq('id',1).single());
  const next={...(latest.strategy_config||{}),...patch};
  const saved=ensure(await api.from('finance_settings').update({strategy_config:next}).eq('id',1).eq('updated_at',latest.updated_at).select(SETTINGS_FIELDS).maybeSingle());
  if(!saved)throw Error('Настройки изменены другим сотрудником. Обновите страницу.');
  mergeSettings(saved);redrawConfirmed();toast('Финансовый план сохранён');
 })
}
function strategyFixedInfo(config=strategyConfig()){return {total:roundMoney(config.fixed.reduce((s,x)=>s+Number(x.amount||0),0)),missing:config.fixed.filter(x=>x.amount===null).length}}
function strategyMetric(label,value,cls=''){return '<div class="strategy-metric"><span>'+esc(label)+'</span><strong class="'+cls+'">'+esc(value)+'</strong></div>'}
function strategyFmt(n){return n===null||!Number.isFinite(n)?'—':money(roundMoney(n))}
function strategyPct(n){return n===null||!Number.isFinite(n)?'—':n.toLocaleString('ru-RU',{maximumFractionDigits:2})+' %'}
function strategyMonth(id){const el=$(id);if(!el.value)el.value=today().slice(0,7);return el.value}
function renderStrategyFixed(){
 const c=strategyConfig(),month=strategyMonth('strategyFixedMonth'),groups=new Map();
 $('strategyFixedRows').innerHTML=c.fixed.map((x,i)=>'<tr><td><b>'+esc(x.name)+'</b></td><td>'+esc(x.category)+'</td><td>'+(x.amount===null?'Не задано':money(x.amount))+'</td><td>'+(x.due_day==null?'Не задан':String(x.due_day))+'</td><td>'+strategyFmt(x.amount===null?null:x.amount*12)+'</td><td><div class="finance-row-actions">'+(canManageOperations()?'<button class="btn" onclick="editStrategyFixed('+i+')">Изменить</button><button class="btn" onclick="deleteStrategyFixed('+i+')">Удалить</button>':'')+'</div></td></tr>').join('')||'<tr><td colspan="6" class="empty">Нет статей</td></tr>';
 for(const x of c.fixed){let v=groups.get(x.category)||{plan:0,actual:0,missing:false};v.plan+=x.amount||0;v.missing||=x.amount===null;groups.set(x.category,v)}
 for(const t of state.transactions.filter(x=>x.type==='expense'&&!x.cash_only&&x.expense_kind==='fixed'&&x.date.slice(0,7)===month)){let v=groups.get(t.category)||{plan:0,actual:0,missing:false};v.actual+=Number(t.amount);groups.set(t.category,v)}
 $('strategyFixedActual').innerHTML=[...groups].map(([k,v])=>'<tr><td>'+esc(k)+'</td><td>'+(v.missing?'Не полностью задан':money(v.plan))+'</td><td>'+money(v.actual)+'</td><td class="'+(v.actual>v.plan?'finance-total-red':'')+'">'+(v.missing?'—':signedMoney(v.actual-v.plan))+'</td></tr>').join('')||'<tr><td colspan="4" class="empty">Нет статей</td></tr>';
}
function editStrategyFixed(index=-1){
 if(!canManageOperations())return;const c=strategyConfig(),x=c.fixed[index];
 openFinanceEditor(x?'Изменить постоянный расход':'Новый постоянный расход','Сумма в месяц; фактические платежи остаются в разделе «Расходы».',[
 {key:'name',label:'Статья расходов',value:x?.name||'',required:true,maxLength:120},
 {key:'category',label:'Категория фактических операций',type:'select',options:expenseCats.filter(k=>k!==TAX_PAYMENT_CATEGORY&&k!=='Проценты инвесторам').map(k=>[k,k]),value:x?.category||'Офисные расходы'},
 {key:'amount',label:'В месяц, ₽',type:'number',min:0,max:1e10,step:.01,value:x?.amount??'',required:true},
 {key:'due_day',label:'День оплаты каждого месяца (1–31)',type:'number',min:1,max:31,step:1,value:x?.due_day??'',note:'Без дня оплаты не входит в рассчитанный прогноз кассы.'},
 {key:'start_month',label:'Начало регулярных платежей',type:'month',value:x?.start_month||today().slice(0,7)}
 ],v=>{const item={id:x?.id||crypto.randomUUID(),name:checkedName(v.name,120),category:v.category,amount:checkedAmount(v.amount,true),due_day:strategyNum(v.due_day,1,31),start_month:v.start_month||null};if(index>=0)c.fixed[index]=item;else c.fixed.push(item);return saveStrategyPatch({fixed:c.fixed})})
}
function deleteStrategyFixed(index){if(!canManageOperations()||!confirm('Удалить плановую статью? Фактические операции не изменятся.'))return;const c=strategyConfig();c.fixed.splice(index,1);saveStrategyPatch({fixed:c.fixed})}
function strategyFundRule(versions,date){return versions.filter(x=>x.date<=date).at(-1)||null}
function strategyEarned(t){return t.type==='income'&&!t.cash_only&&['Комиссия застройщика','Доход программы «Бонус»','Невозвратная бронь','Прочие доходы'].includes(t.category)}
function strategyExpenseFund(t){
 if(t.type!=='expense'||t.cash_only)return null;
 if(t.fund_key)return t.fund_key==='none'?null:t.fund_key;
 if(t.category===TAX_PAYMENT_CATEGORY)return 'tax';
 if(t.category==='Зарплаты и персонал')return 'salary';
 if(t.category==='Маркетинг и реклама')return 'ads';
 if(t.category==='Тесты и гипотезы')return 'tests';
 if(t.expense_kind==='unexpected'&&![TAX_PAYMENT_CATEGORY,'Возврат брони / задатка','Проценты инвесторам'].includes(t.category))return 'reserve';
 return null
}
function strategyFundModel(config,month){
 const keys=STRATEGY_FUNDS.map(x=>x[0]),data=Object.fromEntries(keys.map(k=>[k,{allocated:0,used:0,monthAllocated:0,monthUsed:0}]));
 const start=config.fundVersions[0]?.date,rows=[];
 for(const t of state.transactions){if(t.date>today()||!start||t.date<start)continue;const rule=strategyFundRule(config.fundVersions,t.date);if(!rule)continue;
  const current=t.date.slice(0,7)===month;
  if(strategyEarned(t)){const amount=Number(t.amount),alloc={};let rest=amount;
   for(const k of keys){const a=Math.min(Math.max(0,rest),Math.floor((amount*rule.rates[k]+1e-7))/100);alloc[k]=a;rest=roundMoney(rest-a);data[k].allocated=roundMoney(data[k].allocated+a);if(current)data[k].monthAllocated=roundMoney(data[k].monthAllocated+a)}
   if(current)rows.push({t,alloc,rest});
  }else{const k=strategyExpenseFund(t);if(data[k]){data[k].used=roundMoney(data[k].used+Number(t.amount));if(current)data[k].monthUsed=roundMoney(data[k].monthUsed+Number(t.amount))}}
 }
 for(const k of keys)data[k].balance=roundMoney(data[k].allocated-data[k].used);
 return {data,rows:rows.sort((a,b)=>b.t.date.localeCompare(a.t.date)),reserved:roundMoney(keys.reduce((s,k)=>s+Math.max(0,data[k].balance),0))}
}
function renderStrategyFunds(){
 const c=strategyConfig(),month=strategyMonth('strategyFundMonth'),rule=strategyFundRule(c.fundVersions,today()),m=strategyFundModel(c,month);
 $('strategyFundPolicy').innerHTML=rule?'<div class="strategy-fund-rates">'+STRATEGY_FUNDS.map(([k,label])=>'<div class="strategy-fund-rate"><span class="statnote">'+esc(label)+'</span><b>'+strategyPct(rule.rates[k])+'</b></div>').join('')+'</div><p class="statnote">С '+esc(fmtDate(rule.date))+' · Всего '+strategyPct(STRATEGY_FUNDS.reduce((s,[k])=>s+rule.rates[k],0))+' · Нераспределённая доля '+strategyPct(100-STRATEGY_FUNDS.reduce((s,[k])=>s+rule.rates[k],0))+'</p>':'<div class="inline-warning">Укажите проценты и дату начала распределения.</div>';
 $('strategyFundCards').innerHTML=STRATEGY_FUNDS.map(([k,label])=>{const d=m.data[k],target=cfoFundTarget(c,k,month),gap=target===null?null:Math.max(0,roundMoney(target-d.monthAllocated)),pct=target>0?Math.min(100,Math.max(0,(target-gap)/target*100)):0;return '<div class="card"><div class="statlabel">'+esc(label)+'</div><div class="statvalue '+(d.balance<0?'finance-total-red':'')+'">'+money(d.balance)+'</div><div class="statnote">Остаток фонда · цель '+strategyFmt(target)+'</div><div class="cfo-progress"><span style="width:'+pct+'%"></span></div><div class="statnote">Ещё отложить: '+strategyFmt(gap)+'</div></div>'}).join('');
 $('strategyFundPeriodNote').textContent=c.fundVersions.length?'Учёт с '+fmtDate(c.fundVersions[0].date)+'. Зарезервировано всего: '+money(m.reserved):'Распределение ещё не настроено.';
 $('strategyFundRows').innerHTML=STRATEGY_FUNDS.map(([k,label])=>{const d=m.data[k],target=cfoFundTarget(c,k,month),gap=target===null?null:Math.max(0,roundMoney(target-d.monthAllocated));return '<tr><td>'+esc(label)+'</td><td>'+strategyFmt(target)+'</td><td>'+money(d.monthAllocated)+'</td><td>'+money(d.monthUsed)+'</td><td>'+strategyFmt(gap)+'</td><td class="'+(d.balance<0?'finance-total-red':'')+'">'+money(d.balance)+'</td></tr>'}).join('');
 $('strategyFundSourceCount').textContent=m.rows.length+' поступлений';
 $('strategyFundSources').innerHTML=m.rows.map(({t,alloc,rest})=>'<tr><td>'+financialEventLink({kind:'transaction',id:t.id,label:t.name})+'<div class="statnote">'+fmtDate(t.date)+'</div></td><td>'+money(t.amount)+'</td>'+STRATEGY_FUNDS.map(([k])=>'<td>'+money(alloc[k])+'</td>').join('')+'<td>'+money(rest)+'</td></tr>').join('')||'<tr><td colspan="8" class="empty">Нет начислений за выбранный месяц</td></tr>';
}
function editStrategyFunds(){
 if(!canManageOperations())return;const c=strategyConfig(),last=c.fundVersions.at(-1),rate=last?.rates||{};
 openFinanceEditor('Распределение заработанного дохода','Всего не более 100%. Изменение ставки на новую дату не пересчитывает более ранние поступления.',[
 {key:'date',label:'Начало действия',type:'date',value:today(),required:true,min:last?.date||'2020-01-01',max:today()},
 ...STRATEGY_FUNDS.map(([k,label])=>({key:k,label:label+', %',type:'number',min:0,max:100,step:.01,value:rate[k]??(k==='tax'?0:''),required:true}))
 ],v=>{
  if(!v.date||v.date>today()||last&&v.date<last.date)throw Error('Укажите дату не раньше предыдущего правила и не позже сегодня.');
  const rates=Object.fromEntries(STRATEGY_FUNDS.map(([k])=>[k,strategyNum(v[k],0,100)]));if(Object.values(rates).includes(null)||Object.values(rates).reduce((a,b)=>a+b,0)>100.000001)throw Error('Сумма долей не должна превышать 100%.');
  if(last?.date===v.date&&!confirm('Изменятся начисления с '+fmtDate(v.date)+'. Продолжить?'))return false;
  return saveStrategyPatch({fundVersions:[...c.fundVersions.filter(x=>x.date!==v.date),{date:v.date,rates}].sort((a,b)=>a.date.localeCompare(b.date))})
 })
}
function strategyReadScenario(){
 const s={};for(const f of STRATEGY_SCENARIO_FIELDS){const el=$('strategy-'+f[0]);s[f[0]]=f[0]==='devMode'?el.value:strategyNum(el.value,f[3],f[4])}return s
}
function strategyScenarioForm(config){
 const old=$('strategyScenarioFields'),s=config.scenario;
 old.innerHTML=STRATEGY_SCENARIO_FIELDS.map(([k,label,v,min,max,step])=>'<div class="field" '+(k==='area'?'id="strategyAreaField"':'')+'><label for="strategy-'+k+'">'+esc(label)+'</label>'+(k==='devMode'?'<select id="strategy-devMode"><option value="sqm">За квадратный метр</option><option value="object">За объект</option></select>':'<input id="strategy-'+k+'" type="number" inputmode="decimal" min="'+min+'" max="'+max+'" step="'+step+'" value="'+esc(s[k]??'')+'" placeholder="Укажите">')+'</div>').join('');
 $('strategy-devMode').value=s.devMode;
}
async function saveStrategyScenario(e){e.preventDefault();if(!isAdmin())return;const s=strategyReadScenario();return saveStrategyPatch({scenario:s})}
function strategyScenario(s,fixed,taxRate,taxBase,deals){
 const need=(k)=>s[k]!==null&&s[k]!==undefined;const ready=['bonusShare','devShare','variable','baseDeals','extraDeals'].every(need)&&(s.bonusShare===0||['principal','reward','cycle'].every(need))&&(s.devShare===0||(need('devRate')&&(s.devMode==='object'||need('area'))));
 if(!ready||deals===null)return null;
 const bonusDeals=deals*s.bonusShare/100,commissionDeals=deals*s.devShare/100;
 const bonus=bonusDeals*(s.reward||0),developer=commissionDeals*(s.devMode==='object'?1:s.area||0)*(s.devRate||0),income=bonus+developer;
 const variable=deals*s.variable,operating=fixed.total+variable,pre=income-operating;
 const tax=taxRate===null||fixed.missing?null:Math.max(0,taxBase==='profit'?pre:income)*taxRate/100;
 const beforeInvestor=tax===null?null:pre-tax;
 const interest=s.invested===null||s.invested>0&&s.investorRate===null?null:s.invested*(s.investorRate||0)/1200;
 const profit=beforeInvestor===null||interest===null?null:beforeInvestor-interest;
 const concurrency=s.bonusShare===0?0:s.peak===null?null:Math.ceil(bonusDeals*s.cycle/30*s.peak);
 const capital=concurrency===null||s.otherCapital===null?null:concurrency*(s.principal||0)+s.otherCapital;
 const unitRevenue=deals>0?income/deals:s.bonusShare/100*(s.reward||0)+s.devShare/100*(s.devMode==='object'?1:s.area||0)*(s.devRate||0);
 const unitMargin=unitRevenue-s.variable;
 // Solve for the smallest average-period volume meeting a given net result.
 const resultAt=n=>{const rev=n*unitRevenue,op=n*s.variable+fixed.total,pre=rev-op;return pre-Math.max(0,taxBase==='profit'?pre:rev)*taxRate/100-interest};
 const solve=goal=>{if(tax===null||interest===null||fixed.missing||unitMargin<=0||resultAt(1000000)<goal)return null;if(resultAt(0)>=goal)return 0;let lo=0,hi=1000000;while(lo<hi){const mid=Math.floor((lo+hi)/2);if(resultAt(mid)>=goal)hi=mid;else lo=mid+1}return lo};
 return {deals,bonusDeals,commissionDeals,bonus,developer,income,variable,operating,pre,tax,beforeInvestor,interest,profit,concurrency,capital,unitRevenue,unitMargin,zero:solve(0),goalDeals:s.target===null?null:solve(s.target/3),rateZero:beforeInvestor===null||!s.invested?null:Math.max(0,beforeInvestor)*1200/s.invested,rateGoal:beforeInvestor===null||!s.invested||s.target===null?null:Math.max(0,beforeInvestor-s.target/3)*1200/s.invested}
}
function renderStrategyForecast(){
 if(!$('strategy-baseDeals'))return;const c=strategyConfig(),s=strategyReadScenario(),f=strategyFixedInfo(c),base=strategyScenario(s,f,state.tax_rate,state.tax_base,s.baseDeals),growth=strategyScenario(s,f,state.tax_rate,state.tax_base,s.baseDeals===null||s.extraDeals===null?null:s.baseDeals+s.extraDeals);
 $('strategyAreaField').classList.toggle('hidden',s.devMode==='object');
 let warnings=[];if(f.missing)warnings.push('Уточните постоянные расходы');if(state.tax_rate===null)warnings.push('Укажите ставку налога в настройках');if(!growth)warnings.push('Заполните объём, доли, средние суммы и переменные затраты (0, если нет)');if(s.invested===null||s.invested>0&&s.investorRate===null)warnings.push('Укажите инвесторский капитал и ставку (0, если капитал не привлечён)');
 $('strategyScenarioNote').textContent=warnings.length?warnings.join(' · ')+'.':'Расчёт учитывает управленческий налог до инвесторских процентов; это консервативная модель.';
 const val=(x,k,n=1)=>x&&x[k]!==null&&x[k]!==undefined?(k==='deals'?String(x[k]*n):strategyFmt(x[k]*n)):'—';
 const kpis=[['Чистая прибыль / квартал',val(growth,'profit',3)],['Сделок до точки ноль / месяц',growth?.zero==null?'—':String(growth.zero)],['Сделок для цели / месяц',growth?.goalDeals==null?'—':String(growth.goalDeals)],['Капитал в обороте на пике',val(growth,'capital')]];
 $('strategyGrowthKPIs').innerHTML=kpis.map(([k,v])=>'<div class="card"><div class="statlabel">'+esc(k)+'</div><div class="statvalue">'+esc(v)+'</div></div>').join('');
 const compare=[['Сделки','deals'],['Доход «Бонус»','bonus'],['Комиссия застройщика','developer'],['Общий заработанный доход','income'],['Переменные затраты','variable'],['Постоянные затраты','fixed'],['Прибыль до налога и инвесторов','pre'],['Расчётный налог','tax'],['Проценты инвесторам','interest'],['Чистая прибыль','profit']];
 $('strategyCompareRows').innerHTML=compare.map(([label,k])=>'<tr><td>'+esc(label)+'</td>'+[[base,1],[growth,1],[growth,3],[growth,12]].map(([x,n])=>'<td>'+esc(k==='fixed'?(f.missing?'—':money(f.total*n)):f.missing&&['pre','profit'].includes(k)?'—':val(x,k,n))+'</td>').join('')+'</tr>').join('');
 const outstanding=activeFundingPrincipal(),moves=cashMovements(),cash=actualCash(moves),cashAccounts=state.accounts.filter(a=>a.kind==='cash'&&a.opening_date<=today()),cashOnly=cashAccounts.length?cashAccounts.reduce((n,a)=>n+accountBalance(a,moves),0):null,funds=strategyFundModel(c,today().slice(0,7)).reserved;
 const buffer=growth&&growth.interest!==null&&!f.missing&&s.bufferMonths!==null&&s.extraReserve!==null?Math.max(funds,(f.total+growth.interest)*s.bufferMonths+s.extraReserve):null;
 const required=growth?.capital!=null&&buffer!==null?Math.max(0,growth.capital-outstanding)+buffer:null;
 const gap=required===null||cash===null?null:Math.max(0,required-cash);
 $('strategyCapitalRows').innerHTML=[['Одновременные выдачи на пике',growth?.concurrency==null?'—':String(growth.concurrency)],['Оборотный капитал на пике',val(growth,'capital')],['Выручка в точке безубыточности',growth?.zero!=null?strategyFmt(growth.zero*growth.unitRevenue):'—'],['Уже в финансировании по журналу',money(outstanding)],['Положительные остатки фондов',money(funds)],['Резерв на расходы и проценты',strategyFmt(buffer)],['Нужно иметь доступными сейчас',strategyFmt(required)],['Фактические остатки на счетах',strategyFmt(cash)],['В том числе наличными',strategyFmt(cashOnly)],['Дефицит доступных средств',strategyFmt(gap)],['Дефицит при работе только наличными',strategyFmt(required===null||cashOnly===null?null:Math.max(0,required-cashOnly))]].map(([k,v])=>strategyMetric(k,v)).join('')+'<p class="statnote">Капитал = одновременные выдачи × средняя сумма + другое финансирование. Резерв — большее из остатков фондов и запаса платежей, чтобы не считать одни деньги дважды. Остаток не учитывает незаписанные обязательства и просрочки.</p>';
 $('strategyInvestorRows').innerHTML=[['Капитал инвесторов',strategyFmt(s.invested)],['Введённая ставка (годовых)',strategyPct(s.investorRate)],['Эквивалент простой месячной ставки',s.investorRate===null?'—':strategyPct(s.investorRate/12)],['В месяц (простые проценты)',val(growth,'interest')],['В квартал',val(growth,'interest',3)],['В год',val(growth,'interest',12)],['Предельная ставка до точки ноль',growth?.beforeInvestor<0?'Даже 0% не покрывает затраты':strategyPct(growth?.rateZero??null)],['Предельная ставка для цели',growth?.beforeInvestor!=null&&s.target!=null&&growth.beforeInvestor<s.target/3?'Цель недостижима даже при 0%':strategyPct(growth?.rateGoal??null)],['Запас прибыли сверх цели',growth?.profit!=null&&s.target!==null?strategyFmt(growth.profit-s.target/3):'—']].map(([k,v])=>strategyMetric(k,v)).join('')+'<p class="statnote">Модель предполагает постоянный долг и простые проценты без капитализации. Потолок ставки — расчёт по сценарию, не обещание доходности и не гарантия выплаты.</p>';
 const salary=c.fixed.filter(x=>x.category==='Зарплаты и персонал').reduce((a,x)=>a+(x.amount||0),0),ads=c.fixed.filter(x=>x.category==='Маркетинг и реклама').reduce((a,x)=>a+(x.amount||0),0),i=growth?.income||0,rule=strategyFundRule(c.fundVersions,today()),remain=growth?.profit!=null&&s.target!==null?Math.max(0,growth.profit-s.target/3):null;
 $('strategySuggestedFunds').innerHTML=[['Доля на зарплату (план / доход)',i>0&&!f.missing?strategyPct(salary/i*100):'—'],['Доля на рекламу (план / доход)',i>0&&!f.missing?strategyPct(ads/i*100):'—'],['Дополнительный резерв / тесты после цели',remain!==null&&i>0?strategyPct(remain/i*100):'—'],['Настроенное распределение',rule?strategyPct(STRATEGY_FUNDS.reduce((n,[k])=>n+rule.rates[k],0)):'Не настроено']].map(([k,v])=>strategyMetric(k,v)).join('');
 cfoRenderSliders(s,growth,f);
}
function strategyUseHistory(){
 const rows=state.bonuses.filter(x=>x.status==='Возвращено'&&!x.reward_unknown&&x.received_at&&x.received_at>=x.issue_date);
 if(!rows.length)return toast('Нет закрытых «Бонусов» с известным вознаграждением');
 const avg=fn=>roundMoney(rows.reduce((s,x)=>s+fn(x),0)/rows.length);
 $('strategy-principal').value=avg(x=>Number(x.amount));$('strategy-reward').value=avg(x=>Number(x.reward));$('strategy-cycle').value=Math.max(1,Math.min(365,Math.ceil(avg(x=>(new Date(x.received_at)-new Date(x.issue_date))/86400000))));
 renderStrategyForecast();toast('Подставлены средние по '+rows.length+' закрытым займам')
}
let strategyFormFingerprint='';
function renderStrategy(){
 const c=strategyConfig(),f=strategyFixedInfo(c);const fingerprint=JSON.stringify([user?.id,c.scenario]);
 if(strategyFormFingerprint!==fingerprint||!$('strategy-baseDeals')){strategyScenarioForm(c);strategyFormFingerprint=fingerprint}
 $('strategyTarget').textContent=strategyFmt(c.scenario.target);$('strategyFixedTotal').textContent=f.missing?money(f.total)+' + не задано':money(f.total);
 const now=today(),m=Number(now.slice(5,7)),start=now.slice(0,4)+'-'+String(Math.floor((m-1)/3)*3+1).padStart(2,'0')+'-01';
 const q=taxSummary(state.transactions.filter(x=>x.date>=start&&x.date<=now));$('strategyActual').textContent=strategyFmt(q.net);$('strategyQuarter').textContent='С '+fmtDate(start)+' · '+(q.net===null?'Ставка налога не задана':c.scenario.target>0?'Цель выполнена на '+strategyPct(q.net/c.scenario.target*100):'Оценка по учтённым операциям');
 const moves=cashMovements();$('strategyCash').textContent=strategyFmt(actualCash(moves));const cashAccounts=state.accounts.filter(a=>a.kind==='cash'&&a.opening_date<=now);$('strategyCashDetail').textContent=cashAccounts.length?'Наличными: '+money(cashAccounts.reduce((s,a)=>s+accountBalance(a,moves,now),0)):'По настроенным счетам';
 renderStrategyFixed();renderStrategyFunds();renderStrategyForecast();
}
/* Sold property and separately collected developer commission. */
const BONUS_PROPERTY_FIELDS=[
 {key:'title',label:'Объект / ЖК',maxlength:200},{key:'developer',label:'Застройщик',maxlength:200},{key:'address',label:'Адрес / корпус / квартира',maxlength:240},{key:'type',label:'Тип объекта',type:'select',options:[['','Не указан'],['Квартира','Квартира'],['Дом','Дом'],['Участок','Участок'],['Коммерческое','Коммерческое'],['Другое','Другое']]},{key:'area',label:'Площадь, м²',type:'number',min:0,max:100000,step:.01},{key:'rooms',label:'Комнаты',maxlength:50},{key:'floor',label:'Этаж',maxlength:50},{key:'price',label:'Цена объекта, ₽',type:'number',min:0,max:1e12,step:.01},{key:'sold_at',label:'Дата продажи',type:'date'},{key:'commission_due',label:'Ожидаемая дата выплаты комиссии',type:'date'},{key:'mode',label:'Комиссия застройщика',type:'select',options:[['unknown','Не согласована'],['sqm','За м²'],['object','За объект']]},{key:'rate',label:'Ставка / сумма комиссии, ₽',type:'number',min:0,max:1e9,step:.01}
];
function bonusPropertyDetails(x){return x?.property_details&&typeof x.property_details==='object'&&!Array.isArray(x.property_details)?x.property_details:{}}
function bonusPropertyExpected(p){if(!p||!['sqm','object'].includes(p.mode)||strategyNum(p.rate,0,1e9)===null)return null;if(p.mode==='sqm'&&(!p.area||strategyNum(p.area,0,100000)===null))return null;return roundMoney(Number(p.rate)*(p.mode==='sqm'?Number(p.area):1))}
function bonusPropertyClean(v){const out={};for(const f of BONUS_PROPERTY_FIELDS){let value=v[f.key];if(f.type==='number'){out[f.key]=strategyNum(value,f.min,f.max)}else if(f.type==='select'){out[f.key]=f.options.some(([key])=>key===value)?value:f.options[0][0]}else if(f.type==='date'){out[f.key]=/^\d{4}-\d{2}-\d{2}$/.test(value||'')?value:null}else{out[f.key]=String(value||'').trim().slice(0,f.maxlength)}}
 if(out.mode==='sqm'&&(!out.area||out.rate===null))throw Error('Для комиссии за м² укажите площадь и ставку.');if(out.mode==='object'&&out.rate===null)throw Error('Укажите фиксированную комиссию.');
 return out
}
function bonusPropertyForm(record,deal){
 const el=$('fundingProperty'),p=bonusPropertyDetails(record);el.classList.toggle('hidden',deal);el.open=!deal&&!!(p.title||p.developer);
 $('bonusPropertyFields').innerHTML=BONUS_PROPERTY_FIELDS.map(f=>'<div class="field"><label for="bonus-property-'+f.key+'">'+esc(f.label)+'</label>'+(f.type==='select'?'<select id="bonus-property-'+f.key+'">'+f.options.map(([key,label])=>'<option value="'+esc(key)+'">'+esc(label)+'</option>').join('')+'</select>':'<input id="bonus-property-'+f.key+'" type="'+(f.type||'text')+'" '+(f.type==='number'?'min="'+f.min+'" max="'+f.max+'" step="'+f.step+'" inputmode="decimal"':f.maxlength?'maxlength="'+f.maxlength+'"':'')+' value="'+esc(p[f.key]??'')+'">')+'</div>').join('');
 for(const f of BONUS_PROPERTY_FIELDS.filter(f=>f.type==='select'))$('bonus-property-'+f.key).value=p[f.key]??(f.key==='mode'?'unknown':'');
 if(!record&& !deal)$('bonus-property-rate').value=strategyConfig().scenario.devRate??5000;
 for(const f of BONUS_PROPERTY_FIELDS)$('bonus-property-'+f.key).disabled=deal;
 updateBonusPropertyPreview()
}
function readBonusProperty(){return Object.fromEntries(BONUS_PROPERTY_FIELDS.map(f=>[f.key,$('bonus-property-'+f.key).value]))}
function updateBonusPropertyPreview(){
 const p=readBonusProperty();const amount=bonusPropertyExpected(p);$('bonusPropertyEstimate').textContent=amount===null?'Комиссия застройщика ещё не рассчитана':'Ожидаемая комиссия застройщика: '+money(amount);
}
function bonusPropertyReceipts(id){return state.transactions.filter(t=>t.property_bonus_id===id&&t.type==='income'&&!t.cash_only&&t.category==='Комиссия застройщика')}
function bonusPropertyMarkup(x){
 const p=bonusPropertyDetails(x),expected=bonusPropertyExpected(p),receipts=bonusPropertyReceipts(x.id),paid=roundMoney(receipts.reduce((s,t)=>s+Number(t.amount),0));
 if(!p.title&&!p.developer&&!p.address&&expected===null&&!receipts.length)return '';
 return '<div class="strategy-property-info"><b>'+esc([p.title,p.developer].filter(Boolean).join(' · ')||'Объект')+'</b><div class="statnote">'+esc([p.type,p.address,p.area?String(p.area)+' м²':'',p.rooms?p.rooms+' комн.':'',p.floor?'этаж '+p.floor:'',p.price?money(p.price):'',p.sold_at?fmtDate(p.sold_at):''].filter(Boolean).join(' · '))+'</div><div class="statnote">Комиссия застройщика: '+strategyFmt(expected)+' · Получено: '+money(paid)+(expected!==null?' · Осталось: '+money(Math.max(0,expected-paid)):'')+'</div>'+receipts.map(t=>'<button type="button" class="finance-link" onclick="openLinkedRecord(\'transaction:'+esc(t.id)+'\')">'+esc(fmtDate(t.date)+' · '+money(t.amount))+'</button>').join(' ')+'</div>';
}
function bonusPropertyActions(x){
 return canWrite()?'<div class="finance-row-actions"><button class="btn" type="button" onclick="editBonusProperty(\''+esc(x.id)+'\')">Характеристики</button><button class="btn" type="button" onclick="openBonusDeveloperReceipt(\''+esc(x.id)+'\')">Подтвердить поступление</button></div>':''
}
function propertyCommissionAccount(p){return state.accounts.some(a=>a.id===p.commission_account_id)?p.commission_account_id:null}
function propertyCommissionDue(p){const d=p.commission_due;if(typeof d!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(d))return null;const time=Date.parse(d+'T00:00:00Z');return Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===d?d:null}
function propertyCommissionModel(x,now=today()){
 const p=bonusPropertyDetails(x),expected=bonusPropertyExpected(p),receipts=bonusPropertyReceipts(x.id);
 const paid=roundMoney(receipts.filter(t=>t.date<=now).reduce((n,t)=>n+Number(t.amount),0)),bookedFuture=roundMoney(receipts.filter(t=>t.date>now).reduce((n,t)=>n+Number(t.amount),0)),unbooked=expected===null?null:roundMoney(Math.max(0,expected-paid-bookedFuture));
 return {x,p,expected,paid,bookedFuture,unbooked,outstanding:unbooked===null?(bookedFuture>0?bookedFuture:null):roundMoney(unbooked+bookedFuture),date:propertyCommissionDue(p),account:propertyCommissionAccount(p)};
}
function propertyCommissionEvents(now=today()){
 return state.bonuses.map(x=>propertyCommissionModel(x,now)).filter(m=>m.unbooked>0).map(m=>({id:m.x.id,kind:'property',date:m.date,account:m.account,label:'Комиссия застройщика: '+(m.p.title?m.x.name+' · '+m.p.title:m.x.name),value:m.unbooked,detail:m.p.developer?m.p.developer+' · Остаток комиссии':'Остаток комиссии по объекту',expected:true}));
}
function editBonusProperty(id){
 if(!canWrite())return;const x=state.bonuses.find(b=>b.id===id);if(!x)return;const p=bonusPropertyDetails(x);
 const account=propertyCommissionAccount(p);
 openFinanceEditor('Характеристики объекта',x.name+' · Комиссия застройщика учитывается отдельно от возврата «Бонуса».',[...BONUS_PROPERTY_FIELDS.map(f=>({...f,maxLength:f.maxlength,value:p[f.key]??(f.key==='mode'?'unknown':f.key==='rate'?strategyConfig().scenario.devRate??5000:'')})),{key:'commission_account_id',label:'Ожидаемый счёт выплаты комиссии',type:'select',options:accountOptions(true,account),value:account||''}],v=>savePlanningRow('finance_bonuses',id,{property_details:{...p,...bonusPropertyClean(v),commission_account_id:v.commission_account_id||null}},'Характеристики объекта сохранены'))
}
function editPropertySchedule(id){
 if(!canWrite())return;const x=state.bonuses.find(b=>b.id===id);if(!x)return;const m=propertyCommissionModel(x);
 openFinanceEditor('Срок выплаты комиссии',x.name+' · К получению: '+strategyFmt(m.outstanding)+'. Без даты комиссия остаётся ожидаемым доходом, но не входит в прогноз по дням.',[
 {key:'commission_due',label:'Ожидаемая дата выплаты',type:'date',value:m.date||''},
 {key:'commission_account_id',label:'Денежный счёт',type:'select',options:accountOptions(true,m.account),value:m.account||''}
 ],v=>savePlanningRow('finance_bonuses',id,{property_details:{...m.p,commission_due:v.commission_due||null,commission_account_id:v.commission_account_id||null}},'Срок выплаты сохранён'))
}
function openBonusDeveloperReceipt(id){
 if(!canWrite())return;const x=state.bonuses.find(b=>b.id===id);if(!x)return;const m=propertyCommissionModel(x),p=m.p;
 if(m.expected!==null&&m.unbooked===0&&!confirm('По известным условиям комиссия полностью учтена. Внести дополнительное поступление?'))return;
 openTx('income');$('txCategory').value='Комиссия застройщика';$('txName').value='Комиссия застройщика: '+(p.title||x.name);$('txParty').value=p.developer||'';$('txDirection').value='bonus';$('txPropertyBonus').value=id;$('txAmount').value=m.unbooked>0?m.unbooked:'';if(m.account)fillAccountSelect('txAccount',m.account);syncTxAccounting()
}
function syncStrategyTx(){
 const income=$('txType').value==='income',cash=$('txCashOnly').checked,category=$('txCategory').value;
 $('txFundField').classList.toggle('hidden',income||cash);
 $('txPropertyField').classList.toggle('hidden',!income||cash||category!=='Комиссия застройщика');
}
function fillStrategyTx(record){
 $('txFund').value=record?.fund_key||'';
 fillOptions($('txPropertyBonus'),[['','Без привязки'],...state.bonuses.map(x=>[x.id,x.name+(bonusPropertyDetails(x).title?' · '+bonusPropertyDetails(x).title:'')])],record?.property_bonus_id||'');
 syncStrategyTx()
}
function txStrategyPayload(item){
 item.fund_key=item.type==='expense'&&!item.cash_only?$('txFund').value||null:null;
 item.property_bonus_id=item.type==='income'&&!item.cash_only&&item.category==='Комиссия застройщика'?$('txPropertyBonus').value||null:null;
 if(item.property_bonus_id){if(item.date>today())throw Error('Плановую дату укажите в объекте. Фактическое поступление не может быть будущей датой.');const x=state.bonuses.find(b=>b.id===item.property_bonus_id);if(!x)throw Error('Объект не найден.');const expected=bonusPropertyExpected(bonusPropertyDetails(x)),booked=bonusPropertyReceipts(x.id).filter(t=>t.id!==$('txId').value).reduce((n,t)=>n+Number(t.amount),0);if(expected!==null&&roundMoney(booked+Number(item.amount))>expected&&!confirm('Полученная комиссия превысит расчётную сумму по объекту. Сохранить фактический платёж?'))throw Error('Поступление не сохранено.');}
 return item
}
function txStrategyBadge(t){const k=strategyExpenseFund(t),f=STRATEGY_FUNDS.find(v=>v[0]===k),b=t.property_bonus_id?state.bonuses.find(x=>x.id===t.property_bonus_id):null;
 return (f?'<div class="statnote">Фонд: '+esc(f[1])+'</div>':'')+(b?'<button class="finance-link" onclick="openPropertyRecord(\''+esc(b.id)+'\')">Объект: '+esc(bonusPropertyDetails(b).title||b.name)+'</button>':'')
}

function renderBonusPropertySummary(rows){const known=rows.map(x=>({x,expected:bonusPropertyExpected(bonusPropertyDetails(x)),received:bonusPropertyReceipts(x.id).reduce((a,b)=>a+Number(b.amount),0)}));const expected=known.reduce((a,b)=>a+(b.expected||0),0),received=known.reduce((a,b)=>a+b.received,0),remaining=known.reduce((a,b)=>a+Math.max(0,(b.expected||0)-b.received),0);$('bonusPropStats').textContent=known.some(x=>x.expected!==null||x.received>0)?' · Комиссии застройщиков: план '+money(expected)+' · получено '+money(received)+' · к получению '+money(remaining):''}
