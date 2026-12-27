// ============================================================
// 🩺 v801 دكتور الطابعات
// بيفحص طابعات الجهاز، بيصلّح اللي يتصلّح من البرنامج، ويمشي مع الموظف في الباقي.
// قواعد: مبيمسحش اختيار محفوظ أبدًا · مبيختارش لوحده لو فيه أكتر من احتمال ·
//        لو ويندوز رجّع قايمة فاضية (الـSpooler واقع) مبيلمسش حاجة.
// ============================================================
'use strict';
const PD_ZEBRA = /zebra|zdesigner|\b(?:t?lp|gk|gx|gc|zd)[\s-]?\d{3,4}/i;
const PD_LABEL = /label|barcode|\btsc\b|godex|argox|\bxp-?\w{0,2}\d{3}b\b/i;
const PD_RECEIPT = /receipt|\bpos|thermal|\bxp|xprinter|epson|\btm-|star|bixolon|srp|rongta|\brp\d|sewoo|citizen|80\s?mm|58\s?mm|\b80\b|\b58\b|80c/i;
const PD_NOT = /pdf|xps|onenote|fax|anydesk|teamviewer|laserjet|deskjet|officejet|\bcanon\b|brother/i;

// Zebra مؤكدة — دي اللي بنمنع الفواتير تروح لها
function pdIsZebra(n){ return PD_ZEBRA.test(String(n || '')); }
function pdIsLabel(n){ return pdIsZebra(n) || PD_LABEL.test(String(n || '')); }
function pdBase(n){ return String(n || '').replace(/\s*\([^()]*\d+\)\s*$/, '').trim().toLowerCase(); }

// اسم واحد مؤكد أو '' — لو فيه احتمالين الموظف هو اللي يختار
function pdPick(printers, kind){
  const real = (printers || []).filter(p => p && p.name && !PD_NOT.test(p.name));
  let c;
  if(kind === 'label') c = real.filter(p => pdIsLabel(p.name));
  else{
    const non = real.filter(p => !pdIsLabel(p.name));
    c = non.filter(p => PD_RECEIPT.test(p.name));
    if(!c.length) c = non;
  }
  return c.length === 1 ? c[0].name : '';
}

