"""Lokal sinov: avval `node dev/server.mjs`, keyin `python backend/test_main.py`. Telegramga hech narsa yuborilmaydi."""
import os

os.environ.update(SUPABASE_URL=os.environ.get("TEST_URL", "http://localhost:5050"), SUPABASE_SECRET_KEY="dev-secret", CRON_SECRET="cron", ADMIN_CHAT_ID="999", ALLOWED_ORIGINS="http://localhost:5050")
os.environ.pop("BOT_TOKEN", None)
os.environ.pop("RENDER_EXTERNAL_URL", None)
import httpx
from aiogram import Bot
from fastapi.testclient import TestClient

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
    new = {"name": "Sinov", "phone": "+998901112233", "owner_email": f"yangi{os.getpid()}@test.uz", "plan": "oylik", "ends_on": "2030-01-01"}
    assert c.post("/stores", json=new).status_code == 401
    assert c.post("/stores", json=new, headers=own).status_code == 403
    r = c.post("/stores", json=new, headers=sup)
    assert r.status_code == 200, r.text
    made = r.json()
    assert login(made["owner_email"], made["owner_password"]) and login(made["kassa_email"], made["kassa_password"])
    assert c.post("/stores", json=new, headers=sup).status_code == 409
    stores = httpx.post(f"{URL}/rest/v1/rpc/sa_stores", json={}, headers=sup).json()
    sid = next(s["id"] for s in stores if s["owner_email"] == made["owner_email"])
    mine = next(s["id"] for s in stores if s["owner_email"] == "egasi@test.uz")
    # Egasi faqat o'z kassasining parolini yangilaydi
    assert c.post(f"/stores/{sid}/password", json={"role": "kassa"}, headers=own).status_code == 403
    assert c.post(f"/stores/{mine}/password", json={"role": "owner"}, headers=own).status_code == 403
    no = login(made["owner_email"], made["owner_password"])
    r = c.post(f"/stores/{sid}/password", json={"role": "kassa"}, headers=no)
    assert r.status_code == 200 and login(made["kassa_email"], r.json()["password"]) and not login(made["kassa_email"], made["kassa_password"])
    assert c.delete(f"/stores/{sid}", headers=own).status_code == 403
    assert c.delete(f"/stores/{sid}", headers=sup).status_code == 200 and not login(made["owner_email"], made["owner_password"])
    # Arizalar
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
    rq = httpx.post(f"{URL}/rest/v1/rpc/sa_requests", json={}, headers=sup).json()
    q = next(x for x in rq if x["kind"] == "support")
    assert c.post(f"/requests/{q['id']}/reply", json={"text": "Salom"}, headers=own).status_code == 403
    assert c.post(f"/requests/{q['id']}/reply", json={"text": "Salom"}, headers=sup).status_code == 200 and "Salom" in sent[-1][1]
print("backend sinovlari o'tdi")
