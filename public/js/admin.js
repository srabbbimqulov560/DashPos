import { $, $$, html, icon, put, som, money, num, qty, lineSum, uid, day, addDays, dmy, daysTo, dueText, when, cfg, connect, useStore, rpc, api, signIn, checkPassword, toast, attempt, modal, confirmBox, field, attr, select, table, pager, actions, theme, printReceipt, scan, loadScript, installApp, payText, findPeople, phone9, bad as invalid, METHODS, DSTATUS } from './common.js';
import { receive, stocktake, labels, transfer, suppliersPage, viewPurchase, editSupplier, paySupplier, deliveriesPage, cancelDelivery, editCourier, taxPage, taxExport, fiscalRetry } from './ombor.js';
export { me, products, refresh, digits, period, bindFilters, xl, save };

const sb = connect('admin');
let me, products = [], sellers = [], cur = '', page = 1, seq = 0;
const today = day;
const digits = s => num(String(s ?? '').replace(/\D/g, ''));
export const loadProducts = async () => { products = await rpc('list_products'); };
const UNITS = { dona: 'dona', kilo: 'kilo', metr: 'metr', qadoq: 'qadoq' };
const MOVES = { sotildi: 'Sotildi', vozvrat: 'Qaytarildi', kirim: 'Kirim', tahrir: 'Tahrirlandi', yangi: "Qo'shildi", import: 'Exceldan', nollash: 'Nollandi', ochirildi: "O'chirildi", sanoq: 'Sanoq', bekor: 'Kirim bekor', kochirish: "Ko'chirildi" };

// ── Kirish ──
function gate() {
  $('#app').hidden = true; $('#gate').hidden = false;
  put('#gate', html`<div><span class="logo"><i></i><b>Dash <em>POS</em></b></span><h1>Do'kon boshqaruvi</h1><form class="stack">${field('Email', 'email', 'type="email" required autocomplete="username"')}${field('Parol', 'password', 'type="password" required autocomplete="current-password"')}<p class="err" role="alert"></p><button class="btn primary">Kirish</button><a href="/kassa">Kassaga o'tish</a></form></div>`);
  $('#gate form').onsubmit = async e => {
    e.preventDefault(); const f = new FormData(e.target), b = $('button', e.target); b.disabled = true; $('#gate .err').textContent = '';
    try { await signIn(f.get('email').trim(), f.get('password')); await start(); } catch (x) { $('#gate .err').textContent = x.message; } finally { b.disabled = false; }
  };
}
async function start() {
  useStore(localStorage.getItem('a_store')); me = await rpc('my_profile'); useStore(me.stores?.length > 1 ? me.store_id : '');
  if (me.role !== 'owner') { await sb.auth.signOut({ scope: 'local' }); throw invalid(me.super ? "Siz super adminsiz: /super-admin sahifasidan kiring" : "Bu login do'kon egasiniki emas"); }
  $('#gate').hidden = true; $('#app').hidden = false; put('#gate', ''); put('#m-store', storePick()); put('#m-theme', icon('moon'));
  if (!me.active) { cur = 'settings'; return go('settings'); }
  go(PAGES[location.hash.slice(1)] ? location.hash.slice(1) : 'home');
}
async function logout() { await sb.auth.signOut({ scope: 'local' }); location.hash = ''; gate(); }

// ── Navigatsiya ──
const PAGES = { home: ['house', 'Hisobot', home], products: ['package', 'Mahsulotlar', productsPage], sales: ['receipt-text', 'Savdolar', salesPage], customers: ['users', 'Mijozlar', customersPage], deliveries: ['truck', 'Yetkazish', deliveriesPage], suppliers: ['layers', "Ta'minotchilar", suppliersPage], expenses: ['wallet', 'Xarajatlar', expensesPage], sellers: ['user', 'Sotuvchilar', sellersPage], shifts: ['clock', 'Smenalar', shiftsPage], moves: ['history', 'Ombor tarixi', movesPage], tax: ['banknote', 'Soliq', taxPage], settings: ['settings', 'Sozlamalar', settingsPage] };
const MAIN = ['home', 'products', 'sales', 'customers'];
async function go(id, keep) {
  if (!keep) { page = 1; scrollTo(0, 0); } cur = id; history.replaceState(null, '', '#' + id); const n = ++seq;
  put('#side', html`<span class="logo"><i></i><b>Dash <em>POS</em></b></span><div class="store">${storePick()}</div>${Object.entries(PAGES).map(([k, [i, t]]) => html`<button data-act="go" data-id="${k}" aria-current="${k === id}">${icon(i)}${t}</button>`)}<span class="gap"></span><button data-act="theme">${icon('moon')}Kun / tun</button><button data-act="logout">${icon('log-out')}Chiqish</button>`);
  put('#tabbar', html`${MAIN.map(k => html`<button data-act="go" data-id="${k}" aria-current="${k === id}">${icon(PAGES[k][0])}${PAGES[k][1]}</button>`)}<button data-act="more" aria-current="${!MAIN.includes(id)}">${icon('ellipsis')}Yana</button>`);
  if (!keep) put('#page', html`<p class="empty">Yuklanmoqda...</p>`);
  try { await PAGES[id][2](() => n === seq); } catch (e) {
    if (n !== seq) return; if (!e.code) console.error(e);
    put('#page', html`<div class="empty"><p>${e.message}</p><br><button class="btn" data-act="refresh">Qayta urinish</button></div>`);
  }
}
const storePick = () => me.stores.length > 1 ? html`<select data-store aria-label="Do'kon">${me.stores.map(s => html`<option value="${s.id}" ${s.id === me.store_id && 'selected'}>${s.name}</option>`)}</select>` : me.store;
document.addEventListener('change', e => { if ('store' in e.target.dataset) { localStorage.setItem('a_store', e.target.value); location.reload(); } });
const refresh = () => go(cur, true);
const more = () => modal("Bo'limlar", html`<div class="more-grid">${Object.entries(PAGES).filter(([k]) => !MAIN.includes(k)).map(([k, [i, t]]) => html`<button type="button" class="btn" data-act="go" data-id="${k}" data-close>${icon(i)}${t}</button>`)}<button type="button" class="btn" data-act="logout" data-close>${icon('log-out')}Chiqish</button></div>`, { ok: '', cancel: '' });
const period = (f, act) => html`<input type="date" data-f="from" value="${f.from}" max="${today()}" aria-label="Boshlanish sanasi"><input type="date" data-f="to" value="${f.to}" max="${today()}" aria-label="Tugash sanasi">`;
/** Filtr maydonlari: data-f nomi bilan obyektga yoziladi */
const bindFilters = f => $$('#page [data-f]').forEach(el => { el.onchange = () => { f[el.dataset.f] = el.value; if (f.from > f.to) f[el.dataset.f === 'from' ? 'to' : 'from'] = el.value; page = 1; refresh(); }; });

