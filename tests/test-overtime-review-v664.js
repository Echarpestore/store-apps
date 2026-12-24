#!/usr/bin/env node
// v664 — ⏱️ الأوفرتايم: المطلوب 8 ساعات (إلا «ساعات الشيفت») + جدول مراجعة يبيّن ليه الأوفرتايم طلع كده
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0; const ok = (c, m)=>{ if(c){ pass++; console.log('  ✅ ' + m); } else { fail++; console.log('  ❌ ' + m); } };
const TB = require(path.join(ROOT, 'sales', 'time-bank.js'));
const { open } = require('./_helpers/sales-page.js');
ok(TB.requiredFor(600) === 480 && TB.requiredFor(540) === 480, 'معاد مكتوب 9 أو 10 ساعات من غير «ساعات الشيفت» → المطلوب 8');
ok(TB.requiredFor(480, 9) === 540 && TB.requiredFor(600, 9) === 540, 'سلبي: اللي ليه شيفت 9 ساعات → المطلوب 9 زي ما هو');
ok(TB.requiredFor(360) === 360 && TB.requiredFor(480, null) === 480, 'سلبي: معاد أقصر من 8 زي ما هو');
ok(TB.requiredFor(0) === 480, 'موظف معاده مش مكتوب → 8 ساعات (كان 8:15)');
const H = 3600000, D = 86400000, BR = 'echarpe El Rehab', M = 60000, now = Date.UTC(2026, 11, 5, 14), day = d=> Date.UTC(2026, 10, d);
const emps = [ { id:'e1', name:'سارة', scheduledStartTime:'12:00', shift:'evening' }, { id:'e2', name:'هاجر', shift:'morning' }, { id:'e3', name:'روان', shift:'morning', shiftHours:9 }, { id:'e4', name:'دينا', shift:'morning' } ]
  .map(e=> Object.assign({ baseSalary:4800, branch:BR, active:true, approved:true, dayOff:5, hireDate:'2026-01-01' }, e));
const sh = []; const add = (e, d, inMin, dur, x)=>{ const c = day(d) + (inMin-120)*M; sh.push(Object.assign({ id:'s'+e+d, employeeId:e, branch:BR, clockInTs:c, clockOutTs:c+dur*M, shiftMinutes:dur, lateMinutes:0 }, x||{})); };
for(let d = 1; d <= 30; d++){ if(new Date(day(d)).getUTCDay() === 5) continue;
  add('e1', d, 720, 540, { scheduledStartTime:'12:00', scheduledEndTime:'22:00', attendanceShiftKey:'evening' });
  add('e2', d, 612, 468, { lateMinutes:12, scheduledStartTime:'10:00', scheduledEndTime:'18:00', attendanceShiftKey:'morning' });
  add('e3', d, 600, 540, { scheduledStartTime:'10:00', scheduledEndTime:'19:00', attendanceShiftKey:'morning' });
  add('e4', d, 600, 480, Object.assign({ scheduledStartTime:'10:00', scheduledEndTime:'18:00', attendanceShiftKey:'morning' }, d < 4 ? { forgotClockOut:true, bankAutoEnd:true } : {})); }
const data = { sales_employees: emps, sales_shifts: sh, sales_settings:[{ id:BR, commissionPerPoint:2 }],
  sales_salary_payments:[ { id:'e1_2026-11', employeeId:'e1', periodLabel:'2026-11', branch:BR, amount:3800, paidAt:now-H, payrollAudit:{ overtimePay:0, timeCreditDeduction:500 } } ] };
(async()=>{
  const pg = await open({ data, branch:BR, admin:true, now });
  const t = await pg.p.evaluate(()=>{ const s = document.getElementById('salaryPeriodSelect'); s.value = '2026-11'; s.dispatchEvent(new Event('change', { bubbles:true })); const b = document.getElementById('otReviewBox'); b.open = true;
    const o = {}; b.querySelectorAll('details > div[onclick]').forEach(x=>{ o[x.querySelector('b').textContent] = x.innerText || x.textContent; });
    if(!Object.keys(o).length) [...b.children].forEach(x=>{ if(x.getAttribute('onclick')) o[x.querySelector('b').textContent] = x.innerText; }); return o; });
  const w = (await pg.writes()).filter(x=> /salary|shifts/.test(x.col));
  ok(/أوفرتايم 26 س = 520\.00/.test(t['سارة']), '9 ساعات على معاد 12←22 = ساعة أوفرتايم كل يوم (كان «ناقص ساعة»)');
  ok(/فرق مستحق له: 1,020\.00/.test(t['سارة']), 'مرتب اتصرف بالحساب القديم → الفرق المستحق بيبان (520 + 500 خصم غلط)');
  ok(/مفيش أوفرتايم/.test(t['هاجر']) && /تأخير جوه السماح/.test(t['هاجر']) && !/فرق مستحق/.test(t['هاجر']), 'سلبي: متأخرة 12 د كل يوم → مفيش أوفرتايم، والسبب مكتوب');
  ok(/مفيش أوفرتايم/.test(t['روان']) && /ناقص 0 د/.test(t['روان']), 'سلبي: شيفت 9 ساعات واشتغلت 9 → مفيش أوفرتايم ولا نقص');
  ok(/3 شيفت نسي فيه الانصراف/.test(t['دينا']), 'الشيفتات المنسية بتبان بالعدد');
  ok(w.length === 0, 'سلبي: المراجعة عرض بس — مفيش أي كتابة');
  ok(!pg.errs.length, 'مفيش أخطاء JS ' + pg.errs.join('|'));
  ['office2/payroll.js','Office/office.js','office2/office2.js'].forEach(f=> ok(/TimeBank\.requiredFor\(/.test(fs.readFileSync(path.join(ROOT, f), 'utf8')), f + ' بنفس القاعدة'));
  await pg.close(); console.log(`\n${fail ? '❌' : '✅'} overtime review v664: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e=>{ console.error(e); process.exit(1); });
