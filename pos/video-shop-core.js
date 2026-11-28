/* ============================================================
   🎬🛍️ video-shop-core.js — v2 — البيع من الفيديو: منتجات بلحظاتها وألوانها + طلب من الشات
   ------------------------------------------------------------
   طلب المالك (28-11-2026): الموظفة تصوّر فيديو وتحدد كل لحظة فيها منتج، تكتب كوده وألوانه،
   والعميلة تطلب من الشات والموظفات يأكدوا.
   قرارات المالك: · كود واحد للمنتج + أسماء الألوان بالكتابة (مش باركود لكل لون)
                  · الطلب = رسالة في الشات والموظفة تتأكد من الرف وتأكد (مش حجز آلي)
                  · الشات بيمشّي العميلة بأزرار (لون ← عدد ← استلام/توصيل) والموظفات يكملوا معاها.
   شكل البيانات على مستند الفيديو (app_stories · kind:'video'):
     colors: ['زيتي','موكا']                         ← ألوان المنتج الأساسي (barcode/productName/price بتوع المستند)
     items:  [{ t: 12, barcode, name, price, colors:[…] }, …]   ← منتجات تانية، كل واحد بلحظته بالثواني
   ملف «منطق بس» — بيشتغل في Sales (الموظفة) وفي تطبيق العميلات وفي Node (الاختبارات).
   ============================================================ */
