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
/* 🕌 مواقيت الصلاة — طريقة الهيئة المصرية العامة للمساحة (الفجر 19.5° · المغرب = الغروب)، القاهرة.
   متراجعة على مواقيت منشورة (مارس/أبريل/ديسمبر) بفرق دقيقة على الأكتر. */
var CAIRO = { lat: 30.0444, lng: 31.2357 };
function jdOf(y, m, d){ if(m <= 2){ y--; m += 12; } var A = Math.floor(y / 100), B = 2 - A + Math.floor(A / 4); return Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) + d + B - 1524.5; }
function sunAt(jd){
  var D = jd - 2451545.0, R = Math.PI / 180;
  var g = (357.529 + 0.98560028 * D) % 360, q = (280.459 + 0.98564736 * D) % 360;
  var L = (q + 1.915 * Math.sin(g * R) + 0.020 * Math.sin(2 * g * R)) % 360, e = 23.439 - 0.00000036 * D;
  var RA = Math.atan2(Math.cos(e * R) * Math.sin(L * R), Math.cos(L * R)) / R / 15;
  var eq = q / 15 - (((RA % 24) + 24) % 24); eq = (((eq + 12) % 24) + 24) % 24 - 12;
  return { decl: Math.asin(Math.sin(e * R) * Math.sin(L * R)) / R, eq: eq };
}
/* فرق توقيت القاهرة بالساعات في اللحظة دي (بيحسب الصيفي لوحده) */
function cairoOffset(ms){
  try{
    var p = new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Cairo', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(ms));
    var o = {}; p.forEach(function(x){ o[x.type] = x.value; });
    var asUtc = Date.UTC(+o.year, +o.month - 1, +o.day, +o.hour % 24, +o.minute);
    return Math.round((asUtc - Math.floor(ms / 6e4) * 6e4) / 36e5 * 4) / 4;
  }catch(e){ return 2; }
}
/* { fajr, maghrib } كـ ms (UTC) لليوم اللي رقمه dn (أيام من 1970) في القاهرة */
function prayerDay(dn){
  var dt = new Date(dn * 864e5), y = dt.getUTCFullYear(), m = dt.getUTCMonth() + 1, d = dt.getUTCDate(), R = Math.PI / 180;
  var J = jdOf(y, m, d) - CAIRO.lng / 360;
  var noon = 12 - sunAt(J + 0.5).eq;
  function hAngle(ang, t){ var s = sunAt(J + t); return Math.acos((-Math.sin(ang * R) - Math.sin(s.decl * R) * Math.sin(CAIRO.lat * R)) / (Math.cos(s.decl * R) * Math.cos(CAIRO.lat * R))) / R / 15; }
  var utcH = function(h){ return h - CAIRO.lng / 15; };                 // ساعات «محلية شمسية» ← UTC
  var fajr = utcH(noon - hAngle(19.5, 5 / 24)), mag = utcH(noon + hAngle(0.833, 18 / 24));
  var r = function(h){ return dn * 864e5 + Math.floor(h * 60) * 6e4; };   // تقريب لتحت زي الجداول المنشورة
  return { fajr: r(fajr), maghrib: r(mag) };
}
function clockAr(ms){
  var off = cairoOffset(ms), t = new Date(ms + off * 36e5), h = t.getUTCHours(), mi = t.getUTCMinutes();
  var pm = h >= 12, h12 = h % 12 || 12;
  return h12 + ':' + (mi < 10 ? '0' : '') + mi + (pm ? ' م' : ' ص');
}
function leftAr(ms){
  var m = Math.max(0, Math.ceil(ms / 6e4)), h = Math.floor(m / 60), mm = m % 60;
  if(h && mm) return (h === 1 ? 'ساعة' : h === 2 ? 'ساعتين' : h + ' ساعات') + ' و' + mm + ' دقيقة';
  if(h) return h === 1 ? 'ساعة' : h === 2 ? 'ساعتين' : h + ' ساعات';
  return mm <= 1 ? 'دقيقة' : mm + ' دقيقة';
}
/* حالة الصيام دلوقتي: { fajr, maghrib, line } */
function fastInfo(nowMs){
  var dn = cairoDay(nowMs), p = prayerDay(dn), line;
  if(nowMs < p.fajr) line = '⏳ باقي ' + leftAr(p.fajr - nowMs) + ' على الإمساك';
  else if(nowMs < p.maghrib) line = '⏳ باقي ' + leftAr(p.maghrib - nowMs) + ' على الفطار';
  else { var nx = prayerDay(dn + 1); line = 'فطار شهي 🤍 · الإمساك بكرة ' + clockAr(nx.fajr); }
  return { fajr: p.fajr, maghrib: p.maghrib, line: line };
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
    + '.season-card.eid .sc-num{color:#fff}'
    + '.season-card.ramadan{display:block;padding:16px 18px 12px}'
    + '.season-card .sc-head{display:flex;align-items:center;gap:10px;flex-wrap:wrap}'
    + '.season-card .sc-head b{display:inline;font-size:17px}'
    + '.season-card .sc-head span{font-size:12.5px;opacity:.85}'
    + '.season-card .sc-eid{margin-inline-start:auto;background:#FFD678;color:#1F2A44;font-weight:900;border-radius:99px;padding:3px 10px;font-size:12px!important;opacity:1!important}'
    + '.season-card .sc-times{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:12px}'
    + '.season-card .sc-times div{background:rgba(255,255,255,.08);border:1px solid rgba(255,214,120,.25);border-radius:14px;padding:10px 12px}'
    + '.season-card .sc-times small{display:block;font-size:11.5px;opacity:.8;margin:0}'
    + '.season-card .sc-times b{display:block;font-size:22px;color:#FFD678;font-variant-numeric:tabular-nums;margin-top:2px}'
    + '.season-card .sc-live{margin-top:10px;font-weight:800;font-size:14px}'
    + '.season-card .sc-note{font-size:10.5px;opacity:.6;margin-top:2px}';
  (document.head || document.documentElement).appendChild(s);
}
/* 🌙 كارت رمضان: يوم كام · الفجر (الإمساك) · المغرب (الفطار) · باقي على الفطار/الإمساك لايف · وفي العشر الأواخر باقي على العيد */
function ramadanHtml(s){
  var f = fastInfo(Date.now());
  var eid = s.day >= 21 ? '<span class="sc-eid">🎉 باقي ' + dayWord(s.days) + ' على العيد</span>' : '';
  return '<div class="season-card ramadan" role="note">'
    + '<div class="sc-head"><b>رمضان كريم 🌙</b><span>يوم ' + s.day + '</span>' + eid + '</div>'
    + '<div class="sc-times">'
    +   '<div><small>الفجر · الإمساك</small><b>' + clockAr(f.fajr) + '</b></div>'
    +   '<div><small>المغرب · الفطار</small><b>' + clockAr(f.maghrib) + '</b></div>'
    + '</div>'
    + '<div class="sc-live" data-season-live>' + f.line + '</div>'
    + '<div class="sc-note">بتوقيت القاهرة</div>'
    + '</div>';
}
var liveTimer = null;
function startLive(){
  if(liveTimer || typeof document === 'undefined' || typeof setInterval === 'undefined') return;
  liveTimer = setInterval(function(){
    var el = document.querySelector('[data-season-live]'); if(!el) return;
    try{ el.textContent = fastInfo(Date.now()).line; }catch(e){}
  }, 30000);
}
function homeHtml(c){
  var s = state(Date.now(), c);
  if(s.kind === 'none') return '';
  ensureCss();
  if(s.kind === 'first' || s.kind === 'ramadan') startLive();
  var num = '', title = '', sub = '', cls = 'season-card', icon = '🌙';
  if(s.kind === 'before'){
    num = s.days; title = 'باقي ' + dayWord(s.days) + ' على رمضان'; sub = '';
  } else if(s.kind === 'first' || s.kind === 'ramadan'){
    return ramadanHtml(s);
  } else {
    cls += ' eid'; icon = '🎉'; title = 'عيد سعيد'; sub = 'كل سنة وانتِ طيبة 🤍';
  }
  return '<div class="' + cls + '" role="note">'
    + (num !== '' ? '<span class="sc-num">' + num + '</span>' : '<span class="sc-moon">' + icon + '</span>')
    + '<span class="sc-txt"><b>' + title + '</b>' + (sub ? '<small>' + sub + '</small>' : '') + '</span>'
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
  return k === 'before' ? def : k === 'eid' ? 'طرح العيد ✨' : 'اختاري طرحة العيد 🌙';
}
var api = { homeHtml: homeHtml, state: state, themeOn: themeOn, applyTheme: applyTheme, railTitle: railTitle, prayerDay: prayerDay, fastInfo: fastInfo, clockAr: clockAr, cairoDay: cairoDay, DEF: DEF };
if(typeof module !== 'undefined' && module.exports) module.exports = api;
else root.Season = api;
})(typeof window !== 'undefined' ? window : this);
