#!/usr/bin/env node
// v792 — 🎨 شكل الشات الجديد (Office + المبيعات): شريط على اللي مستني رد، بحث، مسودات، إرسال، أمان
'use strict';
const fs = require('fs'), path = require('path'); const ROOT = path.join(__dirname, '..'); const { open } = require('./_helpers/sales-page.js');
let pass = 0, fail = 0; const ok = (c, m)=>{ if(c){ pass++; console.log('  ✅ ' + m); } else { fail++; console.log('  ❌ ' + m); } };
const now = Date.UTC(2026, 11, 24, 16), M = 60000, BR = 'echarpe El Rehab';
const px = (c)=> 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="360"><rect width="300" height="360" fill="${c}"/></svg>`);
const C = (id, name, min, x)=> Object.assign({ id, phone:id, name, branch:BR, brand:'echarpe', lastAt: now - min*M, lastText:'أيوة متاحة 🤍', lastFrom:'staff', unreadStaff:0 }, x||{});
const chats = [ C('01000000001','سارة أحمد', 12, { lastFrom:'cust', unreadStaff:2, lastText:'عايزة الطرحة البيج متاحة؟', funnelStage:'cart', funnelProductName:'طرحة شيفون بيج' }), C('01000000002','ندى محمود', 95, { lastFrom:'cust', unreadStaff:1, lastText:'السلام عليكم' }), C('01000000003','هبة علي', 200), C('01000000004','Mariam Adel', 1500, { funnelStage:'order' }),
  C('01000000005','منى', 30, { branch:'echarpe Madinaty', lastFrom:'cust', unreadStaff:1 }), C('01000000006','<img src=x onerror=window.__xss=1>', 400), C("bad');alert(1)//", 'خبيث', 5) ];
const ms = [ { from:'cust', text:'السلام عليكم', atMs: now - 1500*M }, { from:'auto', text:'أهلاً بيكي، بنرد من 10 الصبح', atMs: now - 1499*M }, { from:'staff', by:'مي', text:'وعليكم السلام، اتفضلي 🤍', atMs: now - 40*M }, { from:'staff', by:'مي', img:px('#c9ac86'), productName:'طرحة شيفون بيج', productPrice:250, barcode:'111', tryon:true, atMs: now - 39*M }, { from:'cust', text:'حلوة أوي', atMs: now - 13*M }, { from:'cust', text:'عايزة الطرحة البيج متاحة؟', atMs: now - 12*M } ].map((m, i)=> Object.assign({ id:'m' + i }, m));
const data = { sales_employees:[{ id:'e1', name:'مي', branch:BR, active:true, approved:true }], customer_chat:chats, 'customer_chat/01000000001/messages':ms, 'customer_chat/01000000002/messages':[{ id:'x', from:'cust', text:'<img src=x onerror=window.__xss=1>', atMs: now - 95*M }], sales_settings:[{ id:BR }] };
(async()=>{
  for(const [vw, vh, tag] of [[390, 844, 'm'], [1280, 800, 'd']]){
    const pg = await open({ data, branch:BR, now, wait:4500, viewport:{ width:vw, height:vh } }); const p = pg.p; const W = ms=> p.waitForTimeout(ms || 350);
    await p.click('#ccFab'); await W(); await p.screenshot({ path:`/tmp/c-${tag}1.png` });
    if(tag === 'm'){
      const L = await p.evaluate(()=> [...document.querySelectorAll('.c2-c')].map(x=>({ c: x.className, t: x.innerText.replace(/\s+/g, ' ') }))); console.log(L.slice(0, 3).map(x=> '    ' + x.c + ' | ' + x.t).join('\n'));
      ok(/ندى/.test(L[0].t) && /late/.test(L[0].c) && /مستنية رد/.test(L[0].t), 'اللي مستني من زمان الأول وبشريط أحمر ومدة الانتظار'); ok(/سارة/.test(L[1].t) && /\bwait\b/.test(L[1].c) && /من 12 دقيقة/.test(L[1].t), 'اللي بعت من قريب بشريط أصفر');
      ok(L.slice(2).every(x=> !/wait|late/.test(x.c)), 'سلبي: اللي اترد عليهم من غير شريط'); ok(!L.some(x=> /منى|خبيث/.test(x.t)), 'سلبي: فرع تاني والمعرّف الغلط مش ظاهرين');
      ok(await p.evaluate(()=>{ const r = document.querySelector('.c2-c.late'), s = getComputedStyle(r, '::before'); return s.width === '5px' && s.backgroundColor === 'rgb(198, 40, 40)'; }), 'الشريط مرسوم فعلًا');
      await p.fill('#c2Q', 'ساره'); ok(await p.evaluate(()=> document.querySelectorAll('.c2-c').length) === 1, 'البحث بالاسم (ساره = سارة)'); await p.fill('#c2Q', '٠٠٠٠٤'); ok(/Mariam/.test(await p.innerText('#ccList')), 'البحث بالرقم العربي'); await p.fill('#c2Q', '');
      await p.selectOption('.c2-br', ''); ok(/منى/.test(await p.innerText('#ccList')), 'كل الفروع بتظهر باقي الفروع'); await p.selectOption('.c2-br', BR);
    }
    await p.click('.c2-c:has-text("سارة")'); await W(600); await p.screenshot({ path:`/tmp/c-${tag}2.png` });
    const both = await p.evaluate(()=>({ l: !!document.getElementById('ccList').offsetParent, t: !!document.getElementById('ccThread').offsetParent })); 
    if(tag === 'd'){ ok(both.l && both.t, 'الكمبيوتر: القايمة والمحادثة جنب بعض'); ok(!pg.errs.length, 'مفيش أخطاء JS ' + pg.errs.join('|')); await pg.close(); continue; }
    ok(await p.evaluate(()=>{ const b = document.getElementById('ccThread'); return b.scrollHeight - b.scrollTop - b.clientHeight < 3 && b.scrollHeight > b.clientHeight; }), 'بتفتح على آخر رسالة حتى مع الصور');
    ok(!both.l && both.t, 'الموبايل: المحادثة لوحدها'); let t = await p.innerText('#ccWrap'); ok(/250 ج/.test(t) && /طرحة شيفون بيج/.test(t) && /مستنية رد/.test(t) && /رد تلقائي/.test(t), 'كارت المنتج + شريط الانتظار + الرد التلقائي');
    const g = await p.evaluate(()=>{ const f = s=>{ const r = document.querySelector(s).getBoundingClientRect(); return [r.left, r.right]; }; return { cu:f('.c2-msg.cu'), st:f('.c2-msg.st'), over: document.getElementById('ccWrap').scrollWidth > innerWidth, by: document.querySelectorAll('.c2-by').length }; }); ok(g.cu[1] > g.st[1] && g.st[0] < g.cu[0], 'العميلة يمين وإحنا شمال'); ok(!g.over && g.by === 1, 'مفيش خروج عن الشاشة، واسم الموظفة مرة واحدة لكل مجموعة');
    await p.click('.c2-msg img'); ok(await p.evaluate(()=> !!document.getElementById('c2Zoom')), 'الصورة بتكبر'); await p.click('#c2Zoom');
    await p.click('.c2-plus'); await W(200); ok(/صوّر منتج/.test(await p.innerText('#c2Att')), 'زرار + فيه الكاميرا والصور والطقم'); await p.screenshot({ path:'/tmp/c-m3.png' }); await p.click('.c2-t b >> nth=1').catch(()=>{}); await p.evaluate(()=> ccUI2.shut());
    await p.fill('#ccText', 'متاحة'); await p.click('.c2-ib.bk'); await W(); await p.click('.c2-c:has-text("ندى")'); await W(500); ok(await p.inputValue('#ccText') === '', 'سلبي: كلام مكتوب لعميلة مبيروحش لعميلة تانية'); ok(!(await p.evaluate(()=> window.__xss)), 'سلبي: اسم/رسالة فيها كود مبتتنفذش');
    await p.click('.c2-ib.bk'); await W(); await p.click('.c2-c:has-text("سارة")'); await W(500); ok(await p.inputValue('#ccText') === 'متاحة', 'الكلام المكتوب محفوظ لما ترجع لها'); await p.click('#ccSendBtn'); await W(600);
    const w = (await pg.writes()).find(x=> /messages/.test(x.col)); ok(w && (w.d || w.data || w.p || w.patch || {}).text !== undefined || /متاحة/.test(JSON.stringify(w || '')), 'الرد اتبعت'); ok(await p.inputValue('#ccText') === '' && /متاحة/.test(await p.innerText('.c2-msg.st >> nth=-1')), 'الخانة فضيت والرد ظهر'); ok(!/⏳/.test(await p.innerText('#c2Th')), 'شريط «مستنية رد» اختفى بعد الرد');
    await p.click('#c2Th [aria-label="خيارات"]'); await W(200); await p.click('#c2Block'); await W(200); ok(await p.evaluate(()=> window.__FS.data.customer_chat['01000000001'].blocked) !== true, 'سلبي: الحظر مبيحصلش من ضغطة واحدة'); await p.click('#c2Block'); await W(400); ok(await p.evaluate(()=> window.__FS.data.customer_chat['01000000001'].blocked) === true, 'ضغطتين → اتحظرت');
    ok(!pg.errs.length, 'مفيش أخطاء JS ' + pg.errs.join('|')); await pg.close();
  }
  const pos = fs.readFileSync(path.join(ROOT, 'pos', 'index.html'), 'utf8'); ok(!/chat-ui2/.test(pos), 'سلبي: الكاشير مبيحمّلش الشكل الجديد');
  console.log(`\n${fail ? '❌' : '✅'} chat ui2 v792: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e=>{ console.error(e); process.exit(1); });
