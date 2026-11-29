#!/usr/bin/env node
// v2 — 🛡️ استلام المنتجات مبيعلّقش لو النت واقع وقت البحث عن الكود + وقعة «التارجت اتحقق» (ReferenceError)
'use strict';
const fs = require('fs'), path = require('path'); const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0; const ok = (c, m)=>{ if(c){ pass++; console.log('  ✅ ' + m); } else { fail++; console.log('  ❌ ' + m); } };
const RUN = `
const { open, NOW } = require(${JSON.stringify(path.join(ROOT,'tests','_helpers','sales-page.js'))});
const BR = 'echarpe El Rehab', H = 3600000;
const emps = [{ id:'e1', name:'سارة', branch:BR, baseSalary:4000, active:true, approved:true }];
const pts = []; for(let i = 0; i < 6; i++) pts.push({ id:'p'+i, employeeId:'e1', employeeName:'سارة', branch:BR, ts: NOW - H, value:1, auto:true, invoiceNumber:String(100+i), itemCount:4 });
const data = { sales_employees: emps, sales_shifts:[{ id:'o1', employeeId:'e1', employeeName:'سارة', branch:BR, clockInTs: NOW - 2*H }], sales_points: pts,
  sales_settings:[{ id:BR, dailyTarget:5, commissionPerPoint:2 }],
  pos_test_inventory:[{ id:'i1', name:'طرحة شيفون', barcode:'902', price:400, qtyByBranch:{ [BR]:3 }, status:'active' }, { id:'i2', name:'شال قطن', barcode:'582', price:250, qtyByBranch:{}, status:'active' }] };
(async()=>{ const out = {}; const pg = await open({ data, branch:BR });
  out.target = await pg.p.evaluate(()=> (document.getElementById('dailyTargetCard')||{}).innerText || '');
  out.celebrate = await pg.p.evaluate(()=> document.getElementById('targetCelebration').classList.contains('show'));
  out.errsTarget = pg.errs.slice();
  await pg.p.evaluate(()=>{ const c = document.getElementById('targetCelebration'); if(c) c.classList.remove('show'); window.salesRecvOpen(); }); await pg.p.waitForTimeout(300);
  await pg.p.evaluate(()=>{ document.querySelector('#rcvOverlay [onclick*="salesRecvPickEmp"]').click(); }); await pg.p.waitForTimeout(300);
  // النت وقع: البحث عن الكود مبيرجعش
  await pg.p.evaluate(()=>{ window.__fsHang = /pos_test_inventory/; document.getElementById('rcvCode').value = '902'; window.salesRecvAddCode(); });
  await pg.p.waitForTimeout(3000); out.mid = await pg.p.evaluate(()=> document.getElementById('rcvOverlay').innerText);
  await pg.p.waitForTimeout(6000); out.afterTimeout = await pg.p.evaluate(()=> document.body.innerText);
  // النت رجع: نفس الشاشة تكمل عادي
  await pg.p.evaluate(()=>{ window.__fsHang = null; document.getElementById('rcvCode').value = '902'; window.salesRecvAddCode(); }); await pg.p.waitForTimeout(600);
  out.afterBack = await pg.p.evaluate(()=> document.getElementById('rcvOverlay').innerText);
  await pg.p.evaluate(()=>{ document.getElementById('rcvCode').value = '999999'; window.salesRecvAddCode(); }); await pg.p.waitForTimeout(500);
  out.unknown = await pg.p.evaluate(()=> document.body.innerText);
  out.writes = (await pg.writes()).filter(w=> w.col === 'pos_test_inventory').length;
  out.errs = pg.errs; await pg.close(); console.log(JSON.stringify(out)); process.exit(0);
})().catch(e=>{ console.error(e); process.exit(1); });`;
const tmp = path.join(require('os').tmpdir(), 'rcvh-' + Date.now() + '.js'); fs.writeFileSync(tmp, RUN);
let out; try{ out = JSON.parse(execFileSync(process.execPath, [tmp], { cwd: ROOT, encoding:'utf8', timeout: 180000 }).trim().split('\n').pop()); } finally { try{ fs.unlinkSync(tmp); }catch(e){} }
ok(/تم تحقيق التارجت/.test(out.target) && out.celebrate === true, 'التارجت اتحقق: الكارت والاحتفال بيظهروا');
ok(!out.errsTarget.length, 'سلبي: مفيش ReferenceError لما التارجت يتحقق (كان بيوقّع باقي التحديث): ' + out.errsTarget.join(' | '));
ok(!/طرحة شيفون\n902/.test(out.mid), 'والنت واقع: الصنف متضافش من غير تأكيد السيرفر');
ok(/النت بطيء — الكود 902 متضافش/.test(out.afterTimeout), 'بعد 8 ثواني: رسالة واضحة بدل انتظار للأبد');
ok(/طرحة شيفون/.test(out.afterBack) && /تأكيد 1 حركة/.test(out.afterBack), 'النت رجع: نفس الشاشة بتكمل عادي (مش محتاجة قفل وفتح)');
ok(/مفيش صنف بالكود ده: 999999/.test(out.unknown), 'سلبي: كود مش موجود = رسالته العادية (مش رسالة النت)');
ok(out.writes === 0, 'سلبي: مفيش أي تعديل مخزون قبل التأكيد');
const src = fs.readFileSync(path.join(ROOT, 'sales', 'sales-receive.js'), 'utf8');
ok(/addCode\(c, true\)\.then\(function\(\)\{ S\.busy = false; \}, function\(\)\{ S\.busy = false; \}\)/.test(src), 'السكان بالكاميرا بيرجع يشتغل حتى لو البحث فشل');
ok(!out.errs.length, 'مفيش أخطاء JS: ' + out.errs.join(' | '));
console.log(`\n${fail ? '❌' : '✅'} sales receive hang v2: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
