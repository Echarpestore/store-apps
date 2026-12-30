// مشغّل فرعي لـ test-growth-v1 (async والهارنس متزامن) · بيطبع JSON
// 🌱 «ادعي صاحبتك» + تذكير السلة + ♥ المفضلة (02-12-2026)
// سلوكي: المنطق الصافي (growthCore) + الدالة نفسها (friendRef.js) على Firestore وFCM وهميين + واجهات العميلة في VM.
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), Module = require('module');
const root = path.join(__dirname, '..', '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const RES = [];
const ok = (c, m) => RES.push([!!c, m]);
const eq = (a, b, m) => { const p = JSON.stringify(a) === JSON.stringify(b); RES.push([p, p ? m : m + ' — expected ' + JSON.stringify(b) + ' got ' + JSON.stringify(a)]); };
const G = require(path.join(root, 'functions', 'growthCore.js'));
const SN = require(path.join(root, 'functions', 'spendNotice.js'));
const bob = SN.brandOfBranch;

/* ---------- ١) الكود ---------- */
let seq = 0; const code = G.genFriendCode(n => (seq++ * 7) % n);
ok(/^[A-Z2-9]{6}$/.test(code) && !/[O0I1L]/.test(code), 'كود ٦ حروف من غير حروف بتتلخبط — ' + code);
eq(G.normCode(' ab-cd 23 '), 'ABCD23', 'الكود بيتنضّف (مسافات · شَرطة · حروف صغيرة)');
eq(G.normCode('ABCD0O'), '', 'حروف ممنوعة = مرفوض');
eq(G.normCode('ABC'), '', 'قصير = مرفوض');

/* ---------- ٢) الإعدادات ---------- */
eq(G.friendCfg({}, 'echarpe').on, false, 'من غير إعداد = مقفول');
eq(G.friendCfg({ welcome: { echarpe: { friendOn: true } } }, 'echarpe').on, false, 'مفعّل بس من غير نقط = مقفول');
const CFG = G.friendCfg({ welcome: { echarpe: { friendOn: true, friendPts: 30, friendNewPts: 20, friendMin: 300 } } }, 'echarpe');
eq(CFG, { on: true, unit: 'points', inviter: 30, friend: 20, days: 60, min: 300 }, 'الإعدادات بتتقري صح (نقط افتراضي · 60 يوم)');
eq(G.friendCfg({ welcome: { echarpe: { friendOn: true, friendUnit: 'credit', friendPts: 50, friendNewPts: 50, friendMin: 500, friendDays: 60 } } }, 'echarpe'),
  { on: true, unit: 'credit', inviter: 50, friend: 50, days: 60, min: 500 }, 'رصيد 50 ج.م للاتنين · 60 يوم · حد أدنى 500');
eq(G.friendCfg({ welcome: { echarpe: { friendOn: true, friendUnit: 'xx', friendPts: 5 } } }, 'echarpe').unit, 'points', 'نوع غريب = نقط');
/* ⌛ اللي بيتشال لما مدة الهدية تخلص */
eq(G.promoLeft(50, 0, 50), 50, 'ماصرفتش حاجة = تتشال الـ50');
eq(G.promoLeft(50, 30, 20), 20, 'صرفت 30 = يتشال 20 بس');
eq(G.promoLeft(50, 80, 0), 0, 'صرفتها كلها = مفيش حاجة تتشال');
eq(G.promoLeft(50, 0, 10), 10, 'عمر الرصيد ما ينزل تحت الصفر');
eq(G.promoLeft(50, 10, 300), 40, 'رصيد تاني بتاعها (مرتجع مثلًا) مايتلمسش');
eq(G.friendCfg({ welcome: { echarpe: { friendOn: true, friendPts: 30 } } }, 'glow').on, false, 'إعداد براند مايفتحش التاني');

/* ---------- ٣) التحقق من الدعوة ---------- */
const base = { cfg: CFG, brand: 'echarpe', claimantPhone: '0102', claimant: { name: 'سارة' }, referrerPhone: '0101', referrer: { name: 'منى' }, sales: [], recentByReferrer: 0, brandOfBranch: bob };
const C = o => G.claimCheck(Object.assign({}, base, o)).err || 'ok';
eq(C({}), 'ok', 'عميلة جديدة بكود صاحبتها = تمام');
eq(C({ referrerPhone: '0102' }), 'self', 'كودها هي = لأ');
eq(C({ claimant: { friendBy_echarpe: '0109' } }), 'already', 'استخدمت كود قبل كده = لأ');
eq(C({ sales: [{ total: 500, branch: 'echarpe El Rehab' }] }), 'not_new', 'اشترت من إيشارب قبل كده = لأ');
eq(C({ sales: [{ total: 500, branch: 'Glow' }] }), 'ok', 'اشترت من Glow بس = لسه جديدة على إيشارب');
eq(C({ sales: [{ total: 500, branch: 'echarpe El Rehab', isReversal: true }] }), 'ok', 'فاتورة عكس مش شراء');
eq(C({ referrer: null }), 'bad_code', 'صاحبة الكود مش موجودة = لأ');
eq(C({ referrer: { deleted: true } }), 'bad_code', 'صاحبة الكود مسحت حسابها = لأ');
eq(C({ recentByReferrer: G.REF_MAX_PER_30D }), 'limit', 'حد الدعوات في الشهر');
eq(C({ cfg: { on: false } }), 'off', 'مقفول من الكاشير = لأ');

/* ---------- ٤) المنح على أول فاتورة ---------- */
const NOW = Date.UTC(2026, 11, 2, 12, 0, 0);
const REF = { status: 'pending', brand: 'echarpe', at: NOW - 86400000 };
const SALE = { total: 450, branch: 'echarpe Madinaty', customerPhone: '0102' };
const GR = (r, s, c, n) => G.grantCheck(Object.assign({}, REF, r), Object.assign({}, SALE, s), c || CFG, n || NOW, bob).reason;
eq(GR({}, {}), 'ok', 'أول فاتورة ٤٥٠ ≥ ٣٠٠ = نقط');
eq(GR({}, { total: 200 }), 'below_min', 'أقل من الحد = لأ (والدعوة تفضل مستنية)');
eq(GR({}, { branch: 'Glow' }), 'not_purchase', 'فاتورة Glow مبتمنحش دعوة إيشارب');
eq(GR({}, { isReversal: true }), 'not_purchase', 'فاتورة عكس = لأ');
eq(GR({}, { total: 0 }), 'not_purchase', 'فاتورة صفر = لأ');
eq(GR({ status: 'done' }, {}), 'not_pending', 'اتمنحت قبل كده = لأ (مرة واحدة)');
eq(GR({ at: NOW - (G.REF_PENDING_DAYS + 1) * 86400000 }, {}), 'expired', 'بعد ٩٠ يوم الدعوة بتنتهي');

/* ---------- ٥) تذكير السلة ---------- */
const AT = (h, m) => Date.UTC(2026, 11, 2, h - 2, m || 0, 0);   // القاهرة = UTC+2 في ديسمبر
eq(G.cairoHour(AT(15)), 15, 'ساعة القاهرة');
const CH = { phone: '0102', name: 'سارة أحمد', brand: 'echarpe', funnelLastAction: 'cart', funnelAt: AT(12), funnelProductName: 'طرحة شيفون' };
const due = (o, t) => G.cartReminderDue(Object.assign({}, CH, o), t);
ok(due({}, AT(15)), 'سلة من ٣ ساعات والساعة ٣ العصر = تذكير');
ok(!due({}, AT(13)), 'قبل ساعتين = لسه');
ok(!due({ funnelAt: AT(12) }, AT(12) + 27 * 3600000), 'بعد يوم = خلاص');
ok(!due({ funnelLastAction: 'order' }, AT(15)), 'طلبت خلاص = لأ');
ok(!due({ funnelLastAction: 'cart_empty' }, AT(15)), 'فضّت السلة = لأ');
ok(due({ funnelLastAction: 'checkout' }, AT(15)), 'وقفت في إتمام الطلب = تذكير');
ok(!due({ cartPushAt: AT(15) - 86400000 }, AT(15)), 'اتبعتلها تذكير امبارح = لأ (مرة كل ٣ أيام)');
ok(!due({ lastAt: AT(13), lastFrom: 'staff' }, AT(15)), 'الفريق كلّمها بعد السلة = لأ');
ok(!due({ funnelAt: AT(20) }, AT(23)), 'الساعة ١١ بالليل = لأ (بعد ٩:٥٩)');
ok(!due({ funnelAt: AT(1) }, AT(8)), 'الساعة ٨ الصبح = لأ');
const tx = G.cartReminderText(CH);
ok(/سارة،/.test(tx.body) && /طرحة شيفون/.test(tx.body) && tx.link === './?go=cart', 'الإشعار باسمها الأول واسم القطعة ولينك السلة — ' + tx.body);

/* ---------- ٦) الدالة على Firestore وهمي ---------- */
function fakeDb(seed){
  const data = {}; Object.keys(seed).forEach(k => data[k] = JSON.parse(JSON.stringify(seed[k])));
  const inc = v => ({ __inc: v });
  const apply = (p, patch, merge) => {
    const cur = merge || data[p] ? Object.assign({}, data[p] || {}) : {};
    Object.keys(patch).forEach(k => { const v = patch[k]; if(v && v.__del){ delete cur[k]; return; } cur[k] = v && v.__inc != null ? (Number(cur[k]) || 0) + v.__inc : v; });
    data[p] = cur;
  };
  const snap = (p) => ({ exists: !!data[p], id: p.split('/').pop(), data: () => data[p] ? JSON.parse(JSON.stringify(data[p])) : undefined, ref: docRef(p) });
  function docRef(p){
    return { path: p,
      get: async () => snap(p),
      set: async (v, o) => apply(p, v, o && o.merge),
      update: async v => { if(!data[p]) throw new Error('not-found'); apply(p, v, true); },
      create: async v => { if(data[p]){ const e = new Error('already exists'); e.code = 6; throw e; } apply(p, v, false); } };
  }
  function query(col, filters, lim){
    return { where: (f, op, v) => query(col, filters.concat([[f, op, v]]), lim), limit: n => query(col, filters, n),
      get: async () => {
        let docs = Object.keys(data).filter(k => k.startsWith(col + '/') && k.split('/').length === 2).map(snap);
        docs = docs.filter(d => filters.every(([f, op, v]) => { const x = d.data()[f]; return op === '==' ? x === v : op === '>=' ? Number(x) >= v : op === '<=' ? (x != null && Number(x) <= v) : true; }));
        if(lim) docs = docs.slice(0, lim);
        return { docs, empty: !docs.length };
      } };
  }
  const db = { data, inc,
    collection: c => Object.assign(query(c, []), { doc: id => docRef(c + '/' + (id || ('auto' + (++db._n)))) }), _n: 0,
    runTransaction: async fn => {
      const writes = [];
      const t = { get: async r => r.path ? snap(r.path) : r.get(),
        create: (r, v) => { if(data[r.path]){ const e = new Error('already exists'); e.code = 6; throw e; } writes.push(() => apply(r.path, v, false)); },
        set: (r, v, o) => writes.push(() => apply(r.path, v, o && o.merge)),
        update: (r, v) => writes.push(() => apply(r.path, v, true)) };
      const res = await fn(t); writes.forEach(w => w()); return res;
    } };
  return db;
}
function loadFriendRef(db, sent){
  class HttpsError extends Error { constructor(code, msg, details){ super(msg); this.code = code; this.details = details; } }
  const stubs = {
    'firebase-functions/v2/https': { onCall: (o, fn) => fn, HttpsError },
    'firebase-admin/firestore': { getFirestore: () => db, FieldValue: { increment: v => db.inc(v), delete: () => ({ __del: true }), serverTimestamp: () => 'TS' } },
    'firebase-admin/messaging': { getMessaging: () => ({ sendEachForMulticast: async m => { sent.push(m); return { successCount: m.tokens.length, responses: m.tokens.map(() => ({ success: true })) }; } }) },
  };
  const orig = Module._load;
  Module._load = function(req, parent, isMain){ return stubs[req] || orig.apply(this, arguments); };
  const file = path.join(root, 'functions', 'friendRef.js');
  delete require.cache[file];
  try{ return require(file); } finally { Module._load = orig; }
}
const TOK = n => 'tok' + n + 'x'.repeat(140);
const session = (phone, brand) => ({ auth: { token: { loyalty: true, brand: brand || 'echarpe', phone } } });

(async function(){
  const sent = [];
  const db = fakeDb({
    'pos_test_settings/loyalty': { welcome: { echarpe: { friendOn: true, friendPts: 30, friendNewPts: 20, friendMin: 300 } } },
    'pos_test_customers/0101': { name: 'منى علي', points: 10, fcmTokens_echarpe: [TOK(1)] },
    'pos_test_customers/0102': { name: 'سارة أحمد', points: 0, fcmTokens_echarpe: [TOK(2)] },
    'pos_test_customers/0103': { name: 'هدى', points: 5 },
    'pos_test_sales/s0': { customerPhone: '0103', total: 800, branch: 'echarpe El Rehab' },
  });
  const F = loadFriendRef(db, sent);
  const call = (req, data) => F.friendRef(Object.assign({ data }, req));
  const err = async p => { try{ await p; return 'ok'; }catch(e){ return (e.details && e.details.code) || e.message; } };

  eq(await err(call({}, { action: 'my_code', brand: 'echarpe' })), 'unauth', 'من غير دخول = مرفوض');
  eq(await err(call(session('0101', 'glow'), { action: 'my_code', brand: 'echarpe' })), 'unauth', 'جلسة Glow مبتفتحش إيشارب');

  const mine = await call(session('0101'), { action: 'my_code', brand: 'echarpe' });
  ok(/^[A-Z2-9]{6}$/.test(mine.code) && mine.invited === 0, 'كود اتعمل لمنى — ' + mine.code);
  eq((await call(session('0101'), { action: 'my_code', brand: 'echarpe' })).code, mine.code, 'نفس الكود كل مرة');
  eq(db.data['friend_codes/' + mine.code].phone, '0101', 'الكود متسجّل باسمها على السيرفر');

  eq(await err(call(session('0101'), { action: 'claim', brand: 'echarpe', code: mine.code })), 'self', 'منى بكودها = لأ');
  eq(await err(call(session('0103'), { action: 'claim', brand: 'echarpe', code: mine.code })), 'not_new', 'هدى اشترت قبل كده = لأ');
  eq(await err(call(session('0102'), { action: 'claim', brand: 'echarpe', code: 'ZZZZZZ' })), 'bad_code', 'كود مش موجود = لأ');
  eq(await err(call(session('0102', 'glow'), { action: 'claim', brand: 'glow', code: mine.code })), 'off', 'Glow مقفول = لأ');

  const cl = await call(session('0102'), { action: 'claim', brand: 'echarpe', code: mine.code.toLowerCase() });
  ok(cl.ok && cl.inviter === 'منى' && cl.friendPts === 20, 'سارة فعّلت كود منى');
  eq(db.data['friend_refs/echarpe__0102'].status, 'pending', 'الدعوة مستنية أول شراء');
  eq(db.data['pos_test_customers/0102'].friendBy_echarpe, '0101', 'سارة متعلّم عليها مين دعاها');
  eq(db.data['pos_test_customers/0101'].points, 10, 'مفيش نقط لحد دلوقتي — الشراء الأول');
  ok(sent.some(m => m.tokens[0] === TOK(1) && /سارة سجّلت بكودك/.test(m.notification.title)), 'منى جالها إشعار إن صاحبتها سجّلت');
  eq(await err(call(session('0102'), { action: 'claim', brand: 'echarpe', code: mine.code })), 'already', 'مرة واحدة بس');

  let r = await F.grantOnSale({ customerPhone: '0102', total: 150, branch: 'echarpe Madinaty' }, 's1');
  ok(!r.granted && r.reason === 'below_min', 'فاتورة ١٥٠ أقل من الحد = مفيش نقط');
  eq(db.data['friend_refs/echarpe__0102'].status, 'pending', 'والدعوة لسه مستنية');
  r = await F.grantOnSale({ customerPhone: '0102', total: 520, branch: 'echarpe Madinaty', invoiceNo: '77' }, 's2');
  ok(r.granted, 'فاتورة ٥٢٠ = نقط');
  eq(db.data['pos_test_customers/0101'].points, 40, 'منى: ١٠ + ٣٠ = ٤٠');
  eq(db.data['pos_test_customers/0102'].points, 20, 'سارة: ٢٠ نقطة هدية');
  eq(db.data['friend_refs/echarpe__0102'].status, 'done', 'الدعوة اتقفلت');
  ok(sent.some(m => m.tokens[0] === TOK(1) && /اشترت بكودك/.test(m.notification.title) && m.data.url === './?go=friends'), 'منى جالها إشعار النقط');
  ok(sent.some(m => m.tokens[0] === TOK(2) && /كسبتي 20 نقطة/.test(m.notification.body)), 'سارة جالها إشعار الهدية');
  r = await F.grantOnSale({ customerPhone: '0102', total: 900, branch: 'echarpe Madinaty' }, 's3');
  ok(!r.granted, 'الفاتورة التانية مبتديش نقط تاني');
  eq(db.data['pos_test_customers/0101'].points, 40, 'منى لسه ٤٠');
  const st = await call(session('0101'), { action: 'my_code', brand: 'echarpe' });
  eq([st.invited, st.joined, st.earned], [1, 1, 30], 'شاشة منى: ١ سجّلت · ١ اشترت · ٣٠ نقطة');

  /* تذكير السلة على الوهمي */
  const T = Date.UTC(2026, 11, 2, 13, 2, 0);   // ٣:٠٢ العصر القاهرة
  db.data['customer_chat/0102'] = { phone: '0102', name: 'سارة أحمد', brand: 'echarpe', funnelLastAction: 'cart', funnelAt: T - 3 * 3600000, funnelProductName: 'طرحة' };
  db.data['customer_chat/g0101'] = { phone: '0101', name: 'منى', brand: 'glow', funnelLastAction: 'cart_empty', funnelAt: T - 3 * 3600000 };
  const before = sent.length;
  eq((await F.cartReminders(T + 10 * 60000)).skipped, 'minute', 'بيشتغل أول ٥ دقايق من الساعة بس');
  const cr = await F.cartReminders(T);
  eq(cr.sent, 1, 'تذكير واحد — السلة الفاضية مالهاش تذكير');
  ok(sent.slice(before).some(m => m.tokens[0] === TOK(2) && m.data.url === './?go=cart'), 'التذكير راح لسارة ولينكه السلة');
  eq((await F.cartReminders(T + 3600000)).sent, 0, 'الساعة اللي بعدها مفيش تكرار');

  /* ---------- 💰 الهدية رصيد بالجنيه (قرار المالك 30-12-2026) ---------- */
  {
    const sent2 = [];
    const D = fakeDb({
      'pos_test_settings/loyalty': { welcome: { echarpe: { friendOn: true, friendUnit: 'credit', friendPts: 50, friendNewPts: 50, friendMin: 500, friendDays: 60 } } },
      'pos_test_customers/0201': { name: 'منى', points: 10, credit: 20, credit_glow: 99, fcmTokens_echarpe: [TOK(3)] },
      'pos_test_customers/0202': { name: 'سارة', fcmTokens_echarpe: [TOK(4)] },
    });
    const F2 = loadFriendRef(D, sent2);
    const c2 = (req, data) => F2.friendRef(Object.assign({ data }, req));
    const code2 = (await c2(session('0201'), { action: 'my_code', brand: 'echarpe' })).code;
    const cl2 = await c2(session('0202'), { action: 'claim', brand: 'echarpe', code: code2 });
    ok(cl2.unit === 'credit' && cl2.friendPts === 50, 'التفعيل بيرجّع إن الهدية رصيد 50');
    ok(sent2.some(m => /هتاخدي 50 ج\.م رصيد هدية/.test(m.notification.body)), 'إشعار التسجيل بيقول 50 ج.م رصيد');
    let g = await F2.grantOnSale({ customerPhone: '0202', total: 499, branch: 'echarpe Madinaty' }, 'x1');
    ok(!g.granted && g.reason === 'below_min', 'فاتورة 499 = مفيش هدية (الحد 500)');
    const T0 = Date.now();
    g = await F2.grantOnSale({ customerPhone: '0202', total: 500, branch: 'echarpe Madinaty', invoiceNo: 'E-9' }, 'x2');
    ok(g.granted, 'فاتورة 500 = هدية');
    eq(D.data['pos_test_customers/0201'].credit, 70, 'منى: رصيد 20 + 50 = 70');
    eq(D.data['pos_test_customers/0201'].credit_glow, 99, 'رصيد Glow بتاعها مااتلمسش');
    eq(D.data['pos_test_customers/0201'].points, 10, 'ومفيش نقط اتضافت');
    eq(D.data['pos_test_customers/0202'].credit, 50, 'سارة: 50 رصيد');
    const led = Object.keys(D.data).filter(k => k.startsWith('credit_ledger/')).map(k => D.data[k]);
    eq(led.length, 2, 'سطرين في دفتر الرصيد');
    ok(led.every(l => l.type === 'friend_gift' && l.brand === 'echarpe' && l.amount === 50 && l.invoiceCode === 'E-9'), 'السطور: نوع هدية دعوة · البراند · رقم الفاتورة');
    eq(led.find(l => l.phone === '0201').balanceAfter, 70, 'الرصيد بعد الحركة مظبوط في الدفتر');
    const promos = () => Object.keys(D.data).filter(k => k.startsWith('credit_promos/')).map(k => Object.assign({ id: k }, D.data[k]));
    eq(promos().length, 2, 'هديتين متسجّلين بمدة');
    const exp = promos()[0].expiresAt;
    ok(Math.abs(exp - (T0 + 60 * 86400000)) < 60000, 'الهدية صالحة 60 يوم');
    eq(D.data['friend_refs/echarpe__0202'].inviterAmt, 50, 'الدعوة متسجّل فيها 50 ج.م');
    ok(sent2.some(m => m.tokens[0] === TOK(3) && /كسبتي 50 ج\.م رصيد هدية · صالح 60 يوم/.test(m.notification.body)), 'إشعار منى: 50 ج.م · صالح 60 يوم');
    eq((await c2(session('0201'), { action: 'my_code', brand: 'echarpe' })).earnedCredit, 50, 'شاشة منى: كسبتي 50 ج.م');

    // سارة صرفت 30 من رصيدها، ومنى ماصرفتش
    D.data['credit_ledger/sp1'] = { phone: '0202', amount: -30, balanceAfter: 20, at: T0 + 86400000, type: 'spend', brand: 'echarpe' };
    D.data['pos_test_customers/0202'].credit = 20;
    // منى عندها حركة في Glow — مالهاش دعوة بهدية إيشارب
    D.data['credit_ledger/gl1'] = { phone: '0201', amount: -40, balanceAfter: 59, at: T0 + 86400000, type: 'spend', brand: 'glow' };
    const H = (h) => { const d = new Date(exp + h * 3600000); d.setUTCMinutes(1); return d.getTime(); };
    let sw = await F2.promoSweep(exp - 7 * 86400000 + 1000);
    eq(sw.reminded, 2, 'قبلها بـ7 أيام: تذكير للاتنين');
    ok(sent2.some(m => m.tokens[0] === TOK(4) && /قرّب يخلص/.test(m.notification.title)), 'سارة جالها «رصيد هديتك قرّب يخلص»');
    eq((await F2.promoSweep(exp - 7 * 86400000 + 5000)).reminded, 0, 'التذكير مرة واحدة بس');
    eq((await F2.promoSweep(exp - 1000)).expired, 0, 'قبل المدة: مفيش حاجة بتتشال');
    sw = await F2.promoSweep(exp + 1000);
    eq(sw.expired, 2, 'بعد 60 يوم: الهديتين اتقفلوا');
    eq(D.data['pos_test_customers/0201'].credit, 20, 'منى ماصرفتش: اتشالت الـ50 ورجعت لرصيدها الأصلي 20');
    eq(D.data['pos_test_customers/0201'].credit_glow, 99, 'وصرف Glow مااتحسبش على هدية إيشارب');
    eq(D.data['pos_test_customers/0202'].credit, 0, 'سارة صرفت 30: اتشال الـ20 الباقيين بس');
    const cuts = Object.keys(D.data).filter(k => k.startsWith('credit_ledger/')).map(k => D.data[k]).filter(l => l.type === 'promo_expired');
    eq(cuts.map(l => l.amount).sort(), [-20, -50], 'سطور «انتهت مدة الهدية» في الدفتر');
    ok(promos().every(p => p.status === 'expired' && p.openUntil === undefined), 'الهدايا اتقفلت ومش هتتشال تاني');
    eq((await F2.promoSweep(exp + 3 * 86400000)).expired, 0, 'مفيش خصم مرتين');
    eq(D.data['pos_test_customers/0201'].credit, 20, 'منى لسه 20');
  }

  /* ---------- ٧) الواجهات ---------- */
  const L = read('loyalty/index.html'), GL = read('glow/index.html');
  [['إيشارب', L], ['Glow', GL]].forEach(([n, h]) => {
    ok(/<script src="\.\.\/pos\/friend-ref-app\.js\?v=2"><\/script>/.test(h) && /<script src="\.\.\/pos\/fav-app\.js\?v=1"><\/script>/.test(h), n + ': الملفات الجديدة متحمّلة');
    ok(/cmHomeHtml\(\)\+\s*frHomeHtml\(\)\+/.test(h), n + ': كارت «ادعي صاحبتك» في الرئيسية');
    ok(/go === 'cart'\)\{[^}]*openQuickCheckout\(\)/.test(h), n + ': إشعار السلة بيفتح السلة');
    ok(/go === 'friends'/.test(h), n + ': إشعار الدعوة بيفتح شاشة الدعوة');
    ok(/funnelLastAction: 'cart_empty'/.test(h), n + ': السلة لما تفضى بتتعلّم');
    ok(/httpsCallable\('friendRef'\)/.test(h), n + ': بينادي دالة friendRef');
  });
  ok(/Fav\.heart\(m\.key\)/.test(L) && /Fav\.heart\(m\.key, 'pd-fav'\)/.test(L) && /shopSetLine\(\\'fav\\'\)/.test(L), 'إيشارب: قلب على الكارت وصفحة المنتج + فلتر المفضلة');
  ok(/Fav\.heart\(bc\)/.test(GL) && /shopFavOnly\(true\)/.test(GL), 'Glow: قلب على المنتج + فلتر المفضلة');
  ok(/if\(kind==='fr' && window\.FriendRef\) return FriendRef\.close\(\);/.test(L), 'إيشارب: زرار الرجوع بيقفل شاشة الدعوة');

  /* FriendRef في VM */
  const store = {}, els = {};
  const mkEl = id => els[id] || (els[id] = { id, _h: '', classList: { _s: new Set(), add(c){ this._s.add(c); }, remove(c){ this._s.delete(c); }, contains(c){ return this._s.has(c); } }, set innerHTML(v){ this._h = v; }, get innerHTML(){ return this._h; }, appendChild(){}, value: '' });
  let replaced = '';
  const ctx = { console, Promise, URLSearchParams, encodeURIComponent,
    location: { search: '?ref=ab-cd23&src=wa', pathname: '/loyalty/' },
    history: { state: null, replaceState: (a, b, u) => { replaced = u; } },
    localStorage: { getItem: k => store[k] || null, setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } },
    navigator: {},
    document: { getElementById: id => (id === 'frCss' || id === 'frWrap') && !els[id] ? null : mkEl(id), createElement: () => mkEl('frWrap'), head: { appendChild(){} }, body: { appendChild(){} } } };
  ctx.window = ctx;
  vm.runInNewContext(read('pos/friend-ref-app.js'), ctx);
  eq(store['fr_pending_v1_echarpe'], 'ABCD23', 'لينك الدعوة اتحفظ قبل الدخول');
  eq(replaced, '/loyalty/?src=wa', 'و?ref اتشال من العنوان والباقي فضل');
  const calls = []; let cust = null, cfgW = {};
  ctx.FriendRef.init({ brand: 'echarpe', appUrl: 'https://www.echarpe.store/loyalty/', call: (a, d) => { calls.push([a, d]); return Promise.resolve(a === 'claim' ? { ok: true, inviter: 'منى', friendPts: 20 } : { code: 'QW7RT2', invited: 2, joined: 1, earned: 30 }); },
    getCfg: () => cfgW, getCustomer: () => cust, toast: () => {} });
  eq(ctx.FriendRef.homeHtml(), '', 'من غير دخول = مفيش كارت');
  cust = { phone: '0102' };
  eq(ctx.FriendRef.homeHtml(), '', 'مقفول من الكاشير = مفيش كارت ولا تفعيل');
  ok(!calls.length, 'ومفيش نداء للسيرفر وهو مقفول');
  cfgW = { friendOn: true, friendPts: 30, friendNewPts: 20, friendMin: 300 };
  const home = ctx.FriendRef.homeHtml();
  ok(/ادعي صاحبتك/.test(home) && /ليكي 30 نقطة وليها 20 نقطة/.test(home), 'الكارت فيه النقط للاتنين');
  await new Promise(r => setTimeout(r, 0));
  eq(calls[0], ['claim', { code: 'ABCD23' }], 'الكود من اللينك اتفعّل لوحده بعد الدخول');
  await new Promise(r => setTimeout(r, 0));
  ok(!store['fr_pending_v1_echarpe'] && cust.friendBy_echarpe, 'وبعد النجاح اتمسح من الجهاز');
  ctx.FriendRef.open(); await new Promise(r => setTimeout(r, 0)); await new Promise(r => setTimeout(r, 0));
  const body = els.frBd._h;
  ok(/QW7RT2/.test(body) && /wa\.me\/\?text=/.test(body) && /ref%3DQW7RT2/.test(body), 'الشاشة: الكود + واتساب بلينك الدعوة');
  ok(/بفاتورة 300 ج\.م أو أكتر/.test(body) && />2<\/b><span>سجّلوا بكودك/.test(body), 'الشاشة: الحد الأدنى والإحصائيات');
  ok(!/عندك كود من صاحبتك/.test(body), 'اللي فعّلت كود مبيظهرلهاش خانة الكود تاني');
  eq(ctx.FriendRef._normCode('qw7-rt2'), 'QW7RT2', 'تنضيف الكود في الواجهة زي السيرفر');
  cfgW = { friendOn: true, friendUnit: 'credit', friendPts: 50, friendNewPts: 50, friendMin: 500, friendDays: 60 };
  ok(/ليكي 50 ج\.م رصيد وليها 50 ج\.م رصيد/.test(ctx.FriendRef.homeHtml()), 'رصيد: الكارت بيقول 50 ج.م للاتنين');
  ok(/خدي 50 ج\.م رصيد هدية مع أول شراء بـ500 ج\.م أو أكتر/.test(ctx.FriendRef._inviteText('QW7RT2')), 'رسالة الواتساب: 50 ج.م بـ500 أو أكتر');
  ctx.FriendRef.open(); await new Promise(r => setTimeout(r, 0)); await new Promise(r => setTimeout(r, 0));
  ok(/ج\.م ليكي/.test(els.frBd._h) && /صالح 60 يوم/.test(els.frBd._h) && !/نقطة/.test(els.frBd._h), 'الشاشة: ج.م ومدة 60 يوم ومفيش كلمة نقطة');
  ok(/'friend_gift'/.test(L) && /'promo_expired'/.test(L) && /'friend_gift'/.test(GL) && /friend_gift/.test(read('pos/credit-ledger-ui.js')) && /friend_gift/.test(read('office2/m-accounts.js')), 'كشف الرصيد بيسمّي هدية الدعوة وانتهاءها (التطبيقين والكاشير وOffice)');
  ok(/wl_\$\{brand\}_funit/.test(read('pos/loyalty.js')) && /friendUnit:/.test(read('pos/loyalty.js')) && /friendDays:/.test(read('pos/loyalty.js')), 'الكاشير: نوع الهدية (رصيد/نقط) ومدتها');

  /* Fav في VM */
  const fs2 = {}, fctx = { console, localStorage: { getItem: k => fs2[k] || null, setItem: (k, v) => { fs2[k] = v; } }, navigator: {},
    document: { getElementById: () => null, createElement: () => ({}), head: { appendChild(){} }, querySelectorAll: () => [] } };
  fctx.window = fctx;
  vm.runInNewContext(read('pos/fav-app.js'), fctx);
  const changes = [];
  fctx.Fav.init({ brand: 'glow', phone: '0102', onChange: (k, on) => changes.push([k, on]) });
  ok(/class="fav-h"/.test(fctx.Fav.heart('B1')) && /aria-pressed="false"/.test(fctx.Fav.heart('B1')), 'قلب فاضي');
  eq(fctx.Fav.toggle('B1'), true, 'دوسة = اتحفظت');
  ok(/fav-h on/.test(fctx.Fav.heart('B1')) && fctx.Fav.count() === 1, 'القلب مليان والعدّاد ١');
  eq(JSON.parse(fs2['fav_v1_glow_0102']), ['B1'], 'محفوظة على الجهاز لكل عميلة وبراند');
  fctx.Fav.init({ brand: 'glow', phone: '0199' });
  eq(fctx.Fav.count(), 0, 'عميلة تانية على نفس الجهاز مبتشوفش مفضلة غيرها');
  fctx.Fav.init({ brand: 'glow', phone: '0102', onChange: (k, on) => changes.push([k, on]) });
  eq(fctx.Fav.toggle('B1'), false, 'دوسة تانية = اتشالت');
  eq(changes, [['B1', true], ['B1', false]], 'التطبيق بيتبلّغ بكل تغيير');

  /* الكاشير */
  const PL = read('pos/loyalty.js');
  ok(/wl_\$\{brand\}_fon/.test(PL) && /friendPts: Math\.max\(0/.test(PL) && /friendMin:/.test(PL), 'الكاشير: إعدادات «ادعي صاحبتك» لكل براند');
  const IX = read('functions/index.js');
  ok(/require\("\.\/friendRef"\)\.grantOnSale\(sale, event\.params\.saleId\)/.test(IX), 'المنح جوّه onSaleForReferral (مش دالة جديدة)');
  ok(/require\("\.\/friendRef"\)\.cartReminders\(now\)/.test(IX), 'التذكير جوّه rateVisitPush (مش دالة جديدة)');
  ok(/exports\.friendRef = require\("\.\/friendRef"\)\.friendRef;/.test(IX), 'دالة واحدة جديدة بس: friendRef');
  const RU = read('security/firestore-phase2.rules');
  ok(/match \/friend_codes\/\{code\} \{ allow read: if isStaff\(\); allow write: if false; \}/.test(RU) && /match \/friend_refs\/\{id\}\s+\{ allow read: if isStaff\(\); allow write: if false; \}/.test(RU), 'الرولز: الأكواد والدعوات مقفولة على العميلات');
})().catch(e => { ok(false, 'growth crashed: ' + (e && e.stack || e)); })
  .then(() => process.stdout.write(JSON.stringify(RES)));
