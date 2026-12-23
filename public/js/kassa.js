import { $, $$, html, icon, put, som, money, num, qty, lineSum, isWeight, uid, time, day, addDays, dmy, daysTo, dueText, cfg, connect, rpc, api, signIn, toast, attempt, modal, confirmBox, field, attr, select, actions, theme, printReceipt, scan, installApp, installButton, isInvalid, report, bad, simple, phone9, findPeople, METHODS, DSTATUS } from './common.js';

const sb = connect('kassa');

// ── Xotira: hammasi do'kon bo'yicha alohida ──
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
let bound = read('k_bound', null);
const key = k => `k_${k}_${bound?.store_id}`;
// localStorage diskka bir necha soniya kechikib tushadi: tok o'chsa oxirgi cheklar yo'qolmasin deb ular IndexedDB'ga ham shu zahoti yoziladi
const idb = new Promise((ok, no) => { const q = indexedDB.open('dashpos', 1); q.onupgradeneeded = () => q.result.createObjectStore('kv'); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); }); idb.catch(() => {});
const keep = (k, v) => idb.then(d => { d.transaction('kv', 'readwrite', { durability: 'strict' }).objectStore('kv').put(v, k); }).catch(() => {});
const kept = k => idb.then(d => new Promise((ok, no) => { const q = d.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => ok(q.result || []); q.onerror = () => no(q.error); })).catch(() => []);
/** Ikkinchi nusxada qolgan cheklar navbatga qaytadi. Ortiqcha yuborilsa ham baza bir chekni ikki marta yozmaydi. */
async function restore() {
  const [q, f] = await Promise.all([kept(key('queue')), kept(key('failed'))]), have = new Set([...queue, ...failed].map(s => s.id)), miss = l => l.filter(s => !have.has(s.id));
  if (miss(f).length) { failed = [...miss(f), ...failed]; write('failed', failed); miss(f).forEach(s => have.add(s.id)); }
  if (miss(q).length) { queue = [...miss(q), ...queue]; write('queue', queue); countPending(); tick(); }
}
function write(k, v) {
  const s = JSON.stringify(v); if (k === 'queue' || k === 'failed') keep(key(k), JSON.parse(s));
  try { localStorage.setItem(key(k), s); } catch {
    // Joy tugasa katalog nusxasi o'chadi (serverdan qayta olinadi), savdolar esa saqlanadi
    if (k === 'data') return;
    localStorage.removeItem(key('data')); localStorage.setItem(key(k), s);
  }
}
let data, carts, active, queue, failed, seller = null, allowNeg = {}, online = navigator.onLine, blocked = false, stale = false, stats = null;
const blank = () => ({ items: [], disc: null, dlv: null, cust: null });
const DEF = { discounts: [3, 5, 10], discount_max: 100, nasiya: false, debt_days: 15, delivery_fee: 0, delivery_free: 0, fiscal: 'ochiq' };
const conf = k => data.settings?.[k] ?? DEF[k];
function load() {
  data = read(key('data'), { products: [], customers: [], top: [], since: null });
  full = data.v !== 3; if (full) data = { ...data, customers: [], v: 3 };   // qarz qatorlari yo'q eski nusxa: to'liq qayta olinadi
  carts = read(key('carts'), [blank()]).map(({ discount, delivery: fee, ...c }) => ({ ...blank(), ...c, ...(discount > 0 && { disc: { t: 'sum', v: discount } }), ...(fee > 0 && { dlv: { fee, address: '', deliver_on: day(), deliver_time: '' } }) })); active = 0;
  queue = read(key('queue'), []); failed = read(key('failed'), []); restore(); navigator.storage?.persist?.().catch(() => {});
}
const cart = () => carts[active];
const saveCarts = () => write('carts', carts);
const product = id => data.products.find(p => p.id === id);
/** Server qoldig'i minus hali yuborilmagan cheklar */
let pend = {};
const countPending = () => { pend = {}; for (const s of queue) for (const i of s.items || []) pend[i.product_id] = (pend[i.product_id] || 0) + i.qty; };
const stock = p => Math.round((p.stock - (pend[p.id] || 0)) * 1000) / 1000;
/** Chegirma foizda bo'lsa savat o'zgarganda qayta hisoblanadi; egasi qo'ygan chegaradan oshmaydi */
function totals(c) {
  const sub = c.items.reduce((s, i) => s + lineSum(i.price, i.qty), 0), want = !c.disc ? 0 : c.disc.t === 'pct' ? Math.round(sub * c.disc.v / 100) : c.disc.v, max = Math.floor(sub * conf('discount_max') / 100), discount = Math.min(want, max), cut = want > max && sub > 0;
  const fee = !c.dlv ? 0 : c.dlv.fee ?? (conf('delivery_free') > 0 && sub - discount >= conf('delivery_free') ? 0 : conf('delivery_fee'));
  return { sub, discount, cut, fee, pct: discount && c.disc.t === 'pct' ? cut ? conf('discount_max') : c.disc.v : null, total: sub - discount + fee };
}

