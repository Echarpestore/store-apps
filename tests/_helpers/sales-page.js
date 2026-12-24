// 🧪 هارنس برنامج المبيعات: بيفتح sales/index.html الحقيقي في Chromium مع Firebase وهمي في الذاكرة.
// const pg = await open({ data:{ sales_employees:[{id:'e1',name:'سارة',branch:'echarpe El Rehab'}] }, branch:'echarpe El Rehab', admin:true });
// pg.p (صفحة Playwright) · pg.writes() · pg.errs · pg.close()
'use strict';
const fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const ROOT = path.join(__dirname, '..', '..');
const NOW = Date.UTC(2026, 9, 10, 14, 0, 0);   // 2026-10-10 16:00 القاهرة (نفس office2-page)

const APP_STUB = `export function initializeApp(){ return { name:'stub' }; }`;
const AUTH_STUB = `
const user = { uid:'stub-user', email:'branch@test.local', isAnonymous:false };
export function getAuth(){ return { currentUser:user }; }
export function onAuthStateChanged(auth, cb){ setTimeout(()=> cb(user), 0); return ()=>{}; }
export async function signInWithEmailAndPassword(){ return { user }; }
export async function setPersistence(){ }
export const browserLocalPersistence = {};`;
const FS_STUB = `
const DB = window.__FS = window.__FS || { data:{}, writes:[], subs:[] };
let seq = 0;
function col(name){ return DB.data[name] = DB.data[name] || {}; }
function clone(x){ return x === undefined ? undefined : JSON.parse(JSON.stringify(x)); }
class TS { constructor(ms){ this.ms = ms; this.seconds = Math.floor(ms/1000); this.nanoseconds = 0; } toMillis(){ return this.ms; } toDate(){ return new Date(this.ms); } }
export const Timestamp = { now: ()=> new TS(Date.now()), fromMillis: (ms)=> new TS(ms), fromDate: (d)=> new TS(d.getTime()) };
const INC = Symbol('inc'), SRV = Symbol('srv');
export function increment(n){ return { [INC]: n }; }
export function serverTimestamp(){ return { [SRV]: 1 }; }
function resolve(cur, patch){ const out = Object.assign({}, cur || {}); Object.keys(patch || {}).forEach(k=>{ const v = patch[k];
  if(v && typeof v === 'object' && v[INC] !== undefined) out[k] = (Number(out[k]) || 0) + v[INC];
  else if(v && typeof v === 'object' && v[SRV]) out[k] = new TS(Date.now()); else out[k] = v; }); return out; }
export function getFirestore(){ return { stub:true }; }
export async function enableIndexedDbPersistence(){ }
export function collection(db, ...path){ return { kind:'col', name: path.join('/'), filters:[] }; }
export function doc(a, b, c){ if(a && a.kind === 'col'){ return { kind:'doc', col:a.name, id: b || ('auto' + (++seq)) }; } return { kind:'doc', col:b, id: c || ('auto' + (++seq)) }; }
export function where(f, op, v){ return { t:'where', f, op, v }; }
export function orderBy(f, dir){ return { t:'orderBy', f, dir }; }
export function limit(n){ return { t:'limit', n }; }
export function query(ref, ...cs){ return { kind:'col', name:ref.name, filters:(ref.filters || []).concat(cs) }; }
function val(v){ return v && typeof v.toMillis === 'function' ? v.toMillis() : v; }
function match(d, f){ const a = val(d[f.f]), b = val(f.v);
  switch(f.op){ case '==': return a === b; case '!=': return a !== b; case '>=': return a >= b; case '>': return a > b; case '<=': return a <= b; case '<': return a < b;
    case 'in': return (f.v || []).includes(a); case 'array-contains': return Array.isArray(a) && a.includes(b); default: return true; } }
function dsnap(c, id){ const d = col(c)[id]; return { id, ref:{ kind:'doc', col:c, id }, exists: ()=> d !== undefined, data: ()=> d === undefined ? undefined : Object.assign({}, d), get: (k)=> d ? d[k] : undefined,
  metadata:{ fromCache:false, hasPendingWrites:false } }; }
function qsnap(ref){ let ids = Object.keys(col(ref.name));
  (ref.filters || []).filter(f=> f.t === 'where').forEach(f=>{ ids = ids.filter(id=> match(col(ref.name)[id], f)); });
  const ob = (ref.filters || []).filter(f=> f.t === 'orderBy')[0];
  if(ob) ids.sort((x, y)=>{ const a = val(col(ref.name)[x][ob.f]), b = val(col(ref.name)[y][ob.f]); return (a > b ? 1 : a < b ? -1 : 0) * (ob.dir === 'desc' ? -1 : 1); });
  const lim = (ref.filters || []).filter(f=> f.t === 'limit')[0]; if(lim) ids = ids.slice(0, lim.n);
  const docs = ids.map(id=> dsnap(ref.name, id));
  return { docs, size: docs.length, empty: !docs.length, forEach: (fn)=> docs.forEach(fn), docChanges: ()=> docs.map(d=> ({ type:'added', doc:d })), metadata:{ fromCache:false, hasPendingWrites:false } }; }
function notify(name){ DB.subs.filter(s=> s.name === name).forEach(s=>{ setTimeout(()=>{ try{ s.fire(); }catch(e){ console.error('stub sub', e); } }, 0); }); }
export function onSnapshot(ref, a, b, c){ const cb = typeof a === 'function' ? a : b; const name = ref.kind === 'doc' ? ref.col : ref.name;
  const s = { name, fire: ()=> cb(ref.kind === 'doc' ? dsnap(ref.col, ref.id) : qsnap(ref)) }; DB.subs.push(s); setTimeout(s.fire, 0);
  return ()=>{ const i = DB.subs.indexOf(s); if(i >= 0) DB.subs.splice(i, 1); }; }
export async function getDoc(ref){ return dsnap(ref.col, ref.id); }
export async function getDocs(ref){ if(window.__fsHang && window.__fsHang.test(ref.name)) return new Promise(()=>{}); /* تست: نت واقع — الطلب مبيرجعش */ return qsnap(ref); }
export const getDocsFromCache = getDocs, getDocsFromServer = getDocs;
export async function getCountFromServer(ref){ const n = qsnap(ref).size; return { data: ()=> ({ count:n }) }; }
function rec(op, ref, p){ DB.writes.push({ op, col:ref.col, id:ref.id, p: (function(){ try{ return clone(p); }catch(e){ return null; } })() }); }
function doSet(ref, data, opt){ col(ref.col)[ref.id] = resolve(opt && opt.merge ? col(ref.col)[ref.id] : {}, data); rec('set', ref, data); }
function doUpd(ref, data){ col(ref.col)[ref.id] = resolve(col(ref.col)[ref.id], data); rec('update', ref, data); }
function doDel(ref){ delete col(ref.col)[ref.id]; rec('delete', ref, null); }
export async function setDoc(ref, data, opt){ doSet(ref, data, opt); notify(ref.col); }
export async function updateDoc(ref, data){ doUpd(ref, data); notify(ref.col); }
export async function deleteDoc(ref){ doDel(ref); notify(ref.col); }
export async function addDoc(cref, data){ const ref = { kind:'doc', col:cref.name, id:'auto' + (++seq) }; doSet(ref, data); notify(ref.col); return ref; }
export function writeBatch(){ const ops = []; const b = { set:(r, d, o)=>{ ops.push(()=> doSet(r, d, o)); return b; }, update:(r, d)=>{ ops.push(()=> doUpd(r, d)); return b; }, delete:(r)=>{ ops.push(()=> doDel(r)); return b; },
  commit: async ()=>{ const cols = new Set(); ops.forEach(f=> f()); DB.writes.slice(-ops.length).forEach(w=> cols.add(w.col)); cols.forEach(notify); } }; return b; }
export async function runTransaction(db, fn){ const cols = new Set();
  const tx = { get: async (r)=> dsnap(r.col, r.id), set:(r, d, o)=>{ doSet(r, d, o); cols.add(r.col); return tx; }, update:(r, d)=>{ doUpd(r, d); cols.add(r.col); return tx; }, delete:(r)=>{ doDel(r); cols.add(r.col); return tx; } };
  const out = await fn(tx); cols.forEach(notify); return out; }`;

