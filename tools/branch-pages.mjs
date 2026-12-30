// صفحات الفروع لجوجل (SEO محلي) — شغّليه: node tools/branch-pages.mjs
// بيكتب branches/<slug>/index.html و branches/index.html من البيانات اللي تحت.
import { mkdirSync, writeFileSync } from 'node:fs';

const SITE = 'https://www.echarpe.store';
const PHONE = '01148664485', PHONE_INTL = '+201148664485', WA = '201148664485';
const HOURS = { open: '10:00', close: '23:00', ar: 'كل يوم من ١٠ الصبح لـ ١١ بالليل' };

export const BRANCHES = [
  { slug: 'madinaty', area: 'مدينتي', areaEn: 'Madinaty', place: 'مول EAST HUB — بوابة ٦، الدور الأول',
    street: 'East Hub Mall, Gate 6, First Floor', locality: 'Madinaty, New Cairo', postal: '4771801',
    lat: 30.0741832, lng: 31.6730875, placeId: 'ChIJNy0ZYQD1VxQRZKUW7pjmO6A',
    near: 'سكان مدينتي والشروق وبدر والعبور' },
  { slug: 'rehab', area: 'الرحاب', areaEn: 'El Rehab', place: 'مول ٢ — الرحاب',
    street: 'Mall 2, El Rehab City', locality: 'El Rehab, New Cairo', postal: '4750070',
    lat: 30.061669, lng: 31.4818583, placeId: 'ChIJiZJe9K4ZWBQRoJGyuAAOzCc',
    near: 'سكان الرحاب والتجمع الخامس والقاهرة الجديدة' },
  { slug: 'nasr-city', area: 'مدينة نصر', areaEn: 'Nasr City', place: 'مول سيتي سنتر — مكرم عبيد',
    street: 'City Center Mall, Makram Ebeid St', locality: 'Nasr City, Cairo', postal: '4450435',
    lat: 30.0685287, lng: 31.3446432, placeId: 'ChIJqSlhP5U_WBQRP1LLblyBEDk',
    near: 'سكان مدينة نصر ومصر الجديدة والحي العاشر' },
];

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const mapsUrl = (b) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('echarpe ' + b.areaEn)}&query_place_id=${b.placeId}`;
const reviewUrl = (b) => `https://search.google.com/local/writereview?placeid=${b.placeId}`;

const CSS = `
:root{--bg:#FDF3F7;--panel:#FFFFFF;--ink:#3A2530;--muted:#8E6E7D;--accent:#D65D8B;--accent-deep:#B34571;--line:#F3E0E9;--wa:#25D366;color-scheme:light}
*{margin:0;padding:0;box-sizing:border-box}
body{font-family:'Tajawal',system-ui,sans-serif;background:var(--bg);color:var(--ink);line-height:1.7}
.wrap{width:min(100%,600px);margin:0 auto;padding:28px 18px 48px}
header{text-align:center;margin-bottom:18px}
header img{width:150px}
h1{font-size:24px;font-weight:900;line-height:1.4;margin:14px 0 6px;text-wrap:balance}
h1 b{color:var(--accent-deep)}
.lead{color:var(--muted);font-weight:500;font-size:15px}
.card{background:var(--panel);border:1px solid var(--line);border-radius:18px;padding:18px;margin-top:16px}
.row{display:flex;gap:10px;align-items:flex-start;margin:6px 0;font-size:15px}
.row span:first-child{min-width:22px}
.btns{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:16px}
.btn{display:flex;align-items:center;justify-content:center;gap:8px;text-decoration:none;font-weight:800;font-size:15px;padding:13px;border-radius:14px;background:var(--bg);color:var(--accent-deep);border:1px solid var(--line)}
.btn.main{grid-column:1/-1;background:linear-gradient(135deg,var(--accent),var(--accent-deep));color:#fff;border:none;font-size:16.5px}
.btn.wa{background:var(--wa);color:#fff;border:none}
h2{font-size:17px;font-weight:900;color:var(--accent-deep);margin:28px 0 10px}
p{font-size:15px;margin:8px 0}
ul{padding-right:20px;font-size:15px}
details{background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:12px 14px;margin:8px 0}
summary{font-weight:800;cursor:pointer}
.others{display:flex;flex-wrap:wrap;gap:8px}
.others a{background:var(--panel);border:1px solid var(--line);border-radius:99px;padding:8px 14px;text-decoration:none;color:var(--ink);font-weight:700;font-size:14px}
footer{text-align:center;color:var(--muted);font-size:13px;margin-top:32px}
footer a{color:var(--accent-deep)}`;

