// 🌱 v1 — «ادعي صاحبتك» (نقط للاتنين على أول شراء) + 🛍️ تذكير السلة + ♥ المفضلة — إيشارب و Glow (02-12-2026)
// سلوكي: المنطق الصافي + الدالة الحقيقية على Firestore/FCM وهميين + واجهات العميلة في VM.
// الأجزاء الـasync في عملية منفصلة (الهارنس متزامن): tests/_helpers/growth-run.js
'use strict';
const path = require('path');
let R;
try{ R = JSON.parse(require('child_process').execFileSync(process.execPath, [path.join(__dirname, '_helpers', 'growth-run.js')], { encoding: 'utf8' })); }
catch(e){ R = [[false, 'growth-run crashed: ' + (e.stderr || e.message)]]; }
assert(R.length > 80, 'كل الفحوصات اشتغلت (' + R.length + ')');
R.forEach(function(r){ assert(r[0], r[1]); });
