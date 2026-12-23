import { $, $$, html, icon, put, som, money, cfg, theme } from './common.js';

// ── Namuna kassa ──
const GOODS = [['Non (tandir)', 4000], ['Choy 100 g', 19000], ['Shakar, 1 kilo', 13000], ['Tuxum, 10 ta', 16000]];
let bill = { 0: 2, 1: 1 };
put('#shelf', GOODS.map(([n, p], i) => html`<button type="button" data-g="${i}">${n}<b>${money(p)}</b></button>`));
function draw(msg) {
  const rows = Object.entries(bill), total = rows.reduce((s, [i, q]) => s + GOODS[i][1] * q, 0);
  put('#bill', html`${rows.map(([i, q]) => html`<div><span>${GOODS[i][0]}${q > 1 && ` x ${q}`}</span><b>${money(GOODS[i][1] * q)}</b></div>`)}<div class="sumline"><span>Jami</span><b>${som(total)}</b></div>`);
  $('#demo-pay').disabled = !total; if (msg) $('#demo-msg').textContent = msg;
}
$('#shelf').onclick = e => { const b = e.target.closest('[data-g]'); if (b) { bill[b.dataset.g] = (bill[b.dataset.g] || 0) + 1; draw("Qo'shildi. Haqiqiy kassada qoldiq ham o'zi kamayadi."); } };
$('#demo-pay').onclick = () => { bill = {}; draw("Savdo yozildi: hisobot, ombor va smena birga yangilanadi."); };
draw();

// ── Narxlar ──
const PLANS = [['Start', 299000, ['10 tagacha sotuvchi', '5 000 tagacha mijoz', "Barcha bo'limlar", "3 tagacha qo'shimcha do'kon"]], ['Advanced', 499000, ['20 tagacha sotuvchi', '25 000 tagacha mijoz', "Barcha bo'limlar", "5 tagacha qo'shimcha do'kon"]], ['Pro', 999000, ['Sotuvchilar cheklanmagan', 'Mijozlar cheklanmagan', "Barcha bo'limlar", "Do'konlar soni cheklanmagan"]]];
const plans = year => put('#plans', PLANS.map(([n, p, li]) => html`<div class="plan"><h3>${n}</h3><span class="cost">${som(year ? p * .8 : p)}</span><small>oyiga${year && ", yillik to'lovda"}</small><ul>${li.map(x => html`<li>${x}</li>`)}<li>Mahsulot va cheklar cheklanmagan</li></ul><a class="btn" href="#ariza">Sinab ko'rish</a></div>`));
$('#narx .seg').onclick = e => { const b = e.target.closest('button'); if (!b) return; $$('#narx .seg button').forEach(x => x.setAttribute('aria-pressed', x === b)); plans(b.dataset.y); };
plans('');

// ── Ariza ──
const form = $('#lead'), phone = form.phone;
phone.oninput = () => { const d = phone.value.replace(/\D/g, '').replace(/^998/, '').slice(0, 9); phone.value = '+998 ' + [d.slice(0, 2), d.slice(2, 5), d.slice(5, 7), d.slice(7)].filter(Boolean).join(' '); };
form.addEventListener('focusin', () => { fetch(cfg.apiUrl + '/health').catch(() => {}); }, { once: true }); // Render uxlab qolgan bo'lsa, forma to'ldirilguncha uyg'onadi
form.onsubmit = async e => {
  e.preventDefault(); const f = Object.fromEntries(new FormData(form)), err = $('.err', form), b = $('button', form); f.phone = '+' + f.phone.replace(/\D/g, '');
  err.textContent = !f.name.trim() ? 'Ismingizni yozing' : f.phone.length !== 13 ? "Telefon raqamini to'liq yozing" : !f.store_name.trim() ? "Do'kon nomini yozing" : !f.store_type ? "Do'kon turini tanlang" : ''; if (err.textContent) return;
  b.disabled = true; b.textContent = 'Yuborilmoqda...';
  try {
    const r = await fetch(cfg.apiUrl + '/leads', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(f) }); if (!r.ok) throw new Error('HTTP ' + r.status);
    put(form, html`<h3 role="status">Arizangiz qabul qilindi</h3><p>24 soat ichida ${f.phone} raqamiga qo'ng'iroq qilamiz.</p>`);
  } catch (x) { console.error(x); err.textContent = 'Yuborilmadi. Internetni tekshirib, qaytadan bosing.'; b.disabled = false; b.textContent = 'Ariza yuborish'; }
};

put('#contacts', html`<a class="btn" href="tel:${cfg.supportPhone}">${icon('phone')} ${cfg.supportPhone}</a><a class="btn" href="https://t.me/${cfg.supportTelegram}" target="_blank" rel="noopener">${icon('send')} Telegram</a>`);
put('#theme', icon('moon')); $('#theme').onclick = () => theme(true); $('#year').textContent = `© ${new Date().getFullYear()} DashPos`;
