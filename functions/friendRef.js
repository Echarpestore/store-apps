"use strict";
/* ============================================================
   🌱 friendRef.js — «ادعي صاحبتك» + تذكير السلة (02-12-2026)
   ------------------------------------------------------------
   دالة سحابية **واحدة** جديدة: friendRef (callable، us-central1 زي loyaltyAuth).
     my_code {brand}        (لازم دخول) → { code, invited, joined, earned }
     claim   {brand, code}  (لازم دخول) → { ok, inviter }   الصاحبة الجديدة بتكتب كود صاحبتها
   الباقي **مش** دوال جديدة — بيتنادى من دوال موجودة (درس الكوتة):
     grantOnSale  ← onSaleForReferral (فاتورة جديدة) — النقط للاتنين على أول شراء
     cartReminders← rateVisitPush (كل ٥ دقايق، بيشتغل مرة في الساعة)
   المجموعات: friend_codes/{CODE} · friend_refs/{brand}__{phone} — السيرفر بس (Admin SDK)،
   والرولز الافتراضية بترفضها على أي حد تاني.
   النشر: firebase deploy --only functions:friendRef,functions:onSaleForReferral,functions:rateVisitPush
   ============================================================ */
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { getMessaging } = require("firebase-admin/messaging");
const crypto = require("crypto");
const G = require("./growthCore");
const { brandOfBranch, sendNotice } = require("./spendNotice");

const db = () => getFirestore();
const BRANDS = ["echarpe", "glow"];
const ERR = {
  off: "الدعوات مقفولة دلوقتي",
  unauth: "سجّلي دخولك الأول",
  bad_code: "الكود ده مش صحيح — راجعيه مع صاحبتك",
  self: "ده كودك انتي 😄 — ابعتيه لصاحبتك",
  already: "انتي استخدمتي كود دعوة قبل كده",
  not_new: "الكود للعميلات الجداد بس — انتي اشتريتي قبل كده",
  limit: "صاحبتك وصلت لأقصى عدد دعوات الشهر ده",
  no_account: "الحساب مش موجود",
  bad_action: "طلب غير معروف",
};
const fail = (code, http) => new HttpsError(http || "failed-precondition", ERR[code] || code, { code });

function sessionPhone(req, brand) {
  const t = req.auth && req.auth.token;
  if (!t || !t.loyalty || t.brand !== brand || !t.phone) throw fail("unauth", "unauthenticated");
  return String(t.phone);
}
async function loadCfg(brand) {
  const s = await db().collection("pos_test_settings").doc("loyalty").get();
  return G.friendCfg(s.exists ? s.data() : {}, brand);
}
function firstName(n) { return String(n || "").trim().split(/\s+/)[0] || "صاحبتك"; }
function push(phone, brand, title, body, tag) {
  return sendNotice({ db: db(), messaging: getMessaging() }, phone, { brand, title, body, tag, link: "./?go=friends" })
    .catch((e) => console.warn("friendRef push", tag, e && e.message));
}

async function myCode(brand, phone) {
  const field = "friendCode_" + brand;
  const ref = db().collection("pos_test_customers").doc(phone);
  const snap = await ref.get();
  if (!snap.exists || (snap.data() || {}).deleted) throw fail("no_account", "not-found");
  let code = (snap.data() || {})[field];
  if (!code) {
    for (let i = 0; i < 8 && !code; i++) {
      const c = G.genFriendCode((n) => crypto.randomInt(0, n));
      const codeRef = db().collection("friend_codes").doc(c);
      // create بيفشل لو الكود موجود → نجرب غيره
      try { await codeRef.create({ phone, brand, at: Date.now() }); code = c; } catch (e) { if (e.code !== 6 && !/already exists/i.test(e.message || "")) throw e; }
    }
    if (!code) throw new HttpsError("unavailable", "جرّبي تاني بعد شوية");
    await ref.set({ [field]: code }, { merge: true });
  }
  const refs = await db().collection("friend_refs").where("referrer", "==", phone).get();
  let invited = 0, joined = 0, earned = 0;
  refs.docs.forEach((d) => {
    const r = d.data() || {};
    if (r.brand !== brand) return;
    invited++;
    if (r.status === "done") { joined++; earned += Number(r.inviterPts) || 0; }
  });
  return { code, invited, joined, earned };
}

async function claim(brand, phone, rawCode) {
  const cfg = await loadCfg(brand);
  if (!cfg.on) throw fail("off");
  const code = G.normCode(rawCode);
  if (!code) throw fail("bad_code", "invalid-argument");
  const codeSnap = await db().collection("friend_codes").doc(code).get();
  const cd = codeSnap.exists ? codeSnap.data() || {} : null;
  if (!cd || cd.brand !== brand) throw fail("bad_code", "not-found");
  const referrerPhone = String(cd.phone);
  const custCol = db().collection("pos_test_customers");
  const [claimantS, referrerS, salesS, recentS] = await Promise.all([
    custCol.doc(phone).get(),
    custCol.doc(referrerPhone).get(),
    db().collection("pos_test_sales").where("customerPhone", "==", phone).limit(50).get(),
    db().collection("friend_refs").where("referrer", "==", referrerPhone).get(),
  ]);
  const since = Date.now() - 30 * 86400000;
  const recent = recentS.docs.filter((d) => (Number((d.data() || {}).at) || 0) >= since).length;
  const chk = G.claimCheck({
    cfg, brand, claimantPhone: phone, claimant: claimantS.exists ? claimantS.data() : null,
    referrerPhone, referrer: referrerS.exists ? referrerS.data() : null,
    sales: salesS.docs.map((d) => d.data()), recentByReferrer: recent, brandOfBranch,
  });
  if (!chk.ok) throw fail(chk.err);
  const now = Date.now();
  const refDoc = db().collection("friend_refs").doc(brand + "__" + phone);
  await db().runTransaction(async (t) => {
    const [r, c] = await Promise.all([t.get(refDoc), t.get(custCol.doc(phone))]);
    if (r.exists || (c.data() || {})["friendBy_" + brand]) throw fail("already");
    t.create(refDoc, { brand, friend: phone, referrer: referrerPhone, code, status: "pending", at: now,
      friendName: String((c.data() || {}).name || "").slice(0, 60) });
    t.set(custCol.doc(phone), { ["friendBy_" + brand]: referrerPhone, ["friendAt_" + brand]: now }, { merge: true });
  });
  const friendFirst = firstName((claimantS.data() || {}).name);
  await push(referrerPhone, brand, "💌 " + friendFirst + " سجّلت بكودك",
    cfg.inviter > 0 ? "أول ما تشتري، هتاخدي " + cfg.inviter + " نقطة هدية 🎁" : "شكرًا إنك عرّفتيها علينا 💗", "friend_join");
  return { ok: true, inviter: firstName((referrerS.data() || {}).name), friendPts: cfg.friend, min: cfg.min };
}

