// 🌙 season-app.js — عدّاد رمضان والعيد (توقيت القاهرة)
const S = require('../pos/season-app.js');
let ok = 0, bad = 0;
const t = (name, cond) => { if (cond) { ok++; console.log('✅ ' + name); } else { bad++; console.log('❌ ' + name); } };
const at = (iso) => Date.parse(iso);
const st = (iso, c) => S.state(at(iso), c);

t('29 ديسمبر 2026 ← باقي 41 يوم', st('2026-12-29T12:00:00Z').kind === 'before' && st('2026-12-29T12:00:00Z').days === 41);
t('بعيد (أكتر من 60 يوم) ← مفيش كارت', st('2026-11-01T12:00:00Z').kind === 'none');
t('7 فبراير ← باقي يوم واحد', st('2027-02-07T10:00:00Z').days === 1);
t('القاهرة سبقت UTC: 22:30 UTC يوم 7 = 8 فبراير ← أول يوم', st('2027-02-07T22:30:00Z').kind === 'first');
t('8 فبراير ← أول يوم رمضان', st('2027-02-08T12:00:00Z').kind === 'first');
t('20 فبراير ← رمضان يوم 13 وباقي 18 على العيد', (() => { const s = st('2027-02-20T12:00:00Z'); return s.kind === 'ramadan' && s.day === 13 && s.days === 18; })());
t('10 مارس ← العيد', st('2027-03-10T12:00:00Z').kind === 'eid');
t('12 مارس ← تالت يوم العيد', st('2027-03-12T12:00:00Z').kind === 'eid' && st('2027-03-12T12:00:00Z').day === 3);
t('13 مارس ← خلاص', st('2027-03-13T12:00:00Z').kind === 'none');
t('تعديل من الإعدادات (رمضان 9 فبراير) ← 8 فبراير لسه قبل', st('2027-02-08T12:00:00Z', { ramadan: '2027-02-09', eid: '2027-03-11' }).kind === 'before');
t('🔴 إعداد غلط (العيد قبل رمضان) ← الافتراضي', st('2027-02-08T12:00:00Z', { ramadan: '2027-03-20', eid: '2027-03-01' }).kind === 'first');
t('🔴 تاريخ مكتوب غلط ← الافتراضي', st('2027-02-08T12:00:00Z', { ramadan: '8/2/2027' }).kind === 'first');
console.log(`\n${ok} ✅ · ${bad} ❌`);
process.exitCode = bad ? 1 : 0;

// 🌙 الثيم
const T0 = at('2026-12-29T12:00:00Z');
t('الثيم مقفول من غير تفعيل', S.themeOn({}, T0) === false && S.themeOn(null, T0) === false);
t('الثيم شغال لما يتفعّل جوه الموسم', S.themeOn({ theme: true }, T0) === true);
t('🔴 الثيم مبيشتغلش بعد الموسم حتى لو مفعّل', S.themeOn({ theme: true }, at('2027-04-01T12:00:00Z')) === false);
t('🔴 الثيم مبيشتغلش قبل الموسم بأكتر من 60 يوم', S.themeOn({ theme: true }, at('2026-10-01T12:00:00Z')) === false);
t('🔴 theme:"true" نص مش تفعيل', S.themeOn({ theme: 'true' }, T0) === false);
t('قبل رمضان: الكارت من غير «جهّزي»، والعنوان زي ما هو', (() => { const o = Date.now; Date.now = () => T0; const h = S.homeHtml({}); const r = S.railTitle({ theme: true }, 'من المجموعة'); Date.now = o; return h.includes('باقي 41 يوم على رمضان') && !h.includes('جهّزي') && !h.includes('<small>') && r === 'من المجموعة'; })());

// 🕌 مواقيت القاهرة (الهيئة المصرية) — متراجعة على جداول منشورة
const pd = (d) => S.prayerDay(S.cairoDay(Date.parse(d + 'T10:00:00Z')));
const near = (ms, hhmm) => { const t = S.clockAr(ms).split(' ')[0].split(':'); const e = hhmm.split(':'); return Math.abs((+t[0] * 60 + +t[1]) - (+e[0] * 60 + +e[1])) <= 1; };
t('المغرب 30 مارس 2026 = 6:12 م (الأهرام)', S.clockAr(pd('2026-03-30').maghrib) === '6:12 م');
t('المغرب 21 أبريل 2026 = 6:26 م (الأهرام)', S.clockAr(pd('2026-04-21').maghrib) === '6:26 م');
t('المغرب 30 ديسمبر 2025 = 5:04 م (الدستور)', S.clockAr(pd('2025-12-30').maghrib) === '5:04 م');
t('الفجر ± دقيقة: 4:19 · 3:50 · 5:17', near(pd('2026-03-30').fajr, '4:19') && near(pd('2026-04-21').fajr, '3:50') && near(pd('2025-12-30').fajr, '5:17'));
t('الضهر: باقي على الفطار', /على الفطار/.test(S.fastInfo(Date.parse('2027-02-20T12:00:00Z')).line));
t('بعد المغرب: الإمساك بكرة', /الإمساك بكرة/.test(S.fastInfo(Date.parse('2027-02-20T17:00:00Z')).line));
t('قبل الفجر: باقي على الإمساك', /على الإمساك/.test(S.fastInfo(Date.parse('2027-02-20T01:00:00Z')).line));
const cardAt = (iso) => { const o = Date.now; Date.now = () => Date.parse(iso); const h = S.homeHtml({}); Date.now = o; return h; };
t('رمضان يوم 13: الفجر والمغرب ومن غير «باقي على العيد»', (() => { const h = cardAt('2027-02-20T12:00:00Z'); return /الفجر · الإمساك/.test(h) && /المغرب · الفطار/.test(h) && !/على العيد/.test(h); })());
t('العشر الأواخر (يوم 25): «باقي 6 أيام على العيد»', /باقي 6 أيام على العيد/.test(cardAt('2027-03-04T12:00:00Z')));
t('🔴 قبل رمضان: مفيش مواقيت', !/الإمساك/.test(cardAt('2026-12-30T12:00:00Z')));
