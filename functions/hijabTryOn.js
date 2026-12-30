/* ============================================================
   🧕✨ hijabTryOn.js — تجربة الطرحة بالـAI (صورة العميلة + صورة المنتج)
   ------------------------------------------------------------
   الفكرة: العميلة تدوس "جرّبيها ✨" تحت صورة الطرحة في الشات، تختار
   صورتها، والسيرفر يبعت الصورتين لموديل صور (Gemini 2.5 Flash Image /
   nano-banana) ويرجّع **صورة واحدة** واقعية للعميلة وهي لابسة نفس
   الطرحة — من غير ما نطلب منها ترفع صورة المنتج تاني.

   🔴 قواعد النشر (زي onlineOrderPlace بالظبط — مش بتتفاوض):
     · **v2 بس.** خلط v1/v2 في نفس النشر بيفشّل النشر كله.
     · **متندهش `initializeApp()` هنا** — بتتنادى في `index.js`.
     · الربط في index.js:
         Object.assign(exports, require("./hijabTryOn"));
       ملف موجود ومش مربوط = دالة **مش منشورة أصلًا**
       (درس goldPriceUpdate: فضل شهور في الريبو وهو مش منشور).
     · النشر:
         firebase deploy --only functions:hijabTryOn

   🔐 المفتاح سيرفر-سايد بس — ممنوع في أي جافاسكريبت أو GitHub:
     firebase functions:secrets:set GEMINI_API_KEY
     ⚠️ لازم مفتاح **مدفوع (billing متفعّل)** — التير المجاني بتاع
     Google AI Studio بيستخدم اللي بتبعته في التدريب وبيشوفه بشر،
     وده عكس خصوصية صور العميلات. المدفوع (أو Vertex AI) مش بيتدرّب
     على بياناتك.

   🕵️ الخصوصية (الحتة اللي إحنا متحكمين فيها ١٠٠٪):
     · صورة العميلة **متتخزّنش في أي حتة عندنا** — لا Firestore ولا
       Storage. بتتعالج في الذاكرة وترجع النتيجة وخلاص.
     · الحارس (سقف التكلفة) بيخزّن **عدّاد بس** — لا صورة ولا وش.
     · اللحظة اللي الصورة توصل جوجل دي تحت شروط جوجل (المدفوعة) —
       المالك راجعها. إحنا مسؤولين عن إن حاجة متتخزّنش عندنا.

   💰 التحكم في التكلفة: سقف عدد تجارب لكل تليفون في اليوم (قاهرة).
   ============================================================ */
"use strict";

const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");

const GEMINI_API_KEY = defineSecret("GEMINI_API_KEY");

const COL_SETTINGS = "pos_test_settings";
const DOC_SETTINGS = "tryon_ai";
const COL_GUARD = "tryon_ai_guard";

/* الإعدادات الافتراضية — كلها **قابلة للتعديل من السيرفر** (مستند
   pos_test_settings/tryon_ai) من غير ما نلمس الفرونت. الجودة low
   للبداية (تجربة التكلفة) وبتطلع medium/high من نفس المكان. */
const DEFAULTS = {
  enabled: true,
 model: "gemini-3.1-flash-lite-image", // Nano Banana 2 — أفضل توازن جودة/سرعة حاليًا
  quality: "high",                 // low | medium | high  (high = 2K للـgrid)
  dailyCapPerPhone: 15             // سقف تجارب لكل تليفون/يوم قاهرة
};

const MIME_ALLOWED = ["image/jpeg", "image/png", "image/webp"];
const MAX_IMAGE_BYTES = 8 * 1024 * 1024; // ٨ ميجا للصورة الواحدة

/* الرسالة الودّية الوحيدة اللي بتوصل العميلة لو حصل أي خطأ — الخطأ
   الخام من الـAPI **عمره ما بيتسرّب**. */
const FRIENDLY_ERR = "مقدرناش نجهّز التجربة دلوقتي. جرّبي مرة تانية ❤️";

