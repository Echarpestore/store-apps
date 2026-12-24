// ============================================================
// local-search-cache.js — Local-first search index for POS
// ------------------------------------------------------------
// هدفه يقلل Firestore reads من شريط البحث من غير ما يغير مصدر الحقيقة:
// - Firestore يفضل Source of Truth للفواتير والعملاء.
// - IndexedDB هنا مجرد Search Index محلي خفيف لكل فرع.
// - الكتابة في شريط البحث = صفر Firestore queries.
// - مزامنة خفيفة بالخلفية + fallback أونلاين فقط عند Enter لو مفيش نتيجة.
// ============================================================
(function(root){
  'use strict';

  var DB_NAME = 'echarpe_pos_search_v1';
  var DB_VERSION = 1;
  var CUSTOMER_STORE = 'customers';
  var INVOICE_STORE = 'invoices';
  var META_STORE = 'meta';
  var MAX_BOOTSTRAP_INVOICES = 1000;
  var SYNC_EVERY_MS = 10 * 60 * 1000;
  var FULL_CUSTOMER_REFRESH_MS = 24 * 60 * 60 * 1000;
  var FULL_INVOICE_REFRESH_MS = 24 * 60 * 60 * 1000;
  var DELTA_OVERLAP_MS = 2 * 60 * 1000;
  var _dbp = null;
  var _branch = '';
  var _customerMap = new Map();
  var _invoiceMap = new Map();
  var _readyBranch = '';
  var _customersReady = false, _wideAt = 0;
  var WIDE_REFRESH_MS = 7 * 24 * 60 * 60 * 1000;   // عملاء باقي فروع البراند + التطبيق: كامل مرة في الأسبوع، والجديد كل 10 دقايق
  var _syncing = false;
  var _timer = null;

  function _idbAvailable(){ return typeof indexedDB !== 'undefined'; }
  function _safeBranch(v){ return String(v || '').trim(); }
  function _key(branch,id){ return _safeBranch(branch) + '|' + String(id || ''); }
  function _digits(v){ return String(v || '').replace(/[٠-٩]/g,function(c){return c.charCodeAt(0)-0x660;}).replace(/[۰-۹]/g,function(c){return c.charCodeAt(0)-0x6F0;}).replace(/\D/g,''); }
  function _normText(v){
    return String(v || '').toLowerCase()
      .replace(/[أإآ]/g,'ا').replace(/ة/g,'ه').replace(/ى/g,'ي')
      .replace(/[ًٌٍَُِّْـ]/g,'').replace(/\s+/g,' ').trim();
  }
  /* 🔎 v797 (بلاغ المالك 24-12: «ساعات بنبحث على اسم عميل بيقول مافيش») */
  function _nameKey(v){ return _normText(v).replace(/ٱ/g,'ا').replace(/ؤ/g,'و').replace(/ئ/g,'ي').replace(/ء/g,'').replace(/[^\p{L}\p{N} ]/gu,'').trim(); }
  /* كل كلمة مكتوبة لازم تبقى في الاسم — والمسافات مش بتفرق (عبدالرحمن = عبد الرحمن) */
  function nameMatch(name,q){
    var toks=_nameKey(q).split(' ').filter(Boolean); if(!toks.length) return false;
    var full=_nameKey(name).replace(/ /g,''); return toks.every(function(t){return full.indexOf(t)>=0;});
  }
  /* «هيكل» الاسم من غير حروف مد: Sara = سارة، Mohamed = محمد. احتياطي بس — لما مفيش ولا نتيجة بالاسم المكتوب */
  var _SK={'ب':'b','پ':'b','ت':'t','ط':'t','ث':'t','ج':'g','ح':'h','خ':'x','د':'d','ض':'d','ذ':'z','ز':'z','ظ':'z','ر':'r','س':'s','ص':'s','ش':'$','غ':'g','ف':'f','ڤ':'f','ق':'k','ك':'k','ل':'l','م':'m','ن':'n','ه':'h',
    b:'b',p:'b',t:'t',g:'g',j:'g',h:'h',d:'d',z:'z',r:'r',s:'s',f:'f',v:'f',k:'k',q:'k',c:'k',l:'l',m:'m',n:'n',x:'x'};
  function _skel(w){
    w=_nameKey(w).replace(/kh/g,'x').replace(/sh|ch/g,'ش').replace(/gh/g,'g').replace(/th/g,'t').replace(/dh/g,'d').replace(/(.)ه$/,'$1').replace(/([a-z])h$/,'$1');
    var o=''; for(var i=0;i<w.length;i++){ var c=_SK[w[i]]||''; if(c && c!==o[o.length-1]) o+=c; } return o;
  }
  function nameNear(name,q){
    var qs=_nameKey(q).split(' ').map(_skel).filter(Boolean); if(!qs.length || qs.join('').length<2) return false;
    var ns=_nameKey(name).split(' ').map(_skel); return qs.every(function(t){return ns.indexOf(t)>=0;});
  }
  function _isGlow(b){ return typeof pointsFieldFor==='function' ? pointsFieldFor(b)==='points_glow' : b==='Glow'; }
  /* العميلة تبع نفس البراند؟ (أي فرع، أو اتسجّلت من التطبيق من غير فرع) */
  function _sameBrand(x,branch){
    var g=_isGlow(branch); x=x||{};
    if(x.branch) return _isGlow(x.branch)===g;
    return typeof custAppBrandMatch==='function' ? !!custAppBrandMatch(x,g) : true;
  }
  function _phoneVariants(v){
    var d=_digits(v), out=[];
    function add(x){ if(x && out.indexOf(x)<0) out.push(x); }
    add(d);
    if(/^01\d{9}$/.test(d)){ add('20'+d.slice(1)); add('+20'+d.slice(1)); }
    if(/^20(1\d{9})$/.test(d)){ add('0'+d.slice(2)); add('+'+d); }
    if(/^201\d{9}$/.test(d)){ add('0'+d.slice(2)); add('+'+d); }
    return out.filter(Boolean);
  }
  function _tsMs(v){
    if(!v) return 0;
    if(typeof v === 'number') return v;
    if(v && typeof v.toMillis === 'function') return v.toMillis();
    if(v instanceof Date) return v.getTime();
    var n=Number(v); return isFinite(n)?n:0;
  }

  function _open(){
    if(!_idbAvailable()) return Promise.resolve(null);
    if(_dbp) return _dbp;
    _dbp = new Promise(function(resolve,reject){
      var req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = function(){
        var d=req.result;
        if(!d.objectStoreNames.contains(CUSTOMER_STORE)){
          var cs=d.createObjectStore(CUSTOMER_STORE,{keyPath:'key'});
          cs.createIndex('branch','branch',{unique:false});
          cs.createIndex('updatedAtMs','updatedAtMs',{unique:false});
        }
        if(!d.objectStoreNames.contains(INVOICE_STORE)){
          var is=d.createObjectStore(INVOICE_STORE,{keyPath:'key'});
          is.createIndex('branch','branch',{unique:false});
          is.createIndex('createdAtMs','createdAtMs',{unique:false});
        }
        if(!d.objectStoreNames.contains(META_STORE)) d.createObjectStore(META_STORE,{keyPath:'key'});
      };
      req.onsuccess=function(){ resolve(req.result); };
      req.onerror=function(){ reject(req.error || new Error('indexeddb-open')); };
    }).catch(function(e){ console.warn('local search db',e); return null; });
    return _dbp;
  }

  async function _putMany(storeName, rows){
    if(!rows || !rows.length) return;
    var d=await _open(); if(!d) return;
    await new Promise(function(resolve,reject){
      var tx=d.transaction(storeName,'readwrite'), st=tx.objectStore(storeName);
      rows.forEach(function(r){ try{st.put(r);}catch(e){} });
      tx.oncomplete=function(){resolve();}; tx.onerror=function(){reject(tx.error);}; tx.onabort=function(){reject(tx.error);};
    });
  }
  async function _getBranch(storeName,branch){
    var d=await _open(); if(!d) return [];
    return new Promise(function(resolve,reject){
      var tx=d.transaction(storeName,'readonly'), idx=tx.objectStore(storeName).index('branch');
      var req=idx.getAll(branch);
      req.onsuccess=function(){resolve(req.result||[]);}; req.onerror=function(){reject(req.error);};
    }).catch(function(){return [];});
  }
  async function _deleteBranch(storeName,branch){
    var d=await _open(); if(!d) return;
    var rows=await _getBranch(storeName,branch); if(!rows.length) return;
    await new Promise(function(resolve,reject){
      var tx=d.transaction(storeName,'readwrite'), st=tx.objectStore(storeName);
      rows.forEach(function(r){st.delete(r.key);});
      tx.oncomplete=resolve; tx.onerror=function(){reject(tx.error);};
    });
  }
  async function _metaGet(branch){
    var d=await _open(); if(!d) return {};
    return new Promise(function(resolve){
      var tx=d.transaction(META_STORE,'readonly'), req=tx.objectStore(META_STORE).get('branch:'+branch);
      req.onsuccess=function(){resolve(req.result||{});}; req.onerror=function(){resolve({});};
    });
  }
  async function _metaSet(branch,patch){
    var d=await _open(); if(!d) return;
    var cur=await _metaGet(branch); var row=Object.assign({},cur,patch,{key:'branch:'+branch,branch:branch});
    return new Promise(function(resolve){
      var tx=d.transaction(META_STORE,'readwrite'); tx.objectStore(META_STORE).put(row);
      tx.oncomplete=resolve; tx.onerror=resolve;
    });
  }

  function _customerRow(branch,id,data){
    data=data||{};
    return {
      key:_key(branch,id), id:String(id||data.phone||''), branch:branch,
      home:data.branch==null?branch:String(data.branch), name:String(data.name||''), phone:String(data.phone||id||''),
      phoneDigits:_digits(data.phone||id||''), nameNorm:_normText(data.name||''),
      updatedAtMs:Number(_tsMs(data.updatedAt)||data.updatedAtMs||_tsMs(data.lastVisit)||_tsMs(data.createdAt)||Date.now())
    };
  }
  function _invoiceRow(branch,id,data){
    data=data||{};
    return {
      key:_key(branch,id), id:String(id||''), branch:branch,
      invoiceNo:String(data.invoiceNo||''), invoiceCode:String(data.invoiceCode||''),
      customerPhone:String(data.customerPhone||''), customerName:String(data.customerName||''),
      phoneDigits:_digits(data.customerPhone||''), total:Number(data.total||0),
      transactionIds:(function(){
        var list=(data.cardTxns&&data.cardTxns.length)?data.cardTxns:(data.cardTxn?[data.cardTxn]:[]), out=[];
        (data.bankTransactionIds||[]).concat(list.map(function(x){return x&&x.transactionId;})).forEach(function(v){
          var x=String(v==null?'':v).trim(); if(x && out.indexOf(x)<0) out.push(x);
        });
        return out;
      })(),
      createdAtMs:Number(_tsMs(data.createdAt)||data.createdAtMs||0), reversed:!!data.reversed
    };
  }
  function _toPublicCustomer(r){ return {id:r.id,name:r.name,phone:r.phone,branch:r.home==null?r.branch:r.home}; }
  function _toPublicInvoice(r){ return {id:r.id,invoiceNo:r.invoiceNo,invoiceCode:r.invoiceCode,customerPhone:r.customerPhone,customerName:r.customerName,total:r.total,transactionIds:r.transactionIds||[],createdAtMs:r.createdAtMs,reversed:r.reversed,branch:r.branch}; }

  async function ensureBranch(branch){
    branch=_safeBranch(branch); if(!branch) return;
    if(_readyBranch===branch) return;
    _branch=branch; _customerMap=new Map(); _invoiceMap=new Map(); _customersReady=false; _wideAt=0;
    var pair=await Promise.all([_getBranch(CUSTOMER_STORE,branch),_getBranch(INVOICE_STORE,branch)]);
    pair[0].forEach(function(r){_customerMap.set(r.id,r);});
    pair[1].forEach(function(r){_invoiceMap.set(r.id,r);});
    _readyBranch=branch;
    _schedule();
    // sync في الخلفية فقط؛ البحث ما يستناش السيرفر.
    setTimeout(function(){ syncNow({branch:branch}).catch(function(){}); },50);
  }

  function searchCustomers(q,max){
    max=Math.max(1,Number(max)||15); q=String(q||'').trim(); if(!q) return [];
    var d=_digits(q), pvs=_phoneVariants(d), hits=[], byPhone=d.length>=3, first=_nameKey(q);
    _customerMap.forEach(function(r){
      var ok=byPhone ? pvs.some(function(p){return r.phoneDigits===_digits(p) || r.phoneDigits.indexOf(d)>=0;}) : nameMatch(r.name,q);
      if(ok) hits.push(r);
    });
    return _rank(hits,first,max);
  }
  /* الأقرب الأول: اسمه بيبدأ باللي اتكتب ← عميل الفرع ده ← الأحدث. (كان بياخد أول 15 بأي ترتيب، فالاسم المنتشر بيخبّي المطلوب) */
  function _rank(hits,first,max){
    var s=function(r){return (_nameKey(r.name).indexOf(first)===0?2:0)+((r.home==null||r.home===r.branch)?1:0);};
    hits.sort(function(a,b){return s(b)-s(a) || (b.updatedAtMs||0)-(a.updatedAtMs||0);});
    var out=hits.slice(0,max).map(_toPublicCustomer); out.total=hits.length; return out;
  }
  /* أسماء قريبة (إنجليزي/عربي أو حرف مد ناقص) — search.js بيناديها بس لو مفيش ولا عميل بالاسم */
  function searchCustomersNear(q,max){
    if(_digits(q).length>=3) return []; var hits=[];
    _customerMap.forEach(function(r){ if(nameNear(r.name,q)) hits.push(r); });
    return _rank(hits,_nameKey(q),Math.max(1,Number(max)||15));
  }
  function customersReady(){ return _customersReady; }
  function searchInvoices(q,max){
    max=Math.max(1,Number(max)||15); q=String(q||'').trim(); if(!q) return [];
    var qu=q.toUpperCase(), d=_digits(q), pvs=_phoneVariants(d), out=[];
    _invoiceMap.forEach(function(r){
      if(out.length>=max) return;
      var exactNo=String(r.invoiceNo||'').toUpperCase()===qu || String(r.invoiceCode||'').toUpperCase()===qu;
      var phone=d.length>=6 && pvs.some(function(p){return r.phoneDigits===_digits(p);});
      var txn=(r.transactionIds||[]).some(function(x){return String(x).toUpperCase()===qu;});
      if(exactNo||phone||txn) out.push(_toPublicInvoice(r));
    });
    out.sort(function(a,b){return Number(b.createdAtMs||0)-Number(a.createdAtMs||0);});
    return out.slice(0,max);
  }

  async function upsertCustomer(data,branch){
    branch=_safeBranch(branch||_branch||(typeof currentBranch!=='undefined'?currentBranch:'')); if(!branch||!data) return;
    var id=String(data.id||data.phone||''); if(!id)return;
    var row=_customerRow(branch,id,data), old=_customerMap.get(row.id); if(old && old.home!=null) row.home=old.home;
    _customerMap.set(row.id,row); await _putMany(CUSTOMER_STORE,[row]);
  }
  async function upsertInvoice(data,branch){
    branch=_safeBranch(branch||_branch||(typeof currentBranch!=='undefined'?currentBranch:'')); if(!branch||!data)return;
    var id=String(data.id||data.clientSaleId||''); if(!id)return;
    var row=_invoiceRow(branch,id,data); _invoiceMap.set(row.id,row); await _putMany(INVOICE_STORE,[row]);
  }

  async function _serverBootstrapCustomers(branch){
    if(typeof db==='undefined' || typeof TEST_CUSTOMERS==='undefined') return 0;
    var snap=await db.collection(TEST_CUSTOMERS).where('branch','==',branch).get();
    var rows=snap.docs.map(function(d){return _customerRow(branch,d.id,d.data());});
    // Merge فقط: ما نمسحش local rows عشان عميل/تعديل queued أوفلاين ما يختفيش من البحث.
    await _putMany(CUSTOMER_STORE,rows);
    if(_readyBranch===branch){rows.forEach(function(r){_customerMap.set(r.id,r);});}
    var maxMs=rows.reduce(function(m,r){return Math.max(m,Number(r.updatedAtMs)||0);},0);
    await _metaSet(branch,{customersBootstrapped:true,customersFullAt:Date.now(),customersDeltaAt:Date.now(),customerCursorServerMs:maxMs||Date.now()});
    return rows.length;
  }
  async function _serverBootstrapInvoices(branch){
    if(typeof db==='undefined' || typeof TEST_SALES==='undefined') return 0;
    var snap;
    try{
      snap=await db.collection(TEST_SALES).where('branch','==',branch).orderBy('createdAtMs','desc').limit(MAX_BOOTSTRAP_INVOICES).get();
    }catch(e){
      try{ snap=await db.collection(TEST_SALES).where('branch','==',branch).limit(MAX_BOOTSTRAP_INVOICES).get(); }
      catch(e2){ return 0; }
    }
    var rows=snap.docs.map(function(d){return _invoiceRow(branch,d.id,d.data());});
    // Merge فقط: الفاتورة الأوفلاين المحلية تفضل ظاهرة لحد ما السيرفر يؤكدها.
    await _putMany(INVOICE_STORE,rows);
    if(_readyBranch===branch){rows.forEach(function(r){_invoiceMap.set(r.id,r);});}
    var maxMs=rows.reduce(function(m,r){return Math.max(m,Number(r.createdAtMs)||0);},0);
    await _metaSet(branch,{invoicesBootstrapped:true,invoicesFullAt:Date.now(),invoiceCursorServerMs:maxMs||Date.now()});
    return rows.length;
  }
  async function _deltaCustomers(branch,meta){
    if(typeof db==='undefined'||typeof TEST_CUSTOMERS==='undefined')return 0;
    var from=Math.max(0,Number(meta.customerCursorServerMs||meta.customersDeltaAt||0)-DELTA_OVERLAP_MS);
    if(!from)return 0;
    var snap;
    try{snap=await db.collection(TEST_CUSTOMERS).where('updatedAt','>',new Date(from)).orderBy('updatedAt').limit(500).get();}
    catch(e){return 0;}
    var rows=[], maxMs=Number(meta.customerCursorServerMs||0);
    snap.docs.forEach(function(d){var x=d.data()||{};maxMs=Math.max(maxMs,_tsMs(x.updatedAt));if(_sameBrand(x,branch))rows.push(_customerRow(branch,d.id,x));});
    // العميل الجديد (كاشير تاني/التطبيق) بيتكتب بـcreatedAt من غير updatedAt — كان مبيظهرش غير بعد يوم
    try{
      var cf=Math.max(0,Number(meta.customersDeltaAt||0)-DELTA_OVERLAP_MS), cs=cf?await db.collection(TEST_CUSTOMERS).where('createdAt','>',new Date(cf)).orderBy('createdAt').limit(500).get():{docs:[]};
      cs.docs.forEach(function(d){var x=d.data()||{};if(_sameBrand(x,branch))rows.push(_customerRow(branch,d.id,x));});
    }catch(e){}
    await _putMany(CUSTOMER_STORE,rows); rows.forEach(function(r){if(_readyBranch===branch)_customerMap.set(r.id,r);});
    await _metaSet(branch,{customersDeltaAt:Date.now(),customerCursorServerMs:maxMs||Date.now()}); return rows.length;
  }
  async function _deltaInvoices(branch,meta){
    if(typeof db==='undefined'||typeof TEST_SALES==='undefined')return 0;
    var from=Math.max(0,Number(meta.invoiceCursorServerMs||0)-DELTA_OVERLAP_MS); if(!from)return 0;
    var snap;
    try{snap=await db.collection(TEST_SALES).where('createdAt','>',new Date(from)).orderBy('createdAt').limit(500).get();}
    catch(e){return 0;}
    var rows=[], maxMs=Number(meta.invoiceCursorServerMs||0);
    snap.docs.forEach(function(d){var x=d.data()||{};maxMs=Math.max(maxMs,_tsMs(x.createdAt));if(x.branch===branch)rows.push(_invoiceRow(branch,d.id,x));});
    await _putMany(INVOICE_STORE,rows); rows.forEach(function(r){if(_readyBranch===branch)_invoiceMap.set(r.id,r);});
    await _metaSet(branch,{invoiceCursorServerMs:maxMs||Date.now()}); return rows.length;
  }

  /* عملاء كل فروع البراند + اللي سجّلوا من التطبيق — البحث كان على عملاء الفرع ده بس */
  async function _serverBootstrapWide(branch){
    if(typeof db==='undefined' || typeof TEST_CUSTOMERS==='undefined') return 0;
    var fid=firebase.firestore.FieldPath.documentId(), last=null, n=0, PAGE=1000;
    for(;;){
      var qy=db.collection(TEST_CUSTOMERS).orderBy(fid).limit(PAGE); if(last) qy=qy.startAfter(last);
      var snap=await qy.get(); if(snap.metadata && snap.metadata.fromCache) throw new Error('offline');
      if(_readyBranch!==branch) return n;                         // الجهاز غيّر الفرع في النص
      var rows=[]; snap.docs.forEach(function(d){var x=d.data()||{};if(_sameBrand(x,branch))rows.push(_customerRow(branch,d.id,x));});
      await _putMany(CUSTOMER_STORE,rows); rows.forEach(function(r){_customerMap.set(r.id,r);}); n+=rows.length;
      if(snap.docs.length<PAGE) break; last=snap.docs[snap.docs.length-1];
    }
    _wideAt=Date.now(); await _metaSet(branch,{customersWideAt:_wideAt}); return n;
  }

  async function syncNow(opts){
    opts=opts||{}; var branch=_safeBranch(opts.branch||_branch||(typeof currentBranch!=='undefined'?currentBranch:''));
    if(!branch||_syncing||typeof navigator!=='undefined'&&navigator.onLine===false)return {ok:false,skipped:true};
    _syncing=true;
    try{
      await ensureBranch(branch);
      var meta=await _metaGet(branch), now=Date.now();
      if(!meta.customersBootstrapped || (now-Number(meta.customersFullAt||0))>FULL_CUSTOMER_REFRESH_MS) await _serverBootstrapCustomers(branch);
      else await _deltaCustomers(branch,meta);
      _customersReady=true;
      meta=await _metaGet(branch);
      if(!meta.invoicesBootstrapped || (now-Number(meta.invoicesFullAt||0))>FULL_INVOICE_REFRESH_MS) await _serverBootstrapInvoices(branch);
      else await _deltaInvoices(branch,meta);
      try{ if((Date.now()-Math.max(_wideAt,Number(meta.customersWideAt||0)))>WIDE_REFRESH_MS) await _serverBootstrapWide(branch); }catch(e){ console.warn('wide customers',e&&e.message); }
      await _metaSet(branch,{lastSyncAt:Date.now()});
      return {ok:true,customers:_customerMap.size,invoices:_invoiceMap.size};
    }catch(e){console.warn('local search sync',e);return {ok:false,error:e};}
    finally{_syncing=false;}
  }

  function _nameVariants(q){
    var s=String(q||'').trim().replace(/\s+/g,' '), out=[]; if(s.length<2) return out;
    var heads=/^[اأإآ]/.test(s)?['ا','أ','إ','آ'].map(function(c){return c+s.slice(1);}):[s];
    if(/^[a-z]/i.test(s)) heads=[s, s.toLowerCase(), s.toLowerCase().replace(/(^| )[a-z]/g,function(m){return m.toUpperCase();})];
    heads.forEach(function(h){ [h].concat(/[ةه]$/.test(h)?[h.slice(0,-1)+'ة',h.slice(0,-1)+'ه']:/[يى]$/.test(h)?[h.slice(0,-1)+'ي',h.slice(0,-1)+'ى']:[]).forEach(function(v){if(out.indexOf(v)<0)out.push(v);}); });
    return out;
  }
  async function remoteFallback(q,max){
    // لا تُستخدم أثناء الكتابة؛ search.js يناديها فقط عند Enter وعدم وجود نتيجة محلية.
    max=Math.max(1,Number(max)||15); var branch=_safeBranch(_branch||(typeof currentBranch!=='undefined'?currentBranch:''));
    if(!branch||typeof db==='undefined'||typeof navigator!=='undefined'&&navigator.onLine===false)return {customers:[],invoices:[]};
    var digits=_digits(q), vars=_phoneVariants(digits), custJobs=[], invJobs=[];
    if(vars.length){
      vars.forEach(function(v){
        custJobs.push(db.collection(TEST_CUSTOMERS).where('phone','==',v).limit(max).get().catch(function(){return null;}));
        invJobs.push(db.collection(TEST_SALES).where('branch','==',branch).where('customerPhone','==',v).limit(max).get().catch(function(){return null;}));
      });
    }
    // بالاسم: كان مبيدوّرش على السيرفر خالص. بداية الاسم بأشكال الألف والتاء المربوطة، من كل فروع البراند
    if(digits.length<3) _nameVariants(q).forEach(function(v){
      custJobs.push(db.collection(TEST_CUSTOMERS).where('name','>=',v).where('name','<=',v+'\uf8ff').limit(max).get().catch(function(){return null;}));
    });
    invJobs.push(db.collection(TEST_SALES).where('branch','==',branch).where('invoiceNo','==',String(q||'').toUpperCase()).limit(max).get().catch(function(){return null;}));
    // 💳 v432: بحث مستهدف برقم عملية البنك/Paymob. الفواتير الجديدة لها index بسيط
    // bankTransactionIds؛ والفواتير القديمة ندعم أول cardTxn بدون مسح تاريخ المبيعات كله.
    var txnQ=String(q||'').trim();
    if(txnQ.length>=4){
      invJobs.push(db.collection(TEST_SALES).where('branch','==',branch).where('bankTransactionIds','array-contains',txnQ).limit(max).get().catch(function(){return null;}));
      invJobs.push(db.collection(TEST_SALES).where('branch','==',branch).where('cardTxn.transactionId','==',txnQ).limit(max).get().catch(function(){return null;}));
      if(/^\d+$/.test(txnQ)){
        var txnN=Number(txnQ);
        if(isFinite(txnN)) invJobs.push(db.collection(TEST_SALES).where('branch','==',branch).where('cardTxn.transactionId','==',txnN).limit(max).get().catch(function(){return null;}));
      }
    }
    var pair=await Promise.all([Promise.all(custJobs),Promise.all(invJobs)]), customers=[],invoices=[],seenC=new Set(),seenI=new Set();
    pair[0].forEach(function(s){if(!s)return;s.docs.forEach(function(d){if(seenC.has(d.id))return;seenC.add(d.id);var x=d.data();if(digits.length<3&&!_sameBrand(x,branch))return;customers.push({id:d.id,...x});upsertCustomer({id:d.id,...x},branch).catch(function(){});});});
    pair[1].forEach(function(s){if(!s)return;s.docs.forEach(function(d){if(seenI.has(d.id))return;seenI.add(d.id);var x=d.data();invoices.push({id:d.id,...x});upsertInvoice({id:d.id,...x},branch).catch(function(){});});});
    return {customers:customers.slice(0,max),invoices:invoices.slice(0,max)};
  }

  function _schedule(){
    if(_timer) clearInterval(_timer);
    _timer=setInterval(function(){ if(typeof navigator==='undefined'||navigator.onLine!==false) syncNow().catch(function(){}); },SYNC_EVERY_MS);
  }
  if(typeof window!=='undefined'){
    window.addEventListener('online',function(){setTimeout(function(){syncNow().catch(function(){});},1000);});
    // Warm-up بعد فتح الـPOS: يحمل الموجود محليًا فورًا ويبدأ sync في الخلفية.
    setTimeout(function(){
      try{ if(typeof currentBranch!=='undefined' && currentBranch) ensureBranch(currentBranch).catch(function(){}); }catch(e){}
    },1200);
  }

  var API={ensureBranch:ensureBranch,searchCustomers:searchCustomers,searchCustomersNear:searchCustomersNear,customersReady:customersReady,nameMatch:nameMatch,nameNear:nameNear,digits:_digits,searchInvoices:searchInvoices,upsertCustomer:upsertCustomer,upsertInvoice:upsertInvoice,syncNow:syncNow,remoteFallback:remoteFallback,_phoneVariants:_phoneVariants,_normText:_normText};
  root.POSLocalSearchCache=API;
  if(typeof module!=='undefined'&&module.exports)module.exports=API;
})(typeof window!=='undefined'?window:globalThis);
