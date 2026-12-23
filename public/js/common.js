import cfg from './config.js';
import icons from './icons.js';
export { cfg };

// ── HTML: ${...} doim ekranlanadi, faqat html`` natijasi xom holda qo'yiladi ──
class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const val = v => v == null || v === false ? '' : v instanceof Raw ? v.s : Array.isArray(v) ? v.map(val).join('') : esc(v);
export const html = (s, ...v) => new Raw(s.reduce((a, x, i) => a + val(v[i - 1]) + x));
export const icon = n => new Raw(`<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${icons[n] || ''}</svg>`);
export const $ = (q, r = document) => r.querySelector(q);
export const $$ = (q, r = document) => [...r.querySelectorAll(q)];
export const put = (el, h) => { (typeof el === 'string' ? $(el) : el).innerHTML = val(h); };

// ── Formatlash ──
export const money = n => Math.round(Number(n) || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
export const som = n => money(n) + "\u00a0so'm";
export const num = v => Number(String(v ?? '').replace(/[^\d.,-]/g, '').replace(',', '.')) || 0;
export const qty = n => String(Math.round(n * 1000) / 1000).replace('.', ',');
// Bazadagi round(price * qty) bilan bir xil natija berishi shart
export const lineSum = (price, q) => Math.round(price * Math.round(q * 1000) / 1000);
export const isWeight = u => u === 'kilo' || u === 'metr';
const tz = { timeZone: 'Asia/Tashkent' };
export const day = (d = new Date()) => new Intl.DateTimeFormat('en-CA', tz).format(new Date(d));
export const addDays = (s, n) => new Date(Date.parse(s + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
export const dmy = s => s ? s.slice(0, 10).split('-').reverse().join('.') : '';
export const time = d => new Intl.DateTimeFormat('ru-RU', { ...tz, hour: '2-digit', minute: '2-digit' }).format(new Date(d));
export const when = d => dmy(day(d)) + ' ' + time(d);
export const bad = m => Object.assign(new Error(m), { code: 'x' });   // foydalanuvchiga ko'rsatiladigan xato
/** Qidiruv: talaffuzi yaqin harflar va tutuq belgilar bir xil hisoblanadi */
export const simple = s => String(s || '').toLowerCase().replace(/q/g, 'k').replace(/h/g, 'x').replace(/v/g, 'b').replace(/['`‘’ʻʼ]/g, '');
export const phone9 = p => { const d = String(p || '').replace(/\D/g, ''); return d.length >= 9 ? d.slice(-9) : ''; };
/** Mijoz qidirish: ism yoki telefonning istalgan qismi (bo'shliq va chiziqchasiz) */
export const findPeople = (list, q) => { const f = simple(q.trim()), d = q.replace(/\D/g, ''); return !f ? list : list.filter(c => simple(c.name).includes(f) || (d.length > 1 && c.phone.replace(/\D/g, '').includes(d))); };
export const daysTo = d => Math.round((Date.parse(d) - Date.parse(day())) / 864e5);
export const dueText = d => { const n = daysTo(d); return n < 0 ? `${-n} kun o'tdi` : n === 0 ? 'Bugun' : n === 1 ? 'Ertaga' : dmy(d); };
export const DSTATUS = { yangi: 'Yangi', yolda: "Yo'lda", yetkazildi: 'Yetkazildi', bekor: 'Bekor qilindi' };
export const uid = () => crypto.randomUUID();
export const METHODS = { cash: 'Naqd', card: 'Karta', visa: 'Visa', debt: 'Qarzga' };
export const payText = s => Object.keys(METHODS).filter(k => s[k] > 0).map(k => k === 'debt' && s.cod ? 'Yetkazganda' : METHODS[k]).join(' + ') || 'Naqd';

// ── Supabase ──
export let sb;
let appName = '', storeId = '';
/** Bir nechta do'koni bor egasi uchun: har so'rov qaysi do'konga tegishli ekanini aytadi */
export const useStore = id => { storeId = id || ''; };
export function connect(app) {
  appName = app;
  sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, { auth: { storageKey: 'dashpos-' + app, detectSessionInUrl: false } });
  return sb;
}
export class ApiError extends Error { constructor(msg, code) { super(msg); this.code = code; } }
export const isNetwork = e => e.code === 'NET';
// Ma'lumot xatosi: qayta yuborish foyda bermaydi
export const isInvalid = e => e.code === 'P0001' || /^2[23]/.test(e.code || '');
export async function rpc(fn, args) {
  const q = sb.rpc(fn, args), { data, error, status } = await (storeId ? q.setHeader('X-Store', storeId) : q);
  if (!error) return data;
  if (!status) throw new ApiError("Internet bilan aloqa yo'q", 'NET');
  if (status >= 500 || status === 429) throw new ApiError("Server vaqtincha javob bermayapti, birozdan keyin urinib ko'ring", 'NET');
  const known = ['P0001', 'PT402', 'PT403'].includes(error.code);
  if (!known) { console.error(fn, error); if (error.code && error.code !== '42501' && !/^PGRST30/.test(error.code)) report(`${fn}: ${error.code} ${error.message}`); }
  throw new ApiError(known ? error.message : /^2[23]/.test(error.code || '') ? "Kiritilgan ma'lumot noto'g'ri. Maydonlarni tekshiring." : "Amal bajarilmadi. Qaytadan kiring yoki yordamga yozing.", error.code);
}
export async function api(path, body, method = 'POST') {
  const { data } = await sb.auth.getSession();
  let r;
  try {
    r = await fetch(cfg.apiUrl + path, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session?.access_token || ''}`, ...(storeId && { 'X-Store': storeId }) }, body: body && JSON.stringify(body) });
  } catch { throw new ApiError("Server bilan aloqa yo'q. Bir daqiqadan keyin qayta urinib ko'ring.", 'NET'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(typeof j.detail === 'string' ? j.detail : "Kiritilgan ma'lumot noto'g'ri", String(r.status));
  return j;
}
// Kutilmagan xatolar administratorga boradi. Bir xil xato bir marta, sahifada ko'pi bilan 5 ta.
const told = new Set();
export function report(msg) {
  const m = String(msg || '').slice(0, 500); if (!sb || !m || told.has(m) || told.size >= 5) return; told.add(m);
  sb.auth.getSession().then(({ data }) => data.session && api('/errors', { app: appName, message: m })).catch(() => {});
}
addEventListener('error', e => e.message && report(`${e.message} (${(e.filename || '').split('/').pop()}:${e.lineno})`));
addEventListener('unhandledrejection', e => { if (!e.reason?.code) report(e.reason?.stack || e.reason); });
export async function signIn(email, password) {
  const { error } = await sb.auth.signInWithPassword({ email, password });
  if (error) throw new ApiError(error.status === 400 ? "Login yoki parol xato" : error.status === 429 ? "Juda ko'p urinish. Birozdan keyin qayta kiring." : "Internet bilan aloqa yo'q", error.status === 400 ? '400' : 'NET');
}
// Muhim amal oldidan parolni so'raydi; joriy sessiyaga tegmaydi
export async function checkPassword(password) {
  const { data } = await sb.auth.getUser();
  const tmp = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, { auth: { persistSession: false, autoRefreshToken: false, storageKey: 'tmp' } });
  const { error } = await tmp.auth.signInWithPassword({ email: data.user?.email || '', password });
  if (error) throw new ApiError('Parol xato', '400');
  await tmp.auth.signOut({ scope: 'local' });
}

// ── Interfeys ──
export function toast(msg, bad) {
  let box = $('#toasts');
  if (!box) { box = document.createElement('div'); box.id = 'toasts'; box.setAttribute('role', 'status'); box.popover = 'manual'; document.body.append(box); }
  box.hidePopover?.(); box.showPopover?.();   // ochiq <dialog> ustida ham ko'rinsin
  const t = document.createElement('div');
  t.className = 'toast' + (bad ? ' bad' : ''); t.textContent = msg; box.append(t);
  setTimeout(() => { t.remove(); if (!box.children.length) box.hidePopover?.(); }, bad ? 6000 : 3000);
}
export async function attempt(fn, btn) {
  if (btn) btn.disabled = true;
  try { return await fn(); } catch (e) { if (!e.code) { console.error(e); report(e.stack); } toast(e.message, true); } finally { if (btn) btn.disabled = false; }
}
/** Oyna: telefonda pastdan, kompyuterda markazda. submit(data, form) xato bersa oyna ochiq qoladi. */
export function modal(title, body, { ok = 'Saqlash', cancel = 'Bekor qilish', danger, submit, init, wide } = {}) {
  return new Promise(res => {
    const d = document.createElement('dialog');
    d.className = wide ? 'wide' : '';
    put(d, html`<form method="dialog" novalidate><header><h2>${title}</h2><button type="button" class="icon-btn" data-close aria-label="Yopish">${icon('x')}</button></header>
      <div class="body">${body}</div><p class="err" role="alert"></p>
      <footer>${cancel && html`<button type="button" class="btn" data-close>${cancel}</button>`}${ok && html`<button class="btn ${danger ? 'danger' : 'primary'}" data-ok>${ok}</button>`}</footer></form>`);
    document.body.append(d);
    const form = $('form', d); let result;
    // 'close' hodisasi kechikishi mumkin: oyna darhol olib tashlanadi, aks holda ikkinchi bosish amalni takrorlaydi
    let over = false;
    const finish = () => { if (over) return; over = true; d.remove(); res(result); };
    const done = v => { result = v; d.close(); finish(); };
    d.addEventListener('close', finish);
    d.addEventListener('click', e => { if (e.target.closest('[data-close]')) done(); });
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const bad = $$('input,select,textarea', form).find(x => !x.checkValidity());
      if (bad) { $('.err', d).textContent = (bad.closest('label')?.firstChild?.textContent?.trim() || 'Maydon') + ": to'g'ri to'ldiring"; bad.focus(); return; }
      const b = $('[data-ok]', d); if (over || !b || b.disabled) return; b.disabled = true; $('.err', d).textContent = '';
      try { const r = submit ? await submit(Object.fromEntries(new FormData(form)), form) : true; if (r !== false) done(r ?? true); }
      catch (x) { if (!x.code) { console.error(x); report(x.stack); } $('.err', d).textContent = x.message; }
      finally { b.disabled = over; }
    });
    init?.(d, done);
    d.showModal();
  });
}
export const confirmBox = (title, text, ok = 'Ha', danger = true) => modal(title, html`<p>${text}</p>`, { ok, danger, cancel: "Yo'q" });
export const field = (label, name, attrs = '', hint) => html`<label class="field">${label}<input name="${name}" ${new Raw(attrs)}>${hint && html`<small>${hint}</small>`}</label>`;
export const attr = s => esc(s ?? '');
/** Login va parolni odam o'zi tanlaydi. Qoida serverda ham bor (backend/main.py: strong, Login). */
export const loginField = (v = '', name = 'login', label = 'Login') => field(label, name, `required maxlength="30" autocomplete="off" autocapitalize="none" spellcheck="false" value="${attr(v)}"`, 'Lotin harflari va raqam, masalan: dilnoza');
export const passFields = (label = 'Parol', name = 'pass', { min = 8, optional, hint } = {}) => html`${field(label, name, `type="password" autocomplete="new-password" ${optional ? '' : 'required'}`, hint || `Kamida ${min} ta belgi: katta harf, kichik harf va bitta maxsus belgi (! @ # . kabi)`)}${field(`${label}ni qayta yozing`, name + '2', `type="password" autocomplete="new-password" ${optional ? '' : 'required'}`)}`;
export function readLogin(f, name = 'login') {
  const v = f[name].trim().toLowerCase(); if (!/^[a-z][a-z0-9_-]{2,29}$/.test(v)) throw bad("Login lotin harfi bilan boshlansin, kamida 3 ta belgi: harf, raqam, - yoki _"); return v;
}
export function readPass(f, name = 'pass', min = 8) {
  const v = f[name], miss = [[...v].length >= min, `kamida ${min} ta belgi`, /\p{Lu}/u.test(v), 'katta harf', /\p{Ll}/u.test(v), 'kichik harf', /[^\p{L}\p{N}\s]/u.test(v), 'maxsus belgi (! @ # . kabi)'].reduce((l, x, i, a) => i % 2 || x ? l : [...l, a[i + 1]], []);
  if (miss.length) throw bad(`Parolda yetishmayapti: ${miss.join(', ')}`);
  if (new TextEncoder().encode(v).length > 72) throw bad('Parol juda uzun');
  if (v !== f[name + '2']) throw bad('Ikkala parol bir xil emas. Qayta yozing.');
  return v;
}
export const select = (label, name, opts, cur) => html`<label class="field">${label}<select name="${name}">${Object.entries(opts).map(([k, v]) => html`<option value="${k}" ${k === String(cur) && 'selected'}>${v}</option>`)}</select></label>`;
/** Pul maydonlarini yozish paytida bo'shliq bilan ajratadi */
document.addEventListener('input', e => {
  const el = e.target; if (!el.matches?.('[data-money]')) return;
  const right = el.value.length - el.selectionStart, raw = el.value.replace(/\D/g, '').slice(0, 12);
  el.value = raw ? money(raw) : ''; const p = Math.max(0, el.value.length - right); el.setSelectionRange(p, p);
}, true);
/** Ustunlar: {t: sarlavha, f: r=>html, c: 'main' | 'num' | 'act'}. Telefonda har qator kartochkaga aylanadi. */
export const table = (cols, rows, empty = "Ma'lumot yo'q") => !rows.length ? html`<p class="empty">${empty}</p>` :
  html`<table><thead><tr>${cols.map(c => html`<th class="${c.c}">${c.t}</th>`)}</tr></thead><tbody>${rows.map(r => html`<tr>${cols.map(c => html`<td class="${c.c}" data-t="${c.t}">${c.f(r)}</td>`)}</tr>`)}</tbody></table>`;
/** Rangli belgi, ko'rsatkich qutilari va quti sarlavhasi. tone: blue, mint, amber, coral, violet */
export const badge = (i, tone) => html`<i class="ic ${tone}">${icon(i)}</i>`;
export const facts = list => { const l = list.filter(Boolean); return html`<section class="facts n${l.length}">${l.map(([i, tone, label, value, extra, cls]) => html`<div>${badge(i, tone)}<p><span>${label}</span><b class="${cls}">${String(value).replace(/\s(?=so'm$)/, ' ')}</b>${extra && html`<small>${extra}</small>`}</p></div>`)}</section>`; };
export const hd = (i, tone, text) => html`<h2 class="hd">${badge(i, tone)}${text}</h2>`;
export const pager = (page, count, size) => count <= size ? '' : html`<nav class="pager" aria-label="Sahifalar"><button class="icon-btn" data-act="page" data-p="${page - 1}" ${page <= 1 && 'disabled'} aria-label="Oldingi">${icon('chevron-left')}</button><span>${page} / ${Math.ceil(count / size)}</span><button class="icon-btn" data-act="page" data-p="${page + 1}" ${page * size >= count && 'disabled'} aria-label="Keyingi">${icon('chevron-right')}</button></nav>`;
export function actions(map) {
  document.addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (b && !b.disabled && map[b.dataset.act]) map[b.dataset.act](b.dataset, b, e); });
}
export function theme(toggle) {
  const root = document.documentElement;
  if (toggle) localStorage.setItem('theme', root.dataset.theme === 'dark' ? 'light' : 'dark');
  root.dataset.theme = localStorage.getItem('theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  $('meta[name=theme-color]')?.setAttribute('content', getComputedStyle(root).getPropertyValue('--bg').trim());
}
theme();

// ── Chek ──
/** QR faqat operator qaytargan haqiqiy havoladan chiziladi */
async function qr(url) {
  if (!/^https:\/\//.test(url || '')) return '';
  if (!window.ZXingBrowser) await script('/vendor/zxing.js');
  const s = new ZXingBrowser.BrowserQRCodeSvgWriter().write(url, 160, 160); s.setAttribute('viewBox', '0 0 160 160'); return new Raw(s.outerHTML);
}
export async function printReceipt(r) {
  const f = r.fiscal, code = f?.url ? await qr(f.url).catch(() => '') : '';
  let box = $('#print'); if (!box) { box = document.createElement('div'); box.id = 'print'; document.body.append(box); }
  const row = (a, b, big) => html`<div class="r ${big && 'big'}"><span>${a}</span><span>${b}</span></div>`;
  put(box, html`<h1>${r.store}</h1>${r.copy && html`<p class="c">NUSXA</p>`}<p class="c">${when(r.created_at)}</p><p>Sotuvchi: ${r.seller}</p>${r.customer && html`<p>Mijoz: ${r.customer}</p>`}${r.address && html`<p>Manzil: ${r.address}</p>`}<hr>
    ${r.items.map(i => html`<p>${i.name}</p>${row(`${qty(i.qty)} ${i.unit} x ${money(i.price)}`, money(lineSum(i.price, i.qty)))}`)}<hr>
    ${row('Mahsulotlar', money(r.subtotal))}${r.delivery > 0 && row('Yetkazish', money(r.delivery))}${r.discount > 0 && row(r.discount_pct ? `Chegirma ${qty(r.discount_pct)}%` : 'Chegirma', '-' + money(r.discount))}
    ${row('JAMI', som(r.total), true)}${Object.keys(METHODS).map(k => r[k] > 0 && row(k === 'debt' && r.cod ? 'Yetkazganda to\'lanadi' : METHODS[k], money(r[k])))}${r.debt > 0 && !r.cod && r.due_on && row('Qaytarish sanasi', dmy(r.due_on))}
    ${r.received > r.cash && html`${row('Berildi', money(r.received))}${row('Qaytim', money(r.received - r.cash))}`}
    ${r.returned > 0 && row('Qaytarilgan', '-' + money(r.returned))}${r.unfiscal && html`<hr><p class="c">Fiskal chek hali olinmadi</p>`}${f && html`<hr>${f.mode === 'sinov' ? html`<p class="c">SINOV: bu fiskal chek emas</p>` : html`<p>Fiskal belgi: ${f.sign}</p><p>Kassa: ${f.terminal}, chek ${f.number}</p>`}${code && html`<div class="qr">${code}</div>`}`}<hr><p class="c">Xaridingiz uchun rahmat!</p><p class="c">${String(r.id).slice(0, 8)}</p>`);
  window.print();
}

// ── Shtrix-kod chizish (Code 128: harf ham, raqam ham bo'ladi) ──
const C128 = '212222222122222221121223121322131222122213122312132212221213221312231212112232122132122231113222123122123221223211221132221231213212223112312131311222321122321221312212322112322211212123212321232121111323131123131321112313132113132311211313231113231311112133112331132131113123113321133121313121211331231131213113213311213131311123311321331121312113312311332111314111221411431111111224111422121124121421141122141221112214112412122114122411142112142211241211221114413111241112134111111242121142121241114212124112124211411212421112421211212141214121412121111143111341131141114113114311411113411311113141114131311141411131211412211214211232';
export function code128(text) {
  if (!/^[ -~]+$/.test(text)) return '';
  let c; if (/^\d{4,}$/.test(text)) { c = [105, ...(text.slice(0, text.length & ~1).match(/../g)).map(Number)]; if (text.length % 2) c.push(100, text.charCodeAt(text.length - 1) - 32); } else c = [104, ...[...text].map(x => x.charCodeAt(0) - 32)];
  c.push(c.reduce((s, v, i) => s + v * (i || 1), 0) % 103); const w = c.map(v => C128.substr(v * 6, 6)).join('') + '2331112';
  let x = 0, d = ''; [...w].forEach((n, i) => { if (i % 2 === 0) d += `M${x} 0h${n}v40h-${n}z`; x += +n; });
  return new Raw(`<svg viewBox="0 0 ${x} 40" preserveAspectRatio="none" shape-rendering="crispEdges"><path d="${d}"/></svg>`);
}

// ── Kamera bilan shtrix-kod ──
const script = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = no; document.head.append(s); });
/** onCode(kod) true qaytarsa skaner yopiladi */
export function scan(onCode) {
  if (!navigator.mediaDevices?.getUserMedia) return toast("Bu brauzerda kamera ishlamaydi", true);
  let stop = () => {}, closed = false, last = '', lastAt = 0, finish;
  const hit = async code => {
    if (closed || (code === last && Date.now() - lastAt < 1500)) return;
    last = code; lastAt = Date.now(); navigator.vibrate?.(60);
    const msg = await onCode(code); if (msg === true) finish(); else if (msg && !closed) $('.scan-msg').textContent = msg;
  };
  modal('Shtrix-kodni skanerlash', html`<div class="scan"><video playsinline muted></video><i></i></div><p class="scan-msg" role="status">Kodni chiziqqa to'g'rilang</p>`, {
    ok: '', cancel: 'Tayyor', init: async (d, done) => {
      finish = done; const v = $('video', d);
      const cam = { video: { facingMode: 'environment', width: { ideal: 1280 } } };
      try {
        if ('BarcodeDetector' in window && (await BarcodeDetector.getSupportedFormats()).includes('ean_13')) {
          const st = await navigator.mediaDevices.getUserMedia(cam); stop = () => st.getTracks().forEach(t => t.stop());
          if (closed) return stop();
          v.srcObject = st; await v.play(); const det = new BarcodeDetector();
          (async function loop() { if (closed) return; try { const c = await det.detect(v); if (c[0]) await hit(c[0].rawValue); } catch { /* kadr tayyor emas */ } setTimeout(loop, 120); })();
        } else {
          if (!window.ZXingBrowser) await script('/vendor/zxing.js');
          const c = await new ZXingBrowser.BrowserMultiFormatReader().decodeFromConstraints(cam, v, r => r && hit(r.getText()));
          stop = () => c.stop(); if (closed) stop();
        }
      } catch (e) { console.error(e); $('.scan-msg', d).textContent = "Kamera ochilmadi. Brauzer sozlamalarida ruxsat bering."; }
    },
  }).then(() => { closed = true; stop(); });
}
export const loadScript = script;
// Ilova qilib o'rnatish: Kassa va Boshqaruv alohida yorliq bo'ladi. Brauzer ruxsat bergandagina tugma darhol ishlaydi.
let installer = null; const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installer = e; });
export const installButton = () => installed ? '' : html`<button class="btn" data-act="install">${icon('download')} Ilova qilib o'rnatish</button>`;
document.addEventListener('click', async e => {
  if (!e.target.closest('[data-act=install]')) return;
  if (installer) { const x = installer; installer = null; x.prompt(); return; }
  modal("Ilova qilib o'rnatish", html`<div class="stack"><p><b>Kompyuterda</b> (Chrome yoki Edge): manzil satrining o'ng chetidagi o'rnatish belgisini bosing. Ko'rinmasa: menyu, "Ilovalar", "Bu sahifani o'rnatish".</p><p><b>Android</b>: brauzer menyusi, "Bosh ekranga qo'shish".</p><p><b>iPhone</b>: Safari, ulashish tugmasi, "Bosh ekranga".</p><p class="muted">Kassa va Boshqaruv alohida o'rnatiladi, ish stolida ikkita yorliq bo'ladi.</p></div>`, { ok: 'Tushunarli', cancel: '' });
});
export function installApp() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(e => console.error('SW', e));
}
