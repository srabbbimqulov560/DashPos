"""Lokal sinov: avval `node dev/server.mjs`, keyin `python backend/test_main.py`. Telegramga hech narsa yuborilmaydi."""
import os
from datetime import date, timedelta

os.environ.update(SUPABASE_URL=os.environ.get("TEST_URL", "http://127.0.0.1:5050"), SUPABASE_SECRET_KEY="dev-secret", CRON_SECRET="cron", ADMIN_CHAT_ID="999", ALLOWED_ORIGINS="http://localhost:5050")
os.environ.pop("BOT_TOKEN", None)
os.environ.pop("RENDER_EXTERNAL_URL", None)
import uuid

import httpx
from aiogram import Bot
from fastapi.testclient import TestClient

import fiscal
import main

sent = []


class FakeBot(Bot):
    async def __call__(self, method, request_timeout=None):
        sent.append((method.chat_id, method.text))


main.bot = FakeBot("1:test")
URL = os.environ["SUPABASE_URL"]


def login(email, pw="test12345"):
    r = httpx.post(f"{URL}/auth/v1/token?grant_type=password", json={"email": email, "password": pw})
    return {"Authorization": f"Bearer {r.json()['access_token']}"} if r.is_success else None


def tg(text, chat=555, secret=main.HOOK_SECRET):
    return c.post("/tg", headers={"X-Telegram-Bot-Api-Secret-Token": secret}, json={"update_id": 1, "message": {"message_id": 1, "date": 1, "chat": {"id": chat, "type": "private"}, "from": {"id": chat, "is_bot": False, "first_name": "Ali"}, "text": text}})


