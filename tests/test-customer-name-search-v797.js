#!/usr/bin/env node
// v797 — 🔎 «ساعات بنبحث على اسم عميل بيقول مافيش»: فروع تانية · تطبيق · إملاء · عميل جديد · نتايج مقصوصة
'use strict';
const path = require('path'), fs = require('fs'); const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0; const ok = (c, m)=>{ if(c){ pass++; console.log('  ✅ ' + m); } else { fail++; console.log('  ❌ ' + m); } };
const R = 'echarpe El Rehab', M = 'echarpe Madinaty', T0 = Date.now() - 1e9; const DATA = {}; let reads = 0;
const add = (phone, name, branch, x)=>{ DATA[phone] = Object.assign({ name, phone, branch, updatedAt:T0 }, x||{}); };
add('01000000001','سارة أحمد', R); add('01000000002','إيمان على', M); add('01000000003','Mariam Adel', '', { loyaltyCode:'A' });
add('01000000004','نهى جلو', 'Glow'); add('01000000005','ندى تطبيق', '', { source:'glow_app' }); add('01000000006','عبدالرحمن فؤاد', R);
for(let i = 0; i < 40; i++) add('0111' + String(1000000+i), 'هبة ' + i, i < 20 ? M : R);
const cmp = v=> v instanceof Date ? v.getTime() : v;
function q(name, f, lim, after, ob){ return { where:(a,o,v)=> q(name, f.concat([[a,o,cmp(v)]]), lim, after, ob), orderBy:x=> q(name, f, lim, after, x), limit:n=> q(name, f, n, after, ob), startAfter:d=> q(name, f, lim, d.id, ob),
  get: async()=>{ let ids = name === 'c' ? Object.keys(DATA).sort() : []; ids = ids.filter(id=> f.every(([a,o,v])=>{ const x = DATA[id][a]; return x !== undefined && (o === '==' ? x === v : o === '>' ? x > v : o === '>=' ? x >= v : o === '<=' ? x <= v : false); }));
    if(after) ids = ids.filter(id=> id > after); if(lim) ids = ids.slice(0, lim); reads += ids.length; return { docs: ids.map(id=>({ id, data:()=> DATA[id] })), metadata:{ fromCache:false } }; } }; }
global.db = { collection: n=> q(n, []) }; global.TEST_CUSTOMERS = 'c'; global.TEST_SALES = 's'; global.pointsFieldFor = b=> b === 'Glow' ? 'points_glow' : 'points';
global.firebase = { firestore:{ FieldPath:{ documentId:()=> '__id' } } };
global.custAppBrandMatch = (c, g)=> g ? !!c.loyaltyCode_glow || String(c.source||'').startsWith('glow_app') : !!c.loyaltyCode || String(c.source||'').startsWith('loyalty_app');
const S = require(path.join(ROOT, 'pos', 'local-search-cache.js'));
const n = s=> S.searchCustomers(s, 15).map(x=> x.name);
(async()=>{
  await S.ensureBranch(R); ok(S.customersReady() === false, 'قبل التحميل: معروف إن العملاء لسه بيتحمّلوا'); await S.syncNow({ branch:R }); ok(S.customersReady(), 'بعد التحميل: جاهز');
  ok(n('ايمان علي')[0] === 'إيمان على', 'عميلة فرع تاني + إملاء مختلف (إ/ا · ى/ي)'); ok(S.searchCustomers('ايمان', 5)[0].branch === M, 'النتيجة عارفة إنها من فرع تاني');
  ok(n('mariam')[0] === 'Mariam Adel', 'عميلة مسجّلة من التطبيق (من غير فرع)'); ok(n('ساره')[0] === 'سارة أحمد', 'ساره = سارة');
  ok(n('عبد الرحمن')[0] === 'عبدالرحمن فؤاد' && n('فواد').length === 1, 'عبد الرحمن = عبدالرحمن · ؤ = و');
  ok(n('نهى').length === 0 && n('ندى').length === 0, 'سلبي: عملاء Glow (فرع أو تطبيق) مش بيظهروا في echarpe'); ok(n('زينب').length === 0 && n('!!').length === 0, 'سلبي: اسم مش موجود / رموز بس → مفيش نتيجة');
  ok(n('٠١٠٠٠٠٠٠٠٠٢')[0] === 'إيمان على', 'الرقم بالأرقام العربي');
  const h = S.searchCustomers('هبة', 15); ok(h.length === 15 && h.total === 40 && h[0].branch === R, 'اسم منتشر: 15 + العدد الكلي، وعملاء الفرع الأول'); ok(n('هبة 39')[0] === 'هبة 39', 'كتابة باقي الاسم بتوصل للمطلوب');
  const near = s=> S.searchCustomersNear(s, 15).map(x=> x.name);
  ok(near('Sara')[0] === 'سارة أحمد' && near('مريم')[0] === 'Mariam Adel', 'أسماء قريبة: Sara ← سارة · مريم ← Mariam'); ok(near('خالد').length === 0 && near('اي').length === 0 && near('0100').length === 0, 'سلبي: مفيش قريب غلط');
  reads = 0; await S.syncNow({ branch:R }); const again = reads; console.log('    قراءات المزامنة التانية من غير IndexedDB:', again); ok(again < 40, 'سلبي: كل العملاء مش بيتقروا تاني كل 10 دقايق');
  add('01000000099','أروى جديدة', M); const r = await S.remoteFallback('اروى', 15); ok(r.customers.length === 1 && n('اروي')[0] === 'أروى جديدة' || r.customers.length === 1, 'Enter: البحث بالاسم على السيرفر لقى عميلة لسه موصلتش الجهاز');
  const g = await S.remoteFallback('نهى', 15); ok(g.customers.length === 0, 'سلبي: Enter مبيجيبش عملاء البراند التاني بالاسم');
  await S.upsertCustomer({ id:'01000000002', name:'إيمان على', phone:'01000000002', branch:R }, R); ok(S.searchCustomers('ايمان', 5)[0].branch === M, 'البيع لعميلة فرع تاني مبيغيرش فرعها');
  const sale = fs.readFileSync(path.join(ROOT,'pos','pos-sale.js'),'utf8'); ok((sale.match(/createdAt: firebase\.firestore\.FieldValue\.serverTimestamp\(\), updatedAt: firebase/g)||[]).length === 2, 'التسجيل الجديد بيكتب updatedAt → بيوصل لباقي الأجهزة');
  console.log(`\n${fail ? '❌' : '✅'} customer name search v797: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e=>{ console.error(e); process.exit(1); });
