"""Fiskal chek: virtual kassa operatoriga ulanadigan yagona joy.

ULASH TARTIBI
1. Operator bilan shartnoma tuziladi (qaysi biri bo'lishini buxgalter bilan tanlang), API hujjati va kalit olinadi.
2. Kalit Render sozlamasiga yoziladi: FISCAL_URL va FISCAL_TOKEN. Kodga yoki GitHub'ga yozilmaydi.
3. Pastdagi `haqiqiy` funksiyasi operator hujjatiga mos to'ldiriladi. Boshqa hech narsa o'zgarmaydi:
   navbat, qayta yuborish, chekdagi QR va boshqaruvdagi Soliq bo'limi tayyor.
   shortcut: bitta operator va bitta kalit hamma do'kon uchun; har do'konga alohida kalit kerak bo'lsa p["tin"] bo'yicha tanlanadi

KIRISH, p (private.fiscal_payload dan):
  id            chek raqami (UUID). Operatorga takrorlanmas kalit sifatida bering: javob yo'qolsa ikki marta yozilmaydi
  kind          'savdo' yoki 'qaytarish'; origin: qaytarishda asl chekning natijasi (terminal, number, time, sign)
  time, tin, legal_name, address, cashier
  cash, card, credit, total      so'mda (ko'p operatorlar tiyinda oladi: 100 ga ko'paytiring). credit: hali to'lanmagan qism (qarzga yoki yetkazganda)
  items[]       name, barcode, mxik, pack_code, unit, qty, price, sum, discount, vat_rate, vat. sum - discount = to'langan qism, QQS shuning ichida

CHIQISH: {"terminal", "number", "time", "sign", "url"}. url - soliq saytidagi chek havolasi, chekdagi QR shundan chiziladi.
Xato bo'lsa FiscalError: chek navbatda qoladi va keyin qayta yuboriladi. O'zidan natija to'qib qaytarmang.
"""
import os

import httpx

URL = os.environ.get("FISCAL_URL", "").rstrip("/")
TOKEN = os.environ.get("FISCAL_TOKEN", "")


class FiscalError(Exception):
    """Matni do'kon egasiga ko'rsatiladi."""


def check(p: dict) -> None:
    """Soliq qabul qilmaydigan chek operatorga umuman yuborilmaydi."""
    if not p["items"]:
        raise FiscalError("Chekda mahsulot yo'q")
    bad = [i["name"] for i in p["items"] if len(i["mxik"] or "") != 17]
    if bad:
        raise FiscalError(f"MXIK kodi yo'q: {', '.join(bad[:3])}{' va boshqalar' if len(bad) > 3 else ''}")
    paid = sum(round(i["sum"] - i["discount"]) for i in p["items"])
    if paid != round(p["total"]) or round(p["cash"] + p["card"] + p["credit"]) != round(p["total"]):
        raise FiscalError("Chek summalari mos emas")


async def sinov(p: dict) -> dict:
    """Hech qayerga yubormaydi: navbat va chek ko'rinishini tekshirish uchun."""
    return {"terminal": "", "number": "", "time": p["time"], "sign": "", "url": ""}


async def haqiqiy(p: dict) -> dict:
    # Operator tanlangach shu yer to'ldiriladi. Namuna:
    # async with httpx.AsyncClient(timeout=20) as c:
    #     r = await c.post(f"{URL}/receipt", json={...}, headers={"Authorization": f"Bearer {TOKEN}"})
    # if not r.is_success: raise FiscalError(...)
    # d = r.json(); return {"terminal": d[...], "number": d[...], "time": d[...], "sign": d[...], "url": d[...]}
    raise FiscalError("Fiskal operator hali ulanmagan")


# `haqiqiy` to'ldirilganda True qilinadi: shundan keyin boshqaruvda "Haqiqiy" rejimi ochiladi
IMPLEMENTED = False


def ready() -> bool:
    return bool(IMPLEMENTED and URL and TOKEN)


async def submit(p: dict) -> dict:
    if p["mode"] == "sinov":
        return await sinov(p)
    if not ready():
        raise FiscalError("Fiskal operator hali ulanmagan")
    check(p)
    try:
        r = await haqiqiy(p)
    except httpx.HTTPError as e:
        raise FiscalError("Operator bilan aloqa yo'q") from e
    if not str(r.get("url", "")).startswith("https://") or not r.get("sign"):
        raise FiscalError("Operator to'liq javob bermadi")
    return r
