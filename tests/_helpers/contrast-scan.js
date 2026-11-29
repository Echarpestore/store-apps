// 🔍 فحص تباين آلي: بيرجّع كل نص ظاهر جوه عنصر تباينه مع خلفيته الفعلية أقل من الحد.
// الاستخدام داخل الصفحة: await page.evaluate(SCAN_SRC + '; return contrastScan(el, 3.2)')  أو page.addScriptTag({content: SCAN_SRC})
'use strict';
const SCAN_SRC = `
window.contrastScan = function(root, min, pageBg){
  min = min || 3.2; pageBg = pageBg || [244,242,238];
  var lum = function(c){ var a = c.map(function(v){ v /= 255; return v <= 0.03928 ? v/12.92 : Math.pow((v+0.055)/1.055, 2.4); }); return 0.2126*a[0] + 0.7152*a[1] + 0.0722*a[2]; };
  var parse = function(s){ var m = String(s).match(/rgba?\\(([^)]+)\\)/); if(!m) return null; var x = m[1].split(',').map(Number); return { c:[x[0],x[1],x[2]], a: x.length > 3 ? x[3] : 1 }; };
  var bgOf = function(el){ var base = pageBg.slice(), chain = [], e; for(e = el; e && e.nodeType === 1; e = e.parentElement) chain.push(e);
    for(var k = chain.length-1; k >= 0; k--){ var cs = getComputedStyle(chain[k]); var b = parse(cs.backgroundColor);
      if(b && b.a > 0) base = base.map(function(v, j){ return Math.round(v*(1-b.a) + b.c[j]*b.a); });
      if(/gradient/.test(cs.backgroundImage)){ var g = cs.backgroundImage.match(/rgba?\\([^)]+\\)/); var gc = g && parse(g[0]); if(gc && gc.a > 0.5) base = gc.c; } }
    return base; };
  var out = [], seen = {}; var w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while(w.nextNode()){ var t = w.currentNode; var txt = t.nodeValue.replace(/\\s+/g,' ').trim(); if(txt.length < 2) continue; var el = t.parentElement; if(!el) continue;
    var r = el.getClientRects(); if(!r.length) continue; var cs = getComputedStyle(el); if(cs.visibility === 'hidden' || Number(cs.opacity) === 0) continue;
    var fg = parse(cs.color); if(!fg) continue; var bg = bgOf(el); var fgc = fg.c.map(function(v, j){ return Math.round(v*fg.a + bg[j]*(1-fg.a)); });
    var L1 = lum(fgc), L2 = lum(bg); var ratio = (Math.max(L1,L2)+0.05)/(Math.min(L1,L2)+0.05);
    if(ratio < min){ var key = cs.color + '|' + bg.join(',') + '|' + txt.slice(0,10); if(seen[key]) continue; seen[key] = 1;
      out.push(ratio.toFixed(1) + ' fg=' + cs.color.replace(/\\s/g,'') + ' bg=' + bg.join(',') + ' <' + el.tagName.toLowerCase() + (el.id ? '#'+el.id : '') + (typeof el.className === 'string' && el.className ? '.'+el.className.split(' ')[0] : '') + '> style="' + (el.getAttribute('style')||'').slice(0,80) + '" «' + txt.slice(0,26) + '»'); } }
  return out; };`;
module.exports = { SCAN_SRC };
