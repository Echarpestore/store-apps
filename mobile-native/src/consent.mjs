// Consent is remembered on this device (a single yes/no flag, no image/token/phone) until the customer revokes it or logs out.
// v2: موافقة على شروط الاستخدام كمان (أبل — Guideline 1.2) — كل العميلات بيوافقوا من جديد مرة واحدة.
const KEY = 'native_ai_consent_v2';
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
        backdrop.innerHTML = '<section role="dialog" aria-modal="true" aria-labelledby="native-ai-title" dir="rtl"><h2 id="native-ai-title">تجربة الطرحة بالذكاء الاصطناعي</h2>'
          + '<p>لإنشاء التجربة، سنرسل صورتك وصورة المنتج إلى خدمة Google Gemini عبر خوادمنا. النتيجة بتظهر ليكِ إنتِ بس، ومابنخزّنش الصور عندنا.</p>'
          + '<ul class="native-consent-rules"><li>ممنوع رفع صور غير لائقة أو مسيئة أو لشخص تاني من غير إذنه — مفيش تسامح مع أي مخالفة.</li><li>الصور بتعدّي على فلتر محتوى، وتحت كل نتيجة زرار «إبلاغ».</li><li>للشكاوى: واتساب 01148664485</li></ul>'
          + '<label class="native-consent-check"><input type="checkbox" data-agree> أوافق على <a href="https://www.echarpe.store/legal/terms.html" data-terms>شروط الاستخدام</a></label>'
          + '<button type="button" data-accept disabled>أوافق وأرسل الصور</button><button type="button" data-cancel>إلغاء</button></section>';
        const agree = backdrop.querySelector('[data-agree]');
        agree.addEventListener('change', () => { backdrop.querySelector('[data-accept]').disabled = !agree.checked; });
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
          if (event.key === 'Tab') { const order = [agree, yes, no].filter(el => !el.disabled); const i = order.indexOf(document.activeElement); event.preventDefault(); order[(i + (event.shiftKey ? order.length - 1 : 1)) % order.length].focus(); }
        });
        document.body.append(backdrop); no.focus();
      });
      return pending;
    },
    reset() { allowed = false; save(false); if (cancel) cancel(); },
    close() { if (cancel) { cancel(); return true; } return false; }
  };
}
