// ============================================================
// profiles.js — موديول البروفايلات المترابطة (المرحلة 2)
// فاتورة ← عميل ← موظف: كل حاجة قابلة للضغط وبتوديك للتانية.
// بيعتمد على العام من app.js: db, showScreen, showToast, currentBranch,
// TEST_SALES, TEST_CUSTOMERS, TEST_EMPLOYEE_POINTS, EMPLOYEES_COLLECTION
// ============================================================

// Stack بسيط للتنقل: يفتكر الشاشة اللي جيت منها عشان "رجوع" يرجعلها بالظبط
let profileNavStack = [];
function pushProfileScreen(screenId){
  const current = document.querySelector('.screen.active');
  if(current && current.id !== screenId) profileNavStack.push(current.id);
  if(profileNavStack.length > 20) profileNavStack.shift();
  showScreen(screenId);
}
function profileBack(){
  const prev = profileNavStack.pop() || 'dashboardScreen';
  showScreen(prev);
}

// كاش مبيعات الفرع لتقليل القراءات المتكررة أثناء التنقل بين البروفايلات
let _branchSalesCache = null;
let _branchSalesCacheAt = 0;
async function getBranchSales(){
  const now = Date.now();
  if(_branchSalesCache && (now - _branchSalesCacheAt) < 30000) return _branchSalesCache;
  /* 💾 v793: نسخة محلية + الجديد بس (pos/local-mirror.js) — كانت بتقرا **كل** فواتير الفرع من السيرفر كل مرة.
     لو النسخة المحلية وقعت لأي سبب بنرجع للطريقة القديمة بالظبط. */
  if(window.LocalMirror && typeof window.LocalMirror.load === 'function'){
    try{
      const _br = currentBranch;
      const rows = await window.LocalMirror.load('sales', _br);
      if(_br === currentBranch){ _branchSalesCache = rows; _branchSalesCacheAt = Date.now(); }
      return rows;
    }catch(e){ console.warn('local mirror sales', e); }
  }
  const snap = await db.collection(TEST_SALES).where('branch','==', currentBranch).get();
  _branchSalesCache = snap.docs.map(d=>({id:d.id, ...d.data()}));
  _branchSalesCacheAt = now;
  return _branchSalesCache;
}
function saleTime(s){ return s.createdAt && s.createdAt.toMillis ? s.createdAt.toMillis() : 0; }
function saleDateStr(s){
  const d = s.createdAt && s.createdAt.toDate ? s.createdAt.toDate() : null;
  return d ? d.toLocaleString('ar-EG', {day:'2-digit', month:'2-digit', year:'2-digit', hour:'2-digit', minute:'2-digit'}) : '—';
}
const PAY_LABELS = {cash:'💵 كاش', visa:'💳 فيزا', instapay:'📱 انستا باي', salary:'📄 خصم راتب', credit:'💳 رصيد العميلة', points:'🎁 استبدال نقط', reward:'🎁 مكافأة'};

