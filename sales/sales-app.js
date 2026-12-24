// Sales v607 — تحقق من اكتمال الكاش المحلي قبل الاعتماد عليه (نقط/حضور ناقصة على جهاز واحد)
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.13.0/firebase-app.js";
import { getAuth, signInWithEmailAndPassword, onAuthStateChanged, setPersistence, browserLocalPersistence } from "https://www.gstatic.com/firebasejs/10.13.0/firebase-auth.js";
import {
  getFirestore, collection, addDoc, onSnapshot as firebaseOnSnapshot, doc, setDoc, deleteDoc, updateDoc, enableIndexedDbPersistence, getDoc, getDocs, getDocsFromCache, getDocsFromServer, getCountFromServer, query, where, Timestamp, runTransaction,
  // 💬 للشات: chat-staff-ui.js مكتوب compat، فبنعرّضله العمليات دي
  orderBy, limit, writeBatch, increment, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.13.0/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyCa6Qho3IKoKE_jCNHYuFX6rtaV88jekQs",
  authDomain: "customer-feedback-8ac1d.firebaseapp.com",
  projectId: "customer-feedback-8ac1d",
  storageBucket: "customer-feedback-8ac1d.firebasestorage.app",
  messagingSenderId: "408860081491",
  appId: "1:408860081491:web:c5fa8b8e757c13196375a6",
  measurementId: "G-6K33TSHDZ6"
};

// Keep Sales auth completely separate from POS, Office and customer try-on.
// Firebase persists auth by app name; using [DEFAULT] here allowed another
// page on the same origin to replace the branch email session with anonymous.
const app = initializeApp(firebaseConfig, 'sales');
// حساب الفرع (Email/Password) — نفس نظام الكاشير: الجهاز بيدخل مرة واحدة
// وده اللي بيسمحله يكتب الحضور/النقط/المرتبات تحت قواعد الأمان الجديدة.
const _auth = getAuth(app);
const _authPersistenceReady = setPersistence(_auth, browserLocalPersistence).catch((err)=>{
  console.error('sales auth persistence failed', err && err.code);
  return false;
});
window.salesAuthDiagnostics = { appName:'sales', state:'starting', attempts:0, lastError:'', changedAt:Date.now() };

// v559: Firestore listeners must never start before the named Sales session
// finishes restoring. A listener opened while signed out can terminate with
// permission-denied and stays empty even if Auth signs in a moment later.
function decodeSavedSalesLogin(){
  try{
    const raw=localStorage.getItem('sales_dev_cred');
    if(!raw)return null;
    const x=JSON.parse(decodeURIComponent(escape(atob(raw))));
    return x&&x.e&&x.p?x:null;
  }catch(_e){return null;}
}
let _salesBootstrapInProgress=true;
let _salesListenersNeedReload=false;
const _salesInitialAuthReady=_authPersistenceReady.then(()=>new Promise((resolve)=>{
  let done=false,off=()=>{};
  const finish=(user)=>{if(done)return;done=true;try{off();}catch(_e){}resolve(user||null);};
  off=onAuthStateChanged(_auth,(user)=>finish(user),()=>finish(null));
})).then(async(user)=>{
  if(user&&!user.isAnonymous){window.salesAuthDiagnostics.state='connected';return true;}
  const saved=decodeSavedSalesLogin();
  if(!saved){window.salesAuthDiagnostics.state='signed_out';return false;}
  window.salesAuthDiagnostics.state='recovering';
  try{
    await signInWithEmailAndPassword(_auth,saved.e,saved.p);
    window.salesAuthDiagnostics.state='connected';
    return true;
  }catch(err){
    window.salesAuthDiagnostics.lastError=err&&err.code?String(err.code):'';
    console.warn('sales bootstrap relogin failed',err&&err.code);
    return false;
  }
}).finally(()=>{_salesBootstrapInProgress=false;});

// Keep the normal synchronous Firestore unsubscribe contract while delaying
// the actual subscription until initial Sales authentication is settled.
function onSnapshot(){
  const args=Array.from(arguments);
  let stopped=false,unsubscribe=()=>{};
  _salesInitialAuthReady.then(()=>{
    if(stopped)return;
    if(!_auth.currentUser||_auth.currentUser.isAnonymous)_salesListenersNeedReload=true;
    unsubscribe=firebaseOnSnapshot.apply(null,args);
  });
  return ()=>{stopped=true;try{unsubscribe();}catch(_e){}};
}
const db = getFirestore(app);
// 🔗 نعرّض أدوات Firestore على window عشان بلوكات السكريبت التانية في الصفحة تقدر تستخدمها
window.db = db;
window.fbDoc = doc;
window.fbSetDoc = setDoc;
window.fbAddDoc = addDoc;
window.fbUpdateDoc = updateDoc;
window.fbDeleteDoc = deleteDoc;
window.fbCollection = collection;
window.fbWriteBatch = (typeof writeBatch === 'function' ? writeBatch : null);   // v492: قرارات الحضور المركبة تتكتب atomically



/* ============================================================
   💾 v431 Local‑First for Sales
   - render historical datasets from Firestore IndexedDB cache first
   - refresh the long window from server at most once/day/device
   - keep realtime only on a tiny recent window where staff actions matter now
   This cuts the repeated 190-day listener re-reads without losing local history.
   ============================================================ */
const LF431_PREFIX='sales_lf_v431_';
// v604 — إصلاح التاريخ بعد كل تحديث (كان v603 بيتنفّذ مرة واحدة للأبد).
// المشكلة: علامة الـTTL في localStorage بتعيش عبر التحديثات، وبتقول "التاريخ
// طازة" حتى لو الكاش المحلي (IndexedDB) بقى فاضي أو الـpersistence فشلت بعد
// التحديث. النتيجة: التطبيق ميجيبش الـ190 يوم من السيرفر ويكتفي بآخر يومين،
// فالتاريخ يبان مقطوع من يوم التحديث — وده اللي بيتكرر بعد كل تحديث.
// الحل: نربط الإصلاح برقم النسخة، فأي تحديث يجبر تحديث كامل من السيرفر مرة.
const SALES_BUILD='616';
try{
  if(localStorage.getItem('sales_history_repair_build')!==SALES_BUILD){
    Object.keys(localStorage).forEach(k=>{ if(k.indexOf(LF431_PREFIX)===0) localStorage.removeItem(k); });
    localStorage.setItem('sales_history_repair_build',SALES_BUILD);
  }
}catch(_e){}
function lf431Last(k){try{return Number(localStorage.getItem(LF431_PREFIX+k)||0)||0;}catch(e){return 0;}}
function lf431Mark(k){try{localStorage.setItem(LF431_PREFIX+k,String(Date.now()));}catch(e){}}
function lf431Docs(snap){return (snap&&snap.docs?snap.docs:[]).map(d=>lf431Slim({id:d.id,...d.data()}));}
/* 📱 v665 (24-12) — «البرنامج بيعلّق ويقفل خصوصًا على الآيفون».
   صور الحضور/الانصراف/البريك متخزنة نص (base64) جوه نفس مستند الشيفت، وكنا بنشيل 190 يوم منها في الذاكرة
   (عشرات الميجا وبتزيد كل يوم) — الآيفون بيقفل الصفحة لما الذاكرة تعدّي حدّه. دلوقتي الصورة مش بتفضل في الذاكرة:
   بنسيب علامة إن فيه صورة، والصورة نفسها بتتقري لما حد يفتح يومها (loadRowPhotos). المستند في Firestore زي ما هو. */
const _SLIM_PHOTOS=['clockInPhoto','clockOutPhoto','startPhoto','endPhoto'];
function lf431Slim(x){
  _SLIM_PHOTOS.forEach(k=>{ if(typeof x[k]==='string' && x[k].length>200){ x['_has_'+k]=true; delete x[k]; } });
  if(x.confirmed && typeof x.photoURL==='string' && x.photoURL.length>200 && Number(x.submittedAt)<Date.now()-3*864e5){ x._has_photoURL=true; delete x.photoURL; }
  return x;
}
/* تحميل الشيفتات/البريكات/التنفيذات على دفعات أسبوعين ورا بعض — مش 190 يوم بصورهم في لقطة واحدة */
async function lf431Chunked(get,q,name){
  const meta=(typeof _lf431Meta!=='undefined')?_lf431Meta.get(q):null;
  if(!meta || !/^(shifts|breaks|submissions)/.test(String(name))) return get(q);
  const STEP=14*864e5, now=Date.now(), docs=[];
  for(let a=meta.start;a<=now;a+=STEP){
    const last=a+STEP>now;
    const s=await get(last ? query(meta.col,where(meta.field,'>=',a)) : query(meta.col,where(meta.field,'>=',a),where(meta.field,'<',a+STEP)));
    (s.docs||[]).forEach(d=>{ const row=lf431Slim({...d.data()}); docs.push({id:d.id,data:()=>row}); });
  }
  return {docs,size:docs.length,empty:!docs.length};
}
/* 🪦 v628 — شواهد الحذف: الدمج هنا عمره ما بيمسح سطر (حماية التاريخ من v603)، فمستند
   اتمسح عمدًا (حضور اتلغى + رصيد التأخير بتاعه) كان بيفضل في الذاكرة ويتحسب في المرتب
   لحد ما الجهاز يتحدّث مرتين. أي id اتسجل هنا بيتشال من الدمج ٣٠ يوم. */
const LF_TOMB_KEY='sales_tombstones_v1';
function lf431Tombs(){
  try{
    if(typeof localStorage==='undefined') return {};
    const o=JSON.parse(localStorage.getItem(LF_TOMB_KEY)||'{}')||{}, cut=Date.now()-30*864e5; let ch=false;
    Object.keys(o).forEach(k=>{ if(!(Number(o[k])>cut)){ delete o[k]; ch=true; } });
    if(ch) localStorage.setItem(LF_TOMB_KEY,JSON.stringify(o));
    return o;
  }catch(_){ return {}; }
}
function lf431Tombstone(ids){
  try{
    if(typeof localStorage==='undefined') return;
    const o=lf431Tombs(); (ids||[]).forEach(id=>{ if(id) o[String(id)]=Date.now(); });
    localStorage.setItem(LF_TOMB_KEY,JSON.stringify(o));
  }catch(_){}
}
function lf431Merge(base,fresh){
  const t=lf431Tombs();
  const m=new Map(); (base||[]).forEach(x=>{ if(!t[String(x.id)]) m.set(String(x.id),x); }); (fresh||[]).forEach(x=>{ if(!t[String(x.id)]) m.set(String(x.id),x); }); return Array.from(m.values());
}
// v560: the full-history server fetch used to fail silently (bare console.warn)
// with no retry and no visible trace — if it kept failing on a device, that
// device's screens would only ever show whatever the 2-day "recent" listener
// had accumulated since the device started using this build. That reads
// exactly like "history only from the day I updated the app", not a real
// data loss. Two fixes: (1) record diagnostics on window.salesHistoryDiagnostics
// so a failure is visible instead of buried in devtools console, and (2) retry
// once with plain getDocs (covers transient offline blips / server-API edge
// cases) instead of waiting for the next full page reload.
window.salesHistoryDiagnostics = window.salesHistoryDiagnostics || {};
// v604: السبب الجذري لاختفاء التاريخ.
// _salesInitialAuthReady بيرجع false لو إعادة الدخول وقت التشغيل فشلت (نت ضعيف
// لحظة الفتح)، لكن الاستعلام كان بيتطلق على طول ويتجاهل القيمة دي → القواعد
// بترفض (isStaff بتشترط دخول بإيميل وباسورد) → permission-denied → المحاولة
// التانية بعد 5 ثواني برضه فاشلة لأن الدخول لسه ما تمّش → وبعدين مفيش أي محاولة
// تانية طول الجلسة، فاللي بيتعرض هو بس اللي في الكاش من قبل كده.
// الحل: منطلقش الاستعلام غير لما الدخول يتأكد، ونعيده تلقائي أول ما ينجح.
const _lf431Pending = new Map();
function _lf431Authed(){
  try{ return !!(_auth && _auth.currentUser && !_auth.currentUser.isAnonymous); }catch(e){ return false; }
}
// بيتنادى من onAuthStateChanged بعد ما الدخول يرجع
window._lf431RetryPending = function(){
  if(!_lf431Authed()) return;
  const jobs = Array.from(_lf431Pending.values());
  _lf431Pending.clear();
  jobs.forEach(fn=>{ try{ fn(); }catch(e){} });
};
function lf431Report(name, patch){
  const cur = window.salesHistoryDiagnostics[name] || {};
  window.salesHistoryDiagnostics[name] = Object.assign(cur, patch, {updatedAt: Date.now()});
}
/* 💸 v623 — بلاغ المالك 24-09: 13 مليون قراية في 24 ساعة (Query Insights: sales_shifts ·
   sales_points · sales_rewards · commissions · breaks …). السبب: فحص الاكتمال كان بيعدّ
   **كل** نافذة الـ190 يوم على السيرفر ويقارنها بالكاش — وأي سجل جديد اتكتب والتطبيق مقفول
   (يعني دايمًا) بيخلّي السيرفر أكبر ← تحميل كامل لـ12 مجموعة مع **كل فتحة** على كل موبايل.
   السجلات الجديدة بتيجي أصلًا من لستنر الـ«recent» (آخر يومين). فالفحص بقى على **الجزء
   القديم بس** (قبل آخر يومين): لو ناقص منه حاجة ← تحميل كامل زي الأول. التحديث الكامل
   كل 24 ساعة زي ما هو (بيجيب التعديلات على السجلات القديمة). */
const _lf431Meta = new WeakMap();
function _lf431ToMs(v){
  if(v == null) return NaN;
  if(typeof v === 'number') return v;
  if(typeof v.toMillis === 'function') return v.toMillis();
  const t = +new Date(v); return t;
}
function lf431History(name, fullQ, recentQ, getCurrent, apply, ttlMs=24*60*60*1000){
  // production uses explicit cache/server APIs; the getDocs fallback only keeps the legacy node harness compatible.
  const _cacheGet=(typeof getDocsFromCache==='function')?getDocsFromCache:getDocs;
  const _serverGet=(typeof getDocsFromServer==='function')?getDocsFromServer:getDocs;
  // zero-server-read startup from persistent IndexedDB cache.
  // v603: if the cache is empty but the TTL says "fresh", force recovery from server.
  // v607: الكاش *الناقص* كان بيتصدّق. الكاش مش فاضي → بنطبّقه والـTTL بيقول
  // "طازة" → مفيش تحميل كامل، والجهاز يفضل ناقص سجلات لحد ما يعدّي 24 ساعة.
  // ده اللي بيخلّي النقط/الحضور يبانوا أقل على جهاز الفرع وصح على جهاز تاني،
  // وبشكل عشوائي (على حسب إيه اللي فضل في IndexedDB بعد أي تنضيف/انقطاع).
  // الحل: بعد ما نطبّق الكاش، نعدّ المستندات على السيرفر (عدّة رخيصة جدًا —
  // قراءة واحدة لكل 1000 مستند) ونقارن. أي نقص = تحميل كامل فورًا.
  let _fetchInFlight=false, _fetchDone=false;
  _salesInitialAuthReady.then(()=>lf431Chunked(_cacheGet,fullQ,name)).then(s=>{
    if(!s.empty){
      apply(lf431Merge(getCurrent()||[],lf431Docs(s)),'cache');
      lf431Report(name,{cacheCount:s.size});
      verifyCoverage(s.size, s);
    }else{
      lf431Report(name,{cacheCount:0,cacheEmpty:true});
      if((Date.now()-lf431Last(name))<ttlMs) runServerFetch(false);
    }
  }).catch(e=>lf431Report(name,{cacheError:(e&&e.code)||String(e)}));
  function verifyCoverage(cacheCount, cacheSnap){
    if(typeof getCountFromServer!=='function') return;   // node harness
    if(_fetchInFlight||_fetchDone) return;               // هيتحمّل كامل أصلًا
    if(!_lf431Authed()){
      _lf431Pending.set(name+'::count',()=>verifyCoverage(cacheCount, cacheSnap));
      return;
    }
    // v623: الجزء القديم بس — الجديد بيوصل من لستنر الـrecent
    const meta = _lf431Meta.get(fullQ);
    let countQ = fullQ;
    if(meta && cacheSnap && Array.isArray(cacheSnap.docs)){
      const cutoff = Date.now() - LF431_RECENT_MS;
      countQ = query(meta.col, where(meta.field, '>=', meta.start), where(meta.field, '<', cutoff));
      cacheCount = cacheSnap.docs.filter(d=>{
        const v = _lf431ToMs((d.data() || {})[meta.field]);
        return v >= meta.start && v < cutoff;
      }).length;
    }
    getCountFromServer(countQ).then(cs=>{
      const serverCount=Number(cs&&cs.data&&cs.data().count)||0;
      lf431Report(name,{serverTotal:serverCount,coverageCheckedAt:Date.now()});
      if(serverCount>cacheCount){
        lf431Report(name,{status:'cache_incomplete',missing:serverCount-cacheCount});
        runServerFetch(false);
      }
    }).catch(e=>lf431Report(name,{countError:(e&&e.code)||String(e)}));
  }
  function runServerFetch(isRetry){
    // v607: منع تكرار نفس التحميل لما أكتر من سبب يطلبه (TTL + فحص الاكتمال).
    if(_fetchInFlight||_fetchDone) return;
    // v604: لو الدخول لسه ما تمّش، متطلقش الاستعلام (هيترفض) — سجّله وانتظر
    // إشارة الدخول. من غير ده الاستعلام بيفشل نهائيًا لبقية الجلسة.
    if(!_lf431Authed()){
      lf431Report(name,{status:'waiting_auth',note:'الاستعلام مؤجل لحد ما تسجيل الدخول يتم'});
      _lf431Pending.set(name,()=>runServerFetch(false));
      return;
    }
    _fetchInFlight=true;
    lf431Report(name,{status:'fetching',lastAttemptAt:Date.now()});
    _salesInitialAuthReady.then(()=>lf431Chunked(_serverGet,fullQ,name)).then(s=>{
      // v603 history-preservation guard: a refresh may add/update records,
      // but must never erase already-visible cached/history rows.
      _fetchInFlight=false; _fetchDone=true;
      apply(lf431Merge(getCurrent()||[],lf431Docs(s)),'server');
      lf431Mark(name);
      lf431Report(name,{status:'ok',error:null,serverCount:s.size,lastSuccessAt:Date.now()});
    }).catch(e=>{
      _fetchInFlight=false;
      const code=(e&&e.code)||String(e);
      console.warn('lf431 '+name,code);
      lf431Report(name,{status:'error',error:code});
      // v604: أخطاء الصلاحيات معناها إن الجلسة مش مسجّلة — استنى الدخول
      // وأعد المحاولة، مش تستسلم لبقية الجلسة.
      if(code==='permission-denied'||code==='unauthenticated'){
        _lf431Pending.set(name,()=>runServerFetch(false));
        return;
      }
      if(!isRetry){
        setTimeout(()=>{
          _salesInitialAuthReady.then(()=>lf431Chunked(getDocs,fullQ,name)).then(s=>{
            _fetchDone=true;
            apply(lf431Merge(getCurrent()||[],lf431Docs(s)),'server-retry');
            lf431Mark(name);
            lf431Report(name,{status:'ok',error:null,serverCount:s.size,lastSuccessAt:Date.now(),recovered:true});
          }).catch(e2=>{
            const code2=(e2&&e2.code)||String(e2);
            console.warn('lf431 retry '+name,code2);
            lf431Report(name,{status:'error',error:code2});
            if(code2==='permission-denied'||code2==='unauthenticated') _lf431Pending.set(name,()=>runServerFetch(false));
          });
        },5000);
      }
    });
  }
  // full history refresh only when stale, not every application start/reconnect
  if((Date.now()-lf431Last(name))>=ttlMs){
    runServerFetch(false);
  } else {
    lf431Report(name,{status:'cached-fresh',note:'ttl not expired; call window.salesForceRefreshHistory() to force'});
  }
  // live only for recent records; merge into cached long history
  if(recentQ){
    return onSnapshot(recentQ,s=>apply(lf431Merge(getCurrent()||[],lf431Docs(s)),'recent'),e=>{console.warn('lf431 recent '+name,e&&e.code);lf431Report(name,{recentError:(e&&e.code)||String(e)});});
  }
  return ()=>{};
}
// One-tap fix for "history only shows recent days": clears every lf431 TTL
// marker so the next load forces a real server fetch for every collection
// (points/shifts/submissions/rewards/deductions/commission/salary/advances/etc)
// instead of trusting a possibly-stale or failed cache.
window.salesForceRefreshHistory = function(){
  try{
    Object.keys(localStorage).forEach(function(k){ if(k.indexOf(LF431_PREFIX)===0) localStorage.removeItem(k); });
  }catch(e){}
  location.reload();
};
const LF431_RECENT_MS=2*24*3600000;
const _recent=(col,field)=>query(col,where(field,'>=',Date.now()-LF431_RECENT_MS));
// 🔍 نعرّض دوال الكشف عشان لوحة المراجعة (في بلوك تاني) تستخدمها
// (التعريض اتنقل لبعد تعريف الدوال والمتغيرات — تحت مباشرة بعد COMPLIANCE_END)
// 🔴 كان من غير synchronizeTabs — والـPOS بيستخدمها. تبويبين من نفس
//    التطبيق (أو الأيقونة المثبّتة + المتصفح) بيتعاركوا على نفس قاعدة
//    البيانات المحلية، والنتيجة:
//    "FIRESTORE INTERNAL ASSERTION FAILED: Unexpected state"
//    وبتفضل لحد ما التطبيق يتقفل. مع synchronizeTabs التبويبات بتتشارك
//    الكاش بدل ما تتعارك عليه.
enableIndexedDbPersistence(db, { synchronizeTabs: true })
  .catch((err)=> console.warn('Offline persistence not enabled:', err && err.code));

const empCol = collection(db, 'sales_employees');
const employeeAuditCol = collection(db, 'sales_employee_audit');

// ===== 🧭 معالج تسجيل الموظف =====
const regCol = collection(db, 'sales_registrations');

// 👤 أول اسمين بس للعرض. الاسم الرسمي الكامل مبيتشالش — بيتحفظ في `fullName`.
// ⚠️ بيشيل المسافات الزيادة والتشكيل الفاضي، ولو الاسم كلمة واحدة بيرجعها زي ما هي.
function shortName(n){
  const parts = String(n == null ? '' : n).trim().split(/\s+/).filter(Boolean);
  if(parts.length === 0) return '';
  return parts.slice(0, 2).join(' ');
}
if(typeof window !== 'undefined') window.shortName = shortName;
let _rwStep = 0;
let _rwData = { name:'', gender:'', shift:'', dayOff:'', pin:'', agreed:false };
const _rwDayNames = ['الأحد','الاتنين','التلات','الأربع','الخميس','الجمعة','السبت'];
const RW_STEPS = 8;

window.rwSetPin = function(v){
  v = String(v).replace(/[^0-9]/g,'').slice(0,4);
  _rwData.pin = v;
  const inp = document.querySelector('#rwPin'); if(inp && inp.value!==v) inp.value = v;
  const btn = document.querySelector('#rwPinNext'); if(btn) btn.disabled = !/^\d{4}$/.test(v);
};
window.rwExit = function(){
  const started = _rwData.name || _rwData.shift || _rwData.dayOff || _rwData.pin;
  if(started && !confirm('تلغي التسجيل؟ البيانات اللي كتبتها هتضيع.')) return;
  window.rwClose();
};
window.rwPick = function(field, val){
  _rwData[field] = val;
  window.rwRender();
};
window.rwSetName = function(v){
  _rwData.name = v;
  const btn = document.querySelector('#rwNext1');
  if(btn) btn.disabled = !String(v).trim();
};
window.rwSetAgree = function(checked){
  _rwData.agreed = !!checked;
  const btn = document.querySelector('#rwSubmit');
  if(btn) btn.disabled = !checked;
};
function applyWizardBrand(){
  const isGlow = /glow/i.test(window.currentBranch || '');
  const img = document.querySelector('#rwLogo');
  if(img){
    img.src = isGlow ? '../glow/wordmark.png' : '../loyalty/logo-white.png';
    img.alt = isGlow ? 'Glow' : 'echarpe';
    img.onerror = function(){ this.onerror=null; this.src = isGlow ? '../glow/icon-192.png' : '../loyalty/icon-192.png'; };
  }
}
// الافتراضي قبل ما الإعدادات تتحمّل: ظاهر — أسوأ حالة إن حد يفتح
// معالج التسجيل ويتقدّم بطلب، والأدمن هو اللي بيقرر.
if(typeof window.regButtonOn === 'undefined') window.regButtonOn = true;

window.openRegWizard = function(){
  applyWizardBrand();
  _rwStep = 0; _rwData = { name:'', gender:'', shift:'', dayOff:'', pin:'', agreed:false };
  $('#regWizard').classList.add('show');
  window.rwRender();
};
window.rwClose=function(){ $('#regWizard').classList.remove('show'); };

function rwDots(){
  let h='';
  for(let i=0;i<RW_STEPS;i++) h += '<div class="rw-dot'+(i<=_rwStep?' on':'')+'"></div>';
  $('#rwDots').innerHTML = h;
}
function esc(x){ return String(x==null?'':x).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/"/g,'&quot;'); }

window.rwRender=function(){
  rwDots();
  const b = $('#rwBody');
  const cfg = complianceCfg;
  const tcfg = (typeof timeCfgDefaults !== 'undefined') ? (window.timeCfg || timeCfgDefaults) : {};
  if(_rwStep===0){
    b.innerHTML = `<div class="rw-step">
      <div class="rw-eyebrow">${/glow/i.test(window.currentBranch||'') ? 'Glow' : 'echarpe'} ⭐</div>
      <div class="rw-title">أهلاً بك في فريق ${/glow/i.test(window.currentBranch||'') ? 'Glow' : 'echarpe'}</div>
      <div class="rw-sub">سجّل بياناتك، واطّلع على نظام المكافآت والالتزام.</div>
      <div class="rw-nav"><button class="rw-btn rw-next" onclick="rwGo(1)">ابدأ التسجيل</button></div>
    </div>`;
  } else if(_rwStep===1){
    b.innerHTML = `<div class="rw-step">
      <div class="rw-eyebrow">خطوة 1</div>
      <div class="rw-title">اسمك إيه؟</div>
      <div class="rw-sub">اكتب اسمك زي ما تحب يظهر في الترتيب والمكافآت</div>
      <input class="rw-input" id="rwName" placeholder="الاسم" value="${esc(_rwData.name)}" oninput="window.rwSetName(this.value)">
      <div class="rw-nav"><button class="rw-btn rw-back" onclick="rwGo(0)">◀</button><button class="rw-btn rw-next" id="rwNext1" onclick="rwGo(2)" ${_rwData.name.trim()?'':'disabled'}>التالي ▶</button></div>
    </div>`;
    setTimeout(()=>{ const i=$('#rwName'); if(i) i.focus(); },100);
  } else if(_rwStep===2){
    b.innerHTML = `<div class="rw-step">
      <div class="rw-eyebrow">خطوة 2</div>
      <div class="rw-title">النوع</div>
      <div class="rw-sub">بيستخدم في صياغة الرسايل والتقارير</div>
      <div class="rw-choice">
        <div class="rw-opt ${_rwData.gender==='female'?'sel':''}" onclick="window.rwPick('gender','female')">👩 بنت</div>
        <div class="rw-opt ${_rwData.gender==='male'?'sel':''}" onclick="window.rwPick('gender','male')">👨 ولد</div>
      </div>
      <div class="rw-nav"><button class="rw-btn rw-back" onclick="rwGo(1)">◀</button><button class="rw-btn rw-next" onclick="rwGo(3)" ${_rwData.gender?'':'disabled'}>التالي ▶</button></div>
    </div>`;
  } else if(_rwStep===3){
    const S=cfg.shifts;
    b.innerHTML = `<div class="rw-step">
      <div class="rw-eyebrow">خطوة 3</div>
      <div class="rw-title">اختار شيفتك</div>
      <div class="rw-sub">ده معاد حضورك اليومي — ${(typeof _bankOn==='function'?_bankOn:()=>false)() ? 'التأخير بيتكتب بالدقيقة على رصيد وقتك وبيتعوّض بالقعدة بعد معادك' : 'والتأخير بيتسجل رصيد وقت (كل '+((window.timeCfg||timeCfgDefaults).lateMinPerHour||10)+' دقيقة = ساعة)'}</div>
      <div class="rw-choice">
        ${Object.keys(S).map(k=>`<div class="rw-opt ${_rwData.shift===k?'sel':''}" onclick="window.rwPick('shift','${k}')">${S[k].label}<small>${S[k].start} → ${S[k].end}${S[k].noBonus?' · قبل الفتح':''}</small></div>`).join('')}
      </div>
      <div class="rw-nav"><button class="rw-btn rw-back" onclick="rwGo(2)">◀</button><button class="rw-btn rw-next" onclick="rwGo(4)" ${_rwData.shift?'':'disabled'}>التالي ▶</button></div>
    </div>`;
  } else if(_rwStep===4){
    b.innerHTML = `<div class="rw-step">
      <div class="rw-eyebrow">خطوة 4</div>
      <div class="rw-title">يوم إجازتك</div>
      <div class="rw-sub">اختار يوم إجازتك الأسبوعي — تغييره بعد كده عليه خصم</div>
      <div class="rw-days">
        ${_rwDayNames.map((d,i)=>`<div class="rw-day ${String(_rwData.dayOff)===String(i)?'sel':''}" onclick="window.rwPick('dayOff','${i}')">${d}</div>`).join('')}
      </div>
      <div class="rw-nav"><button class="rw-btn rw-back" onclick="rwGo(3)">◀</button><button class="rw-btn rw-next" onclick="rwGo(5)" ${_rwData.dayOff!==''?'':'disabled'}>التالي ▶</button></div>
    </div>`;
  } else if(_rwStep===5){
    b.innerHTML = `<div class="rw-step">
      <div class="rw-eyebrow">خطوة 5</div>
      <div class="rw-title">نظام المكافآت والالتزام</div>
      <div class="rw-sub">اقرا كويس — ده اللي بيحدد مكافأتك ومرتبك</div>
      <div class="rw-rules">
        <div class="rw-rule good"><div class="ic">🎁</div><div><b>المكافأة على 3 حاجات</b><small>التزامك بالمواعيد (${cfg.weights.commitment}%) + مبيعاتك (${cfg.weights.sales}%) + تقييم العملاء ليك (${cfg.weights.rating}%)</small></div></div>
        ${(typeof _bankOn==='function'?_bankOn:()=>false)() ? `<div class="rw-rule good"><div class="ic">🏦</div><div><b>رصيد وقت بالدقيقة</b><small>اتأخرت 20 دقيقة = −20 د · قعدت 30 دقيقة بعد معادك = +30 د · بيتصفّر لوحده</small></div></div>
        <div class="rw-rule warn"><div class="ic">⏰</div><div><b>آخر الشهر: السالب يتخصم بسعر الدقيقة الحقيقي · الموجب أوفرتايم</b><small>سماح ${TimeBank.cfgOf(tcfg).bankGraceMin} دقايق · ومتنساش تسجّل انصرافك — الشيفت المنسي بيتقفل على ميعادك من غير أوفرتايم</small></div></div>
        <div class="rw-rule good"><div class="ic">🎁</div><div><b>حافز أسبوعي ${TimeBank.cfgOf(tcfg).bonusMin}–${TimeBank.cfgOf(tcfg).bonusMax} ج</b><small>التزام (تأخير ≤ ${TimeBank.cfgOf(tcfg).bonusLateMinWeek} د في الأسبوع) + تقييم العملاء + مبيعاتك</small></div></div>`
        : `<div class="rw-rule good"><div class="ic">✅</div><div><b>تأخير أقل من ${tcfg.lateMinPerHour} دقايق = مسموح</b><small>عندك سماح يومي، مش هيتحسب عليك حاجة</small></div></div>
        <div class="rw-rule warn"><div class="ic">⏰</div><div><b>كل ${tcfg.lateMinPerHour} دقايق تأخير = ساعة على رصيدك</b><small>مثال: اتأخرت ${tcfg.lateMinPerHour*2} دقيقة → ساعتين رصيد</small></div></div>`}
        <div class="rw-rule warn"><div class="ic">☕</div><div><b>البريك ${tcfg.breakMin} دقيقة (+${tcfg.breakGraceMin} سماح)</b><small>الزيادة بعد كده: كل ${tcfg.breakMinPerHour} دقايق = ساعة رصيد · بريك ${tcfg.breakPerDay} في اليوم</small></div></div>
        <div class="rw-rule warn"><div class="ic">🔄</div><div><b>تبديل الشيفت أو الإجازة</b><small>أول تبديل في الشهر مجاني · اللي بعده = ${tcfg.swapHours} ساعات رصيد</small></div></div>
        ${(typeof _bankOn==='function'?_bankOn:()=>false)() ? '' : `<div class="rw-rule warn"><div class="ic">💰</div><div><b>كل ${tcfg.hoursPerDay} ساعات رصيد = يوم يتخصم من مرتبك</b><small>يعني لو تأخيرك في الشهر عدّى ${tcfg.hoursPerDay*tcfg.lateMinPerHour} دقيقة</small></div></div>`}
        <div class="rw-rule warn"><div class="ic">🚪</div><div><b>رصيدك لازم مايعدّيش ${tcfg.allowedHoursMonth} ساعات في الشهر</b><small>لو عدّاها → بتخرج من المكافأة، مهما كانت مبيعاتك وتقييمك</small></div></div>
        <div class="rw-rule good"><div class="ic">⭐</div><div><b>الالتزام هو الأساس</b><small>الملتزم بمواعيده هو اللي بياخد المكافأة</small></div></div>
      </div>
      <div class="rw-nav"><button class="rw-btn rw-back" onclick="rwGo(4)">◀</button><button class="rw-btn rw-next" onclick="rwGo(6)">فهمت ▶</button></div>
    </div>`;
  } else if(_rwStep===6){
    b.innerHTML = `<div class="rw-step">
      <div class="rw-eyebrow">خطوة 6</div>
      <div class="rw-title">رقمك السري</div>
      <div class="rw-sub">اختار رقم من 4 أرقام تستخدمه لتسجيل حضورك وانصرافك. احفظه كويس ومتقولهوش لحد.</div>
      <input class="rw-input" id="rwPin" inputmode="numeric" maxlength="4" placeholder="••••" value="${_rwData.pin}" style="letter-spacing:12px; font-size:26px;" oninput="window.rwSetPin(this.value)">
      <div class="rw-nav"><button class="rw-btn rw-back" onclick="rwGo(5)">◀</button><button class="rw-btn rw-next" id="rwPinNext" onclick="rwGo(7)" ${/^\d{4}$/.test(_rwData.pin)?'':'disabled'}>التالي ▶</button></div>
    </div>`;
  } else if(_rwStep===7){
    b.innerHTML = `<div class="rw-step">
      <div class="rw-eyebrow">آخر خطوة</div>
      <div class="rw-title">تأكيد التسجيل</div>
      <div class="rw-sub">راجع بياناتك</div>
      <div class="rw-rules">
        <div class="rw-rule"><div class="ic">🙋</div><div><b>${esc(_rwData.name)}</b><small>الاسم</small></div></div>
        <div class="rw-rule"><div class="ic">${_rwData.gender==='female'?'👩':'👨'}</div><div><b>${_rwData.gender==='female'?'بنت':'ولد'}</b><small>النوع</small></div></div>
        <div class="rw-rule"><div class="ic">🕐</div><div><b>${cfg.shifts[_rwData.shift].label} (${cfg.shifts[_rwData.shift].start}→${cfg.shifts[_rwData.shift].end})</b><small>الشيفت</small></div></div>
        <div class="rw-rule"><div class="ic">📅</div><div><b>${_rwDayNames[Number(_rwData.dayOff)]}</b><small>يوم الإجازة</small></div></div>
      </div>
      <label class="rw-agree"><input type="checkbox" id="rwAgree" ${_rwData.agreed?'checked':''} onchange="window.rwSetAgree(this.checked)"> قرأت النظام ووافقت عليه</label>
      <div class="rw-nav"><button class="rw-btn rw-back" onclick="rwGo(6)">◀</button><button class="rw-btn rw-next" id="rwSubmit" onclick="rwSubmit()" ${_rwData.agreed?'':'disabled'}>تأكيد ✅</button></div>
    </div>`;
  }
};
window.rwGo=function(step){ _rwStep = step; window.rwRender(); };

window.rwSubmit=async function(){
  if(!_rwData.agreed) return;
  const btn = $('#rwSubmit'); if(btn){ btn.disabled=true; btn.textContent='...'; }
  try{
    await addDoc(regCol, {
      name: _rwData.name.trim(),
      gender: _rwData.gender || '',
      shift: _rwData.shift,
      // مواعيد الشيفت المختار بتتسجّل مع الطلب (بيتحسب عليها التأخير)
      scheduledStartTime: (complianceCfg.shifts[_rwData.shift] || {}).start || null,
      scheduledEndTime: (complianceCfg.shifts[_rwData.shift] || {}).end || null,
      dayOff: _rwData.dayOff,
      pin: _rwData.pin || '0000',
      branch: window.currentBranch || '',
      status: 'pending',            // مستني اعتماد الأدمن
      agreedAt: Date.now(),
      ts: Date.now()
    });
    $('#rwBody').innerHTML = `<div class="rw-step" style="padding:30px 0;">
      <div class="rw-done">🎉</div>
      <div class="rw-title" style="margin-top:14px;">تم استلام تسجيلك ✅</div>
      <div class="rw-sub">بياناتك وصلت للإدارة، والحساب هيتفعّل بعد الاعتماد.<br>الرقم السري اللي اخترته هو اللي هتسجّل بيه حضورك.</div>
      <div class="rw-nav"><button class="rw-btn rw-next" onclick="rwClose()">تمام 🤍</button></div>
    </div>`;
    $('#rwDots').innerHTML='';
  }catch(e){
    if(btn){ btn.disabled=false; btn.textContent='تأكيد ✅'; }
    alert('حصل خطأ، حاول تاني: ' + e.message);
  }
}

// ===== 🔒 اعتماد التسجيلات (أدمن) =====
let allRegistrations = [];
onSnapshot(regCol, (snap)=>{
  allRegistrations = snap.docs.map(d=>({ id:d.id, ...d.data() }));
  if(adminUnlocked) renderPendingRegs();
  updateRegBadge();
}, (e)=> console.warn('regs sync', e && e.code));

function updateRegBadge(){
  const pend = allRegistrations.filter(r=> r.status==='pending' && r.branch===window.currentBranch).length;
  const el = $('#regPendBadge');
  if(el){ el.textContent = pend; el.style.display = pend ? 'inline-flex' : 'none'; }
}

function renderPendingRegs(){
  const wrap = $('#pendingRegsList'); if(!wrap) return;
  const pend = allRegistrations.filter(r=> r.status==='pending' && r.branch===window.currentBranch);
  if(!pend.length){ wrap.innerHTML = '<p style="color:var(--sub); font-size:12px;">مفيش طلبات تسجيل مستنية.</p>'; return; }
  wrap.innerHTML = pend.map(r=>`
    <div style="background:var(--panel); border:1px solid var(--gold-dim); border-radius:13px; padding:13px; margin-bottom:9px;">
      <div style="font-weight:800; font-size:15px;">🙋 ${esc(r.name)}</div>
      <div style="color:var(--sub); font-size:12.5px; margin:5px 0 11px; line-height:1.7;">
        ${r.gender ? (r.gender==='female'?'👩 بنت':'👨 ولد') + ' &nbsp;·&nbsp; ' : ''}
        🕐 ${complianceCfg.shifts[r.shift] ? complianceCfg.shifts[r.shift].label : r.shift}
        ${r.scheduledStartTime ? ' ('+r.scheduledStartTime+' → '+(r.scheduledEndTime||'')+')' : ''}
        &nbsp;·&nbsp; 📅 إجازة: ${_rwDayNames[Number(r.dayOff)]||'—'}
      </div>
      <div style="display:flex; gap:8px;">
        <button onclick="approveReg('${r.id}')" style="flex:1; padding:11px; border:none; border-radius:10px; background:linear-gradient(180deg,var(--gold),#d9a838); color:#1b1400; font-family:'Cairo'; font-weight:800; cursor:pointer;">✅ اعتماد</button>
        <button onclick="rejectReg('${r.id}')" style="padding:11px 16px; border:1px solid var(--line); border-radius:10px; background:var(--panel2); color:var(--sub); font-family:'Cairo'; font-weight:700; cursor:pointer;">حذف</button>
      </div>
    </div>`).join('');
}

// 🔴 الاعتماد كان بيسجّل الموظف **مرتين** لو الشبكة لخبطت والأدمن دوس تاني:
//    مفيش قفل للزرار، ومفيش فحص إن الطلب اتعمد خلاص، والإنشاء بيتم قبل
//    تحديث الحالة. حصلت فعليًا 1/8/2026.
// 3 طبقات:
//   ① قفل فوري في الذاكرة — يمنع ضغطتين سريعتين على نفس الجهاز
//   ② transaction على مستند الطلب — يمنع جهازين يعتمدوا مع بعض:
//      اللي يخلص الأول بس هو اللي يعدّي، والتاني بيلاقي الحالة اتغيّرت
//   ③ فحص بالاسم والفرع — يمسك اللي اتسجل قبل كده بأي طريقة
const _approvingRegs = {};
window.approveReg = async function(id){
  const r = allRegistrations.find(x=> x.id===id); if(!r) return;
  if(_approvingRegs[id]) return;             // ① ضغطة تانية والأولى شغالة
  _approvingRegs[id] = 1;
  const _btn = document.querySelector(`button[onclick="approveReg('${id}')"]`);
  if(_btn){ _btn.disabled = true; _btn.textContent = '⏳ بيعتمد…'; }
  const _release = function(){
    delete _approvingRegs[id];
    if(_btn){ _btn.disabled = false; _btn.textContent = '✅ اعتماد'; }
  };
  try{
    // ③ الموظف موجود خلاص؟ (اعتماد اتم قبل كده وحالة الطلب ماتحدّثتش)
    const _dup = (allEmployees||[]).find(e=>
      e && String(e.name||'').trim() === String(r.name||'').trim()
        && e.branch === r.branch && e.active !== false);
    if(_dup){
      if(!confirm('⚠️ فيه موظف بنفس الاسم في نفس الفرع ('+ r.name +').\n\n'
        + 'ممكن يكون الطلب ده اتعمد قبل كده والحالة ماتحدّثتش.\n'
        + 'الاعتماد هيسجّله **تاني**.\n\nمتأكد؟')){ _release(); return; }
    }
    // ② الحجز بـtransaction: اللي يقرا pending ويكتب approved الأول بس هو اللي يعدّي
    const regRef = doc(db,'sales_registrations', id);
    await runTransaction(db, async (tx)=>{
      const snap = await tx.get(regRef);
      if(!snap.exists()) throw new Error('الطلب مش موجود');
      const cur = snap.data() || {};
      if(cur.status === 'approved') throw new Error('__ALREADY__');
      tx.update(regRef, { status:'approved', approvedAt: Date.now() });
    });
    // بننشئ الموظف **بعد** ما الحجز ينجح — فمستحيل اتنين يوصلوا هنا
    // 👤 الاسم المعروض = **أول اسمين بس**. استمارة التوظيف بتطلب الاسم كامل
    //    زي البطاقة (ده مطلوب للسجل والعقد)، لكن عرضه كامل في كل الشاشات
    //    وحش ومزحوم. الاسم الرسمي متحفوظ في `fullName` وفي طلب التسجيل.
    await addDoc(empCol, {
      name: shortName(r.name), fullName: (r.name || '').trim(),
      gender: r.gender || '', avatar: (r.gender === 'male' ? 'boy' : 'girl'), shift: r.shift, dayOff: r.dayOff,
      scheduledStartTime: r.scheduledStartTime || (complianceCfg.shifts[r.shift]||{}).start || null,
      scheduledEndTime: r.scheduledEndTime || (complianceCfg.shifts[r.shift]||{}).end || null,
      branch: r.branch, active: true, createdAt: Date.now(), pin: (r.pin || '0000'),
      // تاريخ البداية المحاسبي الواضح — يمنع مكافآت الفترات الجزئية للموظف الجديد.
      hireDate: _fmtKey(cai(Date.now())),
      attendanceTrackingStart: _fmtKey(cai(Date.now()))
    });
    alert('تم اعتماد ' + shortName(r.name) + ' — الحساب اتفعّل بالرقم السري اللي اختاره الموظف ✅\n\n'
      + 'الاسم المعروض: ' + shortName(r.name) + '\nالاسم الرسمي محفوظ: ' + (r.name||'').trim());
  }catch(e){
    if(e && e.message === '__ALREADY__'){
      alert('الطلب ده اتعمد خلاص ✅ — مش هيتسجّل تاني');
    } else {
      alert('تعذر الاعتماد: ' + (e && e.message ? e.message : ''));
    }
  }finally{ _release(); }
};
window.rejectReg = async function(id){
  if(!confirm('تحذف طلب التسجيل ده؟')) return;
  try{ await updateDoc(doc(db,'sales_registrations', id), { status:'rejected' }); }catch(e){}
};

const pointsCol = collection(db, 'sales_points');
const referralsCol = collection(db, 'sales_app_referrals');
const staffOrdersCol = collection(db, 'sales_staff_orders');
const printJobsCol = collection(db, 'pos_print_jobs');
const entriesCol = collection(db, 'entries'); // shared with the feedback (happy-or-not) app
const shiftsCol = collection(db, 'sales_shifts');
const tasksCol = collection(db, 'sales_tasks');
const bonusWeekCol = collection(db, 'sales_bonus_week');   // 🎁 v644: قرارات المالك على حوافز الأسبوع
const submissionsCol = collection(db, 'sales_task_submissions');
const rewardsCol = collection(db, 'sales_rewards');
const settingsCol = collection(db, 'sales_settings');
const commissionPaymentsCol = collection(db, 'sales_commission_payments');
const salaryPaymentsCol = collection(db, 'sales_salary_payments');
const terminationsCol = collection(db, 'sales_terminations');
const advancesCol = collection(db, 'sales_advances');
const deductionsCol = collection(db, 'sales_deductions');   // 💰 خصومات الالتزام (تأخير/تبديل)
const breaksCol = collection(db, 'sales_breaks');           // ☕ البريكات
let allBreaks = [];
const attDecisionsCol = collection(db, 'sales_att_decisions'); // 🔍 قرارات الأدمن على المخالفات المكتشفة
let allAttDecisions = [];
const vioReviewCol = collection(db, 'sales_violation_reviews'); // 🔍 قرارات الأدمن على المخالفات المكتشفة
let allVioReviews = [];
let allDeductions = [], deductions = [];
const timeCreditCol = collection(db, 'sales_time_credit');   // ⏳ رصيد ساعات الوقت
let allTimeCredit = [];
const leaveReqCol = collection(db, 'sales_leave_requests');  // 📩 طلبات الإذن/الإجازة
let allLeaveReqs = [];
let allSettingsDocs = [];   // معرّفات مستندات الإعدادات = أسماء الفروع
let allSettingsByBranch = {}; // 👑 v519: سعر النقطة وإعدادات المال الصحيحة لكل فرع في المراجعة العامة

// Simple admin access code — checked on-device, no network call.
// Change this string to whatever code you want, then re-download the file.
const ADMIN_CODE = '2005';

// ===== 🔐 أدوار لوحة الإدارة =====
// المالك بيشوف كل حاجة. المدير بيشوف الموافقات وشغل اليوم بس —
// من غير فلوس ولا إعدادات ولا إنهاء خدمة ولا حذف موظفين.
const SALES_PERMS = {
  approvals: 'الموافقات (أذونات · مخالفات · طلبات تسجيل)',
  people:    'بيانات الموظفين (إضافة · PIN · شيفت · مواعيد)',
  day:       'شغل اليوم (رسالة · أداء · نظرة عامة · سجل)',
  tasks:     'المهام والمكافآت',
  orders:    'أوردرات الموظفين وأكواد الدعوة',
  money:     'الفلوس (مرتبات · عمولات · سلف · خصومات)',
  settings:  'الإعدادات (التزام · رصيد وقت · تارجت · فروع)',
  terminate: 'إنهاء الخدمة'
};
const SALES_ROLES = {
  owner:   { label:'👑 المالك', perms: Object.keys(SALES_PERMS) },
  manager: { label:'🧑‍💼 مدير',  perms: ['approvals','day','tasks','orders'] }
};
let adminRole = null;                    // 🔒 مفيش دور غير بعد إدخال الكود (الافتراضي مش المالك)
window.adminRole = adminRole;
window.managerCode = '';   // بيتقرا من الإعدادات (المالك بيحدده) — على window عشان بلوك تاني بيكتبه
function roleCan(perm){
  if(!adminUnlocked) return false;            // 🔒 الجلسة مقفولة = مفيش أي صلاحية
  const r = SALES_ROLES[adminRole];
  if(!r) return false;                         // دور غير معروف = مفيش صلاحيات (مش المالك!)
  return r.perms.indexOf(perm) >= 0;
}
window.roleCan = roleCan;

// أي لوحة تخص أي صلاحية — بالعنوان زي نظام التبويبات بالظبط
const PANEL_PERM_KEYS = [
  ['approvals', ['طلبات الإذن','مخالفات محتاجة','طلبات تسجيل']],
  ['terminate', ['إنهاء خدمة','سجل المغادرين']],
  ['settings',  ['إعدادات الالتزام','إعدادات رصيد الوقت','تارجت مبيعات الشيفت','إدارة الفروع','كود المدير','إعدادات السلف']],
  ['money',     ['كشف الخصومات','رصيد الوقت والخصومات','عمولة النقط','سجل دفع العمولات',
                 'الرواتب الشهرية','سجل صرف الرواتب','سجل السلف','أوفرتايم','ميزانية المكافآت']],
  ['people',    ['إضافة موظف','الموظفين الحاليين','مواعيد الحضور']],
  ['tasks',     ['المهام الأسبوعية','مراجعة تنفيذ','المهام المؤكدة','سجل المكافآت']],
  ['orders',    ['أوردرات الموظفين','أكواد دعوة','طلبات النواقص']],
  ['day',       ['رسالة للموظفين','أداء الموظف','نظرة عامة','سجل العمليات','سجل الحضور',
                 'التقييم الأسبوعي','سجل الأداء','التقرير الشامل']]
];
function permOfPanelTitle(title){
  const t = title || '';
  for(const [perm, keys] of PANEL_PERM_KEYS){
    if(keys.some(k=> t.includes(k))) return perm;
  }
  return 'day';   // الافتراضي الأقل خطورة
}
window.permOfPanelTitle = permOfPanelTitle;

// بيخفي اللوحات والتبويبات اللي الدور مش مسموح له بيها
let _roleApplying = false;
function applyRoleVisibility(){
  if(_roleApplying) return;
  const admin = document.getElementById('admin'); if(!admin) return;
  _roleApplying = true;
  try{ _applyRoleVisibilityInner(admin); }
  finally{ _roleApplying = false; }
}
function _applyRoleVisibilityInner(admin){
  const panels = admin.querySelectorAll(':scope > .panel');
  // v366: الصلاحيات بس هي اللي تقرر هل البانل مسموح. التنقل بقى له شريط واحد
  // في sales-ui.js، فممنوع الطبقة القديمة تخفي البانلات حسب admin_tab.
  panels.forEach(p=>{
    const t = (p.querySelector('h3')||{}).textContent || '';
    const perm = permOfPanelTitle(t);
    p.dataset.perm = perm;
    const ok = roleCan(perm);
    p.dataset.roleHidden = ok ? '' : '1';
    p.style.display = ok ? '' : 'none';
  });
  const legacyBar = document.getElementById('adminTabBar');
  if(legacyBar) legacyBar.remove();
  try{ if(typeof window.syncSalesAdminRoleNav === 'function') window.syncSalesAdminRoleNav(); }catch(e){}
  // شارة الدور في رأس الشاشة
  let badge = document.getElementById('roleBadge');
  if(!badge){
    const top = admin.querySelector('.admin-top');
    if(top){
      badge = document.createElement('span');
      badge.id = 'roleBadge';
      badge.style.cssText = 'font-size:12px; font-weight:800; padding:5px 12px; border-radius:99px;'
        + 'background:var(--panel2); border:1px solid var(--line); color:var(--sub);';
      top.appendChild(badge);
    }
  }
  if(badge) badge.textContent = adminUnlocked ? ((SALES_ROLES[adminRole]||{}).label || '') : '';
}
window.applyRoleVisibility = applyRoleVisibility;

// ===== 🔴 شريط "محتاج منك" — كل حاجة مستنية قرارك في مكان واحد =====
// بيظهر فوق شاشة الأدمن، أحمر ونابض، وبيحترم صلاحيات الدور:
// المدير بيشوف اللي يقدر يتصرف فيه بس.
function pendingActions(){
  const br = window.currentBranch;
  const out = [];
  const push = (perm, tab, icon, label, count)=>{
    if(count > 0 && roleCan(perm)) out.push({ perm, tab, icon, label, count });
  };
  // 📩 طلبات الإذن
  const leave = (window.allLeaveReqs||[]).filter(l=> l.status==='pending' && l.branch===br).length;
  push('approvals','emps','📩','طلبات إذن مستنية', leave);
  // 🔒 طلبات التسجيل
  const regs = (window.allRegistrations||[]).filter(r=> r.status==='pending' && r.branch===br).length;
  push('approvals','emps','🔒','طلبات تسجيل مستنية', regs);
  // 🔍 المخالفات
  let vio = 0;
  try{
    const emps = (window.employees||[]).filter(e=> e.branch===br);
    const shifts = (window.allShifts||[]).filter(sh=> sh.branch===br);
    const decided = {};
    (window.allAttDecisions||[]).forEach(d=>{ decided[d.empId + '|' + d.dateKey] = d.decision; });
    const to = Date.now(), from = to - 30*86400000;
    const raw = window.detectAttendanceIssues(emps, shifts, from, to, decided, Date.now());
    const paired = window.pairSwaps(raw);
    vio = (paired.swaps||[]).length + (paired.singles||[]).length;
  }catch(e){}
  push('approvals','emps','🔍','مخالفات محتاجة مراجعة', vio);
  // 📸 تاسكات محتاجة تأكيد
  const empIds = new Set((window.employees||[]).filter(e=> e.branch===br).map(e=> e.id));
  const subs = (window.allSubmissions||[]).filter(x=> empIds.has(x.employeeId) && !x.confirmed && !x.rejected).length;
  push('tasks','tasks','📸','تاسكات محتاجة تأكيد', subs);
  // 🛒 أوردرات الموظفين
  const orders = (window.staffOrders||[]).filter(o=> o.status==='pending' && o.branch===br).length;
  push('orders','orders','🛒','أوردرات موظفين مستنية', orders);
  // 📦 طلبات النواقص المفتوحة
  const shorts = (window.allShortages||[]).filter(x=> x.status==='open' && x.branch===br).length;
  push('orders','orders','📦','طلبات نواقص مفتوحة', shorts);
  // 🚨 شيفتات نسيت انصرافها (مفتوحة أطول من المعقول) — بننبّه بس، مش بنقفل
  try{
    const brShifts = (window.allShifts||[]).filter(sh=> sh.branch===br);
    push('day','time','🚪','شيفتات مفتوحة (نسيت انصراف)', window.forgottenShifts(brShifts).length);
    // ☕ بريكات اتقفلت على إنها نسيان — تستاهل نظرة
    push('day','time','📷','بريكات من غير صورة رجوع', window.breaksMissingPhoto(
      (window.allBreaks||[]).filter(b=> b.branch===br && b.dateKey===todayStr())).length);
    push('day','time','☕','بريكات منسية', window.forgottenBreaks(
      (window.allBreaks||[]).filter(b=> b.branch===br && b.dateKey===todayStr())).length);
    // ⏱️ أوفرتايم مستني موافقتك — من غير الموافقة مبيتدفعش
    // نفس نطاق اللوحة بالظبط (كل الفروع) — وإلا العدد يقول حاجة واللوحة تقول تانية
    push('money','money','⏱️','أوفرتايم مستني موافقتك', window.pendingOvertimeShifts(window.allShifts||[]).length);
    // 🎁 مكافآت عدّت الميزانية ومستنية قرارك
    push('money','money','🎁','مكافآت فوق الميزانية', window.pendingBudgetRewards(window.allRewards||[]).length);
  }catch(e){}
  return out;
}
window.pendingActions = pendingActions;

function renderActionBar(){
  // v366: مفيش بانر أحمر ضخم. العدادات بتظهر كـ badge على «الموافقات» في التنقل الوحيد.
  const bar = document.getElementById('actionBar');
  if(bar) bar.remove();
  try{ if(typeof window.refreshSalesAdminNavBadges === 'function') window.refreshSalesAdminNavBadges(); }catch(e){}
}
window.renderActionBar = renderActionBar;
setInterval(()=>{ try{ renderActionBar(); }catch(e){} }, 5000);

// 🩺 تشخيص الأدوار — اكتب roleDiag() في الـ console
window.roleDiag = function(){
  console.log('الدور الحالي:', adminRole, '·', (SALES_ROLES[adminRole]||{}).label);
  console.log('صلاحياته:', (SALES_ROLES[adminRole]||{}).perms);
  console.log('كود المدير محفوظ؟', window.managerCode ? ('أيوه (' + String(window.managerCode).length + ' خانات)') : '❌ فاضي');
  const admin = document.getElementById('admin');
  if(!admin){ console.log('❌ شاشة الأدمن مش موجودة'); return; }
  const rows = [];
  admin.querySelectorAll(':scope > .panel').forEach(p=>{
    const t = ((p.querySelector('h3')||{}).textContent||'').replace('▾','').trim();
    rows.push({ اللوحة: t.slice(0,34), الصلاحية: p.dataset.perm || '—',
                مسموح: roleCan(p.dataset.perm || permOfPanelTitle(t)) ? '✅' : '🚫',
                ظاهرة: p.style.display === 'none' ? 'لأ' : 'أيوه' });
  });
  console.table(rows);
  const leak = rows.filter(r=> r.مسموح === '🚫' && r.ظاهرة === 'أيوه');
  console.log(leak.length ? ('⚠️ لوحات ممنوعة وظاهرة: ' + leak.length) : '✅ مفيش تسريب');
};

const $ = s => document.querySelector(s);
window.employees = [];   // filtered to this device's own branch (kiosk grid)
let allEmployees = []; // raw from Firestore
window.points = [];      // {id, employeeId, employeeName, invoiceNumber, ts}
let allFeedback = []; // raw customer satisfaction entries from the feedback app
let selectedEmp = null;
let adminUnlocked = false;
let allShifts = [], shifts = [];           // clock in/out records
let allTasks = [], tasks = [];             // current weekly task assignment per employee
let allSubmissions = [], submissions = []; // daily task photo submissions
let allRewards = [], rewards = [];         // earned weekly/monthly rewards
let commissionPerPoint = 0;                // set by admin, per branch

// ⭐ وزن النقطة الواحدة.
// النقط الأوتوماتيك بقت بكسور: الفاتورة اللي فيها قطع زيادة عن الحد
// بتاخد 1 + كسر. النقط القديمة والمسجّلة يدوي مالهاش value = نقطة كاملة.
function pointWeight(p){
  const v = Number(p && p.value);
  return (isNaN(v) || v <= 0) ? 1 : v;
}
function sumPoints(list){
  return Math.round((list||[]).reduce(function(n,p){ return n + pointWeight(p); }, 0) * 1000) / 1000;
}
// 🔢 عرض النقط: الصحيح من غير كسور، والكسري برقم عشري واحد
//    (18 مش 18.0 · و18.2 مش 18.200000000000003)
function fmtPts(n){
  const v = Math.round((Number(n)||0) * 10) / 10;
  return (v % 1 === 0) ? String(v) : v.toFixed(1);
}
window.fmtPts = fmtPts;

// ⭐ v440 — عدادات نقاط دورية للموظف. لا نحذف أي نقطة قديمة؛
// التصفير للعرض فقط عن طريق تغيير بداية النطاق الزمني.
function employeePointPeriodTotals(empId, now){
  const d = now instanceof Date ? now : new Date(now || Date.now());
  const dayStart = new Date(d); dayStart.setHours(0,0,0,0);
  const week = getWeekRange(d);
  const month = getMonthRange(d);
  const rows = (window.points||[]).filter(p=>p.employeeId===empId);
  const sumRange=(start,end)=>sumPoints(rows.filter(p=>{
    const t=Number(p.ts)||0; return t>=start && t<=end;
  }));
  const end=d.getTime();
  return {
    today: sumRange(dayStart.getTime(), end),
    week: sumRange(week.start.getTime(), Math.min(end, week.end.getTime())),
    month: sumRange(month.start.getTime(), Math.min(end, month.end.getTime()))
  };
}
window.employeePointPeriodTotals = employeePointPeriodTotals;
// ⚠️ متعرّفة هنا (جنب sumPoints) مش تحت — بتتستخدم في مواضع أعلى في
//    الملف، وأي نقل للكود تحت كان هيكسرها بصمت.
window.pointWeight = pointWeight;
window.sumPoints = sumPoints;

// ============================================================================
// >>> COMPLIANCE_START — نظام الالتزام والمكافآت (v20)
// كل القيم دي افتراضية وبتتحمّل من إعدادات الفرع (الأدمن بيعدّلها من لوحته).
// ============================================================================
let complianceCfg = {
  lateGraceMin: 20,                  // سماح التأخير بالدقايق قبل الخصم
  shifts: {
    morning: { label: '🌅 صباحي', start: '10:00', end: '18:00' },
    evening: { label: '🌆 مسائي', start: '14:00', end: '22:00' },
    // ✨ شيفت التجهيز — قبل الفتح: ترتيب الفرع وعرض البضاعة الجديدة.
    //    مفيش بيع ولا عملاء، فمفيش مبيعات ولا تقييم عميل — يعني معادلة
    //    المكافأة (التزام + مبيعات + رضا) مالهاش معنى عليه. مرتب شهري ثابت.
    setup:   { label: '✨ تجهيز الفرع', start: '07:00', end: '10:00', noBonus: true }
  },
  weights: { commitment: 40, sales: 30, rating: 30 }   // أوزان المكافأة (مجموعها 100)
};

// ✨ شيفت التجهيز خارج نظام المكافآت ورصيد الوقت والتاسك.
//    السبب مش تفضيل — هو ببساطة مش بيبيع ومفيش عميل بيقيّمه، فالمعادلة
//    مالهاش معنى عليه. الغياب لسه بيتخصم زي أي حد.
function isSetupShift(emp){
  if(!emp) return false;
  const sh = (typeof complianceCfg !== 'undefined' && complianceCfg.shifts)
    ? complianceCfg.shifts[emp.shift] : null;
  return !!(sh && sh.noBonus) || emp.shift === 'setup';
}
window.isSetupShift = isSetupShift;

// بيحوّل "HH:MM" لعدد دقايق من نص الليل
function _hm2min(hm){ const [h,m] = String(hm||'0:0').split(':').map(Number); return (h||0)*60 + (m||0); }

// 🕒 حساب دقايق التأخير: وقت الحضور مقابل بداية شيفت الموظف (+سماح)
// بيرجع {lateMin, penalized} — penalized=true لو عدّى السماح (يعني خصم)
/* ⏰ ميعاد بداية الموظف الفعلي
   ------------------------------------------------------------
   ⚠️ الباج اللي ده بيقفله: التأخير كان بيتحسب من بداية **الشيفت**
   (صباحي 10:00) وبيتجاهل الميعاد الفردي اللي الأدمن حدده للموظف
   (11:00). الفولباك للميعاد الفردي كان بشرط إن الموظف **مالوش شيفت
   مسجّل** — فاللي عنده شيفت + تعديل فردي كان التعديل بيتلغي.
   النتيجة: نفس الشاشة تقول "ميعاده 11:00" وتحتها "اتأخر 69 دقيقة"
   (جه 11:09 واتحسب من 10:00) = 6 ساعات رصيد ≈ يوم خصم على غير حق.
   وكان فيه تناقض تاني: نهاية الشيفت بتحترم `scheduledEndTime` الفردي
   والبداية لأ. القاعدة دلوقتي واحدة: **الفردي يغلب، والشيفت افتراضي**. */
/* 📩 إذن معتمد للموظف في يوم معيّن
   ------------------------------------------------------------
   ⚠️ الفجوة اللي ده بيقفلها: الطلبات (`sales_leave_requests`) فيها
   `type` و`dateKey` و`toShift` — ومحدش كان بيقراها في أي حساب.
   النتيجة: موظفة اتوافق لها على **تبديل شيفت** ليوم معيّن، وجت في
   ميعاد الشيفت الجديد، والنظام حسبها **متأخرة** بالفرق بين الشيفتين
   (تبديل من الصباحي للمسائي = 8 ساعات تأخير = خصم أيام).
   وموظفة اتوافق لها على **إجازة/تغيير يوم إجازة** كان اليوم بيتحسب
   عليها غياب رغم إن الأدمن نفسه وافق.
   type: 'dayoff' | 'changeDayoff' | 'shiftSwap' */
function approvedLeaveFor(empId, dateKey, reqs){
  const list = reqs || (typeof window !== 'undefined' && window.allLeaveReqs) || [];
  return list.find(l=> l && l.empId === empId && l.status === 'approved' && l.dateKey === dateKey) || null;
}
/* ============================================================
   🕒 التوقيت — **ثابت على القاهرة**، مش ساعة الجهاز
   ------------------------------------------------------------
   الباج اللي ده بيقفله (اتكشف والمالك بره مصر):
   التطبيق كله كان بيحسب بـ`getHours/getDate` بتاعت الجهاز. المالك فتح
   من البرازيل (فرق 6 ساعات) فـ:
     · شيفت 10:08ص → 6:14م بالقاهرة ظهر 4:08ص → 12:14م
     · والانصراف بدري اتحسب بميعاد نهاية الشيفت بتوقيت البرازيل
     · وأي حاجة تتسجّل من جهازه بتاخد **تاريخ** البرازيل
     · وسجل أيام الشغل بيوزّع الشيفت على اليوم الغلط
   وده مش عرض غلط بس — ده بيتكتب في قاعدة البيانات ويتخصم من مرتبات.
   POS كان متظبط على القاهرة من زمان (bizDayStartMs)، وsales لأ.

   الأدوات:
     cai(ts)      → Date \"عرض\": قرايتها المحلية = قيم القاهرة
                    (cai(x).getHours() = ساعة القاهرة · getDay() = يوم القاهرة)
     caiStamp(…)  → الطابع الزمني الحقيقي لوقت حائط بالقاهرة (بيحترم التوقيت الصيفي)
     _fmtKey(d)   → تنسيق YYYY-MM-DD من Date **من غير أي تحويل**
                    (للتواريخ المبنية بإيدنا أو الراجعة من cai — تحويلها تاني = يوم غلط)
   ============================================================ */
const CAI_TZ = 'Africa/Cairo';
const _caiFmt = new Intl.DateTimeFormat('en-GB', { timeZone: CAI_TZ, year:'numeric',
  month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', second:'2-digit', hour12:false });
function caiParts(ts){
  const o = {};
  _caiFmt.formatToParts(new Date(Number(ts) || 0)).forEach(p=>{ o[p.type] = p.value; });
  return { y:+o.year, m:+o.month, d:+o.day,
           hh:+(o.hour === '24' ? '0' : o.hour), mi:+o.minute, ss:+o.second };
}
// فرق القاهرة عن UTC عند لحظة معيّنة (بيتغيّر مع التوقيت الصيفي)
function caiOffsetMs(ts){
  const p = caiParts(ts);
  return Date.UTC(p.y, p.m-1, p.d, p.hh, p.mi, p.ss) - (Math.floor(Number(ts)/1000)*1000);
}
function cai(x){
  const ts = (x instanceof Date) ? x.getTime() : (typeof x === 'number' ? x : new Date(x).getTime());
  const d = new Date(ts);
  return new Date(ts + caiOffsetMs(ts) + d.getTimezoneOffset()*60000);
}
function caiNow(){ return cai(Date.now()); }
// الطابع الزمني الحقيقي لوقت حائط بالقاهرة — بالتقريب المتكرر عشان التوقيت الصيفي
function caiStamp(y, m, d, hh, mi, ss, ms){
  const want = Date.UTC(y, m-1, d, hh||0, mi||0, ss||0, ms||0);
  let guess = want - 3*3600000;
  for(let i = 0; i < 4; i++){
    const next = want - caiOffsetMs(guess);
    if(next === guess) break;
    guess = next;
  }
  return guess;
}
// بداية/نهاية يوم بالقاهرة كطابع زمني حقيقي
function caiDayStart(y, m, d){ return caiStamp(y, m, d, 0, 0, 0, 0); }
function caiDayEnd(y, m, d){ return caiStamp(y, m, d, 23, 59, 59, 999); }
function _fmtKey(x){
  const d = (x instanceof Date) ? x : new Date(x);
  return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
}
// مفتاح يوم بالقاهرة من لحظة حقيقية
function caiDayKey(x){ return _fmtKey(cai(x)); }
window.cai = cai; window.caiNow = caiNow; window.caiStamp = caiStamp;
window.caiParts = caiParts; window.caiDayStart = caiDayStart; window.caiDayEnd = caiDayEnd;
window._fmtKey = _fmtKey; window.caiDayKey = caiDayKey;

// ⚠️ بيحوّل للقاهرة. لو التاريخ **مبني بإيدنا** أو جاي من cai() استخدم _fmtKey.
function _dayKeyOf(d){ return _fmtKey(cai(d)); }

/* ⏱️ v660 قرار المالك 06-11: مدة شيفت خاصة لموظف (emp.shiftHours، مثلًا 9) بدل 8 ساعات.
   - المطلوب منه = الساعات دي (التأخير/الانصراف بدري/الرصيد) ونهاية شيفته = بدايته + الساعات.
   - الأوفرتايم بيبدأ بعد الساعات دي + 15 د سماح (زي 8:15 للعادي). من غيرها = 495 زي الأول. */
function empShiftHours(emp){ const h = Number(emp && emp.shiftHours); return (h >= 4 && h <= 14) ? h : 0; }
function empStdShiftMin(emp){ const h = empShiftHours(emp); return h ? Math.round(h*60) + 15 : (8*60 + 15); }
function _hmPlusHours(hm, h){ const m = /^(\d{1,2}):(\d{2})$/.exec(String(hm||'')); if(!m) return ''; const t = ((+m[1])*60 + (+m[2]) + Math.round(h*60)) % 1440; return String(Math.floor(t/60)).padStart(2,'0') + ':' + String(t%60).padStart(2,'0'); }
window.empShiftHours = empShiftHours; window.empStdShiftMin = empStdShiftMin;

function effectiveStartHM(emp, cfg, dateKey){
  cfg = cfg || complianceCfg;
  // 🔄 تبديل شيفت معتمد لليوم ده → الميعاد بتاع الشيفت الجديد
  if(dateKey && emp){
    const lv = approvedLeaveFor(emp.id, dateKey);
    if(lv && lv.type === 'shiftSwap' && lv.toShift){
      const sw = (cfg.shifts || {})[lv.toShift];
      if(sw && sw.start) return sw.start;
    }
  }
  const own = emp && emp.scheduledStartTime;
  if(/^\d{1,2}:\d{2}$/.test(String(own || ''))) return own;
  const sh = (cfg.shifts || {})[emp && emp.shift];
  return (sh && sh.start) || '';
}
// نهاية الشيفت بنفس القاعدة
function effectiveEndHM(emp, cfg, dateKey){
  cfg = cfg || complianceCfg;
  if(typeof empShiftHours === 'function' && empShiftHours(emp)){ const e = _hmPlusHours(effectiveStartHM(emp, cfg, dateKey), empShiftHours(emp)); if(e) return e; }
  if(dateKey && emp){
    const lv = approvedLeaveFor(emp.id, dateKey);
    if(lv && lv.type === 'shiftSwap' && lv.toShift){
      const sw = (cfg.shifts || {})[lv.toShift];
      if(sw && sw.end) return sw.end;
    }
  }
  const own = emp && emp.scheduledEndTime;
  if(/^\d{1,2}:\d{2}$/.test(String(own || ''))) return own;
  const sh = (cfg.shifts || {})[emp && emp.shift];
  return (sh && sh.end) || '';
}

/* 🔀 موظف مرن بين الصباحي والمسائي
   ------------------------------------------------------------
   يتفعّل للموظفين المختارين فقط بـ flexibleMorningEvening=true.
   الاختيار هو أقرب بداية شيفت لوقت الحضور، وعند التعادل نختار
   الشيفت الأحدث حتى لا يتحول منتصف المسافة إلى تأخير ظالم.
   أي تبديل شيفت معتمد ليوم محدد يظل قرارًا صريحًا ويغلب الاختيار الآلي. */
function resolveAttendanceShift(clockInDate, emp, cfg){
  cfg = cfg || complianceCfg;
  const dateKey = clockInDate ? _dayKeyOf(clockInDate) : '';
  const approved = dateKey && emp ? approvedLeaveFor(emp.id,dateKey) : null;
  if(approved && approved.type==='shiftSwap' && approved.toShift){
    const chosen=(cfg.shifts||{})[approved.toShift]||{};
    return { key:approved.toShift, label:chosen.label||approved.toShift,
      start:chosen.start||'', end:chosen.end||'', mode:'approved' };
  }
  if(emp && emp.flexibleMorningEvening===true && clockInDate){
    const candidates=['morning','evening'].map(key=>{
      const x=(cfg.shifts||{})[key]||{};
      return {key,label:x.label||key,start:x.start||'',end:x.end||'',startMin:_hm2min(x.start)};
    }).filter(x=>/^\d{1,2}:\d{2}$/.test(x.start));
    if(candidates.length){
      const c=cai(clockInDate), inMin=c.getHours()*60+c.getMinutes();
      candidates.sort((a,b)=>{
        const da=Math.abs(inMin-a.startMin), db=Math.abs(inMin-b.startMin);
        return da===db ? b.startMin-a.startMin : da-db;
      });
      const x=candidates[0];
      return {key:x.key,label:x.label,start:x.start,end:x.end,mode:'auto'};
    }
  }
  const key=(emp&&emp.shift)||'';
  const def=(cfg.shifts||{})[key]||{};
  const fixed={key,label:def.label||key,start:effectiveStartHM(emp,cfg,dateKey),
    end:effectiveEndHM(emp,cfg,dateKey),mode:'fixed'};
  /* 🔀 v634 (06-10): الشيفت الأقرب تلقائي — موظفة شيفتها صباحي بس بتيجي 3:20 كل يوم كانت بتتحسب
     متأخرة 320 دقيقة = 32 ساعة خصم في اليوم. لو جت متأخرة ساعة ونص أو أكتر عن شيفتها، ومعادها
     في نطاق شيفت تاني (من ساعة قبل بدايته لحد autoShiftWindowMin دقيقة بعدها) → تتحسب على الشيفت ده (mode:'auto_other')
     وبيبان للمالك في السجل. المالك بعدها يقرّر: يحوّلها للشيفت ده أو يحاسبها. */
  const win=Number((window.timeCfg||timeCfgDefaults||{}).autoShiftWindowMin);
  const W=isNaN(win)?120:win;   // بعد بداية الشيفت التاني بكام دقيقة لسه يتحسب عليه (التأخير بيتحسب عليه عادي)
  if(W>0 && clockInDate && /^\d{1,2}:\d{2}$/.test(String(fixed.start))){
    const c=cai(clockInDate), inMin=c.getHours()*60+c.getMinutes();
    if(inMin-_hm2min(fixed.start) >= 90){
      const other=Object.keys(cfg.shifts||{}).map(k=>({key:k,...(cfg.shifts[k]||{})}))
        .filter(x=>{ if(x.key===key || !/^\d{1,2}:\d{2}$/.test(String(x.start||''))) return false; const d=inMin-_hm2min(x.start); return d>=-60 && d<=W; })
        .sort((a,b)=>Math.abs(inMin-_hm2min(a.start))-Math.abs(inMin-_hm2min(b.start)))[0];
      if(other) return {key:other.key,label:other.label||other.key,start:other.start,end:other.end||'',mode:'auto_other'};
    }
  }
  return fixed;
}
window.resolveAttendanceShift=resolveAttendanceShift;

// clockInDate = وقت الحضور · empOrShiftKey = مستند الموظف (الأفضل) أو مفتاح
//   الشيفت (توافق قديم — الاختبارات القديمة بتناديها كده)
function computeLate(clockInDate, empOrShiftKey, cfg){
  cfg = cfg || complianceCfg;
  if(!clockInDate) return { lateMin: 0, penalized: false };
  let startHM;
  if(empOrShiftKey && typeof empOrShiftKey === 'object'){
    startHM = resolveAttendanceShift(clockInDate,empOrShiftKey,cfg).start;
  }else{
    const sh = (cfg.shifts||{})[empOrShiftKey];
    startHM = sh && sh.start;
  }
  if(!startHM) return { lateMin: 0, penalized: false };
  const _inC = cai(clockInDate);                       // 🕒 بساعة القاهرة
  const inMin = _inC.getHours()*60 + _inC.getMinutes();
  const lateMin = Math.max(0, inMin - _hm2min(startHM));
  return { lateMin, penalized: lateMin > (cfg.lateGraceMin||0) };
}

// 💰 إجمالي خصومات موظف في فترة: تأخير + تبديل شيفت + تبديل إجازة
// violations = [{type:'late'|'shiftSwap'|'dayoffSwap', ...}]
function computeDeductions(violations, cfg){
  cfg = cfg || complianceCfg;
  const per = Number(cfg.penalty) || 0;
  const list = (violations||[]).filter(v => v && (v.type==='late' ? v.penalized : true));
  return { count: list.length, total: list.length * per, items: list };
}

// 🏆 نتيجة المكافأة بـ3 عوامل (0..100) — كل عامل بيتطبّع لنسبة ثم بالوزن
// inp = { commitmentPct(0..100), salesValue, maxSalesValue, ratingPct(0..100) }
function computeRewardScore(inp, cfg){
  cfg = cfg || complianceCfg;
  const w = cfg.weights || { commitment:40, sales:30, rating:30 };
  const wsum = (w.commitment + w.sales + w.rating) || 100;
  const commit = Math.max(0, Math.min(100, Number(inp.commitmentPct)||0));
  const rating = Math.max(0, Math.min(100, Number(inp.ratingPct)||0));
  const salesPct = (inp.maxSalesValue > 0) ? Math.min(100, (Number(inp.salesValue)||0) / inp.maxSalesValue * 100) : 0;
  const score = (commit*w.commitment + salesPct*w.sales + rating*w.rating) / wsum;
  return {
    score: Math.round(score*10)/10,
    breakdown: {
      commitment: Math.round(commit*w.commitment/wsum*10)/10,
      sales: Math.round(salesPct*w.sales/wsum*10)/10,
      rating: Math.round(rating*w.rating/wsum*10)/10
    }
  };
}

// 🎯 نسبة الالتزام: تبدأ 100 وينزل منها لكل مخالفة (كل مخالفة -pointsPerViolation)
function commitmentPct(violationCount, pointsPerViolation){
  const pen = (pointsPerViolation!=null ? pointsPerViolation : 15);
  return Math.max(0, 100 - (Number(violationCount)||0) * pen);
}

// ============ 🔍 كشف المخالفات (غياب / تبديل يوم إجازة) ============
// بنقارن كل يوم شغل بالحضور الفعلي. النتيجة "مشتبه فيها" — الأدمن هو اللي بيقرر.
// shiftsByDay = { 'YYYY-MM-DD': true }  (الأيام اللي الموظف سجّل فيها حضور)
// resolved    = { 'YYYY-MM-DD': 'deducted'|'excused' }  (اللي الأدمن حسمها قبل كده)
function detectViolations(emp, fromDate, toDate, shiftsByDay, resolved, dayKeyFn){
  const out = [];
  if(!emp || emp.dayOff === undefined || emp.dayOff === null || emp.dayOff === '') return out;
  const off = Number(emp.dayOff);
  const start = new Date(fromDate), end = new Date(toDate);
  start.setHours(0,0,0,0); end.setHours(0,0,0,0);
  const key = dayKeyFn;
  let workedOnDayOff = null, missedWorkDays = [];

  for(let d = new Date(start); d <= end; d.setDate(d.getDate()+1)){
    const k = key(d);
    if(resolved && resolved[k]) continue;          // الأدمن حسمها خلاص
    const attended = !!(shiftsByDay && shiftsByDay[k]);
    const isOff = d.getDay() === off;
    if(isOff && attended) workedOnDayOff = k;       // اشتغل في يوم إجازته
    if(!isOff && !attended) missedWorkDays.push(k); // غاب في يوم شغله
  }

  // اشتغل في إجازته + غاب يوم شغل = تبديل يوم إجازة (مخالفة واحدة مش اتنين)
  if(workedOnDayOff && missedWorkDays.length){
    out.push({ type:'dayoffSwap', date: missedWorkDays[0], workedOn: workedOnDayOff,
               label:'بدّل يوم إجازته' });
    missedWorkDays = missedWorkDays.slice(1);
  }
  missedWorkDays.forEach(k => out.push({ type:'absence', date:k, label:'غياب في يوم شغل' }));
  return out;
}

// ===== 🔍 كشف المخالفات: غياب في يوم شغل / شغل في يوم إجازة (تبديل) =====
// بيقارن جدول الموظف بحضوره الفعلي على مدى فترة، ويرجع قايمة "مشتبه فيها"
// مفيش خصم تلقائي هنا — الأدمن هو اللي بيقرر (خصم / تجاهل).
//
// emps    : [{id, name, dayOff, createdAt}]
// shifts  : [{employeeId, clockInTs}]
// decided : { 'empId|YYYY-MM-DD': 'charged'|'ignored' }  القرارات اللي اتاخدت قبل كده
// يرجع: [{empId, empName, dateKey, type:'absent'|'workedDayOff', dow}]
function detectAttendanceIssues(emps, shifts, fromTs, toTs, decided, todayTs){
  decided = decided || {};
  const out = [];
  const DAY = 86400000;
  const keyOf = (d)=> _fmtKey(cai(d));                  // 🕒 بيوم القاهرة
  // حضور كل موظف بمفتاح اليوم
  const present = {};
  (shifts||[]).forEach(sh=>{
    if(!sh || !sh.clockInTs) return;
    present[sh.employeeId + '|' + caiDayKey(sh.clockInTs)] = true;
  });
  // 🕒 حدود الأيام ببداية اليوم في القاهرة (مش نص الليل المحلي)
  const _fs = caiParts(fromTs), _ts_ = caiParts(toTs), _ns = caiParts(todayTs || Date.now());
  const start = new Date(caiDayStart(_fs.y, _fs.m, _fs.d));
  const end   = new Date(caiDayStart(_ts_.y, _ts_.m, _ts_.d));
  const today = new Date(caiDayStart(_ns.y, _ns.m, _ns.d));

  for(let t = start.getTime(); t <= end.getTime(); ){
    const d = new Date(t);
    const _p = caiParts(t);
    const _next = caiDayStart(_p.y, _p.m, _p.d + 1);   // خطوة يوم قاهري كامل (التوقيت الصيفي)
    if(d.getTime() >= today.getTime()){ t = _next; continue; }   // النهاردة لسه مخلصش
    const _dc = cai(t);
    const dateKey = _fmtKey(_dc), dow = _dc.getDay();
    const _tCur = t;                                   // ⚠️ نمسك اليوم الحالي قبل ما نخطي
    t = _next;
    (emps||[]).forEach(e=>{
      if(!e || e.active === false) return;
      if(e.dayOff === undefined || e.dayOff === null || e.dayOff === '') return;   // ملوش جدول
      if(e.createdAt){                                                            // قبل ما يتسجّل
        const _cp = caiParts(new Date(e.createdAt).getTime());
        if(_tCur < caiDayStart(_cp.y, _cp.m, _cp.d)) return;
      }
      const k = e.id + '|' + dateKey;
      if(decided[k]) return;                                                        // اتقرر فيها قبل كده
      const isOff = (typeof effectiveDayOffKey === 'function')
        ? effectiveDayOffKey(e, dateKey) === dateKey
        : Number(e.dayOff) === dow;
      const came  = !!present[k];
      const leave = approvedLeaveFor(e.id, dateKey);
      // إجازة يوم approved: المرتب يخصم اليوم تلقائيًا، لكن مفيش مخالفة/جزاء إضافي.
      const approvedAbsence = !!(leave && leave.type === 'dayoff');
      if(!isOff && !came && !approvedAbsence) out.push({ empId:e.id, empName:e.name, dateKey, type:'absent', dow });
      else if(isOff && came)   out.push({ empId:e.id, empName:e.name, dateKey, type:'workedDayOff', dow });
    });
  }
  return out;
}

// بيجمّع نتايج الكشف: لو موظف اشتغل يوم إجازته + غاب يوم شغل في نفس الأسبوع → ده تبديل يوم إجازة
function pairSwaps(issues){
  const byEmpWeek = {};
  const weekOf = (dateKey)=>{
    const d = new Date(dateKey + 'T00:00:00');
    const s = new Date(d); s.setDate(d.getDate() - d.getDay());
    return s.toISOString().slice(0,10);
  };
  (issues||[]).forEach(i=>{
    const k = i.empId + '|' + weekOf(i.dateKey);
    (byEmpWeek[k] = byEmpWeek[k] || []).push(i);
  });
  const swaps = [], singles = [];
  Object.values(byEmpWeek).forEach(list=>{
    const worked = list.filter(x=> x.type==='workedDayOff');
    const absent = list.filter(x=> x.type==='absent');
    const n = Math.min(worked.length, absent.length);
    for(let i=0;i<n;i++) swaps.push({ ...absent[i], type:'dayoffSwap', pairedWith: worked[i].dateKey });
    singles.push(...worked.slice(n), ...absent.slice(n));
  });
  return { swaps, singles };
}

// ===== ⏳ نظام رصيد الوقت (بديل خصم الـ50 جنيه) =====
// كل 10 دقايق تأخير = ساعة · بريك زايد >20 دقيقة = ساعة · تبديل بعد الأول = 4 ساعات
// وكل 7 ساعات متراكمة في الشهر = يوم يتخصم من المرتب
const timeCfgDefaults = {
  lateMinPerHour: 10,      // كل كام دقيقة تأخير تساوي ساعة
  autoShiftWindowMin: 120, // v634: جت خلال كام دقيقة من بداية شيفت تاني = تتحسب عليه (0 = مقفول)
  breakMin: 30,            // مدة البريك المسموحة (دقيقة)
  breakGraceMin: 5,        // سماح إضافي بعد مدة البريك
  breakMinPerHour: 10,     // كل كام دقيقة زيادة في البريك تساوي ساعة (زي التأخير)
  swapFreePerMonth: 1,     // كام تبديل مجاني في الشهر
  swapHours: 4,            // ساعات التبديل بعد المجاني
  hoursPerDay: 8,          // يوم العمل المالي = 8 ساعات
  maxDaysPerMonth: 0,      // سقف أيام الخصم الشهري (0 = مفتوح)
  minStaffPerDay: 2,       // أقل عدد موظفين لازم يفضلوا في الفرع (لكل فرع يتظبط)
  breakPerDay: 1,          // كام بريك مسموح في اليوم
  maxOnBreak: 1,           // كام موظف يقدروا يطلعوا بريك مع بعض
  commitPointsPerHour: 5,  // كل ساعة رصيد بتنزّل درجة الالتزام كام نقطة
  outWeeklyHours: 7,       // ساعات الأسبوع اللي بتطلّعه من السباق الأسبوعي
  outMonthlyHours: 14,     // ساعات الشهر اللي بتطلّعه من السباق الشهري
  commitGate: 90,          // 🚪 أقل نسبة التزام لدخول المكافأة (أقل منها = خارج تمامًا)
  allowedHoursWeek: 2,     // الرصيد المسموح في الأسبوع
  allowedHoursMonth: 8,    // الرصيد المسموح في الشهر (= يوم عمل مالي)
  maxLateHoursPerDay: 0,   // 🧢 سقف عقوبة التأخير في اليوم الواحد (0 = مفيش سقف — الأدمن يحدده)
  timeAmnestyUntil: '',    // 🩹 عفو شامل: أي رصيد بتاريخه ≤ ده مبيتحسبش خالص
  earlyMinPerHour: 10,     // 🚪 الانصراف بدري: كل كام دقيقة = ساعة (زي التأخير)
  earlyGraceMin: 5,        // 🚪 سماح النقص عن مدة الشيفت قبل أي خصم
  maxEarlyHoursPerDay: 8,  // 🧢 سقف عقوبة الانصراف بدري في اليوم (8 = يوم واحد بحد أقصى)
  absenceHours: 8,         // legacy فقط — متساب للتوافق مع الإعدادات القديمة
  unauthorizedAbsenceHours: 4, // 🚫 v492: الغياب بدون إذن = يوم غياب عادي + 4 ساعات رصيد إضافية
  autoCloseBreakMult: 2,   // البريك بيتقفل تلقائي بعد كام ضعف من مدته
  breakAlertBeeps: 4,      // 🔔 بعد ما مدة البريك تخلص: بيرن كام مرة (مرة كل دقيقة) جوه فترة السماح
  maxShiftHours: 14,       // 🚨 أطول شيفت معقول — فوق كده يبقى "نسيت الانصراف" مش شغل
  overtimeNeedsApproval: true,  // ⏱️ الأوفرتايم مبيتدفعش غير بموافقة المالك (قرار المالك)
  // 🗓️ رصيد الإجازات — **أسبوعي** (قرار المالك): يوم إجازة لكل أسبوع،
  //    والأسبوع من **السبت للجمعة**. أي يوم زيادة في نفس الأسبوع بيتخصم
  //    حتى لو المالك اعتمده. والأسبوع الناقص آخر الشهر ليه يومه برضه.
  weekOffDays: 1,          // كام يوم إجازة لكل أسبوع
  weekStartDow: 6,         // بداية الأسبوع (6 = السبت — getDay بتاعت القاهرة)
  // ⏱️ أقل عدد ساعات عشان اليوم يتعدّ **يوم حضور** (قرار المالك: 8).
  //    من غير ده، دخول ٥ دقايق كان بيتعدّ يوم كامل — وده مهم أوي مع
  //    قاعدة "اشتغلت يوم إجازتك = يوم فلوس زيادة".
  minShiftHours: 8,
  minShiftGraceMin: 15,  // سماح على الحد الأدنى (وقت تسجيل الانصراف)
  // 🛡️ تاريخ تشغيل المحرك الأسبوعي — أي يوم قبله مبيتحكمش عليه غياب.
  //    ⚠️ **لازم يتحط قبل أول صرف**: المحرك بيقرا آخر أيام الشهر اللي
  //    فات (الأسبوع بيتحاسب حيث يخلص)، وأول شهر مفيش بيانات فالموظفة
  //    الملتزمة بتظهر عليها أيام غياب وخصم حقيقي. فاضي = مفيش حارس.
  weeklyStartFloor: ''
};

// 🎯 درجة الالتزام من رصيد الساعات (بديل العد بالمخالفات)
function commitmentFromHours(hours, cfg){
  cfg = cfg || timeCfgDefaults;
  const per = Number(cfg.commitPointsPerHour) || 5;
  return Math.max(0, Math.min(100, 100 - (Number(hours)||0) * per));
}

// 🚪 هل الموظف مؤهّل للمكافأة؟ — الالتزام شرط دخول مش مجرد وزن
// أقل من العتبة (90% افتراضي) = خارج المكافأة مهما كانت مبيعاته وتقييمه
// period = 'week' | 'month' — كل فترة ليها رصيدها المسموح
// عند الرصيد المسموح بالظبط → النسبة = العتبة (90%) → لسه مؤهّل
// أكتر منه → تحت العتبة → خارج المكافأة
function rewardEligibility(hours, period, cfg){
  cfg = cfg || timeCfgDefaults;
  const gate = Number(cfg.commitGate) || 90;
  const allowed = period === 'month'
    ? (Number(cfg.allowedHoursMonth) || 8)
    : (Number(cfg.allowedHoursWeek) || 2);
  const h = Math.max(0, Number(hours) || 0);
  // النسبة منسوبة لرصيد الفترة: عند allowed تساوي gate بالظبط
  const commit = allowed > 0
    ? Math.max(0, Math.min(100, 100 - (h / allowed) * (100 - gate)))
    : (h > 0 ? 0 : 100);
  return {
    commitPct: Math.round(commit * 10) / 10,
    gate,
    period: period === 'month' ? 'month' : 'week',
    eligible: h <= allowed,
    hours: h,
    allowedHours: allowed,
    hoursLeft: Math.max(0, allowed - h)
  };
}

// 🏁 هل الموظف خرج من السباق؟ (أسبوعي/شهري حسب ساعاته)
function isOutOfRace(hours, period, cfg){
  cfg = cfg || timeCfgDefaults;
  const limit = period === 'week'
    ? (Number(cfg.outWeeklyHours) || 0)
    : (Number(cfg.outMonthlyHours) || 0);
  return limit > 0 && (Number(hours)||0) >= limit;
}

// ===== 🖼️ نظام الإطارات: يومي + تارجت الشيفت + أسبوعي + سلاسل + جماعي =====
const framesDefaults = {
  minWeekDays: 5,     // أقل أيام حضور فعلية عشان "أسبوع نضيف" يتحسب (سد ثغرة أسبوع اشتغل فيه يومين)
  streakSilver: 4,    // 🥈 عدد الأسابيع النضيفة المتتالية للفضي
  streakGold: 8       // 🥇 وللدهبي
};

// أسبوع العمل المصري: السبت → الجمعة. المفتاح = تاريخ السبت
function frameWeekStart(d){
  const dt = cai(d); dt.setHours(0,0,0,0);             // 🕒 يوم القاهرة
  dt.setDate(dt.getDate() - ((dt.getDay() + 1) % 7));   // Sat=6→0 · Sun=0→1 · ... · Fri=5→6
  return dt;                                           // ⚠️ Date "عرض" — استخدم _fmtKey مش todayStr
}
function frameWeekLabel(d){ return 'W' + _fmtKey(frameWeekStart(d)); }

// 🎯 صافي مبيعات فريق شيفت من صفوف مبيعات اليوم
// نفس منطق عمولة التارجت: المرتجع الكامل بيستبعد الأصل (reversed) وصف العكس (isReversal)
// عشان ميتحسبش مرتين — والفواتير اللي من غير بياع مسجّل مش بتتحسب لأي شيفت
function shiftTeamNet(rows, teamIds){
  const set = new Set(teamIds || []);
  return (rows || []).filter(r => r && !r.reversed && !r.isReversal && set.has(r.sellerEmployeeId))
                     .reduce((s, r) => s + (Number(r.total) || 0), 0);
}

// 🟢 يوم نضيف (حي): حضر النهارده + صفر رصيد غير معذور بتاريخ النهارده
// "حي" يعني بيتسحب فورًا لو نزل رصيد (تأخير بريك / انصراف بدري) — الحساب بيتعاد مع كل snapshot
function dailyCleanFrame(empId, dateKey, credit, shiftRows){
  const attended = (shiftRows || []).some(s => s.employeeId === empId && s.clockInTs
                    && caiDayKey(s.clockInTs) === dateKey);
  if(!attended) return false;
  const hours = (credit || []).filter(x => x && x.employeeId === empId && tcCounts(x) && x.date === dateKey)
                              .reduce((a, x) => a + (Number(x.hours) || 0), 0);
  return hours === 0;
}

// 🏅 أسبوع نضيف (بيتحسب على أسبوع مكتمل): صفر رصيد + حد أدنى أيام حضور فعلية
function weeklyCleanFrame(empId, weekStartDate, credit, shiftRows, cfg){
  cfg = cfg || framesDefaults;
  const daySet = new Set();
  for(let i = 0; i < 7; i++){
    const d = new Date(weekStartDate); d.setDate(d.getDate() + i);
    daySet.add(_fmtKey(d));                            // weekStartDate جاية من frameWeekStart (عرض)
  }
  const attendedDays = new Set(
    (shiftRows || []).filter(s => s.employeeId === empId && s.clockInTs && daySet.has(caiDayKey(s.clockInTs)))
                     .map(s => caiDayKey(s.clockInTs)));
  if(attendedDays.size < (Number(cfg.minWeekDays) || 5)) return false;
  const hours = (credit || []).filter(x => x && x.employeeId === empId && tcCounts(x) && daySet.has(x.date))
                              .reduce((a, x) => a + (Number(x.hours) || 0), 0);
  return hours === 0;
}

// 🥈🥇 مستوى السلسلة من عدد الأسابيع النضيفة المتتالية (0 = مفيش، 1 = فضي، 2 = دهبي)
function streakLevel(count, cfg){
  cfg = cfg || framesDefaults;
  const n = Number(count) || 0;
  return n >= (cfg.streakGold || 8) ? 2 : n >= (cfg.streakSilver || 4) ? 1 : 0;
}
window.frameWeekStart = frameWeekStart;
window.frameWeekLabel = frameWeekLabel;
window.shiftTeamNet = shiftTeamNet;
window.dailyCleanFrame = dailyCleanFrame;
window.weeklyCleanFrame = weeklyCleanFrame;
window.streakLevel = streakLevel;
window.framesDefaults = framesDefaults;

// ساعات التأخير من دقايق التأخير (تقريب لأسفل)
function lateHoursFrom(lateMin, cfg){
  cfg = cfg || timeCfgDefaults;
  const per = Number(cfg.lateMinPerHour) || 10;
  let h = Math.floor(Math.max(0, Number(lateMin) || 0) / per);
  const cap = Number(cfg.maxLateHoursPerDay) || 0;   // سقف اليوم الواحد لو الأدمن حدده
  if(cap > 0 && h > cap) h = cap;
  return h;
}

// ساعات البريك الزايد — متدرّجة زي التأخير بالظبط (مفيش ثغرة سماح كبير)
// الزيادة = مدة البريك الفعلية − المسموحة − السماح الإضافي، وكل (breakMinPerHour) دقيقة = ساعة
function breakHoursFrom(actualMin, allowedMin, cfg){
  cfg = cfg || timeCfgDefaults;
  const allowed = Number(allowedMin != null ? allowedMin : cfg.breakMin) || 30;
  const grace = Number(cfg.breakGraceMin) || 0;
  const over = Math.max(0, (Number(actualMin)||0) - allowed - grace);
  const per = Number(cfg.breakMinPerHour) || 10;
  return Math.floor(over / per);
}

/* ============================================================
   🔔 حالة تنبيه البريك — دالة نقية (نفسها بالظبط متكررة في POS)
   ------------------------------------------------------------
   الفكرة اللي اتفقنا عليها: الموظفة بتنسى ترجّع تسجيل البريك، فبدل ما
   تتفاجئ بخصم، بننبّهها **قبل** ما الخصم يبدأ:
     · قبل الـ breakMin           → 'ok'    (عداد عادي)
     · من breakMin لحد +grace     → 'alert' (تنبيه + رنة كل دقيقة)
     · بعد grace                  → 'over'  (الخصم بيتحسب عادي — من غير رنين)
   الرنين محدود بـ breakAlertBeeps دقيقة عشان ميبقاش إزعاج مستمر.

   ⚠️ الرنة بتتقاس بالدقيقة الصحيحة (overMin) مش بالثواني — عشان أي ticker
   (10 ثانية أو 30) يطلّع نفس عدد الرنّات بالظبط.
   ============================================================ */
function breakAlertState(brk, cfg, nowTs){
  cfg = cfg || timeCfgDefaults;
  if(!brk || brk.endTs) return { phase:'none', elapsedMin:0, beep:false };
  const start = Number(brk.startTs);
  if(!start) return { phase:'none', elapsedMin:0, beep:false };
  const now = Number(nowTs) || Date.now();
  const elapsedMin = Math.floor((now - start) / 60000);
  if(elapsedMin < 0) return { phase:'none', elapsedMin:0, beep:false };

  const allowed = Number(cfg.breakMin) || 30;
  const grace   = Math.max(0, Number(cfg.breakGraceMin) || 0);
  const beeps   = Math.max(0, cfg.breakAlertBeeps == null ? 4 : Number(cfg.breakAlertBeeps));
  // 🧟 بريك منسي من يوم فات (السيستم بيقفله تلقائي لما التطبيق يفتح) — مننبّهش عليه
  const staleAfter = allowed * (Number(cfg.autoCloseBreakMult) || 2) + 120;
  if(elapsedMin > staleAfter) return { phase:'stale', elapsedMin, beep:false };

  if(elapsedMin < allowed){
    return { phase:'ok', elapsedMin, leftMin: allowed - elapsedMin, overMin:0, graceLeftMin: grace, beep:false };
  }
  const overMin = elapsedMin - allowed;
  const inGrace = overMin < grace;
  return {
    phase: inGrace ? 'alert' : 'over',
    elapsedMin, leftMin: 0, overMin,
    graceLeftMin: Math.max(0, grace - overMin),
    beep: inGrace && overMin < beeps          // رنة واحدة في كل دقيقة من دقايق التنبيه
  };
}

/* ☕🚨 قفل البريك — بسقف
   ------------------------------------------------------------
   الباج: `durMin = now − startTs` من غير أي سقف. الموظفة تنسى تقفل
   البريك وترجع تاني يوم تدوس "رجعت" → 1200 دقيقة = 20 ساعة →
   breakHoursFrom بتطلّع ~116 ساعة رصيد ≈ 16 يوم خصم من مرتبها.
   والقفل التلقائي كان بيعمل نفس الغلط: بيحط endTs على الحد (60 دقيقة)
   وبيسجّل durationMin بالمدة الحقيقية ويخصم عليها.

   القاعدة: بريك أطول من breakMin × autoCloseBreakMult = **نسيان**،
   بيتسجّل بالسقف ويتعلّم `forgotEndBreak` للمراجعة. الخصم بيبقى على
   السقف (ساعتين) مش على النسيان. */
function breakCloseInfo(brk, cfg, nowTs){
  cfg = cfg || timeCfgDefaults;
  const start = Number(brk && brk.startTs) || 0;
  const now = Number(nowTs) || Date.now();
  const raw = start ? Math.max(0, Math.round((now - start) / 60000)) : 0;
  const allowed = Number(cfg.breakMin) || 30;
  const capMin = Math.round(allowed * (Number(cfg.autoCloseBreakMult) || 2));
  const forgot = raw > capMin;
  const durMin = forgot ? capMin : raw;
  return {
    rawMin: raw, durMin: durMin, forgot: forgot, capMin: capMin,
    endTs: forgot ? (start + capMin * 60000) : now,
    overHours: breakHoursFrom(durMin, allowed, cfg)
  };
}

/* 📷 بريكات اتقفلت من غير صورة رجوع — الكاميرا فشلت، محتاجة مراجعة */
function breaksMissingPhoto(breaks){
  return (breaks || []).filter(b=> b && b.endTs && b.endPhotoMissing);
}

/* 🚨 بريكات اتقفلت على إنها نسيان — للمراجعة */
function forgottenBreaks(breaks){
  return (breaks || []).filter(b=> b && b.forgotEndBreak);
}

/* 🚨 شيفتات مفتوحة أطول من المعقول = نسيان انصراف
   قرار المالك: **مبنقفلهاش تلقائي** — بننبّه بس، وهو يقفلها من "يوم سماح". */
function forgottenShifts(shifts, cfg, nowTs){
  cfg = cfg || (typeof window !== 'undefined' && window.timeCfg) || timeCfgDefaults;
  const now = Number(nowTs) || Date.now();
  const maxMin = (Number(cfg.maxShiftHours) || 14) * 60;
  return (shifts || []).filter(s=>{
    if(!s || s.clockOutTs || !s.clockInTs) return false;
    return Math.round((now - s.clockInTs)/60000) > maxMin;
  });
}

/* ⏱️ v492 — الأوفرتايم المنطقي يتعتمد تلقائيًا، والمشبوه بس يروح للمالك.
   - الحساب المرجعي = مدة الشيفت - 8س15د.
   - v659: أي أوفرتايم الموظفة قفلته بنفسها يتعتمد تلقائيًا لو الحساب مطابق ومفيش نسيان (من غير حد ساعتين).
   - نسيان انصراف / قفل 1ص تلقائي / رقم غير منطقي = مراجعة. */
function overtimeReviewInfo(s, cfg){
  cfg = cfg || (typeof window !== 'undefined' && window.timeCfg) || timeCfgDefaults;
  if(!s) return { needsReview:false, reason:'none', expected:0, asked:0 };
  /* 🏦 v658: الشيفت المنسي اللي السيستم قفله على ميعاد نهايته (أو آخر فاتورة + 15 د) = **اتحسم** —
     أوفرتايمه صفر والرصيد بيحسبه نسيان. مبيحتاجش مراجعة المالك. */
  if(s.bankAutoEnd) return { needsReview:false, reason:'bank_fixed', expected:0, asked:0 };
  if(s.needsClockOutReview || s.autoClosedAt1) return { needsReview:true, reason:'auto_closed', expected:0, asked:Number(s.overtimeMinutes)||0 };
  if(s.forgotClockOut) return { needsReview:true, reason:'forgot_clockout', expected:0, asked:Number(s.overtimeMinutes)||0 };
  if(!Number(s.clockOutTs)) return { needsReview:true, reason:'open_shift', expected:0, asked:Number(s.overtimeMinutes)||0 };
  const dur = Number(s.shiftMinutes) || Math.max(0, Math.round((Number(s.clockOutTs)-Number(s.clockInTs||0))/60000));
  const expected = Math.max(0, dur - (Number(s.stdShiftMin) || (8*60+15)));
  const asked = Number(s.overtimeMinutes)||0;
  if(Math.abs(expected-asked) > 2) return { needsReview:true, reason:'calc_mismatch', expected, asked };
  /* ✅ v659 قرار المالك 06-11: الموظفة اللي سجّلت انصرافها بنفسها = الأوفرتايم كله بيتعتمد لوحده، من غير حد.
     الحماية من النسيان فاضلة: شيفت أطول من maxShiftHours (14 س) بيتسجّل نسيان وبيتقفل على ميعاده. */
  return { needsReview:false, reason:'normal', expected, asked };
}
function autoApprovedOvertimeMinutes(s, cfg){
  if(!s) return 0;
  if(!s.otRequiresApproval) return Number(s.overtimeMinutes)||0;
  if(s.overtimeDecision === 'approved' || s.overtimeDecision === 'auto') return Number(s.overtimeApprovedMin)||Number(s.overtimeMinutes)||0;
  if(s.overtimeDecision === 'rejected') return 0;
  const info = overtimeReviewInfo(s, cfg);
  return info.needsReview ? 0 : (Number(s.overtimeMinutes)||0);
}
function pendingOvertimeShifts(shifts, cfg){
  return (shifts || []).filter(s=>{
    if(!s || !s.otRequiresApproval || (Number(s.overtimeMinutes)||0) <= 0) return false;
    if(s.overtimeDecision !== 'pending') return false;
    return overtimeReviewInfo(s, cfg).needsReview;
  });
}
window.overtimeReviewInfo = overtimeReviewInfo;
window.autoApprovedOvertimeMinutes = autoApprovedOvertimeMinutes;

/* 🚫 الغياب مبيتحسبش غير بعد ما الشيفت يخلص
   ------------------------------------------------------------
   الباج: الحساب كان بيقارن أيام الشغل اللي "عدّت" لحد **دلوقتي** بأيام
   الحضور. يعني الساعة 11 الصبح والشيفت بيبدأ 2 الضهر → اليوم بيتحسب
   يوم شغل مطلوب والموظفة لسه ماجتش → غياب وخصم في لوحة المرتب،
   وهي أصلًا لسه معادهاش جه. القاعدة دلوقتي: اليوم مبيتحكمش عليه
   غير بعد ما شيفت الموظفة نفسها يخلص. */
function shiftEndTsForDay(emp, dayDate, cCfg){
  const _dk = _dayKeyOf(dayDate);
  const _cfg = cCfg || complianceCfg;
  // الموظف المرن ممكن يشتغل المسائي؛ الغياب لا يُحكم عليه عند نهاية
  // الصباحي وهو ما زال مسموحًا له بالحضور للمسائي.
  const _lv = emp ? approvedLeaveFor(emp.id,_dk) : null;
  if(emp && emp.flexibleMorningEvening===true && !(_lv&&_lv.type==='shiftSwap')){
    const c=cai(dayDate);
    const ends=['morning','evening'].map(key=>{
      const d=(_cfg.shifts||{})[key]||{};
      if(!/^\d{1,2}:\d{2}$/.test(String(d.start||'')) || !/^\d{1,2}:\d{2}$/.test(String(d.end||''))) return null;
      const p=String(d.end).split(':').map(Number);
      let ts=caiStamp(c.getFullYear(),c.getMonth()+1,c.getDate(),p[0],p[1],0,0);
      if(_hm2min(d.end)<=_hm2min(d.start)){
        const n=cai(ts+86400000); ts=caiStamp(n.getFullYear(),n.getMonth()+1,n.getDate(),p[0],p[1],0,0);
      }
      return ts;
    }).filter(Number.isFinite);
    if(ends.length) return Math.max(...ends);
  }
  const endHM   = effectiveEndHM(emp, _cfg, _dk);
  const startHM = effectiveStartHM(emp, _cfg, _dk);
  if(!/^\d{1,2}:\d{2}$/.test(String(endHM))) return null;
  const parts = String(endHM).split(':').map(Number);
  const c = cai(dayDate);                                // 🕒 اليوم بالقاهرة
  let ts = caiStamp(c.getFullYear(), c.getMonth()+1, c.getDate(), parts[0], parts[1], 0, 0);
  // شيفت بيعدّي نص الليل (يبدأ 6 مساءً وينتهي 2 فجرًا) → بيخلص تاني يوم
  if(/^\d{1,2}:\d{2}$/.test(String(startHM)) && _hm2min(endHM) <= _hm2min(startHM)){
    const n = cai(ts + 86400000);
    ts = caiStamp(n.getFullYear(), n.getMonth()+1, n.getDate(), parts[0], parts[1], 0, 0);
  }
  return ts;
}
function lastAbsenceJudgeDay(emp, nowTs, cCfg){
  const now = Number(nowTs) || Date.now();
  let d = new Date(now);
  for(let i = 0; i < 3; i++){
    const endTs = shiftEndTsForDay(emp, d, cCfg);
    if(endTs == null){
      // مفيش ميعاد مسجّل → اليوم بيتحسب بعد ما يخلص بالكامل
      const _c = cai(d);
      const eod = caiDayEnd(_c.getFullYear(), _c.getMonth()+1, _c.getDate());
      if(now >= eod) break;
    }else if(now >= endTs) break;
    d = new Date(d.getTime() - 86400000);
  }
  const _dc = cai(d);                                    // 🕒 آخر اليوم بالقاهرة
  return new Date(caiDayEnd(_dc.getFullYear(), _dc.getMonth()+1, _dc.getDate()));
}

// ساعات التبديلات: الأول مجاني، واللي بعده بساعاته
function swapHoursFrom(swapCount, cfg){
  cfg = cfg || timeCfgDefaults;
  const free = Number(cfg.swapFreePerMonth) || 0;
  const charged = Math.max(0, (Number(swapCount)||0) - free);
  return charged * (Number(cfg.swapHours) || 0);
}

// تجميع رصيد الشهر وتحويله لأيام خصم
// entries = [{type:'late'|'break'|'swap', hours}]
function monthlyTimeSummary(entries, cfg){
  cfg = cfg || timeCfgDefaults;
  const totalHours = (entries||[]).reduce((x,e)=> x + (Number(e.hours)||0), 0);
  const perDay = Number(cfg.hoursPerDay) || 8;
  let days = Math.floor(totalHours / perDay);
  const cap = Number(cfg.maxDaysPerMonth) || 0;
  const capped = cap > 0 && days > cap;
  if(capped) days = cap;
  return {
    totalHours,
    days,
    remainderHours: totalHours - (days * perDay),
    capped,
    byType: {
      late:  (entries||[]).filter(e=> e.type==='late').reduce((x,e)=> x+(Number(e.hours)||0), 0),
      break: (entries||[]).filter(e=> e.type==='break').reduce((x,e)=> x+(Number(e.hours)||0), 0),
      swap:  (entries||[]).filter(e=> e.type==='swap').reduce((x,e)=> x+(Number(e.hours)||0), 0)
    }
  };
}

// قيمة الخصم بالجنيه = عدد الأيام × قيمة اليوم (المرتب ÷ 30)
function deductionAmount(days, monthlySalary){
  const dayValue = (Number(monthlySalary)||0) / 30;
  return Math.round((Number(days)||0) * dayValue);
}

// Manual owner deductions use the same binding payroll rule (base salary / 30),
// but preserve half-days and decimal day counts to the nearest piaster.
function manualPayrollDeduction(employee, mode, value){
  const salary = Number(employee && employee.baseSalary) || 0;
  let days = 0, amount = 0;
  if(mode === 'half_day') days = 0.5;
  else if(mode === 'day') days = 1;
  else if(mode === 'days') days = Number(value) || 0;
  else if(mode === 'money') amount = Number(value) || 0;
  if(mode !== 'money') amount = days * (salary / 30);
  amount = Math.round(amount * 100) / 100;
  days = Math.round(days * 1000) / 1000;
  return { ok: amount > 0 && (mode === 'money' || (salary > 0 && days > 0)), mode, days, amount,
    dayRate: Math.round((salary / 30) * 100) / 100 };
}
function payrollManualMovementTs(dateKey){
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateKey||''));
  if(!m) return Date.now();
  return caiStamp(Number(m[1]), Number(m[2]), Number(m[3]), 12, 0, 0, 0);
}
window.manualPayrollDeduction = manualPayrollDeduction;
window.payrollManualMovementTs = payrollManualMovementTs;

// 🚪 ساعات الانصراف بدري — نفس منطق التأخير
// clockOutDate = وقت الانصراف الفعلي · shiftEnd = "HH:MM" نهاية شيفته
/* ⏰ نهاية شيفت الموظف كـ **طابع زمني** (مش ساعة في اليوم)
   ------------------------------------------------------------
   ⚠️ الباج اللي ده بيقفله: earlyLeaveHours كان بيقارن ساعة الخروج بساعة
   نهاية الشيفت كأرقام في نفس اليوم. لو الموظفة نسيت الانصراف وسجّلته
   تاني يوم الصبح 11 وشيفتها بينتهي 22:00 → النظام يفهمها "مشيت بدري
   11 ساعة" = 66 ساعة رصيد = 9 أيام خصم من مرتبها. بالطابع الزمني
   الخروج بعد نهاية الشيفت مبيطلّعش أي "بدري" مهما عدّى الوقت. */
function expectedShiftEndTs(shift, emp, cCfg){
  if(!shift || !shift.clockInTs) return null;
  const cfg = cCfg || (typeof complianceCfg !== 'undefined' ? complianceCfg : null);
  const sdef = (cfg && cfg.shifts) ? cfg.shifts[emp && emp.shift] : null;
  let endHM = (emp && emp.scheduledEndTime) || (sdef && sdef.end) || '';
  if(typeof empShiftHours === 'function' && empShiftHours(emp)){ const _st = (emp && emp.scheduledStartTime) || (sdef && sdef.start) || ''; const _e = _hmPlusHours(_st, empShiftHours(emp)); if(_e) endHM = _e; }
  if(!/^\d{1,2}:\d{2}$/.test(String(endHM))) return null;
  const parts = String(endHM).split(':').map(Number);
  const base = cai(shift.clockInTs);                     // 🕒 يوم الحضور بالقاهرة
  let ts = caiStamp(base.getFullYear(), base.getMonth()+1, base.getDate(), parts[0], parts[1], 0, 0);
  if(ts <= shift.clockInTs){                                        // شيفت بيعدّي نص الليل
    const n = cai(ts + 86400000);
    ts = caiStamp(n.getFullYear(), n.getMonth()+1, n.getDate(), parts[0], parts[1], 0, 0);
  }
  return ts;
}

// 🚪 ساعات الانصراف بدري — نفس منطق التأخير
// clockOutDate = وقت الانصراف الفعلي · shiftEnd = "HH:MM" نهاية شيفته
// expectedEndTs (اختياري) = نهاية الشيفت كطابع زمني — لو اتبعت بيتحسب بيه
//   وده الصح، لأن مقارنة "ساعة اليوم" بتنهار لو الخروج اتسجّل بعد نص الليل.
function earlyLeaveHours(clockOutDate, shiftEnd, cfg, expectedEndTs){
  cfg = cfg || timeCfgDefaults;
  if(!clockOutDate) return { earlyMin: 0, hours: 0 };
  let earlyMin;
  if(expectedEndTs){
    earlyMin = Math.max(0, Math.round((Number(expectedEndTs) - clockOutDate.getTime()) / 60000));
  }else{
    if(!shiftEnd) return { earlyMin: 0, hours: 0 };
    const _outC = cai(clockOutDate);                   // 🕒 بساعة القاهرة
    const outMin = _outC.getHours()*60 + _outC.getMinutes();
    const endMin = _hm2min(shiftEnd);
    earlyMin = Math.max(0, endMin - outMin);
  }
  const per = Number(cfg.earlyMinPerHour) || 10;
  let hours = Math.floor(earlyMin / per);
  const cap = Number(cfg.maxLateHoursPerDay) || 0;
  if(cap > 0 && hours > cap) hours = cap;
  return { earlyMin, hours };
}

/* 🚪 الانصراف بدري — **بالنقص في الساعات، مش بساعة الخروج**
   ------------------------------------------------------------
   الباج اللي ده بيقفله (حالة حبيبة، 6 أغسطس):
   الحساب القديم كان بيقارن ساعة الانصراف بميعاد نهاية الشيفت وخلاص.
   موظفة جت بدري وكمّلت 8 ساعات كاملة ومشيت قبل ميعاد النهاية →
   285 دقيقة "بدري" = 28 ساعة رصيد = **4 أيام خصم من مرتبها** وهي
   شغّالة شيفتها كامل. النظام مكانش بيسأل أصلًا "هي اشتغلت كام ساعة؟".

   القاعدة دلوقتي: الخصم على **النقص الحقيقي** =
       مدة الشيفت المجدولة − اللي اشتغلته فعلًا − دقايق التأخير (اتخصمت أصلًا)
   • جت بدري وكمّلت ساعاتها  → صفر
   • اتأخرت ومشيت في ميعادها → صفر هنا (التأخير بياخد حقه لوحده، مش مرتين)
   • مشيت فعلًا قبل ما تكمّل  → النقص بس
   وبونص: الحساب ده **مالوش دعوة بأي توقيت** — فروق الساعة مش هتلمسه. */
function scheduledShiftMinutes(emp, cfg, dayKey){
  cfg = cfg || complianceCfg;
  const sHM = effectiveStartHM(emp, cfg, dayKey);
  const eHM = effectiveEndHM(emp, cfg, dayKey);
  if(!/^\d{1,2}:\d{2}$/.test(String(sHM)) || !/^\d{1,2}:\d{2}$/.test(String(eHM))) return 0;
  let mins = _hm2min(eHM) - _hm2min(sHM);
  if(mins <= 0) mins += 1440;            // شيفت بيعدّي نص الليل
  /* 🛡️ v633 (06-10): معاد شيفت «11:00 → 07:00» (نهاية اتكتبت 7 صباحًا بدل 7 مساءً) كان بيطلع 20 ساعة،
     فموظفة اشتغلت 8 ساعات اتحسب عليها «ناقص 714 دقيقة» و12 ساعة خصم في اليوم (161 ساعة في الشهر).
     مفيش شيفت في المحل أطول من 16 ساعة — أطول من كده = معاد غلط = مفيش حكم انصراف بدري. */
  if(mins > 16 * 60){ try{ console.warn('scheduledShiftMinutes: معاد شيفت مش منطقي', emp && emp.name, sHM, eHM); }catch(_){} return 0; }
  return mins;
}
function earlyLeaveFromWorked(workedMin, requiredMin, lateMin, cfg){
  cfg = cfg || timeCfgDefaults;
  const req = Number(requiredMin) || 0;
  if(req <= 0) return { earlyMin: 0, hours: 0 };       // ملوش شيفت مجدول = مفيش حكم
  const grace = Number(cfg.earlyGraceMin);
  const g = isNaN(grace) ? 5 : grace;
  const shortfall = Math.max(0, req - (Number(workedMin)||0) - (Number(lateMin)||0) - g);
  const per = Number(cfg.earlyMinPerHour) || 10;
  let hours = Math.floor(shortfall / per);
  const cap = Number(cfg.maxEarlyHoursPerDay) || Number(cfg.maxLateHoursPerDay) || 0;
  if(cap > 0 && hours > cap) hours = cap;              // 🧢 حادثة واحدة متاكلش المرتب
  return { earlyMin: shortfall, hours };
}
window.scheduledShiftMinutes = scheduledShiftMinutes;
window.earlyLeaveFromWorked = earlyLeaveFromWorked;

/* ⏰➕ v629 — «الشغل الزيادة يسد التأخير الأول» (قرار المالك 01-10)
   المثال: معادها 10–6 (8 ساعات)، جت 12، مشيت 10 بالليل = 10 ساعات شغل.
   - الشغل لحد مدة شيفتها (8 ساعات) بيعوّض التأخير: لو وصلت لـ8 ساعات، التأخير اتسد كله.
   - اللي بعد كده بس هو الأوفرتايم (زي ما هو: المدة − 8:15) — فوقت التعويض مبيتدفعش مرتين.
   - تعويض جزئي (مشيت قبل ما تكمّل) = العقوبة بتتحسب على الدقايق اللي لسه ناقصة بس.
   بيرجّع { coveredMin, remainingMin, hours } — hours بنفس معدل التأخير (lateHoursFrom). */
function lateCompensation(workedMin, requiredMin, lateMin, cfg){
  const L = Math.max(0, Math.round(Number(lateMin) || 0));
  const req = Number(requiredMin) > 0 ? Number(requiredMin) : (8*60 + 15);
  const W = Math.max(0, Number(workedMin) || 0);
  // لو كانت جت في معادها ومشيت في معادها كانت هتشتغل (req − L) من وقت ما وصلت
  const covered = Math.min(L, Math.max(0, Math.round(W - (req - L))));
  const remaining = L - covered;
  return { coveredMin: covered, remainingMin: remaining, hours: lateHoursFrom(remaining, cfg) };
}
window.lateCompensation = lateCompensation;

// 🚫 ساعات الغياب بدون عذر
function absenceHoursFrom(cfg){
  cfg = cfg || timeCfgDefaults;
  // v492: قرار المالك ثابت افتراضيًا 4 ساعات. بنستخدم الحقل الجديد عشان
  // إعداد قديم absenceHours=8 مايرجعش السياسة القديمة بالغلط.
  const v = Number(cfg.unauthorizedAbsenceHours);
  return Number.isFinite(v) && v >= 0 ? v : 4;
}

// 🩹 العفو الشامل — «اللي فات كله، ومن بكرا نحسب»
// ليه إعداد بتاريخ مش تعليم البنود واحد واحد: البند ممكن يتسجّل **بعد** ما
// العفو يتنفّذ وهو على يوم قديم (شيفت اتقفل متأخر، بند اتزرع من الأدمن) —
// التعليم اليدوي كان هيفوّته وهو يتخصم. التاريخ بيغطي أي بند قديم للأبد.
// المقارنة نصية لأن YYYY-MM-DD بترتّب نصيًا صح.
function tcAmnestied(dateStr, cfg){
  cfg = cfg || (typeof window !== 'undefined' && window.timeCfg) || timeCfgDefaults;
  const until = String((cfg && cfg.timeAmnestyUntil) || '').trim();
  const d = String(dateStr || '').trim();
  if(!until || !d) return false;       // بند من غير تاريخ **بيتحسب** (مش بيفلت بالعفو)
  return d <= until;
}
// بند رصيد وقت بيتحسب في الخصم/المكافأة ولا لأ
function tcCounts(x, cfg){
  return !!x && !x.excused && !tcAmnestied(x.date, cfg);
}

// 🩺 تطبيق العذر: بيصفّر ساعات السجل ويحتفظ بيه للتاريخ
// entry = {type, hours, excused, excuseReason}
function applyExcuse(entry, reason){
  return { ...entry, hours: 0, originalHours: entry.hours, excused: true, excuseReason: reason || 'بعذر' };
}

// ⏰ هل الشيفت محتاج قفل تلقائي؟ (نسي يسجّل انصراف)
function needsAutoClose(shift, nowTs){
  if(!shift || shift.clockOutTs) return false;
  const now = nowTs || Date.now();
  const start = new Date(shift.clockInTs);
  const endOfDay = new Date(start); endOfDay.setHours(23,59,59,999);
  return now > endOfDay.getTime();
}

// ☕ هل البريك محتاج قفل تلقائي؟
function breakNeedsAutoClose(brk, nowTs, cfg){
  cfg = cfg || timeCfgDefaults;
  if(!brk || brk.endTs) return false;
  const now = nowTs || Date.now();
  const limitMin = (Number(cfg.breakMin) || 30) * (Number(cfg.autoCloseBreakMult) || 2);
  return (now - brk.startTs) > limitMin * 60000;
}

// ===== 👥 تغطية الفرع: كام موظف متاح يوم معيّن =====
// بيحسب المتاحين بعد استبعاد: يوم إجازته + الأذونات الموافق عليها
function coverageOnDate(emps, approvedLeaves, dateKey){
  const d = new Date(dateKey + 'T00:00:00');
  const dow = d.getDay();
  const offIds = new Set();
  (approvedLeaves||[]).forEach(l=>{ if(l.dateKey === dateKey && l.status === 'approved') offIds.add(l.empId); });
  const available = (emps||[]).filter(e=>{
    if(e.active === false) return false;
    if(String(e.dayOff) === String(dow)) return false;   // يوم إجازته الأسبوعي
    if(offIds.has(e.id)) return false;                    // إذن موافق عليه
    return true;
  });
  return { available: available.length, names: available.map(e=> e.name) };
}

// هل الطلب ده هيكسر الحد الأدنى للتغطية؟
function checkLeaveRequest(emps, approvedLeaves, dateKey, minStaff){
  const before = coverageOnDate(emps, approvedLeaves, dateKey);
  const after = Math.max(0, before.available - 1);
  const min = Number(minStaff) || 0;
  return {
    availableBefore: before.available,
    availableAfter: after,
    minStaff: min,
    safe: after >= min,
    shortBy: Math.max(0, min - after)
  };
}
// <<< COMPLIANCE_END

// 🔗 تعريض أدوات الالتزام على window (لازم بعد تعريفها) عشان بلوكات السكريبت التانية تستخدمها
window.detectAttendanceIssues = detectAttendanceIssues;
window.pairSwaps = pairSwaps;
window.complianceCfg = complianceCfg;
window.timeCfgDefaults = timeCfgDefaults;
window.timeCfg = timeCfgDefaults;   // ⏳ إعدادات رصيد الوقت (الأدمن بيعدّلها)

/* ============================================================
   💬 fsChatApi — الجسر بين الشات (compat) وتطبيق الحضور (modular)
   ------------------------------------------------------------
   `chat-staff-ui.js` ملف **واحد مشترك** بين POS وOffice وsales —
   مصدر واحد، مفيش نسخة تتنسى. بس هو مكتوب بـcompat
   (`db.collection(...)`) وsales شغّال modular.

   🔴 ليه ماحمّلناش compat جنب modular هنا: هيبقى **Firebase app
      تاني مستقل**، وجلسة الدخول بتتخزن باسم التطبيق — فالتطبيق
      التاني بيبقى **مش مسجّل دخول**. وقواعد `customer_chat` بتطلب
      `isStaff()`، يعني الشات كان هيرجع permission-denied على طول.
      (نفس درس عزل الجلسات: تطبيقات منفصلة = جلسات منفصلة.)

   ✅ فبدل ما ننسخ الشات، بنعرّض **٤ عمليات** والملف المشترك
      بيكتشف البيئة وينادي اللي يناسبها.
   ⚠️ بيتعرض على `window` (§18) — الملف المشترك بيدوّر عليه هناك.
   ============================================================ */
window.fsChatApi = {
  watchConvs: function(col, sinceMs, onData, onErr){
    const q = query(collection(db, col),
      where('lastAt', '>', sinceMs), orderBy('lastAt', 'desc'), limit(60));
    return onSnapshot(q, function(snap){
      onData(snap.docs.map(function(d){ return Object.assign({ id: d.id }, d.data()); }));
    }, onErr);
  },
  watchMsgs: function(col, convId, onData, onErr){
    // ⚠️ تنازلي + سقف ٨٠ — نفس استعلام compat بالظبط. أي اختلاف هنا
    //    معناه إن الشات بيوري رسايل مختلفة حسب التطبيق.
    const q = query(collection(db, col, convId, 'messages'),
      orderBy('atMs', 'desc'), limit(80));
    return onSnapshot(q, function(snap){
      const arr = [];
      snap.forEach(function(d){ arr.push(Object.assign({ id: d.id }, d.data())); });
      onData(arr);
    }, onErr);
  },
  patchConv: function(col, convId, patch){
    return setDoc(doc(db, col, convId), patch, { merge: true });
  },
  // 💬 الشات المشترك يعمل compat في POS وmodular هنا. لازم نوفر نفس
  //    القراءات التي يعتمد عليها للمنتجات والإعدادات، وإلا Sales يفسّر
  //    كل باركود صحيح كأنه غير موجود بينما POS ينجح من الكاش المحلي.
  getProduct: function(col, barcode){
    const bc = String(barcode || '').trim();
    if(!bc) return Promise.resolve(null);
    return getDocs(query(collection(db,col), where('barcode','==',bc), limit(1))).then(function(s){
      if(s.empty) return null; const h=s.docs[0];
      return Object.assign({ barcode:bc, id:h.id }, h.data());
    });
  },
  getSetting: function(col, docId){
    const id = String(docId || '').trim();
    if(!id) return Promise.resolve(null);
    return getDoc(doc(db, col, id)).then(function(d){ return d.exists() ? d.data() : null; });
  },
  getEmployees: function(col, branch){
    const wanted = String(branch || '').trim();
    if(!wanted) return Promise.resolve([]);
    // اقرأ القائمة ثم طابق اسم الفرع بعد trim/case normalization؛
    // ده يمنع اختلاف كتابة الفرع البسيط من إخفاء كل الأسماء في Sales.
    return getDocs(collection(db, col)).then(function(snap){
      const key = wanted.toLocaleLowerCase('ar');
      const out = [];
      snap.forEach(function(d){
        const x = d.data() || {};
        const b = String(x.branch || '').trim().toLocaleLowerCase('ar');
        const n = String(x.name || '').trim();
        if(b === key && n) out.push(n);
      });
      return out;
    });
  },
  sendMessage: function(col, convId, msg, convPatch){
    // 📤 عملية واحدة: الرسالة + تحديث المحادثة. لو اتفصلوا، الشارة
    //    والقايمة بيبقوا غلط والعميلة تفضل شايفة "مفيش رد".
    const b = writeBatch(db);
    const ref = doc(db, col, convId);
    b.set(doc(collection(db, col, convId, 'messages')),
          Object.assign({}, msg, { at: serverTimestamp() }));
    b.set(ref, Object.assign({}, convPatch, { unreadCust: increment(1) }), { merge: true });
    return b.commit();
  },
  getFunnelConvs: function(col, sinceMs){
    // قراءة عند فتح التقرير فقط، من غير listener. orderBy واحد = مفيش composite index جديد.
    const q = query(collection(db, col), orderBy('funnelAt','desc'), limit(500));
    return getDocs(q).then(function(snap){
      const out=[]; snap.forEach(function(d){ const x=Object.assign({id:d.id},d.data()); if((Number(x.funnelAt)||0) >= (Number(sinceMs)||0)) out.push(x); });
      return out;
    });
  }
};

/* ============================================================
   📥 v625 — استلام/إخراج المنتجات من Sales (البيانات بس)
   ------------------------------------------------------------
   الواجهة في sales-receive.js (سكريبت عادي)، فبنعرّض العمليات هنا زي
   fsChatApi. ⚠️ نفس كتابة POS بالظبط: زيادة ذرّية على
   qtyByBranch.<الفرع> + سطر في pos_test_stock_log — والاتنين في
   **batch واحد** لكل مجموعة، فمفيش كمية اتغيرت من غير سجل ولا العكس.
   ============================================================ */
window.salesRecvApi = {
  // استعلام بحقل واحد (الباركود) — مش قراءة المخزون كله على الموبايل
  findByBarcode: function(code){
    const bc = String(code || '').trim();
    if(!bc) return Promise.resolve([]);
    return getDocs(query(collection(db, 'pos_test_inventory'), where('barcode', '==', bc), limit(10)))
      .then(function(s){ return s.docs.map(function(d){ return Object.assign({ id: d.id }, d.data()); }); });
  },
  getInventoryCfg: function(){
    return getDoc(doc(db, 'pos_test_settings', 'inventory_cfg'))
      .then(function(d){ return d.exists() ? (d.data() || {}) : {}; });
  },
  // rows: [{ id, qty, status|null, log:{...} }] — 200 سطر للـbatch (سطرين عمليات لكل حركة)
  commit: async function(branch, rows){
    const br = String(branch || '').trim();
    if(!br) throw new Error('الفرع مش متحدد');
    for(let i = 0; i < rows.length; i += 200){
      const b = writeBatch(db);
      rows.slice(i, i + 200).forEach(function(r){
        const upd = {}; upd['qtyByBranch.' + br] = increment(Number(r.qty));
        if(r.status) upd.status = r.status;
        b.update(doc(db, 'pos_test_inventory', String(r.id)), upd);
        b.set(doc(collection(db, 'pos_test_stock_log')), Object.assign({}, r.log, { createdAt: serverTimestamp() }));
      });
      await b.commit();
    }
    return true;
  },
  /* 🏷️ v760: مهمة ليبلات لـZebra الفرع — نفس طابور pos_print_jobs اللي إيصالات المرتب
     بتتطبع بيه. POS الفرع (برنامج الويندوز) بيلتقطها ويطبعها بتصميم الليبل بتاعه. */
  queueLabels: function(branch, employeeName, items){
    return addDoc(printJobsCol, {
      type: 'labels', branch: String(branch || ''), status: 'pending', ts: Date.now(),
      requestedBy: String(employeeName || ''), source: 'sales_receive',
      items: (items || []).map(function(it){ return { name: String(it.name || ''), price: Number(it.price) || 0, barcode: String(it.barcode || ''), qty: Math.round(Number(it.qty) || 0) }; })
    }).then(function(ref){ return ref.id; });
  },
  watchJob: function(id, cb){
    return firebaseOnSnapshot(doc(db, 'pos_print_jobs', String(id)), function(s){ cb(s.exists() ? (s.data() || {}) : null); }, function(){ cb(null); });
  },
  // نفس استعلام سجل POS (نفس الـindex) + الإخراج من شاشة الاستلام
  recentLog: async function(branch){
    const br = String(branch || '').trim();
    const col = collection(db, 'pos_test_stock_log');
    const toRows = function(s){ return s.docs.map(function(d){
      const x = d.data() || {};
      return Object.assign({ _id: d.id }, x, { createdAtMs: x.createdAt && x.createdAt.toMillis ? x.createdAt.toMillis() : 0 });
    }); };
    try{
      const [a, b] = await Promise.all([
        getDocs(query(col, where('branch', '==', br), where('type', '==', 'receipt'), orderBy('createdAt', 'desc'), limit(20))),
        getDocs(query(col, where('branch', '==', br), where('type', '==', 'adjustment'), orderBy('createdAt', 'desc'), limit(20)))
      ]);
      return toRows(a).concat(toRows(b));
    }catch(e){
      const s = await getDocs(query(col, where('branch', '==', br), orderBy('createdAt', 'desc'), limit(120)));
      return toRows(s);
    }
  }
};
/* 📸 v648: الستوري — الموظفة بتصوّر وترفع (مستنية موافقة المالك) · المنطق في sales-stories.js
   الصورة الكبيرة في app_story_images (مستند لوحده) والمصغّرة مع البيانات في app_stories. */
window.salesStoryApi = {
  hubEmp: function(){ return taskSubmitEmpId; },
  employees: function(){ return window.employees || []; },
  findByBarcode: function(code){ return window.salesRecvApi.findByBarcode(code); },
  submit: async function(story, img, id){
    const ref = id ? doc(db, 'app_stories', String(id)) : doc(collection(db, 'app_stories'));
    const b = writeBatch(db);
    b.set(ref, story, { merge: !!id });
    if(img) b.set(doc(db, 'app_story_images', ref.id), { img: img, brand: story.brand || 'echarpe', published: false, ts: Date.now() });
    await b.commit();
    return ref.id;
  },
  /* 🎬 الفيديوهات القصيرة (قرار المالك 15-10): الموظفة بتصوّر وتنشر على طول من غير موافقة.
     الفيديو نفسه في Firebase Storage (تقيل على Firestore) — والمستند في app_stories زي أي منتج على الرئيسية. */
  newId: function(){ return doc(collection(db, 'app_stories')).id; },
  uploadVideo: async function(blob, path, onProgress){
    const st = await import("https://www.gstatic.com/firebasejs/10.13.0/firebase-storage.js");
    const r = st.ref(st.getStorage(app), path);
    const task = st.uploadBytesResumable(r, blob, { contentType: blob.type || 'video/mp4', cacheControl: 'public,max-age=31536000' });
    await new Promise(function(res, rej){ task.on('state_changed', function(s){ if(onProgress && s.totalBytes) onProgress(s.bytesTransferred / s.totalBytes); }, rej, res); });
    return await st.getDownloadURL(r);
  },
  publishVideo: async function(id, data){
    await setDoc(doc(db, 'app_stories', String(id)), data);
    // 🔔 إشعار واحد في اليوم بالكتير (أول فيديو أو ستوري النهارده) — الفانكشن مبتبعتش لو التطبيق لسه مقفول على العميلات
    try{
      const pref = doc(db, 'pos_test_settings', 'stories_push_' + data.brand);
      const cur = await getDoc(pref);
      if(!cur.exists() || cur.data().day !== data.dayKey){
        await setDoc(pref, { day: data.dayKey, kind: 'video', title: 'فيديو جديد — ' + (data.title || ''), storyId: String(id), seq: increment(1), ts: Date.now() }, { merge: true });
        return true;
      }
    }catch(e){ console.warn('video push', e && e.code); }
    return false;
  },
  mine: async function(empId){
    const s = await getDocs(query(collection(db, 'app_stories'), where('employeeId', '==', String(empId)), limit(40)));
    return s.docs.map(function(d){ return Object.assign({ id: d.id }, d.data()); }).sort(function(a, b){ return (b.createdAt || 0) - (a.createdAt || 0); });
  }
};
window.checkLeaveRequest = checkLeaveRequest;
window.coverageOnDate = coverageOnDate;
window.todayStr = todayStr;
// ⏳ محرك رصيد الوقت — sales-ui.js بيستخدم swapHoursFrom في تسجيل التبديل،
// ومن غير التعريض هنا النداء بيقع بصمت (القاعدة الذهبية: بلوك ≠ بلوك)
window.lateHoursFrom = lateHoursFrom;
window.breakHoursFrom = breakHoursFrom;
window.breakAlertState = breakAlertState;
window.breakCloseInfo = breakCloseInfo;
window.openBreakFor = openBreakFor;
window.breaksMissingPhoto = breaksMissingPhoto;
window.forgottenBreaks = forgottenBreaks;
window.expectedShiftEndTs = expectedShiftEndTs;
window.effectiveStartHM = effectiveStartHM;
window.effectiveEndHM = effectiveEndHM;
window.approvedLeaveFor = approvedLeaveFor;
window.shiftEndTsForDay = shiftEndTsForDay;
window.lastAbsenceJudgeDay = lastAbsenceJudgeDay;
window.forgottenShifts = forgottenShifts;
window.pendingOvertimeShifts = pendingOvertimeShifts;
window.swapHoursFrom = swapHoursFrom;
window.earlyLeaveHours = earlyLeaveHours;
window.absenceHoursFrom = absenceHoursFrom;
window.tcAmnestied = tcAmnestied;
window.tcCounts = tcCounts;
window.monthlyTimeSummary = monthlyTimeSummary;
window.rewardEligibility = rewardEligibility;
window.commitmentFromHours = commitmentFromHours;

window.currentAnnouncement = '';
window.dailyTarget = 0;
let targetCelebrationShownFor = null; // date string, so we only celebrate once per day
let allCommissionPayments = [], commissionPayments = []; // monthly payment records
let allSalaryPayments = [], salaryPayments = [];
let allTerminations = [], terminations = [];
let allAdvances = [], advances = [];
let pendingTaskPhoto = null;                // File selected before upload
let taskSubmitEmpId = null;

// ---------- BRANCH SETUP (this device's own branch, for the kiosk grid) ----------
window.currentBranch = localStorage.getItem('sales_branch') || '';
function refreshBranchUI(){
  $('#branchTag').textContent = '📍 ' + (window.currentBranch || '—');
  // العنوان يتكيّف مع براند الفرع (Glow / echarpe)
  const _isGlow = /glow/i.test(window.currentBranch || '');
  const _brand = _isGlow ? 'Glow' : 'echarpe';
  const _bt = $('#brandTitle'); if(_bt) _bt.textContent = 'أهلاً فريق ' + _brand + ' 👋';
  const _be = $('#brandEyebrow'); if(_be) _be.textContent = _brand + ' ⭐';
  const u = _auth.currentUser;
  const staffIn = !!(u && !u.isAnonymous);
  if(!window.currentBranch || !staffIn){
    const hasSavedLogin = !!localStorage.getItem('sales_dev_cred');
    const authState = (window.salesAuthDiagnostics && window.salesAuthDiagnostics.state) || '';
    const recovering = !!window.currentBranch && hasSavedLogin && (authState==='starting' || authState==='recovering');
    // A temporary auth/network loss must not throw staff out of the kiosk.
    // Attendance writes are kept in the durable outbox while recovery runs.
    if(recovering && !$('#branchSetup').classList.contains('manual-open')){
      $('#branchSetup').classList.remove('show');
      return;
    }
    // مرحلتين واضحتين: (1) دخول حساب الفرع → (2) اختيار الفرع
    $('#branchEmail').style.display = staffIn ? 'none' : '';
    $('#branchPass').style.display  = staffIn ? 'none' : '';
    $('#branchSelect').style.display = staffIn ? '' : 'none';
    $('#branchSaveBtn').textContent = staffIn ? 'حفظ الفرع' : 'دخول';
    if(staffIn) populateBranchSetupSelect();
    $('#branchSetup').classList.add('show');
  } else if(!$('#branchSetup').classList.contains('manual-open')){
    $('#branchSetup').classList.remove('show');
  }
}
// قايمة الفروع في شاشة الإعداد — من الموظفين المسجّلين + كاش محلي (لو القراءة مقفولة قبل الدخول)
function populateBranchSetupSelect(){
  const sel = $('#branchSelect'); if(!sel) return;
  // 🏬 بنجمع الفروع من كل المصادر عشان الفرع اللي لسه مالوش موظفين يظهر برضه
  const set = new Set();
  (allEmployees||[]).forEach(e=> e.branch && set.add(e.branch));
  (allShifts||[]).forEach(x=> x.branch && set.add(x.branch));
  (allSettingsDocs||[]).forEach(id=> id && set.add(id));        // كل فرع ليه مستند إعدادات
  (allAdvances||[]).forEach(x=> x.branch && set.add(x.branch));
  if(window.currentBranch) set.add(window.currentBranch);
  // المحفوظ محليًا (آخر قايمة اتشافت) — عشان الأوفلاين
  try{ (JSON.parse(localStorage.getItem('sales_branch_list')||'[]')||[]).forEach(b=> b && set.add(b)); }catch(e){}
  let branches = [...set].filter(Boolean).sort();
  if(branches.length){ try{ localStorage.setItem('sales_branch_list', JSON.stringify(branches)); }catch(e){} }
  const saved = window.currentBranch || '';
  sel.innerHTML = '<option value="">— اختار الفرع —</option>'
    + branches.map(b=> `<option value="${b.replace(/"/g,'&quot;')}" ${b===saved?'selected':''}>${b}</option>`).join('')
    + '<option value="__new__">➕ فرع جديد (اكتب الاسم)...</option>';
  sel.onchange = ()=>{ $('#branchInput').style.display = (sel.value==='__new__') ? 'block' : 'none'; if(sel.value==='__new__') $('#branchInput').focus(); };
  $('#branchInput').style.display = 'none';
}
$('#branchSaveBtn').addEventListener('click', async ()=>{
  const email = ($('#branchEmail').value||'').trim();
  const pass = $('#branchPass').value||'';
  const err = $('#branchErr');
  const u = _auth.currentUser;

  // ===== المرحلة 1: تسجيل الدخول الأول (لو لسه مش داخل) =====
  // القايمة مش بتقدر تتملى قبل الدخول (القواعد بتمنع القراءة) — فالدخول الأول، وبعدها الفروع تظهر
  if(!u || u.isAnonymous){
    if(!email || !pass){ err.textContent='اكتب إيميل وباسورد حساب الفرع الأول'; return; }
    err.textContent = 'جارٍ الدخول...';
    try{
      await _authPersistenceReady;
      await signInWithEmailAndPassword(_auth, email, pass);
      // 💾 نحفظ بيانات دخول الفرع محليًا — عشان لو المتصفح مسح الجلسة، نعيد الدخول تلقائي
      try{ localStorage.setItem('sales_dev_cred', btoa(unescape(encodeURIComponent(JSON.stringify({e:email,p:pass}))))); }catch(_e){}
      err.textContent = '✅ تم الدخول — بيتم تثبيت الجلسة...';
      // First-login listeners may have received permission-denied before auth.
      // Reload once with the now-persisted named session so every listener starts authenticated.
      setTimeout(()=> location.reload(), 250);
    }catch(e){
      err.textContent = (e && (e.code==='auth/invalid-credential'||e.code==='auth/wrong-password'||e.code==='auth/user-not-found'))
        ? 'الإيميل أو الباسورد غلط' : 'تعذر الدخول: ' + (e.message||e);
    }
    return;
  }

  // ===== المرحلة 2: داخل خلاص — نحفظ الفرع المختار =====
  const selVal = $('#branchSelect') ? $('#branchSelect').value : '';
  const val = (selVal && selVal !== '__new__') ? selVal : $('#branchInput').value.trim();
  if(!val){ err.textContent='اختار الفرع من القايمة'; return; }
  window.currentBranch = val;
  localStorage.setItem('sales_branch', val);
  err.textContent = '';
  $('#branchSetup').classList.remove('manual-open');
  $('#branchSetup').classList.remove('show');
  refreshBranchUI();
  applyBranchFilter();
});
// Continuous recovery: a transient failure never consumes the only retry.
let _autoReloginPromise = null;
let _autoReloginTimer = null;
function _savedSalesLogin(){
  return decodeSavedSalesLogin();
}
function _salesAuthState(state, err){
  const d=window.salesAuthDiagnostics;
  d.state=state; d.changedAt=Date.now(); d.lastError=err&&err.code?String(err.code):'';
}
function _scheduleSalesRelogin(delay){
  if(_autoReloginTimer || (_auth.currentUser && !_auth.currentUser.isAnonymous))return;
  _autoReloginTimer=setTimeout(()=>{
    _autoReloginTimer=null;
    _tryAutoRelogin();
  }, Math.max(0,Number(delay)||0));
}
async function _tryAutoRelogin(){
  if(_auth.currentUser && !_auth.currentUser.isAnonymous)return true;
  if(_salesBootstrapInProgress)return _salesInitialAuthReady.then(()=>!!(_auth.currentUser&&!_auth.currentUser.isAnonymous));
  if(_autoReloginPromise)return _autoReloginPromise;
  const saved=_savedSalesLogin();
  if(!saved){_salesAuthState('signed_out');refreshBranchUI();return false;}
  _salesAuthState('recovering');
  window.salesAuthDiagnostics.attempts++;
  refreshBranchUI();
  _autoReloginPromise=(async()=>{
    try{
      await _authPersistenceReady;
      await signInWithEmailAndPassword(_auth,saved.e,saved.p);
      _salesAuthState('connected');
      window.salesAuthDiagnostics.attempts=0;
      if(typeof window.replayAttendanceOutbox==='function')window.replayAttendanceOutbox();
      return true;
    }catch(err){
      console.warn('sales auto relogin failed',err&&err.code);
      const permanent=err&&(err.code==='auth/invalid-credential'||err.code==='auth/wrong-password'||err.code==='auth/user-not-found');
      _salesAuthState(permanent?'blocked':'recovering',err);
      if(permanent)refreshBranchUI();
      else{
        const n=window.salesAuthDiagnostics.attempts;
        _scheduleSalesRelogin(n<2?2000:n<4?5000:n<7?15000:60000);
      }
      return false;
    }finally{_autoReloginPromise=null;}
  })();
  return _autoReloginPromise;
}
window.retrySalesAuth=_tryAutoRelogin;
onAuthStateChanged(_auth,(u)=>{
  if(u&&!u.isAnonymous){
    if(_autoReloginTimer){clearTimeout(_autoReloginTimer);_autoReloginTimer=null;}
    _salesAuthState('connected'); window.salesAuthDiagnostics.attempts=0;
    // v604: أي استعلام تاريخ كان مؤجل بسبب عدم تسجيل الدخول يتنفّذ دلوقتي
    if(typeof window._lf431RetryPending==='function') window._lf431RetryPending();
    if(_salesListenersNeedReload){
      _salesListenersNeedReload=false;
      setTimeout(()=>location.reload(),50);
      return;
    }
    refreshBranchUI();
    if(typeof window.replayAttendanceOutbox==='function')window.replayAttendanceOutbox();
  }else if(_savedSalesLogin()){
    _salesListenersNeedReload=true;
    _salesAuthState('recovering'); refreshBranchUI(); _scheduleSalesRelogin(0);
  }else{
    _salesAuthState('signed_out'); refreshBranchUI();
  }
});
window.addEventListener('online',()=>{_scheduleSalesRelogin(0);if(typeof window.replayAttendanceOutbox==='function')window.replayAttendanceOutbox();});
$('#changeBranchBtn').addEventListener('click', ()=>{
  $('#admin').classList.remove('show');
  $('#branchErr').textContent = '';
  $('#branchInput').value = '';
  const u = _auth.currentUser;
  const staffIn = !!(u && !u.isAnonymous);
  // لو داخل بحساب الفرع بالفعل → علطول لاختيار الفرع (نملّي القايمة).
  // لو مش داخل → الشاشة هتطلب الإيميل والباسورد الأول.
  $('#branchEmail').style.display = staffIn ? 'none' : '';
  $('#branchPass').style.display  = staffIn ? 'none' : '';
  $('#branchSelect').style.display = staffIn ? '' : 'none';
  $('#branchSaveBtn').textContent = staffIn ? 'حفظ الفرع' : 'دخول';
  if(staffIn) populateBranchSetupSelect();
  $('#branchSetup').classList.add('manual-open');
  $('#branchSetup').classList.add('show');
});
refreshBranchUI();

// ---------- VIEW BRANCH (for remote review — any device can pick any branch) ----------
let viewBranch = '__ALL__';
function reviewEmployeesFor(branch){
  if(branch === '__ALL__') return allEmployees;
  const norm = (x)=> String(x||'').trim();
  const target = norm(branch);
  return allEmployees.filter(e => norm(e.branch) === target);
}
window.getPayrollReviewEmployees = function(){
  return reviewEmployeesFor(viewBranch).filter(e=> !e.deletedAt && e.active !== false);
};
/* 🚪 v612 — reviewEmployeesFor بترجع **كل** موظفي الفرع، بمن فيهم اللي
   اتنهت خدمته (active:false). اللوحات اللي بتتعامل مع الموظفين الحاليين
   (إنهاء الخدمة · متابعة اليوم · جدول المواعيد) كانت بتستخدمها على طول،
   فالموظف المغادر يفضل ظاهر في كل مكان ومعاه زرار "إنهاء الخدمة" تاني.
   السجلات التاريخية (النقط/التقارير) بتفضل على reviewEmployeesFor عمدًا
   عشان شغل المغادر ما يختفيش من التاريخ. */
function currentEmployeesFor(branch){
  return reviewEmployeesFor(branch).filter(e=> !e.deletedAt && e.active !== false);
}
window.currentEmployeesFor = currentEmployeesFor;
function populateBranchSelect(sel){
  const branches = [...new Set(allEmployees.map(e=>String(e.branch||'').trim()).filter(Boolean))].sort();
  const prevValue = sel.value || viewBranch;
  sel.innerHTML = '<option value="__ALL__">كل الفروع</option>' +
    branches.map(b=>`<option value="${b}">${b}</option>`).join('');
  sel.value = branches.includes(prevValue) || prevValue === '__ALL__' ? prevValue : '__ALL__';
}
function populateBranchDropdowns(){
  populateBranchSelect($('#adminBranchSelect'));
}
$('#adminBranchSelect').addEventListener('change', (e)=>{
  viewBranch = e.target.value;
  renderAdminList();
  renderLog();
  renderPerformanceLink();
  renderStaffOverview();
  renderScheduleList();
  renderTaskAssignList();
  renderPendingSubmissions();
  renderConfirmedSubmissions();
  renderRewardsList();
  renderAttendanceHistory();
  renderWeeklyAggregate();
  renderPerfHistory();
  renderFullReport();
  renderCommissionPanel();
  renderCommissionPaymentLog();
  renderSalaryPanel();
  renderSalaryPaymentLog();
  renderTerminationPanel();
  renderTerminationLog();
  renderAdvancesLog();
});

/* 🏬 كل الفروع المعروفة — من الموظفين والشيفتات (نفس مصدر شاشة
   التسجيل، فمفيش قايمة تانية تتنسى تتحدّث). */
function allBranchNames(){
  const set = new Set();
  (allEmployees||[]).forEach(e=> e.branch && set.add(String(e.branch).trim()));
  (allShifts||[]).forEach(x=> x.branch && set.add(String(x.branch).trim()));
  return [...set].filter(Boolean).sort();
}
window.allBranchNames = allBranchNames;

function applyBranchFilter(){
  /* 🔁 الموظفة اللي بتساعد في فرع تاني.
     ⚠️ `branch` بيفضل **فرعها الأساسي** زي ما هو — الرواتب وعدد
        الموظفين وإحصاءات الفرع كلها بتعتمد عليه، وتغييره كان هينقلها
        من فرع لفرع في كل تقرير.
     `alsoBranches` بيضيف **ظهورها على كشك** الفرع التاني بس، عشان
     تقدر تسجّل حضور وهي هناك.
     ✅ والنقط والساعات بيتجمعوا في الفرعين **من غير أي تعديل**:
        `computeSalary` بيفلتر الشيفتات بـ`employeeId` بس، وحساب
        النقط كمان. اللي كان ناقص هو الظهور على الكشك مش الحساب. */
  window.employees = allEmployees.filter(e =>
    e.active !== false && (
      e.branch === window.currentBranch
      || (Array.isArray(e.alsoBranches) && e.alsoBranches.indexOf(window.currentBranch) >= 0)
    ));
  shifts = allShifts.filter(s => s.branch === window.currentBranch);
  tasks = allTasks.filter(t => t.branch === window.currentBranch);
  submissions = allSubmissions.filter(s => s.branch === window.currentBranch);
  rewards = allRewards.filter(r => r.branch === window.currentBranch);
  /* 🔴 §18 القاعدة الذهبية — `allRewards` كانت `let` على مستوى الموديول
     و**عمرها ما اتعرضت على window**. وفيه حتتين بيقروها من هناك:
       · لوحة "مكافآت فوق الميزانية" (`renderRewardBudget`) — كانت بتاخد []
         فبتقول "مفيش مكافآت مستنية موافقتك ✅" **دايمًا**، حتى لو فيه،
         وشرايط الميزانية بتفضل على صفر.
       · وعدّاد شريط "محتاج منك" — نفس الحكاية، بيعد صفر على طول.
     يعني أي مكافأة عدّت الميزانية كانت بتستنى قرار **مايوصلش**. */
  window.allRewards = allRewards;
  window.rewards = rewards;
  commissionPayments = allCommissionPayments.filter(p => p.branch === window.currentBranch);
  salaryPayments = allSalaryPayments.filter(p => p.branch === window.currentBranch);
  terminations = allTerminations.filter(t => t.branch === window.currentBranch);
  window.allAdvances = allAdvances;   // 🌍 للفحوصات (advCheck)
  advances = allAdvances.filter(a => a.branch === window.currentBranch);
  deductions = allDeductions.filter(a => a.branch === window.currentBranch && !a.deleted);
  window.deductions = deductions;
  renderEmpGrid();
  renderTodayAdvancesSummary();
  renderAnnouncementBanner();
  renderDailyTargetCard();
  updateGearBadge();
  populateBranchDropdowns();
  checkAndAwardRewards();
  try{ renderWinnerBanner(); }catch(e){ console.warn('winner banner', e); }
  if(!rewardToastLock){
    rewardToastLock = true;
    setTimeout(()=>{ showUnseenRewardsIfAny(); rewardToastLock = false; }, 800);
  }
  if(adminUnlocked){
    renderAdminList(); renderLog(); renderPerformanceLink();
    renderStaffOverview(); renderScheduleList(); renderTaskAssignList();
    renderPendingSubmissions(); renderConfirmedSubmissions(); renderRewardsList(); renderAttendanceHistory(); renderWeeklyAggregate(); renderPerfHistory(); renderFullReport();
    // 🛡️ معزولين عن السلسلة: لو أي دالة قبلهم وقعت، دول لازم يفضلوا يشتغلوا
    //    (اللوحة كانت بتطلع فاضية والبانر بيقول إن فيه بنود مستنية)
    try{ renderOvertimeApprovals(); }catch(e){ console.warn('overtime panel', e); }
    try{ renderRewardBudget(); }catch(e){ console.warn('reward budget panel', e); }
    renderCommissionPanel(); renderCommissionPaymentLog(); renderSalaryPanel(); renderSalaryPaymentLog(); renderTerminationPanel(); renderTerminationLog(); renderAdvancesLog();
  }
  if($('#leaderboard').classList.contains('show')) renderLeaderboard();
  if($('#attendance').classList.contains('show')) renderAttendanceLists();
}
let rewardToastLock = false;

function initials(name){
  const parts = name.trim().split(/\s+/);
  return (parts[0]?.[0] || '') + (parts[1]?.[0] || '');
}

// 🎭 نافذة اختيار الشكل — بتتبني في اللحظة (مفيش HTML إضافي)
function openAvatarPicker(empId){
  const emp = (window.employees||[]).find(e=> e.id === empId);
  if(!emp) return;
  document.getElementById('avPickOverlay')?.remove();
  const ov = document.createElement('div');
  ov.id = 'avPickOverlay';
  ov.style.cssText = 'position:fixed; inset:0; z-index:10000; background:rgba(0,0,0,.72);'
                   + 'display:flex; align-items:center; justify-content:center; padding:18px;';
  const cur = emp.avatarEmoji || '';
  ov.innerHTML = `
    <div style="background:var(--panel); border:1px solid var(--line); border-radius:16px; padding:18px;
                max-width:360px; width:100%; max-height:82vh; overflow:auto;">
      <h3 style="margin:0 0 4px; font-size:16px;">🎭 اختار شكلك</h3>
      <p style="color:var(--sub); font-size:12px; margin:0 0 14px;">الشكل ده هيظهر لزمايلك في شاشة الحضور وشاشة دخول الكاشير.</p>
      <div id="avPickGrid" style="display:grid; grid-template-columns:repeat(6,1fr); gap:8px;">
        ${AVATAR_CHOICES.map(a=>`
          <button data-av="${a}" style="font-size:24px; padding:8px 0; cursor:pointer; border-radius:10px;
            background:${a===cur?'var(--gold-dim)':'var(--panel2)'}; border:1px solid ${a===cur?'var(--gold)':'var(--line)'};">${a}</button>`).join('')}
      </div>
      <div style="display:flex; gap:8px; margin-top:16px;">
        <button id="avPickClear" style="flex:1; padding:10px; border-radius:10px; background:var(--panel2);
          border:1px solid var(--line); color:var(--sub); font-family:'Cairo'; font-weight:700; cursor:pointer;">الحروف الأولى</button>
        <button id="avPickClose" style="flex:1; padding:10px; border-radius:10px; background:var(--panel2);
          border:1px solid var(--line); color:var(--ink); font-family:'Cairo'; font-weight:700; cursor:pointer;">إغلاق</button>
      </div>
      <div id="avPickErr" style="color:var(--bad); font-size:12px; margin-top:8px;"></div>
    </div>`;
  document.body.appendChild(ov);
  const close = ()=> ov.remove();
  ov.addEventListener('click', (ev)=>{ if(ev.target === ov) close(); });
  ov.querySelector('#avPickClose').addEventListener('click', close);
  async function save(val){
    try{
      await updateDoc(doc(db,'sales_employees', empId), { avatarEmoji: val });
      emp.avatarEmoji = val;                        // تحديث فوري قبل ما الـ snapshot يرجع
      const av = document.getElementById('dh_avatar');
      if(av) av.textContent = avatarOf(emp);
      try{ renderAttendanceLists(); }catch(e){}
      close();
    }catch(err){
      const box = ov.querySelector('#avPickErr');
      if(box) box.textContent = 'تعذر الحفظ: ' + (err && err.code ? err.code : 'خطأ غير معروف');
    }
  }
  ov.querySelectorAll('[data-av]').forEach(b=> b.addEventListener('click', ()=> save(b.dataset.av)));
  ov.querySelector('#avPickClear').addEventListener('click', ()=> save(''));
}
window.openAvatarPicker = openAvatarPicker;

// ===== 🎭 الأفاتارات: الموظف بيختار شكله بنفسه =====
// إيموجي بس — مفيش رفع صور (مفيش تكلفة تخزين ولا مراجعة محتوى)
const AVATAR_CHOICES = [
  '🌸','🌺','🌻','🌷','🦋','🐱','🐰','🦊',
  '🐼','🦄','⭐','🌙','☀️','🍓','🍒','🧁',
  '💎','👑','🎀','🪷','🕊️','🐬','🌈','✨'
];
// شكل الموظف: اختياره لو موجود، وإلا أول حرفين من اسمه
function avatarOf(emp){
  return (emp && emp.avatarEmoji) ? emp.avatarEmoji : initials((emp && emp.name) || '');
}
window.AVATAR_CHOICES = AVATAR_CHOICES;
window.avatarOf = avatarOf;

onSnapshot(empCol, (snap)=>{
  allEmployees = snap.docs.map(d=>({id:d.id, ...d.data()})).filter(e=> !e.isAdminAccount);
  window.allEmployeesAll = allEmployees;   // 👑 حساب الأدمن العام مش موظف HR
  window.allEmployees = allEmployees;      // 🗓️ dialogs/buttons need the live employee list too
  applyBranchFilter();
  try{ if(document.getElementById('admin')?.classList.contains('show')) renderAdminList(); }catch(e){}
  /* 🔴 v611: قايمة موظفين تسجيل الوجه كانت بتفضل فاضية.
     renderFaceAttendanceSettings بتتنادى من snapshot الإعدادات بس، وده بيوصل
     **قبل** مستندات الموظفين — فالقايمة بتتبني وwindow.employees لسه فاضية
     ومحدش بيعيد بناءها بعد ما الموظفين يوصلوا. */
  try{ if(typeof renderFaceAttendanceSettings==='function') renderFaceAttendanceSettings(); }catch(e){}
  if($('#branchSetup').classList.contains('show')) populateBranchSetupSelect();   // الشاشة مفتوحة؟ حدّث القايمة
}, (err)=> console.error('window.employees sync error', err));

window.staffOrders = [];
onSnapshot(staffOrdersCol, (snap)=>{
  window.staffOrders = snap.docs.map(d=> ({id:d.id, ...d.data()}));
  if(typeof renderTodayStaffOrders==='function') renderTodayStaffOrders();
  if(typeof renderStaffOrdersPanel==='function') renderStaffOrdersPanel();
});
window.appReferrals = [];
// 📉 خفض قراءات Firestore: الاشتراك على المجموعات الزمنية كان **بلا حدود** —
// كل فتحة للتطبيق على أي موبايل بتقرا تاريخ الحضور/النقط/السلف كله من أول يوم.
// المجموعات دي بتكبر كل يوم للأبد، فالقراءات بتتضاعف مع الوقت.
// النافذة: آخر 190 يوم (شهر المرتب الحالي + اللي قبله + هامش واسع للتقارير).
// السجلات الأقدم موجودة في قاعدة البيانات عادي — بس مش بتتقرا مع كل فتحة.
const READ_WINDOW_MS = 190 * 24 * 3600000;
const _winStart = Date.now() - READ_WINDOW_MS;
const _scoped = (col, field)=>{ const q = query(col, where(field, '>=', _winStart)); _lf431Meta.set(q, { col, field, start: _winStart }); return q; };
// 🔬 نافذة أضيق للمجموعات الضخمة: تقييمات العملاء بتتستخدم في مطابقة النقط
// على فترات المرتبات (الشهر الحالي والسابق بس) — 65 يوم بتغطيهم بهامش،
// و190 يوم منها كانت لوحدها عشرات الآلاف قراءة مع كل فتحة للتطبيق.
const _scopedDays = (col, field, days)=>{ const st = Date.now() - days * 24 * 3600000; const q = query(col, where(field, '>=', st)); _lf431Meta.set(q, { col, field, start: st }); return q; };

onSnapshot(referralsCol, (snap)=>{
  window.appReferrals = snap.docs.map(d=> ({id:d.id, ...d.data()}));
  if(typeof renderCommissionPanel==='function') renderCommissionPanel();
  if(adminUnlocked && typeof renderSalaryPanel==='function') renderSalaryPanel();
  if(typeof renderReferralPanel==='function') renderReferralPanel();
});
lf431History('points190', _scoped(pointsCol,'ts'), _recent(pointsCol,'ts'), ()=>window.points, (rows)=>{
  window.points=rows; renderEmpGrid(); renderDailyTargetCard();
  if($('#leaderboard').classList.contains('show')) renderLeaderboard();
  if(adminUnlocked){renderLog();renderPerformanceLink();renderCommissionPanel();renderSalaryPanel();refreshOpenPayrollEmployee();}
});

// 📉 تقييمات العملاء بتكبر مع كل تقييم للأبد — دي أكبر مصدر قراءات في التطبيق
lf431History('feedback65', _scopedDays(entriesCol,'ts',65), _recent(entriesCol,'ts'), ()=>allFeedback, (rows)=>{
  allFeedback=rows; if(adminUnlocked)renderPerformanceLink();
});

lf431History('shifts190', _scoped(shiftsCol,'clockInTs'), _recent(shiftsCol,'clockInTs'), ()=>allShifts, (rows)=>{
  allShifts=overlayAttendancePending('shifts', rows); window.allShifts=allShifts; applyBranchFilter();
  try{ setTimeout(bankFinalizeForgotten, 1500); }catch(e){}   // 🏦 v640
});

// 🎁 v644 — الحافز الأسبوعي مبيظهرش للموظف ولا بيدخل المرتب غير لما المالك يعتمده
window.allBonusDecisions = [];
try{
  onSnapshot(query(bonusWeekCol, where('ts','>=', Date.now() - 120*86400000)), (snap)=>{
    window.allBonusDecisions = snap.docs.map(d=> ({ id:d.id, ...d.data() }));
    try{ if(!rewardToastLock){ rewardToastLock = true; setTimeout(()=>{ try{ showUnseenRewardsIfAny(); }catch(e){} rewardToastLock = false; }, 800); } }catch(e){}
    try{ if(adminUnlocked){ renderSalaryPanel(); refreshOpenPayrollEmployee(); } }catch(e){}
  }, (e)=> console.warn('bonus decisions', e && e.code));
}catch(e){ console.warn('bonus listen', e); }
function bankBonusDecision(empId, weekKey){ return (window.allBonusDecisions||[]).find(d=> d.employeeId===empId && d.weekKey===weekKey) || null; }
window.bankDecideBonus = async function(empId, weekKey, approve, amount, score){
  const emp = (window.allEmployees||window.employees||[]).find(e=> e.id===empId); if(!emp) return;
  const id = 'bw_' + empId + '_' + weekKey;
  const docData = { employeeId: empId, employeeName: emp.name||'', branch: emp.branch||'', weekKey, amount: approve ? (Number(amount)||0) : 0, score: Number(score)||0,
    status: approve ? 'approved' : 'rejected', decidedAt: Date.now(), decidedBy: 'owner', ts: Date.now() };
  try{ await setDoc(doc(db,'sales_bonus_week', id), docData, { merge:true }); }catch(e){ alert('تعذر الحفظ: ' + (e && e.message)); }
};
onSnapshot(tasksCol, (snap)=>{
  allTasks = snap.docs.map(d=>({id:d.id, ...d.data()}));
  applyBranchFilter();
}, (err)=> console.error('tasks sync error', err));

lf431History('submissions190', _scoped(submissionsCol,'submittedAt'), _recent(submissionsCol,'submittedAt'), ()=>allSubmissions, (rows)=>{allSubmissions=rows;applyBranchFilter();});

lf431History('rewards190', _scoped(rewardsCol,'earnedAt'), _recent(rewardsCol,'earnedAt'), ()=>allRewards, (rows)=>{
  allRewards=rows; window.rewardsLoaded=true; applyBranchFilter();
});

onSnapshot(settingsCol, (snap)=>{
  allSettingsDocs = snap.docs.map(d=> d.id);   // 🏬 كل مستند إعدادات = فرع موجود
  window.allSettingsDocs = allSettingsDocs;
  allSettingsByBranch = Object.fromEntries(snap.docs.map(d=>[String(d.id).trim(),d.data()||{}]));
  window.allSettingsByBranch = allSettingsByBranch;
  const branchDoc = snap.docs.find(d=> d.id === window.currentBranch);
  const data = branchDoc ? branchDoc.data() : {};
  commissionPerPoint = data.commissionPerPoint || 0;
  window.currentAnnouncement = data.announcement || '';
  window.dailyTarget = data.dailyTarget || 0;
  // v600 — Face Attendance is opt-in per branch. Default OFF so existing branches
  // keep the exact current attendance flow until the owner enables it.
  window.faceAttendanceEnabled = (data.faceAttendanceEnabled === true);
  // 🧭 تحميل إعدادات الالتزام لو الأدمن عدّلها للفرع ده (مع الإبقاء على الافتراضي)
  // 🙋 زر تسجيل موظف جديد — الافتراضي **ظاهر**.
  // كان مخفي افتراضيًا، والنتيجة إن الفرع اللي ملوش مستند إعدادات
  // الزرار مكانش بيظهر فيه أبدًا مهما اتعمل. والإخفاء أصلًا مش حماية:
  // التسجيل بيروح كطلب معلّق لازم الأدمن يعتمده.
  window.regButtonOn = (data.regButtonOn !== false);
  window.applyRegButtonVisibility();
  if(data.compliance){
    if(data.compliance.lateGraceMin != null) complianceCfg.lateGraceMin = data.compliance.lateGraceMin;
    if(data.compliance.weights) complianceCfg.weights = { ...complianceCfg.weights, ...data.compliance.weights };
    if(data.compliance.shifts) complianceCfg.shifts = { ...complianceCfg.shifts, ...data.compliance.shifts };
  }
  // ⏳ تحميل إعدادات رصيد الوقت لو الأدمن عدّلها
  if(data.timeCfg){
    window.timeCfg = { ...timeCfgDefaults, ...data.timeCfg };
  }
  /* 🛡️ حارس أول شهر — بيتحط **مرة واحدة تلقائي** أول ما المحرك الأسبوعي
     يشتغل على الفرع ده.
     ⚠️ ليه تلقائي مش يدوي: المحرك بيحاسب الأسبوع في الشهر اللي بيخلص
        فيه، يعني بيمدّ لورا ويقرا آخر أيام الشهر اللي فات. أول شهر
        تشغيل مفيش بيانات هناك — فموظفة حضورها كامل بتظهر عليها أيام
        غياب و**خصم حقيقي من مرتبها**. لو استنينا المالك يحطه بإيده،
        أول مرتب هيتصرف غلط.
     ⚠️ وبيتحط **مرة واحدة بس**: لو اتحط تاني الشهر الجاي، كل شهر
        هيلغي محاسبة أول أسبوع فيه. الشرط `!('weeklyStartFloor' in ...)`
        بيفرّق بين "مش متحط" و"متحط فاضي عن قصد". */
  try{
    if(!data.timeCfg || !('weeklyStartFloor' in data.timeCfg)){
      const _today = _fmtKey(caiNow());
      // 🔴 باج: كتابة { timeCfg: { weeklyStartFloor: _today } } بس كانت
      // بتمسح باقي حقول timeCfg (lateMinPerHour, breakMin, ...) لأن
      // Firestore merge:true بيستبدل الكائن المتداخل كامل مش بيدمج جواه.
      // الحل: ندمج مع القيم الحالية قبل الكتابة، زي أي كتابة تانية لـtimeCfg.
      const _mergedTimeCfg = { ...(window.timeCfg || timeCfgDefaults), weeklyStartFloor: _today };
      window.timeCfg = _mergedTimeCfg;
      setDoc(doc(db, 'sales_settings', window.currentBranch),
             { timeCfg: _mergedTimeCfg }, { merge: true })
        .catch(function(e){ console.warn('weeklyStartFloor', e && e.code); });
      console.log('🛡️ اتحط حارس بداية المحاسبة الأسبوعية:', _today);
    }
  }catch(e){ console.warn('weeklyStartFloor init', e); }
  renderAnnouncementBanner();
  renderDailyTargetCard();
  if(adminUnlocked){ renderCommissionPanel(); renderSalaryPanel(); renderAdminSettingsForm(); window.renderComplianceSettingsForm(); try{ window.renderTimeSettings(); }catch(e){} try{renderFaceAttendanceSettings();}catch(e){} }
}, (err)=> console.error('settings sync error', err));

lf431History('vio190', _scoped(vioReviewCol,'ts'), _recent(vioReviewCol,'ts'), ()=>allVioReviews, (rows)=>{allVioReviews=rows;if(adminUnlocked&&typeof renderViolationsReview==='function')renderViolationsReview();});

lf431History('attdec190', _scoped(attDecisionsCol,'ts'), _recent(attDecisionsCol,'ts'), ()=>allAttDecisions, (rows)=>{allAttDecisions=rows;window.allAttDecisions=allAttDecisions;if(adminUnlocked&&typeof renderAttIssues==='function')window.renderAttIssues();});

lf431History('breaks190', _scoped(breaksCol,'startTs'), _recent(breaksCol,'startTs'), ()=>allBreaks, (rows)=>{
  allBreaks=overlayAttendancePending('breaks', rows);window.allBreaks=allBreaks;autoCloseStaleBreaks();renderAttendanceLists();try{renderBreakAlert();}catch(e){}
});

onSnapshot(leaveReqCol, (snap)=>{
  allLeaveReqs = snap.docs.map(d=>({id:d.id, ...d.data()}));
  window.allLeaveReqs = allLeaveReqs;
  if(adminUnlocked && typeof window.renderLeaveRequests==='function'){ try{ window.renderLeaveRequests(); }catch(e){} }
  if(typeof updateLeaveBadge==='function'){ try{ updateLeaveBadge(); }catch(e){} }
  if(adminUnlocked){ try{ renderSalaryPanel(); refreshOpenPayrollEmployee(); }catch(e){} }
}, (e)=> console.warn('leave sync', e && e.code));

lf431History('timecredit190', _scoped(timeCreditCol,'ts'), _recent(timeCreditCol,'ts'), ()=>allTimeCredit, (rows)=>{allTimeCredit=overlayAttendancePending('credits', rows);window.allTimeCredit=allTimeCredit;if(adminUnlocked&&typeof window.renderTimeCreditLog==='function'){try{window.renderTimeCreditLog();}catch(e){}}if(adminUnlocked&&typeof window.renderGraceDay==='function'){try{window.renderGraceDay();}catch(e){}}if(adminUnlocked){renderSalaryPanel();refreshOpenPayrollEmployee();}});

lf431History('deductions190', _scoped(deductionsCol,'ts'), _recent(deductionsCol,'ts'), ()=>allDeductions, (rows)=>{allDeductions=rows;deductions=allDeductions.filter(x=>x.branch===window.currentBranch&&!x.deleted);window.deductions=deductions;if(adminUnlocked){if(typeof renderDeductionsLog==='function')window.renderDeductionsLog();renderSalaryPanel();refreshOpenPayrollEmployee();const open=document.getElementById('payrollBranchOv');if(open)window.openPayrollBranchControl(open.dataset.branch,open.dataset.periodKey);}});

lf431History('commission190', _scoped(commissionPaymentsCol,'paidAt'), _recent(commissionPaymentsCol,'paidAt'), ()=>allCommissionPayments, (rows)=>{allCommissionPayments=rows;commissionPayments=allCommissionPayments.filter(p=>p.branch===window.currentBranch);if(adminUnlocked){renderCommissionPanel();renderSalaryPanel();refreshOpenPayrollEmployee();}});

lf431History('salary190', _scoped(salaryPaymentsCol,'paidAt'), _recent(salaryPaymentsCol,'paidAt'), ()=>allSalaryPayments, (rows)=>{allSalaryPayments=rows;salaryPayments=allSalaryPayments.filter(p=>p.branch===window.currentBranch);if(adminUnlocked){renderSalaryPanel();renderSalaryPaymentLog();refreshOpenPayrollEmployee();}});

onSnapshot(terminationsCol, (snap)=>{
  allTerminations = snap.docs.map(d=>({id:d.id, ...d.data()}));
  terminations = allTerminations.filter(t=> t.branch === window.currentBranch);
  if(adminUnlocked){ renderTerminationPanel(); renderTerminationLog(); }
}, (err)=> console.error('terminations sync error', err));

lf431History('advances190', _scoped(advancesCol,'ts'), _recent(advancesCol,'ts'), ()=>allAdvances, (rows)=>{allAdvances=rows;window.allAdvancesAll=allAdvances;window.allAdvances=allAdvances;/* v619: advCheck بيقرا window.allAdvances — كان بيفضل على المصفوفة القديمة بعد أي تحديث */advances=allAdvances.filter(a=>a.branch===window.currentBranch);renderTodayAdvancesSummary();if(adminUnlocked){renderSalaryPanel();renderAdvancesLog();}});

function renderLog(){
  const wrap = $('#logList');
  const branchEmps = reviewEmployeesFor(viewBranch);
  const branchEmpIds = new Set(branchEmps.map(e=>e.id));
  const branchPoints = window.points.filter(p=> branchEmpIds.has(p.employeeId)).sort((a,b)=> b.ts - a.ts);
  if(branchPoints.length === 0){
    wrap.innerHTML = '<div class="empty">لسه مفيش عمليات مسجلة</div>';
    return;
  }

  // Group by calendar day (local time), newest first.
  const byDay = new Map();
  branchPoints.forEach(p=>{
    const d = new Date(p.ts);
    const key = d.toLocaleDateString('ar-EG', {day:'2-digit', month:'2-digit', year:'numeric'});
    if(!byDay.has(key)) byDay.set(key, []);
    byDay.get(key).push(p);
  });
  const dayKeys = Array.from(byDay.keys()).slice(0, 60); // cap rendered history to the last 60 days

  // v665: صفوف اليوم بتتبني لما اليوم يتفتح — كان بيرسم آلاف الصفوف مع كل نقطة جديدة
  const rowsOf = dayPoints => dayPoints.map(p=>{
      const time = new Date(p.ts).toLocaleTimeString('ar-EG', {hour:'2-digit', minute:'2-digit'});
      const emp = allEmployees.find(e=>e.id===p.employeeId);
      return `<tr>
        <td>${time}</td>
        <td>${p.employeeName || ''}</td>
        <td>${emp?.branch || '—'}</td>
        <td>${p.invoiceNumber || '—'}</td>
        <td><button data-id="${p.id}">حذف</button></td>
      </tr>`;
    }).join('');
  wrap.innerHTML = dayKeys.map(dayKey=>{
    const dayPoints = byDay.get(dayKey);
    return `
    <div class="dayLogGroup">
      <div class="dayLogHead" data-day="${dayKey}">
        <span>${dayKey}</span>
        <span style="color:var(--gold);">${dayPoints.length} عملية <span class="chev">▾</span></span>
      </div>
      <div class="dayLogBody">
        <table class="logTable"><thead><tr><th>الوقت</th><th>الموظف</th><th>الفرع</th><th>رقم الفاتورة</th><th></th></tr></thead><tbody></tbody></table>
      </div>
    </div>`;
  }).join('');

  wrap.querySelectorAll('.dayLogHead').forEach(head=>{
    head.addEventListener('click', ()=>{
      const body = head.nextElementSibling;
      const tb = body.querySelector('tbody');
      if(!tb.dataset.ready){ tb.dataset.ready = '1'; tb.innerHTML = rowsOf(byDay.get(head.dataset.day) || []);
        tb.querySelectorAll('button[data-id]').forEach(btn=> btn.addEventListener('click', async ()=>{
          if(!confirm('متأكد إنك عايز تحذف العملية دي؟')) return;
          try{ await deleteDoc(doc(db,'sales_points', btn.dataset.id)); }
          catch(err){ console.error('تعذر الحذف', err); }
        })); }
      const isOpen = body.classList.contains('open');
      body.classList.toggle('open', !isOpen);
      head.classList.toggle('open', !isOpen);
    });
  });
}

$('#exportPointsCsvBtn')?.addEventListener('click', ()=>{
  const branchEmps = reviewEmployeesFor(viewBranch);
  const branchEmpIds = new Set(branchEmps.map(e=>e.id));
  const branchPoints = window.points.filter(p=> branchEmpIds.has(p.employeeId)).sort((a,b)=> b.ts - a.ts);
  if(branchPoints.length === 0){ alert('لا توجد بيانات للتصدير'); return; }
  let csv = 'التاريخ,الوقت,الموظف,الفرع,رقم الفاتورة\n';
  branchPoints.forEach(p=>{
    const d = new Date(p.ts);
    const emp = allEmployees.find(e=>e.id===p.employeeId);
    csv += `"${d.toLocaleDateString('ar-EG')}","${d.toLocaleTimeString('ar-EG')}","${p.employeeName||''}","${emp?.branch||'—'}","${p.invoiceNumber||'—'}"\n`;
  });
  const blob = new Blob(["\ufeff"+csv], { type:'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = 'points-log-' + (viewBranch==='__ALL__'?'all-branches':viewBranch) + '.csv';
  a.click();
  URL.revokeObjectURL(url);
});

const RATING_LABELS = {
  1:{label:'مضايقني جدًا', emoji:'😠'},
  2:{label:'مش عاجبني', emoji:'🙁'},
  3:{label:'كويس', emoji:'🙂'},
  4:{label:'عجبني جدًا', emoji:'😄'},
};
const MATCH_WINDOW_MS = 2 * 60 * 1000; // only match feedback within 2 minutes before/after the sale

function renderPerformanceLink(){
  const wrap = $('#perfList');
  const branchEmps = reviewEmployeesFor(viewBranch);
  const branchEmpIds = new Set(branchEmps.map(e=>e.id));
  const branchPoints = window.points.filter(p=> branchEmpIds.has(p.employeeId)).sort((a,b)=> a.ts - b.ts);

  const branchNames = viewBranch === '__ALL__'
    ? new Set(branchEmps.map(e=> e.branch))
    : new Set([viewBranch]);
  const branchFeedback = allFeedback.filter(f=> branchNames.has(f.branch)).sort((a,b)=> a.ts - b.ts);

  if(branchPoints.length === 0){
    wrap.innerHTML = '<div class="empty">لسه مفيش عمليات بيع مسجلة</div>';
    return;
  }

  // Greedy nearest-match: each feedback entry can only be matched once,
  // to the closest-in-time sale — whether the feedback came shortly before
  // or shortly after the sale — within the allowed window.
  // 🔴 التخمين الزمني لوحده كان بينزّل تقييم عميلة على بياعة تانية.
  //    دلوقتي: التقييم المنسوب صراحةً (servedByEmployee*) بيروح لصاحبته
  //    بس — بنافذة أوسع (6 ساعات) لأن تقييم تطبيق الولاء بيوصل بعد نص
  //    ساعة. والتخمين الزمني الضيق فضل للتقييمات المجهولة بس.
  const ATTRIB_WINDOW_MS = 6 * 60 * 60 * 1000;
  const usedFeedback = new Set();
  const matched = branchPoints.slice().sort((a,b)=> b.ts - a.ts).slice(0, 100).map(p=>{   // v665: المعروض 100 بس — كنا بنطابق كل نقط الـ190 يوم ونرمي الباقي
    let bestIdx = -1, bestAbsDelta = Infinity, bestDelta = 0, bestAttrib = false;
    for(let i=0;i<branchFeedback.length;i++){
      if(usedFeedback.has(i)) continue;
      const f = branchFeedback[i];
      const owned = !!window._fbOwner(f);
      // تقييم مكتوب عليه اسم بياعة تانية عمره ما يتخمّن على دي
      if(owned && !window._fbIsFor(f, p.employeeId, p.employeeName)) continue;
      const delta = f.ts - p.ts; // موجب = التقييم بعد البيع
      const absDelta = Math.abs(delta);
      const win = owned ? ATTRIB_WINDOW_MS : MATCH_WINDOW_MS;
      if(absDelta > win) continue;
      // المنسوب صراحةً بيغلب المخمّن مهما كان الفرق الزمني
      if(bestIdx >= 0 && bestAttrib && !owned) continue;
      if(bestIdx >= 0 && bestAttrib === owned && absDelta >= bestAbsDelta) continue;
      bestAbsDelta = absDelta; bestDelta = delta; bestIdx = i; bestAttrib = owned;
    }
    let fb = null, minutesDiff = null, direction = null, attributed = false;
    if(bestIdx >= 0){
      fb = branchFeedback[bestIdx];
      usedFeedback.add(bestIdx);
      minutesDiff = Math.round(bestAbsDelta/60000);
      direction = bestDelta >= 0 ? 'بعد' : 'قبل';
      attributed = bestAttrib;
    }
    return { point: p, feedback: fb, minutesDiff, direction, attributed };
  }).slice(0, 100);

  const rows = matched.map(({point, feedback, minutesDiff, direction, attributed})=>{
    const d = new Date(point.ts);
    const time = d.toLocaleString('ar-EG', {day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit'});
    let ratingCell = '<span class="ratingBadge none">مفيش تقييم قريب</span>';
    if(feedback){
      const r = RATING_LABELS[feedback.r];
      // ✅ = التقييم مكتوب عليه اسم البياعة · ≈ = تخمين زمني
      ratingCell = `<span class="ratingBadge r${feedback.r}">${r.emoji} ${r.label}</span> <span style="color:var(--sub); font-size:10px;">${attributed ? '✅ منسوب لها' : '≈ تخمين'} · ${direction} ${minutesDiff} د</span>`
        + (feedback.note ? `<div style="color:var(--sub); font-size:11px; margin-top:3px; line-height:1.6; white-space:pre-wrap;">📝 ${String(feedback.note).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')}</div>` : '');
    }
    return `<tr>
      <td>${time}</td>
      <td>${point.employeeName || ''}</td>
      <td>${point.invoiceNumber || '—'}</td>
      <td>${ratingCell}</td>
    </tr>`;
  }).join('');

  wrap.innerHTML = `<table class="logTable"><thead><tr><th>وقت البيع</th><th>الموظف</th><th>الفاتورة</th><th>تقييم العميل (تقريبي)</th></tr></thead><tbody>${rows}</tbody></table>`;
}

// ==================== ATTENDANCE / TASKS / REWARDS ====================
// 📅 اليوم بالقاهرة — كل التسجيلات (سلف/خصومات/رصيد وقت) بتاخد منه تاريخها
function todayStr(d){ return _dayKeyOf(d != null ? d : Date.now()); }
function getOpenShift(empId){
  return allShifts.find(s=> s.employeeId === empId && !s.clockOutTs);
}
function isClockedIn(empId){
  return !!getOpenShift(empId);
}
function getTodaysSubmission(empId){
  const today = todayStr();
  return allSubmissions.find(s=> s.employeeId === empId && s.date === today);
}
function getCurrentTask(empId){
  return allTasks.find(t=> t.employeeId === empId);
}
function formatDuration(ms){
  const totalMin = Math.floor(ms/60000);
  const h = Math.floor(totalMin/60), m = totalMin%60;
  return h > 0 ? `${h} س ${m} د` : `${m} دقيقة`;
}

// ---------- ATTENDANCE SCREEN ----------
$('#openAttendance').addEventListener('click', ()=>{
  requestFullscreenOnce();
  $('#attendance').classList.add('show');
  renderAttendanceLists();
});
$('#closeAttendance').addEventListener('click', ()=> $('#attendance').classList.remove('show'));

function isDayOffToday(emp){
  if(!emp) return false;
  const key=todayStr();
  return effectiveDayOffKey(emp,key)===key;
}
function isDayOffTomorrow(emp){
  if(!emp) return false;
  const tomorrow=caiNow(); tomorrow.setDate(tomorrow.getDate()+1);
  const key=_fmtKey(tomorrow);
  return effectiveDayOffKey(emp,key)===key;
}

// 📅 ملخّص يوم الموظف (من شاشة الحضور) — حضوره، نقاطه، وزر الانصراف
window.openDaySummary = function(empId){
  const emp = window.employees.find(e=> e.id === empId); if(!emp) return;
  const shift = getOpenShift(empId);
  const body = document.querySelector('#dsBody'); if(!body) return;
  window._dsEmpId = empId;

  const dayStart = new Date(); dayStart.setHours(0,0,0,0);
  const pts = countsFor(empId, dayStart.getTime());
  const inTs = shift ? shift.clockInTs : null;
  const inTxt = inTs ? new Date(inTs).toLocaleTimeString('ar-EG',{hour:'2-digit',minute:'2-digit'}) : '—';
  const lateMin = shift ? (shift.lateMinutes||0) : 0;
  const penalized = shift ? !!shift.latePenalized : false;
  const dur = inTs ? formatDuration(Date.now() - inTs) : '—';

  // حالة الحضور: في الميعاد / تأخير بسيط / تأخير عليه خصم
  let attCard;
  if(!inTs){
    attCard = `<div class="dhRow"><span class="lbl">الحضور</span><span>لسه</span></div>`;
  } else if(lateMin === 0){
    attCard = `<div style="background:linear-gradient(180deg,#16241c,var(--panel)); border:1px solid #2e5a42; border-radius:13px; padding:13px; text-align:center;">
      <div style="font-size:15px; font-weight:800; color:#5ec88a;">جيت في ميعادك ✅</div>
      <div style="font-size:12px; color:var(--sub); margin-top:3px;">سجّلت حضور ${inTxt}</div></div>`;
  } else if((typeof _bankOn==='function'?_bankOn:()=>false)(inTs)){
    // 🏦 v640: رصيد وقت بالدقيقة — بيتعوّض بالقعدة
    const _g = TimeBank.cfgOf(_timeCfgNow()).bankGraceMin;
    attCard = lateMin <= _g
      ? `<div style="background:var(--panel2); border:1px solid var(--line); border-radius:13px; padding:13px; text-align:center;"><div style="font-size:15px; font-weight:800;">اتأخرت ${lateMin} دقيقة</div><div style="font-size:12px; color:var(--sub); margin-top:3px;">جوه السماح (${_g} د) — مفيش حاجة اتحسبت</div></div>`
      : `<div style="background:linear-gradient(180deg,#2a1a18,var(--panel)); border:1px solid #5a3a3a; border-radius:13px; padding:13px; text-align:center;"><div style="font-size:15px; font-weight:800; color:#e0796b;">اتأخرت ${lateMin} دقيقة</div><div style="font-size:12px; color:var(--sub); margin-top:3px;">اتكتبت <b>−${lateMin} د</b> على رصيد وقتك — اقعد ${lateMin} دقيقة بعد معادك وتتصفّر لوحدها</div></div>`;
  } else {
    // 🔴 الشاشة دي كانت بتكذب على الموظفة: فضلت على **النظام القديم**
    //    (غرامة ثابتة + سماح 20 دقيقة) بعد ما النظام اتحوّل لرصيد ساعات
    //    في جلسة الفلوس. كانت بتقرا complianceCfg.penalty و lateGraceMin
    //    وهما ملغيين — فموظفة اتأخرت 68 دقيقة تشوف "خصم 50 ج.م" والحقيقة
    //    6 ساعات رصيد، وواحدة اتأخرت 7 دقايق تشوف "مفيش خصم" والحقيقة ساعة.
    // ✅ دلوقتي بيتحسب من **نفس الدالة** اللي بتسجّل الرصيد فعلًا.
    const _tc = window.timeCfg || timeCfgDefaults;
    const _hrs = lateHoursFrom(lateMin, _tc);
    const _per = Number(_tc.lateMinPerHour) || 10;
    const _daily = Number(_tc.maxLateHoursPerDay) || 0;
    if(_hrs <= 0){
      attCard = `<div style="background:var(--panel2); border:1px solid var(--line); border-radius:13px; padding:13px; text-align:center;">
        <div style="font-size:15px; font-weight:800;">اتأخرت ${lateMin} دقيقة</div>
        <div style="font-size:12px; color:var(--sub); margin-top:3px;">أقل من ${_per} دقيقة — مفيش رصيد وقت اتسجل</div></div>`;
    } else {
      const _capNote = (_daily > 0 && _hrs >= _daily) ? ` (سقف اليوم ${_daily})` : '';
      attCard = `<div style="background:linear-gradient(180deg,#2a1a18,var(--panel)); border:1px solid #5a3a3a; border-radius:13px; padding:13px; text-align:center;">
        <div style="font-size:15px; font-weight:800; color:#e0796b;">اتأخرت ${lateMin} دقيقة</div>
        <div style="font-size:12px; color:var(--sub); margin-top:3px;">اتسجّل <b>${_hrs} ساعة</b> رصيد وقت${_capNote} — كل ${_per} دقيقة = ساعة</div>
        <div style="font-size:11px; color:var(--sub); margin-top:5px; opacity:.85;">الرصيد بيتجمّع، وكل ${Number(_tc.hoursPerDay)||7} ساعة = يوم يتخصم من المرتب</div></div>`;
    }
  }

  // رسالة عن النقاط
  let ptsMsg;
  if(pts === 0) ptsMsg = 'لسه مسجّلتش نقط النهاردة.';
  else if(pts < 5) ptsMsg = 'بداية كويسة، كمّل.';
  else if(pts < 10) ptsMsg = 'شغل محترم النهاردة.';
  else ptsMsg = 'يوم قوي — أداء ممتاز.';

  body.innerHTML = `
    <div style="text-align:center; margin-bottom:16px;">
      <div class="dhAvatar" style="margin:0 auto 8px;">${avatarOf(emp)}</div>
      <h3 style="margin:0;">${emp.name}</h3>
      <p class="sub" style="margin:3px 0 0; font-size:12px;">ملخّص يومك</p>
    </div>

    ${attCard}

    <div style="display:flex; gap:9px; margin-top:12px;">
      <div style="flex:1; background:var(--panel2); border:1px solid var(--line); border-radius:13px; padding:13px; text-align:center;">
        <div style="font-size:22px; font-weight:900; color:var(--gold);">${pts}</div>
        <div style="font-size:11px; color:var(--sub); margin-top:2px;">نقط النهاردة</div>
      </div>
      <div style="flex:1; background:var(--panel2); border:1px solid var(--line); border-radius:13px; padding:13px; text-align:center;">
        <div style="font-size:16px; font-weight:900;">${dur}</div>
        <div style="font-size:11px; color:var(--sub); margin-top:2px;">مدة الشيفت</div>
      </div>
    </div>

    <p style="text-align:center; color:var(--sub); font-size:12.5px; margin:14px 0 0;">${ptsMsg}</p>
    <p style="text-align:center; color:var(--sub); font-size:11.5px; margin:6px 0 0;">النقط بتتجمّع على طول الشهر وبتدخل في حساب مكافأتك.</p>

    <button onclick="daySummaryClockOut()" style="width:100%; margin-top:18px; display:flex; align-items:center; justify-content:center; gap:10px; padding:15px; border:none; border-radius:14px; background:linear-gradient(135deg,#ff6b6b,#e0484d); color:#fff; font-family:'Cairo'; font-weight:800; font-size:15.5px; cursor:pointer; box-shadow:0 6px 18px rgba(224,72,77,.35); transition:transform .12s;" onmousedown="this.style.transform='translateY(2px)'" onmouseup="this.style.transform='translateY(0)'">
      <span style="display:inline-flex; align-items:center; justify-content:center; width:30px; height:30px; background:rgba(255,255,255,.22); border-radius:9px; font-size:16px;">🏃</span>
      <span>تسجيل الانصراف</span>
      <span style="font-size:18px; opacity:.85;">←</span>
    </button>
    <button class="cancelBtn" onclick="closeDaySummary()" style="width:100%; margin-top:10px; padding:13px; border-radius:12px;">رجوع</button>
  `;
  document.querySelector('#daySummaryOverlay').classList.add('show');
};
window.closeDaySummary = function(){
  const ov = document.querySelector('#daySummaryOverlay'); if(ov) ov.classList.remove('show');
};
window.daySummaryClockOut = function(){
  const id = window._dsEmpId; if(!id) return;
  window.closeDaySummary();
  promptAttPin('out', id);
};

function renderBreakBanner(){
  const host = document.querySelector('#breakBanner');
  if(!host) return;
  const active = (typeof activeBreaks==='function') ? activeBreaks() : [];
  if(!active.length){ host.style.display='none'; host.innerHTML=''; return; }
  const cfg = window.timeCfg || (typeof timeCfgDefaults!=='undefined'?timeCfgDefaults:{breakMin:30});
  host.style.display='block';
  host.innerHTML = active.map(b=>{
    const el = Math.round((Date.now()-b.startTs)/60000);
    const left = Math.max(0, (cfg.breakMin||30) - el);
    return `<div style="display:flex; align-items:center; justify-content:center; gap:8px; background:linear-gradient(180deg,#2a2410,var(--panel2)); border:1px solid var(--gold-dim); border-radius:11px; padding:9px 14px; font-size:12.5px; font-weight:700;">
      <span>☕ ${b.employeeName} في بريك</span>
      <span style="color:var(--gold);">${left>0?('باقي '+left+' د'):'المدة خلصت'}</span>
    </div>`;
  }).join('');
}

/* ============================================================
   🔔 تنبيه رجوع البريك (كشك sales) — صوت + شاشة فوق أي صفحة
   ------------------------------------------------------------
   المشكلة: الموظفة بتنسى تسجّل رجوعها من البريك، فالنظام بيقفله تلقائي
   بعد ضعف المدة **وبيتخصم عليها** حتى لو رجعت في ميعادها.
   الحل: أول ما المدة تخلص → مربع أحمر فوق أي شاشة + رنة كل دقيقة
   طول فترة السماح (breakAlertBeeps مرات). بعد السماح الرنين بيقف
   والمربع بيفضل بس بلون الخصم — يعني الخصم بيتحسب عادي زي ما هو.

   البانر القديم (#breakBanner جوه شاشة الحضور) زي ما هو — ده فوقه.
   ============================================================ */
let _bkAudioCtx = null;
function _bkAudio(){
  try{
    const AC = window.AudioContext || window.webkitAudioContext;
    if(!AC) return null;
    if(!_bkAudioCtx) _bkAudioCtx = new AC();
    if(_bkAudioCtx.state === 'suspended') _bkAudioCtx.resume();
    return _bkAudioCtx;
  }catch(e){ return null; }
}
// ⚠️ المتصفح بيمنع الصوت من غير لمسة من المستخدم — بنجهّز السياق مع أول لمسة
//    (والكشك أصلًا مش بيبدأ بريك من غير PIN، يعني اللمسة مضمونة قبل التنبيه)
try{
  ['pointerdown','keydown','touchstart'].forEach(function(ev){
    document.addEventListener(ev, function(){ _bkAudio(); }, { passive:true });
  });
}catch(e){}

function breakBeep(){
  const ac = _bkAudio(); if(!ac) return;
  [0, 0.30, 0.60].forEach(function(off){
    try{
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = 'square'; o.frequency.value = 920;
      o.connect(g); g.connect(ac.destination);
      const t = ac.currentTime + off;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.35, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
      o.start(t); o.stop(t + 0.26);
    }catch(e){}
  });
  try{ if(navigator.vibrate) navigator.vibrate([180,90,180]); }catch(e){}
}
window.breakBeep = breakBeep;

const _bkBeeped = {};   // { breakId: آخر دقيقة رنّينا فيها } — يمنع تكرار الرنة في نفس الدقيقة
function renderBreakAlert(){
  let host = document.querySelector('#breakAlertOverlay');
  if(!host){
    host = document.createElement('div');
    host.id = 'breakAlertOverlay';
    host.style.cssText = 'position:fixed; top:0; left:0; right:0; z-index:99999; display:none; pointer-events:none;';
    document.body.appendChild(host);
  }
  const cfg = window.timeCfg || timeCfgDefaults;
  const active = (typeof activeBreaks === 'function') ? activeBreaks() : [];
  const now = Date.now();
  const rows = [];
  active.forEach(function(b){
    const st = breakAlertState(b, cfg, now);
    if(st.phase !== 'alert' && st.phase !== 'over') return;
    if(st.beep && _bkBeeped[b.id] !== st.elapsedMin){
      _bkBeeped[b.id] = st.elapsedMin;
      breakBeep();
    }
    const over = st.phase === 'over';
    rows.push(
      '<div style="pointer-events:auto; background:' + (over ? '#7f1d1d' : '#b45309') + ';'
      + 'color:#fff; padding:14px 18px; text-align:center; font-weight:800; font-size:17px;'
      + 'box-shadow:0 6px 20px rgba(0,0,0,.45); border-bottom:2px solid rgba(255,255,255,.25);">'
      + '⏰ ' + (b.employeeName || 'الموظفة') + ' — البريك خلص من ' + st.overMin + ' دقيقة'
      + '<div style="font-size:13.5px; font-weight:600; opacity:.95; margin-top:4px;">'
      + (over
          ? 'الوقت الزيادة بيتحسب رصيد دلوقتي — سجّلي رجوعك حالًا'
          : 'سجّلي رجوعك خلال ' + st.graceLeftMin + ' دقيقة قبل ما يتحسب خصم')
      + '</div></div>'
    );
  });
  if(!rows.length){ host.style.display = 'none'; host.innerHTML = ''; return; }
  host.style.display = 'block';
  host.innerHTML = rows.join('');
}
window.renderBreakAlert = renderBreakAlert;

setInterval(()=>{ try{ renderBreakBanner(); }catch(e){} }, 30000);
// ⏱️ التنبيه بيتحدّث كل 10 ثواني — الرنة نفسها مربوطة بالدقيقة مش بالتيك
setInterval(()=>{ try{ renderBreakAlert(); }catch(e){} }, 10000);
function renderAttendanceLists(){
  renderBreakBanner();
  const notIn = window.employees.filter(e=> !isClockedIn(e.id));
  const clockedIn = window.employees.filter(e=> isClockedIn(e.id));
  /* 🔁 مين زائرة دلوقتي — عشان مسؤول الفرع يعرف إن دي مش من فريقه
     الأساسي (وإلا هيحسبها ناقصة من فرعها أو زيادة عنده). */
  window.isVisitingEmp = (e)=> !!(e && e.branch !== window.currentBranch);

  const notInWrap = $('#notInGrid');
  notInWrap.innerHTML = notIn.length ? notIn.map(e=>{
    const _m=(complianceCfg.shifts||{}).morning||{}, _v=(complianceCfg.shifts||{}).evening||{};
    let subText = e.flexibleMorningEvening===true
      ? ('🔀 مرن: '+(_m.start||'صباحي')+' أو '+(_v.start||'مسائي'))
      : (e.scheduledStartTime ? 'ميعادك '+e.scheduledStartTime : 'دوس للحضور');
    let reminderBadge = '';
    /* 📩 الإجازة المعتمدة **لازم تبان هنا**
       ------------------------------------------------------------
       🔴 الفجوة اللي دي بتقفلها (المالك اشتكى منها): الكارت كان بيعرض
          يوم الإجازة الأسبوعي بس. الموظفة اللي معتمدلها إجازة النهاردة
          كانت بتبان **زي أي حد لسه ماجاش** — "ميعادك 10:00" —
          فالمالك يبص على الشاشة ويفتكرها متأخرة أو غايبة، ويكتشف
          بعدين إنها إجازة معتمدة. الشاشة كانت بتقول نص الحقيقة.
       ⚠️ والتبديل كمان: اللي بدّلت شيفتها ميعادها **مش** ميعادها
          المسجّل — عرض الميعاد القديم بيخلي المالك يفتكرها متأخرة. */
    const _todayKey = _fmtKey(cai(Date.now()));
    const _lv = approvedLeaveFor(e.id, _todayKey);
    if(isDayOffToday(e)){ subText = '🏖️ النهاردة إجازتك'; }
    else if(_lv && (_lv.type === 'dayoff' || _lv.type === 'changeDayoff')){
      subText = '📩 إجازة معتمدة النهاردة';
      reminderBadge = '<div class="dayOffReminder">📩 معتمدة</div>';
    }
    else if(_lv && _lv.type === 'shiftSwap'){
      const _st = effectiveStartHM(e, complianceCfg, _todayKey);
      subText = '🔄 شيفت مبدّل' + (_st ? ' — ميعادك ' + _st : '');
      reminderBadge = '<div class="dayOffReminder">🔄 تبديل</div>';
    }
    else if(isDayOffTomorrow(e)){ reminderBadge = '<div class="dayOffReminder">🔔 بكرة إجازتك</div>'; }
    return `
    <div class="attCard" data-act="in" data-id="${e.id}">
      ${reminderBadge}
      <div class="av">${avatarOf(e)}</div>
      <div class="n">${e.name}</div>
      <div class="t">${subText}</div>
    </div>`;
  }).join('') : '<div class="empty">كل الموظفين حاضرين</div>';

  const inWrap = $('#clockedInGrid');
  inWrap.innerHTML = clockedIn.length ? clockedIn.map(e=>{
    const shift = getOpenShift(e.id);
    const late = shift && shift.lateMinutes > 0;

    // Anything that still needs the employee's (or admin's) action shows as a
    // small badge on their tile until it's resolved: task not yet submitted
    // today, submitted but rejected (needs a reshoot), or an unseen reward
    // waiting to be celebrated.
    const sub = getTodaysSubmission(e.id);
    const hasTask = !!getCurrentTask(e.id);
    /* 🎁 v616 — لازم visibleRewards: من غيرها البادج بيظهر للمكافآت
       **المستنية موافقة المالك** (وv613 خلّى كلها مستنية) — يعني كل
       الموظفين بياخدوا 🎁 على كارتهم، والضغط مبيعملش حاجة لأن الاحتفال
       نفسه بيفلتر بـvisibleRewards. وده بيسرّب إن فيه مكافأة قبل ما
       المالك يقرر — وهو بالظبط اللي اتعمل عشان ميحصلش. */
    const hasUnseenReward = visibleRewards(rewards).some(r=> r.employeeId===e.id && !r.seen);
    const hasDecision = unseenDecisions(window.allLeaveReqs, e.id).length > 0;
    let badge = '';
    if(hasDecision) badge = '📩';                 // فيه رد على طلبه — يفتح يشوف
    else if(hasUnseenReward) badge = '🎁';
    else if(sub && sub.rejected) badge = '❗';
    else if(!sub && hasTask) badge = '📸';

    return `
    <div class="attCard present${late?' late':''}" data-act="hub" data-id="${e.id}">
      ${badge ? `<div class="pendingBadge">${badge}</div>` : ''}
      ${late ? `<div class="lateTag">متأخر ${shift.lateMinutes}د</div>` : ''}
      <div class="av">${avatarOf(e)}</div>
      <div class="n">${e.name}</div>
      <div class="t">${formatDuration(Date.now() - shift.clockInTs)}</div>
    </div>`;
  }).join('') : '<div class="empty">محدش حاضر دلوقتي</div>';

  notInWrap.querySelectorAll('.attCard').forEach(card=>{
    card.addEventListener('click', ()=> promptAttPin('in', card.dataset.id));
  });
  inWrap.querySelectorAll('.attCard').forEach(card=>{
    card.addEventListener('click', ()=> openDaySummary(card.dataset.id));
  });
}

const LATE_GRACE_MINUTES = 10; // no penalty within this window around the scheduled time
const SEVERE_LATE_MINUTES = 20; // being later than this even once disqualifies the reward for that period
// ===== ☕ نظام البريك =====
// بريك النهاردة لموظف
/* 🔎 البريك المفتوح للموظف — **من غير قيد تاريخ**
   ------------------------------------------------------------
   todaysBreak بتشترط dateKey === النهاردة. فأي بريك فضل مفتوح
   (النت وقع، الكاميرا فشلت، الجهاز اتقفل) بيبقى **مستحيل يتقفل**
   بعد منتصف الليل — الدالة مش شايفاه أصلًا وبتقول "مفيش بريك مفتوح".
   القفل لازم يمشي على البريك المفتوح نفسه مهما كان تاريخه. */
function openBreakFor(empId){
  return (allBreaks||[]).find(b=> b.employeeId===empId && !b.endTs && b.branch===window.currentBranch);
}

function todaysBreak(empId){
  const ds = todayStr();
  return (allBreaks||[]).find(b=> b.employeeId===empId && b.dateKey===ds && b.branch===window.currentBranch);
}
// مين في بريك دلوقتي (مفتوح)
function activeBreaks(){
  return (allBreaks||[]).filter(b=> !b.endTs && b.branch===window.currentBranch && b.dateKey===todayStr());
}
// هل الوقت مسموح فيه بريك؟ (الأدمن بيحدد فترات الحظر)
function breakTimeAllowed(cfg){
  cfg = cfg || (window.timeCfg||timeCfgDefaults);
  const blocked = cfg.breakBlockedRanges || [];   // [{from:'18:00', to:'21:00'}]
  const now = caiNow(); const nowMin = now.getHours()*60 + now.getMinutes();   // 🕒 القاهرة
  for(const r of blocked){
    const f = _hm2min(r.from), t = _hm2min(r.to);
    if(nowMin >= f && nowMin < t) return { allowed:false, until:r.to };
  }
  return { allowed:true };
}

/* ============================================================
   🛡️ v543 — حضور وبريك local-first وآمن من التكرار

   Firestore يحفظ الكتابة محليًا وقت انقطاع الشبكة، لكن Promise الكتابة
   لا تنتهي إلا بعد وصول السيرفر. الكود القديم كان ينتظرها قبل تغيير
   الشاشة، فيبدو التسجيل كأنه فشل ويعيده الموظف. كما أن addDoc كان يولّد
   مستندًا جديدًا لكل محاولة، وفصل الشيفت عن رصيد الوقت كان يسمح بنصف
   عملية فقط. هنا كل حركة لها ID ثابت، وتظهر محليًا فورًا، وتُكتب مع
   أثرها المالي في batch واحدة، مع رسالة مزامنة وزر إعادة محاولة حقيقي.
   ============================================================ */
const ATT_MUTATION_TIMEOUT_MS = 2500;
const attMutationLocks = new Set();
const attPendingRows = { shifts:new Map(), breaks:new Map(), credits:new Map() };
const ATT_OUTBOX_KEY = 'echarpe_sales_attendance_outbox_v554';
let attOutboxReplayPromise = null;

function readAttendanceOutbox(){
  try{
    const x=JSON.parse(localStorage.getItem(ATT_OUTBOX_KEY)||'[]');
    return Array.isArray(x)?x.filter(v=>v&&v.key&&Array.isArray(v.ops)):[];
  }catch(_e){return [];}
}
function writeAttendanceOutbox(rows){
  try{localStorage.setItem(ATT_OUTBOX_KEY,JSON.stringify(rows||[]));return true;}catch(err){
    console.error('attendance outbox write failed',err);return false;
  }
}
function putAttendanceOutbox(item){
  const rows=readAttendanceOutbox().filter(x=>String(x.key)!==String(item.key));
  rows.push({...item,savedAt:Date.now()});
  if(!writeAttendanceOutbox(rows))throw new Error('attendance/outbox-unavailable');
}
function removeAttendanceOutbox(key){
  writeAttendanceOutbox(readAttendanceOutbox().filter(x=>String(x.key)!==String(key)));
}
function attendanceBatchFromOps(ops){
  const batch=writeBatch(db);
  (ops||[]).forEach(op=>{
    const ref=doc(db,String(op.collection),String(op.id));
    if(op.mode==='update')batch.update(ref,op.data||{});
    else if(op.merge===false)batch.set(ref,op.data||{});
    else batch.set(ref,op.data||{},{merge:true});
  });
  return batch.commit();
}
function confirmAttendanceMutationKey(key){
  Object.keys(attPendingRows).forEach(kind=>{
    const pending=attPendingRows[kind];
    pending.forEach((entry,id)=>{if(entry&&entry.key===key)pending.delete(id);});
    const clean=attendanceRows(kind).map(x=>{
      if(x&&x._attMutation===key){const y={...x};delete y._attPending;delete y._attMutation;return y;}
      return x;
    });
    setAttendanceRows(kind,clean);
  });
}
async function replayAttendanceOutbox(){
  if(attOutboxReplayPromise)return attOutboxReplayPromise;
  const u=_auth.currentUser;
  if(!u||u.isAnonymous||!navigator.onLine)return false;
  attOutboxReplayPromise=(async()=>{
    let allOk=true;
    for(const item of readAttendanceOutbox()){
      try{
        await attendanceBatchFromOps(item.ops);
        removeAttendanceOutbox(item.key);
        confirmAttendanceMutationKey(String(item.key));
      }catch(err){
        allOk=false;
        console.warn('attendance outbox replay',item.key,err&&err.code);
        if(err&&(err.code==='permission-denied'||err.code==='unauthenticated'))_scheduleSalesRelogin(0);
        break;
      }
    }
    if(readAttendanceOutbox().length){
      showAttendanceSync('فيه تسجيل حضور محفوظ على الجهاز — سيُرسل تلقائيًا عند استقرار الاتصال.','pending');
    }
    return allOk;
  })().finally(()=>{attOutboxReplayPromise=null;});
  return attOutboxReplayPromise;
}
window.replayAttendanceOutbox=replayAttendanceOutbox;

function attendanceIdPart(value){
  const raw = String(value == null ? '' : value);
  let hash = 2166136261;
  for(let i=0;i<raw.length;i++){
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const readable = raw.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 48) || 'x';
  return readable + '_' + (hash >>> 0).toString(36);
}
function attendanceDocId(kind, empId, sourceKey){
  return 'att_' + attendanceIdPart(kind) + '_' + attendanceIdPart(empId) + '_' + attendanceIdPart(sourceKey);
}
window.attendanceDocId = attendanceDocId;

function attendanceTsKey(kind, empId, dateKey){
  return 'echarpe_att_ts_v543_' + attendanceDocId(kind, empId, dateKey);
}
function fixedAttendanceTs(kind, empId, dateKey){
  const key = attendanceTsKey(kind, empId, dateKey);
  try{
    const saved = Number(localStorage.getItem(key));
    // نفس المحاولة خلال ربع ساعة تأخذ نفس الوقت؛ شيفت جديد حقيقي بعد
    // ساعات لا يعيد استعمال وقت الشيفت السابق ولا يكتب فوقه.
    if(Number.isFinite(saved) && saved > 0 && Math.abs(Date.now()-saved) <= 15*60*1000) return saved;
    const now = Date.now(); localStorage.setItem(key, String(now)); return now;
  }catch(_e){ return Date.now(); }
}
function clearFixedAttendanceTs(kind, empId, dateKey){
  try{ localStorage.removeItem(attendanceTsKey(kind,empId,dateKey)); }catch(_e){}
}

function attendanceSyncHost(){
  let host = document.getElementById('attendanceSyncStatus');
  if(host) return host;
  host = document.createElement('div');
  host.id = 'attendanceSyncStatus';
  host.style.cssText = 'position:fixed;left:50%;bottom:84px;transform:translateX(-50%);z-index:10060;'
    + 'width:min(92vw,430px);padding:11px 13px;border-radius:13px;display:none;align-items:center;gap:10px;'
    + 'box-shadow:0 8px 28px rgba(0,0,0,.4);font-family:Cairo,sans-serif;font-size:13px;font-weight:800;direction:rtl;';
  document.body.appendChild(host);
  return host;
}
function showAttendanceSync(message, state, retryFn){
  const host = attendanceSyncHost();
  const pending = state === 'pending';
  const error = state === 'error';
  host.style.display = 'flex';
  host.style.background = error ? '#7f1d1d' : (pending ? '#7c4a03' : '#075a36');
  host.style.color = '#fff';
  host.innerHTML = '<span style="flex:1">' + esc(message) + '</span>'
    + (error && retryFn ? '<button type="button" id="attendanceSyncRetry" style="border:0;border-radius:9px;padding:7px 11px;background:#fff;color:#7f1d1d;font-family:inherit;font-weight:900;cursor:pointer">إعادة المحاولة</button>' : '');
  const btn = document.getElementById('attendanceSyncRetry');
  if(btn) btn.onclick = retryFn;
  if(!error && !pending) setTimeout(()=>{ if(host.textContent.indexOf(message)>=0) host.style.display='none'; }, 3500);
}
window.showAttendanceSync = showAttendanceSync;

function attendanceRows(kind){
  if(kind==='shifts') return allShifts;
  if(kind==='breaks') return allBreaks;
  return allTimeCredit;
}
let madinatyStaffPublishTimer = 0;
function publishMadinatyStaffState(){
  clearTimeout(madinatyStaffPublishTimer);
  madinatyStaffPublishTimer = setTimeout(()=>{
    try{
      const branch=String(window.currentBranch||'').toLowerCase();
      if(branch.indexOf('madinaty')<0 && branch.indexOf('مدينتي')<0) return;
      const open=(allShifts||[]).filter(s=>s&&s.branch===window.currentBranch&&!s.clockOutTs);
      const unique=[];
      open.forEach(s=>{ const id=String(s.employeeId||''); if(id&&unique.indexOf(id)<0) unique.push(id); });
      const breakIds=[];
      (allBreaks||[]).filter(b=>b&&b.branch===window.currentBranch&&!b.endTs).forEach(b=>{
        const id=String(b.employeeId||'');if(id&&unique.indexOf(id)>=0&&breakIds.indexOf(id)<0)breakIds.push(id);
      });
      const onFloor=unique.filter(id=>breakIds.indexOf(id)<0);
      fetch('http://127.0.0.1:1985/echarpe-playback/staff-state',{
        method:'POST',cache:'no-store',body:JSON.stringify({
          version:564,source:'sales_fallback',sourceHealthy:true,branch:'madinaty',generatedAtMs:Date.now(),
          clockedInCount:unique.length,openBreakCount:breakIds.length,
          activeStaffCount:onFloor.length,employeeIds:onFloor
        })
      }).catch(()=>{});
    }catch(_e){}
  },250);
}
window.publishMadinatyStaffState=publishMadinatyStaffState;
setInterval(publishMadinatyStaffState,30000);
window.addEventListener('online',publishMadinatyStaffState);
document.addEventListener('visibilitychange',()=>{ if(!document.hidden) publishMadinatyStaffState(); });
function setAttendanceRows(kind, rows){
  if(kind==='shifts'){
    allShifts=rows; window.allShifts=rows;
    shifts=rows.filter(x=>x.branch===window.currentBranch);
    try{ renderAttendanceLists(); }catch(_e){}
    publishMadinatyStaffState();
  }else if(kind==='breaks'){
    allBreaks=rows; window.allBreaks=rows;
    try{ renderAttendanceLists(); renderBreakBanner(); renderBreakAlert(); }catch(_e){}
    publishMadinatyStaffState();
  }else{
    allTimeCredit=rows; window.allTimeCredit=rows;
    try{ if(typeof window.renderTimeCreditLog==='function') window.renderTimeCreditLog(); }catch(_e){}
    try{ if(adminUnlocked){ renderSalaryPanel(); refreshOpenPayrollEmployee(); } }catch(_e){}
  }
}
function overlayAttendancePending(kind, rows){
  const merged = new Map((rows||[]).map(x=>[String(x.id),x]));
  const pending = attPendingRows[kind];
  if(pending) pending.forEach((entry,id)=> merged.set(String(id), { ...(merged.get(String(id))||{}), ...entry.row }));
  return Array.from(merged.values());
}
function optimisticAttendanceRow(kind, row, mutationKey){
  const id = String(row.id);
  const before = attendanceRows(kind).find(x=>String(x.id)===id) || null;
  const optimistic = { ...(before||{}), ...row, _attPending:true, _attMutation:mutationKey };
  attPendingRows[kind].set(id, { row:optimistic, key:mutationKey });
  setAttendanceRows(kind, overlayAttendancePending(kind, attendanceRows(kind)));
  const rollback = function(){
    const current = attPendingRows[kind].get(id);
    if(!current || current.key!==mutationKey) return;
    attPendingRows[kind].delete(id);
    const clean = attendanceRows(kind).filter(x=>String(x.id)!==id || x._attMutation!==mutationKey);
    if(before) clean.push(before);
    setAttendanceRows(kind, clean);
  };
  rollback.confirm = function(){
    const current = attPendingRows[kind].get(id);
    if(current && current.key===mutationKey) attPendingRows[kind].delete(id);
    const clean = attendanceRows(kind).map(x=>String(x.id)===id ? (()=>{ const y={...x}; delete y._attPending; delete y._attMutation; return y; })() : x);
    setAttendanceRows(kind, clean);
  };
  return rollback;
}
function optimisticTimeCredit(id, patch, mutationKey){
  const item = (allTimeCredit||[]).find(x=>String(x.id)===String(id));
  if(!item) return function(){};
  return optimisticAttendanceRow('credits', { ...item, ...patch, id:String(id) }, mutationKey);
}
window.optimisticTimeCredit = optimisticTimeCredit;
/* 🪦 v628 — شيل سطور اتمسحت من السيرفر من الذاكرة فورًا (الموديول + window + المعلّق) */
function salesForgetRows(kind, ids){
  const set=new Set((ids||[]).filter(Boolean).map(String)); if(!set.size) return;
  lf431Tombstone([...set]);
  set.forEach(id=>{ try{ attPendingRows[kind]&&attPendingRows[kind].delete(id); }catch(_){} });
  setAttendanceRows(kind, (attendanceRows(kind)||[]).filter(x=>!set.has(String(x&&x.id))));
}
window.salesForgetRows = salesForgetRows;

function queueAttendanceMutation(options){
  const key = String(options.key);
  if(attMutationLocks.has(key)){
    showAttendanceSync('العملية محفوظة بالفعل وجاري مزامنتها…', 'pending');
    return Promise.resolve({ pending:true });
  }
  attMutationLocks.add(key);
  if(options.durableOps){
    try{putAttendanceOutbox({key,ops:options.durableOps,rows:options.durableRows||[]});}
    catch(err){
      attMutationLocks.delete(key);
      showAttendanceSync('تعذر حفظ العملية على الجهاز — لم يتم اعتبارها حضورًا.','error');
      return Promise.resolve({queued:false,error:err});
    }
  }
  let rollback = function(){};
  try{ rollback = options.optimistic ? options.optimistic() : rollback; }
  catch(err){ attMutationLocks.delete(key); throw err; }
  showAttendanceSync(options.savingText || 'تم التسجيل على الجهاز — جاري المزامنة…', 'pending');
  let settled = false;
  const timer = setTimeout(()=>{
    if(!settled) showAttendanceSync(options.pendingText || 'تم الحفظ على الجهاز — سيكتمل الإرسال تلقائيًا عند استقرار الإنترنت.', 'pending');
  }, ATT_MUTATION_TIMEOUT_MS);
  Promise.resolve().then(options.commit).then(()=>{
    settled = true; clearTimeout(timer); attMutationLocks.delete(key);
    if(options.durableOps)removeAttendanceOutbox(key);
    if(rollback && typeof rollback.confirm==='function') rollback.confirm();
    if(typeof options.onCommitted==='function') options.onCommitted();
    showAttendanceSync(options.successText || 'تم الحفظ والمزامنة ✅', 'success');
  }).catch(err=>{
    settled = true; clearTimeout(timer); attMutationLocks.delete(key);
    console.error('attendance mutation failed', key, err);
    if(options.durableOps){
      // Never make a clock-in disappear after showing it. The durable outbox
      // retains the original timestamp/document id and retries the same write.
      showAttendanceSync((options.errorText||'تعذر الإرسال')+' — التسجيل محفوظ على الجهاز وسيُعاد إرساله بنفس وقته.','pending');
      if(err&&(err.code==='permission-denied'||err.code==='unauthenticated'))_scheduleSalesRelogin(0);
    }else{
      try{rollback();}catch(_e){}
      showAttendanceSync((options.errorText||'تعذر الحفظ')+': '+((err&&err.code)||'تحقق من الإنترنت وحاول مرة أخرى'),'error',()=>queueAttendanceMutation(options));
    }
  });
  // الموظف لا ينتظر رد السيرفر: Firestore يحتفظ بالكتابة في IndexedDB،
  // والواجهة تعتمد فورًا على النسخة المحلية أعلاه.
  return Promise.resolve({ queued:true });
}
window.queueAttendanceMutation = queueAttendanceMutation;

// Restore pending rows after a refresh before replaying them. This prevents
// the employee from returning to the "not present" list while a saved write waits.
setTimeout(()=>{
  readAttendanceOutbox().forEach(item=>(item.rows||[]).forEach(x=>{
    if(!x||!attPendingRows[x.kind]||!x.row||!x.row.id)return;
    attPendingRows[x.kind].set(String(x.row.id),{row:{...x.row,_attPending:true,_attMutation:String(item.key)},key:String(item.key)});
  }));
  Object.keys(attPendingRows).forEach(kind=>setAttendanceRows(kind,overlayAttendancePending(kind,attendanceRows(kind))));
  replayAttendanceOutbox();
},0);
setInterval(replayAttendanceOutbox,15000);

// بداية البريك — بعد الـPIN والصورة
async function startBreak(empId, photoDataUri){
  const emp = window.employees.find(e=> e.id===empId); if(!emp) return;
  const cfg = window.timeCfg || timeCfgDefaults;
  // لازم يكون مسجّل حضور
  if(!isClockedIn(empId)){ alert('لازم تسجّل حضور الأول قبل ما تطلع بريك'); return; }
  // أخد بريك النهاردة قبل كده؟
  // 🚫 فيه بريك مفتوح (حتى لو من يوم فات) → لازم يتقفل الأول
  const stillOpen = openBreakFor(empId);
  if(stillOpen){ alert('عندك بريك لسه مفتوح — اقفليه الأول.'); return; }
  const prev = todaysBreak(empId);
  if(prev){ alert('انت خدت بريك النهاردة خلاص'); return; }
  // فيه حد بره دلوقتي؟ (منع التزامن)
  const active = activeBreaks();
  const maxOnBreak = Number(cfg.maxOnBreak) || 1;
  if(active.length >= maxOnBreak){
    const names = active.map(b=> b.employeeName).join('، ');
    alert('مينفعش دلوقتي — ' + names + ' لسه في بريك. استنى لما يرجع.');
    return;
  }
  // الوقت مسموح؟
  const timeChk = breakTimeAllowed(cfg);
  if(!timeChk.allowed){ alert('البريك مش مسموح دلوقتي (وقت الزحمة). حاول بعد ' + timeChk.until); return; }
  const dateKey = todayStr();
  const breakId = attendanceDocId('break', empId, dateKey);
  const startTs = fixedAttendanceTs('break-start', empId, dateKey);
  const optimisticBreak = {
    id:breakId, employeeId:empId, employeeName:emp.name, branch:window.currentBranch,
    dateKey, startTs, endTs:null, startPhoto:photoDataUri || null
  };
  const cleanBreak={...optimisticBreak}; delete cleanBreak.id;
  return queueAttendanceMutation({
    key:'break-start:'+breakId,
    durableOps:[{mode:'set',collection:'sales_breaks',id:breakId,data:cleanBreak,merge:true}],
    durableRows:[{kind:'breaks',row:optimisticBreak}],
    optimistic:()=>optimisticAttendanceRow('breaks', optimisticBreak, 'break-start:'+breakId),
    commit:()=>{
      const batch = writeBatch(db);
      const breakRef = doc(db,'sales_breaks',breakId);
      batch.set(breakRef, cleanBreak, { merge:true });
      return batch.commit();
    },
    savingText:'تم بدء البريك على الجهاز — جاري المزامنة…',
    successText:'تم بدء البريك والمزامنة ✅',
    errorText:'تعذر بدء البريك'
  });
}

// نهاية البريك
let photoFailedFor = null;   // اتسجّل إن الكاميرا فشلت في العملية دي

async function endBreak(empId, photoDataUri){
  const brk = openBreakFor(empId) || todaysBreak(empId);
  if(!brk || brk.endTs){ alert('مفيش بريك مفتوح'); return; }
  const cfg = window.timeCfg || timeCfgDefaults;
  const endAt = fixedAttendanceTs('break-end-'+brk.id, empId, brk.dateKey || todayStr());
  const info = breakCloseInfo(brk, cfg, endAt);
  const durMin = info.durMin, overHours = info.overHours;
  const patch = {
      endTs: info.endTs, durationMin: durMin, overHours, endPhoto: photoDataUri || null,
      // 📷 الصورة إجبارية — غيابها مش عادي، فبيتعلّم ويوصل للمسؤول
      endPhotoMissing: !photoDataUri,
      // 🚨 نسيت تقفله — المدة الحقيقية متسجّلة للمراجعة بس الخصم على السقف
      forgotEndBreak: info.forgot, rawMin: info.rawMin
  };
  const creditId = attendanceDocId('break-credit', empId, brk.id);
  const credit = overHours > 0 ? {
    id:creditId, employeeId:empId, employeeName:brk.employeeName, branch:window.currentBranch,
    type:'break', hours:overHours, date:brk.dateKey || todayStr(),
    note:info.forgot ? `بريك منسي (اتحسب ${durMin} دقيقة)` : `بريك ${durMin} دقيقة`, ts:endAt,
    sourceBreakId:brk.id
  } : null;
  const mutationKey = 'break-end:'+brk.id;
  const breakOps=[{mode:'update',collection:'sales_breaks',id:brk.id,data:patch}];
  if(credit){const clean={...credit};delete clean.id;breakOps.push({mode:'set',collection:'sales_time_credit',id:creditId,data:clean,merge:true});}
  return queueAttendanceMutation({
    key:mutationKey,
    durableOps:breakOps,
    durableRows:[{kind:'breaks',row:{...brk,...patch,id:brk.id}}].concat(credit?[{kind:'credits',row:credit}]:[]),
    optimistic:()=>{
      const undoBreak = optimisticAttendanceRow('breaks', { ...brk, ...patch, id:brk.id }, mutationKey);
      const undoCredit = credit ? optimisticAttendanceRow('credits', credit, mutationKey) : function(){};
      const undo = ()=>{ undoCredit(); undoBreak(); };
      undo.confirm = ()=>{ if(undoCredit.confirm)undoCredit.confirm(); if(undoBreak.confirm)undoBreak.confirm(); };
      return undo;
    },
    commit:()=>{
      const batch = writeBatch(db);
      batch.update(doc(db,'sales_breaks',brk.id), patch);
      if(credit){ const clean={...credit}; delete clean.id; batch.set(doc(db,'sales_time_credit',creditId), clean, {merge:true}); }
      return batch.commit();
    },
    onCommitted:()=>{ photoFailedFor=null; },
    savingText:'تم تسجيل الرجوع من البريك على الجهاز — جاري المزامنة…',
    successText: info.forgot
      ? ('تم قفل البريك. اتُحسب '+durMin+' دقيقة فقط للمراجعة ✅')
      : ('تم الرجوع — مدة البريك '+durMin+' دقيقة ✅'+(overHours>0?' · الزيادة '+overHours+' ساعة':'')),
    errorText:'البريك لم يُغلق'
  });
}

// قفل تلقائي للبريكات المنسية
async function autoCloseStaleBreaks(){
  const cfg = window.timeCfg || timeCfgDefaults;
  for(const b of (allBreaks||[])){
    if(breakNeedsAutoClose(b, Date.now(), cfg)){
      // ⚠️ كان بيحط endTs على الحد وبيسجّل المدة الحقيقية ويخصم عليها —
      //    الاتنين بقوا من نفس المصدر دلوقتي فمستحيل يختلفوا
      const info = breakCloseInfo(b, cfg, Date.now());
      const durMin = info.durMin, overHours = info.overHours;
      try{
        const batch = writeBatch(db);
        batch.update(doc(db,'sales_breaks', b.id), {
          endTs: info.endTs, durationMin: durMin, overHours, autoClosed: true,
          forgotEndBreak: info.forgot, rawMin: info.rawMin
        });
        if(overHours>0){
          const creditId = attendanceDocId('break-credit', b.employeeId, b.id);
          batch.set(doc(db,'sales_time_credit',creditId), {
            employeeId: b.employeeId, employeeName: b.employeeName, branch: b.branch,
            type:'break', hours: overHours, date: b.dateKey, note:'بريك مقفول تلقائي', ts: info.endTs,
            sourceBreakId:b.id
          }, {merge:true});
        }
        await batch.commit();
      }catch(e){}
    }
  }
}
window.startBreak = startBreak; window.endBreak = endBreak;

// ==================== v600 ATTENDANCE IDENTITY / SECURITY ====================
function activePinOwner(pin, excludeEmpId){
  const p=String(pin||'').trim();
  if(!/^\d{4}$/.test(p)) return null;
  return (allEmployees||[]).find(e=> e && e.active!==false && !e.deletedAt &&
    String(e.id)!==String(excludeEmpId||'') && String(e.pin||'')===p) || null;
}
window.activePinOwner=activePinOwner;
function employeeHasDuplicatePin(emp){ return !!(emp && emp.pin && activePinOwner(emp.pin, emp.id)); }
window.employeeHasDuplicatePin=employeeHasDuplicatePin;

function approvedLeaveBlocksClockIn(empId,dateKey){
  const l=approvedLeaveFor(empId,dateKey);
  return !!(l && (l.type==='dayoff' || l.type==='changeDayoff'));
}
function leaveWorkAllowed(emp,dateKey){ return !!(emp && String(emp.leaveWorkOverrideDateKey||'')===String(dateKey||'')); }
function closedShiftToday(empId,dateKey){
  return (allShifts||[]).find(x=>x && x.employeeId===empId && !!x.clockOutTs && caiDayKey(x.clockInTs)===dateKey) || null;
}
function secondShiftAllowed(emp,dateKey){ return !!(emp && String(emp.reopenShiftDateKey||'')===String(dateKey||'')); }
/* 🗓️ v621 — مفتاح عام: «الموظف اللي عنده إجازة معتمدة النهاردة ميقدرش يبصم». الافتراضي شغّال (زي ما كان).
   المالك يقفله من إعدادات الحضور ← الموظف يبصم في إجازته عادي واليوم يتحسب «اشتغل يوم إجازة». sales_settings/_global.dayOffClockInBlock */
function dayOffClockInBlockOn(){
  const g=(window.allSettingsByBranch||{})[FACE_GLOBAL_DOC]||{};
  return g.dayOffClockInBlock!==false;
}
window.dayOffClockInBlockOn=dayOffClockInBlockOn;
function clockInBlockReason(emp,dateKey){
  if(!emp) return 'employee';
  if(dayOffClockInBlockOn() && approvedLeaveBlocksClockIn(emp.id,dateKey) && !leaveWorkAllowed(emp,dateKey)) return 'leave';
  if(closedShiftToday(emp.id,dateKey) && !secondShiftAllowed(emp,dateKey)) return 'second-shift';
  return '';
}
window.clockInBlockReason=clockInBlockReason;

/* 🛑 v608 — مفتاح إيقاف عام لكل الفروع.
   المشكلة: التفعيل/الإيقاف كان بيتكتب على مستند الفرع اللي الجهاز واقف عليه
   بس (sales_settings/<branch>)، فالمالك يقفلها من جهاز ويفضل باقي الفروع
   بتطلب مطابقة الوجه — وشكلها إن "زرار الإيقاف مش شغال".
   الحل: مستند واحد sales_settings/_global بيغلب أي تفعيل فرعي. كل الأجهزة
   بتقرا مجموعة الإعدادات كاملة أصلًا، فالتغيير بيوصل فورًا من غير رفع نسخة. */
const FACE_GLOBAL_DOC='_global';
function faceAttendanceOffAll(){
  const g=(window.allSettingsByBranch||{})[FACE_GLOBAL_DOC]||{};
  return g.faceAttendanceOffAll===true;
}
window.faceAttendanceOffAll=faceAttendanceOffAll;
/* 🧑‍💼 v608 — وقت تسجيل الوجه لأول مرة:
   auto   = أول حضور أو انصراف (الوضع القديم)
   out    = الانصراف بس (الصبح زحمة — التسجيل بياخد وقت)
   manual = مفيش تسجيل تلقائي خالص؛ المالك بيسمح لموظف بعينه (faceEnrollNow) */
function faceEnrollMode(){
  const d=(window.allSettingsByBranch||{})[window.currentBranch]||{};
  const m=String(d.faceEnrollMode||'auto');
  return (m==='out'||m==='manual') ? m : 'auto';
}
window.faceEnrollMode=faceEnrollMode;
function faceHasProfile(emp){
  return !!(emp && emp.faceProfile && Array.isArray(emp.faceProfile.descriptor) &&
    emp.faceProfile.descriptor.length===128);
}
window.faceHasProfile=faceHasProfile;
function faceRequiredFor(emp,actionType){
  if(faceAttendanceOffAll()) return false;                 // 🛑 الإيقاف العام بيغلب كل حاجة
  if(window.faceAttendanceEnabled!==true) return false;
  if(!emp || emp.niqabAttendance===true || emp.faceAttendanceExempt===true) return false;
  if(actionType!=='in' && actionType!=='out') return false;
  if(!faceHasProfile(emp)){
    // موظف لسه مسجّلش وشه: التسجيل بيحصل حسب الوضع المختار بس.
    // في أي حالة تانية بيعدّي بالنظام القديم (PIN + صورة) من غير ما يتقفل عليه.
    if(emp.faceEnrollNow===true) return true;
    const mode=faceEnrollMode();
    if(mode==='manual') return false;
    if(mode==='out' && actionType!=='out') return false;
  }
  return true;
}
window.faceRequiredFor=faceRequiredFor;
const FACE_MODEL_URL='https://cdn.jsdelivr.net/gh/justadudewhohacks/face-api.js@master/weights';
const FACE_MATCH_THRESHOLD=0.50;
let faceAuthModelsPromise=null;
function ensureFaceAuthModels(){
  if(faceAuthModelsPromise) return faceAuthModelsPromise;
  faceAuthModelsPromise=Promise.all([
    faceapi.nets.tinyFaceDetector.loadFromUri(FACE_MODEL_URL),
    faceapi.nets.faceLandmark68TinyNet.loadFromUri(FACE_MODEL_URL),
    faceapi.nets.faceRecognitionNet.loadFromUri(FACE_MODEL_URL)
  ]).then(()=>true).catch(err=>{ faceAuthModelsPromise=null; throw err; });
  return faceAuthModelsPromise;
}
function faceDistance(a,b){
  if(!Array.isArray(a)||!b||a.length!==b.length) return Infinity;
  let n=0; for(let i=0;i<a.length;i++){ const d=Number(a[i])-Number(b[i]); n+=d*d; }
  return Math.sqrt(n);
}
function avgFaceDescriptors(rows){
  if(!rows||!rows.length) return null; const n=rows[0].length, out=new Array(n).fill(0);
  rows.forEach(r=>{for(let i=0;i<n;i++)out[i]+=Number(r[i])||0;});
  let norm=0; for(let i=0;i<n;i++){out[i]/=rows.length;norm+=out[i]*out[i];}
  norm=Math.sqrt(norm)||1; return out.map(v=>Math.round((v/norm)*1000000)/1000000);
}
window.faceDistance=faceDistance; window.avgFaceDescriptors=avgFaceDescriptors;
/* 📸 v610 — جودة لقطات التسجيل.
   🔴 الباج اللي المالك شافه: "الموظف بيسجل أول مرة والنظام يقول الوجه غير مطابق".
      التسلسل كان: liveness (افتح بقك + لف وشك) ← وبعده **على طول** ناخد 12 لقطة
      من غير أي فحص جودة. يعني نص اللقطات ببق مفتوح أو وش ملفوف، فالبروفايل
      المحفوظ بيبقى "متوسط وش مشوّه". وبعدين التحقق بياخد **لقطة واحدة** ويقارن
      بعتبة 0.50 (أضيق من 0.6 المعتادة) → أول مطابقة بتفشل، والموظف متأكد إنه
      عمره ما سجّل. المشكلة مش في وشه — في البروفايل اللي اتحفظ.
   الحل 3 طبقات: لقطة مؤهلة بس تدخل التسجيل · استبعاد اللقطات الشاذة قبل
   المتوسط · والتحقق بأحسن لقطة من عدة لقطات مش لقطة واحدة. */
const FACE_MIN_SCORE=0.62, FACE_MAX_MOUTH=0.12, FACE_FRONT_MIN=0.34, FACE_FRONT_MAX=0.66;
const FACE_ENROLL_TARGET=12, FACE_ENROLL_MIN=8, FACE_OUTLIER_MAX=0.38, FACE_VERIFY_FRAMES=5;
function faceSampleUsable(r){
  if(!r || !r.landmarks) return false;
  const sc=Number(r.detection && r.detection.score);
  if(!(sc>=FACE_MIN_SCORE)) return false;
  const mr=mouthOpenRatio(r.landmarks);
  if(!(Number.isFinite(mr) && mr<=FACE_MAX_MOUTH)) return false;   // بق مفتوح = ملامح مشوّهة
  const hr=headRatio(r.landmarks);
  return Number.isFinite(hr) && hr>=FACE_FRONT_MIN && hr<=FACE_FRONT_MAX;  // وش قدام الكاميرا
}
/* ⚠️ المتوسط **مش** مرجع صالح لاستبعاد الشاذ: لو ربع اللقطات مشوّهة،
   المتوسط نفسه بيتسحب ناحيتهم فيبقى الكل "قريب منه" ومحدش بيتشال.
   بنستخدم أكتف نقطة (أكبر عدد جيران جوه الحد) كمرجع — دي بتبقى دايمًا
   من مجموعة اللقطات السليمة طول ما هي الأغلبية. */
function pickStableDescriptors(rows,maxDist){
  const list=(rows||[]).filter(r=>Array.isArray(r)&&r.length===128);
  if(list.length<2) return list;
  const lim=Number(maxDist)||FACE_OUTLIER_MAX;
  let seed=0, bestCount=-1;
  for(let i=0;i<list.length;i++){
    let c=0;
    for(let j=0;j<list.length;j++) if(faceDistance(list[i],list[j])<=lim) c++;
    if(c>bestCount){ bestCount=c; seed=i; }
  }
  const kept=list.filter(r=>faceDistance(list[seed],r)<=lim);
  // لو المجموعة المتماسكة صغيرة أوي يبقى الجلسة كلها مش نضيفة — نرجّع الكل
  // ونسيب القرار للحد الأدنى (FACE_ENROLL_MIN) بدل ما نبني بروفايل من لقطتين.
  return kept.length>=Math.max(5,Math.ceil(list.length*0.5)) ? kept : list;
}
function bestFaceDistance(profile,samples){
  return (samples||[]).reduce((m,x)=>Math.min(m,faceDistance(profile,x)),Infinity);
}
window.faceSampleUsable=faceSampleUsable;
window.pickStableDescriptors=pickStableDescriptors;
window.bestFaceDistance=bestFaceDistance;
async function faceFrame(video){
  return faceapi.detectSingleFace(video,new faceapi.TinyFaceDetectorOptions({inputSize:224,scoreThreshold:0.55}))
    .withFaceLandmarks(true).withFaceDescriptor();
}
function mouthOpenRatio(lm){
  const m=lm.getMouth();
  if(!m||m.length<20)return 0;
  const d=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
  // face-api 68-point mouth landmarks: 12 outer + 8 inner.
  // Compare inner vertical opening to mouth width so it scales across phones/distances.
  const width=Math.max(1,d(m[0],m[6]));
  const innerGap=(d(m[13],m[19])+d(m[14],m[18])+d(m[15],m[17]))/3;
  return innerGap/width;
}
function headRatio(lm){
  const le=lm.getLeftEye(), re=lm.getRightEye(), no=lm.getNose();
  if(!le.length||!re.length||!no.length)return 0;
  const lx=le.reduce((a,p)=>a+p.x,0)/le.length, rx=re.reduce((a,p)=>a+p.x,0)/re.length;
  return (no[3].x-lx)/Math.max(1,rx-lx);
}
/* 🟢 v652 — تحقق الحركة بالاتجاه: «بص يمين» ثم «بص شمال» (بترتيب عشوائي) بشريطين على جانبي الكاميرا.
   القديم كان «افتح بُقك + حرّك وشك» بنص مكتوب بس: الموظفة مش عارفة هي عملت المطلوب ولا لأ.
   دلوقتي كل اتجاه له شريط بيتملي كل ما الوش يلف ناحيته، ويقلب أخضر بعلامة ✓ لما يوصل.
   · الصورة المطبوعة ماتعدّيش: لفّ ورقة مسطّحة مابيحرّكش الأنف بالنسبة للعينين (محتاج وش مجسّم).
   · الترتيب عشوائي عشان فيديو متسجّل مايعدّيش بالصدفة.
   · القياس بالفرق عن وضع «قدام» بتاع نفس الشخص (base)، مش رقم ثابت — عشان اختلاف الوشوش والكاميرات.
   المنطق (faceTurnProgress / faceLivenessStep) دوال خالصة ومتجرّبة في tests/test-face-liveness-v652.js. */
const FACE_TURN_DELTA=0.09, FACE_TURN_HOLD=2, FACE_BASE_FRAMES=3, FACE_LIVE_TIMEOUT_MS=12000;
/* نسبة الأنف بين العينين في الصورة الخام (مش المعكوسة): 0.5 = قدام.
   لما الشخص يبص **يمينه** الأنف بيروح ناحية شمال الصورة ← النسبة بتقل. يساره ← بتزيد. */
function faceTurnProgress(base,ratio,dir){
  if(!Number.isFinite(base)||!Number.isFinite(ratio)) return 0;
  const dev=dir==='right' ? base-ratio : ratio-base;
  const p=dev/FACE_TURN_DELTA; return p>=1-1e-6 ? 1 : Math.max(0,p);   // السماحية: 0.5-0.41 بيطلع 0.0899999 بالكسور العشرية
}
function faceLivenessNew(order){
  return {phase:'base',order:(order&&order.length===2)?order.slice():['right','left'],i:0,base:NaN,baseRows:[],hold:0,
          done:{right:false,left:false},progress:{right:0,left:0}};
}
function faceLivenessStep(s,ratio){
  if(!s||s.phase==='done'||!Number.isFinite(ratio)) return s;
  if(s.phase==='base'){
    // لازم كام لقطة ورا بعض والوش قدام عشان ناخد وضع البداية؛ أي لقطة ملفوفة بتصفّر العدّ.
    if(ratio>=FACE_FRONT_MIN&&ratio<=FACE_FRONT_MAX){
      s.baseRows.push(ratio);
      if(s.baseRows.length>=FACE_BASE_FRAMES){ const r=s.baseRows.slice().sort((x,y)=>x-y); s.base=r[Math.floor(r.length/2)]; s.phase='turn'; }
    }else s.baseRows.length=0;
    return s;
  }
  const dir=s.order[s.i], p=faceTurnProgress(s.base,ratio,dir);
  s.progress[dir]=p;
  if(p>=1){
    s.hold++;
    if(s.hold>=FACE_TURN_HOLD){ s.done[dir]=true; s.progress[dir]=1; s.hold=0; s.i++; if(s.i>=s.order.length) s.phase='done'; }
  }else s.hold=0;
  return s;
}
window.faceTurnProgress=faceTurnProgress; window.faceLivenessNew=faceLivenessNew; window.faceLivenessStep=faceLivenessStep;

/* واجهة الشريطين: بتتركّب فوق أي <video> (شاشة الحضور وشاشة تسجيل الوش من لوحة المالك).
   المعاينة بتتعكس زي المراية، فـ«يمين» الشخص = يمين الشاشة. */
function faceLiveUi(video){
  if(!document.getElementById('faceLiveCss')){
    const css=document.createElement('style'); css.id='faceLiveCss';
    css.textContent=[
      '.flv{position:absolute;pointer-events:none;direction:ltr;border-radius:14px;transition:box-shadow .25s}',
      '.flv.all{box-shadow:inset 0 0 0 4px #22c55e,inset 0 0 38px rgba(34,197,94,.45);animation:flvFlash .6s ease-out}',
      '.flv-bar{position:absolute;top:13%;bottom:13%;width:13px;border-radius:9px;background:rgba(255,255,255,.2);overflow:hidden;box-shadow:0 0 0 1px rgba(0,0,0,.35);transition:background .2s,box-shadow .2s,width .2s}',
      '.flv-l{left:9px}.flv-r{right:9px}',
      '.flv-bar i{position:absolute;inset:0;transform:scaleY(var(--p,0));transform-origin:50% 50%;background:linear-gradient(#fde68a,#f59e0b);border-radius:9px;transition:transform .12s linear}',
      '.flv-bar.target{animation:flvBreath 1.05s ease-in-out infinite}',
      '.flv-bar.ok{background:#22c55e;width:16px;box-shadow:0 0 0 1px rgba(0,0,0,.25),0 0 20px 3px rgba(34,197,94,.85);animation:flvPop .45s cubic-bezier(.2,1.5,.4,1)}',
      '.flv-bar.ok i{opacity:0}',
      '.flv-tick{position:absolute;top:50%;width:34px;height:34px;margin-top:-17px;border-radius:50%;background:#22c55e;color:#fff;font:900 20px/34px system-ui;text-align:center;transform:scale(0);box-shadow:0 4px 14px rgba(0,0,0,.4)}',
      '.flv-tick.l{left:30px}.flv-tick.r{right:30px}',
      '.flv-tick.on{animation:flvTick .5s cubic-bezier(.2,1.6,.4,1) forwards}',
      '.flv-hint{position:absolute;top:50%;margin-top:-22px;height:44px;display:flex;align-items:center;gap:2px;color:#fff;font:900 34px/1 system-ui;text-shadow:0 2px 8px rgba(0,0,0,.75);opacity:0;transition:opacity .2s}',
      '.flv-hint.on{opacity:1}.flv-hint.r{right:34px}.flv-hint.l{left:34px;flex-direction:row-reverse}',
      '.flv-hint span{opacity:.15;animation:flvChev 1s linear infinite}',
      '.flv-hint span:nth-child(2){animation-delay:.16s}.flv-hint span:nth-child(3){animation-delay:.32s}',
      '.flv-hint.l span{transform:scaleX(-1)}',
      '@keyframes flvBreath{0%,100%{box-shadow:0 0 0 1px rgba(0,0,0,.35),0 0 0 0 rgba(245,158,11,0)}50%{box-shadow:0 0 0 1px rgba(0,0,0,.35),0 0 16px 4px rgba(245,158,11,.75)}}',
      '@keyframes flvPop{0%{transform:scaleX(1)}45%{transform:scaleX(1.9)}100%{transform:scaleX(1)}}',
      '@keyframes flvTick{0%{transform:scale(0) rotate(-30deg)}100%{transform:scale(1) rotate(0)}}',
      '@keyframes flvChev{0%{opacity:.15}35%{opacity:1}70%,100%{opacity:.15}}',
      '@keyframes flvFlash{0%{box-shadow:inset 0 0 0 10px #22c55e,inset 0 0 70px rgba(34,197,94,.9)}100%{box-shadow:inset 0 0 0 4px #22c55e,inset 0 0 38px rgba(34,197,94,.45)}}'
    ].join('\n');
    document.head.appendChild(css);
  }
  const host=video.parentElement; if(!host) return {set(){},end(){}};
  if(getComputedStyle(host).position==='static') host.style.position='relative';
  const prevTransform=video.style.transform; video.style.transform='scaleX(-1)';
  const box=document.createElement('div'); box.className='flv';
  box.innerHTML='<div class="flv-bar flv-l"><i></i></div><div class="flv-bar flv-r"><i></i></div>'
    +'<div class="flv-tick l">✓</div><div class="flv-tick r">✓</div>'
    +'<div class="flv-hint l"><span>›</span><span>›</span><span>›</span></div><div class="flv-hint r"><span>›</span><span>›</span><span>›</span></div>';
  host.appendChild(box);
  const el={l:box.querySelector('.flv-l'),r:box.querySelector('.flv-r'),tl:box.querySelector('.flv-tick.l'),tr:box.querySelector('.flv-tick.r'),hl:box.querySelector('.flv-hint.l'),hr:box.querySelector('.flv-hint.r')};
  const place=()=>{ box.style.left=video.offsetLeft+'px'; box.style.top=video.offsetTop+'px'; box.style.width=video.offsetWidth+'px'; box.style.height=video.offsetHeight+'px'; };
  place();
  return {
    set(st){
      place();
      const target=st.phase==='turn' ? st.order[st.i] : '';
      [['right',el.r,el.tr,el.hr],['left',el.l,el.tl,el.hl]].forEach(([dir,bar,tick,hint])=>{
        bar.style.setProperty('--p',String(st.done[dir]?1:(st.progress[dir]||0)));
        bar.classList.toggle('ok',!!st.done[dir]);
        bar.classList.toggle('target',target===dir&&!st.done[dir]);
        tick.classList.toggle('on',!!st.done[dir]);
        hint.classList.toggle('on',target===dir&&!st.done[dir]);
      });
      box.classList.toggle('all',st.phase==='done');
    },
    end(){ try{ box.remove(); }catch(_e){} video.style.transform=prevTransform; }
  };
}

async function runActiveLiveness(video,setStatus,isActive){
  const _st=setStatus||((t)=>{const el=$('#attPhotoStatus'); if(el) el.textContent=t;});
  const _alive=isActive||(()=>!!pendingPhotoAction);
  const _wait=(ms)=>new Promise(x=>setTimeout(x,ms));
  const s=faceLivenessNew(Math.random()<0.5?['right','left']:['left','right']);
  const ui=faceLiveUi(video);
  const until=Date.now()+FACE_LIVE_TIMEOUT_MS;
  try{
    while(Date.now()<until && _alive()){
      const r=await faceFrame(video).catch(()=>null);
      if(!r){ _st('خليك قدام الكاميرا…'); await _wait(120); continue; }
      const was=s.i;
      faceLivenessStep(s,headRatio(r.landmarks));
      if(s.i!==was){ try{ if(navigator.vibrate) navigator.vibrate(35); }catch(_e){} }
      ui.set(s);
      if(s.phase==='base') _st('بص قدام الكاميرا…');
      else if(s.phase==='turn') _st(s.order[s.i]==='right' ? 'بص يمين 👉 لحد ما الشريط ينوّر أخضر' : 'بص شمال 👈 لحد ما الشريط ينوّر أخضر');
      else{
        _st('تمام ✅ ارجع بص قدام…');
        // استنى الوش يرجع قدام قبل ما اللقطات الجاية تتاخد (وإلا المطابقة بتاخد وش ملفوف)
        const back=Date.now()+2200;
        while(Date.now()<back && _alive()){
          const f=await faceFrame(video).catch(()=>null);
          const hr=f?headRatio(f.landmarks):NaN;
          if(Number.isFinite(hr)&&hr>=FACE_FRONT_MIN&&hr<=FACE_FRONT_MAX) break;
          await _wait(90);
        }
        return true;
      }
      await _wait(90);
    }
    return false;
  }finally{ ui.end(); }
}

async function verifyFaceWithSilentRetry(emp,video){
  while(pendingPhotoAction && attPhotoStream){
    try{
      await enrollOrVerifyFace(emp,video);
      return true;
    }catch(err){
      if(err && err.message==='liveness'){
        // Do not close/reopen the modal and do not force the user to press Retry.
        $('#attPhotoErr').textContent='';
        $('#attPhotoRetryBtn').style.display='none';
        $('#attPhotoStatus').textContent='كمّل قدام الكاميرا — بص يمين وبعدين شمال، هحاول تلقائي…';
        await new Promise(x=>setTimeout(x,650));
        continue;
      }
      throw err;
    }
  }
  throw new Error('cancelled');
}
/* 📸 v610 — تسجيل البروفايل: لقطات مؤهلة بس + استبعاد الشاذ قبل المتوسط. */
async function enrollFaceProfile(emp,video,opts){
  opts=opts||{};
  const _st=opts.status||((t)=>{const el=$('#attPhotoStatus'); if(el) el.textContent=t;});
  const _alive=opts.alive||(()=>!!pendingPhotoAction);
  await ensureFaceAuthModels();
  const rows=[]; let attempts=0, rejected=0;
  _st('بنسجل وشك — بص قدام وبُقك مقفول 0/'+FACE_ENROLL_TARGET);
  while(rows.length<FACE_ENROLL_TARGET && attempts<90 && _alive()){
    attempts++;
    const r=await faceFrame(video).catch(()=>null);
    if(r && r.descriptor && faceSampleUsable(r)){
      rows.push(Array.from(r.descriptor));
      _st('بنسجل وشك — بص قدام وبُقك مقفول '+rows.length+'/'+FACE_ENROLL_TARGET);
    }else{
      rejected++;
      if(rejected%8===0) _st('قرّب شوية وبص قدام الكاميرا وبُقك مقفول…');
    }
    await new Promise(x=>setTimeout(x,90));
  }
  if(rows.length<FACE_ENROLL_MIN) throw new Error('enrollment');
  const kept=pickStableDescriptors(rows,FACE_OUTLIER_MAX);
  const descriptor=avgFaceDescriptors(kept);
  const profile={v:2,descriptor,enrolledAt:Date.now(),sampleCount:kept.length,rawCount:rows.length};
  // v608: إذن المالك لمرة واحدة — بيتقفل أول ما التسجيل ينجح
  await updateDoc(doc(db,'sales_employees',emp.id),{faceProfile:profile,faceProfileUpdatedAt:Date.now(),faceEnrollNow:false});
  emp.faceProfile=profile; emp.faceEnrollNow=false;
  _st('تم تسجيل الوجه ✅');
  return profile;
}
window.enrollFaceProfile=enrollFaceProfile;
/* 🎯 v653 — مطابقة أدق من غير ما الحد يتوسّع.
   المشكلة: «الوجه مش مطابق» لموظفة حقيقية. السبب إن لكل موظفة **بصمة واحدة** (متوسط لقطات يوم التسجيل)،
   فأي تغيير في الإضاءة أو لفّة الطرحة أو النضارة بيبعّدها عنها. الحد (0.50) مشدود عن قصد ومش هيتغيّر.
   الحل:
     1) كذا بصمة لكل موظفة: بصمة التسجيل الأصلية + لحد 4 بصمات بتتضاف لوحدها. المقارنة بأقربهم.
     2) البصمة بتتحدّث لوحدها بس لما المطابقة **قوية جدًا** (≤0.40) واللقطة لسه قريبة من بصمة التسجيل.
     3) مرساة: حتى لو لقطة طابقت بصمة مضافة، لازم تفضل قريبة من بصمة التسجيل الأصلية (≤0.60)،
        عشان البصمات المضافة ماتسحبش البروفايل بعيد عن صاحبته وحد تاني يعدّي من بصمة جانبية.
     4) لو فيه مشكلة في الصورة (ضلمة / بعيد) الرسالة بتقولها بدل «مش مطابق» وبس.
     5) كل محاولة بيتسجل رقمها على مستند الموظفة (faceStats) عشان الحد يتظبط بعدين على بيانات حقيقية.
   مفيش منطقة وسط: اللي مايطابقش مابيتسجلش. الدوال دي خالصة ومتجرّبة في tests/test-face-accuracy-v653.js. */
const FACE_ANCHOR_MAX=0.60, FACE_ADAPT_MAX=0.40, FACE_ADAPT_ANCHOR=0.50, FACE_ADAPT_NOVELTY=0.18, FACE_AUTO_TEMPLATES=4, FACE_ADAPT_COOLDOWN_MS=20*3600000;
function faceProfileTemplates(profile){
  const out=[]; if(!profile) return out;
  if(Array.isArray(profile.descriptor)&&profile.descriptor.length===128) out.push(profile.descriptor);
  (Array.isArray(profile.templates)?profile.templates:[]).forEach(t=>{ const d=t&&t.d; if(Array.isArray(d)&&d.length===128) out.push(d); });
  return out;
}
function faceMatchProfile(profile,samples){
  const tpl=faceProfileTemplates(profile), list=(samples||[]).filter(x=>Array.isArray(x)&&x.length===128);
  if(!tpl.length||!list.length) return {ok:false,dist:Infinity,primaryDist:Infinity,reason:'no-data'};
  let best=Infinity,bestSample=null;
  list.forEach(x=>tpl.forEach(t=>{ const d=faceDistance(t,x); if(d<best){ best=d; bestSample=x; } }));
  const primaryDist=faceDistance(tpl[0],bestSample);      // نفس اللقطة اللي كسبت، مقاسة على بصمة التسجيل الأصلية
  const ok=best<=FACE_MATCH_THRESHOLD && primaryDist<=FACE_ANCHOR_MAX;
  return {ok,dist:best,primaryDist,reason:ok?'match':(best<=FACE_MATCH_THRESHOLD?'anchor':'far')};
}
/* بيرجّع بروفايل جديد فيه بصمة مضافة، أو null لو مفيش داعي/مش آمن نضيف. */
function faceAdaptProfile(profile,samples,match,nowMs){
  if(!profile||!match||!match.ok||!(match.dist<=FACE_ADAPT_MAX)) return null;
  const list=(samples||[]).filter(x=>Array.isArray(x)&&x.length===128);
  if(list.length<3) return null;
  const cand=avgFaceDescriptors(pickStableDescriptors(list,FACE_OUTLIER_MAX));
  const tpl=faceProfileTemplates(profile);
  if(!cand||!tpl.length) return null;
  if(faceDistance(tpl[0],cand)>FACE_ADAPT_ANCHOR) return null;                 // بعيدة عن بصمة التسجيل = ماتتضافش
  if(tpl.some(t=>faceDistance(t,cand)<FACE_ADAPT_NOVELTY)) return null;        // شبه بصمة موجودة = مفيش جديد
  const autos=(Array.isArray(profile.templates)?profile.templates:[]).filter(t=>t&&Array.isArray(t.d)&&t.d.length===128);
  const lastAt=autos.reduce((m,t)=>Math.max(m,Number(t.at)||0),0);
  if(Number(nowMs)-lastAt<FACE_ADAPT_COOLDOWN_MS) return null;                  // بصمة واحدة في اليوم بالكتير
  const next=autos.concat([{d:cand,at:Number(nowMs),kind:'auto'}]).sort((a,b)=>(Number(a.at)||0)-(Number(b.at)||0)).slice(-FACE_AUTO_TEMPLATES);
  return Object.assign({},profile,{v:3,templates:next,templatesUpdatedAt:Number(nowMs)});
}
function faceQualityIssue(q){
  if(!q) return '';
  if(Number.isFinite(q.luma)&&q.luma<48) return 'dark';
  if(Number.isFinite(q.luma)&&q.luma>235) return 'bright';
  if(q.frameW>0&&Number.isFinite(q.boxW)){ const r=q.boxW/q.frameW; if(r<0.20) return 'far'; if(r>0.85) return 'close'; }
  return '';
}
const FACE_QUALITY_AR={dark:'الإضاءة ضعيفة — قرّب من نور أو لفّ ناحية الضوء.',bright:'النور قوي أوي على وشك — غيّر مكانك شوية.',far:'قرّب من الكاميرا.',close:'ابعد شوية عن الكاميرا.'};
function faceFrameQuality(video,r){
  try{
    const b=r.detection.box, c=faceFrameQuality._c||(faceFrameQuality._c=document.createElement('canvas'));
    c.width=32; c.height=32; const g=c.getContext('2d',{willReadFrequently:true});
    g.drawImage(video,b.x,b.y,b.width,b.height,0,0,32,32);
    const d=g.getImageData(0,0,32,32).data; let sum=0;
    for(let i=0;i<d.length;i+=4) sum+=0.299*d[i]+0.587*d[i+1]+0.114*d[i+2];
    return {luma:sum/(d.length/4),boxW:b.width,frameW:video.videoWidth||0};
  }catch(_e){ return null; }
}
function faceStatsNext(prev,entry){
  prev=prev||{}; const recent=(Array.isArray(prev.recent)?prev.recent:[]).concat([entry]).slice(-20);
  return {n:(Number(prev.n)||0)+1,ok:(Number(prev.ok)||0)+(entry.ok?1:0),fail:(Number(prev.fail)||0)+(entry.ok?0:1),lastAt:entry.at,recent};
}
function faceLogAttempt(emp,info){
  try{
    const r3=(v)=>Number.isFinite(v)?Math.round(v*1000)/1000:null;
    const entry={at:Date.now(),ok:!!info.ok,d:r3(info.dist),p:r3(info.primaryDist),r:String(info.reason||''),q:String(info.issue||''),t:Number(info.templates)||0};
    const next=faceStatsNext(emp.faceStats,entry); emp.faceStats=next;
    updateDoc(doc(db,'sales_employees',emp.id),{faceStats:next}).catch(()=>{});
  }catch(_e){}
}
window.faceProfileTemplates=faceProfileTemplates; window.faceMatchProfile=faceMatchProfile; window.faceAdaptProfile=faceAdaptProfile;
window.faceQualityIssue=faceQualityIssue; window.faceStatsNext=faceStatsNext;
async function enrollOrVerifyFace(emp,video){
  await ensureFaceAuthModels();
  const live=await runActiveLiveness(video); if(!live) throw new Error('liveness');
  if(!faceHasProfile(emp)){
    await enrollFaceProfile(emp,video);
    return true;
  }
  $('#attPhotoStatus').textContent='بنتأكد من الوجه…';
  /* v610: التحقق بأحسن لقطة من عدة لقطات بدل لقطة واحدة. اللقطة الواحدة كانت
     بتتاخد بعد حركة الـliveness على طول، فأي رمشة/لفة بتطلّع "غير مطابق". */
  const samples=[]; let tries=0; const issues={};
  while(samples.length<FACE_VERIFY_FRAMES && tries<18 && pendingPhotoAction){
    tries++;
    const r=await faceFrame(video).catch(()=>null);
    if(r){
      // v653: مشكلة الصورة بتتقال للموظفة وبتتسجل، بس مابتمنعش اللقطة السليمة تدخل المقارنة.
      const q=faceQualityIssue(faceFrameQuality(video,r));
      if(q){ issues[q]=(issues[q]||0)+1; $('#attPhotoStatus').textContent=FACE_QUALITY_AR[q]; }
      if(r.descriptor && faceSampleUsable(r)) samples.push(Array.from(r.descriptor));
    }
    await new Promise(x=>setTimeout(x,90));
  }
  const topIssue=Object.keys(issues).sort((a,b)=>issues[b]-issues[a])[0]||'';
  if(!samples.length){ faceLogAttempt(emp,{ok:false,reason:'face-not-found',issue:topIssue}); const e0=new Error('face-not-found'); e0.issue=topIssue; throw e0; }
  const m=faceMatchProfile(emp.faceProfile,samples);
  faceLogAttempt(emp,{ok:m.ok,dist:m.dist,primaryDist:m.primaryDist,reason:m.reason,issue:topIssue,templates:faceProfileTemplates(emp.faceProfile).length});
  if(!m.ok){ const e=new Error('face-mismatch'); e.distance=m.dist; e.issue=topIssue; throw e; }
  // مطابقة قوية + لقطة فيها جديد = بصمة مضافة (best-effort؛ فشل الحفظ مايوقّفش الحضور)
  try{
    const next=faceAdaptProfile(emp.faceProfile,samples,m,Date.now());
    if(next){ await updateDoc(doc(db,'sales_employees',emp.id),{faceProfile:next}); emp.faceProfile=next; }
  }catch(_e){}
  $('#attPhotoStatus').textContent='الوجه مطابق ✅'; return true;
}

/* 🧑‍💼 v610 — تسجيل الوجه من لوحة المالك في أي وقت، من غير حضور ولا انصراف.
   ده اللي بيخلي وضع "يدوي" عملي: مفيش أي طلب وجه على الموظف وقت الشغل،
   والمالك بيسجّلهم بنفسه في وقت هادي وإضاءة كويسة — وهي نفس الظروف اللي
   بتخلّي البروفايل نضيف والمطابقة بعدها تعدّي من أول مرة. */
window.openFaceEnrollDialog = async function(empId){
  const emp=(window.allEmployees||[]).find(e=>String(e.id)===String(empId))
    ||(window.employees||[]).find(e=>String(e.id)===String(empId));
  if(!emp){ alert('اختار موظف الأول'); return; }
  const old=document.getElementById('faceEnrollOv'); if(old) old.remove();
  let live=true, stream=null;
  const ov=document.createElement('div');
  ov.id='faceEnrollOv';
  ov.style.cssText='position:fixed; inset:0; background:rgba(0,0,0,.9); z-index:14000; display:flex; align-items:center; justify-content:center; padding:16px;';
  ov.innerHTML='<div style="background:var(--card,#1d1d27); border-radius:16px; padding:14px; max-width:400px; width:100%; text-align:center;">'
    +'<div style="font-weight:800; margin-bottom:8px;">📸 تسجيل وش '+(emp.name||'')+'</div>'
    +'<video id="faceEnrollVideo" autoplay playsinline muted style="width:100%; border-radius:12px; background:#000;"></video>'
    +'<div id="faceEnrollStatus" style="font-size:12.5px; color:var(--sub,#9aa); margin:9px 0; min-height:18px;">بيفتح الكاميرا…</div>'
    +'<button id="faceEnrollClose" class="backBtn" style="width:100%; padding:11px; border-radius:10px;">إغلاق</button></div>';
  document.body.appendChild(ov);
  const st=(t)=>{ const el=document.getElementById('faceEnrollStatus'); if(el) el.textContent=t; };
  const stop=()=>{ live=false; try{ if(stream) stream.getTracks().forEach(t=>t.stop()); }catch(_e){} ov.remove(); };
  ov.querySelector('#faceEnrollClose').onclick=stop;
  try{
    stream=await navigator.mediaDevices.getUserMedia({ video:{ facingMode:'user' } });
    const video=ov.querySelector('#faceEnrollVideo');
    video.srcObject=stream; await video.play();
    const ok=await runActiveLiveness(video, st, ()=>live);
    if(!ok){ st('مقدرتش أتأكد إنه شخص حقيقي — قرّب وجرّب تاني.'); return; }
    if(!live) return;
    await enrollFaceProfile(emp, video, { status:st, alive:()=>live });
    st('تم تسجيل وش '+(emp.name||'')+' ✅ — يقدر يسجل حضور وانصراف عادي دلوقتي.');
    if(typeof renderFaceAttendanceSettings==='function'){ try{ renderFaceAttendanceSettings(); }catch(_e){} }
    setTimeout(stop,2200);
  }catch(err){
    st(err && err.message==='enrollment'
      ? 'اللقطات مش واضحة كفاية — إضاءة أحسن، وش قدام الكاميرا، وبُق مقفول.'
      : 'تعذر تسجيل الوجه ('+((err&&err.name)||'')+')');
    console.warn('face enroll', err);
  }
};

/* 🔔 v666 (طلب المالك 24-12): اللي نسي يسجّل انصراف آخر شيفت بيطلعله تنبيه بعد ما يسجّل حضوره اللي بعده.
   آخر شيفت بس — فبيظهر مرة واحدة، ولو بعدها سجّل عادي مبيظهرش. تذكير من غير أي أرقام فلوس/رصيد (الموظف مبيشوفهاش). */
function forgottenPrevShift(empId, beforeTs){
  const prev = (allShifts||[]).filter(s=> s && s.employeeId===empId && !s.voided && Number(s.clockInTs) < beforeTs)
    .sort((a,b)=> b.clockInTs - a.clockInTs)[0];
  return prev && prev.forgotClockOut === true ? prev : null;
}
function showForgotClockOutNotice(emp, shift){
  document.getElementById('forgotOutNotice')?.remove();
  const day = new Date(shift.clockInTs).toLocaleDateString('ar-EG', { timeZone:'Africa/Cairo', weekday:'long', day:'numeric', month:'long' });
  const box = document.createElement('div');
  box.id = 'forgotOutNotice'; box.setAttribute('role','alertdialog');
  box.innerHTML = `<style>#forgotOutNotice{position:fixed;inset:0;z-index:9990;display:flex;align-items:center;justify-content:center;padding:20px;background:rgba(8,9,12,.72)}
    #forgotOutNotice .fo-card{width:100%;max-width:360px;background:#fff;color:#1B1F24;border-radius:22px;padding:24px 20px;text-align:center;direction:rtl}
    #forgotOutNotice .fo-ico{font-size:44px;line-height:1.2}#forgotOutNotice .fo-t{font-size:20px;font-weight:900;margin:8px 0}
    #forgotOutNotice .fo-m{font-size:16px;line-height:1.8}#forgotOutNotice button{width:100%;min-height:52px;margin-top:18px;border:0;border-radius:14px;background:#0E6655;color:#fff;font:inherit;font-size:17px;font-weight:800;cursor:pointer}</style>
    <div class="fo-card"><div class="fo-ico">⏰</div><div class="fo-t"></div><div class="fo-m"></div><button type="button">تمام، مش هنسى</button></div>`;
  box.querySelector('.fo-t').textContent = (String(emp.name||'').trim().split(/\s+/)[0] || '') + '، الانصراف ما اتسجلش';
  box.querySelector('.fo-m').textContent = `يوم ${day} ما سجلتش انصراف. من فضلك سجّل انصرافك النهاردة قبل ما تمشي.`;
  box.querySelector('button').addEventListener('click', ()=> box.remove());
  document.body.appendChild(box);
}

async function clockIn(empId, photoDataUri){
  const emp = window.employees.find(e=> e.id === empId);
  if(!emp) return;
  if(getOpenShift(empId)){
    showAttendanceSync('الحضور مسجّل بالفعل — لن يتم إنشاء تسجيل مكرر.', 'success');
    return;
  }
  const dateKey = todayStr();
  const blockReason=clockInBlockReason(emp,dateKey);
  if(blockReason==='leave'){ showAttendanceSync('الموظف في إجازة معتمدة اليوم — لازم المالك يفعّل «السماح بالعمل اليوم» من الإدارة.', 'error'); return; }
  if(blockReason==='second-shift'){ showAttendanceSync('تم تسجيل انصراف نهائي اليوم — حضور جديد يحتاج فتح يوم جديد من المالك.', 'error'); return; }
  const clockInTs = fixedAttendanceTs('clock-in', empId, dateKey);
  // 🕒 التأخير من بداية شيفت الموظف (complianceCfg) + سماح الأدمن
  let lateMinutes = 0, latePenalized = false;
  // 🕒 بنبعت مستند الموظف نفسه — عشان الميعاد الفردي يغلب بداية الشيفت
  //    (الفولباك القديم اتشال: كان بيشتغل بس لو الموظف مالوش شيفت أصلًا)
  const lateInfo = computeLate(new Date(clockInTs), emp, complianceCfg);
  const shiftChoice = resolveAttendanceShift(new Date(clockInTs),emp,complianceCfg);
  lateMinutes = lateInfo.lateMin;
  latePenalized = lateInfo.penalized;
  const shiftId = attendanceDocId('shift', empId, dateKey+'_'+clockInTs);
  const optimisticShift = {
    id:shiftId, employeeId:empId, employeeName:emp.name, branch:window.currentBranch,
    clockInTs, clockOutTs:null,
    scheduledStartTime:shiftChoice.start || null, scheduledEndTime:shiftChoice.end || null,
    attendanceShiftKey:shiftChoice.key || null, attendanceShiftLabel:shiftChoice.label || null,
    attendanceShiftMode:shiftChoice.mode,
    lateMinutes, latePenalized, clockInPhoto:photoDataUri || null
  };
  // ⏳ التأخير وشيفته عملية مالية واحدة؛ retry لن يكرر رصيد الوقت.
  // 🏦 v640: في نظام رصيد الوقت مفيش بند تأخير — الدقايق بتتحسب على الشيفت نفسه وبتتعوّض بالقعدة
  const lateHours = (latePenalized && !isSetupShift(emp) && !(typeof _bankOn==='function'?_bankOn:()=>false)(clockInTs))
    ? lateHoursFrom(lateMinutes, window.timeCfg || timeCfgDefaults) : 0;
  const creditId = attendanceDocId('late', empId, shiftId);
  const credit = lateHours > 0 ? {
    id:creditId, employeeId:empId, employeeName:emp.name, branch:window.currentBranch,
    type:'late', hours:lateHours, date:dateKey, note:`تأخير ${lateMinutes} دقيقة`,
    ts:clockInTs, sourceShiftId:shiftId
  } : null;
  const mutationKey = 'clock-in:'+shiftId;
  const cleanShift={...optimisticShift}; delete cleanShift.id;
  const clockInOps=[{mode:'set',collection:'sales_shifts',id:shiftId,data:cleanShift,merge:true}];
  if(credit){const clean={...credit};delete clean.id;clockInOps.push({mode:'set',collection:'sales_time_credit',id:creditId,data:clean,merge:true});}
  const _forgot = forgottenPrevShift(empId, clockInTs);
  if(_forgot) setTimeout(()=>{ try{ if(allShifts.some(s=> s.id===shiftId)) showForgotClockOutNotice(emp, _forgot); }catch(_e){} }, 700);
  return queueAttendanceMutation({
    key:mutationKey,
    durableOps:clockInOps,
    durableRows:[{kind:'shifts',row:optimisticShift}].concat(credit?[{kind:'credits',row:credit}]:[]),
    optimistic:()=>{
      const undoShift = optimisticAttendanceRow('shifts', optimisticShift, mutationKey);
      const undoCredit = credit ? optimisticAttendanceRow('credits', credit, mutationKey) : function(){};
      const undo=()=>{ undoCredit(); undoShift(); };
      undo.confirm=()=>{ if(undoCredit.confirm)undoCredit.confirm(); if(undoShift.confirm)undoShift.confirm(); };
      return undo;
    },
    commit:()=>{
      const batch = writeBatch(db);
      const shiftRef = doc(db,'sales_shifts',shiftId);
      batch.set(shiftRef, cleanShift, {merge:true});
      if(credit){ const cleanCredit={...credit}; delete cleanCredit.id; batch.set(doc(db,'sales_time_credit',creditId), cleanCredit, {merge:true}); }
      return batch.commit();
    },
    onCommitted:()=>{
      clearFixedAttendanceTs('clock-in',empId,dateKey);
      if(emp.niqabAttendance===true) markNiqabWelcomeClockInDone(emp);
    },
    savingText:'تم تسجيل الحضور على الجهاز — جاري المزامنة…',
    successText:'تم تسجيل الحضور والمزامنة ✅',
    errorText:'تعذر تسجيل الحضور'
  });
}

async function clockOut(empId, photoDataUri){
  const shift = getOpenShift(empId);
  if(!shift) return;
  const emp = window.employees.find(e=> e.id === empId);
  const shiftDay = caiDayKey(shift.clockInTs);
  let now = fixedAttendanceTs('clock-out-'+shift.id, empId, shiftDay);
  // الشيفت الذي اختير لحظة الحضور هو مصدر الحقيقة للانصراف؛ إعداد
  // الموظف العام قد يظل صباحيًا رغم أن يومه الحالي اختير مسائيًا.
  // v633: نهاية الشيفت من نفس مصدر بدايته — لو الصورة اللحظية فيها بداية بس، النهاية من تعريف
  //    نفس الشيفت (attendanceShiftKey) مش من معاد الموظفة الحالي (ممكن يكون اتغيّر أو مكتوب غلط)
  const _snapDef = (complianceCfg.shifts || {})[shift.attendanceShiftKey] || {};
  const shiftEmp = shift.scheduledStartTime ? { ...(emp||{}),
    scheduledStartTime:shift.scheduledStartTime,
    scheduledEndTime:shift.scheduledEndTime || _snapDef.end || (emp&&emp.scheduledEndTime) } : emp;

  // Overtime is based on actual shift duration exceeding the standard 8h15m
  // (495 minutes) — not on a fixed clock-out time. This naturally accounts
  // for lateness: if the employee arrived late, they simply need to work
  // past 8h15m of ACTUAL time before it counts as overtime, regardless of
  // what time of day their shift started or ends.
  /* ⏱️ الأوفرتايم بيتسجّل بس **مش بيتدفع تلقائي** (قرار المالك).
     ------------------------------------------------------------
     الباج اللي ده بيقفله: الحساب كان (المدة − 8:15) من غير أي سقف.
     موظفة نسيت الانصراف وسجّلته تاني يوم → 1440 − 495 = 945 دقيقة
     = ~15.75 ساعة أوفرتايم **مدفوعة** من غير ما حد يوافق.
     دلوقتي: الرقم بيتسجّل زي ما هو للمراجعة، والمرتب مبياخدش منه
     غير الدقايق اللي المالك يعتمدها من لوحة "أوفرتايم مستني موافقتك". */
  const STANDARD_SHIFT_MINUTES = (typeof empStdShiftMin === 'function') ? empStdShiftMin(emp) : (8*60 + 15); // 495 (أو شيفت خاص: ساعاته + 15 د)
  const cfg = window.timeCfg || timeCfgDefaults;
  const maxShiftMin = (Number(cfg.maxShiftHours) || 14) * 60;
  // 🚨 شيفت أطول من المعقول = نسيان انصراف، مش شغل
  const forgotten = Math.round((now - shift.clockInTs)/60000) > maxShiftMin;
  // 🏦 v640: الشيفت المنسي بيتقفل على ميعاد نهاية شيفته (أو آخر فاتورة الموظف + 15 د) — مش على وقت ما افتكر
  const _bank = (typeof _bankOn==='function'?_bankOn:()=>false)(shift.clockInTs);
  let _bankFix = null;
  if(_bank && forgotten){
    const _endTs = expectedShiftEndTs(shift, shiftEmp, complianceCfg);
    _bankFix = TimeBank.forgottenFix(shift, _endTs, bankLastSaleTs(empId, shift.clockInTs, now), cfg);
    if(_bankFix) now = _bankFix.clockOutTs;
  }
  const totalMin = Math.round((now - shift.clockInTs)/60000);
  const overtimeMinutes = (_bank && forgotten) ? 0 : Math.max(0, totalMin - STANDARD_SHIFT_MINUTES);

  // 🚪 انصراف بدري: بالطابع الزمني لنهاية الشيفت (مش بساعة اليوم)
  let earlyInfo = { earlyMin: 0, hours: 0 };
  const shiftDef = complianceCfg.shifts[shiftEmp && shiftEmp.shift];
  const shiftEnd = (shiftEmp && shiftEmp.scheduledEndTime) || (shiftDef && shiftDef.end);
  const endTs = expectedShiftEndTs(shift, shiftEmp, complianceCfg);
  // ⛔ الشيفت المنسي مبياخدش خصم انصراف بدري خالص — هي اتأخرت مش مشيت بدري
  // 🚪 الخصم بقى على النقص في الساعات مش على ساعة الخروج (شوف earlyLeaveFromWorked)
  const _reqMin = scheduledShiftMinutes(shiftEmp, complianceCfg, caiDayKey(shift.clockInTs));
  if(!forgotten && !_bank) earlyInfo = earlyLeaveFromWorked(totalMin, _reqMin, Number(shift.lateMinutes)||0, cfg);

  /* ⏰➕ v629 — الشغل الزيادة يسد التأخير الأول: بنعدّل بند التأخير بتاع الشيفت ده بس،
     ولو لقيناه في الذاكرة ومش معذور (عشان منعملش مستند ناقص لو مش موجود). الانصراف المنسي
     مبيعوّضش حاجة — ده مش شغل. */
  let lateFix = null;
  const _lateId = attendanceDocId('late', empId, shift.id);
  const _lateRow = (window.allTimeCredit||[]).find(x=>x && String(x.id)===_lateId);   // window = نفس نسخة الموديول (setAttendanceRows)
  if(!forgotten && !_bank && _lateRow && !_lateRow.excused && (Number(shift.lateMinutes)||0) > 0){
    const comp = lateCompensation(totalMin, _reqMin, Number(shift.lateMinutes)||0, cfg);
    const curH = Number(_lateRow.hours)||0;
    if(comp.coveredMin > 0 && comp.hours < curH){
      const orig = _lateRow.originalHours != null ? _lateRow.originalHours : curH;
      lateFix = comp.hours > 0
        ? { hours:comp.hours, originalHours:orig, compensatedMin:comp.coveredMin,
            note:`تأخير ${shift.lateMinutes} دقيقة · عوّضت ${comp.coveredMin} دقيقة بالقعدة بعد معادها` }
        : { hours:0, originalHours:orig, compensatedMin:comp.coveredMin, excused:true,
            excuseReason:'عوّضت التأخير (قعدت بعد معادها)', excusedAt:now };
    }
  }

  const _otProbe = { clockInTs:shift.clockInTs, clockOutTs:now, shiftMinutes:totalMin, stdShiftMin: STANDARD_SHIFT_MINUTES,
      overtimeMinutes, forgotClockOut:forgotten || false, otRequiresApproval:true,
      overtimeDecision:overtimeMinutes > 0 ? 'pending' : 'none' };
  const _otInfo = overtimeReviewInfo(_otProbe, cfg);
  const _otAuto = overtimeMinutes > 0 && !_otInfo.needsReview;
  const patch = {
      clockOutTs: now, overtimeMinutes, stdShiftMin: STANDARD_SHIFT_MINUTES, clockOutPhoto: photoDataUri || null,
      earlyMin: earlyInfo.earlyMin, earlyHours: earlyInfo.hours,
      otRequiresApproval: true,
      overtimeApprovedMin: _otAuto ? overtimeMinutes : 0,
      overtimeDecision: overtimeMinutes > 0 ? (_otAuto ? 'approved' : 'pending') : 'none',
      overtimeAutoApproved: _otAuto,
      shiftMinutes: totalMin,
      forgotClockOut: forgotten || false,
      needsClockOutReview: (forgotten && !_bankFix) || false
  };
  if(_bank && !_bankFix){ patch.overtimeApprovedMin = overtimeMinutes; patch.overtimeDecision = overtimeMinutes > 0 ? 'approved' : 'none'; patch.overtimeAutoApproved = overtimeMinutes > 0; }   // 🏦 الأوفرتايم بيتحسب من الرصيد — مفيش موافقات
  if(_bankFix){ patch.bankAutoEnd = true; patch.bankAutoReason = _bankFix.reason; patch.bankAutoAt = Date.now(); patch.overtimeApprovedMin = 0; patch.overtimeDecision = 'none'; patch.overtimeAutoApproved = false; }
  const creditId = attendanceDocId('early', empId, shift.id);
  const credit = earlyInfo.hours > 0 ? {
    id:creditId, employeeId:empId, employeeName:(emp&&emp.name)||'', branch:window.currentBranch,
    type:'early', hours:earlyInfo.hours, date:shiftDay,
    note:`ناقص ${earlyInfo.earlyMin} دقيقة عن مدة شيفته`, ts:now, sourceShiftId:shift.id
  } : null;
  const h=Math.floor(totalMin/60), m=totalMin%60;
  let successText=`تم تسجيل الانصراف — مدة الشيفت ${h} س ${m} د ✅`;
  if(_bankFix) successText = `الشيفت كان مفتوح من غير انصراف — اتقفل على ${_bankFix.reason==='last_sale' ? 'آخر فاتورة ليك' : 'ميعاد نهاية شيفتك'} (${h} س ${m} د) ✅`;
  // 🙈 v650: رصيد الوقت مبيظهرش للموظف في رسالة الانصراف كمان (قرار المالك 11-10)
  if(earlyInfo.hours>0) successText += ` · نقص ${earlyInfo.earlyMin} دقيقة`;
  if(lateFix) successText += lateFix.excused ? ' · التأخير اتعوّض بالكامل' : ` · التأخير اتعوّض ${lateFix.compensatedMin} دقيقة`;
  if(overtimeMinutes>0) successText += _otAuto ? ' · الإضافي اتعتمد تلقائيًا' : ' · الإضافي محتاج مراجعة الإدارة';
  const mutationKey='clock-out:'+shift.id;
  const clockOutOps=[{mode:'update',collection:'sales_shifts',id:shift.id,data:patch}];
  if(credit){const clean={...credit};delete clean.id;clockOutOps.push({mode:'set',collection:'sales_time_credit',id:creditId,data:clean,merge:true});}
  // v629: تعديل بند التأخير في نفس العملية (الانصراف + التعويض يا يتسجلوا مع بعض يا لأ)
  if(lateFix) clockOutOps.push({mode:'update',collection:'sales_time_credit',id:_lateId,data:lateFix});
  const lateRowAfter = lateFix ? { ..._lateRow, ...lateFix, id:_lateId } : null;
  return queueAttendanceMutation({
    key:mutationKey,
    durableOps:clockOutOps,
    durableRows:[{kind:'shifts',row:{...shift,...patch,id:shift.id}}].concat(credit?[{kind:'credits',row:credit}]:[]).concat(lateRowAfter?[{kind:'credits',row:lateRowAfter}]:[]),
    optimistic:()=>{
      const undoShift=optimisticAttendanceRow('shifts',{...shift,...patch,id:shift.id},mutationKey);
      const undoCredit=credit?optimisticAttendanceRow('credits',credit,mutationKey):function(){};
      const undoLate=lateRowAfter?optimisticAttendanceRow('credits',lateRowAfter,mutationKey):function(){};
      const undo=()=>{undoLate();undoCredit();undoShift();};
      undo.confirm=()=>{if(undoLate.confirm)undoLate.confirm();if(undoCredit.confirm)undoCredit.confirm();if(undoShift.confirm)undoShift.confirm();};
      return undo;
    },
    commit:()=>{
      const batch = writeBatch(db);
      batch.update(doc(db,'sales_shifts',shift.id),patch);
      if(credit){const clean={...credit};delete clean.id;batch.set(doc(db,'sales_time_credit',creditId),clean,{merge:true});}
      if(lateFix) batch.update(doc(db,'sales_time_credit',_lateId),lateFix);
      return batch.commit();
    },
    savingText:'تم تسجيل الانصراف على الجهاز — جاري المزامنة…',
    successText,
    errorText:'تعذر تسجيل الانصراف'
  });
}

// ---------- ATTENDANCE PIN GATE ----------
let pendingAttAction = null; // {type:'in'|'out', empId}
let attPinBuffer = '';

function attActionLabel(type){
  if(type==='break-start') return 'اكتب كودك عشان تطلع بريك';
  if(type==='break-end')   return 'اكتب كودك عشان ترجع من البريك';
  if(type==='out')         return 'اكتب كودك عشان تسجل انصراف';
  return 'اكتب كودك عشان تسجل حضور';
}
// v502 — رسالة النقاب تفضل ظاهرة لحد أول تسجيل حضور ناجح فعلًا.
// بنستخدم field جديد بدل niqabWelcomeShownAt القديم لأن v501 كان ممكن
// يعتبر الرسالة "اتعرضت" قبل ما الحضور نفسه ينجح.
function niqabWelcomePending(emp, actionType){
  if(!emp || emp.niqabAttendance !== true || actionType !== 'in') return false;
  let localDone = false;
  try{ localDone = localStorage.getItem('echarpe_niqab_clockin_welcome_v502_'+emp.id) === '1'; }catch(_e){}
  return !emp.niqabWelcomeClockInAt && !localDone;
}
function niqabWelcomeText(emp){
  const first = String((emp && emp.name) || '').trim().split(/\s+/)[0] || '';
  return 'أهلاً يا ' + first + ' 🌷\n'
    + 'ظبطنا تسجيل الحضور علشان السيستم يتعرف عليكي بالنقاب عادي، من غير ما تحتاجي تكشفي وشك.\n'
    + 'اكتبي كودك وبصي للكاميرا عادي — والصورة هتتسجل للمراجعة زي باقي الفريق.';
}
async function markNiqabWelcomeClockInDone(emp){
  if(!emp || emp.niqabAttendance !== true || emp.niqabWelcomeClockInAt) return;
  const doneAt = Date.now();
  // نجاح الحضور حصل بالفعل؛ localStorage يمنع إعادة الرسالة على نفس الجهاز
  // حتى لو كتابة علامة الترحيب في Firestore تعطلت مؤقتًا.
  try{ localStorage.setItem('echarpe_niqab_clockin_welcome_v502_'+emp.id, '1'); }catch(_e){}
  emp.niqabWelcomeClockInAt = doneAt;
  try{ await updateDoc(doc(db,'sales_employees', emp.id), { niqabWelcomeClockInAt: doneAt }); }catch(_e){}
}
function promptAttPin(type, empId){
  const emp = window.employees.find(e=> e.id === empId);
  if(!emp) return;
  pendingAttAction = { type, empId };
  const welcomePending = niqabWelcomePending(emp, type);
  const actionText = welcomePending ? niqabWelcomeText(emp) : attActionLabel(type);
  $('#attPinAction').style.whiteSpace = welcomePending ? 'pre-line' : '';

  if(!emp.pin){
    // First time this employee is clocking in/out — let them set their own PIN.
    newPinBuffer = '';
    $('#attPinName').textContent = emp.name;
    $('#attPinAction').textContent = actionText;
    $('#attNewPinErrText').textContent = '';
    updateNewPinDots(false);
    $('#attPinKeypadArea').style.display = 'none';
    $('#attNoPinArea').style.display = 'block';
    $('#attPinOverlay').classList.add('show');
    return;
  }

  attPinBuffer = '';
  $('#attPinName').textContent = emp.name;
  $('#attPinAction').textContent = actionText;
  $('#attPinErrText').textContent = '';
  updateAttPinDots(false);
  $('#attPinKeypadArea').style.display = 'block';
  $('#attNoPinArea').style.display = 'none';
  $('#attPinOverlay').classList.add('show');
}

let newPinBuffer = '';
function updateNewPinDots(isErr){
  document.querySelectorAll('#attNewPinDots .pin-dot').forEach((d,i)=>{
    d.className = 'pin-dot' + (i < newPinBuffer.length ? (isErr?' err':' filled') : '');
  });
}
$('#attNewPinKeypad').addEventListener('click', async (e)=>{
  const btn = e.target.closest('button');
  if(!btn) return;
  if(btn.id === 'attNewPinCancel'){ closeAttPin(); return; }
  if(btn.id === 'attNewPinDel'){ newPinBuffer = newPinBuffer.slice(0,-1); updateNewPinDots(false); return; }
  const k = btn.dataset.k;
  if(k === undefined || newPinBuffer.length >= 4) return;
  newPinBuffer += k;
  updateNewPinDots(false);
  if(newPinBuffer.length === 4){
    const action = pendingAttAction;
    const empId = action.empId;
    try{
      const usedBy=activePinOwner(newPinBuffer,empId);
      if(usedBy){ updateNewPinDots(true); $('#attNewPinErrText').textContent='الكود مستخدم لموظف آخر — اختار كود مختلف'; setTimeout(()=>{newPinBuffer='';updateNewPinDots(false);},900); return; }
      await updateDoc(doc(db,'sales_employees', empId), { pin: newPinBuffer });
      closeAttPin();
      openAttPhoto(action);
    }catch(err){
      console.error('تعذر حفظ الكود', err);
      updateNewPinDots(true);
      $('#attNewPinErrText').textContent = 'حصل خطأ، حاول تاني';
      setTimeout(()=>{ newPinBuffer=''; updateNewPinDots(false); }, 800);
    }
  }
});

function updateAttPinDots(isErr){
  document.querySelectorAll('#attPinDots .pin-dot').forEach((d,i)=>{
    d.className = 'pin-dot' + (i < attPinBuffer.length ? (isErr?' err':' filled') : '');
  });
}
$('#attKeypad').addEventListener('click', (e)=>{
  const btn = e.target.closest('button');
  if(!btn) return;
  if(btn.id === 'attPinCancel'){ closeAttPin(); return; }
  if(btn.id === 'attPinDel'){ attPinBuffer = attPinBuffer.slice(0,-1); updateAttPinDots(false); return; }
  const k = btn.dataset.k;
  if(k === undefined || attPinBuffer.length >= 4) return;
  attPinBuffer += k;
  updateAttPinDots(false);
  if(attPinBuffer.length === 4) checkAttPin();
});

function closeAttPin(){
  $('#attPinOverlay').classList.remove('show');
  pendingAttAction = null;
  attPinBuffer = '';
  newPinBuffer = '';
}

async function checkAttPin(){
  const emp = window.employees.find(e=> e.id === pendingAttAction.empId);
  if(!emp) return;
  if(attPinBuffer === String(emp.pin)){
    const action = pendingAttAction;
    if(action && action.type==='in'){
      const reason=clockInBlockReason(emp,todayStr());
      if(reason){
        $('#attPinErrText').textContent=reason==='leave' ? 'إجازة معتمدة اليوم — المالك لازم يفعّل العمل اليوم' : 'انصرفت بالفعل اليوم — حضور جديد يحتاج فتح من المالك';
        attPinBuffer=''; updateAttPinDots(true); setTimeout(()=>updateAttPinDots(false),700); return;
      }
    }
    closeAttPin();
    openAttPhoto(action);
  } else {
    updateAttPinDots(true);
    $('#attPinErrText').textContent = 'الكود غلط';
    setTimeout(()=>{ attPinBuffer=''; updateAttPinDots(false); }, 500);
  }
}

// ---------- PERSONAL DAY HUB ----------
function openDayHub(empId){
  taskSubmitEmpId = empId;
  renderDayHub(empId);
  $('#dayHubOverlay').classList.add('show');
}
function closeDayHub(){
  $('#dayHubOverlay').classList.remove('show');
  pendingTaskPhoto = null;
  taskSubmitEmpId = null;
}
$('#dh_closeBtn').addEventListener('click', closeDayHub);
$('#dh_xBtn').addEventListener('click', closeDayHub);
// (زر الانصراف اتشال من صفحة الموظف — الانصراف بقى من زر الحضور بس)
{ const _co = $('#dh_clockOutBtn'); if(_co) _co.addEventListener('click', ()=>{
  $('#dayHubOverlay').classList.remove('show');
  promptAttPin('out', taskSubmitEmpId);
}); }

function renderDayHub(empId){
  const emp = window.employees.find(e=> e.id === empId);
  if(!emp) return;   // بس لو الموظف نفسه مش موجود
  const shift = getOpenShift(empId);

  $('#dh_avatar').textContent = avatarOf(emp);
  // 📦 زرار طلب النواقص اللي جنب عنوان التاسك
  const shBtn = document.getElementById('dh_shortageBtn');
  if(shBtn) shBtn.onclick = ()=> window.reqShortage(emp.id);
  $('#dh_avatar').style.cursor = 'pointer';
  $('#dh_avatar').title = 'دوس عشان تغيّر شكلك';
  $('#dh_avatar').onclick = ()=> openAvatarPicker(emp.id);
  $('#dh_name').textContent = emp.name;
  // جزء الشيفت بيظهر بس لو الموظف مسجّل حضور دلوقتي
  if(shift){
    const lateTxt = shift.lateMinutes > 0 ? ` — متأخر ${shift.lateMinutes} دقيقة` : ' — في الميعاد ✅';
    const chosenTxt=shift.attendanceShiftMode==='auto' ? (' · '+(shift.attendanceShiftLabel||shift.attendanceShiftKey||'شيفت مرن')) : '';
    $('#dh_shiftInfo').textContent = 'دخل الشيفت الساعة ' + new Date(shift.clockInTs).toLocaleTimeString('ar-EG',{hour:'2-digit',minute:'2-digit'}) + chosenTxt + lateTxt;
    const elapsedMs = Date.now() - shift.clockInTs;
    $('#dh_shiftDuration').textContent = formatDuration(elapsedMs) + ' من 8 ساعات';
  }else{
    $('#dh_shiftInfo').textContent = 'مش مسجّل حضور دلوقتي';
    $('#dh_shiftDuration').textContent = '—';
  }

  // Task
  const task = getCurrentTask(empId);
  const sub = getTodaysSubmission(empId);
  $('#dh_taskDesc').textContent = task ? task.taskDescription : 'مفيش تاسك متحدد للأسبوع ده';
  $('#dh_photoInput').value = '';
  $('#dh_photoPreview').style.display = 'none';
  $('#dh_submitTaskBtn').style.display = 'none';
  pendingTaskPhoto = null;

  if(sub && sub.rejected){
    $('#dh_taskStatus').innerHTML = '<span class="taskStatusPill rejected">❌ اتعمل رفض — صور تاني</span>';
    $('#dh_fileBtnLabel').style.display = 'block';
    if(sub.photoURL){
      $('#dh_photoPreview').src = sub.photoURL;
      $('#dh_photoPreview').style.display = 'block';
    }
  } else if(sub){
    const pill = sub.confirmed
      ? '<span class="taskStatusPill confirmed">✅ اتأكد التنفيذ</span>'
      : '<span class="taskStatusPill pending">⏳ في انتظار تأكيد الأدمن</span>';
    $('#dh_taskStatus').innerHTML = pill;
    $('#dh_fileBtnLabel').style.display = 'none';
    if(sub.photoURL){
      $('#dh_photoPreview').src = sub.photoURL;
      $('#dh_photoPreview').style.display = 'block';
    }
  } else if(task){
    $('#dh_taskStatus').innerHTML = '<span class="taskStatusPill none">لسه متنفذش النهاردة</span>';
    $('#dh_fileBtnLabel').style.display = 'block';
  } else {
    $('#dh_taskStatus').innerHTML = '';
    $('#dh_fileBtnLabel').style.display = 'none';
  }

  // ⭐ v440 — نقاط الموظفة تتعرض كعدادات فترة، من غير مسح التاريخ من Firestore.
  // اليوم/الأسبوع/الشهر كل واحد يبدأ من صفر تلقائيًا مع بداية فترته.
  const pointTotals = employeePointPeriodTotals(empId, new Date());
  $('#dh_pointsToday').textContent = fmtPts(pointTotals.today);
  const _pw = $('#dh_pointsWeek'); if(_pw) _pw.textContent = fmtPts(pointTotals.week);
  const _pm = $('#dh_pointsMonth'); if(_pm) _pm.textContent = fmtPts(pointTotals.month);

  // Average customer rating linked to this employee (reusing the same
  // approximate time-based matching used in the performance-link report).
  $('#dh_avgRating').innerHTML = computeAvgRatingFor(empId);

  // Weekly / monthly progress
  // كل جزء محمي عشان لو واحد ضرب، الصفحة تفضل تفتح والباقي يشتغل
  try{ $('#dh_weeklyProgress').innerHTML = getPeriodProgressLabel(empId, 'week'); }catch(e){ console.warn('weekly', e); }
  try{ $('#dh_monthlyProgress').innerHTML = getPeriodProgressLabel(empId, 'month'); }catch(e){ console.warn('monthly', e); }
  try{ renderRewardScoreCard(empId); }catch(e){ console.warn('rewardCard', e); }
  try{ renderDayHubBreak(empId); }catch(e){ console.warn('break', e); }
  try{ renderDayHubLeave(empId); }catch(e){ console.warn('leave', e); }
  try{ renderRaceStatus(empId); }catch(e){ console.warn('race', e); }
}

// ☕ زر البريك في صفحة الموظف
function renderDayHubBreak(empId){
  const area = document.querySelector('#dh_breakArea'); if(!area) return;
  if(!isClockedIn(empId)){ area.innerHTML=''; return; }   // لازم يكون حاضر
  const brk = todaysBreak(empId);
  if(brk && !brk.endTs){
    // في بريك دلوقتي — عداد + زر رجوع
    const cfg = window.timeCfg || timeCfgDefaults;
    const elapsed = Math.round((Date.now()-brk.startTs)/60000);
    const left = Math.max(0, (cfg.breakMin||30) - elapsed);
    area.innerHTML = `<div style="background:linear-gradient(180deg,#2a2410,var(--panel)); border:1px solid var(--gold-dim); border-radius:13px; padding:14px; text-align:center;">
      <div style="font-size:14px; font-weight:800; color:var(--gold);">☕ في بريك دلوقتي</div>
      <div style="font-size:12px; color:var(--sub); margin:4px 0 12px;">${left>0 ? ('باقي '+left+' دقيقة تقريبًا') : 'المدة خلصت — ارجع بسرعة'}</div>
      <button class="btnPrimary" style="width:100%;" onclick="window.reqBreakEnd('${empId}')">🔙 رجعت من البريك</button>
    </div>`;
  } else if(brk && brk.endTs){
    // خلّص بريكه النهاردة
    area.innerHTML = `<div style="text-align:center; color:var(--sub); font-size:12px; padding:8px;">☕ خدت بريك النهاردة (${brk.durationMin||0} دقيقة)</div>`;
  } else {
    // متاح ياخد بريك
    area.innerHTML = `<button class="btnPrimary" style="width:100%; background:linear-gradient(180deg,#c9a227,#a5851c);" onclick="window.reqBreakStart('${empId}')">☕ أطلع بريك</button>`;
  }
}
// 📩 زر طلب إذن في صفحة الموظف
// 📣 وصف الطلب للبانر — بيوضح النوع والاتجاه واليوم
function leaveReqLabel(l){
  const sh = (k)=> k==='morning' ? '🌅 صباحي' : (k==='evening' ? '🌆 مسائي' : '');
  const t = l.type==='dayoff' ? 'إجازة يوم'
          : (l.type==='changeDayoff' ? 'تغيير يوم الإجازة'
          : 'تبديل شيفت' + (l.toShift ? ' ('+sh(l.fromShift)+' ← '+sh(l.toShift)+')' : ''));
  return t + (l.dateKey ? ' — ' + l.dateKey : '');
}
window.leaveReqLabel = leaveReqLabel;

// القرارات اللي الموظف لسه مشافهاش (متوافقة أو مرفوضة، ومن غير علامة "شافه")
function unseenDecisions(reqs, empId){
  return (reqs||[]).filter(l=>
    l && l.empId === empId &&
    (l.status === 'approved' || l.status === 'rejected') &&
    !l.seenByEmp
  ).sort((a,b)=> (b.decidedAt||0) - (a.decidedAt||0));
}
window.unseenDecisions = unseenDecisions;

window.ackLeaveDecision = function(id, empId){
  updateDoc(doc(db,'sales_leave_requests', id), { seenByEmp: true, seenAt: Date.now() })
    .catch(e=> console.warn('ack', e));
  // تحديث فوري محلي قبل ما الـ snapshot يرجع
  const l = (window.allLeaveReqs||[]).find(x=> x.id===id);
  if(l) l.seenByEmp = true;
  renderDayHubLeave(empId);
};

function renderDayHubLeave(empId){
  const area = document.querySelector('#dh_leaveArea'); if(!area) return;
  const mine = (window.allLeaveReqs||[]).filter(l=> l.empId===empId && l.status==='pending');
  const pendingTxt = mine.length ? `<div style="text-align:center; color:var(--sub); font-size:11.5px; margin-top:6px;">⏳ عندك ${mine.length} طلب مستني الموافقة</div>` : '';
  const myShort = (window.allShortages||[]).filter(x=> x.empId===empId && x.status==='open').length;
  const shortTxt = myShort ? `<div style="text-align:center; color:var(--sub); font-size:11.5px; margin-top:4px;">📦 عندك ${myShort} طلب نواقص مفتوح</div>` : '';
  // 📣 بانرات القرارات — بتفضل ظاهرة لحد ما يأكد إنه شافها
  const decisions = unseenDecisions(window.allLeaveReqs, empId);
  const banners = decisions.map(l=>{
    const ok = l.status === 'approved';
    return `<div style="background:${ok?'rgba(63,191,96,.13)':'rgba(224,121,107,.13)'};
        border:1.5px solid ${ok?'var(--good)':'var(--bad)'}; border-radius:12px; padding:11px 13px; margin-bottom:8px;">
      <div style="font-weight:800; font-size:13px; color:${ok?'var(--good)':'var(--bad)'};">
        ${ok?'✅ اتوافق على طلبك':'❌ اترفض طلبك'}</div>
      <div style="color:var(--ink); font-size:12.5px; margin:3px 0 8px;">${leaveReqLabel(l)}</div>
      <button onclick="window.ackLeaveDecision('${l.id}','${empId}')"
        style="width:100%; padding:9px; border:1px solid var(--line); border-radius:9px; background:var(--panel2);
               color:var(--sub); font-family:'Cairo'; font-weight:700; font-size:12px; cursor:pointer;">تمام، شفته 👍</button>
    </div>`;
  }).join('');
  // (زرار النواقص اتنقل فوق جنب عنوان التاسك — هنا بيفضل العداد بس لو فيه طلبات مفتوحة)
  area.innerHTML = banners + `<button class="cancelBtn" style="width:100%;" onclick="window.reqLeave('${empId}')">📩 طلب إذن / تغيير إجازة</button>${pendingTxt}${shortTxt}`;
}
// ===== 📦 طلب النواقص: الموظف يكتب الكود → الاسم من الكتالوج → التفاصيل =====
// بيتسجل في sales_shortages وبيوصل للمالك (وهيظهر في echarpe office بالاسم والفرع)
let _shState = { empId:'', empName:'', code:'', product:null, notFound:false, detail:'', qty:1, sending:false };
window.allShortages = [];
try{
  onSnapshot(collection(db,'sales_shortages'), (snap)=>{
    window.allShortages = snap.docs.map(d=> ({ id:d.id, ...d.data() }));
    if(typeof adminUnlocked !== 'undefined' && adminUnlocked){
      try{ window.renderShortagesList(); }catch(e){}
      try{ renderActionBar(); }catch(e){}
    }
  }, (e)=> console.warn('shortages', e && e.code));
}catch(e){}

// البحث في كتالوج الفرع بالباركود (مطابقة كاملة الأول، وبعدين احتواء)
function shortageLookup(inventory, code){
  const c = String(code||'').trim();
  if(!c) return null;
  const items = inventory || [];
  return items.find(p=> String(p.barcode||'') === c)
      || items.find(p=> String(p.barcode||'').includes(c) && c.length >= 3)
      || null;
}
window.shortageLookup = shortageLookup;

// كتالوج الأصناف بيتقرا عند فتح الشاشة (قراءة واحدة — مش snapshot دائم)
// ⚠️ المخزون مستند واحد للصنف لكل الفروع: الكمية في qtyByBranch[الفرع]
// (أو quantity القديمة)، والصنف ممكن يتحدد لفروع معينة في p.branches
let _shInventory = null;
function shBranchQty(p, br){
  if(p && p.qtyByBranch) return Number(p.qtyByBranch[br]) || 0;
  return Number(p && p.quantity) || 0;
}
window.shBranchQty = shBranchQty;
async function loadShortageInventory(){
  if(_shInventory) return _shInventory;
  const snap = await getDocs(collection(db,'pos_test_inventory'));
  const br = window.currentBranch;
  _shInventory = snap.docs
    .map(d=> ({ id:d.id, ...d.data() }))
    .filter(p=> !p.branches || p.branches.includes(br));   // أصناف فرعه بس (أو المتاحة للكل)
  return _shInventory;
}

window.reqShortage = function(empId){
  const emp = (window.employees||[]).find(e=> e.id===empId); if(!emp) return;
  _shState = { empId, empName: emp.name, code:'', product:null, notFound:false, detail:'', qty:1, sending:false };
  _shInventory = null;
  renderShortageReq();
  $('#dayHubOverlay').classList.remove('show');
  $('#leaveReqOverlay').classList.add('show');
  loadShortageInventory().catch(e=> console.warn('inv load', e));
};

function renderShortageReq(){
  const body = document.querySelector('#leaveReqBody'); if(!body) return;
  const st = _shState;
  const p = st.product;
  body.innerHTML = `
    <div style="text-align:center; margin-bottom:14px;">
      <div style="font-size:34px;">📦</div>
      <h3 style="margin:6px 0 2px;">طلب نواقص</h3>
      <p class="sub" style="font-size:12px;">اكتب كود المنتج (الباركود) والإدارة هتوفره</p>
    </div>
    <input id="shCode" inputmode="numeric" placeholder="كود المنتج / الباركود" value="${st.code}"
      oninput="window.shCodeInput(this.value)"
      style="width:100%; padding:13px; border-radius:11px; border:1.5px solid ${p ? 'var(--good)' : (st.notFound ? 'var(--bad)' : 'var(--line)')}; background:var(--panel2); color:var(--ink); font-family:'Cairo'; font-size:15px; text-align:center; letter-spacing:2px; margin-bottom:8px;">
    ${p ? `
      <div style="background:var(--gold-dim); border:1px solid var(--gold); border-radius:11px; padding:11px 13px; margin-bottom:10px;">
        <div style="font-weight:800; font-size:14px; color:var(--ink);">✅ ${p.name}</div>
        <div style="color:var(--sub); font-size:11.5px; margin-top:2px;">كود ${p.barcode} · المخزون الحالي في فرعك: ${shBranchQty(p, window.currentBranch)}</div>
      </div>
      <input id="shDetail" placeholder="التفاصيل: اللون / المقاس / الموديل المطلوب" value="${st.detail}"
        oninput="_shState.detail=this.value"
        style="width:100%; padding:12px; border-radius:11px; border:1px solid var(--line); background:var(--panel2); color:var(--ink); font-family:'Cairo'; margin-bottom:8px;">
      <div style="display:flex; align-items:center; gap:10px; margin-bottom:12px;">
        <span style="color:var(--sub); font-size:12.5px;">الكمية المطلوبة:</span>
        <button onclick="window.shQty(-1)" style="width:38px; height:38px; border-radius:10px; border:1px solid var(--line); background:var(--panel2); color:var(--ink); font-size:18px; cursor:pointer;">−</button>
        <b style="font-size:17px; min-width:26px; text-align:center;">${st.qty}</b>
        <button onclick="window.shQty(1)" style="width:38px; height:38px; border-radius:10px; border:1px solid var(--line); background:var(--panel2); color:var(--ink); font-size:18px; cursor:pointer;">+</button>
      </div>
      <button onclick="window.shSubmit()" ${st.sending?'disabled':''} style="width:100%; padding:14px; border:none; border-radius:12px; background:linear-gradient(180deg,var(--gold),#d9a838); color:#1b1400; font-family:'Cairo'; font-weight:800; font-size:14px; cursor:pointer; opacity:${st.sending?'.6':'1'};">${st.sending?'ثواني...':'📦 ابعت الطلب'}</button>
    ` : (st.notFound
        ? '<p style="text-align:center; color:var(--bad); font-size:12.5px;">الكود ده مش في كتالوج فرعك — راجعه أو اكتب التفاصيل لمشرفك</p>'
        : '<p style="text-align:center; color:var(--sub); font-size:12px;">اكتب الكود وهنجيب اسم المنتج</p>')}
    <button class="cancelBtn" style="width:100%; margin-top:10px;" onclick="closeLeaveReq()">إلغاء</button>`;
  const inp = document.getElementById('shCode');
  if(inp && !p){ inp.focus(); try{ inp.setSelectionRange(st.code.length, st.code.length); }catch(e){} }
}

window.shCodeInput = function(v){
  _shState.code = String(v||'').trim();
  _shState.product = null; _shState.notFound = false;
  if(_shState.code.length >= 3 && _shInventory){
    const p = shortageLookup(_shInventory, _shState.code);
    if(p) _shState.product = p;
    else if(_shState.code.length >= 4) _shState.notFound = true;
  }
  renderShortageReq();
};
window.shQty = function(d){ _shState.qty = Math.max(1, Math.min(99, _shState.qty + d)); renderShortageReq(); };
window.shSubmit = function(){
  const st = _shState;
  if(!st.product || st.sending) return;
  st.sending = true; renderShortageReq();
  addDoc(collection(db,'sales_shortages'), {
    empId: st.empId, empName: st.empName, branch: window.currentBranch,
    // 🔢 الكود = معرّف المستند في المنتجات، والحقل `barcode` مش دايمًا موجود.
    //    من غير الفولباك ده الطلب بيوصل للإدارة **من غير كود** ومش قابل للتنفيذ.
    barcode: String(st.product.barcode || st.product.id || ''), productName: st.product.name || '',
    detail: st.detail || '', qty: st.qty, currentStock: shBranchQty(st.product, window.currentBranch),
    status: 'open', ts: Date.now()
  }).then(()=>{
    closeLeaveReq();
    alert('اتبعت طلب النواقص للإدارة ✅');
  }).catch(e=>{
    const msg = String((e && e.message) || e);
    if((e && e.code === 'already-exists') || /already exists/i.test(msg)){
      closeLeaveReq(); alert('اتبعت طلب النواقص للإدارة ✅'); return;   // وصل فعلًا — النت قطع بعد الإرسال
    }
    st.sending = false; renderShortageReq(); alert('تعذر الإرسال: ' + msg);
  });
};

// 📦 لوحة النواقص في الأدمن
window.renderShortagesList = function(){
  const wrap = document.querySelector('#shortagesList'); if(!wrap) return;
  const open = (window.allShortages||[]).filter(x=> x.status==='open' && x.branch===window.currentBranch)
    .sort((a,b)=> b.ts - a.ts);
  if(!open.length){ wrap.innerHTML = '<p style="color:var(--sub); font-size:12px;">مفيش نواقص مطلوبة ✅</p>'; return; }
  wrap.innerHTML = open.map(x=> `
    <div style="background:var(--panel); border:1px solid var(--line); border-radius:12px; padding:12px 13px; margin-bottom:8px;">
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
        <div>
          <div style="font-weight:800; font-size:13.5px;">${x.productName || 'كود ' + x.barcode} <small style="color:var(--gold);">× ${x.qty}</small></div>
          <div style="color:var(--sub); font-size:11.5px; margin-top:3px;">
            ${x.detail ? x.detail + ' · ' : ''}كود ${x.barcode} · مخزون وقت الطلب: ${x.currentStock ?? '—'}
          </div>
          <div style="color:var(--sub); font-size:11px; margin-top:2px;">طلبها: ${x.empName} · ${new Date(x.ts).toLocaleDateString('ar-EG')}</div>
        </div>
        <button onclick="window.closeShortage('${x.id}')" style="padding:9px 14px; border:none; border-radius:10px; background:linear-gradient(180deg,#3fbf60,#1f9440); color:#fff; font-family:'Cairo'; font-weight:800; cursor:pointer; white-space:nowrap;">✅ اتجاب</button>
      </div>
    </div>`).join('');
};
window.closeShortage = async function(id){
  try{ await updateDoc(doc(db,'sales_shortages', id), { status:'done', doneAt: Date.now() }); }
  catch(e){ alert('تعذر الحفظ: ' + e.message); }
};

// 📩 حالة طلب الإذن (شاشة أنيقة بخريطة الإجازات)
let _lrState = { empId:'', type:'', dateKey:'', reason:'' };
window.reqLeave = function(empId){
  const emp = (window.employees||[]).find(e=> e.id===empId); if(!emp) return;
  _lrState = { empId, empName: emp.name, type:'', dateKey:'', reason:'' };
  $('#dayHubOverlay').classList.remove('show');
  renderLeaveReq();
  $('#leaveReqOverlay').classList.add('show');
};
window.closeLeaveReq = function(){ $('#leaveReqOverlay').classList.remove('show'); };

function _dayName(dow){ return ['الأحد','الاتنين','التلات','الأربع','الخميس','الجمعة','السبت'][dow]; }

// خريطة تغطية الأيام الجاية (14 يوم) — مين متاح وكام واحد
function _coverageMap(){
  const emps = (window.employees||[]).filter(e=> e.branch===window.currentBranch && e.active!==false);
  const approved = (window.allLeaveReqs||[]).filter(l=> l.status==='approved' && l.branch===window.currentBranch);
  const cfg = window.timeCfg || timeCfgDefaults;
  const minStaff = Number(cfg.minStaffPerDay) || 2;
  const days = [];
  const _tc = caiNow();                                // 🕒 القاهرة
  for(let i=0;i<14;i++){
    const d = new Date(caiDayStart(_tc.getFullYear(), _tc.getMonth()+1, _tc.getDate() + i));
    const _dc = cai(d);
    const dateKey = _fmtKey(_dc);
    const cov = window.coverageOnDate(emps, approved, dateKey);
    // مين آخد إجازة اليوم ده
    const offNames = [];
    emps.forEach(e=>{ if(String(e.dayOff)===String(_dc.getDay())) offNames.push(e.name+' (إجازته)'); });
    approved.forEach(l=>{ if(l.dateKey===dateKey){ const em=emps.find(x=>x.id===l.empId); if(em) offNames.push(em.name+' (إذن)'); } });
    days.push({ dateKey, dow:_dc.getDay(), dayNum:_dc.getDate(), available:cov.available, minStaff, offNames, isToday:i===0 });
  }
  return days;
}

function renderLeaveReq(){
  const body = document.querySelector('#leaveReqBody'); if(!body) return;
  const st = _lrState;
  const types = [
    { id:'dayoff', icon:'🌴', label:'إجازة يوم', desc:'عايز تاخد يوم أجازة' },
    { id:'changeDayoff', icon:'📅', label:'تغيير يوم الإجازة', desc:'تنقل إجازتك الأسبوعية' },
    { id:'shiftSwap', icon:'🔄', label:'تبديل شيفت', desc:'تغيّر شيفتك مؤقتًا' }
  ];

  // الخطوة 1: نوع الطلب
  if(!st.type){
    body.innerHTML = `
      <div style="text-align:center; margin-bottom:18px;">
        <div style="font-size:34px;">📩</div>
        <h3 style="margin:6px 0 2px;">طلب إذن</h3>
        <p class="sub" style="font-size:12px;">اختار نوع طلبك</p>
      </div>
      ${types.map(t=>`
        <button onclick="window.lrPickType('${t.id}')" style="width:100%; display:flex; align-items:center; gap:12px; text-align:right; background:var(--panel2); border:1px solid var(--line); border-radius:13px; padding:14px; margin-bottom:10px; cursor:pointer; font-family:'Cairo';">
          <span style="font-size:24px;">${t.icon}</span>
          <span style="flex:1;"><b style="font-size:14px; color:var(--ink); display:block;">${t.label}</b><small style="color:var(--sub); font-size:11.5px;">${t.desc}</small></span>
          <span style="color:var(--sub);">◀</span>
        </button>`).join('')}
      <button class="cancelBtn" style="width:100%; margin-top:6px;" onclick="closeLeaveReq()">إلغاء</button>`;
    return;
  }

  // الخطوة 2: اختيار اليوم من خريطة التغطية
  const tObj = types.find(t=> t.id===st.type);
  const map = _coverageMap();
  body.innerHTML = `
    <div style="display:flex; align-items:center; gap:8px; margin-bottom:6px;">
      <button onclick="window.lrBack()" style="border:1px solid var(--line); background:var(--panel2); color:var(--sub); border-radius:9px; width:34px; height:34px; cursor:pointer; font-family:'Cairo';">◀</button>
      <h3 style="margin:0;">${tObj.icon} ${tObj.label}</h3>
    </div>
    <p class="sub" style="font-size:12px; margin:0 0 12px;">اختار اليوm — الأخضر متاح، الأحمر الفرع محتاجك فيه</p>
    <div style="max-height:320px; overflow-y:auto; margin-bottom:12px;">
      ${map.map(d=>{
        const safe = d.available > d.minStaff;
        const tight = d.available === d.minStaff;
        const color = safe ? '#5ec88a' : (tight ? '#e0a020' : '#e0796b');
        const bg = st.dateKey===d.dateKey ? 'var(--gold-dim)' : 'var(--panel2)';
        const bar = d.offNames.length ? `<div style="font-size:10.5px; color:var(--sub); margin-top:3px;">${d.offNames.join(' · ')}</div>` : '';
        return `<button onclick="window.lrPickDate('${d.dateKey}')" style="width:100%; text-align:right; background:${bg}; border:1px solid ${st.dateKey===d.dateKey?'var(--gold)':'var(--line)'}; border-radius:11px; padding:11px 13px; margin-bottom:7px; cursor:pointer; font-family:'Cairo';">
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <span style="font-weight:800; font-size:13.5px; color:var(--ink);">${_dayName(d.dow)} ${d.dayNum} ${d.isToday?'<span style=\'color:var(--gold); font-size:10px;\'>(النهاردة)</span>':''}</span>
            <span style="display:flex; align-items:center; gap:5px; font-size:12px; font-weight:700; color:${color};">
              <span style="width:8px; height:8px; border-radius:99px; background:${color}; display:inline-block;"></span>
              ${d.available} في الفرع
            </span>
          </div>
          ${bar}
        </button>`;
      }).join('')}
    </div>
    ${st.dateKey && st.type==='shiftSwap' ? (()=>{
      // 🔄 اختيار الشيفت المطلوب — شيفته الحالي معلّم ومقفول، والعكسي مختار تلقائيًا
      const me = (window.employees||[]).find(e=> e.id===st.empId) || {};
      const cur = me.shift === 'evening' ? 'evening' : (me.shift === 'morning' ? 'morning' : '');
      if(cur && !st.toShift) st.toShift = cur === 'morning' ? 'evening' : 'morning';
      const opt = (key, icon, label)=>{
        const isCur = key === cur;
        const sel = st.toShift === key;
        return `<button ${isCur ? 'disabled' : `onclick="window.lrPickShift('${key}')"`}
          style="flex:1; padding:13px 8px; border-radius:12px; font-family:'Cairo'; font-weight:800; font-size:13px; cursor:${isCur?'not-allowed':'pointer'};
                 background:${sel ? 'var(--gold-dim)' : 'var(--panel2)'}; color:${isCur ? 'var(--sub)' : 'var(--ink)'};
                 border:1.5px solid ${sel ? 'var(--gold)' : 'var(--line)'}; opacity:${isCur ? '.5' : '1'};">
          ${icon} ${label}${isCur ? '<br><small style="font-weight:400; font-size:10px;">(شيفتك الحالي)</small>' : (sel ? ' ✓' : '')}
        </button>`;
      };
      return `<p class="sub" style="font-size:12px; margin:2px 0 8px;">عايز تتبدل لأنهي شيفت اليوم ده؟</p>
        <div style="display:flex; gap:10px; margin-bottom:12px;">
          ${opt('morning','🌅','صباحي')}
          ${opt('evening','🌆','مسائي')}
        </div>`;
    })() : ''}
    ${st.dateKey ? `
      <input id="lrReason" placeholder="السبب (اختياري)" value="${st.reason||''}" oninput="_lrState.reason=this.value"
        style="width:100%; padding:12px; border-radius:11px; border:1px solid var(--line); background:var(--panel2); color:var(--ink); font-family:'Cairo'; margin-bottom:10px;">
      <button onclick="window.lrSubmit()" style="width:100%; padding:14px; border:none; border-radius:12px; background:linear-gradient(180deg,var(--gold),#d9a838); color:#1b1400; font-family:'Cairo'; font-weight:800; font-size:14px; cursor:pointer;">📩 ابعت الطلب للإدارة</button>
    ` : '<p style="text-align:center; color:var(--sub); font-size:12px;">اختار يوم عشان تكمّل</p>'}`;
}

window.lrPickType = function(t){ _lrState.type = t; renderLeaveReq(); };
window.lrBack = function(){ _lrState.type=''; _lrState.dateKey=''; _lrState.toShift=''; renderLeaveReq(); };
window.lrPickDate = function(dk){ _lrState.dateKey = dk; renderLeaveReq(); };
window.lrPickShift = function(sh){ _lrState.toShift = sh; renderLeaveReq(); };
let _lrSending = false;
window.lrSubmit = function(){
  const st = _lrState;
  if(!st.type || !st.dateKey || _lrSending) return;
  if(st.type === 'shiftSwap' && !st.toShift){ alert('اختار الشيفت اللي عايز تتبدل ليه'); return; }
  _lrSending = true;
  const me = (window.employees||[]).find(e=> e.id===st.empId) || {};
  const done = ()=>{ _lrSending = false; closeLeaveReq(); alert('اتبعت طلبك للإدارة ✅ — هيتراجع قريب'); };
  window.fbAddDoc(window.fbCollection(window.db,'sales_leave_requests'), {
    empId: st.empId, empName: st.empName, branch: window.currentBranch,
    type: st.type, dateKey: st.dateKey, reason: st.reason||'', status:'pending', ts: Date.now(),
    ...(st.type === 'shiftSwap' ? { fromShift: me.shift || '', toShift: st.toShift } : {})
  }).then(done).catch(e=>{
    // ⚠️ "already exists" معناها إن الطلب وصل فعلًا والنت قطع قبل الرد،
    // فالـ SDK أعاد المحاولة بنفس الـ ID — دي نجاح مش فشل.
    const msg = String((e && e.message) || e);
    if((e && e.code === 'already-exists') || /already exists/i.test(msg)){ done(); return; }
    _lrSending = false;
    alert('تعذر إرسال الطلب: ' + msg);
  });
};

window.reqBreakStart = function(empId){
  $('#dayHubOverlay').classList.remove('show');
  promptAttPin('break-start', empId);
};
window.reqBreakEnd = function(empId){
  $('#dayHubOverlay').classList.remove('show');
  promptAttPin('break-end', empId);
};

// 🏆 كارت نتيجة المكافأة بـ3 عوامل (الشهر الحالي) — للموظف في صفحته
function renderRewardScoreCard(empId){
  const el = document.querySelector('#dh_rewardScore'); if(!el) return;
  const now = caiNow();                                // 🕒 القاهرة
  const mStart = caiDayStart(now.getFullYear(), now.getMonth()+1, 1);
  // مبيعات الشهر (نقاط البيع كبديل عن قيمة المبيعات) — نطبّعها على أعلى موظف
  const myPts = countsFor(empId, mStart);
  let maxPts = 1;
  (window.employees||[]).forEach(e=>{ const v = countsFor(e.id, mStart); if(v>maxPts) maxPts=v; });
  // التقييم (0..4 → 0..100)
  const avgR = computeAvgRatingInRange(empId, mStart, Date.now());
  const ratingPct = avgR!=null ? (avgR/4*100) : 0;
  // الالتزام: من رصيد الوقت الشهري (النظام الجديد)
  const mk = getMonthLabel();
  const cfg = window.timeCfg || timeCfgDefaults;
  const myHours = (window.allTimeCredit||[]).filter(x=> x.employeeId===empId && tcCounts(x) && String(x.date||'').startsWith(mk)).reduce((a,x)=> a+(Number(x.hours)||0),0);
  const commit = window.rewardEligibility(myHours, 'month', cfg).commitPct;
  const res = computeRewardScore({ commitmentPct: commit, salesValue: myPts, maxSalesValue: maxPts, ratingPct });
  const bar = (val, color)=>`<div style="flex:1; height:7px; background:var(--panel2); border-radius:99px; overflow:hidden;"><div style="width:${Math.max(2,val)}%; height:100%; background:${color};"></div></div>`;
  el.innerHTML = `
    <div style="background:linear-gradient(180deg,#2a2410,var(--panel)); border:1px solid var(--gold-dim); border-radius:14px; padding:14px;">
      <div style="text-align:center; font-size:30px; font-weight:900; color:var(--gold); line-height:1;">${res.score}<span style="font-size:14px; color:var(--sub);"> / 100</span></div>
      <div style="display:flex; align-items:center; gap:8px; margin-top:12px; font-size:11.5px;"><span style="width:58px;">🎯 التزام</span>${bar(commit,'#5ec88a')}<span style="width:34px; text-align:left;">${Math.round(commit)}%</span></div>
      <div style="display:flex; align-items:center; gap:8px; margin-top:7px; font-size:11.5px;"><span style="width:58px;">🛒 مبيعات</span>${bar(maxPts>0?myPts/maxPts*100:0,'#6aa9f0')}<span style="width:34px; text-align:left;">${myPts}</span></div>
      <div style="display:flex; align-items:center; gap:8px; margin-top:7px; font-size:11.5px;"><span style="width:58px;">⭐ تقييم</span>${bar(ratingPct,'#f2c14e')}<span style="width:34px; text-align:left;">${avgR!=null?avgR.toFixed(1):'—'}</span></div>
      ${vioCount?`<div style="margin-top:10px; font-size:11px; color:#e0796b; text-align:center;">⚠️ ${vioCount} مخالفة الشهر ده أثّرت على التزامك</div>`:'<div style="margin-top:10px; font-size:11px; color:#5ec88a; text-align:center;">✅ التزام كامل الشهر ده</div>'}
    </div>`;
}

function computeAvgRatingFor(empId){
  const empPoints = window.points.filter(p=> p.employeeId === empId);
  const branchFeedback = allFeedback.filter(f=> f.branch === window.currentBranch);
  const usedFeedback = new Set();
  let sum = 0, count = 0;
  empPoints.forEach(p=>{
    let bestIdx=-1, bestAbsDelta=Infinity;
    for(let i=0;i<branchFeedback.length;i++){
      if(usedFeedback.has(i)) continue;
      const absDelta = Math.abs(branchFeedback[i].ts - p.ts);
      if(absDelta <= MATCH_WINDOW_MS && absDelta < bestAbsDelta){ bestAbsDelta=absDelta; bestIdx=i; }
    }
    if(bestIdx>=0){ usedFeedback.add(bestIdx); sum += branchFeedback[bestIdx].r; count++; }
  });
  if(count===0) return '<span style="color:var(--sub);">مفيش بيانات كفاية</span>';
  const avg = (sum/count).toFixed(1);
  return `${avg} / 4 (${count} تقييم مرتبط)`;
}

// ⭐ متوسط تقييم موظفة في فترة — بيتحكم في **بوابة المكافأة** (فلوس).
// 🔴 كان بالتخمين الزمني بالكامل: أقرب تقييم في دقيقتين من عملية بيعها.
//    يعني تقييم وحش لعميلة بياعة تانية ممكن ينزل عليها وياكل مكافأتها،
//    حتى لو التقييم نفسه **مكتوب عليه اسم البياعة الصح**.
// دلوقتي: النسبة الصريحة أولًا (`servedByEmployeeId`/`servedByEmployeeName`
// — بيتحطوا من POS للكشك ومن تطبيق الولاء للتقييم بعد الزيارة)، والتخمين
// الزمني فولباك **للتقييمات المجهولة بس**. وتقييم منسوب لموظفة تانية
// عمره ما يتخمّن على دي.
function _fbOwner(f){
  return (f && (f.servedByEmployeeId || f.servedByEmployeeName)) ? f : null;
}
function _fbIsFor(f, empId, empName){
  if(f.servedByEmployeeId) return f.servedByEmployeeId === empId;
  if(f.servedByEmployeeName) return !!empName && f.servedByEmployeeName === empName;
  return false;
}
function computeAvgRatingInRange(empId, startTs, endTs){
  const emp = (window.allEmployees || []).find(e=> e.id === empId);
  const empName = emp && emp.name;
  const empPointsInRange = window.points.filter(p=> p.employeeId === empId && p.ts >= startTs && p.ts <= endTs);
  const branchFeedbackInRange = allFeedback.filter(f=> f.branch === window.currentBranch && f.ts >= startTs && f.ts <= endTs);

  let sum = 0, count = 0;
  // (١) المنسوب صراحةً للموظفة دي — بيتحسب من غير أي تخمين
  branchFeedbackInRange.forEach(f=>{
    if(_fbOwner(f) && _fbIsFor(f, empId, empName)){ sum += f.r; count++; }
  });

  // (٢) المجهول بس — تخمين زمني زي الأول. المنسوب لغيرها **مستبعد تمامًا**.
  const anon = branchFeedbackInRange.filter(f=> !_fbOwner(f));
  const usedFeedback = new Set();
  empPointsInRange.forEach(p=>{
    let bestIdx=-1, bestAbsDelta=Infinity;
    for(let i=0;i<anon.length;i++){
      if(usedFeedback.has(i)) continue;
      const absDelta = Math.abs(anon[i].ts - p.ts);
      if(absDelta <= MATCH_WINDOW_MS && absDelta < bestAbsDelta){ bestAbsDelta=absDelta; bestIdx=i; }
    }
    if(bestIdx>=0){ usedFeedback.add(bestIdx); sum += anon[bestIdx].r; count++; }
  });
  return count === 0 ? null : sum/count;
}
if(typeof window !== 'undefined'){
  window.computeAvgRatingInRange = computeAvgRatingInRange;
  window._fbOwner = _fbOwner;
  window._fbIsFor = _fbIsFor;
}
function computeAvgRatingToday(empId){
  const dayStart = new Date(); dayStart.setHours(0,0,0,0);
  return computeAvgRatingInRange(empId, dayStart.getTime(), Date.now());
}

// ---------- UNIFIED STAFF OVERVIEW (admin) ----------
function renderStaffOverview(){
  const wrap = $('#staffOverviewList');
  if(!wrap) return;
  if(currentEmployeesFor(viewBranch).length === 0){ wrap.innerHTML = '<div class="empty">لسه مفيش موظفين</div>'; return; }
  const dayStart = new Date(); dayStart.setHours(0,0,0,0);

  const rows = currentEmployeesFor(viewBranch).map(e=>{
    const shift = getOpenShift(e.id);
    let statusColor = 'gray', statusText = 'لسه محضرش';
    if(shift){
      const lm = shift.lateMinutes || 0;
      if(lm === 0){ statusColor='green'; statusText='في الميعاد'; }
      else if(lm <= SEVERE_LATE_MINUTES){ statusColor='yellow'; statusText='متأخر '+lm+' د'; }
      else { statusColor='red'; statusText='متأخر '+lm+' د'; }
    } else {
      // المرن لا يعتبر متأخرًا قبل ميعاد الشيفت المسائي؛ لأنه لم يسجل بعد
      // ولا يمكن تحديد إن كان يومه صباحي أو مسائي.
      const hm = e.flexibleMorningEvening===true
        ? (((complianceCfg.shifts||{}).evening||{}).start || effectiveStartHM(e, complianceCfg))
        : effectiveStartHM(e, complianceCfg);
      if(hm){
        const [h,m] = hm.split(':').map(Number);
        const scheduled = new Date(); scheduled.setHours(h,m,0,0);
        if(Date.now() > scheduled.getTime()){ statusColor = 'red'; statusText = 'لسه محضرش (فات ميعاده)'; }
        else if(e.flexibleMorningEvening===true){ statusText = 'مرن — لسه محضرش'; }
      }
    }

    const sub = getTodaysSubmission(e.id);
    const hasTask = !!getCurrentTask(e.id);
    let taskText = '➖ مفيش تاسك';
    let needsAttention = false;
    if(sub && sub.rejected){ taskText = '🔴 اترفض - محتاج يصور تاني'; }
    else if(sub){
      if(sub.confirmed){ taskText = '✅ اتأكد'; }
      else { taskText = '⏳ محتاج تأكيد'; needsAttention = true; }
    }
    else if(hasTask){ taskText = '❌ لسه متنفذش'; }

    const pointsToday = countsFor(e.id, dayStart.getTime());
    const avgToday = computeAvgRatingToday(e.id);
    const ratingText = avgToday === null ? '—' : avgToday.toFixed(1)+'/4';

    return `
    <div class="overviewRow" style="${needsAttention ? 'background:rgba(229,72,77,.1); border-radius:10px;' : ''}">
      <div class="statusDot ${statusColor}"></div>
      <div>
        <div class="n">${e.name}${needsAttention ? ' <span class="panelBadge" style="animation:none;">!</span>' : ''}</div>
        <div class="m">${statusText}</div>
      </div>
      <div>${taskText}</div>
      <div>${fmtPts(pointsToday)} نقطة</div>
      <div>${ratingText}</div>
    </div>`;
  }).join('');

  wrap.innerHTML = `
    <div class="overviewHead"><div></div><div>الموظف</div><div>التاسك</div><div>النقط</div><div>التقييم</div></div>
    ${rows}
  `;
}

$('#dh_photoInput').addEventListener('change', (e)=>{
  const file = e.target.files[0];
  if(!file) return;
  pendingTaskPhoto = file;
  const reader = new FileReader();
  reader.onload = (ev)=>{
    $('#dh_photoPreview').src = ev.target.result;
    $('#dh_photoPreview').style.display = 'block';
  };
  reader.readAsDataURL(file);
  $('#dh_submitTaskBtn').style.display = 'block';
});

function compressImage(file, maxWidth, quality){
  return new Promise((resolve, reject)=>{
    const reader = new FileReader();
    reader.onload = (e)=>{
      const img = new Image();
      img.onload = ()=>{
        let w = img.width, h = img.height;
        if(w > maxWidth){ h = Math.round(h*(maxWidth/w)); w = maxWidth; }
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        canvas.getContext('2d').drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = ()=> reject(new Error('تعذرت قراءة الصورة'));
      img.src = e.target.result;
    };
    reader.onerror = ()=> reject(new Error('تعذرت قراءة الملف'));
    reader.readAsDataURL(file);
  });
}

$('#dh_submitTaskBtn').addEventListener('click', async ()=>{
  if(!pendingTaskPhoto || !taskSubmitEmpId) return;
  const emp = window.employees.find(e=> e.id === taskSubmitEmpId);
  const task = getCurrentTask(taskSubmitEmpId);
  const existingSub = getTodaysSubmission(taskSubmitEmpId); // present only if previously rejected
  const btn = $('#dh_submitTaskBtn');
  btn.disabled = true; btn.textContent = 'بيضغط الصورة...';
  try{
    // Photos are compressed and stored directly in Firestore (small, low-res JPEG)
    // instead of Firebase Storage, so this works on the free Spark plan with no billing account needed.
    const dataUri = await compressImage(pendingTaskPhoto, 480, 0.5);
    if(existingSub){
      // Resubmitting after a rejection — update the same doc instead of duplicating it.
      await updateDoc(doc(db,'sales_task_submissions', existingSub.id), {
        photoURL: dataUri, submittedAt: Date.now(), confirmed: false, confirmedAt: null,
        rejected: false, rejectedAt: null
      });
    } else {
      await addDoc(submissionsCol, {
        employeeId: taskSubmitEmpId, employeeName: emp.name, branch: window.currentBranch,
        date: todayStr(), taskDescription: task ? task.taskDescription : '',
        photoURL: dataUri, submittedAt: Date.now(), confirmed: false, confirmedAt: null,
        rejected: false, rejectedAt: null
      });
    }
    renderDayHub(taskSubmitEmpId);
  }catch(err){
    console.error('تعذر حفظ صورة التاسك', err);
    alert('حصل خطأ في حفظ الصورة: ' + (err && err.message ? err.message : 'غير معروف'));
  }
  btn.disabled = false; btn.textContent = 'تأكيد تنفيذ التاسك ✅';
});

// ---------- WEEK/MONTH HELPERS ----------
// 🕒 كل النطاقات دي بتتقارن بطوابع زمنية حقيقية (clockInTs …) فلازم
//    حدودها تبقى بداية/نهاية اليوم **في القاهرة** مش على ساعة الجهاز.
function getWeekRange(d){
  const c = cai(d != null ? d : Date.now());
  const day = c.getDay(); // 0=Sun
  const diffToMonday = (day === 0 ? -6 : 1 - day);
  const mon = new Date(c); mon.setDate(c.getDate()+diffToMonday);
  const start = caiDayStart(mon.getFullYear(), mon.getMonth()+1, mon.getDate());
  const end   = caiDayEnd(mon.getFullYear(), mon.getMonth()+1, mon.getDate()+6);
  return { start: new Date(start), end: new Date(end) };
}
function getMonthRange(d){
  const c = cai(d != null ? d : Date.now());
  const y = c.getFullYear(), m = c.getMonth()+1;
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { start: new Date(caiDayStart(y, m, 1)), end: new Date(caiDayEnd(y, m, lastDay)) };
}
function countConfirmedDaysInRange(empId, start, end){
  const days = new Set();
  allSubmissions.forEach(s=>{
    if(s.employeeId !== empId || !s.confirmed) return;
    const d = new Date(s.date+'T00:00:00');
    if(d >= start && d <= end) days.add(s.date);
  });
  return days.size;
}
// Counts calendar days in the range EXCLUDING the employee's weekly day off,
// since they're not expected to work (or submit a task) on that day.
/* يوم الإجازة الفعلي داخل الأسبوع.
   changeDayoff المعتمد ينقل الإجازة لذلك التاريخ فقط؛ اليوم الأصلي يرجع يوم شغل.
   أسبوعنا السبت→الجمعة مثل باقي نظام الحضور. */
function effectiveDayOffKey(emp, anyDateKey, reqs){
  if(!emp || !anyDateKey) return '';
  const p = String(anyDateKey).slice(0,10).split('-').map(Number);
  if(p.length !== 3 || p.some(n=>!Number.isFinite(n))) return '';
  const d = cai(caiStamp(p[0],p[1],p[2],12,0,0,0));
  const back = (d.getDay() - 6 + 7) % 7;
  const ws = new Date(d.getTime()); ws.setDate(ws.getDate() - back);
  const we = new Date(ws.getTime()); we.setDate(we.getDate() + 6);
  const wkStart = _fmtKey(ws), wkEnd = _fmtKey(we);
  const list = reqs || (typeof window !== 'undefined' && window.allLeaveReqs) || [];
  const changes = list.filter(l=> l && l.empId===emp.id && l.status==='approved' && l.type==='changeDayoff'
    && String(l.dateKey||'') >= wkStart && String(l.dateKey||'') <= wkEnd)
    .sort((a,b)=> (Number(a.decidedAt||a.approvedAt||a.ts)||0) - (Number(b.decidedAt||b.approvedAt||b.ts)||0));
  if(changes.length) return String(changes[changes.length-1].dateKey||'').slice(0,10);
  if(emp.dayOff === undefined || emp.dayOff === null || emp.dayOff === '') return '';
  const off = new Date(ws.getTime());
  off.setDate(off.getDate() + ((Number(emp.dayOff) - 6 + 7) % 7));
  return _fmtKey(off);
}
if(typeof window !== 'undefined') window.effectiveDayOffKey = effectiveDayOffKey;

function countRequiredWorkDaysInRange(emp, start, end){
  let count = 0;
  const cur = cai(start), _endC = cai(end);
  while(cur <= _endC){
    const key = _fmtKey(cur);
    // الإجازة الأسبوعية فقط هي غير مدفوعة الخصم. إجازة يوم approved = غياب مصرح به لكنه غير مدفوع.
    if(effectiveDayOffKey(emp, key) !== key) count++;
    cur.setDate(cur.getDate()+1);
  }
  return count;
}
function countElapsedWorkDaysInRange(emp, start, end){
  const now = new Date();
  const effectiveEnd = now < end ? now : end;
  if(effectiveEnd < start) return 0;
  return countRequiredWorkDaysInRange(emp, start, effectiveEnd);
}

function getPeriodProgressLabel(empId, periodType){
  const emp = window.employees.find(e=> e.id === empId);
  if(!emp) return '—';
  const range = periodType === 'week' ? getWeekRange(new Date()) : getMonthRange(new Date());
  const confirmedDays = countConfirmedDaysInRange(empId, range.start, range.end);
  const elapsedDays = countElapsedWorkDaysInRange(emp, range.start, range.end);
  if(confirmedDays >= elapsedDays && elapsedDays > 0){
    return `<span style="color:var(--good);">${confirmedDays}/${elapsedDays} ✅ ماشي تمام</span>`;
  }
  const missed = elapsedDays - confirmedDays;
  return `<span style="color:var(--bad);">${confirmedDays}/${elapsedDays} — فايتك ${missed} يوم</span>`;
}

// ---------- REWARD AUTO-GENERATION ----------

async function checkAndAwardRewards(){
  if(!window.currentBranch || window.employees.length === 0) return;
  /* ⏳ استنى لقطة المكافآت. تشغيلها قبلها = القايمة فاضية = «مفيش
     مكافأة اتصرفت» = إعادة كتابة الفوز بطابع النهاردة كل يوم. */
  if(!window.rewardsLoaded) return;
  const now = new Date();
  const thisWeek = getWeekRange(now);
  const thisMonth = getMonthRange(now);

  // 🎁 المكافأة بقت بميزانية مشتركة على كل الفروع، فبتتحسب **مرة واحدة
  //    للفترة كلها** مش موظف موظف — لازم نعرف عدد المستحكين قبل المبلغ.
  const prevWeekEnd = new Date(thisWeek.start.getTime() - 1);
  const prevWeek = getWeekRange(prevWeekEnd);
  await awardPeriod(prevWeek, 'weekly', 'أسبوع ' + todayStr(prevWeek.start));

  if(caiNow().getDate() <= 3){
    const prevMonthEnd = new Date(thisMonth.start.getTime() - 1);
    const prevMonth = getMonthRange(prevMonthEnd);
    await awardPeriod(prevMonth, 'monthly', prevMonth.start.toLocaleDateString('ar-EG',{month:'long', year:'numeric'}));
  }
}

const MIN_RATING_FOR_REWARD = 2.5; // out of 4 — skipped if no rating data exists for the period
function totalCalendarDaysInRange(start, end){
  return Math.floor((end - start)/(24*60*60*1000)) + 1;
}

// Live, employee-facing view of "am I still on track for the weekly/monthly
// reward?" — uses the exact same rules as the real award check below, but
// evaluated against the period SO FAR (not waiting for the period to fully end).
function computeRaceStatus(emp, periodType){
  const range = periodType === 'week' ? getWeekRange(new Date()) : getMonthRange(new Date());
  const cfg = window.timeCfg || timeCfgDefaults;

  // 🕒 رصيد الوقت في الفترة (تأخير/بريك/انصراف بدري/تبديل/غياب) — النظام الجديد
  const mk = periodType === 'month' ? getMonthLabel() : null;   // 🕒 القاهرة
  const credit = (window.allTimeCredit||[]).filter(x=>{
    if(x.employeeId!==emp.id || !tcCounts(x)) return false;
    const t = new Date((x.date||'')+'T00:00:00').getTime();
    return t >= range.start.getTime() && t <= range.end.getTime();
  });
  const hours = credit.reduce((a,x)=> a + (Number(x.hours)||0), 0);

  // الأهلية حسب الفترة (نفس محرك الالتزام)
  const elig = window.rewardEligibility(hours, periodType, cfg);

  // التقييم (لو فيه بيانات)
  const avgRating = computeAvgRatingInRange(emp.id, range.start.getTime(), range.end.getTime());

  // مبيعات الفترة (نقاط)
  const pts = sumPoints(window.points.filter(pp=> pp.employeeId===emp.id && pp.ts>=range.start.getTime() && pp.ts<=Math.min(Date.now(),range.end.getTime())));

  // تفصيل الساعات حسب النوع (للعرض)
  const byType = {};
  credit.forEach(x=>{ byType[x.type] = (byType[x.type]||0) + (Number(x.hours)||0); });

  const stillInRace = elig.eligible;
  const reasons = [];
  if(!stillInRace){
    reasons.push(`رصيد وقتك ${hours} ساعة (المسموح ${elig.allowedHours})`);
  }

  return {
    hours, allowedHours: elig.allowedHours, commitPct: elig.commitPct,
    hoursLeft: elig.hoursLeft, byType, avgRating, points: pts,
    stillInRace, reasons
  };
}

/* 🏦 v640 — كارت رصيد الوقت والحافز للموظف (بدل سباق الساعات القديم) */
function bankCardHtml(emp){
  const now = Date.now(); const cfg = _timeCfgNow(); const tc = TimeBank.cfgOf(cfg);
  const m = getMonthRange(now); const sum = bankMonthFor(emp, m.start.getTime(), m.end.getTime());
  const w = TimeBank.currentWeek(now); const st = bankWeekStats(emp, w.start, w.end); const b = bankWeekBonus(st);
  const col = sum.balanceMin < 0 ? 'var(--bad)' : 'var(--good)';
  const bal = `<div class="raceBlock"><div class="raceBlockTitle"><span>🏦 رصيد وقتك الشهر ده</span></div>
    <div style="font-size:26px;font-weight:900;color:${col};direction:ltr;text-align:right">${TimeBank.fmtMin(sum.balanceMin)}</div>
    <div style="font-size:11.5px;color:var(--sub);margin-top:2px">${sum.lateCount} تأخير (${sum.lateMinTotal} د) · ${sum.plusMin} د زيادة · ${sum.forgotCount?sum.forgotCount+' شيفت منسي · ':''}${sum.countedShifts} شيفت</div>
    <div style="font-size:12px;margin-top:6px">${sum.balanceMin < 0
      ? `اقعد <b>${Math.abs(sum.balanceMin)} د</b> زيادة قبل آخر الشهر وبيتصفّر لوحده ✅ — اللي يفضل سالب بيتخصم من المرتب`
      : (sum.balanceMin > 0 ? `<b>+${sum.balanceMin} د</b> وقت زيادة بتتحسب لك أوفرتايم 👏` : 'رصيدك صفر — ملتزم بالمواعيد ✅')}</div></div>`;
  const _dayN = Math.min(7, Math.max(1, Math.floor((now - w.start) / 86400000) + 1));
  // 🎁 قرار المالك 10-10: مفيش مبلغ للموظف أثناء الأسبوع — بيشوف تقدمه بس، والمبلغ بيظهر لما يستحق **ويعتمده المالك**
  const bonus = `<div class="raceBlock"><div class="raceBlockTitle"><span>🎁 حافز الأسبوع ده</span><small style="color:var(--sub);font-weight:600">يوم ${_dayN} من 7</small></div>
    <div style="font-size:22px;font-weight:900;color:${b.score>=tc.bonusMinScore?'var(--good)':'#e0a020'};direction:ltr;text-align:right">${b.score} / 100</div></div>`;
  // 🙈 v657 قرار المالك 25-10: الموظف بيشوف نتيجته بس — من غير تفاصيل الحساب (الالتزام/التقييم/المبيعات/الشروط/الاعتماد). التفاصيل للمالك في المرتبات.
  // 🙈 v650 قرار المالك 11-10: رصيد الوقت مبيظهرش للموظف — الحافز الأسبوعي بس (الرصيد لسه بيتحسب في المرتب وبيظهر للمالك)
  void bal;
  return bonus;
}
function renderRaceStatus(empId){
  const wrap = document.querySelector('#dh_raceStatus');
  if(!wrap) return;
  const emp = window.employees.find(e=> e.id === empId);
  if(!emp){ wrap.innerHTML = ''; return; }
  // 🏦 v641: في وضع الرصيد نخفي المكافآت القديمة (أسبوع/شهر/سباق) — النظام الجديد هو اللي بيحكم
  const _bankNow = (typeof _bankOn==='function'?_bankOn:()=>false)();
  const _lg = document.getElementById('dh_legacyRewards'), _bl = document.getElementById('dh_bankLabel');
  if(_lg) _lg.style.display = _bankNow ? 'none' : '';
  if(_bl) _bl.style.display = _bankNow ? '' : 'none';
  if(_bankNow){ try{ wrap.innerHTML = bankCardHtml(emp); }catch(e){ console.warn('bank card', e); wrap.innerHTML=''; } return; }

  const typeLabel = { late:'⏰ تأخير', break:'☕ بريك', early:'🚪 انصراف بدري', swap:'🔄 تبديل', absence:'🚫 غياب' };

  const blocks = ['week','month'].map(periodType=>{
    const st = computeRaceStatus(emp, periodType);
    const title = periodType === 'week' ? '📅 الأسبوع ده' : '🗓️ الشهر ده';
    const ratingTxt = st.avgRating === null ? 'لسه مفيش تقييم' : st.avgRating.toFixed(1) + '/4';

    // تفصيل رصيد الوقت
    const parts = Object.entries(st.byType).map(([k,v])=> `${typeLabel[k]||k} ${v}س`).join(' · ');
    const commitColor = st.commitPct >= 90 ? 'var(--good)' : (st.commitPct >= 80 ? '#e0a020' : 'var(--bad)');

    // شريط تقدّم الالتزام
    const bar = `<div style="height:8px; background:var(--panel2); border-radius:99px; overflow:hidden; margin-top:6px;">
      <div style="width:${Math.max(3,st.commitPct)}%; height:100%; background:${commitColor};"></div></div>`;

    let verdict;
    if(st.stillInRace){
      const leftTxt = st.hoursLeft > 0
        ? `عندك مساحة ${st.hoursLeft} ساعة كمان قبل ما تخرج`
        : 'انت عند الحد بالظبط — خلّي بالك';
      verdict = `<div class="raceVerdict ok">🏁 لسه في السباق — ${leftTxt}</div>`;
    } else {
      verdict = `<div class="raceVerdict out">⛔ خرجت من ${periodType==='week'?'سباق الأسبوع':'سباق الشهر'} — رصيد وقتك ${st.hours} ساعة (المسموح ${st.allowedHours})<br><small style="opacity:.85; font-weight:400;">تقدر ترجع الشهر الجاي — ابدأ صفحة جديدة</small></div>`;
    }

    return `
    <div class="raceBlock">
      <div class="raceBlockTitle"><span>${title}</span></div>
      <div class="raceItem"><span>🎯 التزامك بالمواعيد</span><span style="color:${commitColor}; font-weight:800;">${st.commitPct}%</span></div>
      ${bar}
      ${parts ? `<div style="font-size:11px; color:var(--sub); margin-top:6px;">رصيدك: ${parts}</div>` : '<div style="font-size:11px; color:var(--good); margin-top:6px;">✅ مفيش أي رصيد وقت — التزام كامل</div>'}
      <div class="raceItem" style="margin-top:8px;"><span>🛒 مبيعاتك</span><span>${fmtPts(st.points)} نقطة</span></div>
      <div class="raceItem"><span>⭐ تقييم العميل</span><span style="color:var(--sub);">${ratingTxt}</span></div>
      ${verdict}
    </div>`;
  }).join('');

  wrap.innerHTML = blocks;
}

/* 🎁 هل الموظفة مستحقة مكافأة الفترة دي؟ (فحص بس — من غير أي كتابة)
   ------------------------------------------------------------
   اتفصلت عن الكتابة عشان المبلغ بقى بيعتمد على **عدد المستحقين كلهم**
   في كل الفروع، فلازم نعرفهم الأول وبعدين نحسب النصيب. */
/* ============================================================
   🎫 إسقاط شرط المهام لفترة بعينها
   ------------------------------------------------------------
   شرط المكافأة الأسبوعية كان: **كل يوم شغل** في الأسبوع لازم يكون فيه
   صورة مهمة معتمدة من الأدمن. يوم واحد ناقص أو اعتماد واحد اتنسي =
   الأسبوع كله ضاع — ولو الميزة مش مستخدمة أصلًا، **محدش بيأهل أبدًا**
   مهما كان التزامه ومبيعاته وتقييمه.
   الحل مش إلغاء الشرط: الحل إن المالك يقدر **يسقّطه لأسبوع معيّن** لما
   يكون هو السبب الوحيد. بيتخزن كقايمة مفاتيح فترات، فالإسقاط بيفضل
   مسجّل ومعروف مين أسقطه — مش إعداد عام حد ينساه مفتوح.
   ============================================================ */
window.rewardWaivers = window.rewardWaivers || { periods: [] };
function taskGateWaived(range, type){
  if(!range) return false;
  const key = rewardPeriodKey(type === 'monthly' ? 'monthly' : 'weekly', range);
  return ((window.rewardWaivers && window.rewardWaivers.periods) || []).indexOf(key) >= 0;
}
window.taskGateWaived = taskGateWaived;

async function setTaskGateWaiver(key, on){
  const cur = ((window.rewardWaivers && window.rewardWaivers.periods) || []).slice();
  const i = cur.indexOf(key);
  if(on && i < 0) cur.push(key);
  if(!on && i >= 0) cur.splice(i, 1);
  await setDoc(doc(db,'pos_test_settings','reward_waivers'),
    { periods: cur, updatedAt: Date.now() }, { merge: true });
}
window.setTaskGateWaiver = setTaskGateWaiver;

/* 🎁 أهلية فترة المكافأة للموظف الجديد.
   الموظف اللي بدأ وسط أسبوع/شهر لا ياخد مكافأة الفترة كاملة؛ يبدأ من أول فترة كاملة بعد تاريخ بدايته. */
function rewardEmploymentStartMs(emp){
  if(!emp) return null;
  const key = emp.hireDate || emp.attendanceTrackingStart || '';
  if(key){
    const p = String(key).slice(0,10).split('-').map(Number);
    if(p.length===3 && p.every(Number.isFinite)) return caiDayStart(p[0],p[1],p[2]);
  }
  let raw = emp.createdAt;
  if(raw && typeof raw.toMillis === 'function') raw = raw.toMillis();
  else if(raw && Number.isFinite(raw.seconds)) raw = raw.seconds*1000 + Math.floor((raw.nanoseconds||0)/1e6);
  const ms = Number(raw);
  if(Number.isFinite(ms) && ms > 0){
    const c = cai(ms); return caiDayStart(c.getFullYear(),c.getMonth()+1,c.getDate());
  }
  return null;
}
function rewardFullPeriodEligible(emp, range){
  const st = rewardEmploymentStartMs(emp);
  return st == null || st <= range.start.getTime();
}
window.rewardEmploymentStartMs = rewardEmploymentStartMs;
window.rewardFullPeriodEligible = rewardFullPeriodEligible;

/* 🔍 ليه الموظفة مخدتش المكافأة؟ — نفس شروط qualifiesForReward بالظبط،
   بس بترجّع البوابات واحدة واحدة بأرقامها بدل نعم/لأ. */
function rewardGateReport(emp, range, type){
  const cfg = window.timeCfg || timeCfgDefaults;
  const waived = taskGateWaived(range, type);
  const requiredDays = countRequiredWorkDaysInRange(emp, range.start, range.end);
  const confirmedDays = countConfirmedDaysInRange(emp.id, range.start, range.end);
  const credit = (window.allTimeCredit || []).filter(x=>{
    if(x.employeeId !== emp.id || !tcCounts(x)) return false;
    const t = new Date((x.date||'') + 'T00:00:00').getTime();
    return t >= range.start.getTime() && t <= range.end.getTime();
  });
  const creditHours = credit.reduce((a,x)=> a + (Number(x.hours)||0), 0);
  const elig = window.rewardEligibility(creditHours, type === 'monthly' ? 'month' : 'week', cfg);
  const avgRating = computeAvgRatingInRange(emp.id, range.start.getTime(), range.end.getTime());

  const gates = [];
  const fullPeriod = rewardFullPeriodEligible(emp, range);
  gates.push({ key:'employment', label:'فترة كاملة بعد التعيين', ok: fullPeriod,
               txt: fullPeriod ? 'فترة كاملة' : 'بدأ العمل أثناء الفترة' });
  gates.push({ key:'days', label:'أيام شغل مطلوبة', ok: requiredDays > 0,
               txt: requiredDays + ' يوم' });
  gates.push({ key:'tasks', label:'مهام معتمدة', waived,
               ok: waived || confirmedDays >= requiredDays,
               txt: confirmedDays + ' من ' + requiredDays + (waived ? ' (ساقط)' : '') });
  gates.push({ key:'commit', label:'رصيد الوقت', ok: elig.eligible,
               txt: elig.hours + ' من ' + elig.allowedHours + ' ساعة مسموحة' });
  gates.push({ key:'rating', label:'تقييم العملاء',
               ok: (avgRating === null || avgRating >= MIN_RATING_FOR_REWARD),
               txt: avgRating === null ? 'مفيش تقييمات' : (Math.round(avgRating*10)/10 + ' من 4') });
  if(emp.minWeeklyPoints){
    const periodDays = totalCalendarDaysInRange(range.start, range.end);
    const need = Math.round(emp.minWeeklyPoints * periodDays / 7);
    const got = sumPoints((window.points||[]).filter(p=> p.employeeId === emp.id
      && p.ts >= range.start.getTime() && p.ts <= range.end.getTime()));
    gates.push({ key:'points', label:'حد أدنى للنقط', ok: got >= need,
                 txt: fmtPts(got) + ' من ' + need });
  }
  return { gates, passed: gates.every(g=> g.ok), waived };
}
window.rewardGateReport = rewardGateReport;

/* ⏱️ v614 — رصيد الوقت (تأخير/انصراف بدري/بريك زيادة) في فترة.
   اتشال بره عشان الأسبوعية والشهرية يستخدموا **نفس** الحسبة. */
function rewardCreditHours(emp, range){
  return (window.allTimeCredit||[]).filter(x=>{
    if(!x || x.employeeId!==emp.id || !tcCounts(x)) return false;
    const t = new Date((x.date||'')+'T00:00:00').getTime();
    return t >= range.start.getTime() && t <= range.end.getTime();
  }).reduce((a,x)=> a + (Number(x.hours)||0), 0);
}
window.rewardCreditHours = rewardCreditHours;

function qualifiesForReward(emp, range, type){
  if(!emp || emp.active === false) return false;
  if(!rewardFullPeriodEligible(emp, range)) return false;

  if(type === 'monthly'){
    /* 🔴 v614 — الثغرة اللي خلّت موظفة متأخرة تاخد مكافأة:
       المسار الشهري كان بيعمل `return` من هنا **قبل** بوابة الالتزام
       اللي تحت (سطر ~5050)، فالشهرية كانت بتتحكم بمتوسط درجات بس:
       حضور + انضباط + مهام + تقييم ÷ 4 ≥ 80%.
       والأسوأ: "الانضباط" في المتوسط ده = **عدد الأيام** اللي فيها تأخير،
       مش **ساعات** التأخير. يعني اللي اتأخر 3 ساعات في يوم بيخسر نفس
       اللي اتأخر 5 دقايق. موظفة برصيد 14 ساعة (المسموح 8) كانت بتعدّي
       بسهولة لأن مبيعاتها وتقييمها بيغطوا على التأخير.
       ✅ دلوقتي نفس بوابة الأسبوعية بالظبط: رصيد الوقت شرط دخول مش وزن،
          والحد الأدنى للتقييم بيتطبّق برضه. */
    const _cfg = window.timeCfg || timeCfgDefaults;
    if(!window.rewardEligibility(rewardCreditHours(emp, range), 'month', _cfg).eligible) return false;
    const _rating = computeAvgRatingInRange(emp.id, range.start.getTime(), range.end.getTime());
    if(_rating !== null && _rating < MIN_RATING_FOR_REWARD) return false;

    // الشهرية: الشهر بيتقسم ~4 أسابيع ومتوسط درجاتها لازم يعدّي 80%
    const MONTHLY_THRESHOLD_PCT = 80;
    const chunks = [];
    let chunkStart = new Date(range.start);
    while(chunkStart < range.end){
      let chunkEnd = new Date(chunkStart.getTime() + 6*24*60*60*1000);
      if(chunkEnd > range.end) chunkEnd = new Date(range.end);
      chunks.push({ start: chunkStart, end: chunkEnd });
      chunkStart = new Date(chunkEnd.getTime() + 24*60*60*1000);
    }
    if(chunks.length === 0) return false;
    const composites = chunks.map(c=> computeWeekComposite(emp, c.start, c.end));
    const avgComposite = Math.round(composites.reduce((a,b)=>a+b,0)/composites.length);
    return avgComposite >= MONTHLY_THRESHOLD_PCT;
  }

  // الأسبوعية: كل شرط لازم يتحقق
  const requiredDays = countRequiredWorkDaysInRange(emp, range.start, range.end);
  if(requiredDays === 0) return false;                 // مفيش أيام شغل أصلًا
  // 🎫 شرط المهام ممكن يكون مسقّط للفترة دي بقرار المالك — وباقي الشروط
  //    (الالتزام والتقييم والنقط) بتفضل شغالة زي ما هي.
  if(!taskGateWaived(range, type)){
    const confirmedDays = countConfirmedDaysInRange(emp.id, range.start, range.end);
    if(confirmedDays < requiredDays) return false;
  }

  // 🚪 بوابة الالتزام: رصيد الوقت مايعدّيش المسموح (نفس حسبة الشهرية — v614)
  const cfg = window.timeCfg || timeCfgDefaults;
  const elig = window.rewardEligibility(rewardCreditHours(emp, range), type === 'monthly' ? 'month' : 'week', cfg);
  if(!elig.eligible) return false;

  // تقييم العملاء — بيتطبّق بس لو فيه تقييمات فعلًا في الفترة
  const avgRating = computeAvgRatingInRange(emp.id, range.start.getTime(), range.end.getTime());
  if(avgRating !== null && avgRating < MIN_RATING_FOR_REWARD) return false;

  // حد أدنى للنقط — بس لو الأدمن حطه للموظفة دي
  if(emp.minWeeklyPoints){
    const periodDays = totalCalendarDaysInRange(range.start, range.end);
    const minPointsForPeriod = Math.round(emp.minWeeklyPoints * periodDays / 7);
    const pointsInRange = window.points.filter(p=> p.employeeId===emp.id && p.ts >= range.start.getTime() && p.ts <= range.end.getTime()).length;
    if(pointsInRange < minPointsForPeriod) return false;
  }
  return true;
}
window.qualifiesForReward = qualifiesForReward;

/* 💰 نصيب الواحد من ميزانية الفترة
   ------------------------------------------------------------
   القاعدة (قرار المالك): الميزانية مقفولة — 4000 للأسبوعي في الشهر
   كله + 4000 للشهري. بتتقسّم **بالتساوي** على كل المستحقين في كل
   الفروع، بسقف 200 للأسبوعية و400 للشهرية وحد أدنى 100.
   ⚠️ لو الحد الأدنى خلّى الإجمالي يعدّي الميزانية → المكافآت بتتسجّل
   **مستنية موافقة المالك** ومبتظهرش للموظفين لحد ما يعتمدها.
   قبل كده كان المبلغ رقم عشوائي بين 200 و1000 — مفتوح تمامًا:
   20 موظف × 4 أسابيع كان ممكن يوصل 30,000 ج في الشهر. */
const REWARD_CFG = {
  weeklyBudgetMonth: 4000,   // إجمالي الأسبوعي في الشهر كله (كل الفروع)
  weeksPerMonth: 4,          // الأسبوعي بيتقسم على 4 → 1000 للأسبوع
  monthlyBudget: 4000,       // الشهري مرة واحدة (كل الفروع)
  maxWeeklyAward: 200,       // 🧢 سقف المكافأة الأسبوعية الواحدة
  maxMonthlyAward: 400,      // 🧢 وسقف الشهرية
  minPerAward: 100
};
window.REWARD_CFG = REWARD_CFG;

function rewardShare(count, type, cfg){
  cfg = cfg || REWARD_CFG;
  const n = Math.max(0, Math.round(Number(count)||0));
  if(n === 0) return { amount:0, count:0, budget:0, total:0, overBudget:false };
  const budget = type === 'monthly'
    ? Number(cfg.monthlyBudget)||0
    : Math.round((Number(cfg.weeklyBudgetMonth)||0) / (Number(cfg.weeksPerMonth)||4));
  const cap = type === 'monthly' ? (Number(cfg.maxMonthlyAward)||400) : (Number(cfg.maxWeeklyAward)||200);
  let amount = Math.floor(budget / n);
  if(amount > cap) amount = cap;                           // 🧢 السقف (الأسبوعي أقل من الشهري)
  if(amount < cfg.minPerAward) amount = cfg.minPerAward;   // 🛡️ الحد الأدنى يحمي معنى المكافأة
  const total = amount * n;
  return { amount, count:n, budget, total, overBudget: total > budget };
}
window.rewardShare = rewardShare;

// مفتاح ثابت للفترة — أساس معرّف المستند عشان جهازين في فرعين
// مايكتبوش نفس المكافأة مرتين
function rewardPeriodKey(type, range){
  const d = cai(range.start);                          // 🕒 حدود الفترة طوابع قاهرية
  const p = (n)=> String(n).padStart(2,'0');
  return type + '_' + d.getFullYear() + p(d.getMonth()+1) + p(d.getDate());
}
window.rewardPeriodKey = rewardPeriodKey;

async function awardPeriod(range, type, label){
  const emps = (allEmployees || []).filter(e=> e.active !== false);
  const winners = emps.filter(e=> qualifiesForReward(e, range, type));
  if(!winners.length) return;
  // اتصرفت خلاص؟ (نفس الفترة ونفس النوع)
  const done = winners.every(e=> allRewards.some(r=>
    r.employeeId === e.id && r.type === type && r.periodLabel === label));
  if(done) return;

  const share = rewardShare(winners.length, type, REWARD_CFG);
  const key = rewardPeriodKey(type, range);
  for(const e of winners){
    try{
      const id = key + '_' + e.id;
      /* 🔴 الباج اللي كان هنا: الكتابة كانت بتحط `earnedAt: Date.now()`
         و`seen: false` **في كل مرة**. والحارس `done` فوق بيعدّي لو
         **أي** موظفة جديدة أهّلت في نص الأسبوع — وساعتها اللوب بيلف
         على **كل** الفايزين ويرجّع طوابعهم لليوم الحالي.
         النتيجة اللي شافها المالك: الفوز بيظهر **كل يوم** لنفس
         الموظفة، والاحتفال بيتعاد من الأول، والفريق بيتعوّد يتجاهله.
         ⚠️ والأخطر: `seen: false` معناها إن دوسة الموظفة على
            الاحتفال بتتلغي كل يوم — يعني «اتشاف» عمره ما بيثبت.

         الإصلاح: `earnedAt` و`seen` بيتكتبوا **مرة واحدة عند الإنشاء**.
         أما المبلغ فبيتحدّث عن قصد: لو موظفة جديدة أهّلت، القسمة
         بتتغيّر للكل — الفلوس لازم تفضل صح، والاحتفال لازم يفضل مرة. */
      /* 🔴 الباج اللي المالك شافه: «الفوز بيظهر كل يوم لنفس الموظفة».
         السبب: الفحص كان على **الكاش المحلي** (`allRewards`). أي
         لحظة تشتغل فيها الدالة والقايمة لسه ماوصلتش (أول فتح ·
         جهاز جديد · نت بطيء) بتلاقي `existing` مش موجود، فتكتب
         `earnedAt: Date.now()` و`seen: false` من الأول.
         والنتيجة: احتفال بيتعاد كل يوم، و«اتشاف» عمره ما بيثبت،
         والفريق بيتعوّد يتجاهل الفوز.
         ✅ الفحص بقى **من السيرفر** — مستند واحد، والحقيقة واحدة
            مهما كانت حالة الكاش. */
      let existing = (allRewards || []).find(r=> r && r.id === id);
      if(!existing){
        try{
          const snapDoc = await getDoc(doc(db,'sales_rewards', id));
          if(snapDoc.exists()) existing = Object.assign({ id }, snapDoc.data());
        }catch(err){
          /* ⚠️ فشلت القراءة؟ **مانكتبش**. الكتابة على الشك بترجّع
             الطابع لليوم — وده بالظبط الباج. تأجيل الصرف ليوم
             أخف بكتير من احتفال بيتعاد كل يوم. */
          console.warn('تعذر التأكد من المكافأة — اتأجلت', err);
          continue;
        }
      }
      const money = {
        employeeId: e.id, employeeName: e.name, branch: e.branch || window.currentBranch,
        type, periodLabel: label, amount: share.amount,
        winners: share.count, budget: share.budget, overBudget: !!share.overBudget,
        /* 🛑 v613 — قرار المالك: **كل** مكافأة تستنى موافقته.
           اللي كان: `share.overBudget ? 'pending' : 'approved'` — يعني طول
           ما المبلغ جوه الميزانية بيتصرف ويتعلن للفريق لوحده، والمالك يشوفه
           آخر الشهر في الأرقام. المفاجأة دي هي المشكلة مش الرقم نفسه.
           دلوقتي مفيش مبلغ بيبان لحد ولا بيتحسب مصروف قبل ما يتعتمد. */
        status: 'pending'
      };
      // 🔒 معرّف ثابت: لو جهازين حسبوا نفس الفترة، هيكتبوا نفس المستند
      //    مش مستندين — وده اللي بيمنع صرف المكافأة مرتين.
      await setDoc(doc(db,'sales_rewards', id),
        existing ? money : Object.assign({}, money, { earnedAt: Date.now(), seen: false }),
        { merge: true });
    }catch(err){ console.error('تعذر إنشاء المكافأة', err); }
  }
}
window.awardPeriod = awardPeriod;

// المكافآت اللي فوق الميزانية ومستنية قرار المالك
function pendingBudgetRewards(list){
  return (list || []).filter(r=> r && r.status === 'pending');
}
window.pendingBudgetRewards = pendingBudgetRewards;

// المكافآت اللي ينفع تتعرض للموظفة (القديمة من غير status = معتمدة)
function visibleRewards(list){
  return (list || []).filter(r=> r && (!r.status || r.status === 'approved'));
}
window.visibleRewards = visibleRewards;

/* ============================================================
   🎁 الفوز بالمكافأة — بانر ثابت + احتفال بيستنى الفايزة
   ------------------------------------------------------------
   اللي كان بيحصل: شاشة بتظهر 4 ثواني وتمشي لوحدها (setTimeout).
   لو الموظفة كانت بتخدم عميلة أو الشاشة في إيد حد تاني، الفوز
   بيعدّي وهي متشوفهوش خالص — ومفيش أي أثر بعد كده.
   دلوقتي:
     • الاحتفال **مبيمشيش لوحده** — لازم تدوس (وده اللي بيعلّم seen)
     • وبعد الاحتفال، **بانر بيفضل طول اليوم** فوق الشاشة الرئيسية
       باسم الفايزة والمبلغ — الفريق كله يشوفه
   ============================================================ */
function todaysRewardWinners(){
  const today = caiDayKey(Date.now());
  return visibleRewards(rewards || window.allRewards || [])
    .filter(r=> r && r.earnedAt && caiDayKey(r.earnedAt) === today)
    .sort((a,b)=> (Number(b.amount)||0) - (Number(a.amount)||0));
}
window.todaysRewardWinners = todaysRewardWinners;

function _esc(t){ return String(t == null ? '' : t).replace(/[<>&"]/g, function(c){ return ({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;'})[c]; }); }
window._esc = _esc;
/* 🏅 مكافأة اليوم لموظفة معيّنة — بتترسم **على كارتها** في الشاشة
   الرئيسية، مش في بانر فوق. الكارت هو المكان اللي عين الفريق عليه. */
function todaysRewardFor(empId){
  return todaysRewardWinners().find(r=> r && r.employeeId === empId) || null;
}
window.todaysRewardFor = todaysRewardFor;

/* البانر الفوقاني اتلغى — كان بيركب على الهيدر ويغطّي الترس، والفوز
   مكانه الطبيعي كارت الموظفة نفسها (شوف `winnerTile` في renderEmpGrid).
   الدالة سايبة بالاسم لأن فيه أماكن بتناديها بعد أي تحديث للمكافآت. */
function renderWinnerBanner(){
  const host = document.getElementById('winnerBanner');
  if(host){ host.style.display = 'none'; host.innerHTML = ''; }
  try{ renderEmpGrid(); }catch(e){}
}
window.renderWinnerBanner = renderWinnerBanner;

/* 🎁 v656 — أول حافز أسبوع معتمد (مبلغ > 0) لموظف من الفرع ده لسه ماظهرش كهدية.
   آخر 21 يوم بس — عشان القديم ما يطلعش فجأة. مرفوض/صفر/موظف فرع تاني = لا. */
function unseenApprovedBonus(decisions, empIds, now){
  const ids = new Set(empIds||[]);
  return (decisions||[]).filter(d=> d && d.status==='approved' && Number(d.amount) > 0 && !d.bonusSeen && ids.has(d.employeeId)
      && (Number(now)||0) - (Number(d.decidedAt||d.ts)||0) <= 21*86400000)
    .sort((a,b)=> (Number(a.decidedAt)||0) - (Number(b.decidedAt)||0))[0] || null;
}
window.unseenApprovedBonus = unseenApprovedBonus;
function markBonusSeenLocal(id){ const d = (window.allBonusDecisions||[]).find(x=> x.id===id); if(d) d.bonusSeen = true; }

// Show a celebratory gift-box toast for any unseen reward, once per app load per reward.
function showUnseenRewardsIfAny(){
  // 🚧 المكافآت المستنية موافقة الميزانية مبتظهرش للموظفة —
  //    وعد بمكافأة ممكن ترفضها أسوأ من إنها متظهرش أصلًا.
  const unseen = visibleRewards(rewards).filter(r=> !r.seen);
  /* 🎁 v656 — حافز الأسبوع اللي المالك اعتمده بيظهر بنفس بوكس الهدية (مرة واحدة · bonusSeen) */
  const bw = unseen.length ? null : unseenApprovedBonus(window.allBonusDecisions, (window.employees||[]).map(e=> e.id), Date.now());
  if(unseen.length === 0 && !bw) return;
  const r = unseen.length ? unseen[0]
    : { employeeName: bw.employeeName || '', amount: Number(bw.amount)||0, type:'weekly', periodLabel: 'أسبوع ' + String(bw.weekKey||'').slice(5), _bonusId: bw.id };
  const box = $('#giftBoxToast');
  if(!box) return;
  $('#giftBoxName').textContent = 'مبروك يا ' + r.employeeName + '!';
  $('#giftBoxAmount').textContent = r.amount + ' ج.م';
  $('#giftBoxSub').textContent = (r._bonusId ? 'حافز الأسبوع' : (r.type==='weekly' ? 'مكافأة الالتزام الأسبوعية' : 'مكافأة الالتزام الشهرية')) + ' — ' + r.periodLabel;

  // 🎊 قصاصات ورق — بتتولد مرة واحدة مع كل احتفال
  const fx = $('#giftBoxFx');
  if(fx){
    const cols = ['#f2c14e','#2fa36b','#e5484d','#7aa2f7','#f7a8d8'];
    fx.innerHTML = Array.from({ length: 26 }, (_, i)=>
      '<i style="left:' + Math.round(Math.random()*100) + '%;'
      + 'background:' + cols[i % cols.length] + ';'
      + 'animation-delay:' + (Math.random()*1.2).toFixed(2) + 's;'
      + 'animation-duration:' + (2.2 + Math.random()*1.6).toFixed(2) + 's;"></i>').join('');
  }

  box.classList.remove('opened');
  box.classList.add('show');
  // الصندوق بيترج شوية وبعدين يتفتح — مش بيظهر مفتوح من أول لحظة
  setTimeout(()=> box.classList.add('opened'), 900);

  // ⛔ مفيش setTimeout بيقفلها: الاحتفال بيستنى الفايزة تدوس.
  //    الدوسة هي اللي بتعلّم `seen` — يعني مفيش فوز بيتعلّم إنه اتشاف
  //    وهو ماتشافش، وبكده مبيضيعش لو الشاشة كانت مشغولة.
  const close = ()=>{
    box.classList.remove('show', 'opened');
    if(fx) fx.innerHTML = '';
    (r._bonusId
      ? (markBonusSeenLocal(r._bonusId), setDoc(doc(db,'sales_bonus_week', r._bonusId), { bonusSeen: true, bonusSeenAt: Date.now() }, { merge:true }))
      : updateDoc(doc(db,'sales_rewards', r.id), { seen: true }))
      .catch(()=>{})
      .then(()=>{ try{ renderWinnerBanner(); }catch(e){} });
    setTimeout(()=>{ try{ showUnseenRewardsIfAny(); }catch(e){} }, 400);   // فايزة تانية؟
  };
  const btn = $('#giftBoxOk');
  if(btn) btn.onclick = close;
  box.onclick = (ev)=>{ if(ev.target === box) close(); };
}

// 🔴 كانت `.length` — بتعد **عدد الفواتير** مش النقط.
//    والنقطة الواحدة ليها وزن: أول (الحد) قطع = نقطة كاملة، وكل قطعة زيادة
//    = كسر. يعني فاتورة 7 قطع (بحد 5) = 1.4 نقطة مش 1.
//    النتيجة: لوحة الترتيب تقول 9 والموظفة شايفة 18.2 في شاشتها —
//    ومرتبها بيتحسب على 18.2. رقمين مختلفين لنفس الحاجة.
// ✅ دلوقتي بيجمع الأوزان بنفس دالة sumPoints اللي المرتب والعمولة بيمشوا عليها.
function countsFor(empId, sinceTs){
  const list = (window.points||[]).filter(function(p){
    return p.employeeId === empId && (!sinceTs || p.ts >= sinceTs);
  });
  return sumPoints(list);
}

// 🏆 ترتيب الموظفين للشهر الحالي فقط.
// لا نحذف تاريخ النقط: أول الشهر يتغير النطاق الزمني فيظهر الجميع من صفر،
// بينما تظل الشهور السابقة متاحة للرواتب والتقارير والمراجعة.
function monthlyLeaderboardRows(employees, points, now){
  const range = getMonthRange(now != null ? now : Date.now());
  const rows = Array.isArray(points) ? points : [];
  return (employees||[]).map(function(e){
    const count = sumPoints(rows.filter(function(p){
      const ts = Number(p && p.ts) || 0;
      return p && p.employeeId === e.id && ts >= range.start.getTime() && ts <= range.end.getTime();
    }));
    return { id:e.id, name:e.name, count:count };
  }).filter(function(e){ return e.count > 0; })
    .sort(function(a,b){ return (b.count-a.count) || String(a.name||'').localeCompare(String(b.name||''),'ar'); });
}
window.monthlyLeaderboardRows = monthlyLeaderboardRows;

let highlightEmpId = null;
let highlightTimer = null;

function renderEmpGrid(){
  const grid = $('#empGrid');
  const hint = $('#emptyHint');
  const clockedIn = window.employees.filter(e=> isClockedIn(e.id));
  if(clockedIn.length === 0){
    grid.innerHTML = '';
    hint.style.display = 'block';
    hint.textContent = 'محدش سجّل حضوره لسه. دوس على "⏰ الحضور" فوق الأول عشان تسجّل حضورك، وبعدين هتلاقي اسمك هنا تدوس عليه.';
    return;
  }
  hint.style.display = 'none';
  grid.innerHTML = clockedIn.map(e=>{
    const sub = getTodaysSubmission(e.id);
    const hasTask = !!getCurrentTask(e.id);
    let taskIcon = '';
    if(sub){
      if(sub.rejected) taskIcon = '❌';
      else taskIcon = sub.confirmed ? '✅' : '⏳';
    } else if(hasTask){
      taskIcon = '📸'; // task assigned, nothing submitted yet today
    }
    /* 🎁 v616 — لازم visibleRewards: من غيرها البادج بيظهر للمكافآت
       **المستنية موافقة المالك** (وv613 خلّى كلها مستنية) — يعني كل
       الموظفين بياخدوا 🎁 على كارتهم، والضغط مبيعملش حاجة لأن الاحتفال
       نفسه بيفلتر بـvisibleRewards. وده بيسرّب إن فيه مكافأة قبل ما
       المالك يقرر — وهو بالظبط اللي اتعمل عشان ميحصلش. */
    const hasUnseenReward = visibleRewards(rewards).some(r=> r.employeeId===e.id && !r.seen);
    // 🏅 فازت النهاردة؟ الكارت بياخد إطار دهبي متحرك ومبلغها عليه —
    //    وبيفضل كده طول اليوم، مش 4 ثواني وتمشي.
    const win = todaysRewardFor(e.id);
    return `
    <div class="emp-tile attTile${e.id===highlightEmpId?' just-scored':''}${win?' winnerTile':''}" data-id="${e.id}">
      ${taskIcon ? `<div class="taskBadge${sub && sub.rejected ? ' rejected' : ''}">${taskIcon}</div>` : ''}
      ${hasUnseenReward ? `<div class="giftBadge">🎁</div>` : ''}
      ${win ? `<div class="winShine"></div>` : ''}
      <div class="emp-avatar${win?' winAvatar':''}">${win ? '🎁' : avatarOf(e)}</div>
      ${win
        ? `<div class="winNameWrap"><span class="emp-name">${e.name}</span></div>
           <div class="winPrize">${Number(win.amount)||0} <span>ج.م</span></div>`
        : `<div class="emp-name">${e.name}</div>
           <div class="emp-count">${fmtPts(employeePointPeriodTotals(e.id, Date.now()).month)} نقطة هذا الشهر</div>`}
    </div>
  `;}).join('');
  grid.querySelectorAll('.emp-tile').forEach(tile=>{
    // دوسة الاسم بتفتح صفحة الموظف الكاملة: التاسك + أدائه + مكافآته + انصراف
    tile.addEventListener('click', ()=> openDayHub(tile.dataset.id));
  });
}

function glowEmployee(empId){
  highlightEmpId = empId;
  renderEmpGrid();
  clearTimeout(highlightTimer);
  highlightTimer = setTimeout(()=>{
    highlightEmpId = null;
    renderEmpGrid();
  }, 5000);
}

function showToast(empName){
  $('#toastMsg').textContent = '🎉 +1 نقطة يا ' + empName + '!';
  $('#toast').classList.add('show');
  setTimeout(()=> $('#toast').classList.remove('show'), 1000);
}

function startForEmployee(empId){
  // ⭐ النقط بقت أوتوماتيك من الكاشير — الضغطة بتعرض ملخص نقاطها بس (مفيش سكان)
  selectedEmp = window.employees.find(e=> e.id === empId);
  if(!selectedEmp) return;
  const mr = getMonthRange(new Date());
  const monthPts = allPoints.filter(p=> p.employeeId===empId && p.ts>=mr.start.getTime() && p.ts<=mr.end.getTime()).length;
  const todayPts = allPoints.filter(p=> p.employeeId===empId && p.ts>= new Date().setHours(0,0,0,0)).length;
  $('#toastMsg').textContent = '⭐ ' + selectedEmp.name + ': النهاردة ' + todayPts + ' · الشهر ' + monthPts + ' نقطة — بتتسجل أوتوماتيك من الكاشير';
  $('#toast').classList.add('show');
  setTimeout(()=> $('#toast').classList.remove('show'), 2600);
}

function openInvoiceModal(){
  if(!selectedEmp) return;
  $('#invoiceEmpName').textContent = selectedEmp.name;
  $('#invoiceInput').value = '';
  $('#invoiceErr').textContent = '';
  $('#invoiceOverlay').classList.add('show');
  setTimeout(()=> $('#invoiceInput').focus(), 100);
}

async function confirmInvoice(){
  const invoiceNumber = $('#invoiceInput').value.trim();
  if(!invoiceNumber){ $('#invoiceErr').textContent = 'اكتب رقم الفاتورة أو اعمل سكان للباركود'; return; }
  const emp = selectedEmp;
  if(!emp) return;

  // Prevent the same invoice number being registered twice within the same branch.
  const branchEmpIds = new Set(allEmployees.filter(x=> x.branch === emp.branch).map(x=> x.id));
  const isDuplicate = window.points.some(p=> branchEmpIds.has(p.employeeId) && String(p.invoiceNumber||'').trim() === invoiceNumber);
  if(isDuplicate){
    $('#invoiceEmpName').textContent = emp.name;
    $('#invoiceInput').value = invoiceNumber;
    $('#invoiceErr').textContent = 'رقم الفاتورة ده اتسجل قبل كده. تأكد من الرقم أو اكتب رقم صح.';
    $('#invoiceOverlay').classList.add('show');
    return;
  }

  try{
    await addDoc(pointsCol, { employeeId: emp.id, employeeName: emp.name, invoiceNumber, ts: Date.now() });
  }catch(err){ console.error('تعذر تسجيل النقطة', err); }
  $('#invoiceOverlay').classList.remove('show');
  selectedEmp = null;
  glowEmployee(emp.id);
  showToast(emp.name);
}

$('#invoiceConfirmBtn').addEventListener('click', confirmInvoice);
$('#invoiceInput').addEventListener('keydown', (e)=>{ if(e.key==='Enter') confirmInvoice(); });
$('#invoiceCancelBtn').addEventListener('click', ()=>{
  $('#invoiceOverlay').classList.remove('show');
  selectedEmp = null;
});

// ---------- BARCODE SCANNER ----------
let scanStream = null;
let scanLoopId = null;

function playBeep(){
  try{
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.type = 'sine';
    osc.frequency.value = 1800;
    gain.gain.setValueAtTime(0.25, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.15);
    osc.start();
    osc.stop(ctx.currentTime + 0.15);
    osc.onended = ()=> ctx.close();
  }catch(e){ /* audio not available, ignore */ }
}

$('#scanBtn').addEventListener('click', openScanner);
$('#scannerCancelBtn').addEventListener('click', closeScanner);
$('#scannerManualBtn').addEventListener('click', ()=>{
  closeScanner();
  openInvoiceModal();
});

async function openScanner(){
  // Show the overlay immediately so any error message is actually visible —
  // previously errors were written before the overlay existed on screen.
  $('#scannerEmpName').textContent = selectedEmp ? selectedEmp.name : '—';
  $('#scannerErr').textContent = '';
  $('#scannerStatus').textContent = 'بيفتح الكاميرا...';
  $('#scannerOverlay').classList.add('show');

  if(!('BarcodeDetector' in window)){
    $('#scannerStatus').textContent = '';
    $('#scannerErr').textContent = 'المتصفح ده مش بيدعم سكان الباركود. اكتب رقم الفاتورة بإيدك بدل كده.';
    return;
  }
  if(!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia){
    $('#scannerStatus').textContent = '';
    $('#scannerErr').textContent = 'الكاميرا متاحة بس لو الملف اتفتح من رابط ويب آمن (https). لو بتفتح الملف من جهازك مباشرة، الكاميرا مش هتشتغل — لازم ترفع الملف Online عشان السكان يشتغل.';
    return;
  }
  try{
    scanStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }
    });
    const video = $('#scannerVideo');
    video.srcObject = scanStream;
    await video.play();
    $('#scannerStatus').textContent = '';
    let detector;
    try{
      detector = new BarcodeDetector({ formats: ['code_128','code_39','code_93','ean_13','ean_8','upc_a','upc_e','itf','codabar'] });
    }catch(e){
      detector = new BarcodeDetector(); // fallback if formats hint unsupported
    }
    let busy = false;
    const scanFrame = async ()=>{
      if(!busy){
        busy = true;
        try{
          const codes = await detector.detect(video);
          if(codes.length > 0){
            playBeep();
            $('#invoiceInput').value = codes[0].rawValue;
            closeScanner();
            confirmInvoice();
            return;
          }
        }catch(e){ /* keep trying */ }
        busy = false;
      }
      scanLoopId = requestAnimationFrame(scanFrame);
    };
    scanLoopId = requestAnimationFrame(scanFrame);
  }catch(err){
    $('#scannerStatus').textContent = '';
    if(err && err.name === 'NotAllowedError'){
      $('#scannerErr').textContent = 'تم رفض إذن الكاميرا. فعّل إذن الكاميرا للمتصفح من إعدادات الجهاز وحاول تاني.';
    } else if(err && err.name === 'NotFoundError'){
      $('#scannerErr').textContent = 'مفيش كاميرا متاحة على الجهاز ده.';
    } else {
      $('#scannerErr').textContent = 'مقدرش أوصل للكاميرا. اكتب رقم الفاتورة بإيدك بدل كده.';
    }
    console.error(err);
  }
}

function closeScanner(){
  if(scanLoopId) cancelAnimationFrame(scanLoopId);
  scanLoopId = null;
  if(scanStream){ scanStream.getTracks().forEach(t=>t.stop()); scanStream = null; }
  $('#scannerOverlay').classList.remove('show');
}

// ---------- LEADERBOARD ----------
$('#openLeaderboard').addEventListener('click', ()=>{
  $('#leaderboard').classList.add('show');
  renderLeaderboard();
});
$('#closeLeaderboard').addEventListener('click', ()=> $('#leaderboard').classList.remove('show'));

function medalOrRank(i){
  return i===0 ? '🥇' : i===1 ? '🥈' : i===2 ? '🥉' : String(i+1);
}

function buildRows(list, key){
  if(list.length === 0) return '<div class="lb-empty">لسه مفيش نقط مسجلة</div>';
  return list.map((e,i)=>`
    <div class="lb-row ${i===0?'rank1':''}">
      <div class="lb-rank">${medalOrRank(i)}</div>
      <div class="lb-avatar">${avatarOf(e)}</div>
      <div class="lb-name">${e.name} ${i===0 && key==='m' ? '<span class="crown">👑</span>' : ''}</div>
      <div class="lb-points">${fmtPts(e.count)} نقطة</div>
    </div>
  `).join('');
}

function renderLeaderboard(){
  // The kiosk-facing leaderboard always shows this device's own branch only.
  const lbEmployees = window.employees;
  const monthly = monthlyLeaderboardRows(lbEmployees, window.points, Date.now());
  $('#monthlyList').innerHTML = buildRows(monthly, 'm');
}

// ---------- ADMIN GATE ----------
const gear = $('#gear');
let gearTimer = null;
gear.addEventListener('pointerdown', ()=>{ gearTimer = setTimeout(openAdmin, 1200); });
['pointerup','pointerleave'].forEach(ev=> gear.addEventListener(ev, ()=> clearTimeout(gearTimer)));

// Fullscreen kiosk mode
function toggleFullscreen(){
  if(!document.fullscreenElement){
    document.documentElement.requestFullscreen?.().catch(()=>{});
  } else {
    document.exitFullscreen?.().catch(()=>{});
  }
}
$('#fsBtn').addEventListener('click', toggleFullscreen);
let firstTapDone = false;
function requestFullscreenOnce(){
  if(firstTapDone) return;
  firstTapDone = true;
  if(!document.fullscreenElement){ document.documentElement.requestFullscreen?.().catch(()=>{}); }
}

let panelsCollapsibleInit = false;
function initCollapsiblePanels(){
  if(panelsCollapsibleInit) return;
  panelsCollapsibleInit = true;
  document.querySelectorAll('#admin .panel').forEach(panel=>{
    // Whatever the FIRST child of the panel is (a plain <h3>, or a wrapper div
    // containing the h3 + an export button) becomes the clickable header row.
    // No DOM nodes are ever moved — only a CSS class is toggled — so this can
    // never interfere with any button's own click listener inside the panel.
    const headerRow = panel.firstElementChild;
    if(!headerRow) return;
    const heading = headerRow.tagName === 'H3' ? headerRow : headerRow.querySelector('h3');
    if(heading){
      const chev = document.createElement('span');
      chev.className = 'chev';
      chev.textContent = '▾';
      heading.appendChild(chev);
    }
    panel.classList.add('collapsed');
    headerRow.addEventListener('click', (e)=>{
      if(e.target.closest('button')) return; // don't toggle when tapping an export/action button in the header
      const willCollapse = !panel.classList.contains('collapsed');
      panel.classList.toggle('collapsed', willCollapse);
      if(heading) heading.classList.toggle('open', !willCollapse);
    });
  });
}

function openAdmin(){
  $('#admin').classList.add('show');
  initAdminTabs();
  // 🔐 لازم تتطبّق كل مرة الشاشة تتفتح — مش وقت الدخول بس
  try{ applyRoleVisibility(); }catch(e){ console.warn('role visibility (open)', e); }
  try{ renderActionBar(); }catch(e){ console.warn('action bar (open)', e); }
  $('#targetCelebration').classList.remove('show'); // safety: never let this linger over the admin panel
  initCollapsiblePanels();
  if(adminUnlocked){
    const _safe = (fn, name)=>{ try{ fn(); }catch(e){ console.warn('render:', name, e); } };
    _safe(()=> renderAdminList(),'adminList'); _safe(()=> renderLog(),'log'); _safe(()=> renderPerformanceLink(),'perfLink');
    _safe(()=> renderStaffOverview(),'staffOverview'); _safe(()=> renderScheduleList(),'schedule'); _safe(()=> renderTaskAssignList(),'taskAssign');
    _safe(()=> renderPendingSubmissions(),'pendingSubs'); _safe(()=> renderConfirmedSubmissions(),'confirmedSubs'); _safe(()=> renderRewardsList(),'rewards'); _safe(()=> renderAttendanceHistory(),'attHistory'); _safe(()=> renderWeeklyAggregate(),'weeklyAgg'); _safe(()=> renderPerfHistory(),'perfHistory'); _safe(()=> renderFullReport(),'fullReport'); _safe(()=> renderCommissionPanel(),'commission'); _safe(()=> renderCommissionPaymentLog(),'commLog'); _safe(()=> renderSalaryPanel(),'salary'); _safe(()=> renderSalaryPaymentLog(),'salaryLog'); _safe(()=> renderTerminationPanel(),'termination'); _safe(()=> renderTerminationLog(),'termLog'); _safe(()=> renderAdvancesLog(),'advances'); _safe(()=> renderAdminSettingsForm(),'settingsForm');
    // اللوحات الجديدة (الالتزام والمكافآت) — محميّة عشان أي خطأ فيها مايوقفش اللوحة كلها
    try{ renderPendingRegs(); }catch(e){ console.warn('regs', e); }
    try{ window.renderComplianceSettingsForm(); }catch(e){ console.warn('compliance form', e); }
    try{ updateRegBadge(); }catch(e){ console.warn('reg badge', e); }
    try{ window.renderDeductionsLog(); }catch(e){ console.warn('deductions', e); }
    try{ window.renderAttIssues(); }catch(e){ console.warn('att issues', e); }
    try{ window.renderBranchManage(); }catch(e){ console.warn('branch manage', e); }
    try{ window.renderTimeSettings(); }catch(e){ console.warn('time settings', e); }
  }
  else { $('#adminLoginGate').classList.add('show'); }
}
$('#adminLoginBtn').addEventListener('click', doAdminLogin);
$('#adminPass').addEventListener('keydown', (e)=>{ if(e.key==='Enter') doAdminLogin(); });
function doAdminLogin(){
  const pass = $('#adminPass').value;
  $('#adminLoginErr').textContent = '';
  // 🔐 الكود بيحدد الدور: كود المالك = كل حاجة · كود المدير = الموافقات وشغل اليوم
  const isOwner   = pass === ADMIN_CODE;
  const isManager = !!window.managerCode && pass === window.managerCode && pass !== ADMIN_CODE;
  if(isOwner || isManager){
    adminRole = isOwner ? 'owner' : 'manager';
    window.adminRole = adminRole;
    adminUnlocked = true;
    $('#adminPass').value = '';
    $('#adminLoginGate').classList.remove('show');
    // 🔓 أهم سطر: إظهار اللوحات فورًا بعد فتح الجلسة — قبل أي رسم.
    // الباج القديم: استدعاء رسم بيقع قبل ما نوصل هنا → الجلسة مفتوحة
    // واللوحات مخفية من القفل السابق → شاشة فاضية.
    try{ applyRoleVisibility(); }catch(e){ console.warn('role visibility (login)', e); }
    // كل استدعاء رسم محمي لوحده — واحدة تقع، الباقي يكمّل
    const _safe = (fn, name)=>{ try{ fn(); }catch(e){ console.warn('render:', name, e); } };
    _safe(()=> renderAdminList(), 'adminList');
    _safe(()=> renderLog(), 'log');
    _safe(()=> renderPerformanceLink(), 'perfLink');
    _safe(()=> renderStaffOverview(), 'staffOverview'); _safe(()=> renderScheduleList(), 'schedule'); _safe(()=> renderTaskAssignList(), 'taskAssign');
    _safe(()=> renderPendingSubmissions(), 'pendingSubs'); _safe(()=> renderConfirmedSubmissions(), 'confirmedSubs'); _safe(()=> renderRewardsList(), 'rewards'); _safe(()=> renderAttendanceHistory(), 'attHistory'); _safe(()=> renderWeeklyAggregate(), 'weeklyAgg'); _safe(()=> renderPerfHistory(), 'perfHistory'); _safe(()=> renderFullReport(), 'fullReport'); _safe(()=> renderCommissionPanel(), 'commission'); _safe(()=> renderCommissionPaymentLog(), 'commLog'); _safe(()=> renderSalaryPanel(), 'salary'); _safe(()=> renderSalaryPaymentLog(), 'salaryLog'); _safe(()=> renderTerminationPanel(), 'termination'); _safe(()=> renderTerminationLog(), 'termLog'); _safe(()=> renderAdvancesLog(), 'advances'); _safe(()=> renderAdminSettingsForm(), 'settingsForm');
    try{ renderPendingRegs(); }catch(e){ console.warn('regs', e); }
    try{ window.renderComplianceSettingsForm(); }catch(e){ console.warn('compliance form', e); }
    try{ updateRegBadge(); }catch(e){ console.warn('reg badge', e); }
    try{ window.renderDeductionsLog(); }catch(e){ console.warn('deductions', e); }
    try{ window.renderAttIssues(); }catch(e){ console.warn('att issues', e); }
    try{ window.renderBranchManage(); }catch(e){ console.warn('branch manage', e); }
    try{ window.renderTimeSettings(); }catch(e){ console.warn('time settings', e); }
    // ⚠️ اللوحات دي كانت ناقصة هنا: الشارة كانت بتتحدث من الـ snapshot لكن
    // المحتوى ميترسمش غير لما يوصل snapshot جديد — فالشارة تقول 3 واللوحة فاضية.
    try{ window.renderLeaveRequests(); }catch(e){ console.warn('leave reqs', e); }
    try{ window.renderTimeCreditLog(); }catch(e){ console.warn('time credit log', e); }
    _safe(()=> window.renderGraceDay(), 'grace day');
    try{ updateLeaveBadge(); }catch(e){ console.warn('leave badge', e); }
    _safe(()=> renderViolationsReview(), 'violations');
    _safe(()=> window.renderShortagesList(), 'shortages');
    // إعادة تطبيق ختامية (بعض اللوحات بتتبني أثناء الرسم) + الشريط الأحمر
    try{ applyRoleVisibility(); }catch(e){ console.warn('role visibility', e); }
    try{ renderActionBar(); }catch(e){ console.warn('action bar', e); }
  } else {
    $('#adminLoginErr').textContent = 'كود غلط، حاول تاني';
  }
}
$('#adminLoginCancel').addEventListener('click', ()=>{
  $('#adminLoginGate').classList.remove('show');
  if(typeof lockAdmin === 'function') lockAdmin(); else $('#admin').classList.remove('show');
});
// 🔒 قفل الجلسة: أي خروج من الشاشة بيقفل الصلاحيات ويطلب الكود تاني.
// السبب: زرار الرجوع كان بيخفي الشاشة بس — فأي حد يفتحها بعدها كان بيدخل
// من غير كود وبصلاحيات آخر واحد دخل (وغالبًا المالك).
function lockAdmin(){
  adminUnlocked = false;
  adminRole = null;
  window.adminRole = null;
  $('#admin').classList.remove('show');
  const badge = document.getElementById('roleBadge');
  if(badge) badge.textContent = '';
  const bar = document.getElementById('actionBar');
  if(bar){ bar.className = ''; bar.innerHTML = ''; }
  try{ applyRoleVisibility(); }catch(e){}     // كل اللوحات تتقفل ورا القفل
}
window.lockAdmin = lockAdmin;
$('#backFromAdmin').addEventListener('click', lockAdmin);
$('#adminLogout').addEventListener('click', lockAdmin);

function _empEsc(v){ return String(v == null ? '' : v).replace(/[&<>\"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',"'":'&#39;'}[c])); }
function _employeeCurrentList(){
  return reviewEmployeesFor(viewBranch).filter(e=> !e.deletedAt && e.active !== false);
}
function _employeeDeletedList(){
  const norm=x=>String(x||'').trim(); const rows=(allEmployees||[]).filter(e=>!!e.deletedAt); return (viewBranch==='__ALL__'?rows:rows.filter(e=>norm(e.branch)===norm(viewBranch))).sort((a,b)=>(b.deletedAt||0)-(a.deletedAt||0));
}
async function _employeeAudit(emp, action, extra={}){
  try{
    await addDoc(employeeAuditCol, {
      employeeId: emp.id, employeeName: emp.name || '', branch: emp.branch || '',
      action, ts: Date.now(), byRole: adminRole || 'owner', ...extra
    });
  }catch(err){ console.warn('employee audit failed', err); }
}
function _employeeSummary(emp){
  const sh=(allShifts||[]).filter(x=>x.employeeId===emp.id);
  const pts=(window.points||[]).filter(x=>x.employeeId===emp.id);
  return { shifts:sh.length, points:pts.length };
}

/* 🗓️ v627 — حضور الموظف بالشهر (كان آخر ٦ شيفتات بس، فيوم ٩ مكانش بيبان خالص).
   - الشهر بيتغيّر بـ ‹ ›، والصفوف مرتبة بالتاريخ زي جدول الحضور.
   - مفيش زرار إلغاء جنب كل صف (كان سهل يتداس غلط): تدوس على اليوم ← يفتح
     تحته ← تكتب السبب ← «إلغاء اليوم ده». السبب بيتسجل في سجل الموظف.
   - ⚠️ علامة على الأيام المريبة: دخول وخروج في نفس الدقيقة تقريبًا (أقل من ٣٠ دقيقة)،
     أو شيفت لسه مفتوح من يوم قديم. */
function shiftMonthRows(shifts,empId,monthKey,nowMs){
  const now=Number(nowMs)||Date.now(), today=caiDayKey(now);
  return (shifts||[]).filter(s=>s&&s.employeeId===empId&&s.clockInTs&&caiDayKey(s.clockInTs).slice(0,7)===monthKey)
    .sort((a,b)=>(a.clockInTs||0)-(b.clockInTs||0))
    .map(s=>{
      const day=caiDayKey(s.clockInTs), mins=s.clockOutTs?Math.round((s.clockOutTs-s.clockInTs)/60000):null;
      const flag=(mins!==null&&mins<30)?'short':((mins===null&&day<today)?'stale_open':'');
      return {id:s.id,day,clockInTs:s.clockInTs,clockOutTs:s.clockOutTs||null,mins,manual:!!s.manual,flag};
    });
}
function shiftMonthKeys(shifts,empId,nowMs){
  const set=new Set([caiDayKey(Number(nowMs)||Date.now()).slice(0,7)]);
  (shifts||[]).forEach(s=>{ if(s&&s.employeeId===empId&&s.clockInTs) set.add(caiDayKey(s.clockInTs).slice(0,7)); });
  return [...set].sort();
}
window.shiftMonthRows=shiftMonthRows; window.shiftMonthKeys=shiftMonthKeys;
function _recentShiftsHtml(emp,monthKey,openId){
  const keys=shiftMonthKeys(window.allShifts||[],emp.id);
  const mk=(monthKey&&keys.indexOf(monthKey)>=0)?monthKey:keys[keys.length-1];
  const i=keys.indexOf(mk);
  const [yy,mm]=mk.split('-').map(Number);
  const title=new Date(Date.UTC(yy,mm-1,15)).toLocaleDateString('ar-EG',{month:'long',year:'numeric',timeZone:'UTC'});
  const rows=shiftMonthRows(window.allShifts||[],emp.id,mk);
  const t=ts=>new Date(ts).toLocaleTimeString('ar-EG',{hour:'2-digit',minute:'2-digit',timeZone:'Africa/Cairo'});
  const wd=ts=>new Date(ts).toLocaleDateString('ar-EG',{weekday:'short',timeZone:'Africa/Cairo'});
  const nav='<div data-mk="'+mk+'" class="erShiftNav" style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px">'
    +'<button type="button" class="backBtn erShiftPrev" style="padding:6px 14px"'+(i<=0?' disabled':'')+'>‹</button>'
    +'<b style="font-size:14px">'+_empEsc(title)+' · '+rows.length+' يوم</b>'
    +'<button type="button" class="backBtn erShiftNext" style="padding:6px 14px"'+(i>=keys.length-1?' disabled':'')+'>›</button></div>';
  if(!rows.length) return nav+'<div class="er-info">مفيش حضور مسجّل في الشهر ده</div>';
  return nav+rows.map(r=>{
    const warn=r.flag==='short'?' <span style="color:var(--bad)">⚠️ '+r.mins+' د</span>':(r.flag==='stale_open'?' <span style="color:var(--bad)">⚠️ مفتوح</span>':'');
    const dur=r.mins!==null?(Math.floor(r.mins/60)+':'+String(r.mins%60).padStart(2,'0')):'';
    const isOpen=r.id===openId;
    return '<div class="erShiftRow" data-id="'+_empEsc(r.id)+'" style="border:1px solid '+(isOpen?'var(--bad)':(r.flag?'rgba(229,72,77,.45)':'var(--line)'))+';border-radius:11px;padding:8px 10px;margin-bottom:5px;cursor:pointer;background:'+(r.flag?'rgba(229,72,77,.06)':'transparent')+'">'
      +'<div style="display:flex;justify-content:space-between;gap:8px;font-size:13px">'
      +'<span><b>'+Number(r.day.slice(8,10))+'</b> '+_empEsc(wd(r.clockInTs))+(r.manual?' ✍️':'')+warn+'</span>'
      +'<span style="font-family:Space Grotesk,Cairo;direction:ltr">'+t(r.clockInTs)+' → '+(r.clockOutTs?t(r.clockOutTs):'—')+(dur?' <span style="color:var(--sub)">('+dur+')</span>':'')+'</span></div>'
      +(isOpen?'<div style="margin-top:8px" onclick="event.stopPropagation()">'
        +'<button type="button" class="erFixOut" data-id="'+_empEsc(r.id)+'" style="width:100%;padding:10px;margin-bottom:8px;border:1px solid var(--gold);border-radius:10px;background:transparent;color:var(--gold);font:800 13px Cairo;cursor:pointer">🕐 '+(r.clockOutTs?'عدّل وقت الانصراف':'سجّل وقت الانصراف')+'</button>'
        +'<input class="erVoidReason" placeholder="السبب (إجباري) — مثال: حد سجّلها بالغلط" style="width:100%;padding:9px;border-radius:9px;border:1px solid var(--line);background:var(--panel2);color:var(--ink);font-family:Cairo;margin-bottom:6px">'
        +'<button type="button" class="erVoidShift" data-id="'+_empEsc(r.id)+'" style="width:100%;padding:10px;border:none;border-radius:10px;background:var(--bad);color:#fff;font:800 13px Cairo;cursor:pointer">✖ إلغاء حضور يوم '+Number(r.day.slice(8,10))+'</button></div>':'')
      +'</div>';
  }).join('');
}
/* ربط الأحداث — مكان واحد (كان متكرر في مكانين) */
function _bindRecentShifts(emp,box,msg,monthKey,openId){
  if(!box) return;
  box.innerHTML=_recentShiftsHtml(emp,monthKey,openId);
  const nav=box.querySelector('.erShiftNav'), mk=nav?nav.dataset.mk:monthKey;
  const keys=shiftMonthKeys(window.allShifts||[],emp.id), i=keys.indexOf(mk);
  const pv=box.querySelector('.erShiftPrev'), nx=box.querySelector('.erShiftNext');
  if(pv) pv.onclick=()=>_bindRecentShifts(emp,box,msg,keys[i-1],null);
  if(nx) nx.onclick=()=>_bindRecentShifts(emp,box,msg,keys[i+1],null);
  box.querySelectorAll('.erShiftRow').forEach(r=>{ r.onclick=()=>_bindRecentShifts(emp,box,msg,mk,r.dataset.id===openId?null:r.dataset.id); });
  /* 🕐 v661: مشيت 6 ورجعت 7:30 داست «حضور» فاتسجّل انصراف 7:26 → المالك يصحح وقت المشي من هنا */
  box.querySelectorAll('.erFixOut').forEach(b=>{ b.onclick=async()=>{
    const okSaved = await ownerCloseShift(b.dataset.id);
    if(okSaved){ if(msg) msg.textContent='✅ اتعدّل وقت الانصراف'; setTimeout(()=>_bindRecentShifts(emp,box,msg,mk,null), 600); }
  }; });
  box.querySelectorAll('.erVoidShift').forEach(b=>{ b.onclick=()=>{
    const reason=String((box.querySelector('.erVoidReason')||{}).value||'').trim();
    if(!reason){ const inp=box.querySelector('.erVoidReason'); if(inp){ inp.style.borderColor='var(--bad)'; inp.focus(); } return; }
    voidShift(emp,b.dataset.id,msg,reason,()=>_bindRecentShifts(emp,box,msg,mk,null));
  }; });
}
function openManualShiftDialog(emp){
  document.getElementById('manualShiftOv')?.remove();
  const ov=document.createElement('div'); ov.id='manualShiftOv';
  ov.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.85);z-index:10030;overflow:auto;padding:18px 10px;';
  const today=todayStr();
  ov.innerHTML=`<div style="max-width:460px;margin:auto;background:var(--panel,#181820);border:1px solid var(--line);border-radius:18px;padding:18px;">
    <div style="font-size:18px;font-weight:900;margin-bottom:6px">✍️ تسجيل يوم شغل يدوي — ${_empEsc(emp.name)}</div>
    <p style="color:var(--sub);font-size:12px;margin:0 0 12px">للموظف اللي اشتغل والجهاز رفض يسجّل (إجازة معتمدة · جهاز واقع). بيتحسب في المرتب زي أي شيفت، ولو اليوم إجازته بيتحسب «اشتغل يوم إجازة». بيتسجّل باسمك في سجل الموظف.</p>
    <div class="employee-form-grid">
      <label>اليوم<input id="msDate" type="date" value="${today}" max="${today}"></label>
      <label>حضور<input id="msIn" type="time" value="10:00"></label>
      <label>انصراف<input id="msOut" type="time" value="18:00" disabled></label>
      <label>السبب<input id="msReason" placeholder="مثال: جت في إجازتها والجهاز رفض"></label>
    </div>
    <label style="display:flex;align-items:center;gap:8px;margin-top:10px;font-size:13px;font-weight:800"><input id="msOpen" type="checkbox" checked style="width:auto;margin:0"> لسه شغال — هو يسجّل انصرافه بنفسه من الجهاز</label>
    <div style="color:var(--sub);font-size:11px;margin-top:4px">للنهاردة بس: بتحضّره من الساعة اللي وصل فيها، والانصراف بيتسجّل عادي لما يمشي.</div>
    <div style="display:flex;gap:8px;margin-top:12px"><button id="msSave" class="confirmBtn" style="flex:2">تسجيل اليوم</button><button id="msClose" class="backBtn" style="flex:1">إلغاء</button></div>
    <div id="msMsg" class="field-err" style="margin-top:8px"></div></div>`;
  document.body.appendChild(ov);
  ov.querySelector('#msClose').onclick=()=>ov.remove();
  // 🟢 v654: «لسه شغال» = حضور بس (الانصراف من الجهاز) — متاح للنهاردة بس
  const _msSync=()=>{ const d=ov.querySelector('#msDate').value, op=ov.querySelector('#msOpen'); if(d!==today){ op.checked=false; op.disabled=true; } else op.disabled=false; ov.querySelector('#msOut').disabled=op.checked; ov.querySelector('#msSave').textContent=op.checked?'تسجيل الحضور':'تسجيل اليوم'; };
  ov.querySelector('#msDate').onchange=_msSync; ov.querySelector('#msOpen').onchange=_msSync; _msSync();
  ov.querySelector('#msSave').onclick=async()=>{
    const msg=ov.querySelector('#msMsg'); msg.textContent='';
    const d=ov.querySelector('#msDate').value, tin=ov.querySelector('#msIn').value, open=ov.querySelector('#msOpen').checked, tout=open?'':ov.querySelector('#msOut').value, reason=ov.querySelector('#msReason').value.trim();
    const plan=manualShiftPlan(emp,d,tin,tout,reason,window.allShifts||[],open?{open:true,today}:null);
    if(plan.error){ msg.textContent=plan.error; return; }
    try{
      await setDoc(doc(db,'sales_shifts',plan.id),plan.data,{merge:true});
      try{ await _employeeAudit(emp,'manual_shift',{dateKey:d,clockIn:tin,clockOut:tout||'لسه شغال — هيسجل انصرافه',reason}); }catch(_){}
      try{ (window.allShifts||[]).push(Object.assign({id:plan.id},plan.data)); }catch(_){}
      ov.remove(); document.getElementById('employeeRecordOv')?.remove();
      try{ renderAttendanceLists(); }catch(_){}
      alert(open ? ('اتسجّل حضور '+emp.name+' من '+tin+' ✅ — يسجّل انصرافه من الجهاز لما يمشي') : ('اتسجّل يوم '+d+' لـ'+emp.name+' ✅'));
    }catch(err){ console.error('manual shift',err); msg.textContent='تعذر التسجيل — '+(err&&err.message||''); }
  };
}
/* pure — متختبرة: بتبني مستند الشيفت اليدوي أو بترجّع خطأ */
function manualShiftPlan(emp,dateKey,tIn,tOut,reason,shifts,opt){
  if(!emp||!emp.id) return {error:'موظف'};
  if(!/^\d{4}-\d{2}-\d{2}$/.test(String(dateKey||''))) return {error:'اختار اليوم'};
  /* 🟢 v654: حضور بس — الموظف بيسجّل انصرافه بنفسه (اشتغل يوم إجازته والجهاز رفض يحضّره) */
  if(opt&&opt.open){
    if(dateKey!==(opt.today||todayStr())) return {error:'«لسه شغال» للنهاردة بس — لأي يوم فات اكتب الانصراف'};
    if(!/^\d{2}:\d{2}$/.test(tIn||'')) return {error:'اكتب وقت الحضور'};
    if(!String(reason||'').trim()) return {error:'اكتب السبب — بيتسجّل في سجل الموظف'};
    if((shifts||[]).some(s=>s&&s.employeeId===emp.id&&!s.clockOutTs&&!s.voided)) return {error:'الموظف عنده حضور مفتوح أصلًا'};
    if((shifts||[]).some(s=>s&&s.employeeId===emp.id&&caiDayKey(s.clockInTs)===dateKey)) return {error:'فيه حضور مسجّل لليوم ده أصلًا — ألغيه الأول لو غلط'};
    const [y,m,dd]=dateKey.split('-').map(Number), [h1,mi1]=tIn.split(':').map(Number);
    const clockInTs=caiStamp(y,m,dd,h1,mi1,0,0);
    if(clockInTs>Date.now()) return {error:'وقت الحضور لسه مجاش'};
    if(Date.now()-clockInTs>16*3600e3) return {error:'الحضور من أكتر من 16 ساعة — سجّل اليوم كامل بالانصراف'};
    const endHM=String((h1+8)%24).padStart(2,'0')+':'+String(mi1).padStart(2,'0');   // نهاية افتراضية (8 ساعات) — الانصراف الفعلي من الجهاز
    const id=attendanceDocId('shift',emp.id,dateKey+'_manual');
    return {id,open:true,data:{employeeId:emp.id,employeeName:emp.name,branch:emp.branch||window.currentBranch,clockInTs,clockOutTs:null,
      manual:true,manualOpen:true,manualBy:'owner',manualReason:String(reason).trim(),manualAt:Date.now(),
      scheduledStartTime:tIn,scheduledEndTime:endHM||null,
      lateMinutes:0,latePenalized:false,attendanceShiftMode:'manual'}};
  }
  if(!/^\d{2}:\d{2}$/.test(tIn||'')||!/^\d{2}:\d{2}$/.test(tOut||'')) return {error:'اكتب وقت الحضور والانصراف'};
  if(!String(reason||'').trim()) return {error:'اكتب السبب — بيتسجّل في سجل الموظف'};
  const [y,m,dd]=dateKey.split('-').map(Number);
  const [h1,mi1]=tIn.split(':').map(Number), [h2,mi2]=tOut.split(':').map(Number);
  const clockInTs=caiStamp(y,m,dd,h1,mi1,0,0);
  let clockOutTs=caiStamp(y,m,dd,h2,mi2,0,0);
  if(clockOutTs<=clockInTs) clockOutTs+=24*3600e3;           // شيفت بيعدّي نص الليل
  if(clockInTs>Date.now()) return {error:'اليوم لسه مجاش'};
  if((clockOutTs-clockInTs)>16*3600e3) return {error:'شيفت أطول من 16 ساعة — راجع الأوقات'};
  const dup=(shifts||[]).find(s=>s&&s.employeeId===emp.id&&caiDayKey(s.clockInTs)===dateKey);
  if(dup) return {error:'فيه حضور مسجّل لليوم ده أصلًا — ألغيه الأول لو غلط'};
  const id=attendanceDocId('shift',emp.id,dateKey+'_manual');
  return {id,data:{employeeId:emp.id,employeeName:emp.name,branch:emp.branch||window.currentBranch,clockInTs,clockOutTs,
    manual:true,manualBy:'owner',manualReason:String(reason).trim(),manualAt:Date.now(),
    lateMinutes:0,latePenalized:false,attendanceShiftMode:'manual'}};
}
window.manualShiftPlan=manualShiftPlan; window.openManualShiftDialog=openManualShiftDialog;
/* ✖ إلغاء حضور اتسجّل بالغلط (موظفة سجّلت لزميلتها اللي في إجازة). المستند بينتقل لـ sales_shifts_voided (أثر) وبيتشال —
   فكل الحسابات (مرتب/غياب/تأخير) بتستبعده لوحدها من غير ما نلمس أي دالة. رصيد تأخير مربوط بيه بيتشال معاه.
   v627: الثلاثة (نسخة الأرشيف + حذف الشيفت + حذف رصيد التأخير) في **batch واحد** — كانوا منفصلين،
   فلو النت وقع في النص كان ممكن يبقى الأرشيف اتكتب والشيفت لسه موجود. + السبب إجباري ومتسجل. */
async function voidShift(emp,shiftId,msg,reason,after){
  const s=(window.allShifts||[]).find(x=>x&&x.id===shiftId); if(!s) return;
  const why=String(reason||'').trim();
  if(!why){ if(msg){ msg.style.color='var(--bad)'; msg.textContent='اكتب السبب الأول'; } return; }
  try{
    let full=null; try{ const d=await getDoc(doc(db,'sales_shifts',shiftId)); if(d.exists()) full=d.data(); }catch(_){}   // v665: الصور مش في الذاكرة — الأرشيف ياخد المستند الأصلي
    const copy=Object.assign({},s,full||{},{voidedAt:Date.now(),voidedBy:'owner',voidReason:why}); delete copy.id;
    Object.keys(copy).forEach(k=>{ if(k.indexOf('_has_')===0) delete copy[k]; });
    const lateId=attendanceDocId('late',emp.id,shiftId);
    const b=writeBatch(db);
    b.set(doc(db,'sales_shifts_voided',shiftId),copy);
    b.delete(doc(db,'sales_shifts',shiftId));
    b.delete(doc(db,'sales_time_credit',lateId));
    await b.commit();
    try{ await _employeeAudit(emp,'void_shift',{shiftId,clockInTs:s.clockInTs,clockOutTs:s.clockOutTs||null,reason:why}); }catch(_){}
    // v628: كان بيشيل من window.allShifts بس — نسخة الموديول (اللي المرتب بيحسب منها) كانت بتفضل،
    // ورصيد التأخير فضل في الذاكرة. دلوقتي الاتنين بيتشالوا فورًا ومش هيرجعوا من الكاش.
    salesForgetRows('shifts',[shiftId]);
    salesForgetRows('credits',[lateId]);
    if(msg){ msg.style.color='var(--good)'; msg.textContent='اتلغى حضور يوم '+caiDayKey(s.clockInTs)+' ✅'; }
    try{ renderAttendanceLists(); }catch(_){}
    if(typeof after==='function') after();
  }catch(err){ console.error('void shift',err); if(msg){ msg.style.color='var(--bad)'; msg.textContent='تعذر الإلغاء — '+(err&&err.message||''); } }
}
window.voidShift=voidShift;

async function _saveOwnerAttendanceOverride(emp,kind,btn,msg){
  if(!emp || !btn || !msg) return false;
  const k=todayStr();
  const isLeave=kind==='leave';
  const field=isLeave?'leaveWorkOverrideDateKey':'reopenShiftDateKey';
  const patch=isLeave
    ? {leaveWorkOverrideDateKey:k,leaveWorkOverrideAt:Date.now(),leaveWorkOverrideBy:'owner'}
    : {reopenShiftDateKey:k,reopenShiftAt:Date.now(),reopenShiftBy:'owner'};
  const okText=isLeave?'تم السماح بالعمل في الإجازة اليوم ✅':'تم فتح حضور جديد لليوم فقط ✅';
  const busyText=isLeave?'جاري السماح بالعمل اليوم…':'جاري فتح حضور جديد اليوم…';
  const oldText=btn.textContent;
  btn.disabled=true;
  msg.style.color='var(--gold)';
  msg.textContent=busyText;
  try{
    if(!_auth.currentUser || _auth.currentUser.isAnonymous){
      const authed=await _tryAutoRelogin();
      if(!authed){
        const e=new Error('sales-auth-required'); e.code='unauthenticated'; throw e;
      }
    }
    await updateDoc(doc(db,'sales_employees',emp.id),patch);
    emp[field]=k;
    try{ await _employeeAudit(emp,isLeave?'allow_leave_work':'reopen_shift',{dateKey:k}); }catch(_auditErr){}
    msg.style.color='var(--good)';
    msg.textContent=okText;
    try{ renderAttendanceLists(); }catch(_renderErr){}
    return true;
  }catch(err){
    console.error('attendance owner override failed',kind,err);
    if(err && (err.code==='permission-denied'||err.code==='unauthenticated')) _scheduleSalesRelogin(0);
    msg.style.color='var(--bad)';
    msg.textContent=(err && (err.code==='permission-denied'||err.code==='unauthenticated'))
      ? 'تعذر التنفيذ لأن تسجيل دخول الفرع غير متصل — جاري إعادة الاتصال، حاول مرة أخرى.'
      : 'تعذر تنفيذ التعديل — تحقق من الإنترنت وحاول مرة أخرى.';
    return false;
  }finally{
    btn.disabled=false;
    btn.textContent=oldText;
  }
}
window._saveOwnerAttendanceOverride=_saveOwnerAttendanceOverride;

window.openEmployeeRecord = function(empId){
  const emp=(allEmployees||[]).find(e=>e.id===empId); if(!emp) return;
  const sum=_employeeSummary(emp);
  const _morningStart=((complianceCfg.shifts||{}).morning||{}).start||'صباحي';
  const _eveningStart=((complianceCfg.shifts||{}).evening||{}).start||'مسائي';
  document.getElementById('employeeRecordOv')?.remove();
  const ov=document.createElement('div'); ov.id='employeeRecordOv';
  ov.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.82);z-index:10020;overflow:auto;padding:18px 10px;';
  ov.innerHTML=`<div style="max-width:620px;margin:auto;background:var(--panel,#181820);border:1px solid var(--line);border-radius:20px;padding:18px;">
    <div style="display:flex;justify-content:space-between;gap:10px;align-items:center;margin-bottom:14px;"><div><div style="font-size:20px;font-weight:900">${_empEsc(emp.name)}</div><div style="color:var(--sub);font-size:12px">ملف الموظف · ${_empEsc(emp.branch||'بدون فرع')}</div></div><button id="erClose" class="backBtn">✕</button></div>
    <div class="employee-kpis"><div><b>${sum.shifts}</b><span>سجل حضور</span></div><div><b>${sum.points}</b><span>نقطة مسجلة</span></div><div><b>${Number(emp.baseSalary||0)}</b><span>الراتب الأساسي</span></div></div>
    <div class="employee-form-grid">
      <label>الاسم<input id="erName" value="${_empEsc(emp.name||'')}"></label>
      <label>الفرع<input id="erBranch" value="${_empEsc(emp.branch||'')}"></label>
      <label>الراتب الأساسي<input id="erSalary" type="number" min="0" value="${Number(emp.baseSalary||0)}"></label>
      <label>يوم الإجازة<select id="erDayOff">${DAY_NAMES.map((d,i)=>`<option value="${i}" ${String(emp.dayOff)===String(i)?'selected':''}>${d}</option>`).join('')}</select></label>
      <label>تاريخ التعيين<input id="erHire" type="date" value="${_empEsc(emp.hireDate||'')}"></label>
      <label>تتبع الحضور من<input id="erTrack" type="date" value="${_empEsc(emp.attendanceTrackingStart||'')}"></label>
      <label>كلمة مرور الموظف (4 أرقام)<input id="erPin" type="password" inputmode="numeric" maxlength="4" autocomplete="new-password" placeholder="اكتب 4 أرقام" value="${/^\d{4}$/.test(String(emp.pin||''))?_empEsc(String(emp.pin)):''}"><span style="display:block;margin-top:5px;font-size:11px;color:var(--sub)">${/^\d{4}$/.test(String(emp.pin||''))?'كلمة مرور معيّنة ✓':'لم يتم تعيين كلمة مرور'}</span></label>
      <label style="display:flex;align-items:center;gap:9px;min-height:48px;cursor:pointer"><input id="erNiqabAttendance" type="checkbox" ${emp.niqabAttendance===true?'checked':''} style="width:18px;height:18px;flex:0 0 auto"><span>تسجيل بالنقاب <small style="display:block;color:var(--sub);font-weight:600">الصورة تفضل إجبارية، من غير انتظار كشف الوجه</small></span></label>
      <label style="display:flex;align-items:center;gap:9px;min-height:48px;cursor:pointer"><input id="erFaceAttendanceExempt" type="checkbox" ${emp.faceAttendanceExempt===true?'checked':''} style="width:18px;height:18px;flex:0 0 auto"><span>استثناء من Face Attendance <small style="display:block;color:var(--sub);font-weight:600">PIN + صورة الحضور الحالية فقط. المنتقبة مستثناة تلقائيًا.</small></span></label>
      ${employeeHasDuplicatePin(emp)?'<div class="field-err" style="margin:6px 0">⚠️ الـPIN الحالي مكرر مع موظف آخر. غيّره عند أول فرصة.</div>':''}
      ${adminRole==='owner'?'<div style="display:flex;gap:7px;flex-wrap:wrap;margin:8px 0"><button type="button" id="erAllowLeaveWork" class="backBtn">السماح بالعمل في الإجازة اليوم</button><button type="button" id="erReopenShift" class="backBtn">فتح حضور جديد اليوم</button><button type="button" id="erResetFace" class="backBtn">إعادة تسجيل الوجه</button></div>':''}
      ${adminRole==='owner'?`<div style="margin:10px 0 4px;font-weight:900;font-size:13px">🗓️ الحضور</div><div style="display:flex;gap:7px;flex-wrap:wrap;margin:0 0 8px"><button type="button" id="erManualShift" class="backBtn">✍️ تسجيل يوم شغل يدوي</button></div><div style="color:var(--sub);font-size:11.5px;margin:0 0 6px">دوس على اليوم عشان تلغيه</div><div id="erRecentShifts"></div>`:''}
      <label style="display:flex;align-items:center;gap:9px;min-height:48px;cursor:pointer"><input id="erFlexibleMorningEvening" type="checkbox" ${emp.flexibleMorningEvening===true?'checked':''} style="width:18px;height:18px;flex:0 0 auto"><span>🔀 مرن صباحي/مسائي <small style="display:block;color:var(--sub);font-weight:600">السيستم يختار تلقائيًا الأقرب من ${_empEsc(_morningStart)} أو ${_empEsc(_eveningStart)}</small></span></label>
    </div>
    <div style="margin:14px 0 6px;font-weight:900">سجل تعديل الراتب</div>
    <div>${(Array.isArray(emp.salaryHistory)&&emp.salaryHistory.length)?emp.salaryHistory.slice().reverse().slice(0,8).map(x=>`<div class="er-info" style="margin-bottom:6px"><span>${x.at?new Date(x.at).toLocaleString('ar-EG'):'—'}</span><b>${Number(x.from||0).toLocaleString('ar-EG')} ← ${Number(x.to||0).toLocaleString('ar-EG')} ج.م</b></div>`).join(''):'<div class="empty">مفيش تعديلات راتب مسجلة</div>'}</div>
    <div style="font-size:11px;color:var(--sub);margin:10px 0;word-break:break-all">Employee ID: ${_empEsc(emp.id)}</div>
    <div style="display:flex;gap:8px;flex-wrap:wrap"><button id="erSave" class="confirmBtn" style="flex:2">حفظ التعديلات</button><button id="erDays" class="backBtn" style="flex:1">📅 سجل الأيام</button></div>
    <div id="erMsg" class="field-err" style="margin-top:8px"></div>
  </div>`;
  document.body.appendChild(ov);
  ov.querySelector('#erClose').onclick=()=>ov.remove();
  ov.addEventListener('click',e=>{if(e.target===ov)ov.remove();});
  ov.querySelector('#erDays').onclick=()=>{ try{ window.openAttendanceDaysDialog?.(emp.id, window.salaryPeriodKey || defaultPayPeriodKey(new Date())); }catch(e){ console.error(e); } };
  if(ov.querySelector('#erAllowLeaveWork')) ov.querySelector('#erAllowLeaveWork').onclick=()=>{
    const btn=ov.querySelector('#erAllowLeaveWork'), msg=ov.querySelector('#erMsg');
    _saveOwnerAttendanceOverride(emp,'leave',btn,msg);
  };
  if(ov.querySelector('#erReopenShift')) ov.querySelector('#erReopenShift').onclick=()=>{
    const btn=ov.querySelector('#erReopenShift'), msg=ov.querySelector('#erMsg');
    _saveOwnerAttendanceOverride(emp,'reopen',btn,msg);
  };
  /* 🗓️ v621 — المالك يسجّل يوم شغل بإيده (روان جت في إجازتها، الجهاز رفض، ومشيت) ويلغي حضور اتسجّل بالغلط. */
  if(ov.querySelector('#erManualShift')) ov.querySelector('#erManualShift').onclick=()=>openManualShiftDialog(emp);
  if(ov.querySelector('#erRecentShifts')) _bindRecentShifts(emp,ov.querySelector('#erRecentShifts'),ov.querySelector('#erMsg'),null,null);
  if(ov.querySelector('#erResetFace')) ov.querySelector('#erResetFace').onclick=async()=>{ if(!confirm('إعادة تسجيل الوجه في أول حضور/انصراف قادم؟'))return; await updateDoc(doc(db,'sales_employees',emp.id),{faceProfile:null,faceProfileUpdatedAt:Date.now()}); emp.faceProfile=null; ov.querySelector('#erMsg').style.color='var(--good)'; ov.querySelector('#erMsg').textContent='هيتعمل تسجيل وجه جديد تلقائيًا المرة الجاية ✅'; };
  ov.querySelector('#erSave').onclick=async()=>{
    const btn=ov.querySelector('#erSave'), msg=ov.querySelector('#erMsg'); msg.textContent='';
    const pin=String(ov.querySelector('#erPin')?.value||'').trim();
    const patch={
      name:ov.querySelector('#erName').value.trim(), branch:ov.querySelector('#erBranch').value.trim(),
      baseSalary:Number(ov.querySelector('#erSalary').value)||0, dayOff:ov.querySelector('#erDayOff').value,
      hireDate:ov.querySelector('#erHire').value||'', attendanceTrackingStart:ov.querySelector('#erTrack').value||'',
      niqabAttendance:!!ov.querySelector('#erNiqabAttendance')?.checked,
      faceAttendanceExempt:!!ov.querySelector('#erFaceAttendanceExempt')?.checked,
      flexibleMorningEvening:!!ov.querySelector('#erFlexibleMorningEvening')?.checked, updatedAt:Date.now()
    };
    if(!patch.name){msg.textContent='الاسم مطلوب';return;}
    if(!/^\d{4}$/.test(pin)){msg.textContent='كلمة المرور لازم تكون 4 أرقام';return;}
    const pinChanged=pin!==String(emp.pin||'');
    if(pinChanged){ const usedBy=activePinOwner(pin,emp.id); if(usedBy){msg.textContent='الـPIN مستخدم للموظف '+usedBy.name+' — اختار PIN مختلف';return;} patch.pin=pin; }
    btn.disabled=true; btn.textContent='بيتحفظ…';
    try{
      await updateDoc(doc(db,'sales_employees',emp.id),patch);
      const auditChanges={...patch}; delete auditChanges.pin;
      await _employeeAudit(emp,'update',{changes:auditChanges,pinChanged});
      msg.style.color='var(--good)';msg.textContent=pinChanged?'اتحفظت التعديلات وكلمة المرور الجديدة ✅':'اتحفظ ✅';
    }
    catch(err){msg.style.color='var(--bad)';msg.textContent='تعذر الحفظ';console.error(err);} finally{btn.disabled=false;btn.textContent='حفظ التعديلات';}
  };
};

async function softDeleteEmployee(emp){
  if(!emp || emp.deletedAt) return;
  const reason=prompt('سبب حذف الموظف؟ (مثال: اتضاف بالخطأ / تكرار)') || '';
  if(!confirm('هيتنقل الموظف لسجل المحذوفين ويمكن استرجاعه في أي وقت. تأكيد؟')) return;
  const ts=Date.now();
  await updateDoc(doc(db,'sales_employees',emp.id), { active:false, deletedAt:ts, deletedReason:reason, deletedByRole:adminRole||'owner' });
  await _employeeAudit(emp,'delete',{reason});
}
async function restoreDeletedEmployee(emp){
  if(!emp || !emp.deletedAt) return;
  if(!confirm('استرجاع '+emp.name+' بنفس الـID وكل بياناته القديمة؟')) return;
  await updateDoc(doc(db,'sales_employees',emp.id), { active:true, deletedAt:null, deletedReason:'', restoredAt:Date.now(), restoredByRole:adminRole||'owner' });
  await _employeeAudit(emp,'restore');
}

function renderDeletedEmployees(){
  const wrap=$('#deletedEmpList'); if(!wrap) return;
  const list=_employeeDeletedList();
  if(!list.length){wrap.innerHTML='<div class="empty">مفيش موظفين محذوفين</div>';return;}
  wrap.innerHTML=list.map(e=>`<div class="employee-card deleted"><div class="employee-main"><button class="employee-name-btn" data-open="${e.id}">${_empEsc(e.name)}</button><div class="employee-meta">${_empEsc(e.branch||'—')} · اتحذف ${new Date(e.deletedAt).toLocaleString('ar-EG')}</div>${e.deletedReason?`<div class="employee-meta">السبب: ${_empEsc(e.deletedReason)}</div>`:''}</div><button class="confirmBtnSmall" data-restore="${e.id}">↩ استرجاع</button></div>`).join('');
  wrap.querySelectorAll('[data-open]').forEach(b=>b.onclick=()=>window.openEmployeeRecord(b.dataset.open));
  wrap.querySelectorAll('[data-restore]').forEach(b=>b.onclick=async()=>{const e=allEmployees.find(x=>x.id===b.dataset.restore);try{await restoreDeletedEmployee(e);}catch(err){alert('تعذر الاسترجاع');console.error(err);}});
}

function renderAdminList(){
  const wrap=$('#empList'); if(!wrap) return;
  const current=_employeeCurrentList(), deleted=_employeeDeletedList();
  const q=String($('#empSearch')?.value||'').trim().toLowerCase(), filter=$('#empFilter')?.value||'all';
  const listed=current.filter(e=>{const hay=(String(e.name||'')+' '+String(e.branch||'')).toLowerCase();if(q&&!hay.includes(q))return false;if(filter==='withSalary'&&!(Number(e.baseSalary)>0))return false;if(filter==='noSalary'&&Number(e.baseSalary)>0)return false;return true;});
  if($('#empCountCurrent'))$('#empCountCurrent').textContent=current.length;if($('#empCountDeleted'))$('#empCountDeleted').textContent=deleted.length;if($('#empCountShown'))$('#empCountShown').textContent=listed.length;if($('#deletedEmpToggleMeta'))$('#deletedEmpToggleMeta').textContent=deleted.length?deleted.length+' موظف':'فارغ';
  if(!listed.length){wrap.innerHTML='<div class="empty">'+(q?'مفيش نتيجة مطابقة للبحث':'لسه مفيش موظفين حاليين')+'</div>';renderDeletedEmployees();return;}
  wrap.innerHTML=listed.map(e=>{const last=(allShifts||[]).filter(x=>x.employeeId===e.id&&x.clockInTs).sort((a,b)=>b.clockInTs-a.clockInTs)[0];return `<div class="employee-card"><div class="employee-main"><button class="employee-name-btn" data-open="${e.id}">${_empEsc(e.name)}</button><div class="employee-meta-line"><span class="emp-chip">${_empEsc(e.branch||'بدون فرع')}</span><span class="emp-chip ${Number(e.baseSalary)>0?'ok':'warn'}">${Number(e.baseSalary)>0?Number(e.baseSalary).toLocaleString('ar-EG')+' ج.م':'المرتب غير مسجل'}</span><span class="emp-chip">آخر حضور: ${last?new Date(last.clockInTs).toLocaleDateString('ar-EG'):'—'}</span></div></div><div class="employee-actions"><button class="backBtn" data-open="${e.id}">فتح الملف</button><button class="danger-soft" data-del="${e.id}">حذف</button></div></div>`;}).join('');
  wrap.querySelectorAll('[data-open]').forEach(btn=>btn.addEventListener('click',()=>window.openEmployeeRecord(btn.dataset.open)));wrap.querySelectorAll('[data-del]').forEach(btn=>btn.addEventListener('click',async()=>{const emp=allEmployees.find(e=>e.id===btn.dataset.del);try{await softDeleteEmployee(emp);}catch(err){alert('تعذر نقل الموظف للمحذوفين');console.error(err);}}));renderDeletedEmployees();
}
document.addEventListener('input',e=>{if(e.target&&e.target.id==='empSearch')renderAdminList();});
document.addEventListener('change',e=>{if(e.target&&e.target.id==='empFilter')renderAdminList();});
document.addEventListener('click',e=>{if(e.target&&e.target.closest&&e.target.closest('#deletedEmpToggle')){const a=$('#deletedEmpArea');if(a)a.style.display=a.style.display==='none'?'block':'none';}});
$('#addEmpBtn').addEventListener('click', async ()=>{
  const name = $('#newEmpName').value.trim();
  const errEl = $('#addEmpErr');
  errEl.textContent = '';
  if(!name){ errEl.textContent = 'اكتب اسم الموظف'; return; }
  try{
    // Attendance tracking starts from the moment they're added (used only to
    // put a floor on absence detection), completely separate from hireDate
    // (which the admin sets manually and only affects salary proration).
    const trackingStart = todayStr();
    const ref = await addDoc(empCol, { name, branch: (viewBranch==='__ALL__' ? window.currentBranch : viewBranch), attendanceTrackingStart: trackingStart, active:true, createdAt: Date.now() });
    await _employeeAudit({id:ref.id,name,branch:(viewBranch==='__ALL__'?window.currentBranch:viewBranch)}, 'create');
    $('#newEmpName').value = '';
  }catch(err){ errEl.textContent = 'حصل خطأ، حاول تاني'; console.error(err); }
});

// ---------- SCHEDULE (admin) ----------
const DAY_NAMES = ['الأحد','الإثنين','الثلاثاء','الأربعاء','الخميس','الجمعة','السبت'];

function renderScheduleList(){
  const wrap = $('#scheduleList');
  if(currentEmployeesFor(viewBranch).length === 0){ wrap.innerHTML = '<div class="empty">لسه مفيش موظفين</div>'; return; }
  wrap.innerHTML = currentEmployeesFor(viewBranch).map(e=> `
    <div class="emp-row" style="flex-wrap:wrap; gap:8px;">
      <div class="n">${e.name}</div>
      <div style="display:flex; align-items:center; gap:6px;">
        <span style="font-size:11px; color:var(--sub);">حضور</span>
        <input type="time" data-act="start" data-id="${e.id}" value="${e.scheduledStartTime || ''}"
          style="padding:8px; border-radius:8px; border:1px solid var(--line); background:var(--panel2); color:var(--ink); font-family:'Cairo';">
      </div>
      <div style="display:flex; align-items:center; gap:6px;">
        <span style="font-size:11px; color:var(--sub);">انصراف</span>
        <input type="time" data-act="end" data-id="${e.id}" value="${e.scheduledEndTime || ''}"
          style="padding:8px; border-radius:8px; border:1px solid var(--line); background:var(--panel2); color:var(--ink); font-family:'Cairo';">
      </div>
      <div style="display:flex; align-items:center; gap:6px;">
        <span style="font-size:11px; color:var(--sub);">يوم الإجازة</span>
        <select data-act="dayoff" data-id="${e.id}" style="padding:8px; border-radius:8px; border:1px solid var(--line); background:var(--panel2); color:var(--ink); font-family:'Cairo';">
          <option value="">بدون</option>
          ${DAY_NAMES.map((d,i)=> `<option value="${i}" ${String(e.dayOff)===String(i)?'selected':''}>${d}</option>`).join('')}
        </select>
      </div>
      <label style="display:flex;align-items:center;gap:7px;padding:7px 9px;border:1px solid var(--line);border-radius:9px;cursor:pointer">
        <input type="checkbox" data-act="flexshift" data-id="${e.id}" ${e.flexibleMorningEvening===true?'checked':''} style="width:17px;height:17px">
        <span style="font-size:11px;color:var(--ink)">🔀 مرن (${((complianceCfg.shifts||{}).morning||{}).start||'صباحي'} / ${((complianceCfg.shifts||{}).evening||{}).start||'مسائي'})</span>
      </label>
      <div style="display:flex; align-items:center; gap:6px;">
        <span style="font-size:11px; color:var(--sub);">حد أدنى نقط/أسبوع لاستحقاق المكافأة</span>
        <input type="number" min="0" data-act="minpoints" data-id="${e.id}" value="${e.minWeeklyPoints || ''}" placeholder="بدون حد"
          style="width:80px; padding:8px; border-radius:8px; border:1px solid var(--line); background:var(--panel2); color:var(--ink); font-family:'Space Grotesk';">
      </div>
      <div style="display:flex; align-items:center; gap:6px;">
        <span style="font-size:11px; color:var(--gold);">⏱️ ساعات الشيفت</span>
        <input type="number" min="4" max="14" step="0.5" data-act="shifthours" data-id="${e.id}" value="${e.shiftHours || ''}" placeholder="8"
          style="width:64px; padding:8px; border-radius:8px; border:1px solid var(--gold-dim); background:var(--panel2); color:var(--ink); font-family:'Space Grotesk';">
      </div>
      <div style="display:flex; align-items:center; gap:6px;">
        <span style="font-size:11px; color:var(--gold);">💰 ج/نقطة</span>
        <input type="number" min="0" step="0.1" data-act="ptrate" data-id="${e.id}" value="${(e.commissionPerPoint ?? '') === null ? '' : (e.commissionPerPoint ?? '')}" placeholder="زي الفرع"
          style="width:74px; padding:8px; border-radius:8px; border:1px solid var(--gold-dim); background:var(--panel2); color:var(--ink); font-family:'Space Grotesk';">
      </div>
      <div style="display:flex; align-items:center; gap:6px;">
        <span style="font-size:11px; color:var(--sub);">المرتب الأساسي/شهر</span>
        <input type="number" min="0" data-act="salary" data-id="${e.id}" value="${e.baseSalary || ''}" placeholder="بالجنيه"
          style="width:90px; padding:8px; border-radius:8px; border:1px solid var(--line); background:var(--panel2); color:var(--ink); font-family:'Space Grotesk';">
      </div>
      <div style="display:flex; align-items:center; gap:6px;">
        <span style="font-size:11px; color:var(--sub);">تاريخ التعيين</span>
        <input type="date" data-act="hiredate" data-id="${e.id}" value="${e.hireDate || ''}"
          style="padding:8px; border-radius:8px; border:1px solid var(--line); background:var(--panel2); color:var(--ink); font-family:'Cairo';">
      </div>
      <div style="display:flex; align-items:center; gap:6px;">
        <span style="font-size:11px; color:var(--gold);">📅 تتبع الحضور من</span>
        <input type="date" data-act="trackingstart" data-id="${e.id}" value="${e.attendanceTrackingStart || ''}"
          style="padding:8px; border-radius:8px; border:1px solid var(--gold-dim); background:var(--panel2); color:var(--ink); font-family:'Cairo';">
      </div>
    </div>
  `).join('');
  wrap.querySelectorAll('input[data-act="start"]').forEach(inp=>{
    inp.addEventListener('change', async ()=>{
      try{ await updateDoc(doc(db,'sales_employees', inp.dataset.id), { scheduledStartTime: inp.value }); }
      catch(err){ console.error('تعذر حفظ ميعاد الحضور', err); }
    });
  });
  wrap.querySelectorAll('input[data-act="end"]').forEach(inp=>{
    inp.addEventListener('change', async ()=>{
      try{ await updateDoc(doc(db,'sales_employees', inp.dataset.id), { scheduledEndTime: inp.value }); }
      catch(err){ console.error('تعذر حفظ ميعاد الانصراف', err); }
    });
  });
  wrap.querySelectorAll('input[data-act="flexshift"]').forEach(inp=>{
    inp.addEventListener('change', async ()=>{
      try{ await updateDoc(doc(db,'sales_employees', inp.dataset.id), { flexibleMorningEvening: inp.checked }); }
      catch(err){ inp.checked=!inp.checked; console.error('تعذر حفظ الشيفت المرن', err); }
    });
  });
  wrap.querySelectorAll('input[data-act="minpoints"]').forEach(inp=>{
    inp.addEventListener('change', async ()=>{
      const val = inp.value.trim() === '' ? null : parseInt(inp.value.trim());
      try{ await updateDoc(doc(db,'sales_employees', inp.dataset.id), { minWeeklyPoints: val }); }
      catch(err){ console.error('تعذر حفظ الحد الأدنى للنقط', err); }
    });
  });
  wrap.querySelectorAll('input[data-act="shifthours"]').forEach(inp=>{
    inp.addEventListener('change', async ()=>{
      const raw = inp.value.trim(); const v = raw === '' ? null : Number(raw);
      if(v !== null && !(v >= 4 && v <= 14)){ alert('ساعات الشيفت من 4 لـ 14 (أو سيبها فاضية = 8 ساعات)'); inp.value = ''; return; }
      try{ await updateDoc(doc(db,'sales_employees', inp.dataset.id), { shiftHours: (v === null || v === 8) ? null : v }); }
      catch(err){ console.error('تعذر حفظ ساعات الشيفت', err); }
    });
  });
  wrap.querySelectorAll('input[data-act="ptrate"]').forEach(inp=>{
    inp.addEventListener('change', async ()=>{
      const raw = inp.value.trim(); const v = raw === '' ? null : Number(raw);
      if(v !== null && !(v >= 0)){ alert('سعر النقطة رقم (أو سيبه فاضي = زي الفرع)'); inp.value = ''; return; }
      try{ await updateDoc(doc(db,'sales_employees', inp.dataset.id), { commissionPerPoint: v }); }
      catch(err){ console.error('تعذر حفظ سعر النقطة', err); }
    });
  });
  wrap.querySelectorAll('input[data-act="salary"]').forEach(inp=>{
    inp.addEventListener('change', async ()=>{
      const val = inp.value.trim() === '' ? null : parseFloat(inp.value.trim());
      const emp = allEmployees.find(e=> e.id === inp.dataset.id);
      const oldVal = emp ? (Number(emp.baseSalary)||0) : 0;
      const newVal = Number(val)||0;
      if(newVal === oldVal) return;
      const hist = (emp && Array.isArray(emp.salaryHistory) ? emp.salaryHistory.slice(-49) : []);
      hist.push({ from: oldVal, to: newVal, at: Date.now(), by: (_auth.currentUser && _auth.currentUser.email) || 'admin' });
      try{
        await updateDoc(doc(db,'sales_employees', inp.dataset.id), {
          baseSalary: val, salaryHistory: hist, salaryUpdatedAt: Date.now()
        });
      }
      catch(err){ console.error('تعذر حفظ المرتب', err); }
    });
  });
  wrap.querySelectorAll('input[data-act="hiredate"]').forEach(inp=>{
    inp.addEventListener('change', async ()=>{
      try{ await updateDoc(doc(db,'sales_employees', inp.dataset.id), { hireDate: inp.value || null }); }
      catch(err){ console.error('تعذر حفظ تاريخ التعيين', err); }
    });
  });
  wrap.querySelectorAll('input[data-act="trackingstart"]').forEach(inp=>{
    inp.addEventListener('change', async ()=>{
      try{ await updateDoc(doc(db,'sales_employees', inp.dataset.id), { attendanceTrackingStart: inp.value || null }); }
      catch(err){ console.error('تعذر حفظ تاريخ تتبع الحضور', err); }
    });
  });
  wrap.querySelectorAll('select[data-act="dayoff"]').forEach(sel=>{
    sel.addEventListener('change', async ()=>{
      const val = sel.value === '' ? null : parseInt(sel.value);
      try{ await updateDoc(doc(db,'sales_employees', sel.dataset.id), { dayOff: val }); }
      catch(err){ console.error('تعذر حفظ يوم الإجازة', err); }
    });
  });
}

// ---------- TASK ASSIGNMENT (admin) ----------
// 📅 مفتاح الأسبوع — **لازم يطابق Office حرف بحرف**، وإلا كل تطبيق يكتب
//    مستند أسبوع مختلف لنفس الأسبوع والتاريخ يتفرتك.
//    نفس القواعد: الأسبوع يبدأ السبت · فاصلة يوم الشغل 6 صباحًا ·
//    التوقيت ثابت على القاهرة (مش ساعة الجهاز).
const SL_WEEK_START = 6;      // 0=الأحد … 6=السبت
const SL_DAY_CUT    = 6;      // نفس الافتراضي بتاع pos_test_settings/day_cfg.startHour
const SL_TZ         = 'Africa/Cairo';
function slShopParts(ts){
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: SL_TZ, year:'numeric',
    month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hour12:false });
  const o = {};
  f.formatToParts(new Date(ts)).forEach(p=>{ o[p.type] = p.value; });
  return { y:+o.year, m:+o.month, d:+o.day, hh:+(o.hour === '24' ? '0' : o.hour) };
}
function slWeekStartMs(){
  let ms = Date.now();
  if(slShopParts(ms).hh < SL_DAY_CUT) ms -= 86400000;   // فجر السبت لسه جمعة شغلًا
  const p = slShopParts(ms);
  const todayUTC = Date.UTC(p.y, p.m - 1, p.d);
  const back = (new Date(todayUTC).getUTCDay() - SL_WEEK_START + 7) % 7;
  return todayUTC - back * 86400000;
}
function slWeekKey(){
  const d = new Date(slWeekStartMs());
  return 'w' + d.getUTCFullYear() + '-'
    + String(d.getUTCMonth() + 1).padStart(2,'0') + '-'
    + String(d.getUTCDate()).padStart(2,'0');
}
window.slWeekKey = slWeekKey;   // 🔑 القاعدة الذهبية: بلوكات <script> متعرفش const بعضها
function renderTaskAssignList(){
  const wrap = $('#taskAssignList');
  if(reviewEmployeesFor(viewBranch).length === 0){ wrap.innerHTML = '<div class="empty">لسه مفيش موظفين</div>'; return; }
  wrap.innerHTML = reviewEmployeesFor(viewBranch).map(e=>{
    const task = getCurrentTask(e.id);
    return `
    <div class="emp-row" style="flex-wrap:wrap;">
      <div class="n">${e.name}</div>
      <input type="text" data-id="${e.id}" placeholder="مثلاً: سكشن A" value="${task ? task.taskDescription.replace(/"/g,'&quot;') : ''}"
        style="flex:1; min-width:140px; padding:8px; border-radius:8px; border:1px solid var(--line); background:var(--panel2); color:var(--ink); font-family:'Cairo';">
      <button data-id="${e.id}" class="saveTaskBtn" style="border:none; background:var(--good); color:#fff; padding:8px 14px; border-radius:8px; font-family:'Cairo'; font-weight:700; font-size:12px; cursor:pointer;">حفظ</button>
    </div>`;
  }).join('');
  wrap.querySelectorAll('.saveTaskBtn').forEach(btn=>{
    btn.addEventListener('click', async ()=>{
      const input = wrap.querySelector(`input[data-id="${btn.dataset.id}"]`);
      const desc = input.value.trim();
      const emp = allEmployees.find(e=> e.id === btn.dataset.id);
      if(!desc || !emp) return;
      try{
        // 🔴 قبل كده: التاسك كان بيتكتب في `sales_tasks` بس — من غير `weekKey`
        //    ومن غير مستند أسبوع. فتطبيق Office (اللي بيقرا `sales_task_weeks`)
        //    مكانش بيشوف التاسكات المتحددة من هنا **خالص**، والخانة تفضل فاضية.
        //    دلوقتي بنكتب الاتنين بنفس شكل Office بالظبط.
        const wk = slWeekKey();
        const payload = {
          employeeId: btn.dataset.id, employeeName: emp.name, branch: emp.branch,
          taskDescription: desc, weekKey: wk, assignedAt: Date.now(), assignedBy: 'sales'
        };
        await setDoc(doc(db,'sales_tasks', btn.dataset.id), payload);
        await setDoc(doc(db,'sales_task_weeks', btn.dataset.id + '__' + wk), payload, { merge:true });
        btn.textContent = 'اتحفظت ✅';
        setTimeout(()=> btn.textContent = 'حفظ', 1500);
      }catch(err){ console.error('تعذر حفظ التاسك', err); }
    });
  });
}

// ---------- SUBMISSION REVIEW (admin) ----------
// Shows a small red dot on the settings gear whenever there's something
// awaiting admin action (currently: unconfirmed task submissions), so it's
// never missed even before opening the admin panel.
function updateGearBadge(){
  const badge = document.querySelector('#gearBadge');
  if(!badge) return;
  const branchEmpIds = new Set(window.employees.map(e=>e.id));
  const hasPending = submissions.some(s=> branchEmpIds.has(s.employeeId) && !s.confirmed && !s.rejected);
  badge.style.display = hasPending ? 'block' : 'none';
}

function renderPendingSubmissions(){
  const wrap = $('#pendingSubmissionsList');
  const branchEmpIds = new Set(reviewEmployeesFor(viewBranch).map(e=>e.id));
  const pending = allSubmissions.filter(s=> branchEmpIds.has(s.employeeId) && !s.confirmed && !s.rejected).sort((a,b)=> b.submittedAt-a.submittedAt);

  const badge = document.querySelector('#pendingBadge');
  if(badge){
    if(pending.length > 0){ badge.textContent = pending.length; badge.style.display = 'inline-flex'; }
    else{ badge.style.display = 'none'; }
  }

  if(pending.length === 0){ wrap.innerHTML = '<div class="empty">مفيش تنفيذات محتاجة تأكيد دلوقتي</div>'; return; }
  wrap.innerHTML = pending.map(s=>{
    const d = new Date(s.submittedAt);
    const time = d.toLocaleString('ar-EG',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
    return `
    <div class="subRow" data-id="${s.id}">
      <img src="${s.photoURL}" alt="task photo" class="lightboxable" style="cursor:pointer;">
      <div class="info">
        <div class="n">${s.employeeName} — ${s.taskDescription||'—'}</div>
        <div class="m">${time}</div>
      </div>
      <div style="display:flex; gap:6px;">
        <button class="confirmBtnSmall" data-act="confirm" data-id="${s.id}">✅ تأكيد</button>
        <button class="confirmBtnSmall" data-act="reject" data-id="${s.id}" style="background:var(--bad);">❌ رفض</button>
      </div>
    </div>`;
  }).join('');
  wrap.querySelectorAll('[data-act="confirm"]').forEach(btn=>{
    btn.addEventListener('click', async ()=>{
      try{ await updateDoc(doc(db,'sales_task_submissions', btn.dataset.id), { confirmed:true, confirmedAt: Date.now() }); }
      catch(err){ console.error('تعذر التأكيد', err); }
    });
  });
  wrap.querySelectorAll('[data-act="reject"]').forEach(btn=>{
    btn.addEventListener('click', async ()=>{
      if(!confirm('متأكد إنك عايز ترفض التنفيذ ده؟ الموظف هيشوف علامة رفض وهيقدر يصور تاني.')) return;
      try{ await updateDoc(doc(db,'sales_task_submissions', btn.dataset.id), { rejected:true, rejectedAt: Date.now(), confirmed:false }); }
      catch(err){ console.error('تعذر الرفض', err); }
    });
  });
  wrap.querySelectorAll('.lightboxable').forEach(img=>{
    img.addEventListener('click', ()=> openLightbox(img.src));
  });
}

function renderConfirmedSubmissions(){
  const wrap = $('#confirmedSubmissionsList');
  const branchEmpIds = new Set(reviewEmployeesFor(viewBranch).map(e=>e.id));
  const confirmed = allSubmissions.filter(s=> branchEmpIds.has(s.employeeId) && s.confirmed)
    .sort((a,b)=> b.submittedAt-a.submittedAt).slice(0,30);
  if(confirmed.length === 0){ wrap.innerHTML = '<div class="empty">لسه مفيش تنفيذات مؤكدة</div>'; return; }
  wrap.innerHTML = confirmed.map(s=>{
    const d = new Date(s.submittedAt); const _ph = s.photoURL ? `src="${s.photoURL}"` : `data-ph="sales_task_submissions|${s.id}|photoURL"`;
    const time = d.toLocaleString('ar-EG',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
    return `
    <div class="subRow">
      <img ${_ph} alt="task photo" class="lightboxable" style="cursor:pointer;">
      <div class="info">
        <div class="n">${s.employeeName} — ${s.taskDescription||'—'}</div>
        <div class="m">${time}</div>
      </div>
    </div>`;
  }).join('');
  wrap.querySelectorAll('.lightboxable').forEach(img=>{
    img.addEventListener('click', ()=> openLightbox(img.src));
  });
  loadRowPhotos(wrap);
}

/* 📷 v665 — الصور بتتقري من المستند وقت العرض بس (الكاش الأول، بعدين السيرفر)، واحدة ورا واحدة */
async function loadRowPhotos(box){
  const by=new Map();
  box.querySelectorAll('img[data-ph]').forEach(img=>{ const p=img.dataset.ph.split('|'), k=p[0]+'|'+p[1]; if(!by.has(k)) by.set(k,[]); by.get(k).push([img,p[2]]); img.removeAttribute('data-ph'); });
  for(const [k,list] of by){
    if(!box.isConnected) return;
    const p=k.split('|');
    try{ const d=await getDoc(doc(db,p[0],p[1])); const x=d.exists()?d.data():{}; list.forEach(([img,f])=>{ if(x[f]) img.src=x[f]; else img.replaceWith('—'); }); }
    catch(e){ list.forEach(([img])=> img.replaceWith('—')); }
  }
}

function openLightbox(src){
  $('#lightboxImg').src = src;
  $('#photoLightbox').classList.add('show');
}
$('#lightboxCloseBtn').addEventListener('click', ()=> $('#photoLightbox').classList.remove('show'));
$('#photoLightbox').addEventListener('click', (e)=>{
  if(e.target.id === 'photoLightbox') $('#photoLightbox').classList.remove('show');
});

// ---------- REWARDS LOG (admin) ----------
function renderRewardsList(){
  const wrap = $('#rewardsList');
  const branchEmpIds = new Set(reviewEmployeesFor(viewBranch).map(e=>e.id));
  const list = allRewards.filter(r=> branchEmpIds.has(r.employeeId)).sort((a,b)=> b.earnedAt-a.earnedAt);
  if(list.length === 0){ wrap.innerHTML = '<div class="empty">لسه محدش كسب مكافأة</div>'; return; }

  const byMonth = new Map();
  list.forEach(r=>{
    const key = new Date(r.earnedAt).toLocaleDateString('ar-EG', {month:'long', year:'numeric'});
    if(!byMonth.has(key)) byMonth.set(key, []);
    byMonth.get(key).push(r);
  });

  wrap.innerHTML = Array.from(byMonth.entries()).map(([monthKey, items])=>{
    const rows = items.map(r=>{
      const time = new Date(r.earnedAt).toLocaleDateString('ar-EG',{day:'2-digit',month:'2-digit'});
      return `<tr>
        <td>${time}</td><td>${r.employeeName}</td>
        <td>${r.type==='weekly'?'أسبوعية':'شهرية'}</td>
        <td>${r.periodLabel}</td>
        <td style="color:var(--gold); font-weight:700;">${r.amount} ج.م</td>
      </tr>`;
    }).join('');
    return `
    <div class="dayLogGroup">
      <div class="dayLogHead" data-group="${monthKey}">
        <span>${monthKey}</span>
        <span style="color:var(--gold);">${items.length} مكافأة <span class="chev">▾</span></span>
      </div>
      <div class="dayLogBody">
        <table class="logTable"><thead><tr><th>التاريخ</th><th>الموظف</th><th>النوع</th><th>الفترة</th><th>المبلغ</th></tr></thead><tbody>${rows}</tbody></table>
      </div>
    </div>`;
  }).join('');
  wireDayLogToggles(wrap);
}

// Shared toggle wiring for any collapsible day/month log group.
function wireDayLogToggles(wrap){
  wrap.querySelectorAll('.dayLogHead').forEach(head=>{
    head.addEventListener('click', ()=>{
      const body = head.nextElementSibling;
      const isOpen = body.classList.contains('open');
      body.classList.toggle('open', !isOpen);
      head.classList.toggle('open', !isOpen);
    });
  });
}

// ---------- FULL ATTENDANCE HISTORY (admin) ----------
function populateAttendanceEmpFilter(){
  const sel = $('#attendanceEmpFilter');
  if(!sel) return;
  const prev = sel.value || '__ALL__';
  const branchEmps = reviewEmployeesFor(viewBranch);
  sel.innerHTML = '<option value="__ALL__">كل الموظفين</option>' +
    branchEmps.map(e=> `<option value="${e.id}">${e.name}${viewBranch==='__ALL__' ? ' — '+(e.branch||'—') : ''}</option>`).join('');
  sel.value = branchEmps.some(e=>e.id===prev) || prev==='__ALL__' ? prev : '__ALL__';
}
$('#attendanceEmpFilter')?.addEventListener('change', renderAttendanceHistory);

function getAttendanceHistoryList(){
  // v603: history belongs to the attendance record itself. Do not hide old shifts
  // just because an employee was later deleted/removed from sales_employees.
  const branchEmpIds = new Set(reviewEmployeesFor(viewBranch).map(e=>e.id));
  const filterEmp = $('#attendanceEmpFilter') ? $('#attendanceEmpFilter').value : '__ALL__';
  const targetBranch=String(viewBranch||'').trim();
  return allShifts.filter(s=>{
    const shiftBranch=String((s&&s.branch)||'').trim();
    const inBranch=(viewBranch==='__ALL__') || shiftBranch===targetBranch || branchEmpIds.has(s.employeeId);
    return inBranch && (filterEmp==='__ALL__' || s.employeeId===filterEmp);
  }).sort((a,b)=> b.clockInTs - a.clockInTs);
}

function renderAttendanceHistory(){
  const wrap = $('#attendanceHistoryList');
  if(!wrap) return;
  populateAttendanceEmpFilter();
  const list = getAttendanceHistoryList().slice(0, 500);
  if(list.length === 0){ wrap.innerHTML = '<div class="empty">لسه مفيش سجل حضور</div>'; return; }

  const byDay = new Map();
  list.forEach(s=>{
    const key = new Date(s.clockInTs).toLocaleDateString('ar-EG', {day:'2-digit', month:'2-digit', year:'numeric'});
    if(!byDay.has(key)) byDay.set(key, []);
    byDay.get(key).push(s);
  });
  const dayKeys = Array.from(byDay.keys()).slice(0, 90);

  /* v665: صفوف اليوم وصوره بتتبني لما اليوم يتفتح — كان بيرسم 500 شيفت و1000 صورة مرة واحدة */
  const rowsOf = items => items.map(s=>{
      const inTime = new Date(s.clockInTs).toLocaleTimeString('ar-EG',{hour:'2-digit',minute:'2-digit'});
      const outTime = s.clockOutTs ? new Date(s.clockOutTs).toLocaleTimeString('ar-EG',{hour:'2-digit',minute:'2-digit'}) : '—';
      const duration = s.clockOutTs ? formatDuration(s.clockOutTs - s.clockInTs) : 'لسه شغال';
      const lateTxt = s.lateMinutes > 0 ? `${s.lateMinutes}د` : '—';
      const otTxt = s.overtimeMinutes > 0 ? `${s.overtimeMinutes}د` : '—';
      const inPhoto = s.clockInPhoto ? `<img src="${s.clockInPhoto}" class="lightboxable" style="width:32px; height:32px; border-radius:6px; object-fit:cover; cursor:pointer;">` : (s._has_clockInPhoto ? `<img data-ph="sales_shifts|${s.id}|clockInPhoto" class="lightboxable" style="width:32px; height:32px; border-radius:6px; object-fit:cover; cursor:pointer;">` : '—');
      const outPhoto = s.clockOutPhoto ? `<img src="${s.clockOutPhoto}" class="lightboxable" style="width:32px; height:32px; border-radius:6px; object-fit:cover; cursor:pointer;">` : (s._has_clockOutPhoto ? `<img data-ph="sales_shifts|${s.id}|clockOutPhoto" class="lightboxable" style="width:32px; height:32px; border-radius:6px; object-fit:cover; cursor:pointer;">` : '—');
      return `<tr>
        <td>${s.employeeName}</td><td>${inTime}</td><td>${outTime}</td>
        <td>${duration}</td>
        <td style="color:${s.lateMinutes>0?'var(--bad)':'var(--sub)'}">${lateTxt}</td>
        <td style="color:${s.overtimeMinutes>0?'var(--gold)':'var(--sub)'}">${otTxt}</td>
        <td>${inPhoto}</td>
        <td>${outPhoto}</td>
      </tr>`;
    }).join('');
  wrap.innerHTML = dayKeys.map(dayKey=>{
    const items = byDay.get(dayKey);
    return `
    <div class="dayLogGroup">
      <div class="dayLogHead" data-group="${dayKey}">
        <span>${dayKey}</span>
        <span style="color:var(--gold);">${items.length} سجل <span class="chev">▾</span></span>
      </div>
      <div class="dayLogBody">
        <div style="overflow-x:auto;"><table class="logTable"><thead><tr><th>الموظف</th><th>حضور</th><th>انصراف</th><th>المدة</th><th>تأخير</th><th>إضافي</th><th>صورة حضور</th><th>صورة انصراف</th></tr></thead><tbody></tbody></table></div>
      </div>
    </div>`;
  }).join('');

  wireDayLogToggles(wrap);
  wrap.querySelectorAll('.dayLogHead').forEach(head=> head.addEventListener('click', ()=>{
    const tb = head.nextElementSibling.querySelector('tbody'); if(tb.dataset.ready) return; tb.dataset.ready = '1';
    tb.innerHTML = rowsOf(byDay.get(head.dataset.group) || []);
    tb.querySelectorAll('.lightboxable').forEach(img=> img.addEventListener('click', ()=> openLightbox(img.src)));
    loadRowPhotos(tb);
  }));
}

$('#exportAttendanceCsvBtn')?.addEventListener('click', ()=>{
  const list = getAttendanceHistoryList();
  if(list.length === 0){ alert('لا توجد بيانات للتصدير'); return; }
  let csv = 'التاريخ,الموظف,وقت الحضور,وقت الانصراف,المدة بالدقايق,التأخير بالدقايق,الوقت الإضافي بالدقايق\n';
  list.forEach(s=>{
    const inD = new Date(s.clockInTs);
    const dateStr = inD.toLocaleDateString('ar-EG');
    const inTime = inD.toLocaleTimeString('ar-EG');
    const outTime = s.clockOutTs ? new Date(s.clockOutTs).toLocaleTimeString('ar-EG') : 'لسه شغال';
    const durationMin = s.clockOutTs ? Math.round((s.clockOutTs - s.clockInTs)/60000) : '';
    csv += `"${dateStr}","${s.employeeName}","${inTime}","${outTime}","${durationMin}","${s.lateMinutes||0}","${s.overtimeMinutes||0}"\n`;
  });
  const blob = new Blob(["\ufeff"+csv], { type:'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = 'attendance-' + window.currentBranch + '.csv';
  a.click();
  URL.revokeObjectURL(url);
});

// ---------- COMPREHENSIVE REPORT (admin) ----------
// ---------- WEEKLY AGGREGATE PERFORMANCE (admin) ----------
function computeWeekComposite(emp, weekStart, weekEnd){
  // 🎫 لو شرط المهام مسقّط للأسبوع ده، بنشيله من المتوسط خالص —
  //    مش بنحسبه 100% (ده كان هيرفع الدرجة بالغلط) ولا 0% (يظلمهم).
  const _tw = taskGateWaived({ start: weekStart, end: weekEnd }, 'weekly');
  const elapsedRequiredDays = countElapsedWorkDaysInRange(emp, weekStart, weekEnd);
  const daysPresent = allShifts.filter(s=> s.employeeId===emp.id && s.clockInTs >= weekStart.getTime() && s.clockInTs <= weekEnd.getTime()).length;
  const weekShifts = allShifts.filter(s=> s.employeeId===emp.id && s.clockInTs >= weekStart.getTime() && s.clockInTs <= weekEnd.getTime());
  const lateCount = weekShifts.filter(s=> (s.lateMinutes||0) > 0).length;
  const confirmedTasks = countConfirmedDaysInRange(emp.id, weekStart, weekEnd);
  const avgRating = computeAvgRatingInRange(emp.id, weekStart.getTime(), weekEnd.getTime());

  const attendancePct = elapsedRequiredDays > 0 ? Math.min(100, Math.round(daysPresent/elapsedRequiredDays*100)) : 100;
  const punctualityPct = daysPresent > 0 ? Math.round((daysPresent-lateCount)/daysPresent*100) : 100;
  const taskPct = elapsedRequiredDays > 0 ? Math.min(100, Math.round(confirmedTasks/elapsedRequiredDays*100)) : 100;
  const ratingPct = avgRating === null ? null : Math.round((avgRating-1)/3*100); // maps 1..4 scale to 0..100%
  const parts = _tw ? [attendancePct, punctualityPct] : [attendancePct, punctualityPct, taskPct];
  if(ratingPct !== null) parts.push(ratingPct);
  return Math.round(parts.reduce((a,b)=>a+b,0)/parts.length);
}

function buildWeeklyAggregateData(){
  const week = getWeekRange(new Date());
  return reviewEmployeesFor(viewBranch).map(e=>{
    const requiredDays = countRequiredWorkDaysInRange(e, week.start, week.end);
    const elapsedRequiredDays = countElapsedWorkDaysInRange(e, week.start, week.end);
    const daysPresent = allShifts.filter(s=> s.employeeId===e.id && s.clockInTs >= week.start.getTime() && s.clockInTs <= week.end.getTime()).length;
    const weekShifts = allShifts.filter(s=> s.employeeId===e.id && s.clockInTs >= week.start.getTime() && s.clockInTs <= week.end.getTime());
    const lateCount = weekShifts.filter(s=> (s.lateMinutes||0) > 0).length;
    const confirmedTasks = countConfirmedDaysInRange(e.id, week.start, week.end);
    const avgRating = computeAvgRatingInRange(e.id, week.start.getTime(), week.end.getTime());
    const composite = computeWeekComposite(e, week.start, week.end);

    return {
      name: e.name, requiredDays, elapsedRequiredDays, daysPresent, lateCount,
      confirmedTasks, avgRating, composite
    };
  });
}

function renderWeeklyAggregate(){
  const wrap = $('#weeklyAggregateList');
  if(!wrap) return;
  if(reviewEmployeesFor(viewBranch).length === 0){ wrap.innerHTML = '<div class="empty">لسه مفيش موظفين</div>'; return; }
  const data = buildWeeklyAggregateData();
  const rows = data.map(d=>{
    const color = d.composite >= 85 ? 'var(--good)' : d.composite >= 60 ? '#f2a93c' : 'var(--bad)';
    const ratingTxt = d.avgRating === null ? '—' : d.avgRating.toFixed(1)+'/4';
    return `
    <div class="overviewRow" style="grid-template-columns:1.3fr 0.7fr 0.7fr 0.7fr 0.8fr;">
      <div class="n">${d.name}</div>
      <div>حضور ${d.daysPresent}/${d.elapsedRequiredDays}</div>
      <div style="color:${d.lateCount>0?'var(--bad)':'var(--sub)'}">تأخير ${d.lateCount}</div>
      <div>تاسك ${d.confirmedTasks}/${d.elapsedRequiredDays}</div>
      <div style="font-weight:800; color:${color};">${d.composite}% (⭐${ratingTxt})</div>
    </div>`;
  }).join('');
  wrap.innerHTML = rows;
}

// ---------- MONTHLY PERFORMANCE TREND (admin) ----------
function populatePerfHistoryEmpSelect(){
  const sel = $('#perfHistoryEmpSelect');
  if(!sel) return;
  const prev = sel.value;
  sel.innerHTML = '<option value="">— اختار موظف —</option>' +
    reviewEmployeesFor(viewBranch).map(e=> `<option value="${e.id}">${e.name}</option>`).join('');
  if(reviewEmployeesFor(viewBranch).some(e=> e.id === prev)) sel.value = prev;
}
$('#perfHistoryEmpSelect')?.addEventListener('change', renderPerfHistory);

function buildMonthlyPerformanceData(empId, monthsBack){
  const emp = allEmployees.find(e=> e.id === empId);
  if(!emp) return [];
  const now = caiNow();                                // 🕒 القاهرة
  const results = [];
  for(let i=0; i<monthsBack; i++){
    const refDate = new Date(caiDayStart(now.getFullYear(), now.getMonth()+1-i, 1));
    const range = getMonthRange(refDate);
    const monthLabel = refDate.toLocaleDateString('ar-EG', {month:'long', year:'numeric'});

    const monthPoints = window.points.filter(p=> p.employeeId===empId && p.ts >= range.start.getTime() && p.ts <= range.end.getTime()).length;
    const avgRating = computeAvgRatingInRange(empId, range.start.getTime(), range.end.getTime());
    const confirmedTasks = countConfirmedDaysInRange(empId, range.start, range.end);
    const requiredDays = countRequiredWorkDaysInRange(emp, range.start, range.end);
    const monthShifts = allShifts.filter(s=> s.employeeId===empId && s.clockInTs >= range.start.getTime() && s.clockInTs <= range.end.getTime());
    const daysPresent = monthShifts.length;
    const lateCount = monthShifts.filter(s=> (s.lateMinutes||0) > 0).length;
    const monthRewards = allRewards.filter(r=> r.employeeId===empId && r.earnedAt >= range.start.getTime() && r.earnedAt <= range.end.getTime());
    const rewardTotal = monthRewards.reduce((s,r)=> s+r.amount, 0);
    const hasAnyActivity = monthPoints > 0 || daysPresent > 0;

    results.push({ monthLabel, monthPoints, avgRating, confirmedTasks, requiredDays, daysPresent, lateCount, rewardTotal, hasAnyActivity });
  }
  return results;
}

function renderPerfHistory(){
  populatePerfHistoryEmpSelect();
  const wrap = $('#perfHistoryList');
  if(!wrap) return;
  const empId = $('#perfHistoryEmpSelect').value;
  if(!empId){ wrap.innerHTML = '<div class="empty">اختار موظف من فوق عشان تشوف سجل أداءه</div>'; return; }

  const data = buildMonthlyPerformanceData(empId, 12).filter(d=> d.hasAnyActivity);
  if(data.length === 0){ wrap.innerHTML = '<div class="empty">لسه مفيش نشاط مسجل لهذا الموظف</div>'; return; }

  const rows = data.map((d,i)=>{
    const ratingTxt = d.avgRating === null ? '—' : d.avgRating.toFixed(1);
    const ratingColor = d.avgRating === null ? 'var(--sub)' : d.avgRating >= 3 ? 'var(--good)' : d.avgRating >= 2 ? '#f2a93c' : 'var(--bad)';
    // Simple trend arrow comparing this month's points to the previous (older) month shown.
    let trend = '';
    if(i < data.length - 1){
      if(d.monthPoints > data[i+1].monthPoints) trend = '<span style="color:var(--good);">▲</span>';
      else if(d.monthPoints < data[i+1].monthPoints) trend = '<span style="color:var(--bad);">▼</span>';
      else trend = '<span style="color:var(--sub);">—</span>';
    }
    return `<tr>
      <td>${d.monthLabel}</td>
      <td>${d.monthPoints} ${trend}</td>
      <td style="color:${ratingColor};">${ratingTxt}</td>
      <td>${d.confirmedTasks}/${d.requiredDays}</td>
      <td>${d.daysPresent}</td>
      <td style="color:${d.lateCount>0?'var(--bad)':'var(--sub)'}">${d.lateCount}</td>
      <td style="color:var(--gold); font-weight:700;">${d.rewardTotal} ج.م</td>
    </tr>`;
  }).join('');

  wrap.innerHTML = `<div style="overflow-x:auto;"><table class="logTable">
    <thead><tr><th>الشهر</th><th>النقط</th><th>متوسط التقييم</th><th>مهام مؤكدة</th><th>أيام حضور</th><th>تأخير</th><th>مكافآت</th></tr></thead>
    <tbody>${rows}</tbody>
  </table></div>`;
}

function buildFullReportData(){
  return reviewEmployeesFor(viewBranch).map(e=>{
    const empPoints = window.points.filter(p=> p.employeeId === e.id);
    const empSubs = allSubmissions.filter(s=> s.employeeId === e.id);
    const confirmedTasks = empSubs.filter(s=> s.confirmed).length;
    const rejectedTasks = empSubs.filter(s=> s.rejected).length;
    const empShifts = allShifts.filter(s=> s.employeeId === e.id);
    const daysPresent = empShifts.length;
    const lateCount = empShifts.filter(s=> (s.lateMinutes||0) > 0).length;
    const totalLateMin = empShifts.reduce((sum,s)=> sum + (s.lateMinutes||0), 0);
    const totalOvertimeMin = empShifts.reduce((sum,s)=> sum + (s.overtimeMinutes||0), 0);
    const empRewards = allRewards.filter(r=> r.employeeId === e.id);
    const totalRewardAmount = empRewards.reduce((sum,r)=> sum + r.amount, 0);
    const avgRatingHtml = computeAvgRatingFor(e.id);
    const avgRatingPlain = avgRatingHtml.replace(/<[^>]*>/g,'');
    return {
      name: e.name, totalPoints: sumPoints(empPoints), confirmedTasks, rejectedTasks,
      daysPresent, lateCount, totalLateMin, totalOvertimeMin,
      rewardsCount: empRewards.length, totalRewardAmount, avgRatingPlain
    };
  });
}

function renderFullReport(){
  const wrap = $('#fullReportList');
  if(!wrap) return;
  if(reviewEmployeesFor(viewBranch).length === 0){ wrap.innerHTML = '<div class="empty">لسه مفيش موظفين</div>'; return; }
  const data = buildFullReportData();
  const rows = data.map(d=> `<tr>
    <td>${d.name}</td>
    <td>${d.totalPoints}</td>
    <td>${d.confirmedTasks}</td>
    <td style="color:${d.rejectedTasks>0?'var(--bad)':'var(--sub)'}">${d.rejectedTasks}</td>
    <td>${d.daysPresent}</td>
    <td style="color:${d.lateCount>0?'var(--bad)':'var(--sub)'}">${d.lateCount} (${d.totalLateMin}د)</td>
    <td style="color:${d.totalOvertimeMin>0?'var(--gold)':'var(--sub)'}">${d.totalOvertimeMin}د</td>
    <td>${d.avgRatingPlain}</td>
    <td style="color:var(--gold); font-weight:700;">${d.rewardsCount} (${d.totalRewardAmount} ج.م)</td>
  </tr>`).join('');
  wrap.innerHTML = `<div style="overflow-x:auto;"><table class="logTable">
    <thead><tr>
      <th>الموظف</th><th>النقط</th><th>مهام مؤكدة</th><th>مهام مرفوضة</th>
      <th>أيام حضور</th><th>مرات تأخير</th><th>وقت إضافي</th><th>متوسط تقييم</th><th>المكافآت</th>
    </tr></thead>
    <tbody>${rows}</tbody>
  </table></div>`;
}

$('#exportFullReportCsvBtn')?.addEventListener('click', ()=>{
  const data = buildFullReportData();
  if(data.length === 0){ alert('لا توجد بيانات للتصدير'); return; }
  let csv = 'الموظف,إجمالي النقط,مهام مؤكدة,مهام مرفوضة,أيام حضور,مرات تأخير,إجمالي دقايق التأخير,إجمالي دقايق الوقت الإضافي,متوسط التقييم,عدد المكافآت,إجمالي مبلغ المكافآت\n';
  data.forEach(d=>{
    csv += `"${d.name}","${d.totalPoints}","${d.confirmedTasks}","${d.rejectedTasks}","${d.daysPresent}","${d.lateCount}","${d.totalLateMin}","${d.totalOvertimeMin}","${d.avgRatingPlain}","${d.rewardsCount}","${d.totalRewardAmount}"\n`;
  });
  const blob = new Blob(["\ufeff"+csv], { type:'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = 'full-report-' + window.currentBranch + '.csv';
  a.click();
  URL.revokeObjectURL(url);
});

// ---------- COMMISSION PER POINT (admin) ----------
function getMonthLabel(d){
  const c = cai(d != null ? d : Date.now());           // 🕒 الشهر بالقاهرة
  return c.getFullYear() + '-' + String(c.getMonth()+1).padStart(2,'0');
}

// ---------- 🛒 أوردرات الموظفين ----------
function _staffOrderAdvanceOnApprove(o){ return o.payMethod==='salary' ? (o.total||0) : 0; }
function _staffOrderAdvanceOnReject(o){ return o.payMethod==='salary' ? (o.fullTotal||0) : (o.discountAmount||0); }
window.renderTodayStaffOrders = function(){
  const tag = $('#todayStaffOrdersTag'); if(!tag) return;
  const dayStart = new Date(); dayStart.setHours(0,0,0,0);
  const today = (window.staffOrders||[]).filter(o=> o.ts >= dayStart.getTime() && o.branch === window.currentBranch && o.status !== 'rejected');
  const total = today.reduce((s,o)=> s + (o.total||0), 0);
  if(!today.length){ tag.style.display = 'none'; return; }
  tag.style.display = '';
  tag.textContent = '🛒 أوردرات الموظفين النهاردة: ' + total.toFixed(0) + ' ج.م (' + today.length + ')';
};
window.renderStaffOrdersPanel = function(){
  const pendWrap = $('#staffOrdersPending'), logWrap = $('#staffOrdersLog'), badge = $('#staffOrdersBadge');
  if(!pendWrap) return;
  const all = (window.staffOrders||[]).slice().sort((a,b)=> b.ts - a.ts);
  const scope = viewBranch==='__ALL__' ? all : all.filter(o=> o.branch === viewBranch);
  const pending = scope.filter(o=> o.status === 'pending');
  if(badge){ badge.style.display = pending.length ? '' : 'none'; badge.textContent = pending.length; }

  const payLbl = (o)=> o.payMethod==='salary' ? '📄 خصم من الراتب' : '💵 كاش';
  const dstr = (ts)=> new Date(ts).toLocaleDateString('ar-EG', {day:'2-digit', month:'short'}) + ' ' + new Date(ts).toLocaleTimeString('ar-EG', {hour:'2-digit', minute:'2-digit'});

  pendWrap.innerHTML = pending.length ? pending.map(o=>`
    <div class="emp-row" style="flex-wrap:wrap; border:1px solid rgba(192,132,252,.4); border-radius:12px; padding:10px; margin-bottom:8px;">
      <div style="flex:1; min-width:170px;">
        <div class="n">${o.employeeName||'؟'} <span style="color:var(--sub); font-size:10px;">· ${o.branch||''}</span></div>
        <div class="meta">🧾 ${o.invoiceNo||''} · ${dstr(o.ts)}</div>
        <div class="meta">${(o.fullTotal||0).toFixed(0)} ← <b style="color:var(--gold);">${(o.total||0).toFixed(0)} ج.م</b> (خصم ${o.discountPct||0}%) · ${payLbl(o)}</div>
      </div>
      <div style="display:flex; gap:6px;">
        <button class="confirmBtnSmall" data-soact="approve" data-id="${o.id}">✅ اعتماد</button>
        <button class="confirmBtnSmall" style="background:var(--bad);" data-soact="reject" data-id="${o.id}">❌ رفض</button>
      </div>
    </div>`).join('') : '<div class="empty">مفيش أوردرات مستنية 👌</div>';

  logWrap.innerHTML = scope.filter(o=> o.status !== 'pending').slice(0,30).map(o=>`
    <div class="emp-row" style="flex-wrap:wrap; opacity:.85;">
      <div class="n">${o.status==='approved'?'✅':'❌'} ${o.employeeName||'؟'}</div>
      <div class="meta">🧾 ${o.invoiceNo||''} · ${(o.total||0).toFixed(0)} ج.م · ${payLbl(o)} · ${dstr(o.decidedAt||o.ts)}${o.note?' · 📝 '+o.note:''}</div>
    </div>`).join('') || '<div class="empty">لسه مفيش سجل</div>';

  pendWrap.querySelectorAll('[data-soact]').forEach(btn=> btn.addEventListener('click', ()=> staffOrderDecide(btn.dataset.id, btn.dataset.soact)));
};
// 🛡️ ثغرة الازدواج: اعتماد الأوردر مرتين (دبل كليك أو جهازين في نفس اللحظة)
// كان بيسجل **سلفتين** بنفس المبلغ — خصم مضاعف من مرتب الموظفة.
// الحل: معاملة ذرية — القرار مش بيتسجل غير لو الأوردر لسه pending فعلًا
// على السيرفر، والسلفة بتتكتب جوه نفس المعاملة (يا الاتنين يا ولا حاجة).
let _soDeciding = new Set();
window.staffOrderDecide = async function(id, act){
  const o = (window.staffOrders||[]).find(x=> x.id === id); if(!o) return;
  if(o.status && o.status !== 'pending'){ alert('الأوردر ده اتقرر فيه خلاص (' + o.status + ')'); return; }
  if(_soDeciding.has(id)) return;   // ضغطة تانية والأولى شغالة
  let note = '';
  let adv = 0;
  if(act === 'approve'){
    adv = _staffOrderAdvanceOnApprove(o);
    const msg = o.payMethod==='salary'
      ? 'اعتماد أوردر ' + o.employeeName + '؟\nهيتسجل خصم راتب (سلفة): ' + adv.toFixed(0) + ' ج.م'
      : 'اعتماد أوردر ' + o.employeeName + '؟ (مدفوع كاش — مفيش خصم راتب)';
    if(!confirm(msg)) return;
  }else{
    note = prompt('سبب الرفض (اختياري):') || '';
    adv = _staffOrderAdvanceOnReject(o);
    const msg = 'رفض أوردر ' + o.employeeName + '؟\nهتتحاسب بالسعر الكامل — هيتسجل عليها سلفة: ' + adv.toFixed(0) + ' ج.م' + (o.payMethod==='salary' ? ' (قيمة الفاتورة كاملة)' : ' (فرق الخصم)');
    if(!confirm(msg)) return;
  }
  _soDeciding.add(id);
  try{
    await runTransaction(db, async (tx)=>{
      const ref = doc(db,'sales_staff_orders', id);
      const snap = await tx.get(ref);
      if(!snap.exists()) throw new Error('الأوردر مش موجود');
      const cur = snap.data().status || 'pending';
      if(cur !== 'pending') throw new Error('الأوردر اتقرر فيه من جهاز تاني (' + cur + ')');
      if(act === 'approve'){
        if(adv > 0) tx.set(doc(advancesCol), { employeeId:o.employeeId, employeeName:o.employeeName, branch:o.branch, amount:adv, date:todayStr(), ts:Date.now(), source:'staff_order', invoiceNo:o.invoiceNo||'' });
        tx.update(ref, { status:'approved', decidedAt: Date.now() });
      }else{
        if(adv > 0) tx.set(doc(advancesCol), { employeeId:o.employeeId, employeeName:o.employeeName, branch:o.branch, amount:adv, date:todayStr(), ts:Date.now(), source:'staff_order_reject', invoiceNo:o.invoiceNo||'', note });
        tx.update(ref, { status:'rejected', decidedAt: Date.now(), note });
      }
    });
  }catch(e){ alert('حصل خطأ: ' + (e.code||e.message)); }
  finally{ _soDeciding.delete(id); }
};

// ---------- 🧭 v366: تنقل موحّد ----------
// الطبقة القديمة كانت بتعمل شريط تبويبات ثاني فوق Control Center الجديد.
// نخلي الدوال موجودة للتوافق مع أي كود قديم، لكن من غير إنشاء UI ثاني.
let _adminTabsInited = false;
function initAdminTabs(){
  _adminTabsInited = true;
  const old = document.getElementById('adminTabBar');
  if(old) old.remove();
  try{ if(typeof window.syncSalesAdminRoleNav === 'function') window.syncSalesAdminRoleNav(); }catch(e){}
}
function showAdminTab(id){
  const map = { emps:'team', time:'approvals', tasks:'approvals', money:'payroll', orders:'approvals', reports:'performance', settings:'settings' };
  const next = map[id] || id || 'team';
  if(typeof window.showSalesAdminSection === 'function') window.showSalesAdminSection(next);
}
function _refreshAdminTabDots(){
  try{ if(typeof window.refreshSalesAdminNavBadges === 'function') window.refreshSalesAdminNavBadges(); }catch(e){}
}

function _refAppFor(branch){
  return /glow/i.test(branch||'') ? 'glow' : 'loyalty';
}
function _refUrl(emp, app){
  return 'https://www.echarpe.store/' + app + '/?src=emp-' + emp.id;
}
function _refIsActive(r){ return !r.status || r.status === 'active'; }
window.renderReferralPanel = function(){
  const wrap = $('#referralList'); if(!wrap) return;
  const emps = reviewEmployeesFor(viewBranch);
  if(!emps.length){ wrap.innerHTML = '<div class="empty">لسه مفيش موظفين</div>'; return; }
  const mr = getMonthRange(new Date());
  wrap.innerHTML = emps.map(e=>{
    const mine = (window.appReferrals||[]).filter(r=> r.employeeId===e.id);
    const month = mine.filter(r=> r.ts>=mr.start.getTime() && r.ts<=mr.end.getTime());
    const monthActive = month.filter(_refIsActive);
    const monthPending = month.length - monthActive.length;
    const monthAmt = monthActive.reduce((s,r)=> s+(r.amount||0), 0);
    return `<div class="emp-row" style="flex-wrap:wrap;">
      <div class="n">${e.name}</div>
      <div class="meta">📱 الشهر ده: ✅ ${monthActive.length} مفعّلة (${monthAmt} ج.م)${monthPending?` · ⏳ ${monthPending} مستنية أول شراء`:''} · الإجمالي: ${mine.filter(_refIsActive).length}</div>
      <button class="confirmBtnSmall" data-refqr="${e.id}">🎫 كود الدعوة</button>
    </div>`;
  }).join('');
  wrap.querySelectorAll('[data-refqr]').forEach(btn=> btn.addEventListener('click', ()=>{
    const emp = allEmployees.find(x=> x.id===btn.dataset.refqr); if(emp) showEmpReferralQR(emp);
  }));
};
window.showEmpReferralQR = function(emp){
  const old = document.getElementById('empQrOverlay'); if(old) old.remove();
  const app = _refAppFor(emp.branch || window.currentBranch);
  const ov = document.createElement('div');
  ov.id = 'empQrOverlay';
  ov.style.cssText = 'position:fixed; inset:0; background:rgba(0,0,0,.7); z-index:9999; display:flex; align-items:center; justify-content:center; padding:16px;';
  const build = (appId)=>{
    const url = _refUrl(emp, appId);
    const img = 'https://api.qrserver.com/v1/create-qr-code/?size=300x300&margin=2&data=' + encodeURIComponent(url);
    ov.querySelector('#empQrImg').src = img;
    ov.querySelector('#empQrApp').textContent = appId==='glow' ? 'Glow' : 'echarpe';
    ov._img = img; ov._app = appId;
  };
  ov.innerHTML = `<div style="background:#fff; color:#111; border-radius:16px; padding:20px; text-align:center; max-width:340px; width:100%;">
    <div style="font-weight:800; font-size:16px;">🎫 كود دعوة: ${emp.name}</div>
    <div style="color:#666; font-size:12px; margin:4px 0 10px;">تطبيق <span id="empQrApp"></span> — العميلة تمسحه بكاميرا موبايلها</div>
    <img id="empQrImg" style="width:230px; height:230px;">
    <div style="display:flex; gap:8px; margin-top:12px;">
      <button id="empQrPrint" style="flex:1; padding:11px; border-radius:9px; border:none; background:#1a7f37; color:#fff; font-weight:800; cursor:pointer;">🖨️ اطبع الكارت</button>
      <button id="empQrClose" style="flex:1; padding:11px; border-radius:9px; border:1px solid #ccc; background:#f5f5f5; color:#333; font-weight:700; cursor:pointer;">إغلاق</button>
    </div>
  </div>`;
  document.body.appendChild(ov);
  build(app);
  ov.querySelector('#empQrClose').onclick = ()=> ov.remove();
  ov.querySelector('#empQrPrint').onclick = ()=>{
    const w = window.open('', '_blank', 'width=420,height=560');
    w.document.write('<html dir="rtl"><head><meta charset="UTF-8"><style>body{font-family:Tahoma; text-align:center; padding:22px;} h2{margin:4px 0;} .n{font-size:15px; color:#444; margin-bottom:12px;} img{width:270px;} .g{margin-top:10px; font-weight:800; font-size:14px;}</style></head><body>'
      + '<h2>حمّلي تطبيق ' + (ov._app==='glow'?'Glow':'echarpe') + ' 📱</h2>'
      + '<div class="n">دعوة من: ' + emp.name + ' 💕</div>'
      + '<img src="' + ov._img + '">'
      + '<div class="g">🎁 فعّلي الإشعارات ومستنياكي مكافأة ترحيب!</div>'
      + '<script>var i=document.querySelector("img"); i.complete?print():i.onload=function(){print(); setTimeout(close,400);};<\/script></body></html>');
    w.document.close();
  };
};

// ---------- 🎯 عمولة التارجت (نسبة من المبيعات عند تحقيق تارجت الموظف/الفرع) ----------
let staffPointsCfg = null;
let _tgtCache = { month: null, rows: [], loading: false };
async function loadTargetData(){
  // 📅 على فترة القبض المختارة — كانت مربوطة بالشهر الجاري، فلما بقينا
  //    نصرف شهر 7 في أغسطس كان هيقارن مبيعات أغسطس بتارجت يوليو.
  const mKey = window.salaryPeriodKey || defaultPayPeriodKey(new Date());
  const _tp = String(mKey).split('-').map(Number);
  const mr = { start: new Date(_tp[0], _tp[1]-1, 1, 0,0,0,0), end: new Date(_tp[0], _tp[1], 0, 23,59,59,999) };
  if(_tgtCache.loading || _tgtCache.month === mKey) return;
  _tgtCache.loading = true;
  try{
    const cfgSnap = await getDoc(doc(db, 'pos_test_settings', 'staff_points'));
    staffPointsCfg = cfgSnap.exists() ? cfgSnap.data() : null;
    if(staffPointsCfg && staffPointsCfg.targetEnabled && (staffPointsCfg.commissionPct||0) > 0){
      // 🔻 بحد أعلى كمان — من غيره الاستعلام بيسحب كل الفواتير من أول الفترة
      //    لآخر الزمن (قراءات كتير + أرقام غلط للشهور القديمة)
      const qs = await getDocs(query(collection(db, 'pos_test_sales'),
        where('createdAt', '>=', Timestamp.fromMillis(mr.start.getTime())),
        where('createdAt', '<=', Timestamp.fromMillis(mr.end.getTime()))));
      _tgtCache.rows = qs.docs.map(d=>{ const s=d.data(); return {
        branch: s.branch||'', total: +s.total||0,
        sellerId: s.sellerEmployeeId || '', reversed: !!s.reversed
      };}).filter(r=> !r.reversed);
    } else { _tgtCache.rows = []; }
    _tgtCache.month = mKey;
  }catch(e){ console.warn('target data', e); }
  _tgtCache.loading = false;
  renderCommissionPanel();
  if(adminUnlocked) renderSalaryPanel();
}
function _targetInfoFor(emp){
  const cfg = staffPointsCfg;
  if(!cfg || !cfg.targetEnabled || !(cfg.commissionPct>0) || !(cfg.targetAmount>0)) return null;
  const empSales = _tgtCache.rows.filter(r=> r.sellerId===emp.id).reduce((s,r)=> s+r.total, 0);
  const branchSales = _tgtCache.rows.filter(r=> r.branch===emp.branch).reduce((s,r)=> s+r.total, 0);
  const basis = cfg.targetScope==='branch' ? branchSales : empSales;
  const achieved = basis >= cfg.targetAmount;
  const amount = achieved ? Math.round(empSales * cfg.commissionPct) / 100 : 0;  // pct% من مبيعات الموظفة نفسها
  return { empSales, branchSales, basis, achieved, amount,
    scopeLabel: cfg.targetScope==='branch' ? 'الفرع' : 'الموظفة',
    targetAmount: cfg.targetAmount, pct: cfg.commissionPct };
}
/* 📅 قائمة اختيار فترة القبض — نفس المفتاح لشاشتي المرتبات والعمولات
   عشان اللي بيصرف مرتب شهر 7 يشوف نقط شهر 7 قدامه مش نقط الشهر الجاري. */
function _renderPeriodPicker(selId, activeKey){
  const sel = document.getElementById(selId);
  if(!sel) return;
  const opts = payPeriodOptions(new Date(), 8);
  if(opts.indexOf(activeKey) < 0) opts.unshift(activeKey);
  const wanted = opts.map(k=>{
    const isDue = (k === defaultPayPeriodKey(new Date()));
    return '<option value="' + k + '">' + payPeriodLabelAr(k) + (isDue ? ' — المستحق دلوقتي' : '') + '</option>';
  }).join('');
  if(sel.dataset.built !== wanted.length + '|' + opts[0]){
    sel.innerHTML = wanted;
    sel.dataset.built = wanted.length + '|' + opts[0];
  }
  if(sel.value !== activeKey) sel.value = activeKey;
  if(!sel.dataset.bound){
    sel.dataset.bound = '1';
    sel.addEventListener('change', ()=>{
      window.salaryPeriodKey = sel.value;
      try{ renderSalaryPanel(); }catch(e){}
      try{ renderCommissionPanel(); }catch(e){}
    });
  }
}
window._renderPeriodPicker = _renderPeriodPicker;

/* 🗓️ سجل أيام الشغل — ده اللي بيقوم مقام جهاز البصمة.
   بيعرض كل يوم اتسجّل فيه حضور بالتاريخ واسم اليوم وأول دخول وآخر خروج،
   وبيعلّم أيام الإجازة اللي اشتغلتها. */
window.openAttendanceDaysDialog = function(empId, periodKey){
  const emp = (window.allEmployees || []).find(e=> e.id === empId); if(!emp) return;
  const pk = periodKey || window.salaryPeriodKey || defaultPayPeriodKey(new Date());
  const range = payPeriodRange(pk);
  const rows = attendedDaysDetail(empId, range.start, range.end, emp);
  const calc = emp.baseSalary ? computeSalary(emp, range.start, range.end) : null;
  const DOW = ['الأحد','الاتنين','التلات','الأربع','الخميس','الجمعة','السبت'];
  const hm = (ts)=> ts ? new Date(ts).toLocaleTimeString('ar-EG',{hour:'2-digit',minute:'2-digit'}) : '—';
  const body = rows.length ? rows.map(r=>{
    const d = r.key.split('-');
    return '<tr>'
      + '<td style="text-align:right;">' + d[2] + '/' + d[1] + ' · ' + DOW[r.dow] + (r.isDayOff ? ' <span style="color:#22c55e;">🎁 إجازته</span>' : '') + '</td>'
      + '<td>' + hm(r.inTs) + '</td>'
      + '<td>' + (r.outTs ? hm(r.outTs) : '<span style="color:#f59e0b;">مقفلش</span>') + '</td>'
      + '</tr>';
  }).join('') : '<tr><td colspan="3" style="text-align:center; color:#9aa;">مفيش أي يوم حضور في الفترة دي</td></tr>';
  const offWorked = rows.filter(r=> r.isDayOff).length;
  const old = document.getElementById('attDaysOv'); if(old) old.remove();
  const ov = document.createElement('div');
  ov.id = 'attDaysOv';
  ov.style.cssText = 'position:fixed; inset:0; background:rgba(0,0,0,.78); z-index:9999; display:flex; align-items:flex-start; justify-content:center; padding:18px 10px; overflow-y:auto;';
  ov.innerHTML = '<div style="background:var(--card,#1d1d27); border:1px solid rgba(255,255,255,.12); border-radius:16px; padding:16px; max-width:420px; width:100%;">'
    + '<div style="font-weight:800; font-size:15px; text-align:center;">🗓️ أيام شغل ' + emp.name + '</div>'
    + '<div style="color:var(--sub,#9aa); font-size:12px; text-align:center; margin:4px 0 10px;">' + payPeriodLabelAr(pk) + ' · الحساب ' + (calc ? (calc.attendanceStartKey + ' ← ' + calc.attendanceEndKey) : '') + '</div>'
    + '<div style="display:flex; gap:8px; justify-content:center; flex-wrap:wrap; margin-bottom:10px;">'
      + '<div style="background:rgba(34,197,94,.15); padding:7px 11px; border-radius:9px; font-weight:800;">اشتغل ' + rows.length + ' يوم</div>'
      + (calc ? '<div style="background:rgba(255,255,255,.07); padding:7px 11px; border-radius:9px;">المطلوب ' + calc.elapsedWorkDays + '</div>' : '')
      + (calc && calc.absenceDays > 0 ? '<div style="background:rgba(239,68,68,.15); padding:7px 11px; border-radius:9px;">غياب ' + calc.absenceDays + '</div>' : '')
      + (offWorked > 0 ? '<div style="background:rgba(250,204,21,.15); padding:7px 11px; border-radius:9px;">🎁 اشتغل ' + offWorked + ' يوم إجازة</div>' : '')
    + '</div>'
    /* 🗓️ v609 — إجازته الفعلية في الفترة (بعد أي تبديل معتمد) + الغياب اللي
       كان بإذن. من غير السطرين دول المالك مش قادر يفرق بين غياب بإذن وغياب
       من غير إذن، ولا يعرف إن التبديل نقل الإجازة ليوم تاني. */
    + (calc && calc.dayOffDates && calc.dayOffDates.length
        ? '<div style="font-size:11.5px; color:var(--sub,#9aa); margin:-4px 0 8px; text-align:center;">🎁 إجازته في الفترة: ' + calc.dayOffDates.join(' · ') + '</div>'
        : '')
    + (calc && calc.absenceDates && calc.absenceDates.some(function(x){ return x && x.approved; })
        ? '<div style="font-size:11.5px; color:#f59e0b; margin:-2px 0 8px; text-align:center;">📩 غياب بإذن معتمد (بيتخصم برضه حسب سياسة المحل): '
          + calc.absenceDates.filter(function(x){ return x && x.approved; }).map(function(x){ return x.date; }).join(' · ') + '</div>'
        : '')
    /* 🗓️ تفصيل الأسابيع — ده اللي بيشرح الخصم. من غيره الرقم بيبان
       عشوائي والمالك مش قادر يراجعه قدام الموظفة. */
    + (calc && calc.weekRows && calc.weekRows.length
        ? '<div style="margin:4px 0 10px;">'
          + '<div style="font-weight:800; font-size:12.5px; margin-bottom:5px;">🗓️ الأسابيع (السبت→الجمعة) — يوم إجازة لكل أسبوع</div>'
          + '<table style="width:100%; font-size:12px; border-collapse:collapse;">'
          + '<tr style="color:var(--sub,#9aa);"><th style="text-align:right;">الأسبوع</th><th>مطلوب</th><th>حضر</th><th>الفرق</th></tr>'
          + calc.weekRows.map(function(w){
              const diff = w.shortfall > 0
                ? '<span style="color:#ef4444; font-weight:800;">−' + w.shortfall + '</span>'
                : (w.surplus > 0 ? '<span style="color:#22c55e; font-weight:800;">+' + w.surplus + '</span>' : '—');
              const wd = w.week.split('-');
              return '<tr><td style="text-align:right;">' + wd[2] + '/' + wd[1]
                + (w.complete ? '' : ' <span style="color:var(--sub,#9aa); font-size:10.5px;">(ناقص)</span>')
                + '</td><td style="text-align:center;">' + w.required + '</td>'
                + '<td style="text-align:center;">' + w.attended + '</td>'
                + '<td style="text-align:center;">' + diff + '</td></tr>';
            }).join('')
          + '</table></div>'
        : '')
    /* 📊 القديم جنب الجديد — عشان المالك يشوف الفرق بعينه قبل ما يصرف.
       الحساب القديم كان بيدي ٤ أيام غياب مجانية فوق الإجازات. */
    + (calc && calc.legacyExtraOffDays !== calc.extraOffDays
        ? '<div style="background:rgba(250,204,21,.12); border:1px solid rgba(250,204,21,.4);'
          + ' border-radius:10px; padding:9px 11px; margin-bottom:10px; font-size:11.5px; line-height:1.7;">'
          + '⚠️ <b>الحساب اتغيّر</b><br>'
          + 'بالنظام القديم: خصم <b>' + calc.legacyExtraOffDays + '</b> يوم ('
          + calc.legacyDeduction.toFixed(0) + ' ج.م)<br>'
          + 'بالقاعدة الجديدة: خصم <b>' + calc.extraOffDays + '</b> يوم ('
          + calc.deductionAmount.toFixed(0) + ' ج.م)<br>'
          + '<span style="opacity:.85;">القديم كان بيدي ٤ أيام غياب مجانية فوق الإجازات.</span></div>'
        : '')
    + '<table style="width:100%; font-size:12.5px; border-collapse:collapse;">'
      + '<tr style="color:var(--sub,#9aa);"><th style="text-align:right;">اليوم</th><th>دخول</th><th>خروج</th></tr>'
      + body
    + '</table>'
    + '<div style="color:var(--sub,#9aa); font-size:11px; margin-top:10px; line-height:1.6;">القاعدة: <b>يوم إجازة لكل أسبوع</b> (السبت→الجمعة). أي يوم زيادة في نفس الأسبوع بيتخصم — حتى لو الإجازة معتمدة. واشتغال يوم الإجازة بياخد عليه يوم زيادة في المرتب بشرط الشيفت ≥ 8 ساعات.</div>'
    + '<button onclick="document.getElementById(\'attDaysOv\').remove()" class="backBtn" style="width:100%; margin-top:12px; padding:11px; border-radius:10px;">إغلاق</button>'
  + '</div>';
  document.body.appendChild(ov);
};
/* ⭐ مستحقات العمولة لفترة — **دالة واحدة** بتستخدمها شاشة العمولات
   وشاشة صرف المرتب مع بعض. قبل كده كل شاشة كانت هتحسب لوحدها، وأول ما
   النقط بقت بتتصرف مع المرتب كان أي فرق في المعادلة = صرف مرتين. */
function commissionDueFor(emp, monthKey){
  const mp = String(monthKey || '').split('-').map(Number);
  const range = { start: new Date(mp[0], mp[1]-1, 1, 0,0,0,0), end: new Date(mp[0], mp[1], 0, 23,59,59,999) };
  const paid = (allCommissionPayments || []).filter(p=> p.employeeId === emp.id && p.monthLabel === monthKey);

  const ptsTotal = sumPoints((window.points || []).filter(p=> p.employeeId === emp.id
    && p.ts >= range.start.getTime() && p.ts <= range.end.getTime()));
  const ptsPaidDocs = paid.filter(p=> p.type !== 'referrals' && p.type !== 'target');
  const ptsPaid = ptsPaidDocs.reduce((s,p)=> s + (Number(p.pointsCount)||0), 0);
  const ptsPaidAmt = Math.round(ptsPaidDocs.reduce((s,p)=> s + (Number(p.commissionAmount)||0), 0) * 100)/100;
  const ptsDue = Math.max(0, Math.round((ptsTotal - ptsPaid) * 100)/100);
  const branchCfg = (typeof allSettingsByBranch!=='undefined' && allSettingsByBranch)
    ? allSettingsByBranch[String(emp.branch||'').trim()] : null;
  const pointRate = (typeof empPointRate === 'function' && empPointRate(emp) !== null) ? empPointRate(emp) : branchCfg && Object.prototype.hasOwnProperty.call(branchCfg,'commissionPerPoint')
    ? (Number(branchCfg.commissionPerPoint)||0)
    : ((typeof allSettingsByBranch==='undefined' || String(emp.branch||'').trim()===String((typeof window!=='undefined'&&window.currentBranch)||'').trim()) ? (Number(commissionPerPoint)||0) : 0);
  const ptsDueAmt = Math.round(ptsDue * pointRate * 100)/100;

  const refsAll = (window.appReferrals || []).filter(r=> r.employeeId === emp.id
    && r.ts >= range.start.getTime() && r.ts <= range.end.getTime() && _refIsActive(r));
  const refPaidDocs = paid.filter(p=> p.type === 'referrals');
  const refPaidCount = refPaidDocs.reduce((s,p)=> s + (Number(p.pointsCount)||0), 0);
  const refPaidAmt = Math.round(refPaidDocs.reduce((s,p)=> s + (Number(p.commissionAmount)||0), 0) * 100)/100;
  const refAllAmt = Math.round(refsAll.reduce((s,r)=> s + (Number(r.amount)||0), 0) * 100)/100;
  const refDueCount = Math.max(0, refsAll.length - refPaidCount);
  const refDueAmt = Math.round(Math.max(0, refAllAmt - refPaidAmt) * 100)/100;

  const tgt = _targetInfoFor(emp);
  const tgtStale = (_tgtCache.month !== monthKey);   // بيانات الفترة لسه بتتحمّل
  const tgtPaidAmt = Math.round(paid.filter(p=> p.type === 'target')
    .reduce((s,p)=> s + (Number(p.commissionAmount)||0), 0) * 100)/100;
  const tgtDueAmt = (tgt && tgt.achieved && !tgtStale) ? Math.round(Math.max(0, tgt.amount - tgtPaidAmt)*100)/100 : 0;

  return { range, ptsTotal, ptsPaid, ptsPaidAmt, ptsDue, ptsDueAmt,
           refsCount: refsAll.length, refAllAmt, refPaidCount, refPaidAmt, refDueCount, refDueAmt,
           tgt, tgtStale, tgtPaidAmt, tgtDueAmt,
           totalDue: Math.round((ptsDueAmt + refDueAmt + tgtDueAmt) * 100)/100,
           totalPaid: Math.round((ptsPaidAmt + refPaidAmt + tgtPaidAmt) * 100)/100 };
}
window.commissionDueFor = commissionDueFor;
/* 💰 v660: سعر نقطة خاص لموظف (emp.commissionPerPoint، مثلًا 2.5) بيغلب سعر الفرع. فاضي = سعر الفرع. */
function empPointRate(emp){ const v = emp && emp.commissionPerPoint; return (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) || Number(v) < 0) ? null : Number(v); }
window.empPointRate = empPointRate;
function commissionRateForEmployee(emp){
  if(typeof empPointRate === 'function' && empPointRate(emp) !== null) return empPointRate(emp);
  const cfg=(allSettingsByBranch||{})[String(emp&&emp.branch||'').trim()];
  return cfg && Object.prototype.hasOwnProperty.call(cfg,'commissionPerPoint')
    ? (Number(cfg.commissionPerPoint)||0)
    : (String(emp&&emp.branch||'').trim()===String(window.currentBranch||'').trim() ? (Number(commissionPerPoint)||0) : 0);
}
window.commissionRateForEmployee=commissionRateForEmployee;
function renderCommissionPanel(){
  const input = $('#commissionPerPointInput');
  if(!input) return;
  if(document.activeElement !== input) input.value = commissionPerPoint || '';
  $('#commissionCurrentRate').textContent = commissionPerPoint > 0
    ? `العمولة الحالية: ${commissionPerPoint} ج.م لكل نقطة`
    : 'لسه معملتش عمولة لهذا الفرع';

  const wrap = $('#commissionList');
  loadTargetData();
  if(reviewEmployeesFor(viewBranch).length === 0){ wrap.innerHTML = '<div class="empty">لسه مفيش موظفين</div>'; return; }
  // 📅 الفترة المختارة مش الشهر الجاري — يوم 6 أغسطس المالك بيصرف شهر 7،
  //    والشاشة كانت بتوريه نقط أغسطس (6 أيام) ونقط يوليو مالهاش طريق للصرف.
  const monthLabel = window.salaryPeriodKey || defaultPayPeriodKey(new Date());
  _renderPeriodPicker('commPeriodSelect', monthLabel);
  const _mp = String(monthLabel).split('-').map(Number);
  const monthRange = { start: new Date(_mp[0], _mp[1]-1, 1, 0,0,0,0), end: new Date(_mp[0], _mp[1], 0, 23,59,59,999) };

  wrap.innerHTML = payrollEmployeesFor(viewBranch, payPeriodRange(monthLabel), 'commission').map(e=>{   // 🚪 المغادر بيختفي بعد شهر خروجه
    const due = commissionDueFor(e, monthLabel);
    const paidThisMonth = allCommissionPayments.filter(p=> p.employeeId===e.id && p.monthLabel===monthLabel);
    const pointsThisMonth = due.ptsTotal;
    const pointsAlreadyPaid = due.ptsPaid;
    const amountAlreadyPaid = due.ptsPaidAmt;
    const newPoints = due.ptsDue;
    const newAmount = due.ptsDueAmt;

    // 📱 عمولة التنزيلات (منفصلة عن النقط — بسعرها المسجل في كل تنزيل)
    const refAmtMonth = due.refAllAmt;
    const refNewCount = due.refDueCount;
    const refNewAmt = due.refDueAmt;
    const refHtml = due.refsCount ? `<div class="meta">📱 تنزيلات: ${due.refsCount} (${refAmtMonth} ج.م)</div>` : '';
    const refPayBtn = refNewCount>0 ? `<button class="confirmBtnSmall" data-act="payref" data-id="${e.id}" data-count="${refNewCount}" data-amount="${refNewAmt}">📱 ادفع ${refNewAmt} ج.م (${refNewCount} تنزيل)</button>` : '';
    const paidNote = amountAlreadyPaid > 0
      ? `<div class="meta" style="color:var(--sub); font-size:10px;">اتدفع قبل كده: ${amountAlreadyPaid} ج.م (${pointsAlreadyPaid} نقطة)</div>` : '';
    // 💵 الدفع بقى على اختيارين: الكل، ولا عدد نقط محدد (الباقي بيفضل مستحق)
    const actionHtml = newPoints <= 0
      ? `<span style="color:var(--good); font-size:11px;">✅ كل النقط لحد دلوقتي مدفوعة</span>`
      : `<button class="confirmBtnSmall" data-act="pay" data-id="${e.id}" data-points="${newPoints}" data-amount="${newAmount}">✅ ادفع الكل ${newAmount} ج.م (${newPoints} نقطة)</button>
         <button class="confirmBtnSmall" style="background:#3b3b52;" data-act="paypart" data-id="${e.id}" data-points="${newPoints}">✏️ ادفع عدد معيّن</button>`;
    // 🎯 التارجت
    const tgt = _targetInfoFor(e);
    let tgtHtml = '', tgtPayBtn = '';
    if(tgt){
      const tgtPaid = due.tgtPaidAmt;
      const tgtNew = due.tgtDueAmt;
      if(tgt.achieved){
        tgtHtml = `<div class="meta" style="color:var(--good);">🎯 حقق تارجت ${tgt.scopeLabel} (${tgt.basis.toFixed(0)} من ${tgt.targetAmount}) → ${tgt.pct}% من مبيعاته ${tgt.empSales.toFixed(0)} = ${tgt.amount} ج.م${tgtPaid?` · اتدفع ${tgtPaid}`:''}</div>`;
        if(tgtNew > 0) tgtPayBtn = `<button class="confirmBtnSmall" style="background:#7c3aed; color:#fff;" data-act="paytarget" data-id="${e.id}" data-amount="${tgtNew}" data-base="${tgt.empSales.toFixed(0)}">🎯 ادفع عمولة التارجت ${tgtNew} ج.م</button>`;
      }else{
        tgtHtml = `<div class="meta" style="color:var(--sub); font-size:10.5px;">🎯 تارجت ${tgt.scopeLabel}: ${tgt.basis.toFixed(0)} من ${tgt.targetAmount} — فاضل ${(tgt.targetAmount - tgt.basis).toFixed(0)} ج.م</div>`;
      }
    }
    // 💡 v635: العمولة بتتاخد من إعدادات **فرع الموظفة** — لو فرعها مفيش له عمولة محددة يبقى 0 ونقول ليه
    const _rate = commissionRateForEmployee(e);
    const _rateHtml = _rate > 0
      ? `<div class="meta" style="color:var(--sub); font-size:10.5px;">${_rate} ج.م لكل نقطة (فرع ${e.branch||'—'})</div>`
      : `<div class="meta" style="color:#ff9a9d; font-size:10.5px;">⚠️ فرع «${e.branch||'—'}» مفيش له عمولة محددة — احفظ العمولة «لكل الفروع» فوق</div>`;
    return `
    <div class="emp-row" style="flex-wrap:wrap;">
      <div class="n">${e.name}</div>
      <div class="meta">${pointsThisMonth} نقطة إجمالي الشهر</div>
      ${_rateHtml}
      ${refHtml}
      ${tgtHtml}
      ${paidNote}
      ${actionHtml}
      ${refPayBtn}
      ${tgtPayBtn}
    </div>`;
  }).join('');

  wrap.querySelectorAll('[data-act="payref"]').forEach(btn=>{
    btn.addEventListener('click', async ()=>{
      const emp = allEmployees.find(e=> e.id === btn.dataset.id);
      if(!emp) return;
      if(btn.dataset.busy) return;
      if(!confirm(`تأكيد دفع ${btn.dataset.amount} ج.م لـ ${emp.name} عمولة ${btn.dataset.count} تنزيل تطبيق (شهر ${monthLabel})؟`)) return;
      btn.dataset.busy = '1';
      try{
        await addDoc(commissionPaymentsCol, {
          employeeId: emp.id, employeeName: emp.name, branch: emp.branch, type: 'referrals',
          monthLabel, pointsCount: parseInt(btn.dataset.count), commissionAmount: parseFloat(btn.dataset.amount),
          paidAt: Date.now()
        });
      }catch(err){ alert('حصل خطأ: ' + (err && err.code ? err.code : '')); }
      finally{ delete btn.dataset.busy; }
    });
  });
  wrap.querySelectorAll('[data-act="paytarget"]').forEach(btn=>{
    btn.addEventListener('click', async ()=>{
      const emp = allEmployees.find(e=> e.id === btn.dataset.id);
      if(!emp) return;
      if(btn.dataset.busy) return;
      if(!confirm(`تأكيد دفع ${btn.dataset.amount} ج.م لـ ${emp.name} عمولة تحقيق التارجت (${btn.dataset.base} ج.م مبيعات — شهر ${monthLabel})؟`)) return;
      btn.dataset.busy = '1';
      try{
        await addDoc(commissionPaymentsCol, {
          employeeId: emp.id, employeeName: emp.name, branch: emp.branch, type: 'target',
          monthLabel, commissionAmount: parseFloat(btn.dataset.amount), salesBase: parseFloat(btn.dataset.base),
          paidAt: Date.now()
        });
      }catch(err){ alert('حصل خطأ: ' + (err && err.code ? err.code : '')); }
      finally{ delete btn.dataset.busy; }
    });
  });
  // ✏️ دفع جزئي — الباقي بيفضل ظاهر كمستحق في الشهر ده
  wrap.querySelectorAll('[data-act="paypart"]').forEach(btn=>{
    btn.addEventListener('click', async ()=>{
      const emp = allEmployees.find(e=> e.id === btn.dataset.id);
      if(!emp) return;
      if(btn.dataset.busy) return;
      const maxPts = parseFloat(btn.dataset.points) || 0;
      const raw = prompt(`${emp.name} — عليها ${fmtPts(maxPts)} نقطة مستحقة (شهر ${monthLabel}).\nهتدفع كام نقطة؟`, String(maxPts));
      if(raw === null) return;
      const n = Math.round((parseFloat(String(raw).replace(',', '.')) || 0) * 100) / 100;
      if(!(n > 0)){ alert('اكتب رقم أكبر من صفر'); return; }
      if(n > maxPts){ alert(`أكبر من المستحق — أقصى حاجة ${fmtPts(maxPts)} نقطة`); return; }
      const amt = Math.round(n * commissionRateForEmployee(emp) * 100) / 100;
      const left = Math.round((maxPts - n) * 100) / 100;
      if(!confirm(`تأكيد دفع ${amt} ج.م لـ ${emp.name} عن ${fmtPts(n)} نقطة (شهر ${monthLabel})؟\nهيفضل مستحق ${fmtPts(left)} نقطة.`)) return;
      btn.dataset.busy = '1';
      try{
        await addDoc(commissionPaymentsCol, {
          employeeId: emp.id, employeeName: emp.name, branch: emp.branch,
          monthLabel, pointsCount: n, commissionAmount: amt, partial: true, paidAt: Date.now()
        });
      }catch(err){ console.error('تعذر تسجيل الدفع', err); alert('حصل خطأ: ' + (err && err.code ? err.code : 'غير معروف')); }
      finally{ delete btn.dataset.busy; }
    });
  });
  wrap.querySelectorAll('[data-act="pay"]').forEach(btn=>{
    btn.addEventListener('click', async ()=>{
      const emp = allEmployees.find(e=> e.id === btn.dataset.id);
      if(!emp) return;
      if(btn.dataset.busy) return;   // 🛡️ ضغطة تانية = صرفتين
      if(!confirm(`تأكيد دفع ${btn.dataset.amount} ج.م لـ ${emp.name} عن ${btn.dataset.points} نقطة جديدة (شهر ${monthLabel})؟`)) return;
      btn.dataset.busy = '1';
      try{
        await addDoc(commissionPaymentsCol, {
          employeeId: emp.id, employeeName: emp.name, branch: emp.branch,
          monthLabel, pointsCount: parseFloat(btn.dataset.points), commissionAmount: parseFloat(btn.dataset.amount),
          paidAt: Date.now()
        });
      }catch(err){ console.error('تعذر تسجيل الدفع', err); alert('حصل خطأ: ' + (err && err.code ? err.code : 'غير معروف')); }
      finally{ delete btn.dataset.busy; }
    });
  });
}

window._callRefPanel = setInterval(()=>{ if(typeof renderReferralPanel==='function' && $('#referralList')) { renderReferralPanel(); clearInterval(window._callRefPanel);} }, 800);
function renderCommissionPaymentLog(){
  const wrap = $('#commissionPaymentLogList');
  if(!wrap) return;
  const branchEmpIds = new Set(reviewEmployeesFor(viewBranch).map(e=>e.id));
  const branchPayments = allCommissionPayments.filter(p=> branchEmpIds.has(p.employeeId));
  if(branchPayments.length === 0){ wrap.innerHTML = '<div class="empty">لسه مفيش عمولات اتدفعت</div>'; return; }
  const sorted = [...branchPayments].sort((a,b)=> b.paidAt - a.paidAt);

  const byMonth = new Map();
  sorted.forEach(p=>{
    const key = p.monthLabel || 'غير معروف';
    if(!byMonth.has(key)) byMonth.set(key, []);
    byMonth.get(key).push(p);
  });

  wrap.innerHTML = Array.from(byMonth.entries()).map(([monthKey, items])=>{
    const monthTotal = items.reduce((sum,p)=> sum + p.commissionAmount, 0);
    const rows = items.map(p=>{
      const dateStr = new Date(p.paidAt).toLocaleDateString('ar-EG',{day:'2-digit',month:'2-digit'});
      return `<tr><td>${p.employeeName}</td><td>${fmtPts(p.pointsCount)} نقطة</td><td style="color:var(--gold); font-weight:700;">${p.commissionAmount} ج.م</td><td>${dateStr}</td></tr>`;
    }).join('');
    return `
    <div class="dayLogGroup">
      <div class="dayLogHead" data-group="${monthKey}">
        <span>${monthKey}</span>
        <span style="color:var(--gold);">${monthTotal} ج.م (${items.length}) <span class="chev">▾</span></span>
      </div>
      <div class="dayLogBody">
        <table class="logTable"><thead><tr><th>الموظف</th><th>النقط</th><th>المبلغ</th><th>تاريخ الدفع</th></tr></thead><tbody>${rows}</tbody></table>
      </div>
    </div>`;
  }).join('');
  wireDayLogToggles(wrap);
}

function renderFaceAttendanceSettings(){
  const offAll=faceAttendanceOffAll();
  const cb=$('#faceAttendanceEnabledInput'); if(cb) cb.checked=(window.faceAttendanceEnabled===true);
  const off=$('#faceOffAllInput'); if(off) off.checked=offAll;
  const dob=$('#dayOffBlockInput'); if(dob) dob.checked=dayOffClockInBlockOn();
  const md=$('#faceEnrollModeInput'); if(md) md.value=faceEnrollMode();
  // v610: أداة التسجيل المباشر مفيدة في كل الأوضاع — بتتخفي بس لو النظام متوقف عام
  const box=$('#faceEnrollManualBox'); if(box) box.style.display=offAll ? 'none' : 'block';
  const allowBtn=$('#faceEnrollAllowBtn'); if(allowBtn) allowBtn.style.display=(faceEnrollMode()==='auto') ? 'none' : 'block';
  const sel=$('#faceEnrollEmpInput');
  if(sel){
    const cur=sel.value;
    // فرع الجهاز الأول، ولو لسه الفلترة ماتمتش نرجع للقايمة الكاملة بدل قايمة فاضية
    let list=(window.employees||[]).filter(e=>e && e.active!==false && !e.deletedAt);
    if(!list.length) list=(window.allEmployees||[]).filter(e=>e && e.active!==false && !e.deletedAt);
    sel.innerHTML=list.length
      ? list.map(e=>'<option value="'+e.id+'">'+e.name+(faceHasProfile(e)?' — وشه متسجّل':(e.faceEnrollNow===true?' — مسموح له دلوقتي':''))+'</option>').join('')
      : '<option value="">(لسه بيحمّل الموظفين…)</option>';
    if(cur) sel.value=cur;
  }
  const st=$('#faceAttendanceStatus');
  if(st) st.textContent = offAll ? '🛑 متوقف في كل الفروع — مفيش مطابقة وجه في أي جهاز'
    : (window.faceAttendanceEnabled===true ? 'مفعّل في الفرع ده' : 'مقفول — النظام الحالي شغال بدون تغيير');
}
window.renderFaceAttendanceSettings=renderFaceAttendanceSettings;
$('#faceEnrollModeInput')?.addEventListener('change', ()=>{
  const allowBtn=$('#faceEnrollAllowBtn');
  if(allowBtn) allowBtn.style.display=($('#faceEnrollModeInput').value==='auto') ? 'none' : 'block';
});
$('#faceEnrollNowBtn')?.addEventListener('click', ()=>{
  const sel=$('#faceEnrollEmpInput'); const st=$('#faceEnrollManualStatus');
  if(!sel || !sel.value){ if(st) st.textContent='اختار موظف الأول'; return; }
  if(st) st.textContent='';
  window.openFaceEnrollDialog(sel.value);
});
$('#saveFaceAttendanceBtn')?.addEventListener('click', async ()=>{
  const enabled=!!$('#faceAttendanceEnabledInput')?.checked;
  const offAll=!!$('#faceOffAllInput')?.checked;
  const mode=String($('#faceEnrollModeInput')?.value||'auto');
  try{
    await setDoc(doc(db,'sales_settings',window.currentBranch),{faceAttendanceEnabled:enabled,faceEnrollMode:mode},{merge:true});
    const dayOffBlock=($('#dayOffBlockInput')?.checked)!==false;
    await setDoc(doc(db,'sales_settings',FACE_GLOBAL_DOC),{faceAttendanceOffAll:offAll,dayOffClockInBlock:dayOffBlock,updatedAt:Date.now()},{merge:true});
    window.faceAttendanceEnabled=enabled;
    // نحدّث النسخة المحلية فورًا لحد ما الـsnapshot يوصل
    window.allSettingsByBranch=window.allSettingsByBranch||{};
    window.allSettingsByBranch[FACE_GLOBAL_DOC]=Object.assign({},window.allSettingsByBranch[FACE_GLOBAL_DOC]||{},{faceAttendanceOffAll:offAll,dayOffClockInBlock:dayOffBlock});
    window.allSettingsByBranch[window.currentBranch]=Object.assign({},window.allSettingsByBranch[window.currentBranch]||{},{faceEnrollMode:mode});
    renderFaceAttendanceSettings();
  }
  catch(err){ alert('تعذر حفظ Face Attendance'); console.error(err); }
});
$('#faceEnrollAllowBtn')?.addEventListener('click', async ()=>{
  const sel=$('#faceEnrollEmpInput'); const st=$('#faceEnrollManualStatus');
  const empId=sel && sel.value; if(!empId){ if(st) st.textContent='اختار موظف الأول'; return; }
  const emp=(window.employees||[]).find(e=>String(e.id)===String(empId));
  try{
    await updateDoc(doc(db,'sales_employees',empId),{faceEnrollNow:true});
    if(emp) emp.faceEnrollNow=true;
    if(st) st.textContent='تمام — '+((emp&&emp.name)||'الموظف')+' هيتسجل وشه في أول حضور أو انصراف، وبعدين الإذن بيتقفل لوحده.';
    renderFaceAttendanceSettings();
  }catch(err){ if(st) st.textContent='تعذر الحفظ'; console.error(err); }
});

$('#saveCommissionBtn')?.addEventListener('click', async ()=>{
  const val = parseFloat($('#commissionPerPointInput').value);
  if(isNaN(val) || val < 0){ alert('اكتب رقم صحيح'); return; }
  try{
    await setDoc(doc(db,'sales_settings', window.currentBranch), { commissionPerPoint: val }, { merge:true });
  }catch(err){ console.error('تعذر حفظ العمولة', err); alert('حصل خطأ: ' + (err && err.code ? err.code : 'غير معروف')); }
});
/* 🏬 v635: العمولة لكل الفروع مرة واحدة — كانت بتتحفظ لفرع الجهاز بس، فالموظفات في الفروع التانية
   كانت عمولتهم 0 رغم إن الشاشة بتقول 10 */
$('#saveCommissionAllBtn')?.addEventListener('click', async ()=>{
  const val = parseFloat($('#commissionPerPointInput').value);
  if(isNaN(val) || val < 0){ alert('اكتب رقم صحيح'); return; }
  const branches = (allSettingsDocs||[]).filter(id=> id && id !== FACE_GLOBAL_DOC && !String(id).startsWith('_'));
  if(!branches.length){ alert('مفيش فروع'); return; }
  if(!confirm('هتحفظ '+val+' ج.م لكل نقطة في '+branches.length+' فرع: '+branches.join('، ')+'؟')) return;
  try{
    for(const b of branches) await setDoc(doc(db,'sales_settings', b), { commissionPerPoint: val }, { merge:true });
    alert('اتحفظت لكل الفروع ✅');
  }catch(err){ console.error('تعذر حفظ العمولة', err); alert('حصل خطأ: ' + (err && err.code ? err.code : 'غير معروف')); }
});

document.querySelector('#saveAnnouncementBtn')?.addEventListener('click', async ()=>{
  const btn = document.querySelector('#saveAnnouncementBtn');
  const text = document.querySelector('#announcementInput').value.trim();
  const originalLabel = btn.textContent;
  btn.disabled = true;
  try{
    await setDoc(doc(db,'sales_settings', window.currentBranch), { announcement: text }, { merge:true });
    // Update locally right away instead of waiting on the snapshot round-trip.
    window.currentAnnouncement = text;
    renderAnnouncementBanner();
    document.querySelector('#announcementErr').textContent = '';
    btn.textContent = text ? 'اتنشرت ✅' : 'اتشالت الرسالة ✅';
  }catch(err){
    console.error('تعذر حفظ الرسالة', err);
    document.querySelector('#announcementErr').textContent = 'خطأ: ' + (err && err.message ? err.message : String(err)) + (err && err.code ? (' [كود: '+err.code+']') : '');
  }
  setTimeout(()=>{ btn.textContent = originalLabel; btn.disabled = false; }, 1800);
});

document.querySelector('#saveDailyTargetBtn')?.addEventListener('click', async ()=>{
  const btn = document.querySelector('#saveDailyTargetBtn');
  const val = parseInt(document.querySelector('#dailyTargetInput').value);
  const target = isNaN(val) || val < 0 ? 0 : val;
  const originalLabel = btn.textContent;
  btn.disabled = true;
  try{
    await setDoc(doc(db,'sales_settings', window.currentBranch), { dailyTarget: target }, { merge:true });
    // Update locally right away instead of waiting on the snapshot round-trip.
    window.dailyTarget = target;
    renderDailyTargetCard();
    btn.textContent = target > 0 ? `اتحفظ (${target}) ✅` : 'اتلغى التارجت ✅';
  }catch(err){
    console.error('تعذر حفظ التارجت', err);
    btn.textContent = 'خطأ: ' + (err && err.message ? err.message.slice(0,40) : String(err).slice(0,40));
  }
  setTimeout(()=>{ btn.textContent = originalLabel; btn.disabled = false; }, 1800);
});

// ---------- SALARY (admin) ----------
const FREE_DAYOFF_PER_MONTH = 4;

function getMonthDateRange(d){
  // فترة الحضور = الشهر التقويمي الحقيقي كله (28/29/30/31).
  // قيمة اليوم في المرتب تفضل ÷30 داخل computeSalary — دي قاعدة مستقلة.
  const c = cai(d != null ? d : Date.now());
  const y = c.getFullYear(), m = c.getMonth()+1;
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { start: new Date(caiDayStart(y, m, 1)), end: new Date(caiDayEnd(y, m, lastDay)) };
}

/* ============================================================
   📅 دورة القبض (payroll cycle)
   ------------------------------------------------------------
   قرار المالك: القبض يوم 6. يعني مرتب شهر 7 بيتصرف 6 أغسطس.
   وبناءً عليه:
     • أي سلفة **لحد يوم 6** بتتقفل مع مرتب الشهر اللي فات
     • أي سلفة **بعد يوم 6** بتدخل على مرتب الشهر ده
   يوم القبض بييجي من `advances_cfg.closeDay` (نفس يوم قفل نافذة السلف —
   عشان القفل والخصم يبقوا رقم واحد مش رقمين بيختلفوا)، وافتراضيًا 6.
   ⚠️ لو closeDay = 0 (مش متظبط) بنرجع للسلوك القديم بالظبط: الشهر التقويمي.
   ============================================================ */
const PAYDAY_FALLBACK = 6;
function payDayOfMonth(){
  // v622: لو المالك حدد يوم بداية شهر السلف، آخر يوم في الدورة = اليوم اللي قبله (بداية 7 ⇒ لحد 6)
  const _sd = advCycleStartDay();
  if(_sd >= 1) return _sd - 1;          // بداية 1 = الشهر التقويمي (مفيش ترحيل)
  const cd = Number(((typeof window !== 'undefined' && window.advCfg) || {}).closeDay) || 0;
  return cd > 0 ? cd : PAYDAY_FALLBACK;
}
function _mkKey(y, m){ return y + '-' + String(m + 1).padStart(2, '0'); }
// مفتاح دورة القبض لتاريخ معيّن: يوم <= يوم القبض ⇒ الشهر اللي فات
function payCycleKeyOfDate(d, payDay){
  const dt = cai(d);                                   // 🕒 بتوقيت القاهرة
  const pd = Number(payDay) || 0;
  let y = dt.getFullYear(), m = dt.getMonth();
  if(pd > 0 && dt.getDate() <= pd){ m -= 1; if(m < 0){ m = 11; y -= 1; } }
  return _mkKey(y, m);
}
// دورة سلفة واحدة — التاريخ المكتوب هو المرجع (الطابع الزمني احتياطي)
function advPayCycleOf(a, payDay){
  if(!a) return '';
  const ds = String(a.date || '');
  if(ds.length >= 10){
    const p = ds.slice(0,10).split('-').map(Number);
    // 🕒 الظهر مش نص الليل — تاريخ نصي + أي فرق توقيت مايزحلقش اليوم
    if(p.length === 3 && p.every(n=> !isNaN(n))) return payCycleKeyOfDate(caiStamp(p[0], p[1], p[2], 12, 0, 0, 0), payDay);
  }
  return a.ts ? payCycleKeyOfDate(new Date(a.ts), payDay) : '';
}
// فترة المرتب من أول الشهر لآخر يوم تقويمي حقيقي.
function payPeriodRange(key){
  const p = String(key || '').split('-').map(Number);
  const y = p[0], m = (p[1] || 1);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { start: new Date(caiDayStart(y, m, 1)), end: new Date(caiDayEnd(y, m, lastDay)) };
}
/* الفترة المعروضة افتراضيًا = **اللي بتتقبض**، مش اللي إحنا عايشين فيها.
   يوم 6 أغسطس المالك بيصرف شهر 7 — والشاشة كانت بتفتح على أغسطس (6 أيام)
   وزرار الصرف مقفول \"لحد ما الشهر يخلص\"، يعني شهر 7 مكانش ليه طريق أصلًا. */
function defaultPayPeriodKey(now){
  // قرار المالك: شاشة الرواتب تفتح على الشهر الجاري نفسه.
  // الشهر السابق يفضل متاحًا من القائمة للمراجعة/إعادة الطباعة.
  const d = cai(now != null ? now : Date.now());
  return _mkKey(d.getFullYear(), d.getMonth());
}
function payPeriodOptions(now, count){
  const d = cai(now != null ? now : Date.now());       // 🕒 بتوقيت القاهرة
  const out = [];
  let y = d.getFullYear(), m = d.getMonth();
  for(let i = 0; i < (count || 8); i++){
    out.push(_mkKey(y, m));
    m -= 1; if(m < 0){ m = 11; y -= 1; }
  }
  return out;
}
function payPeriodLabelAr(key){
  const p = String(key || '').split('-').map(Number);
  try{ return new Date(p[0], (p[1]||1)-1, 1).toLocaleDateString('ar-EG', { month:'long', year:'numeric' }); }
  catch(e){ return key; }
}
window.payDayOfMonth = payDayOfMonth;
window.payCycleKeyOfDate = payCycleKeyOfDate;
window.advPayCycleOf = advPayCycleOf;
window.payPeriodRange = payPeriodRange;
window.defaultPayPeriodKey = defaultPayPeriodKey;
window.payPeriodOptions = payPeriodOptions;
window.payPeriodLabelAr = payPeriodLabelAr;
// الفترة المختارة في شاشتي المرتبات والعمولات (بيتغيّر من القائمة)
window.salaryPeriodKey = window.salaryPeriodKey || defaultPayPeriodKey(new Date());

// 🗓️ سجل الأيام اللي اشتغلها الموظف فعليًا في فترة — بديل جهاز البصمة.
// أي يوم فيه تسجيل حضور واحد على الأقل = يوم شغل، حتى لو كان يوم إجازته.
function attendedDaysDetail(empId, start, end, emp){
  const byDay = new Map();
  (window.allShifts || []).forEach(s=>{
    if(s.employeeId !== empId || !s.clockInTs) return;
    if(s.clockInTs < start.getTime() || s.clockInTs > end.getTime()) return;
    const d = cai(s.clockInTs);                        // 🕒 يوم القاهرة
    const key = _fmtKey(d);
    const cur = byDay.get(key) || { key, dow: d.getDay(), inTs: s.clockInTs, outTs: s.clockOutTs || null, shifts: 0 };
    if(s.clockInTs < cur.inTs) cur.inTs = s.clockInTs;
    if(s.clockOutTs && (!cur.outTs || s.clockOutTs > cur.outTs)) cur.outTs = s.clockOutTs;
    cur.shifts += 1;
    byDay.set(key, cur);
  });
  /* 🔴 v609 — الباج: علامة "🎁 إجازته" كانت بترسم على **رقم اليوم في الأسبوع**
     (emp.dayOff) وبس، يعني بتتجاهل تبديل الإجازة المعتمد (changeDayoff) تمامًا.
     النتيجة اللي المالك شافها: الجدول بيقول "اشتغل 1 يوم إجازة" والمرتب بيقول
     "شغل يوم الإجازة · 0 ساعة · +0.00" — لأن المرتب بيحسب من effectiveDayOffKey
     (اللي بيعرف التبديل) والجدول بيحسب من يوم الأسبوع الثابت. رقمين مختلفين
     لنفس اليوم، والمالك بيفتح يراجع قدام الموظفة فيلاقي تناقض.
     دلوقتي الاتنين من نفس المصدر بالظبط. */
  const offDow = (emp && emp.dayOff !== undefined && emp.dayOff !== null && emp.dayOff !== '') ? Number(emp.dayOff) : -1;
  const _isOff = (key, dow)=>{
    if(emp && typeof effectiveDayOffKey === 'function'){
      const eff = effectiveDayOffKey(emp, key);
      if(eff) return eff === key;
    }
    return dow === offDow;   // فولباك: موظف من غير إعدادات إجازة
  };
  return Array.from(byDay.values())
    .sort((a,b)=> a.key < b.key ? -1 : 1)
    .map(r=> Object.assign(r, { isDayOff: _isOff(r.key, r.dow) }));
}
window.attendedDaysDetail = attendedDaysDetail;

function countDayOffOccurrencesInRange(emp, start, end){
  if(emp.dayOff === undefined || emp.dayOff === null || emp.dayOff === '') return 0;
  let count = 0;
  const cur = cai(start), _endC = cai(end);            // 🕒 أيام القاهرة
  while(cur <= _endC){
    if(cur.getDay() === Number(emp.dayOff)) count++;
    cur.setDate(cur.getDate()+1);
  }
  return count;
}

// Distinct CALENDAR DAYS the employee actually clocked in during the range —
// used to detect real unauthorized absences (a required work day with no
// attendance record at all), not just to count their scheduled day off.
function countAttendedDaysInRange(empId, start, end){
  const daySet = new Set();
  allShifts.filter(s=> s.employeeId===empId && s.clockInTs >= start.getTime() && s.clockInTs <= end.getTime())
    .forEach(s=>{ daySet.add(caiDayKey(s.clockInTs)); });   // 🕒 يوم القاهرة
  return daySet.size;
}

/* 🚫 الغياب بيتعدّ **يوم بيوم** مش بالطرح
   ------------------------------------------------------------
   🔴 الباج اللي ده بيقفله (المالك شافه في الواقع):
     كان `absenceDays = elapsedWorkDays − attendedDays`.
     · `elapsedWorkDays` بيستبعد الإجازة المعتمدة ويوم الإجازة الأسبوعي
     · `attendedDays` بيعدّ **أي** يوم فيه حضور — حتى الإجازة نفسها
     يعني موظفة معتمدلها إجازة الاتنين وجت فيه برضه (اتأخرت أو غيّرت
     رأيها): الاتنين اتشال من المطلوب، وفي نفس الوقت اتعدّ حضور.
     النتيجة: **بيطرح غياب حقيقي في يوم تاني**. الرقم يطلع ظابط
     والقصة غلط — غياب التلات بيختفي بحضور الاتنين.

   القاعدة دلوقتي: بنلف على الأيام المطلوبة واحد واحد، واليوم اللي
   مفيهوش أي حضور هو الغياب. الحضور في يوم إجازة **مبيعوّضش** حاجة.

   ⚠️ `attendedDays` فضل زي ما هو عن قصد: مكافأة الشغل في يوم الإجازة
      مبنية عليه (`attendedDays − elapsedWorkDays`)، ودي محتاجة تعدّ
      أيام الإجازة اللي اتشتغلت فعلًا. الحاجتين منفصلين دلوقتي. */
function countAbsenceDaysInRange(emp, start, end){
  const attended = new Set();
  allShifts.filter(s=> s.employeeId===emp.id
      && s.clockInTs >= start.getTime() && s.clockInTs <= end.getTime())
    .forEach(s=>{ attended.add(caiDayKey(s.clockInTs)); });
  let count = 0;
  const cur = cai(start), _endC = cai(end);
  while(cur <= _endC){
    const key = _fmtKey(cur);
    const isDayOff = effectiveDayOffKey(emp, key) === key;
    // approved dayoff = غياب مصرح به وغير مدفوع، فيتخصم يوم لكن بلا جزاء إضافي.
    if(!isDayOff && !attended.has(key)) count++;
    cur.setDate(cur.getDate()+1);
  }
  return count;
}
if(typeof window !== 'undefined') window.countAbsenceDaysInRange = countAbsenceDaysInRange;

/* ============================================================
   💵 حضور المرتب — مصدر واحد للحساب ولتفاصيل الشاشة
   ------------------------------------------------------------
   · الإجازة الأسبوعية: يوم واحد محدد، ويمكن نقله بـ changeDayoff معتمد.
   · غياب يوم عمل: يتخصم يوم سواء approved أو لا؛ approved يمنع الجزاء الإضافي فقط.
   · Clock-in قصير يمنع خصم يوم كامل، والوقت الناقص يتحاسب من رصيد الوقت.
   · شيفت مفتوح يظهر كمشكلة ويمنع الصرف لحد ما يتراجع.
   · الشغل في يوم الإجازة يتدفع **بالساعات** حتى 8 ساعات في اليوم.
   ============================================================ */
function payrollAttendanceBalance(emp, start, end, shifts, reqs){
  const byDay = new Map();
  (shifts || []).forEach(sh=>{
    if(!sh || sh.employeeId !== emp.id || !sh.clockInTs) return;
    if(sh.clockInTs < start.getTime() || sh.clockInTs > end.getTime()) return;
    const k = caiDayKey(sh.clockInTs);
    const arr = byDay.get(k) || [];
    arr.push(sh); byDay.set(k, arr);
  });
  const rows = [], absenceDates = [], dayOffDates = [], workedDayOffDates = [], incompleteShifts = [];
  let requiredDays = 0, attendedDays = 0, attendedWorkDays = 0, workedDayOffMinutes = 0;
  const cur = cai(start), last = cai(end);
  while(cur <= last){
    const key = _fmtKey(cur);
    const dayShifts = byDay.get(key) || [];
    const hasAttendance = dayShifts.length > 0;
    if(hasAttendance) attendedDays++;
    let closedMinutes = 0;
    dayShifts.forEach(sh=>{
      if(sh.clockInTs && (!sh.clockOutTs || sh.needsClockOutReview)){
        incompleteShifts.push({ date:key, shiftId:sh.id||'', clockInTs:sh.clockInTs,
          autoClosedAt1:!!sh.autoClosedAt1, provisionalOutTs:sh.clockOutTs||null });
        // القفل التلقائي 1ص مؤقت فقط؛ ممنوع ندخل مدته في القبض قبل قرار المالك.
        if(sh.needsClockOutReview) return;
        return;
      }
      if(Number(sh.clockOutTs) > Number(sh.clockInTs)){
        closedMinutes += Math.max(0, Math.round((Number(sh.clockOutTs)-Number(sh.clockInTs))/60000));
      }
    });
    closedMinutes = Math.min(8*60, closedMinutes);
    const offKey = effectiveDayOffKey(emp, key, reqs);
    const isDayOff = offKey === key;
    const leave = approvedLeaveFor(emp.id, key, reqs);
    let status = 'work';
    if(isDayOff){
      dayOffDates.push(key);
      status = hasAttendance ? 'worked_dayoff' : 'dayoff';
      if(hasAttendance && closedMinutes > 0){
        workedDayOffMinutes += closedMinutes;
        workedDayOffDates.push({ date:key, minutes:closedMinutes });
      }
    }else{
      requiredDays++;
      if(hasAttendance){ attendedWorkDays++; status = 'present'; }
      else{
        const approved = !!(leave && leave.type === 'dayoff');
        absenceDates.push({ date:key, approved:approved });
        status = approved ? 'approved_absence' : 'absence';
      }
    }
    rows.push({ date:key, status, isDayOff, workedMinutes:closedMinutes,
                hasAttendance, leaveType:leave&&leave.type||'' });
    cur.setDate(cur.getDate()+1);
  }
  return {
    requiredDays, attendedDays, attendedWorkDays,
    absenceDays:absenceDates.length, absenceDates,
    dayOffDays:dayOffDates.length, dayOffDates,
    workedDayOffHours:Math.round((workedDayOffMinutes/60)*100)/100,
    workedDayOffDates, incompleteShifts, rows
  };
}
if(typeof window !== 'undefined') window.payrollAttendanceBalance = payrollAttendanceBalance;


/* ============================================================
   🗓️ رصيد الإجازات الأسبوعي — المحرك الجديد (قرار المالك)
   ------------------------------------------------------------
   القاعدة بالنص: «يوم إجازة في الأسبوع. خد يوم زيادة يتخصم.»
   والأسبوع **من السبت للجمعة**، وكل أسبوع بيتحاسب **لوحده** —
   مفيش تجميع ولا تعويض بين الأسابيع.

   🔴 اللي كان بيحصل قبل كده (٣ باجات في سطر واحد):
       extraOffDays = max(0, absenceDays − dayOffOccurrences)
     · `absenceDays` **أصلًا** بيستبعد يوم الإجازة والإجازات المعتمدة،
       يعني هو الغياب بدون إذن وبس. وبعدين بيتطرح منه عدد الجمعات (٤)
       **تاني** → كل موظفة ليها **٤ أيام غياب مجانية مستخبية** كل شهر
       فوق إجازاتها. غياب ٣ أيام كان خصمه **صفر**.
     · و`changeDayoff` كان بيشيل يومين (اليوم الجديد + الجمعة اللي
       لسه `emp.dayOff`) — نقل الإجازة كان بيدّي يوم زيادة ببلاش.
     · والإجازة المعتمدة كانت **بلا حد**: أي عدد أيام، صفر خصم.

   ✅ المحرك ده بيلغي التلاتة مرة واحدة، لأنه **مبيبصّش على نوع اليوم
      خالص** — لا يوم إجازة ولا إجازة معتمدة. بيعدّ بس:
        المطلوب في الأسبوع = أيام الأسبوع − يوم الإجازة المستحق
        الفرق = المطلوب − اللي حضرته فعلًا
      موجب = خصم · سالب = مكافأة شغل يوم الإجازة.
      نقل الإجازة بقى صفر تلقائي (العدد ثابت مهما نقلت اليوم).

   ⚠️ الأسبوع الناقص آخر الشهر **ليه يوم إجازة برضه** — الموظفة مش
      ذنبها إن الشهر خلص في نص الأسبوع. (وبيتسقّف بعدد أيام الأسبوع
      الموجودة فعلًا: أسبوع فيه يوم واحد مبياخدش يوم إجازة + يوم شغل.)
   ⚠️ دالة **نقية** — بتاخد الشيفتات كوسيط عشان تتختبر بالـharness.
   ============================================================ */
/* ⚙️ إعدادات الوقت السارية — الإعداد الحي لو موجود وإلا الافتراضي.
   ⚠️ دالة مش ثابت: `window.timeCfg` بتتحمّل من Firestore **بعد** ما
      الملف يتقري، فثابت وقت التعريف كان هيمسك الافتراضي للأبد. */
function _timeCfgNow(){
  return (typeof window !== 'undefined' && window.timeCfg) || timeCfgDefaults;
}
if(typeof window !== 'undefined') window._timeCfgNow = _timeCfgNow;

function weekStartKeyOf(d, startDow){
  // بيرجّع مفتاح أول يوم في الأسبوع (السبت افتراضيًا) لتاريخ عرض بالقاهرة
  const dow = d.getDay();
  const back = (dow - (Number(startDow) || 0) + 7) % 7;
  const s = new Date(d.getTime());
  s.setDate(s.getDate() - back);
  return _fmtKey(s);
}

/* ⏱️ اليوم بيتعدّ حضور؟ لازم شيفت طوله ≥ الحد الأدنى.
   ⚠️ الشيفت **المفتوح** (لسه ماتقفلش) بيتعدّ حضور: مدته لسه مش معروفة،
      وحسابه غياب معناه إن اللي واقفة بتشتغل دلوقتي تظهر غايبة.
   ⚠️ الحساب **بالدقايق الصحيحة** مش بالساعات الكسرية: شيفت ٧:٥٥ بالظبط
      كان بيقع على حافة المقارنة العشرية بالضبط (7.916666… ≥ 7.916666…)
      والنتيجة كانت بتتقلب مع أصغر فرق في الفاصلة العائمة — يعني نفس
      الشيفت ياخد مكافأة أو ماياخدش حسب الحظ. الاختبار مسك ده.
   ⚠️ والسماح ١٥ دقيقة: الشيفت الحقيقي بيقفل ٧:٥٥ أو ٧:٥٠ عادي — وقت
      تسجيل الانصراف مش تحايل. الغرض من الحد الأدنى يقفل باب "٥ دقايق
      يوم إجازتي وأقبض يوم"، مش يعاقب على ربع ساعة. */
function shiftCountsAsDay(s, minHours, graceMin){
  if(!s) return false;
  const min = Number(minHours);
  if(!(min > 0)) return true;
  if(!s.clockOutTs) return true;                    // لسه شغالة
  const mins = Math.round((Number(s.clockOutTs) - Number(s.clockInTs)) / 60000);
  const g = (graceMin == null) ? 15 : Number(graceMin);
  return mins >= Math.round(min * 60) - g;
}

function weeklyOffBalance(emp, start, end, shifts, cfg, opts){
  cfg = cfg || (typeof timeCfgDefaults !== 'undefined' ? timeCfgDefaults : {});
  const perWeek = Number(cfg.weekOffDays);
  const offPerWeek = isNaN(perWeek) ? 1 : perWeek;
  const startDow = (cfg.weekStartDow == null) ? 6 : Number(cfg.weekStartDow);
  const minHours = Number(cfg.minShiftHours) || 0;
  const graceMin = (cfg.minShiftGraceMin == null) ? 15 : Number(cfg.minShiftGraceMin);
  // ⏳ `live` = المدى لسه شغال (معاينة في نص الشهر) — ساعتها بنعرض
  //    الأسبوع اللي لسه ماخلصش عشان الغياب يبان أول بأول.
  const live = !!(opts && opts.live);

  /* 🗓️🔴 الأسبوع اللي بيقع على حدّ الشهر — أصعب حتة في المحرك
     ------------------------------------------------------------
     فترة المرتب شهر (1→30) لكن الأسبوع سبت→جمعة، فأول وآخر أسبوع
     في الشهر بيبقوا **مقطوعين**. أول ما جربت طلع الآتي:
       · آخر الشهر: الموظفة الملتزمة بتاخد **يوم مكافأة ببلاش** —
         الأسبوع ٣ أيام، المطلوب ٢، وهي اشتغلت ٣. وهي أصلًا
         مااشتغلتش يوم إجازتها؛ إجازتها لسه جاية الشهر اللي بعده.
       · أول الشهر: العكس — اشتغلت يوم إجازتها يوم ٣ يوليو
         (والأسبوع بدأ ٢٧ يونيو) فالأسبوع بان "ناقص" و**ضاعت
         مكافأتها**. الاختبار القديم مسك دي.

     ✅ القاعدة: **الأسبوع بيتحاسب في الشهر اللي بيخلص فيه.**
       · بنمدّ البداية لورا لحد سبت الأسبوع اللي فيه `start` —
         فأسبوع ٢٧ يونيو→٣ يوليو بيتحاسب كامل في **يوليو**.
       · والأسبوع اللي هيخلص بعد `end` بيتأجّل للشهر اللي بعده.
     كده كل أسبوع بيتحاسب **مرة واحدة** وكامل، وكل بياناته موجودة
     وقت صرف المرتب.
     ⚠️ الاستثناء الوحيد: الأسبوع اللي **لسه شغال** دلوقتي (معاينة
       المرتب في نص الشهر) — بيتحاسب بإجازته عشان الغياب يبان أول
       بأول، بس **من غير مكافأة** لأنه لسه ماخلصش. */
  const realStart = cai(start);
  const backDays = (realStart.getDay() - startDow + 7) % 7;
  const scanStart = new Date(realStart.getTime());
  scanStart.setDate(scanStart.getDate() - backDays);
  /* 🛡️ الحاجز الصلب: المدّ لورا ممنوع يعدّي تاريخ بداية المحاسبة
     (تشغيل المحرك / تاريخ التعيين / بداية تتبع الموظفة).
     ⚠️ من غيره الحارس بيبقى **وهمي**: بيرفع بداية الفترة بس المحرك
        بيفضل بيمدّ لورا ويعدّ أيام مالهاش بيانات كغياب. */
  if(opts && opts.hardStart){
    const hs = cai(opts.hardStart);
    if(scanStart < hs){ scanStart.setTime(hs.getTime()); }
  }

  // 📅 مجموعتين مختلفتين عن قصد — وده أهم قرار في الدالة:
  //   `attended` = **أي** حضور مهما كان قصير → بيمنع الغياب.
  //   `full`     = الأيام اللي طولها ≥ الحد الأدنى → دي اللي تستاهل
  //                **مكافأة** شغل يوم الإجازة.
  // ⚠️ ليه مش مجموعة واحدة: لو اليوم القصير اتحسب غياب كامل، الموظفة
  //    اللي مشيت بدري بإذن كانت هتتخصم **يوم كامل** — وهي أصلًا
  //    بيتخصم منها رصيد وقت على الانصراف البدري. عقوبتين على نفس
  //    الحاجة، والتانية أقسى ٧ مرات. الحد الأدنى غرضه يقفل باب
  //    "أدخل ٥ دقايق يوم إجازتي وأقبض يوم" — وده بيتقفل من ناحية
  //    المكافأة لوحدها.
  const scanFromTs = new Date(scanStart.getFullYear(), scanStart.getMonth(), scanStart.getDate()).getTime();
  const attended = new Set();
  const full = new Set();
  (shifts || []).forEach(function(s){
    if(!s || s.employeeId !== emp.id) return;
    if(s.clockInTs < scanFromTs || s.clockInTs > end.getTime()) return;
    const k = caiDayKey(s.clockInTs);
    attended.add(k);
    if(shiftCountsAsDay(s, minHours, graceMin)) full.add(k);
  });

  // 🗓️ نقسّم لأسابيع (السبت→الجمعة) ونحاسب كل أسبوع لوحده
  const weeks = {};
  const cur = new Date(scanStart.getTime()), endC = cai(end);
  while(cur <= endC){
    const wk = weekStartKeyOf(cur, startDow);
    if(!weeks[wk]) weeks[wk] = { days: 0, attended: 0, full: 0, key: wk };
    weeks[wk].days++;
    const k = _fmtKey(cur);
    if(attended.has(k)) weeks[wk].attended++;
    if(full.has(k)) weeks[wk].full++;
    cur.setDate(cur.getDate() + 1);
  }

  let requiredDays = 0, attendedDays = 0, shortfallDays = 0, surplusDays = 0;
  const weekRows = [];
  const keys = Object.keys(weeks).sort();
  keys.forEach(function(k, i){
    const w = weeks[k];
    const complete = w.days >= 7;
    /* ⏭️ الأسبوع الأخير لو **ناقص**: بيتأجّل للشهر اللي بعده (هو
       بيخلص هناك، وهناك هيتحاسب كامل). كده كل أسبوع بيتحاسب **مرة
       واحدة** ومفيش يوم بيضيع ولا بيتحسب مرتين.
       ⚠️ إلا في المعاينة الحية (`live`) — ساعتها بنعرضه عشان الغياب
          يبان أول بأول، وهو أصلًا هيتحاسب صح آخر الشهر. */
    const isLast = (i === keys.length - 1);
    const deferred = isLast && !complete && !live;
    if(deferred){
      weekRows.push({ week: k, days: w.days, entitled: 0, required: 0,
                      attended: w.attended, full: w.full, complete: false,
                      deferred: true, shortfall: 0, surplus: 0 });
      return;
    }
    // ⚠️ الإجازة مسقوفة بأيام الأسبوع الموجودة فعلًا — أسبوع فيه يوم
    //    واحد مبياخدش يوم إجازة **و** يوم شغل.
    const entitled = Math.min(offPerWeek, w.days);
    const req = Math.max(0, w.days - entitled);
    const short = Math.max(0, req - w.attended);
    // 🎁 المكافأة في الأسبوع الكامل بس — الأسبوع اللي لسه شغال إجازته
    //    ممكن تكون لسه جاية.
    const extra = complete ? Math.max(0, w.full - req) : 0;
    requiredDays += req;
    attendedDays += w.attended;
    shortfallDays += short;
    surplusDays += extra;
    weekRows.push({ week: k, days: w.days, entitled: entitled,
                    required: req, attended: w.attended, full: w.full,
                    complete: complete, deferred: false,
                    shortfall: short, surplus: extra });
  });

  return { requiredDays, attendedDays, shortfallDays, surplusDays, weeks: weekRows };
}
if(typeof window !== 'undefined'){
  window.weeklyOffBalance = weeklyOffBalance;
  window.weekStartKeyOf = weekStartKeyOf;
  window.shiftCountsAsDay = shiftCountsAsDay;
}

// 📅 أدوات فترة المرتب — أيام تقويمية بتوقيت القاهرة، من غير أخطاء round/DST.
function payrollDateFromKey(key){
  const p = String(key||'').slice(0,10).split('-').map(Number);
  if(p.length!==3 || p.some(n=>!Number.isFinite(n))) return null;
  return new Date(caiDayStart(p[0],p[1],p[2]));
}
function payrollCalendarDaysInRange(start,end){
  const a=caiParts(start.getTime()), b=caiParts(end.getTime());
  const au=Date.UTC(a.y,a.m-1,a.d), bu=Date.UTC(b.y,b.m-1,b.d);
  return Math.max(1, Math.floor((bu-au)/86400000)+1);
}
if(typeof window!=='undefined'){
  window.payrollDateFromKey=payrollDateFromKey;
  window.payrollCalendarDaysInRange=payrollCalendarDaysInRange;
}

// Computes pay for any date range within a salary cycle — used both for the
// regular full-month calculation and for a prorated final settlement.
/* ============================================================
   🏦 v640 — رصيد الوقت (TimeBank) — المنطق في sales/time-bank.js
   ============================================================ */
function _bankOn(ms){ return (typeof TimeBank !== 'undefined') && TimeBank.enabledFor(_timeCfgNow(), ms == null ? Date.now() : ms); }
function _bankShiftEmp(shift, emp){
  const _def = ((typeof complianceCfg !== 'undefined' && complianceCfg.shifts) || {})[shift && shift.attendanceShiftKey] || {};
  return (shift && shift.scheduledStartTime)
    ? { ...(emp||{}), scheduledStartTime: shift.scheduledStartTime, scheduledEndTime: shift.scheduledEndTime || _def.end || (emp && emp.scheduledEndTime) }
    : (emp || {});
}
function _bankReqMin(shift, emp){
  try{ const m = scheduledShiftMinutes(_bankShiftEmp(shift, emp), complianceCfg, caiDayKey(shift.clockInTs)); return TimeBank.requiredFor(m, emp && emp.shiftHours); }catch(e){ return 0; }   // v664: 8 ساعات إلا اللي ليه «ساعات الشيفت»
}
function bankMonthFor(emp, startMs, endMs, shiftsSrc, opt){
  const rows = (shiftsSrc || allShifts).filter(s=> s && s.employeeId===emp.id && s.clockInTs >= startMs && s.clockInTs <= endMs);
  return TimeBank.monthSummary(rows, _timeCfgNow(), s=> _bankReqMin(s, emp), opt);
}
function bankLastSaleTs(empId, fromTs, toTs){
  let best = 0;
  (window.points || []).forEach(p=>{ if(p && p.employeeId===empId && p.ts >= fromTs && p.ts <= toTs && p.ts > best) best = p.ts; });
  return best;
}
// 🎯 الهدف الأسبوعي للموظف (تلقائي من متوسطه ومتوسط فرعه، أو رقم ثابت) — بيتحسب من الأسابيع اللي **قبل** الأسبوع المطلوب
const _bankTargetCache = {};
function bankTargetStats(branch, weekStartMs){
  const k = String(branch||'') + ':' + weekStartMs;
  if(_bankTargetCache[k] && (Date.now() - _bankTargetCache[k].at) < 60000) return _bankTargetCache[k].v;
  const ids = (window.allEmployees || window.employees || []).filter(e=> e && (e.branch||'') === (branch||'') && !isSetupShift(e)).map(e=> e.id);
  const v = TimeBank.weeklyPointStats(window.points || [], allShifts || [], ids, weekStartMs, _timeCfgNow());
  _bankTargetCache[k] = { at: Date.now(), v }; return v;
}
function bankTargetFor(emp, weekStartMs){
  const cfg = _timeCfgNow();
  if(TimeBank.cfgOf(cfg).bonusPointsMode !== 'auto') return TimeBank.cfgOf(cfg).bonusPointsWeek;
  try{ return TimeBank.targetFor(cfg, bankTargetStats(emp.branch, weekStartMs), emp.id); }catch(e){ return 0; }
}
window.bankTargetStats = bankTargetStats; window.bankTargetFor = bankTargetFor;
function bankWeekStats(emp, ws, we){
  const sum = bankMonthFor(emp, ws, we);
  let avg = null; try{ avg = computeAvgRatingInRange(emp.id, ws, we); }catch(e){}
  const pts = sumPoints((window.points||[]).filter(p=> p.employeeId===emp.id && p.ts >= ws && p.ts <= we));
  return { lateMinTotal: sum.lateMinTotal, lateCount: sum.lateCount, forgotCount: sum.forgotCount, absences: 0, avgRating: avg, ratingCount: avg == null ? 0 : 1, points: pts, shifts: sum.countedShifts, target: bankTargetFor(emp, ws) };
}
function bankWeekBonus(st){ return TimeBank.weekBonus(st, { ..._timeCfgNow(), bonusPointsWeek: Number(st && st.target) || 0 }); }
function bankBonusFor(emp, periodStart, periodEnd, nowMs){
  const cfg = _timeCfgNow();
  // 🗓️ v646: مفيش حافز على أسبوع بدأ قبل تشغيل النظام (bankFrom) — أسبوع 26 سبتمبر مكانش على القواعد دي
  // 🗓️ v648: + bonusFrom — أول أسبوع للحافز (قرار المالك 10-10: اللي قبل إعلان القواعد مش بيتحسب)
  const weeks = TimeBank.weeksInPeriod(periodStart.getTime(), periodEnd.getTime(), nowMs || Date.now()).filter(w=> TimeBank.bonusWeekOk(w.start, cfg));
  const out = weeks.map(w=>{ const st = bankWeekStats(emp, w.start, w.end); const b = bankWeekBonus(st); const d = (typeof bankBonusDecision==='function') ? bankBonusDecision(emp.id, w.key) : null;
      // 🤖 v645: الاعتماد تلقائي (قرار المالك: «مش عايز أعمل حاجة») — اللي يستحق بياخد، والمالك يقدر يلغي بس
      const autoOk = TimeBank.cfgOf(cfg).bonusApproval !== 'manual';
      let decision = d ? d.status : (b.amount > 0 ? (autoOk ? 'approved' : 'pending') : 'none');
      const paid = decision === 'approved' ? (d && d.status==='approved' ? (Number(d.amount)||b.amount) : b.amount) : 0;
      return { ...w, st, ...b, earned: b.amount > 0, decision, paid, auto: !d && decision==='approved' }; })
    .filter(w=> w.st.shifts > 0);   // أسبوع من غير أي شيفت (إجازة/قبل التعيين) = مفيش حافز ومفيش عقاب
  // 💰 اللي بيدخل المرتب = المعتمد من المالك بس
  return { weeks: out, total: out.reduce((n,w)=> n + w.paid, 0), pending: out.filter(w=> w.decision==='pending') };
}
window.bankMonthFor = bankMonthFor; window.bankBonusFor = bankBonusFor; window.bankWeekStats = bankWeekStats;
/* 🎯 جدول الاقتراح للمالك (شاشة الإعدادات): متوسط الفرع + متوسط كل موظف + هدفه المقترح للأسبوع الحالي */
window.bankTargetsReportHtml = function(){
  try{
    const branch = window.currentBranch || ''; const w = TimeBank.currentWeek(Date.now());
    const stt = TimeBank.weeklyPointStats(window.points||[], allShifts||[], (window.allEmployees||window.employees||[]).filter(e=> e && (e.branch||'')===branch && !isSetupShift(e)).map(e=>e.id), w.start, _timeCfgNow());
    const emps = (window.allEmployees||window.employees||[]).filter(e=> e && (e.branch||'')===branch && !isSetupShift(e));
    if(!emps.length) return '<div style="color:var(--sub);font-size:12px">مفيش موظفين في الفرع ده</div>';
    const rows = emps.map(e=>{ const p = stt.per[e.id] || { avg:0, weeks:[], target: Math.round(stt.branchAvg) }; return `<tr><td style="padding:4px 6px">${e.name}</td><td style="text-align:center">${p.weeks.length}</td><td style="text-align:center">${p.avg}</td><td style="text-align:center;font-weight:900;color:var(--gold)">${p.target}</td></tr>`; }).join('');
    return `<div style="font-size:12px;margin-bottom:6px">متوسط الفرع: <b>${stt.branchAvg}</b> نقطة/أسبوع (آخر ${stt.weeks} أسبوع) · الهدف = (متوسط الموظف + متوسط الفرع) ÷ 2</div>
      <table style="width:100%;border-collapse:collapse;font-size:12px"><tr style="color:var(--sub)"><th style="text-align:right;padding:4px 6px">الموظف</th><th>أسابيع</th><th>متوسطه</th><th>هدفه</th></tr>${rows}</table>`;
  }catch(e){ return '<div style="color:var(--bad);font-size:12px">'+(e&&e.message)+'</div>'; }
};

/* 🧹 الشيفت المنسي: يتقفل على ميعاد نهاية شيفته (أو آخر فاتورة الموظف نفسه + 15 د لو سهر) —
   بيشتغل على أي جهاز بعد ما الشيفتات تتحمّل، مرة لكل شيفت. مفيش مراجعة يدوية. */
const _bankFixed = new Set();
/* ⚡ v658: opt.force + opt.ids = زرار المالك «اقفل المنسيين كلهم» — نفس القاعدة بالظبط على الشيفتات اللي في اللوحة. */
async function bankFinalizeForgotten(opt){
  opt = opt || {};
  const out = { done:0, failed:0 };
  if(!opt.force && !(typeof _bankOn==='function'?_bankOn:()=>false)()) return out;
  const cfg = _timeCfgNow(); const now = Date.now();
  const ids = opt.ids ? new Set(opt.ids) : null;
  const list = (allShifts||[]).filter(s=> s && s.employeeId && !s.voided && !s.bankAutoEnd
    && (ids ? ids.has(s.id) : (!_bankFixed.has(s.id)
      && (TimeBank.isForgottenOpen(s, now, cfg) || (s.clockOutTs && s.needsClockOutReview && s.autoClosedAt1)))));
  for(const s of list){
    _bankFixed.add(s.id);
    try{
      const emp = (window.allEmployees||window.employees||[]).find(e=> e.id===s.employeeId) || {};
      const endTs = expectedShiftEndTs(s, _bankShiftEmp(s, emp), complianceCfg);
      const lastSale = bankLastSaleTs(s.employeeId, s.clockInTs, s.clockInTs + TimeBank.cfgOf(cfg).bankMaxShiftMin*60000);
      const fix = TimeBank.forgottenFix(s, endTs, lastSale, cfg); if(!fix){ out.failed++; continue; }
      const patch = { clockOutTs: fix.clockOutTs, shiftMinutes: fix.shiftMinutes, overtimeMinutes: 0, overtimeApprovedMin: 0, overtimeDecision: 'none',
        earlyMin: 0, earlyHours: 0, forgotClockOut: true, needsClockOutReview: false, bankAutoEnd: true, bankAutoReason: fix.reason, bankAutoAt: now,
        ...(opt.force ? { bankAutoBy: 'owner_bulk' } : {}) };
      // 🔴 v667: القايمة ممكن تكون من كاش الجهاز (شيفت كان مفتوح آخر مرة) — نقرا الشيفت من السيرفر الأول، ولو الموظف سجّل انصرافه منكتبش فوقه
      const ref = doc(db, 'sales_shifts', s.id); let cur = null, wrote = false;
      await runTransaction(db, async tx=>{ const d = await tx.get(ref); cur = d.exists() ? d.data() : null; wrote = !!cur && !cur.bankAutoEnd && !cur.voided && (cur.clockOutTs||null) === (s.clockOutTs||null); if(wrote) tx.update(ref, patch); });
      if(!wrote){ if(cur) Object.assign(s, lf431Slim({...cur})); continue; }
      Object.assign(s, patch);
      out.done++;
    }catch(e){ out.failed++; console.warn('bank fix', s.id, e && e.code); }
  }
  return out;
}
window.bankFinalizeForgotten = bankFinalizeForgotten;

function computeSalary(emp, periodStart, end){
  const baseSalary = emp.baseSalary || 0;
  // Daily/hourly rate always uses a FIXED 30-day divisor, regardless of
  // whether the actual calendar month has 28, 30, or 31 days. This only
  // matters for partial periods (mid-month hire/termination) and for
  // deductions/bonuses/overtime — a FULL month worked always pays the exact
  // base salary as-is (handled further below), untouched by this divisor.
  const dailyRate = baseSalary / 30;
  const hourlyRate = dailyRate / 8;
  const naturalMonthEnd = getMonthDateRange(periodStart).end;

  // If the employee was hired partway through this period, only pay them
  // from their hire date onward — not the full period. Likewise, if `end` is
  // truncated before the natural month end (e.g. termination settlement),
  // this is also a partial period that must be prorated by days, not paid
  // the full base salary. hireDate ONLY affects pay proration — it does NOT
  // affect absence detection (see attendanceTrackingStart below for that).
  let start = periodStart;
  let notYetHired = false;
  let isPartialPeriod = caiDayKey(end) < caiDayKey(naturalMonthEnd);
  if(emp.hireDate){
    const hireDate = payrollDateFromKey(emp.hireDate);
    if(hireDate > end){ notYetHired = true; }
    else if(hireDate > start){ start = hireDate; isPartialPeriod = true; }
  }

  if(notYetHired){
    return { proratedBase:0, overtimeMinutes:0, overtimePay:0, overtimePendingMin:0, dayOffOccurrences:0, extraOffDays:0, deductionAmount:0, timeCreditHours:0, timeCreditDays:0, timeCreditDeduction:0, adminDeductions:0, dayOffBonusDays:0, dayOffBonusHours:0, extraOffDaysBonus:0, dayOffBonusAmount:0, advancesTotal:0, advCash:0, advOrders:0, advPrevCycle:0, netSalary:0, daysInCalc:0, attendedDays:0, elapsedWorkDays:0, absenceDays:0, absenceDates:[], dayOffDates:[], workedDayOffDates:[], incompleteShifts:[], attendanceRows:[], notYetHired:true };
  }

  const daysInCalc = payrollCalendarDaysInRange(start, end);
  // A full month worked (no mid-month hire, not a truncated/early settlement)
  // always pays the exact base salary, regardless of whether the calendar
  // month has 28, 30, or 31 days. Any partial period gets prorated by daily rate.
  const proratedBase = isPartialPeriod
    ? Math.round(dailyRate * daysInCalc * 100)/100
    : baseSalary;

  const rangeShifts = allShifts.filter(s=> s.employeeId===emp.id && s.clockInTs >= start.getTime() && s.clockInTs <= end.getTime());
  /* ⏱️ الأوفرتايم المدفوع = المعتمد بس.
     الشيفتات اللي اتقفلت بعد التحديث بتيجي وعليها `otRequiresApproval` —
     دي مبتتدفعش غير بالدقايق اللي المالك اعتمدها. الشيفتات الأقدم مفيهاش
     العلامة فبتتحسب زي الأول بالظبط (مفيش تغيير بأثر رجعي — قرار المالك).
     ⚠️ من غير الفصل ده، شيفت منسي واحد (24 ساعة) كان بيدفع ~15.75 ساعة. */
  const overtimeMinutes = rangeShifts.reduce((sum,s)=>
    sum + autoApprovedOvertimeMinutes(s, _timeCfgNow()), 0);
  // المستني مراجعة فعلًا فقط — الأوفرتايم المنطقي pending القديم يتعتمد تلقائيًا.
  const overtimePendingMin = rangeShifts.reduce((sum,s)=>
    sum + ((s.otRequiresApproval && s.overtimeDecision === 'pending' && overtimeReviewInfo(s,_timeCfgNow()).needsReview) ? (Number(s.overtimeMinutes)||0) : 0), 0);
  const overtimePay = Math.round((overtimeMinutes/60) * hourlyRate * 100)/100;

  // 🗓️ الحضور والغياب: شهر تقويمي حقيقي، ومصدر واحد للحسبة وللواجهة.
  let absenceRangeStart = start;
  if(emp.attendanceTrackingStart){
    const ap = String(emp.attendanceTrackingStart).slice(0,10).split('-').map(Number);
    if(ap.length===3 && ap.every(Number.isFinite)){
      const trackStart = new Date(caiDayStart(ap[0],ap[1],ap[2]));
      if(trackStart > absenceRangeStart) absenceRangeStart = trackStart;
    }
  }
  const _cfgNow = _timeCfgNow();
  if(_cfgNow && _cfgNow.weeklyStartFloor){
    const fp = String(_cfgNow.weeklyStartFloor).slice(0,10).split('-').map(Number);
    if(fp.length===3 && fp.every(Number.isFinite)){
      const floor = new Date(caiDayStart(fp[0],fp[1],fp[2]));
      if(floor > absenceRangeStart){
        // حارس أول تشغيل فقط: لو عند الموظف حضور حقيقي قبل الـfloor في نفس
        // الفترة، يبقى عندنا بيانات فعلية وممنوع نقص الشهر ونطلع "مطلوب 4 أيام".
        const hasEarlierAttendance = allShifts.some(s=> s.employeeId===emp.id && s.clockInTs
          && s.clockInTs >= absenceRangeStart.getTime() && s.clockInTs < floor.getTime());
        if(!hasEarlierAttendance) absenceRangeStart = floor;
      }
    }
  }

  const now = new Date();
  let elapsedEnd = now < end ? now : end;
  // اليوم الجاري لا يتحكم عليه غياب قبل نهاية الشيفت.
  const _judge = lastAbsenceJudgeDay(emp, now.getTime(), (typeof complianceCfg !== 'undefined' ? complianceCfg : null));
  if(_judge < elapsedEnd) elapsedEnd = _judge;

  const attendance = elapsedEnd < absenceRangeStart
    ? { requiredDays:0, attendedDays:0, attendedWorkDays:0, absenceDays:0, absenceDates:[],
        dayOffDays:0, dayOffDates:[], workedDayOffHours:0, workedDayOffDates:[], incompleteShifts:[], rows:[] }
    : payrollAttendanceBalance(emp, absenceRangeStart, elapsedEnd, allShifts,
        (typeof window !== 'undefined' && window.allLeaveReqs) || []);

  const elapsedWorkDays = attendance.requiredDays;
  const attendedDays = attendance.attendedDays;
  const absenceDays = attendance.absenceDays;
  const dayOffOccurrences = attendance.dayOffDays;
  // أي غياب في يوم عمل = يوم واحد خصم. approved = مصرح به فقط، مش إجازة مدفوعة.
  const extraOffDays = absenceDays;
  const deductionAmount = Math.round(extraOffDays * dailyRate * 100)/100;

  // 🎁 اشتغل يوم إجازته: يتحاسب بالساعات الفعلية المقفولة، حتى 8 ساعات لليوم.
  const dayOffBonusHours = attendance.workedDayOffHours;
  const dayOffBonusDays = Math.round((dayOffBonusHours / 8) * 1000) / 1000;
  const dayOffBonusAmount = Math.round(dayOffBonusHours * hourlyRate * 100)/100;

  // حقول توافق للعرض/التشخيص القديم فقط — الحساب الجديد لا يعتمد على المحرك الأسبوعي القديم.
  const weekRows = [];
  const legacyExtraOffDays = Math.max(0, absenceDays - dayOffOccurrences);
  const legacyDeduction = Math.round(legacyExtraOffDays * dailyRate * 100)/100;

  // ⏳ خصم رصيد الوقت — الوصلة اللي كانت ناقصة في المحرك كله:
  // اللوحات كانت بتعرض "💰 X يوم خصم" لكن المرتب الصافي ماكانش بيخصمهم.
  // كل 8 ساعات رصيد غير معذورة = يوم خصم × قيمة اليوم (بسقف اختياري).
  const _tcfg = (typeof window !== 'undefined' && window.timeCfg) || timeCfgDefaults;
  const tcEntries = ((typeof window !== 'undefined' && window.allTimeCredit) || []).filter(x=>{
    if(isSetupShift(emp)) return false;      // ✨ التجهيز خارج رصيد الوقت
    if(x.employeeId !== emp.id || !tcCounts(x, _tcfg)) return false;
    const t = new Date((x.date||'') + 'T00:00:00').getTime();
    return t >= start.getTime() && t <= end.getTime();
  });
  const tcSummary = monthlyTimeSummary(tcEntries, _tcfg);
  const timeCreditHours = tcSummary.totalHours;
  const timeCreditDays = tcSummary.days;
  const timeCreditDeduction = Math.round(timeCreditDays * dailyRate * 100)/100;

  // 💰 الخصومات الإدارية بالجنيه (كشف الخصومات): قرارات الأدمن على المخالفات
  // والخصومات اليدوية — كانت بتتسجل وتتعرض ومتتخصمش من المرتب خالص.
  // allDeductions is cross-branch so owner review calculates the selected employee even
  // when this device belongs to another branch. window.deductions is the kiosk fallback/test seam.
  const _deductionSource = (allDeductions && allDeductions.length)
    ? allDeductions : (((typeof window !== 'undefined' && window.deductions) || []));
  const adminDeductionItems = _deductionSource.filter(d=>{
    if(d.deleted) return false;
    if(d.employeeId !== emp.id) return false;
    const t = d.ts || new Date((d.date||'') + 'T00:00:00').getTime();
    return t >= start.getTime() && t <= end.getTime();
  }).sort((a,b)=>(Number(b.ts)||0)-(Number(a.ts)||0));
  const adminDeductions = adminDeductionItems.reduce((s,d)=> s + (Number(d.amount)||0), 0);

  // 💵 السلف دين مش وقت شغل: فترة المرتب 1→30 (قرار المالك)، لكن سلفة يوم 31
  // كانت بتقع في فجوة — مش داخلة في الشهر ده ولا الشهر الجاي (اللي بيبدأ يوم 1)
  // فمكانتش بتتخصم من أي مرتب أبدًا. النافذة بتمتد لآخر اليوم التقويمي للشهر
  // في الحسبة الكاملة (التصفيات المقطوعة بتفضل لحد تاريخ القطع زي ما هي).
  // 🗓️ **دورة القبض**: القبض يوم 6، فسلفة يوم 3 أغسطس دين على مرتب **يوليو**
  //    (اللي بيتصرف 6 أغسطس)، وسلفة يوم 9 أغسطس بتروح لمرتب أغسطس.
  //    قبل كده كانت النافذة "لآخر الشهر التقويمي"، فالسلف من 1 لـ 6 كانت
  //    بتقع بره مرتب الشهر اللي بيتصرف فيه وتتأجل شهر كامل — بينما سقفها
  //    الشهري كان محسوب على الدورة الصح. الاتنين بقوا على نفس القاعدة.
  const _payDay = payDayOfMonth();
  const _periodKey = getMonthLabel(periodStart);
  const _fullPeriod = end >= naturalMonthEnd;
  let periodAdvances, advPrevCycle = 0;
  if(_fullPeriod && _payDay > 0){
    periodAdvances = allAdvances.filter(a=> a.employeeId===emp.id && advPayCycleOf(a, _payDay) === _periodKey);
    // ⚠️ سلف أيام 1→6 من نفس الشهر التقويمي بتتبع دورة الشهر **اللي قبله**.
    //    لو الشهر ده أول شهر بيتصرف من البرنامج، دي مش هتتخصم من أي حتة —
    //    فبنعرضها للمالك بدل ما تضيع في صمت.
    const _psC = cai(periodStart);                     // 🕒 بالقاهرة
    const _gapEnd = new Date(caiDayEnd(_psC.getFullYear(), _psC.getMonth()+1, _payDay));
    advPrevCycle = allAdvances.filter(a=> a.employeeId===emp.id
      && a.ts >= periodStart.getTime() && a.ts <= _gapEnd.getTime()
      && advPayCycleOf(a, _payDay) !== _periodKey)
      .reduce((s,a)=> s + (Number(a.amount)||0), 0);
    advPrevCycle = Math.round(advPrevCycle*100)/100;
  } else {
    // تصفية مقطوعة (إنهاء خدمة) — بتفضل لحد تاريخ القطع زي ما هي
    const _pc = cai(periodStart);                      // 🕒 بالقاهرة
    const _lastDay = new Date(Date.UTC(_pc.getFullYear(), _pc.getMonth()+1, 0)).getUTCDate();
    const _calMonthEnd = new Date(caiDayEnd(_pc.getFullYear(), _pc.getMonth()+1, _lastDay));
    const advEnd = _fullPeriod ? _calMonthEnd : end;
    periodAdvances = allAdvances.filter(a=> a.employeeId===emp.id && a.ts >= start.getTime() && a.ts <= advEnd.getTime());
    /* v663 (قرار المالك 28-11): سلف أيام 1→يوم القبض بتتبع مرتب الشهر **اللي قبله** (advPayCycleOf) وبتتخصم هناك.
       التصفية كانت بتخصمها تاني. بنشيلها من التصفية — إلا لو الموظف ملوش شهر قبل ده (اتعيّن الشهر ده) فتفضل هنا. */
    if(!_fullPeriod && _payDay > 0 && typeof advPayCycleOf === 'function'){
      const _hk = String(emp.hireDate || '').slice(0,10);
      const _startKey = caiDayKey(periodStart.getTime());
      const _hadPrev = _hk ? (_hk < _startKey) : (allShifts || []).some(s=> s && s.employeeId===emp.id && s.clockInTs < periodStart.getTime());
      if(_hadPrev){
        const _mine = periodAdvances.filter(a=> advPayCycleOf(a, _payDay) === _periodKey);
        advPrevCycle = Math.round(periodAdvances.filter(a=> _mine.indexOf(a) < 0).reduce((n,a)=> n + (Number(a.amount)||0), 0) * 100)/100;
        periodAdvances = _mine;
      }
    }
  }
  const advancesTotal = periodAdvances.reduce((sum,a)=> sum + a.amount, 0);
  // تفصيلة: سلف كاش عادية vs أوردرات شراء الموظفة (source بيبدأ بـ staff_order)
  const advCash = periodAdvances.filter(a=> String(a.source||'').indexOf('staff_order') !== 0).reduce((s,a)=> s + a.amount, 0);
  const advOrders = Math.round((advancesTotal - advCash) * 100)/100;

  // 🏦 v640 — رصيد الوقت بدل «كل 8 ساعات = يوم»: السالب يتخصم بسعر الدقيقة، الموجب أوفرتايم بنفس السعر،
  //    + الحافز الأسبوعي. بنود التأخير/الانصراف بدري القديمة مبتتحسبش (الرصيد بيغطيها) — البريك/التبديل/الغياب زي ما هم.
  let bank = null, bonus = null, weeklyBonusAmount = 0;
  let _otMin = overtimeMinutes, _otPay = overtimePay, _otPend = overtimePendingMin, _tcH = timeCreditHours, _tcD = timeCreditDays, _tcDed = timeCreditDeduction;
  if((typeof _bankOn==='function'?_bankOn:()=>false)(start.getTime()) && !isSetupShift(emp)){
    bank = bankMonthFor(emp, start.getTime(), end.getTime(), undefined, { dayOffKeys: (attendance.workedDayOffDates || []).map(x=> x.date) });   // v663
    const bm = TimeBank.money(bank.balanceMin, hourlyRate);
    const otherSum = monthlyTimeSummary(tcEntries.filter(x=> x.type !== 'late' && x.type !== 'early'), _tcfg);
    _otMin = bm.overtimeMin; _otPay = bm.overtimePay; _otPend = 0;
    _tcH = Math.round(bank.minusMin / 60 * 100) / 100; _tcD = otherSum.days;
    _tcDed = Math.round((bm.deduction + otherSum.days * dailyRate) * 100) / 100;
    bank.money = bm; bank.otherDays = otherSum.days; bank.otherHours = otherSum.totalHours;
    bonus = bankBonusFor(emp, start, end); weeklyBonusAmount = bonus.total;
  }
  const netSalary = Math.round((proratedBase - deductionAmount - _tcDed - adminDeductions + _otPay + dayOffBonusAmount + weeklyBonusAmount - advancesTotal) * 100)/100;
  return { proratedBase, overtimeMinutes:_otMin, overtimePay:_otPay, overtimePendingMin:_otPend, dayOffOccurrences, extraOffDays, deductionAmount,
           timeCreditHours:_tcH, timeCreditDays:_tcD, timeCreditDeduction:_tcDed, adminDeductions, adminDeductionItems,
           bank, bonus, weeklyBonusAmount,
           dayOffBonusDays, dayOffBonusHours, dayOffBonusAmount, advancesTotal, advCash, advOrders, advPrevCycle, netSalary, daysInCalc,
           attendedDays, elapsedWorkDays, absenceDays,
           absenceDates: attendance.absenceDates, dayOffDates: attendance.dayOffDates,
           workedDayOffDates: attendance.workedDayOffDates, incompleteShifts: attendance.incompleteShifts,
           attendanceRows: attendance.rows,
           // حقول توافق للتشخيص القديم — مش داخلة الحساب الجديد.
           weekRows, weeklyRequiredDays: elapsedWorkDays, weeklyAttendedDays: attendance.attendedWorkDays,
           legacyExtraOffDays, legacyDeduction,
           advanceItems: periodAdvances.slice().sort((a,b)=> (Number(b.ts)||0) - (Number(a.ts)||0)),
           attendanceStartKey: _fmtKey(cai(absenceRangeStart.getTime())),
           attendanceEndKey: _fmtKey(cai(elapsedEnd.getTime())),
           notYetHired:false };
}


// ===== 💼 Payroll integrity — مصدر واحد للحسبة قبل العرض والصرف =====
// يفصل الراتب عن العمولات ويمنع أي رقم "مستحق" لا يطابق المعادلة.
function payrollMoneyBreakdown(calc, due){
  const c = calc || {};
  const d = due || {};
  const base = Math.round((Number(c.proratedBase)||0)*100)/100;
  const salaryAdditions = Math.round(((Number(c.overtimePay)||0) + (Number(c.dayOffBonusAmount)||0) + (Number(c.weeklyBonusAmount)||0))*100)/100;
  const salaryDeductions = Math.round(((Number(c.deductionAmount)||0) + (Number(c.timeCreditDeduction)||0) + (Number(c.adminDeductions)||0) + (Number(c.advancesTotal)||0))*100)/100;
  const salaryNet = Math.round((base + salaryAdditions - salaryDeductions)*100)/100;
  const commissionsDue = Math.round((Number(d.totalDue)||0)*100)/100;
  const payoutIfAllCommissions = Math.round((salaryNet + commissionsDue)*100)/100;
  const engineNet = Math.round((Number(c.netSalary)||0)*100)/100;
  const delta = Math.round((engineNet - salaryNet)*100)/100;
  return { base, salaryAdditions, salaryDeductions, salaryNet, commissionsDue, payoutIfAllCommissions, engineNet, delta, ok: Math.abs(delta) < 0.01 };
}
function payrollIntegrityCheck(calc, due){
  const b = payrollMoneyBreakdown(calc, due);
  return {
    ...b,
    message: b.ok ? '' : ('عدم تطابق حساب المرتب: المحرك '+b.engineNet+' ج.م بينما المعادلة '+b.salaryNet+' ج.م')
  };
}

// ===== 👑 v519 — سيطرة الرواتب حسب الفرع =====
// التجميع دالة نقية عشان نفس الأرقام تظهر في الكارت والتفاصيل والاختبارات.
function payrollBranchTotals(rows){
  const money=n=>Math.round((Number(n)||0)*100)/100;
  const out=new Map();
  (rows||[]).forEach(r=>{
    const branch=String(r.branch||'').trim()||'بدون فرع';
    if(!out.has(branch)) out.set(branch,{
      branch,employees:0,paidEmployees:0,base:0,additions:0,deductions:0,
      manualDeductions:0,salaryNet:0,salaryDue:0,pointsDue:0,pointsDueAmount:0,
      otherCommissionsDue:0,totalDue:0
    });
    const x=out.get(branch);
    x.employees+=1;
    if(r.paid) x.paidEmployees+=1;
    ['base','additions','deductions','manualDeductions','salaryNet','salaryDue','pointsDue','pointsDueAmount','otherCommissionsDue','totalDue']
      .forEach(k=>{ x[k]=money(x[k]+(Number(r[k])||0)); });
  });
  return [...out.values()].sort((a,b)=>a.branch.localeCompare(b.branch,'ar'));
}
window.payrollBranchTotals=payrollBranchTotals;

function payrollPeriodRows(periodLabel, employees){
  const range=payPeriodRange(periodLabel);
  return (employees||[]).filter(e=>e && e.baseSalary && e.active!==false && !e.deletedAt).map(emp=>{
    const calc=computeSalary(emp,range.start,range.end);
    if(calc.notYetHired) return null;
    const due=commissionDueFor(emp,periodLabel);
    const pb=payrollMoneyBreakdown(calc,due);
    const paid=(allSalaryPayments||[]).find(p=>p.employeeId===emp.id && p.periodLabel===periodLabel);
    const salaryDue=paid?0:Math.max(0,pb.salaryNet);
    const otherCommissionsDue=Math.round(((Number(due.refDueAmt)||0)+(Number(due.tgtDueAmt)||0))*100)/100;
    return {
      employeeId:emp.id,employeeName:emp.name||'',branch:emp.branch||'',emp,calc,due,pb,paid:!!paid,
      base:pb.base,additions:pb.salaryAdditions,deductions:pb.salaryDeductions,
      manualDeductions:Number(calc.adminDeductions)||0,salaryNet:pb.salaryNet,salaryDue,
      pointsDue:Number(due.ptsDue)||0,pointsDueAmount:Number(due.ptsDueAmt)||0,
      otherCommissionsDue,totalDue:Math.round((salaryDue+(Number(due.totalDue)||0))*100)/100
    };
  }).filter(Boolean);
}
window.payrollPeriodRows=function(periodLabel){ return payrollPeriodRows(periodLabel,reviewEmployeesFor(viewBranch)); };

function renderPayrollBranchSummary(periodLabel, employees){
  const wrap=document.getElementById('salaryBranchControl'); if(!wrap) return;
  const totals=payrollBranchTotals(payrollPeriodRows(periodLabel,employees));
  const missing=(employees||[]).filter(e=>e&&e.active!==false&&!e.deletedAt&&!(Number(e.baseSalary)>0));
  if(!totals.length){
    wrap.innerHTML=missing.length?`<div style="margin:0 0 12px;color:#fbbf24;font-size:11px">⚠️ ${missing.length} موظف بدون راتب أساسي غير داخل الإجمالي: ${missing.map(e=>_payEsc(e.name||'—')).join('، ')}</div>`:'';
    return;
  }
  wrap.innerHTML=`<style>
    #salaryBranchControl{margin:0 0 14px}#salaryBranchControl .pbc-title{font-size:14px;font-weight:950;margin-bottom:8px}
    #salaryBranchControl .pbc-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(245px,1fr));gap:9px}
    #salaryBranchControl .pbc-card{background:linear-gradient(180deg,rgba(22,168,102,.12),rgba(255,255,255,.025));border:1px solid rgba(52,211,153,.28);border-radius:15px;padding:12px;color:inherit;text-align:right;font-family:inherit}
    #salaryBranchControl .pbc-head{display:flex;justify-content:space-between;gap:10px;align-items:center}.pbc-branch{font-weight:950;font-size:15px}.pbc-due{font-size:18px;font-weight:950;color:#49db7e;direction:ltr}
    #salaryBranchControl .pbc-lines{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-top:10px;font-size:10.5px;color:var(--sub)}#salaryBranchControl .pbc-lines b{display:block;color:#fff;font-size:12px;margin-top:2px;direction:ltr}
    #salaryBranchControl .pbc-open{width:100%;margin-top:10px;border:1px solid rgba(255,255,255,.13);background:#272833;color:#fff;border-radius:10px;padding:8px;font-family:inherit;font-weight:800;cursor:pointer}
  </style><div class="pbc-title">👑 إجمالي المطلوب لكل فرع — الراتب + النقط</div><div class="pbc-grid">${totals.map(t=>`
    <div class="pbc-card"><div class="pbc-head"><div><div class="pbc-branch">${_payEsc(t.branch)}</div><div style="font-size:10px;color:var(--sub)">${t.employees} موظف · ${t.paidEmployees} راتب مدفوع</div></div><div><div class="pbc-due">${_payMoney(t.totalDue)}</div><div style="font-size:9px;color:var(--sub);text-align:left">المطلوب الآن</div></div></div>
      <div class="pbc-lines"><span>رواتب غير مدفوعة<b>${_payMoney(t.salaryDue)}</b></span><span>النقط المتبقية<b>${_payPts(t.pointsDue)} = ${_payMoney(t.pointsDueAmount)}</b></span><span>عمولات أخرى متبقية<b>${_payMoney(t.otherCommissionsDue)}</b></span><span>إجمالي كل الخصومات<b style="color:#ff6b72">-${_payMoney(t.deductions)}</b></span><span>خصم مالي قابل للحذف<b style="color:#ff9a9f">-${_payMoney(t.manualDeductions)}</b></span></div>
      <button type="button" class="pbc-open" data-payroll-branch="${_payEsc(t.branch)}">فتح السيطرة والتفاصيل</button>
    </div>`).join('')}</div>${missing.length?`<div style="margin-top:8px;color:#fbbf24;font-size:11px">⚠️ ${missing.length} موظف بدون راتب أساسي غير داخل الإجمالي: ${missing.map(e=>_payEsc(e.name||'—')).join('، ')}</div>`:''}`;
  wrap.querySelectorAll('[data-payroll-branch]').forEach(btn=>{
    btn.onclick=()=>window.openPayrollBranchControl(btn.dataset.payrollBranch,periodLabel);
  });
}

window.getPayrollDeductionById=function(id){ return (allDeductions||[]).find(d=>String(d.id)===String(id))||null; };
window.payrollDeductionAlreadyPaid=function(item){
  if(!item) return false;
  const pk=String(item.date||'').slice(0,7);
  return !!(pk && (allSalaryPayments||[]).some(p=>p.employeeId===item.employeeId && p.periodLabel===pk));
};

window.openPayrollBranchControl=function(branch,periodLabel){
  const pk=periodLabel||window.salaryPeriodKey||defaultPayPeriodKey(new Date());
  const wanted=String(branch||'').trim()||'بدون فرع';
  const emps=reviewEmployeesFor('__ALL__').filter(e=>(String(e.branch||'').trim()||'بدون فرع')===wanted);
  const rows=payrollPeriodRows(pk,emps), total=payrollBranchTotals(rows)[0];
  if(!total){ alert('مفيش رواتب في الفرع للفترة دي'); return; }
  document.getElementById('payrollBranchOv')?.remove();
  const ov=document.createElement('div'); ov.id='payrollBranchOv'; ov.dataset.branch=wanted; ov.dataset.periodKey=pk;
  ov.style.cssText='position:fixed;inset:0;z-index:10030;background:rgba(0,0,0,.88);overflow:auto;padding:12px 8px 30px;color:#f5f5f7;font-family:Cairo,sans-serif';
  const typeLabel={late:'تأخير',shiftSwap:'تبديل شيفت',dayoffSwap:'تبديل إجازة',absence:'غياب',manual_money:'خصم مبلغ',manual_days:'خصم أيام'};
  ov.innerHTML=`<div style="max-width:720px;margin:auto;background:#171820;border:1px solid rgba(255,255,255,.12);border-radius:20px;padding:14px">
    <div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start"><div><div style="font-size:20px;font-weight:950">👑 سيطرة رواتب ${_payEsc(wanted)}</div><div style="font-size:11px;color:var(--sub)">${_payEsc(payPeriodLabelAr(pk))} · الراتب والنقط والخصومات من نفس حسبة الصرف</div></div><button class="backBtn" data-pbc-close>✕</button></div>
    <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:8px;margin:13px 0"><div style="background:rgba(34,197,94,.12);padding:11px;border-radius:12px;text-align:center;color:var(--sub);font-size:10px">المطلوب الآن<b style="display:block;color:#49db7e;font-size:20px;direction:ltr">${_payMoney(total.totalDue)}</b></div><div style="background:rgba(239,68,68,.1);padding:11px;border-radius:12px;text-align:center;color:var(--sub);font-size:10px">كل الخصومات<b style="display:block;color:#ff6b72;font-size:20px;direction:ltr">-${_payMoney(total.deductions)}</b></div></div>
    <div style="font-size:11px;color:#fbbf24;margin:0 2px 10px">زر الحذف يخص سجلات الخصم المالي فقط. الغياب ورصيد الوقت والسلف لهم مراجعتهم المنفصلة ولا يتم حذفهم من هنا.</div>
    ${rows.map(r=>{
      const locked=Math.max(0,r.deductions-r.manualDeductions);
      const items=(r.calc.adminDeductionItems||[]).filter(d=>!d.deleted);
      return `<section style="background:#20212a;border:1px solid rgba(255,255,255,.08);border-radius:15px;padding:11px;margin-top:9px"><div style="display:flex;justify-content:space-between;gap:10px"><div><b>${_payEsc(r.employeeName)}</b><div style="font-size:10px;color:var(--sub)">${r.paid?'✅ الراتب مدفوع':'⏳ الراتب غير مدفوع'}</div></div><div style="text-align:left"><b style="color:#49db7e;direction:ltr">${_payMoney(r.totalDue)}</b><div style="font-size:9px;color:var(--sub)">مطلوب الآن</div></div></div>
        <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:6px;margin-top:9px;font-size:10px;color:var(--sub);text-align:center"><span>صافي الراتب<b style="display:block;color:#fff">${_payMoney(r.salaryNet)}</b></span><span>النقط<b style="display:block;color:#fbbf24">${_payPts(r.pointsDue)} = ${_payMoney(r.pointsDueAmount)}</b></span><span>عمولات أخرى<b style="display:block;color:#fff">${_payMoney(r.otherCommissionsDue)}</b></span><span>خصومات لا تُحذف من هنا<b style="display:block;color:#ff9a9f">-${_payMoney(locked)}</b></span></div>
        ${items.length?`<div style="margin-top:9px;border-top:1px solid rgba(255,255,255,.07)">${items.map(d=>`<div style="display:flex;justify-content:space-between;gap:8px;align-items:center;padding:8px 0;border-bottom:1px solid rgba(255,255,255,.055);font-size:11px"><span><b>${_payEsc(typeLabel[d.type]||d.type||'خصم مالي')}</b> · ${_payEsc(d.date||'—')}${d.reason?' · '+_payEsc(d.reason):''}</span><span style="display:flex;gap:7px;align-items:center"><b style="color:#ff6b72;white-space:nowrap">-${_payMoney(d.amount)}</b><button type="button" class="backBtn" style="padding:5px 8px;color:#ff858b" data-delete-deduction="${_payEsc(d.id)}">حذف</button></span></div>`).join('')}</div>`:'<div style="font-size:10px;color:var(--sub);margin-top:9px">لا يوجد خصم مالي يدوي في الفترة.</div>'}
        <button type="button" class="backBtn" style="width:100%;margin-top:8px" data-open-payroll-emp="${_payEsc(r.employeeId)}">تفاصيل حساب الموظف</button>
      </section>`;
    }).join('')}
  </div>`;
  document.body.appendChild(ov);
  ov.querySelector('[data-pbc-close]').onclick=()=>ov.remove();
  ov.querySelectorAll('[data-delete-deduction]').forEach(btn=>btn.onclick=()=>window.deleteDeduction(btn.dataset.deleteDeduction));
  ov.querySelectorAll('[data-open-payroll-emp]').forEach(btn=>btn.onclick=()=>window.openPayrollEmployee(btn.dataset.openPayrollEmp,pk));
};

window.afterPayrollDeductionDeleted=function(id){
  allDeductions=(allDeductions||[]).map(d=>String(d.id)===String(id)?{...d,deleted:true,deletedAt:Date.now()}:d);
  deductions=allDeductions.filter(d=>d.branch===window.currentBranch&&!d.deleted);
  window.deductions=deductions;
  try{ window.renderDeductionsLog?.(); }catch(e){}
  try{ renderSalaryPanel(); }catch(e){}
  try{ refreshOpenPayrollEmployee(); }catch(e){}
  const open=document.getElementById('payrollBranchOv');
  if(open) window.openPayrollBranchControl(open.dataset.branch,open.dataset.periodKey);
};
if(typeof window!=='undefined'){
  window.payrollMoneyBreakdown = payrollMoneyBreakdown;
  window.payrollIntegrityCheck = payrollIntegrityCheck;
}

/* 🚪 v651 — المغادر في شاشة الرواتب والعمولات.
   القايمتين كانوا بيعرضوا **كل** موظفي الفرع، فاللي ساب الشغل يفضل ظاهر كل شهر ومعاه راتب محسوب،
   مع إن مستحقاته اتحسبت في التصفية (من أول الشهر لحد يوم خروجه).
   القاعدة:
     · الراتب   : يظهر بس في الشهور اللي خلصت **قبل** ما يمشي (شهر الخروج نفسه بتاع التصفية).
     · العمولات : تظهر لحد شهر الخروج (العمولة مش داخلة في التصفية)، وتختفي بعده.
     · مغادر من غير تاريخ معروف: يختفي من الشهر الجاري وطالع، ويفضل في الشهور القديمة.
   دالة خالصة عشان تتجرّب (tests/test-payroll-leavers-v651.js). */
function payrollLeaverVisible(emp, leftAtMs, startMs, endMs, kind, nowMs){
  if(!emp) return false;
  if(emp.active !== false && !emp.deletedAt) return true;
  var left = Number(leftAtMs) || Number(emp.deletedAt) || 0;
  if(!left) return Number(endMs) < Number(nowMs) && !(Number(startMs) <= Number(nowMs) && Number(nowMs) <= Number(endMs));
  if(kind === 'commission') return left >= Number(startMs);
  return left > Number(endMs);
}
function _leftAtMs(emp){
  if(!emp) return 0;
  var best = 0; (allTerminations || []).forEach(function(t){ if(t && t.employeeId === emp.id && Number(t.terminatedAt) > best) best = Number(t.terminatedAt); });
  return best || Number(emp.deletedAt) || 0;
}
function payrollEmployeesFor(branch, range, kind){
  var a = range.start.getTime(), b = range.end.getTime(), now = Date.now();
  return reviewEmployeesFor(branch).filter(function(e){ return payrollLeaverVisible(e, _leftAtMs(e), a, b, kind, now); });
}
window.payrollLeaverVisible = payrollLeaverVisible;
function renderSalaryPanel(){
  const wrap = $('#salaryList');
  if(!wrap) return;
  const periodLabel = window.salaryPeriodKey || defaultPayPeriodKey(new Date());
  _renderPeriodPicker('salaryPeriodSelect', periodLabel);
  const range = payPeriodRange(periodLabel);
  const emps = payrollEmployeesFor(viewBranch, range, 'salary');   // 🚪 من غير اللي سابوا الشغل قبل/خلال الفترة
  renderPayrollBranchSummary(periodLabel, emps);
  if(!emps.length){ wrap.innerHTML = '<div class="empty">لسه مفيش موظفين</div>'; return; }
  let _alerts = ''; try{ _alerts = bankPendingBonusesHtml() + bankAlertsHtml(); }catch(e){}
  const _calc = new Map(), _calcOf = e=>{ if(!_calc.has(e.id)) _calc.set(e.id, computeSalary(e, range.start, range.end)); return _calc.get(e.id); };
  let _ot = ''; try{ _ot = overtimeReviewHtml(emps, range, periodLabel, _calcOf); }catch(e){ console.warn('ot review', e); }
  const _otOpen = !!(document.getElementById('otReviewBox') && document.getElementById('otReviewBox').open);
  if(_otOpen) _ot = _ot.replace('<details id="otReviewBox"', '<details open id="otReviewBox"');
  wrap.innerHTML = _ot + _alerts + emps.map(e=>{
    if(!e.baseSalary){
      return `<div class="emp-row" style="padding:13px;"><div class="n">${e.name}</div><div class="meta">لسه مفيش مرتب أساسي</div></div>`;
    }
    const c = _calcOf(e);
    if(c.notYetHired){
      return `<div class="emp-row" style="padding:13px;"><div class="n">${e.name}</div><div class="meta">لسه معينش في الفترة دي</div></div>`;
    }
    const due = commissionDueFor(e, periodLabel);
    const pb = payrollMoneyBreakdown(c, due);
    const deductions = pb.salaryDeductions;
    const additions = pb.salaryAdditions;
    const grand = pb.salaryNet;
    const paid = allSalaryPayments.find(p=> p.employeeId===e.id && p.periodLabel===periodLabel);
    const warn = c.incompleteShifts.length ? `<span style="color:#f59e0b;">⚠️ ${c.incompleteShifts.length} شيفت مفتوح</span>` : '';
    return `<div class="emp-row" style="cursor:pointer;padding:13px;display:block;" onclick="openPayrollEmployee('${e.id}','${periodLabel}')">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;">
        <div><div class="n" style="font-size:15px;">${e.name}</div><div class="meta">${e.branch||''} ${warn}</div></div>
        <div style="text-align:left;color:var(--good);font-weight:900;font-size:15px;">${grand} ج.م<div style="font-size:9px;color:var(--sub);font-weight:600;">الصافي</div></div>
      </div>
      <div style="display:flex;gap:7px;flex-wrap:wrap;margin-top:9px;font-size:10.5px;">
        <span class="meta">أساسي <b>${Number(e.baseSalary).toFixed(0)}</b></span>
        <span class="meta">حضور <b>${c.attendedDays}</b></span>
        <span class="meta">غياب <b>${c.extraOffDays}</b></span>
        <span class="meta" style="color:${deductions?'var(--bad)':'var(--sub)'}">خصم <b>-${deductions}</b></span>
        <span class="meta" style="color:${additions?'var(--good)':'var(--sub)'}">إضافات راتب <b>+${additions}</b></span>
        ${due.totalDue>0?`<span class="meta" style="color:var(--gold)">عمولات منفصلة <b>+${due.totalDue}</b></span>`:''}
      </div>
      <div style="margin-top:7px;text-align:left;font-size:10px;color:var(--sub);">${paid?'✅ مدفوع':'اضغط للتفاصيل ←'}</div>
    </div>`;
  }).join('');
}

function _payMoney(v){
  let n = Math.round((Number(v)||0)*100)/100;
  if(Object.is(n,-0) || Math.abs(n)<0.005) n=0;
  return n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}) + ' ج.م';
}
function _payQty(v, unit){
  let n=Math.round((Number(v)||0)*10)/10; if(Object.is(n,-0)||Math.abs(n)<0.05)n=0;
  return n.toLocaleString('en-US',{maximumFractionDigits:1})+' '+unit;
}
function _payPts(v){ return fmtPts(Math.round((Number(v)||0)*100)/100); }
function _payEsc(v){ return esc(String(v==null?'':v)); }
function refreshOpenPayrollEmployee(){
  const old = document.getElementById('payrollEmpOv');
  if(!old || old.dataset.refreshing==='1') return;
  const empId = old.dataset.empId, pk = old.dataset.periodKey;
  if(!empId || !pk) return;
  old.dataset.refreshing='1';
  setTimeout(()=>{ try{ if(document.getElementById('payrollEmpOv')) window.openPayrollEmployee(empId,pk); }catch(e){ console.warn('payroll refresh',e); } }, 0);
}
window.refreshOpenPayrollEmployee = refreshOpenPayrollEmployee;

// ⭐ دفع النقط المتبقية من نفس صفحة تفاصيل المرتب بعد ما يكون الراتب اتصرف بالفعل.
// الراتب نفسه لا يُلمس هنا؛ بنسجل عمولة النقط فقط، وبعد Snapshot الصفحة تتحدث وتظهر صفر مستحق.
window.payPayrollPointsNow = async function(empId, periodKey, btn){
  const emp = allEmployees.find(e=>e.id===empId); if(!emp) return;
  const pk = periodKey || window.salaryPeriodKey || defaultPayPeriodKey(new Date());
  const due = commissionDueFor(emp, pk);
  if(!(due.ptsDue>0)){ refreshOpenPayrollEmployee(); return; }
  const rate = commissionRateForEmployee(emp);
  if(!(rate>0)){ alert('حدد قيمة النقطة الأول من إعدادات العمولات.'); return; }
  const amount = Math.round(due.ptsDue*rate*100)/100;
  if(!confirm('تأكيد دفع '+_payPts(due.ptsDue)+' نقطة = '+_payMoney(amount)+' لـ '+emp.name+'؟')) return;
  if(btn && btn.dataset.busy) return;
  if(btn){ btn.dataset.busy='1'; btn.disabled=true; btn.textContent='بيتسجل…'; }
  try{
    const safeEmp=String(emp.id).replace(/[^a-zA-Z0-9_-]/g,'_');
    const paidState=Math.round((Number(due.ptsPaid)||0)*100);
    const pointRef=doc(db,'sales_commission_payments','payroll_detail_'+safeEmp+'_'+pk+'_points_'+paidState);
    await runTransaction(db, async(tx)=>{
      const exists=await tx.get(pointRef);
      if(exists.exists()) throw new Error('__POINTS_ALREADY_PAID__');
      tx.set(pointRef, {
        employeeId:emp.id, employeeName:emp.name, branch:emp.branch,
        monthLabel:pk, pointsCount:due.ptsDue, commissionAmount:amount,
        source:'payroll_details', paidAt:Date.now()
      });
    });
    // تحديث فوري بصري؛ الـonSnapshot بعده يعيد الحساب من المصدر الحقيقي.
    if(btn) btn.textContent='✅ تم دفع النقط';
  }catch(err){
    console.error('تعذر دفع نقاط المرتب',err);
    if(err && err.message==='__POINTS_ALREADY_PAID__') refreshOpenPayrollEmployee();
    else alert('حصل خطأ: '+(err&&err.code?err.code:'غير معروف'));
    if(btn){ btn.disabled=false; btn.textContent='⭐ ادفع النقط المتبقية'; delete btn.dataset.busy; }
  }
};

/* 🏦 v640 — تفاصيل رصيد الوقت والحافز للمالك: كل شيفت (جه امتى · مشي امتى · المطلوب · الفرق) وكل أسبوع (الالتزام · التقييم · المبيعات) */
window.openPayrollBankDetails = function(empId, periodKey){
  const emp = allEmployees.find(e=> e.id===empId); if(!emp) return;
  const range = payPeriodRange(periodKey);
  const c = computeSalary(emp, range.start, range.end); if(!c.bank) return;
  const hm = ts => ts ? new Date(ts).toLocaleTimeString('ar-EG',{hour:'2-digit',minute:'2-digit'}) : '—';
  const old = document.getElementById('bankDetOv'); if(old) old.remove();
  const ov = document.createElement('div'); ov.id='bankDetOv';
  ov.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.88);z-index:10000;overflow:auto;padding:12px 8px 28px;color:#f5f5f7;font-family:inherit';
  const reasonAr = { forgot:'نسي الانصراف', manual:'يدوي', needs_review:'مستني مراجعة', open:'مفتوح', voided:'ملغي' };
  const rows = c.bank.rows.map(r=> `<tr style="border-top:1px solid rgba(255,255,255,.07)${r.counted?'':';opacity:.5'}"><td style="padding:6px 4px">${r.day.slice(5)}</td><td>${hm(r.clockInTs)}</td><td>${hm(r.clockOutTs)}</td><td style="direction:ltr;text-align:center">${r.lateMin?'<span style="color:#ff5b63">'+r.lateMin+'</span>':'0'}</td><td style="direction:ltr;text-align:center">${r.requiredMin?Math.round(r.requiredMin/60*10)/10:'—'}</td><td style="direction:ltr;text-align:center;font-weight:800;color:${r.delta<0?'#ff5b63':(r.delta>0?'#35d26f':'#aaa')}">${r.counted?TimeBank.fmtMin(r.delta):(reasonAr[r.reason]||r.reason)}</td></tr>`).join('');
  const weeks = (c.bonus?c.bonus.weeks:[]).map(w=> `<div style="display:flex;justify-content:space-between;gap:8px;padding:8px 0;border-top:1px solid rgba(255,255,255,.07);font-size:12px"><span>أسبوع ${w.key.slice(5)}<br><small style="color:#aaa">التزام ${w.parts.commit}/${w.max.commit} (تأخير ${w.st.lateMinTotal} د) · تقييم ${w.parts.rating}/${w.max.rating}${w.st.avgRating!=null?' ('+w.st.avgRating.toFixed(1)+'/4)':''} · مبيعات ${w.parts.sales}/${w.max.sales} (${fmtPts(w.st.points)}${w.st.target>0?' من '+w.st.target:''} ن)</small></span><b style="color:${w.decision==='approved'?'#35d26f':(w.decision==='pending'?'#fbbf24':'#ff5b63')};direction:ltr">${w.score}/100 → ${w.amount} ج ${w.decision==='approved'?'✅':(w.decision==='rejected'?'✖':(w.decision==='pending'?'⏳':''))}</b></div>`).join('') || '<div style="color:#aaa;font-size:12px">مفيش أسبوع مكتمل لسه</div>';
  ov.innerHTML = `<div style="max-width:560px;margin:auto;background:#171820;border:1px solid rgba(255,255,255,.12);border-radius:20px;padding:14px">
    <div style="display:flex;justify-content:space-between;align-items:center"><div><b style="font-size:17px">🏦 رصيد الوقت — ${_payEsc(emp.name)}</b><div style="font-size:11px;color:#aaa">${_payEsc(payPeriodLabelAr(periodKey))} · الرصيد ${TimeBank.fmtMin(c.bank.balanceMin)} · ${c.bank.lateCount} تأخير (${c.bank.lateMinTotal} د) · ${c.bank.forgotCount} شيفت منسي</div></div><button class="backBtn" onclick="document.getElementById('bankDetOv').remove()">✕</button></div>
    <table style="width:100%;border-collapse:collapse;font-size:12px;margin-top:10px"><tr style="color:#aaa;font-size:11px"><th style="text-align:right;padding:4px">يوم</th><th>جه</th><th>مشي</th><th>تأخير</th><th>المطلوب (س)</th><th>الرصيد</th></tr>${rows}</table>
    <div style="margin-top:14px;font-weight:900">🎁 الحافز الأسبوعي — ${_payMoney(c.weeklyBonusAmount)}</div>${weeks}
    <div style="margin-top:10px;font-size:11px;color:#aaa">الخصم = الدقايق السالبة × سعر الدقيقة (الأساسي ÷ 30 ÷ 8 ÷ 60) · الموجب أوفرتايم بنفس السعر · فترة السماح ${TimeBank.cfgOf(_timeCfgNow()).bankGraceMin} د</div>
  </div>`;
  document.body.appendChild(ov);
};
/* 🏦 v640 — إنذار التأخير المتكرر للمالك (فوق قايمة المرتبات) */
/* 🎁 v644 — حوافز الأسبوع المستنية اعتماد المالك (فوق المرتبات) */
function bankPendingBonusesHtml(){
  if(!(typeof _bankOn==='function'?_bankOn:()=>false)()) return '';
  const emps = reviewEmployeesFor(viewBranch); const items = [];
  const now = new Date(); const m = getMonthRange(now); const prev = getMonthRange(new Date(m.start.getTime() - 86400000));
  const autoMode = TimeBank.cfgOf(_timeCfgNow()).bonusApproval !== 'manual';
  const since = Date.now() - 21*86400000;   // آخر 3 أسابيع بس في اللوحة
  emps.forEach(e=>{ if(!e.baseSalary || isSetupShift(e)) return; try{ bankBonusFor(e, prev.start, m.end, Date.now()).weeks.forEach(w=>{ if(w.end < since) return; if(w.decision==='pending' || (autoMode && w.auto)) items.push({ e, w }); }); }catch(_){} });
  if(!items.length) return '';
  if(autoMode) return `<div style="background:rgba(34,197,94,.08);border:1px solid rgba(34,197,94,.3);border-radius:14px;padding:10px 12px;margin-bottom:10px;font-size:12.5px"><b>🎁 حوافز الأسبوع — اتعتمدت تلقائي (${items.length})</b> <small style="color:var(--sub)">بتدخل المرتب وبتظهر للموظفة من غير ما تعمل حاجة · تقدر تلغي أي واحدة</small>${items.map(({e,w})=>`<div style="display:flex;align-items:center;gap:8px;margin-top:6px;flex-wrap:wrap"><span style="flex:1"><b>${_payEsc(e.name)}</b> · أسبوع ${w.key.slice(5)} · ${w.score}/100 (التزام ${w.parts.commit} · تقييم ${w.parts.rating} · مبيعات ${w.parts.sales}) → <b>${w.amount} ج</b></span><button onclick="bankDecideBonus('${e.id}','${w.key}',false,0,${w.score})" style="border:0;border-radius:9px;background:#3b3b46;color:#fff;padding:6px 10px;font-family:inherit;font-weight:800;cursor:pointer">✖ إلغاء</button></div>`).join('')}</div>`;
  return `<div style="background:rgba(245,158,11,.1);border:1px solid rgba(245,158,11,.35);border-radius:14px;padding:10px 12px;margin-bottom:10px;font-size:12.5px"><b>🎁 حوافز أسبوعية مستنية اعتمادك (${items.length})</b>${items.map(({e,w})=>`<div style="display:flex;align-items:center;gap:8px;margin-top:6px;flex-wrap:wrap"><span style="flex:1"><b>${_payEsc(e.name)}</b> · أسبوع ${w.key.slice(5)} · ${w.score}/100 (التزام ${w.parts.commit} · تقييم ${w.parts.rating} · مبيعات ${w.parts.sales}) → <b>${w.amount} ج</b></span><button onclick="bankDecideBonus('${e.id}','${w.key}',true,${w.amount},${w.score})" style="border:0;border-radius:9px;background:#16a866;color:#fff;padding:6px 10px;font-family:inherit;font-weight:800;cursor:pointer">✅ اعتمد</button><button onclick="bankDecideBonus('${e.id}','${w.key}',false,0,${w.score})" style="border:0;border-radius:9px;background:#3b3b46;color:#fff;padding:6px 10px;font-family:inherit;font-weight:800;cursor:pointer">✖ ارفض</button></div>`).join('')}</div>`;
}
/* 🔎 v664 (24-12) — «أغلب الموظفين متحسبش ليهم ساعات إضافية»: جدول واحد يقول لكل موظف زاد كام، وإيه اللي أكل الزيادة،
   واتدفع له كام. لو المرتب اتصرف والحساب الجديد أعلى → الفرق المستحق بيبان. عرض بس، مبيكتبش حاجة. */
function overtimeReviewRow(emp, c, paid, shifts, graceLateMin){
  if(!c || !c.bank) return null;
  const x = TimeBank.explain(c.bank, shifts, graceLateMin);
  const nowNet = (Number(c.overtimePay)||0) - (Number(c.timeCreditDeduction)||0);
  const a = paid && paid.payrollAudit;
  const diff = a ? Math.round((nowNet - ((Number(a.overtimePay)||0) - (Number(a.timeCreditDeduction)||0)))*100)/100 : null;
  // انصراف اتسجّل بصورة، والسيستم كتب فوقه «نسيان» — الوقت الحقيقي ضاع، محتاج المالك يراجعه (v667)
  const lostOut = (shifts||[]).filter(s=> s && s.employeeId===emp.id && s.bankAutoEnd && !s.voided && (s.clockOutPhoto || s._has_clockOutPhoto) && (!c.bank.rows || c.bank.rows.some(r=> r.id===s.id))).map(s=> caiDayKey(s.clockInTs).slice(8)).sort();
  return { id:emp.id, name:emp.name, ...x, lostOut, pay:Number(c.overtimePay)||0, paid:!!paid, paidOvertime:a ? (Number(a.overtimePay)||0) : null, diff };
}
window.overtimeReviewRow = overtimeReviewRow;
function overtimeReviewHtml(emps, range, periodLabel, calcOf){
  if(!(typeof _bankOn==='function'?_bankOn:()=>false)(range.start.getTime())) return '';
  const grace = Number(complianceCfg.lateGraceMin)||0;
  const rows = emps.filter(e=> e.baseSalary && !isSetupShift(e)).map(e=>{ try{
    return overtimeReviewRow(e, (calcOf||(x=>computeSalary(x, range.start, range.end)))(e), allSalaryPayments.find(p=> p.employeeId===e.id && p.periodLabel===periodLabel), allShifts, grace);
  }catch(_){ return null; } }).filter(Boolean);
  if(!rows.length) return '';
  const h = m => TimeBank.fmtMin(m).replace(/^[+−]/,'');
  const due = rows.filter(r=> r.diff > 0.5);
  return `<details id="otReviewBox" style="border:1px solid var(--line);border-radius:14px;padding:10px 12px;margin-bottom:10px;font-size:12.5px"><summary style="cursor:pointer;font-weight:800">⏱️ مراجعة الأوفرتايم — ${_payEsc(payPeriodLabelAr(periodLabel))}${due.length?` <span style="color:#f59e0b">· ${due.length} ليهم فرق</span>`:''}</summary>
    <div style="color:var(--sub);margin:6px 0">زاد = كل الدقايق فوق شيفته · ناقص = تأخير أو مشي بدري · الأوفرتايم المدفوع = الفرق بينهم</div>
    ${rows.map(r=>`<div style="padding:9px 0;border-top:1px solid var(--line);cursor:pointer" onclick="openPayrollBankDetails('${r.id}','${periodLabel}')">
      <div style="display:flex;justify-content:space-between;gap:8px"><b>${_payEsc(r.name)}</b><b style="color:${r.balanceMin>0?'var(--good)':'var(--bad)'}">${r.balanceMin>0?'أوفرتايم '+h(r.balanceMin)+' = '+_payMoney(r.pay):'مفيش أوفرتايم'}</b></div>
      <div style="margin-top:3px">زاد ${h(r.plusMin)} (${r.plusDays} يوم) · ناقص ${h(r.minusMin)} (${r.minusDays} يوم)</div>
      ${r.allowedLateMin?`<div style="color:var(--sub)">منهم ${h(r.allowedLateMin)} تأخير جوه السماح (${grace} د)</div>`:''}
      ${r.forgotCount?`<div style="color:var(--sub)">${r.forgotCount} شيفت نسي فيه الانصراف — من غير أوفرتايم</div>`:''}
      ${r.lostOut&&r.lostOut.length?`<div style="color:#f59e0b;font-weight:800">⚠️ ${r.lostOut.length} شيفت فيه صورة انصراف بس السيستم قفله «نسيان» (أيام ${r.lostOut.join('، ')}) — راجع الوقت وعدّله</div>`:''}
      ${r.reviewCount?`<div style="color:var(--sub)">${r.reviewCount} شيفت مستني مراجعة — مش محسوب</div>`:''}
      ${r.diff>0.5?`<div style="color:#f59e0b;font-weight:800">اتصرف المرتب — فرق مستحق له: ${_payMoney(r.diff)}</div>`:''}
    </div>`).join('')}</details>`;
}
function bankAlertsHtml(){
  if(!(typeof _bankOn==='function'?_bankOn:()=>false)()) return '';
  const emps = reviewEmployeesFor(viewBranch); const ids = new Set(emps.map(e=>e.id));
  const al = TimeBank.lateAlerts((allShifts||[]).filter(s=> ids.has(s.employeeId)), _timeCfgNow());
  if(!al.length) return '';
  const cfg = TimeBank.cfgOf(_timeCfgNow());
  return `<div style="background:rgba(239,68,68,.12);border:1px solid rgba(239,68,68,.35);border-radius:14px;padding:10px 12px;margin-bottom:10px;font-size:12.5px"><b>⚠️ تأخير متكرر في آخر ${cfg.alertWindowDays} يوم</b>${al.map(a=>`<div style="margin-top:4px">• <b>${_payEsc(a.name)}</b> — ${a.count} مرات · متوسط ${a.avgMin} دقيقة</div>`).join('')}</div>`;
}
window.openPayrollEmployee = function(empId, periodKey){
  const emp = allEmployees.find(e=> e.id===empId); if(!emp) return;
  const pk = periodKey || window.salaryPeriodKey || defaultPayPeriodKey(new Date());
  const range = payPeriodRange(pk);
  const c = computeSalary(emp, range.start, range.end);
  const due = commissionDueFor(emp, pk);
  const rate = commissionRateForEmployee(emp);
  const hist = (emp.salaryHistory||[]).slice().reverse().slice(0,20);
  const old = document.getElementById('payrollEmpOv'); if(old) old.remove();
  const ov = document.createElement('div'); ov.id='payrollEmpOv';
  ov.dataset.empId=emp.id; ov.dataset.periodKey=pk;
  ov.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.86);z-index:9999;overflow:auto;padding:12px 8px 28px;';
  const pb = payrollMoneyBreakdown(c, due);
  const deductions = pb.salaryDeductions;
  const salaryAdditions = pb.salaryAdditions;
  const grandDue = pb.payoutIfAllCommissions;
  const actualDays = new Date(Date.UTC(Number(pk.slice(0,4)), Number(pk.slice(5,7)), 0)).getUTCDate();
  const paid = allSalaryPayments.find(p=>p.employeeId===emp.id && p.periodLabel===pk);
  const paidTotal = paid ? Number(paid.payoutTotal||paid.amount||0) : 0;
  const pointState = due.ptsDue>0
    ? `<div style="color:#fbbf24;font-weight:900;font-size:24px;direction:ltr">${_payPts(due.ptsDue)}</div><div style="font-size:10px;color:var(--sub)">نقطة متبقية للصرف</div>`
    : `<div style="color:#22c55e;font-weight:900;font-size:15px">✅ تم صرف كل النقط</div>`;
  const detailRow=(label,val,tone='')=>`<div class="pay-v393-row"><span>${label}</span><b class="${tone}" dir="ltr"><bdi>${val}</bdi></b></div>`;
  const section=(title,cls,body)=>`<section class="pay-v393-sec ${cls||''}"><div class="pay-v393-sec-title">${title}</div>${body}</section>`;
  const absenceText = c.absenceDates.length ? c.absenceDates.map(x=>x.date+(x.approved?' (مصرح)':'')).join('، ') : '—';
  const offText = c.dayOffDates.length ? c.dayOffDates.join('، ') : '—';
  const _bk = c.bank;
  const bankRow = _bk ? `<button type="button" onclick="openPayrollBankDetails('${emp.id}','${pk}')" style="width:100%;display:flex;justify-content:space-between;gap:14px;align-items:center;border:0;border-bottom:1px solid rgba(255,255,255,.055);background:transparent;color:inherit;padding:8px 0;font-family:inherit;cursor:pointer;text-align:right"><span style="color:#aaaab4;flex:1">🏦 رصيد الوقت <small style="color:#fbbf24">${TimeBank.fmtMin(_bk.balanceMin)} · ${_bk.lateCount} تأخير · اضغط للتفاصيل</small></span><b class="${_bk.balanceMin<0?'bad':'good'}" style="text-align:left;direction:ltr">${_bk.balanceMin<0 ? '-'+_payMoney(_bk.money.deduction) : '+'+_payMoney(_bk.money.overtimePay)}</b></button>`
    + (_bk.otherDays ? detailRow('بريك/تبديل/غياب · '+_payQty(_bk.otherHours,'ساعة'),'-'+_payMoney(Math.round(_bk.otherDays*(Number(emp.baseSalary||0)/30)*100)/100),'bad') : '') : '';
  const bonusRow = c.bonus ? detailRow('🎁 حافز أسبوعي معتمد · '+c.bonus.weeks.filter(w=>w.decision==='approved').length+' أسبوع'+(c.bonus.pending.length?' · <span style="color:#fbbf24">'+c.bonus.pending.length+' مستني اعتمادك</span>':''),'+'+_payMoney(c.weeklyBonusAmount),'good') : '';
  const timeCreditRow = _bk ? bankRow : `<button type="button" onclick="openPayrollTimeCreditDetails('${emp.id}','${pk}')" style="width:100%;display:flex;justify-content:space-between;gap:14px;align-items:center;border:0;border-bottom:1px solid rgba(255,255,255,.055);background:transparent;color:inherit;padding:8px 0;font-family:inherit;cursor:pointer;text-align:right"><span style="color:#aaaab4;flex:1">⏳ رصيد الوقت <small style="color:#fbbf24">اضغط للتفاصيل والتعديل</small></span><b class="bad" style="text-align:left;direction:ltr">${_payQty(c.timeCreditHours,'ساعة')} = -${_payMoney(c.timeCreditDeduction)}</b></button>`;
  const adminDeductionRows = (c.adminDeductionItems||[]).map(d=>{
    const unit = Number(d.days)>0 ? (' · '+_payQty(d.days,'يوم')) : '';
    const why = d.reason ? (' · '+_payEsc(d.reason)) : '';
    return detailRow((d.date||'—')+unit+why,'-'+_payMoney(d.amount),'bad');
  }).join('');
  const actions = paid
    ? `<div class="pay-v393-paid">✅ المرتب اتسجل صرفه${paidTotal?' · '+_payMoney(paidTotal):''}</div>
       ${due.ptsDue>0?`<button class="pay-v393-primary" onclick="payPayrollPointsNow('${emp.id}','${pk}',this)">⭐ ادفع النقط المتبقية — ${_payMoney(due.ptsDueAmt)}</button>`:''}`
    : (c.incompleteShifts.length
        ? `<div class="pay-v393-warn">⛔ فيه ${c.incompleteShifts.length} شيفت مفتوح — راجعه قبل الصرف</div>`
        : (new Date()>range.end
            ? `<button class="pay-v393-primary" onclick="openSalaryPayoutDialog('${emp.id}','${pk}')">💵 صرف المرتب + النقط — ${_payMoney(grandDue)}</button>`
            : `<div class="pay-v393-muted">الفترة لسه مفتوحة — الحساب ظاهر للمراجعة فقط</div>`));
  ov.innerHTML=`<style>
    #payrollEmpOv .pay-v393-card{max-width:540px;margin:auto;background:#171820;border:1px solid rgba(255,255,255,.12);border-radius:22px;padding:15px;color:#f5f5f7;box-shadow:0 22px 70px rgba(0,0,0,.4)}
    #payrollEmpOv .pay-v393-head{display:flex;justify-content:space-between;align-items:flex-start;gap:10px;padding:4px 2px 12px;border-bottom:1px solid rgba(255,255,255,.08)}
    #payrollEmpOv .pay-v393-title{font-size:20px;font-weight:950}.pay-v393-sub{font-size:11px;color:var(--sub);margin-top:3px}
    #payrollEmpOv .pay-v393-kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:12px 0}
    #payrollEmpOv .pay-v393-kpi{background:#20212a;border:1px solid rgba(255,255,255,.07);border-radius:13px;padding:10px;text-align:center;font-size:10px;color:var(--sub)}
    #payrollEmpOv .pay-v393-kpi b{display:block;margin-top:4px;font-size:16px;color:#fff;direction:ltr}
    #payrollEmpOv .pay-v393-sec{background:#1d1e27;border:1px solid rgba(255,255,255,.07);border-radius:16px;padding:10px 12px;margin-top:10px}
    #payrollEmpOv .pay-v393-sec.add{border-color:rgba(34,197,94,.22)} #payrollEmpOv .pay-v393-sec.ded{border-color:rgba(239,68,68,.22)} #payrollEmpOv .pay-v393-sec.pts{border-color:rgba(245,158,11,.38);background:linear-gradient(180deg,rgba(245,158,11,.08),#1d1e27)}
    #payrollEmpOv .pay-v393-sec-title{font-size:16px;font-weight:950;margin:1px 0 5px} #payrollEmpOv .add .pay-v393-sec-title{color:#35d26f} #payrollEmpOv .ded .pay-v393-sec-title{color:#ff5b63}
    #payrollEmpOv .pay-v393-row{display:flex;justify-content:space-between;gap:14px;padding:8px 0;border-bottom:1px solid rgba(255,255,255,.055);font-size:12px;align-items:flex-start}
    #payrollEmpOv .pay-v393-row:last-child{border-bottom:0} #payrollEmpOv .pay-v393-row span{color:#aaaab4;flex:1} #payrollEmpOv .pay-v393-row b{text-align:left;direction:ltr;max-width:64%;overflow-wrap:anywhere}
    #payrollEmpOv .good{color:#35d26f!important} #payrollEmpOv .bad{color:#ff5b63!important} #payrollEmpOv .gold{color:#fbbf24!important}
    #payrollEmpOv .pay-v393-points-top{display:grid;grid-template-columns:1fr 1fr;gap:8px;text-align:center;margin:8px 0 5px}.pay-v393-points-box{background:rgba(0,0,0,.16);border-radius:12px;padding:10px}
    #payrollEmpOv .pay-v393-primary{width:100%;border:0;border-radius:13px;background:#16a866;color:#fff;font-family:inherit;font-weight:950;font-size:14px;padding:13px 10px;margin-top:10px;cursor:pointer}.pay-v393-primary:disabled{opacity:.6}
    #payrollEmpOv .pay-v393-actions{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:12px}.pay-v393-actions button{min-height:43px}
    #payrollEmpOv .pay-v393-paid{background:rgba(34,197,94,.12);color:#49db7e;border:1px solid rgba(34,197,94,.25);padding:10px;border-radius:12px;text-align:center;font-size:12px;font-weight:800;margin-top:10px}
    #payrollEmpOv .pay-v393-warn{color:#fbbf24;text-align:center;padding:9px}.pay-v393-muted{color:var(--sub);font-size:11px;text-align:center;padding:9px}
    @media(max-width:430px){#payrollEmpOv{padding:0!important}#payrollEmpOv .pay-v393-card{border-radius:0;min-height:100dvh;border-left:0;border-right:0;padding:14px 12px}#payrollEmpOv .pay-v393-kpis{grid-template-columns:repeat(2,1fr)}#payrollEmpOv .pay-v393-kpi{padding:8px 5px}#payrollEmpOv .pay-v393-kpi b{font-size:14px}}
  </style><div class="pay-v393-card">
    <div class="pay-v393-head"><div><div class="pay-v393-title">تفاصيل المرتب</div><div class="pay-v393-sub">${_payEsc(emp.name)} · ${_payEsc(emp.branch||'')} · ${_payEsc(payPeriodLabelAr(pk))}</div></div><button class="backBtn" onclick="document.getElementById('payrollEmpOv').remove()">✕</button></div>
    <div class="pay-v393-kpis"><div class="pay-v393-kpi">الأساسي للفترة<b>${_payMoney(pb.base)}</b></div><div class="pay-v393-kpi">إضافات الراتب<b class="good">+${_payMoney(salaryAdditions)}</b></div><div class="pay-v393-kpi">الخصومات<b class="bad">-${_payMoney(deductions)}</b></div><div class="pay-v393-kpi">صافي الراتب<b class="good">${_payMoney(pb.salaryNet)}</b></div></div>
    ${!pb.ok?`<div class="pay-v393-warn" style="border:1px solid rgba(239,68,68,.4);background:rgba(239,68,68,.1);color:#ff6b72;border-radius:12px">⛔ ${_payEsc(payrollIntegrityCheck(c,due).message)} — الصرف متوقف</div>`:''}
    ${section('🗓️ الحضور','',
      detailRow('فترة حساب الحضور',(c.attendanceStartKey||'—')+' ← '+(c.attendanceEndKey||'—'))+
      detailRow('أيام الشهر',actualDays+' يوم')+
      detailRow('أيام العمل المطلوبة',c.elapsedWorkDays+' يوم')+
      detailRow('أيام الحضور المسجلة',c.attendedDays+' يوم')+
      detailRow('الإجازة الأسبوعية داخل الفترة',c.dayOffDates.length+' يوم')+
      detailRow('تواريخ الإجازة الأسبوعية',offText)+
      detailRow('غياب مخصوم · '+_payQty(c.extraOffDays,'يوم'),'-'+_payMoney(c.deductionAmount),'bad')+
      (c.absenceDates.length?detailRow('تواريخ الغياب',absenceText,'bad'):'')+
      (c.incompleteShifts.length?detailRow('⚠️ شيفتات غير مقفولة',c.incompleteShifts.map(x=>x.date).join('، '),'gold'):''))}
    ${section('＋ الإضافات','add',
      (c.proratedBase!==Number(emp.baseSalary)?detailRow('استحقاق الأساسي للفترة','+'+_payMoney(c.proratedBase),'good'):'')+
      detailRow('أوفرتايم · '+_payQty(c.overtimeMinutes/60,'ساعة'),'+'+_payMoney(c.overtimePay),'good')+
      detailRow('شغل يوم الإجازة · '+_payQty(c.dayOffBonusHours,'ساعة'),'+'+_payMoney(c.dayOffBonusAmount),'good')+
      bonusRow+
      detailRow('إجمالي إضافات الراتب','+'+_payMoney(salaryAdditions),'good'))}
    ${section('− الخصومات','ded',
      timeCreditRow+
      detailRow('خصومات إدارية','-'+_payMoney(c.adminDeductions),'bad')+
      adminDeductionRows+
      detailRow('سلف','-'+_payMoney(c.advCash),'bad')+
      detailRow('مشتريات','-'+_payMoney(c.advOrders),'bad')+
      (c.advancesTotal>0?`<div style="text-align:left;padding-top:8px"><button type="button" onclick="openPayrollAdvanceDetails('${emp.id}','${pk}')" style="border:1px solid rgba(255,255,255,.16);background:#2b2c36;color:#fff;border-radius:9px;padding:7px 10px;font-family:inherit;font-size:11px;cursor:pointer">التفاصيل والتواريخ</button></div>`:''))}
    ${section('⭐ النقط والعمولات','pts',
      `<div class="pay-v393-points-top"><div class="pay-v393-points-box"><div style="font-size:10px;color:var(--sub)">إجمالي نقاط الفترة</div><div style="font-size:20px;font-weight:950;margin-top:3px">${_payPts(due.ptsTotal)}</div></div><div class="pay-v393-points-box">${pointState}</div></div>`+
      detailRow('قيمة النقطة',_payMoney(rate),'gold')+
      detailRow('نقط مدفوعة قبل كده',_payPts(due.ptsPaid)+' نقطة')+
      detailRow('قيمة النقط المتبقية',_payMoney(due.ptsDueAmt),'gold')+
      detailRow('عمولة تنزيلات متبقية',_payMoney(due.refDueAmt),'good')+
      detailRow('عمولة تارجت متبقية',_payMoney(due.tgtDueAmt),'good')+
      detailRow('إجمالي العمولات المتبقية',_payMoney(due.totalDue),'good'))}
    ${section('💰 صافي الحساب','',
      detailRow('المعادلة',_payMoney(pb.base)+' + '+_payMoney(salaryAdditions)+' − '+_payMoney(deductions)+' = '+_payMoney(pb.salaryNet))+
      detailRow('صافي الراتب',_payMoney(pb.salaryNet),'good')+
      detailRow('العمولات المتبقية (منفصلة)',_payMoney(due.totalDue),'gold')+
      detailRow(paid?'المتبقي بعد صرف الراتب':'إجمالي الصرف لو ضمّيت كل العمولات',_payMoney(paid?due.totalDue:grandDue),'good'))}
    ${actions}
    <div class="pay-v393-actions"><button class="confirmBtnSmall" onclick="openAttendanceDaysDialog('${emp.id}','${pk}')">🗓️ سجل الأيام</button><button class="confirmBtnSmall" onclick="openSalaryPrintDialog('${emp.id}','${pk}')">🖨️ إيصال مفصل</button></div>
    ${hist.length?section('💵 سجل تعديل الراتب','',hist.slice(0,6).map(h=>detailRow(new Date(h.at).toLocaleString('ar-EG')+(h.by?' · '+h.by:''),_payMoney(h.from||0)+' ← '+_payMoney(h.to||0))).join('')):''}
  </div>`;
  document.body.appendChild(ov);
};

// ⏳ v492 — تفاصيل رصيد الوقت من داخل المرتب نفسه، مع إمكانية إلغاء/عذر أي بند.
/* 🕘 v630 — جنب كل بند رصيد: جت إمتى ومشيت إمتى ومعادها كام (طلب المالك).
   بنربط بالشيفت اللي عمل البند (sourceShiftId)، والبنود القديمة اللي ملهاش
   الحقل ده بنربطها بأول حضور لنفس الموظفة في نفس اليوم (بتوقيت القاهرة). */
function tcShiftFor(x, shifts){
  if(!x) return null;
  const all = shifts || [];
  if(x.sourceShiftId){ const s = all.find(s=>s && s.id===x.sourceShiftId); if(s) return s; }
  if(!x.date || !x.employeeId) return null;
  return all.filter(s=>s && s.employeeId===x.employeeId && s.clockInTs && caiDayKey(s.clockInTs)===x.date)
    .sort((a,b)=>(a.clockInTs||0)-(b.clockInTs||0))[0] || null;
}
function tcShiftLine(s, emp){
  if(!s) return '';
  const t = ts => new Date(ts).toLocaleTimeString('ar-EG',{hour:'2-digit',minute:'2-digit',timeZone:'Africa/Cairo'});
  const mins = s.clockOutTs ? Math.max(0, Math.round((s.clockOutTs - s.clockInTs)/60000)) : null;
  const sched = s.scheduledStartTime || (emp && emp.scheduledStartTime) || '';
  const schedEnd = s.scheduledEndTime || (emp && emp.scheduledEndTime) || '';
  return '🟢 جت ' + t(s.clockInTs) + ' · 🔴 ' + (s.clockOutTs ? 'مشيت ' + t(s.clockOutTs) : 'لسه مفتوح')
    + (mins !== null ? ' · اشتغلت ' + Math.floor(mins/60) + ':' + String(mins%60).padStart(2,'0') : '')
    + (sched ? ' · معادها ' + sched + (schedEnd ? '–' + schedEnd : '') : '')
    + (s.attendanceShiftMode === 'auto_other' ? ' · 🔀 جت على شيفت تاني' : '');
}
window.tcShiftFor = tcShiftFor; window.tcShiftLine = tcShiftLine;
/* 🧹 v633 — بنود انصراف بدري غلط (معاد شيفت كان مكتوب غلط): نعيد حسابها بالمنطق المصحّح،
   واللي المفروض ميكونش موجود يتعذر تلقائي. بيرجّع البنود المرشّحة. */
function wrongEarlyEntries(empId, rows){
  const cfg = window.timeCfg || timeCfgDefaults, emp = allEmployees.find(e=>e.id===empId);
  return (rows||[]).filter(x=>{
    if(!x || !tcCounts(x,cfg)) return false;
    const sh = tcShiftFor(x, window.allShifts||[]); if(!sh) return false;
    // v634: تأخير اتحسب على شيفتها الصباحي وهي جاية على معاد شيفت تاني → بالمنطق الجديد مفيش تأخير
    if(x.type==='late'){
      const r = resolveAttendanceShift(new Date(sh.clockInTs), emp, complianceCfg);
      if(r.mode!=='auto_other') return false;
      const c = cai(new Date(sh.clockInTs)), inMin = c.getHours()*60+c.getMinutes();
      return (inMin - _hm2min(r.start)) <= (Number(cfg.lateMinPerHour)||10);
    }
    if(x.type!=='early' || !sh.clockOutTs) return false;
    const def = (complianceCfg.shifts||{})[sh.attendanceShiftKey] || {};
    const se = sh.scheduledStartTime ? { ...(emp||{}), scheduledStartTime:sh.scheduledStartTime, scheduledEndTime:sh.scheduledEndTime || def.end || (emp&&emp.scheduledEndTime) } : emp;
    const req = scheduledShiftMinutes(se, complianceCfg, caiDayKey(sh.clockInTs));
    const worked = Math.round((sh.clockOutTs - sh.clockInTs)/60000);
    return earlyLeaveFromWorked(worked, req, Number(sh.lateMinutes)||0, cfg).hours === 0;
  });
}
window.wrongEarlyEntries = wrongEarlyEntries;
window.fixWrongEarly = async function(empId, pk){
  const emp = allEmployees.find(e=>e.id===empId); if(!emp) return;
  const range = payPeriodRange(pk);
  const rows = (window.allTimeCredit||[]).filter(x=>{ if(!x||x.employeeId!==empId) return false; const d=payrollDateFromKey(x.date); return d&&d>=range.start&&d<=range.end; });
  const bad = wrongEarlyEntries(empId, rows);
  if(!bad.length) return;
  if(!confirm('هيتعذر '+bad.length+' بند اتحسبوا غلط (جت على معاد شيفت تاني / اشتغلت مدة شيفتها كاملة). متأكد؟')) return;
  const patched = [];
  for(const x of bad){
    const patch = { hours:0, originalHours:(x.originalHours!=null?x.originalHours:x.hours), excused:true, excuseReason:(x.type==='late' ? 'تصحيح — جت على معاد شيفت تاني' : 'تصحيح — معاد الشيفت كان مكتوب غلط'), excusedAt:Date.now() };
    try{ await updateDoc(doc(db,'sales_time_credit', x.id), patch); patched.push({ ...x, ...patch }); }
    catch(e){ console.warn('fix early', x.id, e&&e.code); }
  }
  if(patched.length){
    const map = {}; patched.forEach(p=>{ map[p.id]=p; });
    setAttendanceRows('credits', (attendanceRows('credits')||[]).map(r=> map[r.id] || r));
    try{ await _employeeAudit(emp,'fix_wrong_early',{ count:patched.length, ids:patched.map(p=>p.id) }); }catch(_){}
  }
  try{ window.openPayrollTimeCreditDetails(empId, pk); }catch(_){}
};
window.openPayrollTimeCreditDetails = function(empId, periodKey){
  const emp = allEmployees.find(e=>e.id===empId); if(!emp) return;
  const pk = periodKey || window.salaryPeriodKey || defaultPayPeriodKey(new Date());
  const range = payPeriodRange(pk);
  const cfg = window.timeCfg || timeCfgDefaults;
  const labels = {late:'⏰ تأخير',break:'☕ بريك زايد',early:'🚪 انصراف بدري',swap:'🔄 تبديل',absence:'🚫 غياب بدون إذن'};
  const rows = (window.allTimeCredit||[]).filter(x=>{
    if(!x || x.employeeId!==empId) return false;
    const d=payrollDateFromKey(x.date); return d && d>=range.start && d<=range.end;
  }).sort((a,b)=>String(b.date||'').localeCompare(String(a.date||'')) || (Number(b.ts)||0)-(Number(a.ts)||0));
  const counted = rows.filter(x=>tcCounts(x,cfg));
  const total = counted.reduce((n,x)=>n+(Number(x.hours)||0),0);
  const _bad = wrongEarlyEntries(empId, rows);   // v633
  const fixBtn = _bad.length ? `<button type="button" onclick="fixWrongEarly('${empId}','${pk}')" style="width:100%;margin:0 0 12px;padding:10px;border:1px solid #ff5b63;background:rgba(255,91,99,.12);color:#ff9a9d;border-radius:12px;font:800 12.5px Cairo;cursor:pointer">🧹 فيه ${_bad.length} بند اتحسبوا غلط (جت على شيفت تاني / اشتغلت شيفتها كامل) — صحّحهم</button>` : '';
  const old=document.getElementById('payrollTcOv'); if(old) old.remove();
  const ov=document.createElement('div'); ov.id='payrollTcOv';
  ov.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.88);z-index:10050;overflow:auto;padding:12px 8px 28px;';
  const items = rows.length ? rows.map(x=>{
    const active=tcCounts(x,cfg), h=active?(Number(x.hours)||0):(Number(x.originalHours)||Number(x.hours)||0);
    const _sl = x.type==='absence' ? '' : tcShiftLine(tcShiftFor(x, window.allShifts||[]), emp);
    return `<div style="padding:10px 0;border-bottom:1px solid rgba(255,255,255,.08);${active?'':'opacity:.55'}">
      <div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start"><div><b>${labels[x.type]||_payEsc(x.type||'بند')}</b><div style="font-size:10.5px;color:var(--sub);margin-top:3px">${_payEsc(x.date||'')} ${x.note?'· '+_payEsc(x.note):''}</div>${_sl?`<div style="font-size:11px;color:#c9cbd6;margin-top:4px;line-height:1.6">${_payEsc(_sl)}</div>`:''}</div><b style="color:${active?'#ff5b63':'#888'};direction:ltr">${_payQty(h,'ساعة')}</b></div>
      ${active?`<button type="button" onclick="excusePayrollTimeCredit('${_payEsc(x.id)}','${empId}','${pk}')" style="margin-top:7px;border:1px solid rgba(255,255,255,.14);background:#292a34;color:#fff;border-radius:9px;padding:6px 10px;font-family:inherit;font-size:11px;cursor:pointer">🩺 إلغاء/عذر البند</button>`:`<div style="font-size:10.5px;color:#49db7e;margin-top:5px">✅ ملغي/معذور${x.excuseReason?' — '+_payEsc(x.excuseReason):''}</div>`}
    </div>`;
  }).join('') : '<div style="color:var(--sub);padding:14px 0;text-align:center">مفيش رصيد وقت في الفترة دي ✅</div>';
  ov.innerHTML=`<div style="max-width:500px;margin:auto;background:#171820;border:1px solid rgba(255,255,255,.12);border-radius:18px;padding:15px;color:#f5f5f7"><div style="display:flex;justify-content:space-between;gap:10px;align-items:center"><div><div style="font-size:18px;font-weight:950">⏳ رصيد الوقت</div><div style="font-size:11px;color:var(--sub)">${_payEsc(emp.name)} · ${_payEsc(payPeriodLabelAr(pk))}</div></div><button class="backBtn" onclick="document.getElementById('payrollTcOv').remove()">✕</button></div><div style="margin:12px 0;padding:10px;border-radius:12px;background:#20212a;display:flex;justify-content:space-between"><span>المحتسب حاليًا</span><b style="color:${total?'#ff5b63':'#49db7e'}">${_payQty(total,'ساعة')}</b></div>${fixBtn}${items}</div>`;
  document.body.appendChild(ov);
};
window.excusePayrollTimeCredit = async function(id,empId,pk){
  if(typeof window.excuseTimeCredit!=='function') return;
  await window.excuseTimeCredit(id);
  const ov=document.getElementById('payrollTcOv'); if(ov) ov.remove();
  try{ window.openPayrollTimeCreditDetails(empId,pk); }catch(e){}
};

// 💰🛒 تفاصيل السلف ومشتريات الموظف داخل دورة القبض — تجميعي + كل حركة بتاريخها.
// بنعرض نفس العناصر اللي دخلت computeSalary حرفياً، عشان الإجمالي والتفاصيل ما يختلفوش أبداً.
window.openPayrollAdvanceDetails = function(empId, periodKey){
  const emp = allEmployees.find(e=> e.id===empId); if(!emp) return;
  const pk = periodKey || window.salaryPeriodKey || defaultPayPeriodKey(new Date());
  const range = payPeriodRange(pk);
  const calc = computeSalary(emp, range.start, range.end);
  const items = Array.isArray(calc.advanceItems) ? calc.advanceItems : [];
  const esc = (v)=> String(v==null?'':v).replace(/[&<>\"']/g, m=>({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',"'":'&#39;'}[m]));
  const typeOf = (a)=> String(a.source||'').indexOf('staff_order')===0 ? '🛒 مشتريات' : '💰 سلفة';
  const dateOf = (a)=>{
    if(a.date) return String(a.date).slice(0,10);
    return a.ts ? new Date(a.ts).toLocaleDateString('ar-EG') : '—';
  };
  const cash = items.filter(a=> typeOf(a)==='💰 سلفة').reduce((sum,a)=>sum+(Number(a.amount)||0),0);
  const orders = items.filter(a=> typeOf(a)==='🛒 مشتريات').reduce((sum,a)=>sum+(Number(a.amount)||0),0);
  const total = Math.round((cash+orders)*100)/100;
  const old = document.getElementById('payrollAdvDetailsOv'); if(old) old.remove();
  const ov = document.createElement('div');
  ov.id='payrollAdvDetailsOv';
  ov.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.86);z-index:10020;overflow:auto;padding:14px;';
  const rows = items.length ? items.map(a=>{
    const type = typeOf(a);
    const inv = a.invoiceNo ? '<div style="font-size:10px;color:var(--sub);margin-top:3px;">فاتورة: '+esc(a.invoiceNo)+'</div>' : '';
    const note = a.note ? '<div style="font-size:10px;color:var(--sub);margin-top:3px;">'+esc(a.note)+'</div>' : '';
    return `<div style="padding:10px 0;border-bottom:1px solid rgba(255,255,255,.08);display:flex;justify-content:space-between;gap:12px;align-items:flex-start;">
      <div><div style="font-weight:800;font-size:12px;">${type}</div><div style="color:var(--sub);font-size:11px;margin-top:2px;">📅 ${esc(dateOf(a))}</div>${inv}${note}</div>
      <b style="color:#ef4444;white-space:nowrap;">-${Number(a.amount||0).toLocaleString('ar-EG')} ج.م</b>
    </div>`;
  }).join('') : '<div style="color:var(--sub);padding:18px 0;text-align:center;">مفيش سلف أو مشتريات في الدورة دي.</div>';
  ov.innerHTML=`<div style="max-width:520px;margin:auto;background:var(--card,#1d1d27);border:1px solid rgba(255,255,255,.12);border-radius:16px;padding:16px;">
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;"><div><div style="font-size:17px;font-weight:900;">سلف ومشتريات — ${esc(emp.name)}</div><div style="color:var(--sub);font-size:11px;">${esc(payPeriodLabelAr(pk))}</div></div><button class="backBtn" onclick="document.getElementById('payrollAdvDetailsOv').remove()">✕</button></div>
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:7px;margin:13px 0;">
      <div class="card" style="padding:9px;text-align:center;">💰 السلف<br><b>${Math.round(cash*100)/100}</b></div>
      <div class="card" style="padding:9px;text-align:center;">🛒 المشتريات<br><b>${Math.round(orders*100)/100}</b></div>
      <div class="card" style="padding:9px;text-align:center;color:#ef4444;">الإجمالي<br><b>-${total}</b></div>
    </div>
    <div style="font-weight:900;margin:8px 0 3px;">التفاصيل بالتواريخ</div>${rows}
  </div>`;
  document.body.appendChild(ov);
};

// ---------- 🧾 إيصال الراتب (80mm) — بيتطبع من برنتر الفرع عبر الكاشير ----------
function _nextMonthKey(key){
  const p = String(key||'').split('-').map(Number);
  let y = p[0], m = (p[1]||1);   // 1-based → الشهر اللي بعده
  if(m > 11){ m = 0; y += 1; }
  return y + '-' + String(m + 1).padStart(2, '0');
}
window._nextMonthKey = _nextMonthKey;

function buildSalaryReceiptPayload(emp, calc, periodLabel){
  const _pk = periodLabel || defaultPayPeriodKey(new Date());
  const money=(v)=>{ let n=Math.round((Number(v)||0)*100)/100; if(Object.is(n,-0)||Math.abs(n)<0.005)n=0; return (Number.isInteger(n)?String(n):n.toFixed(2).replace(/\.00$/,'').replace(/(\.\d)0$/,'$1'))+' ج.م'; };
  const pts=(v)=>fmtPts(Math.round((Number(v)||0)*100)/100);
  const due = commissionDueFor(emp, _pk);
  const pb = payrollMoneyBreakdown(calc, due);
  const payment = (allSalaryPayments || []).find(p=> p.employeeId === emp.id && p.periodLabel === _pk);
  const already = !!payment;
  const ptsCnt  = already ? due.ptsPaid       : due.ptsDue;
  const ptsAmt  = already ? due.ptsPaidAmt    : due.ptsDueAmt;
  const refCnt  = already ? due.refPaidCount  : due.refDueCount;
  const refAmt  = already ? due.refPaidAmt    : due.refDueAmt;
  const tgtAmt  = already ? due.tgtPaidAmt    : due.tgtDueAmt;
  const commTotal = Math.round((ptsAmt + refAmt + tgtAmt) * 100)/100;
  // الإيصال بعد الصرف يعرض الإجمالي التراكمي الحقيقي: الراتب + كل العمولات
  // المدفوعة للفترة، بما فيها أي نقط اتدفعت لاحقاً من نفس صفحة المرتب.
  const grand = already
    ? Math.round((pb.salaryNet + due.totalPaid) * 100)/100
    : Math.round((pb.salaryNet + commTotal) * 100)/100;
  const paidAt = payment && payment.paidAt ? Number(payment.paidAt) : Date.now();
  const rcptNo = 'SAL-' + String(_pk).replace('-','') + '-' + String(emp.id||'').replace(/[^a-zA-Z0-9]/g,'').slice(-5).toUpperCase();
  const lines=[];
  const add=(section,label,value,tone='')=>lines.push({'0':label,'1':value,section,label,value,tone});
  add('البيانات','الموظف',emp.name||'');
  add('البيانات','القسم / الفرع',emp.branch||'');
  add('البيانات','فترة المرتب',payPeriodLabelAr(_pk));
  add('الحضور','فترة حساب الحضور',(calc.attendanceStartKey||'—')+' ← '+(calc.attendanceEndKey||'—'));
  add('الحضور','أيام الشغل',(calc.attendedDays||0)+' من '+(calc.elapsedWorkDays||0)+' مطلوب');
  add('الحضور','أيام العمل المطلوبة',(calc.elapsedWorkDays||0)+' يوم');
  add('الحضور','أيام الحضور',(calc.attendedDays||0)+' يوم');
  add('الحضور','الإجازة الأسبوعية',(calc.dayOffDates||[]).length+' يوم');
  if((calc.dayOffDates||[]).length) add('الحضور','تواريخ الإجازة',(calc.dayOffDates||[]).join('، '));
  if((calc.absenceDates||[]).length) add('الحضور','تواريخ الغياب',(calc.absenceDates||[]).map(x=>x.date+(x.approved?' (مصرح)':'')).join('، '),'bad');
  add('الإضافات','الراتب الأساسي','+'+money(Number(emp.baseSalary)||0),'good');
  if(calc.proratedBase !== Number(emp.baseSalary||0)) add('الإضافات','استحقاق الأساسي للفترة','+'+money(calc.proratedBase),'good');
  if(calc.overtimePay>0) add('الإضافات','أوفرتايم '+Math.round(calc.overtimeMinutes/60*10)/10+' ساعة','+'+money(calc.overtimePay),'good');
  if(calc.dayOffBonusAmount>0) add('الإضافات','شغل يوم الإجازة '+calc.dayOffBonusHours+' ساعة','+'+money(calc.dayOffBonusAmount),'good');
  if(calc.deductionAmount>0) add('الخصومات','خصم غياب '+calc.extraOffDays+' يوم','-'+money(calc.deductionAmount),'bad');
  if(calc.timeCreditDeduction>0) add('الخصومات','رصيد الوقت '+calc.timeCreditHours+' ساعة','-'+money(calc.timeCreditDeduction),'bad');
  if(calc.adminDeductions>0) add('الخصومات','خصومات إدارية','-'+money(calc.adminDeductions),'bad');
  (calc.adminDeductionItems||[]).slice().reverse().forEach(d=>{
    const unit=Number(d.days)>0?(' · '+d.days+' يوم'):'';
    const why=d.reason?(' · '+d.reason):'';
    add('تفاصيل الخصومات اليدوية',(d.date||'—')+unit+why,'-'+money(d.amount),'bad');
  });
  if(calc.advCash>0) add('الخصومات','سلف كاش','-'+money(calc.advCash),'bad');
  if(calc.advOrders>0) add('الخصومات','مشتريات','-'+money(calc.advOrders),'bad');
  // كل سلفة/مشتريات بتاريخها — نخلي الإيصال أطول بدل ما نزود عرضه.
  (calc.advanceItems||[]).slice().reverse().forEach(a=>{
    const isOrder=String(a.source||'').indexOf('staff_order')===0;
    const dt=a.ts?new Date(Number(a.ts)).toLocaleDateString('en-CA'):'—';
    const inv=a.invoiceNo||a.orderNo||a.ref||'';
    add('تفاصيل السلف والمشتريات',dt+' · '+(isOrder?'مشتريات':'سلفة')+(inv?' · #'+inv:''),'-'+money(a.amount),'bad');
  });
  add('الصافي','معادلة الراتب',money(pb.base)+' + '+money(pb.salaryAdditions)+' - '+money(pb.salaryDeductions));
  add('الصافي','صافي الراتب',money(pb.salaryNet),'strong');
  add('النقط والعمولات','إجمالي نقاط الفترة',pts(due.ptsTotal)+' نقطة');
  add('النقط والعمولات',already?'نقط تم صرفها':'نقط مستحقة',pts(ptsCnt)+' نقطة');
  if(ptsCnt>0) add('النقط والعمولات','عمولة نقط ('+pts(ptsCnt)+' نقطة)','+'+money(ptsAmt),'good');
  if(refCnt>0) add('النقط والعمولات','عمولة تنزيلات ('+refCnt+')','+'+money(refAmt),'good');
  if(tgtAmt>0) add('النقط والعمولات','عمولة تارجت','+'+money(tgtAmt),'good');
  if(due.ptsDue>0 && already) add('النقط والعمولات','نقط متبقية بعد الصرف',pts(due.ptsDue)+' نقطة','warn');
  return {
    receiptKind:'salary_v393', title:'إيصال راتب', receiptNo:rcptNo,
    empName:emp.name||'', branch:emp.branch||'', period:payPeriodLabelAr(_pk)+' (الشهر كامل)', paidAt,
    lines,
    net:{label:'الإجمالي المستلم',value:money(grand)},
    extraNote:calc.advPrevCycle>0?'تنبيه: سلف '+money(calc.advPrevCycle)+' من دورة سابقة غير داخلة في الحساب ده':'',
    footer:'استلمت المبلغ المذكور أعلاه\nاسم المستلم: ____________________\nالتوقيع: ____________________'
  };
}

function _firestoreSafeReceiptPayload(payload){
  const p=payload||{};
  const row=(r)=>{
    if(Array.isArray(r)) return {label:r[0] ?? '',value:r[1] ?? ''};
    if(!r || typeof r!=='object') return {label:String(r??''),value:''};
    const out={};
    ['0','1','section','label','value','tone'].forEach(k=>{ if(r[k]!==undefined && !Array.isArray(r[k])) out[k]=r[k]; });
    if(out.label===undefined) out.label='';
    if(out.value===undefined) out.value='';
    return out;
  };
  return {
    ...p,
    lines: (Array.isArray(p.lines) ? p.lines : []).map(row),
    extra: (Array.isArray(p.extra) ? p.extra : []).map(row)
  };
}

async function queueSalaryPrint(emp, calc, periodLabel, targetBranch){
  await addDoc(printJobsCol, {
    type: 'salary_receipt',
    branch: targetBranch,
    payload: _firestoreSafeReceiptPayload(buildSalaryReceiptPayload(emp, calc, periodLabel)),
    status: 'pending', ts: Date.now(),
    requestedBy: 'admin'
  });
}
/* 💵 شاشة صرف المرتب — المرتب والنقط والعمولات في عملية واحدة يوم القبض.
   بتكتب مستند صرف المرتب + مستندات العمولة بنفس مفتاح الشهر، فشاشة
   العمولات بتشوفها مدفوعة فورًا ومحدش بياخدها مرتين. */
/* 🧮 حساب الإجمالي المستلم — مفصولة عن الشاشة عشان تتختبر لوحدها.
   بتقص عدد النقط على المستحق مهما اتكتب في الخانة (حارس فلوس مش شكل). */
function payoutBreakdown(calc, due, sel, rate){
  let pts = Math.round((Number(sel && sel.pts) || 0) * 100)/100;
  if(!(pts > 0)) pts = 0;
  if(pts > due.ptsDue) pts = due.ptsDue;
  const ptsAmt = Math.round(pts * (Number(rate) || 0) * 100)/100;
  const refAmt = (sel && sel.ref) ? due.refDueAmt : 0;
  const tgtAmt = (sel && sel.tgt) ? due.tgtDueAmt : 0;
  const commission = Math.round((ptsAmt + refAmt + tgtAmt) * 100)/100;
  return { pts, ptsAmt, refAmt, tgtAmt, commission,
           ptsLeft: Math.round((due.ptsDue - pts) * 100)/100,
           total: Math.round((payrollMoneyBreakdown(calc, due).salaryNet + commission) * 100)/100 };
}
window.payoutBreakdown = payoutBreakdown;

window.openSalaryPayoutDialog = function(empId, periodKey){
  const emp = allEmployees.find(e=> e.id === empId); if(!emp) return;
  const pk = periodKey || window.salaryPeriodKey || defaultPayPeriodKey(new Date());
  const range = payPeriodRange(pk);
  const calc = computeSalary(emp, range.start, range.end);
  const due = commissionDueFor(emp, pk);
  const rate = commissionRateForEmployee(emp);
  const pb = payrollMoneyBreakdown(calc, due);
  const integrity = payrollIntegrityCheck(calc, due);

  const row = (label, val, color)=> '<div style="display:flex; justify-content:space-between; gap:10px; padding:5px 0; font-size:12.5px;">'
    + '<span style="color:var(--sub,#9aa);">' + label + '</span>'
    + '<span style="font-weight:700;' + (color ? 'color:' + color + ';' : '') + '">' + val + '</span></div>';

  let body = row('الراتب الأساسي المتفق عليه', '+' + (Number(emp.baseSalary)||0));
  body += row('أساسي مستحق للفترة', '+' + pb.base, '#22c55e');
  if(calc.proratedBase !== Number(emp.baseSalary||0)) body += row('استحقاق الأساسي للفترة', '+' + calc.proratedBase, '#22c55e');
  body += row('🗓️ أيام الشغل', calc.attendedDays + ' من ' + calc.elapsedWorkDays + ' مطلوب');
  if(calc.overtimePay > 0) body += row('أوفرتايم (' + Math.round(calc.overtimeMinutes/60*10)/10 + ' ساعة)', '+' + calc.overtimePay, '#22c55e');
  if(calc.dayOffBonusAmount > 0) body += row('🎁 شغل يوم الإجازة (' + calc.dayOffBonusHours + ' ساعة)', '+' + calc.dayOffBonusAmount, '#22c55e');
  if(calc.deductionAmount > 0) body += row('غياب (' + calc.extraOffDays + ' يوم)', '-' + calc.deductionAmount, '#ef4444');
  if(calc.timeCreditDeduction > 0) body += row('⏳ رصيد وقت (' + calc.timeCreditHours + ' ساعة)', '-' + calc.timeCreditDeduction, '#ef4444');
  if(calc.adminDeductions > 0) body += row('خصومات إدارية', '-' + calc.adminDeductions, '#ef4444');
  if(calc.advCash > 0) body += row('💰 سلف كاش', '-' + calc.advCash, '#ef4444');
  if(calc.advOrders > 0) body += row('🛒 مشتريات (أوردرات)', '-' + calc.advOrders, '#ef4444');
  if(calc.advPrevCycle > 0) body += row('⚠️ سلف دورة سابقة (مش داخلة)', calc.advPrevCycle, '#f59e0b');
  body += '<div style="border-top:1px dashed rgba(255,255,255,.18); margin:7px 0;"></div>';
  body += row('المعادلة', pb.base + ' + ' + pb.salaryAdditions + ' - ' + pb.salaryDeductions);
  body += row('صافي الراتب', pb.salaryNet + ' ج.م', '#22c55e');

  const old = document.getElementById('payoutOv'); if(old) old.remove();
  const ov = document.createElement('div');
  ov.id = 'payoutOv';
  ov.style.cssText = 'position:fixed; inset:0; background:rgba(0,0,0,.8); z-index:9999; display:flex; align-items:flex-start; justify-content:center; padding:16px 10px; overflow-y:auto;';
  ov.innerHTML = '<div style="background:var(--card,#1d1d27); border:1px solid rgba(255,255,255,.12); border-radius:16px; padding:16px; max-width:400px; width:100%;">'
    + '<div style="font-weight:900; font-size:16px; text-align:center;">💵 صرف ' + emp.name + '</div>'
    + '<div style="color:var(--sub,#9aa); font-size:12px; text-align:center; margin:3px 0 12px;">' + payPeriodLabelAr(pk) + ' · ' + (emp.branch || '') + '</div>'
    + body
    + (due.ptsDue > 0
        ? '<div style="border-top:1px dashed rgba(255,255,255,.18); margin:9px 0;"></div>'
          + '<div style="display:flex; align-items:center; gap:8px; font-size:12.5px;">'
          + '<span style="flex:1; color:var(--sub,#9aa);">⭐ نقط مستحقة: ' + fmtPts(due.ptsDue) + ' × ' + rate + ' ج.م</span>'
          + '<input id="poPts" type="number" min="0" step="0.5" max="' + due.ptsDue + '" value="' + due.ptsDue + '" style="width:78px; padding:7px; border-radius:8px; text-align:center; font-family:inherit;">'
          + '<span style="color:var(--sub,#9aa);">نقطة</span></div>'
          + '<div id="poPtsAmt" style="text-align:left; font-size:11.5px; color:#facc15; margin-top:3px;"></div>'
        : '')
    + (due.refDueAmt > 0
        ? '<label style="display:flex; align-items:center; gap:8px; font-size:12.5px; margin-top:8px;"><input type="checkbox" id="poRef" checked> 📱 عمولة ' + due.refDueCount + ' تنزيل = ' + due.refDueAmt + ' ج.م</label>'
        : '')
    + (due.tgtDueAmt > 0
        ? '<label style="display:flex; align-items:center; gap:8px; font-size:12.5px; margin-top:6px;"><input type="checkbox" id="poTgt" checked> 🎯 عمولة تحقيق التارجت = ' + due.tgtDueAmt + ' ج.م</label>'
        : '')
    + (due.tgtStale ? '<div style="color:#f59e0b; font-size:11px; margin-top:6px;">⏳ بيانات التارجت لسه بتتحمّل للفترة دي</div>' : '')
    + '<div id="poTotal" style="margin-top:12px; padding:11px; border-radius:12px; background:rgba(34,197,94,.14); text-align:center; font-weight:900; font-size:17px;"></div>'
    + (!integrity.ok ? '<div style="margin-top:8px;padding:9px;border-radius:10px;background:rgba(239,68,68,.12);color:#ef4444;font-size:11.5px;text-align:center">⛔ '+integrity.message+'</div>' : '')
    + '<label style="display:flex;align-items:flex-start;gap:8px;margin-top:10px;font-size:11.5px;color:var(--sub,#9aa)"><input id="poReviewed" type="checkbox"> راجعت الحضور والإجازات والغياب والسلف والمشتريات والإضافات.</label>'
    + '<label style="display:flex;align-items:flex-start;gap:8px;margin-top:7px;font-size:11.5px;color:var(--sub,#9aa)"><input id="poApproved" type="checkbox"> أعتمد المبلغ النهائي للصرف.</label>'
    + '<div id="poErr" style="color:#ef4444; font-size:11.5px; margin-top:6px; text-align:center;"></div>'
    + '<div style="display:flex; gap:8px; margin-top:12px;">'
      + '<button id="poGo" class="confirmBtn" style="flex:2;">✅ سجّل الصرف واطبع</button>'
      + '<button onclick="document.getElementById(\'payoutOv\').remove()" class="backBtn" style="flex:1;">إلغاء</button>'
    + '</div>'
  + '</div>';
  document.body.appendChild(ov);

  const ptsInput = ov.querySelector('#poPts');
  const refBox = ov.querySelector('#poRef');
  const tgtBox = ov.querySelector('#poTgt');
  function refresh(){
    const s = payoutBreakdown(calc, due, {
      pts: ptsInput ? parseFloat(ptsInput.value) : 0,
      ref: !!(refBox && refBox.checked),
      tgt: !!(tgtBox && tgtBox.checked),
    }, rate);
    const amtEl = ov.querySelector('#poPtsAmt');
    if(amtEl) amtEl.textContent = '= ' + s.ptsAmt + ' ج.م' + (s.ptsLeft > 0 ? ' · هيفضل مستحق ' + fmtPts(s.ptsLeft) + ' نقطة' : '');
    ov.querySelector('#poTotal').textContent = '💵 الإجمالي المستلم ' + s.total + ' ج.م';
    return s;
  }
  if(ptsInput) ptsInput.addEventListener('input', refresh);
  if(refBox) refBox.addEventListener('change', refresh);
  if(tgtBox) tgtBox.addEventListener('change', refresh);
  refresh();

  ov.querySelector('#poGo').addEventListener('click', async ()=>{
    const btn = ov.querySelector('#poGo');
    if(btn.dataset.busy) return;                 // 🛡️ ضغطة تانية = صرفتين
    const s = refresh();
    // 🧮 ممنوع الصرف لو المصدر الحسابي نفسه مش متزن.
    const liveIntegrity = payrollIntegrityCheck(calc, due);
    if(!liveIntegrity.ok){
      alert('⛔ الصرف متوقف: ' + liveIntegrity.message); return;
    }
    if(!(ov.querySelector('#poReviewed') && ov.querySelector('#poReviewed').checked)){
      alert('راجع الحضور والغياب والسلف والإضافات الأول.'); return;
    }
    if(!(ov.querySelector('#poApproved') && ov.querySelector('#poApproved').checked)){
      alert('لازم تعتمد المبلغ النهائي قبل الصرف.'); return;
    }
    // 🛡️ الشيفت المفتوح لازم يتراجع قبل قفل المرتب.
    if(calc.incompleteShifts && calc.incompleteShifts.length){
      alert('⚠️ فيه شيفت غير مقفول. راجعه قبل صرف المرتب.'); return;
    }
    // 🛡️ صرف واحد فقط لكل موظف/فترة. أي فرق لاحق يتسجل كتسوية منفصلة.
    const prev = (allSalaryPayments || []).filter(p=> p.employeeId === emp.id && p.periodLabel === pk);
    if(prev.length){ alert('المرتب متسجل صرفه بالفعل للفترة دي. أي فرق يتسجل كتسوية منفصلة.'); return; }
    if(!confirm('تأكيد صرف ' + s.total + ' ج.م لـ ' + emp.name + ' عن ' + payPeriodLabelAr(pk) + '؟')) return;
    btn.dataset.busy = '1'; btn.disabled = true; btn.textContent = 'بيتسجل…';
    try{
      const safeEmp = String(emp.id).replace(/[^a-zA-Z0-9_-]/g,'_');
      const salaryRef = doc(db,'sales_salary_payments', safeEmp + '_' + pk);
      const paidAt = Date.now();
      await runTransaction(db, async (tx)=>{
        const exists = await tx.get(salaryRef);
        if(exists.exists()) throw new Error('__SALARY_ALREADY_PAID__');
        tx.set(salaryRef, {
          employeeId: emp.id, employeeName: emp.name, branch: emp.branch,
          periodLabel: pk, amount: liveIntegrity.salaryNet,
          commissionAmount: Math.round((s.ptsAmt + s.refAmt + s.tgtAmt) * 100)/100,
          payoutTotal: s.total, paidAt,
          status: 'paid', reviewedAt: paidAt, approvedAt: paidAt,
          reviewedBy: (_auth.currentUser && _auth.currentUser.email) || 'admin',
          payrollAudit: {
            base: liveIntegrity.base,
            salaryAdditions: liveIntegrity.salaryAdditions,
            salaryDeductions: liveIntegrity.salaryDeductions,
            salaryNet: liveIntegrity.salaryNet,
            overtimePay: Math.round((Number(calc.overtimePay)||0)*100)/100,
            dayOffBonusAmount: Math.round((Number(calc.dayOffBonusAmount)||0)*100)/100,
            absenceDeduction: Math.round((Number(calc.deductionAmount)||0)*100)/100,
            timeCreditDeduction: Math.round((Number(calc.timeCreditDeduction)||0)*100)/100,
            adminDeductions: Math.round((Number(calc.adminDeductions)||0)*100)/100,
            advancesTotal: Math.round((Number(calc.advancesTotal)||0)*100)/100,
            formulaOk: true
          }
        });
        if(s.pts > 0) tx.set(doc(db,'sales_commission_payments','salary_'+safeEmp+'_'+pk+'_points'), {
          employeeId: emp.id, employeeName: emp.name, branch: emp.branch,
          monthLabel: pk, pointsCount: s.pts, commissionAmount: s.ptsAmt,
          withSalary: true, partial: s.pts < due.ptsDue, paidAt
        });
        if(s.refAmt > 0) tx.set(doc(db,'sales_commission_payments','salary_'+safeEmp+'_'+pk+'_referrals'), {
          employeeId: emp.id, employeeName: emp.name, branch: emp.branch, type: 'referrals',
          monthLabel: pk, pointsCount: due.refDueCount, commissionAmount: s.refAmt,
          withSalary: true, paidAt
        });
        if(s.tgtAmt > 0) tx.set(doc(db,'sales_commission_payments','salary_'+safeEmp+'_'+pk+'_target'), {
          employeeId: emp.id, employeeName: emp.name, branch: emp.branch, type: 'target',
          monthLabel: pk, commissionAmount: s.tgtAmt,
          salesBase: (due.tgt && due.tgt.empSales) ? Math.round(due.tgt.empSales) : 0,
          withSalary: true, paidAt
        });
      });
      ov.remove();
      openSalaryPrintDialog(emp.id, pk);
    }catch(err){
      console.error('تعذر تسجيل الصرف', err);
      const e2 = ov.querySelector('#poErr');
      if(e2) e2.textContent = (err && err.message==='__SALARY_ALREADY_PAID__') ? 'المرتب اتصرف بالفعل — مفيش صرف مكرر.' : ('حصل خطأ: ' + (err && err.code ? err.code : 'غير معروف'));
      btn.disabled = false; btn.textContent = '✅ سجّل الصرف واطبع'; delete btn.dataset.busy;
    }
  });
};

window.openSalaryPrintDialog = function(empId, periodLabel){
  const emp = allEmployees.find(e=> e.id === empId); if(!emp) return;
  // 🔴 كان بيحسب المرتب على الشهر الجاري ويكتب عليه عنوان الشهر المطلوب
  const _pk = periodLabel || defaultPayPeriodKey(new Date());
  const mr = payPeriodRange(_pk);
  const calc = computeSalary(emp, mr.start, mr.end);
  const branches = [...new Set(allEmployees.map(e=> (e.branch||'').trim()).filter(Boolean))].sort();
  const old = document.getElementById('salPrintOv'); if(old) old.remove();
  const ov = document.createElement('div');
  ov.id = 'salPrintOv';
  ov.style.cssText = 'position:fixed; inset:0; background:rgba(0,0,0,.72); z-index:9999; display:flex; align-items:center; justify-content:center; padding:16px;';
  ov.innerHTML = `<div style="background:var(--card,#1d1d27); border:1px solid rgba(255,255,255,.12); border-radius:16px; padding:18px; max-width:340px; width:100%; text-align:center;">
    <div style="font-weight:800; font-size:15px;">🖨️ طباعة إيصال راتب ${emp.name}</div>
    <div style="color:var(--sub); font-size:12px; margin:6px 0 12px;">هيطلع من برنتر الفرع اللي تختاره (لازم برنامج الكاشير مفتوح هناك)</div>
    <select id="salPrintBranch" style="width:100%; padding:11px; border-radius:10px; font-family:inherit; font-size:13px; text-align:center;">
      ${branches.map(b=>`<option ${b===emp.branch?'selected':''}>${b}</option>`).join('')}
    </select>
    <div style="display:flex; gap:8px; margin-top:12px;">
      <button id="salPrintGo" class="confirmBtn" style="flex:2;">🖨️ اطبع</button>
      <button onclick="document.getElementById('salPrintOv').remove()" class="backBtn" style="flex:1;">إغلاق</button>
    </div>
  </div>`;
  document.body.appendChild(ov);
  ov.querySelector('#salPrintGo').addEventListener('click', async ()=>{
    const b = ov.querySelector('#salPrintBranch').value;
    try{
      await queueSalaryPrint(emp, calc, periodLabel, b);
      ov.remove();
      alert('🖨️ اتبعت للطباعة على برنتر ' + b + ' — هيطلع خلال ثواني لو الكاشير مفتوح هناك');
    }catch(e){ alert('حصل خطأ: ' + (e.code||e.message)); }
  });
};

function renderSalaryPaymentLog(){
  const wrap = $('#salaryPaymentLogList');
  if(!wrap) return;
  const branchEmpIds = new Set(reviewEmployeesFor(viewBranch).map(e=>e.id));
  const branchPayments = allSalaryPayments.filter(p=> branchEmpIds.has(p.employeeId));
  if(branchPayments.length === 0){ wrap.innerHTML = '<div class="empty">لسه مفيش رواتب اتصرفت</div>'; return; }
  const sorted = [...branchPayments].sort((a,b)=> b.paidAt - a.paidAt);

  const byMonth = new Map();
  sorted.forEach(p=>{
    const key = p.periodLabel || 'غير معروف';
    if(!byMonth.has(key)) byMonth.set(key, []);
    byMonth.get(key).push(p);
  });

  wrap.innerHTML = Array.from(byMonth.entries()).map(([monthKey, items])=>{
    const monthTotal = items.reduce((sum,p)=> sum + p.amount, 0);
    const rows = items.map(p=>{
      const dateStr = new Date(p.paidAt).toLocaleDateString('ar-EG');
      return `<tr><td>${p.employeeName}</td><td style="color:var(--good); font-weight:700;">${p.amount} ج.م</td><td>${dateStr}</td></tr>`;
    }).join('');
    return `
    <div class="dayLogGroup">
      <div class="dayLogHead" data-group="${monthKey}">
        <span>${monthKey}</span>
        <span style="color:var(--good);">${monthTotal} ج.م (${items.length}) <span class="chev">▾</span></span>
      </div>
      <div class="dayLogBody">
        <table class="logTable"><thead><tr><th>الموظف</th><th>المبلغ</th><th>تاريخ الصرف</th></tr></thead><tbody>${rows}</tbody></table>
      </div>
    </div>`;
  }).join('');
  wireDayLogToggles(wrap);
}

// ---------- ✏️ تعديل اسم الموظف (admin) ----------
// ⚠️ السجلات القديمة (النقط · التقييمات · كشوف المرتبات) بتحتفظ بنسخة من
//    الاسم وقت ما اتسجلت — التعديل مش بيرجع يغيّرها. عشان كده نسبة التقييم
//    بتشتغل بالـ`servedByEmployeeId` الأول والاسم فولباك، فالتعديل مش
//    بيكسّرها. بس بننبّه المستخدم بصراحة.
window.renameEmp = async function(id){
  const emp = allEmployees.find(e=> e.id === id);
  if(!emp) return;
  const cur = emp.name || '';
  const v = prompt('الاسم المعروض للموظف'
    + (emp.fullName && emp.fullName !== cur ? '\nالاسم الرسمي: ' + emp.fullName : '')
    + '\n\n⚠️ السجلات القديمة هتفضل بالاسم القديم.', cur);
  if(v === null) return;
  const next = String(v).trim().replace(/\s+/g, ' ');
  if(next.length < 2){ alert('الاسم قصير أوي'); return; }
  if(next === cur) return;
  const clash = allEmployees.find(e=> e.id !== id && e.branch === emp.branch
    && e.active !== false && (e.name || '') === next);
  if(clash && !confirm('⚠️ فيه موظف تاني بنفس الاسم في نفس الفرع.\n\nالتقارير القديمة بتربط بالاسم في بعض الحالات — ممكن يحصل لخبطة.\n\nتكمّل؟')) return;
  try{
    await updateDoc(doc(db, 'sales_employees', id), { name: next, nameEditedAt: Date.now() });
    emp.name = next;
    if(typeof renderTerminationPanel === 'function') renderTerminationPanel();
    if(typeof renderStaffOverview === 'function') renderStaffOverview();
    alert('تم ✅ الاسم بقى: ' + next);
  }catch(e){ alert('تعذر التعديل: ' + (e && e.message ? e.message : '')); }
};

// ---------- EMPLOYEE TERMINATION (admin) ----------
let pendingTerminateEmpId = null;

function renderTerminationPanel(){
  const wrap = $('#terminateEmpList');
  if(!wrap) return;
  if(currentEmployeesFor(viewBranch).length === 0){ wrap.innerHTML = '<div class="empty">لسه مفيش موظفين</div>'; return; }
  wrap.innerHTML = currentEmployeesFor(viewBranch).map(e=> `
    <div class="emp-row">
      <div class="n">${e.name}${e.fullName && e.fullName !== e.name
        ? `<div style="font-size:10px; color:var(--sub); font-weight:400;">${e.fullName}</div>` : ''}</div>
      <button class="renameBtn" data-id="${e.id}" style="border:1px solid var(--line); background:transparent; color:var(--fg); padding:8px 11px; border-radius:8px; font-family:'Cairo'; font-weight:700; font-size:12px; cursor:pointer;">✏️ الاسم</button>
      <button data-id="${e.id}" style="border:none; background:var(--bad); color:#fff; padding:8px 14px; border-radius:8px; font-family:'Cairo'; font-weight:700; font-size:12px; cursor:pointer;">🚪 إنهاء الخدمة</button>
    </div>
  `).join('');
  wrap.querySelectorAll('.renameBtn').forEach(btn=>{
    btn.addEventListener('click', (ev)=>{ ev.stopPropagation(); renameEmp(btn.dataset.id); });
  });
  wrap.querySelectorAll('button:not(.renameBtn)').forEach(btn=>{
    btn.addEventListener('click', ()=>{
      pendingTerminateEmpId = btn.dataset.id;
      const emp = allEmployees.find(e=> e.id === pendingTerminateEmpId);
      $('#terminateConfirmName').textContent = emp ? 'إنهاء خدمة: ' + emp.name : '—';
      $('#terminateConfirmPass').value = '';
      $('#terminateConfirmErr').textContent = '';
      $('#terminateConfirmOverlay').classList.add('show');
    });
  });
}

$('#terminateConfirmCancel')?.addEventListener('click', ()=>{
  $('#terminateConfirmOverlay').classList.remove('show');
  pendingTerminateEmpId = null;
});

let _terminating = false;
$('#terminateConfirmBtn')?.addEventListener('click', async ()=>{
  const pass = $('#terminateConfirmPass').value;
  if(pass !== ADMIN_CODE){ $('#terminateConfirmErr').textContent = 'كود غلط'; return; }
  const emp = allEmployees.find(e=> e.id === pendingTerminateEmpId);
  if(!emp){ $('#terminateConfirmOverlay').classList.remove('show'); return; }
  // 🛡️ ثغرة التصفيتين: دبل كليك (أو موظف متنهي خدمته أصلًا) كان بيسجل
  // **تصفيتين** بنفس المستحقات — والاتنين بيظهروا للصرف. حارس انشغال +
  // رفض لو الموظف مش active أو ليه تصفية متسجلة بالفعل.
  if(_terminating) return;
  if(emp.active === false){ $('#terminateConfirmErr').textContent = 'الموظف ده متنهية خدمته خلاص'; return; }
  if((allTerminations||[]).some(t=> t.employeeId === emp.id)){
    $('#terminateConfirmErr').textContent = 'فيه تصفية متسجلة بالفعل للموظف ده — شوف سجل المغادرين';
    return;
  }
  _terminating = true;

  const now = new Date();
  const range = getMonthDateRange(now);
  const periodLabel = getMonthLabel(range.start);
  // Prorate the settlement from the start of the current salary period up to today only.
  const calc = computeSalary(emp, range.start, now);

  try{
    await addDoc(terminationsCol, {
      employeeId: emp.id, employeeName: emp.name, branch: emp.branch,
      terminatedAt: Date.now(), periodLabel, settlementAmount: calc.netSalary, paidAt: null
    });
    await updateDoc(doc(db,'sales_employees', emp.id), { active: false });
  }catch(err){
    console.error('تعذر إنهاء الخدمة', err);
    alert('حصل خطأ: ' + (err && err.code ? err.code : 'غير معروف'));
  }
  _terminating = false;
  $('#terminateConfirmOverlay').classList.remove('show');
  pendingTerminateEmpId = null;
});

function renderTerminationLog(){
  const wrap = $('#terminationLogList');
  if(!wrap) return;
  const branchTerminations = viewBranch === '__ALL__' ? allTerminations : allTerminations.filter(t=> t.branch === viewBranch);
  if(branchTerminations.length === 0){ wrap.innerHTML = '<div class="empty">لسه محدش خرج من الشغل</div>'; return; }
  const sorted = [...branchTerminations].sort((a,b)=> b.terminatedAt - a.terminatedAt);
  wrap.innerHTML = sorted.map(t=>{
    const dateStr = new Date(t.terminatedAt).toLocaleDateString('ar-EG');
    const actionHtml = t.paidAt
      ? `<span style="color:var(--good); font-size:11px;">✅ مدفوع (${new Date(t.paidAt).toLocaleDateString('ar-EG')})</span>`
      : `<button data-id="${t.id}" class="confirmBtnSmall">✅ تم الدفع</button>`;
    return `
    <div class="emp-row" style="flex-wrap:wrap;">
      <div class="n">${t.employeeName}</div>
      <div class="meta">خرج بتاريخ ${dateStr}</div>
      <div class="meta" style="color:var(--gold); font-weight:700;">مستحقاته: ${t.settlementAmount} ج.م</div>
      ${actionHtml}
    </div>`;
  }).join('');
  wrap.querySelectorAll('button[data-id]').forEach(btn=>{
    btn.addEventListener('click', async ()=>{
      if(!confirm('تأكيد صرف مستحقات الموظف؟')) return;
      /* 💸 v612: الفشل كان **صامت** (console.error بس) — القاعدة كانت
         `update: false` على sales_terminations، فالضغطة بتترفض والزرار
         يرجع تاني وكأن مفيش حاجة حصلت. دلوقتي الخطأ بيتقال بصوت عالي
         ومعاه السبب الحقيقي، وبيمنع ضغطتين في نفس الوقت. */
      if(btn.disabled) return;
      btn.disabled = true; const _label = btn.textContent; btn.textContent = 'بيتسجل…';
      try{
        await updateDoc(doc(db,'sales_terminations', btn.dataset.id), { paidAt: Date.now() });
      }catch(err){
        console.error('تعذر تسجيل الدفع', err);
        alert((err && err.code === 'permission-denied')
          ? 'الصرف مترفض من قواعد الأمان — انشر security/firestore-phase2.rules من Firebase Console وجرّب تاني.'
          : 'تعذر تسجيل الدفع: ' + ((err && (err.code || err.message)) || 'خطأ غير معروف'));
        btn.disabled = false; btn.textContent = _label;
      }
    });
  });
}

// ==================== ATTENDANCE PHOTO (simple audit snapshot, no AI matching) ====================
let attPhotoStream = null;
let pendingPhotoAction = null;

async function openAttPhoto(action){
  if(attPhotoStream){ try{attPhotoStream.getTracks().forEach(t=>t.stop());}catch(_e){} attPhotoStream=null; }
  pendingPhotoAction = action;
  const emp = window.employees.find(e=> e.id === action.empId);
  $('#attPhotoName').textContent = emp ? emp.name : '—';
  $('#attPhotoErr').textContent = '';
  $('#attPhotoRetryBtn').style.display = 'none';
  $('#attPhotoStatus').textContent = 'بيفتح الكاميرا...';
  $('#attPhotoOverlay').classList.add('show');
  try{
    attPhotoStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' } });
    const video = $('#attPhotoVideo');
    video.srcObject = attPhotoStream;
    await video.play();
    if(faceRequiredFor(emp, action.type)){
      try{
        await verifyFaceWithSilentRetry(emp,video);
      }catch(err){
        if(err&&err.message==='cancelled') return;
        $('#attPhotoStatus').textContent='';
        { const _hint=(err&&err.issue&&typeof FACE_QUALITY_AR!=='undefined'&&FACE_QUALITY_AR[err.issue])?(' '+FACE_QUALITY_AR[err.issue]):'';
          $('#attPhotoErr').textContent = (err&&err.message==='face-mismatch' ? 'الوجه مش مطابق للموظف المختار.' : 'تعذر التحقق من الوجه. حاول تاني.') + _hint; }
        $('#attPhotoRetryBtn').style.display='block';
        return;
      }
      // Keep the existing mandatory attendance snapshot exactly as before.
      setTimeout(()=>captureAttPhoto(video),250);
      return;
    }
    if(emp && emp.niqabAttendance === true){
      // الموظفة المفعّل لها الاستثناء فقط: الـPIN والصورة ما زالوا إجباريين،
      // لكننا لا ننتظر FaceDetector لأن النقاب قد يمنع اكتشاف الوجه.
      const firstWelcome = niqabWelcomePending(emp, action.type);
      $('#attPhotoStatus').style.whiteSpace = firstWelcome ? 'pre-line' : '';
      $('#attPhotoStatus').textContent = firstWelcome ? niqabWelcomeText(emp) : 'تمام، بيصور...';
      // الرسالة اتعرضت بالفعل على شاشة الـPIN؛ هنا نسيب وقت قصير للصورة فقط.
      // الأهم: لا نسجلها كمقروءة هنا — العلامة تتكتب بعد نجاح clockIn فقط.
      setTimeout(()=> captureAttPhoto(video), 650);
      return;
    }
    $('#attPhotoStatus').textContent = 'بص للكاميرا...';
    waitForFaceThenCapture(video, Date.now());
  }catch(err){
    // The photo is mandatory — no camera means no clock in/out. Don't
    // proceed; let the person retry or cancel entirely.
    $('#attPhotoStatus').textContent = '';
    $('#attPhotoErr').textContent = 'مقدرش أوصل للكاميرا (' + (err && err.name ? err.name : 'غير معروف') + '). الصورة إجبارية — مينفعش تسجل حضور/انصراف من غيرها. اتأكد من إذن الكاميرا وحاول تاني.';
    $('#attPhotoRetryBtn').style.display = 'block';
  }
}
$('#attPhotoRetryBtn')?.addEventListener('click', ()=>{
  if(pendingPhotoAction) openAttPhoto(pendingPhotoAction);
});

let faceDetectModelReady = false;
(async function loadTinyFaceDetectorModel(){
  // Only used as a fallback when the native FaceDetector API isn't available.
  // We load ONLY the tiny detector model (no landmarks, no recognition net) —
  // skipping those heavier steps is what keeps this fast.
  if('FaceDetector' in window) return; // native API available, no need for this at all
  try{
    const MODEL_URL = 'https://cdn.jsdelivr.net/gh/justadudewhohacks/face-api.js@master/weights';
    await faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_URL);
    faceDetectModelReady = true;
  }catch(err){
    console.error('تعذر تحميل نموذج كشف الوجه الاحتياطي', err);
    faceDetectModelReady = false;
  }
})();

async function waitForFaceThenCapture(video, startTime){
  if(!pendingPhotoAction) return; // cancelled

  // Uses the browser's built-in face detector (no external library, fast and
  // free) when available, so we only snap once an actual face is genuinely
  // in frame instead of blindly capturing after a fixed delay. The photo is
  // mandatory, so this keeps scanning indefinitely — the person can only
  // exit without a photo by cancelling the whole action.
  if('FaceDetector' in window){
    try{
      if(!attFaceDetector) attFaceDetector = new window.FaceDetector({ fastMode: true, maxDetectedFaces: 1 });
      const faces = await attFaceDetector.detect(video);
      if(faces && faces.length > 0){
        $('#attPhotoErr').textContent = '';
        $('#attPhotoStatus').textContent = 'لقيت وشك، بيصور...';
        setTimeout(()=> captureAttPhoto(video), 200);
        return;
      }
      const waitedSec = Math.round((Date.now()-startTime)/1000);
      $('#attPhotoStatus').textContent = waitedSec > 4 ? 'لسه بدور على وشك... قرّب من الكاميرا' : 'بدور على وشك...';
      setTimeout(()=> waitForFaceThenCapture(video, startTime), 350);
    }catch(err){
      // Detector hiccupped — retry rather than silently skipping the photo.
      setTimeout(()=> waitForFaceThenCapture(video, startTime), 500);
    }
    return;
  }

  // Fallback for browsers without the native API: lightweight face-api.js
  // detection-only check (no landmarks/descriptor — that's what keeps it fast).
  if(faceDetectModelReady){
    try{
      const result = await faceapi.detectSingleFace(video, new faceapi.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.5 }));
      if(result){
        $('#attPhotoErr').textContent = '';
        $('#attPhotoStatus').textContent = 'لقيت وشك، بيصور...';
        setTimeout(()=> captureAttPhoto(video), 200);
        return;
      }
      const waitedSec = Math.round((Date.now()-startTime)/1000);
      $('#attPhotoStatus').textContent = waitedSec > 4 ? 'لسه بدور على وشك... قرّب من الكاميرا' : 'بدور على وشك...';
      setTimeout(()=> waitForFaceThenCapture(video, startTime), 400);
    }catch(err){
      setTimeout(()=> waitForFaceThenCapture(video, startTime), 500);
    }
    return;
  }

  // Model still loading (first moments after opening) — wait briefly rather than skipping the check.
  if(Date.now() - startTime < 4000){
    $('#attPhotoStatus').textContent = 'بيجهّز كشف الوجه...';
    setTimeout(()=> waitForFaceThenCapture(video, startTime), 300);
    return;
  }

  // Last resort: neither detection method available after waiting — still
  // take a photo (mandatory either way), just without the "wait for a face" smarts.
  setTimeout(()=> captureAttPhoto(video), 500);
}
let attFaceDetector = null;

function captureAttPhoto(video, retriesLeft){
  retriesLeft = retriesLeft === undefined ? 10 : retriesLeft;
  if(!video.videoWidth || !video.videoHeight){
    // Video metadata not ready yet — wait a bit and try again rather than
    // capturing a blank/broken frame.
    if(retriesLeft > 0){ setTimeout(()=> captureAttPhoto(video, retriesLeft-1), 300); return; }
    $('#attPhotoStatus').textContent = '';
    $('#attPhotoErr').textContent = 'الكاميرا مش راجعة صورة واضحة. الصورة إجبارية — حاول تاني.';
    $('#attPhotoRetryBtn').style.display = 'block';
    return;
  }
  try{
    const canvas = document.createElement('canvas');
    const w = 320, h = Math.round(w * video.videoHeight/video.videoWidth);
    canvas.width = w; canvas.height = h;
    canvas.getContext('2d').drawImage(video, 0, 0, w, h);
    const dataUri = canvas.toDataURL('image/jpeg', 0.5);
    $('#attPhotoStatus').textContent = 'تم ✅';
    finishAttPhoto(dataUri);
  }catch(err){
    console.error('تعذر التقاط الصورة', err);
    $('#attPhotoStatus').textContent = '';
    $('#attPhotoErr').textContent = 'حصل خطأ في التقاط الصورة. حاول تاني.';
    $('#attPhotoRetryBtn').style.display = 'block';
    /* 📷 الصورة إجبارية في كل الحالات — بس **وقت الرجوع مش رهينة الكاميرا**.
       الاتنين حاجتين مختلفتين: الوقت فلوس (بيتحول خصم)، والصورة إثبات.
       لما الجهاز يفشل، الموظفة اللي رجعت في ميعادها مينفعش تتحاسب
       على 20 ساعة عشان الكاميرا باظت. فالبريك بيتقفل على ميعاده الصح
       والصورة بتتعلّم إنها ناقصة وبتوصل للمسؤول للمراجعة —
       مش خيار للموظفة، شبكة أمان لما الجهاز يخذلها.
       الحضور والانصراف وبدء البريك: الصورة إجبارية بلا استثناء. */
    if(pendingPhotoAction && pendingPhotoAction.type === 'break-end'){
      const act = pendingPhotoAction;
      $('#attPhotoErr').textContent = 'الكاميرا مش شغالة. البريك هيتقفل على ميعاده '
        + 'والصورة هتتسجّل ناقصة للمراجعة.';
      photoFailedFor = act.type;
      setTimeout(function(){ try{ finishAttPhoto(null); }catch(e){ console.warn('break end fallback', e); } }, 1200);
    }
  }
}

async function finishAttPhoto(photoDataUri){
  const action = pendingPhotoAction;
  closeAttPhoto();
  if(!action) return;
  if(action.type === 'in'){ await clockIn(action.empId, photoDataUri); }
  else if(action.type === 'break-start'){ await startBreak(action.empId, photoDataUri); }
  else if(action.type === 'break-end'){ await endBreak(action.empId, photoDataUri); }
  else{ await clockOut(action.empId, photoDataUri); renderAttendanceLists(); }
}

function closeAttPhoto(){
  photoFailedFor = null;
  if(attPhotoStream){ attPhotoStream.getTracks().forEach(t=>t.stop()); attPhotoStream=null; }
  $('#attPhotoOverlay').classList.remove('show');
  pendingPhotoAction = null;
}
$('#attPhotoCancel')?.addEventListener('click', closeAttPhoto);

// ==================== SALARY ADVANCES ====================
// v505 — السلفة تتعرض في واجهة Sales حسب *يوم الشغل* (6ص→6ص)، مش منتصف الليل.
// مهم: ده تغيير عرض/تجميع فقط. ما بنغيرش ts/date/cycleKey ولا حساب المرتب ولا بيانات قديمة.
// POS أصلًا بيحسب التقفيل من bizDayStartMs()، فبنخلي واجهة Sales متوافقة مع نفس الحد.
const ADV_BUSINESS_DAY_CUT = 6;
function advanceBusinessDayKey(ts, fallbackDate){
  const n = Number(ts);
  if(!Number.isFinite(n) || n <= 0) return String(fallbackDate || '');
  const p = caiParts(n);
  const d = new Date(Date.UTC(p.y, p.m - 1, p.d));
  if(p.hh < ADV_BUSINESS_DAY_CUT) d.setUTCDate(d.getUTCDate() - 1);
  return d.getUTCFullYear() + '-' + String(d.getUTCMonth()+1).padStart(2,'0') + '-' + String(d.getUTCDate()).padStart(2,'0');
}
function advanceBusinessDayLabel(key){
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key||''));
  if(!m) return String(key||'—');
  const ts = caiStamp(+m[1], +m[2], +m[3], 12, 0, 0, 0);
  return new Intl.DateTimeFormat('ar-EG', { timeZone: CAI_TZ, day:'2-digit', month:'2-digit', year:'numeric' }).format(new Date(ts));
}
function todayAdvancesTotal(){
  const businessToday = advanceBusinessDayKey(Date.now());
  return advances.filter(a=> advanceBusinessDayKey(a.ts, a.date) === businessToday)
    .reduce((sum,a)=> sum + (Number(a.amount)||0), 0);
}
function renderTodayAdvancesSummary(){
  const tag = $('#todayAdvancesTag');
  if(!tag) return;
  tag.textContent = '💰 سلف النهاردة: ' + todayAdvancesTotal() + ' ج.م';
  if(typeof renderTodayStaffOrders==='function') renderTodayStaffOrders();
}

let advSelectedEmp = null;
let advPinBuffer = '';

$('#openAdvance')?.addEventListener('click', ()=>{
  requestFullscreenOnce();
  showAdvStep(1);
  const wrap = $('#advanceEmpGrid');
  if(window.employees.length === 0){ wrap.innerHTML = '<div class="empty">لسه مفيش موظفين</div>'; }
  else{
    wrap.innerHTML = window.employees.map(e=> `
      <div class="attCard" data-id="${e.id}">
        <div class="av">${avatarOf(e)}</div>
        <div class="n">${e.name}</div>
      </div>
    `).join('');
    wrap.querySelectorAll('.attCard').forEach(tile=>{
      tile.addEventListener('click', ()=> selectAdvEmp(tile.dataset.id));
    });
  }
  $('#advanceOverlay').classList.add('show');
});

// ===== 💵 قواعد السلف (المالك بيحددها من الإعدادات) =====
// advCfg = { maxPerMonth: سقف الشهر بالجنيه (0 = مفيش سقف), openDay: أول يوم مسموح (0 = مفتوح طول الشهر) }
window.advCfg = { maxPerMonth: 0, openDay: 0, closeDay: 0 };
window.advCfgLoaded = false;   // v620: لحد ما الإعدادات توصل، السقف = 0 (من غير حد) والنافذة مفتوحة — مفيش سلف تتسجّل في الحالة دي
try{
  // 🎫 فترات اتسقط فيها شرط المهام
  onSnapshot(doc(db,'pos_test_settings','reward_waivers'), (snap)=>{
    const d = snap.exists() ? (snap.data() || {}) : {};
    window.rewardWaivers = { periods: Array.isArray(d.periods) ? d.periods : [] };
    try{ if(typeof renderRewardBudget === 'function') renderRewardBudget(); }catch(_){}
    try{ if(typeof checkAndAwardRewards === 'function') checkAndAwardRewards(); }catch(_){}
  }, (e)=> console.warn('reward waivers', e && e.code));

  onSnapshot(doc(db,'pos_test_settings','advances_cfg'), (snap)=>{
    window.advCfgLoaded = true;
    if(snap.exists()){
      const d = snap.data();
      // 🔴 كان بيرمي closeDay هنا — والمالك حافظه من الإعدادات (يقفل يوم 6).
      //    النتيجة: النافذة اشتغلت "من 12 لآخر الشهر" (أيام 1→6 مقفولة
      //    غلط و7→11 مفتوحة غلط)، والسقف الشهري اتحسب بالشهر التقويمي
      //    بدل دورة القبض، ودورة كل سلفة جديدة (cycleKey) اتسجّلت غلط.
      window.advCfg = { maxPerMonth: Number(d.maxPerMonth)||0, openDay: Number(d.openDay)||0, closeDay: Number(d.closeDay)||0,
                        cycleStartDay: Number(d.cycleStartDay)||0,   // v622: يوم بداية شهر السلف
                        ordersCountInCap: d.ordersCountInCap !== false };   // v619: الافتراضي = زي ما كان (المشتريات محسوبة)
      try{ const _oc = document.getElementById('advOrdersInCapInput'); if(_oc) _oc.checked = window.advCfg.ordersCountInCap; }catch(_){}
      try{ if(typeof renderSalaryPanel === 'function') renderSalaryPanel(); }catch(_){}
    }
  }, (e)=> console.warn('adv cfg', e && e.code));
}catch(e){}

// السلف مفتوحة النهارده؟ (يوم الفتح 15 يعني من 15 لآخر الشهر)
// 📅 نافذة السلف — **دائرية**: بتفتح يوم `openDay` وتفضل مفتوحة لحد يوم
//    `closeDay` من الشهر اللي بعده.
// 🔴 كانت "من يوم كذا لآخر الشهر" وبس — مفيش يوم قفل أصلًا.
//    المطلوب (قرار المالك): تفتح 12 وتقفل 6.
//      يوم 1→6    = مفتوحة (امتداد من نافذة الشهر اللي فات)
//      يوم 7→11   = مقفولة
//      يوم 12→آخر = مفتوحة (نافذة الشهر ده)
function advWindowOpen(openDay, now, closeDay){
  const od = Number(openDay) || 0;
  if(!od) return true;                       // مفيش نافذة متظبطة = مفتوحة دايمًا
  const cd = Number(closeDay) || 0;
  const d = cai(now != null ? now : Date.now()).getDate();   // 🕒 يوم القاهرة
  if(!cd) return d >= od;                    // توافق: من غير يوم قفل = زي الأول
  if(od > cd) return (d >= od) || (d <= cd); // بتعدّي الشهر (12 → 6)
  return d >= od && d <= cd;                 // جوه نفس الشهر (5 → 20)
}
// 🗓️ **شهر السلفة** — مش الشهر التقويمي.
// قرار المالك: سلفة يوم 3 أغسطس تتحسب على سقف **يوليو** لأنها من نافذته.
// من غير ده، الموظفة تاخد سقف يوليو كامل يوم 30، وسقف أغسطس كامل يوم 3 —
// ضعف السقف في 4 أيام.
/* 📅 v622 — **يوم بداية شهر السلف** (إعداد صريح من المالك: `advances_cfg.cycleStartDay`).
   مثال: القبض يوم 6 ← شهر السلف يبدأ يوم 7: سلفة 2 سبتمبر = شهر أغسطس، سلفة 7 سبتمبر = شهر سبتمبر.
   نفس الرقم بيحكم **سقف السلف** و**خصمها من المرتب** — رقم واحد مش رقمين بيختلفوا.
   0 = مش متظبط ← السلوك القديم زي ما هو بالظبط. */
function advCycleStartDay(cfg){
  const c = cfg || (typeof window !== 'undefined' && window.advCfg) || {};
  const sd = Number(c.cycleStartDay) || 0;
  return (sd >= 1 && sd <= 28) ? sd : 0;
}
window.advCycleStartDay = advCycleStartDay;
function advCycleKey(now, openDay, closeDay, startDay){
  const d = cai(now != null ? now : Date.now());       // 🕒 بتوقيت القاهرة
  const od = Number(openDay) || 0, cd = Number(closeDay) || 0;
  const sd = (startDay != null) ? (Number(startDay) || 0) : advCycleStartDay();
  let y = d.getFullYear(), m = d.getMonth();   // 0-based
  if(sd >= 1){
    // v622: قبل يوم البداية = لسه في شهر السلف اللي فات
    if(d.getDate() < sd){ m -= 1; if(m < 0){ m = 11; y -= 1; } }
    return y + '-' + String(m + 1).padStart(2, '0');
  }
  // في الأيام اللي قبل يوم الفتح (امتداد النافذة السابقة) بنرجع شهر
  if(od && cd && od > cd && d.getDate() <= cd){
    m -= 1;
    if(m < 0){ m = 11; y -= 1; }
  }
  return y + '-' + String(m + 1).padStart(2, '0');
}
window.advCycleKey = advCycleKey;
// دورة السلفة الواحدة — مصدر واحد للقاعدة (المجموع والتفصيلة بيستخدموه)
/* v622: **تاريخ السلفة هو المرجع** — زي المرتب بالظبط (`advPayCycleOf`).
   🔴 كان `cycleKey` المحفوظ بيكسب: سلف اتسجلت قبل ما الإعدادات تتظبط (أو من مسار المالك)
      اتحفظت على شهر غلط، فكانت بتتخصم من مرتب شهر وبتاكل سقف الشهر اللي بعده
      («⚠️ متسجّلة على شهر غلط» — سقف 3000 يخلص وهي واخدة أقل). */
function advKeyOf(a, openDay, closeDay, startDay){
  const ds = String((a && a.date) || '');
  if(ds.length >= 10){
    const [yy,mm,dd] = ds.slice(0,10).split('-').map(Number);
    if([yy,mm,dd].every(n => !isNaN(n))) return advCycleKey(caiStamp(yy, mm, dd, 12, 0, 0, 0), openDay, closeDay, startDay);
  }
  return (a && a.cycleKey) || ds.slice(0,7);
}
window.advKeyOf = advKeyOf;
// مجموع سلف الموظف الشهر ده
function advMonthTotal(advances, empId, monthKey, openDay, closeDay, startDay){
  return (advances||[]).reduce((sum,a)=>{
    if(!a || a.employeeId !== empId) return sum;
    // 🗓️ المقارنة بشهر **النافذة** مش التاريخ التقويمي.
    // 🔴 كانت `a.date.slice(0,7)` — فسلفة 3 أغسطس تاريخها 2026-08 ومش
    //    بتتطابق مع مفتاح النافذة 2026-07، فالسقف بيتحسب ناقص والموظفة
    //    تقدر تاخد سقفين في 4 أيام.
    // بنستخدم cycleKey المحفوظ لو موجود (السلف الجديدة)، وإلا بنحسبه من
    // التاريخ (السلف القديمة — توافق).
    if(advKeyOf(a, openDay, closeDay, startDay) !== monthKey) return sum;
    return sum + (Number(a.amount)||0);
  }, 0);
}
// 🧾 v619 — تفصيلة المحسوب على سقف الشهر: **سلف كاش** و**مشتريات** كل واحدة لوحدها.
//    بلاغ المالك 21-09: موظف «ماخدش ولا سلفة» واتقاله «عدّيت الليميت 3000». السبب: أوردرات شراء الموظف على المرتب
//    بتتكتب في `sales_advances` (`source:'staff_order'`، والمرفوض `staff_order_reject` بالسعر الكامل) — و`advMonthTotal`
//    بيجمع **كل** اللي في المجموعة من غير ما يبص على المصدر. فمشترياته كلت السقف، والرسالة كانت بتقول «واخد X» من غير توضيح.
function advMonthBreakdown(advances, empId, monthKey, openDay, closeDay, startDay){
  let cash = 0, orders = 0; const items = [];
  (advances||[]).forEach(a=>{
    if(!a || a.employeeId !== empId) return;
    if(advKeyOf(a, openDay, closeDay, startDay) !== monthKey) return;
    const amt = Number(a.amount)||0;
    const isOrder = String(a.source||'').indexOf('staff_order') === 0;
    if(isOrder) orders += amt; else cash += amt;
    // v622: الشهر بقى بيتحسب من التاريخ دايمًا — مفيش «شهر غلط» يتعلّم عليه تاني
    items.push({ date: String(a.date||'').slice(0,10), amount: amt, kind: isOrder ? 'order' : (a.manual ? 'manual' : 'cash'),
                 wrongCycle: false });
  });
  cash = Math.round(cash*100)/100; orders = Math.round(orders*100)/100;
  items.sort((x,y)=> x.date < y.date ? -1 : 1);
  return { cash, orders, total: Math.round((cash+orders)*100)/100, items };
}
window.advMonthBreakdown = advMonthBreakdown;
// رسالة الرفض — بتقول للموظف **إيه اللي محسوب عليه**
function advLimitMessage(chk){
  const max = chk.max, left = chk.left;
  if(!(chk.used > 0)) return `المبلغ أكبر من سقف الشهر — أقصى سلفة ${max} ج.م`;
  const parts = [];
  if(chk.cash > 0) parts.push(`سلف ${chk.cash} ج.م`);
  if(chk.countsOrders && chk.orders > 0) parts.push(`مشتريات على المرتب ${chk.orders} ج.م`);
  let why = parts.length ? ` — محسوب عليك: ${parts.join(' + ')}` : '';
  // v620: **البنود نفسها بتواريخها** — عشان «أنا ماخدتش حاجة» تتحسم قدام الشاشة مش بالتخمين
  const its = (chk.items||[]).filter(i => chk.countsOrders || i.kind !== 'order').slice(0, 5);
  if(its.length){
    why += '\n' + its.map(i => '• ' + (i.date || 'من غير تاريخ') + ' — '
      + (i.kind === 'order' ? 'مشتريات' : i.kind === 'manual' ? 'سلفة سجّلها المالك' : 'سلفة') + ' ' + i.amount + ' ج.م'
      + (i.wrongCycle ? ' ⚠️ متسجّلة على شهر غلط — بلّغ الإدارة' : '')).join('\n');
  }
  return left > 0 ? `فاضلك ${left} ج.م بس من سقف ${max}${why}` : `سقف الشهر (${max} ج.م) خلص${why}`;
}
window.advLimitMessage = advLimitMessage;
// 🩺 من الكونسول: advDiag('اسم الموظف') — كل اللي محسوب عليه في الدورة الحالية، بند بند
window.advDiag = function(nameOrId){
  const cfg = window.advCfg || {}, all = window.allAdvances || [];
  const q = String(nameOrId||'').trim();
  const ids = Array.from(new Set(all.filter(a => a && (a.employeeId === q || String(a.employeeName||'').indexOf(q) >= 0)).map(a => a.employeeId)));
  const mk = advCycleKey(new Date(), cfg.openDay, cfg.closeDay, advCycleStartDay(cfg));
  console.log('دورة السلف الحالية:', mk, '| تبدأ يوم:', advCycleStartDay(cfg) || '(قديم)', '| السقف:', cfg.maxPerMonth, '| الإعدادات محمّلة:', !!window.advCfgLoaded, '| موظفين مطابقين:', ids.length);
  ids.forEach(id => { const bd = advMonthBreakdown(all, id, mk, cfg.openDay, cfg.closeDay, advCycleStartDay(cfg));
    console.log('—', id, '| كاش', bd.cash, '| مشتريات', bd.orders); console.table(bd.items); });
  return ids.length;
};

// فحص كامل لطلب سلفة — بيرجع {ok, reason, left}
function advCheck(cfg, advances, empId, amount, now){
  cfg = cfg || { maxPerMonth:0, openDay:0, closeDay:0 };
  if(!advWindowOpen(cfg.openDay, now, cfg.closeDay)){
    return { ok:false, reason:'closed', openDay: cfg.openDay, closeDay: cfg.closeDay };
  }
  if(cfg.maxPerMonth > 0){
    // 🌍 مفتاح الشهر محلي مش UTC — toISOString كانت بترجّع الشهر اللي فات
    // لأي سلفة بين 12 و2/3 الفجر أول الشهر (مصر UTC+2/+3) فالسقف بيتحسب غلط
    // 🗓️ وبيتحسب بشهر **النافذة** مش التقويمي (قرار المالك)
    const _d = now || new Date();
    const _sd = advCycleStartDay(cfg);
    const mk = advCycleKey(_d, cfg.openDay, cfg.closeDay, _sd);
    const bd = advMonthBreakdown(advances, empId, mk, cfg.openDay, cfg.closeDay, _sd);
    const countsOrders = cfg.ordersCountInCap !== false;          // الافتراضي: المشتريات محسوبة (السلوك القديم)
    const used = countsOrders ? bd.total : bd.cash;
    const left = Math.max(0, Math.round((cfg.maxPerMonth - used)*100)/100);
    if(amount > left) return { ok:false, reason:'limit', left, used, max: cfg.maxPerMonth, cash: bd.cash, orders: bd.orders, countsOrders, items: bd.items };
    return { ok:true, left: left - amount, used };
  }
  return { ok:true };
}
window.advWindowOpen = advWindowOpen;
window.advMonthTotal = advMonthTotal;
window.advCheck = advCheck;

function showAdvStep(n){
  $('#advStep1').style.display = n===1 ? 'block' : 'none';
  $('#advStep2').style.display = n===2 ? 'block' : 'none';
  $('#advStep3').style.display = n===3 ? 'block' : 'none';
}
$('#advStep1Cancel')?.addEventListener('click', ()=> $('#advanceOverlay').classList.remove('show'));
$('#advStep3Cancel')?.addEventListener('click', ()=> $('#advanceOverlay').classList.remove('show'));

function selectAdvEmp(empId){
  advSelectedEmp = window.employees.find(e=> e.id === empId);
  if(!advSelectedEmp) return;
  advPinBuffer = '';
  $('#advStep2Name').textContent = advSelectedEmp.name;
  $('#advPinErrText').textContent = '';
  updateAdvPinDots(false);
  showAdvStep(2);
}

function updateAdvPinDots(isErr){
  document.querySelectorAll('#advPinDots .pin-dot').forEach((d,i)=>{
    d.className = 'pin-dot' + (i < advPinBuffer.length ? (isErr?' err':' filled') : '');
  });
}
$('#advKeypad')?.addEventListener('click', (e)=>{
  const btn = e.target.closest('button');
  if(!btn) return;
  if(btn.id === 'advPinBack'){ showAdvStep(1); return; }
  if(btn.id === 'advPinDel'){ advPinBuffer = advPinBuffer.slice(0,-1); updateAdvPinDots(false); return; }
  const k = btn.dataset.k;
  if(k === undefined || advPinBuffer.length >= 4) return;
  advPinBuffer += k;
  updateAdvPinDots(false);
  if(advPinBuffer.length === 4) checkAdvPin();
});

function checkAdvPin(){
  if(!advSelectedEmp.pin){
    // No PIN configured for this employee yet — don't block them, just proceed.
    goToAdvAmountStep();
    return;
  }
  if(advPinBuffer === String(advSelectedEmp.pin)){
    goToAdvAmountStep();
  } else {
    updateAdvPinDots(true);
    $('#advPinErrText').textContent = 'الكود غلط';
    setTimeout(()=>{ advPinBuffer=''; updateAdvPinDots(false); }, 500);
  }
}

function goToAdvAmountStep(){
  $('#advStep3Name').textContent = advSelectedEmp.name;
  $('#advAmountInput').value = '';
  $('#advAmountErr').textContent = '';
  showAdvStep(3);
}

let advSubmitting = false;
$('#advConfirmBtn')?.addEventListener('click', async ()=>{
  if(advSubmitting) return;
  const amount = parseFloat($('#advAmountInput').value);
  if(isNaN(amount) || amount <= 0){ $('#advAmountErr').textContent = 'اكتب مبلغ صحيح'; return; }
  // 🔒 v620: إعدادات السلف لسه موصلتش؟ منسجّلش. من غيرها السقف صفر = **من غير حد**، و`cycleKey` بيتحفظ بالشهر
  //    التقويمي بدل دورة القبض ← سلفة 3 سبتمبر تتحسب على دورة سبتمبر وتاكل سقف الشهر الجاي (ده اللي الفحص طلّعه
  //    كسبب وحيد ممكن لـ«واخد 3000» عند واحدة ماخدتش حاجة في الدورة).
  if(!window.advCfgLoaded){ $('#advAmountErr').textContent = 'إعدادات السلف لسه بتتحمّل — استنى ثواني وجرّب تاني'; return; }
  // 💵 قواعد السلف: نافذة الفتح + سقف الشهر
  const chk = advCheck(window.advCfg, window.allAdvances, advSelectedEmp.id, amount, new Date());
  if(!chk.ok){
    $('#advAmountErr').textContent = chk.reason === 'closed'
      ? `السلف بتفتح من يوم ${chk.openDay} في الشهر — مش متاحة دلوقتي`
      : advLimitMessage(chk);
    return;
  }
  advSubmitting = true;
  const btn = $('#advConfirmBtn');
  btn.disabled = true;
  try{
    await addDoc(advancesCol, {
      employeeId: advSelectedEmp.id, employeeName: advSelectedEmp.name, branch: window.currentBranch,
      amount, date: todayStr(), ts: Date.now(),
      // 🗓️ شهر النافذة وقت التسجيل — بيتحفظ عشان الحسبة متتغيرش لو
      //    الإعدادات اتعدّلت بعدين
      cycleKey: advCycleKey(new Date(), (window.advCfg||{}).openDay, (window.advCfg||{}).closeDay, advCycleStartDay(window.advCfg))
    });
    $('#advanceOverlay').classList.remove('show');
    alert(`تم تسجيل سلفة ${amount} ج.م لـ ${advSelectedEmp.name} ✅`);
  }catch(err){
    console.error('تعذر تسجيل السلفة', err);
    $('#advAmountErr').textContent = 'حصل خطأ: ' + (err && err.code ? err.code : 'غير معروف');
  }
  advSubmitting = false;
  btn.disabled = false;
});

// ---------- ADMIN: advances log ----------
function renderAdvancesLog(){
  const wrap = $('#advancesLogList');
  if(!wrap) return;
  const branchEmpIds = new Set(reviewEmployeesFor(viewBranch).map(e=>e.id));
  const branchAdvances = allAdvances.filter(a=> branchEmpIds.has(a.employeeId));
  if(branchAdvances.length === 0){ wrap.innerHTML = '<div class="empty">لسه محدش أخد سلفة</div>'; return; }
  const sorted = [...branchAdvances].sort((a,b)=> b.ts - a.ts);

  const byDay = new Map();
  sorted.forEach(a=>{
    // v505: 01:00 مثلًا تتجمع تحت يوم الشغل السابق، لكن ساعة الحركة نفسها تفضل 01:00.
    const key = advanceBusinessDayKey(a.ts, a.date);
    if(!byDay.has(key)) byDay.set(key, []);
    byDay.get(key).push(a);
  });
  const dayKeys = Array.from(byDay.keys()).slice(0, 90);

  wrap.innerHTML = dayKeys.map(dayKey=>{
    const items = byDay.get(dayKey);
    const dayLabel = advanceBusinessDayLabel(dayKey);
    const dayTotal = items.reduce((sum,a)=> sum + a.amount, 0);
    const rows = items.map(a=>{
      const time = new Date(a.ts).toLocaleTimeString('ar-EG',{hour:'2-digit',minute:'2-digit'});
      return `<tr><td>${time}</td><td>${a.employeeName}</td><td style="color:var(--gold); font-weight:700;">${a.amount} ج.م</td><td><button data-id="${a.id}" style="border:none; background:var(--bad); color:#fff; padding:6px 10px; border-radius:7px; font-family:'Cairo'; font-weight:700; font-size:11px; cursor:pointer;">حذف</button></td></tr>`;
    }).join('');
    return `
    <div class="dayLogGroup">
      <div class="dayLogHead" data-group="${dayKey}">
        <span>${dayLabel}</span>
        <span style="color:var(--gold);">${dayTotal} ج.م (${items.length}) <span class="chev">▾</span></span>
      </div>
      <div class="dayLogBody">
        <table class="logTable"><thead><tr><th>الوقت</th><th>الموظف</th><th>المبلغ</th><th></th></tr></thead><tbody>${rows}</tbody></table>
      </div>
    </div>`;
  }).join('');

  wireDayLogToggles(wrap);
  wrap.querySelectorAll('button[data-id]').forEach(btn=>{
    btn.addEventListener('click', async ()=>{
      if(btn.dataset.busy) return;              // 🛡️ ضغطة تانية = سجل حذف مكرر
      if(!confirm('متأكد إنك عايز تحذف السلفة دي؟')) return;
      btn.dataset.busy = '1'; btn.disabled = true;
      try{
        // 🛡️ أثر إجباري: السلفة المحذوفة كانت بتختفي من غير أي سجل —
        // لو اتحذفت بالغلط (أو بقصد) بعد ما اتصرفت كاش، مفيش دليل إنها كانت موجودة.
        const _a = (allAdvances||[]).find(x=> x.id === btn.dataset.id);
        if(_a){
          await addDoc(collection(db,'sales_deleted_log'), {
            kind:'advance', refId: btn.dataset.id,
            employeeId:_a.employeeId||'', employeeName:_a.employeeName||'',
            amount:_a.amount||0, origDate:_a.date||'', origTs:_a.ts||0,
            source:_a.source||'', deletedAt: Date.now()
          });
        }
        await deleteDoc(doc(db,'sales_advances', btn.dataset.id));
      }
      catch(err){ console.error('تعذر حذف السلفة', err); alert('حصل خطأ: ' + (err && err.code ? err.code : 'غير معروف')); }
      finally{ delete btn.dataset.busy; btn.disabled = false; }
    });
  });
}

// ============================================================
// 🖼️ نظام الإطارات — المزامنة والعرض والاحتفال
// ------------------------------------------------------------
// • يومي (حي): بيتحسب كل شوية من البيانات المحمّلة وبيتكتب على
//   مستند الموظف (frames.daily) عشان POS يعرضه في شاشة الدخول.
// • أسبوعي + سلسلة + جماعي: بيتحسب مرة لكل أسبوع مكتمل (idempotent
//   بمفتاح الأسبوع — لو جهازين حسبوه هيكتبوا نفس النتيجة).
// • تارجت الشيفت: POS هو اللي بيحسب الصافي وبيكتب مستند الحالة
//   pos_test_settings/shift_status_<branch> — هنا بنسمعه ونحوّل الشاشة.
// ============================================================
(function initFramesSystem(){

  // ---------- CSS محقون (مفيش تعديل ستايلات في index.html) ----------
  const st = document.createElement('style');
  st.textContent = `
    .attCard .av{ position:relative; }
    .attCard.fr-daily .av{ box-shadow:0 0 0 3px #22c55e, 0 0 12px #22c55e88; }
    .attCard.fr-weekly .av{ box-shadow:0 0 0 3px #22c55e, 0 0 0 6px #22c55e44, 0 0 16px #22c55eaa; }
    .attCard.fr-silver .av{ box-shadow:0 0 0 3px #cbd5e1, 0 0 0 6px #cbd5e155, 0 0 16px #cbd5e1aa; }
    .attCard.fr-gold .av{ box-shadow:0 0 0 3px #f59e0b, 0 0 0 6px #f59e0b44, 0 0 18px #f59e0bcc; }
    .attCard.fr-shift .av{ box-shadow:0 0 0 3px #f59e0b, 0 0 18px #f59e0bee; animation:frPulse 1.6s ease-in-out infinite; }
    .attCard .frSpark{ position:absolute; top:-6px; right:-6px; font-size:13px; filter:drop-shadow(0 0 4px #22c55e); }
    .attCard .frBranch{ position:absolute; top:-6px; left:-6px; font-size:12px; }
    @keyframes frPulse{ 0%,100%{ filter:brightness(1);} 50%{ filter:brightness(1.35);} }
    /* 🎯 تحوّل الشاشة كلها لما الشيفت يضرب التارجت */
    body.tgt-hit{ --panel:#221a0d; --panel2:#2a2110; --panel3:#332813; --line:#584312; }
    body.tgt-hit::after{ content:''; position:fixed; inset:0; pointer-events:none; z-index:9998;
      background:radial-gradient(1200px 300px at 50% -50px, #f59e0b33, transparent 70%);
      animation:tgtGlow 3s ease-in-out infinite; }
    @keyframes tgtGlow{ 0%,100%{opacity:.65;} 50%{opacity:1;} }
    /* بانر هادي: لون ثابت من غير حركة، وزرار إغلاق */
    #tgtBanner{ position:fixed; top:8px; left:50%; transform:translateX(-50%); z-index:9999;
      background:#3b2c0e; border:1px solid #f59e0b66; color:#f5c451; font-weight:700; font-family:'Cairo';
      padding:7px 10px 7px 14px; border-radius:99px; font-size:13px; box-shadow:0 3px 14px #00000066;
      display:none; align-items:center; gap:10px; max-width:92vw; }
    body.tgt-hit #tgtBanner{ display:flex; }
    body.tgt-banner-off #tgtBanner{ display:none !important; }
    #tgtBannerX{ background:transparent; border:none; color:#f5c45199; font-size:16px; line-height:1;
      cursor:pointer; padding:2px 4px; font-family:'Cairo'; }
    #tgtBannerX:hover{ color:#f5c451; }
    /* 📊 تقدم التارجت — سطر بسيط جدًا، من غير صندوق ولا إطار */
    #tgtProg{ display:none; margin:2px 4px 10px; }
    #tgtProg.show{ display:block; }
    #tgtProg .r{ display:flex; justify-content:space-between; align-items:center;
      font-size:11.5px; color:var(--sub); margin-bottom:4px; }
    #tgtProg .left{ color:var(--gold); font-weight:700; }
    #tgtProg .track{ height:4px; border-radius:99px; background:#ffffff14; overflow:hidden; }
    #tgtProg .fill{ height:100%; border-radius:99px; background:var(--gold); transition:width .6s ease; }
    #tgtProg .fill.done{ background:var(--good); }
  `;
  document.head.appendChild(st);
  const banner = document.createElement('div');
  banner.id = 'tgtBanner';
  const bannerTxt = document.createElement('span');
  const bannerX = document.createElement('button');
  bannerX.id = 'tgtBannerX'; bannerX.textContent = '✕'; bannerX.title = 'إخفاء';
  banner.appendChild(bannerTxt); banner.appendChild(bannerX);
  document.body.appendChild(banner);
  // 📊 شريط التقدم — بيتحط فوق شبكة الحضور
  const prog = document.createElement('div');
  prog.id = 'tgtProg';
  (function place(){
    const host = document.getElementById('notInGrid');
    if(host && host.parentNode) host.parentNode.insertBefore(prog, host);
    else setTimeout(place, 1500);
  })();
  // الإغلاق بيتفضل متذكّر لنفس الاحتفال (نفس اليوم/الشيفت) — ميرجعش تاني
  const DISMISS_KEY = 'tgt_banner_dismissed';
  function dismissSig(){
    const st2 = window.shiftStatus;
    return st2 ? (st2.dateKey + '|' + activeShiftCelebrations(st2, new Date()).join(',')) : '';
  }
  bannerX.addEventListener('click', ()=>{
    try{ localStorage.setItem(DISMISS_KEY, dismissSig()); }catch(e){}
    document.body.classList.add('tgt-banner-off');
  });

  // ---------- 🎯 الاستماع لحالة تارجت الشيفت (POS بيكتبها) ----------
  let _stUnsub = null, _stBranch = null;
  window.shiftStatus = null;
  function hm(now){ const d = now || new Date(); return String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0'); }
  // الاحتفال شغال "طول الشيفت ليهم هما": التارجت متضروب + إحنا لسه جوه نافذة الشيفت ده
  function activeShiftCelebrations(stat, now){
    if(!stat || stat.dateKey !== todayStr()) return [];
    const t = hm(now);
    return ['morning','evening'].filter(k=>{
      const s = stat[k];
      return s && s.hit && s.start && s.end && t >= s.start && t < s.end;
    });
  }
  window.activeShiftCelebrations = activeShiftCelebrations;
  // الشيفتات اللي إحنا جواها دلوقتي وليها تارجت — بغض النظر عن التحقيق
  function shiftsInWindow(stat, now){
    if(!stat || stat.dateKey !== todayStr()) return [];
    const t = hm(now);
    return ['morning','evening'].filter(k=>{
      const x = stat[k];
      return x && (Number(x.target)||0) > 0 && x.start && x.end && t >= x.start && t < x.end;
    });
  }
  window.shiftsInWindow = shiftsInWindow;
  function renderProgress(stat){
    const ks = shiftsInWindow(stat, new Date());
    if(!ks.length){ prog.classList.remove('show'); return; }
    prog.classList.add('show');
    prog.innerHTML = ks.map(k=>{
      const x = stat[k];
      const unit = x.metric === 'pieces' ? 'قطعة' : 'ج.م';
      const net = Number(x.net)||0, target = Number(x.target)||0;
      const pct = target > 0 ? Math.min(100, Math.round(net / target * 100)) : 0;
      const left = Math.max(0, target - net);
      const name = k === 'morning' ? '🌅 الصباحي' : '🌆 المسائي';
      const right = x.hit
        ? '<span style="color:var(--good);">✅</span>'
        : `<span class="left">فاضل ${left} ${unit}</span>`;
      return `
        <div style="margin-bottom:${ks.length>1?'8px':'0'};">
          <div class="r"><span>${name} · ${net}/${target}</span>${right}</div>
          <div class="track"><div class="fill${x.hit?' done':''}" style="width:${pct}%;"></div></div>
        </div>`;
    }).join('');
  }

  function applyShiftStatus(stat){
    window.shiftStatus = stat;
    try{ renderProgress(stat); }catch(e){ console.warn('progress', e); }
    const act = activeShiftCelebrations(stat, new Date());
    document.body.classList.toggle('tgt-hit', act.length > 0);
    if(act.length){
      const names = act.map(k=> k==='morning' ? 'الصباحي 🌅' : 'المسائي 🌆').join(' + ');
      const st3 = window.shiftStatus, k0 = act[0], info = st3 && st3[k0];
      const unit = info && info.metric === 'pieces' ? 'قطعة' : 'ج.م';
      const detail = info ? ` (${info.net} ${unit})` : '';
      bannerTxt.textContent = `🎯 شيفت ${names} ضرب التارجت${detail}`;
      // لو المستخدم قفله لنفس الاحتفال ده قبل كده، يفضل مقفول
      let saved = ''; try{ saved = localStorage.getItem(DISMISS_KEY) || ''; }catch(e){}
      document.body.classList.toggle('tgt-banner-off', saved === dismissSig());
    } else {
      document.body.classList.remove('tgt-banner-off');
    }
    try{ renderAttendanceLists && renderAttendanceLists(); }catch(e){}
  }
  function watchShiftStatus(){
    if(!window.currentBranch || window.currentBranch === _stBranch) return;
    if(_stUnsub) _stUnsub();
    _stBranch = window.currentBranch;
    _stUnsub = onSnapshot(doc(db, 'pos_test_settings', 'shift_status_' + _stBranch),
      (snap)=> applyShiftStatus(snap.exists() ? snap.data() : null),
      (err)=> console.warn('shift status listen', err));
  }
  setInterval(watchShiftStatus, 3000);        // بيتوصّل أول ما الفرع يبقى معروف وبيتبدّل معاه
  setInterval(()=> applyShiftStatus(window.shiftStatus), 60000);  // نهاية نافذة الشيفت بتطفّي الاحتفال حتى من غير كتابة جديدة

  // ---------- 🖼️ زينة كروت الحضور (بيتنده من renderEmployeeCards بعد الرسم) ----------
  // بيرجع {cls, spark, branchIcon} للموظف — الأعلى بيغطي الأقل: شيفت > دهبي > فضي > أسبوعي، واليومي شرارة جنبه
  function frameDecorFor(e){
    const f = (e && e.frames) || {};
    const wk = frameWeekLabel(new Date(new Date().getTime() - 7*86400000));   // مفتاح آخر أسبوع مكتمل
    const act = activeShiftCelebrations(window.shiftStatus, new Date());
    const inShiftParty = act.some(k=> (window.shiftStatus[k].team || []).includes(e.id));
    let cls = '';
    if(inShiftParty) cls = 'fr-shift';
    else if(f.streak && f.streak.week === wk && streakLevel(f.streak.count) === 2) cls = 'fr-gold';
    else if(f.streak && f.streak.week === wk && streakLevel(f.streak.count) === 1) cls = 'fr-silver';
    else if(f.weekly && f.weekly.week === wk && f.weekly.clean) cls = 'fr-weekly';
    const daily = f.daily && f.daily.date === todayStr() && f.daily.clean;
    if(daily && !cls) cls = 'fr-daily';
    return {
      cls,
      spark: daily && cls !== 'fr-daily' ? '<div class="frSpark">⚡</div>' : '',
      branchIcon: (f.branchWeek && f.branchWeek.week === wk && f.branchWeek.on) ? '<div class="frBranch" title="الفرع كله عمل أسبوع نضيف">🏆</div>' : ''
    };
  }
  window.frameDecorFor = frameDecorFor;
  function decorateAttCards(){
    document.querySelectorAll('.attCard[data-id]').forEach(card=>{
      const e = (window.allEmployeesAll || (window.employees||[])).find(x=> x.id === card.dataset.id)
             || (window.employees||[]).find(x=> x.id === card.dataset.id);
      if(!e) return;
      const d = frameDecorFor(e);
      card.classList.remove('fr-daily','fr-weekly','fr-silver','fr-gold','fr-shift');
      if(d.cls) card.classList.add(d.cls);
      if(d.spark && !card.querySelector('.frSpark')) card.insertAdjacentHTML('beforeend', d.spark);
      if(d.branchIcon && !card.querySelector('.frBranch')) card.insertAdjacentHTML('beforeend', d.branchIcon);
    });
  }
  // نلف على رسم الكروت من غير ما نعدّل جواه: نزيّن بعد كل رسم
  // الرسم بيحصل من renderAttendanceLists (module-scope) — بنزيّن بعده بشبكة أمان دورية
  setInterval(decorateAttCards, 3000);

  // ---------- 🟢 مزامنة الإطار اليومي (حي) → sales_employees.frames.daily ----------
  let _lastDailySig = '';
  async function syncDailyFrames(){
    try{
      const branch = window.currentBranch; if(!branch) return;
      const emps = (window.employees || []).filter(e=> e.active !== false);
      if(!emps.length) return;
      const dk = todayStr();
      const credit = window.allTimeCredit || [], shiftsArr = window.allShifts || [];
      const sig = dk + '|' + emps.map(e=>{
        return e.id + ':' + (dailyCleanFrame(e.id, dk, credit, shiftsArr) ? 1 : 0);
      }).join(',');
      if(sig === _lastDailySig) return;
      _lastDailySig = sig;
      for(const e of emps){
        const clean = dailyCleanFrame(e.id, dk, credit, shiftsArr);
        const cur = (e.frames && e.frames.daily) || {};
        if(cur.date === dk && !!cur.clean === clean) continue;   // مفيش تغيير → مفيش كتابة
        await updateDoc(doc(db,'sales_employees', e.id), { 'frames.daily': { clean, date: dk } })
          .catch(err=> console.warn('daily frame write', e.id, err));
      }
    }catch(e){ console.warn('syncDailyFrames', e); }
  }
  setInterval(syncDailyFrames, 30000);
  setTimeout(syncDailyFrames, 8000);

  // ---------- 🏅 مزامنة الأسبوعي + السلسلة + الجماعي (آخر أسبوع مكتمل) ----------
  async function syncWeeklyFrames(){
    try{
      const branch = window.currentBranch; if(!branch) return;
      const emps = (window.employees || []).filter(e=> e.active !== false);
      if(!emps.length) return;
      const lastWeekStart = frameWeekStart(new Date(Date.now() - 7*86400000));
      const wk = 'W' + todayStr(lastWeekStart);
      const prevWk = 'W' + todayStr(new Date(lastWeekStart.getTime() - 7*86400000));
      const pending = emps.filter(e=> !(e.frames && e.frames.weekly && e.frames.weekly.week === wk));
      if(!pending.length) return;
      const credit = window.allTimeCredit || [], shiftsArr = window.allShifts || [];
      const results = {};
      for(const e of emps) results[e.id] = weeklyCleanFrame(e.id, lastWeekStart, credit, shiftsArr);
      const branchClean = emps.length > 0 && emps.every(e=> results[e.id]);
      for(const e of pending){
        const clean = results[e.id];
        const prev = (e.frames && e.frames.streak) || {};
        const count = clean ? ((prev.week === prevWk ? (Number(prev.count)||0) : 0) + 1) : 0;
        await updateDoc(doc(db,'sales_employees', e.id), {
          'frames.weekly': { clean, week: wk },
          'frames.streak': { count, week: wk },
          'frames.branchWeek': { on: branchClean, week: wk }
        }).catch(err=> console.warn('weekly frame write', e.id, err));
      }
    }catch(e){ console.warn('syncWeeklyFrames', e); }
  }
  setTimeout(syncWeeklyFrames, 12000);
  setInterval(syncWeeklyFrames, 10*60000);

  // ---------- ⚙️ حفظ تارجت الشيفتات (أدمن) → pos_test_settings/shift_targets ----------
  const btn = document.getElementById('saveShiftTargetsBtn');
  if(btn) btn.addEventListener('click', async ()=>{
    const err = document.getElementById('shiftTargetsErr');
    const mv = parseInt(document.getElementById('shiftTargetMorning').value) || 0;
    const ev = parseInt(document.getElementById('shiftTargetEvening').value) || 0;
    const sh = (window.complianceCfg && window.complianceCfg.shifts) || {};
    const mm = (document.getElementById('shiftMetricMorning')||{}).value === 'pieces' ? 'pieces' : 'amount';
    const em = (document.getElementById('shiftMetricEvening')||{}).value === 'pieces' ? 'pieces' : 'amount';
    const cfg = {
      morning: { target: Math.max(0, mv), metric: mm, start: (sh.morning||{}).start || '10:00', end: (sh.morning||{}).end || '18:00' },
      evening: { target: Math.max(0, ev), metric: em, start: (sh.evening||{}).start || '14:00', end: (sh.evening||{}).end || '22:00' }
    };
    const orig = btn.textContent; btn.disabled = true;
    try{
      await setDoc(doc(db,'pos_test_settings','shift_targets'),
        { byBranch: { [window.currentBranch]: cfg } }, { merge:true });
      err.textContent = '';
      btn.textContent = 'اتحفظ ✅';
    }catch(e2){
      err.textContent = 'خطأ: ' + (e2 && e2.message ? e2.message : e2);
      btn.textContent = 'خطأ';
    }
    setTimeout(()=>{ btn.textContent = orig; btn.disabled = false; }, 1800);
  });
  // ---------- 🔐 كود المدير (المالك بس هو اللي بيحدده) ----------
  const mgBtn = document.getElementById('saveManagerCodeBtn');
  if(mgBtn) mgBtn.addEventListener('click', async ()=>{
    const errB = document.getElementById('managerCodeErr');
    const val = ((document.getElementById('managerCodeInput')||{}).value || '').trim();
    if(val && !/^[0-9]{4,8}$/.test(val)){ errB.textContent = 'الكود لازم يكون أرقام من 4 لـ8 خانات'; return; }
    if(val && val === ADMIN_CODE){ errB.textContent = 'ماينفعش يكون نفس كود المالك'; return; }
    const orig = mgBtn.textContent; mgBtn.disabled = true;
    try{
      await setDoc(doc(db,'pos_test_settings','sales_roles'), { managerCode: val }, { merge:true });
      window.managerCode = val;
      errB.textContent = ''; mgBtn.textContent = val ? 'اتحفظ ✅' : 'اتلغى ✅';
    }catch(e2){
      errB.textContent = 'خطأ: ' + (e2 && e2.message ? e2.message : e2);
      mgBtn.textContent = 'خطأ';
    }
    setTimeout(()=>{ mgBtn.textContent = orig; mgBtn.disabled = false; }, 1800);
  });
  // بنسمع الكود المحفوظ عشان الدخول يشتغل من غير ريفريش
  try{
    onSnapshot(doc(db,'pos_test_settings','sales_roles'), (snap)=>{
      window.managerCode = (snap.exists() && snap.data().managerCode) || '';
      const inp = document.getElementById('managerCodeInput');
      if(inp && document.activeElement !== inp) inp.value = window.managerCode;
    }, (e)=> console.warn('roles cfg', e && e.code));
  }catch(e){ console.warn('roles listen', e); }

  // ---------- 💵 إعدادات السلف ----------
  const advBtn = document.getElementById('saveAdvCfgBtn');
  if(advBtn) advBtn.addEventListener('click', async ()=>{
    const errB = document.getElementById('advCfgErr');
    const mx = Math.max(0, Number((document.getElementById('advMaxInput')||{}).value) || 0);
    const od = Math.max(0, Math.min(28, Number((document.getElementById('advOpenDayInput')||{}).value) || 0));
    const orig = advBtn.textContent; advBtn.disabled = true;
    try{
      const cdv = Math.max(0, Math.min(28, Number((document.getElementById('advCloseDayInput')||{}).value) || 0));
      const _oc = document.getElementById('advOrdersInCapInput');
      const sdv = Math.max(0, Math.min(28, Number((document.getElementById('advCycleStartInput')||{}).value) || 0));
      await setDoc(doc(db,'pos_test_settings','advances_cfg'), { maxPerMonth: mx, openDay: od, closeDay: cdv, cycleStartDay: sdv, ordersCountInCap: _oc ? !!_oc.checked : true }, { merge:true });
      errB.textContent = ''; advBtn.textContent = 'اتحفظ ✅';
    }catch(e2){ errB.textContent = 'خطأ: ' + (e2 && e2.message ? e2.message : e2); advBtn.textContent = 'خطأ'; }
    setTimeout(()=>{ advBtn.textContent = orig; advBtn.disabled = false; }, 1800);
  });
  (async ()=>{
    try{
      const c = await getDoc(doc(db,'pos_test_settings','advances_cfg'));
      if(c.exists()){
        const d = c.data();
        const a = document.getElementById('advMaxInput'), b = document.getElementById('advOpenDayInput');
        const c2 = document.getElementById('advCloseDayInput');
        if(c2 && d.closeDay) c2.value = d.closeDay;
        const c3 = document.getElementById('advCycleStartInput'); if(c3 && d.cycleStartDay) c3.value = d.cycleStartDay;
        if(a && d.maxPerMonth) a.value = d.maxPerMonth;
        if(b && d.openDay) b.value = d.openDay;
        const _oc = document.getElementById('advOrdersInCapInput'); if(_oc) _oc.checked = d.ordersCountInCap !== false;
      }
    }catch(e){}
  })();

  // ---------- 🖥️ وضع تحوّل شاشة البيع (خفيف / كامل / مقفول) ----------
  const mBtn = document.getElementById('saveFramesModeBtn');
  if(mBtn) mBtn.addEventListener('click', async ()=>{
    const errB = document.getElementById('framesModeErr');
    const val = (document.getElementById('framesSaleMode')||{}).value || 'light';
    const orig = mBtn.textContent; mBtn.disabled = true;
    try{
      await setDoc(doc(db,'pos_test_settings','frames_cfg'), { posSaleMode: val }, { merge:true });
      errB.textContent = ''; mBtn.textContent = 'اتحفظ ✅';
    }catch(e2){
      errB.textContent = 'خطأ: ' + (e2 && e2.message ? e2.message : e2);
      mBtn.textContent = 'خطأ';
    }
    setTimeout(()=>{ mBtn.textContent = orig; mBtn.disabled = false; }, 1800);
  });
  (async ()=>{
    try{
      const fs2 = await getDoc(doc(db,'pos_test_settings','frames_cfg'));
      const sel = document.getElementById('framesSaleMode');
      if(sel && fs2.exists() && fs2.data().posSaleMode) sel.value = fs2.data().posSaleMode;
    }catch(e){}
  })();

  // نملى القيم المحفوظة عند الفتح
  (async ()=>{
    try{
      const s = await getDoc(doc(db,'pos_test_settings','shift_targets'));
      const cfg = s.exists() ? ((s.data().byBranch||{})[window.currentBranch]) : null;
      if(cfg){
        const m = document.getElementById('shiftTargetMorning'), v = document.getElementById('shiftTargetEvening');
        if(m && cfg.morning && cfg.morning.target) m.value = cfg.morning.target;
        if(v && cfg.evening && cfg.evening.target) v.value = cfg.evening.target;
        const mSel = document.getElementById('shiftMetricMorning'), vSel = document.getElementById('shiftMetricEvening');
        if(mSel && cfg.morning && cfg.morning.metric) mSel.value = cfg.morning.metric;
        if(vSel && cfg.evening && cfg.evening.metric) vSel.value = cfg.evening.metric;
      }
    }catch(e){}
  })();
})();

/* ============================================================
   ⏱️ لوحة "أوفرتايم مستني موافقتك"
   ------------------------------------------------------------
   قرار المالك: الأوفرتايم مبيتدفعش تلقائي خالص. الشيفت بيتسجّل بدقايقه،
   والمرتب مبياخد منه غير اللي يتعتمد هنا. ده اللي بيمنع تكرار حادثة
   "نسيت الانصراف → 15 ساعة أوفرتايم مدفوعة" من غير ما حد ياخد باله.
   ============================================================ */
function _otFmt(ts){
  // 🔴 من غير الحارس ده، شيفت لسه مفتوح (مفيش clockOutTs) كان بيتعرض
  //    "٣١/١٢، ٩:٠٠ م" — ده تاريخ الصفر (1970) مش وقت حقيقي.
  if(!Number(ts)) return '—';
  try{ return cai(ts).toLocaleString('ar-EG', { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' }); }
  catch(e){ return ''; }
}
function renderOvertimeApprovals(){
  const host = document.getElementById('overtimeApprovals');
  if(!host) return;
  /* 🌍 كل الفروع مش فرع الجهاز بس — المالك بيعتمد صرف على الشبكة كلها،
     ومكانش منطقي إنه يمشي على كل جهاز فرع عشان يعتمد أوفرتايمه.
     (وكمان ده كان بيخلي اللوحة تطلع فاضية والبانر بيقول إن فيه بنود.) */
  /* اللوحة بقت مكان واحد للاتنين: أوفرتايم مستني موافقة، **و**الشيفتات
     اللي فضلت مفتوحة أو اتقفلت على إنها نسيان — دي محتاجة قرار المالك
     على ساعة المشي أصلًا قبل ما يتكلم عن أوفرتايم. */
  const cfg0 = window.timeCfg || timeCfgDefaults;
  const pend = pendingOvertimeShifts(window.allShifts || []);
  /* 🔴 كان بيجيب **كل** شيفت مفتوح — يعني كل موظفة شغّالة دلوقتي بتظهر
     في لوحة "مستني موافقتك" وهي لسه على الكاشير من ساعة. اللوحة كانت
     بتمتلي كل يوم ببنود مش محتاجة أي قرار، والمالك يبطّل يبصلها —
     وساعتها النسيان الحقيقي بيضيع وسطها.
     الصح: الشيفت المفتوح مايبقاش "نسيان" غير لما يعدّي الحد الأقصى
     (14 ساعة افتراضيًا) — وده اللي forgottenShifts بتعمله بالظبط. */
  const needTime = forgottenShifts(window.allShifts || [], cfg0)
    .concat((window.allShifts || []).filter(sh=> sh && (sh.forgotClockOut || sh.needsClockOutReview || sh.autoClosedAt1)))
    .filter((sh, i, arr)=> arr.findIndex(x=> x.id === sh.id) === i)
    .filter(sh=> sh && !sh.voided && !sh.bankAutoEnd)   // 🏦 v658: اللي اتقفل تلقائي على ميعاده اتحسم — مش للمراجعة
    .filter(sh=> !pend.some(p=> p.id === sh.id));
  const list = needTime.concat(pend).sort((a,b)=> (b.clockInTs||0) - (a.clockInTs||0));
  if(!list.length){
    host.innerHTML = '<p style="color:var(--sub); font-size:12.5px; margin:0;">مفيش أوفرتايم مستني موافقة ✅</p>';
    return;
  }
  const cfg = cfg0;
  const maxMin = (Number(cfg.maxShiftHours) || 14) * 60;
  const _bulkN = needTime.length;
  const _bulk = _bulkN > 1 ? `<button id="otBulkClose" style="width:100%; padding:11px; margin-bottom:10px; border-radius:10px; border:0; background:var(--gold); color:#111; font-family:'Cairo'; font-weight:900; font-size:14px; cursor:pointer;">⚡ اقفل الـ${_bulkN} شيفت المنسيين تلقائي (ميعاد نهاية الشيفت أو آخر فاتورة + 15 د)</button>` : '';
  host.innerHTML = _bulk + list.map(s=>{
    const mins = Number(s.overtimeMinutes)||0;
    // 🔴 لسه مفتوح؟ المدة بتتحسب لحد **دلوقتي**، مش من صفر التاريخ.
    //    (0 − طابع الدخول) كان بيطلّع "-496165 ساعة" في اللوحة.
    const open = !Number(s.clockOutTs);
    const dur  = open
      ? Math.round((Date.now() - (Number(s.clockInTs)||Date.now()))/60000)
      : (Number(s.shiftMinutes) || Math.round((Number(s.clockOutTs) - (Number(s.clockInTs)||0))/60000));
    const susp = s.forgotClockOut || s.needsClockOutReview || s.autoClosedAt1 || dur > maxMin;
    return `<div style="border:1px solid ${susp?'#7f1d1d':'var(--line)'}; background:${susp?'#2a1111':'var(--panel2)'};
                border-radius:12px; padding:11px 13px; margin-bottom:9px;">
      <div style="display:flex; justify-content:space-between; gap:8px; flex-wrap:wrap; align-items:center;">
        <b style="font-size:13.5px;">${s.employeeName||''}${s.branch ? ` <span style="font-size:11px; font-weight:600; color:var(--sub);">· ${s.branch}</span>` : ''}</b>
        <span style="font-size:12px; color:var(--sub);">${_otFmt(s.clockInTs)} ← ${_otFmt(s.clockOutTs)}</span>
      </div>
      <div style="font-size:12.5px; margin-top:5px;">
        ${open ? 'مفتوح من' : 'مدة الشيفت'} <b>${Math.max(0,Math.floor(dur/60))} س ${Math.max(0,dur%60)} د</b>${open ? ' — لسه ماسجّلتش انصراف' : ''} ·
        أوفرتايم مطلوب <b style="color:var(--gold);">${mins} دقيقة</b>
      </div>
      ${s.autoClosedAt1 ? '<div style="font-size:12px; color:#fbbf24; font-weight:800; margin-top:5px;">🕐 اتقفل تلقائيًا الساعة 1:00 ص للحماية — حدّد وقت المشي الحقيقي قبل القبض</div>' : (susp ? '<div style="font-size:12px; color:#ff9a9d; font-weight:800; margin-top:5px;">🚨 محتاج مراجعة وقت الانصراف قبل القبض</div>' : '')}
      <div style="display:flex; gap:7px; flex-wrap:wrap; margin-top:9px;">
        ${(!s.clockOutTs || susp) ? `<button data-ot-time="${s.id}" style="flex:1 1 100%; padding:9px; border-radius:9px; border:1px solid var(--line); background:var(--panel); color:var(--gold); font-family:'Cairo'; font-weight:800; cursor:pointer;">🕐 حدّد ساعة المشي واقفل الشيفت</button>` : ''}
        <button data-ot-full="${s.id}" style="flex:1; min-width:96px; padding:8px; border-radius:9px; border:1px solid var(--line); background:var(--gold-dim); color:var(--ink); font-family:'Cairo'; font-weight:800; cursor:pointer;">✅ اعتمد كامل</button>
        <button data-ot-part="${s.id}" style="flex:1; min-width:96px; padding:8px; border-radius:9px; border:1px solid var(--line); background:var(--panel); color:var(--ink); font-family:'Cairo'; font-weight:800; cursor:pointer;">✏️ اعتمد جزء</button>
        <button data-ot-no="${s.id}"   style="flex:1; min-width:96px; padding:8px; border-radius:9px; border:1px solid var(--line); background:var(--panel); color:#ff9a9d; font-family:'Cairo'; font-weight:800; cursor:pointer;">🚫 مش معتمد</button>
      </div>
    </div>`;
  }).join('');

  const _bb = host.querySelector('#otBulkClose');
  if(_bb) _bb.addEventListener('click', async ()=>{
    if(!confirm('هيتقفل ' + _bulkN + ' شيفت منسي على ميعاد نهاية الشيفت (أو آخر فاتورة للموظف + 15 دقيقة لو سهر).\nمن غير أوفرتايم، وبيتحسب «نسيان انصراف».\n\nتكمّل؟')) return;
    _bb.disabled = true; _bb.textContent = '⏳ بيقفل…';
    const r = await bankFinalizeForgotten({ force:true, ids: needTime.map(x=> x.id) });
    alert('✅ اتقفل ' + r.done + ' شيفت' + (r.failed ? ' · ' + r.failed + ' ماتقفلش (اقفلهم واحد واحد)' : ''));
    try{ renderOvertimeApprovals(); }catch(e){}
  });
  host.querySelectorAll('[data-ot-time]').forEach(b=>
    b.addEventListener('click', ()=> ownerCloseShift(b.dataset.otTime)));
  host.querySelectorAll('[data-ot-full]').forEach(b=>
    b.addEventListener('click', ()=> decideOvertime(b.dataset.otFull, 'full')));
  host.querySelectorAll('[data-ot-part]').forEach(b=>
    b.addEventListener('click', ()=> decideOvertime(b.dataset.otPart, 'part')));
  host.querySelectorAll('[data-ot-no]').forEach(b=>
    b.addEventListener('click', ()=> decideOvertime(b.dataset.otNo, 'none')));
}
window.renderOvertimeApprovals = renderOvertimeApprovals;

const _otDecisionBusy = new Set();
async function decideOvertime(shiftId, kind){
  if(_otDecisionBusy.has(shiftId)) return;
  const s = (window.allShifts||[]).find(x=> x.id === shiftId);
  if(!s) return;
  const asked = Number(s.overtimeMinutes)||0;
  let approved = 0;
  if(kind === 'full') approved = asked;
  else if(kind === 'part'){
    const v = prompt('اعتمد كام دقيقة أوفرتايم؟ (المطلوب ' + asked + ' دقيقة)', String(Math.min(asked, 60)));
    if(v === null) return;
    approved = Math.max(0, Math.min(asked, Math.round(Number(v)||0)));
  }
  const emp = (window.employees||[]).find(e=> e.id === s.employeeId);
  const nice = approved > 0 ? (approved + ' دقيقة') : 'مفيش (مش معتمد)';
  if(!confirm('أوفرتايم ' + ((emp && emp.name) || s.employeeName || '') + '\n\nالمعتمد: ' + nice + '\n\nده اللي هيتدفع في المرتب. تكمّل؟')) return;
  _otDecisionBusy.add(shiftId);
  const host=document.getElementById('overtimeApprovals'); if(host) host.style.opacity='.65';
  try{
    const save = window.fbUpdateDoc(window.fbDoc(window.db,'sales_shifts', shiftId), {
      overtimeApprovedMin: approved,
      overtimeDecision: approved > 0 ? 'approved' : 'rejected',
      overtimeAutoApproved: false,
      overtimeDecidedAt: Date.now(),
      overtimeDecidedBy: (typeof adminRole !== 'undefined' ? adminRole : '') || ''
    });
    const timeout = new Promise((_,rej)=>setTimeout(()=>rej(new Error('__SAVE_TIMEOUT__')),12000));
    await Promise.race([save, timeout]);
  }catch(e){
    if(e && e.message==='__SAVE_TIMEOUT__') alert('الاتصال بطيء والاعتماد لسه ما اتأكدش. تقدر تعيد المحاولة؛ نفس الشيفت مش هيتكرر في المرتب.');
    else alert('تعذر الحفظ: ' + (e && e.message ? e.message : e));
  }finally{
    _otDecisionBusy.delete(shiftId); if(host) host.style.opacity=''; renderOvertimeApprovals();
  }
}
window.decideOvertime = decideOvertime;

/* ============================================================
   🎁 لوحة ميزانية المكافآت
   بتوريك المصروف الشهر ده مقابل الميزانية، وبتستأذنك في أي مكافآت
   عدّت السقف (بدل ما تتصرف لوحدها وتفاجئك آخر الشهر).
   ============================================================ */
function rewardMonthSpend(list, nowTs){
  const now = cai(Number(nowTs) || Date.now());        // 🕒 القاهرة
  const mk = now.getFullYear() + '-' + now.getMonth();
  let weekly = 0, monthly = 0;
  (list || []).forEach(r=>{
    if(!r || (r.status && r.status !== 'approved')) return;
    const d = cai(r.earnedAt || 0);
    if(d.getFullYear() + '-' + d.getMonth() !== mk) return;
    if(r.type === 'monthly') monthly += Number(r.amount)||0;
    else weekly += Number(r.amount)||0;
  });
  return { weekly, monthly, total: weekly + monthly,
           weeklyBudget: REWARD_CFG.weeklyBudgetMonth, monthlyBudget: REWARD_CFG.monthlyBudget };
}
window.rewardMonthSpend = rewardMonthSpend;

/* 🎯 لوحة "مين هياخد المكافأة وليه" — بتتحط فوق لوحة الميزانية.
   بتوري لكل أسبوع: مين مؤهّل، ومين لأ وبأي بوابة بالظبط، وزرار
   يسقّط شرط المهام للأسبوع ده لو هو السبب الوحيد. */
function renderRewardGates(){
  const host = document.getElementById('rewardGatesPanel');
  if(!host) return;
  const emps = reviewEmployeesFor(viewBranch).filter(e=> e.active !== false);
  const weeks = [];
  let ref = new Date();
  for(let i = 0; i < 3; i++){
    const r = getWeekRange(ref);
    weeks.push({ range: r, key: rewardPeriodKey('weekly', r),
                 label: 'أسبوع ' + _fmtKey(cai(r.start)), current: i === 0 });
    ref = new Date(r.start.getTime() - 1);
  }

  host.innerHTML = weeks.map(w=>{
    const waived = taskGateWaived(w.range, 'weekly');
    const rows = emps.map(e=>{
      const rep = rewardGateReport(e, w.range, 'weekly');
      const bad = rep.gates.filter(g=> !g.ok);
      const badge = rep.passed
        ? '<span style="color:var(--good); font-weight:800;">✅ مؤهّلة</span>'
        : '<span style="color:var(--bad); font-weight:800;">❌</span>';
      const why = rep.passed ? '' :
        '<div style="font-size:11.5px; color:var(--sub); margin-top:2px;">'
        + bad.map(g=> '⛔ ' + g.label + ': ' + g.txt).join(' · ') + '</div>';
      const okTxt = '<div style="font-size:11px; color:var(--sub); margin-top:2px;">'
        + rep.gates.filter(g=> g.ok).map(g=> g.label + ' ' + g.txt).join(' · ') + '</div>';
      return '<div style="padding:7px 0; border-top:1px solid var(--line);">'
        + '<div style="display:flex; justify-content:space-between; gap:8px; font-size:12.5px;">'
        + '<b>' + e.name + '</b>' + badge + '</div>' + why + okTxt + '</div>';
    }).join('');

    const nOk = emps.filter(e=> rewardGateReport(e, w.range, 'weekly').passed).length;
    // مين كان هيأهل لو شرط المهام اتشال؟ (عشان الزرار يبقى قرار مش تخمين)
    const nIfWaived = waived ? nOk : emps.filter(e=>{
      const r = rewardGateReport(e, w.range, 'weekly');
      return r.gates.every(g=> g.ok || g.key === 'tasks');
    }).length;

    return '<div style="border:1px solid var(--line); border-radius:12px; padding:11px 13px; margin-top:10px; background:var(--panel);">'
      + '<div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">'
        + '<b style="font-size:13px;">' + w.label + (w.current ? ' <span style="color:var(--sub); font-weight:400;">(شغّال دلوقتي)</span>' : '') + '</b>'
        + '<span style="font-size:12.5px; color:' + (nOk ? 'var(--good)' : 'var(--sub)') + ';">' + nOk + ' مؤهّلة</span>'
      + '</div>'
      + (waived
          ? '<div style="font-size:11.5px; color:var(--gold); margin-top:5px;">🎫 شرط المهام مسقّط للأسبوع ده</div>'
          : (nIfWaived > nOk
              ? '<div style="font-size:11.5px; color:var(--sub); margin-top:5px;">لو أسقطت شرط المهام هيبقى <b style="color:var(--good);">' + nIfWaived + '</b> مؤهّلة</div>'
              : '<div style="font-size:11.5px; color:var(--sub); margin-top:5px;">شرط المهام مش هو المانع هنا</div>'))
      + '<button data-wv="' + w.key + '" data-on="' + (waived ? '0' : '1') + '"'
        + ' style="width:100%; margin-top:8px; padding:8px; border-radius:9px; border:1px solid var(--line);'
        + ' background:' + (waived ? 'var(--panel2)' : 'var(--gold-dim)') + '; color:' + (waived ? 'var(--text)' : 'var(--ink)')
        + "; font-family:'Cairo'; font-weight:800; cursor:pointer;\">"
        + (waived ? '↩️ رجّع شرط المهام' : '🎫 أسقط شرط المهام للأسبوع ده') + '</button>'
      + '<div style="margin-top:6px;">' + (rows || '<div class="empty">مفيش موظفين</div>') + '</div>'
    + '</div>';
  }).join('');

  host.querySelectorAll('[data-wv]').forEach(b=>{
    b.addEventListener('click', async ()=>{
      if(b.dataset.busy) return;
      const on = b.dataset.on === '1';
      if(!confirm(on
        ? 'هتسقّط شرط المهام المعتمدة للأسبوع ده. باقي الشروط (رصيد الوقت والتقييم والنقط) هتفضل شغالة زي ما هي. تكمّل؟'
        : 'هترجّع شرط المهام للأسبوع ده. اللي اتصرفلهم مكافأة خلاص مش هتترجع منهم. تكمّل؟')) return;
      b.dataset.busy = '1'; b.disabled = true;
      try{ await setTaskGateWaiver(b.dataset.wv, on); }
      catch(e){ alert('حصل خطأ: ' + (e && e.code ? e.code : 'غير معروف')); }
      finally{ delete b.dataset.busy; b.disabled = false; }
    });
  });
}
window.renderRewardGates = renderRewardGates;

function renderRewardBudget(){
  const host = document.getElementById('rewardBudgetPanel');
  if(!host) return;
  const all = window.allRewards || [];
  const sp = rewardMonthSpend(all);
  const bar = (label, spent, budget)=>{
    const pct = budget > 0 ? Math.min(100, Math.round(spent/budget*100)) : 0;
    const col = pct >= 100 ? '#e5484d' : (pct >= 80 ? '#d4af37' : '#3fb950');
    return `<div style="margin-bottom:10px;">
      <div style="display:flex; justify-content:space-between; font-size:12.5px; font-weight:800; margin-bottom:4px;">
        <span>${label}</span><span style="color:${col};">${spent} / ${budget} ج</span></div>
      <div style="height:8px; border-radius:99px; background:var(--panel2); overflow:hidden;">
        <div style="height:100%; width:${pct}%; background:${col};"></div></div></div>`;
  };
  const pend = pendingBudgetRewards(all);
  let html = bar('📅 الأسبوعي (الشهر ده)', sp.weekly, sp.weeklyBudget)
           + bar('🗓️ الشهري', sp.monthly, sp.monthlyBudget);

  /* 🗑️ v613: مكافآت **معتمدة** (قديمة أو اتعتمدت بالغلط) — المالك يقدر
     يلغيها. من غير ده، أي مبلغ قديم بيفضل ظاهر للفريق وبيتحسب مصروف. */
  const approved = (all||[]).filter(r=> r && r.status === 'approved')
    .sort((a,b)=> (Number(b.earnedAt)||0) - (Number(a.earnedAt)||0)).slice(0,12);
  if(!pend.length){
    html += '<p style="color:var(--sub); font-size:12.5px; margin:6px 0 0;">مفيش مكافآت مستنية موافقتك ✅</p>';
  }else{
    const groups = {};
    pend.forEach(r=>{ const k = r.type + '|' + r.periodLabel; (groups[k] = groups[k] || []).push(r); });
    html += Object.keys(groups).map(k=>{
      const g = groups[k];
      const total = g.reduce((a,r)=> a + (Number(r.amount)||0), 0);
      const budget = Number(g[0].budget)||0;
      return `<div style="border:1px solid #7f1d1d; background:#2a1111; border-radius:12px; padding:11px 13px; margin-top:10px;">
        <b style="font-size:13.5px;">${g[0].type === 'monthly' ? '🗓️ شهرية' : '📅 أسبوعية'} — ${g[0].periodLabel}</b>
        <div style="font-size:12.5px; margin-top:5px;">
          ${g.length} مستحق × ${g[0].amount} ج = <b>${total} ج</b>
          ${budget ? ' · الميزانية <b>' + budget + ' ج</b> · الزيادة <b style="color:#ff9a9d;">' + Math.max(0, total-budget) + ' ج</b>' : ''}
        </div>
        <div style="font-size:12px; color:var(--sub); margin-top:4px;">
          ${g.map(r=> r.employeeName).join(' · ')}</div>
        ${g[0].overBudget ? '<div style="font-size:12px; color:#ff9a9d; margin-top:4px;">⚠️ الإجمالي ده فوق الميزانية.</div>' : ''}
        <div style="font-size:11.5px; color:var(--sub); margin-top:4px;">محدش شافها لسه — مفيش مبلغ بيبان للفريق قبل موافقتك.</div>
        <div style="display:flex; gap:7px; margin-top:9px; flex-wrap:wrap;">
          <button data-rwok="${k}" style="flex:1; min-width:110px; padding:8px; border-radius:9px; border:1px solid var(--line); background:var(--gold-dim); color:var(--ink); font-family:'Cairo'; font-weight:800; cursor:pointer;">✅ اعتمدها</button>
          <button data-rwno="${k}" style="flex:1; min-width:110px; padding:8px; border-radius:9px; border:1px solid var(--line); background:var(--panel); color:#ff9a9d; font-family:'Cairo'; font-weight:800; cursor:pointer;">🚫 مش دلوقتي</button>
        </div></div>`;
    }).join('');
  }
  if(approved.length){
    html += '<div style="margin-top:14px;"><b style="font-size:13px;">✅ مكافآت معتمدة</b>'
      + '<div style="font-size:11.5px; color:var(--sub); margin:3px 0 7px;">دي ظاهرة للفريق ومحسوبة في المصروف. الإلغاء بيشيلها من الاتنين.</div>'
      + approved.map(r=> '<div style="display:flex; align-items:center; gap:8px; justify-content:space-between; border-bottom:1px solid var(--line); padding:7px 0;">'
        + '<div style="font-size:12.5px;"><b>' + _esc(r.employeeName) + '</b> · <span style="color:var(--gold); font-weight:800;">' + (Number(r.amount)||0) + ' ج</span>'
        + '<div style="font-size:11px; color:var(--sub);">' + (r.type === 'monthly' ? 'شهرية' : 'أسبوعية') + ' — ' + _esc(r.periodLabel || '') + '</div></div>'
        + '<button data-rwcancel="' + _esc(r.id) + '" style="padding:7px 11px; border-radius:9px; border:1px solid var(--line); background:var(--panel); color:#ff9a9d; font-family:\'Cairo\'; font-weight:800; font-size:12px; cursor:pointer;">🗑️ إلغاء</button>'
        + '</div>').join('') + '</div>';
  }
  host.innerHTML = html;
  try{ renderRewardGates(); }catch(e){ console.warn('reward gates', e); }
  host.querySelectorAll('[data-rwok]').forEach(b=>
    b.addEventListener('click', ()=> decideRewardBudget(b.dataset.rwok, 'approved')));
  host.querySelectorAll('[data-rwno]').forEach(b=>
    b.addEventListener('click', ()=> decideRewardBudget(b.dataset.rwno, 'rejected')));
  host.querySelectorAll('[data-rwcancel]').forEach(b=>
    b.addEventListener('click', ()=> cancelApprovedReward(b.dataset.rwcancel)));
}
/* 🗑️ v613 — إلغاء مكافأة معتمدة (زي الـ750 القديمة). بترجع 'rejected'
   فتختفي من كارت الموظفة ومن حساب المصروف. مفيش مسح — الأثر بيفضل. */
async function cancelApprovedReward(id){
  const r = (window.allRewards || []).find(x=> x && x.id === id);
  if(!r) return;
  if(!confirm('هتلغي مكافأة ' + (r.employeeName||'') + ' بمبلغ ' + (Number(r.amount)||0)
    + ' ج. هتختفي من كارتها ومن المصروف. تكمّل؟')) return;
  try{
    await updateDoc(doc(db,'sales_rewards', id), { status:'rejected', budgetDecidedAt: Date.now() });
  }catch(e){
    alert('تعذر الإلغاء: ' + ((e && (e.code || e.message)) || 'خطأ غير معروف'));
    return;
  }
  renderRewardBudget();
}
window.cancelApprovedReward = cancelApprovedReward;
window.renderRewardBudget = renderRewardBudget;

async function decideRewardBudget(groupKey, status){
  const parts = String(groupKey).split('|');
  const list = pendingBudgetRewards(window.allRewards || [])
    .filter(r=> r.type === parts[0] && r.periodLabel === parts[1]);
  if(!list.length) return;
  const total = list.reduce((a,r)=> a + (Number(r.amount)||0), 0);
  const over = list.some(r=> r && r.overBudget);
  const msg = status === 'approved'
    ? 'هتعتمد ' + list.length + ' مكافأة بإجمالي ' + total + ' ج'
      + (over ? ' (فوق الميزانية)' : '') + '. هتبان للفريق بعد كده. تكمّل؟'
    : 'هترفض ' + list.length + ' مكافأة. الموظفين مشافوهاش أصلًا. تكمّل؟';
  if(!confirm(msg)) return;
  for(const r of list){
    try{ await updateDoc(doc(db,'sales_rewards', r.id), { status, budgetDecidedAt: Date.now() }); }
    catch(e){ console.error('reward decision', e); }
  }
  renderRewardBudget();
}
window.decideRewardBudget = decideRewardBudget;

/* ============================================================
   🕐 المالك بيحدد ساعة المشي ويقفل الشيفت
   ------------------------------------------------------------
   قرار المالك: الشيفت 10ص→12ص، وأي قعدة بعد كده = نسيان انصراف.
   ساعتها هو اللي بيحدد الساعة اللي مشيت فيها فعلًا، والنظام بيحسب
   على أساسها — بدل ما يستنى رقم غلط أو يلغيه بالكامل.

   ⚠️ الوقت بيتحسب على **يوم دخولها** — لو كتب ساعة أصغر من ساعة
   الدخول (مشيت بعد نص الليل) بيتحسب تاني يوم تلقائي.
   ============================================================ */
async function ownerCloseShift(shiftId){
  const sh = (window.allShifts||[]).find(x=> x.id === shiftId);
  if(!sh || !sh.clockInTs){ alert('الشيفت مش موجود'); return; }
  const emp = (window.employees||[]).find(e=> e.id === sh.employeeId) || {};
  const inD = cai(sh.clockInTs);                       // 🕒 كله بتوقيت القاهرة
  const fmt = (d)=> { const c = cai(d); return String(c.getHours()).padStart(2,'0') + ':' + String(c.getMinutes()).padStart(2,'0'); };

  const v = prompt('دخلت ' + fmt(sh.clockInTs) + ' يوم ' + inD.toLocaleDateString('ar-EG')
    + '\nمشيت الساعة كام؟ (بصيغة 24 ساعة، مثال 00:30)',
    sh.clockOutTs ? fmt(sh.clockOutTs) : '00:00');
  if(v === null) return;
  const t = String(v).trim();
  if(!/^\d{1,2}:\d{2}$/.test(t)){ alert('اكتب الوقت بصيغة HH:MM'); return; }
  const parts = t.split(':').map(Number);
  if(parts[0] > 23 || parts[1] > 59){ alert('وقت مش صح'); return; }

  let outTs = caiStamp(inD.getFullYear(), inD.getMonth()+1, inD.getDate(), parts[0], parts[1], 0, 0);
  if(outTs <= sh.clockInTs){                                          // مشيت بعد نص الليل
    const n = cai(outTs + 86400000);
    outTs = caiStamp(n.getFullYear(), n.getMonth()+1, n.getDate(), parts[0], parts[1], 0, 0);
  }
  const out = new Date(outTs);
  const totalMin = Math.round((outTs - sh.clockInTs) / 60000);
  const cfg = window.timeCfg || timeCfgDefaults;
  const maxShiftMin = (Number(cfg.maxShiftHours) || 14) * 60;
  if(totalMin > maxShiftMin){
    alert('كده الشيفت بقى ' + Math.floor(totalMin/60) + ' ساعة — أكتر من المعقول.\nراجع الوقت اللي كتبته.');
    return;
  }
  const _std = (typeof empStdShiftMin === 'function') ? empStdShiftMin(emp) : (8*60 + 15);
  const overtimeMinutes = Math.max(0, totalMin - _std);

  if(!confirm((emp.name || sh.employeeName || '') + '\n\n'
    + 'دخلت ' + fmt(inD) + ' · مشيت ' + t + '\n'
    + 'مدة الشيفت: ' + Math.floor(totalMin/60) + ' س ' + (totalMin%60) + ' د\n'
    + 'أوفرتايم: ' + overtimeMinutes + ' دقيقة (هيتعتمد بالكامل)\n\n'
    + 'تكمّل؟')) return;

  try{
    await window.fbUpdateDoc(window.fbDoc(window.db,'sales_shifts', shiftId), {
      clockOutTs: out.getTime(), shiftMinutes: totalMin,
      overtimeMinutes, stdShiftMin: _std,
      // 🕐 هو اللي حدد الوقت، فالأوفرتايم معتمد بقراره
      otRequiresApproval: true, overtimeApprovedMin: overtimeMinutes,
      overtimeDecision: overtimeMinutes > 0 ? 'approved' : 'none',
      overtimeAutoApproved: false,
      // ⛔ مفيش خصم انصراف بدري — الوقت اتحدد يدوي مش من الجهاز
      earlyMin: 0, earlyHours: 0,
      forgotClockOut: false, autoClosedAt1: false, needsClockOutReview: false,
      bankAutoEnd: false, bankAutoReason: null,   // v662: المالك حدد الوقت الحقيقي → الأوفرتايم يتحسب في الرصيد (كان بيفضل «منسي» = صفر)
      closedByOwner: true, closedAt: Date.now(),
      ...(sh.clockOutTs ? { prevClockOutTs: sh.clockOutTs, clockOutEditedAt: Date.now() } : {})
    });
    try{ Object.assign(sh, { clockOutTs: out.getTime(), shiftMinutes: totalMin, overtimeMinutes, overtimeApprovedMin: overtimeMinutes, closedByOwner: true, forgotClockOut: false, bankAutoEnd: false, needsClockOutReview: false }); }catch(_e){}
    try{ renderOvertimeApprovals(); }catch(_e){}
    try{ renderSalaryPanel(); }catch(_e){}
    return true;
  }catch(e){ alert('تعذر الحفظ: ' + (e && e.message ? e.message : e)); return false; }
}
window.ownerCloseShift = ownerCloseShift;

/* ⚡ v665 — البند المقفول مبيترسمش. لوحة التحكم فيها ~40 بند، وكانوا كلهم بيترسموا من جديد مع كل نقطة/حضور جديد
   (عشرات الآلاف من العناصر وثواني تعليق) مع إن المفتوح واحد بس. دلوقتي البند المستخبي بيتعلّم «محتاج رسم»
   وبيترسم أول ما يتفتح (admin-home.js بينادي salesPanelShown). الشارات والعدّادات مش هنا — بتتحدّث لايف زي الأول. */
const _lazyDirty=new Map();
function _lazyPanel(listId, fn){
  return function(){
    const el=document.getElementById(listId), p=el&&el.closest?el.closest('#admin > .panel'):null;
    if(p && p.classList.contains('sales-panel-hidden')){ if(!_lazyDirty.has(p)) _lazyDirty.set(p,new Map()); _lazyDirty.get(p).set(listId,fn); return; }
    if(p && _lazyDirty.has(p)) _lazyDirty.get(p).delete(listId);
    return fn.apply(this,arguments);
  };
}
window.salesPanelShown=function(p){ const m=_lazyDirty.get(p); if(!m) return; _lazyDirty.delete(p); m.forEach((fn,id)=>{ try{ fn(); }catch(e){ console.warn('lazy panel',id,e); } }); };
/* البنود اللي فيها صور/آلاف الصفوف بتتفضّى لما تتقفل عشان الذاكرة ترجع */
const _HEAVY={ attendanceHistoryList:()=>renderAttendanceHistory(), logList:()=>renderLog(), perfList:()=>renderPerformanceLink(), confirmedSubmissionsList:()=>renderConfirmedSubmissions() };
window.salesPanelHidden=function(p){ Object.keys(_HEAVY).forEach(id=>{ const el=document.getElementById(id); if(el && p.contains(el) && el.firstChild){ el.innerHTML=''; _HEAVY[id](); } }); };
renderLog=_lazyPanel('logList',renderLog); renderPerformanceLink=_lazyPanel('perfList',renderPerformanceLink); renderAttendanceHistory=_lazyPanel('attendanceHistoryList',renderAttendanceHistory);
renderFullReport=_lazyPanel('fullReportList',renderFullReport); renderPerfHistory=_lazyPanel('perfHistoryList',renderPerfHistory); renderWeeklyAggregate=_lazyPanel('weeklyAggregateList',renderWeeklyAggregate);
renderScheduleList=_lazyPanel('scheduleList',renderScheduleList); renderStaffOverview=_lazyPanel('staffOverviewList',renderStaffOverview); renderTaskAssignList=_lazyPanel('taskAssignList',renderTaskAssignList);
renderCommissionPanel=_lazyPanel('commissionPerPointInput',renderCommissionPanel); renderCommissionPaymentLog=_lazyPanel('commissionPaymentLogList',renderCommissionPaymentLog);
renderSalaryPanel=_lazyPanel('salaryList',renderSalaryPanel); renderSalaryPaymentLog=_lazyPanel('salaryPaymentLogList',renderSalaryPaymentLog);
renderTerminationPanel=_lazyPanel('terminateEmpList',renderTerminationPanel); renderTerminationLog=_lazyPanel('terminationLogList',renderTerminationLog); renderAdvancesLog=_lazyPanel('advancesLogList',renderAdvancesLog);
renderConfirmedSubmissions=_lazyPanel('confirmedSubmissionsList',renderConfirmedSubmissions); renderRewardsList=_lazyPanel('rewardsList',renderRewardsList);