// auto=true: وقت الفتح — بيصلّح الغلط بس، ومبيملاش خانة حد سايبها فاضية بقصد
function pdPlan(printers, cfg, auto){
  const out = { cfg: Object.assign({}, cfg || {}), changes: [], problems: [] };
  const list = (printers || []).filter(p => p && p.name);
  if(!list.length){ out.problems.push({ code:'none', text:'ويندوز مش شايف ولا طابعة' }); return out; }
  const has = n => list.some(p => p.name === n);
  const twin = n => { const t = list.filter(p => pdBase(p.name) === pdBase(n)); return t.length === 1 ? t[0].name : ''; };
  const set = (k, v, label) => { if(v && out.cfg[k] !== v){ out.cfg[k] = v; out.changes.push(label + ' ← ' + v); return true; } return false; };
  const fresh = !cfg || !('invoicePrinter' in cfg || 'labelPrinter' in cfg);

  const inv = out.cfg.invoicePrinter || '';
  if(inv && pdIsZebra(inv)){
    if(!set('invoicePrinter', pdPick(list, 'receipt'), '🧾 الفواتير')) out.problems.push({ code:'inv_zebra', text:'الفواتير متوجهة على طابعة الليبل — اختار طابعة الفواتير تحت' });
  }else if(inv && !has(inv)){
    if(!set('invoicePrinter', twin(inv) || pdPick(list, 'receipt'), '🧾 الفواتير')) out.problems.push({ code:'inv_missing', text:'طابعة الفواتير «' + inv + '» مش موجودة في ويندوز' });
  }else if(!inv && (!auto || fresh)){
    if(!set('invoicePrinter', pdPick(list, 'receipt'), '🧾 الفواتير')) out.problems.push({ code:'inv_none', text:'مفيش طابعة فواتير متختارة' });
  }
  const lab = out.cfg.labelPrinter || '';
  if(lab && !has(lab)){
    if(!set('labelPrinter', twin(lab) || pdPick(list, 'label'), '🏷️ الليبل')) out.problems.push({ code:'lab_missing', text:'طابعة الليبل «' + lab + '» مش موجودة في ويندوز' });
  }else if(!lab && (!auto || fresh)){
    set('labelPrinter', pdPick(list, 'label'), '🏷️ الليبل');
  }
  const dr = out.cfg.drawerPrinter || '';
  if(dr && (!has(dr) || pdIsZebra(dr))){
    const v = (!pdIsZebra(dr) && twin(dr)) || (has(out.cfg.invoicePrinter) && !pdIsZebra(out.cfg.invoicePrinter) ? out.cfg.invoicePrinter : '');
    if(!set('drawerPrinter', v, '💰 الدرج')) out.problems.push({ code:'drawer', text:'طابعة درج الكاش مش مظبوطة' });
  }
  [['invoicePrinter','طابعة الفواتير'], ['labelPrinter','طابعة الليبل']].forEach(([k, l]) => {
    const p = list.find(x => x.name === out.cfg[k]);
    const s = p && pdStatusText(p.status);
    if(s) out.problems.push({ code:'status', text: l + ': ' + s });
  });
  return out;
}
// حالة ويندوز (لو نسخة البرنامج بترجّعها)
function pdStatusText(s){
  s = Number(s) || 0;
  const m = [[0x80,'مش متوصلة / مقفولة (Offline)'],[0x10,'الورق خلص'],[0x40,'مشكلة في الورق'],[0x8,'الورق محشور'],[0x400000,'الغطا مفتوح'],[0x1,'موقوفة (Paused)'],[0x100000,'محتاجة حد يبص عليها'],[0x2,'فيها عطل']];
  const f = m.find(x => s & x[0]);
  return f ? f[1] : '';
}

// ---------------- حفظ: على الجهاز + السيرفر بالجهاز + السيرفر بالفرع ----------------
function pdBranch(){ try{ return (typeof currentBranch !== 'undefined' && currentBranch) || ''; }catch(e){ return ''; } }
function pdBranchDoc(){ const b = pdBranch(); return b ? 'printers_br_' + String(b).replace(/[\/\s.]+/g, '_') : ''; }
function pdSave(cfg){
  const c = { invoicePrinter: cfg.invoicePrinter || '', labelPrinter: cfg.labelPrinter || '', drawerPrinter: cfg.drawerPrinter || '' };
  try{ localStorage.setItem('pos_printers', JSON.stringify(c)); }catch(e){}
  window._printerCfgCache = c;
  const put = id => { try{ db.collection(TEST_SETTINGS).doc(id).set(c).catch(() => {}); }catch(e){} };
  put('printers_' + _deviceKey());
  if(pdBranchDoc()) put(pdBranchDoc());
}
function pdRaw(){
  try{ const l = localStorage.getItem('pos_printers'); if(l) return JSON.parse(l); }catch(e){}
  return window._printerCfgCache || null;
}
async function pdBranchCfg(printers){
  try{
    if(!pdBranchDoc()) return null;
    const s = await db.collection(TEST_SETTINGS).doc(pdBranchDoc()).get();
    if(!s.exists) return null;
    const d = s.data() || {}, ok = n => (n && printers.some(p => p.name === n)) ? n : '';
    const c = { invoicePrinter: ok(d.invoicePrinter), labelPrinter: ok(d.labelPrinter), drawerPrinter: ok(d.drawerPrinter) };
    return (c.invoicePrinter || c.labelPrinter) ? c : null;
  }catch(e){ return null; }
}

