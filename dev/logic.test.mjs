// Mantiqiy qoidalar va tasodifiy amallar sinovi: baza natijasi mustaqil hisob bilan solishtiriladi.
import assert from 'node:assert/strict';
import { randomUUID as id } from 'node:crypto';
import { makeDb, rpc } from './db.mjs';

const db = await makeDb();
const user = async e => (await db.query('insert into auth.users(email) values ($1) returning id', [e])).rows[0].id;
const [sa, o, k] = [await user('sa'), await user('o'), await user('k')];
await db.query('insert into super_admins values ($1)', [sa]);
const as = u => (f, a) => rpc(db, 'authenticated', u, f, a), own = as(o), kas = as(k);
const day = n => new Date(Date.now() + 5 * 36e5 + n * 864e5).toISOString().slice(0, 10), today = day(0), rep = () => own('report', { p_from: today, p_to: today });
const store = await as(sa)('sa_create_store', { p: { name: 'S', phone: '', owner_email: 'o', kassa_email: 'k', plan: 'vip', owner_user: o, kassa_user: k } });
const seller = await own('save_seller', { p: { name: 'Ali', pin: '1111', percentage: 5 } }), seller2 = await own('save_seller', { p: { name: 'Vali', pin: '2222' } });
let n = 0; const add = (cost, price, stock, unit = 'dona') => own('save_product', { p: { code: 'c' + ++n, name: 'M' + n, cost, price, stock, unit, warning: 1 } });
const prod = async i => (await own('list_products')).find(x => x.id === i), cust = async i => (await own('list_customers')).find(x => x.id === i);
const sell = (pid, qty, price, pay, x = {}) => kas('create_sale', { p: { id: id(), seller_id: seller, items: [{ product_id: pid, qty, price }], pay, ...x } });
const errs = []; let done = 0;
const t = async (name, f) => { try { await f(); done++; } catch (e) { errs.push(`${name}: ${e.message.split('\n').slice(0, 6).join(' ')}`); } };

