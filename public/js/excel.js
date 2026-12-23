// Mahsulotlar Excel shabloni: yuklab olish, bo'sh shablon va qayta yuklash bitta ustunlar ro'yxatidan ishlaydi.
export const UNITS = { dona: 'dona', kilo: 'kilo', metr: 'metr', qadoq: 'qadoq' };
export const COLS = { Kod: p => p.code, Nomi: p => p.name, 'Tan narxi': p => p.cost, 'Sotish narxi': p => p.price, Birlik: p => p.unit, Qoldiq: p => p.stock, Ogohlantirish: p => p.warning };
const HELP = [['Ustun', 'Nima yoziladi'], ['Kod', "Shtrix-kod yoki o'zingiz bergan kod. Majburiy, takrorlanmaydi"], ['Nomi', 'Mahsulot nomi. Majburiy'], ['Tan narxi', "Olingan narxi, so'm. Bo'sh qolsa eski qiymati turadi"], ['Sotish narxi', "Sotiladigan narxi, so'm. Majburiy"], ['Birlik', "dona, kilo, metr yoki qadoq. Bo'sh qolsa dona"], ['Qoldiq', "Ombordagi soni. Bo'sh qolsa o'zgarmaydi"], ['Ogohlantirish', "Shundan kam qolsa xabar beriladi. Bo'sh qolsa 5"], [], ["Shu varaqdagi matn yuklanmaydi, faqat birinchi varaq o'qiladi."]];
/** products bo'sh bo'lsa 500 qatorli bo'sh shablon chiqadi. Kod ustuni matn: Excel shtrix-kodni 4,78E+12 qilib buzmaydi. */
export function workbook(X, products) {
  const rows = products.length ? products.map(p => Object.values(COLS).map(f => f(p))) : [], ws = X.utils.aoa_to_sheet([Object.keys(COLS), ...rows]), last = Math.max(rows.length, 500);
  for (let r = 1; r <= last; r++) { const a = X.utils.encode_cell({ r, c: 0 }); ws[a] = { t: 's', v: String(rows[r - 1]?.[0] ?? ''), z: '@' }; }
  ws['!ref'] = X.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: last, c: Object.keys(COLS).length - 1 } }); ws['!cols'] = [18, 38, 13, 14, 10, 11, 15].map(wch => ({ wch }));
  const help = X.utils.aoa_to_sheet(HELP), wb = X.utils.book_new(); help['!cols'] = [{ wch: 16 }, { wch: 70 }];
  X.utils.book_append_sheet(wb, ws, 'Mahsulotlar'); X.utils.book_append_sheet(wb, help, "Qo'llanma"); return wb;
}
const norm = s => String(s).toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-zа-я]/g, '');
const H = { code: ['kod', 'fiskalkod', 'shtrixkod', 'id'], name: ['nomi', 'mahsulotnomi', 'name'], cost: ['tannarxi', 'tannarx'], price: ['sotishnarxi', 'sotuvnarxi', 'narxi', 'narx'], unit: ['birlik', 'sotuvbirligi'], stock: ['qoldiq', 'soni'], warning: ['ogohlantirish', 'ogohlantirishchegarasi'] };
const blank = v => String(v ?? '').trim() === '';
/** Bo'sh katak null qaytadi (baza eski qiymatni saqlaydi), tushunarsiz yozuv esa xato */
const count = v => blank(v) ? null : typeof v === 'number' ? v : /\d/.test(v) ? Number(String(v).replace(/[^\d.,-]/g, '').replace(',', '.')) : NaN;
const sum = v => blank(v) ? null : typeof v === 'number' ? Math.round(v) : /\d/.test(v) ? Number(String(v).replace(/[^\d.,]/g, '').replace(/[.,]\d{1,2}$/, '').replace(/\D/g, '')) : NaN;
export function parseRows(rows) {
  const ok = [], bad = [], seen = new Set();
  rows.forEach((r, i) => {
    if (Object.values(r).every(blank)) return;
    const m = {}; for (const [k, v] of Object.entries(r)) for (const h in H) if (H[h].includes(norm(k)) && m[h] === undefined) m[h] = v;
    const x = { code: String(m.code ?? '').trim(), name: String(m.name ?? '').trim(), cost: sum(m.cost), price: sum(m.price), unit: UNITS[String(m.unit ?? '').trim().toLowerCase()] || null, stock: count(m.stock), warning: count(m.warning) };
    const e = !x.code ? "kod yo'q" : !x.name ? "nom yo'q" : x.price === null ? "sotish narxi yo'q" : Number.isNaN(x.price) || Number.isNaN(x.cost) ? "narx noto'g'ri" : Number.isNaN(x.stock) || Number.isNaN(x.warning) ? "qoldiq noto'g'ri" : !blank(m.unit) && !x.unit ? "birlik noto'g'ri" : seen.has(x.code) ? 'kod takrorlangan' : '';
    if (e) bad.push(`${i + 2}-qator: ${e}`); else { seen.add(x.code); ok.push(x); }
  });
  return { ok, bad };
}
