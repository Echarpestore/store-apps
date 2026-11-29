// Consent is remembered on this device (a single yes/no flag, no image/token/phone) until the customer revokes it or logs out.
const KEY = 'native_ai_consent_v1';
const load = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };
const save = v => { try { v ? localStorage.setItem(KEY, '1') : localStorage.removeItem(KEY); } catch {} };
export function createAIConsent(document) {
  let allowed = load(), pending = null, cancel = null;
  return {
    request() {
      if (allowed) return Promise.resolve(true);
      if (pending) return pending;
      pending = new Promise(resolve => {
        const previous = document.activeElement;
        const backdrop = document.createElement('div');
        backdrop.className = 'native-consent-backdrop';
        backdrop.innerHTML = '<section role="dialog" aria-modal="true" aria-labelledby="native-ai-title" dir="rtl"><h2 id="native-ai-title">تجربة الطرحة بالذكاء الاصطناعي</h2><p>لإنشاء التجربة، سنرسل صورتك وصورة المنتج إلى خدمة Google Gemini عبر خوادمنا. يمكنك رفض المشاركة والاستمرار في استخدام المتجر.</p><button type="button" data-accept>أوافق على إرسال الصور</button><button type="button" data-cancel>إلغاء</button></section>';
        const yes = backdrop.querySelector('[data-accept]'), no = backdrop.querySelector('[data-cancel]');
        const finish = answer => {
          allowed = answer; save(answer); backdrop.remove(); pending = null; cancel = null;
          previous?.focus?.(); resolve(answer);
        };
        cancel = () => finish(false);
        yes.addEventListener('click', () => finish(true));
        no.addEventListener('click', cancel);
        backdrop.addEventListener('keydown', event => {
          if (event.key === 'Escape') { event.preventDefault(); finish(false); }
          if (event.key === 'Tab') { event.preventDefault(); (document.activeElement === yes ? no : yes).focus(); }
        });
        document.body.append(backdrop); no.focus();
      });
      return pending;
    },
    reset() { allowed = false; save(false); if (cancel) cancel(); },
    close() { if (cancel) { cancel(); return true; } return false; }
  };
}
