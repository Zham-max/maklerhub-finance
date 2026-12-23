/* MAKLER HUB FINANCE — test integration. Only the public API key belongs here. */
'use strict';
// Single active test environment: Frankfurt.
const FINANCE_REGION = 'Франкфурт';
const SUPABASE_URL = 'https://ylxxkkzyfaupfoqbecuw.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_SXzfRprZsUuybw_IwJXC8g_h0_QA7on';
// Remove obsolete region selector from previously bookmarked URLs.
if(window.location.search){
  const cleanUrl=new URL(window.location.href);
  if(cleanUrl.searchParams.has('region')){cleanUrl.searchParams.delete('region');window.history.replaceState(null,'',cleanUrl.toString());}
}
// Give browser and storage calls a bounded wait. Preserve caller cancellation.
async function financeFetch(input,init={}){
  const controller=new AbortController();
  const source=init.signal||(typeof Request!=='undefined'&&input instanceof Request?input.signal:null);
  const cancel=()=>controller.abort(source?.reason);
  if(source?.aborted)cancel();else source?.addEventListener('abort',cancel,{once:true});
  const timer=setTimeout(()=>controller.abort(new DOMException('Finance request timeout','TimeoutError')),45000);
  try{return await fetch(input,{...init,signal:controller.signal});}
  finally{clearTimeout(timer);source?.removeEventListener('abort',cancel);}
}
function readFileBytes(file,ms=20000){
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('Не удалось прочитать файл за 20 секунд. Сохраните его на устройство и попробуйте снова.')),ms);
    file.arrayBuffer().then(value=>{clearTimeout(timer);resolve(value)},error=>{clearTimeout(timer);reject(error)});
  });
}
// Remember authenticated sessions on trusted browsers. Persist only Supabase's
// session and the last page, never passwords or financial records. Server Auth
// and RLS checks still determine access. On restricted browsers use tab/memory storage.
const FINANCE_AUTH_KEY='mhf-finance-auth-v1';
const FINANCE_PAGE_KEY='mhf-finance-page-v1';
const FINANCE_STORAGE_MARK='mhf-finance-persistence-v2';
const sessionMemory=new Map();
function availableStorage(name){
  try{const s=window[name],probe=FINANCE_STORAGE_MARK+'-probe';s.setItem(probe,'1');s.removeItem(probe);return s;}catch{return null;}
}
const persistentStorage=availableStorage('localStorage');
const tabStorage=availableStorage('sessionStorage');
const preferredStorage=persistentStorage||tabStorage;
// Migrate a session from the previous tab-scoped release once per browser.
// Never restore an old tab's token after logout or overwrite a newer shared session.
if(persistentStorage&&tabStorage){
  try{
    if(!persistentStorage.getItem(FINANCE_STORAGE_MARK)){
      if(!persistentStorage.getItem(FINANCE_AUTH_KEY)){
        for(const key of [FINANCE_AUTH_KEY,FINANCE_PAGE_KEY]){
          const value=tabStorage.getItem(key);if(value!==null)persistentStorage.setItem(key,value);
        }
      }
      persistentStorage.setItem(FINANCE_STORAGE_MARK,'1');
    }
    for(const key of [FINANCE_AUTH_KEY,FINANCE_PAGE_KEY])tabStorage.removeItem(key);
  }catch{/* Next successful sign-in will store the session normally. */}
}
const sessionStore={
  getItem(key){if(sessionMemory.has(key))return sessionMemory.get(key);try{return preferredStorage?.getItem(key)??null}catch{return null}},
  setItem(key,value){try{if(!preferredStorage)throw new Error('Storage unavailable');preferredStorage.setItem(key,value);sessionMemory.delete(key)}catch{sessionMemory.set(key,value)}},
  removeItem(key){sessionMemory.delete(key);try{preferredStorage?.removeItem(key)}catch{}}
};
function clearStoredSession(){
  sessionStore.removeItem(FINANCE_AUTH_KEY);sessionStore.removeItem(FINANCE_PAGE_KEY);
  // Ensure a legacy tab cannot resurrect its old session by reloading.
  try{persistentStorage?.setItem(FINANCE_STORAGE_MARK,'1');}catch{}
  if(tabStorage&&tabStorage!==preferredStorage)for(const key of [FINANCE_AUTH_KEY,FINANCE_PAGE_KEY])try{tabStorage.removeItem(key);}catch{}
}
const api = window.supabase?.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {persistSession:true, storage:sessionStore, storageKey:FINANCE_AUTH_KEY, autoRefreshToken:true, detectSessionInUrl:false},
  global: {fetch: financeFetch}
});
const $ = id => document.getElementById(id);
function showRegionLabels(){
  const lr=$('loginRegion'),wr=$('warningRegion');
  if(lr)lr.textContent='Тестовая база · '+FINANCE_REGION;
  if(wr)wr.textContent=FINANCE_REGION;
}
showRegionLabels();
const incomeCats=['Комиссия застройщика','Доход программы «Бонус»','Бронь / задаток','Невозвратная бронь','Прочие доходы'];
const cashIncomeCats=['Привлечённые средства','Средства на сделку','Возврат выданного займа','Пополнение собственными средствами','Прочее движение'];
const cashExpenseCats=['Расчёты по сделке','Возврат привлечённых средств','Выдача займа','Вывод собственных средств','Прочее движение'];
const TAX_PAYMENT_CATEGORY='Налог на доход / прибыль (уплата)';
const SETTINGS_FIELDS='capital,company_name,tax_rate,tax_base,strategy_config';
const expenseCats=['Маркетинг и реклама','Зарплаты и персонал','IT и технологии','Офисные расходы','Подрядчики','Продажи и развитие','Юридические услуги','Банковские расходы','Командировки','КВ риелторам','Возврат брони / задатка',TAX_PAYMENT_CATEGORY,'Прочие налоги и взносы','Проценты инвесторам','Тесты и гипотезы','Прочие расходы'];
const emptyState=()=>({transactions:[],deals:[],bonuses:[],documents:[],accounts:[],planned:[],budgets:[],transfers:[],importReview:[],cashDealReceipts:[],investors:[],capital:0,company_name:'МАКЛЕР ХАБ',tax_rate:null,tax_base:'income',strategy_config:{}});
let state=emptyState(), user=null, role=null, busy=false, dialogKind=null, restoringSession=false, authenticating=false;
const money = n => (Number(n)||0).toLocaleString('ru-RU',{minimumFractionDigits:0,maximumFractionDigits:2})+' ₽';
const today = () => {const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')};
const addDays=(date,days)=>{const d=new Date(date+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10)};
const sum=a=>a.reduce((s,x)=>s+(x.cash_only?0:Number(x.amount||0)),0);
const isManager=()=>role==='manager';
const canWrite=()=>role==='admin'||role==='accountant'||isManager();
const isAdmin=()=>role==='admin';
const canManageOperations=()=>isAdmin()||isManager();
const canManageInvestors=()=>isAdmin()||role==='accountant';
const managerPages=new Set(['deals','bonus','properties','accounts','dds','capital','calendar','income','expenses','strategy']);
const canAccessPage=page=>PAGE_IDS.includes(page)&&(isManager()?managerPages.has(page):(page!=='team'||isAdmin())&&(page!=='investors'||canManageInvestors()));
const defaultPage=()=>isManager()?'deals':'overview';
const canEditTransaction=x=>!!x&&canWrite()&&(!isManager()||!x.investor_id);
const canDeleteTransaction=x=>canManageOperations()&&canEditTransaction(x);
const canDeleteTable=table=>isAdmin()||(isManager()&&['finance_accounts','finance_transactions','finance_deals','finance_bonuses','finance_documents','finance_planned_payments','finance_transfers'].includes(table));
const managerSettings=patch=>api.rpc('finance_manager_settings',{p_patch:patch||{}}).then(ensure);
const csvSafe=v=>{const s=String(v??'');return /^[=+@\-\t\r\n]/.test(s)?"'"+s:s};
const ensure=r=>{if(r.error)throw r.error;return r.data};
const friendly=e=>{console.warn('Finance request:',e?.code||e?.name||'error');if(e?.message?.includes('FINANCE_BULK_STALE'))return 'Объекты изменены другим сотрудником. Обновите страницу и повторите массовое изменение.';if(e?.message?.includes('FINANCE_BULK_AREA_REQUIRED'))return 'Для комиссии за м² сначала укажите площадь всех выбранных объектов.';if(e?.message?.includes('FINANCE_BULK_BOOKED_CONFIRMATION'))return 'По одному из объектов уже внесено поступление. Обновите данные и подтвердите изменение ставки.';if(e?.message?.includes('FINANCE_INVALID_ACCOUNT'))return 'Денежный счёт недоступен. Выберите действующий счёт.';if(e?.message?.includes('FINANCE_INVALID_BULK')||e?.message?.includes('FINANCE_INVALID_COMMISSION')||e?.message?.includes('FINANCE_INVALID_DATE')||e?.message?.includes('FINANCE_INVALID_DEVELOPER'))return 'Проверьте выбранные объекты и новые значения.';if(e?.message?.includes('FINANCE_REOPEN_RECEIPT_FIRST'))return 'Сначала отмените подтверждение возврата, затем исправьте запись.';if(e?.message?.includes('FINANCE_INCOME_NOT_MATCHING')||e?.message?.includes('FINANCE_PAYMENT_NOT_MATCHING'))return 'Выбранная фактическая операция не совпадает с суммой, категорией или счётом.';if(e?.message?.includes('FINANCE_INVALID_RECEIPT_DATE')||e?.message?.includes('FINANCE_INVALID_PAYMENT_DATE'))return 'Проверьте фактическую дату платежа.';if(e?.code==='23505')return 'Такая запись или связь уже существует. Обновите данные.';return e?.code==='42501'?'Нет разрешения на операцию.':e?.code==='23503'?'Запись связана с документом, счётом или операцией. Сначала снимите соответствующую связь.':e?.code==='23514'||e?.code==='22003'?'Проверьте суммы, даты и обязательные поля.':e?.message==='NO_MEMBERSHIP'?'Учётной записи не назначена роль. Обратитесь к администратору.':'Не удалось выполнить запрос. Проверьте подключение и повторите. Обновите данные перед повторной записью.'};
const requireWrite=()=>{if(!canWrite())throw new Error('NO_MEMBERSHIP')};
const requireAdmin=()=>{if(!isAdmin())throw new Error('NO_MEMBERSHIP')};
async function withAction(fn){if(busy)return;busy=true;$('syncStatus').textContent='● Сохраняем / загружаем';try{await fn()}catch(e){toast(friendly(e));$('syncStatus').textContent='● Ошибка синхронизации';if(e?.message==='NO_MEMBERSHIP'&&user){await api.auth.signOut({scope:'local'}).catch(()=>{});clearStoredSession();user=null;role=null;state=emptyState();render();renderDocuments();$('auditRows').textContent='';showLogin('Учётная запись не имеет доступа.')}return false}finally{busy=false}if(user)$('syncStatus').textContent='● Общая база';return true}
async function all(table){
  const result=[];
  for(let offset=0;;offset+=500){
    const rows=ensure(await api.from(table).select('*').order('id',{ascending:true}).range(offset,offset+499));
    result.push(...rows);if(rows.length<500)return result;
  }
}
const newest=rows=>rows.sort((a,b)=>String(b.created_at||'').localeCompare(String(a.created_at||''))||String(a.id).localeCompare(String(b.id)));
let deferred54=new Set(),navigation54=0;
const pending54=new WeakMap();
async function openExtra54(page,sequence){
 const snapshot=state,uid=user?.id;
 if(!uid)return;
 let pending=pending54.get(snapshot);
 if(!pending){pending=new Map();pending54.set(snapshot,pending)}
 const budget=page==='budget';
 if(!pending.has(page)){
   const task=all(budget?'finance_budgets':'finance_import_review').then(rows=>{
     if(state!==snapshot||user?.id!==uid||!sessionStore.getItem(FINANCE_AUTH_KEY))return;
     snapshot[budget?'budgets':'importReview']=newest(rows.map(x=>{if(x.amount!=null)x.amount=Number(x.amount);return x}));
     deferred54.delete(page);
   }).finally(()=>pending.delete(page));
   pending.set(page,task);
 }
 const status=$('syncStatus'),label=budget?'● Загружаем бюджет…':'● Загружаем сверку…';
 if(!busy)status.textContent=label;
 try{
   await pending.get(page);
   if(sequence!==navigation54||user?.id!==uid||!sessionStore.getItem(FINANCE_AUTH_KEY))return;
   if(snapshot===state){if(budget)renderBudget();else renderImportReview()}
   go(page);
 }catch(e){if(sequence===navigation54&&user?.id===uid)toast(friendly(e))}
 finally{if(status.textContent===label&&!busy)status.textContent='● Общая база'}
}
async function loadState(){
  if(!user)throw new Error('NO_MEMBERSHIP');
  const uid=user.id;
  // Verify active membership first; the manager only receives operational settings.
  const member=ensure(await api.from('finance_members').select('role,active').eq('user_id',uid).maybeSingle());
  if(!member?.active||!['admin','accountant','employee','manager'].includes(member.role))throw new Error('NO_MEMBERSHIP');
  // Приоритет запросам открытого экрана. Итоги всегда строятся по всем операциям.
  let page=member.role==='manager'?'deals':'overview';
  try{
    const saved=JSON.parse(sessionStore.getItem(FINANCE_PAGE_KEY)||'null');
    if(saved?.uid===uid&&PAGE_IDS.includes(saved.page))page=saved.page;
  }catch{}
  const tables=['finance_transactions','finance_deals','finance_bonuses','finance_documents','finance_settings','finance_accounts','finance_planned_payments','finance_budgets','finance_transfers','finance_import_review','finance_cash_deal_receipts','finance_investors'];
  const first={deals:1,bonus:2,documents:3,settings:4,accounts:5,calendar:6,budget:7,investors:11}[page]??0;
  const order=[first,...tables.map((_,i)=>i).filter(i=>i!==first)];
  const requests=[];
  for(const i of order){
    if(i===4)requests[i]=member.role==='manager'?managerSettings({}):api.from('finance_settings').select(SETTINGS_FIELDS).eq('id',1).single().then(ensure);
    else if((i===7&&page!=='budget'&&!$('page-budget').classList.contains('active'))||
            (i===9&&page!=='accounts'&&!$('page-accounts').classList.contains('active')))requests[i]=null;
    else requests[i]=all(tables[i]);
  }
  const dataRequest=Promise.all(requests).then(value=>({value}),error=>({error}));
  const result=await dataRequest;if(result.error)throw result.error;
  // Если во время общей синхронизации сотрудник успел сменить раздел, не показываем неполные данные.
  while(user?.id===uid){
    const missing=$('page-budget').classList.contains('active')?7:$('page-accounts').classList.contains('active')?9:-1;
    if(missing<0||result.value[missing]!==null)break;
    result.value[missing]=await all(tables[missing]);
  }
  const [tx,ds,bs,docs,settings,accounts,planned,budgets,transfers,importReview,cashDealReceipts,investors]=result.value;
  if(user?.id!==uid||!sessionStore.getItem(FINANCE_AUTH_KEY))return;
  if(role&&role!==member.role){closeFinanceEditor();closeDocPreview();closeInlineDocs(true);closeModal();clearTeamView();$('auditRows').textContent='';}
  role=member.role;
  const num=(o,keys)=>{for(const k of keys)if(o[k]!=null)o[k]=Number(o[k]);return o};
  state={transactions:newest(tx.map(o=>num(o,['amount']))),deals:newest(ds.map(o=>num(o,['advance','fee','expected','property_price','fee_rate']))),bonuses:newest(bs.map(o=>num(o,['amount','rate','reward','reward_exact']))),documents:newest(docs),accounts:newest(accounts.map(o=>num(o,['opening_balance']))),planned:newest(planned.map(o=>num(o,['amount']))),budgets:newest((budgets||[]).map(o=>num(o,['amount']))),transfers:newest(transfers.map(o=>num(o,['amount']))),importReview:newest((importReview||[]).map(o=>num(o,['amount']))),cashDealReceipts,investors:newest(investors.map(o=>num(o,['principal','rate']))),capital:Number(settings.capital),company_name:settings.company_name,tax_rate:settings.tax_rate==null?null:Number(settings.tax_rate),tax_base:settings.tax_base,strategy_config:settings.strategy_config||{}};
  deferred54=new Set();
  if(!budgets)deferred54.add('budget');
  if(!importReview)deferred54.add('accounts');
  $('companyName').value=state.company_name;
  $('companyBrand').textContent=state.company_name;syncTaxSettings();
  $('roleLabel').textContent={admin:'Руководитель',manager:'Менеджер',accountant:'Бухгалтер',employee:'Сотрудник'}[role];
  $('syncStatus').textContent='● Общая база';
  render();renderDocuments();applyRole();
}
function applyRole(){
  document.querySelectorAll('[data-write]').forEach(el=>el.classList.toggle('hidden',!canWrite()));
  document.querySelectorAll('[data-admin]').forEach(el=>el.classList.toggle('hidden',!isAdmin()));
  document.querySelectorAll('[data-operational-admin]').forEach(el=>el.classList.toggle('hidden',!canManageOperations()));
  document.querySelectorAll('.navbtn[data-page],.mobile-tab[data-page]').forEach(el=>el.classList.toggle('hidden',!canAccessPage(el.dataset.page)||(isManager()&&el.dataset.page==='strategy'&&!el.dataset.strategyLink)));
  document.querySelectorAll('.navgroup').forEach(el=>el.classList.toggle('hidden',![...el.querySelectorAll('.navbtn')].some(b=>!b.classList.contains('hidden'))));
  document.querySelector('[data-strategy-tab="growth"]').classList.toggle('hidden',isManager());
  const activeSection=document.querySelector('.section.active');
  if(user&&role&&activeSection&&!canAccessPage(activeSection.id.replace('page-','')))go(defaultPage());
  if(isManager()&&$('page-strategy').classList.contains('active')&&!$('strategy-growth').classList.contains('hidden'))strategyTab('fixed');
  $('capitalInput').disabled=!canManageOperations();$('companyName').disabled=!isAdmin();$('taxRateSetting').disabled=!isAdmin();$('taxBaseSetting').disabled=!isAdmin();
}
let startupTimer=null;
function clearStartup(){
  clearTimeout(startupTimer);startupTimer=null;
  document.documentElement.classList.remove('finance-boot');
  $('startupPanel').classList.add('hidden');
  $('appShell').classList.remove('opening');
  $('sidebar').inert=false;$('refreshBtn').disabled=false;$('logoutBtn').disabled=false;$('menuBtn').disabled=false;
}
function showStartup(message='Подключаемся к базе…',failed=false){
  closeFinanceEditor();closeDocPreview();closeInlineDocs(true);if($('relinkDialog').open)$('relinkDialog').close();
  clearTimeout(startupTimer);startupTimer=null;
  // Only the empty application frame is visible until Auth and membership
  // are verified. Never show cached records, financial zeroes or active controls.
  $('appShell').classList.add('opening');$('appShell').classList.remove('hidden');
  $('loginScreen').classList.add('hidden');$('restorePanel').classList.add('hidden');
  $('startupPanel').classList.remove('hidden');$('startupStatus').textContent=message;
  $('startupSkeleton').classList.toggle('hidden',failed);$('startupNotice').classList.toggle('hidden',!failed);$('startupActions').classList.toggle('hidden',!failed);
  $('startupLogout').classList.toggle('hidden',!failed);
  $('sidebar').inert=true;$('refreshBtn').disabled=true;$('logoutBtn').disabled=true;$('menuBtn').disabled=true;
  $('roleLabel').textContent='';$('syncStatus').textContent=failed?'● Нет связи':'● Подключение';
  $('crumb').textContent='Finance';closeModal();closeFunding();
  document.documentElement.classList.remove('finance-boot');
  if(!failed)startupTimer=setTimeout(()=>{
    if(!restoringSession||!$('appShell').classList.contains('opening'))return;
    $('startupStatus').textContent='Сеть отвечает медленнее обычного. Вход сохранён; продолжаем подключение. Можно повторить.';
    $('startupNotice').classList.remove('hidden');$('startupActions').classList.remove('hidden');$('startupLogout').classList.add('hidden');
  },7000);
}
function showLogin(message=''){
  closeFinanceEditor();closeDocPreview();closeInlineDocs(true);if($('relinkDialog').open)$('relinkDialog').close();$('docFilter').value='all';$('docLink').value='';for(const type of ['income','expense']){$(type+'Search').value='';$(type+'From').value='';$(type+'To').value='';$(type+'Period').value='all';}resetDdsFilters();
  clearStartup();clearTeamView();setRegistrationMode(false);
  $('restorePanel').classList.add('hidden');
  $('loginScreen').classList.remove('hidden');$('appShell').classList.add('hidden');$('loginError').textContent=message;
  $('loginPassword').value='';closeModal();closeFunding();closeMobileMenu();for(const type of ['income','expense','dds']){$(type+'Filterbar').classList.remove('filters-open');syncMobileFilterButton(type);}
}
const PAGE_IDS=['overview','deals','bonus','properties','capital','accounts','calendar','investors','income','expenses','dds','calculator','reports','budget','strategy','profitability','documents','team','settings'];
function savedPage(){
  try{const v=JSON.parse(sessionStore.getItem(FINANCE_PAGE_KEY)||'null');
    return v?.uid===user?.id&&canAccessPage(v.page)?v.page:defaultPage();
  }catch{return defaultPage()}
}
function showApp(restorePage=false){
  if(!user||!role)return;
  clearStartup();$('restorePanel').classList.add('hidden');$('loginScreen').classList.add('hidden');$('appShell').classList.remove('hidden');
  go(restorePage?savedPage():defaultPage());
}
function showRestore(message,canRetry){
  closeFinanceEditor();closeDocPreview();closeInlineDocs(true);if($('relinkDialog').open)$('relinkDialog').close();
  clearStartup();$('loginScreen').classList.remove('hidden');$('appShell').classList.add('hidden');
  $('loginForm').classList.add('hidden');$('registerForm').classList.add('hidden');$('restorePanel').classList.remove('hidden');
  $('authHeading').textContent='Восстановление сеанса';
  $('authSubtitle').textContent='Проверяем сохранённый вход и актуальные права доступа.';
  $('restoreStatus').textContent=message;$('restoreActions').classList.toggle('hidden',!canRetry);
  $('loginError').textContent='';$('loginPassword').value='';
}
function sessionDenied(error){
  return error?.message==='NO_MEMBERSHIP'||error?.message==='TEST_EMAIL_ONLY'||error?.status===401||error?.status===403
    ||error?.code==='42501'||error?.code==='PGRST301'||error?.name==='AuthSessionMissingError'
    ||['refresh_token_not_found','refresh_token_already_used','session_not_found','bad_jwt','user_not_found','user_banned'].includes(error?.code);
}
function resetLocalFinance(message){
  clearStoredSession();user=null;role=null;state=emptyState();$('loginEmail').value='';render();renderDocuments();$('auditRows').textContent='';showLogin(message);
}
async function endFinanceSession(message){
  let serverConfirmed=Boolean(api);
  try{if(api){const result=await api.auth.signOut({scope:'local'});if(result?.error)serverConfirmed=false;}}catch{serverConfirmed=false;}
  finally{resetLocalFinance(serverConfirmed?message:message+' Локальный сеанс удалён; сервер не подтвердил отзыв токена.')}
}
async function restoreFinanceSession(){
  if(restoringSession||registrationToken||!api)return;
  if(!sessionStore.getItem(FINANCE_AUTH_KEY)){showLogin();return;}
  restoringSession=true;
  showStartup('Подключаемся к базе…');
  try{
    // getUser verifies the saved session directly with Auth; a separate
    // getSession call is redundant and can queue behind the refresh lock.
    const actual=ensure(await api.auth.getUser());
    if(!actual?.user?.email?.toLowerCase().endsWith('@maklerhub.example'))throw new Error('TEST_EMAIL_ONLY');
    user=actual.user;
    $('startupStatus').textContent='Загружаем данные финансовой системы…';
    await loadState();
    if(!user||!role||!sessionStore.getItem(FINANCE_AUTH_KEY))throw new Error('NO_MEMBERSHIP');
    showApp(true);
  }catch(e){
    if(sessionDenied(e)||!sessionStore.getItem(FINANCE_AUTH_KEY)){
      await endFinanceSession(e?.message==='NO_MEMBERSHIP'?'Учётная запись заблокирована или не имеет доступа.':'Сеанс завершён. Войдите повторно.');
    }else{
      user=null;role=null;state=emptyState();
      showStartup('Не удалось подключиться к базе. Вход сохранён — повторите подключение.',true);
    }
  }finally{restoringSession=false;}
}
$('startupRetry').onclick=()=>restoringSession||!api?location.reload():restoreFinanceSession();
$('startupLogout').onclick=async()=>{if(restoringSession)return;showRestore('Завершаем сеанс…',false);await endFinanceSession('Вы вышли из системы.');};
$('restoreRetry').onclick=()=>api?restoreFinanceSession():location.reload();
$('restoreLogout').onclick=async()=>{if(restoringSession)return;showRestore('Завершаем сеанс…',false);await endFinanceSession('Вы вышли из системы.');};
async function signInFinance(email,password,afterRegistration=false){
  if(!api){showLogin('Не удалось загрузить библиотеку подключения. Обновите страницу.');return}
  if(authenticating||restoringSession)return;
  authenticating=true;$('loginButton').disabled=true;
  if(afterRegistration)showRestore('Аккаунт создан. Выполняем вход…',false);
  else $('loginError').textContent='Подключение…';
  let signedIn=false;
  try{
    if(!email.toLowerCase().endsWith('@maklerhub.example'))throw new Error('TEST_EMAIL_ONLY');
    const data=ensure(await api.auth.signInWithPassword({email,password}));
    if(!data.user||!data.session)throw new Error('NO_MEMBERSHIP');
    signedIn=true;user=data.user;await loadState();
    if(!user||!role||!sessionStore.getItem(FINANCE_AUTH_KEY))throw new Error('NO_MEMBERSHIP');
    $('loginPassword').value='';showApp();toast('Вход выполнен');
  }catch(e){
    if(signedIn&&!sessionDenied(e)&&sessionStore.getItem(FINANCE_AUTH_KEY)){
      user=null;role=null;state=emptyState();showRestore('Вход выполнен, но база пока не ответила. Повторите подключение без ввода пароля.',true);
    }else if(signedIn){await endFinanceSession(e.message==='NO_MEMBERSHIP'?friendly(e):'Не удалось подтвердить доступ. Войдите снова.');}
    else{user=null;role=null;state=emptyState();showLogin(e.message==='TEST_EMAIL_ONLY'?'Для теста используйте только вымышленную учётную запись @maklerhub.example.':afterRegistration?'Аккаунт создан. Автоматический вход не подтверждён — войдите с новым паролем.':'Не удалось войти. Проверьте тестовый логин, пароль, доступ и подключение.');}
  }
  finally{authenticating=false;$('loginButton').disabled=false}
}
$('loginForm').addEventListener('submit',e=>{
  e.preventDefault();if($('loginButton').disabled||restoringSession)return;
  return signInFinance($('loginEmail').value.trim(),$('loginPassword').value);
});
async function logout(){
  if(busy){toast('Дождитесь окончания запроса');return;}
  if(restoringSession)return;
  // Hide sensitive data immediately even if the network is slow.
  showRestore('Завершаем сеанс…',false);await endFinanceSession('Вы вышли из системы.');
}
if(api)api.auth.onAuthStateChange((event,session)=>{
  // Supabase callbacks must remain synchronous; no Auth or Data API calls inside.
  if(event==='SIGNED_OUT'){
    clearStoredSession();
    if(user&&!restoringSession)resetLocalFinance('Сеанс завершён. Войдите повторно.');
  }else if(event==='SIGNED_IN'&&session?.user?.id&&user&&session.user.id!==user.id&&!authenticating&&!restoringSession){
    // Another tab switched accounts. Do not leave the previous account's data visible.
    user=null;role=null;state=emptyState();clearTeamView();closeModal();closeFunding();
    showStartup('Проверяем активную учётную запись…');
    setTimeout(restoreFinanceSession,0);
  }
});
// Also hide data when another tab removes its local session even if network
// sign-out could not be confirmed. Supabase handles token refresh synchronization.
if(persistentStorage)window.addEventListener('storage',e=>{
  if(e.storageArea===persistentStorage&&(e.key===FINANCE_AUTH_KEY||e.key===null)&&!sessionStore.getItem(FINANCE_AUTH_KEY)&&user&&!restoringSession){
    resetLocalFinance('Сеанс завершён в другой вкладке. Войдите повторно.');
  }
});
async function refresh(){if(!user)return;await withAction(async()=>{await loadState();toast('Данные обновлены')})}
// Apply the actual server-confirmed row rather than re-reading all five sections.
// Manual Refresh still fetches the complete shared state and verifies membership.
const dataTables={finance_transactions:'transactions',finance_deals:'deals',finance_bonuses:'bonuses',finance_documents:'documents',finance_accounts:'accounts',finance_planned_payments:'planned',finance_budgets:'budgets',finance_transfers:'transfers',finance_import_review:'importReview',finance_investors:'investors'};
const numericFields={finance_transactions:['amount'],finance_deals:['advance','fee','expected','property_price','fee_rate'],finance_bonuses:['amount','rate','reward','reward_exact'],finance_documents:['size_bytes'],finance_accounts:['opening_balance'],finance_planned_payments:['amount'],finance_budgets:['amount'],finance_transfers:['amount'],finance_import_review:['amount'],finance_investors:['principal','rate']};
function mergeServerRow(table,row){
  const key=dataTables[table];if(!key||!row?.id)return;
  const normalized={...row};for(const field of numericFields[table])if(normalized[field]!=null)normalized[field]=Number(normalized[field]);
  state[key]=newest([normalized,...state[key].filter(x=>x.id!==row.id)]);
}
function redrawConfirmed(){render();renderDocuments();applyRole()}
function mergeSettings(row){
  state.capital=Number(row.capital);state.company_name=row.company_name;state.tax_rate=row.tax_rate==null?null:Number(row.tax_rate);state.tax_base=row.tax_base;state.strategy_config=row.strategy_config||{};
  $('companyName').value=state.company_name;$('companyBrand').textContent=state.company_name;syncTaxSettings();
}
async function writeRow(table,id,payload){
  requireWrite();
  const query=id?api.from(table).update(payload).eq('id',id):api.from(table).insert(payload);
  const row=ensure(await query.select('*').single());
  mergeServerRow(table,row);return row;
}
async function removeRow(table,id){
  if(!canDeleteTable(table))throw Error('Недостаточно прав для удаления');
  const result=ensure(await api.from(table).delete().eq('id',id).select('id').single());
  const key=dataTables[table];if(key)state[key]=state[key].filter(x=>x.id!==result.id);
  return result;
}
let txCategoryMode='profit';
function openTx(type='expense',cashOnly=false){
  if(!canWrite())return; $('txForm').reset();$('txId').value='';$('txType').value=type;$('txDate').value=today();txCategoryMode=cashOnly?'dds':'profit';updateCats();fillAccountSelect('txAccount');$('txDirection').value='general';fillStrategyTx(null);cfoFillInvestorTx(null);fillBonusOperationTx(null);$('modalTitle').textContent=txCategoryMode==='dds'?'Только движение денег (ДДС)':type==='income'?'Новый доход':'Новый расход';$('modal').classList.add('open');
}
function closeModal(){closeTxCategoryMenu();$('modal').classList.remove('open')}
function syncTxAccounting(){
 const t=$('txType').value,c=$('txCategory'),cash=c.selectedOptions[0]?.dataset.cash==='true';$('txCashOnly').checked=cash;
 $('expenseKindField').classList.toggle('hidden',!c.value||t!=='expense'||cash);
 $('txAccountingNote').textContent=!c.value?(txCategoryMode==='dds'?'Только ДДС — поступление или выплата без влияния на прибыль.':'Выберите категорию операции.'):cash?'Только ДДС — изменит денежный остаток, но не прибыль.'+(['Расчёты по сделке','Средства на сделку'].includes(c.value)?' Если эта выдача или возврат уже учтены в карточке сделки или «Бонуса», не вводите их повторно.':''):t==='income'?'Доход компании + поступление в ДДС.':'Расход компании + выплата в ДДС.';syncStrategyTx();if(!c.value)$('txFundField').classList.add('hidden');cfoSyncInvestorTx();syncBonusOperationTx();syncTxCategoryPicker();
}
// Categories: separate the P&L and DDS entry points without changing historical classifications.
const MAIN_EXPENSE_CATS=['КВ риелторам','Зарплаты и персонал','Офисные расходы','Маркетинг и реклама','Возврат брони / задатка','Подрядчики','Продажи и развитие','Прочие расходы'];
const CATEGORY_ALIASES={
 'Зарплаты и персонал':'зп зарплата оклад премия',
 'Офисные расходы':'офис аренда канцтовары хозяйственные коммунальные',
 'Маркетинг и реклама':'авито объявления продвижение рассылка',
 'КВ риелторам':'кв комиссия вознаграждение риэлтор агент',
 'Возврат брони / задатка':'возврат бронь задаток',
 'Невозвратная бронь':'удержанная бронь',
 'IT и технологии':'ит софт программы связь',
 'Командировки':'билеты поездка транспорт',
 'Налог на доход / прибыль (уплата)':'налоги усн налог',
 'Прочие налоги и взносы':'налоги взносы',
 'Проценты инвесторам':'проценты инвестор',
 'Расчёты по сделке':'выдача финансирование бонус',
 'Средства на сделку':'финансирование бонус',
 'Привлечённые средства':'инвестор привлеченные займ'
};
let activeCategoryIndex=-1,categoryMatches=[];
function normalizeCategorySearch(v){return String(v??'').trim().toLocaleLowerCase('ru-RU').replace(/ё/g,'е')}
function updateCats(){
 const t=$('txType').value,actual=t==='income'?incomeCats:expenseCats,cash=t==='income'?cashIncomeCats:cashExpenseCats;
 const opts=(list,flag)=>list.map(x=>'<option data-cash="'+flag+'">'+esc(x)+'</option>').join('');
 const primary=t==='expense'?MAIN_EXPENSE_CATS.filter(x=>actual.includes(x)):actual;
 const other=actual.filter(x=>!primary.includes(x));
 const cashGroup='<optgroup label="Только движение денег (ДДС)">'+opts(cash,true)+'</optgroup>';
 const profitGroup='<optgroup label="'+(t==='income'?'Доходы компании':'Основные расходы')+'">'+opts(primary,false)+'</optgroup>'+(other.length?'<optgroup label="Другие расходы">'+opts(other,false)+'</optgroup>':'');
 $('txCategory').innerHTML='<option value="">Выберите категорию</option>'+(txCategoryMode==='dds'?cashGroup:profitGroup);
 $('txCategory').value='';syncTxAccounting();
}
function txCategoryOptions(query=''){
 const q=normalizeCategorySearch(query);
 const seen=new Set(),rows=[...$('txCategory').options].filter(o=>{
  if(!o.value||o.disabled||seen.has(o.value))return false;
  seen.add(o.value);return true;
 }).map((o,i)=>({value:o.value,label:o.textContent,group:o.parentElement?.label||'Категории',i}));
 const terms=q.split(/\s+/);
 const ranked=q?rows.map(x=>{
  const label=normalizeCategorySearch(x.label),hay=label+' '+normalizeCategorySearch(CATEGORY_ALIASES[x.value]||'');
  const rank=label===q?0:label.startsWith(q)?1:label.includes(q)?2:terms.every(t=>hay.includes(t))?3:99;
  return {...x,rank};
 }).filter(x=>x.rank<99).sort((a,b)=>a.rank-b.rank||a.i-b.i):rows;
 // Keep core financial categories first, including during search.
 const groups=new Map(),groupOrder=['Основные расходы','Доходы компании','Другие расходы','Только движение денег (ДДС)','Категории'];
 for(const x of ranked){if(!groups.has(x.group))groups.set(x.group,[]);groups.get(x.group).push(x)}
 const priority=g=>{const i=groupOrder.indexOf(g);return i<0?groupOrder.length:i};
 return [...groups.entries()].sort((a,b)=>priority(a[0])-priority(b[0])).flatMap(([,items])=>items)
}
function closeTxCategoryMenu(){
 const menu=$('txCategoryMenu'),input=$('txCategorySearch');if(!menu||!input)return;
 menu.hidden=true;input.setAttribute('aria-expanded','false');input.removeAttribute('aria-activedescendant');activeCategoryIndex=-1;
}
function syncTxCategoryPicker(){
 const input=$('txCategorySearch');if(!input)return;
 const option=$('txCategory').selectedOptions[0];input.value=option?.value?option.textContent:'';
 input.setCustomValidity('');closeTxCategoryMenu();
}
function chooseTxCategory(value){
 const select=$('txCategory');
 if(![...select.options].some(o=>o.value===value&&o.value&&!o.disabled))return;
 select.value=value;syncTxAccounting();
}
function renderTxCategoryMenu(query=''){
 const menu=$('txCategoryMenu'),input=$('txCategorySearch');
 categoryMatches=txCategoryOptions(query);activeCategoryIndex=-1;menu.replaceChildren();
 let group='';
 for(const [index,row] of categoryMatches.entries()){
  if(row.group!==group){group=row.group;const label=document.createElement('div');label.className='category-group';label.textContent=group;menu.append(label)}
  const item=document.createElement('button');item.type='button';item.className='category-choice';item.id='tx-cat-'+index;item.setAttribute('role','option');item.setAttribute('aria-selected','false');item.tabIndex=-1;item.textContent=row.label;
  item.addEventListener('pointerdown',e=>{e.preventDefault();chooseTxCategory(row.value)});item.addEventListener('click',()=>chooseTxCategory(row.value));menu.append(item);
 }
 if(!categoryMatches.length){const empty=document.createElement('div');empty.className='category-group';empty.textContent='Ничего не найдено';menu.append(empty)}
 menu.hidden=false;input.setAttribute('aria-expanded','true');input.removeAttribute('aria-activedescendant');
}
function activateTxCategory(index){
 if(!categoryMatches.length)return;activeCategoryIndex=(index+categoryMatches.length)%categoryMatches.length;
 for(const el of $('txCategoryMenu').querySelectorAll('[role=option]'))el.setAttribute('aria-selected',String(el.id==='tx-cat-'+activeCategoryIndex));
 const el=$('tx-cat-'+activeCategoryIndex);if(el){$('txCategorySearch').setAttribute('aria-activedescendant',el.id);el.scrollIntoView({block:'nearest'})}
}
function autoChooseTypedCategory(){
 const input=$('txCategorySearch'),val=normalizeCategorySearch(input.value);
 if(!val)return false;
 const matches=txCategoryOptions(val),exact=matches.find(x=>normalizeCategorySearch(x.label)===val);
 if(exact||matches.length===1){chooseTxCategory((exact||matches[0]).value);return true}
 return false;
}
function initTxCategoryPicker(){
 const select=$('txCategory'),input=$('txCategorySearch'),menu=$('txCategoryMenu'),toggle=$('txCategoryToggle');
 select.required=false;select.hidden=true;select.tabIndex=-1;
 input.required=true;input.addEventListener('focus',()=>{if(select.value){input.select();renderTxCategoryMenu()}else renderTxCategoryMenu(input.value)});
 input.addEventListener('input',()=>{select.value='';input.setCustomValidity('');renderTxCategoryMenu(input.value)});
 input.addEventListener('blur',()=>{if(!select.value)autoChooseTypedCategory();closeTxCategoryMenu()});
 toggle.addEventListener('pointerdown',e=>e.preventDefault());
 toggle.addEventListener('click',()=>{if(!menu.hidden){closeTxCategoryMenu();return}input.focus();renderTxCategoryMenu(select.value?'':input.value)});
 input.addEventListener('keydown',e=>{
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();if(menu.hidden)renderTxCategoryMenu(select.value?'':input.value);activateTxCategory(activeCategoryIndex<0?(e.key==='ArrowDown'?0:categoryMatches.length-1):activeCategoryIndex+(e.key==='ArrowDown'?1:-1));return}
  if(e.key==='Enter'&&!menu.hidden){e.preventDefault();if(categoryMatches.length){const match=activeCategoryIndex>=0?categoryMatches[activeCategoryIndex]:categoryMatches.find(x=>normalizeCategorySearch(x.label)===normalizeCategorySearch(input.value))||categoryMatches[0];chooseTxCategory(match.value)}return}
  if(e.key==='Escape'&&!menu.hidden){e.preventDefault();e.stopPropagation();closeTxCategoryMenu()}
 });
 $('txType').onchange=()=>{updateCats();if(!$('txId').value&&txCategoryMode!=='dds')$('modalTitle').textContent=$('txType').value==='income'?'Новый доход':'Новый расход'};select.onchange=syncTxAccounting;
}
$('txForm').onsubmit=async e=>{
  e.preventDefault();if(!$('txCategory').value&&!autoChooseTypedCategory()){toast('Выберите категорию из списка');$('txCategorySearch').focus();return}syncTxAccounting();const id=$('txId').value;
  const item={type:$('txType').value,date:$('txDate').value,name:$('txName').value.trim(),category:$('txCategory').value,amount:Number($('txAmount').value),party:$('txParty').value.trim(),note:$('txNote').value.trim(),expense_kind:$('txType').value==='expense'&&!$('txCashOnly').checked?$('txExpenseKind').value:null,cash_only:$('txCashOnly').checked,account_id:$('txAccount').value||null,direction:$('txDirection').value};
  let payload;try{payload=bonusOperationPayload(cfoInvestorPayload(txStrategyPayload(item)))}catch(e){return toast(e.message)};await withAction(async()=>{await writeRow('finance_transactions',id,payload);closeModal();redrawConfirmed();toast('Операция сохранена в базе')});
};
function editTx(id){
  const x=state.transactions.find(t=>t.id===id);if(!canEditTransaction(x))return;if(cashDealRelated(x.id))return toast('Сначала отмените подтверждение возврата сделки.');if(x.source_mode)return toast('Сначала отмените подтверждение возврата в карточке сделки или «Бонуса».');
  openTx(x.type,!!x.cash_only);$('txId').value=x.id;$('txDate').value=x.date;$('txName').value=x.name;$('txAmount').value=x.amount;$('txParty').value=x.party||'';$('txNote').value=x.note||'';
  if(![...$('txCategory').options].some(o=>o.value===x.category)){const option=new Option(x.category,x.category);option.dataset.cash=String(!!x.cash_only);$('txCategory').add(option)}
  $('txCategory').value=x.category;syncTxAccounting();$('txExpenseKind').value=x.expense_kind||'variable';fillAccountSelect('txAccount',x.account_id||'');$('txDirection').value=x.direction||'general';fillStrategyTx(x);cfoFillInvestorTx(x);fillBonusOperationTx(x);$('modalTitle').textContent='Редактировать операцию';
}
async function deleteTx(id){if(cashDealRelated(id))return toast('Сначала отмените подтверждение возврата сделки.');if(state.transactions.find(x=>x.id===id)?.source_mode)return toast('Сначала отмените подтверждение возврата.');if(!canDeleteTransaction(state.transactions.find(t=>t.id===id))||!confirm('Удалить операцию? Изменение будет записано в журнал.'))return;await withAction(async()=>{await removeRow('finance_transactions',id);redrawConfirmed();toast('Операция удалена')})}

