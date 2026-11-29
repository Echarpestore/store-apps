/* ============================================================
   ⌨️ الكيبورد على اللغة الغلط — v1 (طلب المالك 28-11-2026)
   كتبت «شرطة» والكيبورد إنجليزي فطلعت av'm؟ البحث بيدوّر بالاتنين:
     1) اللي اتكتب زي ما هو — نتايجه **الأول دايمًا**.
     2) نفس الضغطات على اللغة التانية — نتايجه تحت ومعاها سطر «نتايج لـ: …».
   مفيش «توقّع»: مش بنغيّر اللي في الخانة ولا بنختار بدالك، فالبحث بالإنجليزي المقصود عمره ما بيتأثر.
   الأرقام والباركود مش بتتحول (السكان زي ما هو). النص المخلوط عربي+إنجليزي مش بيتحول.
   ============================================================ */
(function(root){
  'use strict';
  var EN = "qwertyuiop[]asdfghjkl;'zxcvnm,./`";
  var AR = "ضصثقفغعهخحجدشسيبلاتنمكطئءؤرىةوزظذ";
  var E2A = {}, A2E = {};
  for(var i = 0; i < EN.length; i++){ E2A[EN[i]] = AR[i]; A2E[AR[i]] = EN[i]; }
  E2A.b = 'لا';                                   // مفتاح B = «لا» (حرفين)
  // أشكال الحروف اللي بتتكتب بـShift أو بتتطبّع: نرجّعها لمفتاحها الأساسي
  var AR_FOLD = { 'أ':'ا', 'إ':'ا', 'آ':'ا', 'ٱ':'ا' };
  A2E['أ'] = 'h'; A2E['إ'] = 'y'; A2E['آ'] = 'n';   // Shift+H · Shift+Y · Shift+N — بنرجّع الحرف الصغير (البحث مش حساس للحالة)

  function hasLatin(s){ return /[A-Za-z]/.test(s); }
  function hasArabic(s){ return /[ء-ي]/.test(s); }
  /* بيرجّع النص على اللغة التانية، أو '' لو مفيش حاجة تتحول (أرقام بس / مخلوط / فاضي) */
  function kbSwap(q){
    q = String(q == null ? '' : q);
    var lat = hasLatin(q), ar = hasArabic(q);
    if(lat === ar) return '';                      // مفيش حروف، أو الاتنين مع بعض
    var out = '', k, c;
    if(lat){
      var low = q.toLowerCase();
      for(k = 0; k < low.length; k++){ c = low[k]; out += Object.prototype.hasOwnProperty.call(E2A, c) ? E2A[c] : c; }
    }else{
      var s = q.replace(/لا/g, 'b').replace(/لأ/g, 'b').replace(/لإ/g, 'b').replace(/لآ/g, 'b');
      for(k = 0; k < s.length; k++){ c = s[k]; out += Object.prototype.hasOwnProperty.call(A2E, c) ? A2E[c] : (AR_FOLD[c] ? A2E[AR_FOLD[c]] : c); }
    }
    out = out.trim();
    return (out && out !== q.trim().toLowerCase()) ? out : '';
  }
  /* بحث بالاتنين: الأصلي الأول، وبعده اللي طابق النسخة المحوّلة (من غير تكرار).
     match(item, query) → true/false. بيرجّع { items, alt, altCount, firstCount } */
  function kbFilter(list, q, match, limit){
    list = list || []; var first = [], seen = [], second = [], alt = kbSwap(q), i;
    for(i = 0; i < list.length; i++){ if(match(list[i], q)){ first.push(list[i]); seen.push(list[i]); } }
    if(alt){ for(i = 0; i < list.length; i++){ if(seen.indexOf(list[i]) < 0 && match(list[i], alt)) second.push(list[i]); } }
    var items = first.concat(second); if(limit > 0) items = items.slice(0, limit);
    return { items: items, alt: second.length ? alt : '', firstCount: first.length, altCount: second.length };
  }
  root.kbSwap = kbSwap; root.kbFilter = kbFilter;
  if(typeof module !== 'undefined' && module.exports) module.exports = { kbSwap: kbSwap, kbFilter: kbFilter };
})(typeof window !== 'undefined' ? window : globalThis);