(function (root) {
  "use strict";
  var MAX_ITEMS = 8, MAX_COLORS = 12, MAX_QTY = 10;
  var WAYS = [{ id: "pickup", t: "استلام من الفرع" }, { id: "delivery", t: "توصيل للبيت" }];

  /* «زيتي، موكا , كحلي» أو مصفوفة → أسماء نضيفة من غير تكرار */
  function cleanColors(x) {
    var arr = Array.isArray(x) ? x : String(x == null ? "" : x).split(/[,،؛;\n\/|]+/);
    var out = [], seen = {};
    arr.forEach(function (c) {
      c = String(c == null ? "" : c).replace(/[<>"]/g, "").replace(/\s+/g, " ").trim().slice(0, 24);
      var k = c.toLowerCase(); if (!c || seen[k]) return; seen[k] = 1; out.push(c);
    });
    return out.slice(0, MAX_COLORS);
  }
  function fmtTime(s) { s = Math.max(0, Math.floor(Number(s) || 0)); return Math.floor(s / 60) + ":" + (s % 60 < 10 ? "0" : "") + (s % 60); }

  /* منتج جديد من فورم الموظفة → عنصر نضيف، أو {error} بكلام واضح */
  function makeItem(raw, product, durationSec) {
    raw = raw || {};
    var bc = String(raw.barcode == null ? "" : raw.barcode).trim().slice(0, 40);
    if (!bc) return { error: "اكتبي كود المنتج" };
    if (!product || !product.name) return { error: "الكود ده مش في المخزون — دوّري عليه الأول" };
    var t = Math.round(Number(raw.t) || 0), dur = Math.round(Number(durationSec) || 0);
    if (t < 0) t = 0; if (dur > 0 && t > dur) t = dur;
    return { item: { t: t, barcode: bc, name: String(product.name).slice(0, 60), price: Math.max(0, Number(product.price) || 0), colors: cleanColors(raw.colors) } };
  }
  /* إضافة للقايمة: حد أقصى · نفس الكود مرتين ممنوع (بيتحدّث مكانه) · مترتبة باللحظة */
  function addItem(list, item, mainBarcode) {
    list = (list || []).slice();
    if (!item || !item.barcode) return { list: list, error: "منتج ناقص" };
    if (mainBarcode && String(mainBarcode) === String(item.barcode)) return { list: list, error: "ده المنتج الأساسي بتاع الفيديو — اكتبي ألوانه فوق" };
    var i = -1; list.forEach(function (x, k) { if (String(x.barcode) === String(item.barcode)) i = k; });
    if (i >= 0) list[i] = item;
    else { if (list.length >= MAX_ITEMS) return { list: list, error: "أقصى عدد " + MAX_ITEMS + " منتجات في الفيديو" }; list.push(item); }
    list.sort(function (a, b) { return a.t - b.t; });
    return { list: list };
  }

  /* كل منتجات الفيديو زي ما العميلة هتشوفها: الأساسي (لحظة ٠) + الباقي باللحظات */
  function itemsOf(v) {
    v = v || {}; var out = [];
    if (v.barcode || v.productName) out.push({ t: 0, barcode: String(v.barcode || ""), name: String(v.productName || v.title || ""), price: Math.max(0, Number(v.price) || 0), colors: cleanColors(v.colors), main: true });
    (Array.isArray(v.items) ? v.items : []).slice(0, MAX_ITEMS).forEach(function (it) {
      if (!it || !(it.name || it.barcode)) return;
      out.push({ t: Math.max(0, Math.round(Number(it.t) || 0)), barcode: String(it.barcode || ""), name: String(it.name || ""), price: Math.max(0, Number(it.price) || 0), colors: cleanColors(it.colors), main: false });
    });
    out.sort(function (a, b) { return a.t - b.t || (a.main ? -1 : 1); });
    return out;
  }
  /* الفيديو «بمنتجات» لو فيه أكتر من منتج أو فيه ألوان — غير كده بيفضل زي زمان بالظبط */
  function isShoppable(v) { var l = itemsOf(v); return l.length > 1 || (l.length === 1 && l[0].colors.length > 0); }
  /* المنتج اللي على الشاشة دلوقتي = آخر واحد لحظته عدّت */
  function activeIndex(list, time) {
    var k = -1, t = Number(time) || 0;
    (list || []).forEach(function (it, i) { if (it.t <= t + 0.25) k = i; });
    return k < 0 ? ((list || []).length ? 0 : -1) : k;
  }

  /* اختيارات العميلة → رسالة الشات اللي بتوصل للموظفة (أو {error}) */
  function orderText(item, sel, videoTitle) {
    sel = sel || {};
    if (!item || !item.name) return { error: "اختاري المنتج" };
    var color = String(sel.color || "").trim();
    if (item.colors && item.colors.length && item.colors.indexOf(color) < 0) return { error: "اختاري اللون" };
    var qty = Math.floor(Number(sel.qty) || 0); if (!(qty >= 1 && qty <= MAX_QTY)) return { error: "اختاري العدد" };
    var way = WAYS.filter(function (w) { return w.id === sel.way; })[0]; if (!way) return { error: "استلام من الفرع ولا توصيل؟" };
    var lines = ["🛒 طلب من الفيديو" + (videoTitle ? " «" + String(videoTitle).slice(0, 40) + "»" : ""),
      "• القطعة: " + item.name + (item.barcode ? " (كود " + item.barcode + ")" : "")];
    if (color) lines.push("• اللون: " + color);
    lines.push("• العدد: " + qty);
    if (item.price > 0) lines.push("• السعر: " + item.price + " ج.م" + (qty > 1 ? " × " + qty + " = " + (item.price * qty) + " ج.م" : ""));
    lines.push("• " + way.t);
    lines.push("ممكن تأكدولي إنها متاحة؟ 🌸");
    return { text: lines.join("\n") };
  }

  /* ✂️ المونتاج (v2) — قص من غير إعادة ترميز: الفيديو بيترفع كامل ومعاه {a,b} بالثواني، والمشغّل بيعرض المقطع ده بس.
     · trim = null يعني الفيديو كله · المقطع لازم بين MIN_CLIP و MAX_CLIP ثانية.
     · muted:true = من غير صوت الفيديو الأصلي. */
  var MIN_CLIP = 5, MAX_CLIP = 60, MAX_SOURCE = 180;
  function r1(x) { return Math.round((Number(x) || 0) * 10) / 10; }
  /* القيم اللي الموظفة اختارتها → مقطع سليم جوّه الفيديو (a<b، جوّه المدة) */
  function normTrim(a, b, dur) {
    dur = Math.max(0, Number(dur) || 0);
    a = Math.max(0, r1(a)); b = r1(b);
    if (!(b > 0) || (dur > 0 && b > dur)) b = r1(dur);
    if (dur > 0 && a > dur) a = 0;
    if (b <= a) { a = 0; }
    return { a: a, b: b, len: r1(b - a) };
  }
  /* المقطع الافتراضي لفيديو جديد: من الأول ولحد دقيقة بالكتير */
  function defaultTrim(dur) { dur = Math.max(0, Number(dur) || 0); return normTrim(0, Math.min(dur, MAX_CLIP), dur); }
  function trimError(t, dur) {
    if (!t) return "";
    if (dur > 0 && t.len < Math.min(MIN_CLIP, dur)) return "المقطع قصير — " + MIN_CLIP + " ثواني على الأقل";
    if (t.len > MAX_CLIP + 0.5) return "المقطع أطول من دقيقة — قصّري من البداية أو النهاية";
    return "";
  }
  /* اللي بيتحفظ على المستند: null لو المقطع هو الفيديو كله (مفيش داعي نكتب حاجة) */
  function trimToSave(t, dur) {
    if (!t) return null; dur = Number(dur) || 0;
    if (t.a <= 0.05 && (dur <= 0 || t.b >= dur - 0.15)) return null;
    return { a: t.a, b: t.b };
  }
  /* اللي المشغّل بيقراه من المستند — أي حاجة بايظة = الفيديو كله */
  function trimOf(v) {
    var t = v && v.trim; if (!t || typeof t !== "object") return null;
    var a = Number(t.a), b = Number(t.b);
    if (!isFinite(a) || !isFinite(b) || a < 0 || !(b > a) || b - a < 1) return null;
    return { a: r1(a), b: r1(b) };
  }
  /* المشغّل: الوقت الحالي → لازم نرجّع لأول المقطع؟ (برّه المقطع أو وصل آخره) */
  function clampTime(time, trim) {
    if (!trim) return null; var t = Number(time) || 0;
    return (t < trim.a - 0.3 || t >= trim.b) ? trim.a : null;
  }
  function inTrim(t, trim) { return !trim || (Number(t) >= trim.a - 0.01 && Number(t) <= trim.b + 0.01); }

  var API = { MAX_ITEMS: MAX_ITEMS, MAX_COLORS: MAX_COLORS, MAX_QTY: MAX_QTY, WAYS: WAYS, cleanColors: cleanColors, fmtTime: fmtTime,
    MIN_CLIP: MIN_CLIP, MAX_CLIP: MAX_CLIP, MAX_SOURCE: MAX_SOURCE, normTrim: normTrim, defaultTrim: defaultTrim, trimError: trimError, trimToSave: trimToSave, trimOf: trimOf, clampTime: clampTime, inTrim: inTrim,
    makeItem: makeItem, addItem: addItem, itemsOf: itemsOf, isShoppable: isShoppable, activeIndex: activeIndex, orderText: orderText };
  root.VideoShop = API;
  if (typeof module !== "undefined" && module.exports) module.exports = API;
})(typeof window !== "undefined" ? window : globalThis);