/* ============================================================
   دوال نقية — بتتختبر بالهارنس (استخراج بالأقواس المتوازنة + vm)
   ============================================================ */

/* دمج إعدادات السيرفر فوق الافتراضي — أي حقل ناقص بياخد الافتراضي،
   والجودة بتتقيّد في القيم المسموحة بس. */
function resolveConfig(doc) {
  const d = (doc && typeof doc === "object") ? doc : {};
  const q = ["low", "medium", "high"].includes(d.quality) ? d.quality : DEFAULTS.quality;
  const cap = Number.isFinite(d.dailyCapPerPhone) && d.dailyCapPerPhone > 0
    ? Math.floor(d.dailyCapPerPhone) : DEFAULTS.dailyCapPerPhone;
  let model = (typeof d.model === "string" && d.model.trim()) ? d.model.trim() : DEFAULTS.model;
  // ترقية تلقائية للإعداد القديم فقط: 2.5 محدود تقريبًا لـ1K، وده قليل لصور grid.
  if (model === "gemini-2.5-flash-image") model = DEFAULTS.model;
  return {
    enabled: d.enabled === false ? false : true,
    model: model,
    quality: q,
    dailyCapPerPhone: cap
  };
}

/* التحقق من صورة data-URL: النوع مسموح + الحجم تحت السقف + base64
   سليم. بيرجّع { mime, bytes, b64 } أو بيرمي كود خطأ داخلي واضح
   (بيتحوّل لرسالة ودّية بره — الكود الداخلي للّوجز بس). */
function validateImageInput(dataUrl, label) {
  if (typeof dataUrl !== "string" || !dataUrl) {
    throw new Error("MISSING_IMAGE:" + (label || ""));
  }
  const m = /^data:([a-zA-Z0-9.+-]+\/[a-zA-Z0-9.+-]+);base64,([\s\S]+)$/.exec(dataUrl.trim());
  if (!m) throw new Error("BAD_IMAGE_FORMAT:" + (label || ""));
  const mime = m[1].toLowerCase();
  if (!MIME_ALLOWED.includes(mime)) throw new Error("BAD_IMAGE_MIME:" + mime);
  const b64 = m[2].replace(/\s+/g, "");
  // طول base64 → عدد بايتات تقريبي (٤ أحرف = ٣ بايت، ناقص الحشو)
  const pad = (b64.endsWith("==") ? 2 : (b64.endsWith("=") ? 1 : 0));
  const bytes = Math.floor(b64.length * 3 / 4) - pad;
  if (bytes <= 0) throw new Error("EMPTY_IMAGE:" + (label || ""));
  if (bytes > MAX_IMAGE_BYTES) throw new Error("IMAGE_TOO_BIG:" + bytes);
  return { mime, bytes, b64 };
}

/* 🚫 خلية "بدون بندانة" — بتتحط الأول دايمًا لما فيه بندانة مطلوبة.
   الموظفة تختار من 1 إلى 3 ألوان فقط. مفيش ألوان fallback ولا توليد
   إضافي: نفس النداء يرجّع none + الألوان المطلوبة بالترتيب. */
const NO_BANDANA_TOKEN = "none";
const BANDANA_CELLS = 3;
function computeGridCells(withBandana, bandanaColors, includeNoBandanaCell) {
  if (!withBandana) return null;
  const real = (Array.isArray(bandanaColors) ? bandanaColors : [])
    .filter((c) => typeof c === "string" && c.length >= 2)
    .slice(0, BANDANA_CELLS);
  if (includeNoBandanaCell === false) return real;
  return [NO_BANDANA_TOKEN].concat(real);
}

/* هندسة الشبكة الوحيدة المستخدمة في السيرفر والفرونت:
   2 خانات = صف 1×2، 3 خانات = صف 1×3، 4 خانات = 2×2.
   كده مفيش أبدًا 3 صور جوه 2×2 ناقصة؛ ده كان تناقض يربك الموديل. */
