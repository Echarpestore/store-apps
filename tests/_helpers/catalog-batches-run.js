// يشتغل في process لوحده (التحميل async) ويطبع النتايج JSON — test-catalog-batches.js بيقراها
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..', '..');
const R = []; const assert = (c, m) => R.push([!!c, m]); const assertEq = (a, e, m) => R.push([JSON.stringify(a) === JSON.stringify(e), m + ' — got ' + JSON.stringify(a)]);
const box = { window: {}, console, Promise, setTimeout, Date, Math, JSON, Object, Array, String, Number, RegExp, Error };
box.self = box.window; box.globalThis = box;
vm.createContext(box);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'atelier/atelier-core.js'), 'utf8'), box);
const AC = box.window.AtelierCore || box.AtelierCore;
assert(AC && typeof AC.loadInBatches === 'function', 'loadInBatches موجودة في atelier-core');
(function(){
if (AC && AC.loadInBatches) {
  const items = Array.from({ length: 112 }, (_, i) => i);
  const tries = {};
  let live = 0, peak = 0;
  const wait = () => Promise.resolve();
  const run = AC.loadInBatches(items, (i) => {
    tries[i] = (tries[i] || 0) + 1; live++; peak = Math.max(peak, live);
    return new Promise((res, rej) => setTimeout(() => {
      live--;
      if (i % 9 === 0 && tries[i] === 1) return rej(new Error('unavailable'));   // بتقع أول مرة وبتنجح بعدها
      if (i === 5) return rej(new Error('unavailable'));                          // بتقع على طول
      if (i === 7) return res(null);                                              // مفيش صورة فعلًا
      res('p' + i);
    }, 1));
  }, { wait, onProgress: (got) => { progress.push(got.length); } });
  const progress = [];
  run.then((out) => {
    assertEq(out.length, 112, 'النتيجة بنفس عدد القطع');
    assert(peak <= 16, "🔴 مفيش أكتر من ١٦ قراءة في نفس الوقت (كانت ١١٢)");
    assert(out[9] === 'p9' && out[18] === 'p18' && out[0] === 'p0', 'القراءة اللي وقعت أول مرة اتعادت ونجحت');
    assertEq(tries[5], 3, 'القراءة اللي بتقع على طول بتتعاد مرتين بس');
    assert(out[5] === null && out[7] === null, 'اللي مالوش صورة أو فشل ٣ مرات = null');
    assertEq(out.filter((x) => x != null).length, 110, '١١٠ قطعة من ١١٢ وصلوا');
    assert(out[3] === 'p3' && out[111] === 'p111', 'الترتيب محفوظ');
  });
  run.then(() => { assert(progress.length > 1, 'الرسم بيحصل أول بأول (' + progress.length + ' مرة)'); console.log(JSON.stringify(R)); });
  return;
}

console.log(JSON.stringify(R));
})();
