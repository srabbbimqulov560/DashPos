// Boshqaruvning alohida bo'limlari: yetkazish, ta'minotchilar, kirim, sanoq, yorliq, ko'chirish, soliq.
import { $, $$, html, icon, put, som, money, num, qty, uid, day, addDays, dmy, when, dueText, daysTo, rpc, api, toast, attempt, modal, confirmBox, field, attr, select, table, scan, bad, facts, hd, code128, METHODS, DSTATUS } from './common.js';
import { me, products, loadProducts, refresh, digits, period, bindFilters, xl, save } from './admin.js';

/** To'lov manbai: ochiq smenadan olingan naqd pul kassa hisobidan ayriladi */
const payFrom = shifts => select('Pul qayerdan', 'from', { cash: 'Naqd, kassadan tashqari', ...Object.fromEntries(shifts.map(s => ['s' + s.id, `Kassadan: ${s.seller} smenasi`])), card: 'Karta', visa: 'Visa' }, 'cash');
const parseFrom = v => /^s/.test(v) ? { method: 'cash', shift_id: v.slice(1) } : { method: v };

// ── Mahsulot qatorlari bilan ishlaydigan umumiy oyna: kirim, sanoq, yorliq, ko'chirish ──
/** cols: {k, t: nomi, money, init: p => qiymat}. draft: sahifa yopilsa ham qatorlar saqlanadigan kalit. */
function linesModal(title, { cols, info, extra = '', foot, ok, draft, start = [], submit, init }) {
  const lines = start.map(p => ({ p, ...Object.fromEntries(cols.map(c => [c.k, c.init(p)])) }));
  if (draft) try { for (const { id, ...v } of JSON.parse(localStorage.getItem(draft)) || []) { const p = products.find(x => x.id === id); if (p) lines.push({ ...v, p }); } } catch { /* buzilgan qoralama */ }
  const keep = () => { if (draft) localStorage.setItem(draft, JSON.stringify(lines.map(({ p, ...v }) => ({ ...v, id: p.id })))); };
  return modal(title, html`<div class="scanrow"><input type="search" data-q placeholder="Mahsulot nomi yoki kodi" aria-label="Mahsulot qidirish"><button type="button" class="btn" data-scan aria-label="Kamera bilan skanerlash">${icon('scan-line')}</button></div><div class="stack" data-found></div><div class="stack" data-lines></div>${extra}<div data-foot></div>`, {
    wide: true, ok, init: (d, done) => {
      const total = () => { keep(); if (foot) put($('[data-foot]', d), foot(lines)); };
      const draw = () => { put($('[data-lines]', d), lines.map((l, i) => html`<div class="item-row ${cols.length < 2 && 'one'}"><span><b>${l.p.name}</b><br><small class="muted">${info(l)}</small></span>${cols.map(c => html`<input data-i="${i}" data-k="${c.k}" ${c.money && 'data-money'} inputmode="${c.money ? 'numeric' : 'decimal'}" value="${c.money ? money(l[c.k]) : l[c.k]}" aria-label="${l.p.name}: ${c.t}" placeholder="${c.t}">`)}<button type="button" class="icon-btn" data-rm="${i}" aria-label="Olib tashlash">${icon('x')}</button></div>`)); total(); };
      const add = (p, focus) => { const l = lines.find(x => x.p.id === p.id), c = cols[0]; if (l) l[c.k] = String(num(l[c.k]) + 1); else lines.unshift({ p, ...Object.fromEntries(cols.map(x => [x.k, x.init(p)])), ...(cols[0].seen && { seen: p.stock }) }); draw(); if (focus) $(`[data-i="${lines.findIndex(x => x.p.id === p.id)}"]`, d)?.select(); };
      const q = $('[data-q]', d), clear = () => { q.value = ''; put($('[data-found]', d), ''); };
      q.oninput = () => { const f = q.value.trim().toLowerCase(); put($('[data-found]', d), f ? products.filter(p => p.name.toLowerCase().includes(f) || p.code.includes(f)).slice(0, 5).map(p => html`<button type="button" class="btn" data-add="${p.id}">${p.name}</button>`) : ''); };
      q.onkeydown = e => { if (e.key !== 'Enter') return; e.preventDefault(); const p = products.find(x => x.code === q.value.trim()); if (p) { add(p); clear(); } };
      $('[data-scan]', d).onclick = () => scan(c => { const p = products.find(x => x.code === c); if (!p) return `${c} katalogda yo'q`; add(p); return `${p.name} qo'shildi`; });
      d.addEventListener('click', e => { const a = e.target.closest('[data-add]'), r = e.target.closest('[data-rm]'); if (a) { add(products.find(p => p.id === a.dataset.add), true); clear(); } if (r) { lines.splice(r.dataset.rm, 1); draw(); } });
      d.addEventListener('input', e => { const { i, k } = e.target.dataset; if (i === undefined) { if (e.target.name) total(); return; } lines[i][k] = cols.find(c => c.k === k).money ? digits(e.target.value) : e.target.value; total(); });
      init?.(d, { lines, draw, done }); draw();
    },
    submit: async f => { if (!lines.length) throw bad("Kamida bitta mahsulot qo'shing"); const r = await submit(lines, f); if (r !== false && draft) localStorage.removeItem(draft); return r; },
  });
}