// ── Kirish ──
function gate() {
  $('#app').hidden = true; $('#gate').hidden = false; seller = null;
  if (!bound) {
    put('#gate', html`<div><span class="logo"><i></i><b>Dash <em>POS</em></b></span><h1>Qurilmani kassaga ulash</h1><p class="muted">Kassa logini va paroli do'kon egasida: Boshqaruv, Sozlamalar.</p>
      <form id="bind" class="stack">${linkFields()}<p class="err" role="alert"></p><button class="btn primary">Ulash</button></form></div>`);
    $('#bind').onsubmit = bind; return;
  }
  let pin = '', busy = false;
  put('#gate', html`<div class="pin"><span class="logo" style="margin-inline:auto"><i></i><b>Dash <em>POS</em></b></span><h1>${bound.name}</h1><p class="muted">Kassir PIN-kodi</p><div class="dots" aria-hidden="true">${[0, 1, 2, 3].map(() => html`<i></i>`)}</div><p class="err" role="alert"></p>
    <div class="pad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => html`<button data-n="${n}">${n}</button>`)}<button data-n="c" aria-label="Tozalash">${icon('x')}</button><button data-n="0">0</button><button data-n="d" aria-label="O'chirish">${icon('delete')}</button></div>
    <button class="btn" data-act="unbind">Qurilmani uzish</button></div>`);
  const press = async n => {
    if (busy) return; $('#gate .err').textContent = '';
    pin = n === 'c' ? '' : n === 'd' ? pin.slice(0, -1) : (pin + n).slice(0, 4);
    const dots = () => $$('.dots i').forEach((x, i) => x.classList.toggle('on', i < pin.length)); dots();
    if (pin.length < 4) return;
    busy = true; const err = await enter(pin); busy = false; pin = '';
    if (err && $('.dots')) { $('#gate .err').textContent = err; dots(); }
  };
  $('.pad').onclick = e => { const b = e.target.closest('[data-n]'); if (b) press(b.dataset.n); };
  gate.key = e => { if (/^\d$/.test(e.key)) press(e.key); else if (e.key === 'Backspace') press('d'); };
}
const linkFields = () => html`${field('Kassa logini', 'login', 'required autocomplete="username" autocapitalize="none" spellcheck="false"')}${field('Parol', 'password', 'type="password" required autocomplete="current-password"')}`;
async function link(f) {
  const login = f.login.trim().toLowerCase(), no = async m => { await sb.auth.signOut({ scope: 'local' }); throw bad(m); };
  await signIn(login.includes('@') ? login : `${login}@${cfg.kassaDomain}`, f.password);
  const me = await rpc('my_profile');
  if (me.role !== 'kassa') await no("Bu kassa logini emas. Kassa uchun alohida login ishlating.");
  if (bound && me.store_id !== bound.store_id) await no(`Bu boshqa do'konning logini. Bu qurilma ${bound.name} kassasi.`);
  if (!me.active) await no("Do'kon bloklangan yoki obuna muddati tugagan");
  return me;
}
/** Kassa paroli almashsa Supabase eski ulanishni uzadi: savdo davom etadi, cheklar navbatda turadi va qayta ulangach ketadi */
const denied = e => e.code === '42501' || /^PGRST30/.test(e.code);
const cutOff = async () => { const { error } = await sb.auth.refreshSession(); return [400, 401, 403].includes(error?.status); };
const relink = () => modal('Kassani qayta ulash', html`<p>Kassa paroli almashtirilgan. Yangi login va parolni do'kon egasidan oling. Yuborilmagan cheklar joyida turadi.</p>${linkFields()}`, { ok: 'Ulash', cancel: 'Keyinroq', submit: async f => { await link(f); stale = false; toast('Kassa ulandi'); tick(); } });
async function bind(e) {
  e.preventDefault(); const b = $('button', e.target), err = $('.err', e.target); b.disabled = true; err.textContent = '';
  try {
    const me = await link(Object.fromEntries(new FormData(e.target)));
    bound = { store_id: me.store_id, name: me.store }; localStorage.setItem('k_bound', JSON.stringify(bound)); load(); gate();
  } catch (x) { err.textContent = x.message; } finally { b.disabled = false; }
}
const hash = async (pin, salt) => {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const b = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: 200000 }, k, 256);
  return btoa(String.fromCharCode(...new Uint8Array(b)));
};
// Oflayn kirish: faqat shu qurilmada avval onlayn kirgan kassir uchun.
// shortcut: 4 xonali PIN'ni qurilma egallagan odam baribir topa oladi, uzunroq PIN kerak bo'lsa shu yer va save_seller o'zgaradi
async function enter(pin, again) {
  try {
    const r = await rpc('seller_login', { p_pin: pin });
    if (r.error) return r.error;
    const pins = read(key('pins'), {}), salt = uid(); pins[r.id] = { salt, hash: await hash(pin, salt), id: r.id, name: r.name, shift: r.shift }; write('pins', pins);
    open(r);
  } catch (e) {
    const cut = denied(e) && !again && await cutOff();
    if (denied(e) && !again && (!cut || await relink())) return enter(pin, true);
    if (!cut && e.code !== 'NET') return e.message;
    for (const p of Object.values(read(key('pins'), {}))) if (await hash(pin, p.salt) === p.hash) { online = false; open(p); if (!cut) toast("Oflayn rejim. Savdolar internet kelganda yuboriladi."); return; }
    return cut ? 'Avval kassani yangi parol bilan ulang' : "Internet yo'q. Bu PIN shu qurilmada hali ishlatilmagan.";
  }
}
function open(s) {
  seller = { id: s.id, name: s.name, shift: s.shift }; stats = null; sessionStorage.setItem('k_seller', JSON.stringify(seller));
  $('#gate').hidden = true; $('#app').hidden = false; put('#gate', ''); $('#store').textContent = bound.name; put('#who', html`${icon('user')} ${s.name}`);
  countPending(); term = ''; view('sale'); renderGrid(); renderCart(); tick();
  if (!s.shift) openShift(); else focusQ();
}
const lock = () => { sessionStorage.removeItem('k_seller'); gate(); };
const setShift = v => { seller.shift = v; sessionStorage.setItem('k_seller', JSON.stringify(seller)); const p = read(key('pins'), {}); if (p[seller.id]) { p[seller.id].shift = v; write('pins', p); } renderMe(); };
async function unbind() {
  if (queue.length + failed.length) return toast(`${queue.length + failed.length} ta yozuv serverga yetmagan. Avval ularni hal qiling.`, true);
  if (!await confirmBox('Qurilmani uzish', "Qayta ulash uchun kassa logini va paroli kerak bo'ladi.", 'Uzish')) return;
  await sb.auth.signOut({ scope: 'local' }); keep(key('queue'), []); keep(key('failed'), []); ['data', 'carts', 'queue', 'failed', 'pins'].forEach(k => localStorage.removeItem(key(k))); localStorage.removeItem('k_bound'); sessionStorage.removeItem('k_seller'); bound = null; gate();
}

// ── Sinxronlash ──
let busy = false, again = false, full = false;
async function tick() {
  if (!bound || !seller) return; if (busy) { again = true; return; } busy = true;
  try {
    while (queue.length) {
      const s = queue[0];
      if (s.opening) { await sendShift(s); continue; }
      try {
        const r = await rpc('create_sale', { p: s });
        if (s.customer && r.customer_id && r.customer_id !== s.customer.id) { for (const x of queue) if (x.customer?.id === s.customer.id) x.customer.id = r.customer_id; full = true; }   // server shu telefonli eski mijozga yozdi
        for (const i of s.items) { const p = product(i.product_id); if (p) p.stock -= i.qty; }
      } catch (e) { if (!isInvalid(e)) throw e; full = true; failed.push({ ...s, error: e.message }); write('failed', failed); report(`Chek qabul qilinmadi: ${e.message}`); toast(`Chek qabul qilinmadi: ${e.message}`, true); }
      queue.shift(); write('queue', queue); countPending();
    }
    const d = await rpc('kassa_data', { p_since: full ? null : data.since });
    const merge = (old, add) => { const m = new Map(old.map(x => [x.id, x])); add.forEach(x => x.deleted ? m.delete(x.id) : m.set(x.id, x)); return [...m.values()]; };
    data = { v: 3, products: merge(full ? [] : data.products, d.products), customers: merge(full ? [] : data.customers, d.customers), top: d.top, settings: d.settings, couriers: d.couriers, deliveries: d.deliveries, customers_full: d.customers_full, days_left: d.days_left, since: d.now }; full = false; write('data', data);
    if (d.days_left !== null && d.days_left <= 3 && !tick.warned) { tick.warned = true; toast(`Obuna ${d.days_left ? `${d.days_left} kundan keyin` : 'bugun'} tugaydi. Do'kon egasiga ayting.`, true); }
    let changed = false; for (const c of carts) for (const i of c.items) { const p = product(i.product_id); if (p && p.price !== i.price) { i.price = p.price; changed = true; } }
    if (changed) { saveCarts(); renderCart(); }
    stats = await rpc('seller_stats', { p_seller: seller.id });
    online = true; blocked = stale = false;
    if (stats.blocked) { const p = read(key('pins'), {}); delete p[seller.id]; write('pins', p); toast('Hisobingiz bloklangan', true); lock(); return; }
    renderGrid(); if ($('#app').dataset.view === 'me') renderMe(); if ($('#app').dataset.view === 'debts') renderDebts(); if ($('#app').dataset.view === 'dlv') renderDeliveries(); renderTabs();
  } catch (e) { online = false; blocked = e.code === 'PT402'; if (e.code !== 'NET') console.error(e);
    const was = stale; stale = denied(e) && await cutOff();
    if (stale && !was) toast("Kassa paroli almashgan. Sotaverasiz, cheklar qayta ulangach yuboriladi: yuqoridagi Qayta ulang tugmasini bosing.", true);
  }
  finally { busy = false; renderSync(); if (again) { again = false; tick(); } }
}
/** Internetsiz ochilgan smena: server boshqa ochiq smenani qaytarsa, cheklar o'shanga o'tadi */
async function sendShift(s) {
  let v = null; try { v = await rpc('open_shift', { p_id: s.id, p_seller: s.seller_id, p_cash: s.cash, p_at: s.created_at }); } catch (e) { if (!isInvalid(e)) throw e; report(`Smena qabul qilinmadi: ${e.message}`); }
  queue.shift(); for (const x of [...queue, ...failed]) if (x.shift_id === s.id) x.shift_id = v; write('queue', queue); write('failed', failed);
  if (v === s.id) return; const p = read(key('pins'), {}); for (const x of Object.values(p)) if (x.shift?.id === s.id) x.shift = v && { ...x.shift, id: v }; write('pins', p); if (seller.shift?.id === s.id) setShift(v && { ...seller.shift, id: v });
}
function renderSync() {
  const el = $('#sync'), n = queue.filter(s => s.items).length; el.className = 'tag sync ' + (stale || failed.length ? 'bad' : online && !n ? 'ok' : 'warn');
  put(el, stale ? 'Qayta ulang' : failed.length ? `${failed.length} ta chek xato` : n ? `${n} ta chek kutmoqda` : online ? 'Onlayn' : 'Oflayn');
  let b = $('.block'); if (!blocked) b?.remove(); else if (!b) { b = document.createElement('div'); b.className = 'block auth'; put(b, html`<div class="stack"><h1>Do'kon bloklangan yoki obuna tugagan</h1><p>Kassani ochish uchun administratorga yozing. Yuborilmagan cheklar saqlanib turadi.</p><a class="btn primary" href="https://t.me/${cfg.supportTelegram}" target="_blank" rel="noopener">Telegram orqali yozish</a><button class="btn" data-act="sync">Qayta tekshirish</button></div>`); $('#app').append(b); }
}

