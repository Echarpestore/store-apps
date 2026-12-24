// ============================================================
// 💬 chatPush.js — رسالة من عميلة → إشعار على Office (حتى والبرنامج مقفول)
// طلب المالك 24-12-2026. دالة واحدة جديدة — مش بتلمس أي دالة تانية. النشر:
//    firebase deploy --only functions:onCustomerChatMessage
// التوكنات: pos_test_settings/office_push.list (نفس باقي إشعارات Office)
// ============================================================
const { onDocumentCreated } = require("firebase-functions/v2/firestore");
const { getFirestore } = require("firebase-admin/firestore");
const { getMessaging } = require("firebase-admin/messaging");
const LINK = "https://www.echarpe.store/Office/";

// منطق خالص: بيرجّع null لو مفيش إشعار (رد الموظفة · الرد الآلي · محظورة)
function buildPush(msg, conv, phone) {
  if (!msg || msg.from !== "cust") return null;
  const c = conv || {};
  if (c.blocked === true) return null;
  const text = String(msg.text || "").trim() || (msg.img ? "📷 صورة" : "رسالة جديدة");
  return {
    title: "💬 " + (c.name || phone || "عميلة") + (c.branch ? " · " + c.branch : ""),
    body: text.slice(0, 120),
    tag: "chat-" + phone,
  };
}

async function send(db, p) {
  const ref = db.collection("pos_test_settings").doc("office_push");
  const snap = await ref.get();
  const list = snap.exists && Array.isArray((snap.data() || {}).list) ? snap.data().list : [];
  const tokens = [...new Set(list.map((x) => x && x.token).filter(Boolean))];
  if (!tokens.length) { console.log("chat push: no office devices"); return; }
  const res = await getMessaging().sendEachForMulticast({
    tokens,
    notification: { title: p.title, body: p.body },
    data: { tag: p.tag, url: LINK },
    webpush: { headers: { Urgency: "high" }, notification: { title: p.title, body: p.body, dir: "rtl", lang: "ar", tag: p.tag, renotify: true }, fcmOptions: { link: LINK } },
  });
  console.log("chat push", res.successCount, "/", tokens.length, res.responses.filter((r) => !r.success).map((r) => r.error && r.error.code).join(","));
}

exports.onCustomerChatMessage = onDocumentCreated("customer_chat/{phone}/messages/{msgId}", async (event) => {
  const msg = event.data && event.data.data();
  if (!msg || msg.from !== "cust") return;
  const db = getFirestore();
  const conv = await db.collection("customer_chat").doc(event.params.phone).get();
  const p = buildPush(msg, conv.exists ? conv.data() : null, event.params.phone);
  if (p) await send(db, p).catch((e) => console.warn("chat push", e && e.message));
});
if (process.env.NODE_ENV === "test") module.exports.buildPush = buildPush;