function computeGridLayout(n) {
  if (n <= 1) return { cols: 1, rows: 1 };
  if (n === 2) return { cols: 2, rows: 1 };
  if (n === 3) return { cols: 3, rows: 1 };
  return { cols: 2, rows: 2 };
}

function outputImageConfig(model, quality, cellCount) {
  const modern = /^(gemini-3\.1-flash-image|gemini-3-pro-image)/.test(String(model || ""));
  if (!modern) return null;
  const n = Math.max(1, Number(cellCount) || 1);
  const aspectRatio = n === 4 ? "1:1" : n === 3 ? "21:9" : n === 2 ? "3:2" : "3:4";
  // التجربة التجارية هنا لازم تفضل حادة بعد القص؛ 2K هو الحد المستخدم دائمًا.
  // في 2×2 كل خانة تقارب 1K بدل ~512px من خرج 1K.
  const imageSize = "2K";
  return { aspectRatio, imageSize };
}

/* البرومبت — الحفاظ على العميلة زي ما هي + الحفاظ على المنتج بالظبط
   + شكل ملبوس واقعي + **صورة واحدة بس** (مفيش كولاج/مقارنة).

   🧢 withBandana: لما العميلة تختار بندانة، بنطلب من الموديل يرسمها
      **تحت** الطرحة وباينة عند الجبهة. الشبكة دلوقتي دايمًا بتضم خانة
      "بدون بندانة" الأول + كل الألوان المطلوبة (computeGridCells) —
      يعني أي طلب بندانة = وضع شبكة تلقائيًا، حتى لو لون واحد بس.
      ⚠️ ليه في البرومبت مش تركيب بالكود: جربنا نركّب PNG بندانة فوق
         صورة جاهزة — الطرحة المولّدة بتغطي الجبهة بالكامل تقريبًا
         فمفيش مساحة تبان فيها، والنتيجة مالهاش قيمة تجارية.
      💰 اللون **مش** في البرومبت عن قصد: بنولّد بلون فاتح محايد مرة
         واحدة، وكل الألوان التانية بتتعمل بالكود على الجهاز مجانًا
         (تغيير اللون بيحافظ على الطيّات والظلال — اتجرّب فعليًا). */
/* ============================================================
   🧕 شكل اللفة — القرار البصري الوحيد اللي بنفرضه على الموديل
   ------------------------------------------------------------
   ⚠️ البرومبت القديم كان بيقول "حط الطرحة حوالين الرأس والرقبة
      والكتفين" وبس. الجملة دي مبتوصفش لفة، فالموديل كان بيختار
      أبسط حاجة: طرحة مشدودة تحت الدقن وأطراف مدارية — شكل تقليدي
      مش شكل البراند.
   ✅ الوصف ده مأخوذ من صور المنتجات نفسها: لفة واحدة حوالين
      الرقبة، طرف طويل سايب قدام على الكتف، قماش مرتخي بطيّات
      طبيعية، من غير دبابيس.
   📝 لو حبيت تغيّر الاستايل بعدين، غيّر النص ده وانشر الدالة —
      مفيش أي مكان تاني بيوصف اللفة. */
const DRAPE_STYLE = [
  "HIJAB STYLING (mandatory): style it as a modern, relaxed draped wrap.",
  "Wrap the scarf once around the neck, then let ONE long end fall loosely down the front over the shoulder and chest, reaching roughly mid-torso.",
  "The other end stays shorter and rests over the opposite shoulder.",
  "Keep the fabric soft, airy and slightly voluminous with natural crinkle, loose folds and gentle movement.",
  "Cover the neck fully but comfortably. Do NOT pin or pull it tight under the chin, and do NOT wrap it flat against the jaw.",
  "Let it sit slightly loose over the crown so it frames the face softly, with a little volume at the top of the head.",
  "No visible pins, clips, knots or brooches.",
  "Overall look: contemporary, effortless, editorial fashion styling."
].join(" ");

