// ✂️ مونتاج الفيديو v2 — قص البداية/النهاية + من غير صوت + صورة الغلاف من فورم الرفع (Sales)، والمشغّلات بتعرض المقطع بس
// سلوكي: منطق القص بيتشغّل فعلًا · ربط الفورم والمشغّل متأكد منه بالنص (والسلوك متشاف في متصفح حقيقي).
'use strict';
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const V = require(path.join(root, 'pos', 'video-shop-core.js'));

/* ---------- ١) المقطع ---------- */
assertEq(V.defaultTrim(40), { a: 0, b: 40, len: 40 }, 'فيديو قصير: المقطع الافتراضي = كله');
assertEq(V.defaultTrim(95), { a: 0, b: 60, len: 60 }, 'فيديو طويل: المقطع الافتراضي = أول دقيقة');
assertEq(V.normTrim(12.34, 31.26, 40), { a: 12.3, b: 31.3, len: 19 }, 'القيم بتتقرّب لعُشر ثانية');
assertEq(V.normTrim(-4, 99, 40), { a: 0, b: 40, len: 40 }, 'قيم برّه الفيديو بتتقص لحدوده (سلبي)');
assertEq(V.normTrim(30, 10, 40), { a: 0, b: 10, len: 10 }, 'بداية بعد النهاية = بترجع للأول (سلبي)');
assertEq(V.normTrim(5, 0, 40).b, 40, 'نهاية صفر = آخر الفيديو (سلبي)');
assertEq(V.trimError(V.normTrim(0, 40, 40), 40), '', 'مقطع ٤٠ ثانية = تمام');
assert(/قصير/.test(V.trimError(V.normTrim(10, 12, 40), 40)), 'أقل من ٥ ثواني = مرفوض (سلبي)');
assert(/أطول من دقيقة/.test(V.trimError(V.normTrim(0, 90, 95), 95)), 'أكتر من دقيقة = مرفوض (سلبي)');
assertEq(V.trimError(V.normTrim(0, 60, 95), 95), '', 'دقيقة بالظبط من فيديو طويل = تمام');
assertEq(V.trimError(V.normTrim(0, 3, 3), 3), '', 'فيديو أصله ٣ ثواني مبيتحاسبش على الحد الأدنى للقص');
assertEq(V.trimError(null, 40), '', 'من غير قص = مفيش خطأ');

/* ---------- ٢) الحفظ والقراية ---------- */
assertEq(V.trimToSave(V.defaultTrim(40), 40), null, 'المقطع = الفيديو كله → مبنكتبش حاجة');
assertEq(V.trimToSave(V.normTrim(3, 20, 40), 40), { a: 3, b: 20 }, 'مقطع مقصوص بيتحفظ {a,b}');
assertEq(V.trimToSave(V.normTrim(0, 30, 40), 40), { a: 0, b: 30 }, 'قص النهاية بس بيتحفظ');
assertEq(V.trimToSave(null, 40), null, 'من غير قص = null (سلبي)');
assertEq(V.trimOf({ trim: { a: 3, b: 20 } }), { a: 3, b: 20 }, 'المشغّل بيقرا المقطع');
[{}, { trim: null }, { trim: 'x' }, { trim: { a: 20, b: 3 } }, { trim: { a: -1, b: 9 } }, { trim: { a: 'q', b: 9 } }, { trim: { a: 5, b: 5.4 } }, null].forEach((v, i) => assertEq(V.trimOf(v), null, 'مقطع بايظ/ناقص = الفيديو كله #' + i + ' (سلبي)'));
const T = { a: 3, b: 20 };
assertEq([V.clampTime(10, T), V.clampTime(19.9, T), V.clampTime(3, T)], [null, null, null], 'جوّه المقطع = سيبيه يكمّل');
assertEq([V.clampTime(20, T), V.clampTime(25, T), V.clampTime(0, T)], [3, 3, 3], 'وصل آخر المقطع أو قبله = ارجعي لأوله (بيلف)');
assertEq(V.clampTime(99, null), null, 'فيديو من غير قص = مفيش تدخل (سلبي)');
assert(V.inTrim(10, T) && !V.inTrim(25, T) && !V.inTrim(1, T) && V.inTrim(99, null), 'لحظة المنتج جوّه/برّه المقطع');
assert(V.MAX_SOURCE >= 120 && V.MAX_CLIP === 60 && V.MIN_CLIP === 5, 'الحدود: مصدر لحد ٣ دقايق · مقطع ٥–٦٠ ثانية');

