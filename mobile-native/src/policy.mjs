// Pure URL policy. Untrusted push payloads never select an arbitrary WebView URL.
const queryKeys = new Set(['go', 'inv', 'rate', 'p', 'product', 'addcart', 'src', 'source', 'utm_source']);
export function appRoute(value, config, origin) {
  if (typeof value !== 'string' || value.length > 2048) return null;
  let url, base;
  try { base = new URL(origin); url = new URL(value, `${base.protocol}//${base.host}/${config.webPath}/`); } catch { return null; }
  if (url.username || url.password) return null;
  const local = url.protocol === base.protocol && url.host === base.host;
  if (!local && (url.protocol !== 'https:' || url.port || !config.linkHosts.includes(url.hostname))) return null;
  if (![ `/${config.webPath}`, `/${config.webPath}/`, `/${config.webPath}/index.html` ].includes(url.pathname)) return null;
  const params = new URLSearchParams();
  for (const [key, val] of url.searchParams) {
    if (queryKeys.has(key) && val.length <= 160 && !/[\u0000-\u001f]/.test(val)) params.set(key, val);
  }
  return `/${config.webPath}/index.html${params.size ? '?' + params : ''}`;
}
export function externalUrl(value) {
  let url;
  try { url = new URL(value); } catch { return null; }
  if (url.username || url.password) return null;
  if (url.protocol === 'https:') return { url: url.href, kind: 'browser' };
  try {
    if (['tel:', 'mailto:'].includes(url.protocol) && !/[\r\n]/.test(decodeURI(url.href))) return { url: url.href, kind: 'system' };
  } catch { return null; }
  return null;
}