// ── Kirim ──
export async function receive() {
  if (!products.length) return toast("Avval mahsulot qo'shing", true);
  const { suppliers, shifts } = await rpc('list_suppliers'), id = uid(), sum = l => l.reduce((s, x) => s + Math.round(num(x.qty) * x.cost), 0);
  linesModal('Tovar kirimi', {
    cols: [{ k: 'qty', t: 'Soni', init: () => '1' }, { k: 'cost', t: 'Tan narxi', money: true, init: p => p.cost }], info: l => `qoldiq ${qty(l.p.stock)} ${l.p.unit}`, ok: 'Kirim qilish',
    extra: html`${select("Ta'minotchi", 'supplier_id', { '': "Ko'rsatilmagan", ...Object.fromEntries(suppliers.map(s => [s.id, s.debt > 0 ? `${s.name} (qarzimiz ${money(s.debt)})` : s.name])) }, '')}<div class="cols" data-sup hidden>${field("Hozir to'landi", 'paid', 'data-money inputmode="numeric" placeholder="0"', "Qolgani ta'minotchiga qarz bo'lib yoziladi")}${payFrom(shifts)}${field("Qolganini to'lash sanasi", 'due_on', `type="date" min="${day()}"`)}</div>${field('Izoh', 'note', 'maxlength="200"')}`,
    init: d => { $('[name=supplier_id]', d).onchange = e => { $('[data-sup]', d).hidden = !e.target.value; }; },
    foot: l => html`<p>Jami: <strong>${som(sum(l))}</strong></p><p class="muted">Omborda eski qoldiq bo'lsa, tan narx o'rtacha hisoblanadi.</p>`,
    submit: async (l, f) => {
      if (l.some(x => !(num(x.qty) > 0))) throw bad("Soni 0 dan katta bo'lsin"); if (f.supplier_id && digits(f.paid) > sum(l)) throw bad("To'langan pul kirim summasidan oshmasin");
      await rpc('save_purchase', { p: { id, items: l.map(x => ({ product_id: x.p.id, qty: num(x.qty), cost: x.cost })), note: f.note, supplier_id: f.supplier_id || null, ...(f.supplier_id && { paid: digits(f.paid), due_on: f.due_on || null, ...parseFrom(f.from) }) } }); toast('Kirim saqlandi'); refresh();
    },
  });
}

