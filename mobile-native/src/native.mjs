import { Capacitor, registerPlugin } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { AppLauncher } from '@capacitor/app-launcher';
import { Share } from '@capacitor/share';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Keyboard } from '@capacitor/keyboard';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { SplashScreen } from '@capacitor/splash-screen';
import { StatusBar, Style } from '@capacitor/status-bar';
import { FirebaseMessaging } from '@capacitor-firebase/messaging';
import { createPushSession } from './push-session.mjs';
import { appRoute, externalUrl } from './policy.mjs';
import { createAIConsent } from './consent.mjs';

if (Capacitor.isNativePlatform()) {
  const DevicePrivacy = registerPlugin('DevicePrivacy');
  const config = window.ECHARPE_MOBILE_CONFIG;
  const aiConsent = createAIConsent(document);
  document.documentElement.classList.add('native-app');
  // تجربة الطرحة رجعت على آيفون بعد حمايات Guideline 1.2: موافقة على الشروط، فلتر محتوى على السيرفر،
  // زرار «إبلاغ» تحت كل نتيجة، وواتساب للشكاوى. لو احتجنا نقفلها تاني: noTryOn: true في إعداد البراند.
  const noTryOn = config.noTryOn === true;
  const TRYON_SEL = '.sc-try, .pd-try, .m-try, .oc-try, .atl-banner, #stvA .try';
  if (noTryOn) {
    document.documentElement.classList.add('native-ios', 'no-tryon');
    document.addEventListener('click', (event) => {
      if (event.target?.closest?.(TRYON_SEL)) { event.preventDefault(); event.stopImmediatePropagation(); }
    }, true);
    // أي طريق تاني بيفتح التجربة (ستوري، فيديو، لينك) يبقى من غير أثر.
    const disableTryOn = () => { window.tryonOverlayOpen = () => {}; window.atelierOpen = () => {}; };
    document.addEventListener('DOMContentLoaded', disableTryOn, { once: true });
    window.addEventListener('load', disableTryOn, { once: true });
  }
  const phone = () => String(window.currentCustomer?.phone || '');
  const tell = (message, error = false) => window.showToast?.(message, error);
  const key = `native_fcm_binding_${config.brand}_v1`;
  const readBinding = () => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
  const push = createPushSession({
    load: readBinding,
    save: (v) => v ? localStorage.setItem(key, JSON.stringify(v)) : localStorage.removeItem(key),
    currentPhone: phone,
    permission: async () => (await FirebaseMessaging.checkPermissions()).receive,
    requestPermission: async () => (await FirebaseMessaging.requestPermissions()).receive,
    getToken: async () => (await FirebaseMessaging.getToken()).token,
    // Android messaging 8.5.2 resolves deleteToken before Firebase's Task finishes.
    // Our small native plugin awaits it, so a new login cannot race token deletion.
    deleteToken: () => Capacitor.getPlatform() === 'android' ? DevicePrivacy.revokePush() : FirebaseMessaging.deleteToken(),
    clearDelivered: () => FirebaseMessaging.removeAllDeliveredNotifications(),
    add: (customer, token) => window.db.collection(window.COL_CUSTOMERS).doc(customer).set({
      [`fcmTokens_${config.brand}`]: window.firebase.firestore.FieldValue.arrayUnion(token),
      fcmTokenAt: Date.now()
    }, { merge: true }),
    remove: (customer, token) => window.db.collection(window.COL_CUSTOMERS).doc(customer).update({
      [`fcmTokens_${config.brand}`]: window.firebase.firestore.FieldValue.arrayRemove(token)
    }).catch((e) => { if (e.code !== 'not-found') throw e; })
  });
  let pushTimer;
  async function registerPush(manual = false, prompt = true) {
    const customer = phone();
    if (!customer) return;
    try {
      const result = await push.register(customer, { prompt });
      window._pushSay?.(`native-${result}`, result === 'registered' ? 'الإشعارات جاهزة' : 'راجعي إذن الإشعارات');
      if (manual) tell(result === 'registered' ? 'الإشعارات جاهزة ✅' : 'اسمحي بالإشعارات من إعدادات الجهاز');
    } catch {
      window._pushSay?.('native-unavailable', 'تعذّر تفعيل الإشعارات الآن');
      if (manual) tell('تعذّر تفعيل الإشعارات الآن — جرّبي تاني', true);
    }
  }
  function navigate(value) {
    const route = appRoute(value, config, location.href);
    if (!route) return false;
    location.assign(route);
    return true;
  }
  async function openExternal(value) {
    const target = externalUrl(value);
    if (!target) return false;
    try {
      if (target.kind === 'system') await AppLauncher.openUrl({ url: target.url });
      else if (new URL(target.url).hostname === 'wa.me') await AppLauncher.openUrl({ url: target.url });
      else await Browser.open({ url: target.url, presentationStyle: 'popover' });
      return true;
    } catch {
      tell('تعذّر فتح الرابط — جرّبي تاني', true);
      return false;
    }
  }
  let sharing = false;
  async function shareImage(source) {
    if (sharing) return;
    const url = new URL(source, location.href);
    if (!['data:', 'blob:', 'https:'].includes(url.protocol)) throw new Error('invalid-image');
    if (url.protocol === 'data:' && !/^data:image\/(jpeg|png|webp);base64,/.test(source)) throw new Error('invalid-image');
    sharing = true;
    try {
      const response = await fetch(url.href);
      if (!response.ok) throw new Error('image-unavailable');
      const blob = await response.blob();
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(blob.type) || blob.size > 20 * 1024 * 1024) throw new Error('invalid-image');
      const data = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1]);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
      const extension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[blob.type];
      const result = await Filesystem.writeFile({
        path: `shared-images/tryon-${Date.now()}.${extension}`, data, directory: Directory.Cache, recursive: true
      });
      await Share.share({ title: config.name, files: [result.uri], dialogTitle: 'مشاركة أو حفظ الصورة' });
    } finally { sharing = false; }
  }
  window.EcharpeNative = {
    active: true,
    initPush() { clearTimeout(pushTimer); pushTimer = setTimeout(() => registerPush(), 4000); },
    logout() {
      clearTimeout(pushTimer);
      aiConsent.reset();
      window.tryonOverlayClose?.();
      for (const storage of [localStorage, sessionStorage]) {
        for (const storedKey of Object.keys(storage)) if (storedKey.startsWith('echarpe_tryon_')) storage.removeItem(storedKey);
      }
      // Closing the iframe releases its IndexedDB connections before deletion.
      window.indexedDB?.deleteDatabase('echarpe_tryon_cache_v1');
      void Filesystem.rmdir({ path: 'shared-images', directory: Directory.Cache, recursive: true }).catch(() => {});
      // Invalidate immediately; do not make logout depend on a network request.
      push.logout().catch(() => { window._pushSay?.('native-cleanup-pending', 'سيتم تحديث تسجيل الجهاز عند الاتصال'); });
    },
    haptic(kind) { void Haptics.impact({ style: kind === 'medium' ? ImpactStyle.Medium : ImpactStyle.Light }).catch(() => {}); },
    noTryOn, shareImage, openExternal, requestAIConsent: () => noTryOn ? Promise.resolve(false) : aiConsent.request(),
    accountTools() {
      const host = document.getElementById('tab-account');
      if (!host || host.querySelector('.native-account-tools')) return;
      const section = document.createElement('div');
      section.className = 'native-account-tools';
      function button(label, run) {
        const item = document.createElement('button');
        item.type = 'button'; item.className = 'btn-outline'; item.textContent = label;
        item.addEventListener('click', run); section.append(item);
      }
      button('إعداد الإشعارات', () => registerPush(true));
      if (!noTryOn) button('إلغاء موافقة إرسال صور التجربة', () => { aiConsent.reset(); tell('ستُطلب موافقتك قبل إرسال صور جديدة'); });
      button('الشكاوى والإبلاغ (واتساب)', () => openExternal('https://wa.me/201148664485'));
      button('شروط الاستخدام', () => openExternal('https://www.echarpe.store/legal/terms.html' + (config.brand === 'glow' ? '?b=glow' : '')));
      if (config.privacyUrl) button('سياسة الخصوصية', () => openExternal(config.privacyUrl));
      host.append(section);
    }
  };
  window.open = (value) => { if (!navigate(String(value))) void openExternal(String(value)); return null; };
  document.addEventListener('click', (event) => {
    const anchor = event.target.closest?.('a[href]');
    if (!anchor || anchor.download) return;
    const url = new URL(anchor.href, location.href);
    if (url.origin === location.origin) return;
    event.preventDefault();
    void openExternal(url.href);
  }, true);
  const listen = (promise) => promise.catch(() => {});
  listen(FirebaseMessaging.addListener('tokenReceived', () => registerPush(false, false)));
  listen(FirebaseMessaging.addListener('notificationActionPerformed', (event) => {
    const data = event.notification?.data || {};
    if (data.url) navigate(data.url);
  }));
  listen(App.addListener('appUrlOpen', (event) => navigate(event.url)));
  listen(App.addListener('appStateChange', ({ isActive }) => {
    if (isActive && phone()) void registerPush(false, false);
  }));
  let consumeOverlayPop = false;
  window.addEventListener('popstate', event => {
    if (consumeOverlayPop) { consumeOverlayPop = false; event.stopImmediatePropagation(); }
  }, true);
  listen(App.addListener('backButton', ({ canGoBack }) => {
    if (aiConsent.close()) return;
    const input = document.activeElement;
    if (input && /^(INPUT|TEXTAREA|SELECT)$/.test(input.tagName)) {
      input.blur(); void Keyboard.hide().catch(() => {}); return;
    }
    // Glow only pushes history for chat; several other overlays have no history.
    // Close the visible top layer before considering WebView navigation/minimize.
    const layers = [
      ['imgZoomWrap', 'on', 'chatImgZoomClose', 'zoom'],
      ['tryonOverlay', null, 'tryonOverlayClose', 'tryon'],
      ['invOverlay', 'on', 'closeInvoiceDetail', 'invoice'],
      ['crOverlay', 'on', 'closeSheet', 'sheet'],
      ['shopDetail', 'on', 'shopCloseItem', 'product'],
      ['tab-shop', 'shop-overlay', 'closeQuickCheckout', 'checkout'],
      ['chatWrap', 'on', 'closeChat', 'chat']
    ];
    for (const [id, cls, close, kind] of layers) {
      const element = document.getElementById(id);
      const visible = element && (cls ? element.classList.contains(cls) : getComputedStyle(element).display !== 'none');
      if (!visible || typeof window[close] !== 'function') continue;
      window[close](true);
      const state = history.state || {};
      if (canGoBack && (state.echarpeNavV41 === kind || (kind === 'chat' && state.chat))) {
        consumeOverlayPop = true; history.back();
      }
      return;
    }
    if (canGoBack) history.back();
    else if (document.getElementById('screen-app')?.classList.contains('on') && getComputedStyle(document.getElementById('tab-card')).display === 'none') window.switchTab?.('card', true);
    else void App.minimizeApp().catch(() => {});
  }));
  listen(App.getLaunchUrl().then((result) => { if (result?.url) navigate(result.url); }));
  function ready() {
    void StatusBar.setStyle({ style: Style.Light }).catch(() => {});
    void SplashScreen.hide().catch(() => {});
    // Clear only this adapter's temporary images from previous sessions.
    void Filesystem.rmdir({ path: 'shared-images', directory: Directory.Cache, recursive: true }).catch(() => {});
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready, { once: true });
  else ready();
}
