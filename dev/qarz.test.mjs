// Qarz daftari, chegirma, yetkazish, ta'minotchi, sanoq, bir nechta do'kon va fiskal navbat sinovi.
import assert from 'node:assert/strict';
import { randomUUID as id } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { makeDb, rpc } from './db.mjs';

const day = n => new Date(Date.now() + 5 * 36e5 + n * 864e5).toISOString().slice(0, 10), today = day(0);
const errs = []; let done = 0;
const t = async (name, f) => { try { await f(); done++; } catch (e) { errs.push(`${name}: ${e.message.split('\n').slice(0, 8).join(' ')}`); } };

const db = await makeDb();
const user = async (d, e) => (await d.query('insert into auth.users(email) values ($1) returning id', [e])).rows[0].id;
const [sa, o, k, k2] = [await user(db, 'sa'), await user(db, 'o'), await user(db, 'k'), await user(db, 'k2')];
await db.query('insert into super_admins values ($1)', [sa]);
const as = (u, s) => (f, a) => rpc(db, 'authenticated', u, f, a, s), sup = as(sa), kas = as(k), bot = (f, a) => rpc(db, 'service_role', null, f, a);
const mk = (name, kassa, x = {}) => sup('sa_create_store', { p: { name, phone: '', owner_email: 'o', kassa_email: name, plan: 'oylik', ends_on: day(3), owner_user: o, kassa_user: kassa, ...x } });
const A = await mk('A', k); let own = as(o);
const seller = await own('save_seller', { p: { name: 'Ali', pin: '1111', percentage: 0 } });
let n = 0; const add = (cost, price, stock) => own('save_product', { p: { code: 'c' + ++n, name: 'M' + n, cost, price, stock, unit: 'dona', warning: 0 } });
const prod = async (i, w = own) => (await w('list_products')).find(x => x.id === i), cust = async i => (await own('list_customers')).find(x => x.id === i);
const sell = (pid, qty, price, pay, x = {}) => kas('create_sale', { p: { id: id(), seller_id: seller, items: [{ product_id: pid, qty, price }], pay, ...x } });
const rep = () => own('report', { p_from: today, p_to: today }), open = async c => (await own('customer_history', { p_id: c })).debts;
const C = (name, phone, due_on, x = {}) => ({ customer: { id: x.id || id(), name, phone, due_on } });

