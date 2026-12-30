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
   🎁 الهدية نقط أو رصيد بالجنيه (welcome[brand].friendUnit). الرصيد:
     • بيتكتب زي postCredit في giftCredit.js بالظبط (حقل البراند + سطر في credit_ledger بـ brand).
     • ليه سطر في credit_promos — بعد friendDays يوم اللي فاضل من الهدية بيتشال (promoLeft)،
       وقبلها بـ٧ أيام إشعار تذكير. ده بيشتغل مع تذكير السلة (rateVisitPush) — مفيش دالة جديدة.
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
function giftWord(cfg, n) { return cfg.unit === "credit" ? n + " ج.م رصيد" : n + " نقطة"; }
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
  let invited = 0, joined = 0, earned = 0, earnedCredit = 0;
  refs.docs.forEach((d) => {
    const r = d.data() || {};
    if (r.brand !== brand) return;
    invited++;
    if (r.status === "done") { joined++; if (r.unit === "credit") earnedCredit += Number(r.inviterAmt) || 0; else earned += Number(r.inviterPts) || 0; }
  });
  return { code, invited, joined, earned, earnedCredit };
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
    cfg.inviter > 0 ? "أول ما تشتري، هتاخدي " + giftWord(cfg, cfg.inviter) + " هدية 🎁" : "شكرًا إنك عرّفتيها علينا 💗", "friend_join");
  return { ok: true, inviter: firstName((referrerS.data() || {}).name), friendPts: cfg.friend, unit: cfg.unit, min: cfg.min };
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
    const inviterAmt = inv.exists && !(inv.data() || {}).deleted ? cfg.inviter : 0;
    const friendAmt = fr.exists && !(fr.data() || {}).deleted ? cfg.friend : 0;
    const done = { status: "done", doneAt: now, saleId: String(saleId || ""), invoiceNo: String(s.invoiceNo || ""),
      saleTotal: Number(s.total) || 0, unit: cfg.unit };
    if (cfg.unit === "credit") {
      // 💰 نفس شكل postCredit (giftCredit.js): القراءات فوق، والكتابات هنا بعدها.
      const cField = G.CREDIT_FIELDS[brand], expiresAt = now + cfg.days * 86400000;
      const give = (snap, phone, amt, role) => {
        if (!(amt > 0)) return;
        const before = Number((snap.data() || {})[cField]) || 0;
        const after = Math.round((before + amt) * 100) / 100;
        const lref = db().collection("credit_ledger").doc();
        t.set(lref, { phone: String(phone), amount: amt, balanceAfter: after, at: now, createdAt: FieldValue.serverTimestamp(),
          type: "friend_gift", reason: role === "inviter" ? "هدية دعوة صاحبتك" : "هدية أول شراء بدعوة", refId: refDoc.id,
          invoiceCode: String(s.invoiceNo || ""), expiresAt, brand });
        t.set(custCol.doc(phone), { [cField]: after, creditAt: now }, { merge: true });
        t.set(db().collection("credit_promos").doc(), { phone: String(phone), brand, amount: amt, at: now, expiresAt,
          openUntil: expiresAt, remindAt: expiresAt - 7 * 86400000, status: "open", source: "friend_ref", refId: refDoc.id, ledgerId: lref.id });
      };
      give(inv, ref.referrer, inviterAmt, "inviter");
      give(fr, ref.friend, friendAmt, "friend");
      t.update(refDoc, Object.assign(done, { inviterAmt, friendAmt, expiresAt }));
    } else {
      const field = G.POINTS_FIELDS[brand];
      if (inviterAmt > 0) t.update(custCol.doc(ref.referrer), { [field]: FieldValue.increment(inviterAmt) });
      if (friendAmt > 0) t.update(custCol.doc(ref.friend), { [field]: FieldValue.increment(friendAmt) });
      t.update(refDoc, Object.assign(done, { inviterPts: inviterAmt, friendPts: friendAmt }));
    }
    return { granted: true, ref, unit: cfg.unit, days: cfg.days, inviterAmt, friendAmt, friendName: (fr.data() || {}).name };
  });
  if (res.granted) {
    const w = (n) => giftWord(res, n), valid = res.unit === "credit" ? " · صالح " + res.days + " يوم" : "";
    if (res.inviterAmt > 0) await push(res.ref.referrer, brand, "🎉 " + firstName(res.friendName) + " اشترت بكودك",
      "كسبتي " + w(res.inviterAmt) + " هدية" + valid + " — شكرًا إنك عرّفتيها علينا 💗", "friend_done");
    if (res.friendAmt > 0) await push(res.ref.friend, brand, "🎁 هدية دعوة صاحبتك",
      "كسبتي " + w(res.friendAmt) + valid + " — استخدميه في زيارتك الجاية 💗", "friend_gift");
  }
  return res;
}

