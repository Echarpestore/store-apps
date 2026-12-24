/* ============================================================
   💾 النسخة المحلية — v1 (طلب المالك 29-11-2026: «نسخة محلية وبيحمّل الجديد بس علشان السرعة»)

   قبل كده: فتح بروفايل عميلة / شاشة المخزون / قايمة العملاء = قراية **كل** فواتير الفرع أو كل عملائه من السيرفر
   في كل مرة (آلاف القراءات، وثواني انتظار).

   دلوقتي (نسخة محلية + الجديد بس):
     • أول مرة على الجهاز: تحميل كامل مرة واحدة (بيتخزن في كاش Firestore على الجهاز — شغال أصلًا ومن غير حد أقصى).
     • بعد كده: القراية من الجهاز (صفر قراءات) + سؤال السيرفر عن **اللي اتغيّر بعد آخر مرة بس**
       (`createdAt` / `updatedAt` أكبر من آخر وقت شفناه).
     • تحديث كامل في الخلفية كل فترة (الفواتير 24 ساعة · العملاء 6 ساعات) — شبكة أمان لأي تعديل اتعمل من
       مكان مبيحطش `updatedAt` (تطبيق العميلة · Cloud Functions). مش بيوقّف الشاشة.
     • أوفلاين: بنشتغل من اللي على الجهاز.

   🔐 Firestore هو مصدر الحقيقة زي ما هو. دي قراية للعرض والتجميع بس — المرتجع والعكس بيقروا الفاتورة نفسها
   من السيرفر وقت التنفيذ زي الأول.
   ============================================================ */