await t("qarz: har birining o'z muddati bor, to'lov muddati yaqinini yopadi", async () => {
  const p = await add(1, 1000, 99), c = id(); await sell(p, 5, 1000, { debt: 5000 }, C('Hasan', '+998901112233', day(20), { id: c })); await sell(p, 2, 1000, { cash: 500, debt: 1500 }, C('Hasan', '', day(5), { id: c }));
  assert.deepEqual((await open(c)).map(d => [d.left, d.due_on]), [[1500, day(5)], [5000, day(20)]]); assert.equal((await cust(c)).due_on, day(5));
  await kas('pay_debt', { p_id: id(), p_customer: c, p_amount: 2000, p_method: 'cash', p_seller: seller });
  assert.deepEqual((await open(c)).map(d => [d.left, d.due_on]), [[4500, day(20)]]); const u = await cust(c); assert.deepEqual([u.debt, u.due_on, u.late_sum], [4500, day(20), 0]);
  await own('set_debt_due', { p_debt: (await open(c))[0].id, p_due: day(-2) }); assert.deepEqual([(await cust(c)).late, (await cust(c)).late_sum], [true, 4500]);
  await assert.rejects(sell(p, 1, 1000, { debt: 1000 }, C('Hasan', '', day(-1), { id: c })), /sanasi/); await assert.rejects(sell(p, 1, 1000, { debt: 1000 }, C('Hasan', '', day(500), { id: c })), /sanasi/);
});
await t("qarz: bir xil telefonli yangi mijoz ikkilanmaydi, telefonsiz alohida qoladi", async () => {
  const p = await add(1, 1000, 99), a = id(), b = id(); await sell(p, 1, 1000, { debt: 1000 }, C('Vali', '+998 93 555 66 77', day(3), { id: a }));
  const r = await sell(p, 1, 1000, { debt: 1000 }, C('Vali aka', '935556677', day(3), { id: b })); assert.equal(r.customer_id, a); assert.equal((await cust(a)).debt, 2000); assert.equal(await cust(b), undefined);
  await assert.rejects(own('save_customer', { p: { name: 'X', phone: '93 555-66-77' } }), /Vali/);
});
await t("eski daftar qarzi savdoga kirmaydi, xato yozilsa o'chadi, to'langani o'chmaydi", async () => {
  const b = await rep(), c = await own('save_customer', { p: { name: 'Eski', phone: '', debt_limit: null } }), d = id(), e = { p: { id: d, customer_id: c, amount: 7000, due_on: day(-3), note: 'daftar' } };
  await own('add_debt', e); await own('add_debt', e); assert.equal((await cust(c)).debt, 7000); assert.equal((await rep()).revenue, b.revenue);
  await own('delete_debt', { p_id: d }); assert.equal((await cust(c)).debt, 0); await own('add_debt', e); await kas('pay_debt', { p_id: id(), p_customer: c, p_amount: 1, p_method: 'cash' });
  await assert.rejects(own('delete_debt', { p_id: d }), /to'langan/); assert.equal((await rep()).money_in, b.money_in + 1);
});
await t("limitdan oshgan qarz va chegirma yo'qolmaydi, belgilanadi", async () => {
  const p = await add(1, 1000, 99), c = await own('save_customer', { p: { name: 'Limitli', phone: '', debt_limit: 1500 } }), flag = async i => (await own('get_sale', { p_id: i })).over_limit;
  await own('save_settings', { p: { discount_max: 10, discounts: [3, 5] } }); const s = [id(), id(), id(), id()];
  await sell(p, 1, 1000, { debt: 1000 }, { id: s[0], ...C('L', '', day(3), { id: c }) }); await sell(p, 1, 1000, { debt: 1000 }, { id: s[1], ...C('L', '', day(3), { id: c }) });
  await sell(p, 1, 1000, { cash: 900 }, { id: s[2], discount: 100, discount_pct: 10 }); await sell(p, 1, 1000, { cash: 500 }, { id: s[3], discount: 500 });
  assert.deepEqual([await flag(s[0]), await flag(s[1]), await flag(s[2]), await flag(s[3])], [false, true, false, true]); assert.equal((await own('list_sales', { p: { from: today, to: today, method: 'flag' } })).count, 2);
  for (const bad of [{ discount_max: 101 }, { discounts: [0] }, { discounts: 'x' }, { debt_days: 0 }, { boshqa: 1 }, { fiscal: 'haqiqiy' }, { tin: '12' }]) await assert.rejects(own('save_settings', { p: bad }), undefined, JSON.stringify(bad));
  await assert.rejects(kas('save_settings', { p: {} }), e => e.code === 'PT403');
});
const dlv = (o = {}) => ({ delivery: 15000, cod: true, delivery_info: { address: 'Chilonzor 5', deliver_on: today, deliver_time: '18:00' }, ...C('Malika', '+998977778899', today), ...o });
await t('yetkazish: pul yetganda kassaga tushadi, qarz yopiladi', async () => {
  const p = await add(600, 1000, 99), h = id(), s = id(), b = await rep(); await kas('open_shift', { p_id: h, p_seller: seller, p_cash: 0 });
  const r = await sell(p, 5, 1000, { debt: 20000 }, { id: s, shift_id: h, ...dlv() }); let a = await rep(); assert.equal(a.profit - b.profit, 2000, 'haq kuryerniki'); assert.equal(a.money_in, b.money_in);
  assert.equal((await cust(r.customer_id)).due_on, null, "yo'ldagi pul muddatli qarz emas");
  await own('save_courier', { p: { name: 'Bek', phone: '' } }); let kd = await kas('kassa_data'); assert.deepEqual([kd.deliveries.length, kd.deliveries[0].due], [1, 20000]);
  assert.equal((await kas('delivery_set', { p: { id: s, status: 'yolda', courier_id: kd.couriers[0].id } })).courier, 'Bek');
  const x = { p: { id: s, status: 'yetkazildi', method: 'cash', pay_id: id(), seller_id: seller } }; await kas('delivery_set', x); await kas('delivery_set', x);
  a = await rep(); assert.equal(a.money_in - b.money_in, 20000); assert.equal((await cust(r.customer_id)).debt, 0); await assert.rejects(kas('delivery_set', { p: { id: s, status: 'bekor', pay_id: id() } }), /yopilgan/);
  assert.equal((await kas('close_shift', { p_id: h, p_counted: 0 })).expected, 20000); const l = await own('list_deliveries', { p_from: today, p_to: today }); assert.deepEqual([l.couriers[0].done, l.couriers[0].fees], [1, 15000]);
});
await t("yetkazish: pul olinmasa nasiyaga aylanadi; bekor bo'lsa hammasi 0 ga qaytadi", async () => {
  const p = await add(600, 1000, 10), b = await rep(), s = id(), u = id(), c = (await sell(p, 2, 1000, { debt: 17000 }, { id: s, ...dlv() })).customer_id;
  await kas('delivery_set', { p: { id: s, status: 'yetkazildi', seller_id: seller } }); assert.deepEqual([(await cust(c)).debt, (await cust(c)).due_on], [17000, today]);
  await own('save_settings', { p: { delivery_own: true } }); const b2 = await rep(); await sell(p, 3, 1000, { debt: 18000 }, { id: u, ...dlv() }); assert.equal((await rep()).profit - b2.profit, 1200 + 15000, "haq do'konniki");
  await kas('delivery_set', { p: { id: u, status: 'bekor', pay_id: id(), seller_id: seller } }); const a = await rep();
  assert.deepEqual([a.revenue, a.profit, a.money_in], [b2.revenue, b2.profit, b2.money_in]); assert.equal((await prod(p)).stock, 8); assert.equal((await cust(c)).debt, 17000);
  const w = id(); await sell(p, 1, 1000, { cash: 16000 }, { id: w, ...dlv({ cod: false }) }); await assert.rejects(kas('delivery_set', { p: { id: w, status: 'bekor', pay_id: id() } }), /egasi/);
  await own('delivery_set', { p: { id: w, status: 'bekor', pay_id: id(), method: 'cash' } }); assert.equal((await rep()).profit, b2.profit); assert.equal((await rep()).money_in, b2.money_in);
  // Yetkazib bo'lingan buyurtma qaytsa, haq qaytmaydi va foydada qoladi
  const y = id(); await sell(p, 1, 1000, { cash: 16000 }, { id: y, ...dlv({ cod: false }) }); await kas('delivery_set', { p: { id: y, status: 'yetkazildi' } });
  await own('return_items', { p: { id: id(), sale_id: y, items: [{ item_id: (await own('get_sale', { p_id: y })).items[0].id, qty: 1 }] } }); assert.equal((await rep()).profit - b2.profit, 15000); assert(b);
});
await t("ta'minotchi: qarz, to'lov, bekor qilish", async () => {
  const p = await add(100, 300, 10), s = await own('save_supplier', { p: { name: 'Zavod', opening: 500 } }), h = id(), u = id(), debt = async () => (await own('list_suppliers')).suppliers[0].debt; await kas('open_shift', { p_id: h, p_seller: seller, p_cash: 5000 });
  const pr = { p: { id: u, supplier_id: s, items: [{ product_id: p, qty: 10, cost: 200 }], paid: 600, shift_id: h, due_on: day(9) } }; await own('save_purchase', pr); assert.equal(await own('save_purchase', pr), 0);
  assert.deepEqual([(await prod(p)).stock, (await prod(p)).cost, await debt()], [20, 150, 1900]); assert.equal(await own('pay_supplier', { p: { id: id(), supplier_id: s, amount: 400, shift_id: h } }), 1500);
  await assert.rejects(own('pay_supplier', { p: { id: id(), supplier_id: s, amount: 9999 } }), /oshmasin/);
  await own('cancel_purchase', { p_id: u }); await own('cancel_purchase', { p_id: u }); assert.deepEqual([(await prod(p)).stock, (await prod(p)).cost, await debt()], [10, 100, 100]);
  assert.equal((await kas('close_shift', { p_id: h, p_counted: 0 })).expected, 4600);
});
await t("sanoq: sanash paytidagi savdo yo'qolmaydi", async () => {
  const p = await add(100, 300, 10), q = await add(50, 90, 4); await sell(p, 3, 300, { cash: 900 });
  assert.deepEqual(await own('stocktake', { p: { items: [{ product_id: p, counted: 8, seen: 10 }, { product_id: q, counted: 5, seen: 4 }] } }), { count: 2, shortage: 200, surplus: 50 }); assert.deepEqual([(await prod(p)).stock, (await prod(q)).stock], [5, 5]);
});
await t('xarajat tahriri', async () => {
  await own('save_expense_cat', { p: { type: 'korxona', name: 'I' } }); const L = () => own('list_expenses', { p_from: today, p_to: today }), cat_id = (await L()).cats[0].id, e = { id: id(), cat_id, amount: 500, spent_on: today };
  await own('add_expense', { p: e }); await own('edit_expense', { p: { ...e, amount: 700 } }); assert.equal((await L()).rows[0].amount, 700); await assert.rejects(own('edit_expense', { p: { ...e, spent_on: day(1) } }), /kelajak/);
});
await t('fiskal navbat: summalar aniq, ikki marta yuborilmaydi, qaytarish asl chekdan keyin ketadi', async () => {
  await own('save_settings', { p: { fiscal: 'sinov', vat_payer: true, discount_max: 100 } }); const p = await add(1, 3333, 99), q = await add(1, 1000, 99), s = id();
  await own('save_tax_codes', { p: [{ code: 'c' + (n - 1), mxik: '1'.repeat(17), vat: null }] }); await assert.rejects(own('save_tax_codes', { p: [{ code: 'c1', mxik: '12' }] }), /17/);
  await kas('create_sale', { p: { id: s, seller_id: seller, items: [{ product_id: p, qty: 3, price: 3333 }, { product_id: q, qty: 1, price: 1000 }], discount: 1001, delivery: 500, pay: { cash: 5000, debt: 5498 }, ...C('F', '', day(2)) } });
  const g = await own('get_sale', { p_id: s }), r = id(); await own('return_items', { p: { id: r, sale_id: s, items: [{ item_id: g.items[0].id, qty: 1 }] } });
  const [f, ...x] = await bot('bot_fiscal_next'); assert.equal(x.length, 0); assert.deepEqual([f.id, f.cash, f.card, f.credit, f.total], [s, 5000, 0, 5498, 10498]); assert.equal(f.items.reduce((a, i) => a + i.sum - i.discount, 0), f.total); assert.equal(f.items.filter(i => i.mxik.length === 17).length, 1);
  assert(f.items.every(i => Math.abs(i.vat - (i.sum - i.discount) * 12 / 112) < .01)); assert.equal((await bot('bot_fiscal_next', { p_id: s })).length, 0);
  await bot('bot_fiscal_done', { p_id: s, p_result: { url: 'u' }, p_error: null }); assert.equal((await kas('fiscal_get', { p_id: s })).status, 'tayyor');
  const [z] = await bot('bot_fiscal_next', { p_id: r }); assert.equal(z.origin.url, 'u'); assert.equal(z.items.reduce((a, i) => a + i.sum - i.discount, 0), z.total); assert.equal(z.cash + z.card + z.credit, z.total);
  await bot('bot_fiscal_done', { p_id: r, p_result: null, p_error: 'xato' }); await own('fiscal_retry', { p_id: r }); assert.equal((await own('list_fiscal')).counts.kutmoqda, 1);
  await assert.rejects(kas('bot_fiscal_next'), e => e.code === '42501');
});
await t("bir nechta do'kon: sarlavhasiz yozilmaydi, ko'chirish, umumiy hisobot, tarif", async () => {
  const B = await mk('B', k2), b = as(o, B); await assert.rejects(own('list_products'), /tanlang/); own = as(o, A);
  const p = await add(100, 300, 10), code = (await prod(p)).code; await kas('kassa_data'); await assert.rejects(as(k, B)('kassa_data'), e => e.code === 'PT403');
  assert.equal((await b('my_profile')).store, 'B'); assert.equal((await as(o)('my_profile')).stores.length, 2); const m = { p: { id: id(), to: B, items: [{ product_id: p, qty: 4 }] } };
  await own('transfer_stock', m); await own('transfer_stock', m); const x = (await b('list_products')).find(y => y.code === code); assert.deepEqual([(await prod(p)).stock, x.stock, x.cost], [6, 4, 100]);
  await assert.rejects(own('transfer_stock', { p: { id: id(), to: B, items: [{ product_id: p, qty: 7 }] } }), /qoldiq/); await assert.rejects(as(k)('transfer_stock', m), e => e.code === 'PT403');
  const all = await own('report_all', { p_from: today, p_to: today }); assert.deepEqual(all.map(y => y.name), ['A', 'B']); await assert.rejects(mk('C', k2, { tier: 'start' }).then(() => mk('D', k2, { tier: 'start' })).then(() => mk('E', k2, { tier: 'start' })), /tarifda/);
  assert.equal(await sup('sa_owner', { p_email: 'O' }), o); assert(!(await sup('sa_delete_store', { p_id: B })).includes(o), "egasining hisobi qolishi kerak");
});
await t('bot: qarz va obuna eslatmasi kuniga bir marta', async () => {
  await bot('bot_link', { p_code: await own('tg_link'), p_chat: 7 }); const [d] = await bot('bot_debts'); assert(d.items.length >= 2 && d.items.every(i => i.due_on <= today)); assert.equal((await bot('bot_debts')).length, 0);
  assert.equal((await bot('bot_expiring')).find(x => x.store === 'A').days, 3); assert.equal((await bot('bot_expiring')).length, 0);
});
await t("jami: mijoz qarzi qatorlar yig'indisiga, ombor tarixi qoldiqqa teng", async () => {
  assert.equal((await db.query('select 1 from customers c where debt <> (select coalesce(sum(left_amount),0) from debts where customer_id = c.id)')).rows.length, 0);
  assert.equal((await db.query('select 1 from products p join lateral (select after from stock_moves m where m.product_id = p.id order by m.id desc limit 1) m on true where m.after <> p.stock')).rows.length, 0);
  await sup('sa_delete_store', { p_id: A });
});
await t("ko'chish: eski bazadagi qarzlar yo'qolmaydi", async () => {
  const d = await makeDb('0003'), [s, ow, ka] = [await user(d, 's'), await user(d, 'o'), await user(d, 'k')]; await d.query('insert into super_admins values ($1)', [s]); const R = u => (f, a) => rpc(d, 'authenticated', u, f, a);
  await R(s)('sa_create_store', { p: { name: 'S', phone: '', owner_email: 'o', kassa_email: 'k', plan: 'vip', owner_user: ow, kassa_user: ka } }); const se = await R(ow)('save_seller', { p: { name: 'A', pin: '1111' } }), p = await R(ow)('save_product', { p: { code: '1', name: 'M', price: 100, cost: 1, stock: 99, unit: 'dona' } }), c = id();
  for (const [q, ago] of [[5, 3], [3, 2], [2, 1]]) await R(ka)('create_sale', { p: { id: id(), seller_id: se, created_at: new Date(Date.now() - ago * 864e5).toISOString(), items: [{ product_id: p, qty: q, price: 100 }], pay: { debt: q * 100 }, customer: { id: c, name: 'H', phone: '', days: 10 } } });
  await R(ka)('pay_debt', { p_id: id(), p_customer: c, p_amount: 600, p_method: 'cash' });
  const dir = new URL('../supabase/migrations/', import.meta.url); for (const f of readdirSync(dir).sort()) if (f > '0003') await d.exec(readFileSync(new URL(f, dir), 'utf8'));
  assert.deepEqual((await R(ow)('customer_history', { p_id: c })).debts.map(x => x.left).sort(), [200, 200]); assert.equal(await R(ka)('pay_debt', { p_id: id(), p_customer: c, p_amount: 400, p_method: 'cash' }), 0);
});
for (const e of errs) console.log('XATO', e);
console.log(`qarz va boshqalar: ${done} o'tdi, ${errs.length} yiqildi`); process.exit(errs.length ? 1 : 0);