function isCashDeal(x){return !!x&&x.type==='expense'&&x.cash_only&&x.category==='Расчёты по сделке'&&x.direction==='bonus'}
function cashDealReturn(id){return state.cashDealReceipts.find(r=>r.id===id)}
function cashDealRelated(id){return state.cashDealReceipts.find(r=>r.id===id||r.principal_id===id||r.profit_id===id)}
function cashDealTx(id){return state.transactions.find(t=>t.id===id)}
function cashDealBadge(x){
 const r=cashDealRelated(x.id);
 if(!r)return isCashDeal(x)?'<span class="finance-pill alert">Возврат не подтверждён</span>':'';
 if(r.id===x.id)return '<span class="finance-pill">Возврат подтверждён</span>';
 const label=r.profit_id===x.id?(r.profit_generated?'Автодоход':'Связанный доход'):'Возврат капитала';
 return '<span class="finance-pill">'+label+'</span><div><button class="finance-link" type="button" onclick="openLinkedRecord(\'transaction:'+esc(r.id)+'\')">Связанная сделка →</button></div>';
}
function cashDealActions(x){
 if(!isCashDeal(x))return '';
 const r=cashDealReturn(x.id);
 if(r)return '<button class="finance-link" type="button" onclick="openLinkedRecord(\'transaction:'+esc(r.principal_id)+'\')">Возврат →</button>'+(r.profit_id?'<button class="finance-link" type="button" onclick="openLinkedRecord(\'transaction:'+esc(r.profit_id)+'\')">Доход →</button>':'')+(canManageOperations()?'<button class="btn" type="button" onclick="reopenCashDealReturn(\''+esc(x.id)+'\')">Отменить возврат</button>':'');
 return canWrite()?'<button class="btn" type="button" onclick="openCashDealReturn(\''+esc(x.id)+'\')">Подтвердить возврат</button>':'';
}
function openCashDealReturn(id){
 const x=cashDealTx(id); if(!canWrite()||!isCashDeal(x)||cashDealReturn(id))return;
 const account=x.account_id||'',available=t=>!cashDealRelated(t.id)&&!t.source_mode;
 const update=c=>{
  const amount=Number(c.amount.value),date=c.date.value,a=c.account.value,margin=roundMoney(amount-Number(x.amount)),ok=c.amount.value!==''&&Number.isFinite(amount)&&margin>=0;
  const eligible=t=>available(t)&&t.type==='income'&&t.date===date&&t.account_id===a;
  const principal=state.transactions.filter(t=>eligible(t)&&t.cash_only&&t.direction==='bonus'&&['Средства на сделку','Прочее движение'].includes(t.category)&&Number(t.amount)===Number(x.amount));
  const profit=ok&&margin>0?state.transactions.filter(t=>eligible(t)&&!t.cash_only&&t.category==='Доход программы «Бонус»'&&Number(t.amount)===margin):[];
  fillOptions(c.principal,[['','Создать возврат капитала'],...principal.map(txOption)],c.principal.value);
  fillOptions(c.profit,[['',ok&&margin===0?'Нет дохода':'Создать доход'],...profit.map(txOption)],c.profit.value);c.profit.disabled=!ok||margin===0;
  const note=c.amount.parentElement.querySelector('.field-note');
  if(note)note.textContent=ok?'Возврат капитала: '+money(x.amount)+' · Доход компании: '+money(margin):'Введите полную сумму, не меньше '+money(x.amount)+'.';
 };
 openFinanceEditor('Подтвердить возврат',x.name+' · выдано '+money(x.amount)+'. Основная сумма вернётся в кассу, разница станет доходом. Если деньги были внесены ранее, выберите существующие поступления.',[
  {key:'date',label:'Дата фактического возврата',type:'date',value:today(),min:x.date,max:today(),required:true,change:update},
  {key:'account',label:'Денежный счёт возврата',type:'select',options:accountOptions(false,account),value:account,required:true,change:update},
  {key:'amount',label:'Получено всего, ₽ (основная сумма + доход)',type:'number',min:x.amount,max:maxCash,step:'0.01',required:true,placeholder:'Фактически полученная сумма',note:'Введите фактически полученную полную сумму.',change:update},
  {key:'principal',label:'Возврат капитала',type:'select',options:[['','Создать возврат капитала']]},
  {key:'profit',label:'Доход компании',type:'select',options:[['','Создать доход']]},
  {key:'confirm',label:'Подтверждаю, что создаваемые поступления ещё не внесены вручную и не учтены в «Бонусе»',type:'checkbox',note:'Если возврат уже записан одной общей суммой, сначала разделите существующую запись на капитал и доход, затем свяжите обе записи здесь. Не дублируйте поступления.'}
 ],v=>{
  const amount=checkedAmount(v.amount);
  if(amount<Number(x.amount))throw Error('Укажите полный возврат не меньше выданной суммы');
  if(!v.account)throw Error('Выберите счёт');
  if(!v.date||v.date<x.date||v.date>today())throw Error('Проверьте фактическую дату возврата');
  if((!v.principal||(roundMoney(amount-Number(x.amount))>0&&!v.profit))&&!v.confirm)throw Error('Подтвердите отсутствие дублей или выберите существующие поступления');
  return withAction(async()=>{ensure(await api.rpc('finance_confirm_cash_deal_return',{p_id:id,p_date:v.date,p_amount:amount,p_account:v.account,p_principal:v.principal||null,p_profit:v.profit||null,p_confirm_new:v.confirm}));await loadState();toast('Возврат учтён: капитал и доход разделены')});
 },'Подтвердить возврат');
 const c=Object.fromEntries(['date','account','amount','principal','profit','confirm'].map(k=>[k,$('financeEdit-'+k)]));update(c);c.amount.addEventListener('input',()=>update(c));
}
async function reopenCashDealReturn(id){
 if(!canManageOperations()||!cashDealReturn(id)||!confirm('Отменить подтверждение возврата? Созданные автоматически поступления будут удалены, ранее введённые вручную останутся. Исходная выдача не изменится.'))return;
 await withAction(async()=>{ensure(await api.rpc('finance_reopen_cash_deal_return',{p_id:id}));await loadState();toast('Подтверждение возврата отменено')});
}