/* ---------- ٣) فورم الموظفة ---------- */
const SAL = read('sales/sales-stories.js'), SI = read('sales/index.html');
assert(/id="vtStrip"/.test(SAL) && /id="vtHa"/.test(SAL) && /id="vtHb"/.test(SAL) && /id="vtPlay"/.test(SAL) && /id="vtCover"/.test(SAL) && /id="vtMute"/.test(SAL), 'المونتاج: شريط مشاهد بمقبضين · جرّبي · الغلاف · من غير صوت');
assert(/\+ frame\n\s+\+ vtHtml\(\)/.test(SAL) && /vtBind\(\);/.test(SAL), 'المونتاج تحت الفيديو على طول ومربوط');
assert(/strip\.addEventListener\('pointermove', function\(e\)\{ if\(drag\) move\(drag, timeAt\(e\.clientX\)\); \}\);/.test(SAL) && !/function move\([^)]*\)\{[^}]*renderVideo/.test(SAL), 'السحب بيحدّث من غير إعادة رسم الشاشة');
assert(/var VT_N = 10;/.test(SAL) && /list\[i\] = c\.toDataURL\('image\/jpeg', 0\.6\)/.test(SAL) && /V\.frames\.url === V\.url && \(V\.frames\.done \|\| V\.frames\.busy\)/.test(SAL), 'الشريط فيه ١٠ مشاهد من الفيديو وبتتعمل مرة واحدة');
assert(/V\.frames = null;\n/.test(SAL), 'فيديو جديد = مشاهد جديدة (سلبي)');
assert(/dir="ltr"/.test(SAL.slice(SAL.indexOf('id="vtStrip"') - 80, SAL.indexOf('id="vtStrip"') + 80)), 'الوقت في الشريط من الشمال لليمين حتى في الواجهة العربي');
assert(/if\(which === 'a'\) a = Math\.min\(Math\.max\(0, val\), b - 1\); else b = Math\.max\(Math\.min\(D\(\), val\), a \+ 1\);/.test(SAL), 'البداية والنهاية ميعدّوش بعض (سلبي)');
assert(/pv\.currentTime >= t\.b\)\{ pv\.pause\(\); try\{ pv\.currentTime = t\.a;/.test(SAL), 'المعاينة بتقف عند آخر المقطع');
assert(/var maxSrc = VS\(\) \? VS\(\)\.MAX_SOURCE : MAXS \+ 15;/.test(SAL) && !/d > MAXS \+ 15\)\{ toast\('الفيديو أطول من دقيقة — قصّريه الأول'/.test(SAL), 'فيديو أطول من دقيقة بيتقبل (بيتقص هنا) — بدل ما كان بيترفض');
assert(/if\(trimErr\)\{ toast\(trimErr, true\); return; \}/.test(SAL) && /!V\.trim && V\.dur > VS\(\)\.MAX_CLIP \+ 0\.5/.test(SAL), 'مفيش نشر بمقطع غلط أو فيديو طويل من غير قص (سلبي)');
assert(/trim: \(VS\(\) && V\.trim\) \? VS\(\)\.trimToSave\(V\.trim, V\.dur\) : null, muted: !!V\.mute,/.test(SAL), 'النشر بيكتب trim و muted');
assert(/V\.trim = null; V\.mute = false; V\.pos = 0;( V\.frames = null;)?\n/.test(SAL) && /V\.pos = 0; V\.trim = null; V\.mute = false; \}/.test(SAL), 'فيديو جديد = مونتاج جديد (مفيش قص بيتسرّب) (سلبي)');
assert(/vs\.inTrim\(it\.t, V\.trim\) \? '' : ' ✂️'/.test(SAL), 'منتج لحظته برّه المقطع بيتعلّم للموظفة');
assert(/video-shop-core\.js\?v=([2-9]|\d\d)/.test(SI) && /sales-stories\.js\?v=([7-9]|\d\d)/.test(SI), 'Sales بيحمّل النسخ الجديدة');

/* ---------- ٤) المشغّلات ---------- */
const APP = read('pos/stories-app.js'), O2 = read('office2/stories.js');
assert(/trimOf\(vv\)/.test(APP) && /clampTime\(vd\.currentTime, tr\)/.test(APP) && /vd\.addEventListener\('loadedmetadata', function\(\)\{ try\{ vd\.currentTime = tr\.a;/.test(APP), 'تطبيق العميلات: بيبدأ من أول المقطع وبيلف جوّاه');
assert(/if\(tr && !vd\._trim\)\{\s*vd\._trim = tr;/.test(APP), 'المستمع بيتركّب مرة واحدة لكل فيديو (سلبي)');
assert(/vd\.muted = RV\.muted \|\| \(vv && vv\.muted === true\)/.test(APP) && /vd\.muted = RV\.muted \|\| !!\(cur && cur\.muted === true\)/.test(APP), '«من غير صوت» بيفضل صامت حتى لو العميلة داست زرار الصوت (سلبي)');
assert(/'#t=' \+ Number\(v\.trim\.a\) \+ ',' \+ Number\(v\.trim\.b\)/.test(O2) && /v\.muted === true \? 'muted '/.test(O2), 'Office: المعاينة بنفس المقطع ومن غير صوت');
['loyalty/index.html', 'glow/index.html'].forEach(f => assert(/video-shop-core\.js\?v=([2-9]|\d\d)/.test(read(f)) && /stories-app\.js\?v=([8-9]|\d\d)/.test(read(f)), f + ': النسخ الجديدة'));
