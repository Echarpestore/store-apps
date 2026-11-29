#!/usr/bin/env node
// v1 — ⌨️ الكيبورد على اللغة الغلط: البحث بيدوّر باللي اتكتب + نفس الضغطات على اللغة التانية (الأصلي الأول دايمًا)
'use strict';
const fs = require('fs'), path = require('path'); const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0; const ok = (c, m)=>{ if(c){ pass++; console.log('  ✅ ' + m); } else { fail++; console.log('  ❌ ' + m); } };
const { kbSwap, kbFilter } = require(path.join(ROOT, 'kb-layout.js'));
ok(kbSwap("av'm") === 'شرطة' && kbSwap('hglsg') === 'المسل' && kbSwap('rgk') === 'قلن', 'إنجليزي بالغلط → عربي');
ok(kbSwap('شرطة') === "av'm" && kbSwap('لمخص') === 'glow', 'عربي بالغلط → إنجليزي (لمخص = glow)');
ok(kbSwap('fghs') === 'بلاس' && kbSwap('بلاس') === 'fbs', 'مفتاح B = «لا» في الاتجاهين');
ok(kbSwap('123') === '' && kbSwap('6223001234567') === '' && kbSwap('') === '' && kbSwap('  ') === '', 'سلبي: أرقام/باركود/فاضي مش بيتحولوا');
ok(kbSwap('طرحه x') === '', 'سلبي: نص مخلوط عربي + إنجليزي مش بيتحول');
ok(kbSwap('sgh 12') === 'سلا 12', 'الأرقام جوه الكلام بتفضل زي ما هي');
const inv = [ { n:'طرحة شرطة' }, { n:"av'm bag" }, { n:'Glow serum' }, { n:'شال قطن' } ];
const m = (it, q)=> it.n.toLowerCase().indexOf(q) >= 0;
let r = kbFilter(inv, "av'm", m);
ok(r.items.length === 2 && r.items[0].n === "av'm bag" && r.items[1].n === 'طرحة شرطة' && r.alt === 'شرطة', 'اللي اتكتب زي ما هو يطلع الأول، وبعده اللغة التانية');
r = kbFilter(inv, 'glow', m);
ok(r.items.length === 1 && r.items[0].n === 'Glow serum' && r.alt === '' && r.altCount === 0, 'سلبي: بحث إنجليزي مقصود → نتيجته بس ومفيش سطر «نتايج لـ»');
r = kbFilter(inv, 'لمخص', m);
ok(r.items.length === 1 && r.items[0].n === 'Glow serum' && r.alt === 'glow', 'كتبت glow والكيبورد عربي → بيلاقيه');
r = kbFilter(inv, 'zzzz', m);
ok(r.items.length === 0 && r.alt === '', 'سلبي: مفيش نتيجة بالطريقتين = فاضي');
ok(kbFilter(inv, 'a', m, 1).items.length === 1, 'الحد الأقصى محترم');
// التوصيل
const rd = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
ok(/kb-layout\.js\?v=\d+/.test(rd('pos/index.html')) && rd('pos/index.html').indexOf('kb-layout.js') < rd('pos/index.html').indexOf('"pos-core.js"'), 'الكاشير بيحمّل الملف قبل pos-core');
ok(/kb-layout\.js/.test(rd('sales/index.html')) && /kb-layout\.js/.test(rd('Office/index.html')), 'المبيعات وOffice بيحمّلوه');
const ps = rd('pos/pos-sale.js');
ok(/matches\.indexOf\(it\) < 0 && _sm\(it\.name, _kbAlt\)/.test(ps) && /نتايج لـ: /.test(ps), 'بحث البيع: النتايج المحوّلة بتتضاف بعد الأصلية ومعاها سطر توضيح');
ok(!/_bp\(it\.barcode, _kbAlt\)/.test(ps), 'سلبي: التحويل مبيطبّقش على مطابقة الباركود');
ok(/results\.kbAlt/.test(rd('pos/search.js')) && /kbSwap\(q\)/.test(rd('pos/pos-reports.js')), 'البحث العام وقايمة العملاء متوصلين');

const RUN = `
const { open } = require(${JSON.stringify(path.join(ROOT,'tests','_helpers','office2-page.js'))});
(async()=>{ const out = {}; const pg = await open({});
  await pg.go('more', null, 400);
  const vis = ()=> pg.p.evaluate(()=> [...document.querySelectorAll('.all-t')].filter(t=> t.offsetParent).map(t=> t.textContent.trim()));
  await pg.p.fill('.all-search input', ';hldvhj'); await pg.p.waitForTimeout(150); out.a = await vis();
  await pg.p.fill('.all-search input', 'pos'); await pg.p.waitForTimeout(150); out.b = await vis();
  await pg.p.fill('.all-search input', 'حخس'); await pg.p.waitForTimeout(150); out.c = await vis();
  out.val = await pg.p.inputValue('.all-search input');
  out.errs = pg.errs; await pg.close(); console.log(JSON.stringify(out));
})().catch(e=>{ console.error(e); process.exit(1); });`;
const tmp = path.join(require('os').tmpdir(), 'kb-' + Date.now() + '.js'); fs.writeFileSync(tmp, RUN);
let out; try{ out = JSON.parse(execFileSync(process.execPath, [tmp], { cwd: ROOT, encoding:'utf8', timeout: 120000 }).trim().split('\n').pop()); } finally { try{ fs.unlinkSync(tmp); }catch(e){} }
ok(out.a.length === 1 && /الكاميرات/.test(out.a[0]), 'Office: «;hldvhj» (كاميرات بكيبورد إنجليزي) بيلاقي الكاميرات');
ok(out.b.length >= 1 && out.b.some(x=> /POS Live/.test(x)), 'سلبي: Office: بحث إنجليزي مقصود (pos) شغال زي ما هو');
ok(out.c.some(x=> /POS Live/.test(x)) && out.val === 'حخس', 'Office: «حخس» (pos بكيبورد عربي) بيلاقي POS Live — والخانة مش بتتغير');
ok(!out.errs.length, 'مفيش أخطاء JS');
console.log(`\n${fail ? '❌' : '✅'} kb layout v1: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
