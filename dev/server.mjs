// Lokal muhit: sayt + Supabase o'rnini bosuvchi API + namuna ma'lumot. Internetga chiqarilmaydi (faqat 127.0.0.1).
// Loginlar (faqat lokal): super@test.uz, egasi@test.uz, kassa: k100001. Parol: test12345. Kassir PIN: 1111, 2222.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomUUID as id } from 'node:crypto';
import { extname } from 'node:path';
import { makeDb, rpc } from './db.mjs';

const REAL = process.argv.includes('real');   // haqiqiy Supabase: public/js/config.js o'zgarishsiz beriladi
const PORT = +(process.env.PORT || (REAL ? 5051 : 5050)), API = process.env.API_URL || 'http://localhost:8000', SECRET = 'dev-secret', PASS = 'test12345';
const db = await makeDb(), now = Date.now(), H = 36e5, iso = t => new Date(t).toISOString(), date = t => iso(t + 5 * H).slice(0, 10);
const user = async (e, p = PASS) => (await db.query('insert into auth.users(email, password) values ($1, $2) returning id', [e, p])).rows[0].id;
const sa = await user('super@test.uz'), owner = await user('egasi@test.uz'), kassa = await user('k100001@kassa.dashpos.uz');
await db.query('insert into super_admins values ($1)', [sa]);
const as = u => (f, a) => rpc(db, 'authenticated', u, f, a), O = as(owner), K = as(kassa);
await as(sa)('sa_create_store', { p: { name: 'Baraka market', phone: '+998901234567', owner_email: 'egasi@test.uz', kassa_email: 'k100001@kassa.dashpos.uz', plan: 'oylik', ends_on: date(now + 20 * 24 * H), owner_user: owner, kassa_user: kassa } });
const goods = [['Non (tandir)', 2500, 4000], ['Sut 1 l', 9500, 12000], ['Coca-Cola 1,5 l', 11000, 14000], ['Shakar', 10500, 13000, 'kilo'], ['Guruch Lazer', 19000, 24000, 'kilo'], ['Un oliy nav 2 kg', 13000, 17000], ['Tuxum 10 ta', 12500, 16000, 'qadoq'], ["O'simlik yog'i 1 l", 17500, 21000], ['Choy Ahmad 100 g', 14000, 19000], ['Makaron 400 g', 5200, 7500], ['Kartoshka', 4200, 6500, 'kilo'], ['Piyoz', 2800, 4500, 'kilo'], ['Mol go`shti', 82000, 98000, 'kilo'], ['Tovuq filesi', 38000, 46000, 'kilo'], ['Kir yuvish kukuni 3 kg', 41000, 52000], ['Sovun', 4000, 6500], ['Shampun 400 ml', 26000, 35000], ['Suv 1,5 l', 2500, 4500], ['Pechenye', 21000, 28000, 'kilo'], ['Shokolad Alpen Gold', 10500, 14500], ['Kolbasa', 48000, 61000, 'kilo'], ['Qatiq 0,5 l', 5500, 7500], ['Batareyka AA 2 ta', 7000, 12000], ['Daftar 48 varaq', 3200, 5500]];
const P = []; for (const [i, [name, cost, price, unit = 'dona']] of goods.entries()) P.push({ id: await O('save_product', { p: { code: String(4780000000000 + i), name, cost, price, stock: 400, unit, warning: 10 } }), price, unit });
const S = [await O('save_seller', { p: { name: 'Dilnoza', pin: '1111', percentage: 3, perms: ['mahsulot', 'savdo', 'vozvrat'] } }), await O('save_seller', { p: { name: 'Jasur', pin: '2222', percentage: 2.5 } })];
const cust = [['Hasan Karimov', '+998901112233'], ['Malika opa', '+998935556677']].map(([name, phone]) => ({ id: id(), name, phone, days: 10 }));
let x = 7; const rnd = n => (x = x * 16807 % 2147483647) % n;
for (let d = 34; d >= 0; d--) for (let k = 0; k < 4 + rnd(4); k++) {
  const at = Date.parse(date(now - d * 24 * H) + 'T04:00:00Z') + rnd(12 * 60) * 6e4; if (at > now) continue;
  const items = [...new Set([...Array(1 + rnd(4))].map(() => Math.min(rnd(22), rnd(22))))].map(i => ({ product_id: P[i].id, qty: P[i].unit === 'kilo' ? (1 + rnd(20)) / 10 : 1 + rnd(3), price: P[i].price }));
  const total = items.reduce((s, i) => s + Math.round(i.qty * i.price), 0), m = ['cash', 'cash', 'card', 'card', 'visa', 'cash'][rnd(6)];
  await K('create_sale', { p: { id: id(), created_at: iso(at), seller_id: S[rnd(5) < 3 ? 0 : 1], items, pay: { [m]: total }, customer: rnd(5) ? null : cust[rnd(2)] } });
}
await db.query(`update products set stock = case when code like '%3' then 4 when code like '%7' then 0 else stock end, created_at = now() - interval '40 days'`);
const couriers = await (async () => { for (const [name, phone] of [['Bekzod', '+998901110022'], ['Sardor', '+998901110033']]) await O('save_courier', { p: { name, phone } }); return (await O('list_deliveries', { p_from: date(now), p_to: date(now) })).couriers; })();
const order = (name, phone, address, i, x = {}) => K('create_sale', { p: { id: id(), seller_id: S[0], items: [{ product_id: P[i].id, qty: 2, price: P[i].price }], delivery: 15000, cod: true, pay: { debt: P[i].price * 2 + 15000 }, customer: { id: id(), name, phone }, delivery_info: { address, deliver_on: date(now), deliver_time: '18:00', ...x } } });
await order('Gulnora opa', '+998977770011', 'Chilonzor 9, 14-uy, 32-xonadon', 6); await order('Rustam aka', '+998977770022', "Yunusobod 4, maktab ro'parasi", 14, { deliver_time: '19:30', courier_id: couriers[0].id, note: "Yetib borishdan oldin qo'ng'iroq" });
const zavod = await O('save_supplier', { p: { name: 'Orzu savdo', phone: '+998712223344', opening: 0 } }); await O('save_purchase', { p: { id: id(), supplier_id: zavod, items: [{ product_id: P[3].id, qty: 50, cost: 10400 }, { product_id: P[4].id, qty: 25, cost: 18800 }], paid: 300000, method: 'card', due_on: date(now + 7 * 24 * H), note: '' } });
await O('save_expense_cat', { p: { type: 'korxona', name: 'Ijara', phone: '', person: '' } });
await O('add_expense', { p: { cat_id: (await O('list_expenses', { p_from: date(now), p_to: date(now) })).cats[0].id, amount: 250000, spent_on: date(now), note: 'Dekabr' } });

