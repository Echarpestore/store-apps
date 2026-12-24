#!/usr/bin/env node
// v25 — ⚡ Office: التحميل باين، مفيش «0» وهمي، التاريخ من غير صور، والسيستم مبيكتبش فوق انصراف حقيقي
'use strict';
const path = require('path'); const { open, NOW } = require('./_helpers/office2-page.js'); const sales = require('./_helpers/sales-page.js');
let pass = 0, fail = 0; const ok = (c, m)=>{ if(c){ pass++; console.log('  ✅ ' + m); } else { fail++; console.log('  ❌ ' + m); } };
const H = 3600000, D = 86400000, BR = 'echarpe El Rehab';
const emps = [{ id:'e1', name:'سارة', branch:BR, shift:'morning', active:true, baseSalary:4800, hireDate:'2026-01-01' }];
const stale = { id:'old1', employeeId:'e1', branch:BR, clockInTs: NOW - 26*H, clockOutTs:null, lateMinutes:0, scheduledStartTime:'14:00', scheduledEndTime:'22:00', attendanceShiftKey:'evening' };
const real = Object.assign({}, stale, { clockOutTs: NOW - 26*H + 9.5*H, shiftMinutes:570, clockOutPhoto:'data:x' });
const forgot = Object.assign({}, stale, { id:'old2', clockInTs: NOW - 50*H });
const sale = (id, ms, total)=> ({ id, branch:BR, createdAtMs:ms, total, payments:{ cash:total }, items:[] });
// السيرفر المقلّد: كل المستمعين بيرجّعوا «كاش» الأول، والسيرفر بيرد لما نقول
const pre = `window.__sn = []; window.__log = []; window.__o2Snap = function(name, q, ok, snapOf){ window.__log.push(name); const e = { name, fire:(cache)=>{ const s = snapOf(cache ? (window.__cached && window.__cached[name] || []) : q.rows()); s.metadata = { fromCache: cache }; s.docChanges = ()=> s.docs; ok(s); } }; window.__sn.push(e); setTimeout(()=>{ if(window.__on) e.fire(false); else e.fire(true); }, 5); return true; };
  window.__server = (re)=> window.__sn.filter(e=> !re || re.test(e.name)).forEach(e=> e.fire(false));`;
