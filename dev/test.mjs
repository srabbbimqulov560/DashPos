import assert from 'node:assert/strict';
import { randomUUID as id } from 'node:crypto';
import { makeDb, rpc } from './db.mjs';

const db = await makeDb();
const user = async e => (await db.query('insert into auth.users(email) values ($1) returning id', [e])).rows[0].id;
const [sa, o1, k1, o2, k2, stranger] = await Promise.all(['sa', 'o1', 'k1', 'o2', 'k2', 'x'].map(user));
await db.query('insert into super_admins values ($1)', [sa]);
const as = u => (fn, args) => rpc(db, 'authenticated', u, fn, args);
const fails = (p, re) => assert.rejects(p, e => (re instanceof RegExp ? re.test(e.message) : e.code === re) || assert.fail(`${e.code} ${e.message}`));
const today = new Date(Date.now() + 5 * 36e5).toISOString().slice(0, 10);
const mk = (n, o, k) => as(sa)('sa_create_store', { p: { name: n, phone: '+998901234567', owner_email: n + '@a.uz', kassa_email: n + '@k.uz', plan: 'oylik', ends_on: today, owner_user: o, kassa_user: k } });
const s1 = await mk('Bir', o1, k1); await mk('Ikki', o2, k2);
const own = as(o1), kas = as(k1);
let passed = 0; const t = async (n, f) => { try { await f(); passed++; } catch (e) { console.error('XATO:', n); throw e; } };

let p, p2, seller, cust = id();
const prod = async i => (await own('list_products')).find(x => x.id === i);
const sale = (o = {}) => ({ id: id(), seller_id: seller, items: [{ product_id: p, qty: 2, price: 1000 }], delivery: 0, discount: 0, pay: { cash: 2000 }, ...o });