// ── Mahsulotlar ──
// Topilganlar maydon tozalangandan keyin ham turadi, yangi so'z yozilganda almashadi
let term = '', qt, qc;
const mouse = matchMedia('(pointer: fine)').matches, focusQ = () => { if (mouse && !$('dialog[open]') && $('#app').dataset.view === 'sale') $('#q').focus(); };
const matches = t => { const f = simple(t); return data.products.filter(p => simple(p.name).includes(f) || p.code.toLowerCase().includes(t.toLowerCase())); };
const search = t => { clearTimeout(qt); term = t; renderGrid(); }, clearQ = () => { clearTimeout(qc); $('#q').value = ''; };
function renderGrid() {
  const raw = term; let list = raw ? matches(raw) : data.products;
  $('#found').hidden = !raw; put('#found', raw && html`<span><b>${raw}</b> bo'yicha ${list.length} ta</span><button class="btn" data-act="allgoods">Hammasini ko'rsatish</button>`);
  const rank = new Map(data.top.map((id, i) => [id, i])); list = [...list].sort((a, b) => (rank.get(a.id) ?? 99) - (rank.get(b.id) ?? 99) || a.name.localeCompare(b.name));
  const inCart = Object.fromEntries(cart().items.map(i => [i.product_id, i.qty]));
  put('#grid', html`${list.slice(0, 60).map(p => { const s = stock(p); return html`<button class="tile ${inCart[p.id] && 'in'}" data-act="add" data-id="${p.id}"><span class="n">${p.name}</span>${inCart[p.id] && html`<span class="q">${qty(inCart[p.id])}</span>`}<span class="b"><span class="s ${s <= p.warning && 'low'}">${s <= 0 ? 'Tugagan' : `${qty(s)} ${p.unit}`}</span><span class="p">${money(p.price)}</span></span></button>`; })}
    ${list.length > 60 && html`<p class="more empty">Yana ${list.length - 60} ta. Nomini aniqroq yozing.</p>`}${!list.length && html`<p class="more empty">${raw ? `"${raw}" topilmadi` : data.since ? "Mahsulot yo'q. Egasi boshqaruv panelida qo'shadi." : 'Mahsulotlar yuklanmoqda...'}</p>`}`);
}
async function setQty(p, q) {
  const c = cart(), i = c.items.find(x => x.product_id === p.id), old = i?.qty || 0;
  q = isWeight(p.unit) ? Math.round(q * 1000) / 1000 : Math.round(q);
  if (q > old && q > stock(p) && !allowNeg[p.id]) {
    if (!await confirmBox('Qoldiq yetarli emas', `${p.name}: omborda ${qty(Math.max(0, stock(p)))} ${p.unit}. Baribir sotilsinmi?`, 'Ha, sotish', false)) { renderCart(); return false; }
    allowNeg[p.id] = true;
  }
  if (!(q > 0)) c.items = c.items.filter(x => x !== i); else if (i) i.qty = q; else c.items.push({ product_id: p.id, name: p.name, unit: p.unit, price: p.price, qty: q });
  saveCarts(); renderCart(); renderGrid(); return true;
}
$('#grid').addEventListener('mousedown', e => { if (mouse && e.target.closest('.tile')) e.preventDefault(); });   // kursor qidiruvda qoladi
const add = p => setQty(p, (cart().items.find(x => x.product_id === p.id)?.qty || 0) + 1);
const byCode = code => data.products.find(p => p.code === code.trim());

