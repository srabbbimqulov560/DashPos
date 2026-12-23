import { $, $$, html, icon, put, som, money, cfg, theme } from './common.js';

$$('[data-ic]').forEach(x => put(x, icon(x.dataset.ic)));

// ── Telefondagi Telegram: matnlar bot yuboradigan shaklda (backend/main.py) ──
const TG = [['14:11', "👤 Baraka market: xodimlar nima qildi\n\n14:10 Dilnoza\nMahsulot o'zgardi: Olma, qizil: narxi 13 000 dan 13 500 ga"], ['18:00', '⚠️ Baraka market: kam qolgan mahsulotlar\n\n• Olma murabbosi: 5 dona\n• Daftar 48 varaq: 4 dona'], ['21:01', "📊 Baraka market: bugungi hisobot\n\nSavdo: 4 280 000 so'm\nFoyda: 1 130 000 so'm\nCheklar: 58 ta\nNaqd 2 640 000, karta 1 210 000, visa 430 000\nXarajat: 250 000 so'm\nKechagidan 12% ko'p\n\nEng ko'p sotilgan:\n1. Non (tandir): 96 dona\n2. Sut 1 l: 41 dona\n3. Olma, qizil: 38,5 kilo"]];
put('#tg', html`<time>Bugun</time>${TG.map(([t, m]) => html`<div class="tg-msg">${m.replace(/(\d) (?=\d{3})/g, "$1\u00a0")}<small>${t}</small></div>`)}`);

// ── Namuna kassa ──
const GOODS = [['Non (tandir)', 4000], ['Olma, qizil, 1 kilo', 13500], ['Choy 100 g', 19000], ['Shakar, 1 kilo', 13000], ['Tuxum, 10 ta', 16000], ['Sut 1 l', 12000]];
let bill = { 0: 2, 1: 1 };
put('#shelf', GOODS.map(([n, p], i) => html`<button type="button" data-g="${i}">${n}<b>${money(p)}</b></button>`));
function draw(msg) {
  const rows = Object.entries(bill), total = rows.reduce((s, [i, q]) => s + GOODS[i][1] * q, 0);
  put('#bill', html`${rows.map(([i, q]) => html`<div><span>${GOODS[i][0]}${q > 1 && ` x ${q}`}</span><b>${money(GOODS[i][1] * q)}</b></div>`)}<div class="sumline"><span>Jami</span><b>${som(total)}</b></div>`);
  $('#demo-pay').disabled = !total; if (msg) $('#demo-msg').textContent = msg;
}
$('#shelf').onclick = e => { const b = e.target.closest('[data-g]'); if (b) { bill[b.dataset.g] = (bill[b.dataset.g] || 0) + 1; draw("Qo'shildi. Yana birini bosing yoki To'lovni tanlang."); } };
$('#demo-pay').onclick = () => { bill = {}; draw('Savdo yozildi. Haqiqiy kassada hisobot, ombor va smena birga yangilanadi.'); };
draw();

// ── Narxlar ──
const PLANS = [['Start', 'Yangi yoki kichik do\'kon', 299000, ['10 tagacha sotuvchi', '5 000 tagacha mijoz', "3 tagacha qo'shimcha do'kon"]], ['Advanced', "O'sayotgan do'kon", 499000, ['20 tagacha sotuvchi', '25 000 tagacha mijoz', "5 tagacha qo'shimcha do'kon"]], ['Pro', "Do'konlar tarmog'i", 999000, ['Sotuvchilar cheklanmagan', 'Mijozlar cheklanmagan', "Do'konlar soni cheklanmagan"]]];
const yearly = p => Math.floor(p * .8 / 1000) * 1000;   // 239 200 emas, 239 000
const plans = year => put('#plans', PLANS.map(([n, who, p, li], i) => html`<article class="plan ${i === 1 && 'top'}">${i === 1 && html`<span class="pop">Mashhur</span>`}<h3>${n}</h3><p>${who}</p><div class="cost">${money(year ? yearly(p) : p)} <small>so'm, oyiga</small></div><p class="year">${year ? `Bir yilga ${som(yearly(p) * 12)}` : `Yillik to'lovda oyiga ${som(yearly(p))}`}</p><ul>${li.map(x => html`<li>${x}</li>`)}<li>Mahsulot va cheklar cheklanmagan</li><li>Barcha bo'limlar ochiq</li></ul><a class="btn ${i !== 1 && 'primary'}" href="#ariza">7 kun bepul sinash</a></article>`));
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