(function(root){
  'use strict';
  var OVERLAP_MS = 2 * 60 * 1000;      // رجوع دقيقتين في كل سؤال — فرق ساعات الأجهزة والكتابات اللي لسه في السكة
  var KINDS = {
    sales:     { col:'sales',     memFreshMs: 30 * 1000, fullEveryMs: 24 * 3600 * 1000, deltaFields: ['createdAt', 'updatedAt'],
                 branchQueries: function(c, b){ return [ c.where('branch', '==', b) ]; }, keep: function(x, b){ return x && x.branch === b; } },
    customers: { col:'customers', memFreshMs: 30 * 1000, fullEveryMs: 6 * 3600 * 1000,  deltaFields: ['updatedAt', 'createdAt'],   /* العميل الجديد من التطبيق بيتكتب بـcreatedAt بس */
                 branchQueries: function(c, b){ return [ c.where('branch', '==', b), c.where('branch', '==', '') ]; }, keep: function(x, b){ return x && (x.branch === b || x.branch === '' ); } },
    /* كل العملاء (كل الفروع والبراندين) — لتقرير «تحليلات العملاء». الفرع هنا مجرد مفتاح ('*'). */
    customersAll: { col:'customers', memFreshMs: 60 * 1000, fullEveryMs: 6 * 3600 * 1000, deltaFields: ['updatedAt', 'createdAt'],   /* العميل الجديد من التطبيق بيتكتب بـcreatedAt بس */
                 branchQueries: function(c){ return [ c ]; }, keep: function(x){ return !!x; } }
  };
  function ms(v){
    if(!v) return 0; if(typeof v === 'number') return v;
    if(typeof v.toMillis === 'function'){ try{ return v.toMillis(); }catch(e){ return 0; } }
    if(v instanceof Date) return v.getTime();
    if(typeof v.seconds === 'number') return v.seconds * 1000;
    return 0;
  }
  /* env: { col(kind) → مرجع الكولكشن · storage (getItem/setItem) · now() · online() } */
  function create(env){
    var mem = {};
    function mkey(kind, b){ return 'lm1_' + kind + '_' + b; }
    function readMeta(kind, b){ try{ return JSON.parse(env.storage.getItem(mkey(kind, b)) || 'null'); }catch(e){ return null; } }
    function writeMeta(kind, b, st){ try{ env.storage.setItem(mkey(kind, b), JSON.stringify({ fullAt: st.fullAt, cursorMs: st.cursorMs, count: st.map.size })); }catch(e){} }
    function bump(st, cfg, x){ cfg.deltaFields.forEach(function(f){ var m = ms(x && x[f]); if(m > st.cursorMs) st.cursorMs = m; }); }
    function list(st){ return Array.from(st.map.values()); }

    async function full(kind, cfg, b, st){
      var snaps = await Promise.all(cfg.branchQueries(env.col(cfg.col), b).map(function(q){ return q.get(); }));
      var fromCache = snaps.some(function(s){ return s && s.metadata && s.metadata.fromCache; });
      var m = new Map();
      snaps.forEach(function(s){ (s.docs || []).forEach(function(d){ var x = d.data() || {}; if(!m.has(d.id)){ m.set(d.id, Object.assign({ id: d.id }, x)); } bump(st, cfg, x); }); });
      st.map = m; st.stats.full++; st.stats.fullDocs += m.size;
      /* أوفلاين (النتيجة من الكاش) = مش تحميل كامل حقيقي: منسجّلش إنه اتعمل، فأول ما النت يرجع يتعمل */
      if(!fromCache){ st.fullAt = env.now(); if(!st.cursorMs) st.cursorMs = env.now() - OVERLAP_MS; writeMeta(kind, b, st); }
      return m.size;
    }
    async function fromCache(kind, cfg, b, st){
      var snaps = await Promise.all(cfg.branchQueries(env.col(cfg.col), b).map(function(q){ return q.get({ source: 'cache' }); }));
      var n = 0;
      snaps.forEach(function(s){ (s.docs || []).forEach(function(d){ if(!st.map.has(d.id)){ st.map.set(d.id, Object.assign({ id: d.id }, d.data() || {})); n++; } }); });
      st.stats.cacheDocs += n; return n;
    }
    /* الجديد بس: كل اللي اتعمل/اتعدّل بعد آخر وقت شفناه */
    async function delta(kind, cfg, b, st){
      if(!env.online() || !st.cursorMs) return false;
      var from = new Date(st.cursorMs - OVERLAP_MS), got = 0, c = env.col(cfg.col);
      for(var i = 0; i < cfg.deltaFields.length; i++){
        var f = cfg.deltaFields[i];
        var s = await c.where(f, '>', from).orderBy(f).get();
        if(s && s.metadata && s.metadata.fromCache) return false;        // مفيش سيرفر فعلي — منحرّكش العلامة
        (s.docs || []).forEach(function(d){ var x = d.data() || {}; bump(st, cfg, x); if(cfg.keep(x, b)){ st.map.set(d.id, Object.assign({ id: d.id }, x)); got++; } });
      }
      st.stats.delta++; st.stats.deltaDocs += got; writeMeta(kind, b, st); return true;
    }
    function bgFull(kind, cfg, b, st){
      if(st.bg || !env.online() || (env.now() - st.fullAt) <= cfg.fullEveryMs) return;
      st.bg = full(kind, cfg, b, st).catch(function(e){ try{ console.warn('local mirror bg full', kind, e); }catch(_e){} }).then(function(){ st.bg = null; });
    }
    async function load(kind, branch){
      var cfg = KINDS[kind]; var b = String(branch || '').trim(); if(!cfg || !b) return [];
      var key = kind + '|' + b, st = mem[key], t = env.now();
      if(st && st.loaded){
        if(t - st.checkedAt < cfg.memFreshMs) return list(st);
        st.checkedAt = t;
        try{ var ok = await delta(kind, cfg, b, st); if(!ok){ await fromCache(kind, cfg, b, st); } }catch(e){ try{ await fromCache(kind, cfg, b, st); }catch(_e){} }
        bgFull(kind, cfg, b, st); return list(st);
      }
      if(st && st.loading) return st.loading;
      st = mem[key] = { map: new Map(), cursorMs: 0, fullAt: 0, checkedAt: t, loaded: false, bg: null, stats: { full: 0, fullDocs: 0, delta: 0, deltaDocs: 0, cacheDocs: 0 } };
      st.loading = (async function(){
        var meta = readMeta(kind, b);
        if(meta && meta.fullAt && meta.cursorMs){
          var n = 0; try{ n = await fromCache(kind, cfg, b, st); }catch(e){ n = 0; }
          /* 🛡️ الكاش لازم يكون قريب من العدد اللي اتحمّل آخر مرة. لو الكاش على القرص مش شغال (تبويب تاني/متصفح خاص)
             بيرجع شوية مستندات من الذاكرة بس — منثقش في قايمة ناقصة، نحمّل كامل. */
          if(n > 0 && n >= Math.floor((Number(meta.count) || 0) * 0.9)){
            st.cursorMs = Number(meta.cursorMs) || 0; st.fullAt = Number(meta.fullAt) || 0;
            try{ await delta(kind, cfg, b, st); }catch(e){}
            st.loaded = true; bgFull(kind, cfg, b, st); return list(st);
          }
        }
        st.map = new Map(); st.cursorMs = 0;
        await full(kind, cfg, b, st); st.loaded = true; return list(st);
      })();
      try{ return await st.loading; }
      finally{ st.loading = null; if(!st.loaded) delete mem[key]; }
    }
    return {
      load: load,
      /* كتابة محلية خلصت (فاتورة جديدة/تعديل) → المرة الجاية اسأل السيرفر على طول من غير استنى الـ30 ثانية */
      touch: function(kind, branch){ var st = mem[kind + '|' + String(branch || '').trim()]; if(st) st.checkedAt = 0; },
      reset: function(kind, branch){ delete mem[kind + '|' + String(branch || '').trim()]; },
      stats: function(kind, branch){ var st = mem[kind + '|' + String(branch || '').trim()]; return st ? Object.assign({ size: st.map.size, cursorMs: st.cursorMs, fullAt: st.fullAt }, st.stats) : null; }
    };
  }
  var api = { create: create, KINDS: KINDS };
  /* الربط بالكاشير */
  try{
    if(typeof root.document !== 'undefined'){
      var inst = null;
      var get = function(){
        if(inst) return inst;
        inst = create({
          col: function(kind){ return db.collection(kind === 'sales' ? TEST_SALES : TEST_CUSTOMERS); },   // ثوابت pos-core (const عامة — مش على window)
          storage: root.localStorage, now: function(){ return Date.now(); },
          online: function(){ return !(root.navigator && root.navigator.onLine === false); }
        });
        return inst;
      };
      api.load = function(kind, branch){ return get().load(kind, branch); };
      api.touch = function(kind, branch){ return get().touch(kind, branch); };
      api.reset = function(kind, branch){ return get().reset(kind, branch); };
      api.stats = function(kind, branch){ return get().stats(kind, branch); };
    }
  }catch(e){}
  root.LocalMirror = api;
  if(typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