// ── Savat ──
let discUnit = 'sum';
function sums(c, t) {
  return html`${t.discount > 0 && html`<div class="s"><span>Chegirma${c.disc.t === 'pct' && ` ${qty(t.pct)}%`}${t.cut && html` <small class="bad-t">ruxsat ${qty(conf('discount_max'))}% gacha</small>`}</span><b>-${money(t.discount)}</b></div>`}${c.dlv && html`<div class="s"><span>Yetkazish</span><b>${t.fee ? money(t.fee) : 'bepul'}</b></div>`}<div class="r"><span>Jami</span><span class="total">${som(t.total)}</span></div>`;
}
function renderCart() {
  const c = cart(), t = totals(c), n = c.items.length, d = c.disc, unit = d?.t || discUnit;
  put('#cart', html`<div class="carts">${carts.map((x, i) => html`<button class="c" data-act="pick" data-i="${i}" aria-pressed="${i === active}">${i + 1}-savat${x.items.length > 0 && html` (${x.items.length})`}</button>`)}${carts.length < 4 && html`<button class="icon-btn" data-act="newcart" aria-label="Yangi savat">${icon('plus')}</button>`}${carts.length > 1 && html`<button class="icon-btn" data-act="delcart" aria-label="Shu savatni yopish">${icon('x')}</button>`}</div>
    <div class="lines">${c.items.map((i, k) => html`<div class="line"><span class="n">${i.name}</span><span class="t">${money(lineSum(i.price, i.qty))}</span><span class="u">${money(i.price)} / ${i.unit}</span><span class="step"><button data-act="step" data-k="${k}" data-d="-1" aria-label="Kamaytirish">${icon(i.qty <= (isWeight(i.unit) ? .1 : 1) ? 'trash-2' : 'minus')}</button><input data-k="${k}" inputmode="decimal" value="${qty(i.qty)}" aria-label="${i.name} miqdori"><button data-act="step" data-k="${k}" data-d="1" aria-label="Ko'paytirish">${icon('plus')}</button></span></div>`)}${!n && html`<p class="empty">Savat bo'sh. Mahsulotni bosing yoki shtrix-kodini skanerlang.</p>`}</div>
    <div class="sum">${n > 0 && html`${conf('discount_max') > 0 && html`<div class="disc" role="group" aria-label="Chegirma">${conf('discounts').filter(x => x <= conf('discount_max')).map(x => html`<button data-act="disc" data-v="${x}" aria-pressed="${d?.t === 'pct' && d.v === x}">${qty(x)}%</button>`)}<span class="own"><input id="disc" inputmode="${unit === 'pct' ? 'decimal' : 'numeric'}" ${unit === 'sum' && 'data-money'} value="${d ? unit === 'pct' ? qty(d.v) : money(d.v) : ''}" placeholder="Chegirma" aria-label="Chegirma miqdori"><button data-act="discunit" aria-label="Foiz yoki so'm">${unit === 'pct' ? '%' : "so'm"}</button></span></div>`}
      <button class="dlv" data-act="delivery">${icon('truck')}${c.dlv ? html`<span><b>${c.cust?.name}</b>, ${dueText(c.dlv.deliver_on).toLowerCase()} ${c.dlv.deliver_time}<br>${c.dlv.address}</span>` : html`<span>Yetkazib berish</span>`}${icon('chevron-right')}</button>`}
      <div id="sums">${sums(c, t)}</div>
      <div class="go"><button class="btn" data-act="clear" aria-label="Savatni tozalash" ${!n && 'disabled'}>${icon('trash-2')}</button><button class="btn sell" data-act="pay" ${!n && 'disabled'}>To'lov</button></div></div>`);
  bar(); renderTabs();
}
const bar = () => { const n = cart().items.length; $('#bar').hidden = !n; put('#bar', html`<span>${n} xil mahsulot</span><span>${som(totals(cart()).total)}</span>`); };
function setDisc(v, unit = cart().disc?.t || discUnit) { cart().disc = v > 0 ? { t: unit, v: unit === 'pct' ? Math.min(100, v) : Math.round(v) } : null; saveCarts(); }
$('#cart').addEventListener('input', e => {
  if (e.target.id !== 'disc') return; const unit = cart().disc?.t || discUnit; discUnit = unit;
  setDisc(unit === 'pct' ? num(e.target.value) : num(e.target.value.replace(/\D/g, '')), unit); put('#sums', sums(cart(), totals(cart()))); $$('.disc [data-act=disc]').forEach(b => b.setAttribute('aria-pressed', cart().disc?.t === 'pct' && cart().disc.v === +b.dataset.v)); bar();
});
$('#cart').addEventListener('change', e => { const k = e.target.dataset.k; if (k === undefined) return; const i = cart().items[k], p = product(i.product_id); if (p) setQty(p, num(e.target.value)); });
const pick = i => { active = i; renderCart(); renderGrid(); };
function dropCart() { if (carts.length > 1) carts.splice(active, 1); else carts[0] = blank(); active = Math.max(0, Math.min(active, carts.length - 1)); allowNeg = {}; discUnit = 'sum'; saveCarts(); renderCart(); renderGrid(); }

// ── Mijoz tanlash: avval ro'yxatdan qidiriladi, topilmasa yangi yoziladi ──
const customer = id => data.customers.find(x => x.id === id);
const openDebts = c => (c?.debts || []).filter(d => d.left > 0 && !d.cod);
const owes = c => openDebts(c).reduce((s, d) => s + d.left, 0);
const lateSum = c => openDebts(c).filter(d => daysTo(d.due_on) < 0).reduce((s, d) => s + d.left, 0);
const nearest = c => openDebts(c).map(d => d.due_on).sort()[0] || '9999';
const debtNote = c => { const o = owes(c), l = lateSum(c); return html`${o > 0 && html`<span class="bad-t">${l > 0 ? `Muddati o'tgan qarzi ${money(l)}${o > l ? `, jami ${money(o)}` : ''}` : `Qarzi ${money(o)}, muddati ${dmy(nearest(c))}`}</span>`}`; };
function picker(host, { chosen, onChange = () => {}, wantDebt = () => false }) {
  let cur = chosen || null, fresh = false, q = '', n = { name: '', phone: '+998' };
  const dup = () => { const p = phone9(n.phone), s = simple(n.name.trim()); return data.customers.filter(c => (p && phone9(c.phone) === p) || (s && simple(c.name) === s)).slice(0, 3); };
  const found = () => { const l = findPeople(data.customers, q); return (q.trim() ? l : wantDebt() ? l.filter(c => owes(c) > 0) : []).sort((a, b) => nearest(a).localeCompare(nearest(b)) || a.name.localeCompare(b.name)).slice(0, 6); };
  const rowOf = c => html`<button type="button" data-c="${c.id}"><b>${c.name}</b> <span class="muted">${c.phone}</span>${owes(c) > 0 && html`<br>${debtNote(c)}`}</button>`;
  const list = () => put($('[data-list]', host), fresh ? html`${dup().length > 0 && html`<p class="note">Ro'yxatda bor, shu odam bo'lsa tanlang:</p>`}${dup().map(rowOf)}` : html`${found().map(rowOf)}<button type="button" data-new>${icon('plus')} Yangi mijoz${q.trim() && `: ${q.trim()}`}</button>`);
  const draw = () => {
    if (cur) put(host, html`<div class="who"><div><b>${cur.name}</b> <span class="muted">${cur.phone}</span>${customer(cur.id) ? html`<br>${debtNote(customer(cur.id))}` : html` <span class="tag">yangi</span>`}</div><button type="button" class="btn" data-drop>Almashtirish</button></div>`);
    else if (fresh) put(host, html`<div class="cols"><label class="field">Mijoz ismi<input data-n="name" maxlength="120" autocomplete="off" value="${n.name}"></label><label class="field">Telefon<input data-n="phone" inputmode="tel" maxlength="30" value="${n.phone}"></label></div><div class="sugg" data-list></div><button type="button" class="btn" data-back>Ro'yxatdan qidirish</button>`);
    else put(host, html`<label class="field">Mijoz<input type="search" data-q autocomplete="off" placeholder="Ismi yoki telefoni bo'yicha qidiring" value="${q}"></label><div class="sugg" data-list></div>`);
    if (!cur) list();
  };
  const take = c => { cur = c && { id: c.id, name: c.name, phone: c.phone, address: c.address || '' }; draw(); onChange(cur); };
  host.addEventListener('input', e => { const k = e.target.dataset.n; if (k) n[k] = e.target.value; else if ('q' in e.target.dataset) q = e.target.value; else return; e.stopPropagation(); list(); });
  host.addEventListener('keydown', e => { if (e.key !== 'Enter') return; e.preventDefault(); if ('q' in e.target.dataset) { const l = found(); if (q.trim() && l.length === 1) take(l[0]); } });
  host.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.c) take(customer(b.dataset.c)); else if ('drop' in b.dataset) take(null); else if ('back' in b.dataset) { fresh = false; draw(); }
    else if ('new' in b.dataset) { fresh = true; if (/\d{5}/.test(q.replace(/\D/g, ''))) n.phone = q.trim(); else n.name = q.trim(); draw(); $('[data-n=name]', host).focus(); }
  });
  draw();
  return { redraw: draw, get(need) {
    if (cur) return cur;
    const name = n.name.trim();
    if (!fresh || !name) { if (need) throw bad(fresh ? 'Mijoz ismini yozing' : "Mijozni ro'yxatdan tanlang yoki yangisini qo'shing"); return null; }
    const digits = n.phone.replace(/[^\d+]/g, ''), phone = digits.replace(/\D/g, '').length > 3 ? digits : '';
    if (phone && !phone9(phone)) throw bad("Telefon raqami to'liq emas"); const same = phone && data.customers.find(c => phone9(c.phone) === phone9(phone));
    if (same) throw bad(`Bu telefon ro'yxatda bor: ${same.name}. O'shani tanlang.`);
    if (data.customers_full) throw bad("Tarifdagi mijozlar soni tugadi. Do'kon egasiga ayting.");
    cur = { id: uid(), name, phone, address: '' }; return cur;
  } };
}

// ── Yetkazish ma'lumoti ──
function delivery() {
  const c = cart(), old = c.dlv, t0 = day(), t = totals({ ...c, dlv: { fee: null } }); let who;
  modal('Yetkazib berish', html`<div class="stack" data-cust></div>${field('Manzil', 'address', `required maxlength="300" value="${attr(old?.address)}" placeholder="Ko'cha, uy, mo'ljal"`)}<div class="cols">${field('Qaysi kuni', 'deliver_on', `type="date" required min="${t0}" value="${old && old.deliver_on > t0 ? old.deliver_on : t0}"`)}${field('Soat', 'deliver_time', `type="time" value="${attr(old?.deliver_time)}"`)}${field('Yetkazish haqi', 'fee', `data-money inputmode="numeric" placeholder="0" value="${(old?.fee ?? t.fee) ? money(old?.fee ?? t.fee) : ''}"`)}${select('Kuryer', 'courier_id', { '': 'Keyin tanlanadi', ...Object.fromEntries((data.couriers || []).map(x => [x.id, x.name])) }, old?.courier_id || '')}</div>${field('Izoh', 'note', `maxlength="300" value="${attr(old?.note)}"`)}${old && html`<button type="button" class="btn ghost-bad" data-rm>Yetkazishsiz sotish</button>`}`, {
    init: (d, done) => {
      who = picker($('[data-cust]', d), { chosen: c.cust, onChange: x => { const a = $('[name=address]', d); if (x?.address && !a.value) a.value = x.address; } });
      if (old) $('[data-rm]', d).onclick = () => { c.dlv = null; saveCarts(); done(); renderCart(); };
    },
    submit: f => {
      c.cust = who.get(true); if (!c.cust.phone) { const p = c.cust; c.cust = null; throw bad(`${p.name}: telefoni yo'q. Kuryer bog'lana olishi uchun telefoni bor mijozni tanlang.`); }
      const fee = num(f.fee.replace(/\D/g, '')); c.dlv = { address: f.address.trim(), deliver_on: f.deliver_on, deliver_time: f.deliver_time, courier_id: f.courier_id || null, note: f.note.trim(), fee: fee === t.fee ? null : fee }; saveCarts(); renderCart();
    },
  });
}

