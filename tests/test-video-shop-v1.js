// 🎬🛍️ البيع من الفيديو v1 — منتجات بلحظاتها وألوانها (Sales) + شرايط المنتجات وطلب الشات (تطبيق العميلات) + ردود سريعة في الشات
// سلوكي: منطق video-shop-core و chatQuick بيتشغّلوا فعلًا · ربط العارض والفورم متأكد منه بالنص.
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const V = require(path.join(root, 'pos', 'video-shop-core.js'));

/* ---------- ١) الألوان واللحظات ---------- */
assertEq(V.cleanColors('زيتي، موكا , كحلي؛ زيتي\n'), ['زيتي', 'موكا', 'كحلي'], 'الألوان بتتفصل بأي فاصلة ومن غير تكرار');
assertEq(V.cleanColors(['  بيج  ', '', null, '<b>أسود</b>']), ['بيج', 'bأسود/b'], 'الألوان بتتنضف من المسافات والرموز (سلبي)');
assertEq(V.cleanColors(''), [], 'من غير ألوان = فاضي (سلبي)');
assertEq(V.cleanColors(Array.from({ length: 30 }, (_, i) => 'لون' + i)).length, V.MAX_COLORS, 'حد أقصى للألوان');
assertEq([V.fmtTime(7), V.fmtTime(75), V.fmtTime(-3), V.fmtTime('x')], ['0:07', '1:15', '0:00', '0:00'], 'شكل اللحظة');

/* ---------- ٢) الموظفة بتضيف منتج عند لحظة ---------- */
const P = { name: 'قطن طيب', price: 299 };
assertEq(V.makeItem({ barcode: ' 832 ', colors: 'زيتي، موكا', t: 21.6 }, P, 40).item, { t: 22, barcode: '832', name: 'قطن طيب', price: 299, colors: ['زيتي', 'موكا'] }, 'منتج عند اللحظة بكوده وألوانه (الاسم والسعر من المخزون)');
assertEq(V.makeItem({ barcode: '832', t: 99 }, P, 40).item.t, 40, 'لحظة بعد آخر الفيديو بتتقص (سلبي)');
assertEq(V.makeItem({ barcode: '832', t: -5 }, P, 40).item.t, 0, 'لحظة سالبة = ٠ (سلبي)');
assert(V.makeItem({ barcode: '', t: 3 }, P, 40).error, 'من غير كود = خطأ (سلبي)');
assert(V.makeItem({ barcode: '999', t: 3 }, false, 40).error && V.makeItem({ barcode: '999', t: 3 }, null, 40).error, 'كود مش في المخزون = خطأ (سلبي)');
let L = [];
L = V.addItem(L, V.makeItem({ barcode: '832', t: 22, colors: 'زيتي' }, P, 40).item, '187').list;
L = V.addItem(L, V.makeItem({ barcode: '749', t: 9 }, { name: 'جل سادة', price: 99 }, 40).item, '187').list;
assertEq(L.map(x => x.barcode), ['749', '832'], 'القايمة مترتبة باللحظة');
const upd = V.addItem(L, V.makeItem({ barcode: '832', t: 30, colors: 'موكا' }, P, 40).item, '187');
assertEq([upd.list.length, upd.list[1].t, upd.list[1].colors], [2, 30, ['موكا']], 'نفس الكود تاني بيتحدّث مكانه مش بيتكرر');
assert(V.addItem(L, V.makeItem({ barcode: '187', t: 5 }, { name: 'بندانة', price: 45 }, 40).item, '187').error, 'المنتج الأساسي مبيتضافش تاني كمنتج إضافي (سلبي)');
let full = []; for (let i = 0; i < V.MAX_ITEMS; i++) full = V.addItem(full, { t: i, barcode: 'c' + i, name: 'n', price: 1, colors: [] }).list;
assert(V.addItem(full, { t: 1, barcode: 'zz', name: 'n', price: 1, colors: [] }).error && full.length === V.MAX_ITEMS, 'حد أقصى للمنتجات في الفيديو (سلبي)');
assert(V.addItem(L, null).error, 'منتج ناقص = خطأ (سلبي)');

/* ---------- ٣) اللي العميلة بتشوفه ---------- */
const VID = { id: 'v1', title: 'عروض الجمعة', barcode: '187', productName: 'بندانة', price: 45, colors: ['أسود', 'بيج'], thumb: 'data:image/jpeg;base64,xx', videoUrl: 'https://x/v.mp4',
  items: [{ t: 22, barcode: '832', name: 'قطن طيب', price: 299, colors: ['زيتي', 'موكا'] }, { t: 9, barcode: '749', name: 'جل سادة', price: 99, colors: [] }, null, { t: 1 }] };
