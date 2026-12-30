/* ============================================================
   🌱 growthCore.js — منطق «ادعي صاحبتك» وتذكير السلة (02-12-2026)
   ------------------------------------------------------------
   دوال صافية من غير Firestore — عليها اختبار (tests/test-growth-v1.js).

   ادعي صاحبتك:
   • كل عميلة ليها كود دعوة (6 حروف) لكل براند — **مش** كود الكارت بتاع الكاشير.
   • صاحبتها الجديدة تكتب الكود (أو تفتح لينك الدعوة) ← الدعوة تتسجّل «مستنية».
   • أول فاتورة شراء حقيقية للصاحبة في نفس البراند وبالحد الأدنى ← الاتنين ياخدوا نقط.
     (النقط من السيرفر بس — نفس طريقة هدية الترحيب. مفيش نقط من غير شراء فعلي.)
   • الإعدادات من شاشة برنامج الولاء في الكاشير: welcome[brand].friendOn / friendPts /
     friendNewPts / friendMin / friendUnit / friendDays — مقفولة لحد ما المالك يفتحها.
   • الهدية نقط أو رصيد بالجنيه (قرار المالك 30-12-2026: 50 ج.م للاتنين · صالح 60 يوم · حد أدنى 500).

   تذكير السلة:
   • العميلة حطّت حاجة في السلة ومكمّلتش ← إشعار واحد بعد ساعتين على الأقل،
     في ساعات النهار بتوقيت القاهرة، ومرة واحدة كل ٣ أيام بالكتير.
   ============================================================ */
'use strict';

const CODE_ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';   // من غير O/0/I/1/L عشان ميتلخبطوش
const CODE_LEN = 6;
const POINTS_FIELDS = { echarpe: 'points', glow: 'points_glow' };
const CREDIT_FIELDS = { echarpe: 'credit', glow: 'credit_glow' };   // = creditFieldOf في giftCredit.js (الرصيد لكل براند)
const REF_MAX_PER_30D = 30;            // حد أقصى لدعوات عميلة واحدة في ٣٠ يوم (حماية من التلاعب)
const REF_PENDING_DAYS = 90;           // الدعوة اللي ماتحوّلتش لشراء في ٩٠ يوم بتنتهي

function genFriendCode(randInt){
  let s = '';
  for(let i = 0; i < CODE_LEN; i++) s += CODE_ABC[randInt(CODE_ABC.length)];
  return s;
}
function normCode(raw){
  const s = String(raw || '').toUpperCase().replace(/[\s-]/g, '');
  if(s.length !== CODE_LEN) return '';
  for(const ch of s) if(CODE_ABC.indexOf(ch) < 0) return '';
  return s;
}

/* الهدية: نقط (friendUnit ناقص أو 'points') أو رصيد بالجنيه (friendUnit = 'credit').
   الأرقام نفسها في friendPts / friendNewPts — بالجنيه لو رصيد. الرصيد صالح friendDays يوم (افتراضي 60). */
const CREDIT_DAYS_DEFAULT = 60;
function friendCfg(loyaltyDoc, brand){
  const w = ((loyaltyDoc || {}).welcome || {})[brand] || {};
  const unit = w.friendUnit === 'credit' ? 'credit' : 'points';
  const inviter = Math.max(0, Math.round(Number(w.friendPts) || 0));
  const friend = Math.max(0, Math.round(Number(w.friendNewPts) || 0));
  const days = Math.max(1, Math.min(365, Math.round(Number(w.friendDays) || CREDIT_DAYS_DEFAULT)));
  return { on: w.friendOn === true && (inviter > 0 || friend > 0), unit, inviter, friend, days, min: Math.max(0, Number(w.friendMin) || 0) };
}

/* 🎁⌛ رصيد هدية الدعوة انتهت مدته: نشيل قد إيه؟
   القاعدة (في صالح العميلة): أي صرف من رصيد نفس البراند بعد الهدية بيتحسب من الهدية الأول.
   spentSince = مجموع الحركات السالبة من وقت الهدية (موجب). ومش بننزل الرصيد تحت الصفر. */
function promoLeft(amount, spentSince, balance){
  const r2 = (n) => Math.round(Number(n) * 100) / 100;
  const left = Math.max(0, r2((Number(amount) || 0) - Math.max(0, Number(spentSince) || 0)));
  return Math.max(0, Math.min(left, r2(Number(balance) || 0)));
}

