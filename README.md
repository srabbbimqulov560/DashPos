# DashPos 🛒

A comprehensive B2B Point of Sale (POS) system for retail stores, featuring a robust cash management dashboard and a centralized super admin panel.

## 🚀 Live Demo
Check out the live working project here: **[DashPos on Firebase](https://dashposuz.web.app/)**

## ✨ Key Features
* **B2B POS System:** Tailored specifically for retail store daily operations and seamless management.
* **Cash Management Dashboard:** Robust tracking of sales, transactions, and real-time daily revenue.
* **Super Admin Panel:** Centralized control for managing stores, cashiers, and overall system settings.
* **Cloud Hosted:** Fast, secure, and reliable deployment using Firebase Hosting, Supabase and Render.

## 🛠️ Technologies Used
* **Frontend:** HTML5, CSS3, JavaScript (ES6+), PWA, Firebase Hosting
* **Database & Auth:** Supabase (PostgreSQL)
* **Backend:** Python, FastAPI, Aiogram on Render

---

## Tuzilishi

Do'konlar uchun kassa va boshqaruv tizimi. Kompyuter, planshet va telefonda ishlaydi, kassa internet uzilganda ham savdo qiladi.

| Qism | Qayerda | Vazifasi |
|---|---|---|
| `public/` | Firebase Hosting | Sayt: `/kassa`, `/admin`, `/super-admin`, `/qollanma`, bosh sahifa |
| `supabase/` | Supabase | PostgreSQL baza, login, barcha hisob-kitob va ruxsatlar |
| `backend/` | Render | Telegram bot, hisobot va eslatmalar, do'kon hisobi ochish, arizalar, fiskal chek navbati |
| `dev/` | faqat lokal | Internetsiz sinov muhiti |

Kassa va boshqaruv to'g'ridan-to'g'ri Supabase bilan ishlaydi. Render to'xtab qolsa ham savdo davom etadi.
Brauzer jadvallarga kira olmaydi, faqat `supabase/migrations` dagi funksiyalarni chaqiradi. Do'kon foydalanuvchi loginidan aniqlanadi, savdo, qoldiq va qarz bitta tranzaksiyada yoziladi.
Har chek qurilmada yaratilgan ID bilan ketadi, shuning uchun qayta yuborilsa ham ikki marta yozilmaydi.
Xodim boshqaruvga o'z logini bilan kiradi va faqat ruxsat berilgan bo'limlarni ko'radi: ruxsatni bazaning o'zi tekshiradi. Uning o'zgarishlari `audit` jadvaliga o'sha tranzaksiyaning ichida yoziladi, har daqiqadagi `dashpos-audit` vazifasi ularni egasining Telegramiga yuboradi.
Kassa va boshqaruv alohida ilova bo'lib o'rnatiladi (`kassa.webmanifest`, `admin.webmanifest`), ish stolida ikkita yorliq chiqadi.

## Lokal ishga tushirish

Node 20+ va Python 3.11+ kerak.

```powershell
npm install --prefix dev
npm start --prefix dev
```

http://localhost:5050 ochiladi. Sinov loginlari `dev/server.mjs` boshida. Do'kon ochish va arizalar uchun backend ham kerak:

```powershell
python -m venv backend/.venv
backend/.venv/Scripts/python -m pip install -r backend/requirements.txt
```

Sinovlar: `npm test --prefix dev` (baza), lokal server yoqilgan holda `backend/.venv/Scripts/python backend/test_main.py` (backend). Backend sinovi lokal serverdagi namuna do'konni Telegramga ulaydi, keyin serverni qayta yoqing.

## Internetga chiqarish

**1. Telegram.** Bot tokeni faqat Render sozlamasiga yoziladi. Kodga ham, saytga ham qo'yilmaydi.

**2. Supabase.**
1. (`dashpos` loyihasida bajarilgan) SQL Editor'da `supabase/migrations` dagi fayllarni raqami bo'yicha ketma-ket ishga tushiring.
2. Authentication sozlamalarida yangi foydalanuvchilarning o'zi ro'yxatdan o'tishini (sign up) o'chiring.
3. Authentication, Users bo'limida o'zingizga email va parol bilan foydalanuvchi oching, keyin SQL Editor'da:
   `insert into super_admins select id from auth.users where email = 'SIZNING-EMAIL';`

**3. Render.** Repozitoriydan Blueprint yarating (`render.yaml`) va qiymatlarni kiriting:

| Nomi | Qiymat |
|---|---|
| `SUPABASE_URL` | Loyiha manzili |
| `SUPABASE_SECRET_KEY` | Secret (yoki service_role) kalit. Saytga yozilmaydi |
| `BOT_TOKEN` | @BotFather bergan token |
| `ADMIN_CHAT_ID` | Arizalar boradigan Telegram ID |
| `ALLOWED_ORIGINS` | Sayt manzili, bir nechta bo'lsa vergul bilan |
| `FISCAL_URL`, `FISCAL_TOKEN` | Fiskal operator bilan shartnomadan keyin. Hozir bo'sh |

**4. Rejali xabarlar.** Render'dagi `CRON_SECRET` qiymatini (Environment bo'limi, uni Render o'zi yaratgan) Supabase'da Integrations, Vault bo'limiga `cron_secret` nomi bilan qo'shing. Keyin `supabase/cron.sql` ni SQL Editor'da bir marta ishga tushiring (`dashpos` loyihasida bajarilgan).

**5. Sayt.** `public/js/config.js` ni to'ldiring (faqat publishable yoki anon kalit), keyin:

```powershell
npx firebase-tools deploy --only hosting:dashpos
```

Eski manzil (shohjaxonr.web.app) yangi saytga `firebase.redirect.json` orqali yo'naltirilgan: `npx firebase-tools deploy --only hosting --config firebase.redirect.json`.

**6. Birinchi do'kon.** `/super-admin` ga kiring, Do'kon tugmasini bosing. Chiqqan loginlarni egasiga bering: egasi `/admin` da sotuvchi va mahsulot qo'shadi, kassa qurilmasi `/kassa` da kassa logini bilan ulanadi.

Telefonda brauzer menyusidan "Bosh ekranga qo'shish" tanlansa, ilova kabi ochiladi.

## Yangi versiyani chiqarish tartibi

Avval baza (yangi migratsiya), keyin GitHub (Render o'zi yangilanadi), eng oxirida sayt. Yangi sayt eski server bilan ishlamaydi. `supabase/cron.sql` ni qayta ishga tushirsa bo'ladi, takror vazifa ochilmaydi.

## Fiskal chekni ulash

Navbat, qayta yuborish, chekdagi QR va boshqaruvdagi Soliq bo'limi tayyor. Yetishmaydigani: operator bilan shartnoma va uning API hujjati.

1. Operator hujjatiga qarab `backend/fiscal.py` dagi `haqiqiy` funksiyasini to'ldiring va `IMPLEMENTED = True` qiling. Kirish va chiqish maydonlari shu faylda yozilgan.
2. Render'ga `FISCAL_URL` va `FISCAL_TOKEN` ni yozing.
3. Do'kon egasi Soliq bo'limida STIR, nom, manzil va MXIK kodlarini to'ldiradi, keyin rejimni "Haqiqiy" qiladi. Ungacha "Sinov" rejimida butun yo'lni ko'rsa bo'ladi: hech narsa yuborilmaydi.

## Bilib qo'ying

- Render bepul rejimda uxlab qoladi, uyg'onishi bir daqiqagacha cho'zilishi mumkin. Bu bot va arizalarga ta'sir qiladi, kassaga emas.
- Supabase bepul loyihasi uzoq ishlatilmasa to'xtatiladi va avtomatik zaxira nusxa bermaydi. Haqiqiy do'konlar uchun pullik tarif tavsiya qilinadi.
- Obuna tugasa yoki do'kon bloklansa, bazaning o'zi savdoni to'xtatadi.
