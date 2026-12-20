// توقيع iOS على GitHub من غير جهاز آيفون مسجّل.
// Xcode التلقائي بيحتاج بروفايل Development، وده محتاج جهاز متسجّل — والفريق مالوش أجهزة.
// فبنعمل شهادة Apple Distribution مؤقتة + بروفايل App Store للتطبيق بالـ App Store Connect API،
// نوقّع بيهم يدوي، وفي الآخر نمسحهم (الشهادة المؤقتة مالهاش لازمة بعد الرفع).
//
//   node scripts/ios-signing.mjs setup <echarpe|glow>   → $RUNNER_TEMP/signing/{dist.p12, app.mobileprovision, signing.json}
//   node scripts/ios-signing.mjs cleanup                → يمسح البروفايل والشهادة اللي اتعملوا في setup
//
// env: ASC_KEY_ID · ASC_ISSUER_ID · ASC_KEY_PATH (ملف .p8) · RUNNER_TEMP · GITHUB_RUN_NUMBER
import { createSign, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const tmp = process.env.RUNNER_TEMP || '/tmp';
const dir = path.join(tmp, 'signing');
const stateFile = path.join(dir, 'signing.json');
const API = 'https://api.appstoreconnect.apple.com/v1';

function b64url(buf) { return Buffer.from(buf).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_'); }
function token() {
  const { ASC_KEY_ID: kid, ASC_ISSUER_ID: iss, ASC_KEY_PATH: keyPath } = process.env;
  if (!kid || !iss || !keyPath) throw Error('ASC_KEY_ID / ASC_ISSUER_ID / ASC_KEY_PATH missing');
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: 'ES256', kid, typ: 'JWT' }));
  const body = b64url(JSON.stringify({ iss, iat: now, exp: now + 15 * 60, aud: 'appstoreconnect-v1' }));
  const sig = createSign('SHA256').update(head + '.' + body).sign({ key: fs.readFileSync(keyPath), dsaEncoding: 'ieee-p1363' });
  return head + '.' + body + '.' + b64url(sig);
}
async function api(method, url, body) {
  const res = await fetch(url.startsWith('http') ? url : API + url, {
    method, headers: { Authorization: 'Bearer ' + token(), 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw Error(`${method} ${url} → ${res.status} ${text.slice(0, 600)}`);
  return text ? JSON.parse(text) : {};
}
const sh = (cmd, args, opts) => execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'inherit'], ...opts });

async function setup(app) {
  const apps = JSON.parse(fs.readFileSync(path.join(root, 'apps.config.json'), 'utf8'));
  const bundle = apps[app] && apps[app].appId;
  if (!bundle) throw Error('unknown app ' + app);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const state = { app, bundle };
  fs.writeFileSync(stateFile, JSON.stringify(state));

  // ١) مفتاح + طلب شهادة
  const key = path.join(dir, 'dist.key'), csr = path.join(dir, 'dist.csr');
  sh('openssl', ['genrsa', '-out', key, '2048']);
  sh('openssl', ['req', '-new', '-key', key, '-out', csr, '-subj', '/CN=store-apps CI/O=Ezisite/C=BR']);
  const csrContent = fs.readFileSync(csr, 'utf8');

  // ٢) شهادة Apple Distribution
  const cert = await api('POST', '/certificates', { data: { type: 'certificates', attributes: { certificateType: 'DISTRIBUTION', csrContent } } });
  state.certId = cert.data.id;
  fs.writeFileSync(stateFile, JSON.stringify(state));
  const der = path.join(dir, 'dist.cer'), pem = path.join(dir, 'dist.pem');
  fs.writeFileSync(der, Buffer.from(cert.data.attributes.certificateContent, 'base64'));
  sh('openssl', ['x509', '-inform', 'DER', '-in', der, '-out', pem]);
  const p12pass = randomBytes(12).toString('hex');
  const p12 = path.join(dir, 'dist.p12');
  // Keychain بتاع macOS بيرفض p12 بخوارزميات OpenSSL 3 الجديدة («MAC verification failed»)،
  // فبنصدّر بالخوارزميات القديمة صراحةً (SHA1 + 3DES) — ولو openssl بتاع Apple (LibreSSL) موجود نستخدمه.
  const ossl = fs.existsSync('/usr/bin/openssl') ? '/usr/bin/openssl' : 'openssl';
  const v3 = /^OpenSSL 3/.test(String(sh(ossl, ['version'])));
  sh(ossl, ['pkcs12', '-export', ...(v3 ? ['-legacy'] : []), '-keypbe', 'PBE-SHA1-3DES', '-certpbe', 'PBE-SHA1-3DES', '-macalg', 'sha1',
    '-inkey', key, '-in', pem, '-out', p12, '-passout', 'pass:' + p12pass, '-name', 'Apple Distribution']);
  // نتأكد إن الملف بيتقري بنفس الباسورد قبل ما نوصل للـ Keychain
  sh(ossl, ['pkcs12', ...(v3 ? ['-legacy'] : []), '-in', p12, '-noout', '-passin', 'pass:' + p12pass]);
  state.p12 = p12; state.p12pass = p12pass;

  // ٣) بروفايل App Store للتطبيق
  const ids = await api('GET', '/bundleIds?filter[identifier]=' + encodeURIComponent(bundle) + '&limit=20');
  const bid = (ids.data || []).find((d) => d.attributes.identifier === bundle);
  if (!bid) throw Error('Bundle ID not registered: ' + bundle);
  const name = `ci ${app} ${process.env.GITHUB_RUN_NUMBER || Date.now()}`;
  const prof = await api('POST', '/profiles', { data: { type: 'profiles', attributes: { name, profileType: 'IOS_APP_STORE' },
    relationships: { bundleId: { data: { type: 'bundleIds', id: bid.id } }, certificates: { data: [{ type: 'certificates', id: state.certId }] } } } });
  state.profileId = prof.data.id; state.profileName = name; state.profileUuid = prof.data.attributes.uuid;
  const mp = path.join(dir, 'app.mobileprovision');
  fs.writeFileSync(mp, Buffer.from(prof.data.attributes.profileContent, 'base64'));
  state.profile = mp;
  fs.writeFileSync(stateFile, JSON.stringify(state));
  fs.rmSync(key); // المفتاح جوّه الـ p12 خلاص
  console.log(`signing ready: ${bundle} · profile "${name}" (${state.profileUuid})`);
}

async function cleanup() {
  if (!fs.existsSync(stateFile)) return console.log('nothing to clean');
  const s = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  for (const [what, id] of [['profiles', s.profileId], ['certificates', s.certId]]) {
    if (!id) continue;
    try { await api('DELETE', `/${what}/${id}`); console.log('deleted', what, id); }
    catch (e) { console.log('cleanup', what, e.message); }
  }
  fs.rmSync(dir, { recursive: true, force: true });
}

const [cmd, arg] = process.argv.slice(2);
(cmd === 'setup' ? setup(arg) : cmd === 'cleanup' ? cleanup() : Promise.reject(Error('usage: setup <app> | cleanup')))
  .catch((e) => { console.error('::error::' + e.message.replace(/\n/g, ' ')); process.exit(1); });