const HEAD = (title, desc, url, ld) => `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${url}">
<meta property="og:type" content="website">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${SITE}/atelier/collection/hero-comfort.jpg">
<meta property="og:locale" content="ar_EG">
<link rel="icon" href="/loyalty/icon-192.png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Tajawal:wght@400;500;700;800;900&display=swap" rel="stylesheet">
<style>${CSS}</style>
<script type="application/ld+json">${JSON.stringify(ld)}</script>
</head>`;

const storeLd = (b) => ({
  '@type': 'ClothingStore',
  '@id': `${SITE}/branches/${b.slug}/#store`,
  name: `echarpe — إيشارب ${b.area}`,
  alternateName: [`إيشارب ${b.area}`, `echarpe ${b.areaEn}`],
  description: `محل طرح وحجاب في ${b.area}: طرح لينن وشيفون كويتي وخمارات.`,
  url: `${SITE}/branches/${b.slug}/`,
  image: `${SITE}/atelier/collection/hero-comfort.jpg`,
  logo: `${SITE}/logo.png`,
  telephone: PHONE_INTL,
  priceRange: '٤٩٠–٦٨٠ ج.م',
  currenciesAccepted: 'EGP',
  paymentAccepted: 'Cash, InstaPay',
  address: { '@type': 'PostalAddress', streetAddress: b.street, addressLocality: b.locality, addressRegion: 'Cairo Governorate', postalCode: b.postal, addressCountry: 'EG' },
  geo: { '@type': 'GeoCoordinates', latitude: b.lat, longitude: b.lng },
  hasMap: mapsUrl(b),
  openingHoursSpecification: [{ '@type': 'OpeningHoursSpecification', dayOfWeek: ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'], opens: HOURS.open, closes: HOURS.close }],
  areaServed: b.areaEn,
  parentOrganization: { '@id': `${SITE}/#store` },
  sameAs: ['https://www.facebook.com/echarpestore', 'https://www.instagram.com/echarpestore2'],
});

const faq = (b) => [
  [`فين أقرب محل طرح في ${b.area}؟`, `إيشارب ${b.area} في ${b.place}. افتحي «الاتجاهات» فوق وجوجل ماب هيوديكي لحد الفرع.`],
  [`مواعيد إيشارب ${b.area} إيه؟`, `${HOURS.ar}.`],
  [`عندكم طرح إيه؟`, `طرح كنار لينن كويتي (٦٨٠ ج.م) وشيفون كويتي ميسي (٤٩٠ ج.م) بألوان كتير، وكل الألوان والأسعار على الموقع.`],
  ['ينفع أطلب أونلاين؟', `أيوه. اطلبي من الموقع أو من تطبيق نادي العملاء، واستلمي من فرع ${b.area} أو يوصلك لحد البيت، والدفع وقت الاستلام.`],
];

function branchPage(b) {
  const url = `${SITE}/branches/${b.slug}/`;
  const title = `إيشارب ${b.area} — محل طرح وحجاب في ${b.area} | echarpe`;
  const desc = `محل طرح وحجاب في ${b.area}: إيشارب في ${b.place}. طرح لينن وشيفون كويتي وخمارات، مفتوح ${HOURS.ar}. اطلبي أونلاين واستلمي من الفرع.`;
  const qa = faq(b);
  const ld = { '@context': 'https://schema.org', '@graph': [
    storeLd(b),
    { '@type': 'FAQPage', mainEntity: qa.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) },
    { '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'echarpe', item: `${SITE}/` },
      { '@type': 'ListItem', position: 2, name: 'الفروع', item: `${SITE}/branches/` },
      { '@type': 'ListItem', position: 3, name: b.area, item: url } ] },
  ] };
  const others = BRANCHES.filter((o) => o !== b).map((o) => `<a href="/branches/${o.slug}/">إيشارب ${o.area}</a>`).join('');
  return `${HEAD(title, desc, url, ld)}
<body><main class="wrap">
<header>
  <a href="/"><img src="/logo.png" alt="echarpe إيشارب" width="150"></a>
  <h1>إيشارب <b>${b.area}</b> — طرح وحجاب</h1>
  <p class="lead">${esc(b.place)}</p>
</header>
<section class="card">
  <div class="row"><span>📍</span><span>${esc(b.place)}، ${b.area}</span></div>
  <div class="row"><span>🕙</span><span>${HOURS.ar}</span></div>
  <div class="row"><span>📞</span><span><a href="tel:${PHONE}" style="color:inherit">${PHONE}</a></span></div>
  <div class="btns">
    <a class="btn main" href="/atelier/?lang=ar&amp;src=branch-${b.slug}">🛍️ شوفي الطرح واطلبي أونلاين</a>
    <a class="btn" href="${mapsUrl(b)}" target="_blank" rel="noopener">🧭 الاتجاهات</a>
    <a class="btn wa" href="https://wa.me/${WA}" target="_blank" rel="noopener">واتساب</a>
    <a class="btn" href="tel:${PHONE}">📞 اتصلي بينا</a>
    <a class="btn" href="${reviewUrl(b)}" target="_blank" rel="noopener">⭐ قيّمينا على جوجل</a>
  </div>
</section>
<h2>طرح وحجاب في ${b.area}</h2>
<p>لو بتدوّري على محل طرح أو حجاب في ${b.area}، فرع إيشارب في ${esc(b.place)} قريب من ${b.near}.</p>
<ul>
  <li>طرح كنار لينن كويتي بحرف بلون مختلف.</li>
  <li>طرح شيفون كويتي ميسي سادة بألوان كتير.</li>
  <li>خمارات وإكسسوارات الحجاب.</li>
</ul>
<p>وتقدري تشوفي كل الألوان على الموقع وتطلبي، وتستلمي من الفرع أو يوصلك لحد البيت.</p>
<h2>أسئلة بتتسأل كتير</h2>
${qa.map(([q, a]) => `<details><summary>${q}</summary><p>${a}</p></details>`).join('\n')}
<h2>فروع إيشارب التانية</h2>
<div class="others">${others}<a href="/branches/">كل الفروع</a></div>
<footer><a href="/">echarpe.store</a> · <a href="/loyalty/">نادي العملاء</a> · <a href="/apply/">💼 وظائف</a></footer>
</main></body></html>
`;
}

