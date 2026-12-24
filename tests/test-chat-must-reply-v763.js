#!/usr/bin/env node
// v763 — 💬 رسالة العميلة: شريط «لازم ترد» ثابت في المبيعات وOffice لحد الرد + إشعار Office من السيرفر
'use strict';
const path = require('path'), Module = require('module'); const ROOT = path.join(__dirname, '..');
const sales = require('./_helpers/sales-page.js'), office = require('./_helpers/office2-page.js');
let pass = 0, fail = 0; const ok = (c, m)=>{ if(c){ pass++; console.log('  ✅ ' + m); } else { fail++; console.log('  ❌ ' + m); } };
const now = Date.UTC(2026, 11, 24, 14), M = 60000, BR = 'echarpe El Rehab';
const conv = (id, name, x)=> Object.assign({ id, phone:id, name, branch:BR, brand:'echarpe', lastAt: now - 12*M, lastText:'عايزة الطرحة البيج', lastFrom:'cust', unreadStaff:1 }, x||{});
const chats = [ conv('01000000001','سارة'), conv('01000000002','ندى', { unreadStaff:0, lastFrom:'staff' }), conv('01000000003','هبة', { branch:'echarpe Madinaty' }), conv('01000000004','منى', { unreadStaff:0, lastAt: now - 5*24*60*M }), conv('01000000005','رنا', { blocked:true }) ];
const bar = p=> p.evaluate(()=>{ const b = document.getElementById('ccAlertBar'); return b && b.classList.contains('on') ? b.innerText.replace(/\s+/g, ' ') : ''; });
(async()=>{
  const pg = await sales.open({ data:{ sales_employees:[{ id:'e1', name:'مي', branch:BR, active:true, approved:true }], customer_chat:chats, sales_settings:[{ id:BR }] }, branch:BR, now, wait:5000 }); const p = pg.p;
  let t = await bar(p); console.log('   ', t); ok(/سارة/.test(t) && /لازم ترد/.test(t) && /من 12 دقيقة/.test(t) && /البيج/.test(t), 'المبيعات: الشريط ظاهر بالاسم ومدة الانتظار والرسالة');
  ok(!/عملاء مستنيين/.test(t), 'سلبي: اللي اترد عليها / فرع تاني / قديمة / محظورة مش محسوبين'); await p.screenshot({ path:'/tmp/s1.png' });
  const top = await p.evaluate(()=>({ pad: parseFloat(getComputedStyle(document.body).paddingTop), h: document.getElementById('ccAlertBar').offsetHeight })); ok(top.pad >= top.h && top.h > 0, 'الشريط بينزّل الصفحة ومش بيغطي أولها');
  await p.click('#ccAlertMute'); t = await bar(p); ok(/لازم ترد/.test(t) && /الصوت مقفول/.test(t), 'كتم الصوت: الشريط فاضل ظاهر');
  await p.click('#ccAlertBar .t'); await p.waitForTimeout(900); ok(await p.evaluate(()=> document.getElementById('c2Th').textContent.includes('سارة')), 'الضغط بيفتح محادثتها'); await p.screenshot({ path:'/tmp/s2.png' });
  ok(await p.evaluate(()=> window.__FS.data.customer_chat['01000000001'].unreadStaff) === 0 && !(await bar(p)), 'وهي مفتوحة قدامه الشريط مستخبي');
  await p.evaluate(()=> window.ccBack()); await p.waitForTimeout(300); t = await bar(p); ok(/سارة/.test(t), 'قفلها من غير رد → الشريط رجع (كان بيختفي)');
  await p.evaluate(()=> window.fsChatApi.patchConv('customer_chat', '01000000001', { lastFrom:'staff', lastText:'أهلاً', lastAt: Date.now(), unreadStaff:0 })); await p.waitForTimeout(400); ok(!(await bar(p)), 'بعد الرد الشريط بيختفي');
  await p.evaluate(()=> window.fsChatApi.patchConv('customer_chat', '01000000001', { lastFrom:'cust', lastText:'شكرا', lastAt: Date.now(), unreadStaff:1 })); await p.waitForTimeout(400); ok(/شكرا/.test(await bar(p)), 'رسالة جديدة بعد الرد → بيظهر تاني');
  await p.evaluate(()=>{ window.ccOpenPanel(); window.ccOpenConv('01000000001'); }); await p.waitForTimeout(700); await p.click('#c2Th .c2-strip button'); await p.waitForTimeout(400); await p.evaluate(()=>{ window.ccBack(); window.ccBack(); }); await p.waitForTimeout(300);
  ok(!(await bar(p)) && await p.evaluate(()=> document.body.style.paddingTop === '' && parseFloat(getComputedStyle(document.body).paddingTop)) < 40, '«مش محتاجة رد» بيشيله والصفحة بترجع مكانها'); ok(!pg.errs.length, 'مفيش أخطاء JS ' + pg.errs.join('|')); await pg.close();

  const o = await office.open({ now, data:{ customer_chat:chats } }); ok(await o.p.evaluate(()=> window.CC_BAR_PERSIST === true && !!window.db), 'Office: الشات بيبدأ بعد البوابة');
  for(const f of ['chat-core.js','chat-time.js','chat-alert.js','chat-ui2.js','chat-staff-ui.js']) await o.p.addScriptTag({ path: path.join(ROOT, 'pos', f) }); await o.p.waitForTimeout(1500);
  t = await bar(o.p); console.log('   ', t); ok(/2 عملاء مستنيين رد/.test(t), 'Office: كل الفروع في الشريط'); await o.p.screenshot({ path:'/tmp/o1.png' });
  await o.p.evaluate(()=> window.ccOpenPanel()); await o.p.waitForTimeout(300); ok(/سارة/.test(await o.p.innerText('#ccList')) && /هبة/.test(await o.p.innerText('#ccList')), 'Office: قايمة المحادثات بتفتح'); await o.p.evaluate(()=> window.ccBack());
  ok(/إشعارات الموبايل/.test(await o.go('more')), 'Office: زرار تفعيل الإشعارات في «الكل»'); ok(!o.errs.length, 'Office: مفيش أخطاء JS ' + o.errs.join('|')); await o.close();

  // السيرفر: بمكتبات وهمية
  process.env.NODE_ENV = 'test'; const sent = []; let doc = { name:'سارة', branch:BR }, list = [{ token:'a' }, { token:'a' }, { token:'b' }];
  const db = { collection: c=>({ doc: ()=>({ get: async()=> c === 'customer_chat' ? { exists:!!doc, data:()=> doc } : { exists:true, data:()=>({ list }) } }) }) };
  const orig = Module._load; Module._load = function(n){ if(n === 'firebase-functions/v2/firestore') return { onDocumentCreated:(d, f)=>{ f.path = d; return f; } }; if(n === 'firebase-admin/firestore') return { getFirestore:()=> db }; if(n === 'firebase-admin/messaging') return { getMessaging:()=>({ sendEachForMulticast: async m=>{ sent.push(m); return { successCount:1, responses:[] }; } }) }; return orig.apply(this, arguments); };
  const F = require(path.join(ROOT, 'functions', 'chatPush.js')); Module._load = orig; const ev = d=> F.onCustomerChatMessage({ params:{ phone:'0100' }, data:{ data:()=> d } });
  await ev({ from:'cust', text:'السلام عليكم' }); ok(sent.length === 1 && sent[0].tokens.length === 2 && /سارة · echarpe El Rehab/.test(sent[0].notification.title) && sent[0].data.tag === 'chat-0100', 'السيرفر: رسالة عميلة → إشعار لكل أجهزة Office من غير تكرار');
  await ev({ from:'staff', text:'x' }); await ev({ from:'auto', text:'x' }); doc = { blocked:true }; await ev({ from:'cust', text:'x' }); ok(sent.length === 1, 'سلبي: رد الموظف / الرد الآلي / المحظورة → مفيش إشعار');
  doc = null; await ev({ from:'cust', img:'data:' }); ok(sent.length === 2 && /0100/.test(sent[1].notification.title) && /صورة/.test(sent[1].notification.body), 'صورة من غير كلام → «📷 صورة»');
  console.log(`\n${fail ? '❌' : '✅'} chat must reply v763: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e=>{ console.error(e); process.exit(1); });
