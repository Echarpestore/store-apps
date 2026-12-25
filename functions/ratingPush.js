// ============================================================
// ⭐ ratingPush.js — عميلة كتبت تعليق على زيارتها → إشعار على Office (حتى والبرنامج مقفول)
// طلب المالك 25-12-2026. دالة واحدة جديدة — مش بتلمس أي دالة تانية. النشر:
//    firebase deploy --only functions:onCustomerRatingNote
// التقييم من غير كلام مبيبعتش إشعار (شاشة الفرع بتسجّل عشرات في اليوم).
// ============================================================
const { onDocumentCreated } = require("firebase-functions/v2/firestore");
const { getFirestore } = require("firebase-admin/firestore");
const { getMessaging } = require("firebase-admin/messaging");
const LINK = "https://www.echarpe.store/Office/";
const FACE = { 1: "😠", 2: "🙁", 3: "🙂", 4: "😍" };

function buildPush(e, id, name) {
  const note = String((e && e.note) || "").trim();
  const face = FACE[Number(e && e.r)];
  if (!note || !face) return null;
  return {
    title: face + " تعليق من " + (name || "عميلة") + (e.branch ? " · " + e.branch : ""),
    body: note.slice(0, 160),
    tag: "rating-" + id,
  };
}

exports.onCustomerRatingNote = onDocumentCreated("entries/{id}", async (event) => {
  const e = event.data && event.data.data();
  if (!buildPush(e, event.params.id)) return;
  const db = getFirestore();
  let name = "";
  const phone = String(e.customerPhone || "");
  if (phone && !phone.includes("/")) {
    const c = await db.collection("pos_test_customers").doc(phone).get().catch(() => null);
    name = (c && c.exists && (c.data() || {}).name) || "";
  }
  const p = buildPush(e, event.params.id, name);
  const s = await db.collection("pos_test_settings").doc("office_push").get();
  const list = s.exists && Array.isArray((s.data() || {}).list) ? s.data().list : [];
  const tokens = [...new Set(list.map((x) => x && x.token).filter(Boolean))];
  if (!tokens.length) { console.log("rating push: no office devices"); return; }
  const res = await getMessaging().sendEachForMulticast({
    tokens,
    notification: { title: p.title, body: p.body },
    data: { tag: p.tag, url: LINK },
    webpush: { headers: { Urgency: "high" }, notification: { title: p.title, body: p.body, dir: "rtl", lang: "ar", tag: p.tag, renotify: true }, fcmOptions: { link: LINK } },
  });
  console.log("rating push", res.successCount, "/", tokens.length);
});