async function open(opt){
  opt = opt || {};
  const adminCode = (fs.readFileSync(path.join(ROOT, 'sales', 'sales-app.js'), 'utf8').match(/const ADMIN_CODE\s*=\s*['"]([^'"]+)['"]/) || [])[1] || '';
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: opt.viewport || { width: 390, height: 844 }, locale:'ar-EG', timezoneId: opt.tz || 'Africa/Cairo' });
  const p = await ctx.newPage(); p.setDefaultTimeout(10000);
  const errs = []; p.on('pageerror', e=> errs.push(String(e.message).slice(0, 200)));
  await p.addInitScript(({ now, data, branch, pre })=>{
    const _D = Date; class FD extends _D { constructor(...a){ if(a.length) super(...a); else super(now); } static now(){ return now; } } window.Date = FD;
    window.__FS = { data:{}, writes:[], subs:[] };
    Object.keys(data || {}).forEach(c=>{ window.__FS.data[c] = {}; (data[c] || []).forEach(d=>{ const x = Object.assign({}, d); const id = x.id; delete x.id; window.__FS.data[c][id] = x; }); });
    try{ if(branch) localStorage.setItem('sales_branch', branch); }catch(e){}
    try{ if(pre) (0, eval)(pre); }catch(e){}
    try{ if(navigator.serviceWorker) navigator.serviceWorker.register = ()=> Promise.resolve({}); }catch(e){}
  }, { now: opt.now || NOW, data: opt.data || {}, branch: opt.branch || 'echarpe El Rehab', pre: opt.pre || '' });
  await p.route('**/*', (r)=>{
    const u = r.request().url();
    if(u.startsWith('http://app.test/')){   // الموديولات مبتشتغلش من file:// → بنخدّم الريبو من أصل وهمي
      const rel = decodeURIComponent(new URL(u).pathname); const f = path.join(ROOT, rel);
      if(!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return r.fulfill({ status:404, body:'' });
      const ext = path.extname(f).toLowerCase();
      const ct = { '.html':'text/html; charset=utf-8', '.js':'application/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.json':'application/json', '.png':'image/png', '.jpg':'image/jpeg', '.svg':'image/svg+xml', '.webp':'image/webp', '.woff2':'font/woff2' }[ext] || 'application/octet-stream';
      return r.fulfill({ contentType: ct, body: fs.readFileSync(f) });
    }
    if(/firebase-app\.js/.test(u)) return r.fulfill({ contentType:'application/javascript', body: APP_STUB, headers:{ 'access-control-allow-origin':'*' } });
    if(/firebase-auth\.js/.test(u)) return r.fulfill({ contentType:'application/javascript', body: AUTH_STUB, headers:{ 'access-control-allow-origin':'*' } });
    if(/firebase-firestore\.js/.test(u)) return r.fulfill({ contentType:'application/javascript', body: FS_STUB, headers:{ 'access-control-allow-origin':'*' } });
    return r.abort();
  });
  await p.goto('http://app.test/sales/index.html', { waitUntil:'commit', timeout:20000 }).catch(()=>{});
  await p.waitForTimeout(opt.wait || 2500);
  if(opt.admin){
    await p.evaluate(()=>{ const g = document.getElementById('gear') || document.querySelector('.gear'); if(g) g.dispatchEvent(new PointerEvent('pointerdown', { bubbles:true })); }); await p.waitForTimeout(1500);
    await p.evaluate((code)=>{ const g = document.getElementById('adminLoginGate'); const i = document.getElementById('adminPass'); if(i) i.value = code; const b = document.getElementById('adminLoginBtn'); if(b) b.click(); if(g) g.classList.remove('show'); }, opt.adminCode || adminCode);
    await p.waitForTimeout(900);
  }
  return { p, errs, NOW: opt.now || NOW,
    writes: ()=> p.evaluate(()=> window.__FS.writes),
    close: ()=> browser.close() };
}
module.exports = { open, NOW, ROOT };