// ---------------- فاتورة كاملة ----------------
async function openInvoice(saleId){
  pushProfileScreen('invoiceScreen');
  const wrap = document.getElementById('invoiceWrap');
  wrap.innerHTML = 'بيتحمّل...';
  try{
    const doc = await db.collection(TEST_SALES).doc(saleId).get();
    if(!doc.exists){ wrap.innerHTML = '<div class="empty-cart">الفاتورة مش موجودة</div>'; return; }
    const s = { id: doc.id, ...doc.data() };
    document.getElementById('invTitle').textContent = '🧾 فاتورة ' + (s.invoiceNo || s.id.slice(-6).toUpperCase());

    const statusBadge = s.reversed
      ? '<span style="color:var(--minus); font-weight:800;">⛔ ملغاة (اتعكست)</span>'
      : (s.isReversal ? '<span style="color:var(--warn); font-weight:800;">🔄 عملية عكس فاتورة</span>' : '<span style="color:var(--plus); font-weight:800;">✅ مكتملة</span>');

    const itemsRows = (s.items||[]).map((it,i)=>`
      <tr style="${it.isReturn?'color:var(--minus);':''}">
        <td style="padding:7px 4px; border-bottom:1px solid var(--border);">${i+1}</td>
        <td style="padding:7px 4px; border-bottom:1px solid var(--border); text-align:right;">${it.name}${it.isReturn?' ↩️':''}</td>
        <td style="padding:7px 4px; border-bottom:1px solid var(--border);">${it.qty}</td>
        <td style="padding:7px 4px; border-bottom:1px solid var(--border);">${it.price.toFixed(2)}</td>
        <td style="padding:7px 4px; border-bottom:1px solid var(--border);">${(it.price*it.qty).toFixed(2)}</td>
      </tr>`).join('');

    const paymentsRows = Object.entries(s.payments||{}).map(([m,amt])=>
      `<div style="display:flex; justify-content:space-between; padding:4px 0; font-size:13px;"><span>${PAY_LABELS[m]||m}</span><span>${amt.toFixed(2)} ج.م</span></div>`).join('') || '<div style="color:var(--muted); font-size:12px;">—</div>';

    wrap.innerHTML = `
      <div style="background:var(--panel); border:1px solid var(--border); border-radius:12px; padding:14px; margin-bottom:10px;">
        <div style="display:flex; justify-content:space-between; flex-wrap:wrap; gap:6px; margin-bottom:8px;">
          <span>${statusBadge}</span>
          <span style="color:var(--muted); font-size:12px;">${saleDateStr(s)}</span>
        </div>
        <div style="font-size:13px; padding:4px 0;">
          👤 الموظف:
          <a onclick="openEmployeeProfile('${s.employeeId||''}', '${(s.employeeName||'').replace(/'/g,"\\'")}')" style="color:var(--accent); cursor:pointer; text-decoration:underline;">${s.employeeName||'—'}</a>
        </div>
        <div style="font-size:13px; padding:4px 0;">
          🧑‍🤝‍🧑 العميل:
          ${s.customerPhone
            ? `<a onclick="openCustomerProfile('${s.customerPhone}')" style="color:var(--accent); cursor:pointer; text-decoration:underline;">${s.customerName||s.customerPhone}</a>`
            : '<span style="color:var(--muted);">من غير عميل</span>'}
        </div>
        ${s.originalSaleId ? `<div style="font-size:13px; padding:4px 0;">↩️ عكس للفاتورة: <a onclick="openInvoice('${s.originalSaleId}')" style="color:var(--accent); cursor:pointer; text-decoration:underline;">${s.originalSaleId.slice(-6).toUpperCase()}</a></div>` : ''}
      </div>

      <div style="background:var(--panel); border:1px solid var(--border); border-radius:12px; padding:14px; margin-bottom:10px;">
        <div style="font-weight:800; margin-bottom:8px;">الأصناف</div>
        <table style="width:100%; border-collapse:collapse; font-size:12px; text-align:center;">
          <thead><tr style="color:var(--muted);"><th>#</th><th style="text-align:right;">الصنف</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th></tr></thead>
          <tbody>${itemsRows}</tbody>
        </table>
      </div>

      <div style="background:var(--panel); border:1px solid var(--border); border-radius:12px; padding:14px;">
        <div style="font-weight:800; margin-bottom:8px;">الدفع</div>
        ${paymentsRows}
        <div style="display:flex; justify-content:space-between; padding-top:8px; margin-top:6px; border-top:1px solid var(--border); font-weight:800; font-size:15px;">
          <span>الإجمالي</span><span style="color:${(s.total||0)<0?'var(--minus)':'var(--plus)'};">${(s.total||0).toFixed(2)} ج.م</span>
        </div>
        ${s.loyaltyPointsEarned ? `<div style="color:var(--muted); font-size:11px; margin-top:6px;">🎁 نقاط ولاء اتضافت للعميل: ${s.loyaltyPointsEarned}</div>` : ''}
        ${s.staffPointEarned ? `<div style="color:var(--muted); font-size:11px;">⭐ الفاتورة دي كسّبت الموظف نقطة</div>` : ''}
      </div>`;
  }catch(e){ wrap.innerHTML = '<div class="empty-cart">تعذر التحميل: ' + e.message + '</div>'; }
}

// ---------------- بروفايل العميل الكامل ----------------
let _cp = null;   // بيانات بروفايل العميل المفتوح (عشان التنقل بين التبويبات من غير إعادة تحميل)
let _cpTab = 'invoices';
let _cpInvLimit = 30;

