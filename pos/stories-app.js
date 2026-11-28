/* ============================================================
   📸 stories-app.js — v4 — الستوري و«مختارة ليكي» و🎬 الفيديوهات في تطبيق العميلات
   ------------------------------------------------------------
   · مقفول لحد ما المالك يفتحه من Office 2 (pos_test_settings/stories_cfg → live_<براند>).
   · الستوري = اللي المالك وافق عليها النهارده · «مختارة ليكي» = اللي علّم عليها «تظهر في الرئيسية».
   · «جرّبيها عليكي» بتفتح نفس تجربة الطرحة بتاعة الشات (tryonOverlayOpen) بصورة الستوري.
   · بيقرا مرة واحدة لكل فتحة تطبيق (استعلامين صغيرين — الصور الكبيرة بتتحمّل لما تتفتح بس).
   الاستعمال: StoriesApp.init(db, 'echarpe', rerender) · storiesHtml() · homeHtml()
   ============================================================ */
(function(){
'use strict';
var S = { db:null, brand:'echarpe', rerender:null, live:false, loaded:false, stories:[], home:[], videos:[], idx:0, list:[], timer:null, start:0, paused:0, imgs:{}, seen:{} };
var DUR = 5500, SEEN_KEY = 'stories_seen_v1';
function esc(s){ return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){ return { '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]; }); }
try{ S.seen = JSON.parse(localStorage.getItem(SEEN_KEY) || '{}') || {}; }catch(e){ S.seen = {}; }
function markSeen(id){ S.seen[id] = Date.now(); try{ var keep = {}; Object.keys(S.seen).sort(function(a, b){ return S.seen[b] - S.seen[a]; }).slice(0, 80).forEach(function(k){ keep[k] = S.seen[k]; }); localStorage.setItem(SEEN_KEY, JSON.stringify(keep)); }catch(e){} }

function init(db, brand, rerender, preview){
  S.db = db; S.brand = brand || 'echarpe'; S.rerender = rerender || null; css();
  /* 👀 رقم تجربة (علامة mxPreview على مستند العميلة من Office 2): بتشوف الستوري قبل ما المالك يفتحها للكل */
  S.preview = preview === true;
  db.collection('pos_test_settings').doc('stories_cfg').get().then(function(d){
    var c = d.exists ? (d.data() || {}) : {};
    S.live = c['live_' + S.brand] === true || S.preview;
    if(S.preview && S.rerender) S.rerender();
    if(!S.live){ S.loaded = true; return; }
    return Promise.all([
      db.collection('app_stories').where('status', '==', 'published').where('brand', '==', S.brand).limit(20).get(),
      db.collection('app_stories').where('homeFeed', '==', S.brand).limit(40).get()
    ]).then(function(r){
      var map = function(s){ return s.docs.map(function(x){ return Object.assign({ id: x.id }, x.data()); }); };
      S.stories = map(r[0]).sort(function(a, b){ return (a.approvedAt || 0) - (b.approvedAt || 0); });
      var hf = map(r[1]).sort(function(a, b){ return (b.approvedAt || 0) - (a.approvedAt || 0); });
      // 🎬 الفيديوهات القصيرة (kind:'video') ليها صف لوحدها — والباقي «مختارة ليكي»
      S.videos = hf.filter(function(x){ return x.kind === 'video' && x.videoUrl; });
      S.home = hf.filter(function(x){ return x.kind !== 'video'; });
      S.loaded = true; if(S.rerender) S.rerender();
    });
  }).catch(function(e){ S.loaded = true; console.warn('stories', e && e.code); });
}

/* ---------- 🧱 الأجزاء جوه «بطاقتي» ---------- */
function storiesHtml(){
  if(!S.live || !S.stories.length) return '';
  var unseen = S.stories.filter(function(s){ return !S.seen[s.id]; }).length;
  return '<div class="stv-sec"><div class="stv-h"><b>جديد ' + (S.brand === 'glow' ? 'Glow' : 'إيشارب') + '</b>' + (unseen ? '<span>' + unseen + ' جديدة</span>' : '') + '</div><div class="stv-row">'
    + S.stories.map(function(s, i){ return '<button class="stv-b' + (S.seen[s.id] ? ' seen' : '') + '" onclick="StoriesApp.open(' + i + ')"><span class="stv-ring"><img src="' + s.thumb + '" alt=""></span><small>' + esc(s.title) + '</small></button>'; }).join('')
    + '</div></div>';
}
function homeHtml(){
  if(!S.live) return '';
  return videosHtml() + (S.home.length ? homeRail() : '');
}
function homeRail(){
  return '<div class="stv-sec"><div class="stv-h"><b>مختارة ليكي</b><span>اسحبي ←</span></div><div class="stv-rail">'
    + S.home.map(function(s, i){ var sold = s.online === true && !(Number(s.qtyLeft) > 0); return '<button class="stv-look' + (sold ? ' sold' : '') + '" onclick="StoriesApp.openHome(' + i + ')"><span class="stv-fr"><img src="' + s.thumb + '" alt="" data-stv-home="' + esc(s.id) + '">' + (sold ? '<i>اتباعت</i>' : (s.online === true ? '<i class="on">قطعة واحدة</i>' : '')) + '</span><b>' + esc(s.title || s.productName) + '</b>' + (s.price ? '<small>' + esc(s.price) + ' ج.م</small>' : '') + '</button>'; }).join('')
    + '</div></div>';
}


/* ============================================================
   🎬 الفيديوهات القصيرة (قرار المالك 15-10-2026)
   · صف «فيديوهات» في «بطاقتي» → بتفتح شاشة بالطول زي الريلز (تقلّبي لفوق)
   · على كل فيديو: «اشتريها» بالعدد اللي فاضل (حجز للقطعة — استلام من الفرع أو توصيل)
     ولو مفيش عدد: «اسألي عليها في الشات» · خلصت = «اتباعت»
   ============================================================ */
function videosHtml(){
  if(!S.videos.length) return '';
  rvCss();
  return '<div class="stv-sec"><div class="stv-h"><b>🎬 فيديوهات</b><span>اتفرّجي واشتري</span></div><div class="rv-rail">'
    + S.videos.map(function(v, i){
        var piece = v.online === true, left = Number(v.qtyLeft) || 0;
        var tag = piece ? (left > 0 ? '<i class="on">فاضل ' + left + '</i>' : '<i>اتباعت</i>') : '';
        return '<button class="rv-card' + (piece && left <= 0 ? ' sold' : '') + '" onclick="StoriesApp.openVideo(' + i + ')"><span class="rv-th">' + (v.thumb ? '<img src="' + v.thumb + '" alt="">' : '') + '<em>▶</em>' + tag + '</span><b>' + esc(v.title || v.productName) + '</b>' + (v.price ? '<small>' + esc(v.price) + ' ج.م</small>' : '') + '</button>';
      }).join('')
    + '</div></div>';
}
function rvCss(){
  if(document.getElementById('rvCss')) return;
  var c = document.createElement('style'); c.id = 'rvCss';
  c.textContent = '.rv-rail{display:flex;gap:10px;overflow-x:auto;padding-bottom:6px;scrollbar-width:none;scroll-snap-type:x mandatory}.rv-rail::-webkit-scrollbar{display:none}'
    + '.rv-card{flex:0 0 116px;scroll-snap-align:start;border:0;background:none;padding:0;text-align:right;cursor:pointer;display:flex;flex-direction:column;gap:4px;font:inherit;color:inherit}'
    + '.rv-th{position:relative;display:block;height:206px;border-radius:16px;overflow:hidden;background:#1a1214}.rv-th img{width:100%;height:100%;object-fit:cover}'
    + '.rv-th em{position:absolute;inset:0;display:grid;place-items:center;font-style:normal;color:#fff;font-size:26px;text-shadow:0 2px 10px rgba(0,0,0,.5)}'
    + '.rv-th i{position:absolute;top:8px;right:8px;font-style:normal;font-size:11px;font-weight:800;background:rgba(20,16,18,.78);color:#fff;border-radius:10px;padding:3px 8px}.rv-th i.on{background:rgba(255,255,255,.94);color:#1F161A}'
    + '.rv-card.sold img{filter:grayscale(.7);opacity:.7}.rv-card b{font-size:12.5px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.rv-card small{font-size:12px;color:var(--muted,#8a7f85)}'
    + '#rvWrap{position:fixed;inset:0;z-index:99991;background:#000;color:#fff;display:none}#rvWrap.on{display:block}'
    + '#rvScroll{position:absolute;inset:0;overflow-y:auto;scroll-snap-type:y mandatory;scrollbar-width:none;overscroll-behavior:contain}#rvScroll::-webkit-scrollbar{display:none}'
    + '.rv-sl{position:relative;height:100%;width:100%;scroll-snap-align:start;scroll-snap-stop:always;overflow:hidden;background:#000}'
    + '.rv-sl video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;background:#000}'
    + '.rv-sh{position:absolute;inset:0;background:linear-gradient(180deg,rgba(0,0,0,.4),rgba(0,0,0,0) 20%,rgba(0,0,0,0) 52%,rgba(0,0,0,.78));pointer-events:none}'
    + '.rv-pz{position:absolute;inset:0;display:grid;place-items:center;font-size:56px;opacity:0;transition:opacity .2s;pointer-events:none;text-shadow:0 4px 18px rgba(0,0,0,.5)}.rv-sl.paused .rv-pz{opacity:.9}'
    + '.rv-cp{position:absolute;inset-inline:20px;bottom:calc(150px + env(safe-area-inset-bottom,0px));display:flex;flex-direction:column;gap:4px;pointer-events:none}.rv-cp h3{margin:0;font-size:24px;font-weight:800;line-height:1.25}.rv-cp p{margin:0;font-size:14px;opacity:.92}'
    + '.rv-acts{position:absolute;inset-inline:20px;bottom:calc(28px + env(safe-area-inset-bottom,0px));display:flex;flex-direction:column;gap:8px}'
    + '.rv-buy{height:56px;border-radius:28px;border:0;background:#fff;color:#1F161A;font:800 16px inherit;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:8px}.rv-buy[disabled]{background:rgba(255,255,255,.25);color:#fff;cursor:default}'
    + '.rv-buy.chat{background:rgba(255,255,255,.16);color:#fff;border:1px solid rgba(255,255,255,.55)}'
    + '.rv-how{font-size:12px;opacity:.88;text-align:center;line-height:1.7}'
    + '.rv-top{position:absolute;top:calc(14px + env(safe-area-inset-top,0px));inset-inline:12px;display:flex;justify-content:space-between;align-items:center;z-index:3;pointer-events:none}'
    + '.rv-top button{pointer-events:auto;width:44px;height:44px;border-radius:50%;border:0;background:rgba(0,0,0,.35);color:#fff;font-size:19px;cursor:pointer}'
    + '.rv-left{font-size:12px;font-weight:800;background:rgba(255,255,255,.92);color:#1F161A;border-radius:12px;padding:4px 10px;align-self:flex-start}'
    /* 🎯 منتجات الفيديو بلحظاتها + ورقة الطلب من الشات (video-shop-core) */
    + '.rv-sl.shop .rv-cp{bottom:calc(196px + env(safe-area-inset-bottom,0px))}.rv-sl.shop .rv-cp h3{font-size:19px}.rv-sl.shop .rv-cp p{display:none}'
    + '.rv-items{position:absolute;inset-inline:0;bottom:calc(96px + env(safe-area-inset-bottom,0px));display:flex;gap:9px;overflow-x:auto;padding:4px 20px;scrollbar-width:none;scroll-snap-type:x proximity}.rv-items::-webkit-scrollbar{display:none}'
    + '.rv-chip{flex:0 0 auto;max-width:72%;scroll-snap-align:center;text-align:start;border:1px solid rgba(255,255,255,.35);background:rgba(20,16,18,.55);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);color:#fff;border-radius:16px;padding:9px 13px;font:inherit;cursor:pointer;transition:background .25s,color .25s,transform .25s}'
    + '.rv-chip b{display:block;font-size:13.5px;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.rv-chip small{display:block;font-size:11.5px;opacity:.85;margin-top:2px;white-space:nowrap}'
    + '.rv-chip.on{background:#fff;color:#1F161A;border-color:#fff;transform:translateY(-3px)}'
    + '#voSheet{position:absolute;inset:0;z-index:5;display:none;align-items:flex-end;background:rgba(0,0,0,.45)}#voSheet.on{display:flex}'
    + '.vo-box{width:100%;max-height:86%;overflow-y:auto;background:#fff;color:#1F161A;border-radius:24px 24px 0 0;padding:18px 18px calc(18px + env(safe-area-inset-bottom,0px));animation:voUp .25s ease}@keyframes voUp{from{transform:translateY(30px);opacity:.4}to{transform:none;opacity:1}}'
    + '.vo-h{display:flex;align-items:flex-start;gap:10px;margin-bottom:4px}.vo-h b{flex:1;font-size:18px;font-weight:900;line-height:1.35}.vo-h button{flex:none;width:36px;height:36px;border-radius:50%;border:0;background:#f1edee;font-size:15px;cursor:pointer}'
    + '.vo-pr{font-size:14px;font-weight:700;color:#7a6d72;margin-bottom:6px}.vo-l{font-size:13px;font-weight:800;margin:14px 0 8px}'
    + '.vo-opts{display:flex;flex-wrap:wrap;gap:8px}.vo-o{border:1.5px solid #e6dfe1;background:#fff;color:inherit;border-radius:14px;padding:11px 15px;font:700 14.5px inherit;cursor:pointer}.vo-o.on{background:#1F161A;color:#fff;border-color:#1F161A}'
    + '.vo-q{display:flex;align-items:center;gap:14px}.vo-q button{width:44px;height:44px;border-radius:50%;border:1.5px solid #e6dfe1;background:#fff;font-size:20px;cursor:pointer}.vo-q b{min-width:28px;text-align:center;font-size:19px}'
    + '.vo-go{display:block;width:100%;margin-top:18px;height:56px;border-radius:28px;border:0;background:#1F161A;color:#fff;font:800 16px inherit;cursor:pointer}.vo-go[disabled]{opacity:.35;cursor:default}'
    + '.vo-n{font-size:12px;color:#7a6d72;text-align:center;line-height:1.7;margin-top:10px}';
  document.head.appendChild(c);
}
var RV = { i:0, muted:false, io:null };
function rvEnsure(){
  rvCss();
  var w = document.getElementById('rvWrap'); if(w) return w;
  w = document.createElement('div'); w.id = 'rvWrap'; w.setAttribute('role', 'dialog');
  w.innerHTML = '<div id="rvScroll"></div><div class="rv-top"><button onclick="StoriesApp.closeVideo()" aria-label="إغلاق">✕</button><button id="rvMute" onclick="StoriesApp.muteVideo()" aria-label="الصوت">🔊</button></div>';
  document.body.appendChild(w);
  return w;
}
/* 🎯 منتجات الفيديو (الأساسي + اللي الموظفة حددت لحظاتهم) — بتظهر شرايط فوق الزرار، والشريط بتاع اللحظة الحالية بينوّر */
function VSC(){ return window.VideoShop || null; }
function rvItems(v){ var vs = VSC(); return (vs && vs.isShoppable(v) && typeof window.openChat === 'function') ? vs.itemsOf(v) : []; }
function rvChips(v, i){
  var list = rvItems(v); if(!list.length) return '';
  return '<div class="rv-items" data-i="' + i + '">' + list.map(function(it, k){
    return '<button class="rv-chip' + (k === 0 ? ' on' : '') + '" type="button" data-k="' + k + '" onclick="StoriesApp.pickVideoItem(' + i + ',' + k + ')"><b>' + esc(it.name) + '</b><small>' + (it.price ? esc(it.price) + ' ج.م' : 'اسألي على السعر') + (it.colors.length ? ' · ' + it.colors.length + ' ألوان' : '') + ' · اطلبيها ‹</small></button>';
  }).join('') + '</div>';
}
function rvSlide(v, i){
  var piece = v.online === true, left = Number(v.qtyLeft) || 0, btn, how = '';
  if(piece && left > 0){ btn = '<button class="rv-buy" onclick="StoriesApp.buyVideo(' + i + ')">🛒 اشتريها' + (v.price ? ' · ' + esc(v.price) + ' ج.م' : '') + '</button>'; how = '<div class="rv-how">دوسي «اشتريها» ← اختاري استلام من الفرع أو توصيل للبيت ← أكّدي الطلب · الدفع وانتي بتستلمي</div>'; }
  else if(piece) btn = '<button class="rv-buy" disabled>اتباعت 💔</button>';
  else btn = typeof window.openChat === 'function' ? '<button class="rv-buy chat" onclick="StoriesApp.askVideo(' + i + ')">💬 اسألي عليها في الشات</button>' : '';
  var chips = rvChips(v, i);
  if(chips){ btn = '<button class="rv-buy" onclick="StoriesApp.pickVideoItem(' + i + ',-1)">💬 اطلبي من الشات</button>'; how = ''; }
  return '<section class="rv-sl' + (chips ? ' shop' : '') + '" data-i="' + i + '"><video playsinline loop preload="none"' + (v.thumb ? ' poster="' + v.thumb + '"' : '') + ' data-src="' + esc(v.videoUrl) + '"></video>'
    + '<div class="rv-sh"></div><div class="rv-pz">▶</div>'
    + '<div class="rv-cp">' + (piece && left > 0 ? '<span class="rv-left">' + (left === 1 ? 'آخر قطعة 🔥' : 'فاضل ' + left) + '</span>' : '') + '<h3>' + esc(v.title || v.productName) + '</h3>' + (v.price ? '<p>' + esc(v.price) + ' ج.م</p>' : '') + '</div>'
    + chips + '<div class="rv-acts">' + btn + how + '</div></section>';
}
function openVideo(i){
  var w = rvEnsure(), box = document.getElementById('rvScroll');
  box.innerHTML = S.videos.map(rvSlide).join('');
  w.classList.add('on');
  try{ document.body.style.overflow = 'hidden'; }catch(e){}
  box.querySelectorAll('.rv-sl').forEach(function(sl){
    sl.onclick = function(e){ if(e.target.closest('button')) return; var vd = sl.querySelector('video'); if(vd.paused){ vd.play().catch(function(){}); sl.classList.remove('paused'); } else { vd.pause(); sl.classList.add('paused'); } };
  });
  box.querySelectorAll('.rv-sl.shop').forEach(function(sl){
    var vd = sl.querySelector('video'), k0 = Number(sl.dataset.i), list = rvItems(S.videos[k0]), cur = 0;
    vd.addEventListener('timeupdate', function(){
      var vs = VSC(); if(!vs) return; var a = vs.activeIndex(list, vd.currentTime); if(a === cur) return; cur = a;
      sl.querySelectorAll('.rv-chip').forEach(function(c){ var on = Number(c.dataset.k) === a; c.classList.toggle('on', on); if(on) try{ c.scrollIntoView({ inline:'center', block:'nearest', behavior:'smooth' }); }catch(e){} });
    });
  });
  if(RV.io) RV.io.disconnect();
  RV.io = 'IntersectionObserver' in window ? new IntersectionObserver(function(es){ es.forEach(function(e){ if(e.isIntersecting && e.intersectionRatio > 0.6) rvPlay(Number(e.target.dataset.i)); }); }, { root: box, threshold: [0.6] }) : null;
  if(RV.io) box.querySelectorAll('.rv-sl').forEach(function(sl){ RV.io.observe(sl); });
  var target = box.querySelector('.rv-sl[data-i="' + i + '"]'); if(target) box.scrollTop = target.offsetTop;
  rvPlay(i);
}
function rvPlay(i){
  RV.i = i; var box = document.getElementById('rvScroll'); if(!box) return;
  box.querySelectorAll('.rv-sl').forEach(function(sl){
    var k = Number(sl.dataset.i), vd = sl.querySelector('video');
    if(Math.abs(k - i) <= 1 && !vd.getAttribute('src')){ vd.src = vd.dataset.src; vd.preload = 'auto'; }   // الحالي واللي جنبه بس
    /* ✂️ المونتاج: المقطع اللي الموظفة قصّته بس (بيلف جوّاه) · «من غير صوت» بيفضل صامت */
    var vv = S.videos[k], tr = (VSC() && vv) ? VSC().trimOf(vv) : null;
    if(tr && !vd._trim){
      vd._trim = tr;
      vd.addEventListener('loadedmetadata', function(){ try{ vd.currentTime = tr.a; }catch(e){} });
      vd.addEventListener('timeupdate', function(){ var to = VSC() ? VSC().clampTime(vd.currentTime, tr) : null; if(to !== null){ try{ vd.currentTime = to; }catch(e){} } });
    }
    if(k === i){
      vd.muted = RV.muted || (vv && vv.muted === true); sl.classList.remove('paused');
      if(tr && (vd.currentTime < tr.a || vd.currentTime >= tr.b)){ try{ vd.currentTime = tr.a; }catch(e){} }
      var pr = vd.play(); if(pr && pr.catch) pr.catch(function(){ vd.muted = true; RV.muted = true; rvMuteIcon(); vd.play().catch(function(){ sl.classList.add('paused'); }); });
      markSeen(S.videos[k] && S.videos[k].id);
    }else if(!vd.paused){ vd.pause(); }
  });
  rvMuteIcon();
}
function rvMuteIcon(){ var b = document.getElementById('rvMute'), cur = S.videos[RV.i], silent = !!(cur && cur.muted === true); if(b){ b.textContent = (RV.muted || silent) ? '🔇' : '🔊'; b.style.opacity = silent ? '.45' : ''; } }
function muteVideo(){ RV.muted = !RV.muted; var vd = document.querySelector('#rvScroll .rv-sl[data-i="' + RV.i + '"] video'); if(vd){ var cur = S.videos[RV.i]; vd.muted = RV.muted || !!(cur && cur.muted === true); if(vd.paused) vd.play().catch(function(){}); } rvMuteIcon(); }
function closeVideo(){
  var w = document.getElementById('rvWrap'); if(!w) return;
  try{ voClose(); }catch(e){}
  w.querySelectorAll('video').forEach(function(vd){ try{ vd.pause(); vd.removeAttribute('src'); vd.load(); }catch(e){} });
  if(RV.io){ RV.io.disconnect(); RV.io = null; }
  w.classList.remove('on'); try{ document.body.style.overflow = ''; }catch(e){}
}
/* 🛒 ورقة الطلب: لون ← عدد ← استلام/توصيل ← «ابعتي الطلب» → رسالة جاهزة في الشات والموظفات يأكدوا.
   k = رقم المنتج · −1 = المنتج اللي على الشاشة دلوقتي. */
var VO = { i:-1, k:0, sel:null };
function pickVideoItem(i, k){
  var v = S.videos[i], vs = VSC(); if(!v || !vs) return;
  var list = rvItems(v); if(!list.length) return;
  var sl = document.querySelector('#rvScroll .rv-sl[data-i="' + i + '"]'), vd = sl && sl.querySelector('video');
  if(k < 0) k = vs.activeIndex(list, vd ? vd.currentTime : 0);
  if(!list[k]) return;
  if(vd){ try{ vd.pause(); sl.classList.add('paused'); }catch(e){} }
  VO = { i: i, k: k, sel: { color: list[k].colors.length === 1 ? list[k].colors[0] : '', qty: 1, way: '' } };
  voDraw();
}
function voDraw(){
  var w = rvEnsure(), sh = document.getElementById('voSheet'), vs = VSC(), v = S.videos[VO.i]; if(!v || !vs) return;
  var it = rvItems(v)[VO.k]; if(!it) return;
  if(!sh){ sh = document.createElement('div'); sh.id = 'voSheet'; sh.onclick = function(e){ if(e.target === sh) voClose(); }; w.appendChild(sh); }
  var s = VO.sel, ready = !vs.orderText(it, s, v.title).error;
  sh.innerHTML = '<div class="vo-box" role="dialog" aria-label="اطلبي من الشات"><div class="vo-h"><b>' + esc(it.name) + '</b><button type="button" onclick="StoriesApp.voClose()" aria-label="إغلاق">✕</button></div>'
    + (it.price ? '<div class="vo-pr">' + esc(it.price) + ' ج.م</div>' : '')
    + (it.colors.length ? '<div class="vo-l">اللون</div><div class="vo-opts">' + it.colors.map(function(c, n){ return '<button type="button" class="vo-o' + (s.color === c ? ' on' : '') + '" onclick="StoriesApp.voSet(\'color\',' + n + ')">' + esc(c) + '</button>'; }).join('') + '</div>' : '')
    + '<div class="vo-l">العدد</div><div class="vo-q"><button type="button" onclick="StoriesApp.voSet(\'qty\',-1)" aria-label="أقل">−</button><b>' + s.qty + '</b><button type="button" onclick="StoriesApp.voSet(\'qty\',1)" aria-label="أكتر">+</button></div>'
    + '<div class="vo-l">هتستلميها إزاي؟</div><div class="vo-opts">' + vs.WAYS.map(function(x, n){ return '<button type="button" class="vo-o' + (s.way === x.id ? ' on' : '') + '" onclick="StoriesApp.voSet(\'way\',' + n + ')">' + esc(x.t) + '</button>'; }).join('') + '</div>'
    + '<button type="button" class="vo-go" ' + (ready ? '' : 'disabled') + ' onclick="StoriesApp.voSend()">💬 ابعتي الطلب في الشات</button>'
    + '<div class="vo-n">هنبعت طلبك للموظفة في الشات — هتتأكد إنها متاحة وترد عليكي · الدفع وانتي بتستلمي</div></div>';
  sh.classList.add('on');
}
function voSet(what, n){
  var vs = VSC(), v = S.videos[VO.i]; if(!v || !vs || !VO.sel) return; var it = rvItems(v)[VO.k]; if(!it) return;
  if(what === 'color'){ if(it.colors[n] !== undefined) VO.sel.color = it.colors[n]; }
  else if(what === 'qty') VO.sel.qty = Math.max(1, Math.min(vs.MAX_QTY, VO.sel.qty + (n > 0 ? 1 : -1)));
  else if(what === 'way'){ if(vs.WAYS[n]) VO.sel.way = vs.WAYS[n].id; }
  voDraw();
}
function voClose(){ var sh = document.getElementById('voSheet'); if(sh){ sh.classList.remove('on'); sh.innerHTML = ''; } }
function voSend(){
  var vs = VSC(), v = S.videos[VO.i]; if(!v || !vs) return; var it = rvItems(v)[VO.k];
  var r = vs.orderText(it, VO.sel, v.title); if(r.error) return;
  voClose(); closeVideo();
  try{
    window.openChat();
    /* الشات بيحمّل المحادثة أول ما يفتح — بنستنى لحظة، نحط الرسالة وصورة الفيديو، ونبعت.
       لو الإرسال ما اشتغلش لأي سبب الرسالة بتفضل مكتوبة والعميلة تدوس «إرسال». */
    setTimeout(function(){
      try{
        var inp = document.getElementById('chInput'), t = document.getElementById('chImgTag'), pv = document.getElementById('chImgPrev');
        if(v.thumb){ window.chatImgData = v.thumb; if(t) t.src = v.thumb; if(pv) pv.style.display = 'flex'; }
        if(inp){ inp.value = r.text; try{ inp.dispatchEvent(new Event('input', { bubbles:true })); }catch(e){} }
        if(typeof window.chatSend === 'function') window.chatSend();
      }catch(e){}
    }, 450);
  }catch(e){}
}
function buyVideo(i){ var v = S.videos[i]; if(!v) return; closeVideo(); orderItem(v, v.thumb, 'القطعة اللي في الفيديو'); }
function askVideo(i){ var v = S.videos[i]; if(!v) return; closeVideo(); askItem(v, v.thumb); }

/* ---------- 📺 العارض ---------- */
function css(){
  if(document.getElementById('stvCss')) return;
  var c = document.createElement('style'); c.id = 'stvCss';
  c.textContent = '.stv-sec{margin:18px 0 4px}.stv-h{display:flex;justify-content:space-between;align-items:baseline;margin:0 2px 10px}.stv-h b{font-size:16px;font-weight:800}.stv-h span{font-size:12px;color:var(--muted,#8a7f85)}'
    + '.stv-row{display:flex;gap:14px;overflow-x:auto;padding:2px 2px 6px;scrollbar-width:none}.stv-row::-webkit-scrollbar{display:none}'
    + '.stv-b{flex:0 0 auto;width:74px;border:0;background:none;padding:0;cursor:pointer;display:flex;flex-direction:column;align-items:center;gap:6px;font:inherit;color:inherit}'
    + '.stv-ring{position:relative;width:70px;height:70px;border-radius:50%;padding:3px;background:conic-gradient(from 0deg,var(--pink,#E2457F),#E5A65E,var(--pink,#E2457F))}.stv-b.seen .stv-ring{background:var(--line,#e8dde2)}'
    + '.stv-ring img{width:100%;height:100%;border-radius:50%;object-fit:cover;border:3px solid var(--bg,#fff);box-sizing:border-box;display:block}'
    + '.stv-b small{font-size:11px;max-width:74px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}'
    + '.stv-rail{display:flex;gap:12px;overflow-x:auto;padding-bottom:6px;scroll-snap-type:x mandatory;scrollbar-width:none}.stv-rail::-webkit-scrollbar{display:none}'
    + '.stv-look{flex:0 0 150px;scroll-snap-align:start;border:0;background:none;padding:0;text-align:right;cursor:pointer;display:flex;flex-direction:column;gap:5px;font:inherit;color:inherit}'
    + '.stv-fr{position:relative;}.stv-fr i{position:absolute;top:8px;right:8px;font-style:normal;font-size:11px;font-weight:800;background:rgba(20,16,18,.78);color:#fff;border-radius:10px;padding:3px 8px}.stv-fr i.on{background:rgba(255,255,255,.92);color:#1F161A}.stv-look.sold img{filter:grayscale(.7);opacity:.7}'
    + '#stvWrap .buy{background:#fff!important;color:#1F161A!important;flex:1!important;border:0!important}#stvWrap .cart[disabled]{opacity:.7}'
    + '.stv-fr{display:block;height:190px;border-radius:16px;overflow:hidden;background:var(--pink-soft,#fbe9ef)}.stv-fr img{width:100%;height:100%;object-fit:cover}.stv-look b{font-size:13px;font-weight:700}.stv-look small{font-size:12px;color:var(--muted,#8a7f85)}'
    + '#stvWrap{position:fixed;inset:0;z-index:99990;background:#0e0a0c;color:#fff;display:none;user-select:none;-webkit-user-select:none}#stvWrap.on{display:block}'
    + '#stvWrap .m{position:absolute;inset:0;overflow:hidden}#stvWrap .m img{width:100%;height:100%;object-fit:cover;transform-origin:50% 40%}'
    + '#stvWrap .sh{position:absolute;inset:0;background:linear-gradient(180deg,rgba(0,0,0,.45),rgba(0,0,0,0) 22%,rgba(0,0,0,0) 50%,rgba(0,0,0,.72));pointer-events:none}'
    + '#stvWrap .bars{position:absolute;top:calc(12px + env(safe-area-inset-top,0px));inset-inline:12px;display:flex;gap:4px;z-index:3}#stvWrap .bars i{flex:1;height:2px;border-radius:2px;background:rgba(255,255,255,.35);overflow:hidden}#stvWrap .bars b{display:block;height:100%;background:#fff;transform:scaleX(0);transform-origin:right}'
    + '#stvWrap .hd{position:absolute;top:calc(22px + env(safe-area-inset-top,0px));inset-inline:12px;display:flex;align-items:center;justify-content:flex-end;z-index:4}#stvWrap .x{width:44px;height:44px;border:0;background:none;color:#fff;font-size:22px;cursor:pointer}'
    + '#stvWrap .tap{position:absolute;top:80px;bottom:130px;width:50%;border:0;background:none;z-index:2;cursor:pointer}#stvWrap .pv{right:0}#stvWrap .nx{left:0}'
    + '#stvWrap .cp{position:absolute;inset-inline:22px;bottom:calc(112px + env(safe-area-inset-bottom,0px));z-index:3;display:flex;flex-direction:column;gap:6px;pointer-events:none}#stvWrap .cp h3{margin:0;font-size:30px;font-weight:800;line-height:1.2}#stvWrap .cp p{margin:0;font-size:14px;opacity:.9}'
    + '#stvWrap .acts{position:absolute;inset-inline:22px;bottom:calc(34px + env(safe-area-inset-bottom,0px));z-index:3;display:flex;gap:10px}'
    + '#stvWrap .acts button{flex:1;height:54px;border-radius:27px;border:0;font:800 15px inherit;cursor:pointer}#stvWrap .try{background:rgba(255,255,255,.96);color:#1F161A}#stvWrap .cart{background:rgba(255,255,255,.18);color:#fff;border:1px solid rgba(255,255,255,.5)!important;flex:0 0 auto!important;padding:0 18px}';
  document.head.appendChild(c);
}
function ensureView(){
  var w = document.getElementById('stvWrap'); if(w) return w;
  w = document.createElement('div'); w.id = 'stvWrap'; w.setAttribute('role', 'dialog');
  w.innerHTML = '<div class="m" id="stvM"></div><div class="sh"></div><div class="bars" id="stvBars"></div><div class="hd"><button class="x" onclick="StoriesApp.close()" aria-label="إغلاق">✕</button></div>'
    + '<button class="tap pv" id="stvPv" aria-label="السابق"></button><button class="tap nx" id="stvNx" aria-label="التالي"></button>'
    + '<div class="cp"><h3 id="stvT"></h3><p id="stvS"></p></div><div class="acts" id="stvA"></div>';
  document.body.appendChild(w);
  var down = 0, long = false;
  [['stvPv', -1], ['stvNx', 1]].forEach(function(x){ var el = document.getElementById(x[0]);
    el.onpointerdown = function(){ down = Date.now(); long = false; pause(true); };
    el.onpointerup = el.onpointercancel = el.onpointerleave = function(){ if(down){ long = Date.now() - down > 280; down = 0; pause(false); } };
    el.onclick = function(){ if(long){ long = false; return; } go(S.idx + x[1]); };
  });
  return w;
}
function open(i){ S.list = S.stories; showAt(i); }
function openHome(i){ S.list = [S.home[i]]; showAt(0); }
function showAt(i){
  var w = ensureView(); w.classList.add('on');
  document.getElementById('stvBars').innerHTML = S.list.map(function(){ return '<i><b></b></i>'; }).join('');
  go(i);
}
function go(i){
  if(i < 0) i = 0; if(i >= S.list.length){ close(); return; }
  S.idx = i; var s = S.list[i]; clearTimeout(S.timer);
  var bars = document.querySelectorAll('#stvBars b'); bars.forEach(function(b, k){ b.style.transition = 'none'; b.style.transform = 'scaleX(' + (k < i ? 1 : 0) + ')'; });
  var m = document.getElementById('stvM'); m.innerHTML = '<img src="' + (S.imgs[s.id] || s.thumb) + '" alt="">';
  var img = m.querySelector('img'); img.style.transform = 'scale(1.12)'; img.style.transition = 'transform ' + DUR + 'ms ease-out'; requestAnimationFrame(function(){ requestAnimationFrame(function(){ img.style.transform = 'scale(1)'; }); });
  if(!S.imgs[s.id]) S.db.collection('app_story_images').doc(s.id).get().then(function(d){ if(d.exists && d.data().img){ S.imgs[s.id] = d.data().img; if(S.list[S.idx] === s){ var im = document.querySelector('#stvM img'); if(im) im.src = S.imgs[s.id]; } } }).catch(function(){});
  var nx = S.list[i + 1]; if(nx && !S.imgs[nx.id]) S.db.collection('app_story_images').doc(nx.id).get().then(function(d){ if(d.exists && d.data().img) S.imgs[nx.id] = d.data().img; }).catch(function(){});
  document.getElementById('stvT').textContent = s.title || ''; document.getElementById('stvS').textContent = s.subtitle || (s.price ? s.price + ' ج.م' : '');
  var piece = s.online === true, left = Number(s.qtyLeft) || 0;
  document.getElementById('stvA').innerHTML = (s.tryable !== false ? '<button class="try" onclick="StoriesApp.tryOn()">✨ جرّبيها عليكي</button>' : '')
    // 🛒 بعدد محدد (المالك حدد العدد) = طلب مباشر بحجز · غير كده = 💬 من الشات (الموظفة تتأكد إنها موجودة الأول)
    + (piece ? (left > 0 ? '<button class="cart buy" onclick="StoriesApp.order()">🛒 اطلبيها</button>' : '<button class="cart" disabled>اتباعت 💔</button>')
      : (typeof window.openChat === 'function' ? '<button class="cart buy" onclick="StoriesApp.ask()">💬 اطلبيها من الشات</button>' : ''));
  markSeen(s.id);
  var bar = bars[i]; if(bar){ requestAnimationFrame(function(){ bar.style.transition = 'transform ' + DUR + 'ms linear'; bar.style.transform = 'scaleX(1)'; }); }
  S.start = Date.now(); S.left = DUR; S.timer = setTimeout(function(){ go(S.idx + 1); }, DUR);
}
function pause(p){
  var bar = document.querySelectorAll('#stvBars b')[S.idx]; if(!bar) return;
  if(p){ clearTimeout(S.timer); S.left = Math.max(0, S.left - (Date.now() - S.start)); var k = 1 - S.left / DUR; bar.style.transition = 'none'; bar.style.transform = 'scaleX(' + k + ')'; }
  else { S.start = Date.now(); bar.style.transition = 'transform ' + S.left + 'ms linear'; bar.style.transform = 'scaleX(1)'; S.timer = setTimeout(function(){ go(S.idx + 1); }, S.left); }
}
function close(){ clearTimeout(S.timer); var w = document.getElementById('stvWrap'); if(w) w.classList.remove('on'); if(S.rerender) S.rerender(); }
function isOpen(){ var w = document.getElementById('stvWrap'); return !!(w && w.classList.contains('on')); }
function tryOn(){
  var s = S.list[S.idx]; if(!s) return; pause(true);
  try{
    sessionStorage.setItem('echarpe_tryon_img', S.imgs[s.id] || s.thumb);
    sessionStorage.setItem('echarpe_tryon_phone', (window.currentCustomer && window.currentCustomer.phone) || '');
    if(s.barcode) sessionStorage.setItem('echarpe_tryon_pid', s.barcode); else sessionStorage.removeItem('echarpe_tryon_pid');
    sessionStorage.removeItem('echarpe_tryon_bandana_colors'); sessionStorage.removeItem('echarpe_tryon_bandana_pid');
  }catch(e){}
  close();
  if(typeof window.tryonOverlayOpen === 'function') window.tryonOverlayOpen(S.brand === 'glow' ? 'glow' : 'loyalty');
}
/* 📸 قطعة الصورة: السلة بتشيل رقم القطعة، والفرع بيتظبط على فرعها — والسيرفر بيحجزها */
function order(){
  var s = S.list[S.idx]; if(!s) return;
  close(); orderItem(s, S.imgs[s.id] || s.thumb, 'القطعة اللي في الصورة');
}
function orderItem(s, img, label){
  if(!s || !s.barcode || !(Number(s.qtyLeft) > 0)) return;
  window._cartPieces = window._cartPieces || {}; window._cartPieces[s.barcode] = s.id;
  try{ if(s.pieceBranch && typeof window.shopSetBranch === 'function') window.shopSetBranch(s.pieceBranch); else if(s.pieceBranch) window._shopBranch = s.pieceBranch; }catch(e){}
  window.tryonAddToCart(s.barcode, img, label);
}
/* 💬 الطلب من الشات: صورة الطرحة + رسالة جاهزة — العميلة تبعتها والموظفة تتأكد من الرف وتبيعها من الشات */
function ask(){
  var s = S.list[S.idx]; if(!s) return;
  var img = S.imgs[s.id] || s.thumb; close(); askItem(s, img);
}
function askItem(s, img){
  try{
    window.openChat();
    setTimeout(function(){
      try{
        window.chatImgData = img;
        var t = document.getElementById('chImgTag'), pv = document.getElementById('chImgPrev'), inp = document.getElementById('chInput');
        if(t) t.src = img; if(pv) pv.style.display = 'flex';
        if(inp && !inp.value.trim()) inp.value = 'عايزة دي 😍 — ' + (s.title || s.productName || '') + (s.barcode ? ' (كود ' + s.barcode + ')' : '') + ' — متاحة؟';
      }catch(e){}
    }, 350);
  }catch(e){}
}
function addCart(){ var s = S.list[S.idx]; if(!s || !s.barcode) return; close(); window.tryonAddToCart(s.barcode, S.imgs[s.id] || s.thumb, ''); }

window.StoriesApp = { ask: ask, order: order, init: init, storiesHtml: storiesHtml, homeHtml: homeHtml, open: open, openHome: openHome, close: close, isOpen: isOpen, tryOn: tryOn, addCart: addCart, openVideo: openVideo, closeVideo: closeVideo, muteVideo: muteVideo, buyVideo: buyVideo, askVideo: askVideo, pickVideoItem: pickVideoItem, voSet: voSet, voClose: voClose, voSend: voSend, voOpen: function(){ var sh = document.getElementById('voSheet'); return !!(sh && sh.classList.contains('on')); }, videosHtml: videosHtml, preview: function(){ return S.preview === true; } };
})();