const IT = V.itemsOf(VID);
assertEq(IT.map(x => x.t + ':' + x.barcode), ['0:187', '9:749', '22:832'], 'الأساسي الأول وبعده الباقي باللحظات · العناصر البايظة بتترمي');
assertEq([V.activeIndex(IT, 0), V.activeIndex(IT, 8.5), V.activeIndex(IT, 9), V.activeIndex(IT, 21), V.activeIndex(IT, 35)], [0, 0, 1, 1, 2], 'المنتج اللي على الشاشة = آخر لحظة عدّت');
assertEq(V.activeIndex([], 5), -1, 'من غير منتجات = −١ (سلبي)');
assert(V.isShoppable(VID), 'فيديو بمنتجات = بمنتجات');
assert(!V.isShoppable({ barcode: '1', productName: 'x', price: 5 }), 'فيديو قديم بمنتج واحد من غير ألوان = زي زمان (سلبي)');
assert(V.isShoppable({ barcode: '1', productName: 'x', colors: ['بيج'] }), 'منتج واحد بألوان = بمنتجات');
assert(!V.isShoppable({}) && !V.isShoppable(null), 'فيديو من غير منتج = لأ (سلبي)');

/* ---------- ٤) رسالة الطلب ---------- */
const ok = V.orderText(IT[2], { color: 'زيتي', qty: 2, way: 'delivery' }, VID.title);
assert(/طلب من الفيديو «عروض الجمعة»/.test(ok.text) && /قطن طيب \(كود 832\)/.test(ok.text) && /اللون: زيتي/.test(ok.text) && /العدد: 2/.test(ok.text) && /299 ج\.م × 2 = 598 ج\.م/.test(ok.text) && /توصيل للبيت/.test(ok.text), 'الرسالة فيها القطعة والكود واللون والعدد والإجمالي وطريقة الاستلام');
assert(ok.text.length <= 500, 'الرسالة جوّه حد الشات');
assert(!/اللون/.test(V.orderText(IT[1], { qty: 1, way: 'pickup' }).text) && /استلام من الفرع/.test(V.orderText(IT[1], { qty: 1, way: 'pickup' }).text), 'منتج من غير ألوان: من غير سطر لون');
assertEq(V.orderText(IT[2], { qty: 1, way: 'pickup' }).error, 'اختاري اللون', 'منتج بألوان من غير اختيار = مش بيتبعت (سلبي)');
assertEq(V.orderText(IT[2], { color: 'فوشيا', qty: 1, way: 'pickup' }).error, 'اختاري اللون', 'لون مش من ألوان المنتج = مرفوض (سلبي)');
assert(V.orderText(IT[1], { qty: 0, way: 'pickup' }).error && V.orderText(IT[1], { qty: 99, way: 'pickup' }).error, 'عدد برّه الحدود = مرفوض (سلبي)');
assert(V.orderText(IT[1], { qty: 1, way: 'drone' }).error && V.orderText(IT[1], { qty: 1 }).error, 'من غير طريقة استلام = مرفوض (سلبي)');
assert(V.orderText(null, { qty: 1, way: 'pickup' }).error, 'من غير منتج = مرفوض (سلبي)');