function buildTryOnPrompt(opts) {
  const withBandana = !!(opts && opts.withBandana);
  const includeNoBandanaCell = !!(!(opts && opts.includeNoBandanaCell === false));
  const cells = computeGridCells(withBandana, opts && opts.bandanaColors, includeNoBandanaCell);
  const gridMode = !!(cells && cells.length > 1);
  const lines = [
    "Create a photorealistic virtual hijab try-on using IMAGE 1 as the immutable base photograph.",
    "IMAGE 1 is the customer. IMAGE 2 is ONLY the exact hijab product reference.",
    "The final output must show the customer from IMAGE 1 wearing the hijab from IMAGE 2.",
    "NEVER output a product-only image, fabric swatch, flat lay, mannequin, scarf-only crop, or close-up of fabric.",
    "Preserve the customer's identity exactly: face, facial proportions, skin texture and tone, expression, body, clothes, background, pose, camera perspective and lighting.",
    "Do not beautify, reshape, retouch, zoom, crop closer, or change the customer.",
    "Replace only the hair/head-covering area and add the hijab naturally around the head, neck and shoulders.",
    DRAPE_STYLE,
    "Reproduce the exact hijab product from IMAGE 2: same color, fabric texture, weave, pattern, embroidery, border, stripes, trim and edge details.",
    "The hijab must look physically worn with realistic folds, shadows, depth and occlusion."
  ];

  if (withBandana) {
    lines.push(
      "The woman may also wear a thin under-scarf bandana UNDER the hijab.",
      "Only a narrow 3 to 4 cm strip of bandana may be visible along the forehead hairline.",
      "Do not pull the hijab back and do not let the bandana become the main head covering.",
      "The hijab must remain dominant and forward, and the bandana must stay subtle."
    );
  }

  if (gridMode) {
    const n = cells.length;
    const layout = computeGridLayout(n);
    lines.push(
      "OUTPUT FORMAT IS STRICT:",
      "Return ONE image containing exactly " + n + " equal cells arranged as " + layout.rows + " row(s) by " + layout.cols + " column(s).",
      "There are exactly " + n + " cells and every cell is filled. Do not invent any extra cell.",
      "EVERY cell must contain the FULL SAME CUSTOMER PORTRAIT from IMAGE 1 wearing the SAME HIJAB from IMAGE 2.",
      "The face, body, clothes, background, hijab drape, framing, camera distance, zoom and lighting must be visually identical in every cell.",
      "The ONLY intended difference between cells is bandana visibility/color.",
      "Fill cells left-to-right, then top-to-bottom in this exact order:",
      cells.map(function(c, i){
        return "cell " + (i + 1) + ": bandana strip color = " + c + ".";
      }).join("\n"),
      "Do not swap, repeat, merge, or reorder colors.",
      "Use only very thin uniform separators between cells. No labels, text, numbers, decorative borders, or watermarks."
    );
  } else {
    if (withBandana && cells && cells.length === 1) {
      lines.push(
        "Return ONE finished realistic customer photograph only.",
        "Use a visible thin bandana strip color = " + cells[0] + ".",
        "No grid, collage, side-by-side, before/after, labels, product-only view, or alternate angle."
      );
    } else {
      lines.push(
        "Return ONE finished realistic customer photograph only.",
        "No grid, collage, side-by-side, before/after, labels, product-only view, or alternate angle."
      );
    }
  }
  return lines.join("\n");
}


/* مفتاح يوم القاهرة لتليفون — الحارس بيتصفّر كل يوم قاهرة (المالك
   أحيانًا بره مصر، فمينفعش نعتمد على ساعة السيرفر المحلية). */
function phoneDayKeyCairo(phone, nowMs) {
  const p = String(phone || "anon").replace(/[^\d+]/g, "").slice(0, 20) || "anon";
  const d = new Date(typeof nowMs === "number" ? nowMs : Date.now());
  // en-CA بيدّي YYYY-MM-DD، والـtimeZone بيثبّته على القاهرة
  const day = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit"
  }).format(d);
  return p + "_" + day;
}

