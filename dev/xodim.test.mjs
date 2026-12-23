// Xodim ruxsatlari, kim nima qilgani tarixi, Telegram navbati, kassada qaytarish va Excel sinovi.
import assert from 'node:assert/strict';
import { randomUUID as id } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { makeDb, rpc } from './db.mjs';

const day = n => new Date(Date.now() + 5 * 36e5 + n * 864e5).toISOString().slice(0, 10), today = day(0);
const errs = []; let done = 0;
const t = async (name, f) => { try { await f(); done++; } catch (e) { errs.push(`${name}: ${e.message.split('\n').slice(0, 30).join(' ')}`); } };
const db = await makeDb();
const user = async (d, e) => (await d.query('insert into auth.users(email) values ($1) returning id', [e])).rows[0].id;
const [sa, o, k, x, o2, k2] = [await user(db, 'sa'), await user(db, 'o'), await user(db, 'k'), await user(db, 'x'), await user(db, 'o2'), await user(db, 'k2')];
await db.query('insert into super_admins values ($1)', [sa]);
const as = (u, s) => (f, a) => rpc(db, 'authenticated', u, f, a, s), own = as(o), kas = as(k), staff = as(x), bot = (f, a) => rpc(db, 'service_role', null, f, a);
const mk = (name, owner, kassa) => as(sa)('sa_create_store', { p: { name, phone: '', owner_email: name, kassa_email: 'k' + name, plan: 'vip', owner_user: owner, kassa_user: kassa } });
const S = await mk('A', o, k); await mk('B', o2, k2);
const worker = (p = {}) => own('save_seller', { p: { name: 'Dilnoza', percentage: 0, ...p } });
const w = await worker({ pin: '1111', perms: ['mahsulot'] }), plain = await own('save_seller', { p: { name: 'Jasur', pin: '2222' } });
const P = (n, q = {}) => ({ code: 'c' + n, name: 'Olma ' + n, cost: 700, price: 1000, stock: 10, unit: 'dona', warning: 2, ...q });
const log = async (a = {}) => (await own('list_audit', { p: { from: today, to: today, ...a } })).rows;
const no = p => assert.rejects(p, /huquqingiz/);

