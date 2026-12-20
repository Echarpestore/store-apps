// صفحة App Store لإيشارب و Glow من الكود، بالـ App Store Connect API:
// النصوص (عربي) · الفئة · التصنيف العمري · بيانات المراجع · الصور · ربط آخر بيلد بالنسخة.
// الحاجات اللي الـ API مش بيعملها (الخصوصية App Privacy، والسعر/الدول) بتتعمل من الموقع.
//
//   node scripts/asc-listing.mjs <echarpe|glow|all>
// env: ASC_KEY_ID · ASC_ISSUER_ID · ASC_KEY_PATH · (اختياري) DEMO_USER · DEMO_PASS
import { createSign, createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const apps = JSON.parse(fs.readFileSync(path.join(root, 'apps.config.json'), 'utf8'));
const listing = JSON.parse(fs.readFileSync(path.join(root, 'store-listing', 'listing.json'), 'utf8'));
const API = 'https://api.appstoreconnect.apple.com';
const LOCALE = 'ar-SA';
const problems = [];

function b64url(buf) { return Buffer.from(buf).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_'); }
function token() {
  const { ASC_KEY_ID: kid, ASC_ISSUER_ID: iss, ASC_KEY_PATH: keyPath } = process.env;
  const now = Math.floor(Date.now() / 1000);
  const h = b64url(JSON.stringify({ alg: 'ES256', kid, typ: 'JWT' }));
  const b = b64url(JSON.stringify({ iss, iat: now, exp: now + 15 * 60, aud: 'appstoreconnect-v1' }));
  return h + '.' + b + '.' + b64url(createSign('SHA256').update(h + '.' + b).sign({ key: fs.readFileSync(keyPath), dsaEncoding: 'ieee-p1363' }));
}
async function api(method, url, body) {
  const res = await fetch(url.startsWith('http') ? url : API + url, {
    method, headers: { Authorization: 'Bearer ' + token(), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw Error(`${method} ${url.replace(API, '')} → ${res.status} ${text.slice(0, 700)}`);
  return text ? JSON.parse(text) : {};
}
async function step(label, fn) {
  try { const r = await fn(); console.log('✓', label, r || ''); }
  catch (e) { problems.push(label + ': ' + e.message); console.log('✗', label, '—', e.message); }
}

async function run(app) {
  const L = listing[app], bundle = apps[app].appId;
  console.log(`\n== ${app} (${bundle})`);
  const a = (await api('GET', `/v1/apps?filter[bundleId]=${bundle}`)).data[0];
  if (!a) throw Error('app not found in App Store Connect: ' + bundle);
  const vs = (await api('GET', `/v1/apps/${a.id}/appStoreVersions?filter[platform]=IOS&limit=10`)).data;
  const v = vs.find((x) => ['PREPARE_FOR_SUBMISSION', 'DEVELOPER_REJECTED', 'REJECTED', 'METADATA_REJECTED'].includes(x.attributes.appStoreState)) || vs[0];
  console.log('version', v.attributes.versionString, v.attributes.appStoreState);

  await step('copyright', () => api('PATCH', `/v1/appStoreVersions/${v.id}`, { data: { type: 'appStoreVersions', id: v.id, attributes: { copyright: L.copyright } } }));

  await step('build', async () => {
    const b = (await api('GET', `/v1/builds?filter[app]=${a.id}&filter[processingState]=VALID&sort=-uploadedDate&limit=1`)).data[0];
    if (!b) throw Error('no processed build yet');
    await api('PATCH', `/v1/appStoreVersions/${v.id}/relationships/build`, { data: { type: 'builds', id: b.id } });
    return 'build ' + b.attributes.version;
  });

  let loc;
  await step('description / keywords', async () => {
    const locs = (await api('GET', `/v1/appStoreVersions/${v.id}/appStoreVersionLocalizations`)).data;
    loc = locs.find((x) => x.attributes.locale === LOCALE);
    const attributes = { description: L.description, keywords: L.keywords, promotionalText: L.promotionalText, supportUrl: L.supportUrl, marketingUrl: L.marketingUrl };
    if (loc) await api('PATCH', `/v1/appStoreVersionLocalizations/${loc.id}`, { data: { type: 'appStoreVersionLocalizations', id: loc.id, attributes } });
    else loc = (await api('POST', '/v1/appStoreVersionLocalizations', { data: { type: 'appStoreVersionLocalizations', attributes: { locale: LOCALE, ...attributes },
      relationships: { appStoreVersion: { data: { type: 'appStoreVersions', id: v.id } } } } })).data;
  });

  const infos = (await api('GET', `/v1/apps/${a.id}/appInfos`)).data;
  const info = infos.find((x) => !['READY_FOR_DISTRIBUTION', 'READY_FOR_SALE'].includes(x.attributes.appStoreState || x.attributes.state)) || infos[0];
  await step('category Shopping / Lifestyle', () => api('PATCH', `/v1/appInfos/${info.id}`, { data: { type: 'appInfos', id: info.id, relationships: {
    primaryCategory: { data: { type: 'appCategories', id: 'SHOPPING' } }, secondaryCategory: { data: { type: 'appCategories', id: 'LIFESTYLE' } } } } }));
  await step('name / subtitle / privacy URL', async () => {
    const il = (await api('GET', `/v1/appInfos/${info.id}/appInfoLocalizations`)).data.find((x) => x.attributes.locale === LOCALE);
    const attributes = { name: L.name, subtitle: L.subtitle, privacyPolicyUrl: L.privacyPolicyUrl };
    if (il) await api('PATCH', `/v1/appInfoLocalizations/${il.id}`, { data: { type: 'appInfoLocalizations', id: il.id, attributes } });
    else await api('POST', '/v1/appInfoLocalizations', { data: { type: 'appInfoLocalizations', attributes: { locale: LOCALE, ...attributes },
      relationships: { appInfo: { data: { type: 'appInfos', id: info.id } } } } });
  });

  await step('age rating 4+', async () => {
    const d = (await api('GET', `/v1/appInfos/${info.id}/ageRatingDeclaration`)).data;
    const attributes = {};
    for (const [k, val] of Object.entries(d.attributes || {})) {
      if (/kidsAgeBand|ageRatingOverride|koreaAgeRatingOverride|developerAgeRatingInfoUrl/.test(k)) continue;
      if (typeof val === 'boolean' || /^(gambling|unrestrictedWebAccess|lootBox|messagingAndChat|userGeneratedContent|advertising|ageAssurance|parentalControls|healthOrWellnessTopics|seventeenPlus)$/.test(k)) attributes[k] = false;
      else attributes[k] = 'NONE';
    }
    // Apple بتضيف أسئلة جديدة كل شوية — لو نوع إجابة غلط بنصلّحه من رسالة الخطأ ونعيد
    for (let tries = 0; ; tries++) {
      try { await api('PATCH', `/v1/ageRatingDeclarations/${d.id}`, { data: { type: 'ageRatingDeclarations', id: d.id, attributes } }); break; }
      catch (e) {
        const fixes = [...e.message.matchAll(/attribute '([A-Za-z]+)'\. Expected a (BOOLEAN|STRING)/g)];
        if (!fixes.length || tries > 3) throw e;
        for (const [, k, t] of fixes) attributes[k] = t === 'BOOLEAN' ? false : 'NONE';
      }
    }
    return Object.keys(attributes).length + ' answers';
  });

  await step('review contact + notes', async () => {
    // بيانات التواصل الشخصية مش في الـ repo (عام) — بتتكتب من صفحة App Store Connect أو من secrets
    const E = process.env, contact = E.REVIEW_CONTACT_EMAIL ? { contactFirstName: E.REVIEW_CONTACT_FIRST, contactLastName: E.REVIEW_CONTACT_LAST,
      contactPhone: E.REVIEW_CONTACT_PHONE, contactEmail: E.REVIEW_CONTACT_EMAIL } : {};
    const attributes = { ...contact, notes: L.reviewNotes,
      demoAccountRequired: true, ...(process.env.DEMO_USER ? { demoAccountName: process.env.DEMO_USER, demoAccountPassword: process.env.DEMO_PASS || '' } : {}) };
    let r = null;
    try { r = (await api('GET', `/v1/appStoreVersions/${v.id}/appStoreReviewDetail`)).data; } catch (e) { if (!/404/.test(e.message)) throw e; }
    if (r) await api('PATCH', `/v1/appStoreReviewDetails/${r.id}`, { data: { type: 'appStoreReviewDetails', id: r.id, attributes } });
    else await api('POST', '/v1/appStoreReviewDetails', { data: { type: 'appStoreReviewDetails', attributes, relationships: { appStoreVersion: { data: { type: 'appStoreVersions', id: v.id } } } } });
    return process.env.DEMO_USER ? 'with demo account' : 'demo account still missing';
  });

  await step('screenshots 6.9"', async () => {
    if (!loc) throw Error('no localization');
    const dirp = path.join(root, 'store-assets', 'ios-screenshots', app);
    const files = fs.readdirSync(dirp).filter((f) => /\.(jpe?g|png)$/i.test(f)).sort();
    const sets = (await api('GET', `/v1/appStoreVersionLocalizations/${loc.id}/appScreenshotSets`)).data;
    let set = sets.find((s) => s.attributes.screenshotDisplayType === 'APP_IPHONE_67');
    if (!set) set = (await api('POST', '/v1/appScreenshotSets', { data: { type: 'appScreenshotSets', attributes: { screenshotDisplayType: 'APP_IPHONE_67' },
      relationships: { appStoreVersionLocalization: { data: { type: 'appStoreVersionLocalizations', id: loc.id } } } } })).data;
    for (const old of (await api('GET', `/v1/appScreenshotSets/${set.id}/appScreenshots`)).data) await api('DELETE', `/v1/appScreenshots/${old.id}`);
    for (const f of files) {
      const buf = fs.readFileSync(path.join(dirp, f));
      const s = (await api('POST', '/v1/appScreenshots', { data: { type: 'appScreenshots', attributes: { fileName: f, fileSize: buf.length },
        relationships: { appScreenshotSet: { data: { type: 'appScreenshotSets', id: set.id } } } } })).data;
      for (const op of s.attributes.uploadOperations) {
        const headers = Object.fromEntries((op.requestHeaders || []).map((h) => [h.name, h.value]));
        const r = await fetch(op.url, { method: op.method, headers, body: buf.subarray(op.offset, op.offset + op.length) });
        if (!r.ok) throw Error(`upload ${f} → ${r.status}`);
      }
      await api('PATCH', `/v1/appScreenshots/${s.id}`, { data: { type: 'appScreenshots', id: s.id,
        attributes: { uploaded: true, sourceFileChecksum: createHash('md5').update(buf).digest('hex') } } });
    }
    return files.length + ' screenshots';
  });
}

const which = process.argv[2] || 'all';
for (const app of which === 'all' ? Object.keys(apps) : [which]) {
  try { await run(app); } catch (e) { problems.push(app + ': ' + e.message); console.log('✗', app, e.message); }
}
if (problems.length) {
  for (const p of problems) console.log('::warning::' + p.replace(/\n/g, ' ').slice(0, 900));
  process.exitCode = 1;
}