/* قرار السقف: العدّاد الحالي (قبل التجربة دي) لازم يكون **أقل** من
   السقف. المساواة = اترفض (يعني السقف N معناه N تجارب بالظبط). */
function guardDecide(currentCount, cap) {
  const c = Number.isFinite(currentCount) ? currentCount : 0;
  const k = Number.isFinite(cap) && cap > 0 ? cap : DEFAULTS.dailyCapPerPhone;
  return { allow: c < k, next: c + 1, cap: k };
}

/* استخراج الصورة من رد Gemini — بيدوّر على أول جزء فيه inlineData
   (صورة). مفيش صورة = خطأ (بيتحوّل لرسالة ودّية). */
/* 🛡️ حماية المحتوى (أبل — Guideline 1.2): فلاتر Gemini على أشد درجة،
   وأي رد محجوب بيرجع للعميلة برسالة واضحة من غير صورة. */
const SAFETY_SETTINGS = [
  "HARM_CATEGORY_SEXUALLY_EXPLICIT", "HARM_CATEGORY_HARASSMENT",
  "HARM_CATEGORY_HATE_SPEECH", "HARM_CATEGORY_DANGEROUS_CONTENT"
].map((category) => ({ category, threshold: "BLOCK_LOW_AND_ABOVE" }));
const BLOCKED_FINISH = ["SAFETY", "PROHIBITED_CONTENT", "IMAGE_SAFETY", "BLOCKLIST", "SPII", "IMAGE_PROHIBITED_CONTENT"];
const BLOCKED_ERR = "الصورة دي مش مناسبة للتجربة. استخدمي صورة واضحة ليكِ بلبس محتشم 🙏";
function isBlockedResponse(api) {
  if (api && api.promptFeedback && api.promptFeedback.blockReason) return true;
  const c = api && Array.isArray(api.candidates) && api.candidates[0];
  return !!(c && BLOCKED_FINISH.indexOf(String(c.finishReason || "")) >= 0);
}

function extractImageFromResponse(api) {
  if (isBlockedResponse(api)) throw new Error("BLOCKED_SAFETY");
  const cands = api && api.candidates;
  if (!Array.isArray(cands) || !cands.length) throw new Error("NO_CANDIDATES");
  const parts = cands[0] && cands[0].content && cands[0].content.parts;
  if (!Array.isArray(parts)) throw new Error("NO_PARTS");
  for (const p of parts) {
    const inl = p && (p.inlineData || p.inline_data);
    if (inl && inl.data) {
      const mime = (inl.mimeType || inl.mime_type || "image/png").toLowerCase();
      return { mime, b64: inl.data };
    }
  }
  throw new Error("NO_IMAGE_IN_RESPONSE");
}

/* تحويل أي خطأ داخلي لرسالة ودّية — **الخام عمره ما بيخرج**. */
function mapError(err) {
  // كل الأخطاء بتوصل العميلة بنفس الرسالة الودّية. التفصيل للّوجز بس.
  // استثناء: الصورة اتحجبت من فلتر المحتوى — نقولها السبب علشان تغيّر الصورة.
  if (err && err.message === "BLOCKED_SAFETY") return BLOCKED_ERR;
  return FRIENDLY_ERR;
}

/* ============================================================
   🌐 نداء الموديل — **معزول** عن اللوجيك عشان لو Google غيّرت اسم
   الموديل أو شكل الرد نعدّل مكان واحد بس. مش بيتشغّل في اختبارات
   node (شبكة). ⚠️ أكّد اسم الموديل ومسار الرد من دوكس Google الحالية
   (nano-banana ممكن تبقى gemini-3.1-flash-image بعدين).
   ============================================================ */
