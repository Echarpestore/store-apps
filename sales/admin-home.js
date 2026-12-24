/* ============================================================
   🧭 لوحة التحكم الجديدة — v1 (قرار المالك 28-11-2026: «محتاج تطوير وسهولة استخدام»)
   قبل كده: كل قسم بيفتح 6–10 بانلات ورا بعض في صفحة طويلة.
   دلوقتي: الرئيسية (بحث + «مستني مراجعتك» + 5 أقسام) ← قايمة القسم ← بانل واحد بس مفتوح، وزرار رجوع.
   طبقة عرض فقط: البانلات نفسها وأزرارها وحساباتها زي ما هي.
   🔐 بنشتغل بالـclass `sales-panel-hidden` بس — عمرنا ما بنلمس style.display، فالبانل الممنوع على الدور بيفضل مخفي.
   ============================================================ */
(function(){
  'use strict';
  var IC = {
    team: '<circle cx="9" cy="8" r="3.5"></circle><path d="M2.5 19c.6-3.2 3.2-5 6.5-5s5.9 1.8 6.5 5"></path><circle cx="17.5" cy="9" r="2.5"></circle><path d="M17 14c2.4.2 4 1.6 4.5 4"></path>',
    att: '<circle cx="12" cy="12" r="8.5"></circle><path d="M12 7.5V12l3 2"></path>',
    money: '<rect x="3" y="6" width="18" height="12" rx="2.5"></rect><circle cx="12" cy="12" r="2.5"></circle>',
    perf: '<circle cx="12" cy="12" r="8.5"></circle><circle cx="12" cy="12" r="4.5"></circle><circle cx="12" cy="12" r="1"></circle>',
    set: '<path d="M4 7h10M18 7h2M4 12h3M11 12h9M4 17h12"></path><circle cx="16" cy="7" r="2"></circle><circle cx="9" cy="12" r="2"></circle><circle cx="18" cy="17" r="2"></circle>',
    search: '<circle cx="11" cy="11" r="7"></circle><path d="M20 20l-3.5-3.5"></path>',
    back: '<path d="M9 6l6 6-6 6"></path>', go: '<path d="M15 6l-6 6 6 6"></path>'
  };
  function svg(k, size){ return '<svg aria-hidden="true" width="' + (size||22) + '" height="' + (size||22) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + IC[k] + '</svg>'; }
  var GROUPS = [
    { key:'team',  label:'الموظفين',  sub:'إضافة · المواعيد · إنهاء خدمة' },
    { key:'att',   label:'الحضور',    sub:'الإذن · الشيفتات · رصيد الوقت' },
    { key:'money', label:'الفلوس',    sub:'الرواتب · السلف · العمولة · الخصومات' },
    { key:'perf',  label:'الأداء',    sub:'التارجت · التقييم · المهام · التقارير' },
    { key:'set',   label:'الإعدادات', sub:'الفرع · الأكواد · بصمة الوش' }
  ];
  var OLD_TO_NEW = { team:'team', approvals:'att', payroll:'money', performance:'perf', settings:'set' };
  var REVIEW = [
    { id:'leaveBadge', label:'طلبات إذن' }, { id:'issuesBadge', label:'مخالفات' }, { id:'regPendBadge', label:'موظفين جداد' },
    { id:'pendingBadge', label:'مهام للمراجعة' }, { id:'staffOrdersBadge', label:'أوردرات موظفين' }
  ];

  function esc(s){ return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){ return ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]; }); }
  /* عنوان البانل من غير إيموجي ولا عدّادات */
  function cleanTitle(raw){
    return String(raw || '').replace(/[^؀-ۿA-Za-z0-9()+٪%\s]/g, ' ').replace(/\s+/g, ' ').trim().replace(/\s\d+$/, '').trim();
  }
  /* الترتيب مهم: الإعدادات الأول (أي «إعدادات …») · بعدين الحضور · الفلوس · الموظفين · والباقي أداء */
  function groupOfTitle(t){
    t = String(t || '');
    if(/إعدادات|كود المدير|إدارة الفروع|Face/i.test(t)) return 'set';
    if(/الإذن|مخالفات|الشيفتات|أوفرتايم|رصيد الوقت|سجل الحضور/.test(t)) return 'att';
    if(/الرواتب|السلف|عمول|الخصومات|ميزانية|أوردرات الموظفين/.test(t)) return 'money';
    if(/فريق العمل|موظف جديد|طلبات تسجيل|مواعيد|إنهاء خدمة|المغادرين|دعوة|نظرة عامة/.test(t)) return 'team';
    return 'perf';
  }
  window.salesAdminHomeGroupOf = groupOfTitle;
  window.salesAdminHomeCleanTitle = cleanTitle;

  var view = { type:'home' }, query = '', depth = 0;
  function admin(){ return document.getElementById('admin'); }
  function panels(){
    var a = admin(); if(!a) return [];
    return Array.prototype.filter.call(a.children || [], function(x){ return x.classList && x.classList.contains('panel'); });
  }
  function allowed(p){ return p.dataset.roleHidden !== '1' && p.style.display !== 'none'; }
  function titleOf(p){ var h = p.querySelector('h3,h4,.emp-hub-title'); return cleanTitle(p.dataset.salesTitle || (h && h.textContent) || '') || 'قسم'; }
  /* جوه القسم: الشغل اليومي فوق، والسجلات (سجل …) تحت */
  function isLog(p){ return /^سجل/.test(titleOf(p)); }
  function sorted(list){ return list.filter(function(x){ return !isLog(x.p); }).concat(list.filter(function(x){ return isLog(x.p); })); }
  function groupOf(p){ return groupOfTitle(titleOf(p)); }
  function num(id){ var el = document.getElementById(id); if(!el) return 0; var n = Number(String(el.textContent || '').replace(/[^\d]/g, '')); return isFinite(n) ? n : 0; }
  function panelBadge(p){ var n = 0; REVIEW.forEach(function(r){ var el = document.getElementById(r.id); if(el && p.contains(el)) n += num(r.id); }); return n; }
  function panelOfBadge(id){ var el = document.getElementById(id); if(!el) return null; return panels().filter(function(p){ return p.contains(el); })[0] || null; }

  function host(){
    var a = admin(); if(!a) return null;
    var h = document.getElementById('sahHost');
    if(!h){ h = document.createElement('div'); h.id = 'sahHost'; var ux = document.getElementById('salesAdminUx'); a.insertBefore(h, ux || a.children[1] || null); }
    return h;
  }
  function rowHtml(p, i){
    var b = panelBadge(p);
    return '<button type="button" class="sah-row" data-sah-panel="' + i + '"><span class="sah-row-t">' + esc(titleOf(p)) + '</span>' +
      (b > 0 ? '<span class="sah-badge">' + b + '</span>' : '') + '<span class="sah-chev">' + svg('go', 18) + '</span></button>';
  }
  function render(){
    var h = host(); if(!h) return; var ps = panels();
    var html = '';
    if(view.type === 'home'){
      html += '<label class="sah-search">' + svg('search', 20) + '<input id="sahSearch" type="search" autocomplete="off" placeholder="دوّر: سلفة، تارجت، مواعيد…" aria-label="بحث" value="' + esc(query) + '"></label>';
      if(query.trim()){
        var q = query.trim().toLowerCase();
        var all = ps.map(function(p, i){ return { p:p, i:i }; }).filter(function(x){ return allowed(x.p); });
        var textOf = function(x){ return (titleOf(x.p) + ' ' + String(x.p.textContent || '').slice(0, 600)).toLowerCase(); };
        var hit = all.filter(function(x){ return textOf(x).indexOf(q) >= 0; });
        /* ⌨️ الكيبورد على اللغة الغلط: نتايج اللي اتكتب الأول، وبعدها نفس الضغطات على اللغة التانية */
        var alt = typeof window.kbSwap === 'function' ? window.kbSwap(q) : '';
        if(alt){ var more = all.filter(function(x){ return hit.indexOf(x) < 0 && textOf(x).indexOf(alt) >= 0; }); if(more.length){ html += '<div class="sah-kb">نتايج لـ: ' + esc(alt) + '</div>'; hit = hit.concat(more); } }
        html += '<div class="sah-card">' + (hit.length ? hit.map(function(x){ return rowHtml(x.p, x.i); }).join('') : '<div class="sah-empty">مفيش نتيجة. جرّب كلمة أبسط زي: راتب، حضور، سلفة.</div>') + '</div>';
      }else{
        var rev = REVIEW.map(function(r){ var p = panelOfBadge(r.id); return { r:r, n: (p && allowed(p)) ? num(r.id) : 0, i: p ? ps.indexOf(p) : -1 }; }).filter(function(x){ return x.n > 0 && x.i >= 0; });
        if(rev.length) html += '<div class="sah-review"><div class="sah-review-h">مستني مراجعتك</div><div class="sah-review-g">' + rev.map(function(x){
          return '<button type="button" data-sah-panel="' + x.i + '"><b>' + x.n + '</b><span>' + esc(x.r.label) + '</span></button>'; }).join('') + '</div></div>';
        html += '<div class="sah-card">' + GROUPS.map(function(g){
          var mine = ps.filter(function(p){ return allowed(p) && groupOf(p) === g.key; }); if(!mine.length) return '';
          var b = mine.reduce(function(n, p){ return n + panelBadge(p); }, 0);
          return '<button type="button" class="sah-group" data-sah-group="' + g.key + '"><span class="sah-ico">' + svg(g.key) + '</span><span class="sah-group-t"><b>' + g.label + '</b><small>' + g.sub + '</small></span>' +
            (b > 0 ? '<span class="sah-badge">' + b + '</span>' : '') + '<span class="sah-chev">' + svg('go', 18) + '</span></button>';
        }).join('') + '</div>';
      }
    }else if(view.type === 'group'){
      var g = GROUPS.filter(function(x){ return x.key === view.key; })[0] || GROUPS[0];
      html += '<div class="sah-bar"><button type="button" class="sah-back" data-sah-back="1" aria-label="رجوع">' + svg('back', 20) + '</button><div class="sah-bar-t"><b>' + g.label + '</b></div></div>';
      var list = ps.map(function(p, i){ return { p:p, i:i }; }).filter(function(x){ return allowed(x.p) && groupOf(x.p) === g.key; });
      list = sorted(list);
      html += '<div class="sah-card">' + (list.length ? list.map(function(x){ return rowHtml(x.p, x.i); }).join('') : '<div class="sah-empty">مفيش حاجة هنا.</div>') + '</div>';
    }else{
      var cur = ps[view.index];
      var gg = cur ? (GROUPS.filter(function(x){ return x.key === groupOf(cur); })[0] || GROUPS[0]) : GROUPS[0];
      html += '<div class="sah-bar"><button type="button" class="sah-back" data-sah-back="1" aria-label="رجوع">' + svg('back', 20) + '</button><div class="sah-bar-t"><small>' + gg.label + '</small><b>' + esc(cur ? titleOf(cur) : '') + '</b></div></div>';
    }
    var keepFocus = document.activeElement && document.activeElement.id === 'sahSearch';
    h.innerHTML = html;
    if(keepFocus){ var s = document.getElementById('sahSearch'); if(s){ s.focus(); try{ s.setSelectionRange(s.value.length, s.value.length); }catch(e){} } }
    apply();
  }
  /* بانل واحد بس ظاهر (أو ولا واحد في الرئيسية/القايمة) */
  function apply(){
    var ps = panels();
    ps.forEach(function(p, i){
      var show = view.type === 'panel' && i === view.index && allowed(p);
      var was = p.classList.contains('sales-panel-hidden');
      if(was === show) p.classList.toggle('sales-panel-hidden', !show);
      /* ⚡ البند بيترسم لما يتفتح، ويتفضّى لما يتقفل (sales-app.js) */
      if(show && was && window.salesPanelShown) window.salesPanelShown(p);
      if(!show && !was && window.salesPanelHidden) window.salesPanelHidden(p);
      p.classList.remove('sales-search-match');
      /* البانلات القديمة «مطوية» (أكورديون) — البند المفتوح لازم يبان محتواه على طول من غير ضغطة زيادة */
      if(show) markHelp(p);
      if(show && p.classList.contains('collapsed')){ p.classList.remove('collapsed'); var hd = p.querySelector('h3'); if(hd) hd.classList.add('open'); }
    });
    var a = admin(); if(a && !a.classList.contains('sah-on')) a.classList.add('sah-on');   /* مهم: add على class موجود بيسجّل mutation برضه → لفّة لا نهائية مع المراقبين */
  }
  /* فقرات الشرح الطويلة (نص بس، من غير أزرار/خانات/ids) → سطرين + «المزيد». class بس — مفيش تغيير في المحتوى */
  function markHelp(p){
    try{
      Array.prototype.forEach.call(p.querySelectorAll(':scope > p, :scope > div, :scope > small, :scope > div > p, :scope > div > small'), function(el){
        if(el.classList.contains('sah-help') || el.id || el.dataset.sahNoHelp) return;
        if(el.querySelector('button,input,select,textarea,a,table,details,img,[id],[data-act],div')) return;
        if(String(el.textContent || '').trim().length < 140) return;
        el.classList.add('sah-help');
      });
    }catch(e){}
  }
  function top(){ var a = admin(); try{ if(a) a.scrollTop = 0; }catch(e){} }
  function push(){ depth++; try{ history.pushState({ sah: depth }, ''); }catch(e){} }
  function goHome(){ view = { type:'home' }; query = ''; depth = 0; render(); top(); }
  function openGroup(key, noPush){ view = { type:'group', key:key }; if(!noPush) push(); render(); top(); }
  function openPanel(i, noPush){
    var ps = panels(); var p = ps[i]; if(!p || !allowed(p)) return;
    view = { type:'panel', index:i, from: view.type === 'group' ? view.key : null }; if(!noPush) push(); render(); top();
    try{ if(/Funnel/i.test(p.dataset.salesTitle || '') && typeof window.salesFunnelLoad === 'function') window.salesFunnelLoad(false); }catch(e){}
  }
  function up(){
    if(view.type === 'panel'){ if(view.from) view = { type:'group', key:view.from }; else view = { type:'home' }; }
    else view = { type:'home' };
    render(); top();
  }
  window.salesAdminHome = { home: goHome, group: openGroup, panel: openPanel, back: up, state: function(){ return JSON.parse(JSON.stringify(view)); } };


  var CSS = [
    /* 🎨 الشكل الجديد (فاتح + أخضر) — جوه لوحة التحكم بس، شاشة الموظفين زي ما هي */
    '#admin.sah-on{--bg:#F4F2EE;--panel:#FFFFFF;--panel2:#F1EEE8;--ink:#1B1F24;--sub:#5E6670;--line:#DDD9D1;--gold:#0E6655;--gold-dim:#9CC7BC;--good:#0E6655;--bad:#B3261E;background:#F4F2EE;color:#1B1F24}',
    '#admin.sah-on .admin-top{background:#F4F2EE;backdrop-filter:none;border-bottom:1px solid #DDD9D1}',
    /* v2: محتوى كل بند بقى فاتح زي باقي الشاشة. الألوان الفاتحة اللي كانت مكتوبة للخلفية الغامقة بتتحوّل لدرجة غامقة مقروءة.
       اتراجعت بفحص تباين آلي على كل بانل ببيانات (tests/test-sales-admin-light-v2.js). */
    '#admin.sah-on > .panel{--bg:#F4F2EE;--panel:#FFFFFF;--panel2:#F1EEE8;--ink:#1B1F24;--sub:#5E6670;--line:#DDD9D1;--gold:#0E6655;--gold-dim:#9CC7BC;--good:#0E7A4B;--bad:#B3261E;background:#FFFFFF;color:#1B1F24;border:1px solid #E7E3DB;box-shadow:none;border-radius:20px}',
    '#admin.sah-on > .panel .add-form button,#admin.sah-on > .panel [style*="background:var(--gold)"],#admin.sah-on > .panel [style*="background: var(--gold)"]{color:#FFFFFF!important}',
    '#admin.sah-on > .panel [style*="color:#5ec88a"],#admin.sah-on > .panel [style*="color: #5ec88a"],#admin.sah-on > .panel [style*="color:#49db7e"],#admin.sah-on > .panel [style*="color: #49db7e"],#admin.sah-on > .panel [style*="color:#3fb950"],#admin.sah-on > .panel [style*="color: #3fb950"],#admin.sah-on > .panel [style*="color:#35d26f"],#admin.sah-on > .panel [style*="color: #35d26f"],#admin.sah-on > .panel [style*="color:#7de0a7"],#admin.sah-on > .panel [style*="color: #7de0a7"],#admin.sah-on > .panel [style*="color:#22c55e"],#admin.sah-on > .panel [style*="color: #22c55e"]{color:#0E7A4B!important}',
    '#admin.sah-on > .panel [style*="color:#fbbf24"],#admin.sah-on > .panel [style*="color: #fbbf24"],#admin.sah-on > .panel [style*="color:#f5c451"],#admin.sah-on > .panel [style*="color: #f5c451"],#admin.sah-on > .panel [style*="color:#f2cf69"],#admin.sah-on > .panel [style*="color: #f2cf69"],#admin.sah-on > .panel [style*="color:#facc15"],#admin.sah-on > .panel [style*="color: #facc15"],#admin.sah-on > .panel [style*="color:#e0a020"],#admin.sah-on > .panel [style*="color: #e0a020"],#admin.sah-on > .panel [style*="color:#f59e0b"],#admin.sah-on > .panel [style*="color: #f59e0b"],#admin.sah-on > .panel [style*="color:#f2a93c"],#admin.sah-on > .panel [style*="color: #f2a93c"],#admin.sah-on > .panel [style*="color:#f2c14e"],#admin.sah-on > .panel [style*="color: #f2c14e"]{color:#8A5A00!important}',
    '#admin.sah-on > .panel [style*="color:#ff9a9d"],#admin.sah-on > .panel [style*="color: #ff9a9d"],#admin.sah-on > .panel [style*="color:#ff9a9f"],#admin.sah-on > .panel [style*="color: #ff9a9f"],#admin.sah-on > .panel [style*="color:#ff6b72"],#admin.sah-on > .panel [style*="color: #ff6b72"],#admin.sah-on > .panel [style*="color:#ff5b63"],#admin.sah-on > .panel [style*="color: #ff5b63"],#admin.sah-on > .panel [style*="color:#e0796b"],#admin.sah-on > .panel [style*="color: #e0796b"],#admin.sah-on > .panel [style*="color:#ef4444"],#admin.sah-on > .panel [style*="color: #ef4444"],#admin.sah-on > .panel [style*="color:#ffb4a6"],#admin.sah-on > .panel [style*="color: #ffb4a6"],#admin.sah-on > .panel [style*="color:#ff9b8d"],#admin.sah-on > .panel [style*="color: #ff9b8d"],#admin.sah-on > .panel [style*="color:#ff858b"],#admin.sah-on > .panel [style*="color: #ff858b"],#admin.sah-on > .panel [style*="color:#f0b0a0"],#admin.sah-on > .panel [style*="color: #f0b0a0"]{color:#B3261E!important}',
    '#admin.sah-on > .panel [style*="color:#f5f5f7"],#admin.sah-on > .panel [style*="color: #f5f5f7"],#admin.sah-on > .panel [style*="color:#c9cbd6"],#admin.sah-on > .panel [style*="color: #c9cbd6"],#admin.sah-on > .panel [style*="color:#aaaab4"],#admin.sah-on > .panel [style*="color: #aaaab4"],#admin.sah-on > .panel [style*="color:#aaa"],#admin.sah-on > .panel [style*="color: #aaa"],#admin.sah-on > .panel [style*="color:#9aa"],#admin.sah-on > .panel [style*="color: #9aa"]{color:#5E6670!important}',
    '#admin.sah-on > .panel [style*="linear-gradient(180deg,var(--gold)"]{background:#0E6655!important;color:#FFFFFF!important}',
    '#admin.sah-on > .panel #salaryBranchControl .pbc-lines b{color:#1B1F24}','#admin.sah-on > .panel .pbc-due{color:#0E7A4B}','#admin.sah-on > .panel .danger-soft{color:#B3261E}',
    '#admin.sah-on .sales-admin-shell,#admin.sah-on #salesAdminSectionLabel,#admin.sah-on #salesAdminEmpty,#admin.sah-on #salesAdminUx{display:none!important}',
    '#admin.sah-on .admin-top select{background:#FFFFFF;color:#1B1F24;border-color:#DDD9D1}',
    '#sahHost{margin:0 0 12px;display:flex;flex-direction:column;gap:12px;font-family:inherit}',
    '.sah-search{height:48px;border-radius:16px;border:1px solid #DDD9D1;background:#FFFFFF;display:flex;align-items:center;gap:10px;padding:0 14px;color:#5E6670}',
    '.sah-search input{flex:1;min-width:0;border:0!important;outline:0;background:transparent!important;font-family:inherit;font-size:15px;color:#1B1F24;padding:0}',
    '.sah-card{background:#FFFFFF;border:1px solid #E7E3DB;border-radius:20px;padding:4px 16px;display:flex;flex-direction:column}',
    '.sah-group,.sah-row{display:flex;align-items:center;gap:14px;width:100%;min-height:56px;padding:12px 0;border:0;border-top:1px solid #EEEBE5;background:transparent;color:#1B1F24;font-family:inherit;text-align:right;cursor:pointer}',
    '.sah-card > button:first-child{border-top:0}',
    '.sah-ico{width:44px;height:44px;flex:0 0 44px;border-radius:14px;background:#E4F2EE;color:#0E6655;display:flex;align-items:center;justify-content:center}',
    '.sah-group-t{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}.sah-group-t b{font-size:16px;font-weight:800}.sah-group-t small{font-size:13px;color:#5E6670}',
    '.sah-row-t{flex:1;min-width:0;font-size:15px;font-weight:700}',
    '.sah-chev{color:#5E6670;display:flex}',
    '.sah-badge{font-size:12px;font-weight:800;background:#FFF0D2;color:#7A4B00;padding:2px 9px;border-radius:10px}',
    '.sah-review{background:#FFF0D2;border-radius:20px;padding:14px 16px;display:flex;flex-direction:column;gap:10px}',
    '.sah-review-h{font-size:15px;font-weight:800;color:#5C3800}',
    '.sah-review-g{display:grid;grid-template-columns:repeat(auto-fit,minmax(96px,1fr));gap:8px}',
    '.sah-review-g button{min-height:64px;border:0;border-radius:14px;background:#FFFFFF;color:#1B1F24;font-family:inherit;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;cursor:pointer}',
    '.sah-review-g b{font-size:20px;font-weight:800}.sah-review-g span{font-size:12px;color:#5E6670}',
    '.sah-bar{display:flex;align-items:center;gap:12px}',
    '.sah-back{width:44px;height:44px;flex:0 0 44px;border-radius:22px;border:1px solid #DDD9D1;background:#FFFFFF;color:#1B1F24;display:flex;align-items:center;justify-content:center;cursor:pointer}',
    '.sah-bar-t{display:flex;flex-direction:column;min-width:0}.sah-bar-t b{font-size:20px;font-weight:800}.sah-bar-t small{font-size:12px;color:#5E6670}',
    '#admin.sah-on > .panel .chev{display:none}',
    /* العنوان ظاهر فوق في شريط الرجوع — مش محتاج يتكرر جوه البانل */
    '#admin.sah-on > .panel > h3:first-child{display:none}',
    /* «كلام كتير»: الشرح الطويل بيبان سطرين، واضغط عليه يتفتح */
    '.sah-help{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;cursor:pointer;position:relative}',
    '.sah-help.open{display:block}',
    '.sah-help:not(.open)::after{content:"المزيد";position:absolute;left:0;bottom:0;padding:0 0 0 2px;background:#FFFFFF;color:#0E6655;font-weight:800;box-shadow:8px 0 8px 8px #FFFFFF}',
    '.sah-kb{font-size:12px;font-weight:800;color:#7A4B00;background:#FFF0D2;border-radius:12px;padding:6px 12px}',
    '.sah-empty{padding:18px 0;text-align:center;color:#5E6670;font-size:14px}'
  ].join('\n');
  function ensureStyle(){ if(document.getElementById('sahStyle')) return; var st = document.createElement('style'); st.id = 'sahStyle'; st.textContent = CSS; document.head.appendChild(st); }

  function onClick(e){
    var hp = e.target && e.target.closest ? e.target.closest('.sah-help') : null; if(hp){ hp.classList.toggle('open'); return; }
    var t = e.target && e.target.closest ? e.target.closest('[data-sah-panel],[data-sah-group],[data-sah-back]') : null; if(!t) return;
    if(t.dataset.sahBack){ if(depth > 0){ depth--; try{ history.back(); return; }catch(err){} } up(); return; }
    if(t.dataset.sahGroup){ openGroup(t.dataset.sahGroup); return; }
    if(t.dataset.sahPanel != null){ openPanel(Number(t.dataset.sahPanel)); }
  }
  function onInput(e){ if(e.target && e.target.id === 'sahSearch'){ query = e.target.value; render(); } }

  function init(){
    var a = admin(); if(!a || a.dataset.sahReady === '1') return; a.dataset.sahReady = '1';
    ensureStyle(); host();
    /* الضغط على عنوان البانل كان بيطويه — في الشكل الجديد مفيش طيّ (الرجوع بالزرار) */
    a.addEventListener('click', function(e){ var t = e.target; if(!t || !t.closest) return; var pn = t.closest('#admin > .panel'); if(!pn || !pn.firstElementChild || !pn.firstElementChild.contains(t)) return; if(t.closest('button,a,input,select,textarea,label,[data-act]')) return; e.stopPropagation(); }, true);
    try{ var _h2 = a.querySelector('.admin-top h2'); if(_h2) _h2.textContent = 'لوحة التحكم'; }catch(e){}
    a.addEventListener('click', onClick); a.addEventListener('input', onInput);
    /* الصلاحيات اتطبقت/اتغيرت (بعد الدخول) → القوايم تتحدّث */
    var _sync = window.syncSalesAdminRoleNav; window.syncSalesAdminRoleNav = function(){ var r; try{ r = _sync && _sync.apply(this, arguments); }catch(e){} if(view.type !== 'panel') render(); else apply(); return r; };
    window.addEventListener('popstate', function(){ if(!a.classList.contains('show')) return; if(view.type === 'home') return; if(depth > 0) depth--; up(); });
    /* التنقل القديم (showAdminTab / أزرار قديمة) بيتحوّل لقايمة القسم الجديدة */
    var tries = 0, t = setInterval(function(){
      tries++;
      if(typeof window.showSalesAdminSection === 'function' && !window.showSalesAdminSection.__sah){
        clearInterval(t);
        var old = window.showSalesAdminSection;
        var w = function(section, fromHistory){ var r = old(section, fromHistory); var k = OLD_TO_NEW[section]; if(k) openGroup(k, true); else goHome(); return r; };
        w.__sah = true; window.showSalesAdminSection = w;
      }else if(tries > 60) clearInterval(t);
    }, 100);
    if(typeof MutationObserver === 'function'){
      /* كل ما لوحة التحكم تتفتح: ابدأ من الرئيسية (الطبقة القديمة بتفتح قسم كامل — بنرجّعها للرئيسية بعدها) */
      var wasShown = a.classList.contains('show');
      new MutationObserver(function(){ var now = a.classList.contains('show'); if(now && !wasShown) goHome(); else if(now) apply(); wasShown = now; }).observe(a, { attributes:true, attributeFilter:['class'] });
      /* العدّادات بتتغير → الرئيسية/القايمة تتحدّث (مش وإنت بتكتب في البحث) */
      var mo = new MutationObserver(function(){ if(view.type !== 'panel' && !(document.activeElement && document.activeElement.id === 'sahSearch')) render(); });
      REVIEW.forEach(function(r){ var el = document.getElementById(r.id); if(el) mo.observe(el, { childList:true, characterData:true, subtree:true }); });
    }
    goHome();
  }
  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function(){ setTimeout(init, 0); }); else setTimeout(init, 0);
})();
