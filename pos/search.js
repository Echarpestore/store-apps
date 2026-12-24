// ============================================================
// search.js — البحث الشامل Local-first
// ------------------------------------------------------------
// البحث أثناء الكتابة = Local only (0 Firestore queries).
// Enter فقط، ولو مفيش نتيجة محلية، يسمح fallback مستهدف للسيرفر.
// ============================================================

let globalSearchTimer = null;
const GLOBAL_SEARCH_MAX = 15;
let _globalSearchSeq = 0;

const _globalInput = document.getElementById('globalSearchInput');
_globalInput.addEventListener('input', (e)=>{
  const q = e.target.value.trim();
  clearTimeout(globalSearchTimer);
  const box = document.getElementById('globalSearchResults');
  if(!q){ box.style.display = 'none'; box.innerHTML = ''; return; }
  globalSearchTimer = setTimeout(()=> runGlobalSearch(q, { allowRemoteFallback:false }), 180);
});
_globalInput.addEventListener('keydown', (e)=>{
  if(e.key !== 'Enter') return;
  const q = e.target.value.trim();
  if(!q) return;
  e.preventDefault();
  clearTimeout(globalSearchTimer);
  runGlobalSearch(q, { allowRemoteFallback:true });
});

async function runGlobalSearch(q, opts){
  opts = opts || {};
  const seq = ++_globalSearchSeq;
  const box = document.getElementById('globalSearchResults');
  box.style.display = 'block';
  box.innerHTML = '<div style="padding:12px; color:#888; font-size:12px;">بيدوّر محليًا...</div>';

  const results = { invoices: [], customers: [], products: [] };
  const _sm = (typeof searchMatch === 'function') ? searchMatch
            : (h, qq)=> String(h||'').toLowerCase().includes(String(qq||'').toLowerCase());
  const _bp = (typeof barcodePrefix === 'function') ? barcodePrefix
            : (bc, qq)=> String(bc||'').toLowerCase().startsWith(String(qq||'').toLowerCase());

  // المنتجات موجودة في الذاكرة أصلًا — صفر reads.
  results.products = allInventory.filter(p=>
    _sm(p.name, q) || _bp(p.barcode, q)
  ).sort((a,b)=>{
    const qa = String(a.barcode||''), qb = String(b.barcode||'');
    return ((qb===q)-(qa===q)) || (qa.length - qb.length);
  }).slice(0, GLOBAL_SEARCH_MAX);
  // ⌨️ v792: نفس الضغطات على اللغة التانية — بتتضاف **بعد** نتايج اللي اتكتب
  const _kbAlt = (typeof kbSwap === 'function') ? kbSwap(q) : '';
  let _kbHit = false;
  if(_kbAlt && results.products.length < GLOBAL_SEARCH_MAX){
    const extra = allInventory.filter(p=> results.products.indexOf(p) < 0 && _sm(p.name, _kbAlt)).slice(0, GLOBAL_SEARCH_MAX - results.products.length);
    if(extra.length){ _kbHit = true; results.products = results.products.concat(extra); }
  }

  // العملاء والفواتير من IndexedDB/local memory فقط أثناء الكتابة.
  try{
    if(window.POSLocalSearchCache){
      await window.POSLocalSearchCache.ensureBranch(currentBranch);
      results.customers = window.POSLocalSearchCache.searchCustomers(q, GLOBAL_SEARCH_MAX);
      results.invoices = window.POSLocalSearchCache.searchInvoices(q, GLOBAL_SEARCH_MAX);
      if(_kbAlt && results.customers.length < GLOBAL_SEARCH_MAX){
        const have = {}; results.customers.forEach(c=>{ have[c.phone] = 1; });
        const more = (window.POSLocalSearchCache.searchCustomers(_kbAlt, GLOBAL_SEARCH_MAX) || []).filter(c=> !have[c.phone]).slice(0, GLOBAL_SEARCH_MAX - results.customers.length);
        if(more.length){ _kbHit = true; results.customers = results.customers.concat(more); }
      }
    }
  }catch(e){ console.warn('local search', e); }
  results.kbAlt = _kbHit ? _kbAlt : '';
  results.custTotal = Math.max(results.customers.total || 0, results.customers.length);

  // لو المستخدم ضغط Enter ومفيش عميل/فاتورة محليًا، نعمل fallback مستهدف فقط.
  // ده يحافظ على إمكانية إيجاد فاتورة قديمة جدًا خارج bootstrap المحلي بدون
  // ما كل حرف مكتوب يعمل قراءة من Firestore.
  if(opts.allowRemoteFallback && !results.customers.length && !results.invoices.length
     && q.length >= 3 && navigator.onLine !== false && window.POSLocalSearchCache){
    box.innerHTML = '<div style="padding:12px; color:#888; font-size:12px;">مش موجود محليًا — بدوّر على السيرفر مرة واحدة...</div>';
    try{
      const remote = await window.POSLocalSearchCache.remoteFallback(q, GLOBAL_SEARCH_MAX);
      if(remote){ results.customers = remote.customers || []; results.invoices = remote.invoices || []; }
    }catch(e){ console.warn('remote search fallback', e); }
  }

  // 🔎 v797: مفيش ولا عميل بالاسم → الأسماء القريبة (Sara = سارة)
  if(!results.customers.length && window.POSLocalSearchCache && window.POSLocalSearchCache.searchCustomersNear){
    results.customers = window.POSLocalSearchCache.searchCustomersNear(q, GLOBAL_SEARCH_MAX) || [];
    results.custNear = results.customers.length > 0; results.custTotal = Math.max(results.customers.total || 0, results.customers.length);
  }
  results.custLoading = !!(window.POSLocalSearchCache && window.POSLocalSearchCache.customersReady && !window.POSLocalSearchCache.customersReady() && navigator.onLine !== false);

  if(seq !== _globalSearchSeq) return; // نتيجة بحث قديم وصلت بعد كتابة جديدة
  renderGlobalSearchResults(q, results, opts);
}

