#!/usr/bin/env node
// v801 — 🩺 دكتور الطابعات: الاختيار، المنع، الرجوع بعد مسح الجهاز، الشاشة، وملف ويندوز
'use strict';
const { chromium } = require('playwright'), path = require('path'), fs = require('fs'), cp = require('child_process'); const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0; const ok = (c, m)=>{ if(c){ pass++; console.log('  ✅ ' + m); } else { fail++; console.log('  ❌ ' + m); } };
const app = fs.readFileSync(path.join(ROOT, 'pos/app.js'), 'utf8');
const cut = n=>{ const st = app.search(new RegExp('(async )?function ' + n + '\\(')); let i = app.indexOf('{', app.indexOf(')', st)), d = 0; for(let k = i; ; k++){ if(app[k] === '{') d++; else if(app[k] === '}' && --d === 0) return app.slice(st, k + 1); } };
const Z = 'ZDesigner LP 2824', X = 'XP-80C';
(async()=>{
  const b = await chromium.launch(); const errs = [];
  const boot = async (o)=>{
    const p = await (await b.newContext()).newPage(); p.on('pageerror', e=> errs.push(e.message));
    await p.route('http://app.test/**', r=> r.fulfill({ contentType:'text/html; charset=utf-8', body:'<div id="receiptPrint"></div>' })); await p.goto('http://app.test/');
    await p.evaluate(o=>{
      window.S = o.server || {}; window.P = o.printers; window.printed = []; window.toasts = [];
      if(o.local) localStorage.setItem('pos_printers', JSON.stringify(o.local));
      Object.assign(window, { TEST_SETTINGS:'t', currentBranch: o.branch === undefined ? 'مدينتي' : o.branch, receiptDesignConfig:null, _printerCfgCache:null, defaultReceiptConfig:()=>({}), buildGenericReceiptHTML:()=>'x', labelSizeMM:()=>({w:58,h:40}), showToast:m=> toasts.push(m), testInvoicePrinter(){}, testLabelPrinter(){}, testCashDrawer(){},
        esc:s=> String(s == null ? '' : s).replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),
        db:{ collection:()=>({ doc:id=>({ get:async()=>({ exists:id in S, data:()=> S[id] }), set:async c=>{ S[id] = c; } }) }) } });
      window.print = ()=> printed.push('DIALOG');
      if(!o.browser) window.posShell = { listPrinters: async()=>{ if(P === 'ERR') throw new Error('spooler'); return P.map(n=> typeof n === 'string' ? { name:n } : n); }, printReceipt: async j=>{ printed.push(j.printer); return {}; } };
    }, o);
    await p.addScriptTag({ path: path.join(ROOT, 'pos/printer-doctor.js') });
    await p.addScriptTag({ content: ['_deviceKey','getPrinterCfg','_printGenericJob'].map(cut).join('\n') });
    return p;
  };
  const loc = p=> p.evaluate(()=> JSON.parse(localStorage.getItem('pos_printers') || 'null'));
  const plan = (p, l, c, a)=> p.evaluate(([l,c,a])=> pdPlan(l.map(n=> typeof n === 'string' ? {name:n} : n), c, a), [l,c,a]);

  let p = await boot({ printers:[X, Z, 'Microsoft Print to PDF'], local:{ invoicePrinter:Z, labelPrinter:Z, drawerPrinter:'' } });
  ok(await p.evaluate(()=> getPrinterCfg().invoicePrinter) === '', 'الفاتورة ممنوعة تروح للـZebra');
  await p.evaluate(()=> _printGenericJob({}).catch(()=>{})); ok(await p.evaluate(()=> printed.length === 0 && !!document.getElementById('pdFailBtn')), 'سلبي: مفيش ورقة طلعت على الـZebra ولا على الافتراضية، وزرار الدكتور ظهر');
  await p.evaluate(()=> pdAutoHeal()); let c = await loc(p); ok(c.invoicePrinter === X && c.labelPrinter === Z, 'اتصلّحت لوحدها: الفواتير XP والليبل Zebra');
  await p.evaluate(()=> _printGenericJob({})); ok(await p.evaluate(()=> printed.join()) === X, 'بعد الإصلاح الإيصال طلع على طابعة الفواتير');
  ok(await p.evaluate(()=> !!S['printers_br_مدينتي']), 'اتحفظت على السيرفر بالفرع');

  let r = await plan(p, ['XP-80C (Copy 1)', Z], { invoicePrinter:X, labelPrinter:Z }, true); ok(r.cfg.invoicePrinter === 'XP-80C (Copy 1)', 'اسم اتغيّر في ويندوز (Copy 1) بيتعرف');
  r = await plan(p, ['EPSON TM-T20', 'POS-80'], { invoicePrinter:'Old', labelPrinter:'' }, true); ok(r.cfg.invoicePrinter === 'Old' && !r.changes.length && r.problems.length === 1, 'سلبي: احتمالين → مبيختارش لوحده ومبيمسحش القديم');
  r = await plan(p, [], { invoicePrinter:X }, true); ok(r.cfg.invoicePrinter === X && !r.changes.length, 'سلبي: قايمة فاضية (Spooler واقع) → مبيلمسش الإعدادات');
  r = await plan(p, [X, Z], { invoicePrinter:X, labelPrinter:'' }, true); ok(!r.changes.length, 'سلبي: خانة متسابة فاضية بقصد مبتتمليش وقت الفتح');
  r = await plan(p, ['XP-420B', X, 'HP LaserJet P1102'], null, false); ok(r.cfg.labelPrinter === 'XP-420B' && r.cfg.invoicePrinter === X, 'XP-420B ليبل و XP-80C فواتير، ومكتب HP متجاهلة');
  r = await plan(p, [{ name:X, status:0x10 }], { invoicePrinter:X }, false); ok(/الورق خلص/.test(JSON.stringify(r.problems)), 'حالة ويندوز بتظهر');

  p = await boot({ printers:['EPSON TM-T20', 'POS-80', Z], server:{ 'printers_br_مدينتي':{ invoicePrinter:'POS-80', labelPrinter:Z, drawerPrinter:'Gone' } } });
  await p.evaluate(()=> pdAutoHeal()); c = await loc(p); ok(c && c.invoicePrinter === 'POS-80' && c.labelPrinter === Z && c.drawerPrinter === '', 'جهاز اتمسحت بياناته: رجعت من الفرع، والاسم اللي مش موجود متاخدش');
  p = await boot({ printers:[X], branch:'' }); ok(await p.evaluate(()=> pdAutoHeal()) === false && await loc(p) === null, 'سلبي: قبل ما الفرع يتعرف مبيحفظش');

  p = await boot({ printers:['EPSON TM-T20', 'POS-80', Z, 'A"<img src=x onerror=window.__x=1>'], local:{ invoicePrinter:'Old', labelPrinter:Z } }); await p.setViewportSize({ width:420, height:800 });
  await p.evaluate(()=> openPrinterDoctor()); let t = await p.innerText('#printerDoctor'); ok(/«Old» مش موجودة/.test(t) && /58×40/.test(t), 'الشاشة بتقول المشكلة ومقاس الليبل'); ok(!await p.evaluate(()=> window.__x), 'سلبي: اسم طابعة خبيث مبيتنفذش');
  if(process.env.SHOT) await p.screenshot({ path: process.env.SHOT, fullPage:true });
  await p.selectOption('#pd_invoicePrinter', Z); await p.waitForTimeout(50); ok((await loc(p)).invoicePrinter === 'Old', 'سلبي: اختيار الـZebra للفواتير بيترفض');
  await p.selectOption('#pd_invoicePrinter', 'POS-80'); await p.waitForTimeout(50); ok((await loc(p)).invoicePrinter === 'POS-80', 'الاختيار بيتحفظ على طول');
  await p.click('.pdMain'); await p.waitForTimeout(50); ok(/سليمة/.test(await p.innerText('#pdStatus')), 'بعد الإصلاح: سليمة');
  p = await boot({ printers:'ERR', local:{ invoicePrinter:X } }); await p.evaluate(()=> openPrinterDoctor()); await p.click('.pdMain'); await p.waitForTimeout(50); ok(/مردّش/.test(await p.innerText('#pdStatus')) && (await loc(p)).invoicePrinter === X, 'سلبي: ويندوز مردّش → رسالة والإعداد زي ما هو');
  p = await boot({ printers:[], browser:true }); await p.evaluate(()=> openPrinterDoctor()); ok(/من المتصفح/.test(await p.innerText('#pdStatus')), 'من المتصفح: رسالة واضحة');

  const f = path.join(ROOT, 'pos/printer-fix.cmd'), before = fs.readFileSync(f, 'latin1'); cp.execFileSync('node', [path.join(ROOT, 'tools/build-printer-fix.js')]);
  ok(fs.readFileSync(f, 'latin1') === before && !/[^\x00-\x7f]/.test(before) && !/[^\r]\n/.test(before), 'ملف ويندوز مبني من المصدر، ASCII و CRLF');
  ok(!errs.length, 'مفيش أخطاء JS ' + errs.join('|'));
  await b.close(); console.log(`\n${fail ? '❌' : '✅'} printer doctor v801: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e=>{ console.error(e); process.exit(1); });
