// Excel shabloni: yuklab olingan fayl o'zgarishsiz qayta yuklansa hech narsa buzilmasligi kerak.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { workbook, parseRows, COLS } from '../public/js/excel.js';

const box = { self: {}, console }; box.window = box; vm.createContext(box); vm.runInContext(readFileSync(new URL('../public/vendor/xlsx.js', import.meta.url), 'utf8') + ';this.XLSX=XLSX', box); const X = box.XLSX;
const again = wb => { const b = X.read(X.write(wb, { type: 'array', bookType: 'xlsx' }), { type: 'array' }); return JSON.parse(JSON.stringify(X.utils.sheet_to_json(b.Sheets[b.SheetNames[0]]))); };
const P = [{ code: '0047800000001', name: 'Olma', cost: 7000, price: 12000, stock: 12.5, unit: 'kilo', warning: 3 }, { code: 'a1', name: "Yog'", cost: 0, price: 21000, stock: -2, unit: 'dona', warning: 0 }];
const r = parseRows(again(workbook(X, P))); assert.deepEqual(r, { ok: P.map(({ code, name, cost, price, unit, stock, warning }) => ({ code, name, cost, price, unit, stock, warning })), bad: [] });
const empty = workbook(X, []); assert.deepEqual(parseRows(again(empty)), { ok: [], bad: [] }); assert.equal(empty.Sheets.Mahsulotlar.A300.z, '@');
assert.deepEqual(Object.keys(COLS).map((_, i) => empty.Sheets.Mahsulotlar['ABCDEFG'[i] + 1].v), ['Kod', 'Nomi', 'Tan narxi', 'Sotish narxi', 'Birlik', 'Qoldiq', 'Ogohlantirish']);
const one = x => { const y = parseRows([{ Kod: '1', Nomi: 'A', 'Sotish narxi': 100, ...x }]); return y.bad[0] || y.ok[0]; };
assert.deepEqual([one({}).stock, one({ Qoldiq: 0 }).stock, one({ Qoldiq: '3,5' }).stock, one({ 'Sotish narxi': "12 000,00 so'm" }).price], [null, 0, 3.5, 12000]);
for (const [x, m] of [[{ Qoldiq: "yo'q" }, 'qoldiq'], [{ 'Sotish narxi': '' }, 'narxi yo'], [{ Birlik: 'quti' }, 'birlik'], [{ Kod: ' ' }, 'kod']]) assert.ok(String(one(x)).includes(m), m);
console.log("Excel shabloni: o'tdi");