function transactionActions(x){return cashDealActions(x)+(canEditTransaction(x)&&!x.source_mode&&!cashDealRelated(x.id)?'<button class="iconbtn" title="Редактировать" onclick="editTx(\''+x.id+'\')">✎</button>':'')+(canDeleteTransaction(x)&&!x.source_mode&&!cashDealRelated(x.id)?'<button class="iconbtn" title="Удалить" onclick="deleteTx(\''+x.id+'\')">⌫</button>':'');}
function txRows(list){
  return list.length?list.map(x=>'<tr id="finance-row-transaction-'+esc(x.id)+'"><td><b>'+esc(x.name)+'</b><div class="statnote">'+esc(x.party||'')+'</div><div class="statnote">'+esc(accountName(x.account_id))+' · '+esc(directionLabels[categoryDirection(x)])+'</div>'+(x.cash_only?'<span class="finance-pill neutral">Только движение денег</span>':'')+(x.source_mode?'<span class="finance-pill">'+(x.source_mode==='generated'?'Автодоход':'Связано с возвратом')+'</span>':'') +cashDealBadge(x)+txStrategyBadge(x)+cfoInvestorBadge(x)+bonusOperationBadge(x)+'</td><td>'+esc(x.category)+'</td><td>'+esc(x.date)+'</td><td class="'+(x.type==='income'?'positive':'')+'">'+(x.type==='income'?'+':'−')+money(x.amount)+'</td><td>'+docCell('transaction',x.id)+'</td><td><div class="actions">'+transactionActions(x)+'</div></td></tr>').join(''):'<tr><td colspan="6" class="empty">Операций пока нет</td></tr>';
}
const statusOptions=s=>['Ожидается','Возвращено','Просрочено'].map(o=>'<option '+(s===o?'selected':'')+'>'+o+'</option>').join('');
function statusControl(kind,x){
  if(x.status==='Возвращено'){
    const linked=receiptIncome(kind,x.id),margin=fundingMargin(kind,x);
    return '<div><span class="finance-pill">Возвращено</span><div class="statnote">'+fmtDate(x.received_at)+'</div><div class="statnote">'+esc(accountName(x.return_account_id))+'</div>'+(linked?'<button class="finance-link" onclick="openLinkedRecord(\'transaction:'+esc(linked.id)+'\')">Доход учтён →</button>':margin===0?'<span class="statnote">Без комиссии</span>':'<span class="finance-pill alert">Доход не учтён</span> '+(canWrite()?'<button class="btn" onclick="openReceipt(\''+kind+'\',\''+esc(x.id)+'\')">Учесть доход</button>':''))+'</div>';
  }
  return canWrite()?'<select aria-label="Статус" onchange="changeStatus(\''+kind+'\',\''+esc(x.id)+'\',this.value)">'+statusOptions(x.status)+'</select>':esc(x.status);
}
// Monetary inputs are entered as decimal numbers. Round calculated amounts to kopecks.
const roundMoney=value=>Math.round((value+Number.EPSILON)*100)/100;
const commission=(price,rate)=>roundMoney(price*rate/100);
function fundingValues(){
  const deal=dialogKind==='deal',percent=deal&&$('fundingFeeMode').value==='percent';
  const amount=Number($('fundingAmount').value)||0,price=Number($('fundingPrice').value)||0;
  const rate=Number($('fundingRate').value)||0,pct=Number($('fundingPercent').value)||0;
  const mode=deal?'deal':$('fundingBonusMode').value,unknown=mode==='unknown',fixed=mode==='fixed';
  const exact=fixed&&$('fundingExactReward').value.trim()!==''?Number($('fundingExactReward').value):null;
  const income=deal?(percent?commission(price,pct):rate):unknown?0:fixed?(exact??0):commission(amount,rate);
  return {deal,percent,amount,price,pct,rate,unknown,fixed,exact,income,total:roundMoney(amount+income)};
}
function updateFundingPreview(){
  if(!dialogKind)return;
  const v=fundingValues();
  if(v.percent)$('fundingRate').value=String(v.income);
  $('fundingPrincipal').textContent=money(v.amount);
  $('fundingIncome').textContent=v.unknown?'Не уточнено':v.fixed&&v.exact===null?'Введите сумму':money(v.income);
  $('fundingTotal').textContent=money(v.total);
  $('fundingSummaryNote').textContent=v.unknown||v.fixed&&v.exact===null?'Пока указана только основная сумма. Вознаграждение не включено.':'Возврат собственных средств не является доходом.';
}
function setFundingMode(){
  const deal=dialogKind==='deal',percent=deal&&$('fundingFeeMode').value==='percent';
  $('fundingDealFields').classList.toggle('hidden',!deal);
  $('fundingPercentFields').classList.toggle('hidden',!percent);
  for(const id of ['fundingPrice','fundingPercent']){$(id).disabled=!percent;$(id).required=percent;}
  $('fundingFeeMode').disabled=!deal;
  const mode=deal?'deal':$('fundingBonusMode').value,fixed=mode==='fixed',unknown=mode==='unknown';
  $('fundingBonusModeField').classList.toggle('hidden',deal);$('fundingBonusMode').disabled=deal;
  $('fundingBonusExtra').classList.toggle('hidden',deal);$('fundingLedgerNote').disabled=deal;
  $('fundingExactRewardField').classList.toggle('hidden',!fixed);$('fundingExactReward').disabled=!fixed;$('fundingExactReward').required=fixed;
  $('fundingRateField').classList.toggle('hidden',fixed||unknown);
  $('fundingAmount').parentElement.style.gridColumn=unknown?'1 / -1':'';
  $('fundingRate').disabled=fixed||unknown;$('fundingRate').required=!fixed&&!unknown;
  $('fundingRate').readOnly=percent;$('fundingRate').step=deal?'.01':'.0001';
  $('fundingRateLabel').textContent=deal?(percent?'Расчётная комиссия компании, ₽':'Комиссия компании, ₽'):unknown?'Вознаграждение не уточнено':'Вознаграждение, %';
  updateFundingPreview();
}
function openFunding(kind,id=''){
  if(!canWrite())return;
  dialogKind=kind;const deal=kind==='deal';const record=id?(deal?state.deals:state.bonuses).find(x=>x.id===id):null;if(record?.status==='Возвращено'){dialogKind=null;return toast('Для исправления закрытой записи отмените подтверждение возврата.')}
  $('fundingForm').reset();$('fundingId').value=id;
  $('fundingTitle').textContent=(id?'Редактировать ':'Новая ')+(deal?'сделка':'запись финансирования');
  $('fundingNameLabel').textContent=deal?'Объект / название сделки':'Тестовый клиент / код';
  $('fundingAmountLabel').textContent=deal?'Аванс риелтору, ₽':'Сумма финансирования, ₽';
  $('fundingRateLabel').textContent=deal?'Комиссия компании, ₽':'Вознаграждение, %';
  $('fundingPrincipalLabel').textContent=deal?'Возврат аванса':'Возврат основной суммы';
  $('fundingAgentGroup').classList.toggle('hidden',!deal);
  $('fundingName').value=record?.name||'';$('fundingAgent').value=record?.agent||'';$('fundingDeveloper').value=record?.developer||'';
  $('fundingAmount').value=record?.[deal?'advance':'amount']??'';$('fundingAmount').min=deal?'0':'0.01';
  $('fundingBonusMode').value=deal?'fixed':record?.reward_unknown?'unknown':record?.reward_exact!=null?'fixed':record?'percent':'fixed';$('fundingExactReward').value=record?.reward_exact??'';$('fundingLedgerNote').value=record?.ledger_note||'';
  $('fundingRate').value=record?.[deal?'fee':'rate']??(deal?'0':'12.5');$('fundingRate').max=deal?'99999999999999.99':'100';
  $('fundingPrice').value=record?.property_price??'';
  $('fundingPercent').value=record?.fee_rate??'0.75';fillAccountSelect('fundingIssueAccount',record?record.issue_account_id||'':defaultCashAccountId());fillAccountSelect('fundingReturnAccount',record?record.return_account_id||'':defaultCashAccountId());
  // Existing manually-entered deals must keep their exact stored fee when opened.
  $('fundingFeeMode').value=deal&&(!record||(record.property_price!=null&&record.fee_rate!=null&&Math.abs(commission(record.property_price,record.fee_rate)-record.fee)<.005))?'percent':'manual';
  $('fundingIssued').value=record?.issue_date||today();$('fundingDue').value=record?.due||(deal?'':addDays(today(),7));$('fundingDue').required=!deal;$('fundingDue').min=$('fundingIssued').value;
  setFundingMode();
  $('fundingModal').classList.add('open');
}
function openDeal(){openFunding('deal')}
function openBonus(){openFunding('bonus')}
function closeFunding(){$('fundingModal').classList.remove('open');dialogKind=null}
$('fundingIssued').onchange=()=>{if(!$('fundingIssued').value)return;$('fundingDue').min=$('fundingIssued').value;if(dialogKind==='bonus')$('fundingDue').value=addDays($('fundingIssued').value,7)};
$('fundingFeeMode').onchange=setFundingMode;
$('fundingBonusMode').onchange=()=>{setFundingMode();if($('fundingBonusMode').value==='fixed')$('fundingExactReward').focus();else if($('fundingBonusMode').value==='percent')$('fundingRate').focus()};
for(const id of ['fundingAmount','fundingPrice','fundingPercent','fundingRate','fundingExactReward'])$(id).oninput=updateFundingPreview;
$('fundingForm').onsubmit=async e=>{
  e.preventDefault();if(!dialogKind)return;
  const v=fundingValues(),id=$('fundingId').value,name=$('fundingName').value.trim();
  if(v.fixed&&v.exact===null)return toast('Введите вознаграждение в рублях');
  if(v.amount<0||v.income<0||!Number.isFinite(v.total)||v.total>99999999999999.99)return toast('Проверьте сумму возврата');
  const item={name,issue_date:$('fundingIssued').value,due:$('fundingDue').value||null,issue_account_id:$('fundingIssueAccount').value||null,return_account_id:$('fundingReturnAccount').value||null};
  Object.assign(item,v.deal?{agent:$('fundingAgent').value.trim(),developer:$('fundingDeveloper').value.trim(),advance:v.amount,fee:v.income,property_price:v.percent?v.price:null,fee_rate:v.percent?v.pct:null}:{amount:v.amount,rate:v.unknown||v.fixed?0:v.rate,reward_exact:v.exact,reward_unknown:v.unknown,ledger_note:$('fundingLedgerNote').value.trim()});
  await withAction(async()=>{await writeRow(v.deal?'finance_deals':'finance_bonuses',id,item);closeFunding();redrawConfirmed();toast('Запись сохранена в базе')});
};
async function changeStatus(kind,id,status){
  if(!canWrite()||busy){render();return}
  if(status==='Возвращено'){render();openReceipt(kind,id);return}
  await withAction(async()=>{await writeRow(kind==='deal'?'finance_deals':'finance_bonuses',id,{status,received_at:null});redrawConfirmed();toast('Статус обновлён')});
  render();
}
async function deleteFunding(kind,id){if(!canManageOperations())return;if(kind==='bonus'&&state.transactions.some(t=>t.bonus_operation_id===id))return toast('Сначала снимите привязку КВ и брони в операциях сделки.');const x=treasuryRecord(kind,id);if(x?.status==='Возвращено')return toast('Сначала отмените подтверждение возврата.');if(!confirm('Удалить запись?'))return;await withAction(async()=>{await removeRow(kind==='deal'?'finance_deals':'finance_bonuses',id);redrawConfirmed();toast('Запись удалена')})}
function fundActions(kind,x){
  if(x.status==='Возвращено')return '<div class="finance-row-actions">'+(canWrite()?'<button class="btn" onclick="assignIssueAccount(\''+kind+'\',\''+esc(x.id)+'\')">Счёт выдачи</button>':'')+(canManageOperations()?'<button class="btn" onclick="reopenReceipt(\''+kind+'\',\''+esc(x.id)+'\')">Отменить возврат</button>':'')+'</div>';
  return '<div class="finance-row-actions">'+(canWrite()?'<button class="btn primary" onclick="openReceipt(\''+kind+'\',\''+esc(x.id)+'\')">Подтвердить возврат</button><button class="iconbtn" title="Редактировать" onclick="openFunding(\''+kind+'\',\''+esc(x.id)+'\')">✎</button>':'')+(canManageOperations()?'<button class="iconbtn" title="Удалить" onclick="deleteFunding(\''+kind+'\',\''+esc(x.id)+'\')">⌫</button>':'')+'</div>';
}
function renderDeals(){
  const a=state.deals,pending=a.filter(x=>x.status!=='Возвращено');
  $('dealCount').textContent=a.length;$('dealAdvance').textContent=money(sum(a.map(x=>({amount:x.advance}))));$('dealExpected').textContent=money(sum(pending.map(x=>({amount:x.expected}))));$('dealIncome').textContent=money(sum(pending.map(x=>({amount:x.fee}))));
  $('dealRows').innerHTML=a.map(x=>'<tr id="finance-row-deal-'+esc(x.id)+'"><td><b>'+esc(x.name)+'</b><div class="statnote">'+esc(x.developer||'')+'</div><div class="statnote">Выдача: '+esc(accountName(x.issue_account_id))+'</div>'+(x.property_price!=null&&x.fee_rate!=null?'<div class="statnote">'+money(x.property_price)+' · '+Number(x.fee_rate).toLocaleString('ru-RU',{maximumFractionDigits:4})+'%</div>':'')+'</td><td>'+esc(x.agent||'—')+'</td><td>'+money(x.advance)+'</td><td class="positive">'+money(x.fee)+'</td><td>'+money(x.expected)+'</td><td>'+esc(x.due||'—')+'</td><td>'+statusControl('deal',x)+'</td><td>'+docCell('deal',x.id)+'</td><td>'+fundActions('deal',x)+'</td></tr>').join('')||'<tr><td colspan="9" class="empty">Сделок пока нет</td></tr>';
}
function bonusCommentMarkup(x){
 const note=x.ledger_note||'';
 const body=note?'<div class="statnote desktop-ledger-note bonus-comment">'+esc(note)+'</div><details class="mobile-ledger-note"><summary>Комментарий</summary><div class="bonus-comment">'+esc(note)+'</div></details>':'';
 const button=canWrite()?'<button type="button" class="finance-link bonus-comment-button" onclick="editBonusComment(\''+esc(x.id)+'\')">'+(note?'Изменить комментарий':'+ Комментарий')+'</button>':'';
 return body+button;
}
function editBonusComment(id){
 if(!canWrite())return;
 const x=state.bonuses.find(v=>v.id===id);if(!x)return;
 const before=x.ledger_note||'';
 openFinanceEditor('Комментарий',x.name,[{key:'comment',label:'Комментарий',type:'textarea',maxLength:4000,value:before,placeholder:'Добавьте свой комментарий'}],v=>{
  const next=v.comment.trim();if(next.length>4000)throw Error('Комментарий должен содержать не более 4000 символов.');
  if(next===before)return true;
  return withAction(async()=>{const row=ensure(await api.from('finance_bonuses').update({ledger_note:next}).eq('id',id).eq('ledger_note',before).select('*').maybeSingle());if(!row)throw Error('Комментарий изменён другим сотрудником. Обновите страницу.');mergeServerRow('finance_bonuses',row);redrawConfirmed();toast(next?'Комментарий сохранён':'Комментарий удалён')});
 });
}

// Actual linked operations: one journal record, one cash movement, one P&L item.
const BONUS_OP_CATS={kv:'КВ риелторам',booking:'Бронь / задаток',retained:'Невозвратная бронь',refund:'Возврат брони / задатка'};
function bonusOperationKind(t){
 if(t.cash_only||t.source_mode||t.source_deal_id||t.source_bonus_id||t.property_bonus_id||t.investor_id)return '';
 if(t.type==='income')return t.category===BONUS_OP_CATS.booking?'booking':t.category===BONUS_OP_CATS.retained?'retained':'';
 if(t.type==='expense')return t.category===BONUS_OP_CATS.kv?'kv':t.category===BONUS_OP_CATS.refund?'refund':'';
 return '';
}
function bonusOperationRows(id){return state.transactions.filter(t=>t.bonus_operation_id===id).sort((a,b)=>b.date.localeCompare(a.date)||String(b.created_at||'').localeCompare(String(a.created_at||'')))}
function bonusOperationTotals(id,skip=''){
 const rows=bonusOperationRows(id).filter(t=>t.id!==skip&&t.date<=today());
 const total=keys=>roundMoney(rows.filter(t=>keys.includes(bonusOperationKind(t))).reduce((v,t)=>v+Number(t.amount),0));
 const kv=total(['kv']),booking=total(['booking','retained']),refund=total(['refund']),retained=total(['retained']);
 return {kv,booking,refund,retained,net:roundMoney(booking-refund-kv)};
}
function bonusOperationBadge(t){
 const b=state.bonuses.find(x=>x.id===t.bonus_operation_id);
 return b?'<div><button type="button" class="finance-link" onclick="openLinkedRecord(\'bonus:'+esc(b.id)+'\')">Бонус: '+esc(b.name)+' →</button></div>':'';
}
function bonusOperationMarkup(b){
 const rows=bonusOperationRows(b.id),t=bonusOperationTotals(b.id),reward=receiptIncome('bonus',b.id);
 const actualReward=reward&&reward.date<=today()?Number(reward.amount):0;
 const net=roundMoney(actualReward+t.net);
 const history=rows.map(x=>'<div class="bonus-op-record"><button type="button" class="finance-link" onclick="openLinkedRecord(\'transaction:'+esc(x.id)+'\')">'+esc(x.category)+'</button><div><b class="'+(x.type==='income'?'bonus-op-book':'bonus-op-kv')+'">'+signedMoney((x.type==='income'?1:-1)*Number(x.amount))+'</b> · '+fmtDate(x.date)+'</div><div class="statnote">'+esc(x.party||'')+' · '+esc(accountName(x.account_id))+'</div><div class="bonus-op-actions">'+(canWrite()?'<button type="button" class="btn" onclick="editTx(\''+esc(x.id)+'\')">Изменить</button>':'')+docCell('transaction',x.id)+'</div></div>').join('');
 const action=(kind,label,cls='')=>'<button type="button" class="btn '+cls+'" onclick="openBonusOperation(\''+esc(b.id)+'\',\''+kind+'\')">'+label+'</button>';
 return '<div class="bonus-op-details"><div class="statnote">КВ: <b class="bonus-op-kv">'+money(t.kv)+'</b></div><div class="statnote">Бронь: <b class="bonus-op-book">'+money(t.booking)+'</b></div>'+(t.refund?'<div class="statnote">Возврат: '+money(t.refund)+'</div>':'')+(t.retained?'<div class="statnote">Удержано: '+money(t.retained)+'</div>':'')+(canWrite()?'<div class="bonus-op-actions bonus-op-quick">'+action('kv','− КВ','bonus-kv-button')+action('booking','+ Бронь','bonus-book-button')+action('refund','− Возврат','bonus-kv-button')+'</div>':'')+'<details><summary>История'+(rows.length?' ('+rows.length+')':'')+'</summary>'+(canWrite()?'<div class="bonus-op-actions"><button type="button" class="btn" onclick="linkExistingBonusOperation(\''+esc(b.id)+'\')">Связать внесённое</button></div>':'')+'<div class="statnote">Бронь за минусом возвратов: '+signedMoney(roundMoney(t.booking-t.refund))+'</div><div class="bonus-op-total">Результат «Бонуса» с КВ и бронью: '+signedMoney(net)+'</div><div class="statnote">Фактическое вознаграждение, КВ и бронь; без комиссии застройщика и общих расходов.</div><div class="bonus-op-history">'+(history||'<span class="statnote">Привязанных операций пока нет.</span>')+'</div></details></div>';
}
function currentBonusOperationKind(){return bonusOperationKind({type:$('txType').value,category:$('txCategory').value,cash_only:$('txCashOnly').checked})}
function syncBonusOperationTx(){
 const field=$('txBonusOperationField'),el=$('txBonusOperation');if(!field||!el)return;
 const enabled=!!currentBonusOperationKind(),linked=enabled&&!!el.value;
 field.classList.toggle('hidden',!enabled);if(linked)$('txDirection').value='bonus';
}
function fillBonusOperationTx(t){
 const el=$('txBonusOperation');
 fillOptions(el,[['','Без привязки'],...state.bonuses.slice().sort((a,b)=>b.issue_date.localeCompare(a.issue_date)).map(b=>[b.id,b.name+' · '+fmtDate(b.issue_date)+' · '+money(b.amount)])],t?.bonus_operation_id||'');
 syncBonusOperationTx();
}
function bonusOperationPayload(item){
 const current=state.transactions.find(t=>t.id===$('txId').value),kind=bonusOperationKind(item),id=kind?$('txBonusOperation').value||null:null;
 if(current?.bonus_operation_id&&!id&&!confirm('Снять связь операции с карточкой «Бонус»? Сама операция останется в учёте.'))throw Error('Изменение отменено.');
 item.bonus_operation_id=id;
 if(!id)return item;
 if(!state.bonuses.some(b=>b.id===id))throw Error('Выберите существующую сделку «Бонус».');
 if(item.date>today())throw Error('Укажите фактическую дату, не позже сегодняшнего дня.');
 if(kind==='refund'){
  const t=bonusOperationTotals(id,$('txId').value);
  if(Number(item.amount)>roundMoney(t.booking-t.refund)&&!confirm('Возврат превышает привязанную бронь. Если бронь уже внесена в журнал, сначала свяжите её со сделкой. Всё равно сохранить фактический возврат?'))throw Error('Возврат не сохранён.');
 }
 item.direction='bonus';return item;
}
// Quick Bonus operations: the deal and classification are fixed by the row.
function openBonusOperation(id,kind){
 if(!canWrite()||busy)return;
 const b=state.bonuses.find(x=>x.id===id);
 if(!b||!['kv','booking','refund'].includes(kind))return;
 const isIncome=kind==='booking',title=kind==='kv'?'Выплатить КВ':isIncome?'Получить бронь':'Вернуть бронь';
 const totals=bonusOperationTotals(id);
 const previousRealtors=[...new Set(bonusOperationRows(id).filter(t=>bonusOperationKind(t)==='kv'&&t.party?.trim()).map(t=>t.party.trim()))];
 const fields=[
  {key:'amount',label:'Сумма, ₽',type:'number',required:true,value:kind==='refund'&&totals.booking>totals.refund?roundMoney(totals.booking-totals.refund):'',min:'.01',max:maxCash,step:'.01',placeholder:'Введите сумму'},
  {key:'date',label:'Дата',type:'date',value:today(),max:today(),required:true},
  {key:'account',label:'Денежный счёт',type:'select',options:accountOptions(true),value:defaultCashAccountId(),note:'Без счёта — операция не изменит остаток конкретного счёта.'},
  ...(kind==='kv'?[{key:'realtor',label:'Риелтор (необязательно)',value:previousRealtors.length===1?previousRealtors[0]:'',maxLength:240,placeholder:'ФИО риелтора'}]:[]),
  {key:'note',label:'Комментарий (необязательно)',type:'text',maxLength:1000,placeholder:'При необходимости'}
 ];
 openFinanceEditor(title+' · '+b.name,'Программа «Бонус» · '+(isIncome?'Доход':'Расход'),fields,v=>{
  if(!canWrite())throw Error('Нет прав на сохранение операции.');
  if(!state.bonuses.some(x=>x.id===id))throw Error('Сделка не найдена. Обновите список.');
  const amount=checkedAmount(v.amount),date=v.date;
  if(!date||date>today())throw Error('Укажите фактическую дату, не позже сегодняшнего дня.');
  const account=v.account?state.accounts.find(a=>a.id===v.account&&a.active):null;
  if(v.account&&!account)throw Error('Счёт недоступен. Закройте форму и повторите.');
  if(account&&date<account.opening_date)throw Error('Дата раньше начального остатка счёта. Проверьте дату.');
  if(kind==='refund'){
   const t=bonusOperationTotals(id);
   if(amount>roundMoney(t.booking-t.refund)&&!confirm('Возврат превышает привязанную бронь. Если поступление уже есть в журнале, свяжите его со сделкой. Сохранить фактический возврат?'))throw Error('Возврат не сохранён.');
  }
  const payload={
   type:isIncome?'income':'expense',date,
   name:((kind==='kv'?'КВ риелтору':isIncome?'Бронь':'Возврат брони')+': '+b.name).slice(0,240),
   category:BONUS_OP_CATS[kind],amount,party:kind==='kv'?(v.realtor||'').trim():b.name.slice(0,240),
   note:(v.note||'').trim(),expense_kind:isIncome?null:'variable',
   cash_only:false,account_id:account?.id||null,direction:'bonus',bonus_operation_id:id,
   fund_key:null,property_bonus_id:null,investor_id:null
  };
  return savePlanningRow('finance_transactions','',payload,isIncome?'Бронь сохранена':'Выплата сохранена');
 },'Сохранить');
}
function existingBonusOperationKind(t){
 if(t.bonus_operation_id||cashDealRelated(t.id)||t.cash_only||t.source_mode||t.source_deal_id||t.source_bonus_id||t.property_bonus_id||t.investor_id||t.date>today())return '';
 const k=bonusOperationKind(t);if(k)return k;
 if(t.type==='expense'&&['Продажи и развитие','Подрядчики','Прочие расходы'].includes(t.category)&&/(^|[^\p{L}])кв($|[^\p{L}])/iu.test(t.name+' '+t.note))return 'kv';
 return '';
}
function linkExistingBonusOperation(id){
 if(!canWrite())return;const b=state.bonuses.find(x=>x.id===id);if(!b)return;
 const rows=state.transactions.filter(t=>existingBonusOperationKind(t)).sort((a,b)=>b.date.localeCompare(a.date));
 if(!rows.length)return toast('Нет подходящих непривязанных КВ или броней.');
 openFinanceEditor('Связать внесённое · '+b.name,'Сумма, дата, счёт и документы сохранятся. Дубликат не создаётся. Ранее внесённое КВ получит категорию «КВ риелторам».',[
 {key:'transaction',label:'Операция',type:'select',required:true,options:[['','Выберите запись'],...rows.map(t=>[t.id,fmtDate(t.date)+' · '+t.name+(t.party?' · '+t.party:'')+' · '+signedMoney((t.type==='income'?1:-1)*Number(t.amount))+' · '+accountName(t.account_id)])],value:''}
 ],v=>{
  const t=state.transactions.find(x=>x.id===v.transaction),kind=t&&existingBonusOperationKind(t);
  if(!kind)throw Error('Операция уже связана или недоступна. Обновите список.');
  const patch={bonus_operation_id:id,direction:'bonus',category:BONUS_OP_CATS[kind]};
  // Conditional update prevents silently replacing another user's concurrent link.
  return withAction(async()=>{const row=ensure(await api.from('finance_transactions').update(patch).eq('id',t.id).is('bonus_operation_id',null).select('*').single());mergeServerRow('finance_transactions',row);redrawConfirmed();toast('Операция привязана без изменения суммы')});
 },'Связать');
}