async function openCustomerProfile(phone){
  pushProfileScreen('customerProfileScreen');
  const wrap = document.getElementById('customerProfileWrap');
  wrap.innerHTML = '<div style="padding:30px; text-align:center; color:var(--muted);">بيتحمّل...</div>';
  _cpTab = 'invoices'; _cpInvLimit = 30;
  try{
    const doc = await db.collection(TEST_CUSTOMERS).doc(phone).get();
    const c = doc.exists ? doc.data() : { phone, name:'', points:0 };
    document.getElementById('custProfTitle').textContent = '👤 ' + (c.name || phone);

    const sales = (await getBranchSales()).filter(s=> s.customerPhone === phone && !s.reversed);
    const realInvoices = sales.filter(s=> !s.isReversal);
    const lifetimeSpend = sales.reduce((sum,s)=> sum + (s.total||0), 0);

    // المفضلة
    const fav = {};
    sales.forEach(s=> (s.items||[]).forEach(it=>{ if(it.isReturn || it.price < 0) return; fav[it.name] = (fav[it.name]||0) + it.qty; }));

    // سجل النقاط (موحّد — كسب واستبدال من الفواتير)
    const pts = [];
    sales.forEach(s=>{
      const t = saleTime(s), ref = s.invoiceNo || (s.id ? s.id.slice(-6).toUpperCase() : '');
      if((s.loyaltyPointsEarned||0) > 0) pts.push({ earn:true, n:s.loyaltyPointsEarned, t, ref });
      // ↩️ v741: فاتورة مرتجع بتخصم نقط — كانت بتتخصم من الرصيد بس مكانتش بتظهر هنا (بلاغ 26-09)
      else if((s.loyaltyPointsEarned||0) < 0) pts.push({ earn:false, ret:true, n:Math.abs(s.loyaltyPointsEarned), t, ref });
      let red = s.pointsRedeemed || 0;
      if(!red){ const rl = (s.items||[]).find(it=> it.isRedemption); if(rl){ const m = String(rl.name||'').match(/(\d+)/); if(m) red = parseInt(m[1]); } }
      if(red > 0) pts.push({ earn:false, n:red, t, ref });
    });
    pts.sort((a,b)=> b.t - a.t);

    let ratings = [];
    try{
      const rs = await db.collection('entries').where('customerPhone','==', phone).get();
      ratings = rs.docs.map(d=>d.data()).sort((a,b)=> b.ts - a.ts);
    }catch(e){}

    // 🔁 المرتجعات: فاتورة عكس كاملة أو سطر مرتجع جوه فاتورة بيع
    let returnCount = 0, returnValue = 0;
    sales.forEach(s=>{
      const retLines = (s.items||[]).filter(it=> it.isReturn || (it.price||0) < 0);
      if(s.isReversal){ returnCount++; returnValue += Math.abs(s.total||0); }
      else if(retLines.length){
        returnCount++;
        returnValue += retLines.reduce((a,it)=> a + Math.abs((it.price||0) * (it.qty||1)), 0);
      }
    });

    // 🏬 الفرع اللي بتشتري منه أكتر
    const byBranch = {};
    sales.forEach(s=> { if(s.branch) byBranch[s.branch] = (byBranch[s.branch]||0) + 1; });
    const topBranch = Object.entries(byBranch).sort((a,b)=> b[1]-a[1])[0] || null;

    const times = sales.map(saleTime).filter(t=> t > 0).sort((a,b)=> a-b);
    const firstTs = times.length ? times[0] : null;
    const lastTs  = times.length ? times[times.length-1] : null;
    // 📅 متوسط الفترة بين الزيارات (بالأيام) — محتاج زيارتين على الأقل
    const gapDays = times.length > 1
      ? Math.round((times[times.length-1] - times[0]) / (times.length - 1) / 86400000) : null;
    const daysSince = lastTs ? Math.floor((Date.now() - lastTs) / 86400000) : null;

    _cp = { phone, c, sales: sales.sort((a,b)=> saleTime(b)-saleTime(a)), realCount: realInvoices.length,
            spend: lifetimeSpend, avg: realInvoices.length? lifetimeSpend/realInvoices.length : 0,
            lastTs, firstTs, gapDays, daysSince, returnCount, returnValue,
            topBranch, lastEmp: sales.length ? (sales[0].employeeName || '') : '',
            fav: Object.entries(fav).sort((a,b)=> b[1]-a[1]).slice(0,6), pts, ratings };
    renderCustProfile();
  }catch(e){ wrap.innerHTML = '<div class="empty-cart">تعذر التحميل: ' + e.message + '</div>'; }
}