await t('huquqlar', async () => {
  await fails(as(stranger)('list_products'), 'PT403');
  await fails(kas('list_products'), 'PT403'); await fails(kas('report', { p_from: today, p_to: today }), 'PT403');
  await fails(own('sa_stores'), 'PT403'); await fails(own('bot_daily'), '42501');
  await fails(rpc(db, 'anon', null, 'my_profile'), '42501');
  for (const tb of (await db.query(`select tablename t, rowsecurity r from pg_tables where schemaname='public'`)).rows) {
    assert(tb.r);
    await fails(db.transaction(async x => { await x.exec('set local role authenticated'); await x.query(`select * from public.${tb.t}`); }), '42501');
  }
});
await t('mahsulot, takror kod, sotuvchi, PIN', async () => {
  p = await own('save_product', { p: { code: '111', name: 'Non', cost: 600, price: 1000, stock: 10, unit: 'dona', warning: 5 } });
  p2 = await own('save_product', { p: { code: '222', name: 'Go`sht', cost: 70000, price: 90000, stock: 5, unit: 'kilo', warning: 1 } });
  await fails(own('save_product', { p: { code: '111', name: 'X', price: 1, stock: 1, unit: 'dona' } }), /kod/);
  seller = await own('save_seller', { p: { name: 'Ali', pin: '1234', percentage: 10 } });
  await fails(own('save_seller', { p: { name: 'Vali', pin: '1234' } }), /band/);
  assert.equal((await kas('seller_login', { p_pin: '1234' })).id, seller);
  assert.match((await as(k2)('seller_login', { p_pin: '1234' })).error, /xato/);
  assert(!('cost' in (await kas('kassa_data')).products[0]), 'kassa tan narxni ko`rmasin');
});
await t('savdo: idempotent, qoldiq, foyda', async () => {
  const s = sale({ discount: 100, pay: { cash: 900, card: 1000 } });
  await kas('create_sale', { p: s }); assert((await kas('create_sale', { p: s })).duplicate);
  assert.equal((await prod(p)).stock, 8);
  const r = await own('report', { p_from: today, p_to: today });
  assert.equal(r.revenue, 1900); assert.equal(r.profit, 700); assert.equal(r.card, 1000); assert.equal(r.top_qty[0].name, 'Non');
});
await t('noto`g`ri savdolar rad etiladi', async () => {
  await fails(kas('create_sale', { p: sale({ pay: { cash: 1 } }) }), /teng emas/);
  await fails(kas('create_sale', { p: sale({ discount: 3000, pay: {} }) }), /Chegirma/);
  await fails(kas('create_sale', { p: sale({ pay: { debt: 2000 } }) }), /mijoz/);
  await fails(kas('create_sale', { p: sale({ items: [{ product_id: p, qty: -2, price: 1000 }] }) }), /noto/);
  await fails(as(k2)('create_sale', { p: sale() }), /Sotuvchi/);
  assert.equal((await prod(p)).stock, 8);
});
await t('nasiya ikki marta, to`lov, vozvrat', async () => {
  const c = { id: cust, name: 'Hasan', phone: '', days: 10 };
  const a = sale({ customer: c, pay: { debt: 2000 } });
  await kas('create_sale', { p: a }); await kas('create_sale', { p: sale({ customer: c, pay: { cash: 500, debt: 1500 } }) });
  const debt = async () => (await own('list_customers'))[0].debt;
  assert.equal(await debt(), 3500);
  const pid = id(); await kas('pay_debt', { p_id: pid, p_customer: cust, p_amount: 1000, p_method: 'cash', p_seller: seller });
  await kas('pay_debt', { p_id: pid, p_customer: cust, p_amount: 1000, p_method: 'cash', p_seller: seller });
  assert.equal(await debt(), 2500);
  await fails(own('pay_debt', { p_id: id(), p_customer: cust, p_amount: 9999, p_method: 'cash' }), /oshmasligi/);
  const it = (await own('get_sale', { p_id: a.id })).items[0];
  const r = await own('return_items', { p: { id: id(), sale_id: a.id, method: 'cash', items: [{ item_id: it.id, qty: 1 }] } });
  assert.deepEqual([r.amount, r.debt_part, r.paid], [1000, 1000, 0]); assert.equal(await debt(), 1500);
  await fails(own('return_items', { p: { id: id(), sale_id: a.id, items: [{ item_id: it.id, qty: 2 }] } }), /soni/);
  await fails(as(o2)('return_items', { p: { id: id(), sale_id: a.id, items: [{ item_id: it.id, qty: 1 }] } }), /topilmadi/);
  assert.equal((await prod(p)).stock, 5);
});
await t('chegirmali chekni to`liq qaytarish 0 qoldiradi', async () => {
  const before = await own('report', { p_from: today, p_to: today });
  const s = sale({ items: [{ product_id: p2, qty: 0.333, price: 90000 }], discount: 777, pay: { cash: 29970 - 777 } });
  await kas('create_sale', { p: s }); const it = (await own('get_sale', { p_id: s.id })).items[0];
  for (const q of [0.1, 0.1, 0.133]) await own('return_items', { p: { id: id(), sale_id: s.id, items: [{ item_id: it.id, qty: q }] } });
  const after = await own('report', { p_from: today, p_to: today });
  assert.equal(after.revenue, before.revenue); assert.equal(after.profit, before.profit); assert.equal(after.money_in, before.money_in);
});
await t('smena kassasi', async () => {
  const h = id(); assert.equal(await kas('open_shift', { p_id: h, p_seller: seller, p_cash: 5000 }), h);
  assert.equal(await kas('open_shift', { p_id: id(), p_seller: seller, p_cash: 1 }), h);
  await kas('create_sale', { p: sale({ shift_id: h, pay: { cash: 1500, card: 500 } }) });
  const c = await kas('close_shift', { p_id: h, p_counted: 6400 }); assert.equal(c.expected, 6500); assert.equal(c.diff, -100);
});
await t('tahrir parallel savdoni yo`qotmaydi, kirim, import, nollash', async () => {
  await kas('create_sale', { p: sale() }); // 3 -> 1
  assert.equal((await prod(p)).stock, 1);
  await own('save_product', { p: { id: p, code: '111', name: 'Non', cost: 600, price: 1000, stock: 13, old_stock: 3, unit: 'dona', warning: 5 } });
  assert.equal((await prod(p)).stock, 11);
  await own('receive_stock', { p_items: [{ product_id: p, qty: 9, cost: 650 }], p_note: 'Zavod' });
  assert.equal((await prod(p)).stock, 20); assert.equal((await prod(p)).cost, 650);
  const row = (code, stock) => ({ code, name: 'N' + code, cost: 1, price: 2, stock, unit: 'dona', warning: 1 });
  assert.deepEqual(await own('import_products', { p: [row('111', 7), row('333', 4)] }), { added: 1, updated: 1 });
  await fails(own('import_products', { p: [row('5', 7), row('5', 4)] }), /takror/);
  assert.equal(await own('zero_stock'), 3); assert(await own('list_moves', { p: { from: today, to: today, kind: 'nollash' } }).then(x => x.count === 3));
});
await t('PIN bloklash, obuna muddati, bot', async () => {
  for (let i = 0; i < 10; i++) await kas('seller_login', { p_pin: '0000' });
  assert.match((await kas('seller_login', { p_pin: '1234' })).error, /1 daqiqa/);
  const code = await own('tg_link'); const bot = (f, a) => rpc(db, 'service_role', null, f, a);
  assert.equal(await bot('bot_link', { p_code: code, p_chat: 77 }), 'Bir'); assert.equal(await bot('bot_link', { p_code: code, p_chat: 88 }), null);
  assert.equal((await bot('bot_low_alerts')).length, 1); assert.equal((await bot('bot_low_alerts')).length, 0);
  assert.equal((await bot('bot_daily')).length, 1); assert.equal((await bot('bot_daily')).length, 0);
  assert.equal((await bot('bot_report', { p_chat: 77 }))[0].store, 'Bir');
  await fails(own('member_user', { p_store: s1, p_role: 'owner' }), 'PT403'); assert.equal(await own('member_user', { p_store: s1, p_role: 'kassa' }), k1);
  const save = o => as(sa)('sa_save_store', { p: { id: s1, name: 'Bir', phone: '', plan: 'oylik', status: 'faol', ends_on: today, ...o } });
  await save({ ends_on: '2020-01-01' }); await fails(kas('kassa_data'), 'PT402'); assert.equal((await own('my_profile')).active, false);
  await save({ status: 'bloklangan' }); await fails(own('list_products'), 'PT402');
  assert.equal((await as(sa)('sa_delete_store', { p_id: s1 })).length, 2);
});
await t('boshqa o`qish funksiyalari', async () => {
  const o = as(o2); await o('save_expense_cat', { p: { type: 'soliq', name: 'QQS' } });
  const c = (await o('list_expenses', { p_from: today, p_to: today })).cats[0].id;
  await o('add_expense', { p: { cat_id: c, amount: 500, spent_on: today } }); await fails(own('add_expense', { p: { cat_id: c, amount: 1, spent_on: today } }), 'PT403');
  assert.equal((await o('report', { p_from: '2026-01-01', p_to: today })).net, -500);
  for (const f of ['list_sellers', 'list_shifts', 'list_customers']) assert.deepEqual(await o(f), []);
  assert.equal((await o('list_sales', { p: { from: today, to: today } })).count, 0); assert.deepEqual(await as(sa)('sa_requests'), []);
});
console.log(`${passed} ta sinov o'tdi`);
process.exit(0);
