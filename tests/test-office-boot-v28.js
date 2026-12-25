#!/usr/bin/env node
// v28 — 🛟 فتح Office: مبيقفش على «بيفتح…» — Service Worker حقيقي + سيرفر بيوقّع ملفات
'use strict';
const http = require('http'), fs = require('fs'), path = require('path'); const { chromium } = require('playwright'); const { htmlFor, baseData, NOW } = require('./_helpers/office2-page.js'); const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0; const ok = (c, m)=>{ if(c){ pass++; console.log('  ✅ ' + m); } else { fail++; console.log('  ❌ ' + m); } };
const stub = [...htmlFor(baseData(), NOW).matchAll(/<script>([\s\S]*?)<\/script>/g)].map(x=> x[1]).find(x=> /window\.firebase = \{/.test(x));
let hits = {}, failN = {}, dead = false, hang = false, ver = '', held = [];
const srv = http.createServer((q, r)=>{ const u = q.url.split('?')[0]; hits[u] = (hits[u]||0) + 1; if(dead){ q.socket.destroy(); return; } if(hang && u !== '/Office/sw.js'){ held.push(q.socket); return; } if(failN[u] > 0){ failN[u]--; r.writeHead(503); return r.end('x'); }
  if(u === '/fb.js'){ r.writeHead(200, { 'content-type':'text/javascript' }); return r.end(stub); }
  let f = path.join(ROOT, u === '/Office/' ? 'Office/index.html' : u); if(!fs.existsSync(f)){ r.writeHead(404); return r.end(); }
  let b = fs.readFileSync(f); if(u === '/Office/') b = String(b).replace(/<script src="https:\/\/www\.gstatic\.com[^>]*><\/script>\n?/g, '').replace(/<link href="https:\/\/fonts[^>]*>/, '').replace('<script src="../sales/time-bank.js', '<script src="../fb.js?v=1"></script>\n<script src="../sales/time-bank.js').replace(/office2\.js\?v=\d+/, m=> ver ? 'office2.js?v=' + ver : m);
  r.writeHead(200, { 'content-type': /\.js$/.test(u) ? 'text/javascript' : /\.css$/.test(u) ? 'text/css' : 'text/html; charset=utf-8' }); r.end(b); });
(async()=>{
  await new Promise(r=> srv.listen(0, r)); const base = 'http://localhost:' + srv.address().port + '/Office/'; const b = await chromium.launch(); const cx = await b.newContext({ viewport:{ width:390, height:844 } }); const p = await cx.newPage();
  const opened = (ms)=> p.waitForFunction(()=> document.getElementById('app') && document.getElementById('app').style.display === '' , null, { timeout: ms||8000 }).then(()=> true, ()=> false);
  await p.goto(base); ok(await opened(), 'أول فتحة (من غير Service Worker)'); await p.evaluate(()=> navigator.serviceWorker.ready); await p.waitForTimeout(1500);
  hits = {}; await p.reload(); ok(await opened(), 'الفتحة التانية'); ok(!hits['/office2/office2.js'] && !hits['/fb.js'], 'الملفات من الجهاز — مش بتتحمّل تاني');
  ver = '9999'; hits = {}; failN = { '/office2/office2.js':2 }; await p.reload(); ok(await opened(), 'نسخة جديدة والملف وقع مرتين → حاول تاني لوحده وفتح'); ok(hits['/office2/office2.js'] === 3 && !hits['/office2/m-cash.js'], 'التحديث بينزّل الملف اللي اتغيّر بس (3 محاولات)');
  hang = true; const t = Date.now(); await p.goto(base, { waitUntil:'commit' }).catch(()=>{}); ok(await opened(12000), 'السيرفر مبيردّش → بيفتح من نسخة الجهاز في ' + Math.round((Date.now()-t)/1000) + ' ثواني'); hang = false; held.forEach(x=> x.destroy());
  dead = true; await p.goto(base).catch(()=>{}); ok(await opened(9000), 'النت مقطوع → بيفتح من نسخة الجهاز'); dead = false;
  // ملف واقع خالص: رسالة وزرار، مش سكوت
  ver = '10000'; failN = { '/office2/office2.js':999 }; await p.goto(base, { waitUntil:'commit' }); await p.waitForSelector('#bootBtn', { timeout:30000 }).catch(()=>{}); const tx = await p.evaluate(()=> (document.getElementById('gateWait')||{ innerText:'' }).innerText); console.log('    ', tx.replace(/\n+/g, ' | ')); ok(/office2\.js/.test(tx) && /جرّب تاني/.test(tx), 'ملف واقع نهائي → بيقول إيه اللي ناقص ومعاه زرار'); await p.screenshot({ path:'/tmp/boot.png' });
  failN = {}; await p.click('#bootBtn'); ok(await opened(12000), 'الزرار بيصلّحها ويفتح'); ok(await p.evaluate(async()=> !(await caches.keys()).some(k=> /echarpe-office-v(?!803)/.test(k))), 'مفيش مخازن قديمة سايبة');
  const st = await p.evaluate(async()=>{ const c = await caches.open('other-app'); await c.put('/x', new Response('1')); return true; }); await p.evaluate(()=> window.o2BootRetry()); await p.waitForTimeout(1500); ok(await p.evaluate(()=> caches.has('other-app')), 'سلبي: مبيمسحش مخازن باقي البرامج');
  await b.close(); srv.close(); srv.closeAllConnections && srv.closeAllConnections(); console.log(`\n${fail ? '❌' : '✅'} office boot v28: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e=>{ console.error(e); process.exit(1); });
