#!/usr/bin/env node
// 25-12 — 🛟 «مش بيفتح»: Firebase على الموبايل بيستنى apis.google.com قبل الدخول المحفوظ — بمكتبة الدخول الحقيقية
'use strict';
const fs = require('fs'), path = require('path'); const { chromium } = require('playwright'); const ROOT = path.join(__dirname, '..'), V = path.join(ROOT, 'mobile-native/vendor/firebase');
let pass = 0, fail = 0; const ok = (c, m)=>{ if(c){ pass++; console.log('  ✅ ' + m); } else { fail++; console.log('  ❌ ' + m); } };
const APPS = ['Office/index.html','Office/old.html','sales/index.html','pos/index.html','feedback/index.html','loyalty/index.html','glow/index.html']; const guard = "throw new Error('popup sign-in off')";
APPS.forEach(f=>{ const s = fs.readFileSync(path.join(ROOT, f), 'utf8'), g = s.indexOf(guard), fb = s.search(/gstatic\.com\/firebasejs/); ok(g > 0 && (fb < 0 || g < fb), f + ': الحماية موجودة وقبل Firebase'); ok(!/signInWithPopup|signInWithRedirect|GoogleAuthProvider/.test(s), f + ': سلبي — مفيش دخول بجوجل بيتعطّل'); });
(async()=>{
  const stub = fs.readFileSync(path.join(ROOT, 'sales/index.html'), 'utf8').match(/<script>\/\* 🛟 25-12[\s\S]*?<\/script>/)[0]; const b = await chromium.launch();
  for(const on of [false, true]){ const cx = await b.newContext({ userAgent:'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36' }); const p = await cx.newPage(); let asked = 0;
    await cx.route('**/*', r=>{ const u = new URL(r.request().url()); if(u.host === 'app.test') return u.pathname === '/' ? r.fulfill({ contentType:'text/html', body:(on ? stub : '') + '<script src="/firebase-app-compat.js"></script><script src="/firebase-auth-compat.js"></script><script>firebase.initializeApp({apiKey:"k",authDomain:"x.firebaseapp.com",projectId:"x"});firebase.auth().onAuthStateChanged(function(){window.__ok=1});</script>' }) : r.fulfill({ path: path.join(V, path.basename(u.pathname)), contentType:'text/javascript' }); if(/apis\.google/.test(u.host)) asked++; });
    await p.goto('https://app.test/'); await p.waitForTimeout(3000); const done = await p.evaluate(()=> !!window.__ok); ok(on ? done && !asked : !done && asked > 0, on ? 'بالحماية: الدخول بيرد فورًا حتى وجوجل واقف' : 'من غيرها: بيقف فعلًا (التجربة بتكشف العطل)'); await cx.close(); }
  await b.close(); console.log(`\n${fail ? '❌' : '✅'} auth no google wait: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e=>{ console.error(e); process.exit(1); });