// Show actual journal bookings even when no Bonus financing exists yet.
function unlinkedBonusBookings(){
 return state.transactions.filter(t=>['booking','retained','refund'].includes(existingBonusOperationKind(t))).slice().sort((a,b)=>b.date.localeCompare(a.date)||String(b.created_at||'').localeCompare(String(a.created_at||'')));
}
function renderUnlinkedBonusBookings(){
 const rows=unlinkedBonusBookings(),card=$('bonusUnlinkedCard');
 if(!card)return;
 card.classList.toggle('hidden',!rows.length);
 $('bonusUnlinkedCount').textContent='('+rows.length+')';
 const income=roundMoney(rows.filter(t=>t.type==='income').reduce((n,t)=>n+Number(t.amount),0));
 const refund=roundMoney(rows.filter(t=>t.type==='expense').reduce((n,t)=>n+Number(t.amount),0));
 $('bonusUnlinkedTotals').textContent='Получено: '+money(income)+' · Возвращено: '+money(refund);
 $('bonusUnlinkedList').innerHTML=rows.map(t=>{
  const label=t.party? t.party+' · '+t.name:t.name;
  return '<div class="bonus-unlinked-row"><div class="bonus-unlinked-name"><button type="button" class="finance-link" onclick="openLinkedRecord(\'transaction:'+esc(t.id)+'\')">'+esc(label)+'</button><div class="statnote">'+fmtDate(t.date)+' · '+esc(accountName(t.account_id))+' · '+esc(directionLabels[t.direction]||'Общее')+'</div></div><b class="bonus-unlinked-amount '+(t.type==='income'?'bonus-op-book':'bonus-op-kv')+'">'+signedMoney((t.type==='income'?1:-1)*Number(t.amount))+'</b>'+ (canWrite()?'<button type="button" class="btn" onclick="linkBookingToBonus(\''+esc(t.id)+'\')">Привязать</button>':'')+'</div>';
 }).join('');
}
function linkBookingToBonus(txId){
 if(!canWrite())return;
 const t=unlinkedBonusBookings().find(x=>x.id===txId);if(!t)return toast('Операция уже привязана или недоступна.');
 const deals=state.bonuses.slice().sort((a,b)=>b.issue_date.localeCompare(a.issue_date));
 if(!deals.length)return toast('Сначала создайте сделку «Бонус».');
 openFinanceEditor('Привязать бронь к сделке',fmtDate(t.date)+' · '+(t.party?t.party+' · ':'')+t.name+' · '+signedMoney((t.type==='income'?1:-1)*Number(t.amount))+'. Сумма, дата, счёт и документы сохранятся.',[
  {key:'bonus',label:'Сделка «Бонус»',type:'select',required:true,options:[['','Выберите клиента'],...deals.map(b=>[b.id,b.name+' · '+fmtDate(b.issue_date)+' · '+money(b.amount)])],value:''}
 ],v=>{
  const current=unlinkedBonusBookings().find(x=>x.id===txId);
  if(!current||!state.bonuses.some(b=>b.id===v.bonus))throw Error('Операция или сделка недоступна. Обновите список.');
  return withAction(async()=>{
   const row=ensure(await api.from('finance_transactions').update({bonus_operation_id:v.bonus,direction:'bonus'}).eq('id',txId).is('bonus_operation_id',null).eq('category',current.category).eq('updated_at',current.updated_at).select('*').single());
   mergeServerRow('finance_transactions',row);redrawConfirmed();toast('Бронь привязана без создания новой операции');
  });
 },'Привязать');
}

function renderBonus(){
  renderUnlinkedBonusBookings();
  const a=state.bonuses.slice().sort((a,b)=>b.issue_date.localeCompare(a.issue_date)),pending=a.filter(x=>x.status!=='Возвращено');
  $('bonusRateWarning').classList.toggle('hidden',!pending.some(x=>x.reward_unknown));
  $('bonusIssued').textContent=money(sum(a));$('bonusExpected').textContent=money(sum(pending.map(x=>({amount:x.amount+x.reward}))));$('bonusIncome').textContent=money(sum(pending.map(x=>({amount:x.reward}))));$('bonusCount').textContent=pending.length;
  $('bonusRows').innerHTML=a.map(x=>'<tr id="finance-row-bonus-'+esc(x.id)+'"><td><b>'+esc(x.name)+'</b><div class="statnote">'+fmtDate(x.issue_date)+' · Выдача: '+esc(accountName(x.issue_account_id))+'</div>'+bonusCommentMarkup(x)+'</td><td>'+money(x.amount)+'</td><td>'+(x.reward_unknown?'<span class="finance-pill alert">Не указано</span>':x.reward_exact!=null?'Сумма: '+money(x.reward):x.rate+'% · '+money(x.reward))+'</td><td>'+money(x.amount+x.reward)+(x.reward_unknown?'<div class="statnote">Только основной долг</div>':'')+'</td><td>'+esc(x.due)+'</td><td>'+statusControl('bonus',x)+'</td><td class="bonus-op-cell">'+bonusOperationMarkup(x)+'</td><td>'+docCell('bonus',x.id)+'</td><td>'+fundActions('bonus',x)+'</td></tr>').join('')||'<tr><td colspan="9" class="empty">Финансирований пока нет</td></tr>';
}
async function saveCapital(){if(!canManageOperations())return;const capital=Number($('capitalInput').value);if(!Number.isFinite(capital)||capital<0)return toast('Введите корректный капитал');await withAction(async()=>{mergeSettings(isManager()?await managerSettings({capital}):ensure(await api.from('finance_settings').update({capital}).eq('id',1).select(SETTINGS_FIELDS).single()));redrawConfirmed();toast('Капитал обновлён')})}
async function saveSettings(){if(!isAdmin())return;const company_name=$('companyName').value.trim();if(!company_name)return toast('Введите название');await withAction(async()=>{mergeSettings(ensure(await api.from('finance_settings').update({company_name}).eq('id',1).select(SETTINGS_FIELDS).single()));redrawConfirmed();toast('Настройки сохранены')})}

// Management estimate: no statutory assumptions, no tax rate until an admin sets it.
function taxSummary(rows,rate=state.tax_rate,baseKind=state.tax_base){
  const income=roundMoney(sum(rows.filter(x=>x.type==='income')));
  const expenses=rows.filter(x=>x.type==='expense');
  const paid=roundMoney(sum(expenses.filter(x=>x.category===TAX_PAYMENT_CATEGORY)));
  const operating=roundMoney(sum(expenses.filter(x=>x.category!==TAX_PAYMENT_CATEGORY)));
  const before=roundMoney(income-operating),base=roundMoney(Math.max(0,baseKind==='profit'?before:income));
  const estimate=rate==null||!Number.isFinite(Number(rate))?null:roundMoney(base*Number(rate)/100);
  return {income,operating,paid,before,base,estimate,net:estimate===null?null:roundMoney(before-estimate),cash:roundMoney(before-paid)};
}
function syncTaxSettings(){
  $('taxRateSetting').value=state.tax_rate??'';$('taxBaseSetting').value=state.tax_base==='profit'?'profit':'income';
}
async function saveTaxSettings(){
  if(!isAdmin())return;
  const input=$('taxRateSetting'),raw=input.value.trim(),tax_rate=raw===''?null:Number(raw),tax_base=$('taxBaseSetting').value;
  if(input.validity.badInput||tax_rate!==null&&(!Number.isFinite(tax_rate)||tax_rate<0||tax_rate>100||Math.abs(tax_rate*100-Math.round(tax_rate*100))>.00001)||!['income','profit'].includes(tax_base))return toast('Введите ставку от 0 до 100% с точностью до двух знаков');
  await withAction(async()=>{mergeSettings(ensure(await api.from('finance_settings').update({tax_rate,tax_base}).eq('id',1).select(SETTINGS_FIELDS).single()));redrawConfirmed();toast('Налоговые настройки сохранены')});
}
function taxValue(n){return n===null?'Не задано':money(n)}
function renderTaxReport(){
  const from=$('reportFrom').value,to=$('reportTo').value;
  if(from&&to&&from>to){$('pnl').textContent='Начало периода должно быть раньше окончания.';return}
  const tx=state.transactions.filter(x=>(!from||x.date>=from)&&(!to||x.date<=to)),s=taxSummary(tx);
  const rate=state.tax_rate===null?'Ставка не настроена':Number(state.tax_rate).toLocaleString('ru-RU',{maximumFractionDigits:2})+'% · '+(state.tax_base==='profit'?'положительная прибыль':'доходы');
  $('taxReportRate').textContent=rate;
  const rows=[['Учтённые доходы',s.income],['Операционные расходы',-s.operating],['Прибыль до налога',s.before],['Расчётная налоговая база',s.base],['Расчётный налог',s.estimate],['Расчётная прибыль после налога',s.net],['Фактически уплаченный налог',s.paid],['Управленческий результат после уплат',s.cash]];
  $('pnl').innerHTML=rows.map(([label,value],i)=>'<div class="pnl-row '+([2,5,7].includes(i)?'pnl-total':'')+'"><span>'+esc(label)+'</span><b>'+esc(taxValue(value))+'</b></div>').join('');
}
$('reportFrom').onchange=renderTaxReport;$('reportTo').onchange=renderTaxReport;
$('reportClear').onclick=()=>{$('reportFrom').value='';$('reportTo').value='';renderTaxReport()};
function renderTaxOverview(){
  const s=taxSummary(state.transactions);
  $('statProfit').textContent=money(s.before);$('statTaxEstimate').textContent=taxValue(s.estimate);$('statTaxPaid').textContent=money(s.paid);$('statNetProfit').textContent=taxValue(s.net);
  $('taxOverviewRate').textContent=state.tax_rate===null?'Ставка не задана':Number(state.tax_rate).toLocaleString('ru-RU',{maximumFractionDigits:2})+'% · '+(state.tax_base==='profit'?'с прибыли':'с доходов');
  renderTaxReport();
}