function renderCustProfile(){
  const wrap = document.getElementById('customerProfileWrap');
  const d = _cp; if(!d) return;
  const c = d.c;
  const ptsBal = c[pointsFieldFor(currentBranch)]||0;
  const lastStr = d.lastTs ? new Date(d.lastTs).toLocaleDateString('ar-EG', {day:'2-digit', month:'short', year:'numeric'}) : '—';
  const chip = (label, value, color)=> `<div style="flex:1; min-width:86px; background:var(--panel2); border-radius:10px; padding:8px 6px; text-align:center;">
    <div style="color:var(--muted); font-size:9.5px;">${label}</div>
    <div style="font-weight:900; font-size:14px; color:${color||'var(--text)'};">${value}</div></div>`;

  const tabs = [ ['invoices','🗂️ المشتريات'], ['points','📊 النقاط'], ['rewards','🎁 المكافآت'], ['ratings','⭐ التقييم'], ['notes','📝 ملاحظات'] ];
  const tabBar = `<div style="display:flex; gap:5px; background:var(--panel2); border-radius:11px; padding:4px; margin-bottom:10px;">
    ${tabs.map(([id,l])=>`<button onclick="_cpTab='${id}'; renderCustProfile();" style="flex:1; padding:9px 4px; border-radius:8px; border:none; cursor:pointer; font-weight:800; font-size:11.5px; ${_cpTab===id?'background:var(--panel); color:var(--text); box-shadow:0 2px 6px rgba(0,0,0,.25);':'background:none; color:var(--muted);'}">${l}</button>`).join('')}
  </div>`;

  let body = '';
  if(_cpTab === 'invoices'){
    const favChips = d.fav.length ? `<div style="display:flex; gap:6px; flex-wrap:wrap; margin-bottom:10px;">
      ${d.fav.map(([name,qty])=>`<span style="background:var(--panel2); border:1px solid var(--border); border-radius:99px; padding:5px 11px; font-size:11px;">❤️ ${name} <b style="color:var(--muted);">×${qty}</b></span>`).join('')}</div>` : '';
    const rows = d.sales.slice(0, _cpInvLimit).map(s=>`
      <div onclick="openInvoice('${s.id}')" style="display:flex; justify-content:space-between; align-items:center; padding:9px 0; border-bottom:1px solid var(--border); cursor:pointer;">
        <div>
          <div style="font-size:12px; font-weight:700;">🧾 ${s.invoiceNo || s.id.slice(-6).toUpperCase()}${s.isReversal?' <span style="color:var(--warn); font-size:10px;">(عكس)</span>':''} — ${(s.items||[]).length} صنف</div>
          <div style="color:var(--muted); font-size:10px;">${saleDateStr(s)} · ${s.employeeName||'—'}</div>
        </div>
        <span style="font-weight:800; color:${(s.total||0)<0?'var(--minus)':'var(--plus)'};">${(s.total||0).toFixed(2)}</span>
      </div>`).join('') || '<div style="color:var(--muted); text-align:center; padding:16px 0; font-size:12px;">لسه مفيش مشتريات</div>';
    const more = d.sales.length > _cpInvLimit ? `<button onclick="_cpInvLimit+=30; renderCustProfile();" style="width:100%; margin-top:8px; padding:10px; border-radius:9px; border:1px solid var(--border); background:var(--panel2); color:var(--text); cursor:pointer; font-size:12px;">عرض كمان (${d.sales.length - _cpInvLimit} فاتورة)</button>` : '';
    body = favChips + rows + more;
  }
  else if(_cpTab === 'points'){
    body = `<div style="text-align:center; margin-bottom:10px;"><span style="background:var(--panel2); border-radius:99px; padding:6px 16px; font-size:12px; color:var(--warn); font-weight:900;">الرصيد الحالي: ${ptsBal} نقطة</span></div>` +
    (d.pts.length ? d.pts.slice(0,50).map(e=>{
      const dstr = e.t ? new Date(e.t).toLocaleDateString('ar-EG', {day:'2-digit', month:'short', year:'numeric'}) : '—';
      return `<div style="display:flex; justify-content:space-between; align-items:center; padding:8px 0; border-bottom:1px solid var(--border); font-size:12.5px;">
        <div><span style="font-weight:800; color:${e.earn?'var(--plus)':(e.ret?'var(--minus)':'var(--warn)')};">${e.earn?'➕ كسب':(e.ret?'↩️ خصم مرتجع':'🎁 استبدال')}</span>
        <div style="color:var(--muted); font-size:10.5px; margin-top:1px;">${e.ref?('#'+e.ref+' · '):''}${dstr}</div></div>
        <span style="font-weight:900; font-size:15px; color:${e.earn?'var(--plus)':(e.ret?'var(--minus)':'var(--warn)')};">${e.earn?'+':'−'}${e.n}</span>
      </div>`;
    }).join('') : '<div style="color:var(--muted); font-size:12px; text-align:center; padding:14px 0;">لسه مفيش حركات نقاط (بتتسجّل تلقائي من الفواتير)</div>');
  }
  else if(_cpTab === 'rewards'){
    // 🎁 المكافآت متخزّنة في مصفوفة جوه مستند العميل (arrayUnion من شاشة المكافأة)
    const rw = (c.rewards || []).slice().sort((a,b)=> (b.ts||0) - (a.ts||0));
    const now = Date.now();
    body = rw.length ? rw.map(r=>{
      const expired = (r.expiry||0) < now;
      const state = r.used ? ['✅ اتصرفت','var(--muted)'] : (expired ? ['⌛ خلصت','var(--minus)'] : ['🟢 سارية','var(--plus)']);
      const val = r.type === 'percent' ? (r.value + '%') : (r.value + ' ج.م');
      return `<div style="display:flex; justify-content:space-between; align-items:center; padding:8px 0; border-bottom:1px solid var(--border); font-size:12.5px;">
        <div><b>${val}</b>${r.minInvoice? ` <span style="color:var(--muted); font-size:10.5px;">(فاتورة ${r.minInvoice}+)</span>`:''}
          <div style="color:var(--muted); font-size:10.5px; margin-top:1px;">
            ${r.ts? new Date(r.ts).toLocaleDateString('ar-EG',{day:'2-digit',month:'short'}):'—'}
            · تنتهي ${r.expiry? new Date(r.expiry).toLocaleDateString('ar-EG',{day:'2-digit',month:'short'}):'—'}</div></div>
        <span style="font-weight:800; color:${state[1]};">${state[0]}</span>
      </div>`;
    }).join('') : '<div style="color:var(--muted); font-size:12px; text-align:center; padding:14px 0;">لسه مفيش مكافآت اتبعتت</div>';
  }
  else if(_cpTab === 'ratings'){
    const RM = {1:{l:'😠 مضايقني جدًا', c:'var(--minus)'}, 2:{l:'🙁 مش عاجبني', c:'var(--warn)'}, 3:{l:'🙂 كويس', c:'var(--text)'}, 4:{l:'😍 عجبني جدًا', c:'var(--plus)'}};
    body = d.ratings.length ? d.ratings.slice(0,15).map(r=>{
      const info = RM[r.r] || {l:'—', c:'var(--muted)'};
      return `<div style="display:flex; justify-content:space-between; align-items:center; padding:7px 0; font-size:12px; border-bottom:1px solid var(--border);">
        <div><span style="color:${info.c}; font-weight:700;">${info.l}</span>
        ${r.servedByEmployeeName?`<div style="color:var(--muted); font-size:10px;">👤 ${r.servedByEmployeeName}</div>`:''}</div>
        <span style="color:var(--muted);">${new Date(r.ts).toLocaleDateString('ar-EG')}</span>
      </div>`;
    }).join('') : '<div style="color:var(--muted); font-size:12px; text-align:center; padding:14px 0;">لسه مفيش تقييمات مرتبطة بيه</div>';
  }
  else if(_cpTab === 'notes'){
    body = `<textarea id="custNotes" placeholder="اكتب أي ملاحظات عن العميل ده (مقاسات مفضلة، طلبات خاصة...)" style="width:100%; min-height:110px; padding:10px; border-radius:10px; border:1px solid var(--border); background:var(--panel2); color:var(--text); font-family:inherit; font-size:12.5px; resize:vertical;">${c.notes||''}</textarea>
    <button onclick="saveCustomerNotes('${d.phone}')" style="margin-top:8px; width:100%; padding:11px; border-radius:9px; border:none; background:var(--accent); color:#fff; font-weight:800; cursor:pointer; font-size:12.5px;">💾 حفظ الملاحظات</button>`;
  }

  // 📱 حالة الولاء: مسجّلة في التطبيق؟ إشعاراتها شغالة؟
  const inApp   = !!(c.loyaltyCode || c.loyaltyPin || String(c.source||'').indexOf('loyalty_app') === 0);
  const hasPush = custHasPush(c);
  const badge = (txt, ok)=> `<span style="background:${ok?'rgba(34,197,94,.14)':'var(--panel2)'}; color:${ok?'var(--plus)':'var(--muted)'};
    border:1px solid ${ok?'rgba(34,197,94,.35)':'var(--border)'}; border-radius:99px; padding:4px 10px; font-size:10.5px; font-weight:800;">${txt}</span>`;

  const regTs = c.createdAt ? (c.createdAt.toMillis ? c.createdAt.toMillis() : Number(c.createdAt)) : null;
  const dstr = (t)=> t ? new Date(t).toLocaleDateString('ar-EG', {day:'2-digit', month:'short', year:'numeric'}) : '—';
  // 📞 تحويل الرقم لصيغة دولية اتنقل لـ`waPhoneIntl` في wa-compose.js —
  //    كان متكرر في 4 ملفات بأربع صيغ مختلفة.

  const gone = d.daysSince == null ? '' :
    (d.daysSince <= 0 ? 'النهاردة'
     : (d.gapDays && d.daysSince > d.gapDays * 2
        ? `<span style="color:var(--minus); font-weight:800;">غايبة من ${d.daysSince} يوم ⚠️</span>`
        : `غايبة من ${d.daysSince} يوم`));

  wrap.innerHTML = `
    <div style="background:var(--panel); border:1px solid var(--border); border-radius:14px; padding:13px; margin-bottom:10px;">
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
        <div style="min-width:0;">
          <div style="font-size:14.5px; font-weight:800;">${c.name || 'بدون اسم'}
            <button onclick="editCustomerName('${d.phone}')" title="تعديل الاسم"
              style="background:none; border:none; color:var(--muted); cursor:pointer; font-size:13px; padding:2px 4px;">✏️</button></div>
          <div style="color:var(--muted); font-size:11.5px; direction:ltr; text-align:right;">${d.phone}</div>
        </div>
        <button onclick="openRewardModal('${d.phone}')" style="${hasPerm('canSendRewards')?'':'display:none;'}padding:9px 14px; border-radius:9px; border:none; background:var(--warn); color:#3a2600; font-weight:800; cursor:pointer; font-size:11.5px; flex-shrink:0;">🎁 مكافأة</button>
      </div>

      <div style="display:flex; gap:6px; margin-top:9px;">
        <button onclick="openWaCompose('${d.phone}', ${JSON.stringify(String(c.name||'')).replace(/"/g,'&quot;')})" style="flex:1; text-align:center; padding:8px; border-radius:9px; background:#25d366; border:none; color:#fff; font-size:11.5px; font-weight:800; cursor:pointer; font-family:Cairo, sans-serif;">💬 ابعت واتساب</button>
        <a href="tel:${d.phone}" style="flex:1; text-align:center; text-decoration:none; padding:8px; border-radius:9px; background:var(--panel2); border:1px solid var(--border); color:var(--text); font-size:11.5px; font-weight:800;">📞 اتصال</a>
      </div>

      <div style="display:flex; gap:5px; flex-wrap:wrap; margin-top:9px; justify-content:center;">
        ${badge(inApp ? '📱 مسجّلة في التطبيق' : '📱 مش على التطبيق', inApp)}
        ${badge(hasPush ? '🔔 إشعاراتها شغالة' : '🔕 مفيش إشعارات', hasPush)}
      </div>

      <div style="display:flex; gap:6px; flex-wrap:wrap; margin-top:10px;">
        ${chip('الإنفاق', d.spend.toFixed(0)+' ج.م', 'var(--plus)')}
        ${chip('فواتير', d.realCount)}
        ${chip('المتوسط', d.avg.toFixed(0))}
        ${chip('نقاط', ptsBal, 'var(--warn)')}
      </div>
      <div style="display:flex; gap:6px; flex-wrap:wrap; margin-top:6px;">
        ${chip('مرتجعات', d.returnCount + (d.returnValue ? ` · ${d.returnValue.toFixed(0)}ج` : ''), d.returnCount ? 'var(--minus)' : 'var(--muted)')}
        ${chip('كل قد إيه', d.gapDays != null ? d.gapDays + ' يوم' : '—')}
        ${chip('فرعها', d.topBranch ? d.topBranch[0] : '—')}
      </div>

      <div style="color:var(--muted); font-size:10.5px; margin-top:8px; text-align:center; line-height:1.9;">
        🕐 آخر زيارة: ${lastStr}${gone ? ' · ' + gone : ''}<br>
        📅 مسجّلة من ${dstr(regTs)} · أول شرا ${dstr(d.firstTs)}${d.lastEmp ? ' · آخر كاشير: ' + d.lastEmp : ''}
      </div>

      ${hasPush ? `<button onclick="sendRateRequest('${d.phone}')"
        style="width:100%; margin-top:9px; padding:9px; border-radius:9px; border:1px solid var(--border);
        background:var(--panel2); color:var(--muted); font-family:'Cairo'; font-weight:800; font-size:11.5px; cursor:pointer;">⭐ ابعت طلب تقييم</button>` : ''}
      ${hasPerm('canEditPoints') ? `<button onclick="editCustomerPoints('${d.phone}')"
        style="width:100%; margin-top:9px; padding:9px; border-radius:9px; border:1px solid var(--border);
        background:var(--panel2); color:var(--muted); font-family:'Cairo'; font-weight:800; font-size:11.5px; cursor:pointer;">⚖️ تعديل النقط يدوي</button>` : ''}
    </div>
    ${tabBar}
    <div style="background:var(--panel); border:1px solid var(--border); border-radius:14px; padding:13px;">${body}</div>`;
}

async function saveCustomerNotes(phone){
  const notes = document.getElementById('custNotes').value;
  try{
    await db.collection(TEST_CUSTOMERS).doc(phone).set({ notes }, { merge:true });
    showToast('اتحفظت الملاحظات ✅');
  }catch(e){ showToast('حصل خطأ: ' + e.message, 'err'); }
}

// ---------------- بروفايل الموظف ----------------
async function openEmployeeProfile(empId, empName){
  pushProfileScreen('employeeProfileScreen');
  const wrap = document.getElementById('employeeProfileWrap');
  wrap.innerHTML = 'بيتحمّل...';
  try{
    document.getElementById('empProfTitle').textContent = '👤 ' + (empName || 'موظف');

    const allSales = await getBranchSales();
    const sales = allSales.filter(s=> (empId && s.employeeId === empId) || (!empId && s.employeeName === empName)).filter(s=> !s.reversed);
    const realInvoices = sales.filter(s=> !s.isReversal);
    const revenue = sales.reduce((sum,s)=> sum + (s.total||0), 0);
    const avgInvoice = realInvoices.length ? revenue / realInvoices.length : 0;
    const totalItems = realInvoices.reduce((sum,s)=> sum + (s.itemCount||0), 0);

    // نقاط الموظف من نظام نقاط الـ POS التجريبي
    let posPoints = 0;
    if(empId){
      const ptDoc = await db.collection(TEST_EMPLOYEE_POINTS).doc(empId).get();
      if(ptDoc.exists) posPoints = ptDoc.data().points || 0;
    }

    const statCard = (label, value, color)=> `
      <div style="flex:1; min-width:110px; background:var(--panel2); border-radius:10px; padding:10px; text-align:center;">
        <div style="color:var(--muted); font-size:10px;">${label}</div>
        <div style="font-weight:900; font-size:16px; color:${color||'var(--text)'};">${value}</div>
      </div>`;

    const invoicesRows = sales.sort((a,b)=> saleTime(b)-saleTime(a)).slice(0,50).map(s=>`
      <div onclick="openInvoice('${s.id}')" style="display:flex; justify-content:space-between; align-items:center; padding:9px 0; border-bottom:1px solid var(--border); cursor:pointer;">
        <div>
          <div style="font-size:12px; font-weight:700;">🧾 ${s.invoiceNo || s.id.slice(-6).toUpperCase()}${s.isReversal?' <span style="color:var(--warn); font-size:10px;">(عكس)</span>':''} — ${(s.items||[]).length} صنف${s.customerPhone ? ' · 📞 '+s.customerPhone : ''}</div>
          <div style="color:var(--muted); font-size:10px;">${saleDateStr(s)}</div>
        </div>
        <span style="font-weight:800; color:${(s.total||0)<0?'var(--minus)':'var(--plus)'};">${(s.total||0).toFixed(2)}</span>
      </div>`).join('') || '<div style="color:var(--muted); text-align:center; padding:14px 0; font-size:12px;">لسه مفيش مبيعات</div>';

    wrap.innerHTML = `
      <div style="background:var(--panel); border:1px solid var(--border); border-radius:12px; padding:14px; margin-bottom:10px;">
        <div style="font-size:14px; font-weight:800; margin-bottom:10px;">${empName || '—'}</div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          ${statCard('إجمالي مبيعاته', revenue.toFixed(0) + ' ج.م', 'var(--plus)')}
          ${statCard('عدد الفواتير', realInvoices.length)}
          ${statCard('متوسط الفاتورة', avgInvoice.toFixed(0) + ' ج.م')}
          ${statCard('قطع مباعة', totalItems)}
          ${statCard('نقاط POS', posPoints, 'var(--warn)')}
        </div>
        <div style="color:var(--muted); font-size:10px; margin-top:8px;">ملحوظة: نقاط الحضور والمهام والمكافآت الكاملة موجودة في برنامج المبيعات (نظام الـ HR) — دي بس نقاط فواتير الـ POS.</div>
      </div>

      <div style="background:var(--panel); border:1px solid var(--border); border-radius:12px; padding:14px;">
        <div style="font-weight:800; margin-bottom:6px;">🗂️ فواتيره (دوس على أي واحدة)</div>
        ${invoicesRows}
      </div>`;
  }catch(e){ wrap.innerHTML = '<div class="empty-cart">تعذر التحميل: ' + e.message + '</div>'; }
}

// ---------------- Timeline مبيعات المنتج (بيتنادى من products.js) ----------------
async function renderPdTimeline(productId){
  const wrap = document.getElementById('pdTimelineCard');
  if(!wrap) return;
  wrap.innerHTML = `
    <div style="background:var(--panel); border:1px solid var(--border); border-radius:12px; padding:14px; margin-bottom:10px;">
      <div style="font-weight:800; margin-bottom:8px;">🗂️ سجل مبيعات المنتج (دوس على أي سطر)</div>
      <div id="pdTimelineList" style="font-size:12px;">بيتحمّل...</div>
    </div>`;
  try{
    const allSales = await getBranchSales();
    const rows = [];
    allSales.forEach(s=>{
      if(s.reversed) return;
      (s.items||[]).forEach(it=>{
        if(it.id !== productId) return;
        rows.push({ sale: s, item: it });
      });
    });
    rows.sort((a,b)=> saleTime(b.sale) - saleTime(a.sale));
    document.getElementById('pdTimelineList').innerHTML = rows.length ? rows.slice(0,60).map(r=>{
      const s = r.sale, it = r.item;
      const pays = Object.keys(s.payments||{}).map(m=> PAY_LABELS[m]||m).join(' + ') || '—';
      return `
      <div onclick="openInvoice('${s.id}')" style="display:flex; justify-content:space-between; align-items:center; padding:8px 0; border-bottom:1px solid var(--border); cursor:pointer; gap:8px;">
        <div>
          <div style="font-weight:700;">🧾 ${s.invoiceNo || s.id.slice(-6).toUpperCase()}${it.isReturn?' <span style="color:var(--minus); font-size:10px;">↩️ مرتجع</span>':''}${s.isReversal?' <span style="color:var(--warn); font-size:10px;">(عكس)</span>':''}</div>
          <div style="color:var(--muted); font-size:10px;">
            ${saleDateStr(s)} · ${s.employeeName||'—'}${s.customerPhone ? ' · 📞 '+s.customerPhone : ''} · ${pays}
          </div>
        </div>
        <div style="text-align:left; flex-shrink:0;">
          <div style="font-weight:800; color:${it.price<0?'var(--minus)':'var(--text)'};">${it.qty} × ${Math.abs(it.price).toFixed(2)}</div>
        </div>
      </div>`;
    }).join('') : '<div style="color:var(--muted); text-align:center; padding:14px 0;">لسه متباعش ولا مرة</div>';
  }catch(e){
    document.getElementById('pdTimelineList').innerHTML = '<div style="color:var(--minus);">تعذر التحميل: ' + e.message + '</div>';
  }
}

/* ============================================================
   ✏️ تعديل اسم العميل
   ------------------------------------------------------------
   الاسم كان بيتكتب مرة واحدة بس وقت التسجيل ومفيش أي طريق لتعديله
   بعدها — لو الكاشير كتبته غلط بيفضل غلط للأبد.
   ⚠️ الاسم بس. الرقم هو **معرّف المستند** — تغييره نقل مش تعديل
      (مستند جديد + ترحيل النقط + تحديث كل الفواتير القديمة).
   ============================================================ */
async function editCustomerName(phone){
  const cur = (_cp && _cp.c && _cp.c.name) || '';
  const name = await askText({
    title: '✏️ تعديل اسم العميل',
    message: 'الرقم ' + phone + ' مش هيتغير — الاسم بس.',
    value: cur, placeholder: 'اسم العميل', okText: 'حفظ'
  });
  if(name === null) return;
  const clean = String(name).trim();
  if(!clean){ showToast('الاسم ماينفعش يبقى فاضي', 'err'); return; }
  if(clean === cur) return;
  try{
    await db.collection(TEST_CUSTOMERS).doc(phone).set({ name: clean, updatedAtMs: Date.now(), updatedAt: firebase.firestore.FieldValue.serverTimestamp() }, { merge:true });
    try{ window.POSLocalSearchCache?.upsertCustomer({ id:phone, name:clean, phone, branch:currentBranch, updatedAtMs:Date.now() }, currentBranch).catch(()=>{}); }catch(e){}
    _cp.c.name = clean;
    document.getElementById('custProfTitle').textContent = '👤 ' + clean;
    renderCustProfile();
    _logActivity('customer_name_edit', { phone, from: cur, to: clean });
    showToast('الاسم اتغيّر ✅');
  }catch(e){ showToast('تعذر الحفظ: ' + e.message, 'err'); }
}
window.editCustomerName = editCustomerName;

/* ⚖️ تعديل النقط يدوي — بصلاحية وتسجيل
   النقط فلوس فعليًا (بتتحوّل خصم في الفاتورة)، فالتعديل هنا:
   · محجوب على الكاشير (نفس صلاحية الاستبدال اليدوي)
   · لازم سبب مكتوب
   · بيتسجل في pos_activity_log بالقديم والجديد */
async function editCustomerPoints(phone){
  // 🔐 v714: صلاحية مستقلة. كانت راكبة على `canRedeemManual` (استبدال يدوي على الكاشير) — فأي مشرف كان بيكتب أي رصيد لأي عميلة.
  if(!hasPerm('canEditPoints')){ showToast('🔐 تعديل رصيد النقط للمدير/الأدمن', 'err'); return; }
  const field = pointsFieldFor(currentBranch);
  const cur = Number((_cp && _cp.c && _cp.c[field]) || 0);
  const v = await askText({
    title: '⚖️ تعديل رصيد النقط',
    message: 'الرصيد الحالي: ' + cur + ' نقطة\nاكتب الرصيد الجديد (مش الفرق).',
    value: String(cur), type: 'number', okText: 'التالي'
  });
  if(v === null) return;
  const next = Math.round(Number(v));
  if(!isFinite(next) || next < 0){ showToast('رقم مش صح', 'err'); return; }
  if(next === cur) return;
  const why = await askText({
    title: '📝 السبب',
    message: 'من ' + cur + ' لـ ' + next + ' نقطة. السبب هيتسجّل.',
    placeholder: 'مثال: تعويض عن خطأ في فاتورة', okText: 'حفظ', danger:true
  });
  if(why === null) return;
  const reason = String(why).trim();
  if(!reason){ showToast('لازم تكتب السبب', 'err'); return; }
  try{
    await db.collection(TEST_CUSTOMERS).doc(phone).set({ [field]: next }, { merge:true });
    _cp.c[field] = next;
    renderCustProfile();
    _logActivity('customer_points_edit', { phone, field, from: cur, to: next, diff: next - cur, reason });
    showToast('الرصيد اتعدّل ✅');
  }catch(e){ showToast('تعذر الحفظ: ' + e.message, 'err'); }
}
window.editCustomerPoints = editCustomerPoints;


/* ⭐ إرسال طلب تقييم يدوي
   ------------------------------------------------------------
   الـPOS ميقدرش يبعت إشعار بنفسه (المفتاح جوه Cloud Functions).
   فبنعلّم الفاتورة بـ`rateForce` والدالة المجدولة (كل 5 دقايق)
   بتلقطها وتبعت — نفس المسار الحقيقي بالظبط، مش محاكاة.
   ⚠️ المسار ده مش مقيّد بمهلة الـ30–90 دقيقة، فينفع على أي فاتورة. */
async function sendRateRequest(phone){
  const sales = (_cp && _cp.sales) || [];
  const last = sales.find(s=> !s.isReversal && !s.reversed && (s.total||0) > 0);
  if(!last){ showToast('مفيش فاتورة تصلح للتقييم', 'err'); return; }
  const when = saleDateStr(last);
  const name = (_cp.c && _cp.c.name) || phone;
  if(!(await posConfirm('هيتبعت طلب تقييم لـ' + name + ' (' + phone + ')\n'
    + 'على فاتورة ' + when + '\n\nالإشعار بيوصل خلال 5 دقايق. تكمّل؟', { icon:'⭐', okText:'أيوه، ابعت' }))) return;
  try{
    await db.collection(TEST_SALES).doc(last.id).update({ updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
      rateForce: true,
      ratePushAt: firebase.firestore.FieldValue.delete()
    });
    _logActivity('rate_request_manual', { phone, saleId: last.id });
    showToast('اتبعت ✅ هيوصل خلال 5 دقايق');
  }catch(e){ showToast('تعذر الإرسال: ' + e.message, 'err'); }
}
window.sendRateRequest = sendRateRequest;