await t("kirim: tan narx o'rtacha hisoblanadi, 0 narx eskisini o'chirmaydi", async () => {
  const p = await add(100, 300, 10); await own('receive_stock', { p_items: [{ product_id: p, qty: 10, cost: 200 }] });
  assert.equal((await prod(p)).cost, 150);
  await own('receive_stock', { p_items: [{ product_id: p, qty: 5, cost: 0 }] }); assert.equal((await prod(p)).cost, 150);
  const q = await add(100, 300, 0); await own('receive_stock', { p_items: [{ product_id: q, qty: 1, cost: 180 }] }); assert.equal((await prod(q)).cost, 180);
});
await t("Excel: faylda yo'q ustun eski qiymatni o'chirmaydi", async () => {
  const p = await add(700, 900, 3, 'kilo'), c = (await prod(p)).code;
  await own('import_products', { p: [{ code: c, name: 'Yangi nom', price: 950, stock: 8, cost: null, unit: null, warning: null }, { code: 'yangi1', name: 'Y', price: 5, stock: 1, cost: null, unit: null, warning: null }] });
  const r = await prod(p); assert.deepEqual([r.name, r.cost, r.price, r.stock, r.unit, r.warning], ['Yangi nom', 700, 950, 8, 'kilo', 1]);
});
await t("nasiya: yangi qarz muddati o'tgan eski qarzni yashirmaydi", async () => {
  const p = await add(1, 1000, 50), c = id(), C = days => ({ customer: { id: c, name: 'Hasan', phone: '', days } });
  await sell(p, 1, 1000, { debt: 1000 }, C(3)); await sell(p, 1, 1000, { debt: 1000 }, C(30)); assert.equal((await cust(c)).due_on, day(3));
  await kas('pay_debt', { p_id: id(), p_customer: c, p_amount: 2000, p_method: 'card', p_seller: seller }); await sell(p, 1, 1000, { debt: 1000 }, C(30)); assert.equal((await cust(c)).due_on, day(30));
  await sell(p, 1, 1000, { cash: 1000 }, { customer: { id: c, name: 'Hasan', phone: '+998901112233' } }); assert.equal((await cust(c)).phone, '+998901112233');
});
await t("xarajat: takror yuborilsa bitta, kelajak sanasi yo'q, bo'lim o'chsa tarix qoladi", async () => {
  await own('save_expense_cat', { p: { type: 'korxona', name: 'Ijara' } }); const L = () => own('list_expenses', { p_from: day(-1), p_to: day(1) }), cat = (await L()).cats[0].id, e = { id: id(), cat_id: cat, amount: 500, spent_on: today };
  await own('add_expense', { p: e }); await own('add_expense', { p: e }); assert.equal((await rep()).expenses, 500);
  await assert.rejects(own('add_expense', { p: { ...e, id: id(), spent_on: day(1) } }), /kelajak/i);
  await own('delete_expense_cat', { p_id: cat }); assert.equal((await rep()).expenses, 500); assert.equal((await L()).cats[0].deleted, true);
  await assert.rejects(own('add_expense', { p: { ...e, id: id() } }), /topilmadi/);
});
await t('smena: kassadan olingan xarajat va boshqa sotuvchi chekining vozvrati hisobga kiradi', async () => {
  const p = await add(1, 1000, 50), h = id(), s = id(); await kas('open_shift', { p_id: h, p_seller: seller2, p_cash: 10000 });
  await sell(p, 2, 1000, { cash: 2000 }, { id: s });
  await own('save_expense_cat', { p: { type: 'korxona', name: 'Yetkazish' } }); const l = await own('list_expenses', { p_from: today, p_to: today });
  assert.deepEqual(l.shifts.map(x => x.id), [h]);
  await own('add_expense', { p: { id: id(), cat_id: l.cats.find(x => !x.deleted).id, amount: 3000, spent_on: today, shift_id: h } });
  await own('return_items', { p: { id: id(), sale_id: s, method: 'cash', items: [{ item_id: (await own('get_sale', { p_id: s })).items[0].id, qty: 1 }] } });
  const r = await kas('close_shift', { p_id: h, p_counted: 6000 }); assert.equal(r.expected, 6000);
  await assert.rejects(own('add_expense', { p: { id: id(), cat_id: l.cats.find(x => !x.deleted).id, amount: 1, spent_on: today, shift_id: h } }), /smena/i);
});
await t("250 ta tasodifiy amal: qoldiq, qarz, kassa, hisobot mos", async () => {
  let x = +process.env.SEED || 11; const rnd = m => (x = x * 16807 % 2147483647) % m, one = a => a[rnd(a.length)];
  const base = await rep(), P = [], C = [0, 1, 2, 3].map(i => ({ id: id(), name: 'Mijoz' + i, debt: 0 })), S = [], sh = id();
  for (let i = 0; i < 8; i++) { const kg = i % 2, cost = 500 + rnd(9000), price = cost + 1 + rnd(4000); P.push({ id: await add(cost, price, 1000, kg ? 'kilo' : 'dona'), cost, price, stock: 1000, kg }); }
  await kas('open_shift', { p_id: sh, p_seller: seller, p_cash: 7000 });
  let till = 7000, rev = 0, prof = 0, paid = 0, exp = 0, money = 0; const cat = (await own('list_expenses', { p_from: today, p_to: today })).cats.find(c => !c.deleted).id;
  const R = (q, pr) => Math.round(pr * Math.round(q * 1000) / 1000);
  for (let i = 0; i < 250; i++) {
    const a = rnd(10);
    if (a < 6) {
      const items = [...new Set([one(P), one(P), one(P)])].map(p => ({ p, q: p.kg ? (1 + rnd(3000)) / 1000 : 1 + rnd(4) })), sub = items.reduce((s, y) => s + R(y.q, y.p.price), 0), disc = rnd(3) ? 0 : rnd(Math.min(sub, 900)), del = rnd(4) ? 0 : 5000, tot = sub - disc + del;
      const c = one(C), w = rnd(5), h = Math.floor(tot / 3), pay = [{ cash: tot }, { card: tot }, { visa: tot }, { debt: tot }, { cash: h, card: h, debt: tot - 2 * h }][w], s = { id: id(), items, pay, disc, sub, del, c, left: tot - del };
      const args = { p: { id: s.id, seller_id: seller, shift_id: sh, delivery: del, discount: disc, pay, customer: { id: c.id, name: c.name, days: 5 }, items: items.map(y => ({ product_id: y.p.id, qty: y.q, price: y.p.price })) } };
      await kas('create_sale', args); if (!rnd(5)) await kas('create_sale', args);
      items.forEach(y => { y.p.stock -= y.q; y.back = 0; prof += R(y.q, y.p.price - y.p.cost); }); prof -= disc; rev += tot; c.debt += pay.debt || 0; till += pay.cash || 0; money += tot - (pay.debt || 0); S.push(s);
    } else if (a < 8 && S.length) {
      const s = one(S), g = (await own('get_sale', { p_id: s.id })).items, take = g.map((it, j) => ({ it, y: s.items.find(y => y.p.id && it.code && y.q === it.qty && y.p.price === it.price), left: +(it.qty - it.returned_qty).toFixed(3) })).filter(z => z.left > 0); if (!take.length) continue;
      const z = one(take), q = rnd(2) ? z.left : z.y.p.kg ? Math.max(.001, +(z.left / 2).toFixed(3)) : 1;
      const r = await own('return_items', { p: { id: id(), sale_id: s.id, method: 'cash', items: [{ item_id: z.it.id, qty: q }] } });
      z.y.p.stock += q; s.left -= r.amount; assert(s.left >= 0 && r.amount >= 0 && r.paid >= 0, `vozvrat chekdan oshdi ${s.left}`); s.c.debt -= r.debt_part; till -= r.paid; rev -= r.amount; money -= r.paid; s.ret = true;
      if (take.length === 1 && q === z.left) assert.equal(s.left, 0, "to'liq qaytarilgan chekda summa qoldi");
    } else if (a === 8) { const c = one(C); if (c.debt > 0) { const m = 1 + rnd(c.debt), w = one(['cash', 'card']); await kas('pay_debt', { p_id: id(), p_customer: c.id, p_amount: m, p_method: w, p_seller: seller }); c.debt -= m; paid += m; money += m; if (w === 'cash') till += m; } }
    else { const m = 100 + rnd(900), t = rnd(2); await own('add_expense', { p: { id: id(), cat_id: cat, amount: m, spent_on: today, shift_id: t ? sh : null } }); exp += m; if (t) till -= m; }
  }
  for (const p of P) assert.equal((await prod(p.id)).stock, +p.stock.toFixed(3), 'qoldiq');
  for (const c of C) assert.equal((await cust(c.id))?.debt ?? 0, c.debt, 'qarz');
  const r = await rep(), d = f => +(r[f] - base[f]).toFixed(2);
  assert.deepEqual([d('revenue'), d('debt_paid'), d('expenses'), d('money_in')], [rev, paid, exp, money], 'hisobot');
  assert.equal(r.net, r.profit - r.expenses); assert.equal((await kas('close_shift', { p_id: sh, p_counted: 0 })).expected, till, 'smena');
  // Hammasi qaytarilsa savdo faqat yetkazishdan iborat, foyda esa 0 bo'lib qoladi
  for (const s of S) { const l = (await own('get_sale', { p_id: s.id })).items.filter(i => i.qty > i.returned_qty); if (l.length) await own('return_items', { p: { id: id(), sale_id: s.id, method: 'card', items: l.map(i => ({ item_id: i.id, qty: +(i.qty - i.returned_qty).toFixed(3) })) } }); }
  const e = await rep(); assert.equal(+(e.revenue - base.revenue).toFixed(2), S.reduce((a, s) => a + s.del, 0), 'qaytgandan keyin savdo'); assert.equal(+(e.profit - base.profit).toFixed(2), 0, 'qaytgandan keyin foyda');
  const mv = (await db.query(`select p.id from products p join lateral (select after from stock_moves m where m.product_id = p.id order by m.id desc limit 1) m on true where m.after <> p.stock`)).rows; assert.equal(mv.length, 0, 'ombor tarixi');
});
await t("do'konni o'chirish xarajat va smenalar bilan ham ishlaydi", async () => { assert.equal((await as(sa)('sa_delete_store', { p_id: store })).length, 2); });
for (const e of errs) console.log('XATO', e);
console.log(`mantiq: ${done} o'tdi, ${errs.length} yiqildi`); process.exit(errs.length ? 1 : 0);
