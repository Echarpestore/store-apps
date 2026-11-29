#!/usr/bin/env node
// v21 — 💾 Office التقارير: الأيام اللي فاتت بتتعرض فورًا من نسخة الجهاز وبتتراجع مع السيرفر في الخلفية (الدقة زي ما هي)
'use strict';
const fs = require('fs'), path = require('path'); const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0; const ok = (c, m)=>{ if(c){ pass++; console.log('  ✅ ' + m); } else { fail++; console.log('  ❌ ' + m); } };
const RUN = `
const { open, NOW } = require(${JSON.stringify(path.join(ROOT,'tests','_helpers','office2-page.js'))});
const H = 3600000, D = 86400000;
const sale = (id, ms, total, extra)=> Object.assign({ id, branch:'echarpe El Rehab', invoiceNo:id, createdAtMs:ms, total, payments:{ cash: total }, items:[{ name:'طرحة', barcode:'1', qty:1, price: total }], employeeName:'سارة' }, extra||{});
const data = { pos_test_sales:[ sale('Y1', NOW - 1*D, 1000), sale('Y2', NOW - 1*D + H, 500), sale('Z1', NOW - 2*D, 300), sale('W3', NOW - 3*D, 100), sale('W4', NOW - 4*D, 100), sale('W5', NOW - 5*D, 100), sale('W6', NOW - 6*D, 100), sale('T1', NOW - H, 200) ], pos_test_settings:[ { id:'office_gate', hash:null }, { id:'day_cfg', startHour:6 } ] };
async function run(mode){
  // نسخة الجهاز ناقصها فاتورة Y2 (اتعملت من جهاز تاني بعد آخر مرة Office اتفتح) — السيرفر عنده الكل وبيرد بعد 700ms
  const pre = "window.__mode=" + JSON.stringify(mode) + "; window.__srv=0; window.__o2Get=function(name, rows, opt){ if(name!=='pos_test_sales') return null;"
    + " if(opt && opt.source==='cache') return { rows: rows.filter(function(r){ return r.id!=='Y2'; }), fromCache:true };"
    + " window.__srv++; if(window.__mode==='offline') return { rows: rows.filter(function(r){ return r.id!=='Y2'; }), fromCache:true, delay:100 };"
    + " return { rows: rows, delay:700 }; };";
  const pg = await open({ data, pre }); const out = {};
  await pg.go('reports', null, 300);
  await pg.call(()=> O2.reports.perQuick ? O2.reports.perQuick('7') : (O2.reports.quick && O2.reports.quick('7')), 250);
  out.fast = await pg.text(); out.fastHint = await pg.p.evaluate(()=> !!document.getElementById('repVerify'));
  await pg.p.waitForTimeout(1400);
  out.after = await pg.text(); out.afterHint = await pg.p.evaluate(()=> !!document.getElementById('repVerify'));
  out.state = await pg.p.evaluate(()=> O2.u.daysState()); out.errs = pg.errs; await pg.close(); return out;
}
(async()=>{ const online = await run('online'); const offline = await run('offline'); console.log(JSON.stringify({ online, offline })); })().catch(e=>{ console.error(e); process.exit(1); });`;
const tmp = path.join(require('os').tmpdir(), 'o2-fast-' + Date.now() + '.js'); fs.writeFileSync(tmp, RUN);
let out; try{ out = JSON.parse(execFileSync(process.execPath, [tmp], { cwd: ROOT, encoding:'utf8', timeout: 180000 }).trim().split('\n').pop()); } finally { try{ fs.unlinkSync(tmp); }catch(e){} }
const a = out.online, b = out.offline;
ok(/1,900/.test(a.fast) && a.fastHint, 'الأرقام بتظهر فورًا من نسخة الجهاز (1,900 من غير فاتورة Y2) ومعاها «بيراجع مع السيرفر»');
ok(/2,400/.test(a.after) && !/1,900/.test(a.after) && !a.afterHint, 'بعد مراجعة السيرفر الرقم بيتصحّح لوحده (2,400) والتنبيه بيختفي');
ok(a.state.verifying === 0 && a.state.unverified === 0, 'سلبي: مفيش يوم فاضل «مش متراجع» بعد ما السيرفر رد');
ok(/1,900/.test(b.after) && /من النسخة اللي على الجهاز \(مفيش اتصال بالسيرفر\)/.test(b.after) && b.state.unverified >= 1, 'سلبي: من غير نت الأرقام بتفضل ومعاها تحذير صريح إنها ممكن تكون ناقصة');
ok(!a.errs.length && !b.errs.length, 'مفيش أخطاء JS: ' + a.errs.concat(b.errs).join(' | '));
const src = fs.readFileSync(path.join(ROOT, 'office2', 'office2.js'), 'utf8');
ok(/opt && opt\.fast && dayKey !== bizKey\(Date\.now\(\)\)/.test(src), 'سلبي: النهاردة دايمًا من السيرفر (مش من النسخة)');
ok(/u\.loadDay\(key\)\.then|u\.loadDay\(key\)\.catch/.test(fs.readFileSync(path.join(ROOT, 'office2', 'm-cctv.js'), 'utf8')), 'سلبي: استلام الأيام والكاميرات لسه من السيرفر مباشرة (فلوس)');
console.log(`\n${fail ? '❌' : '✅'} office2 fast days v21: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