const tokens = new Map(), b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const session = u => { const exp = Math.floor(Date.now() / 1000) + 3600, t = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: u.id, exp, role: 'authenticated' })}.${id()}`, r = id(); tokens.set(t, u.id); tokens.set(r, u.id); return { access_token: t, token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: r, user: view(u) }; };
const view = u => ({ id: u.id, email: u.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: iso(now) });
const one = async (col, v) => (await db.query(`select * from auth.users where ${col} = $1`, [v])).rows[0];
const headers = Object.fromEntries(JSON.parse(await readFile(new URL('../firebase.json', import.meta.url))).hosting.headers[0].headers.map(h => [h.key, h.key === 'Content-Security-Policy' ? h.value.replace("connect-src 'self'", `connect-src 'self' ${API}`) : h.value]));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
let down = false;   // POST /dev/down va /dev/up: internet uzilishini sinash

http.createServer(async (q, s) => {
  const u = new URL(q.url, 'http://x'), json = (c, o) => { s.writeHead(c, { 'Content-Type': 'application/json' }); s.end(o === undefined ? '' : JSON.stringify(o)); };
  try {
    let raw = ''; for await (const c of q) raw += c; const body = raw ? JSON.parse(raw) : {}, tok = (q.headers.authorization || '').replace('Bearer ', ''), uid = tokens.get(tok), service = q.headers.apikey === SECRET && (!tok || tok === SECRET), p = u.pathname;
    if (p === '/dev/down' || p === '/dev/up') { down = p === '/dev/down'; return json(200, { down }); }
    if (down && /^\/(auth|rest)\//.test(p)) return q.socket.destroy();
    if (p === '/auth/v1/token') { const v = u.searchParams.get('grant_type') === 'password' ? await one('email', body.email) : await one('id', tokens.get(body.refresh_token) || id()); return v && (body.refresh_token || v.password === body.password) ? json(200, session(v)) : json(400, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' }); }
    if (p === '/auth/v1/logout') return json(204);
    if (p === '/auth/v1/user') { if (!uid) return json(401, { msg: 'no' }); if (q.method === 'PUT') await db.query('update auth.users set password = $1 where id = $2', [body.password, uid]); return json(200, view(await one('id', uid))); }
    if (p.startsWith('/auth/v1/admin/users')) {
      if (!service) return json(401, {}); const t = p.split('/')[5];
      if (q.method === 'POST') return await one('email', body.email) ? json(422, { error_code: 'email_exists' }) : json(200, view({ id: await user(body.email, body.password), email: body.email }));
      if (q.method === 'PUT') { const same = body.email && await one('email', body.email); if (same && same.id !== t) return json(422, { error_code: 'email_exists' }); await db.query('update auth.users set password = $1, email = coalesce($3, email) where id = $2', [body.password, t, body.email || null]); for (const [k, v] of tokens) if (v === t) tokens.delete(k); return json(200, view(await one('id', t))); }
      await db.query('delete from auth.users where id = $1', [t]); return json(200, {});
    }
    if (p.startsWith('/rest/v1/rpc/')) try { return json(200, await rpc(db, service ? 'service_role' : uid ? 'authenticated' : 'anon', uid, p.slice(13), body, q.headers['x-store']) ?? null); } catch (e) { const m = /^PT(\d+)$/.exec(e.code); if (!m && e.code !== 'P0001') console.error(p, e.code, e.message); return json(m ? +m[1] : e.code === '42501' ? 401 : 400, { code: e.code, message: e.message }); }
    if (p === '/js/config.js' && !REAL) { s.writeHead(200, { ...headers, 'Content-Type': MIME['.js'] }); return s.end(`export default ${JSON.stringify({ supabaseUrl: `http://${q.headers.host}`, supabaseKey: 'dev', apiUrl: API, botName: 'test_bot', kassaDomain: 'kassa.dashpos.uz', supportPhone: '+998937606096', supportTelegram: 'r04_admin' })}`); }
    let f = decodeURIComponent(p); if (f.includes('..')) return json(400, {}); if (f === '/') f = '/index.html'; if (!extname(f)) f += '.html';
    const root = new URL('../public', import.meta.url).href; let code = 200, buf = await readFile(new URL(root + f)).catch(() => null); if (!buf) { code = 404; f = '/404.html'; buf = await readFile(new URL(root + f)); }
    s.writeHead(code, { ...headers, 'Content-Type': MIME[extname(f)] || 'application/octet-stream' }); s.end(buf);
  } catch (e) { console.error(e); json(500, { message: 'server' }); }
}).listen(PORT, '127.0.0.1', () => console.log(`http://localhost:${PORT}  (/kassa, /admin, /super-admin)`));
