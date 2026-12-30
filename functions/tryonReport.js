/* ============================================================
   🚩 tryonReport — العميلة بتبلّغ عن صورة طلعت من تجربة الطرحة
   ------------------------------------------------------------
   ليه: أبل (Guideline 1.2) بتطلب طريقة إبلاغ عن أي محتوى بيتعمل جوه التطبيق.
   • بنسجّل البلاغ بس في content_reports — من غير الصورة نفسها (إحنا أصلًا
     مابنخزّنش صور التجربة؛ hijabTryOn بترجّعها للعميلة وخلاص).
   • الكتابة من السيرفر (Admin SDK) — مفيش تغيير في قواعد Firestore.
   • حد ٢٠ بلاغ في اليوم لكل رقم/جهاز علشان محدش يملا المجموعة.
   النشر: firebase deploy --only functions:tryonReport
   ============================================================ */
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");

const REASONS = ["inappropriate", "not_me", "offensive", "other"];
const DAILY_CAP = 20;

function cleanReport(data) {
  const d = data || {};
  const reason = REASONS.indexOf(d.reason) >= 0 ? d.reason : null;
  if (!reason) return null;
  const brand = d.brand === "glow" ? "glow" : "echarpe";
  const note = typeof d.note === "string" ? d.note.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 300) : "";
  const phone = typeof d.phone === "string" && /^[0-9+]{6,16}$/.test(d.phone) ? d.phone : "";
  const productId = typeof d.productId === "string" ? d.productId.slice(0, 80) : "";
  const platform = ["ios", "android", "web"].indexOf(d.platform) >= 0 ? d.platform : "web";
  return { reason, brand, note, phone, productId, platform };
}

function dayKeyCairo(ms) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
}

exports.tryonReport = onCall({ region: "us-central1", memory: "256MiB", timeoutSeconds: 30 }, async (req) => {
  const r = cleanReport(req && req.data);
  if (!r) throw new HttpsError("invalid-argument", "اختاري سبب البلاغ");
  const db = getFirestore();
  const now = Date.now();
  const who = r.phone || (req.auth && req.auth.uid) || (req.rawRequest && req.rawRequest.ip) || "anon";
  const gref = db.collection("content_reports_guard").doc(dayKeyCairo(now) + "_" + String(who).replace(/[^\w+.-]/g, "_").slice(0, 60));
  await db.runTransaction(async (tx) => {
    const g = await tx.get(gref);
    const n = g.exists ? Number(g.data().count) || 0 : 0;
    if (n >= DAILY_CAP) throw new HttpsError("resource-exhausted", "وصلنا بلاغاتك النهاردة، وهنراجعها 🙏");
    tx.set(gref, { count: n + 1, at: now }, { merge: true });
    tx.set(db.collection("content_reports").doc(), Object.assign({}, r, {
      kind: "tryon", status: "open", at: now, createdAt: FieldValue.serverTimestamp(),
      uid: (req.auth && req.auth.uid) || null
    }));
  });
  return { ok: true };
});

if (typeof module !== "undefined" && module.exports) {
  module.exports.cleanReport = cleanReport;
  module.exports.REASONS = REASONS;
}