exports.friendRef = onCall({ region: "us-central1", cors: true, memory: "256MiB", timeoutSeconds: 30 }, async (req) => {
  const d = req.data || {};
  const brand = String(d.brand || "");
  if (!BRANDS.includes(brand)) throw fail("bad_action", "invalid-argument");
  const phone = sessionPhone(req, brand);
  if (d.action === "my_code") return myCode(brand, phone);
  if (d.action === "claim") return claim(brand, phone, d.code);
  throw fail("bad_action", "invalid-argument");
});

/* 🛒 بيتنادى من onSaleForReferral مع كل فاتورة. best-effort — عمره ما يفشّل الفاتورة. */
async function grantOnSale(sale, saleId) {
  const s = sale || {};
  if (!s.customerPhone) return { granted: false, reason: "no_customer" };
  const brand = brandOfBranch(s.branch);
  const refDoc = db().collection("friend_refs").doc(brand + "__" + String(s.customerPhone));
  const pre = await refDoc.get();
  if (!pre.exists || (pre.data() || {}).status !== "pending") return { granted: false, reason: "none" };
  const cfg = await loadCfg(brand);
  const now = Date.now();
  const field = G.POINTS_FIELDS[brand];
  const res = await db().runTransaction(async (t) => {
    const r = await t.get(refDoc);
    const ref = r.exists ? r.data() || {} : {};
    const chk = G.grantCheck(ref, s, cfg, now, brandOfBranch);
    if (!chk.grant) {
      if (chk.reason === "expired") t.update(refDoc, { status: "expired", expiredAt: now });
      return { granted: false, reason: chk.reason };
    }
    const custCol = db().collection("pos_test_customers");
    const [inv, fr] = await Promise.all([t.get(custCol.doc(ref.referrer)), t.get(custCol.doc(ref.friend))]);
    const inviterPts = inv.exists && !(inv.data() || {}).deleted ? cfg.inviter : 0;
    const friendPts = fr.exists && !(fr.data() || {}).deleted ? cfg.friend : 0;
    if (inviterPts > 0) t.update(custCol.doc(ref.referrer), { [field]: FieldValue.increment(inviterPts) });
    if (friendPts > 0) t.update(custCol.doc(ref.friend), { [field]: FieldValue.increment(friendPts) });
    t.update(refDoc, { status: "done", doneAt: now, saleId: String(saleId || ""), invoiceNo: String(s.invoiceNo || ""),
      saleTotal: Number(s.total) || 0, inviterPts, friendPts });
    return { granted: true, ref, inviterPts, friendPts, friendName: (fr.data() || {}).name };
  });
  if (res.granted) {
    if (res.inviterPts > 0) await push(res.ref.referrer, brand, "🎉 " + firstName(res.friendName) + " اشترت بكودك",
      "كسبتي " + res.inviterPts + " نقطة هدية — شكرًا إنك عرّفتيها علينا 💗", "friend_done");
    if (res.friendPts > 0) await push(res.ref.friend, brand, "🎁 هدية دعوة صاحبتك",
      "كسبتي " + res.friendPts + " نقطة — أهلًا بيكي معانا 💗", "friend_gift");
  }
  return res;
}

/* 🛍️ تذكير السلة — بيتنادى من rateVisitPush (كل ٥ دقايق) وبيشتغل أول ٥ دقايق من كل ساعة بس. */
async function cartReminders(now) {
  const t = now || Date.now();
  if (new Date(t).getUTCMinutes() >= 5) return { sent: 0, skipped: "minute" };
  const snap = await db().collection("customer_chat").where("funnelAt", ">=", t - 26 * 3600000).get();
  let sent = 0;
  for (const doc of snap.docs) {
    const c = doc.data() || {};
    if (!G.cartReminderDue(c, t)) continue;
    // 🔒 التعليم الأول — لو الإرسال فشل منزنّش عليها كل ساعة
    await doc.ref.set({ cartPushAt: t }, { merge: true }).catch(() => {});
    const brand = c.brand === "glow" ? "glow" : "echarpe";
    const m = G.cartReminderText(c);
    const r = await sendNotice({ db: db(), messaging: getMessaging() }, String(c.phone),
      { brand, title: m.title, body: m.body, tag: "cart", link: m.link }).catch(() => ({ sent: 0 }));
    if (r && r.sent) sent++;
  }
  return { sent };
}

module.exports.grantOnSale = grantOnSale;
module.exports.cartReminders = cartReminders;
module.exports.ERR = ERR;
