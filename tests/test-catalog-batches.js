// 🚚 تحميل صور المجموعة على دفعات — قراءة تقع بتتعاد، ومفيش قطعة بتختفي بسبب الشبكة.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let R = [];
try { R = JSON.parse(execFileSync(process.execPath, [path.join(__dirname, '_helpers', 'catalog-batches-run.js')], { encoding: 'utf8', timeout: 30000 }).trim().split('\n').pop()); }
catch (e) { assert(false, 'تشغيل اختبار الدفعات وقع: ' + e.message); }
R.forEach(([ok, m]) => assert(ok, m));
assert(R.length >= 8, 'كل فحوصات الدفعات اشتغلت');
const S = read('atelier/atelier.js');
assert(/AC\.loadInBatches\(admin/.test(S) && /onPartial\(fresh\.concat\(shop, got\)\)/.test(S), 'الموقع بيحمّل على دفعات وبيرسم أول بأول');
const L = read('loyalty/index.html');
assert(/AC\.loadInBatches\(admin, oneAdmin/.test(L) && /function atlApply\(house, list, done\)/.test(L), 'التطبيق بيحمّل على دفعات وبيرسم أول بأول');
assert(/atelier-core\.js\?v=2612310100/.test(L) && /atelier-core\.js\?v=2612310100/.test(read('atelier/index.html')), 'نسخة atelier-core اتحدّثت في التطبيق والموقع');