async function callGeminiImage(opts) {
  const { apiKey, model, prompt, images, quality, cellCount } = opts;
  const url = "https://generativelanguage.googleapis.com/v1beta/models/" +
    encodeURIComponent(model) + ":generateContent";
  const parts = [{ text: prompt }];
  for (const img of images) {
    parts.push({ inline_data: { mime_type: img.mime, data: img.b64 } });
  }
  const generationConfig = { responseModalities: ["IMAGE"] };
  const imageConfig = outputImageConfig(model, quality, cellCount);
  if (imageConfig) generationConfig.imageConfig = imageConfig;
  const body = {
    contents: [{ role: "user", parts }],
    generationConfig,
    safetySettings: SAFETY_SETTINGS
  };
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
    body: JSON.stringify(body)
  });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    console.error("gemini http", res.status, t.slice(0, 300));
    throw new Error("GEMINI_HTTP_" + res.status);
  }
  const api = await res.json();
  return extractImageFromResponse(api);
}

/* ============================================================
   ☁️ الدالة السحابية — onCall (Admin SDK)
   ------------------------------------------------------------
   🔴 زي درس onlineOrderPlace: onCall بتشتغل بـAdmin SDK يعني قواعد
   الأمان **مبتتطبّقش**. فالحماية لازم تكون **جوه الدالة**: سقف لكل
   تليفون في transaction. من غيره لوب بسيط بيحرق التكلفة.
   ============================================================ */
exports.hijabTryOn = onCall(
  { region: "us-central1", secrets: [GEMINI_API_KEY], memory: "512MiB", timeoutSeconds: 120 },
  async (req) => {
    const db = getFirestore();
    const data = (req && req.data) || {};

    // ١) الإعدادات (سيرفر-سايد) — الموديل/الجودة/السقف/التفعيل
    let cfg = DEFAULTS;
    try {
      const snap = await db.collection(COL_SETTINGS).doc(DOC_SETTINGS).get();
      cfg = resolveConfig(snap.exists ? snap.data() : null);
    } catch (e) { cfg = resolveConfig(null); }

    if (!cfg.enabled) {
      throw new HttpsError("unavailable", FRIENDLY_ERR);
    }

    // ٢) التحقق من الصورتين (النوع + الحجم) — الأخطاء ودّية دايمًا
    let customer, product;
    try {
      customer = validateImageInput(data.customerImage, "customer");
      product = validateImageInput(data.productImage, "product");
    } catch (e) {
      console.error("validate", e.message);
      throw new HttpsError("invalid-argument", FRIENDLY_ERR);
    }

    // ٣) سقف التكلفة لكل تليفون/يوم — transaction. بيخزّن **عدّاد بس**،
    //    لا صورة ولا وش. الرفض بسبب واضح للعميلة.
    const phone = (typeof data.phone === "string" && data.phone) ? data.phone : "anon";
    // 🧢 طلب البندانة — بوليان بس. الموديل/اللون **مش** بيوصلوا هنا:
    //    التوليد بيطلّع بندانة فاتحة محايدة، والألوان بتتعمل بالكود
    //    على جهاز العميلة مجانًا. أقل مدخلات = أقل سطح خطأ.
    const withBandana = data.withBandana === true;
    const includeNoBandanaCell = data.includeNoBandanaCell === false ? false : true;
    /* 🎨 ألوان البندانة المتاحة — البايعة بتحددها مع المنتج.
       بنقيّدها ونظّفها: نصوص قصيرة، ٣ بالظبط (شبكة ٢×٢ مليانة —
       شوف computeGridCells)، ومن غير محارف غريبة تلخبط
       البرومبت أو تسمح بحقن تعليمات. */
    const bandanaColors = Array.isArray(data.bandanaColors)
      ? data.bandanaColors
          .filter((c) => typeof c === "string")
          .map((c) => c.replace(/[^a-zA-Z \-]/g, "").trim().slice(0, 24))
          .filter((c) => c.length >= 2)
          .slice(0, BANDANA_CELLS)   // 🔴 ٣ بالظبط — computeGridCells بتكمّل لو أقل
      : null;
    const gkey = phoneDayKeyCairo(phone, Date.now());
    const gref = db.collection(COL_GUARD).doc(gkey);
    try {
      await db.runTransaction(async (tx) => {
        const g = await tx.get(gref);
        const cur = g.exists ? (g.data().count || 0) : 0;
        const dec = guardDecide(cur, cfg.dailyCapPerPhone);
        if (!dec.allow) throw new HttpsError("resource-exhausted",
          "جرّبتي عدد كبير النهاردة 🙏 جرّبي بكرة تاني.");
        tx.set(gref, {
          count: dec.next,
          updatedAt: FieldValue.serverTimestamp()
          // 🔒 عمدًا: مفيش صورة/تليفون كامل/وش هنا — عدّاد بس
        }, { merge: true });
      });
    } catch (e) {
      if (e instanceof HttpsError) throw e;
      console.error("guard", e.message);
      throw new HttpsError("unavailable", FRIENDLY_ERR);
    }

    // ٤) نداء الموديل — المفتاح من Secret Manager. النتيجة بترجع
    //    للعميلة على طول. **مفيش أي كتابة للصورة في Firestore/Storage.**
    try {
      const out = await callGeminiImage({
        apiKey: GEMINI_API_KEY.value(),
        model: cfg.model,
        quality: cfg.quality,
        cellCount: withBandana ? Math.max(1, computeGridCells(true, bandanaColors, includeNoBandanaCell).length) : 1,
        prompt: buildTryOnPrompt({ withBandana: withBandana,
                                    bandanaColors: bandanaColors,
                                    includeNoBandanaCell: includeNoBandanaCell }),
        images: [
          { mime: customer.mime, b64: customer.b64 },
          { mime: product.mime, b64: product.b64 }
        ]
      });
      return {
        image: "data:" + out.mime + ";base64," + out.b64,
        mime: out.mime,
        productId: (typeof data.productId === "string") ? data.productId : null,
        /* 🎨 خانات الشبكة **بترتيبها** — "none" الأول دايمًا (بدون
           بندانة) وبعدها الألوان المطلوبة. العميل بيقص الخانات على
           أساس الترتيب ده بالظبط. null = صورة عادية مش شبكة (مفيش
           بندانة اتطلبت خالص). */
        bandanaColors: computeGridCells(withBandana, bandanaColors, includeNoBandanaCell)
        // 🔒 بنرجّع الصورة وخلاص. متتخزّنش عندنا.
      };
    } catch (e) {
      console.error("generate", e && e.message);
      throw new HttpsError("unavailable", mapError(e));
    }
  }
);