// بترجع true لما تخلص (عشان المؤقت يقف)
async function pdAutoHeal(){
  if(typeof window.posShell === 'undefined') return true;
  if(!pdBranch()) return false;
  let list; try{ list = await window.posShell.listPrinters(); }catch(e){ return false; }
  if(!list || !list.length) return false;
  const had = pdRaw();
  const base = had || await pdBranchCfg(list);
  const plan = pdPlan(list, base, true);
  if(plan.changes.length || (!had && base)){
    pdSave(plan.cfg);
    showToast('🖨️ طابعات الجهاز اتظبطت لوحدها ✅');
  }
  return true;
}
(function(){
  let n = 0;
  const tick = async () => { n++; let ok = false; try{ ok = await pdAutoHeal(); }catch(e){} if(!ok && n < 40) setTimeout(tick, 15000); };
  if(typeof window !== 'undefined' && window.posShell) setTimeout(tick, 9000);
})();

// ---------------- لما طباعة تفشل: زرار صغير، من غير ما نقطع البيع ----------------
function pdOnPrintFail(){
  if(document.getElementById('pdFailBtn')) return;
  const b = document.createElement('button');
  b.id = 'pdFailBtn'; b.textContent = '🩺 الطابعة فيها مشكلة — دوس هنا';
  b.style.cssText = 'position:fixed; bottom:16px; left:16px; z-index:99990; padding:12px 16px; border:none; border-radius:12px; background:#b42318; color:#fff; font:800 14px inherit; cursor:pointer;';
  b.onclick = () => { b.remove(); openPrinterDoctor(); };
  document.body.appendChild(b);
  setTimeout(() => b.remove(), 90000);
}