// ── Sanoq ──
export async function stocktake() {
  await loadProducts();
  const diff = l => l.map(x => ({ d: num(x.counted) - x.seen, c: x.p.cost, on: x.counted !== '' })).filter(x => x.on), sum = (l, s) => diff(l).filter(x => x.d * s > 0).reduce((a, x) => a + Math.abs(x.d) * x.c, 0);
  linesModal('Sanoq', {
    draft: `a_sanoq_${me.store_id}`, cols: [{ k: 'counted', t: 'Sanaldi', seen: true, init: () => '' }], ok: 'Sanoqni yakunlash',
    info: l => `dasturda ${qty(l.seen)} ${l.p.unit}`, extra: html`<button type="button" class="btn" data-all>Barcha mahsulotlarni ro'yxatga qo'shish</button>${field('Izoh', 'note', 'maxlength="200" placeholder="Masalan: oylik sanoq"')}`,
    init: (d, { lines, draw }) => { $('[data-all]', d).onclick = () => { const have = new Set(lines.map(x => x.p.id)); lines.push(...products.filter(p => !have.has(p.id)).map(p => ({ p, counted: '', seen: p.stock }))); draw(); }; },
    foot: l => html`<div class="kv"><div><span>Sanaldi</span><b>${diff(l).length} / ${l.length}</b></div><div><span>Kamomad</span><b class="bad-t">${som(sum(l, -1))}</b></div><div><span>Ortiqcha</span><b>${som(sum(l, 1))}</b></div></div><p class="muted">Yozganlaringiz shu qurilmada saqlanadi, oynani yopib keyin davom ettirsa bo'ladi. Sanash paytidagi savdolar hisobga olinadi.</p>`,
    submit: async (l, f) => {
      const done = l.filter(x => x.counted !== ''); if (!done.length) throw bad('Sanalgan sonini yozing');
      if (!await confirmBox('Sanoqni yakunlash', `${done.length} ta mahsulot qoldig'i sanalgan songa o'zgaradi.${l.length > done.length ? ` ${l.length - done.length} tasi sanalmagan, ularga tegilmaydi.` : ''}`, 'Yakunlash', false)) return false;
      const r = await rpc('stocktake', { p: { note: f.note, items: done.map(x => ({ product_id: x.p.id, counted: num(x.counted), seen: x.seen })) } }); toast(`Sanoq saqlandi. Kamomad ${som(r.shortage)}, ortiqcha ${som(r.surplus)}`); refresh();
    },
  });
}

// ── Narx yorlig'i ──
export function labels(list = []) {
  linesModal("Narx yorlig'i", {
    start: list.slice(0, 100), cols: [{ k: 'n', t: 'Nechta', init: () => '1' }], info: l => `${som(l.p.price)}, ${l.p.code}`, ok: 'Chop etish', extra: html`<p class="muted">Yorliq o'lchami 58 x 40 mm. Yorliq printerini tanlang.</p>`,
    submit: l => { setTimeout(() => printLabels(l.flatMap(x => Array(Math.min(200, Math.max(0, Math.round(num(x.n))))).fill(x.p))), 50); },
  });
}
function printLabels(list) {
  let b = $('#print'); if (!b) { b = document.createElement('div'); b.id = 'print'; document.body.append(b); }
  b.className = 'labels'; put(b, list.map(p => html`<div class="lb"><p>${p.name}</p><strong>${som(p.price)}${p.unit !== 'dona' && ` / ${p.unit}`}</strong>${code128(p.code)}<small>${p.code}</small></div>`)); print(); b.className = '';
}

// ── Do'konlararo ko'chirish ──
export function transfer() {
  const others = Object.fromEntries(me.stores.filter(s => s.id !== me.store_id).map(s => [s.id, s.name])), id = uid();
  linesModal("Boshqa do'konga ko'chirish", {
    cols: [{ k: 'qty', t: 'Soni', init: () => '1' }], info: l => `qoldiq ${qty(l.p.stock)} ${l.p.unit}`, ok: "Ko'chirish", extra: html`${select("Qaysi do'konga", 'to', others)}<p class="muted">U yerda bunday kodli mahsulot bo'lmasa, shu narx bilan ochiladi. Tovar tan narxida o'tadi.</p>`,
    submit: async (l, f) => { const w = l.find(x => !(num(x.qty) > 0) || num(x.qty) > x.p.stock); if (w) throw bad(`${w.p.name}: soni 0 dan katta va ${qty(w.p.stock)} dan oshmasin`); await rpc('transfer_stock', { p: { id, to: f.to, items: l.map(x => ({ product_id: x.p.id, qty: num(x.qty) })) } }); toast(`${others[f.to]}: ${l.length} xil tovar ko'chirildi`); refresh(); },
  });
}

