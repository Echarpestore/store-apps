/* ============================================================
   💌 friend-ref-app.js — v1 — «ادعي صاحبتك» في تطبيق العميلات (إيشارب · Glow)
   ------------------------------------------------------------
   كارت على الرئيسية + شاشة فيها كود الدعوة (نسخ · واتساب · مشاركة) وعدد اللي دعيتيهم،
   وخانة «عندك كود من صاحبتك؟» للعميلة الجديدة.
   · الكود والهدية (نقط أو رصيد) من السيرفر بس (دالة friendRef + onSaleForReferral). هنا عرض بس.
   · لينك الدعوة: …/loyalty/?ref=CODE — بيتحفظ على الجهاز ويتفعّل لوحده بعد الدخول.
   · مقفول لحد ما المالك يفتحه من شاشة برنامج الولاء في الكاشير (welcome[brand].friendOn).
   الاستعمال: FriendRef.init({ brand, brandName, appUrl, call, getCfg, getCustomer, toast, rerender })
     call(action, data) → Promise(نتيجة الدالة) · getCfg() → loyaltyCfg.welcome[brand]
   ============================================================ */
(function(){
'use strict';
var S = { brand:'echarpe', brandName:'إيشارب', appUrl:'', call:null, getCfg:null, getCustomer:null, toast:null, rerender:null,
  info:null, loading:false, err:'', claiming:false, claimTried:false };
var LS = 'fr_pending_v1_';
var ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function esc(s){ return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){ return { '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]; }); }
function normCode(raw){
  var s = String(raw || '').toUpperCase().replace(/[\s-]/g, '');
  if(s.length !== 6) return '';
  for(var i = 0; i < s.length; i++) if(ABC.indexOf(s[i]) < 0) return '';
  return s;
}
function cfg(){
  var w = {}; try{ w = (S.getCfg && S.getCfg()) || {}; }catch(e){}
  var inviter = Math.max(0, Math.round(Number(w.friendPts) || 0)), friend = Math.max(0, Math.round(Number(w.friendNewPts) || 0));
  var unit = w.friendUnit === 'credit' ? 'credit' : 'points';
  var days = Math.max(1, Math.round(Number(w.friendDays) || 60));
  return { on: w.friendOn === true && (inviter > 0 || friend > 0), unit: unit, days: days, inviter: inviter, friend: friend, min: Math.max(0, Number(w.friendMin) || 0) };
}
/* 50 ج.م رصيد · أو 30 نقطة */
function gw(f, n){ return f.unit === 'credit' ? n + ' ج.م رصيد' : n + ' نقطة'; }
function cust(){ try{ return (S.getCustomer && S.getCustomer()) || null; }catch(e){ return null; } }
function toast(m, bad){ try{ if(S.toast) S.toast(m, bad); }catch(e){} }
function lsGet(){ try{ return localStorage.getItem(LS + S.brand) || ''; }catch(e){ return ''; } }
function lsSet(v){ try{ if(v) localStorage.setItem(LS + S.brand, v); else localStorage.removeItem(LS + S.brand); }catch(e){} }

/* لينك الدعوة ?ref=CODE — بنحفظه قبل الدخول، ونشيله من العنوان */
function capture(){
  try{
    var q = new URLSearchParams(location.search), c = normCode(q.get('ref'));
    if(!c) return '';
    lsSet(c); q.delete('ref');
    var rest = q.toString(); history.replaceState(history.state, '', location.pathname + (rest ? '?' + rest : ''));
    return c;
  }catch(e){ return ''; }
}

function css(){
  if(document.getElementById('frCss')) return;
  var st = document.createElement('style'); st.id = 'frCss';
  st.textContent = ''
    + '.fr-card{margin:16px 0 6px;padding:16px;border-radius:22px;background:linear-gradient(135deg,#FFF5F8,#FCE6EE);border:1px solid var(--line,#f1dbe3)}'
    + '.fr-cta{display:flex;align-items:center;gap:13px;width:100%;border:0;background:none;padding:0;font:inherit;color:inherit;text-align:start;cursor:pointer}'
    + '.fr-ic{flex:none;width:52px;height:52px;border-radius:16px;display:grid;place-items:center;font-size:26px;background:#fff;box-shadow:0 8px 18px -12px rgba(160,40,80,.6)}'
    + '.fr-cta b{display:block;font-size:16px;font-weight:800}.fr-cta span{display:block;font-size:12.5px;color:var(--muted,#888);margin-top:3px;line-height:1.55}.fr-cta i{margin-inline-start:auto;font-style:normal;font-size:20px;opacity:.6}'
    + '#frWrap{position:fixed;inset:0;z-index:99981;background:var(--bg,#fff);display:none;flex-direction:column}#frWrap.on{display:flex}'
    + '.fr-hd{display:flex;align-items:center;gap:10px;padding:calc(12px + env(safe-area-inset-top)) 16px 10px}.fr-hd b{font-size:16px;font-weight:800;flex:1}'
    + '.fr-hd button{width:38px;height:38px;border-radius:50%;border:0;background:rgba(0,0,0,.06);font-size:16px;cursor:pointer}'
    + '.fr-bd{flex:1;overflow-y:auto;padding:10px 16px calc(28px + env(safe-area-inset-bottom));max-width:480px;width:100%;margin:0 auto}'
    + '.fr-h{font-size:22px;font-weight:900;line-height:1.35;margin:6px 0 8px;text-wrap:balance}.fr-p{font-size:14px;line-height:1.8;color:var(--muted,#777);margin:0 0 16px}'
    + '.fr-gifts{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:0 0 16px}.fr-gifts div{padding:14px 12px;border-radius:16px;background:#FFF5F8;border:1px solid #f4dbe4;text-align:center}'
    + '.fr-gifts b{display:block;font-size:24px;font-weight:900;font-variant-numeric:tabular-nums}.fr-gifts span{font-size:12px;font-weight:700;color:var(--muted,#888)}'
    + '.fr-code{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:14px 16px;border-radius:18px;border:2px dashed var(--pink,#E27A97);background:#fff;margin:0 0 10px}'
    + '.fr-code b{font-size:28px;font-weight:900;letter-spacing:.18em;direction:ltr;font-family:ui-monospace,Menlo,monospace}'
    + '.fr-code button{flex:none;border:0;border-radius:12px;padding:10px 14px;background:var(--ink,#1a1315);color:#fff;font:inherit;font-size:13.5px;font-weight:800;cursor:pointer}'
    + '.fr-btn{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;padding:15px;margin:0 0 10px;border-radius:16px;border:1.5px solid var(--line,#e8e8e8);background:#fff;font:inherit;font-size:15px;font-weight:800;color:inherit;text-decoration:none;cursor:pointer}'
    + '.fr-btn.wa{background:#1FAF5A;border-color:#1FAF5A;color:#fff}'
    + '.fr-stats{display:flex;gap:8px;margin:14px 0 4px}.fr-stats div{flex:1;padding:10px 6px;border-radius:14px;background:rgba(0,0,0,.04);text-align:center}.fr-stats b{display:block;font-size:19px;font-weight:900;font-variant-numeric:tabular-nums}.fr-stats span{font-size:11.5px;font-weight:700;color:var(--muted,#888)}'
    + '.fr-sec{font-size:15px;font-weight:800;margin:22px 0 8px}'
    + '.fr-claim{display:flex;gap:8px}.fr-claim input{flex:1;min-width:0;padding:13px 14px;border-radius:14px;border:1.5px solid var(--line,#e4e4e4);font:inherit;font-size:17px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;direction:ltr;text-align:center;background:#fff;color:inherit}'
    + '.fr-claim button{flex:none;border:0;border-radius:14px;padding:0 18px;background:var(--pink-deep,#C0577A);color:#fff;font:inherit;font-size:14.5px;font-weight:800;cursor:pointer}'
    + '.fr-note{font-size:12px;line-height:1.75;color:var(--muted,#888);margin:16px 0 0}.fr-err{color:#B3261E;font-size:13px;font-weight:700;margin:8px 0 0}.fr-ok{color:#1E7B45;font-size:13.5px;font-weight:800;margin:8px 0 0}'
    + '.fr-sk{height:62px;border-radius:18px;background:linear-gradient(90deg,#f3eef0,#faf6f7,#f3eef0);background-size:200% 100%;animation:frSk 1.2s infinite linear;margin:0 0 10px}@keyframes frSk{to{background-position:-200% 0}}';
  document.head.appendChild(st);
}

function init(o){
  o = o || {};
  S.brand = o.brand === 'glow' ? 'glow' : 'echarpe';
  S.brandName = o.brandName || (S.brand === 'glow' ? 'Glow' : 'إيشارب');
  S.appUrl = o.appUrl || ''; S.call = o.call || null; S.getCfg = o.getCfg || null; S.getCustomer = o.getCustomer || null;
  S.toast = o.toast || null; S.rerender = o.rerender || null;
  css(); capture();
}

/* بعد الدخول: لو جات من لينك دعوة → نفعّل الكود لوحده (مرة واحدة) */
function autoClaim(){
  var c = cust(), code = lsGet();
  if(!code || !c || S.claimTried || !cfg().on) return;
  if(c['friendBy_' + S.brand]){ lsSet(''); return; }
  S.claimTried = true;
  claim(code, true);
}

function homeHtml(){
  var f = cfg(), c = cust();
  autoClaim();
  if(!f.on || !c) return '';
  css();
  var line = f.inviter > 0
    ? 'أول ما صاحبتك تشتري: ليكي ' + gw(f, f.inviter) + (f.friend > 0 ? ' وليها ' + gw(f, f.friend) : '')
    : 'صاحبتك تاخد ' + gw(f, f.friend) + ' هدية مع أول شراء';
  return '<div class="fr-card"><button class="fr-cta" type="button" onclick="FriendRef.open()"><span class="fr-ic"><svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><rect x="3" y="5.5" width="18" height="13" rx="2.5" fill="none" stroke="#C0577A" stroke-width="1.7"/><path d="M3.8 7l8.2 6 8.2-6" fill="none" stroke="#C0577A" stroke-width="1.7" stroke-linejoin="round"/><path d="M12 17.2s-2.6-1.6-2.6-3.4a1.4 1.4 0 0 1 2.6-.8 1.4 1.4 0 0 1 2.6.8c0 1.8-2.6 3.4-2.6 3.4z" fill="#E27A97"/></svg></span>'
    + '<span><b>ادعي صاحبتك</b><span>' + esc(line) + '</span></span><i>‹</i></button></div>';
}

function wrap(){
  var w = document.getElementById('frWrap');
  if(!w){
    w = document.createElement('div'); w.id = 'frWrap';
    w.innerHTML = '<div class="fr-hd"><b>ادعي صاحبتك 💌</b><button type="button" onclick="FriendRef.close()" aria-label="إغلاق">✕</button></div><div class="fr-bd" id="frBd"></div>';
    document.body.appendChild(w);
  }
  return w;
}
function isOpen(){ var w = document.getElementById('frWrap'); return !!(w && w.classList.contains('on')); }
function open(){
  wrap().classList.add('on'); S.err = '';
  draw();
  if(!S.loading){
    S.loading = true;
    Promise.resolve().then(function(){ return S.call('my_code', {}); })
      .then(function(r){ S.info = r || null; })
      .catch(function(e){ S.err = (e && e.message) || 'النت ضعيف — جرّبي تاني'; })
      .then(function(){ S.loading = false; if(isOpen()) draw(); });
  }
}
function close(){ var w = document.getElementById('frWrap'); if(w) w.classList.remove('on'); if(S.rerender) try{ S.rerender(); }catch(e){} }

function inviteText(code){
  var f = cfg();
  return 'استخدمي كودي ' + code + ' في تطبيق ' + S.brandName + ' 💗'
    + (f.friend > 0 ? ' وخدي ' + gw(f, f.friend) + ' هدية مع أول شراء' + (f.min > 0 ? ' بـ' + Math.round(f.min) + ' ج.م أو أكتر' : '') : '')
    + (S.appUrl ? '\n' + S.appUrl + '?ref=' + code : '');
}

function draw(){
  var b = document.getElementById('frBd'); if(!b) return;
  var f = cfg(), c = cust() || {}, i = S.info;
  var h = '<div class="fr-h">هاتي صاحبتك واكسبوا انتو الاتنين</div>'
    + '<p class="fr-p">ابعتيلها كودك. أول ما تشتري من ' + esc(S.brandName) + (f.min > 0 ? ' بفاتورة ' + Math.round(f.min) + ' ج.م أو أكتر' : '') + '، ' + (f.unit === 'credit' ? 'الرصيد بيتضاف لكم لوحده.' : 'النقط بتتضاف لكم لوحدها.') + '</p>'
    + '<div class="fr-gifts"><div><b>' + f.inviter + '</b><span>' + (f.unit === 'credit' ? 'ج.م ليكي' : 'نقطة ليكي') + '</span></div><div><b>' + f.friend + '</b><span>' + (f.unit === 'credit' ? 'ج.م لصاحبتك' : 'نقطة لصاحبتك') + '</span></div></div>';
  if(i && i.code){
    var txt = inviteText(i.code);
    h += '<div class="fr-code"><b>' + esc(i.code) + '</b><button type="button" onclick="FriendRef.copy()">انسخي</button></div>'
      + '<a class="fr-btn wa" href="https://wa.me/?text=' + encodeURIComponent(txt) + '" target="_blank" rel="noopener">ابعتيه على واتساب</a>'
      + (navigator.share ? '<button class="fr-btn" type="button" onclick="FriendRef.share()">مشاركة بطريقة تانية</button>' : '')
      + '<div class="fr-stats"><div><b>' + (i.invited || 0) + '</b><span>سجّلوا بكودك</span></div><div><b>' + (i.joined || 0) + '</b><span>اشتروا</span></div><div><b>' + (f.unit === 'credit' ? (i.earnedCredit || 0) : (i.earned || 0)) + '</b><span>' + (f.unit === 'credit' ? 'ج.م كسبتيها' : 'نقطة كسبتيها') + '</span></div></div>';
  }else if(S.loading){
    h += '<div class="fr-sk"></div><div class="fr-sk" style="height:52px"></div>';
  }else if(S.err){
    h += '<p class="fr-err">' + esc(S.err) + '</p><button class="fr-btn" type="button" onclick="FriendRef.open()">جرّبي تاني</button>';
  }
  if(!c['friendBy_' + S.brand]){
    h += '<div class="fr-sec">عندك كود من صاحبتك؟</div>'
      + '<div class="fr-claim"><input id="frIn" maxlength="8" autocomplete="off" autocapitalize="characters" placeholder="الكود" value="' + esc(lsGet()) + '">'
      + '<button type="button" id="frGo" onclick="FriendRef.claimInput()">' + (S.claiming ? '...' : 'فعّلي') + '</button></div>'
      + '<div id="frMsg"></div>';
  }else{
    h += '<p class="fr-ok">✓ انتي جيتي بدعوة من صاحبتك' + (f.friend > 0 ? ' — هتاخدي ' + gw(f, f.friend) + ' مع أول شراء' : '') + '</p>';
  }
  h += '<p class="fr-note">' + (f.unit === 'credit'
      ? 'الرصيد بيتضاف مرة واحدة لكل صاحبة جديدة بعد أول فاتورة شراء ليها، وصالح ' + f.days + ' يوم من يوم ما يتضاف — استخدميه في زيارتك الجاية.'
      : 'النقط بتتضاف مرة واحدة لكل صاحبة جديدة بعد أول فاتورة شراء ليها.') + ' الكود للعميلات الجداد اللي لسه ماشترتش.</p>';
  b.innerHTML = h;
}

function copy(){
  var i = S.info; if(!i || !i.code) return;
  var t = inviteText(i.code);
  try{
    navigator.clipboard.writeText(t).then(function(){ toast('اتنسخ — ابعتيه لصاحبتك 💌'); }, function(){ toast('الكود: ' + i.code); });
  }catch(e){ toast('الكود: ' + i.code); }
}
function share(){
  var i = S.info; if(!i || !i.code || !navigator.share) return;
  navigator.share({ text: inviteText(i.code) }).catch(function(){});
}
function msg(t, ok){ var m = document.getElementById('frMsg'); if(m) m.innerHTML = '<p class="' + (ok ? 'fr-ok' : 'fr-err') + '">' + esc(t) + '</p>'; }
function claimInput(){
  var el = document.getElementById('frIn'), code = normCode(el && el.value);
  if(!code){ msg('الكود ٦ حروف وأرقام — راجعيه'); return; }
  claim(code, false);
}
function claim(code, silent){
  if(S.claiming) return;
  S.claiming = true; if(isOpen()) draw();
  Promise.resolve().then(function(){ return S.call('claim', { code: code }); })
    .then(function(r){
      lsSet('');
      var c = cust(); if(c) c['friendBy_' + S.brand] = 'yes';
      var t = 'اتفعّل كود ' + ((r && r.inviter) || 'صاحبتك') + ' 💗' + (r && r.friendPts > 0 ? ' — هتاخدي ' + gw({ unit: r.unit }, r.friendPts) + ' مع أول شراء' : '');
      toast(t);
      S.claiming = false; if(isOpen()) draw(); else if(S.rerender) try{ S.rerender(); }catch(e){}
    })
    .catch(function(e){
      var code2 = e && e.details && e.details.code;
      // كود مش صالح للعميلة دي أصلًا ← منحتفظش بيه
      if(/^(bad_code|self|already|not_new|off)$/.test(code2 || '')) lsSet('');
      S.claiming = false;
      if(isOpen()){ draw(); msg((e && e.message) || 'النت ضعيف — جرّبي تاني'); }
      else if(!silent) toast((e && e.message) || 'النت ضعيف — جرّبي تاني', true);
    });
}

/* لينك الدعوة بيتحفظ أول ما الصفحة تفتح (قبل الدخول وقبل init) */
try{ S.brand = /\/glow(\/|$)/.test(location.pathname) ? 'glow' : 'echarpe'; capture(); }catch(e){}

window.FriendRef = { init: init, homeHtml: homeHtml, open: open, close: close, isOpen: isOpen, copy: copy, share: share, claimInput: claimInput,
  _normCode: normCode, _cfg: cfg, _inviteText: inviteText };
})();