await t("xodim: login egasi orqali ochiladi, begona do'kon xodimiga ochilmaydi", async () => {
  await no(staff('list_products')); assert.equal((await own('staff_user', { p_seller: w })).user_id, null);
  await assert.rejects(as(o2)('staff_user', { p_seller: w }), /topilmadi/); await no(kas('staff_user', { p_seller: w })); await assert.rejects(own('bot_staff_add', { p_user: x, p_seller: w }), /permission denied/);
  await bot('bot_staff_add', { p_user: x, p_seller: w }); assert.equal((await own('staff_user', { p_seller: w })).user_id, x);
  const me = await staff('my_profile'); assert.deepEqual([me.role, me.name, me.perms, 'tin' in me.settings], ['xodim', 'Dilnoza', ['mahsulot'], false]);
  assert.equal((await own('list_sellers')).find(s => s.id === w).login, true);
});
await t("xodim faqat ruxsat berilgan ishni qiladi", async () => {
  assert.ok(await staff('list_products'));
  for (const [f, a] of [['list_sales', { p: { from: today, to: today } }], ['list_customers'], ['list_expenses', { p_from: today, p_to: today }], ['report', { p_from: today, p_to: today }], ['list_shifts'], ['list_sellers'], ['save_seller', { p: { id: w, name: 'X', perms: ['hisobot'] } }],
    ['save_settings', { p: { nasiya: true } }], ['list_audit', { p: { from: today, to: today } }], ['zero_stock'], ['tg_link'], ['kassa_data'], ['kassa_sales'], ['seller_login', { p_pin: '1111' }], ['staff_user', { p_seller: w }]]) await no(staff(f, a));
  await no(kas('save_product', { p: P(9) })); await no(kas('list_audit', { p: { from: today, to: today } }));
  await assert.rejects(own('save_seller', { p: { id: w, name: 'Dilnoza', perms: ['hammasi'] } }), /check/);
  await worker({ id: w, blocked: true }); await no(staff('list_products')); assert.deepEqual((await staff('my_profile')).perms, []); await worker({ id: w, blocked: false }); assert.ok(await staff('list_products'));
  assert.deepEqual((await own('list_sellers')).find(s => s.id === w).perms, ['mahsulot'], "perms yuborilmasa o'zgarmaydi");
});
let p1;
await t("tarix: kim, nimani, qanchadan qanchaga; egasiga faqat xodim ishi boradi", async () => {
  p1 = await staff('save_product', { p: P(1) });
  await staff('save_product', { p: { ...P(1), id: p1, price: 1250000, stock: 12.5, old_stock: 10 } }); await own('save_product', { p: { ...P(1), id: p1, price: 1000, stock: 12.5, old_stock: 12.5 } });
  await staff('save_product', { p: { ...P(1), id: p1, price: 1000, stock: 12.5, old_stock: 12.5 } });   // hech narsa o'zgarmadi
  const l = (await log({ kind: 'mahsulot' })).map(r => [r.actor, r.text]);
  assert.deepEqual(l, [['Egasi', "Mahsulot o'zgardi: Olma 1: narxi 1 250 000 dan 1 000 ga"], ['Dilnoza', "Mahsulot o'zgardi: Olma 1: narxi 1 000 dan 1 250 000 ga, qoldiq 10 dan 12.5 ga"], ['Dilnoza', "Mahsulot qo'shildi: Olma 1, narxi 1 000, qoldiq 10"]]);
  assert.equal((await own('list_moves', { p: { from: today, to: today } })).rows?.[0]?.actor ?? 'Egasi', 'Egasi');
  assert.deepEqual(await bot('bot_audit'), []);   // Telegram ulanmagan
  await db.query('update stores set tg_chat_id = 77 where id = $1', [S]); const [m, ...rest] = await bot('bot_audit'); assert.equal(rest.length, 0);
  assert.deepEqual([m.chat, m.items.length, m.items.every(i => i.actor === 'Dilnoza')], [77, 2, true]); assert.deepEqual(await bot('bot_audit'), []);
  await own('save_settings', { p: { notify: false } }); await staff('save_product', { p: P(2) }); assert.deepEqual(await bot('bot_audit'), []); await own('save_settings', { p: { notify: true } });
  assert.equal((await log({ actor: 'Dilnoza', kind: 'mahsulot' })).length, 3); assert.deepEqual((await as(o2)('list_audit', { p: { from: today, to: today } })).rows, []);
});
await t("Excel: bo'sh katak o'zgartirmaydi, ko'p mahsulot tarixda bitta yozuv", async () => {
  const r = { ...P(1), stock: null, cost: null, unit: null, warning: null, price: 1100 };
  assert.deepEqual(await staff('import_products', { p: [r, ...[11, 12, 13, 14, 15, 16, 17].map(i => P(i))] }), { added: 7, updated: 1 });
  const g = (await own('list_products')).find(y => y.id === p1); assert.deepEqual([g.stock, g.cost, g.price], [12.5, 700, 1100]);
  const l = await log({ kind: 'mahsulot' }); assert.match(l[0].text + l[1].text, /Mahsulot qo'shildi \(7 ta\): .* va yana 2 ta/); assert.match(l[0].text + l[1].text, /narxi 1 000 dan 1 100 ga/);
  const mv = l.length; await staff('import_products', { p: [r] }); assert.equal((await log({ kind: 'mahsulot' })).length, mv, "o'zgarmagan fayl tarixga yozilmaydi");
});
await t("kassada qaytarish: PIN egasining ruxsati bilan, ismi tarixda, pul o'z smenasidan", async () => {
  const h = id(), s = id(); await kas('open_shift', { p_id: h, p_seller: plain, p_cash: 5000 });
  await kas('create_sale', { p: { id: s, seller_id: plain, shift_id: h, items: [{ product_id: p1, qty: 3, price: 1100 }], pay: { cash: 3300 } } });
  const [f] = await kas('kassa_sales', { p_q: s.slice(0, 6) }); assert.equal(f.id, s); assert.ok(!('profit' in f) && !('cost' in f.items[0])); assert.equal((await kas('kassa_sales', { p_q: 'olma' })).length, 1); assert.equal((await as(k2)('kassa_sales')).length, 0);
  const R = { id: id(), sale_id: s, method: 'cash', note: 'aynigan', shift_id: h, items: [{ item_id: f.items[0].id, qty: 1 }] }, back = (pin, p = R) => kas('kassa_return', { p, p_pin: pin });
  assert.match((await back('9999')).error, /xato/); assert.match((await back('2222')).error, /Jasur.*ruxsati yo'q/);
  await worker({ id: w, perms: ['mahsulot', 'vozvrat'] }); const r = await back('1111'); assert.deepEqual([r.amount, r.paid, r.by], [1100, 1100, 'Dilnoza']);
  await back('1111'); assert.equal((await kas('kassa_sales', { p_q: s }))[0].returned, 1100, 'takror yuborilsa bir marta');
  const e = await log({ kind: 'vozvrat' }); assert.equal(e.length, 1); assert.equal(e[0].actor, 'Dilnoza'); assert.match(e[0].text, /1 100 so'm.*Olma 1 1 dona. Sababi: aynigan$/);
  assert.equal((await bot('bot_audit'))[0].items.some(i => i.text.startsWith('Qaytarildi')), true);
  assert.equal((await kas('close_shift', { p_id: h, p_counted: 7000 })).expected, 7200); const c = (await log({ kind: 'smena' }))[0]; assert.deepEqual([c.actor, /kamomad 200/.test(c.text)], ['Jasur', true]);
});
await t("internetsiz ochilgan smena o'z vaqti bilan yoziladi, takrori yangisini ochmaydi", async () => {
  const at = new Date(Date.now() - 2 * 36e5).toISOString(), h = id(), open = i => kas('open_shift', { p_id: i, p_seller: plain, p_cash: 0, p_at: at }); assert.equal(await open(h), h); assert.equal(await open(id()), h);
  assert.equal(+(await db.query('select opened_at from shifts where id = $1', [h])).rows[0].opened_at, Date.parse(at)); await kas('close_shift', { p_id: h, p_counted: 0 });
});
await t("PIN tanlab topilmaydi: 10 xatodan keyin qaytarish va kirish birga to'xtaydi", async () => {
  for (let i = 0; i < 10; i++) await kas('kassa_return', { p: {}, p_pin: '0000' });
  assert.match((await kas('seller_login', { p_pin: '1111' })).error, /1 daqiqa/); await db.query('update stores set pin_locked_until = null');
});
await t("chek foydasi faqat hisobot ruxsati borga ko'rinadi", async () => {
  await worker({ id: w, perms: ['savdo'] }); const [s] = (await staff('list_sales', { p: { from: today, to: today } })).rows; assert.ok(!('profit' in s), 'list_sales'); assert.ok(!('profit' in await staff('get_sale', { p_id: s.id }))); assert.ok('profit' in await own('get_sale', { p_id: s.id }));
  await no(staff('return_items', { p: {} })); await no(staff('list_products'));
});
await t("xarajat, mijoz, ta'minotchi, sozlama va xodim o'zgarishi tarixga tushadi", async () => {
  await worker({ id: w, perms: ['xarajat', 'mijoz', 'mahsulot'] }); await staff('save_expense_cat', { p: { type: 'korxona', name: 'Ijara' } }); const c = (await staff('list_expenses', { p_from: today, p_to: today })).cats[0].id, e = id();
  await staff('add_expense', { p: { id: e, cat_id: c, amount: 5000, spent_on: today } }); await staff('delete_expense', { p_id: e });
  await staff('save_customer', { p: { name: 'Hasan', phone: '+998901112233' } }); await staff('save_supplier', { p: { name: 'Meva bozori' } });
  await own('save_settings', { p: { discount_max: 20 } }); await own('delete_seller', { p_id: plain });
  const T = (await log()).map(r => r.actor + ': ' + r.text).join('\n');
  for (const r of ["Dilnoza: Xarajat yozildi: Ijara, 5 000 so'm", "Dilnoza: Xarajat o'chirildi: Ijara, 5 000 so'm", "Dilnoza: Mijoz qo'shildi: Hasan", "Dilnoza: Ta'minotchi: Meva bozori qo'shildi", "Egasi: Sozlama o'zgardi: eng katta chegirma, %: 20", "Egasi: Xodim o'chirildi: Jasur", "Egasi: Xodim o'zgardi: Dilnoza, ruxsatlari o'zgardi"]) assert.ok(T.includes(r), r + '\n' + T);
});
await t("nasiya: yangi do'konda o'chiq, eski qarzi bor do'konda yoqiq qoladi", async () => {
  assert.equal((await own('my_profile')).settings.nasiya, false);
  const d = await makeDb('0004_z'), dir = new URL('../supabase/migrations/', import.meta.url), u = [await user(d, 'sa'), await user(d, 'o'), await user(d, 'k'), await user(d, 'k2')]; await d.query('insert into super_admins values ($1)', [u[0]]);
  const f = (who, fn, a, s) => rpc(d, 'authenticated', who, fn, a, s), st = []; for (const [n, kk] of [['A', u[2]], ['B', u[3]]]) st.push(await f(u[0], 'sa_create_store', { p: { name: n, phone: '', owner_email: 'o', kassa_email: n, plan: 'vip', owner_user: u[1], kassa_user: kk } }));
  const cu = await f(u[1], 'save_customer', { p: { name: 'Ali', phone: '' } }, st[0]); await f(u[1], 'add_debt', { p: { id: id(), customer_id: cu, amount: 1000, due_on: today } }, st[0]);
  for (const x of readdirSync(dir).sort()) if (x > '0004_z') await d.exec(readFileSync(new URL(x, dir), 'utf8'));
  const nas = []; for (const s of st) nas.push((await f(u[1], 'my_profile', {}, s)).settings.nasiya); assert.deepEqual(nas, [true, false]);
});
for (const e of errs) console.log('XATO', e);
console.log(`xodim va tarix: ${done} o'tdi, ${errs.length} yiqildi`); process.exit(errs.length ? 1 : 0);
