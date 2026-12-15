/* MAKLER HUB FINANCE — test integration. Only the public API key belongs here. */
'use strict';
const SUPABASE_URL = 'https://ylxxkkzyfaupfoqbecuw.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_SXzfRprZsUuybw_IwJXC8g_h0_QA7on';
const api = window.supabase?.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {persistSession: false, autoRefreshToken: true, detectSessionInUrl: false}
});
const $ = id => document.getElementById(id);
const incomeCats=['Комиссия застройщика','Доход программы «Бонус»','Прочие доходы'];
const expenseCats=['Маркетинг и реклама','Зарплаты и персонал','IT и технологии','Офисные расходы','Подрядчики','Продажи и развитие','Юридические услуги','Банковские расходы','Командировки','Прочие расходы'];
const emptyState=()=>({transactions:[],deals:[],bonuses:[],documents:[],capital:0,company_name:'МАКЛЕР ХАБ'});
let state=emptyState(), user=null, role=null, busy=false, dialogKind=null;
const money = n => (Number(n)||0).toLocaleString('ru-RU',{minimumFractionDigits:0,maximumFractionDigits:2})+' ₽';
const today = () => {const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')};
const addDays=(date,days)=>{const d=new Date(date+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10)};
const sum=a=>a.reduce((s,x)=>s+Number(x.amount||0),0);
const canWrite=()=>role==='admin'||role==='accountant';
const isAdmin=()=>role==='admin';
const csvSafe=v=>{const s=String(v??'');return /^[=+@\-\t\r\n]/.test(s)?"'"+s:s};
const ensure=r=>{if(r.error)throw r.error;return r.data};
const friendly=e=>{console.warn('Finance request:',e?.code||e?.name||'error');return e?.code==='42501'?'Нет разрешения на операцию.':e?.code==='23503'?'Запись связана с документом. Сначала уберите связь.':e?.code==='23514'||e?.code==='22003'?'Проверьте суммы, даты и обязательные поля.':e?.message==='NO_MEMBERSHIP'?'Учётной записи не назначена роль. Обратитесь к администратору.':'Не удалось выполнить запрос. Проверьте подключение и повторите. Обновите данные перед повторной записью.'};
const requireWrite=()=>{if(!canWrite())throw new Error('NO_MEMBERSHIP')};
const requireAdmin=()=>{if(!isAdmin())throw new Error('NO_MEMBERSHIP')};
async function withAction(fn){if(busy)return;busy=true;$('syncStatus').textContent='● Сохраняем / загружаем';try{await fn()}catch(e){toast(friendly(e));$('syncStatus').textContent='● Ошибка синхронизации';if(e?.message==='NO_MEMBERSHIP'&&user){await api.auth.signOut({scope:'local'}).catch(()=>{});user=null;role=null;state=emptyState();render();renderDocuments();$('auditRows').textContent='';showLogin('Учётная запись не имеет доступа.')}return false}finally{busy=false}if(user)$('syncStatus').textContent='● Общая база';return true}
async function all(table){
  const result=[];
  for(let offset=0;;offset+=500){
    const rows=ensure(await api.from(table).select('*').order('id',{ascending:true}).range(offset,offset+499));
    result.push(...rows);if(rows.length<500)return result;
  }
}
const newest=rows=>rows.sort((a,b)=>String(b.created_at||'').localeCompare(String(a.created_at||''))||String(a.id).localeCompare(String(b.id)));
async function loadState(){
  if(!user)throw new Error('NO_MEMBERSHIP');
  const uid=user.id;
  const member=ensure(await api.from('finance_members').select('role,active').eq('user_id',uid).maybeSingle());
  if(!member?.active||!['admin','accountant','employee'].includes(member.role))throw new Error('NO_MEMBERSHIP');
  const [tx,ds,bs,docs,settings]=await Promise.all([all('finance_transactions'),all('finance_deals'),all('finance_bonuses'),all('finance_documents'),api.from('finance_settings').select('capital,company_name').eq('id',1).single().then(ensure)]);
  if(user?.id!==uid)return;
  role=member.role;
  const num=(o,keys)=>{for(const k of keys)if(o[k]!=null)o[k]=Number(o[k]);return o};
  state={transactions:newest(tx.map(o=>num(o,['amount']))),deals:newest(ds.map(o=>num(o,['advance','fee','expected','property_price','fee_rate']))),bonuses:newest(bs.map(o=>num(o,['amount','rate','reward']))),documents:newest(docs),capital:Number(settings.capital),company_name:settings.company_name};
  $('companyName').value=state.company_name;
  $('companyBrand').textContent=state.company_name;
  $('roleLabel').textContent={admin:'Руководитель',accountant:'Бухгалтер',employee:'Сотрудник'}[role];
  $('syncStatus').textContent='● Общая база';
  render();renderDocuments();applyRole();
}
function applyRole(){
  document.querySelectorAll('[data-write]').forEach(el=>el.classList.toggle('hidden',!canWrite()));
  document.querySelectorAll('[data-admin]').forEach(el=>el.classList.toggle('hidden',!isAdmin()));
  $('capitalInput').disabled=!isAdmin();$('companyName').disabled=!isAdmin();
}
function showLogin(message=''){
  $('loginScreen').classList.remove('hidden');$('appShell').classList.add('hidden');$('loginError').textContent=message;
  $('loginPassword').value='';closeModal();closeFunding();
}
function showApp(){$('loginScreen').classList.add('hidden');$('appShell').classList.remove('hidden')}
$('loginForm').addEventListener('submit',async e=>{
  e.preventDefault();if(!api){$('loginError').textContent='Не удалось загрузить библиотеку подключения. Обновите страницу.';return}
  if($('loginButton').disabled)return;
  $('loginButton').disabled=true;$('loginError').textContent='Подключение…';
  try{
    const email=$('loginEmail').value.trim();
    if(!email.toLowerCase().endsWith('@maklerhub.example'))throw new Error('TEST_EMAIL_ONLY');
    const data=ensure(await api.auth.signInWithPassword({email,password:$('loginPassword').value}));
    user=data.user;await loadState();$('loginPassword').value='';showApp();toast('Вход выполнен');
  }catch(e){if(user)await api.auth.signOut({scope:'local'}).catch(()=>{});user=null;role=null;state=emptyState();showLogin(e.message==='TEST_EMAIL_ONLY'?'Для теста используйте только вымышленную учётную запись @maklerhub.example.':e.message==='NO_MEMBERSHIP'?friendly(e):'Не удалось войти. Проверьте тестовый логин, пароль, доступ и подключение.')}
  finally{$('loginButton').disabled=false}
});
async function logout(){
  if(busy){toast('Дождитесь окончания запроса');return;}
  try{if(api)await api.auth.signOut({scope:'local'})}finally{user=null;role=null;state=emptyState();$('loginEmail').value='';render();renderDocuments();$('auditRows').textContent='';showLogin('Вы вышли из системы.')}
}
if(api)api.auth.onAuthStateChange((event)=>{if(event==='SIGNED_OUT'&&user){user=null;role=null;state=emptyState();render();renderDocuments();$('auditRows').textContent='';showLogin('Сеанс завершён. Войдите повторно.')}});
async function refresh(){if(!user)return;await withAction(async()=>{await loadState();toast('Данные обновлены')})}
async function writeRow(table,id,payload){
  requireWrite();
  if(id)return ensure(await api.from(table).update(payload).eq('id',id).select('id').single());
  return ensure(await api.from(table).insert(payload).select('id').single());
}
async function removeRow(table,id){requireAdmin();return ensure(await api.from(table).delete().eq('id',id).select('id').single())}
function openTx(type='expense'){
  if(!canWrite())return; $('txForm').reset();$('txId').value='';$('txType').value=type;$('txDate').value=today();updateCats();$('modalTitle').textContent='Новая операция';$('modal').classList.add('open');
}
function closeModal(){$('modal').classList.remove('open')}
function updateCats(){const t=$('txType').value;$('txCategory').innerHTML=(t==='income'?incomeCats:expenseCats).map(x=>'<option>'+esc(x)+'</option>').join('');$('expenseKindField').classList.toggle('hidden',t!=='expense')}
$('txType').onchange=updateCats;
$('txForm').onsubmit=async e=>{
  e.preventDefault();const id=$('txId').value;
  const item={type:$('txType').value,date:$('txDate').value,name:$('txName').value.trim(),category:$('txCategory').value,amount:Number($('txAmount').value),party:$('txParty').value.trim(),note:$('txNote').value.trim(),expense_kind:$('txType').value==='expense'?$('txExpenseKind').value:null};
  await withAction(async()=>{await writeRow('finance_transactions',id,item);closeModal();await loadState();toast('Операция сохранена в базе')});
};
function editTx(id){
  const x=state.transactions.find(t=>t.id===id);if(!x||!canWrite())return;
  openTx(x.type);$('txId').value=x.id;$('txDate').value=x.date;$('txName').value=x.name;$('txAmount').value=x.amount;$('txParty').value=x.party||'';$('txNote').value=x.note||'';
  if(![...$('txCategory').options].some(o=>o.value===x.category))$('txCategory').add(new Option(x.category,x.category));
  $('txCategory').value=x.category;$('txExpenseKind').value=x.expense_kind||'variable';$('modalTitle').textContent='Редактировать операцию';
}
async function deleteTx(id){if(!isAdmin()||!confirm('Удалить операцию? Изменение будет записано в журнал.'))return;await withAction(async()=>{await removeRow('finance_transactions',id);await loadState();toast('Операция удалена')})}
function txRows(list){
  return list.length?list.map(x=>'<tr><td><b>'+esc(x.name)+'</b><div class="statnote">'+esc(x.party||'')+'</div></td><td>'+esc(x.category)+'</td><td>'+esc(x.date)+'</td><td class="'+(x.type==='income'?'positive':'')+'">'+(x.type==='income'?'+':'−')+money(x.amount)+'</td><td><div class="actions">'+(canWrite()?'<button class="iconbtn" title="Редактировать" onclick="editTx(\''+x.id+'\')">✎</button>':'')+(isAdmin()?'<button class="iconbtn" title="Удалить" onclick="deleteTx(\''+x.id+'\')">⌫</button>':'')+'</div></td></tr>').join(''):'<tr><td colspan="5" class="empty">Операций пока нет</td></tr>';
}
const statusOptions=s=>['Ожидается','Возвращено','Просрочено'].map(o=>'<option '+(s===o?'selected':'')+'>'+o+'</option>').join('');
function statusControl(kind,x){return canWrite()?'<select aria-label="Статус" onchange="changeStatus(\''+kind+'\',\''+x.id+'\',this.value)" ' + '' + '>'+statusOptions(x.status)+'</select>':esc(x.status)}
function openFunding(kind,id=''){
  if(!canWrite())return;
  dialogKind=kind;const deal=kind==='deal';const record=id?(deal?state.deals:state.bonuses).find(x=>x.id===id):null;
  $('fundingForm').reset();$('fundingId').value=id;
  $('fundingTitle').textContent=(id?'Редактировать ':'Новая ')+(deal?'сделка':'запись финансирования');
  $('fundingNameLabel').textContent=deal?'Объект / название сделки':'Тестовый клиент / код';
  $('fundingAmountLabel').textContent=deal?'Аванс риелтору, ₽':'Сумма финансирования, ₽';
  $('fundingRateLabel').textContent=deal?'Комиссия компании, ₽':'Вознаграждение, %';
  $('fundingAgentGroup').classList.toggle('hidden',!deal);
  $('fundingName').value=record?.name||'';$('fundingAgent').value=record?.agent||'';$('fundingDeveloper').value=record?.developer||'';
  $('fundingAmount').value=record?.[deal?'advance':'amount']??'';$('fundingAmount').min=deal?'0':'0.01';
  $('fundingRate').value=record?.[deal?'fee':'rate']??(deal?'':'12.5');$('fundingRate').max=deal?'99999999999999.99':'100';
  $('fundingIssued').value=record?.issue_date||today();$('fundingDue').value=record?.due||(deal?'':addDays(today(),7));$('fundingDue').required=!deal;
  $('fundingModal').classList.add('open');
}
function openDeal(){openFunding('deal')}
function openBonus(){openFunding('bonus')}
function closeFunding(){$('fundingModal').classList.remove('open');dialogKind=null}
$('fundingIssued').onchange=()=>{if(dialogKind==='bonus'&&$('fundingIssued').value)$('fundingDue').value=addDays($('fundingIssued').value,7)};
$('fundingForm').onsubmit=async e=>{
  e.preventDefault();if(!dialogKind)return;
  const deal=dialogKind==='deal',id=$('fundingId').value, name=$('fundingName').value.trim(), amount=Number($('fundingAmount').value),rate=Number($('fundingRate').value);
  const item={name,issue_date:$('fundingIssued').value,due:$('fundingDue').value||null};
  Object.assign(item,deal?{agent:$('fundingAgent').value.trim(),developer:$('fundingDeveloper').value.trim(),advance:amount,fee:rate}:{amount,rate});
  await withAction(async()=>{await writeRow(deal?'finance_deals':'finance_bonuses',id,item);closeFunding();await loadState();toast('Запись сохранена в базе')});
};
async function changeStatus(kind,id,status){
  if(!canWrite()||busy){render();return}
  await withAction(async()=>{await writeRow(kind==='deal'?'finance_deals':'finance_bonuses',id,{status,received_at:status==='Возвращено'?today():null});await loadState();toast('Статус обновлён')});
  render();
}
async function deleteFunding(kind,id){if(!isAdmin()||!confirm('Удалить запись?'))return;await withAction(async()=>{await removeRow(kind==='deal'?'finance_deals':'finance_bonuses',id);await loadState();toast('Запись удалена')})}
function fundActions(kind,x){return (canWrite()?'<button class="iconbtn" title="Редактировать" onclick="openFunding(\''+kind+'\',\''+x.id+'\')">✎</button>':'')+(isAdmin()?'<button class="iconbtn" title="Удалить" onclick="deleteFunding(\''+kind+'\',\''+x.id+'\')">⌫</button>':'')}
function renderDeals(){
  const a=state.deals,pending=a.filter(x=>x.status!=='Возвращено');
  $('dealCount').textContent=a.length;$('dealAdvance').textContent=money(sum(a.map(x=>({amount:x.advance}))));$('dealExpected').textContent=money(sum(pending.map(x=>({amount:x.expected}))));$('dealIncome').textContent=money(sum(pending.map(x=>({amount:x.fee}))));
  $('dealRows').innerHTML=a.map(x=>'<tr><td><b>'+esc(x.name)+'</b><div class="statnote">'+esc(x.developer||'')+'</div></td><td>'+esc(x.agent||'—')+'</td><td>'+money(x.advance)+'</td><td>'+money(x.expected)+'</td><td>'+statusControl('deal',x)+'</td><td>'+fundActions('deal',x)+'</td></tr>').join('')||'<tr><td colspan="6" class="empty">Сделок пока нет</td></tr>';
}
function renderBonus(){
  const a=state.bonuses,pending=a.filter(x=>x.status!=='Возвращено');
  $('bonusIssued').textContent=money(sum(a));$('bonusExpected').textContent=money(sum(pending.map(x=>({amount:x.amount+x.reward}))));$('bonusIncome').textContent=money(sum(pending.map(x=>({amount:x.reward}))));$('bonusCount').textContent=pending.length;
  $('bonusRows').innerHTML=a.map(x=>'<tr><td><b>'+esc(x.name)+'</b></td><td>'+money(x.amount)+'</td><td>'+x.rate+'% · '+money(x.reward)+'</td><td>'+money(x.amount+x.reward)+'</td><td>'+esc(x.due)+'</td><td>'+statusControl('bonus',x)+'</td><td>'+fundActions('bonus',x)+'</td></tr>').join('')||'<tr><td colspan="7" class="empty">Финансирований пока нет</td></tr>';
}
async function saveCapital(){if(!isAdmin())return;const capital=Number($('capitalInput').value);if(!Number.isFinite(capital)||capital<0)return toast('Введите корректный капитал');await withAction(async()=>{ensure(await api.from('finance_settings').update({capital}).eq('id',1).select('id').single());await loadState();toast('Капитал обновлён')})}
async function saveSettings(){if(!isAdmin())return;const company_name=$('companyName').value.trim();if(!company_name)return toast('Введите название');await withAction(async()=>{ensure(await api.from('finance_settings').update({company_name}).eq('id',1).select('id').single());await loadState();toast('Настройки сохранены')})}
function renderDocuments(){
  const items=state.documents;
  $('docLink').innerHTML='<option value="">Без привязки</option>'+[['transaction',state.transactions],['deal',state.deals],['bonus',state.bonuses]].flatMap(([k,arr])=>arr.map(x=>'<option value="'+k+':'+x.id+'">'+esc(({transaction:'Операция',deal:'Сделка',bonus:'Бонус'})[k]+': '+x.name)+'</option>')).join('');
  $('fileList').innerHTML=items.map(d=>'<div class="docrow"><span><b>'+esc(d.original_name)+'</b><span class="statnote"> · '+Math.round(d.size_bytes/1024)+' КБ</span></span><button class="btn" onclick="downloadDoc(\''+d.id+'\')">Скачать</button>'+(isAdmin()?'<button class="iconbtn" title="Удалить" onclick="deleteDoc(\''+d.id+'\')">⌫</button>':'')+'</div>').join('')||'<div class="empty">Документов пока нет</div>';
}
const allowedFiles={'application/pdf':'pdf','image/jpeg':'jpg','image/png':'png','image/webp':'webp'};
$('uploadDocs').onclick=async()=>{
  if(!canWrite())return;
  const files=[...$('fileInput').files];if(!files.length)return toast('Выберите тестовый файл');
  if(files.some(f=>!allowedFiles[f.type]||f.size<1||f.size>10485760||f.name.length>255))return toast('Поддерживаются PDF, JPG, PNG, WebP до 10 МБ');
  const [kind,linkedId]=$('docLink').value.split(':');const link=kind?{[kind+'_id']:linkedId}:{};
  await withAction(async()=>{
    const bucket=api.storage.from('finance-documents');
    for(const file of files){
      const id=crypto.randomUUID(),object_path=user.id+'/'+id+'.'+allowedFiles[file.type];
      ensure(await bucket.upload(object_path,file,{contentType:file.type,upsert:false}));
      try{await writeRow('finance_documents','',{id,object_path,original_name:file.name,mime_type:file.type,size_bytes:file.size,...link})}catch(e){if(isAdmin())await bucket.remove([object_path]);throw e}
    }
    $('fileInput').value='';await loadState();toast('Документы загружены');
  });
};
async function downloadDoc(id){const d=state.documents.find(x=>x.id===id);if(!d||!user)return;await withAction(async()=>{const blob=ensure(await api.storage.from('finance-documents').download(d.object_path));const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=d.original_name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);toast('Документ скачан')})}
async function deleteDoc(id){if(!isAdmin()||!confirm('Удалить документ?'))return;const d=state.documents.find(x=>x.id===id);if(!d)return;await withAction(async()=>{ensure(await api.storage.from('finance-documents').remove([d.object_path]));await removeRow('finance_documents',id);await loadState();toast('Документ удалён')})}
async function loadAudit(){
  if(!isAdmin())return;
  await withAction(async()=>{const rows=ensure(await api.from('finance_audit_log').select('table_name,operation,happened_at,row_key').order('id',{ascending:false}).limit(30));$('auditRows').innerHTML=rows.map(r=>'<div class="docrow"><span>'+esc(({finance_transactions:'Операции',finance_deals:'Сделки',finance_bonuses:'Бонус',finance_settings:'Настройки',finance_documents:'Документы',finance_members:'Сотрудники'})[r.table_name]||r.table_name)+' · '+esc(({INSERT:'Создание',UPDATE:'Изменение',DELETE:'Удаление'})[r.operation])+'</span><small>'+esc(new Date(r.happened_at).toLocaleString('ru-RU'))+'</small></div>').join('')||'Нет изменений';toast('Журнал обновлён')});
}
function toast(t){let e=document.getElementById('toast');e.textContent=t;e.classList.add('show');setTimeout(()=>e.classList.remove('show'),2400)}
function go(page){document.querySelectorAll('.section').forEach(x=>x.classList.remove('active'));document.getElementById('page-'+page).classList.add('active');document.querySelectorAll('.navbtn').forEach(x=>x.classList.toggle('active',x.dataset.page===page));document.getElementById('crumb').textContent=document.querySelector('[data-page="'+page+'"]').textContent.trim();document.getElementById('sidebar').classList.remove('open');render()}
function esc(s){return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function renderTx(type){let list=state.transactions.filter(x=>x.type===type);let q=(document.getElementById(type+'Search')?.value||'').toLowerCase();list=list.filter(x=>(x.name+' '+x.category+' '+(x.party||'')).toLowerCase().includes(q));document.getElementById(type+'Rows').innerHTML=txRows(list);if(type==='income')document.getElementById('incomeTotal').textContent=money(sum(list))}
function render(){let ins=state.transactions.filter(x=>x.type==='income'),outs=state.transactions.filter(x=>x.type==='expense'),a=sum(ins),b=sum(outs);document.getElementById('statIncome').textContent=money(a);document.getElementById('statExpense').textContent=money(b);document.getElementById('statProfit').textContent=money(a-b);document.getElementById('statCount').textContent=state.transactions.length;document.getElementById('recentRows').innerHTML=state.transactions.slice(0,6).map(x=>'<tr><td><b>'+esc(x.name)+'</b></td><td>'+esc(x.category)+'</td><td>'+esc(x.date)+'</td><td>'+(x.type==='income'?'+':'−')+money(x.amount)+'</td><td><span class="tag">'+(x.type==='income'?'Поступление':'Учтено')+'</span></td></tr>').join('')||'<tr><td colspan="5" class="empty">Добавьте первую операцию</td></tr>';renderTx('income');renderTx('expense');document.getElementById('expAll').textContent=money(b);document.getElementById('expMarketing').textContent=money(sum(outs.filter(x=>x.category==='Маркетинг и реклама')));document.getElementById('expFixed').textContent=money(sum(outs.filter(x=>x.expense_kind==='fixed'||x.category==='Постоянные')));document.getElementById('expUnexpected').textContent=money(sum(outs.filter(x=>x.expense_kind==='unexpected'||x.category==='Непредвиденные')));let cats=[...new Set(outs.map(x=>x.category))];document.getElementById('expenseBreakdown').innerHTML=cats.length?cats.map(c=>{let v=sum(outs.filter(x=>x.category===c));return '<div style="margin:13px 0"><div style="display:flex;justify-content:space-between;margin-bottom:6px"><span>'+esc(c)+'</span><b>'+money(v)+'</b></div><div class="progress"><span style="width:'+Math.min(100,v/Math.max(1,b)*100)+'%"></span></div></div>'}).join(''):'<div class="empty">Пока нет расходов</div>';let months=[];for(let i=5;i>=0;i--){let d=new Date();d.setMonth(d.getMonth()-i);let m=d.getMonth(),y=d.getFullYear();let f=state.transactions.filter(x=>{let z=new Date(x.date+'T12:00:00');return z.getMonth()===m&&z.getFullYear()===y});months.push({label:d.toLocaleDateString('ru-RU',{month:'short'}),inc:sum(f.filter(x=>x.type==='income')),out:sum(f.filter(x=>x.type==='expense'))})}let max=Math.max(1,...months.flatMap(x=>[x.inc,x.out]));document.getElementById('chart').innerHTML=months.map(m=>'<div class="barcol"><div class="barpair"><div class="bar in" style="height:'+Math.max(3,m.inc/max*130)+'px"></div><div class="bar out" style="height:'+Math.max(3,m.out/max*130)+'px"></div></div><span class="barlabel">'+m.label+'</span></div>').join('');renderDeals();renderBonus();document.getElementById('capitalTotal').textContent=money(state.capital);document.getElementById('capitalInput').value=state.capital||'';let active=sum(state.deals.filter(x=>x.status!=='Возвращено').map(x=>({amount:x.advance})))+sum(state.bonuses.filter(x=>x.status!=='Возвращено').map(x=>({amount:x.amount})));document.getElementById('capitalActive').textContent=money(active);document.getElementById('capitalFree').textContent=money(state.capital-active);document.getElementById('capitalIncome').textContent=money(sum(state.deals.filter(x=>x.status!=='Возвращено').map(x=>({amount:x.fee})))+sum(state.bonuses.filter(x=>x.status!=='Возвращено').map(x=>({amount:x.reward}))));document.getElementById('pnl').innerHTML=[['Учтённые доходы',a],['Расходы компании',-b],['Прибыль до налога',a-b]].map((x,i)=>'<div style="display:flex;justify-content:space-between;padding:13px 0;border-bottom:1px solid var(--line);font-weight:'+(i===2?'750':'400')+'"><span>'+x[0]+'</span><b>'+money(x[1])+'</b></div>').join('');calc()}
function calc(){let p=Number(document.getElementById('calcPrice')?.value)||0,r=Number(document.getElementById('calcRate')?.value)||0,a=Number(document.getElementById('calcBonusAmount')?.value)||0,b=Number(document.getElementById('calcBonusRate')?.value)||0;document.getElementById('calcCommission').textContent=money(p*r/100);document.getElementById('calcBonusReturn').textContent=money(a*(1+b/100))}
function exportCSV(){let rows=[['Тип','Дата','Название','Категория','Сумма RUB','Контрагент'],...state.transactions.map(x=>[x.type,x.date,x.name,x.category,x.amount,x.party||''])];let csv='\ufeff'+rows.map(r=>r.map(v=>'"'+csvSafe(v).replace(/"/g,'""')+'"').join(';')).join('\n');let a=document.createElement('a');a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));a.download='maklerhub-finance.csv';a.click();URL.revokeObjectURL(a.href)}
function downloadBackup(){let a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(state,null,2)],{type:'application/json'}));a.download='maklerhub-finance-backup.json';a.click();URL.revokeObjectURL(a.href)}
document.querySelectorAll('.navbtn').forEach(b=>b.addEventListener('click',()=>go(b.dataset.page)));
$('menuBtn').onclick=()=>$('sidebar').classList.toggle('open');
$('refreshBtn').onclick=refresh;$('logoutBtn').onclick=logout;
function renderLogo(data){if(!/^data:image\/(png|jpeg|webp);base64,/.test(data||''))return;const im=document.createElement('img');im.src=data;im.alt='Логотип компании';im.style.cssText='max-width:220px;max-height:100px;object-fit:contain';$('logoPreview').replaceChildren(im);const mark=im.cloneNode();mark.style.cssText='width:38px;height:38px;object-fit:contain';document.querySelector('.brandmark').replaceChildren(mark)}
$('logoInput').onchange=e=>{const f=e.target.files[0];if(!f||!['image/png','image/jpeg','image/webp'].includes(f.type)||f.size>2097152){toast('Выберите PNG/JPG/WebP до 2 МБ');return}const r=new FileReader();r.onload=()=>{try{localStorage.setItem('mhf_logo_preview',r.result);renderLogo(r.result);toast('Логотип сохранён в этом браузере')}catch{toast('Не удалось сохранить логотип')}};r.readAsDataURL(f)};
try{renderLogo(localStorage.getItem('mhf_logo_preview'))}catch{}
render();renderDocuments();showLogin();
if(!api)$('loginError').textContent='Библиотека подключения не загрузилась. Проверьте сеть и обновите страницу.';
// Remove the previous offline demo cache. Keep financial data out of Cache Storage.
if('serviceWorker' in navigator)navigator.serviceWorker.getRegistrations().then(regs=>Promise.all(regs.filter(r=>new URL(r.scope).pathname===new URL('./',location.href).pathname).map(r=>r.unregister()))).catch(()=>{});

if('caches' in window)caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('mh-finance-shell-')).map(k=>caches.delete(k)))).catch(()=>{});
