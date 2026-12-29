#!/usr/bin/env node
// v803 — مسح الرقم السري من الكاشير لازم يخلّي السيرفر يشوف الحساب «من غير رقم» (كان بيسيب الهاش)
'use strict';
const fs = require('fs'), path = require('path'); const ROOT = path.join(__dirname, '..'); const C = require('../functions/loyaltyAuthCore');
let pass = 0, fail = 0; const ok = (c, m)=>{ if(c){ pass++; console.log('  ✅ ' + m); } else { fail++; console.log('  ❌ ' + m); } };
const src = fs.readFileSync(path.join(ROOT, 'pos/pos-sale.js'), 'utf8');
const st = src.indexOf('async function resetLoyaltyPin'), fn = src.slice(st, src.indexOf('\n}\n', st) + 2);
const make = doc => new Function('doc', 'confirmIt', `const toasts=[]; const TEST_CUSTOMERS='c'; const document={getElementById:i=>i==='customerPhone'?{value:'01000000001'}:{style:{}}}; const showToast=m=>toasts.push(m); const posConfirm=async()=>confirmIt;
  const db={collection:()=>({doc:()=>({set:async(d,o)=>{ if(!o||!o.merge) throw new Error('merge'); Object.assign(doc,d); }})})}; ${fn}; return resetLoyaltyPin();`);
(async()=>{
  const base = ()=> Object.assign({ name:'منى', points:120, credit:50, loyaltyCode:'ECH1' }, C.pinWrite('1234', 1));
  let d = base(); await make()(d, true);
  ok(!C.hasPin(d), 'بعد المسح السيرفر بيقول مفيش رقم سري → التطبيق يطلب رقم جديد مش القديم');
  ok(!C.verifyPin(d, '1234').ok, 'سلبي: الرقم القديم مبقاش يدخّل');
  ok(d.points === 120 && d.credit === 50 && d.loyaltyCode === 'ECH1' && d.name === 'منى', 'النقط والرصيد والكود زي ما هم');
  Object.assign(d, C.pinWrite('5678', 2)); ok(C.verifyPin(d, '5678').ok && !C.verifyPin(d, '1234').ok, 'الرقم الجديد شغال والقديم لأ');
  d = base(); await make()(d, false); ok(C.verifyPin(d, '1234').ok, 'سلبي: لو الكاشير لغى، الرقم زي ما هو');
  ok(C.hasPin(Object.assign(base(), { loyaltyPin:null })), 'إثبات الباج: مسح loyaltyPin لوحده بيسيب الرقم القديم شغال');
  const cond = (src.match(/rp\.style\.display = \((.*?)\) \? 'block'/) || [])[1]; const show = (doc, perm)=> !!new Function('d', 'hasPerm', 'return ' + cond)(doc, ()=> perm);
  ok(show({ loyaltyPin:null, loyaltyPinHash:'x' }, true), 'اللي اتمسح لهم قبل كده بالغلط: الزرار بيظهر تاني');
  ok(!show({ loyaltyPin:null, loyaltyPinHash:null }, true) && !show({ loyaltyPin:'1' }, false), 'سلبي: مفيش رقم أو مفيش صلاحية → الزرار مخفي');
  console.log(`\n${fail ? '❌' : '✅'} reset pin v803: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e=>{ console.error(e); process.exit(1); });
