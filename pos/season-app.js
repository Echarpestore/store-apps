/* ============================================================
   🌙 season-app.js — v1 — عدّاد رمضان والعيد في تطبيق العميلات (إيشارب · Glow)
   ------------------------------------------------------------
   كارت صغير على الرئيسية بيتغيّر لوحده حسب اليوم (بتوقيت القاهرة):
     · قبل رمضان بـ 60 يوم أو أقل ← «باقي N يوم على رمضان»
     · أول يوم ← «رمضان كريم 🌙 — أول يوم رمضان»
     · جوه رمضان ← «رمضان كريم · يوم X» + «باقي N يوم على العيد»
     · العيد وتاني وتالت يوم ← «عيد سعيد 🎉»
     · بعد كده ← مفيش كارت.
   التواريخ فلكية (رؤية الهلال ممكن تغيّرها يوم): لو اتغيّرت، تتظبط من مستند الإعدادات
   loyaltyCfg.season = { ramadan:'YYYY-MM-DD', eid:'YYYY-MM-DD' } من غير تعديل كود.
   الاستعمال: Season.homeHtml(cfgSeason) → HTML أو '' · Season.state(nowMs, cfgSeason) للاختبار
   ============================================================ */
(function(root){
'use strict';
var DEF = { ramadan: '2027-02-08', eid: '2027-03-10' };   // ١ رمضان ١٤٤٨ · ١ شوال ١٤٤٨ (فلكي)
var SHOW_BEFORE = 60, EID_DAYS = 3;

function isDate(s){ return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s); }
function dayNum(ymd){ var p = ymd.split('-'); return Math.round(Date.UTC(+p[0], +p[1] - 1, +p[2]) / 864e5); }
/* تاريخ النهارده في القاهرة كرقم يوم */
function cairoDay(nowMs){
  try{
    var f = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' });
    return dayNum(f.format(new Date(nowMs)));
  }catch(e){ return Math.floor((nowMs + 2 * 36e5) / 864e5); }   // احتياطي: +2 ساعة
}
function dates(c){
  c = c || {};
  var r = isDate(c.ramadan) ? c.ramadan : DEF.ramadan, e = isDate(c.eid) ? c.eid : DEF.eid;
  if(dayNum(e) <= dayNum(r)) { r = DEF.ramadan; e = DEF.eid; }   // إعداد غلط ← الافتراضي
  return { r: dayNum(r), e: dayNum(e) };
}
/* { kind:'before'|'first'|'ramadan'|'eid'|'none', days, day } */
function state(nowMs, c){
  var t = cairoDay(nowMs == null ? Date.now() : nowMs), d = dates(c);
  if(t < d.r){ var n = d.r - t; return n <= SHOW_BEFORE ? { kind: 'before', days: n } : { kind: 'none' }; }
  if(t === d.r) return { kind: 'first', day: 1, days: d.e - t };
  if(t < d.e) return { kind: 'ramadan', day: t - d.r + 1, days: d.e - t };
  if(t < d.e + EID_DAYS) return { kind: 'eid', day: t - d.e + 1 };
  return { kind: 'none' };
}
function dayWord(n){ return n === 1 ? 'يوم واحد' : n === 2 ? 'يومين' : (n <= 10 ? n + ' أيام' : n + ' يوم'); }

var CSS_ID = 'season-css';
function ensureCss(){
  if(typeof document === 'undefined' || document.getElementById(CSS_ID)) return;
  var s = document.createElement('style'); s.id = CSS_ID;
  s.textContent = '.season-card{display:flex;align-items:center;gap:14px;margin:14px 0;padding:16px 18px;border-radius:18px;'
    + 'background:linear-gradient(135deg,#1F2A44,#3B3F6B);color:#FFF6E0;box-shadow:0 10px 24px -10px rgba(31,42,68,.6);position:relative;overflow:hidden;text-align:right}'
    + '.season-card::after{content:"";position:absolute;inset:0;background:radial-gradient(circle at 12% 20%,rgba(255,214,120,.18),transparent 45%);pointer-events:none}'
    + '.season-card .sc-moon{font-size:34px;line-height:1;flex-shrink:0}'
    + '.season-card .sc-num{font-size:30px;font-weight:900;color:#FFD678;line-height:1;min-width:46px;text-align:center;flex-shrink:0}'
    + '.season-card .sc-txt{min-width:0;flex:1}'
    + '.season-card b{display:block;font-size:16px;font-weight:900}'
    + '.season-card small{display:block;font-size:12.5px;opacity:.85;margin-top:3px}'
    + '.season-card.eid{background:linear-gradient(135deg,#B34571,#D65D8B);color:#fff}'
    + '.season-card.eid .sc-num{color:#fff}';
  (document.head || document.documentElement).appendChild(s);
}
function homeHtml(c){
  var s = state(Date.now(), c);
  if(s.kind === 'none') return '';
  ensureCss();
  var num = '', title = '', sub = '', cls = 'season-card', icon = '🌙';
  if(s.kind === 'before'){
    num = s.days; title = 'باقي ' + dayWord(s.days) + ' على رمضان'; sub = 'جهّزي طرح رمضان والعيد من دلوقتي 🤍';
  } else if(s.kind === 'first'){
    title = 'رمضان كريم — أول يوم رمضان'; sub = 'كل سنة وانتِ طيبة 🤍 · باقي ' + dayWord(s.days) + ' على العيد';
  } else if(s.kind === 'ramadan'){
    num = s.days; title = 'باقي ' + dayWord(s.days) + ' على العيد'; sub = 'رمضان كريم · يوم ' + s.day + ' — اطلبي طرحة العيد بدري';
  } else {
    cls += ' eid'; icon = '🎉'; title = 'عيد سعيد'; sub = 'كل سنة وانتِ طيبة 🤍';
  }
  return '<div class="' + cls + '" role="note">'
    + (num !== '' ? '<span class="sc-num">' + num + '</span>' : '<span class="sc-moon">' + icon + '</span>')
    + '<span class="sc-txt"><b>' + title + '</b><small>' + sub + '</small></span>'
    + (num !== '' ? '<span class="sc-moon">' + icon + '</span>' : '')
    + '</div>';
}
/* 🌙 ثيم رمضان — بيتفعّل من الكاشير (loyaltyCfg.season.theme) وبيشتغل بس من 60 يوم قبل رمضان لحد تالت يوم العيد.
   زينة فوانيس وهلال ذهبي تحت الشريط اللي فوق — من غير ما نغيّر ألوان البراند. */
var TH_ID = 'season-theme-css';
var LANTERNS = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="34" viewBox="0 0 120 34"><g fill="none" stroke="#D9A441" stroke-width="1.2"><path d="M0 2 Q30 12 60 2 T120 2"/><path d="M20 7v6M60 2v9M100 7v6"/></g><g fill="#D9A441"><path d="M17 13h6l1 3-1 8h-6l-1-8z"/><path d="M96.5 13h7l1 3-1 9h-7l-1-9z" opacity=".85"/><path d="M63.5 15a6 6 0 1 1-5-7 4.6 4.6 0 1 0 5 7z"/><circle cx="40" cy="8" r="1.3"/><circle cx="80" cy="8" r="1.3"/></g></svg>');
function themeOn(c, nowMs){ return !!(c && c.theme === true) && state(nowMs == null ? Date.now() : nowMs, c).kind !== 'none'; }
function applyTheme(c){
  if(typeof document === 'undefined') return false;
  var on = themeOn(c), el = document.documentElement;
  el.classList.toggle('season-ramadan', on);
  if(on && !document.getElementById(TH_ID)){
    var s = document.createElement('style'); s.id = TH_ID;
    s.textContent = 'html.season-ramadan .topbar{position:relative}'
      + 'html.season-ramadan .topbar::after{content:"";position:absolute;left:0;right:0;bottom:-30px;height:34px;'
      + 'background:url("' + LANTERNS + '") repeat-x center top/120px 34px;pointer-events:none;z-index:2;opacity:.95}'
      + '@media (prefers-reduced-motion:no-preference){html.season-ramadan .topbar::after{animation:seasonSway 6s ease-in-out infinite alternate}}'
      + '@keyframes seasonSway{from{background-position-x:0}to{background-position-x:10px}}';
    (document.head || document.documentElement).appendChild(s);
  }
  return on;
}
/* عنوان قسم «من المجموعة» في موسم الثيم */
function railTitle(c, def){
  if(!themeOn(c)) return def;
  var k = state(Date.now(), c).kind;
  return k === 'before' ? 'جهّزي طرح رمضان 🌙' : k === 'eid' ? 'طرح العيد ✨' : 'اختاري طرحة العيد 🌙';
}
var api = { homeHtml: homeHtml, state: state, themeOn: themeOn, applyTheme: applyTheme, railTitle: railTitle, DEF: DEF };
if(typeof module !== 'undefined' && module.exports) module.exports = api;
else root.Season = api;
})(typeof window !== 'undefined' ? window : this);
