#!/usr/bin/env node
// v27 — ⭐ التقييمات بالفترة (الأحدث الأول) + تنبيه التعليقات
'use strict';
const path = require('path'), Module = require('module'); const { open, NOW } = require('./_helpers/office2-page.js');
let pass = 0, fail = 0; const ok = (c, m)=>{ if(c){ pass++; console.log('  ✅ ' + m); } else { fail++; console.log('  ❌ ' + m); } };
const D = 86400000, H = 3600000, R = 'echarpe El Rehab', G = 'Glow'; const E = (id, days, r, x)=> Object.assign({ id, ts: NOW - days*D - H, r, branch:R }, x||{});
const entries = [ E('n1', 0, 4, { note:'المعاملة تحفة', customerPhone:'01000000001', saleId:'s1', source:'app_after_visit' }), E('k1', 0, 4), E('k2', 0, 1), E('k3', 0, 3), E('n2', 1, 1, { note:'<img src=x onerror=window.__x=1> استنيت كتير', customerPhone:'01000000002', saleId:'s2' }), E('g1', 3, 2, { branch:G, customerPhone:'01000000003' }), E('p1', 9, 2), E('p2', 10, 2), E('o1', 20, 4), E('bad', 0, 9), E('anc', 70, 3, { note:'قديم أوي', customerPhone:'01000000001' }) ];
const cust = [{ id:'01000000001', name:'سارة' }, { id:'01000000002', name:'ندى' }, { id:'01000000003', name:'هبة' }];
(async()=>{
  const pg = await open({ data:{ entries, pos_test_customers:cust } }); const p = pg.p; await p.waitForTimeout(500);
  let t = await pg.text(); ok(/2 تعليقات جديدة/.test(t) && /المعاملة تحفة/.test(t), 'الرئيسية: سطر «تعليقات جديدة» وفيه آخر تعليق');
  await pg.go('reports', 'notes', 700); t = await pg.text(); ok(/سارة/.test(t) && /ندى/.test(t) && t.indexOf('سارة') < t.indexOf('ندى') && !/هبة/.test(t), 'الضغط عليه بيفتح التعليقات بس، الأحدث الأول'); ok(!(await p.evaluate(()=> window.__x)), 'سلبي: كود جوه التعليق مبيتنفذش');
  await pg.go('today', null, 500); ok(!/تعليقات جديدة/.test(await pg.text()), 'بعد ما اتقرت السطر بيختفي');
  await pg.go('reports', null, 300); await pg.call(()=> O2.reports.ratFilter('all'), 400); t = await pg.text(); console.log(t.replace(/\n+/g, ' | ').slice(0, 900)); await p.screenshot({ path:'/tmp/r1.png', fullPage:true });
  ok(/6 تقييم/.test(t) && !/o1/.test(t), '7 أيام: العدد صح (والقيمة الغلط مش محسوبة)'); ok(/3 من شاشة الفرع من غير اسم: 😍 1 · 🙂 1 · 😠 1/.test(t), 'المجهولين متجمعين في سطر واحد لليوم'); ok(t.indexOf('المعاملة تحفة') < t.indexOf('استنيت'), 'الأحدث الأول مش السيّئ الأول'); ok(/▲ 0\.50/.test(t), 'المقارنة بالأسبوع اللي قبله (2.50 مقابل 2.00)');
  ok(await p.evaluate(()=>{ const o = document.querySelector('#screen .seg.tabs .on').getBoundingClientRect(); return o.left >= 0 && o.right <= innerWidth; }), 'تبويب «التقييمات» المفتوح باين على الشاشة');
  await pg.call(()=> O2.reports.ratQuick('today'), 300); t = await pg.text(); ok(/4 تقييم/.test(t) && !/استنيت/.test(t), 'النهاردة بس'); await pg.call(()=> O2.reports.ratQuick('yest'), 300); t = await pg.text(); ok(/1 تقييم/.test(t) && /استنيت/.test(t), 'امبارح بس'); await pg.call(()=> O2.reports.ratQuick('30'), 300); ok(/9 تقييم/.test(await pg.text()), '30 يوم');
  await pg.call(()=> O2.reports.ratBranch('Glow'), 300); t = await pg.text(); ok(/1 تقييم/.test(t) && /هبة/.test(t), 'فلتر الفرع'); await pg.call(()=> O2.reports.ratBranch(''), 200);
  await pg.call(()=> O2.reports.ratQuick('today'), 100); await pg.call(()=> O2.reports.ratFilter('bad'), 300); t = await pg.text(); ok(/من غير اسم\n/.test(t) && !/من شاشة الفرع من غير اسم/.test(t), 'فلتر الزعلانين: كل واحد بوقته وفرعه حتى المجهول'); await pg.call(()=> O2.reports.ratFilter('all'), 200);
  await pg.call(()=> O2.reports.ratQuick('custom'), 200); const key = d=> p.evaluate(ms=> O2.u.bizKey(ms), NOW - d*D); await p.evaluate(([a, b])=>{ O2.reports.ratDate('from', a); O2.reports.ratDate('to', b); }, [await key(72), await key(68)]); await p.waitForTimeout(600); t = await pg.text(); ok(/قديم أوي/.test(t) && /1 تقييم/.test(t), 'فترة أقدم من 45 يوم بتتقري من السيرفر'); await p.screenshot({ path:'/tmp/r2.png' });
  await p.evaluate(a=> O2.reports.ratDate('from', a), await key(300)); await p.waitForTimeout(300); ok(/أقصى فترة/.test(await pg.text()), 'سلبي: فترة أطول من المسموح'); ok(!pg.errs.length, 'مفيش أخطاء JS ' + pg.errs.join('|')); await pg.close();

  process.env.NODE_ENV = 'test'; const sent = []; const db = { collection: c=>({ doc: id=>({ get: async()=> c === 'pos_test_customers' ? { exists: id === '0100', data:()=>({ name:'سارة' }) } : { exists:true, data:()=>({ list:[{ token:'a' }, { token:'a' }] }) } }) }) };
  const orig = Module._load; Module._load = function(m){ if(m === 'firebase-functions/v2/firestore') return { onDocumentCreated:(d, f)=>{ f.path = d; return f; } }; if(m === 'firebase-admin/firestore') return { getFirestore:()=> db }; if(m === 'firebase-admin/messaging') return { getMessaging:()=>({ sendEachForMulticast: async x=>{ sent.push(x); return { successCount:1, responses:[] }; } }) }; return orig.apply(this, arguments); };
  const F = require(path.join(__dirname, '..', 'functions', 'ratingPush.js')).onCustomerRatingNote; Module._load = orig; const ev = d=> F({ params:{ id:'e1' }, data:{ data:()=> d } });
  await ev({ r:1, note:' استنيت كتير ', branch:R, customerPhone:'0100' }); ok(sent.length === 1 && /😠 تعليق من سارة · echarpe El Rehab/.test(sent[0].notification.title) && sent[0].notification.body === 'استنيت كتير' && sent[0].tokens.length === 1, 'السيرفر: تعليق → إشعار بالاسم والفرع');
  await ev({ r:1, note:'  ', branch:R }); await ev({ r:4, branch:R }); await ev({ r:9, note:'x' }); ok(sent.length === 1, 'سلبي: تقييم من غير كلام مبيبعتش إشعار'); await ev({ r:3, note:'حلو', customerPhone:'a/b' }); ok(sent.length === 2 && /عميلة/.test(sent[1].notification.title), 'رقم غلط/مش معروف → «عميلة»');
  console.log(`\n${fail ? '❌' : '✅'} ratings v27: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e=>{ console.error(e); process.exit(1); });