with TestClient(main.app) as c:
    sup, own = login("super@test.uz"), login("egasi@test.uz")
    new = {"name": "Sinov", "phone": "+998901112233", "owner_email": f"yangi{os.getpid()}@test.uz", "plan": "oylik", "ends_on": "2030-01-01", "owner_password": "Egasi#77", "kassa_login": f"kassa{os.getpid()}", "kassa_password": "Kassa#77"}
    for weak in ("Aa#4567", "kichik#harf", "KATTA#HARF", "BelgiYoq12", "Bosh liq12", "Aa#" + "ў" * 40):  # qoida: 8+, katta, kichik, maxsus belgi, 72 baytgacha
        assert c.post("/stores", json=new | {"kassa_password": weak}, headers=sup).status_code == 422, weak
    assert c.post("/stores", json=new | {"kassa_login": "Kassa 1"}, headers=sup).status_code == 422
    assert c.post("/stores", json=new | {"owner_password": None}, headers=sup).status_code == 400
    assert c.post("/stores", json=new).status_code == 401
    assert c.post("/stores", json=new, headers=own).status_code == 403
    r = c.post("/stores", json=new, headers=sup)
    assert r.status_code == 200, r.text
    made = r.json()
    assert made["owner_new"] and login(made["owner_email"], "Egasi#77") and login(made["kassa_email"], "Kassa#77")
    assert c.post("/stores", json=new | {"owner_email": "super@test.uz", "kassa_login": f"boshqa{os.getpid()}"}, headers=sup).status_code == 409  # egasi emas, lekin band email
    stores = httpx.post(f"{URL}/rest/v1/rpc/sa_stores", json={}, headers=sup).json()
    sid = next(s["id"] for s in stores if s["owner_email"] == made["owner_email"])
    mine = next(s["id"] for s in stores if s["owner_email"] == "egasi@test.uz")
    # Egasi faqat o'z kassasining parolini yangilaydi
    assert c.post(f"/stores/{sid}/password", json={"role": "kassa", "password": "Yangi#88"}, headers=own).status_code == 403
    assert c.post(f"/stores/{mine}/password", json={"role": "owner", "password": "Yangi#88"}, headers=own).status_code == 403
    no = login(made["owner_email"], "Egasi#77")
    r = c.post(f"/stores/{sid}/password", json={"role": "kassa", "password": "Yangi#88"}, headers=no)
    assert r.status_code == 200 and login(made["kassa_email"], "Yangi#88") and not login(made["kassa_email"], "Kassa#77")
    # Login ham almashadi: do'kon yozuvida ham, band login esa berilmaydi
    r = c.post(f"/stores/{sid}/password", json={"role": "kassa", "password": "Yangi#99", "login": f"dokon{os.getpid()}"}, headers=no)
    assert r.status_code == 200 and login(r.json()["login"], "Yangi#99") and not login(made["kassa_email"], "Yangi#99")
    assert httpx.post(f"{URL}/rest/v1/rpc/my_profile", json={}, headers=no).json()["kassa_email"] == r.json()["login"]
    r = c.post(f"/stores/{sid}/password", json={"role": "kassa", "password": "Yangi#99", "login": "k100001"}, headers=no)
    assert r.status_code == 409 and "login band" in r.json()["detail"], r.text
    assert c.delete(f"/stores/{sid}", headers=own).status_code == 403
    assert c.delete(f"/stores/{sid}", headers=sup).status_code == 200 and not login(made["owner_email"], "Egasi#77")
    # Shu egaga ikkinchi do'kon: yangi parol berilmaydi, o'chirilsa egasining hisobi qoladi
    two = c.post("/stores", json=new | {"owner_email": "egasi@test.uz", "name": "Filial", "tier": "start", "owner_password": None}, headers=sup).json()
    assert not two["owner_new"] and login("egasi@test.uz") and login(two["kassa_email"], "Kassa#77")
    second = next(s["id"] for s in httpx.post(f"{URL}/rest/v1/rpc/sa_stores", json={}, headers=sup).json() if s["name"] == "Filial")
    assert c.post(f"/stores/{second}/password", json={"role": "kassa", "password": "Yangi#88"}, headers=own).status_code == 200
    assert httpx.post(f"{URL}/rest/v1/rpc/list_products", json={}, headers=own).status_code == 400
    assert c.delete(f"/stores/{second}", headers=sup).status_code == 200 and login("egasi@test.uz")
    # Fiskal navbat: sinov rejimi QR bermaydi, haqiqiy rejim operatorsiz xato beradi
    rpc = lambda f, a, h=own: httpx.post(f"{URL}/rest/v1/rpc/{f}", json=a, headers=h).json()  # noqa: E731
    kas = login("k100001@kassa.dashpos.uz")
    good, seller = rpc("list_products", {})[0], rpc("list_sellers", {})[0]["id"]
    def sale():
        i = str(uuid.uuid4())
        x = rpc("create_sale", {"p": {"id": i, "seller_id": seller, "items": [{"product_id": good["id"], "qty": 1, "price": good["price"]}], "pay": {"cash": good["price"]}}}, kas)
        assert x["id"] == i, x
        return i
    assert c.get("/fiscal").json() == {"ready": False}
    assert c.post(f"/fiscal/{sale()}", headers=kas).status_code == 404
    rpc("save_settings", {"p": {"fiscal": "sinov"}})
    a = sale(); f = c.post(f"/fiscal/{a}", headers=kas).json(); assert f["status"] == "tayyor" and f["result"]["url"] == "", f
    assert c.post(f"/fiscal/{a}").status_code == 401 and c.post(f"/fiscal/{a}", headers=sup).status_code == 403
    sale(); assert c.post("/cron/fiscal", headers={"X-Cron-Secret": "cron"}).json() == {"sent": 1}
    rpc("save_settings", {"p": {"fiscal": "haqiqiy", "tin": "123456789", "legal_name": "MChJ", "address": "Toshkent"}})
    a = sale(); f = c.post(f"/fiscal/{a}", headers=kas).json(); assert f["status"] == "xato" and "ulanmagan" in f["error"] and not f["result"], f
    # Operator ulangandagi yo'l: soxta operator bilan
    async def fake(p):
        assert p["id"] == b and p["tin"] == "123456789"
        return {"terminal": "T", "number": 1, "time": p["time"], "sign": "123", "url": "https://example.uz/chek"}
    fiscal.haqiqiy, fiscal.IMPLEMENTED, fiscal.URL, fiscal.TOKEN = fake, True, "x", "x"
    b = sale(); f = c.post(f"/fiscal/{b}", headers=kas).json(); assert f["status"] == "xato" and "MXIK" in f["error"], f
    rpc("save_tax_codes", {"p": [{"code": good["code"], "mxik": "1" * 17}]})
    f = c.post(f"/fiscal/{b}", headers=kas).json(); assert f["result"]["url"] == "https://example.uz/chek", f
    rpc("save_settings", {"p": {"fiscal": "ochiq"}})
    # Saytdagi xato administratorga boradi
    n = len(sent); assert c.post("/errors", json={"app": "kassa", "message": "x is not defined"}, headers=kas).json()["ok"] and "Baraka market, kassa" in sent[-1][1] and len(sent) == n + 1
    assert c.post("/errors", json={"app": "kassa", "message": "x"}).status_code == 401
    # Arizalar
    sent.clear()
    lead = {"name": "Vali", "phone": "+998901112233", "store_name": "Do'kon", "store_type": "Oziq"}
    assert c.post("/leads", json=lead | {"phone": "123"}).status_code == 422
    assert [c.post("/leads", json=lead).status_code for _ in range(6)] == [200] * 5 + [429]
    assert sent[0][0] in (999, "999") and "Vali" in sent[0][1]
    # Bot
    assert tg("/hisobot", secret="x").status_code == 403
    tg("/hisobot"); assert "ulanmagan" in sent[-1][1]
    code = httpx.post(f"{URL}/rest/v1/rpc/tg_link", json={}, headers=own).json()
    tg(f"/start {code}"); assert "Baraka market" in sent[-1][1], sent[-1]
    tg("/hisobot"); assert "Savdo:" in sent[-1][1]; print(sent[-1][1])
    tg("/qoldiq"); assert "kam qolgan" in sent[-1][1]
    tg("Yordam kerak"); assert "qabul qilindi" in sent[-1][1]
    assert c.post("/cron/daily").status_code == 403
    h = {"X-Cron-Secret": "cron"}
    assert c.post("/cron/daily", headers=h).json() == {"sent": 1, "total": 1} and c.post("/cron/daily", headers=h).json()["total"] == 0
    assert c.post("/cron/low", headers=h).json()["sent"] == 1 and c.post("/cron/low", headers=h).json()["sent"] == 0
    # Xodim logini: egasi ochadi, xodim faqat ruxsatidagi ishni qiladi, o'zgarish egasining Telegramiga bir marta boradi
    new = {"login": f"xodim{os.getpid()}", "password": "Xodim#11"}
    assert c.post(f"/staff/{seller}", json=new, headers=kas).status_code == 403 and c.post(f"/staff/{uuid.uuid4()}", json=new, headers=own).status_code == 400 and c.post(f"/staff/{seller}", json=new).status_code == 401
    name = rpc("list_sellers", {})[0]["name"]
    rpc("save_seller", {"p": {"id": seller, "name": name, "percentage": 0, "perms": ["mahsulot"]}})
    a = c.post(f"/staff/{seller}", json=new, headers=own).json(); b = c.post(f"/staff/{seller}", json={"login": new["login"] + "a", "password": "Xodim#22"}, headers=own).json(); assert a["login"] != b["login"] and not login(a["login"], "Xodim#11")
    assert c.post(f"/staff/{seller}", json=new | {"login": "k100001"}, headers=own).status_code == 409 and rpc("list_sellers", {})[0]["login"] == new["login"] + "a"
    stf = login(b["login"], "Xodim#22"); assert c.post(f"/staff/{seller}", json=new, headers=stf).status_code == 403
    assert "code" in rpc("list_customers", {}, stf) and rpc("list_products", {}, stf)
    c.post("/cron/audit", headers=h); n = len(sent)
    rpc("save_product", {"p": {"code": "x1", "name": "Sinov olma", "cost": 1, "price": 2000, "stock": 5, "unit": "dona", "warning": 0}}, stf)
    assert c.post("/cron/audit", headers=h).json() == {"sent": 1, "total": 1} and name in sent[-1][1] and "Sinov olma, narxi 2 000" in sent[-1][1] and len(sent) == n + 1; print(sent[-1][1])
    assert c.post("/cron/audit", headers=h).json()["total"] == 0
    assert c.delete(f"/staff/{seller}", headers=own).status_code == 200 and not login(b["login"], "Xodim#22")
    t = main.audit_text("D", [{"at": "10:00", "actor": "A", "text": "x" * 590}] * 9); assert len(t) < 4096 and "va yana 4 ta" in t, t[-80:]
    rpc("save_settings", {"p": {"nasiya": True}})
    cid = rpc("save_customer", {"p": {"name": "Hasan aka", "phone": ""}})
    rpc("add_debt", {"p": {"id": str(uuid.uuid4()), "customer_id": cid, "amount": 5000, "due_on": "2026-01-01"}})
    x = c.post("/cron/debts", headers=h).json(); assert x == {"sent": 1, "total": 1} and "Muddati o'tgan:" in sent[-1][1] and "Hasan aka" in sent[-1][1], (x, sent[-1]); print(sent[-1][1])
    assert c.post("/cron/debts", headers=h).json()["total"] == 0
    assert c.post("/cron/expiry", headers=h).json()["total"] == 0
    rpc("sa_save_store", {"p": {"id": mine, "name": "Baraka market", "phone": "+998901234567", "plan": "oylik", "status": "faol", "ends_on": (date.today() + timedelta(days=3)).isoformat()}}, sup)
    x = c.post("/cron/expiry", headers=h).json(); assert x["total"] in (0, 1) and (not x["total"] or "obuna 3 kundan" in sent[-1][1])
    rq = httpx.post(f"{URL}/rest/v1/rpc/sa_requests", json={}, headers=sup).json()
    q = next(x for x in rq if x["kind"] == "support")
    assert c.post(f"/requests/{q['id']}/reply", json={"text": "Salom"}, headers=own).status_code == 403
    assert c.post(f"/requests/{q['id']}/reply", json={"text": "Salom"}, headers=sup).status_code == 200 and "Salom" in sent[-1][1]
print("backend sinovlari o'tdi")
