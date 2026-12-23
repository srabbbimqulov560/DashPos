import { $, html, icon, put, day, addDays, dmy, when, connect, rpc, api, signIn, checkPassword, toast, attempt, modal, field, attr, loginField, passFields, readLogin, readPass, select, table, actions, theme } from './common.js';

const sb = connect('super');
let stores = [], requests = [], cur = 'stores', filter = 'all', q = '';
const invalid = m => Object.assign(new Error(m), { code: 'x' });
const PLANS = { oylik: 'Oylik', yillik: 'Yillik', vip: 'VIP (muddatsiz)' };
const TIERS = { start: 'Start', advanced: 'Advanced', pro: 'Pro' };
const PAGES = { stores: ['store', "Do'konlar"], requests: ['message-square', "So'rovlar"], settings: ['settings', 'Sozlamalar'] };

function gate() {
  $('#app').hidden = true; $('#gate').hidden = false;
  put('#gate', html`<div><span class="logo"><i></i><b>Dash <em>POS</em></b></span><h1>Super admin</h1><form class="stack">${field('Email', 'email', 'type="email" required autocomplete="username"')}${field('Parol', 'password', 'type="password" required autocomplete="current-password"')}<p class="err" role="alert"></p><button class="btn primary">Kirish</button></form></div>`);
  $('#gate form').onsubmit = async e => { e.preventDefault(); const f = new FormData(e.target), b = $('button', e.target); b.disabled = true; try { await signIn(f.get('email').trim(), f.get('password')); await start(); } catch (x) { $('#gate .err').textContent = x.message; } finally { b.disabled = false; } };
}
async function start() {
  const me = await rpc('my_profile');
  if (!me.super) { await sb.auth.signOut({ scope: 'local' }); throw invalid("Bu login super admin emas"); }
  $('#gate').hidden = true; $('#app').hidden = false; put('#gate', ''); $('#m-store').textContent = 'Super admin'; put('#m-theme', icon('moon')); go(cur);
}
async function go(id) {
  cur = id;
  const nav = Object.entries(PAGES).map(([k, [i, t]]) => html`<button data-act="go" data-id="${k}" aria-current="${k === id}">${icon(i)}${t}</button>`);
  put('#side', html`<span class="logo"><i></i><b>Dash <em>POS</em></b></span><div class="store">Super admin</div>${nav}<span class="gap"></span><button data-act="theme">${icon('moon')}Kun / tun</button><button data-act="logout">${icon('log-out')}Chiqish</button>`); put('#tabbar', nav); $('#tabbar').style.gridTemplateColumns = 'repeat(3, 1fr)';
  try { if (id === 'stores') { stores = await rpc('sa_stores'); draw(); } else if (id === 'requests') { requests = await rpc('sa_requests'); drawRequests(); } else drawSettings(); }
  catch (e) { put('#page', html`<div class="empty"><p>${e.message}</p><br><button class="btn" data-act="go" data-id="${id}">Qayta urinish</button></div>`); }
}
const soon = s => s.ends_on && !s.expired && s.ends_on <= addDays(day(), 7), F = { all: ['Hammasi', () => true], active: ['Faol', s => s.status === 'faol' && !s.expired], soon: ['7 kunda tugaydi', soon], off: ['Faol emas', s => s.status !== 'faol' || s.expired] };
function draw() {
  const f = q.toLowerCase(), list = stores.filter(s => F[filter][1](s) && (!f || (s.name + s.phone + s.owner_email).toLowerCase().includes(f))), focus = document.activeElement?.id === 'sq';
  put('#page', html`<div class="head"><h1>Do'konlar</h1><button class="btn primary" data-act="edit">${icon('plus')} Do'kon</button></div><div class="filters"><input type="search" id="sq" placeholder="Nomi, telefon, email" aria-label="Qidirish" value="${q}"><div class="seg">${Object.entries(F).map(([k, [t, fn]]) => html`<button data-act="filter" data-k="${k}" aria-pressed="${k === filter}">${t} ${stores.filter(fn).length}</button>`)}</div></div>
    <section class="panel">${table([{ t: "Do'kon", c: 'main', f: s => html`${s.name}<small>${s.phone}</small>` }, { t: 'Loginlar', f: s => html`${s.owner_email}<small>kassa: ${s.kassa_email.split('@')[0]}</small>` }, { t: 'Tarif', f: s => html`${TIERS[s.tier]}<small>${PLANS[s.plan]}</small>` }, { t: 'Tugaydi', f: s => html`<span class="tag ${s.expired ? 'bad' : soon(s) ? 'warn' : ''}">${s.ends_on ? dmy(s.ends_on) : 'Muddatsiz'}</span>` }, { t: 'Oxirgi savdo', f: s => s.last_sale ? when(s.last_sale) : "Hali yo'q" }, { t: 'Holati', f: s => html`<span class="tag ${s.status !== 'faol' && 'bad'}">${s.status === 'faol' ? 'Faol' : 'Bloklangan'}</span>` }, { t: '', c: 'act', f: s => html`<button class="btn" data-act="edit" data-id="${s.id}">Boshqarish</button>` }], list, stores.length ? 'Topilmadi' : "Birinchi do'konni qo'shing")}</section>`);
  $('#sq').oninput = e => { q = e.target.value; draw(); }; if (focus) { const x = $('#sq'); x.focus(); x.setSelectionRange(q.length, q.length); }
}
const creds = (title, rows) => modal(title, html`<div class="kv">${rows.map(([k, v]) => html`<div><span>${k}</span><b>${v}</b></div>`)}</div><p class="note">Parollar faqat hozir ko'rsatiladi. Do'kon egasiga yuboring.</p>`, { ok: 'Yozib oldim', cancel: '' });
const setPass = (s, role) => modal(role === 'kassa' ? 'Kassa logini va paroli' : 'Egasining paroli', html`<p class="muted">${s.name}. Eski parol ishlamay qoladi.</p>${role === 'kassa' && loginField(s.kassa_email.split('@')[0])}${passFields('Yangi parol')}`, { submit: async f => {
  const body = { role, password: readPass(f), ...(role === 'kassa' && { login: readLogin(f) }) }; await api(`/stores/${s.id}/password`, body); toast('Parol saqlandi'); go('stores'); } });
