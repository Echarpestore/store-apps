#!/usr/bin/env node
// v666 — 🔔 اللي نسي الانصراف بيطلعله تنبيه بعد تسجيل الحضور اللي بعده (من الواجهة الحقيقية: كود + كاميرا)
'use strict';
const { open } = require('./_helpers/sales-page.js');
let pass = 0, fail = 0; const ok = (c, m)=>{ if(c){ pass++; console.log('  ✅ ' + m); } else { fail++; console.log('  ❌ ' + m); } };
const H = 3600000, D = 86400000, BR = 'echarpe El Rehab', now = Date.UTC(2026, 11, 23, 8, 0);
const emps = ['سارة محمد','هاجر','روان','دينا','مي'].map((n, i)=>({ id:'e'+i, name:n, pin:'1234', branch:BR, baseSalary:4800, shift:'morning', active:true, approved:true, hireDate:'2026-01-01' }));
const S = (id, e, d, x)=> Object.assign({ id, employeeId:e, branch:BR, clockInTs: now-d*D, clockOutTs: now-d*D+8*H, shiftMinutes:480, lateMinutes:0, forgotClockOut:false }, x||{});
const F = { forgotClockOut:true, bankAutoEnd:true };
const sh = [ S('a1','e0',1,F), S('b1','e1',1), S('c2','e2',2,F), S('c1','e2',1), S('d1','e3',1,Object.assign({ voided:true }, F)), S('d2','e3',2),
  S('m1','e4',1,{ clockOutTs:null, scheduledStartTime:'10:00', scheduledEndTime:'18:00', attendanceShiftKey:'morning' }) ];
const pre = `window.FaceDetector = class{ async detect(){ return [{ boundingBox:{ x:80, y:60, width:160, height:160 } }]; } };
  Object.defineProperty(navigator, 'mediaDevices', { value:{ getUserMedia: async()=>{ const c = document.createElement('canvas'); c.width = 320; c.height = 240; const g = c.getContext('2d'); setInterval(()=>{ g.fillStyle = '#c96'; g.fillRect(0, 0, 320, 240); }, 50); return c.captureStream(20); } } });`;
(async()=>{
  const pg = await open({ data:{ sales_employees:emps, sales_shifts:sh, sales_settings:[{ id:BR, commissionPerPoint:2 }] }, branch:BR, now, pre, wait:4500 }); const p = pg.p;
  const clockIn = async id=>{ await p.evaluate(id=> document.querySelector(`.attCard[data-act="in"][data-id="${id}"]`).click(), id); await p.waitForTimeout(200);
    for(const k of '1234') await p.evaluate(k=> document.querySelector(`#attPinKeypadArea button[data-k="${k}"]`).click(), k);
    await p.waitForFunction(id=> Object.values(window.__FS.data.sales_shifts).some(s=> s.employeeId===id && s.clockInTs >= Date.now()-60000), id, { timeout:9000 }).catch(()=>{}); await p.waitForTimeout(1300);
    return p.evaluate(id=>({ in: Object.values(window.__FS.data.sales_shifts).some(s=> s.employeeId===id && s.clockInTs >= Date.now()-60000), t: (document.getElementById('forgotOutNotice')||{ innerText:'' }).innerText }), id); };
  ok(!(await p.evaluate(()=> !!document.getElementById('forgotOutNotice'))), 'سلبي: مفيش تنبيه قبل تسجيل الحضور');
  let r = await clockIn('e0'); console.log('   ', JSON.stringify(r)); ok(r.in, 'الحضور اتسجّل عادي'); ok(/سارة/.test(r.t) && /الثلاثاء/.test(r.t) && /انصراف/.test(r.t), 'نسيت امبارح → التنبيه ظهر باسمها ويوم النسيان');
  ok(!/جنيه|خصم|رصيد|أوفرتايم|مرتب/.test(r.t), 'سلبي: مفيش كلام فلوس أو رصيد'); await p.screenshot({ path:'/tmp/forgot.png' });
  await p.evaluate(()=> document.querySelector('#forgotOutNotice button').click()); ok(!(await p.evaluate(()=> !!document.getElementById('forgotOutNotice'))), 'الزرار بيقفله');
  r = await clockIn('e1'); ok(r.in && !r.t, 'سلبي: سجّلت انصراف امبارح → مفيش تنبيه');
  r = await clockIn('e2'); ok(r.in && !r.t, 'سلبي: نسيت من يومين وامبارح سجّلت → مفيش تنبيه');
  r = await clockIn('e3'); ok(r.in && !r.t, 'سلبي: الشيفت المنسي ملغي → مفيش تنبيه');
  r = await clockIn('e4'); ok(r.in && /مي/.test(r.t), 'شيفت امبارح لسه مفتوح → بيتقفل تلقائي، وبعد الحضور التنبيه بيظهر');
  ok(!pg.errs.length, 'مفيش أخطاء JS ' + pg.errs.join('|'));
  await pg.close(); console.log(`\n${fail ? '❌' : '✅'} forgot clock-out notice v666: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e=>{ console.error(e); process.exit(1); });
