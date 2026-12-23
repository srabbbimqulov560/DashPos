import { $, $$, html, icon, put, som, money, num, qty, lineSum, isWeight, uid, time, cfg, connect, rpc, signIn, toast, attempt, modal, confirmBox, field, attr, actions, theme, printReceipt, scan, installApp, isInvalid, METHODS } from './common.js';

const sb = connect('kassa');


// ── Xotira: hammasi do'kon bo'yicha alohida ──
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
let bound = read('k_bound', null);
const key = k => `k_${k}_${bound?.store_id}`;
function write(k, v) {
  const s = JSON.stringify(v);
  try { localStorage.setItem(key(k), s); } catch {
    // Joy tugasa katalog nusxasi o'chadi (serverdan qayta olinadi), savdolar esa saqlanadi
    if (k === 'data') return;
    localStorage.removeItem(key('data')); localStorage.setItem(key(k), s);
  }
}
let data, carts, active, queue, failed, seller = null, allowNeg = {}, online = navigator.onLine, blocked = false, stats = null;
const blank = () => ({ items: [], delivery: 0, discount: 0 });
function load() {
  data = read(key('data'), { products: [], customers: [], top: [], since: null });
  carts = read(key('carts'), [blank()]); active = 0;
  queue = read(key('queue'), []); failed = read(key('failed'), []);
}
const cart = () => carts[active];
const saveCarts = () => write('carts', carts);
const product = id => data.products.find(p => p.id === id);
/** Server qoldig'i minus hali yuborilmagan cheklar */
let pend = {};
const countPending = () => { pend = {}; for (const s of queue) for (const i of s.items) pend[i.product_id] = (pend[i.product_id] || 0) + i.qty; };
const stock = p => Math.round((p.stock - (pend[p.id] || 0)) * 1000) / 1000;
const totals = c => { const sub = c.items.reduce((s, i) => s + lineSum(i.price, i.qty), 0); const discount = Math.min(c.discount, sub); return { sub, discount, total: sub + c.delivery - discount }; };