(async()=>{
  const data = { sales_employees:emps, sales_shifts:[real, forgot], sales_points:[], pos_test_sales:[ sale('a', NOW - H, 700), sale('y', NOW - D - H, 1000) ] };
  let pg = await open({ data, pre: pre + `window.__cached = { sales_employees:${JSON.stringify(emps)} };` }); const p = pg.p; await p.waitForTimeout(500);
  let t = await pg.text(); ok(!/\n0\n/.test(t) && /بيجيب مبيعات النهاردة/.test(t), 'قبل رد السيرفر: مفيش «0» — مكتوب إنه بيجيب المبيعات'); ok(!/100%/.test(t) && !/مش موجودة/.test(t), 'سلبي: مفيش «▼100%» ولا «مش موجودة» وهمية');
  let u = await p.evaluate(()=>({ b: getComputedStyle(document.getElementById('ldBar')).display, t: document.getElementById('ldTxt').textContent, d: document.getElementById('syncDot').className })); ok(u.b === 'block' && /بيحدّث البيانات \d+%/.test(u.t) && /wait/.test(u.d), 'شريط تحميل + نسبة + نقطة صفرا (مش خضرا)');
  const log = await p.evaluate(()=> window.__log); ok(log.indexOf('pos_test_sales') < log.indexOf('sales_shifts') && !log.includes('entries'), 'مبيعات النهاردة بتتطلب قبل الحضور، والباقي مستني'); await p.screenshot({ path:'/tmp/l1.png' });
  await p.evaluate(()=>{ window.__on = true; window.__server(); }); await p.waitForTimeout(700); t = await pg.text(); await p.waitForTimeout(500); t = await pg.text();
  ok(/\n700\n/.test(t) && /30% عن امبارح نفس الوقت/.test(t), 'السيرفر رد → الرقم والمقارنة بامبارح'); ok(/مش موجودة|مشيت/.test(t), 'مين موجود بيظهر بعد رد السيرفر');
  u = await p.evaluate(()=>({ b: getComputedStyle(document.getElementById('ldBar')).display, t: document.getElementById('ldTxt').textContent, d: document.getElementById('syncDot').className })); ok(u.b === 'none' && /آخر تحديث/.test(u.t) && /ok/.test(u.d), 'خلص → «آخر تحديث» والشريط اختفى'); await p.screenshot({ path:'/tmp/l2.png' });
  let w = (await pg.writes()).filter(x=> x.col === 'sales_shifts'); ok(!w.some(x=> x.id === 'old1'), 'سلبي: شيفت اتسجّل انصرافه → مبيتكتبش فوقه'); ok(w.some(x=> x.id === 'old2' && x.p.bankAutoEnd), 'المنسي فعلًا لسه بيتقفل لوحده');
  ok(!(await p.evaluate(()=> JSON.stringify(O2.u.D.shifts).includes('data:x'))), 'صور الحضور مش في الذاكرة'); ok(!pg.errs.length, 'مفيش أخطاء JS ' + pg.errs.join('|')); await pg.close();

  // REST: من غير صور في الطلب + قراية القيم
  pg = await open({ data, pre: `const cu = ()=> firebase.auth().currentUser; window.__req = []; window.fetch = async (url, o)=>{ window.__req.push([url, JSON.parse(o.body)]); return { ok:true, json: async()=> [{ document:{ name:'x/y/r1', fields:{ employeeId:{ stringValue:'e1' }, clockInTs:{ integerValue:String(${NOW} - 5*86400000) }, bankAdjustMin:{ doubleValue:2.5 }, lateExcused:{ booleanValue:true }, clockOutTs:{ nullValue:null } } } }, { readTime:'z' }] }; }; setTimeout(()=>{ cu().getIdToken = async()=> 'tk'; }, 0);` });
  await pg.p.waitForTimeout(600); const r = await pg.p.evaluate(()=>({ q: window.__req.find(x=> x[1].structuredQuery.from[0].collectionId === 'sales_shifts'), s: O2.u.D.shifts.find(x=> x.id === 'r1') }));
  const f = r.q ? r.q[1].structuredQuery.select.fields.map(x=> x.fieldPath) : []; ok(f.includes('clockOutTs') && f.includes('bankAdjustMin') && !f.some(x=> /Photo/.test(x)), 'التاريخ بيتطلب بحقول محددة من غير الصور'); ok(r.s && r.s.bankAdjustMin === 2.5 && r.s.lateExcused === true && r.s.clockOutTs === null, 'القيم بتتقري صح (رقم/نعم-لا/فاضي)'); await pg.close();

  // كل حقل شيفت المحركات بتقراه لازم يكون مطلوب (وإلا المرتب يغلط)
  const fs = require('fs'), src = fs.readFileSync(path.join(__dirname,'..','office2','office2.js'),'utf8'); const list = src.match(/const SHIFT_FIELDS = \[([\s\S]*?)\];/)[1];
  const tb = fs.readFileSync(path.join(__dirname,'..','sales','time-bank.js'),'utf8') ; const used = new Set([...tb.matchAll(/\bshift\.([a-zA-Z]\w*)/g)].map(m=> m[1])); const miss = [...used].filter(x=> !list.includes("'" + x + "'") && x !== 'id'); ok(!miss.length, 'محرك رصيد الوقت مش ناقصه حقول ' + miss.join(','));
  const miss2 = [...src.matchAll(/\bs\.((?:bank|clock|over|late|early|sched|attend|forgot|needs|autoClosed|shiftM|ot)[A-Za-z0-9]*)/g)].map(m=> m[1]).filter(x=> !list.includes("'" + x + "'")); ok(!miss2.length, 'شاشات Office مش ناقصها حقول ' + miss2.join(','));

  // المبيعات: الجهاز فاكر الشيفت مفتوح، والسيرفر فيه انصراف حقيقي
  const sp = await sales.open({ data:{ sales_employees:emps.map(e=> Object.assign({ approved:true }, e)), sales_shifts:[real, forgot], sales_settings:[{ id:BR, commissionPerPoint:2 }] }, branch:BR, now:NOW, wait:4000 });
  await sp.p.evaluate(async()=>{ const s = window.allShifts.find(x=> x.id === 'old1'); s.clockOutTs = null; s.bankAutoEnd = false; await window.bankFinalizeForgotten({ force:true, ids:['old1'] }); });
  const sw = (await sp.writes()).filter(x=> x.col === 'sales_shifts'); ok(!sw.some(x=> x.id === 'old1'), 'المبيعات — سلبي: مبيكتبش فوق انصراف حقيقي'); ok(sw.some(x=> x.id === 'old2'), 'المبيعات: المنسي فعلًا بيتقفل');
  ok(await sp.p.evaluate(()=> window.allShifts.find(x=> x.id === 'old1').clockOutTs) === real.clockOutTs, 'المبيعات: الجهاز بياخد الانصراف الصح من السيرفر'); await sp.close();
  console.log(`\n${fail ? '❌' : '✅'} office loading v25: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e=>{ console.error(e); process.exit(1); });
