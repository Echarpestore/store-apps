// iOS readiness checks that run on Linux (no Xcode needed).
// Run after: node scripts/sync-web.mjs && node scripts/build.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => fs.readFileSync(root + p, 'utf8');
const apps = JSON.parse(read('apps.config.json'));
const plistValue = (xml, key) => xml.match(new RegExp(`<key>${key}</key>\\s*<(string|true|false)\\s*/?>([^<]*)`))?.slice(1);

for (const [id, config] of Object.entries(apps)) {
  const ios = `apps/${id}/ios/App/`;

  test(`${id}: bundle id, iPhone only, iOS 15`, () => {
    const pbx = read(ios + 'App.xcodeproj/project.pbxproj');
    const ids = [...pbx.matchAll(/PRODUCT_BUNDLE_IDENTIFIER = ([^;]+);/g)].map((m) => m[1]);
    assert.ok(ids.length >= 2 && ids.every((v) => v === config.appId), ids.join(','));
    assert.ok(!/TARGETED_DEVICE_FAMILY = "?1,2/.test(pbx), 'iPad would need iPad screenshots');
    assert.match(pbx, /IPHONEOS_DEPLOYMENT_TARGET = 15\.0;/);
    assert.match(pbx, /APS_ENVIRONMENT = production;/);
    assert.match(pbx, /PrivacyInfo\.xcprivacy in Resources/);
  });

  test(`${id}: Info.plist has the review-sensitive keys`, () => {
    const info = read(ios + 'App/Info.plist');
    for (const key of ['NSCameraUsageDescription', 'NSPhotoLibraryUsageDescription', 'NSPhotoLibraryAddUsageDescription']) {
      const v = plistValue(info, key);
      assert.ok(v && v[1].trim().length > 20, `${key} needs a clear Arabic reason`);
    }
    assert.match(info, /<key>ITSAppUsesNonExemptEncryption<\/key>\s*<false\/>/);
    assert.match(info, /<string>remote-notification<\/string>/);
    assert.equal(plistValue(info, 'CFBundleDisplayName')[1], config.name);
  });

  test(`${id}: privacy manifest declares collected data, no tracking`, () => {
    const p = read(ios + 'App/PrivacyInfo.xcprivacy');
    assert.match(p, /<key>NSPrivacyTracking<\/key>\s*<false\/>/);
    assert.match(p, /<key>NSPrivacyTrackingDomains<\/key>\s*<array\/>/);
    for (const t of ['Name', 'PhoneNumber', 'PurchaseHistory', 'DeviceID', 'PhotosorVideos', 'CustomerSupport'])
      assert.match(p, new RegExp(`NSPrivacyCollectedDataType${t}<`), t);
    assert.ok(!/NSPrivacyCollectedDataTypeTracking<\/key>\s*<true/.test(p));
  });

  test(`${id}: 1024 app icon without alpha`, () => {
    const dir = root + ios + 'App/Assets.xcassets/AppIcon.appiconset/';
    const png = fs.readdirSync(dir).find((f) => f.endsWith('.png'));
    const b = fs.readFileSync(dir + png);
    assert.equal(b.readUInt32BE(16), 1024);
    assert.equal(b.readUInt32BE(20), 1024);
    assert.equal(b[25], 2, 'colour type must be RGB (no alpha) for the App Store');
  });

  test(`${id}: built bundle has every page the app opens`, () => {
    const www = `apps/${id}/www/`;
    assert.ok(fs.existsSync(root + www + 'logo.png'));
    const html = read(www + config.webPath + '/index.html');
    assert.match(html, /window\.EcharpeNative\?\.active/);
    assert.ok(!html.includes('gstatic.com/firebasejs'), 'Firebase must load from vendor/');
    for (const m of html.matchAll(/["'](\.\.\/(?:pos|tryon|atelier)\/[A-Za-z0-9_./-]+?\.(?:js|html))(?:\?[^"']*)?["']/g)) {
      assert.ok(fs.existsSync(root + www + config.webPath + '/' + m[1]), `missing ${m[1]}`);
    }
    if (html.includes('../atelier/?embed=1')) {
      const atelier = read(www + 'atelier/index.html');
      assert.ok(!atelier.includes('gstatic.com/firebasejs'));
      for (const m of atelier.matchAll(/src="\.\/([a-z0-9-]+\.js)/g)) assert.ok(fs.existsSync(root + www + 'atelier/' + m[1]), m[1]);
      assert.ok(fs.existsSync(root + www + 'tryon/photo-core.js'));
    }
  });
}