function edit({ id }) {
  const s = stores.find(x => x.id === id) || { name: '', phone: '+998', plan: 'oylik', tier: 'start', status: 'faol', ends_on: addDays(day(), 30) };
  modal(id ? s.name : "Yangi do'kon", html`${field("Do'kon nomi", 'name', `required maxlength="120" value="${attr(s.name)}"`)}${field('Telefon', 'phone', `required inputmode="tel" pattern="\\+998\\d{9}" value="${attr(s.phone)}"`, 'Masalan: +998901234567')}${!id && field('Egasining emaili', 'owner_email', 'type="email" required', "Do'koni bor egasining emaili yozilsa, yangi do'kon uning hisobiga qo'shiladi")}${!id && html`${passFields('Egasining paroli', 'owner', { optional: true, hint: "Do'koni bor egasi uchun bo'sh qoldiring: eski paroli ishlaydi" })}${loginField('', 'kassa_login', 'Kassa logini')}${passFields('Kassa paroli', 'kassa')}`}<div class="cols">${select('Tarif', 'tier', TIERS, s.tier)}${select("To'lov davri", 'plan', PLANS, s.plan)}${field('Tugash sanasi', 'ends_on', `type="date" value="${s.ends_on || addDays(day(), 30)}"`)}</div><div class="quick" style="display:flex;gap:8px;flex-wrap:wrap">${[[7, '7 kun sinov'], [30, '+30 kun'], [365, '+1 yil']].map(([n, t]) => html`<button type="button" class="btn" data-n="${n}">${t}</button>`)}</div>
    ${id && html`${select('Holati', 'status', { faol: 'Faol', bloklangan: 'Bloklangan' }, s.status)}<div class="cols"><button type="button" class="btn" data-pw="owner">Egasining paroli</button><button type="button" class="btn" data-pw="kassa">Kassa logini va paroli</button></div><button type="button" class="btn ghost-bad" data-del>${icon('trash-2')} Do'konni o'chirish</button>`}`, {
    init: (d, done) => d.addEventListener('click', e => {
      const n = e.target.closest('[data-n]'), p = e.target.closest('[data-pw]'), i = $('[name=ends_on]', d);
      if (n) i.value = addDays(id && !s.expired && s.ends_on ? s.ends_on : day(), +n.dataset.n);
      if (p) { done(); setPass(s, p.dataset.pw); }
      if (e.target.closest('[data-del]')) { done(); remove(s); }
    }),
    submit: async f => {
      if (f.plan !== 'vip' && !f.ends_on) throw invalid('Tugash sanasini tanlang');
      if (id) { await rpc('sa_save_store', { p: { id, ...f } }); toast('Saqlandi'); }
      else {
        const { owner, owner2, kassa, kassa2, ...x } = f, kassa_login = readLogin(f, 'kassa_login'), owner_password = owner || owner2 ? readPass(f, 'owner') : null, kassa_password = readPass(f, 'kassa');
        const r = await api('/stores', { ...x, kassa_login, kassa_password, owner_password, ends_on: f.plan === 'vip' ? null : f.ends_on });
        setTimeout(() => creds("Do'kon ochildi", [['Boshqaruv logini', r.owner_email], ['Boshqaruv paroli', r.owner_new ? owner : "O'zgarmadi, eski paroli bilan kiradi"], ['Kassa logini', kassa_login], ['Kassa paroli', kassa]]), 50);
      }
      go('stores');
    },
  });
}
const remove = s => modal("Do'konni o'chirish", html`<p><strong>${s.name}</strong>: barcha mahsulot, savdo va mijozlari butunlay o'chadi. Ortga qaytarib bo'lmaydi.</p>${field('Parolingiz', 'pass', 'type="password" required autocomplete="current-password"')}`, { ok: "Butunlay o'chirish", danger: true, submit: async f => { await checkPassword(f.pass); await api(`/stores/${s.id}`, undefined, 'DELETE'); toast("Do'kon o'chirildi"); go('stores'); } });
function drawRequests() {
  put('#page', html`<div class="head"><h1>So'rovlar</h1></div><section class="panel">${table([{ t: 'Kim', c: 'main', f: r => html`${r.name || "Noma'lum"}<small>${[r.phone, r.store_name].filter(Boolean).join(', ')}</small>` }, { t: 'Turi', f: r => html`<span class="tag">${r.kind === 'lead' ? 'Saytdan ariza' : 'Botdan xabar'}</span>` }, { t: 'Xabar', f: r => r.message }, { t: 'Vaqti', f: r => when(r.created_at) }, { t: '', c: 'act', f: r => r.done ? html`<span class="tag">Yopilgan</span>` : html`<button class="btn" data-act="answer" data-id="${r.id}">${r.tg_chat_id ? 'Javob berish' : 'Yopish'}</button>` }], requests, "Hozircha so'rov yo'q")}</section>`);
}
function answer({ id }) {
  const r = requests.find(x => String(x.id) === id);
  if (!r.tg_chat_id) return attempt(async () => { await rpc('sa_request_done', { p_id: r.id }); go('requests'); });
  modal('Javob berish', html`<p>${r.message}</p><label class="field">Javob<textarea name="text" required maxlength="2000"></textarea></label>`, { ok: 'Telegramga yuborish', submit: async f => { await api(`/requests/${r.id}/reply`, { text: f.text }); toast('Javob yuborildi'); go('requests'); } });
}
const drawSettings = () => put('#page', html`<div class="head"><h1>Sozlamalar</h1></div><section class="panel"><h2>Parol</h2><div class="in"><button class="btn" data-act="password">${icon('lock')} Parolni o'zgartirish</button><button class="btn" data-act="logout">${icon('log-out')} Chiqish</button></div></section>`);
actions({
  go: d => go(d.id), theme: () => theme(true), logout: async () => { await sb.auth.signOut({ scope: 'local' }); gate(); }, filter: d => { filter = d.k; draw(); }, edit, answer,
  password: () => modal("Parolni o'zgartirish", html`${field('Hozirgi parol', 'old', 'type="password" required')}${passFields('Yangi parol', 'pass', { min: 12 })}`, { submit: async f => { const password = readPass(f, 'pass', 12); await checkPassword(f.old); const { error } = await sb.auth.updateUser({ password }); if (error) throw invalid('Parol qabul qilinmadi'); toast("Parol o'zgartirildi"); } }),
});
sb.auth.getSession().then(({ data }) => data.session ? start().catch(e => { gate(); $('#gate .err').textContent = e.message; }) : gate());
