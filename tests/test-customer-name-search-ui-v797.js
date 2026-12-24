#!/usr/bin/env node
// v797 — نفس البحث من الشاشة الحقيقية (search.js + IndexedDB حقيقي): فتح تاني للجهاز + عميلة جديدة من التطبيق
'use strict';
const { chromium } = require('playwright'), path = require('path'); const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0; const ok = (c, m)=>{ if(c){ pass++; console.log('  ✅ ' + m); } else { fail++; console.log('  ❌ ' + m); } };
const pre = ()=>{ const T0 = Date.now() - 1e9; const D = window.__D = JSON.parse(localStorage.getItem('D') || 'null') || { '01000000001':{ name:'سارة أحمد', branch:'A', updatedAt:T0 }, '01000000002':{ name:'إيمان على', branch:'B', updatedAt:T0 } };
  for(let i = 0; i < 30; i++) D['0111' + (1000000 + i)] = { name:'هبة ' + i, branch:'A', updatedAt:T0 - (i+1)*3600000 };
  Object.keys(D).forEach(k=> D[k].phone = k); window.__reads = 0; const cv = v=> v instanceof Date ? v.getTime() : v;
  const q = (n, f, lim, af)=>({ where:(a,o,v)=> q(n, f.concat([[a,o,cv(v)]]), lim, af), orderBy:()=> q(n, f, lim, af), limit:x=> q(n, f, x, af), startAfter:d=> q(n, f, lim, d.id), get: async()=>{ let ids = n === 'c' ? Object.keys(D).sort() : []; ids = ids.filter(id=> f.every(([a,o,v])=>{ const x = D[id][a]; return x !== undefined && (o === '==' ? x === v : o === '>' ? x > v : o === '>=' ? x >= v : x <= v); })); if(af) ids = ids.filter(i=> i > af); if(lim) ids = ids.slice(0, lim); window.__reads += ids.length; return { docs: ids.map(id=>({ id, data:()=> D[id] })), metadata:{ fromCache:false } }; } });
  Object.assign(window, { db:{ collection:n=> q(n, []) }, TEST_CUSTOMERS:'c', TEST_SALES:'s', currentBranch:'A', allInventory:[], pointsFieldFor:()=> 'points', custAppBrandMatch:c=> !!c.loyaltyCode, firebase:{ firestore:{ FieldPath:{ documentId:()=> '_' } } }, openCustomerProfile:p=>{ window.__open = p; } }); };
(async()=>{
  const b = await chromium.launch(); const p = await b.newPage(); const errs = []; p.on('pageerror', e=> errs.push(e.message));
  await p.route('http://app.test/**', r=> r.fulfill({ contentType:'text/html; charset=utf-8', body:'<input id="globalSearchInput"><div id="globalSearchResults"></div>' }));
  const boot = async()=>{ await p.goto('http://app.test/'); await p.evaluate(pre); for(const f of ['kb-layout.js','pos/local-search-cache.js','pos/search.js']) await p.addScriptTag({ path: path.join(ROOT, f) }); await p.waitForTimeout(2200); };
  const s = async t=>{ await p.fill('#globalSearchInput', t); await p.waitForTimeout(450); return p.innerText('#globalSearchResults'); };
  await boot(); let t = await s('ايمان'); ok(/إيمان على/.test(t) && /· B/.test(t), 'عميلة فرع تاني بتظهر وجنبها اسم فرعها');
  t = await s('هبة'); ok(/وفيه 15 كمان/.test(t), 'اسم منتشر: سطر «وفيه 15 كمان»'); t = await s('Sara'); ok(/أسماء قريبة/.test(t) && /سارة أحمد/.test(t), 'Sara → سارة تحت «أسماء قريبة»');
  t = await s('زينب'); ok(/مفيش نتائج/.test(t) && !/لسه بيتحمّلوا/.test(t), 'سلبي: اسم مش موجود → مفيش نتائج');
  await p.evaluate(()=>{ window.__D['01000000077'] = { name:'فريدة', branch:'', loyaltyCode:'x', createdAt:Date.now() }; localStorage.setItem('D', JSON.stringify(window.__D)); });
  await boot(); const reads = await p.evaluate(()=> window.__reads); console.log('    قراءات الفتحة التانية:', reads); ok(reads < 5, 'سلبي: الفتحة التانية بتقرا الجديد بس مش كل العملاء');
  t = await s('فريده'); ok(/فريدة/.test(t) && /التطبيق/.test(t), 'عميلة سجّلت من التطبيق (createdAt بس) ظهرت من غير تحميل كامل'); t = await s('ايمان'); ok(/إيمان على/.test(t), 'عملاء الفروع التانية محفوظين على الجهاز');
  await p.click('#globalSearchResults div[onclick]'); ok(await p.evaluate(()=> window.__open) === '01000000002', 'الضغط بيفتح ملف العميلة الصح'); ok(!errs.length, 'مفيش أخطاء JS ' + errs.join('|'));
  await b.close(); console.log(`\n${fail ? '❌' : '✅'} customer name search UI v797: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e=>{ console.error(e); process.exit(1); });
