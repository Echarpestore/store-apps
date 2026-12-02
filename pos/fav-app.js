/* ============================================================
   ♥ fav-app.js — v1 — «المفضلة» في تطبيق العميلات (إيشارب · Glow)
   ------------------------------------------------------------
   قلب على كل منتج + فلتر «المفضلة» في «اطلبي». بيتحفظ على الجهاز لكل عميلة وبراند
   (localStorage) — مفيش سيرفر ولا رولز.
   الاستعمال: Fav.init({ brand, phone, onChange }) · Fav.has(key) · Fav.toggle(key, ev) ·
     Fav.heart(key, cls) → HTML زرار القلب · Fav.count() · Fav.keys()
   ============================================================ */
(function(){
'use strict';
var S = { brand:'echarpe', phone:'', onChange:null, set:{} };
var MAX = 200;
function key(){ return 'fav_v1_' + S.brand + '_' + (S.phone || 'x'); }
function esc(s){ return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){ return { '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]; }); }
function load(){
  S.set = {};
  try{ var a = JSON.parse(localStorage.getItem(key()) || '[]'); if(Array.isArray(a)) a.forEach(function(k){ if(k) S.set[String(k)] = 1; }); }catch(e){}
}
function save(){ try{ localStorage.setItem(key(), JSON.stringify(Object.keys(S.set).slice(-MAX))); }catch(e){} }
function css(){
  if(document.getElementById('favCss')) return;
  var st = document.createElement('style'); st.id = 'favCss';
  st.textContent = ''
    + '.fav-h{position:absolute;top:8px;inset-inline-start:8px;z-index:3;width:34px;height:34px;border-radius:50%;border:0;display:grid;place-items:center;'
    + 'background:rgba(255,255,255,.92);box-shadow:0 4px 12px -6px rgba(0,0,0,.45);cursor:pointer;padding:0;-webkit-tap-highlight-color:transparent}'
    + '.fav-h svg{width:18px;height:18px;fill:none;stroke:#1a1315;stroke-width:1.8}.fav-h.on svg{fill:#D4456F;stroke:#D4456F}'
    + '.fav-h:active{transform:scale(.9)}.fav-h.pop svg{animation:favPop .35s ease}@keyframes favPop{50%{transform:scale(1.35)}}'
    + '.fav-h.inline{position:static;flex:none;box-shadow:none;background:rgba(0,0,0,.06)}';
  document.head.appendChild(st);
}
var SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.3s-7.3-4.4-7.3-10A4.3 4.3 0 0 1 12 7.6a4.3 4.3 0 0 1 7.3 2.7c0 5.6-7.3 10-7.3 10z" stroke-linejoin="round"/></svg>';

function init(o){
  o = o || {};
  S.brand = o.brand === 'glow' ? 'glow' : 'echarpe';
  S.phone = String(o.phone || '');
  S.onChange = o.onChange || null;
  css(); load();
}
function has(k){ return !!S.set[String(k)]; }
function keys(){ return Object.keys(S.set); }
function count(){ return keys().length; }
function heart(k, cls){
  css();
  var on = has(k);
  return '<button type="button" class="fav-h' + (on ? ' on' : '') + (cls ? ' ' + cls : '') + '" data-fav="' + esc(k) + '" aria-pressed="' + on + '" aria-label="' + (on ? 'شيليها من المفضلة' : 'ضيفيها للمفضلة') + '"'
    + ' onclick="event.stopPropagation(); Fav.toggle(this.getAttribute(\'data-fav\'))">' + SVG + '</button>';
}
function toggle(k){
  k = String(k || ''); if(!k) return false;
  var on = !has(k);
  if(on) S.set[k] = 1; else delete S.set[k];
  save();
  // كل القلوب بنفس المفتاح على الشاشة تتحدّث من غير إعادة رسم
  try{
    document.querySelectorAll('.fav-h').forEach(function(b){
      if(b.getAttribute('data-fav') !== k) return;
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
      b.setAttribute('aria-label', on ? 'شيليها من المفضلة' : 'ضيفيها للمفضلة');
      b.classList.remove('pop'); void b.offsetWidth; if(on) b.classList.add('pop');
    });
  }catch(e){}
  try{ if(navigator.vibrate) navigator.vibrate(8); }catch(e){}
  if(S.onChange) try{ S.onChange(k, on); }catch(e){}
  return on;
}

window.Fav = { init: init, has: has, keys: keys, count: count, heart: heart, toggle: toggle };
})();