const docKinds={transaction:'Операция',deal:'Сделка',bonus:'Бонус'};
function recordList(kind){return kind==='transaction'?state.transactions:kind==='deal'?state.deals:kind==='bonus'?state.bonuses:[]}
function recordLabel(kind,x){
  const name=kind==='transaction'?(x.type==='income'?'Доход':'Расход'):docKinds[kind];
  const date=kind==='transaction'?x.date:x.issue_date;
  const amount=kind==='deal'?x.advance:x.amount;
  return name+' · '+x.name+' · '+(date||'—')+' · '+money(amount)+' · №'+x.id.slice(0,8);
}
function linkedKey(d){
  for(const kind of Object.keys(docKinds))if(d[kind+'_id'])return kind+':'+d[kind+'_id'];
  return '';
}
function getRecord(key){const [kind,id]=String(key).split(':');const record=recordList(kind).find(x=>x.id===id);return record?{kind,id,record}:null}
function linkTitle(key){const v=getRecord(key);return v?recordLabel(v.kind,v.record):key?'Связанная запись не найдена':'Без привязки'}
function linkOptions(){return Object.keys(docKinds).flatMap(kind=>recordList(kind).map(x=>'<option value="'+kind+':'+esc(x.id)+'">'+esc(recordLabel(kind,x))+'</option>')).join('')}
function setSelectOptions(el,html,previous,fallback){
  el.innerHTML=html;el.value=previous; if(el.value!==previous)el.value=fallback;
}
const docIndex54=new WeakMap();
function linkedDocs(kind,id){
 const docs=state.documents;
 let index=docIndex54.get(docs);
 if(!index){index=new Map();docIndex54.set(docs,index)}
 if(!index.has(kind)){
   const groups=new Map();
   for(const d of docs){
     const key=d[kind+'_id'];
     if(!groups.has(key))groups.set(key,[]);
     groups.get(key).push(d);
   }
   index.set(kind,groups)
 }
 return index.get(kind).get(id)||[]
}
function docCell(kind,id){
  const count=linkedDocs(kind,id).length;
  return '<button type="button" class="doc-pill '+(count?'has-doc':'')+'" onclick="openLinkedDocs(\''+kind+'\',\''+esc(id)+'\')" title="Документы этой записи">'+(count?'▣ '+count+' '+(count===1?'файл':count>=2&&count<=4?'файла':'файлов'):canWrite()?'＋ Прикрепить':'Нет файлов')+'</button>';
}
let inlineDocKey='',inlineUploadLocked=false;
function setInlineUploadLocked(locked){
  inlineUploadLocked=locked;$('inlineDocClose').disabled=locked;$('inlineFileInput').disabled=locked;
}
function closeInlineDocs(force=false){
  if(inlineUploadLocked&&!force)return;
  if(force&&inlineUploadLocked&&activeUploadXhr)activeUploadXhr.abort();
  if($('inlineDocsDialog').open)$('inlineDocsDialog').close();
  inlineDocKey='';$('inlineFileInput').value='';$('inlineFileList').replaceChildren();$('inlineDocLink').textContent='';
}
$('inlineDocClose').onclick=()=>closeInlineDocs();
$('inlineDocsDialog').addEventListener('cancel',e=>{e.preventDefault();closeInlineDocs()});
function renderInlineDocs(){
  if(!$('inlineDocsDialog').open||!inlineDocKey)return;
  const v=getRecord(inlineDocKey);
  if(!v){closeInlineDocs(true);return}
  $('inlineDocLink').textContent=recordLabel(v.kind,v.record);
  $('inlineUploadForm').classList.toggle('hidden',!canWrite());
  const documents=linkedDocs(v.kind,v.id);
  $('inlineDocCount').textContent='Прикреплённые документы · '+documents.length;
  $('inlineFileList').innerHTML=documents.map(d=>'<article class="document-item"><div class="doc-file-icon">'+(d.mime_type==='application/pdf'?'PDF':'IMG')+'</div><div class="doc-meta"><button type="button" class="doc-title" onclick="openDocPreview(\''+esc(d.id)+'\')">'+esc(d.original_name)+'</button><div class="statnote">'+Math.max(1,Math.round(d.size_bytes/1024))+' КБ</div></div><div class="doc-buttons"><button type="button" class="btn" onclick="openDocPreview(\''+esc(d.id)+'\')">Открыть</button><button type="button" class="btn" onclick="downloadDoc(\''+esc(d.id)+'\')">Скачать</button>'+(canManageOperations()?'<button type="button" class="btn" onclick="deleteDoc(\''+esc(d.id)+'\')">Удалить</button>':'')+'</div></article>').join('')||'<div class="empty">У этой записи пока нет документов</div>';
}
function openLinkedDocs(kind,id){
  const key=kind+':'+id;
  if(!user||!getRecord(key))return;
  if(busy||inlineUploadLocked)return toast('Дождитесь завершения текущего запроса');
  inlineDocKey=key;$('inlineFileInput').value='';uploadProgress(0,false,'inlineUploadProgress');uploadStatus('Выберите тестовые файлы.',false,'inlineUploadStatus');
  if(!$('inlineDocsDialog').open)$('inlineDocsDialog').showModal();
  renderInlineDocs();
}
function openLinkedRecord(key){
  const v=getRecord(key);if(!v||!user)return;
  closeDocPreview();closeInlineDocs();
  if(v.kind==='transaction'&&v.record.cash_only){go('dds');resetDdsFilters();renderDds();const row=$('finance-row-dds-transaction-'+v.id);if(row){row.scrollIntoView({behavior:'smooth',block:'center'});row.classList.add('linked-highlight');setTimeout(()=>row.classList.remove('linked-highlight'),2200)}return;}
  go(v.kind==='transaction'?(v.record.type==='income'?'income':'expenses'):v.kind==='deal'?'deals':'bonus');
  // Existing search filters must not hide the selected transaction.
  if(v.kind==='transaction'){const search=$(v.record.type+'Search');if(search)search.value='';const type=v.record.type,from=$(type+'From').value,to=$(type+'To').value;if(from&&v.record.date<from||to&&v.record.date>to||from&&to&&from>to)setTxPeriod(type,'all');else renderTx(type)}
  const row=$('finance-row-'+v.kind+'-'+v.id);
  if(row){row.scrollIntoView({behavior:'smooth',block:'center'});row.classList.add('linked-highlight');setTimeout(()=>row.classList.remove('linked-highlight'),2200)}
}
function renderDocuments(){
  const options=linkOptions(),filter=$('docFilter').value||'all',selected=$('docLink').value;
  setSelectOptions($('docLink'),'<option value="">Без привязки</option>'+options,selected,'');
  setSelectOptions($('docFilter'),'<option value="all">Все документы</option><option value="none">Без привязки</option>'+options,filter,'all');
  const key=$('docFilter').value;
  const items=state.documents.filter(d=>key==='all'||(key==='none'?!linkedKey(d):linkedKey(d)===key));
  $('docCount').textContent=items.length+' из '+state.documents.length;
  $('docContext').textContent=key==='all'?'Все документы':key==='none'?'Документы без привязки':linkTitle(key);
  $('fileList').innerHTML=items.map(d=>{
    const key=linkedKey(d),title=linkTitle(key);
    const details=key&&getRecord(key)?'<button class="doc-record-link" onclick="openLinkedRecord(\''+esc(key)+'\')">'+esc(title)+' →</button>':'<span class="statnote">'+esc(title)+'</span>';
    return '<article class="document-item"><div class="doc-file-icon">'+(d.mime_type==='application/pdf'?'PDF':'IMG')+'</div><div class="doc-meta"><button class="doc-title" onclick="openDocPreview(\''+esc(d.id)+'\')">'+esc(d.original_name)+'</button><div class="statnote">'+Math.round(d.size_bytes/1024)+' КБ · '+esc(new Date(d.created_at).toLocaleDateString('ru-RU'))+'</div><div class="doc-relation"><span class="doc-relation-label">Привязка</span>'+details+'</div></div><div class="doc-buttons"><button class="btn primary" onclick="openDocPreview(\''+esc(d.id)+'\')">Открыть</button><button class="btn" onclick="downloadDoc(\''+esc(d.id)+'\')">Скачать</button>'+(canWrite()?'<button class="btn" onclick="openRelink(\''+esc(d.id)+'\')">Изменить связь</button>':'')+(isAdmin()?'<button class="iconbtn" title="Удалить" onclick="deleteDoc(\''+esc(d.id)+'\')">⌫</button>':'')+'</div></article>';
  }).join('')||'<div class="empty">'+(key==='all'?'Документов пока нет':'К этой записи пока нет документов')+'</div>';
  renderInlineDocs();
}
$('docFilter').onchange=()=>{
  const value=$('docFilter').value;if(getRecord(value))$('docLink').value=value;
  else if(value==='none')$('docLink').value='';
  renderDocuments();
};
$('docLink').onchange=()=>{const value=$('docLink').value;if(value){$('docFilter').value=value;renderDocuments()}else{$('docFilter').value='none';renderDocuments()}};
let relinkDocId=null;
function openRelink(id){
  if(!canWrite())return;const d=state.documents.find(x=>x.id===id);if(!d)return;
  relinkDocId=id;$('relinkName').textContent=d.original_name;
  setSelectOptions($('relinkSelect'),'<option value="">Без привязки</option>'+linkOptions(),linkedKey(d),'');
  if(!$('relinkDialog').open)$('relinkDialog').showModal();
}
$('relinkClose').onclick=()=>$('relinkDialog').close();
$('relinkDialog').addEventListener('close',()=>{relinkDocId=null});
$('relinkSave').onclick=async()=>{
  const id=relinkDocId,key=$('relinkSelect').value;if(!id||!canWrite()||busy)return;
  const selected=getRecord(key);if(key&&!selected)return toast('Привязка не найдена. Обновите список.');
  const link={transaction_id:null,deal_id:null,bonus_id:null};
  if(selected)link[selected.kind+'_id']=selected.id;
  $('relinkSave').disabled=true;
  try{const ok=await withAction(async()=>{await writeRow('finance_documents',id,link);redrawConfirmed();toast('Привязка документа сохранена')});if(ok)$('relinkDialog').close()}
  finally{$('relinkSave').disabled=false}
};
let previewUrl=null,previewSequence=0;
function releaseDocPreview(){
  ++previewSequence;$('previewBody').replaceChildren();$('previewDownload').disabled=true;
  if(previewUrl){URL.revokeObjectURL(previewUrl);previewUrl=null}
}
function closeDocPreview(){releaseDocPreview();if($('previewDialog').open)$('previewDialog').close()}
$('previewClose').onclick=closeDocPreview;
$('previewDialog').addEventListener('close',()=>{if(!$('previewDialog').open)releaseDocPreview()});
async function openDocPreview(id){
  const d=state.documents.find(x=>x.id===id);if(!d||!user)return;
  releaseDocPreview();const request=previewSequence,uid=user.id;
  $('previewName').textContent=d.original_name;$('previewLink').textContent=linkTitle(linkedKey(d));
  $('previewStatus').textContent='Загружаем документ из защищённого хранилища…';
  $('previewDownload').onclick=()=>downloadDoc(id);$('previewDownload').disabled=false;
  if(!$('previewDialog').open)$('previewDialog').showModal();
  try{
    const blob=ensure(await api.storage.from('finance-documents').download(d.object_path,{}, {cache:'no-store'}));
    if(request!==previewSequence||user?.id!==uid||!$('previewDialog').open)return;
    const file=new File([blob],d.original_name,{type:d.mime_type}),mime=await verifyFile(file);
    if(mime!==d.mime_type)throw Error('Формат документа не совпадает с записью.');
    if(request!==previewSequence||user?.id!==uid||!$('previewDialog').open)return;
    previewUrl=URL.createObjectURL(new Blob([blob],{type:mime}));
    if(mime==='application/pdf'){
      const object=document.createElement('object');object.type='application/pdf';object.data=previewUrl;object.className='pdf-preview';object.setAttribute('aria-label',d.original_name);
      const fallback=document.createElement('p');fallback.textContent='Браузер не поддерживает встроенный PDF. Нажмите «Скачать».';object.appendChild(fallback);$('previewBody').appendChild(object);
      $('previewStatus').textContent='Если PDF не отображается в вашем браузере, скачайте его.';
    }else{
      const img=document.createElement('img');img.src=previewUrl;img.alt=d.original_name;img.className='image-preview';$('previewBody').appendChild(img);$('previewStatus').textContent='';
    }
  }catch(e){if(request===previewSequence)$('previewStatus').textContent='Не удалось открыть файл. Проверьте подключение или попробуйте скачать.'}
}
const allowedFiles={'application/pdf':'pdf','image/jpeg':'jpg','image/png':'png','image/webp':'webp'};
function uploadStatus(text,isError=false,statusId='uploadStatus'){
  const el=$(statusId);if(el){el.textContent=text;el.style.color=isError?'var(--red)':'var(--muted)';}
}
// Standard Storage REST upload with actual transmitted-byte progress.
// Slow connections get 3 minutes per object; small finance mutations keep their 45s timeout.
let activeUploadXhr=null;
function uploadProgress(value,visible=true,progressId='uploadProgress'){
  const bar=$(progressId);if(!bar)return;
  bar.classList.toggle('hidden',!visible);
  if(value===null)bar.removeAttribute('value');else bar.value=Math.max(0,Math.min(100,value));
}
async function uploadWithProgress(objectPath,bytes,mime,onProgress,cancelId='cancelUpload'){
  const session=ensure(await api.auth.getSession())?.session;
  if(!session?.access_token)throw new Error('Нет активной сессии.');
  const path=objectPath.split('/').map(encodeURIComponent).join('/');
  const endpoint=SUPABASE_URL+'/storage/v1/object/finance-documents/'+path;
  return new Promise((resolve,reject)=>{
    const xhr=new XMLHttpRequest();
    const cancelBtn=$(cancelId);
    activeUploadXhr=xhr;cancelBtn?.classList.remove('hidden');
    function finish(){if(activeUploadXhr===xhr){activeUploadXhr=null;cancelBtn?.classList.add('hidden');}}
    function fail(code,message){finish();const error=new Error(message);error.code=code;error.statusCode=xhr.status||undefined;reject(error)}
    xhr.upload.onprogress=e=>{
      if(e.lengthComputable&&e.total>0)onProgress(e.loaded,e.total);
    };
    xhr.onload=()=>{
      if(xhr.status>=200&&xhr.status<300){finish();resolve();return;}
      let body={};try{body=JSON.parse(xhr.responseText)}catch{}
      fail(String(body.statusCode||xhr.status),String(body.message||body.error||'Storage rejected upload'));
    };
    xhr.onerror=()=>fail('UPLOAD_NETWORK','Storage network error');
    xhr.ontimeout=()=>fail('UPLOAD_TIMEOUT','Storage upload timeout');
    xhr.onabort=()=>fail('UPLOAD_CANCELLED','Upload cancelled by user');
    try{
      xhr.open('POST',endpoint,true);
      xhr.timeout=180000;
      xhr.setRequestHeader('apikey',SUPABASE_PUBLISHABLE_KEY);
      xhr.setRequestHeader('Authorization','Bearer '+session.access_token);
      xhr.setRequestHeader('Content-Type',mime);
      xhr.setRequestHeader('x-upsert','false');
      xhr.setRequestHeader('Cache-Control','no-cache');
      xhr.send(bytes);
    }catch(error){finish();reject(error)}
  });
}
for(const id of ['cancelUpload','inlineCancelUpload'])$(id).onclick=()=>{if(activeUploadXhr)activeUploadXhr.abort()};
async function verifyFile(file){
  if(file.size<1)throw new Error('Файл пустой.');
  if(file.size>10485760)throw new Error('Размер файла превышает 10 МБ.');
  if(file.name.length>255)throw new Error('Имя файла слишком длинное (до 255 символов).');
  const bytes=new Uint8Array(await readFileBytes(file.slice(0,1024)));
  const at=(offset,sequence)=>sequence.every((x,i)=>bytes[offset+i]===x);
  let mime=null;
  if(at(0,[0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]))mime='image/png';
  else if(at(0,[0xff,0xd8,0xff]))mime='image/jpeg';
  else if(at(0,[0x52,0x49,0x46,0x46])&&at(8,[0x57,0x45,0x42,0x50]))mime='image/webp';
  else if(at(0,[0x25,0x50,0x44,0x46,0x2d]))mime='application/pdf';
  if(!mime)throw new Error('Неподдерживаемый формат или повреждённый файл. Используйте PDF, JPG, PNG или WebP.');
  return mime;
}
function uploadErrorDetails(error){
  const raw=String(error?.statusCode||error?.status||error?.code||'');
  const code=/^[A-Za-z0-9_ -]{1,40}$/.test(raw)?raw:'';
  const description=String((error?.message||'')+' '+(error?.originalError?.message||'')).toLowerCase();
  if(error?.code==='UPLOAD_CANCELLED')return 'Загрузка отменена пользователем. Проверьте список перед повтором.';
  if(error?.code==='UPLOAD_TIMEOUT')return 'Сервер не подтвердил загрузку за 3 минуты. Попробуйте меньший файл или другую сеть.';
  if(description.includes('timeout')||description.includes('aborted')||error?.name==='TimeoutError'||error?.originalError?.name==='TimeoutError')return 'Сервер не ответил за 45 секунд. Проверьте связь с Supabase.';
  if(description.includes('не удалось прочитать файл'))return 'Файл недоступен для чтения. Сохраните его на устройство.';
  if(code==='403'||code==='401'||code==='42501'||description.includes('row-level security'))return 'Недостаточно прав (RLS или авторизация)'+(code?' · '+code:'');
  if(code==='413'||description.includes('size'))return 'Хранилище отклонило размер файла'+(code?' · '+code:'');
  if(code==='404'||description.includes('bucket not found'))return 'Хранилище не найдено'+(code?' · '+code:'');
  if(code==='409'||code==='23505')return 'Запись уже существует'+(code?' · '+code:'');
  return 'Запрос отклонён или сеть недоступна'+(code?' · '+code:'');
}
const uploadUi={archive:{input:'fileInput',button:'uploadDocs',status:'uploadStatus',progress:'uploadProgress',cancel:'cancelUpload'},inline:{input:'inlineFileInput',button:'inlineUploadDocs',status:'inlineUploadStatus',progress:'inlineUploadProgress',cancel:'inlineCancelUpload'}};
let documentUploadRunning=false;
function onDocumentFilesChanged(ui){
  const files=[...$(ui.input).files];uploadProgress(0,false,ui.progress);uploadStatus(files.length?'Выбрано файлов: '+files.length+' · '+(files.reduce((sum,f)=>sum+f.size,0)/1048576).toFixed(2)+' МБ. Нажмите «Загрузить».':'Файл не выбран.',false,ui.status);
}
for(const mode of Object.keys(uploadUi))$(uploadUi[mode].input).onchange=()=>onDocumentFilesChanged(uploadUi[mode]);
$('uploadDocs').onclick=()=>runDocumentUpload('archive',$('docLink').value);
$('inlineUploadDocs').onclick=()=>runDocumentUpload('inline',inlineDocKey);
async function runDocumentUpload(mode,selectedLink){
  if(!canWrite()||!user||(isManager()&&mode!=='inline'))return;
  const ui=uploadUi[mode],inline=mode==='inline',input=$(ui.input),btn=$(ui.button);
  const status=(text,error=false)=>uploadStatus(text,error,ui.status),progress=(value,visible=true)=>uploadProgress(value,visible,ui.progress);
  if(busy||documentUploadRunning){status('Дождитесь окончания текущего запроса.');return}
  const files=[...input.files];if(!files.length){status('Сначала выберите тестовый файл.',true);return}
  const selectedRecord=getRecord(selectedLink);
  if((selectedLink||inline)&&!selectedRecord){status('Выбранная запись не найдена. Обновите данные.',true);return}
  const link=selectedRecord?{[selectedRecord.kind+'_id']:selectedRecord.id}:{};
  const uid=user.id;documentUploadRunning=true;
  if(inline)setInlineUploadLocked(true);else input.disabled=true;
  btn.disabled=true;btn.textContent='Проверка…';
  let done=0, transferBytes=0, transferMs=0, stage='Проверка формата';progress(null);status('Проверяем размер и формат файла…');
  try{
    const checked=[];
    for(const file of files)checked.push({file,mime:await verifyFile(file)});
    const ok=await withAction(async()=>{
      const bucket=api.storage.from('finance-documents');
      try{
        for(const {file,mime} of checked){
          if(user?.id!==uid||!canWrite())throw Error('NO_MEMBERSHIP');
          stage='Загрузка в Storage';btn.textContent='Загрузка '+(done+1)+' из '+files.length+'…';
          status(stage+' · '+(done+1)+' из '+files.length);
          const id=crypto.randomUUID(),object_path=uid+'/'+id+'.'+allowedFiles[mime];
          // Send raw bytes with explicit MIME, avoiding multipart filename/encoding issues.
          stage='Чтение файла';const bytes=await readFileBytes(file);stage='Загрузка в Storage';
          progress(0);const started=Date.now();
          await uploadWithProgress(object_path,bytes,mime,(sent,total)=>{
            const p=Math.min(100,Math.round(sent*100/total));progress(p);
            const elapsed=Math.round((Date.now()-started)/1000);
            status('Файл '+(done+1)+' из '+files.length+' · '+p+'% · '+(sent/1048576).toFixed(2)+' / '+(total/1048576).toFixed(2)+' МБ · '+elapsed+' сек.'+(p===100?' · ждём подтверждения сервера':' передано'));
          },ui.cancel);
          const confirmedMs=Math.max(1,Date.now()-started);
          progress(100);status('Файл передан. Сохраняем карточку документа…');
          stage='Сохранение карточки документа';
          try{
            if(user?.id!==uid||!canWrite())throw Error('NO_MEMBERSHIP');
            await writeRow('finance_documents','',{id,object_path,original_name:file.name,mime_type:mime,size_bytes:file.size,...link});
          }catch(e){
            if(canManageOperations())await bucket.remove([object_path]);
            throw e;
          }
          done++;transferBytes+=file.size;transferMs+=confirmedMs;
        }
        stage='Обновление списка';input.value='';redrawConfirmed();
        if(!inline){$('docFilter').value=selectedLink||'none';renderDocuments();}
        progress(100);const seconds=transferMs/1000,mbps=transferBytes*8/1000000/Math.max(.001,seconds);
        status('Успешно загружено: '+done+' из '+files.length+'. '+FINANCE_REGION+' · '+(transferBytes/1048576).toFixed(2)+' МиБ · '+seconds.toFixed(1)+' сек. до подтверждения Storage · '+mbps.toFixed(2)+' Мбит/с. Документы сохранены.');toast('Документы загружены');
      }catch(e){
        status(stage+': '+uploadErrorDetails(e)+'. Успешно сохранено: '+done+' из '+files.length+(done?' — при повторе выберите только оставшиеся файлы.':''),true);
        if(done){input.value='';redrawConfirmed();}
        throw e;
      }
    });
    if(!ok&&done){await refresh();}
  }catch(e){status(stage+': '+(e?.message||'не удалось проверить файл'),true);}
  finally{documentUploadRunning=false;if(inline)setInlineUploadLocked(false);else input.disabled=false;btn.disabled=false;btn.textContent='Загрузить в базу';$(ui.cancel).classList.add('hidden');if(done<files.length)progress(0,false);}
}
async function downloadDoc(id){const d=state.documents.find(x=>x.id===id);if(!d||!user)return;await withAction(async()=>{const blob=ensure(await api.storage.from('finance-documents').download(d.object_path));const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=d.original_name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);toast('Документ скачан')})}
async function deleteDoc(id){if(!canManageOperations()||!confirm('Удалить документ?'))return;const d=state.documents.find(x=>x.id===id);if(!d)return;await withAction(async()=>{ensure(await api.storage.from('finance-documents').remove([d.object_path]));await removeRow('finance_documents',id);redrawConfirmed();renderInlineDocs();toast('Документ удалён')})}
async function loadAudit(){
  if(!isAdmin())return;
  await withAction(async()=>{const rows=ensure(await api.from('finance_audit_log').select('table_name,operation,happened_at,row_key').order('id',{ascending:false}).limit(30));$('auditRows').innerHTML=rows.map(r=>'<div class="docrow"><span>'+esc(({finance_transactions:'Операции',finance_deals:'Сделки',finance_bonuses:'Бонус',finance_settings:'Настройки',finance_documents:'Документы',finance_members:'Сотрудники',finance_accounts:'Денежные счета',finance_planned_payments:'Платёжный календарь',finance_budgets:'Бюджет',finance_transfers:'Переводы',finance_import_review:'Сверка журнала'})[r.table_name]||r.table_name)+' · '+esc(({INSERT:'Создание',UPDATE:'Изменение',DELETE:'Удаление'})[r.operation])+'</span><small>'+esc(new Date(r.happened_at).toLocaleString('ru-RU'))+'</small></div>').join('')||'Нет изменений';toast('Журнал обновлён')});
}
function toast(t){let e=document.getElementById('toast');e.textContent=t;e.classList.add('show');setTimeout(()=>e.classList.remove('show'),2400)}
const mobileViewport=window.matchMedia('(max-width: 760px), (max-width: 1000px) and (pointer: coarse)');
function syncMobileNavigation(page){
 const tabs=[...document.querySelectorAll('.mobile-tab[data-page]')],direct=tabs.some(t=>t.dataset.page===page&&canAccessPage(page));
 for(const tab of tabs){const active=tab.dataset.page===page;tab.classList.toggle('active',active);if(active)tab.setAttribute('aria-current','page');else tab.removeAttribute('aria-current')}
 $('mobileMore').classList.toggle('active',!direct);
}
function closeMobileMenu(restoreFocus=false){
 const side=$('sidebar'),wasOpen=side.classList.contains('open');side.classList.remove('open');
 $('menuBtn').setAttribute('aria-expanded','false');$('mobileMore').setAttribute('aria-expanded','false');
 if(user&&role&&!$('appShell').classList.contains('opening'))side.inert=mobileViewport.matches;
 if(restoreFocus&&wasOpen&&mobileViewport.matches)$('menuBtn').focus({preventScroll:true});
}
function toggleMobileMenu(){
 if(!user||!role||$('appShell').classList.contains('opening'))return;
 const side=$('sidebar');if(side.classList.contains('open')){closeMobileMenu(true);return}
 side.inert=false;side.classList.add('open');$('menuBtn').setAttribute('aria-expanded','true');$('mobileMore').setAttribute('aria-expanded','true');$('mobileDrawerClose').focus({preventScroll:true});
}
function syncMobileFilterButton(type){
 const bar=$(type+'Filterbar'),btn=$(type+'FilterToggle');if(!bar||!btn)return;
 let count=($(type+'From').value||$(type+'To').value)?1:0;
 if(type==='dds')for(const id of ['movementAccount','ddsClass','ddsSide'])if($(id).value&&$(id).value!=='all')count++;
 const open=bar.classList.contains('filters-open');btn.setAttribute('aria-expanded',String(open));btn.textContent=(open?'Свернуть':'Фильтры')+(count?' · '+count:'');btn.classList.toggle('has-filters',count>0);
}
function toggleMobileFilters(type){const bar=$(type+'Filterbar');if(!bar)return;bar.classList.toggle('filters-open');syncMobileFilterButton(type);}
function labelMobileTable(table){
 const headers=Array.from(table.tHead?.rows[0]?.cells||[],th=>th.textContent.trim());
 if(!headers.length)return;
 for(const body of table.tBodies)for(const row of body.rows){
  const cells=Array.from(row.cells),span=cells.length===1&&cells[0].colSpan>1;
  row.classList.toggle('mobile-span-row',span);
  if(span)continue;
  cells.forEach((cell,index)=>{
   const label=headers[index]||'';cell.dataset.mobileLabel=label;
   cell.dataset.mobileAction=/^ДЕЙСТВИ/i.test(label)?'true':'false';
   cell.dataset.mobileEmpty=cell.textContent.trim()==='—'?'true':'false';
  });
 }
}
function initMobileTables(){
 for(const table of document.querySelectorAll('.main .tablewrap table')){
  table.classList.add('mobile-table');labelMobileTable(table);
  if(typeof MutationObserver!=='undefined'){
   const observer=new MutationObserver(()=>labelMobileTable(table));
   for(const body of table.tBodies)observer.observe(body,{childList:true});
  }
 }
}
function go(page){if(!canAccessPage(page))return;
 const sequence=++navigation54;
 if(user&&deferred54.has(page))return openExtra54(page,sequence);
 renderSection54(page);if(user)sessionStore.setItem(FINANCE_PAGE_KEY,JSON.stringify({uid:user.id,page}));document.querySelectorAll('.section').forEach(x=>x.classList.remove('active'));document.getElementById('page-'+page).classList.add('active');document.querySelectorAll('.navbtn').forEach(x=>x.classList.toggle('active',x.dataset.page===page&&!x.dataset.strategyLink));document.getElementById('crumb').textContent=document.querySelector('[data-page="'+page+'"]').textContent.trim();syncMobileNavigation(page);closeMobileMenu();if(mobileViewport.matches)window.scrollTo(0,0);if(page==='team')loadTeam();if(page==='strategy')strategyTab(isManager()?'fixed':'growth')}
function esc(s){return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function txDateTitle(date){
  const value=new Date(date+'T12:00:00');
  if(!Number.isFinite(value.getTime()))return date||'Дата не указана';
  return value.toLocaleDateString('ru-RU',{day:'numeric',month:'long',year:'numeric',weekday:'long'});
}
function txDayGroups(list){
  const groups=new Map();
  for(const item of list){if(!groups.has(item.date))groups.set(item.date,[]);groups.get(item.date).push(item)}
  return [...groups.entries()].sort((a,b)=>b[0].localeCompare(a[0]));
}
function txCashTotal(list){return roundMoney(list.reduce((total,x)=>total+Number(x.amount||0),0))}
function txDailyRows(type,list){
  if(!list.length)return '<tr><td colspan="6" class="empty">Нет операций за выбранный период</td></tr>';
  return txDayGroups(list).map(([date,items])=>{
    const amount=txCashTotal(items),result=roundMoney(sum(items)),label=type==='income'?'Доходы':'Расходы',allLabel=label+' за день';
    const totals='<span>'+allLabel+': <b>'+money(amount)+'</b></span>'+(items.some(x=>x.cash_only)?'<span>'+label+': <b>'+money(result)+'</b></span>':'');
    return '<tr class="tx-day-row"><td colspan="6"><div class="tx-day-heading"><div class="tx-day-title"><strong>'+esc(txDateTitle(date))+'</strong><span>'+items.length+' оп.</span></div><div class="tx-day-totals '+(type==='income'?'positive':'')+'">'+totals+'</div></div></td></tr>'+txRows(items);
  }).join('');
}
function renderTx(type){
  const from=$(type+'From').value,to=$(type+'To').value,search=$(type+'Search').value.trim().toLowerCase();
  const invalid=from&&to&&from>to;
  const list=invalid?[]:state.transactions.filter(x=>x.type===type&&!x.cash_only&&(!from||x.date>=from)&&(!to||x.date<=to)&&(!search||(x.name+' '+x.category+' '+(x.party||'')).toLowerCase().includes(search))).sort((a,b)=>b.date.localeCompare(a.date));
  $(type+'Rows').innerHTML=invalid?'<tr><td colspan="6" class="empty">Дата начала должна быть не позже даты окончания</td></tr>':txDailyRows(type,list);
  const result=roundMoney(sum(list)),amount=txCashTotal(list),label=type==='income'?'Доход компании':'Учтённые расходы',allLabel=type==='income'?'Всего поступлений':'Всего выплат';
  $(type+'Total').textContent=invalid?'Проверьте диапазон дат':label+': '+money(result)+(list.some(x=>x.cash_only)?' · '+allLabel+': '+money(amount):'')+' · '+list.length+' оп.';
  syncMobileFilterButton(type);
  if(type==='expense'){
    $('expAll').textContent=money(result);
    $('expMarketing').textContent=money(sum(list.filter(x=>x.category==='Маркетинг и реклама')));
    $('expFixed').textContent=money(sum(list.filter(x=>x.expense_kind==='fixed'||x.category==='Постоянные')));
    $('expUnexpected').textContent=money(sum(list.filter(x=>x.expense_kind==='unexpected'||x.category==='Непредвиденные')));
  }
}
function setTxPeriod(type,period){
 const now=today(),d=new Date(now+'T12:00:00'),format=x=>[x.getFullYear(),String(x.getMonth()+1).padStart(2,'0'),String(x.getDate()).padStart(2,'0')].join('-');
 let from='',to='';
 if(period==='today')from=to=now;
 if(period==='month'){from=now.slice(0,7)+'-01';to=format(new Date(d.getFullYear(),d.getMonth()+1,0))}
 if(period==='lastmonth'){from=format(new Date(d.getFullYear(),d.getMonth()-1,1));to=format(new Date(d.getFullYear(),d.getMonth(),0))}
 $(type+'From').value=from;$(type+'To').value=to;$(type+'Period').value=period;if(type==='dds')renderDds();else renderTx(type);
}
for(const type of ['income','expense','dds']){
  $(type+'Period').onchange=()=>{const period=$(type+'Period').value;if(period!=='custom')setTxPeriod(type,period)};
  for(const field of ['From','To'])$(type+field).onchange=()=>{$(type+'Period').value='custom';if(type==='dds')renderDds();else renderTx(type)};
}
const tableRender54={income:()=>renderTx('income'),expenses:()=>renderTx('expense'),deals:renderDeals,bonus:renderBonus};
const dirtyTables54=new Set();
function renderSection54(page){
 if(!dirtyTables54.has(page))return;
 tableRender54[page]();dirtyTables54.delete(page)
}
function render(){let ins=state.transactions.filter(x=>x.type==='income'&&!x.cash_only),outs=state.transactions.filter(x=>x.type==='expense'&&!x.cash_only),a=sum(ins),b=sum(outs);document.getElementById('statIncome').textContent=money(a);document.getElementById('statExpense').textContent=money(b);document.getElementById('statProfit').textContent=money(a-b);document.getElementById('statCount').textContent=state.transactions.length;document.getElementById('recentRows').innerHTML=state.transactions.slice().sort((a,b)=>b.date.localeCompare(a.date)).slice(0,6).map(x=>'<tr><td><b>'+esc(x.name)+'</b></td><td>'+esc(x.category)+'</td><td>'+esc(x.date)+'</td><td>'+(x.type==='income'?'+':'−')+money(x.amount)+'</td><td><span class="tag">'+(x.cash_only?'Движение денег':x.type==='income'?'Поступление':'Учтено')+'</span></td><td>'+docCell('transaction',x.id)+'</td></tr>').join('')||'<tr><td colspan="6" class="empty">Добавьте первую операцию</td></tr>';for(const page of Object.keys(tableRender54)){
   dirtyTables54.add(page);
   if(!user||!role||$('page-'+page).classList.contains('active'))renderSection54(page);
   else $(page==='expenses'?'expenseRows':page==='deals'?'dealRows':page+'Rows').replaceChildren();
 }
 let cats=[...new Set(outs.map(x=>x.category))];document.getElementById('expenseBreakdown').innerHTML=cats.length?cats.map(c=>{let v=sum(outs.filter(x=>x.category===c));return '<div style="margin:13px 0"><div style="display:flex;justify-content:space-between;margin-bottom:6px"><span>'+esc(c)+'</span><b>'+money(v)+'</b></div><div class="progress"><span style="width:'+Math.min(100,v/Math.max(1,b)*100)+'%"></span></div></div>'}).join(''):'<div class="empty">Пока нет расходов</div>';let months=[];for(let i=5;i>=0;i--){let d=new Date();d.setMonth(d.getMonth()-i);let m=d.getMonth(),y=d.getFullYear();let f=state.transactions.filter(x=>{let z=new Date(x.date+'T12:00:00');return z.getMonth()===m&&z.getFullYear()===y});months.push({label:d.toLocaleDateString('ru-RU',{month:'short'}),inc:sum(f.filter(x=>x.type==='income')),out:sum(f.filter(x=>x.type==='expense'))})}let max=Math.max(1,...months.flatMap(x=>[x.inc,x.out]));document.getElementById('chart').innerHTML=months.map(m=>'<div class="barcol"><div class="barpair"><div class="bar in" style="height:'+Math.max(3,m.inc/max*130)+'px"></div><div class="bar out" style="height:'+Math.max(3,m.out/max*130)+'px"></div></div><span class="barlabel">'+m.label+'</span></div>').join('');document.getElementById('capitalTotal').textContent=money(state.capital);document.getElementById('capitalInput').value=state.capital||'';let active=activeFundingPrincipal();document.getElementById('capitalActive').textContent=money(active);document.getElementById('capitalFree').textContent=money(state.capital-active);document.getElementById('capitalIncome').textContent=money(expectedCompanyIncome().total);renderTaxOverview();calc();renderPlanning()}
function calc(){let p=Number(document.getElementById('calcPrice')?.value)||0,r=Number(document.getElementById('calcRate')?.value)||0,a=Number(document.getElementById('calcBonusAmount')?.value)||0,b=Number(document.getElementById('calcBonusRate')?.value)||0;document.getElementById('calcCommission').textContent=money(p*r/100);document.getElementById('calcBonusReturn').textContent=money(a*(1+b/100))}
function exportCSV(){let rows=[['Тип','Дата','Название','Категория','Сумма RUB','Контрагент','Счёт','Направление','Источник','Влияние на прибыль'],...state.transactions.map(x=>[x.type,x.date,x.name,x.category,x.amount,x.party||'',accountName(x.account_id),directionLabels[categoryDirection(x)],x.source_mode||'ручная',x.cash_only?'Только движение денег':'Доход/расход'])];let csv='\ufeff'+rows.map(r=>r.map(v=>'"'+csvSafe(v).replace(/"/g,'""')+'"').join(';')).join('\n');let a=document.createElement('a');a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));a.download='maklerhub-finance.csv';a.click();URL.revokeObjectURL(a.href)}
function downloadBackup(){let a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(state,null,2)],{type:'application/json'}));a.download='maklerhub-finance-backup.json';a.click();URL.revokeObjectURL(a.href)}
document.querySelectorAll('.navbtn').forEach(b=>b.addEventListener('click',()=>{go(b.dataset.page);if(b.dataset.strategyLink)strategyTab(b.dataset.strategyLink);else if(b.dataset.page==='strategy')strategyTab('growth')}));
$('menuBtn').onclick=toggleMobileMenu;$('mobileMore').onclick=toggleMobileMenu;
$('mobileDrawerClose').onclick=() => closeMobileMenu(true);$('mobileScrim').onclick=() => closeMobileMenu(true);
document.querySelectorAll('.mobile-tab[data-page]').forEach(b=>b.addEventListener('click',()=>go(b.dataset.page)));
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&$('sidebar').classList.contains('open'))closeMobileMenu(true)});
mobileViewport.addEventListener?.('change',()=>closeMobileMenu());
$('refreshBtn').onclick=refresh;$('logoutBtn').onclick=logout;

