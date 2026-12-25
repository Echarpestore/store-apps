/* ============================================================
   🏢 Office 2 — v1 — واجهة المالك من الصفر (قرار المالك 10-10)
   ------------------------------------------------------------
   5 شاشات: اليوم · الموظفين (+ ملف الموظف) · الموافقات · الفلوس · المزيد
   نفس البيانات ونفس المحركات (sales/time-bank.js) — من غير أي تغيير في Office القديم.
   · كل الاستعلامات بحقل واحد (قاعدة الريبو) ونافذة زمنية محدودة.
   · التوقيت القاهرة دايمًا (المالك ممكن يكون بره مصر).
   ============================================================ */
(function(){
'use strict';
const CFG = { apiKey:"AIzaSyCa6Qho3IKoKE_jCNHYuFX6rtaV88jekQs", authDomain:"customer-feedback-8ac1d.firebaseapp.com", projectId:"customer-feedback-8ac1d", storageBucket:"customer-feedback-8ac1d.firebasestorage.app", messagingSenderId:"408860081491", appId:"1:408860081491:web:c5fa8b8e757c13196375a6" };
const app = firebase.apps.length ? firebase.app() : firebase.initializeApp(CFG);
const auth = firebase.auth(app); const db = firebase.firestore(app);
/* v28: كاش الجهاز بيتفتح **بعد** ما الدخول يتأكد (كان بيزاحمه على نفس التخزين)، ولو التخزين متعلّق (O2_NOIDB) بنشتغل من غيره */
let _dbReady = false;
function openCache(){ if(_dbReady) return; _dbReady = true; try{ db.settings({ cacheSizeBytes: 60*1024*1024, merge:true }); if(!window.O2_NOIDB) db.enablePersistence({ synchronizeTabs:true }).catch(()=>{}); }catch(e){} }
function mirrorAuth(user){ try{ if(user && user.email && user.toJSON) localStorage.setItem('o2_auth_mirror', JSON.stringify(user.toJSON())); }catch(e){} }
const GATE_DOC = 'office_gate', SESS_KEY = 'office2_gate_sess', SESS_HOURS = 10;
const DAY = 86400000; const WINDOW_DAYS = 45; const PAY_WINDOW_DAYS = 75;   // v17: الحضور/الإجازات/الرصيد لازم يغطوا الشهر اللي فات كله — وإلا مرتب الشهر اللي فات بيطلع فيه غياب وهمي
const GLOW = ['Glow'];

/* ---------- 🕒 القاهرة ---------- */
const _fmt = new Intl.DateTimeFormat('en-GB', { timeZone:'Africa/Cairo', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', second:'2-digit', hour12:false });
function caiParts(ms){ const o = {}; _fmt.formatToParts(new Date(ms)).forEach(p=>{ o[p.type] = p.value; }); return { y:+o.year, m:+o.month, d:+o.day, h:+o.hour % 24, mi:+o.minute }; }
function caiKey(ms){ const p = caiParts(ms); return p.y + '-' + String(p.m).padStart(2,'0') + '-' + String(p.d).padStart(2,'0'); }
function caiOffsetMs(ms){ const p = caiParts(ms); return Date.UTC(p.y, p.m-1, p.d, p.h, p.mi, 0) - Math.floor(ms/60000)*60000; }
function caiStamp(y, m, d, h, mi){ const guess = Date.UTC(y, m-1, d, h||0, mi||0); return guess - caiOffsetMs(guess); }
function caiDayStart(ms){ const p = caiParts(ms); return caiStamp(p.y, p.m, p.d, 0, 0); }
/* 🕕 v15 — يوم الشغل (نفس الكاشير بالظبط): اليوم بيبدأ الساعة الفاصلة (pos_test_settings/day_cfg.startHour، الافتراضي 6ص)
   مش نص الليل. قبل كده Office كان بيقسم على نص الليل والكاشير/تقفيل اليوم على 6ص → فواتير بعد 12 بتروح ليوم غلط
   وأرقام Office مبتطابقش التقفيل. كل شاشات المبيعات هنا بتستخدم biz* — والحضور لسه على اليوم العادي. */
let BIZ_HOUR = 6;
function bizDayStart(ms){ return caiDayStart(ms - BIZ_HOUR*3600000) + BIZ_HOUR*3600000; }
function bizKey(ms){ return caiKey(ms - BIZ_HOUR*3600000); }
function bizRange(dayKey){ const a = String(dayKey).split('-').map(Number); const from = caiStamp(a[0],a[1],a[2],BIZ_HOUR,0); return { from, to: from + DAY - 1 }; }
function caiMonthRange(ms){ const p = caiParts(ms); const last = new Date(Date.UTC(p.y, p.m, 0)).getUTCDate(); return { start: caiStamp(p.y,p.m,1,0,0), end: caiStamp(p.y,p.m,last,23,59) + 59999, y:p.y, m:p.m, days:last }; }
function hm(ms){ if(!ms) return '—'; const p = caiParts(ms); return String(p.h).padStart(2,'0') + ':' + String(p.mi).padStart(2,'0'); }
const AR_DAYS = ['الأحد','الإثنين','الثلاثاء','الأربعاء','الخميس','الجمعة','السبت'];
function dayName(ms){ return AR_DAYS[new Date(caiDayStart(ms) + 12*3600000).getUTCDay()]; }
function caiDow(ms){ return new Date(caiDayStart(ms) + 12*3600000).getUTCDay(); }
function esc(s){ return String(s==null?'':s).replace(/[&<>"]/g, c=>({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;' }[c])); }
function n0(v){ return Math.round(Number(v)||0).toLocaleString('en-US'); }
function hm2min(x){ const a = String(x||'').split(':').map(Number); return (a[0]||0)*60 + (a[1]||0); }

/* ---------- 🔐 البوابة ---------- */
async function sha(code){ const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('echarpe-office:' + String(code||''))); return Array.from(new Uint8Array(buf)).map(b=>b.toString(16).padStart(2,'0')).join(''); }
let gateHash = null;
function sessOk(){ try{ const o = JSON.parse(sessionStorage.getItem(SESS_KEY)||'null'); return !!(o && o.exp > Date.now() && (!gateHash || o.h === gateHash)); }catch(e){ return false; } }
async function gateFlow(user){
  const g = document.getElementById('gate'), a = document.getElementById('app');
  /* 🔐 حساب موظف بس (إيميل وباسورد). تطبيق العميلات على نفس الدومين وبيدخل بحساب عميلة/مجهول —
     ونفس المتصفح بيشارك الدخول، فـOffice كان بيفتح بحساب العميلة وكل كتابة ترجع permission-denied. */
  const staff = !!(user && user.email && (user.providerData || []).some(p => p && p.providerId === 'password'));
  const wait = document.getElementById('gateWait'); if(wait) wait.style.display = 'none';
  if(!staff){ g.style.display = ''; a.style.display = 'none'; document.getElementById('gateLogin').style.display = ''; document.getElementById('gateCode').style.display = 'none'; return; }
  /* ⚡ v13: بصمة كود المالك متخزنة على الجهاز — البوابة بتقرر فورًا من غير ما تستنى Firestore، وبتتحدّث في الخلفية */
  let cached = null; try{ cached = localStorage.getItem('office_gate_hash_v1'); }catch(e){}
  const fresh = db.collection('pos_test_settings').doc(GATE_DOC).get().then(d=> (d.exists && d.data().hash) || null, ()=> undefined);
  if(cached != null && cached !== ''){ gateHash = cached === '-' ? null : cached;
    fresh.then(h=>{ if(h === undefined) return; try{ localStorage.setItem('office_gate_hash_v1', h || '-'); }catch(e){} if((h||null) !== gateHash){ gateHash = h || null; if(booted && gateHash && !sessOk()) location.reload(); } }); }
  else { const h = await fresh; gateHash = h === undefined ? null : h; if(h !== undefined){ try{ localStorage.setItem('office_gate_hash_v1', h || '-'); }catch(e){} } }
  if(!gateHash || sessOk()){ g.style.display = 'none'; a.style.display = ''; boot(); return; }
  document.getElementById('gateLogin').style.display = 'none'; document.getElementById('gateCode').style.display = '';
  const rec = bioRec(); const bb = document.getElementById('gBio');
  if(bb) bb.style.display = (rec && bioSupported()) ? '' : 'none';
  if(!(rec && bioSupported())) setTimeout(()=>{ try{ document.getElementById('gCode').focus(); }catch(e){} }, 100);
  // 👆 v13: البصمة / Face ID بتتطلب لوحدها أول ما الشاشة تفتح — لو المتصفح رفض من غير لمسة، الزرار موجود
  else if(!gateFlow._autoBio){ gateFlow._autoBio = true; setTimeout(()=> bioUnlock(true), 150); }
}
/* ---------- 👆 الفتح بالبصمة / Face ID (WebAuthn — بصمة الجهاز نفسه) ----------
   نفس مفتاح Office القديم (office_bio_cred) على نفس الدومين — اللي ربط بصمته في القديم بتشتغل هنا على طول.
   البصمة بديل لكود المالك بس — حساب Firebase لسه مطلوب. ولو الكود اتغيّر، البصمة بتبطل لوحدها. ومربوطة بالجهاز ده بس. */
const BIO_KEY = 'office_bio_cred';
function bioSupported(){ return !!(window.PublicKeyCredential && navigator.credentials && navigator.credentials.create && navigator.credentials.get); }
function bioRec(){ let r = null; try{ r = JSON.parse(localStorage.getItem(BIO_KEY) || 'null'); }catch(e){} if(r && r.h && gateHash && r.h !== gateHash){ try{ localStorage.removeItem(BIO_KEY); }catch(e){} return null; } return (r && r.id) ? r : null; }
function b64u(buf){ return btoa(String.fromCharCode.apply(null, new Uint8Array(buf))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,''); }
function unb64u(str){ const s = String(str).replace(/-/g,'+').replace(/_/g,'/'); const bin = atob(s + '==='.slice((s.length + 3) % 4)); const out = new Uint8Array(bin.length); for(let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out.buffer; }
async function bioUnlock(auto){
  if(auto === true && document.visibilityState === 'hidden') return;
  const err = document.getElementById('gateErr'); err.textContent = ''; const rec = bioRec(); if(!rec || !bioSupported()) return;
  try{
    const asr = await navigator.credentials.get({ publicKey: { challenge: crypto.getRandomValues(new Uint8Array(32)), allowCredentials: [{ type:'public-key', id: unb64u(rec.id), transports:['internal'] }], userVerification: 'required', timeout: 60000 } });
    if(!asr) throw new Error('cancel');
    try{ sessionStorage.setItem(SESS_KEY, JSON.stringify({ h: gateHash, exp: Date.now() + SESS_HOURS*3600000 })); }catch(e){}
    gateFlow(auth.currentUser);
  }catch(e){ if(auto === true) return; err.textContent = (e && e.name === 'NotAllowedError') ? 'اتلغت — جرّب تاني أو اكتب الكود' : 'البصمة مافتحتش — اكتب الكود'; }
}
async function bioEnroll(){
  if(!bioSupported()){ toast('الجهاز/المتصفح ده مش بيدعم البصمة'); return; }
  if(!gateHash){ toast('مفيش كود مالك متسجل — مش محتاج بصمة'); return; }
  try{
    const cred = await navigator.credentials.create({ publicKey: { challenge: crypto.getRandomValues(new Uint8Array(32)), rp: { name: 'echarpe office' }, user: { id: crypto.getRandomValues(new Uint8Array(16)), name: 'office', displayName: 'echarpe office' }, pubKeyCredParams: [{ type:'public-key', alg:-7 }, { type:'public-key', alg:-257 }], authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' }, timeout: 60000, attestation: 'none' } });
    if(!cred || !cred.rawId) return;
    localStorage.setItem(BIO_KEY, JSON.stringify({ id: b64u(cred.rawId), h: gateHash, at: Date.now() }));
    toast('اتفعّل 👆 — المرة الجاية افتح بالبصمة / Face ID'); render();
  }catch(e){ toast('ماتفعّلش: ' + ((e && (e.name || e.message)) || '')); }
}
function bioForget(){ if(!confirm('تشيل الدخول بالبصمة من الجهاز ده؟')) return; try{ localStorage.removeItem(BIO_KEY); }catch(e){} toast('اتشالت'); render(); }
document.getElementById('gBio') && (document.getElementById('gBio').onclick = bioUnlock);
document.getElementById('gLogin').onclick = async ()=>{
  const em = document.getElementById('gEmail').value.trim(), pw = document.getElementById('gPass').value; const err = document.getElementById('gateErr'); err.textContent = '';
  if(!em || !pw){ err.textContent = 'اكتب الإيميل والباسورد'; return; }
  try{ await auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL); await auth.signInWithEmailAndPassword(em, pw); document.getElementById('gPass').value = ''; }catch(e){ err.textContent = 'دخول غلط: ' + (e.code||''); }
};
document.getElementById('gCodeBtn').onclick = async ()=>{
  const h = await sha(document.getElementById('gCode').value.trim()); const err = document.getElementById('gateErr');
  if(h !== gateHash){ err.textContent = 'الكود غلط'; return; }
  try{ sessionStorage.setItem(SESS_KEY, JSON.stringify({ h, exp: Date.now() + SESS_HOURS*3600000 })); }catch(e){}
  document.getElementById('gCode').value = ''; gateFlow(auth.currentUser);
};
document.getElementById('gCode').addEventListener('keydown', e=>{ if(e.key==='Enter') document.getElementById('gCodeBtn').click(); });
document.getElementById('gPass').addEventListener('keydown', e=>{ if(e.key==='Enter') document.getElementById('gLogin').click(); });
try{ document.getElementById('gEmail').value = localStorage.getItem('office_email') || ''; }catch(e){}
auth.onAuthStateChanged(u=>{ openCache(); mirrorAuth(u); try{ if(u && u.email) localStorage.setItem('office_email', u.email); }catch(e){} gateFlow(u); });

/* ---------- 📦 البيانات ---------- */
const D = { employees:[], shifts:[], breaks:[], points:[], ratings:[], leaves:[], bonus:[], sales:[], salesReady:{ ms:false, srv:false }, salesErr:'', settings:{}, credits:[], staffOrders:[], advances:[], deductions:[], salaryPays:[], commPays:[], expenses:[], advCfg:{} };
let booted = false, screenName = 'today', screenArg = null; const unsub = [];
function salesCfg(branch){ const s = D.settings[branch] || D.settings[Object.keys(D.settings)[0]] || {}; return s; }
function timeCfg(branch){ return Object.assign({}, (salesCfg(branch).timeCfg)||{}); }
function shiftDefs(branch){ return ((salesCfg(branch).compliance||{}).shifts) || {}; }
function brandOf(branch){ return GLOW.includes(branch) ? 'glow' : 'echarpe'; }
function branches(){ return [...new Set(D.employees.map(e=>e.branch).concat(D.sales.map(s=>s.branch)).filter(b=> b && b !== 'الإدارة'))].sort(); }
function activeEmps(){ return D.employees.filter(e=> e && !e.deletedAt && e.active !== false); }
function empById(id){ return D.employees.find(e=> e.id===id); }
function isSetup(e){ const d = shiftDefs(e.branch)[e.shift]; return !!(d && d.noBonus) || e.shift === 'setup'; }
/* 📱 v23 — صور الحضور/البريك (base64) مبتتعرضش في Office، وكانت بتقعد شهور في ذاكرة الموبايل وتعلّقه */
function dropPhotos(x){ ['clockInPhoto','clockOutPhoto','startPhoto','endPhoto'].forEach(k=>{ if(k in x) delete x[k]; }); return x; }
/* ============================================================
   ⚡ v25 (24-12 — «كل الوقت ده ولسه بيحمّل ومش واضح إنه بيحمّل»)
   السبب: Firestore بيبعت كل المستمعين على خط واحد بالترتيب، وكنا بنطلب 75 يوم حضور **بصورهم** (عشرات الميجا) قبل
   الفواتير — فمبيعات النهاردة واقفة وراهم. وكاش الجهاز (60 ميجا) بيتملي صور فكل فتحة بتحمّل من الأول. وأول رد من
   كاش الجهاز كان بيتعرض كأنه الحقيقة («0» والنقطة خضرا).
   دلوقتي: (1) مبيعات النهاردة ومين موجود الأول · (2) التاريخ بيتجاب من غير الصور (REST بحقول محددة) ومحفوظ على
   الجهاز فبيظهر فورًا · (3) مفيش رقم بيتعرض كنهائي قبل ما السيرفر يرد، ونسبة التحميل باينة.
   ============================================================ */
const LD = { need:{}, done:{}, srvAt:0, t0:0 };
function ldNeed(k){ LD.need[k] = 1; } function ldOk(k){ LD.srvAt = Date.now(); if(LD.need[k] && !LD.done[k]){ LD.done[k] = 1; paintLoad(); render(); } }
function ldPct(){ const n = Object.keys(LD.need).length; return n ? Math.round(Object.keys(LD.done).length / n * 100) : 100; }
function paintLoad(){
  const p = ldPct(), bar = document.getElementById('ldBar'); if(bar){ bar.style.display = p < 100 ? 'block' : 'none'; bar.firstElementChild.style.width = Math.max(6, p) + '%'; }
  const t = document.getElementById('ldTxt'); if(t){ const slow = p < 100 && Date.now() - LD.t0 > 20000; t.className = p < 100 ? 'on' : ''; t.textContent = p < 100 ? (navigator.onLine === false ? '📴 مفيش نت — دي آخر أرقام محفوظة' : slow ? '🐢 النت بطيء — بيحمّل ' + p + '%' : '⏳ بيحدّث البيانات ' + p + '%') : (LD.srvAt ? '✅ آخر تحديث ' + hm(LD.srvAt) : ''); }
  const d = document.getElementById('syncDot'); if(d && d.className.indexOf('off') < 0) d.className = 'dot ' + (p < 100 ? 'wait' : 'ok');
}
const isCache = (s)=> !!(s && s.metadata && s.metadata.fromCache);
/* مستمع بيقول الرد من الجهاز ولا من السيرفر. cb(snap, server) */
function live(q, cb, onErr){
  let had = false, srv = false;
  unsub.push(q.onSnapshot({ includeMetadataChanges:true }, s=>{ const server = !isCache(s); const same = had && typeof s.docChanges === 'function' && !s.docChanges().length; if(same && (srv || !server)) return; had = true; if(server) srv = true; cb(s, server); }, e=>{ console.warn('live', e && e.code); setSync(false); if(onErr) onErr(e); }));
}
const rowsOf = (s)=> s.docs.map(d=> dropPhotos(Object.assign({ id:d.id }, d.data())));
function watch(col, field, sinceMs, key, after){
  ldNeed(key);
  live(db.collection(col).where(field, '>=', sinceMs), (s, server)=>{ D[key] = rowsOf(s); if(server) ldOk(key); if(after) after(); render(); }, ()=> ldOk(key));
}
/* ---- التاريخ من غير صور ---- */
const SHIFT_FIELDS = ['employeeId','employeeName','branch','clockInTs','clockOutTs','shiftMinutes','stdShiftMin','scheduledStartTime','scheduledEndTime','scheduledShiftMinutes','attendanceShiftKey','attendanceShiftLabel','attendanceShiftMode',
  'lateMinutes','lateMin','latePenalized','lateExcused','lateStatus','earlyMin','earlyHours','overtimeMinutes','overtimeApprovedMin','overtimeDecision','overtimeAutoApproved','overtimeDecidedAt','overtimeDecidedBy','otRequiresApproval',
  'forgotClockOut','needsClockOutReview','autoClosed','autoClosedAt','autoClosedAt1','autoClosedProvisionalTs','bankAdjustMin','bankNote','bankEditedAt','bankAutoEnd','bankAutoReason','bankAutoAt','bankAutoBy','bankAutoFrom',
  'closedByOwner','closedFrom','closedAt','clockOutEditedAt','manual','manualAt','manualBy','manualReason','reason','voided','voidedAt','voidedBy','dayOff','noBonus','date','dateKey','ts'];
const POINT_FIELDS = ['employeeId','ts','value','branch'];
function fval(v){ if(!v) return undefined; if('integerValue' in v) return Number(v.integerValue); if('doubleValue' in v) return v.doubleValue; if('stringValue' in v) return v.stringValue; if('booleanValue' in v) return v.booleanValue; if('timestampValue' in v) return Date.parse(v.timestampValue); if('nullValue' in v) return null;
  if(v.arrayValue) return (v.arrayValue.values||[]).map(fval); if(v.mapValue){ const o = {}; Object.keys(v.mapValue.fields||{}).forEach(k=>{ o[k] = fval(v.mapValue.fields[k]); }); return o; } return undefined; }
async function fetchRange(col, field, from, to, fields){
  const usr = auth.currentUser;
  if(usr && typeof usr.getIdToken === 'function'){
    const f = (op, v)=> ({ fieldFilter:{ field:{ fieldPath:field }, op, value:{ integerValue:String(Math.round(v)) } } });
    const r = await fetch('https://firestore.googleapis.com/v1/projects/' + CFG.projectId + '/databases/(default)/documents:runQuery', { method:'POST', headers:{ 'Content-Type':'application/json', Authorization:'Bearer ' + await usr.getIdToken() },
      body: JSON.stringify({ structuredQuery:{ from:[{ collectionId:col }], select:{ fields: fields.map(x=> ({ fieldPath:x })) }, where:{ compositeFilter:{ op:'AND', filters:[ f('GREATER_THAN_OR_EQUAL', from), f('LESS_THAN', to) ] } } } }) });
    if(r.ok){ const j = await r.json(); return j.filter(x=> x.document).map(x=>{ const o = { id: x.document.name.split('/').pop() }; const ff = x.document.fields || {}; Object.keys(ff).forEach(k=>{ o[k] = fval(ff[k]); }); return o; }); }
    console.warn('rest', col, r.status);
  }
  const s = await db.collection(col).where(field, '>=', from).where(field, '<', to).get(); if(isCache(s)) throw new Error('offline'); return rowsOf(s);
}
/* مخزن بسيط على الجهاز للتاريخ الخفيف */
function kv(mode, fn){ return new Promise((ok)=>{ setTimeout(()=> ok(null), 3000); try{ const r = indexedDB.open('office2_fast', 1); r.onupgradeneeded = ()=> r.result.createObjectStore('kv'); r.onerror = ()=> ok(null); r.onsuccess = ()=>{ try{ const t = r.result.transaction('kv', mode), q = fn(t.objectStore('kv')); t.oncomplete = ()=>{ ok(q && q.result); r.result.close(); }; t.onerror = t.onabort = ()=> ok(null); }catch(e){ ok(null); } }; }catch(e){ ok(null); } }); }
/* تاريخ (قبل liveFrom) + مستمع حي للجديد → D[key]. state: '' لسه · 'old' من الجهاز · 'ok' من السيرفر */
const H = {};
function hybrid(key, col, field, since, liveFrom, fields, after){
  const h = H[key] = { hist:[], live:[], state:'', liveOk:false, at:0, busy:null };
  const put = ()=>{ D[key] = h.hist.concat(h.live); if(after) after(); render(); };
  ldNeed(key + ':live'); ldNeed(key + ':hist');
  live(db.collection(col).where(field, '>=', liveFrom), (s, server)=>{ h.live = rowsOf(s); if(server){ h.liveOk = true; ldOk(key + ':live'); } put(); }, ()=> ldOk(key + ':live'));
  h.refresh = ()=> h.busy || (h.busy = (async()=>{
    try{ const rows = await fetchRange(col, field, since, liveFrom, fields); h.hist = rows; h.state = 'ok'; h.at = Date.now(); ldOk(key + ':hist'); put(); kv('readwrite', st=> st.put({ rows, at:h.at }, key)); return true; }
    catch(e){ console.warn('hist', key, e && (e.code || e.message)); clearTimeout(h.retry); h.retry = setTimeout(h.refresh, 15000); return false; } finally{ h.busy = null; } })());
  h.start = async ()=>{ const old = await kv('readonly', st=> st.get(key)); if(old && Array.isArray(old.rows) && !h.state){ h.hist = old.rows.filter(x=> x[field] >= since && x[field] < liveFrom); h.state = 'old'; put(); } return h.refresh(); };
}
const PAY_KEYS = ['settings','employees','shifts:hist','shifts:live','points:hist','points:live','ratings','leaves','bonus','credits','advances','deductions','salaryPays','commPays'];
function ready(keys){ return keys.every(k=> LD.done[k]); }
/* قبل أي صرف فلوس: التاريخ لازم يكون من السيرفر دلوقتي مش من الجهاز */
async function freshForPay(){
  if(!ready(PAY_KEYS)){ toast('⏳ البيانات لسه بتتحمّل — استنى لما يكتب «آخر تحديث»'); return false; }
  const hs = [H.shifts, H.points].filter(Boolean); if(hs.every(h=> h.state === 'ok' && h.liveOk && Date.now() - h.at < 120000)) return true;
  toast('⏳ بيتأكد من آخر الأرقام…'); const r = await Promise.all(hs.map(h=> h.refresh())); if(r.every(Boolean) && hs.every(h=> h.liveOk)) return true; toast('النت بطيء — مش هنصرف قبل ما الأرقام تتأكد'); return false;
}
function touchShift(id, patch){ D.shifts.forEach(s=>{ if(s.id === id) Object.assign(s, patch); }); }
function boot(){
  if(booted) return; booted = true; LD.t0 = Date.now();
  const now = Date.now(), since = now - WINDOW_DAYS*DAY, paySince = now - PAY_WINDOW_DAYS*DAY;
  document.querySelectorAll('#tabbar button').forEach(b=> b.onclick = ()=> go(b.dataset.s));
  document.getElementById('btnOld').onclick = ()=> go('more');
  // ① الأساسي: الموظفين + مبيعات النهاردة + مين موجود
  ldNeed('settings'); db.collection('sales_settings').get().then(s=>{ s.forEach(d=>{ D.settings[d.id] = d.data(); }); ldOk('settings'); render(); }).catch(()=> ldOk('settings'));
  ldNeed('employees'); live(db.collection('sales_employees'), (s, server)=>{ D.employees = rowsOf(s); if(server) ldOk('employees'); render(); }, ()=> ldOk('employees'));
  db.collection('pos_test_settings').doc('day_cfg').get().then(d=>{ const h = d.exists ? Number((d.data()||{}).startHour) : NaN; if(!isNaN(h) && h >= 0 && h <= 23 && h !== BIZ_HOUR){ BIZ_HOUR = h; render(); } }).catch(()=>{});
  // 💰 استعلامين (createdAt للسيرفر + createdAtMs للأوفلاين) ودمج بالمعرّف. النهاردة لوحده الأول، وبعده امبارح وقبله (للمقارنة)
  const from = caiDayStart(now) - 2*DAY, mid = bizDayStart(now), salesMap = {}; const T = (ms)=> firebase.firestore.Timestamp.fromMillis(ms);
  const sales = (which, q)=>{ ldNeed('sales:' + which); live(q, (s, server)=>{ s.docs.forEach(d=>{ salesMap[d.id] = Object.assign({ id:d.id }, d.data()); }); D.sales = Object.values(salesMap); if(server){ D.salesReady[which] = true; ldOk('sales:' + which); } render(); if(D.salesReady.ms && D.salesReady.srv) stage2(); },
    (e)=>{ D.salesErr = String(e && (e.code || e.message) || 'error'); D.salesReady[which] = true; ldOk('sales:' + which); render(); stage2(); }); };
  const S = ()=> db.collection('pos_test_sales');
  let st2 = false, started = false; const slow = setTimeout(()=> stage2(), 6000);
  // ② الباقي بعد ما أرقام النهاردة توصل (أو 6 ثواني)
  function stage2(){
    if(st2) return; st2 = true; clearTimeout(slow);
    sales('pms', S().where('createdAtMs', '>=', from).where('createdAtMs', '<', mid)); sales('psrv', S().where('createdAt', '>=', T(from)).where('createdAt', '<', T(mid)));
    started = true; if(H.shifts) H.shifts.start(); if(H.points) H.points.start();
    watch('sales_breaks', 'startTs', now - 20*3600000, 'breaks');
    watch('entries', 'ts', since, 'ratings', onRatings);
    watch('sales_leave_requests', 'ts', paySince, 'leaves');
    watch('sales_bonus_week', 'ts', now - 120*DAY, 'bonus');
    watch('sales_time_credit', 'ts', paySince, 'credits');
    watch('sales_staff_orders', 'ts', since, 'staffOrders');
    // 💼 المرتبات والفلوس — نافذة 75 يوم (شهر حالي + سابق + دورة القبض)
    watch('sales_advances', 'ts', paySince, 'advances');
    watch('sales_deductions', 'ts', paySince, 'deductions');
    watch('sales_salary_payments', 'paidAt', paySince, 'salaryPays');
    watch('sales_commission_payments', 'paidAt', paySince, 'commPays');
    watch('office_expenses', 'ts', paySince, 'expenses');
    db.collection('pos_test_settings').doc('advances_cfg').get().then(d=>{ D.advCfg = d.exists ? (d.data()||{}) : {}; render(); }).catch(()=>{});
    loadChat(); paintLoad();
  }
  sales('ms', S().where('createdAtMs', '>=', mid)); sales('srv', S().where('createdAt', '>=', T(mid)));   // قبل الحضور — الحضور فيه صور
  hybrid('shifts', 'sales_shifts', 'clockInTs', paySince, now - 20*3600000, SHIFT_FIELDS, fixForgotten);
  hybrid('points', 'sales_points', 'ts', paySince, mid, POINT_FIELDS, fixForgotten);
  if(started){ H.shifts.start(); H.points.start(); }        // المبيعات ردّت فورًا قبل ما نوصل هنا
  setInterval(()=>{ if(screenName==='today') render(); }, 60000); setInterval(()=>{ if(ldPct() < 100) paintLoad(); }, 3000);
  // رجعت للبرنامج بعد فترة: التاريخ يتجدد (التعديلات اللي اتعملت من جهاز تاني على أيام فاتت)
  document.addEventListener('visibilitychange', ()=>{ if(!document.hidden) ['shifts','points'].forEach(k=>{ const h = H[k]; if(h && h.at && Date.now() - h.at > 180000) h.refresh(); }); });
  paintLoad(); render();
}
/* 💬 v24 (طلب المالك 24-12) — شات العملاء في Office: نفس ملفات الكاشير/المبيعات. بيتحمّل بعد البوابة (كود المالك) بس. */
const loadJs = (src)=> new Promise((ok, no)=>{ const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = no; document.body.appendChild(s); });
async function loadChat(){
  window.db = db; window.CC_BAR_PERSIST = true; window.ccEnableNotif = pushOn;
  try{ for(const f of ['chat-core.js?v=1', 'chat-time.js?v=679', 'chat-alert.js?v=764', 'chat-ui2.js?v=1', 'chat-staff-ui.js?v=792']) await loadJs('../pos/' + f); }catch(e){ console.warn('chat load'); }
}
/* 🔔 إشعارات توصل والبرنامج مقفول — نفس تسجيل Office القديم (pos_test_settings/office_push.list) */
const VAPID = 'BLKGot1x5UyHYfGqK24sIxT3Wesnyq-wOt68l77CAS45-FA5giCDs3KbhG0h5rJ5FSGVjTIuCsoIOjyA4EPzFcc';
function pushToken(){ try{ return (typeof Notification !== 'undefined' && Notification.permission === 'granted' && localStorage.getItem('office_fcm')) || ''; }catch(e){ return ''; } }
async function pushOn(){
  if(typeof Notification === 'undefined' || !('serviceWorker' in navigator)) return alert('على الآيفون: افتح Office من Safari ← مشاركة ← «إضافة للشاشة الرئيسية»، وافتحه من الأيقونة، وبعدها فعّل الإشعارات.');
  try{
    if(await Notification.requestPermission() !== 'granted') return alert('الإشعارات مقفولة — اسمح بيها من إعدادات الموبايل لـ Office وجرّب تاني.');
    if(!firebase.messaging) await loadJs('https://www.gstatic.com/firebasejs/10.13.0/firebase-messaging-compat.js');
    const reg = await navigator.serviceWorker.ready;
    const token = await firebase.messaging().getToken({ vapidKey: VAPID, serviceWorkerRegistration: reg }); if(!token) throw new Error('no-token');
    const ref = db.collection('pos_test_settings').doc('office_push'), prev = localStorage.getItem('office_fcm');
    await db.runTransaction(async tx=>{ const d = await tx.get(ref); const x = d.exists ? (d.data()||{}) : {};
      const list = (Array.isArray(x.list) ? x.list : []).filter(y=> y && y.token && y.token !== token && y.token !== prev); list.push({ token, ts: Date.now(), ua: (navigator.userAgent||'').slice(0,80) });
      tx.set(ref, { list: list.slice(-10) }, { merge:true }); });
    localStorage.setItem('office_fcm', token); toast('الإشعارات اتفعّلت 🔔'); render();
  }catch(e){ console.warn('push', e); alert('الإشعارات ماتفعّلتش: ' + ((e && (e.code || e.message)) || '')); }
}
function setSync(ok){ const d = document.getElementById('syncDot'); if(d){ d.className = 'dot ' + (ok ? 'ok' : 'off'); if(ok) paintLoad(); } }
function toast(t){ const el = document.getElementById('toast'); el.textContent = t; el.classList.add('on'); clearTimeout(toast._t); toast._t = setTimeout(()=> el.classList.remove('on'), 2200); }

/* ---------- 🧮 حسابات مشتركة ---------- */
/* 🧾 وقت الفاتورة — نفس قاعدة الكاشير (saleTs): وقت الجهاز لحظة البيع، إلا لو بعيد عن وقت السيرفر أكتر من 48 ساعة
   (ساعة الجهاز بايظة). قبل كده Office كان بياخد وقت السيرفر دايمًا → فاتورة اتباعت أوفلاين واترفعت بعدين كانت بتروح ليوم تاني. */
function saleMs(s){
  const server = (s && s.createdAt && typeof s.createdAt.toMillis==='function') ? s.createdAt.toMillis() : null;
  const local = (s && typeof s.createdAtMs === 'number' && s.createdAtMs > 0) ? s.createdAtMs : null;
  if(local != null && server != null) return Math.abs(server - local) <= 48*3600000 ? local : server;
  return local != null ? local : (server != null ? server : (Number(s && s.createdAtMs)||0));
}
function shiftEmp(shift, emp){ const d = shiftDefs(emp && emp.branch)[shift.attendanceShiftKey] || {}; return shift.scheduledStartTime ? Object.assign({}, emp||{}, { scheduledStartTime: shift.scheduledStartTime, scheduledEndTime: shift.scheduledEndTime || d.end || (emp&&emp.scheduledEndTime) }) : (emp||{}); }
function startEndHM(emp){ const d = shiftDefs(emp.branch)[emp.shift] || {}; return { s: emp.scheduledStartTime || d.start || '', e: emp.scheduledEndTime || d.end || '' }; }
function requiredMin(shift, emp){
  if(Number(emp && emp.shiftHours) >= 4) return TimeBank.requiredFor(0, emp.shiftHours);
  const se = startEndHM(shiftEmp(shift, emp)); if(!/^\d{1,2}:\d{2}$/.test(se.s) || !/^\d{1,2}:\d{2}$/.test(se.e)) return 0;
  let m = hm2min(se.e) - hm2min(se.s); if(m <= 0) m += 1440; return TimeBank.requiredFor(m > 16*60 ? 0 : m, emp && emp.shiftHours);   // v22: 8 ساعات إلا اللي ليه «ساعات الشيفت»
}
function expectedEnd(shift, emp){
  const se = startEndHM(shiftEmp(shift, emp)); if(!/^\d{1,2}:\d{2}$/.test(se.e)) return null;
  const p = caiParts(shift.clockInTs); const [h, mi] = se.e.split(':').map(Number);
  let ts = caiStamp(p.y, p.m, p.d, h, mi); if(ts <= shift.clockInTs) ts += DAY; return ts;
}
function empShifts(emp, from, to){ return D.shifts.filter(s=> s.employeeId===emp.id && s.clockInTs >= from && s.clockInTs <= to && !s.voided).sort((a,b)=> a.clockInTs - b.clockInTs); }
function bankMonth(emp, range){ range = range || caiMonthRange(Date.now()); return TimeBank.monthSummary(empShifts(emp, range.start, range.end), timeCfg(emp.branch), s=> requiredMin(s, emp)); }
function pointsIn(empId, from, to){ return Math.round(D.points.filter(p=> p.employeeId===empId && p.ts>=from && p.ts<=to).reduce((n,p)=>{ const v = Number(p.value); return n + ((isNaN(v)||v<=0) ? 1 : v); }, 0)*10)/10; }
function ratingIn(emp, from, to){
  const pts = D.points.filter(p=> p.employeeId===emp.id && p.ts>=from && p.ts<=to);
  const fb = D.ratings.filter(f=> f.branch===emp.branch && f.ts>=from && f.ts<=to);
  let sum = 0, n = 0; const used = new Set();
  fb.forEach((f,i)=>{ if(f.servedByEmployeeId || f.servedByEmployeeName){ if(f.servedByEmployeeId===emp.id || f.servedByEmployeeName===emp.name){ sum += Number(f.r)||0; n++; } used.add(i); } });
  pts.forEach(p=>{ let best=-1, bd=Infinity; fb.forEach((f,i)=>{ if(used.has(i)) return; const d = Math.abs(f.ts - p.ts); if(d <= 120000 && d < bd){ bd = d; best = i; } }); if(best>=0){ used.add(best); sum += Number(fb[best].r)||0; n++; } });
  return n ? { avg: sum/n, n } : { avg: null, n: 0 };
}
function weekTarget(emp, weekStart){
  const cfg = timeCfg(emp.branch); const c = TimeBank.cfgOf(cfg);
  if(c.bonusPointsMode !== 'auto') return c.bonusPointsWeek;
  const ids = activeEmps().filter(e=> e.branch===emp.branch && !isSetup(e)).map(e=>e.id);
  return TimeBank.targetFor(cfg, TimeBank.weeklyPointStats(D.points, D.shifts, ids, weekStart, cfg), emp.id);
}
function weekStats(emp, w){
  const sum = TimeBank.monthSummary(empShifts(emp, w.start, w.end), timeCfg(emp.branch), s=> requiredMin(s, emp));
  const r = ratingIn(emp, w.start, w.end);
  return { lateMinTotal: sum.lateMinTotal, lateCount: sum.lateCount, forgotCount: sum.forgotCount, absences: 0, avgRating: r.avg, ratingCount: r.n, points: pointsIn(emp.id, w.start, w.end), shifts: sum.countedShifts, target: weekTarget(emp, w.start) };
}
function weekBonus(emp, w){ const st = weekStats(emp, w); const cfg = timeCfg(emp.branch); const b = TimeBank.weekBonus(st, Object.assign({}, cfg, { bonusPointsWeek: st.target })); const d = D.bonus.find(x=> x.employeeId===emp.id && x.weekKey===w.key); const autoOk = TimeBank.cfgOf(cfg).bonusApproval !== 'manual'; const decision = d ? d.status : (b.amount>0 ? (autoOk?'approved':'pending') : 'none'); return Object.assign({ st, decision, paid: decision==='approved' ? (d && d.status==='approved' ? (Number(d.amount)||b.amount) : b.amount) : 0, auto: !d && decision==='approved' }, b); }
function monthBonuses(emp, range){
  const cfg = timeCfg(emp.branch);
  return TimeBank.weeksInPeriod(range.start, range.end, Date.now()).filter(w=> TimeBank.bonusWeekOk(w.start, cfg)).map(w=> Object.assign({ w }, weekBonus(emp, w))).filter(x=> x.st.shifts > 0);
}
function openShift(empId){ return D.shifts.find(s=> s.employeeId===empId && !s.clockOutTs && !s.voided); }
function onBreak(empId){ return D.breaks.find(b=> b.employeeId===empId && !b.endTs); }
function todaySales(branch, dayStartMs){ const end = dayStartMs + DAY - 1; return D.sales.filter(s=> s.branch===branch && !s.reversed && !s.isReversal && saleMs(s) >= dayStartMs && saleMs(s) <= end); }
/* نفس حساب تقارير الكاشير (repAggregate): نقط/مكافأة اتسجلوا كـ«دفع» في فواتير قديمة = خصم مش مبيعات، ومش طريقة دفع */
/* 👤 v16 — مين اللي باع: الفاتورة بتتحفظ بـ sellerEmployeeName (البياعة) و employeeName (اللي فاتح الكاشير).
   الكود القديم كان بيقرا حقول مش موجودة (employee / seller) → كل المبيعات كانت بتتجمع تحت «—». */
function sellerOf(s){ return (s && (s.sellerEmployeeName || s.employeeName || s.employee || s.seller)) || '—'; }
// 🎁 v18: بيع كارت الهدية مش مبيعات (فلوس مقدّم) — بيتحسب لما يتصرف. كان بيتحسب مرتين.
function gcSoldOf(s){ return ((s && s.items) || []).reduce((n,it)=> n + ((it && it.isGiftCard && !it.isReturn && Number(it.price) > 0) ? Number(it.price) * (Number(it.qty)||1) : 0), 0); }
function saleNet(s){ const p = (s && s.payments) || {}; return (Number(s && s.total)||0) - (Number(p.points)||0) - (Number(p.reward)||0) - gcSoldOf(s); }
function sumTotal(list){ return list.reduce((n,s)=> n + saleNet(s), 0); }
function payBreak(list){ const o = {}; list.forEach(s=>{ Object.entries(s.payments||{}).forEach(([k,v])=>{ if(k==='points'||k==='reward') return; o[k] = (o[k]||0) + (Number(v)||0); }); }); return o; }
const SHIFT_AR = { morning:'صباحي', evening:'مسائي', setup:'تجهيز' };
const PAY_AR = { cash:'كاش', visa:'فيزا', instapay:'إنستاباي', wallet:'محفظة', credit:'رصيد', points:'نقط' };
// 💳 ملخص طرق الدفع ليوم: المبلغ · عدد الفواتير · النسبة · المرتجع
function paymentSummaryHtml(list){
  const ok = list.filter(s=> !s.reversed && !s.isReversal); const pos = ok.filter(s=> Number(s.total) >= 0); const ret = ok.filter(s=> Number(s.total) < 0);
  const agg = {}; pos.forEach(s=>{ Object.entries(s.payments||{}).forEach(([k,v])=>{ if(k==='points'||k==='reward') return; if(!(Number(v)>0)) return; agg[k] = agg[k] || { amt:0, n:0 }; agg[k].amt += Number(v); agg[k].n++; }); });
  const gross = Object.values(agg).reduce((n,x)=> n + x.amt, 0); const retSum = ret.reduce((n,s)=> n + saleNet(s), 0);
  const retBy = {}; ret.forEach(s=>{ Object.entries(s.payments||{}).forEach(([k,v])=>{ if(k==='points'||k==='reward'||!Number(v)) return; retBy[k] = (retBy[k]||0) + Math.abs(Number(v)); }); });
  const retHow = Object.keys(retBy).map(k=> (PAY_AR[k]||k) + ' ' + n0(retBy[k])).join(' · ');
  const order = ['cash','visa','instapay','wallet','credit','points'];
  const rows = Object.entries(agg).sort((a,b)=> (order.indexOf(a[0])+1||99) - (order.indexOf(b[0])+1||99)).map(([k,x])=>{ const pct = gross ? Math.round(x.amt/gross*100) : 0; return `<div class="row" style="cursor:default"><div class="n"><b>${esc(PAY_AR[k]||k)}</b><small>${x.n} فاتورة · ${pct}%</small></div><div class="bar" style="width:34%;height:7px;margin-inline-end:8px"><i style="width:${pct}%"></i></div><b class="money">${n0(x.amt)}</b></div>`; }).join('');
  return `<div class="card"><h3>💳 طرق الدفع <small>${pos.length} فاتورة${ret.length?' · '+ret.length+' مرتجع':''}</small></h3>${rows || '<div class="empty">مفيش مبيعات</div>'}${ret.length?`<div class="row" style="cursor:default"><div class="n"><b>↩️ مرتجعات</b><small>${ret.length} فاتورة${retHow ? ' · اترجّعت: ' + esc(retHow) : ''}</small></div><b class="money dn">${n0(retSum)}</b></div>`:''}<div class="row" style="cursor:default;border-top:2px solid var(--ink)"><div class="n"><b>الصافي</b></div><b class="money" style="font-size:17px">${n0(gross + retSum)}</b></div></div>`;
}
function lastSaleTs(empId, from, to){ let b = 0; D.points.forEach(p=>{ if(p.employeeId===empId && p.ts>=from && p.ts<=to && p.ts>b) b = p.ts; }); return b; }
/* 🧹 الشيفت المنسي يتقفل لوحده (نفس منطق sales) */
const fixed = new Set();
/* 🔴 v25: كان بيشتغل على أول رد من **كاش الجهاز** — شيفت كان مفتوح آخر مرة Office اتفتح بيبان «منسي» تاني يوم حتى لو
   الموظف سجّل انصرافه عادي، فكان بيكتب فوق انصرافه الحقيقي (نهاية المعاد + أوفرتايم صفر). دلوقتي: بيانات السيرفر بس،
   وقبل الكتابة بنقرا الشيفت نفسه من السيرفر ولو اتقفل/اتعدّل منلمسوش. */
async function fixForgotten(){
  if(!(H.shifts && H.shifts.liveOk && H.shifts.state === 'ok' && H.points && H.points.liveOk && H.points.state === 'ok')) return;
  const now = Date.now();
  for(const s of D.shifts){
    const emp = empById(s.employeeId); if(!emp || fixed.has(s.id) || s.bankAutoEnd || s.voided) continue;
    const cfg = timeCfg(emp.branch); if(!TimeBank.enabledFor(cfg, s.clockInTs)) continue;
    if(!(TimeBank.isForgottenOpen(s, now, cfg) || (s.clockOutTs && s.needsClockOutReview && s.autoClosedAt1))) continue;
    fixed.add(s.id);
    const fix = TimeBank.forgottenFix(s, expectedEnd(s, emp), lastSaleTs(s.employeeId, s.clockInTs, s.clockInTs + 16*3600000), cfg); if(!fix) continue;
    const patch = { clockOutTs: fix.clockOutTs, shiftMinutes: fix.shiftMinutes, overtimeMinutes:0, overtimeApprovedMin:0, overtimeDecision:'none', earlyMin:0, earlyHours:0, forgotClockOut:true, needsClockOutReview:false, bankAutoEnd:true, bankAutoReason: fix.reason, bankAutoAt: now, bankAutoFrom:'office2' };
    const ref = db.collection('sales_shifts').doc(s.id);
    try{ let cur = null, wrote = false; await db.runTransaction(async tx=>{ const d = await tx.get(ref); cur = d.exists ? (d.data()||{}) : null; wrote = !!cur && !cur.bankAutoEnd && !cur.voided && (cur.clockOutTs||null) === (s.clockOutTs||null); if(wrote) tx.update(ref, patch); });
      if(wrote) Object.assign(s, patch); else if(cur) Object.assign(s, dropPhotos(Object.assign({}, cur))); render(); }catch(e){ console.warn('fix', e && e.code); }
  }
}

/* ---------- 🧭 التنقل ---------- */
const MODS = {};   // 🧩 شاشات إضافية في ملفات m-*.js — O2.register(name, { icon, title, desc, tab, render(arg), enter(arg) })
function go(name, arg){ const prev = screenName; screenName = name; screenArg = arg || null; if(name==='branch' && prev!=='branch') branchDay = null;   /* v16: فتح فرع من الرئيسية = النهاردة دايمًا (كان بيفضل على آخر يوم اتفتح في فرع تاني) */ window.scrollTo(0,0); const tab = MODS[name] ? (MODS[name].tab||'more') : (name==='emp' ? 'staff' : (name==='branch' ? 'today' : (name==='activity' ? 'more' : name))); document.querySelectorAll('#tabbar button').forEach(b=> b.classList.toggle('on', b.dataset.s === tab)); if(MODS[name] && MODS[name].enter) { try{ MODS[name].enter(screenArg, prev); }catch(e){ console.error(e); } } renderNow(); }
function head(t, sub){ document.getElementById('hTitle').innerHTML = t; document.getElementById('hSub').textContent = sub || ''; }
/* ⚡ v15 — الرسم بيتجمّع: ~17 مستمع كانوا كل واحد بيعيد رسم الشاشة كلها فور ما بياناته توصل
   (عشرات المرات في أول ثواني + مع كل فاتورة) → بطء وقفز في الشاشة. دلوقتي رسمة واحدة كل ~150ms،
   ومع الحفاظ على مكان السكرول. renderNow للتنقل (فوري). */
let _rT = 0;
function render(){ if(_rT) return; _rT = setTimeout(()=>{ _rT = 0; const y = window.scrollY; renderNow(); if(Math.abs(window.scrollY - y) > 2) window.scrollTo(0, y); }, 150); }
function renderNow(){
  if(_rT){ clearTimeout(_rT); _rT = 0; }
  if(!booted) return;
  const el = document.getElementById('screen'); if(!el) return;
  try{
    const fn = { today: rToday, staff: rStaff, emp: rEmp, inbox: rInbox, money: rMoney, more: rMore, branch: rBranch, activity: rActivity }[screenName] || (MODS[screenName] ? ()=> MODS[screenName].render(screenArg) : rToday);
    el.innerHTML = fn();
  }catch(e){ console.error(e); el.innerHTML = '<div class="card"><b>حصل خطأ في العرض</b><div class="hint">' + esc(e.message) + '</div></div>'; }
  // التبويبات اللي بتتسحب: المفتوح يفضل ظاهر بعد كل رسمة
  el.querySelectorAll('.seg.tabs').forEach(t=>{ const o = t.querySelector('.on'); if(o && t.scrollWidth > t.clientWidth){ const a = o.getBoundingClientRect(), c = t.getBoundingClientRect(); t.scrollLeft += (a.left + a.width/2) - (c.left + c.width/2); } });
  const n = inboxItems().length; const b = document.getElementById('inboxN'); b.style.display = n ? '' : 'none'; b.textContent = n;
}

/* ---------- ١) اليوم ---------- */
function lateList(){
  const now = Date.now(); const out = [];
  activeEmps().forEach(e=>{ const al = TimeBank.lateAlerts(D.shifts.filter(x=> x.employeeId===e.id), timeCfg(e.branch), now); if(al.length) out.push({ e, count: al[0].count, avgMin: al[0].avgMin }); });
  return out.sort((x,y)=> y.count - x.count || y.avgMin - x.avgMin);
}
/* 💬 v27 (25-12) — تعليق عميلة على زيارتها: كان بيتسجل من غير ما حد يعرف. سطر على الرئيسية لحد ما يتقري + تنبيه لو Office مفتوح
   (وهو مقفول: دالة السيرفر onCustomerRatingNote). «اتقري» = فتح التعليقات، ومحفوظ على الجهاز. */
const hasNote = (e)=> !!(e && e.note && String(e.note).trim());
let _seenMem = 0; function notesSeenAt(){ let v = 0; try{ v = Number(localStorage.getItem('o2_notes_seen')) || 0; }catch(e){} return Math.max(v, _seenMem, Date.now() - 7*DAY); }
const notesSeen = (ts)=>{ if(ts <= notesSeenAt()) return; _seenMem = ts; try{ localStorage.setItem('o2_notes_seen', String(ts)); }catch(e){} };
function newNotes(){ const s = notesSeenAt(); return D.ratings.filter(e=> hasNote(e) && Number(e.ts) > s).sort((a,b)=> b.ts - a.ts); }
let _noteIds = null;
function onRatings(){
  const ids = new Set(D.ratings.filter(hasNote).map(e=> e.id)); const first = !_noteIds || !LD.done.ratings; const fresh = first ? [] : D.ratings.filter(e=> hasNote(e) && !_noteIds.has(e.id));
  _noteIds = ids; if(fresh.length){ const e = fresh.sort((a,b)=> b.ts - a.ts)[0]; toast('💬 تعليق جديد من عميلة: ' + String(e.note).trim().slice(0, 60)); }
}
function alerts(){
  const out = []; const now = Date.now();
  const nn = newNotes(); if(nn.length) out.push({ k: nn.some(e=> Number(e.r) <= 2) ? 'bad' : 'w', t:`💬 <b>${nn.length === 1 ? 'تعليق جديد' : nn.length + ' تعليقات جديدة'}</b> من العملاء: «${esc(String(nn[0].note).trim().slice(0, 70))}»`, go:()=> go('reports', 'notes') });
  const late = lateList();
  if(late.length === 1) out.push({ k:'bad', t:`⏰ <b>${esc(late[0].e.name)}</b> اتأخرت ${late[0].count} مرات في 14 يوم (متوسط ${late[0].avgMin} د)`, go:()=>go('emp', late[0].e.id) });
  else if(late.length) out.push({ k:'bad', t:`⏰ <b>${late.length} موظفين</b> بيتأخروا كتير في آخر 14 يوم`, go: lateSheet });
  const forgot = D.shifts.filter(x=> x.bankAutoEnd && x.bankAutoAt > now - 2*DAY);
  if(forgot.length === 1){ const e = empById(forgot[0].employeeId)||{}; out.push({ k:'w', t:`🕐 شيفت <b>${esc(e.name)}</b> اتقفل تلقائي على ${hm(forgot[0].clockOutTs)} — نسيت الانصراف`, go:()=>go('emp', e.id) }); }
  else if(forgot.length) out.push({ k:'w', t:`🕐 <b>${forgot.length} شيفتات</b> اتقفلت تلقائي (نسيان انصراف) في آخر يومين`, go:()=>{ inboxTab='auto'; go('inbox'); } });
  return out;   // v20: «مستنية قرارك» بقت كارت لوحده تحت (decideCard) بأزرار موافق/رفض في نفس السطر
}
/* v20 (28-11) — «محتاج قرارك» على الرئيسية: طلبات الإذن بتتقرر من مكانها (موافق/رفض) من غير فتح شاشة تانية.
   الباقي (أوفرتايم · حافز · أوردر موظفة) سطر بزرار «راجع» — قرارهم محتاج تفاصيل. */
function decideCard(){
  const items = inboxItems(); if(!items.length) return '';
  const MAX = 4; const rows = items.slice(0, MAX).map((it, i)=>{
    const first = i === 0 ? ' first' : '';
    if(it.kind === 'leave'){ const l = it.l; return `<div class="row${first}" style="cursor:default"><div class="n"><b>${leaveIcon(l.type)} ${esc(l.empName)} · ${esc(leaveLabel(l))}</b><small>${dayName(dateKeyMs(l.dateKey))} ${esc(String(l.dateKey||'').slice(5))}${l.reason?' · «'+esc(l.reason)+'»':''}</small></div><span class="dc-btns"><button class="btn g" onclick="O2.leave('${l.id}',true)">موافق</button><button class="btn" onclick="O2.leave('${l.id}',false)">رفض</button></span></div>`; }
    const t = it.kind === 'ot' ? `⏱️ أوفرتايم · ${esc((empById(it.s.employeeId)||{}).name||'')}` : it.kind === 'bonus' ? `🎁 حافز أسبوع · ${esc(it.e.name)}` : `🛍️ أوردر موظفة · ${esc(it.o.employeeName||'')}`;
    return `<div class="row${first}" onclick="O2.go('inbox')"><div class="n"><b>${t}</b></div><span class="pill p-acc">راجع ›</span></div>`;
  }).join('');
  return `<div class="card full decide"><h3>📩 ${items.length} حاجة مستنية قرارك</h3>${rows}${items.length > MAX ? `<div class="row" onclick="O2.go('inbox')"><div class="n"><b>كل الموافقات (${items.length})</b></div><span class="pill p-acc">افتح ›</span></div>` : ''}</div>`;
}
function lateSheet(){
  const late = lateList();
  sheet(`<h2>⏰ التأخير المتكرر · آخر 14 يوم</h2>${late.map(x=>`<div class="row" onclick="O2.closeSheet();O2.go('emp','${x.e.id}')"><div class="n"><b>${esc(x.e.name)}</b><small>${esc(String(x.e.branch||'').replace('echarpe ',''))}</small></div><span class="pill p-bad">${x.count} مرات · متوسط ${x.avgMin} د</span></div>`).join('')}`);
}
function rToday(){
  const now = Date.now(); head('اليوم · ' + dayName(now) + ' ' + caiParts(now).d, 'كل الفروع');
  const al = (H.shifts && H.shifts.state ? alerts() : []).map((a,i)=>`<div class="alert ${a.k}" onclick="O2.alert(${i})">${a.t}<span class="go">افتح ›</span></div>`).join('');
  window._alerts = alerts();
  const t0 = bizDayStart(now), y0 = t0 - DAY;
  const salesOk = D.salesReady.ms && D.salesReady.srv, prevOk = D.salesReady.pms && D.salesReady.psrv; const totalNow = branches().reduce((n,b)=> n + sumTotal(todaySales(b, t0)), 0);
  const salesLoading = !salesOk && !(totalNow > 0);          // رقم محفوظ على الجهاز بيتعرض ومعاه «بيتحدّث» — والصفر عمره ما بيتعرض قبل رد السيرفر
  const shOk = !!(H.shifts && H.shifts.liveOk && H.points && H.points.liveOk), histOk = !!(H.shifts && H.shifts.state);
  const kp = branches().map(b=>{ const t = sumTotal(todaySales(b, t0)); const ySame = sumTotal(todaySales(b, y0).filter(x=> saleMs(x) <= now - DAY)); const d = ySame>0 ? Math.round((t-ySame)/ySame*100) : 0; return `<div class="kpi" onclick="O2.go('branch','${esc(b)}')"><small>${esc(b.replace('echarpe ',''))}</small><b>${n0(t)}</b><span class="d ${d>=0?'up':'dn'}">${!(salesOk && prevOk) ? '<i class="skel sm"></i>' : ySame>0?(d>=0?'▲':'▼')+' '+Math.abs(d)+'% عن امبارح نفس الوقت':'—'}</span></div>`; }).join('');
  const emps = activeEmps().filter(e=>!isSetup(e)); const present = emps.filter(e=> openShift(e.id));
  const rows = emps.sort((a,b)=> (openShift(b.id)?1:0) - (openShift(a.id)?1:0) || String(a.branch).localeCompare(String(b.branch))).map(e=>{
    const s = openShift(e.id); const brk = s && onBreak(e.id); const bm = bankMonth(e);
    const st = s ? (brk ? `بريك من ${hm(brk.startTs)}` : (Number(s.lateMinutes)>TimeBank.cfgOf(timeCfg(e.branch)).bankGraceMin ? `من ${hm(s.clockInTs)} · متأخرة ${s.lateMinutes} د` : `من ${hm(s.clockInTs)} · في الميعاد`)) : (todayShift(e) ? `مشيت ${hm(todayShift(e).clockOutTs)}` : 'مش موجودة');
    const pill = !histOk ? '<i class="skel sm"></i>' : bm.balanceMin ? `<span class="pill ${bm.balanceMin<0?'p-bad':'p-good'}">${TimeBank.fmtMin(bm.balanceMin)}</span>` : '<span class="pill p-gray">0</span>';
    return `<div class="row" onclick="O2.go('emp','${e.id}')"><span class="sdot ${!shOk ? 'off' : s?(brk?'brk':''):'off'}"></span><div class="n"><b>${esc(e.name)} · ${esc(String(e.branch||'').replace('echarpe ',''))}</b><small>${shOk ? st + ' · ' + pointsIn(e.id, t0, now) + ' نقطة النهاردة' : '<i class="skel sm"></i>'}</small></div>${pill}</div>`;
  }).join('');
  return `<div class="card hero"><h3>💰 مبيعات النهاردة · <span class="money">${salesLoading ? '<i class="skel big"></i>' : n0(totalNow)}</span> <small>${salesLoading ? '⏳ بيجيب مبيعات النهاردة…' : !salesOk ? '⏳ آخر رقم محفوظ — بيتحدّث…' : 'لحد ' + hm(now) + ' · اضغط الفرع للتفاصيل'}</small></h3>${D.salesErr ? `<div class="alert bad" style="cursor:default">⚠️ تعذر قراية الفواتير (${esc(D.salesErr)}) — الرقم ممكن يكون ناقص. افتح Office تاني.</div>` : ''}<div class="hint" style="margin:0 0 6px">يوم الشغل من ${String(BIZ_HOUR).padStart(2,'0')}:00 لـ ${String(BIZ_HOUR).padStart(2,'0')}:00 — نفس تقفيل اليوم في الكاشير</div>${salesLoading ? '<div class="kpis"><i class="skel box"></i><i class="skel box"></i><i class="skel box"></i></div>' : `<div class="kpis">${kp || '<div class="empty">—</div>'}</div>`}</div>
    ${al ? `<div class="full">${al}</div>` : ''}${decideCard()}
    <div class="card"><h3>👥 مين موجود دلوقتي <small>${shOk ? present.length + ' من ' + emps.length : '⏳'}</small></h3>${rows || '<div class="empty">لسه مفيش موظفين</div>'}</div>`;
}
function todayShift(e){ const t0 = caiDayStart(Date.now()); return D.shifts.find(s=> s.employeeId===e.id && s.clockInTs >= t0 && s.clockOutTs); }

/* ---------- ١ب) صفحة الفرع — مبيعات أي يوم · السجل · الأكثر مبيعًا ---------- */
let branchDay = null; const dayCache = {};
/* 💾 v21 (29-11): أيام فاتت بتتعرض **فورًا** من النسخة اللي على الجهاز (opt.fast)، وفي نفس اللحظة بتتراجع مع السيرفر
   في الخلفية — لو في فرق الأرقام بتتصحّح لوحدها. الدقة زي ما هي (السيرفر هو المرجع)، والانتظار راح.
   النهاردة دايمًا من السيرفر. من غير opt.fast السلوك القديم بالظبط. */
function dayQueries(from, to){
  return [ db.collection('pos_test_sales').where('createdAtMs','>=',from).where('createdAtMs','<=',to),
           db.collection('pos_test_sales').where('createdAt','>=',firebase.firestore.Timestamp.fromMillis(from)).where('createdAt','<=',firebase.firestore.Timestamp.fromMillis(to)) ];
}
function dayRowsOf(snaps, from, to){
  const m = {}; snaps.forEach(s=> s.forEach(d=>{ m[d.id] = Object.assign({ id:d.id }, d.data()); }));
  // ⚠️ الاستعلامين (وقت الجهاز / وقت السيرفر) ممكن يرجّعوا فاتورة وقتها الفعلي برّه اليوم ده → كانت بتتعد في يومين
  return Object.values(m).filter(x=>{ const t = saleMs(x); return t >= from && t <= to; });
}
async function dayFromServer(dayKey, keepOnFail){
  const { from, to } = bizRange(dayKey);
  try{
    const snaps = await Promise.all(dayQueries(from, to).map(q=> q.get()));
    const offline = snaps.some(s=> s.metadata && s.metadata.fromCache);
    const rows = dayRowsOf(snaps, from, to);
    dayCache[dayKey] = { rows, done: dayKey !== bizKey(Date.now()), loading:false, unverified: offline && keepOnFail ? true : undefined };   // النهاردة بيتحمّل تاني كل مرة
  }catch(e){
    if(keepOnFail && dayCache[dayKey] && dayCache[dayKey].rows){ dayCache[dayKey].verifying = false; dayCache[dayKey].unverified = true; }
    else dayCache[dayKey] = { rows:[], done:false, loading:false, err: e && e.code };
  }
  return dayCache[dayKey].rows;
}
async function loadDay(dayKey, opt){
  if(dayCache[dayKey] && dayCache[dayKey].done) return dayCache[dayKey].rows;
  const { from, to } = bizRange(dayKey);
  if(opt && opt.fast && dayKey !== bizKey(Date.now()) && !(dayCache[dayKey] && dayCache[dayKey].loading)){
    try{
      const snaps = await Promise.all(dayQueries(from, to).map(q=> q.get({ source:'cache' })));
      const rows = dayRowsOf(snaps, from, to);
      if(rows.length){
        dayCache[dayKey] = { rows, done:true, loading:false, verifying:true };
        dayFromServer(dayKey, true).then(render, render);
        return rows;
      }
    }catch(e){}
  }
  dayCache[dayKey] = dayCache[dayKey] || { rows:[], done:false, loading:true };
  return dayFromServer(dayKey, false);
}
function daysState(){ let verifying = 0, unverified = 0; Object.keys(dayCache).forEach(k=>{ if(dayCache[k].verifying) verifying++; if(dayCache[k].unverified) unverified++; }); return { verifying, unverified }; }
function daySales(branch, dayKey){
  const today = bizKey(Date.now());
  if(dayKey === today){ const r = bizRange(today); return D.sales.filter(s=> s.branch===branch && saleMs(s) >= r.from && saleMs(s) <= r.to); }
  const c = dayCache[dayKey]; if(!c || c.loading){ loadDay(dayKey).then(render); return null; }
  return c.rows.filter(s=> s.branch===branch);
}
function topItems(list){
  const agg = {};
  list.forEach(s=>{ if(s.reversed || s.isReversal) return; (s.items||[]).forEach(it=>{ if(!it || it.isRedemption || it.isRewardDiscount) return; const k = String(it.barcode||it.name||''); if(!k) return; agg[k] = agg[k] || { name: it.name||k, barcode: it.barcode||'', pieces:0, revenue:0 }; const q = Number(it.qty)||0, sign = it.isReturn ? -1 : 1; agg[k].pieces += sign*q; agg[k].revenue += sign*q*(Number(it.price)||0); }); });
  return Object.values(agg).filter(x=> x.pieces !== 0).sort((a,b)=> b.pieces - a.pieces);
}
function rBranch(){
  const b = screenArg; const dayKey = branchDay || bizKey(Date.now()); branchDay = dayKey;
  head(`<button class="back" onclick="O2.go('today')">‹</button> ${esc(b)}`, 'مبيعات أي يوم · السجل · الأكثر مبيعًا');
  const list = daySales(b, dayKey);
  const a = dayKey.split('-').map(Number); const dayMs = caiStamp(a[0],a[1],a[2],12,0);
  const nav = `<div class="card full" style="display:flex;align-items:center;gap:8px"><button class="back" onclick="O2.day(-1)">‹</button><input type="date" value="${dayKey}" max="${bizKey(Date.now())}" onchange="O2.dayPick(this.value)" style="flex:1;padding:9px;border:1px solid var(--line);border-radius:10px;font-family:inherit;font-weight:800;text-align:center"><button class="back" onclick="O2.day(1)" ${dayKey>=caiKey(Date.now())?'disabled':''}>›</button><span class="tag">${dayName(dayMs)}</span></div>`;
  if(list === null) return nav + '<div class="card"><div class="skel"></div><div class="skel" style="width:60%;margin-top:8px"></div></div>';
  const ok = list.filter(s=> !s.reversed && !s.isReversal); const inv = ok.filter(s=> Number(s.total) >= 0); const ret = ok.filter(s=> Number(s.total) < 0); const pb = payBreak(ok);
  const pieces = ok.reduce((n,s)=> n + (s.items||[]).reduce((m,it)=> m + (it && !it.isRedemption ? (it.isReturn?-1:1)*(Number(it.qty)||0) : 0), 0), 0);
  const kpis = `<div class="card"><h3>💰 ${dayKey===bizKey(Date.now())?'النهاردة':'اليوم ده'} <small>${inv.length} فاتورة${ret.length?' · '+ret.length+' مرتجع':''}</small></h3><div class="kpis"><div class="kpi"><small>المبيعات</small><b>${n0(sumTotal(ok))}</b></div><div class="kpi"><small>القطع</small><b>${n0(pieces)}</b></div><div class="kpi"><small>متوسط الفاتورة</small><b>${inv.length?n0(sumTotal(inv)/inv.length):'—'}</b></div></div>${ok.reduce((n,s)=> n + gcSoldOf(s), 0) > 0 ? `<small style="display:block;margin-top:8px;color:var(--mute)">🎁 كروت هدية اتباعت: ${n0(ok.reduce((n,s)=> n + gcSoldOf(s), 0))} ج — مش محسوبة في المبيعات (بتتحسب لما تتصرف)</small>` : ''}</div>` + paymentSummaryHtml(list);
  const top = topItems(ok).slice(0, 12).map((x,i)=>`<div class="row" style="cursor:default"><div class="n"><b>${i+1}. ${esc(x.name)}</b><small>${esc(x.barcode)}</small></div><span class="pill p-acc">${x.pieces} قطعة</span><b class="money">${n0(x.revenue)}</b></div>`).join('');
  const bySeller = {}; ok.forEach(s=>{ const k = sellerOf(s); bySeller[k] = bySeller[k] || { n:0, t:0 }; if(Number(s.total) >= 0) bySeller[k].n++; bySeller[k].t += saleNet(s); });
  const sellers = Object.entries(bySeller).sort((x,y)=> y[1].t - x[1].t).map(([k,v])=>`<div class="row" style="cursor:default"><div class="n"><b>${esc(k)}</b><small>${v.n} فاتورة</small></div><b class="money">${n0(v.t)}</b></div>`).join('');
  const log = list.slice().sort((x,y)=> saleMs(y) - saleMs(x)).map(s=>{ const pm = Object.entries(s.payments||{}).filter(([k,v])=>v).map(([k])=> PAY_AR[k]||k).join('+'); const cnt = (s.items||[]).filter(it=> it && !it.isRedemption).reduce((m,it)=> m + (Number(it.qty)||0), 0); return `<div class="row" onclick="O2.invoice('${dayKey}','${s.id}')"><div class="n"><b>#${esc(s.invoiceNo||'')} · ${hm(saleMs(s))}${s.reversed?' <span class="pill p-gray">معكوسة</span>':''}${Number(s.total)<0?' <span class="pill p-bad">مرتجع</span>':''}</b><small>${esc((sellerOf(s)==='—'?'':sellerOf(s)))}${s.customerName?' · '+esc(s.customerName):''} · ${cnt} قطعة · ${esc(pm)}</small></div><b class="money ${Number(s.total)<0?'dn':''}">${n0(s.total)}</b></div>`; }).join('');
  return nav + kpis + `<div class="card"><h3>🏆 الأكثر مبيعًا <small>بالقطع</small></h3>${top || '<div class="empty">مفيش مبيعات</div>'}</div><div class="card"><h3>👩‍💼 البياعات</h3>${sellers || '<div class="empty">—</div>'}</div><div class="card full"><h3>🧾 سجل الفواتير <small>اضغط الفاتورة للأصناف</small></h3>${log || '<div class="empty">مفيش فواتير اليوم ده</div>'}</div>`;
}
function invoiceSheet(dayKey, id){
  const src = dayKey === bizKey(Date.now()) ? D.sales : ((dayCache[dayKey]||{}).rows||[]); const s = src.find(x=> x.id===id); if(!s) return;
  const items = (s.items||[]).map(it=>`<div class="row" style="cursor:default"><div class="n"><b>${esc(it.name||it.barcode||'')}${it.isReturn?' <span class="pill p-bad">مرتجع</span>':''}${it.isRedemption?' <span class="pill p-gray">استبدال نقط</span>':''}</b><small>${esc(it.barcode||'')}${it.attribute?' · '+esc(it.attribute):''}${it.size?' · '+esc(it.size):''}</small></div><span class="pill p-acc">×${it.qty||1}</span><b class="money">${n0((Number(it.price)||0)*(Number(it.qty)||1))}</b></div>`).join('');
  sheet(`<h2>🧾 فاتورة #${esc(s.invoiceNo||'')}</h2><div class="hint">${esc(s.branch||'')} · ${dayName(saleMs(s))} ${caiKey(saleMs(s))} ${hm(saleMs(s))} · ${esc((sellerOf(s)==='—'?'':sellerOf(s)))}${s.customerName?' · '+esc(s.customerName):''}${s.customerPhone?' · '+esc(s.customerPhone):''}</div>${items}<div class="row" style="cursor:default;border-top:2px solid var(--ink)"><div class="n"><b>الإجمالي</b><small>${Object.entries(s.payments||{}).filter(([k,v])=>v).map(([k,v])=> (PAY_AR[k]||k)+' '+n0(v)).join(' · ')}</small></div><b class="money" style="font-size:18px">${n0(s.total)}</b></div>${(O2.cctv && O2.cctv.canReview && O2.cctv.canReview(s.branch)) ? `<div class="btns"><button class="btn p" onclick="O2.cctv.reviewSaleId('${esc(s.id)}')">📼 راجع الفاتورة بالكاميرا والسلة</button></div>` : ''}`);
}

/* ---------- ٢) الموظفين ---------- */
let staffQ = '', staffBranch = '';
function rStaff(){
  head('الموظفين', activeEmps().length + ' موظف · ' + branches().length + ' فروع');
  const range = caiMonthRange(Date.now()); const w = TimeBank.currentWeek(Date.now());
  const q = staffQ.trim().toLowerCase();
  const tools = `<div class="card full" style="display:flex;gap:6px;align-items:center"><input value="${esc(staffQ)}" placeholder="🔍 ابحث بالاسم" oninput="O2.staffQ(this.value)" style="flex:1;padding:9px;border:1px solid var(--line);border-radius:10px;font-family:inherit"><select onchange="O2.staffBranch(this.value)" style="padding:9px;border:1px solid var(--line);border-radius:10px;font-family:inherit;font-weight:800"><option value="">كل الفروع</option>${branches().map(b=>`<option value="${esc(b)}" ${staffBranch===b?'selected':''}>${esc(b.replace('echarpe ',''))}</option>`).join('')}</select></div>`;
  if(!D.employees.length) return tools + '<div class="card"><div class="skel"></div><div class="skel" style="width:70%;margin-top:8px"></div></div>';
  return tools + branches().filter(b=> !staffBranch || b===staffBranch).map(b=>{
    const list = activeEmps().filter(e=> e.branch===b && (!q || String(e.name||'').toLowerCase().includes(q))).map(e=>{
      const s = openShift(e.id); const bm = bankMonth(e, range); const wb = isSetup(e) ? null : weekBonus(e, w); const r = ratingIn(e, range.start, range.end);
      return `<div class="row" onclick="O2.go('emp','${e.id}')"><span class="sdot ${s?'':'off'}"></span><div class="n"><b>${esc(e.name)}</b><small>${esc(SHIFT_AR[e.shift]||e.shift||'')} ${startEndHM(e).s?startEndHM(e).s+'–'+startEndHM(e).e:''} · ${bm.lateCount} تأخير · ${r.avg!=null?'⭐ '+r.avg.toFixed(1):'بدون تقييم'} · ${pointsIn(e.id, range.start, range.end)} نقطة</small></div>${wb?`<span class="pill ${wb.score>=TimeBank.cfgOf(timeCfg(e.branch)).bonusMinScore?'p-good':'p-warn'}">${wb.score}/100</span>`:''}<span class="pill ${bm.balanceMin<0?'p-bad':(bm.balanceMin>0?'p-good':'p-gray')}">${TimeBank.fmtMin(bm.balanceMin)}</span></div>`;
    }).join('');
    if(!list) return '';
    return `<div class="card"><h3>📍 ${esc(b)} <small>${activeEmps().filter(e=>e.branch===b).length}</small></h3>${list}</div>`;
  }).join('') || '<div class="empty">مفيش نتائج</div>';
}

/* ---------- ٢ب) ملف الموظف ---------- */
let empMonthOffset = 0;
function rEmp(){
  const e = empById(screenArg); if(!e) return '<div class="empty">الموظف مش موجود</div>';
  const base = new Date(); base.setMonth(base.getMonth() + empMonthOffset); const range = caiMonthRange(base.getTime());
  const se = startEndHM(e);
  head(`<button class="back" onclick="O2.go('staff')">‹</button> ${esc(e.name)}`, `${esc(e.branch||'')} · ${esc(SHIFT_AR[e.shift]||e.shift||'')} ${se.s?se.s+'–'+se.e:''}${e.hireDate?' · من '+e.hireDate:''}`);
  const bm = bankMonth(e, range); const cfg = TimeBank.cfgOf(timeCfg(e.branch)); const w = TimeBank.currentWeek(Date.now()); const wb = weekBonus(e, w); const r = ratingIn(e, range.start, range.end);
  const rate = (Number(e.baseSalary)||0)/30/8; const money = TimeBank.money(bm.balanceMin, rate); const bonuses = monthBonuses(e, range);
  // تقويم
  const byDay = {}; empShifts(e, range.start, range.end).forEach(s=>{ byDay[caiKey(s.clockInTs)] = s; });
  const firstDow = caiDow(range.start); let cal = ['ح','ن','ث','ر','خ','ج','س'].map(d=>`<div class="hd">${d}</div>`).join('') + '<div class="hd"></div>'.repeat(firstDow);
  const todayKey = caiKey(Date.now());
  for(let d=1; d<=range.days; d++){
    const k = range.y + '-' + String(range.m).padStart(2,'0') + '-' + String(d).padStart(2,'0'); const s = byDay[k];
    const dow = (firstDow + d - 1) % 7; const isOff = Number(e.dayOff) === dow;
    let cls = 'fut'; if(k <= todayKey){ cls = s ? (!s.clockOutTs ? 'open' : ((Number(s.lateMinutes)||0) > cfg.bankGraceMin ? 'late' : 'ok')) : (isOff ? 'off' : 'miss'); }
    if(s && s.forgotClockOut) cls += ' late';
    cal += `<div class="${cls}" ${s?`onclick="O2.shift('${s.id}')"`:''}>${d}</div>`;
  }
  const rows = bm.rows.slice().reverse().map(x=>{ const s = D.shifts.find(z=> z.id===x.id) || {}; const tag = x.counted ? `<span class="pill ${x.delta<0?'p-bad':(x.delta>0?'p-good':'p-gray')}">${TimeBank.fmtMin(x.delta)}</span>` : `<span class="pill p-warn">${({open:'مفتوح',needs_review:'مراجعة',voided:'ملغي'})[x.reason]||x.reason}</span>`;
    return `<div class="row" onclick="O2.shift('${x.id}')"><div class="n"><b>${dayName(x.clockInTs)} ${caiParts(x.clockInTs).d}</b><small>${hm(x.clockInTs)} ← ${hm(x.clockOutTs)}${x.lateMin?' · متأخرة '+x.lateMin+' د':''}${s.lateExcused?' · معذور':''}${s.forgotClockOut?' · قُفل تلقائي':''}${s.bankAdjustMin?' · تعديل '+TimeBank.fmtMin(s.bankAdjustMin):''}</small></div>${tag}</div>`; }).join('');
  const bonusRows = bonuses.map(x=>`<div class="row"><div class="n"><b>أسبوع ${x.w.key.slice(5)}</b><small>${x.score}/100 · التزام ${x.parts.commit} · تقييم ${x.parts.rating} · مبيعات ${x.parts.sales}${x.st.target?' (هدف '+x.st.target+')':''}</small></div><span class="pill ${x.decision==='approved'?'p-good':(x.decision==='pending'?'p-warn':'p-gray')}">${x.decision==='approved'?x.paid+' ج':(x.decision==='pending'?'مستني':(x.decision==='rejected'?'ملغي':'—'))}</span></div>`).join('');
  const mLabel = new Intl.DateTimeFormat('ar-EG', { timeZone:'Africa/Cairo', month:'long', year:'numeric' }).format(new Date(range.start + 5*DAY));
  return `
    <div class="card"><div style="display:flex;justify-content:space-between;align-items:flex-end;gap:8px"><div><small class="tag">🏦 رصيد الوقت · ${mLabel}</small><div class="big" style="color:${bm.balanceMin<0?'var(--bad)':(bm.balanceMin>0?'var(--good)':'var(--ink)')}">${TimeBank.fmtMin(bm.balanceMin)}</div></div><div style="text-align:left"><small class="tag">حافز الأسبوع ده</small><div class="big" style="font-size:22px">${isSetup(e)?'—':wb.score+'<small style="font-size:12px">/100</small>'}</div></div></div>
      <div class="hint">${bm.lateCount} تأخير (${bm.lateMinTotal} د) · ${bm.plusMin} د زيادة · ${bm.forgotCount} شيفت منسي · ${bm.countedShifts} شيفت · ${r.avg!=null?'تقييم '+r.avg.toFixed(1)+'/4 ('+r.n+')':'بدون تقييم'} · ${pointsIn(e.id, range.start, range.end)} نقطة</div>
      <div class="hint">${bm.balanceMin<0?'لو فضل كده: خصم <b class="money">'+n0(money.deduction)+' ج</b>':(bm.balanceMin>0?'أوفرتايم <b class="money">'+n0(money.overtimePay)+' ج</b>':'')} · حوافز معتمدة <b class="money">${n0(bonuses.reduce((n,x)=>n+x.paid,0))} ج</b></div></div>
    <div class="card"><h3><span><button class="back" onclick="O2.month(-1)">‹</button> ${mLabel} <button class="back" onclick="O2.month(1)">›</button></span><small>✅ في الميعاد · 🟡 تأخير/منسي · 🔴 مفيش شيفت · ⬜ إجازة</small></h3><div class="cal">${cal}</div></div>
    <div class="card"><h3>الشيفتات <small>اضغط أي شيفت للتفاصيل والتعديل</small></h3>${rows || '<div class="empty">مفيش شيفتات الشهر ده</div>'}</div>
    ${isSetup(e)?'':`<div class="card"><h3>🎁 الحوافز الأسبوعية</h3>${bonusRows || '<div class="empty">لسه مفيش أسبوع مكتمل</div>'}</div>`}
    <div class="card full"><div class="btns">${openShift(e.id)?`<button class="btn" onclick="O2.closeOpen('${e.id}')">🕐 اقفل الشيفت المفتوح</button>`:''}<button class="btn" onclick="O2.addAdvance('${e.id}')">➕ سلفة</button><button class="btn" onclick="O2.addDeduction('${e.id}')">➖ خصم</button><button class="btn p" onclick="O2.moneyTab('pay');O2.go('money');setTimeout(function(){O2.paySheet('${e.id}')},50)">💰 المرتب</button></div></div>`;
}
/* تفاصيل شيفت + إجراءات */
function shiftSheet(id){
  const s = D.shifts.find(x=> x.id===id); if(!s) return; const e = empById(s.employeeId) || {}; const x = TimeBank.shiftDelta(s, requiredMin(s, e), timeCfg(e.branch));
  sheet(`<h2>${esc(e.name)} · ${dayName(s.clockInTs)} ${caiParts(s.clockInTs).d}</h2>
    <div class="hint">حضور ${hm(s.clockInTs)} · انصراف ${hm(s.clockOutTs)} · المطلوب ${x.requiredMin?Math.round(x.requiredMin/60*10)/10+' س':'—'} · اشتغلت ${Math.round(x.workedMin/60*10)/10} س</div>
    <div class="hint">تأخير ${Number(s.lateMinutes)||0} د${s.lateExcused?' (معذور)':''} · الرصيد ${x.counted?TimeBank.fmtMin(x.delta):'مش محسوب'}${s.forgotClockOut?' · قُفل تلقائي ('+(s.bankAutoReason||'')+')':''}${s.bankAdjustMin?' · تعديل المالك '+TimeBank.fmtMin(s.bankAdjustMin):''}${s.bankNote?' · '+esc(s.bankNote):''}</div>
    <div class="btns">
      ${Number(s.lateMinutes)>0 && !s.lateExcused ? `<button class="btn g" onclick="O2.excuse('${s.id}')">✅ اعذر التأخير (${s.lateMinutes} د)</button>` : ''}
      ${s.lateExcused ? `<button class="btn" onclick="O2.unexcuse('${s.id}')">↩ رجّع التأخير</button>` : ''}
      <button class="btn" onclick="O2.adjust('${s.id}')">✏️ تعديل الرصيد بالدقيقة</button>
      ${!s.clockOutTs ? `<button class="btn" onclick="O2.closeAt('${s.id}')">🕐 اقفل على ميعاد النهاية</button>` : ''}
      <button class="btn r" onclick="O2.voidShift('${s.id}')">🗑️ إلغاء الشيفت</button>
    </div>`);
}
async function patchShift(id, patch, msg){ try{ await db.collection('sales_shifts').doc(id).update(patch); touchShift(id, patch); closeSheet(); toast(msg||'اتحفظ ✅'); render(); }catch(e){ toast('تعذر الحفظ: ' + (e && e.code)); } }
const O2 = {
  go, closeSheet, month(d){ empMonthOffset += d; render(); }, shift: shiftSheet,
  alert(i){ const a = (window._alerts||[])[i]; if(a) a.go(); },
  oldOffice(){ location.href = '../Office/old.html'; },
  excuse(id){ const s = D.shifts.find(x=>x.id===id); if(!s) return; if(!confirm('تعذر تأخير ' + s.lateMinutes + ' دقيقة؟ (مش هيتحسب على رصيدها)')) return; patchShift(id, { lateExcused:true, bankAdjustMin: (Number(s.bankAdjustMin)||0) + (Number(s.lateMinutes)||0), bankNote:'المالك عذر التأخير', bankEditedAt: Date.now() }, 'اتعذر ✅'); },
  unexcuse(id){ const s = D.shifts.find(x=>x.id===id); if(!s) return; patchShift(id, { lateExcused:false, bankAdjustMin: (Number(s.bankAdjustMin)||0) - (Number(s.lateMinutes)||0), bankNote:'', bankEditedAt: Date.now() }, 'رجع ✅'); },
  adjust(id){ const s = D.shifts.find(x=>x.id===id); if(!s) return; const v = prompt('تعديل رصيد الشيفت بالدقيقة (موجب = لصالحها · سالب = عليها)\nالحالي: ' + (Number(s.bankAdjustMin)||0), String(Number(s.bankAdjustMin)||0)); if(v===null) return; const n = Math.round(Number(v)||0); const note = prompt('السبب (بيظهر في التفاصيل):', s.bankNote||'') || ''; patchShift(id, { bankAdjustMin:n, bankNote:note, bankEditedAt: Date.now() }); },
  closeAt(id){ const s = D.shifts.find(x=>x.id===id); if(!s) return; const e = empById(s.employeeId)||{}; const fix = TimeBank.forgottenFix(s, expectedEnd(s, e), lastSaleTs(s.employeeId, s.clockInTs, s.clockInTs+16*3600000), timeCfg(e.branch)); if(!fix) return; if(!confirm('يتقفل على ' + hm(fix.clockOutTs) + '؟')) return; patchShift(id, { clockOutTs: fix.clockOutTs, shiftMinutes: fix.shiftMinutes, overtimeMinutes:0, overtimeApprovedMin:0, overtimeDecision:'none', earlyMin:0, earlyHours:0, forgotClockOut:true, needsClockOutReview:false, bankAutoEnd:true, bankAutoReason: fix.reason, bankAutoAt: Date.now(), closedByOwner:true }, 'اتقفل ✅'); },
  closeOpen(empId){ const s = openShift(empId); if(s) shiftSheet(s.id); },
  async voidShift(id){ const s = D.shifts.find(x=>x.id===id); if(!s) return; const reason = prompt('سبب إلغاء الشيفت:'); if(!reason) return; try{ const ref = db.collection('sales_shifts').doc(id); const f = await ref.get(); /* الأرشيف ياخد المستند الأصلي بصوره */ const b = db.batch(); b.set(db.collection('sales_shifts_voided').doc(id), Object.assign({}, s, f.exists ? f.data() : {}, { voidedAt: Date.now(), voidedBy:'office2', voidReason: reason })); b.delete(db.collection('sales_shifts').doc(id)); b.delete(db.collection('sales_time_credit').doc('att_late_' + s.employeeId + '_' + id)); await b.commit(); H.shifts.hist = H.shifts.hist.filter(x=>x.id!==id); H.shifts.live = H.shifts.live.filter(x=>x.id!==id); D.shifts = D.shifts.filter(x=>x.id!==id); closeSheet(); toast('اتلغى'); render(); }catch(e){ toast('تعذر: ' + (e&&e.code)); } },
  async leave(id, ok){ try{ await db.collection('sales_leave_requests').doc(id).update({ status: ok?'approved':'rejected', decidedAt: Date.now(), decidedBy:'office2' }); toast(ok?'اتوافق ✅':'اترفض'); }catch(e){ toast('تعذر: '+(e&&e.code)); } },
  async overtime(id, ok){ const s = D.shifts.find(x=>x.id===id); if(!s) return; try{ const pt = { overtimeApprovedMin: ok ? (Number(s.overtimeMinutes)||0) : 0, overtimeDecision: ok?'approved':'rejected', overtimeAutoApproved:false, overtimeDecidedAt: Date.now(), overtimeDecidedBy:'office2' }; await db.collection('sales_shifts').doc(id).update(pt); touchShift(id, pt); render(); toast(ok?'اتعتمد ✅':'اترفض'); }catch(e){ toast('تعذر: '+(e&&e.code)); } },
  async bonus(empId, weekKey, ok, amount, score){ const e = empById(empId); if(!e) return; try{ await db.collection('sales_bonus_week').doc('bw_'+empId+'_'+weekKey).set({ employeeId:empId, employeeName:e.name||'', branch:e.branch||'', weekKey, amount: ok?amount:0, score, status: ok?'approved':'rejected', decidedAt: Date.now(), decidedBy:'office2', ts: Date.now() }, { merge:true }); toast(ok?'اتعتمد ✅':'اتلغى'); }catch(e){ toast('تعذر: '+(e&&e.code)); } },
  async order(id, ok){
    const o = D.staffOrders.find(x=> x.id===id); if(!o) return;
    // نفس منطق sales بالظبط: الاعتماد بسلفة لو من المرتب · الرفض بيسجّل الفرق (السعر الكامل أو الخصم) — معاملة ذرية
    const adv = ok ? (o.payMethod==='salary' ? (Number(o.total)||0) : 0) : (o.payMethod==='salary' ? (Number(o.fullTotal)||0) : (Number(o.discountAmount)||0));
    const note = ok ? '' : (prompt('سبب الرفض (اختياري):') || '');
    if(!confirm((ok ? 'اعتماد' : 'رفض') + ' أوردر ' + o.employeeName + '؟' + (adv ? '\nهتتسجل سلفة ' + n0(adv) + ' ج' : ''))) return;
    try{ await db.runTransaction(async tx=>{ const ref = db.collection('sales_staff_orders').doc(id); const snap = await tx.get(ref); if(!snap.exists) throw new Error('مش موجود'); if((snap.data().status||'pending') !== 'pending') throw new Error('اتقرر من جهاز تاني');
      if(adv > 0) tx.set(db.collection('sales_advances').doc(), { employeeId:o.employeeId, employeeName:o.employeeName, branch:o.branch, amount:adv, date: caiKey(Date.now()), ts: Date.now(), source: ok ? 'staff_order' : 'staff_order_reject', invoiceNo:o.invoiceNo||'', note });
      tx.update(ref, ok ? { status:'approved', decidedAt: Date.now() } : { status:'rejected', decidedAt: Date.now(), note }); }); toast(ok ? 'اتعتمد ✅' : 'اترفض'); }catch(e){ toast('تعذر: ' + (e && (e.message||e.code))); }
  },
  staffQ(v){ staffQ = v; const el = document.activeElement; render(); try{ const i = document.querySelector('#screen input[placeholder^="🔍"]'); if(i && el && el.tagName==='INPUT'){ i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }catch(e){} }, staffBranch(v){ staffBranch = v; render(); },
  shFilter(g){ shFilter = g; render(); }, shBranch(b){ shBranch = b; render(); }, shSearch(v){ shQ = v; render(); try{ const i = document.getElementById('shSearch'); if(i){ i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }catch(e){} }, shMore(){ shDays += 7; loadShield(shDays); }, shVideo, shShots, shDecide, shDetail, invoiceAny, bioEnroll, bioForget,
  inboxTab(t){ inboxTab = t; render(); }, moneyTab(t){ moneyTab = t; render(); }, payMonth(d){ payOffset += d; render(); },
  paySheet, paySalary, payComm, addAdvance, addDeduction, addExpense, invoice: invoiceSheet,
  day(d){ const a = branchDay.split('-').map(Number); branchDay = caiKey(caiStamp(a[0],a[1],a[2],12,0) + d*DAY); if(branchDay > bizKey(Date.now())) branchDay = bizKey(Date.now()); render(); }, dayPick(v){ if(v) { branchDay = v; render(); } },
  logout(){ try{ sessionStorage.removeItem(SESS_KEY); }catch(e){} try{ localStorage.removeItem('o2_auth_mirror'); }catch(e){} Promise.resolve(auth.signOut()).catch(()=>{}).then(()=> location.reload()); }
};
O2.register = (name, mod)=>{ MODS[name] = mod; if(booted && screenName==='more') render(); };
O2.mods = MODS;
window.O2 = O2;
function sheet(html){ document.getElementById('sheetBody').innerHTML = html; document.getElementById('sheet').style.display = ''; }
function closeSheet(){ document.getElementById('sheet').style.display = 'none'; }

/* ---------- ٣) الموافقات ---------- */
let inboxTab = 'pending';
function inboxItems(){
  const out = []; const now = Date.now();
  D.leaves.filter(l=> l.status==='pending').forEach(l=> out.push({ kind:'leave', ts:l.ts, l }));
  D.shifts.filter(s=> s.clockOutTs && s.otRequiresApproval && s.overtimeDecision==='pending' && !s.bankAutoEnd && (Number(s.overtimeMinutes)||0) > 120 && !TimeBank.enabledFor(timeCfg((empById(s.employeeId)||{}).branch), s.clockInTs)).forEach(s=> out.push({ kind:'ot', ts:s.clockOutTs, s }));
  if(ready(['settings','shifts:hist','shifts:live','points:hist','points:live','ratings','leaves','bonus'])) activeEmps().filter(e=>!isSetup(e)).forEach(e=>{ const cfg = TimeBank.cfgOf(timeCfg(e.branch)); if(cfg.bonusApproval !== 'manual') return;   /* v25: الحافز بيتحسب من البيانات كلها — مش من نصها */ const r = caiMonthRange(now); monthBonuses(e, { start: r.start - 31*DAY, end: r.end }).filter(x=> x.decision==='pending').forEach(x=> out.push({ kind:'bonus', ts:x.w.end, e, x })); });
  D.staffOrders.filter(o=> (o.status||'pending')==='pending').forEach(o=> out.push({ kind:'order', ts:o.ts, o }));
  return out.sort((a,b)=> (b.ts||0)-(a.ts||0));
}
function rInbox(){
  const items = inboxItems(); head('الموافقات', items.length + ' مستنية · كل الفروع');
  const seg = `<div class="seg full"><button class="${inboxTab==='pending'?'on':''}" onclick="O2.inboxTab('pending')">مستنية ${items.length}</button><button class="${inboxTab==='done'?'on':''}" onclick="O2.inboxTab('done')">اتقرر</button><button class="${inboxTab==='auto'?'on':''}" onclick="O2.inboxTab('auto')">تلقائي</button></div>`;
  if(inboxTab==='auto'){
    const now = Date.now(); const r = caiMonthRange(now); const rows = [];
    activeEmps().filter(e=>!isSetup(e)).forEach(e=> monthBonuses(e, { start: r.start - 31*DAY, end: r.end }).filter(x=> x.decision==='approved' && x.w.end > now - 21*DAY).forEach(x=> rows.push(`<div class="card"><div class="row first"><div class="n"><b>🎁 حافز أسبوع ${x.w.key.slice(5)} · ${esc(e.name)}</b><small>${x.auto?'اتعتمد تلقائي':'اعتمدته'} ${x.paid} ج · ${x.score}/100 (التزام ${x.parts.commit} · تقييم ${x.parts.rating} · مبيعات ${x.parts.sales})</small></div></div><div class="btns"><button class="btn r" onclick="O2.bonus('${e.id}','${x.w.key}',false,0,${x.score})">✖ إلغاء</button></div></div>`)));
    D.shifts.filter(s=> s.bankAutoEnd && s.bankAutoAt > now - 21*DAY).forEach(s=>{ const e = empById(s.employeeId)||{}; rows.push(`<div class="card"><div class="row first" onclick="O2.shift('${s.id}')"><div class="n"><b>🕐 شيفت منسي · ${esc(e.name)}</b><small>${dayName(s.clockInTs)} ${caiParts(s.clockInTs).d} · ${hm(s.clockInTs)} ← اتقفل ${hm(s.clockOutTs)} (${s.bankAutoReason==='last_sale'?'آخر فاتورة':'ميعاد الشيفت'})</small></div><span class="pill p-acc">عدّل ›</span></div></div>`); });
    return seg + (rows.join('') || '<div class="empty">مفيش حاجة اتقررت تلقائي في آخر 3 أسابيع</div>');
  }
  if(inboxTab==='done'){
    const rows = D.leaves.filter(l=> l.status && l.status!=='pending').sort((a,b)=>(b.decidedAt||b.ts||0)-(a.decidedAt||a.ts||0)).slice(0,30).map(l=>`<div class="row"><div class="n"><b>${leaveIcon(l.type)} ${esc(l.empName)}</b><small>${esc(l.dateKey)} · ${esc(leaveLabel(l))}</small></div><span class="pill ${l.status==='approved'?'p-good':'p-bad'}">${l.status==='approved'?'موافق':'مرفوض'}</span></div>`).join('');
    return seg + `<div class="card">${rows || '<div class="empty">—</div>'}</div>`;
  }
  const cards = items.map(it=>{
    if(it.kind==='leave'){ const l = it.l; const e = D.employees.find(x=>x.id===l.empId)||{}; const same = activeEmps().filter(x=> x.branch===l.branch).length; return `<div class="card"><div class="row first"><div class="n"><b>${leaveIcon(l.type)} ${esc(leaveLabel(l))} · ${esc(l.empName)} (${esc(String(l.branch||'').replace('echarpe ',''))})</b><small>${dayName(dateKeyMs(l.dateKey))} ${esc(l.dateKey)}${l.reason?' · «'+esc(l.reason)+'»':''} · الفرع فيه ${same} موظفين</small></div></div><div class="btns"><button class="btn g" onclick="O2.leave('${l.id}',true)">✅ موافق</button><button class="btn r" onclick="O2.leave('${l.id}',false)">✖ رفض</button><button class="btn" onclick="O2.go('emp','${l.empId}')">👤</button></div></div>`; }
    if(it.kind==='ot'){ const s = it.s; const e = empById(s.employeeId)||{}; const ls = lastSaleTs(s.employeeId, s.clockInTs, s.clockOutTs); return `<div class="card"><div class="row first"><div class="n"><b>⏱️ أوفرتايم ${TimeBank.fmtMin(s.overtimeMinutes).replace('+','')} · ${esc(e.name)}</b><small>${dayName(s.clockInTs)} ${caiParts(s.clockInTs).d} · ${hm(s.clockInTs)} ← ${hm(s.clockOutTs)} · ${ls?'فيه فواتير لحد '+hm(ls)+' ✅':'مفيش فواتير بعد الميعاد ⚠️'}</small></div></div><div class="btns"><button class="btn g" onclick="O2.overtime('${s.id}',true)">✅ صح</button><button class="btn r" onclick="O2.overtime('${s.id}',false)">✖ مش شغل</button></div></div>`; }
    if(it.kind==='bonus'){ const x = it.x; return `<div class="card"><div class="row first"><div class="n"><b>🎁 حافز أسبوع ${x.w.key.slice(5)} · ${esc(it.e.name)}</b><small>${x.score}/100 (التزام ${x.parts.commit} · تقييم ${x.parts.rating} · مبيعات ${x.parts.sales}) → ${x.amount} ج</small></div></div><div class="btns"><button class="btn g" onclick="O2.bonus('${it.e.id}','${x.w.key}',true,${x.amount},${x.score})">✅ اعتمد</button><button class="btn r" onclick="O2.bonus('${it.e.id}','${x.w.key}',false,0,${x.score})">✖ رفض</button></div></div>`; }
    if(it.kind==='order'){ const o = it.o; const adv = o.payMethod==='salary' ? (Number(o.total)||0) : 0; return `<div class="card"><div class="row first"><div class="n"><b>🛍️ أوردر موظفة · ${esc(o.employeeName)}</b><small>${n0(o.total||o.amount)} ج · ${esc(o.payMethod==='salary'?'من المرتب (هتتسجل سلفة '+n0(adv)+')':'كاش')} · فاتورة ${esc(o.invoiceNo||'')}${o.discountAmount?' · خصم موظفين '+n0(o.discountAmount):''}</small></div></div><div class="btns"><button class="btn g" onclick="O2.order('${o.id}',true)">✅ اعتمد</button><button class="btn r" onclick="O2.order('${o.id}',false)">✖ رفض</button></div></div>`; }
    return '';
  }).join('');
  return seg + (cards || '<div class="empty">مفيش حاجة مستنية قرارك 🎉</div>');
}
function leaveIcon(t){ return { dayoff:'🏖️', changeDayoff:'🔁', shiftSwap:'🔄' }[t] || '📩'; }
function leaveLabel(l){ return { dayoff:'إجازة', changeDayoff:'تغيير يوم الإجازة', shiftSwap:'تبديل شيفت ' + (l.fromShift||'') + ' ← ' + (l.toShift||'') }[l.type] || l.type; }
function dateKeyMs(k){ const a = String(k||'').split('-').map(Number); return a.length===3 ? caiStamp(a[0],a[1],a[2],12,0) : Date.now(); }

/* ---------- ٤) الفلوس ---------- */
let moneyTab = 'today', payOffset = 0;
function payDay(){ return Number(D.advCfg.closeDay) > 0 ? Number(D.advCfg.closeDay) : 6; }
function payPeriod(){ const d = new Date(); d.setMonth(d.getMonth() + payOffset); return O2Pay.monthDateRange(d); }
function salaryOf(e, r){
  return O2Pay.compute(e, r.start, r.end, { shifts: D.shifts, timeCredit: D.credits, deductions: D.deductions.filter(d=>!d.deleted), advances: D.advances, leaves: D.leaves, timeCfg: timeCfg(e.branch), shiftDefs: shiftDefs(e.branch), payDay: payDay() });
}
function bonusesOf(e, r){ return isSetup(e) ? 0 : monthBonuses(e, { start: r.start.getTime(), end: r.end.getTime() }).reduce((n,x)=> n + x.paid, 0); }
function commOf(e, r){ const label = O2Pay.monthLabel(r.start); const _er = e && e.commissionPerPoint; const rate = (_er !== null && _er !== undefined && _er !== '' && Number.isFinite(Number(_er)) && Number(_er) >= 0) ? Number(_er) : (Number(salesCfg(e.branch).commissionPerPoint) || 0); /* v17: سعر نقطة الموظف نفسه الأول (زي برنامج المبيعات) */ return Object.assign({ label, rate }, O2Pay.commission(D.points, D.commPays, e.id, r.start.getTime(), r.end.getTime(), label, rate)); }
function paidOf(e, label){ return D.salaryPays.find(p=> p.employeeId===e.id && p.periodLabel===label); }
function rMoney(){
  head('الفلوس', 'المبيعات · المصاريف · المرتبات');
  const now = Date.now(); const t0 = bizDayStart(now), y0 = t0 - DAY;
  const seg = `<div class="seg full"><button class="${moneyTab==='today'?'on':''}" onclick="O2.moneyTab('today')">اليوم</button><button class="${moneyTab==='pay'?'on':''}" onclick="O2.moneyTab('pay')">المرتبات</button><button class="${moneyTab==='exp'?'on':''}" onclick="O2.moneyTab('exp')">المصاريف</button></div>`;
  if(moneyTab==='pay'){
    if(!ready(PAY_KEYS)) return seg + `<div class="card"><h3>⏳ بيجيب بيانات المرتبات <small>${ldPct()}%</small></h3>${'<div class="row" style="cursor:default"><div class="n"><i class="skel big"></i><i class="skel sm"></i></div></div>'.repeat(5)}</div>`;
    const r = payPeriod(); const label = O2Pay.monthLabel(r.start); const mLabel = new Intl.DateTimeFormat('ar-EG', { month:'long', year:'numeric' }).format(r.start);
    let total = 0, paidN = 0;
    const rows = activeEmps().filter(e=> Number(e.baseSalary)>0).map(e=>{ const c = salaryOf(e, r); const bon = bonusesOf(e, r); const net = Math.round((c.netSalary + bon)*100)/100; const cm = commOf(e, r); const paid = paidOf(e, label); total += net; if(paid) paidN++;
      return `<div class="row" onclick="O2.paySheet('${e.id}')"><div class="n"><b>${esc(e.name)} ${paid?'<span class="pill p-good">اتصرف</span>':''}</b><small>أساسي ${n0(c.proratedBase)}${c.timeCreditDeduction?' · وقت −'+n0(c.timeCreditDeduction):''}${c.deductionAmount?' · غياب −'+n0(c.deductionAmount):''}${c.overtimePay?' · أوفرتايم +'+n0(c.overtimePay):''}${bon?' · حوافز +'+n0(bon):''}${c.advancesTotal?' · سلف −'+n0(c.advancesTotal):''}${c.adminDeductions?' · خصومات −'+n0(c.adminDeductions):''}${cm.newAmount?' · عمولة '+n0(cm.newAmount):''}</small></div><b class="money">${n0(net)}</b></div>`; }).join('');
    return seg + `<div class="card"><h3><span><button class="back" onclick="O2.payMonth(-1)">‹</button> ${mLabel} <button class="back" onclick="O2.payMonth(1)">›</button></span><small>${paidN} اتصرف · إجمالي ${n0(total)} ج</small></h3>${rows || '<div class="empty">مفيش موظفين بمرتب</div>'}<div class="hint">نفس محرك sales وOffice بالظبط (الغياب · رصيد الوقت · الأوفرتايم · الحوافز · السلف · الخصومات) — اضغط الموظف للتفاصيل والصرف</div></div>`;
  }
  if(moneyTab==='exp'){
    const r = caiMonthRange(now); const list = D.expenses.filter(x=> x.ts >= r.start && x.ts <= r.end).sort((a,b)=> b.ts-a.ts);
    const rows = list.map(x=>`<div class="row"><div class="n"><b>${esc(x.note||'مصروف')}</b><small>${esc(String(x.branch||'عام').replace('echarpe ',''))} · ${dayName(x.ts)} ${caiParts(x.ts).d} · ${hm(x.ts)}</small></div><b class="money">${n0(x.amount)}</b></div>`).join('');
    return seg + `<div class="card"><h3>🧾 مصاريف الشهر <small>${n0(list.reduce((n,x)=>n+(Number(x.amount)||0),0))} ج</small></h3><div class="btns" style="margin:0 0 8px"><button class="btn p" onclick="O2.addExpense()">➕ مصروف جديد</button></div>${rows || '<div class="empty">مفيش مصاريف الشهر ده</div>'}</div>`;
  }
  const allToday = branches().reduce((arr,b)=> arr.concat(todaySales(b, t0)), []);
  const summary = `<div class="card"><h3>📊 كل الفروع النهاردة <small>${n0(sumTotal(allToday.filter(s=>!s.reversed&&!s.isReversal)))} ج</small></h3><div class="hint">اضغط أي فرع تحت لتفاصيل يومه وأي يوم تاني</div></div>` + paymentSummaryHtml(allToday);
  const cards = branches().map(b=>{ const t = todaySales(b, t0); const y = todaySales(b, y0); const pb = payBreak(t);
    const exp = D.expenses.filter(x=> x.branch===b && x.ts >= t0).reduce((n,x)=> n + (Number(x.amount)||0), 0);
    const adv = D.advances.filter(x=> x.branch===b && x.ts >= t0 && String(x.source||'').indexOf('staff_order')!==0).reduce((n,x)=> n + (Number(x.amount)||0), 0);
    const cash = Number(pb.cash)||0; const drawer = cash - exp - adv;
    const parts = Object.entries(pb).filter(([k,v])=> v).map(([k,v])=> (PAY_AR[k]||k)+' '+n0(v)).join(' · ');
    return `<div class="card" onclick="O2.go('branch','${esc(b)}')" style="cursor:pointer"><h3>📍 ${esc(b)} <small>${t.length} فاتورة · افتح ›</small></h3><div class="grid2"><div class="kpi"><small>النهاردة</small><b>${n0(sumTotal(t))}</b></div><div class="kpi"><small>امبارح كله</small><b>${n0(sumTotal(y))}</b></div></div><div class="hint">${parts || '—'}</div>
      <div class="hint">💵 الكاش المتوقع في الدرج: <b class="money">${n0(drawer)}</b> = كاش ${n0(cash)}${exp?' − مصاريف '+n0(exp):''}${adv?' − سلف '+n0(adv):''}</div></div>`; }).join('');
  return seg + summary + cards;
}
function paySheet(empId){
  const e = empById(empId); if(!e) return; const r = payPeriod(); const label = O2Pay.monthLabel(r.start); const c = salaryOf(e, r); const bon = bonusesOf(e, r); const cm = commOf(e, r); const paid = paidOf(e, label); const net = Math.round((c.netSalary + bon)*100)/100;
  const row = (l, v, cls)=>`<div class="row" style="cursor:default"><div class="n"><small style="font-size:12.5px;color:var(--ink)">${l}</small></div><b class="money ${cls||''}">${v}</b></div>`;
  const bankLine = c.bank ? `رصيد الوقت ${TimeBank.fmtMin(c.bank.balanceMin)} · ${c.bank.lateCount} تأخير${c.bank.otherDays?' · '+c.timeCreditDays+' يوم بريك/تبديل':''}` : `رصيد وقت ${c.timeCreditHours} س = ${c.timeCreditDays} يوم`;
  sheet(`<h2>💼 ${esc(e.name)} · ${esc(label)}</h2><div class="hint">${esc(e.branch||'')} · أساسي ${n0(e.baseSalary)} · أيام العمل ${c.elapsedWorkDays} · حضور ${c.attendedDays}${c.incompleteShifts&&c.incompleteShifts.length?' · ⚠️ '+c.incompleteShifts.length+' شيفت مفتوح':''}</div>
    ${row('الأساسي للفترة', n0(c.proratedBase))}
    ${c.overtimePay?row('أوفرتايم '+TimeBank.fmtMin(c.overtimeMinutes), '+'+n0(c.overtimePay), 'up'):''}
    ${c.dayOffBonusAmount?row('شغل يوم الإجازة', '+'+n0(c.dayOffBonusAmount), 'up'):''}
    ${bon?row('حوافز أسبوعية معتمدة', '+'+n0(bon), 'up'):''}
    ${c.deductionAmount?row('غياب '+c.extraOffDays+' يوم'+(c.absenceDates&&c.absenceDates.length?' ('+c.absenceDates.map(x=>x.date||x).join('، ')+')':''), '−'+n0(c.deductionAmount), 'dn'):''}
    ${c.timeCreditDeduction?row(bankLine, '−'+n0(c.timeCreditDeduction), 'dn'):row(bankLine, '0')}
    ${c.adminDeductions?row('خصومات إدارية', '−'+n0(c.adminDeductions), 'dn'):''}
    ${c.advancesTotal?row('سلف'+(c.advOrders?' (كاش '+n0(c.advCash)+' · مشتريات '+n0(c.advOrders)+')':''), '−'+n0(c.advancesTotal), 'dn'):''}
    <div class="row" style="cursor:default;border-top:2px solid var(--ink)"><div class="n"><b>صافي المرتب</b></div><b class="money" style="font-size:20px">${n0(net)}</b></div>
    ${cm.rate?row('⭐ عمولة الشهر · '+cm.pointsMonth+' نقطة × '+cm.rate+(cm.pointsAlreadyPaid?' (اتدفع '+cm.pointsAlreadyPaid+')':''), (cm.newAmount?'+':'')+n0(cm.newAmount), 'up'):'<div class="hint">⚠️ سعر النقطة مش متظبط للفرع (من sales → الإعدادات)</div>'}
    <div class="btns">${paid?`<span class="pill p-good">✅ اتصرف ${n0(paid.amount)} ج · ${caiKey(paid.paidAt)}</span>`:`<button class="btn g" onclick="O2.paySalary('${e.id}',${net})">💵 صرف المرتب ${n0(net)}</button>`}
      ${cm.newAmount>0?`<button class="btn p" onclick="O2.payComm('${e.id}',${cm.newPoints},${cm.newAmount},'${label}')">⭐ ادفع العمولة ${n0(cm.newAmount)}</button>`:''}
      <button class="btn" onclick="O2.addAdvance('${e.id}')">➕ سلفة</button><button class="btn" onclick="O2.addDeduction('${e.id}')">➖ خصم</button><button class="btn" onclick="O2.go('emp','${e.id}');O2.closeSheet()">👤 الملف</button></div>`);
}
function payNet(e, r){ return Math.round((salaryOf(e, r).netSalary + bonusesOf(e, r))*100)/100; }
async function paySalary(empId, amount){
  const e = empById(empId); if(!e) return; const r = payPeriod(); const label = O2Pay.monthLabel(r.start);
  if(!(await freshForPay())) return;
  const nowNet = payNet(e, r); if(Math.abs(nowNet - amount) > 0.5){ toast('المرتب اتحدّث لـ ' + n0(nowNet) + ' ج — راجعه واصرف تاني'); paySheet(empId); return; }
  if(new Date() < r.end && !confirm('الشهر لسه مخلصش — تصرف دلوقتي؟')) return;
  if(!confirm('تأكيد صرف ' + n0(amount) + ' ج لـ ' + e.name + ' عن ' + label + '؟')) return;
  const ref = db.collection('sales_salary_payments').doc(String(e.id).replace(/[^A-Za-z0-9_-]/g,'_') + '_' + label.replace(/[^A-Za-z0-9_-]/g,'_'));
  try{ await db.runTransaction(async tx=>{ const s = await tx.get(ref); if(s.exists) throw new Error('__PAID__'); tx.set(ref, { employeeId:e.id, employeeName:e.name, branch:e.branch, periodLabel:label, amount, paidAt: Date.now(), paidFrom:'office2' }); }); toast('اتصرف ✅'); closeSheet(); }
  catch(err){ toast(err && err.message==='__PAID__' ? 'اتصرف قبل كده — مش هيتسجل مرتين' : 'تعذر: ' + (err && err.code)); }
}
let _payCommBusy = {};
async function payComm(empId, pts, amount, label){ const e = empById(empId); if(!e) return; if(!(await freshForPay())) return; { const cm = commOf(e, payPeriod()); if(Math.abs(cm.newAmount - amount) > 0.009){ toast('العمولة اتحدّثت — راجعها وادفع تاني'); paySheet(empId); return; } } const _k = empId + '|' + label; if(_payCommBusy[_k]){ toast('العمولة دي لسه بتتسجل…'); return; } if(!(Number(amount) > 0)){ toast('مفيش عمولة مستحقة'); return; } if(!confirm('دفع ' + n0(amount) + ' ج عمولة لـ ' + e.name + ' عن ' + pts + ' نقطة (' + label + ')؟')) return; _payCommBusy[_k] = true; setTimeout(()=>{ delete _payCommBusy[_k]; }, 8000); /* v17: ضغطتين ورا بعض = دفعة واحدة */ try{ await db.collection('sales_commission_payments').add({ employeeId:e.id, employeeName:e.name, branch:e.branch, monthLabel:label, pointsCount:pts, commissionAmount:amount, paidAt: Date.now(), paidFrom:'office2' }); toast('اتدفعت ✅'); closeSheet(); }catch(err){ toast('تعذر: ' + (err && err.code)); } }
function addAdvance(empId){ const e = empById(empId); if(!e) return; const v = prompt('مبلغ السلفة لـ ' + e.name + ':'); if(v===null) return; const amount = Math.round((Number(v)||0)*100)/100; if(!(amount>0)){ toast('مبلغ مش صح'); return; } const reason = prompt('السبب:') || ''; if(!reason){ toast('لازم سبب'); return; }
  db.collection('sales_advances').add({ employeeId:e.id, employeeName:e.name, branch:e.branch, amount, date: caiKey(Date.now()), ts: Date.now(), reason, manual:true, source:'owner_manual' }).then(()=>{ toast('اتسجلت السلفة ✅'); closeSheet(); }).catch(err=> toast('تعذر: ' + (err && err.code))); }
function addDeduction(empId){ const e = empById(empId); if(!e) return; const v = prompt('مبلغ الخصم بالجنيه لـ ' + e.name + ':'); if(v===null) return; const amount = Math.round((Number(v)||0)*100)/100; if(!(amount>0)){ toast('مبلغ مش صح'); return; } const reason = prompt('السبب (بيظهر في كشف المرتب):') || ''; if(!reason){ toast('لازم سبب'); return; }
  db.collection('sales_deductions').add({ employeeId:e.id, employeeName:e.name, branch:e.branch, type:'manual_money', mode:'money', amount, date: caiKey(Date.now()), ts: Date.now(), reason, manual:true, source:'owner_manual' }).then(()=>{ toast('اتسجل الخصم ✅'); closeSheet(); }).catch(err=> toast('تعذر: ' + (err && err.code))); }
function addExpense(){ const amount = Math.round((Number(prompt('المبلغ:'))||0)*100)/100; if(!(amount>0)) return; const note = prompt('إيه المصروف؟') || ''; if(!note) return; const bs = branches(); const bi = bs.length>1 ? prompt('الفرع: ' + bs.map((b,i)=> (i+1)+' = '+b).join(' · ') + ' (فاضي = عام)') : '1'; const branch = bi && bs[Number(bi)-1] ? bs[Number(bi)-1] : null;
  const now = Date.now(); const p = caiParts(now); db.collection('office_expenses').add({ amount, note, branch, ts: now, month: p.y + '-' + String(p.m).padStart(2,'0'), source:'office2' }).then(()=> toast('اتسجل ✅')).catch(err=> toast('تعذر: ' + (err && err.code))); }

/* ---------- ٦) 🛡️ الحماية — كشف السرقة والنشاط المريب على الكاشير (قرار المالك 10-10) ----------
   مش لوج: قواعد بتقرا الفواتير + أحداث الكاشير + السلة، وكل حالة معاها 📸 لقطات الفاتورة و🎥 فيديو الكاميرا في نفس الدقيقة.
   القواعد: الدرج اتفتح من غير بيع · أصناف اتضربت واتمسحت والعميل خرج من غير فاتورة · خصم يدوي/تعديل سعر لفاتورة من غير عميلة ·
   استبدال نقط (تأكد إن العميلة موجودة + رقم مرتبط بموظفة) · مرتجع من غير فاتورة أصلية · عكس فاتورة · بيع بعد ميعاد القفل. */
let shDays = 7, shFilter = 'all', shQ = '', shBranch = ''; const sh = { events:[], raw:[], loadedSince:0, loading:false, err:null, cases:{}, cust:{}, custLoading:{} };
const SH_TYPES = ['item_removed','item_removed_late','item_qty_reduced','manual_drawer_open','cart_abandoned','manual_discount','cart_item_edited','same_day_reversal','card_overcharge_saved','customer_points_edit','redeem_value_mismatch','inventory_wiped','inventory_branch_catalog_replace'];
const SH_RULE = {
  drawer:   { icon:'🗄️', t:'الدرج اتفتح من غير بيع', w:2 },
  removed:  { icon:'🗑️', t:'قطع اتمسحت من السلة', w:1 },
  wiped:    { icon:'🛒', t:'أصناف اتضربت واتمسحت — العميل خرج من غير فاتورة؟', w:3 },
  discount: { icon:'🏷️', t:'خصم/تعديل سعر لفاتورة من غير عميلة', w:2 },
  redeem:   { icon:'🎁', t:'استبدال نقط يدوي من الكاشير — من غير طلب من التطبيق', w:2 },
  phone:    { icon:'📱', t:'رقم عميلة مرتبط بموظفة واحدة', w:3 },
  return:   { icon:'↩️', t:'فلوس اترجعت من غير فاتورة أصلية', w:3 },
  reversal: { icon:'🔁', t:'فاتورة اتعكست بالكامل بعد الدفع', w:2 },
  overcharge:{ icon:'💳', t:'الماكينة خدت أكتر من الفاتورة', w:3 },
  points:   { icon:'👤', t:'رصيد نقط عميلة اتغيّر يدوي', w:2 },
  redeemReq:{ icon:'📲', t:'طلب استبدال من التطبيق أرقامه مش مطابقة', w:1 },
  stock:    { icon:'📦', t:'مسح/استبدال مخزون الفرع', w:4 },
  hours:    { icon:'🌙', t:'بيع بعد ميعاد القفل', w:1 }
};
const SH_SITES = [ { k:/madinaty|مدينتي/i, id:'madinaty', gateway:'https://cctv-madinaty.echarpe.store', cam:'4', q:360 }, { k:/glow/i, id:'glow', gateway:'https://cctv-glow.echarpe.store', cam:'1', q:480 }, { k:/rehab|الرحاب/i, id:'rehab', gateway:'https://cctv-rehab.echarpe.store', cam:'1', q:480 } ];
function siteOf(branch){ return SH_SITES.find(x=> x.k.test(String(branch||''))) || null; }
async function loadShield(days){
  const since = Date.now() - days*DAY; if(sh.loading || (sh.loadedSince && sh.loadedSince <= since)) return;
  sh.loading = true; render();
  try{
    // ١) أحداث الكاشير
    let last = null; const until = sh.loadedSince || null;
    for(let i = 0; i < 40; i++){ let q = db.collection('pos_activity_log').where('ts','>=',since).orderBy('ts','desc'); if(until) q = q.where('ts','<',until); if(last) q = q.startAfter(last); q = q.limit(500); const snap = await q.get(); if(snap.empty) break; snap.docs.forEach(d=>{ const r = Object.assign({ id:d.id }, d.data()); if(r.type !== 'print_latency' && !sh.raw.some(x=>x.id===r.id)) sh.raw.push(r); if(SH_TYPES.includes(r.type) && !sh.events.some(x=>x.id===r.id)) sh.events.push(r); }); last = snap.docs[snap.docs.length-1]; if(snap.size < 500) break; }
    // ٢) فواتير كل يوم في النافذة (كاش)
    for(let d = 0; d < days; d++) await loadDay(caiKey(since + d*DAY + 3600000));
    // ٣) قرارات المالك على الحالات
    try{ const cs = await db.collection('office_cases').where('ts','>=',since).get(); cs.forEach(d=>{ sh.cases[d.id] = d.data(); }); }catch(e){}
    sh.loadedSince = since; sh.err = null;
  }catch(e){ sh.err = e && (e.code||e.message); }
  sh.loading = false; render();
}
function windowSales(since){ const m = {}; Object.keys(dayCache).forEach(k=>{ (dayCache[k].rows||[]).forEach(s=>{ if(saleMs(s) >= since) m[s.id] = s; }); }); D.sales.forEach(s=>{ if(saleMs(s) >= since) m[s.id] = s; }); return Object.values(m); }
function shiftHours(branch){ const defs = shiftDefs(branch); let a = 24*60, b = 0; Object.values(defs).forEach(d=>{ if(!d || !/^\d{1,2}:\d{2}$/.test(d.start||'') || !/^\d{1,2}:\d{2}$/.test(d.end||'')) return; a = Math.min(a, hm2min(d.start)); let e = hm2min(d.end); if(e <= hm2min(d.start)) e += 1440; b = Math.max(b, e); }); return b > 0 ? { open:a, close:b } : null; }
function buildCases(since){
  const out = []; const sales = windowSales(since); const ev = sh.events.filter(e=> e.ts >= since);
  const saleBySid = {}; sales.forEach(s=>{ if(s.cartSid) saleBySid[s.cartSid] = s; });
  const pushRaw = (rule, id, o)=> out.push(Object.assign({ rule, id: rule + '_' + id, w: SH_RULE[rule].w }, o));
  const push = (rule, id, o)=> pushRaw(rule, id, Object.assign({ phone: (o && o.invoice && o.invoice.customerPhone) || '' }, o));
  ev.forEach(e=>{
    const push = (rule, id, o)=> pushRaw(rule, id, Object.assign({ ev:e, phone: e.phone || e.customerPhone || '' }, o));
    const near = (ms)=> sales.some(s=> s.branch===e.branch && Math.abs(saleMs(s) - e.ts) <= ms);
    if(e.type==='manual_drawer_open' && !near(3*60000)) push('drawer', e.id, { ts:e.ts, branch:e.branch, emp:e.employeeName, text:'الدرج اتفتح يدوي ومفيش أي بيع قبلها أو بعدها بـ3 دقايق', eventId:e.cctvEventId });
    if(e.type==='cart_abandoned' && (Number(e.value)||0) >= 50){ const v = Number(e.value)||0; const sold = sales.some(s=> s.branch===e.branch && saleMs(s) > e.ts && saleMs(s) <= e.ts + 15*60000 && Math.abs((Number(s.total)||0) - v) <= v*0.25); if(!sold) push('wiped', e.id, { ts:e.ts, branch:e.branch, emp:e.employeeName, amount:v, text:`سلة ${e.itemCount||0} صنف بقيمة ${n0(v)} ج اتمسحت ومفيش فاتورة قريبة من المبلغ ده في الربع ساعة اللي بعدها`, eventId:e.cctvEventId }); }
    if(e.type==='manual_discount' || e.type==='cart_item_edited'){ const s = e.sid && saleBySid[e.sid]; if(s && !s.customerPhone){ const lowered = e.type==='manual_discount' || (Number(e.to)||0) < (Number(e.from)||0); if(lowered) push('discount', e.id, { ts:e.ts, branch:e.branch, emp:e.employeeName, invoice:s, amount:Number(s.total)||0, text: e.type==='manual_discount' ? `خصم يدوي ${e.pct}% على فاتورة #${s.invoiceNo||''} (${n0(s.total)} ج) من غير رقم عميلة` : `سعر «${esc(e.name||'')}» اتعدّل من ${n0(e.from)} لـ ${n0(e.to)} في فاتورة #${s.invoiceNo||''} من غير رقم عميلة`, eventId:e.cctvEventId }); } }
    if(e.type==='same_day_reversal') push('reversal', e.id, { ts:e.ts, branch:e.branch, emp:e.employeeName, amount:Number(e.total)||0, text:`فاتورة #${e.invoiceNo||''} اتعكست بالكامل — ${n0(e.total)} ج`, eventId:e.cctvEventId });
    if(e.type==='card_overcharge_saved') push('overcharge', e.id, { ts:e.ts, branch:e.branch, emp:e.employeeName, amount:Number(e.diff)||0, text:`الماكينة خدت ${n0(e.charged)} على فاتورة ${n0(e.total)} (فرق ${n0(e.diff)} ج)`, invoiceCode:e.invoiceCode, eventId:e.cctvEventId });
    if(e.type==='customer_points_edit') push('points', e.id, { ts:e.ts, branch:e.branch, emp:e.employeeName, amount:0, text:`${esc(e.employeeName||'موظفة')} غيّرت رصيد نقط العميلة ${esc(e.phone||'')} يدوي من ملفها على الكاشير: كان ${e.from} وبقى ${e.to} (${e.diff>0?'+':''}${e.diff} نقطة)${e.reason?' · السبب اللي اتكتب: «'+esc(e.reason)+'»':' · من غير سبب'}`, eventId:e.cctvEventId });
    if(e.type==='redeem_value_mismatch') push('redeemReq', e.id, { ts:e.ts, branch:e.branch, emp:e.employeeName, text:`العميلة ${esc(e.phone||'')} طلبت من التطبيق تستبدل ${e.reqPoints} نقطة بـ${n0(e.reqValue)} ج — والصح حسب رصيدها (${e.balance}) والإعدادات ${e.sanePoints} نقطة بـ${n0(e.saneValue)} ج. الكاشير اتعرض عليه الرقم الصح بس.`, eventId:e.cctvEventId });
    if(e.type==='inventory_wiped' || e.type==='inventory_branch_catalog_replace') push('stock', e.id, { ts:e.ts, branch:e.branch, emp:e.employeeName, text: e.type==='inventory_wiped' ? `مخزون الفرع اتمسح (${e.count||0} صنف)` : 'كتالوج الفرع اتستبدل', eventId:e.cctvEventId });
  });
  // 🗑️ مسح قطع من السلة — حالة واحدة لكل سلة (sid): إيه اللي اتشال، قعد قد إيه، واتعملت فاتورة ولا لأ
  const carts = {};
  ev.filter(e=> e.type==='item_removed' || e.type==='item_removed_late' || e.type==='item_qty_reduced').forEach(e=>{ const k = e.sid || e.id; const c = carts[k] = carts[k] || { k, sid:e.sid, branch:e.branch, emp:e.employeeName, ts:0, first:e.ts, lines:[], value:0, late:0, eventId:e.cctvEventId }; c.lines.push(e); c.value += Number(e.value)||0; if(e.type==='item_removed_late') c.late++; c.ts = Math.max(c.ts, e.ts); c.first = Math.min(c.first, e.ts); if(!c.eventId && e.cctvEventId) c.eventId = e.cctvEventId; });
  Object.values(carts).forEach(c=>{
    const sale = c.sid && saleBySid[c.sid]; const settled = Date.now() - c.ts > 15*60000;
    const noInv = !sale && c.sid && settled && !sales.some(s=> s.branch===c.branch && saleMs(s) > c.first && saleMs(s) <= c.ts + 15*60000);
    const items = c.lines.map(e=> esc(e.name||e.barcode||'صنف') + (Number(e.qty)>1?' ×'+e.qty:'') + (e.type==='item_removed_late'?' ⏱'+Math.round((Number(e.inCartSec)||0)/60)+'د':'')).join('، ');
    const w = noInv ? 4 : (c.late ? 2 : 1);
    const head = noInv ? 'اتمسحوا والسلة خرجت من غير فاتورة' : (sale ? 'اتمسحوا قبل فاتورة #' + (sale.invoiceNo||'') + ' (' + n0(sale.total) + ' ج)' : 'اتمسحوا من السلة');
    out.push({ rule:'removed', id:'removed_' + c.k, evs:c.lines, ev:c.lines[0], phone: (sale && sale.customerPhone) || '', w, ts:c.ts, branch:c.branch, emp:c.emp, amount:c.value, invoice: sale || null, eventId:c.eventId, text:`${c.lines.length} ${c.lines.length>1?'قطع':'قطعة'} بـ${n0(c.value)} ج ${head}: ${items}${c.late?' — ⏱ = فضلت في السلة أكتر من دقيقة ونص قبل ما تتشال':''}` });
  });
  // من الفواتير نفسها
  const byPhone = {};
  sales.forEach(s=>{
    const emp = s.employeeName || s.employee || s.seller || '';
    // 📲 v764: الاستبدال الطبيعي = العميلة بتطلبه من تطبيقها (يعني هي اللي وافقت) — الحالة بس لو الكاشير استبدل يدوي
    if(s.pointsRedeemed > 0 && !s.isReversal && s.redeemSource === 'manual') push('redeem', s.id, { ts:saleMs(s), branch:s.branch, emp, invoice:s, amount:Number(s.total)||0, text:`${esc(emp||'الكاشير')} استبدلت ${s.pointsRedeemed} نقطة من رصيد العميلة ${esc(s.customerPhone||'')} يدوي من زرار «🎁 استبدال نقط» في فاتورة #${s.invoiceNo||''} (${n0(s.total)} ج) — من غير ما العميلة تطلب من تطبيقها` });
    const retNoInv = (s.items||[]).filter(it=> it && it.isReturn && !it.fromInvoice && !it.fromInvoiceId && !it.fromInvoiceCode);
    if(retNoInv.length && (Number(s.total)||0) < 0) push('return', s.id, { ts:saleMs(s), branch:s.branch, emp, invoice:s, amount:Math.abs(retNoInv.reduce((n,it)=> n + (Number(it.price)||0)*(Number(it.qty)||1), 0)), text:`مرتجع ${retNoInv.length} صنف من غير فاتورة أصلية في #${s.invoiceNo||''}: ${retNoInv.map(it=> esc(it.name||'')).join('، ')}` });
    if(s.isReversal && !ev.some(e=> e.type==='same_day_reversal' && String(e.invoiceNo)===String(s.invoiceNo))) push('reversal', s.id, { ts:saleMs(s), branch:s.branch, emp, invoice:s, amount:Math.abs(Number(s.total)||0), text:`فاتورة اتعكست — ${n0(Math.abs(s.total))} ج` });
    if(s.customerPhone && emp){ const k = s.branch + '|' + s.customerPhone; byPhone[k] = byPhone[k] || { emps:new Set(), n:0, phone:s.customerPhone, branch:s.branch, last:s, ts:saleMs(s) }; byPhone[k].emps.add(emp); byPhone[k].n++; byPhone[k].ts = Math.max(byPhone[k].ts, saleMs(s)); }
    const sh_ = D.settings[s.branch] ? shiftHours(s.branch) : null; if(sh_){ const p = caiParts(saleMs(s)); let m = p.h*60 + p.mi; if(m < sh_.open - 60) m += 1440; if(m > sh_.close + 60 || m < sh_.open - 30) push('hours', s.id, { ts:saleMs(s), branch:s.branch, emp, invoice:s, amount:Number(s.total)||0, text:`فاتورة #${s.invoiceNo||''} الساعة ${hm(saleMs(s))} برّه مواعيد الفرع` }); }
  });
  Object.values(byPhone).forEach(x=>{ if(x.n >= 4 && x.emps.size === 1) push('phone', x.branch + '_' + x.phone, { ts:x.ts, branch:x.branch, emp:[...x.emps][0], invoice:x.last, text:`رقم ${esc(x.phone)} اتحط على ${x.n} فواتير كلها مع نفس الموظفة` }); });
  // تكرار نفس القاعدة لنفس الموظفة في الأسبوع = خطورة أعلى
  const rep = {}; out.forEach(c=>{ const k = c.rule + '|' + c.emp; rep[k] = (rep[k]||0) + 1; });
  out.forEach(c=>{ c.score = c.w + (rep[c.rule + '|' + c.emp] >= 3 ? 2 : 0) + ((c.amount||0) >= 1000 ? 1 : 0); c.decision = (sh.cases[c.id]||{}).status || ''; });
  out.sort((a,b)=> (b.ts||0) - (a.ts||0)); sh.byId = {}; out.forEach(c=>{ sh.byId[c.id] = c; }); return out;
}
function rActivity(){
  head(`<button class="back" onclick="O2.go('more')">‹</button> 🛡️ الحماية`, 'نشاط مريب على الكاشير · آخر ' + shDays + ' يوم');
  const since = Date.now() - shDays*DAY;
  if(!sh.loading && (!sh.loadedSince || sh.loadedSince > since)) setTimeout(()=> loadShield(shDays), 0);
  const qn = String(shQ||'').trim().toLowerCase();
  const all = buildCases(since).filter(c=> (!shBranch || c.branch===shBranch) && (!qn || [c.emp, c.branch, c.text, (c.invoice&&c.invoice.invoiceNo)].some(x=> String(x||'').toLowerCase().includes(qn)))); const open = all.filter(c=> c.decision !== 'ok');
  fetchCusts(all.map(c=> c.phone));
  const brs = [...new Set(sh.events.map(e=>e.branch).concat(branches()).filter(Boolean))].sort();
  const searchBar = `<div class="card full" style="padding:8px"><input id="shSearch" value="${esc(shQ)}" placeholder="🔍 اسم الموظفة أو الفرع أو رقم فاتورة" oninput="O2.shSearch(this.value)" style="width:100%;padding:10px;border:1px solid var(--line);border-radius:12px;font-size:14px"><div class="btns" style="margin-top:6px"><button class="btn ${!shBranch?'p':''}" onclick="O2.shBranch('')">كل الفروع</button>${brs.map(b=>`<button class="btn ${shBranch===b?'p':''}" onclick="O2.shBranch('${esc(b)}')">${esc(String(b).replace('echarpe ',''))}</button>`).join('')}</div></div>`;
  const rules = Object.keys(SH_RULE).filter(r=> open.some(c=> c.rule===r));
  const chips = `<div class="seg full" style="flex-wrap:wrap"><button class="${shFilter==='all'?'on':''}" onclick="O2.shFilter('all')">الكل ${open.length}</button>${rules.map(r=>`<button class="${shFilter===r?'on':''}" onclick="O2.shFilter('${r}')">${SH_RULE[r].icon} ${open.filter(c=>c.rule===r).length}</button>`).join('')}<button class="${shFilter==='ok'?'on':''}" onclick="O2.shFilter('ok')">✓ اتراجعت ${all.length-open.length}</button></div>`;
  // خطورة الموظفين
  const risk = {}; open.forEach(c=>{ if(!c.emp) return; risk[c.emp] = risk[c.emp] || { s:0, n:0, b:c.branch }; risk[c.emp].s += c.score; risk[c.emp].n++; });
  const top = Object.entries(risk).sort((a,b)=> b[1].s - a[1].s).slice(0,5);
  const sum = `<div class="card"><h3>📊 آخر ${shDays} يوم <small>${open.length} حالة مفتوحة</small></h3><div class="kpis">${rules.slice(0,6).map(r=>`<div class="kpi" onclick="O2.shFilter('${r}')"><small>${SH_RULE[r].icon} ${SH_RULE[r].t.split(' — ')[0].slice(0,18)}</small><b>${open.filter(c=>c.rule===r).length}</b></div>`).join('') || '<div class="empty" style="grid-column:1/-1">مفيش حالات 🎉</div>'}</div>${top.length?`<div class="sec">🚩 أعلى خطورة</div>${top.map(([n,x])=>`<div class="row" style="cursor:default"><div class="n"><b>${esc(n)}</b><small>${esc(String(x.b||'').replace('echarpe ',''))} · ${x.n} حالة</small></div><span class="pill ${x.s>=8?'p-bad':(x.s>=4?'p-warn':'p-gray')}">خطورة ${x.s}</span></div>`).join('')}`:''}</div>`;
  const list = (shFilter==='ok' ? all.filter(c=> c.decision==='ok') : open.filter(c=> shFilter==='all' || c.rule===shFilter));
  let lastDay = ''; const feed = list.map(c=>{ const k = caiKey(c.ts); const hd = k !== lastDay ? `<div class="sec">${dayName(c.ts)} ${k.slice(5)}</div>` : ''; lastDay = k; const cls = c.score >= 5 ? '' : (c.score >= 3 ? 'w' : 'i');
    return hd + `<div class="alert ${cls}" style="cursor:default;flex-wrap:wrap"><span style="flex:1;min-width:0"><b>${SH_RULE[c.rule].icon} ${SH_RULE[c.rule].t}</b>${c.decision==='flag'?' <span class="pill p-bad">🚩 مشكلة</span>':''}<br><span style="font-weight:600">${c.text}</span>${c.phone?`<br><small class="tag">👤 ${esc(custName(c.phone)||'عميلة')} · ${esc(c.phone)}</small>`:''}<br><small class="tag">${esc(String(c.branch||'').replace('echarpe ',''))} · ${esc(c.emp||'—')} · ${hm(c.ts)} · خطورة ${c.score}</small></span><span class="btns" style="margin:0;width:100%"><button class="btn p" onclick="O2.shDetail('${esc(c.id)}')">📋 التفاصيل</button><button class="btn" onclick="O2.shVideo('${esc(c.branch)}',${c.ts})">🎥 فيديو</button>${(c.invoice&&c.invoice.invoiceCode)||c.invoiceCode?`<button class="btn" onclick="O2.shShots('${esc((c.invoice&&c.invoice.invoiceCode)||c.invoiceCode)}')">📸 لقطات</button>`:''}${c.invoice?`<button class="btn" onclick="O2.invoiceAny('${c.invoice.id}')">🧾 الفاتورة</button>`:''}${c.decision==='ok'?`<button class="btn" onclick="O2.shDecide('${c.id}','',${c.ts})">↩ افتح تاني</button>`:`<button class="btn g" onclick="O2.shDecide('${c.id}','ok',${c.ts})">✓ عادي</button><button class="btn r" onclick="O2.shDecide('${c.id}','flag',${c.ts})">🚩 مشكلة</button>`}</span></div>`; }).join('');
  return searchBar + chips + sum + `<div class="full">${sh.loading?'<div class="card"><div class="skel"></div><div class="hint">بيقرا فواتير وأحداث ' + shDays + ' يوم…</div></div>':''}${sh.err?`<div class="card"><b style="color:var(--bad)">تعذر التحميل: ${esc(sh.err)}</b></div>`:''}${feed || (sh.loading?'':'<div class="empty">مفيش حالات في الفترة دي 🎉</div>')}<div class="btns"><button class="btn w" onclick="O2.shMore()">⏮ حمّل أسبوع أقدم</button></div></div>`;
}
/* ---------- 📋 تفاصيل الحالة: إيه اللي حصل بالظبط، إزاي، مين العميلة، الفاتورة، واللي حصل في نفس السلة ---------- */
function custName(phone){ const c = sh.cust[phone]; return c ? (c.name || '') : ''; }
function fetchCusts(phones){
  const need = [...new Set(phones.filter(p=> p && !(p in sh.cust) && !sh.custLoading[p]))].slice(0, 40); if(!need.length) return;
  need.forEach(p=>{ sh.custLoading[p] = 1; db.collection('pos_test_customers').doc(String(p)).get().then(d=>{ sh.cust[p] = d.exists ? (d.data()||{}) : null; }).catch(()=>{ sh.cust[p] = null; }).then(()=>{ delete sh.custLoading[p]; clearTimeout(fetchCusts._t); fetchCusts._t = setTimeout(()=>{ if(screenName==='activity') render(); }, 150); }); });
}
const SH_HOW = {
  manual_drawer_open: 'الكاشير داس زرار «🗄️ فتح الدرج» من شاشة البيع. الدرج بيتفتح لوحده مع أي فاتورة كاش — فالفتح اليدوي ده كان من غير فاتورة، ومفيش فاتورة اتحفظت قبله أو بعده بـ3 دقايق في نفس الفرع.',
  cart_abandoned: 'اتضربت أصناف في السلة، وبعدين السلة اتفضّت (فاتورة جديدة / رجوع) من غير ما فاتورة تتحفظ. ومفيش فاتورة بنفس المبلغ تقريبًا اتعملت في الربع ساعة اللي بعدها.',
  item_removed: 'قطعة اتشالت من السلة قبل حفظ الفاتورة.', item_qty_reduced: 'كمية قطعة اتقللت في السلة قبل حفظ الفاتورة.',
  item_removed_late: 'قطعة اتشالت من السلة بعد ما فضلت فيها أكتر من دقيقة ونص — مش مسحة غلط سريعة.',
  manual_discount: 'الكاشير حط خصم بنسبة % يدوي على كل السلة من زرار الخصم — والفاتورة اتحفظت من غير رقم عميلة.',
  cart_item_edited: 'سعر صنف اتغيّر يدوي من شاشة «تعديل الصنف» في السلة — والفاتورة اتحفظت من غير رقم عميلة.',
  same_day_reversal: 'فاتورة اتعكست بالكامل في نفس يوم بيعها: البضاعة رجعت المخزون والنقط اترجعت — والفلوس المفروض رجعت للعميلة.',
  card_overcharge_saved: 'ماكينة الفيزا سحبت من كارت العميلة أكتر من إجمالي الفاتورة — عادةً لإن السلة اتعدّلت بعد السحب. الفرق لازم يترد للعميلة من Paymob.',
  customer_points_edit: 'موظفة بصلاحية «تعديل النقط» فتحت ملف العميلة على الكاشير، ودوست «⚖️ تعديل رصيد النقط» وكتبت رصيد جديد بإيدها (مش من فاتورة).',
  redeem_value_mismatch: 'العميلة طلبت استبدال نقط من تطبيقها، والطلب وصل الكاشير بأرقام مختلفة عن الصح (رصيدها اتغيّر أو إعدادات الاستبدال اتغيّرت بعد الطلب، أو الطلب اتلعب فيه). الكاشير بيعرض الرقم الصح بس — مفيش فلوس اتصرفت غلط لوحدها.',
  inventory_wiped: 'مخزون الفرع كله اتمسح من شاشة الاستيراد على الكاشير.', inventory_branch_catalog_replace: 'كتالوج الفرع اتستبدل بملف من شاشة الاستيراد.'
};
const SH_SALE_HOW = {
  redeem: 'الطريق الطبيعي إن العميلة تطلب الاستبدال من تطبيقها والكاشير يأكّد بس. هنا مشرف/مدير استخدم صلاحية «الاستبدال اليدوي» وخصم النقط من رصيدها من غير طلب منها — اتفرج على الفيديو واتأكد إنها كانت واقفة وموافقة.',
  return: 'فاتورة فيها صنف اتعلّم مرتجع من غير ما يتجاب من فاتورة أصلية، والفاتورة نزلت بالسالب — يعني فلوس طلعت من الدرج للعميلة من غير إثبات إنها اشترت.',
  phone: 'رقم العميلة ده اتحط على 4 فواتير أو أكتر في الأسبوع كلها مع نفس الموظفة — ممكن تكون بتجمّع نقط على رقم واحد.',
  reversal: 'فاتورة اتعكست بالكامل.', hours: 'فاتورة اتعملت برّه مواعيد شيفتات الفرع (أبدر من أول شيفت بنص ساعة أو بعد آخر شيفت بساعة).'
};
const SH_FIELDS = { name:'الصنف', barcode:'الكود', qty:'الكمية', price:'السعر', value:'القيمة', inCartSec:'فضلت في السلة', how:'اتشالت إزاي', qtyBefore:'الكمية قبل', qtyAfter:'الكمية بعد', pct:'النسبة', from:'من', to:'لـ', diff:'الفرق', reason:'السبب اللي اتكتب', phone:'رقم العميلة', customerPhone:'رقم العميلة', field:'رصيد', invoiceNo:'رقم الفاتورة', invoiceCode:'كود الفاتورة', total:'إجمالي الفاتورة', charged:'اتسحب من الكارت', cause:'السبب', txnId:'رقم عملية Paymob', itemCount:'عدد الأصناف', firstItemAt:'أول صنف اتضرب', cartCount:'عدد سطور السلة', reqPoints:'النقط في طلب التطبيق', reqValue:'القيمة في طلب التطبيق', sanePoints:'النقط الصح', saneValue:'القيمة الصح', balance:'رصيدها وقتها', count:'عدد الأصناف', fileItems:'أصناف الملف', newItems:'جديد', updatedItems:'اتحدّث', removedMissing:'اتشال', by:'اتعمل بحساب' };
function shFieldVal(k, v){
  if(v == null || v === '') return '';
  if(k==='inCartSec') return Math.floor(v/60) ? Math.floor(v/60) + ' د ' + (v%60) + ' ث' : v + ' ث';
  if(k==='firstItemAt') return hm(v);
  if(k==='field') return v==='points_glow' ? 'نقط Glow' : 'نقط echarpe';
  if(['price','value','total','charged','reqValue','saneValue'].includes(k)) return n0(v) + ' ج';
  if(k==='pct') return v + '%';
  return String(v);
}
function shEventRows(e){
  const skip = { type:1, branch:1, employeeId:1, employeeName:1, sid:1, ts:1, cctvEventId:1, id:1, isReturn:1, causeSum:1, causeExact:1 };
  return Object.keys(e).filter(k=> !skip[k] && e[k] != null && e[k] !== '' && typeof e[k] !== 'object').map(k=>`<div class="row" style="cursor:default;padding:6px 0"><div class="n"><small>${esc(SH_FIELDS[k]||k)}</small></div><b style="font-size:13px">${esc(shFieldVal(k, e[k]))}</b></div>`).join('');
}
const SH_TL = { sale_saved:'💾 الفاتورة اتحفظت', manual_drawer_open:'🗄️ فتح الدرج يدوي', cart_abandoned:'🛒 السلة اتفضّت من غير فاتورة', item_removed:'🗑️ قطعة اتشالت', item_removed_late:'🗑️⏱ قطعة اتشالت متأخر', item_qty_reduced:'➖ كمية اتقللت', manual_discount:'🏷️ خصم يدوي', cart_item_edited:'✏️ سعر اتعدّل', manual_redeem:'✋ استبدال نقط يدوي', card_overcharge_saved:'💳 سحب زيادة', redeem_value_mismatch:'📲 طلب استبدال مش مطابق', customer_points_edit:'👤 تعديل نقط', same_day_reversal:'🔁 عكس فاتورة', basket_suggest_added:'➕ صنف من الاقتراحات' };
function shDetail(id){
  const c = (sh.byId||{})[id]; if(!c) return;
  const e = c.ev || null; const inv = c.invoice || null; const phone = c.phone || '';
  if(phone) fetchCusts([phone]);
  const R = SH_RULE[c.rule]; const how = e ? (SH_HOW[e.type] || '') : (SH_SALE_HOW[c.rule] || '');
  const sid = (e && e.sid) || (inv && inv.cartSid) || '';
  const tl = sid ? sh.raw.filter(x=> x.sid===sid).sort((a,b)=> a.ts-b.ts) : [];
  const cust = phone ? sh.cust[phone] : undefined;
  const custHtml = phone ? `<div class="card" style="margin-top:8px"><h3>👤 العميلة</h3>${cust===undefined?'<div class="skel"></div>':(cust===null?`<div class="hint">الرقم ${esc(phone)} مش متسجل كعميلة</div>`:`<div class="row first" style="cursor:default"><div class="n"><b>${esc(cust.name||'من غير اسم')}</b><small>${esc(phone)}${cust.createdAt?' · مسجّلة من '+esc(caiKey(Number(cust.createdAt.toMillis?cust.createdAt.toMillis():cust.createdAt)||0)):''}</small></div><a class="btn" href="tel:${esc(phone)}">📞</a></div><div class="row" style="cursor:default"><div class="n"><small>رصيد النقط دلوقتي</small></div><b>echarpe ${n0(cust.points||0)} · Glow ${n0(cust.points_glow||0)}</b></div>`)}</div>` : '';
  const invHtml = inv ? `<div class="card" style="margin-top:8px"><h3>🧾 الفاتورة #${esc(inv.invoiceNo||'')} <small>${hm(saleMs(inv))} · ${esc(inv.employee||inv.employeeName||'')}</small></h3>${(inv.items||[]).map(it=>`<div class="row" style="cursor:default;padding:6px 0"><div class="n"><b style="font-size:13px">${esc(it.name||'')}${it.isReturn?' <span class="pill p-bad">مرتجع</span>':''}${it.isRedemption?' <span class="pill p-acc">استبدال</span>':''}</b><small>${esc(it.barcode||'')} · × ${Number(it.qty)||1}</small></div><b class="money">${n0((Number(it.price)||0)*(Number(it.qty)||1))}</b></div>`).join('')}<div class="row" style="cursor:default;border-top:2px solid var(--ink)"><div class="n"><b>الإجمالي</b><small>${Object.entries(inv.payments||{}).filter(([k,v])=>Number(v)).map(([k,v])=> (PAY_AR[k]||k)+' '+n0(v)).join(' · ')}${inv.pointsRedeemed?' · استبدال '+inv.pointsRedeemed+' نقطة'+(inv.redeemSource==='app'?' (📲 طلب من التطبيق)':(inv.redeemSource==='manual'?' (✋ يدوي من الكاشير)':'')):''}</small></div><b class="money">${n0(inv.total)} ج</b></div><div class="btns"><button class="btn" onclick="O2.invoiceAny('${inv.id}')">افتح الفاتورة</button>${inv.invoiceCode?`<button class="btn" onclick="O2.shShots('${esc(inv.invoiceCode)}')">📸 لقطات</button>`:''}</div></div>` : '';
  const lines = (c.evs && c.evs.length > 1 ? c.evs : (e ? [e] : []));
  const factsHtml = lines.length ? `<div class="card" style="margin-top:8px"><h3>🔎 اللي اتسجل من الكاشير</h3>${lines.map((x,i)=> (lines.length>1?`<div class="sec" style="margin-top:${i?10:0}px">${SH_TL[x.type]||x.type} · ${hm(x.ts)}</div>`:'') + shEventRows(x)).join('')}</div>` : '';
  const tlHtml = tl.length > 1 ? `<div class="card" style="margin-top:8px"><h3>🕒 اللي حصل في نفس السلة</h3>${tl.map(x=>`<div class="row" style="cursor:default;padding:6px 0"><div class="n"><b style="font-size:12.5px">${SH_TL[x.type]||esc(x.type)}${x.name?' · '+esc(x.name):''}${x.value?' · '+n0(x.value)+' ج':''}${x.pct?' · '+x.pct+'%':''}</b><small>${esc(x.employeeName||'')}</small></div><span class="tag">${hm(x.ts)}</span></div>`).join('')}${!inv && sid ? '<div class="hint">مفيش فاتورة اتحفظت للسلة دي</div>' : ''}</div>` : '';
  sheet(`<h2>${R.icon} ${R.t}</h2>
    <div class="hint" style="font-size:12px">${dayName(c.ts)} ${caiKey(c.ts)} · ${hm(c.ts)} · ${esc(c.branch||'')} · ${esc(c.emp||'—')} · خطورة ${c.score}</div>
    <div class="card" style="margin-top:8px"><h3>📌 إيه اللي حصل</h3><div style="font-weight:700;font-size:13.5px;line-height:1.8">${c.text}</div>${how?`<div class="hint" style="font-size:12px;line-height:1.8;margin-top:6px">💡 ${how}</div>`:''}</div>
    ${custHtml}${factsHtml}${invHtml}${tlHtml}
    <div class="btns"><button class="btn" onclick="O2.shVideo('${esc(c.branch)}',${c.ts})">🎥 الفيديو وقتها</button>${c.decision==='ok'?'':`<button class="btn g" onclick="O2.shDecide('${esc(c.id)}','ok',${c.ts});O2.closeSheet()">✓ عادي</button><button class="btn r" onclick="O2.shDecide('${esc(c.id)}','flag',${c.ts});O2.closeSheet()">🚩 مشكلة</button>`}</div>`);
  if(phone && cust === undefined) setTimeout(()=>{ if(document.getElementById('sheet').style.display !== 'none') shDetail(id); }, 900);
}
function shVideo(branch, ts){
  const site = siteOf(branch); if(!site){ toast('الفرع ده مفيهوش كاميرات متوصّلة'); return; }
  const at = ts - 20000; const url = site.gateway + '/echarpe-playback/video?camera=' + site.cam + '&atMs=' + at + '&durationSec=60&quality=' + site.q + '&mode=fast&_=' + Date.now();
  sheet(`<h2>🎥 ${esc(branch)} · ${hm(ts)}</h2><div class="hint">كاميرا الكاشير · من 20 ثانية قبل الحدث لـ40 بعده</div><video controls autoplay playsinline style="width:100%;border-radius:12px;background:#000;max-height:60vh" src="${url}"></video><div class="hint">لو الفيديو مش بيفتح: الـgateway بتاع الفرع واقع أو التسجيل أقدم من المتاح</div>`);
}
async function shShots(invoiceCode){
  sheet('<h2>📸 لقطات الفاتورة</h2><div class="skel"></div>');
  try{ const d = await db.collection('pos_cctv_invoice_snapshots').doc(String(invoiceCode)).get(); const x = d.exists ? d.data() : null; const shots = (x && x.shots) || {}; const keys = Object.keys(shots).filter(k=> shots[k] && shots[k].jpegData);
    if(!keys.length){ sheet(`<h2>📸 لقطات الفاتورة ${esc(invoiceCode)}</h2><div class="empty">مفيش لقطات محفوظة للفاتورة دي</div>`); return; }
    sheet(`<h2>📸 ${esc(invoiceCode)}</h2><div class="hint">${keys.length} لقطة · ${esc(x.camera||'')}</div>${keys.map(k=>`<div style="margin:8px 0"><img src="${shots[k].jpegData}" style="width:100%;border-radius:12px;background:#000"><div class="hint">${esc(k)}${shots[k].atMs?' · '+hm(shots[k].atMs):''}</div></div>`).join('')}`);
  }catch(e){ sheet('<h2>📸</h2><div class="empty">تعذر: ' + esc(e && e.code) + '</div>'); }
}
async function shDecide(id, status, ts){
  try{ if(!status){ await db.collection('office_cases').doc(id).delete(); delete sh.cases[id]; } else { await db.collection('office_cases').doc(id).set({ status, ts, at: Date.now(), by:'owner' }); sh.cases[id] = { status, ts }; } render(); }
  catch(e){ toast('تعذر الحفظ: ' + (e && e.code)); }
}
function invoiceAny(id){ const all = windowSales(0); const s = all.find(x=> x.id===id); if(!s) return; const k = bizKey(saleMs(s)); if(!dayCache[k]) dayCache[k] = { rows:[], done:false }; if(!dayCache[k].rows.some(x=>x.id===id)) dayCache[k].rows.push(s); invoiceSheet(k, id); }

/* ---------- ٥) المزيد ---------- */
/* v18 (28-11) — «الكل»: بحث + 4 مجموعات بأسماء قصيرة (كانت قايمة طويلة بشرح تحت كل سطر). الشرح بقى للبحث بس. */
const ALL_GROUPS = [ ['الفروع', ['live','cctv','days','activity','incidents']], ['الموظفين', ['tasks','hire']], ['الفلوس', ['cash','accounts']], ['البضاعة والتقارير', ['short','reports']] ];
function allTiles(){
  const items = { activity: { icon:'🛡️', title:'الحماية', desc:'نشاط مريب على الكاشير بالفيديو واللقطات درج من غير بيع أصناف اتمسحت خصم استبدال نقط مرتجع', n:0 } };
  Object.keys(MODS).forEach(k=>{ const m = MODS[k]; items[k] = { icon: m.icon||'', title: m.title||k, desc: m.desc||'', n: m.badge ? (m.badge()||0) : 0 }; });
  const used = {}; const groups = ALL_GROUPS.map(g=> [g[0], g[1].filter(k=> items[k]).map(k=>{ used[k] = 1; return k; })]);
  const rest = Object.keys(items).filter(k=> !used[k]).sort((a,b)=> ((MODS[a]||{}).order||99) - ((MODS[b]||{}).order||99));
  if(rest.length) groups.push(['تاني', rest]);
  return { items, groups: groups.filter(g=> g[1].length) };
}
O2.pushOn = pushOn;
O2.allFilter = (q)=>{ q = String(q||'').trim().toLowerCase(); let any = 0; const alt = (q && typeof kbSwap === 'function') ? kbSwap(q) : '';   // ⌨️ الكيبورد على اللغة الغلط
  document.querySelectorAll('.all-grp').forEach(g=>{ let n = 0; g.querySelectorAll('.all-t').forEach(t=>{ const k = String(t.dataset.k||'').toLowerCase(); const hit = !q || k.indexOf(q) >= 0 || (alt && k.indexOf(alt) >= 0); t.style.display = hit ? '' : 'none'; if(hit) n++; }); g.style.display = n ? '' : 'none'; any += n; });
  const e = document.getElementById('allEmpty'); if(e) e.style.display = any ? 'none' : 'block'; };
function rMore(){
  head('الكل', '');
  const T = allTiles();
  return `<label class="all-search"><span>🔍</span><input type="search" placeholder="دوّر: كاميرات، حسابات، تاسكات…" aria-label="بحث" oninput="O2.allFilter(this.value)"></label>
    ${T.groups.map(g=> `<div class="all-grp"><div class="all-g">${g[0]}</div><div class="all-grid">${g[1].map(k=>{ const m = T.items[k]; return `<div class="all-t" data-k="${esc(m.title + ' ' + m.desc)}" onclick="O2.go('${k}')"><b>${m.icon} ${esc(m.title)}</b>${m.n ? `<span class="pill p-bad">${m.n}</span>` : ''}</div>`; }).join('')}</div></div>`).join('')}
    <div id="allEmpty" class="all-empty">مفيش نتيجة</div>
    <div class="card">
    ${bioSupported() && gateHash ? (bioRec() ? `<div class="row" onclick="O2.bioForget()"><div class="n"><b>👆 الدخول بالبصمة / Face ID</b><small>مفعّل على الجهاز ده — دوس عشان تشيله</small></div><span class="pill p-good">مفعّل</span></div>` : `<div class="row" onclick="O2.bioEnroll()"><div class="n"><b>👆 الدخول بالبصمة / Face ID</b><small>بدل ما تكتب الكود كل مرة — على الجهاز ده بس</small></div><span class="pill p-acc">فعّل ›</span></div>`) : ''}
    <div class="row" onclick="O2.pushOn()"><div class="n"><b>🔔 إشعارات الموبايل</b><small>رسايل العملاء وتعليقاتهم وطلبات الموظفين — حتى والبرنامج مقفول</small></div><span class="pill ${pushToken() ? 'p-good">مفعّل' : 'p-gray">فعّل ›'}</span></div>
    <div class="row" onclick="O2.oldOffice()"><div class="n"><b>🗂️ Office القديم</b><small>الشاشة القديمة زي ما هي — لو احتجت حاجة لسه مش هنا</small></div><span class="pill p-gray">افتح ›</span></div>
    <div class="row" onclick="O2.logout()"><div class="n"><b>🚪 خروج</b></div></div></div>
    <div class="hint">Office · v9 · البيانات من نفس القاعدة — أي تعديل هنا بيظهر في sales وOffice فورًا</div>`;
}
// 🧰 أدوات مشتركة للموديولات (m-*.js) — نفس الدوال اللي الشاشات الأساسية بتستخدمها
O2.u = { db, auth, D, DAY, GLOW, esc, n0, hm, hm2min, caiParts, caiKey, caiStamp, caiDayStart, sellerOf, bizDayStart, bizKey, bizRange, bizHour: ()=> BIZ_HOUR, saleNet, gcSoldOf, renderNow, caiMonthRange, caiDow, dayName, AR_DAYS, SHIFT_AR, PAY_AR, sheet, closeSheet, toast, render, head, branches, activeEmps, empById, salesCfg, timeCfg, shiftDefs, brandOf, isSetup, loadDay, daysState, dayCache, daySales, saleMs, sumTotal, payBreak, paymentSummaryHtml, topItems, windowSales, invoiceAny, invoiceSheet, siteOf, SH_SITES, openShift, onBreak, go, screen: ()=> screenName, arg: ()=> screenArg, loaded: (k)=> !!LD.done[k] };
O2.notesSeen = notesSeen;
})();