function renderGlobalSearchResults(q, results, opts){
  const box = document.getElementById('globalSearchResults');
  const totalFound = results.invoices.length + results.customers.length + results.products.length;
  if(totalFound === 0){
    const hint = (opts && opts.allowRemoteFallback)
      ? ''
      : '<div style="margin-top:6px;font-size:10px;color:#aaa;">لو بتدور على عميل أو فاتورة قديمة اضغط Enter للبحث على السيرفر.</div>';
    box.innerHTML = '<div style="padding:14px; color:#888; font-size:12px; text-align:center;">مفيش نتائج لـ "' + q + '"' + (results.custLoading ? '<div style="margin-top:6px;font-size:12px;font-weight:800;color:#7a4b00;">⏳ العملاء لسه بيتحمّلوا على الجهاز — جرّب تاني بعد شوية</div>' : '') + hint + '</div>';
    return;
  }

  let html = '';
  if(results.kbAlt) html += '<div class="gs-kb-hint" style="padding:6px 12px;font-size:11px;font-weight:800;color:#7a4b00;background:#fff3d6;">⌨️ معاهم نتايج لـ: ' + String(results.kbAlt).replace(/[&<>"]/g, c=> ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;' })[c]) + '</div>';
  if(results.products.length){
    html += `<div style="padding:8px 12px; font-weight:800; font-size:11px; color:#5c7a3a; background:#f3f6ea;">📦 منتجات</div>`;
    html += results.products.map(p=> `
      <div onclick="closeGlobalSearchAnd(()=>openProductDetails('${p.id}'))" style="padding:10px 12px; border-bottom:1px solid #eee; cursor:pointer; display:flex; justify-content:space-between;">
        <span style="font-weight:700; font-size:13px;">${p.name}</span>
        <span style="color:#888; font-size:12px;">${p.price} ج.م · كمية ${p.quantity??0}</span>
      </div>`).join('');
  }
  if(results.customers.length){
    html += `<div style="padding:8px 12px; font-weight:800; font-size:11px; color:#5c7a3a; background:#f3f6ea;">👤 ${results.custNear ? 'أسماء قريبة من اللي كتبته' : 'عملاء'}</div>`;
    html += results.customers.map(c=> `
      <div onclick="closeGlobalSearchAnd(()=>openCustomerProfile('${c.phone}'))" style="padding:10px 12px; border-bottom:1px solid #eee; cursor:pointer; display:flex; justify-content:space-between;">
        <span style="font-weight:700; font-size:13px;">${c.name || 'بدون اسم'}${c.branch !== undefined && c.branch !== currentBranch ? ' <small style="color:#888;font-weight:600;">· ' + (c.branch || 'التطبيق') + '</small>' : ''}</span>
        <span style="color:#888; font-size:12px;">📞 ${c.phone}</span>
      </div>`).join('');
    if(results.custTotal > results.customers.length) html += `<div class="gs-more" style="padding:8px 12px;font-size:12px;font-weight:800;color:#7a4b00;background:#fff3d6;">وفيه ${results.custTotal - results.customers.length} كمان — اكتب باقي الاسم أو الرقم</div>`;
  }
  if(results.invoices.length){
    html += `<div style="padding:8px 12px; font-weight:800; font-size:11px; color:#5c7a3a; background:#f3f6ea;">🧾 فواتير</div>`;
    html += results.invoices.map(s=> `
      <div onclick="closeGlobalSearchAnd(()=>openInvoice('${s.id}'))" style="padding:10px 12px; border-bottom:1px solid #eee; cursor:pointer; display:flex; justify-content:space-between;">
        <span style="font-weight:700; font-size:13px;">🧾 ${s.invoiceNo || s.id.slice(-6).toUpperCase()}</span>
        <span style="color:#888; font-size:12px;">${(s.total||0).toFixed(2)} ج.م${s.transactionIds && s.transactionIds.length ? ' · 💳 TXN '+s.transactionIds.join(' / ') : ''}${s.customerPhone ? ' · 📞 '+s.customerPhone : ''}</span>
      </div>`).join('');
  }
  box.innerHTML = html;
}

function closeGlobalSearchAnd(action){
  document.getElementById('globalSearchResults').style.display = 'none';
  document.getElementById('globalSearchInput').value = '';
  action();
}

document.addEventListener('click', (e)=>{
  const box = document.getElementById('globalSearchResults');
  const input = document.getElementById('globalSearchInput');
  if(box && !box.contains(e.target) && e.target !== input){ box.style.display = 'none'; }
});