/* ============================================================
   تصدير الدوال النقية للاختبار — من غير ما نشغّل firebase-functions
   ============================================================ */
if (typeof module !== "undefined" && module.exports) {
  module.exports.resolveConfig = resolveConfig;
  module.exports.validateImageInput = validateImageInput;
  module.exports.buildTryOnPrompt = buildTryOnPrompt;
  module.exports.computeGridCells = computeGridCells;
  module.exports.computeGridLayout = computeGridLayout;
  module.exports.outputImageConfig = outputImageConfig;
  module.exports.NO_BANDANA_TOKEN = NO_BANDANA_TOKEN;
  module.exports.phoneDayKeyCairo = phoneDayKeyCairo;
  module.exports.guardDecide = guardDecide;
  module.exports.extractImageFromResponse = extractImageFromResponse;
  module.exports.mapError = mapError;
  module.exports.DEFAULTS = DEFAULTS;
  module.exports.MIME_ALLOWED = MIME_ALLOWED;
  module.exports.MAX_IMAGE_BYTES = MAX_IMAGE_BYTES;
  module.exports.FRIENDLY_ERR = FRIENDLY_ERR;
  module.exports.BLOCKED_ERR = BLOCKED_ERR;
  module.exports.SAFETY_SETTINGS = SAFETY_SETTINGS;
  module.exports.isBlockedResponse = isBlockedResponse;
}
