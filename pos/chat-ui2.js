/* ============================================================
   💬 chat-ui2.js — v1 — الشكل الجديد لشات العملاء (Office + المبيعات)
   ------------------------------------------------------------
   طلب المالك 24-12: «شكله بدائي ومش منظم ومش بيظهر شريط على العميل اللي باعت».
   · القايمة: «مستنيين رد» فوق بشريط ملوّن ومدة الانتظار، وتحتهم باقي المحادثات · بحث · فلتر فرع.
   · المحادثة: فقاعات واضحة (العميلة يمين أبيض · إحنا شمال أخضر)، صور بتكبر، كارت المنتج، شريط «مستنية رد».
   · الكمبيوتر: القايمة والمحادثة جنب بعض.
   المنطق كله (إرسال/طقم/بندانة/حظر/ردود جاهزة) زي ما هو في chat-staff-ui.js — الملف ده عرض بس.
   الكاشير (POS) مبيحمّلوش، فشكله زي ما هو.
   ============================================================ */
(function(){
  'use strict';
  var A = null, S = { tab:'wait', br:null, q:'', drafts:{}, loading:false };
  var G = '#0E6655';
  function ic(p, s){ return '<svg viewBox="0 0 24 24" width="' + (s||22) + '" height="' + (s||22) + '" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + '</svg>'; }
  var I = { back:'<path d="M5 12h14M13 6l6 6-6 6"/>', x:'<path d="M6 6l12 12M18 6L6 18"/>', search:'<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>', send:'<path d="M20 4L3 11l7 3 3 7z"/>', plus:'<path d="M12 5v14M5 12h14"/>', more:'<circle cx="12" cy="5" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="12" cy="19" r="1.2"/>',
    cam:'<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>', img:'<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M4 16l5-5 4 4 3-3 4 4"/>', set:'<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><path d="M16.5 13.5v6M13.5 16.5h6"/>', chat:'<path d="M4 5h16v11H9l-5 4z"/>' };

  var CSS = `
#ccFab.cc2{background:${G};width:56px;height:56px;box-shadow:0 6px 18px rgba(14,102,85,.35);display:flex;align-items:center;justify-content:center}
#ccWrap.cc2{z-index:8900;background:#fff;color:#1B1F24;width:100vw;max-width:none;min-width:0;border:0;font-family:Cairo,system-ui,sans-serif;direction:rtl;padding-top:env(safe-area-inset-top,0px)}
html.cc2-open #ccAlertBar{display:none!important}html.cc2-open.cc-bar-on body{padding-top:0!important}
#ccWrap.cc2.on{display:grid;grid-template-columns:minmax(0,1fr);grid-template-rows:auto minmax(0,1fr) auto auto auto auto}
#ccWrap.cc2 *{box-sizing:border-box}
#ccWrap.cc2 button{font-family:inherit;cursor:pointer}
#ccWrap.cc2 button:focus-visible,#ccWrap.cc2 input:focus-visible,#ccWrap.cc2 textarea:focus-visible{outline:2px solid ${G};outline-offset:1px}
#ccWrap.cc2>.ccHead{display:none}
.c2-lh{grid-row:1;padding:12px 16px 10px;background:#fff;border-bottom:1px solid #ECE8E1;display:flex;flex-direction:column;gap:10px}
.c2-row{display:flex;align-items:center;gap:10px}
.c2-t{flex:1;min-width:0}.c2-t b{display:block;font-size:20px;font-weight:900;line-height:1.3}.c2-t small{display:block;font-size:12.5px;color:#5E6670;font-weight:600}
.c2-ib{width:42px;height:42px;flex:0 0 42px;border:0;border-radius:50%;background:#F4F2EE;color:#1B1F24;display:flex;align-items:center;justify-content:center}
.c2-s{display:flex;align-items:center;gap:8px;height:44px;border-radius:14px;background:#F4F2EE;padding:0 12px;color:#5E6670}
#ccWrap.cc2 .c2-s input{flex:1;min-width:0;border:0;background:transparent;outline:0;font:600 15px Cairo,system-ui,sans-serif;color:#1B1F24;padding:0;height:100%}
.c2-tabs{display:flex;gap:6px;overflow-x:auto;scrollbar-width:none}.c2-tabs::-webkit-scrollbar{display:none}
.c2-tab{flex:0 0 auto;border:1px solid #DDD9D1;background:#fff;color:#3C434B;border-radius:99px;min-height:36px;padding:0 14px;font-size:13px;font-weight:800;display:flex;align-items:center;gap:6px}
.c2-tab.on{background:${G};border-color:${G};color:#fff}
.c2-tab i{font-style:normal;background:#C62828;color:#fff;border-radius:99px;min-width:20px;padding:0 6px;font-size:11.5px;line-height:20px;text-align:center}
#ccWrap.cc2 select.c2-br{flex:0 0 auto;border:1px solid #DDD9D1;background:#fff;color:#3C434B;border-radius:99px;min-height:36px;padding:0 12px;font:800 13px Cairo,system-ui,sans-serif;max-width:150px;margin-inline-start:auto}
#ccWrap.cc2 #ccList{grid-row:2;display:block!important;overflow-y:auto;min-height:0;background:#fff;padding-bottom:16px;overscroll-behavior:contain}
.c2-sec{padding:12px 16px 6px;font-size:12.5px;font-weight:800;color:#5E6670;background:#fff}
.c2-c{position:relative;display:flex;gap:12px;align-items:center;width:100%;padding:12px 16px;border:0;border-bottom:1px solid #F1EEE8;background:#fff;text-align:right;color:#1B1F24}
.c2-c:active{background:#F4F2EE}.c2-c.sel{background:#E4F2EE}
.c2-c.wait{background:#FFF8E8}.c2-c.wait::before,.c2-c.late::before{content:"";position:absolute;inset-block:0;right:0;width:5px;background:#E08A00}
.c2-c.late{background:#FDEFED}.c2-c.late::before{background:#C62828}
.c2-av{position:relative;flex:0 0 46px;width:46px;height:46px;border-radius:50%;background:#E4F2EE;color:${G};font-weight:900;font-size:18px;display:flex;align-items:center;justify-content:center}
.c2-av.g{background:#1B1F24;color:#fff}
.c2-b{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.c2-l{display:flex;align-items:center;gap:8px;min-width:0}
.c2-n{flex:1;min-width:0;font-size:15px;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.c2-tm{flex:0 0 auto;font-size:12px;color:#5E6670;font-weight:600}
.c2-p{flex:1;min-width:0;font-size:13.5px;color:#5E6670;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.wait .c2-p,.late .c2-p{color:#1B1F24;font-weight:700}
.c2-u{flex:0 0 auto;background:${G};color:#fff;border-radius:99px;min-width:22px;height:22px;padding:0 6px;font-size:12px;font-weight:800;display:flex;align-items:center;justify-content:center}.wait .c2-u,.late .c2-u{background:#C62828}
.c2-m{display:flex;flex-wrap:wrap;gap:4px 8px;font-size:12px;color:#5E6670;font-weight:600;align-items:center}
.c2-w{font-weight:800;color:#8A5200}.late .c2-w{color:#B3261E}
.c2-g{background:#F4F2EE;border-radius:6px;padding:1px 7px}
.c2-e{padding:56px 24px;text-align:center;color:#5E6670;font-size:14px;line-height:1.9}.c2-e b{display:block;color:#1B1F24;font-size:16px}
.c2-th{display:none;grid-row:1;background:#fff;border-bottom:1px solid #ECE8E1}
.c2-th .c2-row{padding:10px 12px}.c2-th .c2-t b{font-size:16px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.c2-th .c2-av{flex-basis:40px;width:40px;height:40px;font-size:16px}
.c2-strip{display:flex;align-items:center;gap:10px;padding:8px 14px;font-size:13px;font-weight:800;background:#FFF1D6;color:#6B4000;border-top:1px solid #F3DFB5}
.c2-strip span{flex:1;min-width:0}.c2-strip button{border:1px solid #D9B36A;background:#fff;color:#6B4000;border-radius:99px;min-height:34px;padding:0 12px;font-size:12.5px;font-weight:800;white-space:nowrap}
.c2-strip.f{background:#E4F2EE;color:#0A4D40;border-color:#CFE6E0}
.c2-menu{position:absolute;left:12px;top:58px;z-index:5;background:#fff;border:1px solid #E7E3DB;border-radius:14px;box-shadow:0 10px 30px rgba(0,0,0,.16);overflow:hidden;min-width:190px}
.c2-menu button,.c2-menu a{display:block;width:100%;padding:13px 16px;border:0;border-top:1px solid #F1EEE8;background:#fff;color:#1B1F24;font:700 14px Cairo,system-ui,sans-serif;text-align:right;text-decoration:none}.c2-menu>*:first-child{border-top:0}.c2-menu .bad{color:#B3261E}
#ccWrap.cc2 #ccThread{grid-row:2;display:none!important;background:#F4F2EE;padding:14px 12px;gap:3px;overscroll-behavior:contain}
#ccWrap.cc2 #ccSigner,#ccWrap.cc2 #ccFollowup,#ccWrap.cc2 #ccQuick,#ccWrap.cc2 #ccBar,#ccWrap.cc2 #ccCompose{display:none}
#ccWrap.cc2.th .c2-lh,#ccWrap.cc2.th #ccList{display:none!important}
#ccWrap.cc2.th .c2-th{display:block}#ccWrap.cc2.th #ccThread{display:flex!important}
#ccWrap.cc2.th #ccCompose{display:block;grid-row:3;max-height:55dvh;overflow-y:auto;background:#fff}
#ccWrap.cc2.th #ccSigner{display:flex;grid-row:4;background:#fff;border-top:1px solid #ECE8E1;padding:8px 12px 0}
#ccWrap.cc2.th #ccQuick{display:flex;grid-row:5;background:#fff;padding:8px 12px 0;scrollbar-width:none}#ccWrap.cc2.th #ccQuick:empty{display:none}
#ccWrap.cc2.th #ccBar{display:flex!important;grid-row:6;background:#fff;border:0;padding:8px 12px calc(10px + env(safe-area-inset-bottom,0px));gap:8px;align-items:flex-end;position:relative}
.c2-d{align-self:center;font-size:12px;font-weight:700;color:#5E6670;background:#E8E4DC;border-radius:99px;padding:3px 12px;margin:10px 0 6px}
.c2-msg{max-width:80%;padding:8px 12px 6px;font-size:15px;line-height:1.65;word-break:break-word;white-space:pre-wrap;border-radius:16px;box-shadow:0 1px 1px rgba(0,0,0,.05)}
.c2-msg.cu{align-self:flex-start;background:#fff}.c2-msg.st{align-self:flex-end;background:#D5EDE5;color:#0B3B31}
.c2-msg.a{margin-top:8px}.c2-msg.cu.z{border-bottom-right-radius:5px}.c2-msg.st.z{border-bottom-left-radius:5px}
.c2-by{display:block;font-size:12px;font-weight:800;color:${G};margin-bottom:1px}
.c2-msg time{display:block;font-size:11px;color:#5E6670;text-align:left;margin-top:1px;line-height:1.4}
.c2-msg img{display:block;max-width:100%;max-height:300px;border-radius:12px;margin:2px 0 6px;cursor:zoom-in;object-fit:cover}
.c2-pr{display:flex;justify-content:space-between;gap:10px;background:rgba(255,255,255,.75);border-radius:10px;padding:7px 10px;font-size:13px;font-weight:800;margin:2px 0 4px;white-space:normal}.c2-pr small{display:block;font-weight:600;color:#5E6670}
.c2-of{display:grid;grid-template-columns:repeat(auto-fit,minmax(86px,1fr));gap:6px;white-space:normal}.c2-of img{width:100%;height:110px;margin:0 0 3px}.c2-of small{display:block;font-size:12px;font-weight:700;line-height:1.4}
.c2-auto{align-self:center;max-width:86%;text-align:center;font-size:12.5px;color:#5E6670;background:#ECE8E1;border-radius:12px;padding:6px 12px;margin:6px 0}
#ccWrap.cc2 .ccSgLbl{color:#5E6670}#ccWrap.cc2 .ccSgName,#ccWrap.cc2 .ccSgPick{background:#F4F2EE;border-color:#DDD9D1;color:#1B1F24;min-height:32px;font-weight:700}
#ccWrap.cc2 .ccSgName.on{border-color:#9CC7BC;color:#0A4D40;background:#E4F2EE}#ccWrap.cc2 .ccSgName.unset{border-color:#D98A84;color:#B3261E;background:#FDEFED}#ccWrap.cc2 .ccSgWarn{color:#B3261E;flex:0 1 auto;padding:0;font-weight:700}
#ccWrap.cc2 .ccQuickChip{background:#fff;border-color:#9CC7BC;color:#0A4D40;font-size:13px;font-weight:700;min-height:36px}
#ccWrap.cc2 #ccText{background:#F4F2EE;border:1px solid transparent;color:#1B1F24;border-radius:22px;padding:10px 16px;font-size:16px;line-height:1.5;min-height:44px;max-height:120px}
#ccWrap.cc2 .ccIco{width:44px;height:44px;background:#F4F2EE;color:#1B1F24;display:flex;align-items:center;justify-content:center;flex:0 0 44px}
#ccWrap.cc2 #ccBar>.ccIco:not(.send):not(.c2-plus){display:none}
#ccWrap.cc2 .ccIco.send{background:${G};color:#fff}#ccWrap.cc2 #ccOutfitPrev .ccIco.send{width:100%;border-radius:12px;font-size:14px;font-weight:800;flex-basis:44px}
#ccWrap.cc2 .c2-plus.on{background:#E4F2EE;color:${G};transform:rotate(45deg)}
.c2-att{position:absolute;right:12px;bottom:calc(100% + 6px);background:#fff;border:1px solid #E7E3DB;border-radius:16px;box-shadow:0 10px 30px rgba(0,0,0,.16);overflow:hidden;z-index:4}
.c2-att button{display:flex;align-items:center;gap:12px;width:100%;min-width:200px;padding:13px 16px;border:0;border-top:1px solid #F1EEE8;background:#fff;color:#1B1F24;font-size:14.5px;font-weight:700;text-align:right}.c2-att button:first-child{border-top:0}.c2-att svg{color:${G}}
#ccWrap.cc2 #ccImgPrev,#ccWrap.cc2 #ccBandRow,#ccWrap.cc2 #ccOutfitPrev{background:#fff!important;border-color:#ECE8E1}
#ccWrap.cc2 #ccImgPrev label,#ccWrap.cc2 .ccFieldLabel,#ccWrap.cc2 #ccOutfitPrev>div{color:#3C434B!important}
#ccWrap.cc2 #ccCompose input[type=text]{background:#F4F2EE!important;color:#1B1F24!important;border:1px solid #DDD9D1!important;font-size:16px!important;min-height:42px}
#ccWrap.cc2 .ccBandChip{background:#fff;border-color:#DDD9D1;color:#1B1F24}#ccWrap.cc2 .ccBandChip.on{border-color:${G};background:#E4F2EE;color:#0A4D40}
#ccWrap.cc2 #ccProductSendBtn{background:${G};color:#fff;min-height:46px}
#c2Zoom{position:fixed;inset:0;z-index:9995;background:rgba(0,0,0,.9);display:flex;align-items:center;justify-content:center;padding:16px}#c2Zoom img{max-width:100%;max-height:100%;border-radius:8px}
@keyframes c2sk{to{background-position:-200% 0}}.c2-sk{height:44px;width:58%;border-radius:16px;background:linear-gradient(90deg,#E8E4DC,#F6F4F0,#E8E4DC);background-size:200% 100%;animation:c2sk 1.2s infinite;margin:5px 0}.c2-sk.r{align-self:flex-end;width:44%}
@media (min-width:900px){
 #ccWrap.cc2.on{grid-template-columns:380px minmax(0,1fr);width:min(1180px,94vw);inset:3vh 0 3vh auto;right:50%;transform:translateX(50%);border-radius:20px;overflow:hidden;box-shadow:0 24px 80px rgba(0,0,0,.3);bottom:3vh;top:3vh;padding-top:0}
 .c2-lh{grid-column:1;grid-row:1}#ccWrap.cc2 #ccList{grid-column:1;grid-row:2/7;border-left:1px solid #ECE8E1}
 #ccWrap.cc2.th .c2-lh{display:flex!important;border-left:1px solid #ECE8E1}#ccWrap.cc2.th #ccList{display:block!important}
 .c2-th,#ccWrap.cc2 #ccThread,#ccWrap.cc2 #ccCompose,#ccWrap.cc2 #ccSigner,#ccWrap.cc2 #ccQuick,#ccWrap.cc2 #ccBar{grid-column:2}
 .c2-none{grid-column:2;grid-row:1/7;display:flex;align-items:center;justify-content:center;background:#F4F2EE;color:#5E6670;font-weight:700}#ccWrap.cc2.th .c2-none{display:none}
 .c2-th .bk{display:none}.c2-msg{max-width:62%}.c2-c:hover{background:#F8F6F2}.c2-c.wait:hover{background:#FFF1D6}.c2-c.late:hover{background:#FBE3E0}
}
@media (max-width:899px){.c2-none{display:none}}
@media (prefers-reduced-motion:reduce){.c2-sk{animation:none}#ccWrap.cc2 .c2-plus.on{transform:none}}`;

  function $(id){ return document.getElementById(id); }
  function e(s){ return A.esc(s); }
  function safeId(id){ return /^[A-Za-z0-9_+.:@-]{1,80}$/.test(String(id)); }
  function initial(c){ var n = String(c.name || '').trim(); return n ? n[0].toUpperCase() : '؟'; }
  function av(c){ return '<span class="c2-av' + (c.brand === 'glow' ? ' g' : '') + '">' + e(initial(c)) + '</span>'; }
  function shortBr(b){ return String(b || '').replace(/^echarpe\s+/i, ''); }
  function waits(c, now){ return !!(window.ChatAlert && ChatAlert.needsReply ? ChatAlert.needsReply(c, now) : (Number(c.unreadStaff) > 0 && c.blocked !== true)); }
  // «متأخرة» = ساعة شغل فأكتر من غير رد (نفس حساب مواعيد المحل)
  function level(c, now){ try{ return chatWaitLevel(Object.assign({}, c, { unreadStaff:1 }), now).level; }catch(x){ return 'ok'; } }
  function wtxt(c, now){ return window.ChatAlert && ChatAlert.waitText ? ChatAlert.waitText(c.lastAt, now) : ''; }
  function stamp(ts, now){ return ts ? (window.chatListStamp ? chatListStamp(Number(ts), now) : new Date(Number(ts)).toLocaleTimeString('ar-EG', { hour:'2-digit', minute:'2-digit' })) : ''; }
  var STAGE = { tryon:'🧕 جرّبت منتج', cart:'🛒 حطّت في السلة', checkout:'💳 وصلت للدفع', order:'✅ عملت أوردر' };

  function branches(){ var o = {}; A.CST.convs.forEach(function(c){ if(c.branch) o[c.branch] = 1; }); return Object.keys(o).sort(); }
  function pool(){ // الفرع + البحث
    var q = String(S.q || '').trim().toLowerCase(), d = q.replace(/[٠-٩]/g, function(x){ return x.charCodeAt(0) - 0x660; }).replace(/\D/g, '');
    var norm = function(x){ return String(x || '').toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي'); }, nq = norm(q);
    return A.CST.convs.filter(function(c){
      if(!safeId(c.id)) return false;
      if(S.br && c.branch && c.branch !== S.br) return false;
      if(!q) return true;
      return norm(c.name).indexOf(nq) >= 0 || norm(c.lastText).indexOf(nq) >= 0 || (d.length >= 3 && String(c.phone || c.id).indexOf(d) >= 0);
    }).sort(function(a, b){ return (Number(b.lastAt)||0) - (Number(a.lastAt)||0); });
  }
  function row(c, now){
    var w = waits(c, now), late = w && level(c, now) === 'late', st = c.funnelStage;
    var prev = (c.lastFrom === 'staff' ? 'إحنا: ' : '') + (c.lastText || '');
    return '<button type="button" class="c2-c' + (late ? ' late' : w ? ' wait' : '') + (A.CST.activeId === c.id ? ' sel' : '') + '" onclick="ccOpenConv(\'' + e(c.id) + '\')">' + av(c)
      + '<span class="c2-b"><span class="c2-l"><span class="c2-n">' + e(c.name || c.phone || c.id) + '</span><span class="c2-tm">' + e(stamp(c.lastAt, now)) + '</span></span>'
      + '<span class="c2-l"><span class="c2-p">' + e(prev || '—') + '</span>' + (Number(c.unreadStaff) > 0 ? '<span class="c2-u">' + Number(c.unreadStaff) + '</span>' : '') + '</span>'
      + '<span class="c2-m">' + (w ? '<span class="c2-w">⏳ مستنية رد ' + e(wtxt(c, now)) + '</span>' : '') + (c.branch ? '<span>' + e(shortBr(c.branch)) + '</span>' : '')
      + (c.blocked === true ? '<span class="c2-g">⛔ محظورة</span>' : '') + (STAGE[st] ? '<span class="c2-g">' + STAGE[st] + '</span>' : '') + '</span></span></button>';
  }
  function list(){
    var now = Date.now(), all = pool(), wt = all.filter(function(c){ return waits(c, now); }), hot = all.filter(A.hot);
    wt.sort(function(a, b){ return (Number(a.lastAt)||0) - (Number(b.lastAt)||0); });      // الأقدم انتظارًا الأول
    $('c2Sub').textContent = wt.length ? wt.length + ' مستنيين رد' : 'مفيش حد مستني رد ✅';
    var bs = branches();
    $('c2Tabs').innerHTML = [['wait','المحادثات', wt.length], ['hot','🔥 فرص بيع', 0]].map(function(t){ return '<button type="button" class="c2-tab' + (S.tab === t[0] ? ' on' : '') + '" onclick="ccUI2.tab(\'' + t[0] + '\')">' + t[1] + (t[2] ? '<i>' + t[2] + '</i>' : '') + '</button>'; }).join('')
      + (bs.length > 1 || S.br ? '<select class="c2-br" aria-label="الفرع" onchange="ccUI2.branch(this.value)"><option value="">كل الفروع</option>' + (S.br && bs.indexOf(S.br) < 0 ? bs.concat([S.br]) : bs).map(function(b){ return '<option value="' + e(b) + '"' + (S.br === b ? ' selected' : '') + '>' + e(shortBr(b)) + '</option>'; }).join('') + '</select>' : '');
    var h = '';
    if(S.tab === 'hot') h = hot.length ? hot.map(function(c){ return row(c, now); }).join('') : '<div class="c2-e"><b>مفيش فرص دلوقتي</b>العميلة اللي تجرّب منتج أو تحطه في السلة هتظهر هنا</div>';
    else{
      var rest = all.filter(function(c){ return wt.indexOf(c) < 0; });
      if(wt.length) h += '<div class="c2-sec">🔴 مستنيين رد (' + wt.length + ')</div>' + wt.map(function(c){ return row(c, now); }).join('');
      if(rest.length) h += (wt.length ? '<div class="c2-sec">باقي المحادثات</div>' : '') + rest.map(function(c){ return row(c, now); }).join('');
      if(!h) h = !A.CST.loaded ? '<div class="c2-e">⏳ بيجيب المحادثات…</div>' : S.q ? '<div class="c2-e"><b>مفيش نتيجة</b>جرّب اسم أو رقم تاني</div>' : '<div class="c2-e"><b>مفيش محادثات لسه</b>أول ما عميلة تبعت هتظهر هنا</div>';
    }
    var box = $('ccList'), y = box.scrollTop; box.innerHTML = h; box.scrollTop = y;
  }
  function head(){
    var c = A.conv(); if(!c) return; var now = Date.now(), w = waits(c, now) || (c.lastFrom === 'cust' && c.blocked !== true), st = c.funnelStage;
    $('c2Th').innerHTML = '<div class="c2-row"><button type="button" class="c2-ib bk" aria-label="رجوع" onclick="ccBack()">' + ic(I.back) + '</button>' + av(c)
      + '<div class="c2-t"><b>' + e(c.name || c.phone || c.id) + '</b><small>' + [c.brand === 'glow' ? 'Glow' : '', shortBr(c.branch), '<span dir="ltr">' + e(c.phone || '') + '</span>'].filter(Boolean).map(function(x){ return x.indexOf('<span') === 0 ? x : e(x); }).join(' · ') + '</small></div>'
      + '<button type="button" class="c2-ib" aria-label="خيارات" onclick="ccUI2.menu(event)">' + ic(I.more) + '</button></div>'
      + (w ? '<div class="c2-strip"><span>⏳ مستنية رد ' + e(wtxt(c, now)) + '</span><button type="button" onclick="ccNoReply()">مش محتاجة رد</button></div>' : '')
      + (STAGE[st] ? '<div class="c2-strip f"><span>' + STAGE[st] + (c.funnelProductName ? ' · ' + e(c.funnelProductName) : '') + (st === 'order' && c.funnelOrderCode ? ' #' + e(c.funnelOrderCode) : '') + '</span>' + (A.followup(c) ? '<button type="button" onclick="ccFollowupUse()">✍️ رد مقترح</button>' : '') + '</div>' : '');
  }
  function okImg(s){ return typeof s === 'string' && /^(data:image\/|https:\/\/)/.test(s); }
  function prod(name, price, code){ return name || code ? '<div class="c2-pr"><span>' + e(name || 'منتج') + (code ? '<small>كود ' + e(code) + '</small>' : '') + '</span>' + (Number(price) > 0 ? '<span>' + Number(price) + ' ج</span>' : '') + '</div>' : ''; }
  function thread(arr){
    var box = $('ccThread'), h = '', day = null, now = Date.now(); S.loading = false;
    var side = function(m){ return m ? (m.from === 'auto' ? 'auto' : m.from === 'cust' ? 'cu' : 'st:' + (m.by || '')) : ''; };
    var dk = function(m){ return m && m.atMs && window.chatDayKey ? chatDayKey(Number(m.atMs)) : null; };
    arr.forEach(function(m, i){
      var d = dk(m); if(d && d !== day){ day = d; h += '<div class="c2-d">' + e(chatDayLabel(Number(m.atMs), now)) + '</div>'; }
      if(m.from === 'auto'){ h += '<div class="c2-auto">🤖 رد تلقائي: ' + e(m.text || '') + '</div>'; return; }
      var me = m.from !== 'cust', pv = arr[i-1], nx = arr[i+1], a = side(pv) !== side(m) || dk(pv) !== d, z = side(nx) !== side(m) || dk(nx) !== d, b = '';
      if(okImg(m.img)) b += '<img src="' + e(m.img) + '" alt="صورة">';
      if(Array.isArray(m.products) && m.products.length) b += '<div class="c2-of">' + m.products.map(function(p){ return '<div>' + (okImg(p.img) ? '<img src="' + e(p.img) + '" alt="">' : '') + '<small>' + e(p.name || p.barcode || '') + (Number(p.price) > 0 ? ' · ' + Number(p.price) + ' ج' : '') + '</small></div>'; }).join('') + '</div>';
      b += prod(m.productName, m.productPrice, m.barcode);
      if(m.text) b += e(m.text);
      var tags = [m.tryon ? '🧕 زر جرّبيها' : '', m.bandanaColors && m.bandanaColors.length ? '🧢 بندانة' : ''].filter(Boolean).join(' · ');
      if(!b && !tags) b = '—';
      h += '<div class="c2-msg ' + (me ? 'st' : 'cu') + (a ? ' a' : '') + (z ? ' z' : '') + '">' + (me && a && m.by ? '<span class="c2-by">' + e(m.by) + '</span>' : '') + b
        + '<time>' + (tags ? tags + ' · ' : '') + (m.atMs ? new Date(Number(m.atMs)).toLocaleTimeString('ar-EG', { hour:'2-digit', minute:'2-digit', timeZone:'Africa/Cairo' }) : '') + '</time></div>';
    });
    var what = A.what(A.conv());
    box.innerHTML = h || '<div class="c2-e"><b>' + e(what || 'لسه مفيش رسايل') + '</b>' + (what ? 'العميلة مبعتتش رسايل — ابدأ انت الكلام 👇' : '') + '</div>';
    S.stick = performance.now() + 2500; bottom(); requestAnimationFrame(bottom); setTimeout(bottom, 250);
  }
  // آخر رسالة لازم تبقى ظاهرة — الصور والردود الجاهزة بتيجي بعد الرسم وبتزقّها لتحت
  function bottom(){ var b = $('ccThread'); if(b && performance.now() < (S.stick || 0)) b.scrollTop = b.scrollHeight; }
  function closeMenus(){ ['c2Menu','c2Att'].forEach(function(i){ var x = $(i); if(x) x.remove(); }); var p = document.querySelector('.c2-plus'); if(p) p.classList.remove('on'); }
  function draft(id, save){ var t = $('ccText'); if(!t) return; if(save){ if(id) S.drafts[id] = t.value; } else { t.value = S.drafts[id] || ''; t.style.height = ''; } }

  window.ccUI2 = {
    mount: function(api){
      A = api; if(S.br === null) S.br = A.branch() || '';
      var st = document.createElement('style'); st.id = 'cc2Css'; st.textContent = CSS; document.head.appendChild(st);
      var w = $('ccWrap'), fab = $('ccFab'); w.classList.add('cc2'); fab.classList.add('cc2'); fab.setAttribute('aria-label', 'شات العملاء'); fab.firstChild.replaceWith(document.createRange().createContextualFragment(ic(I.chat, 26)));
      w.insertAdjacentHTML('afterbegin', '<div class="c2-lh"><div class="c2-row"><div class="c2-t"><b>شات العملاء</b><small id="c2Sub"></small></div><button type="button" class="c2-ib" aria-label="قفل" onclick="ccUI2.close()">' + ic(I.x) + '</button></div>'
        + '<label class="c2-s">' + ic(I.search, 20) + '<input id="c2Q" type="search" placeholder="دوّر بالاسم أو الرقم" aria-label="بحث"></label><div class="c2-tabs" id="c2Tabs"></div></div><div class="c2-th" id="c2Th"></div><div class="c2-none">اختار محادثة من القايمة</div>');
      $('c2Q').addEventListener('input', function(){ S.q = this.value; list(); });
      $('ccBar').insertAdjacentHTML('afterbegin', '<button type="button" class="ccIco c2-plus" aria-label="إضافة صورة أو طقم" onclick="ccUI2.att(event)">' + ic(I.plus) + '</button>');
      A.icon = ic(I.send);
      var t = $('ccText'); t.addEventListener('input', function(){ t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 120) + 'px'; });
      t.addEventListener('keydown', function(ev){ if(ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing && window.matchMedia('(pointer:fine)').matches){ ev.preventDefault(); window.ccSend(); } });
      $('ccSendBtn').innerHTML = A.icon;
      $('ccThread').addEventListener('click', function(ev){ if(ev.target.tagName !== 'IMG') return; var z = document.createElement('div'); z.id = 'c2Zoom'; var im = document.createElement('img'); im.src = ev.target.src; im.alt = ''; z.appendChild(im); z.onclick = function(){ z.remove(); }; document.body.appendChild(z); });
      $('ccThread').addEventListener('load', bottom, true); ['touchstart','wheel'].forEach(function(n){ $('ccThread').addEventListener(n, function(){ S.stick = 0; }, { passive:true }); });
      w.addEventListener('click', function(ev){ if(!ev.target.closest('#c2Menu,#c2Att')) closeMenus(); });
      setInterval(function(){ if(A.CST.open){ list(); if(A.CST.activeId) head(); } }, 30000);       // مدة الانتظار تتحدّث
    },
    list: list, head: head, thread: thread,
    opening: function(prev, id){ closeMenus(); if(prev !== id) draft(prev, true); $('ccWrap').classList.add('th'); if(prev !== id){ draft(id); $('ccThread').innerHTML = '<div class="c2-sk"></div><div class="c2-sk r"></div><div class="c2-sk"></div>'; } list(); },
    leaving: function(id){ draft(id, true); $('ccText').value = ''; closeMenus(); $('ccWrap').classList.remove('th'); },
    sent: function(id, away){ delete S.drafts[id]; if(away) return; $('ccText').style.height = ''; $('ccSendBtn').innerHTML = A.icon; },
    shown: function(on){ document.documentElement.classList.toggle('cc2-open', on); },
    tab: function(t){ S.tab = t; list(); }, branch: function(b){ S.br = b; list(); },
    close: function(){ if(A.CST.activeId) window.ccBack(); window.ccBack(); },
    menu: function(ev){ ev.stopPropagation(); if($('c2Menu')) return closeMenus(); var c = A.conv(); if(!c) return; var p = String(c.phone || '').replace(/[^\d+]/g, '');
      $('c2Th').insertAdjacentHTML('beforeend', '<div class="c2-menu" id="c2Menu">' + (p ? '<a href="tel:' + p + '">📞 اتصل بالعميلة</a><button type="button" onclick="ccUI2.copy(\'' + p + '\')">📋 انسخ الرقم</button>' : '') + '<button type="button" class="bad" id="c2Block" onclick="event.stopPropagation();ccUI2.block()">' + (c.blocked === true ? '✅ فك الحظر' : '⛔ حظر العميلة') + '</button></div>'); },
    block: function(){ var c = A.conv(), was = c && c.blocked === true; window.ccBlockToggle(); var b = $('c2Block'); if(b && !was && !b.dataset.arm){ b.dataset.arm = '1'; b.textContent = 'متأكد؟ اضغط تاني للحظر'; } else closeMenus(); },
    copy: function(p){ closeMenus(); try{ navigator.clipboard.writeText(p).then(function(){ A.toast('الرقم اتنسخ ✅'); }); }catch(x){ A.toast(p); } },
    att: function(ev){ ev.stopPropagation(); if($('c2Att')) return closeMenus(); document.querySelector('.c2-plus').classList.add('on');
      $('ccBar').insertAdjacentHTML('beforeend', '<div class="c2-att" id="c2Att">' + [['cam','صوّر منتج',"ccPickImage('camera')"], ['img','صورة من الجهاز',"ccPickImage('gallery')"], ['set','اقتراح طقم (3 طرح)','ccOutfitToggle()']].map(function(x){ return '<button type="button" onclick="ccUI2.shut();' + x[2] + '">' + ic(I[x[0]]) + x[1] + '</button>'; }).join('') + '</div>'); },
    shut: closeMenus, icon: function(){ return A && A.icon; }, _S: S
  };
})();