// ── To'lov ──
function pay() {
  const c = cart(), t = totals(c), total = t.total; if (!c.items.length) return;
  if (c.dlv && (!c.dlv.address || !c.cust)) return delivery();
  const kinds = Object.fromEntries(Object.entries(METHODS).filter(([k]) => k !== 'debt' || conf('nasiya'))), types = { ...(c.dlv && { cod: 'Yetkazganda' }), ...kinds, mix: 'Aralash' }; let method = Object.keys(types)[0], who;
  const t0 = day(), quick = [...new Set([total, ...[10000, 50000, 100000, 200000].map(x => Math.ceil(total / x) * x)])].slice(0, 4);
  modal("To'lov", html`<div class="pay-total">${som(total)}</div><div class="seg" role="group" aria-label="To'lov turi">${Object.entries(types).map(([k, v]) => html`<button type="button" data-m="${k}">${v}</button>`)}</div><div class="stack" data-body></div><div class="stack" data-cust></div>
    <div class="stack" data-due hidden><div class="quick">${[7, 15, 30].map(x => html`<button type="button" class="btn" data-days="${x}">${x} kun</button>`)}</div><div class="cols">${field('Necha kunga', 'days', `inputmode="numeric" value="${conf('debt_days')}"`)}${field('Qaytarish sanasi', 'due_on', `type="date" min="${t0}" max="${addDays(t0, 365)}" value="${addDays(t0, conf('debt_days'))}"`)}</div></div>`, {
    ok: 'Sotish', cancel: '', init: d => {
      const body = $('[data-body]', d), val = n => num(($(`[name=${n}]`, d)?.value || '').replace(/\D/g, ''));
      const parts = () => method === 'mix' ? Object.fromEntries($$('[data-part]', d).map(x => [x.dataset.part, num(x.value.replace(/\D/g, ''))])) : method === 'cod' ? { debt: total } : method === 'debt' ? { cash: val('down'), debt: total - val('down') } : { [method]: total };
      const credit = () => method !== 'cod' && (method === 'debt' || parts().debt > 0);
      const calc = () => {
        const out = $('.change', d), say = (l, v, k) => put(out, html`<span>${l}</span><span class="${k}">${som(v)}</span>`);
        if (method === 'cash') { const g = val('received'); g < total ? say('Yetmayapti', total - g, 'bad-t') : say('Qaytim', g - total, 'good'); }
        if (method === 'debt') say('Qarzga yoziladi', total - val('down'), 'bad-t');
        if (method === 'mix') { const r = total - Object.values(parts()).reduce((a, b) => a + b, 0); r ? say(r > 0 ? 'Qoldi' : 'Ortiqcha', Math.abs(r), 'bad-t') : say("To'liq", 0, 'good'); }
        $('[data-due]', d).hidden = !credit();
      };
      const setDue = v => { $('[name=due_on]', d).value = v; $('[name=days]', d).value = daysTo(v); chips(); }, chips = () => $$('[data-days]', d).forEach(b => b.setAttribute('aria-pressed', b.dataset.days === $('[name=days]', d).value));
      const draw = () => {
        $$('[data-m]', d).forEach(b => b.setAttribute('aria-pressed', b.dataset.m === method));
        put(body, method === 'cash' ? html`${field('Mijoz berdi', 'received', `data-money inputmode="numeric" value="${money(total)}"`)}<div class="quick">${quick.map(x => html`<button type="button" class="btn" data-q="${x}">${money(x)}</button>`)}</div><div class="change"></div>`
          : method === 'mix' ? html`<div class="cols">${Object.entries(kinds).map(([k, v]) => html`<label class="field">${v}<input data-money data-part="${k}" inputmode="numeric" placeholder="0"></label>`)}</div><div class="change"></div>`
          : method === 'debt' ? html`${field("Hozir naqd to'laydi", 'down', 'data-money inputmode="numeric" placeholder="0"')}<div class="change"></div>`
          : method === 'cod' ? html`<p>${som(total)} ni kuryer mijozdan oladi. Pul kassaga topshirilganda Yetkazish bo'limida belgilanadi.</p>` : '');
        calc(); who.redraw(); if (method === 'cash' && matchMedia('(pointer: fine)').matches) $('[name=received]', d).select();
      };
      who = picker($('[data-cust]', d), { chosen: c.cust, wantDebt: () => conf('nasiya') && (method === 'debt' || method === 'mix') });
      $('[data-cust]', d).hidden = !!c.dlv;   // yetkazishda mijoz oldin tanlangan
      d.addEventListener('click', e => {
        const m = e.target.closest('[data-m]'), q = e.target.closest('[data-q]'), n = e.target.closest('[data-days]');
        if (m && m.dataset.m !== method) { method = m.dataset.m; draw(); } if (q?.dataset.q) { $('[name=received]', d).value = money(q.dataset.q); calc(); } if (n) setDue(addDays(t0, +n.dataset.days));
      });
      d.addEventListener('input', e => { if (e.target.name === 'days') { const n = Math.min(365, num(e.target.value)); $('[name=due_on]', d).value = n >= 0 ? addDays(t0, n) : ''; chips(); } else if (e.target.name === 'due_on' && e.target.value) { $('[name=days]', d).value = daysTo(e.target.value); chips(); } else calc(); });
      draw(); chips(); pay.state = () => ({ parts: parts(), credit: credit() });
    },
    submit: f => {
      const { parts, credit } = pay.state(), cod = method === 'cod', received = method === 'cash' ? num(f.received.replace(/\D/g, '')) : 0, debt = parts.debt || 0;
      if (method === 'cash' && received < total) throw bad('Berilgan summa yetarli emas');
      if (debt < 0 || (method === 'debt' && !debt)) throw bad("Hozir beriladigan pul chek summasidan kam bo'lsin");
      if (Object.values(parts).reduce((a, b) => a + b, 0) !== total) throw bad("Summalar yig'indisi jamiga teng emas");
      let k = who.get(debt > 0);
      if (credit) {
        if (!f.due_on || daysTo(f.due_on) < 0 || daysTo(f.due_on) > 365) throw bad('Qaytarish sanasi bugundan 1 yilgacha bo\'lsin');
        const x = customer(k.id); if (x?.limit != null && x.debt + debt > x.limit) throw bad(`${x.name}: qarz chegarasi ${som(x.limit)}. Yana ${som(Math.max(0, x.limit - x.debt))} berish mumkin.`);
        k = { ...k, due_on: f.due_on };
      }
      if (c.dlv) k = { ...k, address: c.dlv.address };
      finish({ id: uid(), created_at: new Date().toISOString(), seller_id: seller.id, shift_id: seller.shift?.id || null, delivery: t.fee, discount: t.discount, discount_pct: t.pct, pay: parts, cod, customer: k,
        delivery_info: c.dlv && { ...c.dlv, deliver_on: c.dlv.deliver_on < t0 ? t0 : c.dlv.deliver_on }, items: c.items.map(({ product_id, qty: q, price }) => ({ product_id, qty: q, price })) }, { ...t, items: c.items, received });
    },
  });
}
function finish(sale, info) {
  queue.push(sale);
  try { write('queue', queue); } catch { queue.pop(); throw bad("Qurilma xotirasi to'la, chek saqlanmadi. Internetni tekshirib qayta urining."); }
  const k = sale.customer, debt = sale.pay.debt || 0;
  if (k) {
    let x = customer(k.id); if (!x) data.customers.push(x = { id: k.id, name: k.name, phone: k.phone, address: k.address || '', debt: 0, debts: [], limit: null });
    if (debt) { x.debt += debt; x.debts = [...(x.debts || []), { id: sale.id, at: sale.created_at, amount: debt, left: debt, due_on: k.due_on || sale.delivery_info?.deliver_on, cod: sale.cod }]; } write('data', data);
  }
  countPending(); const r = { ...sale, ...sale.pay, store: bound.name, seller: seller.name, customer: k?.name, due_on: k?.due_on, address: sale.delivery_info?.address, items: info.items, subtotal: info.sub, discount: info.discount, total: info.total, received: info.received };
  clearQ(); term = ''; dropCart(); view('sale'); tick(); last = r;
  const fiscal = conf('fiscal') === 'ochiq' ? null : getFiscal(sale.id).then(x => { r.fiscal = x; r.unfiscal = !x; }), print = async () => { await fiscal; printReceipt(r); };
  if (autoPrint()) setTimeout(print, 50); else setTimeout(() => modal('Savdo saqlandi', html`<div class="pay-total">${som(r.total)}</div>${r.received > r.total && html`<div class="change"><span>Qaytim</span><span class="good">${som(r.received - r.total)}</span></div>`}${r.debt > 0 && html`<p>${r.cod ? `${dueText(sale.delivery_info.deliver_on)} yetkaziladi, pulini kuryer oladi.` : `${r.customer}: ${som(r.debt)} qarz, ${dmy(r.due_on)} gacha.`}</p>`}`, { ok: 'Yangi savdo', cancel: 'Chek chiqarish' }).then(v => { if (!v) print(); focusQ(); }), 50);
}
let last = null;
const wait = ms => new Promise(r => setTimeout(r, ms));
/** Fiskal chek natijasi: ko'pi bilan 10 soniya kutiladi, savdo bunga bog'liq emas */
async function getFiscal(id) {
  const stop = Date.now() + 10000;
  while (queue.some(s => s.id === id)) { if (Date.now() > stop || !navigator.onLine) return null; await wait(250); }
  const r = await Promise.race([api(`/fiscal/${id}`).catch(() => null), wait(Math.max(0, stop - Date.now()))]);
  return r?.status === 'tayyor' ? { ...r.result, mode: r.mode } : null;
}
const autoPrint = () => (localStorage.getItem('k_print') ?? (matchMedia('(pointer: fine)').matches ? '1' : '0')) === '1';

