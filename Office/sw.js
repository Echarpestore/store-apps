const CACHE_NAME = 'echarpe-office-v803';
/* 🛟 v801 (25-12 — «مش بيفتح»): الملفات اللي ليها رقم نسخة في مخزن لوحده **مبيتمسحش مع كل تحديث** — التحديث بينزّل اللي اتغيّر بس.
   كان كل تحديث بيمسح الـ25 ملف وينزّلهم من الأول، ولو واحد وقع في نت ضعيف Office بيقف على «بيفتح…». وكمان كان ممكن يحفظ رد غلط
   لمكتبة Firebase (رد «opaque» مبيبانش نجح ولا لأ) ويفضل يستخدمه. دلوقتي: محاولات بمهلة، ومبيتحفظش غير رد مؤكد إنه نجح. */
const FILES = 'echarpe-office-files-1';
const VERSIONED = /[?&]v=\d|gstatic\.com\/firebasejs\/\d/;
const sleep = (ms)=> new Promise((r)=> setTimeout(r, ms));
function timed(req, ms, opt){ const c = new AbortController(); const t = setTimeout(()=> c.abort(), ms); return fetch(req, Object.assign({ signal: c.signal }, opt)).finally(()=> clearTimeout(t)); }
async function getFile(url){
  const c = await caches.open(FILES); const hit = await c.match(url); if(hit) return hit;
  let last = null;
  for(let i = 0; i < 3; i++){
    try{ const res = await timed(url, 15000 + i*10000, { mode:'cors', credentials:'omit' }); if(res.ok){ c.put(url, res.clone()).catch(()=>{}); return res; } last = res; }catch(e){ last = null; }
    await sleep(400*(i+1));
  }
  return last || Response.error();
}
async function trim(){ // من كل ملف آخر نسختين بس
  const c = await caches.open(FILES), by = {}; (await c.keys()).forEach((r)=>{ const u = new URL(r.url), v = Number(u.searchParams.get('v')) || 0; (by[u.origin + u.pathname] = by[u.origin + u.pathname] || []).push([v, r]); });
  await Promise.all(Object.keys(by).flatMap((k)=> by[k].sort((a,b)=> b[0]-a[0]).slice(2).map((x)=> c.delete(x[1]))));
}
self.addEventListener('install', (e)=>{ self.skipWaiting();
  // تجهيز ملفات النسخة الجديدة من دلوقتي — من غير ما نوقف حاجة لو النت وقع
  e.waitUntil(timed('./', 12000, { cache:'no-store' }).then((r)=> r.ok ? r.text() : '').then((h)=> Promise.all([...h.matchAll(/(?:src|href)="([^"]+)"/g)].map((m)=> new URL(m[1], self.registration.scope).href).filter((u)=> VERSIONED.test(u)).map((u)=> getFile(u).catch(()=>{})))).catch(()=>{}));
});
self.addEventListener('activate', (e)=>{
  e.waitUntil(caches.keys().then((names)=> Promise.all(names.filter((n)=> n !== CACHE_NAME && n !== FILES && n.indexOf('echarpe-office') === 0).map((n)=> caches.delete(n)))).then(trim).catch(()=>{}).then(()=> self.clients.claim()));
});
self.addEventListener('fetch', (e)=>{
  if(e.request.method !== 'GET') return;
  if(VERSIONED.test(e.request.url)){ e.respondWith(getFile(e.request.url)); return; }
  if(e.request.mode === 'navigate'){ // الصفحة نفسها: من النت، ولو اتأخر 5 ثواني من نسخة الجهاز
    e.respondWith((async ()=>{ const c = await caches.open(CACHE_NAME); const net = fetch(e.request.url, { cache:'no-cache', credentials:'same-origin' }).then((r)=>{ if(r.ok) c.put('./', r.clone()).catch(()=>{}); return r; }); const old = await c.match('./'); if(!old) return net; net.catch(()=>{}); return Promise.race([net, sleep(5000).then(()=> old)]).catch(()=> old); })());
    return;
  }
  if(new URL(e.request.url).origin !== self.location.origin) return;      // Firestore وغيره: المتصفح يتعامل معاه لوحده
  e.respondWith(
    fetch(e.request).then((res)=>{ if(res.ok){ const copy = res.clone(); caches.open(CACHE_NAME).then((c)=> c.put(e.request, copy)).catch(()=>{}); } return res; }).catch(()=> caches.match(e.request).then((r)=> r || Response.error()))
  );
});
// ⚠️ كان فيه **مستمعين `notificationclick`** في الملف ده: القديم ده
//    (بيرمي `data.url` ويفتح './' دايمًا) والجديد تحت. المتصفح بينادي
//    **الاتنين**، والقديم كان بيسبق فبيبلع اللينك. اتشال — المستمع
//    الوحيد دلوقتي هو اللي تحت اللي بيحترم `data.url`.

// ============ 🔔 استقبال إشعارات Push (حتى والتطبيق مقفول) ============
// نفس نمط تطبيق العميلة بالظبط — الحدث 'push' الخام، مش firebase-messaging-sw.
// كده مش محتاجين ملف SW تاني ولا تحميل SDK جوه الـSW.
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) {}
  const n = data.notification || data || {};
  const title = n.title || 'echarpe office';
  const body  = n.body  || 'فيه جديد محتاج منك';
  event.waitUntil(
    self.registration.showNotification(title, {
      body: body,
      icon: 'icon.png',
      badge: 'icon.png',
      dir: 'rtl',
      lang: 'ar',
      vibrate: [200, 80, 200],
      requireInteraction: true,          // 🔔 يفضل ظاهر لحد ما المالك يشوفه
      data: { url: (data.data && data.data.url) || './' },
      tag: (data.data && data.data.tag) || 'office-general',
      renotify: true                     // رسالة تانية من نفس العميلة ترن تاني
    })
  );
});

// الضغط على الإشعار بيفتح التطبيق (أو بيرجّعه لو مفتوح)
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || './';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) { if ('focus' in c) return c.focus(); }
      if (self.clients.openWindow) return self.clients.openWindow(url);
    })
  );
});
