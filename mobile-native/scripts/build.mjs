import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';
export const root = fileURLToPath(new URL('..', import.meta.url));
process.chdir(root);
const apps = JSON.parse(await fs.readFile('apps.config.json', 'utf8'));
const manifest = JSON.parse(await fs.readFile('source-manifest.json', 'utf8'));
for (const [name, hash] of Object.entries(manifest.files)) {
  const data = await fs.readFile(path.join('source-web', name));
  if (createHash('sha256').update(data).digest('hex') !== hash) throw Error(`Source changed: ${name}. Import a reviewed baseline and regenerate its manifest.`);
}
function once(source, from, to, name) {
  if (source.split(from).length !== 2) throw Error(`Expected exactly one ${name}; review source update before building.`);
  return source.replace(from, to);
}
await fs.mkdir('build', { recursive: true });
await build({ entryPoints: ['src/native.mjs'], bundle: true, format: 'iife', target: ['safari15', 'chrome91'], minify: true, outfile: 'build/native.js', legalComments: 'eof' });
const report = {};
for (const [id, config] of Object.entries(apps)) {
  const app = path.join('apps', id);
  const dest = path.join(app, 'www');
  await fs.rm(dest, { recursive: true, force: true });
  await fs.mkdir(dest, { recursive: true });
  for (const dir of [config.webPath, 'pos', 'tryon', ...(config.webPath === 'loyalty' ? ['atelier'] : [])]) await fs.cp(path.join('source-web', dir), path.join(dest, dir), { recursive: true });
  // Shared brand logo used by atelier pages as ../logo.png.
  await fs.copyFile(path.join('source-web', 'logo.png'), path.join(dest, 'logo.png'));
  await fs.cp('vendor', path.join(dest, 'vendor'), { recursive: true });
  await fs.mkdir(path.join(dest, 'native'), { recursive: true });
  for (const [from, name] of [['build/native.js', 'native.js'], ['src/native.css', 'native.css'], ['src/photo-native.js', 'photo-native.js']]) await fs.copyFile(from, path.join(dest, 'native', name));
  const original = await fs.readFile(path.join(dest, config.webPath, 'index.html'), 'utf8');
  let html = original;
  html = once(html, 'function initPushForCustomer(){', 'function initPushForCustomer(){\n  if(window.EcharpeNative?.active) return window.EcharpeNative.initPush();', 'push hook');
  html = once(html, 'function pushSupported(){', 'function pushSupported(){\n  if(window.EcharpeNative?.active) return true;', 'push support');
  html = once(html, "if(!silent && !confirm(i18nT('تسجيل الخروج من حسابك؟'))) return;", "if(!silent && !confirm(i18nT('تسجيل الخروج من حسابك؟'))) return;\n  window.EcharpeNative?.logout();", 'logout hook');
  html = once(html, 'function isStandalone(){ return ', 'function isStandalone(){ return !!window.EcharpeNative?.active || ', 'installation hook');
  html = once(html, "if ('serviceWorker' in navigator) {", "if (!window.EcharpeNative?.active && 'serviceWorker' in navigator) {", 'service worker hook');
  html = html.replace('maximum-scale=1.0, user-scalable=no, ', '');
  const inject = `<script>window.ECHARPE_MOBILE_CONFIG=${JSON.stringify(config).replaceAll('<', '\\u003c')};</script><script src="../native/native.js"></script><link rel="stylesheet" href="../native/native.css">`;
  html = once(html, '<head>', '<head>\n' + inject, 'mobile adapter');
  html = once(html, '</body>', `<script>if(window.EcharpeNative?.active){const original=window.renderAccount;window.renderAccount=function(){const result=original.apply(this,arguments);window.EcharpeNative.accountTools();return result;};}</script>\n</body>`, 'account tools');
  await fs.writeFile(path.join(dest, config.webPath, 'index.html'), html);
  // Every packaged HTML loads exactly the existing Firebase 10.12.2 runtime locally.
  for (const rel of [...Object.keys(manifest.files).filter(n => n.startsWith(config.webPath + '/') && n.endsWith('.html')), ...Object.keys(manifest.files).filter(n => n.startsWith('tryon/') && n.endsWith('.html')), ...(config.webPath === 'loyalty' ? ['atelier/index.html'] : [])]) {
    const file = path.join(dest, rel);
    let value = await fs.readFile(file, 'utf8');
    value = value.replaceAll('https://www.gstatic.com/firebasejs/10.12.2/', '../vendor/firebase/');
    value = value.replace(/<link[^>]+href="https:\/\/fonts\.googleapis\.com\/css2\?family=(Cairo|Tajawal)[^"]*"[^>]*>/g, (_, family) => `<link rel="stylesheet" href="../vendor/fonts/${family.toLowerCase()}.css">`);
    if (rel.startsWith('tryon/')) {
      value = value.replace('</head>', '<script src="../native/photo-native.js"></script></head>');
      if (rel === 'tryon/photo.html') {
        // Inherited broken route: the "live beta" button pointed at tryon/index.html, which is a loyalty page, not a camera screen.
        value = once(value, '<button class="btn ghost" id="liveBtn">', '<button class="btn ghost" id="liveBtn" hidden style="display:none">', 'live beta button hidden');
        value = once(value, '  function callHijabTryOn(extra){', `  function callHijabTryOn(extra){
    var native; try { native = window.parent.EcharpeNative || window.EcharpeNative; } catch (e) {}
    if(native && native.active) return native.requestAIConsent().then(function(allowed){
      if(!allowed) throw 'تم إلغاء إرسال الصور. يمكنك المحاولة مرة أخرى عندما ترغبين.';
      return callHijabTryOnApproved(extra);
    });
    return callHijabTryOnApproved(extra);
  }
  function callHijabTryOnApproved(extra){`, 'AI consent boundary');
      }
      // Legacy tryon/index.html refers to local PWA files which the baseline lacks.
      if (rel === 'tryon/index.html') {
        value = value.replaceAll('href="manifest.json"', `href="../${config.webPath}/manifest.json"`).replaceAll('href="icon-192.png"', `href="../${config.webPath}/icon-192.png"`);
        value = value.replace("if ('serviceWorker' in navigator) {", 'if (false) {');
      }
    }
    await fs.writeFile(file, value);
  }
  await fs.writeFile(path.join(dest, 'index.html'), `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${config.name}</title></head><body><script>location.replace('./${config.webPath}/index.html'+location.search+location.hash);</script></body></html>`);
  const cap = { appId: config.appId, appName: config.name, webDir: 'www', backgroundColor: config.background,
    loggingBehavior: 'debug', server: { androidScheme: 'https', iosScheme: 'capacitor', hostname: 'localhost', cleartext: false },
    android: { allowMixedContent: false, webContentsDebuggingEnabled: false },
    ios: { contentInset: 'never', preferredContentMode: 'mobile', webContentsDebuggingEnabled: false },
    plugins: { SystemBars: { insetsHandling: 'native', initialViewportFitValueHint: 'cover' }, SplashScreen: { launchShowDuration: 400, launchAutoHide: true, backgroundColor: config.background, showSpinner: false }, Keyboard: { resize: 'native' }, FirebaseMessaging: { presentationOptions: ['badge', 'sound', 'alert'] } }
  };
  await fs.writeFile(path.join(app, 'capacitor.config.json'), JSON.stringify(cap, null, 2) + '\n');
  report[id] = { appId: config.appId, source: config.webPath, nativeRuntime: 'Capacitor 8.5.2', firebaseWeb: '10.12.2', originalSourceHash: manifest.files[config.webPath + '/index.html'] };
}
await fs.writeFile('build/report.json', JSON.stringify(report, null, 2) + '\n');
console.log('Built ECHARPE and Glow from verified immutable customer sources. No server or website files modified.');