// ── Qarzlar ──
let dfilter = 'all';
const DF = { all: ['Hammasi', () => true], late: ["Muddati o'tgan", c => lateSum(c) > 0], today: ['Bugun', c => openDebts(c).some(d => daysTo(d.due_on) === 0)] };
function renderDebts() {
  if (!$('#dq')) { put('#debts', html`<div class="find"><label>${icon('search')}<input id="dq" type="search" placeholder="Mijoz ismi yoki telefoni" aria-label="Mijoz qidirish"></label></div><div class="over" id="dh"></div><div class="list" id="dl"></div>`); $('#dq').oninput = renderDebts; }
  const all = data.customers.filter(c => owes(c) > 0), list = findPeople(all, $('#dq').value).filter(DF[dfilter][1]).sort((a, b) => nearest(a).localeCompare(nearest(b)) || owes(b) - owes(a));
  put('#dh', html`<div class="seg">${Object.entries(DF).map(([k, [t, f]]) => html`<button data-act="dfilter" data-k="${k}" aria-pressed="${k === dfilter}">${t} ${all.filter(f).length}</button>`)}</div><span>Jami <b>${som(all.reduce((s, c) => s + owes(c), 0))}</b></span>`);
  put('#dl', list.length ? list.slice(0, 100).map(c => html`<div class="row"><button class="open" data-act="debtor" data-id="${c.id}"><b>${c.name}</b><span class="muted">${c.phone}</span><span class="tag ${daysTo(nearest(c)) < 0 ? 'bad' : daysTo(nearest(c)) === 0 && 'warn'}">${dueText(nearest(c))}</span></button><b class="bad-t">${money(owes(c))}</b><button class="btn" data-act="paydebt" data-id="${c.id}">To'lash</button></div>`) : html`<p class="empty">${all.length ? 'Topilmadi' : "Qarzdor mijoz yo'q"}</p>`);
}
function debtor({ id }) {
  const c = customer(id);
  modal(c.name, html`${c.phone && html`<a class="btn" href="tel:${c.phone}">${icon('phone')} ${c.phone}</a>`}<div class="kv">${openDebts(c).sort((a, b) => a.due_on.localeCompare(b.due_on)).map(d => html`<div><span>${dmy(day(d.at))} da ${money(d.amount)} olgan<br><small class="${daysTo(d.due_on) < 0 ? 'bad-t' : 'muted'}">qaytarish: ${dmy(d.due_on)}${daysTo(d.due_on) < 0 && `, ${dueText(d.due_on)}`}</small></span><b>${money(d.left)}</b></div>`)}<div class="sumline"><span>Jami qarz</span><b>${som(owes(c))}</b></div></div>`, { ok: "Qarz to'lash", cancel: 'Yopish' }).then(v => v && payDebt({ id }));
}
function payDebt({ id }) {
  const c = customer(id), pid = uid(), o = owes(c), l = lateSum(c);
  modal(`${c.name}: qarz to'lovi`, html`<p>Qarz: <strong>${som(o)}</strong></p>${field('Summa', 'amount', `data-money inputmode="numeric" required value="${money(o)}"`)}${l > 0 && l < o && html`<div class="quick"><button type="button" class="btn" data-a="${l}">Muddati o'tgani ${money(l)}</button><button type="button" class="btn" data-a="${o}">Hammasi ${money(o)}</button></div>`}<div class="seg">${['cash', 'card', 'visa'].map((k, i) => html`<label class="check"><input type="radio" name="method" value="${k}" ${!i && 'checked'} style="width:22px;min-height:22px">${METHODS[k]}</label>`)}</div><p class="muted">Pul avval muddati eng yaqin qarzni yopadi.</p>`, {
    ok: 'Qabul qilish', init: d => d.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (b) $('[name=amount]', d).value = money(b.dataset.a); }),
    submit: async f => { const a = num(f.amount.replace(/\D/g, '')); if (!(a > 0) || a > o) throw bad(`Summa ${som(o)} dan oshmasin`); if (queue.length) await tick(); await rpc('pay_debt', { p_id: pid, p_customer: id, p_amount: a, p_method: f.method, p_seller: seller.id }); toast(`Qabul qilindi. Qolgan qarz: ${som(o - a)}`); await tick(); renderDebts(); },
  });
}

// ── Yetkazish ro'yxati ──
function renderDeliveries() {
  const wait_ = queue.filter(s => s.delivery_info).length, list = data.deliveries || [], act = list.filter(d => d.status === 'yangi' || d.status === 'yolda'), done = list.filter(d => !act.includes(d));
  const card = d => html`<div class="order ${act.includes(d) || 'done'}"><div class="h"><b>${d.name}</b><span class="tag ${d.status === 'yolda' ? 'warn' : d.status === 'bekor' && 'bad'}">${DSTATUS[d.status]}</span></div>
    <p>${d.address}</p><p class="muted">${[`${dueText(d.deliver_on)} ${d.deliver_time}`.trim(), d.courier && `kuryer ${d.courier}`, d.note].filter(Boolean).join(', ')}</p><p class="muted">${(d.items || []).map(i => `${i.name} ${qty(i.qty)} ${i.unit}`).join(', ')}</p>
    <div class="h"><span>${d.due > 0 ? 'Mijozdan olinadi' : act.includes(d) ? "To'langan" : 'Chek'}</span><b>${som(d.due > 0 ? d.due : d.total)}</b></div>
    ${act.includes(d) && html`<div class="quick">${d.phone && html`<a class="btn" href="tel:${d.phone}" aria-label="Qo'ng'iroq">${icon('phone')}</a>`}<button class="btn ghost-bad" data-act="dstep" data-id="${d.id}" data-s="bekor">Bekor</button>${d.status === 'yangi' && html`<button class="btn" data-act="dstep" data-id="${d.id}" data-s="yolda">Kuryerga berish</button>`}<button class="btn primary" data-act="dstep" data-id="${d.id}" data-s="yetkazildi">Yetkazildi</button></div>`}</div>`;
  put('#dlv', html`<div class="orders"><h1>Yetkazish</h1>${wait_ > 0 && html`<p class="note">${wait_} ta buyurtma internet kelganda shu yerda ko'rinadi.</p>`}${act.map(card)}${!act.length && html`<p class="empty">Yetkaziladigan buyurtma yo'q. Savatda "Yetkazib berish"ni bosing.</p>`}${done.length > 0 && html`<h2>Bugun yopilgan</h2>${done.map(card)}`}</div>`);
}
function stepDelivery({ id, s }) {
  const d = data.deliveries.find(x => x.id === id), pay_id = uid(), couriers = Object.fromEntries((data.couriers || []).map(x => [x.id, x.name]));
  const send = async (x = {}) => { data.deliveries = data.deliveries.map(y => y.id === id ? { ...y, status: s } : y); try { await rpc('delivery_set', { p: { id, status: s, pay_id, seller_id: seller.id, ...x } }); toast(`${d.name}: ${DSTATUS[s].toLowerCase()}`); } finally { await tick(); renderDeliveries(); } };
  if (s === 'yolda') return modal('Kuryerga berish', Object.keys(couriers).length ? select('Kuryer', 'courier_id', couriers, d.courier_id) : html`<p>Kuryer hali qo'shilmagan. Egasi boshqaruvdagi Yetkazish bo'limida qo'shadi. Buyurtma kuryersiz ham yo'lga chiqadi.</p>`, { ok: "Yo'lga chiqdi", submit: f => send({ courier_id: f.courier_id || null }) });
  if (s === 'bekor') return modal('Buyurtmani bekor qilish', html`<p>Tovar omborga qaytadi, savdo hisobotdan chiqadi.</p>`, { ok: 'Bekor qilish', cancel: "Yo'q", danger: true, submit: () => send() });
  modal('Yetkazildi', d.due > 0 ? html`<p>Kuryer olgan pul: <strong>${som(d.due)}</strong></p>${select('Pul', 'method', { cash: 'Naqd, kassaga topshirildi', card: "Kartaga o'tkazildi", visa: 'Visa', ...(conf('nasiya') && { '': "Mijoz to'lamadi, qarzga yozilsin" }) }, 'cash')}` : html`<p>Buyurtma oldindan to'langan.</p>`, { ok: 'Tasdiqlash', submit: f => send({ method: f.method || null }) });
}