// ── Hisobot ──
const rep = { from: today(), to: today(), top: 'top_qty' }; let lastRep;
const RANGES = () => { const t = today(), m = t.slice(0, 8) + '01', pe = addDays(m, -1); return { Bugun: [t, t], Kecha: [addDays(t, -1), addDays(t, -1)], '7 kun': [addDays(t, -6), t], 'Bu oy': [m, t], "O'tgan oy": [pe.slice(0, 8) + '01', pe], 'Bu yil': [t.slice(0, 5) + '01-01', t] }; };
function chart(r) {
  const days = (Date.parse(rep.to) - Date.parse(rep.from)) / 864e5 + 1, keys = [];
  if (days === 1) { const hs = Object.keys(r.series).map(Number), a = Math.min(8, ...hs), b = Math.max(21, ...hs); for (let h = a; h <= b; h++) keys.push([String(h).padStart(2, '0'), String(h).padStart(2, '0') + ':00', String(h)]); }
  else if (days <= 62) for (let i = 0; i < days; i++) { const d = addDays(rep.from, i); keys.push([d, dmy(d), String(+d.slice(8))]); }
  else for (let [y, m] = rep.from.split('-').map(Number); ;) { const k = `${y}-${String(m).padStart(2, '0')}`; if (k > rep.to.slice(0, 7)) break; keys.push([k, `${String(m).padStart(2, '0')}.${y}`, String(m)]); if (++m > 12) { m = 1; y++; } }
  const max = Math.max(1, ...Object.values(r.series)), every = Math.ceil(keys.length / 12);
  return html`<div class="chart" role="img" aria-label="Savdo grafigi, eng yuqori ${som(max)}">${keys.map(([k, t]) => html`<div class="col" tabindex="0"><span class="tip">${t}: ${som(r.series[k] || 0)}</span><i style="height:${Math.max(0, (r.series[k] || 0) / max * 86)}%"></i></div>`)}</div><div class="axis" aria-hidden="true">${keys.map(([, , s], i) => html`<span>${i % every === 0 && s}</span>`)}</div>`;
}
const minus = n => n > 0 ? '-' + som(n) : som(-n);
function topList(r) {
  const k = rep.top, v = k === 'top_qty' ? 'qty' : k === 'top_sum' ? 'sum' : 'profit', list = r[k].filter(x => x[v] > 0), max = list[0]?.[v] || 1;
  return html`<div class="in"><div class="seg">${[['top_qty', "Soni bo'yicha"], ['top_sum', 'Summa'], ['top_profit', 'Foyda']].map(([a, t]) => html`<button data-act="top" data-k="${a}" aria-pressed="${a === k}">${t}</button>`)}</div></div>${list.length ? html`<ol class="rank">${list.map(x => html`<li style="--w:${x[v] / max * 100}%"><span>${x.name}</span><small>${v === 'qty' ? som(x.sum) : `${qty(x.qty)} ${x.unit}`}</small><b>${v === 'qty' ? `${qty(x.qty)} ${x.unit}` : som(x[v])}</b></li>`)}</ol>` : html`<p class="empty">Bu davrda savdo yo'q</p>`}`;
}
async function home(live) {
  const [r, ps, all] = await Promise.all([rpc('report', { p_from: rep.from, p_to: rep.to }), rpc('list_products'), me.stores.length > 1 && rpc('report_all', { p_from: rep.from, p_to: rep.to })]); if (!live()) return; lastRep = r; products = ps;
  const low = products.filter(p => p.stock <= p.warning), dif = r.prev_revenue > 0 ? Math.round((r.revenue / r.prev_revenue - 1) * 100) : null, pays = [['Naqd', r.cash], ['Karta', r.card], ['Visa', r.visa], ['Nasiya va yetkazganda', r.debt]], act = RANGES();
  put('#page', html`<div class="head"><h1>Hisobot</h1><a class="btn" href="/kassa">Kassa</a></div>
    <div class="filters"><div class="seg">${Object.entries(act).map(([t, [a, b]]) => html`<button data-act="range" data-a="${a}" data-b="${b}" aria-pressed="${a === rep.from && b === rep.to}">${t}</button>`)}</div>${period(rep)}</div>
    ${me.days_left !== null && me.days_left <= 7 && html`<p class="note">Obuna ${me.days_left > 0 ? `${me.days_left} kundan keyin` : 'bugun'} tugaydi. Uzaytirish uchun ${cfg.supportPhone} raqamiga yozing.</p>`}
    ${low.length > 0 && html`<button class="btn warnline" data-act="low">${icon('triangle-alert')} ${low.length} ta mahsulot kam qoldi yoki tugadi</button>`}
    <section class="book"><div><div class="lead"><span>Savdo</span><b>${som(r.revenue)}</b><span>${dif === null ? 'Oldingi davrda savdo yo\'q' : `Oldingi davrdan ${Math.abs(dif)}% ${dif < 0 ? 'kam' : "ko'p"}`}</span></div>${chart(r)}</div>
      <div class="kv ledger"><div><span>Savdo</span><b>${som(r.revenue)}</b></div><div><span>Tan narx va kuryer haqi</span><b>${minus(r.revenue - r.profit)}</b></div><div class="sub"><span>Foyda</span><b>${som(r.profit)}</b></div><div><span>Xarajatlar</span><b>${minus(r.expenses)}</b></div><div class="sumline"><span>Sof foyda</span><b class="${r.net < 0 && 'bad-t'}">${som(r.net)}</b></div></div></section>
    <section class="facts"><div><span>Cheklar</span><b>${r.receipts}</b></div><div><span>O'rtacha chek</span><b>${som(r.receipts ? r.gross / r.receipts : 0)}</b></div><div><span>Qo'lga tushgan pul</span><b>${som(r.money_in)}</b></div></section>
    ${all && html`<section class="panel"><h2>Barcha do'konlarim</h2>${table([{ t: "Do'kon", c: 'main', f: x => x.name }, { t: 'Savdo', c: 'num', f: x => som(x.revenue) }, { t: 'Cheklar', c: 'num', f: x => x.receipts }, { t: 'Sof foyda', c: 'num', f: x => html`<b class="${x.net < 0 && 'bad-t'}">${som(x.net)}</b>` }, { t: 'Mijozlar qarzi', c: 'num', f: x => som(x.debt) }], [...all, { name: 'Jami', ...Object.fromEntries(['revenue', 'receipts', 'net', 'debt'].map(k => [k, all.reduce((a, x) => a + x[k], 0)])) }])}</section>`}
    <div class="two"><section class="panel"><h2>Eng ko'p sotilgan</h2><div id="top">${topList(r)}</div></section>
      <div class="stack"><section class="panel"><h2>Sotuvchilar reytingi</h2>${r.sellers.length ? html`<ol class="rank">${r.sellers.map(s => html`<li style="--w:${r.sellers[0].sum > 0 ? Math.max(0, s.sum / r.sellers[0].sum * 100) : 0}%"><span>${s.name}</span><small>${s.receipts} chek, ulushi ${som(s.sum * s.percentage / 100)}</small><b>${som(s.sum)}</b></li>`)}</ol>` : html`<p class="empty">Sotuvchi qo'shilmagan</p>`}</section>
      <section class="panel"><h2>To'lov turlari</h2><div class="in kv">${pays.map(([t, v]) => html`<div><span>${t}</span><b>${som(v)}</b></div>`)}<div><span>Undirilgan qarzlar</span><b>${som(r.debt_paid)}</b></div><div><span>Berilgan chegirma</span><b>${som(r.discount)}</b></div><div><span>Qaytarilgan</span><b>${som(r.returns)}</b></div></div></section></div></div>`);
  bindFilters(rep);
}

// ── Mahsulotlar ──
const pf = { q: '', show: 'all', sort: 'name' }; let shown = [];
const isLow = p => p.stock <= p.warning, isDead = p => p.stock > 0 && Date.now() - Date.parse(p.last_sold || p.created_at) > 30 * 864e5;
const SHOW = { all: ['Hammasi', () => true], low: ['Kam qolgan', isLow], dead: ['30 kun sotilmagan', isDead], top: ['Tan narxi yo\'q', p => !p.cost] };
async function productsPage(live) { const r = await rpc('list_products'); if (!live()) return; products = r; drawProducts(); }
function drawProducts() {
  const f = pf.q.trim().toLowerCase(), inStock = products.filter(p => p.stock > 0), S = (fn, a = inStock) => a.reduce((s, p) => s + fn(p), 0);
  const val = { name: p => p.name, stock: p => p.stock, price: p => -p.price, value: p => -p.stock * p.cost, profit: p => -(p.price - p.cost) * p.stock }[pf.sort];
  const list = products.filter(p => SHOW[pf.show][1](p) && (!f || p.name.toLowerCase().includes(f) || p.code.toLowerCase().includes(f))).sort((a, b) => { const x = val(a), y = val(b); return typeof x === 'string' ? x.localeCompare(y) : x - y; });
  shown = list; page = Math.min(page, Math.ceil(list.length / 30) || 1);
  const focus = document.activeElement?.id === 'pq';
  put('#page', html`<div class="head"><h1>Mahsulotlar</h1><button class="btn" data-act="receive">${icon('truck')} Kirim</button><button class="btn" data-act="tools">${icon('ellipsis')} Amallar</button><button class="btn primary" data-act="editp">${icon('plus')} Mahsulot</button></div>
    <section class="facts solo"><div><span>Turlar</span><b>${products.length}</b></div><div><span>Ombordagi tan narx</span><b>${som(S(p => p.cost * p.stock))}</b></div><div><span>Sotuv narxida</span><b>${som(S(p => p.price * p.stock))}</b></div><div><span>Kutilayotgan foyda</span><b>${som(S(p => p.cost ? (p.price - p.cost) * p.stock : 0))}</b></div></section>
    <div class="filters"><input type="search" id="pq" placeholder="Nomi yoki kodi" aria-label="Qidirish" value="${pf.q}"><select data-act2="sort" aria-label="Saralash">${Object.entries({ name: "Nomi bo'yicha", stock: 'Kam qoldiq avval', price: 'Qimmat avval', value: "Ko'p pul bog'langan", profit: 'Foydasi katta' }).map(([k, t]) => html`<option value="${k}" ${k === pf.sort && 'selected'}>${t}</option>`)}</select><div class="seg">${Object.entries(SHOW).map(([k, [t, fn]]) => html`<button data-act="show" data-k="${k}" aria-pressed="${k === pf.show}">${t} ${k !== 'all' && products.filter(fn).length}</button>`)}</div></div>
    <section class="panel">${table([
      { t: 'Nomi', c: 'main', f: p => html`${p.name}<small>${p.code}</small>` },
      { t: 'Qoldiq', f: p => html`<span class="${isLow(p) && 'bad-t'}">${qty(p.stock)} ${p.unit}</span>` },
      { t: 'Tan narx', c: 'num', f: p => money(p.cost) }, { t: 'Sotuv narxi', c: 'num', f: p => money(p.price) },
      { t: 'Ustama', c: 'num', f: p => p.cost > 0 ? `${Math.round((p.price / p.cost - 1) * 100)}%` : '-' },
      { t: 'Oxirgi savdo', f: p => p.last_sold ? dmy(day(p.last_sold)) : 'Sotilmagan' },
      { t: '', c: 'act', f: p => html`<button class="btn" data-act="editp" data-id="${p.id}">Tahrirlash</button>` }], list.slice((page - 1) * 30, page * 30), products.length ? 'Topilmadi' : "Birinchi mahsulotni qo'shing yoki Exceldan yuklang")}${pager(page, list.length, 30)}</section>
    ${pf.show === 'low' && list.length > 0 && html`<button class="btn" data-act="printlow">${icon('printer')} Buyurtma ro'yxatini chiqarish</button>`}`);
  $('#pq').oninput = e => { pf.q = e.target.value; page = 1; clearTimeout(drawProducts.t); drawProducts.t = setTimeout(drawProducts, 150); }; if (focus) { const q = $('#pq'); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
  $('[data-act2=sort]').onchange = e => { pf.sort = e.target.value; drawProducts(); };
}
function editProduct({ id }) {
  const p = products.find(x => x.id === id) || { code: '', name: '', cost: '', price: '', stock: 0, unit: 'dona', warning: 5, mxik: '', pack_code: '', vat: null };
  modal(id ? 'Mahsulotni tahrirlash' : 'Yangi mahsulot', html`${field('Nomi', 'name', `required maxlength="200" value="${attr(p.name)}"`)}<div class="scanrow">${field('Shtrix-kod yoki kod', 'code', `required maxlength="64" value="${attr(p.code)}"`)}<button type="button" class="btn" data-scan aria-label="Kamera bilan skanerlash">${icon('scan-line')}</button>${!id && html`<button type="button" class="btn" data-gen>Kod yaratish</button>`}</div>
    <div class="cols">${field("Tan narxi, so'm", 'cost', `data-money inputmode="numeric" value="${p.cost ? money(p.cost) : ''}"`)}${field("Sotuv narxi, so'm", 'price', `data-money inputmode="numeric" required value="${p.price !== '' ? money(p.price) : ''}"`)}${field('Qoldiq', 'stock', `inputmode="decimal" required value="${qty(p.stock)}"`)}${select('Birlik', 'unit', UNITS, p.unit)}${field('Kam qoldi chegarasi', 'warning', `inputmode="decimal" value="${qty(p.warning)}"`)}</div><details><summary>Soliq kodlari</summary><div class="cols">${field('MXIK kodi', 'mxik', `inputmode="numeric" pattern="\\d{17}" maxlength="17" value="${attr(p.mxik)}"`, '17 ta raqam')}${field('Qadoq kodi', 'pack_code', `maxlength="20" value="${attr(p.pack_code)}"`)}${field('QQS, %', 'vat', `inputmode="decimal" value="${p.vat ?? ''}"`, "Bo'sh bo'lsa Soliq bo'limidagi qoida")}</div></details>${id && html`<button type="button" class="btn" data-label>${icon('printer')} Narx yorlig'i</button><button type="button" class="btn ghost-bad" data-del>${icon('trash-2')} Mahsulotni o'chirish</button>`}`, {
    init: (d, done) => {
      $('[data-scan]', d).onclick = () => scan(c => { $('[name=code]', d).value = c; return true; });
      if (!id) $('[data-gen]', d).onclick = () => { const used = new Set(products.map(x => x.code)); let n = 20000001; while (used.has(String(n))) n++; $('[name=code]', d).value = n; };
      if (id) $('[data-label]', d).onclick = () => { done(); labels([p]); };
      if (id) $('[data-del]', d).onclick = async () => { if (await confirmBox("Mahsulotni o'chirish", `${p.name} katalogdan olib tashlanadi. Eski savdolar hisobotda qoladi.`, "O'chirish")) attempt(async () => { await rpc('delete_product', { p_id: id }); done(true); toast("Mahsulot o'chirildi"); refresh(); }); };
    },
    submit: async f => {
      const price = digits(f.price), cost = digits(f.cost);
      if (cost > price && !await confirmBox('Narxni tekshiring', "Tan narxi sotuv narxidan katta: zararga sotiladi. Shunday saqlansinmi?", 'Saqlash', false)) return false;
      await rpc('save_product', { p: { id, code: f.code.trim(), name: f.name.trim(), cost, price, stock: num(f.stock), old_stock: p.stock, unit: f.unit, warning: num(f.warning) } });
      const vat = f.vat.trim() === '' ? null : num(f.vat); if (f.mxik !== p.mxik || f.pack_code !== p.pack_code || vat !== p.vat) await rpc('save_tax_codes', { p: [{ code: f.code.trim(), mxik: f.mxik, pack_code: f.pack_code.trim(), vat }] });
      toast('Mahsulot saqlandi'); refresh();
    },
  });
}
const tools = () => modal('Ombor amallari', html`<div class="more-grid">${[['stocktake', 'check', 'Sanoq'], ['labels', 'printer', "Narx yorlig'i"], ['excel', 'layers', 'Excel'], ...(me.stores.length > 1 ? [['transfer', 'truck', "Do'konga ko'chirish"]] : [])].map(([a, i, t]) => html`<button type="button" class="btn" data-act="${a}" data-close>${icon(i)}${t}</button>`)}</div>`, { ok: '', cancel: '' });

// ── Excel ──
const xl = async () => { if (!window.XLSX) await loadScript('/vendor/xlsx.js'); return window.XLSX; };
async function save(rows, name) { const X = await xl(), wb = X.utils.book_new(); X.utils.book_append_sheet(wb, X.utils.json_to_sheet(rows), 'DashPos'); X.writeFile(wb, `${name}-${today()}.xlsx`); }
const excelMenu = () => modal('Excel', html`<button type="button" class="btn" data-act="xexport">${icon('download')} Mahsulotlarni yuklab olish</button><label class="btn">${icon('upload')} Fayldan yuklash<input type="file" accept=".xlsx,.xls,.csv" id="xfile" hidden></label><p class="muted">Ustunlar: Kod, Nomi, Tan narxi, Sotish narxi, Birlik, Qoldiq, Ogohlantirish. Kodi mos mahsulotlar yangilanadi, faylda yo'q ustunlar o'zgarmaydi.</p><button type="button" class="btn ghost-bad" data-act="zero" data-close>Barcha qoldiqni 0 qilish</button>`, { ok: '', cancel: 'Yopish', init: (d, done) => { $('#xfile', d).onchange = e => attempt(async () => { await importFile(e.target.files[0]); done(true); }); } });
export function parseRows(rows) {
  const norm = s => String(s).toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-zа-я]/g, ''), H = { code: ['kod', 'fiskalkod', 'shtrixkod', 'id'], name: ['nomi', 'mahsulotnomi', 'name'], cost: ['tannarxi', 'tannarx'], price: ['sotishnarxi', 'sotuvnarxi', 'narxi', 'narx'], unit: ['birlik', 'sotuvbirligi'], stock: ['qoldiq', 'soni'], warning: ['ogohlantirish', 'ogohlantirishchegarasi'] };
  const ok = [], bad = [], seen = new Set();
  rows.forEach((r, i) => {
    const m = {}; for (const [k, v] of Object.entries(r)) for (const h in H) if (H[h].includes(norm(k)) && m[h] === undefined) m[h] = v;
    const n = v => typeof v === 'number' ? v : v === undefined || String(v).trim() === '' ? NaN : Number(String(v).replace(/[^\d.,-]/g, '').replace(',', '.'));
    const sum = v => typeof v === 'number' ? Math.round(v) : v === undefined ? NaN : /\d/.test(v) ? Number(String(v).replace(/[.,]\d{1,2}$/, '').replace(/\D/g, '')) : NaN;
    const x = { code: String(m.code ?? '').trim(), name: String(m.name ?? '').trim(), cost: Number.isNaN(sum(m.cost)) ? null : sum(m.cost), price: sum(m.price), unit: UNITS[String(m.unit ?? '').trim().toLowerCase()] || null, stock: n(m.stock), warning: Number.isNaN(n(m.warning)) ? null : n(m.warning) };
    const e = !x.code ? "kod yo'q" : !x.name ? "nom yo'q" : !(x.price >= 0) ? "sotish narxi yo'q" : Number.isNaN(x.stock) ? "qoldiq yo'q" : seen.has(x.code) ? 'kod takrorlangan' : '';
    if (e) bad.push(`${i + 2}-qator: ${e}`); else { seen.add(x.code); ok.push(x); }
  });
  return { ok, bad };
}
async function importFile(file) {
  if (!file) return; const X = await xl(), wb = X.read(await file.arrayBuffer()), { ok, bad } = parseRows(X.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]]));
  if (!ok.length) throw invalid(`Yuklanadigan qator yo'q. ${bad[0] || "Fayl bo'sh"}`);
  const have = new Set(products.map(p => p.code)), upd = ok.filter(x => have.has(x.code)).length;
  if (!await modal('Yuklashni tasdiqlang', html`<p>Yangi: <strong>${ok.length - upd}</strong>. Yangilanadi: <strong>${upd}</strong> (sotuv narxi va qoldiq fayldagiga almashadi).</p>${bad.length > 0 && html`<div class="note">${bad.length} ta qator o'tkazib yuboriladi: ${bad.slice(0, 5).join('; ')}</div>`}`, { ok: 'Yuklash' })) return;
  const r = await rpc('import_products', { p: ok }); toast(`Qo'shildi: ${r.added}, yangilandi: ${r.updated}`); refresh();
}

// ── Savdolar ──
const sf = { from: today(), to: today(), seller: '', method: '' };
async function salesPage(live) {
  const [r, sl] = await Promise.all([rpc('list_sales', { p: { ...sf, page } }), rpc('list_sellers')]); if (!live()) return; sellers = sl;
  put('#page', html`<div class="head"><h1>Savdolar</h1><strong>${r.count} ta chek, ${som(r.sum)}</strong></div>
    <div class="filters">${period(sf)}<select data-f="seller" aria-label="Sotuvchi"><option value="">Barcha sotuvchilar</option>${sellers.map(s => html`<option value="${s.id}" ${s.id === sf.seller && 'selected'}>${s.name}</option>`)}</select><select data-f="method" aria-label="To'lov turi"><option value="">Barcha to'lovlar</option>${Object.entries(METHODS).map(([k, t]) => html`<option value="${k}" ${k === sf.method && 'selected'}>${t}</option>`)}<option value="discount" ${sf.method === 'discount' && 'selected'}>Chegirma berilgan</option><option value="flag" ${sf.method === 'flag' && 'selected'}>Tekshirish kerak</option></select></div>
    <section class="panel">${table([{ t: 'Vaqti', c: 'main', f: s => when(s.created_at) }, { t: 'Sotuvchi', f: s => s.seller }, { t: 'Mijoz', f: s => s.customer }, { t: "To'lov", f: s => html`<span class="tag ${s.debt > 0 && 'warn'}">${payText(s)}</span>${s.price_changed && html` <span class="tag bad" title="Kassa eski narxda sotgan">narx farqi</span>`}${s.over_limit && html` <span class="tag bad" title="Chegirma yoki qarz belgilangan chegaradan katta">chegaradan oshgan</span>`}` },
      { t: 'Summa', c: 'num', f: s => html`<strong>${som(s.total - s.returned)}</strong>${s.discount > 0 && html`<small>chegirma ${money(s.discount)}</small>`}${s.returned > 0 && html`<small>qaytarilgan ${money(s.returned)}</small>`}` }, { t: '', c: 'act', f: s => html`<button class="btn" data-act="sale" data-id="${s.id}">Ko'rish</button>` }], r.rows, "Bu davrda savdo yo'q")}${pager(page, r.count, 30)}</section>`);
  bindFilters(sf);
}
const viewSale = async ({ id }) => {
  const s = await rpc('get_sale', { p_id: id }), left = s.items.some(i => i.qty > i.returned_qty);
  modal(`Chek ${id.slice(0, 8)}`, html`<p>${when(s.created_at)}, ${s.seller}${s.customer && `, mijoz: ${s.customer} ${s.phone}`}</p>${s.over_limit && html`<p class="note">Bu chekda chegirma yoki qarz siz belgilagan chegaradan katta.</p>`}${s.delivery_info && html`<p>${DSTATUS[s.delivery_info.status]}: ${s.delivery_info.address}, ${dmy(s.delivery_info.deliver_on)} ${s.delivery_info.deliver_time}${s.delivery_info.courier && `, kuryer ${s.delivery_info.courier}`}</p>`}<div class="kv">${s.items.map(i => html`<div><span>${i.name}<br><small class="muted">${qty(i.qty)} ${i.unit} x ${money(i.price)}${i.returned_qty > 0 && html`, <span class="bad-t">qaytarilgan ${qty(i.returned_qty)}</span>`}</small></span><b>${money(lineSum(i.price, i.qty))}</b></div>`)}${s.delivery > 0 && html`<div><span>Yetkazish</span><b>${money(s.delivery)}</b></div>`}${s.discount > 0 && html`<div><span>Chegirma${s.discount_pct && ` ${qty(s.discount_pct)}%`}</span><b>-${money(s.discount)}</b></div>`}<div class="sumline"><span>Jami</span><b>${som(s.total)}</b></div>${Object.keys(METHODS).map(k => s[k] > 0 && html`<div><span>${k === 'debt' && s.cod ? 'Yetkazganda' : METHODS[k]}${k === 'debt' && s.due_on && `, ${dmy(s.due_on)} gacha`}</span><b>${money(s[k])}</b></div>`)}<div><span>Foyda</span><b>${som(s.profit)}</b></div></div>
    <div class="cols"><button type="button" class="btn" data-pr>${icon('printer')} Chek</button>${left && html`<button type="button" class="btn ghost-bad" data-rt>${icon('rotate-ccw')} Qaytarish</button>`}</div>`, { ok: '', cancel: 'Yopish', init: (d, done) => { $('[data-pr]', d).onclick = () => { done(); setTimeout(() => printReceipt({ ...s, address: s.delivery_info?.address, store: me.store, copy: true }), 50); }; if (left) $('[data-rt]', d).onclick = () => { done(); returnSale(s); }; } });
};
function returnSale(s) {
  const rid = uid(), items = s.items.filter(i => i.qty > i.returned_qty);
  modal('Mahsulotni qaytarish', html`${items.map(i => html`<div class="cols" style="align-items:center"><span><b>${i.name}</b><br><small class="muted">${qty(i.qty - i.returned_qty)} ${i.unit} qaytarish mumkin</small></span><input data-r="${i.id}" inputmode="decimal" placeholder="0" aria-label="${i.name}: qaytarish soni"></div>`)}<button type="button" class="btn" data-all>Hammasini qaytarish</button>${select('Pul qanday qaytariladi', 'method', { cash: 'Naqd', card: 'Karta', visa: 'Visa' }, 'cash')}${s.shifts.length > 1 && select('Naqd pul qaysi kassadan', 'shift_id', Object.fromEntries(s.shifts.map(x => ['s' + x.id, x.seller])))}${s.debt > 0 && html`<p class="note">Avval mijozning qarzi kamayadi, ortgani qaytariladi.</p>`}`, {
    ok: 'Qaytarish', danger: true, init: d => { $('[data-all]', d).onclick = () => items.forEach(i => { $(`[data-r="${i.id}"]`, d).value = qty(i.qty - i.returned_qty); }); },
    submit: async (f, form) => { const list = $$('[data-r]', form).map(x => ({ item_id: +x.dataset.r, qty: num(x.value) })).filter(x => x.qty > 0); if (!list.length) throw invalid('Qaytariladigan sonini yozing'); const r = await rpc('return_items', { p: { id: rid, sale_id: s.id, method: f.method, shift_id: f.shift_id?.slice(1) || null, items: list } }); toast(`Qaytarildi: ${som(r.amount)}${r.debt_part ? `, qarzdan ${money(r.debt_part)}` : ''}`); refresh(); },
  });
}

// ── Mijozlar ──
let customers = []; const cf = { q: '', show: 'all' };
async function customersPage(live) { const r = await rpc('list_customers'); if (!live()) return; customers = r; drawCustomers(); }
const CF = { all: ['Hammasi', () => true], debt: ['Qarzdorlar', c => c.debt > 0], late: ["Muddati o'tgan", c => c.late_sum > 0], today: ['Bugun qaytaradi', c => c.due_on === today()] };
function drawCustomers() {
  const list = findPeople(customers, cf.q).filter(CF[cf.show][1]), focus = document.activeElement?.id === 'cq'; page = Math.min(page, Math.ceil(list.length / 30) || 1);
  if (cf.show !== 'all') list.sort((a, b) => (a.due_on || '9999').localeCompare(b.due_on || '9999'));
  put('#page', html`<div class="head"><h1>Mijozlar</h1><button class="btn primary" data-act="customer">${icon('plus')} Mijoz</button></div><section class="facts"><div><span>Jami qarz</span><b class="bad-t">${som(customers.reduce((s, c) => s + c.debt, 0))}</b></div><div><span>Muddati o'tgan qarz</span><b class="bad-t">${som(customers.reduce((s, c) => s + c.late_sum, 0))}</b></div><div><span>Qarzdorlar</span><b>${customers.filter(c => c.debt > 0).length}</b></div></section>
    <div class="filters"><input type="search" id="cq" placeholder="Ism yoki telefon" aria-label="Qidirish" value="${cf.q}"><div class="seg">${Object.entries(CF).map(([k, [t, fn]]) => html`<button data-act="cdebt" data-k="${k}" aria-pressed="${k === cf.show}">${t} ${k !== 'all' && customers.filter(fn).length}</button>`)}</div></div>
    <section class="panel">${table([{ t: 'Mijoz', c: 'main', f: c => html`${c.name}<small>${c.phone}</small>` }, { t: 'Qarz', c: 'num', f: c => c.debt > 0 ? html`<b class="bad-t">${som(c.debt)}</b>` : '0' }, { t: 'Muddat', f: c => c.debt > 0 && c.due_on ? html`<span class="tag ${c.late ? 'bad' : c.due_on === today() && 'warn'}">${dueText(c.due_on)}</span>` : '-' }, { t: 'Xaridlari', c: 'num', f: c => html`${som(c.sum)}<small>${c.receipts} chek</small>` }, { t: '', c: 'act', f: c => html`${c.debt > 0 && html`<button class="btn" data-act="paydebt" data-id="${c.id}">Qarz to'lash</button> `}<button class="btn" data-act="customer" data-id="${c.id}">Ko'rish</button>` }], list.slice((page - 1) * 30, page * 30), customers.length ? 'Topilmadi' : "Mijozlar kassada savdo paytida qo'shiladi")}${pager(page, list.length, 30)}</section>`);
  $('#cq').oninput = e => { cf.q = e.target.value; page = 1; drawCustomers(); }; if (focus) { const q = $('#cq'); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
}
function payDebt({ id }) {
  const c = customers.find(x => x.id === id), pid = uid();
  modal(`${c.name}: qarz to'lovi`, html`<p>Qarz: <strong>${som(c.debt)}</strong>${c.late_sum > 0 && html`, muddati o'tgani <strong>${som(c.late_sum)}</strong>`}</p>${field('Summa', 'amount', `data-money inputmode="numeric" required value="${money(c.debt)}"`)}${select("To'lov turi", 'method', { cash: 'Naqd', card: 'Karta', visa: 'Visa' }, 'cash')}<p class="muted">Pul avval muddati eng yaqin qarzni yopadi. Kassadagi naqd pulga qo'shilishi kerak bo'lsa, to'lovni kassada qabul qiling.</p>`, { ok: 'Qabul qilish', submit: async f => { const r = await rpc('pay_debt', { p_id: pid, p_customer: id, p_amount: digits(f.amount), p_method: f.method }); toast(`Qabul qilindi. Qolgan qarz: ${som(r)}`); refresh(); } });
}
const KIND = { savdo: 'Xarid', eski: "Qo'lda yozilgan qarz", tolov: "Qarz to'lovi" };
const viewCustomer = async ({ id }) => {
  const c = customers.find(x => x.id === id) || { name: '', phone: '+998', address: '', debt_limit: null }, h = id ? await rpc('customer_history', { p_id: id }) : { debts: [], rows: [] };
  modal(id ? c.name : 'Yangi mijoz', html`${id && html`<div class="actrow">${phone9(c.phone) && html`<a class="btn" href="tel:${c.phone}">${icon('phone')} Qo'ng'iroq</a>`}<button type="button" class="btn" data-old>${icon('plus')} Eski qarz yozish</button></div>`}
    ${h.debts.length > 0 && html`<h3>Ochiq qarzlar</h3><div class="kv">${h.debts.map(d => html`<div><span>${dmy(day(d.at))} da ${money(d.amount)}${d.note && `, ${d.note}`}<br><button type="button" class="link ${!d.cod && daysTo(d.due_on) < 0 && 'bad-t'}" data-due="${d.id}">${d.cod ? 'yetkazilganda olinadi' : `qaytarish: ${dmy(d.due_on)}`}</button></span><b>${money(d.left)}</b></div>`)}</div>`}
    ${field('Ism', 'name', `required maxlength="120" value="${attr(c.name)}"`)}<div class="cols">${field('Telefon', 'phone', `inputmode="tel" maxlength="30" value="${attr(c.phone)}"`)}${field('Qarz chegarasi', 'debt_limit', `data-money inputmode="numeric" placeholder="Cheklanmagan" value="${c.debt_limit === null ? '' : money(c.debt_limit)}"`, '0 yozilsa qarzga berilmaydi')}</div>${field('Manzil', 'address', `maxlength="300" value="${attr(c.address)}"`)}
    ${h.rows.length > 0 && html`<h3>Tarix</h3><div class="kv">${h.rows.map(x => html`<div><span>${when(x.created_at)}<br><small class="muted">${KIND[x.kind]}${x.kind === 'savdo' && x.debt > 0 && `, qarzga ${money(x.debt)}`}</small></span><b class="${x.kind === 'tolov' && 'good'}">${money(x.amount)}</b></div>`)}</div>`}`, {
    init: (d, done) => d.addEventListener('click', e => { const b = e.target.closest('[data-due]'); if (b) { const x = h.debts.find(y => y.id === b.dataset.due); if (!x.cod) { done(); changeDue(x, c); } } if (e.target.closest('[data-old]')) { done(); oldDebt(c); } }),
    submit: async f => { const p = f.phone.replace(/\D/g, '').length > 3 ? f.phone.trim() : ''; await rpc('save_customer', { p: { id, name: f.name, phone: p, address: f.address, debt_limit: f.debt_limit.trim() === '' ? null : digits(f.debt_limit) } }); toast('Saqlandi'); refresh(); } });
};
const changeDue = (x, c) => modal(`${c.name}: qaytarish sanasi`, html`<p>${dmy(day(x.at))} dagi qarz, qolgani <strong>${som(x.left)}</strong></p>${field('Yangi sana', 'due', `type="date" required value="${x.due_on}"`)}${x.manual && x.left === x.amount && html`<button type="button" class="btn ghost-bad" data-del>${icon('trash-2')} Xato yozilgan, o'chirish</button>`}`, {
  init: (d, done) => { const b = $('[data-del]', d); if (b) b.onclick = async () => { if (await confirmBox("Qarzni o'chirish", `${som(x.amount)} qarz ro'yxatdan olinadi.`, "O'chirish")) attempt(async () => { await rpc('delete_debt', { p_id: x.id }); done(true); refresh(); }); }; },
  submit: async f => { await rpc('set_debt_due', { p_debt: x.id, p_due: f.due }); toast("Sana o'zgardi"); refresh(); } });
const oldDebt = c => { const id = uid(); modal(`${c.name}: eski qarz`, html`<p class="muted">DashPosdan oldin, daftarda qolgan qarz uchun. Savdo va foydaga qo'shilmaydi.</p>${field('Summa', 'amount', 'data-money inputmode="numeric" required')}${field('Qaytarish sanasi', 'due_on', `type="date" required value="${addDays(today(), me.settings.debt_days)}"`)}${field('Izoh', 'note', 'maxlength="200"')}`, { submit: async f => { if (!digits(f.amount)) throw invalid('Summani yozing'); await rpc('add_debt', { p: { ...f, id, customer_id: c.id, amount: digits(f.amount) } }); toast('Qarz yozildi'); refresh(); } }); };

// ── Xarajatlar ──
const ef = { from: today().slice(0, 8) + '01', to: today() }; let ex;
const TYPES = { korxona: 'Korxona', soliq: 'Soliq', texnika: 'Texnika' };
const liveCats = () => ex.cats.filter(c => !c.deleted);
async function expensesPage(live) {
  const r = await rpc('list_expenses', { p_from: ef.from, p_to: ef.to }); if (!live()) return; ex = r; const name = Object.fromEntries(r.cats.map(c => [c.id, c.name])), sum = id => r.rows.filter(x => !id || x.cat_id === id).reduce((s, x) => s + x.amount, 0);
  put('#page', html`<div class="head"><h1>Xarajatlar</h1><button class="btn" data-act="cat">${icon('plus')} Bo'lim</button><button class="btn primary" data-act="expense" ${!liveCats().length && 'disabled'}>${icon('plus')} Xarajat</button></div><div class="filters">${period(ef)}<strong>Jami: ${som(sum())}</strong></div>
    <div class="two"><section class="panel"><h2>Bo'limlar</h2>${table([{ t: 'Nomi', c: 'main', f: c => html`${c.name}<small>${[TYPES[c.type], c.phone, c.person].filter(Boolean).join(', ')}</small>` }, { t: 'Davr uchun', c: 'num', f: c => som(sum(c.id)) }, { t: '', c: 'act', f: c => c.deleted ? html`<span class="tag">o'chirilgan</span>` : html`<button class="btn" data-act="cat" data-id="${c.id}">Tahrirlash</button>` }], r.cats, "Avval bo'lim qo'shing: ijara, soliq, ta'minotchi")}</section>
    <section class="panel"><h2>Chiqimlar</h2>${table([{ t: "Bo'lim", c: 'main', f: x => html`${name[x.cat_id]}<small>${[x.shift_id && 'kassadan', x.note].filter(Boolean).join(', ')}</small>` }, { t: 'Sana', f: x => dmy(x.spent_on) }, { t: 'Summa', c: 'num', f: x => som(x.amount) }, { t: '', c: 'act', f: x => html`<button class="btn" data-act="expense" data-id="${x.id}">Tahrirlash</button> <button class="btn ghost-bad" data-act="delexp" data-id="${x.id}" aria-label="O'chirish">${icon('trash-2')}</button>` }], r.rows, "Bu davrda xarajat yo'q")}</section></div>`); bindFilters(ef);
}
function editCat({ id }) {
  const c = ex.cats.find(x => x.id === id) || { type: 'korxona', name: '', phone: '', person: '' };
  modal(id ? "Bo'limni tahrirlash" : "Yangi bo'lim", html`${field('Nomi', 'name', `required maxlength="120" value="${attr(c.name)}"`)}${select('Turi', 'type', TYPES, c.type)}${field('Telefon', 'phone', `inputmode="tel" value="${attr(c.phone)}"`)}${field("Mas'ul shaxs", 'person', `value="${attr(c.person)}"`)}${id && html`<button type="button" class="btn ghost-bad" data-del>${icon('trash-2')} Bo'limni o'chirish</button>`}`, { submit: async f => { await rpc('save_expense_cat', { p: { id, ...f } }); toast('Saqlandi'); refresh(); }, init: (d, done) => { if (id) $('[data-del]', d).onclick = async () => { if (await confirmBox("Bo'limni o'chirish", `${c.name} yangi xarajatlar uchun yopiladi. Eski chiqimlari hisobotda qoladi.`, "O'chirish")) attempt(async () => { await rpc('delete_expense_cat', { p_id: id }); done(true); refresh(); }); }; } });
}
function editExpense({ id: old }) {
  const x = ex.rows.find(y => y.id === old), id = old || uid(), till = Object.fromEntries(ex.shifts.map(s => ['s' + s.id, `Kassadan: ${s.seller} smenasi`])), cats = ex.cats.filter(c => !c.deleted || c.id === x?.cat_id);
  modal(x ? 'Xarajatni tahrirlash' : 'Yangi xarajat', html`${select("Bo'lim", 'cat_id', Object.fromEntries(cats.map(c => [c.id, c.name])), x?.cat_id)}${field('Summa', 'amount', `data-money inputmode="numeric" required value="${x ? money(x.amount) : ''}"`)}${field('Sana', 'spent_on', `type="date" required value="${x?.spent_on || today()}" max="${today()}"`)}${!x && ex.shifts.length > 0 && select('Pul qayerdan olindi', 'till', { '': 'Boshqa joydan (kassaga tegmaydi)', ...till })}${field('Izoh', 'note', `maxlength="300" value="${attr(x?.note)}"`)}`, { submit: async ({ till: t, ...f }) => { await rpc(x ? 'edit_expense' : 'add_expense', { p: { ...f, id, amount: digits(f.amount), ...(!x && { shift_id: t ? t.slice(1) : null }) } }); toast('Xarajat saqlandi'); refresh(); } });
}

// ── Sotuvchilar, smenalar, tarix ──
async function sellersPage(live) {
  const r = await rpc('list_sellers'); if (!live()) return; sellers = r;
  put('#page', html`<div class="head"><h1>Sotuvchilar</h1><button class="btn primary" data-act="seller">${icon('plus')} Sotuvchi</button></div><section class="panel">${table([{ t: 'Ism', c: 'main', f: s => html`${s.name} ${s.blocked && html`<span class="tag bad">bloklangan</span>`}` }, { t: 'Bugungi savdo', c: 'num', f: s => som(s.today) }, { t: 'Ulushi', c: 'num', f: s => `${qty(s.percentage)}% = ${som(s.today * s.percentage / 100)}` }, { t: '', c: 'act', f: s => html`<button class="btn" data-act="seller" data-id="${s.id}">Tahrirlash</button>` }], r, "Kassaga kirish uchun kamida bitta sotuvchi qo'shing")}</section>`);
}
function editSeller({ id }) {
  const s = sellers.find(x => x.id === id) || { name: '', percentage: 0 };
  modal(id ? 'Sotuvchini tahrirlash' : 'Yangi sotuvchi', html`${field('Ism', 'name', `required maxlength="80" value="${attr(s.name)}"`)}${field('PIN-kod (4 raqam)', 'pin', `inputmode="numeric" pattern="\\d{4}" maxlength="4" autocomplete="off" ${id ? '' : 'required'}`, id ? "O'zgartirmaslik uchun bo'sh qoldiring" : '')}${field('Savdodan ulushi, %', 'percentage', `inputmode="decimal" value="${qty(s.percentage)}"`)}${id && html`<label class="check"><input type="checkbox" name="blocked" ${s.blocked && 'checked'}>Kassaga kirishini bloklash</label><button type="button" class="btn ghost-bad" data-del>${icon('trash-2')} Sotuvchini o'chirish</button>`}`, { submit: async f => { await rpc('save_seller', { p: { id, name: f.name, pin: f.pin, percentage: num(f.percentage), blocked: !!f.blocked } }); toast('Saqlandi'); refresh(); }, init: (d, done) => { if (id) $('[data-del]', d).onclick = async () => { if (await confirmBox("Sotuvchini o'chirish", `${s.name} kassaga kira olmaydi. Eski savdolari saqlanadi.`, "O'chirish")) attempt(async () => { await rpc('delete_seller', { p_id: id }); done(true); refresh(); }); }; } });
}
async function shiftsPage(live) {
  const r = await rpc('list_shifts'); if (!live()) return;
  put('#page', html`<div class="head"><h1>Smenalar</h1></div><section class="panel">${table([{ t: 'Sotuvchi', c: 'main', f: s => html`${s.seller}<small>${s.note}</small>` }, { t: 'Ochildi', f: s => when(s.opened_at) }, { t: 'Yopildi', f: s => s.closed_at ? when(s.closed_at) : html`<span class="tag">ochiq</span>` }, { t: 'Savdo', c: 'num', f: s => som(s.sales) }, { t: "Kassada bo'lishi kerak", c: 'num', f: s => som(s.expected) }, { t: 'Farq', c: 'num', f: s => { if (!s.closed_at) return '-'; const d = s.counted_cash - s.expected; return html`<b class="${d < 0 ? 'bad-t' : 'good'}">${d > 0 && '+'}${d < 0 && '-'}${som(Math.abs(d))}</b>`; } }], r, "Smenalar kassada ochiladi")}</section>`);
}
const mf = { from: addDays(today(), -6), to: today(), kind: '', search: '' };
async function movesPage(live) {
  const r = await rpc('list_moves', { p: { ...mf, page } }); if (!live()) return;
  put('#page', html`<div class="head"><h1>Ombor tarixi</h1></div><div class="filters"><input type="search" data-f="search" placeholder="Mahsulot, keyin Enter" aria-label="Qidirish" value="${mf.search}">${period(mf)}<select data-f="kind" aria-label="Amal"><option value="">Barcha amallar</option>${Object.entries(MOVES).map(([k, t]) => html`<option value="${k}" ${k === mf.kind && 'selected'}>${t}</option>`)}</select></div>
    <section class="panel">${table([{ t: 'Mahsulot', c: 'main', f: m => html`${m.name}<small>${m.code}</small>` }, { t: 'Amal', f: m => html`<span class="tag">${MOVES[m.kind]}</span><small>${m.note}</small>` }, { t: "O'zgarish", c: 'num', f: m => { const d = m.after - m.before; return html`<b class="${d < 0 ? 'bad-t' : 'good'}">${d > 0 && '+'}${qty(d)} ${m.unit}</b><small>${qty(m.before)} dan ${qty(m.after)} ga</small>`; } }, { t: 'Kim', f: m => m.actor }, { t: 'Vaqti', f: m => when(m.created_at) }], r.rows)}${pager(page, r.count, 30)}</section>`); bindFilters(mf);
}

// ── Sozlamalar ──
async function settingsPage(live) {
  me = await rpc('my_profile'); if (!live()) return;
  put('#page', html`<div class="head"><h1>Sozlamalar</h1></div>${!me.active && html`<p class="note">Do'kon bloklangan yoki obuna muddati tugagan. Davom ettirish uchun biz bilan bog'laning.</p>`}
    <div class="two"><div class="stack"><section class="panel"><h2>Obuna</h2><div class="in kv"><div><span>Holati</span><b class="${me.active ? 'good' : 'bad-t'}">${me.active ? 'Faol' : 'Faol emas'}</b></div><div><span>Tarif</span><b>${{ oylik: 'Oylik', yillik: 'Yillik', vip: 'VIP' }[me.plan]}, ${{ start: 'Start', advanced: 'Advanced', pro: 'Pro' }[me.tier]}</b></div><div><span>Tugash sanasi</span><b>${me.ends_on ? dmy(me.ends_on) : 'Muddatsiz'}</b></div></div></section>
    <section class="panel"><h2>Kassa qurilmasi</h2><div class="in"><div class="kv"><div><span>Kassa logini</span><b>${me.kassa_email.replace('@' + cfg.kassaDomain, '')}</b></div></div><p class="muted">Kassa planshet yoki telefoniga shu login bilan kiriladi. U boshqaruv panelini ocha olmaydi.</p><button class="btn" data-act="kassapass">${icon('key-round')} Kassa parolini yangilash</button></div></section>
    <section class="panel"><h2>Telegram bot</h2><div class="in"><p>${me.telegram ? 'Ulangan. Kunlik hisobot, kam qoldiq va muddati kelgan qarzlar xabari keladi.' : "Kunlik hisobot va kam qolgan tovarlar haqida xabar oling."}</p><button class="btn" data-act="tg">${icon('send')} ${me.telegram ? 'Boshqa Telegramga ulash' : 'Telegramni ulash'}</button></div></section>
    <section class="panel"><h2>Boshqaruv paroli</h2><div class="in"><button class="btn" data-act="password">${icon('lock')} Parolni o'zgartirish</button></div></section>
    <section class="panel"><h2>Yordam</h2><div class="in"><a class="btn" href="tel:${cfg.supportPhone}">${icon('phone')} ${cfg.supportPhone}</a><a class="btn" href="https://t.me/${cfg.supportTelegram}" target="_blank" rel="noopener">${icon('send')} @${cfg.supportTelegram}</a><a class="btn" href="/qollanma" target="_blank">Qo'llanma</a></div></section></div>
    <section class="panel"><h2>Kassa qoidalari</h2><form class="stack" id="rules" novalidate>${field('Tayyor chegirmalar, %', 'discounts', `value="${me.settings.discounts.map(qty).join(' ')}" placeholder="3 5 10"`, "Kassada tugma bo'lib chiqadi, bo'shliq bilan yozing")}<div class="cols">${field('Eng katta chegirma, %', 'discount_max', `inputmode="decimal" value="${qty(me.settings.discount_max)}"`, "Kassir bundan ko'p bera olmaydi")}${field('Nasiya muddati, kun', 'debt_days', `inputmode="numeric" value="${me.settings.debt_days}"`, "Kassada o'zgartirsa bo'ladi")}${field('Yetkazish narxi', 'delivery_fee', `data-money inputmode="numeric" placeholder="0" value="${money(me.settings.delivery_fee)}"`)}${field('Bepul yetkazish summasi', 'delivery_free', `data-money inputmode="numeric" placeholder="0" value="${money(me.settings.delivery_free)}"`, "Shu summadan boshlab bepul. 0: o'chiq")}</div><label class="check"><input type="checkbox" name="delivery_own" ${me.settings.delivery_own && 'checked'}>Yetkazish haqi do'konga qoladi (kuryerga berilmaydi)</label><button class="btn primary">Saqlash</button></form></section></div>`);
  $('#rules').onsubmit = e => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.target)); attempt(async () => {
    const list = [...new Set((f.discounts.match(/\d+([.,]\d+)?/g) || []).map(num))].sort((a, b) => a - b);
    await rpc('save_settings', { p: { discounts: list, discount_max: num(f.discount_max), debt_days: Math.round(num(f.debt_days)), delivery_fee: digits(f.delivery_fee), delivery_free: digits(f.delivery_free), delivery_own: !!f.delivery_own } }); toast("Saqlandi. Kassaga bir daqiqada yetib boradi."); refresh(); }, $('button', e.target)); };
}
const changePass = () => modal("Parolni o'zgartirish", html`${field('Hozirgi parol', 'old', 'type="password" required autocomplete="current-password"')}${field('Yangi parol', 'pass', 'type="password" required minlength="8" autocomplete="new-password"', 'Kamida 8 ta belgi')}`, { submit: async f => { await checkPassword(f.old); const { error } = await sb.auth.updateUser({ password: f.pass }); if (error) throw invalid("Parol qabul qilinmadi. Uzunroq va boshqacha parol tanlang."); toast("Parol o'zgartirildi"); } });
async function kassaPass() {
  if (!await confirmBox('Kassa parolini yangilash', "Yangi parol yaratiladi. Yangi qurilmalar shu parol bilan ulanadi.", 'Yangilash', false)) return;
  const r = await api(`/stores/${me.store_id}/password`, { role: 'kassa' });
  modal('Yangi kassa paroli', html`<div class="kv"><div><span>Login</span><b>${r.login.replace('@' + cfg.kassaDomain, '')}</b></div><div><span>Parol</span><b>${r.password}</b></div></div><p class="note">Parol faqat hozir ko'rsatiladi. Yozib oling.</p>`, { ok: 'Yozib oldim', cancel: '' });
}
async function telegram() { const c = await rpc('tg_link'); modal('Telegramni ulash', html`<p>Botni ochib "Start" tugmasini bosing. Havola bir marta ishlaydi.</p><a class="btn primary" target="_blank" rel="noopener" href="https://t.me/${cfg.botName}?start=${c}">${icon('send')} Botni ochish</a>`, { ok: '', cancel: 'Yopish' }).then(refresh); }

const A = f => (d, b) => attempt(() => f(d, b), b);
actions({
  go: d => go(d.id), more, theme: () => theme(true), logout, refresh, page: d => { page = +d.p; cur === 'products' ? drawProducts() : cur === 'customers' ? drawCustomers() : refresh(); scrollTo(0, 0); },
  range: d => { rep.from = d.a; rep.to = d.b; refresh(); }, top: d => { rep.top = d.k; put('#top', topList(lastRep)); }, low: () => { pf.show = 'low'; go('products'); },
  show: d => { pf.show = d.k; page = 1; drawProducts(); }, editp: editProduct, receive: A(receive), excel: excelMenu, tools, stocktake: A(stocktake), transfer, labels: () => labels(pf.show !== 'all' || pf.q ? shown : []),
  supplier: editSupplier, purchase: viewPurchase, paysup: paySupplier, courier: editCourier, dcancel: cancelDelivery, taxexport: A(taxExport), fretry: A(fiscalRetry),
  xexport: A(() => save(products.map(p => ({ Kod: p.code, Nomi: p.name, 'Tan narxi': p.cost, 'Sotish narxi': p.price, Birlik: p.unit, Qoldiq: p.stock, Ogohlantirish: p.warning })), 'mahsulotlar')),
  zero: () => modal('Barcha qoldiqni 0 qilish', html`<p>Barcha mahsulotlarning ombordagi soni 0 bo'ladi. Ortga qaytarib bo'lmaydi.</p>${field('Tasdiqlash uchun parolingiz', 'pass', 'type="password" required autocomplete="current-password"')}`, { ok: 'Nollash', danger: true, submit: async f => { await checkPassword(f.pass); toast(`${await rpc('zero_stock')} ta mahsulot nollandi`); refresh(); } }),
  printlow: () => { let b = $('#print'); if (!b) { b = document.createElement('div'); b.id = 'print'; document.body.append(b); } put(b, html`<h1>${me.store}</h1><p class="c">Buyurtma ro'yxati, ${dmy(today())}</p><hr>${products.filter(isLow).map(p => html`<div class="r"><span>${p.name}</span><span>${qty(p.stock)} ${p.unit}</span></div>`)}`); print(); },
  sale: A(viewSale), cdebt: d => { cf.show = d.k; page = 1; drawCustomers(); }, paydebt: payDebt, customer: A(viewCustomer), cat: editCat, expense: editExpense,
  delexp: async d => { if (await confirmBox("Xarajatni o'chirish", 'Bu chiqim hisobotdan olib tashlanadi.', "O'chirish")) attempt(async () => { await rpc('delete_expense', { p_id: d.id }); refresh(); }); },
  seller: editSeller, password: changePass, kassapass: A(kassaPass), tg: A(telegram),
});
sb.auth.getSession().then(({ data }) => data.session ? start().catch(e => { gate(); $('#gate .err').textContent = e.message; }) : gate());
installApp();
