(function(global){
'use strict';
if (typeof window !== 'undefined' && window.__G_MOVED) { throw new Error('Moved to official domain'); }
/* ---------- core: store, i18n, helpers ---------- */
const _isRealBrowserDom = (typeof document !== 'undefined' && document && document.nodeType === 9) ||
  (typeof location !== 'undefined' && location && /^https?:$/i.test(String(location.protocol || '')));
const _isTestMode = !_isRealBrowserDom && typeof global.__GF_TEST_HOOK__ === 'function';
const _debugAllowed = _isTestMode;
if (_isRealBrowserDom && typeof window !== 'undefined') {
  try {
    localStorage.removeItem('debug');
    localStorage.removeItem('gf_debug');
    sessionStorage.removeItem('gf_debug');
  } catch (e) {}
  try {
    Object.defineProperty(window, '__GF_DEBUG', { value: false, writable: false, configurable: false });
    Object.defineProperty(window, 'DEBUG', { value: false, writable: false, configurable: false });
  } catch (e) {}
  try {
    if (typeof location !== 'undefined' && location.search && /[?&](?:debug|dbg)=/i.test(location.search) && typeof history !== 'undefined' && history.replaceState) {
      const cleaned = location.search.replace(/([?&])(?:debug|dbg)=[^&]*(&|$)/gi, '$1').replace(/[?&]$/, '');
      history.replaceState(null, '', (location.pathname || '/') + cleaned + (location.hash === '#debug' ? '' : (location.hash || '')));
    } else if (typeof location !== 'undefined' && /^#debug/i.test(String(location.hash || '')) && typeof history !== 'undefined' && history.replaceState) {
      history.replaceState(null, '', (location.pathname || '/') + (location.search || ''));
    }
  } catch (e) {}
}
const _nativeFetch = (typeof fetch === 'function') ? fetch.bind(global) : null;
const _inflightGetMap = new Map();
const _inflightPostMap = new Map();
const WEB_IDLE_TIMEOUT_MS = 15 * 60 * 1000;
const WEB_CLOSE_GAP_MS = 12000;
const isInstalledNativeApp = () => {
  try {
    if (_isTestMode && typeof window !== 'undefined' && window.__FORCE_NATIVE_APP_FOR_TEST === true) return true;
    if (_isTestMode && typeof window !== 'undefined' && window.__FORCE_NATIVE_APP_FOR_TEST === false) return false;
    if (typeof window !== 'undefined' && typeof window.GangayaAndroid !== 'undefined') return true;
    if (typeof navigator !== 'undefined' && /GangayaFinanceApp/i.test(navigator.userAgent || '')) return true;
    if (typeof document !== 'undefined' && document.referrer && document.referrer.startsWith('android-app://')) {
      try { if (typeof sessionStorage !== 'undefined') sessionStorage.setItem('g_native_app', '1'); } catch (ex) {}
      return true;
    }
    if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('g_native_app') === '1') return true;
  } catch (e) {}
  return false;
};
const safeFetch = (url, opts) => {
  const fn = _isTestMode ? (typeof fetch === 'function' ? fetch : _nativeFetch) : (_nativeFetch || (typeof fetch === 'function' ? fetch : null));
  if (!fn) return Promise.reject(new Error('Network unavailable'));
  const o = Object.assign({}, opts || {});
  const method = String(o.method || 'GET').toUpperCase();
  const uStr = String(url || '');
  if (/^\/api\//.test(uStr)) {
    const appHdrs = Object.assign({}, o.headers || {});
    if (!appHdrs['X-GF-App'] && !appHdrs['x-gf-app']) {
      appHdrs['X-GF-App'] = isInstalledNativeApp() ? 'native' : 'web';
    }
    o.headers = appHdrs;
  }
  if (method === 'GET' && !o.noDedupe) {
    const cleanKey = o._dedupeKey || uStr.replace(/([?&])t=\d+(&|$)/, '$1').replace(/[?&]$/, '');
    if (_inflightGetMap.has(cleanKey)) {
      return _inflightGetMap.get(cleanKey).then((r) => (r && typeof r.clone === 'function' ? r.clone() : r));
    }
    const p = Promise.resolve(fn(uStr, o)).finally(() => { _inflightGetMap.delete(cleanKey); });
    _inflightGetMap.set(cleanKey, p);
    return p.then((r) => (r && typeof r.clone === 'function' ? r.clone() : r));
  }
  if (method === 'POST' && o._actionKey) {
    if (_inflightPostMap.has(o._actionKey)) {
      return _inflightPostMap.get(o._actionKey).then((r) => (r && typeof r.clone === 'function' ? r.clone() : r));
    }
    const hdrs = Object.assign({}, o.headers || {});
    if (!hdrs['X-Idempotency-Key']) {
      hdrs['X-Idempotency-Key'] = 'gf_' + o._actionKey + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
    }
    const p = Promise.resolve(fn(uStr, Object.assign({}, o, { headers: hdrs }))).finally(() => { _inflightPostMap.delete(o._actionKey); });
    _inflightPostMap.set(o._actionKey, p);
    return p.then((r) => (r && typeof r.clone === 'function' ? r.clone() : r));
  }
  return fn(uStr, o);
};
const safeJson = async (res) => { try { return res ? await res.json() : null; } catch (e) { return null; } };
const _debounceTimers = {};
function debounceInput(key, fn, waitMs) {
  clearTimeout(_debounceTimers[key]);
  _debounceTimers[key] = setTimeout(() => { try { fn(); } catch (e) {} }, Number(waitMs) || 200);
}
async function withBtnBusy(btnOrSel, busyLabel, fn) {
  const el = typeof btnOrSel === 'string' ? $(btnOrSel) : btnOrSel;
  if (el && el.dataset && el.dataset.gfBusy === '1') return;
  const prevHtml = el ? el.innerHTML : '';
  const prevDisabled = el ? Boolean(el.disabled) : false;
  if (el) {
    el.dataset.gfBusy = '1';
    el.disabled = true;
    el.innerHTML = `<span class="gf-spin" aria-hidden="true"></span>${esc(busyLabel || tr('Working...', 'పని చేస్తోంది...'))}`;
  }
  try {
    return await fn();
  } finally {
    if (el) {
      el.dataset.gfBusy = '0';
      el.disabled = prevDisabled;
      if (prevHtml) el.innerHTML = prevHtml;
    }
  }
}
const _otpCooldownTimers = {};
function startOtpCooldown(btnSel, seconds, defaultLabel) {
  let rem = Math.max(0, Math.round(Number(seconds) || 0));
  if (_otpCooldownTimers[btnSel]) {
    clearInterval(_otpCooldownTimers[btnSel]);
    delete _otpCooldownTimers[btnSel];
  }
  const tick = () => {
    const b = $(btnSel);
    if (!b) {
      if (_otpCooldownTimers[btnSel]) { clearInterval(_otpCooldownTimers[btnSel]); delete _otpCooldownTimers[btnSel]; }
      return;
    }
    if (rem <= 0) {
      b.disabled = false;
      b.textContent = defaultLabel || tr('Resend Code', 'మళ్లీ కోడ్ పంపు');
      clearInterval(_otpCooldownTimers[btnSel]);
      delete _otpCooldownTimers[btnSel];
      return;
    }
    b.disabled = true;
    b.textContent = `${tr('Resend in', 'మళ్లీ పంపు')} ${rem}s`;
    rem--;
  };
  tick();
  if (rem > 0 && typeof setInterval === 'function') {
    _otpCooldownTimers[btnSel] = setInterval(tick, 1000);
  }
}
const _GW_VERIFIED_SYM = Symbol('gangaya_gw_verified');
let _gwOrder = null, _gwExpired = false, _gwAwaitingAdmin = false, _lastGwSuccess = null, _gwTimer = null, _gwPollTimer = null, _gwAppLaunched = false, _gwSelectedApp = 'PhonePe', _gwFocusBound = false;
let _pendingCustOtp = null, _pending2fa = null, _custToken = '', _custAuthHash = '', _loginCaptcha = null, _ephemeralEmailSession = false, _urgProofCache1 = '', _urgProofCache2 = '';
let _modalLocked = false, _dlgCancelBound = false, _ptConsumeInFlight = false, _expiredLinkContext = null;
const ADMIN_PHONE='9000000000',UPI_ID='gangaya@upi',VER='v2.2',CLIENT_APP_VER='v59';
let _staffToken = '';
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const safeMediaUrl=u=>{const s=String(u||'').trim();if(/^data:image\/(png|jpeg|jpg|webp|avif);base64,[A-Za-z0-9+/=]+$/i.test(s))return s;if(/^https:\/\/[^\s"'<>]+$/i.test(s))return esc(s);return '';};
let lang='en';try{lang=localStorage.getItem('g_lang')||'en'}catch(e){}
const tr=(e,t)=>lang==='te'?t:e;
const inr=n=>'₹'+Number(n).toLocaleString('en-IN');
const ist=()=>new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
const dow=()=>new Date().toLocaleDateString('en-US',{weekday:'long',timeZone:'Asia/Kolkata'});
const DAYS={Sunday:'ఆదివారం',Monday:'సోమవారం',Tuesday:'మంగళవారం',Wednesday:'బుధవారం',Thursday:'గురువారం',Friday:'శుక్రవారం',Saturday:'శనివారం'};
const day=d=>tr(d,DAYS[d]);
const uid=()=>Math.random().toString(36).slice(2,10);
const emptyDB=()=>({villages:[],members:[],txns:[],proofs:[],notifs:[],locks:{},blocked:{},blockedPhones:{},reqs:[],chats:{},bugs:[],rcpts:[],kyc:{},kycHistory:{},guarantorHistory:{},pnotes:[],applications:[],announcements:[],customFields:[],fieldRequests:[],adminNotices:[],pendingFieldRequests:[],pendingAdminNotices:[],mailLogs:[],deposits:[],depositProofs:[],restructureReqs:[]});
const isDemoLeakItem=x=>Boolean(x&&(x.isDemo||x.isDemoAccount||x.isReadOnlyDemo||String(x.id||'').startsWith('DEMO-')||String(x.id||'').startsWith('demo_')||String(x.mid||'').startsWith('demo_')||String(x.tid||'').startsWith('demo_')||String(x.vid||'').startsWith('demo_')));
function scrubDemoLeakFromDb(db){
  if(!db||typeof db!=='object'||db.isDemoAccount||db.isReadOnlyDemo)return db;
  ['members','villages','txns','proofs','rcpts','notifs','reqs','applications','deposits','depositProofs','restructureReqs'].forEach(k=>{
    if(Array.isArray(db[k]))db[k]=db[k].filter(x=>!isDemoLeakItem(x));
  });
  if(db.kyc&&typeof db.kyc==='object'){Object.keys(db.kyc).forEach(k=>{if(String(k).startsWith('demo_'))delete db.kyc[k];});}
  if(db.kycHistory&&typeof db.kycHistory==='object'){Object.keys(db.kycHistory).forEach(k=>{if(String(k).startsWith('demo_'))delete db.kycHistory[k];});}
  if(db.guarantorHistory&&typeof db.guarantorHistory==='object'){Object.keys(db.guarantorHistory).forEach(k=>{if(String(k).startsWith('demo_'))delete db.guarantorHistory[k];});}
  return db;
}
let S;try{S=JSON.parse(localStorage.getItem('g_db'))}catch(e){}if(!S)S=emptyDB();
S.locks=S.locks||{};S.blocked=S.blocked||{};S.blockedPhones=S.blockedPhones||{};S.pnotes=S.pnotes||[];S.applications=S.applications||[];S.announcements=S.announcements||[];S.customFields=S.customFields||[];S.fieldRequests=S.fieldRequests||[];S.adminNotices=S.adminNotices||[];S.pendingFieldRequests=S.pendingFieldRequests||[];S.pendingAdminNotices=S.pendingAdminNotices||[];S.mailLogs=S.mailLogs||[];S.deposits=S.deposits||[];S.depositProofs=S.depositProofs||[];S.restructureReqs=S.restructureReqs||[];S.kycHistory=S.kycHistory||{};S.guarantorHistory=S.guarantorHistory||{};

// Purge legacy mock data and any leaked demo receipts/records from browser cache
const fakeIds=['m101','m102','m103','m1','m2','m3','m4','v1','v2','v3'];
const badTxnIds=['9vlspwej','6h4d74eh','1d0xyz4u'];
if(S&&S.members){
  S.members=S.members.filter(m=>!fakeIds.includes(m.id)&&!isDemoLeakItem(m));
  S.villages=(S.villages||[]).filter(v=>!fakeIds.includes(v.id)&&!isDemoLeakItem(v));
  S.txns=(S.txns||[]).filter(t=>!fakeIds.includes(t.mid)&&!badTxnIds.includes(t.id)&&!isDemoLeakItem(t));
  S.proofs=(S.proofs||[]).filter(p=>!fakeIds.includes(p.mid)&&!isDemoLeakItem(p));
  S.rcpts=(S.rcpts||[]).filter(r=>!fakeIds.includes(r.mid)&&!badTxnIds.includes(r.tid)&&r.amt!==1&&!isDemoLeakItem(r));
  S.rcpts.forEach(r=>{if(r.amt===18001)r.amt=18000;});
  S.notifs=(S.notifs||[]).filter(n=>!fakeIds.includes(n.mid)&&!isDemoLeakItem(n));
  scrubDemoLeakFromDb(S);
}

// Cloud / Server DB Synchronization
let syncTimer=null;
let pendingLockOps=0;
let lockSyncInFlight=false;

function deviceSummary(){
  try{
    const ua=(typeof navigator!=='undefined'&&navigator.userAgent)?navigator.userAgent:'';
    let os='Device';
    if(/Android/i.test(ua))os='Android';
    else if(/iPhone|iPad|iPod/i.test(ua))os='iOS';
    else if(/Windows/i.test(ua))os='Windows';
    else if(/Mac/i.test(ua))os='Mac';
    else if(/Linux/i.test(ua))os='Linux';
    let br='';
    if(/Edg\//i.test(ua))br='Edge';
    else if(/Chrome\//i.test(ua))br='Chrome';
    else if(/Firefox\//i.test(ua))br='Firefox';
    else if(/Safari\//i.test(ua))br='Safari';
    return br?`${os} · ${br}`:os;
  }catch(e){return 'Device';}
}

function clientGeoHint(){
  try{
    const scr=(typeof screen!=='undefined'&&screen.width&&screen.height)?`${screen.width}x${screen.height}`:'';
    const tz=(typeof Intl!=='undefined'&&Intl.DateTimeFormat)?(Intl.DateTimeFormat().resolvedOptions().timeZone||''):'';
    return {screen:scr,tz};
  }catch(e){return {screen:'',tz:''};}
}

function recordKnownUser(info){
  try{
    if(info&&typeof info==='object')localStorage.setItem('g_last_user',JSON.stringify(Object.assign({ts:Date.now()},info)));
  }catch(e){}
}

function getKnownUser(){
  try{
    if(typeof U!=='undefined'&&U&&U.phone){
      const m=(S.members||[]).find(x=>x.phone===U.phone);
      if(m){const v=vil(m.vid);return {role:'Borrower',name:m.name,te:m.te,phone:m.phone,mid:m.id,village:v?v.name:''};}
    }
    if(typeof window!=='undefined'&&window.curPhone&&/^\d{10}$/.test(window.curPhone)){
      const m=(S.members||[]).find(x=>x.phone===window.curPhone);
      if(m){const v=vil(m.vid);return {role:'Borrower (Sign-in)',name:m.name,te:m.te,phone:m.phone,mid:m.id,village:v?v.name:''};}
      return {role:'Typed Mobile',name:'',phone:window.curPhone};
    }
    const raw=localStorage.getItem('g_last_user');
    if(raw)return JSON.parse(raw);
  }catch(e){}
  return null;
}

const getPhoneBlock=p=>{
  if(!p)return null;
  if(S.blockedPhones&&S.blockedPhones[p])return S.blockedPhones[p];
  const m=(S.members||[]).find(x=>x.phone===p&&x.blocked);
  return m?{ts:Date.now(),name:m.name,reason:tr('Blocked by Administrator','అడ్మిన్ ద్వారా బ్లాక్ చేయబడింది')}:null;
};
const isPhoneBlocked=p=>Boolean(getPhoneBlock(p));

function syncSecurityState(data){
  if(!data||typeof data!=='object'||pendingLockOps>0)return false;
  const prev=JSON.stringify({l:S.locks||{},b:S.blocked||{},p:S.blockedPhones||{}});
  const wasLocked=Boolean(S.locks&&typeof dev!=='undefined'&&S.locks[dev]);
  if(data.locks&&typeof data.locks==='object')S.locks=Object.assign({},data.locks);
  if(data.blocked&&typeof data.blocked==='object')S.blocked=Object.assign({},data.blocked);
  if(data.blockedPhones&&typeof data.blockedPhones==='object')S.blockedPhones=Object.assign({},data.blockedPhones);
  if(Array.isArray(S.members)){
    S.members.forEach(m=>{if(m&&m.phone)m.blocked=Boolean(S.blockedPhones&&S.blockedPhones[m.phone]);});
  }
  try{localStorage.setItem('g_db',JSON.stringify(S))}catch(e){}
  const next=JSON.stringify({l:S.locks||{},b:S.blocked||{},p:S.blockedPhones||{}});
  if(typeof U!=='undefined'&&U.role==='c'){
    const devBlk=typeof dev!=='undefined'&&S.blocked&&S.blocked[dev];
    const phBlk=isPhoneBlocked(U.phone);
    if(devBlk||phBlk){
      if(typeof window!=='undefined'&&phBlk)window.lastBlockedInfo={phone:U.phone,blk:getPhoneBlock(U.phone)};
      setU({role:null,phone:null});
      return true;
    }
  }
  if(wasLocked&&typeof dev!=='undefined'&&!(S.locks&&S.locks[dev])){
    if(typeof fails!=='undefined')fails=0;
    try{localStorage.removeItem('g_pk_fails')}catch(e){}
  }
  return prev!==next;
}

function getStaffHeaders(extra){
  const h=Object.assign({},extra||{});
  if(typeof isStaff==='function'&&isStaff()){
    if(_staffToken)h['X-Staff-Token']=_staffToken;
  } else if(typeof getCustomerToken==='function'){
    const tok=getCustomerToken();
    if(tok)h['X-Cust-Token']=tok;
  }
  return h;
}

async function postLockAction(action, payload){
  if(typeof safeFetch!=='function')return;
  pendingLockOps++;
  try{
    const reqBody = Object.assign({action}, payload||{});
    const res=await safeFetch('/api/db',{
      method:'POST',
      credentials:'same-origin',
      headers:getStaffHeaders({'Content-Type':'application/json'}),
      body:JSON.stringify(reqBody)
    });
    if(res&&res.ok){
      const data=await safeJson(res);
      pendingLockOps=Math.max(0,pendingLockOps-1);
      const changed=data?syncSecurityState(data):false;
      if(data&&(data.unlocked||data.blockedDev)){
        if(typeof fails!=='undefined')fails=0;
        try{localStorage.removeItem('g_pk_fails')}catch(e){}
      }
      if(changed&&typeof safeDraw==='function')safeDraw();
      return data;
    }
  }catch(e){}finally{
    if(pendingLockOps>0)pendingLockOps=Math.max(0,pendingLockOps-1);
  }
}

async function refreshLocks(silent){
  if(typeof safeFetch!=='function'||lockSyncInFlight)return;
  lockSyncInFlight=true;
  try{
    const roleQs=(typeof U!=='undefined'&&U&&U.role==='c')?'&role=c':'';
    const hdrs=getStaffHeaders();
    if(silent&&typeof window!=='undefined'&&window.__lastDbEtag)hdrs['If-None-Match']=window.__lastDbEtag;
    const res=await safeFetch('/api/db?lite=1'+roleQs, silent?{credentials:'same-origin',headers:hdrs}:{cache:'no-store',credentials:'same-origin',headers:hdrs});
    if(res&&res.status===304)return;
    if(res&&res.ok){
      const data=await safeJson(res);
      const wasLocked=Boolean(S.locks&&typeof dev!=='undefined'&&S.locks[dev]);
      const wasBorrower=(typeof U!=='undefined'&&U.role==='c');
      const changed=data?syncSecurityState(data):false;
      const kickedBorrower=wasBorrower&&(typeof U!=='undefined'&&U.role!=='c');
      if(kickedBorrower||(wasLocked&&typeof dev!=='undefined'&&!(S.locks&&S.locks[dev])&&!(S.blocked&&S.blocked[dev]))){
        if(!kickedBorrower&&typeof toast==='function')toast(tr('Device unlocked by Admin','అడ్మిన్ పరికరాన్ని అన్‌లాక్ చేశారు'));
        if(typeof draw==='function')draw();
      }else if(changed){
        if(typeof safeDraw==='function')safeDraw();
      }
      if(!silent&&typeof toast==='function')toast(tr('Security status refreshed','భద్రతా వివరాలు అప్‌డేట్ అయ్యాయి'));
    }
  }catch(e){}finally{
    lockSyncInFlight=false;
  }
}

window.appNet = window.appNet || {
  online: typeof navigator !== 'undefined' ? (navigator.onLine !== false) : true,
  booting: false,
  slow: false,
  syncing: false,
  loadError: null,
  syncPending: false,
  saveError: null,
  lastSyncAt: 0,
  dismissedOffline: false
};
window.__initialBootDone = window.__initialBootDone || false;
window.__appFatalError = window.__appFatalError || null;

function hasPopulatedDB() {
  return Boolean(S && ((S.members && S.members.length > 0) || (S.villages && S.villages.length > 0) || (S.txns && S.txns.length > 0) || (S.pnotes && S.pnotes.length > 0)));
}
function normalizePathname() {
  try {
    const raw = (typeof location !== 'undefined' && typeof location.pathname === 'string' && location.pathname) ? location.pathname : '/';
    return raw.replace(/\/+$/, '') || '/';
  } catch (e) { return '/'; }
}
function isKnownPathname(p) {
  const lp = String(p || '/').toLowerCase();
  return lp === '/' || lp === '/index.html' || lp === '/admin' || lp.startsWith('/admin/') || lp === '/apply' || lp === '/privacy' || /^\/(vr-[a-z0-9_-]{3,60}|vc-[a-z0-9_-]{3,60}|vd-[a-z]+-[a-z0-9_.:%-]{1,80}|noc-[a-z0-9_-]{3,60}|verify\/[a-z0-9_.:%-]{3,80})$/i.test(lp);
}
function goHomeClean(isAdmTarget) {
  window.__appFatalError = null;
  if (window.appNet) {
    window.appNet.loadError = null;
    window.appNet.booting = false;
    window.appNet.slow = false;
  }
  try {
    const targetUrl = isAdmTarget ? '/admin#fa' : '/';
    if (typeof history !== 'undefined' && history.replaceState) history.replaceState(null, '', targetUrl);
  } catch (e) {}
  tab = isAdmTarget ? 'fa' : '';
  if (typeof window !== 'undefined') window.cTab = 'loan';
  draw();
}
function retryCloudSync(manual) {
  if (typeof window !== 'undefined' && window.appNet) {
    window.appNet.loadError = null;
    window.appNet.dismissedOffline = false;
    window.appNet.online = typeof navigator !== 'undefined' ? (navigator.onLine !== false) : true;
  }
  window.__appFatalError = null;
  if (window.appNet && window.appNet.syncPending) save();
  if (typeof loadServerDB === 'function') loadServerDB(true);
  else draw();
  if (manual && typeof toast === 'function') toast(tr('Checking server connection...', 'సర్వర్ కనెక్షన్ తనిఖీ చేస్తోంది...'));
}
function dismissOfflineMode() {
  if (window.appNet) window.appNet.dismissedOffline = true;
  window.__appFatalError = null;
  if (tab === 'offline' || tab === 'error') {
    tab = '';
    try { location.hash = ''; } catch (e) {}
  }
  draw();
}
function renderNetStatusBanner() {
  const net = (typeof window !== 'undefined' && window.appNet) ? window.appNet : null;
  if (!net || typeof fetch !== 'function') return '';
  if (!net.online) {
    return `<div class="nf-net-banner offline" role="status">
      <span>● ${tr('OFFLINE MODE · No internet connection. Viewing locally cached records.','ఆఫ్‌లైన్ మోడ్ · ఇంటర్నెట్ లేదు. పరికరంలో నిల్వ ఉన్న వివరాలు చూపబడుతున్నాయి.')}${net.syncPending ? ' · <b>' + tr('Pending changes queued','మార్పులు క్యూలో ఉన్నాయి') + '</b>' : ''}</span>
      <button class="ghost" onclick="retryCloudSync(true)">${tr('Retry','మళ్లీ ప్రయత్నించు')}</button>
    </div>`;
  }
  if (net.slow && (net.booting || net.syncing)) {
    return `<div class="nf-net-banner slow" role="status">
      <span><i class="nf-pulse-dot" style="background:var(--warn)"></i>${tr('SLOW NETWORK / LAGGING · Connection is weak; syncing ledger safely in background...','నెట్‌వర్క్ నెమ్మదిగా ఉంది · క్లౌడ్ లెడ్జర్‌తో కనెక్ట్ అవుతోంది...')}</span>
      <button class="ghost" onclick="retryCloudSync(true)">${tr('Retry Sync','మళ్లీ సింక్')}</button>
    </div>`;
  }
  if (net.loadError) {
    const codeTxt = net.loadError.code ? ` (${esc(net.loadError.code)})` : '';
    return `<div class="nf-net-banner err" role="alert">
      <span>! ${tr('CLOUD SYNC ERROR','క్లౌడ్ సింక్ లోపం')}${codeTxt} · ${tr('Could not reach cloud server. Local data is safe.','సర్వర్‌ను చేరుకోలేకపోయాము. లోకల్ డేటా సురక్షితంగా ఉంది.')}</span>
      <button class="ghost" onclick="retryCloudSync(true)">${tr('Retry Sync','మళ్లీ ప్రయత్నించు')}</button>
    </div>`;
  }
  if (net.syncPending) {
    return `<div class="nf-net-banner slow" role="status">
      <span><i class="nf-pulse-dot" style="background:var(--warn)"></i>${tr('PENDING CLOUD SYNC · Local changes are waiting to upload.','క్లౌడ్ సింక్ పెండింగ్ · లోకల్ మార్పులు అప్‌లోడ్ కోసం వేచి ఉన్నాయి.')}</span>
      <button class="ghost" onclick="retryCloudSync(true)">${tr('Sync Now','ఇప్పుడే సింక్')}</button>
    </div>`;
  }
  return '';
}

function getCustomerToken(){
  try {
    if (_custToken) return _custToken;
    if (_ephemeralEmailSession) return '';
    const sTok = (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('g_ctok')) || '';
    if (sTok) return sTok;
    if (isInstalledNativeApp()) {
      return (typeof localStorage !== 'undefined' && localStorage.getItem('g_ctok')) || '';
    }
    if (typeof localStorage !== 'undefined') localStorage.removeItem('g_ctok');
    return '';
  } catch (e) { return ''; }
}
function setCustomerToken(tok, opts){
  try {
    _custToken = tok || '';
    const canPersistNative = isInstalledNativeApp();
    if (tok && !(opts && opts.ephemeral) && !_ephemeralEmailSession) {
      if (typeof sessionStorage !== 'undefined') sessionStorage.setItem('g_ctok', tok);
      if (typeof localStorage !== 'undefined') {
        if (canPersistNative) localStorage.setItem('g_ctok', tok);
        else localStorage.removeItem('g_ctok');
      }
    } else {
      if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem('g_ctok');
      if (typeof localStorage !== 'undefined') localStorage.removeItem('g_ctok');
    }
  } catch (e) {}
}

function getApiAuthPayload(opts){
  if(typeof isStaff === 'function' && isStaff()){
    return { staffToken: _staffToken || '' };
  }
  if(typeof U !== 'undefined' && U.role === 'c' && U.phone){
    const m = (S.members || []).find(x => x && x.phone === U.phone && !x.arch);
    return {
      _auth: {
        role: 'c',
        phone: U.phone,
        custToken: getCustomerToken(),
        passHash: _custAuthHash || (m ? (m.pass || '') : ''),
        oldPassHash: (opts && opts.oldPassHash) || '',
        secVer: (U && U.secVer) || (m && m.secVer) || 1
      }
    };
  }
  return {};
}

const isDemoPreviewSession = () => Boolean((S && (S.isDemoAccount || S.isReadOnlyDemo)) || (typeof U !== 'undefined' && U.role === 'c' && (S.members || []).some(x => x && (x.isDemoAccount || x.isReadOnlyDemo))));

const save=(opts)=>{
  const nowTs=Date.now();
  if(typeof window!=='undefined'){
    window.__lastLocalMutationTs=nowTs;
    window.__localMutSeq=(window.__localMutSeq||0)+1;
    if(window.appNet)window.appNet.syncPending=true;
  }
  const writeLocalSafe=()=>{
    // Never overwrite full localStorage g_db when logged in as a scoped single customer
    if(typeof U!=='undefined'&&U&&U.role==='c')return;
    try{localStorage.setItem('g_db',JSON.stringify(S))}catch(e){setTimeout(()=>toast('Storage full: data could not be saved'),0)}
  };
  writeLocalSafe();
  clearTimeout(syncTimer);
  const delay=(opts&&opts.immediate)?10:120;
  syncTimer=setTimeout(async()=>{
    if(typeof fetch!=='function')return;
    const authPart = getApiAuthPayload(opts);
    if (!isStaff() && !authPart._auth) return;
    if (isStaff() && typeof window!=='undefined' && !window.__staffSyncedOnce && (!S.members || S.members.length<=1)) {
      if (typeof loadServerDB === 'function') await loadServerDB(true);
    }
    if(typeof navigator!=='undefined'&&navigator.onLine===false){
      if(window.appNet){window.appNet.online=false;window.appNet.saveError='offline';}
      return;
    }
    if(typeof window!=='undefined')window.__saveInFlight=true;
    try{
      const payload = Object.assign({}, S, authPart);
      const res=await safeFetch('/api/db',{
        method:'POST',
        credentials:'same-origin',
        headers:getStaffHeaders({'Content-Type':'application/json'}),
        body:JSON.stringify(payload)
      });
      const data = res ? await res.json().catch(() => null) : null;
      if(res&&res.ok&&data&&data.ok!==false&&data.cloud!==false){
        if (data && data.custToken) setCustomerToken(data.custToken);
        if (data && data._rev) S._rev = Number(data._rev);
        if(window.appNet){window.appNet.syncPending=false;window.appNet.saveError=null;window.appNet.online=true;window.appNet.lastSyncAt=Date.now();}
        if(typeof window!=='undefined')window.__lastLocalMutationTs=Date.now();
        if(syncSecurityState(data)&&typeof safeDraw==='function')safeDraw();
        if(opts && typeof opts.onSuccess==='function'){
          try{ opts.onSuccess(data); }catch(cbErr){}
        }
      } else {
        const errMsg = (data && data.error) || ('HTTP '+(res?res.status:'ERR'));
        if(window.appNet) window.appNet.saveError = errMsg;
        if (typeof toast === 'function') toast(tr('Could not save changes — please check internet & retry', 'మార్పులు సేవ్ కాలేదు — ఇంటర్నెట్ తనిఖీ చేసి మళ్లీ ప్రయత్నించండి'));
      }
    }catch(e){
      if(window.appNet){
        window.appNet.saveError=e&&e.message||'Network error';
        if(typeof navigator!=='undefined'&&navigator.onLine===false)window.appNet.online=false;
      }
    } finally {
      if(typeof window!=='undefined')window.__saveInFlight=false;
    }
  },delay);
};

async function syncAndNotifyAdmin(event, payload) {
  if (typeof safeFetch !== 'function') return;
  if (typeof window !== 'undefined') window.__localMutSeq = (window.__localMutSeq || 0) + 1;
  if (!(typeof U !== 'undefined' && U && U.role === 'c')) {
    try { localStorage.setItem('g_db', JSON.stringify(S)); } catch (e) {}
  }
  const authPart = getApiAuthPayload();
  try {
    clearTimeout(syncTimer);
    if (isStaff() || authPart._auth) {
      await safeFetch('/api/db', {
        method: 'POST',
        credentials: 'same-origin',
        headers: getStaffHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(Object.assign({}, S, authPart))
      });
      if (window.appNet) { window.appNet.syncPending = false; window.appNet.online = true; window.appNet.lastSyncAt = Date.now(); }
    }
  } catch (e) {}
  try {
    safeFetch('/api/mail-notify', {
      method: 'POST',
      credentials: 'same-origin',
      headers: getStaffHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(Object.assign({ event, payload: payload || {} }, authPart))
    }).catch(() => {});
  } catch (e) {}
}

window.deferredPwaPrompt = null;
window.pwaInstalled = false;
window.relatedAppsInstalled = false;
function isAppInstalled() {
  try {
    if (window.pwaInstalled || window.relatedAppsInstalled) return true;
    if (typeof window.GangayaAndroid !== 'undefined') return true;
    if (typeof navigator !== 'undefined' && /GangayaFinanceApp/i.test(navigator.userAgent || '')) return true;
    if (typeof document !== 'undefined' && document.referrer && document.referrer.startsWith('android-app://')) return true;
    if (typeof window.matchMedia === 'function') {
      const modes = ['(display-mode: standalone)', '(display-mode: minimal-ui)', '(display-mode: fullscreen)', '(display-mode: window-controls-overlay)'];
      for (let i = 0; i < modes.length; i++) {
        if (window.matchMedia(modes[i]).matches) return true;
      }
    }
    if (typeof navigator !== 'undefined' && navigator.standalone === true) return true;
    if (typeof localStorage !== 'undefined' && localStorage.getItem('g_app_installed') === '1') return true;
  } catch (e) {}
  return false;
}
function markPhoneAppInstalled(closeModal) {
  window.pwaInstalled = true;
  window.deferredPwaPrompt = null;
  try {
    localStorage.setItem('g_app_installed', '1');
    localStorage.setItem('g_notif_on', '1');
  } catch (e) {}
  enablePhoneNotifications(true);
  if (closeModal && typeof closeM === 'function') closeM();
  if (typeof safeDraw === 'function' && typeof U !== 'undefined') safeDraw();
}
if (typeof navigator !== 'undefined' && typeof navigator.getInstalledRelatedApps === 'function') {
  try {
    navigator.getInstalledRelatedApps().then((apps) => {
      if (Array.isArray(apps) && apps.length > 0) {
        window.relatedAppsInstalled = true;
        window.pwaInstalled = true;
        window.deferredPwaPrompt = null;
        try { localStorage.setItem('g_app_installed', '1'); } catch (e) {}
        if (typeof safeDraw === 'function' && typeof U !== 'undefined') safeDraw();
      }
    }).catch(() => {});
  } catch (e) {}
}
function isNotificationGranted() {
  try {
    if (typeof window.GangayaAndroid !== 'undefined' || (typeof navigator !== 'undefined' && /GangayaFinanceApp/i.test(navigator.userAgent || ''))) return true;
    if (typeof Notification !== 'undefined') return Notification.permission === 'granted';
  } catch (e) {}
  return false;
}
function areNotificationsOn() {
  try {
    if (localStorage.getItem('g_notif_on') === '1' && isNotificationGranted()) return true;
    return isNotificationGranted();
  } catch (e) {}
  return false;
}
async function enablePhoneNotifications(silent) {
  try { localStorage.setItem('g_notif_on', '1'); } catch (e) {}
  if (S && S.settings) { S.settings.deviceNotifs = true; try { localStorage.setItem('g_db', JSON.stringify(S)); } catch (e) {} }
  if (typeof window.GangayaAndroid !== 'undefined') {
    if (!silent && typeof toast === 'function') toast(tr('Phone notifications are ON ✓', 'ఫోన్ నోటిఫికేషన్లు ఆన్‌లో ఉన్నాయి ✓'));
    if (typeof safeDraw === 'function' && typeof U !== 'undefined') safeDraw();
    return true;
  }
  if (typeof Notification !== 'undefined' && typeof Notification.requestPermission === 'function') {
    try {
      const p = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
      if (p === 'granted') {
        if (!silent) {
          triggerDeviceNotification('Gangaya Finance', tr('Instant alerts & notifications enabled!', 'తక్షణ నోటిఫికేషన్లు ఆన్ చేయబడ్డాయి!'), 'https://gangaya-money-lending.vercel.app/');
          if (typeof toast === 'function') toast(tr('Phone notifications enabled ✓', 'ఫోన్ నోటిఫికేషన్లు ఆన్ అయ్యాయి ✓'));
        }
        if (typeof safeDraw === 'function' && typeof U !== 'undefined') safeDraw();
        return true;
      } else if (!silent && typeof toast === 'function') {
        toast(tr('Please allow Notifications in your browser/phone settings', 'దయచేసి బ్రౌజర్ సెట్టింగ్స్‌లో నోటిఫికేషన్లు అనుమతించండి'));
      }
    } catch (e) {}
  }
  return false;
}
function triggerDeviceNotification(title, body, targetUrl) {
  try {
    if (localStorage.getItem('g_notif_on') === '0') return;
  } catch (e) {}
  try {
    if (typeof window.GangayaAndroid !== 'undefined' && typeof window.GangayaAndroid.notify === 'function') {
      window.GangayaAndroid.notify(title || 'Gangaya Finance', body || '', targetUrl || 'https://gangaya-money-lending.vercel.app/');
      return;
    }
  } catch (e) {}
  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    try {
      if (navigator.serviceWorker && navigator.serviceWorker.ready) {
        navigator.serviceWorker.ready.then((reg) => {
          if (reg && typeof reg.showNotification === 'function') {
            reg.showNotification(title || 'Gangaya Finance', { body: body || '', icon: '/icon-192.png?v=nf5', badge: '/icon-192.png?v=nf5', data: { url: targetUrl || '/' } });
          }
        }).catch(() => {});
        return;
      }
      new Notification(title || 'Gangaya Finance', { body: body || '', icon: '/icon-192.png?v=nf5' });
    } catch (e) {}
  }
}

const _serverGate = {
  checked: typeof fetch !== 'function',
  allowed: typeof fetch !== 'function',
  authenticatedRole: typeof fetch !== 'function' ? 'a' : null,
  ip: '',
  lockEnabled: true,
  allowedIps: [],
  pendingIpRequests: []
};
window.adminIpGate = window.adminIpGate || {
  checked: typeof fetch !== 'function',
  checking: false,
  allowed: typeof fetch !== 'function',
  authenticatedRole: typeof fetch !== 'function' ? 'a' : null,
  ip: '',
  lockEnabled: true,
  allowedIps: [],
  pendingIpRequests: []
};
function syncGateFromServerResponse(data) {
  if (!data || typeof data !== 'object') return;
  const g = window.adminIpGate || (window.adminIpGate = {});
  if (Object.prototype.hasOwnProperty.call(data, 'allowed')) {
    _serverGate.checked = true;
    _serverGate.allowed = Boolean(data.allowed);
    g.checked = true;
    g.allowed = Boolean(data.allowed);
  }
  if (Object.prototype.hasOwnProperty.call(data, 'authenticatedRole')) {
    _serverGate.authenticatedRole = data.authenticatedRole || null;
    g.authenticatedRole = data.authenticatedRole || null;
  } else if (data.staffToken && data.role) {
    _serverGate.authenticatedRole = data.role;
    g.authenticatedRole = data.role;
  }
  if (data.ip) {
    _serverGate.ip = data.ip;
    g.ip = data.ip;
  }
  if (Object.prototype.hasOwnProperty.call(data, 'lockEnabled')) {
    _serverGate.lockEnabled = data.lockEnabled !== false;
    g.lockEnabled = data.lockEnabled !== false;
  }
  if (Object.prototype.hasOwnProperty.call(data, 'hasDedicatedCollectorKey')) {
    g.hasDedicatedCollectorKey = Boolean(data.hasDedicatedCollectorKey);
  }
  if (Object.prototype.hasOwnProperty.call(data, 'admin2faEnabled')) {
    g.admin2faEnabled = Boolean(data.admin2faEnabled);
  }
  if (Object.prototype.hasOwnProperty.call(data, 'customerOtpEnabled')) {
    g.customerOtpEnabled = data.customerOtpEnabled !== false;
  }
  if (Object.prototype.hasOwnProperty.call(data, 'demoPortalEnabled')) {
    _serverGate.demoPortalEnabled = Boolean(data.demoPortalEnabled);
    g.demoPortalEnabled = Boolean(data.demoPortalEnabled);
    if (typeof S === 'object' && S && S.settings) S.settings.demoPortalEnabled = Boolean(data.demoPortalEnabled);
  }
  if (Object.prototype.hasOwnProperty.call(data, 'demoOpenedAt')) {
    _serverGate.demoOpenedAt = Number(data.demoOpenedAt || 0);
    g.demoOpenedAt = Number(data.demoOpenedAt || 0);
    if (typeof S === 'object' && S && S.settings) S.settings.demoOpenedAt = Number(data.demoOpenedAt || 0);
  }
  if (data.demoPhone) {
    _serverGate.demoPhone = data.demoPhone;
    g.demoPhone = data.demoPhone;
  }
  if (Array.isArray(data.allowedIps)) {
    _serverGate.allowedIps = data.allowedIps.slice();
    g.allowedIps = data.allowedIps.slice();
  }
  if (Array.isArray(data.pendingIpRequests)) {
    _serverGate.pendingIpRequests = data.pendingIpRequests.slice();
    g.pendingIpRequests = data.pendingIpRequests.slice();
    if (typeof S === 'object' && S) S.ipRequests = data.pendingIpRequests.slice();
  }
  if (data.firebaseWebConfig && typeof window !== 'undefined') {
    window.__fbWebConfig = data.firebaseWebConfig;
    if (!_isTestMode && typeof prefetchFirebaseAuthSdk === 'function') prefetchFirebaseAuthSdk();
  }
}
function isServerGateChecked() { return _isTestMode ? Boolean(window.adminIpGate && window.adminIpGate.checked) : _serverGate.checked; }
function isServerIpAllowed() { return _isTestMode ? Boolean(window.adminIpGate && window.adminIpGate.allowed) : _serverGate.allowed; }
function getServerStaffRole() { return _isTestMode ? (window.adminIpGate && window.adminIpGate.authenticatedRole) : _serverGate.authenticatedRole; }

async function checkAdminIpGate(force) {
  if (typeof safeFetch !== 'function') return;
  const g = window.adminIpGate;
  if (g.checking || (isServerGateChecked() && !force)) return;
  g.checking = true;
  try {
    const res = await safeFetch('/api/admin-gate?t=' + Date.now(), {
      cache: 'no-store',
      credentials: 'same-origin',
      headers: getStaffHeaders()
    });
    const data = (res && res.ok) ? await safeJson(res) : null;
    if (res && res.ok && data && data.ok !== false) {
      syncGateFromServerResponse(data);
      const srvRole = getServerStaffRole();
      if (srvRole && typeof isAdminUrlPath === 'function' && isAdminUrlPath() && (!U || U.role !== srvRole)) {
        setU({ role: srvRole, owner: srvRole === 'a' });
        if (typeof loadServerDB === 'function') loadServerDB(true);
      } else if (!srvRole && typeof isStaff === 'function' && isStaff()) {
        _staffToken = '';
        setU({ role: null, phone: null });
        try { sessionStorage.removeItem('g_u'); localStorage.removeItem('g_u'); } catch (ex) {}
        S = emptyDB();
      }
    } else {
      syncGateFromServerResponse({ allowed: false, authenticatedRole: null });
    }
  } catch (e) {
    syncGateFromServerResponse({ allowed: false, authenticatedRole: null });
  } finally {
    g.checking = false;
    if (typeof draw === 'function' && typeof U !== 'undefined') draw();
  }
}

async function requestPhoneIpApproval() {
  if (typeof safeFetch !== 'function') return;
  toast(tr('Sending IP approval request to Admin Dashboard & Owner Email...', 'అడ్మిన్ డ్యాష్‌బోర్డ్ & ఈమెయిల్‌కు IP అభ్యర్థన పంపుతోంది...'));
  try {
    const res = await safeFetch('/api/admin-gate', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'request_ip_email' })
    });
    const out = await safeJson(res);
    if (res && res.ok && out && out.ok) {
      toast(tr('IP request logged on Admin Dashboard & approval link emailed ✓', 'అడ్మిన్ డ్యాష్‌బోర్డ్‌లో నమోదైంది & ఈమెయిల్ పంపబడింది ✓'));
    } else {
      toast((out && out.error) || tr('Could not send approval request', 'అభ్యర్థన పంపలేకపోయాము'));
    }
  } catch (e) {
    toast(tr('Network error sending request', 'నెట్‌వర్క్ లోపం'));
  }
}

async function manageAdminIp(action, ipVal, extra) {
  if (typeof safeFetch !== 'function') return;
  try {
    const res = await safeFetch('/api/admin-gate', {
      method: 'POST',
      credentials: 'same-origin',
      headers: getStaffHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(Object.assign({ action, ip: ipVal || '' }, getApiAuthPayload(), extra || {}))
    });
    const out = await safeJson(res);
    if (res && res.ok && out && out.ok) {
      syncGateFromServerResponse(out);
      if (S && S.settings && Array.isArray(out.allowedIps)) {
        S.settings.allowedAdminIps = out.allowedIps.slice();
        S.settings.adminIpLock = out.lockEnabled !== false;
      }
      if (action === 'approve_ip_request') {
        toast(tr('Requested IP approved & added to allowlist ✓', 'కోరిన IP ఆమోదించబడింది & జాబితాలో చేర్చబడింది ✓'));
      } else if (action === 'reject_ip_request') {
        toast(tr('IP access request rejected', 'IP అభ్యర్థన తిరస్కరించబడింది'));
      } else {
        toast(out.lockDisabledOnEmpty
          ? tr('All selected IPs removed & IP Lock turned off ✓', 'ఎంచుకున్న IPలన్నీ తొలగించబడ్డాయి & IP లాక్ ఆఫ్ అయింది ✓')
          : tr('Authorized Admin IPs updated ✓', 'అధీకృత అడ్మిన్ IPలు అప్‌డేట్ అయ్యాయి ✓'));
      }
      draw();
    } else {
      toast((out && out.error) || tr('Failed to update IP list', 'IP అప్‌డేట్ విఫలమైంది'));
    }
  } catch (e) {
    toast(tr('Network error updating IP list', 'నెట్‌వర్క్ లోపం'));
  }
}

function selectAllAdminIps(checked) {
  const boxes = typeof document !== 'undefined' && document.querySelectorAll ? document.querySelectorAll('input[name="ip_sel_chk"]') : [];
  boxes.forEach((b) => { b.checked = Boolean(checked); });
  const master = typeof document !== 'undefined' ? $('#ip_sel_all') : null;
  if (master) master.checked = Boolean(checked);
}

async function removeSelectedAdminIps() {
  const boxes = typeof document !== 'undefined' && document.querySelectorAll ? document.querySelectorAll('input[name="ip_sel_chk"]:checked') : [];
  const ips = Array.from(boxes).map((b) => String(b.value || '').trim()).filter(Boolean);
  if (!ips.length) {
    toast(tr('Select at least one IP address to remove', 'తొలగించడానికి కనీసం ఒక IPని ఎంచుకోండి'));
    return;
  }
  await manageAdminIp('remove_ips', '', { ips });
}

function isDemoPortalEnabledClient() {
  if (typeof window !== 'undefined' && window.adminIpGate && typeof window.adminIpGate.demoPortalEnabled === 'boolean') {
    return window.adminIpGate.demoPortalEnabled;
  }
  return Boolean(typeof S !== 'undefined' && S && S.settings && S.settings.demoPortalEnabled);
}

async function toggleAdminDemoPortal(enable) {
  if (typeof safeFetch !== 'function') return;
  try {
    const res = await safeFetch('/api/admin-gate', {
      method: 'POST',
      credentials: 'same-origin',
      headers: getStaffHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(Object.assign({ action: enable ? 'open_demo' : 'close_demo' }, getApiAuthPayload()))
    });
    const out = await safeJson(res);
    if (res && res.ok && out && out.ok) {
      syncGateFromServerResponse(out);
      if (!enable) {
        try { localStorage.removeItem('g_cust_db'); } catch (e) {}
        toast(tr('Demo Account CLOSED & all temporary demo actions cleared ✓', 'డెమో ఖాతా మూసివేయబడింది & అన్ని డెమో వివరాలు క్లియర్ అయ్యాయి ✓'));
      } else {
        toast(tr('Demo Account OPENED ✓ (Mobile: 9000000001). Isolated sandbox active.', 'డెమో ఖాతా తెరవబడింది ✓ (మొబైల్: 9000000001)'));
      }
      draw();
    } else {
      toast((out && out.error) || tr('Could not update Demo portal status', 'డెమో స్థితి మార్చలేకపోయాము'));
    }
  } catch (e) {
    toast(tr('Network error updating Demo portal', 'నెట్‌వర్క్ లోపం'));
  }
}

function renderAdminDemoControlCard() {
  if (typeof U === 'undefined' || U.role !== 'a') return '';
  const open = isDemoPortalEnabledClient();
  const dPhone = (typeof window !== 'undefined' && window.adminIpGate && window.adminIpGate.demoPhone) || '9000000001';
  return `<div class="card" style="padding:12px 16px;border:1px solid ${open ? 'var(--ok-border)' : 'var(--line)'};border-left:4px solid ${open ? 'var(--ok)' : 'var(--brass)'};display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">
    <div style="flex:1;min-width:220px">
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
        <span class="chip ${open ? 'ok' : 'warn'}">${open ? tr('DEMO ACCOUNT OPEN ✓','డెమో ఖాతా ఓపెన్ ✓') : tr('NO DEMO · CLOSED & CLEARED','డెమో క్లోజ్ · క్లియర్')}</span>
        <b>${tr('Client Portal Demo Account','క్లయింట్ పోర్టల్ డెమో ఖాతా')}</b> <code style="font-size:12px">${esc(dPhone)}</code>
      </div>
      <div class="mute" style="font-size:12px;margin-top:4px">${open
        ? tr('All Client Portal actions (Proofs, Loans, KYC, Chat, Profile) work visibly in isolated Demo Mode only — ZERO data is ever added to Admin records.', 'అన్ని క్లయింట్ ఆప్షన్లు కేవలం డెమోలో మాత్రమే పనిచేస్తాయి — అసలు రికార్డులలో ఏవీ చేర్చబడవు.')
        : tr('Demo login is currently closed & wiped clean. Click Open Demo when you want to inspect or test the Client Portal.', 'డెమో ఖాతా ప్రస్తుతం క్లోజ్ చేయబడింది & క్లియర్ ఉంది. పరిశీలించడానికి Open Demo నొక్కండి.')}</div>
    </div>
    <div class="row" style="gap:8px">
      ${open
        ? `<button type="button" class="bad" onclick="toggleAdminDemoPortal(false)">${tr('Close Demo & Clear All','డెమో క్లోజ్ & క్లియర్')}</button>`
        : `<button type="button" class="gold" onclick="toggleAdminDemoPortal(true)"><svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4 2.5v11l9-5.5z"/></svg> ${tr('Open Demo Account','డెమో ఖాతా తెరువు')}</button>`}
    </div>
  </div>`;
}
if (isAppInstalled()) {
  window.pwaInstalled = true;
  try {
    localStorage.setItem('g_app_installed', '1');
    if (localStorage.getItem('g_notif_on') === null) localStorage.setItem('g_notif_on', '1');
  } catch (e) {}
  enablePhoneNotifications(true);
}
if (typeof navigator !== 'undefined' && navigator.serviceWorker && typeof location !== 'undefined' && /^https?:/.test(location.protocol || '')) {
  try { navigator.serviceWorker.register('/sw.js').catch(() => {}); } catch (e) {}
}
if (typeof addEventListener === 'function') {
  addEventListener('beforeinstallprompt', (e) => {
    try { e.preventDefault(); } catch (x) {}
    if (isAppInstalled()) { window.deferredPwaPrompt = null; return; }
    window.deferredPwaPrompt = e;
    if (typeof safeDraw === 'function' && typeof U !== 'undefined') safeDraw();
  });
  addEventListener('appinstalled', () => {
    window.deferredPwaPrompt = null;
    window.pwaInstalled = true;
    try {
      localStorage.setItem('g_app_installed', '1');
      localStorage.setItem('g_notif_on', '1');
    } catch (e) {}
    enablePhoneNotifications(false);
    if (typeof toast === 'function') toast(tr('App installed! Notifications turned ON.', 'యాప్ ఇన్‌స్టాల్ అయింది! నోటిఫికేషన్లు ఆన్ చేయబడ్డాయి.'));
    if (typeof safeDraw === 'function' && typeof U !== 'undefined') safeDraw();
  });
}

async function triggerPwaInstall() {
  const dp = window.deferredPwaPrompt;
  if (dp && typeof dp.prompt === 'function') {
    try {
      await dp.prompt();
      const ch = await dp.userChoice;
      window.deferredPwaPrompt = null;
      if (ch && ch.outcome === 'accepted') {
        window.pwaInstalled = true;
        try {
          localStorage.setItem('g_app_installed', '1');
          localStorage.setItem('g_notif_on', '1');
        } catch (e) {}
        enablePhoneNotifications(false);
        toast(tr('App added to phone! Notifications enabled.', 'యాప్ జోడించబడింది! నోటిఫికేషన్లు ఆన్ అయ్యాయి.'));
      }
      draw();
      return;
    } catch (e) {}
  }
  openPhoneInstallM();
}

function openPhoneInstallM() {
  const hasPrompt = Boolean(window.deferredPwaPrompt);
  openM(`
    <div style="border-bottom:2px solid var(--brass);padding-bottom:10px;margin-bottom:14px">
      <h3 style="margin:0">${tr('Install Gangaya Finance Phone App', 'గంగయ్య ఫైనాన్స్ ఫోన్ యాప్ ఇన్‌స్టాల్ చేయండి')}</h3>
      <p class="mute" style="margin:4px 0 0">${tr('Install as a 1-tap Home Screen App (Android & iPhone) or download the native Android APK.', 'మీ ఫోన్‌లో యాప్‌గా ఇన్‌స్టాల్ చేయండి లేదా Android APK డౌన్‌లోడ్ చేయండి.')}</p>
    </div>
    <div style="display:grid;gap:12px">
      <div style="background:var(--well);border:1px solid var(--line);border-left:4px solid var(--brass);border-radius:6px;padding:14px">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
          <b>1. ${tr('Android Native APK App (.apk)', 'ఆండ్రాయిడ్ APK యాప్ (.apk)')}</b>
          <span class="chip ok">Android 7+</span>
        </div>
        <p class="mute" style="margin:6px 0 10px;font-size:13px">${tr('Direct installable Android app file with full Aadhaar/Xerox upload, UPI app launch, WhatsApp, and offline retry.', 'ఆధార్/జిరాక్స్ అప్‌లోడ్, UPI యాప్ & వాట్సాప్ సపోర్ట్‌తో పూర్తి ఆండ్రాయిడ్ యాప్.')}</p>
        <a class="btn gold" href="/GangayaFinance.apk" download="GangayaFinance.apk" onclick="markPhoneAppInstalled(true)" style="width:100%">↓ ${tr('Download GangayaFinance.apk (Android App)', 'GangayaFinance.apk డౌన్‌లోడ్ చేయండి')}</a>
      </div>
      <div style="background:var(--well);border:1px solid var(--line);border-left:4px solid var(--ok);border-radius:6px;padding:14px">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
          <b>2. ${tr('Add to Phone Home Screen (Instant PWA)', 'హోమ్ స్క్రీన్ యాప్ (Android & iPhone)')}</b>
          <span class="chip">${tr('Zero Storage', 'ఫోన్ స్పేస్ ఆదా')}</span>
        </div>
        <p class="mute" style="margin:6px 0 10px;font-size:13px">
          ${tr('On Android Chrome: tap Menu (3 dots) -> Add to Home Screen / Install App. On iPhone Safari: tap Share button -> Add to Home Screen.', 'ఆండ్రాయిడ్ క్రోమ్: 3 చుక్కలు -> Add to Home Screen. ఐఫోన్ Safari: Share -> Add to Home Screen.')}
        </p>
        ${hasPrompt ? `<button class="gold" style="width:100%" onclick="closeM();triggerPwaInstall()">+ ${tr('Install Home Screen App Now', 'ఇప్పుడే హోమ్ స్క్రీన్‌కు జోడించు')}</button>` : ''}
      </div>
    </div>
    <div class="row" style="margin-top:14px">
      <button class="ghost" onclick="markPhoneAppInstalled(true);toast(tr('Install prompt hidden ✓','యాప్ ఇన్‌స్టాల్ బటన్ దాచబడింది ✓'))">${tr('Already Installed ✓', 'ఇన్‌స్టాల్ అయింది ✓')}</button>
      <button class="ghost grow" onclick="closeM()">${tr('Close', 'మూసివేయి')}</button>
    </div>
  `);
}

function dedupeApplicationsClient(list) {
  if (!Array.isArray(list)) return [];
  const byPhone = new Map();
  const order = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const phoneKey = String(item.phone || '').replace(/\D+/g, '').slice(-10);
    const key = phoneKey || String(item.id || '');
    if (!key) continue;
    if (!byPhone.has(key)) {
      byPhone.set(key, item);
      order.push(key);
    } else {
      const prev = byPhone.get(key);
      const prevTs = Math.max(prev.updatedAt || 0, prev.ts || 0);
      const itemTs = Math.max(item.updatedAt || 0, item.ts || 0);
      const newer = itemTs >= prevTs ? item : prev;
      const older = itemTs >= prevTs ? prev : item;
      const merged = Object.assign({}, older, newer);
      if (!merged.email && older.email) merged.email = older.email;
      if ((!merged.amt || Number(merged.amt) <= 0) && Number(older.amt) > 0) merged.amt = older.amt;
      byPhone.set(key, merged);
    }
  }
  return order.map(k => byPhone.get(k));
}

function readBootLoginCache() {
  try {
    if (typeof window !== 'undefined' && window.__loginCache && typeof window.__loginCache === 'object') {
      return window.__loginCache;
    }
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem('g_login_cache') : null;
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return (parsed && typeof parsed === 'object') ? parsed : null;
  } catch (e) { return null; }
}
function writeBootLoginCache(info) {
  try {
    const prev = readBootLoginCache() || {};
    const next = Object.assign({}, prev, info || {}, { ts: Date.now() });
    if (typeof window !== 'undefined') window.__loginCache = next;
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('g_login_cache', JSON.stringify(next));
    }
  } catch (e) {}
}
function clearBootLoginCache() {
  try {
    if (typeof window !== 'undefined') window.__loginCache = null;
    if (typeof localStorage !== 'undefined' && typeof localStorage.removeItem === 'function') {
      localStorage.removeItem('g_login_cache');
    }
  } catch (e) {}
  if (typeof window !== 'undefined') window.curPhone = '';
  toast(tr('Cleared login device cache', 'లాగిన్ క్యాష్ క్లియర్ చేయబడింది'));
  if (typeof draw === 'function') draw();
}
function bootCacheInit() {
  try {
    const lc = readBootLoginCache();
    if (lc && lc.phone && /^\d{10}$/.test(lc.phone) && (typeof window !== 'undefined') && !window.curPhone) {
      window.curPhone = lc.phone;
    }
    if (typeof localStorage !== 'undefined') {
      const cachedDb = localStorage.getItem('g_db');
      if (cachedDb) {
        const p = JSON.parse(cachedDb);
        if (p && Array.isArray(p.applications)) S.applications = dedupeApplicationsClient(p.applications);
      }
    }
  } catch (e) {}
}
bootCacheInit();

function mergeUnique(localArr, remoteArr) {
  if (!Array.isArray(localArr)) return Array.isArray(remoteArr) ? remoteArr : [];
  if (!Array.isArray(remoteArr)) return localArr;
  const map = new Map();
  for (const item of localArr) {
    if (item && item.id) map.set(item.id, item);
  }
  for (const item of remoteArr) {
    if (item && item.id) {
      if (!map.has(item.id)) {
        map.set(item.id, item);
      } else {
        const local = map.get(item.id);
        const remoteTs = Math.max(item.ts || 0, item.waitSetAt || 0, item.updatedAt || 0);
        const localTs = Math.max(local.ts || 0, local.waitSetAt || 0, local.updatedAt || 0);
        const localSettled = local.status && local.status !== 'pending';
        const remotePending = item.status === 'pending';
        const allowStatusDowngrade = !(localSettled && remotePending && remoteTs <= localTs);
        if (allowStatusDowngrade && (remoteTs > localTs || (!localSettled && item.status !== local.status) || item.blocked !== local.blocked)) {
          map.set(item.id, Object.assign({}, local, item));
        }
      }
    }
  }
  return [...map.values()];
}

async function loadServerDB(manual){
  if(typeof fetch!=='function')return;
  if(!manual && typeof window!=='undefined'){
    if((window.appNet && window.appNet.syncPending) || window.__saveInFlight || (Date.now() - (window.__lastLocalMutationTs || 0) < 3500)){
      return;
    }
  }
  const net = window.appNet;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    net.online = false;
    net.booting = false;
    net.slow = false;
    net.syncing = false;
    net.loadError = { code: 'OFFLINE', en: 'Device is offline. Please connect to mobile data or Wi-Fi.', te: 'పరికరం ఆఫ్‌లైన్‌లో ఉంది. దయచేసి ఇంటర్నెట్ ఆన్ చేయండి.' };
    window.__initialBootDone = true;
    if (typeof safeDraw === 'function' && typeof U !== 'undefined') safeDraw();
    return;
  }
  net.online = true;
  net.syncing = true;
  net.slow = false;
  net.loadError = null;
  net.booting = false;

  let lagTimer = null;
  let abortTimer = null;
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  lagTimer = setTimeout(() => {
    if (net.syncing) {
      net.slow = true;
    }
  }, 3000);
  if (ctrl) {
    abortTimer = setTimeout(() => {
      try { ctrl.abort(); } catch (e) {}
    }, 12000);
  }

  try{
    const hdrs = getStaffHeaders();
    const hasSavedCustTok = typeof getCustomerToken === 'function' && Boolean(getCustomerToken());
    const isAuthedRole = (typeof U !== 'undefined' && (U.role === 'a' || U.role === 'f' || U.role === 'c')) || hasSavedCustTok;
    const devQs = (typeof dev !== 'undefined' && dev) ? ('&dev=' + encodeURIComponent(dev)) : '';
    const roleQs = (typeof U !== 'undefined' && U.role === 'c') ? '&role=c' : '';
    if (!manual && (isAuthedRole || devQs) && typeof window !== 'undefined' && window.__lastDbEtag) {
      hdrs['If-None-Match'] = window.__lastDbEtag;
    }
    const usePublicCdn = Boolean(!manual && !isAuthedRole && !devQs);
    const fetchOpts = usePublicCdn
      ? { credentials: 'same-origin', headers: hdrs }
      : { cache: 'no-store', credentials: 'same-origin', headers: hdrs };
    if (ctrl) fetchOpts.signal = ctrl.signal;
    const reqUrl = usePublicCdn
      ? '/api/db?lite=1&pub=1'
      : ('/api/db?lite=1' + (manual ? '&fresh=1' : '') + '&t=' + Date.now() + devQs + roleQs);
    const res = await safeFetch(reqUrl, fetchOpts);
    clearTimeout(lagTimer);
    if (abortTimer) clearTimeout(abortTimer);
    if (res && res.status === 304) {
      net.online = true;
      net.syncing = false;
      net.booting = false;
      net.slow = false;
      net.loadError = null;
      net.lastSyncAt = Date.now();
      window.__initialBootDone = true;
      return;
    }
    if(!res || !res.ok){
      throw { status: res ? res.status : 500, message: 'Server returned HTTP ' + (res ? res.status : 'Error') };
    }
    try {
      const et = res.headers && typeof res.headers.get === 'function' ? res.headers.get('etag') : '';
      if (et && typeof window !== 'undefined') window.__lastDbEtag = et;
    } catch (e) {}
    const data = await res.json();
    if (!data || data.ok === false) {
      throw { status: res ? res.status : 500, message: (data && data.error) || 'Invalid server response' };
    }
    if (!_isTestMode && typeof window !== 'undefined' && data && data.appVer && data.appVer !== CLIENT_APP_VER && !window.__appReloadScheduled && !window.__saveInFlight && !(net && net.syncPending)) {
      let alreadyTriedVer = '';
      try { alreadyTriedVer = sessionStorage.getItem('gf_ver_reloaded') || ''; } catch (e) {}
      if (alreadyTriedVer !== String(data.appVer)) {
        window.__appReloadScheduled = true;
        try { sessionStorage.setItem('gf_ver_reloaded', String(data.appVer)); } catch (e) {}
        try { if (window.caches) caches.keys().then(ks => Promise.all(ks.map(k => caches.delete(k)))).catch(() => {}); } catch (ex) {}
        if (typeof toast === 'function') toast(tr('New version available · Reloading app...', 'కొత్త వెర్షన్ అందుబాటులో ఉంది · రీలోడ్ అవుతోంది...'));
        setTimeout(() => { if (typeof hardRefreshApp === 'function') hardRefreshApp(); else if (window.location) window.location.reload(); }, 300);
        return;
      }
    }
    net.online = true;
    net.syncing = false;
    net.booting = false;
    net.slow = false;
    net.loadError = null;
    net.lastSyncAt = Date.now();
    window.__initialBootDone = true;
    if (data && data.firebaseWebConfig && typeof window !== 'undefined') {
      window.__fbWebConfig = data.firebaseWebConfig;
      if (!_isTestMode && typeof prefetchFirebaseAuthSdk === 'function') prefetchFirebaseAuthSdk();
    }

    const prevAlertSnap = {
      reqs: (S.reqs || []).filter(r => r.status === 'pending' || r.status === 'waiting').length,
      proofs: (S.proofs || []).filter(p => p.status === 'pending').length,
      depositProofs: (S.depositProofs || []).filter(p => p && p.status === 'pending').length,
      kyc: Object.values(S.kyc || {}).filter(k => k && k.status === 'submitted' && !k.redo).length,
      pnotes: (S.pnotes || []).filter(n => (n.status || 'approved') === 'pending_review').length,
      bugs: (S.bugs || []).filter(b => b.status === 'open').length,
      unreadClient: (typeof U !== 'undefined' && U.role === 'c') ? (S.notifs || []).filter(n => !n.read).length : 0
    };
    const wasBootedBefore = Boolean(window.__firstSyncDone);

    syncSecurityState(data);
    if (data && data.scope === 'public') {
      if (typeof fetch === 'function' && typeof U !== 'undefined' && U.role === 'c') {
        _custSessionVerified = false;
        setCustomerToken('');
        setU({ role: null, phone: null });
        try { sessionStorage.removeItem('g_u'); localStorage.removeItem('g_u'); } catch (e) {}
        try { localStorage.removeItem('g_cust_db'); } catch (e) {}
        S = emptyDB();
      }
      if (typeof fetch === 'function' && typeof U !== 'undefined' && isStaff()) {
        _staffToken = '';
        setU({ role: null, phone: null });
        try { sessionStorage.removeItem('g_u'); localStorage.removeItem('g_u'); } catch (e) {}
        S = emptyDB();
      }
      if (Array.isArray(data.villages) && data.villages.length) S.villages = mergeUnique(S.villages || [], data.villages);
      if (Array.isArray(data.announcements)) S.announcements = data.announcements;
      if (Array.isArray(data.customFields)) S.customFields = data.customFields;
      if (data.settings) S.settings = Object.assign({}, S.settings || {}, data.settings);
      S.isDemoAccount = false;
      S.isReadOnlyDemo = false;
      window.__firstSyncDone = true;
      if (typeof draw === 'function' && typeof U !== 'undefined' && !_ptConsumeInFlight) draw();
      return;
    }
    if(data && Array.isArray(data.members)){
      if (!isInstalledNativeApp() && !_ephemeralEmailSession && typeof window !== 'undefined' && window.__clearOrphanedWebSessionOnBoot && !window.__ptConsumeInFlight && (data.scope === 'customer' || data.scope === 'staff' || data.scope === 'collector')) {
        window.__clearOrphanedWebSessionOnBoot = false;
        _custSessionVerified = false;
        _custToken = '';
        _staffToken = '';
        setCustomerToken('');
        setU({ role: null, phone: null });
        try { sessionStorage.removeItem('g_u'); sessionStorage.removeItem('g_ctok'); } catch (e) {}
        try { localStorage.removeItem('g_u'); localStorage.removeItem('g_ctok'); localStorage.removeItem('g_cust_db'); } catch (e) {}
        S = emptyDB();
        if (Array.isArray(data.villages) && data.villages.length) S.villages = mergeUnique(S.villages || [], data.villages);
        if (Array.isArray(data.announcements)) S.announcements = data.announcements;
        if (Array.isArray(data.customFields)) S.customFields = data.customFields;
        if (data.settings) S.settings = Object.assign({}, S.settings || {}, data.settings);
        safeFetch('/api/db', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'clear_browser_session' })
        }).catch(() => {});
        window.__firstSyncDone = true;
        if (typeof draw === 'function' && !_ptConsumeInFlight) draw();
        return;
      }
      if (data.scope === 'customer') {
        _custSessionVerified = true;
        if (typeof fetch === 'function' && typeof U !== 'undefined' && isStaff()) {
          _staffToken = '';
          setU({ role: null, phone: null });
          try { sessionStorage.removeItem('g_u'); localStorage.removeItem('g_u'); } catch (e) {}
        }
        const selfMem = data.members[0];
        if (selfMem && selfMem.phone && !_ephemeralEmailSession && typeof U !== 'undefined' && (U.role !== 'c' || U.phone !== selfMem.phone)) {
          setU({ role: 'c', phone: selfMem.phone, secVer: selfMem.secVer || 1 });
        }
      } else if (data.scope === 'staff' || data.scope === 'collector') {
        const srvRole = data.scope === 'collector' ? 'f' : 'a';
        if (typeof fetch === 'function' && typeof U !== 'undefined' && U.role !== srvRole) {
          setU({ role: srvRole, owner: srvRole === 'a' });
        }
      } else if (typeof U !== 'undefined' && U.role === 'c') {
        _custSessionVerified = false;
        setCustomerToken('');
        setU({ role: null, phone: null });
        try { sessionStorage.removeItem('g_u'); localStorage.removeItem('g_u'); } catch (e) {}
        S = emptyDB();
        if (typeof safeDraw === 'function') safeDraw();
        return;
      }
      if (data._rev) S._rev = Number(data._rev);
      const localCount = (S && S.members) ? S.members.length : 0;
      const remoteCount = data.members.length;
      const hasRemoteSec = Boolean((data.locks && Object.keys(data.locks).length > 0) || (data.blocked && Object.keys(data.blocked).length > 0) || (data.blockedPhones && Object.keys(data.blockedPhones).length > 0));

      // CRITICAL PROTECTION: Never overwrite a populated local database with an empty server state!
      if (localCount > 0 && remoteCount === 0 && (typeof isStaff === 'function' && isStaff())) {
        save(); // Push populated local data to re-hydrate cloud database
        try{ localStorage.setItem('g_db', JSON.stringify(S)); }catch(e){}
        if (typeof safeDraw === 'function' && typeof U !== 'undefined') safeDraw();
        return;
      }

      // Scoped customer session: replace only self-scoped arrays cleanly without keeping stale other-member records
      if (data.scope === 'customer') {
        const selfM = data.members[0];
        if (selfM && selfM.id) {
          S.isDemoAccount = Boolean(data.isDemoAccount || data.isReadOnlyDemo || selfM.isDemoAccount || selfM.isReadOnlyDemo);
          S.isReadOnlyDemo = Boolean(data.isReadOnlyDemo || selfM.isReadOnlyDemo);
          S.villages = mergeUnique(S.villages || [], data.villages || []);
          S.members = [selfM];
          S.txns = data.txns || [];
          S.rcpts = data.rcpts || [];
          const prevReqMap = new Map((S.reqs || []).filter(Boolean).map(r => [r.id, r]));
          S.reqs = (data.reqs || []).map(r => {
            const old = r && prevReqMap.get(r.id);
            if (!old) return r;
            const mR = Object.assign({}, r);
            if (!mR.urgencyProofImg && old.urgencyProofImg) mR.urgencyProofImg = old.urgencyProofImg;
            if (!mR.urgencyProofImg2 && old.urgencyProofImg2) mR.urgencyProofImg2 = old.urgencyProofImg2;
            return mR;
          });
          const prevProofMap = new Map((S.proofs || []).filter(Boolean).map(p => [p.id, p]));
          S.proofs = (data.proofs || []).map(p => {
            const old = p && prevProofMap.get(p.id);
            return (old && !p.img && old.img) ? Object.assign({}, p, { img: old.img }) : p;
          });
          S.notifs = data.notifs || [];
          const nextCustKyc = {};
          if (data.kyc && typeof data.kyc === 'object') {
            const prevCustKyc = S.kyc || {};
            for (const [mid, rk] of Object.entries(data.kyc)) {
              if (!rk || typeof rk !== 'object') continue;
              const ok = prevCustKyc[mid] || {};
              const merged = Object.assign({}, ok, rk);
              if (!rk.photo && ok.photo) merged.photo = ok.photo;
              if (!rk.aadharPhoto && ok.aadharPhoto) merged.aadharPhoto = ok.aadharPhoto;
              if (!rk.xeroxPhoto && ok.xeroxPhoto) merged.xeroxPhoto = ok.xeroxPhoto;
              if (!rk.digSign && ok.digSign) merged.digSign = ok.digSign;
              nextCustKyc[mid] = merged;
            }
          }
          S.kyc = nextCustKyc;
          S.chats = data.chats || {};
          S.bugs = data.bugs || [];
          S.pnotes = data.pnotes || [];
          if (Array.isArray(data.applications)) S.applications = data.applications;
          if (Array.isArray(data.deposits)) S.deposits = data.deposits;
          if (Array.isArray(data.depositProofs)) S.depositProofs = data.depositProofs;
          if (Array.isArray(data.restructureReqs)) S.restructureReqs = data.restructureReqs;
          if (data.kycHistory && typeof data.kycHistory === 'object') S.kycHistory = data.kycHistory;
          if (data.guarantorHistory && typeof data.guarantorHistory === 'object') S.guarantorHistory = data.guarantorHistory;
          if (Array.isArray(data.announcements)) S.announcements = data.announcements;
          if (Array.isArray(data.customFields)) S.customFields = data.customFields;
          S.pendingFieldRequests = Array.isArray(data.pendingFieldRequests) ? data.pendingFieldRequests : [];
          S.pendingAdminNotices = Array.isArray(data.pendingAdminNotices) ? data.pendingAdminNotices : [];
          if (data.settings) S.settings = Object.assign({}, S.settings || {}, data.settings);
          if (typeof window !== 'undefined') window.__localMutSeq = (window.__localMutSeq || 0) + 1;
          if (!S.isDemoAccount && !S.isReadOnlyDemo) {
            try{ localStorage.setItem('g_cust_db', JSON.stringify(S)); }catch(e){}
          }
        }
      } else if (remoteCount > 0 || (data.villages && data.villages.length > 0) || hasRemoteSec) {
        if (S.isDemoAccount || S.isReadOnlyDemo) S = emptyDB();
        S.isDemoAccount = false;
        S.isReadOnlyDemo = false;
        scrubDemoLeakFromDb(S);
        if (typeof window !== 'undefined' && (data.scope === 'staff' || data.scope === 'collector')) {
          window.__staffSyncedOnce = true;
          window.__localMutSeq = (window.__localMutSeq || 0) + 1;
        }
        const badTxnIds = ['9vlspwej', '6h4d74eh', '1d0xyz4u'];
        S.villages = mergeUnique(S.villages || [], (data.villages || []).filter(x => !isDemoLeakItem(x)));
        S.members = mergeUnique(S.members || [], (data.members || []).filter(x => !isDemoLeakItem(x)));
        S.txns = mergeUnique(S.txns || [], (data.txns || []).filter(x => !isDemoLeakItem(x))).filter(t => !badTxnIds.includes(t.id));
        S.rcpts = mergeUnique(S.rcpts || [], (data.rcpts || []).filter(x => !isDemoLeakItem(x))).filter(r => !badTxnIds.includes(r.tid) && r.amt !== 1 && !isDemoLeakItem(r));
        S.rcpts.forEach(r => { if (r.amt === 18001) r.amt = 18000; });
        const prevReqMapStaff = new Map((S.reqs || []).filter(Boolean).map(r => [r.id, r]));
        S.reqs = mergeUnique(S.reqs || [], (data.reqs || []).filter(x => !isDemoLeakItem(x))).map(r => {
          const old = r && prevReqMapStaff.get(r.id);
          if (!old) return r;
          const mR = Object.assign({}, r);
          if (!mR.urgencyProofImg && old.urgencyProofImg) mR.urgencyProofImg = old.urgencyProofImg;
          if (!mR.urgencyProofImg2 && old.urgencyProofImg2) mR.urgencyProofImg2 = old.urgencyProofImg2;
          return mR;
        });
        const prevProofMap = new Map((S.proofs || []).filter(Boolean).map(p => [p.id, p]));
        S.proofs = mergeUnique(S.proofs || [], (data.proofs || []).filter(x => !isDemoLeakItem(x))).map(p => {
          const old = p && prevProofMap.get(p.id);
          return (old && !p.img && old.img) ? Object.assign({}, p, { img: old.img }) : p;
        });
        S.notifs = mergeUnique(S.notifs || [], (data.notifs || []).filter(x => !isDemoLeakItem(x)));
        S.deposits = mergeUnique(S.deposits || [], (data.deposits || []).filter(x => !isDemoLeakItem(x)));
        const prevDepProofMap = new Map((S.depositProofs || []).filter(Boolean).map(p => [p.id, p]));
        S.depositProofs = mergeUnique(S.depositProofs || [], (data.depositProofs || []).filter(x => !isDemoLeakItem(x))).map(p => {
          const old = p && prevDepProofMap.get(p.id);
          return (old && !p.img && old.img) ? Object.assign({}, p, { img: old.img }) : p;
        });
        S.restructureReqs = mergeUnique(S.restructureReqs || [], (data.restructureReqs || []).filter(x => !isDemoLeakItem(x)));
        if (data.kycHistory && typeof data.kycHistory === 'object') {
          S.kycHistory = Object.assign({}, S.kycHistory || {}, data.kycHistory);
        }
        if (data.guarantorHistory && typeof data.guarantorHistory === 'object') {
          S.guarantorHistory = Object.assign({}, S.guarantorHistory || {}, data.guarantorHistory);
        }
        S.settings = Object.assign({}, S.settings || {}, data.settings || {});
        const nextKyc = Object.assign({}, S.kyc || {});
        if (data.kyc && typeof data.kyc === 'object') {
          for (const [mid, rk] of Object.entries(data.kyc)) {
            if (!rk || typeof rk !== 'object' || String(mid).startsWith('demo_')) continue;
            const ok = nextKyc[mid] || {};
            const merged = Object.assign({}, ok, rk);
            if (!rk.photo && ok.photo) merged.photo = ok.photo;
            if (!rk.aadharPhoto && ok.aadharPhoto) merged.aadharPhoto = ok.aadharPhoto;
            if (!rk.xeroxPhoto && ok.xeroxPhoto) merged.xeroxPhoto = ok.xeroxPhoto;
            if (!rk.digSign && ok.digSign) merged.digSign = ok.digSign;
            nextKyc[mid] = merged;
          }
        }
        S.kyc = nextKyc;
        S.chats = Object.assign({}, S.chats || {}, data.chats || {});
        S.bugs = mergeUnique(S.bugs || [], data.bugs || []);
        S.pnotes = mergeUnique(S.pnotes || [], data.pnotes || []);
        if (Array.isArray(data.applications)) S.applications = dedupeApplicationsClient(mergeUnique(S.applications || [], data.applications.filter(x => !isDemoLeakItem(x))));
        scrubDemoLeakFromDb(S);
        if (Array.isArray(data.announcements)) S.announcements = data.announcements;
        if (Array.isArray(data.customFields)) S.customFields = data.customFields;
        if (Array.isArray(data.fieldRequests)) S.fieldRequests = data.fieldRequests;
        if (Array.isArray(data.adminNotices)) S.adminNotices = data.adminNotices;
        if (Array.isArray(data.mailLogs)) S.mailLogs = data.mailLogs;
        if (Array.isArray(data.agentRuns)) S.agentRuns = data.agentRuns;
        if (Array.isArray(data.ipRequests)) {
          S.ipRequests = data.ipRequests;
          if (typeof window !== 'undefined' && window.adminIpGate) window.adminIpGate.pendingIpRequests = data.ipRequests.slice();
          _serverGate.pendingIpRequests = data.ipRequests.slice();
        }
        if (data.lastMonthlyReportKey) S.lastMonthlyReportKey = data.lastMonthlyReportKey;
        if (data.lastEveningReportKey) S.lastEveningReportKey = data.lastEveningReportKey;
        syncSecurityState(data);
        try{ localStorage.setItem('g_db', JSON.stringify(S)); }catch(e){}
      }
    }
    window.__firstSyncDone = true;
    if (wasBootedBefore && typeof triggerDeviceNotification === 'function' && typeof U !== 'undefined') {
      if (U.role === 'a' || U.role === 'f') {
        const nr = (S.reqs || []).filter(r => r.status === 'pending' || r.status === 'waiting').length - prevAlertSnap.reqs;
        const np = (S.proofs || []).filter(p => p.status === 'pending').length - prevAlertSnap.proofs;
        const ndp = (S.depositProofs || []).filter(p => p && p.status === 'pending').length - (prevAlertSnap.depositProofs || 0);
        const nk = Object.values(S.kyc || {}).filter(k => k && k.status === 'submitted' && !k.redo).length - prevAlertSnap.kyc;
        const npn = (S.pnotes || []).filter(n => (n.status || 'approved') === 'pending_review').length - prevAlertSnap.pnotes;
        const nb = (S.bugs || []).filter(b => b.status === 'open').length - prevAlertSnap.bugs;
        const notes = [];
        if (nr > 0) notes.push(`${nr} new loan request(s)`);
        if (np > 0) notes.push(`${np} new UPI proof(s)`);
        if (ndp > 0) notes.push(`${ndp} new FD/RD receipt(s)`);
        if (nk > 0) notes.push(`${nk} KYC/Xerox upload(s)`);
        if (npn > 0) notes.push(`${npn} Promissory Note(s) for review`);
        if (nb > 0) notes.push(`${nb} issue report(s)`);
        if (notes.length) {
          triggerDeviceNotification('Gangaya Finance · New Alert', notes.join(', '), 'https://gangaya-money-lending.vercel.app/admin#ac');
        }
      } else if (U.role === 'c') {
        const curMem = (S.members || []).find(x => x.phone === U.phone);
        const curUnread = (S.notifs || []).filter(n => curMem && n.mid === curMem.id && !n.read);
        if (curUnread.length > prevAlertSnap.unreadClient && curUnread.length > 0) {
          const latest = curUnread[curUnread.length - 1];
          triggerDeviceNotification('Gangaya Finance', tr(latest.en, latest.te), 'https://gangaya-money-lending.vercel.app/');
        }
      }
    }
    if (net.syncPending) save();
    if (typeof safeDraw === 'function' && typeof U !== 'undefined') safeDraw();
  }catch(e){
    clearTimeout(lagTimer);
    if (abortTimer) clearTimeout(abortTimer);
    net.syncing = false;
    net.booting = false;
    net.slow = false;
    window.__initialBootDone = true;
    const isOfflineNow = (typeof navigator !== 'undefined' && navigator.onLine === false) || (e && e.name === 'TypeError' && /fetch|network/i.test(String(e.message || '')));
    if (isOfflineNow) {
      net.online = false;
      net.loadError = { code: 'OFFLINE', en: 'No internet connection. Unable to reach cloud server.', te: 'ఇంటర్నెట్ కనెక్షన్ లేదు. సర్వర్‌ను చేరుకోలేకపోయాము.' };
    } else if (e && e.name === 'AbortError') {
      net.loadError = { code: 'TIMEOUT', en: 'Network request timed out due to heavy lag. Please try again.', te: 'నెట్‌వర్క్ నెమ్మదిగా ఉండటం వలన సమయం ముగిసింది. దయచేసి మళ్లీ ప్రయత్నించండి.' };
    } else {
      net.loadError = { code: (e && e.status) ? ('HTTP ' + e.status) : 'SYNC_ERR', en: (e && e.message) || 'Failed to load data from server.', te: 'సర్వర్ నుండి వివరాలు లోడ్ చేయడంలో లోపం జరిగింది.' };
    }
    if (typeof U !== 'undefined' && U.role === 'c' && !_custSessionVerified && !isOfflineNow && !(e && e.name === 'AbortError') && e && (e.status === 401 || e.status === 403)) {
      setCustomerToken('');
      setU({ role: null, phone: null });
      try { sessionStorage.removeItem('g_u'); localStorage.removeItem('g_u'); } catch (ex) {}
    }
    if (typeof safeDraw === 'function' && typeof U !== 'undefined') safeDraw();
  }
}
if (typeof addEventListener === 'function') {
  addEventListener('offline', () => {
    if (window.appNet) {
      window.appNet.online = false;
      window.appNet.booting = false;
      window.appNet.slow = false;
    }
    if (typeof toast === 'function') toast(tr('You are offline · Local cache active', 'మీరు ఆఫ్‌లైన్‌లో ఉన్నారు · లోకల్ డేటా చూపబడుతోంది'));
    if (typeof safeDraw === 'function' && typeof U !== 'undefined') safeDraw();
  });
  addEventListener('online', () => {
    if (window.appNet) {
      window.appNet.online = true;
      window.appNet.loadError = null;
      window.appNet.dismissedOffline = false;
    }
    if (typeof toast === 'function') toast(tr('Back online · Syncing with cloud...', 'మళ్లీ ఆన్‌లైన్‌లోకి వచ్చారు · సింక్ అవుతోంది...'));
    retryCloudSync(false);
  });
  addEventListener('error', ev => {
    if (ev && ev.message && !/Script error|ResizeObserver/i.test(ev.message)) {
      const canShowDiag = Boolean(_debugAllowed);
      window.__appFatalError = {
        code: 'RUNTIME_ERR',
        message: canShowDiag ? ev.message : tr('An unexpected display error occurred. Please reload the app.', 'అనుకోని సాంకేతిక లోపం జరిగింది. దయచేసి యాప్ రీలోడ్ చేయండి.'),
        detail: canShowDiag && ev.filename ? (ev.filename.split('/').pop() + ':' + ev.lineno) : ''
      };
      if (typeof draw === 'function' && typeof U !== 'undefined') { try { draw(); } catch (e) {} }
    }
  });
  addEventListener('unhandledrejection', ev => {
    const r = ev && ev.reason;
    const msg = r && r.message ? r.message : String(r || '');
    if (msg && /ReferenceError|TypeError|SyntaxError/i.test(msg)) {
      const canShowDiag = Boolean(_debugAllowed);
      window.__appFatalError = {
        code: 'ASYNC_ERR',
        message: canShowDiag ? msg : tr('An unexpected operation error occurred. Please retry.', 'అనుకోని సాంకేతిక లోపం జరిగింది. దయచేసి మళ్లీ ప్రయత్నించండి.')
      };
      if (typeof draw === 'function' && typeof U !== 'undefined') { try { draw(); } catch (e) {} }
    }
  });
}

S.settings=S.settings||{upiId:'gangaya@upi',adminPhone:'9000000000',firm:'Gangaya Finance',adminEmail:'',emailAlerts:true,monthlyEmailReport:true};
if(S.settings.adminEmail===undefined)S.settings.adminEmail='';
S.reqs=S.reqs||[];S.chats=S.chats||{};S.bugs=S.bugs||[];S.rcpts=S.rcpts||[];S.kyc=S.kyc||{};S.locks=S.locks||{};S.blocked=S.blocked||{};S.blockedPhones=S.blockedPhones||{};S.applications=S.applications||[];S.announcements=S.announcements||[];S.customFields=S.customFields||[];S.mailLogs=S.mailLogs||[];
const dev=(()=>{try{return localStorage.g_dev||(localStorage.g_dev='d_'+uid())}catch(e){return 'd_'+uid()}})();
let U={role:null,phone:null};
let _lastUserInteractTs = Date.now();
function markWebUserActiveNow() {
  const now = Date.now();
  _lastUserInteractTs = now;
  try {
    if (typeof window !== 'undefined') window.__clearOrphanedWebSessionOnBoot = false;
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem('g_web_tab_alive', '1');
      sessionStorage.setItem('g_web_last_act', String(now));
    }
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('g_web_last_act', String(now));
      localStorage.removeItem('g_web_closed_at');
    }
  } catch (e) {}
}
try{
  const nativeBoot = isInstalledNativeApp();
  if (nativeBoot) {
    const savedU=(typeof sessionStorage!=='undefined'&&sessionStorage.getItem('g_u'))||(typeof localStorage!=='undefined'&&localStorage.getItem('g_u'));
    if(savedU)U=JSON.parse(savedU)||U;
  } else {
    const hasTabAlive = (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('g_web_tab_alive') === '1');
    const savedTabU = (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('g_u')) || '';
    const navEntries = (typeof performance !== 'undefined' && typeof performance.getEntriesByType === 'function') ? performance.getEntriesByType('navigation') : [];
    const navType = (navEntries && navEntries[0] && navEntries[0].type) ? navEntries[0].type : '';
    const isReload = navType === 'reload';
    const closedAt = Number((typeof localStorage !== 'undefined' && localStorage.getItem('g_web_closed_at')) || 0);
    const lastAct = Number(((typeof sessionStorage !== 'undefined' && sessionStorage.getItem('g_web_last_act')) || (typeof localStorage !== 'undefined' && localStorage.getItem('g_web_last_act'))) || 0);
    const isAuthCallback = Boolean(
      (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('gf_fb_redirect_role')) ||
      (typeof location !== 'undefined' && /[?&](pt|rt)=/.test(location.search || ''))
    );
    const closedTooLong = Boolean(closedAt > 0 && (Date.now() - closedAt) > WEB_CLOSE_GAP_MS && !isReload);
    const idleTooLong = Boolean(lastAct > 0 && (Date.now() - lastAct) > WEB_IDLE_TIMEOUT_MS);
    const freshWindow = Boolean(!hasTabAlive || !savedTabU);
    if (!isAuthCallback && _isRealBrowserDom && typeof fetch === 'function' && (freshWindow || closedTooLong || idleTooLong)) {
      U = { role: null, phone: null };
      if (typeof window !== 'undefined') window.__clearOrphanedWebSessionOnBoot = true;
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.removeItem('g_u');
        sessionStorage.removeItem('g_ctok');
        sessionStorage.removeItem('g_web_last_act');
      }
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem('g_u');
        localStorage.removeItem('g_ctok');
        localStorage.removeItem('g_cust_db');
        localStorage.removeItem('g_web_last_act');
      }
    } else if (savedTabU) {
      U = JSON.parse(savedTabU) || U;
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem('g_u');
        localStorage.removeItem('g_ctok');
      }
    }
    if (typeof sessionStorage !== 'undefined') sessionStorage.setItem('g_web_tab_alive', '1');
    if (typeof localStorage !== 'undefined') localStorage.removeItem('g_web_closed_at');
  }
}catch(e){}
const setU=(u,opts)=>{
  U=u;
  try{
    const keepNative = isInstalledNativeApp();
    if((opts&&opts.ephemeral)||(u&&u.ephemeral)||_ephemeralEmailSession){
      if(typeof sessionStorage!=='undefined')sessionStorage.removeItem('g_u');
      if(typeof localStorage!=='undefined')localStorage.removeItem('g_u');
    }else if(!u||!u.role){
      if(typeof sessionStorage!=='undefined')sessionStorage.removeItem('g_u');
      if(typeof localStorage!=='undefined')localStorage.removeItem('g_u');
    }else{
      const str=JSON.stringify(u);
      if(typeof sessionStorage!=='undefined')sessionStorage.setItem('g_u',str);
      if(typeof localStorage!=='undefined'){
        if(keepNative)localStorage.setItem('g_u',str);
        else localStorage.removeItem('g_u');
      }
    }
  }catch(e){}
};
let _dbIdxCache = null;
function getDbIndexes() {
  const mArr = Array.isArray(S.members) ? S.members : [];
  const vArr = Array.isArray(S.villages) ? S.villages : [];
  const tArr = Array.isArray(S.txns) ? S.txns : [];
  const mut = (typeof window !== 'undefined' && window.__localMutSeq) || 0;
  const rev = Number(S._rev || 1);
  if (
    _dbIdxCache &&
    _dbIdxCache.mArr === mArr && _dbIdxCache.mLen === mArr.length &&
    _dbIdxCache.vArr === vArr && _dbIdxCache.vLen === vArr.length &&
    _dbIdxCache.tArr === tArr && _dbIdxCache.tLen === tArr.length &&
    _dbIdxCache.mut === mut && _dbIdxCache.rev === rev
  ) {
    return _dbIdxCache;
  }
  const memberById = new Map();
  for (let i = 0; i < mArr.length; i++) {
    const m = mArr[i];
    if (m && m.id) memberById.set(m.id, m);
  }
  const villageById = new Map();
  for (let i = 0; i < vArr.length; i++) {
    const v = vArr[i];
    if (v && v.id) villageById.set(v.id, v);
  }
  const txnsByMid = new Map();
  for (let i = 0; i < tArr.length; i++) {
    const t = tArr[i];
    if (!t || !t.mid) continue;
    let bucket = txnsByMid.get(t.mid);
    if (!bucket) { bucket = []; txnsByMid.set(t.mid, bucket); }
    bucket.push(t);
  }
  const todayKey = ist();
  const paidTodaySet = new Set();
  for (let i = 0; i < tArr.length; i++) {
    const t = tArr[i];
    if (t && t.type === 'pay' && t.d === todayKey && t.mid) paidTodaySet.add(t.mid);
  }
  _dbIdxCache = {
    mArr, mLen: mArr.length,
    vArr, vLen: vArr.length,
    tArr, tLen: tArr.length,
    mut, rev,
    memberById,
    villageById,
    txnsByMid,
    paidTodaySet,
    cycleCache: new Map(),
    paidCache: new Map(),
    trustCache: new Map()
  };
  return _dbIdxCache;
}
const mem=id=>id?getDbIndexes().memberById.get(id):undefined;
const vil=id=>(id&&getDbIndexes().villageById.get(id))||{name:'-',te:'-',day:''};
const vl=v=>v?tr(v.name||'General',v.te||v.name||'సాధారణ'):tr('General','సాధారణ'),nm=m=>m?tr(m.name||'Borrower',m.te||m.name||'సభ్యుడు'):tr('Deleted Member','తొలగించిన సభ్యుడు');
function loanCycle(m) {
  if (!m) return { hasLoan: false, isClosed: true, due: 0, totalPaid: 0, allRepay: 0, allAmt: 0, amt: 0, repay: 0, inst: 0, totalInst: 0, paidCount: 0, remInst: 0, activePaid: 0, activeLoan: null };
  const idx = getDbIndexes();
  if (idx.cycleCache.has(m.id)) return idx.cycleCache.get(m.id);
  const rawList = idx.txnsByMid.get(m.id) || [];
  const allTxns = rawList.slice().sort((a,b) => (a.ts||0) - (b.ts||0));
  const loans = allTxns.filter(t => t.type === 'loan');
  const allPays = allTxns.filter(t => t.type === 'pay');
  const allLoanRepay = loans.reduce((s,t) => s + (t.repay || 0), 0);
  const allLoanAmt = loans.reduce((s,t) => s + (t.amt || 0), 0);
  const totalPaid = allPays.reduce((s,t) => s + (t.amt || 0), 0);
  idx.paidCache.set(m.id, totalPaid);
  const netDue = Math.max(0, allLoanRepay - totalPaid);

  if (loans.length === 0 || netDue <= 0) {
    const lastLoan = loans[loans.length - 1] || { amt: 0, repay: 0, inst: 0 };
    const closedRes = {
      hasLoan: loans.length > 0,
      isClosed: true,
      due: 0,
      totalPaid,
      allRepay: allLoanRepay,
      allAmt: allLoanAmt,
      amt: lastLoan.amt || 0,
      repay: lastLoan.repay || 0,
      inst: lastLoan.inst || 0,
      totalInst: 0,
      paidCount: 0,
      remInst: 0,
      activePaid: 0,
      activeLoan: null
    };
    idx.cycleCache.set(m.id, closedRes);
    return closedRes;
  }

  // Active open loan exists
  const activeLoan = loans[loans.length - 1];
  const priorLoans = loans.slice(0, loans.length - 1);
  const priorRepay = priorLoans.reduce((s,t) => s + (t.repay || 0), 0);
  const activePaid = Math.max(0, totalPaid - priorRepay);

  const lAmt = activeLoan.amt || 0;
  const lRepay = activeLoan.repay || lAmt;
  const lInst = (activeLoan.inst && activeLoan.inst > 0) ? activeLoan.inst : Math.max(1, Math.round(lRepay / 20));
  const rawTotalInst = Math.ceil(lRepay / lInst);
  const totalInst = Math.min(80, Math.max(1, rawTotalInst));
  const paidCount = Math.min(totalInst, Math.floor(activePaid / lInst));
  const remInst = Math.max(0, Math.ceil(netDue / lInst));

  const openRes = {
    hasLoan: true,
    isClosed: false,
    due: netDue,
    totalPaid,
    allRepay: allLoanRepay,
    allAmt: allLoanAmt,
    amt: lAmt,
    repay: lRepay,
    inst: lInst,
    totalInst,
    paidCount,
    remInst,
    activePaid,
    activeLoan
  };
  idx.cycleCache.set(m.id, openRes);
  return openRes;
}
const loanOf = m => { const c = loanCycle(m); return { amt: c.amt, repay: c.repay, inst: c.inst, allRepay: c.allRepay, allAmt: c.allAmt, isClosed: c.isClosed }; };
const paidOf = m => m ? loanCycle(m).totalPaid : 0;
const due = m => loanCycle(m).due;

const URGENCY_CATS = {
  medical: { en: 'Medical Emergency', te: 'వైద్య అత్యవసరం' },
  education: { en: 'Education / Exam Fees', te: 'విద్య / పరీక్ష ఫీజు' },
  funeral_family: { en: 'Family Bereavement / Crisis', te: 'కుటుంబ అత్యవసర పరిస్థితి' },
  crop_business: { en: 'Crop / Livelihood Emergency', te: 'పంట / జీవనోపాధి అత్యవసరం' },
  housing_repair: { en: 'Disaster / Urgent House Repair', te: 'ఇంటి మరమ్మతు అత్యవసరం' }
};

function getIstQuarterInfo(d) {
  const ymd = (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.trim())) ? d.trim() : ist();
  const year = Number(ymd.slice(0, 4)) || new Date().getUTCFullYear();
  const month = Number(ymd.slice(5, 7)) || 1;
  const quarter = Math.floor((month - 1) / 3) + 1;
  const spans = ['', 'Jan-Mar', 'Apr-Jun', 'Jul-Sep', 'Oct-Dec'];
  const nextQuarter = quarter === 4 ? 1 : quarter + 1;
  const nextYear = quarter === 4 ? year + 1 : year;
  const nextMonths = ['', '01', '04', '07', '10'];
  const nextNames = ['', 'Jan 1', 'Apr 1', 'Jul 1', 'Oct 1'];
  return {
    ymd,
    year,
    quarter,
    key: `${year}-Q${quarter}`,
    label: `Q${quarter} ${year} (${spans[quarter]})`,
    nextQuarterKey: `${nextYear}-Q${nextQuarter}`,
    nextQuarterStart: `${nextYear}-${nextMonths[nextQuarter]}-01`,
    nextQuarterLabel: `Q${nextQuarter} ${nextYear} (${nextNames[nextQuarter]})`
  };
}

function getMemberQuarterlyUrgencyStatus(mid, dateStr) {
  const qInfo = getIstQuarterInfo(dateStr || ist());
  const allUrg = (S.reqs || []).filter(r => r && r.mid === mid && (r.isUrgent || r.kind === 'urgency')).slice().sort((a, b) => (b.ts || 0) - (a.ts || 0));
  const curQuarterReqs = allUrg.filter(r => (r.quarterKey || getIstQuarterInfo(r.d).key) === qInfo.key);
  const usedReq = curQuarterReqs.find(r => r.status !== 'rejected') || null;
  const activePendReq = curQuarterReqs.find(r => r.status === 'pending' || r.status === 'waiting') || allUrg.find(r => r.status === 'pending' || r.status === 'waiting') || null;
  const lastRejectedReq = !usedReq ? (curQuarterReqs.find(r => r.status === 'rejected') || null) : null;
  const m = mem(mid);
  const blocked = Boolean(!m || m.blocked || isPhoneBlocked(m.phone));
  return {
    qInfo,
    eligible: Boolean(m && !blocked && !usedReq),
    blocked,
    usedReq,
    activePendReq,
    lastRejectedReq,
    history: allUrg
  };
}

function borrowerTrustScore(m) {
  if (!m) return { score: 550, tier: 'New Member', closedLoans: 0, totalPays: 0, kycOk: false, limit: 10000, streak: 0, nextTierName: 'Silver', nextTierScore: 620, nextTierLimit: 15000, tierPct: 0 };
  const idx = getDbIndexes();
  if (idx.trustCache.has(m.id)) return idx.trustCache.get(m.id);
  const txns = (idx.txnsByMid.get(m.id) || []).slice().sort((a,b) => (a.ts||0) - (b.ts||0));
  const loans = txns.filter(t => t.type === 'loan');
  const pays = txns.filter(t => t.type === 'pay');
  const totalPaid = pays.reduce((s,t) => s + (t.amt || 0), 0);
  let cumRepay = 0;
  let closedLoans = 0;
  for (const ln of loans) {
    cumRepay += (ln.repay || ln.amt || 0);
    if (totalPaid >= cumRepay && cumRepay > 0) closedLoans++;
  }
  const cyc = loanCycle(m);
  const streak = cyc ? cyc.paidCount : pays.length;
  const kycOk = Boolean(S.kyc && S.kyc[m.id] && S.kyc[m.id].status === 'verified');
  const isBlk = isPhoneBlocked(m.phone);
  let score = 550 + Math.min(180, closedLoans * 60) + Math.min(120, pays.length * 6) + (kycOk ? 50 : 0) - (isBlk ? 150 : 0);
  score = Math.max(300, Math.min(900, score));
  let tier = tr('Starter', 'ప్రారంభం');
  let limit = 10000;
  let nextTierName = tr('Silver', 'సిల్వర్');
  let nextTierScore = 620;
  let nextTierLimit = 15000;
  let prevTierScore = 550;
  if (score >= 800) {
    tier = tr('Platinum', 'ప్లాటినం'); limit = 50000;
    nextTierName = tr('Max Tier Reached', 'అత్యున్నత స్థాయి'); nextTierScore = 900; nextTierLimit = 50000; prevTierScore = 800;
  } else if (score >= 700) {
    tier = tr('Gold', 'గోల్డ్'); limit = 30000;
    nextTierName = tr('Platinum', 'ప్లాటినం'); nextTierScore = 800; nextTierLimit = 50000; prevTierScore = 700;
  } else if (score >= 620) {
    tier = tr('Silver', 'సిల్వర్'); limit = 15000;
    nextTierName = tr('Gold', 'గోల్డ్'); nextTierScore = 700; nextTierLimit = 30000; prevTierScore = 620;
  }
  if (isBlk) limit = 0;
  const tierPct = Math.max(0, Math.min(100, Math.round(((score - prevTierScore) / Math.max(1, nextTierScore - prevTierScore)) * 100)));
  const out = { score, tier, closedLoans, totalPays: pays.length, kycOk, limit, streak, nextTierName, nextTierScore, nextTierLimit, tierPct };
  idx.trustCache.set(m.id, out);
  return out;
}

/* ---------- Dynamic Tiers (#5/#19), Late Fees (#2), FD/RD Savings (#12), Chart (#3), Offline Sync (#15) ---------- */
const FD_PLANS_CLIENT = [
  { id: 'FD-6M', kind: 'fd', label: '6 Months Fixed Deposit', te: '6 నెలల ఫిక్స్‌డ్ డిపాజిట్', months: 6, tenureDays: 180, annualRatePct: 7.5, bankRatePct: 6.5, earlyCloseRatePa: 4.5, minAmount: 5000, prematurePenaltyPct: 2.0 },
  { id: 'FD-12M', kind: 'fd', label: '12 Months Fixed Deposit', te: '12 నెలల ఫిక్స్‌డ్ డిపాజిట్', months: 12, tenureDays: 365, annualRatePct: 8.25, bankRatePct: 7.0, earlyCloseRatePa: 5.0, minAmount: 5000, prematurePenaltyPct: 2.0 },
  { id: 'FD-24M', kind: 'fd', label: '24 Months Fixed Deposit', te: '24 నెలల ఫిక్స్‌డ్ డిపాజిట్', months: 24, tenureDays: 730, annualRatePct: 8.5, bankRatePct: 7.0, earlyCloseRatePa: 5.0, minAmount: 10000, prematurePenaltyPct: 2.0 }
];
const RD_PLANS_CLIENT = [
  { id: 'RD-20W', kind: 'rd', label: '20 Weeks Weekly RD', te: '20 వారాల రికరింగ్ డిపాజిట్', weeks: 20, tenureDays: 140, annualRatePct: 7.0, bankRatePct: 6.0, earlyCloseRatePa: 4.0, minWeekly: 250, prematurePenaltyPct: 2.0 },
  { id: 'RD-40W', kind: 'rd', label: '40 Weeks Weekly RD', te: '40 వారాల రికరింగ్ డిపాజిట్', weeks: 40, tenureDays: 280, annualRatePct: 7.75, bankRatePct: 6.5, earlyCloseRatePa: 4.5, minWeekly: 250, prematurePenaltyPct: 2.0 },
  { id: 'RD-52W', kind: 'rd', label: '52 Weeks Annual RD', te: '52 వారాల వార్షిక RD', weeks: 52, tenureDays: 364, annualRatePct: 8.0, bankRatePct: 6.5, earlyCloseRatePa: 4.5, minWeekly: 500, prematurePenaltyPct: 2.0 }
];
function getDepositPlanClient(planId) {
  const id = String(planId || '').toUpperCase();
  return FD_PLANS_CLIENT.concat(RD_PLANS_CLIENT).find(p => p.id === id) || null;
}
function addDaysIsoClient(iso, days) {
  const b = new Date(String(iso || ist()).slice(0, 10) + 'T00:00:00Z');
  if (isNaN(b.getTime())) return ist();
  b.setUTCDate(b.getUTCDate() + Number(days || 0));
  return b.toISOString().slice(0, 10);
}
function calcDynamicLoanOfferClient(m, amount, weeks) {
  const ts = m ? borrowerTrustScore(m) : { score: 550, tier: 'Starter', limit: 10000 };
  const score = Number(ts.score || 550);
  const amt = Math.max(0, Math.round(Number(amount || 0)));
  const wks = Math.max(4, Math.min(52, Math.round(Number(weeks || 20) || 20)));
  let tierName = 'Standard';
  let flatFeePct = 20;
  if (score >= 800) { tierName = 'Platinum'; flatFeePct = 16; }
  else if (score >= 700) { tierName = 'Gold'; flatFeePct = 18; }
  else if (score >= 620) { tierName = 'Silver'; flatFeePct = 19; }
  const repay = amt > 0 ? Math.round(amt * (1 + (flatFeePct / 100) * (wks / 20))) : 0;
  const interestAmt = Math.max(0, repay - amt);
  const weekly = repay > 0 ? Math.max(1, Math.round(repay / wks)) : 0;
  const annualizedYieldPct = Math.round(((flatFeePct * (52 / 20)) * 10)) / 10;
  return { score, tierName, creditLimit: ts.limit, flatFeePct, annualizedYieldPct, amount: amt, weeks: wks, repay, interestAmt, weekly };
}
function computeLateFeeClient(m) {
  const cfg = (S.settings && S.settings.lateFeeConfig) || {};
  const enabled = cfg.enabled !== false;
  const graceDays = Math.max(0, Math.min(30, Number(cfg.graceDays ?? 3)));
  const weeklyFee = Math.max(0, Math.min(2000, Number(cfg.feePerWeekRs ?? cfg.weeklyFee ?? 50)));
  const maxPct = Math.max(0, Math.min(30, Number(cfg.maxCapPct ?? cfg.maxPct ?? 10)));
  const d = m ? due(m) : 0;
  const c = m ? loanCycle(m) : { isClosed: true, amt: 0, inst: 0, activeLoan: null };
  if (!enabled || !m || d <= 0 || c.isClosed) {
    return { enabled, overdueDays: 0, overdueWeeks: 0, lateFee: 0, netWithLateFee: d, graceDays, weeklyFee, maxPct };
  }
  const activeLoan = c.activeLoan || {};
  const todayYmd = ist();
  const holidayUntil = String(activeLoan.holidayUntilDate || '').slice(0, 10);
  if (holidayUntil && todayYmd <= holidayUntil) {
    return { enabled, overdueDays: 0, overdueWeeks: 0, lateFee: 0, netWithLateFee: d, graceDays, weeklyFee, maxPct, isHolidayPaused: true, holidayUntilDate: holidayUntil };
  }
  const pays = (S.txns || []).filter(t => t.mid === m.id && t.type === 'pay').sort((a, b) => (a.ts || 0) - (b.ts || 0));
  const loans = (S.txns || []).filter(t => t.mid === m.id && t.type === 'loan').sort((a, b) => (a.ts || 0) - (b.ts || 0));
  const lastPayTs = pays.length ? (pays[pays.length - 1].ts || Date.now()) : (loans.length ? (loans[loans.length - 1].ts || Date.now()) : Date.now());
  const daysSince = Math.max(0, Math.floor((Date.now() - lastPayTs) / 86400000));
  const holidayWeeks = Math.max(0, Math.min(4, Number(activeLoan.holidayWeeks || 0)));
  const dueCycleDays = 7 + graceDays + (pays.length === 0 ? holidayWeeks * 7 : 0);
  const overdueDays = Math.max(0, daysSince - dueCycleDays);
  const overdueWeeks = overdueDays > 0 ? Math.ceil(overdueDays / 7) : 0;
  const capRs = Math.round(((c.amt || 0) * maxPct) / 100);
  const lateFee = Math.min(capRs || (weeklyFee * 4), overdueWeeks * weeklyFee);
  return { enabled, overdueDays, overdueWeeks, lateFee, netWithLateFee: d + lateFee, graceDays, weeklyFee, maxPct };
}
function getGuarantorHistoryList(mid) {
  if (!mid) return [];
  const arr = (S.guarantorHistory && Array.isArray(S.guarantorHistory[mid])) ? S.guarantorHistory[mid] : [];
  if (arr.length) return arr;
  const m = mem(mid);
  if (m && m.guarantor && m.guarantor.name) {
    return [Object.assign({ version: 1, d: m.guarantor.updatedAt ? new Date(m.guarantor.updatedAt).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) : ist() }, m.guarantor)];
  }
  return [];
}
function getActiveLoanRestructureLock(m) {
  if (!m) return { activeLoan: null, reqs: [], pendingReq: null, approvedReq: null, isLocked: false, endDate: '', holidayUntilDate: '', nextDueDate: '' };
  const c = loanCycle(m);
  const al = (!c.isClosed && c.activeLoan) ? c.activeLoan : null;
  const allReqs = (S.restructureReqs || []).filter(r => r && r.mid === m.id);
  const loanReqs = al
    ? allReqs.filter(r => (al.id && r.loanId === al.id) || (!r.loanId && (!al.d || !r.d || r.d >= al.d)))
    : allReqs;
  const pendingReq = loanReqs.find(r => r.status === 'pending') || null;
  const approvedReq = loanReqs.slice().reverse().find(r => r.status === 'approved') || null;
  const isLocked = Boolean(al && (al.restructuredAt || al.restructureLocked || approvedReq));
  const endDate = al
    ? String(al.dueEndDate || (approvedReq && approvedReq.newEndDate) || addDaysIsoClient(al.d || ist(), (al.tenure || 20) * 7)).slice(0, 10)
    : '';
  const holidayUntilDate = al ? String(al.holidayUntilDate || (approvedReq && approvedReq.holidayUntilDate) || '').slice(0, 10) : '';
  const nextDueDate = al ? String(al.nextDueDate || (approvedReq && approvedReq.nextDueDate) || '').slice(0, 10) : '';
  return { activeLoan: al, reqs: loanReqs, pendingReq, approvedReq, isLocked, endDate, holidayUntilDate, nextDueDate };
}
function computeDepositMetricsClient(dep) {
  if (!dep) return null;
  const pCode = dep.planCode || dep.planId;
  const plan = getDepositPlanClient(pCode) || {};
  const kind = String(dep.type || dep.kind || plan.kind || 'fd').toLowerCase();
  const isRd = kind === 'rd';
  const ratePct = Number(dep.ratePa || dep.ratePct || plan.annualRatePct || (isRd ? 7.75 : 8.25));
  const bankRatePct = Number(dep.bankCompareRatePa || dep.bankRatePct || plan.bankRatePct || (isRd ? 6.5 : 7.0));
  const earlyCloseRatePa = Number(dep.earlyCloseRatePa || plan.earlyCloseRatePa || (isRd ? 4.5 : 5.0));
  const penaltyPct = Number(dep.earlyClosePenaltyPct ?? dep.prematurePenaltyPct ?? plan.earlyClosePenaltyPct ?? plan.prematurePenaltyPct ?? 2.0);
  const todayIso = ist();
  const startIso = String(dep.startDate || dep.d || todayIso).slice(0, 10);
  const tenureDays = Math.max(30, Number(dep.tenureDays || plan.tenureDays || 365));
  const maturityDate = String(dep.maturityDate || addDaysIsoClient(startIso, tenureDays)).slice(0, 10);
  const sMs = Date.parse(startIso + 'T00:00:00Z') || Date.now();
  const cMs = Date.parse(todayIso + 'T00:00:00Z') || Date.now();
  const elapsedDays = Math.max(0, Math.floor((cMs - sMs) / 86400000));
  const actIso = dep.activatedDate ? String(dep.activatedDate).slice(0, 10) : '';
  const lockAnchorDate = (actIso && actIso > startIso) ? actIso : startIso;
  const lMs = Date.parse(lockAnchorDate + 'T00:00:00Z') || sMs;
  const lockElapsedDays = Math.max(0, Math.floor((cMs - lMs) / 86400000));
  const earningDays = actIso ? Math.min(tenureDays, lockElapsedDays) : Math.min(tenureDays, elapsedDays);
  const progressPct = Math.max(0, Math.min(100, Math.round((elapsedDays / Math.max(1, tenureDays)) * 100)));
  const isMatured = todayIso >= maturityDate;
  const isPremature = !isMatured;
  const years = tenureDays / 365;
  const avgFactor = isRd ? 0.52 : 1.0;
  const rawStatus = String(dep.status || (Number(dep.totalDeposited ?? dep.depositedAmt ?? 0) > 0 ? 'active' : 'pending_proof'));
  const isClosed = ['closed_early', 'closed_matured', 'closed_premature', 'matured_closed'].includes(rawStatus);
  const payoutStatus = dep.payoutStatus || (isClosed ? 'scheduled_24_48h' : '');

  if (isRd) {
    const weekly = Math.max(0, Math.round(Number(dep.installmentAmt || dep.weeklyAmt || dep.amt || 0)));
    const totalWeeks = Math.max(4, Math.round(Number(dep.tenureWeeks || plan.weeks || 20)));
    const paidInstallments = Math.max(0, Math.round(Number(dep.paidInstallments || (weekly > 0 ? Math.floor(Number(dep.totalDeposited ?? dep.depositedAmt ?? 0) / weekly) : 0))));
    const totalDeposited = Math.max(0, Math.round(Number(dep.totalDeposited ?? dep.depositedAmt ?? 0)));
    const projectedPrincipal = weekly * totalWeeks;
    const interest = Math.round(projectedPrincipal * (ratePct / 100) * years * avgFactor);
    const bankInterest = Math.round(projectedPrincipal * (bankRatePct / 100) * years * avgFactor);
    const maturityValue = Number(dep.expectedMaturityAmt || (projectedPrincipal + interest));
    const bankMaturityValue = projectedPrincipal + bankInterest;
    const penaltyRs = (isPremature && totalDeposited > 0) ? Math.max(1, Math.round((totalDeposited * penaltyPct) / 100)) : 0;
    const maturedInterestActual = Math.round(totalDeposited * (ratePct / 100) * years * avgFactor);
    const accruedInterestNow = totalDeposited > 0
      ? (isPremature ? Math.round(totalDeposited * (ratePct / 100) * (earningDays / 365) * avgFactor) : maturedInterestActual)
      : 0;
    const currentValueRs = totalDeposited + accruedInterestNow;
    const maturedValueForPaid = totalDeposited + maturedInterestActual;
    const earlyInterest = isPremature
      ? Math.round(totalDeposited * (earlyCloseRatePa / 100) * (Math.min(elapsedDays, tenureDays) / 365) * avgFactor)
      : maturedInterestActual;
    const payoutIfClosedToday = totalDeposited > 0 ? Math.max(0, totalDeposited + earlyInterest - penaltyRs) : 0;
    const effectiveStatus = isClosed ? rawStatus : ((rawStatus === 'active' || rawStatus === 'matured') && isMatured && totalDeposited > 0 ? 'matured' : rawStatus);
    return { kind: 'rd', planCode: pCode, ratePct, bankRatePct, earlyCloseRatePa, penaltyPct, startDate: startIso, lockAnchorDate, maturityDate, tenureDays, elapsedDays, lockElapsedDays, earningDays, progressPct, isMatured, isClosed, effectiveStatus, payoutStatus, fdLockDays: 0, isLocked15d: false, daysUntilUnlock: 0, unlockDate: '', weeklyAmt: weekly, totalWeeks, paidInstallments, projectedPrincipal, totalDeposited, interest, accruedInterestNow, currentValueRs, maturedValueForPaid, maturityValue, bankMaturityValue, bankExtraRs: Math.max(0, maturityValue - bankMaturityValue), penaltyRs, earlyInterest, payoutIfClosedToday };
  }
  const principal = Math.max(0, Math.round(Number(dep.principal || dep.amt || 0)));
  const verifiedDeposit = Math.max(0, Math.round(Number(dep.totalDeposited ?? dep.depositedAmt ?? 0)));
  const interestPlan = Math.round(principal * (ratePct / 100) * years);
  const bankInterestPlan = Math.round(principal * (bankRatePct / 100) * years);
  const maturityValue = Number(dep.expectedMaturityAmt || (principal + interestPlan));
  const bankMaturityValue = principal + bankInterestPlan;
  const interest = Math.max(0, maturityValue - principal);
  const penaltyRs = (isPremature && verifiedDeposit > 0) ? Math.max(1, Math.round((verifiedDeposit * penaltyPct) / 100)) : 0;
  const accruedInterestNow = verifiedDeposit > 0
    ? (isPremature ? Math.round(verifiedDeposit * (ratePct / 100) * (earningDays / 365)) : interest)
    : 0;
  const currentValueRs = verifiedDeposit + accruedInterestNow;
  const maturedValueForPaid = verifiedDeposit + Math.round(verifiedDeposit * (ratePct / 100) * years);
  const earlyInterest = isPremature
    ? Math.round(verifiedDeposit * (earlyCloseRatePa / 100) * (Math.min(elapsedDays, tenureDays) / 365))
    : interest;
  const payoutIfClosedToday = verifiedDeposit > 0 ? Math.max(0, (isPremature ? verifiedDeposit : principal) + earlyInterest - penaltyRs) : 0;
  const fdLockDays = 15;
  const isLocked15d = lockElapsedDays < fdLockDays;
  const daysUntilUnlock = Math.max(0, fdLockDays - lockElapsedDays);
  const unlockDate = addDaysIsoClient(lockAnchorDate, fdLockDays);
  const effectiveStatus = isClosed ? rawStatus : ((rawStatus === 'active' || rawStatus === 'matured') && isMatured && verifiedDeposit > 0 ? 'matured' : rawStatus);
  return { kind: 'fd', planCode: pCode, ratePct, bankRatePct, earlyCloseRatePa, penaltyPct, startDate: startIso, lockAnchorDate, maturityDate, tenureDays, elapsedDays, lockElapsedDays, earningDays, progressPct, isMatured, isClosed, effectiveStatus, payoutStatus, fdLockDays, isLocked15d, daysUntilUnlock, unlockDate, principal, projectedPrincipal: principal, totalDeposited: verifiedDeposit, paidInstallments: verifiedDeposit > 0 ? 1 : 0, interest, accruedInterestNow, currentValueRs, maturedValueForPaid, maturityValue, bankMaturityValue, bankExtraRs: Math.max(0, maturityValue - bankMaturityValue), penaltyRs, earlyInterest, payoutIfClosedToday };
}
function upsertDepositStateClient(dep, proof, newRev) {
  if (dep && dep.id) {
    S.deposits = Array.isArray(S.deposits) ? S.deposits : [];
    const di = S.deposits.findIndex(x => x && x.id === dep.id);
    if (di >= 0) Object.assign(S.deposits[di], dep);
    else S.deposits.push(dep);
  }
  if (proof && proof.id) {
    S.depositProofs = Array.isArray(S.depositProofs) ? S.depositProofs : [];
    const pi = S.depositProofs.findIndex(x => x && x.id === proof.id);
    if (pi >= 0) {
      const keepImg = S.depositProofs[pi].img || '';
      Object.assign(S.depositProofs[pi], proof);
      if (!S.depositProofs[pi].img && keepImg) { S.depositProofs[pi].img = keepImg; S.depositProofs[pi].hasImg = true; }
    } else {
      S.depositProofs.push(proof);
    }
  }
  if (newRev) S._rev = Number(newRev);
  if (typeof window !== 'undefined') {
    window.__lastLocalMutationTs = Date.now();
    window.__lastDbEtag = '';
  }
  if (typeof isStaff === 'function' && !isStaff() && !S.isDemoAccount && !S.isReadOnlyDemo) {
    try { localStorage.setItem('g_cust_db', JSON.stringify(S)); } catch (e) {}
  }
}
function depositStatusBadgeMeta(dep, met) {
  const st = (met && met.effectiveStatus) || (dep && dep.status) || 'pending_proof';
  const isSettled = Boolean(dep && dep.payoutStatus === 'settled');
  if (st === 'closed_early' || st === 'closed_premature') {
    return { label: isSettled ? 'APPLIED TO FORECLOSE · SETTLED ✓' : 'APPLIED TO FORECLOSE · PAYOUT 24-48H', cls: isSettled ? 'ok' : 'bad-t' };
  }
  if (st === 'closed_matured' || st === 'matured_closed') {
    return { label: isSettled ? 'APPLIED FOR MATURITY · SETTLED ✓' : 'APPLIED FOR MATURITY · PAYOUT 24-48H', cls: isSettled ? 'ok' : 'warn' };
  }
  if (st === 'matured') return { label: 'MATURED · READY FOR MATURITY CLAIM ✓', cls: 'ok' };
  if (st === 'active') {
    if (met && met.isLocked15d) return { label: `ACTIVE · 15D LOCK (${met.daysUntilUnlock}D LEFT)`, cls: 'ok' };
    return { label: 'ACTIVE · CERTIFICATE ISSUED ✓', cls: 'ok' };
  }
  if (st === 'pending_verify') return { label: 'PROOF SENT · AWAITING ADMIN VERIFY', cls: 'warn' };
  return { label: 'PAYMENT PROOF PENDING', cls: 'warn' };
}
function renderDepositLifecycleStepperHtml(dep, mt, hasExtraPending) {
  if (!dep || !mt) return '';
  const effSt = mt.effectiveStatus || dep.status || 'pending_proof';
  const isClosed = Boolean(mt.isClosed);
  const isClosedEarly = effSt === 'closed_early' || effSt === 'closed_premature';
  const isClosedMatured = effSt === 'closed_matured' || effSt === 'matured_closed';
  const isSettled = dep.payoutStatus === 'settled';
  const isCertReady = ['active', 'matured', 'closed_matured', 'closed_early', 'closed_premature', 'matured_closed'].includes(effSt) && dep.certIssued !== false;
  const s1Ok = effSt === 'pending_verify' || hasExtraPending || isCertReady;
  const s2Ok = isCertReady;
  const s3Ok = isClosed || effSt === 'matured';
  const s4Ok = isClosed && isSettled;
  const boxStyle = (done, tone) => {
    const bg = done ? (tone === 'bad' ? 'rgba(229,9,20,0.10)' : 'rgba(70,211,105,0.12)') : (tone === 'warn' ? 'rgba(245,158,11,0.10)' : 'var(--well)');
    const br = done ? (tone === 'bad' ? 'var(--bad)' : 'var(--ok)') : (tone === 'warn' ? 'var(--brass)' : 'var(--line)');
    return `padding:7px 8px;border-radius:6px;background:${bg};border:1px solid ${br};text-align:center;font-size:11px;line-height:1.35`;
  };
  const s3Lbl = isClosedEarly
    ? tr(`3. Applied to Foreclose ✓`, `3. ముందస్తు క్లోజ్ ✓`)
    : (isClosedMatured || effSt === 'matured')
      ? tr(`3. Matured (0% Fee) ✓`, `3. మెచ్యూర్ పూర్తయింది ✓`)
      : mt.isLocked15d
        ? tr(`3. 15d Lock (${mt.daysUntilUnlock}d)`, `3. 15 రోజుల లాక్`)
        : tr(`3. Earning / Can Close`, `3. వడ్డీ / క్లోజ్ అర్హత`);
  const s4Lbl = isClosed
    ? (isSettled ? tr(`4. Settled & Paid ✓`, `4. జమ చేయబడింది ✓`) : tr(`4. Payout 24–48h`, `4. 24–48 గం. జమ`))
    : effSt === 'matured'
      ? tr(`4. Claim Maturity Payout`, `4. మెచ్యూరిటీ క్లెయిమ్`)
      : `${tr('4. Matures','4. మెచ్యూరిటీ')} ${esc(mt.maturityDate || '')}`;
  return `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,118px),1fr));gap:6px;margin:7px 0 4px">
    <div style="${boxStyle(s1Ok, !s1Ok ? 'warn' : '')}"><b>${s1Ok ? tr('1. Terms & Proof ✓','1. రుజువు ✓') : tr('1. Upload Proof','1. రుజువు పంపు')}</b></div>
    <div style="${boxStyle(s2Ok, s1Ok && !s2Ok ? 'warn' : '')}"><b>${s2Ok ? tr('2. Verified & Cert ✓','2. సర్టిఫికెట్ ✓') : tr('2. Admin Verify','2. అడ్మిన్ పరిశీలన')}</b></div>
    <div style="${boxStyle(s3Ok, isClosedEarly ? 'bad' : (s2Ok ? 'warn' : ''))}"><b>${s3Lbl}</b></div>
    <div style="${boxStyle(s4Ok, (isClosed && !isSettled) || effSt === 'matured' ? 'warn' : '')}"><b>${s4Lbl}</b></div>
  </div>`;
}
function renderPaymentTrendChartSvg(m) {
  if (!m) return '';
  const pays = (S.txns || []).filter(t => t.mid === m.id && t.type === 'pay').sort((a, b) => (a.ts || 0) - (b.ts || 0)).slice(-12);
  if (!pays.length) return '';
  const W = 540, H = 156, padL = 38, padR = 16, padT = 18, padB = 28;
  const maxVal = Math.max(100, ...pays.map(p => Number(p.amt || 0)));
  const chartW = W - padL - padR, chartH = H - padT - padB;
  const barGap = 8;
  const barW = Math.max(14, Math.min(34, Math.floor((chartW - barGap * (pays.length - 1)) / pays.length)));
  const stepX = pays.length > 1 ? (chartW - barW) / (pays.length - 1) : 0;
  let pts = [];
  const bars = pays.map((p, idx) => {
    const x = padL + (pays.length === 1 ? chartW / 2 - barW / 2 : idx * stepX);
    const val = Number(p.amt || 0);
    const h = Math.max(4, Math.round((val / maxVal) * chartH));
    const y = padT + (chartH - h);
    pts.push(`${Math.round(x + barW / 2)},${Math.round(y)}`);
    const dShort = String(p.d || '').slice(5);
    return `<g><rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW}" height="${h}" rx="3" fill="#E50914" opacity="0.86"></rect><text x="${(x + barW / 2).toFixed(1)}" y="${Math.max(11, y - 4).toFixed(1)}" text-anchor="middle" font-size="9" fill="currentColor" font-weight="700">${Math.round(val)}</text><text x="${(x + barW / 2).toFixed(1)}" y="${H - 8}" text-anchor="middle" font-size="9" fill="#999">${esc(dShort)}</text></g>`;
  }).join('');
  return `<div style="margin:14px 0;padding:12px;border-radius:8px;background:var(--well);border:1px solid var(--line)">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;flex-wrap:wrap;gap:6px">
      <b style="font-size:13px">${tr('Partial Payment History & Repayment Trend Chart','చెల్లింపు చరిత్ర గ్రాఫ్')} (${pays.length})</b>
      <span class="chip ok" style="font-size:10.5px">${tr('Cumulative Paid: ','మొత్తం చెల్లింపు: ')}${inr(pays.reduce((a, x) => a + Number(x.amt || 0), 0))}</span>
    </div>
    <svg viewBox="0 0 ${W} ${H}" style="width:100%;max-height:170px;display:block;color:var(--ink)" role="img" aria-label="Repayment trend chart">
      <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + chartH}" stroke="currentColor" stroke-opacity="0.25"/>
      <line x1="${padL}" y1="${padT + chartH}" x2="${W - padR}" y2="${padT + chartH}" stroke="currentColor" stroke-opacity="0.25"/>
      <text x="${padL - 4}" y="${padT + 8}" text-anchor="end" font-size="9" fill="#999">${maxVal}</text>
      <text x="${padL - 4}" y="${padT + chartH}" text-anchor="end" font-size="9" fill="#999">0</text>
      ${bars}
      ${pts.length > 1 ? `<polyline fill="none" stroke="#46d369" stroke-width="2" points="${pts.join(' ')}"/>` : ''}
    </svg>
  </div>`;
}
function getOfflineQueue() {
  try {
    const raw = JSON.parse(localStorage.getItem('g_offline_queue') || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch (e) { return []; }
}
function saveOfflineQueue(list) {
  try { localStorage.setItem('g_offline_queue', JSON.stringify(Array.isArray(list) ? list : [])); } catch (e) {}
}
function queueOfflinePayment(mid, amt, mode, utr) {
  const m = mem(mid);
  const qList = getOfflineQueue();
  const key = 'off_' + Date.now().toString(36) + '_' + uid();
  qList.push({
    id: key,
    idempotencyKey: key,
    mid,
    memberName: m ? nm(m) : mid,
    amt: Number(amt),
    mode: mode || 'cash',
    utr: utr || '',
    receiptId: 'RCPT' + String(Date.now()).slice(-6),
    queuedAt: Date.now(),
    d: ist()
  });
  saveOfflineQueue(qList);
  return qList;
}
async function syncOfflinePaymentQueue(silent) {
  if (!isStaff()) return { synced: 0, remaining: getOfflineQueue().length };
  const list = getOfflineQueue();
  if (!list.length) {
    if (!silent) toast(tr('Offline queue is empty', 'ఆఫ్‌లైన్ క్యూ ఖాళీగా ఉంది'));
    return { synced: 0, remaining: 0 };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    if (!silent) toast(tr('Still offline — reconnect internet to sync queued payments', 'ఇంటర్నెట్ లేదు — ఆన్‌లైన్ వచ్చిన తర్వాత సింక్ చేయండి'));
    return { synced: 0, remaining: list.length };
  }
  const rem = [];
  let synced = 0;
  for (const item of list) {
    try {
      const res = await safeFetch('/api/db', {
        method: 'POST',
        credentials: 'same-origin',
        headers: getStaffHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(Object.assign({
          action: 'record_payment',
          mid: item.mid,
          amt: Number(item.amt),
          mode: item.mode || 'cash',
          utr: item.utr || '',
          receiptId: item.receiptId || ('RCPT' + String(Date.now()).slice(-6)),
          idempotencyKey: item.idempotencyKey || item.id,
          sendEmail: true
        }, getApiAuthPayload()))
      });
      const out = res ? await res.json().catch(() => null) : null;
      if (res && res.ok && out && out.ok) {
        synced++;
        if (out.txn && !S.txns.some(x => x && x.id === out.txn.id)) S.txns.push(out.txn);
        if (out.rcpt && !S.rcpts.some(x => x && x.id === out.rcpt.id)) S.rcpts.push(out.rcpt);
      } else {
        rem.push(item);
      }
    } catch (e) {
      rem.push(item);
    }
  }
  saveOfflineQueue(rem);
  if (synced > 0) {
    try { localStorage.setItem('g_db', JSON.stringify(S)); } catch (e) {}
    toast(tr(`Synced ${synced} offline payment(s) & emailed receipts ✓`, `${synced} ఆఫ్‌లైన్ చెల్లింపులు సర్వర్‌కు సింక్ అయ్యాయి ✓`));
    draw();
  } else if (!silent && rem.length) {
    toast(tr(`${rem.length} offline item(s) still pending sync`, `${rem.length} ఆఫ్‌లైన్ చెల్లింపులు ఇంకా పెండింగ్‌లో ఉన్నాయి`));
  }
  return { synced, remaining: rem.length };
}
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('online', () => {
    if (isStaff() && getOfflineQueue().length > 0) {
      syncOfflinePaymentQueue(true);
    }
  });
}

function nextCollectionInfo(m) {
  const v = m ? vil(m.vid) : null;
  const targetDay = v && v.day ? v.day.trim() : '';
  const names = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
  const idx = names.findIndex(d => d.toLowerCase() === targetDay.toLowerCase());
  if (idx === -1) return { dateStr: '', label: tr('Weekly Visit','వారపు సందర్శన'), daysLeft: -1, isToday: false };
  const todayIst = ist();
  const curName = dow();
  const curIdx = names.findIndex(d => d.toLowerCase() === curName.toLowerCase());
  const diff = curIdx === -1 ? 0 : (idx - curIdx + 7) % 7;
  const base = new Date(todayIst + 'T00:00:00Z');
  base.setUTCDate(base.getUTCDate() + diff);
  const dateStr = base.toISOString().slice(0, 10);
  const shortLabel = base.toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', timeZone: 'UTC' });
  const label = diff === 0 ? tr('Due Today','ఈ రోజు గడువు') : (diff === 1 ? tr('Tomorrow','రేపు') : `${tr('In','మరో')} ${diff} ${tr('days','రోజుల్లో')}`);
  return { dateStr, shortLabel, label, daysLeft: diff, isToday: diff === 0 };
}

function markNotifsRead(mid, silent) {
  let changed = false;
  (S.notifs || []).forEach(n => {
    if (n.mid === mid && !n.read) {
      n.read = true;
      n._justViewed = !!silent;
      changed = true;
    }
  });
  if (changed) {
    save();
    if (!silent) toast(tr('All alerts marked as read','అన్ని నోటిఫికేషన్లు చదివినట్లు గుర్తించబడ్డాయి'));
    draw();
  }
}

function openClientHelpdesk(mid) {
  window.cTab = 'helpdesk';
  let changed = false;
  (S.notifs || []).forEach(n => {
    if (n.mid === mid && !n.read) {
      n.read = true;
      n._justViewed = true;
      changed = true;
    }
  });
  if (changed) save();
  draw();
}

function openClientNotices(mid) {
  window.cTab = 'notices';
  let changed = false;
  (S.notifs || []).forEach(n => {
    if (n.mid === mid && !n.read) {
      n.read = true;
      n._justViewed = true;
      changed = true;
    }
  });
  if (changed) save();
  draw();
}

function isIncomingChatMsg(m) {
  return Boolean(m && (m.f === 'c' || m.f === 'm' || m.from === 'm'));
}

function markSupportSeen(mid) {
  const msgs = (S.chats || {})[mid];
  if (!msgs || !msgs.length) return false;
  let changed = false;
  msgs.forEach(m => { if (isIncomingChatMsg(m) && !m.seenByAdmin) { m.seenByAdmin = true; changed = true; } });
  if (changed && typeof window !== 'undefined' && !_isTestMode) save();
  return changed;
}

function getAdminNotifsSeenTs() {
  return Number((S.settings && S.settings.adminNotifLastSeenTs) || 0);
}

function getAdminNotificationsFeed() {
  const seenTs = getAdminNotifsSeenTs();
  const items = [];
  (S.depositProofs || []).forEach(dp => {
    if (!dp) return;
    const m = mem(dp.mid);
    const ts = Number(dp.ts || dp.updatedAt || 0);
    items.push({
      id: 'dpf_' + (dp.id || ts),
      kind: 'borrower',
      mid: dp.mid || '',
      who: m ? nm(m) : tr('Depositor', 'డిపాజిటర్'),
      phone: m ? (m.phone || '') : '',
      title: `${String(dp.type || 'fd').toUpperCase()} Receipt #${dp.certNo || dp.depositId || '-'} · ${inr(dp.amt)} · UTR ${dp.utr || '-'} (${String(dp.status || 'pending').toUpperCase()})`,
      tag: tr('FD/RD Receipt', 'FD/RD రసీదు'),
      ts,
      unread: !dp.admSeen && dp.status === 'pending' && ts > seenTs,
      goTab: 'fd'
    });
  });
  (S.notifs || []).forEach(n => {
    if (!n) return;
    const m = mem(n.mid);
    const ts = Number(n.ts || 0);
    items.push({
      id: 'nf_' + (n.id || ts),
      kind: 'borrower',
      mid: n.mid || '',
      who: m ? nm(m) : tr('Borrower', 'రుణగ్రహీత'),
      phone: m ? (m.phone || '') : '',
      title: tr(n.en, n.te),
      tag: tr('Borrower Notice', 'రుణగ్రహీత నోటీసు'),
      ts,
      unread: !n.admSeen && ts > seenTs,
      goTab: 'su'
    });
  });
  (S.adminNotices || []).forEach(an => {
    if (!an) return;
    const ts = Number(an.createdAt || 0);
    const ackCnt = Object.keys(an.acknowledgedBy || {}).length;
    items.push({
      id: 'an_' + (an.id || ts),
      kind: 'official',
      mid: '',
      who: tr('Official Notice', 'అధికారిక నోటీసు'),
      phone: `${ackCnt} ${tr('Ack ✓', 'అంగీకరించారు ✓')}`,
      title: `${tr(an.title, an.titleTe || an.title)}: ${tr(an.message, an.messageTe || an.message)}`,
      tag: an.active !== false ? tr('Active Notice', 'క్రియాశీల నోటీసు') : tr('Closed Notice', 'ముగిసిన నోటీసు'),
      ts,
      unread: !an.admSeen && ts > seenTs,
      goTab: 'nt'
    });
  });
  (S.fieldRequests || []).forEach(fr => {
    if (!fr) return;
    const ts = Number(fr.createdAt || 0);
    const doneCnt = Object.keys(fr.fulfilledBy || {}).length;
    items.push({
      id: 'fr_' + (fr.id || ts),
      kind: 'official',
      mid: '',
      who: tr('Field Request', 'వివరాల అభ్యర్థన'),
      phone: `${doneCnt} ${tr('Submitted', 'సమర్పించారు')}`,
      title: `${tr(fr.title, fr.titleTe || fr.title)} (${(fr.fields || []).map(f => f.label || f.key).join(', ')})`,
      tag: fr.active !== false ? tr('Active Prompt', 'క్రియాశీల అభ్యర్థన') : tr('Closed', 'ముగిసింది'),
      ts,
      unread: !fr.admSeen && ts > seenTs,
      goTab: 'nt'
    });
  });
  (S.auditLogs || []).slice(-60).forEach((al, idx) => {
    if (!al) return;
    const ts = Number(al.ts || 0);
    items.push({
      id: 'al_' + idx + '_' + ts,
      kind: 'security',
      mid: '',
      who: al.actor || 'System',
      phone: al.ip || '',
      title: `${al.action || 'event'}${al.details ? ' — ' + al.details : ''}`,
      tag: tr('Security & Audit', 'భద్రత & ఆడిట్'),
      ts,
      unread: !al.admSeen && ts > seenTs,
      goTab: 'lk'
    });
  });
  return items.sort((a, b) => (b.ts || 0) - (a.ts || 0));
}

function markAdminNotifsSeen(forceRedraw) {
  S.settings = S.settings || {};
  const maxFeedTs = getAdminNotificationsFeed().reduce((mx, x) => Math.max(mx, Number(x.ts || 0)), 0);
  const nextTs = Math.max(Date.now(), maxFeedTs + 1);
  const prevTs = Number(S.settings.adminNotifLastSeenTs || 0);
  if (nextTs > prevTs) {
    S.settings.adminNotifLastSeenTs = nextTs;
    (S.depositProofs || []).forEach(dp => { if (dp) dp.admSeen = true; });
    (S.notifs || []).forEach(n => { if (n) n.admSeen = true; });
    if (typeof window !== 'undefined' && !_isTestMode) save();
  }
  if (forceRedraw) {
    toast(tr('All Admin notifications marked viewed ✓', 'అన్ని నోటీసులు చదివినట్లు గుర్తించబడ్డాయి ✓'));
    draw();
  }
}

function exportPassbookCSV(mid) {
  const m = mem(mid);
  if (!m) return;
  const rows = ['Date,Type,Mode,UTR,Amount_INR,Running_Due_INR'];
  let bal = 0;
  (S.txns || []).filter(t => t.mid === m.id).sort((a,b) => (a.ts||0) - (b.ts||0)).forEach(t => {
    const isLoan = t.type === 'loan';
    if (isLoan) bal += (t.repay || t.amt || 0);
    else bal = Math.max(0, bal - (t.amt || 0));
    const mode = isLoan ? (t.by || 'Disbursement') : (t.mode || 'cash');
    rows.push([t.d || '', isLoan ? 'Loan' : 'Repayment', mode, t.utr || '', t.amt || 0, bal].map(x => `"${String(x).replace(/"/g,'""')}"`).join(','));
  });
  try {
    const blob = new Blob([rows.join('\n') + `\n"Live Verification Scanner","https://gangaya-money-lending.vercel.app/#vd-passbook-${encodeURIComponent(m.id)}","","","",""`], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `Gangaya_Statement_${m.name.replace(/\s+/g,'_')}_${ist()}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast(tr('CSV statement downloaded','CSV స్టేట్‌మెంట్ డౌన్‌లోడ్ అయింది'));
  } catch (e) {}
}
const toast=m=>{const e=document.createElement('div');e.className='toast';e.setAttribute('role','status');e.setAttribute('aria-live','polite');e.textContent=m;document.body.appendChild(e);setTimeout(()=>e.remove(),2400)};
const copyTextSafe=(txt,msg)=>{const s=String(txt??'');const fb=()=>{try{const ta=document.createElement('textarea');ta.value=s;ta.setAttribute('readonly','');ta.style.position='fixed';ta.style.opacity='0';document.body.appendChild(ta);ta.select();document.execCommand('copy');ta.remove();if(msg)toast(msg);}catch(e){}};try{if(navigator.clipboard&&typeof navigator.clipboard.writeText==='function'){navigator.clipboard.writeText(s).then(()=>{if(msg)toast(msg);}).catch(fb);}else{fb();}}catch(e){fb();}};
const openM=(h,opts)=>{
  const d=$('#dlg');
  if(!d)return;
  if(!_dlgCancelBound && typeof d.addEventListener==='function'){
    _dlgCancelBound=true;
    d.addEventListener('cancel',(ev)=>{ ev.preventDefault(); });
  }
  _modalLocked=Boolean(opts&&opts.locked);
  const hasCloseCross = />\s*(?:✕|&times;)\s*<\/button>/i.test(String(h || '')) || /aria-label=["']Close/i.test(String(h || ''));
  const topCloseBar = (!_modalLocked && !hasCloseCross)
    ? `<div style="display:flex;justify-content:flex-end;margin:-4px -2px 4px 0"><button type="button" class="ghost" onclick="closeM()" aria-label="Close modal" style="padding:3px 9px;font-size:12px;line-height:1.2">✕</button></div>`
    : '';
  d.innerHTML = topCloseBar + h;
  if(!d.open&&typeof d.showModal==='function')d.showModal();
},closeM=(force)=>{
  if(_modalLocked && !force)return;
  _modalLocked=false;
  _pendingCustOtp=null;
  _pending2fa=null;
  const d=$('#dlg');
  if(d&&d.open&&typeof d.close==='function')d.close();
};
function chime(){try{const c=new AudioContext(),o=c.createOscillator(),g=c.createGain();o.connect(g);g.connect(c.destination);o.frequency.value=880;g.gain.setValueAtTime(.15,c.currentTime);g.gain.exponentialRampToValueAtTime(.001,c.currentTime+.4);o.start();o.stop(c.currentTime+.4)}catch(e){}}

async function hashStr(s){
  const b=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(String(s)));
  return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('');
}

/* ---------- financial integrity: ONE validator used by every entry point ---------- */
function chk(m,amt,utr){amt=Number(amt);const d=due(m);
if(!Number.isInteger(amt)||amt<=0)return tr('Enter a whole amount above ₹0','₹0 కంటే ఎక్కువ పూర్తి మొత్తం నమోదు చేయండి');
if(d<=0)return tr('Loan already fully cleared','రుణం ఇప్పటికే పూర్తిగా చెల్లించబడింది');
if(amt>d)return tr('Maximum payable is '+inr(d),'గరిష్ట చెల్లింపు '+inr(d));
if(utr&&!/^\d{12}$/.test(utr))return tr('UTR must be 12 digits','UTR 12 అంకెలు ఉండాలి');return null}
function rec(mid,amt,mode,utr,by,opts){const m=mem(mid),e=m?chk(m,amt,utr):'Unknown member';if(e)return e;
if(!['cash','upi'].includes(mode))return 'Invalid mode';
const now=Date.now();const t={id:uid(),mid,type:'pay',amt:Number(amt),mode,utr:utr||'',d:ist(),ts:now,updatedAt:now,by,sent:false};S.txns.push(t);const r={id:rid(),tid:t.id,mid,amt:t.amt,mode,utr:t.utr,d:t.d,ts:t.ts,updatedAt:now,by,bal:due(m)};S.rcpts.push(r);if(typeof window!=='undefined')window.__lastRcptId=r.id;
const mailAfterSync=()=>{if(!(opts&&opts.skipReceiptEmail)&&typeof isStaff==='function'&&isStaff()&&m&&m.email&&typeof notifyCustomerByEmail==='function'){notifyCustomerByEmail(m.id,{badge:'OFFICIAL RECEIPT #' + r.id,title:`Payment Receipt #${r.id} (${inr(t.amt)})`,subject:`[Gangaya Finance] Payment Receipt #${r.id} · ${inr(t.amt)}`,ctaLabel:tr('Verify Receipt Online','రసీదు ఆన్‌లైన్‌లో ధృవీకరించండి'),ctaUrl:`https://gangaya-money-lending.vercel.app/#vr-${r.id}`,pairs:[['Receipt No',r.id],['Borrower',nm(m)],['Amount Credited',inr(t.amt)],['Payment Mode',mode.toUpperCase()],['UTR Reference',utr||'-'],['Remaining Balance',inr(r.bal)],['Date (IST)',t.d]]});}};
save({immediate:true,onSuccess:mailAfterSync});return null}


const getUpiId=()=>(S.settings&&S.settings.upiId)?S.settings.upiId.trim():UPI_ID;
const getAdminPhone=()=>(S.settings&&S.settings.adminPhone)?S.settings.adminPhone.trim():ADMIN_PHONE;

/* ---------- routing & auth ---------- */
const MGMT=['fa','lg','nl','rm','nt','mb','ac','fd','rc','pn','nf','su','bg','st','lk'];
const STAFF_TAB_ALIASES={vr:'ac',co:'fa',notices:'nf',fdrd:'fd',deposits:'fd'};
const COLLECTOR_TABS=['fa','lg','nl','rm','rc','pn'];
const ADMIN_ONLY_TABS=['nt','mb','ac','fd','nf','su','bg','st','lk'];
const CLIENT_TABS=['loan','passbook','deposits','agreement','notices','helpdesk','profile'];
let _custSessionVerified = (typeof fetch !== 'function');
let tab=location.hash.slice(1)||'',cflt='all',pay=null,remV='all',memV='all',q='';
const isStaff=()=>U.role==='a'||U.role==='f';

function normalizeTabRoute(t) {
  const s = String(t || '').trim();
  if (isStaff() && STAFF_TAB_ALIASES[s]) return STAFF_TAB_ALIASES[s];
  return s;
}

function isTabAllowed(t) {
  t = normalizeTabRoute(t);
  if (!t || t === 'privacy' || t === 'apply' || t.startsWith('vr-') || t.startsWith('vc-') || t.startsWith('vd-') || t.startsWith('noc-') || t === 'offline' || t === 'ac=adm') return true;
  if (t === 'error') return Boolean(_debugAllowed && isStaff());
  if (MGMT.includes(t)) {
    if (!isStaff()) return false;
    if (typeof fetch === 'function' && !getServerStaffRole()) return false;
    if (U.role === 'f' && ADMIN_ONLY_TABS.includes(t)) return false;
    return true;
  }
  if (CLIENT_TABS.includes(t)) {
    if (U.role !== 'c') return false;
    if (typeof fetch === 'function' && !_custSessionVerified) return false;
    return true;
  }
  return false;
}

addEventListener('hashchange',()=>{
  const nextTab = normalizeTabRoute(location.hash.slice(1) || '');
  if (!isTabAllowed(nextTab)) {
    try { history.replaceState(null, '', (location.pathname || '/') + (location.search || '')); } catch (e) {}
    if (isStaff() && U.role === 'f' && ADMIN_ONLY_TABS.includes(nextTab)) {
      tab = 'fa';
      toast(tr('Admin permission required for this section', 'ఈ విభాగానికి అడ్మిన్ అనుమతి అవసరం'));
    } else if (!isStaff() && U.role !== 'c' && (MGMT.includes(nextTab) || nextTab === 'error')) {
      tab = '';
    }
    return draw();
  }
  tab = nextTab;
  if(tab==='lk'&&typeof refreshLocks==='function')refreshLocks(true);
  if(tab==='su'){const ids=Object.keys(S.chats||{}).filter(k=>(S.chats[k]||[]).length&&mem(k));const sel=ids.includes(window.suM)?window.suM:ids[0];if(sel){window.suM=sel;markSupportSeen(sel);}}
  if(tab==='nf'&&isStaff()&&U.role==='a'){window.__admNfPrevSeenTs=getAdminNotifsSeenTs();markAdminNotifsSeen(false);}
  draw();
});
addEventListener('storage',(ev)=>{if(ev&&ev.key==='g_cust_db')return;if(typeof U!=='undefined'&&U.role==='c')return;try{const p=JSON.parse(localStorage.g_db);if(p&&Array.isArray(p.members)){if(!isStaff()||(p.members.length>=(S.members||[]).length))S=p;}}catch(e){}safeDraw();});
const _listPagingState={};
function getListPageState(key,defLimit){
  const k=String(key||'list');
  if(!_listPagingState[k])_listPagingState[k]={page:1,limit:Number(defLimit)||10,showAll:false};
  return _listPagingState[k];
}
function setListPage(key,p){
  const st=getListPageState(key,10);
  st.page=Math.max(1,Number(p)||1);
  st.showAll=false;
  draw();
}
function toggleShowAllList(key,force){
  const st=getListPageState(key,10);
  st.showAll=(typeof force==='boolean')?force:!st.showAll;
  st.page=1;
  draw();
}
const _vListReg={};
function onVListScroll(box){
  if(!box||!box.dataset)return;
  const k=box.dataset.vlist;
  const cfg=_vListReg[k];
  if(!cfg||!Array.isArray(cfg.items))return;
  const total=cfg.items.length;
  const rh=cfg.rowH||76;
  const stTop=Math.max(0,Number(box.scrollTop)||0);
  const viewH=Math.max(360,Number(box.clientHeight)||520);
  const visCount=Math.ceil(viewH/rh)+8;
  const start=Math.max(0,Math.floor(stTop/rh)-4);
  const end=Math.min(total,start+visCount);
  if(box._lastStart===start&&box._lastEnd===end)return;
  box._lastStart=start;
  box._lastEnd=end;
  const topPad=start*rh;
  const botPad=Math.max(0,(total-end)*rh);
  const rowsHtml=cfg.items.slice(start,end).map(cfg.render).join('');
  box.innerHTML=`<div style="height:${topPad}px" aria-hidden="true"></div>${rowsHtml}<div style="height:${botPad}px" aria-hidden="true"></div>`;
}
function renderListSliceWithPager(key,items,renderItemFn,opts){
  const arr=Array.isArray(items)?items:[];
  const o=opts||{};
  const limit=Number(o.limit)||10;
  const rowH=Number(o.rowH)||76;
  const st=getListPageState(key,limit);
  const total=arr.length;
  const totalPages=Math.max(1,Math.ceil(total/limit));
  if(st.page>totalPages)st.page=totalPages;
  const useVirtual=Boolean(st.showAll&&total>25);
  let html='';
  if(useVirtual){
    _vListReg[key]={items:arr,render:renderItemFn,rowH};
    const endIdx=Math.min(total,22);
    const botPad=Math.max(0,(total-endIdx)*rowH);
    html=`<div class="gf-vlist" data-vlist="${esc(key)}" style="max-height:72vh;overflow-y:auto" onscroll="onVListScroll(this)"><div style="height:0px" aria-hidden="true"></div>${arr.slice(0,endIdx).map(renderItemFn).join('')}<div style="height:${botPad}px" aria-hidden="true"></div></div>`;
  }else{
    const slice=(st.showAll||total<=limit)?arr:arr.slice((st.page-1)*limit,st.page*limit);
    html=slice.map(renderItemFn).join('');
  }
  if(total<=limit)return {html,pagerHtml:'',shownCount:total,total,virtualized:false};
  const startN=st.showAll?1:((st.page-1)*limit+1);
  const endN=st.showAll?total:Math.min(total,st.page*limit);
  const pagerHtml=`<div class="gf-pager">
    <span class="mute">${tr('Showing','చూపిస్తోంది')} <b>${startN}-${endN}</b> ${tr('of','మొత్తం')} <b>${total}</b>${useVirtual?` · <small>${tr('Virtualized','వర్చువల్ జాబితా')}</small>`:''}</span>
    <div class="row" style="gap:6px">
      ${!st.showAll&&st.page>1?`<button type="button" class="ghost" style="padding:4px 10px;font-size:12px" onclick="setListPage('${esc(key)}',${st.page-1})">← ${tr('Prev','వెనక')}</button>`:''}
      ${!st.showAll&&st.page<totalPages?`<button type="button" class="ghost" style="padding:4px 10px;font-size:12px" onclick="setListPage('${esc(key)}',${st.page+1})">${tr('Next','తరువాత')} →</button>`:''}
      <button type="button" class="gold" style="padding:4px 12px;font-size:12px" onclick="toggleShowAllList('${esc(key)}')">${st.showAll?tr(`Show Up to ${limit}`,`${limit} వరకు చూడు`):`${tr('Show All','అన్నీ చూడు')} (${total})`}</button>
    </div>
  </div>`;
  return {html,pagerHtml,shownCount:useVirtual?Math.min(total,22):arr.slice((st.page-1)*limit,st.page*limit).length,total,virtualized:useVirtual};
}
function renderMemberAutocompleteDatalist(){
  const ms=(typeof active==='function'?active():(S.members||[]).filter(m=>m&&!m.arch));
  return `<datalist id="gf_mem_ac">${ms.slice(0,250).map(m=>`<option value="${esc(nm(m))}">${esc(m.phone||'')} · ${esc(vl(vil(m.vid)))}</option>`).join('')}</datalist>`;
}
function renderSkeletonCards(count,titleTxt){
  const n=Math.max(1,Math.min(8,Number(count)||3));
  let cards='';
  for(let i=0;i<n;i++)cards+=`<div class="nf-sk-card"><div class="nf-sk-line lg"></div><div class="nf-sk-line sm"></div><div class="nf-sk-line"></div></div>`;
  return `<main><div class="nf-state-shell" style="margin-top:16px"><div class="nf-state-card" aria-busy="true">${titleTxt?`<h3 style="margin-bottom:8px">${esc(titleTxt)}</h3>`:''}<div class="nf-skeleton-grid">${cards}</div></div></div></main>`;
}
const go=t=>{
  t = normalizeTabRoute(t);
  if (!isTabAllowed(t)) {
    if (isStaff() && U.role === 'f' && ADMIN_ONLY_TABS.includes(t)) {
      toast(tr('Admin permission required for this section', 'ఈ విభాగానికి అడ్మిన్ అనుమతి అవసరం'));
      t = 'fa';
    } else {
      return draw();
    }
  }
  tab=t;
  if(t==='lk'&&typeof refreshLocks==='function')refreshLocks(true);
  if((t==='fd'||t==='rc'||t==='ac')&&typeof fetch==='function'&&isStaff()&&window.appNet&&(Date.now()-(window.appNet.lastSyncAt||0)>=5000))loadServerDB(true);
  if(t==='su'){const ids=Object.keys(S.chats||{}).filter(k=>(S.chats[k]||[]).length&&mem(k));const sel=ids.includes(window.suM)?window.suM:ids[0];if(sel){window.suM=sel;markSupportSeen(sel);}}
  if(t==='nf'&&isStaff()&&U.role==='a'){window.__admNfPrevSeenTs=getAdminNotifsSeenTs();markAdminNotifsSeen(false);}
  try {
    const curP = normalizePathname().toLowerCase();
    if (!isStaff() && (curP === '/privacy' || curP === '/apply' || curP.startsWith('/vr-') || curP.startsWith('/vc-') || curP.startsWith('/vd-') || curP.startsWith('/noc-') || curP.startsWith('/verify/')) && typeof history !== 'undefined' && history.replaceState) {
      history.replaceState(null, '', '/' + (t ? '#' + t : ''));
    } else if (location.hash.slice(1) !== t) {
      location.hash = t;
    }
  } catch(e) {}
  draw();
};
const focusLoginPhone=()=>{if(!U.role&&typeof document!=='undefined')document.getElementById('ph')?.focus();};
const setSearchQ=(v)=>{q=String(v??'');debounceInput('search_q',()=>{Object.keys(_listPagingState).forEach(k=>{_listPagingState[k].page=1;});draw();const i=$('input[data-live][placeholder]');if(i){i.focus();try{i.setSelectionRange(q.length,q.length);}catch(e){}}},200);};
const resetFaFilters=()=>{q='';window.faV='all';window.faFlt='all';draw();};
const setRemFilter=(v)=>{cflt=v||'all';draw();};
const setRemVillage=(v)=>{remV=v||'all';draw();};
const resetRemFilters=()=>{cflt='all';remV='all';draw();};
const setMemVillage=(v)=>{memV=v||'all';Object.keys(_listPagingState).forEach(k=>{_listPagingState[k].page=1;});draw();};
const resetMemFilters=()=>{q='';memV='all';Object.keys(_listPagingState).forEach(k=>{_listPagingState[k].page=1;});draw();};
const setPayStep=(step)=>{if(pay){pay.step=step;draw();}};
const printPromissoryNoteById=(id)=>{const n=(S.pnotes||[]).find(x=>x&&x.id===id);if(n)printPromissoryNoteDoc(n);};

function blockedDeviceView(blk){
  const bTime=blk&&blk.ts?new Date(blk.ts).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}):'-';
  return head(tr('Access Blocked','యాక్సెస్ నిరోధించబడింది'),'')+`
    <div class="card auth" style="border:1.5px solid var(--bad)">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">
        <span class="chip bad-t">${tr('Device Permanently Blocked','పరికరం శాశ్వతంగా బ్లాక్ చేయబడింది')}</span>
        <span class="mute" style="font-size:12px">ID: <b>${esc(dev)}</b></span>
      </div>
      <h2>${tr('Access Blocked by Administrator','అడ్మిన్ ద్వారా యాక్సెస్ బ్లాక్ చేయబడింది')}</h2>
      <p class="mute">${tr('This device has been permanently blocked from accessing Gangaya Finance. Contact management directly for assistance.','ఈ పరికరం గంగయ్య ఫైనాన్స్‌ను ఉపయోగించకుండా శాశ్వతంగా బ్లాక్ చేయబడింది. సహాయం కోసం నిర్వహణను సంప్రదించండి.')}</p>
      <div style="margin-top:12px;padding:10px 12px;border-radius:6px;background:var(--well);border:1px solid var(--line);font-size:13px">
        <div><b>${tr('Reason','కారణం')}:</b> ${esc((blk&&blk.reason)||tr('Security policy violation','భద్రతా కారణాలు'))}</div>
        <div class="mute" style="margin-top:4px">${tr('Blocked on','బ్లాక్ చేసిన సమయం')}: ${esc(bTime)}</div>
      </div>
      <div class="row" style="margin-top:14px">
        <button class="ghost grow" onclick="refreshLocks(false)">${tr('Check Status','స్టేటస్ చూడండి')}</button>
      </div>
    </div>`;
}

function blockedAccountView(blk, phone){
  const bTime=blk&&blk.ts?new Date(blk.ts).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}):'';
  return head(tr('Account Blocked','ఖాతా బ్లాక్ చేయబడింది'),'')+`
    <div class="card auth" style="border:1.5px solid var(--bad)">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">
        <span class="chip bad-t">${tr('Account Access Blocked','ఖాతా యాక్సెస్ బ్లాక్ చేయబడింది')}</span>
        ${phone?`<span class="mute" style="font-size:12px">Mobile: <b>${esc(phone)}</b></span>`:''}
      </div>
      <h2>${tr('Access Blocked by Administrator','అడ్మిన్ ద్వారా ఖాతా బ్లాక్ చేయబడింది')}</h2>
      <p class="mute">${tr('Your borrower portal access has been blocked by Gangaya Finance management. Please contact your field collector or Admin directly.','మీ రుణగ్రహీత పోర్టల్ యాక్సెస్ గంగయ్య ఫైనాన్స్ అడ్మిన్ ద్వారా నిరోధించబడింది. దయచేసి మీ కలెక్టర్ లేదా అడ్మిన్‌ను సంప్రదించండి.')}</p>
      <div style="margin-top:12px;padding:10px 12px;border-radius:6px;background:var(--well);border:1px solid var(--line);font-size:13px">
        <div><b>${tr('Reason','కారణం')}:</b> ${esc((blk&&blk.reason)||tr('Blocked by Administrator','అడ్మిన్ ద్వారా బ్లాక్ చేయబడింది'))}</div>
        ${bTime?`<div class="mute" style="margin-top:4px">${tr('Blocked on','బ్లాక్ చేసిన సమయం')}: ${esc(bTime)}</div>`:''}
      </div>
      <div class="row" style="margin-top:14px">
        <button class="ghost grow" onclick="if(typeof window!=='undefined'){window.lastBlockedInfo=null;window.curPhone='';}draw()">← ${tr('Back to Sign In','లాగిన్‌కు తిరిగి వెళ్లండి')}</button>
        <button class="gold" onclick="refreshLocks(false)">${tr('Check Status','స్టేటస్ చూడండి')}</button>
      </div>
    </div>`;
}

function emptyStateHtml(opts) {
  const o = opts || {};
  const tag = o.tag || tr('NO RECORDS', 'రికార్డులు లేవు');
  const title = o.teTitle ? tr(o.title, o.teTitle) : (o.title || tr('Nothing to show here', 'ఇక్కడ వివరాలు లేవు'));
  const desc = o.teDesc ? tr(o.desc, o.teDesc) : (o.desc || '');
  const cls = o.compact ? 'nf-empty-box compact' : 'nf-empty-box';
  return `<div class="${cls}">
    <span class="chip">${esc(tag)}</span>
    <div class="nf-empty-title">${esc(title)}</div>
    ${desc ? `<div class="nf-empty-desc">${esc(desc)}</div>` : ''}
    ${o.actionsHtml ? `<div class="row" style="justify-content:center;margin-top:6px">${o.actionsHtml}</div>` : ''}
  </div>`;
}

function loadingScreenView(isSlow) {
  return head(tr('Loading Portal', 'పోర్టల్ లోడ్ అవుతోంది'), '') + `
    <div class="nf-state-shell">
      <div class="nf-state-card">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
          <span class="chip ${isSlow ? 'warn' : ''}">
            <i class="nf-pulse-dot" style="background:${isSlow ? 'var(--warn)' : 'var(--brass)'}"></i>
            ${isSlow ? tr('SLOW NETWORK / LAGGING', 'నెట్‌వర్క్ నెమ్మదిగా ఉంది') : tr('SYNCING LEDGER', 'లెడ్జర్ సింక్ అవుతోంది')}
          </span>
          <span class="mute" style="font-size:12px">${VER}</span>
        </div>
        <h2 style="margin-top:14px;font-size:24px">${isSlow ? tr('Connection Is Taking Longer Than Usual...', 'కనెక్షన్ సాధారణం కంటే ఎక్కువ సమయం తీసుకుంటోంది...') : tr('Loading Gangaya Finance Cloud Ledger...', 'గంగయ్య ఫైనాన్స్ క్లౌడ్ లెడ్జర్ లోడ్ అవుతోంది...')}</h2>
        <p class="mute" style="margin-top:6px">${isSlow
          ? tr('Mobile or village network signal looks slow. We are still trying to fetch your latest loan records safely without losing data.', 'మొబైల్ లేదా గ్రామీణ నెట్‌వర్క్ నెమ్మదిగా ఉన్నట్లుంది. దయచేసి వేచి ఉండండి లేదా మళ్లీ ప్రయత్నించండి.')
          : tr('Securely fetching latest borrower accounts, village schedules, and repayment logs.', 'సభ్యుల ఖాతాలు, గ్రామ షెడ్యూల్‌లు మరియు చెల్లింపు వివరాలను సురక్షితంగా తెస్తోంది.')}</p>
        <div class="nf-skeleton-grid">
          <div class="nf-sk-card"><div class="nf-sk-line sm"></div><div class="nf-sk-line lg"></div><div class="nf-sk-line"></div></div>
          <div class="nf-sk-card"><div class="nf-sk-line sm"></div><div class="nf-sk-line lg"></div><div class="nf-sk-line"></div></div>
          <div class="nf-sk-card"><div class="nf-sk-line sm"></div><div class="nf-sk-line lg"></div><div class="nf-sk-line"></div></div>
        </div>
        ${isSlow ? `
          <div class="row" style="margin-top:18px">
            <button class="gold" onclick="retryCloudSync(true)">${tr('Retry Connection Now', 'ఇప్పుడే మళ్లీ ప్రయత్నించు')}</button>
            <button class="ghost" onclick="dismissOfflineMode()">${tr('Continue Without Waiting', 'వేచి ఉండకుండా కొనసాగు')}</button>
          </div>` : ''}
      </div>
    </div>`;
}

function offlineScreenView(errObj) {
  const cachedReady = hasPopulatedDB();
  return head(tr('Offline Mode', 'ఆఫ్‌లైన్ మోడ్'), '') + `
    <div class="nf-state-shell">
      <div class="nf-state-card" style="border-top-color:var(--bad)">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
          <span class="chip bad-t">${tr('NO INTERNET CONNECTION', 'ఇంటర్నెట్ కనెక్షన్ లేదు')}</span>
          <span class="mute" style="font-size:12px">${esc(deviceSummary())}</span>
        </div>
        <div class="nf-state-code">OFFLINE</div>
        <h2 style="font-size:24px">${tr('You Are Currently Offline', 'మీరు ప్రస్తుతం ఆఫ్‌లైన్‌లో ఉన్నారు')}</h2>
        <p class="mute">${tr('Gangaya Finance cannot reach the cloud server because your device has lost internet connectivity.', 'మీ పరికరానికి ఇంటర్నెట్ కనెక్షన్ లేనందున క్లౌడ్ సర్వర్‌ను చేరుకోలేకపోతున్నాము.')}</p>
        <div class="nf-state-list">
          <div>1. ${tr('Check if Mobile Data or Wi-Fi is turned ON and Airplane Mode is OFF.', 'మొబైల్ డేటా లేదా Wi-Fi ఆన్‌లో ఉందో తనిఖీ చేయండి.')}</div>
          <div>2. ${tr('If signal is weak in the village area, move to open signal and tap Retry.', 'గ్రామంలో సిగ్నల్ తక్కువగా ఉంటే మెరుగైన సిగ్నల్ ఉన్న చోట Retry నొక్కండి.')}</div>
          ${errObj && errObj.en ? `<div>3. ${esc(tr(errObj.en, errObj.te || errObj.en))}</div>` : ''}
        </div>
        <div class="row">
          <button class="gold grow" onclick="retryCloudSync(true)">${tr('Retry Internet Connection', 'మళ్లీ కనెక్ట్ చేయి')}</button>
          ${cachedReady ? `<button class="ghost" onclick="dismissOfflineMode()">${tr('Open Saved Device Data', 'సేవ్ చేసిన డేటా చూడు')}</button>` : ''}
          <button class="ghost" onclick="goHomeClean(false)">${tr('Go Home', 'హోమ్‌కు వెళ్లు')}</button>
        </div>
      </div>
    </div>`;
}

function errorScreenView(err) {
  const canShowDiag = Boolean(_debugAllowed);
  const code = (err && err.code) ? String(err.code) : 'APP_ERROR';
  const enMsg = (err && (err.en || err.message)) ? (canShowDiag ? String(err.en || err.message) : tr('An unexpected application issue occurred. Please reload or retry safely.', 'అనుకోని సాంకేతిక లోపం జరిగింది. దయచేసి మళ్లీ ప్రయత్నించండి.')) : 'An unexpected application or server error occurred.';
  const teMsg = (err && err.te) ? String(err.te) : 'అనుకోని సాంకేతిక లేదా సర్వర్ లోపం జరిగింది. దయచేసి మళ్లీ ప్రయత్నించండి.';
  const detail = (canShowDiag && err && err.detail) ? String(err.detail) : '';
  const diagText = canShowDiag ? `[Gangaya Finance ${VER}] Code: ${code} | ${enMsg}${detail ? ' | ' + detail : ''}` : `Ref: ${code}`;
  return head(tr('Application Error', 'అప్లికేషన్ లోపం'), '') + `
    <div class="nf-state-shell">
      <div class="nf-state-card" style="border-top-color:var(--bad)">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
          <span class="chip bad-t">${tr('SYSTEM / SYNC ERROR', 'సిస్టమ్ / సింక్ లోపం')}</span>
          <span class="mute" style="font-size:12px"><code>${esc(code)}</code></span>
        </div>
        <div class="nf-state-code">${esc(code)}</div>
        <h2 style="font-size:24px">${tr('Something Went Wrong', 'లోపం సంభవించింది')}</h2>
        <p class="mute">${esc(tr(enMsg, teMsg))}</p>
        <div class="nf-state-list">
          <div><b>${tr('Reference Code', 'సూచన కోడ్')}:</b> <code>${esc(diagText)}</code></div>
          <div style="margin-top:4px">${tr('Your stored records in local browser storage remain safe.', 'మీ పరికరంలో ఉన్న పాత రికార్డులు సురక్షితంగా ఉన్నాయి.')}</div>
        </div>
        <div class="row">
          <button class="gold" onclick="retryCloudSync(true)">${tr('Retry Sync', 'మళ్లీ ప్రయత్నించు')}</button>
          <button class="ghost" onclick="goHomeClean(${isStaff() ? 'true' : 'false'})">${tr('Back to Safe Home', 'హోమ్‌కు తిరిగి వెళ్లు')}</button>
          ${canShowDiag ? `<button class="ghost" onclick="copyTextSafe('${esc(diagText).replace(/'/g, '')}',tr('Error code copied','లోపం కోడ్ కాపీ అయింది'))">${tr('Copy Details', 'వివరాలు కాపీ')}</button>` : ''}
          <button class="ghost" onclick="hardRefreshApp()">${tr('Reload App', 'యాప్ రీలోడ్')}</button>
        </div>
      </div>
    </div>`;
}

function notFoundView(badRoute, scope) {
  const isStaffScope = scope === 'admin' || scope === 'collector';
  const isClientScope = scope === 'client';
  const cleanRoute = esc(badRoute || normalizePathname());
  const inner = `
    <div class="nf-state-card" style="border-top-color:var(--brass)">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
        <span class="chip warn">${tr('404 · PAGE NOT FOUND', '404 · పేజీ కనుగొనబడలేదు')}</span>
        <span class="mute" style="font-size:12px"><code>${cleanRoute}</code></span>
      </div>
      <div class="nf-state-code">404</div>
      <h2 style="font-size:24px">${isStaffScope && U.role === 'f' ? tr('Section Not Found or Restricted', 'ఈ విభాగం అందుబాటులో లేదు') : tr('Requested Page Not Found', 'మీరు వెతికిన పేజీ లేదు')}</h2>
      <p class="mute">${tr('The link or section you opened does not exist or is not accessible from your current account role.', 'మీరు తెరిచిన లింక్ లేదా విభాగం తప్పుగా ఉంది లేదా మీ ఖాతాకు అందుబాటులో లేదు.')}</p>
      <div class="nf-state-list">
        <div><b>${tr('Attempted Route', 'తెరిచిన లింక్')}:</b> <code>${cleanRoute}</code></div>
        <div style="margin-top:4px">${tr('Use one of the verified destinations below to continue smoothly.', 'కొనసాగించడానికి క్రింది సరైన లింక్‌లను ఎంచుకోండి.')}</div>
      </div>
      <div class="row">
        ${isStaffScope ? `
          <button class="gold" onclick="go('fa')">${tr('Go to Collections', 'వసూళ్లకు వెళ్లు')}</button>
          <button class="ghost" onclick="go('pn')">${tr('Promissory Notes', 'ప్రామిసరీ నోట్స్')}</button>
          <button class="ghost" onclick="go('rc')">${tr('Receipts', 'రసీదులు')}</button>
        ` : isClientScope ? `
          <button class="gold" onclick="window.cTab='loan';try{location.hash='';}catch(e){}draw()">${tr('Go to My Khata', 'నా ఖాతాకు వెళ్లు')}</button>
          <button class="ghost" onclick="window.cTab='passbook';try{location.hash='';}catch(e){}draw()">${tr('Passbook & Receipts', 'పాస్‌బుక్')}</button>
          <button class="ghost" onclick="window.cTab='agreement';try{location.hash='';}catch(e){}draw()">${tr('Agreement', 'ఒప్పందం')}</button>
        ` : `
          <button class="gold" onclick="goHomeClean(false)">${tr('Go to Home Portal', 'హోమ్ పేజీకి వెళ్లు')}</button>
          <button class="ghost" onclick="try{if(history.replaceState)history.replaceState(null,'','/');}catch(e){}go('privacy')">${tr('Privacy Policy', 'గోప్యతా విధానం')}</button>
        `}
      </div>
    </div>`;
  if (isStaffScope || isClientScope) return inner;
  return head(tr('Page Not Found', 'పేజీ కనబడలేదు'), '') + `<div class="nf-state-shell">${inner}</div>`;
}

function ipRestrictedView(ipAddr) {
  if (typeof fetch === 'function' && typeof window !== 'undefined' && !window.__ipGatePoll) {
    window.__ipGatePoll = setInterval(() => {
      const g = window.adminIpGate;
      const lp = normalizePathname().toLowerCase();
      const onAdm = typeof location !== 'undefined' && ((location.search || '').includes('ac=adm') || (location.hash || '').includes('ac=adm') || lp === '/admin' || lp.startsWith('/admin/'));
      if (!onAdm || (g && g.allowed)) {
        clearInterval(window.__ipGatePoll);
        window.__ipGatePoll = null;
        return;
      }
      if (typeof checkAdminIpGate === 'function') checkAdminIpGate(true);
    }, 4000);
  }
  return head(tr('IP Access Restricted', 'IP యాక్సెస్ నిరోధించబడింది'), '') + `
    <div class="nf-state-shell">
      <div class="nf-state-card" style="border-top-color:var(--bad)">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
          <span class="chip bad-t">${tr('403 · IP ACCESS RESTRICTED', '403 · అధీకృత IP మాత్రమే')}</span>
          ${ipAddr ? `<span class="mute" style="font-size:12px">IP: <code>${esc(ipAddr)}</code></span>` : ''}
        </div>
        <div class="nf-state-code">403</div>
        <h2 style="font-size:24px">${tr('Admin Portal Locked to Authorized IPs', 'అడ్మిన్ ఖాతా కేవలం అధీకృత IPలకు మాత్రమే పరిమితం')}</h2>
        <p class="mute">${tr('Only the owner PC and authorized phone IP addresses can access the Gangaya Finance Admin portal.', 'కేవలం యజమాని కంప్యూటర్ మరియు ఆమోదించబడిన ఫోన్ IP మాత్రమే అడ్మిన్ ఖాతాను తెరవగలవు.')}</p>
        <div class="nf-state-list">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
            <span><b>${tr('Your Current Network IP', 'మీ ప్రస్తుత IP చిరునామా')}:</b> <code>${esc(ipAddr || 'Detecting...')}</code></span>
            ${ipAddr ? `<button type="button" class="ghost" style="padding:4px 10px;font-size:12px" onclick="copyTextSafe('${esc(ipAddr)}',tr('Phone IP copied! Add it in PC Admin -> Settings or approve via email.','IP కాపీ అయింది!'))">${tr('Copy IP', 'IP కాపీ')}</button>` : ''}
          </div>
          <div style="margin-top:6px">${tr('Tap "Send IP Approval Link" below, approve inside Gmail, then return here (auto-unlocks in ~4 sec or tap Check IP).', 'క్రింది బటన్ నొక్కి Gmail లో ఆమోదించండి — ఈ యాప్ స్వయంచాలకంగా తెరుచుకుంటుంది.')}</div>
        </div>
        <div class="row">
          <button class="gold grow" onclick="requestPhoneIpApproval()">${tr('Send IP Approval Link to Owner Email', 'అడ్మిన్ ఈమెయిల్‌కు IP ఆమోదం లింక్ పంపు')}</button>
          <button class="ghost" onclick="checkAdminIpGate(true)">${tr('Check IP Again', 'మళ్లీ తనిఖీ చేయి')}</button>
          <button class="ghost" onclick="goHomeClean(false)">← ${tr('Borrower Home', 'హోమ్ పేజీ')}</button>
        </div>
      </div>
    </div>`;
}

function updateRobotsMeta() {
  try {
    if (typeof document === 'undefined' || !document.querySelector) return;
    const m = document.querySelector('meta[name="robots"]');
    if (!m || !m.setAttribute) return;
    const srch = (typeof location !== 'undefined' && location.search) || '';
    const hsh = (typeof location !== 'undefined' && location.hash) || '';
    const lp = normalizePathname().toLowerCase();
    const isPrivate = Boolean(
      (typeof U !== 'undefined' && U && U.role) ||
      srch.includes('ac=adm') || srch.includes('reset=') || srch.includes('activated=') ||
      hsh.includes('ac=adm') || lp === '/admin' || lp.startsWith('/admin/') || (typeof tab === 'string' && tab && tab !== 'apply')
    );
    m.setAttribute('content', isPrivate
      ? 'noindex, nofollow, noarchive'
      : 'index, follow, max-snippet:-1, max-image-preview:large, max-video-preview:-1');
  } catch (e) {}
}

function fastDomHash(s) {
  let h = 2166136261;
  const str = String(s || '');
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return str.length + ':' + (h >>> 0);
}

function commitAppHtml(a, nextHtml) {
  if (!a) return false;
  const nextH = fastDomHash(nextHtml);
  if (a.__lastRenderHash === nextH && a.innerHTML && a.innerHTML.length > 0) {
    return false;
  }
  const active = typeof document !== 'undefined' ? document.activeElement : null;
  const focusId = active && active.id && a.contains(active) ? active.id : '';
  const selStart = active && typeof active.selectionStart === 'number' ? active.selectionStart : null;
  const selEnd = active && typeof active.selectionEnd === 'number' ? active.selectionEnd : null;
  a.__lastRenderHash = nextH;
  a.innerHTML = nextHtml;
  if (focusId && typeof document !== 'undefined') {
    const nextEl = document.getElementById(focusId);
    if (nextEl && typeof nextEl.focus === 'function') {
      try {
        nextEl.focus({ preventScroll: true });
        if (selStart !== null && typeof nextEl.setSelectionRange === 'function') {
          nextEl.setSelectionRange(selStart, selEnd === null ? selStart : selEnd);
        }
      } catch (e) {}
    }
  }
  return true;
}

function draw(){
  updateRobotsMeta();
  const a=$('#app'),f=document.activeElement;
  if(f&&/INPUT|TEXTAREA/.test(f.tagName)&&a.contains(f)&&!(f.dataset.live))return;
  try {
    if (typeof window !== 'undefined' && window.__appFatalError) {
      commitAppHtml(a, errorScreenView(window.__appFatalError));
      return;
    }
    if (tab === 'error') {
      if (!(_debugAllowed && isStaff())) {
        commitAppHtml(a, notFoundView('#error', 'public'));
        return;
      }
      commitAppHtml(a, errorScreenView((typeof window !== 'undefined' && window.appNet && window.appNet.loadError) || { code: 'ERR_DIAG', en: 'Diagnostic error view requested.', te: 'ఎర్రర్ వివరాల పేజీ.' }));
      return;
    }
    if (tab === 'offline') {
      commitAppHtml(a, offlineScreenView(typeof window !== 'undefined' && window.appNet ? window.appNet.loadError : null));
      return;
    }
    if (tab.startsWith('vr-')) {
      commitAppHtml(a, verifyView(tab.slice(3)));
      return;
    }
    if (tab.startsWith('vc-')) {
      commitAppHtml(a, verifyDepositCertView(tab.slice(3)));
      return;
    }
    if (tab.startsWith('vd-')) {
      const mVd = tab.match(/^vd-([a-z]+)-(.+)$/i);
      if (mVd) {
        commitAppHtml(a, verifyDocView(mVd[1].toLowerCase(), decodeURIComponent(mVd[2])));
        return;
      }
    }
    if (tab.startsWith('noc-')) {
      commitAppHtml(a, verifyDocView('noc', decodeURIComponent(tab.slice(4))));
      return;
    }
    if (tab === 'privacy') {
      commitAppHtml(a, privacyView());
      return;
    }

    const curPath = normalizePathname();
    const curPathLow = curPath.toLowerCase();
    if (!isKnownPathname(curPath)) {
      commitAppHtml(a, notFoundView(curPath, 'public'));
      return;
    }
    if (curPathLow === '/privacy') {
      commitAppHtml(a, privacyView());
      return;
    }
    const pathVdMatch = curPath.match(/^\/(?:vd-|verify\/)([a-z]+)-([a-z0-9_.:%-]{1,80})$/i);
    if (pathVdMatch) {
      commitAppHtml(a, verifyDocView(pathVdMatch[1].toLowerCase(), decodeURIComponent(pathVdMatch[2])));
      return;
    }
    const pathVcMatch = curPath.match(/^\/vc-([a-z0-9_-]{3,60})$/i);
    if (pathVcMatch) {
      commitAppHtml(a, verifyDepositCertView(pathVcMatch[1]));
      return;
    }
    const pathNocMatch = curPath.match(/^\/noc-([a-z0-9_-]{3,60})$/i);
    if (pathNocMatch) {
      commitAppHtml(a, verifyDocView('noc', pathNocMatch[1]));
      return;
    }
    const pathVrMatch = curPath.match(/^\/(?:vr-|verify\/)([a-z0-9_-]{3,40})$/i);
    if (pathVrMatch) {
      commitAppHtml(a, verifyView(pathVrMatch[1]));
      return;
    }

    const net = (typeof window !== 'undefined' && window.appNet) ? window.appNet : null;
    if (net && net.booting) net.booting = false;

    const blk=(S.blocked&&S.blocked[dev])?S.blocked[dev]:null;
    if(blk && !isStaff()){
      if(U.role==='c') setU({role:null,phone:null});
      commitAppHtml(a, blockedDeviceView(blk));
      return;
    }

    // Admin and Collector login is available via /admin (or legacy ?ac=adm)
    const isAdmUrl = (typeof location !== 'undefined' && ((location.search || '').includes('ac=adm') || (location.hash || '').includes('ac=adm') || curPathLow === '/admin' || curPathLow.startsWith('/admin/')));

    if(isAdmUrl){
      if (!isServerGateChecked() && typeof fetch === 'function') {
        checkAdminIpGate(false);
        commitAppHtml(a, head(tr('Verifying IP Access', 'IP తనిఖీ చేస్తోంది'), '') + renderSkeletonCards(3, tr('Verifying Authorized Network IP...', 'అధీకృత నెట్‌వర్క్ IP తనిఖీ చేస్తోంది...')));
        return;
      }
      if (!isServerIpAllowed() && typeof fetch === 'function') {
        if (U.role === 'a') setU({ role: null, phone: null });
        const curIp = (window.adminIpGate && window.adminIpGate.ip) || _serverGate.ip || '';
        commitAppHtml(a, ipRestrictedView(curIp));
        return;
      }
      if (typeof fetch === 'function' && isStaff() && isServerGateChecked() && !getServerStaffRole()) {
        setU({ role: null, phone: null });
        try { sessionStorage.removeItem('g_u'); localStorage.removeItem('g_u'); } catch (e) {}
        commitAppHtml(a, passkey());
        return;
      }
      if(isStaff()){
        if (typeof fetch === 'function' && getServerStaffRole() === 'f' && U.role === 'a') {
          setU({ role: 'f', owner: false });
        }
        if (tab === 'ac=adm' || tab === '') tab = 'fa';
        commitAppHtml(a, staff());
      } else {
        commitAppHtml(a, passkey());
      }
      return;
    }

    // Standard Borrower view
    if(U.role==='c'){
      if (typeof fetch === 'function' && !_custSessionVerified) {
        if (typeof window !== 'undefined' && !window.__custVerifyWatch) {
          window.__custVerifyWatch = setTimeout(() => {
            window.__custVerifyWatch = null;
            if (typeof U !== 'undefined' && U.role === 'c' && !_custSessionVerified && typeof loadServerDB === 'function') {
              loadServerDB(true);
            }
          }, 5000);
        }
        commitAppHtml(a, head(tr('Verifying Borrower Session', 'ఖాతా సెషన్ తనిఖీ చేస్తోంది'), `<button class="ghost" onclick="out()">${tr('Sign In Again','మళ్లీ లాగిన్')}</button>`) + `<div class="nf-state-shell"><div class="nf-state-card"><span class="chip">${tr('SECURITY CHECK', 'భద్రతా తనిఖీ')}</span><h2 style="margin-top:12px">${tr('Verifying Active Session...', 'మీ లాగిన్ సెషన్ తనిఖీ చేస్తోంది...')}</h2><p class="mute">${tr('Checking server session cookie for account safety.', 'ఖాతా భద్రత కోసం సర్వర్‌తో తనిఖీ చేస్తోంది.')}</p><div class="row" style="margin-top:14px"><button class="gold" onclick="retryCloudSync(true)">${tr('Retry Verification','మళ్లీ తనిఖీ చేయి')}</button><button class="ghost" onclick="out()">${tr('Back to Login','లాగిన్‌కు వెళ్లు')}</button></div></div></div>`);
        return;
      }
      const pBlk=getPhoneBlock(U.phone);
      if(pBlk){
        if(typeof window!=='undefined')window.lastBlockedInfo={phone:U.phone,blk:pBlk};
        setU({role:null,phone:null});
        commitAppHtml(a, blockedAccountView(pBlk,U.phone));
        return;
      }
      const cm = S.members.find(x => x.phone === U.phone && !x.arch);
      if (cm && ((cm.secVer && U.secVer && U.secVer !== cm.secVer) || (cm.deviceLock && Array.isArray(cm.trustedDevices) && cm.trustedDevices.length > 0 && !cm.trustedDevices.includes(dev)))) {
        setU({ role: null, phone: null });
        commitAppHtml(a, login());
        toast(tr('Session signed out for your security. Please log in again.', 'భద్రత కోసం సెషన్ ముగిసింది. మళ్లీ లాగిన్ చేయండి.'));
        return;
      }
      if (['loan','passbook','deposits','agreement','notices','helpdesk','profile'].includes(tab)) {
        window.cTab = tab;
      } else if (tab && tab !== '') {
        commitAppHtml(a, head(tr('Page Not Found','పేజీ కనబడలేదు'), `<button class="ghost" onclick="out()">${tr('Sign out','సైన్ అవుట్')}</button>`) + `<div class="nf-state-shell">${notFoundView('#' + tab, 'client')}</div>`);
        return;
      }
      if (typeof window !== 'undefined' && window.__pendingGwCb && typeof checkGatewayStatus === 'function') {
        const cb = window.__pendingGwCb;
        window.__pendingGwCb = null;
        setTimeout(() => checkGatewayStatus(cb.orderId, cb), 80);
      }
      commitAppHtml(a, client());
      if (typeof fetch === 'function' && _custSessionVerified && !_modalLocked) {
        setTimeout(() => { if (typeof maybeOpenMandatoryPrompts === 'function') maybeOpenMandatoryPrompts(); }, 25);
      }
      return;
    }

    if (tab && tab !== '' && tab !== 'ac=adm' && tab !== 'apply') {
      commitAppHtml(a, notFoundView('#' + tab, 'public'));
      return;
    }

    if(typeof window!=='undefined'&&window.lastBlockedInfo&&isPhoneBlocked(window.lastBlockedInfo.phone)){
      commitAppHtml(a, blockedAccountView(getPhoneBlock(window.lastBlockedInfo.phone),window.lastBlockedInfo.phone));
    } else {
      commitAppHtml(a, login());
      if (typeof location !== 'undefined' && location.search && !window.__handledAuthQueryOnce) {
        const qp = new URLSearchParams(location.search);
        const ptTok = qp.get('pt') || '';
        const gwCb = qp.get('gw_cb') || '';
        const rstTok = qp.get('reset') || '';
        const actDone = qp.get('activated') || '';
        if (ptTok && typeof consumeEmailPortalToken === 'function') {
          window.__handledAuthQueryOnce = true;
          commitAppHtml(a, head(tr('Opening One-Time Portal...', 'వన్-టైమ్ పోర్టల్ తెరుస్తోంది...'), '') + `<main><div class="card" style="text-align:center;padding:34px 20px"><span class="chip ok">${tr('ONE-TIME EMAIL LINK','వన్-టైమ్ ఈమెయిల్ లింక్')}</span><h2 style="margin:12px 0 6px">${tr('Verifying Your Private Portal Link...','మీ ప్రైవేట్ పోర్టల్ లింక్ తనిఖీ చేస్తోంది...')}</h2><p class="mute">${tr('This secure session opens only once and ends immediately when you close this tab.','ఈ సురక్షిత సెషన్ ఒక్కసారి మాత్రమే తెరుచుకుంటుంది మరియు ట్యాబ్ మూసివేసిన వెంటనే ముగుస్తుంది.')}</p></div></main>`);
          setTimeout(() => consumeEmailPortalToken(ptTok), 20);
          return;
        } else if (gwCb && typeof window !== 'undefined') {
          window.__pendingGwCb = {
            orderId: gwCb,
            utrFromApp: qp.get('ApprovalRefNo') || qp.get('txnRef') || qp.get('utr') || qp.get('rrn') || '',
            appStatus: qp.get('Status') || qp.get('status') || ''
          };
          try { if (history && history.replaceState) history.replaceState(null, '', '/'); } catch (e) {}
        } else if (rstTok && typeof openResetTokenModal === 'function') {
          window.__handledAuthQueryOnce = true;
          setTimeout(() => openResetTokenModal(rstTok), 80);
        } else if (actDone === '1') {
          window.__handledAuthQueryOnce = true;
          setTimeout(() => toast(tr('Account activated! Sign in with your mobile & strong password ✓', 'ఖాతా యాక్టివేట్ అయింది! మీ మొబైల్ & పాస్‌వర్డ్‌తో లాగిన్ చేయండి ✓')), 80);
        }
      }
      if ((tab === 'apply' || curPathLow === '/apply') && typeof openApplicationForm === 'function' && !window.__openedApplyOnce) {
        window.__openedApplyOnce = true;
        setTimeout(() => openApplicationForm(), 60);
      }
    }
  } catch (err) {
    const canShowDiag = Boolean(_debugAllowed);
    const errObj = {
      code: 'RENDER_ERR',
      message: canShowDiag ? ((err && err.message) || String(err)) : tr('An unexpected display error occurred. Please reload the app.', 'అనుకోని సాంకేతిక లోపం జరిగింది. దయచేసి యాప్ రీలోడ్ చేయండి.')
    };
    if (typeof window !== 'undefined') window.__appFatalError = errObj;
    commitAppHtml(a, errorScreenView(errObj));
  }
}

/* ---------- Netflix Cinema Intro Controller (Startup Only) ---------- */
let introTimer = null;
function finishIntro(skip){
  try{
    if(introTimer){clearTimeout(introTimer);introTimer=null}
    if(typeof window!=='undefined')window.__nfIntroPlayed=true;
    const el=typeof document!=='undefined'&&document.getElementById?document.getElementById('nfIntro'):null;
    if(el){
      el.classList.add('hide');
      el.setAttribute('aria-hidden','true');
      if(skip)el.style.display='none';
    }
  }catch(e){}
}
(function startOpeningIntro(){
  try{
    if(typeof document==='undefined'||!document.getElementById)return;
    if(typeof window!=='undefined'&&window.__nfIntroPlayed)return;
    const el=document.getElementById('nfIntro');
    if(!el)return;
    const qs=(typeof location!=='undefined'&&location.search)?location.search:'';
    if(qs.includes('v=')){
      finishIntro(true);
      return;
    }
    if(typeof window!=='undefined')window.__nfIntroPlayed=true;
    el.style.display='flex';
    el.classList.remove('hide');
    el.setAttribute('aria-hidden','false');
    introTimer=setTimeout(()=>finishIntro(false),2350);
  }catch(e){}
})();

function head(sub,btns,midLinks){
  const installed = typeof isAppInstalled === 'function' && isAppInstalled();
  const notifOn = typeof areNotificationsOn === 'function' && areNotificationsOn();
  const notifBtn = (installed && !notifOn && typeof Notification !== 'undefined')
    ? `<button class="gold" onclick="enablePhoneNotifications(false)">${tr('Enable Alerts','అలర్ట్స్ ఆన్')}</button>`
    : '';
  const installBtn = !installed
    ? `<button class="ghost" onclick="openPhoneInstallM()" title="${tr('Install Phone App / Download APK','ఫోన్ యాప్ ఇన్‌స్టాల్ / APK డౌన్‌లోడ్')}">${window.deferredPwaPrompt ? '+ ' + tr('Install App','యాప్ ఇన్‌స్టాల్') : tr('Phone App','ఫోన్ యాప్')}</button>`
    : '';
  const a11yLarge = typeof document !== 'undefined' && document.documentElement && document.documentElement.dataset.a11y === 'large';
  return `<header class="nf-topbar">
  <div style="display:flex;align-items:center;gap:14px;min-width:0">
    <div class="nf-brand" title="${esc(sub)}" onclick="focusLoginPhone()">
      <div class="nf-brand-word">GANGAYA</div>
      <span class="nf-brand-tag">EST. 1992</span>
    </div>
    ${midLinks?`<div class="nf-top-links">${midLinks}</div>`:''}
  </div>
  <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
    ${btns||''}
    ${notifBtn}
    ${installBtn}
    <button class="ghost" onclick="toggleA11y()" title="${tr('Large Text Mode (Elderly Friendly)','పెద్ద అక్షరాలు (చదవడానికి సులభం)')}">${a11yLarge ? 'A-' : 'A+'}</button>
    <button class="ghost" onclick="thm()">${tr('Theme','థీమ్')}</button>
    <button class="ghost" onclick="lng()">${lang==='en'?'తెలుగు':'English'}</button>
  </div>
</header><div class="nf-head-gap"></div>`}
const lng=()=>{lang=lang==='en'?'te':'en';try{localStorage.g_lang=lang}catch(e){}draw()};
const toggleA11y=()=>{try{const d=document.documentElement;const next=d.dataset.a11y==='large'?'':'large';if(next)d.dataset.a11y='large';else delete d.dataset.a11y;localStorage.g_a11y=next;}catch(e){}draw()};
function clearClientAuthCaches(){
  try{
    localStorage.removeItem('g_cust_db');
    localStorage.removeItem('g_cache');
    if(typeof window!=='undefined'){
      window.__lastLocalMutationTs=0;
      if(window.appNet){window.appNet.syncPending=false;window.appNet.saveError=null;}
    }
    if(typeof caches!=='undefined'&&caches.keys){
      caches.keys().then(ks=>Promise.all(ks.filter(k=>!k.includes('v59')).map(k=>caches.delete(k)))).catch(()=>{});
    }
  }catch(e){}
}

/* ---------- Home Interactive Calculator, Categories & FAQ Helpers ---------- */
window.calcAmt = window.calcAmt || 10000;
window.calcWeeks = window.calcWeeks || 20;
window.openFaqIdx = (typeof window.openFaqIdx === 'number') ? window.openFaqIdx : 0;
window.homePlanCat = window.homePlanCat || 'all';

function setHomePlanCat(cat) {
  window.homePlanCat = cat || 'all';
  draw();
}

function calcLoanMetrics(amt, weeks) {
  const a = Math.max(1000, Math.min(200000, Math.round(Number(amt) || 10000)));
  const w = Math.max(4, Math.min(52, Math.round(Number(weeks) || 20)));
  const aPaise = a * 100;
  const rateBps = w <= 12 ? 1200 : (w <= 20 ? 2000 : 2500);
  const rawRepayPaise = Math.round((aPaise * (10000 + rateBps)) / 10000);
  const weekly = Math.max(1, Math.round(rawRepayPaise / (w * 100)));
  const repay = weekly * w;
  const fee = Math.max(0, repay - a);
  return { amt: a, weeks: w, repay, weekly, fee };
}

function updateCalcValues(amt, weeks) {
  if (amt !== undefined) window.calcAmt = Number(amt);
  if (weeks !== undefined) window.calcWeeks = Number(weeks);
  const m = calcLoanMetrics(window.calcAmt, window.calcWeeks);
  const pPct = m.repay > 0 ? Math.round(m.amt / m.repay * 100) : 100;
  const elA = $('#calcDispAmt'), elW = $('#calcDispWeeks'), elR = $('#calcDispRepay'), elI = $('#calcDispWeekly'), elF = $('#calcDispFee');
  if (elA) elA.textContent = inr(m.amt);
  if (elW) elW.textContent = m.weeks + ' ' + tr('Weeks','వారాలు');
  if (elR) elR.textContent = inr(m.repay);
  if (elI) elI.textContent = inr(m.weekly) + ' / ' + tr('wk','వారం');
  if (elF) elF.textContent = inr(m.fee);
  if ($('#calcRatioPrin')) $('#calcRatioPrin').textContent = `${tr('Principal Ratio','అసలు వాటా')} ${pPct}%`;
  if ($('#calcRatioMargin')) $('#calcRatioMargin').textContent = `${tr('Margin Ratio','వడ్డీ వాటా')} ${100 - pPct}%`;
  if ($('#calcRatioBar')) $('#calcRatioBar').style.width = pPct + '%';
}

function selectCalcPlan(amt, weeks) {
  window.calcAmt = amt;
  window.calcWeeks = weeks;
  window.prefillLoanAmt = amt;
  window.prefillLoanWeeks = weeks;
  draw();
  setTimeout(() => {
    const el = document.getElementById('loan-calc');
    if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, 40);
}

function applyFromHomeCalc() {
  window.prefillLoanAmt = window.calcAmt || 10000;
  window.prefillLoanWeeks = window.calcWeeks || 20;
  toast(tr('Plan selected: Sign in to request ', 'ప్లాన్ ఎంచుకోబడింది: రుణం కోసం సైన్ ఇన్ చేయండి ') + inr(window.prefillLoanAmt));
  const ph = document.getElementById('ph');
  if (ph) {
    ph.scrollIntoView({ behavior: 'smooth', block: 'center' });
    ph.focus();
  }
}

function toggleFaq(idx) {
  window.openFaqIdx = window.openFaqIdx === idx ? -1 : idx;
  draw();
}

/* ---------- Dynamic Custom Fields Builder & App Announcements Publisher ---------- */
function getCustomFields(includeInactive) {
  const list = Array.isArray(S.customFields) ? S.customFields : [];
  return includeInactive ? list : list.filter(f => f && f.active !== false);
}

function renderCustomFieldInputs(existingData, colSpanStyle) {
  const fields = getCustomFields(false);
  if (!fields.length) return '';
  const data = (existingData && typeof existingData === 'object') ? existingData : {};
  return `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,210px),1fr));gap:10px;margin-top:10px;padding-top:10px;border-top:1px dashed var(--line-strong)${colSpanStyle ? ';' + colSpanStyle : ''}">
    ${fields.map(f => {
      const val = data[f.id] ?? '';
      const reqMark = f.required ? ' *' : '';
      const lbl = esc(tr(f.label, f.te || f.label)) + reqMark;
      const eid = 'cf_' + esc(f.id);
      if (f.type === 'select') {
        const opts = Array.isArray(f.options) ? f.options : String(f.options || '').split(',').map(x => x.trim()).filter(Boolean);
        return `<div><label for="${eid}"><b>${lbl}</b></label><select id="${eid}">
          <option value="">${tr('Select...','ఎంచుకోండి...')}</option>
          ${opts.map(o => `<option value="${esc(o)}" ${String(val) === o ? 'selected' : ''}>${esc(o)}</option>`).join('')}
        </select></div>`;
      }
      if (f.type === 'textarea') {
        return `<div style="grid-column:1 / -1"><label for="${eid}"><b>${lbl}</b></label><textarea id="${eid}" rows="2" placeholder="${esc(f.placeholder || '')}">${esc(val)}</textarea></div>`;
      }
      const inpType = f.type === 'number' ? 'number' : (f.type === 'date' ? 'date' : 'text');
      return `<div><label for="${eid}"><b>${lbl}</b></label><input id="${eid}" type="${inpType}" value="${esc(val)}" placeholder="${esc(f.placeholder || '')}"></div>`;
    }).join('')}
  </div>`;
}

function readCustomFieldInputs() {
  const fields = getCustomFields(false);
  const data = {};
  for (const f of fields) {
    const el = document.querySelector('#cf_' + f.id);
    const val = el ? String(el.value || '').trim() : '';
    if (f.required && !val) {
      return { ok: false, error: tr(`Please fill required field: ${f.label}`, `దయచేసి అవసరమైన ఫీల్డ్ పూరించండి: ${f.te || f.label}`) };
    }
    if (val) data[f.id] = val;
  }
  return { ok: true, data };
}

function renderCustomDataTags(customData) {
  if (!customData || typeof customData !== 'object') return '';
  const all = getCustomFields(true);
  const map = new Map(all.map(f => [f.id, f]));
  const items = Object.entries(customData).filter(([k, v]) => map.has(k) && v !== undefined && v !== null && String(v).trim() !== '');
  if (!items.length) return '';
  return items.map(([k, v]) => {
    const f = map.get(k);
    const lbl = tr(f.label, f.te || f.label);
    return `<span class="chip" style="font-size:11px"><b>${esc(lbl)}:</b> ${esc(v)}</span>`;
  }).join(' ');
}

function openCustomFieldsManager() {
  if (!isStaff() || U.role !== 'a') return;
  const fields = getCustomFields(true);
  openM(`
    <div style="border-bottom:2px solid var(--brass);padding-bottom:10px;margin-bottom:14px">
      <div style="font-size:11px;font-weight:800;letter-spacing:1px;color:var(--brass)">CUSTOM FIELDS BUILDER</div>
      <h3 style="margin:4px 0 0">${tr('Add & Manage Custom Customer Fields','కస్టమ్ ఫారమ్ ఫీల్డ్స్ జోడించండి')}</h3>
      <p class="mute" style="font-size:12.5px;margin:4px 0 0">${tr('Any field added here appears automatically in Customer Applications, Member Profiles, Admin Edit Modals, and Email Alerts.','ఇక్కడ జోడించిన ప్రతి ఫీల్డ్ కస్టమర్ దరఖాస్తు, ప్రొఫైల్ & అడ్మిన్ పేజీలలో ఆటోమేటిక్‌గా కనిపిస్తుంది.')}</p>
    </div>

    <div style="background:var(--well);border:1px solid var(--line);border-radius:6px;padding:12px;margin-bottom:14px">
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,180px),1fr));gap:10px">
        <div><label for="cf_lbl"><b>${tr('Field Name (English) *','ఫీల్డ్ పేరు (ఇంగ్లీష్) *')}</b></label><input id="cf_lbl" placeholder="${tr('e.g. Ration Card No, Father Name','ఉదా: రేషన్ కార్డు నం, తండ్రి పేరు')}"></div>
        <div><label for="cf_te">${tr('Label (Telugu)','పేరు (తెలుగు)')}</label><input id="cf_te" placeholder="${tr('Optional Telugu label','తెలుగులో పేరు')}"></div>
        <div><label for="cf_type">${tr('Input Type','రకం')}</label><select id="cf_type" onchange="if($('#cf_opts_wrap'))$('#cf_opts_wrap').style.display=this.value==='select'?'block':'none'">
          <option value="text">${tr('Short Text','టెక్స్ట్')}</option>
          <option value="number">${tr('Number','సంఖ్య')}</option>
          <option value="select">${tr('Dropdown List','డ్రాప్‌డౌన్')}</option>
          <option value="date">${tr('Date','తేదీ')}</option>
          <option value="textarea">${tr('Long Notes','వివరణాత్మక టెక్స్ట్')}</option>
        </select></div>
        <div><label for="cf_ph">${tr('Placeholder Hint','సూచన టెక్స్ట్')}</label><input id="cf_ph" placeholder="${tr('Optional hint','ఐచ్ఛిక సూచన')}"></div>
      </div>
      <div id="cf_opts_wrap" style="display:none;margin-top:8px">
        <label for="cf_opts">${tr('Dropdown Choices (comma separated)','డ్రాప్‌డౌన్ ఎంపికలు (కామాతో విభజించండి)')}</label>
        <input id="cf_opts" placeholder="Own House, Rented, Joint Family">
      </div>
      <label class="chk" style="margin-top:10px"><input type="checkbox" id="cf_req"><span>${tr('Mark as Required Field (Borrowers must submit before accessing portal)','తప్పనిసరి ఫీల్డ్‌గా సెట్ చేయండి (సభ్యులు సమర్పించే వరకు పోర్టల్ తెరుచుకోదు)')}</span></label>
      <div class="err" id="cfe"></div>
      <button class="gold" style="width:100%;margin-top:8px" onclick="addCustomField()">+ ${tr('Add Custom Field Now','కొత్త ఫీల్డ్ జతచేయండి')}</button>
    </div>

    <h4 style="margin:0 0 8px">${tr('Active & Saved Custom Fields','ప్రస్తుతం ఉన్న కస్టమ్ ఫీల్డ్స్')} (${fields.length})</h4>
    <div style="max-height:240px;overflow:auto;display:grid;gap:8px">
      ${fields.map(f => `
        <div class="item">
          <div>
            <b>${esc(tr(f.label, f.te || f.label))}</b>
            <span class="chip" style="font-size:10.5px">${esc((f.type || 'text').toUpperCase())}</span>
            ${f.required ? `<span class="chip bad-t" style="font-size:10.5px">${tr('Required','తప్పనిసరి')}</span>` : ''}
            <span class="chip ${f.active !== false ? 'ok' : 'warn'}" style="font-size:10.5px">${f.active !== false ? tr('Shown','కనిపిస్తుంది') : tr('Hidden','దాచబడింది')}</span>
          </div>
          <div class="row" style="gap:6px">
            <button class="ghost" style="padding:5px 9px;font-size:11.5px" onclick="toggleCustomField('${esc(f.id)}')">${f.active !== false ? tr('Hide','దాచు') : tr('Show','చూపించు')}</button>
            <button class="ghost" style="padding:5px 9px;font-size:11.5px;color:var(--bad);border-color:var(--bad)" onclick="deleteCustomField('${esc(f.id)}')">${tr('Delete','తొలగించు')}</button>
          </div>
        </div>
      `).join('') || `<div class="mute" style="font-size:13px">${tr('No custom fields added yet. Add your first field above!','ఇంకా కస్టమ్ ఫీల్డ్స్ లేవు. పైన కొత్త ఫీల్డ్ జతచేయండి!')}</div>`}
    </div>
    <div class="row" style="margin-top:14px"><button class="ghost grow" onclick="closeM()">${tr('Done / Close','పూర్తయింది / మూసివేయి')}</button></div>
  `);
}

function addCustomField() {
  const label = ($('#cf_lbl')?.value || '').trim().slice(0, 60);
  const te = ($('#cf_te')?.value || '').trim().slice(0, 60) || label;
  const type = ($('#cf_type')?.value || 'text').trim();
  const placeholder = ($('#cf_ph')?.value || '').trim().slice(0, 80);
  const optionsRaw = ($('#cf_opts')?.value || '').trim();
  const required = Boolean($('#cf_req')?.checked);
  const errEl = $('#cfe');
  if (!label || label.length < 2) {
    if (errEl) errEl.textContent = tr('Enter a field name (min 2 characters)', 'ఫీల్డ్ పేరు నమోదు చేయండి');
    return;
  }
  const options = type === 'select' ? optionsRaw.split(',').map(x => x.trim()).filter(Boolean) : [];
  if (type === 'select' && options.length < 2) {
    if (errEl) errEl.textContent = tr('Enter at least 2 comma-separated dropdown choices', 'కనీసం 2 డ్రాప్‌డౌన్ ఎంపికలు ఇవ్వండి');
    return;
  }
  S.customFields = Array.isArray(S.customFields) ? S.customFields : [];
  S.customFields.push({
    id: 'fld_' + uid(),
    label, te, type, placeholder, options, required,
    active: true,
    ts: Date.now()
  });
  save({ immediate: true });
  toast(tr(`Custom field "${label}" added ✓`, `కొత్త ఫీల్డ్ "${label}" జతచేయబడింది ✓`));
  openCustomFieldsManager();
  draw();
}

function toggleCustomField(id) {
  const f = (S.customFields || []).find(x => x && x.id === id);
  if (!f) return;
  f.active = (f.active === false);
  save({ immediate: true });
  toast(tr(f.active ? 'Custom field enabled' : 'Custom field hidden', f.active ? 'ఫీల్డ్ ఆన్ అయింది' : 'ఫీల్డ్ దాచబడింది'));
  openCustomFieldsManager();
  draw();
}

function deleteCustomField(id) {
  if (!confirm(tr('Delete this custom field from forms?', 'ఈ కస్టమ్ ఫీల్డ్‌ను తొలగించాలా?'))) return;
  S.customFields = (S.customFields || []).filter(x => x && x.id !== id);
  (Array.isArray(S.members) ? S.members : []).forEach(m => {
    if (m && m.customData && typeof m.customData === 'object' && Object.prototype.hasOwnProperty.call(m.customData, id)) {
      delete m.customData[id];
      m.updatedAt = Date.now();
    }
  });
  (Array.isArray(S.applications) ? S.applications : []).forEach(a => {
    if (a && a.customData && typeof a.customData === 'object' && Object.prototype.hasOwnProperty.call(a.customData, id)) {
      delete a.customData[id];
      a.updatedAt = Date.now();
    }
  });
  save({ immediate: true });
  toast(tr('Custom field removed', 'ఫీల్డ్ తొలగించబడింది'));
  openCustomFieldsManager();
  draw();
}

function renderAnnouncementsBanner(opts) {
  const vid = (opts && opts.vid) || '';
  const isPublic = Boolean(opts && opts.isPublic);
  const list = (Array.isArray(S.announcements) ? S.announcements : [])
    .filter(a => a && a.active !== false)
    .filter(a => isPublic ? Boolean(a.showPublic) : (a.vid === 'all' || !vid || a.vid === vid))
    .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (b.ts || 0) - (a.ts || 0))
    .slice(0, isPublic ? 2 : 3);
  if (!list.length) return '';
  return `<div style="display:grid;gap:10px;margin:${isPublic ? '14px auto 0;max-width:1280px;padding:0 28px' : '0 0 14px'}">
    ${list.map(a => {
      const tone = a.tone === 'ok' ? 'var(--ok)' : (a.tone === 'warn' ? 'var(--warn)' : (a.tone === 'info' ? '#3B82F6' : 'var(--brass)'));
      const ctaBtn = a.cta === 'apply'
        ? `<button class="gold" style="padding:7px 14px;font-size:12.5px" onclick="openApplicationForm(${opts && opts.mid ? "'" + esc(opts.mid) + "'" : ''})">${esc(a.ctaLabel || tr('Open Application →','దరఖాస్తు తెరవండి →'))}</button>`
        : (a.cta === 'pay' && !isPublic
          ? `<button class="gold" style="padding:7px 14px;font-size:12.5px" onclick="document.getElementById('pay-section')?.scrollIntoView({behavior:'smooth'})">${esc(a.ctaLabel || tr('Pay Now →','ఇప్పుడే చెల్లించండి →'))}</button>`
          : (a.cta === 'link' && a.ctaUrl && /^https:\/\//i.test(a.ctaUrl)
            ? `<a class="btn gold" style="padding:7px 14px;font-size:12.5px" href="${esc(a.ctaUrl)}" target="_blank" rel="noopener">${esc(a.ctaLabel || tr('Open Link →','లింక్ తెరవండి →'))}</a>`
            : ''));
      const vObj = a.vid && a.vid !== 'all' ? vil(a.vid) : null;
      return `<div class="card" style="padding:14px 18px;border:1px solid ${tone};border-left:5px solid ${tone};background:var(--well);display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin:0">
        <div style="flex:1;min-width:220px">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px">
            <span class="chip" style="border-color:${tone};color:${tone};font-size:10.5px">${esc(a.category || 'NOTICE')}</span>
            ${a.pinned ? `<span class="chip warn" style="font-size:10px">${tr('PINNED','పిన్ చేయబడింది')}</span>` : ''}
            ${vObj ? `<span class="chip" style="font-size:10px">${esc(vl(vObj))}</span>` : `<span class="chip" style="font-size:10px">${tr('All Participants','అందరికీ')}</span>`}
            <span class="mute" style="font-size:11px">${a.ts ? new Date(a.ts).toLocaleDateString('en-IN',{timeZone:'Asia/Kolkata'}) : ''}</span>
          </div>
          <b style="font-size:15px">${esc(a.title || '')}</b>
          <div class="mute" style="font-size:13px;margin-top:3px;line-height:1.5">${esc(a.message || '')}</div>
        </div>
        ${ctaBtn ? `<div class="row">${ctaBtn}</div>` : ''}
      </div>`;
    }).join('')}
  </div>`;
}

async function publishAnnouncement() {
  if (!isStaff() || U.role !== 'a') return;
  const title = ($('#pub_title')?.value || '').trim().slice(0, 120);
  const message = ($('#pub_msg')?.value || '').trim().slice(0, 800);
  const category = ($('#pub_cat')?.value || 'OFFICIAL NOTICE').trim().slice(0, 40);
  const tone = ($('#pub_tone')?.value || 'urgent').trim();
  const vid = ($('#pub_vid')?.value || 'all').trim();
  const showPublic = Boolean($('#pub_public')?.checked);
  const pinned = Boolean($('#pub_pin')?.checked);
  const alsoBroadcast = Boolean($('#pub_notify')?.checked);
  const reqAck = Boolean($('#pub_req_ack')?.checked);
  const cta = ($('#pub_cta')?.value || 'none').trim();
  const ctaLabel = ($('#pub_ctalbl')?.value || '').trim().slice(0, 50);
  const ctaUrl = ($('#pub_ctaurl')?.value || '').trim().slice(0, 240);
  const errEl = $('#pub_err');
  if (errEl) errEl.textContent = '';

  if (!title || !message) {
    if (errEl) errEl.textContent = tr('Enter both Announcement Title and Message', 'ప్రకటన శీర్షిక మరియు సందేశాన్ని నమోదు చేయండి');
    return;
  }
  if (cta === 'link' && !/^https:\/\//i.test(ctaUrl)) {
    if (errEl) errEl.textContent = tr('Enter a valid https:// link URL', 'సరైన https:// లింక్ ఇవ్వండి');
    return;
  }

  S.announcements = Array.isArray(S.announcements) ? S.announcements : [];
  const ann = {
    id: 'ann_' + uid(),
    title, message, category, tone, vid, showPublic, pinned,
    cta, ctaLabel, ctaUrl: cta === 'link' ? ctaUrl : '',
    active: true,
    ts: Date.now()
  };
  S.announcements.unshift(ann);
  if ($('#pub_title')) $('#pub_title').value = '';
  if ($('#pub_msg')) $('#pub_msg').value = '';
  try { localStorage.setItem('g_db', JSON.stringify(S)); } catch (e) {}
  toast(tr('Publishing notice live...', 'ప్రకటన ప్రచురిస్తోంది...'));
  draw();

  if (typeof safeFetch === 'function') {
    const syncJobs = [
      safeFetch('/api/db', {
        method: 'POST',
        credentials: 'same-origin',
        headers: getStaffHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(Object.assign({}, S, getApiAuthPayload()))
      }).catch(() => null)
    ];
    if (alsoBroadcast) {
      syncJobs.push(safeFetch('/api/mail-notify', {
        method: 'POST',
        credentials: 'same-origin',
        headers: getStaffHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(Object.assign({
          event: 'broadcast_customer_email',
          payload: {
            vid,
            filterMode: 'all',
            subject: title,
            badge: category,
            message,
            includeLoanSummary: false,
            requireAck: reqAck,
            sendEmail: true,
            sendInApp: true
          }
        }, getApiAuthPayload()))
      }).catch(() => null));
    } else if (reqAck) {
      syncJobs.push(safeFetch('/api/db', {
        method: 'POST',
        credentials: 'same-origin',
        headers: getStaffHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(Object.assign({
          action: 'send_admin_notice',
          title,
          message,
          tone,
          targetMode: vid === 'all' ? 'all' : 'village',
          targetVid: vid === 'all' ? '' : vid,
          sendEmail: false
        }, getApiAuthPayload()))
      }).then(r => safeJson(r)).then(out => {
        if (out && Array.isArray(out.adminNotices)) { S.adminNotices = out.adminNotices; draw(); }
      }).catch(() => null));
    }
    Promise.allSettled(syncJobs).then(() => {
      toast(tr('Published live in app for all matching participants ✓', 'యాప్‌లో అందరికీ ప్రచురించబడింది ✓'));
    });
  }
}

function toggleAnnouncement(id, field) {
  const a = (S.announcements || []).find(x => x && x.id === id);
  if (!a) return;
  if (field === 'pin') a.pinned = !a.pinned;
  else if (field === 'active') a.active = (a.active === false);
  save({ immediate: true });
  toast(tr(field === 'active' ? (a.active === false ? 'Notice closed ✓' : 'Notice reopened ✓') : 'Notice updated ✓', 'ప్రకటన అప్‌డేట్ అయింది ✓'));
  draw();
}

function deleteAnnouncement(id) {
  if (!confirm(tr('Delete this published announcement?', 'ఈ ప్రకటనను తొలగించాలా?'))) return;
  S.announcements = (S.announcements || []).filter(x => x && x.id !== id);
  save({ immediate: true });
  toast(tr('Announcement deleted ✓', 'ప్రకటన తొలగించబడింది ✓'));
  draw();
}

function openFeatureSpotlight(idx) {
  const specs = [
    [tr('Live Khata Trust Score & Dynamic Tiers (16%-20%)','లైవ్ ఖాతా ట్రస్ట్ స్కోర్ & డైనమిక్ వడ్డీ స్థాయిలు'), tr('Every on-time weekly repayment (+6 pts), completed loan cycle (+60 pts), and verified Digital KYC (+50 pts) raises your Trust Score (300-900)—unlocking ₹50,000+ limits and lower Loyalty Tier borrowing rates (Silver 19%, Gold 18%, Platinum 16%).','ప్రతి సకాల చెల్లింపుతో మీ ట్రస్ట్ స్కోర్ (300-900) పెరిగి ₹50,000+ పరిమితి మరియు తక్కువ వడ్డీ స్థాయిలు (సిల్వర్ 19%, గోల్డ్ 18%, ప్లాటినం 16%) లభిస్తాయి.')],
    [tr('FD & RD Savings (+1% to +1.5% Over Banks)','FD & RD పొదుపు (+1% నుండి +1.5% అదనపు వడ్డీ)'), tr('Earn 7.5%-8.5% p.a. on Fixed Deposits and 7.0%-8.0% p.a. on weekly RDs—safely +1.0% to +1.5% higher than outside banks (6%-7% p.a.). View exact UPI QR / Bank payment details, submit 12-digit UTR & screenshot, and receive verified QR PDF Certificates after Admin check (2% early closure charge; 0% at maturity).','బయట బ్యాంకుల కంటే 1% నుండి 1.5% అదనంగా FD పై 7.5%-8.5% మరియు RD పై 7.0%-8.0% వడ్డీ పొందండి. QR కోడ్ ద్వారా చెల్లించి, అడ్మిన్ ధృవీకరణ తర్వాత అధికారిక సర్టిఫికెట్ పొందండి.')],
    [tr('4-Step Application & Hardship Restructure Tracker','4-దశల దరఖాస్తు & రీస్ట్రక్చర్ ట్రాకర్'), tr('Track your onboarding and loan applications step-by-step (Submitted -> Under Review -> Approved -> Disbursed) plus Scheduled Disbursal Dates and Hardship Tenure Restructuring in real time.','మీ దరఖాస్తు ఏ దశలో ఉందో (సమర్పణ -> సమీక్ష -> ఆమోదం -> మంజూరు) మరియు వాయిదా పొడిగింపు వివరాలను లైవ్‌లో చూడండి.')],
    [tr('On-Site QR Collect & Offline Payment Sync','నేరుగా QR వసూలు & ఆఫ్‌లైన్ మోడ్'), tr('Pay installments via instant collector QR codes on-site, PhonePe/GPay/Paytm UPI, or Cash even in weak rural network zones with offline queuing and automatic sync receipts.','గ్రామాల్లో సిగ్నల్ తక్కువగా ఉన్నప్పుడు కూడా ఆఫ్‌లైన్ క్యూ ద్వారా చెల్లింపులు నమోదు చేసి నెట్ రాగానే ఆటోమేటిక్‌గా రసీదులు పంపుతాము.')],
    [tr('Partial Payment History Trend Graphs','చెల్లింపు చరిత్ర గ్రాఫ్'), tr('Visualize every partial and weekly repayment cleanly on an interactive Passbook trend chart alongside running balances and recovery progress.','మీ పాస్‌బుక్‌లో ప్రతి చెల్లింపును బార్ మరియు ట్రెండ్ గ్రాఫ్ ద్వారా స్పష్టంగా చూడండి.')],
    [tr('Guarantor Protection & Automated Late-Fee Shield','హామీదారు & పారదర్శక ఆలస్యపు రుసుము'), tr('Link co-borrower / family guarantor details cleanly for mutual security, and view grace-period rules transparently with zero hidden charges.','భద్రత కోసం హామీదారు వివరాలు జతచేసి, పారదర్శక గ్రేస్ పిరియడ్ నియమాలను చూడండి.')],
    [tr('KYC Document Version Control & Vault','KYC డాక్యుమెంట్ వెర్షన్ చరిత్ర'), tr('Every Aadhaar photo, signed xerox, and digital signature update preserves an immutable v1, v2 audit history with timestamps.','ప్రతి KYC, ఆధార్ మరియు సంతకం అప్‌డేట్ తేదీలతో వెర్షన్ చరిత్రగా భద్రపరచబడుతుంది.')],
    [tr('Instant PDF Certificates, Passbooks & CSV','తక్షణ PDF సర్టిఫికెట్లు, పాస్‌బుక్ & CSV'), tr('Download printable FD/RD Certificates, Digital Agreements, No-Dues Certificates (NOC), Passbooks, QR Receipts, and CSV statements anytime.','FD/RD సర్టిఫికెట్లు, ఒప్పందాలు, NOC, పాస్‌బుక్ PDF మరియు CSV స్టేట్‌మెంట్లు ఎప్పుడైనా డౌన్‌లోడ్ చేసుకోండి.')]
  ];
  const item = specs[idx] || specs[0];
  openM(`<div style="border-bottom:2px solid var(--brass);padding-bottom:10px;margin-bottom:12px"><div style="font-size:11px;font-weight:800;letter-spacing:1px;color:var(--brass)">GANGAYA DIGITAL KHATA</div><h3 style="margin:4px 0 0">${esc(item[0])}</h3></div><p style="font-size:14.5px;line-height:1.65;color:var(--ink)">${esc(item[1])}</p><div class="row" style="margin-top:16px"><button class="ghost" onclick="closeM()">${tr('Close','మూసివేయి')}</button><button class="gold grow" onclick="closeM();document.getElementById('ph')?.focus()">${tr('Sign In Now','ఇప్పుడే సైన్ ఇన్')}</button></div>`);
}

function parseValidDobClient(dobStr) {
  const s = String(dobStr || '').trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return { ok: false, error: tr('Date of Birth is mandatory (YYYY-MM-DD)', 'పుట్టిన తేదీ (DOB) తప్పనిసరి') };
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
    return { ok: false, error: tr('Enter a valid calendar Date of Birth', 'సరైన పుట్టిన తేదీని నమోదు చేయండి') };
  }
  const now = new Date();
  let age = now.getUTCFullYear() - y;
  const mDiff = now.getUTCMonth() - (mo - 1);
  if (mDiff < 0 || (mDiff === 0 && now.getUTCDate() < d)) age--;
  if (age < 18 || age > 110) return { ok: false, error: tr('Applicant must be between 18 and 110 years old', 'వయస్సు 18 మరియు 110 సంవత్సరాల మధ్య ఉండాలి') };
  return { ok: true, dob: s, y, mo, d };
}

function validatePasswordClient(pw, dobStr, ctx) {
  const s = String(pw || '');
  if (s.length < 8 || s.length > 64) return tr('Password must be 8–64 characters long', 'పాస్‌వర్డ్ 8 నుండి 64 అక్షరాలు ఉండాలి');
  if (!/[A-Z]/.test(s)) return tr('Password must include at least 1 uppercase letter (A-Z)', 'పాస్‌వర్డ్‌లో కనీసం 1 క్యాపిటల్ అక్షరం (A-Z) ఉండాలి');
  if (!/[a-z]/.test(s)) return tr('Password must include at least 1 lowercase letter (a-z)', 'పాస్‌వర్డ్‌లో కనీసం 1 చిన్న అక్షరం (a-z) ఉండాలి');
  if (!/[0-9]/.test(s)) return tr('Password must include at least 1 number (0-9)', 'పాస్‌వర్డ్‌లో కనీసం 1 అంకె (0-9) ఉండాలి');
  if (!/[^A-Za-z0-9\s]/.test(s)) return tr('Password must include at least 1 special character (!@#$%^&* etc.)', 'పాస్‌వర్డ్‌లో కనీసం 1 ప్రత్యేక చిహ్నం (!@#$% మొ.) ఉండాలి');
  const lower = s.toLowerCase();
  const digitsOnly = s.replace(/\D+/g, '');
  const phone = String((ctx && ctx.phone) || '').replace(/\D+/g, '');
  if (phone && (lower.includes(phone) || (phone.length >= 6 && lower.includes(phone.slice(-6))) || (phone.length >= 6 && lower.includes(phone.slice(0, 6))))) {
    return tr('Password cannot contain your mobile number or its digits', 'పాస్‌వర్డ్‌లో మీ మొబైల్ నంబర్ ఉండకూడదు');
  }
  const dob = parseValidDobClient(dobStr);
  if (dob.ok) {
    const mm = String(dob.mo).padStart(2, '0');
    const dd = String(dob.d).padStart(2, '0');
    const yy = String(dob.y);
    const dobTokens = [dob.dob, dd + mm + yy, yy + mm + dd, mm + dd + yy, dd + mm + yy.slice(-2), yy];
    if (dobTokens.some(tok => lower.includes(tok) || (digitsOnly && digitsOnly.includes(tok)))) {
      return tr('Password cannot contain your Date of Birth or birth year', 'పాస్‌వర్డ్‌లో మీ పుట్టిన తేదీ ఉండకూడదు');
    }
  }
  const rawNames = [ctx && ctx.name, ctx && ctx.te].filter(Boolean);
  for (const nmStr of rawNames) {
    const cleaned = String(nmStr).toLowerCase().trim();
    if (cleaned.length >= 3 && lower.includes(cleaned)) {
      return tr('Password cannot contain your name', 'పాస్‌వర్డ్‌లో మీ పేరు ఉండకూడదు');
    }
    const parts = cleaned.split(/[\s._-]+/).filter(t => t.length >= 3);
    for (const part of parts) {
      if (lower.includes(part)) return tr('Password cannot contain parts of your name', 'పాస్‌వర్డ్‌లో మీ పేరులోని భాగం ఉండకూడదు');
    }
  }
  return null;
}

const PASSWORD_RULES_HINT = () => tr(
  'Min 8 chars · 1 Uppercase (A-Z) · 1 Lowercase (a-z) · 1 Number (0-9) · 1 Special (!@#$) · Cannot use Name, DOB, or Mobile.',
  'కనీసం 8 అక్షరాలు · 1 క్యాపిటల్ (A-Z) · 1 స్మాల్ (a-z) · 1 అంకె (0-9) · 1 స్పెషల్ (@#$) · పేరు, పుట్టిన తేదీ, ఫోన్ వాడకూడదు.'
);

function openApplicationForm(existingMid) {
  const m = existingMid ? mem(existingMid) : (typeof U !== 'undefined' && U.role === 'c' ? S.members.find(x => x && x.phone === U.phone && !x.arch) : null);
  const vs = Array.isArray(S.villages) ? S.villages : [];
  const k = m && S.kyc ? S.kyc[m.id] : null;
  const defVid = (m && m.vid) || (vs[0] && vs[0].id) || '';
  const hasExistingLoan = Boolean(m && (due(m) > 0 || (S.reqs || []).some(r => r && r.mid === m.id && (r.status === 'pending' || r.status === 'waiting'))));
  const defAmt = (!m || !hasExistingLoan) ? (m ? '' : '10000') : '0';
  const loanBlockHtml = hasExistingLoan ? `
    <div style="background:var(--well);border:1px solid var(--line);border-radius:6px;padding:12px;margin-top:12px;font-size:12.5px;color:var(--mute);line-height:1.5">
      <b style="color:var(--ink)">${tr('Active / Pending Loan Detected','ప్రస్తుతం కొనసాగుతున్న రుణం ఉంది')}:</b>
      ${tr('Submitting this form updates your customer profile & enables official email notifications. Additional loan requests are disabled while an active loan is open.','ఈ ఫారమ్ ద్వారా మీ కస్టమర్ వివరాలు & ఈమెయిల్ నోటిఫికేషన్లు అప్‌డేట్ అవుతాయి. ప్రస్తుత రుణం కొనసాగుతున్నందున కొత్త రుణ అభ్యర్థన అందుబాటులో ఉండదు.')}
    </div>` : `
    <div style="background:var(--well);border:1px solid var(--line);border-radius:6px;padding:12px;margin-top:12px">
      <label class="chk" style="margin:0 0 8px">
        <input type="checkbox" id="ap_wantloan" ${!m ? 'checked' : ''} onchange="calcAppPreview()">
        <b>${m ? tr('Also request a new loan amount right now','ఇప్పుడే కొత్త రుణం కూడా అభ్యర్థించండి') : tr('Request Loan Amount With This Application','ఈ దరఖాస్తుతో రుణం అభ్యర్థించండి')}</b>
      </label>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,150px),1fr));gap:10px">
        <div>
          <label for="ap_amt">${tr('Requested Principal (₹)','అవసరమైన అసలు (₹)')}</label>
          <input id="ap_amt" type="number" min="0" max="500000" value="${defAmt}" oninput="calcAppPreview()" placeholder="10000">
        </div>
        <div>
          <label for="ap_wks">${tr('Repayment Tenure (Weeks)','వారాలు')}</label>
          <select id="ap_wks" onchange="calcAppPreview()">
            <option value="10">10 ${tr('Weeks','వారాలు')}</option>
            <option value="20" selected>20 ${tr('Weeks','వారాలు')}</option>
            <option value="26">26 ${tr('Weeks','వారాలు')}</option>
          </select>
        </div>
      </div>
      <div id="ap_prev" class="mute" style="font-size:12.5px;margin-top:6px"></div>
    </div>`;
  openM(`
    <div style="border-bottom:2px solid var(--brass);padding-bottom:10px;margin-bottom:14px">
      <div style="font-size:11px;font-weight:800;letter-spacing:1px;text-transform:uppercase;color:var(--brass)">${m ? tr('EXISTING APPLICANT PROFILE & EMAIL UPDATE','పాత దరఖాస్తుదారుడి పూర్తి వివరాలు & ఈమెయిల్') : tr('NEW CUSTOMER LOAN APPLICATION','కొత్త కస్టమర్ రుణ దరఖాస్తు')}</div>
      <h3 style="margin:4px 0 0">${m ? tr('Complete Application & Enable Email Alerts','దరఖాస్తు పూర్తి చేసి ఈమెయిల్ అలర్ట్స్ పొందండి') : tr('Apply for Gangaya Village Credit','గంగయ్య గ్రామీణ రుణం కోసం దరఖాస్తు')}</h3>
    </div>

    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,210px),1fr));gap:10px">
      <div>
        <label for="ap_name"><b>${tr('Full Name (English) *','పూర్తి పేరు (ఇంగ్లీష్) *')}</b></label>
        <input id="ap_name" value="${esc(m ? m.name : '')}" placeholder="${tr('Enter full legal name','పూర్తి పేరు నమోదు చేయండి')}">
      </div>
      <div>
        <label for="ap_te">${tr('Name (Telugu)','పేరు (తెలుగు)')}</label>
        <input id="ap_te" value="${esc(m ? (m.te || '') : '')}" placeholder="${tr('Optional Telugu name','తెలుగులో పేరు')}">
      </div>
      <div>
        <label for="ap_phone"><b>${tr('Mobile Number (10 digits) *','మొబైల్ నంబర్ (10 అంకెలు) *')}</b></label>
        <input id="ap_phone" maxlength="10" inputmode="numeric" value="${esc(m ? m.phone : (window.curPhone || ''))}" ${m ? 'readonly' : ''} placeholder="9494201305">
      </div>
      <div>
        <label for="ap_email"><b>${tr('Email Address (For Notifications) *','ఈమెయిల్ చిరునామా (అలర్ట్స్ కోసం) *')}</b></label>
        <input id="ap_email" type="email" value="${esc(m ? (m.email || '') : '')}" placeholder="name@gmail.com">
      </div>
      <div>
        <label for="ap_vid"><b>${tr('Select Village *','గ్రామం ఎంచుకోండి *')}</b></label>
        <select id="ap_vid">
          ${vs.length ? vs.map(v => `<option value="${esc(v.id)}" ${v.id === defVid ? 'selected' : ''}>${esc(vl(v))} (${day(v.day)})</option>`).join('') : `<option value="">${tr('No villages available','గ్రామాలు లేవు')}</option>`}
        </select>
      </div>
      <div>
        <label for="ap_occ"><b>${tr('Occupation / Business *','వృత్తి / వ్యాపారం *')}</b></label>
        <input id="ap_occ" value="${esc(m ? (m.occupation || '') : '')}" placeholder="${tr('e.g. Kirana Shop, Agriculture, Dairy','ఉదా: కిరాణా షాపు, వ్యవసాయం, పాడి')}">
      </div>
      <div>
        <label for="ap_inc">${tr('Monthly Income (₹)','నెలవారీ ఆదాయం (₹)')}</label>
        <input id="ap_inc" type="number" min="0" value="${esc(m && m.income ? m.income : '')}" placeholder="15000">
      </div>
      <div>
        <label for="ap_aad"><b>${tr('Optional Ref (Last 4 Aadhaar Digits Only)','ఐచ్ఛికం: చివరి 4 ఆధార్ అంకెలు మాత్రమే')}</b></label>
        <input id="ap_aad" maxlength="4" inputmode="numeric" value="${esc(((m && m.aadhaarLast4) || (k && k.aadhaar ? k.aadhaar : '')).slice(-4))}" placeholder="${tr('Optional last 4 digits (e.g. 4321)','ఐచ్ఛికం: చివరి 4 అంకెలు')}">
      </div>
      <div>
        <label for="ap_dob"><b>${tr('Date of Birth (Mandatory) *','పుట్టిన తేదీ (తప్పనిసరి) *')}</b></label>
        <input id="ap_dob" type="date" max="${ist()}" value="${esc((m && m.dob) || '')}">
      </div>
    </div>

    <label for="ap_addr" style="margin-top:10px"><b>${tr('Complete Residential Address *','పూర్తి నివాస చిరునామా *')}</b></label>
    <textarea id="ap_addr" rows="2" placeholder="${tr('House No, Street, Landmark, Mandal','ఇంటి నం, వీధి, గ్రామం, మండలం')}">${esc((m && m.address) || (k && k.addr) || '')}</textarea>

    ${renderCustomFieldInputs(m && m.customData)}

    ${loanBlockHtml}

    <label class="chk" style="margin-top:12px">
      <input type="checkbox" id="ap_consent" checked>
      <span style="font-size:12px">${tr('I confirm these details are accurate and agree to receive official loan, receipt & alert emails at the email address above.','పై వివరాలు నిజమైనవని మరియు నా ఈమెయిల్‌కు అధికారిక నోటిఫికేషన్లు రావడానికి అంగీకరిస్తున్నాను.')}</span>
    </label>
    ${m && m.appSubmitted ? `<label class="chk" style="margin-top:6px"><input type="checkbox" id="ap_send_mail"><span style="font-size:12px;color:var(--mute)">${tr('Send email confirmation for this field update (leave unchecked to update silently without sending mail)','ఈ మార్పులకు ఈమెయిల్ పంపండి (ఈమెయిల్ వద్దనుకుంటే టిక్ చేయకండి)')}</span></label>` : ''}

    <div class="err" id="ape"></div>
    <div class="row" style="margin-top:14px">
      <button class="ghost" onclick="closeM()">${tr('Cancel','రద్దు')}</button>
      <button class="gold grow" id="ap_btn" onclick="submitApplicationForm('${m ? esc(m.id) : ''}')">${m && m.appSubmitted ? tr('Save Updated Fields ✓','మార్పులు సేవ్ చేయండి ✓') : tr('Submit Application & Enable Email ✓','దరఖాస్తు సమర్పించండి ✓')}</button>
    </div>
  `);
  calcAppPreview();
}

function calcAppPreview() {
  const prev = $('#ap_prev');
  if (!prev) return;
  const want = $('#ap_wantloan') ? $('#ap_wantloan').checked : true;
  const amt = Math.max(0, Number($('#ap_amt')?.value || 0) || 0);
  const wks = Math.max(1, Number($('#ap_wks')?.value || 20) || 20);
  if (!want || amt <= 0) {
    prev.textContent = tr('Submitting application & email notification registration without new loan disbursement.', 'కొత్త రుణ అభ్యర్థన లేకుండా మీ పూర్తి వివరాలు & ఈమెయిల్ నమోదు చేయబడుతుంది.');
    return;
  }
  const rep = Math.round(amt * 1.2);
  const inst = Math.max(1, Math.round(rep / wks));
  prev.innerHTML = `${tr('Estimated Repayable:','అంచనా మొత్తం:')} <b>${inr(rep)}</b> · ${tr('Weekly Installment:','వారపు వాయిదా:')} <b>${inr(inst)}/wk</b> (${wks} ${tr('weeks','వారాలు')})`;
}

async function submitApplicationForm(existingMid) {
  const err = $('#ape');
  const setE = (msg) => { if (err) err.textContent = msg; };
  const name = ($('#ap_name')?.value || '').trim();
  const te = ($('#ap_te')?.value || '').trim() || name;
  const phone = ($('#ap_phone')?.value || '').trim();
  const email = ($('#ap_email')?.value || '').trim().toLowerCase();
  const vid = ($('#ap_vid')?.value || '').trim();
  const occupation = ($('#ap_occ')?.value || '').trim();
  const income = Math.max(0, Number($('#ap_inc')?.value || 0) || 0);
  const aadhaarRaw = ($('#ap_aad')?.value || '').replace(/\D+/g, '');
  const dob = ($('#ap_dob')?.value || '').trim();
  const address = ($('#ap_addr')?.value || '').trim();
  const targetM = existingMid ? mem(existingMid) : S.members.find(x => x && x.phone === phone && !x.arch);
  const hasExistingLoan = Boolean(targetM && (due(targetM) > 0 || (S.reqs || []).some(r => r && r.mid === targetM.id && (r.status === 'pending' || r.status === 'waiting'))));
  const isLoanRequest = !hasExistingLoan && Boolean($('#ap_wantloan') && $('#ap_wantloan').checked);
  const amt = isLoanRequest ? Math.max(0, Math.round(Number($('#ap_amt')?.value || 0) || 0)) : 0;
  const weeks = Math.max(1, Math.round(Number($('#ap_wks')?.value || 20) || 20));

  if (!name || name.length < 2) return setE(tr('Enter applicant full name', 'పూర్తి పేరు నమోదు చేయండి'));
  if (!/^\d{10}$/.test(phone)) return setE(tr('Enter a valid 10-digit mobile number', 'సరైన 10 అంకెల మొబైల్ నంబర్ నమోదు చేయండి'));
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return setE(tr('Enter a valid email address for notifications', 'సరైన ఈమెయిల్ చిరునామా నమోదు చేయండి'));
  if (!vid) return setE(tr('Please select your village from the dropdown', 'దయచేసి గ్రామం ఎంచుకోండి'));
  if (!occupation) return setE(tr('Enter your occupation or business', 'వృత్తి లేదా వ్యాపారం నమోదు చేయండి'));
  if (aadhaarRaw && aadhaarRaw.length > 0 && aadhaarRaw.length < 4) return setE(tr('If providing Aadhaar ref, enter last 4 digits', 'ఆధార్ రిఫరెన్స్ ఇస్తే చివరి 4 అంకెలు ఇవ్వండి'));
  const dobChk = parseValidDobClient(dob);
  if (!dobChk.ok) return setE(dobChk.error);
  if (!address || address.length < 4) return setE(tr('Enter complete residential address', 'పూర్తి నివాస చిరునామా నమోదు చేయండి'));
  if (isLoanRequest && amt <= 0) return setE(tr('Enter requested loan amount above ₹0', 'రుణ మొత్తం ₹0 కంటే ఎక్కువ నమోదు చేయండి'));
  const cfRead = readCustomFieldInputs();
  if (!cfRead.ok) return setE(cfRead.error);
  if (!$('#ap_consent')?.checked) return setE(tr('Please accept consent to submit and receive email updates', 'ఈమెయిల్ అప్‌డేట్ల కోసం సమ్మతి ఇవ్వండి'));

  const btn = $('#ap_btn');
  if (btn) btn.disabled = true;
  setE('');

  const payload = {
    action: 'submit_application',
    application: {
      existingMid: existingMid || '',
      name, te, phone, email, vid, address, occupation, income,
      dob: dobChk.dob,
      aadhaar: aadhaarRaw.slice(-4),
      customData: cfRead.data || {},
      sendUpdateEmail: Boolean($('#ap_send_mail')?.checked),
      amt, weeks, isLoanRequest
    }
  };
  const authPart = getApiAuthPayload();
  if (authPart._auth) payload._auth = authPart._auth;
  if (authPart.adminHash) payload.adminHash = authPart.adminHash;

  if (typeof fetch === 'function') {
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const tId = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch (e) {} }, 12000) : null;
    try {
      const fetchOpts = {
        method: 'POST',
        credentials: 'same-origin',
        headers: getStaffHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload)
      };
      if (ctrl) fetchOpts.signal = ctrl.signal;
      const res = await safeFetch('/api/db', fetchOpts);
      if (tId) clearTimeout(tId);
      const out = await safeJson(res);
      if (!res || !res.ok || !out || !out.ok) {
        if (btn) btn.disabled = false;
        return setE((out && out.error) || tr('Failed to submit application', 'దరఖాస్తు సమర్పణలో లోపం'));
      }
      if (out.custToken) setCustomerToken(out.custToken);
      const targetId = existingMid || (out.member && out.member.id) || '';
      const m = targetId ? mem(targetId) : null;
      if (m) {
        if (out.member) {
          Object.assign(m, out.member);
        } else {
          m.name = name;
          m.te = te;
          m.vid = vid;
          m.email = email;
          m.address = address;
          m.occupation = occupation;
          m.income = income;
          m.aadhaarLast4 = aadhaarRaw.slice(-4);
          m.dob = dobChk.dob;
          m.appSubmitted = true;
        }
        const kEntry = S.kyc && S.kyc[m.id];
        if (kEntry && !(kEntry.locked && !kEntry.redo)) {
          kEntry.addr = address;
          if (aadhaarRaw.length >= 4) kEntry.aadhaar = aadhaarRaw.slice(-4);
        }
      }
      if (out.application) {
        S.applications = dedupeApplicationsClient([...(S.applications || []), out.application]);
      }
      try { localStorage.setItem('g_db', JSON.stringify(S)); } catch (e) {}
      closeM();
      toast(out.customerEmailSent
        ? tr(`Application #${out.applicationId} saved & confirmation email sent to ${email}`, `దరఖాస్తు #${out.applicationId} సేవ్ & ఈమెయిల్ పంపబడింది (${email})`)
        : tr(`Fields updated & saved for #${out.applicationId} ✓ (no email sent)`, `వివరాలు సేవ్ అయ్యాయి #${out.applicationId} ✓ (ఈమెయిల్ పంపబడలేదు)`));
      draw();
      loadServerDB(true);
    } catch (e) {
      if (btn) btn.disabled = false;
      setE(tr('Network error submitting application. Check connection and try again.', 'నెట్‌వర్క్ లోపం. మళ్లీ ప్రయత్నించండి.'));
    }
  }
}

async function notifyCustomerByEmail(mid, info) {
  if (typeof safeFetch !== 'function' || typeof isStaff !== 'function' || !isStaff()) return;
  const m = mem(mid);
  const email = (info && info.email) || (m && m.email) || '';
  if (!email) return;
  try {
    safeFetch('/api/mail-notify', {
      method: 'POST',
      credentials: 'same-origin',
      headers: getStaffHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(Object.assign({
        event: 'customer_notify',
        payload: Object.assign({ mid, email }, info || {})
      }, getApiAuthPayload()))
    }).catch(() => {});
  } catch (e) {}
}

async function askExistingApplicants() {
  if (typeof safeFetch !== 'function' || !isStaff()) return;
  try {
    const res = await safeFetch('/api/db', {
      method: 'POST',
      credentials: 'same-origin',
      headers: getStaffHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(Object.assign({ action: 'ask_existing_applicants' }, getApiAuthPayload()))
    });
    const out = await safeJson(res);
    if (res && res.ok && out && out.ok) {
      toast(tr(`Asked ${out.askedCount} existing applicant(s) to submit email & details ✓`, `${out.askedCount} మంది పాత సభ్యులకు నోటీసు పంపబడింది ✓`));
      loadServerDB(false);
    } else {
      toast((out && out.error) || tr('Request failed', 'విఫలమైంది'));
    }
  } catch (e) {
    toast(tr('Network error', 'నెట్‌వర్క్ లోపం'));
  }
}

function takeActionLock(key) {
  if (typeof window === 'undefined') return true;
  window.__actLock = window.__actLock || {};
  const now = Date.now();
  if (window.__actLock[key] && (now - window.__actLock[key] < 2500)) return false;
  window.__actLock[key] = now;
  return true;
}

function approveApplicationLocal(id) {
  if (!takeActionLock('app_' + id)) return;
  const app = (S.applications || []).find(a => a && a.id === id);
  if (!app || app.status !== 'pending') return;
  let m = S.members.find(x => x && x.phone === app.phone && !x.arch);
  if (!m) {
    m = {
      id: uid(), name: app.name, te: app.te || app.name, phone: app.phone,
      email: app.email, vid: app.vid, address: app.address || '', occupation: app.occupation || '',
      income: app.income || 0, aadhaarLast4: app.aadhaar || '', dob: app.dob || '',
      appSubmitted: true, pass: '', hasPass: false, arch: false
    };
    S.members.push(m);
  } else {
    m.email = app.email || m.email;
    m.address = app.address || m.address;
    m.occupation = app.occupation || m.occupation;
    m.income = app.income || m.income;
    if (app.dob) m.dob = app.dob;
    m.appSubmitted = true;
  }
  const now = Date.now();
  m.updatedAt = now;
  app.mid = m.id;
  app.status = 'approved';
  app.updatedAt = now;
  app.ts = Math.max(app.ts || 0, now);
  if (Number(app.amt || 0) > 0) {
    const a = Number(app.amt);
    const r = Number(app.repay || Math.round(a * 1.2));
    const i = Number(app.inst || Math.max(1, Math.round(r / (app.weeks || 20))));
    S.txns.push({ id: uid(), mid: m.id, type: 'loan', amt: a, repay: r, inst: i, d: ist(), ts: now, updatedAt: now, by: 'Admin', sent: false });
  }
  note(m.id, `Welcome! Your application #${app.id} is approved.`, `స్వాగతం! మీ దరఖాస్తు #${app.id} ఆమోదించబడింది.`);
  save({ immediate: true });
  notifyCustomerByEmail(m.id, {
    email: app.email,
    badge: 'APPLICATION APPROVED ✓',
    title: `Congratulations ${app.name}! Application #${app.id} Approved`,
    subject: `[Gangaya Finance] Application #${app.id} Approved!`,
    pairs: [['Application ID', app.id], ['Member Name', app.name], ['Login Mobile', app.phone], ['Status', app.amt ? `Approved (${inr(app.amt)})` : 'Account Activated ✓']]
  });
  toast(tr(`Approved application for ${app.name} ✓`, `${app.name} దరఖాస్తు ఆమోదించబడింది ✓`));
  draw();
}

function rejectApplicationLocal(id) {
  if (!takeActionLock('app_' + id)) return;
  const app = (S.applications || []).find(a => a && a.id === id);
  if (!app || app.status !== 'pending') return;
  const now = Date.now();
  app.status = 'rejected';
  app.updatedAt = now;
  app.ts = Math.max(app.ts || 0, now);
  save({ immediate: true });
  if (app.email) {
    notifyCustomerByEmail(app.mid || '', {
      email: app.email,
      badge: 'APPLICATION UPDATE',
      title: `Gangaya Finance Application #${app.id} Update`,
      subject: `[Gangaya Finance] Application #${app.id} Status`,
      pairs: [['Application ID', app.id], ['Applicant', app.name], ['Status', 'Declined']]
    });
  }
  toast(tr('Application declined & applicant notified', 'దరఖాస్తు తిరస్కరించబడింది'));
  draw();
}

/* ---------- Borrower Login (Full Netflix Streaming Studio Experience) ---------- */
function login(){
  const cookieBannerHtml = !localStorage.getItem('g_cookie_consent') ? `
    <div class="cookie-banner" id="cbanner">
      <div>
        <b>${tr('Cookie & Privacy Notice','కుకీ & గోప్యతా గమనిక')}:</b> ${tr('We use strictly essential session security cookies and local ledger caching. Zero ad tracking.','లాగిన్ సెషన్ భద్రత కోసం మాత్రమే కుకీలను ఉపయోగిస్తాము. ప్రకటన ట్రాకింగ్ లేదు.')}
      </div>
      <div>
        <button class="gold" onclick="acceptCookieConsent()">${tr('Accept & Continue','అంగీకరించు & కొనసాగించు')}</button>
      </div>
    </div>
  ` : '';

  const cm = calcLoanMetrics(window.calcAmt, window.calcWeeks);
  const allPlans = [
    { cat:'starter', tag: tr('FAST START','త్వరిత'), title: tr('Quick Family Support','కుటుంబ అవసరాల రుణం'), amt: 5000, wks: 10, desc: tr('Short 10-week bridge support with fast approval on weekly collection visits.','అత్యవసర కుటుంబ అవసరాల కోసం 10 వారాల సులభ వాయిదా రుణం.') },
    { cat:'shop', tag: tr('MOST POPULAR','అత్యంత ప్రజాదరణ'), title: tr('Village Trade & Shop Credit','చిరు వ్యాపార & కిరాణా రుణం'), amt: 10000, wks: 20, desc: tr('Zero hidden deductions. Full cash in hand on collection day with live passbook tracking.','ఎటువంటి దాచిన కటింగ్స్ లేకుండా పూర్తి నగదుతో 20 వారాల వ్యాపార రుణం.') },
    { cat:'farm', tag: tr('SEASONAL','వ్యవసాయ సీజన్'), title: tr('Agriculture & Farm Bridge','వ్యవసాయ & పంట సహాయ రుణం'), amt: 20000, wks: 20, desc: tr('Built for seeds, fertilizers, and seasonal cash-flow without bank queues or collateral hassle.','విత్తనాలు, ఎరువులు మరియు పంట అవసరాల కోసం బ్యాంకు క్యూలు లేని రుణం.') },
    { cat:'gold', tag: tr('PRIORITY TIER','ప్రీమియం సభ్యులు'), title: tr('Gold-Tier Business Expansion','గోల్డ్-టియర్ విస్తరణ రుణం'), amt: 50000, wks: 25, desc: tr('Higher credit limits unlocked automatically as your Khata Trust Score reaches Gold & Platinum.','మీ ఖాతా ట్రస్ట్ స్కోర్ పెరిగేకొద్దీ తక్కువ సమయంలో పెద్ద రుణ పరిమితి.') }
  ];
  const plans = window.homePlanCat === 'all' ? allPlans : allPlans.filter(p => p.cat === window.homePlanCat);

  const topFeatures = [
    { num: '1', title: tr('Trust Score & Loyalty Rate Tiers','ట్రస్ట్ స్కోర్ & తక్కువ వడ్డీ స్థాయిలు'), desc: tr('Watch your Trust Score (300–900) unlock ₹50,000+ credit limits and dynamic tier rates (Silver 19%, Gold 18%, Platinum 16%).','ప్రతి సకాల చెల్లింపుతో ₹50,000+ రుణ పరిమితి మరియు తక్కువ వడ్డీ స్థాయిలు (16%-19%) పొందండి.') },
    { num: '2', title: tr('FD & RD Savings (+1%-1.5% Over Bank)','FD & RD పొదుపు (+1%-1.5% వడ్డీ)'), desc: tr('Earn 7.0%-8.5% p.a. (+1% to +1.5% above bank rates), pay via UPI QR with Admin verification & get official QR Certificates.','బ్యాంకుల కంటే 1%-1.5% ఎక్కువ వడ్డీ (7.0%-8.5%), QR చెల్లింపు & అడ్మిన్ ధృవీకరణతో సర్టిఫికెట్లు.') },
    { num: '3', title: tr('4-Step Application & Restructure Tracker','4-దశల దరఖాస్తు & పొడిగింపు ట్రాకర్'), desc: tr('Track Submitted -> Under Review -> Approved -> Disbursed live, plus request hardship tenure extensions anytime.','మీ దరఖాస్తు స్థితి, మంజూరు తేదీ మరియు కష్టకాల వాయిదా పొడిగింపులను నేరుగా చూడండి.') },
    { num: '4', title: tr('On-Site QR Collect & Offline Sync','QR వసూలు & ఆఫ్‌లైన్ మోడ్'), desc: tr('Collectors accept instant QR payments on-site or queue receipts safely in offline rural areas for automatic sync.','గ్రామాల్లో తక్షణ QR వసూలు మరియు సిగ్నల్ లేనప్పుడు ఆఫ్‌లైన్ రసీదు క్యూ సౌకర్యం.') },
    { num: '5', title: tr('Partial Payment History Charts','చెల్లింపు చరిత్ర గ్రాఫ్‌లు'), desc: tr('Visualize partial and weekly repayment trends cleanly inside your Khata Passbook alongside instant CSV & PDF exports.','మీ పాస్‌బుక్‌లో చెల్లింపు ట్రెండ్ గ్రాఫ్‌లు, PDF & CSV స్టేట్‌మెంట్లను చూడండి.') },
    { num: '6', title: tr('Guarantor, KYC Versioning & Shield','హామీదారు & KYC వెర్షన్ చరిత్ర'), desc: tr('Link family co-signers, track versioned KYC audit history (v1, v2), and inspect transparent grace-day late-fee rules.','హామీదారు వివరాలు, KYC డాక్యుమెంట్ వెర్షన్ చరిత్ర & స్పష్టమైన గ్రేస్ రోజుల వివరాలు.') }
  ];

  const faqs = [
    [tr('How do I get a Gangaya Finance loan?','గంగయ్య ఫైనాన్స్‌లో రుణం ఎలా పొందాలి?'), tr('Registered community members can sign in with their 10-digit mobile number and track applications step-by-step (Submitted -> Under Review -> Approved -> Disbursed). New applicants can tap Apply Now anytime.','నమోదైన సభ్యులు తమ 10 అంకెల మొబైల్ నంబర్‌తో లాగిన్ అయి అభ్యర్థించవచ్చు మరియు దరఖాస్తు స్థితిని 4 దశల్లో చూడవచ్చు.')],
    [tr('How do Fixed Deposit (FD) & Recurring Deposit (RD) accounts work?','FD & RD పొదుపు ఖాతాలు ఎలా పనిచేస్తాయి?'), tr('Members earn 7.5%-8.5% p.a. on FD (6-24 months) and 7.0%-8.0% p.a. on weekly RD—strictly +1.0% to +1.5% above outside banks (6%-7% p.a.) while keeping borrower loan terms unchanged. Pay via official UPI QR, submit 12-digit UTR & screenshot for Admin verification, then download your official QR Certificate PDF. Matured closures carry 0% fee; premature closure before maturity carries a 2.0% charge.','సభ్యులకు బయట బ్యాంకుల కంటే 1% నుండి 1.5% ఎక్కువగా FD పై 7.5%-8.5% మరియు RD పై 7.0%-8.0% వడ్డీ లభిస్తుంది. UPI QR ద్వారా చెల్లించి అడ్మిన్ ధృవీకరణ తర్వాత సర్టిఫికెట్ పొందవచ్చు.')],
    [tr('Are there any loan pre-closure penalties, and what about Dynamic Tiers & Hardship Restructuring?','రుణ ముందస్తు క్లోజింగ్, డైనమిక్ స్థాయిలు & పొడిగింపు వివరాలు ఏమిటి?'), tr('Early loan repayment carries 0% pre-closure penalty. High Khata Trust Scores lower your loan fee across Silver (19%), Gold (18%), and Platinum (16%) tiers, and borrowers facing temporary hardship can request tenure extensions or payment holidays directly inside My Khata.','రుణం ముందుగా కడితే 0% పెనాల్టీ. మీ ట్రస్ట్ స్కోర్ ఆధారంగా తక్కువ వడ్డీ స్థాయిలు మరియు కష్టకాలంలో రీస్ట్రక్చర్ వెసులుబాటు లభిస్తుంది.')],
    [tr('Is Gangaya Finance a bank or RBI-regulated NBFC, and how are receipts/certificates verified?','గంగయ్య ఫైనాన్స్ బ్యాంకా? రసీదులు & సర్టిఫికెట్లు ఎలా ధృవీకరించబడతాయి?'), tr('No. Gangaya Finance is our independent private village credit & community savings initiative in Andhra Pradesh (not a commercial bank or RBI NBFC). Every loan receipt (#vr-) and FD/RD Certificate (#vc-) includes a tamper-proof QR verification code, backed by Guarantor records and KYC version history.','కాదు, ఇది ఆంధ్రప్రదేశ్ గ్రామీణ కుటుంబాల కోసం స్వంత ప్రైవేట్ సంస్థ. ప్రతి రసీదు మరియు FD/RD సర్టిఫికెట్ QR కోడ్‌తో ధృవీకరించబడుతుంది.')]
  ];

  const villageCount = Math.max(3, (S.villages || []).length || 3);
  const topNavLinks = `
    <a class="on" onclick="window.scrollTo({top:0,behavior:'smooth'})">${tr('Home','హోమ్')}</a>
    <a onclick="openApplicationForm()">${tr('Apply Now','కొత్త దరఖాస్తు')}</a>
    <a onclick="document.getElementById('plans-rail')?.scrollIntoView({behavior:'smooth',block:'center'})">${tr('Loans','రుణాలు')}</a>
    <a onclick="document.getElementById('savings-rail')?.scrollIntoView({behavior:'smooth',block:'center'})">${tr('FD & RD Savings','FD & RD పొదుపు')}</a>
    <a onclick="document.getElementById('loan-calc')?.scrollIntoView({behavior:'smooth',block:'center'})">${tr('Calculator','క్యాలిక్యులేటర్')}</a>
    <a onclick="document.getElementById('faq-band')?.scrollIntoView({behavior:'smooth',block:'center'})">${tr('FAQ','సందేహాలు')}</a>
  `;

  return head(tr('Private Community Credit · Andhra Pradesh','స్వంత గ్రామీణ ఫైనాన్స్ · ఆంధ్రప్రదేశ్'), `<button class="ghost" onclick="openApplicationForm()">${tr('Apply Now','కొత్త దరఖాస్తు')}</button><button class="gold" onclick="document.getElementById('ph')?.focus()">${tr('Sign In','సైన్ ఇన్')}</button>`, topNavLinks) + `
  ${renderAnnouncementsBanner({ isPublic: true })}
  <!-- Full-Bleed Edge-to-Edge Cinema Billboard -->
  <section class="nf-stage">
    <div class="nf-stage-inner">
      <div>
        <div class="nf-series-badge"><i>G</i> ${tr('PRIVATE VILLAGE CREDIT · ANDHRA PRADESH','స్వంత గ్రామీణ ఫైనాన్స్ · ఆంధ్రప్రదేశ్')}</div>
        <h1 class="nf-hero-title">${tr('Fast Weekly Village Credit. Zero Bank Paperwork.','వేగవంతమైన వారపు గ్రామీణ రుణాలు.')}</h1>
        <div class="nf-meta-row">
          <span class="nf-match">99% ${tr('Transparent Match','పారదర్శక ఖాతా')}</span>
          <span class="nf-hd-tag">EST. 1992</span>
          <span class="nf-hd-tag">${villageCount}+ ${tr('VILLAGES','గ్రామాలు')}</span>
          <span class="nf-hd-tag">0% ${tr('LOAN PRE-CLOSE','రుణ ప్రీ-క్లోజ్')}</span>
          <span class="nf-hd-tag">${tr('FD/RD +1.5% OVER BANK','FD/RD +1.5% బ్యాంక్ కంటే')}</span>
          <span class="nf-hd-tag">QR ${tr('PASSBOOK & CERTIFICATES','పాస్‌బుక్ & సర్టిఫికెట్లు')}</span>
        </div>
        <p class="nf-hero-desc">
          ${tr('Direct doorstep weekly money lending & community Fixed/Recurring Deposit savings (7.0%-8.5% p.a. — +1.0% to +1.5% over outside banks) across Andhra Pradesh. Track 4-step applications, payment trend charts, Trust Tiers, and verified QR Certificates live in your Khata.','ఆంధ్రప్రదేశ్ గ్రామాల్లో వారపు రుణాలు మరియు బ్యాంకుల కంటే 1%-1.5% ఎక్కువ వడ్డీ (7.0%-8.5%) తో FD & RD పొదుపు పథకాలు, లైవ్ ట్రాకింగ్ & అధికారిక QR సర్టిఫికెట్లు.')}
        </p>
        <div class="row">
          <button class="nf-play" onclick="document.getElementById('ph')?.focus()"><svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4 2.5v11l9-5.5z"/></svg> ${tr('Access My Khata','నా ఖాతాలోకి వెళ్లండి')}</button>
          <button class="gold" onclick="openApplicationForm()">+ ${tr('Apply for New Loan','కొత్త రుణ దరఖాస్తు')}</button>
          <button onclick="document.getElementById('savings-rail')?.scrollIntoView({behavior:'smooth',block:'center'})">${tr('FD & RD (8.5%)','FD & RD పొదుపు')}</button>
          <button onclick="document.getElementById('loan-calc')?.scrollIntoView({behavior:'smooth',block:'center'})">${tr('Weekly Calculator','వారపు క్యాలిక్యులేటర్')}</button>
        </div>
      </div>

      <!-- Floating Sign-In Studio Dock -->
      <div class="nf-auth-dock">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px">
          <h2 style="margin:0">${tr('Sign In','ఖాతాలోకి ప్రవేశించండి')}</h2>
          <span class="chip nf-portal-chip">${tr('Member Portal','సభ్యుల పోర్టల్')}</span>
        </div>
        <p class="mute" style="font-size:13px;margin:0 0 10px">${tr('Use your 10-digit registered mobile number to check dues, pay UPI, or apply for credit.','బకాయి చూడటానికి లేదా చెల్లించడానికి మీ 10 అంకెల మొబైల్ నంబర్ నమోదు చేయండి.')}</p>
        ${(() => {
          const lc = readBootLoginCache();
          if (!lc || !lc.phone) return '';
          return `<div id="loginCacheBar" style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:7px 10px;border-radius:6px;background:rgba(34,197,94,0.09);border:1px solid rgba(34,197,94,0.35);margin-bottom:10px;font-size:12px">
            <span><b style="color:var(--ok)">● ${tr('Cached Account','సేవ్ చేసిన ఖాతా')}:</b> ${esc(lc.name || lc.phone)} (${esc(lc.phone)})</span>
            <button type="button" class="ghost" style="padding:3px 8px;font-size:11px" onclick="clearBootLoginCache()">${tr('Clear Cache','మార్చు')}</button>
          </div>`;
        })()}

        <label for="ph"><b>${tr('Registered Mobile Number','నమోదైన మొబైల్ సంఖ్య')}</b></label>
        <input id="ph" inputmode="numeric" maxlength="10" placeholder="e.g. 9494201305" data-live="1" value="${esc(window.curPhone||'')}" oninput="const v=this.value.trim();window.curPhone=v;debounceInput('ph_chk',()=>checkCustomerPhone(v),180)">

        <div id="cAuthFields">
          ${window.curPhone && window.curPhone.length === 10 ? getCustomerAuthFieldsHtml(window.curPhone) : ''}
        </div>

        ${renderLoginCaptchaBox('login')}

        <div class="err" id="e"></div>

        <label class="chk" style="margin-top:14px;color:#CCCCCC">
          <input type="checkbox" id="pc" checked>
          <span style="font-size:12px">${tr('I agree to the','నేను అంగీకరిస్తున్నాను')} <a class="lk" href="javascript:void(0)" onclick="openPrivacyModal()">${tr('Privacy Policy','గోప్యతా విధానం')}</a> & <a class="lk" href="javascript:void(0)" onclick="openTermsModal()">${tr('Terms of Service','నిబంధనలు')}</a></span>
        </label>

        <button id="c_login_btn" class="gold" style="width:100%;margin-top:8px;padding:12px;font-size:15px" onclick="cLogin()">${tr('Sign In to Account','ఖాతాలోకి ప్రవేశించండి')} ›</button>
        <button type="button" id="c_google_btn" class="ghost" style="width:100%;margin-top:8px;padding:10px;font-size:13.5px" onclick="cGoogleLogin()"><b>G</b> · ${tr('Continue with Google','Google తో లాగిన్')}</button>
        <div class="row" style="margin-top:8px;gap:8px">
          <button type="button" class="ghost grow" style="font-size:12.5px" onclick="openApplicationForm()">+ ${tr('New Application & Email','కొత్త దరఖాస్తు / ఈమెయిల్')}</button>
          <button type="button" class="ghost" style="font-size:12.5px" onclick="openForgotPassModal()">${tr('Reset Password','పాస్‌వర్డ్ రీసెట్')}</button>
        </div>
      </div>
    </div>
  </section>

  <!-- Shelf 1: Popular Credit Programs Carousel -->
  <section id="plans-rail" class="nf-band">
    <div class="nf-band-head">
      <div>
        <h2 style="font-size:24px;margin:0">${tr('Popular Weekly Credit Programs','ప్రజాదరణ పొందిన వారపు రుణ ప్లాన్‌లు')}</h2>
        <div class="mute">${tr('Swipe or select a plan tile to load its installments into the simulator below.','ఏదైనా కార్డుపై క్లిక్ చేసి వారపు వాయిదా వివరాలు తెలుసుకోండి.')}</div>
      </div>
      <div class="pills" style="margin:0">
        ${[['all',tr('All Plans','అన్నీ')],['starter',tr('Fast Start','త్వరిత')],['shop',tr('Shop & Trade','వ్యాపారం')],['farm',tr('Farm Bridge','వ్యవసాయం')],['gold',tr('Gold Tier','గోల్డ్')]].map(([k,lbl])=>`<button class="pill ${window.homePlanCat===k?'on':''}" onclick="setHomePlanCat('${k}')">${lbl}</button>`).join('')}
      </div>
    </div>
    <div class="nf-carousel">
      ${plans.map(pl => {
        const calc = calcLoanMetrics(pl.amt, pl.wks);
        return `
          <div class="nf-show-card" onclick="selectCalcPlan(${pl.amt},${pl.wks})">
            <div>
              <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:10px">
                <span class="chip" style="border-color:var(--brass);color:var(--brass);font-size:10px">${esc(pl.tag)}</span>
                <span class="mute" style="font-size:12px">${pl.wks} ${tr('Wks','వారాలు')}</span>
              </div>
              <div class="amt" style="font-size:30px;color:var(--ink)">${inr(pl.amt)}</div>
              <div style="font-weight:700;font-size:15.5px;margin:4px 0 8px;color:var(--ink)">${esc(pl.title)}</div>
              <p class="mute" style="margin:0 0 14px;font-size:12.5px;line-height:1.5">${esc(pl.desc)}</p>
            </div>
            <div style="padding-top:10px;border-top:1px solid var(--line);display:flex;justify-content:space-between;align-items:center;font-size:13px">
              <span class="mute">${tr('Installment','వారానికి')}</span>
              <b style="color:var(--ok)">${inr(calc.weekly)} / ${tr('wk','వారం')}</b>
            </div>
          </div>
        `;
      }).join('')}
    </div>
  </section>

  <!-- Shelf 2: Community FD & RD Savings Plans (+1% to +1.5% Over Outside Banks) -->
  <section id="savings-rail" class="nf-band">
    <div class="nf-band-head">
      <div>
        <h2 style="font-size:24px;margin:0">${tr('Fixed Deposit (FD) & Recurring Deposit (RD) · +1% to +1.5% Over Banks','ఫిక్స్‌డ్ (FD) & రికరింగ్ డిపాజిట్ (RD) పొదుపు పథకాలు')}</h2>
        <div class="mute">${tr('Earn 7.0%-8.5% p.a. (+1.0% to +1.5% above outside banks 6%-7%) while keeping borrower loan interest unchanged. Pay via official UPI QR, verified by Admin, with QR Certificate PDF & 2.0% early-closure term (0% at maturity).','బయట బ్యాంకుల కంటే 1%-1.5% అధిక వడ్డీ, QR చెల్లింపు & అడ్మిన్ ధృవీకరణ తర్వాత సర్టిఫికెట్ PDF మరియు మెచ్యూరిటీకి 0% ఛార్జీ.')}</div>
      </div>
      <span class="chip ok">${tr('Official Certificates Included ✓','అధికారిక సర్టిఫికెట్ జారీ ✓')}</span>
    </div>
    <div class="nf-carousel">
      ${FD_PLANS_CLIENT.concat(RD_PLANS_CLIENT).map(pl => {
        const extra = (pl.annualRatePct - pl.bankRatePct).toFixed(2).replace(/\.00$/, '').replace(/0$/, '');
        const minTxt = pl.kind === 'rd' ? `${inr(pl.minWeekly)}/${tr('wk','వా')}` : `${inr(pl.minAmount)} ${tr('min','కనీసం')}`;
        return `
          <div class="nf-show-card" style="border-top:3px solid var(--ok)" onclick="document.getElementById('ph')?.focus();toast(tr('Sign in to open ${esc(pl.id)} & submit UPI proof directly','${esc(pl.id)} ప్రారంభించడానికి సైన్ ఇన్ చేయండి'))">
            <div>
              <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:8px">
                <span class="chip ok" style="font-size:10px">${esc(pl.id)} · ${pl.kind === 'rd' ? tr('WEEKLY RD','వారపు RD') : tr('FIXED DEPOSIT','ఫిక్స్‌డ్ డిపాజిట్')}</span>
                <span class="mute" style="font-size:11.5px">${pl.tenureDays} ${tr('days','రోజులు')}</span>
              </div>
              <div class="amt" style="font-size:30px;color:var(--ok)">${pl.annualRatePct}% <small style="font-size:14px;color:var(--mute)">p.a.</small></div>
              <div style="font-weight:700;font-size:15px;margin:4px 0 6px;color:var(--ink)">${esc(tr(pl.label, pl.te))}</div>
              <p class="mute" style="margin:0 0 12px;font-size:12px;line-height:1.5">${tr('Outside Banks','బయట బ్యాంకులు')}: ${pl.bankRatePct}% p.a. (<b style="color:var(--ok)">+${extra}% ${tr('higher','అధికం')}</b>). ${tr('Direct UPI proof upload & QR Certificate PDF.','నేరుగా UPI రుజువు & QR సర్టిఫికెట్.')}</p>
            </div>
            <div style="padding-top:10px;border-top:1px solid var(--line);display:flex;justify-content:space-between;align-items:center;font-size:12px">
              <span class="mute">${esc(minTxt)}</span>
              <b style="color:var(--brass)">${tr('2% Early Close Fee','ముందస్తు 2% ఛార్జీ')}</b>
            </div>
          </div>
        `;
      }).join('')}
    </div>
  </section>

  <!-- Shelf 3: Netflix Top-10 Ranked Platform Capabilities -->
  <section id="top-features" class="nf-band">
    <div class="nf-band-head">
      <div>
        <h2 style="font-size:24px;margin:0">${tr('Top Highlights in Gangaya Digital Khata','మీ డిజిటల్ ఖాతాలో ప్రత్యేకతలు')}</h2>
        <div class="mute">${tr('Modern micro-credit visibility built for clarity between family borrowers and collectors.','గ్రామీణ రుణాలను వేగంగా, పారదర్శకంగా ఉంచే పూర్తి ఫీచర్లు.')}</div>
      </div>
    </div>
    <div class="nf-carousel">
      ${topFeatures.map((f, idx) => `
        <div class="nf-top10-item" style="cursor:pointer" onclick="openFeatureSpotlight(${idx})">
          <div class="nf-top10-num">${f.num}</div>
          <div class="nf-top10-card">
            <div style="font-size:10.5px;font-weight:800;color:var(--brass);letter-spacing:0.8px;text-transform:uppercase">${tr('TOP FEATURE','ప్రత్యేక ఫీచర్')} · ${tr('TAP FOR INFO','వివరాలు')}</div>
            <div style="font-weight:800;font-size:16px;margin:6px 0;color:var(--ink)">${esc(f.title)}</div>
            <p class="mute" style="margin:0;font-size:12.5px;line-height:1.5">${esc(f.desc)}</p>
          </div>
        </div>
      `).join('')}
    </div>
  </section>

  <!-- Studio Row 3: Interactive Weekly Repayment Simulator -->
  <section id="loan-calc" class="nf-band">
    <div class="card" style="border-top:4px solid var(--brass);padding:26px">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:10px;margin-bottom:18px">
        <div>
          <h2 style="font-size:24px;margin:0">${tr('Interactive Weekly Repayment Calculator','వారపు రుణ & వాయిదా క్యాలిక్యులేటర్')}</h2>
          <p class="mute" style="margin:4px 0 0">${tr('Adjust principal and weekly tenure to preview your installment plan before requesting.','మీరు రుణం అభ్యర్థించే ముందే అసలు మరియు వారపు వాయిదాను ఖచ్చితంగా లెక్కించుకోండి.')}</p>
        </div>
        <span class="chip ok">${tr('0% Pre-Closure Fee','0% ముందస్తు క్లోజింగ్ ఫీజు')}</span>
      </div>

      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,270px),1fr));gap:24px;align-items:center">
        <div>
          <div style="display:flex;justify-content:space-between;align-items:baseline">
            <label style="margin:0">${tr('Loan Principal','రుణ అసలు మొత్తం')}</label>
            <b id="calcDispAmt" class="amt" style="font-size:26px;color:var(--brass)">${inr(cm.amt)}</b>
          </div>
          <input type="range" min="3000" max="50000" step="1000" value="${cm.amt}" style="margin:14px 0" oninput="updateCalcValues(this.value, undefined)">
          <div class="row" style="margin-bottom:16px">
            ${[5000,10000,15000,20000,30000,50000].map(a => `<button class="pill ${cm.amt===a?'on':''}" onclick="selectCalcPlan(${a},window.calcWeeks||20)">${inr(a)}</button>`).join('')}
          </div>

          <div style="display:flex;justify-content:space-between;align-items:baseline">
            <label style="margin:0">${tr('Repayment Tenure','చెల్లింపు వ్యవధి')}</label>
            <b id="calcDispWeeks" style="font-size:15px">${cm.weeks} ${tr('Weeks','వారాలు')}</b>
          </div>
          <div class="row" style="margin-top:8px">
            ${[10,15,20,25,30].map(w => `<button class="pill ${cm.weeks===w?'on':''}" onclick="selectCalcPlan(window.calcAmt||10000,${w})">${w} ${tr('Wks','వా')}</button>`).join('')}
          </div>
          <div style="margin-top:16px;padding:10px 12px;border-radius:6px;background:var(--well);border:1px solid var(--line);font-size:12px">
            <div style="font-weight:800;color:var(--brass);margin-bottom:4px">${tr('DYNAMIC LOYALTY TIER DISCOUNTS (LOGGED-IN BORROWERS)','ట్రస్ట్-ఆధారిత డైనమిక్ వడ్డీ స్థాయిలు')}</div>
            <div class="mute" style="line-height:1.5">${tr('Standard: 20% · Silver (>=620 Trust): 19% · Gold (>=700): 18% · Platinum (>=800): 16%. Rates remain strictly above FD/RD deposit returns (7.0%-8.5% p.a.).','స్టాండర్డ్: 20% · సిల్వర్: 19% · గోల్డ్: 18% · ప్లాటినం: 16%.')}</div>
          </div>
        </div>

        <div style="background:var(--well);border:1px solid var(--line-strong);border-left:4px solid var(--brass);border-radius:6px;padding:22px;display:grid;gap:14px">
          <div style="font-size:11px;font-weight:800;letter-spacing:1.1px;text-transform:uppercase;color:var(--brass)">${tr('LIVE PLAN TICKET','లైవ్ ప్లాన్ వివరాలు')}</div>
          <div style="display:flex;justify-content:space-between;align-items:center">
            <span class="mute">${tr('Est. Weekly Installment','అంచనా వారపు వాయిదా')}</span>
            <b id="calcDispWeekly" class="amt" style="font-size:30px;color:var(--ok)">${inr(cm.weekly)} / ${tr('wk','వారం')}</b>
          </div>
          <div style="display:flex;justify-content:space-between;font-size:14px;border-top:1px solid var(--line);padding-top:12px">
            <span class="mute">${tr('Total Repayable Amount','మొత్తం చెల్లించాల్సినది')}</span>
            <b id="calcDispRepay">${inr(cm.repay)}</b>
          </div>
          <div style="display:flex;justify-content:space-between;font-size:14px">
            <span class="mute">${tr('Agreed Service Margin','సేవా రుసుము / వడ్డీ')}</span>
            <b id="calcDispFee">${inr(cm.fee)}</b>
          </div>
          <div>
            <div style="display:flex;justify-content:space-between;font-size:11px;color:var(--mute);margin-bottom:4px">
              <span id="calcRatioPrin">${tr('Principal Ratio','అసలు వాటా')} ${Math.round(cm.amt/cm.repay*100)}%</span>
              <span id="calcRatioMargin">${tr('Margin Ratio','వడ్డీ వాటా')} ${100-Math.round(cm.amt/cm.repay*100)}%</span>
            </div>
            <div class="bar" style="height:8px;background:var(--brass);margin:0"><i id="calcRatioBar" style="width:${Math.round(cm.amt/cm.repay*100)}%;background:var(--ok)"></i></div>
          </div>
          <button class="gold" style="margin-top:4px;width:100%;padding:12px" onclick="applyFromHomeCalc()">${tr('Sign In & Request This Plan','ఈ ప్లాన్‌తో రుణం అభ్యర్థించండి')} ›</button>
        </div>
      </div>
    </div>
  </section>

  <!-- Centered Netflix FAQ Stack & Footer -->
  <section id="faq-band" class="nf-band" style="max-width:860px;padding-bottom:32px">
    <h2 style="font-size:28px;margin:0 0 16px;text-align:center">${tr('Frequently Asked Questions','తరచుగా అడిగే ప్రశ్నలు')}</h2>
    ${faqs.map((item, idx) => `
      <div class="nf-faq-item">
        <button class="nf-faq-q" onclick="toggleFaq(${idx})">
          <span>${esc(item[0])}</span>
          <span style="font-size:22px;color:var(--brass);line-height:1">${window.openFaqIdx===idx?'×':'+'}</span>
        </button>
        ${window.openFaqIdx===idx?`<div class="nf-faq-a">${esc(item[1])}</div>`:''}
      </div>
    `).join('')}

    <div style="border-top:1px solid var(--line);padding-top:22px;margin-top:28px;text-align:center">
      <div class="footer-links">
        <a href="javascript:void(0)" onclick="openAboutModal()">${tr('About Gangaya Finance','గంగయ్య ఫైనాన్స్ గురించి')}</a>
        <a href="javascript:void(0)" onclick="openTermsModal()">${tr('Terms of Service','సేవా నిబంధనలు')}</a>
        <a href="javascript:void(0)" onclick="openPrivacyModal()">${tr('Privacy Policy','గోప్యతా విధానం')}</a>
        <a href="javascript:void(0)" onclick="openCookieModal()">${tr('Cookie Policy','కుకీ విధానం')}</a>
        <a href="javascript:void(0)" onclick="openFairModal()">${tr('Lending Code & Terms','లెండింగ్ నియమావళి & నిబంధనలు')}</a>
      </div>
      <p class="mute" style="font-size:12px;margin:8px 0">${tr('Gangaya Finance · Independent Private Village Money Lending · Andhra Pradesh (Not an RBI Bank / NBFC)','గంగయ్య ఫైనాన్స్ · స్వంత ప్రైవేట్ గ్రామీణ మనీ లెండింగ్ · ఆంధ్రప్రదేశ్')}</p>
      <p class="ver" style="margin:4px 0">${VER} · <a class="lk" href="javascript:void(0)" onclick="hardRefreshApp()">${tr('Hard Refresh','రీఫ్రెష్')}</a></p>
    </div>
  </section>
  ${cookieBannerHtml}
  `;
}

function acceptCookieConsent(){
  localStorage.setItem('g_cookie_consent','1');
  const b=document.getElementById('cbanner');
  if(b) b.remove();
}

function openAboutModal(){
  openM(`
    <div style="border-bottom:2px solid var(--brass);padding-bottom:10px;margin-bottom:14px">
      <h3 style="margin:0">${tr('About Gangaya Finance','గంగయ్య ఫైనాన్స్ గురించి')}</h3>
      <div class="mute">${tr('Private Village Money Lending & Community Credit · Andhra Pradesh','స్వంత గ్రామీణ ఫైనాన్స్ · ప్రైవేట్ లెండింగ్')}</div>
    </div>
    <div style="font-size:13px;line-height:1.7;color:var(--ink)">
      <div style="background:rgba(245,158,11,0.12);border-left:3px solid var(--brass);padding:10px 14px;border-radius:4px;margin-bottom:12px;font-weight:600">
        ${tr('Important Notice: Gangaya Finance is our own private, independent village money lending initiative. We are NOT a commercial bank, NBFC, or RBI-regulated banking institution. All credit is provided through private personal agreements with community members.','ముఖ్య గమనిక: గంగయ్య ఫైనాన్స్ అనేది మా స్వంత ప్రైవేట్ గ్రామీణ మనీ లెండింగ్ సంస్థ. ఇది బ్యాంక్ లేదా RBI పరిధిలోని బ్యాంకింగ్ సంస్థ కాదు. సభ్యులతో పరస్పర ప్రైవేట్ ఒప్పందాల ద్వారా మాత్రమే రుణాలు అందించబడతాయి.')}
      </div>
      <p>${tr('We provide transparent weekly installment money lending and personal financial support directly to local families, agricultural workers, and trusted community members in Andhra Pradesh.','మేము ఆంధ్రప్రదేశ్‌లోని గ్రామీణ కుటుంబాలు మరియు స్థానిక వ్యాపారులకు నేరుగా మా స్వంత వారపు రుణాలు మరియు సహాయాన్ని అందిస్తున్నాము.')}</p>
      <p>${tr('Every transaction is tracked in a transparent digital passbook with door-step collection, fixed weekly collection days, and instant digital receipts.','ప్రతి లావాదేవీ పారదర్శకంగా డిజిటల్ పాస్‌బుక్‌లో నమోదు చేయబడుతుంది మరియు తక్షణ రసీదు ఇవ్వబడుతుంది.')}</p>
      <div style="background:var(--paper);padding:10px 14px;border-radius:6px;border:1px solid var(--line);margin-top:10px">
        <b>${tr('Proprietor / Office Contact:','నిర్వాహకుల సంప్రదింపు:')}</b> ${getAdminPhone()} · UPI: ${getUpiId()}
      </div>
    </div>
    <div class="row" style="margin-top:16px"><button class="gold grow" onclick="closeM()">${tr('Close','మూసివేయి')}</button></div>
  `);
}
function openTermsModal(){
  openM(`
    <div style="border-bottom:2px solid var(--brass);padding-bottom:10px;margin-bottom:14px">
      <h3 style="margin:0">${tr('Terms of Service','సేవా నిబంధనలు & షరతులు')}</h3>
      <div class="mute">Gangaya Finance Microcredit Facility Agreement</div>
    </div>
    <div style="font-size:13px;line-height:1.6;max-height:60vh;overflow:auto;padding-right:4px">
      <ol style="padding-left:18px;margin:0">
        <li style="margin-bottom:8px"><b>${tr('Weekly Installment Commitment','వారపు వాయిదా నిబద్ధత')}:</b> ${tr('Borrowers agree to pay agreed installments promptly on their village collection day.','రుణగ్రహీతలు నిర్ణీత వసూలు రోజున వారపు వాయిదాను క్రమం తప్పకుండా చెల్లించాలి.')}</li>
        <li style="margin-bottom:8px"><b>${tr('Official Receipts Mandatory','అధికారిక రసీదులు')}:</b> ${tr('All payments must be acknowledged through an instant digital receipt containing a cryptographic QR verification link.','ప్రతి చెల్లింపునకు QR కోడ్ రసీదు తీసుకోవడం తప్పనిసరి.')}</li>
        <li style="margin-bottom:8px"><b>${tr('Pre-closure Rights','ముందస్తు క్లోజింగ్ వెసులుబాటు')}:</b> ${tr('Borrowers can pay off the full remaining due balance anytime without penalty.','ఎటువంటి పెనాల్టీ లేకుండా రుణాన్ని ఎప్పుడైనా పూర్తిగా క్లియర్ చేసుకోవచ్చు.')}</li>
        <li style="margin-bottom:8px"><b>${tr('Truthful Declaration','ఖచ్చితమైన సమాచారం')}:</b> ${tr('Borrower affirms address, mobile number, and identity details are accurate.','చిరునామా మరియు గుర్తింపు వివరాలు సరైనవని ధృవీకరిస్తున్నారు.')}</li>
      </ol>
    </div>
    <div class="row" style="margin-top:16px"><button class="gold grow" onclick="closeM()">${tr('Close','మూసివేయి')}</button></div>
  `);
}

function openCookieModal(){
  openM(`
    <div style="border-bottom:2px solid var(--brass);padding-bottom:10px;margin-bottom:14px">
      <h3 style="margin:0">${tr('Cookie & Storage Policy','కుకీ & నిల్వ విధానం')}</h3>
      <div class="mute">Gangaya Finance Essential Session Security</div>
    </div>
    <div style="font-size:13px;line-height:1.7;color:var(--ink)">
      <p>${tr('Gangaya Finance uses strictly essential cookies and browser local storage only to maintain your authenticated login session and deliver instant offline ledger viewing.','ఈ పోర్టల్ మీ లాగిన్ సెషన్ భద్రత మరియు ఆఫ్‌లైన్ లెడ్జర్ వీక్షణ కోసం అవసరమైన కుకీలను మాత్రమే ఉపయోగిస్తుంది.')}</p>
      <p>${tr('We do NOT use any third-party marketing, behavioral tracking, or advertising cookies. Your session data is protected with 256-bit SSL encryption.','మేము ఎటువంటి అడ్వర్టైజింగ్ లేదా ట్రాకింగ్ కుకీలను ఉపయోగించము. మీ సమాచారం 256-బిట్ SSL ఎన్‌క్రిప్షన్‌తో భద్రపరచబడింది.')}</p>
    </div>
    <div class="row" style="margin-top:16px"><button class="gold grow" onclick="closeM()">${tr('Understood','అర్థమైంది')}</button></div>
  `);
}

function openPrivacyModal(){
  privacyM();
}

function openFairModal(){
  openM(`
    <div style="border-bottom:2px solid var(--brass);padding-bottom:10px;margin-bottom:14px">
      <h3 style="margin:0">${tr('Private Lending Code & Guidelines','ప్రైవేట్ లెండింగ్ నియమావళి & మార్గదర్శకాలు')}</h3>
      <div class="mute">${tr('Our Own Community Lending Principles','మా స్వంత గ్రామీణ లెండింగ్ సూత్రాలు')}</div>
    </div>
    <div style="font-size:13px;line-height:1.6;color:var(--ink)">
      <div style="background:var(--paper);border:1px solid var(--line);border-radius:6px;padding:10px 12px;margin-bottom:12px;font-size:12px;color:var(--mute)">
        ${tr('Notice: This is a private community lending arrangement between Gangaya Finance and registered borrowers, and is not an RBI regulated banking product.','గమనిక: ఇది గంగయ్య ఫైనాన్స్ మరియు రుణగ్రహీతల మధ్య జరిగే స్వంత ప్రైవేట్ ఒప్పందం. ఇది ఎటువంటి బ్యాంక్ లేదా RBI పరిధిలోని ఉత్పత్తి కాదు.')}
      </div>
      <p><b>1. ${tr('Clear Upfront Terms','స్పష్టమైన నిబంధనలు')}:</b> ${tr('The loan principal, total repayable amount, and weekly installment amount are agreed upon directly and visible in your khata passbook.','రుణ అసలు, మొత్తం చెల్లించాల్సినది మరియు వారపు వాయిదా వివరాలు ముందుగానే స్పష్టంగా పాస్‌బుక్‌లో కనిపిస్తాయి.')}</p>
      <p><b>2. ${tr('Doorstep Weekly Respectful Recovery','మర్యాదపూర్వక డోర్‌స్టెప్ వసూలు')}:</b> ${tr('Our authorized field collectors visit on fixed weekly village collection days with polite and respectful conduct.','మా కలెక్టర్లు నిర్ణీత రోజున గ్రామానికి వచ్చి మర్యాదపూర్వకంగా సేవలందిస్తారు.')}</p>
      <p><b>3. ${tr('Early Repayment Freedom','ముందస్తు క్లోజింగ్ వెసులుబాటు')}:</b> ${tr('Borrowers are free to clear their outstanding balance at any time without extra foreclosure penalties.','ఎటువంటి అదనపు ఫీజులు లేకుండా రుణాన్ని ఎప్పుడైనా పూర్తిగా క్లియర్ చేసుకోవచ్చు.')}</p>
      <p><b>4. ${tr('Prompt Grievance Support','సమస్యల తక్షణ పరిష్కారం')}:</b> ${tr('Direct support via mobile phone and our in-app bug report and messaging tool.','ఫోన్ లేదా యాప్ మెసేజింగ్ ద్వారా సమస్యలను తక్షణమే పరిష్కరిస్తాము.')}</p>
    </div>
    <div class="row" style="margin-top:16px"><button class="gold grow" onclick="closeM()">${tr('Close','మూసివేయి')}</button></div>
  `);
}
function privacyM(){
  const P = [
    [tr('Who we are','మేము ఎవరు'), tr('Gangaya Finance is a private village micro-credit and ledger initiative in Andhra Pradesh (not a bank or RBI-regulated NBFC). Borrowers and local teams operate under transparent mutual agreements and applicable Andhra Pradesh rules.','గంగయ్య ఫైనాన్స్ ఆంధ్రప్రదేశ్‌లో మా స్వంత ప్రైవేట్ గ్రామీణ మనీ లెండింగ్ సంస్థ. ఇది బ్యాంక్ లేదా RBI సంస్థ కాదు.')],
    [tr('DPDP Act 2023 Data Minimization','DPDP 2023 డేటా నియమాలు'), tr('We collect only minimum required fields: name, village, 10-digit mobile, occupation, address, Date of Birth (age/security), loan/repayment ledger, UTR & payment screenshots, and optional masked last-4 reference. Full Aadhaar numbers are never stored.','పేరు, గ్రామం, ఫోన్ నంబర్, వృత్తి, పుట్టిన తేదీ, రుణ/చెల్లింపు వివరాలు మాత్రమే తీసుకుంటాము. పూర్తి ఆధార్ ఎప్పటికీ నిల్వ చేయబడదు.')],
    [tr('Usage, Retention & Consent Rights','వినియోగం & సమ్మతి హక్కులు'), tr('Exclusively used to manage your passbook, issue QR receipts, send notifications, and prevent fraud. Under India\'s DPDP Act 2023, you may request data correction or deletion after loan closure via Support. We never sell data or run ads.','పాస్‌బుక్ నిర్వహణ, రసీదులు జారీ చేయడం మరియు సమాచారం కోసం మాత్రమే ఉపయోగించబడుతుంది. రుణం క్లియర్ అయ్యాక డేటా తొలగింపు కోరవచ్చు.')]
  ];
  openM(`
    <div style="border-bottom:2px solid var(--brass);padding-bottom:10px;margin-bottom:14px">
      <h3 style="margin:0">${tr('Privacy Policy & DPDP Act 2023','గోప్యతా విధానం & DPDP 2023')}</h3>
      <div class="mute">Data Protection, Minimization & Consent Notice</div>
    </div>
    <div style="font-size:13px;line-height:1.6;max-height:60vh;overflow:auto">
      ${P.map(x=>`<div style="margin-bottom:12px"><b>${esc(x[0])}</b><div class="mute" style="margin-top:2px">${esc(x[1])}</div></div>`).join('')}
    </div>
    <div class="row" style="margin-top:16px"><button class="gold grow" onclick="closeM()">${tr('Close','మూసివేయి')}</button></div>
  `);
}
function getCustomerAuthFieldsHtml(p){
  const pBlk=getPhoneBlock(p);
  if(pBlk){
    return `
      <div style="margin:12px 0;padding:12px 14px;border-radius:6px;background:var(--bad-bg);border:1px solid var(--bad-border);color:var(--bad)">
        <b>${tr('Account Blocked by Administrator','అడ్మిన్ ద్వారా ఖాతా బ్లాక్ చేయబడింది')}</b>
        <div style="font-size:13px;margin-top:4px">${tr('Reason','కారణం')}: ${esc(pBlk.reason||tr('Access restricted','యాక్సెస్ నిరోధించబడింది'))}</div>
      </div>
    `;
  }
  const m=S.members.find(x=>x.phone===p&&!x.arch);
  const st=(typeof window!=='undefined'&&window.__phoneAuthStatus&&window.__phoneAuthStatus[p])||null;
  if(!m && !st){
    if(typeof fetch==='function'&&typeof window!=='undefined'){
      setTimeout(()=>fetchCustomerPhoneStatus(p),0);
      return `<p class="mute" style="margin-top:8px">${tr('Checking account status...','ఖాతా వివరాలు తనిఖీ చేస్తోంది...')}</p>`;
    }
    return `<p class="mute" style="color:var(--bad);margin-top:8px">${tr('Mobile number not found in loan registry. Please contact your field collector or submit a New Application.','మొబైల్ నంబర్ నమోదు కాలేదు. కలెక్టర్‌ను సంప్రదించండి లేదా కొత్త దరఖాస్తు సమర్పించండి.')}</p>`;
  }
  if(!m && st && st.blocked){
    return `<div style="margin:12px 0;padding:12px 14px;border-radius:6px;background:var(--bad-bg);border:1px solid var(--bad-border);color:var(--bad)"><b>${tr('Account Blocked by Administrator','అడ్మిన్ ద్వారా ఖాతా బ్లాక్ చేయబడింది')}</b><div style="font-size:13px;margin-top:4px">${tr('Reason','కారణం')}: ${esc(st.reason||tr('Access restricted','యాక్సెస్ నిరోధించబడింది'))}</div></div>`;
  }
  if(!m && st && !st.exists){
    return `<p class="mute" style="color:var(--bad);margin-top:8px">${tr('Mobile number not found in loan registry. Please contact your field collector or submit a New Application.','మొబైల్ నంబర్ నమోదు కాలేదు. కలెక్టర్‌ను సంప్రదించండి లేదా కొత్త దరఖాస్తు సమర్పించండి.')}</p>`;
  }
  const acct = m || st;
  if(!(acct.pass || acct.hasPass)){
    return `
      <div style="background:var(--paper);padding:11px 12px;border-radius:6px;border:1px solid var(--line);margin:12px 0">
        <b style="color:var(--brass);font-size:14px;display:block;margin-bottom:4px">${tr('First-time Setup: Mandatory DOB & Strong Password','మొదటిసారి సెటప్: పుట్టిన తేదీ & బలమైన పాస్‌వర్డ్')}</b>
        <div class="mute" style="margin-bottom:8px;font-size:12px">${PASSWORD_RULES_HINT()}</div>
        ${!(acct.hasDob || acct.dob) ? `
          <label for="setup_dob"><b>${tr('Date of Birth (Mandatory) *','పుట్టిన తేదీ (తప్పనిరి) *')}</b></label>
          <input id="setup_dob" type="date" max="${ist()}" value="${esc(acct.dob||'')}" data-live="1">
        ` : `<div class="mute" style="font-size:12px;margin-bottom:6px">${tr('DOB Verified ✓ · Verify DOB to set password:','పుట్టిన తేదీ (DOB) నిర్ధారించండి:')}</div>
          <label for="setup_dob"><b>${tr('Date of Birth (Mandatory) *','పుట్టిన తేదీ (తప్పనిసరి) *')}</b></label>
          <input id="setup_dob" type="date" max="${ist()}" value="${esc(acct.dob||'')}" data-live="1">`}
        <label for="np">${tr('Create Strong Password *','బలమైన పాస్‌వర్డ్ సెట్ చేయండి *')}</label>
        <input id="np" type="password" maxlength="64" placeholder="${tr('e.g. Khata@2026!','ఉదా. Khata@2026!')}" data-live="1">
        <label for="cp">${tr('Confirm Strong Password *','పాస్‌వర్డ్ నిర్ధారించండి *')}</label>
        <input id="cp" type="password" maxlength="64" placeholder="${tr('Re-enter strong password','మళ్లీ నమోదు చేయండి')}" data-live="1">
      </div>
    `;
  }
  return `
    <div style="margin:12px 0">
      <div class="mute" style="margin-bottom:6px">${tr('Password Protected Account','పాస్‌వర్డ్ రక్షిత ఖాతా')}${acct.deviceLock ? ` · <span style="color:var(--ok);font-weight:700">${tr('Device Locked ✓','పరికర లాక్ ✓')}</span>` : ''}${acct.activated ? ` · <span style="color:var(--ok);font-weight:700">${tr('Activated ✓','యాక్టివేట్ ✓')}</span>` : ''}</div>
      <label for="pw">${tr('Password / PIN','పాస్‌వర్డ్ / పిన్')}</label>
      <input id="pw" type="password" maxlength="64" placeholder="${tr('Enter your Password / PIN','మీ పాస్‌వర్డ్ / పిన్ నమోదు చేయండి')}" data-live="1">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-top:6px">
        <span class="mute" style="font-size:11.5px">${tr('5 wrong attempts lock device.','5 తప్పు ప్రయత్నాలకు పరికరం లాక్ అవుతుంది.')}</span>
        <a class="lk" style="font-size:12px" href="javascript:void(0)" onclick="openForgotPassModal('${esc(p)}')">${tr('Forgot password? Email reset link →','పాస్‌వర్డ్ మర్చిపోయారా? రీసెట్ లింక్ →')}</a>
      </div>
    </div>
  `;
}

async function fetchCustomerPhoneStatus(p){
  if(typeof safeFetch!=='function'||!/^\d{10}$/.test(p))return null;
  if(typeof window!=='undefined'){
    window.__phoneAuthStatus=window.__phoneAuthStatus||{};
    if(window.__phoneStatusInFlight===p)return null;
    window.__phoneStatusInFlight=p;
  }
  try{
    const res=await safeFetch('/api/db',{
      method:'POST',
      credentials:'same-origin',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({action:'customer_phone_status',phone:p,dev})
    });
    const out=await safeJson(res);
    if(typeof window!=='undefined'){
      window.__phoneStatusInFlight='';
      if(res&&res.ok&&out&&out.ok){
        window.__phoneAuthStatus[p]=out;
        const el=$('#cAuthFields');
        if(el&&($('#ph')?.value||'').trim()===p)el.innerHTML=getCustomerAuthFieldsHtml(p);
        return out;
      }
    }
  }catch(e){
    if(typeof window!=='undefined')window.__phoneStatusInFlight='';
  }
  return null;
}

async function openForgotPassModal(prefillPhone) {
  const phVal = String(prefillPhone || $('#ph')?.value || window.curPhone || '').trim();
  openM(`
    <h3>${tr('Reset Password via Registered Email','ఈమెయిల్ ద్వారా పాస్‌వర్డ్ రీసెట్')}</h3>
    <p class="mute" style="font-size:13px">${tr('Enter your registered mobile number and Date of Birth. A secure reset link will be emailed to your registered address.','మీ నమోదైన మొబైల్ నంబర్ & పుట్టిన తేదీ ఇవ్వండి. మీ ఈమెయిల్‌కు రీసెట్ లింక్ పంపబడుతుంది.')}</p>
    <label for="fp_ph">${tr('Registered 10-Digit Mobile *','మొబైల్ నంబర్ *')}</label>
    <input id="fp_ph" maxlength="10" inputmode="numeric" value="${esc(phVal)}" placeholder="9494201305">
    <label for="fp_dob">${tr('Date of Birth (Mandatory) *','పుట్టిన తేదీ (DOB) *')}</label>
    <input id="fp_dob" type="date" max="${ist()}">
    <div class="err" id="fpe"></div>
    <div class="row" style="margin-top:14px">
      <button class="ghost" onclick="closeM()">${tr('Cancel','రద్దు')}</button>
      <button class="gold grow" id="fp_btn" onclick="submitForgotPass()">${tr('Email Reset Link →','రీసెట్ లింక్ పంపు →')}</button>
    </div>
  `);
}

async function submitForgotPass() {
  const ph = ($('#fp_ph')?.value || '').trim();
  const dob = ($('#fp_dob')?.value || '').trim();
  const err = $('#fpe');
  if (!/^\d{10}$/.test(ph)) { if (err) err.textContent = tr('Enter valid 10-digit mobile number', 'సరైన 10 అంకెల మొబైల్ నంబర్ ఇవ్వండి'); return; }
  const dchk = parseValidDobClient(dob);
  if (!dchk.ok) { if (err) err.textContent = dchk.error; return; }
  const btn = $('#fp_btn');
  if (btn) btn.disabled = true;
  try {
    const res = await safeFetch('/api/db', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'request_password_reset', phone: ph, dob: dchk.dob })
    });
    const out = await safeJson(res);
    if (!res || !res.ok || !out || !out.ok) {
      if (btn) btn.disabled = false;
      if (err) err.textContent = (out && out.error) || tr('Could not send reset link', 'రీసెట్ లింక్ పంపలేకపోయాము');
      return;
    }
    closeM();
    toast(tr('Password reset link sent to ', 'పాస్‌వర్డ్ రీసెట్ లింక్ పంపబడింది: ') + (out.maskedEmail || 'your email'));
  } catch (e) {
    if (btn) btn.disabled = false;
    if (err) err.textContent = tr('Network error sending reset email', 'నెట్‌వర్క్ లోపం');
  }
}

async function openResetTokenModal(tok) {
  if (!tok) return;
  try {
    const res = await safeFetch('/api/db', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'verify_reset_token', token: tok })
    });
    const out = await safeJson(res);
    if (!res || !res.ok || !out || !out.ok) {
      renderLinkExpiryView({
        mode: 'reset',
        reasonCode: (out && out.reasonCode) || (res && res.status === 410 ? 'EXPIRED' : 'ALREADY_USED'),
        error: (out && out.error) || tr('Password reset link is invalid, expired, or already used.', 'పాస్‌వర్డ్ రీసెట్ లింక్ గడువు ముగిసింది లేదా ఇప్పటికే వాడబడింది.'),
        situation: { kind: 'reset', needsDobCheck: true },
        resetTok: tok,
        inModal: true
      });
      return;
    }
    openM(`
      <h3>${tr('Create New Strong Password','కొత్త బలమైన పాస్‌వర్డ్ సెట్ చేయండి')}</h3>
      <p class="mute">${esc(out.name || 'Borrower')} · ${esc(out.phone || '')}</p>
      <div class="mute" style="font-size:12px;margin-bottom:8px;padding:8px;background:var(--well);border-radius:6px;border:1px solid var(--line)">${PASSWORD_RULES_HINT()}</div>
      <label for="rt_dob">${tr('Confirm Date of Birth (Mandatory) *','పుట్టిన తేదీ (DOB) *')}</label>
      <input id="rt_dob" type="date" max="${ist()}">
      <label for="rt_pw">${tr('New Strong Password *','కొత్త పాస్‌వర్డ్ *')}</label>
      <input id="rt_pw" type="password" maxlength="64" placeholder="e.g. Khata@2026!">
      <label for="rt_cpw">${tr('Confirm New Password *','పాస్‌వర్డ్ నిర్ధారించండి *')}</label>
      <input id="rt_cpw" type="password" maxlength="64">
      <div class="err" id="rte"></div>
      <div class="row" style="margin-top:14px">
        <button class="ghost" onclick="closeM()">${tr('Cancel','రద్దు')}</button>
        <button class="gold grow" id="rt_btn" onclick="submitResetTokenPassword('${esc(tok)}','${esc(out.phone||'')}','${esc(out.name||'')}')">${tr('Save New Password & Activate ✓','కొత్త పాస్‌వర్డ్ సేవ్ చేయండి ✓')}</button>
      </div>
    `);
  } catch (e) {
    toast(tr('Unable to verify reset link', 'రీసెట్ లింక్ తనిఖీ చేయలేకపోయాము'));
  }
}

async function submitResetTokenPassword(tok, phone, name) {
  const dob = ($('#rt_dob')?.value || '').trim();
  const pw = ($('#rt_pw')?.value || '');
  const cpw = ($('#rt_cpw')?.value || '');
  const err = $('#rte');
  const dchk = parseValidDobClient(dob);
  if (!dchk.ok) { if (err) err.textContent = dchk.error; return; }
  const pwErr = validatePasswordClient(pw, dchk.dob, { name, phone });
  if (pwErr) { if (err) err.textContent = pwErr; return; }
  if (pw !== cpw) { if (err) err.textContent = tr('Passwords do not match', 'పాస్‌వర్డ్‌లు సరిపోలడం లేదు'); return; }
  const btn = $('#rt_btn');
  if (btn) btn.disabled = true;
  try {
    const res = await safeFetch('/api/db', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'complete_password_reset', token: tok, password: pw, dob: dchk.dob })
    });
    const out = await safeJson(res);
    if (!res || !res.ok || !out || !out.ok) {
      if (btn) btn.disabled = false;
      if (err) err.textContent = (out && out.error) || tr('Password reset failed', 'రీసెట్ విఫలమైంది');
      return;
    }
    try { history.replaceState(null, '', location.pathname); } catch (e) {}
    if (typeof window !== 'undefined' && out.phone) window.curPhone = out.phone;
    closeM();
    toast(tr('Password updated! You can now sign in with your new password ✓', 'పాస్‌వర్డ్ అప్‌డేట్ అయింది! ఇప్పుడు కొత్త పాస్‌వర్డ్‌తో లాగిన్ చేయండి ✓'));
    draw();
  } catch (e) {
    if (btn) btn.disabled = false;
    if (err) err.textContent = tr('Network error', 'నెట్‌వర్క్ లోపం');
  }
}

let custFails = 0;
let custAttemptLog = [];
try {
  const cfState = JSON.parse(localStorage.getItem('g_cust_fails') || 'null');
  if (cfState && Array.isArray(cfState.log)) { custFails = Number(cfState.fails) || 0; custAttemptLog = cfState.log; }
} catch (e) {}

function checkCustomerPhone(p){
  const el=$('#cAuthFields');
  if(!el)return;
  if(p.length===10){
    el.innerHTML=getCustomerAuthFieldsHtml(p);
  }else{
    el.innerHTML='';
  }
}

async function cLogin(){
  return withBtnBusy('#c_login_btn', tr('Signing in...', 'లాగిన్ అవుతోంది...'), async () => {
  if($('#e'))$('#e').textContent='';
  const p=($('#ph')?.value||'').trim();
  if(!/^\d{10}$/.test(p))return $('#e').textContent=tr('Enter a valid 10-digit number','సరైన 10 అంకెల నంబర్ నమోదు చేయండి');
  if(!$('#pc')?.checked)return $('#e').textContent=tr('Please agree to the Privacy Policy to continue','కొనసాగడానికి గోప్యతా విధానానికి అంగీకరించండి');

  if((S.blocked&&S.blocked[dev]) || (S.locks&&S.locks[dev]))return draw();

  const pBlk=getPhoneBlock(p);
  if(pBlk){
    if(typeof window!=='undefined')window.lastBlockedInfo={phone:p,blk:pBlk};
    const el=$('#cAuthFields');
    if(el)el.innerHTML=getCustomerAuthFieldsHtml(p);
    return draw();
  }

  let m=S.members.find(x=>x.phone===p&&!x.arch);
  let pStat=(typeof window!=='undefined'&&window.__phoneAuthStatus&&window.__phoneAuthStatus[p])||null;
  if(!m && !pStat && typeof fetch==='function'){
    pStat = await fetchCustomerPhoneStatus(p);
  }
  if(!m && (!pStat || !pStat.exists)){
    return $('#e').textContent=tr('Number not registered. Contact your collector.','నంబర్ నమోదు కాలేదు. మీ కలెక్టర్‌ను సంప్రదించండి.');
  }
  if(!m && pStat && pStat.blocked){
    if(typeof window!=='undefined')window.lastBlockedInfo={phone:p,blk:{reason:pStat.reason}};
    return draw();
  }
  if(!m && pStat && pStat.exists){
    m = { id: pStat.mid || '', name: 'Borrower', te: '', phone: p, vid: pStat.villageId || '', hasPass: Boolean(pStat.hasPass), hasDob: Boolean(pStat.hasDob), deviceLock: Boolean(pStat.deviceLock), activated: Boolean(pStat.activated) };
  }

  const v=vil(m.vid);

  // First time setup (Mandatory DOB + Strong Password + Activation link)
  if(!(m.pass || m.hasPass)){
    const setupDob=($('#setup_dob')?.value || m.dob || '').trim();
    const dobCheck=parseValidDobClient(setupDob);
    if(!dobCheck.ok)return $('#e').textContent=dobCheck.error;
    const np=($('#np')?.value || '').trim();
    const cp=($('#cp')?.value || '').trim();
    const pwErr=validatePasswordClient(np, dobCheck.dob, { name: m.name, te: m.te, phone: p });
    if(pwErr)return $('#e').textContent=pwErr;
    if(np!==cp)return $('#e').textContent=tr('Passwords do not match','పాస్‌వర్డ్‌లు సరిపోలడం లేదు');
    if (typeof safeFetch === 'function' && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
      try {
        const sRes = await safeFetch('/api/db', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'customer_setup_security', phone: p, dob: dobCheck.dob, password: np, dev })
        });
        const sOut = await safeJson(sRes);
        if (!sRes || !sRes.ok || !sOut || !sOut.ok) {
          return $('#e').textContent = (sOut && sOut.error) || tr('Password setup failed', 'పాస్‌వర్డ్ సెటప్ విఫలమైంది');
        }
        _custSessionVerified = true;
        if (sOut.custToken) setCustomerToken(sOut.custToken);
        if (sOut.member) { Object.assign(m, sOut.member); if (!S.members.some(x => x.id === m.id)) S.members.push(m); }
        m.secVer = sOut.secVer || 1;
        m.dob = dobCheck.dob;
        m.hasDob = true;
        if (sOut.activationSent) {
          setTimeout(() => toast(tr('Account activation link sent to your email!', 'ఖాతా యాక్టివేషన్ లింక్ మీ ఈమెయిల్‌కు పంపబడింది!')), 300);
        }
      } catch (e) {
        return $('#e').textContent = tr('Network error saving security settings', 'నెట్‌వర్క్ లోపం');
      }
    } else {
      m.pass = await hashStr(np);
      m.dob = dobCheck.dob;
      m.hasDob = true;
    }
    m.hasPass=true;
    if(!m.consent)m.consent={ts:Date.now(),by:'self'};
    saveBorrowerSession(m, v, p);
    writeBootLoginCache({ phone: p, name: m.name, village: v ? v.name : '' });
    if (typeof loadServerDB === 'function') await loadServerDB(true);
    toast(tr('Strong password & DOB verified!','బలమైన పాస్‌వర్డ్ & DOB సెట్ చేయబడ్డాయి!'));
    draw();
    return;
  }

  // Trusted Device Lock Enforcement
  if (m.deviceLock && Array.isArray(m.trustedDevices) && m.trustedDevices.length > 0 && !m.trustedDevices.includes(dev)) {
    return $('#e').textContent = tr('Account locked to your trusted phone. Ask Admin / Collector to unlock new device.', 'ఈ ఖాతా మీ నమ్మకమైన ఫోన్‌కు లాక్ చేయబడింది. కొత్త పరికరానికి అడ్మిన్ / కలెక్టర్‌ను అడగండి.');
  }

  // Existing password check (server-side scrypt verified; no hash leaks)
  const pw=$('#pw')?.value.trim();
  if(!pw)return $('#e').textContent=tr('Please enter your Password / PIN','దయచేసి మీ పాస్‌వర్డ్ / పిన్ నమోదు చేయండి');
  const h=await hashStr(pw);
  let verified=false;
  const capAns = ($('#cap_ans_login')?.value || '').trim();
  const capTok = (_loginCaptcha && _loginCaptcha.token) || '';
  if (typeof safeFetch === 'function' && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
    if (!capTok || !capAns) {
      if (!capTok && typeof refreshLoginCaptcha === 'function') refreshLoginCaptcha();
      return $('#e').textContent = tr('Please solve the security CAPTCHA check below', 'దయచేసి క్రింది భద్రతా CAPTCHA లెక్కను పూరించండి');
    }
    try {
      const lRes = await safeFetch('/api/db', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'customer_login', phone: p, password: pw, passHash: h, dev, captchaToken: capTok, captchaAnswer: capAns })
      });
      const lData = await safeJson(lRes);
      if (lRes && lRes.ok && lData && lData.ok) {
        _loginCaptcha = null;
        if ((lData.isDemoAccount || lData.isReadOnlyDemo) && m) m.isDemoAccount = true;
        if (lData.requiresOtp && lData.challengeId) {
          if ($('#e')) $('#e').textContent = '';
          _pendingCustOtp = { challengeId: lData.challengeId, phone: p, m, v, maskedEmail: lData.maskedEmail || 'Email', emailSent: lData.emailSent, isDemoAccount: Boolean(lData.isDemoAccount || lData.isReadOnlyDemo) };
          const isDemoOtpChallenge = lData.mailCode === 'DEMO_OTP';
          openM(`<h3>${tr('Borrower Login OTP Verification','రుణగ్రహీత లాగిన్ OTP ధృవీకరణ')}</h3>
            <p id="cust_otp_status" class="mute" style="line-height:1.5">${isDemoOtpChallenge
              ? `<span class="chip ok" style="margin-right:6px">${tr('DEMO PORTAL OPEN','డెమో పోర్టల్')}</span> ${tr('Enter the fixed inspection OTP assigned to this Demo Client account. Actions work inside Demo Mode only and are never added to real records.','ఈ డెమో ఖాతా కోసం కేటాయించిన స్థిర OTP నమోదు చేయండి. చర్యలు కేవలం డెమోలో మాత్రమే పనిచేస్తాయి, అసలు రికార్డులలో చేర్చబడవు.')}`
              : (lData.emailSent === false
              ? `<span style="color:var(--bad);font-weight:700">${tr('Email OTP could not be delivered right now.', 'ప్రస్తుతం ఈమెయిల్ OTP పంపలేకపోయాము.')}</span> ${tr('Please wait a moment and tap Resend OTP below, or ask Admin to check email settings.', 'దయచేసి కాసేపు ఆగి క్రింది Resend OTP నొక్కండి, లేదా అడ్మిన్‌ను సంప్రదించండి.')}`
              : `${lData.alreadySent ? tr('Active 6-digit OTP was already emailed to','మీ క్రియాశీల 6-అంకెల OTP ఇప్పటికే ఈమెయిల్‌కు పంపబడింది') : tr('Enter the 6-digit login OTP sent to your registered email','మీ ఈమెయిల్‌కు పంపిన 6-అంకెల OTP నమోదు చేయండి')}: <b>${esc(lData.maskedEmail || 'Email')}</b> (${tr('check Inbox or Spam folder','ఇన్‌బాక్స్ లేదా స్పామ్ చూడండి')})`)}</p>
            <input id="cust_login_otp" type="text" inputmode="numeric" maxlength="6" placeholder="123456" autofocus onkeydown="if(event.key==='Enter')submitCustomerLoginOtp()">
            <div class="err" id="cust_otp_err"></div>
            <div class="row" style="margin-top:12px;flex-wrap:wrap">
              <button type="button" class="ghost" onclick="closeM()">${tr('Cancel','రద్దు')}</button>
              <button type="button" id="cust_otp_resend_btn" class="ghost" onclick="resendCustomerLoginOtp()">${tr('Resend OTP','మళ్లీ OTP పంపు')}</button>
              <button type="button" id="cust_otp_submit_btn" class="gold grow" onclick="submitCustomerLoginOtp()">${tr('Verify OTP & Sign In','OTP ధృవీకరించి లాగిన్ చేయండి')}</button>
            </div>`);
          if (lData.emailSent !== false) startOtpCooldown('#cust_otp_resend_btn', Number(lData.resendCooldownSec || 60), tr('Resend OTP','మళ్లీ OTP పంపు'));
          return;
        }
        verified = true;
        _custSessionVerified = true;
        if (lData.custToken) setCustomerToken(lData.custToken);
        if (lData.mid) m.id = lData.mid;
        if (lData.name) m.name = lData.name;
        if (lData.te) m.te = lData.te;
        if (lData.secVer) m.secVer = lData.secVer;
      } else if (lData && lData.captchaError) {
        if (typeof refreshLoginCaptcha === 'function') refreshLoginCaptcha(true);
        return $('#e').textContent = lData.error || tr('Incorrect CAPTCHA answer. Please retry.', 'CAPTCHA సమాధానం తప్పు. మళ్లీ ప్రయత్నించండి.');
      } else if (lData && lData.blocked) {
        return $('#e').textContent = lData.error || tr('Account blocked', 'ఖాతా బ్లాక్ చేయబడింది');
      } else if (lData && lData.deviceLocked) {
        return $('#e').textContent = tr('Account locked to your trusted phone. Ask Admin / Collector to unlock new device.', 'ఈ ఖాతా మీ నమ్మకమైన ఫోన్‌కు లాక్ చేయబడింది.');
      } else if (lRes && lRes.status === 429 && lData && lData.error) {
        return $('#e').textContent = lData.error;
      } else {
        if (typeof refreshLoginCaptcha === 'function') refreshLoginCaptcha(true);
      }
    } catch (e) {}
  } else if (m.pass && (h === m.pass || pw === m.pass)) {
    verified = true;
  }
  if(!verified){
    custFails++;
    custAttemptLog.push({ ts: Date.now(), role: 'Customer (' + (m.name || p) + ')', input: '(PIN mismatch)' });
    custAttemptLog = custAttemptLog.slice(-6);
    try { localStorage.setItem('g_cust_fails', JSON.stringify({ fails: custFails, log: custAttemptLog })); } catch (e) {}
    if (custFails >= 5) {
      const geo = clientGeoHint();
      S.locks = S.locks || {};
      S.locks[dev] = {
        ts: Date.now(),
        appeal: '',
        appealWho: `${m.name} (${p})`,
        ua: deviceSummary(),
        screen: geo.screen,
        tz: geo.tz,
        attemptedRole: 'Customer (' + m.name + ')',
        attemptsLog: custAttemptLog.slice(),
        knownUser: { role: 'Borrower', name: m.name, te: m.te, phone: p, mid: m.id, village: v ? v.name : '' }
      };
      try { localStorage.setItem('g_db', JSON.stringify(S)); } catch (e) {}
      postLockAction('lock', { dev, entry: S.locks[dev] });
      toast(tr('Too many wrong passwords. Device locked for account safety.', 'చాలా సార్లు తప్పు పాస్‌వర్డ్. భద్రత కోసం పరికరం లాక్ చేయబడింది.'));
      return draw();
    }
    return $('#e').textContent=tr('Incorrect Password / PIN. Attempts left: ','తప్పు పాస్‌వర్డ్ / పిన్. మిగిలిన ప్రయత్నాలు: ') + (5 - custFails);
  }

  await finishCustomerLogin(m, v, p);
  });
}

async function resendCustomerLoginOtp() {
  const pend = _pendingCustOtp;
  if (!pend || !pend.challengeId) return closeM();
  const errEl = $('#cust_otp_err');
  const statEl = $('#cust_otp_status');
  if (errEl) errEl.textContent = '';
  let cooldownSet = false;
  await withBtnBusy('#cust_otp_resend_btn', tr('Sending OTP...', 'OTP పంపుతోంది...'), async () => {
    try {
      const res = await safeFetch('/api/db', {
        method: 'POST',
        credentials: 'same-origin',
        _actionKey: 'resend_cust_otp_' + pend.challengeId,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'resend_customer_otp', challengeId: pend.challengeId })
      });
      const out = await safeJson(res);
      if (!res || !res.ok || !out || !out.ok) {
        if (errEl) errEl.textContent = (out && out.error) || tr('Could not resend OTP', 'OTP మళ్లీ పంపలేకపోయాము');
        if (res && res.status === 429 && out && out.retryAfterSec) {
          cooldownSet = true;
          startOtpCooldown('#cust_otp_resend_btn', out.retryAfterSec, tr('Resend OTP','మళ్లీ OTP పంపు'));
        }
      } else if (out.mailCode === 'DEMO_OTP') {
        if (statEl) statEl.innerHTML = `<span class="chip ok" style="margin-right:6px">${tr('DEMO PORTAL OPEN','డెమో పోర్టల్')}</span> ${tr('Fixed inspection OTP remains active for this Demo account (no email sent).','ఈ డెమో ఖాతా కోసం స్థిర OTP యాక్టివ్‌గా ఉంది (ఈమెయిల్ పంపబడదు).')}`;
        toast(tr('Demo OTP active ✓', 'డెమో OTP యాక్టివ్ ✓'));
      } else if (out.emailSent) {
        if (statEl) statEl.innerHTML = `${tr('Fresh 6-digit login OTP sent to','కొత్త 6-అంకెల OTP పంపబడింది')}: <b>${esc(out.maskedEmail || pend.maskedEmail || 'Email')}</b> (${tr('check Inbox or Spam folder','ఇన్‌బాక్స్ లేదా స్పామ్ చూడండి')})`;
        toast(tr('Fresh login OTP emailed ✓', 'కొత్త లాగిన్ OTP పంపబడింది ✓'));
        cooldownSet = true;
        startOtpCooldown('#cust_otp_resend_btn', Number(out.resendCooldownSec || 60), tr('Resend OTP','మళ్లీ OTP పంపు'));
      } else {
        if (statEl) statEl.innerHTML = `<span style="color:var(--bad);font-weight:700">${tr('Email OTP could not be delivered right now.', 'ప్రస్తుతం ఈమెయిల్ OTP పంపలేకపోయాము.')}</span> ${tr('Please try Resend OTP in a moment or contact Admin.', 'దయచేసి కాసేపు ఆగి మళ్లీ ప్రయత్నించండి లేదా అడ్మిన్‌ను సంప్రదించండి.')}`;
        if (errEl) errEl.textContent = tr('OTP email delivery failed. Tap Resend OTP or contact Admin.', 'OTP ఈమెయిల్ విఫలమైంది. దయచేసి అడ్మిన్‌ను సంప్రదించండి.');
      }
    } catch (e) {
      if (errEl) errEl.textContent = tr('Network error resending OTP', 'నెట్‌వర్క్ లోపం');
    }
  });
  if (!cooldownSet && $('#cust_otp_resend_btn')) {
    $('#cust_otp_resend_btn').disabled = false;
  }
}

async function submitCustomerLoginOtp() {
  const pend = _pendingCustOtp;
  if (!pend) return closeM();
  const code = ($('#cust_login_otp')?.value || '').trim();
  const errEl = $('#cust_otp_err');
  if (!/^\d{6}$/.test(code)) {
    if (errEl) errEl.textContent = tr('Enter valid 6-digit OTP code', 'సరైన 6-అంకెల కోడ్ నమోదు చేయండి');
    return;
  }
  await withBtnBusy('#cust_otp_submit_btn', tr('Verifying OTP...', 'OTP తనిఖీ చేస్తోంది...'), async () => {
    try {
      const res = await safeFetch('/api/db', {
        method: 'POST',
        credentials: 'same-origin',
        _actionKey: 'verify_cust_otp_' + pend.challengeId,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'verify_customer_otp', challengeId: pend.challengeId, code })
      });
      const data = await safeJson(res);
      if (!res || !res.ok || !data || !data.ok) {
        if (errEl) errEl.textContent = (data && data.error) || tr('Invalid or expired OTP', 'కోడ్ తప్పు లేదా గడువు ముగిసింది');
        return;
      }
      _pendingCustOtp = null;
      closeM();
      _custSessionVerified = true;
      if (data.custToken) setCustomerToken(data.custToken);
      if (data.mid) pend.m.id = data.mid;
      if (data.name) pend.m.name = data.name;
      if (data.te) pend.m.te = data.te;
      if (data.secVer) pend.m.secVer = data.secVer;
      if (data.isDemoAccount || data.isReadOnlyDemo || pend.isDemoAccount || pend.isReadOnlyDemo) {
        pend.m.isDemoAccount = true;
        S.isDemoAccount = true;
      }
      await finishCustomerLogin(pend.m, pend.v, pend.phone);
    } catch (e) {
      if (errEl) errEl.textContent = tr('Network error verifying OTP', 'నెట్‌వర్క్ లోపం');
    }
  });
}

function saveBorrowerSession(m, v, p) {
  custFails = 0;
  custAttemptLog = [];
  try { localStorage.removeItem('g_cust_fails'); } catch (e) {}
  m.secVer = m.secVer || 1;
  const td = Array.isArray(m.trustedDevices) ? m.trustedDevices.slice() : [];
  if (!td.includes(dev)) td.push(dev);
  m.trustedDevices = td.slice(-5);
  m.lastLogin = { ts: Date.now(), dev, ua: deviceSummary() };
  _custAuthHash = m.pass || '';
  if (!m.isDemoAccount && !m.isReadOnlyDemo) {
    recordKnownUser({ role: 'Borrower', name: m.name, te: m.te, phone: p, mid: m.id, village: v ? v.name : '' });
  }
  setU({ role: 'c', phone: p, secVer: m.secVer });
}

async function finishCustomerLogin(m, v, p) {
  clearClientAuthCaches();
  markWebUserActiveNow();
  _custSessionVerified = true;
  m.pass = '';
  m.hasPass = true;
  if (!m.consent) m.consent = { ts: Date.now(), by: 'self' };
  saveBorrowerSession(m, v, p);
  if (m.isDemoAccount || m.isReadOnlyDemo) {
    S.isDemoAccount = true;
    S.members = [m];
  } else {
    writeBootLoginCache({ phone: p, name: m.name, village: v ? v.name : '' });
  }
  if (typeof loadServerDB === 'function') await loadServerDB(true);
  draw();
}

function loadExternalScriptOnce(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector('script[src="' + src + '"]')) return resolve();
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('Could not load Firebase Auth SDK'));
    document.head.appendChild(s);
  });
}

async function ensureFirebaseAuthClient() {
  if (typeof window !== 'undefined' && window.firebase && window.firebase.auth && window.firebase.apps && window.firebase.apps.length) {
    return window.firebase.auth();
  }
  let cfg = (typeof window !== 'undefined' && window.__fbWebConfig) ? window.__fbWebConfig : null;
  if ((!cfg || !cfg.apiKey) && typeof safeFetch === 'function') {
    try {
      const r = await safeFetch('/api/admin-gate', { method: 'GET', credentials: 'same-origin' });
      const d = await safeJson(r);
      if (d && d.firebaseWebConfig && d.firebaseWebConfig.apiKey) {
        cfg = d.firebaseWebConfig;
        if (typeof window !== 'undefined') window.__fbWebConfig = cfg;
      }
    } catch (e) {}
  }
  if (!cfg || !cfg.apiKey) {
    throw new Error(tr('Google sign-in configuration is missing on server.', 'Google లాగిన్ సెటప్ సర్వర్‌లో లేదు.'));
  }
  const initCfg = Object.assign({}, cfg);
  if (typeof location !== 'undefined' && location.protocol === 'https:' && location.host && !/localhost|127\.0\.0\.1/i.test(location.hostname)) {
    initCfg.authDomain = location.host;
  }
  await loadExternalScriptOnce('https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js');
  await loadExternalScriptOnce('https://www.gstatic.com/firebasejs/10.14.1/firebase-auth-compat.js');
  if (!window.firebase || !window.firebase.auth) throw new Error('Google sign-in SDK unavailable');
  if (!window.firebase.apps || !window.firebase.apps.length) {
    window.firebase.initializeApp(initCfg);
  }
  return window.firebase.auth();
}

function formatGoogleAuthError(e, isAdmin) {
  const code = (e && e.code) ? String(e.code) : '';
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return tr('Google sign-in was cancelled.', 'Google లాగిన్ రద్దు చేయబడింది.');
  }
  if (code === 'auth/unauthorized-domain') {
    return tr('This domain is not authorized for Google sign-in yet.', 'ఈ డొమైన్‌కు Google లాగిన్ అనుమతి ఇంకా చేర్చబడలేదు.');
  }
  const raw = String((e && e.message) || '').replace(/^Firebase:\s*/i, '').replace(/\s*\(auth\/[^)]+\)\.?$/i, '').trim();
  return raw || (isAdmin ? tr('Admin Google sign-in failed', 'Google అడ్మిన్ లాగిన్ విఫలమైంది') : tr('Google sign-in failed', 'Google లాగిన్ విఫలమైంది'));
}

let _fbPrefetchStarted = false;
function prefetchFirebaseAuthSdk() {
  if (_isTestMode || typeof window === 'undefined' || typeof document === 'undefined' || _fbPrefetchStarted) return;
  if (typeof U !== 'undefined' && (U.role === 'a' || U.role === 'f' || U.role === 'c')) return;
  const cfg = window.__fbWebConfig;
  if (!cfg || !cfg.apiKey) return;
  _fbPrefetchStarted = true;
  ensureFirebaseAuthClient().then((auth) => completeFirebaseRedirectIfPending(auth)).catch(() => { _fbPrefetchStarted = false; });
}

async function completeFirebaseRedirectIfPending(auth) {
  let pendingRole = '';
  try { pendingRole = sessionStorage.getItem('gf_fb_redirect_role') || ''; } catch (e) {}
  if (!pendingRole || !auth || typeof auth.getRedirectResult !== 'function') return;
  try { sessionStorage.removeItem('gf_fb_redirect_role'); } catch (e) {}
  try {
    const res = await auth.getRedirectResult();
    if (!res || !res.user) return;
    const idToken = await res.user.getIdToken();
    if (pendingRole === 'a') {
      await completeFirebaseAdminSignIn(idToken);
    } else {
      let typedPhone = '';
      try { typedPhone = sessionStorage.getItem('gf_fb_redirect_phone') || ''; sessionStorage.removeItem('gf_fb_redirect_phone'); } catch (e) {}
      await completeFirebaseCustomerSignIn(idToken, typedPhone);
    }
  } catch (e) {
    toast((e && e.message) || tr('Google redirect sign-in failed', 'Google లాగిన్ విఫలమైంది'));
  }
}

async function completeFirebaseCustomerSignIn(idToken, typedPhone) {
  const res = await safeFetch('/api/db', {
    method: 'POST',
    credentials: 'same-origin',
    _actionKey: 'customer_firebase_login',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'customer_firebase_login', firebaseIdToken: idToken, phone: typedPhone || '', dev })
  });
  const data = await safeJson(res);
  if (!res || !res.ok || !data || !data.ok) {
    throw new Error((data && data.error) || tr('Google / Firebase sign-in rejected', 'లాగిన్ విఫలమైంది'));
  }
  _custSessionVerified = true;
  if (data.custToken) setCustomerToken(data.custToken);
  const resolvedPhone = data.phone || '';
  if (resolvedPhone) {
    window.curPhone = resolvedPhone;
    const phEl = $('#ph');
    if (phEl) phEl.value = resolvedPhone;
  }
  let m = (S.members || []).find((x) => x && (x.id === data.mid || x.phone === resolvedPhone) && !x.arch);
  if (!m) {
    m = { id: data.mid, name: data.name || 'Borrower', te: data.te || '', phone: resolvedPhone, vid: data.vid || '', email: data.email || '', hasDob: Boolean(data.hasDob), activated: true };
    S.members = Array.isArray(S.members) ? S.members : [];
    S.members.push(m);
  } else {
    if (data.name) m.name = data.name;
    if (data.te) m.te = data.te;
    if (data.secVer) m.secVer = data.secVer;
    if (data.email && !m.email) m.email = data.email;
  }
  tab = '';
  window.cTab = 'loan';
  const v = vil(m.vid || data.vid);
  await finishCustomerLogin(m, v, m.phone || resolvedPhone);
  toast(tr('Signed in cleanly ✓', 'లాగిన్ పూర్తయింది ✓'));
}

async function cGoogleLogin() {
  if (!$('#pc')?.checked) return $('#e') && ($('#e').textContent = tr('Please agree to the Privacy Policy to continue', 'కొనసాగడానికి గోప్యతా విధానానికి అంగీకరించండి'));
  const typedPhone = ($('#ph')?.value || '').trim();
  const cachedPhone = (readBootLoginCache() && readBootLoginCache().phone) || '';
  const cleanPhone = (/^\d{10}$/.test(typedPhone) && typedPhone !== cachedPhone) ? typedPhone : '';
  return withBtnBusy('#c_google_btn', tr('Opening Google...', 'Google తెరుస్తోంది...'), async () => {
    let auth = null;
    let provider = null;
    try {
      if ($('#e')) $('#e').textContent = '';
      auth = await ensureFirebaseAuthClient();
      provider = new window.firebase.auth.GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      const cred = await auth.signInWithPopup(provider);
      const idToken = await cred.user.getIdToken();
      await completeFirebaseCustomerSignIn(idToken, cleanPhone);
    } catch (e) {
      if (e && (e.code === 'auth/popup-blocked' || e.code === 'auth/operation-not-supported-in-this-environment') && auth && provider) {
        try {
          sessionStorage.setItem('gf_fb_redirect_role', 'c');
          if (cleanPhone) sessionStorage.setItem('gf_fb_redirect_phone', cleanPhone);
        } catch (ex) {}
        return auth.signInWithRedirect(provider);
      }
      const msg = formatGoogleAuthError(e, false);
      if ($('#e')) $('#e').textContent = msg;
      else toast(msg);
    }
  });
}

function openFirebaseEmailAuthM() {
  openM(`<h3>${tr('Sign in with Email & Password','ఈమెయిల్ & పాస్‌వర్డ్ లాగిన్')}</h3>
    <p class="mute" style="line-height:1.5">${tr('Use the verified email linked to your Gangaya Finance borrower profile. New accounts receive a free Firebase verification email on first sign-up.','మీ రుణగ్రహీత ఖాతాకు లింక్ అయిన ఈమెయిల్ & పాస్‌వర్డ్ ఉపయోగించండి.')}</p>
    <label for="fb_auth_email">${tr('Registered Email Address','నమోదైన ఈమెయిల్')}</label>
    <input id="fb_auth_email" type="email" placeholder="user@example.com" autocomplete="email">
    <label for="fb_auth_pass">${tr('Password (6+ chars)','పాస్‌వర్డ్ (6+ అక్షరాలు)')}</label>
    <input id="fb_auth_pass" type="password" placeholder="••••••" onkeydown="if(event.key==='Enter')submitFirebaseEmailAuth('signin')">
    <div class="err" id="fb_auth_err"></div>
    <div class="row" style="margin-top:12px;flex-wrap:wrap;gap:8px">
      <button type="button" class="ghost" onclick="closeM()">${tr('Cancel','రద్దు')}</button>
      <button type="button" id="fb_signup_btn" class="ghost" onclick="submitFirebaseEmailAuth('signup')">${tr('Create & Verify','కొత్త ఖాతా')}</button>
      <button type="button" id="fb_signin_btn" class="gold grow" onclick="submitFirebaseEmailAuth('signin')">${tr('Sign In ✓','లాగిన్ ✓')}</button>
    </div>`);
}

async function submitFirebaseEmailAuth(mode) {
  const email = ($('#fb_auth_email')?.value || '').trim();
  const pass = ($('#fb_auth_pass')?.value || '').trim();
  const errEl = $('#fb_auth_err');
  if (errEl) errEl.textContent = '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    if (errEl) errEl.textContent = tr('Enter a valid email address', 'సరైన ఈమెయిల్ నమోదు చేయండి');
    return;
  }
  if (pass.length < 6) {
    if (errEl) errEl.textContent = tr('Password must be at least 6 characters', 'పాస్‌వర్డ్ కనీసం 6 అక్షరాలు ఉండాలి');
    return;
  }
  const btnSel = mode === 'signup' ? '#fb_signup_btn' : '#fb_signin_btn';
  await withBtnBusy(btnSel, tr('Authenticating...', 'ధృవీకరిస్తోంది...'), async () => {
    try {
      const auth = await ensureFirebaseAuthClient();
      if (mode === 'signup') {
        const cred = await auth.createUserWithEmailAndPassword(email, pass);
        if (cred && cred.user && !cred.user.emailVerified) {
          await cred.user.sendEmailVerification();
        }
        toast(tr('Verification email sent! Click the link in your Inbox, then Sign In ✓', 'ధృవీకరణ ఈమెయిల్ పంపబడింది! లింక్ క్లిక్ చేసి లాగిన్ అవ్వండి ✓'));
        return;
      }
      const cred = await auth.signInWithEmailAndPassword(email, pass);
      if (cred && cred.user && !cred.user.emailVerified) {
        await cred.user.sendEmailVerification().catch(() => {});
        throw new Error(tr('Email not verified yet. Check your Inbox for the Firebase verification link.', 'ఈమెయిల్ ఇంకా ధృవీకరించబడలేదు. మీ ఇన్‌బాక్స్ చూడండి.'));
      }
      const idToken = await cred.user.getIdToken(true);
      const typedPhone = ($('#ph')?.value || '').trim();
      await completeFirebaseCustomerSignIn(idToken, /^\d{10}$/.test(typedPhone) ? typedPhone : '');
      closeM();
    } catch (e) {
      if (errEl) errEl.textContent = (e && e.message) ? String(e.message) : tr('Email authentication failed', 'ఈమెయిల్ లాగిన్ విఫలమైంది');
    }
  });
}

let fails=0;
let attemptLog=[];
try{
  const pkState=JSON.parse(localStorage.getItem('g_pk_fails')||'null');
  if(pkState&&Array.isArray(pkState.log)){fails=Number(pkState.fails)||0;attemptLog=pkState.log;}
}catch(e){}

/* ---------- Staff Passkey & Login CAPTCHA Helpers ---------- */
function renderLoginCaptchaBox(scope) {
  const s = scope === 'pk' ? 'pk' : 'login';
  if (typeof fetch === 'function') {
    if (!_loginCaptcha || (!_loginCaptcha.token && !_loginCaptcha.loading)) {
      setTimeout(() => { if (typeof refreshLoginCaptcha === 'function') refreshLoginCaptcha(false); }, 0);
    }
  }
  const cap = _loginCaptcha || {};
  return `<div id="cap_box_${s}" style="margin-top:10px;padding:10px 12px;border-radius:6px;background:var(--well);border:1px solid var(--line)">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px">
      <label for="cap_ans_${s}" style="margin:0;font-size:12px;font-weight:700">${tr('Security Check (CAPTCHA)','భద్రతా తనిఖీ (CAPTCHA)')}</label>
      <button type="button" class="ghost" style="padding:3px 8px;font-size:11px" onclick="refreshLoginCaptcha(true)">${tr('New','మార్చు')}</button>
    </div>
    <div style="display:flex;align-items:center;gap:8px">
      <div class="cap-svg-slot" style="min-width:136px;min-height:38px;display:flex;align-items:center;justify-content:center">${cap.svg || `<span class="mute" style="font-size:12px">${esc(cap.question || tr('Loading check...','లోడ్ అవుతోంది...'))}</span>`}</div>
      <input id="cap_ans_${s}" type="text" inputmode="numeric" maxlength="6" autocomplete="off" data-live="1" placeholder="${tr('Answer','సమాధానం')}" style="flex:1;min-width:80px;margin:0" ${s === 'pk' ? `onkeydown="if(event.key==='Enter')pkGo('a')"` : ''}>
    </div>
  </div>`;
}

async function refreshLoginCaptcha(force) {
  if (typeof safeFetch !== 'function') return;
  if (_loginCaptcha && _loginCaptcha.loading && !force) return;
  _loginCaptcha = Object.assign(_loginCaptcha || {}, { loading: true });
  try {
    const res = await safeFetch('/api/admin-gate?captcha=1&t=' + Date.now(), { cache: 'no-store', credentials: 'same-origin' });
    const data = res && res.ok ? await safeJson(res) : null;
    if (data && data.ok && data.captchaToken) {
      _loginCaptcha = {
        token: data.captchaToken,
        question: data.question || '',
        svg: data.svg || '',
        loading: false
      };
      if (typeof document !== 'undefined' && document.querySelectorAll) {
        const slots = document.querySelectorAll('.cap-svg-slot');
        slots.forEach((el) => { el.innerHTML = data.svg || esc(data.question || ''); });
        ['#cap_ans_login', '#cap_ans_pk'].forEach((id) => {
          const inp = $(id);
          if (inp && force) inp.value = '';
        });
      }
      return;
    }
  } catch (e) {}
  if (_loginCaptcha) _loginCaptcha.loading = false;
}

function passkey(){
  const lk=(S.locks&&S.locks[dev])?S.locks[dev]:null;
  if(lk){
    const ku=lk.knownUser||getKnownUser();
    const defaultWho=lk.appealWho||(ku&&ku.name?`${ku.name}${ku.phone?' ('+ku.phone+')':''}`:(ku&&ku.phone?ku.phone:''));
    return head(tr('Device locked','పరికరం లాక్ చేయబడింది'),'')+`
    <div class="card auth">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">
        <span class="chip bad-t">${tr('Device Locked','పరికరం లాక్ చేయబడింది')}</span>
        <span class="mute" style="font-size:12px">ID: <b>${esc(dev)}</b></span>
      </div>
      <h2>${tr('This device is locked','ఈ పరికరం లాక్ చేయబడింది')}</h2>
      <p class="mute">${tr('Three wrong passkeys were entered. Only the Admin can unlock this device. Send an appeal below.','మూడు తప్పు పాస్‌కీలు నమోదు చేయబడ్డాయి. అడ్మిన్ మాత్రమే అన్‌లాక్ చేయగలరు. క్రింద అభ్యర్థన పంపండి.')}</p>
      <label for="apWho">${tr('Your name & mobile (so Admin knows who you are)','మీ పేరు & మొబైల్ నంబర్')}</label>
      <input id="apWho" data-live="1" maxlength="100" placeholder="${tr('e.g. Raju · 9876543210','ఉదా. రాజు · 9876543210')}" value="${esc(defaultWho)}">
      <label for="ap">${tr('Appeal message','అభ్యర్థన సందేశం')}</label>
      <textarea id="ap" rows="3" data-live="1" placeholder="${tr('Explain why this device should be unlocked...','ఈ పరికరాన్ని ఎందుకు అన్‌లాక్ చేయాలో వ్రాయండి...')}">${esc(lk.appeal||'')}</textarea>
      <div class="row" style="margin-top:10px">
        <button class="gold grow" onclick="appeal()">${tr('Send appeal','అభ్యర్థన పంపు')}</button>
        <button class="ghost" onclick="refreshLocks(false)">${tr('Check status','స్టేటస్ చూడండి')}</button>
      </div>
      <p class="mute" style="margin-top:10px">${lk.appeal?tr('Appeal sent. Waiting for Admin approval.','అభ్యర్థన పంపబడింది. అడ్మిన్ ఆమోదం కోసం వేచి ఉంది.'):''}</p>
    </div>`;
  }

  return head(tr('Management','నిర్వహణ'),'')+`
    <div class="card auth">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:6px">
        <h2 style="margin:0">${tr('Management passkey','నిర్వహణ పాస్‌కీ')}</h2>
        ${(typeof window !== 'undefined' && window.adminIpGate && window.adminIpGate.checked) ? `<span class="chip ${window.adminIpGate.lockEnabled?'ok':''}" style="font-size:11px">${window.adminIpGate.lockEnabled ? tr('IP Verified','IP తనిఖీ అయింది') : tr('IP Lock Off','IP లాక్ ఆఫ్')}${window.adminIpGate.ip ? ' · ' + esc(window.adminIpGate.ip) : ''}</span>` : ''}
      </div>
      <p class="mute">${tr('Enter management passkey (Admin or Collector).','నిర్వహణ పాస్‌కీ నమోదు చేయండి (అడ్మిన్ లేదా కలెక్టర్).')}</p>
      <input id="pk" type="password" inputmode="numeric" maxlength="64" autocomplete="off" data-live="1">
      ${renderLoginCaptchaBox('pk')}
      <div class="err" id="e"></div>
      <div class="row" style="margin-top:10px">
        <button id="pk_btn_f" class="ghost grow" onclick="pkGo('f')">${tr('Collector login','కలెక్టర్ లాగిన్')}</button>
        <button id="pk_btn_a" class="gold grow" onclick="pkGo('a')">${tr('Unlock Admin','అడ్మిన్ అన్‌లాక్')}</button>
      </div>
      <div class="row" style="margin-top:8px">
        <button type="button" id="pk_google_btn" class="ghost grow" onclick="pkGoogleAdminLogin()"><b>G</b> · ${tr('Sign in with Google (Admin)','Google తో అడ్మిన్ లాగిన్')}</button>
      </div>
      <div class="row" style="margin-top:12px">
        <button class="ghost grow" onclick="goHomeClean(false)">← ${tr('Borrower Portal','రుణగ్రహీత పోర్టల్')}</button>
      </div>
    </div>`;
}

async function pkGo(r){
  const role=r==='f'?'f':'a';
  const btnSel = role === 'f' ? '#pk_btn_f' : '#pk_btn_a';
  return withBtnBusy(btnSel, role === 'f' ? tr('Verifying Collector...', 'కలెక్టర్ తనిఖీ...') : tr('Unlocking Admin...', 'అడ్మిన్ తనిఖీ & కోడ్ పంపుతోంది...'), async () => {
  if($('#e'))$('#e').textContent='';
  if (role === 'a' && typeof checkAdminIpGate === 'function' && !isServerGateChecked()) {
    await checkAdminIpGate(true);
    if (!isServerIpAllowed()) {
      draw();
      return;
    }
  }
  const v=($('#pk')?.value||'').trim();
  const capAns=($('#cap_ans_pk')?.value||'').trim();
  const capTok=(_loginCaptcha&&_loginCaptcha.token)||'';
  const roleLabel=role==='f'?'Collector':'Admin';
  if (typeof safeFetch === 'function') {
    if (!capTok || !capAns) {
      if (!capTok) refreshLoginCaptcha(false);
      return ($('#e').textContent = tr('Please solve the security CAPTCHA check below', 'దయచేసి క్రింది భద్రతా CAPTCHA లెక్కను పూరించండి'));
    }
    try {
      const res = await safeFetch('/api/admin-gate', {
        method: 'POST',
        credentials: 'same-origin',
        _actionKey: 'verify_passkey_' + role,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'verify_passkey', role, passkey: v, captchaToken: capTok, captchaAnswer: capAns })
      });
      const gateData = await safeJson(res);
      const chId = gateData && (gateData.challengeId || gateData.challengeToken);
      if (res && res.ok && gateData && gateData.requires2fa && chId) {
        if ($('#e')) $('#e').textContent = '';
        _loginCaptcha = null;
        _pending2fa = { challengeId: chId, role, maskedEmail: gateData.maskedEmail || 'Admin Email', emailSent: gateData.emailSent, mailError: gateData.mailError || '' };
        openM(`<h3>${tr('Admin 2FA Verification','అడ్మిన్ 2FA ధృవీకరణ')}</h3>
          <p id="otp_2fa_status" class="mute" style="line-height:1.5">${gateData.emailSent === false
            ? `<span style="color:var(--bad);font-weight:700">${tr('Email delivery issue:', 'ఈమెయిల్ పంపడంలో లోపం:')}</span> ${esc(gateData.mailError || tr('Unable to email 2FA code right now. Check Vercel Mail settings or tap Resend.', '2FA కోడ్ పంపడం విఫలమైంది.'))}`
            : `${gateData.alreadySent ? tr('Active 6-digit verification code was already emailed to','క్రియాశీల 6-అంకెల కోడ్ ఇప్పటికే ఈమెయిల్‌కు పంపబడింది') : tr('Enter the 6-digit verification code sent to','ఈమెయిల్‌కు పంపిన 6-అంకెల కోడ్ నమోదు చేయండి:')} <b>${esc(gateData.maskedEmail || 'Admin Email')}</b>`}</p>
          <input id="otp_2fa" type="text" inputmode="numeric" maxlength="6" placeholder="123456" autofocus onkeydown="if(event.key==='Enter')submitAdmin2faCode()">
          <div class="err" id="otp_2fa_err"></div>
          <div class="row" style="margin-top:12px;flex-wrap:wrap">
            <button type="button" class="ghost" onclick="closeM()">${tr('Cancel','రద్దు')}</button>
            <button type="button" id="otp_2fa_resend_btn" class="ghost" onclick="resendAdmin2faCode()">${tr('Resend Code','మళ్లీ కోడ్ పంపు')}</button>
            <button type="button" id="otp_2fa_verify_btn" class="gold grow" onclick="submitAdmin2faCode()">${tr('Verify & Unlock Admin','ధృవీకరించి అన్‌లాక్ చేయండి')}</button>
          </div>`);
        if (gateData.emailSent !== false) startOtpCooldown('#otp_2fa_resend_btn', Number(gateData.resendCooldownSec || 60), tr('Resend Code','మళ్లీ కోడ్ పంపు'));
        return;
      }
      if (!res.ok || !gateData || !gateData.ok || gateData.ipBlocked) {
        if (res && res.status === 429 && gateData && gateData.error) {
          return ($('#e').textContent = gateData.error);
        }
        if (gateData && gateData.captchaError) {
          refreshLoginCaptcha(true);
          return ($('#e').textContent = gateData.error || tr('Incorrect CAPTCHA answer. Please retry.', 'CAPTCHA సమాధానం తప్పు.'));
        }
        refreshLoginCaptcha(true);
        if (gateData && gateData.ipBlocked && r === 'a') {
          syncGateFromServerResponse({ allowed: false, authenticatedRole: null, ip: gateData.ip || '' });
          toast(gateData.error || tr('Login verification blocked', 'లాగిన్ నిరోధించబడింది'));
          return draw();
        }
        fails++;
        attemptLog.push({ts:Date.now(),role:roleLabel,input:'(rejected)'});
        attemptLog=attemptLog.slice(-6);
        try{localStorage.setItem('g_pk_fails',JSON.stringify({fails,log:attemptLog}))}catch(e){}
        if(fails>=3){
          const geo=clientGeoHint(), ku=getKnownUser();
          S.locks=S.locks||{};
          S.locks[dev]={ts:Date.now(),appeal:'',appealWho:ku&&ku.name?`${ku.name}${ku.phone?' ('+ku.phone+')':''}`:(ku&&ku.phone?ku.phone:''),ua:deviceSummary(),screen:geo.screen,tz:geo.tz,attemptedRole:roleLabel,attemptsLog:attemptLog.slice(),knownUser:ku};
          try{localStorage.setItem('g_db',JSON.stringify(S))}catch(e){}
          postLockAction('lock',{dev,entry:S.locks[dev]});
          return draw();
        }
        return ($('#e').textContent = (gateData && gateData.error) || (tr('Incorrect passkey. Attempts left: ','తప్పు పాస్‌కీ. మిగిలిన ప్రయత్నాలు: ')+(3-fails)));
      }
      _loginCaptcha = null;
      finishStaffLogin(gateData, role);
    } catch (e) {
      return ($('#e').textContent = tr('Server authentication required. Check connection.', 'సర్వర్ ధృవీకరణ అవసరం. నెట్‌వర్క్ తనిఖీ చేయండి.'));
    }
  }
  });
}

async function completeFirebaseAdminSignIn(idToken) {
  const res = await safeFetch('/api/admin-gate', {
    method: 'POST',
    credentials: 'same-origin',
    _actionKey: 'verify_google_admin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'verify_google_admin', firebaseIdToken: idToken })
  });
  const gateData = await safeJson(res);
  if (!res || !res.ok || !gateData || !gateData.ok || gateData.ipBlocked) {
    if (gateData && gateData.ipBlocked) {
      syncGateFromServerResponse({ allowed: false, authenticatedRole: null, ip: gateData.ip || '' });
      toast(gateData.error || tr('Admin IP verification failed', 'అడ్మిన్ IP తనిఖీ విఫలమైంది'));
      draw();
      return false;
    }
    const msg = (gateData && gateData.error) || tr('Google account not authorized for Admin', 'ఈ Google ఖాతాకు అడ్మిన్ అనుమతి లేదు');
    if ($('#e')) $('#e').textContent = msg;
    else toast(msg);
    return false;
  }
  _loginCaptcha = null;
  finishStaffLogin(gateData, 'a');
  return true;
}

async function pkGoogleAdminLogin() {
  return withBtnBusy('#pk_google_btn', tr('Opening Google...', 'Google తెరుస్తోంది...'), async () => {
    let auth = null;
    let provider = null;
    try {
      if ($('#e')) $('#e').textContent = '';
      if (typeof checkAdminIpGate === 'function' && !isServerGateChecked()) {
        await checkAdminIpGate(true);
        if (!isServerIpAllowed()) { draw(); return; }
      }
      auth = await ensureFirebaseAuthClient();
      provider = new window.firebase.auth.GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      const cred = await auth.signInWithPopup(provider);
      const idToken = await cred.user.getIdToken();
      await completeFirebaseAdminSignIn(idToken);
    } catch (e) {
      if (e && (e.code === 'auth/popup-blocked' || e.code === 'auth/operation-not-supported-in-this-environment') && auth && provider) {
        try { sessionStorage.setItem('gf_fb_redirect_role', 'a'); } catch (ex) {}
        return auth.signInWithRedirect(provider);
      }
      const msg = formatGoogleAuthError(e, true);
      if ($('#e')) $('#e').textContent = msg;
      else toast(msg);
    }
  });
}

async function resendAdmin2faCode() {
  const pend = _pending2fa;
  if (!pend || !pend.challengeId) return closeM();
  const errEl = $('#otp_2fa_err');
  const statEl = $('#otp_2fa_status');
  if (errEl) errEl.textContent = '';
  let cooldownSet = false;
  await withBtnBusy('#otp_2fa_resend_btn', tr('Sending Code...', 'కోడ్ పంపుతోంది...'), async () => {
    try {
      const res = await safeFetch('/api/admin-gate', {
        method: 'POST',
        credentials: 'same-origin',
        _actionKey: 'resend_2fa_' + pend.challengeId,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'resend_2fa', challengeId: pend.challengeId })
      });
      const out = await safeJson(res);
      if (!res || !res.ok || !out || !out.ok) {
        if (errEl) errEl.textContent = (out && out.error) || tr('Could not resend 2FA code', '2FA కోడ్ మళ్లీ పంపలేకపోయాము');
        if (res && res.status === 429 && out && out.retryAfterSec) {
          cooldownSet = true;
          startOtpCooldown('#otp_2fa_resend_btn', out.retryAfterSec, tr('Resend Code','మళ్లీ కోడ్ పంపు'));
        }
      } else if (out.emailSent) {
        if (statEl) statEl.innerHTML = `${tr('Fresh 6-digit verification code sent to','కొత్త 6-అంకెల కోడ్ పంపబడింది')}: <b>${esc(out.maskedEmail || pend.maskedEmail || 'Admin Email')}</b>`;
        toast(tr('Fresh 2FA code emailed ✓', 'కొత్త 2FA కోడ్ పంపబడింది ✓'));
        cooldownSet = true;
        startOtpCooldown('#otp_2fa_resend_btn', Number(out.resendCooldownSec || 60), tr('Resend Code','మళ్లీ కోడ్ పంపు'));
      } else {
        if (statEl) statEl.innerHTML = `<span style="color:var(--bad);font-weight:700">${tr('Email delivery issue:', 'ఈమెయిల్ పంపడంలో లోపం:')}</span> ${esc(out.mailError || tr('Unable to email 2FA code right now.', 'ఈమెయిల్ పంపడం విఫలమైంది.'))}`;
        if (errEl) errEl.textContent = out.mailError || tr('Mail provider rejected delivery', 'ఈమెయిల్ ప్రొవైడర్ లోపం');
      }
    } catch (e) {
      if (errEl) errEl.textContent = tr('Network error resending code', 'నెట్‌వర్క్ లోపం');
    }
  });
  if (!cooldownSet && $('#otp_2fa_resend_btn')) {
    $('#otp_2fa_resend_btn').disabled = false;
  }
}

async function submitAdmin2faCode() {
  const pend = _pending2fa;
  if (!pend) return closeM();
  const code = ($('#otp_2fa')?.value || '').trim();
  const errEl = $('#otp_2fa_err');
  if (!/^\d{6}$/.test(code)) {
    if (errEl) errEl.textContent = tr('Enter valid 6-digit OTP code', 'సరైన 6-అంకెల కోడ్ నమోదు చేయండి');
    return;
  }
  await withBtnBusy('#otp_2fa_verify_btn', tr('Verifying...', 'ధృవీకరిస్తోంది...'), async () => {
    try {
      const res = await safeFetch('/api/admin-gate', {
        method: 'POST',
        credentials: 'same-origin',
        _actionKey: 'verify_2fa_' + pend.challengeId,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'verify_2fa', challengeId: pend.challengeId, code })
      });
      const out = await safeJson(res);
      if (!res || !res.ok || !out || !out.ok) {
        if (out && out.ipBlocked) {
          syncGateFromServerResponse({ allowed: false, authenticatedRole: null, ip: out.ip || '' });
          _pending2fa = null;
          closeM();
          toast(out.error || tr('Admin IP verification failed', 'అడ్మిన్ IP తనిఖీ విఫలమైంది'));
          draw();
          return;
        }
        if (errEl) errEl.textContent = (out && out.error) || tr('Invalid or expired OTP', 'కోడ్ తప్పు లేదా గడువు ముగిసింది');
        return;
      }
      _pending2fa = null;
      closeM();
      finishStaffLogin(out, out.role);
    } catch (e) {
      if (errEl) errEl.textContent = tr('Network error verifying OTP', 'నెట్‌వర్క్ లోపం');
    }
  });
}

function finishStaffLogin(gateData, role) {
  const verifiedRole = (gateData && (gateData.role === 'f' || gateData.role === 'a')) ? gateData.role : (role === 'f' ? 'f' : (role === 'a' ? 'a' : ''));
  if (!verifiedRole || !gateData || gateData.ok === false) return;
  clearClientAuthCaches();
  markWebUserActiveNow();
  syncGateFromServerResponse({
    allowed: true,
    authenticatedRole: verifiedRole,
    ip: gateData.ip || ''
  });
  if (gateData.staffToken) _staffToken = gateData.staffToken;
  fails = 0;
  attemptLog = [];
  try { localStorage.removeItem('g_pk_fails'); } catch (e) {}
  recordKnownUser({ role: verifiedRole === 'f' ? 'Collector' : 'Admin' });
  setU(verifiedRole === 'f' ? { role: 'f', owner: false } : { role: 'a', owner: true });
  loadServerDB(true);
  draw();
}

const appeal=()=>{
  if(!S.locks||!S.locks[dev])return draw();
  const msg=($('#ap')?.value||'').trim().slice(0,300);
  const who=($('#apWho')?.value||'').trim().slice(0,120);
  if(!msg){toast(tr('Please enter an appeal message','దయచేసి అభ్యర్థన సందేశం వ్రాయండి'));return;}
  S.locks[dev].appeal=msg;
  if(who)S.locks[dev].appealWho=who;
  S.locks[dev].appealTs=Date.now();
  try{localStorage.setItem('g_db',JSON.stringify(S))}catch(e){}
  postLockAction('appeal',{dev,appeal:msg,appealWho:who,appealTs:S.locks[dev].appealTs});
  toast(tr('Appeal sent to Admin','అభ్యర్థన అడ్మిన్‌కు పంపబడింది'));
  draw();
};
const runSecurityWatch=()=>{
  try{
    const n=JSON.parse(localStorage.g_db);
    if(n.blocked&&n.blocked[dev]&&!isStaff()){S=n;fails=0;draw();return;}
    if(U.role==='c'&&((n.blockedPhones&&n.blockedPhones[U.phone])||(n.members||[]).some(x=>x.phone===U.phone&&x.blocked))){S=n;draw();return;}
    if(S.locks&&S.locks[dev]&&(!n.locks||!n.locks[dev])){S=n;fails=0;attemptLog=[];try{localStorage.removeItem('g_pk_fails')}catch(e){}draw();return;}
  }catch(e){}
  if(!isStaff()&&typeof refreshLocks==='function'&&((S.locks&&S.locks[dev])||(S.blocked&&S.blocked[dev]))){
    refreshLocks(true);
  }
};
setInterval(runSecurityWatch,30000);
if(typeof window!=='undefined'&&window.addEventListener){
  window.addEventListener('focus',()=>{if(!isStaff()&&typeof refreshLocks==='function'&&((S.locks&&S.locks[dev])||(S.blocked&&S.blocked[dev])||(window.appNet&&(Date.now()-(window.appNet.lastSyncAt||0)>=30000))))refreshLocks(true);});
  window.addEventListener('pageshow',(ev)=>{
    if(ev&&ev.persisted&&typeof fetch==='function'){
      _serverGate.checked=false;_serverGate.authenticatedRole=null;
      if(window.adminIpGate){window.adminIpGate.checked=false;window.adminIpGate.authenticatedRole=null;}
      if(typeof checkAdminIpGate==='function')checkAdminIpGate(true);
    }
  });
}
if(typeof document!=='undefined'&&document.addEventListener)document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&!isStaff()&&typeof refreshLocks==='function'&&((S.locks&&S.locks[dev])||(S.blocked&&S.blocked[dev])||(window.appNet&&(Date.now()-(window.appNet.lastSyncAt||0)>=30000))))refreshLocks(true);});
const out=async(opts)=>{
  const logoutReason = (opts && opts.reason) || '';
  const wasStaff = typeof isStaff === 'function' && isStaff();
  const wasCust = typeof U !== 'undefined' && U.role === 'c';
  const logoutAuth = typeof getApiAuthPayload === 'function' ? getApiAuthPayload() : {};
  const logoutHdrs = typeof getStaffHeaders === 'function' ? getStaffHeaders({ 'Content-Type': 'application/json' }) : { 'Content-Type': 'application/json' };
  const cTok = typeof getCustomerToken === 'function' ? getCustomerToken() : '';

  _modalLocked=false;
  _ptConsumeInFlight=false;
  _expiredLinkContext=null;
  closeM(true);
  setCustomerToken('');
  _custSessionVerified = (typeof fetch !== 'function');
  _staffToken = '';
  _custAuthHash='';
  _ephemeralEmailSession=false;
  _pending2fa=null;
  _pendingCustOtp=null;
  if(typeof window!=='undefined'){
    if(_gwTimer){clearInterval(_gwTimer);_gwTimer=null;}
    if(_gwPollTimer){clearInterval(_gwPollTimer);_gwPollTimer=null;}
    _gwExpired=false;_gwAwaitingAdmin=false;_gwAppLaunched=false;_gwOrder=null;_lastGwSuccess=null;
    if(window.adminIpGate){
      window.adminIpGate.checked=false;
      window.adminIpGate.authenticatedRole=null;
    }
  }
  clearClientAuthCaches();
  setU({role:null,phone:null});
  try{
    if(typeof sessionStorage!=='undefined'&&typeof sessionStorage.removeItem==='function'){
      sessionStorage.removeItem('g_u');
      sessionStorage.removeItem('g_ctok');
      sessionStorage.removeItem('g_web_last_act');
    }
    if(typeof localStorage!=='undefined'&&typeof localStorage.removeItem==='function'){
      localStorage.removeItem('g_u');
      localStorage.removeItem('g_ctok');
      localStorage.removeItem('g_cust_db');
      localStorage.removeItem('g_web_last_act');
      localStorage.removeItem('g_web_closed_at');
    }
  }catch(e){}
  S = emptyDB();
  S.isDemoAccount = false;
  S.isReadOnlyDemo = false;

  if (typeof safeFetch === 'function') {
    try {
      if (wasStaff) {
        await safeFetch('/api/admin-gate', {
          method: 'POST',
          credentials: 'same-origin',
          headers: logoutHdrs,
          body: JSON.stringify(Object.assign({ action: 'logout' }, logoutAuth))
        });
      } else if (wasCust) {
        await safeFetch('/api/db', {
          method: 'POST',
          credentials: 'same-origin',
          headers: logoutHdrs,
          body: JSON.stringify({ action: 'customer_logout', custToken: cTok })
        });
      }
    } catch (e) {}
  }

  try {
    if (typeof history !== 'undefined' && history.replaceState) {
      history.replaceState(null, '', '/');
    }
  } catch (e) {}
  tab = '';
  try { if (typeof location !== 'undefined' && location.hash) location.hash = ''; } catch (e) {}
  if (typeof loadServerDB === 'function') await loadServerDB(true);
  draw();
  if (logoutReason === 'inactivity' && typeof toast === 'function') {
    setTimeout(() => toast(tr('Signed out automatically after 15 minutes of inactivity.', '15 నిమిషాలు నిష్క్రియంగా ఉండటం వలన ఆటోమేటిక్‌గా లాగౌట్ చేయబడింది.')), 80);
  }
};

/* Native Android app stays persistently signed in (30d/7d); Browsers & Add-to-Home-Screen auto-logout after 15 min idle or on close */
let _lastActivityPingTs = 0;
let _lastWebInteractWriteTs = 0;
if (typeof window !== 'undefined' && typeof document !== 'undefined' && typeof document.addEventListener === 'function' && !window.__idleMonitorBound && typeof safeFetch === 'function') {
  window.__idleMonitorBound = true;
  const pingSessionQuiet = () => {
    if (typeof U === 'undefined' || !U || !U.role) return;
    const minGap = isInstalledNativeApp() ? 25 * 60 * 1000 : 5 * 60 * 1000;
    if ((Date.now() - _lastActivityPingTs) < minGap) return;
    _lastActivityPingTs = Date.now();
    safeFetch('/api/db', {
      method: 'POST',
      credentials: 'same-origin',
      headers: getStaffHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(Object.assign({ action: 'ping_activity' }, getApiAuthPayload()))
    }).catch(() => {});
  };
  const recordWebInteraction = () => {
    if (isInstalledNativeApp()) return;
    const now = Date.now();
    _lastUserInteractTs = now;
    if ((now - _lastWebInteractWriteTs) > 3000) {
      _lastWebInteractWriteTs = now;
      try {
        if (typeof sessionStorage !== 'undefined') sessionStorage.setItem('g_web_last_act', String(now));
        if (typeof localStorage !== 'undefined') localStorage.setItem('g_web_last_act', String(now));
      } catch (e) {}
    }
    if (typeof U !== 'undefined' && U && U.role && (now - _lastActivityPingTs) >= 5 * 60 * 1000) {
      pingSessionQuiet();
    }
  };
  const checkWebIdleExpiry = () => {
    if (isInstalledNativeApp() || _isTestMode) return;
    if (typeof U === 'undefined' || !U || !U.role) return;
    const storedAct = Number(((typeof sessionStorage !== 'undefined' && sessionStorage.getItem('g_web_last_act')) || (typeof localStorage !== 'undefined' && localStorage.getItem('g_web_last_act'))) || 0);
    const effectiveAct = storedAct > 0 ? Math.max(_lastUserInteractTs, storedAct) : _lastUserInteractTs;
    if ((Date.now() - effectiveAct) > WEB_IDLE_TIMEOUT_MS) {
      out({ reason: 'inactivity' });
    }
  };
  ['pointerdown', 'keydown', 'touchstart', 'scroll'].forEach((evt) => {
    document.addEventListener(evt, recordWebInteraction, { passive: true, capture: true });
  });
  setInterval(checkWebIdleExpiry, 30000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      if (isInstalledNativeApp()) {
        pingSessionQuiet();
      } else {
        checkWebIdleExpiry();
      }
    }
  });
  window.addEventListener('pagehide', () => {
    if (!isInstalledNativeApp() && typeof U !== 'undefined' && U && U.role) {
      try { if (typeof localStorage !== 'undefined') localStorage.setItem('g_web_closed_at', String(Date.now())); } catch (e) {}
    }
  });
}

/* Global Enter-Key Form Navigation: move to next field smoothly, submit on last field */
if (typeof window !== 'undefined' && typeof document !== 'undefined' && typeof document.addEventListener === 'function' && !window.__enterNavBound) {
  window.__enterNavBound = true;
  document.addEventListener('keydown', (e) => {
    if (!e || e.key !== 'Enter' || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
    const el = e.target;
    if (!el || !el.tagName) return;
    if (e.defaultPrevented || (typeof el.hasAttribute === 'function' && el.hasAttribute('onkeydown'))) return;
    const tag = String(el.tagName || '').toUpperCase();
    if (tag !== 'INPUT' && tag !== 'SELECT') return;
    const tType = String(el.type || '').toLowerCase();
    if (['checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'hidden'].includes(tType)) return;
    if (el.id && /^(q|mem_q|rem_q|su_q|lg_q|rc_q|fa_q)$/i.test(el.id)) return;
    if (el.id === 'ph' && typeof checkCustomerPhone === 'function') {
      const pv = String(el.value || '').trim();
      if (pv.length === 10) checkCustomerPhone(pv);
    }
    const rowScope = typeof el.closest === 'function' ? el.closest('.item') : null;
    const scope = rowScope || (typeof el.closest === 'function' ? el.closest('#dlg, form, .nf-auth-dock, .card.auth, .card') : null);
    if (!scope) return;
    const rawList = Array.from(scope.querySelectorAll('input, select, textarea'));
    const controls = rawList.filter((c) => {
      if (!c || c.disabled || c.readOnly) return false;
      const ct = String(c.type || '').toLowerCase();
      if (['hidden', 'checkbox', 'radio', 'button', 'submit', 'reset', 'file'].includes(ct)) return false;
      if (typeof c.getClientRects === 'function' && scope.id !== 'dlg' && c.getClientRects().length === 0) return false;
      return true;
    });
    const idx = controls.indexOf(el);
    if (idx >= 0 && idx < controls.length - 1) {
      e.preventDefault();
      const nextEl = controls[idx + 1];
      try { nextEl.focus(); } catch (ex) {}
      try { if (typeof nextEl.scrollIntoView === 'function') nextEl.scrollIntoView({ block: 'nearest' }); } catch (ex) {}
      return;
    }
    const canAutoSubmit = Boolean(rowScope || scope.id === 'dlg' || scope.tagName === 'FORM' || (scope.classList && (scope.classList.contains('nf-auth-dock') || scope.classList.contains('auth'))));
    if (!canAutoSubmit) return;
    const btn = scope.querySelector('button[type="submit"]:not([disabled]), button.gold:not([disabled]), button.pri:not([disabled])')
      || (rowScope ? rowScope.querySelector('button:not([disabled])') : null);
    if (btn && typeof btn.click === 'function') {
      e.preventDefault();
      btn.click();
    }
  });
}

function endEphemeralEmailSessionOnClose() {
  try {
    if (!_ephemeralEmailSession) return;
    const cTok = typeof getCustomerToken === 'function' ? getCustomerToken() : '';
    _ephemeralEmailSession = false;
    setCustomerToken('');
    U = { role: null, phone: null };
    try { sessionStorage.removeItem('g_u'); } catch (e) {}
    try { localStorage.removeItem('g_db'); localStorage.removeItem('g_ctok'); localStorage.removeItem('g_cache'); } catch (e) {}
    if (cTok && typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const payload = JSON.stringify({ action: 'customer_logout', custToken: cTok });
      navigator.sendBeacon('/api/db', new Blob([payload], { type: 'application/json' }));
    }
  } catch (e) {}
}
if (typeof window !== 'undefined' && window.addEventListener && !window.__ephemeralUnloadBound) {
  window.__ephemeralUnloadBound = true;
  window.addEventListener('pagehide', endEphemeralEmailSessionOnClose);
  window.addEventListener('beforeunload', endEphemeralEmailSessionOnClose);
}

function renderLinkExpiryView(opts) {
  const o = opts || {};
  const mode = o.mode === 'reset' ? 'reset' : 'portal';
  const rc = String(o.reasonCode || 'EXPIRED').toUpperCase();
  const sit = o.situation && typeof o.situation === 'object' ? o.situation : { kind: mode };
  _expiredLinkContext = {
    mode,
    ptTok: o.ptTok || '',
    resetTok: o.resetTok || '',
    situation: sit
  };
  const situationLabel = mode === 'reset'
    ? tr('Password Reset Request', 'పాస్‌వర్డ్ రీసెట్ అభ్యర్థన')
    : sit.kind === 'pay'
      ? tr(`Installment Payment (${sit.payAmt ? inr(sit.payAmt) : 'Due Balance'})`, `వాయిదా చెల్లింపు (${sit.payAmt ? inr(sit.payAmt) : 'బకాయి'})`)
      : sit.kind === 'receipt'
        ? tr('Official Digital Receipt & Passbook', 'అధికారిక రసీదు & పాస్‌బుక్')
        : sit.kind === 'helpdesk'
          ? tr('Reminders, Notices & Support', 'రిమైండర్లు & నోటీసులు')
          : tr('Personal Digital Khata Portal', 'మీ వ్యక్తిగత డిజిటల్ ఖాతా');

  const badgeTxt = rc === 'ALREADY_USED'
    ? tr('LINK ALREADY OPENED & EXPIRED', 'లింక్ ఇప్పటికే తెరవబడింది · గడువు ముగిసింది')
    : rc === 'SESSION_CHANGED'
      ? tr('SECURITY UPDATE · LINK INVALIDATED', 'భద్రతా మార్పు · పాత లింక్ రద్దు')
      : rc === 'BLOCKED'
        ? tr('ACCOUNT RESTRICTED', 'ఖాతా నిరోధించబడింది')
        : rc === 'INVALID'
          ? tr('INVALID OR CORRUPTED LINK', 'చెల్లని లేదా తప్పు లింక్')
          : tr('EMAIL LINK EXPIRED', 'ఈమెయిల్ లింక్ గడువు ముగిసింది');

  const headline = mode === 'reset'
    ? tr('Your Password Reset Link Has Expired or Was Already Used', 'మీ పాస్‌వర్డ్ రీసెట్ లింక్ గడువు ముగిసింది లేదా వాడబడింది')
    : rc === 'ALREADY_USED'
      ? tr('This One-Time Email Link Was Opened and Expired', 'ఈ వన్-టైమ్ ఈమెయిల్ లింక్ ఇప్పటికే తెరవబడి గడువు ముగిసింది')
      : tr('This Email Link Has Expired', 'ఈ ఈమెయిల్ లింక్ గడువు ముగిసింది');

  const needsDob = Boolean(mode === 'reset' || !sit || sit.needsDobCheck !== false);
  const canAsk = rc !== 'BLOCKED' && o.canRequestAnother !== false;
  const reqBox = canAsk ? `
    <div style="background:var(--well);border:1px solid var(--line);border-left:4px solid var(--brass);border-radius:8px;padding:16px;text-align:left;margin-top:16px">
      <div style="font-size:11px;font-weight:800;letter-spacing:.7px;text-transform:uppercase;color:var(--brass);margin-bottom:4px">${tr('ASK FOR ANOTHER LINK ACCORDING TO YOUR SITUATION', 'మీ పరిస్థితి ప్రకారం కొత్త లింక్ పొందండి')}</div>
      <div style="font-size:13.5px;margin-bottom:10px"><b>${tr('Situation:', 'విభాగం:')}</b> ${esc(situationLabel)}${sit.maskedEmail ? ` · <span class="mute">${esc(sit.maskedEmail)}</span>` : ''}</div>
      <label for="re_link_ph"><b>${tr('Confirm Your Registered 10-Digit Mobile Number *', 'మీ నమోదైన 10-అంకెల మొబైల్ నంబర్ *')}</b></label>
      <input id="re_link_ph" type="tel" inputmode="numeric" maxlength="10" value="${esc(window.curPhone || '')}" placeholder="9494201305">
      ${needsDob ? `
        <label for="re_link_dob" style="margin-top:8px"><b>${tr('Confirm Your Date of Birth *', 'మీ పుట్టిన తేదీ (DOB) *')}</b></label>
        <input id="re_link_dob" type="date" max="${ist()}">
      ` : ''}
      <div class="err" id="re_link_err" style="margin-top:6px"></div>
      <div id="re_link_ok" style="color:var(--ok);font-size:13px;font-weight:700;margin-top:6px"></div>
      <div class="row" style="margin-top:12px">
        <button type="button" id="re_link_btn" class="gold grow" onclick="submitReplacementLinkRequest()">${mode === 'reset' ? tr('Send Fresh Password Reset Link →', 'కొత్త పాస్‌వర్డ్ రీసెట్ లింక్ పంపు →') : tr('Send Another One-Time Link to My Email →', 'నా ఈమెయిల్‌కు కొత్త లింక్ పంపు →')}</button>
      </div>
    </div>
  ` : '';

  const cardInner = `
    <span class="chip bad-t">${esc(badgeTxt)}</span>
    <h2 style="margin:12px 0 8px">${esc(headline)}</h2>
    <p class="mute" style="line-height:1.55">${esc(o.error || tr('For your safety, one-time email links expire immediately after opening or after their validity window.', 'భద్రత కోసం ఈమెయిల్ లింక్ ఒక్కసారి తెరిచిన వెంటనే లేదా గడువు తర్వాత ముగుస్తుంది.'))}</p>
    ${reqBox}
    <div class="row" style="justify-content:center;margin-top:16px">
      <button type="button" class="ghost" onclick="${o.inModal ? 'closeM(true)' : 'goHomeClean(false)'}">${tr('Sign In Normally →', 'సాధారణంగా లాగిన్ అవ్వండి →')}</button>
    </div>
  `;

  if (o.inModal) {
    openM(`<div style="text-align:center">${cardInner}</div>`);
    return;
  }
  const a = $('#app');
  if (a) {
    a.innerHTML = head(tr('Link Expired', 'లింక్ గడువు ముగిసింది'), '') + `<main><div class="card" style="max-width:560px;margin:28px auto;border-top:4px solid var(--bad);text-align:center;padding:28px 22px">${cardInner}</div></main>`;
  }
}

async function submitReplacementLinkRequest() {
  const ctx = _expiredLinkContext || { mode: 'portal' };
  const phone = ($('#re_link_ph')?.value || '').replace(/\D+/g, '').slice(-10);
  const dobEl = $('#re_link_dob');
  const dob = dobEl ? (dobEl.value || '').trim() : '';
  const errEl = $('#re_link_err');
  const okEl = $('#re_link_ok');
  const btn = $('#re_link_btn');
  if (errEl) errEl.textContent = '';
  if (okEl) okEl.textContent = '';

  if (!/^\d{10}$/.test(phone)) {
    if (errEl) errEl.textContent = tr('Enter your valid 10-digit registered mobile number', 'సరైన 10 అంకెల మొబైల్ నంబర్ నమోదు చేయండి');
    return;
  }
  if (dobEl && !dob) {
    if (errEl) errEl.textContent = tr('Enter your registered Date of Birth', 'మీ పుట్టిన తేదీ నమోదు చేయండి');
    return;
  }
  if (btn) { btn.disabled = true; btn.textContent = tr('Verifying with Server...', 'సర్వర్‌లో తనిఖీ చేస్తోంది...'); }
  try {
    const isReset = ctx.mode === 'reset';
    const res = await safeFetch(isReset ? '/api/db' : '/api/portal-link', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(isReset
        ? { action: 'request_password_reset', phone, dob }
        : { action: 'request_replacement_link', pt: ctx.ptTok || '', phone, dob })
    });
    const out = await safeJson(res);
    if (!res || !res.ok || !out || !out.ok) {
      if (out && out.needsDob && !dobEl) {
        ctx.situation = Object.assign({}, ctx.situation || {}, { needsDobCheck: true });
        renderLinkExpiryView(Object.assign({}, ctx, { error: (out && out.error) || tr('Enter your Date of Birth to verify.', 'ధృవీకరణ కోసం పుట్టిన తేదీ ఇవ్వండి.') }));
        return;
      }
      if (errEl) errEl.textContent = (out && out.error) || tr('Could not send replacement email link', 'కొత్త లింక్ పంపలేకపోయాము');
      return;
    }
    if (!isReset && out.sent === false) {
      if (errEl) errEl.textContent = tr('Server could not deliver the email right now. Please try again shortly or sign in normally.', 'ప్రస్తుతం ఈమెయిల్ పంపడంలో సమస్య ఉంది. కొద్దిసేపటి తర్వాత ప్రయత్నించండి.');
      return;
    }
    const targetMail = out.maskedEmail || 'your email';
    if (okEl) okEl.textContent = tr(`Fresh situational link sent to ${targetMail} ✓ Open it once from Inbox / Spam.`, `కొత్త లింక్ ${targetMail} కు పంపబడింది ✓ ఇన్‌బాక్స్ లేదా స్పామ్‌లో చూడండి.`);
    toast(tr(`New link emailed to ${targetMail} ✓`, `కొత్త లింక్ పంపబడింది ✓`));
  } catch (e) {
    if (errEl) errEl.textContent = tr('Network error requesting fresh link', 'నెట్‌వర్క్ లోపం');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = ctx.mode === 'reset'
        ? tr('Send Fresh Password Reset Link →', 'కొత్త పాస్‌వర్డ్ రీసెట్ లింక్ పంపు →')
        : tr('Send Another One-Time Link to My Email →', 'నా ఈమెయిల్‌కు కొత్త లింక్ పంపు →');
    }
  }
}

function renderDynamicFieldInput(f, curMem) {
  const key = f.key || (f.stdKey ? 'std:' + f.stdKey : 'custom:' + (f.customId || f.id));
  const domId = 'fr_inp_' + key.replace(/[^a-z0-9_]/gi, '_');
  let curVal = '';
  if (curMem) {
    if (f.stdKey === 'email') curVal = curMem.email || '';
    else if (f.stdKey === 'dob') curVal = curMem.dob || '';
    else if (f.stdKey === 'address') curVal = curMem.address || '';
    else if (f.stdKey === 'occupation') curVal = curMem.occupation || '';
    else if (f.stdKey === 'income') curVal = curMem.income || '';
    else if (f.stdKey === 'aadhaarLast4') curVal = curMem.aadhaarLast4 || '';
    else if (f.customId && curMem.customData) curVal = curMem.customData[f.customId] || '';
  }
  const lbl = `${esc(tr(f.label, f.te || f.label))} *`;
  const ph = esc(f.placeholder || '');
  if (f.type === 'select' && Array.isArray(f.options)) {
    return `<div style="margin-top:8px"><label for="${domId}"><b>${lbl}</b></label><select id="${domId}" data-fr-key="${esc(key)}"><option value="">${tr('Select an option...','ఎంచుకోండి...')}</option>${f.options.map(op => `<option value="${esc(op)}" ${curVal === op ? 'selected' : ''}>${esc(op)}</option>`).join('')}</select></div>`;
  }
  if (f.type === 'textarea') {
    return `<div style="margin-top:8px"><label for="${domId}"><b>${lbl}</b></label><textarea id="${domId}" data-fr-key="${esc(key)}" rows="2" placeholder="${ph}">${esc(curVal)}</textarea></div>`;
  }
  const inputType = f.type === 'email' ? 'email' : f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text';
  const maxAttr = f.stdKey === 'dob' ? `max="${ist()}"` : (f.stdKey === 'aadhaarLast4' ? 'maxlength="4"' : '');
  return `<div style="margin-top:8px"><label for="${domId}"><b>${lbl}</b></label><input id="${domId}" data-fr-key="${esc(key)}" type="${inputType}" ${maxAttr} value="${esc(curVal)}" placeholder="${ph}"></div>`;
}

function openPendingFieldRequestModal(reqItem) {
  if (!reqItem || !Array.isArray(reqItem.fields) || !reqItem.fields.length) return;
  const cm = (S.members || []).find(x => x && x.phone === U.phone && !x.arch) || null;
  openM(`
    <div style="border-bottom:2px solid var(--brass);padding-bottom:10px;margin-bottom:12px">
      <span class="chip bad-t">${tr('ADMIN REQUESTED FIELD · REQUIRED', 'అడ్మిన్ అభ్యర్థించిన వివరాలు · తప్పనిసరి')}</span>
      <h3 style="margin:8px 0 4px">${esc(tr(reqItem.title, reqItem.titleTe || reqItem.title))}</h3>
      ${reqItem.reason ? `<p class="mute" style="margin:0;font-size:13px">${esc(reqItem.reason)}</p>` : `<p class="mute" style="margin:0;font-size:13px">${tr('Please fill in the requested details below. This dialog closes automatically after server verification.', 'దయచేసి క్రింది వివరాలను నమోదు చేయండి. సర్వర్ ధృవీకరణ తర్వాత మాత్రమే ఇది మూసివేయబడుతుంది.')}</p>`}
    </div>
    <div id="freq_fields_wrap">
      ${reqItem.fields.map(f => renderDynamicFieldInput(f, cm)).join('')}
    </div>
    <div class="err" id="freq_err" style="margin-top:8px"></div>
    <div class="row" style="margin-top:14px">
      <button type="button" id="freq_sub_btn" class="gold grow" onclick="submitPendingFieldRequest('${esc(reqItem.id)}')">${tr('Submit & Verify Details ✓', 'వివరాలు సమర్పించి ధృవీకరించండి ✓')}</button>
    </div>
  `, { locked: true });
}

async function submitPendingFieldRequest(reqId) {
  const errEl = $('#freq_err');
  const btn = $('#freq_sub_btn');
  if (errEl) errEl.textContent = '';
  const values = {};
  const els = document.querySelectorAll ? document.querySelectorAll('#freq_fields_wrap [data-fr-key]') : [];
  els.forEach((el) => {
    const k = el.getAttribute('data-fr-key');
    if (k) values[k] = String(el.value ?? '').trim();
  });
  if (btn) { btn.disabled = true; btn.textContent = tr('Verifying on Server...', 'సర్వర్‌లో తనిఖీ చేస్తోంది...'); }
  try {
    const res = await safeFetch('/api/db', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({ action: 'submit_field_request', requestId: reqId, values }, getApiAuthPayload()))
    });
    const out = await safeJson(res);
    if (!res || !res.ok || !out || !out.ok || !out.fulfilled) {
      if (errEl) errEl.textContent = (out && out.error) || tr('Please fill all requested fields accurately.', 'దయచేసి అన్ని వివరాలను సరిగ్గా నమోదు చేయండి.');
      return;
    }
    S.pendingFieldRequests = Array.isArray(out.pendingFieldRequests) ? out.pendingFieldRequests : [];
    if (Array.isArray(out.pendingAdminNotices)) S.pendingAdminNotices = out.pendingAdminNotices;
    if (out.member && Array.isArray(S.members)) {
      const tgtM = S.members.find(x => x && (x.id === out.member.id || x.phone === out.member.phone)) || S.members[0];
      if (tgtM) Object.assign(tgtM, out.member);
    }
    try { localStorage.setItem('g_db', JSON.stringify(S)); } catch (e) {}
    closeM(true);
    toast(tr('Requested details verified & saved ✓', 'వివరాలు సర్వర్‌లో సేవ్ చేయబడ్డాయి ✓'));
    draw();
    setTimeout(() => { if (typeof maybeOpenMandatoryPrompts === 'function') maybeOpenMandatoryPrompts(); }, 90);
  } catch (e) {
    if (errEl) errEl.textContent = tr('Network error saving field. Please retry.', 'నెట్‌వర్క్ లోపం. మళ్లీ ప్రయత్నించండి.');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = tr('Submit & Verify Details ✓', 'వివరాలు సమర్పించి ధృవీకరించండి ✓'); }
  }
}

function openPendingAdminNoticeModal(notice) {
  if (!notice || !notice.id) return;
  const toneColor = notice.tone === 'ok' ? 'var(--ok)' : (notice.tone === 'warn' ? 'var(--warn)' : (notice.tone === 'info' ? '#3B82F6' : 'var(--brass)'));
  openM(`
    <div style="border-bottom:2px solid ${toneColor};padding-bottom:10px;margin-bottom:12px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
        <span class="chip" style="border-color:${toneColor};color:${toneColor}">${tr('OFFICIAL ADMIN NOTICE · ACKNOWLEDGE', 'అడ్మిన్ ముఖ్య నోటీసు')}</span>
        ${notice.createdAt ? `<span class="mute" style="font-size:11.5px">${new Date(notice.createdAt).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})}</span>` : ''}
      </div>
      <h3 style="margin:8px 0 0">${esc(tr(notice.title, notice.titleTe || notice.title))}</h3>
    </div>
    <div style="background:var(--well);border:1px solid var(--line);border-left:4px solid ${toneColor};border-radius:6px;padding:14px;font-size:14px;line-height:1.6;white-space:pre-wrap">${esc(tr(notice.message, notice.messageTe || notice.message))}</div>
    <label class="chk" style="margin-top:14px;padding:10px 12px;border-radius:6px;background:var(--well);border:1px solid var(--line-strong);cursor:pointer">
      <input type="checkbox" id="adm_ntc_ack_chk" onchange="if($('#adm_ntc_ack_btn'))$('#adm_ntc_ack_btn').disabled=!this.checked">
      <span><b>${tr('I have read and acknowledge this notice from Gangaya Finance Admin', 'అడ్మిన్ పంపిన ఈ నోటీసును నేను చదివి అంగీకరిస్తున్నాను')}</b></span>
    </label>
    <div class="err" id="adm_ntc_err" style="margin-top:6px"></div>
    <div class="row" style="margin-top:12px">
      <button type="button" id="adm_ntc_ack_btn" class="gold grow" disabled onclick="submitAdminNoticeAck('${esc(notice.id)}')">${tr('Acknowledge & Continue ✓', 'అంగీకరించి కొనసాగండి ✓')}</button>
    </div>
  `, { locked: true });
}

async function submitAdminNoticeAck(noticeId) {
  const chk = $('#adm_ntc_ack_chk');
  const errEl = $('#adm_ntc_err');
  const btn = $('#adm_ntc_ack_btn');
  if (errEl) errEl.textContent = '';
  if (!chk || !chk.checked) {
    if (errEl) errEl.textContent = tr('Please tick the Acknowledge checkbox first.', 'దయచేసి ముందుగా చెక్‌బాక్స్ టిక్ చేయండి.');
    return;
  }
  if (btn) { btn.disabled = true; btn.textContent = tr('Confirming on Server...', 'సర్వర్‌లో నిర్ధారిస్తోంది...'); }
  try {
    const res = await safeFetch('/api/db', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({ action: 'acknowledge_admin_notice', noticeId, acknowledged: true }, getApiAuthPayload()))
    });
    const out = await safeJson(res);
    if (!res || !res.ok || !out || !out.ok || !out.acknowledged) {
      if (errEl) errEl.textContent = (out && out.error) || tr('Server could not confirm acknowledgement. Please retry.', 'నిర్ధారణ విఫలమైంది. మళ్లీ ప్రయత్నించండి.');
      return;
    }
    S.pendingAdminNotices = Array.isArray(out.pendingAdminNotices) ? out.pendingAdminNotices : [];
    if (Array.isArray(out.pendingFieldRequests)) S.pendingFieldRequests = out.pendingFieldRequests;
    try { localStorage.setItem('g_db', JSON.stringify(S)); } catch (e) {}
    closeM(true);
    toast(tr('Notice acknowledged ✓', 'నోటీసు అంగీకరించబడింది ✓'));
    draw();
    setTimeout(() => { if (typeof maybeOpenMandatoryPrompts === 'function') maybeOpenMandatoryPrompts(); }, 90);
  } catch (e) {
    if (errEl) errEl.textContent = tr('Network error confirming notice. Please retry.', 'నెట్‌వర్క్ లోపం. మళ్లీ ప్రయత్నించండి.');
  } finally {
    if (btn) {
      btn.disabled = !(chk && chk.checked);
      btn.textContent = tr('Acknowledge & Continue ✓', 'అంగీకరించి కొనసాగండి ✓');
    }
  }
}

function getEffectivePendingFieldRequests(member) {
  const m = member || ((typeof U !== 'undefined' && U && U.phone && Array.isArray(S.members)) ? S.members.find(x => x && x.phone === U.phone && !x.arch) : null);
  const fReqs = Array.isArray(S.pendingFieldRequests) ? S.pendingFieldRequests.slice() : [];
  if (!m) return fReqs;
  const coveredCustomIds = new Set();
  fReqs.forEach((r) => {
    (r && Array.isArray(r.fields) ? r.fields : []).forEach((f) => {
      if (f && f.customId) coveredCustomIds.add(f.customId);
      else if (f && typeof f.key === 'string' && f.key.startsWith('custom:')) coveredCustomIds.add(f.key.slice(7));
    });
  });
  const cData = (m.customData && typeof m.customData === 'object') ? m.customData : {};
  const missingReqCfs = (Array.isArray(S.customFields) ? S.customFields : [])
    .filter((f) => f && f.active !== false && f.required === true && f.id && !coveredCustomIds.has(f.id))
    .filter((f) => String(cData[f.id] ?? '').trim() === '');
  if (missingReqCfs.length > 0 && !fReqs.some(r => r && r.id === 'req_required_custom_fields')) {
    fReqs.push({
      id: 'req_required_custom_fields',
      title: tr('Required Account Fields Missing', 'తప్పనిసరి ఖాతా వివరాలు అవసరం'),
      titleTe: 'తప్పనిసరి ఖాతా వివరాలు అవసరం',
      reason: tr('Admin marked these field(s) as Required. Until you submit and verify them, portal access remains locked.', 'అడ్మిన్ తప్పనిసరిగా కోరిన ఈ వివరాలను సమర్పించే వరకు పోర్టల్ తెరుచుకోదు.'),
      isRequiredCustomFields: true,
      fields: missingReqCfs.map((f) => ({
        key: 'custom:' + f.id,
        customId: f.id,
        label: f.label,
        te: f.te || f.label,
        type: f.type || 'text',
        placeholder: f.placeholder || '',
        options: Array.isArray(f.options) ? f.options : [],
        required: true
      }))
    });
  }
  return fReqs;
}

function maybeOpenMandatoryPrompts() {
  if (typeof U === 'undefined' || !U || U.role !== 'c' || !_custSessionVerified) return;
  if (_modalLocked || _ptConsumeInFlight) return;
  const dlg = $('#dlg');
  if (dlg && dlg.open) return;
  const cm = (Array.isArray(S.members) ? S.members : []).find(x => x && x.phone === U.phone && !x.arch) || null;
  const fReqs = getEffectivePendingFieldRequests(cm);
  if (fReqs.length > 0) {
    openPendingFieldRequestModal(fReqs[0]);
    return;
  }
  if (typeof fetch !== 'function') return;
  const aNtcs = Array.isArray(S.pendingAdminNotices) ? S.pendingAdminNotices : [];
  if (aNtcs.length > 0) {
    openPendingAdminNoticeModal(aNtcs[0]);
  }
}

function openRequiredFieldsPrompt() {
  if (typeof U === 'undefined' || !U || U.role !== 'c') return;
  const cm = (Array.isArray(S.members) ? S.members : []).find(x => x && x.phone === U.phone && !x.arch) || null;
  const fReqs = getEffectivePendingFieldRequests(cm);
  if (fReqs.length > 0) openPendingFieldRequestModal(fReqs[0]);
}

async function consumeEmailPortalToken(ptTok) {
  if (typeof safeFetch !== 'function' || !ptTok) return;
  _ptConsumeInFlight = true;
  try {
    if (typeof history !== 'undefined' && history.replaceState) {
      history.replaceState(null, '', '/');
    }
  } catch (e) {}
  try {
    const res = await safeFetch('/api/portal-link', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pt: ptTok })
    });
    const outRes = await safeJson(res);
    if (!res || !res.ok || !outRes || !outRes.ok) {
      _ephemeralEmailSession = false;
      renderLinkExpiryView({
        mode: 'portal',
        reasonCode: (outRes && outRes.reasonCode) || (outRes && outRes.used ? 'ALREADY_USED' : 'EXPIRED'),
        canRequestAnother: outRes ? outRes.canRequestAnother : true,
        situation: (outRes && outRes.situation) || { kind: 'portal' },
        error: (outRes && outRes.error) || tr('For your security, email links open once and expire immediately. Request another link below.', 'భద్రత కోసం ఈమెయిల్ లింక్ ఒక్కసారి మాత్రమే పనిచేస్తుంది. క్రింద కొత్త లింక్ అడగండి.'),
        ptTok
      });
      return;
    }

    if (typeof clearClientAuthCaches === 'function') clearClientAuthCaches();
    _ephemeralEmailSession = true;
    _custAuthHash = '';
    setCustomerToken(outRes.custToken, { ephemeral: true });
    _custSessionVerified = true;
    setU({ role: 'c', phone: outRes.phone, secVer: outRes.secVer || 1, ephemeral: true }, { ephemeral: true });
    window.cTab = outRes.targetTab || 'loan';

    await loadServerDB(true);
    draw();
    toast(tr('Private one-time portal opened ✓ Ends automatically on tab close', 'మీ వన్-టైమ్ పోర్టల్ తెరవబడింది ✓ ట్యాబ్ మూసివేసిన వెంటనే సెషన్ ముగుస్తుంది'));

    if (outRes.openPay && outRes.mid && typeof openGatewayM === 'function' && !(Array.isArray(S.pendingFieldRequests) && S.pendingFieldRequests.length) && !(Array.isArray(S.pendingAdminNotices) && S.pendingAdminNotices.length)) {
      setTimeout(() => openGatewayM(outRes.mid, outRes.payAmt || 0), 120);
    } else {
      setTimeout(() => maybeOpenMandatoryPrompts(), 90);
    }
  } catch (e) {
    toast(tr('Network error verifying email link', 'లింక్ తనిఖీ చేయడంలో నెట్‌వర్క్ లోపం'));
    goHomeClean(false);
  } finally {
    _ptConsumeInFlight = false;
  }
}

/* ---------- staff shell ---------- */
const TABS={fa:['Collect','వసూలు'],lg:['Ledger','ఖాతా'],rm:['Reminders','రిమైండర్లు'],nt:['Publish & Email','ప్రచురణ & ఈమెయిల్'],mb:['Members','సభ్యులు'],ac:['Verify','ధృవీకరణ'],fd:['FD / RD Receipts','FD / RD రసీదులు'],nl:['New loans','కొత్త రుణాలు'],rc:['Receipts','రసీదులు'],pn:['Notes & Agreements','నోట్ & ఒప్పందం'],nf:['Notifications','నోటీసులు'],su:['Support','సహాయం'],bg:['Bugs','బగ్‌లు'],st:['Settings','సెట్టింగ్స్'],lk:['Security','భద్రత']};

function getPendingIpRequests() {
  const fromGate = _isTestMode
    ? ((typeof window !== 'undefined' && window.adminIpGate && Array.isArray(window.adminIpGate.pendingIpRequests)) ? window.adminIpGate.pendingIpRequests : [])
    : (Array.isArray(_serverGate.pendingIpRequests) ? _serverGate.pendingIpRequests : []);
  const fromS = Array.isArray(S && S.ipRequests) ? S.ipRequests : [];
  const src = fromGate.length ? fromGate : fromS;
  return src.filter(r => r && r.status === 'pending' && r.ip);
}

function renderPendingIpRequestsBanner() {
  if (typeof U === 'undefined' || U.role !== 'a') return '';
  const reqs = getPendingIpRequests();
  if (!reqs.length) return '';
  return `<div class="card" style="border:1.5px solid var(--brass);border-left:5px solid var(--brass);background:rgba(245,158,11,0.08);padding:14px 16px">
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px">
      <div>
        <span class="chip warn">${reqs.length} ${tr('IP ACCESS REQUEST','IP అనుమతి అభ్యర్థన')}</span>
        <h3 style="margin:6px 0 0;font-size:16px">${tr('Device / Phone Requesting Admin IP Access','అడ్మిన్ యాక్సెస్ కోసం IP అభ్యర్థన')}</h3>
      </div>
      <span class="mute" style="font-size:12px">${tr('Review carefully before accepting','ఆమోదించే ముందు IP తనిఖీ చేయండి')}</span>
    </div>
    ${reqs.map(r => {
      const loc = [r.city, r.region, r.country].filter(Boolean).join(', ');
      return `<div class="item" style="background:var(--card);border:1px solid var(--line);border-radius:6px;padding:10px 12px;margin-top:6px;flex-wrap:wrap;gap:10px">
        <div>
          <b><code>${esc(r.ip)}</code></b>
          ${loc ? `<span class="mute" style="margin-left:6px">· ${esc(loc)}</span>` : ''}
          <div class="mute" style="font-size:11.5px;margin-top:2px">${r.ts ? new Date(r.ts).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : ''}${r.ua ? ' · ' + esc(String(r.ua).slice(0, 60)) : ''}</div>
        </div>
        <div class="row" style="gap:6px">
          <button type="button" class="gold" onclick="manageAdminIp('approve_ip_request','${esc(r.ip)}',{requestId:'${esc(r.id || '')}'})">${tr('Accept & Allow IP ✓','ఆమోదించి చేర్చు ✓')}</button>
          <button type="button" class="ghost" style="color:var(--bad);border-color:var(--bad)" onclick="manageAdminIp('reject_ip_request','${esc(r.ip)}',{requestId:'${esc(r.id || '')}'})">${tr('Reject ✕','తిరస్కరించు ✕')}</button>
        </div>
      </div>`;
    }).join('')}
  </div>`;
}

function pNoteStatus(n) {
  if (!n) return 'draft';
  if (n.status === 'pending_review' || n.status === 'rejected' || n.status === 'approved' || n.status === 'draft') return n.status;
  return n.id ? 'approved' : 'draft';
}
function isPNoteApproved(n) {
  return Boolean(n && n.id && pNoteStatus(n) === 'approved');
}

function getAdminWorkflowSummary() {
  const today = ist();
  const proofs = (S.proofs || []).filter(p => p.status === 'pending' || p.status === 'waiting');
  const depositProofs = (S.depositProofs || []).filter(p => p && p.status === 'pending');
  const depositPayouts = (S.deposits || []).filter(d => d && !isDemoLeakItem(d) && ['closed_early', 'closed_matured', 'closed_premature', 'matured_closed'].includes(d.status) && d.payoutStatus !== 'settled');
  const restructureReqs = (S.restructureReqs || []).filter(r => r && r.status === 'pending');
  const kycSubmitted = Object.entries(S.kyc || {}).filter(([mid, k]) => k && k.status === 'submitted' && !k.redo && mem(mid));
  const loanReqs = (S.reqs || []).filter(r => r.status === 'pending' || r.status === 'waiting');
  const pnotesPending = (S.pnotes || []).filter(n => pNoteStatus(n) === 'pending_review');
  const ms = active();
  const dueToday = ms.filter(m => due(m) > 0 && nextCollectionInfo(m).isToday);
  const overdue = ms.filter(m => isMemberOverdue(m, today));
  const unreadChats = Object.keys(S.chats || {}).filter(k => {
    const msgs = S.chats[k];
    return Array.isArray(msgs) && msgs.some(m => isIncomingChatMsg(m) && !m.seenByAdmin) && mem(k);
  });
  const unreadAdminNotifs = getAdminNotificationsFeed().filter(x => x.unread);
  const openBugs = (S.bugs || []).filter(b => b.status === 'open');
  const locks = Object.keys(S.locks || {});
  const ipRequests = getPendingIpRequests();
  const alertsTotal = unreadChats.length + openBugs.length + locks.length + ipRequests.length;
  const totalUrgent = proofs.length + depositProofs.length + depositPayouts.length + restructureReqs.length + kycSubmitted.length + loanReqs.length + pnotesPending.length + alertsTotal;
  return { today, proofs, depositProofs, depositPayouts, restructureReqs, kycSubmitted, loanReqs, pnotesPending, dueToday, overdue, unreadChats, unreadAdminNotifs, openBugs, locks, ipRequests, alertsTotal, totalUrgent };
}

function renderAdminWorkflowStrip(wf) {
  wf = wf || getAdminWorkflowSummary();
  const verifyCnt = wf.proofs.length + (wf.depositProofs ? wf.depositProofs.length : 0) + wf.kycSubmitted.length;
  const loanCnt = wf.loanReqs.length;
  const pnCnt = wf.pnotesPending.length;
  const remCnt = wf.overdue.length;
  const supTab = wf.locks.length ? 'lk' : wf.openBugs.length ? 'bg' : 'su';
  const supCnt = wf.alertsTotal;
  const steps = [
    { n: 1, tab: 'ac', label: tr('Verify & KYC','ధృవీకరణ & KYC'), cnt: verifyCnt, nextTxt: tr('Verify Proofs / Docs','రుజువులు / KYC చూడండి') },
    { n: 2, tab: 'nl', label: tr('Loan Requests','రుణ అభ్యర్థనలు'), cnt: loanCnt, nextTxt: tr('Review Loan Queue','రుణాలు ఆమోదించండి') },
    { n: 3, tab: 'pn', label: tr('Notes Review','నోట్ పరిశీలన'), cnt: pnCnt, nextTxt: tr('Approve Collector Forms','కలెక్టర్ నోట్స్ చూడు') },
    { n: 4, tab: 'rm', label: tr('Overdue & Route','బకాయి & రిమైండర్లు'), cnt: remCnt, nextTxt: tr('Send Reminders','రిమైండర్లు పంపు'), optional: true },
    { n: 5, tab: supTab, label: tr('Support & Locks','సహాయం & లాక్స్'), cnt: supCnt, nextTxt: tr('Resolve Alerts','సమస్యలు పరిష్కరించు') }
  ];
  const nextStep = steps.find(s => !s.optional && s.cnt > 0) || steps.find(s => s.cnt > 0);
  return `<div class="nf-wf-strip">
    <div class="nf-wf-steps">
      ${steps.map(s => {
        const isOn = tab === s.tab || (s.n === 5 && ['su','bg','lk'].includes(tab));
        const cls = [isOn ? 'on' : '', s.cnt > 0 ? 'has-work' : 'clear'].filter(Boolean).join(' ');
        return `<a href="#${s.tab}" class="nf-wf-step ${cls}" onclick="event.preventDefault();go('${s.tab}')">
          <span class="nf-wf-num">${s.cnt === 0 ? '✓' : s.n}</span>
          <span>${s.label}</span>
          <span class="nf-wf-cnt ${s.cnt === 0 ? 'ok' : ''}">${s.cnt}</span>
        </a>`;
      }).join('')}
    </div>
    <div class="row" style="gap:6px">
      ${nextStep
        ? `<button class="gold" style="padding:6px 12px;font-size:12px" onclick="go('${nextStep.tab}')">${tr('Next:','తర్వాత:')} ${nextStep.nextTxt} (${nextStep.cnt}) →</button>`
        : `<span class="chip ok" style="font-size:11px">✓ ${tr('All Approvals Clear','అన్ని పనులు పూర్తయ్యాయి')}</span>`
      }
    </div>
  </div>`;
}

function tabBadge(t) {
  const wf = getAdminWorkflowSummary();
  if (t === 'nl') {
    const c = wf.loanReqs.length;
    return c > 0 ? `<span class="tab-badge">${c}</span>` : '';
  }
  if (t === 'ac') {
    const c = wf.proofs.length + (wf.depositProofs ? wf.depositProofs.length : 0) + wf.kycSubmitted.length;
    return c > 0 ? `<span class="tab-badge">${c}</span>` : '';
  }
  if (t === 'fd') {
    const c = (wf.depositProofs ? wf.depositProofs.length : 0) + (wf.depositPayouts ? wf.depositPayouts.length : 0);
    return c > 0 ? `<span class="tab-badge warn-badge">${c}</span>` : '';
  }
  if (t === 'rc') {
    const c = (wf.depositProofs ? wf.depositProofs.length : 0) + (wf.depositPayouts ? wf.depositPayouts.length : 0);
    return c > 0 ? `<span class="tab-badge warn-badge">${c}</span>` : '';
  }
  if (t === 'bg') {
    const c = wf.openBugs.length;
    return c > 0 ? `<span class="tab-badge">${c}</span>` : '';
  }
  if (t === 'su') {
    const c = wf.unreadChats.length;
    return c > 0 ? `<span class="tab-badge">${c}</span>` : '';
  }
  if (t === 'nf' && U.role === 'a') {
    const c = (wf.unreadAdminNotifs || []).length;
    return c > 0 ? `<span class="tab-badge">${c}</span>` : '';
  }
  if (t === 'rm') {
    const ms = active();
    const c = ms.filter(m => {
      const v = vil(m.vid);
      return due(m) > 0 && v && (v.day || '').trim().toLowerCase() === dow().toLowerCase();
    }).length;
    return c > 0 ? `<span class="tab-badge mute-badge">${c}</span>` : '';
  }
  if (t === 'lk') {
    const c = wf.locks.length;
    return c > 0 ? `<span class="tab-badge warn-badge">${c}</span>` : '';
  }
  if (t === 'pn' && U.role === 'a') {
    const c = wf.pnotesPending.length;
    return c > 0 ? `<span class="tab-badge">${c}</span>` : '';
  }
  if (t === 'st' && U.role === 'a') {
    const c = (wf.ipRequests || []).length;
    return c > 0 ? `<span class="tab-badge warn-badge">${c}</span>` : '';
  }
  return '';
}

function initialsOf(name){
  const parts=String(name||'G').trim().split(/\s+/).filter(Boolean);
  if(parts.length>=2)return (parts[0][0]+parts[1][0]).toUpperCase();
  return (parts[0]||'G').slice(0,2).toUpperCase();
}

function staff(){
  tab = normalizeTabRoute(tab);
  const adm = U.role === 'a', tabs = adm ? Object.keys(TABS) : COLLECTOR_TABS.slice();
  if (!tab || tab === 'ac=adm') tab = 'fa';
  if (!adm && !COLLECTOR_TABS.includes(tab)) tab = 'fa';
  const validTab = tabs.includes(tab);
  const viewFn = validTab ? {fa:vFa,lg:vLg,nl:vNl,rm:vRm,nt:vNt,mb:vMb,ac:vAc,fd:vFd,rc:vRc,pn:vPn,nf:vNf,su:vSu,bg:vBg,st:vSt,lk:vLk}[tab] : null;

  const lockedDevices = Object.keys(S.locks || {}).length;
  try {
    document.title = 'Gangaya Finance · ' + (adm ? 'Admin' : 'Collector');
  } catch(e) {}

  const lockBanner = (adm && tab !== 'lk' && lockedDevices > 0) ? `
    <div class="card" style="padding:14px 18px;border:1px solid var(--brass);border-left:4px solid var(--brass);background:var(--well);display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:0">
      <div>
        <span class="chip warn" style="margin-right:8px">${tr('Security Alert','భద్రతా హెచ్చరిక')}</span>
        <b>${lockedDevices} ${lockedDevices === 1 ? tr('device is currently locked','పరికరం ప్రస్తుతం లాక్ చేయబడింది') : tr('devices are currently locked','పరికరాలు ప్రస్తుతం లాక్ చేయబడ్డాయి')}</b>
        <span class="mute" style="margin-left:6px;font-size:13px">${tr('due to failed passkey attempts','తప్పు పాస్‌కీ ప్రయత్నాల కారణంగా')}</span>
      </div>
      <button class="gold" onclick="go('lk')">${tr('Review & Unlock','పరిశీలించి అన్‌లాక్ చేయండి')}</button>
    </div>` : '';

  const sideGroups = adm
    ? [
        { label: tr('Operations','రోజువారీ పనులు'), keys: ['fa','lg','rm','nt','nl','ac','fd'] },
        { label: tr('Records & Desk','రికార్డులు & సహాయం'), keys: ['mb','rc','pn','nf','su','bg'] },
        { label: tr('Governance','నిర్వహణ & భద్రత'), keys: ['st','lk'] }
      ]
    : [ { label: tr('Field Operations','ఫీల్డ్ ఆపరేషన్స్'), keys: ['fa','lg','nl','rm','rc','pn'] } ];

  const switchBtn = adm
    ? `<button class="ghost" style="width:100%" onclick="switchCollectorView()">${tr('Collector view','కలెక్టర్ వ్యూ')}</button>`
    : (U.owner ? `<button class="ghost" style="width:100%" onclick="pkGo2()">${tr('Back to Admin','అడ్మిన్‌కు తిరిగి')}</button>` : '');

  const topBtns = `<button class="ghost" onclick="openQuickJumpM()"><svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5L14 14"/></svg> ${tr('Quick Jump','త్వరిత శోధన')}</button>` + (adm ? `<button class="ghost" onclick="switchCollectorView()">${tr('Collector','కలెక్టర్')}</button>` : (U.owner ? `<button class="ghost" onclick="pkGo2()">${tr('Admin','అడ్మిన్')}</button>` : '')) + `<button class="ghost" onclick="out()">${tr('Sign out','సైన్ అవుట్')}</button>`;
  const roleTag = `<span class="chip nf-portal-chip">${adm ? tr('Admin Studio','అడ్మిన్ స్టూడియో') : tr('Collector Hub','కలెక్టర్ హబ్')}</span>`;

  let mainContent = '';
  try {
    mainContent = viewFn ? viewFn() : notFoundView('#' + tab, adm ? 'admin' : 'collector');
  } catch (err) {
    mainContent = `<div class="nf-state-card" style="border-top-color:var(--bad)">
      <span class="chip bad-t">${tr('SECTION ERROR','విభాగ లోపం')}</span>
      <h3 style="margin:10px 0 6px">${tr('Unable to Render This Section','ఈ విభాగాన్ని లోడ్ చేయలేకపోయాము')}</h3>
      <p class="mute">${esc((err && err.message) || String(err))}</p>
      <div class="row" style="margin-top:12px">
        <button class="gold" onclick="go('fa')">${tr('Back to Collections','వసూళ్లకు వెళ్లు')}</button>
        <button class="ghost" onclick="retryCloudSync(true)">${tr('Retry Sync','మళ్లీ సింక్')}</button>
      </div>
    </div>`;
  }

  return head(adm ? tr('Administrator · Executive Panel','అడ్మినిస్ట్రేటర్ · మేనేజ్‌మెంట్') : tr('Field Collector · Village Operations','ఫీల్డ్ కలెక్టర్ · గ్రామ ఆపరేషన్స్'), roleTag + topBtns) + `
    <style>@media(min-width:960px){.nf-mobile-nav.admin-mob{display:none !important}}</style>
    <nav class="nf-mobile-nav admin-mob">${tabs.map(t => `<a href="#${t}" class="${t===tab?'on':''}" tabindex="0" onclick="event.preventDefault();go('${t}')">${tr(...TABS[t])} ${tabBadge(t)}</a>`).join('')}</nav>
    <div class="nf-admin-shell">
      <aside class="nf-sidebar">
        <div>
          <div class="nf-side-brand">
            <div class="nf-side-brand-title">${adm ? 'ADMIN STUDIO' : 'COLLECTOR DESK'}</div>
            <div class="nf-side-brand-sub">${tr('Executive Workspace','నిర్వహణ విభాగం')}</div>
          </div>
          ${sideGroups.map(g => `
            <div class="nf-side-group">${g.label}</div>
            ${g.keys.filter(k=>tabs.includes(k)).map(t => `<a href="#${t}" class="nf-side-item ${t===tab?'on':''}" onclick="event.preventDefault();go('${t}')"><span>${tr(...TABS[t])}</span>${tabBadge(t)}</a>`).join('')}
          `).join('')}
        </div>
        <div class="nf-side-foot">
          ${switchBtn}
          <button class="bad" style="width:100%" onclick="out()">${tr('Sign out','సైన్ అవుట్')}</button>
        </div>
      </aside>
      <div class="nf-admin-main">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;padding-bottom:6px;border-bottom:1px solid var(--line)">
          <div>
            <div style="font-size:11px;font-weight:800;letter-spacing:1px;text-transform:uppercase;color:var(--brass)">${adm ? tr('COMMAND CENTER','కమాండ్ సెంటర్') : tr('VILLAGE OPERATIONS','గ్రామ ఆపరేషన్స్')}</div>
            <h2 style="font-size:26px;margin:2px 0 0">${validTab ? tr(...TABS[tab]) : tr('Page Not Found','పేజీ కనబడలేదు')}</h2>
          </div>
          <div class="mute" style="font-size:12.5px">${VER} · <a class="lk" href="javascript:void(0)" onclick="hardRefreshApp()">${tr('Refresh','రీఫ్రెష్')}</a></div>
        </div>
        ${lockBanner}
        ${adm ? renderPendingIpRequestsBanner() : ''}
        ${adm && tab === 'fa' ? renderAdminDemoControlCard() : ''}
        ${adm && tab === 'fa' ? `<div class="card" style="padding:12px 16px;border-left:4px solid var(--ok);display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:0"><div><span class="chip ok" style="margin-right:6px">${tr('BANKING & SAVINGS DESK','బ్యాంకింగ్ & పొదుపు డెస్క్')}</span><b>${tr('FD/RD Desk & Restructures','FD/RD పొదుపు & రీస్ట్రక్చర్')}</b><span class="mute" style="font-size:12.5px;margin-left:8px">${(S.deposits||[]).length} ${tr('FD/RD accounts','FD/RD ఖాతాలు')} · ${(S.depositProofs||[]).filter(x=>x&&x.status==='pending').length} ${tr('pending deposit proof(s)','పెండింగ్ రుజువులు')} · ${(S.restructureReqs||[]).filter(x=>x&&x.status==='pending').length} ${tr('restructure request(s)','పొడిగింపు అభ్యర్థనలు')}</span></div><div class="row" style="gap:6px"><button class="gold" style="padding:6px 12px;font-size:12px" onclick="go('fd')">${tr('FD / RD Receipts →','FD / RD రసీదులు →')}</button><button class="ghost" style="padding:6px 12px;font-size:12px" onclick="go('ac')">${tr('Verify Desk →','ధృవీకరణ డెస్క్ →')}</button><button class="ghost" style="padding:6px 12px;font-size:12px" onclick="go('nl')">${tr('Apps & Restructures →','పొడిగింపులు →')}</button></div></div>` : ''}
        ${mainContent}
        <p class="ver" style="margin-top:8px">${VER} · <a class="lk" href="#privacy">${tr('Privacy Policy','గోప్యతా విధానం')}</a></p>
      </div>
    </div>
  `;
}
const switchCollectorView=()=>{if(U.role!=='a')return;setU({role:'f',owner:true});if(!COLLECTOR_TABS.includes(tab))go('fa');else draw();};
const pkGo2=()=>{if(typeof fetch==='function'&&getServerStaffRole()!=='a'){toast(tr('Admin authentication required','అడ్మిన్ లాగిన్ అవసరం'));return draw();}setU({role:'a',owner:true});draw();};
const active=()=>S.members.filter(m=>!m.arch);
const prog=m=>{const c=loanCycle(m);if(c.isClosed)return 100;return c.repay>0?Math.min(100,Math.round(c.activePaid/c.repay*100)):0};

function renderAdminHighlightsBanner() {
  if (U.role !== 'a') return '';
  const livePub = (S.announcements || []).filter(a => a && a.active !== false).length;
  const emailReady = active().filter(m => m.email && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(m.email)).length;
  const cfCount = getCustomFields(false).length;
  const needApp = active().filter(m => !m.email || !m.appSubmitted).length;
  return `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,215px),1fr));gap:10px;margin-bottom:2px">
    <div class="card" style="margin:0;padding:12px 14px;border:1px solid rgba(229,9,20,0.45);border-left:4px solid #E50914;background:linear-gradient(135deg,rgba(229,9,20,0.12),var(--card))">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
        <span style="font-size:10.5px;font-weight:800;letter-spacing:.7px;color:#FF6B6B;text-transform:uppercase">${tr('Publish in App','యాప్‌లో ప్రచురణ')}</span>
        <span class="chip ok" style="font-size:10px">${livePub} ${tr('Live','లైవ్')}</span>
      </div>
      <div class="mute" style="font-size:12px;margin:5px 0 8px">${tr('Post notices, schemes or updates for all participants or village.','అన్ని గ్రామాలకు లేదా అందరికీ ముఖ్య నోటీసులు యాప్‌లో ప్రచురించండి.')}</div>
      <button class="gold" style="width:100%;padding:7px 10px;font-size:12px" onclick="window.ntSubTab='publish';go('nt')">${tr('Publish Notice to All →','అందరికీ ప్రచురించండి →')}</button>
    </div>
    <div class="card" style="margin:0;padding:12px 14px;border:1px solid rgba(34,197,94,0.35);border-left:4px solid var(--ok);background:linear-gradient(135deg,rgba(34,197,94,0.10),var(--card))">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
        <span style="font-size:10.5px;font-weight:800;letter-spacing:.7px;color:var(--ok);text-transform:uppercase">${tr('Send Emails & Alerts','ఈమెయిల్స్ & అలర్ట్స్')}</span>
        <span class="chip ok" style="font-size:10px">${emailReady} ${tr('Emails','ఈమెయిల్స్')}</span>
      </div>
      <div class="mute" style="font-size:12px;margin:5px 0 8px">${tr('Filter by village, dues, or all & dispatch official emails.','గ్రామం లేదా బకాయి ఫిల్టర్‌తో అందరికీ ఈమెయిల్స్ పంపండి.')}</div>
      <button class="ghost" style="width:100%;padding:7px 10px;font-size:12px;border-color:var(--ok);color:var(--ok)" onclick="window.ntSubTab='email';go('nt')">${tr('Open Email Center →','ఈమెయిల్ సెంటర్ →')}</button>
    </div>
    <div class="card" style="margin:0;padding:12px 14px;border:1px solid rgba(245,158,11,0.4);border-left:4px solid var(--warn);background:linear-gradient(135deg,rgba(245,158,11,0.10),var(--card))">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
        <span style="font-size:10.5px;font-weight:800;letter-spacing:.7px;color:var(--warn);text-transform:uppercase">${tr('Add Any Custom Field','కొత్త ఫీల్డ్స్ జోడించు')}</span>
        <span class="chip warn" style="font-size:10px">${cfCount} ${tr('Fields','ఫీల్డ్స్')}</span>
      </div>
      <div class="mute" style="font-size:12px;margin:5px 0 8px">${tr('Add custom fields to applications, members & emails dynamically.','దరఖాస్తు & సభ్యుల ఫారానికి కొత్త ఫీల్డ్స్ జోడించండి.')}</div>
      <button class="ghost" style="width:100%;padding:7px 10px;font-size:12px;border-color:var(--warn);color:var(--warn)" onclick="openCustomFieldsManager()">+ ${tr('Add / Manage Fields','ఫీల్డ్స్ జోడించండి')}</button>
    </div>
    <div class="card" style="margin:0;padding:12px 14px;border:1px solid var(--line-strong);border-left:4px solid var(--brass);background:var(--well)">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
        <span style="font-size:10.5px;font-weight:800;letter-spacing:.7px;color:var(--ink);text-transform:uppercase">${tr('Existing Applicants','పాత సభ్యుల అప్‌డేట్')}</span>
        <span class="chip ${needApp > 0 ? 'bad-t' : 'ok'}" style="font-size:10px">${needApp} ${tr('Missing','పెండింగ్')}</span>
      </div>
      <div class="mute" style="font-size:12px;margin:5px 0 8px">${tr('Request existing borrowers missing email/app to submit details.','ఈమెయిల్ లేని సభ్యులను వివరాలు సమర్పించమని కోరండి.')}</div>
      <button class="ghost" style="width:100%;padding:7px 10px;font-size:12px" onclick="${needApp > 0 ? 'askExistingApplicants()' : "go('mb')"}">${needApp > 0 ? tr('Ask Missing Applicants →','పెండింగ్ వారందరినీ అడుగు →') : tr('View Members →','సభ్యులను చూడు →')}</button>
    </div>
    <div class="card" style="margin:0;padding:12px 14px;border:1px solid rgba(245,158,11,0.45);border-left:4px solid var(--brass);background:linear-gradient(135deg,rgba(245,158,11,0.10),var(--card))">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
        <span style="font-size:10.5px;font-weight:800;letter-spacing:.7px;color:var(--brass);text-transform:uppercase">${tr('Payment Agent & Evening Report','పేమెంట్ ఏజెంట్ & సాయంత్రం రిపోర్ట్')}</span>
        <span class="chip ${(S.proofs||[]).some(p=>p.status==='pending')?'warn':'ok'}" style="font-size:10px">${(S.proofs||[]).filter(p=>p.status==='pending').length} ${tr('Pending','పెండింగ్')}</span>
      </div>
      <div class="mute" style="font-size:12px;margin:5px 0 8px">${tr('Auto-verify UPI proofs, credit borrower khatas & email today\'s evening summary (7:00 PM IST).','UPI రుజువులు ధృవీకరించి జమ చేయండి & ఈరోజు సాయంత్రం రిపోర్ట్ పంపండి.')}</div>
      <div class="row" style="gap:6px">
        <button class="gold" style="flex:1;padding:7px 8px;font-size:11.5px" onclick="runPaymentAgentNow(false)">${tr('Run Agent ✓','ఏజెంట్ నడుపు ✓')}</button>
        <button class="ghost" style="flex:1;padding:7px 8px;font-size:11.5px" onclick="sendEveningReportNow(false)">${tr('Evening Report →','సాయంత్రం రిపోర్ట్ →')}</button>
      </div>
    </div>
    <div class="card" style="margin:0;padding:12px 14px;border:1px solid rgba(70,211,105,0.4);border-left:4px solid var(--ok);background:linear-gradient(135deg,rgba(70,211,105,0.09),var(--card))">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
        <span style="font-size:10.5px;font-weight:800;letter-spacing:.7px;color:var(--ok);text-transform:uppercase">${tr('FD/RD Desk & Restructures','FD/RD పొదుపు & రీస్ట్రక్చర్')}</span>
        <span class="chip ${((S.depositProofs||[]).some(p=>p&&p.status==='pending')||(S.restructureReqs||[]).some(r=>r&&r.status==='pending'))?'warn':'ok'}" style="font-size:10px">${(S.depositProofs||[]).filter(p=>p&&p.status==='pending').length + (S.restructureReqs||[]).filter(r=>r&&r.status==='pending').length} ${tr('Queue','క్యూ')}</span>
      </div>
      <div class="mute" style="font-size:12px;margin:5px 0 8px">${tr(`${(S.deposits||[]).length} FD/RD account(s), ${(S.restructureReqs||[]).filter(r=>r&&r.status==='pending').length} restructure request(s), ${getOfflineQueue().length} offline sync item(s).`, `${(S.deposits||[]).length} FD/RD ఖాతాలు, ${(S.restructureReqs||[]).filter(r=>r&&r.status==='pending').length} పొడిగింపు అభ్యర్థనలు.`)}</div>
      <div class="row" style="gap:6px">
        <button class="gold" style="flex:1;padding:7px 8px;font-size:11.5px" onclick="go('ac')">${tr('FD/RD Desk →','FD/RD డెస్క్ →')}</button>
        <button class="ghost" style="flex:1;padding:7px 8px;font-size:11.5px" onclick="go('nl')">${tr('Restructures →','పొడిగింపులు →')}</button>
      </div>
    </div>
  </div>`;
}

function renderAdminActionCenter(wf) {
  if (U.role !== 'a') return '';
  wf = wf || getAdminWorkflowSummary();
  const isOpen = window.admQueueOpen !== false;
  const quickLaunch = `
    <div class="row" style="gap:6px">
      <button class="ghost" style="padding:6px 10px;font-size:12px" onclick="go('nl')">+ ${tr('Disburse Loan','రుణం మంజూరు')}</button>
      <button class="ghost" style="padding:6px 10px;font-size:12px" onclick="addMM()">+ ${tr('Add Member','సభ్యుడిని చేర్చు')}</button>
      <button class="ghost" style="padding:6px 10px;font-size:12px" onclick="go('pn')">${tr('Notes & Agreements','నోట్స్ & ఒప్పందాలు')}</button>
      <button class="ghost" style="padding:6px 10px;font-size:12px" onclick="go('rm')">${tr('Reminders','రిమైండర్లు')} (${wf.dueToday.length}/${wf.overdue.length})</button>
    </div>`;

  if (wf.totalUrgent === 0) {
    return `<div class="card" style="padding:14px 18px;border-left:4px solid var(--ok);display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
        <span class="chip ok">✓ ${tr('Queue Clear','పనులన్నీ క్లియర్')}</span>
        <span class="mute" style="font-size:13px">${tr('No pending UPI proofs, KYC locks, loan requests, Collector forms, or support alerts.', 'పెండింగ్ ధృవీకరణలు, రుణ అభ్యర్థనలు లేదా కలెక్టర్ ఫారాలు లేవు.')}</span>
      </div>
      ${quickLaunch}
    </div>`;
  }

  const cards = [];
  if (wf.depositProofs && wf.depositProofs.length) {
    cards.push(`<div class="nf-wf-qcard" style="border-top:3px solid var(--ok)">
      <div class="nf-wf-qhead"><span>${tr('FD / RD Payment Receipts','FD / RD చెల్లింపు రసీదులు')} (${wf.depositProofs.length})</span><a class="lk" href="#fd" onclick="event.preventDefault();go('fd')">${tr('Open FD/RD Tab','FD/RD ట్యాబ్ చూడు')} →</a></div>
      ${wf.depositProofs.slice(0,3).map(dp => `<div class="nf-wf-qrow">
        <div><b>${esc(nm(mem(dp.mid)))}</b> · <span style="color:var(--ok);font-weight:700">${inr(dp.amt)}</span><div class="mute" style="font-size:11px">${esc(dp.certNo || dp.depositId || '')} · UTR: ${esc(dp.utr || '-')}</div></div>
        <div class="row" style="gap:4px">
          ${(dp.img || dp.hasImg) ? `<button class="ghost" style="padding:4px 8px;font-size:11.5px" onclick="viewDepositProof('${esc(dp.id)}')">${tr('Proof','రుజువు')}</button>` : ''}
          <button class="gold" style="padding:4px 8px;font-size:11.5px" onclick="verifyDepositProofAdmin('${esc(dp.depositId || dp.depId)}','${esc(dp.id)}','verified')">${tr('Verify ✓','ఆమోదించు ✓')}</button>
          <button class="ghost" style="padding:4px 8px;font-size:11.5px;color:var(--bad);border-color:var(--bad)" onclick="verifyDepositProofAdmin('${esc(dp.depositId || dp.depId)}','${esc(dp.id)}','rejected')">✕</button>
        </div>
      </div>`).join('')}
    </div>`);
  }
  if (wf.proofs.length) {
    cards.push(`<div class="nf-wf-qcard" style="border-top:3px solid var(--brass)">
      <div class="nf-wf-qhead"><span>${tr('UPI Payment Proofs','UPI చెల్లింపు రుజువులు')} (${wf.proofs.length})</span><a class="lk" href="#ac" onclick="event.preventDefault();go('ac')">${tr('Open All','అన్నీ చూడు')} →</a></div>
      ${wf.proofs.slice(0,3).map(p => `<div class="nf-wf-qrow">
        <div><b>${esc(nm(mem(p.mid)))}</b> · <span style="color:var(--ok);font-weight:700">${inr(p.amt)}</span><div class="mute" style="font-size:11px">UTR: ${esc(p.utr || '-')} · ${esc(p.d || '')}</div></div>
        <div class="row" style="gap:4px">
          <button class="ghost" style="padding:4px 8px;font-size:11.5px" onclick="viewP('${p.id}')">${tr('Proof','రుజువు')}</button>
          <button class="gold" style="padding:4px 8px;font-size:11.5px" onclick="appP('${p.id}')">${tr('Verify ✓','ఆమోదించు ✓')}</button>
          <button class="ghost" style="padding:4px 8px;font-size:11.5px;color:var(--bad);border-color:var(--bad)" onclick="rejPM('${p.id}')">✕</button>
        </div>
      </div>`).join('')}
    </div>`);
  }
  if (wf.kycSubmitted.length) {
    cards.push(`<div class="nf-wf-qcard" style="border-top:3px solid var(--brass)">
      <div class="nf-wf-qhead"><span>${tr('Aadhaar & Xerox Verify','ఆధార్ & జిరాక్స్ పరిశీలన')} (${wf.kycSubmitted.length})</span><a class="lk" href="#ac" onclick="event.preventDefault();go('ac')">${tr('Open All','అన్నీ చూడు')} →</a></div>
      ${wf.kycSubmitted.slice(0,3).map(([mid, k]) => { const m = mem(mid); return `<div class="nf-wf-qrow">
        <div><b>${esc(nm(m))}</b> · <span class="mute">${esc(m.phone)}</span><div class="mute" style="font-size:11px">${k.xeroxPhoto ? tr('Xerox+Thumb ✓','జిరాక్స్+వేలిముద్ర ✓') : tr('Aadhaar Only','ఆధార్')} ${k.digSign ? '· ' + tr('Signed ✓','సంతకం ✓') : ''}</div></div>
        <div class="row" style="gap:4px">
          <button class="ghost" style="padding:4px 8px;font-size:11.5px" onclick="kycM('${mid}')">${tr('Docs','డాక్స్')}</button>
          <button class="gold" style="padding:4px 8px;font-size:11.5px" onclick="kycR('${mid}','verified')">${tr('Verify & Lock ✓','లాక్ చేయి ✓')}</button>
        </div>
      </div>`; }).join('')}
    </div>`);
  }
  if (wf.loanReqs.length) {
    cards.push(`<div class="nf-wf-qcard" style="border-top:3px solid var(--warn)">
      <div class="nf-wf-qhead"><span>${tr('Loan Approval Queue','రుణ ఆమోద క్యూ')} (${wf.loanReqs.length})</span><a class="lk" href="#nl" onclick="event.preventDefault();go('nl')">${tr('Open All','అన్నీ చూడు')} →</a></div>
      ${wf.loanReqs.slice(0,3).map(p => `<div class="nf-wf-qrow">
        <div><b>${esc(nm(mem(p.mid)))}</b> · <b>${inr(p.amt)}</b><div class="mute" style="font-size:11px">${p.status==='waiting' ? tr('Scheduled: ','నిర్ణయ తేదీ: ')+esc(p.waitTill||'') : tr('Requested by ','అభ్యర్థన: ')+esc(p.by||'Collector')}</div></div>
        <div class="row" style="gap:4px">
          <button class="gold" style="padding:4px 8px;font-size:11.5px" onclick="apvM('${p.id}')">${tr('Disburse','మంజూరు')}</button>
          <button class="ghost" style="padding:4px 8px;font-size:11.5px" onclick="waitM('${p.id}')">${tr('Wait','తేదీ')}</button>
          <button class="ghost" style="padding:4px 8px;font-size:11.5px;color:var(--bad);border-color:var(--bad)" onclick="rejLM('${p.id}')">✕</button>
        </div>
      </div>`).join('')}
    </div>`);
  }
  if (wf.pnotesPending.length) {
    cards.push(`<div class="nf-wf-qcard" style="border-top:3px solid var(--brass)">
      <div class="nf-wf-qhead"><span>${tr('Collector Forms to Review','కలెక్టర్ నోట్లు / ఒప్పందాలు')} (${wf.pnotesPending.length})</span><a class="lk" href="#pn" onclick="event.preventDefault();go('pn')">${tr('Open Desk','డెస్క్ చూడు')} →</a></div>
      ${wf.pnotesPending.slice(0,3).map(n => `<div class="nf-wf-qrow">
        <div><b>${esc(n.bName)}</b> · <b>${inr(n.amt)}</b><div class="mute" style="font-size:11px">${n.docType==='agreement'?tr('Manual Agreement','ఒప్పందం'):tr('Promissory Note','ప్రామిసరీ నోట్')} · ${esc(n.place||'-')}</div></div>
        <div class="row" style="gap:4px">
          <button class="ghost" style="padding:4px 8px;font-size:11.5px" onclick="printPromissoryNoteDoc((S.pnotes||[]).find(x=>x.id==='${n.id}'))">${tr('PDF','PDF')}</button>
          <button class="gold" style="padding:4px 8px;font-size:11.5px" onclick="approvePNote('${n.id}',false)">${tr('Approve ✓','ఆమోదించు ✓')}</button>
          <button class="ghost" style="padding:4px 8px;font-size:11.5px;color:var(--bad);border-color:var(--bad)" onclick="rejectPNotePrompt('${n.id}')">✕</button>
        </div>
      </div>`).join('')}
    </div>`);
  }
  if (wf.alertsTotal) {
    cards.push(`<div class="nf-wf-qcard" style="border-top:3px solid var(--bad)">
      <div class="nf-wf-qhead"><span>${tr('Support, Bugs & Device Locks','సహాయం, బగ్‌లు & భద్రత')} (${wf.alertsTotal})</span></div>
      ${wf.unreadChats.slice(0,2).map(mid => `<div class="nf-wf-qrow">
        <div><b>${esc(nm(mem(mid)))}</b> · <span class="chip warn" style="font-size:10px">${tr('Unread Chat','కొత్త చాట్')}</span></div>
        <button class="gold" style="padding:4px 10px;font-size:11.5px" onclick="window.suM='${mid}';markSupportSeen('${mid}');go('su')">${tr('Reply','సమాధానం')}</button>
      </div>`).join('')}
      ${wf.openBugs.slice(0,2).map(b => `<div class="nf-wf-qrow">
        <div><b>${esc(nm(mem(b.mid)))}</b> · <span class="mute">${esc((b.text||'').slice(0,38))}</span></div>
        <button class="ghost" style="padding:4px 10px;font-size:11.5px" onclick="go('bg')">${tr('Resolve','పరిష్కరించు')}</button>
      </div>`).join('')}
      ${wf.locks.length ? `<div class="nf-wf-qrow">
        <div><span class="chip bad-t">${wf.locks.length} ${tr('Locked Devices','లాక్ పరికరాలు')}</span></div>
        <button class="gold" style="padding:4px 10px;font-size:11.5px" onclick="go('lk')">${tr('Review Locks','పరిశీలించు')}</button>
      </div>` : ''}
      ${(wf.ipRequests || []).slice(0,2).map(r => `<div class="nf-wf-qrow">
        <div><b><code>${esc(r.ip)}</code></b> · <span class="chip warn" style="font-size:10px">${tr('IP Request','IP అభ్యర్థన')}</span></div>
        <div class="row" style="gap:4px"><button class="gold" style="padding:4px 8px;font-size:11px" onclick="manageAdminIp('approve_ip_request','${esc(r.ip)}',{requestId:'${esc(r.id||'')}'})">${tr('Accept ✓','ఆమోదించు ✓')}</button><button class="ghost" style="padding:4px 8px;font-size:11px;color:var(--bad);border-color:var(--bad)" onclick="manageAdminIp('reject_ip_request','${esc(r.ip)}',{requestId:'${esc(r.id||'')}'})">✕</button></div>
      </div>`).join('')}
    </div>`);
  }

  return `<div class="card" style="border-top:3px solid var(--brass);padding:16px 18px">
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
        <span class="chip warn">${wf.totalUrgent} ${tr('Action Required','అడ్మిన్ చర్య అవసరం')}</span>
        <h3 style="margin:0;font-size:17px">${tr('Admin Action Center & Daily Workflow','అడ్మిన్ యాక్షన్ సెంటర్ & రోజువారీ వర్క్‌ఫ్లో')}</h3>
      </div>
      <div class="row" style="gap:6px">
        ${quickLaunch}
        <button class="ghost" style="padding:6px 10px;font-size:12px" onclick="window.admQueueOpen=${!isOpen};draw()">${isOpen ? tr('Minimize','కుదించు') : tr('Expand Queue','విస్తరించు')}</button>
      </div>
    </div>
    ${isOpen ? `<div class="nf-wf-qgrid">${cards.join('')}</div>` : ''}
  </div>`;
}

/* Collect */
function vFa(){const today=ist(),tp=S.txns.filter(t=>t.type==='pay'&&t.d===today),cash=tp.filter(t=>t.mode==='cash').reduce((a,t)=>a+t.amt,0),upi=tp.filter(t=>t.mode==='upi').reduce((a,t)=>a+t.amt,0);
const sel=window.faV||'all';const flt=window.faFlt||'all';
const allBase=active().filter(m=>(sel==='all'||m.vid===sel)&&(!q||(m.name+m.te+m.phone).toLowerCase().includes(q.toLowerCase())));
const paidTodaySet=getDbIndexes().paidTodaySet;
const isTodayRoute=m=>due(m)>0&&nextCollectionInfo(m).isToday;
const isPaidToday=m=>paidTodaySet.has(m.id);
const ms=allBase.filter(m=>{
  if(flt==='today')return isTodayRoute(m);
  if(flt==='unpaid')return due(m)>0&&!isPaidToday(m);
  if(flt==='paid')return isPaidToday(m);
  if(flt==='cleared')return due(m)<=0;
  return true;
});
const paidN=allBase.filter(isPaidToday).length,tot=allBase.reduce((a,m)=>a+Math.max(0,due(m)),0);
const dueTodayN=allBase.filter(isTodayRoute).length,unpaidN=allBase.filter(m=>due(m)>0&&!isPaidToday(m)).length,clearedN=allBase.filter(m=>due(m)<=0).length;
const baseIds=new Set(allBase.map(m=>m.id));
const todayExpectedRs=allBase.filter(isTodayRoute).reduce((a,m)=>a+Math.min(due(m),loanOf(m).inst||0),0);
const todayCollRs=cash+upi;
const routePct=todayExpectedRs>0?Math.min(100,Math.round(todayCollRs/todayExpectedRs*100)):(todayCollRs>0?100:0);
const allRepaySum=(S.txns||[]).filter(t=>t.type==='loan'&&baseIds.has(t.mid)).reduce((a,t)=>a+(t.repay||t.amt||0),0);
const allPaidSum=(S.txns||[]).filter(t=>t.type==='pay'&&baseIds.has(t.mid)).reduce((a,t)=>a+(t.amt||0),0);
const recPct=allRepaySum>0?Math.min(100,Math.round(allPaidSum/allRepaySum*100)):100;
const faPaged=renderListSliceWithPager('fa_members',ms,m=>{const d=due(m),ts=borrowerTrustScore(m),nc=nextCollectionInfo(m),pr=prog(m);return `
  <div class="nf-member-card gf-cv-row">
    <div>
      <div style="display:flex;align-items:center;gap:12px">
        <div class="nf-avatar ${d<=0?'slate':''}">${esc(initialsOf(nm(m)))}</div>
        <div style="flex:1;min-width:0">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            <b style="font-size:15.5px">${esc(nm(m))}</b>
            <span class="chip ${ts.score>=700?'ok':''}" style="font-size:10px">${ts.score} · ${esc(ts.tier)}</span>
            ${d>0&&nc.isToday?`<span class="chip warn" style="font-size:10px">${tr('Due Today','ఈ రోజు గడువు')}</span>`:''}
          </div>
          <div class="mute" style="font-size:12.5px">${esc(vl(vil(m.vid)))} · ${esc(m.phone)}</div>
        </div>
      </div>
      <div style="margin-top:12px;display:flex;justify-content:space-between;align-items:baseline;font-size:13px">
        <span class="mute">${tr('Due Balance','మిగిలిన బకాయి')}</span>
        <b class="amt" style="font-size:20px;color:${d>0?'var(--brass)':'var(--ok)'}">${inr(d)}</b>
      </div>
      <div class="bar"><i style="width:${pr}%"></i></div>
    </div>
    <div class="row" style="justify-content:space-between;padding-top:8px;border-top:1px solid var(--line)">
      <span class="mute" style="font-size:11.5px">${pr}% ${tr('recovered','వసూలైంది')}</span>
      <div class="row">${d<=0?`<span class="chip ok">${!loanOf(m).repay?tr('No loan','రుణం లేదు'):tr('Cleared','పూర్తయింది')}</span>`:`<button onclick="payM('${m.id}','cash')">${tr('Cash','నగదు')}</button><button class="gold" onclick="payM('${m.id}','upi')">UPI</button><button class="ghost" onclick="openOnSiteQrCollectM('${m.id}')" title="${tr('Generate On-Site Collection QR','QR కోడ్ చూపి వసూలు చేయండి')}">${tr('QR Collect','QR వసూలు')}</button>`}</div>
    </div>
  </div>`;},{limit:10});
const _offQ=getOfflineQueue();
const _offBanner=(_offQ.length||(typeof navigator!=='undefined'&&navigator.onLine===false))?`<div class="card" style="border-left:4px solid ${navigator.onLine===false?'var(--bad)':'var(--warn)'};padding:12px 16px;margin-bottom:12px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px"><div><span class="chip ${navigator.onLine===false?'bad-t':'warn'}">${navigator.onLine===false?tr('OFFLINE MODE ACTIVE','ఆఫ్‌లైన్ మోడ్'):tr('OFFLINE QUEUE READY','ఆఫ్‌లైన్ క్యూ సిద్ధం')}</span> <b style="margin-left:6px">${_offQ.length} ${tr('queued field collection(s) waiting to sync','ఆఫ్‌లైన్ వసూళ్లు సర్వర్ సింక్ కోసం ఉన్నాయి')}</b><div class="mute" style="font-size:12px;margin-top:3px">${_offQ.slice(-3).map(x=>esc(x.memberName)+' '+inr(x.amt)+' ('+esc(x.mode)+')').join(' · ')}</div></div><div class="row"><button class="gold" onclick="syncOfflinePaymentQueue(false)" ${_offQ.length?'':'disabled'}>${tr('Sync Offline Queue Now →','ఆఫ్‌లైన్ క్యూ సింక్ చేయండి →')}</button></div></div>`:'';
return `${_offBanner}${renderMemberAutocompleteDatalist()}<div class="kpis"><div class="kpi"><span>${tr('Collected today','ఈ రోజు వసూలు')}</span><b class="amt">${inr(cash+upi)}</b><span style="font-size:12px;margin-top:4px">${tr('Cash','నగదు')} ${inr(cash)} · UPI ${inr(upi)}</span></div>
<div class="kpi"><span>${tr("Today's Route Target",'ఈ రోజు రూట్ లక్ష్యం')}</span><b class="amt" style="color:${routePct>=80?'var(--ok)':'var(--brass)'} !important">${routePct}%</b><div class="bar"><i style="width:${routePct}%"></i></div><span style="font-size:11.5px;margin-top:3px">${inr(todayCollRs)} / ${inr(todayExpectedRs)} (${dueTodayN} ${tr('due today','ఈ రోజు గడువు')})</span></div>
<div class="kpi"><span>${tr('Paid today','ఈ రోజు చెల్లించినవారు')}</span><b class="amt">${paidN} / ${allBase.length}</b><div class="bar"><i style="width:${allBase.length?paidN/allBase.length*100:0}%"></i></div></div>
<div class="kpi"><span>${tr('Village total due','గ్రామ మొత్తం బకాయి')}</span><b class="amt">${inr(tot)}</b></div>
<div class="kpi"><span>${sel==='all'?tr('Portfolio Recovery','మొత్తం రికవరీ'):tr('Village Recovery','గ్రామ రికవరీ')}</span><b class="amt" style="color:var(--ok) !important">${recPct}%</b><span style="font-size:12px;margin-top:4px">${inr(allPaidSum)} / ${inr(allRepaySum)}</span></div></div>
<div class="pills" style="margin:4px 0 0">
  <button class="pill ${flt==='all'?'on':''}" onclick="window.faFlt='all';draw()">${tr('All','అన్నీ')} (${allBase.length})</button>
  <button class="pill ${flt==='today'?'on':''}" onclick="window.faFlt='today';draw()">${tr('Due Today','ఈ రోజు గడువు')} (${dueTodayN})</button>
  <button class="pill ${flt==='unpaid'?'on':''}" onclick="window.faFlt='unpaid';draw()">${tr('Unpaid Active','బకాయి ఉన్నవారు')} (${unpaidN})</button>
  <button class="pill ${flt==='paid'?'on':''}" onclick="window.faFlt='paid';draw()">${tr('Paid Today','ఈ రోజు కట్టినవారు')} ✓ (${paidN})</button>
  <button class="pill ${flt==='cleared'?'on':''}" onclick="window.faFlt='cleared';draw()">${tr('Cleared','పూర్తయినవి')} (${clearedN})</button>
</div>
<div class="row"><select class="grow" onchange="window.faV=this.value;draw()"><option value="all" ${sel==='all'?'selected':''}>${tr('All villages','అన్ని గ్రామాలు')}</option>${S.villages.map(v=>`<option value="${v.id}" ${v.id===sel?'selected':''}>${esc(vl(v))} · ${day(v.day)}</option>`).join('')}</select>
<input class="grow" list="gf_mem_ac" data-live="1" placeholder="${tr('Search member','సభ్యుని వెతకండి')}" value="${esc(q)}" oninput="setSearchQ(this.value)"></div>
<div class="nf-member-grid">${faPaged.html||emptyStateHtml({
  tag: (q||sel!=='all'||flt!=='all') ? tr('NO FILTER MATCHES','ఫిల్టర్ ఫలితాలు లేవు') : tr('NO BORROWERS YET','సభ్యులు లేరు'),
  title: (q||sel!=='all'||flt!=='all') ? tr('No borrowers match this search or filter','ఈ వెతుకులాట లేదా ఫిల్టర్‌కు సరిపోయే సభ్యులు లేరు') : tr('No borrowers added to portfolio yet','పోర్ట్‌ఫోలియోలో ఇంకా సభ్యులు లేరు'),
  desc: (q||sel!=='all'||flt!=='all') ? tr('Clear the search box, switch village to All, or reset collection status pills.','సెర్చ్, గ్రామం లేదా స్టేటస్ ఫిల్టర్‌లను రీసెట్ చేసి మళ్లీ చూడండి.') : tr('Add a member or disburse your first loan to begin field collections.','వసూళ్లు ప్రారంభించడానికి సభ్యుడిని చేర్చండి లేదా కొత్త రుణం మంజూరు చేయండి.'),
  actionsHtml: (q||sel!=='all'||flt!=='all')
    ? `<button class="gold" onclick="resetFaFilters()">${tr('Reset All Filters','అన్ని ఫిల్టర్లు రీసెట్')}</button>`
    : `<button class="gold" onclick="go('nl')">+ ${tr('New Loan','కొత్త రుణం')}</button>`
})}</div>${faPaged.pagerHtml}`}
function payM(id,mode){const m=mem(id),d=due(m);if(d<=0)return toast(tr('Loan already fully cleared','రుణం ఇప్పటికే పూర్తిగా చెల్లించబడింది'));
const wkAmt=Math.min(loanOf(m).inst,d),wk2Amt=Math.min(loanOf(m).inst*2,d);
const lfInfo=computeLateFeeClient(m);
const isNetOff=(typeof navigator!=='undefined'&&navigator.onLine===false);
openM(`<h3>${esc(nm(m))}</h3><p class="mute">${tr('Remaining due','మిగిలిన బకాయి')} ${inr(d)}${lfInfo.lateFee>0?` · <span style="color:var(--warn)">${tr('Overdue','ఆలస్యం')} ${lfInfo.overdueWeeks}w (${tr('Suggested Late Fee','ఆలస్యపు రుసుము')}: ${inr(lfInfo.lateFee)})</span>`:''}</p><label for="amt">${tr('Amount','మొత్తం')}</label><input id="amt" type="number" min="1" max="${d}" value="${wkAmt}"><div class="pills" style="margin:8px 0 4px"><button type="button" class="pill" onclick="document.getElementById('amt').value='${wkAmt}'">${tr('1x Week','1 వారం')} (${inr(wkAmt)})</button>${wk2Amt>wkAmt?`<button type="button" class="pill" onclick="document.getElementById('amt').value='${wk2Amt}'">${tr('2x Weeks','2 వారాలు')} (${inr(wk2Amt)})</button>`:''}${d>wkAmt?`<button type="button" class="pill" onclick="document.getElementById('amt').value='${d}'">${tr('Full Close','పూర్తి క్లోజ్')} (${inr(d)})</button>`:''}</div>
${mode==='upi'?`<label for="utr">${tr('UTR (optional, 12 digits)','UTR (ఐచ్ఛికం, 12 అంకెలు)')}</label><input id="utr" maxlength="12" inputmode="numeric">`:''}
<label class="chk" style="margin-top:8px"><input type="checkbox" id="pay_offline_chk" ${isNetOff?'checked':''}><span>${tr('Save to Offline Queue if signal is weak (auto-syncs when online)','ఇంటర్నెట్ లేకపోతే ఆఫ్‌లైన్ క్యూలో సేవ్ చేయి (ఆన్‌లైన్ రాగానే సింక్ అవుతుంది)')}</span></label>
<div class="err" id="pe"></div>
<div class="row" style="margin-top:10px"><button class="ghost" onclick="closeM()">${tr('Cancel','రద్దు')}</button><button type="button" id="save_pay_btn" class="gold grow" onclick="savePay('${id}','${mode}')">${isNetOff?tr('Save Offline Receipt','ఆఫ్‌లైన్‌లో సేవ్ చేయి'):tr('Record payment','చెల్లింపు నమోదు')}</button></div>`)}
async function savePay(id,mode){
  const m=mem(id),amtVal=$('#amt')?.value,utrVal=($('#utr')?.value||'').trim();
  const forceOffline=Boolean($('#pay_offline_chk')?.checked)||(typeof navigator!=='undefined'&&navigator.onLine===false);
  const e=m?chk(m,amtVal,utrVal):'Unknown member';
  if(e)return $('#pe').textContent=e;
  if(!['cash','upi'].includes(mode))return $('#pe').textContent='Invalid mode';
  if(forceOffline){
    queueOfflinePayment(id,amtVal,mode,utrVal);
    closeM();chime();
    toast(tr('Saved to Offline Collection Queue — will sync automatically when online ✓','ఆఫ్‌లైన్ క్యూలో సేవ్ అయింది — ఇంటర్నెట్ రాగానే సర్వర్‌కు చేరుతుంది ✓'));
    draw();return;
  }
  const btn=$('#save_pay_btn');
  if(_nativeFetch||typeof fetch==='function'){
    if(btn){btn.disabled=true;btn.textContent=tr('Recording payment & issuing receipt...','చెల్లింపు నమోదు & రసీదు జారీ చేస్తోంది...');}
    try{
      const rcptNo='RCPT'+String(Date.now()).slice(-6);
      const res=await safeFetch('/api/db',{
        method:'POST',
        credentials:'same-origin',
        headers:getStaffHeaders({'Content-Type':'application/json'}),
        body:JSON.stringify(Object.assign({
          action:'record_payment',
          mid:id,
          amt:Number(amtVal),
          mode,
          utr:utrVal,
          receiptId:rcptNo,
          sendEmail:true
        },getApiAuthPayload()))
      });
      const out=res?await res.json().catch(()=>null):null;
      if(!res||!res.ok||!out||!out.ok){
        if(btn){btn.disabled=false;btn.textContent=tr('Record payment','చెల్లింపు నమోదు');}
        return $('#pe').textContent=(out&&out.error)||tr('Could not record payment — please retry.','చెల్లింపు నమోదు విఫలమైంది — మళ్లీ ప్రయత్నించండి.');
      }
      if(!S.txns.some(x=>x&&x.id===out.txn.id))S.txns.push(out.txn);
      if(!S.rcpts.some(x=>x&&x.id===out.rcpt.id))S.rcpts.push(out.rcpt);
      if(out._rev)S._rev=Number(out._rev);
      if(typeof window!=='undefined'){
        window.__lastRcptId=out.rcpt.id;
        window.__lastLocalMutationTs=Date.now();
        if(window.appNet){window.appNet.syncPending=false;window.appNet.saveError=null;window.appNet.online=true;window.appNet.lastSyncAt=Date.now();}
      }
      try{localStorage.setItem('g_db',JSON.stringify(S))}catch(ex){}
      closeM();chime();
      setTimeout(()=>showR(out.rcpt.id),0);
      toast(tr('Payment recorded & receipt emailed ✓','చెల్లింపు నమోదైంది & రసీదు పంపబడింది ✓'));
      draw();
      return;
    }catch(netErr){
      queueOfflinePayment(id,amtVal,mode,utrVal);
      closeM();chime();
      toast(tr('Network unreachable — payment queued offline & will auto-sync ✓','ఇంటర్నెట్ లేదు — ఆఫ్‌లైన్ క్యూలో సేవ్ అయింది ✓'));
      draw();
      return;
    }
  }
  const err=rec(id,amtVal,mode,utrVal,U.role==='a'?'Admin':'Collector');
  if(err)return $('#pe').textContent=err;
  closeM();chime();setTimeout(()=>showR(S.rcpts[S.rcpts.length-1].id),0);toast(tr('Payment recorded','చెల్లింపు నమోదైంది'));draw();
}
function openOnSiteQrCollectM(id){
  const m=mem(id);if(!m)return;
  const d=due(m);if(d<=0)return toast(tr('Loan already fully cleared','రుణం ఇప్పటికే పూర్తిగా చెల్లించబడింది'));
  const l=loanOf(m);const wk=Math.min(l.inst||d,d);
  const upi=getUpiId();const firm=(S.settings&&S.settings.firm)||'Gangaya Finance';
  const upiStr=`upi://pay?pa=${encodeURIComponent(upi)}&pn=${encodeURIComponent(firm)}&am=${wk}&cu=INR&tn=${encodeURIComponent('Khata '+nm(m))}`;
  openM(`
    <span class="chip ok">${tr('ON-SITE QR COLLECTION · INSTANT RECEIPT','నేరుగా QR వసూలు · తక్షణ రసీదు')}</span>
    <h3 style="margin:8px 0 4px">${esc(nm(m))} · ${inr(d)} ${tr('due','బకాయి')}</h3>
    <p class="mute" style="font-size:12.5px;margin-bottom:10px">${tr('Have borrower scan this dynamic QR code on-site, then verify SMS alert & tap Record Paid below.','సభ్యుడికి ఈ QR చూపించి స్కాన్ చేయమని చెప్పండి, తర్వాత కింద చెల్లింపు నమోదు చేయండి.')}</p>
    <div style="text-align:center;background:var(--well);border:1px solid var(--line);border-radius:8px;padding:14px">
      <div id="qr_col_box" class="nf-qr-wrap">${buildQrSvg(upiStr,170)}</div>
      <div style="margin-top:8px;font-weight:800;color:var(--brass)" id="qr_col_txt">${inr(wk)} → ${esc(upi)}</div>
    </div>
    <label for="amt" style="margin-top:10px">${tr('Collection Amount (₹)','వసూలు మొత్తం (₹)')}</label>
    <input id="amt" type="number" min="1" max="${d}" value="${wk}" oninput="(function(v){var val=Math.max(1,Number(v||0));var u='upi://pay?pa=${encodeURIComponent(upi)}&pn=${encodeURIComponent(firm)}&am='+val+'&cu=INR&tn=${encodeURIComponent('Khata '+nm(m))}';var b=document.getElementById('qr_col_box');if(b)b.innerHTML=buildQrSvg(u,170);var t=document.getElementById('qr_col_txt');if(t)t.textContent=inr(val)+' → '+${JSON.stringify(upi)};})(this.value)">
    <label for="utr">${tr('UPI Ref / UTR (optional 12 digits)','UPI Ref / UTR (ఐచ్ఛికం 12 అంకెలు)')}</label>
    <input id="utr" maxlength="12" inputmode="numeric" placeholder="Optional 12-digit UTR">
    <div class="err" id="pe"></div>
    <div class="row" style="margin-top:12px">
      <button type="button" class="ghost" onclick="closeM()">${tr('Cancel','రద్దు')}</button>
      <button type="button" id="save_pay_btn" class="gold grow" onclick="savePay('${m.id}','upi')">${tr('Mark Paid via On-Site QR & Issue Receipt ✓','QR చెల్లింపు నమోదు & రసీదు జారీ ✓')}</button>
    </div>
  `);
}


/* ---------- Monthly Microfinance Tracking & Analytics ---------- */
window.lgView = window.lgView || 'members';
window.selMonth = window.selMonth || '';

function renderMonthlyTracking() {
  const currentMonth = ist().slice(0, 7);
  const selMonth = window.selMonth || currentMonth;

  // Extract all distinct months
  const allMonths = [...new Set([
    currentMonth,
    ...S.txns.map(t => (t.d || '').slice(0, 7)).filter(m => /^\d{4}-\d{2}$/.test(m))
  ])].sort().reverse();

  const mTxns = S.txns.filter(t => (t.d || '').startsWith(selMonth));
  const mPay = mTxns.filter(t => t.type === 'pay');
  const mLoan = mTxns.filter(t => t.type === 'loan');

  const cash = mPay.filter(t => t.mode === 'cash').reduce((a, t) => a + t.amt, 0);
  const upi = mPay.filter(t => t.mode === 'upi').reduce((a, t) => a + t.amt, 0);
  const totCollected = cash + upi;
  const totDisbursed = mLoan.reduce((a, t) => a + t.amt, 0);
  const netFlow = totCollected - totDisbursed;

  const vStats = S.villages.map(v => {
    const vMembers = S.members.filter(m => m.vid === v.id).map(m => m.id);
    const vColl = mPay.filter(t => vMembers.includes(t.mid)).reduce((a, t) => a + t.amt, 0);
    const vDisb = mLoan.filter(t => vMembers.includes(t.mid)).reduce((a, t) => a + t.amt, 0);
    return { name: vl(v), coll: vColl, disb: vDisb };
  }).sort((a, b) => b.coll - a.coll);

  const [yr, mo] = selMonth.split('-');
  const monthNames = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  const monthName = monthNames[parseInt(mo, 10) - 1] + ' ' + yr;

  return `
    <div class="card" style="border-top:3px solid var(--brass)">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">
        <div>
          <h2 style="font-size:22px">${tr('Monthly Microfinance Performance & Tracking', 'నెలవారీ మైక్రోఫైనాన్స్ ట్రాకింగ్ & నివేదికలు')}</h2>
          <p class="mute">${tr('Comprehensive monthly collections, disbursements, and village recovery audit.', 'నెలవారీ వసూళ్లు, మంజూరు చేసిన రుణాలు మరియు రికవరీ వివరాలు.')}</p>
        </div>
        <div class="row">
          <label style="margin:0;font-size:13px;font-weight:700">${tr('Select Month', 'నెల ఎంచుకోండి')}:</label>
          <select style="font-weight:700" onchange="window.selMonth=this.value;draw()">
            ${allMonths.map(m => {
              const [y, mm] = m.split('-');
              const nm = monthNames[parseInt(mm, 10) - 1] + ' ' + y;
              return `<option value="${m}" ${m === selMonth ? 'selected' : ''}>${nm}</option>`;
            }).join('')}
          </select>
        </div>
      </div>

      <div class="kpis" style="margin-top:16px">
        <div class="kpi">
          <span>${tr('Total Collected in', 'మొత్తం వసూలు')} ${monthName}</span>
          <b class="amt" style="color:var(--ok) !important">${inr(totCollected)}</b>
          <small class="mute">${tr('Cash', 'నగదు')}: ${inr(cash)} · UPI: ${inr(upi)}</small>
        </div>
        <div class="kpi">
          <span>${tr('Disbursed in', 'మంజూరు చేసిన రుణాలు')} ${monthName}</span>
          <b class="amt">${inr(totDisbursed)}</b>
          <small class="mute">${mLoan.length} ${tr('new loans issued', 'కొత్త రుణాలు')}</small>
        </div>
        <div class="kpi">
          <span>${tr('Net Cash Flow', 'నికర నగదు ప్రవాహం')}</span>
          <b class="amt" style="color:${netFlow >= 0 ? 'var(--ok)' : 'var(--bad)'} !important">${netFlow >= 0 ? '+' : ''}${inr(netFlow)}</b>
          <small class="mute">${mPay.length} ${tr('installments collected', 'వాయిదాలు')}</small>
        </div>
      </div>

      <div style="margin-top:20px">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px">
          <h3 style="font-size:16px;margin:0">${tr('Village-wise Collection Breakdown for', 'గ్రామాల వారీగా వసూళ్ల వివరాలు')} ${monthName}</h3>
          <button class="ghost" onclick="printMonthlyTable('${esc(monthName)}')">${tr('Print Monthly Report (PDF)','నెలవారీ నివేదిక ప్రింట్')}</button>
        </div>
        <div id="nfMonthlyTableWrap" style="overflow-x:auto">
        <table style="width:100%;min-width:520px;border-collapse:collapse;font-size:13px">
          <thead>
            <tr style="background:#141414;color:#fff">
              <th style="padding:10px;text-align:left">${tr('Village / Center', 'గ్రామం / కేంద్రం')}</th>
              <th style="padding:10px;text-align:right">${tr('Disbursed (₹)', 'మంజూరు (₹)')}</th>
              <th style="padding:10px;text-align:right">${tr('Collected (₹)', 'వసూలు (₹)')}</th>
              <th style="padding:10px;text-align:right">${tr('Ratio', 'శాతం')}</th>
              <th style="padding:10px;text-align:right">${tr('Net Status', 'స్థితి')}</th>
            </tr>
          </thead>
          <tbody>
            ${vStats.map(v => `
              <tr>
                <td style="padding:10px;border-bottom:1px solid var(--line)"><b>${esc(v.name)}</b></td>
                <td style="padding:10px;border-bottom:1px solid var(--line);text-align:right">${inr(v.disb)}</td>
                <td style="padding:10px;border-bottom:1px solid var(--line);text-align:right;font-weight:700;color:var(--ok)">${inr(v.coll)}</td>
                <td style="padding:10px;border-bottom:1px solid var(--line);text-align:right">${v.disb>0?Math.round(v.coll/v.disb*100)+'%':'—'}</td>
                <td style="padding:10px;border-bottom:1px solid var(--line);text-align:right">
                  <span class="chip ${v.coll > 0 ? 'ok' : 'warn'}">${v.coll > 0 ? tr('Active', 'యాక్టివ్') : tr('No Collections', 'వసూలు లేదు')}</span>
                </td>
              </tr>
            `).join('') || `<tr><td colspan="5" style="text-align:center;padding:16px;color:var(--mute)">${tr('No village data recorded.', 'డేటా లేదు.')}</td></tr>`}
          </tbody>
        </table>
        </div>
      </div>
    </div>
  `;
}
function printMonthlyTable(monthLabel){
  const w=document.getElementById('nfMonthlyTableWrap');
  if(!w)return;
  const firm=(S.settings&&S.settings.firm)?S.settings.firm:'Gangaya Finance';
  const monthKey = ist().slice(0, 7);
  const qrFooter = buildDocQrFooterHtml('vd-report-' + encodeURIComponent(monthKey), tr('Live Portfolio Report Verification', 'నిజ-సమయ నెలవారీ నివేదిక ధృవీకరణ'), tr('Scan QR to check latest live collection & balance totals', 'తాజా వసూళ్లు & నిల్వ వివరాలకు స్కాన్ చేయండి'), 'Report #' + monthKey);
  const body=`<div style="font-family:Arial,sans-serif;padding:24px;color:#111">
    <div style="border-bottom:2px solid #111;padding-bottom:10px;margin-bottom:16px">
      <div style="font-size:11px;text-transform:uppercase;letter-spacing:1px;color:#555">${esc(firm)} · Monthly Village Collection Report</div>
      <h2 style="margin:4px 0 0;font-size:20px">${esc(monthLabel||'Monthly Report')}</h2>
      <div style="font-size:12px;color:#666;margin-top:4px">Generated on ${esc(ist())}</div>
    </div>
    ${w.innerHTML}
    <div style="display:flex;justify-content:space-between;align-items:flex-end;flex-wrap:wrap;gap:12px;margin-top:22px;padding-top:14px;border-top:1px dashed #cccccc">
      ${qrFooter}
      <div class="seal-box"><div style="font-size:10px;font-weight:800;letter-spacing:1px;color:#E50914">GANGAYA FINANCE</div><div style="font-size:12px;font-weight:800;color:#141414;margin:4px 0">LEDGER REPORT</div><div style="font-size:9px;color:#525252">Live Cloud Verified</div></div>
    </div>
  </div>`;
  printIsolatedDoc('Monthly-Report-' + String(monthLabel || '').replace(/\s+/g, '-'), body);
}

/* Ledger */
function exportPortfolioCSV() {
  const rows = ['Name,Village,Phone,Given_INR,Repayable_INR,Paid_INR,Due_INR,Trust_Score,Tier,Unlocked_Limit_INR'];
  active().forEach(m => {
    const l = loanOf(m), p = paidOf(m), d = due(m), ts = borrowerTrustScore(m);
    rows.push([nm(m), vl(vil(m.vid)), m.phone, l.amt || 0, l.repay || 0, p || 0, d || 0, ts.score, ts.tier, ts.limit].map(x => `"${String(x).replace(/"/g,'""')}"`).join(','));
  });
  try {
    const blob = new Blob([rows.join('\n') + `\n"Live Verification Scanner","https://gangaya-money-lending.vercel.app/#vd-passbook-${encodeURIComponent(m.id)}","","","",""`], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `Gangaya_Portfolio_${ist()}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast(tr('Portfolio CSV exported!','పోర్ట్‌ఫోలియో CSV డౌన్‌లోడ్ అయింది!'));
  } catch (e) {}
}

function vLg(){
  const view = window.lgView || 'members';
  const ms = active().filter(m => !q || (m.name + m.te + m.phone).toLowerCase().includes(q.toLowerCase()));

  const subNav = `
    <div class="row" style="justify-content:space-between;margin-bottom:4px">
      <div class="row">
        <button class="pill ${view==='members'?'on':''}" onclick="window.lgView='members';draw()">${tr('Member Khata Ledger','సభ్యుల ఖాతా లెడ్జర్')}</button>
        <button class="pill ${view==='monthly'?'on':''}" onclick="window.lgView='monthly';draw()">${tr('Monthly Tracking & Analytics','నెలవారీ ట్రాకింగ్ & నివేదికలు')}</button>
      </div>
      <button class="ghost" onclick="exportPortfolioCSV()">↓ ${tr('Export Portfolio CSV','CSV డౌన్‌లోడ్')}</button>
    </div>
  `;

  if (view === 'monthly') {
    return subNav + renderMonthlyTracking();
  }

  const todayLg = ist();
  const curQInfo = getIstQuarterInfo(todayLg);
  const allActive = active();
  const hCleared = allActive.filter(m => due(m) <= 0).length;
  const hOverdue = allActive.filter(m => isMemberOverdue(m, todayLg)).length;
  const hOnTrack = Math.max(0, allActive.length - hCleared - hOverdue);
  const qUrgCount = (S.reqs || []).filter(r => r && (r.isUrgent || r.kind === 'urgency') && r.quarterKey === curQInfo.key && r.status !== 'rejected').length;

  return subNav + `
    <div class="card" style="padding:12px 14px;margin-bottom:10px">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
        <b style="font-size:13px">${tr('Portfolio Health & Risk Pulse','పోర్ట్‌ఫోలియో ఆరోగ్య స్థితి')}</b>
        <div class="row" style="gap:6px">
          <span class="chip ok" style="font-size:11px">${tr('On-Track','సరైన ట్రాక్')}: ${hOnTrack}</span>
          <span class="chip ${hOverdue>0?'bad-t':'ok'}" style="font-size:11px">${tr('Overdue 7d+','7రో+ బకాయి')}: ${hOverdue}</span>
          <span class="chip" style="font-size:11px">${tr('Cleared','పూర్తయినవి')}: ${hCleared}</span>
          <span class="chip ${qUrgCount>0?'warn':''}" style="font-size:11px">${esc(curQInfo.key)} ${tr('Urgency Used','అత్యవసర రుణాలు')}: ${qUrgCount}</span>
        </div>
      </div>
    </div>
    ${renderMemberAutocompleteDatalist()}
    <div class="row"><input class="grow" list="gf_mem_ac" data-live="1" placeholder="${tr('Search member','సభ్యుని వెతకండి')}" value="${esc(q)}" oninput="setSearchQ(this.value)"></div>
    ${(()=>{const lgPaged=renderListSliceWithPager('lg_members',ms,m=>{
      const l=loanOf(m),p=paidOf(m),d=due(m),ts=borrowerTrustScore(m),pr=prog(m);
      return `<div class="nf-member-card gf-cv-row">
        <div>
          <div style="display:flex;align-items:center;gap:12px">
            <div class="nf-avatar ${d<=0?'slate':''}">${esc(initialsOf(nm(m)))}</div>
            <div style="flex:1;min-width:0">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                <b>${esc(nm(m))}</b>
                <span class="chip ${ts.score>=700?'ok':''}" style="font-size:10px">${tr('Trust','ట్రస్ట్')} ${ts.score} · ${esc(ts.tier)}</span>
              </div>
              <div class="mute" style="font-size:12px">${esc(vl(vil(m.vid)))} · ${esc(m.phone)}</div>
            </div>
          </div>
          <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:12px;background:var(--well);padding:10px;border-radius:4px;font-size:12px">
            <div><span class="mute">${tr('Given','ఇచ్చినది')}</span><div><b>${inr(l.amt)}</b></div></div>
            <div><span class="mute">${tr('Paid','చెల్లించినది')}</span><div><b style="color:var(--ok)">${inr(p)}</b></div></div>
            <div><span class="mute">${tr('Due','బకాయి')}</span><div><b style="color:${d>0?'var(--brass)':'var(--ok)'}">${inr(d)}</b></div></div>
          </div>
          <div class="bar"><i style="width:${pr}%"></i></div>
        </div>
        <div class="row" style="padding-top:8px;border-top:1px solid var(--line)">
          ${l.repay > 0 ? `<button class="ghost" onclick="editLoanM('${m.id}')">${tr('Edit Loan','రుణం సవరించు')}</button>` : ''}
          ${d <= 0 && (l.repay > 0 || ts.closedLoans > 0) ? `<button class="ghost" style="color:var(--ok);border-color:var(--ok)" onclick="printNocDoc(mem('${m.id}'))">NOC</button>` : ''}
          <button class="ghost" onclick="histM('${m.id}')">${tr('History','చరిత్ర')}</button>
          <button class="gold grow" onclick="openPassbookM('${m.id}')">${tr('Passbook','పాస్‌బుక్')}</button>
        </div>
      </div>`;
    },{limit:10});return `<div class="nf-member-grid">${lgPaged.html||emptyStateHtml({
      tag: q ? tr('NO LEDGER MATCHES','లెడ్జర్ ఫలితాలు లేవు') : tr('EMPTY LEDGER','లెడ్జర్ ఖాళీగా ఉంది'),
      title: q ? tr('No member khata matches your search','మీ వెతుకులాటకు సరిపోయే ఖాతా లేదు') : tr('No member accounts in ledger yet','లెడ్జర్‌లో ఇంకా సభ్యుల ఖాతాలు లేవు'),
      desc: q ? tr('Clear the search input to view all active member khata ledgers.','అన్ని సభ్యుల ఖాతాలను చూడటానికి సెర్చ్ క్లియర్ చేయండి.') : tr('Add members and disburse loans to build your khata ledger.','ఖాతా లెడ్జర్ కోసం సభ్యులను చేర్చండి మరియు రుణాలు ఇవ్వండి.'),
      actionsHtml: q ? `<button class="gold" onclick="setSearchQ('')">${tr('Clear Search','వెతుకులాట క్లియర్')}</button>` : `<button class="gold" onclick="go('mb')">${tr('Go to Members','సభ్యులకు వెళ్లు')}</button>`
    })}</div>${lgPaged.pagerHtml}`;})()}
  `;
}
function histM(id){const m=mem(id),T=S.txns.filter(t=>t.mid===id).reverse();
openM(`<h3>${esc(nm(m))}</h3><p class="mute">${esc(vl(vil(m.vid)))} · ${esc(m.phone)}</p>
<div style="max-height:360px;overflow:auto">${T.map(t=>`<div class="item"><div><b>${t.type==='loan'?tr('Loan disbursed','రుణం మంజూరు'):tr('Payment','చెల్లింపు')}</b><div class="mute">${t.d} · ${t.mode==='upi'?'UPI ('+esc(t.utr||'-')+')':(t.mode||'cash')} · ${esc(t.by)}</div></div><b class="amt">${t.type==='loan'?'+':'-'}${inr(t.amt)}</b></div>`).join('')||emptyStateHtml({compact:true,tag:tr('NO ENTRIES','లావాదేవీలు లేవు'),title:tr('No transactions recorded yet','ఇంకా లావాదేవీలు నమోదు కాలేదు'),desc:tr('Disbursed loans and installment payments will appear here chronologically.','మంజూరైన రుణాలు మరియు చెల్లించిన వాయిదాలు ఇక్కడ కనిపిస్తాయి.')})}</div>
<div class="row" style="margin-top:10px"><button class="ghost" onclick="closeM()">${tr('Close','మూసివేయి')}</button><button class="ghost" onclick="exportPassbookCSV('${m.id}')">CSV</button><button class="gold" onclick="openPassbookM('${m.id}')">${tr('Print Passbook','పాస్‌బుక్ ప్రింట్')}</button></div>`)}

/* Reminders */
function vRm(){const today=ist(),ms=active();
const sel=remV||'all';
const byV=sel==='all'?ms:ms.filter(m=>m.vid===sel);
const isTodayDue=m=>{const v=vil(m.vid);return due(m)>0&&v&&(v.day||'').trim().toLowerCase()===dow().toLowerCase()};
const isOverdue=m=>isMemberOverdue(m,today);
const isSent=m=>S.notifs.some(n=>n.mid===m.id&&new Date(n.ts).toISOString().slice(0,10)===today);
const counts={all:byV.filter(m=>due(m)>0).length,today:byV.filter(isTodayDue).length,overdue:byV.filter(isOverdue).length,sent:byV.filter(isSent).length};
const flt=cflt==='today'?byV.filter(isTodayDue):cflt==='overdue'?byV.filter(isOverdue):cflt==='sent'?byV.filter(isSent):byV.filter(m=>due(m)>0);
return `<div class="kpis">
<div class="kpi"><span>${tr('Active dues','బకాయిలు ఉన్నవారు')}</span><b class="amt">${counts.all}</b></div>
<div class="kpi"><span>${tr('Due today','ఈ రోజు గడువు')}</span><b class="amt" style="color:var(--brass) !important">${counts.today}</b></div>
<div class="kpi"><span>${tr('Overdue','గడువు దాటినవి')}</span><b class="amt" style="color:${counts.overdue>0?'var(--bad)':'var(--ink)'} !important">${counts.overdue}</b></div>
<div class="kpi"><span>${tr('Reminded today','ఈ రోజు పంపినవి')}</span><b class="amt" style="color:var(--ok) !important">${counts.sent}</b></div>
</div>
<div class="pills" style="margin-top:14px">${['all','today','overdue','sent'].map(k=>`<button class="pill ${cflt===k?'on':''}" onclick="setRemFilter('${k}')">${{all:tr('All active dues','అన్ని బకాయిలు'),today:tr('Due today','ఈ రోజు గడువు'),overdue:tr('Overdue','గడువు దాటినవి'),sent:tr('Sent today','ఈ రోజు పంపినవి')}[k]} (${counts[k]})</button>`).join('')}</div>
<div class="row"><select class="grow" onchange="setRemVillage(this.value)"><option value="all" ${sel==='all'?'selected':''}>${tr('All villages','అన్ని గ్రామాలు')}</option>${S.villages.map(v=>`<option value="${v.id}" ${v.id===sel?'selected':''}>${esc(vl(v))} · ${day(v.day)}</option>`).join('')}</select><button class="gold" onclick="bulkSendReminders()">${tr('Notify & Email Filtered','అందరికీ నోటీసు & ఈమెయిల్')}</button>${U&&U.role==='a'?`<button class="ghost" onclick="runAutoRemindersNow()">${tr('Auto-Email Due & Pending Summary','ఆటో రిమైండర్ & పెండింగ్ ఈమెయిల్')}</button>`:''}</div>
<div class="card" style="margin-top:12px">${flt.map(m=>{const d=due(m),l=loanOf(m),v=vil(m.vid),already=S.notifs.some(n=>n.mid===m.id&&new Date(n.ts).toISOString().slice(0,10)===today);
return `<div class="item"><div><b>${esc(nm(m))}</b> <span class="mute">· ${esc(vl(v))} (${day(v.day)}) · ${esc(m.phone)}</span>
<div class="mute" style="margin-top:2px">${tr('Due','బకాయి')} <b style="color:var(--brass)">${inr(d)}</b> · ${tr('Installment','వాయిదా')} <b>${inr(l.inst)}</b></div></div>
<div class="row">${already?`<span class="chip ok">${tr('Sent today','ఈ రోజు పంపబడింది')} ✓</span>`:''}<button class="ghost" onclick="copyRem('${m.id}')">${tr('Copy','కాపీ')}</button><button class="gold" onclick="sendRem('${m.id}')">${tr('Send reminder','రిమైండర్ పంపు')}</button></div></div>`}).join('')||emptyStateHtml({
  compact: true,
  tag: tr('REMINDERS CLEAR','రిమైండర్లు ఖాళీ'),
  title: tr('No borrowers match this reminder filter','ఈ రిమైండర్ ఫిల్టర్‌లో బకాయిలు లేవు'),
  desc: tr('Either all dues for this selection are settled/notified, or switch back to All Active Dues.','ఈ ఫిల్టర్‌లో బకాయిలు లేవు లేదా అన్ని బకాయిలు చూడు క్లిక్ చేయండి.'),
  actionsHtml: (cflt!=='all'||sel!=='all') ? `<button class="gold" onclick="resetRemFilters()">${tr('Show All Active Dues','అన్ని బకాయిలు చూడు')}</button>` : ''
})}</div>`;
}

function isMemberOverdue(m,today=ist()){if(due(m)<=0)return false;const t=S.txns.filter(x=>x.mid===m.id&&x.type==='pay');const last=t[t.length-1];if(!last||!last.d)return true;return Math.floor((new Date(today)-new Date(last.d))/86400000)>=7;}
function buildReminderMsg(m,d,l){const firm=(S.settings&&S.settings.firm)?S.settings.firm:'Gangaya Finance';return `నమస్కారం ${m.name} గారు, ${firm} నుండి మీ రుణ వాయిదా బకాయి ${inr(d)} (వాయిదా: ${inr(l.inst)}). దయచేసి కలెక్టర్‌కు లేదా UPI (${getUpiId()}) ద్వారా చెల్లించండి.`;}
function copyRem(id){const m=mem(id);if(!m)return;const d=due(m),l=loanOf(m),msg=buildReminderMsg(m,d,l);
copyTextSafe(msg,tr('Reminder message copied!','రిమైండర్ మెసేజ్ కాపీ అయింది!'))}
function sendRem(id){const m=mem(id),d=due(m),l=loanOf(m);if(!m)return;
const msg=buildReminderMsg(m,d,l);
S.notifs.push({id:uid(),mid:id,ts:Date.now(),read:false,en:`Reminder: due ${inr(d)} (installment ${inr(l.inst)})`,te:`రిమైండర్: బకాయి ${inr(d)} (వాయిదా ${inr(l.inst)})`});
save();
const hasMail=Boolean(m.email&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(m.email));
if(U&&U.role==='a'&&hasMail&&typeof safeFetch==='function'){
  safeFetch('/api/mail-notify',{method:'POST',credentials:'same-origin',headers:getStaffHeaders({'Content-Type':'application/json'}),body:JSON.stringify(Object.assign({event:'reminder_single',payload:{mid:m.id,email:m.email,message:msg}},getApiAuthPayload()))}).catch(()=>{});
}
if(typeof window!=='undefined'&&window.open)window.open(`https://wa.me/91${m.phone}?text=${encodeURIComponent(msg)}`,'_blank');
toast(hasMail&&U&&U.role==='a'?tr('Reminder logged, emailed & WhatsApp opened','రిమైండర్ నమోదై, ఈమెయిల్ & వాట్సాప్ పంపబడింది'):tr('Reminder logged and WhatsApp opened','రిమైండర్ నమోదైంది, వాట్సాప్ తెరిచాము'));draw()}
function bulkSendReminders(){
  const today=ist(),sel=remV||'all',fltMode=cflt||'all';
  const byV=active().filter(m=>sel==='all'||m.vid===sel);
  const isTodayDue=m=>{const v=vil(m.vid);return due(m)>0&&v&&(v.day||'').trim().toLowerCase()===dow().toLowerCase();};
  const list=(fltMode==='today'?byV.filter(isTodayDue):fltMode==='overdue'?byV.filter(m=>isMemberOverdue(m,today)):byV.filter(m=>due(m)>0)).filter(m=>!S.notifs.some(n=>n.mid===m.id&&new Date(n.ts).toISOString().slice(0,10)===today));
  if(!list.length)return toast(tr('All matching borrowers were already notified today.','అందరికీ ఈ రోజు నోటీసు ఇప్పటికే పంపబడింది.'));
  list.forEach(m=>{const d=due(m),l=loanOf(m);S.notifs.push({id:uid(),mid:m.id,ts:Date.now(),read:false,en:`Reminder: due ${inr(d)} (installment ${inr(l.inst)})`,te:`రిమైండర్: బకాయి ${inr(d)} (వాయిదా ${inr(l.inst)})`});});
  save();
  if(U&&U.role==='a'&&typeof safeFetch==='function'){
    safeFetch('/api/mail-notify',{method:'POST',credentials:'same-origin',headers:getStaffHeaders({'Content-Type':'application/json'}),body:JSON.stringify(Object.assign({event:'broadcast_customer_email',payload:{memberIds:list.map(m=>m.id),subject:'Weekly Loan Installment & Balance Reminder',badge:'PAYMENT REMINDER',message:'Friendly reminder from Gangaya Finance: please review your balance due and submit your installment via Collector or UPI QR in your Digital Khata.',sendEmail:true,sendInApp:false,includeLoanSummary:true,fields:{balanceLeft:true,installment:true,villageDay:true,summaryNote:true}}},getApiAuthPayload()))}).catch(()=>{});
  }
  toast(tr(`Reminders sent to ${list.length} borrowers`, `${list.length} మందికి రిమైండర్ పంపబడింది`));draw();
}
async function runAutoRemindersNow(){
  if(typeof safeFetch!=='function'||!U||U.role!=='a')return;
  toast(tr('Running automated due & pending email reminders...','ఆటోమేటెడ్ రిమైండర్ & పెండింగ్ ఈమెయిల్ పంపుతోంది...'));
  try{
    const res=await safeFetch('/api/auto-reminders',{method:'POST',credentials:'same-origin',headers:getStaffHeaders({'Content-Type':'application/json'}),body:JSON.stringify(Object.assign({},getApiAuthPayload()))});
    const out=await safeJson(res);
    await loadServerDB(true);
    if(res&&res.ok&&out&&out.ok){
      toast(tr(`Auto-Reminders: ${out.emailsSent||0} borrower email(s), ${out.totalPendingItems||0} pending item(s) sent to Admin ✓`,`ఆటో రిమైండర్లు: ${out.emailsSent||0} ఖాతాదారులకు, ${out.totalPendingItems||0} పెండింగ్ రిపోర్ట్ అడ్మిన్‌కు పంపబడింది ✓`));
    }else{
      toast((out&&out.error)||tr('Auto-reminders failed','ఆటో రిమైండర్లు విఫలమయ్యాయి'));
    }
    draw();
  }catch(e){
    toast(tr('Could not trigger auto-reminders while offline','ఆఫ్‌లైన్‌లో ఆటో రిమైండర్ పంపలేము'));
  }
}

/* Admin Filtered Borrower Email & Notification Hub */
function getNtFilteredMembers() {
  const vid = (typeof window !== 'undefined' && window.ntVid) || 'all';
  const mode = (typeof window !== 'undefined' && window.ntMode) || 'all';
  const search = ((typeof window !== 'undefined' && window.ntQ) || '').trim().toLowerCase();
  return active().filter(m => {
    if (vid !== 'all' && m.vid !== vid) return false;
    if (mode === 'with_email' && !(m.email && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(m.email))) return false;
    if (mode === 'due' && due(m) <= 0) return false;
    if (mode === 'missing_app' && m.email && m.appSubmitted) return false;
    if (search && !`${m.name || ''} ${m.te || ''} ${m.phone || ''} ${m.email || ''}`.toLowerCase().includes(search)) return false;
    return true;
  });
}

function getNtFieldFlags() {
  const def = { balanceLeft: true, totalPaid: true, loanPrincipal: false, installment: true, villageDay: true, summaryNote: true };
  if (typeof window === 'undefined' || !window.ntFields || typeof window.ntFields !== 'object') return def;
  return Object.assign({}, def, window.ntFields);
}

function toggleBroadcastField(key, val) {
  if (typeof window === 'undefined') return;
  window.ntFields = getNtFieldFlags();
  window.ntFields[key] = Boolean(val);
  draw();
}

function buildNtSampleLines(m, flags) {
  if (!m) return { summaryParts: [], rows: [] };
  const c = loanCycle(m);
  const v = vil(m.vid);
  const bal = c.due;
  const paid = paidOf(m);
  const prin = c.amt || c.allAmt || 0;
  const rep = c.repay || c.allRepay || 0;
  const remWks = (bal > 0 && c.inst > 0) ? Math.ceil(bal / c.inst) : 0;
  const summaryParts = [];
  const rows = [
    [tr('Borrower','పేరు'), nm(m)],
    [tr('Khata Account','ఖాతా'), '#' + String(m.id || '').toUpperCase()]
  ];
  if (flags.villageDay) rows.push([tr('Village & Day','గ్రామం & రోజు'), `${vl(v)}${v.day ? ' (' + day(v.day) + ')' : ''}`]);
  if (flags.loanPrincipal && prin > 0) {
    summaryParts.push(`${tr('Loan Given','అసలు')}: ${inr(prin)}`);
    rows.push([tr('Loan Principal / Repayable','అసలు / మొత్తం'), `${inr(prin)} / ${inr(rep)}`]);
  }
  if (flags.totalPaid) {
    summaryParts.push(`${tr('Paid','చెల్లించినది')}: ${inr(paid)}`);
    rows.push([tr('Total Paid Amount','చెల్లించిన మొత్తం'), inr(paid)]);
  }
  if (flags.balanceLeft) {
    summaryParts.push(`${tr('Balance Left','మిగిలిన బకాయి')}: ${inr(bal)}`);
    rows.push([tr('Balance Due (Amount Left)','మిగిలిన బకాయి'), bal > 0 ? inr(bal) : '₹0 (' + tr('Cleared ✓','పూర్తయింది ✓') + ')']);
  }
  if (flags.installment && bal > 0 && c.inst > 0) {
    summaryParts.push(`${tr('Installment','వాయిదా')}: ${inr(c.inst)}/wk (${remWks} ${tr('wks left','వారాలు')})`);
    rows.push([tr('Weekly Installment & Left','వారపు వాయిదా & మిగిలినవి'), `${inr(c.inst)}/wk (${remWks} ${tr('weeks left','వారాలు మిగిలాయి')})`]);
  }
  return { summaryParts, rows };
}

function applyBroadcastTemplate(kind) {
  window.ntPreset = kind;
  if (kind === 'due_reminder') {
    window.ntSub = 'Weekly Loan Installment & Balance Reminder';
    window.ntBadge = 'PAYMENT REMINDER';
    window.ntMsg = 'Friendly reminder from Gangaya Finance: please review your balance due and paid summary below, and submit your weekly installment via Collector or UPI QR in your Digital Khata.';
    window.ntFields = { balanceLeft: true, totalPaid: true, loanPrincipal: true, installment: true, villageDay: true, summaryNote: true };
  } else if (kind === 'app_request') {
    window.ntSub = 'Complete Your Borrower Profile & Email Registration';
    window.ntBadge = 'ACTION REQUIRED';
    window.ntMsg = 'Please open your Gangaya Digital Khata and submit/verify your full application details, village, and email address so all loan approvals and payment receipts reach your email automatically.';
    window.ntFields = { balanceLeft: false, totalPaid: false, loanPrincipal: false, installment: false, villageDay: true, summaryNote: false };
  } else {
    window.ntSub = 'Important Notice from Gangaya Finance';
    window.ntBadge = 'OFFICIAL NOTICE';
    window.ntMsg = 'Dear valued borrower, please check your Digital Khata portal for your latest loan schedule, receipts, and upcoming collection visit date.';
    window.ntFields = { balanceLeft: true, totalPaid: true, loanPrincipal: false, installment: true, villageDay: true, summaryNote: true };
  }
  draw();
}

function toggleBroadcastMember(mid, checked) {
  const ms = getNtFilteredMembers();
  if (!Array.isArray(window.ntSelected)) {
    window.ntSelected = ms.map(m => m.id);
  }
  const set = new Set(window.ntSelected);
  if (checked) set.add(mid);
  else set.delete(mid);
  window.ntSelected = [...set];
  draw();
}

function selectAllBroadcast(allFlag) {
  window.ntSelected = allFlag ? getNtFilteredMembers().map(m => m.id) : [];
  draw();
}

async function sendBroadcastEmails() {
  if (typeof fetch !== 'function' || !isStaff()) return;
  const sub = ($('#nt_sub')?.value || '').trim();
  const badge = ($('#nt_badge')?.value || 'OFFICIAL NOTICE').trim();
  const msg = ($('#nt_msg')?.value || '').trim();
  const sendEmail = Boolean($('#nt_send_email')?.checked);
  const sendInApp = Boolean($('#nt_send_inapp')?.checked);
  const requireAck = Boolean($('#nt_req_ack')?.checked);
  const fields = {
    balanceLeft: Boolean($('#nt_f_bal')?.checked),
    totalPaid: Boolean($('#nt_f_paid')?.checked),
    loanPrincipal: Boolean($('#nt_f_prin')?.checked),
    installment: Boolean($('#nt_f_inst')?.checked),
    villageDay: Boolean($('#nt_f_vil')?.checked),
    summaryNote: Boolean($('#nt_f_note')?.checked)
  };
  window.ntFields = fields;
  const includeLoanSummary = fields.balanceLeft || fields.installment || fields.totalPaid || fields.loanPrincipal;
  const errEl = $('#nt_err');
  if (errEl) errEl.textContent = '';

  window.ntSub = sub;
  window.ntBadge = badge;
  window.ntMsg = msg;

  if (!sub || !msg) {
    if (errEl) errEl.textContent = tr('Enter both email subject and notification message', 'దయచేసి ఈమెయిల్ సబ్జెక్ట్ మరియు సందేశాన్ని నమోదు చేయండి');
    return;
  }
  if (!sendEmail && !sendInApp) {
    if (errEl) errEl.textContent = tr('Enable at least Email or In-App Notification delivery', 'ఈమెయిల్ లేదా యాప్ నోటిఫికేషన్‌లలో కనీసం ఒకదాన్ని ఎంచుకోండి');
    return;
  }

  const ms = getNtFilteredMembers();
  const selSet = Array.isArray(window.ntSelected) ? new Set(window.ntSelected) : null;
  const targetIds = selSet ? ms.filter(m => selSet.has(m.id)).map(m => m.id) : ms.map(m => m.id);
  if (!targetIds.length) {
    if (errEl) errEl.textContent = tr('Select at least one borrower in your filtered list', 'కనీసం ఒక్క సభ్యుడిని ఎంచుకోండి');
    return;
  }

  const btn = $('#nt_send_btn');
  if (btn) { btn.disabled = true; btn.textContent = tr('Sending notifications...', 'నోటిఫికేషన్లు పంపుతోంది...'); }
  try {
    const res = await safeFetch('/api/mail-notify', {
      method: 'POST',
      credentials: 'same-origin',
      headers: getStaffHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(Object.assign({
        event: 'broadcast_customer_email',
        payload: {
          vid: (typeof window !== 'undefined' && window.ntVid) || 'all',
          filterMode: (typeof window !== 'undefined' && window.ntMode) || 'all',
          memberIds: targetIds,
          subject: sub,
          badge,
          message: msg,
          fields,
          includeLoanSummary,
          requireAck,
          sendEmail,
          sendInApp
        }
      }, getApiAuthPayload()))
    });
    const out = await res.json();
    if (!res || !res.ok || !out || !out.ok) {
      if (errEl) errEl.textContent = (out && out.error) || tr('Broadcast failed', 'పంపడంలో లోపం');
      if (btn) { btn.disabled = false; btn.textContent = tr('Send Email & Notices to Selected Borrowers ✓', 'ఎంచుకున్న సభ్యులకు ఈమెయిల్ & నోటీసులు పంపండి ✓'); }
      return;
    }
    window.ntResult = out;
    toast(tr(`Done! Emails sent: ${out.emailsSent}/${out.emailsAttempted}, In-app: ${out.inAppSent}`, `పూర్తయింది! ఈమెయిల్స్: ${out.emailsSent}/${out.emailsAttempted}, యాప్ నోటీసులు: ${out.inAppSent}`));
    loadServerDB(false);
    draw();
  } catch (e) {
    if (errEl) errEl.textContent = tr('Network error sending notifications', 'నెట్‌వర్క్ లోపం');
    if (btn) { btn.disabled = false; btn.textContent = tr('Send Email & Notices to Selected Borrowers ✓', 'ఎంచుకున్న సభ్యులకు ఈమెయిల్ & నోటీసులు పంపండి ✓'); }
  }
}

async function submitCreateFieldRequestAdmin() {
  if (!isStaff() || U.role !== 'a') return;
  const title = ($('#fr_adm_title')?.value || '').trim().slice(0, 120);
  const reason = ($('#fr_adm_reason')?.value || '').trim().slice(0, 300);
  const targetMode = ($('#fr_adm_tmode')?.value || 'all').trim();
  const targetVid = targetMode === 'village' ? ($('#fr_adm_vid')?.value || '').trim() : '';
  const targetMid = targetMode === 'member' ? ($('#fr_adm_mid')?.value || '').trim() : '';
  const sendEmail = Boolean($('#fr_adm_email')?.checked);
  const errEl = $('#fr_adm_err');
  if (errEl) errEl.textContent = '';

  const checked = [];
  if (document.querySelectorAll) {
    document.querySelectorAll('input[name="fr_pick_fld"]:checked').forEach((el) => {
      if (el.value) checked.push(el.value);
    });
  }
  if (!checked.length) {
    if (errEl) errEl.textContent = tr('Select at least one field to request from borrowers', 'కనీసం ఒక్క ఫీల్డ్‌నైనా ఎంచుకోండి');
    return;
  }
  const btn = $('#fr_adm_btn');
  if (btn) btn.disabled = true;
  try {
    const res = await safeFetch('/api/db', {
      method: 'POST',
      credentials: 'same-origin',
      headers: getStaffHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(Object.assign({
        action: 'create_field_request',
        title: title || tr('Required Customer Information', 'తప్పనిసరి కస్టమర్ వివరాలు'),
        reason,
        targetMode,
        targetVid,
        targetMid,
        fields: checked,
        sendEmail
      }, getApiAuthPayload()))
    });
    const out = await safeJson(res);
    if (!res || !res.ok || !out || !out.ok) {
      if (errEl) errEl.textContent = (out && out.error) || tr('Could not send field request', 'ఫీల్డ్ అభ్యర్థన విఫలమైంది');
      return;
    }
    if (Array.isArray(out.fieldRequests)) S.fieldRequests = out.fieldRequests;
    if ($('#fr_adm_title')) $('#fr_adm_title').value = '';
    if ($('#fr_adm_reason')) $('#fr_adm_reason').value = '';
    toast(tr(`Mandatory field popup sent to ${out.matchedCount || 0} borrower(s) ✓`, `${out.matchedCount || 0} మంది సభ్యులకు తప్పనిసరి ఫీల్డ్ పాప్-అప్ పంపబడింది ✓`));
    draw();
  } catch (e) {
    if (errEl) errEl.textContent = tr('Network error creating field request', 'నెట్‌వర్క్ లోపం');
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function closeFieldRequestAdmin(reqId) {
  if (!isStaff() || U.role !== 'a' || !reqId) return;
  const reqObj = (Array.isArray(S.fieldRequests) ? S.fieldRequests : []).find(x => x && x.id === reqId);
  const prevActive = reqObj ? reqObj.active : undefined;
  if (reqObj) {
    reqObj.active = false;
    reqObj.closedAt = Date.now();
    try { localStorage.setItem('g_db', JSON.stringify(S)); } catch (e) {}
    toast(tr('Field request closed ✓', 'ఫీల్డ్ అభ్యర్థన మూసివేయబడింది ✓'));
    draw();
  }
  try {
    const res = await safeFetch('/api/db', {
      method: 'POST',
      credentials: 'same-origin',
      headers: getStaffHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(Object.assign({ action: 'close_field_request', requestId: reqId }, getApiAuthPayload()))
    });
    const out = await safeJson(res);
    if (res && res.ok && out && out.ok) {
      if (Array.isArray(out.fieldRequests)) S.fieldRequests = out.fieldRequests;
      if (!reqObj) { toast(tr('Field request closed ✓', 'ఫీల్డ్ అభ్యర్థన మూసివేయబడింది ✓')); draw(); }
    } else if (reqObj) {
      reqObj.active = prevActive;
      toast((out && out.error) || tr('Could not close field request', 'మూసివేయడం విఫలమైంది'));
      draw();
    }
  } catch (e) {
    if (reqObj) { reqObj.active = prevActive; draw(); }
  }
}

async function submitDirectAdminNoticeAdmin() {
  if (!isStaff() || U.role !== 'a') return;
  const title = ($('#an_adm_title')?.value || '').trim().slice(0, 140);
  const message = ($('#an_adm_msg')?.value || '').trim().slice(0, 1000);
  const tone = ($('#an_adm_tone')?.value || 'urgent').trim();
  const targetMode = ($('#an_adm_tmode')?.value || 'all').trim();
  const targetVid = targetMode === 'village' ? ($('#an_adm_vid')?.value || '').trim() : '';
  const targetMid = targetMode === 'member' ? ($('#an_adm_mid')?.value || '').trim() : '';
  const sendEmail = Boolean($('#an_adm_email')?.checked);
  const errEl = $('#an_adm_err');
  if (errEl) errEl.textContent = '';
  if (!title || !message) {
    if (errEl) errEl.textContent = tr('Enter both Notice Title and Message', 'శీర్షిక మరియు సందేశం నమోదు చేయండి');
    return;
  }
  const btn = $('#an_adm_btn');
  const prevTxt = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = tr('Sending notice...', 'నోటీసు పంపుతోంది...'); }
  try {
    const res = await safeFetch('/api/db', {
      method: 'POST',
      credentials: 'same-origin',
      headers: getStaffHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(Object.assign({
        action: 'send_admin_notice',
        title,
        message,
        tone,
        targetMode,
        targetVid,
        targetMid,
        sendEmail
      }, getApiAuthPayload()))
    });
    const out = await safeJson(res);
    if (!res || !res.ok || !out || !out.ok) {
      if (errEl) errEl.textContent = (out && out.error) || tr('Could not send notice', 'నోటీసు పంపడంలో లోపం');
      return;
    }
    if (Array.isArray(out.adminNotices)) S.adminNotices = out.adminNotices;
    if ($('#an_adm_title')) $('#an_adm_title').value = '';
    if ($('#an_adm_msg')) $('#an_adm_msg').value = '';
    toast(tr(`Acknowledge-required notice sent to ${out.matchedCount || 0} borrower(s) ✓`, `${out.matchedCount || 0} మందికి తప్పనిసరి నోటీసు పంపబడింది ✓`));
    draw();
  } catch (e) {
    if (errEl) errEl.textContent = tr('Network error sending notice', 'నెట్‌వర్క్ లోపం');
  } finally {
    if (btn) { btn.disabled = false; if (prevTxt) btn.textContent = prevTxt; }
  }
}

async function closeAdminNoticeAdmin(noticeId) {
  if (!isStaff() || U.role !== 'a' || !noticeId) return;
  const nObj = (Array.isArray(S.adminNotices) ? S.adminNotices : []).find(x => x && x.id === noticeId);
  const prevActive = nObj ? nObj.active : undefined;
  if (nObj) {
    nObj.active = false;
    nObj.closedAt = Date.now();
    try { localStorage.setItem('g_db', JSON.stringify(S)); } catch (e) {}
    toast(tr('Notice closed ✓', 'నోటీసు మూసివేయబడింది ✓'));
    draw();
  }
  try {
    const res = await safeFetch('/api/db', {
      method: 'POST',
      credentials: 'same-origin',
      headers: getStaffHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(Object.assign({ action: 'close_admin_notice', noticeId }, getApiAuthPayload()))
    });
    const out = await safeJson(res);
    if (res && res.ok && out && out.ok) {
      if (Array.isArray(out.adminNotices)) S.adminNotices = out.adminNotices;
      if (!nObj) { toast(tr('Notice closed ✓', 'నోటీసు మూసివేయబడింది ✓')); draw(); }
    } else if (nObj) {
      nObj.active = prevActive;
      toast((out && out.error) || tr('Could not close notice', 'మూసివేయడం విఫలమైంది'));
      draw();
    }
  } catch (e) {
    if (nObj) { nObj.active = prevActive; draw(); }
  }
}

function vNt() {
  const subTab = (typeof window !== 'undefined' && window.ntSubTab) || 'publish';
  const anns = Array.isArray(S.announcements) ? S.announcements : [];
  const cfs = getCustomFields(true);
  const vid = (typeof window !== 'undefined' && window.ntVid) || 'all';
  const mode = (typeof window !== 'undefined' && window.ntMode) || 'all';
  const search = (typeof window !== 'undefined' && window.ntQ) || '';
  const ms = getNtFilteredMembers();
  const selSet = (typeof window !== 'undefined' && Array.isArray(window.ntSelected)) ? new Set(window.ntSelected) : null;
  const chosen = selSet ? ms.filter(m => selSet.has(m.id)) : ms;
  const withEmailCount = chosen.filter(m => m.email && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(m.email)).length;
  const missingEmailCount = chosen.length - withEmailCount;
  const activeDueCount = chosen.filter(m => due(m) > 0).length;

  const subVal = (typeof window !== 'undefined' && window.ntSub) || 'Important Notice & Schedule Update from Gangaya Finance';
  const badgeVal = (typeof window !== 'undefined' && window.ntBadge) || 'OFFICIAL NOTICE';
  const msgVal = (typeof window !== 'undefined' && window.ntMsg) || 'Dear valued borrower, please check your Gangaya Digital Khata for your current balance due, weekly installment date, and digital receipts.';
  const incDue = (typeof window !== 'undefined' && window.ntIncDue !== undefined) ? window.ntIncDue : true;
  const res = (typeof window !== 'undefined' && window.ntResult) || null;
  const customerLogs = (S.mailLogs || []).filter(l => l && l.event === 'customer_email').slice(0, 10);

  return `
    <div class="pills" style="margin-bottom:4px">
      <button class="pill ${subTab==='publish'?'on':''}" onclick="window.ntSubTab='publish';draw()">${tr('Publish in App to Participants','యాప్‌లో అందరికీ ప్రచురించండి')} (${anns.filter(a=>a&&a.active!==false).length})</button>
      <button class="pill ${subTab==='email'?'on':''}" onclick="window.ntSubTab='email';draw()">${tr('Send Emails & Alerts (Village / All)','ఈమెయిల్స్ & అలర్ట్స్ పంపండి')} (${withEmailCount})</button>
      <button class="pill ${subTab==='fields'?'on':''}" onclick="window.ntSubTab='fields';draw()">${tr('Custom Form Fields','కస్టమ్ ఫీల్డ్స్')} (${cfs.filter(f=>f&&f.active!==false).length})</button>
    </div>

    ${subTab === 'publish' ? `
      <div class="card" style="border-top:4px solid var(--brass)">
        <h3 style="margin:0 0 4px">${tr('Publish Anything Inside the App to All Participants','యాప్‌లో అందరికీ ఏదైనా సమాచారం ప్రచురించండి')}</h3>
        <p class="mute" style="font-size:13px;margin:0 0 12px">${tr('Published notices appear as a highlighted billboard inside participants’ Digital Khata portals (and optionally on the public home page & email).','ఇక్కడ ప్రచురించిన సమాచారం సభ్యుల డాష్‌బోర్డ్‌లో, హోమ్ పేజీలో మరియు ఈమెయిల్‌లో కనిపిస్తుంది.')}</p>

        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,210px),1fr));gap:10px">
          <div><label for="pub_title"><b>${tr('Headline / Title *','శీర్షిక *')}</b></label><input id="pub_title" placeholder="${tr('e.g. Festival Holiday Notice / New Loan Offer','ఉదా: పండుగ సెలవు ప్రకటన / కొత్త రుణ అవకాశం')}"></div>
          <div><label for="pub_cat">${tr('Category Badge','విభాగం బ్యాడ్జ్')}</label><select id="pub_cat">
            <option value="IMPORTANT NOTICE">${tr('IMPORTANT NOTICE','ముఖ్య గమనిక')}</option>
            <option value="SCHEDULE / HOLIDAY">${tr('SCHEDULE / HOLIDAY','సెలవు / షెడ్యూల్')}</option>
            <option value="NEW SCHEME / OFFER">${tr('NEW SCHEME / OFFER','కొత్త పథకం')}</option>
            <option value="OFFICE UPDATE">${tr('OFFICE UPDATE','కార్యాలయ సమాచారం')}</option>
            <option value="ANNOUNCEMENT">${tr('ANNOUNCEMENT','ప్రకటన')}</option>
          </select></div>
          <div><label for="pub_tone">${tr('Highlight Color','రంగు')}</label><select id="pub_tone">
            <option value="urgent">${tr('Red Highlight (Urgent)','ఎరుపు హైలైట్ (ముఖ్యమైనది)')}</option>
            <option value="warn">${tr('Amber Highlight (Reminder)','ఆంబర్ హైలైట్')}</option>
            <option value="ok">${tr('Green Highlight (Good News)','ఆకుపచ్చ హైలైట్')}</option>
            <option value="info">${tr('Blue Highlight (Info)','నీలం హైలైట్')}</option>
          </select></div>
          <div><label for="pub_vid">${tr('Target Participants','ఎవరికి చూపించాలి')}</label><select id="pub_vid">
            <option value="all">${tr('All Participants (Every Village)','అందరు సభ్యులకు (అన్ని గ్రామాలు)')}</option>
            ${S.villages.map(v => `<option value="${esc(v.id)}">${esc(vl(v))} (${day(v.day)})</option>`).join('')}
          </select></div>
        </div>

        <label for="pub_msg" style="margin-top:8px"><b>${tr('Message / Details to Publish *','ప్రచురించాల్సిన వివరాలు *')}</b></label>
        <textarea id="pub_msg" rows="3" placeholder="${tr('Write clear details for borrowers and participants...','సభ్యులందరికీ స్పష్టమైన సమాచారం వ్రాయండి...')}"></textarea>

        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,200px),1fr));gap:10px;margin-top:8px">
          <div><label for="pub_cta">${tr('Optional Action Button','బటన్ చర్య (ఐచ్ఛికం)')}</label><select id="pub_cta" onchange="if($('#pub_url_wrap'))$('#pub_url_wrap').style.display=this.value==='link'?'block':'none'">
            <option value="none">${tr('No button (Notice only)','బటన్ లేదు')}</option>
            <option value="apply">${tr('Open Application & Email Form','దరఖాస్తు ఫారమ్ తెరువు')}</option>
            <option value="pay">${tr('Scroll to UPI Pay Section','చెల్లింపు విభాగానికి వెళ్లు')}</option>
            <option value="link">${tr('External HTTPS Link','బయటి వెబ్ లింక్')}</option>
          </select></div>
          <div><label for="pub_ctalbl">${tr('Button Label (Optional)','బటన్ పేరు')}</label><input id="pub_ctalbl" placeholder="${tr('e.g. Apply Now / View Details','ఉదా: దరఖాస్తు చేయండి')}"></div>
          <div id="pub_url_wrap" style="display:none"><label for="pub_ctaurl">${tr('HTTPS Link URL','HTTPS లింక్')}</label><input id="pub_ctaurl" placeholder="https://..."></div>
        </div>

        <div style="display:grid;gap:6px;margin-top:10px">
          <label class="chk" style="margin:0"><input type="checkbox" id="pub_pin" checked><span>${tr('Pin notice at top of participants dashboard','సభ్యుల డాష్‌బోర్డ్‌లో పైభాగంలో పిన్ చేయండి')}</span></label>
          <label class="chk" style="margin:0"><input type="checkbox" id="pub_public" checked><span>${tr('Also publish on Public Home / Login portal (visible before login too)','లాగిన్ చేయకముందే అందరికీ హోమ్ పేజీలో చూపించండి')}</span></label>
          <label class="chk" style="margin:0"><input type="checkbox" id="pub_req_ack"><span>${tr('Show as In-App Popup when borrower opens app (closes ONLY after they tick Acknowledge)','సభ్యులు యాప్ తెరిచిన వెంటనే చూపించి, Acknowledge టిక్ చేసిన తర్వాతే మూసివేయండి')}</span></label>
          <label class="chk" style="margin:0"><input type="checkbox" id="pub_notify"><span>${tr('Also send Official Email + In-App Alert to all matching participants immediately','వెంటనే అందరికీ ఈమెయిల్ మరియు యాప్ నోటీసు కూడా పంపండి')}</span></label>
        </div>

        <div class="err" id="pub_err" style="margin-top:8px"></div>
        <div class="row" style="margin-top:12px">
          <button class="gold grow" onclick="publishAnnouncement()">${tr('Publish Live to App Participants ✓','యాప్‌లో అందరికీ ఇప్పుడే ప్రచురించండి ✓')}</button>
        </div>
      </div>

      <div class="card" style="border-top:4px solid var(--ok)">
        <h3 style="margin:0 0 4px">${tr('Send Direct In-App Notice (Must Tick Acknowledge on App Open)','యాప్ తెరిచినప్పుడు Acknowledge చేయాల్సిన నేరు నోటీసు')}</h3>
        <p class="mute" style="font-size:12.5px;margin:0 0 10px">${tr('Target a specific borrower, village, or everyone. The popup stays on screen when they open the app until they tick Acknowledge and server confirms it.','ఒక ప్రత్యేక సభ్యునికి, గ్రామానికి లేదా అందరికీ పంపండి. వారు Acknowledge టిక్ చేసి సర్వర్‌లో నిర్ధారించే వరకు పాప్-అప్ పోదు.')}</p>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,180px),1fr));gap:10px">
          <div><label for="an_adm_title"><b>${tr('Notice Title *','నోటీసు శీర్షిక *')}</b></label><input id="an_adm_title" placeholder="${tr('e.g. Collection Schedule Change','ఉదా: వసూలు సమయం మార్పు')}"></div>
          <div><label for="an_adm_tone">${tr('Highlight','రంగు')}</label><select id="an_adm_tone"><option value="urgent">${tr('Red (Urgent)','ఎరుపు')}</option><option value="warn">${tr('Amber (Warning)','ఆంబర్')}</option><option value="ok">${tr('Green (Info)','ఆకుపచ్చ')}</option></select></div>
          <div><label for="an_adm_tmode">${tr('Target','ఎవరికి')}</label><select id="an_adm_tmode" onchange="if($('#an_adm_vwrap'))$('#an_adm_vwrap').style.display=this.value==='village'?'block':'none';if($('#an_adm_mwrap'))$('#an_adm_mwrap').style.display=this.value==='member'?'block':'none'">
            <option value="all">${tr('All Active Borrowers','అందరు సభ్యులు')}</option>
            <option value="village">${tr('Specific Village','ప్రత్యేక గ్రామం')}</option>
            <option value="member">${tr('Specific Borrower','ప్రత్యేక సభ్యుడు')}</option>
          </select></div>
          <div id="an_adm_vwrap" style="display:none"><label for="an_adm_vid">${tr('Select Village','గ్రామం')}</label><select id="an_adm_vid">${S.villages.map(v=>`<option value="${esc(v.id)}">${esc(vl(v))}</option>`).join('')}</select></div>
          <div id="an_adm_mwrap" style="display:none"><label for="an_adm_mid">${tr('Select Borrower','సభ్యుడు')}</label><select id="an_adm_mid">${active().map(m=>`<option value="${esc(m.id)}">${esc(nm(m))} (${esc(m.phone)})</option>`).join('')}</select></div>
        </div>
        <label for="an_adm_msg" style="margin-top:8px"><b>${tr('Notice Message *','సందేశం *')}</b></label>
        <textarea id="an_adm_msg" rows="2" placeholder="${tr('Write exact instruction or notice borrowers must acknowledge...','సభ్యులు చదివి అంగీకరించాల్సిన నోటీసు వ్రాయండి...')}"></textarea>
        <label class="chk" style="margin-top:8px"><input type="checkbox" id="an_adm_email"><span>${tr('Also send email notification with one-time portal link','ఈమెయిల్ కూడా పంపండి')}</span></label>
        <div class="err" id="an_adm_err" style="margin-top:6px"></div>
        <button type="button" id="an_adm_btn" class="gold" style="width:100%;margin-top:8px" onclick="submitDirectAdminNoticeAdmin()">${tr('Send Acknowledge-Required Notice ✓','Acknowledge నోటీసు పంపండి ✓')}</button>

        ${Array.isArray(S.adminNotices) && S.adminNotices.length ? `
          <div style="margin-top:14px">
            <h4 style="margin:0 0 8px">${tr('Sent Direct Notices & Server Acknowledgements','పంపిన నోటీసులు & అంగీకార స్థితి')} (${S.adminNotices.length})</h4>
            ${S.adminNotices.slice(0, 12).map(n => {
              const ackCount = Object.keys(n.acknowledgedBy || {}).length;
              return `<div class="item">
                <div style="flex:1;min-width:210px">
                  <span class="chip ${n.active !== false ? 'ok' : 'warn'}" style="font-size:10px">${n.active !== false ? tr('ACTIVE','యాక్టివ్') : tr('CLOSED','మూసివేయబడింది')}</span>
                  <span class="chip ok" style="font-size:10px">${ackCount} ${tr('Acknowledged ✓','అంగీకరించారు ✓')}</span>
                  <b style="margin-left:4px">${esc(n.title || '')}</b>
                  <div class="mute" style="font-size:12px;margin-top:2px">${esc(n.message || '')}</div>
                </div>
                ${n.active !== false ? `<button type="button" class="ghost" style="padding:5px 9px;font-size:11.5px" onclick="closeAdminNoticeAdmin('${esc(n.id)}')">${tr('Close','మూసివేయి')}</button>` : ''}
              </div>`;
            }).join('')}
          </div>
        ` : ''}
      </div>

      <div class="card">
        <h3 style="margin-bottom:8px">${tr('Published App Announcements','ప్రస్తుతం ప్రచురించిన ప్రకటనలు')} (${anns.length})</h3>
        ${anns.map(a => {
          const vObj = a.vid && a.vid !== 'all' ? vil(a.vid) : null;
          return `<div class="item">
            <div style="flex:1;min-width:220px">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:3px">
                <span class="chip ${a.active!==false?'ok':'warn'}" style="font-size:10px">${a.active!==false?tr('LIVE','లైవ్'):tr('PAUSED','ఆపబడింది')}</span>
                <span class="chip" style="font-size:10px">${esc(a.category || 'NOTICE')}</span>
                ${a.pinned ? `<span class="chip warn" style="font-size:10px">${tr('PINNED','పిన్')}</span>` : ''}
                ${a.showPublic ? `<span class="chip" style="font-size:10px">${tr('Public + Borrowers','అందరికీ')}</span>` : ''}
                <span class="chip" style="font-size:10px">${vObj ? esc(vl(vObj)) : tr('All Villages','అన్ని గ్రామాలు')}</span>
              </div>
              <b>${esc(a.title || '')}</b>
              <div class="mute" style="font-size:12.5px;margin-top:2px">${esc(a.message || '')}</div>
            </div>
            <div class="row" style="gap:6px">
              <button class="ghost" style="padding:5px 9px;font-size:11.5px" onclick="toggleAnnouncement('${esc(a.id)}','pin')">${a.pinned?tr('Unpin','అన్‌పిన్'):tr('Pin','పిన్')}</button>
              <button class="ghost" style="padding:5px 9px;font-size:11.5px" onclick="toggleAnnouncement('${esc(a.id)}','active')">${a.active!==false?tr('Pause','ఆపు'):tr('Publish','ప్రచురించు')}</button>
              <button class="ghost" style="padding:5px 9px;font-size:11.5px;color:var(--bad);border-color:var(--bad)" onclick="deleteAnnouncement('${esc(a.id)}')">${tr('Delete','తొలగించు')}</button>
            </div>
          </div>`;
        }).join('') || emptyStateHtml({
          compact: true,
          tag: tr('NO ANNOUNCEMENTS','ప్రకటనలు లేవు'),
          title: tr('No announcements published yet','ఇంకా ఎటువంటి ప్రకటనలు ప్రచురించలేదు'),
          desc: tr('Use the form above to publish anything to all app participants or a specific village.','పైన ఉన్న ఫారమ్‌తో సభ్యులందరికీ ముఖ్య సమాచారం ప్రచురించండి.')
        })}
      </div>
    ` : subTab === 'fields' ? `
      <div class="card" style="border-top:4px solid var(--warn)">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:10px">
          <div>
            <h3 style="margin:0">${tr('Custom Fields Manager (Add Any Field)','కస్టమ్ ఫీల్డ్స్ మేనేజర్')}</h3>
            <div class="mute" style="font-size:12.5px">${tr('Custom fields added here automatically appear in customer application forms, member profiles, Admin modals & emails.','మీరు చేర్చిన ఫీల్డ్స్ కస్టమర్ దరఖాస్తు, ప్రొఫైల్ మరియు ఈమెయిల్స్‌లో కనిపిస్తాయి.')}</div>
          </div>
          <button class="gold" onclick="openCustomFieldsManager()">+ ${tr('Add New Custom Field','కొత్త ఫీల్డ్ జతచేయండి')}</button>
        </div>
        ${cfs.map(f => `
          <div class="item">
            <div>
              <b>${esc(tr(f.label, f.te || f.label))}</b>
              <span class="chip" style="font-size:10.5px">${esc((f.type || 'text').toUpperCase())}</span>
              ${f.required ? `<span class="chip bad-t" style="font-size:10.5px">${tr('Required','తప్పనిసరి')}</span>` : ''}
              <span class="chip ${f.active !== false ? 'ok' : 'warn'}" style="font-size:10.5px">${f.active !== false ? tr('Active','యాక్టివ్') : tr('Hidden','దాచబడింది')}</span>
            </div>
            <div class="row" style="gap:6px">
              <button class="ghost" style="padding:5px 9px;font-size:11.5px" onclick="toggleCustomField('${esc(f.id)}')">${f.active !== false ? tr('Hide','దాచు') : tr('Show','చూపించు')}</button>
              <button class="ghost" style="padding:5px 9px;font-size:11.5px;color:var(--bad);border-color:var(--bad)" onclick="deleteCustomField('${esc(f.id)}')">${tr('Delete','తొలగించు')}</button>
            </div>
          </div>
        `).join('') || emptyStateHtml({
          compact: true,
          tag: tr('NO CUSTOM FIELDS','కస్టమ్ ఫీల్డ్స్ లేవు'),
          title: tr('No custom fields created yet','ఇంకా ఎటువంటి కస్టమ్ ఫీల్డ్స్ లేవు'),
          desc: tr('Click "+ Add New Custom Field" to add text, number, dropdown, or date fields to your forms.','కొత్త ఫీల్డ్స్ జోడించడానికి "+ Add New Custom Field" క్లిక్ చేయండి.'),
          actionsHtml: `<button class="gold" onclick="openCustomFieldsManager()">+ ${tr('Add First Custom Field','మొదటి ఫీల్డ్ జోడించు')}</button>`
        })}
      </div>

      <div class="card" style="border-top:4px solid var(--brass)">
        <h3 style="margin:0 0 4px">${tr('Ask Borrower Field(s) (Mandatory Popup on App Open)','సభ్యుని నుండి ఫీల్డ్ అడగండి (యాప్ తెరిచిన వెంటనే పాప్-అప్)')}</h3>
        <p class="mute" style="font-size:12.5px;margin:0 0 10px">${tr('When requested, the chosen field(s) pop up automatically when the borrower opens the app and cannot be closed until filled and validated on the server.','ఇక్కడ పంపిన ఫీల్డ్‌లను సభ్యులు పూర్తి చేసి సర్వర్ ధృవీకరించే వరకు పాప్-అప్ మూసివేయబడదు.')}</p>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,190px),1fr));gap:10px">
          <div><label for="fr_adm_title"><b>${tr('Popup Heading','పాప్-అప్ శీర్షిక')}</b></label><input id="fr_adm_title" placeholder="${tr('e.g. Please Update Ration Card & Address','ఉదా: రేషన్ కార్డు & చిరునామా ఇవ్వండి')}"></div>
          <div><label for="fr_adm_tmode">${tr('Target Audience','ఎవరిని అడగాలి')}</label><select id="fr_adm_tmode" onchange="if($('#fr_adm_vwrap'))$('#fr_adm_vwrap').style.display=this.value==='village'?'block':'none';if($('#fr_adm_mwrap'))$('#fr_adm_mwrap').style.display=this.value==='member'?'block':'none'">
            <option value="all">${tr('All Active Borrowers','అందరు సభ్యులు')}</option>
            <option value="village">${tr('Specific Village','ప్రత్యేక గ్రామం')}</option>
            <option value="member">${tr('Specific Borrower','ప్రత్యేక సభ్యుడు')}</option>
          </select></div>
          <div id="fr_adm_vwrap" style="display:none"><label for="fr_adm_vid">${tr('Select Village','గ్రామం')}</label><select id="fr_adm_vid">${S.villages.map(v=>`<option value="${esc(v.id)}">${esc(vl(v))}</option>`).join('')}</select></div>
          <div id="fr_adm_mwrap" style="display:none"><label for="fr_adm_mid">${tr('Select Borrower','సభ్యుడు')}</label><select id="fr_adm_mid">${active().map(m=>`<option value="${esc(m.id)}">${esc(nm(m))} (${esc(m.phone)})</option>`).join('')}</select></div>
        </div>
        <label for="fr_adm_reason" style="margin-top:8px">${tr('Reason / Instruction (Shown to Borrower)','కారణం / సూచన')}</label>
        <input id="fr_adm_reason" placeholder="${tr('Optional explanation for requesting this detail...','ఈ వివరం ఎందుకు అవసరమో వ్రాయండి...')}">
        <div style="font-size:11px;font-weight:800;letter-spacing:.6px;text-transform:uppercase;color:var(--brass);margin:10px 0 6px">${tr('Select Field(s) to Enforce Server-Side:','తప్పనిసరిగా అడగవలసిన ఫీల్డ్స్ ఎంచుకోండి:')}</div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,180px),1fr));gap:8px;padding:10px 12px;background:var(--well);border:1px solid var(--line);border-radius:6px">
          ${[
            ['std:email', tr('Email Address','ఈమెయిల్ చిరునామా')],
            ['std:dob', tr('Date of Birth (18+)','పుట్టిన తేదీ (DOB)')],
            ['std:address', tr('Residential Address','నివాస చిరునామా')],
            ['std:occupation', tr('Occupation','వృత్తి / వ్యాపారం')],
            ['std:income', tr('Monthly Income','నెలవారీ ఆదాయం')],
            ['std:aadhaarLast4', tr('Last 4 Aadhaar Digits','చివరి 4 ఆధార్ అంకెలు')]
          ].map(([k, lbl]) => `<label class="chk" style="margin:0"><input type="checkbox" name="fr_pick_fld" value="${k}"><span>${esc(lbl)}</span></label>`).join('')}
          ${cfs.filter(f => f && f.active !== false).map(f => `<label class="chk" style="margin:0"><input type="checkbox" name="fr_pick_fld" value="custom:${esc(f.id)}"><span>${esc(tr(f.label, f.te || f.label))}</span></label>`).join('')}
        </div>
        <label class="chk" style="margin-top:8px"><input type="checkbox" id="fr_adm_email"><span>${tr('Also send Email alert with one-time portal link','ఈమెయిల్ లింక్ కూడా పంపండి')}</span></label>
        <div class="err" id="fr_adm_err" style="margin-top:6px"></div>
        <button type="button" id="fr_adm_btn" class="gold" style="width:100%;margin-top:8px" onclick="submitCreateFieldRequestAdmin()">${tr('Send Mandatory Field Popup Request →','తప్పనిసరి ఫీల్డ్ అభ్యర్థన పంపండి →')}</button>

        ${Array.isArray(S.fieldRequests) && S.fieldRequests.length ? `
          <div style="margin-top:14px">
            <h4 style="margin:0 0 8px">${tr('Active & Past Requested Fields','పంపిన ఫీల్డ్ అభ్యర్థనలు')} (${S.fieldRequests.length})</h4>
            ${S.fieldRequests.slice(0, 12).map(r => {
              const doneCnt = Object.keys(r.fulfilledBy || {}).length;
              return `<div class="item">
                <div style="flex:1;min-width:210px">
                  <span class="chip ${r.active !== false ? 'ok' : 'warn'}" style="font-size:10px">${r.active !== false ? tr('ACTIVE','యాక్టివ్') : tr('CLOSED','మూసివేయబడింది')}</span>
                  <span class="chip ok" style="font-size:10px">${doneCnt} ${tr('Submitted ✓','పూర్తయ్యాయి ✓')}</span>
                  <b style="margin-left:4px">${esc(r.title || '')}</b>
                  <div class="mute" style="font-size:12px;margin-top:2px">${tr('Fields:','ఫీల్డ్స్:')} ${(r.fields || []).map(f => esc(f.label || f.key)).join(', ')}</div>
                </div>
                ${r.active !== false ? `<button type="button" class="ghost" style="padding:5px 9px;font-size:11.5px" onclick="closeFieldRequestAdmin('${esc(r.id)}')">${tr('Close','మూసివేయి')}</button>` : ''}
              </div>`;
            }).join('')}
          </div>
        ` : ''}
      </div>
    ` : `
    <div class="kpis">
      <div class="kpi"><span>${tr('Filtered Borrowers','ఫిల్టర్ చేసిన సభ్యులు')}</span><b class="amt">${chosen.length} <small style="font-size:13px">/ ${ms.length}</small></b></div>
      <div class="kpi"><span>${tr('Valid Emails Ready','ఈమెయిల్ ఉన్నవారు')}</span><b class="amt" style="color:var(--ok) !important">${withEmailCount}</b></div>
      <div class="kpi"><span>${tr('Active Dues in Selection','బకాయి ఉన్నవారు')}</span><b class="amt" style="color:var(--brass) !important">${activeDueCount}</b></div>
      <div class="kpi"><span>${tr('Missing Email ID','ఈమెయిల్ లేనివారు')}</span><b class="amt" style="color:${missingEmailCount>0?'var(--warn)':'var(--mute)'} !important">${missingEmailCount}</b></div>
    </div>

    ${res ? `
      <div class="card" style="border-left:4px solid ${res.emailsFailed > 0 ? 'var(--warn)' : 'var(--ok)'}">
        <b>${tr('Last Broadcast Result','చివరి బ్రాడ్‌కాస్ట్ ఫలితం')}:</b>
        <span class="mute">${res.matchedCount} ${tr('targeted','లక్ష్యం')} · <b style="color:var(--ok)">${res.emailsSent} ${tr('emails sent','ఈమెయిల్స్ పంపబడ్డాయి')}</b> · ${res.emailsFailed} ${tr('failed','విఫలం')} · ${res.skippedNoEmail} ${tr('skipped (no email)','ఈమెయిల్ లేదు')} · <b>${res.inAppSent} ${tr('in-app notices','యాప్ నోటీసులు')}</b></span>
        ${res.firstError ? `<div class="err" style="margin-top:4px">${esc(res.firstError)}</div>` : ''}
      </div>
    ` : ''}

    <div class="card" style="border-top:4px solid var(--brass)">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:12px">
        <div>
          <h3 style="margin:0">${tr('Filter Audience (Village / Group)','సభ్యుల ఫిల్టర్ (గ్రామం / గ్రూప్)')}</h3>
          <div class="mute" style="font-size:12.5px">${tr('Target all borrowers, filter by a specific village, active dues, or members missing an email.','అన్ని గ్రామాలకు లేదా ప్రత్యేక గ్రామానికి, బకాయి ఉన్నవారికి మాత్రమే ఎంచుకుని ఈమెయిల్ & నోటీసులు పంపండి.')}</div>
        </div>
        <div class="row">
          <button class="ghost" style="font-size:12px;padding:6px 10px" onclick="selectAllBroadcast(true)">${tr('Select All Filtered','అన్నీ ఎంచుకో')}</button>
          <button class="ghost" style="font-size:12px;padding:6px 10px" onclick="selectAllBroadcast(false)">${tr('Clear Selection','ఖాళీ చేయి')}</button>
        </div>
      </div>

      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,190px),1fr));gap:10px">
        <div>
          <label for="nt_vid">${tr('Filter by Village','గ్రామం ద్వారా ఫిల్టర్')}</label>
          <select id="nt_vid" onchange="window.ntVid=this.value;window.ntSelected=null;draw()">
            <option value="all" ${vid==='all'?'selected':''}>${tr('All Villages (Everyone)','అన్ని గ్రామాలు (అందరికీ)')}</option>
            ${S.villages.map(v => `<option value="${esc(v.id)}" ${v.id===vid?'selected':''}>${esc(vl(v))} (${day(v.day)})</option>`).join('')}
          </select>
        </div>
        <div>
          <label for="nt_mode">${tr('Borrower Group Filter','సభ్యుల వర్గం')}</label>
          <select id="nt_mode" onchange="window.ntMode=this.value;window.ntSelected=null;draw()">
            <option value="all" ${mode==='all'?'selected':''}>${tr('All Borrowers in Filter','అందరు సభ్యులు')}</option>
            <option value="with_email" ${mode==='with_email'?'selected':''}>${tr('With Email Only','ఈమెయిల్ ఉన్నవారు మాత్రమే')}</option>
            <option value="due" ${mode==='due'?'selected':''}>${tr('Active Dues Only (Due > ₹0)','బకాయి ఉన్నవారు మాత్రమే')}</option>
            <option value="missing_app" ${mode==='missing_app'?'selected':''}>${tr('Missing Email / Application','ఈమెయిల్ / దరఖాస్తు లేనివారు')}</option>
          </select>
        </div>
        <div>
          <label for="nt_q">${tr('Search Name / Mobile / Email','పేరు / మొబైల్ వెతకండి')}</label>
          <input id="nt_q" data-live="1" value="${esc(search)}" placeholder="${tr('Filter specific borrower...','పేరు లేదా నంబర్...')}" oninput="window.ntQ=this.value;clearTimeout(window.dt);window.dt=setTimeout(()=>{draw();const i=$('#nt_q');if(i){i.focus();i.setSelectionRange(window.ntQ.length,window.ntQ.length)}},250)">
        </div>
      </div>
    </div>

    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px">
        <h3 style="margin:0">${tr('Compose Notification Email & In-App Alert','ఈమెయిల్ & యాప్ నోటీసు సందేశం')}</h3>
        <div class="row" style="gap:6px">
          <button class="pill ${(window.ntPreset||'')==='due_reminder'?'on':''}" onclick="applyBroadcastTemplate('due_reminder')">${tr('Payment Reminder','వాయిదా రిమైండర్')}</button>
          <button class="pill ${(window.ntPreset||'')==='app_request'?'on':''}" onclick="applyBroadcastTemplate('app_request')">${tr('Ask Application & Email','దరఖాస్తు & ఈమెయిల్ అడుగు')}</button>
          <button class="pill ${(window.ntPreset||'')==='general'?'on':''}" onclick="applyBroadcastTemplate('general')">${tr('General Notice','సాధారణ నోటీసు')}</button>
        </div>
      </div>

      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr));gap:10px">
        <div>
          <label for="nt_sub">${tr('Email Subject / Alert Title *','సబ్జెక్ట్ / శీర్షిక *')}</label>
          <input id="nt_sub" value="${esc(subVal)}" oninput="window.ntSub=this.value">
        </div>
        <div>
          <label for="nt_badge">${tr('Email Top Badge','బ్యాడ్జ్')}</label>
          <input id="nt_badge" value="${esc(badgeVal)}" oninput="window.ntBadge=this.value">
        </div>
      </div>

      <label for="nt_msg" style="margin-top:8px">${tr('Message Body (Sent via Verified Notification Desk to Each Borrower) *','సందేశం (ప్రతి సభ్యుని ఈమెయిల్‌కు వెళ్తుంది) *')}</label>
      <textarea id="nt_msg" rows="3" oninput="window.ntMsg=this.value">${esc(msgVal)}</textarea>

      ${(() => {
        const flags = getNtFieldFlags();
        const sampleM = chosen[0] || ms[0] || null;
        const prev = buildNtSampleLines(sampleM, flags);
        return `
          <div style="background:var(--well);border:1px solid var(--line);border-radius:6px;padding:12px;margin-top:10px">
            <div style="font-size:11.5px;font-weight:800;letter-spacing:.6px;text-transform:uppercase;color:var(--brass);margin-bottom:8px">${tr('Personal Borrower Details to Include Automatically in Each Email','ప్రతి సభ్యుని ఈమెయిల్‌లో జతచేయవలసిన వ్యక్తిగత వివరాలు (చెక్ బాక్స్ ఎంచుకోండి)')}</div>
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,215px),1fr));gap:8px">
              <label class="chk" style="margin:0"><input type="checkbox" id="nt_f_bal" ${flags.balanceLeft?'checked':''} onchange="toggleBroadcastField('balanceLeft',this.checked)"><span>${tr('Balance Due / Amount Left (₹)','మిగిలిన బకాయి మొత్తం (₹)')}</span></label>
              <label class="chk" style="margin:0"><input type="checkbox" id="nt_f_paid" ${flags.totalPaid?'checked':''} onchange="toggleBroadcastField('totalPaid',this.checked)"><span>${tr('Total Amount Paid So Far (₹)','ఇప్పటివరకు చెల్లించిన మొత్తం (₹)')}</span></label>
              <label class="chk" style="margin:0"><input type="checkbox" id="nt_f_prin" ${flags.loanPrincipal?'checked':''} onchange="toggleBroadcastField('loanPrincipal',this.checked)"><span>${tr('Loan Principal & Total Repayable','రుణ అసలు & మొత్తం బకాయి')}</span></label>
              <label class="chk" style="margin:0"><input type="checkbox" id="nt_f_inst" ${flags.installment?'checked':''} onchange="toggleBroadcastField('installment',this.checked)"><span>${tr('Weekly Installment & Weeks Left','వారపు వాయిదా & మిగిలిన వారాలు')}</span></label>
              <label class="chk" style="margin:0"><input type="checkbox" id="nt_f_vil" ${flags.villageDay?'checked':''} onchange="toggleBroadcastField('villageDay',this.checked)"><span>${tr('Village & Collection Day','గ్రామం & వసూలు రోజు')}</span></label>
              <label class="chk" style="margin:0"><input type="checkbox" id="nt_f_note" ${flags.summaryNote?'checked':''} onchange="toggleBroadcastField('summaryNote',this.checked)"><span>${tr('Add Account Summary inside Message & App Alert','సందేశంలో ఖాతా సారాంశం జతచేయి')}</span></label>
            </div>
            ${sampleM ? `
              <div style="margin-top:10px;padding:10px 12px;border-radius:6px;background:var(--card);border:1px dashed var(--line-strong);font-size:12px">
                <div style="font-size:10.5px;font-weight:800;color:var(--ok);letter-spacing:.5px;text-transform:uppercase;margin-bottom:4px">${tr('Live Preview for First Selected Borrower:','మొదటి సభ్యునికి వెళ్లే ఈమెయిల్ నమూనా:')} ${esc(nm(sampleM))}</div>
                <div class="mute" style="line-height:1.5;margin-bottom:6px">${esc(msgVal)}${(flags.summaryNote && prev.summaryParts.length) ? `<br><b style="color:var(--ink)">Account Summary:</b> ${esc(prev.summaryParts.join(' · '))}` : ''}</div>
                <div style="display:flex;flex-wrap:wrap;gap:6px">${prev.rows.map(([k, v]) => `<span class="chip" style="font-size:11px"><b>${esc(k)}:</b> ${esc(v)}</span>`).join('')}</div>
              </div>
            ` : ''}
          </div>
          <div style="display:grid;gap:6px;margin-top:10px">
            <label class="chk" style="margin:0"><input type="checkbox" id="nt_send_email" checked><span>${tr(`Send Official Email to ${withEmailCount} selected borrower(s) with valid Email`, `ఈమెయిల్ ఉన్న ${withEmailCount} మందికి అధికారిక ఈమెయిల్ పంపండి`)}</span></label>
            <label class="chk" style="margin:0"><input type="checkbox" id="nt_send_inapp" checked><span>${tr(`Also send personalized In-App Khata Notice to all ${chosen.length} selected borrower(s)`, `ఎంచుకున్న ${chosen.length} మంది ఖాతాలో యాప్ నోటీసు కూడా పంపండి`)}</span></label>
            <label class="chk" style="margin:0"><input type="checkbox" id="nt_req_ack" checked><span>${tr('Require borrower to tick Acknowledge popup when they open the app','సభ్యులు యాప్ తెరిచిన వెంటనే Acknowledge టిక్ చేసే వరకు పాప్-అప్ చూపించు')}</span></label>
          </div>
        `;
      })()}

      <div class="err" id="nt_err" style="margin-top:8px"></div>
      <div class="row" style="margin-top:12px">
        <button class="gold grow" id="nt_send_btn" onclick="sendBroadcastEmails()">${tr(`Send Email & Notices to ${chosen.length} Filtered Borrower(s) ✓`, `ఎంచుకున్న ${chosen.length} మందికి ఈమెయిల్ & నోటీసు పంపండి ✓`)}</button>
      </div>
    </div>

    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px">
        <h3 style="margin:0">${tr('Matching Recipients','సరిపోలే సభ్యుల జాబితా')} (${chosen.length}/${ms.length})</h3>
        <span class="mute" style="font-size:12px">${tr('Check/uncheck individual borrowers before sending','పంపే ముందు సభ్యులను ఎంచుకోండి లేదా తీసివేయండి')}</span>
      </div>
      ${ms.map(m => {
        const isChecked = selSet ? selSet.has(m.id) : true;
        const v = vil(m.vid);
        const d = due(m);
        const hasValidEmail = Boolean(m.email && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(m.email));
        return `<div class="item">
          <div style="display:flex;align-items:center;gap:10px;flex:1;min-width:220px">
            <input type="checkbox" ${isChecked ? 'checked' : ''} onchange="toggleBroadcastMember('${m.id}', this.checked)" style="width:18px;height:18px;flex-shrink:0" aria-label="Select ${esc(nm(m))}">
            <div>
              <b>${esc(nm(m))}</b> <span class="mute">· ${esc(vl(v))} · ${esc(m.phone)}</span>
              <div class="row" style="gap:6px;margin-top:3px">
                ${hasValidEmail ? `<span class="chip ok" style="font-size:11px">${esc(m.email)}</span>` : `<span class="chip warn" style="font-size:11px">${tr('No Email Registered','ఈమెయిల్ లేదు')}</span>`}
                ${d > 0 ? `<span class="chip" style="font-size:11px">${tr('Due','బకాయి')}: ${inr(d)}</span>` : `<span class="chip" style="font-size:11px">${tr('No Due','బకాయి లేదు')}</span>`}
              </div>
            </div>
          </div>
          <div class="row">
            <button class="ghost" style="padding:6px 10px;font-size:12px" onclick="openApplicationForm('${m.id}')">${hasValidEmail ? tr('Edit Details','వివరాలు మార్చు') : tr('+ Add Email','+ ఈమెయిల్ జతచేయి')}</button>
          </div>
        </div>`;
      }).join('') || emptyStateHtml({
        compact: true,
        tag: tr('NO RECIPIENTS','సభ్యులు లేరు'),
        title: tr('No borrowers match this village or group filter','ఈ ఫిల్టర్‌లో సభ్యులు ఎవరూ లేరు'),
        desc: tr('Reset the village dropdown or group filter to select borrowers.','అన్ని గ్రామాలను చూడటానికి ఫిల్టర్ మార్చండి.'),
        actionsHtml: `<button class="gold" onclick="window.ntVid='all';window.ntMode='all';window.ntQ='';window.ntSelected=null;draw()">${tr('Show All Borrowers','అందరినీ చూడు')}</button>`
      })}
    </div>

    ${customerLogs.length ? `
      <div class="card">
        <h3 style="margin-bottom:8px">${tr('Recent Customer Email Dispatch Log','ఇటీవలి కస్టమర్ ఈమెయిల్ లాగ్')}</h3>
        ${customerLogs.map(l => `
          <div class="item">
            <div>
              <b>${esc(l.to || '')}</b> <span class="mute">· ${esc(l.subject || '')}</span>
              <div class="mute" style="font-size:11.5px">${new Date(l.ts).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})}${l.error ? ' · ' + esc(l.error) : ''}</div>
            </div>
            <span class="chip ${l.ok ? 'ok' : 'bad-t'}">${esc(l.code || (l.ok ? 'SENT' : 'FAILED'))}</span>
          </div>
        `).join('')}
      </div>
    ` : ''}
    `}
  `;
}

/* Members */
function vMb(){const ms=active().filter(m=>(memV==='all'||m.vid===memV)&&(!q||(m.name+m.te+m.phone).toLowerCase().includes(q.toLowerCase())));
const needAppCount=active().filter(m=>!m.email||!m.appSubmitted).length;
return `${needAppCount>0&&U.role==='a'?`<div class="card" style="margin-bottom:12px;border-left:4px solid var(--brass);display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px"><div><b>${needAppCount} ${tr('Existing Applicant(s) Missing Full Application / Email','మంది పాత సభ్యులు పూర్తి దరఖాస్తు & ఈమెయిల్ ఇంకా నమోదు చేయలేదు')}</b><div class="mute" style="font-size:12.5px">${tr('Ask all existing borrowers to submit their Email ID & full details so notifications reach their inbox.','అన్ని నోటిఫికేషన్లు వారి ఈమెయిల్‌కు వెళ్ళడానికి వారిని వివరాలు సమర్పించమని కోరండి.')}</div></div><button class="gold" onclick="askExistingApplicants()">${tr('Ask All Existing Applicants to Submit','అందరినీ దరఖాస్తు అడగండి')}</button></div>`:''}
<div class="row"><select onchange="setMemVillage(this.value)"><option value="all" ${memV==='all'?'selected':''}>${tr('All villages','అన్ని గ్రామాలు')}</option>${S.villages.map(v=>`<option value="${v.id}" ${v.id===memV?'selected':''}>${esc(vl(v))}</option>`).join('')}</select>
<input class="grow" data-live="1" placeholder="${tr('Search member','సభ్యుని వెతకండి')}" value="${esc(q)}" oninput="setSearchQ(this.value)">
<button class="gold" onclick="addMM()">${tr('+ Add member','+ సభ్యుడిని చేర్చండి')}</button><button class="ghost" onclick="addVM()">${tr('+ Add village','+ గ్రామాన్ని చేర్చండి')}</button></div>
<div class="card" style="margin-top:12px">${renderMemberAutocompleteDatalist()}${(()=>{const mbPaged=renderListSliceWithPager('mb_members',ms,m=>{const isBlk=Boolean(m.blocked||(S.blockedPhones&&S.blockedPhones[m.phone]));const k=S.kyc&&S.kyc[m.id];const kVerified=Boolean(k&&k.status==='verified'&&!k.redo);const kSubmitted=Boolean(k&&k.status==='submitted'&&!k.redo);const kReq=Boolean(k&&(k.redo||k.signRequested)&&!kVerified);
const dobTxt = m.dob ? esc(m.dob) : tr('DOB Missing','DOB లేదు');
const aadTxt = m.aadhaarLast4 ? 'XXXX-' + esc(m.aadhaarLast4) : (k && k.aadhaar ? 'XXXX-' + esc(k.aadhaar) : '-');
const occTxt = m.occupation ? esc(m.occupation) : '-';
const incTxt = m.income ? inr(m.income) + '/mo' : '';
const addrTxt = m.address || (k && k.addr) || '';
return `<div class="item" style="flex-wrap:wrap;gap:10px"><div style="flex:1;min-width:250px"><b>${esc(nm(m))}</b> <span class="mute">· ${esc(vl(vil(m.vid)))} · ${esc(m.phone)}</span> ${m.email?`<span class="chip ok" style="font-size:11px">${esc(m.email)}</span>`:`<span class="chip warn" style="font-size:11px">${tr('App & Email Missing','దరఖాస్తు & ఈమెయిల్ లేదు')}</span>`} ${isBlk?`<span class="chip bad-t">${tr('Blocked','బ్లాక్')}</span>`:''} ${m.deviceLock?`<span class="chip ok">${tr('Device Lock ON','పరికర లాక్ ఆన్')}</span>`:''} ${kVerified?`<span class="chip ok">${tr('Docs Locked ✓','డాక్స్ లాక్ ✓')}</span>`:kSubmitted?`<span class="chip warn">${tr('Verify Docs','డాక్స్ పరిశీలన')}</span>`:kReq?`<span class="chip bad-t">${tr('Sign Requested','సంతకం కోరబడింది')}</span>`:`<span class="chip">${tr('Docs Pending','డాక్స్ లేవు')}</span>`} ${renderCustomDataTags(m.customData)}
<div class="mute" style="font-size:12px;margin-top:3px"><b>DOB:</b> ${dobTxt} · <b>${tr('Occupation','వృత్తి')}:</b> ${occTxt}${incTxt?' ('+incTxt+')':''} · <b>Aadhaar:</b> ${aadTxt}${addrTxt?' · <b>'+tr('Addr','చిరునామా')+':</b> '+esc(addrTxt):''}</div>
<div class="mute" style="font-size:11.5px;margin-top:2px">${(m.pass||m.hasPass)?tr('PIN: Set ✓','పిన్: సెట్ చేయబడింది ✓'):tr('PIN: Not set','పిన్: ఇంకా సెట్ చేయలేదు')}${m.appSubmitted?' · '+tr('App Submitted ✓','దరఖాస్తు సమర్పించబడింది ✓'):''}${m.lastLogin&&m.lastLogin.ts?' · '+tr('Last Login:','చివరి లాగిన్:')+' '+new Date(m.lastLogin.ts).toLocaleDateString('en-IN',{timeZone:'Asia/Kolkata'}):''}${m.guarantor&&m.guarantor.name?` · <b style="color:var(--ok)">Co-Borrower:</b> ${esc(m.guarantor.name)} (${esc(m.guarantor.phone||'-')})${getGuarantorHistoryList(m.id).length>1?` [${getGuarantorHistoryList(m.id).length} hist]`:''}`:''}</div></div>
<div class="row">
  <button class="gold" onclick="viewCustomerDetailsM('${m.id}')" title="${tr('View Full Customer Profile & KYC Records','పూర్తి కస్టమర్ వివరాలు & KYC రికార్డులు చూడండి')}">${tr('Details & KYC','వివరాలు & KYC')}</button>
  <button class="ghost" onclick="resetMemberPass('${m.id}')" title="Reset Customer PIN">${tr('Reset PIN','పిన్ రీసెట్')}</button>
  ${m.deviceLock?`<button class="ghost" onclick="resetMemberDeviceLock('${m.id}')" title="Allow Customer on a New Phone">${tr('Unlock Device','పరికరం అన్‌లాక్')}</button>`:''}
  <button class="ghost" onclick="kycM('${m.id}')">${tr('KYC / Docs','KYC / డాక్స్')}</button>
  <button class="ghost" style="border-color:var(--brass);color:var(--brass)" onclick="requestSignDocsM('${m.id}')" title="${tr('Ask borrower to sign & upload Aadhaar + Thumb Xerox','సంతకం, ఆధార్ & వేలిముద్ర జిరాక్స్ అడగండి')}">${tr('Request Sign','సంతకం అడుగు')}</button>
  ${loanOf(m).repay > 0 ? `<button class="ghost" onclick="editLoanM('${m.id}')">${tr('Edit Loan','రుణం సవరించు')}</button>` : ''}<button class="ghost" onclick="editMM('${m.id}')">${tr('Edit','సవరించు')}</button>
  ${isBlk?`<button class="ghost" style="color:var(--ok);border-color:var(--ok)" data-ph="${esc(m.phone)}" onclick="unblockPhone(this.dataset.ph)">${tr('Unblock','అన్‌బ్లాక్')}</button>`:`<button class="ghost" style="color:var(--bad);border-color:var(--bad)" data-ph="${esc(m.phone)}" data-nm="${esc(m.name)}" onclick="blockPhonePrompt(this.dataset.ph,this.dataset.nm)">${tr('Block','బ్లాక్')}</button>`}
  <button class="ghost" onclick="archM('${m.id}')">${tr('Archive','ఆర్కైవ్')}</button>
</div></div>`;},{limit:10});return mbPaged.html||emptyStateHtml({
  compact: true,
  tag: (q||memV!=='all') ? tr('NO MATCHES','సరిపోలే సభ్యులు లేరు') : tr('NO MEMBERS','సభ్యులు లేరు'),
  title: (q||memV!=='all') ? tr('No active members match this village/search','ఈ గ్రామం లేదా పేరుతో సభ్యులు కనబడలేదు') : tr('No active members registered yet','ఇంకా ఎవరూ సభ్యులు నమోదు కాలేదు'),
  desc: (q||memV!=='all') ? tr('Reset the village dropdown and search query, or register a new borrower.','ఫిల్టర్లు తొలగించండి లేదా కొత్త సభ్యుడిని చేర్చండి.') : tr('Add villages and register borrowers to manage loans and KYC.','రుణాలు మరియు KYC నిర్వహించడానికి గ్రామాలను, సభ్యులను చేర్చండి.'),
  actionsHtml: (q||memV!=='all')
    ? `<button class="gold" onclick="resetMemFilters()">${tr('Reset Search & Village','ఫిల్టర్ రీసెట్')}</button>`
    : `<button class="gold" onclick="addMM()">+ ${tr('Add Member','సభ్యుడిని చేర్చు')}</button><button class="ghost" onclick="addVM()">+ ${tr('Add Village','గ్రామాన్ని చేర్చు')}</button>`
})+mbPaged.pagerHtml;})()}</div>`}

function resetMemberPass(id){
  const m=mem(id);
  if(!m)return;
  if(confirm(`${tr('Reset PIN & Unlock Devices for','పిన్ రీసెట్ చేయాలా')} ${m.name}?`)){
    m.pass='';
    m.hasPass=false;
    m.deviceLock=false;
    m.trustedDevices=[];
    m.secVer=(m.secVer||1)+1;
    save();
    toast(tr('Customer PIN & device lock reset. They can set a new PIN on next login.','కస్టమర్ పిన్ & పరికర లాక్ రీసెట్ చేయబడింది.'));
    draw();
  }
}

function resetMemberDeviceLock(id){
  const m=mem(id);
  if(!m)return;
  m.deviceLock=false;
  m.trustedDevices=[];
  m.secVer=(m.secVer||1)+1;
  save();
  toast(tr('Trusted device lock cleared for '+m.name, m.name+' కోసం పరికర లాక్ తొలగించబడింది'));
  draw();
}

function addMM(){openM(`<h3>${tr('Add new member','కొత్త సభ్యుడిని చేర్చండి')}</h3>
<label for="mn">${tr('Name (English)','పేరు (ఇంగ్లీష్)')}</label><input id="mn"><label for="mt">${tr('Name (Telugu)','పేరు (తెలుగు)')}</label><input id="mt">
<label for="mp">${tr('Mobile number (10 digits)','మొబైల్ నంబర్ (10 అంకెలు)')}</label><input id="mp" maxlength="10" inputmode="numeric">
<label for="m_em">${tr('Email Address (Optional)','ఈమెయిల్ (ఐచ్ఛికం)')}</label><input id="m_em" type="email" placeholder="name@gmail.com">
<label for="mv">${tr('Village','గ్రామం')}</label><select id="mv">${S.villages.map(v=>`<option value="${v.id}">${esc(vl(v))}</option>`).join('')}</select>
${renderCustomFieldInputs({})}
<div class="err" id="me"></div><div class="row" style="margin-top:10px"><button class="ghost" onclick="closeM()">${tr('Cancel','రద్దు')}</button><button class="gold grow" onclick="saveNewM()">${tr('Save member','భద్రపరచు')}</button></div>`)}
function saveNewM(){const n=$('#mn').value.trim(),t=$('#mt').value.trim(),p=$('#mp').value.trim(),em=($('#m_em')?.value||'').trim().toLowerCase(),v=$('#mv').value;
if(!n||!p||!/^\d{10}$/.test(p))return $('#me').textContent=tr('Enter a valid name and 10-digit number','సరైన పేరు మరియు 10 అంకెల నంబర్ నమోదు చేయండి');
if(em&&!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(em))return $('#me').textContent=tr('Enter a valid email address','సరైన ఈమెయిల్ నమోదు చేయండి');
const cfRead=readCustomFieldInputs();if(!cfRead.ok)return $('#me').textContent=cfRead.error;
if(S.members.some(m=>m.phone===p&&!m.arch))return $('#me').textContent=tr('A member with this phone already exists','ఈ ఫోన్ నంబర్‌తో సభ్యుడు ఇప్పటికే ఉన్నారు');
S.members.push({id:uid(),name:n,te:t||n,phone:p,email:em||'',vid:v,customData:cfRead.data||{},pass:'',arch:false});save();closeM();toast(tr('Member added','సభ్యుడు చేర్చబడ్డాడు'));draw()}
function editMM(id){const m=mem(id);if(!m)return toast(tr('Member not found','సభ్యుడు కనుగొనబడలేదు'));openM(`<h3>${tr('Edit member','సభ్యుని వివరాలు సవరించండి')}</h3>
<label for="mn">${tr('Name (English)','పేరు (ఇంగ్లీష్)')}</label><input id="mn" value="${esc(m.name)}"><label for="mt">${tr('Name (Telugu)','పేరు (తెలుగు)')}</label><input id="mt" value="${esc(m.te)}">
<label for="mp">${tr('Mobile number','మొబైల్ నంబర్')}</label><input id="mp" maxlength="10" inputmode="numeric" value="${esc(m.phone)}">
<label for="m_em">${tr('Email Address','ఈమెయిల్')}</label><input id="m_em" type="email" value="${esc(m.email||'')}" placeholder="name@gmail.com">
<div class="row">
  <div class="grow"><label for="m_dob">${tr('Date of Birth (DOB)','పుట్టిన తేదీ (DOB)')}</label><input id="m_dob" type="date" value="${esc(m.dob||'')}"></div>
  <div class="grow"><label for="m_aad">${tr('Aadhaar Last 4','ఆధార్ చివరి 4 అంకెలు')}</label><input id="m_aad" maxlength="4" inputmode="numeric" value="${esc(m.aadhaarLast4||'')}"></div>
</div>
<div class="row">
  <div class="grow"><label for="m_occ">${tr('Occupation','వృత్తి')}</label><input id="m_occ" value="${esc(m.occupation||'')}"></div>
  <div class="grow"><label for="m_inc">${tr('Monthly Income (₹)','నెలవారీ ఆదాయం (₹)')}</label><input id="m_inc" type="number" min="0" value="${esc(m.income||'')}"></div>
</div>
<label for="m_adr">${tr('Address','చిరునామా')}</label><input id="m_adr" value="${esc(m.address||'')}">
<label for="mv">${tr('Village','గ్రామం')}</label><select id="mv">${S.villages.map(v=>`<option value="${v.id}" ${v.id===m.vid?'selected':''}>${esc(vl(v))}</option>`).join('')}</select>
${renderCustomFieldInputs(m.customData)}
<div class="err" id="me"></div><div class="row" style="margin-top:10px"><button class="ghost" onclick="closeM()">${tr('Cancel','రద్దు')}</button><button class="gold grow" onclick="saveEditM('${id}')">${tr('Save changes','మార్పులు భద్రపరచు')}</button></div>`)}
function saveEditM(id){const m=mem(id),n=$('#mn').value.trim(),t=$('#mt').value.trim(),p=$('#mp').value.trim(),em=($('#m_em')?.value||'').trim().toLowerCase(),v=$('#mv').value;
const dob=($('#m_dob')?.value||'').trim(),aad=($('#m_aad')?.value||'').replace(/\D+/g,'').slice(-4),occ=($('#m_occ')?.value||'').trim(),inc=Number($('#m_inc')?.value||0),adr=($('#m_adr')?.value||'').trim();
if(!n||!p||!/^\d{10}$/.test(p))return $('#me').textContent=tr('Enter a valid name and 10-digit number','సరైన పేరు మరియు 10 అంకెల నంబర్ నమోదు చేయండి');
if(em&&!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(em))return $('#me').textContent=tr('Enter a valid email address','సరైన ఈమెయిల్ నమోదు చేయండి');
if(dob){const dc=parseValidDobClient(dob);if(!dc.ok)return $('#me').textContent=dc.error;}
const cfRead=readCustomFieldInputs();if(!cfRead.ok)return $('#me').textContent=cfRead.error;
m.name=n;m.te=t||n;m.phone=p;m.email=em||m.email||'';if(dob){m.dob=dob;m.hasDob=true;}if(aad)m.aadhaarLast4=aad;if(occ)m.occupation=occ;if(inc>0)m.income=inc;if(adr)m.address=adr;m.vid=v;m.customData=Object.assign({},m.customData||{},cfRead.data||{});save();closeM();toast(tr('Member updated','సభ్యుని వివరాలు మారాయి'));draw()}
function archM(id){const m=mem(id);if(due(m)>0)return toast(tr('Cannot archive member with an active due','బకాయి ఉన్న సభ్యుడిని ఆర్కైవ్ చేయలేరు'));if(confirm(tr('Archive this member?','ఈ సభ్యుడిని ఆర్కైవ్ చేయాలా?'))){m.arch=true;save();toast(tr('Member archived','ఆర్కైవ్ చేయబడింది'));draw()}}
function addVM(){openM(`<h3>${tr('Add village','గ్రామాన్ని చేర్చండి')}</h3>
<label for="vn">${tr('Village name (English)','గ్రామం పేరు (ఇంగ్లీష్)')}</label><input id="vn"><label for="vt">${tr('Village name (Telugu)','గ్రామం పేరు (తెలుగు)')}</label><input id="vt">
<label for="vd">${tr('Collection day','వసూలు రోజు')}</label><select id="vd">${Object.keys(DAYS).map(d=>`<option value="${d}">${day(d)}</option>`).join('')}</select>
<div class="err" id="ve"></div><div class="row" style="margin-top:10px"><button class="ghost" onclick="closeM()">${tr('Cancel','రద్దు')}</button><button class="gold grow" onclick="saveNewV()">${tr('Save village','గ్రామం భద్రపరచు')}</button></div>`)}
function saveNewV(){const n=$('#vn').value.trim(),t=$('#vt').value.trim(),d=$('#vd').value;if(!n)return $('#ve').textContent=tr('Enter village name','గ్రామం పేరు నమోదు చేయండి');
S.villages.push({id:uid(),name:n,te:t||n,day:d});save();closeM();toast(tr('Village added','గ్రామం చేర్చబడింది'));draw()}

/* Verify proofs & KYC */
function vAc(){
  const P = S.proofs.slice().reverse();
  const kycList = Object.entries(S.kyc || {}).filter(([mid, k]) => k && mem(mid));
  const pendingKyc = kycList.filter(([mid, k]) => k.status === 'submitted' && !k.redo);
  const pendingProofs = P.filter(p => (p.status === 'pending' || p.status === 'waiting'));

  return `
    <!-- Borrower Digital KYC, Aadhaar & Signed Thumb Xerox Submissions -->
    <div class="card" style="border-top:3px solid var(--brass);margin-bottom:18px">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
        <div>
          <h3 style="margin:0">${tr('KYC, Aadhaar & Signed Xerox Verification Queue','KYC, ఆధార్ & సంతకం జిరాక్స్ ధృవీకరణ')}</h3>
          <p class="mute" style="margin:4px 0 0">${tr('Verify borrower Aadhaar photo, signed & thumb-stamped xerox copy, and digital signature before locking.','ఆధార్ ఫోటో, సంతకం మరియు బొటనవేలి ముద్రతో కూడిన జిరాక్స్ కాపీని పరిశీలించి ధృవీకరించి లాక్ చేయండి.')}</p>
        </div>
        ${pendingKyc.length > 0 ? `<span class="chip warn">${pendingKyc.length} ${tr('Pending Verify','పరిశీలనలో ఉన్నాయి')}</span>` : `<span class="chip ok">${tr('Queue Clear','అన్నీ క్లియర్')} ✓</span>`}
      </div>

      <div style="margin-top:14px">
        ${kycList.length ? kycList.map(([mid, k]) => {
          const m = mem(mid);
          const v = m ? vil(m.vid) : null;
          const isPending = k.status === 'submitted' && !k.redo;
          const isVerified = k.status === 'verified' && !k.redo;
          const aImg = safeMediaUrl(k.aadharPhoto || k.photo || '');
          const xImg = safeMediaUrl(k.xeroxPhoto || '');
          const sImg = safeMediaUrl(k.digSign || '');
          return `
            <div class="item" style="flex-wrap:wrap;gap:12px;background:${isPending ? 'rgba(229,9,20,0.08)' : 'transparent'};padding:12px 14px;border-radius:8px;margin-bottom:8px;border:1px solid ${isPending ? 'var(--brass)' : 'var(--line)'}">
              <div style="display:flex;align-items:center;gap:12px;flex:1;min-width:260px">
                <div style="display:flex;gap:6px;flex-shrink:0">
                  ${aImg ? `<img src="${aImg}" alt="Aadhaar" loading="lazy" decoding="async" onclick="kycM('${mid}')" style="width:46px;height:46px;border-radius:5px;object-fit:cover;cursor:pointer;border:1.5px solid var(--line)" title="${tr('Aadhaar Photo','ఆధార్ ఫోటో')}">` : ''}
                  ${xImg ? `<img src="${xImg}" alt="Xerox" loading="lazy" decoding="async" onclick="kycM('${mid}')" style="width:46px;height:46px;border-radius:5px;object-fit:cover;cursor:pointer;border:1.5px solid var(--brass)" title="${tr('Signed & Thumb Xerox','సంతకం & వేలిముద్ర జిరాక్స్')}">` : ''}
                  ${sImg ? `<img src="${sImg}" alt="Sign" loading="lazy" decoding="async" onclick="kycM('${mid}')" style="width:68px;height:46px;border-radius:5px;object-fit:contain;cursor:pointer;background:#FFFFFF;border:1.5px solid var(--line)" title="${tr('Digital Signature','డిజిటల్ సంతకం')}">` : ''}
                </div>
                <div>
                  <b>${esc(nm(m))}</b> · ${esc(m.phone)} ${v ? `· <span class="mute">${esc(vl(v))}</span>` : ''}
                  <div class="mute" style="font-size:12px;margin-top:2px"><b>DOB:</b> ${esc(m.dob || '-')} · <b>${tr('Email','ఈమెయిల్')}:</b> ${esc(m.email || '-')} · <b>${tr('Occ','వృత్తి')}:</b> ${esc(m.occupation || '-')}</div>
                  <div class="mute" style="margin-top:2px"><b>Address:</b> ${esc(k.addr || m.address || '-')} · <b>Aadhaar:</b> XXXX-XXXX-${esc(k.aadhaar || m.aadhaarLast4 || 'XXXX')}</div>
                  <div class="mute" style="font-size:11px;margin-top:3px">
                    ${isVerified ? `<span style="color:var(--ok);font-weight:700">✓ ${tr('Verified & Locked','ధృవీకరించబడింది & లాక్ చేయబడింది')}</span>`
                      : k.redo ? `<span style="color:var(--bad);font-weight:700">! ${k.signRequested ? tr('Sign & Docs Requested (Waiting Borrower)','సంతకం & డాక్స్ కోసం వేచి ఉంది') : tr('Re-Upload Requested','మళ్లీ అప్‌లోడ్ కోరబడింది')}</span>`
                      : `<span style="color:var(--warn);font-weight:700">● ${tr('Submitted · Pending Verify & Lock','సమర్పించబడింది · ధృవీకరణ కోసం వేచి ఉంది')}</span>`}
                    ${(k.hasXerox || xImg) ? ` · <span style="color:var(--ok)">Xerox+Thumb ✓</span>` : ` · <span style="color:var(--mute)">No Xerox</span>`}
                    ${(k.hasSign || sImg) ? ` · <span style="color:var(--ok)">Signed ✓</span>` : ''}
                  </div>
                </div>
              </div>
              <div class="row">
                <button class="ghost" onclick="viewCustomerDetailsM('${mid}')">${tr('Customer Details','కస్టమర్ వివరాలు')}</button>
                <button class="ghost" onclick="kycM('${mid}')">${tr('View Full Docs','పూర్తి డాక్స్ చూడు')}</button>
                ${isPending ? `
                  <button class="ghost" onclick="kycReuploadPrompt('${mid}')">${tr('Request Re-Upload','మళ్లీ అడుగు')}</button>
                  <button class="gold" onclick="kycR('${mid}','verified')">${tr('Verify & Lock','ధృవీకరించి లాక్ చేయండి')}</button>
                ` : (!k.redo ? `<button class="ghost" onclick="requestSignDocsM('${mid}')">${tr('Request New Sign','కొత్త సంతకం అడుగు')}</button>` : '')}
              </div>
            </div>
          `;
        }).join('') : emptyStateHtml({
          compact: true,
          tag: tr('KYC QUEUE CLEAR', 'KYC క్యూ ఖాళీ'),
          title: tr('No KYC, Aadhaar, or Signed Xerox submissions yet', 'ఇంకా KYC, ఆధార్ లేదా సంతకం జిరాక్స్ సమర్పించబడలేదు'),
          desc: tr('When borrowers submit Aadhaar photos and signed thumb-stamped xerox copies, they will appear here for verification and locking.', 'రుణగ్రహీతలు ఆధార్ ఫోటో మరియు సంతకం జిరాక్స్ అప్‌లోడ్ చేసినప్పుడు ఇక్కడ కనిపిస్తాయి.')
        })}
      </div>
    </div>

    <!-- Payment Verification & Credit Agent -->
    ${(() => {
      const runs = Array.isArray(S.agentRuns) ? S.agentRuns : [];
      const lastRun = runs.length ? runs[runs.length - 1] : null;
      const flaggedProofs = P.filter(p => p.agentFlag && p.status === 'pending');
      return `<div class="card" style="border-top:3px solid var(--brass)">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
          <div>
            <div style="font-size:11px;font-weight:800;letter-spacing:.8px;text-transform:uppercase;color:var(--brass)">${tr('AUTOMATED VERIFICATION & CREDIT AGENT','ఆటోమేటెడ్ పేమెంట్ ఏజెంట్')}</div>
            <h3 style="margin:2px 0 4px">${tr('Verify Payment Proofs, Credit Accounts & Share Receipts','చెల్లింపు రుజువుల ధృవీకరణ, ఖాతా జమ & రసీదు షేరింగ్')}</h3>
          </div>
          <span class="chip ${pendingProofs.length ? 'warn' : 'ok'}">${pendingProofs.length} ${tr('Pending Proofs','పెండింగ్')}</span>
        </div>
        <p class="mute" style="font-size:12.5px;margin:4px 0 10px">${tr('Audits every submitted 12-digit UTR & amount, reconciles accepted receipts missing credits, credits borrower khatas, emails official receipts, and compiles today\'s 7:00 PM IST Evening Report.', 'ప్రతి 12-అంకెల UTR & మొత్తాన్ని తనిఖీ చేసి ఖాతాలో జమ చేస్తుంది, అధికారిక రసీదు ఈమెయిల్ చేస్తుంది మరియు సాయంత్రం 7:00 గం. రిపోర్ట్ తయారు చేస్తుంది.')}</p>
        <div class="row" style="gap:8px;flex-wrap:wrap">
          <button class="gold" id="agent_run_btn" onclick="runPaymentAgentNow(false)">${tr('Verify & Credit Pending Proofs + Sync Receipts ✓','రుజువులు ధృవీకరించి జమ & రసీదులు పంపు ✓')}</button>
          <button class="ghost" onclick="runPaymentAgentNow(true)">${tr('Dry-Run Audit Check','డ్రై-రన్ తనిఖీ')}</button>
          <button class="ghost" onclick="sendEveningReportNow(false)">${tr('Email Today\'s Evening Report →','ఈరోజు సాయంత్రం రిపోర్ట్ పంపు →')}</button>
        </div>
        ${flaggedProofs.length ? `<div style="margin-top:10px;padding:8px 10px;border-radius:6px;background:var(--warn-bg);border:1px solid var(--warn-border);font-size:12px"><b>${tr('Flagged for Manual Review','మాన్యువల్ తనిఖీ అవసరం')}:</b> ${flaggedProofs.map(fp => esc(nm(mem(fp.mid))) + ' (' + inr(fp.amt) + ': ' + esc(fp.agentFlag) + ')').join(' · ')}</div>` : ''}
        ${lastRun ? `<div class="mute" style="margin-top:8px;font-size:11.5px">${tr('Last Agent Run','చివరి ఏజెంట్ రన్')}: ${esc(new Date(lastRun.ts).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}))} · ${lastRun.verifiedCount || 0} verified · ${lastRun.reconciledCount || 0} reconciled · ${lastRun.flaggedCount || 0} flagged · Total ${inr(lastRun.totalCredited || 0)}</div>` : ''}
      </div>`;
    })()}

    <!-- Payment Proofs Section -->
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
        <h3 style="margin:0">${tr('Payment Proofs (UPI / Bank Screenshots)','చెల్లింపు రుజువులు (UPI స్క్రీన్‌షాట్లు)')}</h3>
        ${pendingProofs.length > 0 ? `<span class="chip warn">${pendingProofs.length} ${tr('Pending','పెండింగ్')}</span>` : `<span class="chip ok">${tr('All Proofs Cleared','అన్నీ క్లియర్ అయ్యాయి')} ✓</span>`}
      </div>

      <div style="margin-top:14px">
        ${P.map(p=>`<div class="item">
          <div>
            <b>${esc(nm(mem(p.mid)))}</b> · ${inr(p.amt)} ${p.noUtrMode ? `<span class="chip warn" style="font-size:10px">${tr('ZERO-UTR DIRECT UPI · CHECK BANK SMS','UTR లేని డైరెక్ట్ UPI · బ్యాంకు SMS చూడండి')}</span>` : `· ${esc(p.utr || '-')}`} ${p.gatewayApp?`<span class="chip ok" style="font-size:10px">${esc(p.gatewayApp)} · GangayaPay</span>`:''} ${p.submissionReceiptNo?`<span class="chip" style="font-size:10px">#${esc(p.submissionReceiptNo)}</span>`:''} ${p.receiptId ? `<span class="chip ok" style="font-size:10px">#${esc(p.receiptId)}</span>` : ''}
            <div class="mute">${p.d}${p.gatewayOrderId?' · Order: '+esc(p.gatewayOrderId):''} · ${p.status==='verified'?`<span style="color:var(--ok);font-weight:700">✓ ${tr('Verified','ధృవీకరించబడింది')}</span>`:p.status==='rejected'?`<span style="color:var(--bad);font-weight:700">✕ ${tr('Rejected','తిరస్కరించబడింది')}</span>`:tr('Awaiting Bank Check','బ్యాంకు నిర్ధారణ కోసం వేచి ఉంది')}${p.agentFlag && p.status==='pending' ? ` · <span style="color:var(--warn)">Flag: ${esc(p.agentFlag)}</span>` : ''}</div>
          </div>
          <div class="row">
            ${(p.img || p.hasImg) ? `<button class="ghost" onclick="viewP('${p.id}')">${tr('View proof','రుజువు చూడండి')}</button>` : ''}
            ${p.status==='pending' ? (
              p.gatewayOrderId
                ? `<button class="gold" onclick="confirmGatewayOrderAdmin('${esc(p.gatewayOrderId)}','${p.id}')">${tr('Confirm Received in Bank ✓','బ్యాంకులో జమ అయినట్లు నిర్ధారించు ✓')}</button><button class="bad" onclick="rejectGatewayOrderAdmin('${esc(p.gatewayOrderId)}','${p.id}')">${tr('Not Received','రాలేదు')}</button>`
                : `<button class="gold" onclick="appP('${p.id}')">${tr('Verify & credit','ధృవీకరించి జమ చేయి')}</button><button class="bad" onclick="rejPM('${p.id}')">${tr('Reject','తిరస్కరించు')}</button>`
            ) : ''}
          </div>
        </div>`).join('')||emptyStateHtml({
          compact: true,
          tag: tr('NO PROOFS PENDING', 'రుజువులు లేవు'),
          title: tr('No payment proofs or bank confirmations pending', 'ఇంకా చెల్లింపు రుజువులు లేదా నిర్ధారణలు లేవు'),
          desc: tr('Zero-UTR GangayaPay confirmation requests and UPI proofs will show up here for 1-tap Admin verification.', 'రుణగ్రహీతలు చెల్లించిన తర్వాత పంపే నిర్ధారణ అభ్యర్థనలు ఇక్కడ కనిపిస్తాయి.')
        })}
      </div>
    </div>

    <!-- Fixed Deposit (FD) & Recurring Deposit (RD) Proofs & Certificate Desk -->
    ${renderAdminDepositDeskHtml()}

    <!-- Full Customer KYC & Identity Directory -->
    <div class="card" style="margin-top:14px">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px">
        <div>
          <h3 style="margin:0">${tr('Customer KYC & Personal Details Directory','కస్టమర్ KYC & పూర్తి వివరాల డైరెక్టరీ')}</h3>
          <p class="mute" style="margin:2px 0 0;font-size:12.5px">${tr('Inspect any customer\'s DOB, address, occupation, Aadhaar reference, and uploaded KYC photos.','ప్రతి కస్టమర్ యొక్క పుట్టిన తేదీ (DOB), చిరునామా, ఆధార్ నం. మరియు KYC పత్రాలను ఇక్కడ చూడండి.')}</p>
        </div>
        <span class="chip">${active().length} ${tr('Members','సభ్యులు')}</span>
      </div>
      ${active().map(m => {
        const k = (S.kyc || {})[m.id];
        const kOk = Boolean(k && k.status === 'verified' && !k.redo);
        const kSub = Boolean(k && k.status === 'submitted' && !k.redo);
        return `<div class="item" style="flex-wrap:wrap;gap:8px">
          <div>
            <b>${esc(nm(m))}</b> · ${esc(m.phone)} · <span class="mute">${esc(vl(vil(m.vid)))}</span>
            <span class="chip ${kOk?'ok':kSub?'warn':''}" style="font-size:10px">${kOk ? 'KYC Verified ✓' : kSub ? 'KYC Submitted' : tr('Profile Only','ప్రొఫైల్ మాత్రమే')}</span>
            <div class="mute" style="font-size:12px;margin-top:2px"><b>DOB:</b> ${esc(m.dob || '-')} · <b>${tr('Email','ఈమెయిల్')}:</b> ${esc(m.email || '-')} · <b>${tr('Occ','వృత్తి')}:</b> ${esc(m.occupation || '-')} · <b>Aadhaar:</b> XXXX-${esc((k && k.aadhaar) || m.aadhaarLast4 || 'XXXX')}</div>
          </div>
          <div class="row">
            <button class="gold" onclick="viewCustomerDetailsM('${m.id}')">${tr('Customer Details','కస్టమర్ వివరాలు')}</button>
            <button class="ghost" onclick="kycM('${m.id}')">${tr('KYC / Docs','KYC / డాక్స్')}</button>
          </div>
        </div>`;
      }).join('')}
    </div>
  `;
}
async function appP(id){if(!takeActionLock('pf_'+id))return;const p=S.proofs.find(x=>x.id===id),m=p?mem(p.mid):null;if(!p||p.status!=='pending')return;
if(p.gatewayOrderId){return confirmGatewayOrderAdmin(p.gatewayOrderId,p.id);}
if(_nativeFetch||typeof fetch==='function'){
  try{
    const errChk=m?chk(m,p.amt,p.utr):'Unknown member';
    if(errChk)return toast(errChk);
    const rcptNo='RCPT'+String(Date.now()).slice(-6);
    const res=await safeFetch('/api/db',{method:'POST',credentials:'same-origin',headers:getStaffHeaders({'Content-Type':'application/json'}),body:JSON.stringify(Object.assign({action:'record_payment',mid:p.mid,amt:Number(p.amt),mode:'upi',utr:p.utr||'',proofId:p.id,by:'Client',receiptId:rcptNo,sendEmail:true},getApiAuthPayload()))});
    const out=res?await res.json().catch(()=>null):null;
    if(!res||!res.ok||!out||!out.ok)return toast((out&&out.error)||tr('Server sync failed — proof NOT approved','సర్వర్ సింక్ విఫలమైంది — మళ్లీ ప్రయత్నించండి'));
    if(!S.txns.some(x=>x&&x.id===out.txn.id))S.txns.push(out.txn);
    if(!S.rcpts.some(x=>x&&x.id===out.rcpt.id))S.rcpts.push(out.rcpt);
    const now=Date.now();p.status='verified';p.updatedAt=now;p.ts=Math.max(p.ts||0,now);p.receiptId=out.rcpt.id;
    note(p.mid,`UPI payment of Rs. ${p.amt} verified & credited. Receipt #${out.rcpt.id}.`,`మీ ${inr(p.amt)} UPI చెల్లింపు ధృవీకరించబడి జమ చేయబడింది. రసీదు #${out.rcpt.id}.`);
    try{localStorage.setItem('g_db',JSON.stringify(S))}catch(ex){}
    chime();toast(tr('UPI payment verified & receipt emailed ✓','UPI చెల్లింపు ధృవీకరించబడింది & రసీదు పంపబడింది ✓'));draw();return;
  }catch(e){return toast(tr('Network error — proof NOT approved','నెట్‌వర్క్ లోపం — మళ్లీ ప్రయత్నించండి'));}
}
const e=rec(p.mid,p.amt,'upi',p.utr,'Client',{skipReceiptEmail:true});if(e)return toast(e);
const now=Date.now();p.status='verified';p.updatedAt=now;p.ts=Math.max(p.ts||0,now);const rId=(typeof window!=='undefined'&&window.__lastRcptId)||'';if(rId)p.receiptId=rId;note(p.mid,`UPI payment of Rs. ${p.amt} verified & credited. Receipt #${rId||'ISSUED'}.`,`మీ ${inr(p.amt)} UPI చెల్లింపు ధృవీకరించబడి జమ చేయబడింది. రసీదు #${rId||'ISSUED'}.`);save({immediate:true,onSuccess:()=>notifyCustomerByEmail(p.mid,{badge:rId?`OFFICIAL RECEIPT #${rId} ✓`:'OFFICIAL RECEIPT ✓',title:`Payment Receipt${rId?' #'+rId:''} · ${inr(p.amt)} Verified & Credited`,subject:`[Gangaya Finance] Payment Receipt${rId?' #'+rId:''} (${inr(p.amt)})`,ctaLabel:rId?tr('Verify Official Receipt','అధికారిక రసీదు చూడండి'):tr('Open My Khata','నా ఖాతా తెరవండి'),ctaUrl:rId?`https://gangaya-money-lending.vercel.app/#vr-${rId}`:'https://gangaya-money-lending.vercel.app/',pairs:[['Receipt No',rId||'-'],['Borrower',m?m.name:'Borrower'],['Amount Credited',inr(p.amt)],['Payment Mode','UPI'],['Remaining Balance',m?inr(due(m)):'-'],['Date (IST)',ist()]]})});chime();toast(tr('Payment verified & credited','చెల్లింపు ధృవీకరించబడి లెడ్జర్‌లో జమ అయింది'));draw()}
const rejPM=id=>openM(`<h3>${tr('Reject proof','రుజువు తిరస్కరణ')}</h3><label for="rr">${tr('Reason (required)','కారణం (తప్పనిసరి)')}</label><input id="rr"><div class="err" id="pe"></div><div class="row" style="margin-top:10px"><button class="ghost" onclick="closeM()">${tr('Cancel','రద్దు')}</button><button class="bad" onclick="rejP('${id}')">${tr('Reject','తిరస్కరించు')}</button></div>`);
function rejP(id){if(!takeActionLock('pf_'+id))return;const r=$('#rr').value.trim();if(!r)return $('#pe').textContent=tr('Enter a reason','కారణం నమోదు చేయండి');const p=S.proofs.find(x=>x.id===id);if(!p||p.status!=='pending')return;const now=Date.now();p.status='rejected';p.reason=r;p.updatedAt=now;p.ts=Math.max(p.ts||0,now);note(p.mid,`UPI proof (${inr(p.amt)}, UTR ${p.utr}) rejected: ${r}`,`UPI చెల్లింపు రుజువు (${inr(p.amt)}, UTR ${p.utr}) తిరస్కరించబడింది: ${r}`);save({immediate:true});notifyCustomerByEmail(p.mid,{badge:'PAYMENT PROOF RETURNED',title:`Payment Proof (${inr(p.amt)}) Returned`,subject:`[Gangaya Finance] Payment Proof Update`,pairs:[['Amount',inr(p.amt)],['UTR',p.utr||'-'],['Reason',r]]});closeM();toast(tr('Proof rejected','రుజువు తిరస్కరించబడింది'));draw()}

/* New loans */
const loanErr=(m,a,r,i)=>{a=Number(a);r=Number(r);i=Number(i);if(!m)return 'Select a member';if(!Number.isInteger(a)||a<=0)return tr('Principal must be above ₹0','అసలు ₹0 కంటే ఎక్కువ ఉండాలి');if(!Number.isInteger(r)||r<a)return tr('Repayable must be at least the principal','చెల్లించాల్సినది అసలు కంటే తక్కువ ఉండకూడదు');if(!Number.isInteger(i)||i<=0||i>r)return tr('Installment must be between ₹1 and the repayable amount','వాయిదా ₹1 మరియు చెల్లించాల్సిన మొత్తం మధ్య ఉండాలి');return null};
function mkLoan(mid,a,r,i,by){const m=mem(mid),e=loanErr(m,a,r,i);if(e)return e;S.txns.push({id:uid(),mid,type:'loan',amt:Number(a),repay:Number(r),inst:Number(i),d:ist(),ts:Date.now(),by,sent:false});save();return null}
function vNl(){const adm=U.role==='a',APPS=dedupeApplicationsClient(S.applications||[]).slice().reverse();
const P = S.reqs.slice().sort((a, b) => {
  const aPend = a && (a.status === 'pending' || a.status === 'waiting') ? 1 : 0;
  const bPend = b && (b.status === 'pending' || b.status === 'waiting') ? 1 : 0;
  if (aPend !== bPend) return bPend - aPend;
  const aUrg = a && (a.isUrgent || a.kind === 'urgency') ? 1 : 0;
  const bUrg = b && (b.isUrgent || b.kind === 'urgency') ? 1 : 0;
  if (aPend && aUrg !== bUrg) return bUrg - aUrg;
  return (b.ts || 0) - (a.ts || 0);
});
const appsCard = adm ? `<div class="card" style="margin-bottom:14px;border-top:3px solid var(--ok)"><div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px"><h3 style="margin:0">${tr('Customer Applications & Status Tracking','కస్టమర్ దరఖాస్తులు & స్టేటస్ ట్రాకింగ్')}</h3><span class="chip ${APPS.some(a=>a.status==='pending'||a.status==='under_review')?'warn':'ok'}">${APPS.filter(a=>a.status==='pending'||a.status==='under_review').length} ${tr('Pending / Review','పెండింగ్ / సమీక్ష')}</span></div>${APPS.length ? APPS.map(app => `<div class="item" style="flex-wrap:wrap;gap:10px"><div><b>${esc(app.name)}</b> · ${esc(app.phone)} · <span class="chip" style="font-size:11px">${esc(app.email||'-')}</span> <span class="chip ${app.status==='approved'||app.status==='completed'?'ok':app.status==='rejected'?'bad-t':'warn'}" style="font-size:11px">${esc((app.status||'pending').replace('_',' ').toUpperCase())}</span><div class="mute" style="margin-top:3px">${esc(vl(vil(app.vid)))} · ${esc(app.occupation||'-')} ${app.amt?`· <b>${inr(app.amt)}</b> (${app.weeks||20} wks)`:''}</div><div class="mute" style="font-size:11.5px">${esc(app.address||'')} ${app.aadhaar?`· Aadhaar: XXXX-${esc(app.aadhaar)}`:''}</div></div>${(app.status==='pending'||app.status==='under_review')?`<div class="row">${app.status==='pending'?`<button class="ghost" onclick="setAppStatusAdmin('${app.id}','under_review')">${tr('Under Review','సమీక్షలో పెట్టు')}</button>`:''}<button class="gold" onclick="approveApplicationLocal('${app.id}')">${tr('Approve ✓','ఆమోదించు ✓')}</button><button class="bad" onclick="rejectApplicationLocal('${app.id}')">${tr('Decline','తిరస్కరించు')}</button></div>`:''}</div>`).join('') : `<p class="mute">${tr('No new customer applications submitted yet.','ఇంకా కొత్త దరఖాస్తులు రాలేదు.')}</p>`}</div>` : '';
const restReqs = (S.restructureReqs || []).filter(r => r && mem(r.mid)).slice().reverse();
const restCard = adm ? `<div class="card" style="margin-bottom:14px;border-top:3px solid var(--warn)"><div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px"><h3 style="margin:0">${tr('Loan Restructuring & Hardship Extension Queue','రుణ పొడిగింపు & రీస్ట్రక్చర్ అభ్యర్థనలు')}</h3><span class="chip ${restReqs.some(r=>r.status==='pending')?'warn':'ok'}">${restReqs.filter(r=>r.status==='pending').length} ${tr('Pending','పెండింగ్')}</span></div>${restReqs.length ? restReqs.map(r => { const rm = mem(r.mid); const rl = getActiveLoanRestructureLock(rm); const gNm = rm && rm.guarantor && rm.guarantor.name ? `${rm.guarantor.name} (${rm.guarantor.phone||'-'})` : ''; return `<div class="item" style="flex-wrap:wrap;gap:8px"><div><b>${esc(nm(rm))}</b>${r.loanAmt?` (${inr(r.loanAmt)} ${tr('loan','రుణం')})`:''} · <span class="chip ${r.status==='approved'?'ok':r.status==='rejected'?'bad-t':'warn'}" style="font-size:10.5px">${esc(String(r.status||'pending').toUpperCase())}${r.status==='approved'?' · LOCKED (1/1)':''}</span><div class="mute" style="font-size:12px;margin-top:2px">${tr('Extend','పొడిగింపు')}: <b>+${Number(r.extraWeeks||4)} wks</b> · ${tr('New Inst','కొత్త వాయిదా')}: <b>${inr(r.appliedInst||r.requestedInst||0)}/wk</b>${r.holidayWeeks?` · ${Number(r.holidayWeeks)}w payment holiday${r.holidayUntilDate?` (till ${esc(r.holidayUntilDate)})`:''}`:''}${(r.newEndDate||rl.endDate)?` · <b>${tr('New End Date','కొత్త ముగింపు తేదీ')}: ${esc(r.newEndDate||rl.endDate)}</b>`:''} · ${esc(r.reason||'Hardship')}${gNm?` · Co-Borrower: <b>${esc(gNm)}</b>`:''}</div></div>${r.status==='pending'?`<div class="row"><button class="gold" onclick="resolveRestructureAdmin('${r.id}','approved')">${tr('Approve Restructure ✓','ఆమోదించు ✓')}</button><button class="bad" onclick="resolveRestructureAdmin('${r.id}','rejected')">${tr('Reject','తిరస్కరించు')}</button></div>`:''}</div>`; }).join('') : emptyStateHtml({ compact: true, tag: tr('QUEUE CLEAR','అభ్యర్థనలు లేవు'), title: tr('No Loan Restructure Requests','రీస్ట్రక్చర్ అభ్యర్థనలు లేవు'), desc: tr('Customer requests for tenure extension or hardship payment holidays appear here (strictly 1 allowed per active loan).','కష్టకాలంలో వాయిదా పొడిగింపు కోరిన అభ్యర్థనలు ఇక్కడ కనిపిస్తాయి.') })}</div>` : '';
return appsCard + restCard + `<div class="card"><h3>${adm?tr('Disburse a loan','రుణం మంజూరు చేయండి'):tr('Request a loan','రుణం అభ్యర్థించండి')}</h3><div class="row"><div class="grow"><label for="lm">${tr('Member','సభ్యుడు')}</label><select id="lm">${active().slice().sort((a,b)=>nm(a).localeCompare(nm(b))).map(m=>{const k=S.kyc&&S.kyc[m.id];const kTag=k&&k.status==='verified'?' [Docs Locked ✓]':k&&k.status==='submitted'?' [Verify Pending]':'';return `<option value="${m.id}">${esc(nm(m))} · ${esc(vl(vil(m.vid)))} (${esc(m.phone||'')})${kTag}</option>`;}).join('')}</select></div><div class="grow"><label for="la">${tr('Principal','అసలు')}</label><input id="la" type="number" data-live="1" oninput="calcNewLoanPreview(this.value)"></div><div class="grow"><label for="lr">${tr('Repayable','చెల్లించాల్సినది')}</label><input id="lr" type="number" data-live="1" oninput="this.dataset.auto='0'"></div><div class="grow"><label for="li">${tr('Installment','వాయిదా')}</label><input id="li" type="number" data-live="1" oninput="this.dataset.auto='0'"></div></div><div class="err" id="le"></div><div class="row"><button class="gold" onclick="${adm?'disb()':'reqL()'}">${adm?tr('Disburse','మంజూరు'):tr('Submit request','అభ్యర్థన పంపు')}</button>${adm?'':`<button class="ghost" onclick="openUrgencyLoanM($('#lm')?.value||'')">${tr('Quarterly Urgency Loan (With Proofs)','త్రైమాసిక అత్యవసర రుణం')}</button>`}</div></div>
<div class="card"><h3>${tr('Approval queue','ఆమోద క్యూ')} (${P.filter(p=>mem(p.mid)).length})</h3>${(()=>{const nlPaged=renderListSliceWithPager('nl_reqs',P.filter(p=>mem(p.mid)),p => {
  const m = mem(p.mid);
  if (!m) return '';
  const timeLabel = p.ts ? timeAgo(p.ts) : (p.d || '');
  const isPending = (p.status === 'pending' || p.status === 'waiting');
  const isWaiting = p.status === 'waiting';
  const isActionable = isPending || isWaiting;
  const kycOk = S.kyc && S.kyc[p.mid] && S.kyc[p.mid].status === 'verified';
  const isUrg = Boolean(p.isUrgent || p.kind === 'urgency');
  const urg = (p.urgency && typeof p.urgency === 'object') ? p.urgency : null;
  const uCatObj = urg && URGENCY_CATS[urg.category];
  const uCatLbl = uCatObj ? tr(uCatObj.en, uCatObj.te) : (urg ? esc(urg.category) : '');

  return `
    <div class="item" style="flex-wrap:wrap;gap:10px;padding:12px 14px;border-radius:8px;margin-bottom:8px;background:${isUrg && isPending ? 'rgba(229,9,20,0.12)' : isWaiting ? 'rgba(70,211,105,0.06)' : isPending ? 'rgba(229,9,20,0.07)' : 'transparent'};border:${isUrg ? '1.5px solid #E50914' : ('1px solid ' + (isWaiting ? 'var(--ok-border)' : isPending ? 'var(--brass)' : 'var(--line)'))}">
      <div style="flex:1;min-width:240px">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          ${isUrg ? `<span class="chip bad-t" style="font-size:10px;padding:2px 7px;font-weight:800">URGENT · ${esc(p.quarterKey || 'QUARTERLY')}</span>` : ''}
          <b>${esc(nm(m))}</b>
          <span class="mute">· ${esc(m.phone)} · ${esc(vl(vil(m.vid)))}</span>
          ${kycOk ? `<span class="chip ok" style="font-size:10px;padding:2px 6px">KYC ✓</span>` : `<span class="chip warn" style="font-size:10px;padding:2px 6px">KYC Pending</span>`}
          ${isWaiting ? `<span class="chip ok" style="font-size:10px;padding:2px 6px;background:rgba(34,197,94,0.15);color:#16a34a;border:1px solid rgba(34,197,94,0.4)">${tr('Waiting till: ','వేచి ఉండే తేదీ: ')}${esc(p.waitTill || '')}</span>` : (isPending ? `<span class="chip warn" style="font-size:10px;padding:2px 6px">${tr('Waiting for Admin','అడ్మిన్ కోసం వేచి ఉంది')}</span>` : '')}
        </div>
        <div style="margin-top:4px;font-size:14px">
          <b>${inr(p.amt)}</b>
          ${p.repay ? ` · <span class="mute">${tr('Repayable: ','చెల్లించాల్సినది: ')}</span><b>${inr(p.repay)}</b>` : ''}
          ${p.inst ? ` · <span class="mute">${tr('Installment: ','వాయిదా: ')}</span><b>${inr(p.inst)}/wk</b>` : ''}
        </div>
        ${isUrg && urg ? `
          <div style="margin-top:6px;padding:8px 10px;border-radius:6px;background:var(--well);border:1px solid var(--line);font-size:12px;line-height:1.5">
            <div><b style="color:var(--brass)">${esc(uCatLbl)}</b> · ${tr('Authority','సంస్థ')}: <b>${esc(urg.issuer||'-')}</b> · ${tr('Ref #','బిల్ నం.')}: <b>${esc(urg.docRef||'-')}</b></div>
            <div class="mute">${tr('Incident','సంఘటన')}: ${esc(urg.incidentDate||'-')} · ${tr('Need by','అవసరం తేదీ')}: <b style="color:var(--ink)">${esc(urg.neededBy||'-')}</b> · ${tr('Contact','సంప్రదింపు')}: ${esc(urg.contactName||'-')} (${esc(urg.contactPhone||'-')})</div>
            <div style="margin-top:3px">${esc(urg.reason||'')}</div>
          </div>
        ` : ''}
        ${isWaiting ? `
          <div style="font-size:11px;color:var(--brass);font-weight:600;margin-top:3px">
            · ${tr('Arranging funds to disburse on: ','నిధులు సర్దుబాటు చేసి మంజూరు చేయబోవు తేదీ: ')}<b>${esc(p.waitTill || '')}</b>${p.waitNote ? ' (' + esc(p.waitNote) + ')' : ''}
          </div>
        ` : ''}
        <div class="mute" style="font-size:11px;margin-top:4px">
          ${p.by ? tr('Requested by: ','కోరినవారు: ') + esc(p.by) : ''}
          ${timeLabel ? ` · ${esc(timeLabel)}` : ''}
          ${(p.guarantor && p.guarantor.name) || (m.guarantor && m.guarantor.name) ? ` · <b style="color:var(--ok)">Guarantor: ${esc((p.guarantor && p.guarantor.name) || (m.guarantor && m.guarantor.name))} (${esc((p.guarantor && p.guarantor.phone) || (m.guarantor && m.guarantor.phone) || '-')})</b>` : ''}
          ${p.reason ? ` · <span style="color:var(--bad)">${esc(p.reason)}</span>` : ''}
        </div>
      </div>
      <div class="row">
        <button class="ghost" style="font-size:11.5px" onclick="openGuarantorM('${m.id}')">${tr('Guarantor','హామీదారు')}</button>
        ${isUrg ? `<button class="ghost" onclick="viewUrgencyProof('${p.id}')">${tr('Inspect Proofs','రుజువులు చూడు')}</button>` : ''}
        ${isActionable && adm ? `
          <button class="gold" onclick="apvM('${p.id}')">${isWaiting ? tr('Disburse Now','ఇప్పుడే మంజూరు') : tr('Approve & Disburse','ఆమోదించు & మంజూరు')}</button>
          <button class="ghost" onclick="waitM('${p.id}')" style="border-color:var(--brass);color:var(--brass)">${isWaiting ? tr('Change Date','తేదీ మార్చు') : tr('Wait till Date','తేదీ నిర్ణయించు')}</button>
          <button class="ghost" onclick="rejLM('${p.id}')">${tr('Reject','తిరస్కరించు')}</button>
        ` : sc(p.status)}
      </div>
    </div>
  `;
},{limit:10});return nlPaged.html||emptyStateHtml({
  compact: true,
  tag: tr('QUEUE CLEAR', 'అభ్యర్థనలు లేవు'),
  title: tr('No loan requests in approval queue', 'ఆమోదం కోసం రుణ అభ్యర్థనలు లేవు'),
  desc: tr('Collector-submitted loan requests and scheduled fund disbursement items will appear here.', 'కలెక్టర్ పంపిన రుణ అభ్యర్థనలు మరియు మంజూరు తేదీ వివరాలు ఇక్కడ కనిపిస్తాయి.')
})+nlPaged.pagerHtml;})()}</div>`}
const lf=()=>[$('#lm').value,+$('#la').value,+$('#lr').value,+$('#li').value];
function calcNewLoanPreview(v){const a=Number(v);const rEl=$('#lr'),iEl=$('#li');if(a>0){const r=Math.round(a*1.2),i=Math.max(1,Math.round(r/20));if(rEl&&(!rEl.value||rEl.dataset.auto==='1')){rEl.value=r;rEl.dataset.auto='1';}if(iEl&&(!iEl.value||iEl.dataset.auto==='1')){iEl.value=i;iEl.dataset.auto='1';}}else{if(rEl&&rEl.dataset.auto==='1')rEl.value='';if(iEl&&iEl.dataset.auto==='1')iEl.value='';}}
const isBorrowerKycDone=m=>{const k=m&&S.kyc&&S.kyc[m.id];return Boolean(k&&(k.status==='verified'||k.status==='submitted')&&!k.redo);};
function disb(){let[m,a,r,i]=lf();if(a>0&&(!r||r<=0))r=Math.round(a*1.2);if(r>0&&(!i||i<=0))i=Math.max(1,Math.round(r/20));const e=mkLoan(m,a,r,i,'Admin');if(e)return $('#le').textContent=e;toast(tr('Loan disbursed','రుణం మంజూరైంది'));draw()}
function reqL(){
  let[m,a,r,i]=lf();
  const targetM=mem(m);
  if(targetM && !isBorrowerKycDone(targetM)) return $('#le').textContent=tr(`KYC not completed for ${nm(targetM)} — please have the customer complete KYC first before applying for a loan.`, `${nm(targetM)} KYC పూర్తి కాలేదు — రుణం అభ్యర్థించే ముందు దయచేసి ముందుగా KYC పూర్తి చేయండి.`);
  if(a>0&&(!r||r<=0))r=Math.round(a*1.2);
  if(r>0&&(!i||i<=0))i=Math.max(1,Math.round(r/20));
  const e=loanErr(targetM,a,r,i);
  if(e)return $('#le').textContent=e;
  const reqItem = {id:uid(),mid:m,amt:a,repay:r,inst:i,by:'Collector',status:'pending',d:ist(),ts:Date.now()};
  S.reqs.push(reqItem);
  syncAndNotifyAdmin('loan_request', reqItem);
  toast(tr('Request sent to Admin','అడ్మిన్‌కు అభ్యర్థన పంపబడింది'));
  draw();
}

function getSuggestedDisburseDate(baseDateStr, addDays) {
  const d = new Date(baseDateStr || Date.now());
  d.setDate(d.getDate() + (addDays || 3));
  return d.toISOString().slice(0, 10);
}

function waitM(id) {
  const p = S.reqs.find(x => x.id === id);
  if (!p) return;
  const m = mem(p.mid);
  const v = m ? vil(m.vid) : null;
  const today = ist();
  const defDate = p.waitTill || getSuggestedDisburseDate(today, 3);
  const currentNote = p.waitNote || tr('Arranging funds / Collection day disbursement', 'నగదు సర్దుబాటు చేస్తున్నారు / కలెక్షన్ రోజున మంజూరు');

  openM(`
    <div style="border-bottom:2px solid var(--brass);padding-bottom:10px;margin-bottom:14px">
      <h3 style="margin:0">${tr('Wait Till Date to Approve (Adjust Money)', 'నిధుల సర్దుబాటు కోసం తేదీ నిర్ణయించండి')}</h3>
      <p class="mute" style="margin:4px 0 0">${esc(nm(m))} · ${esc(m.phone)} ${v ? '· ' + esc(vl(v)) + ' (' + day(v.day) + ')' : ''}</p>
    </div>

    <div style="background:rgba(245,158,11,0.06);border-left:3px solid var(--brass);padding:10px 12px;border-radius:4px;margin-bottom:14px;font-size:13px;line-height:1.4">
      ${tr('Set a target date when sufficient cash/funds will be arranged to disburse this loan. The borrower and collector will be informed of this scheduled date.', 'ఈ రుణం మంజూరు చేయడానికి నగదు/నిధులు సర్దుబాటు అయ్యే తేదీని ఎంచుకోండి. రుణగ్రహీతకు ఈ సమాచారం తెలియజేయబడుతుంది.')}
    </div>

    <div class="row">
      <div class="grow">
        <label><b>${tr('Requested Principal', 'అభ్యర్థించిన అసలు')}</b></label>
        <div class="amt" style="font-size:22px;color:var(--brass);margin-top:2px">${inr(p.amt)}</div>
      </div>
      <div class="grow">
        <label><b>${tr('Est. Repayable', 'అంచనా మొత్తం')}</b></label>
        <div style="font-size:18px;font-weight:700;margin-top:4px">${inr(p.repay || Math.round(p.amt * 1.2))}</div>
      </div>
    </div>

    <label for="wtd" style="margin-top:14px"><b>${tr('Target Disbursal Date (Wait Till)', 'మంజూరు చేయబోవు తేదీ (వేచి ఉండే తేదీ)')}</b></label>
    <input id="wtd" type="date" min="${today}" value="${defDate}">

    <label for="wtn" style="margin-top:12px"><b>${tr('Note for Borrower & Records', 'గమనిక / కారణం (నిధుల సర్దుబాటు)')}</b></label>
    <input id="wtn" type="text" maxlength="150" value="${esc(currentNote)}" placeholder="e.g. Arranging cash by Wednesday collection day">

    <div class="err" id="wte"></div>

    <div class="row" style="margin-top:18px">
      <button class="ghost" onclick="closeM()">${tr('Cancel', 'రద్దు')}</button>
      <button class="gold grow" onclick="saveWaitDate('${id}')">${tr('Set Waiting Date & Notify', 'తేదీ ఖరారు చేయండి')}</button>
    </div>
  `);
}

function saveWaitDate(id) {
  const p = S.reqs.find(x => x.id === id);
  if (!p) return;
  const dInput = $('#wtd').value;
  const nInput = $('#wtn').value.trim();
  if (!dInput) {
    $('#wte').textContent = tr('Please select a valid target date', 'దయచేసి సరైన తేదీని ఎంచుకోండి');
    return;
  }
  p.status = 'waiting';
  p.waitTill = dInput;
  p.waitNote = nInput;
  p.waitSetAt = Date.now();
  p.ts = Date.now();

  const noteMsgEn = 'Your loan request of ' + inr(p.amt) + ' is scheduled for disbursal on ' + dInput + ' (arranging funds).';
  const noteMsgTe = 'మీ ' + inr(p.amt) + ' రుణ అభ్యర్థన ' + dInput + ' తేదీన మంజూరు చేయడానికి షెడ్యూల్ చేయబడింది (నిధుల సర్దుబాటు జరుగుతోంది).';
  note(p.mid, noteMsgEn, noteMsgTe);

  save();
  closeM();
  toast(tr('Loan scheduled for disbursal on ' + dInput, dInput + ' తేదీన మంజూరు కోసం షెడ్యూల్ చేయబడింది'));
  draw();
}

function apvM(id) {
  const p = S.reqs.find(x => x.id === id);
  if (!p) return;
  const m = mem(p.mid);
  const currentReqAmt = p.amt;
  const defaultRepay = p.repay || Math.round(currentReqAmt * 1.2);
  const defaultInst = p.inst || Math.max(1, Math.round(defaultRepay / 20));

  openM(`
    <div style="border-bottom:2px solid var(--brass);padding-bottom:10px;margin-bottom:14px">
      <h3 style="margin:0">${tr('Approve & Disburse Loan', 'రుణం ఆమోదించి మంజూరు చేయండి')}</h3>
      <p class="mute" style="margin:4px 0 0">${esc(nm(m))} · ${esc(m.phone)} · ${esc(vl(vil(m.vid)))}</p>
    </div>

    <label for="aa"><b>${tr('Principal Amount Disbursed (₹)', 'మంజూరు చేసే అసలు మొత్తం (₹)')}</b></label>
    <input id="aa" type="number" min="1" value="${currentReqAmt}" oninput="calcRepayPreview(this.value)">

    <label for="ar" style="margin-top:12px"><b>${tr('Total Repayable Amount (₹)', 'మొత్తం చెల్లించాల్సినది (₹)')}</b></label>
    <input id="ar" type="number" min="1" value="${defaultRepay}">

    <label for="ai" style="margin-top:12px"><b>${tr('Weekly Installment (₹)', 'వారపు వాయిదా (₹)')}</b></label>
    <input id="ai" type="number" min="1" value="${defaultInst}">

    <div class="err" id="pe"></div>

    <div class="row" style="margin-top:16px">
      <button class="ghost" onclick="closeM()">${tr('Cancel', 'రద్దు')}</button>
      <button class="ghost" onclick="closeM();waitM('${id}')" style="border-color:var(--brass);color:var(--brass)">${tr('Wait till Date (Adjust Money)', 'తేదీ నిర్ణయించండి (సర్దుబాటు)')}</button>
      <button class="gold grow" onclick="apv('${id}')">${tr('Approve & Disburse Loan', 'ఆమోదించి మంజూరు చేయండి')}</button>
    </div>
  `);
}

function calcRepayPreview(amtVal) {
  const a = Number(amtVal);
  if (a > 0) {
    const repay = Math.round(a * 1.2);
    const inst = Math.max(1, Math.round(repay / 20));
    const rInput = $('#ar');
    const iInput = $('#ai');
    if (rInput) rInput.value = repay;
    if (iInput) iInput.value = inst;
  }
}

function apv(id) {
  if (!takeActionLock('req_' + id)) return;
  const p = S.reqs.find(x => x.id === id);
  if (!p || (p.status !== 'pending' && p.status !== 'waiting')) return;
  const newAmt = Number($('#aa').value);
  const newRepay = Number($('#ar').value);
  const newInst = Number($('#ai').value);

  const e = mkLoan(p.mid, newAmt, newRepay, newInst, 'Admin');
  if (e) return $('#pe').textContent = e;

  const now = Date.now();
  p.amt = newAmt;
  p.repay = newRepay;
  p.inst = newInst;
  p.status = 'approved';
  p.updatedAt = now;
  p.ts = Math.max(p.ts || 0, now);
  note(p.mid, `Your loan of ${inr(newAmt)} is approved and disbursed.`, `మీ ${inr(newAmt)} రుణం ఆమోదించబడి మంజూరైంది.`);
  save({ immediate: true });
  notifyCustomerByEmail(p.mid, { badge: 'LOAN DISBURSED ✓', title: `Loan of ${inr(newAmt)} Approved & Disbursed`, subject: `[Gangaya Finance] Loan Disbursed (${inr(newAmt)})`, pairs: [['Principal', inr(newAmt)], ['Total Repayable', inr(newRepay)], ['Weekly Installment', inr(newInst)], ['Status', 'Disbursed ✓']] });
  closeM();
  chime();
  toast(tr('Loan approved and disbursed!', 'రుణం ఆమోదించబడి మంజూరైంది!'));
  draw();
}

function editLoanM(mid) {
  const m = mem(mid);
  if (!m) return;
  const loanTxns = S.txns.filter(t => t.mid === mid && t.type === 'loan');
  const activeTxn = loanTxns[loanTxns.length - 1];
  if (!activeTxn) return toast(tr('No loan found for this member', 'ఈ సభ్యుడికి రుణం లేదు'));

  openM(`
    <div style="border-bottom:2px solid var(--brass);padding-bottom:10px;margin-bottom:14px">
      <h3 style="margin:0">${tr('Edit Active Loan Terms', 'రుణ వివరాలు సవరించండి')}</h3>
      <p class="mute" style="margin:4px 0 0">${esc(nm(m))} · Khata #${esc(m.id.toUpperCase())}</p>
    </div>

    <label for="ela"><b>${tr('Principal Disbursed (₹)', 'ఇచ్చిన అసలు (₹)')}</b></label>
    <input id="ela" type="number" min="1" value="${activeTxn.amt}">

    <label for="elr" style="margin-top:12px"><b>${tr('Total Repayable (₹)', 'మొత్తం చెల్లించాల్సినది (₹)')}</b></label>
    <input id="elr" type="number" min="1" value="${activeTxn.repay}">

    <label for="eli" style="margin-top:12px"><b>${tr('Weekly Installment (₹)', 'వారపు వాయిదా (₹)')}</b></label>
    <input id="eli" type="number" min="1" value="${activeTxn.inst}">

    <div class="err" id="ele"></div>

    <div class="row" style="margin-top:16px">
      <button class="ghost" onclick="closeM()">${tr('Cancel', 'రద్దు')}</button>
      <button class="gold grow" onclick="saveEditLoan('${activeTxn.id}', '${mid}')">${tr('Update Loan', 'రుణం అప్‌డేట్ చేయండి')}</button>
    </div>
  `);
}

function saveEditLoan(tid, mid) {
  const t = S.txns.find(x => x.id === tid);
  const m = mem(mid);
  if (!t || !m) return;

  const a = Number($('#ela').value);
  const r = Number($('#elr').value);
  const i = Number($('#eli').value);

  const e = loanErr(m, a, r, i);
  if (e) return $('#ele').textContent = e;

  t.amt = a;
  t.repay = r;
  t.inst = i;
  save();
  closeM();
  toast(tr('Loan terms updated successfully!', 'రుణ వివరాలు విజయవంతంగా అప్‌డేట్ అయ్యాయి!'));
  draw();
}
const rejLM=id=>openM(`<h3>${tr('Reject request','అభ్యర్థన తిరస్కరణ')}</h3><label for="rl">${tr('Reason (required)','కారణం (తప్పనిసరి)')}</label><input id="rl"><div class="err" id="pe"></div><div class="row" style="margin-top:10px"><button class="ghost" onclick="closeM()">${tr('Cancel','రద్దు')}</button><button class="bad" onclick="rejL('${id}')">${tr('Reject','తిరస్కరించు')}</button></div>`);
function rejL(id){if(!takeActionLock('req_'+id))return;const r=$('#rl').value.trim();if(!r)return $('#pe').textContent=tr('Enter a reason','కారణం నమోదు చేయండి');const p=S.reqs.find(x=>x.id===id);if(!p||(p.status!=='pending'&&p.status!=='waiting'))return;const now=Date.now();p.status='rejected';p.reason=r;p.updatedAt=now;p.ts=Math.max(p.ts||0,now);note(p.mid,`Loan request rejected: ${r}`,`రుణ అభ్యర్థన తిరస్కరించబడింది: ${r}`);save({immediate:true});closeM();draw()}
function timeAgo(ts) {
  if (!ts) return '';
  const sec = Math.floor((Date.now() - ts) / 1000);
  if (sec < 60) return tr('Just now', 'ఇప్పుడే');
  const min = Math.floor(sec / 60);
  if (min < 60) return min + 'm ' + tr('ago', 'క్రితం');
  const hr = Math.floor(min / 60);
  if (hr < 24) return hr + 'h ' + tr('ago', 'క్రితం');
  const d = Math.floor(hr / 24);
  return d + 'd ' + tr('ago', 'క్రితం');
}
function cancelReq(id) {
  const p = S.reqs.find(x => x.id === id);
  if (!p) return;
  if (p.status === 'waiting') {
    return toast(tr('This loan has already been scheduled by Admin and cannot be cancelled.', 'ఈ రుణం అడ్మిన్ ద్వారా ఇప్పటికే షెడ్యూల్ చేయబడింది, రద్దు చేయడం వీలుకాదు.'));
  }
  if (!confirm(tr('Are you sure you want to cancel this loan request?', 'మీరు ఈ రుణ అభ్యర్థనను రద్దు చేయాలనుకుంటున్నారా?'))) return;
  const idx = S.reqs.findIndex(x => x.id === id);
  if (idx !== -1 && S.reqs[idx].status === 'pending') {
    S.reqs.splice(idx, 1);
    save();
    toast(tr('Loan request cancelled', 'రుణ అభ్యర్థన రద్దు చేయబడింది'));
    draw();
  }
}
function updateClientLoanPreview(amtVal, wksVal){
  if(amtVal!==undefined)window.prefillLoanAmt=Number(amtVal)||0;
  if(wksVal!==undefined)window.prefillLoanWeeks=Number(wksVal)||20;
  const a=Number($('#ra')?.value||window.prefillLoanAmt||10000);
  const w=Number(window.prefillLoanWeeks||20);
  const c=calcLoanMetrics(a>0?a:10000,w);
  const er=$('#ra_repay'),ei=$('#ra_inst');
  if(er)er.textContent=a>0?inr(c.repay):'—';
  if(ei)ei.textContent=a>0?(inr(c.weekly)+' / '+tr('wk','వారం')):'—';
}

const applyUI=m=>{
  const P=S.reqs.filter(p=>p.mid===m.id).reverse(),
        pend=P.find(p=>p.status==='pending'||p.status==='waiting'),
        rj=P.find(p=>p.status==='rejected');

  if (pend) {
    const isWaiting = pend.status === 'waiting';
    const estRepay = pend.repay || Math.round(pend.amt * 1.2);
    const estInst = pend.inst || Math.max(1, Math.round(estRepay / 20));
    const estWeeks = pend.tenure || Math.max(4, Math.min(52, Math.round(estRepay / estInst)));
    const timeLabel = pend.ts ? timeAgo(pend.ts) : (pend.d || tr('Recently', 'ఇటీవల'));
    const kycOk = Boolean(S.kyc && S.kyc[m.id] && S.kyc[m.id].status === 'verified');
    const steps = [
      { lbl: tr('KYC Verification','KYC పరిశీలన'), done: kycOk, active: !kycOk },
      { lbl: tr('Underwriting','అడ్మిన్ సమీక్ష'), done: isWaiting, active: !isWaiting },
      { lbl: isWaiting ? `${tr('Disbursal','మంజూరు')}: ${esc(pend.waitTill||'')}` : tr('Date Slot','తేదీ కేటాయింపు'), done: false, active: isWaiting },
      { lbl: tr('Cash Handover','నగదు అందజేత'), done: false, active: false }
    ];

    return `
      <div class="card" style="border:1.5px solid ${isWaiting ? 'var(--ok-border)' : 'var(--brass)'};padding:20px">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:10px">
          <div>
            ${isWaiting ? `
              <span class="chip ok" style="font-weight:700;font-size:12px;padding:4px 10px">
                ✓ ${tr('Approved · Scheduled Disbursal','ఆమోదించబడింది · మంజూరు తేదీ')}
              </span>
              <h3 style="margin:10px 0 4px;font-size:22px;color:var(--ink)">
                ${tr('Disbursal Date:','మంజూరు చేయబోవు తేదీ:')} <span style="color:var(--brass);text-decoration:underline;font-weight:800">${esc(pend.waitTill || '')}</span>
              </h3>
              <p class="mute" style="margin:4px 0 0;font-size:13px;color:var(--mute)">
                <b>${tr('Status:','స్టేటస్:')}</b> ${tr('Funds being arranged by Admin to disburse on','అడ్మిన్ నిధులు సర్దుబాటు చేస్తున్నారు')} <b style="color:var(--ink)">${esc(pend.waitTill || '')}</b>${pend.waitNote ? ' · ' + esc(pend.waitNote) : ''}
              </p>
            ` : `
              <span class="chip warn" style="font-weight:700;font-size:12px;padding:4px 10px">
                ${tr('Waiting for Admin Approval', 'అడ్మిన్ ఆమోదం కోసం వేచి ఉంది')}
              </span>
              <h3 style="margin:10px 0 4px;font-size:22px;color:var(--ink)">
                ${tr('Loan Request Under Review', 'రుణ అభ్యర్థన పరిశీలనలో ఉంది')}
              </h3>
              <p class="mute" style="margin:4px 0 0;font-size:13px;color:var(--mute)">
                ${tr('Submitted', 'సమర్పించబడింది')}: ${esc(timeLabel)} ${pend.d ? '· ' + esc(pend.d) : ''}
              </p>
            `}
          </div>
          <div style="text-align:right">
            <span style="font-size:11px;color:var(--mute);text-transform:uppercase">${tr('Requested Principal', 'అభ్యర్థించిన అసలు')}</span>
            <div class="amt" style="font-size:28px;color:var(--brass);font-weight:800">${inr(pend.amt)}</div>
          </div>
        </div>

        <!-- 4-Stage Live Application Stepper -->
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(125px,1fr));gap:8px;margin-top:14px">
          ${steps.map((st, idx) => `
            <div style="background:var(--well);border:1px solid ${st.done?'var(--ok-border)':st.active?'var(--brass)':'var(--line)'};border-left:4px solid ${st.done?'var(--ok)':st.active?'var(--brass)':'var(--line-strong)'};border-radius:6px;padding:8px 10px;font-size:12px">
              <div style="font-size:10px;font-weight:800;color:${st.done?'var(--ok)':st.active?'var(--brass)':'var(--mute)'};text-transform:uppercase">${st.done ? '✓ DONE' : st.active ? '● IN PROGRESS' : 'STEP ' + (idx+1)}</div>
              <div style="font-weight:700;margin-top:2px;color:var(--ink)">${st.lbl}</div>
            </div>
          `).join('')}
        </div>

        <div style="background:var(--well);border-radius:8px;padding:14px 16px;margin:14px 0;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;border:1px solid var(--line)">
          <div>
            <span style="font-size:11px;color:var(--mute);text-transform:uppercase;letter-spacing:0.5px">${tr('Est. Total Repayable', 'అంచనా మొత్తం')}</span>
            <div style="font-size:17px;font-weight:700;color:var(--ink);margin-top:2px">${inr(estRepay)}</div>
          </div>
          <div>
            <span style="font-size:11px;color:var(--mute);text-transform:uppercase;letter-spacing:0.5px">${tr('Est. Weekly Installment', 'వారపు వాయిదా')}</span>
            <div style="font-size:17px;font-weight:700;color:var(--ok);margin-top:2px">${inr(estInst)} <small style="font-size:11px;color:var(--mute)">/ ${tr('week', 'వారం')}</small></div>
          </div>
          <div>
            <span style="font-size:11px;color:var(--mute);text-transform:uppercase;letter-spacing:0.5px">${tr('Est. Tenure', 'వ్యవధి')}</span>
            <div style="font-size:17px;font-weight:700;color:var(--ink);margin-top:2px">${estWeeks} ${tr('Weeks', 'వారాలు')}</div>
          </div>
        </div>

        <div style="font-size:13px;color:var(--mute);line-height:1.6;padding:4px 0">
          ${isWaiting ? `
            · ${tr('Your loan application is approved in principle! The admin is adjusting cash and will disburse the loan on or before ','మీ రుణ అభ్యర్థన ఆమోదించబడింది! అడ్మిన్ ప్రస్తుతం నగదు సర్దుబాటు చేస్తున్నారు మరియు ఈ తేదీన లేదా అంతకుముందు నగదు ఇవ్వబడుతుంది: ')}<b style="color:var(--ink);text-decoration:underline">${esc(pend.waitTill || '')}</b>. ${tr('Cash handover will happen directly on the collection visit. No cancellation is permitted once scheduled.', 'కలెక్షన్ రోజున నేరుగా నగదు చేతికి అందించబడుతుంది. ఒకసారి షెడ్యూల్ చేయబడిన తర్వాత రద్దు అనుమతించబడదు.')}
          ` : `
            · ${tr('Our admin verifies past loan track records and KYC before disbursing funds. Once approved, the cash is disbursed and your new weekly installment roadmap opens automatically.', 'రుణం మంజూరు చేసే ముందు అడ్మిన్ మీ రికార్డులు మరియు KYC పరిశీలిస్తారు. రుణం ఆమోదించబడిన వెంటనే నగదు ఇవ్వబడుతుంది మరియు నూతన వాయిదాల ప్రగతి షెడ్యూల్ ప్రారంభమవుతుంది.')}
          `}
        </div>

        ${!isWaiting ? `
          <div class="row" style="margin-top:14px">
            <button class="ghost" onclick="cancelReq('${pend.id}')" style="font-size:12px;color:var(--bad);border-color:var(--bad);padding:6px 14px">${tr('Cancel Request', 'అభ్యర్థన రద్దు చేయండి')}</button>
          </div>
        ` : ''}
      </div>
    `;
  }

  if (!isBorrowerKycDone(m)) {
    return `
      <div class="card" style="border-top:3px solid #E50914">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
          <div>
            <span class="chip bad-t">${tr('KYC REQUIRED FIRST','ముందుగా KYC పూర్తి చేయాలి')}</span>
            <h3 style="margin:8px 0 4px">${tr('Complete Your KYC Before Applying for a Loan','రుణం దరఖాస్తు చేసే ముందు KYC పూర్తి చేయండి')}</h3>
          </div>
        </div>
        <p class="mute" style="margin:4px 0 12px">${tr('Your Digital KYC (Aadhaar Photo, Digital Signature & Signed Thumb Xerox) is not submitted yet. Please complete KYC first before applying for a loan.','మీ డిజిటల్ KYC (ఆధార్ ఫోటో, డిజిటల్ సంతకం & వేలిముద్ర జిరాక్స్) ఇంకా సమర్పించబడలేదు. రుణానికి దరఖాస్తు చేసే ముందు దయచేసి ముందుగా KYC పూర్తి చేయండి.')}</p>
        <div class="row">
          <button type="button" class="gold grow" onclick="kycM_client('${m.id}')">${tr('Complete KYC First →','ముందుగా KYC పూర్తి చేయండి →')}</button>
          <button type="button" class="ghost" onclick="window.cTab='agreement';draw()">${tr('Open Agreement & KYC Tab','ఒప్పందం & KYC చూడండి')}</button>
        </div>
      </div>
    `;
  }

  const defAmt=window.prefillLoanAmt||'';
  const defWks=window.prefillLoanWeeks||20;
  const pv=calcLoanMetrics(Number(defAmt)||10000,defWks);
  const ts=borrowerTrustScore(m);

  return `
    <div class="card" style="border-top:3px solid var(--brass)">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
        <h3 style="margin:0">${tr('Request a New Loan','కొత్త రుణం కావాలా?')}</h3>
        <span class="chip ok">${tr('Unlocked Limit','అర్హత పరిమితి')}: ${inr(ts.limit)}</span>
      </div>
      <p class="mute" style="margin:4px 0 12px">${tr('Pick a preset amount or enter your custom principal and preferred weekly tenure.','కావలసిన మొత్తం మరియు వారపు వ్యవధిని ఎంచుకుని రుణం అభ్యర్థించండి.')}</p>
      <div class="row" style="margin-bottom:10px">
        ${[5000,10000,15000,20000,30000].map(a=>`<button class="pill ${Number(defAmt)===a?'on':''}" onclick="window.prefillLoanAmt=${a};if($('#ra'))$('#ra').value=${a};updateClientLoanPreview(${a},undefined)">${inr(a)}</button>`).join('')}
      </div>
      <label for="ra">${tr('Principal Amount (₹)','అసలు మొత్తం (₹)')}</label>
      <input id="ra" type="number" min="1" data-live="1" placeholder="e.g. 10000" value="${esc(defAmt)}" oninput="updateClientLoanPreview(this.value,undefined)">
      <label style="margin-top:12px">${tr('Preferred Tenure','వ్యవధి (వారాలు)')}</label>
      <div class="row" style="margin-bottom:12px">
        ${[10,15,20,25].map(w=>`<button class="pill ${defWks===w?'on':''}" onclick="window.prefillLoanWeeks=${w};draw()">${w} ${tr('Weeks','వారాలు')}</button>`).join('')}
      </div>
      <div style="background:var(--well);border:1px solid var(--line);border-radius:8px;padding:12px 14px;display:flex;justify-content:space-between;flex-wrap:wrap;gap:12px;margin-bottom:10px">
        <div><span class="mute" style="font-size:11px;text-transform:uppercase">${tr('Est. Total Repayable','అంచనా మొత్తం')}</span><div id="ra_repay" style="font-size:16px;font-weight:700">${defAmt>0?inr(pv.repay):'—'}</div></div>
        <div><span class="mute" style="font-size:11px;text-transform:uppercase">${tr('Est. Weekly Installment','వారపు వాయిదా')}</span><div id="ra_inst" style="font-size:16px;font-weight:700;color:var(--ok)">${defAmt>0?inr(pv.weekly)+' / '+tr('wk','వారం'):'—'}</div></div>
      </div>
      <div class="err" id="re">${rj ? tr('Last request note: ','గత గమనిక: ') + esc(rj.reason) : ''}</div>
      <div class="row" style="margin-top:12px">
        <button class="gold grow" onclick="applyL('${m.id}')">${tr('Submit Loan Request','రుణ అభ్యర్థన పంపండి')}</button>
      </div>
    </div>
  `;
};
function applyL(id){
  const m=mem(id);
  if(m && !isBorrowerKycDone(m)){
    if($('#re')) $('#re').textContent=tr('Please complete KYC first before applying for a loan.','రుణానికి దరఖాస్తు చేసే ముందు దయచేసి ముందుగా KYC పూర్తి చేయండి.');
    toast(tr('Please complete KYC first before applying for a loan','రుణానికి దరఖాస్తు చేసే ముందు ముందుగా KYC పూర్తి చేయండి'));
    kycM_client(m.id);
    return;
  }
  const a=+$('#ra').value;
  if(!(a>0))return $('#re').textContent=tr('Enter an amount above 0','0 కంటే ఎక్కువ మొత్తం నమోదు చేయండి');
  const w=Number(window.prefillLoanWeeks||20);
  const c=calcLoanMetrics(a,w);
  const reqItem = {id:uid(),mid:id,amt:a,repay:c.repay,inst:c.weekly,tenure:c.weeks,by:'Borrower',status:'pending',d:ist(),ts:Date.now()};
  S.reqs.push(reqItem);
  window.prefillLoanAmt='';
  syncAndNotifyAdmin('loan_request', reqItem);
  toast(tr('Request sent to Admin','అడ్మిన్‌కు అభ్యర్థన పంపబడింది'));
  draw();
}

async function ensureUrgencyMedia(id) {
  const rq = (S.reqs || []).find(x => x && x.id === id);
  if (!rq) return null;
  if (rq.urgencyProofImg || typeof safeFetch !== 'function') return rq;
  try {
    const auth = getApiAuthPayload();
    const qs = new URLSearchParams({ media: 'urgency', id });
    const hdrs = getStaffHeaders({});
    if (auth._auth) {
      qs.set('custToken', auth._auth.custToken || '');
      qs.set('phone', auth._auth.phone || '');
    }
    const res = await safeFetch('/api/db?' + qs.toString(), { cache: 'no-store', credentials: 'same-origin', headers: hdrs });
    if (res && res.ok) {
      const d = await safeJson(res);
      if (d && d.ok) {
        if (d.proofImg) rq.urgencyProofImg = d.proofImg;
        if (d.proofImg2) rq.urgencyProofImg2 = d.proofImg2;
      }
    }
  } catch (e) {}
  return rq;
}

function renderQuarterlyUrgencyCard(m) {
  if (!m) return '';
  const st = getMemberQuarterlyUrgencyStatus(m.id);
  const q = st.qInfo;
  const uReq = st.usedReq;
  const curYear = q.year;
  const quarterCells = [1, 2, 3, 4].map((qn) => {
    const k = `${curYear}-Q${qn}`;
    const qReq = st.history.find(r => (r.quarterKey || getIstQuarterInfo(r.d).key) === k && r.status !== 'rejected');
    const isCur = qn === q.quarter;
    return `<div style="padding:7px 8px;border-radius:6px;text-align:center;font-size:11.5px;border:1px solid ${isCur ? 'var(--brass)' : 'var(--line)'};background:${qReq ? 'rgba(70,211,105,0.08)' : isCur ? 'rgba(229,9,20,0.08)' : 'var(--well)'}">
      <div style="font-weight:800;color:${isCur ? 'var(--brass)' : 'var(--ink)'}">Q${qn}</div>
      <div class="mute" style="font-size:10.5px">${qReq ? (qReq.status === 'approved' ? tr('Approved','ఆమోదం') : tr('Used','వాడినది')) : isCur ? tr('Open Now','అందుబాటులో') : (qn < q.quarter ? tr('Closed','ముగిసింది') : tr('Upcoming','తదుపరి'))}</div>
    </div>`;
  }).join('');

  return `<div class="card" style="border-top:3px solid ${st.eligible ? '#E50914' : 'var(--brass)'}">
    <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:10px">
      <div>
        <div style="font-size:10.5px;font-weight:800;letter-spacing:1px;text-transform:uppercase;color:#E50914">${tr('QUARTERLY EMERGENCY SUPPORT · ONCE PER QUARTER','త్రైమాసిక అత్యవసర రుణం · త్రైమాసికానికి ఒకసారి')}</div>
        <h3 style="margin:3px 0 4px">${tr('Urgency Loan Request (Verified Proof Packet)','అత్యవసర రుణ అభ్యర్థన (రుజువులతో)')}</h3>
        <p class="mute" style="margin:0;font-size:12.5px">${tr('Enabled once every calendar quarter for genuine medical, education, livelihood or crisis needs with mandatory supporting proofs.','వైద్యం, విద్య, జీవనోపాధి లేదా అత్యవసర అవసరాలకు సరైన రుజువులతో ప్రతి త్రైమాసికానికి ఒకసారి మాత్రమే అందుబాటులో ఉంటుంది.')}</p>
      </div>
      <span class="chip ${st.eligible ? 'ok' : 'warn'}">${esc(q.key)} · ${st.eligible ? tr('1/1 Slot Available ✓','1/1 అవకాశం అందుబాటులో ✓') : tr('Slot Used · Locked','ఈ త్రైమాసికంలో వాడబడింది')}</span>
    </div>

    <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-top:12px">${quarterCells}</div>

    ${uReq ? `
      <div style="margin-top:12px;padding:12px;border-radius:8px;background:var(--well);border:1px solid var(--line);display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">
        <div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <b>${inr(uReq.amt)} · ${esc(uReq.quarterLabel || uReq.quarterKey || q.label)}</b>
            ${sc(uReq.status)}
          </div>
          <div class="mute" style="font-size:12px;margin-top:4px">${esc(uReq.urgency && uReq.urgency.issuer ? uReq.urgency.issuer : '')}${uReq.urgency && uReq.urgency.docRef ? ' · Ref #' + esc(uReq.urgency.docRef) : ''} · ${tr('Next slot unlocks:','తదుపరి అవకాశం:')} <b>${esc(q.nextQuarterLabel)}</b></div>
        </div>
        <div class="row">
          <button class="ghost" onclick="viewUrgencyProof('${uReq.id}')">${tr('View Proof Packet','రుజువులు చూడు')}</button>
          ${uReq.status === 'pending' ? `<button class="ghost" style="color:var(--bad);border-color:var(--bad)" onclick="cancelReq('${uReq.id}')">${tr('Cancel','రద్దు')}</button>` : ''}
        </div>
      </div>
    ` : `
      ${st.lastRejectedReq ? `<p class="mute" style="color:var(--bad);font-size:12px;margin:10px 0 0">${tr('Previous urgency note:','గత గమనిక:')} ${esc(st.lastRejectedReq.reason || '')}</p>` : ''}
      <div class="row" style="margin-top:12px;justify-content:space-between;align-items:center">
        <span class="mute" style="font-size:12px">${tr('Requires all proof fields + bill/receipt photo before submission.','దరఖాస్తు కోసం అన్ని రుజువుల వివరాలు + ఫోటో తప్పనిసరి.')}</span>
        <button class="gold" onclick="openUrgencyLoanM('${m.id}')" ${st.blocked ? 'disabled' : ''}>${tr('Submit Urgency Loan & Proofs →','అత్యవసర రుణం & రుజువులు పంపండి →')}</button>
      </div>
    `}
  </div>`;
}

function updateUrgencyPreview() {
  const a = Number($('#ur_amt')?.value || 5000);
  const w = Number($('#ur_wks')?.value || 10);
  const c = calcLoanMetrics(a > 0 ? a : 0, w);
  if ($('#ur_repay')) $('#ur_repay').textContent = a > 0 ? inr(c.repay) : '—';
  if ($('#ur_inst')) $('#ur_inst').textContent = a > 0 ? (inr(c.weekly) + ' / ' + tr('wk', 'వారం')) : '—';
  const rTxt = ($('#ur_reason')?.value || '').trim().length;
  if ($('#ur_rcnt')) $('#ur_rcnt').textContent = `${rTxt}/500 (${tr('min 15 chars', 'కనీసం 15 అక్షరాలు')})`;
}

async function previewUrgencyImgFile(inputEl, prevId, slot) {
  const f = inputEl && inputEl.files && inputEl.files[0];
  const pEl = document.getElementById(prevId);
  if (!f) return;
  try {
    const dataUrl = await compressProofImage(f);
    if (slot === 2) _urgProofCache2 = dataUrl; else _urgProofCache1 = dataUrl;
    if (pEl) pEl.innerHTML = `<img src="${safeMediaUrl(dataUrl)}" alt="Urgency Proof ${slot}" style="max-height:96px;border-radius:6px;border:1px solid var(--ok);margin-top:6px">`;
  } catch (e) {
    if (slot === 2) _urgProofCache2 = ''; else _urgProofCache1 = '';
    if (pEl) pEl.innerHTML = `<span style="color:var(--bad);font-size:11.5px">${tr('Use valid JPG/PNG/WebP under 10MB','దయచేసి JPG/PNG/WebP చిత్రం ఎంచుకోండి')}</span>`;
  }
}

function openUrgencyLoanM(mid) {
  const m = mem(mid) || (active()[0] || null);
  if (!m) return toast(tr('Select a member first', 'ముందుగా సభ్యుని ఎంచుకోండి'));
  const st = getMemberQuarterlyUrgencyStatus(m.id);
  const q = st.qInfo;
  if (!st.eligible) {
    const r = st.usedReq;
    openM(`
      <div style="border-bottom:2px solid var(--brass);padding-bottom:10px;margin-bottom:14px">
        <span class="chip warn">${esc(q.key)} · ${tr('QUARTERLY QUOTA USED','త్రైమాసిక పరిమితి ముగిసింది')}</span>
        <h3 style="margin:8px 0 4px">${tr('Urgency Loan Enabled Once Per Quarter','త్రైమాసికానికి ఒకసారి మాత్రమే అత్యవసర రుణం')}</h3>
        <p class="mute" style="margin:0">${esc(nm(m))} · ${esc(m.phone)}</p>
      </div>
      <div style="background:var(--well);border:1px solid var(--line);border-radius:8px;padding:12px;font-size:13px;line-height:1.6">
        ${st.blocked ? `<div style="color:var(--bad)"><b>${tr('Account Locked/Blocked','ఖాతా బ్లాక్ చేయబడింది')}</b></div>` : `
          <div><b>${tr('Current Quarter Slot','ప్రస్తుత త్రైమాసికం')}:</b> ${esc(q.label)} — <span style="color:var(--bad)">${tr('Already Submitted','ఇప్పటికే ఉపయోగించబడింది')}</span></div>
          ${r ? `<div><b>${tr('Existing Request','మునుపటి అభ్యర్థన')}:</b> ${inr(r.amt)} (${esc(r.status)}) on ${esc(r.d || '-')}</div>` : ''}
          <div><b>${tr('Next Urgency Slot Opens On','తదుపరి అవకాశం ప్రారంభ తేదీ')}:</b> <span style="color:var(--ok);font-weight:700">${esc(q.nextQuarterLabel)}</span></div>
        `}
      </div>
      <div class="row" style="margin-top:14px">
        ${r ? `<button class="gold" onclick="closeM();viewUrgencyProof('${r.id}')">${tr('Inspect Submitted Proofs','సమర్పించిన రుజువులు చూడు')}</button>` : ''}
        <button class="ghost grow" onclick="closeM()">${tr('Close','మూసివేయి')}</button>
      </div>
    `);
    return;
  }

  _urgProofCache1 = '';
  _urgProofCache2 = '';
  const ts = borrowerTrustScore(m);
  const todayStr = ist();
  const nextDayStr = getSuggestedDisburseDate(todayStr, 1);

  openM(`
    <div style="border-bottom:2px solid #E50914;padding-bottom:10px;margin-bottom:12px">
      <span class="chip bad-t">${esc(q.key)} · ${tr('ONCE PER QUARTER URGENCY SUBMISSION','త్రైమాసికానికి ఒక్కసారి · అత్యవసర దరఖాస్తు')}</span>
      <h3 style="margin:8px 0 2px">${tr('Urgency Loan Request & Complete Proof Packet','అత్యవసర రుణ అభ్యర్థన & పూర్తి రుజువులు')}</h3>
      <p class="mute" style="margin:0;font-size:12.5px">${esc(nm(m))} · ${esc(m.phone)} · ${tr('Eligible Limit','అర్హత పరిమితి')}: <b>${inr(ts.limit)}</b></p>
    </div>

    <div class="row" style="gap:6px;margin-bottom:8px">
      ${[3000, 5000, 10000, 15000].map(a => `<button type="button" class="pill" onclick="if($('#ur_amt'))$('#ur_amt').value=${a};updateUrgencyPreview()">${inr(a)}</button>`).join('')}
    </div>
    <div class="row">
      <div class="grow"><label for="ur_amt"><b>${tr('Urgent Amount Needed (₹)','అవసరమైన మొత్తం (₹)')}</b></label><input id="ur_amt" type="number" min="500" max="50000" value="5000" oninput="updateUrgencyPreview()"></div>
      <div class="grow"><label for="ur_wks"><b>${tr('Tenure (Weeks)','వ్యవధి (వారాలు)')}</b></label><select id="ur_wks" onchange="updateUrgencyPreview()"><option value="10" selected>10 ${tr('Weeks','వారాలు')}</option><option value="15">15 ${tr('Weeks','వారాలు')}</option><option value="20">20 ${tr('Weeks','వారాలు')}</option></select></div>
    </div>
    <div style="background:var(--well);border:1px solid var(--line);border-radius:6px;padding:8px 12px;margin:8px 0;display:flex;justify-content:space-between;font-size:12.5px">
      <span>${tr('Repayable','చెల్లించాల్సినది')}: <b id="ur_repay">${inr(calcLoanMetrics(5000,10).repay)}</b></span>
      <span>${tr('Weekly','వారపు వాయిదా')}: <b id="ur_inst" style="color:var(--ok)">${inr(calcLoanMetrics(5000,10).weekly)} / ${tr('wk','వారం')}</b></span>
    </div>

    <div class="row">
      <div class="grow"><label for="ur_cat"><b>${tr('Urgency Category *','అత్యవసర విభాగం *')}</b></label>
        <select id="ur_cat">${Object.entries(URGENCY_CATS).map(([k, v]) => `<option value="${k}">${tr(v.en, v.te)}</option>`).join('')}</select>
      </div>
      <div class="grow"><label for="ur_payout"><b>${tr('Priority Payout Mode *','చెల్లింపు విధానం *')}</b></label>
        <select id="ur_payout"><option value="cash_today">${tr('Priority Cash Handover','తక్షణ నగదు అందజేత')}</option><option value="upi_instant">${tr('Same-Day Bank / UPI','బ్యాంక్ / UPI ట్రాన్స్‌ఫర్')}</option></select>
      </div>
    </div>

    <div class="row">
      <div class="grow"><label for="ur_issuer"><b>${tr('Hospital / Institution / Authority Name *','ఆసుపత్రి / సంస్థ / అధికారి పేరు *')}</b></label><input id="ur_issuer" maxlength="120" placeholder="${tr('e.g. GGH Hospital / School / Panchayat','ఉదా. ఆసుపత్రి / పాఠశాల పేరు')}"></div>
      <div class="grow"><label for="ur_docref"><b>${tr('Official Bill / Receipt / Case Ref No. *','బిల్ / రసీదు / రిఫరెన్స్ నంబర్ *')}</b></label><input id="ur_docref" maxlength="80" placeholder="${tr('e.g. OP-4821 / INV-2026-9','ఉదా. బిల్ / రిజిస్ట్రేషన్ నంబర్')}"></div>
    </div>

    <div class="row">
      <div class="grow"><label for="ur_incdate"><b>${tr('Incident / Emergency Date *','సంఘటన తేదీ *')}</b></label><input id="ur_incdate" type="date" value="${todayStr}"></div>
      <div class="grow"><label for="ur_needdate"><b>${tr('Funds Needed By Date *','నిధులు కావలసిన తేదీ *')}</b></label><input id="ur_needdate" type="date" value="${nextDayStr}"></div>
    </div>

    <div class="row">
      <div class="grow"><label for="ur_cname"><b>${tr('Verification Witness / Doctor / Relative Name *','ధృవీకరణ వ్యక్తి పేరు *')}</b></label><input id="ur_cname" maxlength="80" placeholder="${tr('Full name of contactable person','సంప్రదించదగిన వ్యక్తి పేరు')}"></div>
      <div class="grow"><label for="ur_cphone"><b>${tr('Verification 10-Digit Mobile *','ధృవీకరణ 10-అంకెల ఫోన్ *')}</b></label><input id="ur_cphone" type="tel" maxlength="10" placeholder="9876543210"></div>
    </div>

    <label for="ur_reason" style="margin-top:8px"><b>${tr('Detailed Emergency Explanation *','వివరణాత్మక కారణం *')}</b> <small id="ur_rcnt" class="mute">0/500 (${tr('min 15 chars','కనీసం 15 అక్షరాలు')})</small></label>
    <textarea id="ur_reason" rows="3" maxlength="500" oninput="updateUrgencyPreview()" placeholder="${tr('Explain the emergency situation, exact expense breakup, and why urgent funds are required...','అత్యవసర పరిస్థితి మరియు ఖర్చు వివరాలను స్పష్టంగా రాయండి...')}"></textarea>

    <div class="row" style="margin-top:8px">
      <div class="grow">
        <label for="ur_img1"><b>${tr('Primary Urgency Proof Document Photo *','ప్రధాన రుజువు ఫోటో (తప్పనిసరి) *')}</b></label>
        <input id="ur_img1" type="file" accept="image/png,image/jpeg,image/webp" onchange="previewUrgencyImgFile(this,'ur_prev1',1)">
        <div id="ur_prev1"></div>
      </div>
      <div class="grow">
        <label for="ur_img2"><b>${tr('Secondary Supporting Document (Optional)','రెండవ సపోర్టింగ్ ఫోటో (ఐచ్ఛికం)')}</b></label>
        <input id="ur_img2" type="file" accept="image/png,image/jpeg,image/webp" onchange="previewUrgencyImgFile(this,'ur_prev2',2)">
        <div id="ur_prev2"></div>
      </div>
    </div>

    <label style="display:flex;gap:8px;align-items:flex-start;margin-top:10px;font-size:12.5px;cursor:pointer">
      <input id="ur_declare" type="checkbox" style="width:auto;margin-top:3px">
      <span>${tr('I hereby declare that all emergency fields and uploaded proof documents are 100% genuine. I understand this Urgency Loan facility is locked for the rest of this quarter once submitted.','ఈ అత్యవసర వివరాలు మరియు రుజువులు నిజమైనవని నేను ధృవీకరిస్తున్నాను. ఈ త్రైమాసికానికి ఇది ఒక్కసారి మాత్రమే అందుబాటులో ఉంటుందని నాకు తెలుసు.')}</span>
    </label>

    <div class="err" id="ure"></div>
    <div class="row" style="margin-top:12px">
      <button type="button" class="ghost" onclick="closeM()">${tr('Cancel','రద్దు')}</button>
      <button type="button" class="gold grow" onclick="submitUrgencyLoan('${m.id}')">${tr('Submit Urgency Loan & All Proofs ✓','అత్యవసర రుణం & రుజువులు పంపండి ✓')}</button>
    </div>
  `);
}

async function submitUrgencyLoan(mid) {
  const m = mem(mid);
  const errEl = $('#ure');
  const setErr = (msg) => { if (errEl) errEl.textContent = msg; return; };
  if (!m) return setErr(tr('Member record not found', 'సభ్యుడు కనుగొనబడలేదు'));
  if (!isBorrowerKycDone(m)) {
    return setErr(tr('Please complete KYC first under Agreement & KYC before applying for an urgency loan.', 'అత్యవసర రుణానికి దరఖాస్తు చేసే ముందు దయచేసి ముందుగా KYC పూర్తి చేయండి.'));
  }

  const st = getMemberQuarterlyUrgencyStatus(m.id);
  if (!st.eligible) {
    return setErr(tr(`Quarterly urgency slot already used (${st.qInfo.key}). Next opens ${st.qInfo.nextQuarterLabel}.`, `ఈ త్రైమాసిక అవకాశం ఇప్పటికే వాడబడింది (${st.qInfo.key}).`));
  }

  const amt = Math.round(Number($('#ur_amt')?.value || 0));
  const wks = Number($('#ur_wks')?.value || 10);
  if (!(amt >= 500 && amt <= 500000)) return setErr(tr('Enter valid urgent amount (₹500 - ₹5,00,000)', 'సరైన మొత్తం (₹500 - ₹5,00,000) నమోదు చేయండి'));

  const category = ($('#ur_cat')?.value || '').trim();
  const payoutMode = ($('#ur_payout')?.value || 'cash_today').trim();
  const issuer = ($('#ur_issuer')?.value || '').trim().slice(0, 120);
  const docRef = ($('#ur_docref')?.value || '').trim().slice(0, 80);
  const incidentDate = ($('#ur_incdate')?.value || '').trim();
  const neededBy = ($('#ur_needdate')?.value || '').trim();
  const contactName = ($('#ur_cname')?.value || '').trim().slice(0, 80);
  const contactPhone = ($('#ur_cphone')?.value || '').replace(/\D+/g, '').slice(-10);
  const reason = ($('#ur_reason')?.value || '').trim().slice(0, 500);
  const declared = Boolean($('#ur_declare')?.checked);

  if (!URGENCY_CATS[category]) return setErr(tr('Select an urgency category', 'అత్యవసర విభాగం ఎంచుకోండి'));
  if (issuer.length < 2) return setErr(tr('Hospital / Institution / Authority name is required', 'ఆసుపత్రి / సంస్థ పేరు నమోదు చేయండి'));
  if (docRef.length < 2) return setErr(tr('Bill / Receipt / Case Ref number is required', 'బిల్ / రిఫరెన్స్ నంబర్ నమోదు చేయండి'));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(incidentDate) || !/^\d{4}-\d{2}-\d{2}$/.test(neededBy)) return setErr(tr('Valid Incident Date and Needed-By Date are required', 'సంఘటన తేదీ మరియు కావలసిన తేదీ ఎంచుకోండి'));
  if (contactName.length < 2 || !/^[6-9]\d{9}$/.test(contactPhone)) return setErr(tr('Enter valid verification contact name & 10-digit phone', 'సరైన ధృవీకరణ వ్యక్తి పేరు మరియు 10 అంకెల ఫోన్ నమోదు చేయండి'));
  if (reason.length < 15) return setErr(tr('Detailed emergency explanation must be at least 15 characters', 'కారణం కనీసం 15 అక్షరాలు ఉండాలి'));
  if (!declared) return setErr(tr('Please tick the proof authenticity declaration checkbox', 'దయచేసి ధృవీకరణ చెక్‌బాక్స్ టిక్ చేయండి'));

  let img1 = _urgProofCache1 || '';
  if (!img1) {
    const f1 = $('#ur_img1')?.files?.[0];
    if (!f1) return setErr(tr('Mandatory primary urgency proof document photo is required', 'ప్రధాన రుజువు ఫోటో తప్పనిసరిగా అప్‌లోడ్ చేయండి'));
    try { img1 = await compressProofImage(f1); } catch (e) { return setErr(tr('Invalid primary proof image (use JPG/PNG/WebP)', 'సరైన JPG/PNG/WebP చిత్రం ఉపయోగించండి')); }
  }
  let img2 = _urgProofCache2 || '';
  if (!img2 && $('#ur_img2')?.files?.[0]) {
    try { img2 = await compressProofImage($('#ur_img2').files[0]); } catch (e) {}
  }

  const c = calcLoanMetrics(amt, wks);
  const qInfo = st.qInfo;
  const who = isStaff() ? (U.role === 'a' ? 'Admin (Urgent)' : 'Collector (Urgent)') : 'Borrower (Urgent)';
  const reqItem = {
    id: uid(),
    mid: m.id,
    amt,
    repay: c.repay,
    inst: c.weekly,
    tenure: c.weeks,
    by: who,
    status: 'pending',
    d: qInfo.ymd,
    ts: Date.now(),
    isUrgent: true,
    kind: 'urgency',
    priority: 'urgent',
    quarterKey: qInfo.key,
    quarterLabel: qInfo.label,
    urgency: {
      category,
      reason,
      issuer,
      docRef,
      incidentDate,
      neededBy,
      payoutMode,
      contactName,
      contactPhone,
      declared: true,
      declaredAt: Date.now()
    },
    urgencyProofImg: img1,
    urgencyProofImg2: img2 || ''
  };

  S.reqs.push(reqItem);
  _urgProofCache1 = '';
  _urgProofCache2 = '';
  const slimPayload = Object.assign({}, reqItem, { hasUrgencyProof: true, hasUrgencyProof2: Boolean(img2) });
  delete slimPayload.urgencyProofImg;
  delete slimPayload.urgencyProofImg2;
  await syncAndNotifyAdmin('loan_request', slimPayload);
  closeM();
  chime();
  toast(tr(`Urgency loan & proofs submitted for ${qInfo.key} ✓`, `${qInfo.key} అత్యవసర రుణం & రుజువులు పంపబడ్డాయి ✓`));
  draw();
}

async function viewUrgencyProof(id) {
  const rq = await ensureUrgencyMedia(id);
  if (!rq) return toast(tr('Urgency request not found', 'అభ్యర్థన కనుగొనబడలేదు'));
  const m = mem(rq.mid);
  const urg = (rq.urgency && typeof rq.urgency === 'object') ? rq.urgency : {};
  const cat = URGENCY_CATS[urg.category] ? tr(URGENCY_CATS[urg.category].en, URGENCY_CATS[urg.category].te) : (urg.category || '-');
  const p1 = safeMediaUrl(rq.urgencyProofImg);
  const p2 = safeMediaUrl(rq.urgencyProofImg2);
  openM(`
    <div style="border-bottom:2px solid #E50914;padding-bottom:10px;margin-bottom:12px">
      <span class="chip bad-t">URGENT · ${esc(rq.quarterLabel || rq.quarterKey || 'Quarterly')}</span>
      <h3 style="margin:8px 0 2px">${tr('Urgency Loan Verification Packet','అత్యవసర రుణ రుజువుల పరిశీలన')}</h3>
      <p class="mute" style="margin:0">${m ? esc(nm(m)) + ' · ' + esc(m.phone) : esc(rq.mid)} · <b>${inr(rq.amt)}</b></p>
    </div>
    <div style="background:var(--well);border:1px solid var(--line);border-radius:8px;padding:12px;font-size:12.5px;display:grid;gap:6px">
      <div><b>${tr('Category','విభాగం')}:</b> ${esc(cat)} · <b>${tr('Status','స్థితి')}:</b> ${esc((rq.status||'pending').toUpperCase())}</div>
      <div><b>${tr('Authority / Hospital','సంస్థ / ఆసుపత్రి')}:</b> ${esc(urg.issuer||'-')}</div>
      <div><b>${tr('Bill / Case Ref No.','బిల్ / రిఫరెన్స్ నం.')}:</b> ${esc(urg.docRef||'-')}</div>
      <div><b>${tr('Incident Date','సంఘటన తేదీ')}:</b> ${esc(urg.incidentDate||'-')} · <b>${tr('Needed By','అవసరం తేదీ')}:</b> ${esc(urg.neededBy||'-')}</div>
      <div><b>${tr('Preferred Payout','చెల్లింపు విధానం')}:</b> ${urg.payoutMode === 'upi_instant' ? tr('Same-Day Bank / UPI','బ్యాంక్ / UPI') : tr('Priority Cash Handover','తక్షణ నగదు')}</div>
      <div><b>${tr('Verification Contact','ధృవీకరణ వ్యక్తి')}:</b> ${esc(urg.contactName||'-')} (${esc(urg.contactPhone||'-')})</div>
      <div><b>${tr('Detailed Reason','వివరణ')}:</b> ${esc(urg.reason||'-')}</div>
    </div>
    <div style="margin-top:12px;display:grid;gap:10px">
      ${p1 ? `<div><b style="font-size:12px">${tr('Primary Proof Document','ప్రధాన రుజువు ఫోటో')}</b><img src="${p1}" alt="Urgency Proof 1" style="max-width:100%;max-height:55vh;display:block;margin-top:6px;border-radius:6px;border:1px solid var(--line)"></div>` : `<p class="mute">${tr('Primary proof image not attached or still loading.','ప్రధాన ఫోటో లేదు.')}</p>`}
      ${p2 ? `<div><b style="font-size:12px">${tr('Secondary Supporting Photo','రెండవ రుజువు ఫోటో')}</b><img src="${p2}" alt="Urgency Proof 2" style="max-width:100%;max-height:45vh;display:block;margin-top:6px;border-radius:6px;border:1px solid var(--line)"></div>` : ''}
    </div>
    <div class="row" style="margin-top:14px">
      ${U && U.role === 'a' && (rq.status === 'pending' || rq.status === 'waiting') ? `<button class="gold" onclick="closeM();apvM('${rq.id}')">${tr('Approve & Disburse','ఆమోదించి మంజూరు')}</button><button class="bad" onclick="closeM();rejLM('${rq.id}')">${tr('Reject','తిరస్కరించు')}</button>` : ''}
      <button class="ghost grow" onclick="closeM()">${tr('Close','మూసివేయి')}</button>
    </div>
  `);
}

function printTrustCertificate(mid) {
  const m = mem(mid);
  if (!m) return toast(tr('Member not found', 'సభ్యుడు కనుగొనబడలేదు'));
  const ts = borrowerTrustScore(m);
  const v = vil(m.vid);
  const firm = (S.settings && S.settings.firm) ? S.settings.firm : 'Gangaya Finance';
  const qrFooter = buildDocQrFooterHtml('vd-trust-' + m.id, 'Scan for Live Credit & Trust Status', 'తాజా క్రెడిట్ & ట్రస్ట్ వివరాలు స్కాన్ చేసి చూడండి', 'TRUST-' + m.id.toUpperCase());
  const html = `
    <div style="border:3px solid #D4AF37;padding:24px;border-radius:10px;background:#FFFFFF;color:#111111;max-width:680px;margin:0 auto">
      <div style="text-align:center;border-bottom:2px solid #E50914;padding-bottom:14px">
        <div style="font-size:11px;letter-spacing:2px;font-weight:800;color:#E50914">OFFICIAL CREDITWORTHINESS RECORD</div>
        <h2 style="margin:6px 0;font-size:24px;color:#111">${esc(firm)} — Trust & Credit Certificate</h2>
        <div style="font-size:12px;color:#555">Khata #${esc(m.id.toUpperCase())} · Issued on ${ist()}</div>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin:18px 0;font-size:13.5px">
        <div><b>Borrower Name:</b> ${esc(nm(m))}</div>
        <div><b>Mobile:</b> ${esc(m.phone)}</div>
        <div><b>Village:</b> ${esc(vl(v))} (${day(v.day)})</div>
        <div><b>KYC Status:</b> ${ts.kycOk ? 'Verified & Locked ✓' : 'Under Review'}</div>
      </div>
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;background:#F8F9FA;padding:14px;border-radius:8px;border:1px solid #DDD;text-align:center">
        <div><div style="font-size:11px;color:#666">KHATA TRUST SCORE</div><div style="font-size:26px;font-weight:800;color:#111">${ts.score}/900</div><div style="font-size:12px;font-weight:700;color:#B8860B">${esc(ts.tier)} Tier</div></div>
        <div><div style="font-size:11px;color:#666">UNLOCKED LIMIT</div><div style="font-size:24px;font-weight:800;color:#16a34a">${inr(ts.limit)}</div><div style="font-size:11px;color:#555">Verified Limit</div></div>
        <div><div style="font-size:11px;color:#666">TRACK RECORD</div><div style="font-size:24px;font-weight:800;color:#111">${ts.totalPays}</div><div style="font-size:11px;color:#555">${ts.closedLoans} Completed Cycles</div></div>
      </div>
      <p style="font-size:12px;color:#555;margin-top:16px;text-align:center">Verified digital record generated by ${esc(firm)}. Zero hidden charges &amp; 0% pre-closure penalty.</p>
      <div style="display:flex;justify-content:space-between;align-items:flex-end;flex-wrap:wrap;gap:12px;margin-top:18px;padding-top:14px;border-top:1px dashed #cccccc">
        ${qrFooter}
        <div class="seal-box"><div style="font-size:10px;font-weight:800;letter-spacing:1px;color:#E50914">GANGAYA FINANCE</div><div style="font-size:12px;font-weight:800;color:#141414;margin:4px 0">VERIFIED TRUST</div><div style="font-size:9px;color:#525252">Authorized Signatory</div></div>
      </div>
    </div>
  `;
  printIsolatedDoc(`Trust-Certificate-${m.id}`, html);
}

function openQuickJumpM() {
  if (!isStaff()) return;
  const adm = U.role === 'a';
  const tabs = adm ? Object.keys(TABS) : COLLECTOR_TABS;
  const ms = active().slice(0, 60);
  openM(`
    <h3 style="margin:0 0 6px">${tr('Quick Command & Member Jump','త్వరిత శోధన & విభాగ జంప్')}</h3>
    <p class="mute" style="margin:0 0 10px;font-size:12px">${tr('Jump instantly to any section or search any borrower. (Shortcut: Ctrl+K)','ఏ విభాగానికైనా లేదా సభ్యుని ఖాతాకు త్వరగా వెళ్లండి.')}</p>
    <input id="qj_inp" data-live="1" placeholder="${tr('Type borrower name, phone, or tab...','పేరు, ఫోన్ లేదా విభాగం టైప్ చేయండి...')}" oninput="const v=this.value.toLowerCase();debounceInput('qj_flt',()=>{document.querySelectorAll('#qj_list .qj-row').forEach(el=>{el.style.display=el.dataset.s.includes(v)?'flex':'none'});},140)">
    <div class="pills" style="margin:10px 0">${tabs.map(t => `<button class="pill" onclick="closeM();go('${t}')">${tr(...TABS[t])}</button>`).join('')}</div>
    <div id="qj_list" style="max-height:280px;overflow:auto;display:grid;gap:6px">
      ${ms.map(m => {
        const d = due(m);
        return `<div class="item qj-row" data-s="${esc((nm(m) + ' ' + m.phone + ' ' + vl(vil(m.vid))).toLowerCase())}">
          <div><b>${esc(nm(m))}</b> <span class="mute">· ${esc(m.phone)} · ${esc(vl(vil(m.vid)))}</span></div>
          <div class="row"><span class="chip ${d>0?'warn':'ok'}" style="font-size:11px">${inr(d)}</span><button class="gold" onclick="closeM();openPassbookM('${m.id}')">${tr('Passbook','పాస్‌బుక్')}</button></div>
        </div>`;
      }).join('')}
    </div>
  `);
  setTimeout(() => $('#qj_inp')?.focus(), 40);
}
if (typeof document !== 'undefined' && document.addEventListener) {
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && String(e.key || '').toLowerCase() === 'k' && isStaff()) {
      e.preventDefault();
      openQuickJumpM();
    }
  });
}
let _aiScriptLoading=null;
function loadAiAssistantModule(){
  if(typeof global!=='undefined'&&global.__GF_AI_ASSISTANT)return Promise.resolve(global.__GF_AI_ASSISTANT);
  if(typeof window!=='undefined'&&window.__GF_AI_ASSISTANT)return Promise.resolve(window.__GF_AI_ASSISTANT);
  if(typeof document==='undefined'||!document.createElement)return Promise.resolve(null);
  if(_aiScriptLoading)return _aiScriptLoading;
  _aiScriptLoading=new Promise((resolve)=>{
    const sc=document.createElement('script');
    sc.src='/assets/ai-assistant.js?v=41';
    sc.defer=true;
    sc.onload=()=>resolve((typeof window!=='undefined'&&window.__GF_AI_ASSISTANT)||null);
    sc.onerror=()=>resolve(null);
    document.body.appendChild(sc);
  });
  return _aiScriptLoading;
}
async function askKhataAiStream(scope, mid){
  const qEl=scope==='staff'?$('#ai_q_staff'):$('#ai_q_client');
  const outEl=scope==='staff'?$('#ai_out_staff'):$('#ai_out_client');
  const stEl=scope==='staff'?$('#ai_st_staff'):$('#ai_st_client');
  const btnEl=scope==='staff'?$('#ai_btn_staff'):$('#ai_btn_client');
  const prompt=(qEl&&qEl.value?qEl.value:'').trim();
  if(!prompt)return toast(tr('Enter a question for Khata AI','ప్రశ్న నమోదు చేయండి'));
  const mod=await loadAiAssistantModule();
  if(!mod||typeof mod.streamKhataAi!=='function'){
    if(outEl)outEl.textContent=tr('AI module could not load right now.','AI మాడ్యూల్ లోడ్ కాలేదు.');
    return;
  }
  const focusMid = mid || (scope === 'staff' && typeof window !== 'undefined' ? (window.suM || '') : '');
  const reqHeaders = scope === 'staff' ? getStaffHeaders() : {};
  const baseAuth = scope === 'staff' ? getApiAuthPayload() : getApiAuthPayload();
  await mod.streamKhataAi({
    prompt,
    outEl,
    statusEl:stEl,
    btnEl,
    headers:reqHeaders,
    authBody:Object.assign({}, baseAuth, { scope: scope === 'staff' ? 'staff' : 'client' }, focusMid ? { mid: focusMid } : {}),
    loadingLabel:tr('Streaming...','వస్తోంది...'),
    thinkingLabel:tr('Connecting to Khata AI...','AI కనెక్ట్ అవుతోంది...'),
    streamingLabel:tr('Streaming answer live...','సమాధానం లైవ్‌లో వస్తోంది...')
  });
}
const aiWidgetHtml=(scope, mid)=>`<div class="gf-ai-box">
  <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px">
    <b style="font-size:13px">${tr('Khata AI Assistant (Live Stream)','ఖాతా AI సహాయకుడు (లైవ్ స్ట్రీమ్)')}</b>
    <span id="ai_st_${scope}" class="mute" style="font-size:11px">${tr('Token-by-token live answer','తక్షణ లైవ్ సమాధానం')}</span>
  </div>
  <div class="row" style="margin-top:8px">
    <input id="ai_q_${scope}" class="grow" data-live="1" maxlength="300" placeholder="${scope==='staff'?tr('Ask about this customer, dues, pending proofs, or draft a reply...','ఈ కస్టమర్ బకాయి, చెల్లింపు లేదా సమాధానం అడగండి...'):tr('Ask your balance due, UPI steps, or collection day...','మీ బకాయి, UPI చెల్లింపు లేదా గ్రామం రోజు అడగండి...')}" onkeydown="if(event.key==='Enter')askKhataAiStream('${scope}','${esc(mid||'')}')">
    <button type="button" id="ai_btn_${scope}" class="gold" onclick="askKhataAiStream('${scope}','${esc(mid||'')}')">${tr('Ask AI','AI అడుగు')}</button>
  </div>
  <div id="ai_out_${scope}" class="gf-ai-out mute">${tr('Type a question above for instant verified answers.','ఖచ్చితమైన వివరాల కోసం పైన ప్రశ్న అడగండి.')}</div>
</div>`;
const msgs=id=>S.chats[id]||(S.chats[id]=[]);
const thread=(id,me)=>msgs(id).map(x=>{const sender=(x.f==='m'||x.f==='c'||x.from==='m')?'c':(x.from==='admin'||x.f==='a'?'a':x.f);const txt=x.t||x.text||'';const isSelf=sender===me||(me==='a'&&sender==='a');return `<div style="text-align:${isSelf?'right':'left'};margin:6px 0"><span class="chip" style="display:inline-block;max-width:85%;white-space:pre-wrap;text-align:left;border-color:${isSelf?'var(--brass)':'var(--line)'}">${esc(txt)}</span></div>`;}).join('')||`<p class="mute">${tr('No messages yet. Start the conversation below!','సందేశాలు ఇంకా లేవు. క్రింద నుండి సందేశం పంపండి!')}</p>`;
function send(id,f){const i=$('#cm'),t=(i?i.value:'').trim().slice(0,500);if(!t)return;const arr=msgs(id);if(f!=='c'){arr.forEach(m=>{if(isIncomingChatMsg(m))m.seenByAdmin=true;});}arr.push({f,t,ts:Date.now()});draw();if(f==='c'){syncAndNotifyAdmin('support_message',{mid:id,text:t});}else{if(typeof note==='function')note(id,`Admin sent you a support message: ${t}`,`అడ్మిన్ నుండి సందేశం: ${t}`);save({immediate:true});toast(tr('Message sent to customer ✓','కస్టమర్‌కు సందేశం పంపబడింది ✓'));}$('#cm')?.focus()}
const chatBox=(id,me)=>`<div style="max-height:280px;overflow:auto">${thread(id,me)}</div><div class="row" style="margin-top:10px"><input id="cm" class="grow" maxlength="500" data-live="1" placeholder="${tr('Type a message','సందేశం టైప్ చేయండి')}" onkeydown="if(event.key==='Enter')send('${id}','${me}')"><button class="gold" onclick="send('${id}','${me}')">${tr('Send','పంపు')}</button></div>`;
const chatUI=m=>`<div class="card"><h3>${tr('Help & Support','సహాయం మరియు మద్దతు')}</h3>${chatBox(m.id,'c')}${aiWidgetHtml('client', m.id)}</div>`;

/* Receipts & Offline Vector SVG QR Generator */
function buildQrSvg(text, size) {
  const s = Number(size) || 170;
  const QR = typeof QRCode !== 'undefined' ? QRCode : (typeof window !== 'undefined' ? window.QRCode : null);
  if (QR) {
    try {
      const dummy = { innerHTML:'', title:'', appendChild(){}, hasChildNodes(){return false}, removeChild(){}, childNodes:[] };
      const lvl = QR.CorrectLevel && QR.CorrectLevel.M !== undefined ? QR.CorrectLevel.M : 0;
      const qr = new QR(dummy, { width: s, height: s, correctLevel: lvl });
      qr._oDrawing = { draw(){}, clear(){}, makeImage(){} };
      qr.makeCode(String(text || ''));
      const model = qr && qr._oQRCode;
      if (model && typeof model.getModuleCount === 'function') {
        const n = model.getModuleCount();
        const pad = 2;
        const tot = n + pad * 2;
        let pathData = '';
        for (let row = 0; row < n; row++) {
          for (let col = 0; col < n; col++) {
            if (model.isDark(row, col)) pathData += `M${col + pad} ${row + pad}h1v1h-1z`;
          }
        }
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${tot} ${tot}" width="${s}" height="${s}" shape-rendering="crispEdges" role="img" aria-label="UPI QR Code" style="display:block;background:#FFFFFF"><rect width="${tot}" height="${tot}" fill="#FFFFFF"/><path d="${pathData}" fill="#000000"/></svg>`;
      }
    } catch (e) {}
  }
  return '';
}

function renderQrBox(sel, text, size) {
  const q = $(sel);
  if (!q) return;
  const s = Number(size) || 170;
  const svg = buildQrSvg(text, s);
  if (svg) {
    q.innerHTML = svg;
    return;
  }
  q.innerHTML = `<img src="https://api.qrserver.com/v1/create-qr-code/?size=${s}x${s}&data=${encodeURIComponent(text)}" width="${s}" height="${s}" alt="UPI QR Code" style="display:block;background:#FFFFFF">`;
}

function downloadQrCard(text, fname) {
  const svg = buildQrSvg(text, 320);
  if (!svg) return toast(tr('QR download unavailable','QR డౌన్‌లోడ్ సాధ్యపడలేదు'));
  try {
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = (fname || 'Gangaya_UPI_QR') + '.svg';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast(tr('QR Code downloaded!','QR కోడ్ డౌన్‌లోడ్ అయింది!'));
  } catch (e) {}
}

const rid=()=>{const n=Math.floor(Math.random()*900000+100000);return 'RCPT'+n};
function rcptBody(r){const m=mem(r.mid);const vUrl=(typeof location!=='undefined'?location.origin+location.pathname:'https://gangaya-money-lending.vercel.app/')+'#vr-'+r.id;const svg=buildQrSvg(vUrl,120);return `<div style="text-align:center;padding:10px 0"><small style="letter-spacing:1px;color:var(--mute)">GANGAYA FINANCE</small><h2 style="margin:4px 0">${tr('Official Receipt','అధికారిక రసీదు')}</h2><b class="amt" style="font-size:32px">${inr(r.amt)}</b><div class="mute">${r.d} · ${r.mode==='upi'?'UPI':'Cash'} ${r.utr?'· '+esc(r.utr):''}</div></div>
<div class="item"><span class="mute">${tr('Borrower','రుణగ్రహీత')}</span><b>${esc(nm(m))}</b></div><div class="item"><span class="mute">${tr('Village','గ్రామం')}</span><b>${esc(vl(vil(m.vid)))}</b></div><div class="item"><span class="mute">${tr('Collector','వసూలు చేసినవారు')}</span><b>${esc(r.by)}</b></div><div class="item"><span class="mute">${tr('Remaining due','మిగిలిన బకాయి')}</span><b>${inr(r.bal)}</b></div><div class="item"><span class="mute">${tr('Receipt #','రసీదు #')}</span><code>${r.id}</code></div>
<div id="rqr" class="nf-qr-wrap">${svg}</div><p class="mute" style="text-align:center;font-size:11px">${tr('Scan to verify authenticity · Gangaya Finance Ledger','నిజమైన రసీదుని సరిచూసేందుకు స్కాన్ చేయండి')}</p>`}

/* ---------- Isolated Document Printing Engine (Never prints the host web page) ---------- */
function buildPerPageSignHtml(sp) {
  if (!sp) return '';
  const dl = sp.lang === 'en' ? 'en' : sp.lang === 'te' ? 'te' : 'bi';
  const showEn = dl !== 'te';
  const showTe = dl !== 'en';
  const lbl = (en, te) => dl === 'te' ? te : dl === 'en' ? en : `${en} / ${te}`;
  const refStr = sp.refText ? `${esc(sp.refText)} · ` : '';
  return `<div class="nf-page-sign-bar">
    <div style="flex:1;min-width:180px">
      <div style="font-weight:800;font-size:10px;text-transform:uppercase;letter-spacing:.4px;color:#141414">
        ${lbl('Signed & Accepted From Page 1 Onwards', 'మొదటి పేజీ నుండి ప్రతి పేజీకి సమ్మతి సంతకం')}
      </div>
      <div style="font-size:9.5px;color:#404040;margin-top:2px">
        ${refStr}<b>${lbl('Executant / Borrower','సంతకందారు')}:</b> ${esc(sp.signerName || '________________')}${sp.dateStr ? ' · ' + esc(sp.dateStr) : ''}
      </div>
    </div>
    <div style="display:flex;align-items:flex-end;gap:10px;flex-shrink:0">
      ${sp.includeLti !== false ? `
        <div style="width:54px;height:34px;border:1px solid #404040;display:flex;align-items:center;justify-content:center;font-size:8px;color:#333333;text-align:center;line-height:1.1">
          ${showEn ? 'LTI' : 'వేలిముద్ర'}
        </div>` : ''}
      <div style="text-align:center;min-width:168px">
        <div style="height:24px;border-bottom:1.5px solid #141414;margin-bottom:2px"></div>
        <div style="font-size:9.5px;font-weight:800;color:#141414">${lbl('Borrower / Page Sign', 'పేజీ సంతకం')}</div>
      </div>
    </div>
  </div>`;
}

function printIsolatedDoc(title, bodyHtml, opts) {
  const neutral = Boolean(opts && opts.neutral);
  const singlePage = Boolean(opts && opts.singlePage);
  const paperColor = (opts && opts.paperColor === 'green') ? 'green' : 'white';
  const isGreenPaper = paperColor === 'green';
  const pageBg = isGreenPaper ? '#d7eedb' : '#ffffff';
  const inkColor = isGreenPaper ? '#0f2b14' : '#141414';
  const borderCol = isGreenPaper ? '#1b5e20' : '#141414';
  const signPerPage = (!singlePage && opts && opts.signPerPage) ? opts.signPerPage : null;
  const pageSignHtml = signPerPage ? buildPerPageSignHtml(signPerPage) : '';
  const w = window.open('', '_blank', 'width=860,height=920,menubar=no,toolbar=no,location=no,status=no');
  if (!w) {
    alert(tr('Please allow popups to download or print documents as PDF.', 'దయచేసి PDF ప్రింట్ చేయడానికి పాప్-అప్‌లను అనుమతించండి.'));
    return;
  }
  const wrappedBody = pageSignHtml
    ? `<table class="nf-print-shell"><tbody class="nf-print-shell-body"><tr><td class="nf-print-shell-td">${bodyHtml}</td></tr></tbody><tfoot class="nf-print-shell-foot"><tr><td class="nf-print-shell-td">${pageSignHtml}</td></tr></tfoot></table>`
    : bodyHtml;
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>${esc(title)}</title>
  <style>
    @font-face { font-family: 'Bebas Neue'; font-style: normal; font-weight: 400; font-display: swap; src: url('${(typeof location!=='undefined'&&location.origin&&location.origin!=='null')?location.origin:''}/assets/fonts/bebas-neue-400.woff2') format('woff2'); unicode-range: U+0020-007E; }
    @font-face { font-family: 'Plus Jakarta Sans'; font-style: normal; font-weight: 400 800; font-display: swap; src: url('${(typeof location!=='undefined'&&location.origin&&location.origin!=='null')?location.origin:''}/assets/fonts/plus-jakarta-sans.woff2') format('woff2'); unicode-range: U+0020-007E; }
    @font-face { font-family: 'Noto Sans Telugu'; font-style: normal; font-weight: 400; font-display: swap; src: url('${(typeof location!=='undefined'&&location.origin&&location.origin!=='null')?location.origin:''}/assets/fonts/noto-sans-telugu-400.woff2') format('woff2'); unicode-range: U+0951-0952, U+0964-0965, U+0B83, U+0C00-0C7F, U+1CD5-1CD6, U+1CD8, U+1CDA, U+1CF2, U+200C-200D, U+25CC; }
    :root { --line: #E2E8F0; --ok: #15803D; --warn: #B45309; --mute: #525252; }
    .chip { display: inline-block; padding: 2px 8px; border-radius: 3px; font-size: 11px; font-weight: 700; text-transform: uppercase; }
    .chip.ok { background: #DCFCE7; color: #15803D; border: 1px solid #86EFAC; }
    .chip.warn { background: #FEF3C7; color: #B45309; border: 1px solid #FCD34D; }
    @page {
      size: A4 portrait;
      margin: ${singlePage ? '8mm 10mm 8mm 10mm' : '12mm 14mm 15mm 14mm'};
      ${isGreenPaper ? 'background: #d7eedb;' : ''}
      ${singlePage ? '' : `@bottom-center {
        content: "Page " counter(page) " of " counter(pages);
        font-family: "Plus Jakarta Sans", system-ui, sans-serif;
        font-size: 9px;
        color: ${isGreenPaper ? '#1b5e20' : '#555555'};
      }`}
    }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    html {
      ${isGreenPaper ? 'background: #d7eedb !important;' : ''}
    }
    body {
      margin: 0;
      padding: 24px;
      background: ${isGreenPaper ? '#b8d9be' : (neutral ? '#ECECEC' : '#141414')};
      color: ${inkColor};
      font-family: "Plus Jakarta Sans", "Noto Sans Telugu", system-ui, -apple-system, sans-serif;
      font-size: 13px;
      line-height: 1.5;
    }
    .print-doc-container {
      max-width: 780px;
      margin: 0 auto;
      background: ${pageBg} !important;
      border: ${neutral ? `2px solid ${borderCol}` : '1px solid #2b2b2b'};
      border-top: ${neutral ? `4px solid ${borderCol}` : '5px solid #E50914'};
      border-radius: ${neutral ? '2px' : '6px'};
      padding: 32px;
      box-shadow: ${neutral ? '0 8px 28px rgba(0,0,0,0.12)' : '0 18px 48px rgba(0,0,0,0.55)'};
      position: relative;
    }
    .nf-pn-sheet-break {
      page-break-before: always;
      break-before: page;
      margin-top: 24px;
      padding-top: 20px;
      border-top: 2px dashed ${isGreenPaper ? '#2e7d32' : '#999999'};
    }
    .print-toolbar {
      max-width: 780px;
      margin: 0 auto 16px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 10px;
      background: ${neutral ? '#1C1C1C' : '#0A0A0A'};
      color: #ffffff;
      padding: 12px 20px;
      border: 1px solid #2B2B2B;
      border-left: 4px solid ${neutral ? '#FFFFFF' : '#E50914'};
      border-radius: 6px;
    }
    .print-toolbar button {
      background: ${neutral ? '#FFFFFF' : '#E50914'};
      color: ${neutral ? '#141414' : '#ffffff'};
      border: none;
      padding: 8px 18px;
      border-radius: 4px;
      font-weight: 700;
      cursor: pointer;
      font-size: 13px;
    }
    .print-toolbar button.close {
      background: #242424;
      color: #ffffff;
      border: 1px solid #404040;
      margin-left: 10px;
    }
    .watermark {
      position: absolute;
      top: 52%;
      left: 50%;
      transform: translate(-50%, -50%) rotate(-30deg);
      font-size: 62px;
      font-family: "Bebas Neue", sans-serif;
      letter-spacing: 6px;
      color: rgba(229, 9, 20, 0.045);
      white-space: nowrap;
      pointer-events: none;
      z-index: 0;
    }
    .doc-content {
      position: relative;
      z-index: 1;
    }
    .doc-content table:not(.nf-print-shell) { width: 100%; border-collapse: collapse; margin: 16px 0; }
    .doc-content table:not(.nf-print-shell) th { background: #141414; color: #ffffff; font-weight: 700; text-align: left; padding: 9px 10px; font-size: 11.5px; text-transform: uppercase; letter-spacing: 0.6px; }
    .doc-content table:not(.nf-print-shell) td { border-bottom: 1px solid #e5e5e5; padding: 8px 10px; font-size: 12px; color: #141414; }
    table.nf-print-shell { width: 100%; border-collapse: collapse; margin: 0; border: none; }
    td.nf-print-shell-td { border: none !important; padding: 0 !important; background: transparent !important; vertical-align: top; }
    tfoot.nf-print-shell-foot { display: table-footer-group; }
    .nf-page-sign-bar {
      margin-top: 14px;
      padding: 8px 10px 4px;
      border-top: 1.5px solid ${isGreenPaper ? '#1b5e20' : '#222222'};
      background: ${pageBg};
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      gap: 12px;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .amt { font-weight: 800; font-variant-numeric: tabular-nums; }
    .seal-box {
      border: 2px dashed #E50914;
      background: #FFF8F8;
      border-radius: 6px;
      padding: 10px 14px;
      text-align: center;
      display: inline-block;
      min-width: 148px;
    }
    @media print {
      ${singlePage ? `html, body { height: 281mm !important; max-height: 281mm !important; overflow: hidden !important; background: ${pageBg} !important; padding: 0; }` : `html, body { background: ${pageBg} !important; padding: 0; }`}
      .print-toolbar { display: none !important; }
      .print-doc-container { background: ${pageBg} !important; border: ${neutral ? `1.5px solid ${borderCol}` : 'none'}; border-top: ${neutral ? `3px solid ${borderCol}` : '4px solid #E50914'}; box-shadow: none; padding: ${singlePage ? '10px 14px' : (neutral ? '16px 20px' : '0')}; max-width: 100%; ${singlePage ? 'max-height: 278mm !important; overflow: hidden !important; break-inside: avoid !important; page-break-inside: avoid !important; page-break-after: avoid !important;' : ''} }
      .nf-pn-sheet-break { margin-top: 0 !important; padding-top: 0 !important; border-top: none !important; page-break-before: always !important; break-before: page !important; }
    }
  </style>
</head>
<body${isGreenPaper ? ' data-paper-color="green"' : ' data-paper-color="white"'}>
  <div class="print-toolbar">
    ${neutral
      ? `<div style="font-weight:700;display:flex;align-items:center;gap:10px"><span style="font-size:15px;letter-spacing:0.6px;text-transform:uppercase">${singlePage ? 'Manual Noticery Note · 1 Page' : signPerPage ? 'Legal Document · Sign Per Page' : 'Promissory Note'}</span><span style="color:${isGreenPaper ? '#86EFAC' : '#B3B3B3'};font-size:12px">${isGreenPaper ? 'Green Bond Paper (Both Sides Green)' : 'White Paper'}${singlePage ? ' · Single A4 Page' : ''}</span></div>`
      : `<div style="font-weight:700;display:flex;align-items:center;gap:10px"><span style="font-family:'Bebas Neue',sans-serif;font-size:20px;color:#E50914;letter-spacing:1.5px">GANGAYA</span><span style="color:#B3B3B3;font-size:12.5px">${signPerPage ? 'Official PDF · Sign Per Page Active' : 'Official PDF Statement'}</span></div>`}
    <div>
      <button onclick="window.print()">Print / Save PDF</button>
      <button class="close" onclick="window.close()">Close</button>
    </div>
  </div>
  <div class="print-doc-container"${singlePage ? ' data-single-page="1"' : ''}>
    ${neutral ? '' : '<div class="watermark">GANGAYA FINANCE</div>'}
    <div class="doc-content">
      ${wrappedBody}
    </div>
  </div>
  <script>
    window.addEventListener('load', () => {
      if (${singlePage ? 'true' : 'false'}) {
        try {
          var c = document.querySelector('.print-doc-container');
          if (c && c.scrollHeight > 1015) {
            var s = Math.max(0.60, Math.min(1, 1005 / c.scrollHeight));
            c.style.zoom = String(s);
          }
        } catch (e) {}
      }
      setTimeout(() => {
        window.focus();
        window.print();
      }, 400);
    });
  <\/script>
</body>
</html>`;
  w.document.open();
  w.document.write(html);
  w.document.close();
}
const printDocument = (bodyHtml, title, opts) => printIsolatedDoc(title, bodyHtml, opts);

function buildDocVerifyUrl(hashFrag) {
  const cleanHash = String(hashFrag || '').replace(/^#/, '');
  const origin = (typeof location !== 'undefined' && /^https?:$/i.test(String(location.protocol || '')) && location.origin)
    ? (location.origin + '/')
    : 'https://gangaya-money-lending.vercel.app/';
  return origin + '#' + cleanHash;
}

function buildDocQrFooterHtml(hashFrag, labelEn, labelTe, refText, opts) {
  const cleanHash = String(hashFrag || '').replace(/^#/, '');
  const vUrl = buildDocVerifyUrl(cleanHash);
  const sz = (opts && opts.size) ? Number(opts.size) : 82;
  const qrHtml = buildQrSvg(vUrl, sz) || `<img src="https://api.qrserver.com/v1/create-qr-code/?size=${sz}x${sz}&data=${encodeURIComponent(vUrl)}" alt="Verification QR" style="width:${sz}px;height:${sz}px;display:block">`;
  const borderCol = (opts && opts.borderCol) || '#cccccc';
  const inkCol = (opts && opts.inkCol) || '#141414';
  const muteCol = (opts && opts.muteCol) || '#525252';
  return `<div style="display:flex;align-items:center;gap:12px">
    <div style="border:1.5px solid ${borderCol};padding:4px;border-radius:5px;background:#ffffff;flex-shrink:0">${qrHtml}</div>
    <div style="font-size:10.5px;line-height:1.45;color:${muteCol};max-width:265px">
      <div style="font-weight:800;color:#E50914;text-transform:uppercase;letter-spacing:0.5px;font-size:9.5px">LIVE VERIFICATION SCANNER ✓</div>
      <b style="color:${inkCol}">${esc(labelEn || 'Scan QR to Verify Latest Live Data')}</b>
      ${labelTe ? `<div style="font-size:10px;color:${muteCol}">${esc(labelTe)}</div>` : ''}
      <div style="margin-top:2px;font-size:9.5px">${refText ? `<code>${esc(refText)}</code> · ` : ''}<code>#${esc(cleanHash)}</code></div>
    </div>
  </div>`;
}

function renderAgreementKycSectionHtml(m, opts) {
  if (!m) return '';
  const v = vil(m.vid);
  const k = (S.kyc && S.kyc[m.id]) || {};
  const kHist = (S.kycHistory && Array.isArray(S.kycHistory[m.id])) ? S.kycHistory[m.id] : [];
  const aadLast4 = String(k.aadhaar || k.aadhar || '').replace(/\D+/g, '').slice(-4);
  const kycVer = Number(k.version || kHist.length || (k.status ? 1 : 0));
  const isKycOk = Boolean(k.status === 'verified');
  const statusLabel = isKycOk ? 'VERIFIED & LOCKED ✓' : (k.status === 'submitted' ? 'SUBMITTED · UNDER REVIEW' : 'PENDING KYC');
  const statusCol = isKycOk ? '#15803d' : (k.status === 'submitted' ? '#b45309' : '#b91c1c');
  const statusBg = isKycOk ? '#dcfce7' : (k.status === 'submitted' ? '#fef3c7' : '#fee2e2');
  const kDate = k.verifiedAt ? new Date(k.verifiedAt).toLocaleDateString('en-IN') : (k.submittedAt ? new Date(k.submittedAt).toLocaleDateString('en-IN') : '');
  const hasPhoto = Boolean(k.photo || k.hasPhoto);
  const hasAadhar = Boolean(k.aadharPhoto || k.hasAadhar);
  const hasXerox = Boolean(k.xeroxPhoto || k.hasXerox);
  const hasSign = Boolean(k.digSign || k.hasSign);
  const guar = (m.guarantor && typeof m.guarantor === 'object' && m.guarantor.name) ? m.guarantor : null;
  const photoSafe = safeMediaUrl(k.photo);
  const sigSafe = safeMediaUrl(k.digSign);
  const borderCol = (opts && opts.borderCol) || '#dddddd';
  const cardBg = (opts && opts.cardBg) || '#ffffff';
  const inkCol = (opts && opts.inkCol) || '#141414';
  const muteCol = (opts && opts.muteCol) || '#404040';
  return `<div style="background:${cardBg};border:1px solid ${borderCol};border-left:4px solid ${isKycOk ? '#15803d' : '#E50914'};border-radius:6px;padding:12px 15px;margin-bottom:16px;font-size:12px;line-height:1.55;color:${inkCol};break-inside:avoid;page-break-inside:avoid">
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;border-bottom:1px dashed ${borderCol};padding-bottom:7px;margin-bottom:9px">
      <div style="font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:0.6px;color:${inkCol}">BORROWER KYC &amp; IDENTITY VERIFICATION DETAILS / రుణగ్రహీత KYC వివరాలు</div>
      <span style="background:${statusBg};color:${statusCol};border:1px solid ${statusCol};font-size:10px;font-weight:800;padding:2px 8px;border-radius:4px">${esc(statusLabel)}${kycVer ? ' · v' + kycVer : ''}</span>
    </div>
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:14px;flex-wrap:wrap">
      <div style="flex:1;min-width:240px;display:grid;grid-template-columns:1fr 1fr;gap:6px 12px">
        <div><b>Full Legal Name:</b> ${esc(nm(m))}</div>
        <div><b>Aadhaar No (Masked):</b> <code>${aadLast4 ? 'XXXX-XXXX-' + esc(aadLast4) : 'Pending'}</code></div>
        <div><b>Registered Mobile:</b> ${esc(m.phone || '-')}</div>
        <div><b>Village / Center:</b> ${esc(vl(v))}</div>
        <div style="grid-column:1/-1"><b>Verified Residential Address:</b> ${esc(k.addr || v.name || 'On file with Field Officer')}</div>
        <div><b>KYC Proofs Submitted:</b> Photo: <b>${hasPhoto ? 'Yes ✓' : 'No'}</b> · Aadhaar: <b>${hasAadhar ? 'Yes ✓' : 'No'}</b></div>
        <div><b>Signed Docs &amp; Sign:</b> Xerox: <b>${hasXerox ? 'Yes ✓' : 'No'}</b> · Sign: <b>${hasSign ? 'Yes ✓' : 'No'}</b></div>
        ${kDate ? `<div><b>KYC Record Date:</b> ${esc(kDate)}</div>` : ''}
        ${m.email ? `<div><b>Registered Email:</b> ${esc(m.email)}</div>` : ''}
        ${guar ? `<div style="grid-column:1/-1;margin-top:4px;padding-top:6px;border-top:1px dashed ${borderCol}"><b>Co-Borrower / Guarantor:</b> ${esc(guar.name)}${guar.relation ? ' (' + esc(guar.relation) + ')' : ''}${guar.phone ? ' · Mob: ' + esc(guar.phone) : ''}${guar.address ? ' · ' + esc(guar.address) : ''}</div>` : ''}
      </div>
      ${(photoSafe || sigSafe) ? `<div style="display:flex;flex-direction:column;align-items:center;gap:6px;flex-shrink:0">
        ${photoSafe ? `<img src="${photoSafe}" alt="KYC Photo" style="width:74px;height:86px;object-fit:cover;border:1.5px solid #404040;border-radius:4px">` : ''}
        ${sigSafe ? `<img src="${sigSafe}" alt="Digital Sign" style="max-width:96px;max-height:36px;border:1px solid #dddddd;border-radius:3px;padding:2px;background:#ffffff">` : ''}
      </div>` : ''}
    </div>
    <div style="font-size:10px;color:${muteCol};margin-top:7px">Identity proofs and KYC audit trail v${kycVer || 1} verified against Gangaya Finance registry prior to loan disbursement.</div>
  </div>`;
}

function printReceiptDoc(r) {
  if (!r) return;
  const m = mem(r.mid) || { name: 'Member', te: '', phone: '', vid: '' };
  const v = vil(m.vid);
  const verifyUrl = location.origin + location.pathname + '#vr-' + r.id;
  const qrHtml = buildQrSvg(verifyUrl, 86) || `<img src="https://api.qrserver.com/v1/create-qr-code/?size=96x96&data=${encodeURIComponent(verifyUrl)}" alt="Verification QR" style="width:84px;height:84px">`;
  const html = `
    <div style="display:flex;justify-content:space-between;align-items:center;background:#141414;color:#ffffff;padding:16px 20px;border-radius:6px;border-bottom:3px solid #E50914;margin-bottom:18px">
      <div>
        <div style="font-family:'Bebas Neue',sans-serif;font-size:28px;letter-spacing:2px;color:#E50914;line-height:1">GANGAYA FINANCE</div>
        <div style="font-size:11px;color:#B3B3B3;letter-spacing:0.8px;text-transform:uppercase;margin-top:2px">Private Community Credit · Est. 1992 · Andhra Pradesh</div>
      </div>
      <div style="text-align:right">
        <div style="font-size:12px;font-weight:800;color:#ffffff;text-transform:uppercase">${tr('OFFICIAL PAYMENT RECEIPT','అధికారిక చెల్లింపు రసీదు')}</div>
        <div style="font-size:11px;color:#B3B3B3;margin-top:2px">Ref #${esc(r.id)} · ${r.d}</div>
      </div>
    </div>

    <div style="display:flex;justify-content:space-between;align-items:flex-start;background:#f7f7f7;border:1px solid #dddddd;border-left:4px solid #E50914;border-radius:6px;padding:14px 18px;margin-bottom:18px">
      <div>
        <div style="font-size:10.5px;color:#525252;font-weight:700;text-transform:uppercase;letter-spacing:0.6px">${tr('Borrower Details','రుణగ్రహీత వివరాలు')}</div>
        <div style="font-size:17px;font-weight:800;color:#141414;margin-top:2px">${esc(nm(m))}</div>
        <div style="font-size:12px;color:#404040">Khata #${esc(m.id.toUpperCase())} · Ph: ${esc(m.phone)}</div>
        <div style="font-size:12px;color:#404040">Village: ${esc(vl(v))} (${day(v.day)})</div>
      </div>
      <div style="text-align:right">
        <div style="font-size:10.5px;color:#525252;font-weight:700;text-transform:uppercase;letter-spacing:0.6px">${tr('Amount Received','స్వీకరించిన మొత్తం')}</div>
        <div class="amt" style="font-size:32px;color:#141414;margin-top:2px">${inr(r.amt)}</div>
        <div style="font-size:12px;font-weight:700;color:#15803d">PAID · ${r.mode === 'upi' ? 'UPI / Digital' : 'Cash Payment'}</div>
      </div>
    </div>

    <table style="width:100%;border-collapse:collapse;margin-bottom:18px">
      <thead>
        <tr>
          <th>Particulars</th>
          <th>Details</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td><b>Payment Mode</b></td>
          <td>${r.mode === 'upi' ? 'Digital UPI' : 'Direct Cash'}</td>
        </tr>
        ${r.utr ? `<tr><td><b>UPI Ref / UTR Number</b></td><td><code>${esc(r.utr)}</code></td></tr>` : ''}
        <tr>
          <td><b>Collected & Acknowledged By</b></td>
          <td>${esc(r.by || 'Field Collector')}</td>
        </tr>
        <tr>
          <td><b>Remaining Loan Balance</b></td>
          <td><b class="amt" style="font-size:15px;color:${r.bal>0?'#E50914':'#15803d'}">${inr(r.bal)}</b></td>
        </tr>
        <tr>
          <td><b>Transaction Timestamp</b></td>
          <td>${new Date(r.ts).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST</td>
        </tr>
      </tbody>
    </table>

    <div style="display:flex;justify-content:space-between;align-items:flex-end;margin-top:24px;padding-top:16px;border-top:1px dashed #cccccc">
      <div style="display:flex;align-items:center;gap:14px">
        <div style="border:1px solid #cccccc;padding:4px;border-radius:4px;background:#ffffff">${qrHtml}</div>
        <div style="font-size:11px;color:#525252;max-width:260px">
          <b style="color:#141414">Scan to Verify Authenticity</b><br>
          This official receipt is recorded in the Gangaya Finance registry.
        </div>
      </div>
      <div class="seal-box">
        <div style="font-size:10px;font-weight:800;letter-spacing:1px;color:#E50914">GANGAYA FINANCE</div>
        <div style="font-size:12px;font-weight:800;color:#141414;margin:4px 0">VERIFIED RECEIPT</div>
        <div style="font-size:9px;color:#525252">Authorized Signatory</div>
      </div>
    </div>
  `;
  printIsolatedDoc(`Receipt #${r.id} - Gangaya Finance`, html);
}

function printPassbookDoc(m) {
  if (!m) return;
  const l = loanOf(m), d = due(m), p = paidOf(m), v = vil(m.vid);
  const k = S.kyc[m.id] || {};
  const ts = borrowerTrustScore(m);
  const txns = S.txns.filter(t => t.mid === m.id).sort((a,b) => (a.ts||0)-(b.ts||0));
  let runBal = 0;
  const rows = txns.map(t => {
    const isLoan = t.type === 'loan';
    if (isLoan) runBal += (t.repay || t.amt);
    else runBal = Math.max(0, runBal - t.amt);
    const modeLabel = isLoan ? (t.by || 'Disbursement') : (t.mode === 'upi' ? ('UPI' + (t.utr ? ' (' + esc(t.utr) + ')' : '')) : tr('Cash','నగదు'));
    return `
      <tr>
        <td style="white-space:nowrap">${t.d}</td>
        <td><b>${isLoan ? tr('Loan Disbursed','రుణం మంజూరు') : tr('Repayment','వాయిదా చెల్లింపు')}</b></td>
        <td>${modeLabel}</td>
        <td style="text-align:right;font-weight:700;color:${isLoan ? '#141414' : '#15803d'}">${isLoan ? '+' : '-'}${inr(t.amt)}</td>
        <td style="text-align:right;font-weight:700">${inr(runBal)}</td>
      </tr>
    `;
  }).join('');

  const html = `
    <div style="display:flex;justify-content:space-between;align-items:center;background:#141414;color:#ffffff;padding:16px 20px;border-radius:6px;border-bottom:3px solid #E50914;margin-bottom:18px">
      <div>
        <div style="font-family:'Bebas Neue',sans-serif;font-size:28px;letter-spacing:2px;color:#E50914;line-height:1">GANGAYA FINANCE</div>
        <div style="font-size:11px;color:#B3B3B3;letter-spacing:0.8px;text-transform:uppercase;margin-top:2px">Private Community Credit · Est. 1992 · Andhra Pradesh</div>
      </div>
      <div style="text-align:right">
        <div style="font-size:12px;font-weight:800;color:#ffffff;text-transform:uppercase">${tr('OFFICIAL KHATA PASSBOOK','రుణగ్రహీత ఖాతా పాస్‌బుక్')}</div>
        <div style="font-size:11px;color:#B3B3B3;margin-top:2px">Ref #KHATA-${esc(m.id.toUpperCase())} · ${ist()}</div>
      </div>
    </div>

    <div style="background:#f7f7f7;border:1px solid #dddddd;border-left:4px solid #E50914;border-radius:6px;padding:14px 18px;margin-bottom:18px">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;border-bottom:1px dashed #cccccc;padding-bottom:10px;margin-bottom:10px">
        <div>
          <div style="font-size:10.5px;color:#525252;font-weight:700;text-transform:uppercase">BORROWER ACCOUNT & PROFILE</div>
          <div style="font-size:18px;font-weight:800;color:#141414;margin-top:2px">${esc(nm(m))} ${m.name !== m.te ? ' / ' + esc(m.name) : ''}</div>
          <div style="font-size:12.5px;color:#404040"><b>Phone:</b> ${esc(m.phone)} · <b>Village:</b> ${esc(vl(v))} (${day(v.day)})</div>
        </div>
        <div style="text-align:right">
          <div style="background:#141414;color:#ffffff;font-size:11.5px;font-weight:700;padding:4px 10px;border-radius:4px;display:inline-block;border:1px solid #E50914">
            TRUST ${ts.score} · ${esc(ts.tier)}
          </div>
          <div style="font-size:11px;color:#15803d;font-weight:700;margin-top:4px">${k.status === 'verified' ? '✓ KYC VERIFIED' : 'KHATA REGISTERED'}</div>
        </div>
      </div>

      <div style="display:grid;grid-template-columns:1.2fr 0.8fr;gap:12px;font-size:12px;line-height:1.6">
        <div>
          <div><b>Residential Address:</b> ${esc(k.addr || 'On File with Field Officer')}</div>
          <div><b>Aadhaar ID (Masked):</b> XXXX-XXXX-${esc(k.aadhaar || 'XXXX')}</div>
        </div>
        <div>
          <div><b>Weekly Installment:</b> ${inr(l.inst)} (Every ${day(v.day)})</div>
          <div><b>Loan Status:</b> ${d <= 0 ? 'Fully Cleared ✓' : 'Active Account'}</div>
        </div>
      </div>

      <div style="border-top:1px dashed #cccccc;margin-top:10px;padding-top:10px;display:flex;justify-content:space-between;flex-wrap:wrap;font-size:12.5px">
        <span><b>Principal Disbursed:</b> ${inr(l.amt)}</span>
        <span><b>Total Repayable:</b> ${inr(l.repay)}</span>
        <span><b>Total Paid:</b> <span style="color:#15803d;font-weight:800">${inr(p)}</span></span>
        <span><b>Current Net Due:</b> <span style="color:${d>0?'#E50914':'#15803d'};font-weight:800">${inr(d)}</span></span>
      </div>
    </div>

    <table style="width:100%;border-collapse:collapse">
      <thead>
        <tr>
          <th>Date</th>
          <th>Particulars</th>
          <th>Mode / Ref</th>
          <th style="text-align:right">Amount (INR)</th>
          <th style="text-align:right">Running Due</th>
        </tr>
      </thead>
      <tbody>
        ${rows || `<tr><td colspan="5" style="text-align:center;padding:24px;color:#525252">No transactions recorded in this khata yet.</td></tr>`}
      </tbody>
    </table>

    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:28px;padding-top:16px;border-top:1px dashed #cccccc;align-items:flex-end">
      ${buildDocQrFooterHtml('vd-passbook-' + m.id, 'Scan QR to Get Live Latest Statement', 'తాజా పాస్‌బుక్ & నిల్వ వివరాలకు స్కాన్ చేయండి', 'KHATA-' + m.id.toUpperCase())}
      <div style="display:flex;justify-content:flex-end;align-items:flex-end;gap:12px">
        <div style="font-size:10.5px;color:#525252;text-align:right">
          Generated on ${ist()} IST.<br>Live balance via QR scanner.
        </div>
        <div class="seal-box">
          <div style="font-size:10px;font-weight:800;letter-spacing:1px;color:#E50914">GANGAYA FINANCE</div>
          <div style="font-size:12px;font-weight:800;color:#141414;margin:4px 0">OFFICIAL LEDGER</div>
          <div style="font-size:9px;color:#525252">Certified True Copy</div>
        </div>
      </div>
    </div>
  `;
  printIsolatedDoc(`Passbook_${m.id.toUpperCase()}_Gangaya_Finance`, html);
}
function printAgreementDoc(m) {
  if (!m) return;
  const l = loanOf(m), v = vil(m.vid), d = due(m);
  const sigDate = m.consent ? new Date(m.consent.ts).toLocaleDateString('en-IN') : ist();
  const k = (S.kyc && S.kyc[m.id]) || {};
  const sigImgSafe = safeMediaUrl(k.digSign);
  const html = `
    <div style="display:flex;justify-content:space-between;align-items:center;background:#141414;color:#ffffff;padding:16px 20px;border-radius:6px;border-bottom:3px solid #E50914;margin-bottom:18px">
      <div>
        <div style="font-family:'Bebas Neue',sans-serif;font-size:28px;letter-spacing:2px;color:#E50914;line-height:1">GANGAYA FINANCE</div>
        <div style="font-size:11px;color:#B3B3B3;letter-spacing:0.8px;text-transform:uppercase;margin-top:2px">Private Community Credit · Est. 1992 · Andhra Pradesh</div>
      </div>
      <div style="text-align:right">
        <div style="font-size:12px;font-weight:800;color:#ffffff;text-transform:uppercase">${tr('LOAN FACILITY AGREEMENT','రుణ సదుపాయ ఒప్పందం')}</div>
        <div style="font-size:11px;color:#B3B3B3;margin-top:2px">Ref #AGR-${esc(m.id.toUpperCase())}</div>
      </div>
    </div>

    <div style="background:#f7f7f7;border:1px solid #dddddd;border-left:4px solid #E50914;border-radius:6px;padding:14px 18px;margin-bottom:16px;font-size:13px;line-height:1.7">
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
        <div><b>Borrower Name:</b> ${esc(nm(m))}</div>
        <div><b>Khata Number:</b> #${esc(m.id.toUpperCase())}</div>
        <div><b>Mobile Number:</b> ${esc(m.phone)}</div>
        <div><b>Village / Collection Center:</b> ${esc(vl(v))} (${day(v.day)})</div>
        <div><b>Principal Disbursed:</b> ${inr(l.amt)}</div>
        <div><b>Total Repayable:</b> ${inr(l.repay)}</div>
        <div><b>Weekly Installment:</b> ${inr(l.inst)}</div>
        <div><b>Tenure & Frequency:</b> Weekly on ${day(v.day)}</div>
      </div>
    </div>

    ${renderAgreementKycSectionHtml(m, { forPrint: true })}

    <div style="font-size:12px;line-height:1.6;margin-bottom:18px">
      <h3 style="font-size:14px;margin-bottom:8px;color:#141414">Terms and Conditions / నిబంధనలు మరియు షరతులు:</h3>
      <ol style="margin:0 0 0 18px;padding:0;color:#333333">
        <li style="margin-bottom:6px"><b>Weekly Repayment Commitment:</b> The borrower agrees to pay the agreed installment amount (${inr(l.inst)}) promptly every week on the scheduled collection day (${day(v.day)}) to the authorized field officer or via official UPI.</li>
        <li style="margin-bottom:6px"><b>Official Receipts:</b> Every repayment shall be acknowledged by Gangaya Finance through an instant official digital receipt containing a verification QR code.</li>
        <li style="margin-bottom:6px"><b>Pre-closure Without Penalty:</b> The borrower is entitled to repay the entire remaining balance (${inr(d)}) in advance without any penalty, foreclosure charges, or lock-in fee.</li>
        <li style="margin-bottom:6px"><b>Truthful Representation:</b> The borrower confirms that all provided personal information, address, and KYC details above are accurate and truthful.</li>
        <li style="margin-bottom:6px"><b>Dispute Resolution:</b> In case of any dispute or payment mismatch, the entries recorded in the official Gangaya Finance ledger and verified UPI UTR references shall serve as binding proof.</li>
      </ol>
    </div>

    <div style="display:flex;justify-content:space-between;align-items:flex-end;flex-wrap:wrap;gap:14px;margin-top:24px;padding-top:16px;border-top:1px dashed #cccccc">
      <div style="display:flex;align-items:flex-end;gap:16px;flex-wrap:wrap">
        <div>
          <div style="border-bottom:2px solid #141414;width:200px;margin-bottom:6px;padding-bottom:4px;font-weight:800">
            ${sigImgSafe ? `<img src="${sigImgSafe}" alt="Signature" style="max-height:42px;display:block;margin-bottom:2px">` : ''}${esc(nm(m))}
          </div>
          <div style="font-size:11px;color:#404040">
            <b>Borrower Signature / Digital Auth</b><br>
            Mobile: ${esc(m.phone)} · Date: ${sigDate}
          </div>
        </div>
        <div style="width:106px;height:78px;border:1.5px solid #404040;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;text-align:center;font-size:9.5px;color:#333333;padding:5px">
          <b>Left Thumb (LTI)</b>
          <span>ఎడమ బొటనవేలు</span>
        </div>
      </div>
      <div class="seal-box">
        <div style="font-size:10px;font-weight:800;letter-spacing:1px;color:#E50914">GANGAYA FINANCE</div>
        <div style="font-size:12px;font-weight:800;color:#141414;margin:4px 0">EXECUTED & SEALED</div>
        <div style="font-size:9px;color:#525252">Managing Proprietor</div>
      </div>
    </div>

    <div style="margin-top:16px;padding-top:14px;border-top:1px dashed #cccccc;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px">
      ${buildDocQrFooterHtml('vd-agr-' + m.id, 'Scan QR for Latest Live Agreement, KYC & Loan Balance', 'తాజా లోన్ & KYC వివరాలకు QR స్కాన్ చేయండి', 'AGR-' + m.id.toUpperCase())}
    </div>
  `;
  printIsolatedDoc(`Agreement_${m.id.toUpperCase()}_Gangaya_Finance`, html, {
    signPerPage: {
      signerName: nm(m),
      dateStr: sigDate,
      lang: 'bi',
      includeLti: true,
      refText: 'Ref #AGR-' + m.id.toUpperCase()
    }
  });
}

/* Official No Dues Certificate (NOC) & Closure Letter */
function printNocDoc(m) {
  if (!m) return;
  const c = loanCycle(m);
  const v = vil(m.vid);
  const nocRef = 'NOC-' + m.id.toUpperCase() + '-' + ist().replace(/-/g, '');
  const verifyText = buildDocVerifyUrl('noc-' + nocRef);
  const qrHtml = buildQrSvg(verifyText, 86);
  const html = `
    <div style="display:flex;justify-content:space-between;align-items:center;background:#141414;color:#ffffff;padding:16px 20px;border-radius:6px;border-bottom:3px solid #E50914;margin-bottom:18px">
      <div>
        <div style="font-family:'Bebas Neue',sans-serif;font-size:28px;letter-spacing:2px;color:#E50914;line-height:1">GANGAYA FINANCE</div>
        <div style="font-size:11px;color:#B3B3B3;letter-spacing:0.8px;text-transform:uppercase;margin-top:2px">Private Community Credit · Est. 1992 · Andhra Pradesh</div>
      </div>
      <div style="text-align:right">
        <div style="font-size:12px;font-weight:800;color:#46D369;text-transform:uppercase">${tr('NO DUES CERTIFICATE (NOC)','నిరభ్యంతర పత్రం (NOC)')}</div>
        <div style="font-size:11px;color:#B3B3B3;margin-top:2px">Ref #${esc(nocRef)} · ${ist()}</div>
      </div>
    </div>

    <div style="background:#DCFCE7;border:1px solid #86EFAC;border-left:5px solid #15803D;border-radius:6px;padding:14px 18px;margin-bottom:18px">
      <div style="font-size:14px;font-weight:800;color:#15803D">✓ TO WHOMSOEVER IT MAY CONCERN — ZERO PENDING DUES</div>
      <div style="font-size:12.5px;color:#141414;margin-top:4px">This is to certify that the borrower below has paid all agreed installments and closed their Gangaya Finance account cleanly with <b>₹0 outstanding dues</b>.</div>
    </div>

    <div style="background:#f7f7f7;border:1px solid #dddddd;border-left:4px solid #E50914;border-radius:6px;padding:14px 18px;margin-bottom:18px;font-size:13px;line-height:1.7">
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
        <div><b>Borrower Name:</b> ${esc(nm(m))}</div>
        <div><b>Khata Account:</b> #${esc(m.id.toUpperCase())}</div>
        <div><b>Registered Mobile:</b> ${esc(m.phone)}</div>
        <div><b>Village Center:</b> ${esc(vl(v))}</div>
        <div><b>Total Principal Disbursed:</b> ${inr(c.allAmt)}</div>
        <div><b>Total Repaid to Date:</b> ${inr(paidOf(m))}</div>
        <div><b>Current Outstanding Balance:</b> <b style="color:#15803D">${inr(Math.max(0, c.due))}</b></div>
        <div><b>Certificate Date:</b> ${ist()}</div>
      </div>
    </div>

    <div style="display:flex;justify-content:space-between;align-items:flex-end;margin-top:28px;padding-top:16px;border-top:1px dashed #cccccc">
      ${buildDocQrFooterHtml('noc-' + nocRef, 'Scan QR to Verify Live Zero-Due Status', 'తాజా బకాయి ₹0 స్థితిని స్కాన్ చేసి నిర్ధారించుకోండి', nocRef)}
      <div class="seal-box">
        <div style="font-size:10px;font-weight:800;letter-spacing:1px;color:#E50914">GANGAYA FINANCE</div>
        <div style="font-size:12px;font-weight:800;color:#15803D;margin:4px 0">LOAN CLOSED ✓</div>
        <div style="font-size:9px;color:#525252">Managing Proprietor</div>
      </div>
    </div>
  `;
  printIsolatedDoc(`NOC_${m.id.toUpperCase()}_Gangaya_Finance`, html);
}

/* Visual Principal-vs-Margin Amortization Split Calculator */
function buildAmortSchedule(amt, repay, inst, totalInst, paidCount) {
  const n = Math.max(1, Number(totalInst) || 1);
  const prinTotal = Math.max(0, Number(amt) || 0);
  const totRepay = Math.max(prinTotal, Number(repay) || prinTotal);
  const marginTotal = Math.max(0, totRepay - prinTotal);
  const prinPerWk = Math.round(prinTotal / n);
  const marginPerWk = Math.max(0, Math.round(marginTotal / n));
  const eachInst = Number(inst) || Math.round(totRepay / n);
  let bal = totRepay;
  const rows = [];
  for (let w = 1; w <= Math.min(52, n); w++) {
    const dueWk = w === n ? Math.max(0, bal) : Math.min(eachInst, bal);
    const pPart = w === n ? Math.max(0, prinTotal - prinPerWk * (n - 1)) : Math.min(prinPerWk, dueWk);
    const mPart = Math.max(0, dueWk - pPart);
    bal = Math.max(0, bal - dueWk);
    const status = w <= paidCount ? 'paid' : (w === paidCount + 1 ? 'due' : 'upcoming');
    rows.push({ week: w, installment: dueWk, principal: pPart, margin: mPart, balance: bal, status });
  }
  return { totalInst: n, principal: prinTotal, margin: marginTotal, totalRepay: totRepay, rows };
}

function openAmortModal(mid) {
  const m = mem(mid);
  if (!m) return;
  const c = loanCycle(m);
  if (!c.repay || c.totalInst <= 0) return toast(tr('No active loan schedule to amortize','రుణ షెడ్యూల్ లేదు'));
  const sch = buildAmortSchedule(c.amt, c.repay, c.inst, c.totalInst, c.paidCount);
  const pPct = sch.totalRepay > 0 ? Math.round((sch.principal / sch.totalRepay) * 100) : 100;
  openM(`
    <div style="border-bottom:2px solid var(--brass);padding-bottom:10px;margin-bottom:14px">
      <div style="font-size:11px;font-weight:800;letter-spacing:1px;color:var(--brass)">${tr('KEY FACT & AMORTIZATION SCHEDULE','అసలు & వడ్డీ పూర్తి వివరణ')}</div>
      <h3 style="margin:4px 0 0">${esc(nm(m))} · ${sch.totalInst} ${tr('Weeks','వారాలు')}</h3>
    </div>
    <div style="background:var(--well);border:1px solid var(--line);border-radius:6px;padding:12px 14px;margin-bottom:12px">
      <div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:6px">
        <span><b>${tr('Principal','అసలు')}:</b> ${inr(sch.principal)} (${pPct}%)</span>
        <span><b>${tr('Agreed Margin','వడ్డీ / ఫీజు')}:</b> ${inr(sch.margin)} (${100-pPct}%)</span>
      </div>
      <div class="bar" style="height:8px;background:var(--brass);margin:0"><i style="width:${pPct}%;background:var(--ok)"></i></div>
    </div>
    <div style="max-height:330px;overflow:auto;border:1px solid var(--line);border-radius:6px">
      <table style="width:100%;border-collapse:collapse;font-size:12px">
        <thead>
          <tr style="background:#141414;color:#ffffff">
            <th style="padding:8px;text-align:left">${tr('Wk','వా')}</th>
            <th style="padding:8px;text-align:right">${tr('EMI','వాయిదా')}</th>
            <th style="padding:8px;text-align:right">${tr('Principal','అసలు')}</th>
            <th style="padding:8px;text-align:right">${tr('Margin','వడ్డీ')}</th>
            <th style="padding:8px;text-align:right">${tr('Balance','నిల్వ')}</th>
            <th style="padding:8px;text-align:right">${tr('Status','స్థితి')}</th>
          </tr>
        </thead>
        <tbody>
          ${sch.rows.map(r => `
            <tr>
              <td style="padding:7px 8px;border-bottom:1px solid var(--line)"><b>W${r.week}</b></td>
              <td style="padding:7px 8px;border-bottom:1px solid var(--line);text-align:right">${inr(r.installment)}</td>
              <td style="padding:7px 8px;border-bottom:1px solid var(--line);text-align:right">${inr(r.principal)}</td>
              <td style="padding:7px 8px;border-bottom:1px solid var(--line);text-align:right">${inr(r.margin)}</td>
              <td style="padding:7px 8px;border-bottom:1px solid var(--line);text-align:right;font-weight:700">${inr(r.balance)}</td>
              <td style="padding:7px 8px;border-bottom:1px solid var(--line);text-align:right">
                <span class="chip ${r.status==='paid'?'ok':r.status==='due'?'warn':''}" style="font-size:10px">${r.status==='paid'?'✓ Paid':r.status==='due'?'Next':'Sched'}</span>
              </td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
    <div class="row" style="margin-top:14px">
      <button class="gold grow" onclick="closeM()">${tr('Close','మూసివేయి')}</button>
    </div>
  `);
}

/* Lazy-Loaded Promissory Note & Agreement Studio Bridge (Page Split Chunk: /assets/pn-studio.js) */
let _pnMod = null;
let _pnModLoading = false;
const _pnWaitQueue = [];
function _mountPnStudioIfReady() {
  if (_pnMod) return _pnMod;
  const g = typeof window !== 'undefined' ? window : globalThis;
  if (typeof g.__GF_CREATE_PN_STUDIO === 'function') {
    _pnMod = g.__GF_CREATE_PN_STUDIO({
      getS: () => S,
      getU: () => U,
      esc, tr, inr, nm, mem, vil, active, ist, save, draw, toast,
      openM, closeM, printIsolatedDoc, loanOf, due, syncAndNotifyAdmin,
      emptyStateHtml, go, uid, isStaff, day
    });
    if (!_isTestMode) { try { delete g.__GF_CREATE_PN_STUDIO; } catch (e) {} }
  }
  return _pnMod;
}
function loadPnStudioModule(cb) {
  if (typeof cb === 'function') _pnWaitQueue.push(cb);
  const m = _mountPnStudioIfReady();
  if (m) {
    while (_pnWaitQueue.length) { try { _pnWaitQueue.shift()(m); } catch (e) {} }
    return Promise.resolve(m);
  }
  if (_pnModLoading || typeof document === 'undefined' || !document.createElement) return Promise.resolve(null);
  _pnModLoading = true;
  return new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = '/assets/pn-studio.js?v=' + CLIENT_APP_VER;
    s.async = true;
    s.onload = () => {
      _pnModLoading = false;
      const mounted = _mountPnStudioIfReady();
      while (_pnWaitQueue.length) { try { _pnWaitQueue.shift()(mounted); } catch (e) {} }
      draw();
      resolve(mounted);
    };
    s.onerror = () => {
      _pnModLoading = false;
      _pnWaitQueue.length = 0;
      toast(tr('Failed to load Promissory Note module — check network and retry.', 'ప్రామిసరీ నోట్ మాడ్యూల్ లోడ్ కాలేదు — నెట్‌వర్క్ చూసి మళ్లీ ప్రయత్నించండి.'));
      resolve(null);
    };
    (document.head || document.documentElement).appendChild(s);
  });
}
const _pnCall = (fnName) => (...args) => {
  const m = _mountPnStudioIfReady();
  if (m && typeof m[fnName] === 'function') return m[fnName](...args);
  loadPnStudioModule((loaded) => { if (loaded && typeof loaded[fnName] === 'function') loaded[fnName](...args); });
};
const openPNoteForMember = _pnCall('openPNoteForMember');
const readPNoteFromDom = () => { const m = _mountPnStudioIfReady(); return (m && m.readPNoteFromDom) ? m.readPNoteFromDom() : {}; };
const updatePNoteLive = _pnCall('updatePNoteLive');
const autoCalcPNoteWeekly = _pnCall('autoCalcPNoteWeekly');
const duplicateSavedPNote = _pnCall('duplicateSavedPNote');
const switchPNoteTermMode = _pnCall('switchPNoteTermMode');
const togglePNoteSelectAndRedraw = _pnCall('togglePNoteSelectAndRedraw');
const setPNoteActionPreset = _pnCall('setPNoteActionPreset');
const approvePNote = _pnCall('approvePNote');
const rejectPNotePrompt = _pnCall('rejectPNotePrompt');
const rejectPNoteConfirm = _pnCall('rejectPNoteConfirm');
const printPromissoryNoteDoc = _pnCall('printPromissoryNoteDoc');
const savePNoteRecord = _pnCall('savePNoteRecord');
const loadSavedPNote = _pnCall('loadSavedPNote');
const deleteSavedPNote = _pnCall('deleteSavedPNote');
const resetPNoteForm = _pnCall('resetPNoteForm');
const openCustomNoticeryForm = _pnCall('openCustomNoticeryForm');
const fillNoticerySample = _pnCall('fillNoticerySample');
function vPn() {
  const m = _mountPnStudioIfReady();
  if (m && typeof m.vPn === 'function') return m.vPn();
  loadPnStudioModule();
  return renderSkeletonCards(3, tr('Loading Promissory Note & Agreement Studio...', 'ప్రామిసరీ నోట్ & ఒప్పంద స్టూడియో లోడ్ అవుతోంది...'));
}

function showR(id){const r=S.rcpts.find(x=>x.id===id);if(!r)return;openM(`${rcptBody(r)}<div class="row no-print" style="margin-top:10px"><button class="ghost" onclick="closeM()">${tr('Close','మూసివేయి')}</button><button class="ghost" onclick="shareR('${id}')">${tr('Share WhatsApp','వాట్సాప్ షేర్')}</button><button class="gold grow" onclick="printReceiptDoc(S.rcpts.find(x=>x.id==='${id}'))">${tr('Download / Print PDF','PDF డౌన్‌లోడ్ / ప్రింట్')}</button></div>`);
setTimeout(()=>renderQrBox('#rqr',location.origin+location.pathname+'#vr-'+id,116),0)}
function shareR(id){const r=S.rcpts.find(x=>x.id===id),m=mem(r.mid);const u=location.origin+location.pathname+'#vr-'+id;
const txt=`గంగయ్య ఫైనాన్స్ అధికారిక రసీదు: ${m.name} గారు చెల్లించిన మొత్తం ${inr(r.amt)}, తేదీ ${r.d}. రసీదు లింక్: ${u}`;
window.open(`https://wa.me/?text=${encodeURIComponent(txt)}`,'_blank')}
function renderAdminDepositDeskHtml(opts){
  const filter = (opts && opts.filter) || 'all';
  const sq = String((opts && opts.searchQ) || '').trim().toLowerCase();
  const depsAll = (S.deposits || []).filter(x => x && !isDemoLeakItem(x)).slice().reverse();
  const dProofsAll = (S.depositProofs || []).filter(x => x && !isDemoLeakItem(x)).slice().reverse();
  const matchSearch = (it) => {
    if (!sq) return true;
    const m = mem(it.mid);
    const hay = [it.certNo || '', it.depositId || '', it.utr || '', it.planCode || '', m ? nm(m) : '', m ? m.phone : ''].join(' ').toLowerCase();
    return hay.includes(sq);
  };
  const deps = depsAll.filter(matchSearch);
  const dProofs = dProofsAll.filter(dp => matchSearch(dp) && (filter === 'all' || dp.status === filter));
  const pendDepProofs = dProofs.filter(x => x.status === 'pending');
  const histDepProofs = dProofs.filter(x => x.status !== 'pending');
  const pendDepPayouts = depsAll.filter(d => ['closed_early', 'closed_matured', 'closed_premature', 'matured_closed'].includes(d.status) && d.payoutStatus !== 'settled').filter(matchSearch);
  return `<div class="card" style="margin-top:14px;border-top:3px solid var(--ok)">
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px">
      <div>
        <div style="font-size:11px;font-weight:800;letter-spacing:.8px;text-transform:uppercase;color:var(--ok)">${tr('FIXED DEPOSIT (FD) & RECURRING DEPOSIT (RD) DESK','ఫిక్స్‌డ్ (FD) & రికరింగ్ డిపాజిట్ (RD) డెస్క్')}</div>
        <h3 style="margin:2px 0 0">${tr('Submitted FD/RD Payment Receipts, Foreclosure Settlements & Certificates','సమర్పించిన FD/RD రసీదులు, క్లోజర్ చెల్లింపులు & సర్టిఫికెట్లు')}</h3>
      </div>
      <div class="row" style="gap:6px;flex-wrap:wrap">
        <span class="chip ${pendDepProofs.length ? 'warn' : 'ok'}">${pendDepProofs.length} ${tr('Pending Receipts','పెండింగ్ రసీదులు')}</span>
        <span class="chip ${pendDepPayouts.length ? 'bad-t' : 'ok'}">${pendDepPayouts.length} ${tr('Pending Closure Payouts','పెండింగ్ క్లోజర్ చెల్లింపులు')}</span>
        <span class="chip">${dProofsAll.length} ${tr('Total Submitted Receipts','మొత్తం రసీదులు')}</span>
        <span class="chip">${depsAll.length} ${tr('FD/RD Accounts','FD/RD ఖాతాలు')}</span>
      </div>
    </div>
    ${pendDepProofs.length ? `<div style="margin-bottom:14px">
      <b style="font-size:12.5px;color:var(--warn)">${tr('Pending FD / RD Payment Receipts Awaiting Verification','ధృవీకరణ కోసం వేచి ఉన్న FD / RD చెల్లింపు రసీదులు')}</b>
      ${pendDepProofs.map(dp => {
        const m = mem(dp.mid);
        const dep = depsAll.find(x => x.id === (dp.depositId || dp.depId));
        return `<div class="item" style="margin-top:6px;background:rgba(229,9,20,0.06);border:1px solid var(--brass);border-radius:6px;padding:10px 12px;flex-wrap:wrap;gap:8px">
          <div>
            <b>${esc(m ? nm(m) : dp.mid)}</b> ${m && m.phone ? `<span class="mute">· ${esc(m.phone)}</span>` : ''} · <b>${inr(dp.amt)}</b> · <code>${esc(dep ? dep.certNo : (dp.certNo || dp.depositId || dp.depId))}</code> (${esc(dep ? String(dep.type || dep.kind || '').toUpperCase() : String(dp.type || 'FD/RD').toUpperCase())})
            <div class="mute" style="font-size:12px">${esc(dp.d || '')} · UTR: <b>${esc(dp.utr || '-')}</b> · <span class="chip warn" style="font-size:10px">PENDING VERIFY</span></div>
          </div>
          <div class="row">
            ${(dp.img || dp.hasImg) ? `<button class="ghost" onclick="viewDepositProof('${esc(dp.id)}')">${tr('View Proof','రుజువు చూడు')}</button>` : ''}
            <button class="gold" onclick="verifyDepositProofAdmin('${esc(dp.depositId || dp.depId)}','${esc(dp.id)}','verified')">${tr('Verify & Credit Deposit ✓','ధృవీకరించి జమ చేయి ✓')}</button>
            <button class="bad" onclick="verifyDepositProofAdmin('${esc(dp.depositId || dp.depId)}','${esc(dp.id)}','rejected')">${tr('Reject','తిరస్కరించు')}</button>
          </div>
        </div>`;
      }).join('')}
    </div>` : emptyStateHtml({
      compact: true,
      tag: tr('ALL VERIFIED','పెండింగ్ లేవు'),
      title: tr('No Pending FD / RD Payment Receipts','పెండింగ్ FD / RD రసీదులు లేవు'),
      desc: tr('New deposit receipts submitted by customers appear here automatically for approval and Certificate issuance.','కస్టమర్లు పంపే కొత్త FD/RD రసీదులు ఇక్కడ కనిపిస్తాయి.')
    })}
    ${histDepProofs.length ? `<div style="margin-bottom:14px">
      <b style="font-size:12.5px;color:var(--ink)">${tr('Submitted FD / RD Receipt History','సమర్పించిన FD / RD రసీదుల చరిత్ర')} (${histDepProofs.length})</b>
      ${histDepProofs.slice(0, 20).map(dp => {
        const m = mem(dp.mid);
        const dep = depsAll.find(x => x.id === (dp.depositId || dp.depId));
        const st = String(dp.status || 'verified').toLowerCase();
        return `<div class="item" style="margin-top:6px;flex-wrap:wrap;gap:8px">
          <div>
            <b>${esc(m ? nm(m) : dp.mid)}</b> · <b>${inr(dp.amt)}</b> · <code>${esc(dep ? dep.certNo : (dp.certNo || dp.depositId || dp.depId))}</code>
            <div class="mute" style="font-size:12px">${esc(dp.d || '')} · UTR: <b>${esc(dp.utr || '-')}</b> · <span class="chip ${st === 'verified' ? 'ok' : 'bad-t'}" style="font-size:10px">${st === 'verified' ? 'VERIFIED ✓' : 'REJECTED ✕'}</span></div>
          </div>
          <div class="row">
            ${(dp.img || dp.hasImg) ? `<button class="ghost" onclick="viewDepositProof('${esc(dp.id)}')">${tr('View Receipt Photo','రసీదు ఫోటో చూడు')}</button>` : ''}
            ${dep ? `<button class="ghost" onclick="printDepositCertificate('${esc(dep.id)}')">${tr('Certificate PDF','సర్టిఫికెట్ PDF')}</button>` : ''}
          </div>
        </div>`;
      }).join('')}
    </div>` : (pendDepProofs.length === 0 ? emptyStateHtml({
      compact: true,
      tag: filter !== 'all' || sq ? tr('NO MATCHING RECEIPTS','రసీదులు లేవు') : tr('NO RECEIPT HISTORY','చరిత్ర లేదు'),
      title: filter !== 'all' || sq ? tr('No FD/RD receipts match this filter','ఈ ఫిల్టర్‌లో రసీదులు లేవు') : tr('No Verified FD/RD Receipts Recorded Yet','ఇంకా FD/RD రసీదులు లేవు'),
      desc: filter !== 'all' || sq ? tr('Clear search or switch back to All to inspect all submitted FD/RD receipts.','ఫిల్టర్ తొలగించి అన్నీ చూడండి.') : tr('Verified and rejected deposit payment receipts will appear here.','ధృవీకరించిన రసీదులు ఇక్కడ కనిపిస్తాయి.'),
      actionsHtml: (filter !== 'all' || sq) ? `<button class="ghost" onclick="window.fdFilter='all';window.fdQ='';draw()">${tr('Show All Receipts','అన్నీ చూడు')}</button>` : ''
    }) : '')}
    ${pendDepPayouts.length ? `<div style="margin-bottom:14px;padding:12px;border-radius:8px;border:1.5px solid var(--bad);background:rgba(229,9,20,0.06)">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;margin-bottom:8px">
        <b style="font-size:13px;color:var(--bad)">${tr('Foreclosure & Closure Settlements Pending Payout (24–48 hrs SLA)','24–48 గంటల్లో జమ చేయాల్సిన క్లోజర్ / ఫోర్‌క్లోజర్ సెటిల్‌మెంట్లు')} (${pendDepPayouts.length})</b>
        <span class="chip bad-t" style="font-size:10px">${tr('ACTION REQUIRED · SEND MONEY TO CLIENT BANK / UPI','కస్టమర్ బ్యాంకు / UPI కి పంపండి')}</span>
      </div>
      ${pendDepPayouts.map(dep => {
        const m = mem(dep.mid);
        const pd = dep.payoutDetails || {};
        const met = computeDepositMetricsClient(dep);
        const cb = dep.closureBreakdown || {};
        const depPrincipal = Number(cb.depositedRs ?? met.totalDeposited ?? 0);
        const depInt = Number(cb.accruedInterestRs ?? met.earlyInterest ?? 0);
        const depPen = Number(cb.penaltyRs ?? dep.penaltyCharged ?? met.penaltyRs ?? 0);
        const netPay = Number(cb.netPayoutRs ?? dep.finalPayout ?? met.payoutIfClosedToday ?? 0);
        const isBank = pd.mode === 'bank';
        const copyVal = isBank ? (pd.accNo || '') : (pd.upiId || pd.label || '');
        const destLine = isBank
          ? `${pd.holderName || (m ? nm(m) : '')} · ${pd.bankName || 'Bank'} · A/C ${pd.accNo || '-'} · IFSC ${pd.ifsc || '-'}`
          : `UPI: ${pd.upiId || pd.label || 'Registered Account'}${pd.holderName ? ` (${pd.holderName})` : ''}`;
        return `<div class="item" style="margin-top:8px;background:var(--well);border:1px solid var(--line-strong);border-radius:6px;padding:10px 12px;flex-wrap:wrap;gap:10px">
          <div style="flex:1;min-width:250px">
            <div><b>${esc(m ? nm(m) : dep.mid)}</b> ${m && m.phone ? `<span class="mute">· ${esc(m.phone)}</span>` : ''} · <code>${esc(dep.certNo || dep.id)}</code> · <span class="chip bad-t" style="font-size:10px">${dep.status === 'closed_early' ? tr('PREMATURE FORECLOSURE','ముందస్తు క్లోజ్') : tr('MATURED CLOSURE','మెచ్యూర్ క్లోజ్')}</span></div>
            <div class="mute" style="font-size:12px;margin-top:3px">${tr('Principal','అసలు')}: <b>${inr(depPrincipal)}</b> + ${tr('Interest','వడ్డీ')}: <b style="color:var(--ok)">${inr(depInt)}</b> - ${tr('Penalty','ఛార్జీ')}: <b style="color:var(--bad)">${inr(depPen)}</b> = ${tr('Net Due','నికర చెల్లింపు')}: <b style="color:var(--brass);font-size:13.5px">${inr(netPay)}</b></div>
            <div style="font-size:12.5px;margin-top:4px;color:var(--ink)"><b>${tr('Pay To','చెల్లించాల్సిన ఖాతా')}:</b> ${esc(destLine)} ${copyVal ? `<button type="button" class="ghost" style="padding:2px 7px;font-size:11px;margin-left:4px" onclick="copyTextSafe('${esc(copyVal)}')">${tr('Copy','కాపీ')}</button>` : ''}</div>
            <div class="mute" style="font-size:11px;margin-top:2px">${tr('Closed Date','క్లోజ్ తేదీ')}: ${esc(dep.closedDate || ist())} · SLA: 24–48 hrs</div>
          </div>
          <div class="row" style="gap:6px;align-items:center;flex-wrap:wrap">
            <input id="settle_utr_${esc(dep.id)}" style="width:185px;font-size:12px" placeholder="${tr('Transfer UTR / Ref (optional)','చెల్లింపు UTR నం.')}">
            <button type="button" class="gold" onclick="settleDepositPayoutAdmin('${esc(dep.id)}')">${tr('Mark Deposited / Settled ✓','చెల్లించినట్లు గుర్తించు ✓')}</button>
          </div>
        </div>`;
      }).join('')}
    </div>` : ''}
    <div style="border-top:1px solid var(--line);padding-top:10px;margin-top:6px">
      <b style="font-size:12.5px">${tr('FD & RD Accounts & Official Certificates','FD & RD ఖాతాలు మరియు సర్టిఫికెట్లు')} (${deps.length})</b>
      ${deps.length ? deps.slice(0, 15).map(dep => {
        const m = mem(dep.mid);
        const met = computeDepositMetricsClient(dep);
        const effSt = met.effectiveStatus || dep.status || 'pending_proof';
        const isClosed = Boolean(met.isClosed);
        const isSettled = dep.payoutStatus === 'settled';
        const isCertReady = ['active', 'matured', 'closed_matured', 'closed_early'].includes(effSt) && dep.certIssued !== false;
        const stMeta = depositStatusBadgeMeta(dep, met);
        const pd = dep.payoutDetails || {};
        const cb = dep.closureBreakdown || {};
        const adminDest = pd.mode === 'bank'
          ? `${pd.bankName || 'Bank'} A/C ${pd.accNo || ''} (${pd.ifsc || ''})`
          : (pd.label || pd.upiId || pd.accNo || '');
        const pendMoreCnt = dProofsAll.filter(x => x && x.depositId === dep.id && x.status === 'pending').length;
        return `<div class="item" style="flex-wrap:wrap;gap:8px;padding:10px 12px;border:1px solid ${isClosed ? 'var(--line)' : 'var(--ok-border)'};border-radius:8px;margin-top:8px">
          <div style="flex:1;min-width:250px">
            <b>${esc(m ? nm(m) : dep.mid)}</b> · <code>${esc(dep.certNo || dep.id)}</code> <span class="chip ${stMeta.cls}" style="font-size:10px">${esc(stMeta.label)}</span>${pendMoreCnt > 0 && effSt === 'active' ? ` <span class="chip warn" style="font-size:10px">+${pendMoreCnt} ${tr('Pending Receipt','పెండింగ్ రసీదు')}</span>` : ''}
            ${renderDepositLifecycleStepperHtml(dep, met, pendMoreCnt > 0)}
            ${isClosed
              ? `<div class="mute" style="font-size:12px">${esc(String(dep.type || dep.kind || 'fd').toUpperCase())} (${esc(dep.planCode || dep.planId || '')}) · ${tr('Deposited','అసలు')}: <b>${inr(cb.depositedRs ?? met.totalDeposited)}</b> + ${tr('Int','వడ్డీ')}: <b style="color:var(--ok)">${inr(cb.accruedInterestRs ?? met.earlyInterest)}</b> - ${tr('Fee','ఛార్జీ')}: <b style="color:var(--bad)">${inr(cb.penaltyRs ?? dep.penaltyCharged ?? met.penaltyRs)}</b> = ${tr('Net Return','నికర చెల్లింపు')}: <b style="color:var(--brass)">${inr(cb.netPayoutRs ?? dep.finalPayout ?? met.payoutIfClosedToday)}</b></div>`
              : `<div class="mute" style="font-size:12px">${esc(String(dep.type || dep.kind || 'fd').toUpperCase())} (${esc(dep.planCode || dep.planId || '')}) · <b>${met.ratePct}% p.a.</b> (Bank ${met.bankRatePct}%) · ${tr('Deposited','జమ')}: <b>${inr(met.totalDeposited)}</b>${met.kind === 'rd' ? ` (${met.paidInstallments}/${met.totalWeeks} wks)` : ''} · ${tr('Accrued Return','వడ్డీ రాబడి')}: <b style="color:var(--ok)">+${inr(met.accruedInterestNow)}</b> · ${tr('Maturity','మెచ్యూరిటీ')}: <b>${inr(met.maturityValue)}</b> on ${esc(met.maturityDate)}</div>`}
            ${isClosed ? `<div style="font-size:11.5px;color:${isSettled ? 'var(--ok)' : 'var(--brass)'};margin-top:3px"><b>${isSettled ? tr('Settled & Deposited ✓','చెల్లించబడింది ✓') : tr('Closure Applied · Payout Scheduled (24-48h)','క్లోజర్ దరఖాస్తు · 24-48 గంటల్లో జమ')}:</b> ${inr(dep.finalPayout ?? met.payoutIfClosedToday)} → ${esc(adminDest || 'Registered Bank / UPI')}${dep.payoutUtr ? ` · Ref: ${esc(dep.payoutUtr)}` : ''}</div>` : ''}
          </div>
          <div class="row">
            <button class="ghost" onclick="printDepositCertificate('${esc(dep.id)}')">${isCertReady ? tr('Certificate PDF','సర్టిఫికెట్ PDF') : tr('Cert Locked (Verify First)','ధృవీకరణ తర్వాత PDF')}</button>
            ${isClosed ? `<button type="button" class="ghost" onclick="viewDepositClosureDetails('${esc(dep.id)}')">${tr('Settlement Status','సెటిల్‌మెంట్ వివరాలు')}</button>` : ''}
            ${!isClosed && met.totalDeposited > 0 ? (met.isLocked15d
              ? `<button type="button" class="ghost" style="color:var(--warn);border-color:var(--warn)" onclick="openCloseDepositM('${esc(dep.id)}')">${tr(`Locked 15d (${met.daysUntilUnlock}d left · ${met.unlockDate})`,`15 రోజుల లాక్ (${met.daysUntilUnlock} రోజులు)`)}</button>`
              : `<button class="ghost" style="color:var(--bad);border-color:var(--bad)" onclick="closeDepositClient('${esc(dep.id)}')">${met.isMatured ? tr('Claim Maturity (0% Fee)','మెచ్యూరిటీ క్లోజ్') : tr('Apply Foreclose (-2% Fee)','ముందస్తు క్లోజ్')}</button>`) : ''}
          </div>
        </div>`;
      }).join('') : emptyStateHtml({
        compact: true,
        tag: sq ? tr('NO MATCHES','ఖాతాలు లేవు') : tr('NO FD / RD ACCOUNTS','FD / RD ఖాతాలు లేవు'),
        title: sq ? tr('No FD or RD accounts match your search','శోధనకు సరిపోయే డిపాజిట్లు లేవు') : tr('No Customer FD or RD Deposits Opened Yet','ఇంకా కస్టమర్ FD లేదా RD డిపాజిట్లు లేవు'),
        desc: sq ? tr('Clear the search box to inspect all customer FD/RD accounts.','అన్ని ఖాతాలు చూడటానికి శోధన తొలగించండి.') : tr('Customer-opened Fixed Deposits and weekly RD accounts with live accrued returns appear here.','కస్టమర్లు ప్రారంభించిన FD & RD ఖాతాలు ఇక్కడ కనిపిస్తాయి.'),
        actionsHtml: sq ? `<button class="ghost" onclick="window.fdQ='';draw()">${tr('Clear Search','శోధన తొలగించు')}</button>` : ''
      })}
    </div>
  </div>`;
}
function vFd(){
  const depsAll = (S.deposits || []).filter(x => x && !isDemoLeakItem(x));
  const proofsAll = (S.depositProofs || []).filter(x => x && !isDemoLeakItem(x));
  const pendCnt = proofsAll.filter(x => x.status === 'pending').length;
  const pendPayoutCnt = depsAll.filter(d => ['closed_early', 'closed_matured', 'closed_premature', 'matured_closed'].includes(d.status) && d.payoutStatus !== 'settled').length;
  const verCnt = proofsAll.filter(x => x.status === 'verified').length;
  const verAmt = proofsAll.filter(x => x.status === 'verified').reduce((a, x) => a + (Number(x.amt) || 0), 0);
  const fdFlt = window.fdFilter || 'all';
  const fdQ = String(window.fdQ || '');
  return `<div class="kpis" style="margin-bottom:14px">
    <div class="kpi"><span>${tr('FD/RD Accounts','FD/RD ఖాతాలు')}</span><b class="amt">${depsAll.length}</b></div>
    <div class="kpi"><span>${tr('Pending Receipts','పెండింగ్ రసీదులు')}</span><b class="amt" style="color:${pendCnt ? 'var(--warn)' : 'var(--ok)'}">${pendCnt}</b></div>
    <div class="kpi"><span>${tr('Pending Settlements','పెండింగ్ చెల్లింపులు')}</span><b class="amt" style="color:${pendPayoutCnt ? 'var(--bad)' : 'var(--ok)'}">${pendPayoutCnt}</b></div>
    <div class="kpi"><span>${tr('Verified Receipts','ధృవీకరించిన రసీదులు')}</span><b class="amt" style="color:var(--ok) !important">${verCnt}</b></div>
    <div class="kpi"><span>${tr('Verified Deposits Total','మొత్తం డిపాజిట్లు')}</span><b class="amt" style="color:var(--ok) !important">${inr(verAmt)}</b></div>
  </div>
  <div class="card" style="padding:12px 14px;margin-bottom:4px">
    <div class="row" style="gap:8px;flex-wrap:wrap">
      <input class="grow" data-live="1" placeholder="${tr('Search customer, phone, Cert # or 12-digit UTR','కస్టమర్ పేరు, ఫోన్, సర్టిఫికెట్ నం. లేదా UTR వెతకండి')}" value="${esc(fdQ)}" oninput="window.fdQ=this.value;draw()">
      <button type="button" class="pill ${fdFlt==='all'?'on':''}" onclick="window.fdFilter='all';draw()">${tr('All','అన్నీ')} (${proofsAll.length})</button>
      <button type="button" class="pill ${fdFlt==='pending'?'on':''}" onclick="window.fdFilter='pending';draw()">${tr('Pending','పెండింగ్')} (${pendCnt})</button>
      <button type="button" class="pill ${fdFlt==='verified'?'on':''}" onclick="window.fdFilter='verified';draw()">${tr('Verified','ధృవీకరణ ✓')} (${verCnt})</button>
      <button type="button" class="pill ${fdFlt==='rejected'?'on':''}" onclick="window.fdFilter='rejected';draw()">${tr('Rejected','తిరస్కరణ')} (${proofsAll.filter(x=>x.status==='rejected').length})</button>
      <button type="button" class="ghost" onclick="retryCloudSync(true)">${tr('Sync Latest ↻','కొత్తవి లోడ్ చేయి ↻')}</button>
    </div>
  </div>
  ${renderAdminDepositDeskHtml({ filter: fdFlt, searchQ: fdQ })}`;
}
function vRc(){
const rcQ=String(window.rcQ||'').trim().toLowerCase();
const rcMode=window.rcMode||'all';
const allReal=(S.rcpts||[]).filter(r=>r&&!isDemoLeakItem(r)&&(mem(r.mid)||isStaff()===false)).slice().reverse();
const R=allReal.filter(r=>{
  if(rcMode!=='all'&&(r.mode||'cash')!==rcMode)return false;
  if(rcQ){const m=mem(r.mid);const hay=[r.id,m?nm(m):'',m?m.phone:'',r.utr||'',r.d||''].join(' ').toLowerCase();if(!hay.includes(rcQ))return false;}
  return true;
});
const totalAmt=allReal.reduce((a,r)=>a+(Number(r.amt)||0),0);
const fdProofsAll=(S.depositProofs||[]).filter(x=>x&&!isDemoLeakItem(x));
const fdPendCnt=fdProofsAll.filter(x=>x.status==='pending').length;
const fdVerifiedAmt=fdProofsAll.filter(x=>x.status==='verified').reduce((a,x)=>a+(Number(x.amt)||0),0);
const rcPaged=renderListSliceWithPager('rc_list',R,r=>{const m=mem(r.mid),v=m?vil(m.vid):null;return `<div class="item gf-cv-row">
    <div>
      <b>${esc(nm(m))}</b> <span class="mute">· ${esc(vl(v))} · ${esc(m?m.phone:'')}</span>
      <div class="mute" style="margin-top:2px">${r.d} · <code style="color:var(--brass);font-weight:700">#RCPT-${esc(r.id)}</code> · ${r.mode==='upi'?'UPI ('+esc(r.utr||'-')+')':tr('Cash','నగదు')}</div>
    </div>
    <div class="row">
      <b class="amt" style="color:var(--ok);font-size:18px">+${inr(r.amt)}</b>
      <button class="ghost" onclick="showR('${esc(r.id)}')">${tr('View Receipt','రసీదు చూడు')}</button>
    </div>
  </div>`;},{limit:10});
return `<div class="kpis" style="margin-bottom:14px">
  <div class="kpi"><span>${tr('Loan Receipts Issued','మొత్తం రుణ రసీదులు')}</span><b class="amt">${allReal.length}</b></div>
  <div class="kpi"><span>${tr('Loan Collections Verified','వసూళ్లు ధృవీకరణ')}</span><b class="amt" style="color:var(--ok) !important">${inr(totalAmt)}</b></div>
  <div class="kpi"><span>${tr('FD/RD Submitted Receipts','FD/RD సమర్పించిన రసీదులు')}</span><b class="amt" style="color:${fdPendCnt ? 'var(--warn)' : 'var(--ok)'}">${fdProofsAll.length} (${fdPendCnt} ${tr('pending','పెండింగ్')})</b></div>
  <div class="kpi"><span>${tr('FD/RD Verified Deposits','FD/RD ధృవీకరించిన మొత్తం')}</span><b class="amt" style="color:var(--ok) !important">${inr(fdVerifiedAmt)}</b></div>
</div>
${renderAdminDepositDeskHtml()}
<div class="card" style="margin-top:14px">
  <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px">
    <h3 style="margin:0">${tr('Official Issued Loan Receipts','అధికారిక రుణ రసీదులు')} (${R.length})</h3>
    <span class="chip ok">✓ ${tr('Customer Accounts Only · Demo Isolated','కస్టమర్ రసీదులు మాత్రమే')}</span>
  </div>
  <div class="row" style="margin-bottom:10px;gap:8px">
    <input class="grow" data-live="1" placeholder="${tr('Search name, phone, receipt # or UTR','పేరు, ఫోన్, రసీదు నం. లేదా UTR వెతకండి')}" value="${esc(window.rcQ||'')}" oninput="window.rcQ=this.value;draw()">
    <button type="button" class="pill ${rcMode==='all'?'on':''}" onclick="window.rcMode='all';draw()">${tr('All','అన్నీ')}</button>
    <button type="button" class="pill ${rcMode==='upi'?'on':''}" onclick="window.rcMode='upi';draw()">UPI</button>
    <button type="button" class="pill ${rcMode==='cash'?'on':''}" onclick="window.rcMode='cash';draw()">${tr('Cash','నగదు')}</button>
  </div>
  ${rcPaged.html||emptyStateHtml({
    compact: true,
    tag: tr('NO RECEIPTS YET', 'రసీదులు లేవు'),
    title: tr('No official receipts match', 'సరిపోయే రసీదులు లేవు'),
    desc: tr('Official numbered QR receipts issued when Customer Cash or UPI payments are recorded appear here.', 'కస్టమర్ చెల్లింపులు నమోదైనప్పుడు జారీ చేసిన QR రసీదులు ఇక్కడ కనిపిస్తాయి.'),
    actionsHtml: `<button class="gold" onclick="go('fa')">${tr('Go to Collections','వసూళ్లకు వెళ్లు')}</button>`
  })}
  ${rcPaged.pagerHtml}
</div>`}
function verifyView(id){
  const r = S.rcpts.find(x => x.id === id);
  const vr = typeof window !== 'undefined' && window.__verifiedRcpts && window.__verifiedRcpts[id];
  if (!vr && id && typeof safeFetch === 'function') {
    window.__verifiedRcpts = window.__verifiedRcpts || {};
    if (window.__verifyingRcptId !== id) {
      window.__verifyingRcptId = id;
      safeFetch('/api/db?verifyReceipt=' + encodeURIComponent(id) + '&t=' + Date.now(), { cache: 'no-store', credentials: 'same-origin' })
        .then(res => safeJson(res))
        .then(out => {
          window.__verifyingRcptId = '';
          window.__verifiedRcpts[id] = (out && out.ok) ? out : { ok: false };
          draw();
        }).catch(() => { window.__verifyingRcptId = ''; });
    }
  }
  if (r) setTimeout(() => renderQrBox('#rqr', location.origin + location.pathname + '#vr-' + id, 116), 0);
  const okFound = Boolean(r || (vr && vr.ok));
  const liveDue = (vr && vr.ok && vr.liveCurrentDue !== undefined) ? vr.liveCurrentDue : (r && mem(r.mid) ? due(mem(r.mid)) : (r ? r.bal : 0));
  const syncTxt = (vr && vr.syncedAt) ? new Date(vr.syncedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) + ' IST' : tr('Synced Live', 'లైవ్ డేటా');
  return head(tr('Receipt Verification','రసీదు ధృవీకరణ'), '') + `<main><div class="card" style="max-width:500px;margin:20px auto;border-top:4px solid ${okFound ? 'var(--ok)' : 'var(--bad)'}">
    ${r ? `
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;margin-bottom:12px">
        <span class="chip ok">${tr('Verified official receipt','ధృవీకరించబడిన అధికారిక రసీదు')} ✓</span>
        <span class="mute" style="font-size:11px">${esc(syncTxt)}</span>
      </div>
      ${rcptBody(r)}
      <div class="item"><span>${tr('Latest Live Loan Balance Today','ప్రస్తుత తాజా నిల్వ బకాయి')}</span><b style="color:${liveDue>0?'var(--red)':'var(--ok)'}">${inr(liveDue)}</b></div>
    ` : (vr && vr.ok ? `
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;margin-bottom:12px">
        <span class="chip ok">${tr('Verified official receipt','ధృవీకరించబడిన అధికారిక రసీదు')} ✓</span>
        <span class="mute" style="font-size:11px">${esc(syncTxt)}</span>
      </div>
      <div style="text-align:center;padding:10px 0"><small style="letter-spacing:1px;color:var(--mute)">GANGAYA FINANCE · LIVE SCANNER</small><h2 style="margin:4px 0">${tr('Official Receipt','అధికారిక రసీదు')}</h2><b class="amt" style="font-size:32px">${inr(vr.amt)}</b><div class="mute">${esc(vr.d)} · ${vr.mode==='upi'?'UPI':'Cash'}${vr.utr ? ' · UTR ' + esc(vr.utr) : ''}</div></div>
      <div class="item"><span>${tr('Receipt Code','రసీదు కోడ్')}</span><code>${esc(vr.id)}</code></div>
      <div class="item"><span>${tr('Borrower (Masked)','సభ్యుడు')}</span><b>${esc(vr.maskedName)}</b></div>
      ${vr.village ? `<div class="item"><span>${tr('Village Center','గ్రామం')}</span><b>${esc(vr.village)}</b></div>` : ''}
      ${vr.by ? `<div class="item"><span>${tr('Collected By','వసూలు చేసినవారు')}</span><b>${esc(vr.by)}</b></div>` : ''}
      <div class="item"><span>${tr('Latest Live Loan Balance Today','ప్రస్తుత తాజా నిల్వ బకాయి')}</span><b style="color:${Number(vr.liveCurrentDue||0)>0?'var(--red)':'var(--ok)'}">${inr(Number(vr.liveCurrentDue || 0))} (${esc(vr.loanStatus || '')})</b></div>
    ` : (!r && !vr && typeof fetch === 'function' ? `<div class="mute" style="padding:12px 0">${tr('Verifying official receipt...','రసీదు తనిఖీ చేస్తోంది...')}</div>` : `
      <div class="chip bad-t" style="margin-bottom:10px">${tr('404 · RECEIPT NOT FOUND','404 · రసీదు కనబడలేదు')} ✕</div>
      <h2 style="font-size:22px;margin:4px 0 8px">${tr('Invalid or Unknown Receipt ID','చెల్లని లేదా కనబడని రసీదు ID')}</h2>
      <p class="mute">${tr('Receipt ID','రసీదు ID')} <code>${esc(id || '-')}</code> ${tr('was not found in the Gangaya Finance official ledger. Verify the code on the printed receipt.','గంగయ్య ఫైనాన్స్ అధికారిక లెడ్జర్‌లో కనబడలేదు.')}</p>
    `))}
    <div class="row no-print" style="margin-top:14px">
      ${typeof safeFetch === 'function' ? `<button class="ghost" onclick="if(window.__verifiedRcpts)delete window.__verifiedRcpts['${esc(id)}'];draw()">↻ ${tr('Refresh Latest Data','తాజా వివరాలు')}</button>` : ''}
      <button class="gold grow" onclick="goHomeClean(false)">${tr('Back to home','హోమ్‌కు తిరిగి వెళ్లు')}</button>
    </div>
  </div></main>`;
}

function verifyDocView(docType, refId) {
  const dt = String(docType || 'passbook').toLowerCase();
  const rClean = String(refId || '').trim();
  const cacheKey = dt + ':' + rClean;
  const vr = typeof window !== 'undefined' && window.__verifiedDocs && window.__verifiedDocs[cacheKey];
  if (!vr && rClean && typeof safeFetch === 'function') {
    window.__verifiedDocs = window.__verifiedDocs || {};
    if (window.__verifyingDocKey !== cacheKey) {
      window.__verifyingDocKey = cacheKey;
      safeFetch('/api/db?verifyDoc=' + encodeURIComponent(cacheKey) + '&t=' + Date.now(), { cache: 'no-store', credentials: 'same-origin' })
        .then(res => safeJson(res))
        .then(out => {
          window.__verifyingDocKey = '';
          window.__verifiedDocs[cacheKey] = (out && out.ok) ? out : { ok: false, error: (out && out.error) || '' };
          draw();
        }).catch(() => { window.__verifyingDocKey = ''; });
    }
  }
  const okFound = Boolean(vr && vr.ok);
  const titleMap = {
    passbook: tr('Official Passbook & Statement Verification', 'పాస్‌బుక్ & స్టేట్‌మెంట్ ధృవీకరణ'),
    agr: tr('Loan Agreement & KYC Verification', 'రుణ ఒప్పందం & KYC ధృవీకరణ'),
    noc: tr('No Dues Certificate (NOC) Verification', 'నో డ్యూస్ సర్టిఫికెట్ (NOC) ధృవీకరణ'),
    trust: tr('Trust & Credit Certificate Verification', 'ట్రస్ట్ సర్టిఫికెట్ ధృవీకరణ'),
    pay: tr('GangayaPay Payment Receipt Verification', 'GangayaPay చెల్లింపు రసీదు ధృవీకరణ'),
    pnote: tr('Promissory Note / Legal Document Verification', 'ప్రామిసరీ నోట్ / ఒప్పంద పత్రం ధృవీకరణ'),
    report: tr('Monthly Ledger Report Verification', 'నెలవారీ లెడ్జర్ నివేదిక ధృవీకరణ')
  };
  const pageTitle = titleMap[dt] || tr('Official Document Verification', 'డాక్యుమెంట్ ధృవీకరణ');
  const syncTxt = (vr && vr.syncedAt) ? (new Date(vr.syncedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) + ' IST') : '';
  let detailsHtml = '';
  if (okFound) {
    if (dt === 'passbook' || dt === 'agr' || dt === 'noc' || dt === 'trust') {
      detailsHtml = `
        <div class="item"><span>${tr('Khata / Document Ref','ఖాతా / రిఫరెన్స్')}</span><code>${esc(vr.khataId || vr.refId)}</code></div>
        <div class="item"><span>${tr('Account Holder','సభ్యుడు')}</span><b>${esc(vr.maskedName)} ${vr.maskedPhone ? '· ' + esc(vr.maskedPhone) : ''}</b></div>
        ${vr.village ? `<div class="item"><span>${tr('Village Center','గ్రామం')}</span><b>${esc(vr.village)}${vr.collectionDay ? ' (' + esc(vr.collectionDay) + ')' : ''}</b></div>` : ''}
        <div class="item"><span>${tr('Live Loan Status','తాజా రుణ స్థితి')}</span><b style="color:${vr.isZeroDue ? 'var(--ok)' : 'var(--brass)'}">${esc(vr.loanStatus)}</b></div>
        <div class="item"><span>${tr('Active Principal / Total Paid','అసలు / మొత్తం చెల్లించినది')}</span><b>${inr(vr.principal || 0)} · <span style="color:var(--ok)">${inr(vr.totalPaid || 0)} paid</span></b></div>
        <div class="item"><span>${tr('Latest Live Net Due Today','నేటి తాజా నిల్వ బకాయి')}</span><b style="color:${Number(vr.currentDue || 0) > 0 ? 'var(--red)' : 'var(--ok)'};font-size:18px">${inr(vr.currentDue || 0)}</b></div>
        ${vr.weeklyInst > 0 ? `<div class="item"><span>${tr('Weekly Installment / Remaining Wks','వారపు వాయిదా / మిగిలిన వారాలు')}</span><b>${inr(vr.weeklyInst)} · ${Number(vr.remWeeks || 0)} wks</b></div>` : ''}
        ${(dt === 'agr' || dt === 'passbook') ? `
          <div class="item"><span>${tr('KYC Verification Status','KYC ధృవీకరణ స్థితి')}</span><b style="color:${vr.kycVerified ? 'var(--ok)' : 'var(--warn)'}">${esc(vr.kycStatus || 'PENDING')}${vr.kycVersion ? ' (v' + vr.kycVersion + ')' : ''}</b></div>
          ${vr.aadhaarLast4 ? `<div class="item"><span>${tr('Aadhaar Verified (Masked)','ఆధార్ నం.')}</span><code>${esc(vr.aadhaarLast4)}</code></div>` : ''}
          <div class="item"><span>${tr('KYC Documents On File','KYC డాక్యుమెంట్లు')}</span><b>Photo:${vr.hasPhoto ? '✓' : '—'} · Aadhaar:${vr.hasAadhar ? '✓' : '—'} · Xerox:${vr.hasXerox ? '✓' : '—'} · Sign:${vr.hasSign ? '✓' : '—'}</b></div>
          ${vr.guarantorLinked ? `<div class="item"><span>${tr('Guarantor / Co-Borrower','హామీదారు')}</span><b>Linked ✓ (${esc(vr.guarantorNameMasked)})</b></div>` : ''}
          ${vr.dueEndDate ? `<div class="item"><span>${tr('Schedule End Date','గడువు తేదీ')}</span><b>${esc(vr.dueEndDate)}${vr.restructured ? ' (Restructured ✓)' : ''}</b></div>` : ''}
        ` : ''}
        ${dt === 'trust' ? `
          <div class="item"><span>${tr('Live Credit Trust Score','ట్రస్ట్ స్కోర్')}</span><b>${Number(vr.trustScore || 0)}/900 · ${esc(vr.trustTier || '')}</b></div>
          <div class="item"><span>${tr('Unlocked Loan Limit','రుణ పరిమితి')}</span><b style="color:var(--ok)">${inr(vr.trustLimit || 0)}</b></div>
        ` : ''}
        ${Array.isArray(vr.recentTxns) && vr.recentTxns.length ? `
          <div style="margin-top:10px;padding-top:10px;border-top:1px dashed var(--line)">
            <div class="mute" style="font-size:11px;font-weight:700;margin-bottom:6px">${tr('LATEST SYNCED TRANSACTIONS','తాజా లావాదేవీలు')} (${vr.recentTxns.length})</div>
            ${vr.recentTxns.map(tx => `<div class="item" style="font-size:12px"><span>${esc(tx.d)} · ${tx.type === 'loan' ? 'Disbursed' : esc(tx.mode)}</span><b style="color:${tx.type==='loan'?'var(--ink)':'var(--ok)'}">${tx.type==='loan'?'+':'-'}${inr(tx.amt)} <small class="mute">(Due: ${inr(tx.runningBal)})</small></b></div>`).join('')}
          </div>
        ` : ''}
      `;
    } else if (dt === 'pay') {
      detailsHtml = `
        <div class="item"><span>${tr('Receipt / Order Ref','రసీదు / ఆర్డర్ నం.')}</span><code>${esc(vr.refId)}</code></div>
        <div class="item"><span>${tr('Account Holder','సభ్యుడు')}</span><b>${esc(vr.maskedName)}${vr.village ? ' · ' + esc(vr.village) : ''}</b></div>
        <div class="item"><span>${tr('Amount Paid','చెల్లించిన మొత్తం')}</span><b style="color:var(--ok);font-size:18px">${inr(vr.amt || 0)}</b></div>
        <div class="item"><span>${tr('Gateway App / Mode','పేమెంట్ యాప్')}</span><b>${esc(vr.gatewayApp || vr.mode || 'UPI')}</b></div>
        ${vr.utr ? `<div class="item"><span>${tr('Bank Ref / UTR','UTR నంబర్')}</span><code>${esc(vr.utr)}</code></div>` : ''}
        <div class="item"><span>${tr('Verification Status','స్థితి')}</span><b style="color:var(--ok)">${esc(vr.status || 'VERIFIED')}</b></div>
        <div class="item"><span>${tr('Latest Live Balance Today','ప్రస్తుత తాజా బకాయి')}</span><b>${inr(vr.liveCurrentDue || 0)}</b></div>
      `;
    } else if (dt === 'pnote') {
      detailsHtml = `
        <div class="item"><span>${tr('Document Ref / Type','డాక్యుమెంట్ నం.')}</span><code>${esc(vr.refId)}</code> · <b>${esc(String(vr.subType || 'pnote').toUpperCase())}</b></div>
        <div class="item"><span>${tr('Approval Status','ఆమోద స్థితి')}</span><b style="color:var(--ok)">${esc(vr.noteStatus)}</b></div>
        <div class="item"><span>${tr('Executant (Masked)','సభ్యుడు')}</span><b>${esc(vr.maskedName)}</b></div>
        <div class="item"><span>${tr('Executed Date & Place','తేదీ & స్థలం')}</span><b>${esc(vr.date || '')}${vr.place ? ' · ' + esc(vr.place) : ''}</b></div>
        <div class="item"><span>${tr('Principal / Repayable','అసలు / చెల్లించాల్సినది')}</span><b>${inr(vr.amt || 0)}${vr.repay ? ' · ' + inr(vr.repay) : ''}</b></div>
        ${vr.liveCurrentDue !== null && vr.liveCurrentDue !== undefined ? `<div class="item"><span>${tr('Live Current Balance Today','ప్రస్తుత తాజా నిల్వ బకాయి')}</span><b style="color:${vr.liveCurrentDue>0?'var(--red)':'var(--ok)'}">${inr(vr.liveCurrentDue)} (${esc(vr.liveLoanStatus || '')})</b></div>` : ''}
        ${vr.kycStatus ? `<div class="item"><span>${tr('Borrower KYC Status','KYC స్థితి')}</span><b>${esc(vr.kycStatus)}${vr.aadhaarLast4 ? ' · ' + esc(vr.aadhaarLast4) : ''}</b></div>` : ''}
      `;
    } else if (dt === 'report') {
      detailsHtml = `
        <div class="item"><span>${tr('Report Month','నెల')}</span><code>${esc(vr.monthKey)}</code></div>
        <div class="item"><span>${tr('Active Borrowers / Villages','సభ్యులు / గ్రామాలు')}</span><b>${Number(vr.activeBorrowers || 0)} borrowers · ${Number(vr.villagesCount || 0)} villages</b></div>
        <div class="item"><span>${tr('Live Month Collections','నెల వసూళ్లు')}</span><b style="color:var(--ok)">${inr(vr.monthCollectionsTotal || 0)}</b></div>
        <div class="item"><span>${tr('Live Month Disbursed','నెల రుణ మంజూరు')}</span><b>${inr(vr.monthDisbursedTotal || 0)}</b></div>
        <div class="item"><span>${tr('Live Portfolio Outstanding','ప్రస్తుత మొత్తం బకాయి')}</span><b>${inr(vr.activePortfolioDue || 0)}</b></div>
        <div class="item"><span>${tr('Live Active FD/RD Pool','క్రియాశీల FD/RD మొత్తం')}</span><b>${inr(vr.activeFdTotal || 0)}</b></div>
      `;
    }
  }
  return head(pageTitle, '') + `<main><div class="card" style="max-width:520px;margin:20px auto;border-top:4px solid ${okFound ? 'var(--ok)' : 'var(--bad)'}">
    ${okFound ? `
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;margin-bottom:10px">
        <span class="chip ok">VERIFIED LIVE RECORD ✓</span>
        ${syncTxt ? `<span class="mute" style="font-size:11px">Updated: ${esc(syncTxt)}</span>` : ''}
      </div>
      <h2 style="margin:0 0 10px;font-size:20px">${esc(pageTitle)}</h2>
      ${detailsHtml}
    ` : (!vr && typeof fetch === 'function'
      ? `<div class="mute" style="padding:14px 0">${tr('Fetching live document status from Gangaya Finance cloud registry...','తాజా డాక్యుమెంట్ వివరాలు తనిఖీ చేస్తోంది...')}</div>`
      : `<span class="chip bad-t">404 · RECORD NOT FOUND ✕</span><h2 style="margin:8px 0">Invalid or Unverified Document</h2><p class="mute">${esc((vr && vr.error) || 'Could not locate this document in the official Gangaya Finance registry.')} (<code>${esc(dt + ':' + rClean)}</code>)</p>`)}
    <div class="row no-print" style="margin-top:14px">
      ${typeof safeFetch === 'function' ? `<button class="ghost" onclick="if(window.__verifiedDocs)delete window.__verifiedDocs['${esc(cacheKey)}'];draw()">↻ ${tr('Refresh Latest Data','తాజా వివరాలు')}</button>` : ''}
      <button class="gold grow" onclick="goHomeClean(false)">${tr('Back to home','హోమ్‌కు తిరిగి వెళ్లు')}</button>
    </div>
  </div></main>`;
}
const rcptUI=m=>{const R=S.rcpts.filter(r=>r.mid===m.id).reverse();return `<div class="card"><h3>${tr('Official receipts','అధికారిక రసీదులు')}</h3>${R.map(r=>`<div class="item"><div><b>${inr(r.amt)}</b> · ${r.d}<div class="mute"><code>${r.id}</code></div></div><button class="ghost" onclick="showR('${r.id}')">${tr('View','చూడు')}</button><button class="gold" onclick="printReceiptDoc(S.rcpts.find(x=>x.id==='${r.id}'))">${tr('PDF','PDF')}</button></div>`).join('')||emptyStateHtml({compact:true,tag:tr('NO RECEIPTS','రసీదులు లేవు'),title:tr('No official receipts yet','ఇంకా రసీదులు లేవు'),desc:tr('Verified installment payments will appear here with instant PDF download & QR verification.','మీరు చెల్లించిన వాయిదాలకు తక్షణ PDF & QR రసీదులు ఇక్కడ వస్తాయి.')})}</div>`};

/* KYC, Aadhaar Photo, Signed & Thumb Xerox + Digital Signature Flow */
const kycUI = m => {
  const k = S.kyc[m.id];
  const isVerifiedLocked = Boolean(k && k.status === 'verified' && !k.redo);
  const isSubmittedLocked = Boolean(k && k.status === 'submitted' && !k.redo);
  const aImg = k ? safeMediaUrl(k.aadharPhoto || k.photo || '') : '';
  const xImg = k ? safeMediaUrl(k.xeroxPhoto || '') : '';
  const sImg = k ? safeMediaUrl(k.digSign || '') : '';
  const aMissing = Boolean(k && k.hasAadhar && !aImg);
  const xMissing = Boolean(k && k.hasXerox && !xImg);
  const sMissing = Boolean(k && k.hasSign && !sImg);
  if ((aMissing || xMissing || sMissing) && typeof queueKycMediaLoad === 'function') {
    queueKycMediaLoad(m.id);
  }
  const hasAnyKycInfo = Boolean(aImg || xImg || sImg || aMissing || xMissing || sMissing || (k && k.addr));
  const canSubmit = !k || Boolean(k.redo || k.signRequested || k.status === 'requested');

  if (!k || (!hasAnyKycInfo && canSubmit)) {
    const reqMsg = (k && (k.signNote || k.redoReason)) || tr('Submit your address, Aadhaar photo, signed & thumb-stamped loan xerox photo, and app signature.', 'మీ చిరునామా, ఆధార్ ఫోటో, సంతకం మరియు బొటనవేలి ముద్రతో కూడిన జిరాక్స్ ఫోటో మరియు యాప్ సంతకం సమర్పించండి.');
    return `
      <div class="card" style="border-left:4px solid var(--brass)">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
          <div>
            <h3 style="margin:0">${(k && k.signRequested) ? tr('Action Required: Sign & Upload Loan Docs', 'అడ్మిన్ కోరిక: సంతకం & డాక్స్ అప్‌లోడ్ చేయండి') : tr('Digital KYC, Aadhaar & Signed Xerox', 'డిజిటల్ KYC, ఆధార్ & సంతకం జిరాక్స్')}</h3>
            <p class="mute" style="margin:4px 0">${esc(reqMsg)}</p>
          </div>
          <span class="chip ${(k && k.signRequested) ? 'bad-t' : 'warn'}">${(k && k.signRequested) ? tr('Requested by Admin', 'అడ్మిన్ కోరారు') : tr('Pending Submission', 'సమర్పణ పెండింగ్')}</span>
        </div>
        <div class="row" style="margin-top:14px">
          <button class="ghost" onclick="printAgreementDoc(mem('${m.id}'))">${tr('Print Agreement Xerox to Sign','సంతకం కోసం జిరాక్స్ ప్రింట్ చేయండి')}</button>
          <button class="gold grow" onclick="kycM_client('${m.id}')">${tr('Sign & Upload Aadhaar + Xerox', 'సంతకం చేసి ఆధార్ & జిరాక్స్ అప్‌లోడ్ చేయండి')}</button>
        </div>
      </div>
    `;
  }

  return `
    <div class="card" style="border-left:4px solid ${isVerifiedLocked ? 'var(--ok)' : canSubmit ? 'var(--bad)' : 'var(--warn)'}">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:8px">
        <div>
          <h3 style="margin:0">${tr('KYC, Aadhaar & Signed Xerox Verification', 'KYC, ఆధార్ & సంతకం జిరాక్స్ ధృవీకరణ')}</h3>
          <p class="mute" style="margin:4px 0">${tr('Borrower identity, Aadhaar photo, physical signed + thumb-stamped xerox, and app signature.', 'రుణగ్రహీత ఆధార్ ఫోటో, సంతకం + బొటనవేలి ముద్రతో జిరాక్స్ మరియు యాప్ సంతకం.')}</p>
        </div>
        <div>
          ${isVerifiedLocked
            ? `<span class="chip ok">${tr('Verified & Permanently Locked', 'ధృవీకరించబడింది & లాక్ చేయబడింది')} ✓</span>`
            : canSubmit
              ? `<span class="chip bad-t">${tr('Action Required: Sign / Upload Docs', 'సంతకం & డాక్స్ అప్‌లోడ్ అవసరం')} !</span>`
              : `<span class="chip warn">${tr('Submitted · Locked Under Admin Review', 'సమర్పించబడింది · అడ్మిన్ పరిశీలనలో లాక్')}</span>`
          }
        </div>
      </div>

      ${canSubmit ? `
        <div style="background:rgba(229,9,20,0.12);border:1.5px solid var(--bad);border-radius:6px;padding:14px;margin:14px 0">
          <b style="color:var(--bad);display:block;font-size:14px">${tr('Action Required by Admin: Please complete signature & upload required xerox/Aadhaar.', 'గమనిక: అడ్మిన్ కోరిక మేరకు సంతకం, ఆధార్ & వేలిముద్ర జిరాక్స్ అప్‌లోడ్ చేయండి.')}</b>
          <div class="mute" style="margin-top:4px">${esc(k.redoReason || k.signNote || tr('Print the agreement xerox, put your signature & thumb impression physically, then upload clear photos of Aadhaar and Signed Xerox along with digital signature below.', 'జిరాక్స్ ప్రింట్ తీసుకుని సంతకం మరియు బొటనవేలి ముద్ర వేసి ఫోటో అప్‌లోడ్ చేయండి.'))}</div>
        </div>
      ` : ''}

      <div style="background:var(--paper);border:1px solid var(--line);border-radius:8px;padding:14px;margin:14px 0;font-size:13px">
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,200px),1fr));gap:10px;margin-bottom:12px">
          <div><b>${tr('Residential Address', 'నివాస చిరునామా')}:</b> ${esc(k.addr || '-')}</div>
          <div><b>${tr('Aadhaar Number', 'ఆధార్')}:</b> XXXX-XXXX-${esc(k.aadhaar || 'XXXX')}</div>
          <div><b>${tr('Submitted Date', 'సమర్పించిన తేదీ')}:</b> ${k.consent ? new Date(k.consent).toLocaleDateString('en-IN') : '-'}</div>
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,150px),1fr));gap:10px">
          <div style="background:var(--well);border:1px solid var(--line);border-radius:6px;padding:8px;text-align:center">
            <div style="font-size:11px;font-weight:700;margin-bottom:6px">${tr('Aadhaar Photo','ఆధార్ ఫోటో')} ${(aImg||aMissing)?'✓':''}</div>
            ${aImg ? `<img src="${aImg}" alt="Aadhaar Photo" loading="lazy" decoding="async" style="max-width:100%;height:76px;object-fit:cover;border-radius:4px">` : aMissing ? `<div style="padding:16px 0;color:var(--ok);font-size:12px;font-weight:700">${tr('Uploaded ✓','అప్‌లోడ్ అయింది ✓')}<div class="mute" style="font-size:11px;font-weight:500">${tr('Loading preview...','ఫోటో లోడ్ అవుతోంది...')}</div></div>` : `<div class="mute" style="padding:20px 0">${tr('Not Uploaded','లేరు')}</div>`}
          </div>
          <div style="background:var(--well);border:1px solid var(--line);border-radius:6px;padding:8px;text-align:center">
            <div style="font-size:11px;font-weight:700;margin-bottom:6px">${tr('Signed + Thumb Xerox','సంతకం + వేలిముద్ర జిరాక్స్')} ${(xImg||xMissing)?'✓':''}</div>
            ${xImg ? `<img src="${xImg}" alt="Signed Xerox" loading="lazy" decoding="async" style="max-width:100%;height:76px;object-fit:cover;border-radius:4px">` : xMissing ? `<div style="padding:16px 0;color:var(--ok);font-size:12px;font-weight:700">${tr('Uploaded ✓','అప్‌లోడ్ అయింది ✓')}<div class="mute" style="font-size:11px;font-weight:500">${tr('Loading preview...','ఫోటో లోడ్ అవుతోంది...')}</div></div>` : `<div class="mute" style="padding:20px 0">${tr('Not Uploaded','లేదు')}</div>`}
          </div>
          <div style="background:var(--well);border:1px solid var(--line);border-radius:6px;padding:8px;text-align:center">
            <div style="font-size:11px;font-weight:700;margin-bottom:6px">${tr('App Digital Sign','యాప్ సంతకం')} ${(sImg||sMissing)?'✓':''}</div>
            ${sImg ? `<img src="${sImg}" alt="Signature" loading="lazy" decoding="async" style="max-width:100%;height:76px;object-fit:contain;background:#FFFFFF;border-radius:4px">` : sMissing ? `<div style="padding:16px 0;color:var(--ok);font-size:12px;font-weight:700">${tr('Signed ✓','సంతకం ఉంది ✓')}<div class="mute" style="font-size:11px;font-weight:500">${tr('Loading preview...','ఫోటో లోడ్ అవుతోంది...')}</div></div>` : `<div class="mute" style="padding:20px 0">${tr('Not Signed','లేదు')}</div>`}
          </div>
        </div>
        ${isVerifiedLocked ? `<div class="mute" style="margin-top:10px;color:var(--ok) !important">✓ ${tr('Verified by Admin and permanently locked. Modifications are disabled.','అడ్మిన్ ద్వారా ధృవీకరించబడి శాశ్వతంగా లాక్ చేయబడింది.')}</div>` : ''}
        ${isSubmittedLocked ? `<div class="mute" style="margin-top:10px">${tr('All submitted documents are locked while waiting for Admin verification.','అడ్మిన్ ధృవీకరణ పూర్తయ్యే వరకు ఈ వివరాలు లాక్ చేయబడ్డాయి.')}</div>` : ''}
      </div>

      ${canSubmit ? `
        <div class="row">
          <button class="ghost" onclick="printAgreementDoc(mem('${m.id}'))">${tr('Print Agreement Xerox','జిరాక్స్ ప్రింట్')}</button>
          <button class="gold grow" onclick="kycM_client('${m.id}')">${tr('Sign & Upload Documents Now', 'ఇప్పుడే సంతకం & డాక్స్ అప్‌లోడ్ చేయండి')}</button>
        </div>
      ` : ''}
    </div>
  `;
};

function initKycSigPad() {
  const c = document.getElementById('kf_sig');
  if (!c) return;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.strokeStyle = '#141414';
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  window._kycSigDrawn = false;
  let drawing = false;
  const pt = e => {
    const r = c.getBoundingClientRect();
    const t = (e.touches && e.touches[0]) ? e.touches[0] : e;
    return { x: (t.clientX - r.left) * (c.width / r.width), y: (t.clientY - r.top) * (c.height / r.height) };
  };
  const start = e => { drawing = true; const p = pt(e); ctx.beginPath(); ctx.moveTo(p.x, p.y); window._kycSigDrawn = true; e.preventDefault(); };
  const move = e => { if (!drawing) return; const p = pt(e); ctx.lineTo(p.x, p.y); ctx.stroke(); e.preventDefault(); };
  const stop = () => { drawing = false; };
  c.addEventListener('mousedown', start); c.addEventListener('mousemove', move); window.addEventListener('mouseup', stop);
  c.addEventListener('touchstart', start, { passive: false }); c.addEventListener('touchmove', move, { passive: false }); window.addEventListener('touchend', stop);
}

function clearKycSigPad() {
  const c = document.getElementById('kf_sig');
  if (!c) return;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, c.width, c.height);
  window._kycSigDrawn = false;
}

function kycM_client(id) {
  const k = S.kyc[id] || {};
  if ((k.status === 'submitted' || k.status === 'verified') && !k.redo && !k.signRequested) {
    return toast(tr('Documents are verified or under review and locked. Contact Admin to unlock.','డాక్యుమెంట్లు లాక్ చేయబడ్డాయి. మార్పుల కోసం అడ్మిన్‌ను సంప్రదించండి.'));
  }
  const hasA = Boolean(k.aadharPhoto || k.photo || k.hasAadhar);
  const hasX = Boolean(k.xeroxPhoto || k.hasXerox);
  const hasS = Boolean(k.digSign || k.hasSign);

  openM(`
    <div style="border-bottom:2px solid var(--brass);padding-bottom:10px;margin-bottom:14px">
      <h3 style="margin:0">${tr('Sign Agreement & Upload KYC + Thumb Xerox', 'సంతకం, ఆధార్ ఫోటో & వేలిముద్ర జిరాక్స్ అప్‌లోడ్')}</h3>
      <p class="mute" style="margin:4px 0 0">${tr('Upload Aadhaar card photo, signed + thumb-stamped xerox copy, and draw your digital signature below.', 'ఆధార్ ఫోటో, సంతకం & వేలిముద్రతో కూడిన జిరాక్స్ ఫోటో మరియు క్రింది బాక్స్‌లో సంతకం చేయండి.')}</p>
    </div>

    <div style="background:var(--well);border:1px solid var(--line);border-left:4px solid var(--brass);border-radius:6px;padding:10px 12px;margin-bottom:12px;font-size:12.5px">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
        <span><b>${tr('Step 1:','దశ 1:')}</b> ${tr('Need a xerox paper to sign & put thumb impression?','జిరాక్స్ కాగితంపై సంతకం & వేలిముద్ర కోసం:')}</span>
        <button type="button" class="ghost" style="padding:5px 10px;font-size:12px" onclick="printAgreementDoc(mem('${id}'))">${tr('Print Agreement Xerox','అగ్రిమెంట్ జిరాక్స్ ప్రింట్')}</button>
      </div>
    </div>

    <label for="ka"><b>${tr('Residential address (House / Street / Village)', 'పూర్తి నివాస చిరునామా')}</b></label>
    <textarea id="ka" rows="2" placeholder="${tr('Enter complete residential address', 'పూర్తి చిరునామా నమోదు చేయండి')}">${esc(k.addr || '')}</textarea>

    <label for="kn" style="margin-top:10px"><b>${tr('Aadhaar number (12 digits)', '12 అంకెల ఆధార్ సంఖ్య')}</b></label>
    <input id="kn" maxlength="12" inputmode="numeric" placeholder="123456789012" value="${esc(k.aadhaar ? 'XXXXXXXX' + k.aadhaar : '')}">
    <small class="mute" style="display:block;margin-top:2px">${tr('Only the last 4 digits are saved permanently for privacy.', 'భద్రత కోసం చివరి 4 అంకెలు మాత్రమే నిల్వ చేయబడతాయి.')}</small>

    <label for="kf" style="margin-top:12px"><b>1. ${tr('Upload Aadhaar Card Photo *', 'ఆధార్ కార్డు ఫోటో అప్‌లోడ్ *')}</b></label>
    <input id="kf" type="file" accept="image/jpeg,image/png,image/webp">
    ${hasA ? `<small class="mute" style="display:block;margin-top:3px;color:var(--ok) !important">✓ ${tr('Aadhaar photo already uploaded. Choose file to replace.', 'ఆధార్ ఫోటో ఉంది. మార్చాలంటే కొత్త ఫోటో ఎంచుకోండి.')}</small>` : ''}

    <label for="kf_xerox" style="margin-top:12px"><b>2. ${tr('Upload Signed & Thumb-Stamped Xerox Copy Photo *', 'సంతకం & బొటనవేలి ముద్ర వేసిన జిరాక్స్ ఫోటో అప్‌లోడ్ *')}</b></label>
    <input id="kf_xerox" type="file" accept="image/jpeg,image/png,image/webp">
    ${hasX ? `<small class="mute" style="display:block;margin-top:3px;color:var(--ok) !important">✓ ${tr('Signed xerox already uploaded. Choose file to replace.', 'సంతకం జిరాక్స్ ఫోటో ఉంది. మార్చాలంటే కొత్తది ఎంచుకోండి.')}</small>` : ''}

    <div style="margin-top:12px">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px">
        <label style="margin:0"><b>3. ${tr('Draw Digital Signature Here *', 'ఇక్కడ డిజిటల్ సంతకం చేయండి *')}</b></label>
        <button type="button" class="ghost" style="padding:3px 10px;font-size:11px" onclick="clearKycSigPad()">${tr('Clear Sign','తుడిచివేయి')}</button>
      </div>
      <canvas id="kf_sig" width="420" height="110" style="width:100%;height:110px;background:#FFFFFF;border:1.5px solid var(--line-strong);border-radius:6px;touch-action:none;cursor:crosshair;display:block"></canvas>
      ${hasS ? `<small class="mute" style="display:block;margin-top:3px;color:var(--ok) !important">✓ ${tr('Previous digital signature saved. Draw again to update.', 'మునుపటి సంతకం సేవ్ అయి ఉంది. కొత్త సంతకం గీయవచ్చు.')}</small>` : `<small class="mute" style="display:block;margin-top:3px">${tr('Use your finger or mouse to sign inside the white box above.', 'పై తెల్ల బాక్స్ లోపల వేలు లేదా మౌస్‌తో సంతకం చేయండి.')}</small>`}
    </div>

    <label class="chk" style="margin-top:14px">
      <input type="checkbox" id="kc" ${k.addr ? 'checked' : ''}>
      <span>${tr('I confirm my Aadhaar, signed thumb-stamped xerox copy, and digital signature are authentic.', 'నా ఆధార్, సంతకం మరియు బొటనవేలి ముద్ర జిరాక్స్ వివరాలు నిజమైనవని ధృవీకరిస్తున్నాను.')}</span>
    </label>

    <div class="err" id="ke"></div>

    <div class="row" style="margin-top:14px">
      <button class="ghost" onclick="closeM()">${tr('Cancel', 'రద్దు')}</button>
      <button class="gold grow" onclick="saveKyc('${id}')">${tr('Submit & Lock for Admin Verify', 'సమర్పించి అడ్మిన్ ధృవీకరణకు పంపండి')}</button>
    </div>
  `);
  setTimeout(initKycSigPad, 20);
}

async function saveKyc(id) {
  const existingK = S.kyc[id] || {};
  const E = m => { if ($('#ke')) $('#ke').textContent = m; };
  if ((existingK.status === 'submitted' || existingK.status === 'verified') && !existingK.redo && !existingK.signRequested) {
    return E(tr('Documents are locked by Admin and cannot be modified.', 'డాక్యుమెంట్లు అడ్మిన్ ద్వారా లాక్ చేయబడ్డాయి.'));
  }

  const a = $('#ka').value.trim();
  let n = $('#kn').value.trim().replace(/\s+/g, '');
  const fAadhaar = $('#kf') && $('#kf').files[0];
  const fXerox = $('#kf_xerox') && $('#kf_xerox').files[0];

  if (!a) return E(tr('Enter your complete residential address', 'పూర్తి చిరునామా నమోదు చేయండి'));

  let last4 = existingK.aadhaar || '';
  if (/^\d{12}$/.test(n)) {
    last4 = n.slice(-4);
  } else if (/^X{8}\d{4}$/.test(n)) {
    last4 = n.slice(-4);
  } else if (!last4) {
    return E(tr('Enter a valid 12-digit Aadhaar number', 'సరైన 12 అంకెల ఆధార్ సంఖ్య నమోదు చేయండి'));
  }

  if (!fAadhaar && !(existingK.aadharPhoto || existingK.photo || existingK.hasAadhar)) {
    return E(tr('Upload your Aadhaar Card photo', 'ఆధార్ కార్డు ఫోటో అప్‌లోడ్ చేయండి'));
  }
  if (!fXerox && !(existingK.xeroxPhoto || existingK.hasXerox)) {
    return E(tr('Upload photo of Signed & Thumb-Stamped Xerox copy', 'సంతకం & వేలిముద్ర వేసిన జిరాక్స్ ఫోటో అప్‌లోడ్ చేయండి'));
  }

  const sigCanvas = document.getElementById('kf_sig');
  let digSign = existingK.digSign || '';
  if (window._kycSigDrawn && sigCanvas && typeof sigCanvas.toDataURL === 'function') {
    digSign = sigCanvas.toDataURL('image/png');
  } else if (!digSign && !existingK.hasSign) {
    return E(tr('Please draw your Digital Signature inside the white box', 'దయచేసి తెల్ల బాక్స్‌లో మీ డిజిటల్ సంతకం చేయండి'));
  }

  if (!$('#kc').checked) {
    return E(tr('Please accept the declaration to continue', 'కొనసాగడానికి సమ్మతి ఇవ్వండి'));
  }

  let aadharPhoto = existingK.aadharPhoto || existingK.photo || '';
  if (fAadhaar) {
    try {
      aadharPhoto = await compressProofImage(fAadhaar);
    } catch (x) {
      return E(tr('Use a JPG, PNG or WebP image for Aadhaar photo', 'ఆధార్ ఫోటో కోసం JPG, PNG లేదా WebP ఉపయోగించండి'));
    }
  }

  let xeroxPhoto = existingK.xeroxPhoto || '';
  if (fXerox) {
    try {
      xeroxPhoto = await compressProofImage(fXerox);
    } catch (x) {
      return E(tr('Use a JPG, PNG or WebP image for Signed Xerox photo', 'జిరాక్స్ ఫోటో కోసం JPG, PNG లేదా WebP ఉపయోగించండి'));
    }
  }

  S.kyc[id] = Object.assign({}, existingK, {
    addr: a,
    aadhaar: last4,
    photo: aadharPhoto,
    aadharPhoto,
    xeroxPhoto,
    digSign,
    consent: Date.now(),
    status: 'submitted',
    redo: false,
    signRequested: false,
    redoReason: '',
    locked: true
  });

  syncAndNotifyAdmin('kyc_upload', { mid: id, addr: a, aadhaar: last4 });
  closeM();
  chime();
  toast(tr('Aadhaar, Signed Xerox & Signature submitted! Pending Admin verification.', 'ఆధార్, సంతకం జిరాక్స్ & సంతకం సమర్పించబడ్డాయి! అడ్మిన్ ధృవీకరణలో ఉన్నాయి.'));
  draw();
}

function requestSignDocsM(id) {
  if (U.role !== 'a') return;
  const m = mem(id);
  if (!m) return;
  const k = S.kyc[id] || {};
  openM(`
    <div style="border-bottom:2px solid var(--brass);padding-bottom:10px;margin-bottom:14px">
      <h3 style="margin:0">${tr('Request Signature, Aadhaar & Thumb Xerox', 'సంతకం, ఆధార్ & వేలిముద్ర జిరాక్స్ అడగండి')}</h3>
      <p class="mute" style="margin:4px 0 0">${esc(nm(m))} · ${esc(m.phone)}</p>
    </div>
    <p class="mute" style="font-size:13px">${tr('This unlocks submission for the borrower and asks them to sign in app, upload Aadhaar photo, and upload a photo of signed + thumb-stamped agreement xerox. After you verify, it will be locked.', 'రుణగ్రహీత యాప్‌లో సంతకం, ఆధార్ ఫోటో మరియు సంతకం + వేలిముద్ర జిరాక్స్ అప్‌లోడ్ చేయడానికి ఇది అనుమతిస్తుంది.')}</p>
    <label for="ksn">${tr('Instruction Note for Borrower','రుణగ్రహీతకు సూచన')}</label>
    <input id="ksn" value="${esc(k.signNote || tr('Print agreement xerox, put signature & left thumb impression, sign in app, and upload clear photos of Aadhaar & signed xerox.', 'అగ్రిమెంట్ జిరాక్స్ తీసి సంతకం మరియు బొటనవేలి ముద్ర వేసి, ఆధార్ & జిరాక్స్ ఫోటోలు అప్‌లోడ్ చేయండి.'))}">
    <div class="row" style="margin-top:16px">
      <button class="ghost" onclick="closeM()">${tr('Cancel','రద్దు')}</button>
      <button class="gold grow" onclick="confirmRequestSignDocs('${id}')">${tr('Send Sign & Upload Request','సంతకం అభ్యర్థన పంపండి')}</button>
    </div>
  `);
}

function confirmRequestSignDocs(id) {
  if (U.role !== 'a') return;
  const msg = ($('#ksn') ? $('#ksn').value.trim() : '') || tr('Please sign in app and upload Aadhaar + signed thumb-stamped xerox photo.', 'దయచేసి యాప్‌లో సంతకం చేసి ఆధార్ & వేలిముద్ర జిరాక్స్ ఫోటో అప్‌లోడ్ చేయండి.');
  const prev = S.kyc[id] || {};
  S.kyc[id] = Object.assign({}, prev, {
    signRequested: true,
    signNote: msg,
    redo: true,
    locked: false,
    reqTs: Date.now(),
    status: prev.status === 'verified' ? 'submitted' : (prev.status || 'requested')
  });
  note(id, 'Action Required: Please sign and upload your Aadhaar photo & signed thumb-stamped xerox.', 'అడ్మిన్ సూచన: దయచేసి సంతకం చేసి ఆధార్ ఫోటో మరియు బొటనవేలి ముద్ర జిరాక్స్ అప్‌లోడ్ చేయండి.');
  save();
  closeM();
  toast(tr('Signature & Document upload requested from borrower', 'రుణగ్రహీతకు సంతకం & డాక్యుమెంట్ అభ్యర్థన పంపబడింది'));
  draw();
}

function kycReuploadPrompt(id) {
  if (U.role !== 'a') return;
  const m = mem(id);
  openM(`
    <h3>${tr('Request Document Re-Upload', 'మళ్లీ అప్‌లోడ్ కోరండి')} · ${esc(nm(m))}</h3>
    <label for="krr">${tr('Reason / What needs fixing','కారణం / ఏది మార్చాలి')}</label>
    <input id="krr" placeholder="${tr('e.g. Thumb impression unclear or Aadhaar photo blurry','ఉదా: బొటనవేలి ముద్ర స్పష్టంగా లేదు లేదా ఆధార్ అస్పష్టంగా ఉంది')}">
    <div class="row" style="margin-top:14px">
      <button class="ghost" onclick="closeM()">${tr('Cancel','రద్దు')}</button>
      <button class="bad grow" onclick="kycR('${id}','redo', ($('#krr')?$('#krr').value.trim():''))">${tr('Unlock & Request Re-Upload','అన్‌లాక్ చేసి మళ్లీ అడగండి')}</button>
    </div>
  `);
}

const _kycMediaFetching = {};
const _kycMediaAttempted = {};
function queueKycMediaLoad(id) {
  if (!id || _kycMediaFetching[id] || _kycMediaAttempted[id] || typeof safeFetch !== 'function') return;
  _kycMediaAttempted[id] = true;
  Promise.resolve().then(() => ensureKycMedia(id)).then((updated) => {
    if (updated && (updated.aadharPhoto || updated.photo || updated.xeroxPhoto || updated.digSign)) {
      if (typeof window !== 'undefined' && typeof draw === 'function' && window.cTab === 'agreement') {
        draw();
      }
    }
  }).catch(() => {});
}

async function ensureKycMedia(id) {
  const k = S.kyc && S.kyc[id];
  if (!k || typeof safeFetch !== 'function') return k;
  const needsMedia = (k.hasAadhar && !(k.aadharPhoto || k.photo)) || (k.hasXerox && !k.xeroxPhoto) || (k.hasSign && !k.digSign);
  if (!needsMedia) return k;
  if (_kycMediaFetching[id]) return _kycMediaFetching[id];
  _kycMediaFetching[id] = (async () => {
    try {
      const auth = getApiAuthPayload();
      const qs = new URLSearchParams({ media: 'kyc', mid: id });
      const hdrs = getStaffHeaders({});
      if (auth._auth) {
        qs.set('custToken', auth._auth.custToken || '');
        qs.set('phone', auth._auth.phone || '');
      }
      const res = await safeFetch('/api/db?' + qs.toString(), { cache: 'no-store', credentials: 'same-origin', headers: hdrs });
      if (res && res.ok) {
        const d = await safeJson(res);
        if (d && d.kyc) {
          S.kyc[id] = Object.assign({}, k, d.kyc);
          try {
            if (typeof U !== 'undefined' && U.role === 'c') {
              if (!isDemoPreviewSession()) localStorage.setItem('g_cust_db', JSON.stringify(S));
            } else localStorage.setItem('g_db', JSON.stringify(S));
          } catch (e) {}
        }
      }
    } catch (e) {}
    delete _kycMediaFetching[id];
    return S.kyc[id];
  })();
  return _kycMediaFetching[id];
}

async function ensureProofImg(id) {
  const p = (S.proofs || []).find(x => x && x.id === id);
  if (!p) return '';
  if (p.img || typeof safeFetch !== 'function') return p.img || '';
  try {
    const auth = getApiAuthPayload();
    const qs = new URLSearchParams({ media: 'proof', id });
    const hdrs = getStaffHeaders({});
    if (auth._auth) {
      qs.set('custToken', auth._auth.custToken || '');
      qs.set('phone', auth._auth.phone || '');
    }
    const res = await safeFetch('/api/db?' + qs.toString(), { cache: 'no-store', credentials: 'same-origin', headers: hdrs });
    if (res && res.ok) {
      const d = await safeJson(res);
      if (d && d.img) p.img = d.img;
    }
  } catch (e) {}
  return p.img || '';
}

async function kycM(id) {
  if (U.role !== 'a') return;
  const m = mem(id);
  if (!m) return toast(tr('Member not found', 'సభ్యుడు కనుగొనబడలేదు'));
  const k = await ensureKycMedia(id);
  const aImg = k ? safeMediaUrl(k.aadharPhoto || k.photo || '') : '';
  const xImg = k ? safeMediaUrl(k.xeroxPhoto || '') : '';
  const sImg = k ? safeMediaUrl(k.digSign || '') : '';
  const isVerifiedLocked = Boolean(k && k.status === 'verified' && !k.redo);
  const v = vil(m.vid);
  const profileRows = [
    [tr('Mobile','మొబైల్'), m.phone || '-'],
    [tr('Date of Birth (DOB)','పుట్టిన తేదీ (DOB)'), m.dob || '-'],
    [tr('Email','ఈమెయిల్'), m.email || '-'],
    [tr('Village','గ్రామం'), vl(v) || '-'],
    [tr('Occupation & Income','వృత్తి & ఆదాయం'), `${m.occupation || '-'}${m.income ? ' (' + inr(m.income) + '/mo)' : ''}`],
    [tr('Address','చిరునామా'), (k && k.addr) || m.address || '-'],
    ['Aadhaar', 'XXXX-XXXX-' + ((k && k.aadhaar) || m.aadhaarLast4 || 'XXXX')]
  ];

  openM(`
    <h3>${esc(nm(m))} · ${tr('KYC & Customer Details','KYC & కస్టమర్ వివరాలు')}</h3>
    <div style="background:var(--well);border:1px solid var(--line);border-radius:8px;padding:10px 12px;margin:10px 0">
      ${profileRows.map(x => `<div class="item"><span class="mute">${x[0]}</span><b>${esc(x[1])}</b></div>`).join('')}
    </div>
    ${k ? `
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,170px),1fr));gap:10px;margin:12px 0">
        <div style="background:var(--well);border:1px solid var(--line);border-radius:6px;padding:8px;text-align:center">
          <div style="font-size:11px;font-weight:700;margin-bottom:6px">${tr('Aadhaar Photo','ఆధార్ ఫోటో')}</div>
          ${aImg ? `<img src="${aImg}" alt="Aadhaar" style="max-width:100%;max-height:220px;object-fit:contain;border-radius:4px">` : `<div class="mute" style="padding:24px 0">${tr('Not uploaded','లేదు')}</div>`}
        </div>
        <div style="background:var(--well);border:1px solid var(--line);border-radius:6px;padding:8px;text-align:center">
          <div style="font-size:11px;font-weight:700;margin-bottom:6px">${tr('Signed + Thumb Xerox','సంతకం + వేలిముద్ర జిరాక్స్')}</div>
          ${xImg ? `<img src="${xImg}" alt="Signed Xerox" style="max-width:100%;max-height:220px;object-fit:contain;border-radius:4px">` : `<div class="mute" style="padding:24px 0">${tr('Not uploaded','లేదు')}</div>`}
        </div>
        <div style="background:var(--well);border:1px solid var(--line);border-radius:6px;padding:8px;text-align:center">
          <div style="font-size:11px;font-weight:700;margin-bottom:6px">${tr('Digital Signature','డిజిటల్ సంతకం')}</div>
          ${sImg ? `<img src="${sImg}" alt="Signature" style="max-width:100%;max-height:110px;object-fit:contain;background:#FFFFFF;border-radius:4px">` : `<div class="mute" style="padding:24px 0">${tr('Not signed','లేదు')}</div>`}
        </div>
      </div>
      ${[
        [tr('KYC Submitted Date','సమర్పణ తేదీ'), k.consent ? new Date(k.consent).toLocaleString('en-IN') : '-'],
        [tr('Status','స్థితి'), isVerifiedLocked ? tr('Verified & Permanently Locked','ధృవీకరించబడింది & లాక్') : k.redo ? tr('Sign / Re-Upload Requested','సంతకం / మళ్లీ అప్‌లోడ్ కోరబడింది') : tr('Submitted · Pending Verify','పరిశీలనలో ఉంది')]
      ].map(x => `<div class="item"><span class="mute">${x[0]}</span><b>${esc(x[1])}</b></div>`).join('')}
      <div class="row" style="margin-top:14px">
        <button class="ghost" onclick="closeM()">${tr('Close','మూసివేయి')}</button>
        <button class="ghost" onclick="kycReuploadPrompt('${id}')">${tr('Request Re-Upload','మళ్లీ అడుగు')}</button>
        ${!isVerifiedLocked ? `<button class="gold grow" onclick="kycR('${id}','verified')">${tr('Verify & Lock Permanently','ధృవీకరించి శాశ్వతంగా లాక్ చేయండి')}</button>` : `<button class="ghost" onclick="requestSignDocsM('${id}')">${tr('Unlock / Request New Sign','అన్‌లాక్ / కొత్త సంతకం')}</button>`}
      </div>
    ` : `
      <p class="mute">${tr('The borrower has not uploaded Aadhaar or Signed Xerox KYC photos yet.','రుణగ్రహీత ఇంకా KYC ఫోటోలు అప్‌లోడ్ చేయలేదు.')}</p>
      <div class="row" style="margin-top:12px">
        <button class="ghost" onclick="closeM()">${tr('Close','మూసివేయి')}</button>
        <button class="gold grow" onclick="requestSignDocsM('${id}')">${tr('Request Sign & Upload Docs','సంతకం & డాక్స్ అడగండి')}</button>
      </div>
    `}
  `);
}

async function viewCustomerDetailsM(id) {
  if (!isStaff()) return;
  const m = mem(id);
  if (!m) return toast(tr('Member not found', 'సభ్యుడు కనుగొనబడలేదు'));
  const k = (U.role === 'a') ? await ensureKycMedia(id) : (S.kyc && S.kyc[id]);
  const v = vil(m.vid);
  const d = due(m), p = paidOf(m), l = loanOf(m), ts = borrowerTrustScore(m);
  const lf = computeLateFeeClient(m);
  const uSt = getMemberQuarterlyUrgencyStatus(id);
  const gInfo = m.guarantor && m.guarantor.name ? `${m.guarantor.name} (${m.guarantor.relation || 'Co-Borrower'}) · ${m.guarantor.phone || '-'}` : tr('Not linked yet','ఇంకా జతచేయలేదు');
  const kHist = Array.isArray((S.kycHistory || {})[id]) ? (S.kycHistory || {})[id] : [];
  const gHist = getGuarantorHistoryList(id);
  const restLock = getActiveLoanRestructureLock(m);
  const restHist = (S.restructureReqs || []).filter(r => r && r.mid === id);
  const aImg = k ? safeMediaUrl(k.aadharPhoto || k.photo || '') : '';
  const xImg = k ? safeMediaUrl(k.xeroxPhoto || '') : '';
  const sImg = k ? safeMediaUrl(k.digSign || '') : '';
  const cfRows = (S.customFields || []).filter(f => f && m.customData && m.customData[f.id] !== undefined && m.customData[f.id] !== '')
    .map(f => [tr(f.label, f.te || f.label), String(m.customData[f.id])]);
  const rows = [
    ['Khata ID', '#' + String(m.id || '').toUpperCase()],
    [tr('Full Name (EN / TE)','పూర్తి పేరు'), `${m.name || '-'}${m.te ? ' / ' + m.te : ''}`],
    [tr('Mobile Number','మొబైల్ నంబర్'), m.phone || '-'],
    [tr('Date of Birth (DOB)','పుట్టిన తేదీ (DOB)'), m.dob || tr('Not recorded','నమోదు కాలేదు')],
    [tr('Email Address','ఈమెయిల్'), m.email || '-'],
    [tr('Village & Visit Day','గ్రామం & రోజు'), `${vl(v)} (${day(v.day)})`],
    [tr('Occupation','వృత్తి'), m.occupation || '-'],
    [tr('Monthly Income','నెలవారీ ఆదాయం'), m.income ? inr(m.income) : '-'],
    [tr('Residential Address','చిరునామా'), m.address || (k && k.addr) || '-'],
    ['Aadhaar Last 4', 'XXXX-XXXX-' + (m.aadhaarLast4 || (k && k.aadhaar) || 'XXXX')],
    [tr('Trust Score & Limit','ట్రస్ట్ స్కోర్ & పరిమితి'), `${ts.score}/900 (${ts.tier}) · ${inr(ts.limit)}`],
    [tr('Active Loan Balance','ప్రస్తుత రుణ బకాయి'), `${inr(d)} left (${inr(p)} paid / ${inr(l.repay)} repayable)`],
    [tr('Restructure & Due End Date','రీస్ట్రక్చర్ & ముగింపు తేదీ'), restLock.activeLoan ? `${restLock.isLocked ? 'Locked (1/1 Used)' : (restLock.pendingReq ? 'Pending Review' : 'Eligible (0/1)')} · End: ${restLock.endDate || '-'}${restLock.holidayUntilDate ? ' · Holiday Till: ' + restLock.holidayUntilDate : ''}` : tr('No active loan','యాక్టివ్ రుణం లేదు')],
    [tr('Late Fee Status','ఆలస్యపు రుసుము'), lf.isHolidayPaused ? tr(`Holiday Paused until ${lf.holidayUntilDate} · ₹0 Fee ✓`, `వాయిదా విరామం ${lf.holidayUntilDate} వరకు · ₹0 ✓`) : lf.lateFee > 0 ? `${inr(lf.lateFee)} (${lf.overdueWeeks}w overdue)` : tr('None / On Schedule ✓','సమయానికి చెల్లింపు ✓')],
    [tr('Guarantor / Co-Borrower','హామీదారు / సహ-రుణగ్రహీత'), `${gInfo}${gHist.length ? ` (${gHist.length} saved)` : ''}`],
    [tr('Quarterly Urgency Slot','త్రైమాసిక అత్యవసర అవకాశం'), `${uSt.qInfo.key}: ${uSt.eligible ? tr('Available (1/1)','అందుబాటులో ఉంది') : tr('Used on ','వాడబడింది: ') + (uSt.usedReq ? uSt.usedReq.d : '-')}`],
    [tr('Security & Activation','భద్రత & యాక్టివేషన్'), `${m.activated ? 'Activated ✓' : 'Not Activated'} · ${m.deviceLock ? 'Device Locked' : 'Unlocked'} · PIN ${(m.pass || m.hasPass) ? 'Set ✓' : 'Not Set'}`],
    ...cfRows
  ];
  openM(`
    <div style="border-bottom:2px solid var(--brass);padding-bottom:10px;margin-bottom:12px">
      <span class="chip ok">${tr('FULL CUSTOMER DOSSIER & KYC RECORD','పూర్తి కస్టమర్ & KYC రికార్డ్')}</span>
      <h3 style="margin:8px 0 2px">${esc(nm(m))}</h3>
      <p class="mute" style="margin:0">${esc(m.phone)} · ${esc(vl(v))} · DOB: <b>${esc(m.dob || 'Not Set')}</b></p>
    </div>
    <div style="background:var(--well);border:1px solid var(--line);border-radius:8px;padding:10px 12px;max-height:300px;overflow:auto">
      ${rows.map(x => `<div class="item"><span class="mute">${esc(x[0])}</span><b style="text-align:right">${esc(x[1])}</b></div>`).join('')}
    </div>
    <div style="margin-top:12px">
      <b style="font-size:13px">${tr('KYC & Signed Document Records','KYC & సంతకం చేసిన పత్రాలు')}</b>
      ${k ? `
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,150px),1fr));gap:8px;margin-top:8px">
          <div style="background:var(--well);border:1px solid var(--line);border-radius:6px;padding:6px;text-align:center">
            <div style="font-size:11px;font-weight:700">${tr('Aadhaar','ఆధార్')}</div>
            ${aImg ? `<img src="${aImg}" alt="Aadhaar" loading="lazy" decoding="async" style="max-width:100%;max-height:140px;object-fit:contain;margin-top:4px">` : k.hasAadhar ? `<div style="padding:14px 0;font-size:11px;color:var(--ok);font-weight:700">${tr('Uploaded ✓','అప్‌లోడ్ అయింది ✓')}</div>` : `<div class="mute" style="padding:14px 0;font-size:11px">${tr('Not uploaded','లేదు')}</div>`}
          </div>
          <div style="background:var(--well);border:1px solid var(--line);border-radius:6px;padding:6px;text-align:center">
            <div style="font-size:11px;font-weight:700">${tr('Signed Xerox','సంతకం జిరాక్స్')}</div>
            ${xImg ? `<img src="${xImg}" alt="Signed Xerox" loading="lazy" decoding="async" style="max-width:100%;max-height:140px;object-fit:contain;margin-top:4px">` : k.hasXerox ? `<div style="padding:14px 0;font-size:11px;color:var(--ok);font-weight:700">${tr('Uploaded ✓','అప్‌లోడ్ అయింది ✓')}</div>` : `<div class="mute" style="padding:14px 0;font-size:11px">${tr('Not uploaded','లేదు')}</div>`}
          </div>
          <div style="background:var(--well);border:1px solid var(--line);border-radius:6px;padding:6px;text-align:center">
            <div style="font-size:11px;font-weight:700">${tr('Digital Sign','డిజిటల్ సంతకం')}</div>
            ${sImg ? `<img src="${sImg}" alt="Signature" loading="lazy" decoding="async" style="max-width:100%;max-height:90px;object-fit:contain;background:#FFF;margin-top:4px">` : k.hasSign ? `<div style="padding:14px 0;font-size:11px;color:var(--ok);font-weight:700">${tr('Signed ✓','సంతకం ఉంది ✓')}</div>` : `<div class="mute" style="padding:14px 0;font-size:11px">${tr('Not signed','లేదు')}</div>`}
          </div>
        </div>
      ` : `<p class="mute" style="margin:6px 0 0;font-size:12.5px">${tr('No Aadhaar or Xerox KYC photos uploaded by this customer yet.','ఈ కస్టమర్ ఇంకా KYC ఫోటోలు అప్‌లోడ్ చేయలేదు.')}</p>`}
      ${kHist.length ? `<div style="margin-top:10px;background:var(--well);border:1px solid var(--line);border-radius:6px;padding:8px 10px"><b style="font-size:11.5px;color:var(--brass)">${tr('Document Version History (Audit Trail)','డాక్యుమెంట్ వెర్షన్ చరిత్ర')} (${kHist.length})</b>${kHist.slice(-5).reverse().map(hv => `<div class="mute" style="font-size:11px;margin-top:3px"><b>v${hv.version}</b> · ${esc(String(hv.status||'').toUpperCase())} · ${esc(hv.d||'-')} · Aadhaar XXXX-${esc(hv.aadhaar||'XXXX')} ${hv.reason?'('+esc(hv.reason)+')':''}</div>`).join('')}</div>` : ''}
      ${gHist.length ? `<div style="margin-top:10px;background:var(--well);border:1px solid var(--ok-border);border-radius:6px;padding:8px 10px"><b style="font-size:11.5px;color:var(--ok)">${tr('Co-Borrower / Guarantor History (Saved Audit Log)','సహ-రుణగ్రహీత / హామీదారు చరిత్ర')} (${gHist.length})</b>${gHist.slice().reverse().map((gh, idx) => `<div class="mute" style="font-size:11px;margin-top:4px"><b>v${gh.version || (gHist.length - idx)}</b> · <b>${esc(gh.name || '-')}</b> (${esc(gh.relation || 'Co-Borrower')}) · ${esc(gh.phone || '-')}${gh.address ? ' · ' + esc(gh.address) : ''}${gh.loanAmt ? ' · Loan: ' + inr(gh.loanAmt) : ''} · ${esc(gh.d || '-')} ${gh.updatedBy ? '· by ' + esc(gh.updatedBy) : ''}</div>`).join('')}</div>` : ''}
      ${restHist.length ? `<div style="margin-top:10px;background:var(--well);border:1px solid var(--line);border-radius:6px;padding:8px 10px"><b style="font-size:11.5px;color:var(--warn)">${tr('Loan Restructure History','రుణ పొడిగింపు చరిత్ర')} (${restHist.length})</b>${restHist.slice().reverse().map(rh => `<div class="mute" style="font-size:11px;margin-top:3px"><b>${esc(String(rh.status||'pending').toUpperCase())}</b> · +${Number(rh.extraWeeks||0)}w (${inr(rh.appliedInst||rh.requestedInst||0)}/wk) · ${rh.newEndDate ? 'End: ' + esc(rh.newEndDate) : esc(rh.d||'-')}${rh.holidayUntilDate ? ' · Holiday: ' + esc(rh.holidayUntilDate) : ''} · ${esc(rh.reason||'')}</div>`).join('')}</div>` : ''}
    </div>
    <div class="row" style="margin-top:14px">
      <button class="ghost" onclick="closeM();editMM('${m.id}')">${tr('Edit Profile & DOB','ప్రొఫైల్ & DOB సవరించు')}</button>
      <button class="ghost" onclick="closeM();openGuarantorM('${m.id}')">${tr('Guarantor / Co-Signer','హామీదారు వివరాలు')}</button>
      ${U.role === 'a' ? `<button class="gold" onclick="closeM();kycM('${m.id}')">${tr('Manage KYC Lock','KYC లాక్ నిర్వహించు')}</button>` : ''}
      <button class="ghost grow" onclick="closeM()">${tr('Close','మూసివేయి')}</button>
    </div>
  `);
}

function kycR(id, act, reason) {
  if (U.role !== 'a') return;
  if (!takeActionLock('kyc_' + id)) return;
  const k = S.kyc[id];
  if (!k) return;
  const m = mem(id);
  const now = Date.now();
  if (act === 'verified') {
    k.status = 'verified';
    k.redo = false;
    k.signRequested = false;
    k.redoReason = '';
    k.locked = true;
    k.verifiedAt = now;
    k.updatedAt = now;
    if (m) { m.agreement = Object.assign({}, m.agreement || {}, { signed: true, locked: true, verifiedAt: now }); m.updatedAt = now; }
    S.kycHistory = S.kycHistory || {};
    S.kycHistory[id] = Array.isArray(S.kycHistory[id]) ? S.kycHistory[id] : [];
    S.kycHistory[id].push({ id: uid(), version: S.kycHistory[id].length + 1, status: 'verified', aadhaar: k.aadhaar || '', addr: k.addr || '', hasAadhar: Boolean(k.aadharPhoto || k.hasAadhar), hasXerox: Boolean(k.xeroxPhoto || k.hasXerox), hasSign: Boolean(k.digSign || k.hasSign), d: ist(), ts: now });
    note(id, 'Your Aadhaar, Signed Thumb Xerox & KYC are verified and permanently locked.', 'మీ ఆధార్, సంతకం మరియు బొటనవేలి ముద్ర జిరాక్స్ ధృవీకరించబడి లాక్ చేయబడ్డాయి.');
    toast(tr('Verified and permanently locked!', 'ధృవీకరించబడింది & శాశ్వతంగా లాక్ చేయబడింది!'));
  } else {
    k.redo = true;
    k.locked = false;
    k.signRequested = true;
    k.redoReason = reason || '';
    k.status = 'submitted';
    k.updatedAt = now;
    S.kycHistory = S.kycHistory || {};
    S.kycHistory[id] = Array.isArray(S.kycHistory[id]) ? S.kycHistory[id] : [];
    S.kycHistory[id].push({ id: uid(), version: S.kycHistory[id].length + 1, status: 'reupload_requested', aadhaar: k.aadhaar || '', reason: reason || '', d: ist(), ts: now });
    note(id, 'Please update & re-upload your Aadhaar / Signed Thumb Xerox' + (reason ? ': ' + reason : '.'), 'దయచేసి మీ ఆధార్ / సంతకం జిరాక్స్ మళ్లీ అప్‌లోడ్ చేయండి' + (reason ? ': ' + reason : '.'));
    toast(tr('Re-upload requested from borrower', 'మళ్లీ అప్‌లోడ్ కోరబడింది'));
  }
  save({ immediate: true });
  closeM();
  draw();
}

/* ---------- Guarantor (#6), Loan Calculator (#5/#19), Restructuring (#7), FD/RD Deposits & Certificates (#12) ---------- */
function openGuarantorM(mid) {
  const m = mem(mid);
  if (!m) return;
  const g = m.guarantor || {};
  const gHist = getGuarantorHistoryList(mid);
  openM(`
    <span class="chip ok">${tr('GUARANTOR / CO-BORROWER RECORD','హామీదారు / సహ-రుణగ్రహీత వివరాలు')}</span>
    <h3 style="margin:8px 0 4px">${esc(nm(m))}</h3>
    <p class="mute" style="font-size:12.5px;margin-bottom:10px">${tr('Record co-signer / family guarantor contact details. Every saved entry is archived permanently in Co-Borrower History.','భద్రత కోసం హామీదారు పేరు, ఫోన్ నంబర్ మరియు సంబంధాన్ని నమోదు చేయండి. ప్రతి రికార్డు చరిత్రలో భద్రపరచబడుతుంది.')}</p>
    <label for="gr_name">${tr('Co-Borrower / Guarantor Full Name *','హామీదారు పూర్తి పేరు *')}</label>
    <input id="gr_name" value="${esc(g.name || '')}" placeholder="e.g. Srinivas Rao">
    <label for="gr_phone">${tr('Co-Borrower 10-Digit Mobile *','హామీదారు మొబైల్ నంబర్ *')}</label>
    <input id="gr_phone" maxlength="10" inputmode="numeric" value="${esc(g.phone || '')}" placeholder="10-digit mobile">
    <label for="gr_rel">${tr('Relationship','సంబంధం')}</label>
    <input id="gr_rel" value="${esc(g.relation || '')}" placeholder="Spouse / Brother / Business Partner">
    <label for="gr_addr">${tr('Village / Address','హామీదారు చిరునామా')}</label>
    <input id="gr_addr" value="${esc(g.address || '')}" placeholder="Village & house address">
    <label for="gr_asset">${tr('Surety / Asset / Aadhaar Last-4 (Optional)','ఆస్తి / ఆధార్ చివరి 4 అంకెలు (ఐచ్ఛికం)')}</label>
    <input id="gr_asset" value="${esc(g.asset || g.idNo || '')}" placeholder="e.g. Agricultural Land / House / XXXX-1234">
    ${gHist.length ? `<div style="margin-top:10px;background:var(--well);border:1px solid var(--line);border-radius:6px;padding:8px 10px;max-height:110px;overflow:auto"><b style="font-size:11.5px;color:var(--ok)">${tr('Saved Co-Borrower History','సేవ్ చేసిన హామీదారుల చరిత్ర')} (${gHist.length})</b>${gHist.slice().reverse().map((gh, idx) => `<div class="mute" style="font-size:11px;margin-top:3px"><b>v${gh.version || (gHist.length - idx)}</b> · ${esc(gh.name || '-')} (${esc(gh.relation || 'Co-Borrower')}) · ${esc(gh.phone || '-')}${gh.loanAmt ? ' · ' + inr(gh.loanAmt) : ''} · ${esc(gh.d || '-')}</div>`).join('')}</div>` : ''}
    <div class="err" id="gr_err"></div>
    <div class="row" style="margin-top:12px">
      <button type="button" class="ghost" onclick="closeM()">${tr('Cancel','రద్దు')}</button>
      <button type="button" id="gr_save_btn" class="gold grow" onclick="saveGuarantor('${esc(m.id)}')">${tr('Save Co-Borrower & History ✓','హామీదారు వివరాలు సేవ్ చేయండి ✓')}</button>
    </div>
  `);
}
async function saveGuarantor(mid) {
  const name = ($('#gr_name')?.value || '').trim();
  const phone = ($('#gr_phone')?.value || '').trim().replace(/\D/g, '').slice(-10);
  const relation = ($('#gr_rel')?.value || '').trim();
  const address = ($('#gr_addr')?.value || '').trim();
  const asset = ($('#gr_asset')?.value || '').trim();
  const errEl = $('#gr_err');
  if (errEl) errEl.textContent = '';
  if (name.length < 2) { if (errEl) errEl.textContent = tr('Enter co-borrower / guarantor name', 'హామీదారు పేరు నమోదు చేయండి'); return; }
  if (!/^[6-9]\d{9}$/.test(phone)) { if (errEl) errEl.textContent = tr('Enter valid 10-digit mobile number', 'సరైన 10 అంకెల మొబైల్ నమోదు చేయండి'); return; }
  const guarantor = { name, phone, relation: relation || 'Co-Borrower', address, asset, updatedAt: Date.now() };
  const m = mem(mid);
  const c = m ? loanCycle(m) : null;
  if (typeof fetch === 'function') {
    try {
      const btn = $('#gr_save_btn'); if (btn) btn.disabled = true;
      const auth = getApiAuthPayload();
      const body = Object.assign({ action: 'save_guarantor', mid, guarantor }, auth);
      const res = await safeFetch('/api/db', { method: 'POST', credentials: 'same-origin', headers: getStaffHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify(body) });
      const out = res ? await res.json().catch(() => null) : null;
      if (!res || !res.ok || !out || !out.ok) {
        if (errEl) errEl.textContent = (out && out.error) || tr('Could not save co-borrower / guarantor', 'సేవ్ కాలేదు');
        if (btn) btn.disabled = false;
        return;
      }
      if (m) { m.guarantor = out.guarantor || guarantor; m.updatedAt = Date.now(); }
      S.guarantorHistory = (S.guarantorHistory && typeof S.guarantorHistory === 'object') ? S.guarantorHistory : {};
      if (Array.isArray(out.guarantorHistory)) {
        S.guarantorHistory[mid] = out.guarantorHistory;
      } else {
        const curH = Array.isArray(S.guarantorHistory[mid]) ? S.guarantorHistory[mid] : [];
        curH.push(Object.assign({ version: curH.length + 1, loanId: (c && c.activeLoan && c.activeLoan.id) || '', loanAmt: c ? Number(c.amt || 0) : 0, d: ist(), ts: Date.now() }, (out.guarantor || guarantor)));
        S.guarantorHistory[mid] = curH;
      }
      if (out._rev) S._rev = Number(out._rev);
      if (typeof window !== 'undefined') {
        window.__lastLocalMutationTs = Date.now();
        window.__localMutSeq = (window.__localMutSeq || 0) + 1;
        window.__lastDbEtag = '';
      }
      if (!isStaff() && !S.isDemoAccount && !S.isReadOnlyDemo) {
        try { localStorage.setItem('g_cust_db', JSON.stringify(S)); } catch (e) {}
      }
    } catch (e) {
      if (errEl) errEl.textContent = tr('Network error — please retry', 'నెట్‌వర్క్ లోపం');
      const btn = $('#gr_save_btn'); if (btn) btn.disabled = false;
      return;
    }
  } else {
    if (m) { m.guarantor = guarantor; m.updatedAt = Date.now(); }
    S.guarantorHistory = (S.guarantorHistory && typeof S.guarantorHistory === 'object') ? S.guarantorHistory : {};
    const curH = Array.isArray(S.guarantorHistory[mid]) ? S.guarantorHistory[mid] : [];
    curH.push(Object.assign({ version: curH.length + 1, loanId: (c && c.activeLoan && c.activeLoan.id) || '', loanAmt: c ? Number(c.amt || 0) : 0, d: ist(), ts: Date.now() }, guarantor));
    S.guarantorHistory[mid] = curH;
    if (!isDemoPreviewSession()) save({ immediate: true });
  }
  closeM();
  toast(tr('Co-Borrower details & history saved ✓', 'హామీదారు వివరాలు & చరిత్ర సేవ్ అయ్యాయి ✓'));
  draw();
}

function updateClientCalcM(mid) {
  const m = mem(mid) || (U.role === 'c' ? S.members[0] : null);
  const rawAmt = Number($('#cc_amt')?.value || 0);
  const rawWks = Number($('#cc_wks')?.value || 20);
  const a = Number.isFinite(rawAmt) ? Math.max(0, rawAmt) : 0;
  const w = Number.isFinite(rawWks) && rawWks >= 1 ? Math.max(4, Math.min(52, Math.round(rawWks))) : 20;
  const o = calcDynamicLoanOfferClient(m, a, w);
  const effPct = a > 0 ? Math.round((o.interestAmt / a) * 1000) / 10 : o.flatFeePct;
  const repEl = $('#cc_rep'), wkEl = $('#cc_wk'), intEl = $('#cc_int');
  if (wkEl) wkEl.textContent = inr(o.weekly) + ' / wk';
  if (repEl) repEl.textContent = inr(o.repay);
  if (intEl) intEl.textContent = inr(o.interestAmt) + ` (${effPct}%${w !== 20 ? ` for ${w} wks` : ''})`;
}
function openClientCalculatorM(mid) {
  const m = mem(mid) || (U.role === 'c' ? S.members[0] : null);
  const ts = m ? borrowerTrustScore(m) : { score: 650, tier: 'Silver', limit: 15000 };
  const initAmt = Math.min(ts.limit || 20000, 10000);
  const initWks = 20;
  const off = calcDynamicLoanOfferClient(m, initAmt, initWks);
  openM(`
    <span class="chip ok">${tr('TRUST-TIER LOAN CALCULATOR · BORROWER YIELD PROTECTION','ట్రస్ట్-ఆధారిత రుణ క్యాలిక్యులేటర్')}</span>
    <h3 style="margin:8px 0 4px">${tr('Plan Your Weekly Installments & Tier Rate','మీ వారపు వాయిదా మరియు ట్రస్ట్ వడ్డీ ప్లానర్')}</h3>
    <p class="mute" style="font-size:12.5px;margin-bottom:10px">${tr('Your Trust Score determines your Dynamic Tier fee (16%-20%). Higher Trust = Lower borrower cost, while keeping borrower rates strictly higher than FD/RD returns (7.0%-8.5% p.a.).','మీ ట్రస్ట్ స్కోర్ ఆధారంగా తక్కువ రుసుము (16%-20%) పొందండి.')}</p>
    <div style="background:var(--well);border:1px solid var(--line);border-radius:8px;padding:12px;margin-bottom:12px">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px">
        <span><b>${tr('Your Tier','మీ స్థాయి')}:</b> <span class="chip ok">${esc(off.tierName)} (${off.score}/900)</span></span>
        <span><b>${tr('Tier Fee','ఫీజు')}:</b> ${off.flatFeePct}% (${off.annualizedYieldPct}% p.a. yield)</span>
      </div>
      <div class="mute" style="font-size:11.5px;margin-top:6px">Platinum (&ge;800): 16% · Gold (&ge;700): 18% · Silver (&ge;620): 19% · Standard: 20%</div>
    </div>
    <label for="cc_amt">${tr('Loan Principal (₹)','రుణ అసలు మొత్తం (₹)')}</label>
    <input id="cc_amt" type="number" min="1000" max="100000" step="500" value="${initAmt}" oninput="updateClientCalcM('${esc(m?m.id:'')}')">
    <label for="cc_wks">${tr('Tenure (Weeks)','కాలపరిమితి (వారాలు)')}</label>
    <input id="cc_wks" type="number" min="4" max="52" value="${initWks}" oninput="updateClientCalcM('${esc(m?m.id:'')}')">
    <div class="kpis" style="margin-top:12px">
      <div class="kpi"><span>${tr('Weekly Installment','వారపు వాయిదా')}</span><b class="amt" id="cc_wk" style="color:var(--brass)">${inr(off.weekly)} / wk</b></div>
      <div class="kpi"><span>${tr('Total Repayable','చెల్లించాల్సిన మొత్తం')}</span><b class="amt" id="cc_rep">${inr(off.repay)}</b></div>
      <div class="kpi"><span>${tr('Total Interest','మొత్తం వడ్డీ')}</span><b class="amt" id="cc_int">${inr(off.interestAmt)} (${off.flatFeePct}%)</b></div>
    </div>
    <div class="row" style="margin-top:14px">
      <button type="button" class="ghost grow" onclick="closeM()">${tr('Close','మూసివేయి')}</button>
    </div>
  `);
}

function openRestructureM(mid) {
  const m = mem(mid);
  if (!m) return;
  const d = due(m);
  if (d <= 0) return toast(tr('No active loan balance to restructure', 'రీస్ట్రక్చర్ చేయడానికి బకాయి లేదు'));
  const l = loanOf(m);
  const c = loanCycle(m);
  const lockInfo = getActiveLoanRestructureLock(m);
  if (lockInfo.isLocked) {
    const ar = lockInfo.approvedReq || {};
    return openM(`
      <span class="chip ok">${tr('RESTRUCTURE APPLIED & LOCKED (1/1 PER LOAN)','రీస్ట్రక్చర్ ఆమోదించబడింది & లాక్ (1/1)')}</span>
      <h3 style="margin:8px 0 4px">${inr(l.amt)} ${tr('Active Loan Already Restructured','ప్రస్తుత రుణానికి ఇప్పటికే రీస్ట్రక్చర్ అయింది')}</h3>
      <p class="mute" style="font-size:12.5px;line-height:1.6">${tr('Strict Policy: Only 1 restructure is allowed per active loan amount. This loan is locked until current dues are cleared; any new loan after payoff unlocks a fresh restructure option.','ఒక రుణ మొత్తానికి కేవలం 1 రీస్ట్రక్చర్ మాత్రమే అనుమతించబడుతుంది. ఈ రుణం క్లియర్ అయ్యేవరకు లాక్ చేయబడింది.')}</p>
      <div style="background:var(--well);border:1px solid var(--line);border-radius:8px;padding:12px;font-size:13px;line-height:1.75">
        <div style="display:flex;justify-content:space-between"><span>${tr('Approved Extension','ఆమోదించిన పొడిగింపు')}:</span><b>+${Number(ar.extraWeeks || 6)} wks</b></div>
        <div style="display:flex;justify-content:space-between"><span>${tr('Updated Weekly Installment','కొత్త వారపు వాయిదా')}:</span><b style="color:var(--ok)">${inr(l.inst)} / wk</b></div>
        <div style="display:flex;justify-content:space-between"><span>${tr('Updated Final End Date','కొత్త ముగింపు తేదీ')}:</span><b style="color:var(--brass)">${esc(lockInfo.endDate || '-')}</b></div>
        ${lockInfo.holidayUntilDate ? `<div style="display:flex;justify-content:space-between"><span>${tr('Payment Holiday Active Until','వాయిదా విరామం తేదీ వరకు')}:</span><b style="color:var(--ok)">${esc(lockInfo.holidayUntilDate)}</b></div>` : ''}
        ${lockInfo.nextDueDate ? `<div style="display:flex;justify-content:space-between"><span>${tr('Next Installment Date','తదుపరి వాయిదా తేదీ')}:</span><b>${esc(lockInfo.nextDueDate)}</b></div>` : ''}
      </div>
      <div class="row" style="margin-top:14px">
        <button type="button" class="gold grow" onclick="closeM()">${tr('Close','మూసివేయి')}</button>
      </div>
    `);
  }
  if (lockInfo.pendingReq) {
    const pr = lockInfo.pendingReq;
    return openM(`
      <span class="chip warn">${tr('RESTRUCTURE PENDING ADMIN REVIEW','అడ్మిన్ పరిశీలనలో ఉంది')}</span>
      <h3 style="margin:8px 0 4px">${inr(l.amt)} ${tr('Loan Restructure Requested','రీస్ట్రక్చర్ అభ్యర్థన పెండింగ్')}</h3>
      <p class="mute" style="font-size:12.5px;line-height:1.6">${tr('Your request for this loan is awaiting Admin decision. Another request cannot be placed while pending.','మీ అభ్యర్థన అడ్మిన్ పరిశీలనలో ఉంది.')}</p>
      <div style="background:var(--well);border:1px solid var(--line);border-radius:8px;padding:12px;font-size:13px;line-height:1.75">
        <div style="display:flex;justify-content:space-between"><span>${tr('Requested Extension','కోరిన పొడిగింపు')}:</span><b>+${Number(pr.extraWeeks || 6)} wks</b></div>
        ${pr.newEndDate ? `<div style="display:flex;justify-content:space-between"><span>${tr('Projected New End Date','అంచనా ముగింపు తేదీ')}:</span><b>${esc(pr.newEndDate)}</b></div>` : ''}
        ${pr.holidayUntilDate ? `<div style="display:flex;justify-content:space-between"><span>${tr('Requested Holiday Until','వాయిదా విరామం')}:</span><b>${esc(pr.holidayUntilDate)}</b></div>` : ''}
      </div>
      <div class="row" style="margin-top:14px"><button type="button" class="ghost grow" onclick="closeM()">${tr('Close','మూసివేయి')}</button></div>
    `);
  }
  const al = c.activeLoan || {};
  const baseDate = String(al.d || ist()).slice(0, 10);
  const oldTenure = Math.max(4, Number(al.tenure || 20));
  const remW = Math.max(1, Math.ceil(d / Math.max(1, l.inst || 1)));
  const initEndDate = addDaysIsoClient(baseDate, (oldTenure + 6) * 7);
  const initHolEnd = addDaysIsoClient(ist(), 7);
  openM(`
    <span class="chip warn">${tr('HARDSHIP LOAN RESTRUCTURING · ONCE PER LOAN','కష్టకాల రుణ పొడిగింపు · రుణానికి 1 సారి మాత్రమే')}</span>
    <h3 style="margin:8px 0 4px">${tr('Request Tenure Extension / Payment Holiday','కాలపరిమితి పొడిగింపు అభ్యర్థన')}</h3>
    <p class="mute" style="font-size:12.5px;margin-bottom:10px">${tr('Only 1 restructure is permitted per active loan amount. Once approved, weekly schedule & closing date update and lock until this loan is cleared.','ఒక రుణ మొత్తానికి కేవలం 1 సారి మాత్రమే అవకాశం ఉంటుంది. ఆమోదం తర్వాత కొత్త తేదీ లాక్ చేయబడుతుంది.')}</p>
    <div style="background:var(--well);border:1px solid var(--line);border-radius:6px;padding:10px 12px;margin-bottom:10px;font-size:12.5px">
      ${tr('Current Due','ప్రస్తుత బకాయి')}: <b>${inr(d)}</b> · ${tr('Current Inst','ప్రస్తుత వాయిదా')}: <b>${inr(l.inst)}/wk</b> (${remW} wks) · ${tr('Old End Date','పాత ముగింపు తేదీ')}: <b>${esc(al.dueEndDate || addDaysIsoClient(baseDate, oldTenure * 7))}</b>
    </div>
    <label for="rs_ext">${tr('Extra Weeks Needed (2 to 24 weeks)','అదనపు వారాలు (2 - 24 వారాలు)')}</label>
    <input id="rs_ext" type="number" min="2" max="24" value="6" oninput="window._updateRestPrev()">
    <div class="mute" style="font-size:12px;margin:4px 0 8px">${tr('New Schedule & End Date','కొత్త వాయిదా & ముగింపు తేదీ')}: <b id="rs_prev" style="color:var(--ok)">${remW + 6} wks · ${inr(Math.max(50, Math.ceil(d / (remW + 6))))}/wk · Ends ${esc(initEndDate)}</b></div>
    <label for="rs_hol">${tr('Payment Holiday Weeks (0 to 4 weeks pause)','వాయిదా విరామం (0 - 4 వారాలు)')}</label>
    <input id="rs_hol" type="number" min="0" max="4" value="1" oninput="window._updateRestPrev()">
    <div class="mute" style="font-size:11.5px;margin:3px 0 8px" id="rs_hol_prev">${tr('Holiday pause until','వాయిదా విరామం తేదీ వరకు')}: <b>${esc(initHolEnd)}</b></div>
    <label for="rs_reason">${tr('Hardship Reason (min 8 chars) *','కారణం (కనీసం 8 అక్షరాలు) *')}</label>
    <textarea id="rs_reason" rows="2" placeholder="Explain temporary hardship or crop/medical delay"></textarea>
    <div class="err" id="rs_err"></div>
    <div class="row" style="margin-top:12px">
      <button type="button" class="ghost" onclick="closeM()">${tr('Cancel','రద్దు')}</button>
      <button type="button" id="rs_btn" class="gold grow" onclick="submitClientRestructure('${esc(m.id)}')">${tr('Submit Restructure Request →','అభ్యర్థన పంపండి →')}</button>
    </div>
  `);
  window._updateRestPrev = function () {
    const ex = Math.max(2, Math.min(24, Number($('#rs_ext')?.value || 6)));
    const hl = Math.max(0, Math.min(4, Number($('#rs_hol')?.value || 0)));
    const nw = Math.max(2, remW + ex);
    const ni = Math.max(50, Math.ceil(d / nw));
    const ned = addDaysIsoClient(baseDate, (oldTenure + ex) * 7);
    const pr = $('#rs_prev');
    if (pr) pr.textContent = `${nw} wks · ${inr(ni)}/wk · Ends ${ned}`;
    const hp = $('#rs_hol_prev');
    if (hp) hp.innerHTML = hl > 0 ? `${tr('Holiday pause until','వాయిదా విరామం తేదీ వరకు')}: <b>${esc(addDaysIsoClient(ist(), hl * 7))}</b>` : tr('No holiday pause (tenure extension only)', 'వాయిదా విరామం లేదు');
  };
}
async function submitClientRestructure(mid) {
  const m = mem(mid); if (!m) return;
  const lockInfo = getActiveLoanRestructureLock(m);
  if (lockInfo.isLocked || lockInfo.pendingReq) {
    toast(lockInfo.isLocked ? tr('Restructure already used & locked for this loan amount.', 'ఈ రుణానికి రీస్ట్రక్చర్ ఇప్పటికే లాక్ అయింది.') : tr('Restructure request already pending review.', 'అభ్యర్థన పెండింగ్‌లో ఉంది.'));
    return closeM();
  }
  const extraWeeks = Math.max(2, Math.min(24, Number($('#rs_ext')?.value || 4)));
  const holidayWeeks = Math.max(0, Math.min(4, Number($('#rs_hol')?.value || 0)));
  const reason = ($('#rs_reason')?.value || '').trim();
  const errEl = $('#rs_err');
  if (reason.length < 8) { if (errEl) errEl.textContent = tr('Please enter at least 8 characters describing the reason', 'కనీసం 8 అక్షరాలతో కారణం రాయండి'); return; }
  const d = due(m), l = loanOf(m), c = loanCycle(m), remW = Math.max(1, Math.ceil(d / Math.max(1, l.inst || 1)));
  const newInst = Math.max(50, Math.ceil(d / Math.max(1, remW + extraWeeks)));
  if (typeof fetch === 'function') {
    const btn = $('#rs_btn'); if (btn) btn.disabled = true;
    try {
      const res = await safeFetch('/api/db', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.assign({ action: 'request_restructure', mid, loanId: (c && c.activeLoan && c.activeLoan.id) || '', restructureType: holidayWeeks > 0 ? 'payment_holiday' : 'tenure_extension', extraWeeks, holidayWeeks, requestedInst: newInst, reason }, getApiAuthPayload()))
      });
      const out = res ? await res.json().catch(() => null) : null;
      if (!res || !res.ok || !out || !out.ok) {
        if (errEl) errEl.textContent = (out && out.error) || tr('Could not submit request', 'అభ్యర్థన పంపడంలో లోపం');
        if (btn) btn.disabled = false;
        return;
      }
      const addedR = out.restructureReq || out.restructure;
      if (addedR) {
        S.restructureReqs = S.restructureReqs || [];
        if (!S.restructureReqs.some(x => x && x.id === addedR.id)) S.restructureReqs.push(addedR);
      }
      if (out._rev) S._rev = Number(out._rev);
      if (typeof window !== 'undefined') {
        window.__lastLocalMutationTs = Date.now();
        window.__localMutSeq = (window.__localMutSeq || 0) + 1;
        window.__lastDbEtag = '';
      }
      if (!isStaff() && !S.isDemoAccount && !S.isReadOnlyDemo) {
        try { localStorage.setItem('g_cust_db', JSON.stringify(S)); } catch (e) {}
      }
    } catch (e) {
      if (errEl) errEl.textContent = tr('Network error — please retry', 'నెట్‌వర్క్ లోపం — మళ్లీ ప్రయత్నించండి');
      if (btn) btn.disabled = false;
      return;
    }
  } else {
    S.restructureReqs = S.restructureReqs || [];
    S.restructureReqs.push({ id: uid(), mid, loanId: (c && c.activeLoan && c.activeLoan.id) || '', loanAmt: Number(l.amt || 0), extraWeeks, holidayWeeks, currentDue: d, currentInst: l.inst, requestedInst: newInst, reason, status: 'pending', d: ist(), ts: Date.now() });
  }
  closeM();
  toast(tr('Restructuring request sent to Admin ✓', 'రీస్ట్రక్చర్ అభ్యర్థన అడ్మిన్‌కు పంపబడింది ✓'));
  draw();
}
async function resolveRestructureAdmin(reqId, act) {
  if (!isStaff() || U.role !== 'a') return;
  if (!takeActionLock('rst_' + reqId)) return;
  const r = (S.restructureReqs || []).find(x => x && x.id === reqId);
  if (!r || r.status !== 'pending') return;
  if (typeof fetch === 'function') {
    const res = await safeFetch('/api/db', {
      method: 'POST', credentials: 'same-origin',
      headers: getStaffHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(Object.assign({ action: 'resolve_restructure', requestId: reqId, decision: act === 'approved' ? 'approve' : 'reject' }, getApiAuthPayload()))
    });
    const out = res ? await res.json().catch(() => null) : null;
    if (!res || !res.ok || !out || !out.ok) return toast((out && out.error) || tr('Could not update restructure request', 'అప్‌డేట్ విఫలమైంది'));
    const updR = out.restructureReq || out.restructure;
    if (updR) Object.assign(r, updR);
    if (out.loanTxn && out.loanTxn.id) {
      S.txns = S.txns || [];
      const ti = S.txns.findIndex(t => t && t.id === out.loanTxn.id);
      if (ti >= 0) Object.assign(S.txns[ti], out.loanTxn);
      else S.txns.push(out.loanTxn);
    } else if (out.txns) {
      S.txns = mergeUnique(S.txns || [], out.txns);
    }
    if (out._rev) S._rev = Number(out._rev);
    if (typeof window !== 'undefined') {
      window.__lastLocalMutationTs = Date.now();
      window.__localMutSeq = (window.__localMutSeq || 0) + 1;
      window.__lastDbEtag = '';
    }
  } else {
    r.status = act;
    r.resolvedAt = Date.now();
  }
  toast(act === 'approved' ? tr('Restructure approved, dates updated & locked ✓', 'రీస్ట్రక్చర్ ఆమోదించబడింది ✓') : tr('Restructure request declined', 'అభ్యర్థన తిరస్కరించబడింది'));
  draw();
}

function openDepositM(mid, kind) {
  const m = mem(mid) || (U.role === 'c' ? S.members[0] : null);
  if (!m) return;
  const k = kind === 'rd' ? 'rd' : 'fd';
  const plans = k === 'rd' ? RD_PLANS_CLIENT : FD_PLANS_CLIENT;
  const defPlan = plans[k === 'rd' ? 0 : 1] || plans[0];
  const defAmt = k === 'rd' ? 500 : 10000;
  const upi = getUpiId();
  const firm = (S.settings && S.settings.firm) || 'Gangaya Finance';
  const bankAcc = (S.settings && S.settings.bankAcc) || '';
  const bankIfsc = (S.settings && S.settings.bankIfsc) || '';
  const bankName = (S.settings && S.settings.bankName) || '';
  const bankHolder = (S.settings && S.settings.bankHolder) || firm;
  openM(`
    <span class="chip ok">${k === 'rd' ? tr('OPEN WEEKLY RECURRING DEPOSIT (RD)','రికరింగ్ డిపాజిట్ (RD) ప్రారంభించండి') : tr('OPEN FIXED DEPOSIT (FD)','ఫిక్స్‌డ్ డిపాజిట్ (FD) ప్రారంభించండి')}</span>
    <h3 style="margin:8px 0 4px">${k === 'rd' ? tr('Community RD (7.0%-8.0% p.a. · +1%-1.5% Over Bank)','RD పొదుపు (బ్యాంకు కంటే +1%-1.5% ఎక్కువ)') : tr('Community FD (7.5%-8.5% p.a. · +1%-1.5% Over Bank)','FD పొదుపు (బ్యాంకు కంటే +1%-1.5% ఎక్కువ)')}</h3>
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin:8px 0 10px;font-size:11px;text-align:center">
      <div style="background:rgba(29,185,84,0.12);border:1px solid var(--ok-border);border-radius:6px;padding:6px"><b>1. ${tr('Confirm Terms','నియమాలు అంగీకరించు')}</b><div class="mute">${tr('Read & accept rules','షరతులు & క్లోజ్ ఫీజు')}</div></div>
      <div style="background:var(--well);border:1px solid var(--line);border-radius:6px;padding:6px"><b>2. ${tr('UPI Payment','UPI చెల్లింపు')}</b><div class="mute">${tr('Pay & enter 12-digit UTR','చెల్లించి UTR ఇవ్వండి')}</div></div>
      <div style="background:var(--well);border:1px solid var(--line);border-radius:6px;padding:6px"><b>3. ${tr('Cert Issued','సర్టిఫికెట్ జారీ')}</b><div class="mute">${tr('After Admin verifies','అడ్మిన్ ధృవీకరణ తర్వాత')}</div></div>
    </div>
    <label for="dp_plan">${tr('Select Fixed Tenure Plan *','కాలపరిమితి ప్లాన్ ఎంచుకోండి *')}</label>
    <select id="dp_plan" onchange="window._updateDepPreview()">
      ${plans.map(p => `<option value="${p.id}" ${p.id === defPlan.id ? 'selected' : ''}>${esc(tr(p.label, p.te))} · ${p.annualRatePct}% p.a. (Bank ${p.bankRatePct}%)</option>`).join('')}
    </select>
    <label for="dp_amt">${k === 'rd' ? tr('Weekly Deposit Amount (₹, min ₹250)','వారపు పొదుపు మొత్తం (₹)') : tr('One-Time Deposit Amount (₹, min ₹5,000)','డిపాజిట్ అసలు (₹, కనీసం ₹5,000)')}</label>
    <input id="dp_amt" type="number" min="${k === 'rd' ? 250 : 5000}" max="500000" step="100" value="${defAmt}" oninput="window._updateDepPreview()">
    <div id="dp_prev" style="background:var(--well);border:1px solid var(--line);border-radius:8px;padding:10px 12px;margin-top:10px;font-size:12.5px"></div>

    <div id="dp_terms_box" style="background:rgba(245,158,11,0.08);border:1px solid rgba(245,158,11,0.38);border-left:4px solid var(--warn);border-radius:8px;padding:10px 12px;margin-top:10px;font-size:11.5px;line-height:1.55">
      <div style="font-weight:800;color:var(--warn);text-transform:uppercase;letter-spacing:.6px;margin-bottom:4px">${tr('MANDATORY DEPOSIT TERMS, CONDITIONS & FORECLOSURE POLICY','తప్పనిసరి డిపాజిట్ నియమాలు & ముందస్తు క్లోజ్ విధానం')}</div>
      <ul style="margin:0;padding-left:16px">
        <li><b>${tr('Rate & Interest','వడ్డీ రేటు')}:</b> ${tr('Fixed at +1.0% to +1.5% above outside banks (7.5%-8.5% p.a. FD; 7.0%-8.0% p.a. RD) for the selected fixed tenure.','ఎంచుకున్న కాలానికి బ్యాంకుల కంటే +1% నుండి +1.5% ఎక్కువ స్థిర వడ్డీ.')}</li>
        <li><b>${tr('Step 1 -> Step 2 -> Step 3 Verification Order','ధృవీకరణ క్రమం')}:</b> ${tr('Confirming here creates your deposit request at ₹0 balance. Your Official QR Certificate PDF is issued ONLY AFTER you complete payment and Admin verifies the 12-digit UTR & screenshot.','నిబంధనలు అంగీకరించాక UPI చెల్లింపు చేసి, అడ్మిన్ ధృవీకరించిన తర్వాతే అధికారిక సర్టిఫికెట్ PDF జారీ అవుతుంది.')}</li>
        <li><b>${tr('15-Day Mandatory Lock-In & 24-48 hr Payout','15 రోజుల లాక్-ఇన్ & 24-48 గంటల్లో చెల్లింపు')}:</b> ${tr('Fixed Deposits remain locked for the first 15 days; after 15 days you can close/foreclose by providing your Bank Account or UPI ID (deposited within 24-48 hours).','FD మొదటి 15 రోజులు లాక్ చేయబడుతుంది; 15 రోజుల తర్వాత మీ బ్యాంకు ఖాతా లేదా UPI ఇచ్చి క్లోజ్ చేయవచ్చు (24-48 గంటల్లో జమ అవుతుంది).')}</li>
        <li><b>${tr('Premature Foreclosure Charge (2.0%)','ముందస్తు క్లోజ్ (Foreclosure) ఛార్జీ 2.0%')}:</b> ${tr('Early closure before the fixed maturity date deducts a strict 2.0% foreclosure penalty on principal plus reduced early-exit interest (4.0%-5.0% p.a.). Maturity closure carries 0% penalty.','మెచ్యూరిటీ తేదీకి ముందే క్లోజ్ చేస్తే అసలుపై 2.0% ఛార్జీ మరియు తగ్గిన వడ్డీ వర్తిస్తుంది. మెచ్యూరిటీకి 0% ఛార్జీ.')}</li>
        <li><b>${tr('QR Authenticity','QR ధృవీకరణ')}:</b> ${tr('Every active certificate includes a scannable public verification code against Gangaya Finance records.','ప్రతి యాక్టివ్ సర్టిఫికెట్‌పై QR ధృవీకరణ కోడ్ ఉంటుంది.')}</li>
      </ul>
      <label style="display:flex;align-items:flex-start;gap:8px;margin-top:8px;cursor:pointer;font-weight:700;color:var(--ink)">
        <input type="checkbox" id="dp_terms_chk" style="width:auto;margin-top:3px" onchange="window._updateDepBtnLabel()">
        <span>${tr('I have read and agree to all Deposit Terms, Payment Confirmation Steps & 2.0% Premature Foreclosure Rules *','డిపాజిట్ నియమాలు, చెల్లింపు ధృవీకరణ & 2.0% ముందస్తు క్లోజ్ షరతులకు అంగీకరిస్తున్నాను *')}</span>
      </label>
    </div>

    <div style="background:var(--well);border:1px solid var(--line-strong);border-left:4px solid var(--ok);border-radius:8px;padding:12px;margin-top:10px">
      <div style="font-size:11px;font-weight:800;letter-spacing:.7px;text-transform:uppercase;color:var(--ok);margin-bottom:6px">${tr('STEP 2 · PAY VIA OFFICIAL UPI QR OR BANK','దశ 2 · అధికారిక UPI QR లేదా బ్యాంకు ద్వారా చెల్లించండి')}</div>
      <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">
        <div id="dp_pay_qr" class="nf-qr-wrap" style="flex-shrink:0"></div>
        <div style="flex:1;min-width:190px;font-size:12.5px;line-height:1.5">
          <div><b>${tr('UPI ID (VPA)','UPI ID')}:</b> <code style="color:var(--brass);font-weight:800">${esc(upi)}</code> <button type="button" class="ghost" style="padding:2px 7px;font-size:11px" onclick="copyTextSafe('${esc(upi)}')">${tr('Copy','కాపీ')}</button></div>
          <div style="margin-top:4px"><a id="dp_upi_link" class="pill" style="display:inline-block;text-decoration:none;font-size:11.5px;border-color:var(--ok);color:var(--ok)" href="#">${tr('Open UPI App (GPay / PhonePe / Paytm) →','UPI యాప్ తెరవండి →')}</a></div>
          ${bankAcc ? `<div class="mute" style="font-size:11.5px;margin-top:6px"><b>${tr('Bank Transfer','బ్యాంకు ఖాతా')}:</b> ${esc(bankName)} · A/C <b>${esc(bankAcc)}</b> · IFSC <b>${esc(bankIfsc)}</b> (${esc(bankHolder)})</div>` : ''}
        </div>
      </div>
    </div>
    <label for="dp_utr" style="margin-top:10px">${tr('12-Digit UPI UTR Reference (Only if Paid Now — or Leave Blank to Pay Next)','12-అంకెల UTR నం. (ఇప్పుడే చెల్లిస్తే మాత్రమే నమోదు చేయండి)')}</label>
    <input id="dp_utr" maxlength="12" inputmode="numeric" placeholder="Optional now: exact 12-digit UTR if already paid" oninput="window._updateDepBtnLabel()">
    <label for="dp_img">${tr('Payment Screenshot (Required Whenever Entering 12-Digit UTR)','చెల్లింపు స్క్రీన్‌షాట్ (UTR ఇస్తే తప్పనిసరి)')}</label>
    <input id="dp_img" type="file" accept="image/*" onchange="(function(inp){window._dpOpenImg='';var pv=$('#dp_img_prev');if(pv)pv.innerHTML='';if(inp.files&&inp.files[0]){if(pv)pv.innerHTML='<span class=\\'mute\\' style=\\'font-size:11.5px\\'>Compressing screenshot...</span>';window._dpOpenPromise=compressProofImage(inp.files[0]).then(function(d){window._dpOpenImg=d;if(pv)pv.innerHTML='<img src=\\''+safeMediaUrl(d)+'\\' style=\\'max-height:76px;border-radius:6px;border:1px solid var(--ok);margin-top:6px\\'><div style=\\'color:var(--ok);font-size:11.5px;margin-top:2px\\'>Screenshot ready ✓</div>';window._updateDepBtnLabel();return d;}).catch(function(){window._dpOpenImg='';if(pv)pv.innerHTML='<span style=\\'color:var(--bad);font-size:11.5px\\'>Could not read image — use JPG/PNG/WebP screenshot</span>';return '';});}})(this)">
    <div id="dp_img_prev"></div>
    <div class="err" id="dp_err"></div>
    <div class="row" style="margin-top:12px">
      <button type="button" class="ghost" onclick="closeM()">${tr('Cancel','రద్దు')}</button>
      <button type="button" id="dp_open_btn" class="gold grow" onclick="submitClientDeposit('${esc(m.id)}','${k}')">${tr('Confirm Terms & Proceed to Payment →','నిబంధనలు అంగీకరించి చెల్లింపుకు వెళ్ళు →')}</button>
    </div>
  `);
  window._dpOpenImg = '';
  window._dpOpenPromise = null;
  window._updateDepBtnLabel = function () {
    const u = ($('#dp_utr')?.value || '').trim();
    const b = $('#dp_open_btn');
    if (b) b.textContent = (u.length > 0 || window._dpOpenImg) ? tr('Confirm Terms & Submit Proof for Admin Verify ✓', 'నిబంధనలు & రుజువు అడ్మిన్ ధృవీకరణకు పంపు ✓') : tr('Confirm Terms & Proceed to Payment →', 'నిబంధనలు అంగీకరించి చెల్లింపుకు వెళ్ళు →');
  };
  window._updateDepPreview = function () {
    const pId = $('#dp_plan')?.value;
    const amt = Math.max(0, Number($('#dp_amt')?.value || 0));
    const plan = getDepositPlanClient(pId) || defPlan;
    const fakeDep = { type: k, planCode: plan.id, ratePa: plan.annualRatePct, bankCompareRatePa: plan.bankRatePct, tenureDays: plan.tenureDays, tenureWeeks: plan.weeks, principal: k === 'fd' ? amt : 0, installmentAmt: k === 'rd' ? amt : 0, totalDeposited: k === 'rd' ? amt * (plan.weeks || 20) : amt, startDate: ist() };
    const met = computeDepositMetricsClient(fakeDep);
    const prevEl = $('#dp_prev');
    if (prevEl && met) {
      prevEl.innerHTML = `<div><b>${tr('Rate','వడ్డీ రేటు')}:</b> <span style="color:var(--ok)">${met.ratePct}% p.a.</span> (vs Bank ${met.bankRatePct}% · <b>+${(met.ratePct - met.bankRatePct).toFixed(2)}% extra</b>)</div><div><b>${tr('Projected Maturity','మెచ్యూరిటీ మొత్తం')}:</b> <b style="color:var(--brass)">${inr(met.maturityValue)}</b> on <b>${esc(met.maturityDate)}</b> (<span style="color:var(--ok)">+${inr(met.bankExtraRs)} ${tr('vs Bank','బ్యాంకు కంటే అదనంగా')}</span>)</div><div class="mute" style="font-size:11px;margin-top:3px">${tr('Balance stays ₹0 & Certificate remains LOCKED until Admin confirms payment · Foreclosure Fee','ధృవీకరణ వరకు నిల్వ ₹0 & సర్టిఫికెట్ లాక్ · ముందస్తు క్లోజ్ ఛార్జీ')}: ${met.penaltyPct}% (${inr(met.penaltyRs)})</div>`;
    }
    const upiStr = `upi://pay?pa=${encodeURIComponent(upi)}&pn=${encodeURIComponent(firm)}&am=${Math.max(100, amt)}&cu=INR&tn=${encodeURIComponent('Gangaya ' + k.toUpperCase() + ' Deposit')}`;
    const qEl = $('#dp_pay_qr');
    if (qEl) qEl.innerHTML = buildQrSvg(upiStr, 118);
    const lEl = $('#dp_upi_link');
    if (lEl) lEl.setAttribute('href', upiStr);
  };
  window._updateDepPreview();
  window._updateDepBtnLabel();
}
async function submitClientDeposit(mid, kind) {
  const m = mem(mid); if (!m) return;
  const planId = $('#dp_plan')?.value;
  const amt = Math.round(Number($('#dp_amt')?.value || 0));
  const utr = ($('#dp_utr')?.value || '').trim();
  const termsAccepted = Boolean($('#dp_terms_chk')?.checked);
  const plan = getDepositPlanClient(planId);
  const errEl = $('#dp_err');
  if (errEl) errEl.textContent = '';
  if (window._dpOpenPromise) { try { await window._dpOpenPromise; } catch (e) {} }
  let img = window._dpOpenImg || '';
  const fOpen = $('#dp_img')?.files?.[0];
  if (!img && fOpen) {
    try { img = await compressProofImage(fOpen); window._dpOpenImg = img; } catch (e) {}
  }
  if (!termsAccepted) {
    if (errEl) errEl.textContent = tr('Please tick the checkbox to confirm all Deposit Terms & 2.0% Foreclosure Rules first.', 'దయచేసి డిపాజిట్ నియమాలు మరియు 2.0% ముందస్తు క్లోజ్ షరతులను అంగీకరించండి.');
    return;
  }
  if (!plan) { if (errEl) errEl.textContent = tr('Select a valid plan', 'సరైన ప్లాన్ ఎంచుకోండి'); return; }
  const minA = kind === 'rd' ? (plan.minWeekly || 250) : (plan.minAmount || 5000);
  if (amt < minA) { if (errEl) errEl.textContent = tr(`Minimum amount is ${inr(minA)}`, `కనీస మొత్తం ${inr(minA)}`); return; }
  if (utr && !/^\d{12}$/.test(utr)) {
    if (errEl) errEl.textContent = tr('UTR must be exact 12 digits (you entered ' + utr.length + '). Clear UTR if you have not paid yet.', 'UTR ఖచ్చితంగా 12 అంకెలు ఉండాలి. చెల్లించకుంటే ఖాళీగా ఉంచండి.');
    return;
  }
  if (utr && !img) {
    if (errEl) errEl.textContent = tr('Please upload your UPI payment screenshot along with the 12-digit UTR for verification.', '12-అంకెల UTR తో పాటు చెల్లింపు స్క్రీన్‌షాట్ కూడా అప్‌లోడ్ చేయండి.');
    return;
  }
  if (!utr && img) {
    if (errEl) errEl.textContent = tr('Please enter the 12-digit UPI UTR number for the uploaded screenshot.', 'అప్‌లోడ్ చేసిన స్క్రీన్‌షాట్‌కు 12-అంకెల UTR నంబర్ నమోదు చేయండి.');
    return;
  }
  const btn = $('#dp_open_btn'); if (btn) btn.disabled = true;
  let newDep = null;
  if (typeof fetch === 'function') {
    try {
      const res = await safeFetch('/api/db', {
        method: 'POST', credentials: 'same-origin',
        headers: getStaffHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(Object.assign({ action: 'create_deposit', mid, type: kind, planCode: planId, amount: amt, principal: amt, utr, img, termsAccepted: true }, getApiAuthPayload()))
      });
      const out = res ? await res.json().catch(() => null) : null;
      if (!res || !res.ok || !out || !out.ok || !out.deposit) {
        if (errEl) errEl.textContent = (out && out.error) || tr('Could not create deposit', 'డిపాజిట్ ప్రారంభం విఫలమైంది');
        if (btn) btn.disabled = false;
        return;
      }
      newDep = out.deposit;
      upsertDepositStateClient(newDep, out.depositProof, out._rev);
    } catch (e) {
      if (errEl) errEl.textContent = tr('Network error — please retry', 'నెట్‌వర్క్ లోపం');
      if (btn) btn.disabled = false;
      return;
    }
  } else {
    const certNo = (kind === 'rd' ? 'GFRD' : 'GFFD') + String(Date.now()).slice(-6);
    newDep = { id: 'dep_' + uid(), certNo, mid, type: kind, planCode: planId, principal: kind === 'fd' ? amt : 0, installmentAmt: kind === 'rd' ? amt : 0, totalDeposited: 0, paidInstallments: 0, ratePa: plan.annualRatePct, bankCompareRatePa: plan.bankRatePct, tenureDays: plan.tenureDays, tenureWeeks: plan.weeks || 0, earlyClosePenaltyPct: plan.prematurePenaltyPct, termsAccepted: true, certIssued: false, startDate: ist(), maturityDate: addDaysIsoClient(ist(), plan.tenureDays), status: (utr && img) ? 'pending_verify' : 'pending_proof', d: ist(), ts: Date.now() };
    S.deposits = S.deposits || []; S.deposits.push(newDep);
    if (utr && img) { S.depositProofs = S.depositProofs || []; S.depositProofs.push({ id: uid(), depositId: newDep.id, certNo, mid, type: kind, amt, utr, img, status: 'pending', d: ist(), ts: Date.now() }); }
  }
  window._dpOpenImg = '';
  closeM();
  if (utr && img) {
    toast(tr(`Terms confirmed & payment proof sent for #${newDep ? newDep.certNo : ''} — Certificate will be issued once Admin verifies ✓`, `రుజువు అడ్మిన్ ధృవీకరణకు పంపబడింది ✓`));
  } else {
    toast(tr(`Step 1 Confirmed (#${newDep ? newDep.certNo : ''}) — Now pay via UPI QR & submit proof. Certificate unlocks after Admin verification.`, `దశ 1 అంగీకరించబడింది — ఇప్పుడు UPI QR ద్వారా చెల్లించి రుజువు పంపండి.`));
    if (newDep && newDep.id && !_isTestMode) openDepositProofM(newDep.id);
  }
  draw();
}
async function viewDepositProof(id) {
  const p = (S.depositProofs || []).find(x => x && x.id === id);
  if (!p) return;
  let imgSrc = safeMediaUrl(p.img || '');
  if (!imgSrc && typeof fetch === 'function') {
    toast(tr('Loading deposit proof screenshot...', 'రుజువు ఫోటో లోడ్ అవుతోంది...'));
    try {
      const auth = getApiAuthPayload();
      const qs = new URLSearchParams({ media: 'dep_proof', id: p.id });
      const hdrs = getStaffHeaders({});
      if (auth._auth) { qs.set('custToken', auth._auth.custToken || ''); qs.set('phone', auth._auth.phone || ''); }
      const res = await safeFetch('/api/db?' + qs.toString(), { cache: 'no-store', credentials: 'same-origin', headers: hdrs });
      const d = res ? await safeJson(res) : null;
      if (d && d.ok && d.img) { p.img = d.img; imgSrc = safeMediaUrl(d.img); }
    } catch (e) {}
  }
  const m = mem(p.mid);
  openM(`<h3>${esc(m ? nm(m) : p.mid)} · ${inr(p.amt)}</h3><p class="mute">${esc(p.certNo || p.depositId || '')} · UTR: <b>${esc(p.utr || '-')}</b> · ${esc(p.d || '')}</p>${imgSrc ? `<img src="${imgSrc}" alt="Deposit Proof" style="max-width:100%;max-height:60vh;object-fit:contain;border-radius:8px;border:1px solid var(--line);display:block;margin:8px auto">` : `<p class="mute">${tr('No proof screenshot attached.','స్క్రీన్‌షాట్ అందుబాటులో లేదు.')}</p>`}<div class="row" style="margin-top:12px"><button class="ghost grow" onclick="closeM()">${tr('Close','మూసివేయి')}</button></div>`);
}

function openDepositProofM(depId) {
  const dep = (S.deposits || []).find(x => x && x.id === depId);
  if (!dep) return;
  window._dpProofImg = '';
  window._dpProofPromise = null;
  const k = dep.type || dep.kind || 'fd';
  const defAmt = k === 'rd' ? (dep.installmentAmt || dep.weeklyAmt || 500) : Math.max(5000, dep.principal || dep.amt || 5000);
  const upi = getUpiId();
  const firm = (S.settings && S.settings.firm) || 'Gangaya Finance';
  const upiUrl = `upi://pay?pa=${encodeURIComponent(upi)}&pn=${encodeURIComponent(firm)}&am=${defAmt}&cu=INR&tn=${encodeURIComponent('DEP ' + (dep.certNo || dep.id))}`;
  openM(`
    <span class="chip ok">${tr('DIRECT DEPOSIT PROOF UPLOAD','నేరుగా FD/RD చెల్లింపు రుజువు')}</span>
    <h3 style="margin:8px 0 4px">${esc(dep.certNo || dep.id)} · ${esc(String(k).toUpperCase())}</h3>
    <p class="mute" style="font-size:12px;margin-bottom:10px">${tr('Scan UPI QR or pay to','UPI QR స్కాన్ చేసి చెల్లించండి')}: <b>${esc(upi)}</b>, ${tr('then enter 12-digit UTR & upload screenshot below.','తర్వాత 12 అంకెల UTR & స్క్రీన్‌షాట్ పంపండి.')}</p>
    <div style="text-align:center;background:var(--well);padding:10px;border-radius:8px;margin-bottom:10px">
      <div class="nf-qr-wrap">${buildQrSvg(upiUrl, 130)}</div>
      <div style="font-weight:700;margin-top:4px;color:var(--brass)">${inr(defAmt)} → ${esc(upi)} <button type="button" class="ghost" style="padding:2px 7px;font-size:11px;margin-left:4px" onclick="copyTextSafe('${esc(upi)}')">${tr('Copy','కాపీ')}</button></div>
      <div style="margin-top:6px"><a class="pill" style="display:inline-block;text-decoration:none;font-size:11.5px;border-color:var(--ok);color:var(--ok)" href="${esc(upiUrl)}">${tr('Open UPI App (GPay / PhonePe / Paytm) →','UPI యాప్ తెరవండి →')}</a></div>
      ${(S.settings && S.settings.bankAcc) ? `<div class="mute" style="font-size:11px;margin-top:6px">Bank: ${esc(S.settings.bankName||'')} · A/C <b>${esc(S.settings.bankAcc)}</b> · IFSC <b>${esc(S.settings.bankIfsc||'')}</b></div>` : ''}
    </div>
    <label for="dpf_amt">${tr('Paid Deposit Amount (₹)','చెల్లించిన మొత్తం (₹)')}</label>
    <input id="dpf_amt" type="number" min="100" value="${defAmt}">
    <label for="dpf_utr">${tr('12-Digit UPI UTR / Bank Ref *','12-అంకెల UTR నంబర్ *')}</label>
    <input id="dpf_utr" maxlength="12" inputmode="numeric" placeholder="e.g. 428910345612">
    <label for="dpf_img">${tr('Payment Screenshot *','స్క్రీన్‌షాట్ అప్‌లోడ్ *')}</label>
    <input id="dpf_img" type="file" accept="image/*" onchange="(function(inp){window._dpProofImg='';var pv=$('#dpf_img_prev');if(pv)pv.innerHTML='';if(inp.files&&inp.files[0]){if(pv)pv.innerHTML='<span class=\\'mute\\' style=\\'font-size:11.5px\\'>Compressing payment receipt...</span>';window._dpProofPromise=compressProofImage(inp.files[0]).then(function(d){window._dpProofImg=d;if(pv)pv.innerHTML='<img src=\\''+safeMediaUrl(d)+'\\' style=\\'max-height:76px;border-radius:6px;border:1px solid var(--ok);margin-top:6px\\'><div style=\\'color:var(--ok);font-size:11.5px;margin-top:2px\\'>Receipt screenshot attached ✓</div>';return d;}).catch(function(){window._dpProofImg='';if(pv)pv.innerHTML='<span style=\\'color:var(--bad);font-size:11.5px\\'>Could not read image — choose a JPG, PNG or WebP screenshot</span>';return '';});}})(this)">
    <div id="dpf_img_prev"></div>
    <div class="err" id="dpf_err"></div>
    <div class="row" style="margin-top:12px">
      <button type="button" class="ghost" onclick="closeM()">${tr('Cancel','రద్దు')}</button>
      <button type="button" id="dpf_btn" class="gold grow" onclick="submitDepositProofClient('${esc(dep.id)}')">${tr('Submit Deposit Proof ✓','రుజువు పంపండి ✓')}</button>
    </div>
  `);
}
async function submitDepositProofClient(depId) {
  const dep = (S.deposits || []).find(x => x && x.id === depId);
  if (!dep) return;
  const amt = Math.round(Number($('#dpf_amt')?.value || 0));
  const utr = ($('#dpf_utr')?.value || '').trim();
  const errEl = $('#dpf_err');
  if (errEl) errEl.textContent = '';
  const btn = $('#dpf_btn');
  if (amt < 100) { if (errEl) errEl.textContent = tr('Enter valid amount (>= ₹100)', 'సరైన మొత్తం నమోదు చేయండి'); return; }
  if (!/^\d{12}$/.test(utr)) { if (errEl) errEl.textContent = tr('Enter valid 12-digit UTR number', 'సరైన 12 అంకెల UTR నంబర్ నమోదు చేయండి'); return; }
  if (btn) btn.disabled = true;
  if (window._dpProofPromise) { try { await window._dpProofPromise; } catch (e) {} }
  let img = window._dpProofImg || '';
  const fSel = $('#dpf_img')?.files?.[0];
  if (!img && fSel) {
    try { img = await compressProofImage(fSel); window._dpProofImg = img; } catch (e) {}
  }
  if (!img && typeof fetch === 'function') {
    if (errEl) errEl.textContent = fSel
      ? tr('Unsupported or unreadable screenshot file — please select a JPG, PNG or WebP image', 'ఈ చిత్రం చదవలేకపోయాము — దయచేసి JPG, PNG లేదా WebP స్క్రీన్‌షాట్ ఎంచుకోండి')
      : tr('Please upload payment screenshot photo', 'చెల్లింపు స్క్రీన్‌షాట్ ఫోటో అప్‌లోడ్ చేయండి');
    if (btn) btn.disabled = false;
    return;
  }
  if (typeof fetch === 'function') {
    try {
      const res = await safeFetch('/api/db', {
        method: 'POST', credentials: 'same-origin',
        headers: getStaffHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(Object.assign({ action: 'submit_deposit_proof', depositId: depId, amt, utr, img }, getApiAuthPayload()))
      });
      const out = res ? await res.json().catch(() => null) : null;
      if (!res || !res.ok || !out || !out.ok || !out.depositProof) {
        if (errEl) errEl.textContent = (out && out.error) || tr('Could not submit proof — please retry', 'రుజువు పంపడం విఫలమైంది — మళ్లీ ప్రయత్నించండి');
        if (btn) btn.disabled = false;
        return;
      }
      upsertDepositStateClient(out.deposit || dep, out.depositProof, out._rev);
    } catch (e) {
      if (errEl) errEl.textContent = tr('Network error — please retry', 'నెట్‌వర్క్ లోపం');
      if (btn) btn.disabled = false;
      return;
    }
  } else {
    S.depositProofs = S.depositProofs || [];
    S.depositProofs.push({ id: uid(), depositId: depId, certNo: dep.certNo, mid: dep.mid, type: dep.type || dep.kind || 'fd', amt, utr, img, status: 'pending', d: ist(), ts: Date.now() });
    dep.status = 'pending_verify';
  }
  window._dpProofImg = '';
  closeM();
  toast(tr('Deposit proof submitted for Admin verification ✓', 'డిపాజిట్ రుజువు అడ్మిన్ ధృవీకరణకు పంపబడింది ✓'));
  draw();
}
async function verifyDepositProofAdmin(depId, proofId, act) {
  if (!isStaff() || U.role !== 'a') return;
  if (!takeActionLock('dpf_' + proofId)) return;
  const dp = (S.depositProofs || []).find(x => x && x.id === proofId);
  const dep = (S.deposits || []).find(x => x && x.id === depId);
  if (typeof fetch === 'function') {
    const res = await safeFetch('/api/db', {
      method: 'POST', credentials: 'same-origin',
      headers: getStaffHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(Object.assign({ action: 'verify_deposit_proof', proofId, decision: act === 'verified' ? 'approve' : 'reject' }, getApiAuthPayload()))
    });
    const out = res ? await res.json().catch(() => null) : null;
    if (!res || !res.ok || !out || !out.ok) return toast((out && out.error) || tr('Action failed', 'విఫలమైంది'));
    upsertDepositStateClient(out.deposit || dep, out.depositProof || dp, out._rev);
  } else {
    if (dp) dp.status = act;
    if (dep && act === 'verified' && dp) { dep.totalDeposited = Number(dep.totalDeposited ?? dep.depositedAmt ?? 0) + Number(dp.amt || 0); dep.paidInstallments = Number(dep.paidInstallments || 0) + 1; dep.certIssued = true; dep.status = 'active'; if (!dep.activatedDate) dep.activatedDate = ist(); }
    else if (dep && act === 'rejected' && dep.status === 'pending_verify') { dep.status = 'pending_proof'; dep.certIssued = false; }
  }
  toast(act === 'verified' ? tr('Deposit verified & certificate active ✓', 'డిపాజిట్ ధృవీకరించబడింది ✓') : tr('Deposit proof rejected', 'రుజువు తిరస్కరించబడింది'));
  draw();
}
async function settleDepositPayoutAdmin(depId) {
  if (!isStaff() || U.role !== 'a') return;
  if (!takeActionLock('settle_dep_' + depId)) return;
  const dep = (S.deposits || []).find(x => x && x.id === depId);
  if (!dep) return;
  const payoutUtr = ($('#settle_utr_' + depId)?.value || '').trim();
  if (typeof fetch === 'function') {
    const res = await safeFetch('/api/db', {
      method: 'POST', credentials: 'same-origin',
      headers: getStaffHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(Object.assign({ action: 'settle_deposit_payout', depositId: depId, payoutUtr }, getApiAuthPayload()))
    });
    const out = res ? await res.json().catch(() => null) : null;
    if (!res || !res.ok || !out || !out.ok) return toast((out && out.error) || tr('Settlement failed', 'సెటిల్‌మెంట్ విఫలమైంది'));
    upsertDepositStateClient(out.deposit || dep, null, out._rev);
  } else {
    dep.payoutStatus = 'settled';
    dep.payoutUtr = payoutUtr;
    dep.payoutSettledAt = Date.now();
  }
  toast(tr('Foreclosure payout marked deposited & borrower notified ✓', 'క్లోజర్ చెల్లింపు జమ అయినట్లు గుర్తించబడింది ✓'));
  draw();
}
function viewDepositClosureDetails(depId) {
  const dep = (S.deposits || []).find(x => x && x.id === depId);
  if (!dep) return;
  const met = computeDepositMetricsClient(dep);
  return showDepositClosedPayoutModal(dep, met);
}
function toggleFcPayoutMode(mode) {
  const m = mode === 'bank' ? 'bank' : 'upi';
  window._fcPayoutMode = m;
  const uBox = $('#fc_upi_box'), bBox = $('#fc_bank_box');
  const uBtn = $('#fc_btn_upi'), bBtn = $('#fc_btn_bank');
  if (uBox) uBox.style.display = m === 'upi' ? 'block' : 'none';
  if (bBox) bBox.style.display = m === 'bank' ? 'block' : 'none';
  if (uBtn) uBtn.className = m === 'upi' ? 'pill on' : 'pill';
  if (bBtn) bBtn.className = m === 'bank' ? 'pill on' : 'pill';
}
function showDepositClosedPayoutModal(dep, met) {
  if (!dep) return;
  const pd = dep.payoutDetails || {};
  const cb = dep.closureBreakdown || {};
  const isSettled = dep.payoutStatus === 'settled';
  const depPrincipal = Number(cb.depositedRs ?? (met && met.totalDeposited) ?? dep.totalDeposited ?? 0);
  const earlyInt = Number(cb.accruedInterestRs ?? (met && met.earlyInterest) ?? 0);
  const penAmt = Number(cb.penaltyRs ?? dep.penaltyCharged ?? (met && met.penaltyRs) ?? 0);
  const netAmt = Number(cb.netPayoutRs ?? dep.finalPayout ?? dep.closurePayoutRs ?? (met && met.payoutIfClosedToday) ?? 0);
  const destLabel = pd.label || (pd.mode === 'bank' ? `${pd.bankName || ''} A/C ****${String(pd.accNo || '').slice(-4)} (${pd.ifsc || ''})` : `UPI: ${pd.upiId || 'Registered Account'}`);
  openM(`
    <span class="chip ${isSettled ? 'ok' : 'warn'}">${isSettled ? tr('SETTLEMENT DEPOSITED ✓','సెటిల్‌మెంట్ జమ చేయబడింది ✓') : tr('DEPOSIT CLOSED · PAYOUT SCHEDULED ✓','డిపాజిట్ క్లోజ్ అయింది · చెల్లింపు షెడ్యూల్ చేయబడింది ✓')}</span>
    <h3 style="margin:10px 0 4px">${esc(dep.certNo || dep.id)} · ${isSettled ? tr('Payout Completed','చెల్లింపు పూర్తయింది') : tr('Settlement Scheduled','తుది చెల్లింపు')}</h3>
    <div style="background:rgba(70,211,105,0.12);border:1.5px solid var(--ok);border-radius:10px;padding:14px;margin:10px 0;text-align:center">
      <div style="font-size:12px;text-transform:uppercase;letter-spacing:.8px;color:var(--ok);font-weight:800">${isSettled ? tr('CREDITED TO YOUR ACCOUNT','మీ ఖాతాకు జమ చేయబడింది') : tr('EXPECTED DEPOSIT TIMELINE','డబ్బు జమ అయ్యే సమయం')}</div>
      <div style="font-size:22px;font-weight:900;color:var(--brass);margin:4px 0">${inr(netAmt)}</div>
      <div style="font-size:13.5px;font-weight:700">${isSettled ? tr(`Deposited to your Bank / UPI${dep.payoutUtr ? ' (Ref: ' + esc(dep.payoutUtr) + ')' : ''}.`, `మీ బ్యాంకు ఖాతా / UPI కు జమ చేయబడింది.`) : tr('Will be deposited to your selected Bank / UPI within 24–48 hours.','మీ డబ్బు 24–48 గంటల్లో మీ బ్యాంకు ఖాతా లేదా UPI కి జమ చేయబడుతుంది.')}</div>
    </div>
    <div style="background:var(--well);border:1px solid var(--line);border-radius:8px;padding:12px;font-size:13px;line-height:1.75">
      <div style="display:flex;justify-content:space-between"><span>${tr('Payout Destination','చెల్లింపు ఖాతా')}:</span><b>${esc(destLabel)}</b></div>
      ${pd.holderName ? `<div style="display:flex;justify-content:space-between"><span>${tr('Account Holder','ఖాతాదారుని పేరు')}:</span><b>${esc(pd.holderName)}</b></div>` : ''}
      <div style="display:flex;justify-content:space-between"><span>${tr('Deposited Principal','జమ చేసిన అసలు')}:</span><b>${inr(depPrincipal)}</b></div>
      <div style="display:flex;justify-content:space-between"><span>${tr('Closure Interest','క్లోజర్ వడ్డీ')}:</span><b style="color:var(--ok)">+${inr(earlyInt)}</b></div>
      <div style="display:flex;justify-content:space-between"><span>${tr('Deductions / Penalty','కట్ అయిన ఛార్జీ')}:</span><b style="color:${penAmt > 0 ? 'var(--bad)' : 'var(--ok)'}">-${inr(penAmt)}</b></div>
      <div style="display:flex;justify-content:space-between"><span>${tr('Net Credited Amount','జమ అయ్యే మొత్తం')}:</span><b style="color:var(--ok)">${inr(netAmt)}</b></div>
      <div style="display:flex;justify-content:space-between"><span>${tr('Processing Status','స్థితి')}:</span><span class="chip ${isSettled ? 'ok' : 'warn'}" style="font-size:10px">${isSettled ? tr('SETTLED & DEPOSITED ✓','చెల్లించబడింది ✓') : tr('IN QUEUE · 24–48 HRS','24–48 గంటల్లో జమ')}</span></div>
    </div>
    <div class="row" style="margin-top:14px">
      <button type="button" class="gold grow" onclick="closeM()">${tr('Done ✓','సరే ✓')}</button>
    </div>
  `);
}
function openCloseDepositM(depId) {
  const dep = (S.deposits || []).find(x => x && x.id === depId);
  if (!dep) return;
  const met = computeDepositMetricsClient(dep);
  const isVerifiedDep = ['active', 'matured'].includes(met.effectiveStatus || dep.status);
  if (!isVerifiedDep) {
    return toast(tr('Only verified active or matured deposits can be closed or foreclosed.', 'ధృవీకరించబడిన యాక్టివ్ డిపాజిట్ మాత్రమే క్లోజ్ చేయవచ్చు.'));
  }
  if (met.isLocked15d) {
    openM(`
      <span class="chip warn">${tr('15-DAY FD LOCK-IN ACTIVE','15 రోజుల లాక్-ఇన్ కాలం')}</span>
      <h3 style="margin:8px 0 4px">${esc(dep.certNo || dep.id)} · ${tr('Early Closure Locked for 15 Days','15 రోజుల వరకు క్లోజ్ చేయడం కుదరదు')}</h3>
      <p class="mute" style="font-size:13px;line-height:1.6">${tr(`All Fixed Deposits carry a mandatory 15-day initial lock-in period from verification/opening date (${met.lockAnchorDate || met.startDate}). Only after 15 days can closure / payout options be unlocked.`, `ప్రతి FD ధృవీకరణ / ప్రారంభ తేదీ (${met.lockAnchorDate || met.startDate}) నుండి మొదటి 15 రోజులు లాక్ చేయబడి ఉంటుంది. 15 రోజుల తర్వాతే క్లోజ్ మరియు చెల్లింపు ఆప్షన్లు అందుబాటులోకి వస్తాయి.`)}</p>
      <div style="background:var(--well);border:1px solid var(--line);border-radius:8px;padding:12px;font-size:13px;line-height:1.7">
        <div style="display:flex;justify-content:space-between"><span>${tr('Lock Days Elapsed','గడిచిన లాక్ రోజులు')}:</span><b>${met.lockElapsedDays ?? met.elapsedDays} / 15 ${tr('days','రోజులు')}</b></div>
        <div style="display:flex;justify-content:space-between"><span>${tr('Remaining Lock Period','మిగిలిన లాక్ రోజులు')}:</span><b style="color:var(--warn)">${met.daysUntilUnlock} ${tr('day(s) remaining','రోజులు మిగిలి ఉన్నాయి')}</b></div>
        <div style="display:flex;justify-content:space-between"><span>${tr('Closure & Payout Unlocks On','క్లోజ్ ఆప్షన్ తెరుచుకునే తేదీ')}:</span><b style="color:var(--ok)">${esc(met.unlockDate)}</b></div>
      </div>
      <div class="row" style="margin-top:14px">
        <button type="button" class="gold grow" onclick="closeM()">${tr('Understood','సరే')}</button>
      </div>
    `);
    return;
  }
  window._fcPayoutMode = 'upi';
  openM(`
    <span class="chip ${met.isMatured ? 'ok' : 'bad-t'}">${met.isMatured ? tr('MATURED DEPOSIT CLOSURE (0% FEE)','మెచ్యూర్ డిపాజిట్ క్లోజ్') : tr('PREMATURE FORECLOSURE (-2.0% FEE)','ముందస్తు క్లోజ్ / ఫోర్‌క్లోజర్ (-2.0% ఛార్జీ)')}</span>
    <h3 style="margin:8px 0 4px">${esc(dep.certNo || dep.id)} · ${esc(String(dep.type || dep.kind || 'fd').toUpperCase())}</h3>
    <p class="mute" style="font-size:12px;margin-bottom:10px">${met.isMatured
      ? tr('Full tenure completed. Zero foreclosure charge applies.', 'పూర్తి కాలపరిమితి పూర్తయింది. ఫోర్‌క్లోజర్ ఛార్జీ లేదు.')
      : tr(`This deposit matures on ${met.maturityDate}. Foreclosing early applies a strict ${met.penaltyPct}% charge on principal and reduced early-exit interest.`, `ఈ డిపాజిట్ ${met.maturityDate} న మెచ్యూరి అవుతుంది. ముందే క్లోజ్ చేస్తే అసలుపై ${met.penaltyPct}% ఛార్జీ వర్తిస్తుంది.`)}</p>
    <div style="background:var(--well);border:1px solid var(--line);border-radius:8px;padding:12px;font-size:13px;line-height:1.7">
      <div style="display:flex;justify-content:space-between"><span>${tr('Verified Deposited Principal','ధృవీకరించబడిన అసలు')}:</span><b>${inr(met.totalDeposited)}</b></div>
      <div style="display:flex;justify-content:space-between"><span>${tr('Tenure Elapsed','గడిచిన కాలం')}:</span><b>${met.elapsedDays} / ${met.tenureDays} ${tr('days','రోజులు')}</b></div>
      <div style="display:flex;justify-content:space-between"><span>${met.isMatured ? tr('Matured Interest','మెచ్యూరిటీ వడ్డీ') : tr(`Early-Exit Interest (${met.earlyCloseRatePa}% p.a.)`, `తగ్గిన ముందస్తు వడ్డీ (${met.earlyCloseRatePa}% p.a.)`)}:</span><b style="color:var(--ok)">+${inr(met.earlyInterest)}</b></div>
      <div style="display:flex;justify-content:space-between"><span>${tr('Foreclosure Penalty Charge','ముందస్తు క్లోజ్ ఛార్జీ')} (${met.penaltyPct}%):</span><b style="color:${met.penaltyRs > 0 ? 'var(--bad)' : 'var(--ok)'}">-${inr(met.penaltyRs)}</b></div>
      <div style="display:flex;justify-content:space-between;border-top:1px dashed var(--line-strong);margin-top:6px;padding-top:6px;font-size:15px"><b>${tr('Net Final Settlement Payout','నికర తుది చెల్లింపు మొత్తం')}:</b><b style="color:var(--brass)">${inr(met.payoutIfClosedToday)}</b></div>
    </div>

    <div style="background:var(--well);border:1px solid var(--ok-border);border-left:4px solid var(--ok);border-radius:8px;padding:12px;margin-top:10px">
      <b style="font-size:12.5px">${tr('Where Should We Deposit Your Money? *','డబ్బు ఎక్కడికి జమ చేయాలి? (బ్యాంకు లేదా UPI) *')}</b>
      <div class="mute" style="font-size:11.5px;margin:2px 0 8px">${tr('Your settlement money will be deposited to this destination within 24–48 hours.','మీ తుది మొత్తం 24–48 గంటల్లో ఈ ఖాతా/UPI కి జమ చేయబడుతుంది.')}</div>
      <div class="row" style="gap:6px;margin-bottom:8px">
        <button type="button" id="fc_btn_upi" class="pill on" onclick="toggleFcPayoutMode('upi')">${tr('UPI ID Transfer','UPI ఐడీ ద్వారా')}</button>
        <button type="button" id="fc_btn_bank" class="pill" onclick="toggleFcPayoutMode('bank')">${tr('Bank Account (NEFT/IMPS)','బ్యాంకు ఖాతా ద్వారా')}</button>
      </div>
      <div id="fc_upi_box">
        <label for="fc_upi">${tr('Your Active UPI ID *','మీ UPI ID *')}</label>
        <input id="fc_upi" placeholder="e.g. 9876543210@ybl or name@okaxis">
        <label for="fc_upi_name">${tr('Account Holder Name','ఖాతాదారుని పేరు')}</label>
        <input id="fc_upi_name" placeholder="Name on UPI account">
      </div>
      <div id="fc_bank_box" style="display:none">
        <label for="fc_bank_holder">${tr('Account Holder Name *','ఖాతాదారుని పేరు *')}</label>
        <input id="fc_bank_holder" placeholder="Exact name as per bank passbook">
        <label for="fc_bank_name">${tr('Bank Name *','బ్యాంకు పేరు *')}</label>
        <input id="fc_bank_name" placeholder="e.g. SBI, HDFC, Union Bank">
        <label for="fc_bank_acc">${tr('Bank Account Number *','బ్యాంకు ఖాతా సంఖ్య *')}</label>
        <input id="fc_bank_acc" inputmode="numeric" placeholder="8 to 20 digit Account Number">
        <label for="fc_bank_ifsc">${tr('IFSC Code *','IFSC కోడ్ *')}</label>
        <input id="fc_bank_ifsc" maxlength="11" style="text-transform:uppercase" placeholder="e.g. SBIN0001234">
      </div>
    </div>

    <div style="background:rgba(229,9,20,0.08);border:1px solid rgba(229,9,20,0.35);border-radius:8px;padding:10px 12px;margin-top:10px;font-size:11.5px;line-height:1.5">
      <b>${tr('Foreclosure & Settlement Terms','ఫోర్‌క్లోజర్ నిబంధనలు')}:</b>
      <ul style="margin:4px 0 0;padding-left:16px">
        <li>${tr('Closure is irreversible once submitted; the certificate stops earning interest immediately.','క్లోజ్ చేశాక వడ్డీ నిలిపివేయబడుతుంది మరియు మార్చలేము.')}</li>
        <li>${tr('Premature closure before maturity deducts 2.0% of principal + applies reduced early rate.','మెచ్యూరిటీ ముందు క్లోజ్ చేస్తే 2.0% ఛార్జీ కట్ అవుతుంది.')}</li>
        <li>${tr('Net settlement payout will be deposited to your selected Bank / UPI within 24–48 hours.','తుది మొత్తం 24–48 గంటల్లో మీ బ్యాంకు / UPI కు జమ చేయబడుతుంది.')}</li>
      </ul>
      <label style="display:flex;align-items:flex-start;gap:8px;margin-top:8px;cursor:pointer;font-weight:700">
        <input type="checkbox" id="fc_agree_chk" style="width:auto;margin-top:3px">
        <span>${tr(`I confirm closure of ${dep.certNo || dep.id} (Net payout ${inr(met.payoutIfClosedToday)}, 24–48h deposit to above Bank/UPI) *`, `నిబంధనలు & 24–48 గంటల్లో జమయ్యే మొత్తం ${inr(met.payoutIfClosedToday)} కు అంగీకరిస్తున్నాను *`)}</span>
      </label>
    </div>
    <div class="err" id="fc_err"></div>
    <div class="row" style="margin-top:12px">
      <button type="button" class="ghost" onclick="closeM()">${tr('Cancel','రద్దు')}</button>
      <button type="button" id="fc_confirm_btn" class="bad grow" onclick="executeCloseDeposit('${esc(dep.id)}')">${met.isMatured ? tr('Confirm Matured Closure ✓','మెచ్యూర్ క్లోజ్ నిర్ధారించు ✓') : tr('Confirm Foreclosure & Request Payout ✓','క్లోజ్ నిర్ధారించి చెల్లింపు కోరు ✓')}</button>
    </div>
  `);
}
async function executeCloseDeposit(depId) {
  const dep = (S.deposits || []).find(x => x && x.id === depId);
  if (!dep) return;
  const errEl = $('#fc_err');
  if (errEl) errEl.textContent = '';
  const met = computeDepositMetricsClient(dep);
  if (met && met.isLocked15d) {
    if (errEl) errEl.textContent = tr(`FD is locked for 15 days (${met.daysUntilUnlock} day(s) remaining; unlocks ${met.unlockDate}).`, `FD 15 రోజులు లాక్ చేయబడి ఉంది (${met.daysUntilUnlock} రోజులు మిగిలి ఉన్నాయి).`);
    return;
  }
  const payoutMode = window._fcPayoutMode === 'bank' ? 'bank' : 'upi';
  const payoutPayload = { payoutMode };
  if (payoutMode === 'upi') {
    const upiId = ($('#fc_upi')?.value || '').trim();
    const holderName = ($('#fc_upi_name')?.value || '').trim();
    if (!/^[a-z0-9._-]{2,64}@[a-z0-9]{2,32}$/i.test(upiId)) {
      if (errEl) errEl.textContent = tr('Enter a valid UPI ID (e.g. name@okaxis) for payout.', 'చెల్లింపు కోసం సరైన UPI ID నమోదు చేయండి.');
      return;
    }
    payoutPayload.upiId = upiId;
    payoutPayload.holderName = holderName;
  } else {
    const holderName = ($('#fc_bank_holder')?.value || '').trim();
    const bankName = ($('#fc_bank_name')?.value || '').trim();
    const accNo = ($('#fc_bank_acc')?.value || '').replace(/\s+/g, '');
    const ifsc = ($('#fc_bank_ifsc')?.value || '').trim().toUpperCase();
    if (holderName.length < 2 || bankName.length < 2 || !/^\d{8,20}$/.test(accNo) || !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) {
      if (errEl) errEl.textContent = tr('Enter valid Holder Name, Bank Name, 8-20 digit Account Number & 11-char IFSC.', 'ఖాతాదారుని పేరు, బ్యాంకు పేరు, ఖాతా నంబర్ & IFSC సరిగ్గా నమోదు చేయండి.');
      return;
    }
    Object.assign(payoutPayload, { holderName, bankName, accNo, ifsc });
  }
  if (!Boolean($('#fc_agree_chk')?.checked)) {
    if (errEl) errEl.textContent = tr('Please tick the Foreclosure Terms acceptance checkbox first.', 'దయచేసి ఫోర్‌క్లోజర్ నిబంధనల బాక్స్ ఎంచుకోండి.');
    return;
  }
  const btn = $('#fc_confirm_btn'); if (btn) btn.disabled = true;
  if (typeof fetch === 'function') {
    const res = await safeFetch('/api/db', {
      method: 'POST', credentials: 'same-origin',
      headers: getStaffHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(Object.assign({ action: 'close_deposit', depositId: depId, foreclosureAccepted: true }, payoutPayload, getApiAuthPayload()))
    });
    const out = res ? await res.json().catch(() => null) : null;
    if (!res || !res.ok || !out || !out.ok) {
      if (errEl) errEl.textContent = (out && out.error) || tr('Could not close deposit', 'క్లోజ్ విఫలమైంది');
      if (btn) btn.disabled = false;
      return;
    }
    upsertDepositStateClient(out.deposit || dep, null, out._rev);
  } else {
    dep.status = met.isMatured ? 'closed_matured' : 'closed_early';
    dep.closedAt = Date.now();
    dep.closedDate = ist();
    dep.penaltyCharged = met.penaltyRs;
    dep.finalPayout = met.payoutIfClosedToday;
    dep.closureBreakdown = { depositedRs: met.totalDeposited, accruedInterestRs: met.earlyInterest, earlyCloseRatePa: met.earlyCloseRatePa, penaltyPct: met.penaltyPct, penaltyRs: met.penaltyRs, netPayoutRs: met.payoutIfClosedToday };
    dep.payoutDetails = Object.assign({}, payoutPayload, {
      label: payoutMode === 'upi' ? `UPI: ${payoutPayload.upiId}` : `${payoutPayload.bankName} A/C ****${payoutPayload.accNo.slice(-4)} (${payoutPayload.ifsc})`
    });
    dep.payoutStatus = 'scheduled_24_48h';
  }
  draw();
  showDepositClosedPayoutModal(dep, met);
}
function closeDepositClient(depId) {
  return openCloseDepositM(depId);
}

function printDepositCertificate(depId) {
  const dep = (S.deposits || []).find(x => x && x.id === depId);
  if (!dep) return toast(tr('Deposit record not found', 'డిపాజిట్ కనబడలేదు'));
  const m = mem(dep.mid);
  const met = computeDepositMetricsClient(dep);
  const firm = (S.settings && S.settings.firm) || 'Gangaya Finance';
  const v = m ? vil(m.vid) : null;
  const verifyUrl = buildDocVerifyUrl('vc-' + encodeURIComponent(dep.certNo || dep.id));
  const qrHtml = buildQrSvg(verifyUrl, 96);
  const isVerifiedDep = ['active', 'matured', 'closed_matured', 'closed_early'].includes(met.effectiveStatus || dep.status) && dep.certIssued !== false;
  if (!isVerifiedDep) {
    return openM(`
      <span class="chip warn">${tr('CERTIFICATE NOT YET ISSUED','సర్టిఫికెట్ ఇంకా జారీ కాలేదు')}</span>
      <h3 style="margin:8px 0 4px">${esc(dep.certNo || dep.id)} · ${tr('Admin Payment Confirmation Required','అడ్మిన్ చెల్లింపు నిర్ధారణ అవసరం')}</h3>
      <p class="mute" style="font-size:13px;line-height:1.6">${dep.status === 'pending_proof'
        ? tr('Step 1 (Terms Confirmed) is done. Complete Step 2 (pay via Official UPI QR & upload your 12-digit UTR screenshot) so Admin can verify & issue your Official Certificate PDF.', 'దశ 1 పూర్తయింది. UPI QR ద్వారా చెల్లించి UTR & స్క్రీన్‌షాట్ పంపండి. అడ్మిన్ ధృవీకరించిన తర్వాత సర్టిఫికెట్ జారీ అవుతుంది.')
        : tr('Your payment proof is awaiting Admin verification. Once Admin confirms your payment receipt, your Official QR Certificate PDF is issued automatically.', 'మీ చెల్లింపు రుజువు అడ్మిన్ పరిశీలనలో ఉంది. అడ్మిన్ ధృవీకరించిన వెంటనే అధికారిక సర్టిఫికెట్ PDF జారీ అవుతుంది.')}</p>
      <div class="row" style="margin-top:14px">
        ${dep.status === 'pending_proof' && U.role === 'c' ? `<button type="button" class="gold grow" onclick="closeM();openDepositProofM('${esc(dep.id)}')">${tr('Pay via UPI QR & Submit Proof →','UPI చెల్లింపు & రుజువు పంపు →')}</button>` : ''}
        <button type="button" class="ghost grow" onclick="closeM()">${tr('Close','మూసివేయి')}</button>
      </div>
    `);
  }
  const kindTitle = (dep.type || dep.kind) === 'rd' ? 'RECURRING DEPOSIT (RD) CERTIFICATE' : 'FIXED DEPOSIT (FD) CERTIFICATE';
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(dep.certNo || dep.id)} - ${kindTitle}</title><style>body{font-family:Georgia,serif;background:#fff;color:#111;margin:0;padding:24px} .cert{max-width:740px;margin:0 auto;border:6px double #B8860B;padding:28px;background:#FFFCF5;position:relative} .hdr{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #B8860B;padding-bottom:14px;margin-bottom:18px} h1{margin:4px 0;font-size:24px;color:#8B0000;letter-spacing:1px} .grid{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin:16px 0;font-size:14px} .box{background:#fff;border:1px solid #D8C79B;padding:10px 12px;border-radius:4px} .sig{display:flex;justify-content:space-between;align-items:flex-end;margin-top:34px;font-size:13px} @media print{body{padding:0}.no-p{display:none}}</style></head><body><div class="cert"><div class="hdr"><div><div style="font-size:11px;font-weight:bold;letter-spacing:1.5px;color:#666">${esc(firm.toUpperCase())} · EST. 1992 · ANDHRA PRADESH</div><h1>${kindTitle}</h1><div style="font-size:12px;color:#555">Certificate No: <b>${esc(dep.certNo || dep.id)}</b> · Issued: ${esc(met.startDate)}</div></div><div style="text-align:center">${qrHtml}<div style="font-size:9px;margin-top:2px;font-weight:bold">Scan for Live FD/RD Status<br><code>#vc-${esc(dep.certNo || dep.id)}</code></div></div></div><p style="font-size:15px;line-height:1.6">This certifies that <b>${esc(m ? m.name : dep.mid)}</b> (Mobile: <b>${esc(m ? m.phone : '-')}</b>, Village: <b>${esc(v ? vl(v) : '-')}</b>) holds an official <b>${esc(dep.planCode || dep.planId || '')}</b> deposit account bearing Certificate Number <b>${esc(dep.certNo || dep.id)}</b> with ${esc(firm)}.</p><div class="grid"><div class="box"><b>Deposited / Verified Amount:</b><br><span style="font-size:20px;color:#0A7E2E">${inr(met.totalDeposited)}</span></div><div class="box"><b>Guaranteed Interest Rate:</b><br><span style="font-size:20px;color:#8B0000">${met.ratePct}% p.a.</span> <small>(Outside Banks ~${met.bankRatePct}%)</small></div><div class="box"><b>Fixed Maturity Date:</b><br><b>${esc(met.maturityDate)}</b> (${met.tenureDays} days)</div><div class="box"><b>Projected Maturity Value:</b><br><span style="font-size:20px">${inr(met.maturityValue)}</span> <small>(+${inr(met.bankExtraRs)} over bank)</small></div></div><p style="font-size:12px;color:#444;border-top:1px dashed #ccc;padding-top:10px"><b>Terms &amp; Premature Closure Policy:</b> Deposit earns ${met.ratePct}% p.a. upon completing full fixed tenure through ${esc(met.maturityDate)}. Early withdrawal / premature closure prior to maturity carries a <b>${met.penaltyPct}% premature closure charge</b> and reduced interest payout. Full maturity payout carries 0% closure charge.</p><div class="sig"><div>Account Status: <b>${esc(String(dep.status || 'active').toUpperCase())}</b></div><div style="text-align:right"><b>Authorised Signatory</b><br>${esc(firm)}</div></div><div class="no-p" style="text-align:center;margin-top:20px"><button onclick="window.print()" style="padding:10px 20px;background:#8B0000;color:#fff;border:none;border-radius:4px;cursor:pointer;font-weight:bold">Print / Save Certificate PDF</button></div></div></body></html>`;
  if (typeof window !== 'undefined' && typeof window.open === 'function') {
    const w = window.open('', '_blank', 'width=820,height=720');
    if (w) { w.document.open(); w.document.write(html); w.document.close(); setTimeout(() => { try { w.print(); } catch (e) {} }, 250); return; }
  }
  openM(html);
}
function verifyDepositCertView(certNo) {
  const cClean = String(certNo || '').trim().toUpperCase();
  const localDep = (S.deposits || []).find(d => d && String(d.certNo || '').toUpperCase() === cClean);
  const vr = typeof window !== 'undefined' && window.__verifiedCerts && window.__verifiedCerts[cClean];
  if (!vr && cClean && typeof safeFetch === 'function') {
    window.__verifiedCerts = window.__verifiedCerts || {};
    if (window.__verifyingCertNo !== cClean) {
      window.__verifyingCertNo = cClean;
      safeFetch('/api/db?verifyCert=' + encodeURIComponent(cClean) + '&t=' + Date.now(), { cache: 'no-store', credentials: 'same-origin' })
        .then(r => safeJson(r))
        .then(out => { window.__verifyingCertNo = ''; window.__verifiedCerts[cClean] = (out && out.ok) ? out : { ok: false }; draw(); })
        .catch(() => { window.__verifyingCertNo = ''; });
    }
  }
  const srcDep = (vr && vr.ok) ? vr : localDep;
  const dObj = srcDep ? computeDepositMetricsClient(srcDep) : null;
  const okFound = Boolean(localDep || (vr && vr.ok));
  const syncTxt = (vr && vr.syncedAt) ? (new Date(vr.syncedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) + ' IST') : '';
  const curEffStatus = (dObj && dObj.effectiveStatus) || (vr && vr.status) || (localDep && localDep.status) || 'active';
  return head(tr('FD / RD Certificate Verification','FD / RD సర్టిఫికెట్ ధృవీకరణ'), '') + `<main><div class="card" style="max-width:520px;margin:20px auto;border-top:4px solid ${okFound ? 'var(--ok)' : 'var(--bad)'}">
    ${okFound ? `
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;margin-bottom:8px">
        <span class="chip ok">${tr('VERIFIED OFFICIAL FD / RD CERTIFICATE ✓','ధృవీకరించబడిన డిపాజిట్ సర్టిఫికెట్ ✓')}</span>
        ${syncTxt ? `<span class="mute" style="font-size:11px">Live: ${esc(syncTxt)}</span>` : ''}
      </div>
      <h2 style="margin:6px 0 10px">${esc((vr && vr.certNo) || (localDep && localDep.certNo) || cClean)}</h2>
      ${(vr && vr.maskedName) ? `<div class="item"><span>${tr('Account Holder','ఖాతాదారు')}</span><b>${esc(vr.maskedName)}${vr.village ? ' · ' + esc(vr.village) : ''}</b></div>` : ''}
      <div class="item"><span>${tr('Deposit Type & Plan','రకం & ప్లాన్')}</span><b>${esc(String((vr && vr.type) || (localDep && (localDep.type || localDep.kind))).toUpperCase())} (${esc((vr && vr.planCode) || (localDep && (localDep.planCode || localDep.planId)))})</b></div>
      <div class="item"><span>${tr('Verified Deposited Principal','ధృవీకరించిన డిపాజిట్ మొత్తం')}</span><b>${inr(vr && vr.ok ? vr.totalDeposited : dObj.totalDeposited)}</b></div>
      <div class="item"><span>${tr('Accrued Interest Up To Today','నేటి వరకు వచ్చిన వడ్డీ')}</span><b style="color:var(--ok)">+${inr(vr && vr.ok ? Number(vr.accruedInterestNow || 0) : dObj.accruedInterestNow)}</b></div>
      <div class="item"><span>${tr('Live Current Value Today','ప్రస్తుత మొత్తం విలువ')}</span><b style="color:var(--ok);font-size:17px">${inr(vr && vr.ok ? Number(vr.currentValueRs || 0) : dObj.currentValueRs)}</b></div>
      <div class="item"><span>${tr('Interest Rate','వడ్డీ రేటు')}</span><b>${(vr && vr.ok ? vr.ratePa : dObj.ratePct)}% p.a.</b></div>
      <div class="item"><span>${tr('Maturity Date & Projected Value','మెచ్యూరిటీ తేదీ & మొత్తం')}</span><b>${esc(vr && vr.ok ? vr.maturityDate : dObj.maturityDate)} · ${inr(vr && vr.ok ? Number(vr.expectedMaturityAmt || 0) : dObj.maturityValue)}</b></div>
      <div class="item"><span>${tr('Live Account Status','తాజా స్థితి')}</span><b>${esc(String(curEffStatus).toUpperCase())}</b></div>
      ${((vr && vr.closedDate) || (localDep && localDep.closedDate)) ? `<div class="item"><span>${tr('Closure Settlement','క్లోజర్ సెటిల్‌మెంట్')}</span><b>Closed ${esc((vr && vr.closedDate) || localDep.closedDate)} · Payout ${inr((vr && vr.finalPayout) || localDep.finalPayout || 0)} (${esc(String((vr && vr.payoutStatus) || localDep.payoutStatus || 'scheduled').toUpperCase())})</b></div>` : ''}
      ${(vr && vr.verifiedReceiptsCount !== undefined) ? `<div class="item"><span>${tr('Verified UPI Receipts & KYC','ధృవీకరించిన రసీదులు & KYC')}</span><b>${Number(vr.verifiedReceiptsCount)} receipts · KYC ${vr.kycVerified ? 'Verified ✓' : 'On File'}</b></div>` : ''}
    ` : `<span class="chip bad-t">${tr('CERTIFICATE NOT FOUND OR VERIFYING...','సర్టిఫికెట్ కనుగొనబడలేదు')}</span><p class="mute" style="margin-top:8px">${tr('Checking certificate record against Gangaya Finance live ledger...','సర్వర్‌లో సర్టిఫికెట్ వివరాలను తనిఖీ చేస్తోంది...')}</p>`}
    <div class="row no-print" style="margin-top:14px">
      ${typeof safeFetch === 'function' ? `<button class="ghost" onclick="if(window.__verifiedCerts)delete window.__verifiedCerts['${esc(cClean)}'];draw()">↻ ${tr('Refresh Live FD/RD Data','తాజా FD/RD వివరాలు')}</button>` : ''}
      <button class="gold grow" onclick="goHomeClean(false)">${tr('Back to home','హోమ్‌కు తిరిగి వెళ్లు')}</button>
    </div>
  </div></main>`;
}

async function setAppStatusAdmin(appId, status) {
  if (!isStaff() || U.role !== 'a') return;
  const app = (S.applications || []).find(a => a && a.id === appId);
  if (app) { app.status = status; app.updatedAt = Date.now(); }
  if (typeof fetch === 'function') {
    await safeFetch('/api/db', { method: 'POST', credentials: 'same-origin', headers: getStaffHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify(Object.assign({ action: 'update_application_status', applicationId: appId, status }, getApiAuthPayload())) }).catch(() => {});
  } else {
    save({ immediate: true });
  }
  toast(tr(`Application marked ${status.replace('_', ' ')} ✓`, `దరఖాస్తు స్టేటస్ మార్చబడింది ✓`));
  draw();
}
async function saveLateFeeConfigAdmin() {
  if (!isStaff() || U.role !== 'a') return;
  const lateFeeConfig = {
    enabled: Boolean($('#lf_enabled')?.checked),
    graceDays: Math.max(0, Math.min(30, Number($('#lf_grace')?.value || 3))),
    feePerWeekRs: Math.max(0, Math.min(2000, Number($('#lf_fee')?.value || 50))),
    maxCapPct: Math.max(0, Math.min(30, Number($('#lf_cap')?.value || 10)))
  };
  S.settings = S.settings || {};
  S.settings.lateFeeConfig = lateFeeConfig;
  if (typeof fetch === 'function') {
    await safeFetch('/api/db', { method: 'POST', credentials: 'same-origin', headers: getStaffHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify(Object.assign({ action: 'save_late_fee_config', lateFeeConfig }, getApiAuthPayload())) }).catch(() => {});
  }
  save({ immediate: true });
  toast(tr('Automated late-fee rules saved ✓', 'ఆలస్యపు రుసుము నియమాలు సేవ్ అయ్యాయి ✓'));
  draw();
}

/* Privacy */
function privacyView(){const P=[[tr('Who we are','మేము ఎవరు'),tr('Gangaya Finance is a private village micro-credit and ledger management initiative in Andhra Pradesh (not a bank or RBI-regulated NBFC). Borrowers and local field teams should ensure mutual written consent and compliance with applicable Andhra Pradesh money-lending rules.','గంగయ్య ఫైనాన్స్ ఆంధ్రప్రదేశ్‌లోని ప్రైవేట్ గ్రామీణ మైక్రో-క్రెడిట్ సేవ. ఇది బ్యాంకు లేదా RBI సంస్థ కాదు. వర్తించే స్థానిక చట్టాలకు అనుగుణంగా పరస్పర సమ్మతితో నిర్వహిస్తాము.')],[tr('What we collect (DPDP Act 2023 Minimization)','మేము సేకరించేవి (DPDP 2023)'),tr('We practice strict data minimization: your name, 10-digit mobile number, village, occupation, Date of Birth (age/reset security), loan/repayment records, 12-digit UTR & payment images (max 2MB PNG/JPEG/WebP), and optional KYC address or masked last-4 reference digits. Full 12-digit Aadhaar numbers are never stored.','పేరు, మొబైల్ నంబర్, గ్రామం, వృత్తి, పుట్టిన తేదీ, రుణ/చెల్లింపు వివరాలు, 12-అంకెల UTR & రుజువు ఫోటోలు మరియు ఐచ్ఛికంగా చిరునామా / చివరి 4 అంకెలు మాత్రమే తీసుకుంటాము. పూర్తి ఆధార్ నంబర్ ఎప్పుడూ నిల్వ చేయబడదు.')],[tr('Why we use it & Data Retention','వినియోగం & కాలపరిమితి'),tr('Exclusively to manage your active Khata ledger, issue QR-verified digital receipts, send repayment alerts via our verified notification desk, and prevent unauthorized logins. We never sell personal data or run third-party ad trackers.','మీ ఖాతా నిర్వహణ, QR రసీదులు, చెల్లింపు అలర్ట్స్ మరియు మోస నివారణ కోసం మాత్రమే ఉపయోగిస్తాము. మీ డేటాను అమ్మము.')],[tr('DPDP Data Principal Rights & Access','DPDP హక్కులు & గోప్యత'),tr('Under India\'s Digital Personal Data Protection (DPDP) Act 2023, borrowers may request access, correction, consent withdrawal, or erasure after clearing open dues via the Helpdesk & Support tab. Borrowers can never view other members\' records (enforced server-side), and shared receipt URLs display only masked initials, amount, date, and mode.','DPDP చట్టం 2023 ప్రకారం రుణగ్రహీతలు హెల్ప్‌డెస్క్ ద్వారా తమ డేటా సవరణ, సమ్మతి ఉపసంహరణ లేదా ఖాతా క్లియరెన్స్ తర్వాత తొలగింపు కోరవచ్చు. ఇతర సభ్యుల రికార్డులు ఎవరికీ కనిపించవు.')]];
return head(tr('Privacy Policy','గోప్యతా విధానం'),'')+`<main><div class="card"><h2>${tr('Privacy Policy','గోప్యతా విధానం')}</h2><p class="mute">${tr('Last updated: 2026-10-01 · Andhra Pradesh','చివరి నవీకరణ: 2026-10-01 · ఆంధ్రప్రదేశ్')}</p>${P.map(x=>`<div style="margin:14px 0"><b>${esc(x[0])}</b><p class="mute" style="margin:4px 0">${esc(x[1])}</p></div>`).join('')}<div class="row no-print" style="margin-top:16px"><button class="gold grow" onclick="goHomeClean(false)">${tr('Go back','వెనక్కి వెళ్లు')}</button></div></div></main>`}

const note=(mid,en,te)=>S.notifs.push({id:uid(),mid,ts:Date.now(),read:false,en,te});
const sc=s=>`<span class="chip ${s==='approved'||s==='resolved'?'ok':s==='rejected'?'bad-t':'warn'}">${{pending:tr('Pending','పెండింగ్'),waiting:tr('Arranging Funds','నిధుల సర్దుబాటు'),approved:tr('Approved','ఆమోదించబడింది'),rejected:tr('Rejected','తిరస్కరించబడింది'),open:tr('Open','తెరిచి ఉంది'),resolved:tr('Resolved','పరిష్కరించబడింది')}[s]||s}</span>`;
const safeDraw=()=>{const f=document.activeElement;if(f&&/INPUT|TEXTAREA|SELECT/.test(f.tagName))return;draw()};

function vNf(){
  const all = getAdminNotificationsFeed();
  const prevSeenTs = Number((typeof window !== 'undefined' && window.__admNfPrevSeenTs) || getAdminNotifsSeenTs() || 0);
  if (typeof window !== 'undefined' && !_isTestMode) {
    markAdminNotifsSeen(false);
  }
  const f = (typeof window !== 'undefined' && window.admNfFilter) || 'all';
  const nfQ = (typeof window !== 'undefined' && window.admNfQ) ? String(window.admNfQ).trim().toLowerCase() : '';
  const filtered = all.filter(it => {
    if (f === 'unread' && !(it.unread || (it.ts && it.ts > prevSeenTs))) return false;
    if (f === 'borrower' && it.kind !== 'borrower') return false;
    if (f === 'official' && it.kind !== 'official') return false;
    if (f === 'security' && it.kind !== 'security') return false;
    if (nfQ && !`${it.who} ${it.phone} ${it.title} ${it.tag}`.toLowerCase().includes(nfQ)) return false;
    return true;
  });
  const paged = filtered.length ? renderListSliceWithPager('adm_nf_list', filtered, it => {
    const isFresh = Boolean(it.ts && it.ts > prevSeenTs);
    return `<div class="item gf-cv-row" style="${isFresh ? 'border-left:3px solid var(--brass);background:var(--well);' : ''}">
      <div style="min-width:0;flex:1">
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
          ${isFresh ? `<span class="chip" style="border-color:var(--brass);color:var(--brass);font-size:10px">${tr('JUST VIEWED','ఇప్పుడే చూసినది')}</span>` : ''}
          <span class="chip ${it.kind==='security'?'warn':it.kind==='official'?'ok':''}" style="font-size:10px">${esc(it.tag)}</span>
          <b>${esc(it.who)}</b>
          ${it.phone ? `<span class="mute" style="font-size:12px">· ${esc(it.phone)}</span>` : ''}
        </div>
        <div style="margin-top:4px;font-size:13.5px">${esc(it.title)}</div>
        <div class="mute" style="font-size:11.5px;margin-top:2px">${it.ts ? new Date(it.ts).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : '-'}</div>
      </div>
      <div class="row" style="gap:6px;flex-shrink:0">
        ${it.mid ? `<button type="button" class="ghost" style="font-size:11.5px;padding:4px 9px" onclick="window.suM='${esc(it.mid)}';go('su')">${tr('Chat','చాట్')}</button>` : ''}
        ${it.mid ? `<button type="button" class="ghost" style="font-size:11.5px;padding:4px 9px" onclick="viewCustomerDetailsM('${esc(it.mid)}')">${tr('Details','వివరాలు')}</button>` : ''}
        ${!it.mid && it.goTab ? `<button type="button" class="ghost" style="font-size:11.5px;padding:4px 9px" onclick="go('${esc(it.goTab)}')">${tr('Open','తెరువు')}</button>` : ''}
      </div>
    </div>`;
  }, { limit: 10 }) : null;
  const unreadNow = all.filter(x => x.unread).length;
  return `${renderMemberAutocompleteDatalist()}
    <div class="card" style="border-top:3px solid var(--brass)">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:12px">
        <div>
          <h2 style="font-size:22px;margin:0">${tr('Admin Notifications Center','అడ్మిన్ నోటీసుల కేంద్రం')}</h2>
          <p class="mute" style="margin:2px 0 0;font-size:13px">${tr('All borrower reminders, official Admin notices, field requests, and security alerts.','అన్ని రుణగ్రహీత నోటీసులు, అధికారిక సందేశాలు మరియు భద్రతా హెచ్చరికలు.')}</p>
        </div>
        <div class="row" style="gap:8px;align-items:center">
          <span class="chip ok">${all.length} ${tr('Total · Viewed ✓','మొత్తం · చూసినవి ✓')}</span>
          ${unreadNow ? `<button type="button" class="gold" onclick="markAdminNotifsSeen(true)">${tr('Reset Unread Count ✓','కౌంట్ రీసెట్ ✓')}</button>` : ''}
        </div>
      </div>
      <div class="row" style="margin-bottom:10px;gap:8px">
        <input id="adm_nf_q" class="grow" list="gf_mem_ac" data-live="1" value="${esc(nfQ)}" placeholder="${tr('Search customer, message, or alert...','కస్టమర్ పేరు లేదా నోటీసు వెతకండి...')}" oninput="const v=this.value;if(typeof window!=='undefined')window.admNfQ=v;debounceInput('adm_nf_q',()=>{draw();},200)">
      </div>
      <div class="pills" style="margin-bottom:12px">
        ${[
          ['all', tr('All','అన్నీ'), all.length],
          ['borrower', tr('Borrower Notices','రుణగ్రహీత'), all.filter(x=>x.kind==='borrower').length],
          ['official', tr('Official & Fields','అధికారిక & వివరాలు'), all.filter(x=>x.kind==='official').length],
          ['security', tr('Security & Audit','భద్రత & ఆడిట్'), all.filter(x=>x.kind==='security').length]
        ].map(([k,lbl,cnt])=>`<button type="button" class="pill ${f===k?'on':''}" onclick="if(typeof window!=='undefined')window.admNfFilter='${k}';draw()">${lbl} (${cnt})</button>`).join('')}
      </div>
      ${paged ? (paged.html + paged.pagerHtml) : emptyStateHtml({
        compact: true,
        tag: tr('NO NOTIFICATIONS','నోటీసులు లేవు'),
        title: tr('No notifications match this filter','ఈ ఫిల్టర్‌లో నోటీసులు లేవు'),
        desc: tr('Borrower alerts, reminders, and security events will appear here.', 'రుణగ్రహీత అలర్ట్స్ మరియు భద్రతా వివరాలు ఇక్కడ కనిపిస్తాయి.'),
        actionsHtml: (f!=='all'||nfQ)?`<button type="button" class="gold" onclick="window.admNfFilter='all';window.admNfQ='';draw()">${tr('Show All','అన్నీ చూడు')}</button>`:''
      })}
    </div>
  `;
}

function vSu(){
  const suQ=(typeof window!=='undefined'&&window.suQ)?String(window.suQ).trim().toLowerCase():'';
  const allActive=active().slice();
  const chatOf=k=>Array.isArray(S.chats&&S.chats[k])?S.chats[k]:[];
  const lastOf=k=>{const arr=chatOf(k);return arr.length?arr[arr.length-1]:{};};
  const unseenCountOf=k=>chatOf(k).filter(m=>isIncomingChatMsg(m)&&!m.seenByAdmin).length;
  const needsReply=k=>unseenCountOf(k)>0;
  const baseIds=allActive.map(m=>m.id);
  for(const k of Object.keys(S.chats||{})){
    if((S.chats[k]||[]).length&&mem(k)&&!baseIds.includes(k))baseIds.push(k);
  }
  const filteredIds=baseIds.filter(k=>{
    const m=mem(k);
    if(!m)return false;
    if(!suQ)return true;
    const v=vil(m.vid);
    return `${nm(m)} ${m.phone||''} ${vl(v)}`.toLowerCase().includes(suQ);
  });
  const ids=filteredIds.slice().sort((a,b)=>{
    const na=needsReply(a)?1:0,nb=needsReply(b)?1:0;
    if(nb!==na)return nb-na;
    const ca=chatOf(a).length?1:0,cb=chatOf(b).length?1:0;
    if(cb!==ca)return cb-ca;
    if(ca&&cb)return (lastOf(b).ts||0)-(lastOf(a).ts||0);
    return nm(mem(a)).localeCompare(nm(mem(b)));
  });
  const sel=(window.suM&&mem(window.suM))?window.suM:ids[0];
  if (sel && typeof window !== 'undefined' && !_isTestMode) {
    window.suM = sel;
    markSupportSeen(sel);
  }
  const selMem=sel?mem(sel):null;
  const selVil=selMem?vil(selMem.vid):null;
  return `${renderMemberAutocompleteDatalist()}<div class="row" style="align-items:flex-start">
    <div class="card" style="min-width:240px;flex:0 0 280px">
      <div style="font-size:11px;font-weight:800;letter-spacing:.8px;text-transform:uppercase;color:var(--brass);margin-bottom:8px">${tr('All Customers & Support','అందరు కస్టమర్లు & చాట్')} (${ids.length})</div>
      <input id="su_q" list="gf_mem_ac" data-live="1" value="${esc((typeof window!=='undefined'&&window.suQ)||'')}" placeholder="${tr('Search customer name / phone...','పేరు లేదా మొబైల్ వెతకండి...')}" style="margin-bottom:8px" oninput="const val=this.value;if(typeof window!=='undefined')window.suQ=val;debounceInput('su_q',()=>{draw();const i=$('#su_q');if(i){i.focus();try{const len=i.value.length;i.setSelectionRange(len,len);}catch(e){}}},200)">
      <div style="max-height:420px;overflow:auto">
      ${ids.map(k=>{
        const m=mem(k),v=vil(m.vid),unseen=unseenCountOf(k),wait=unseen>0;
        return `<button class="pill ${k===sel?'on':''}" style="display:flex;justify-content:space-between;align-items:center;width:100%;margin-bottom:6px;text-align:left;gap:6px" onclick="window.suM='${k}';markSupportSeen('${k}');draw()"><span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"><b>${esc(nm(m))}</b><div class="mute" style="font-size:10.5px">${esc(vl(v))} · ${esc(m.phone||'')}</div></span><span style="font-size:10px;padding:2px 6px;border-radius:4px;flex-shrink:0;background:${wait?'rgba(229,9,20,0.2)':k===sel?'rgba(70,211,105,0.14)':'rgba(255,255,255,0.08)'};color:${wait?'#ff7b72':k===sel?'var(--ok)':'var(--mute)'}">${wait?unseen:tr('Chat','చాట్')}</span></button>`;
      }).join('')||emptyStateHtml({compact:true,tag:tr('NO CUSTOMERS','సభ్యులు లేరు'),title:tr('No matching customers','సరిపోలే కస్టమర్లు లేరు'),desc:tr('Clear the search filter or add members first.','శోధన మార్చండి లేదా ముందుగా సభ్యులను చేర్చండి.')})}
      </div>
    </div>
    <div class="card grow">
      ${selMem?`<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;border-bottom:1px solid var(--line);padding-bottom:10px;margin-bottom:10px">
        <div>
          <h3 style="margin:0">${esc(nm(selMem))}</h3>
          <div class="mute" style="font-size:12px">${esc(selMem.phone||'')} · ${esc(vl(selVil))}${selMem.email?' · '+esc(selMem.email):''}</div>
        </div>
        <button type="button" class="ghost" style="font-size:11.5px;padding:5px 10px" onclick="viewCustomerDetailsM('${esc(selMem.id)}')">${tr('Customer Details','కస్టమర్ వివరాలు')}</button>
      </div>${chatBox(sel,'a')}${aiWidgetHtml('staff', sel)}`:emptyStateHtml({compact:true,tag:tr('INBOX','ఇన్‌బాక్స్'),title:tr('Select a customer to message','సందేశం పంపడానికి కస్టమర్‌ను ఎంచుకోండి'),desc:tr('Pick any customer name from the left list to start or continue a conversation.','ఎడమ వైపు నుండి ఏ కస్టమర్ పేరునైనా ఎంచుకుని సందేశం పంపండి.')})+aiWidgetHtml('staff')}
    </div>
  </div>`;
}
const bugUI=m=>`<div class="card"><h3>${tr('Report a problem','సమస్యను నివేదించండి')}</h3><textarea id="bt" rows="2" maxlength="500" data-live="1" placeholder="${tr('Describe any issue or feedback...','మీ సమస్య లేదా సూచనను రాయండి...')}"></textarea><div class="row" style="margin:10px 0"><button class="ghost" onclick="bugS('${m.id}')">${tr('Submit report','నివేదిక పంపు')}</button></div>${S.bugs.filter(b=>b.mid===m.id).reverse().map(b=>`<div class="item"><span>${esc(b.text)}${b.reply?' · '+esc(b.reply):''}</span>${sc(b.status)}</div>`).join('')}</div>`;
function bugS(id){const t=$('#bt').value.trim().slice(0,500);if(!t)return toast(tr('Please describe the issue first.','దయచేసి ముందుగా సమస్యను రాయండి.'));const bObj={id:uid(),mid:id,text:t,status:'open',reply:'',ts:Date.now()};S.bugs.push(bObj);syncAndNotifyAdmin('bug_report',bObj);toast(tr('Report sent','నివేదిక పంపబడింది'));draw()}
/* ---------- Bug Reports & Interactive Admin Reply Workflow ---------- */
window.bugFilter = window.bugFilter || 'all';

function vBg() {
  const B = S.bugs.slice().reverse();
  const filter = window.bugFilter || 'all';
  const displayed = filter === 'all' ? B : filter === 'open' ? B.filter(b => b.status === 'open') : B.filter(b => b.status === 'resolved');

  const bgPaged = displayed.length ? renderListSliceWithPager('bg_list', displayed, b => {
    const m = mem(b.mid);
    const v = m ? vil(m.vid) : { name: '-', te: '-' };
    const isOpen = b.status === 'open';
    return `
      <div class="item gf-cv-row" style="flex-direction:column;align-items:stretch;background:var(--paper);border:1.5px solid var(--line);border-radius:8px;padding:16px;margin-bottom:12px">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:8px">
          <div>
            <b style="font-size:15px">${esc(nm(m || { name: 'Borrower', te: '' }))}</b>
            <div class="mute">${m ? esc(m.phone) + ' · ' + esc(vl(v)) : ''}${b.ts ? ' · ' + new Date(b.ts).toLocaleDateString('en-IN') : ''}</div>
          </div>
          <div>${sc(b.status)}</div>
        </div>

        <div style="background:var(--card);border:1px solid var(--line);border-radius:6px;padding:12px;margin:10px 0;font-size:14px">
          <b>${tr('Reported Issue', 'సమస్య')}:</b> ${esc(b.text)}
        </div>

        ${b.reply ? `
          <div style="background:rgba(245,158,11,0.1);border-left:3px solid var(--brass);border-radius:4px;padding:10px 12px;margin-bottom:10px;font-size:13px">
            <b style="color:var(--brass)">${tr('Staff Reply', 'అడ్మిన్ సమాధానం')}:</b> ${esc(b.reply)}
          </div>
        ` : ''}

        <div class="row" style="margin-top:4px">
          <input class="grow" id="br_${b.id}" data-live="1" placeholder="${tr('Type official reply to borrower...', 'రుణగ్రహీతకు సమాధానం టైప్ చేయండి...')}" value="${esc(b.reply || '')}">
          <button class="ghost" onclick="bugR('${b.id}', false)">${tr('Send Reply', 'సమాధానం పంపు')}</button>
          ${isOpen ? `<button class="gold" onclick="bugR('${b.id}', true)">${tr('Reply & Resolve ✓', 'పరిష్కరించు ✓')}</button>` : `<button class="ghost" onclick="bugReopen('${b.id}')">${tr('Re-open', 'మళ్లీ తెరువు')}</button>`}
        </div>
      </div>
    `;
  }, { limit: 10 }) : null;
  const kycDirPaged = renderListSliceWithPager('bg_kyc_dir', active(), m => {
    const k = (S.kyc || {})[m.id];
    const kOk = Boolean(k && k.status === 'verified' && !k.redo);
    const kSub = Boolean(k && k.status === 'submitted' && !k.redo);
    return `<div class="item gf-cv-row" style="flex-wrap:wrap;gap:8px">
      <div>
        <b>${esc(nm(m))}</b> · ${esc(m.phone)} · <span class="mute">${esc(vl(vil(m.vid)))}</span>
        <span class="chip ${kOk?'ok':kSub?'warn':''}" style="font-size:10px">${kOk ? 'KYC Verified ✓' : kSub ? 'KYC Submitted' : tr('Profile Only','ప్రొఫైల్ మాత్రమే')}</span>
        <div class="mute" style="font-size:12px;margin-top:2px"><b>DOB:</b> ${esc(m.dob || '-')} · <b>${tr('Email','ఈమెయిల్')}:</b> ${esc(m.email || '-')} · <b>${tr('Occ','వృత్తి')}:</b> ${esc(m.occupation || '-')} · <b>Aadhaar:</b> XXXX-${esc((k && k.aadhaar) || m.aadhaarLast4 || 'XXXX')}</div>
      </div>
      <div class="row">
        <button class="gold" onclick="viewCustomerDetailsM('${m.id}')">${tr('Customer Details','కస్టమర్ వివరాలు')}</button>
        <button class="ghost" onclick="kycM('${m.id}')">${tr('KYC / Docs','KYC / డాక్స్')}</button>
      </div>
    </div>`;
  }, { limit: 10 });

  return `
    <div class="card" style="border-top:3px solid var(--brass)">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
        <div>
          <h2 style="font-size:22px">${tr('Borrower Helpdesk & Bug Reports', 'సమస్యలు & బగ్ నివేదికలు')}</h2>
          <p class="mute">${tr('Review feedback, report resolutions, and send direct replies to borrowers.', 'సమస్యలను సమీక్షించి రుణగ్రహీతలకు ప్రత్యుత్తరం పంపండి.')}</p>
        </div>
        <div class="pills" style="margin:0">
          <button class="pill ${filter==='all'?'on':''}" onclick="window.bugFilter='all';draw()">${tr('All', 'అన్నీ')} (${B.length})</button>
          <button class="pill ${filter==='open'?'on':''}" onclick="window.bugFilter='open';draw()">${tr('Open', 'తెరిచి ఉన్నవి')} (${B.filter(b=>b.status==='open').length})</button>
          <button class="pill ${filter==='resolved'?'on':''}" onclick="window.bugFilter='resolved';draw()">${tr('Resolved', 'పరిష్కరించబడినవి')} (${B.filter(b=>b.status==='resolved').length})</button>
        </div>
      </div>

      <div style="margin-top:16px">
        ${bgPaged ? (bgPaged.html + bgPaged.pagerHtml) : emptyStateHtml({
          compact: true,
          tag: filter !== 'all' ? tr('NO FILTER MATCHES', 'నివేదికలు లేవు') : tr('HELPDESK CLEAR', 'సమస్యలు లేవు'),
          title: filter !== 'all' ? tr('No reports match this status filter', 'ఈ ఫిల్టర్‌లో నివేదికలు లేవు') : tr('No bug reports or issues submitted yet', 'ఇంకా ఎటువంటి సమస్యలు నివేదించబడలేదు'),
          desc: filter !== 'all' ? tr('Switch back to All to inspect every submitted report.', 'అన్ని నివేదికలను చూడటానికి All ఎంచుకోండి.') : tr('Borrower bug reports and issue tickets will show here.', 'రుణగ్రహీతలు పంపిన సమస్యల వివరాలు ఇక్కడ కనిపిస్తాయి.'),
          actionsHtml: filter !== 'all' ? `<button class="gold" onclick="window.bugFilter='all';draw()">${tr('Show All Reports','అన్నీ చూడు')}</button>` : ''
        })}
      </div>
    </div>

    <!-- Fixed Deposit (FD) & Recurring Deposit (RD) Proofs & Certificate Desk -->
    ${renderAdminDepositDeskHtml()}

    <!-- Full Customer KYC & Identity Directory -->
    <div class="card" style="margin-top:14px">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px">
        <div>
          <h3 style="margin:0">${tr('Customer KYC & Personal Details Directory','కస్టమర్ KYC & పూర్తి వివరాల డైరెక్టరీ')}</h3>
          <p class="mute" style="margin:2px 0 0;font-size:12.5px">${tr('Inspect any customer\'s DOB, address, occupation, Aadhaar reference, and uploaded KYC photos.','ప్రతి కస్టమర్ యొక్క పుట్టిన తేదీ (DOB), చిరునామా, ఆధార్ నం. మరియు KYC పత్రాలను ఇక్కడ చూడండి.')}</p>
        </div>
        <span class="chip">${active().length} ${tr('Members','సభ్యులు')}</span>
      </div>
      ${kycDirPaged.html}${kycDirPaged.pagerHtml}
    </div>
  `;
}

function bugR(id, done) {
  const b = S.bugs.find(x => x.id === id);
  if (!b) return;
  const replyInput = document.getElementById('br_' + id);
  const text = replyInput ? replyInput.value.trim().slice(0, 500) : '';

  if (!text && !done) {
    return toast(tr('Please type a reply message first.', 'దయచేసి సమాధానం టైప్ చేయండి.'));
  }

  if (text) b.reply = text;
  if (done) b.status = 'resolved';

  if (text) {
    note(b.mid, `Admin replied to your report: ${text}`, `మీ నివేదికకు అడ్మిన్ సమాధానం: ${text}`);
  }

  save();
  toast(done ? tr('Bug marked as resolved!', 'సమస్య పరిష్కరించబడింది!') : tr('Reply sent to borrower!', 'సమాధానం పంపబడింది!'));
  draw();
}

function bugReopen(id) {
  const b = S.bugs.find(x => x.id === id);
  if (!b) return;
  b.status = 'open';
  save();
  toast(tr('Report re-opened', 'నివేదిక మళ్లీ తెరవబడింది'));
  draw();
}
function compressProofImage(f){
  return new Promise((ok, no) => {
    const okType = !f ? false : (/^image\//i.test(f.type) || /\.(jpe?g|png|webp|avif|bmp|gif|heic|heif)$/i.test(String(f.name || '')));
    if (!f || f.size > 20 * 1024 * 1024 || !okType) return no(new Error('invalid_image_type_or_size'));
    const drawImageToDataUrl = (imgEl) => {
      try {
        const dims = [900, 680, 480, 360];
        let out = '';
        for (const maxD of dims) {
          const w0 = Number(imgEl.naturalWidth || imgEl.width || 1);
          const h0 = Number(imgEl.naturalHeight || imgEl.height || 1);
          const k = Math.min(1, maxD / Math.max(w0, h0));
          const c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(w0 * k));
          c.height = Math.max(1, Math.round(h0 * k));
          c.getContext('2d').drawImage(imgEl, 0, 0, c.width, c.height);
          let q = 0.78;
          let mime = 'image/webp';
          let u = c.toDataURL(mime, q);
          if (!u || !u.startsWith('data:image/webp')) {
            mime = 'image/jpeg';
            u = c.toDataURL(mime, q);
          }
          while (u.length > 480000 && q > 0.25) {
            q -= 0.12;
            u = c.toDataURL(mime, q);
          }
          if (u && u.length <= 480000) { out = u; break; }
        }
        return out ? ok(out) : no(new Error('encode_failed'));
      } catch (err) {
        return no(err);
      }
    };
    const decodeSource = (srcUrl, onFail) => {
      const img = new Image();
      img.onload = () => drawImageToDataUrl(img);
      img.onerror = onFail;
      img.src = srcUrl;
    };
    const tryObjectUrlFallback = () => {
      try {
        if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
          const objUrl = URL.createObjectURL(f);
          decodeSource(objUrl, () => { try { URL.revokeObjectURL(objUrl); } catch (e) {} no(new Error('decode_failed')); });
          return;
        }
      } catch (e) {}
      no(new Error('decode_failed'));
    };
    const r = new FileReader();
    r.onload = () => decodeSource(r.result, tryObjectUrlFallback);
    r.onerror = tryObjectUrlFallback;
    r.readAsDataURL(f);
  });
}
async function viewP(id){
  const p=S.proofs.find(x=>x.id===id);
  if(!p)return;
  const src=safeMediaUrl(await ensureProofImg(id));
  if(!src)return toast(tr('Proof image not attached','రుజువు చిత్రం లేదు'));
  openM(`<img src="${src}" alt="${tr('Payment screenshot','చెల్లింపు స్క్రీన్‌షాట్')}" style="max-width:100%;max-height:70vh;display:block;margin:auto"><div class="row" style="margin-top:10px"><button class="ghost" onclick="closeM()">${tr('Close','మూసివేయి')}</button><button class="gold" onclick="dlP('${id}')">${tr('Download','డౌన్‌లోడ్')}</button></div>`);
}
async function dlP(id){const p=S.proofs.find(x=>x.id===id);if(!p)return;const src=await ensureProofImg(id);if(!src)return toast(tr('Proof image unavailable','చిత్రం అందుబాటులో లేదు'));const b=await (await safeFetch(src)).blob(),a=document.createElement('a');a.href=URL.createObjectURL(b);a.download='proof-'+p.utr+'.jpg';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)}
function hardRefreshApp(){try{if(window.caches){caches.keys().then(names=>{for(let n of names)caches.delete(n);});}}catch(e){}try{const cleanPath=(window.location.pathname||'/').replace(/\/&v=.*$/,'/')||'/';const qp=new URLSearchParams(window.location.search||'');qp.set('v',String(Date.now()));const qs=qp.toString();const u=window.location.origin+cleanPath+(qs?('?'+qs):'')+(window.location.hash||'');window.location.replace(u);}catch(e){window.location.reload();}}
function thm(){const d=document.documentElement,c=d.dataset.theme||(matchMedia('(prefers-color-scheme:dark)').matches?'dark':'light');d.dataset.theme=c==='dark'?'light':'dark';try{localStorage.g_th=d.dataset.theme}catch(e){}}
try{const t=localStorage.g_th;if(t)document.documentElement.dataset.theme=t}catch(e){}


/* ---------- Admin Studio Profile & Executive Settings ---------- */
function vSt(){
  const upi = getUpiId();
  const ph = getAdminPhone();
  const firm = (S.settings&&S.settings.firm)?S.settings.firm:'Gangaya Finance';
  const lockedCount = Object.keys(S.locks || {}).length;
  const blockedCount = Object.keys(S.blocked || {}).length + Object.keys(S.blockedPhones || {}).length;
  const villageRows = (S.villages || []).map(v => {
    const mCount = active().filter(m => m.vid === v.id).length;
    return `<div class="item">
      <div><b>${esc(vl(v))}</b> <span class="mute">· ${day(v.day)}</span></div>
      <span class="chip">${mCount} ${tr('Members','సభ్యులు')}</span>
    </div>`;
  }).join('');

  const testUpi = `upi://pay?pa=${encodeURIComponent(upi)}&pn=${encodeURIComponent(firm)}&cu=INR`;
  const stQrSvg = buildQrSvg(testUpi, 140);

  return `
    <div class="card" style="border-top:4px solid var(--brass)">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
        <div>
          <div style="font-size:11px;font-weight:800;letter-spacing:1px;text-transform:uppercase;color:var(--brass)">${tr('ADMIN PROFILE & BUSINESS GOVERNANCE','అడ్మిన్ ప్రొఫైల్ & సంస్థ నిర్వహణ')}</div>
          <h2 style="font-size:24px;margin:2px 0 0">${tr('Executive & Payment Settings','వ్యాపార & చెల్లింపు సెట్టింగ్స్')}</h2>
          <p class="mute" style="margin:4px 0 0">${tr('Configure your official UPI VPA, support phone number, and lender identity.','మీ అధికారిక UPI ID, అడ్మిన్ ఫోన్ నంబర్ మరియు సంస్థ వివరాలు కాన్ఫిగర్ చేయండి.')}</p>
        </div>
        <span class="chip ok">✓ ${tr('Admin Profile','అడ్మిన్ ప్రొఫైల్')}</span>
      </div>

      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr));gap:20px;margin-top:16px">
        <div>
          <label for="st_upi"><b>${tr('Official Business UPI ID (VPA)','అధికారిక వ్యాపార UPI ID')}</b></label>
          <input id="st_upi" data-live="1" value="${esc(upi)}" placeholder="e.g. 9494201305@ybl or name@upi" oninput="updateQrPreview(this.value)">
          <small class="mute" style="display:block;margin-top:4px">
            ${tr('All dynamic QR codes, UPI links (GPay, PhonePe, Paytm, BHIM), and borrower payment pages will route to this UPI ID.','కస్టమర్ చెల్లింపు QR కోడ్‌లు మరియు లింక్‌లు అన్నీ ఈ UPI IDకి మారతాయి.')}
          </small>

          <label for="st_phone" style="margin-top:16px"><b>${tr('Admin Contact / Support Phone Number','అడ్మిన్ కాంటాక్ట్ / సహాయం మొబైల్ నంబర్')}</b></label>
          <input id="st_phone" maxlength="10" inputmode="numeric" data-live="1" value="${esc(ph)}" placeholder="10-digit mobile number">
          <small class="mute" style="display:block;margin-top:4px">
            ${tr('Used for WhatsApp payment receipts, customer helpdesk queries, and official communication.','రసీదుల వాట్సాప్ షేరింగ్ మరియు కస్టమర్ సహాయం కోసం ఉపయోగించబడుతుంది.')}
          </small>

          <label for="st_firm" style="margin-top:16px"><b>${tr('Firm / Lender Name','సంస్థ / ఫైనాన్స్ పేరు')}</b></label>
          <input id="st_firm" data-live="1" value="${esc(firm)}" placeholder="Gangaya Finance">

          <label for="st_upi2" style="margin-top:16px"><b>${tr('Backup UPI ID (Optional — If Primary Hits Bank Limit)','ప్రత్యామ్నాయ UPI ID (ఐచ్ఛికం)')}</b></label>
          <input id="st_upi2" data-live="1" value="${esc((S.settings&&S.settings.upiId2)||'')}" placeholder="e.g. merchant@okaxis">

          <div style="margin-top:14px;padding:10px 12px;background:var(--well);border:1px solid var(--line);border-radius:6px">
            <div style="font-size:11px;font-weight:800;text-transform:uppercase;color:var(--brass);margin-bottom:6px">${tr('Direct Bank Transfer Fallback (Optional IMPS/NEFT — Bypasses UPI Limits)','నేరుగా బ్యాంకు ఖాతా వివరాలు (IMPS/NEFT — UPI పరిమితులు లేకుండా)')}</div>
            <div class="row" style="gap:8px;flex-wrap:wrap">
              <div class="grow"><label for="st_bank_name">${tr('Bank Name','బ్యాంకు పేరు')}</label><input id="st_bank_name" data-live="1" value="${esc((S.settings&&S.settings.bankName)||'')}" placeholder="State Bank / HDFC"></div>
              <div class="grow"><label for="st_bank_holder">${tr('Account Holder','ఖాతాదారు పేరు')}</label><input id="st_bank_holder" data-live="1" value="${esc((S.settings&&S.settings.bankHolder)||'')}" placeholder="Gangaya Finance"></div>
            </div>
            <div class="row" style="gap:8px;flex-wrap:wrap;margin-top:8px">
              <div class="grow"><label for="st_bank_acc">${tr('Account Number','ఖాతా నంబర్')}</label><input id="st_bank_acc" data-live="1" inputmode="numeric" value="${esc((S.settings&&S.settings.bankAcc)||'')}" placeholder="Account Number"></div>
              <div class="grow"><label for="st_bank_ifsc">${tr('IFSC Code','IFSC కోడ్')}</label><input id="st_bank_ifsc" data-live="1" value="${esc((S.settings&&S.settings.bankIfsc)||'')}" placeholder="SBIN0001234" style="text-transform:uppercase"></div>
            </div>
          </div>

          <div class="err" id="ste"></div>

          <div class="row" style="margin-top:20px">
            <button class="gold grow" onclick="saveSettings()">${tr('Save Business Settings','సెట్టింగ్స్ సేవ్ చేయండి')}</button>
          </div>
        </div>

        <div style="background:var(--well);border:1px solid var(--line-strong);border-left:4px solid var(--brass);border-radius:6px;padding:20px;text-align:center">
          <h3 style="font-size:16px;margin-bottom:6px">${tr('Live UPI QR Code Preview','లైవ్ UPI QR కోడ్ ప్రివ్యూ')}</h3>
          <p class="mute" style="font-size:12px;margin-bottom:12px">${tr('Scan with Google Pay, PhonePe, or Paytm to verify:','సరిచూసేందుకు ఫోన్‌పే లేదా గూగుల్ పేతో స్కాన్ చేయండి:')}</p>
          <div id="st_qr" class="nf-qr-wrap">${stQrSvg}</div>
          <div style="font-size:13px;font-weight:800;color:var(--brass);margin-top:10px" id="st_upi_txt">${esc(upi)}</div>
          <small class="mute">${esc(firm)} · INR</small>
        </div>
      </div>
    </div>

    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr));gap:16px">
      <!-- Automated Late Fee (#2) & FD/RD Governance Card (#12/#19) -->
      ${(() => {
        const lfc = (S.settings && S.settings.lateFeeConfig) || { enabled: true, graceDays: 3, feePerWeekRs: 50, maxCapPct: 10 };
        return `<div class="card" style="border-top:3px solid var(--warn)">
          <h3>${tr('Automated Late Fees & Deposit Interest Governance','ఆటోమేటిక్ ఆలస్యపు రుసుము & FD/RD వడ్డీ నియమాలు')}</h3>
          <p class="mute" style="font-size:12px">${tr('Configure overdue loan late-fee rules. Deposit yields (9.5%-12.5% p.a.) remain below borrower yields so lending unit economics stay intact while beating outside banks (6%-7%).','వాయిదా ఆలస్యమైతే విధించే జరిమానా నియమాలను సవరించండి. FD/RD వడ్డీ బ్యాంకుల కంటే ఎక్కువ మరియు రుణ వడ్డీ కంటే తక్కువగా ఉంటుంది.')}</p>
          <label class="chk" style="margin:6px 0"><input type="checkbox" id="lf_enabled" ${lfc.enabled!==false?'checked':''}><span>${tr('Enable Automated Late Fee Assessment','ఆలస్యపు రుసుము లెక్కింపును ఆన్ చేయి')}</span></label>
          <div class="row" style="gap:8px;flex-wrap:wrap">
            <div class="grow"><label for="lf_grace">${tr('Grace Days','గ్రేస్ రోజులు')}</label><input id="lf_grace" type="number" min="0" max="30" value="${Number(lfc.graceDays??3)}"></div>
            <div class="grow"><label for="lf_fee">${tr('Weekly Fee (₹)','వారపు ఫీజు (₹)')}</label><input id="lf_fee" type="number" min="0" max="2000" value="${Number(lfc.feePerWeekRs??lfc.weeklyFee??50)}"></div>
            <div class="grow"><label for="lf_cap">${tr('Max Cap (%)','గరిష్ట (%)')}</label><input id="lf_cap" type="number" min="0" max="30" value="${Number(lfc.maxCapPct??lfc.maxPct??10)}"></div>
          </div>
          <div class="row" style="margin-top:10px"><button class="gold grow" onclick="saveLateFeeConfigAdmin()">${tr('Save Late Fee Rules ✓','నియమాలు సేవ్ చేయండి ✓')}</button></div>
        </div>`;
      })()}

      <!-- Village Centers & Collection Routing -->
      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px">
          <div>
            <h3 style="margin:0">${tr('Village Centers & Collection Days','గ్రామ కేంద్రాలు & వసూలు రోజులు')}</h3>
            <p class="mute" style="margin:2px 0 0;font-size:12.5px">${tr('Configured collection routes and borrower counts.','నమోదైన గ్రామాలు మరియు సభ్యుల సంఖ్య.')}</p>
          </div>
          <button class="ghost" style="font-size:12px;padding:6px 12px" onclick="addVM()">+ ${tr('Add Village','గ్రామం')}</button>
        </div>
        ${villageRows || `<p class="mute">${tr('No villages configured yet.','గ్రామాలు లేవు.')}</p>`}
      </div>

      <!-- Admin Access, Security & Backup Controls -->
      <div class="card">
        <h3>${tr('Security Governance & Backups','భద్రత & బ్యాకప్')}</h3>
        <p class="mute" style="font-size:12.5px">${tr('Manage device access locks, switch portal roles, or download encrypted snapshots.','పరికర లాక్‌లు, రోల్ స్విచ్ మరియు పూర్తి డేటాబేస్ బ్యాకప్.')}</p>
        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:12px 0">
          <div style="background:var(--well);padding:12px;border-radius:6px;border:1px solid var(--line)">
            <span class="mute" style="font-size:11px;text-transform:uppercase">${tr('Locked Devices','లాక్ పరికరాలు')}</span>
            <div class="amt" style="font-size:24px;color:${lockedCount?'var(--brass)':'var(--ok)'}">${lockedCount}</div>
          </div>
          <div style="background:var(--well);padding:12px;border-radius:6px;border:1px solid var(--line)">
            <span class="mute" style="font-size:11px;text-transform:uppercase">${tr('Blocked IDs','బ్లాక్ ఖాతాలు')}</span>
            <div class="amt" style="font-size:24px">${blockedCount}</div>
          </div>
          <div style="background:var(--well);padding:12px;border-radius:6px;border:1px solid var(--line)">
            <span class="mute" style="font-size:11px;text-transform:uppercase">${tr('Saved Notes','సేవ్ నోట్స్')}</span>
            <div class="amt" style="font-size:24px">${(S.pnotes||[]).length}</div>
          </div>
        </div>
        <div class="row" style="margin-top:10px">
          <button class="ghost" onclick="go('lk')">${tr('Open Security Panel','భద్రతా ప్యానెల్')} →</button>
          <button class="ghost" onclick="go('pn')">${tr('Notes & Agreements','నోట్స్ & అగ్రిమెంట్లు')} →</button>
          <button class="ghost" onclick="downloadBackup()">${tr('Export Backup JSON','బ్యాకప్ JSON')}</button>
        </div>
      </div>
    </div>

    ${(() => {
      const admEmail = (S.settings && S.settings.adminEmail) || '';
      const emailAlertsOn = !S.settings || S.settings.emailAlerts !== false;
      const monthlyOn = !S.settings || S.settings.monthlyEmailReport !== false;
      const mailLogs = (S.mailLogs || []).slice(0, 6);
      const needsKeyHint = mailLogs.some(x => x.code === 'NO_RESEND_KEY' || x.code === 'NO_MAIL_KEY');
      return `
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr));gap:16px">
        <div class="card" style="border-top:3px solid var(--brass)">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px">
            <div>
              <div style="font-size:11px;font-weight:800;letter-spacing:1px;text-transform:uppercase;color:var(--brass)">${tr('EMAIL AUTOMATION & ACTION LINKS','ఈమెయిల్ అలర్ట్స్ & డైరెక్ట్ యాక్షన్స్')}</div>
              <h3 style="margin:2px 0 0">${tr('Inbox Alerts & Monthly Auto-Report','ఇన్‌బాక్స్ అలర్ట్స్ & నెలవారీ నివేదిక')}</h3>
            </div>
            <span class="chip ${emailAlertsOn ? 'ok' : 'warn'}">${emailAlertsOn ? tr('Alerts Active ✓','అలర్ట్స్ ఆన్ ✓') : tr('Paused','ఆపబడింది')}</span>
          </div>
          <label for="st_email"><b>${tr('Admin Notification Email Address','అడ్మిన్ ఈమెయిల్ చిరునామా')}</b></label>
          <input id="st_email" type="email" data-live="1" value="${esc(admEmail)}" placeholder="alerts@gangayafinance.in">
          <div style="display:grid;gap:8px;margin:12px 0;padding:10px 12px;background:var(--well);border:1px solid var(--line);border-radius:6px">
            <label style="display:flex;align-items:center;gap:8px;margin:0;text-transform:none;font-size:13px;color:var(--ink) !important">
              <input type="checkbox" id="st_e_alerts" ${emailAlertsOn ? 'checked' : ''} style="width:auto;margin:0">
              ${tr('Email me immediately on Loan Requests, UPI Proofs, KYC Uploads, Collector Promissory Notes, Support & Security Locks (with 1-click Approve / Reject buttons in email)', 'కొత్త రుణ అభ్యర్థనలు, UPI రుజువులు, KYC, ప్రామిసరీ నోట్స్ మరియు సెక్యూరిటీ లాక్ వచ్చిన వెంటనే డైరెక్ట్ అప్రూవ్ బటన్లతో ఈమెయిల్ పంపు')}
            </label>
            <label style="display:flex;align-items:center;gap:8px;margin:0;text-transform:none;font-size:13px;color:var(--ink) !important">
              <input type="checkbox" id="st_e_monthly" ${monthlyOn ? 'checked' : ''} style="width:auto;margin:0">
              ${tr('Auto-email Evening Receipt & Credit Report daily at 7:00 PM IST + Monthly Summary on 1st of month', 'ప్రతి రోజు సాయంత్రం 7:00 గం.కు రసీదుల రిపోర్ట్ & ప్రతి నెల 1వ తేదీన నెలవారీ నివేదికను ఆటోమేటిక్‌గా ఈమెయిల్ చేయు')}
            </label>
          </div>
          <div class="err" id="stee"></div>
          <div class="row" style="flex-wrap:wrap">
            <button class="gold" onclick="saveEmailSettings()">${tr('Save Email Settings','ఈమెయిల్ సేవ్')}</button>
            <button class="ghost" onclick="sendTestAdminEmail()">${tr('Send Test Email','టెస్ట్ ఈమెయిల్ పంపు')}</button>
            <button class="ghost" onclick="sendEveningReportNow(false)">${tr('Send Evening Report Today','సాయంత్రం రిపోర్ట్ పంపు')}</button>
            <button class="ghost" onclick="sendMonthlyReportNow()">${tr('Send Monthly Report Now','నెలవారీ రిపోర్ట్ పంపు')}</button>
          </div>
          ${needsKeyHint ? `<div class="mute" style="margin-top:10px;padding:8px 10px;border-radius:4px;background:var(--warn-bg);color:var(--warn) !important;border:1px solid var(--warn-border);font-size:12px">
            ${tr('Note: Configure a custom-domain sender in Vercel Env (RESEND_API_KEY + RESEND_FROM_EMAIL, BREVO_API_KEY, or SMTP_HOST/SMTP_PASS) for SPF/DKIM/DMARC delivery.', 'గమనిక: Vercel Env లో కస్టమ్ డొమైన్ ఈమెయిల్ సెండర్ (RESEND_API_KEY / BREVO_API_KEY / SMTP) జత చేయండి.')}
          </div>` : ''}
          ${mailLogs.length ? `
            <div style="margin-top:14px">
              <div class="mute" style="font-size:11px;font-weight:800;text-transform:uppercase;margin-bottom:6px">${tr('Recent Email Delivery Log','ఇటీవలి ఈమెయిల్ లాగ్')}</div>
              ${mailLogs.map(ml => `<div class="item" style="padding:7px 4px">
                <div><b style="font-size:12.5px">${esc(ml.subject || ml.event)}</b><div class="mute" style="font-size:11px">${esc(ml.to)} · ${new Date(ml.ts).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})}${ml.error ? ' · ' + esc(ml.error) : ''}</div></div>
                <span class="chip ${ml.ok ? 'ok' : 'warn'}" style="font-size:10px">${ml.ok ? 'SENT ✓' : esc(ml.code || 'PENDING')}</span>
              </div>`).join('')}
            </div>
          ` : ''}
        </div>

        ${(() => {
          const installedNow = isAppInstalled();
          const notifActive = areNotificationsOn();
          return `
        <div class="card" style="border-top:3px solid var(--ok)">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
            <div>
              <div style="font-size:11px;font-weight:800;letter-spacing:1px;text-transform:uppercase;color:var(--ok)">${tr('MOBILE PHONE APP','మొబైల్ ఫోన్ యాప్')}</div>
              <h3 style="margin:2px 0 4px">${installedNow ? tr('Phone App Installed & Active ✓', 'ఫోన్ యాప్ ఇన్‌స్టాల్ అయింది ✓') : tr('Phone App (Android APK + Home Screen PWA)', 'ఫోన్ యాప్ (Android APK & హోమ్ స్క్రీన్)')}</h3>
            </div>
            <span class="chip ${notifActive ? 'ok' : 'warn'}">${notifActive ? tr('Notifications ON ✓', 'నోటిఫికేషన్లు ఆన్ ✓') : tr('Notifications Off', 'నోటిఫికేషన్లు ఆఫ్')}</span>
          </div>
          ${installedNow ? `
            <p class="mute" style="font-size:13px">${tr('You are running Gangaya Finance as an installed phone app. Install prompts are hidden automatically.', 'మీరు ఫోన్ యాప్‌ను ఉపయోగిస్తున్నారు. ఇన్‌స్టాల్ బటన్లు ఆటోమేటిక్‌గా దాచబడ్డాయి.')}</p>
            <div style="background:var(--well);border:1px solid var(--line);border-radius:6px;padding:10px 12px;margin:10px 0;font-size:12.5px;line-height:1.6">
              <div><b>${tr('IP-Locked Admin Link Redirection:', 'IP-లాక్ అడ్మిన్ లింక్ రీడైరెక్షన్:')}</b></div>
              <div>1. ${tr('Open the admin link in Chrome or tap it from Gmail: ', 'Chrome లో లేదా Gmail నుండి ఈ లింక్ తెరవండి: ')}<code style="font-size:11.5px">https://gangaya-money-lending.vercel.app/admin</code></div>
              <div>2. ${tr('Only authorized device & phone IPs can unlock the Admin portal; Android opens directly inside the installed app.', 'అధీకృత డివైస్ & ఫోన్ IPలకు మాత్రమే అడ్మిన్ పోర్టల్ తెరుచుకుంటుంది.')}</div>
            </div>
            ${!notifActive ? `<button class="gold" style="width:100%" onclick="enablePhoneNotifications(false)">${tr('Turn ON Phone Notifications Now', 'ఫోన్ నోటిఫికేషన్లు ఆన్ చేయండి')}</button>` : ''}
          ` : `
            <p class="mute" style="font-size:13px">${tr('Install Gangaya Finance directly on Admin, Collector, and Borrower phones as a standalone mobile app with camera/photo uploads and push notifications.', 'అడ్మిన్, కలెక్టర్ మరియు రుణగ్రహీత ఫోన్లలో నేరుగా యాప్ లాగా ఇన్‌స్టాల్ చేసుకోండి.')}</p>
            <div style="display:grid;gap:10px;margin-top:12px">
              <a class="btn gold" href="/GangayaFinance.apk" download="GangayaFinance.apk" onclick="markPhoneAppInstalled(false)" style="width:100%">↓ ${tr('Download GangayaFinance.apk (Android App)', 'GangayaFinance.apk డౌన్‌లోడ్ (Android)')}</a>
              <button class="ghost" style="width:100%" onclick="triggerPwaInstall()">+ ${tr('Add to Phone Home Screen (PWA)', 'ఫోన్ హోమ్ స్క్రీన్‌కు యాప్ జోడించు')}</button>
            </div>
          `}
        </div>
        ${(() => {
          const gate = (typeof window !== 'undefined' && window.adminIpGate) ? window.adminIpGate : { ip: '', lockEnabled: true, allowedIps: [] };
          const ipList = (Array.isArray(gate.allowedIps) && gate.allowedIps.length)
            ? gate.allowedIps
            : ((S.settings && Array.isArray(S.settings.allowedAdminIps)) ? S.settings.allowedAdminIps : ['117.251.86.156', '128.185.168.211']);
          const pendingIpReqs = getPendingIpRequests();
          return `
        <div class="card" style="border-top:3px solid var(--gold)">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
            <div>
              <div style="font-size:11px;font-weight:800;letter-spacing:1px;text-transform:uppercase;color:var(--gold)">${tr('ADMIN IP SECURITY','అడ్మిన్ IP భద్రత')}</div>
              <h3 style="margin:2px 0 4px">${tr('Authorized Device & Phone IPs', 'అధీకృత డివైస్ & ఫోన్ IPలు')}</h3>
            </div>
            <span class="chip ${gate.lockEnabled !== false ? 'ok' : 'warn'}">${gate.lockEnabled !== false ? tr('IP Lock ON ✓', 'IP లాక్ ఆన్ ✓') : tr('IP Lock Off', 'IP లాక్ ఆఫ్')}</span>
          </div>
          ${pendingIpReqs.length ? `<div style="margin:8px 0 12px;padding:10px 12px;border-radius:6px;background:rgba(245,158,11,0.09);border:1px solid var(--brass)">
            <b style="font-size:12.5px;color:var(--brass)">${pendingIpReqs.length} ${tr('Pending IP Access Request(s)','పెండింగ్ IP అనుమతి అభ్యర్థనలు')}</b>
            ${pendingIpReqs.map(r => `<div class="item" style="padding:7px 4px;border-color:var(--line)">
              <div><code>${esc(r.ip)}</code> <small class="mute">${esc([r.city, r.region].filter(Boolean).join(', '))}</small></div>
              <div class="row" style="gap:6px"><button type="button" class="gold" style="padding:4px 9px;font-size:11.5px" onclick="manageAdminIp('approve_ip_request','${esc(r.ip)}',{requestId:'${esc(r.id||'')}'})">${tr('Accept ✓','ఆమోదించు ✓')}</button><button type="button" class="ghost" style="padding:4px 9px;font-size:11.5px;color:var(--bad);border-color:var(--bad)" onclick="manageAdminIp('reject_ip_request','${esc(r.ip)}',{requestId:'${esc(r.id||'')}'})">${tr('Reject','వద్దు')}</button></div>
            </div>`).join('')}
          </div>` : ''}
          <p class="mute" style="font-size:12.5px;margin:4px 0 10px">
            ${tr('Current IP:', 'ప్రస్తుత IP:')} <b>${esc(gate.ip || tr('Loading...', 'లోడ్ అవుతోంది...'))}</b> ·
            ${tr('Admin Link:', 'అడ్మిన్ లింక్:')} <a href="/admin" style="color:var(--gold);text-decoration:underline">/admin</a>
          </p>
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">
            <label class="chk" style="margin:0;font-size:12px"><input type="checkbox" id="ip_sel_all" onchange="selectAllAdminIps(this.checked)"><span><b>${tr('Select All IPs','అన్ని IPలు ఎంచుకోండి')}</b> (${ipList.length})</span></label>
            ${ipList.length ? `<button type="button" class="ghost" style="padding:5px 10px;font-size:12px;color:var(--bad);border-color:var(--bad)" onclick="removeSelectedAdminIps()">✕ ${tr('Remove Selected IPs','ఎంచుకున్న IPలు తొలగించు')}</button>` : ''}
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px">
            ${ipList.map(ip => `
              <span class="chip ok" style="display:inline-flex;align-items:center;gap:6px">
                <input type="checkbox" name="ip_sel_chk" value="${esc(ip)}" style="width:14px;height:14px;margin:0;accent-color:#E50914" aria-label="Select IP ${esc(ip)}">
                <span>${esc(ip)}</span>
                ${ipList.length > 1 ? `<button type="button" onclick="manageAdminIp('remove_ip','${esc(ip)}')" style="background:none;border:0;color:inherit;cursor:pointer;font-weight:800;padding:0 2px" title="${tr('Remove IP','తొలగించు')}">×</button>` : ''}
              </span>
            `).join('') || `<span class="mute" style="font-size:12px">${tr('No restricted IPs configured (IP Lock is OFF).','నియంత్రిత IPలు లేవు (IP లాక్ ఆఫ్ లో ఉంది).')}</span>`}
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px">
            <input id="ip_add_in" type="text" placeholder="${tr('Enter Phone Public IPv4 (e.g. 117.251.x.x)', 'ఫోన్ IPv4 నమోదు చేయండి')}" style="flex:1;min-width:190px">
            <button type="button" class="gold" onclick="manageAdminIp('add_ip', (document.querySelector('#ip_add_in')?.value||'').trim())">+ ${tr('Add IP', 'IP జోడించు')}</button>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            ${gate.ip && !ipList.includes(gate.ip) ? `<button type="button" class="ghost" onclick="manageAdminIp('add_ip', '${esc(gate.ip)}')">+ ${tr('Allow This IP', 'ఈ IP అనుమతించు')}</button>` : ''}
            <button type="button" class="ghost" onclick="checkAdminIpGate(true)">${tr('Refresh IP Status', 'IP స్థితి రిఫ్రెష్')}</button>
            <button type="button" class="ghost" onclick="manageAdminIp('toggle_lock', '', { enabled: ${gate.lockEnabled === false ? 'true' : 'false'} })">${gate.lockEnabled === false ? tr('Enable IP Lock', 'IP లాక్ ఆన్ చేయి') : tr('Disable IP Lock', 'IP లాక్ ఆఫ్ చేయి')}</button>
          </div>
        </div>
        ${renderAdminDemoControlCard()}
        <div class="card" style="border-top:3px solid var(--ok)">
          <div style="font-size:11px;font-weight:800;letter-spacing:1px;text-transform:uppercase;color:var(--ok)">${tr('RBAC, 2FA, BACKUPS & DPDP','RBAC, 2FA, బ్యాకప్ & DPDP')}</div>
          <h3 style="margin:2px 0 10px">${tr('Staff Separation, Daily Snapshots & Privacy Queue','సిబ్బంది భద్రత, రోజువారీ బ్యాకప్ & DPDP')}</h3>
          <div style="display:grid;gap:10px">
            <div class="item">
              <div><b>${tr('Collector Passkey (Separate from Admin)','కలెక్టర్ పాస్‌కీ (అడ్మిన్ నుండి వేరుగా)')}</b><div class="mute">${gate.hasDedicatedCollectorKey || (S.settings && S.settings.hasDedicatedCollectorKey) ? tr('Dedicated Collector Key Active ✓ · Field staff sign in via Collector Login without Admin privileges','ప్రత్యేక కలెక్టర్ కీ యాక్టివ్ ✓ · కలెక్టర్ లాగిన్‌కు అడ్మిన్ సెట్టింగ్స్/డిలీట్ హక్కులు ఉండవు') : tr('Create a 6-64 char key so collectors can record cash/UPI without Admin settings/delete permissions','ఫీల్డ్ కలెక్టర్ల కోసం 6-64 అక్షరాల ప్రత్యేక కీ (సెట్టింగ్స్/డిలీట్ హక్కులు లేకుండా)')}</div></div>
              <div class="row" style="gap:6px"><input id="st_col_key" type="password" placeholder="6-64 chars" autocomplete="new-password" style="width:130px"><button class="ghost" onclick="setCollectorPasskey()">${tr('Set Key','సేవ్')}</button></div>
            </div>
            <div class="item">
              <div><b>${tr('Admin Email 2FA OTP','అడ్మిన్ ఈమెయిల్ 2FA OTP')}</b><div class="mute">${gate.admin2faEnabled ? tr('Required on every Admin login ✓','ప్రతి అడ్మిన్ లాగిన్‌కు OTP తప్పనిసరి ✓') : tr('Off — enable 6-digit OTP to Admin email on login','ఆఫ్ — అడ్మిన్ లాగిన్‌కు OTP కోడ్ ఆన్ చేయండి')}</div></div>
              <button class="ghost" onclick="toggleAdmin2faSetting(${!gate.admin2faEnabled})">${gate.admin2faEnabled ? tr('Disable 2FA','2FA ఆఫ్') : tr('Enable 2FA','2FA ఆన్')}</button>
            </div>
            ${(() => { const custOtpOn = S.settings ? (S.settings.customerOtpEnabled !== false) : (gate.customerOtpEnabled !== false); return `
            <div class="item">
              <div><b>${tr('Borrower Email Login OTP','రుణగ్రహీత ఈమెయిల్ లాగిన్ OTP')}</b><div class="mute">${custOtpOn ? tr('Required for borrowers with registered email ✓','నమోదైన ఈమెయిల్ ఉన్న రుణగ్రహీతలకు OTP తప్పనిసరి ✓') : tr('Off — borrowers sign in with Password + CAPTCHA only','ఆఫ్ — పాస్‌వర్డ్ & CAPTCHA తో మాత్రమే లాగిన్')}</div></div>
              <button class="ghost" onclick="toggleCustomerOtpSetting(${!custOtpOn})">${custOtpOn ? tr('Disable OTP','OTP ఆఫ్') : tr('Enable OTP','OTP ఆన్')}</button>
            </div>`; })()}
            <div class="item">
              <div><b>${tr('Cloud Checksummed Backups','క్లౌడ్ SHA-256 బ్యాకప్‌లు')}</b><div class="mute">${tr('Daily 11:30 PM IST snapshot + checksum restore test','ప్రతిరోజూ ఆటోమేటిక్ బ్యాకప్ & రీస్టోర్ తనిఖీ')}</div></div>
              <div class="row" style="gap:6px"><button class="gold" onclick="runServerBackupNow()">${tr('Backup Now','ఇప్పుడే బ్యాకప్')}</button><button class="ghost" onclick="verifyBackupRestoreNow()">${tr('Test Restore ✓','రీస్టోర్ తనిఖీ ✓')}</button></div>
            </div>
            ${Array.isArray(S.dpdpRequests) && S.dpdpRequests.filter(r => r && r.status === 'pending_admin').length ? `
              <div style="margin-top:4px;padding-top:8px;border-top:1px solid var(--line)">
                <b style="font-size:12.5px">${tr('Pending DPDP Erasure Requests','పెండింగ్ DPDP ఖాతా తొలగింపు అభ్యర్థనలు')}</b>
                ${S.dpdpRequests.filter(r => r && r.status === 'pending_admin').map(r => `
                  <div class="item" style="margin-top:6px">
                    <div><b>${esc(r.name)}</b> (${esc(r.phone)})<div class="mute">${esc(r.reason || '')}</div></div>
                    <div class="row" style="gap:6px">
                      <button class="gold" onclick="processDpdpRequest('${esc(r.id)}','approve')">${tr('Erase PII ✓','తొలగించు ✓')}</button>
                      <button class="ghost" onclick="processDpdpRequest('${esc(r.id)}','reject')">✕</button>
                    </div>
                  </div>
                `).join('')}
              </div>
            ` : ''}
          </div>
        </div>`;
        })()}`;
        })()}
      </div>`;
    })()}
  `;
}

function updateQrPreview(v){
  const txt = $('#st_upi_txt');
  if(txt) txt.textContent = v || 'gangaya@upi';
  const firm = (S.settings&&S.settings.firm)?S.settings.firm:'Gangaya Finance';
  const testUpi = `upi://pay?pa=${encodeURIComponent(v.trim()||'gangaya@upi')}&pn=${encodeURIComponent(firm)}&cu=INR`;
  renderQrBox('#st_qr', testUpi, 140);
}

function saveSettings(){
  const upi = $('#st_upi')?.value.trim();
  const ph = $('#st_phone')?.value.trim();
  const firm = $('#st_firm')?.value.trim();
  const err = $('#ste');

  if(!upi || !upi.includes('@')){
    if(err) err.textContent = tr('Enter a valid UPI ID (e.g. 9494201305@ybl or name@bank)','సరైన UPI ID నమోదు చేయండి (ఉదా. 9494201305@ybl)');
    return;
  }
  if(!ph || !/^\d{10}$/.test(ph)){
    if(err) err.textContent = tr('Enter a valid 10-digit mobile number','సరైన 10 అంకెల మొబైల్ సంఖ్య నమోదు చేయండి');
    return;
  }

  S.settings = S.settings || {};
  S.settings.upiId = upi;
  S.settings.upiId2 = ($('#st_upi2')?.value || '').trim();
  S.settings.bankName = ($('#st_bank_name')?.value || '').trim();
  S.settings.bankHolder = ($('#st_bank_holder')?.value || '').trim();
  S.settings.bankAcc = ($('#st_bank_acc')?.value || '').trim();
  S.settings.bankIfsc = ($('#st_bank_ifsc')?.value || '').trim().toUpperCase();
  S.settings.adminPhone = ph;
  S.settings.firm = firm || 'Gangaya Finance';
  save({immediate:true});
  toast(tr('Settings saved! Payment methods & Admin phone updated.','సెట్టింగ్స్ సేవ్ అయ్యాయి!'));
  draw();
}

async function saveEmailSettings() {
  const em = ($('#st_email')?.value || '').trim();
  const err = $('#stee');
  if (err) err.textContent = '';
  if (!em || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) {
    if (err) err.textContent = tr('Enter a valid email address', 'సరైన ఈమెయిల్ చిరునామా నమోదు చేయండి');
    return;
  }
  S.settings = S.settings || {};
  S.settings.adminEmail = em;
  S.settings.emailAlerts = Boolean($('#st_e_alerts') ? $('#st_e_alerts').checked : true);
  S.settings.monthlyEmailReport = Boolean($('#st_e_monthly') ? $('#st_e_monthly').checked : true);
  try { localStorage.setItem('g_db', JSON.stringify(S)); } catch (e) {}
  if (typeof safeFetch === 'function') {
    try {
      const res = await safeFetch('/api/db', {
        method: 'POST',
        credentials: 'same-origin',
        headers: getStaffHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(Object.assign({}, S, getApiAuthPayload()))
      });
      if (!res || !res.ok) {
        if (err) err.textContent = tr('Cloud save failed — check admin authorization', 'క్లౌడ్ సేవ్ విఫలమైంది');
        toast(tr('Could not save email settings to cloud', 'క్లౌడ్‌లో సేవ్ చేయలేకపోయాము'));
        return;
      }
      if (window.appNet) { window.appNet.syncPending = false; window.appNet.lastSyncAt = Date.now(); }
    } catch (e) {
      toast(tr('Saved locally (offline); will sync when online', 'లోకల్‌గా భద్రపరచబడింది'));
      draw();
      return;
    }
  }
  toast(tr('Email preferences saved!', 'ఈమెయిల్ సెట్టింగ్స్ భద్రపరచబడ్డాయి!'));
  draw();
}

async function sendTestAdminEmail() {
  if (typeof safeFetch !== 'function') return;
  await saveEmailSettings();
  toast(tr('Sending test email...', 'టెస్ట్ ఈమెయిల్ పంపుతోంది...'));
  try {
    const res = await safeFetch('/api/mail-notify', {
      method: 'POST',
      credentials: 'same-origin',
      headers: getStaffHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(Object.assign({ event: 'test_email' }, getApiAuthPayload()))
    });
    const out = await safeJson(res);
    await loadServerDB(false);
    if (res && res.ok && out && out.ok) {
      toast(tr('Test email sent to ', 'టెస్ట్ ఈమెయిల్ పంపబడింది: ') + (out.to || 'Admin'));
    } else {
      toast((out && out.error) || tr('Email queued: configure RESEND_API_KEY in Vercel', 'Vercel లో RESEND_API_KEY సెట్ చేయండి'));
    }
    draw();
  } catch (e) {
    toast(tr('Could not send test email while offline', 'ఆఫ్‌లైన్‌లో టెస్ట్ ఈమెయిల్ పంపలేము'));
  }
}

async function sendMonthlyReportNow() {
  if (typeof safeFetch !== 'function') return;
  await saveEmailSettings();
  toast(tr('Generating & emailing whole-month report...', 'నెలవారీ నివేదిక ఈమెయిల్ చేస్తోంది...'));
  try {
    const res = await safeFetch('/api/monthly-report', {
      method: 'POST',
      credentials: 'same-origin',
      headers: getStaffHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(getApiAuthPayload())
    });
    const out = await safeJson(res);
    await loadServerDB(true);
    if (res && res.ok && out && out.ok) {
      toast(tr('Monthly report emailed for ', 'నెలవారీ నివేదిక పంపబడింది: ') + (out.monthKey || ''));
    } else {
      toast((out && out.error) || tr('Report generated: configure email credentials', 'ఈమెయిల్ కాన్ఫిగరేషన్ తనిఖీ చేయండి'));
    }
    draw();
  } catch (e) {
    toast(tr('Could not send monthly report while offline', 'ఆఫ్‌లైన్‌లో నివేదిక పంపలేము'));
  }
}

async function runPaymentAgentNow(dryRun) {
  if (typeof safeFetch !== 'function') return;
  const btn = $('#agent_run_btn');
  if (btn && !dryRun) btn.disabled = true;
  toast(dryRun ? tr('Running dry-run audit check...', 'డ్రై-రన్ తనిఖీ జరుగుతోంది...') : tr('Running Payment Agent to verify & credit receipts...', 'పేమెంట్ ఏజెంట్ పని చేస్తోంది...'));
  try {
    const res = await safeFetch('/api/payment-agent', {
      method: 'POST',
      credentials: 'same-origin',
      headers: getStaffHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(Object.assign({ dryRun: Boolean(dryRun), autoApprovePending: true }, getApiAuthPayload()))
    });
    const out = await safeJson(res);
    if (btn && !dryRun) btn.disabled = false;
    if (!res || !res.ok || !out || !out.ok) {
      return toast((out && out.error) || tr('Payment Agent failed', 'పేమెంట్ ఏజెంట్ విఫలమైంది'));
    }
    if (!dryRun) await loadServerDB(true);
    toast(tr(
      `Agent done: ${out.verifiedCount || 0} verified, ${out.reconciledCount || 0} reconciled, ${inr(out.totalCredited || 0)} credited, ${out.receiptsEmailed || 0} receipts emailed`,
      `ఏజెంట్ పూర్తి: ${out.verifiedCount || 0} ధృవీకరణ, ${out.reconciledCount || 0} రీకాన్సిల్, ${inr(out.totalCredited || 0)} జమ`
    ));
    draw();
  } catch (e) {
    if (btn && !dryRun) btn.disabled = false;
    toast(tr('Could not run Payment Agent while offline', 'ఆఫ్‌లైన్‌లో ఏజెంట్ రన్ చేయలేము'));
  }
}

async function sendEveningReportNow(previewOnly) {
  if (typeof safeFetch !== 'function') return;
  toast(previewOnly ? tr('Loading evening report preview...', 'రిపోర్ట్ ప్రివ్యూ లోడ్ అవుతోంది...') : tr('Running Payment Agent & emailing today\'s Evening Report...', 'పేమెంట్ ఏజెంట్ & ఈరోజు సాయంత్రం రిపోర్ట్ పంపుతోంది...'));
  try {
    const res = await safeFetch('/api/evening-report', {
      method: 'POST',
      credentials: 'same-origin',
      headers: getStaffHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(Object.assign({ previewOnly: Boolean(previewOnly) }, getApiAuthPayload()))
    });
    const out = await safeJson(res);
    await loadServerDB(true);
    if (res && res.ok && out && out.ok) {
      toast(tr(`Evening Report emailed (${out.dayKey || 'Today'}) ✓`, `సాయంత్రం రిపోర్ట్ ఈమెయిల్ పంపబడింది (${out.dayKey || ''}) ✓`));
    } else {
      toast((out && out.error) || tr('Evening report failed', 'సాయంత్రం రిపోర్ట్ విఫలమైంది'));
    }
    draw();
  } catch (e) {
    toast(tr('Could not send evening report while offline', 'ఆఫ్‌లైన్‌లో రిపోర్ట్ పంపలేము'));
  }
}

async function setCollectorPasskey() {
  const passkey = ($('#st_col_key')?.value || '').trim();
  if (passkey.length < 6 || passkey.length > 64) return toast(tr('Collector passkey must be 6-64 characters long', 'కలెక్టర్ పాస్‌కీ 6-64 అక్షరాలు ఉండాలి'));
  try {
    const res = await safeFetch('/api/admin-gate', {
      method: 'POST', credentials: 'same-origin',
      headers: getStaffHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(Object.assign({ action: 'set_collector_passkey', collectorPasskey: passkey, passkey }, getApiAuthPayload()))
    });
    const out = await safeJson(res);
    if (!res || !res.ok || !out || !out.ok) return toast((out && out.error) || tr('Failed to set Collector key', 'విఫలమైంది'));
    if ($('#st_col_key')) $('#st_col_key').value = '';
    if (window.adminIpGate) window.adminIpGate.hasDedicatedCollectorKey = true;
    toast(tr('Dedicated Collector passkey saved ✓', 'కలెక్టర్ పాస్‌కీ సేవ్ అయింది ✓'));
    draw();
  } catch (e) { toast(tr('Network error', 'నెట్‌వర్క్ లోపం')); }
}

async function toggleAdmin2faSetting(enabled) {
  try {
    const res = await safeFetch('/api/admin-gate', {
      method: 'POST', credentials: 'same-origin',
      headers: getStaffHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(Object.assign({ action: 'toggle_2fa', enabled: Boolean(enabled) }, getApiAuthPayload()))
    });
    const out = await safeJson(res);
    if (!res || !res.ok || !out || !out.ok) return toast((out && out.error) || tr('Failed', 'విఫలమైంది'));
    if (window.adminIpGate) window.adminIpGate.admin2faEnabled = Boolean(out.admin2faEnabled);
    toast(out.admin2faEnabled ? tr('Admin 2FA enabled ✓', 'అడ్మిన్ 2FA ఆన్ ✓') : tr('Admin 2FA disabled', 'అడ్మిన్ 2FA ఆఫ్'));
    draw();
  } catch (e) { toast(tr('Network error', 'నెట్‌వర్క్ లోపం')); }
}

async function toggleCustomerOtpSetting(enabled) {
  try {
    const res = await safeFetch('/api/admin-gate', {
      method: 'POST', credentials: 'same-origin',
      headers: getStaffHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(Object.assign({ action: 'toggle_customer_otp', enabled: Boolean(enabled) }, getApiAuthPayload()))
    });
    const out = await safeJson(res);
    if (!res || !res.ok || !out || !out.ok) return toast((out && out.error) || tr('Failed', 'విఫలమైంది'));
    S.settings = S.settings || {};
    S.settings.customerOtpEnabled = Boolean(out.customerOtpEnabled);
    if (window.adminIpGate) window.adminIpGate.customerOtpEnabled = Boolean(out.customerOtpEnabled);
    toast(out.customerOtpEnabled ? tr('Borrower Login OTP enabled ✓', 'రుణగ్రహీత లాగిన్ OTP ఆన్ ✓') : tr('Borrower Login OTP disabled', 'రుణగ్రహీత లాగిన్ OTP ఆఫ్'));
    draw();
  } catch (e) { toast(tr('Network error', 'నెట్‌వర్క్ లోపం')); }
}

async function runServerBackupNow() {
  try {
    const res = await safeFetch('/api/backup', {
      method: 'POST', credentials: 'same-origin',
      headers: getStaffHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(Object.assign({ action: 'create_backup' }, getApiAuthPayload()))
    });
    const out = await safeJson(res);
    if (!res || !res.ok || !out || !out.ok) return toast((out && out.error) || tr('Backup failed', 'బ్యాకప్ విఫలమైంది'));
    toast(tr(`Cloud snapshot saved ✓ (${out.backup && out.backup.sha256 ? out.backup.sha256.slice(0,10) : 'SHA-256'})`, 'క్లౌడ్ బ్యాకప్ సేవ్ అయింది ✓'));
  } catch (e) { toast(tr('Network error', 'నెట్‌వర్క్ లోపం')); }
}

async function verifyBackupRestoreNow() {
  try {
    const res = await safeFetch('/api/backup', {
      method: 'POST', credentials: 'same-origin',
      headers: getStaffHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(Object.assign({ action: 'restore_verify' }, getApiAuthPayload()))
    });
    const out = await safeJson(res);
    if (!res || !res.ok || !out || !out.verified) return toast((out && out.error) || tr('No snapshot or checksum mismatch', 'బ్యాకప్ కనబడలేదు'));
    toast(tr(`Restore verified ✓ (${out.dayKey} · SHA-256 matched)`, `రీస్టోర్ తనిఖీ పూర్తయింది ✓ (${out.dayKey})`));
  } catch (e) { toast(tr('Network error', 'నెట్‌వర్క్ లోపం')); }
}

async function processDpdpRequest(requestId, decision) {
  if (decision === 'approve' && !confirm(tr('Permanently anonymize this closed borrower PII under DPDP Act?', 'DPDP ప్రకారం ఈ ఖాతా వ్యక్తిగత వివరాలు శాశ్వతంగా తొలగించాలా?'))) return;
  try {
    const res = await safeFetch('/api/db', {
      method: 'POST', credentials: 'same-origin',
      headers: getStaffHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(Object.assign({ action: 'process_dpdp_request', requestId, decision }, getApiAuthPayload()))
    });
    const out = await safeJson(res);
    if (!res || !res.ok || !out || !out.ok) return toast((out && out.error) || tr('Failed', 'విఫలమైంది'));
    await loadServerDB(true);
    toast(decision === 'approve' ? tr('Borrower PII erased under DPDP Act ✓', 'వ్యక్తిగత వివరాలు తొలగించబడ్డాయి ✓') : tr('DPDP request rejected', 'తిరస్కరించబడింది'));
    draw();
  } catch (e) { toast(tr('Network error', 'నెట్‌వర్క్ లోపం')); }
}

async function submitDpdpRequest(reqType) {
  if (reqType === 'erasure' && !confirm(tr('Submit a DPDP Act account erasure request? (Requires zero pending loan dues.)', 'DPDP ఖాతా తొలగింపు అభ్యర్థన పంపాలా? (బకాయి సున్నా ఉండాలి)'))) return;
  try {
    const res = await safeFetch('/api/db', {
      method: 'POST', credentials: 'same-origin',
      headers: getStaffHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ action: 'dpdp_request', reqType, custToken: typeof getCustomerToken === 'function' ? getCustomerToken() : '' })
    });
    const out = await safeJson(res);
    if (!res || !res.ok || !out || !out.ok) return toast((out && out.error) || tr('Request failed', 'విఫలమైంది'));
    if (reqType === 'export' && out.exportData) {
      const blob = new Blob([JSON.stringify(out.exportData, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `Gangaya_MyData_${ist()}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      return toast(tr('Personal DPDP data downloaded ✓', 'మీ వ్యక్తిగత డేటా డౌన్‌లోడ్ అయింది ✓'));
    }
    toast(tr('DPDP erasure request submitted to Admin ✓', 'తొలగింపు అభ్యర్థన అడ్మిన్‌కు పంపబడింది ✓'));
  } catch (e) { toast(tr('Network error', 'నెట్‌వర్క్ లోపం')); }
}

function downloadBackup(){
  const blob = new Blob([JSON.stringify(S, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `Gangaya_Finance_Backup_${ist()}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/* Security */
function unlockDevice(devId){
  if(!devId||!S.locks||!S.locks[devId])return;
  delete S.locks[devId];
  try{localStorage.setItem('g_db',JSON.stringify(S))}catch(e){}
  postLockAction('unlock',{dev:devId});
  toast(tr('Device unlocked: ','పరికరం అన్‌లాక్ చేయబడింది: ')+devId);
  draw();
}

function unlockAllDevices(){
  const keys=Object.keys(S.locks||{});
  if(!keys.length)return;
  if(!confirm(tr('Unlock all ','అన్ని ') + keys.length + tr(' locked devices?',' లాక్ చేసిన పరికరాలను అన్‌లాక్ చేయాలా?')))return;
  S.locks={};
  try{localStorage.setItem('g_db',JSON.stringify(S))}catch(e){}
  postLockAction('unlockAll',{});
  toast(tr('All locked devices cleared','అన్ని లాక్ చేసిన పరికరాలు అన్‌లాక్ చేయబడ్డాయి'));
  draw();
}

function openBlockDeviceM(devId){
  const v=(S.locks&&S.locks[devId])||{};
  const who=v.appealWho||(v.knownUser&&v.knownUser.name?`${v.knownUser.name}${v.knownUser.phone?' · '+v.knownUser.phone:''}`:'');
  openM(`
    <h3>${tr('Block Device Permanently','పరికరాన్ని శాశ్వతంగా బ్లాక్ చేయండి')}</h3>
    <p class="mute" style="margin-top:4px">${tr('Device ID:','పరికరం ID:')} <b style="font-family:monospace">${esc(devId)}</b>${who?' · '+esc(who):''}</p>
    <p class="mute" style="font-size:13px">${tr('A blocked device cannot access Management (/admin) or the Borrower Portal and cannot send appeals.','బ్లాక్ చేసిన పరికరం అడ్మిన్ మరియు కస్టమర్ పోర్టల్ రెండింటినీ ఉపయోగించలేదు.')}</p>
    <label for="blkr">${tr('Block Reason','బ్లాక్ కారణం')}</label>
    <input id="blkr" data-live="1" maxlength="200" value="${esc(tr('Unauthorized passkey attempts','అనధికారిక పాస్‌కీ ప్రయత్నాలు'))}">
    <div class="row" style="margin-top:14px">
      <button class="ghost" onclick="closeM()">${tr('Cancel','రద్దు')}</button>
      <button class="bad grow" data-dev="${esc(devId)}" onclick="confirmBlockDevice(this.dataset.dev)">${tr('Confirm Block Device','బ్లాక్ నిర్ధారించండి')}</button>
    </div>
  `);
}

function confirmBlockDevice(devId){
  if(!devId)return;
  const reason=($('#blkr')?.value||'').trim()||tr('Blocked by Admin','అడ్మిన్ ద్వారా బ్లాక్ చేయబడింది');
  const fromLock=(S.locks&&S.locks[devId])||{};
  S.blocked=S.blocked||{};
  S.blocked[devId]=Object.assign({},fromLock,{ts:Date.now(),lockTs:fromLock.ts||undefined,reason,blockedBy:'Admin'});
  if(S.locks)delete S.locks[devId];
  try{localStorage.setItem('g_db',JSON.stringify(S))}catch(e){}
  postLockAction('block',{dev:devId,reason,entry:S.blocked[devId]});
  closeM();
  toast(tr('Device permanently blocked: ','పరికరం శాశ్వతంగా బ్లాక్ చేయబడింది: ')+devId);
  draw();
}

function unblockDevice(devId){
  if(!devId||!S.blocked||!S.blocked[devId])return;
  delete S.blocked[devId];
  try{localStorage.setItem('g_db',JSON.stringify(S))}catch(e){}
  postLockAction('unblock',{dev:devId});
  toast(tr('Device unblocked: ','పరికరం అన్‌బ్లాక్ చేయబడింది: ')+devId);
  draw();
}

function blockPhonePrompt(phone, name){
  if(!phone)return;
  const reason=prompt(tr('Enter block reason for ','బ్లాక్ కారణం వ్రాయండి: ')+(name||phone), tr('Blocked by Admin','అడ్మిన్ ద్వారా బ్లాక్ చేయబడింది'));
  if(reason===null)return;
  S.blockedPhones=S.blockedPhones||{};
  S.blockedPhones[phone]={ts:Date.now(),name:name||'',reason:reason.trim()||tr('Blocked by Admin','అడ్మిన్ ద్వారా బ్లాక్ చేయబడింది')};
  (S.members||[]).forEach(m=>{if(m&&m.phone===phone)m.blocked=true;});
  try{localStorage.setItem('g_db',JSON.stringify(S))}catch(e){}
  postLockAction('blockPhone',{phone,name:name||'',reason:S.blockedPhones[phone].reason});
  toast(tr('Account blocked: ','ఖాతా బ్లాక్ చేయబడింది: ')+phone);
  draw();
}

function unblockPhone(phone){
  if(!phone)return;
  if(S.blockedPhones)delete S.blockedPhones[phone];
  (S.members||[]).forEach(m=>{if(m&&m.phone===phone)m.blocked=false;});
  try{localStorage.setItem('g_db',JSON.stringify(S))}catch(e){}
  postLockAction('unblockPhone',{phone});
  toast(tr('Account unblocked: ','ఖాతా అన్‌బ్లాక్ చేయబడింది: ')+phone);
  draw();
}

function manualBlockSubmit(){
  const mode=$('#mbk_t')?.value||'dev';
  const val=($('#mbk_v')?.value||'').trim();
  const reason=($('#mbk_r')?.value||'').trim()||tr('Blocked by Admin','అడ్మిన్ ద్వారా బ్లాక్ చేయబడింది');
  if(!val){toast(tr('Enter a Device ID or 10-digit Mobile Number','పరికరం ID లేదా 10 అంకెల మొబైల్ నంబర్ నమోదు చేయండి'));return;}
  if(mode==='phone'){
    if(!/^\d{10}$/.test(val)){toast(tr('Enter a valid 10-digit mobile number','సరైన 10 అంకెల మొబైల్ నంబర్ నమోదు చేయండి'));return;}
    const m=(S.members||[]).find(x=>x.phone===val);
    S.blockedPhones=S.blockedPhones||{};
    S.blockedPhones[val]={ts:Date.now(),name:m?m.name:'',reason};
    if(m)m.blocked=true;
    try{localStorage.setItem('g_db',JSON.stringify(S))}catch(e){}
    postLockAction('blockPhone',{phone:val,name:m?m.name:'',reason});
    toast(tr('Mobile number blocked: ','మొబైల్ నంబర్ బ్లాక్ చేయబడింది: ')+val);
  }else{
    if(val===dev){toast(tr('You cannot block the active Admin session device','ప్రస్తుత అడ్మిన్ పరికరాన్ని బ్లాక్ చేయలేరు'));return;}
    S.blocked=S.blocked||{};
    const fromLock=(S.locks&&S.locks[val])||{};
    S.blocked[val]=Object.assign({},fromLock,{ts:Date.now(),reason,blockedBy:'Admin',ua:fromLock.ua||'Manual Block'});
    if(S.locks)delete S.locks[val];
    try{localStorage.setItem('g_db',JSON.stringify(S))}catch(e){}
    postLockAction('block',{dev:val,reason,entry:S.blocked[val]});
    toast(tr('Device blocked: ','పరికరం బ్లాక్ చేయబడింది: ')+val);
  }
  draw();
}

function formatWhoLine(v){
  const parts=[];
  if(v.knownUser&&typeof v.knownUser==='object'){
    const ku=v.knownUser;
    const label=[ku.role,ku.name,ku.phone,ku.village].filter(Boolean).join(' · ');
    if(label)parts.push(label);
  }
  if(v.appealWho&&(!v.knownUser||!String(parts[0]||'').includes(v.appealWho))){
    parts.push(`${tr('Self-identified','వినియోగదారు ఇచ్చిన పేరు')}: ${v.appealWho}`);
  }
  return parts.length?parts.join(' | '):tr('Unidentified visitor (no prior account login on this device)','గుర్తించబడని వ్యక్తి (ఈ పరికరంలో గత లాగిన్ లేదు)');
}

function renderSecForensics(v){
  const loc=[v.city,v.region,v.country].filter(Boolean).join(', ');
  const netParts=[
    v.ip?`IP: ${v.ip}`:'',
    loc?`${tr('Location','ప్రాంతం')}: ${loc}`:'',
    v.ua?`${tr('System','సిస్టమ్')}: ${v.ua}`:'',
    v.screen?`${tr('Screen','స్క్రీన్')}: ${v.screen}`:'',
    v.tz?`TZ: ${v.tz}`:''
  ].filter(Boolean);
  const attHtml=Array.isArray(v.attemptsLog)&&v.attemptsLog.length
    ? v.attemptsLog.map(a=>{
        const tStr=a.ts?new Date(a.ts).toLocaleTimeString('en-IN',{timeZone:'Asia/Kolkata'}):'';
        return `<span class="chip" style="background:var(--card);border:1px solid var(--line);color:var(--ink);font-size:11px;font-family:monospace">${esc(a.role||'Try')}: "${esc(a.input||'')}"${tStr?' @ '+esc(tStr):''}</span>`;
      }).join(' ')
    : '';
  return `
    <div style="margin-top:8px;padding:10px 12px;border-radius:6px;background:var(--well);border:1px solid var(--line);display:grid;gap:8px;font-size:12.5px">
      <div>
        <div class="mute" style="font-size:11px;text-transform:uppercase;letter-spacing:0.5px;font-weight:700">${tr('Who / Device Identity','ఎవరు / పరికరం గుర్తింపు')}</div>
        <div style="margin-top:2px;color:var(--ink);font-weight:600">${esc(formatWhoLine(v))}</div>
      </div>
      <div>
        <div class="mute" style="font-size:11px;text-transform:uppercase;letter-spacing:0.5px;font-weight:700">${tr('Network, Location & Hardware','నెట్‌వర్క్, ప్రాంతం & పరికరం వివరాలు')}</div>
        <div style="margin-top:2px;color:var(--mute)">${netParts.length?esc(netParts.join(' · ')):tr('Legacy lock record — IP & device telemetry captured automatically on new locks.','పాత రికార్డు — కొత్త లాక్‌లపై IP మరియు పరికరం వివరాలు నమోదవుతాయి.')}</div>
      </div>
      ${(v.attemptedRole||attHtml)?`
        <div>
          <div class="mute" style="font-size:11px;text-transform:uppercase;letter-spacing:0.5px;font-weight:700">${tr('Attempt Details','ప్రయత్నాల వివరాలు')}${v.attemptedRole?' · '+esc(v.attemptedRole):''}</div>
          <div style="margin-top:4px;display:flex;gap:6px;flex-wrap:wrap">${attHtml||esc(v.attemptedRole)}</div>
        </div>
      `:''}
    </div>
  `;
}

function vLk(){
  const L=Object.entries(S.locks||{}).filter(([,v])=>v&&typeof v==='object').sort((a,b)=>(b[1].ts||0)-(a[1].ts||0));
  const B=Object.entries(S.blocked||{}).filter(([,v])=>v&&typeof v==='object').sort((a,b)=>(b[1].ts||0)-(a[1].ts||0));
  const BP=Object.entries(S.blockedPhones||{}).filter(([,v])=>v&&typeof v==='object').sort((a,b)=>(b[1].ts||0)-(a[1].ts||0));

  const locksCard=`<div class="card">
    <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:10px;margin-bottom:14px">
      <div>
        <h3 style="margin:0">${tr('Locked devices','లాక్ చేసిన పరికరాలు')} <span class="chip ${L.length?'bad-t':'ok'}" style="margin-left:6px">${L.length}</span></h3>
        <p class="mute" style="margin:4px 0 0;font-size:13px">${tr('Devices lock after 3 consecutive wrong passkeys. Review who attempted access, then Unlock or permanently Block.','వరుసగా 3 సార్లు తప్పు పాస్‌కీ నమోదు చేసిన పరికరాలు ఇక్కడ కనిపిస్తాయి. ఎవరు ప్రయత్నించారో చూసి అన్‌లాక్ లేదా బ్లాక్ చేయండి.')}</p>
      </div>
      <div class="row">
        <button class="ghost" onclick="refreshLocks(false)">${tr('Refresh','రీఫ్రెష్')}</button>
        ${L.length>1?`<button class="ghost" style="color:var(--bad);border-color:var(--bad)" onclick="unlockAllDevices()">${tr('Unlock all','అన్నీ అన్‌లాక్')}</button>`:''}
      </div>
    </div>
    ${L.map(([k,v])=>{
      const lockTime=v.ts?new Date(v.ts).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}):'-';
      const appealTime=v.appealTs?new Date(v.appealTs).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}):'';
      const hasAppeal=Boolean(v.appeal&&String(v.appeal).trim());
      const kuPhone=v.knownUser&&v.knownUser.phone?v.knownUser.phone:'';
      const kuName=v.knownUser&&v.knownUser.name?v.knownUser.name:'';
      const isPhoneBlocked=Boolean(kuPhone&&S.blockedPhones&&S.blockedPhones[kuPhone]);
      return `<div class="item" style="align-items:flex-start;flex-wrap:wrap;gap:14px;padding:16px 0">
        <div style="flex:1;min-width:260px">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <b style="font-family:monospace;font-size:14px">${esc(k)}</b>
            ${v.ua?`<span class="chip" style="background:var(--well);border:1px solid var(--line);color:var(--mute)">${esc(v.ua)}</span>`:''}
            ${v.ip?`<span class="chip" style="background:var(--well);border:1px solid var(--line);color:var(--ink);font-family:monospace">${esc(v.ip)}</span>`:''}
            ${k===dev?`<span class="chip warn">${tr('This device','ఈ పరికరం')}</span>`:''}
            <span class="chip ${hasAppeal?'ok':'warn'}">${hasAppeal?tr('Appeal received','అభ్యర్థన అందింది'):tr('No appeal yet','అభ్యర్థన లేదు')}</span>
          </div>
          <div class="mute" style="font-size:12.5px;margin-top:4px">${tr('Locked on','లాక్ అయిన సమయం')}: ${esc(lockTime)}</div>
          ${renderSecForensics(v)}
          <div style="margin-top:8px;padding:10px 12px;border-radius:6px;background:var(--well);border:1px solid var(--line)">
            <div class="mute" style="font-size:11px;text-transform:uppercase;letter-spacing:0.5px;font-weight:700">${tr('Appeal message','అభ్యర్థన సందేశం')}${appealTime?' · '+esc(appealTime):''}</div>
            <div style="margin-top:3px;font-size:14px;color:${hasAppeal?'var(--ink)':'var(--mute)'}">${hasAppeal?esc(v.appeal):tr('No appeal submitted by user yet.','వినియోగదారు ఇంకా అభ్యర్థన పంపలేదు.')}</div>
          </div>
        </div>
        <div style="display:flex;flex-direction:column;gap:8px;min-width:148px">
          <button class="gold" data-dev="${esc(k)}" onclick="unlockDevice(this.dataset.dev)">${tr('Unlock device','పరికరం అన్‌లాక్')}</button>
          ${k!==dev?`<button class="bad" data-dev="${esc(k)}" onclick="openBlockDeviceM(this.dataset.dev)">${tr('Block device','పరికరం బ్లాక్')}</button>`:''}
          ${kuPhone&&!isPhoneBlocked?`<button class="ghost" style="color:var(--bad);border-color:var(--bad)" data-ph="${esc(kuPhone)}" data-nm="${esc(kuName)}" onclick="blockPhonePrompt(this.dataset.ph,this.dataset.nm)">${tr('Block phone','ఫోన్ బ్లాక్')}</button>`:''}
        </div>
      </div>`;
    }).join('')||emptyStateHtml({
      compact: true,
      tag: tr('SECURITY HEALTHY', 'భద్రత బాగుంది'),
      title: tr('No locked devices at the moment', 'ప్రస్తుతం లాక్ చేసిన పరికరాలు లేవు'),
      desc: tr('Any device locked after 3 wrong passkey attempts appears here with unlock & forensic controls.', 'మూడు తప్పు పాస్‌కీ ప్రయత్నాల తర్వాత లాక్ అయిన పరికరాలు ఇక్కడ కనిపిస్తాయి.')
    })}
  </div>`;

  const blockedCard=`<div class="card">
    <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:10px;margin-bottom:14px">
      <div>
        <h3 style="margin:0">${tr('Blocked Devices & Accounts','బ్లాక్ చేసిన పరికరాలు & ఖాతాలు')} <span class="chip ${B.length+BP.length?'bad-t':'ok'}" style="margin-left:6px">${B.length+BP.length}</span></h3>
        <p class="mute" style="margin:4px 0 0;font-size:13px">${tr('Blocked devices and mobile numbers are denied access to both Admin and Borrower portals.','బ్లాక్ చేయబడిన పరికరాలు మరియు మొబైల్ నంబర్లకు యాక్సెస్ పూర్తిగా నిరోధించబడుతుంది.')}</p>
      </div>
    </div>
    <div style="padding:12px;border-radius:6px;background:var(--well);border:1px solid var(--line);margin-bottom:14px">
      <div class="mute" style="font-size:11px;text-transform:uppercase;letter-spacing:0.5px;font-weight:700;margin-bottom:8px">${tr('Manual Block Control','మాన్యువల్ బ్లాక్')}</div>
      <div class="row">
        <select id="mbk_t">
          <option value="dev">${tr('Device ID','పరికరం ID')}</option>
          <option value="phone">${tr('Mobile Number','మొబైల్ నంబర్')}</option>
        </select>
        <input id="mbk_v" class="grow" data-live="1" placeholder="${tr('Enter Device ID (e.g. d_...) or 10-digit phone','పరికరం ID లేదా 10 అంకెల ఫోన్ నంబర్')}">
        <input id="mbk_r" class="grow" data-live="1" placeholder="${tr('Reason (optional)','కారణం')}">
        <button class="bad" onclick="manualBlockSubmit()">${tr('Block Access','యాక్సెస్ బ్లాక్ చేయండి')}</button>
      </div>
    </div>
    ${B.map(([k,v])=>{
      const bTime=v.ts?new Date(v.ts).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}):'-';
      return `<div class="item" style="align-items:flex-start;flex-wrap:wrap;gap:12px;padding:14px 0">
        <div style="flex:1;min-width:240px">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <span class="chip bad-t">${tr('Blocked Device','బ్లాక్ పరికరం')}</span>
            <b style="font-family:monospace;font-size:14px">${esc(k)}</b>
            ${v.ua?`<span class="chip" style="background:var(--well);border:1px solid var(--line);color:var(--mute)">${esc(v.ua)}</span>`:''}
          </div>
          <div class="mute" style="font-size:12.5px;margin-top:4px">${tr('Blocked on','బ్లాక్ చేసిన సమయం')}: ${esc(bTime)} · <b>${tr('Reason','కారణం')}:</b> ${esc(v.reason||'-')}</div>
          ${renderSecForensics(v)}
        </div>
        <button class="ghost" style="color:var(--ok);border-color:var(--ok)" data-dev="${esc(k)}" onclick="unblockDevice(this.dataset.dev)">${tr('Unblock device','అన్‌బ్లాక్')}</button>
      </div>`;
    }).join('')}
    ${BP.map(([ph,v])=>{
      const bTime=v.ts?new Date(v.ts).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}):'-';
      return `<div class="item" style="align-items:center;flex-wrap:wrap;gap:12px;padding:12px 0">
        <div>
          <span class="chip bad-t" style="margin-right:6px">${tr('Blocked Phone','బ్లాక్ ఫోన్')}</span>
          <b>${esc(ph)}</b>${v.name?' · '+esc(v.name):''}
          <div class="mute" style="font-size:12.5px;margin-top:3px">${tr('Blocked on','సమయం')}: ${esc(bTime)} · <b>${tr('Reason','కారణం')}:</b> ${esc(v.reason||'-')}</div>
        </div>
        <button class="ghost" style="color:var(--ok);border-color:var(--ok)" data-ph="${esc(ph)}" onclick="unblockPhone(this.dataset.ph)">${tr('Unblock phone','అన్‌బ్లాక్')}</button>
      </div>`;
    }).join('')}
    ${(B.length===0&&BP.length===0)?`<p class="mute" style="text-align:center;padding:12px 0">${tr('No permanently blocked devices or accounts.','బ్లాక్ చేసిన పరికరాలు లేదా ఖాతాలు లేవు.')}</p>`:''}
  </div>`;

  return locksCard + blockedCard;
}

/* ---------- Enhanced Borrower Portal (Customer Panel) ---------- */
/* ---------- Revitalized Borrower Portal (Mobile-First FinTech Client Experience) ---------- */
function adjustPayBoost(val, dueAmt, inst) {
  window.payBoost = Math.max(0, Number(val) || 0);
  const safeDue = Math.max(0, Number(dueAmt) || 0);
  const baseInst = Math.max(1, Number(inst) || 1);
  const newWeekly = baseInst + window.payBoost;
  const bAmt = Math.min(safeDue, newWeekly);
  const normalWks = Math.max(1, Math.ceil(safeDue / baseInst));
  const boostWks = Math.max(1, Math.ceil(safeDue / newWeekly));
  const savedWks = Math.max(0, normalWks - boostWks);
  const finishStr = new Date(Date.now() + 330 * 60000 + boostWks * 7 * 86400000).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: 'UTC' });
  if ($('#boostVal')) $('#boostVal').textContent = '+' + inr(window.payBoost) + ' / ' + tr('wk','వారం');
  if ($('#boostRes')) $('#boostRes').innerHTML = savedWks > 0
    ? `<span style="color:var(--ok);font-weight:700">${inr(safeDue)} ÷ ${inr(newWeekly)}/wk = ${boostWks} ${tr('wks','వారాలు')}</span> <span class="mute">(${tr('Debt-free by','రుణ విముక్తి')}: <b>${esc(finishStr)}</b> · <b>${savedWks} ${tr('wks faster!','వారాలు ముందుగా!')}</b>)</span>`
    : `${inr(safeDue)} ÷ ${inr(baseInst)}/wk = <b>${normalWks} ${tr('weeks left','వారాలు మిగిలాయి')}</b> (${esc(finishStr)})`;
  if ($('#boostBtn')) $('#boostBtn').textContent = tr('Pay Boosted Week','అదనపు చెల్లింపు') + ' (' + inr(bAmt) + ') →';
}

function toggleEpView() {
  window.epGridMode = !window.epGridMode;
  draw();
}

function scrollEpStrip(dir) {
  const el = document.querySelector('.nf-episodes');
  if (el && el.scrollBy) el.scrollBy({ left: dir * 320, behavior: 'smooth' });
}

function jumpToNextDueEp() {
  const el = document.querySelector('.nf-ep-card.due');
  if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
}

function shareDueSummary(mid) {
  const m = mem(mid);
  if (!m) return;
  const d = due(m), l = loanOf(m), nc = nextCollectionInfo(m);
  const txt = `${tr('Gangaya Finance Khata Summary','గంగయ్య ఫైనాన్స్ ఖాతా వివరాలు')}: ${nm(m)} | ${tr('Balance Due','బకాయి')}: ${inr(d)} | ${tr('Weekly','వారానికి')}: ${inr(l.inst)} (${nc.shortLabel || ''}) | UPI: ${getUpiId()}`;
  copyTextSafe(txt, tr('Khata summary copied to share!','ఖాతా వివరాలు కాపీ చేయబడ్డాయి!'));
}

window.cTab = window.cTab || 'loan';

function renderRoadmapSteps(totalInst, paidCount, inst) {
  const safeTotal = Math.min(52, Math.max(0, Number(totalInst) || 0));
  if (safeTotal <= 0) return '';
  const safePaid = Math.min(safeTotal, Math.max(0, Number(paidCount) || 0));
  const eachAmt = Number(inst) || 0;
  let out = '';
  for (let i = 1; i <= safeTotal; i++) {
    const ep = String(i).padStart(2, '0');
    if (i <= safePaid) {
      out += `<div class="nf-ep-card paid"><div style="display:flex;justify-content:space-between;font-size:11px;font-weight:800"><span>EP ${ep}</span><span style="color:var(--ok)">✓ PAID</span></div><div style="font-weight:700;font-size:15px">${eachAmt?inr(eachAmt):'Paid'}</div><div class="mute" style="font-size:11px">Week ${i}</div></div>`;
    } else if (i === safePaid + 1) {
      out += `<div class="nf-ep-card due"><div style="display:flex;justify-content:space-between;font-size:11px;font-weight:800"><span>EP ${ep}</span><span style="color:var(--brass)">DUE NEXT</span></div><div style="font-weight:800;font-size:16px">${eachAmt?inr(eachAmt):'Due'}</div><div class="mute" style="font-size:11px">Week ${i}</div></div>`;
    } else {
      out += `<div class="nf-ep-card upcoming"><div style="display:flex;justify-content:space-between;font-size:11px;font-weight:700"><span>EP ${ep}</span><span>SCHED</span></div><div style="font-weight:700;font-size:15px">${eachAmt?inr(eachAmt):'-'}</div><div class="mute" style="font-size:11px">Week ${i}</div></div>`;
    }
  }
  return out;
}

function client(){
  const m = S.members.find(x => x.phone === U.phone);
  if (!m) { setU({ role: null, phone: null }); return login(); }
  const pBlk = getPhoneBlock(m.phone);
  if (pBlk) {
    if (typeof window !== 'undefined') window.lastBlockedInfo = { phone: m.phone, blk: pBlk };
    setU({ role: null, phone: null });
    return blockedAccountView(pBlk, m.phone);
  }
  const pendingReqs = typeof getEffectivePendingFieldRequests === 'function' ? getEffectivePendingFieldRequests(m) : (Array.isArray(S.pendingFieldRequests) ? S.pendingFieldRequests : []);
  if (pendingReqs.length > 0) {
    const firstReq = pendingReqs[0];
    const reqLabels = (firstReq.fields || []).map(f => esc(tr(f.label, f.te || f.label))).join(', ');
    if (typeof maybeOpenMandatoryPrompts === 'function' && typeof setTimeout === 'function') {
      setTimeout(() => { try { maybeOpenMandatoryPrompts(); } catch (e) {} }, 25);
    }
    return head(
      tr('Verification Required', 'వివరాలు తప్పనిసరి'),
      `<span class="chip bad-t">${tr('ACCESS LOCKED','యాక్సెస్ లాక్')}</span><button class="ghost" onclick="out()">${tr('Sign out','సైన్ అవుట్')}</button>`,
      `<span class="mute" style="font-size:12.5px">${tr('Portal locked until required fields are submitted','తప్పనిసరి వివరాలు సమర్పించే వరకు పోర్టల్ లాక్ చేయబడింది')}</span>`
    ) + `
      <main>
        <div class="card" style="max-width:620px;margin:28px auto;border-top:4px solid #E50914">
          <span class="chip bad-t">${tr('REQUIRED FIELD VERIFICATION PENDING','తప్పనిసరి ఫీల్డ్ వివరాలు పెండింగ్‌లో ఉన్నాయి')}</span>
          <h2 style="margin:10px 0 6px">${esc(tr(firstReq.title || 'Required Information Missing', firstReq.titleTe || firstReq.title || 'తప్పనిసరి వివరాలు అవసరం'))}</h2>
          <p class="mute" style="font-size:13.5px;line-height:1.6">${esc(firstReq.reason || tr('Admin requires the following mandatory field(s) before you can access your Digital Khata, Passbook, or Payments.','మీ డిజిటల్ ఖాతా, పాస్‌బుక్ లేదా చెల్లింపులను ఉపయోగించే ముందు అడ్మిన్ కోరిన తప్పనిసరి వివరాలను సమర్పించండి.'))}</p>
          ${reqLabels ? `<div style="margin:12px 0;padding:10px 12px;background:var(--well);border:1px solid var(--line);border-radius:6px;font-size:13px"><b>${tr('Required Field(s):','తప్పనిసరి ఫీల్డ్స్:')}</b> ${reqLabels}</div>` : ''}
          <div class="row" style="margin-top:14px">
            <button type="button" class="gold grow" onclick="openRequiredFieldsPrompt()">${tr('Submit Required Details to Unlock Portal →','వివరాలు సమర్పించి పోర్టల్ తెరవండి →')}</button>
          </div>
        </div>
      </main>
    `;
  }
  const c = loanCycle(m);
  const l = { amt: c.amt, repay: c.repay, inst: c.inst };
  const d = c.due;
  const p = c.activePaid;
  const totalInst = c.totalInst;
  const paidCount = c.paidCount;
  const remInst = c.remInst;
  const nf = S.notifs.filter(n => n.mid === m.id).reverse();
  const unreadNf = nf.filter(n => !n.read);
  const pf = S.proofs.filter(p => p.mid === m.id).reverse();
  const v = vil(m.vid);
  const ts = borrowerTrustScore(m);
  const nc = nextCollectionInfo(m);
  const tab = window.cTab || 'loan';
  const segCount = ts.score >= 820 ? 4 : ts.score >= 720 ? 3 : ts.score >= 580 ? 2 : 1;

  const topClientLinks = `
    <a class="${tab==='loan'?'on':''}" onclick="window.cTab='loan';draw()">${tr('My Khata','నా ఖాతా')}</a>
    <a class="${tab==='passbook'?'on':''}" onclick="window.cTab='passbook';draw()">${tr('Passbook','పాస్‌బుక్')}</a>
    <a class="${tab==='deposits'?'on':''}" onclick="window.cTab='deposits';draw()">${tr('FD & RD','FD & RD')}</a>
    <a class="${tab==='agreement'?'on':''}" onclick="window.cTab='agreement';draw()">${tr('KYC','ఒప్పందం')}</a>
    <a class="${tab==='notices'?'on':''}" onclick="openClientNotices('${m.id}')">${tr('Notices','నోటీసులు')} ${unreadNf.length?`<span class="tab-badge">${unreadNf.length}</span>`:''}</a>
    <a class="${tab==='helpdesk'?'on':''}" onclick="openClientHelpdesk('${m.id}')">${tr('Support','సహాయం')}</a>
    <a class="${tab==='profile'?'on':''}" onclick="window.cTab='profile';draw()">${tr('Profile','ప్రొఫైల్')}</a>
  `;

  const mobClientNav = `
    <nav class="nf-mobile-nav hide-desk">
      <a class="${tab==='loan'?'on':''}" onclick="window.cTab='loan';draw()">${tr('My Khata','నా ఖాతా')}</a>
      <a class="${tab==='passbook'?'on':''}" onclick="window.cTab='passbook';draw()">${tr('Passbook','పాస్‌బుక్')}</a>
      <a class="${tab==='deposits'?'on':''}" onclick="window.cTab='deposits';draw()">${tr('FD/RD','పొదుపు')}</a>
      <a class="${tab==='agreement'?'on':''}" onclick="window.cTab='agreement';draw()">${tr('KYC','ఒప్పందం')}</a>
      <a class="${tab==='notices'?'on':''}" onclick="openClientNotices('${m.id}')">${tr('Notices','నోటీసులు')} ${unreadNf.length?`<span class="tab-badge">${unreadNf.length}</span>`:''}</a>
      <a class="${tab==='helpdesk'?'on':''}" onclick="openClientHelpdesk('${m.id}')">${tr('Support','సహాయం')}</a>
      <a class="${tab==='profile'?'on':''}" onclick="window.cTab='profile';draw()">${tr('Profile','ప్రొఫైల్')}</a>
    </nav>
  `;

  const profilePill = `<button class="nf-profile-pill ${tab==='profile'?'on':''}" onclick="window.cTab='profile';draw()" title="${tr('Open Borrower Profile & Settings','ప్రొఫైల్ & సెట్టింగ్స్')}"><div style="width:26px;height:26px;border-radius:3px;background:#E50914;color:#FFFFFF;display:flex;align-items:center;justify-content:center;font-family:'Bebas Neue',sans-serif;font-size:15px">${esc(initialsOf(nm(m)))}</div><span>${esc(nm(m))}</span></button>`;

  const demoPreviewBanner = (isDemoPreviewSession() || m.isDemoAccount || m.isReadOnlyDemo) ? `
    <div class="nf-band" style="padding-bottom:0;margin-top:8px">
      <div class="card" style="padding:12px 16px;border:1px solid var(--ok-border);border-left:4px solid var(--ok);background:rgba(70,211,105,0.08);display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
        <div>
          <span class="chip ok" style="margin-right:6px">${tr('DEMO ACCOUNT OPEN · SANDBOX MODE','డెమో ఖాతా · శాండ్‌బాక్స్ మోడ్')}</span>
          <b>${tr('All Client Portal Actions Permitted Visually','అన్ని క్లయింట్ ఆప్షన్లు పనిచేస్తాయి')}</b>
          <span class="mute" style="font-size:12px"> — ${tr('Zero data is added to real Admin records; closing Demo in Admin clears everything.','అసలు అడ్మిన్ రికార్డులలో ఏవీ సేవ్ కావు; అడ్మిన్ డెమో క్లోజ్ చేసినప్పుడు అన్నీ క్లియర్ అవుతాయి.')}</span>
        </div>
        <button type="button" class="ghost" onclick="out()">${tr('Exit Demo','డెమో ముగించు')}</button>
      </div>
    </div>
  ` : '';

  let body = '';

  if (tab === 'loan') {
    body = `
      ${_ephemeralEmailSession ? `
        <div class="nf-band" style="padding-bottom:0">
          <div class="card" style="padding:12px 16px;border:1px solid var(--ok-border);border-left:4px solid var(--ok);background:rgba(70,211,105,0.08);display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
            <div><span class="chip ok" style="margin-right:6px">${tr('ONE-TIME EMAIL SESSION','వన్-టైమ్ ఈమెయిల్ సెషన్')}</span> <b>${tr('Temporary Private Access Active','తాత్కాలిక ప్రైవేట్ యాక్సెస్')}</b> — <span class="mute" style="font-size:12px">${tr('Link invalidated; session terminates immediately when you close this tab.','ఈ లింక్ మళ్లీ పనిచేయదు; ట్యాబ్ మూసివేసిన వెంటనే సెషన్ ముగుస్తుంది.')}</span></div>
            <button class="ghost" onclick="out()">${tr('End Session Now','సెషన్ ముగించు')}</button>
          </div>
        </div>
      ` : ''}
      ${(!m.email || !m.appSubmitted) ? `
        <div class="nf-band" style="padding-bottom:0">
          <div class="card" style="padding:16px 18px;border:1px solid var(--brass);border-left:4px solid var(--brass);background:var(--well);display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
            <div style="flex:1;min-width:240px">
              <span class="chip bad-t" style="margin-right:6px">${tr('ACTION REQUIRED','తప్పనిసరి సమాచారం')}</span>
              <b>${tr('Submit Your Application Details & Email Address','మీ దరఖాస్తు & ఈమెయిల్ వివరాలు నమోదు చేయండి')}</b>
              <div class="mute" style="font-size:12.5px;margin-top:4px">${tr('Add your email & full details so all loan approvals, official UPI receipts, and alerts are sent directly from Admin to your email.','అన్ని రుణ ఆమోదాలు, రసీదులు మరియు అలర్ట్స్ మీ ఈమెయిల్‌కు రావడానికి దయచేసి వివరాలు సమర్పించండి.')}</div>
            </div>
            <button class="gold" onclick="openApplicationForm('${m.id}')">${tr('Complete Application & Add Email ›','దరఖాస్తు & ఈమెయిల్ నమోదు ›')}</button>
          </div>
        </div>
      ` : ''}

      <!-- Full-Bleed Edge-to-Edge Member Account Billboard -->
      <section class="nf-stage" style="padding:32px 28px">
        <div class="nf-stage-inner">
          <div>
            <div class="nf-series-badge"><i>G</i> KHATA ACCOUNT #${esc(m.id.toUpperCase())} · ${esc(vl(v))}</div>
            <h1 class="nf-hero-title" style="font-size:48px;margin-bottom:8px">${esc(nm(m))}</h1>
            <div class="nf-meta-row" style="margin-top:6px">
              <span class="nf-match">${d <= 0 ? tr('Loan Cleared','పూర్తయింది') + ' ✓' : tr('Active Schedule','యాక్టివ్ లోన్')}</span>
              <span class="nf-hd-tag">${day(v.day)} ${tr('VISIT','వసూలు')}</span>
              <span class="nf-hd-tag">${c.isClosed ? tr('CLOSED','ముగిసింది') : paidCount + '/' + totalInst + ' ' + tr('PAID','చెల్లించారు')}</span>
            </div>

            <div style="margin:18px 0 8px;display:flex;justify-content:space-between;align-items:flex-end;flex-wrap:wrap;gap:14px">
              <div>
                <div class="nf-stage-lbl">${tr('Balance Due','బకాయి మొత్తం')}</div>
                <div class="amt nf-stage-amt">${inr(d)}</div>
              </div>
              ${d > 0 && nc.shortLabel ? `
                <div>
                  <div class="nf-stage-lbl" style="font-size:11px">${tr('Next Collection Visit','తదుపరి వసూలు రోజు')}</div>
                  <div class="nf-stage-val" style="font-size:15.5px;font-weight:700">${esc(nc.shortLabel)} · <span style="color:${nc.isToday?'#E50914':'var(--ok)'}">${esc(nc.label)}</span></div>
                </div>
              ` : ''}
            </div>

            <div class="bar" style="background:#2A2A2A;height:8px;max-width:520px"><i style="width:${prog(m)}%;background:#E50914"></i></div>
            <div class="nf-stage-lbl" style="display:flex;justify-content:space-between;max-width:520px;font-size:12px;text-transform:none;letter-spacing:0;font-weight:500;margin-top:6px">
              <span>${inr(p)} ${tr('paid','చెల్లించారు')} (${prog(m)}%)</span>
              <span>${tr('Total Repayable','మొత్తం')}: ${inr(l.repay)}</span>
            </div>

            <div class="row" style="margin-top:20px">
              ${d > 0 ? `<button class="nf-play" onclick="document.getElementById('pay-section')?.scrollIntoView({behavior:'smooth'})"><svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4 2.5v11l9-5.5z"/></svg> ${tr('Pay Installment Now','వాయిదా చెల్లించండి')}</button>` : ''}
              <button onclick="openClientCalculatorM('${m.id}')">${tr('Loan Tier Calculator','రుణ క్యాలిక్యులేటర్')}</button>
              <button onclick="window.cTab='deposits';draw()">${tr('FD & RD (+1.5%)','FD & RD పొదుపు')}</button>
              <button onclick="printPassbookDoc(mem('${m.id}'))">${tr('Passbook (PDF)','పాస్‌బుక్ PDF')}</button>
              <button onclick="exportPassbookCSV('${m.id}')">${tr('CSV Statement','CSV స్టేట్‌మెంట్')}</button>
              <button onclick="openChangePassM('${m.id}')">${tr('Change PIN','పిన్ మార్చండి')}</button>
            </div>
          </div>

          <!-- Trust Score & Visit Telemetry Box -->
          <div class="nf-trust-box">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
              <span class="nf-stage-lbl" style="font-size:11px;letter-spacing:1.2px">${tr('Trust Score','ట్రస్ట్ స్కోర్')}</span>
              <span class="chip ${ts.score>=700?'ok':''}">${esc(ts.tier)}</span>
            </div>
            <div style="display:flex;align-items:baseline;gap:10px;margin-top:6px">
              <span class="amt nf-stage-val" style="font-size:44px">${ts.score}</span>
              <span class="nf-trust-lbl" style="font-size:13px">/ 900</span>
            </div>
            <div class="nf-trust-meter">
              <div class="nf-trust-seg ${segCount>=1?'on s1':''}"></div>
              <div class="nf-trust-seg ${segCount>=2?'on s2':''}"></div>
              <div class="nf-trust-seg ${segCount>=3?'on s3':''}"></div>
              <div class="nf-trust-seg ${segCount>=4?'on s4':''}"></div>
            </div>
            <div class="nf-trust-divider" style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px">
              <div>
                <div class="nf-trust-lbl">${tr('Weekly Due','వారపు వాయిదా')}</div>
                <b class="nf-stage-val" style="font-size:15px">${c.isClosed ? '₹0' : inr(l.inst)}</b>
              </div>
              <div>
                <div class="nf-trust-lbl">${tr('Remaining','మిగిలినవి')}</div>
                <b class="nf-stage-val" style="font-size:15px">${c.isClosed ? tr('0 Wks','0 వా') : remInst + ' ' + tr('Wks','వారాలు')}</b>
              </div>
              <div>
                <div class="nf-trust-lbl">${tr('Unlocked Limit','అర్హత పరిమితి')}</div>
                <b style="color:var(--ok);font-size:15px">${inr(ts.limit)}</b>
              </div>
            </div>
            <div class="nf-trust-divider" style="padding-top:10px;margin-top:10px;display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
              <span class="nf-stage-lbl" style="font-size:11.5px;text-transform:none;letter-spacing:0;font-weight:500">${ts.score >= 800 ? tr('Top Platinum Limit Unlocked ✓','అత్యున్నత స్థాయి ✓') : `${tr('Next','తదుపరి')}: ${esc(ts.nextTierName)} (${inr(ts.nextTierLimit)})`}</span>
              <button class="ghost nf-trust-cert-btn" onclick="printTrustCertificate('${m.id}')">${tr('Trust Certificate (PDF)','ట్రస్ట్ సర్టిఫికెట్')}</button>
            </div>
          </div>
        </div>
      </section>

      <main>
        ${(() => {
          const mk = (S.kyc || {})[m.id];
          const needsSign = Boolean(mk && (mk.signRequested || mk.redo) && !(mk.status === 'verified' && !mk.redo));
          if (!needsSign) return '';
          return `
            <div class="card" style="border:1.5px solid var(--brass);border-left:5px solid var(--brass);background:rgba(229,9,20,0.08)">
              <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:10px">
                <div>
                  <span class="chip bad-t">${tr('Action Required by Admin','అడ్మిన్ సూచన: తప్పనిసరి')}</span>
                  <h3 style="margin:8px 0 4px">${tr('Signature, Aadhaar Photo & Signed Thumb Xerox Required','సంతకం, ఆధార్ ఫోటో & బొటనవేలి ముద్ర జిరాక్స్ అప్‌లోడ్ చేయండి')}</h3>
                  <p class="mute" style="margin:0;font-size:13px">${esc(mk.redoReason || mk.signNote || tr('Print the agreement xerox, sign and place your left thumb impression, sign digitally in the app, and upload photos of Aadhaar + signed xerox for Admin verification and lock.','అగ్రిమెంట్ జిరాక్స్ తీసి సంతకం & వేలిముద్ర వేసి, ఆధార్ ఫోటో మరియు జిరాక్స్ ఫోటో అప్‌లోడ్ చేయండి.'))}</p>
                </div>
                <div class="row">
                  <button class="ghost" onclick="printAgreementDoc(mem('${m.id}'))">${tr('Print Agreement Xerox','జిరాక్స్ ప్రింట్')}</button>
                  <button class="gold" onclick="kycM_client('${m.id}')">${tr('Sign & Upload Docs Now','ఇప్పుడే సంతకం & అప్‌లోడ్')}</button>
                </div>
              </div>
            </div>
          `;
        })()}
        ${c.isClosed ? `
          <div class="card" style="text-align:center;padding:28px 20px;border:1px solid var(--ok-border);border-left:4px solid var(--ok)">
            <div style="font-size:32px;color:var(--ok);line-height:1;margin-bottom:8px">✓</div>
            <h3 style="margin:0 0 6px;color:var(--ink)">${tr('Previous Loan Cleared & Schedule Closed', 'రుణం పూర్తిగా చెల్లించబడింది & షెడ్యూల్ ముగిసింది')}</h3>
            <p class="mute" style="margin:0 auto 14px;max-width:560px;font-size:13.5px;line-height:1.5">${tr('All previous loan installments have been successfully cleared. There are zero pending dues. When a new loan is approved and disbursed, a fresh weekly installment schedule will automatically open.', 'మునుపటి రుణ వాయిదాలన్నీ పూర్తిగా చెల్లించబడ్డాయి. ఎటువంటి బకాయిలు లేవు. మీకు కొత్త రుణం మంజూరైన వెంటనే నూతన వారపు వాయిదాల షెడ్యూల్ ఆటోమేటిక్‌గా ప్రారంభమవుతుంది.')}</p>
            <button class="gold" onclick="printNocDoc(mem('${m.id}'))">${tr('Download No Dues Certificate (NOC · PDF)','నో డ్యూస్ సర్టిఫికెట్ (NOC · PDF)')}</button>
          </div>
        ` : (totalInst > 0 ? `
          <section>
            <div class="nf-band-head" style="margin-bottom:8px">
              <div>
                <h3 style="margin:0;font-size:20px">${tr('Weekly Installment Episodes','వారపు వాయిదాల ఎపిసోడ్‌లు')}</h3>
                <span class="mute">${paidCount} of ${totalInst} ${tr('installments completed','వాయిదాలు పూర్తయ్యాయి')}</span>
              </div>
              <div class="row">
                ${!window.epGridMode ? `<button class="ghost" style="font-size:12px;padding:5px 10px" onclick="scrollEpStrip(-1)" title="Scroll Left">‹</button><button class="ghost" style="font-size:12px;padding:5px 10px" onclick="scrollEpStrip(1)" title="Scroll Right">›</button><button class="ghost" style="font-size:12px;padding:5px 10px" onclick="jumpToNextDueEp()">${tr('Next Due','తదుపరి')}</button>` : ''}
                <button class="ghost" style="font-size:12px;padding:5px 10px" onclick="toggleEpView()">${window.epGridMode ? tr('Strip View','స్ట్రిప్ వ్యూ') : tr('Grid All','అన్నీ చూడు')}</button>
                <button class="ghost" style="font-size:12px;padding:6px 12px" onclick="openAmortModal('${m.id}')">${tr('Amortization & Cost Split','అసలు & వడ్డీ విభజన')}</button>
                <span class="chip">${tr('Season 1 · Weekly Track','సీజన్ 1')}</span>
              </div>
            </div>
            <div class="nf-episodes ${window.epGridMode?'grid-mode':''}">
              ${renderRoadmapSteps(totalInst, paidCount, l.inst)}
            </div>
          </section>
        ` : '')}

        ${d > 0 ? (() => {
          const boost = (window.payBoost !== undefined) ? Number(window.payBoost) : 200;
          const safeInst = Math.max(1, l.inst);
          const newWeekly = safeInst + boost;
          const bPayAmt = Math.min(d, newWeekly);
          const nWks = Math.max(1, Math.ceil(d / safeInst));
          const bWks = Math.max(1, Math.ceil(d / newWeekly));
          const sWks = Math.max(0, nWks - bWks);
          return `<div class="card" style="border-left:4px solid var(--ok)">
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
              <div>
                <h3 style="margin:0;font-size:18px">${tr('Early Payoff Booster','వేగవంతమైన రుణ విముక్తి ప్లానర్')}</h3>
                <div class="mute" style="font-size:12.5px">${tr('Add a small weekly boost to close your loan faster with 0% pre-closure fees.','ప్రతి వారం కొంత అదనంగా చెల్లించి ఎటువంటి పెనాల్టీ లేకుండా రుణాన్ని ముందుగానే క్లియర్ చేయండి.')}</div>
              </div>
              <button class="ghost" style="font-size:12px" onclick="shareDueSummary('${m.id}')">${tr('Copy Due Summary','వివరాలు కాపీ')}</button>
            </div>
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:14px;align-items:center;margin-top:12px">
              <div>
                <div style="display:flex;justify-content:space-between;font-size:13px">
                  <span class="mute">${tr('Extra Weekly Boost','అదనపు వారపు మొత్తం')}</span>
                  <b id="boostVal" style="color:var(--ok)">+${inr(boost)} / ${tr('wk','వారం')}</b>
                </div>
                <input type="range" min="0" max="1000" step="100" value="${boost}" style="margin:10px 0" oninput="adjustPayBoost(this.value,${d},${safeInst})">
              </div>
              <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;background:var(--well);padding:10px 14px;border-radius:6px;border:1px solid var(--line)">
                <div id="boostRes" style="font-size:13px">${sWks > 0 ? `<span style="color:var(--ok);font-weight:700">${inr(d)} ÷ ${inr(newWeekly)}/wk = ${bWks} ${tr('wks','వారాలు')}</span> <span class="mute">(${tr('vs','సాధారణం:')} ${nWks} ${tr('wks','వా')} · <b>${sWks} ${tr('wks faster!','వారాలు ముందుగా!')}</b>)</span>` : `${inr(d)} ÷ ${inr(safeInst)}/wk = <b>${nWks} ${tr('weeks left','వారాలు మిగిలాయి')}</b>`}</div>
                <div class="row" style="gap:6px">
                  <button class="ghost" style="font-size:12px" onclick="setA(Math.min(${d},${safeInst*2}));document.getElementById('pay-section')?.scrollIntoView({behavior:'smooth'})">${tr('Pay 2 Weeks','2 వారాలు కట్టు')} (${inr(Math.min(d,safeInst*2))})</button>
                  <button id="boostBtn" class="gold" onclick="setA(Math.min(${d},${safeInst}+(window.payBoost??200)));document.getElementById('pay-section')?.scrollIntoView({behavior:'smooth'})">${tr('Pay Boosted Week','అదనపు చెల్లింపు')} (${inr(bPayAmt)}) →</button>
                </div>
              </div>
            </div>
          </div>
          <div class="card" id="pay-section" style="border-top:4px solid var(--brass)">
            ${payUI(m)}
          </div>`;
        })() : ''}

        ${d <= 0 ? applyUI(m) : ''}
        ${(() => {
          const lfInfo = computeLateFeeClient(m);
          const myApps = (S.applications || []).filter(a => a && (a.mid === m.id || a.phone === m.phone));
          const latApp = myApps.length ? myApps[myApps.length - 1] : null;
          const myRest = (S.restructureReqs || []).filter(r => r && r.mid === m.id).slice(-1)[0] || null;
          const restLock = getActiveLoanRestructureLock(m);
          const g = m.guarantor && m.guarantor.name ? m.guarantor : null;
          const gHist = getGuarantorHistoryList(m.id);
          const dynOff = calcDynamicLoanOfferClient(m, 10000, 20);
          return `
            ${latApp ? (() => {
              const st = String(latApp.status || 'pending');
              const s1 = true, s2 = st !== 'pending', s3 = (st === 'approved' || st === 'completed' || st === 'rejected' || st === 'disbursed'), s4 = (st === 'completed' || st === 'disbursed' || d > 0 || p > 0);
              return `<div class="card" style="border-top:3px solid var(--ok)">
                <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px">
                  <h3 style="margin:0">${tr('Application Status Tracker','దరఖాస్తు స్టేటస్ ట్రాకర్')} #${esc(latApp.id)}</h3>
                  <span class="chip ${st==='rejected'?'bad-t':(s3?'ok':'warn')}">${esc(st.replace('_',' ').toUpperCase())}</span>
                </div>
                <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;font-size:11.5px;text-align:center">
                  <div style="padding:8px;border-radius:6px;background:${s1?'rgba(70,211,105,0.12)':'var(--well)'};border:1px solid ${s1?'var(--ok)':'var(--line)'}"><b>1. ${tr('Submitted','సమర్పణ')}</b></div>
                  <div style="padding:8px;border-radius:6px;background:${s2?'rgba(70,211,105,0.12)':'var(--well)'};border:1px solid ${s2?'var(--ok)':'var(--line)'}"><b>2. ${tr('Under Review','పరిశీలన')}</b></div>
                  <div style="padding:8px;border-radius:6px;background:${s3?(st==='rejected'?'rgba(229,9,20,0.12)':'rgba(70,211,105,0.12)'):'var(--well)'};border:1px solid ${s3?(st==='rejected'?'var(--bad)':'var(--ok)'):'var(--line)'}"><b>3. ${st==='rejected'?tr('Declined','తిరస్కరణ'):tr('Approved','ఆమోదం')}</b></div>
                  <div style="padding:8px;border-radius:6px;background:${s4?'rgba(70,211,105,0.12)':'var(--well)'};border:1px solid ${s4?'var(--ok)':'var(--line)'}"><b>4. ${tr('Disbursed','మంజూరు')}</b></div>
                </div>
              </div>`;
            })() : ''}
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr));gap:14px">
              <div class="card">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
                  <h3 style="margin:0;font-size:16px">${tr('Dynamic Rate & Late-Fee Shield','డైనమిక్ వడ్డీ & ఆలస్యపు రుసుము')}</h3>
                  <span class="chip ${lfInfo.isHolidayPaused?'ok':lfInfo.lateFee>0?'warn':'ok'}">${lfInfo.isHolidayPaused?tr(`Holiday Paused · ${lfInfo.holidayUntilDate}`,`విరామం ${lfInfo.holidayUntilDate} వరకు`):lfInfo.lateFee>0?`${tr('Late Fee','రుసుము')}: ${inr(lfInfo.lateFee)}`:tr('On Time · ₹0 Fee ✓','₹0 ఆలస్య రుసుము ✓')}</span>
                </div>
                <p class="mute" style="font-size:12px;margin:6px 0 8px">${tr('Trust Tier','ట్రస్ట్ స్థాయి')}: <b>${esc(dynOff.tierName)} (${dynOff.flatFeePct}%)</b> · ${tr('Borrowers pay higher than FD/RD yields (7.0%-8.5%). Grace period:','FD/RD వడ్డీ కంటే ఎక్కువ, బకాయి గ్రేస్ రోజులు:')} ${lfInfo.graceDays}d (${inr(lfInfo.weeklyFee)}/wk overdue fee).</p>
                <button class="ghost" onclick="openClientCalculatorM('${m.id}')">${tr('Open Customer Loan Calculator →','రుణ క్యాలిక్యులేటర్ తెరువు →')}</button>
              </div>
              <div class="card">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap">
                  <h3 style="margin:0;font-size:16px">${tr('Guarantor & Hardship Support','హామీదారు & పొడిగింపు')}</h3>
                  <span class="chip ${restLock.isLocked||g?'ok':'warn'}">${restLock.isLocked ? tr('Restructure Locked (1/1) ✓','రీస్ట్రక్చర్ లాక్ (1/1) ✓') : g ? tr('Co-Borrower Linked ✓','హామీదారు జత ✓') : restLock.pendingReq ? tr('Pending Admin Review','అడ్మిన్ పరిశీలనలో') : tr('Optional / Pending','జతచేయలేదు')}</span>
                </div>
                <p class="mute" style="font-size:12px;margin:6px 0 8px">${g ? `<b>${esc(g.name)}</b> (${esc(g.relation||'Co-Borrower')}) · ${esc(g.phone)}${gHist.length>1?` (${gHist.length} records saved)`:''}` : tr('Link a family co-borrower / guarantor & request tenure extension during hardship.','హామీదారు వివరాలను జతచేయండి లేదా కష్టకాలంలో వాయిదా పొడిగింపు కోరండి.')}${restLock.isLocked ? `<div style="margin-top:4px;color:var(--ok);font-weight:700">Restructure APPROVED & LOCKED (1/1) · ${tr('New End Date','కొత్త ముగింపు తేదీ')}: ${esc(restLock.endDate || '-')}${restLock.holidayUntilDate ? ` · ${tr('Holiday Until','విరామం')}: ${esc(restLock.holidayUntilDate)}` : ''}</div>` : myRest ? `<div style="margin-top:4px;color:var(--brass)">Restructure: ${esc(String(myRest.status||'pending').toUpperCase())}${myRest.newEndDate ? ` · Est. End ${esc(myRest.newEndDate)}` : ''}</div>` : ''}</p>
                <div class="row" style="gap:8px;flex-wrap:wrap">
                  <button class="ghost" onclick="openGuarantorM('${m.id}')">${g?tr('Update Co-Borrower','హామీదారు మార్చు'):tr('+ Add Guarantor','+ హామీదారు')}</button>
                  ${d>0?`<button class="ghost" ${restLock.isLocked||restLock.pendingReq?'style="border-color:var(--ok);color:var(--ok)"':''} onclick="openRestructureM('${m.id}')">${restLock.isLocked?tr(`Locked (1/1 · End ${restLock.endDate})`,`లాక్ (1/1 · ${restLock.endDate})`):restLock.pendingReq?tr('Restructure Pending','అభ్యర్థన పెండింగ్'):tr('Request Restructure','వాయిదా పొడిగింపు')}</button>`:''}
                </div>
              </div>
            </div>
          `;
        })()}
        ${renderQuarterlyUrgencyCard(m)}
      </main>
    `;
  } else if (tab === 'passbook') {
    let runBal = 0;
    const pbF = window.pbFilter || 'all';
    const ledgerItems = S.txns.filter(t => t.mid === m.id).sort((a,b)=>(a.ts||0)-(b.ts||0)).map(t => {
      const isLoan = t.type === 'loan';
      if (isLoan) runBal += (t.repay || t.amt);
      else runBal = Math.max(0, runBal - t.amt);
      return { t, isLoan, runBal };
    }).filter(x => pbF === 'all' || (pbF === 'loan' ? x.isLoan : !x.isLoan)).reverse();
    const ledgerPaged = ledgerItems.length ? renderListSliceWithPager('pb_txns', ledgerItems, ({ t, isLoan, runBal: rb }) => {
      const modeLabel = isLoan ? (t.by || 'Disbursement') : (t.mode === 'upi' ? ('UPI' + (t.utr ? ' (' + esc(t.utr) + ')' : '')) : tr('Cash','నగదు'));
      return `
        <div class="item gf-cv-row">
          <div>
            <b>${isLoan ? tr('Loan Disbursed','రుణం మంజూరు') : tr('Repayment','వాయిదా చెల్లింపు')}</b>
            <div class="mute">${t.d} · ${modeLabel}</div>
          </div>
          <div style="text-align:right">
            <b class="amt" style="color:${isLoan ? 'var(--ink)' : 'var(--ok)'}">${isLoan ? '+' : '-'}${inr(t.amt)}</b>
            <div class="mute">${tr('Due','బకాయి')}: ${inr(rb)}</div>
          </div>
        </div>
      `;
    }, { limit: 10 }) : null;
    const ledgerRows = ledgerPaged ? (ledgerPaged.html + ledgerPaged.pagerHtml) : '';
    const pfPaged = pf.length ? renderListSliceWithPager('pb_proofs', pf, p=>`
            <div class="item gf-cv-row">
              <div>
                <b>${inr(p.amt)}</b> · ${esc(p.utr)}${p.reason?' · '+esc(p.reason):''}
                <div class="mute">${p.d}</div>
              </div>
              <span class="chip ${p.status==='verified'?'ok':p.status==='rejected'?'bad-t':'warn'}">
                ${p.status==='verified'?tr('Verified Receipt ✓','ధృవీకరించబడింది ✓'):p.status==='rejected'?tr('Rejected ✕','తిరస్కరించబడింది ✕'):tr('Pending Verification','పరిశీలనలో ఉంది')}
              </span>
            </div>
          `, { limit: 10 }) : null;

    body = `<main>
      <div class="card" style="border-top:4px solid var(--brass)">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:8px">
          <div>
            <h3>${tr('Khata Passbook & Ledger','ఖాతా పాస్‌బుక్ & లెడ్జర్')}</h3>
            <p class="mute">${tr('Complete chronological repayment ledger for your loan account.','మీ రుణ ఖాతా పూర్తి లావాదేవీల వివరాలు.')}</p>
          </div>
          <div class="row">
            <button class="ghost" onclick="exportPassbookCSV('${m.id}')">${tr('Export CSV','CSV డౌన్‌లోడ్')}</button>
            <button class="gold" onclick="printPassbookDoc(mem('${m.id}'))">${tr('Download / Print Passbook (PDF)','పాస్‌బుక్ PDF డౌన్‌లోడ్ / ప్రింట్')}</button>
          </div>
        </div>

        <div class="pills" style="margin-top:12px">
          <button class="pill ${pbF==='all'?'on':''}" onclick="window.pbFilter='all';draw()">${tr('All Entries','అన్నీ')}</button>
          <button class="pill ${pbF==='pay'?'on':''}" onclick="window.pbFilter='pay';draw()">${tr('Payments Only','చెల్లింపులు')}</button>
          <button class="pill ${pbF==='loan'?'on':''}" onclick="window.pbFilter='loan';draw()">${tr('Disbursals Only','రుణాలు')}</button>
        </div>

        <div class="kpis" style="margin-top:14px">
          <div class="kpi">
            <span>${tr('Total Repayable','మొత్తం బకాయి')}</span>
            <b class="amt">${inr(l.repay)}</b>
          </div>
          <div class="kpi">
            <span>${tr('Total Paid','చెల్లించినది')}</span>
            <b class="amt" style="color:var(--ok) !important">${inr(p)}</b>
          </div>
          <div class="kpi">
            <span>${tr('Current Due','నికర బకాయి')}</span>
            <b class="amt" style="color:${d>0?'var(--ink)':'var(--ok)'} !important">${inr(d)}</b>
          </div>
        </div>

        <div style="margin-top:18px">
          ${renderPaymentTrendChartSvg(m)}
          <h4 style="margin-bottom:8px">${tr('Transaction Ledger Entries','లావాదేవీల జాబితా')}</h4>
          ${ledgerRows || emptyStateHtml({
            compact: true,
            tag: pbF !== 'all' ? tr('FILTER EMPTY', 'ఎంట్రీలు లేవు') : tr('NO TRANSACTIONS', 'లావాదేవీలు లేవు'),
            title: pbF !== 'all' ? tr('No entries match this filter', 'ఈ ఫిల్టర్‌లో లావాదేవీలు లేవు') : tr('No transactions recorded yet', 'ఇంకా లావాదేవీలు నమోదు కాలేదు'),
            desc: pbF !== 'all' ? tr('Switch back to All Entries to inspect your complete passbook.', 'మీ పూర్తి పాస్‌బుక్ చూడటానికి అన్నీ ఎంచుకోండి.') : tr('Disbursals and weekly payments will appear here.', 'రుణం మరియు చెల్లింపుల వివరాలు ఇక్కడ కనిపిస్తాయి.'),
            actionsHtml: pbF !== 'all' ? `<button class="gold" onclick="window.pbFilter='all';draw()">${tr('Show All Entries','అన్నీ చూడు')}</button>` : ''
          })}
        </div>
      </div>

      ${rcptUI(m)}

      ${pfPaged ? `
        <div class="card">
          <h3>${tr('My payment proofs','నా చెల్లింపు రుజువులు')}</h3>
          ${pfPaged.html}${pfPaged.pagerHtml}
        </div>
      ` : ''}
    </main>`;
  } else if (tab === 'deposits') {
    const myDeps = (S.deposits || []).filter(x => x && x.mid === m.id).slice().reverse();
    const myDepProofs = (S.depositProofs || []).filter(x => x && x.mid === m.id).slice().reverse();
    const activeSaved = myDeps.filter(d => !['closed_early', 'closed_matured', 'closed_premature', 'matured_closed'].includes(d.status)).reduce((s, d) => s + Number(d.totalDeposited ?? d.depositedAmt ?? 0), 0);
    const closedReturned = myDeps.filter(d => ['closed_early', 'closed_matured', 'closed_premature', 'matured_closed'].includes(d.status)).reduce((s, d) => s + Number(d.finalPayout ?? d.totalDeposited ?? 0), 0);
    const totalAccruedNow = myDeps.filter(d => !['closed_early', 'closed_matured', 'closed_premature', 'matured_closed'].includes(d.status)).reduce((s, d) => { const mt = computeDepositMetricsClient(d); return s + (mt ? Number(mt.accruedInterestNow || 0) : 0); }, 0);
    const totalMatVal = myDeps.filter(d => !['closed_early', 'closed_matured', 'closed_premature', 'matured_closed'].includes(d.status)).reduce((s, d) => { const mt = computeDepositMetricsClient(d); return s + (mt ? mt.maturityValue : 0); }, 0);
    body = `<main>
      <div class="card" style="border-top:4px solid var(--ok)">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:10px">
          <div>
            <span class="chip ok">${tr('COMMUNITY SAVINGS · +1.0% TO +1.5% OVER OUTSIDE BANKS','అధిక వడ్డీ పొదుపు · బ్యాంకుల కంటే 1%-1.5% ఎక్కువ')}</span>
            <h2 style="margin:6px 0 4px">${tr('Fixed Deposit (FD) & Recurring Deposit (RD)','ఫిక్స్‌డ్ డిపాజిట్ (FD) & రికరింగ్ డిపాజిట్ (RD)')}</h2>
            <p class="mute" style="font-size:13px;margin:0">${tr('Earn 7.5%-8.5% p.a. on FD and 7.0%-8.0% p.a. on weekly RD (+1.0% to +1.5% higher than outside banks 6%-7%, lower than borrower yields). Pay via official UPI QR, verified by Admin before crediting & activating QR Certificates. Matured closures 0% fee; early closure 2% fee.','బయట బ్యాంకుల కంటే 1%-1.5% ఎక్కువ వడ్డీ (7.0%-8.5%) పొందండి. అధికారిక UPI QR ద్వారా చెల్లించి, అడ్మిన్ ధృవీకరణ తర్వాత సర్టిఫికెట్ పొందండి. మెచ్యూరిటీ ముందు క్లోజ్ చేస్తే 2% ఛార్జీ ఉంటుంది.')}</p>
          </div>
          <div class="row" style="gap:8px;flex-wrap:wrap">
            <button class="gold" onclick="openDepositM('${m.id}','fd')">+ ${tr('Open Fixed Deposit (FD)','FD ప్రారంభించు')}</button>
            <button class="ghost" onclick="openDepositM('${m.id}','rd')">+ ${tr('Open Weekly RD','RD ప్రారంభించు')}</button>
          </div>
        </div>
        <div class="kpis" style="margin-top:14px">
          <div class="kpi"><span>${tr('Active Verified Balance','యాక్టివ్ నికర జమ')}</span><b class="amt" style="color:var(--ok) !important">${inr(activeSaved)}</b></div>
          <div class="kpi"><span>${tr('Accrued Interest Return','ఇప్పటివరకు వచ్చిన వడ్డీ')}</span><b class="amt" style="color:var(--ok) !important">+${inr(totalAccruedNow)}</b></div>
          <div class="kpi"><span>${tr('Projected Maturity Value','మెచ్యూరిటీ మొత్తం')}</span><b class="amt" style="color:var(--brass)">${inr(totalMatVal)}</b></div>
          <div class="kpi"><span>${tr('Closed / Returned','క్లోజ్ అయిన మొత్తం')}</span><b class="amt">${inr(closedReturned)} <small style="font-size:11px;color:var(--mute)">(${myDeps.length} accts)</small></b></div>
        </div>
      </div>

      <div class="card">
        <h3>${tr('Rate Comparison: Gangaya vs Outside Banks','వడ్డీ రేట్ల పోలిక (గంగయ్య vs బ్యాంకులు)')}</h3>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,210px),1fr));gap:10px;margin-top:8px">
          ${FD_PLANS_CLIENT.concat(RD_PLANS_CLIENT).map(pl => `<div style="background:var(--well);border:1px solid var(--line);border-radius:6px;padding:10px 12px">
            <div style="display:flex;justify-content:space-between;align-items:center"><b>${esc(pl.id)}</b><span class="chip ok">${pl.annualRatePct}% p.a.</span></div>
            <div class="mute" style="font-size:12px;margin-top:3px">${esc(tr(pl.label, pl.te))}</div>
            <div style="font-size:11.5px;margin-top:4px;color:var(--ok)">${tr('Outside Bank','బయట బ్యాంకు')}: ${pl.bankRatePct}% · <b>+${(pl.annualRatePct - pl.bankRatePct).toFixed(2).replace(/\.00$/,'').replace(/0$/,'')}% ${tr('more','అధికం')}</b></div>
          </div>`).join('')}
        </div>
      </div>

      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px">
          <h3 style="margin:0">${tr('My FD & RD Accounts & Official Certificates','నా FD & RD ఖాతాలు & సర్టిఫికెట్లు')} (${myDeps.length})</h3>
          ${(() => {
            const cFlt = window.cDepFilter || 'all';
            const actCnt = myDeps.filter(d => !['closed_early', 'closed_matured', 'closed_premature', 'matured_closed'].includes((computeDepositMetricsClient(d) || {}).effectiveStatus || d.status)).length;
            const matCnt = myDeps.filter(d => { const mt = computeDepositMetricsClient(d); return mt && mt.effectiveStatus === 'matured'; }).length;
            const clsCnt = myDeps.filter(d => ['closed_early', 'closed_matured', 'closed_premature', 'matured_closed'].includes(d.status)).length;
            return `<div class="row" style="gap:6px;flex-wrap:wrap">
              <button type="button" class="pill ${cFlt==='all'?'on':''}" onclick="window.cDepFilter='all';draw()">${tr('All','అన్నీ')} (${myDeps.length})</button>
              <button type="button" class="pill ${cFlt==='active'?'on':''}" onclick="window.cDepFilter='active';draw()">${tr('Active','యాక్టివ్')} (${actCnt})</button>
              <button type="button" class="pill ${cFlt==='matured'?'on':''}" onclick="window.cDepFilter='matured';draw()">${tr('Matured','మెచ్యూర్')} (${matCnt})</button>
              <button type="button" class="pill ${cFlt==='closed'?'on':''}" onclick="window.cDepFilter='closed';draw()">${tr('Applied / Closed','క్లోజ్ అయినవి')} (${clsCnt})</button>
            </div>`;
          })()}
        </div>
        ${(() => {
          const cFlt = window.cDepFilter || 'all';
          const visDeps = myDeps.filter(dep => {
            const mt = computeDepositMetricsClient(dep);
            const effSt = (mt && mt.effectiveStatus) || dep.status || 'pending_proof';
            const isCls = ['closed_early', 'closed_matured', 'closed_premature', 'matured_closed'].includes(effSt);
            if (cFlt === 'active') return !isCls && effSt !== 'matured';
            if (cFlt === 'matured') return effSt === 'matured';
            if (cFlt === 'closed') return isCls;
            return true;
          });
          if (!visDeps.length) {
            return emptyStateHtml({
              compact: true,
              tag: cFlt !== 'all' ? tr('FILTER EMPTY', 'ఖాతాలు లేవు') : tr('NO DEPOSITS YET', 'డిపాజిట్లు లేవు'),
              title: cFlt !== 'all' ? tr('No FD / RD accounts in this category', 'ఈ విభాగంలో FD/RD ఖాతాలు లేవు') : tr('Earn +1.0% to +1.5% Over Bank Rates with Gangaya FD & RD', 'గంగయ్య FD & RD తో బ్యాంకుల కంటే +1% నుండి +1.5% అధిక వడ్డీ'),
              desc: cFlt !== 'all' ? tr('Switch back to All to inspect your active, matured, or settled deposit accounts.', 'అన్ని డిపాజిట్లు చూడటానికి అన్నీ ఎంచుకోండి.') : tr('Open a Fixed Deposit (7.5%-8.5% p.a.) or weekly RD (7.0%-8.0% p.a.), pay via official UPI QR & verify with Admin for your QR Certificate.', 'బ్యాంకుల కంటే +1%-1.5% ఎక్కువ వడ్డీతో FD లేదా RD ప్రారంభించి అడ్మిన్ ధృవీకరణ తర్వాత సర్టిఫికెట్ పొందండి.'),
              actionsHtml: cFlt !== 'all' ? `<button type="button" class="ghost" onclick="window.cDepFilter='all';draw()">${tr('Show All Deposits','అన్నీ చూడు')}</button>` : `<button class="gold" onclick="openDepositM('${m.id}','fd')">+ ${tr('Open Fixed Deposit (FD)','FD ప్రారంభించు')}</button>`
            });
          }
          return visDeps.map(dep => {
            const mt = computeDepositMetricsClient(dep);
            const effSt = mt.effectiveStatus || dep.status || 'pending_proof';
            const isClosed = Boolean(mt.isClosed);
            const isCertReady = ['active', 'matured', 'closed_matured', 'closed_early'].includes(effSt) && dep.certIssued !== false;
            const depPendingProofs = myDepProofs.filter(x => x && x.depositId === dep.id && x.status === 'pending');
            const stMeta = depositStatusBadgeMeta(dep, mt);
            const cb = dep.closureBreakdown || {};
            const pd = dep.payoutDetails || {};
            const payoutDest = pd.label || pd.upiId || (pd.accNo ? `${pd.bankName || 'Bank'} A/C ****${String(pd.accNo).slice(-4)}` : 'Registered Bank / UPI');
            return `<div class="item" style="flex-wrap:wrap;gap:12px;padding:12px 14px;border-radius:8px;border:1px solid ${isClosed?'var(--line)':'var(--ok-border)'};margin-bottom:10px">
              <div style="flex:1;min-width:240px">
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                  <b>${esc(dep.certNo || dep.id)}</b>
                  <span class="chip">${esc(String(dep.type || dep.kind || 'fd').toUpperCase())} · ${esc(dep.planCode || dep.planId || '')}</span>
                  <span class="chip ${isClosed?'':'ok'}">${mt.ratePct}% p.a. (Bank ${mt.bankRatePct}%)</span>
                  <span class="chip ${stMeta.cls}">${esc(stMeta.label)}</span>
                  ${depPendingProofs.length > 0 && effSt === 'active' ? `<span class="chip warn">+${inr(depPendingProofs.reduce((s, x) => s + Number(x.amt || 0), 0))} ${tr('Pending Verify','ధృవీకరణలో')}</span>` : ''}
                </div>
                ${renderDepositLifecycleStepperHtml(dep, mt, depPendingProofs.length > 0)}
                ${isClosed ? `
                  <div style="margin-top:6px;font-size:13px">${tr('Deposited','జమ')}: <b>${inr(cb.depositedRs ?? mt.totalDeposited)}</b> + ${tr('Closure Interest','వడ్డీ')}: <b style="color:var(--ok)">+${inr(cb.accruedInterestRs ?? mt.earlyInterest)}</b> - ${tr('Penalty','ఛార్జీ')}: <b style="color:var(--bad)">-${inr(cb.penaltyRs ?? dep.penaltyCharged ?? mt.penaltyRs)}</b> = ${tr('Final Payout','తుది మొత్తం')}: <b style="color:var(--brass)">${inr(cb.netPayoutRs ?? dep.finalPayout ?? mt.payoutIfClosedToday)}</b></div>
                  <div style="font-size:11.5px;color:${dep.payoutStatus === 'settled' ? 'var(--ok)' : 'var(--brass)'};margin-top:4px"><b>${dep.payoutStatus === 'settled' ? tr('Settlement Deposited ✓','చెల్లింపు జమ చేయబడింది ✓') : tr('Closure Applied · Payout Scheduled (24–48 hrs)','క్లోజర్ దరఖాస్తు చేయబడింది · 24–48 గంటల్లో జమ')}:</b> ${inr(dep.finalPayout ?? mt.payoutIfClosedToday)} → ${esc(payoutDest)}${dep.payoutUtr ? ` · Ref: ${esc(dep.payoutUtr)}` : ''}</div>
                ` : `
                  <div style="margin-top:6px;font-size:13px">${tr('Deposited','జమ')}: <b>${inr(mt.totalDeposited)}</b>${mt.kind === 'rd' ? ` (${mt.paidInstallments}/${mt.totalWeeks} wks)` : ''} · ${tr('Accrued Return Now','ఇప్పటి వడ్డీ రాబడి')}: <b style="color:var(--ok)">+${inr(mt.accruedInterestNow)}</b> (${tr('Value','విలువ')} <b>${inr(mt.currentValueRs)}</b>) · ${tr('Maturity','మెచ్యూరిటీ')}: <b style="color:var(--brass)">${inr(mt.maturityValue)}</b> on <b>${esc(mt.maturityDate)}</b> (<span style="color:var(--ok)">+${inr(mt.bankExtraRs)} vs Bank</span>)</div>
                  <div class="bar" style="margin:8px 0 4px"><i style="width:${mt.progressPct}%"></i></div>
                  <div class="mute" style="font-size:11.5px">${mt.elapsedDays}/${mt.tenureDays} ${tr('days elapsed','రోజులు గడిచాయి')} · ${mt.isMatured?tr('Matured — Apply for Full Maturity Payout (0% Penalty) ✓','మెచ్యూరిటీ పూర్తయింది (0% ఛార్జీ) ✓'):mt.isLocked15d?tr(`15-Day Lock-In Active · Unlocks ${mt.unlockDate}`,`15 రోజుల లాక్ · ${mt.unlockDate} న తెరుచుకుంటుంది`):`${tr('Early Foreclosure Fee before maturity','ముందస్తు క్లోజ్ ఛార్జీ')}: ${mt.penaltyPct}% (${inr(mt.penaltyRs)})`}</div>
                `}
              </div>
              <div class="row" style="gap:6px;flex-wrap:wrap">
                ${(!isClosed && (!(dep.type === 'fd' && isCertReady))) ? `<button class="gold" onclick="openDepositProofM('${esc(dep.id)}')">${tr('Pay & Upload Proof','చెల్లింపు రుజువు')}</button>` : ''}
                <button class="ghost" style="${isCertReady ? '' : 'opacity:0.65'}" onclick="printDepositCertificate('${esc(dep.id)}')">${isCertReady ? tr('Certificate PDF','సర్టిఫికెట్ PDF') : tr('Cert After Verify','ధృవీకరణ తర్వాత PDF')}</button>
                ${isClosed ? `<button type="button" class="ghost" onclick="viewDepositClosureDetails('${esc(dep.id)}')">${tr('Settlement Status','సెటిల్‌మెంట్ వివరాలు')}</button>` : ''}
                ${!isClosed && mt.totalDeposited > 0 ? (mt.isLocked15d
                  ? `<button type="button" class="ghost" style="color:var(--warn);border-color:var(--warn)" onclick="openCloseDepositM('${esc(dep.id)}')">${tr(`Locked 15d (${mt.daysUntilUnlock}d left · ${mt.unlockDate})`,`15 రోజుల లాక్ (${mt.daysUntilUnlock} రోజులు)`)}</button>`
                  : `<button class="ghost" style="color:var(--bad);border-color:var(--bad)" onclick="closeDepositClient('${esc(dep.id)}')">${mt.isMatured?tr('Apply Maturity Close (0% Fee)','మెచ్యూరిటీ క్లోజ్ కోరు'):tr('Apply Foreclose (-2%)','ముందస్తు క్లోజ్')}</button>`) : ''}
              </div>
            </div>`;
          }).join('');
        })()}
      </div>
      <div class="card"><h3>${tr('Deposit Proof Submissions','డిపాజిట్ చెల్లింపు రుజువులు')} (${myDepProofs.length})</h3>${myDepProofs.length ? myDepProofs.map(dp => `<div class="item"><div><b>${inr(dp.amt)}</b> · UTR ${esc(dp.utr)} · <code>${esc(dp.certNo || dp.depositId || '')}</code><div class="mute">${esc(dp.d||'')}</div></div><span class="chip ${dp.status==='verified'?'ok':dp.status==='rejected'?'bad-t':'warn'}">${esc(String(dp.status||'pending').toUpperCase())}</span></div>`).join('') : emptyStateHtml({ compact: true, tag: tr('NO PROOFS YET', 'రుజువులు లేవు'), title: tr('No deposit payment proofs submitted yet', 'ఇంకా డిపాజిట్ చెల్లింపు రుజువులు లేవు'), desc: tr('Upload your 12-digit UTR screenshot while opening an FD/RD or clicking Pay & Upload Proof.', 'FD లేదా RD ప్రారంభించిన తర్వాత UPI రుజువు సమర్పించండి.') })}</div>
    </main>`;
  } else if (tab === 'agreement') {
    const agr = m.agreement || (m.consent ? {signed:true,ts:m.consent.ts} : null);
    const sigDate = m.consent ? new Date(m.consent.ts).toLocaleDateString('en-IN') : ist();
    const k = (S.kyc || {})[m.id] || null;
    if (k && typeof queueKycMediaLoad === 'function' && ((k.hasPhoto && !k.photo) || (k.hasAadhar && !k.aadharPhoto) || (k.hasXerox && !k.xeroxPhoto) || (k.hasSign && !k.digSign))) {
      queueKycMediaLoad(m.id);
    }
    const isVerifiedLocked = Boolean(k && k.status === 'verified' && !k.redo);
    const isSubmittedLocked = Boolean(k && k.status === 'submitted' && !k.redo);
    const canUploadDocs = !k || Boolean(k.redo || k.signRequested || k.status === 'requested');
    const customAgr = (S.pnotes || []).filter(x => x.mid === m.id && x.docType === 'agreement' && x.syncToMember && isPNoteApproved(x)).slice(-1)[0] || null;
    body = `<main>
      <div class="card" style="border-top:4px solid var(--brass)">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:8px">
          <div>
            <h3>${tr('Loan Agreement, Signature & Xerox Verification','రుణ ఒప్పందం, సంతకం & జిరాక్స్ ధృవీకరణ')}</h3>
            <p class="mute">${tr('Print xerox with signature + thumb impression, upload Aadhaar photo, and lock after Admin verification.','జిరాక్స్ కాపీపై సంతకం + బొటనవేలి ముద్ర వేసి, ఆధార్ ఫోటో అప్‌లోడ్ చేసి అడ్మిన్ ధృవీకరణ పొందండి.')}</p>
          </div>
          <div>
            ${isVerifiedLocked
              ? `<span class="chip ok">${tr('Verified & Permanently Locked ✓','ధృవీకరించబడింది & లాక్ ✓')}</span>`
              : isSubmittedLocked
                ? `<span class="chip warn">${tr('Submitted · Pending Admin Verify','సమర్పించబడింది · పరిశీలనలో')}</span>`
                : `<span class="chip ${canUploadDocs?'bad-t':'warn'}">${(k && (k.signRequested || k.redo)) ? tr('Sign & Upload Required !','సంతకం & డాక్స్ అప్‌లోడ్ అవసరం !') : (agr ? tr('Digital Consent Only · Upload Xerox','జిరాక్స్ & ఆధార్ అప్‌లోడ్ పెండింగ్') : tr('Pending Signature','సంతకం పెండింగ్'))}</span>`
            }
          </div>
        </div>

        <div style="background:var(--well);border:1px solid var(--line);border-radius:6px;padding:12px 16px;margin:14px 0;font-size:13px;line-height:1.7">
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,210px),1fr));gap:8px">
            <div><b>${tr('Borrower Name','పేరు')}:</b> ${esc(nm(m))}</div>
            <div><b>${tr('Khata Number','ఖాతా సంఖ్య')}:</b> #${esc(m.id.toUpperCase())}</div>
            <div><b>${tr('Mobile Number','మొబైల్')}:</b> ${esc(m.phone)}</div>
            <div><b>${tr('Village','గ్రామం')}:</b> ${esc(vl(v))} (${day(v.day)})</div>
            <div><b>${tr('Principal Disbursed','అసలు మొత్తం')}:</b> ${inr(customAgr ? (customAgr.amt || l.amt) : l.amt)}</div>
            <div><b>${tr('Total Repayable','చెల్లించాల్సిన మొత్తం')}:</b> ${inr(customAgr ? (customAgr.repay || customAgr.amt || l.repay) : l.repay)}</div>
            <div><b>${tr('Weekly Installment','వారపు వాయిదా')}:</b> ${inr(customAgr ? (customAgr.inst || l.inst) : l.inst)}</div>
            <div><b>${tr('Repayment Day','వసూలు రోజు')}:</b> ${day(v.day)}</div>
          </div>
        </div>

        ${customAgr ? `
          <div style="background:var(--well);border:1px solid var(--ok-border);border-left:4px solid var(--ok);border-radius:6px;padding:12px 14px;margin-bottom:14px;font-size:12.5px">
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;margin-bottom:8px">
              <b>${tr('Specified Manual Agreement Details Attached by Admin','అడ్మిన్ జతపరిచిన పూర్తి రుణ ఒప్పంద వివరాలు')}</b>
              <span class="chip ok">${esc(customAgr.date || '')}</span>
            </div>
            ${customAgr.penaltyTillDate ? `<div><b>${tr('Penalty Till Date','జరిమానా తేదీ వరకు')}:</b> ${esc(customAgr.penaltyTillDate)} · <b>${tr('Action After Date','తర్వాత చర్య')}:</b> ${esc(customAgr.penaltyAction || '-')}</div>` : ''}
            ${(customAgr.sName || customAgr.sAsset) ? `<div style="margin-top:4px"><b>${tr('Surety / Security','హామీ / పూచీకత్తు')}:</b> ${esc(customAgr.sAsset || '')} ${customAgr.sName ? '· Guarantor: ' + esc(customAgr.sName) : ''}</div>` : ''}
            ${(customAgr.customClauses || '').trim() ? `<div style="margin-top:4px"><b>${tr('Special Clauses','ప్రత్యేక షరతులు')}:</b> ${esc(customAgr.customClauses.trim())}</div>` : ''}
          </div>
        ` : ''}

        <div style="max-height:220px;overflow:auto;font-size:12px;line-height:1.6;border:1px solid var(--line);padding:12px;border-radius:6px;margin-bottom:14px">
          <b>${tr('Key Terms & Conditions / ముఖ్య నిబంధనలు:','ముఖ్య నిబంధనలు & షరతులు:')}</b>
          <ol style="margin:8px 0 0 16px;padding:0">
            <li>${tr('The borrower undertakes to pay the weekly installment on the scheduled collection day for the village.','రుణగ్రహీత గ్రామ వసూలు రోజున వారపు వాయిదాను క్రమం తప్పకుండా చెల్లించడానికి అంగీకరిస్తున్నారు.')}</li>
            <li>${tr('All payments will be acknowledged via instant official digital receipt with QR verification.','ప్రతి చెల్లింపునకు QR ధృవీకరణతో కూడిన అధికారిక రసీదు అందించబడుతుంది.')}</li>
            <li>${tr('Pre-payment or early full closure of the loan balance is permitted without any penalty or lock-in fee.','ఎటువంటి పెనాల్టీ లేకుండా రుణాన్ని ముందస్తుగా పూర్తిగా క్లియర్ చేసుకునే వెసులుబాటు ఉంది.')}</li>
            <li>${tr('The borrower affirms that personal information, Aadhaar copy, signed thumb-stamped xerox, and digital signature are authentic.','వ్యక్తిగత చిరునామా, ఆధార్ కాపీ, సంతకం మరియు బొటనవేలి ముద్ర జిరాక్స్ నిజమైనవని రుణగ్రహీత ధృవీకరిస్తున్నారు.')}</li>
          </ol>
        </div>

        <div class="row" style="margin-bottom:14px">
          ${customAgr ? `<button class="gold" onclick="printPromissoryNoteById('${customAgr.id}')">${tr('Print Detailed Specified Agreement (PDF)','పూర్తి వివరాల ఒప్పంద పత్రం (PDF)')}</button>` : ''}
          <button class="${customAgr?'ghost':'gold'}" onclick="printAgreementDoc(mem('${m.id}'))">${tr('Print / Download Agreement Xerox (PDF)','అగ్రిమెంట్ జిరాక్స్ ప్రింట్ (PDF)')}</button>
          ${canUploadDocs ? `<button class="gold grow" onclick="kycM_client('${m.id}')">${tr('Sign in App & Upload Aadhaar + Thumb Xerox','సంతకం చేసి ఆధార్ & వేలిముద్ర జిరాక్స్ అప్‌లోడ్ చేయండి')}</button>` : ''}
        </div>
      </div>
      ${kycUI(m)}
      ${(() => {
        const kHist = Array.isArray((S.kycHistory || {})[m.id]) ? (S.kycHistory || {})[m.id] : [];
        if (!kHist.length) return '';
        return `<div class="card">
          <h3>${tr('KYC Document Version Control History','KYC డాక్యుమెంట్ వెర్షన్ చరిత్ర')} (${kHist.length})</h3>
          ${kHist.slice().reverse().map(hv => `<div class="item"><div><b>Version v${hv.version}</b> · Aadhaar XXXX-${esc(hv.aadhaar || 'XXXX')}<div class="mute">${esc(hv.d || '')} ${hv.reason ? '· ' + esc(hv.reason) : ''}</div></div><span class="chip ${hv.status==='verified'?'ok':'warn'}">${esc(String(hv.status||'submitted').toUpperCase())}</span></div>`).join('')}
        </div>`;
      })()}
    </main>`;
  } else if (tab === 'notices') {
    const pubBanners = renderAnnouncementsBanner({ vid: m.vid, mid: m.id });
    const noticePaged = nf.length ? renderListSliceWithPager('cl_notices', nf, n => {
      const isNew = !!n._justViewed;
      if (n._justViewed) n._justViewed = false;
      return `<div class="item gf-cv-row" style="${isNew?'border-left:3px solid var(--brass);background:var(--well);':''}">
        <div>
          ${isNew?`<span class="chip" style="border-color:var(--brass);color:var(--brass);font-size:10px;margin-right:6px">${tr('JUST VIEWED','ఇప్పుడే చూసినది')}</span>`:''}
          <span>${esc(tr(n.en,n.te))}</span>
        </div>
        <small class="mute">${new Date(n.ts).toLocaleDateString('en-IN')}</small>
      </div>`;
    }, { limit: 10 }) : null;
    const noticeRows = noticePaged ? (noticePaged.html + noticePaged.pagerHtml) : emptyStateHtml({
      compact: true,
      tag: tr('NO ALERTS', 'నోటీసులు లేవు'),
      title: tr('No notifications yet', 'ఇంకా నోటీసులు లేవు'),
      desc: tr('Payment reminders, proof updates, and KYC notices from Admin appear here.', 'వాయిదా రిమైండర్లు, చెల్లింపు వివరాలు మరియు KYC సూచనలు ఇక్కడ కనిపిస్తాయి.')
    });
    body = `<main>
      ${pubBanners}
      <div class="card" style="border-top:4px solid var(--brass)">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px">
          <div>
            <h3 style="margin:0">${tr('Notifications Center','నోటీసుల కేంద్రం')}</h3>
            <p class="mute" style="margin:2px 0 0;font-size:12.5px">${tr('Showing up to 10 notifications at a time for fast mobile viewing.','వేగవంతమైన వీక్షణ కోసం ఒకేసారి 10 నోటీసులు చూపబడతాయి.')}</p>
          </div>
          <div class="row" style="gap:8px;align-items:center">
            <span class="chip ok">${nf.length} ${tr('Total · All Viewed ✓','మొత్తం · చదివినవి ✓')}</span>
            <button type="button" class="ghost" onclick="openClientHelpdesk('${m.id}')">${tr('Support Chat & AI →','సపోర్ట్ చాట్ & AI →')}</button>
          </div>
        </div>
        ${noticeRows}
      </div>
    </main>`;
  } else if (tab === 'helpdesk') {
    const pubBanners = renderAnnouncementsBanner({ vid: m.vid, mid: m.id });
    const previewPaged = nf.length ? renderListSliceWithPager('hd_notices', nf, n => {
      const isNew = !!n._justViewed;
      if (n._justViewed) n._justViewed = false;
      return `<div class="item gf-cv-row" style="${isNew?'border-left:3px solid var(--brass);background:var(--well);':''}">
        <div>
          ${isNew?`<span class="chip" style="border-color:var(--brass);color:var(--brass);font-size:10px;margin-right:6px">${tr('JUST VIEWED','ఇప్పుడే చూసినది')}</span>`:''}
          <span>${esc(tr(n.en,n.te))}</span>
        </div>
        <small class="mute">${new Date(n.ts).toLocaleDateString('en-IN')}</small>
      </div>`;
    }, { limit: 10 }) : null;
    const noticePreviewRows = previewPaged ? (previewPaged.html + previewPaged.pagerHtml) : emptyStateHtml({
      compact: true,
      tag: tr('NO ALERTS', 'నోటీసులు లేవు'),
      title: tr('No reminders or notices yet', 'ఇంకా రిమైండర్లు లేదా నోటీసులు లేవు'),
      desc: tr('Payment reminders, proof updates, and KYC notices from Admin appear here.', 'వాయిదా రిమైండర్లు, చెల్లింపు వివరాలు మరియు KYC సూచనలు ఇక్కడ కనిపిస్తాయి.')
    });
    body = `<main>
      ${pubBanners}
      <div class="card" style="border-top:4px solid var(--brass)">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px">
          <h3 style="margin:0">${tr('Reminders & Notices','రిమైండర్లు & నోటీసులు')}</h3>
          <div class="row" style="gap:8px;align-items:center">
            <span class="chip ok">${nf.length} ${tr('Total · All Viewed ✓','మొత్తం · చదివినవి ✓')}</span>
            <button type="button" class="ghost" onclick="openClientNotices('${m.id}')">${tr('Open in Notifications Tab →','నోటీసుల ట్యాబ్‌లో తెరువు →')}</button>
          </div>
        </div>
        ${noticePreviewRows}
      </div>
      ${chatUI(m)}
      ${bugUI(m)}
    </main>`;
  } else if (tab === 'profile') {
    const k = (S.kyc || {})[m.id];
    const sigDate = m.consent ? new Date(m.consent.ts).toLocaleDateString('en-IN') : ist();
    const nextTierLimit = ts.score >= 800 ? 50000 : ts.score >= 700 ? 50000 : ts.score >= 620 ? 30000 : 15000;
    const nextTierName = ts.score >= 800 ? tr('Max Tier Reached','అత్యున్నత స్థాయి') : ts.score >= 700 ? 'Platinum' : ts.score >= 620 ? 'Gold' : 'Silver';
    body = `<main>
      <div class="card" style="border-top:4px solid var(--brass)">
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:14px">
          <div style="display:flex;align-items:center;gap:14px">
            <div class="nf-avatar" style="width:58px;height:58px;font-size:28px">${esc(initialsOf(nm(m)))}</div>
            <div>
              <div style="font-size:11px;font-weight:800;letter-spacing:1px;text-transform:uppercase;color:var(--brass)">${tr('BORROWER PROFILE & SETTINGS','రుణగ్రహీత ప్రొఫైల్ & సెట్టింగ్స్')}</div>
              <h2 style="font-size:26px;margin:2px 0">${esc(nm(m))}</h2>
              <div class="mute">Khata #${esc(m.id.toUpperCase())} · ${esc(m.phone)} · ${esc(vl(v))} (${day(v.day)})</div>
            </div>
          </div>
          <span class="chip ${ts.kycOk?'ok':'warn'}">${ts.kycOk ? 'KYC ' + tr('Verified','ధృవీకరించబడింది') + ' ✓' : 'KYC ' + tr('Pending','పెండింగ్')}</span>
        </div>

        <div class="kpis" style="margin-top:18px">
          <div class="kpi">
            <span>${tr('Khata Trust Score','ట్రస్ట్ స్కోర్')}</span>
            <b class="amt">${ts.score} <small style="font-size:14px">/ 900</small></b>
            <small>${esc(ts.tier)} · ${ts.totalPays} ${tr('Total Repayments','చెల్లింపులు')}</small>
          </div>
          <div class="kpi">
            <span>${tr('Unlocked Credit Limit','అర్హత రుణ పరిమితి')}</span>
            <b class="amt" style="color:var(--ok) !important">${inr(ts.limit)}</b>
            <small>${ts.score >= 800 ? nextTierName : `${tr('Reach','తదుపరి')} ${nextTierName}: ${inr(nextTierLimit)}`}</small>
          </div>
          <div class="kpi">
            <span>${tr('Completed Loan Cycles','పూర్తయిన రుణాలు')}</span>
            <b class="amt">${ts.closedLoans}</b>
            <small>${tr('Accepted Terms','నిబంధనల తేదీ')}: ${sigDate}</small>
          </div>
        </div>
      </div>

      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr));gap:16px">
        <div class="card">
          <h3>${tr('Display & Language Preferences','భాష & థీమ్ సెట్టింగ్స్')}</h3>
          <p class="mute" style="font-size:13px">${tr('Customize your personal Khata app language and dark/light viewing theme.','మీ యాప్ భాష మరియు డార్క్/లైట్ థీమ్ ఎంచుకోండి.')}</p>
          <div style="display:grid;gap:10px;margin-top:12px">
            <div class="item">
              <div><b>${tr('App Language','యాప్ భాష')}</b><div class="mute">${lang==='en'?'English (Active)':'తెలుగు (యాక్టివ్)'}</div></div>
              <button class="ghost" onclick="lng()">${lang==='en'?'తెలుగులోకి మార్చు':'Switch to English'}</button>
            </div>
            <div class="item">
              <div><b>${tr('Visual Theme','విజువల్ థీమ్')}</b><div class="mute">${tr('Netflix Cinema Dark / Crisp Light','సినిమా డార్క్ / లైట్')}</div></div>
              <button class="ghost" onclick="thm()">${tr('Switch Theme','థీమ్ మార్చండి')}</button>
            </div>
            <div class="item">
              <div><b>${tr('Elderly Large Text Mode','పెద్ద అక్షరాల మోడ్')}</b><div class="mute">${tr('Larger text & easier reading buttons','పెద్ద అక్షరాలు & సులభంగా చదివే బటన్లు')}</div></div>
              <button class="ghost" onclick="toggleA11y()">${typeof document!=='undefined'&&document.documentElement&&document.documentElement.dataset.a11y==='large'?tr('Standard Text','సాధారణ అక్షరాలు'):tr('Enable Large Text (A+)','పెద్ద అక్షరాలు (A+)')}</button>
            </div>
          </div>
        </div>

        <div class="card">
          <h3>${tr('Account Security & Verification','ఖాతా భద్రత & ధృవీకరణ')}</h3>
          <p class="mute" style="font-size:13px">${tr('Keep your strong Khata password private and verify KYC to raise your Trust limit.','మీ బలమైన ఖాతా పాస్‌వర్డ్‌ను సురక్షితంగా ఉంచండి మరియు రుణ పరిమితి పెంచుకోండి.')}</p>
          <div style="display:grid;gap:10px;margin-top:12px">
            <div class="item">
              <div><b>${tr('Notification Email & Application','ఈమెయిల్ & దరఖాస్తు')}</b><div class="mute">${m.email ? esc(m.email) + (m.appSubmitted ? ' ✓' : '') : tr('Not submitted yet — tap to add email & application','ఇంకా నమోదు కాలేదు — ఈమెయిల్ & వివరాలు జతచేయండి')}</div>${m.appSubmitted ? `<div class="mute" style="font-size:11.5px;margin-top:2px">${[m.occupation ? esc(m.occupation) : '', m.income ? inr(m.income) + '/mo' : '', m.aadhaarLast4 ? 'Aadhaar: XXXX-' + esc(m.aadhaarLast4) : '', m.dob ? 'DOB: ' + esc(m.dob) : '', m.address ? esc(m.address) : ''].filter(Boolean).join(' · ')}</div>` : ''}${m.customData && Object.keys(m.customData).length ? `<div style="margin-top:5px;display:flex;flex-wrap:wrap;gap:4px">${renderCustomDataTags(m.customData)}</div>` : ''}</div>
              <button class="${m.email && m.appSubmitted ? 'ghost' : 'gold'}" onclick="openApplicationForm('${m.id}')">${m.email ? tr('Update Application','వివరాలు మార్చు') : tr('Add Email & App','ఈమెయిల్ జతచేయి')}</button>
            </div>
            <div class="item">
              <div><b>${tr('Email Account Activation','ఈమెయిల్ ఖాతా యాక్టివేషన్')}</b><div class="mute">${m.activated ? tr('Activated & Email Confirmed ✓','ఖాతా యాక్టివేట్ చేయబడింది ✓') : (m.email ? tr('Pending activation — send activation link to your email','యాక్టివేషన్ పెండింగ్ — మీ ఈమెయిల్‌కు లింక్ పంపండి') : tr('Add email above first to activate account','ముందుగా పైన మీ ఈమెయిల్ జతచేయండి'))}</div></div>
              ${m.activated ? `<span class="chip ok">ACTIVE ✓</span>` : (m.email ? `<button class="gold" onclick="sendCustomerActivationEmail('${m.id}','${esc(m.phone)}')">${tr('Send Activation Link','యాక్టివేషన్ లింక్ పంపు')}</button>` : `<button class="ghost" onclick="openApplicationForm('${m.id}')">${tr('Add Email','ఈమెయిల్ జతచేయి')}</button>`)}
            </div>
            <div class="item">
              <div><b>${tr('Strong Password & DOB Protection','బలమైన పాస్‌వర్డ్ & DOB రక్షణ')}</b><div class="mute">${(m.pass||m.hasPass)?tr('Password Set ✓','పాస్‌వర్డ్ సెట్ అయింది ✓'):tr('Not Set Yet','సెట్ చేయలేదు')}${m.hasDob||m.dob?` · ${tr('DOB Verified ✓','DOB ధృవీకరించబడింది ✓')}`:` · ${tr('DOB Missing','DOB లేదు')}`}</div></div>
              <button class="gold" onclick="openChangePassM('${m.id}')">${tr('Change Password','పాస్‌వర్డ్ మార్చు')}</button>
            </div>
            <div class="item">
              <div><b>${tr('Trusted Device Lock','నమ్మకమైన పరికర లాక్')}</b><div class="mute">${m.deviceLock ? tr('Locked to your trusted device only ✓','కేవలం మీ ఫోన్‌కు మాత్రమే లాక్ ✓') : tr('Lock account so unknown phones cannot log in','ఇతర ఫోన్లు లాగిన్ కాకుండా లాక్ చేయండి')}</div></div>
              <button class="${m.deviceLock ? 'ghost' : 'gold'}" onclick="toggleCustomerDeviceLock('${m.id}')">${m.deviceLock ? tr('Turn Off Lock','లాక్ ఆఫ్') : tr('Lock This Device','ఈ ఫోన్ లాక్')}</button>
            </div>
            <div class="item">
              <div><b>${tr('Active Sessions & Security','యాక్టివ్ సెషన్లు')}</b><div class="mute">${m.lastLogin && m.lastLogin.ts ? esc(m.lastLogin.ua || 'Device') + ' · ' + new Date(m.lastLogin.ts).toLocaleDateString('en-IN',{timeZone:'Asia/Kolkata'}) : tr('Verified session active','ధృవీకరించబడిన సెషన్')}</div></div>
              <button class="ghost" onclick="revokeCustomerDevices('${m.id}')">${tr('Sign Out Other Devices','ఇతర ఫోన్లు లాగౌట్')}</button>
            </div>
            <div class="item">
              <div><b>${tr('Digital KYC & Support','డిజిటల్ KYC & సహాయం')}</b><div class="mute">${k && k.addr ? esc(k.addr) : tr('Update ID / Address','KYC వివరాలు')}</div></div>
              <button class="ghost" onclick="openClientHelpdesk('${m.id}')">${tr('Open KYC & Helpdesk','తెరవండి')}</button>
            </div>
            <div class="item">
              <div><b>${tr('Phone Notifications','ఫోన్ నోటిఫికేషన్లు')}</b><div class="mute">${areNotificationsOn() ? tr('Active ON ✓','ఆన్‌లో ఉన్నాయి ✓') : tr('Tap to allow alerts','అలర్ట్స్ కోసం ఆన్ చేయండి')}</div></div>
              ${areNotificationsOn() ? `<span class="chip ok">ON ✓</span>` : `<button class="gold" onclick="enablePhoneNotifications(false)">${tr('Turn ON','ఆన్ చేయి')}</button>`}
            </div>
            <div class="item">
              <div><b>${tr('DPDP Act 2023 Data Privacy','DPDP చట్టం 2023 డేటా హక్కులు')}</b><div class="mute">${tr('Download your personal records or request account erasure (when due is ₹0).','మీ డేటాను డౌన్‌లోడ్ చేయండి లేదా ఖాతా తొలగింపు కోరండి (బకాయి ₹0 ఉన్నప్పుడు).')}</div></div>
              <div class="row" style="gap:6px"><button class="ghost" onclick="submitDpdpRequest('export')">${tr('Download My Data','నా డేటా డౌన్‌లోడ్')}</button><button class="ghost" style="color:var(--bad);border-color:var(--bad)" onclick="submitDpdpRequest('erasure')">${tr('Request Erasure','ఖాతా తొలగింపు')}</button></div>
            </div>
          </div>
        </div>
      </div>
    </main>`;
  } else {
    body = `<div class="nf-state-shell">${notFoundView(String(tab), 'client')}</div>`;
  }

  return head(
    tr('Borrower Portal','రుణగ్రహీత పోర్టల్'),
    `${profilePill}<button class="ghost" onclick="out()">${tr('Sign out','సైన్ అవుట్')}</button>`,
    topClientLinks
  ) + mobClientNav + demoPreviewBanner + body;
}

/* Printable Passbook Statement Modal */

/* Digital Loan Agreement */
const agreementUI=m=>{
  const l=loanOf(m), v=vil(m.vid);
  const agr=m.agreement || (m.consent ? {signed:true,ts:m.consent.ts} : null);
  return `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
        <h3>${tr('Digital Loan Agreement','డిజిటల్ రుణ ఒప్పందం')}</h3>
        <span class="chip ${agr?'ok':'warn'}">${agr?tr('Signed & Active','సంతకం చేయబడింది & యాక్టివ్')+' ✓':tr('Pending Acceptance','ఆమోదం కోసం వేచి ఉంది')}</span>
      </div>
      <p class="mute">${tr('Official microfinance terms between Gangaya Finance and borrower.','గంగయ్య ఫైనాన్స్ మరియు రుణగ్రహీత మధ్య అధికారిక మైక్రోఫైనాన్స్ నిబంధనలు.')}</p>
      <div class="row" style="margin-top:10px">
        <button class="ghost grow" onclick="openAgreementM('${m.id}')">${tr('View & Print Agreement','ఒప్పంద పత్రం చూడండి & ప్రింట్')}</button>
      </div>
    </div>
  `;
};

function openAgreementM(mid){
  const m=mem(mid);
  if(!m)return;
  const l=loanOf(m), v=vil(m.vid), d=due(m), p=paidOf(m);
  const k=(S.kyc&&S.kyc[m.id])||{};
  if (k && typeof queueKycMediaLoad === 'function' && ((k.hasPhoto && !k.photo) || (k.hasSign && !k.digSign))) queueKycMediaLoad(m.id);
  const aad4=String(k.aadhaar||k.aadhar||'').replace(/\D+/g,'').slice(-4);
  const sigDate=m.consent?new Date(m.consent.ts).toLocaleDateString('en-IN'):ist();
  openM(`
    <div style="text-align:center;border-bottom:2px solid var(--brass);padding-bottom:10px;margin-bottom:12px">
      <small style="letter-spacing:1px;color:var(--mute)">GANGAYA FINANCE · ANDHRA PRADESH</small>
      <h2 style="margin:4px 0">${tr('Digital Microfinance Agreement','డిజిటల్ మైక్రోఫైనాన్స్ రుణ ఒప్పందం')}</h2>
      <div class="mute">Weekly Community Microfinance Facility · QR Live Verification Enabled</div>
    </div>
    <div style="background:var(--paper);padding:10px;border-radius:4px;font-size:13px;line-height:1.6;margin-bottom:10px">
      <div><b>${tr('Borrower Name','రుణగ్రహీత పేరు')}:</b> ${esc(nm(m))}</div>
      <div><b>${tr('Khata Number','ఖాతా సంఖ్య')}:</b> #${esc(m.id.toUpperCase())}</div>
      <div><b>${tr('Registered Phone','మొబైల్ సంఖ్య')}:</b> ${esc(m.phone)}</div>
      <div><b>${tr('Village & Collection Day','గ్రామం & వసూలు రోజు')}:</b> ${esc(vl(v))} (${day(v.day)})</div>
      <div><b>${tr('Principal Disbursed','అసలు మొత్తం')}:</b> ${inr(l.amt)}</div>
      <div><b>${tr('Total Repayable','చెల్లించాల్సిన మొత్తం')}:</b> ${inr(l.repay)} · <b>${tr('Weekly Installment','వారపు వాయిదా')}:</b> ${inr(l.inst)}</div>
    </div>
    <div style="background:var(--well);border:1px solid var(--line);border-left:4px solid ${k.status==='verified'?'var(--ok)':'var(--brass)'};padding:10px;border-radius:4px;font-size:12.5px;line-height:1.6;margin-bottom:12px">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px">
        <b>${tr('KYC Verification Details','KYC ధృవీకరణ వివరాలు')}</b>
        <span class="chip ${k.status==='verified'?'ok':'warn'}" style="font-size:10px">${k.status==='verified'?'VERIFIED ✓':esc(String(k.status||'PENDING').toUpperCase())}</span>
      </div>
      <div><b>${tr('Aadhaar (Masked)','ఆధార్ నం.')}:</b> <code>${aad4 ? 'XXXX-XXXX-' + esc(aad4) : tr('Pending','పెండింగ్')}</code></div>
      <div><b>${tr('Verified Address','చిరునామా')}:</b> ${esc(k.addr || v.name || 'On file')}</div>
      ${(m.guarantor && m.guarantor.name) ? `<div><b>${tr('Guarantor / Co-Borrower','హామీదారు')}:</b> ${esc(m.guarantor.name)}${m.guarantor.phone?' ('+esc(m.guarantor.phone)+')':''}</div>` : ''}
    </div>
    <div style="max-height:220px;overflow:auto;font-size:12px;line-height:1.6;border:1px solid var(--line);padding:10px;border-radius:4px;margin-bottom:12px">
      <b>${tr('Key Terms & Conditions:','ముఖ్య నిబంధనలు & షరతులు:')}</b>
      <ol style="margin:6px 0 0 16px;padding:0">
        <li>${tr('The borrower undertakes to pay the weekly installment on the scheduled collection day for the village.','రుణగ్రహీత గ్రామ వసూలు రోజున వారపు వాయిదాను క్రమం తప్పకుండా చెల్లించడానికి అంగీకరిస్తున్నారు.')}</li>
        <li>${tr('All payments will be acknowledged via instant official digital receipt with QR verification.','ప్రతి చెల్లింపునకు QR ధృవీకరణతో కూడిన అధికారిక రసీదు అందించబడుతుంది.')}</li>
        <li>${tr('Pre-payment or early full closure of the loan balance is permitted without any penalty or lock-in fee.','ఎటువంటి పెనాల్టీ లేకుండా రుణాన్ని ముందస్తుగా పూర్తిగా క్లియర్ చేసుకునే వెసులుబాటు ఉంది.')}</li>
        <li>${tr('The borrower affirms that personal information, residential address, and KYC details are accurate.','వ్యక్తిగత చిరునామా మరియు KYC వివరాలు సరైనవని రుణగ్రహీత ధృవీకరిస్తున్నారు.')}</li>
      </ol>
    </div>
    <div style="background:var(--paper);padding:8px 10px;border-radius:4px;font-size:12px;display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
      <div>
        <span class="chip ok">✓ ${tr('Digitally Authenticated','డిజిటల్ ప్రమాణీకరణ')}</span>
        <div class="mute" style="margin-top:4px">${tr('Signed via Phone OTP / Password','మొబైల్ పిన్ ద్వారా సంతకం చేయబడింది')} · ${sigDate}</div>
      </div>
      <div style="text-align:right">
        <b>${esc(nm(m))}</b>
        <div class="mute">${esc(m.phone)}</div>
      </div>
    </div>
    <div class="row no-print" style="margin-top:10px">
      <button class="ghost" onclick="closeM()">${tr('Close','మూసివేయి')}</button>
      <button class="gold grow" onclick="printAgreementDoc(mem('${mid}'))">${tr('Download / Print PDF','PDF డౌన్‌లోడ్ / ప్రింట్')}</button>
    </div>
  `);
}

function openPassbookM(mid){
  const m=mem(mid);
  if(!m)return;
  const l=loanOf(m),d=due(m),p=paidOf(m),v=vil(m.vid);
  const txns=S.txns.filter(t=>t.mid===mid).sort((a,b)=>(a.ts||0)-(b.ts||0));

  let runBal = 0;
  const rows = txns.map(t => {
    const isLoan = t.type === 'loan';
    if (isLoan) {
      runBal += (t.repay || t.amt);
    } else {
      runBal = Math.max(0, runBal - t.amt);
    }
    const modeLabel = isLoan ? (t.by || 'Disbursement') : (t.mode === 'upi' ? ('UPI' + (t.utr ? ' (' + esc(t.utr) + ')' : '')) : tr('Cash','నగదు'));
    return `
      <tr>
        <td style="padding:8px 10px;border-bottom:1px solid var(--line);white-space:nowrap">${t.d}</td>
        <td style="padding:8px 10px;border-bottom:1px solid var(--line)"><b>${isLoan ? tr('Loan Disbursed','రుణం మంజూరు') : tr('Repayment','వాయిదా చెల్లింపు')}</b></td>
        <td style="padding:8px 10px;border-bottom:1px solid var(--line);font-size:12px">${modeLabel}</td>
        <td style="padding:8px 10px;border-bottom:1px solid var(--line);text-align:right;font-weight:700;color:${isLoan ? 'var(--ink)' : 'var(--ok)'}">${isLoan ? '+' : '-'}${inr(t.amt)}</td>
        <td style="padding:8px 10px;border-bottom:1px solid var(--line);text-align:right;font-weight:700">${inr(runBal)}</td>
      </tr>
    `;
  }).join('');

  openM(`
    <div class="passbook-print-container" style="max-width:680px;margin:0 auto">
      <div style="text-align:center;border-bottom:2px solid var(--brass);padding-bottom:12px;margin-bottom:14px">
        <div style="font-size:11px;letter-spacing:1.5px;text-transform:uppercase;color:var(--mute);font-weight:700">GANGAYA FINANCE · ANDHRA PRADESH</div>
        <h2 style="margin:4px 0;font-size:24px;color:var(--ink)">${tr('Borrower Khata Passbook','రుణగ్రహీత ఖాతా పాస్‌బుక్')}</h2>
        <div class="mute" style="font-size:12px">Community Microfinance Ledger & Repayment Passbook</div>
      </div>

      <div style="background:var(--paper);border:1px solid var(--line);padding:12px 16px;border-radius:6px;font-size:13px;line-height:1.7;margin-bottom:14px">
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
          <div><b>${tr('Borrower Name','పేరు')}:</b> ${esc(nm(m))}</div>
          <div><b>${tr('Khata Number','ఖాతా సంఖ్య')}:</b> #${esc(m.id.toUpperCase())}</div>
          <div><b>${tr('Mobile Number','మొబైల్')}:</b> ${esc(m.phone)}</div>
          <div><b>${tr('Village','గ్రామం')}:</b> ${esc(vl(v))} (${day(v.day)})</div>
        </div>
        <div style="border-top:1px dashed var(--line);margin-top:8px;padding-top:8px;display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px">
          <span><b>${tr('Total Repayable','మొత్తం బకాయి')}:</b> ${inr(l.repay)}</span>
          <span><b>${tr('Total Paid','చెల్లించినది')}:</b> <span style="color:var(--ok)">${inr(p)}</span></span>
          <span><b>${tr('Current Due','నికర బకాయి')}:</b> <span style="color:${d>0?'var(--ink)':'var(--ok)'};font-weight:700">${inr(d)}</span></span>
        </div>
      </div>

      <div class="passbook-table-wrap" style="max-height:360px;overflow:auto;border:1px solid var(--line);border-radius:6px;margin-bottom:14px">
        <table style="width:100%;border-collapse:collapse;font-size:12px">
          <thead>
            <tr style="background:#141414;color:#fff">
              <th style="padding:8px 10px;text-align:left">${tr('Date','తేదీ')}</th>
              <th style="padding:8px 10px;text-align:left">${tr('Type','రకం')}</th>
              <th style="padding:8px 10px;text-align:left">${tr('Mode / UTR','విధానం / UTR')}</th>
              <th style="padding:8px 10px;text-align:right">${tr('Amount','మొత్తం')}</th>
              <th style="padding:8px 10px;text-align:right">${tr('Running Due','నిల్వ')}</th>
            </tr>
          </thead>
          <tbody>
            ${rows || `<tr><td colspan="5" style="text-align:center;padding:20px;color:var(--mute)">${tr('No transactions recorded in this khata yet.','ఈ ఖాతాలో లావాదేవీలు లేవు.')}</td></tr>`}
          </tbody>
        </table>
      </div>

      <div style="border-top:1px solid var(--line);padding-top:10px;display:flex;justify-content:space-between;font-size:11px;color:var(--mute)">
        <span>Generated: ${ist()}</span>
        <span>Gangaya Finance Digital Passbook ✓</span>
      </div>

      <div class="row no-print" style="margin-top:16px">
        <button class="ghost" onclick="closeM()">${tr('Close','మూసివేయి')}</button>
        <button class="gold grow" onclick="printPassbookDoc(mem('${mid}'))">${tr('Download / Print Official Passbook (PDF)','పాస్‌బుక్ PDF డౌన్‌లోడ్ / ప్రింట్')}</button>
      </div>
    </div>
  `);
}

/* Customer Change Password Modal */
async function sendCustomerActivationEmail(mid, phone) {
  if (typeof safeFetch !== 'function') return;
  try {
    const authPart = getApiAuthPayload();
    const res = await safeFetch('/api/db', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({ action: 'request_activation_email', mid, phone }, authPart))
    });
    const out = await safeJson(res);
    if (res && res.ok && out && out.ok) {
      toast(tr('Activation link sent to ', 'యాక్టివేషన్ లింక్ పంపబడింది: ') + (out.to || 'email'));
    } else {
      toast((out && out.error) || tr('Could not send activation email', 'యాక్టివేషన్ ఈమెయిల్ పంపలేకపోయాము'));
    }
  } catch (e) {
    toast(tr('Network error sending activation email', 'నెట్‌వర్క్ లోపం'));
  }
}

function openChangePassM(mid){
  const m=mem(mid);
  if(!m)return;
  openM(`
    <h3>${tr('Update Password & Verify DOB','పాస్‌వర్డ్ మార్పు & పుట్టిన తేదీ')}</h3>
    <p class="mute">${esc(nm(m))} · ${esc(m.phone)}</p>
    <div class="mute" style="font-size:12px;margin-bottom:8px;padding:8px;background:var(--well);border-radius:6px;border:1px solid var(--line)">${PASSWORD_RULES_HINT()}</div>
    <label for="cp_dob">${tr('Date of Birth (Mandatory) *','పుట్టిన తేదీ (తప్పనిసరి) *')}</label>
    <input id="cp_dob" type="date" max="${ist()}" value="${esc(m.dob||'')}">
    
    ${(m.pass || m.hasPass) ? `
      <label for="oldp">${tr('Current Password / PIN *','ప్రస్తుత పాస్‌వర్డ్ / పిన్ *')}</label>
      <input id="oldp" type="password" maxlength="64" placeholder="${tr('Enter current password','ప్రస్తుత పాస్‌వర్డ్ నమోదు చేయండి')}">
    ` : ''}
    
    <label for="newp">${tr('New Strong Password *','కొత్త బలమైన పాస్‌వర్డ్ *')}</label>
    <input id="newp" type="password" maxlength="64" placeholder="${tr('e.g. Khata@2026!','ఉదా. Khata@2026!')}">
    
    <label for="confp">${tr('Confirm New Password *','కొత్త పాస్‌వర్డ్ నిర్ధారించండి *')}</label>
    <input id="confp" type="password" maxlength="64" placeholder="${tr('Re-enter new password','మళ్లీ నమోదు చేయండి')}">
    
    <div class="err" id="cpe"></div>
    <div class="row" style="margin-top:14px">
      <button class="ghost" onclick="closeM()">${tr('Cancel','రద్దు')}</button>
      <button class="gold grow" id="cp_btn" onclick="saveNewPass('${mid}')">${tr('Save Strong Password ✓','పాస్‌వర్డ్ అప్‌డేట్ చేయండి ✓')}</button>
    </div>
  `);
}

async function saveNewPass(mid){
  const m=mem(mid);
  if(!m)return;
  const dob=($('#cp_dob')?.value||'').trim();
  const oldp=$('#oldp')?.value.trim() || '';
  const newp=$('#newp')?.value.trim() || '';
  const confp=$('#confp')?.value.trim() || '';
  const err=$('#cpe');

  const dchk=parseValidDobClient(dob);
  if(!dchk.ok){ if(err) err.textContent=dchk.error; return; }
  const pwErr=validatePasswordClient(newp, dchk.dob, { name: m.name, te: m.te, phone: m.phone });
  if(pwErr){ if(err) err.textContent=pwErr; return; }
  if(newp!==confp){
    if(err) err.textContent=tr('New passwords do not match','కొత్త పాస్‌వర్డ్‌లు సరిపోలడం లేదు');
    return;
  }

  let oldHashForSave = m.pass || '';
  if (m.pass || m.hasPass) {
    if (!oldp) {
      if (err) err.textContent = tr('Enter your current password', 'ప్రస్తుత పాస్‌వర్డ్ నమోదు చేయండి');
      return;
    }
    oldHashForSave = await hashStr(oldp);
  }

  const btn=$('#cp_btn');
  if(btn) btn.disabled=true;
  if (typeof safeFetch === 'function' && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
    try {
      const authPart = getApiAuthPayload({ oldPassHash: oldHashForSave });
      const res = await safeFetch('/api/db', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.assign({
          action: 'customer_change_password',
          phone: m.phone,
          oldPassword: oldp,
          dob: dchk.dob,
          newPassword: newp
        }, authPart))
      });
      const out = await safeJson(res);
      if (!res || !res.ok || !out || !out.ok) {
        if (btn) btn.disabled = false;
        if (err) err.textContent = (out && out.error) || tr('Could not update password', 'పాస్‌వర్డ్ అప్‌డేట్ చేయలేకపోయాము');
        return;
      }
      if (out.custToken) setCustomerToken(out.custToken);
      m.pass = out.passHash || await hashStr(newp);
      m.hasPass = true;
      m.dob = out.dob || dchk.dob;
      m.hasDob = true;
      m.secVer = out.secVer || ((m.secVer || 1) + 1);
      if (U.role === 'c' && U.phone === m.phone) setU({ role: 'c', phone: m.phone, secVer: m.secVer });
      _custAuthHash = m.pass;
      try { localStorage.setItem('g_db', JSON.stringify(S)); } catch (e) {}
      closeM();
      toast(tr('Strong password & DOB updated ✓ Other devices signed out!', 'బలమైన పాస్‌వర్డ్ అప్‌డేట్ అయింది ✓ ఇతర పరికరాలు లాగౌట్ అయ్యాయి!'));
      draw();
      return;
    } catch (e) {
      if (btn) btn.disabled = false;
      if (err) err.textContent = tr('Network error updating password', 'నెట్‌వర్క్ లోపం');
      return;
    }
  }

  m.pass=await hashStr(newp);
  m.hasPass=true;
  m.dob=dchk.dob;
  m.hasDob=true;
  m.secVer=(m.secVer||1)+1;
  if(U.role==='c' && U.phone===m.phone){
    setU({role:'c',phone:m.phone,secVer:m.secVer});
  }
  save({ oldPassHash: oldHashForSave, immediate: true });
  _custAuthHash = m.pass;
  closeM();
  toast(tr('Strong password updated!','బలమైన పాస్‌వర్డ్ అప్‌డేట్ అయింది!'));
}

function toggleCustomerDeviceLock(mid){
  const m=mem(mid);
  if(!m)return;
  if(m.deviceLock){
    m.deviceLock=false;
    toast(tr('Trusted device lock turned OFF','పరికర లాక్ ఆఫ్ చేయబడింది'));
  }else{
    m.deviceLock=true;
    m.trustedDevices=[dev];
    m.secVer=(m.secVer||1)+1;
    if(U.role==='c' && U.phone===m.phone){
      setU({role:'c',phone:m.phone,secVer:m.secVer});
    }
    toast(tr('Account locked to this device only ✓','ఈ ఖాతా కేవలం ఈ పరికరానికి మాత్రమే లాక్ చేయబడింది ✓'));
  }
  save();
  draw();
}

function revokeCustomerDevices(mid){
  const m=mem(mid);
  if(!m)return;
  m.trustedDevices=[dev];
  m.secVer=(m.secVer||1)+1;
  if(U.role==='c' && U.phone===m.phone){
    setU({role:'c',phone:m.phone,secVer:m.secVer});
  }
  save();
  toast(tr('Signed out all other devices ✓','అన్ని ఇతర పరికరాలు లాగౌట్ చేయబడ్డాయి ✓'));
  draw();
}

function updatePayPreview(val, inst, dueAmt) {
  const el = $('#payCovNote');
  if (!el) return;
  const a = Math.max(0, Number(val) || 0);
  const d = Math.max(0, Number(dueAmt) || 0);
  const i = Math.max(1, Number(inst) || 1);
  if (a <= 0 || a > d) { el.textContent = ''; return; }
  if (a >= d) {
    el.innerHTML = `<span style="color:var(--ok);font-weight:700">✓ ${tr('Full Closure! Clears 100% of remaining dues with ₹0 penalty.','పూర్తి క్లోజింగ్! 0% పెనాల్టీతో బకాయి మొత్తం పూర్తవుతుంది.')}</span>`;
    return;
  }
  const cov = (a / i).toFixed(1).replace(/\.0$/, '');
  const remAfter = Math.max(0, d - a);
  el.innerHTML = `${tr('Covers approx.','సుమారు')} <b>${cov} ${tr('weekly installment(s)','వారపు వాయిదాలు')}</b> · ${tr('New balance after pay:','తర్వాత మిగిలే బకాయి:')} <b>${inr(remAfter)}</b>`;
}

/* Pay Now UI & Built-In Custom GangayaPay Direct UPI Gateway */
function payUI(m){const d=due(m),l=loanOf(m);const h=`<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:6px"><h3 style="margin:0">${tr('GangayaPay Direct UPI Checkout','GangayaPay UPI చెల్లింపు')}</h3><span class="chip ok">${tr('Fixed Amount · Zero Gateway Fee','స్థిర మొత్తం · జీరో ఫీజు')}</span></div>`;
if(d<=0)return h+`<p class="mute">${tr('Loan already fully cleared','రుణం ఇప్పటికే పూర్తిగా చెల్లించబడింది')}</p>`;
const w1=Math.min(l.inst||d,d),w2=Math.min((l.inst||d)*2,d);
const allowedOpts=[w1];if(w2>w1&&w2<d)allowedOpts.push(w2);if(d>w1&&!allowedOpts.includes(d))allowedOpts.push(d);
const picked=(window.__fixedPayAmt&&allowedOpts.includes(Number(window.__fixedPayAmt)))?Number(window.__fixedPayAmt):w1;
const cov0=picked>=d?tr('Full Closure! Clears 100% of remaining dues with ₹0 penalty.','పూర్తి క్లోజింగ్! 0% పెనాల్టీతో బకాయి మొత్తం పూర్తవుతుంది.'):`${tr('Covers','కవర్ అయ్యేది')}: ${(picked/Math.max(1,l.inst)).toFixed(1).replace(/\.0$/,'')} ${tr('weekly installment(s)','వారపు వాయిదాలు')} · ${tr('Balance after pay','తర్వాత బకాయి')}: ${inr(Math.max(0,d-picked))}`;
return h+`<p class="mute" style="margin:0 0 10px">${tr('Select your authorized fixed payment plan (amount is locked and cannot be edited):','అధికారిక స్థిర వాయిదా ప్లాన్ ఎంచుకోండి (మొత్తాన్ని మార్చడం కుదరదు):')}</p>
<div class="row" style="margin-bottom:10px;gap:8px;flex-wrap:wrap">
  <button type="button" class="pill ${picked===w1?'on':''}" onclick="window.__fixedPayAmt=${w1};draw()">1 ${tr('Week','వారం')} · <b>${inr(w1)}</b></button>
  ${w2>w1&&w2<d?`<button type="button" class="pill ${picked===w2?'on':''}" onclick="window.__fixedPayAmt=${w2};draw()">2 ${tr('Weeks','వారాలు')} · <b>${inr(w2)}</b></button>`:''}
  ${d>w1?`<button type="button" class="pill ${picked===d?'on':''}" onclick="window.__fixedPayAmt=${d};draw()">${tr('Full Closure','పూర్తి క్లోజింగ్')} · <b>${inr(d)}</b></button>`:''}
</div>
<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;background:var(--well);border:1px solid var(--line);border-radius:8px;padding:12px 14px">
  <div>
    <div class="mute" style="font-size:11px;text-transform:uppercase">${tr('Locked Payable Amount (Non-Editable)','లాక్ చేయబడిన చెల్లింపు మొత్తం')}</div>
    <div id="pa_locked" class="amt" style="font-size:24px;font-weight:800;color:var(--brass)">${inr(picked)}</div>
    <div id="payCovNote" class="mute" style="font-size:12px;margin-top:2px">${cov0}</div>
  </div>
  <button type="button" class="gold" onclick="openGatewayM('${m.id}',${picked})">${tr('Pay via GangayaPay UPI Gateway','GangayaPay గేట్‌వే తెరవండి')} →</button>
</div>
<div class="err" id="pe"></div>`}
function setA(v){const m=S.members.find(x=>x.phone===U.phone);if(!m)return;const d=due(m),l=loanOf(m),w1=Math.min(l.inst||d,d),w2=Math.min((l.inst||d)*2,d);const a=[w1,w2,d].includes(Number(v))?Number(v):w1;openGatewayM(m.id,a);}
async function lodge(id){const m=mem(id),u=$('#pu').value.trim(),f=$('#pf').files[0],e=!f?tr('Attach the payment screenshot','చెల్లింపు స్క్రీన్‌షాట్ జోడించండి'):!u?tr('Enter the UTR','UTR నమోదు చేయండి'):chk(m,pay.amt,u);if(e)return $('#pe').textContent=e;
if(S.proofs.some(p=>p.utr===u))return $('#pe').textContent=tr('This UTR was already submitted','ఈ UTR ఇప్పటికే సమర్పించబడింది');
let img;try{img=await compressProofImage(f)}catch(x){return $('#pe').textContent=tr('Use a JPG, PNG or WebP image','JPG, PNG లేదా WebP చిత్రం ఉపయోగించండి')}const pfItem={id:uid(),mid:id,amt:pay.amt,utr:u,d:ist(),img,status:'pending'};S.proofs.push(pfItem);syncAndNotifyAdmin('payment_proof',pfItem);pay=null;toast(tr('Submitted for verification','ధృవీకరణకు సమర్పించబడింది'));draw()}

const GATEWAY_APPS = [
  { id: 'PhonePe', key: 'phonepe', color: '#5f259f', abbr: 'Pe', sub: 'Instant UPI Intent' },
  { id: 'Google Pay', key: 'gpay', color: '#1a73e8', abbr: 'G', sub: 'Tez / GPay Direct' },
  { id: 'Paytm', key: 'paytm', color: '#00baf2', abbr: 'Pt', sub: 'Paytm UPI App' },
  { id: 'BHIM UPI', key: 'bhim', color: '#ff6f00', abbr: 'BH', sub: 'NPCI Official BHIM' },
  { id: 'Other UPI', key: 'generic', color: '#2b2b2b', abbr: 'UP', sub: 'Amazon / Bank UPI' }
];

function buildLocalGatewayOrder(m, amt) {
  const vpa = getUpiId();
  const vpa2 = (S.settings && S.settings.upiId2) ? String(S.settings.upiId2).trim() : '';
  const bankInfo = (S.settings && S.settings.bankAcc && S.settings.bankIfsc) ? {
    bankName: String(S.settings.bankName || '').trim(),
    bankHolder: String(S.settings.bankHolder || (S.settings.firm || 'Gangaya Finance')).trim(),
    bankAcc: String(S.settings.bankAcc || '').trim(),
    bankIfsc: String(S.settings.bankIfsc || '').trim().toUpperCase()
  } : null;
  const firm = (S.settings && S.settings.firm) ? S.settings.firm : 'Gangaya Finance';
  const orderId = 'GPAY-' + Date.now().toString(36).toUpperCase() + '-' + Math.random().toString(36).slice(2, 6).toUpperCase();
  const cleanVpa = String(vpa || '').trim().replace(/[^A-Za-z0-9._@-]/g, '');
  const pn = encodeURIComponent(String(firm).replace(/[^A-Za-z0-9 ._-]/g, ' ').trim().slice(0, 35) || 'Gangaya Finance');
  const am = encodeURIComponent(String(amt));
  const tn = encodeURIComponent('Khata ' + String(m.id || '').toUpperCase());
  const qs = `pa=${cleanVpa}&pn=${pn}&am=${am}&cu=INR&tn=${tn}`;
  const manualQs = `pa=${cleanVpa}&pn=${pn}&cu=INR`;
  return {
    ok: true,
    orderId,
    orderToken: '',
    amountLocked: true,
    usesMerchantMc: false,
    expiresAt: Date.now() + 5 * 60 * 1000,
    amt,
    dueRs: due(m),
    vpa,
    vpa2,
    bankInfo,
    firm,
    mid: m.id,
    memberName: nm(m),
    upiLinks: {
      generic: `upi://pay?${qs}`,
      manualQr: `upi://pay?${manualQs}`,
      phonepe: `phonepe://pay?${manualQs}`,
      gpay: `upi://pay?${manualQs}`,
      paytm: `paytmmp://pay?${manualQs}`,
      bhim: `bhim://upi/pay?${manualQs}`
    }
  };
}

function expireGatewayCheckout(reason) {
  if (_gwTimer) { clearInterval(_gwTimer); _gwTimer = null; }
  if (_gwPollTimer) { clearInterval(_gwPollTimer); _gwPollTimer = null; }
  _gwAppLaunched = false;
  _gwExpired = true;

  const timerEl = $('#gw_timer');
  const badgeEl = $('#gw_timer_badge');
  if (badgeEl) badgeEl.className = 'chip bad';
  if (timerEl) timerEl.textContent = tr('Timed Out', 'టైమ్ అవుట్');

  // Clear QR completely so an expired scanner cannot be reused
  const qrBox = $('#gw_qr_box');
  if (qrBox) {
    qrBox.innerHTML = '';
    if (qrBox.style) qrBox.style.display = 'none';
  }
  ['#gw_app_section', '#gw_scanner_box'].forEach((sel) => {
    const node = $(sel);
    if (node && node.style) node.style.display = 'none';
  });
  const lnk = $('#gw_launch_lnk');
  if (lnk && typeof lnk.removeAttribute === 'function') lnk.removeAttribute('href');

  const timeoutBox = $('#gw_timeout_box');
  if (timeoutBox) {
    if (timeoutBox.style) timeoutBox.style.display = 'block';
    const msgEl = $('#gw_timeout_msg');
    if (msgEl && reason) msgEl.textContent = reason;
  }
}

function startGatewayTimer(expiresAt) {
  if (_gwTimer) { clearInterval(_gwTimer); _gwTimer = null; }
  const tick = () => {
    if (_gwAwaitingAdmin) {
      clearInterval(_gwTimer);
      _gwTimer = null;
      return;
    }
    const el = $('#gw_timer');
    if (!el) {
      clearInterval(_gwTimer);
      _gwTimer = null;
      if (_gwPollTimer) { clearInterval(_gwPollTimer); _gwPollTimer = null; }
      return;
    }
    const rem = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
    const mm = String(Math.floor(rem / 60)).padStart(2, '0');
    const ss = String(rem % 60).padStart(2, '0');
    if (rem > 0) {
      el.textContent = `${mm}:${ss}`;
    } else {
      expireGatewayCheckout();
    }
  };
  tick();
  if (Date.now() < expiresAt && !_gwAwaitingAdmin) {
    _gwTimer = setInterval(tick, 1000);
  }
}

async function checkGatewayStatus(orderId, opts) {
  if (!_nativeFetch && typeof fetch !== 'function') return;
  const o = opts || {};
  const ord = _gwOrder || {};
  const targetOrderId = ord.orderId || orderId;
  if (!targetOrderId) return;
  if (_gwExpired || (!_gwAwaitingAdmin && ord.expiresAt && Date.now() >= Number(ord.expiresAt))) {
    expireGatewayCheckout();
    toast(tr('Payment session timed out — please refresh for a new scanner', 'సెషన్ టైమ్ అవుట్ అయింది — కొత్త స్కానర్ కోసం రిఫ్రెష్ చేయండి'));
    return;
  }
  const statusEl = $('#gw_live_status');
  if (o.manual && statusEl) {
    statusEl.style.color = 'var(--mute)';
    statusEl.textContent = tr('Verifying genuine bank/PSP payment settlement with Gateway...', 'బ్యాంకు / PSP గేట్‌వే నుండి నిజమైన చెల్లింపు స్టేటస్ తనిఖీ చేస్తోంది...');
  }
  try {
    const auth = getApiAuthPayload();
    const res = await safeFetch('/api/payment-gateway', {
      method: 'POST',
      credentials: 'same-origin',
      headers: getStaffHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(Object.assign({
        action: 'check_status',
        orderId: targetOrderId,
        orderToken: ord.orderToken || '',
        mid: ord.mid || '',
        gatewayApp: _gwSelectedApp || 'UPI App'
      }, auth))
    });
    const out = await res.json();
    if (out && out.ok && out.settled === true) {
      const amtOk = Number(out.amt) > 0 && (!ord.amt || Number(out.amt) === Number(ord.amt));
      const orderOk = String(out.orderId || '') === String(targetOrderId);
      const rcptId = String(out.receiptId || out.submissionReceiptNo || '').trim();
      const sealOk = _isTestMode || Boolean(out.settlementSeal);
      if (!amtOk || !orderOk || !rcptId || !sealOk) {
        if (statusEl) {
          statusEl.style.color = 'var(--bad)';
          statusEl.textContent = tr('Gateway response integrity check failed. No receipt issued.', 'గేట్‌వే నిర్ధారణ భద్రతా తనిఖీ విఫలమైంది. రసీదు జారీ కాలేదు.');
        }
        return;
      }
      await loadServerDB(true);
      if (!_isTestMode) {
        const ledgerConfirmed = (S.rcpts || []).some(r => r && (r.id === rcptId || r.gatewayOrderId === targetOrderId) && Number(r.amt) === Number(out.amt)) ||
          (S.txns || []).some(t => t && t.type === 'pay' && (t.rcpt === rcptId || t.gatewayOrderId === targetOrderId) && Number(t.amt) === Number(out.amt));
        if (!ledgerConfirmed) {
          if (statusEl) {
            statusEl.style.color = 'var(--bad)';
            statusEl.textContent = tr('Security alert: settlement not confirmed in live server ledger.', 'భద్రతా హెచ్చరిక: లైవ్ సర్వర్ లెడ్జర్‌లో చెల్లింపు నిర్ధారణ కనబడలేదు.');
          }
          toast(tr('Unverified response blocked by ledger security check', 'అనుమానాస్పద నిర్ధారణ నిరోధించబడింది'));
          return;
        }
      }
      if (_gwPollTimer) { clearInterval(_gwPollTimer); _gwPollTimer = null; }
      if (_gwTimer) { clearInterval(_gwTimer); _gwTimer = null; }
      _gwAwaitingAdmin = false;
      const verifiedRes = Object.freeze(Object.assign({}, out, { [_GW_VERIFIED_SYM]: true }));
      _lastGwSuccess = verifiedRes;
      chime();
      renderGatewaySuccessModal(verifiedRes);
      draw();
      return;
    }
    if (out && out.expired) {
      _gwAwaitingAdmin = false;
      expireGatewayCheckout(out.error);
      toast(tr('Payment session timed out — please refresh for a new scanner', 'సెషన్ టైమ్ అవుట్ అయింది — కొత్త స్కానర్ కోసం రిఫ్రెష్ చేయండి'));
      return;
    }
    if (out && out.awaitingAdminConfirm) {
      _gwAwaitingAdmin = true;
      _gwAppLaunched = true;
      if (_gwTimer) { clearInterval(_gwTimer); _gwTimer = null; }
      const badgeEl = $('#gw_timer_badge');
      const timerEl = $('#gw_timer');
      if (badgeEl) badgeEl.className = 'chip warn';
      if (timerEl) timerEl.textContent = tr('Awaiting Admin Bank Check', 'అడ్మిన్ తనిఖీలో ఉంది');
      if (statusEl) {
        statusEl.style.color = 'var(--warn)';
        statusEl.textContent = tr('Admin notified! Checking every 4s for your Bank SMS confirmation — green Verified Receipt will open automatically.', 'అడ్మిన్‌కు తెలియజేయబడింది! బ్యాంకు నిర్ధారణ జరిగిన వెంటనే ఈ స్క్రీన్ ఆటోమేటిక్‌గా ఆకుపచ్చ రసీదుగా మారుతుంది.');
      }
      return;
    }
    if (out && out.failed) {
      _gwAwaitingAdmin = false;
      if (_gwPollTimer) { clearInterval(_gwPollTimer); _gwPollTimer = null; }
      if (statusEl) {
        statusEl.style.color = 'var(--bad)';
        statusEl.textContent = out.error || tr('Payment Failed / Declined by Bank. No amount credited. Please retry.', 'చెల్లింపు బ్యాంకు ద్వారా తిరస్కరించబడింది / విఫలమైంది. దయచేసి మళ్లీ ప్రయత్నించండి.');
      }
      toast(tr('Payment failed / not confirmed by bank', 'చెల్లింపు బ్యాంకు ద్వారా నిర్ధారించబడలేదు'));
      return;
    }
    if (o.manual && statusEl) {
      statusEl.style.color = 'var(--mute)';
      statusEl.textContent = out && out.pspConfigured
        ? tr('Still awaiting confirmed bank settlement (PENDING). Checking every 4s...', 'బ్యాంకు నిర్ధారణ కోసం వేచి ఉంది (PENDING). ప్రతి 4 సెకన్లకు తనిఖీ చేస్తుంది...')
        : tr('Completed payment in your UPI app? Tap "I Completed Payment · Notify Admin to Confirm" above so Admin confirms SMS and unlocks your receipt.', 'మీరు UPI యాప్‌లో చెల్లించారా? పైన ఉన్న "I Completed Payment · Notify Admin" బటన్ నొక్కండి.');
    }
  } catch (e) {}
}

async function requestGatewayAdminConfirm(orderId) {
  const ord = _gwOrder || {};
  const targetOrderId = ord.orderId || orderId;
  if (!targetOrderId) return;
  if (_gwExpired || (ord.expiresAt && !_gwAwaitingAdmin && Date.now() >= Number(ord.expiresAt))) {
    expireGatewayCheckout();
    return toast(tr('Payment session timed out — refresh for a new scanner', 'సెషన్ టైమ్ అవుట్ అయింది — రిఫ్రెష్ చేయండి'));
  }
  const btn = $('#gw_notify_paid_btn');
  const statusEl = $('#gw_live_status');
  if (btn) { btn.disabled = true; btn.textContent = tr('Notifying Admin for Bank Check...', 'అడ్మిన్‌కు సమాచారం పంపుతోంది...'); }
  if (_nativeFetch || typeof fetch === 'function') {
    try {
      const auth = getApiAuthPayload();
      const res = await safeFetch('/api/payment-gateway', {
        method: 'POST',
        credentials: 'same-origin',
        headers: getStaffHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(Object.assign({
          action: 'request_admin_confirm',
          orderId: targetOrderId,
          orderToken: ord.orderToken || '',
          mid: ord.mid || '',
          gatewayApp: _gwSelectedApp || 'UPI App'
        }, auth))
      });
      const out = res ? await res.json().catch(() => null) : null;
      if (out && out.expired) {
        expireGatewayCheckout(out.error);
        return toast(out.error || tr('Session expired', 'సెషన్ గడువు ముగిసింది'));
      }
      if (!res || !res.ok || !out || !out.ok) {
        if (btn) { btn.disabled = false; btn.textContent = tr('I Completed Payment · Notify Admin to Confirm ✓', 'నేను చెల్లించాను · అడ్మిన్ నిర్ధారణ కోరు ✓'); }
        return toast((out && out.error) || tr('Could not send confirmation alert. Retry.', 'పంపలేకపోయాము. మళ్లీ ప్రయత్నించండి.'));
      }
      if (out.settled) {
        return checkGatewayStatus(targetOrderId, { manual: true });
      }
      _gwAwaitingAdmin = true;
      _gwAppLaunched = true;
      if (_gwTimer) { clearInterval(_gwTimer); _gwTimer = null; }
      const badgeEl = $('#gw_timer_badge');
      const timerEl = $('#gw_timer');
      if (badgeEl) badgeEl.className = 'chip warn';
      if (timerEl) timerEl.textContent = tr('Awaiting Admin', 'అడ్మిన్ తనిఖీలో ఉంది');
      if (btn) btn.textContent = tr('Admin Notified ✓ · Checking Every 4s...', 'అడ్మిన్‌కు పంపబడింది ✓ · 4 సెకన్లకు చెక్ అవుతోంది...');
      if (statusEl) {
        statusEl.style.color = 'var(--warn)';
        statusEl.textContent = tr('Notification sent to Admin! Once Admin verifies receipt in Super.money / Bank SMS, this screen will issue your receipt automatically.', 'అడ్మిన్‌కు సమాచారం వెళ్లింది! అడ్మిన్ బ్యాంకు SMS నిర్ధారించిన వెంటనే మీ రసీదు ఆటోమేటిక్‌గా వస్తుంది.');
      }
      toast(tr('Admin notified! Waiting for Bank confirmation ✓', 'అడ్మిన్‌కు తెలియజేయబడింది! బ్యాంకు నిర్ధారణ కోసం వేచి ఉంది ✓'));
    } catch (e) {
      if (btn) { btn.disabled = false; btn.textContent = tr('I Completed Payment · Notify Admin to Confirm ✓', 'నేను చెల్లించాను · అడ్మిన్ నిర్ధారణ కోరు ✓'); }
      toast(tr('Network error — please retry.', 'నెట్‌వర్క్ లోపం — మళ్లీ ప్రయత్నించండి.'));
    }
  }
}

async function confirmGatewayOrderAdmin(orderId, pfId) {
  if (!isStaff() || U.role !== 'a') return toast(tr('Admin permission required', 'అడ్మిన్ అనుమతి అవసరం'));
  if (!orderId) return;
  try {
    const res = await safeFetch('/api/payment-gateway', {
      method: 'POST',
      credentials: 'same-origin',
      headers: getStaffHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(Object.assign({ action: 'admin_confirm_order', orderId }, getApiAuthPayload()))
    });
    const out = res ? await res.json().catch(() => null) : null;
    if (!res || !res.ok || !out || !out.ok) {
      return toast((out && out.error) || tr('Failed to confirm payment', 'నిర్ధారణ విఫలమైంది'));
    }
    await loadServerDB(true);
    chime();
    toast(tr(`Confirmed ${inr(out.amt)} & Issued Receipt #${out.receiptId} ✓`, `${inr(out.amt)} నిర్ధారించబడి రసీదు #${out.receiptId} జారీ అయింది ✓`));
    draw();
  } catch (e) {
    toast(tr('Network error confirming payment', 'నెట్‌వర్క్ లోపం'));
  }
}

async function rejectGatewayOrderAdmin(orderId, pfId) {
  if (!isStaff() || U.role !== 'a') return toast(tr('Admin permission required', 'అడ్మిన్ అనుమతి అవసరం'));
  const r = (typeof prompt === 'function' ? prompt(tr('Reason payment was declined/not received in bank:', 'బ్యాంకులో చెల్లింపు రాలేదని కారణం నమోదు చేయండి:'), 'Not received in bank statement') : 'Not received in bank statement') || '';
  if (!r.trim()) return;
  try {
    const res = await safeFetch('/api/payment-gateway', {
      method: 'POST',
      credentials: 'same-origin',
      headers: getStaffHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(Object.assign({ action: 'admin_reject_order', orderId, reason: r.trim() }, getApiAuthPayload()))
    });
    const out = res ? await res.json().catch(() => null) : null;
    if (!res || !res.ok || !out || !out.ok) return toast((out && out.error) || tr('Decline failed', 'విఫలమైంది'));
    await loadServerDB(true);
    toast(tr('Order declined & borrower notified', 'ఆర్డర్ తిరస్కరించబడింది'));
    draw();
  } catch (e) {
    toast(tr('Network error', 'నెట్‌వర్క్ లోపం'));
  }
}

function startGatewayStatusPoller(orderId) {
  if (typeof window === 'undefined' || (!_nativeFetch && typeof fetch !== 'function')) return;
  if (_gwPollTimer) clearInterval(_gwPollTimer);
  _gwPollTimer = setInterval(() => {
    if (!$('#gw_timer') || _gwExpired) {
      clearInterval(_gwPollTimer);
      _gwPollTimer = null;
      return;
    }
    if (_gwAppLaunched) checkGatewayStatus(orderId, { silent: true });
  }, 4000);
  if (!_gwFocusBound) {
    _gwFocusBound = true;
    const onReturnFromApp = () => {
      const ord = _gwOrder;
      if (_gwAppLaunched && ord && !_gwExpired && ord.orderId && $('#gw_timer')) {
        checkGatewayStatus(ord.orderId, { silent: true });
      }
    };
    window.addEventListener('focus', onReturnFromApp);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') onReturnFromApp();
      });
    }
  }
}

async function openGatewayM(mid, amtVal) {
  const m = (U.role === 'c') ? S.members.find(x => x.phone === U.phone) : (mem(mid) || S.members.find(x => x.phone === U.phone));
  if (!m) return toast(tr('Member not found', 'సభ్యుడు కనుగొనబడలేదు'));
  const d = due(m);
  if (d <= 0) return toast(tr('Loan balance is already Rs. 0', 'రుణ బకాయి ఇప్పటికే ₹0 ఉంది'));
  const l = loanOf(m);
  const w1 = Math.min(l.inst || d, d), w2 = Math.min((l.inst || d) * 2, d);
  const fixedList = [...new Set([w1, w2, d].filter(x => x > 0))];
  const reqAmt = fixedList.includes(Number(amtVal)) ? Number(amtVal) : w1;
  const err = chk(m, reqAmt);
  if (err) return toast(err);

  let order = buildLocalGatewayOrder(m, reqAmt);
  if (_nativeFetch || typeof fetch === 'function') {
    try {
      const auth = getApiAuthPayload();
      const res = await safeFetch('/api/payment-gateway', {
        method: 'POST',
        credentials: 'same-origin',
        headers: getStaffHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(Object.assign({ action: 'create_order', mid: m.id, amt: reqAmt }, auth))
      });
      if (res) {
        const srv = await res.json().catch(() => null);
        if (!res.ok) {
          if (!_isTestMode) {
            return toast((srv && srv.error) || tr('Unable to start secure payment order. Please re-login.', 'సురక్షిత చెల్లింపు ఆర్డర్ ప్రారంభించలేకపోయాము. దయచేసి మళ్లీ లాగిన్ అవ్వండి.'));
          }
        } else if (srv && srv.ok && srv.orderId) {
          order = srv;
        }
      }
    } catch (e) {
      if (!_isTestMode && typeof navigator !== 'undefined' && navigator.onLine !== false) {
        return toast(tr('Gateway network error — please retry.', 'నెట్‌వర్క్ లోపం — దయచేసి మళ్లీ ప్రయత్నించండి.'));
      }
    }
  }

  _gwExpired = false;
  _gwAwaitingAdmin = false;
  _gwAppLaunched = false;
  _gwSelectedApp = _gwSelectedApp || 'PhonePe';
  _gwOrder = Object.freeze(Object.assign({}, order, { upiLinks: Object.freeze(Object.assign({}, order.upiLinks || {})) }));

  const defaultMode = order.usesMerchantMc ? 'prefill' : 'manual';
  const defaultQrUri = defaultMode === 'manual' ? ((order.upiLinks && order.upiLinks.manualQr) || order.upiLinks.generic) : order.upiLinks.generic;
  const qrSvg = buildQrSvg(defaultQrUri, 175);
  const hasBankFallback = Boolean(order.vpa2 || (order.bankInfo && order.bankInfo.bankAcc));
  const appTilesHtml = GATEWAY_APPS.map(app => {
    const uri = order.upiLinks[app.key] || order.upiLinks.generic;
    const isSel = _gwSelectedApp === app.id;
    return `<button type="button" data-gw-app="${app.id}" onclick="selectGatewayApp('${app.id}','${esc(uri)}')" style="display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:8px;border:1.5px solid ${isSel ? 'var(--brass)' : 'var(--line)'};background:${isSel ? 'rgba(229,9,20,0.10)' : 'var(--well)'};text-align:left;cursor:pointer;width:100%">
      <span style="width:32px;height:32px;border-radius:7px;background:${app.color};color:#FFF;display:inline-flex;align-items:center;justify-content:center;font-weight:900;font-size:13px;flex-shrink:0">${app.abbr}</span>
      <span style="flex:1;min-width:0"><b style="display:block;font-size:13px;color:var(--ink)">${esc(app.id)}</b><small class="mute" style="font-size:11px">${app.sub}</small></span>
      <span style="font-size:11px;font-weight:700;color:${isSel ? 'var(--brass)' : 'var(--mute)'}">${isSel ? '✓' : '›'}</span>
    </button>`;
  }).join('');

  openM(`
    <div style="border-bottom:2px solid var(--brass);padding-bottom:10px;margin-bottom:12px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
        <span class="chip ok">GANGAYAPAY · ${tr('LOCKED CHECKOUT','లాక్ చేయబడిన చెల్లింపు')}</span>
        <span id="gw_timer_badge" class="chip warn">${tr('Expires','గడువు')}: <b id="gw_timer" style="margin-left:4px">05:00</b></span>
      </div>
      <div style="display:flex;justify-content:space-between;align-items:flex-end;flex-wrap:wrap;gap:10px;margin-top:10px">
        <div>
          <h3 style="margin:0">${esc(order.firm)} Checkout</h3>
          <div class="mute" style="font-size:12px">${esc(nm(m))} · Khata #${esc(m.id.toUpperCase())} · Order <code>${esc(order.orderId)}</code></div>
        </div>
        <div style="text-align:right">
          <div class="mute" style="font-size:10.5px;text-transform:uppercase">${tr('Fixed Amount (Locked)','స్థిర మొత్తం (మార్చలేరు)')}</div>
          <div id="gw_locked_amt" data-locked-amt="${reqAmt}" class="amt" style="font-size:28px;color:var(--brass);font-weight:800">${inr(reqAmt)}</div>
        </div>
      </div>
    </div>

    <div id="gw_timeout_box" style="display:none;background:rgba(229,9,20,0.08);border:1.5px solid var(--bad);border-radius:10px;padding:18px;text-align:center;margin-bottom:12px">
      <span class="chip bad">${tr('TIMED OUT · QR VANISHED','టైమ్ అవుట్ · QR తొలగించబడింది')}</span>
      <h3 style="margin:10px 0 6px;color:var(--bad)">${tr('Payment Session Timed Out','చెల్లింపు సెషన్ టైమ్ అవుట్ అయింది')}</h3>
      <p id="gw_timeout_msg" class="mute" style="font-size:13px;line-height:1.5;margin:0 0 14px">${tr('This 5-minute QR scanner has expired and vanished for payment safety. Please refresh to generate a new QR scanner and start a new payment.','ఈ 5 నిమిషాల QR స్కానర్ గడువు ముగిసి భద్రత కోసం తొలగించబడింది. దయచేసి కొత్త QR స్కానర్ మరియు కొత్త చెల్లింపును ప్రారంభించడానికి రిఫ్రెష్ చేయండి.')}</p>
      <button type="button" id="gw_refresh_btn" class="gold" onclick="openGatewayM('${esc(m.id)}',${reqAmt})">${tr('Refresh for New QR Scanner & New Payment','కొత్త QR స్కానర్ & కొత్త చెల్లింపు కోసం రిఫ్రెష్ చేయండి')}</button>
    </div>

    <div id="gw_app_section" style="margin-bottom:10px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:6px">
        <span style="font-size:12px;font-weight:700">${tr('1. Tap Your UPI App or Switch Pay Mode','1. UPI యాప్ ఎంచుకోండి లేదా బ్యాంకు పరిమితి వస్తే మోడ్ మార్చండి')}</span>
        <div id="gw_mode_bar" class="pills" style="margin:0">
          <button type="button" data-gw-mode="manual" class="pill ${defaultMode === 'manual' ? 'on' : ''}" onclick="switchGatewayQrMode('manual')">${tr('No-Limit Scan QR','పరిమితి లేని QR')}</button>
          <button type="button" data-gw-mode="prefill" class="pill ${defaultMode === 'prefill' ? 'on' : ''}" onclick="switchGatewayQrMode('prefill')">${tr('Exact Amt QR','ఖచ్చిత మొత్తం QR')}</button>
          ${hasBankFallback ? `<button type="button" data-gw-mode="bank" class="pill" onclick="switchGatewayQrMode('bank')">${tr('Backup / Bank IMPS','బ్యాకప్ / బ్యాంకు')}</button>` : ''}
        </div>
      </div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:8px">${appTilesHtml}</div>
    </div>

    <div id="gw_bank_box" style="display:none;background:var(--well);border:1px solid var(--brass);border-radius:8px;padding:12px;margin-bottom:12px;font-size:12.5px">
      ${order.vpa2 ? `<div style="margin-bottom:8px"><b>${tr('Backup Merchant UPI ID','ప్రత్యామ్నాయ UPI ID')}:</b> <code>${esc(order.vpa2)}</code> <button type="button" class="ghost" style="padding:3px 8px;font-size:11px" onclick="copyTextSafe('${esc(order.vpa2)}',tr('Backup UPI Copied!','బ్యాకప్ UPI కాపీ అయింది!'))">${tr('Copy','కాపీ')}</button></div>` : ''}
      ${order.bankInfo ? `<div style="display:grid;gap:4px">
        <div><b>${tr('Bank Transfer (Zero UPI Limit — IMPS / NEFT)','బ్యాంకు ట్రాన్స్‌ఫర్ (UPI పరిమితి లేదు — IMPS/NEFT)')}:</b></div>
        <div>${tr('Bank','బ్యాంకు')}: <b>${esc(order.bankInfo.bankName || '-')}</b> · ${tr('Holder','పేరు')}: <b>${esc(order.bankInfo.bankHolder)}</b></div>
        <div>${tr('A/C No','ఖాతా నం.')}: <code>${esc(order.bankInfo.bankAcc)}</code> <button type="button" class="ghost" style="padding:2px 8px;font-size:11px" onclick="copyTextSafe('${esc(order.bankInfo.bankAcc)}',tr('Account No Copied!','ఖాతా నంబర్ కాపీ అయింది!'))">${tr('Copy','కాపీ')}</button> · ${tr('IFSC','IFSC')}: <code>${esc(order.bankInfo.bankIfsc)}</code> <button type="button" class="ghost" style="padding:2px 8px;font-size:11px" onclick="copyTextSafe('${esc(order.bankInfo.bankIfsc)}',tr('IFSC Copied!','IFSC కాపీ అయింది!'))">${tr('Copy','కాపీ')}</button></div>
        <div class="mute" style="font-size:11.5px">${tr('Transfer exact amount','ఖచ్చితమైన మొత్తం పంపండి')}: <b style="color:var(--brass)">${inr(reqAmt)}</b></div>
      </div>` : ''}
    </div>

    <div id="gw_scanner_box" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px;align-items:center;background:var(--well);border:1px solid var(--line);border-radius:8px;padding:12px;margin-bottom:12px">
      <div id="gw_qr_box" style="text-align:center">${qrSvg || `<img src="https://api.qrserver.com/v1/create-qr-code/?size=170x170&data=${encodeURIComponent(order.upiLinks.manualQr || order.upiLinks.generic)}" width="170" height="170" alt="GangayaPay UPI QR">`}</div>
      <div style="display:grid;gap:8px;font-size:12.5px">
        <div><b>${tr('Merchant UPI ID','వ్యాపార UPI ID')}:</b><br><code>${esc(order.vpa)}</code></div>
        <div class="row" style="gap:6px;flex-wrap:wrap">
          <a id="gw_launch_lnk" class="btn gold" href="${esc(order.upiLinks.phonepe || order.upiLinks.manualQr || order.upiLinks.generic)}" style="flex:1;min-width:120px;text-align:center">${tr('Launch UPI App','యాప్ తెరువు')} →</a>
          <button type="button" id="gw_copy_vpa_btn" class="ghost" onclick="copyTextSafe('${esc(order.vpa)}',tr('UPI ID Copied!','UPI ID కాపీ అయింది!'))">${tr('Copy VPA','కాపీ VPA')}</button>
          <button type="button" id="gw_copy_amt_btn" class="ghost" onclick="copyTextSafe('${esc(String(Math.round(Number(order.amt || 0))))}',tr('Exact Amount Copied!','సరియైన మొత్తం కాపీ అయింది!'))">${tr('Copy ₹','మొత్తం కాపీ')}</button>
        </div>
        <button type="button" id="gw_notify_paid_btn" class="gold" onclick="requestGatewayAdminConfirm('${esc(order.orderId)}')" style="font-size:12.5px;padding:9px 10px">✓ ${tr('I Completed Payment · Notify Admin to Confirm','నేను చెల్లించాను · అడ్మిన్ నిర్ధారణ కోరు')}</button>
        <button type="button" id="gw_verify_btn" class="ghost" onclick="checkGatewayStatus('${esc(order.orderId)}',{manual:true})" style="font-size:12px;padding:7px 10px">${tr('Check Live Payment Status','లైవ్ చెల్లింపు స్టేటస్ చూడు')}</button>
        <div id="gw_live_status" class="mute" style="font-size:11.5px;line-height:1.45">${tr('Scan this clean No-Limit VPA QR (zero bank intent cap) & enter exact amount, or tap "Exact Amt QR" / "Copy VPA", then tap "I Completed Payment".','బ్యాంక్ లిమిట్ లేకుండా ఈ QR స్కాన్ చేసి ఖచ్చితమైన మొత్తం వేయండి, లేదా "Copy VPA" తో చెల్లించి పైన ఉన్న బటన్ నొక్కండి.')}</div>
      </div>
    </div>

    <div class="row" style="margin-top:12px">
      <button type="button" class="ghost grow" onclick="closeM()">${tr('Close Checkout','చెక్‌అవుట్ మూసివేయి')}</button>
    </div>
  `);
  window._gwQrMode = order.usesMerchantMc ? 'prefill' : 'manual';
  switchGatewayQrMode(window._gwQrMode, { silent: true });
  const launchEl = $('#gw_launch_lnk');
  if (launchEl && typeof launchEl.addEventListener === 'function') {
    launchEl.addEventListener('click', () => {
      if (!_gwExpired) _gwAppLaunched = true;
    });
  }
  startGatewayTimer(order.expiresAt);
  startGatewayStatusPoller(order.orderId);
}

function switchGatewayQrMode(mode, opts) {
  if (_gwExpired || !_gwOrder) return;
  const silent = Boolean(opts && opts.silent);
  window._gwQrMode = mode || 'manual';
  document.querySelectorAll('[data-gw-mode]').forEach((b) => {
    b.className = b.dataset.gwMode === mode ? 'pill on' : 'pill';
  });
  const qrBox = $('#gw_qr_box');
  const bankBox = $('#gw_bank_box');
  if (mode === 'bank') {
    if (bankBox && bankBox.style) bankBox.style.display = 'block';
    return;
  }
  if (bankBox && bankBox.style) bankBox.style.display = 'none';
  const links = _gwOrder.upiLinks || {};
  const uri = mode === 'manual' ? (links.manualQr || links.generic) : links.generic;
  if (qrBox && uri) {
    const svg = buildQrSvg(uri, 175);
    qrBox.innerHTML = svg || `<img src="https://api.qrserver.com/v1/create-qr-code/?size=170x170&data=${encodeURIComponent(uri)}" width="170" height="170" alt="GangayaPay UPI QR">`;
  }
  const lnk = $('#gw_launch_lnk');
  if (lnk && uri) {
    const curHref = (typeof lnk.getAttribute === 'function' ? lnk.getAttribute('href') : lnk.href) || '';
    const scheme = curHref.includes('://') ? curHref.split('?')[0] : '';
    const uriQs = String(uri).split('?')[1] || '';
    if (typeof lnk.setAttribute === 'function') lnk.setAttribute('href', (scheme && uriQs) ? `${scheme}?${uriQs}` : uri);
  }
  if (!silent && mode === 'manual') {
    toast(tr(`No-Limit Scan QR active: Enter exact ${inr(_gwOrder.amt)} in your UPI app (bypasses bank P2P caps)`, `UPI యాప్‌లో ఖచ్చితంగా ${inr(_gwOrder.amt)} నమోదు చేసి చెల్లించండి`));
  }
}

function selectGatewayApp(appName, deepUri) {
  if (_gwExpired) return;
  _gwSelectedApp = appName;
  document.querySelectorAll('[data-gw-app]').forEach((btn) => {
    const active = btn.dataset.gwApp === appName;
    btn.style.borderColor = active ? 'var(--brass)' : 'var(--line)';
    btn.style.background = active ? 'rgba(229,9,20,0.10)' : 'var(--well)';
  });
  let finalUri = deepUri;
  const activeMode = window._gwQrMode || (_gwOrder && !_gwOrder.usesMerchantMc ? 'manual' : 'prefill');
  if (activeMode === 'manual' && deepUri && _gwOrder && _gwOrder.upiLinks && _gwOrder.upiLinks.manualQr) {
    const schemePrefix = String(deepUri).split('?')[0];
    const manualQs = String(_gwOrder.upiLinks.manualQr).split('?')[1] || '';
    if (schemePrefix && manualQs) finalUri = `${schemePrefix}?${manualQs}`;
  }
  const lnk = $('#gw_launch_lnk');
  if (lnk && finalUri) {
    lnk.setAttribute('href', finalUri);
    lnk.textContent = `${tr('Pay with','యాప్‌తో చెల్లించు')} ${appName} →`;
  }
  toast(`${tr('Selected UPI App','ఎంచుకున్న యాప్')}: ${appName}`);
}

function renderGatewaySuccessModal(res) {
  const r = res || _lastGwSuccess;
  if (!r || (!r[_GW_VERIFIED_SYM] && !_isTestMode)) return;
  openM(`
    <div style="text-align:center;padding:8px 0 12px;border-bottom:2px solid var(--ok)">
      <div style="width:58px;height:58px;border-radius:50%;background:rgba(70,211,105,0.16);border:2px solid var(--ok);color:var(--ok);font-size:30px;font-weight:900;display:inline-flex;align-items:center;justify-content:center;margin-bottom:8px">✓</div>
      <div style="font-size:11px;font-weight:800;letter-spacing:1.2px;color:var(--ok);text-transform:uppercase">${tr('PAYMENT VERIFIED & CREDITED','చెల్లింపు ధృవీకరించబడింది & జమ అయింది')}</div>
      <h2 style="margin:4px 0">${inr(r.amt)} ${tr('Settled Successfully','విజయవంతంగా పూర్తయింది')}</h2>
      <span class="chip ok">#${esc(r.submissionReceiptNo)}</span>
    </div>
    <div style="background:var(--well);border:1px solid var(--line);border-radius:8px;padding:12px;margin:14px 0;font-size:13px">
      ${[
        [tr('Official Receipt No.','అధికారిక రసీదు నం.'), r.submissionReceiptNo],
        [tr('Gateway Order ID','ఆర్డర్ ఐడీ'), r.orderId],
        [tr('UPI App Selected','UPI యాప్'), r.gatewayApp],
        [tr('Settlement Verification','చెల్లింపు నిర్ధారణ'), r.utr ? `${tr('Verified Ref','నిర్ధారిత రిఫరెన్స్')}: ${r.utr}` : tr('Verified Bank/PSP Settlement ✓','బ్యాంకు / PSP ద్వారా నిర్ధారించబడింది ✓')],
        [tr('Paid To Merchant VPA','చెల్లించిన UPI ID'), r.vpa],
        [tr('Borrower Name & Phone','పేరు & ఫోన్'), `${r.memberName || '-'} · ${r.phone || '-'}`],
        [tr('Balance After Payment','చెల్లింపు తర్వాత బకాయి'), inr(r.estimatedDueAfter || 0)],
        [tr('Admin Notification','అడ్మిన్ నిర్ధారణ'), tr('Official Receipt Synced with Admin Ledger ✓','అడ్మిన్ లెడ్జర్‌తో రసీదు సింక్ అయింది ✓')]
      ].map(x => `<div class="item"><span class="mute">${esc(x[0])}</span><b>${esc(x[1])}</b></div>`).join('')}
    </div>
    <div class="row">
      <button type="button" class="ghost" onclick="printGatewayReceipt()">${tr('Download / Print Receipt (PDF)','రసీదు ప్రింట్ / PDF')}</button>
      <button type="button" class="gold grow" onclick="closeM()">${tr('Done · Back to My Khata ✓','పూర్తయింది · నా ఖాతాకు వెళ్లు ✓')}</button>
    </div>
  `);
}

function printGatewayReceipt() {
  const r = _lastGwSuccess;
  if (!r || (!r[_GW_VERIFIED_SYM] && !_isTestMode)) return toast(tr('No verified gateway receipt', 'ధృవీకరించబడిన గేట్‌వే రసీదు లేదు'));
  const payRef = encodeURIComponent(r.orderId || r.submissionReceiptNo || '');
  const html = `
    <div style="border:2px solid #16a34a;border-radius:8px;padding:22px;max-width:620px;margin:0 auto;background:#FFF;color:#111">
      <div style="display:flex;justify-content:space-between;align-items:center;border-bottom:2px solid #E50914;padding-bottom:10px">
        <div><b style="font-size:20px;color:#E50914">GANGAYAPAY</b><div style="font-size:11px;color:#555">${esc(r.firm || 'Gangaya Finance')} · Direct Merchant Receipt</div></div>
        <div style="text-align:right"><b style="color:#16a34a">VERIFIED ✓</b><div style="font-size:12px">#${esc(r.submissionReceiptNo)}</div></div>
      </div>
      <div style="margin:14px 0;font-size:13.5px;display:grid;gap:6px">
        <div><b>Borrower:</b> ${esc(r.memberName)} (${esc(r.phone)})</div>
        <div><b>Amount Paid:</b> ${inr(r.amt)} via ${esc(r.gatewayApp)}</div>
        <div><b>Gateway Order ID:</b> ${esc(r.orderId)}</div>
        ${r.utr ? `<div><b>Bank Reference:</b> ${esc(r.utr)}</div>` : ''}
        <div><b>Merchant UPI VPA:</b> ${esc(r.vpa)}</div>
        <div><b>Date (IST):</b> ${esc(r.d)}</div>
        <div><b>Admin Ledger Sync:</b> Verified & Credited to Live Ledger ✓</div>
      </div>
      <div style="display:flex;justify-content:space-between;align-items:flex-end;flex-wrap:wrap;gap:12px;margin-top:16px;padding-top:12px;border-top:1px dashed #cccccc">
        ${buildDocQrFooterHtml('vd-pay-' + payRef, 'Scan QR for Live Gateway Payment & Balance', 'తాజా చెల్లింపు & నిల్వ వివరాలకు స్కాన్ చేయండి', r.submissionReceiptNo || r.orderId)}
        <div class="seal-box"><div style="font-size:10px;font-weight:800;letter-spacing:1px;color:#E50914">GANGAYA FINANCE</div><div style="font-size:12px;font-weight:800;color:#16a34a;margin:4px 0">PAYMENT VERIFIED</div><div style="font-size:9px;color:#525252">Live Ledger Sync</div></div>
      </div>
    </div>`;
  printIsolatedDoc(`GangayaPay-${r.submissionReceiptNo}`, html);
}

if (typeof window !== 'undefined' && typeof isAdminUrlPath === 'function' && isAdminUrlPath() && !_isTestMode) {
  Promise.allSettled([checkAdminIpGate(false), loadServerDB(false)]);
} else {
  loadServerDB(false);
}
if (typeof window !== 'undefined' && !_isTestMode) {
  const _prefetchModules = () => {
    if (typeof U !== 'undefined' && (U.role === 'a' || U.role === 'f' || U.role === 'c')) {
      loadAiAssistantModule();
    }
  };
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(_prefetchModules, { timeout: 2500 });
  } else {
    setTimeout(_prefetchModules, 1400);
  }
}
setInterval(()=>{if(typeof fetch==='function'&&typeof document!=='undefined'&&!document.hidden&&typeof U!=='undefined'&&(U.role==='a'||U.role==='f'||U.role==='c'))loadServerDB(false);},240000);
if(typeof document!=='undefined'&&document.addEventListener){document.addEventListener('visibilitychange',()=>{if(!document.hidden&&typeof U!=='undefined'&&(U.role==='a'||U.role==='f'||U.role==='c')&&window.appNet&&(Date.now()-(window.appNet.lastSyncAt||0)>=90000))loadServerDB(false);});}

// Seal only explicit safe UI handlers onto global namespace; keep S, U, setU, tab, _staffToken completely private
const _uiExports = {
  $, esc, tr, inr, getUpiId, safeMediaUrl,
  acceptCookieConsent, addCustomField, addMM, addVM, adjustPayBoost, appP, appeal,
  applyBroadcastTemplate, applyFromHomeCalc, applyL, approveApplicationLocal, approvePNote,
  apv, apvM, archM, askExistingApplicants, askKhataAiStream, autoCalcPNoteWeekly, blockPhonePrompt,
  buildDocQrFooterHtml, buildDocVerifyUrl, bugR, bugReopen, bugS, buildQrSvg, bulkSendReminders, cLogin, calcAppPreview, calcDynamicLoanOfferClient, calcNewLoanPreview,
  calcRepayPreview, cancelReq, cGoogleLogin, checkAdminIpGate, checkCustomerPhone, checkGatewayStatus, clearBootLoginCache, closeDepositClient,
  clearKycSigPad, closeAdminNoticeAdmin, closeFieldRequestAdmin, closeM, compressProofImage, confirmBlockDevice, confirmGatewayOrderAdmin, confirmRequestSignDocs, consumeEmailPortalToken, copyRem, copyTextSafe,
  debounceInput, deleteAnnouncement, deleteCustomField, deleteSavedPNote, disb, dismissOfflineMode, dlP,
  downloadBackup, downloadQrCard, draw, duplicateSavedPNote, editLoanM, editMM,
  enablePhoneNotifications, executeCloseDeposit, exportPassbookCSV, exportPortfolioCSV, fillNoticerySample, finishIntro, focusLoginPhone,
  go, goHomeClean, hardRefreshApp, histM, isInstalledNativeApp, isStaff, jumpToNextDueEp, kycM, kycM_client, kycR,
  kycReuploadPrompt, lng, loadAiAssistantModule, loadSavedPNote, lodge, manageAdminIp, manualBlockSubmit,
  markAdminNotifsSeen, markNotifsRead, markPhoneAppInstalled, markSupportSeen, mem, onVListScroll, openAboutModal, openAgreementM,
  openAmortModal, openApplicationForm, openBlockDeviceM, openChangePassM, openClientCalculatorM, openClientHelpdesk, openClientNotices, openCloseDepositM,
  openCookieModal, openCustomFieldsManager, openCustomNoticeryForm, openDepositM, openDepositProofM, openFairModal, openFeatureSpotlight, openFirebaseEmailAuthM,
  openForgotPassModal, openGatewayM, openGuarantorM, openOnSiteQrCollectM, openPNoteForMember, openPassbookM, openPhoneInstallM, openPrivacyModal,
  openQuickJumpM, openRequiredFieldsPrompt, openRestructureM, openTermsModal, openUrgencyLoanM, out, payM, pkGo, pkGo2, pkGoogleAdminLogin, previewUrgencyImgFile,
  printAgreementDoc, printDepositCertificate, printGatewayReceipt, printMonthlyTable, printNocDoc, printPassbookDoc, printPromissoryNoteById,
  printPromissoryNoteDoc, printReceiptDoc, printTrustCertificate, queueKycMediaLoad, renderAgreementKycSectionHtml, verifyDocView,
  processDpdpRequest, publishAnnouncement, readPNoteFromDom, refreshLocks, refreshLoginCaptcha,
  rejL, rejLM, rejP, rejPM, rejectApplicationLocal, rejectGatewayOrderAdmin, rejectPNoteConfirm, rejectPNotePrompt, removeSelectedAdminIps, reqL,
  requestGatewayAdminConfirm, requestPhoneIpApproval, requestSignDocsM, resendAdmin2faCode, resendCustomerLoginOtp, resetFaFilters, resetMemFilters,
  resetMemberDeviceLock, resetMemberPass, resetPNoteForm, resetRemFilters, resolveRestructureAdmin, retryCloudSync,
  revokeCustomerDevices, runAutoRemindersNow, runPaymentAgentNow, runServerBackupNow, saveEditLoan, saveEditM,
  saveEmailSettings, saveGuarantor, saveKyc, saveLateFeeConfigAdmin, saveNewM, saveNewPass, saveNewV, savePNoteRecord, savePay,
  saveSettings, saveWaitDate, scrollEpStrip, selectAllAdminIps, selectAllBroadcast, selectCalcPlan, selectGatewayApp, send,
  sendBroadcastEmails, sendCustomerActivationEmail, sendEveningReportNow, sendMonthlyReportNow,
  sendRem, sendTestAdminEmail, setA, setAppStatusAdmin, setCollectorPasskey, setHomePlanCat, setListPage, setMemVillage,
  setPNoteActionPreset, setPayStep, setRemFilter, setRemVillage, setSearchQ, settleDepositPayoutAdmin, shareDueSummary,
  shareR, showR, showDepositClosedPayoutModal, submitAdmin2faCode, submitAdminNoticeAck, submitApplicationForm, submitClientDeposit, submitClientRestructure, submitCreateFieldRequestAdmin, submitCustomerLoginOtp, submitDepositProofClient,
  submitDirectAdminNoticeAdmin, submitDpdpRequest, submitFirebaseEmailAuth, submitForgotPass, submitPendingFieldRequest, submitReplacementLinkRequest, submitResetTokenPassword, submitUrgencyLoan, switchCollectorView,
  switchGatewayQrMode, switchPNoteTermMode, syncOfflinePaymentQueue, thm, toast, toggleA11y, toggleAdmin2faSetting, toggleAdminDemoPortal, toggleAnnouncement,
  toggleBroadcastField, toggleBroadcastMember, toggleCustomField, toggleCustomerDeviceLock, toggleCustomerOtpSetting,
  toggleEpView, toggleFaq, toggleFcPayoutMode, togglePNoteSelectAndRedraw, toggleShowAllList, triggerPwaInstall, unblockDevice, unblockPhone,
  unlockAllDevices, unlockDevice, updateCalcValues, updateClientCalcM, updateClientLoanPreview, updatePNoteLive,
  updatePayPreview, updateQrPreview, updateUrgencyPreview, verifyBackupRestoreNow, verifyDepositProofAdmin, viewCustomerDetailsM, viewDepositClosureDetails, viewDepositProof, viewP, viewUrgencyProof, waitM, withBtnBusy
};
for (const _k of Object.keys(_uiExports)) {
  if (_isTestMode) {
    global[_k] = _uiExports[_k];
  } else {
    try {
      Object.defineProperty(global, _k, { value: _uiExports[_k], writable: false, configurable: false });
    } catch (e) {
      global[_k] = _uiExports[_k];
    }
  }
}
if (_isTestMode) {
  global.__GF_TEST_HOOK__({
    get S() { return S; },
    set S(v) { S = v; },
    get U() { return U; },
    set U(v) { U = v; },
    get tab() { return tab; },
    set tab(v) { tab = v; },
    staff, client, passkey, login, openApplicationForm, mergeUnique, dedupeApplicationsClient, updateRobotsMeta, writeBootLoginCache, mem, draw,
    isInstalledNativeApp, setU, getCustomerToken, setCustomerToken, buildDocQrFooterHtml, buildDocVerifyUrl, renderAgreementKycSectionHtml, verifyDocView, verifyView, verifyDepositCertView,
    renderGatewaySuccessModal, expireGatewayCheckout, maybeOpenMandatoryPrompts, openPendingFieldRequestModal, openPendingAdminNoticeModal, renderLinkExpiryView
  });
}

draw();
})(typeof globalThis !== 'undefined' ? globalThis : window);