// Read-only latency sample, measured in the employee's own browser (includes server work).
async function testConnection(){
  if(!user||busy)return;
  const target=$('connectionResult');const button=$('connectionTest');
  const samples=[];button.disabled=true;target.textContent='Проверяем соединение (3 запроса)…';
  try{
    await withAction(async()=>{
      try{
        for(let i=0;i<3;i++){
          const started=performance.now();
          ensure(await api.from('finance_settings').select('id').eq('id',1).single());
          samples.push(Math.round(performance.now()-started));
          target.textContent='Замер '+(i+1)+' из 3: '+samples.join(' / ')+' мс';
        }
        const median=[...samples].sort((a,b)=>a-b)[1];
        target.textContent='Регион: '+(typeof FINANCE_REGION==='string'?FINANCE_REGION:'Франкфурт')+' · Время ответа базы: '+median+' мс (медиана). Отдельные замеры: '+samples.join(' / ')+' мс. Это время запроса к базе, а не только сетевой ping.';
      }catch(e){target.textContent='Не удалось закончить замер. '+friendly(e);throw e}
    });
  }finally{button.disabled=false;}
}
if($('connectionTest'))$('connectionTest').onclick=testConnection;

// Invitation-only registration. Links use the fragment (not sent with normal page requests).
const TEAM_EDGE=SUPABASE_URL+'/functions/v1/finance-register';
const TEST_EMAIL=/^[a-z0-9][a-z0-9._+-]{0,63}@maklerhub[.]example$/;
const INVITE_TOKEN=/^[a-f0-9]{64}$/;
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const roleNames={admin:'Руководитель',manager:'Менеджер',accountant:'Бухгалтер',employee:'Сотрудник'};
const inviteStatuses={pending:'Ожидает регистрации',processing:'Регистрация начата',used:'Использовано',expired:'Истекло',revoked:'Отозвано'};
let registrationToken='',teamReady=false,teamSequence=0,teamAccess=[],pendingInvite=null;
function setRegistrationMode(enabled){
  $('loginForm').classList.toggle('hidden',enabled);
  $('registerForm').classList.toggle('hidden',!enabled);
  $('authHeading').textContent=enabled?'Регистрация сотрудника':'Вход в финансовую систему';
  $('authSubtitle').textContent=enabled?'Создайте пароль для тестовой учётной записи по приглашению руководителя.':'Доступ только для приглашённых участников тестовой команды.';
  if(!enabled){$('registerPassword').value='';$('registerConfirm').value='';$('registerEmail').value='';}
}
function removeInviteFragment(){
  registrationToken='';
  if(location.hash.startsWith('#invite=')){const u=new URL(location.href);u.hash='';history.replaceState(null,'',u);}
}
function openInvitationFromUrl(){
  if(!location.hash.startsWith('#invite='))return;
  const token=location.hash.slice(8);
  if(!INVITE_TOKEN.test(token)){removeInviteFragment();$('loginError').textContent='Ссылка приглашения некорректна. Попросите руководителя создать новую.';return;}
  registrationToken=token;setRegistrationMode(true);
}
$('registerBack').onclick=()=>{if($('registerButton').disabled)return;removeInviteFragment();setRegistrationMode(false);$('loginError').textContent='';};
// This endpoint authenticates by invitation token, not by a JWT or public API key.
// A CORS-simple HTTPS request avoids a separate preflight round trip; no secrets in URLs.
// Retry only when the response is unconfirmed, using the exact same invitation.
async function registrationFetch(method,body,ms=30000){
  let lastError;
  const attempts=method==='POST'?2:1;
  for(let attempt=0;attempt<attempts;attempt++){
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),ms);
    try{
      const response=await fetch(TEAM_EDGE,{method,headers:body?{'Content-Type':'text/plain;charset=UTF-8'}:{},...(body?{body:JSON.stringify(body)}:{}),credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',signal:controller.signal});
      const data=await response.json().catch(()=>null);
      if(response.status===401||(response.status===403&&data?.code!=='origin')){
        const alternative=await fetch(TEAM_EDGE,{method,headers:{apikey:SUPABASE_PUBLISHABLE_KEY,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),credentials:'omit',referrerPolicy:'no-referrer',signal:controller.signal});
        let altData;try{altData=await alternative.json()}catch{altData={};}
        if(altData&&!(alternative.status>=500&&attempt+1<attempts))return {ok:alternative.ok,status:alternative.status,data:altData};
      }else if(data&&!(response.status>=500&&attempt+1<attempts))return {ok:response.ok,status:response.status,data};
      lastError=new Error('Registration server response not confirmed');
    }catch(e){lastError=e}
    finally{clearTimeout(timer)}
  }
  throw lastError||new Error('Connection unavailable');
}
$('registerForm').onsubmit=async e=>{
  e.preventDefault();
  const button=$('registerButton');if(button.disabled||!INVITE_TOKEN.test(registrationToken))return;
  const email=$('registerEmail').value.trim().toLowerCase(),password=$('registerPassword').value;
  if(!TEST_EMAIL.test(email)){$('loginError').textContent='Введите тестовый логин в домене @maklerhub.example, указанный в приглашении.';return}
  if(password!==$('registerConfirm').value){$('loginError').textContent='Пароли не совпадают.';return}
  if(password.length<12||new TextEncoder().encode(password).length>72||!password.trim()){$('loginError').textContent='Пароль должен содержать от 12 символов и не более 72 байт.';return}
  button.disabled=true;$('registerBack').disabled=true;$('loginError').textContent='Создаём аккаунт…';
  try{
    const r=await registrationFetch('POST',{token:registrationToken,email,password});
    if(r.ok&&r.data.ok===true){
      removeInviteFragment();setRegistrationMode(false);$('loginEmail').value=email;
      await signInFinance(email,password,true);return;
    }
    const messages={processing:'Регистрация по этой ссылке уже выполняется. Подождите и попробуйте войти с указанным паролем. Если аккаунт ещё не появился, повторите попытку по этой же ссылке.',invite_invalid:'Ссылка недействительна, использована, отозвана или логин не совпадает. Обратитесь к руководителю.',invalid:'Проверьте логин и требования к паролю.',create_failed:'Аккаунт не удалось создать. Возможно, логин уже существует. Обратитесь к руководителю.',uncertain:'Ответ сервера не подтверждён. Попробуйте войти с новым паролем; если не получится, обратитесь к руководителю.',server:'Серверная часть регистрации пока недоступна. Обратитесь к руководителю.',not_configured:'Серверная часть ещё не настроена.'};
    $('loginError').textContent=messages[r.data.code]||'Регистрация пока недоступна. Обратитесь к руководителю.';
  }catch{$('loginError').textContent='Связь с сервером прервалась. Попробуйте войти с новым паролем. Если вход не работает, повторите регистрацию по этой же ссылке — она не создаст два аккаунта.'}
  finally{button.disabled=false;$('registerBack').disabled=false;$('registerPassword').value='';$('registerConfirm').value='';}
};
function clearTeamView(){
  ++teamSequence;teamReady=false;teamAccess=[];pendingInvite=null;
  $('teamMembers').replaceChildren();$('teamInvites').replaceChildren();
  $('inviteLink').value='';$('inviteLinkBox').classList.add('hidden');$('inviteLinkInfo').textContent='';
  $('inviteMessage').textContent='';$('inviteEmail').value='';$('inviteCreate').disabled=true;
  $('teamWarning').classList.add('hidden');$('teamRefresh').disabled=false;
}
function dateTime(value){try{return value?new Date(value).toLocaleString('ru-RU',{dateStyle:'short',timeStyle:'short'}):'—'}catch{return '—'}}
function renderTeam(data){
  const members=Array.isArray(data?.members)?data.members:[],invites=Array.isArray(data?.invites)?data.invites:[];
  teamAccess=members;
  $('teamMembers').innerHTML=members.filter(x=>UUID.test(x.user_id)).map(x=>{
    const admin=x.protected_admin===true||x.user_id===user?.id||(x.role==='admin'&&x.protected_admin===undefined);
    const roles='<select class="member-role" aria-label="Роль">'+Object.entries(roleNames).map(([k,v])=>'<option value="'+k+'"'+(x.role===k?' selected':'')+'>'+v+'</option>').join('')+'</select>';
    const active='<select class="member-active" aria-label="Доступ"><option value="true"'+(x.active?' selected':'')+'>Активен</option><option value="false"'+(!x.active?' selected':'')+'>Заблокирован</option></select>';
    return '<tr data-member="'+esc(x.user_id)+'"><td><b>'+esc(x.email||x.user_id)+'</b></td><td>'+(admin?esc(roleNames[x.role]||x.role):roles)+'</td><td>'+(admin?'<span class="tag">'+(x.active?'Активен':'Заблокирован')+'</span>':active)+'</td><td>'+(admin?'—':'<button class="btn" type="button" data-save-member>Сохранить</button>')+'</td></tr>';
  }).join('')||'<tr><td colspan="4" class="empty">Учётных записей нет</td></tr>';
  $('teamInvites').innerHTML=invites.filter(x=>UUID.test(x.id)).map(x=>'<tr><td>'+esc(x.email)+'</td><td>'+esc(roleNames[x.role]||x.role)+'</td><td>'+esc(dateTime(x.expires_at))+'</td><td><span class="tag '+(['revoked','expired'].includes(x.status)?'red':x.status==='processing'?'warn':'')+'">'+esc(inviteStatuses[x.status]||x.status)+'</span></td><td>'+(['pending','processing','expired'].includes(x.status)?'<button type="button" class="btn" data-revoke-invite="'+esc(x.id)+'">Отозвать</button>':'—')+'</td></tr>').join('')||'<tr><td colspan="5" class="empty">Приглашений пока нет</td></tr>';
}
function setTeamWarning(message){
  $('teamWarning').textContent=message;$('teamWarning').classList.toggle('hidden',!message);
}
// A bounded, authenticated request uses only the public key and user's JWT.
// DB authorizes the actual role. Retry safe reads/idempotent invitation creation only.
async function teamRpc(name,payload={},attempts=2){
  let last={data:null,error:{code:'TEAM_NETWORK'}};
  for(let attempt=0;attempt<attempts;attempt++){
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),18000);
    try{
      const session=await api.auth.getSession();
      if(session.error||!session.data?.session?.access_token)return {data:null,error:{code:'TEAM_AUTH'}};
      const response=await fetch(SUPABASE_URL+'/rest/v1/rpc/'+name,{method:'POST',headers:{'apikey':SUPABASE_PUBLISHABLE_KEY,'Authorization':'Bearer '+session.data.session.access_token,'Content-Type':'application/json'},body:JSON.stringify(payload),cache:'no-store',signal:controller.signal,referrerPolicy:'no-referrer'});
      const data=await response.json().catch(()=>null);
      if(response.ok&&data!==null)return {data,error:null};
      if(!response.ok&&![429,502,503,504].includes(response.status))return {data:null,error:{code:data?.code||(response.status===401?'TEAM_AUTH':'TEAM_HTTP_'+response.status)}};
      last={data:null,error:{code:'TEAM_NETWORK'}};
    }catch{last={data:null,error:{code:'TEAM_NETWORK'}}}
    finally{clearTimeout(timer)}
  }
  return last;
}
async function checkRegistrationReady(){
  for(let attempt=0;attempt<2;attempt++){
    try{const r=await registrationFetch('GET',null,15000);if(r.ok&&r.data.ready===true)return true;}catch{}
  }
  return false;
}
const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
async function makePendingInvite(email,role){
  if(pendingInvite?.email===email&&pendingInvite?.role===role)return pendingInvite;
  const token=hex(crypto.getRandomValues(new Uint8Array(32)));
  const hash=hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))));
  pendingInvite={email,role,token,hash};return pendingInvite;
}
function teamErrorText(error){
  const c=error?.code||'';
  if(c==='42501'||c==='TEAM_HTTP_403')return 'Нет прав на управление командой.';
  if(c==='TEAM_AUTH'||c==='PGRST301'||c==='TEAM_HTTP_401')return 'Сеанс не подтверждён. Выйдите и войдите снова.';
  if(c==='PGRST202'||c==='42883')return 'Серверный модуль команды ещё не доступен через API. Обновите страницу.';
  if(c==='TEAM_NETWORK')return 'Не удалось получить ответ от сервера. Проверьте соединение и нажмите «Обновить».';
  return 'Сервер не смог обработать запрос. Повторите позже.';
}
async function loadTeam(){
  if(!isAdmin()||!user||busy)return;
  const sequence=++teamSequence,uid=user.id;teamReady=false;$('inviteCreate').disabled=true;$('teamRefresh').disabled=true;
  setTeamWarning('Проверяем доступность регистрации…');
  const current=()=>sequence===teamSequence&&user?.id===uid&&isAdmin();
  try{
    const [team,edgeReady]=await Promise.all([teamRpc('finance_team_list'),checkRegistrationReady()]);
    if(!current())return;
    if(team.error){
      if(!teamAccess.length){
        $('teamMembers').innerHTML='<tr><td colspan="4" class="empty">Список пока недоступен</td></tr>';
        $('teamInvites').innerHTML='<tr><td colspan="5" class="empty">Приглашения пока недоступны</td></tr>';
      }
      setTeamWarning(teamErrorText(team.error)+(teamAccess.length?' Показан последний полученный список.':''));
      return;
    }
    renderTeam(team.data);
    teamReady=edgeReady;
    setTeamWarning(teamReady?'':'Не удалось проверить связь с сервером регистрации. Нажмите «Обновить».');
    $('inviteCreate').disabled=!teamReady;
  }catch{if(current())setTeamWarning('Не удалось получить список команды. Проверьте соединение.')}
  finally{if(current())$('teamRefresh').disabled=false;}
}
$('teamRefresh').onclick=loadTeam;
$('inviteForm').onsubmit=async e=>{
  e.preventDefault();
  if(!isAdmin()||!teamReady||busy)return;
  const email=$('inviteEmail').value.trim().toLowerCase(),role=$('inviteRole').value;
  if(!TEST_EMAIL.test(email)){$('inviteMessage').textContent='Используйте вымышленный логин @maklerhub.example.';return}
  if(!['admin','accountant','employee','manager'].includes(role))return;
  if(role==='admin'&&!confirm('Руководитель получит полный доступ ко всем данным и управлению сотрудниками. Создать приглашение?'))return;
  $('inviteCreate').disabled=true;$('inviteMessage').textContent='Создаём приглашение…';
  let succeeded=false;
  await withAction(async()=>{
    const attempt=await makePendingInvite(email,role);
    const r=await teamRpc('finance_team_issue_v2',{p_email:email,p_role:role,p_token_hash:attempt.hash});
    if(r.error){
      if(r.error.code==='23505'){$('inviteMessage').textContent='Этот логин уже зарегистрирован или для него существует другое действующее приглашение. Обновите список и при необходимости отзовите старую ссылку.';pendingInvite=null;}
      else if(r.error.code==='TEAM_NETWORK')$('inviteMessage').textContent='Ответ не получен. Нажмите «Создать приглашение» ещё раз с тем же логином и ролью — повтор не создаст дубль.';
      else $('inviteMessage').textContent=teamErrorText(r.error);
      return;
    }
    const invite=r.data;
    if(!invite?.id||invite.email!==email||invite.role!==role)throw new Error('Invitation response invalid');
    $('inviteLink').value='https://finance.maklerhub.ru/#invite='+attempt.token;
    $('inviteLinkInfo').textContent='Логин: '+invite.email+' · '+roleNames[invite.role]+' · до '+dateTime(invite.expires_at);
    $('inviteLinkBox').classList.remove('hidden');$('inviteMessage').textContent='Приглашение создано.';
    $('inviteEmail').value='';pendingInvite=null;succeeded=true;toast('Приглашение создано');
  });
  if(isAdmin()&&succeeded)await loadTeam();else if(isAdmin())$('inviteCreate').disabled=!teamReady;
};
$('inviteCopy').onclick=async()=>{
  const value=$('inviteLink').value;if(!value||!isAdmin())return;
  try{await navigator.clipboard.writeText(value);toast('Ссылка скопирована')}catch{$('inviteLink').focus();$('inviteLink').select();toast('Выделена ссылка — скопируйте её вручную')}
};
$('teamMembers').onclick=async e=>{
  const button=e.target.closest('[data-save-member]');if(!button||!isAdmin()||busy)return;
  const row=button.closest('[data-member]'),id=row?.dataset.member;
  if(!UUID.test(id||''))return;
  const prev=teamAccess.find(x=>x.user_id===id);
  if(!prev||prev.protected_admin===true||prev.user_id===user?.id||(prev.role==='admin'&&prev.protected_admin===undefined))return;
  const role=row.querySelector('.member-role').value,active=row.querySelector('.member-active').value==='true';
  if(role==='admin'&&prev.role!=='admin'&&!confirm('Предоставить сотруднику полный доступ руководителя, включая управление сотрудниками?'))return;
  if(!active&&prev.active&&!confirm('Заблокировать доступ этого сотрудника к финансовой системе?'))return;
  button.disabled=true;
  await withAction(async()=>{
    const saved=ensure(await api.rpc('finance_team_update_member',{p_user_id:id,p_role:role,p_active:active}));
    if(saved!==true)throw new Error('Member not updated');
    toast('Доступ сотрудника обновлён');
  });
  if(isAdmin())await loadTeam();
};
$('teamInvites').onclick=async e=>{
  const button=e.target.closest('[data-revoke-invite]');if(!button||!isAdmin()||busy)return;
  const id=button.dataset.revokeInvite;if(!UUID.test(id||'')||!confirm('Отозвать приглашение? Ссылка перестанет работать.'))return;
  button.disabled=true;
  await withAction(async()=>{
    const ok=ensure(await api.rpc('finance_team_revoke',{p_id:id}));if(ok!==true)throw new Error('Invitation not revoked');
    // Hide any link after revocation to avoid forwarding a stale link.
    $('inviteLink').value='';$('inviteLinkBox').classList.add('hidden');toast('Приглашение отозвано');
  });
  if(isAdmin())await loadTeam();
};


