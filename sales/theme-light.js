/* ============================================================
   🎨 الشكل الفاتح لبرنامج المبيعات كله — v1 (29-11-2026، تكملة التصميم اللي المالك وافق عليه)
   شاشة الموظفة + كل النوافذ (الرقم السري · الحضور · السلفة · ملف الموظف · تفاصيل الراتب…) + لوحة التحكم.
   CSS بس: مفيش تغيير في أي زرار أو حساب أو ترتيب خطوات. الألوان الفاتحة اللي كانت مكتوبة للخلفية الغامقة
   بتتحوّل لدرجة غامقة مقروءة (اتراجعت بفحص تباين آلي — tests/test-sales-light-theme-v1.js).
   للرجوع للشكل القديم على جهاز: localStorage.setItem('sales_theme','dark') ثم إعادة تحميل.
   ============================================================ */
(function(){
  'use strict';
  var dark = false; try{ dark = localStorage.getItem('sales_theme') === 'dark'; }catch(e){}
  if(dark) return;
  var CSS = [
 "html.lt{--bg:#F4F2EE;--panel:#FFFFFF;--panel2:#F1EEE8;--ink:#1B1F24;--sub:#5E6670;--line:#DDD9D1;--gold:#0E6655;--gold-dim:#9CC7BC;--good:#0E7A4B;--bad:#B3261E}",
 "html.lt body{background:#F4F2EE;color:#1B1F24}",
 "html.lt .overlay{background:#F4F2EE}",
 "html.lt #regWizard{background:#F4F2EE}",
 "html.lt [style*=\"background:var(--gold)\"],html.lt [style*=\"background: var(--gold)\"]{color:#FFFFFF!important}",
 "html.lt [style*=\"linear-gradient(180deg,var(--gold)\"]{background:#0E6655!important;color:#FFFFFF!important}",
 "html.lt [style*=\"color:#5ec88a\"],html.lt [style*=\"color: #5ec88a\"],html.lt [style*=\"color:#49db7e\"],html.lt [style*=\"color: #49db7e\"],html.lt [style*=\"color:#3fb950\"],html.lt [style*=\"color: #3fb950\"],html.lt [style*=\"color:#35d26f\"],html.lt [style*=\"color: #35d26f\"],html.lt [style*=\"color:#7de0a7\"],html.lt [style*=\"color: #7de0a7\"],html.lt [style*=\"color:#22c55e\"],html.lt [style*=\"color: #22c55e\"],html.lt [style*=\"color:#4ade80\"],html.lt [style*=\"color: #4ade80\"],html.lt [style*=\"color:#86efac\"],html.lt [style*=\"color: #86efac\"]{color:#0E7A4B!important}",
 "html.lt [style*=\"color:#fbbf24\"],html.lt [style*=\"color: #fbbf24\"],html.lt [style*=\"color:#f5c451\"],html.lt [style*=\"color: #f5c451\"],html.lt [style*=\"color:#f2cf69\"],html.lt [style*=\"color: #f2cf69\"],html.lt [style*=\"color:#facc15\"],html.lt [style*=\"color: #facc15\"],html.lt [style*=\"color:#e0a020\"],html.lt [style*=\"color: #e0a020\"],html.lt [style*=\"color:#f59e0b\"],html.lt [style*=\"color: #f59e0b\"],html.lt [style*=\"color:#f2a93c\"],html.lt [style*=\"color: #f2a93c\"],html.lt [style*=\"color:#f2c14e\"],html.lt [style*=\"color: #f2c14e\"],html.lt [style*=\"color:#fde68a\"],html.lt [style*=\"color: #fde68a\"],html.lt [style*=\"color:#ffd76a\"],html.lt [style*=\"color: #ffd76a\"]{color:#8A5A00!important}",
 "html.lt [style*=\"color:#ff9a9d\"],html.lt [style*=\"color: #ff9a9d\"],html.lt [style*=\"color:#ff9a9f\"],html.lt [style*=\"color: #ff9a9f\"],html.lt [style*=\"color:#ff6b72\"],html.lt [style*=\"color: #ff6b72\"],html.lt [style*=\"color:#ff5b63\"],html.lt [style*=\"color: #ff5b63\"],html.lt [style*=\"color:#e0796b\"],html.lt [style*=\"color: #e0796b\"],html.lt [style*=\"color:#ef4444\"],html.lt [style*=\"color: #ef4444\"],html.lt [style*=\"color:#ffb4a6\"],html.lt [style*=\"color: #ffb4a6\"],html.lt [style*=\"color:#ff9b8d\"],html.lt [style*=\"color: #ff9b8d\"],html.lt [style*=\"color:#ff858b\"],html.lt [style*=\"color: #ff858b\"],html.lt [style*=\"color:#f0b0a0\"],html.lt [style*=\"color: #f0b0a0\"],html.lt [style*=\"color:#f87171\"],html.lt [style*=\"color: #f87171\"],html.lt [style*=\"color:#fca5a5\"],html.lt [style*=\"color: #fca5a5\"]{color:#B3261E!important}",
 "html.lt [style*=\"color:#f5f5f7\"],html.lt [style*=\"color: #f5f5f7\"],html.lt [style*=\"color:#c9cbd6\"],html.lt [style*=\"color: #c9cbd6\"],html.lt [style*=\"color:#aaaab4\"],html.lt [style*=\"color: #aaaab4\"],html.lt [style*=\"color:#aaa\"],html.lt [style*=\"color: #aaa\"],html.lt [style*=\"color:#9aa\"],html.lt [style*=\"color: #9aa\"],html.lt [style*=\"color:#d1d5db\"],html.lt [style*=\"color: #d1d5db\"],html.lt [style*=\"color:#e5e7eb\"],html.lt [style*=\"color: #e5e7eb\"],html.lt [style*=\"color:#cbd5e1\"],html.lt [style*=\"color: #cbd5e1\"]{color:#5E6670!important}",
 "html.lt [style*=\"color:#c084fc\"],html.lt [style*=\"color: #c084fc\"],html.lt [style*=\"color:#d8b4fe\"],html.lt [style*=\"color: #d8b4fe\"],html.lt [style*=\"color:#a78bfa\"],html.lt [style*=\"color: #a78bfa\"]{color:#6D28D9!important}",
 "html.lt [style*=\"color:#60a5fa\"],html.lt [style*=\"color: #60a5fa\"],html.lt [style*=\"color:#93c5fd\"],html.lt [style*=\"color: #93c5fd\"],html.lt [style*=\"color:#7dd3fc\"],html.lt [style*=\"color: #7dd3fc\"],html.lt [style*=\"color:#38bdf8\"],html.lt [style*=\"color: #38bdf8\"]{color:#1D4ED8!important}",
 "html.lt #salaryBranchControl .pbc-lines b{color:#1B1F24}",
 "html.lt .pbc-due{color:#0E7A4B}",
 "html.lt .danger-soft{color:#B3261E}",
 "/* شاشة الموظفة: زرار الحضور كبير، والباقي صف واحد متساوي */",
 "html.lt .btnPrimary{display:block;width:100%;min-height:52px;margin-top:8px;border:1px solid #DDD9D1;border-radius:16px;background:#FFFFFF!important;color:#1B1F24;font-family:inherit;font-size:15px;font-weight:800;cursor:pointer}",
 "html.lt #kiosk .top-row{flex-wrap:wrap;gap:8px;align-items:stretch}",
 "html.lt #kiosk .top-row > div:first-child{flex:1 1 100%;margin-bottom:6px}",
 "html.lt #kiosk .top-row .lbBtn{text-align:center;justify-content:center;flex:1 1 0;min-width:0;min-height:54px;margin:0!important;padding:8px 10px!important;font-size:14px!important;font-weight:800;border-radius:16px;background:#FFFFFF;color:#1B1F24;border:1px solid #DDD9D1;box-shadow:none}",
 "html.lt #kiosk .top-row #openAttendance{flex:1 1 100%;order:-1;min-height:68px;font-size:19px!important;background:#0E6655;color:#FFFFFF;border-color:#0E6655}",
 "html.lt #kiosk .top-row > div:first-child{order:-2}",
 "html.lt #empGrid:not(:empty)::before{content:'اضغطي على اسمك عشان تسجّلي فاتورة';grid-column:1/-1;font-size:13px;font-weight:700;color:#5E6670}"
];
  var st = document.createElement('style'); st.id = 'salesLightTheme'; st.textContent = CSS.join('\n');
  (document.head || document.documentElement).appendChild(st);
  document.documentElement.classList.add('lt');
  /* الأزرار اللي خلفيتها اللون الأساسي (كان دهبي وعليه كتابة غامقة) بقت خضرا → الكتابة لازم تبقى بيضا.
     بنلفّ على قواعد الـCSS الموجودة ونضيف قاعدة مقابلة، بدل قايمة أسماء تتنسى مع أول زرار جديد. */
  function fixAccentText(){
    try{
      var extra = [];
      Array.prototype.forEach.call(document.styleSheets, function(sh){
        var rules; try{ rules = sh.cssRules; }catch(e){ return; }
        Array.prototype.forEach.call(rules || [], function(r){
          if(!r.selectorText || !r.style || sh.ownerNode === st) return;
          var bg = (r.style.getPropertyValue('background') || '') + ' ' + (r.style.getPropertyValue('background-color') || '');
          if(bg.indexOf('var(--gold)') < 0 || /gradient/.test(bg)) return;
          r.selectorText.split(',').forEach(function(sel){ sel = sel.trim(); if(sel && sel.indexOf('html.lt') < 0) extra.push('html.lt ' + sel.replace(/^html\s+|^:root\s+/, '')); });
        });
      });
      if(extra.length){ var s2 = document.createElement('style'); s2.id = 'salesLightAccent'; s2.textContent = extra.join(',') + '{color:#FFFFFF}'; document.head.appendChild(s2); }
    }catch(e){}
  }
  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fixAccentText); else fixAccentText();
})();