/* ---------- ٥) العارض في تطبيق العميلات (الربط — السلوك نفسه متشاف في متصفح حقيقي على مقاس الموبايل) ---------- */
const SRC = read('pos/stories-app.js');
assert(/function rvItems\(v\)\{[^}]*isShoppable\(v\)[^}]*openChat/.test(SRC), 'الشرايط بتظهر للفيديو اللي بمنتجات بس، ولما الشات موجود');
assert(/rv-sl' \+ \(chips \? ' shop' : ''\)/.test(SRC) && /addEventListener\('timeupdate'/.test(SRC) && /activeIndex\(list, vd\.currentTime\)/.test(SRC), 'الشريط بتاع اللحظة الحالية بينوّر مع تشغيل الفيديو');
assert(/if\(chips\)\{ btn = [^;]*pickVideoItem\(' \+ i \+ ',-1\)/.test(SRC), 'الزرار الأساسي بيطلب المنتج اللي على الشاشة');
assert(/function voSend\(\)\{[\s\S]{0,400}orderText\(it, VO\.sel, v\.title\); if\(r\.error\) return;/.test(SRC), 'مفيش إرسال من غير اختيارات كاملة (سلبي)');
assert(/voClose\(\); closeVideo\(\);\s*try\{\s*window\.openChat\(\);/.test(SRC) && /inp\.value = r\.text/.test(SRC) && /window\.chatSend\(\)/.test(SRC) && /window\.chatImgData = v\.thumb/.test(SRC), 'الطلب بيتبعت في الشات بصورة الفيديو');
assert(/function closeVideo\(\)\{[\s\S]{0,120}voClose\(\)/.test(SRC), 'قفل الفيديو بيقفل ورقة الطلب');
assert(/pickVideoItem: pickVideoItem, voSet: voSet, voClose: voClose, voSend: voSend/.test(SRC), 'الدوال متعرّضة للأزرار');
// الفيديو القديم (منتج واحد من غير ألوان) لسه بزرار «اشتريها»/«اسألي» زي ما هو
assert(/StoriesApp\.buyVideo\(' \+ i \+ '\)/.test(SRC) && /StoriesApp\.askVideo\(' \+ i \+ '\)/.test(SRC), 'الفيديو القديم بأزراره زي ما هو (سلبي)');

/* ---------- ٦) Sales: فورم الموظفة ---------- */
const SAL = read('sales/sales-stories.js'), SI = read('sales/index.html');
assert(SI.indexOf('pos/video-shop-core.js?v=') > 0 && SI.indexOf('pos/video-shop-core.js?v=') < SI.indexOf('sales-stories.js?v='), 'Sales بيحمّل منطق الفيديو قبل الستوري');
assert(/id="vdColors"/.test(SAL) && /id="vdXBc"/.test(SAL) && /id="vdXColors"/.test(SAL) && /id="vdXAdd"/.test(SAL), 'الفورم فيه ألوان المنتج الأساسي + كود وألوان المنتج الإضافي + زرار الإضافة');
assert(/makeItem\(\{ barcode: V\.add\.barcode, colors: V\.add\.colors, t: V\.pos \}, V\.add\.product \|\| null, V\.dur\)/.test(SAL), 'اللحظة = مكان الفيديو وقت الدوسة · الاسم والسعر من المخزون');
assert(/addItem\(V\.items, made\.item, V\.d\.barcode\)/.test(SAL), 'الإضافة بتعدّي على قواعد القايمة');
assert(/pv\.addEventListener\('timeupdate'/.test(SAL) && /V\.pos = pv\.currentTime/.test(SAL) && /pv\.currentTime = Math\.min\(seekTo/.test(SAL), 'مكان الفيديو بيتحفظ وبيرجع بعد أي تحديث للشاشة');
assert(/colors: VS\(\) \? VS\(\)\.cleanColors\(d\.colors\) : \[\], items: \(V\.items \|\| \[\]\)\.slice\(0,/.test(SAL), 'النشر بيكتب colors و items على مستند الفيديو');
assert(/V\.d = \{ barcode:'', title:'', qty:1, sell:true, colors:'' \}; V\.product = null; V\.items = \[\];/.test(SAL), 'بعد النشر الفورم بيتصفّر (منتجات فيديو ما تتسرّبش للي بعده) (سلبي)');
assert(/V\.dur = 0; V\.items = \[\]; V\.pos = 0; (V\.trim = null; V\.mute = false; )?camOn\(\)/.test(SAL), '«صوّري تاني» بيمسح اللحظات القديمة (سلبي)');

/* ---------- ٧) التطبيقين: التحميل + ردود سريعة في الشات ---------- */
['loyalty/index.html', 'glow/index.html'].forEach(f => {
  const h = read(f);
  assert(h.indexOf('pos/video-shop-core.js?v=') > 0 && h.indexOf('pos/video-shop-core.js?v=') < h.search(/pos\/stories-app\.js\?v=([7-9]|\d\d)/), f + ': منطق الفيديو قبل العارض (v7+)');
  assert((h.match(/onclick="chatQuick\(this\)"/g) || []).length === 5 && /id="chQuick"/.test(h), f + ': ٥ ردود سريعة فوق خانة الكتابة');
  const a = h.indexOf('function chatQuick(btn){'), src = h.slice(a, h.indexOf('window.chatQuick = chatQuick;', a));
  assert(a > 0, f + ': chatQuick موجودة');
  const run = (cur, label) => { let sent = 0; const inp = { value: cur, focus() {} }; new Function('$', 'chatSend', src + '; chatQuick(arguments[2]);')(() => inp, () => { sent++; }, label === null ? null : { textContent: label }); return [inp.value, sent]; };
  assertEq(run('', '📦 فين طلبي؟'), ['📦 فين طلبي؟', 1], f + ': خانة فاضية = بيتبعت على طول');
  assertEq(run('عندي سؤال', '📦 فين طلبي؟'), ['عندي سؤال — 📦 فين طلبي؟', 0], f + ': فيه كلام مكتوب = بيتضاف من غير إرسال (سلبي)');
  assertEq(run('', '   '), ['', 0], f + ': زرار فاضي = مفيش حاجة (سلبي)');
  assertEq(run('', null), ['', 0], f + ': من غير زرار = مفيش حاجة (سلبي)');
});
assert(+read('loyalty/sw.js').match(/loyalty-shell-v(\d+)/)[1] >= 781 && +read('glow/sw.js').match(/glow-loyalty-v(\d+)/)[1] >= 96 && +read('sales/sw.js').match(/store-apps-shell-v(\d+)/)[1] >= 670, 'الكاش اترفع في التطبيقات التلاتة');
