#!/usr/bin/env node
// v18 — Office «الكل»: بحث + مجموعات بأسماء قصيرة (بدل قايمة «المزيد» الطويلة) + كارت المبيعات الرئيسي
'use strict';
const fs = require('fs'), path = require('path'); const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0; const ok = (c, m)=>{ if(c){ pass++; console.log('  ✅ ' + m); } else { fail++; console.log('  ❌ ' + m); } };
const RUN = `
const { open } = require(${JSON.stringify(path.join(ROOT,'tests','_helpers','office2-page.js'))});
(async()=>{ const out = {}; const pg = await open({});
  out.today = await pg.text(); out.hero = await pg.p.evaluate(()=>{ const h = document.querySelector('.card.hero'); return h ? getComputedStyle(h).backgroundColor : ''; });
  out.decide = await pg.p.evaluate(()=> (document.querySelector('.card.decide')||{}).innerText || '');
  out.alertsTxt = await pg.p.evaluate(()=> [...document.querySelectorAll('.alert')].map(a=> a.innerText).join('|'));
  await pg.p.evaluate(()=>{ [...document.querySelectorAll('.card.decide .btn')].find(b=> b.textContent.trim() === 'رفض').click(); }); await pg.p.waitForTimeout(400);
  out.lw = (await pg.writes()).filter(w=> w.col === 'sales_leave_requests'); out.decideAfter = await pg.p.evaluate(()=> !!document.querySelector('.card.decide'));
  out.more = await pg.go('more', null, 500);
  out.groups = await pg.p.evaluate(()=> [...document.querySelectorAll('.all-grp')].map(g=> g.querySelector('.all-g').textContent + ':' + g.querySelectorAll('.all-t').length));
  out.desc = await pg.p.evaluate(()=> document.querySelectorAll('.all-t small').length);
  await pg.p.fill('.all-search input', 'كاميرات'); await pg.p.waitForTimeout(150);
  out.f1 = await pg.p.evaluate(()=> [...document.querySelectorAll('.all-t')].filter(t=> t.offsetParent).map(t=> t.textContent.trim()));
  await pg.p.fill('.all-search input', 'Paymob'); await pg.p.waitForTimeout(150);
  out.f2 = await pg.p.evaluate(()=> [...document.querySelectorAll('.all-t')].filter(t=> t.offsetParent).map(t=> t.textContent.trim()));
  await pg.p.fill('.all-search input', 'ققققق'); await pg.p.waitForTimeout(150);
  out.f3 = await pg.p.evaluate(()=> ({ n: [...document.querySelectorAll('.all-t')].filter(t=> t.offsetParent).length, empty: !!document.getElementById('allEmpty').offsetParent }));
  await pg.p.fill('.all-search input', ''); await pg.p.waitForTimeout(150);
  await pg.p.evaluate(()=>{ [...document.querySelectorAll('.all-t')].find(t=> /التقارير/.test(t.textContent)).click(); }); await pg.p.waitForTimeout(400); out.after = await pg.text();
  out.tab = await pg.p.evaluate(()=> (document.querySelector('[data-s="more"]')||{}).textContent);
  out.errs = pg.errs; await pg.close(); console.log(JSON.stringify(out));
})().catch(e=>{ console.error(e); process.exit(1); });`;
const tmp = path.join(require('os').tmpdir(), 'o2-all-' + Date.now() + '.js'); fs.writeFileSync(tmp, RUN);
let out; try{ out = JSON.parse(execFileSync(process.execPath, [tmp], { cwd: ROOT, encoding:'utf8', timeout: 120000 }).trim().split('\n').pop()); } finally { try{ fs.unlinkSync(tmp); }catch(e){} }
ok(/14, 102, 85/.test(out.hero) && /مبيعات النهاردة/.test(out.today), 'كارت المبيعات الرئيسي أخضر وفيه الرقم');
ok(/الكل/.test(out.tab), 'التاب اسمه «الكل»');
ok(/1 حاجة مستنية قرارك/.test(out.decide) && /موافق/.test(out.decide) && /رفض/.test(out.decide), 'الرئيسية: «محتاج قرارك» بأزرار موافق/رفض في نفس السطر');
ok(!/مستنية قرارك/.test(out.alertsTxt), 'سلبي: مبقاش في شريط تنبيه مكرر للموافقات');
ok(out.lw.length === 1 && out.lw[0].p.status === 'rejected', 'سلبي: «رفض» بيسجّل rejected (مش موافقة) — كتابة واحدة بس');
ok(out.decideAfter === false, 'بعد القرار الكارت بيختفي');
ok(out.groups.length >= 4 && /^الفروع:/.test(out.groups[0]) && out.groups.some(g=> /^الفلوس:2/.test(g)), 'الأقسام في مجموعات: ' + out.groups.join(' · '));
ok(out.desc === 0 && !/نشاط مريب على الكاشير بالفيديو/.test(out.more), 'سلبي: مفيش شرح طويل تحت كل قسم');
ok(/💰 فلوسي/.test(out.more) && /📹 الكاميرات/.test(out.more) && /🛡️ الحماية/.test(out.more) && /خروج/.test(out.more), 'كل الأقسام والخروج موجودين');
ok(out.f1.length === 1 && /الكاميرات/.test(out.f1[0]), 'البحث بالاسم');
ok(out.f2.length === 1 && /فلوسي/.test(out.f2[0]), 'البحث بكلمة من الشرح (Paymob → فلوسي)');
ok(out.f3.n === 0 && out.f3.empty, 'سلبي: بحث من غير نتيجة = «مفيش نتيجة»');
ok(/مبيعات فترة/.test(out.after) && !/دوّر:/.test(out.after), 'الضغط على المربع بيفتح القسم');
ok(!out.errs.length, 'مفيش أخطاء JS: ' + (out.errs||[]).join(' | '));
console.log(`\n${fail ? '❌' : '✅'} office2 all v18: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