/* 🛍️ تذكير السلة — بيتنادى من rateVisitPush (كل ٥ دقايق) وبيشتغل أول ٥ دقايق من كل ساعة بس. */
async function cartReminders(now) {
  const t = now || Date.now();
  if (new Date(t).getUTCMinutes() >= 5) return { sent: 0, skipped: "minute" };
  // ⌛ رصيد هدايا الدعوة — معزول: أي خطأ هنا مايوقفش تذكير السلة
  try { await promoSweep(t); } catch (e) { console.error("friend promo sweep", e && e.message); }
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

/* ⌛ رصيد هدية الدعوة: تذكير قبل ٧ أيام، ولما المدة تخلص نشيل اللي فاضل منه (promoLeft). */
async function promoSweep(now) {
  const col = db().collection("credit_promos");
  const custCol = db().collection("pos_test_customers");
  let reminded = 0, expired = 0;
  const due = await col.where("remindAt", "<=", now).limit(100).get();
  for (const d of due.docs) {
    const p = d.data() || {};
    await d.ref.update({ remindAt: FieldValue.delete() }).catch(() => {});   // مرة واحدة بس
    if (p.status !== "open" || !(Number(p.expiresAt) > now)) continue;
    const c = (await custCol.doc(String(p.phone)).get()).data() || {};
    if (!((Number(c[G.CREDIT_FIELDS[p.brand]]) || 0) > 0)) continue;
    await push(String(p.phone), p.brand, "⏳ رصيد هديتك قرّب يخلص", "هدية الـ" + p.amount + " ج.م صالحة لحد " +
      new Date(Number(p.expiresAt)).toLocaleDateString("ar-EG", { timeZone: "Africa/Cairo", day: "numeric", month: "long" }) + " — استخدميها قبلها 💗", "friend_expiring");
    reminded++;
  }
  const ends = await col.where("openUntil", "<=", now).limit(100).get();
  for (const d of ends.docs) {
    await db().runTransaction(async (t) => {
      const ps = await t.get(d.ref);
      const p = ps.data() || {};
      if (p.status !== "open") { t.update(d.ref, { openUntil: FieldValue.delete() }); return; }
      const cField = G.CREDIT_FIELDS[p.brand] || "credit";
      const cref = custCol.doc(String(p.phone));
      const [cs, ls] = await Promise.all([t.get(cref), t.get(db().collection("credit_ledger").where("phone", "==", String(p.phone)))]);
      const balance = Number((cs.data() || {})[cField]) || 0;
      let spent = 0;
      ls.docs.forEach((x) => { const r = x.data() || {};
        if ((r.brand || "echarpe") === p.brand && Number(r.at) > Number(p.at) && Number(r.amount) < 0 && r.type !== "promo_expired") spent += -Number(r.amount); });
      const cut = G.promoLeft(p.amount, spent, balance);
      if (cut > 0) {
        const after = Math.round((balance - cut) * 100) / 100;
        t.set(db().collection("credit_ledger").doc(), { phone: String(p.phone), amount: -cut, balanceAfter: after, at: now,
          createdAt: FieldValue.serverTimestamp(), type: "promo_expired", reason: "انتهت مدة هدية الدعوة", promoId: d.id, brand: p.brand });
        t.set(cref, { [cField]: after, creditAt: now }, { merge: true });
      }
      t.update(d.ref, { status: "expired", openUntil: FieldValue.delete(), remindAt: FieldValue.delete(), cut, closedAt: now });
    });
    expired++;
  }
  return { reminded, expired };
}

module.exports.grantOnSale = grantOnSale;
module.exports.promoSweep = promoSweep;
module.exports.cartReminders = cartReminders;
module.exports.ERR = ERR;