function indexPage() {
  const url = `${SITE}/branches/`;
  const title = 'فروع إيشارب — محلات طرح وحجاب في مدينتي والرحاب ومدينة نصر | echarpe';
  const desc = 'فروع إيشارب لطرح والحجاب: مدينتي (EAST HUB)، الرحاب (مول ٢)، مدينة نصر (سيتي سنتر مكرم عبيد). العناوين والمواعيد والاتجاهات.';
  const ld = { '@context': 'https://schema.org', '@graph': BRANCHES.map(storeLd) };
  const cards = BRANCHES.map((b) => `<section class="card">
  <div class="row"><span>🏬</span><span><b>إيشارب ${b.area}</b></span></div>
  <div class="row"><span>📍</span><span>${esc(b.place)}</span></div>
  <div class="btns"><a class="btn" href="/branches/${b.slug}/">تفاصيل الفرع</a><a class="btn" href="${mapsUrl(b)}" target="_blank" rel="noopener">🧭 الاتجاهات</a></div>
</section>`).join('\n');
  return `${HEAD(title, desc, url, ld)}
<body><main class="wrap">
<header>
  <a href="/"><img src="/logo.png" alt="echarpe إيشارب" width="150"></a>
  <h1>فروع <b>إيشارب</b> — طرح وحجاب</h1>
  <p class="lead">${HOURS.ar}</p>
</header>
${cards}
<footer><a href="/atelier/?lang=ar">اطلبي أونلاين</a> · <a href="/loyalty/">نادي العملاء</a> · <a href="/apply/">💼 وظائف</a></footer>
</main></body></html>
`;
}

if (process.argv[1] && process.argv[1].endsWith('branch-pages.mjs')) {
  for (const b of BRANCHES) { mkdirSync(`branches/${b.slug}`, { recursive: true }); writeFileSync(`branches/${b.slug}/index.html`, branchPage(b)); }
  writeFileSync('branches/index.html', indexPage());
  console.log('branches:', BRANCHES.map((b) => b.slug).join(', '));
}