/* هل الفاتورة دي فاتورة شراء حقيقية في البراند ده؟ */
function isRealPurchase(sale, brand, brandOfBranch){
  const s = sale || {};
  if(s.isReversal || s.reversed || s.isReturn) return false;
  if(!(Number(s.total) > 0)) return false;
  return brandOfBranch(s.branch) === brand;
}

/* التحقق من الدعوة قبل ما تتسجّل. بيرجّع { ok } أو { ok:false, err } */
function claimCheck(x){
  const { cfg, brand, claimantPhone, claimant, referrerPhone, referrer, sales, recentByReferrer, brandOfBranch } = x;
  if(!cfg || !cfg.on) return { ok: false, err: 'off' };
  if(!claimant || claimant.deleted) return { ok: false, err: 'no_account' };
  if(claimant['friendBy_' + brand]) return { ok: false, err: 'already' };
  if(!referrerPhone || !referrer || referrer.deleted) return { ok: false, err: 'bad_code' };
  if(String(referrerPhone) === String(claimantPhone)) return { ok: false, err: 'self' };
  if((sales || []).some((s) => isRealPurchase(s, brand, brandOfBranch))) return { ok: false, err: 'not_new' };
  if((Number(recentByReferrer) || 0) >= REF_MAX_PER_30D) return { ok: false, err: 'limit' };
  return { ok: true };
}

/* أول فاتورة بعد الدعوة: نمنح؟ بيرجّع { grant, reason } */
function grantCheck(ref, sale, cfg, now, brandOfBranch){
  const r = ref || {};
  if(r.status !== 'pending') return { grant: false, reason: 'not_pending' };
  if(!cfg || !cfg.on) return { grant: false, reason: 'off' };
  if(!isRealPurchase(sale, r.brand, brandOfBranch)) return { grant: false, reason: 'not_purchase' };
  if(Number(r.at) && now - Number(r.at) > REF_PENDING_DAYS * 86400000) return { grant: false, reason: 'expired' };
  if(Number(sale.total) < cfg.min) return { grant: false, reason: 'below_min' };
  return { grant: true, reason: 'ok' };
}

/* الساعة في القاهرة (0-23) */
function cairoHour(now){
  return Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', hourCycle: 'h23' }).format(new Date(now)));
}

const CART_AFTER_MS = 2 * 3600000;      // بعد ساعتين من آخر حاجة في السلة
const CART_WINDOW_MS = 26 * 3600000;    // ولحد يوم تقريبًا — بعد كده مبنفكّرش
const CART_GAP_MS = 3 * 86400000;       // تذكير واحد كل ٣ أيام بالكتير لنفس العميلة
const CART_HOURS = [11, 21];            // من ١١ الصبح لحد ٩:٥٩ بالليل

/* محادثة فيها سلة متسابة؟ (customer_chat/{doc}) */
function cartReminderDue(d, now){
  const c = d || {};
  const at = Number(c.funnelAt) || 0;
  if(!at || !c.phone) return false;
  if(c.funnelLastAction !== 'cart' && c.funnelLastAction !== 'checkout') return false;
  if(now - at < CART_AFTER_MS || now - at > CART_WINDOW_MS) return false;
  if(Number(c.cartPushAt) && now - Number(c.cartPushAt) < CART_GAP_MS) return false;
  // الفريق اتكلم معاها بعد السلة (ممكن الطلب اتعمل في الشات) ← منبعتش
  if(Number(c.lastAt) > at + 60000 && c.lastFrom && c.lastFrom !== 'funnel') return false;
  const h = cairoHour(now);
  return h >= CART_HOURS[0] && h <= CART_HOURS[1];
}

function cartReminderText(d){
  const c = d || {};
  const first = String(c.name || '').trim().split(/\s+/)[0] || '';
  const prod = String(c.funnelProductName || '').trim().slice(0, 40);
  return {
    title: '🛍️ سلتك مستنياكي',
    body: (first ? first + '، ' : '') + (prod ? '«' + prod + '» لسه في سلتك' : 'الحاجات اللي اخترتيها لسه في سلتك') + ' — كمّلي طلبك في دقيقة',
    link: './?go=cart',
  };
}

module.exports = {
  CODE_ABC, CODE_LEN, POINTS_FIELDS, CREDIT_FIELDS, CREDIT_DAYS_DEFAULT, REF_MAX_PER_30D, REF_PENDING_DAYS,
  genFriendCode, normCode, friendCfg, promoLeft, isRealPurchase, claimCheck, grantCheck,
  cairoHour, cartReminderDue, cartReminderText,
};