// ── Cheklar va qaytarish: server tekshiradi, shuning uchun internet kerak ──
let sales = [], st;
function renderSales() {
  if (!$('#rq')) { put('#ret', html`<div class="find"><label>${icon('search')}<input id="rq" type="search" placeholder="Chek raqami, mahsulot yoki mijoz" aria-label="Chek qidirish" autocomplete="off"></label></div><div class="list" id="rl"></div>`); $('#rq').oninput = () => { clearTimeout(st); st = setTimeout(renderSales, 300); }; }
  const q = $('#rq').value.trim(), box = $('#rl');
  rpc('kassa_sales', { p_q: q }).then(l => { if ($('#rq').value.trim() !== q) return; sales = l; put(box, l.length ? l.map(s => html`<div class="row"><button class="open" data-act="sale" data-id="${s.id}"><b>${s.items.map(i => i.name).join(', ')}</b><span class="muted">${day(s.created_at) === day() ? 'Bugun' : dmy(day(s.created_at))} ${time(s.created_at)}, ${s.seller}, chek ${s.id.slice(0, 8)}</span>${s.returned > 0 && html`<span class="tag warn">${s.returned >= s.total - s.delivery ? 'Qaytarilgan' : `${money(s.returned)} qaytarilgan`}</span>`}</button><b>${money(s.total)}</b></div>`) : html`<p class="empty">${q ? 'Bunday chek topilmadi. Oxirgi 90 kunlik cheklar qidiriladi.' : "Hali chek yo'q"}</p>`); },
    e => put(box, html`<p class="empty">${e.code === 'NET' ? "Cheklarni ko'rish va qaytarish uchun internet kerak. Sotuv internetsiz ham ishlaydi." : e.message}</p>`));
}
function returnSale({ id }) {
  const s = sales.find(x => x.id === id), left = i => Math.round((i.qty - i.returned_qty) * 1000) / 1000, can = s.items.filter(i => left(i) > 0), rid = uid();
  const receipt = x => printReceipt({ ...s, ...x, store: bound.name, copy: true });
  modal(`Chek ${id.slice(0, 8)}`, html`<p class="muted">${dmy(day(s.created_at))} ${time(s.created_at)}, ${s.seller}${s.customer && `, mijoz ${s.customer}`}</p><div class="kv">${s.items.map(i => html`<div><span>${i.name}<br><small class="muted">${qty(i.qty)} ${i.unit} x ${money(i.price)}${i.returned_qty > 0 && `, ${qty(i.returned_qty)} ${i.unit} qaytarilgan`}</small></span>${left(i) > 0 ? html`<label class="ret-q"><span class="muted">Qaytadi</span><input data-item="${i.id}" data-max="${left(i)}" inputmode="decimal" placeholder="0" aria-label="${i.name}: qaytadigan miqdor"></label>` : html`<span class="tag">qaytgan</span>`}</div>`)}<div class="sumline"><span>Chek summasi</span><b>${som(s.total)}</b></div></div>
    ${can.length > 0 && html`<button type="button" class="btn" data-all>Hammasini qaytarish</button><div class="cols">${select('Pul qanday qaytadi', 'method', { cash: 'Naqd', card: 'Karta', visa: 'Visa' }, s.cash > 0 || !(s.card + s.visa) ? 'cash' : s.card > 0 ? 'card' : 'visa')}${field('Sababi', 'note', 'required maxlength="200" placeholder="Masalan: yaroqsiz"')}</div>${field('Ruxsati bor xodim PIN-kodi', 'pin', 'type="password" inputmode="numeric" required pattern="[0-9]{4}" maxlength="4" autocomplete="off"', "Kim qaytargani egasining tarixida ko'rinadi")}`}`, {
    ok: can.length ? 'Qaytarish' : '', cancel: 'Chek nusxasi', danger: true,
    init: d => { const a = $('[data-all]', d); if (a) a.onclick = () => $$('[data-item]', d).forEach(x => { x.value = qty(+x.dataset.max); }); $('footer [data-close]', d).onclick = () => receipt({}); },
    submit: async (f, form) => {
      const items = $$('[data-item]', form).map(x => ({ item_id: +x.dataset.item, qty: num(x.value), max: +x.dataset.max })).filter(x => x.qty);
      if (!items.length) throw bad('Qaytadigan miqdorni yozing'); if (items.some(x => x.qty < 0 || x.qty > x.max)) throw bad("Miqdor sotilganidan ko'p bo'lmasin");
      const r = await rpc('kassa_return', { p: { id: rid, sale_id: id, method: f.method, note: f.note.trim(), shift_id: seller.shift?.id || null, items: items.map(({ item_id, qty: q }) => ({ item_id, qty: q })) }, p_pin: f.pin });
      if (r.error) { form.pin.value = ''; throw bad(r.error); }
      tick(); renderSales();
      setTimeout(() => modal('Qaytarildi', html`<p class="muted">Mijozga qaytariladi</p><div class="pay-total">${som(r.paid)}</div>${r.debt_part > 0 && html`<p>${som(r.debt_part)} mijozning to'lanmagan summasidan ayrildi.</p>`}<p>Tovar omborga qo'shildi. Qaytargan: ${r.by}.</p>`, { ok: 'Tayyor', cancel: 'Chek chiqarish' }).then(v => v || receipt({ returned: s.returned + r.amount })), 50);
    },
  });
}

// ── Kassir ──
function renderMe() {
  if (!seller) return;
  put('#me', html`<div class="me"><h1>${seller.name}</h1><div class="box"><span class="muted">Bugungi savdo</span><span class="big">${stats ? som(stats.revenue) : '...'}</span>${stats && html`<span>${stats.receipts} ta chek. Ulushingiz (${qty(stats.percentage)}%): <strong>${som(stats.share)}</strong></span>`}</div>
    <div class="box">${seller.shift ? html`<span>Smena ochiq: ${time(seller.shift.opened_at)} dan</span><button class="btn" data-act="closeshift">Smenani yopish</button>` : html`<span>Smena ochilmagan</span><button class="btn primary" data-act="openshift">Smena ochish</button>`}</div>
    ${failed.length > 0 && html`<div class="box"><h3 class="bad-t">Serverda qabul qilinmagan cheklar</h3>${failed.map((s, i) => html`<div><b>${som(Object.values(s.pay).reduce((a, b) => a + b, 0))}</b>, ${time(s.created_at)}: ${s.error}<div class="quick" style="margin-top:8px"><button class="btn" data-act="retry" data-i="${i}">Qayta yuborish</button><button class="btn ghost-bad" data-act="dropfail" data-i="${i}">O'chirish</button></div></div>`)}</div>`}
    <div class="box"><label class="check"><input type="checkbox" id="ap" ${autoPrint() && 'checked'}>Chekni avtomatik chiqarish</label>${last && html`<button class="btn" data-act="reprint">${icon('printer')} Oxirgi chekni chiqarish</button>`}<button class="btn" data-act="view" data-v="ret">${icon('rotate-ccw')} Cheklar va qaytarish</button>${installButton()}<button class="btn" data-act="theme">${icon('moon')} Kun / tun rejimi</button><button class="btn" data-act="lock">${icon('log-out')} Kassirni almashtirish</button></div></div>`);
  $('#ap').onchange = e => localStorage.setItem('k_print', e.target.checked ? '1' : '0');
}
const openShift = () => modal('Smena ochish', html`${field('Kassadagi naqd pul', 'cash', 'data-money inputmode="numeric" placeholder="0"', "Smena oxirida kassani solishtirish uchun kerak")}`, { ok: 'Ochish', cancel: 'Keyinroq', submit: f => { const x = { id: uid(), opening: true, seller_id: seller.id, cash: num(f.cash.replace(/\D/g, '')), created_at: new Date().toISOString() }; queue.push(x); write('queue', queue); setShift({ id: x.id, opened_at: x.created_at }); tick(); } }).then(focusQ);
async function closeShift() {
  await tick(); if (queue.length || busy) return toast("Avval barcha cheklar yuborilishi kerak. Internetni tekshiring.", true);
  let r; const ok = await modal('Smenani yopish', html`${field('Kassadagi naqd pul (sanab yozing)', 'cash', 'data-money inputmode="numeric" required')}${field('Izoh', 'note', 'maxlength="300"')}`, { ok: 'Yopish', submit: async f => { r = await rpc('close_shift', { p_id: seller.shift.id, p_counted: num(f.cash.replace(/\D/g, '')), p_note: f.note }); } });
  if (!ok) return; setShift(null);
  modal('Smena yopildi', html`<div class="stack"><div class="change"><span>Bo'lishi kerak</span><span>${som(r.expected)}</span></div><div class="change"><span>Sanaldi</span><span>${som(r.counted)}</span></div><div class="change"><span>${r.diff < 0 ? 'Kamomad' : r.diff > 0 ? 'Ortiqcha' : 'Farq'}</span><span class="${r.diff < 0 ? 'bad-t' : 'good'}">${som(Math.abs(r.diff))}</span></div></div>`, { ok: 'Tushunarli', cancel: '' });
}

// ── Navigatsiya ──
const debtsOn = () => conf('nasiya') || data.customers.some(c => owes(c) > 0);   // o'chirilgan bo'lsa ham eski qarz yig'iladi
function renderTabs() {
  $('.top [data-v=debts]').hidden = !debtsOn();
  const v = $('#app').dataset.view, n = cart().items.length, a = (data.deliveries || []).filter(d => d.status === 'yangi' || d.status === 'yolda').length;
  $('.top [data-v=dlv]').textContent = `Yetkazish${a ? ` (${a})` : ''}`;
  put('#tabs', [['sale', 'store', 'Sotuv'], ['cart', 'shopping-cart', 'Savat'], ['dlv', 'truck', 'Yetkazish'], ['debts', 'notebook-pen', 'Qarzlar'], ['ret', 'receipt-text', 'Cheklar'], ['me', 'user', 'Kassir']].filter(([k]) => k !== (debtsOn() ? 'ret' : 'debts')).map(([k, i, t]) => html`<button data-act="view" data-v="${k}" aria-current="${k === v}">${icon(i)}${t}${(k === 'cart' ? n : k === 'dlv' && a) > 0 && html`<span class="cnt">${k === 'cart' ? n : a}</span>`}</button>`));
}
function view(v) { $('#app').dataset.view = v; renderTabs(); if (v === 'debts') renderDebts(); if (v === 'ret') renderSales(); if (v === 'dlv') renderDeliveries(); if (v === 'me') renderMe(); }
put('#find-i', icon('search')); put('#scan', icon('scan-line'));
actions({
  view: d => view(d.v), add: async d => { const p = product(d.id); if (p) { clearQ(); await add(p); focusQ(); } }, allgoods: () => { clearQ(); search(''); focusQ(); }, pick: d => pick(+d.i), pay, unbind, lock, theme: () => theme(true),
  step: d => { const i = cart().items[d.k], p = product(i.product_id); if (p) setQty(p, i.qty + d.d * (isWeight(p.unit) ? .1 : 1)); else { cart().items.splice(d.k, 1); saveCarts(); renderCart(); } },
  newcart: () => { carts.push(blank()); saveCarts(); pick(carts.length - 1); },
  delcart: async () => { if (!cart().items.length || await confirmBox('Savatni yopish', "Undagi mahsulotlar o'chadi.", 'Yopish')) dropCart(); },
  clear: async () => { if (await confirmBox('Savatni tozalash', "Barcha mahsulotlar savatdan olib tashlanadi.", 'Tozalash')) { carts[active] = blank(); saveCarts(); renderCart(); renderGrid(); } },
  scan: () => scan(async code => { const p = byCode(code); return p ? (await add(p), `${p.name}: savatga qo'shildi`) : `${code} topilmadi`; }),
  sync: () => stale ? relink() : failed.length ? view('me') : tick(), paydebt: payDebt, debtor, sale: returnSale, dfilter: d => { dfilter = d.k; renderDebts(); }, delivery, dstep: stepDelivery,
  disc: d => { const on = cart().disc?.t === 'pct' && cart().disc.v === +d.v; setDisc(on ? 0 : +d.v, 'pct'); renderCart(); }, discunit: () => { discUnit = (cart().disc?.t || discUnit) === 'pct' ? 'sum' : 'pct'; setDisc(0); renderCart(); $('#disc').focus(); }, openshift: openShift, closeshift: (_, b) => attempt(closeShift, b), reprint: async () => { if (last.unfiscal) { last.fiscal = await getFiscal(last.id); last.unfiscal = !last.fiscal; } printReceipt({ ...last, copy: true }); },
  retry: d => { const [s] = failed.splice(d.i, 1); delete s.error; queue.push(s); write('queue', queue); write('failed', failed); countPending(); renderMe(); tick(); },
  dropfail: async d => { if (await confirmBox("Chekni o'chirish", "Bu savdo hisobotga tushmaydi va qoldiqdan ayrilmaydi.", "O'chirish")) { failed.splice(d.i, 1); write('failed', failed); renderMe(); renderSync(); } },
});
$('#q').addEventListener('input', () => {
  const v = $('#q').value.trim(); clearTimeout(qt); clearTimeout(qc); qt = setTimeout(() => search(v), 120);
  if (v) qc = setTimeout(() => { if (matches(v).length) clearQ(); }, 2000);   // yozish tugadi: maydon keyingi so'zga bo'shaydi
});
// USB/Bluetooth skaner: tez terilgan belgilar + Enter
let buf = '', bt;
document.addEventListener('keydown', e => {
  if (!$('#gate').hidden) { if (bound && !$('dialog[open]')) gate.key?.(e); return; }
  if ($('dialog[open]')) return;
  if (e.key === 'Enter') {
    const typed = e.target.id === 'q' ? e.target.value.trim() : ''; const code = typed || (buf.length >= 3 ? buf : ''); buf = ''; if (!code) return; e.preventDefault();
    const p = byCode(code), l = p || !typed ? [] : matches(code);
    if (p || l.length === 1) { clearQ(); search(p ? '' : code); add(p || l[0]).then(focusQ); } else if (l.length) { clearQ(); search(code); } else { toast(`${code} topilmadi`, true); $('#q').select(); }
  } else if (e.key === 'Escape' && term) { clearQ(); search('');
  } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) {
    if (e.target.matches?.('input')) return;
    if (mouse && e.key !== ' ' && ['sale', 'cart'].includes($('#app').dataset.view)) { view('sale'); focusQ(); return; }   // yozilgan harf ham, skaner kodi ham qidiruvga tushadi
    buf += e.key; clearTimeout(bt); bt = setTimeout(() => { buf = ''; }, 80);
  }
});
addEventListener('online', tick); addEventListener('offline', () => { online = false; if (seller) renderSync(); }); document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
setInterval(() => { if (!document.hidden || queue?.length) tick(); }, 20000);

if (bound) load();
const saved = (() => { try { return JSON.parse(sessionStorage.getItem('k_seller')); } catch { return null; } })();
if (bound && saved) open({ ...saved, shift: saved.shift || undefined }); else gate();
installApp();
