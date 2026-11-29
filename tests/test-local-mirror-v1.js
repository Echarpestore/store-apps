#!/usr/bin/env node
// v1 — 💾 النسخة المحلية: تحميل كامل مرة واحدة على الجهاز، وبعد كده الجديد بس
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0; const ok = (c, m)=>{ if(c){ pass++; console.log('  ✅ ' + m); } else { fail++; console.log('  ❌ ' + m); } };
const LM = require(path.join(ROOT, 'pos', 'local-mirror.js'));
const TS = (ms)=> ({ toMillis: ()=> ms });
const val = (v)=> v && v.toMillis ? v.toMillis() : (v instanceof Date ? v.getTime() : v);

/* جهاز وهمي: سيرفر + كاش Firestore على الجهاز + localStorage + عدّاد قراءات السيرفر */
function world(){
  const w = { server: { sales: new Map(), customers: new Map() }, cache: { sales: new Map(), customers: new Map() }, store: {}, online: true, now: 1e12, reads: 0, cacheReads: 0 };
  function q(kind, filters, order){
    return {
      where(f, op, v){ return q(kind, filters.concat([{ f, op, v }]), order); },
      orderBy(f){ return q(kind, filters, f); },
      async get(opt){
        const useCache = (opt && opt.source === 'cache') || !w.online;
        const src = useCache ? w.cache[kind] : w.server[kind];
        const docs = [...src.entries()].filter(([id, x])=> filters.every(c=> c.op === '==' ? x[c.f] === c.v : (val(x[c.f]) !== undefined && val(x[c.f]) > val(c.v))))
          .map(([id, x])=> ({ id, data: ()=> Object.assign({}, x) }));
        if(useCache) w.cacheReads += docs.length; else { w.reads += docs.length; docs.forEach(d=> w.cache[kind].set(d.id, d.data())); }
        return { docs, metadata: { fromCache: useCache } };
      }
    };
  }
  w.env = { col: (kind)=> q(kind, [], null), storage: { getItem: (k)=> w.store[k] === undefined ? null : w.store[k], setItem: (k, v)=>{ w.store[k] = String(v); } }, now: ()=> w.now, online: ()=> w.online };
  w.boot = ()=> LM.create(w.env);                    // «فتح البرنامج من جديد»: الذاكرة فاضية، الكاش والـlocalStorage زي ما هم
  return w;
}
const A = 'echarpe El Rehab', B = 'Glow', MIN = 60000, H = 3600000;
(async()=>{
  const w = world();
  for(let i = 0; i < 500; i++) w.server.sales.set('a' + i, { branch: A, total: 100, createdAt: TS(w.now - (600 - i) * MIN) });
  for(let i = 0; i < 300; i++) w.server.sales.set('b' + i, { branch: B, total: 50, createdAt: TS(w.now - (600 - i) * MIN) });

  let m = w.boot(); let rows = await m.load('sales', A);
  ok(rows.length === 500 && w.reads === 500, 'أول مرة على الجهاز: تحميل كامل (500 قراءة)');
  ok(rows.every(x=> x.branch === A) && rows[0].id, 'سلبي: فواتير الفرع التاني مش داخلة');
  w.reads = 0; await m.load('sales', A); await m.load('sales', A);
  ok(w.reads === 0, 'نداءات ورا بعض في نفس الدقيقة = صفر قراءات');

  // فاتورتين جداد + فاتورة في فرع تاني، وبعد دقيقة
  w.now += 2 * MIN; w.server.sales.set('a500', { branch: A, total: 70, createdAt: TS(w.now - 30000) }); w.server.sales.set('a501', { branch: A, total: 80, createdAt: TS(w.now - 20000) }); w.server.sales.set('b300', { branch: B, total: 9, createdAt: TS(w.now - 10000) });
  w.reads = 0; rows = await m.load('sales', A);
  ok(rows.length === 502 && w.reads <= 10, 'بعد كده: الجديد بس (' + w.reads + ' قراءة بدل 502)');
  ok(!rows.some(x=> x.id === 'b300'), 'سلبي: الجديد بتاع الفرع التاني مش بيدخل');

  // قفل وفتح البرنامج: من الكاش + الجديد بس
  w.now += 3 * H; w.server.sales.set('a502', { branch: A, total: 60, createdAt: TS(w.now - MIN) });
  w.reads = 0; w.cacheReads = 0; m = w.boot(); rows = await m.load('sales', A);
  ok(rows.length === 503 && w.reads <= 5 && w.cacheReads >= 502, 'فتح البرنامج تاني: من الجهاز + ' + w.reads + ' قراءة سيرفر بس (كانت 503)');

  // فاتورة قديمة اتعكست من جهاز تاني (updatedAt)
  w.now += 2 * MIN; const old = w.server.sales.get('a10'); w.server.sales.set('a10', Object.assign({}, old, { reversed: true, updatedAt: TS(w.now - 5000) }));
  w.reads = 0; rows = await m.load('sales', A);
  ok(rows.find(x=> x.id === 'a10').reversed === true && rows.length === 503 && w.reads <= 5, 'تعديل فاتورة قديمة من جهاز تاني (updatedAt) بيوصل من غير تحميل كامل');

  // أوفلاين
  w.online = false; w.now += 2 * MIN; w.cache.sales.set('local1', { branch: A, total: 5, createdAt: TS(w.now) });   // فاتورة اتعملت أوفلاين على الجهاز
  w.reads = 0; rows = await m.load('sales', A);
  ok(rows.length === 504 && w.reads === 0 && rows.some(x=> x.id === 'local1'), 'أوفلاين: شغال من الجهاز وفاتورة الأوفلاين ظاهرة');
  const metaBefore = w.store['lm1_sales_' + A];
  m = w.boot(); rows = await m.load('sales', A);
  ok(rows.length === 504 && w.store['lm1_sales_' + A] === metaBefore, 'سلبي: فتح البرنامج أوفلاين مش بيحرّك علامة آخر تحديث');
  w.online = true; w.server.sales.set('local1', { branch: A, total: 5, createdAt: TS(w.now) });

  // تحديث كامل في الخلفية بعد 24 ساعة — من غير ما يوقّف
  w.now += 25 * H; w.server.sales.delete('a0');      // فاتورة اتمسحت من السيرفر (حالة نادرة) — الكامل هو اللي يلقطها
  w.reads = 0; m = w.boot(); rows = await m.load('sales', A);
  ok(rows.length === 504, 'بعد 24 ساعة: الشاشة بتاخد اللي على الجهاز فورًا');
  await new Promise(r=> setTimeout(r, 20));
  ok(m.stats('sales', A).full === 1 && w.reads >= 503, 'والتحديث الكامل بيتعمل في الخلفية');
  w.now += MIN; rows = await m.load('sales', A);
  ok(rows.length === 503 && !rows.some(x=> x.id === 'a0'), 'وبعده النسخة مطابقة للسيرفر');

  // جهاز جديد أوفلاين: مفيش حاجة → ميتسجلش إنه حمّل كامل
  const w2 = world(); w2.server.sales.set('x1', { branch: A, createdAt: TS(w2.now - MIN) }); w2.online = false;
  let m2 = w2.boot(); rows = await m2.load('sales', A);
  ok(rows.length === 0 && !w2.store['lm1_sales_' + A], 'سلبي: جهاز جديد أوفلاين = فاضي ومش متسجّل إنه حمّل');
  w2.online = true; w2.now += MIN; m2 = w2.boot(); rows = await m2.load('sales', A);
  ok(rows.length === 1 && !!w2.store['lm1_sales_' + A], 'أول ما النت يرجع بيحمّل كامل');

  // الكاش اتمسح بس العلامة موجودة (أو العكس) → منثقش، نحمّل كامل
  const w3 = world(); for(let i = 0; i < 20; i++) w3.server.sales.set('s' + i, { branch: A, createdAt: TS(w3.now - i * MIN - MIN) });
  w3.store['lm1_sales_' + A] = JSON.stringify({ fullAt: w3.now - H, cursorMs: w3.now - H });
  rows = await w3.boot().load('sales', A);
  ok(rows.length === 20 && w3.reads === 20, 'سلبي: علامة موجودة والكاش فاضي → تحميل كامل (مش قايمة ناقصة)');

  // الكاش ناقص (القرص مش شغال: شوية مستندات في الذاكرة بس) → تحميل كامل
  const w5 = world(); for(let i = 0; i < 100; i++) w5.server.sales.set('s' + i, { branch: A, createdAt: TS(w5.now - i * MIN - MIN) });
  await w5.boot().load('sales', A); for(let i = 5; i < 100; i++) w5.cache.sales.delete('s' + i);
  w5.now += H; w5.reads = 0; rows = await w5.boot().load('sales', A);
  ok(rows.length === 100 && w5.reads === 100, 'سلبي: الكاش ناقص (5 من 100) → تحميل كامل مش قايمة ناقصة');

  // العملاء: الفرع + عملاء التطبيق (branch فاضي)
  const w4 = world();
  w4.server.customers.set('010', { branch: A, name: 'منى', points: 5 }); w4.server.customers.set('011', { branch: '', name: 'app' }); w4.server.customers.set('012', { branch: B, name: 'glow' });
  let m4 = w4.boot(); rows = await m4.load('customers', A);
  ok(rows.length === 2 && rows.some(x=> x.id === '011') && !rows.some(x=> x.id === '012'), 'العملاء: عملاء الفرع + عملاء التطبيق، من غير الفرع التاني');
  w4.now += 2 * MIN; w4.server.customers.set('010', { branch: A, name: 'منى', points: 9, updatedAt: TS(w4.now - 1000) }); w4.server.customers.set('013', { branch: A, name: 'جديدة', updatedAt: TS(w4.now - 500) });
  w4.reads = 0; rows = await m4.load('customers', A);
  ok(rows.length === 3 && rows.find(x=> x.id === '010').points === 9 && w4.reads === 2, 'العملاء: اللي اتغيّر بس (2 قراءة)');
  w4.reads = 0; let all = await m4.load('customersAll', '*');
  ok(all.length === 4 && all.some(x=> x.id === '012') && w4.reads === 4, 'كل العملاء (تقرير التحليلات): كل الفروع، تحميل كامل أول مرة');
  w4.now += 2 * MIN; w4.server.customers.set('014', { branch: B, name: 'جديدة2', updatedAt: TS(w4.now - 500) }); w4.reads = 0; all = await m4.load('customersAll', '*');
  ok(all.length === 5 && w4.reads <= 3, 'وبعد كده الجديد بس (' + w4.reads + ' قراءة)');
  ok((await m4.load('nope', A)).length === 0 && (await m4.load('sales', '')).length === 0, 'سلبي: نوع غلط / فرع فاضي = فاضي من غير أخطاء');

  // التوصيل
  const rd = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
  ok(/LocalMirror\.load\('sales', _br\)/.test(rd('pos/profiles.js')) && /where\('branch','==', currentBranch\)\.get\(\)/.test(rd('pos/profiles.js')), 'getBranchSales بيستخدم النسخة المحلية، والطريقة القديمة موجودة كاحتياطي');
  ok(/LocalMirror\.load\('customers', currentBranch\)/.test(rd('pos/pos-reports.js')), 'قايمة العملاء بتستخدم النسخة المحلية');
  const ps = rd('pos/pos-sale.js');
  ok(/reversed: true, updatedAt: firebase\.firestore\.FieldValue\.serverTimestamp\(\)/.test(ps) && /_upd\.updatedAt = /.test(ps) && /updatedAt: firebase\.firestore\.FieldValue\.serverTimestamp\(\)   \/\/ 💾 v793/.test(ps), 'العكس والمرتجع وتحديث العميلة بيحطّوا updatedAt');
  ok(/local-mirror\.js\?v=\d+/.test(rd('pos/index.html')), 'الكاشير بيحمّل الملف');
  console.log(`\n${fail ? '❌' : '✅'} local mirror v1: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e=>{ console.error(e); process.exit(1); });
