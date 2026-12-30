// 🛡️ تجربة الطرحة على آيفون — حمايات أبل (Guideline 1.2): فلتر محتوى، بلاغ، شروط، واتساب للشكاوى.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

function load(file, extraStubs) {
  class FakeHttpsError extends Error { constructor(c, m) { super(m); this.code = c; } }
  const stubs = Object.assign({
    'firebase-functions/v2/https': { onCall: (o, fn) => fn || o, HttpsError: FakeHttpsError },
    'firebase-functions/params': { defineSecret: (n) => ({ value: () => 'STUB_' + n }) },
    'firebase-admin/firestore': { getFirestore: () => ({}), FieldValue: { serverTimestamp: () => 0 } }
  }, extraStubs || {});
  const module = { exports: {} };
  const sandbox = {
    require: (id) => { if (stubs[id]) return stubs[id]; throw new Error('unexpected require ' + id); },
    module, exports: module.exports, console, Object, Array, Math, Number, String, JSON, Date, Set, RegExp, Error,
    Intl, encodeURIComponent, fetch: () => { throw new Error('no-net-in-test'); }
  };
  vm.createContext(sandbox);
  vm.runInContext(read(file), sandbox, { filename: file });
  return module.exports;
}

// ---- ١) فلتر المحتوى في hijabTryOn ----
const H = load('functions/hijabTryOn.js');
assert(H.SAFETY_SETTINGS.length === 4 && H.SAFETY_SETTINGS.every((s) => s.threshold === 'BLOCK_LOW_AND_ABOVE'), 'فلاتر Gemini الأربعة على أشد درجة');
assert(/safetySettings:\s*SAFETY_SETTINGS/.test(read('functions/hijabTryOn.js')), 'الفلاتر بتتبعت مع كل طلب لـGemini');
assert(H.isBlockedResponse({ promptFeedback: { blockReason: 'SAFETY' } }), 'طلب محجوب بيتعرف');
assert(H.isBlockedResponse({ candidates: [{ finishReason: 'IMAGE_SAFETY' }] }), 'صورة محجوبة بتتعرف');
assert(!H.isBlockedResponse({ candidates: [{ finishReason: 'STOP' }] }), '🔴 رد عادي مش محجوب');
let threw = '';
try { H.extractImageFromResponse({ candidates: [{ finishReason: 'SAFETY', content: { parts: [{ inlineData: { data: 'x' } }] } }] }); }
catch (e) { threw = e.message; }
assertEq(threw, 'BLOCKED_SAFETY', '🔴 رد محجوب مابيطلّعش صورة حتى لو فيه بيانات');
assertEq(H.mapError(new Error('BLOCKED_SAFETY')), H.BLOCKED_ERR, 'العميلة بتعرف إن الصورة مش مناسبة');
assertEq(H.mapError(new Error('GEMINI_HTTP_500')), H.FRIENDLY_ERR, 'باقي الأخطاء نفس الرسالة الودّية');

// ---- ٢) دالة البلاغ ----
const T = load('functions/tryonReport.js');
assert(T.cleanReport({ reason: 'hack' }) === null, '🔴 سبب مش من القايمة = مرفوض');
const r = T.cleanReport({ reason: 'inappropriate', brand: 'glow', note: 'x'.repeat(500), phone: '01012345678', platform: 'ios' });
assert(r.brand === 'glow' && r.note.length === 300 && r.phone === '01012345678' && r.platform === 'ios', 'البلاغ بيتنضّف ويتقص');
assert(T.cleanReport({ reason: 'other', phone: '<b>' }).phone === '', '🔴 رقم فيه رموز بيتشال');
assert(!/image|b64|base64/i.test(read('functions/tryonReport.js').replace(/\/\*[\s\S]*?\*\//g, '')), 'البلاغ مابيخزّنش الصورة');
assert(/exports\.tryonReport\s*=\s*require\("\.\/tryonReport"\)\.tryonReport/.test(read('functions/index.js')), 'tryonReport مربوطة في index.js');

// ---- ٣) صفحة التجربة: بلاغ + شروط + واتساب ----
const P = read('tryon/photo.html');
assert(/id="reportBtn"/.test(P) && /id="reportMenuBtn"/.test(P), 'زرار «إبلاغ» على الصورة وفي «المزيد»');
assert(/httpsCallable\("tryonReport"\)/.test(P), 'البلاغ بيوصل السيرفر');
assert(/\$\("resultImg"\)\.removeAttribute\("src"\); show\("stPick"\)/.test(P), 'الصورة بتختفي فورًا بعد البلاغ');
assert(/legal\/terms\.html/.test(P) && /wa\.me\/201148664485/.test(P), 'شروط الاستخدام وواتساب الشكاوى على شاشة التجربة');

// ---- ٤) الشروط + نسخة الموبايل ----
const L = read('legal/terms.html');
assert(/مفيش تسامح/.test(L) && /٢٤ ساعة/.test(L) && /01148664485/.test(L), 'الشروط: صفر تسامح · مراجعة خلال ٢٤ ساعة · واتساب');
const C = read('mobile-native/src/consent.mjs');
assert(/native_ai_consent_v2/.test(C) && /data-agree/.test(C) && /data-accept disabled/.test(C), 'الموافقة على الشروط إجبارية قبل أول تجربة (v2)');
const N = read('mobile-native/src/native.mjs');
assert(/const noTryOn = config\.noTryOn === true;/.test(N), 'التجربة راجعة على آيفون (وتتقفل بإعداد لو احتجنا)');
assert(/wa\.me\/201148664485/.test(N), 'زرار الشكاوى واتساب في حساب العميلة');