// ── Kirish ──
function gate() {
  $('#app').hidden = true; $('#gate').hidden = false; seller = null;
  if (!bound) {
    put('#gate', html`<div><img class="logo" src="/img/logo.png" alt="DashPos"><h1>Qurilmani kassaga ulash</h1><p class="muted">Kassa logini va paroli do'kon egasida: Boshqaruv, Sozlamalar.</p>
      <form id="bind" class="stack">${field('Kassa logini', 'login', 'required autocomplete="username" autocapitalize="none" placeholder="k123456"')}${field('Parol', 'password', 'type="password" required autocomplete="current-password"')}<p class="err" role="alert"></p><button class="btn primary">Ulash</button></form></div>`);
    $('#bind').onsubmit = bind; return;
  }
  let pin = '', busy = false;
  put('#gate', html`<div class="pin"><img class="logo" src="/img/logo.png" alt="DashPos" style="margin-inline:auto"><h1>${bound.name}</h1><p class="muted">Kassir PIN-kodi</p><div class="dots" aria-hidden="true">${[0, 1, 2, 3].map(() => html`<i></i>`)}</div><p class="err" role="alert"></p>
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
async function bind(e) {
  e.preventDefault(); const f = new FormData(e.target), b = $('button', e.target), err = $('.err', e.target); b.disabled = true; err.textContent = '';
  try {
    const login = f.get('login').trim().toLowerCase();
    await signIn(login.includes('@') ? login : `${login}@${cfg.kassaDomain}`, f.get('password'));
    const me = await rpc('my_profile');
    if (me.role !== 'kassa') { await sb.auth.signOut({ scope: 'local' }); throw new Error("Bu kassa logini emas. Kassa uchun alohida login ishlating."); }
    if (!me.active) { await sb.auth.signOut({ scope: 'local' }); throw new Error("Do'kon bloklangan yoki obuna muddati tugagan"); }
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
async function enter(pin) {
  try {
    const { data: s } = await sb.auth.getSession();
    if (!s.session && navigator.onLine) { const { error } = await sb.auth.refreshSession(); if (error && error.status >= 400 && error.status < 500) return 'Ulanish eskirgan. Qurilmani uzib, qayta ulang.'; }
    const r = await rpc('seller_login', { p_pin: pin });
    if (r.error) return r.error;
    const pins = read(key('pins'), {}), salt = uid(); pins[r.id] = { salt, hash: await hash(pin, salt), id: r.id, name: r.name, shift: r.shift }; write('pins', pins);
    open(r);
  } catch (e) {
    if (e.code !== 'NET') return e.message;
    for (const p of Object.values(read(key('pins'), {}))) if (await hash(pin, p.salt) === p.hash) { online = false; open(p); toast("Oflayn rejim. Savdolar internet kelganda yuboriladi."); return; }
    return "Internet yo'q. Bu PIN shu qurilmada hali ishlatilmagan.";
  }
}
function open(s) {
  seller = { id: s.id, name: s.name, shift: s.shift }; stats = null; sessionStorage.setItem('k_seller', JSON.stringify(seller));
  $('#gate').hidden = true; $('#app').hidden = false; put('#gate', ''); $('#store').textContent = bound.name; put('#who', html`${icon('user')} ${s.name}`);
  countPending(); view('sale'); renderGrid(); renderCart(); tick();
  if (!s.shift && online) openShift();
}
const lock = () => { sessionStorage.removeItem('k_seller'); gate(); };
const setShift = v => { seller.shift = v; sessionStorage.setItem('k_seller', JSON.stringify(seller)); const p = read(key('pins'), {}); if (p[seller.id]) { p[seller.id].shift = v; write('pins', p); } renderMe(); };
async function unbind() {
  if (queue.length + failed.length) return toast(`${queue.length + failed.length} ta chek serverga yozilmagan. Avval ularni hal qiling.`, true);
  if (!await confirmBox('Qurilmani uzish', "Qayta ulash uchun kassa logini va paroli kerak bo'ladi.", 'Uzish')) return;
  await sb.auth.signOut({ scope: 'local' }); ['data', 'carts', 'queue', 'failed', 'pins'].forEach(k => localStorage.removeItem(key(k))); localStorage.removeItem('k_bound'); sessionStorage.removeItem('k_seller'); bound = null; gate();
}

// ── Sinxronlash ──
let busy = false, again = false;
async function tick() {
  if (!bound || !seller) return; if (busy) { again = true; return; } busy = true;
  try {
    while (queue.length) {
      const s = queue[0];
      try { await rpc('create_sale', { p: s }); for (const i of s.items) { const p = product(i.product_id); if (p) p.stock -= i.qty; } }
      catch (e) { if (!isInvalid(e)) throw e; failed.push({ ...s, error: e.message }); write('failed', failed); toast(`Chek qabul qilinmadi: ${e.message}`, true); }
      queue.shift(); write('queue', queue); countPending();
    }
    const d = await rpc('kassa_data', { p_since: data.since });
    const merge = (old, add) => { const m = new Map(old.map(x => [x.id, x])); add.forEach(x => x.deleted ? m.delete(x.id) : m.set(x.id, x)); return [...m.values()]; };
    data = { products: merge(data.products, d.products), customers: merge(data.customers, d.customers), top: d.top, since: d.now }; write('data', data);
    let changed = false; for (const c of carts) for (const i of c.items) { const p = product(i.product_id); if (p && p.price !== i.price) { i.price = p.price; changed = true; } }
    if (changed) { saveCarts(); renderCart(); }
    stats = await rpc('seller_stats', { p_seller: seller.id });
    online = true; blocked = false;
    if (stats.blocked) { const p = read(key('pins'), {}); delete p[seller.id]; write('pins', p); toast('Hisobingiz bloklangan', true); lock(); return; }
    renderGrid(); if ($('#app').dataset.view === 'me') renderMe(); if ($('#app').dataset.view === 'debts' && document.activeElement?.id !== 'dq') renderDebts();
  } catch (e) { online = false; blocked = e.code === 'PT402'; if (e.code !== 'NET') console.error(e); }
  finally { busy = false; renderSync(); if (again) { again = false; tick(); } }
}
function renderSync() {
  const el = $('#sync'), n = queue.length; el.className = 'tag sync ' + (failed.length ? 'bad' : online && !n ? 'ok' : 'warn');
  put(el, failed.length ? `${failed.length} ta chek xato` : n ? `${n} ta chek kutmoqda` : online ? 'Onlayn' : 'Oflayn');
  let b = $('.block'); if (!blocked) b?.remove(); else if (!b) { b = document.createElement('div'); b.className = 'block auth'; put(b, html`<div class="stack"><h1>Do'kon bloklangan yoki obuna tugagan</h1><p>Kassani ochish uchun administratorga yozing. Yuborilmagan cheklar saqlanib turadi.</p><a class="btn primary" href="https://t.me/${cfg.supportTelegram}" target="_blank" rel="noopener">Telegram orqali yozish</a><button class="btn" data-act="sync">Qayta tekshirish</button></div>`); $('#app').append(b); }
}

// ── Mahsulotlar ──
const simple = s => String(s || '').toLowerCase().replace(/q/g, 'k').replace(/h/g, 'x').replace(/v/g, 'b').replace(/['`‘’ʻʼ]/g, '');
function renderGrid() {
  const raw = $('#q').value.trim(), f = simple(raw); let list = data.products;
  if (f) list = list.filter(p => simple(p.name).includes(f) || p.code.toLowerCase().includes(raw.toLowerCase()));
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
const add = p => setQty(p, (cart().items.find(x => x.product_id === p.id)?.qty || 0) + 1);
const byCode = code => data.products.find(p => p.code === code.trim());

// ── Savat ──
function renderCart() {
  const c = cart(), t = totals(c), n = c.items.length;
  put('#cart', html`<div class="carts">${carts.map((x, i) => html`<button class="c" data-act="pick" data-i="${i}" aria-pressed="${i === active}">${i + 1}-savat${x.items.length > 0 && html` (${x.items.length})`}</button>`)}${carts.length < 4 && html`<button class="icon-btn" data-act="newcart" aria-label="Yangi savat">${icon('plus')}</button>`}${carts.length > 1 && html`<button class="icon-btn" data-act="delcart" aria-label="Shu savatni yopish">${icon('x')}</button>`}</div>
    <div class="lines">${c.items.map((i, k) => html`<div class="line"><span class="n">${i.name}</span><span class="t">${money(lineSum(i.price, i.qty))}</span><span class="u">${money(i.price)} / ${i.unit}</span><span class="step"><button data-act="step" data-k="${k}" data-d="-1" aria-label="Kamaytirish">${icon(i.qty <= (isWeight(i.unit) ? .1 : 1) ? 'trash-2' : 'minus')}</button><input data-k="${k}" inputmode="decimal" value="${qty(i.qty)}" aria-label="${i.name} miqdori"><button data-act="step" data-k="${k}" data-d="1" aria-label="Ko'paytirish">${icon('plus')}</button></span></div>`)}${!n && html`<p class="empty">Savat bo'sh. Mahsulotni bosing yoki shtrix-kodini skanerlang.</p>`}</div>
    <div class="sum"><label class="r">Yetkazish<input data-money data-fee="delivery" inputmode="numeric" value="${c.delivery ? money(c.delivery) : ''}" placeholder="0"></label><label class="r">Chegirma<input data-money data-fee="discount" inputmode="numeric" value="${c.discount ? money(c.discount) : ''}" placeholder="0"></label><div class="r"><span>Jami</span><span class="total" id="total">${som(t.total)}</span></div>
    <div class="go"><button class="btn" data-act="clear" aria-label="Savatni tozalash" ${!n && 'disabled'}>${icon('trash-2')}</button><button class="btn sell" data-act="pay" ${!n && 'disabled'}>To'lov</button></div></div>`);
  $('#bar').hidden = !n; put('#bar', html`<span>${n} xil mahsulot</span><span>${som(t.total)}</span>`); renderTabs();
}
$('#cart').addEventListener('input', e => { const f = e.target.dataset.fee; if (!f) return; cart()[f] = num(e.target.value.replace(/\D/g, '')); saveCarts(); $('#total').textContent = som(totals(cart()).total); put('#bar', html`<span>${cart().items.length} xil mahsulot</span><span>${som(totals(cart()).total)}</span>`); });
$('#cart').addEventListener('change', e => { const k = e.target.dataset.k; if (k === undefined) return; const i = cart().items[k], p = product(i.product_id); if (p) setQty(p, num(e.target.value)); });
const pick = i => { active = i; renderCart(); renderGrid(); };
function dropCart() { if (carts.length > 1) carts.splice(active, 1); else carts[0] = blank(); active = Math.max(0, Math.min(active, carts.length - 1)); allowNeg = {}; saveCarts(); renderCart(); renderGrid(); }

// ── To'lov ──
function pay() {
  const c = cart(), t = totals(c), total = t.total; if (!c.items.length) return;
  let method = 'cash', custId = null;
  const quick = [...new Set([total, ...[10000, 50000, 100000, 200000].map(x => Math.ceil(total / x) * x)])].slice(0, 4);
  modal("To'lov", html`<div class="pay-total">${som(total)}</div><div class="seg" role="group" aria-label="To'lov turi">${Object.entries({ ...METHODS, mix: 'Aralash' }).map(([k, v]) => html`<button type="button" data-m="${k}" aria-pressed="${k === 'cash'}">${v}</button>`)}</div><div class="stack" data-body></div>
    <div class="stack" data-cust><label class="field">Mijoz ismi<input name="name" autocomplete="off" placeholder="Ixtiyoriy: xaridlar tarixi uchun"></label><div class="sugg" hidden></div><div class="cols" data-debt hidden>${field('Telefon', 'phone', 'inputmode="tel" value="+998"')}${field('Necha kunga', 'days', 'inputmode="numeric" value="15"')}</div></div>`, {
    ok: 'Sotish', cancel: '', init: d => {
      const body = $('[data-body]', d), sugg = $('.sugg', d);
      const parts = () => { const v = Object.fromEntries($$('[data-part]', d).map(x => [x.dataset.part, num(x.value.replace(/\D/g, ''))])); return v; };
      const calc = () => {
        const out = $('.change', d); if (!out) return;
        if (method === 'cash') { const g = num($('[name=received]', d).value.replace(/\D/g, '')); put(out, g < total ? html`<span>Yetmayapti</span><span class="bad-t">${som(total - g)}</span>` : html`<span>Qaytim</span><span class="good">${som(g - total)}</span>`); }
        else { const s = Object.values(parts()).reduce((a, b) => a + b, 0), r = total - s; put(out, r ? html`<span>${r > 0 ? 'Qoldi' : 'Ortiqcha'}</span><span class="bad-t">${som(Math.abs(r))}</span>` : html`<span>To'liq</span><span class="good">0</span>`); }
        $('[data-debt]', d).hidden = !(method === 'debt' || (method === 'mix' && parts().debt > 0));
      };
      const draw = () => {
        $$('[data-m]', d).forEach(b => b.setAttribute('aria-pressed', b.dataset.m === method));
        put(body, method === 'cash' ? html`${field('Mijoz berdi', 'received', `data-money inputmode="numeric" value="${money(total)}"`)}<div class="quick">${quick.map(x => html`<button type="button" class="btn" data-q="${x}">${money(x)}</button>`)}</div><div class="change"></div>`
          : method === 'mix' ? html`<div class="cols">${Object.entries(METHODS).map(([k, v]) => html`<label class="field">${v}<input data-money data-part="${k}" inputmode="numeric" placeholder="0"></label>`)}</div><div class="change"></div>` : '');
        $('[data-debt]', d).hidden = method !== 'debt'; calc(); if (method === 'cash' && matchMedia('(pointer: fine)').matches) $('[name=received]', d).select();
      };
      d.addEventListener('click', e => {
        const m = e.target.closest('[data-m]'), q = e.target.closest('[data-q]'), s = e.target.closest('[data-c]');
        if (m) { method = m.dataset.m; draw(); } if (q) { $('[name=received]', d).value = money(q.dataset.q); calc(); }
        if (s) { const x = data.customers.find(y => y.id === s.dataset.c); custId = x.id; $('[name=name]', d).value = x.name; $('[name=phone]', d).value = x.phone; sugg.hidden = true; }
      });
      d.addEventListener('input', e => {
        calc(); if (e.target.name !== 'name') return; custId = null; const f = simple(e.target.value.trim());
        const m = f ? data.customers.filter(x => simple(x.name).includes(f) || x.phone.includes(f)).slice(0, 5) : []; sugg.hidden = !m.length;
        put(sugg, m.map(x => html`<button type="button" data-c="${x.id}">${x.name} ${x.phone}${x.debt > 0 && html` <span class="bad-t">qarzi ${money(x.debt)}</span>`}</button>`));
      });
      draw(); pay.state = () => ({ method, custId, parts: method === 'mix' ? parts() : { [method]: total } });
    },
    submit: f => {
      const { method: m, custId: id, parts } = pay.state(), received = m === 'cash' ? num(f.received.replace(/\D/g, '')) : 0;
      if (m === 'cash' && received < total) throw Object.assign(new Error("Berilgan summa yetarli emas"), { code: 'x' });
      if (Object.values(parts).reduce((a, b) => a + b, 0) !== total) throw Object.assign(new Error("Summalar yig'indisi jamiga teng emas"), { code: 'x' });
      const name = f.name.trim(), debt = parts.debt || 0, days = num(f.days);
      if (debt && !name) throw Object.assign(new Error('Nasiya uchun mijoz ismini yozing'), { code: 'x' });
      if (debt && !(days >= 1 && days <= 365)) throw Object.assign(new Error('Muddat 1 dan 365 kungacha'), { code: 'x' });
      let customer = null;
      if (name) { const phone = f.phone.replace(/[^\d+]/g, ''); customer = { id: id || uid(), name, phone: phone === '+998' ? '' : phone, days: days || 15 }; }
      finish({ id: uid(), created_at: new Date().toISOString(), seller_id: seller.id, shift_id: seller.shift?.id || null, delivery: c.delivery, discount: t.discount, pay: parts, customer,
        items: c.items.map(({ product_id, qty: q, price }) => ({ product_id, qty: q, price })) }, { ...t, items: c.items, delivery: c.delivery, received });
    },
  });
}
function finish(sale, info) {
  queue.push(sale);
  try { write('queue', queue); } catch { queue.pop(); throw Object.assign(new Error("Qurilma xotirasi to'la, chek saqlanmadi. Internetni tekshirib qayta urining."), { code: 'x' }); }
  if (sale.customer) { const x = data.customers.find(y => y.id === sale.customer.id), debt = sale.pay.debt || 0; if (x) x.debt += debt; else data.customers.push({ id: sale.customer.id, name: sale.customer.name, phone: sale.customer.phone, debt }); write('data', data); }
  countPending(); const r = { ...sale, ...sale.pay, store: bound.name, seller: seller.name, customer: sale.customer?.name, items: info.items, subtotal: info.sub, discount: info.discount, total: info.total, received: info.received };
  dropCart(); $('#q').value = ''; renderGrid(); view('sale'); tick(); last = r;
  if (autoPrint()) setTimeout(() => printReceipt(r), 50); else setTimeout(() => modal('Savdo saqlandi', html`<div class="pay-total">${som(r.total)}</div>${r.received > r.total && html`<div class="change"><span>Qaytim</span><span class="good">${som(r.received - r.total)}</span></div>`}`, { ok: 'Yangi savdo', cancel: 'Chek chiqarish' }).then(v => v || printReceipt(r)), 50);
}
let last = null;
const autoPrint = () => (localStorage.getItem('k_print') ?? (matchMedia('(pointer: fine)').matches ? '1' : '0')) === '1';

// ── Qarzlar, kassir ──
function renderDebts(f = $('#dq')?.value || '') {
  const all = data.customers.filter(c => c.debt > 0), s = simple(f), list = all.filter(c => simple(c.name).includes(s) || c.phone.includes(f)).sort((a, b) => b.debt - a.debt);
  if (!$('#dq')) { put('#debts', html`<div class="find"><label>${icon('search')}<input id="dq" type="search" placeholder="Mijoz ismi yoki telefoni" aria-label="Mijoz qidirish"></label></div><div class="list" id="dl"></div>`); $('#dq').oninput = e => renderDebts(e.target.value); }
  put('#dl', list.length ? list.slice(0, 100).map(c => html`<div class="row"><div><b>${c.name}</b><br><span class="muted">${c.phone}</span></div><b class="bad-t">${money(c.debt)}</b><button class="btn" data-act="paydebt" data-id="${c.id}">To'lash</button></div>`) : html`<p class="empty">Qarzdor mijoz yo'q</p>`);
}
function payDebt({ id }) {
  const c = data.customers.find(x => x.id === id), pid = uid();
  modal(`${c.name}: qarz to'lovi`, html`<p>Qarz: <strong>${som(c.debt)}</strong></p>${field('Summa', 'amount', `data-money inputmode="numeric" required value="${money(c.debt)}"`)}<div class="seg">${['cash', 'card', 'visa'].map((k, i) => html`<label class="check"><input type="radio" name="method" value="${k}" ${!i && 'checked'} style="width:22px;min-height:22px">${METHODS[k]}</label>`)}</div>`, {
    ok: 'Qabul qilish', submit: async f => { if (queue.length) await tick(); c.debt = await rpc('pay_debt', { p_id: pid, p_customer: id, p_amount: num(f.amount.replace(/\D/g, '')), p_method: f.method, p_seller: seller.id }); write('data', data); toast("To'lov qabul qilindi"); renderDebts(); tick(); },
  });
}
function renderMe() {
  if (!seller) return;
  put('#me', html`<div class="me"><h1>${seller.name}</h1><div class="box"><span class="muted">Bugungi savdo</span><span class="big">${stats ? som(stats.revenue) : '...'}</span>${stats && html`<span>${stats.receipts} ta chek. Ulushingiz (${qty(stats.percentage)}%): <strong>${som(stats.share)}</strong></span>`}</div>
    <div class="box">${seller.shift ? html`<span>Smena ochiq: ${time(seller.shift.opened_at)} dan</span><button class="btn" data-act="closeshift">Smenani yopish</button>` : html`<span>Smena ochilmagan</span><button class="btn primary" data-act="openshift">Smena ochish</button>`}</div>
    ${failed.length > 0 && html`<div class="box"><h3 class="bad-t">Serverda qabul qilinmagan cheklar</h3>${failed.map((s, i) => html`<div><b>${som(Object.values(s.pay).reduce((a, b) => a + b, 0))}</b>, ${time(s.created_at)}: ${s.error}<div class="quick" style="margin-top:8px"><button class="btn" data-act="retry" data-i="${i}">Qayta yuborish</button><button class="btn ghost-bad" data-act="dropfail" data-i="${i}">O'chirish</button></div></div>`)}</div>`}
    <div class="box"><label class="check"><input type="checkbox" id="ap" ${autoPrint() && 'checked'}>Chekni avtomatik chiqarish</label>${last && html`<button class="btn" data-act="reprint">${icon('printer')} Oxirgi chekni chiqarish</button>`}<button class="btn" data-act="theme">${icon('moon')} Kun / tun rejimi</button><button class="btn" data-act="lock">${icon('log-out')} Kassirni almashtirish</button></div></div>`);
  $('#ap').onchange = e => localStorage.setItem('k_print', e.target.checked ? '1' : '0');
}
const openShift = () => modal('Smena ochish', html`${field('Kassadagi naqd pul', 'cash', 'data-money inputmode="numeric" placeholder="0"', "Smena oxirida kassani solishtirish uchun kerak")}`, { ok: 'Ochish', cancel: 'Keyinroq', submit: async f => { const id = await rpc('open_shift', { p_id: uid(), p_seller: seller.id, p_cash: num(f.cash.replace(/\D/g, '')) }); setShift({ id, opened_at: new Date().toISOString() }); } });
async function closeShift() {
  await tick(); if (queue.length || busy) return toast("Avval barcha cheklar yuborilishi kerak. Internetni tekshiring.", true);
  let r; const ok = await modal('Smenani yopish', html`${field('Kassadagi naqd pul (sanab yozing)', 'cash', 'data-money inputmode="numeric" required')}${field('Izoh', 'note', 'maxlength="300"')}`, { ok: 'Yopish', submit: async f => { r = await rpc('close_shift', { p_id: seller.shift.id, p_counted: num(f.cash.replace(/\D/g, '')), p_note: f.note }); } });
  if (!ok) return; setShift(null);
  modal('Smena yopildi', html`<div class="stack"><div class="change"><span>Bo'lishi kerak</span><span>${som(r.expected)}</span></div><div class="change"><span>Sanaldi</span><span>${som(r.counted)}</span></div><div class="change"><span>${r.diff < 0 ? 'Kamomad' : r.diff > 0 ? 'Ortiqcha' : 'Farq'}</span><span class="${r.diff < 0 ? 'bad-t' : 'good'}">${som(Math.abs(r.diff))}</span></div></div>`, { ok: 'Tushunarli', cancel: '' });
}

// ── Navigatsiya ──
function renderTabs() {
  const v = $('#app').dataset.view, n = cart().items.length;
  put('#tabs', [['sale', 'store', 'Sotuv'], ['cart', 'shopping-cart', 'Savat'], ['debts', 'notebook-pen', 'Qarzlar'], ['me', 'user', 'Kassir']].map(([k, i, t]) => html`<button data-act="view" data-v="${k}" aria-current="${k === v}">${icon(i)}${t}${k === 'cart' && n > 0 && html`<span class="cnt">${n}</span>`}</button>`));
}
function view(v) { $('#app').dataset.view = v; renderTabs(); if (v === 'debts') renderDebts(); if (v === 'me') renderMe(); }
put('#find-i', icon('search')); put('#scan', icon('scan-line'));
actions({
  view: d => view(d.v), add: d => { const p = product(d.id); if (p) add(p); }, pick: d => pick(+d.i), pay, unbind, lock, theme: () => theme(true),
  step: d => { const i = cart().items[d.k], p = product(i.product_id); if (p) setQty(p, i.qty + d.d * (isWeight(p.unit) ? .1 : 1)); else { cart().items.splice(d.k, 1); saveCarts(); renderCart(); } },
  newcart: () => { carts.push(blank()); saveCarts(); pick(carts.length - 1); },
  delcart: async () => { if (!cart().items.length || await confirmBox('Savatni yopish', "Undagi mahsulotlar o'chadi.", 'Yopish')) dropCart(); },
  clear: async () => { if (await confirmBox('Savatni tozalash', "Barcha mahsulotlar savatdan olib tashlanadi.", 'Tozalash')) { carts[active] = blank(); saveCarts(); renderCart(); renderGrid(); } },
  scan: () => scan(async code => { const p = byCode(code); return p ? (await add(p), `${p.name}: savatga qo'shildi`) : `${code} topilmadi`; }),
  sync: () => failed.length ? view('me') : tick(), paydebt: payDebt, openshift: openShift, closeshift: (_, b) => attempt(closeShift, b), reprint: () => printReceipt({ ...last, copy: true }),
  retry: d => { const [s] = failed.splice(d.i, 1); delete s.error; queue.push(s); write('queue', queue); write('failed', failed); countPending(); renderMe(); tick(); },
  dropfail: async d => { if (await confirmBox("Chekni o'chirish", "Bu savdo hisobotga tushmaydi va qoldiqdan ayrilmaydi.", "O'chirish")) { failed.splice(d.i, 1); write('failed', failed); renderMe(); renderSync(); } },
});
let qt; $('#q').addEventListener('input', () => { clearTimeout(qt); qt = setTimeout(renderGrid, 120); });
// USB/Bluetooth skaner: tez terilgan belgilar + Enter
let buf = '', bt;
document.addEventListener('keydown', e => {
  if (!$('#gate').hidden) { if (bound && !$('dialog[open]')) gate.key?.(e); return; }
  if ($('dialog[open]')) return;
  if (e.key === 'Enter') {
    const typed = e.target.id === 'q' ? e.target.value.trim() : ''; const code = typed || (buf.length >= 3 ? buf : ''); buf = ''; if (!code) return; e.preventDefault();
    const p = byCode(code); if (p) { $('#q').value = ''; add(p); renderGrid(); } else { toast(`${code} topilmadi`, true); }
  } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) {
    if (e.target.matches?.('input')) return;
    buf += e.key; clearTimeout(bt); bt = setTimeout(() => { buf = ''; }, 80);
  }
});
addEventListener('online', tick); addEventListener('offline', () => { online = false; if (seller) renderSync(); }); document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
setInterval(() => { if (!document.hidden || queue?.length) tick(); }, 20000);

if (bound) load();
const saved = (() => { try { return JSON.parse(sessionStorage.getItem('k_seller')); } catch { return null; } })();
if (bound && saved) open({ ...saved, shift: saved.shift || undefined }); else gate();
installApp();