// Treasury, calendar, budgeting and receipt recognition — authenticated shared data.
const directionLabels={general:'Общее',commission:'Сделки и комиссии',bonus:'Программа «Бонус»'};
const accountKinds={bank:'Расчётный счёт',cash:'Касса / наличные',other:'Другой счёт'};
const dirOptions=Object.entries(directionLabels);
const treasuryRecord=(kind,id)=>(kind==='deal'?state.deals:state.bonuses).find(x=>x.id===id);
function accountName(id){if(!id)return 'Без счёта';const a=state.accounts.find(x=>x.id===id);return a?a.name+(a.active?'':' (архив)'):'Счёт не найден'}
function orderedAccounts(selected=''){
 const priority=a=>a.active&&a.kind==='cash'?(a.name.trim().toLocaleLowerCase('ru-RU')==='наличные'?0:1):2;
 return state.accounts.filter(a=>a.active||a.id===selected).slice().sort((a,b)=>priority(a)-priority(b));
}
function defaultCashAccountId(){return orderedAccounts().find(a=>a.active&&a.kind==='cash')?.id||''}
function accountOptions(includeBlank=true,selected=''){
 const rows=orderedAccounts(selected).map(a=>[a.id,a.name+(a.active?'':' (архив)')]);
 return includeBlank?[...rows,['','Без счёта']]:[['','Выберите счёт'],...rows];
}
function fillOptions(el,options,value=''){
  el.replaceChildren(...options.map(([v,t])=>new Option(t,v)));
  if(options.some(([v])=>v===String(value??'')))el.value=String(value??'');
}
function fillAccountSelect(id,value=defaultCashAccountId()){fillOptions($(id),accountOptions(true,value),value)}
function categoryOptions(type,extra){const cats=type==='income'?incomeCats:expenseCats;return [...new Set([...cats,...(extra?[extra]:[])])].map(x=>[x,x])}
function categoryDirection(x){if(x.bonus_operation_id)return 'bonus';if(x.property_bonus_id&&x.type==='income'&&x.category==='Комиссия застройщика')return 'bonus';if(x.category==='Комиссия застройщика'&&x.type==='income')return 'commission';if(x.category==='Доход программы «Бонус»'&&x.type==='income')return 'bonus';if(x.category===TAX_PAYMENT_CATEGORY&&x.type==='expense')return 'general';return ['commission','bonus'].includes(x.direction)?x.direction:'general'}
function receiptIncome(kind,id){return state.transactions.find(x=>x[kind==='deal'?'source_deal_id':'source_bonus_id']===id)}
function fundingPrincipal(kind,x){return Number(kind==='deal'?x.advance:x.amount)||0}
function fundingMargin(kind,x){return Number(kind==='deal'?x.fee:x.reward)||0}
function fundingTotal(kind,x){return roundMoney(fundingPrincipal(kind,x)+fundingMargin(kind,x))}
function cashMovements(){
 const rows=[];
 for(const x of state.transactions)rows.push({id:x.id,kind:'transaction',date:x.date,account:x.account_id,label:x.name,value:(x.type==='income'?1:-1)*Number(x.amount),classification:x.cash_only?'cash':x.type,party:x.party,note:x.note,detail:x.category+(x.cash_only?' · Не влияет на прибыль':'')+(x.bonus_operation_id?' · Бонус: '+(state.bonuses.find(b=>b.id===x.bonus_operation_id)?.name||'Связанная сделка'):'')});
 for(const [kind,arr] of [['deal',state.deals],['bonus',state.bonuses]])for(const x of arr){
  const principal=fundingPrincipal(kind,x);
  if(principal>0)rows.push({id:x.id,kind,date:x.issue_date,account:x.issue_account_id,label:'Выдача: '+x.name,value:-principal,detail:kind==='deal'?'Аванс риелтору':'Финансирование «Бонус»'});
  if(x.status==='Возвращено'&&x.received_at&&principal>0)rows.push({id:x.id,kind,date:x.received_at,account:x.return_account_id,label:'Возврат капитала: '+x.name,value:principal,detail:'Не является доходом'});
 }
 for(const t of state.transfers){
  rows.push({id:t.id,kind:'transfer',date:t.date,account:t.from_account_id,label:'Перевод → '+accountName(t.to_account_id),value:-Number(t.amount),detail:t.note||'Между своими счетами'});
  rows.push({id:t.id,kind:'transfer',date:t.date,account:t.to_account_id,label:'Перевод ← '+accountName(t.from_account_id),value:Number(t.amount),detail:t.note||'Между своими счетами'});
 }
 return rows;
}
function accountBalance(a,moves,date=today()){
 if(a.opening_date>date)return null;
 return roundMoney(Number(a.opening_balance)+moves.filter(x=>x.account===a.id&&x.date>=a.opening_date&&x.date<=date).reduce((s,x)=>s+x.value,0));
}
function actualCash(moves,date=today()){
 const available=state.accounts.filter(a=>a.opening_date<=date);
 return available.length?roundMoney(available.reduce((s,a)=>s+accountBalance(a,moves,date),0)):null;
}
function financialEventLink(x){
 if(x.kind==='property')return '<button type="button" class="finance-link" onclick="openPropertyRecord(\''+esc(x.id)+'\')">'+esc(x.label)+'</button>';
 if(x.kind==='transaction'||x.kind==='deal'||x.kind==='bonus')return '<button type="button" class="finance-link" onclick="openLinkedRecord(\''+x.kind+':'+esc(x.id)+'\')">'+esc(x.label)+'</button>';
 return esc(x.label);
}
function cashAccountingLabel(x){
 if(x.date>today())return '<span class="finance-pill neutral">Будущая дата</span>';
 if(!x.account)return '<span class="finance-pill alert">Без счёта</span>';
 const a=state.accounts.find(v=>v.id===x.account);
 return a&&x.date>=a.opening_date?'<span class="finance-pill">В остатке</span>':'<span class="finance-pill neutral">До начального остатка</span>';
}
function fmtDate(x){if(!x)return 'Без даты';const a=String(x).split('-');return a.length===3?a[2]+'.'+a[1]+'.'+a[0]:x}
function signedMoney(v){return (v>0?'+':v<0?'−':'')+money(Math.abs(v))}
function setMoney(id,v){$(id).textContent=v===null?'—':money(v);$(id).classList.toggle('finance-total-red',v!==null&&v<0)}
function activeFundingPrincipal(){return roundMoney(state.deals.filter(x=>x.status!=='Возвращено'&&x.issue_date<=today()).reduce((s,x)=>s+Number(x.advance),0)+state.bonuses.filter(x=>x.status!=='Возвращено'&&x.issue_date<=today()).reduce((s,x)=>s+Number(x.amount),0))}
function renderAccounts(moves){
 const cash=actualCash(moves),missing=moves.filter(x=>!x.account&&x.date<=today());
 setMoney('accountTotal',cash);$('activeAccountCount').textContent=state.accounts.filter(a=>a.active).length;$('unassignedCount').textContent=missing.length;setMoney('acctInFunding',activeFundingPrincipal());
 $('accountsNote').textContent=!state.accounts.length?'Сначала добавьте счёт и укажите его остаток на начало выбранной даты. Операции без счёта не меняют денежный остаток.':missing.length?'Есть '+missing.length+' движений без счёта. Назначьте счёт в операции или карточке финансирования — текущий остаток пока неполный.':'Остатки рассчитаны по операциям начиная с даты начального остатка каждого счёта. Сверяйте их с выпиской банка или кассой.';
 $('accountRows').innerHTML=state.accounts.map(a=>{
  const balance=accountBalance(a,moves);
  return '<tr><td><b>'+esc(a.name)+'</b> '+(!a.active?'<span class="finance-pill neutral">Архив</span>':'')+'</td><td>'+esc(accountKinds[a.kind]||a.kind)+'</td><td>'+money(a.opening_balance)+'</td><td>'+fmtDate(a.opening_date)+'</td><td class="'+(balance!==null&&balance<0?'finance-total-red':'positive')+'"><b>'+(balance===null?'Будущая дата':money(balance))+'</b></td><td><div class="finance-row-actions"><button class="btn" onclick="filterMovements(\''+esc(a.id)+'\')">Движения</button>'+(canManageOperations()?'<button class="btn" onclick="editAccount(\''+esc(a.id)+'\')">Изменить</button>':'')+'</div></td></tr>';
 }).join('')||'<tr><td colspan="6" class="empty">Добавьте первый денежный счёт</td></tr>';
}
function ddsClass(row){
 if(row.kind==='transfer')return 'transfer';
 if(row.kind==='transaction')return row.classification||'cash';
 return 'cash';
}
const ddsClassLabels={income:'Доход',expense:'Расход',cash:'Только ДДС',transfer:'Перевод между счетами'};
function ddsFiltered(moves=cashMovements()){
 const from=$('ddsFrom').value,to=$('ddsTo').value,search=$('ddsSearch').value.trim().toLowerCase(),account=$('movementAccount').value||'all',kind=$('ddsClass').value,side=$('ddsSide').value;
 const invalid=!!(from&&to&&from>to);
 const list=invalid?[]:moves.filter(x=>(!from||x.date>=from)&&(!to||x.date<=to)&&(account==='all'||(account==='none'?!x.account:x.account===account))&&(kind==='all'||ddsClass(x)===kind)&&(side==='all'||(side==='in'?x.value>0:x.value<0))&&(!search||[x.label,x.detail,accountName(x.account),x.party,x.note].filter(Boolean).join(' ').toLowerCase().includes(search))).sort((a,b)=>String(b.date).localeCompare(String(a.date)));
 return {list,from,to,account,kind,side,invalid};
}
function ddsTotals(list,account){
 const actual=list.filter(x=>x.date<=today()&&(account!=='all'||x.kind!=='transfer'));
 const income=roundMoney(actual.reduce((sum,x)=>sum+Math.max(0,x.value),0)),expense=roundMoney(actual.reduce((sum,x)=>sum+Math.max(0,-x.value),0));
 return {income,expense,net:roundMoney(income-expense)};
}
function ddsRow(x,txMap){
 const type=ddsClass(x),t=x.kind==='transaction'?txMap.get(x.id):null;
 const rowId='finance-row-dds-'+x.kind+'-'+esc(x.id)+(x.kind==='transaction'?'':x.value<0?'-out':'-in');
 const actions=t?transactionActions(t):x.kind==='transfer'&&canWrite()?'<button class="btn" onclick="editTransfer(\''+esc(x.id)+'\')">Изменить</button>'+(canManageOperations()?'<button class="iconbtn" title="Удалить" onclick="deletePlanningRow(\'finance_transfers\',\''+esc(x.id)+'\')">⌫</button>':''):'';
 const label=t?'<b>'+esc(x.label)+'</b>':financialEventLink(x);
 const detail=t?esc(t.category)+(t.party?' · '+esc(t.party):''):esc(x.detail);
 return '<tr id="'+rowId+'"><td>'+label+'<div class="statnote">'+detail+'</div>'+(t?cashDealBadge(t):'')+'</td><td><span class="finance-pill '+(type==='income'?'':type==='expense'?'alert':'neutral')+'">'+ddsClassLabels[type]+'</span></td><td>'+esc(accountName(x.account))+'<div class="statnote">'+cashAccountingLabel(x)+'</div></td><td class="positive">'+(x.value>0?money(x.value):'—')+'</td><td>'+(x.value<0?money(-x.value):'—')+'</td><td>'+(x.kind==='transfer'?'—':docCell(x.kind,x.id))+'</td><td><div class="actions">'+actions+'</div></td></tr>';
}
function renderDds(moves=cashMovements()){
 const selected=$('movementAccount').value||'all';
 fillOptions($('movementAccount'),[['all','Все счета'],['none','Без счёта'],...state.accounts.map(a=>[a.id,a.name])],selected);
 const {list,from,to,account,kind,invalid}=ddsFiltered(moves),totals=ddsTotals(list,account),txMap=new Map(state.transactions.map(t=>[t.id,t]));syncMobileFilterButton('dds');
 const date=to&&to<today()?to:today(),a=state.accounts.find(x=>x.id===account);
 const balance=invalid||account==='none'?null:account==='all'?actualCash(moves,date):a?accountBalance(a,moves,date):null;
 setMoney('ddsIn',invalid?null:totals.income);setMoney('ddsOut',invalid?null:totals.expense);setMoney('ddsNet',invalid?null:totals.net);setMoney('ddsBalance',balance);
 $('ddsInLabel').textContent=account==='all'?'Внешние поступления':'Поступления';$('ddsOutLabel').textContent=account==='all'?'Внешние выплаты':'Выплаты';
 $('ddsBalanceNote').textContent=account==='none'?'Без счёта остаток не рассчитывается':'На '+fmtDate(date)+' · все операции по выбранным счетам';
 const future=list.filter(x=>x.date>today()).length,missing=list.filter(x=>!x.account).length,internal=list.filter(x=>x.kind==='transfer').length;
 $('ddsTotal').textContent=invalid?'Дата начала должна быть не позже даты окончания':list.length+' движений'+(internal?' · внутренних проводок: '+internal:'')+(future?' · будущих записей: '+future:'')+(missing?' · без счёта: '+missing:'');
 $('ddsNote').textContent=(account==='all'?'Внутренние переводы показаны в журнале, но исключены из общих оборотов. ':'Переводы включены в обороты выбранного счёта. ')+'Будущие записи не включены в суммы факта. Остаток учитывает начальный баланс и все движения счёта, независимо от фильтра по типу операции.';
 $('movementRows').innerHTML=invalid?'<tr><td colspan="7" class="empty">Проверьте диапазон дат</td></tr>':list.length?txDayGroups(list).map(([date,items])=>{
  const t=ddsTotals(items,account);
  return '<tr class="tx-day-row"><td colspan="7"><div class="tx-day-heading"><div class="tx-day-title"><strong>'+esc(txDateTitle(date))+'</strong><span>'+items.length+' движ.</span></div><div class="tx-day-totals"><span>Приход: <b>'+money(t.income)+'</b></span><span>Расход: <b>'+money(t.expense)+'</b></span></div></div></td></tr>'+items.map(x=>ddsRow(x,txMap)).join('');
 }).join(''):'<tr><td colspan="7" class="empty">Нет движений по выбранным условиям</td></tr>';
}
function resetDdsFilters(){
 $('ddsSearch').value='';$('ddsClass').value='all';$('ddsSide').value='all';$('movementAccount').value='all';$('ddsFrom').value='';$('ddsTo').value='';$('ddsPeriod').value='all';
}
function filterMovements(id){go('dds');resetDdsFilters();$('movementAccount').value=id;renderDds();$('movementRows').scrollIntoView({behavior:'smooth',block:'center'})}
function exportDds(){
 const {list,invalid}=ddsFiltered();if(invalid)return toast('Проверьте даты');
 const rows=[['Дата','Операция','Категория / комментарий','Учёт','Счёт','Поступление ₽','Выплата ₽','Статус'],...list.map(x=>[x.date,x.label,x.detail,ddsClassLabels[ddsClass(x)],accountName(x.account),x.value>0?x.value:0,x.value<0?-x.value:0,x.date>today()?'Будущая дата':!x.account?'Без счёта':'Записано'])];
 const csv='\ufeff'+rows.map(r=>r.map(v=>'"'+csvSafe(v).replace(/"/g,'""')+'"').join(';')).join('\n'),a=document.createElement('a');a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));a.download='maklerhub-dds.csv';a.click();URL.revokeObjectURL(a.href);
}
function expectedEvents(moves,now=today()){
 const items=propertyCommissionEvents(now);
 for(const [kind,arr] of [['deal',state.deals],['bonus',state.bonuses]])for(const x of arr)if(x.status!=='Возвращено')items.push({id:x.id,kind,date:x.due,account:x.return_account_id,label:'Ожидаемый возврат: '+x.name,value:fundingTotal(kind,x),detail:'Основная сумма '+money(fundingPrincipal(kind,x))+' + доход '+money(fundingMargin(kind,x)),expected:true});
 for(const p of state.planned.filter(p=>p.status==='pending'))items.push({id:p.id,kind:'plan',date:p.due,account:p.account_id,label:p.name,value:(p.type==='income'?1:-1)*Number(p.amount),detail:p.category,expected:true});
 for(const x of moves)if(x.date>now&&x.kind!=='transfer')items.push({...x,detail:'Будущая дата учтённой записи · '+x.detail,expected:false});
 return items;
}
function forecastModel(days,moves,now=today(),options=cfoForecastOptions()){
 const end=addDays(now,days-1),start=actualCash(moves,now),allEvents=[...expectedEvents(moves,now),...cfoFixedEvents(now,days),...cfoInvestorEvents(now,days),...(options.scenario?cfoProjectedEvents(now,days):[])];
 const unscheduled=allEvents.filter(x=>!x.date),overdue=allEvents.filter(x=>x.date&&x.date<now&&x.expected);
 const events=allEvents.filter(x=>x.date&&x.date<=end&&!(options.conservative&&x.expected&&x.value>0&&x.date<now)).map(x=>({...x,effective:x.date<now?now:x.date})).sort((a,b)=>a.effective.localeCompare(b.effective)||a.value-b.value||a.label.localeCompare(b.label));
 const groups=new Map();for(const e of events){if(!groups.has(e.effective))groups.set(e.effective,[]);groups.get(e.effective).push(e)}
 let balance=start,firstGap=start!==null&&start<0?now:null,min=start,minimumDate=now;
 const points=[],daily=[];if(start!==null)points.push({date:now,balance:start});
 for(let n=0;n<days;n++){
  const date=addDays(now,n),rows=groups.get(date)||[],inflow=roundMoney(rows.filter(x=>x.value>0).reduce((s,x)=>s+x.value,0)),outflow=roundMoney(-rows.filter(x=>x.value<0).reduce((s,x)=>s+x.value,0));
  if(balance!==null){balance=roundMoney(balance+inflow-outflow);if(balance<0&&!firstGap)firstGap=date;if(balance<min){min=balance;minimumDate=date}points.push({date,balance})}
  if(rows.length)daily.push({date,rows,inflow,outflow,balance});
 }
 return {start,end,balance,firstGap,min,minimumDate,points,daily,events,unscheduled,overdue,inflow:roundMoney(events.filter(x=>x.value>0).reduce((s,x)=>s+x.value,0)),outflow:roundMoney(-events.filter(x=>x.value<0).reduce((s,x)=>s+x.value,0))};
}
function forecastGraph(f){
 if(f.start===null)return '<div class="empty">Добавьте денежные счета, чтобы построить прогноз остатка</div>';
 const data=f.points.map(x=>x.balance),lo=Math.min(0,...data),hi=Math.max(1,...data),span=Math.max(1,hi-lo),w=620,h=176,p=13;
 const X=i=>p+i*(w-2*p)/Math.max(1,data.length-1),Y=v=>p+(hi-v)*(h-2*p)/span;
 const coords=data.map((v,i)=>X(i).toFixed(2)+','+Y(v).toFixed(2)).join(' ');
 return '<svg viewBox="0 0 '+w+' '+h+'" role="img" aria-label="Прогноз остатка по дням"><line x1="'+p+'" y1="'+Y(0)+'" x2="'+(w-p)+'" y2="'+Y(0)+'" stroke="#b7c3c2" stroke-dasharray="4 4"/><polyline points="'+coords+'" fill="none" stroke="'+(f.min<0?'#b44c42':'#177b72')+'" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg><div class="statnote">'+fmtDate(today())+' — '+fmtDate(f.end)+'</div>';
}
function plannedStatus(p){return p.status==='paid'?'Исполнено':p.status==='cancelled'?'Отменено':'Ожидается'}
function planActions(p){
 if(!canWrite())return '';
 const del=canManageOperations()?'<button class="btn" onclick="deletePlanningRow(\'finance_planned_payments\',\''+esc(p.id)+'\')">Удалить</button>':'';
 if(p.status==='paid')return '<div class="finance-row-actions"><button class="btn" onclick="openLinkedRecord(\'transaction:'+esc(p.actual_transaction_id)+'\')">Операция</button><button class="btn" onclick="resetPlanned(\''+esc(p.id)+'\')">Снять отметку</button>'+del+'</div>';
 if(p.status==='cancelled')return '<div class="finance-row-actions"><button class="btn" onclick="resetPlanned(\''+esc(p.id)+'\')">Восстановить</button>'+del+'</div>';
 return '<div class="finance-row-actions"><button class="btn primary" onclick="openPlanSettlement(\''+esc(p.id)+'\')">Исполнить</button><button class="btn" onclick="editPlanned(\''+esc(p.id)+'\')">Изменить</button><button class="btn" onclick="cancelPlanned(\''+esc(p.id)+'\')">Отменить</button>'+del+'</div>';
}
function forecastActions(x){
 if(x.kind==='property')return canWrite()?'<div class="finance-row-actions"><button class="btn" onclick="editPropertySchedule(\''+esc(x.id)+'\')">Срок выплаты</button><button class="btn" onclick="openBonusDeveloperReceipt(\''+esc(x.id)+'\')">Подтвердить</button></div>':'';
 const action=cfoForecastAction(x);if(action)return action;
 if(x.kind==='plan')return canWrite()?'<button class="btn" onclick="openPlanSettlement(\''+esc(x.id)+'\')">Исполнить</button>':'';
 if((x.kind==='deal'||x.kind==='bonus')&&x.expected&&canWrite())return '<button class="btn" onclick="openReceipt(\''+x.kind+'\',\''+esc(x.id)+'\')">Подтвердить</button>';
 return '';
}
function renderCalendar(moves){
 const days=Number($('forecastDays').value)||30,f=forecastModel(days,moves);setMoney('forecastIn',f.inflow);setMoney('forecastOut',f.outflow);setMoney('forecastEnd',f.balance);
 $('forecastGap').textContent=f.start===null?'—':f.firstGap?money(Math.abs(f.min)):'Нет';$('forecastGap').classList.toggle('finance-total-red',!!f.firstGap);
 $('forecastGapDate').textContent=f.firstGap?'С '+fmtDate(f.firstGap)+' · максимальный дефицит':f.start===null?'Нужен начальный остаток':'По выбранному горизонту';
 const actualMissing=moves.filter(x=>!x.account&&x.date<=today()).length;
 $('forecastNote').textContent=f.start===null?'Прогноз недоступен: укажите начальные остатки счетов.':(actualMissing?'Движений без счёта: '+actualMissing+'. ':'')+(f.unscheduled.length?'Без даты (не включены): '+f.unscheduled.length+'. ':'')+(cfoForecastOptions().conservative?'Просроченные поступления исключены. ':'Просроченные платежи перенесены на сегодня. ')+(!canManageInvestors()?'График инвестиционных договоров не включён в прогноз для вашей роли. ':'')+'Прогноз включает комиссии объектов с датой выплаты, графики договоров и регулярные расходы; незарегистрированные обязательства не учтены.';
 $('forecastChart').innerHTML=forecastGraph(f);$('forecastMin').textContent=f.min===null?'':('Минимальный остаток '+money(f.min)+' · '+fmtDate(f.minimumDate));
 const alerts=[['Просроченных платежей',f.overdue.length],['Поступлений без срока',f.unscheduled.length],['Ожидаемых движений без счёта',f.events.filter(x=>!x.account).length],['Дней в прогнозе',days]];
 $('forecastAlerts').innerHTML=alerts.map(([name,v],i)=>'<div class="finance-minirow"><span>'+name+'</span><b class="'+(i<3&&v?'finance-total-red':'')+'">'+v+'</b></div>').join('');
 $('calendarPeriod').textContent=fmtDate(today())+' — '+fmtDate(f.end);
 let rows='';
 for(const g of f.daily)g.rows.forEach((x,i)=>{rows+='<tr><td>'+fmtDate(x.date)+(x.date<today()?'<div class="finance-pill alert">Просрочено</div>':'')+'</td><td>'+financialEventLink(x)+'<div class="statnote">'+esc(x.detail)+'</div></td><td>'+esc(accountName(x.account))+'</td><td class="positive">'+(x.value>0?money(x.value):'—')+'</td><td>'+(x.value<0?money(-x.value):'—')+'</td><td>'+(i===g.rows.length-1&&g.balance!==null?'<b class="'+(g.balance<0?'finance-total-red':'')+'">'+money(g.balance)+'</b>':'—')+'</td><td>'+forecastActions(x)+'</td></tr>'});
 for(const x of f.overdue.filter(e=>e.kind==='property'&&cfoForecastOptions().conservative&&e.value>0))rows+='<tr><td>'+fmtDate(x.date)+'<div class="finance-pill alert">Просрочено</div></td><td>'+financialEventLink(x)+'<div class="statnote">'+esc(x.detail)+'</div></td><td>'+esc(accountName(x.account))+'</td><td class="positive">'+money(x.value)+'</td><td>—</td><td>Не включён</td><td>'+forecastActions(x)+'</td></tr>';
 for(const x of f.unscheduled)rows+='<tr><td><span class="finance-pill alert">Без срока</span></td><td>'+financialEventLink(x)+'<div class="statnote">'+esc(x.detail)+'</div></td><td>'+esc(accountName(x.account))+'</td><td>'+ (x.value>0?money(x.value):'—')+'</td><td>'+(x.value<0?money(-x.value):'—')+'</td><td>Не включён</td><td>'+forecastActions(x)+'</td></tr>';
 $('calendarRows').innerHTML=rows||'<tr><td colspan="7" class="empty">Нет ожидаемых платежей на выбранный период</td></tr>';
 const filter=$('plannedFilter').value||'pending';
 $('plannedRows').innerHTML=state.planned.filter(p=>filter==='all'||p.status===filter).slice().sort((a,b)=>a.due.localeCompare(b.due)).map(p=>'<tr><td><b>'+esc(p.name)+'</b><div class="statnote">'+esc(p.category)+'</div></td><td>'+fmtDate(p.due)+'</td><td class="'+(p.type==='income'?'positive':'')+'">'+(p.type==='income'?'+':'−')+money(p.amount)+'</td><td>'+esc(accountName(p.account_id))+'</td><td><span class="finance-pill '+(p.status==='cancelled'?'neutral':p.status==='pending'&&p.due<today()?'alert':'')+'">'+plannedStatus(p)+'</span></td><td>'+planActions(p)+'</td></tr>').join('')||'<tr><td colspan="6" class="empty">Платежей нет</td></tr>';
}
function budgetModel(month){
 const plans=state.budgets.filter(p=>p.month.slice(0,7)===month),actual=state.transactions.filter(x=>!x.cash_only&&x.date.slice(0,7)===month);
 const rows=new Map();for(const p of plans)rows.set(p.type+'\u0000'+p.category,{type:p.type,category:p.category,plan:Number(p.amount),actual:0,id:p.id});
 for(const x of actual){const key=x.type+'\u0000'+x.category;if(!rows.has(key))rows.set(key,{type:x.type,category:x.category,plan:null,actual:0,id:null});const row=rows.get(key);row.actual=roundMoney(row.actual+Number(x.amount))}
 const recurring=new Map();for(const x of strategyConfig().fixed){if(x.amount!==null)recurring.set(x.category,roundMoney((recurring.get(x.category)||0)+x.amount))}
 for(const [category,plan] of recurring){const key='expense'+'\u0000'+category;const row=rows.get(key);if(!row)rows.set(key,{type:'expense',category,plan,actual:0,id:null,recurring:true});else if(row.plan===null){row.plan=plan;row.recurring=true}}
 const values=[...rows.values()].sort((a,b)=>(a.type==='income'?0:1)-(b.type==='income'?0:1)||a.category.localeCompare(b.category));
 const total=(kind,key)=>roundMoney(values.filter(x=>x.type===kind).reduce((s,x)=>s+Number(x[key]||0),0));
 return {rows:values,plannedIn:total('income','plan'),plannedOut:total('expense','plan'),actualIn:total('income','actual'),actualOut:total('expense','actual')};
}
function renderBudget(){
 const month=$('budgetMonth').value||today().slice(0,7),b=budgetModel(month);$('budgetMonth').value=month;
 setMoney('planIncome',b.plannedIn);setMoney('planExpense',b.plannedOut);setMoney('planProfit',roundMoney(b.plannedIn-b.plannedOut));setMoney('factProfit',roundMoney(b.actualIn-b.actualOut));$('factIncome').textContent='Факт: '+money(b.actualIn);$('factExpense').textContent='Факт: '+money(b.actualOut);
 $('budgetRows').innerHTML=b.rows.map(x=>{const diff=x.plan===null?null:roundMoney(x.actual-x.plan),bad=diff!==null&&(x.type==='expense'?diff>0:diff<0);const pct=x.plan!==null&&x.plan>0?Math.round(x.actual/x.plan*100):null;
  return '<tr><td>'+ (x.type==='income'?'Доход':'Расход')+'</td><td>'+esc(x.category)+(x.recurring?'<div class="statnote">Постоянные расходы</div>':'')+'</td><td>'+(x.plan===null?'Не запланировано':money(x.plan))+'</td><td>'+money(x.actual)+'</td><td class="'+(bad?'finance-total-red':'')+'">'+(diff===null?'—':signedMoney(diff))+'</td><td>'+(pct===null?'—':pct+'%')+'</td><td>'+(canWrite()&&x.id?'<div class="finance-row-actions"><button class="btn" onclick="editBudget(\''+esc(x.id)+'\')">Изменить</button>'+(isAdmin()?'<button class="btn" onclick="deletePlanningRow(\'finance_budgets\',\''+esc(x.id)+'\')">Удалить</button>':'')+'</div>':'')+'</td></tr>';
 }).join('')||'<tr><td colspan="7" class="empty">Добавьте статьи бюджета на этот месяц</td></tr>';
}
function marginModel(month){
 const tx=state.transactions.filter(x=>!month||x.date.slice(0,7)===month),calc=kind=>{
  const list=tx.filter(x=>categoryDirection(x)===kind),income=roundMoney(sum(list.filter(x=>x.type==='income'))),expense=roundMoney(sum(list.filter(x=>x.type==='expense'&&x.category!==TAX_PAYMENT_CATEGORY)));
  return {kind,income,expense,margin:roundMoney(income-expense),ratio:income>0?(income-expense)/income*100:null};
 };
 return {lines:['commission','bonus','general'].map(calc),tax:taxSummary(tx)};
}
function renderProfitability(){
 const m=marginModel($('marginMonth').value);
 $('marginCards').innerHTML=m.lines.map(x=>'<div class="card margin-card"><div class="cardtitle">'+esc(directionLabels[x.kind])+'</div><div class="statlabel" style="margin-top:12px">Маржинальный результат</div><div class="statvalue '+(x.margin<0?'finance-total-red':'positive')+'">'+money(x.margin)+'</div><div class="pnl-row"><span>Доход</span><b>'+money(x.income)+'</b></div><div class="pnl-row"><span>'+(x.kind==='general'?'Общие расходы':'Прямые расходы')+'</span><b>'+money(x.expense)+'</b></div><div class="pnl-row"><span>Маржа, %</span><b>'+(x.ratio===null?'—':x.ratio.toLocaleString('ru-RU',{maximumFractionDigits:1})+'%')+'</b></div></div>').join('');
 $('marginReconcile').innerHTML=[['Результат всех направлений до налога',m.tax.before],['Расчётный налог',m.tax.estimate],['Прибыль после расчётного налога',m.tax.net]].map(([name,v])=>'<div class="pnl-row"><span>'+name+'</span><b>'+taxValue(v)+'</b></div>').join('');
}
function renderImportReview(){
 const rows=state.importReview||[],pending=rows.filter(x=>!x.resolved);
 $('importReviewCard').classList.toggle('hidden',!rows.length);
 $('importReviewCount').textContent=pending.length+' на сверке';
 $('importReviewRows').innerHTML=rows.slice().sort((a,b)=>Number(a.resolved)-Number(b.resolved)||a.date_label.localeCompare(b.date_label,'ru')).map(x=>'<tr><td>'+esc(x.date_label)+'</td><td><b>'+esc(x.description)+'</b><div class="statnote">'+esc(x.reason)+'</div></td><td>'+(x.amount===null?'—':(x.flow==='in'?'+':x.flow==='out'?'−':'')+money(x.amount))+'</td><td><span class="finance-pill '+(x.resolved?'neutral':'alert')+'">'+(x.resolved?'Проверено':'На сверке')+'</span></td><td>'+(canWrite()?'<button type="button" class="btn" onclick="toggleImportReview(\''+esc(x.id)+'\')">'+(x.resolved?'Вернуть на сверку':'Отметить проверенной')+'</button>':'')+'</td></tr>').join('')||'<tr><td colspan="5" class="empty">Нет спорных записей</td></tr>';
}
function toggleImportReview(id){
 const x=state.importReview.find(v=>v.id===id);if(!canWrite()||!x||!confirm(x.resolved?'Вернуть запись на сверку?':'Отметить запись проверенной? Если нужно, сначала внесите уточнённую операцию. Суммы автоматически не проводятся.'))return;
 return savePlanningRow('finance_import_review',id,{resolved:!x.resolved},'Статус сверки обновлён');
}
function renderPlanning(){
 const moves=cashMovements();renderAccounts(moves);renderDds(moves);if(!user||!deferred54.has('accounts'))renderImportReview();renderCalendar(moves);if(!user||!deferred54.has('budget'))renderBudget();renderProfitability();renderStrategy();renderInvestors();renderCfoOverview();renderCfoProperties();
 const f=forecastModel(30,moves);setMoney('overviewCash',f.start);
 $('overviewGap').textContent=f.start===null?'—':f.firstGap?money(Math.abs(f.min)):'Нет';$('overviewGap').classList.toggle('finance-total-red',!!f.firstGap);
}
$('movementAccount').onchange=()=>renderDds();$('ddsClass').onchange=()=>renderDds();$('ddsSide').onchange=()=>renderDds();$('ddsSearch').oninput=()=>renderDds();
$('forecastDays').onchange=()=>renderCalendar(cashMovements());
$('plannedFilter').onchange=()=>renderCalendar(cashMovements());
$('budgetMonth').value=today().slice(0,7);$('budgetMonth').onchange=renderBudget;
$('marginMonth').onchange=renderProfitability;$('marginAll').onclick=()=>{$('marginMonth').value='';renderProfitability()};

// A single accessible editor dialog hosts the new forms; text values are DOM text, never markup.
let financeEditorSubmit=null;
function closeFinanceEditor(){if($('financeEditor').open)$('financeEditor').close();financeEditorSubmit=null}
$('financeEditorClose').onclick=()=>{if(!$('financeEditorSave').disabled)closeFinanceEditor()};
$('financeEditor').addEventListener('close',()=>{if(!$('financeEditor').open)financeEditorSubmit=null});
function openFinanceEditor(title,note,fields,submit,saveLabel='Сохранить'){
 if(!user||busy)return;
 $('financeEditorTitle').textContent=title;$('financeEditorNote').textContent=note||'';$('financeEditorError').textContent='';
 $('financeEditorSave').textContent=saveLabel;$('financeEditorSave').disabled=false;$('financeEditorFields').replaceChildren();
 const controls={};
 for(const f of fields){
  const wrap=document.createElement('div');wrap.className='field';
  const label=document.createElement('label'),input=document.createElement(f.type==='select'?'select':f.type==='textarea'?'textarea':'input');
  input.id='financeEdit-'+f.key;input.name=f.key;label.htmlFor=input.id;label.textContent=f.label;
  if(f.type!=='select'&&f.type!=='textarea')input.type=f.type||'text';
  if(f.type==='select')fillOptions(input,f.options||[],f.value??'');
  else if(f.type==='checkbox')input.checked=!!f.value;
  else input.value=f.value??'';
  if(f.required)input.required=true;if(f.maxLength)input.maxLength=f.maxLength;if(f.min!==undefined)input.min=f.min;if(f.max!==undefined)input.max=f.max;if(f.step!==undefined)input.step=f.step;if(f.placeholder)input.placeholder=f.placeholder;
  if(f.type==='checkbox'){label.className='check-label';label.prepend(input);wrap.appendChild(label)}else{wrap.append(label,input)}
  if(f.note){const t=document.createElement('div');t.className='field-note';t.textContent=f.note;wrap.appendChild(t)}
  $('financeEditorFields').appendChild(wrap);controls[f.key]=input;
 }
 for(const f of fields)if(f.change)controls[f.key].onchange=()=>f.change(controls);
 financeEditorSubmit=async()=>{
  const data={};for(const f of fields)data[f.key]=f.type==='checkbox'?controls[f.key].checked:controls[f.key].value;
  return submit(data,controls);
 };
 if(!$('financeEditor').open)$('financeEditor').showModal();
}
$('financeEditorForm').onsubmit=async e=>{
 e.preventDefault();if(!financeEditorSubmit||busy||$('financeEditorSave').disabled)return;
 $('financeEditorError').textContent='';$('financeEditorSave').disabled=true;
 try{const ok=await financeEditorSubmit();if(ok)closeFinanceEditor();else $('financeEditorError').textContent='Данные не сохранены. Проверьте поля и сообщение системы.'}
 catch(e){$('financeEditorError').textContent=e?.message||'Не удалось сохранить.'}
 finally{$('financeEditorSave').disabled=false}
};
const maxCash='99999999999999.99';
function checkedAmount(value,allowZero=false,allowNegative=false){
 if(String(value).trim()==='')throw Error('Укажите сумму');
 const n=Number(value);if(!Number.isFinite(n)||Math.abs(n)>Number(maxCash)||!allowNegative&&(allowZero?n<0:n<=0))throw Error('Введите корректную сумму');
 return roundMoney(n);
}
function checkedName(value,max=240){const s=value.trim();if(!s||s.length>max)throw Error('Заполните название');return s}
function savePlanningRow(table,id,payload,notice){return withAction(async()=>{await writeRow(table,id,payload);redrawConfirmed();toast(notice)})}
async function deletePlanningRow(table,id){if(!canDeleteTable(table)||!['finance_transfers','finance_budgets','finance_planned_payments'].includes(table)||!confirm(table==='finance_planned_payments'?'Удалить плановый платёж? Фактическая операция, если она уже внесена, останется в журнале.':'Удалить запись? Изменение попадёт в журнал.'))return;await withAction(async()=>{await removeRow(table,id);redrawConfirmed();toast('Запись удалена')})}
function editAccount(id=''){
 if(!canManageOperations())return;const a=state.accounts.find(x=>x.id===id);
 openFinanceEditor(id?'Изменить денежный счёт':'Новый денежный счёт','Начальный остаток — на начало указанного дня, до операций этого дня. Не вводите сюда сумму оборотного капитала.',[
 {key:'name',label:'Название счёта',value:a?.name,required:true,maxLength:120,placeholder:'Основной расчётный счёт'},
 {key:'kind',label:'Вид счёта',type:'select',options:Object.entries(accountKinds),value:a?.kind||'bank',required:true},
 {key:'opening_date',label:'Дата начального остатка',type:'date',value:a?.opening_date||today(),max:today(),required:true},
 {key:'opening_balance',label:'Начальный остаток, ₽',type:'number',value:a?.opening_balance??0,min:'-'+maxCash,max:maxCash,step:'.01',required:true},
 {key:'active',label:'Активен для новых операций',type:'checkbox',value:a?.active??true}
 ],v=>{if(!v.opening_date||v.opening_date>today())throw Error('Дата начального остатка не должна быть будущей');return savePlanningRow('finance_accounts',id,{name:checkedName(v.name,120),kind:v.kind,opening_date:v.opening_date,opening_balance:checkedAmount(v.opening_balance,true,true),active:v.active},'Счёт сохранён')});
}
function editTransfer(id=''){
 if(!canWrite())return;const t=state.transfers.find(x=>x.id===id);if(!t&&state.accounts.filter(a=>a.active).length<2)return toast('Добавьте два активных счёта');
 openFinanceEditor(t?'Изменить перевод':'Перевод между своими счетами','Внутренний перевод не влияет на выручку, расходы или прибыль.',[
 {key:'date',label:'Дата перевода',type:'date',value:t?.date||today(),max:today(),required:true},
 {key:'from_account_id',label:'Со счёта',type:'select',options:accountOptions(false,t?.from_account_id),value:t?.from_account_id||'',required:true},
 {key:'to_account_id',label:'На счёт',type:'select',options:accountOptions(false,t?.to_account_id),value:t?.to_account_id||'',required:true},
 {key:'amount',label:'Сумма, ₽',type:'number',min:'.01',max:maxCash,step:'.01',required:true,value:t?.amount},
 {key:'note',label:'Комментарий',type:'textarea',maxLength:4000,value:t?.note}
 ],v=>{if(v.from_account_id===v.to_account_id)throw Error('Выберите разные счета');if(!v.date||v.date>today())throw Error('Укажите фактическую дату');const from=state.accounts.find(a=>a.id===v.from_account_id),to=state.accounts.find(a=>a.id===v.to_account_id);if(!from||!to||v.date<from.opening_date||v.date<to.opening_date)throw Error('Дата перевода должна быть не раньше даты начального остатка обоих счетов');return savePlanningRow('finance_transfers',id,{...v,amount:checkedAmount(v.amount)},'Перевод сохранён')});
}
function editPlanned(id=''){
 if(!canWrite())return;const p=state.planned.find(x=>x.id===id);if(p&&p.status!=='pending')return toast('Можно изменять только ожидаемый платёж');
 openFinanceEditor(p?'Изменить плановый платёж':'Новый плановый платёж','Запланируйте расход или поступление. Возвраты финансирования и комиссии объектов уже включаются автоматически.',[
 {key:'type',label:'Тип платежа',type:'select',options:[['expense','Выплата'],['income','Поступление']],value:p?.type||'expense',change:c=>fillOptions(c.category,categoryOptions(c.type.value))},
 {key:'name',label:'Название / назначение',value:p?.name,required:true,maxLength:240},
 {key:'category',label:'Категория',type:'select',options:categoryOptions(p?.type||'expense',p?.category),value:p?.category||expenseCats[0],required:true},
 {key:'amount',label:'Сумма, ₽',type:'number',min:'.01',max:maxCash,step:'.01',required:true,value:p?.amount},
 {key:'due',label:'Ожидаемая дата',type:'date',value:p?.due||today(),required:true},
 {key:'account_id',label:'Денежный счёт',type:'select',options:accountOptions(true,p?.account_id),value:p?p.account_id||'':defaultCashAccountId()},
 {key:'direction',label:'Направление',type:'select',options:dirOptions,value:p?.direction||'general'},
 {key:'note',label:'Комментарий',type:'textarea',maxLength:4000,value:p?.note}
 ],v=>{if(v.type==='income'&&v.category==='Комиссия застройщика'&&(propertyCommissionEvents().length||state.deals.some(x=>x.status!=='Возвращено'&&x.fee>0))&&!confirm('Комиссии объектов и сделок уже учитываются автоматически. Подтвердите, что этот платёж не относится к ним и является отдельным доходом.'))return false;if(v.type==='income'&&v.category==='Доход программы «Бонус»'&&state.bonuses.some(x=>x.status!=='Возвращено')&&!confirm('Вознаграждения «Бонуса» уже включаются автоматически. Этот платёж — отдельный доход?'))return false;if(!p&&v.category==='Проценты инвесторам'&&state.investors.some(x=>!x.archived)&&!confirm('Выплаты по договорам инвесторов уже включены в календарь. Этот платёж относится к другому обязательству?'))return false;return savePlanningRow('finance_planned_payments',id,{...v,name:checkedName(v.name),amount:checkedAmount(v.amount),account_id:v.account_id||null},'Плановый платёж сохранён')});
}
function cancelPlanned(id){if(!canWrite()||!confirm('Отменить ожидаемый платёж? Он перестанет учитываться в прогнозе.'))return;return savePlanningRow('finance_planned_payments',id,{status:'cancelled'},'Платёж отменён')}
function resetPlanned(id){if(!canWrite()||!confirm('Вернуть платёж в план? Уже внесённая фактическая операция не будет удалена. При новом подтверждении выберите её, чтобы не задвоить сумму.'))return;return savePlanningRow('finance_planned_payments',id,{status:'pending',actual_transaction_id:null},'Платёж снова в плане')}
function matchingActual(p){
 return state.transactions.filter(t=>t.type===p.type&&t.category===p.category&&Number(t.amount)===Number(p.amount)&&!t.source_mode&&!t.property_bonus_id&&!t.cash_only&&(!p.account_id||p.account_id===t.account_id)&&!state.planned.some(x=>x.actual_transaction_id===t.id&&x.id!==p.id));
}
function txOption(t){return [t.id,t.name+' · '+fmtDate(t.date)+' · '+money(t.amount)+' · '+accountName(t.account_id)]}
function openPlanSettlement(id){
 if(!canWrite())return;const p=state.planned.find(x=>x.id===id);if(!p||p.status!=='pending')return;
 const matches=matchingActual(p);
 openFinanceEditor('Подтвердить платёж',p.name+' · '+money(p.amount)+'. Создайте фактическую операцию один раз или свяжите уже существующую.',[
 {key:'existing',label:'Связь с операцией',type:'select',options:[['','Создать новую фактическую операцию'],...matches.map(txOption)],value:matches.length===1?matches[0].id:'',change:c=>{if(c.existing.value){const x=state.transactions.find(t=>t.id===c.existing.value);if(x)c.date.value=x.date}}},
 {key:'date',label:'Фактическая дата',type:'date',max:today(),value:matches.length===1?matches[0].date:today(),required:true},
 {key:'confirm',label:'Если создаётся новая операция, подтверждаю, что она ещё не внесена в журнал',type:'checkbox'}
 ],v=>{if(!v.existing&&!v.confirm)throw Error('Подтвердите отсутствие дубликата или выберите существующую операцию');return withAction(async()=>{ensure(await api.rpc('finance_confirm_plan',{p_id:id,p_date:v.date,p_existing:v.existing||null}));await loadState();toast('Платёж подтверждён')})},'Подтвердить');
}
function editBudget(id=''){
 if(!canWrite())return;const b=state.budgets.find(x=>x.id===id);
 openFinanceEditor(b?'Изменить бюджет':'Новая статья бюджета','Категория и месяц должны быть уникальными. План не создаёт денежную операцию.',[
 {key:'month',type:'month',label:'Месяц',value:b?.month.slice(0,7)||$('budgetMonth').value||today().slice(0,7),required:true},
 {key:'type',label:'Тип',type:'select',options:[['expense','Расход'],['income','Доход']],value:b?.type||'expense',change:c=>fillOptions(c.category,categoryOptions(c.type.value))},
 {key:'category',label:'Категория',type:'select',options:categoryOptions(b?.type||'expense',b?.category),value:b?.category||expenseCats[0],required:true},
 {key:'amount',label:'План на месяц, ₽',type:'number',min:0,max:maxCash,step:'.01',required:true,value:b?.amount??''}
 ],v=>{const month=v.month+'-01';if(state.budgets.some(x=>x.id!==id&&x.month===month&&x.type===v.type&&x.category===v.category))throw Error('Статья уже есть — измените существующую');return savePlanningRow('finance_budgets',id,{month,type:v.type,category:v.category,amount:checkedAmount(v.amount,true)},'Бюджет сохранён')});
}
function openReceipt(kind,id){
 if(!canWrite())return;const x=treasuryRecord(kind,id);if(kind==='bonus'&&x?.reward_unknown){toast('Сначала укажите фактическое вознаграждение или ставку');openFunding(kind,id);return}if(!x||receiptIncome(kind,id))return toast('Доход уже связан с возвратом');
 const margin=fundingMargin(kind,x),category=kind==='deal'?'Комиссия застройщика':'Доход программы «Бонус»';
 const matches=state.transactions.filter(t=>t.type==='income'&&t.category===category&&Number(t.amount)===margin&&t.date>=x.issue_date&&!t.source_mode&&!t.cash_only&&!t.property_bonus_id);
 const existing=matches.length===1?matches[0]:null,date=existing?.date||x.received_at||today(),account=existing?(existing.account_id||''):(x.return_account_id||x.issue_account_id||defaultCashAccountId());
 const fields=[
 {key:'date',label:'Фактическая дата возврата',type:'date',min:x.issue_date,max:today(),value:date,required:true},
 {key:'account',label:'Счёт возврата основной суммы и дохода',type:'select',options:accountOptions(true,account),value:account}
 ];
 if(margin>0)fields.push({key:'existing',label:'Доход компании',type:'select',options:[['','Создать новую доходную операцию'],...matches.map(txOption)],value:existing?.id||'',change:c=>{const t=state.transactions.find(t=>t.id===c.existing.value);if(t){c.date.value=t.date;if(t.account_id)c.account.value=t.account_id}}},{key:'confirm',label:'Если создаётся новая операция, подтверждаю, что доход ещё не внесён вручную',type:'checkbox'});
 openFinanceEditor('Подтвердить возврат',x.name+' · возврат капитала '+money(fundingPrincipal(kind,x))+' · доход компании '+money(margin)+'. В выручку попадёт только доход.',fields,v=>{
  if(margin>0&&!v.existing&&!v.confirm)throw Error('Подтвердите отсутствие дубликата или выберите уже внесённый доход');
  if(!v.date||v.date<x.issue_date||v.date>today())throw Error('Проверьте фактическую дату возврата');
  return withAction(async()=>{ensure(await api.rpc('finance_confirm_receipt',{p_kind:kind,p_id:id,p_date:v.date,p_account:v.account||null,p_existing:v.existing||null}));await loadState();toast('Возврат подтверждён. Учтён только доход компании')});
 },'Подтвердить возврат');
}
async function reopenReceipt(kind,id){
 if(!canManageOperations())return;const linked=receiptIncome(kind,id),msg=linked?.source_mode==='generated'?'Отменить подтверждение? Автоматически созданная доходная операция будет удалена, если к ней не прикреплены документы.':linked?'Отменить подтверждение? Ранее введённый вручную доход останется в журнале, но связь с возвратом снимется.':'Вернуть запись в статус «Ожидается»?';
 if(!confirm(msg))return;await withAction(async()=>{ensure(await api.rpc('finance_reopen_receipt',{p_kind:kind,p_id:id}));await loadState();toast('Подтверждение отменено')});
}
function assignIssueAccount(kind,id){
 if(!canWrite())return;const x=treasuryRecord(kind,id);if(!x)return;
 openFinanceEditor('Счёт выдачи',x.name+' · '+money(fundingPrincipal(kind,x)),[{key:'account',label:'Денежный счёт',type:'select',options:accountOptions(true,x.issue_account_id),value:x.issue_account_id||''}],v=>savePlanningRow(kind==='deal'?'finance_deals':'finance_bonuses',id,{issue_account_id:v.account||null},'Счёт выдачи сохранён'));
}

initTxCategoryPicker();initMobileTables();render();renderDocuments();
if(!api){
  if(sessionStore.getItem(FINANCE_AUTH_KEY))showStartup('Вход сохранён. Библиотека подключения не загрузилась — повторите подключение.',true);
  else showLogin('Библиотека подключения не загрузилась. Проверьте сеть и обновите страницу.');
  // Keep the invitation URL intact so another load can retry.
}else if(sessionStore.getItem(FINANCE_AUTH_KEY)){
  // An already authenticated employee should not be sent back to registration
  // by a bookmarked or reused invitation. A new employee uses their own browser
  // (or a private window on a shared computer).
  removeInviteFragment();
  restoreFinanceSession();
}else{
  showLogin();openInvitationFromUrl();
}
// Remove the previous offline demo cache. Keep financial data out of Cache Storage.
if('serviceWorker' in navigator)navigator.serviceWorker.getRegistrations().then(regs=>Promise.all(regs.filter(r=>new URL(r.scope).pathname===new URL('./',location.href).pathname).map(r=>r.unregister()))).catch(()=>{});

if('caches' in window)caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('mh-finance-shell-')).map(k=>caches.delete(k)))).catch(()=>{});