// ---------------- الشاشة ----------------
const PD_FIX_URL = 'www.echarpe.store/pos/printer-fix.cmd';
const PD_WIN = 'لسه؟ شغّل «إصلاح ويندوز» اللي تحت.';
const PD_SYMPTOMS = [
  ['مش بتطبع خالص', ['الطابعة منوّرة؟ لو لأ: الكهربا والزرار.', 'شيل كابل الـUSB وركّبه في **نفس** الفتحة.', 'الورق موجود والغطا مقفول كويس.', PD_WIN]],
  ['ليبلات فاضية كتير / بتفوّت ليبلات', ['افتح الغطا: الرول راكب مظبوط وورقة الليبل بين الدليلين، واقفل كويس.', 'اطفي الطابعة. دوس على زرارها وانت بتشغّلها، وسيبه أول ما اللمبة تبدأ تفلاش. هتطلّع كام ليبل وتتظبط.', 'لو طبعت كلام غريب بعدها: دوس الزرار مرة واحدة.', 'لو النوع «Plus»: والطابعة شغالة، دوس الزرار باستمرار وسيبه بعد **فلاشتين** ورا بعض.', 'اتأكد إن مقاس الليبل المكتوب فوق هو مقاس الرول الحقيقي.', 'لسه؟ شغّل «إصلاح ويندوز» اللي تحت واختار Yes لما يسأل عن طابعة الليبل.']],
  ['الكلام مقطوع أو نازل بين ليبلين', ['قيس الليبل بالمسطرة وقارنه بالمقاس المكتوب فوق.', 'لو المقاس مختلف: المدير يغيّره من «تصميم الفاتورة».', 'لو زي بعض: اعمل خطوات «ليبلات فاضية».']],
  ['الطباعة باهتة أو فيها خطوط بيضا', ['اطفي الطابعة وسيبها تبرد 5 دقايق.', 'امسح راس الطباعة (الشريط الغامق جوه الغطا) بقطنة وكحول، وسيبه ينشف.', 'جرّب رول ورق تاني.', 'خط أبيض ثابت في نفس المكان بعد التنضيف = راس الطباعة تلف ومحتاج يتغيّر.']],
  ['الورقة بتطلع بيضا', ['الرول مقلوب: اخربش الورقة بضفرك — الوش اللي بيسوّد هو وش الطباعة.', 'اقلب الرول وجرّب.']],
  ['بتطبع رموز وكلام غريب', ['اطفي الطابعة 10 ثواني وشغّلها.', PD_WIN, 'لو فضلت: تعريف الطابعة في ويندوز غلط ومحتاج يتسطّب من جديد.']],
  ['بتطبع حاجات قديمة أو بتكرر', ['فيه أوامر معلّقة في ويندوز. شغّل «إصلاح ويندوز» اللي تحت — بيمسحها.']],
  ['الفاتورة بتطلع من طابعة الليبل', ['دوس «🔧 افحص وصلّح» فوق.', 'لو متصلحتش: اختار طابعة الفواتير بإيدك من القايمة.']],
  ['الدرج مش بيفتح', ['كابل الدرج راكب في **طابعة الفواتير** (مش في الراوتر أو الكمبيوتر).', 'مفتاح الدرج مش مقفول.', 'طابعة الدرج المختارة فوق هي طابعة الفواتير.', 'جرّب زرار «اختبار الدرج».']]
];
function _pdMd(s){ return esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>'); }

async function openPrinterDoctor(){
  let ov = document.getElementById('printerDoctor');
  if(!ov){
    ov = document.createElement('div');
    ov.id = 'printerDoctor'; ov.dir = 'rtl';
    ov.style.cssText = 'position:fixed; inset:0; z-index:99980; background:rgba(0,0,0,.55); display:flex; justify-content:center; align-items:flex-start; overflow:auto; padding:20px 12px;';
    document.body.appendChild(ov);
  }
  ov.innerHTML = `<style>
    #printerDoctor .pdB{background:#fff;color:#1b1b1f;width:100%;max-width:560px;border-radius:16px;padding:18px;font-size:14px;line-height:1.7}
    #printerDoctor button,#printerDoctor select{font:inherit;color:#1b1b1f}
    #printerDoctor .pdBtn{padding:11px 12px;border-radius:10px;border:1px solid #d5d5dc;background:#f6f6f9;font-weight:700;cursor:pointer}
    #printerDoctor .pdMain{width:100%;background:#1b1b1f;color:#fff;border:none;padding:14px;margin-top:10px}
    #printerDoctor select{width:100%;padding:9px;border-radius:8px;border:1px solid #d5d5dc;background:#fff}
    #printerDoctor .pdH{font-weight:800;margin:18px 0 6px}
    #printerDoctor details{border-bottom:1px solid #ececf0;padding:9px 0} #printerDoctor summary{cursor:pointer;font-weight:700}
    #printerDoctor ol{margin:6px 0;padding-inline-start:22px}
  </style><div class="pdB">
    <div style="display:flex;justify-content:space-between;align-items:center"><b style="font-size:18px">🩺 دكتور الطابعات</b>
      <button class="pdBtn" onclick="closePrinterDoctor()">✕ قفل</button></div>
    <div id="pdStatus"></div>
    <button class="pdBtn pdMain" onclick="pdFixNow()">🔧 افحص وصلّح</button>
    <div id="pdPick"></div>
    <div class="pdH">جرّب</div>
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <button class="pdBtn" onclick="testInvoicePrinter()">🧾 فاتورة</button>
      <button class="pdBtn" onclick="testLabelPrinter()">🏷️ ليبل</button>
      <button class="pdBtn" onclick="testCashDrawer()">💰 اختبار الدرج</button></div>
    <div class="pdH">لسه فيه مشكلة؟ اختار اللي بيحصل</div>
    ${PD_SYMPTOMS.map(s => `<details><summary>${esc(s[0])}</summary><ol>${s[1].map(x => '<li>' + _pdMd(x) + '</li>').join('')}</ol></details>`).join('')}
    <div class="pdH">🪟 إصلاح ويندوز</div>
    <div>بيمسح أوامر الطباعة المعلّقة، وبيرجّع الطابعة Online، وبيظبط طابعة الليبل. الفواتير المعلّقة اللي متطبعتش هتتمسح — اطبعها تاني من سجل المبيعات.</div>
    <a class="pdBtn" style="display:block;text-align:center;text-decoration:none;color:#1b1b1f;margin-top:8px" href="printer-fix.cmd" download="printer-fix.cmd">⬇️ نزّل وشغّل</a>
    <div style="font-size:12px;color:#666;margin-top:6px">لو منزلش من هنا، افتح في Chrome على نفس الكمبيوتر:<br><b dir="ltr" style="user-select:all">${PD_FIX_URL}</b></div>
  </div>`;
  await pdRender();
}
function closePrinterDoctor(){
  const o = document.getElementById('printerDoctor'); if(o) o.remove();
  if(typeof reclaimWindowFocus === 'function') reclaimWindowFocus(100);
}
async function pdRender(done){
  const st = document.getElementById('pdStatus'), pk = document.getElementById('pdPick');
  if(!st) return;
  if(typeof window.posShell === 'undefined'){
    st.innerHTML = '<div>⚠️ الكاشير مفتوح من المتصفح. الفحص والطباعة المباشرة بيشتغلوا من برنامج الكاشير على الويندوز بس.</div>';
    pk.innerHTML = ''; return;
  }
  let list = [], err = '';
  try{ list = await window.posShell.listPrinters() || []; }catch(e){ err = (e && e.message) || String(e); }
  const cfg = pdRaw() || {};
  const plan = pdPlan(list, cfg, false);
  const sz = typeof labelSizeMM === 'function' ? labelSizeMM() : null;
  const rows = [];
  if(err) rows.push('❌ ويندوز مردّش: ' + esc(err));
  (done || []).forEach(c => rows.push('✅ اتصلّح: ' + esc(c)));
  plan.changes.forEach(c => rows.push('🔧 محتاج يتصلّح: ' + esc(c)));
  plan.problems.forEach(p => rows.push('❌ ' + esc(p.text)));
  if(plan.problems.some(p => p.code === 'none' || /_missing$/.test(p.code))) rows.push('👉 اتأكد من الكهربا وكابل الـUSB، وبعدين شغّل «إصلاح ويندوز» تحت.');
  if(!rows.length || (done && !plan.changes.length && !plan.problems.length)) rows.push('✅ الإعدادات سليمة. لو الطباعة نفسها وحشة، اختار المشكلة من تحت.');
  if(sz) rows.push('🏷️ مقاس الليبل في البرنامج: <b dir="ltr">' + sz.w + '×' + sz.h + ' mm</b>');
  st.innerHTML = rows.map(r => '<div style="margin-top:6px">' + r + '</div>').join('');
  const sel = (k, l) => {
    const cur = cfg[k] || '', miss = cur && !list.some(p => p.name === cur);
    return `<label style="display:block;margin-top:8px;font-size:12.5px">${l}</label><select id="pd_${k}" onchange="pdChoose('${k}', this.value)"><option value="">— مش متختارة —</option>${miss ? `<option selected value="${esc(cur)}">⚠️ ${esc(cur)} (مش موجودة)</option>` : ''}${list.map(p => `<option value="${esc(p.name)}" ${p.name === cur ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>`;
  };
  pk.innerHTML = sel('invoicePrinter', '🧾 طابعة الفواتير') + sel('labelPrinter', '🏷️ طابعة الليبل') + sel('drawerPrinter', '💰 طابعة الدرج');
}
async function pdFixNow(){
  if(typeof window.posShell === 'undefined'){ await pdRender(); return; }
  let list = []; try{ list = await window.posShell.listPrinters() || []; }catch(e){}
  let base = pdRaw();
  if(!base && list.length) base = await pdBranchCfg(list);
  const plan = pdPlan(list, base, false);
  if(plan.changes.length || (base && !pdRaw())) pdSave(plan.cfg);
  await pdRender(plan.changes);
}
async function pdChoose(k, v){
  if(k === 'invoicePrinter' && pdIsZebra(v)){ showToast('دي طابعة ليبل — الفواتير مينفعش تطلع عليها', 'err'); await pdRender(); return; }
  const c = Object.assign({}, pdRaw() || {}); c[k] = v; pdSave(c);
  showToast('اتحفظ ✅'); await pdRender();
}
if(typeof window !== 'undefined') Object.assign(window, { openPrinterDoctor, closePrinterDoctor, pdFixNow, pdChoose, pdOnPrintFail, pdSave, pdIsZebra, pdPlan, pdAutoHeal });