// ── Ta'minotchilar ──
let sup;
export async function suppliersPage(live) {
  const r = await rpc('list_suppliers'); if (!live()) return; sup = r;
  put('#page', html`<div class="head"><h1>Ta'minotchilar</h1><button class="btn" data-act="supplier">${icon('plus')} Ta'minotchi</button><button class="btn primary" data-act="receive">${icon('truck')} Kirim</button></div>
    ${facts([['layers', 'violet', "Ta'minotchilar", r.suppliers.length], ['wallet', 'coral', "To'lashimiz kerak", som(r.suppliers.reduce((s, x) => s + Math.max(0, x.debt), 0)), `${r.suppliers.filter(x => x.debt > 0).length} ta ta'minotchiga`], ['truck', 'blue', 'Oxirgi kirim', r.purchases[0] ? som(r.purchases[0].total) : '-', r.purchases[0] && when(r.purchases[0].created_at)]])}
    <section class="panel">${table([{ t: 'Nomi', c: 'main', f: s => html`${s.name}<small>${s.phone}</small>` }, { t: 'Qarzimiz', c: 'num', f: s => html`<b class="${s.debt > 0 && 'bad-t'}">${som(s.debt)}</b>` }, { t: "To'lash sanasi", f: s => s.debt > 0 && s.due_on ? html`<span class="tag ${daysTo(s.due_on) < 0 && 'bad'}">${dueText(s.due_on)}</span>` : '-' }, { t: '', c: 'act', f: s => html`${s.debt > 0 && html`<button class="btn" data-act="paysup" data-id="${s.id}">To'lash</button> `}<button class="btn" data-act="supplier" data-id="${s.id}">Tahrirlash</button>` }], r.suppliers, "Ta'minotchi qo'shsangiz, kirimdagi qarz shu yerda yuritiladi")}</section>
    <section class="panel">${hd('truck', 'blue', 'Oxirgi kirimlar')}${table([{ t: 'Vaqti', c: 'main', f: x => when(x.created_at) }, { t: "Ta'minotchi", f: x => x.supplier || (x.moved ? "Boshqa do'kondan" : '-') }, { t: 'Summa', c: 'num', f: x => som(x.total) }, { t: "Shunda to'langan", c: 'num', f: x => x.supplier ? som(x.paid) : '-' }, { t: '', c: 'act', f: x => html`${x.canceled ? html`<span class="tag bad">bekor qilingan</span> ` : ''}<button class="btn" data-act="purchase" data-id="${x.id}">Ko'rish</button>` }], r.purchases, "Kirim hali yo'q")}</section>`);
}
export function viewPurchase({ id }) {
  const x = sup.purchases.find(y => y.id === id);
  modal(`Kirim, ${when(x.created_at)}`, html`<p>${x.supplier || "Ta'minotchi ko'rsatilmagan"}${x.note && `, ${x.note}`}</p><div class="kv">${x.items.map(i => html`<div><span>${i.name}<br><small class="muted">${qty(i.qty)} ${i.unit} x ${money(i.cost)}</small></span><b>${money(i.qty * i.cost)}</b></div>`)}<div class="sumline"><span>Jami</span><b>${som(x.total)}</b></div></div>${!x.canceled && !x.moved && html`<button type="button" class="btn ghost-bad" data-del>${icon('rotate-ccw')} Kirimni bekor qilish</button>`}`, {
    ok: '', cancel: 'Yopish', init: (d, done) => { const b = $('[data-del]', d); if (b) b.onclick = async () => { if (await confirmBox('Kirimni bekor qilish', "Tovar qoldiqdan ayriladi, ta'minotchiga qarz va shu kirimdagi to'lov olib tashlanadi.", 'Bekor qilish')) attempt(async () => { await rpc('cancel_purchase', { p_id: id }); done(true); toast('Kirim bekor qilindi'); refresh(); }); }; } });
}
export function editSupplier({ id }) {
  const s = sup.suppliers.find(x => x.id === id) || { name: '', phone: '', opening: 0 };
  modal(id ? "Ta'minotchini tahrirlash" : "Yangi ta'minotchi", html`${field('Nomi', 'name', `required maxlength="120" value="${attr(s.name)}"`)}${field('Telefon', 'phone', `inputmode="tel" maxlength="30" value="${attr(s.phone)}"`)}${field('Boshlangʻich qarzimiz', 'opening', `data-money inputmode="numeric" placeholder="0" value="${s.opening ? money(s.opening) : ''}"`, "DashPosdan oldin qolgan qarz bo'lsa yozing")}${id && html`<button type="button" class="btn ghost-bad" data-del>${icon('trash-2')} O'chirish</button>`}`, {
    init: (d, done) => { if (id) $('[data-del]', d).onclick = async () => { if (s.debt > 0) return toast("Avval qarzni to'lang", true); if (await confirmBox("Ta'minotchini o'chirish", `${s.name} ro'yxatdan olinadi. Eski kirimlar saqlanadi.`, "O'chirish")) attempt(async () => { await rpc('save_supplier', { p: { ...s, deleted: true } }); done(true); refresh(); }); }; },
    submit: async f => { await rpc('save_supplier', { p: { id, name: f.name, phone: f.phone, opening: digits(f.opening) } }); toast('Saqlandi'); refresh(); },
  });
}
export function paySupplier({ id }) {
  const s = sup.suppliers.find(x => x.id === id), pid = uid();
  modal(`${s.name}: to'lov`, html`<p>Qarzimiz: <strong>${som(s.debt)}</strong></p>${field('Summa', 'amount', `data-money inputmode="numeric" required value="${money(s.debt)}"`)}${payFrom(sup.shifts)}<p class="muted">Bu to'lov foydadan ayrilmaydi: tovar sotilganda tan narxi hisoblanadi.</p>`, { ok: "To'landi", submit: async f => { const r = await rpc('pay_supplier', { p: { id: pid, supplier_id: id, amount: digits(f.amount), ...parseFrom(f.from) } }); toast(`Saqlandi. Qolgan qarz: ${som(r)}`); refresh(); } });
}

// ── Yetkazish ──
const df = { from: addDays(day(), -6), to: day() }; let dv;
export async function deliveriesPage(live) {
  const r = await rpc('list_deliveries', { p_from: df.from, p_to: df.to }); if (!live()) return; dv = r;
  const act = r.rows.filter(x => x.status === 'yangi' || x.status === 'yolda'), done = r.rows.filter(x => x.status === 'yetkazildi');
  put('#page', html`<div class="head"><h1>Yetkazish</h1><button class="btn" data-act="courier">${icon('plus')} Kuryer</button></div>
    ${facts([['truck', 'amber', 'Kutilayotgan buyurtma', act.length], ['banknote', 'mint', 'Mijozlardan olinadigan pul', som(act.reduce((s, x) => s + x.due, 0))], ['check', 'blue', 'Davrda yetkazilgan', done.length]])}
    <div class="filters">${period(df)}</div>
    <section class="panel">${table([{ t: 'Mijoz', c: 'main', f: x => html`${x.name}<small>${x.address}</small>` }, { t: 'Holati', f: x => html`<span class="tag ${x.status === 'bekor' ? 'bad' : x.status === 'yolda' && 'warn'}">${DSTATUS[x.status]}</span><small>${x.courier}</small>` }, { t: 'Qachonga', f: x => html`${dmy(x.deliver_on)} ${x.deliver_time}` }, { t: 'Telefon', f: x => x.phone }, { t: 'Summa', c: 'num', f: x => html`<strong>${som(x.total)}</strong>${x.due > 0 && html`<small>olinadi ${money(x.due)}</small>`}` }, { t: '', c: 'act', f: x => html`${act.includes(x) && html`<button class="btn ghost-bad" data-act="dcancel" data-id="${x.id}">Bekor</button> `}<button class="btn" data-act="sale" data-id="${x.id}">Ko'rish</button>` }], r.rows, 'Buyurtma kassada savatdagi "Yetkazib berish" orqali ochiladi')}</section>
    <section class="panel">${hd('users', 'violet', 'Kuryerlar')}${table([{ t: 'Ism', c: 'main', f: c => html`${c.name}<small>${c.phone}</small>` }, { t: "Hozir yo'lda", c: 'num', f: c => c.active }, { t: 'Davrda yetkazgan', c: 'num', f: c => c.done }, { t: 'Yetkazish haqi', c: 'num', f: c => som(c.fees) }, { t: '', c: 'act', f: c => html`<button class="btn" data-act="courier" data-id="${c.id}">Tahrirlash</button>` }], r.couriers, "Kuryer qo'shing, kassir buyurtmani unga biriktiradi")}</section>`); bindFilters(df);
}
export function cancelDelivery({ id }) {
  const x = dv.rows.find(y => y.id === id), pay_id = uid();
  modal('Buyurtmani bekor qilish', html`<p>${x.name}, ${som(x.total)}. Tovar omborga qaytadi, savdo hisobotdan chiqadi.</p>${x.paid > 0 && select(`Mijozga ${som(x.paid)} qanday qaytariladi`, 'method', { cash: 'Naqd', card: 'Karta', visa: 'Visa' }, 'cash')}`, { ok: 'Bekor qilish', cancel: "Yo'q", danger: true, submit: async f => { await rpc('delivery_set', { p: { id, status: 'bekor', pay_id, method: f.method || 'cash' } }); toast('Buyurtma bekor qilindi'); refresh(); } });
}
export function editCourier({ id }) {
  const c = dv.couriers.find(x => x.id === id) || { name: '', phone: '' };
  modal(id ? 'Kuryerni tahrirlash' : 'Yangi kuryer', html`${field('Ism', 'name', `required maxlength="80" value="${attr(c.name)}"`)}${field('Telefon', 'phone', `inputmode="tel" maxlength="30" value="${attr(c.phone)}"`)}${id && html`<button type="button" class="btn ghost-bad" data-del>${icon('trash-2')} O'chirish</button>`}`, {
    init: (d, done) => { if (id) $('[data-del]', d).onclick = () => attempt(async () => { await rpc('save_courier', { p: { ...c, deleted: true } }); done(true); refresh(); }); },
    submit: async f => { await rpc('save_courier', { p: { id, ...f } }); toast('Saqlandi'); refresh(); },
  });
}

// ── Soliq ──
const FS = { kutmoqda: 'Kutmoqda', yuborilmoqda: 'Yuborilmoqda', tayyor: 'Tayyor', xato: 'Xato' };
export async function taxPage(live) {
  const [r, op] = await Promise.all([rpc('list_fiscal'), api('/fiscal', undefined, 'GET').catch(() => null)]); if (!live()) return;
  const s = r.settings, coded = r.products - r.no_mxik, ready = !!op?.ready;
  const steps = [[ready, "Fiskal operator ulangan", "Virtual kassa operatori bilan shartnoma tuziladi, u bergan kalit serverga yoziladi"], [s.tin && s.legal_name && s.address, 'STIR, yuridik nom va manzil yozilgan', "Quyidagi maydonlarni to'ldiring"], [r.products > 0 && !r.no_mxik, `Mahsulotlarda MXIK kodi bor (${coded} / ${r.products})`, "Kodlarni tasnif.soliq.uz dan topib, Exceldan yuklang"]];
  put('#page', html`<div class="head"><h1>Soliq</h1></div><p class="note">${s.fiscal === 'haqiqiy' ? 'Cheklar fiskal operatorga yuborilyapti.' : s.fiscal === 'sinov' ? "Sinov rejimi: cheklar soliqqa yuborilmaydi, chekda QR kod chiqmaydi." : "Hozir cheklar fiskal emas. Onlayn-kassangizdan alohida foydalanishda davom eting."}</p>
    <div class="two"><section class="panel">${hd('settings', 'blue', 'Ulash')}<ul class="steps">${steps.map(([ok, t, h]) => html`<li class="${ok && 'ok'}">${icon(ok ? 'check' : 'minus')}<span>${t}${!ok && html`<small>${h}</small>`}</span></li>`)}</ul>
        <form class="stack" id="tax" novalidate>${select('Rejim', 'fiscal', { ochiq: "O'chirilgan", sinov: 'Sinov', ...((ready || s.fiscal === 'haqiqiy') && { haqiqiy: 'Haqiqiy' }) }, s.fiscal)}<div class="cols">${field('STIR yoki JSHSHIR', 'tin', `inputmode="numeric" maxlength="14" value="${attr(s.tin)}"`)}${field('Yuridik nom', 'legal_name', `maxlength="200" value="${attr(s.legal_name)}"`)}</div>${field("Do'kon manzili", 'address', `maxlength="300" value="${attr(s.address)}"`)}${field('Yetkazish xizmati MXIK kodi', 'delivery_mxik', `inputmode="numeric" maxlength="17" value="${attr(s.delivery_mxik)}"`)}<label class="check"><input type="checkbox" name="vat_payer" ${s.vat_payer && 'checked'}>QQS to'lovchisiman (stavkasi yozilmagan mahsulotga 12%)</label><button class="btn primary">Saqlash</button></form></section>
      <section class="panel">${hd('scan-line', 'amber', 'MXIK kodlari')}<div class="in"><p>Faylni yuklab oling, MXIK va Qadoq kodi ustunlarini to'ldiring, keyin qayta yuklang. Bitta mahsulotnikini uning Tahrirlash oynasida yozsa ham bo'ladi.</p><button class="btn" data-act="taxexport">${icon('download')} Mahsulotlar ro'yxati</button><label class="btn">${icon('upload')} To'ldirilgan fayl<input type="file" id="taxfile" accept=".xlsx,.xls,.csv" hidden></label></div></section></div>
    <section class="panel">${hd('receipt-text', 'mint', 'Fiskal cheklar')}${table([{ t: 'Vaqti', c: 'main', f: x => when(x.created_at) }, { t: 'Turi', f: x => html`${x.kind === 'savdo' ? 'Savdo' : 'Qaytarish'}${x.mode === 'sinov' && html` <span class="tag">sinov</span>`}` }, { t: 'Summa', c: 'num', f: x => som(x.total) }, { t: 'Holati', f: x => html`<span class="tag ${x.status === 'xato' ? 'bad' : x.status !== 'tayyor' && 'warn'}">${FS[x.status]}</span><small>${x.error}</small>` }, { t: '', c: 'act', f: x => html`${x.status === 'tayyor' ? /^https:/.test(x.result?.url || '') && html`<a class="btn" href="${x.result.url}" target="_blank" rel="noopener">Tekshirish</a>` : (x.status !== 'yuborilmoqda' || x.stale) && html`<button class="btn" data-act="fretry" data-id="${x.id}" data-s="${x.status}">Yuborish</button>`}` }], r.rows, "Rejim yoqilgandan keyingi cheklar shu yerda ko'rinadi")}</section>`);
  $('#tax').onsubmit = e => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.target)); attempt(async () => { await rpc('save_settings', { p: { ...f, tin: f.tin.trim(), delivery_mxik: f.delivery_mxik.trim(), vat_payer: !!f.vat_payer } }); toast('Saqlandi'); refresh(); }, $('button', e.target)); };
  $('#taxfile').onchange = e => attempt(async () => {
    const X = await xl(), wb = X.read(await e.target.files[0].arrayBuffer()), rows = X.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { raw: false });
    const list = rows.filter(x => x.Kod).map(x => ({ code: String(x.Kod).trim(), mxik: String(x.MXIK ?? '').replace(/\D/g, ''), pack_code: String(x['Qadoq kodi'] ?? '').trim(), vat: x.QQS === undefined || x.QQS === '' ? null : num(x.QQS) }));
    const wrong = list.find(x => x.mxik && x.mxik.length !== 17); if (wrong) throw bad(`${wrong.code}: MXIK kodi 17 ta raqam bo'lishi kerak`); if (!list.length) throw bad('Faylda Kod ustuni topilmadi');
    toast(`${await rpc('save_tax_codes', { p: list })} ta mahsulot yangilandi`); refresh();
  });
}
export const taxExport = async () => { await loadProducts(); return save(products.map(p => ({ Kod: p.code, Nomi: p.name, MXIK: p.mxik, 'Qadoq kodi': p.pack_code, QQS: p.vat ?? '' })), 'mxik-kodlar'); };
export async function fiscalRetry({ id, s }) {
  if (s === 'yuborilmoqda' && !await confirmBox('Qayta yuborish', "Operatordan javob kelmagan. Avval operator kabinetida shu chek yo'qligini tekshiring, aks holda ikki marta yoziladi.", 'Tekshirdim, yuborish')) return;
  if (s !== 'kutmoqda') await rpc('fiscal_retry', { p_id: id }); const r = await api(`/fiscal/${id}`); toast(r.status === 'tayyor' ? 'Fiskal chek tayyor' : r.error || 'Navbatda', r.status === 'xato'); refresh();
}
