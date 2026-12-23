"""DashPos backend: Telegram bot, arizalar va hisob ochish. Kassa bu serverga bog'liq emas."""
import hmac
import logging
import os
import re
import time
from contextlib import asynccontextmanager
from datetime import date
from typing import Annotated, Literal

import httpx
from aiogram import Bot, Dispatcher, F
from aiogram.exceptions import TelegramAPIError
from aiogram.filters import Command, CommandObject, CommandStart
from aiogram.types import Message, Update
from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import AfterValidator, BaseModel, Field

import fiscal

log = logging.getLogger("dashpos")
logging.basicConfig(level=logging.INFO)
logging.getLogger("httpx").setLevel(logging.WARNING)

SUPABASE_URL = os.environ["SUPABASE_URL"].rstrip("/")
SECRET_KEY = os.environ["SUPABASE_SECRET_KEY"]
CRON_SECRET = os.environ["CRON_SECRET"]
BOT_TOKEN = os.environ.get("BOT_TOKEN", "")
ADMIN_CHAT_ID = os.environ.get("ADMIN_CHAT_ID", "")
PUBLIC_URL = os.environ.get("PUBLIC_URL") or os.environ.get("RENDER_EXTERNAL_URL", "")
ORIGINS = [o.strip() for o in os.environ.get("ALLOWED_ORIGINS", "").split(",") if o.strip()]
KASSA_DOMAIN = os.environ.get("KASSA_DOMAIN", "kassa.dashpos.uz")
# Telegram webhook sirini alohida sozlamaslik uchun CRON_SECRET dan hosil qilinadi
HOOK_SECRET = hmac.new(CRON_SECRET.encode(), b"telegram", "sha256").hexdigest()

db = httpx.AsyncClient(base_url=SUPABASE_URL, timeout=20)
bot = Bot(BOT_TOKEN) if BOT_TOKEN else None
dp = Dispatcher()


# ── Supabase ──
def service_headers() -> dict:
    # Yangi sb_secret_ kalitlar JWT emas, faqat apikey sarlavhasida yuboriladi
    h = {"apikey": SECRET_KEY}
    if not SECRET_KEY.startswith("sb_"):
        h["Authorization"] = f"Bearer {SECRET_KEY}"
    return h


async def call(fn: str, args: dict | None = None, token: str | None = None, store: str = ""):
    """token berilsa, foydalanuvchi nomidan: huquqni baza tekshiradi. store: bir nechta do'koni bor egasi uchun."""
    headers = {"apikey": SECRET_KEY, "Authorization": f"Bearer {token}"} if token else service_headers()
    if store:
        headers["X-Store"] = check_id(store)
    try:
        r = await db.post(f"/rest/v1/rpc/{fn}", json=args or {}, headers=headers)
    except httpx.HTTPError as e:
        raise HTTPException(503, "Baza bilan aloqa yo'q") from e
    if r.is_success:
        return r.json() if r.content else None
    err = r.json() if "json" in r.headers.get("content-type", "") else {}
    if err.get("code") in ("P0001", "PT402", "PT403"):
        raise HTTPException({"PT402": 402, "PT403": 403}.get(err["code"], 400), err["message"])
    if r.status_code == 401:
        raise HTTPException(401, "Qaytadan kiring")
    log.error("rpc %s: %s %s", fn, r.status_code, err.get("code"))
    raise HTTPException(400 if str(err.get("code", "")).startswith(("22", "23")) else 502, "Amal bajarilmadi")


async def auth_admin(method: str, path: str, body: dict | None = None) -> dict:
    try:
        r = await db.request(method, f"/auth/v1/admin/users{path}", json=body, headers=service_headers())
    except httpx.HTTPError as e:
        raise HTTPException(503, "Baza bilan aloqa yo'q") from e
    if r.status_code == 422:
        if "json" in r.headers.get("content-type", "") and r.json().get("error_code") == "weak_password":
            raise HTTPException(400, "Bu parol juda oddiy, boshqasini tanlang")
        raise HTTPException(409, "Bu login band, boshqasini tanlang" if (body or {}).get("email", "").endswith("@" + KASSA_DOMAIN) else "Bu email allaqachon ro'yxatdan o'tgan")
    if not r.is_success:
        log.error("auth %s %s", method, r.status_code)
        raise HTTPException(502, "Hisob yaratilmadi")
    return r.json() if r.content else {}


UUID = re.compile(r"^[0-9a-f-]{36}$")


def check_id(v: str) -> str:
    if not UUID.match(v):
        raise HTTPException(404, "Topilmadi")
    return v


def bearer(authorization: str) -> str:
    if not authorization.startswith("Bearer ") or len(authorization) < 20:
        raise HTTPException(401, "Qaytadan kiring")
    return authorization[7:]


def strong(p: str) -> str:
    """Qoida sahifada ham bor (public/js/common.js: readPass). 72 bayt: Supabase Auth (bcrypt) chegarasi."""
    if not (len(p) >= 8 and len(p.encode()) <= 72 and any(x.isupper() for x in p) and any(x.islower() for x in p) and any(not x.isalnum() and not x.isspace() for x in p)):
        raise ValueError("parol qoidaga mos emas")
    return p


Password = Annotated[str, AfterValidator(strong)]
Login = Annotated[str, Field(pattern=r"^[a-z][a-z0-9_-]{2,29}$")]


def account(login: str, password: str) -> dict:
    return {"email": f"{login}@{KASSA_DOMAIN}", "password": password, "email_confirm": True}


# ── Matnlar (parse_mode yo'q: foydalanuvchi matni buzib kira olmaydi) ──
def money(n) -> str:
    return f"{round(float(n)):,}".replace(",", "\u00a0")  # son Telegramda qator oxirida bo'linib ketmasin


def num(n) -> str:
    return f"{float(n):g}".replace(".", ",")


def report_text(store: str, r: dict) -> str:
    lines = [f"📊 {store}: bugungi hisobot", "", f"Savdo: {money(r['revenue'])} so'm", f"Foyda: {money(r['profit'])} so'm",
             f"Cheklar: {r['receipts']} ta", f"Naqd {money(r['cash'])}, karta {money(r['card'])}, visa {money(r['visa'])}" + (f", keyin olinadi {money(r['debt'])}" if r["debt"] else "")]
    if r["expenses"]:
        lines.append(f"Xarajat: {money(r['expenses'])} so'm")
    if r["prev_revenue"] > 0:
        d = round((r["revenue"] / r["prev_revenue"] - 1) * 100)
        lines.append(f"Kechagidan {abs(d)}% {'kam' if d < 0 else 'ko‘p'}")
    if r["top_qty"]:
        lines += ["", "Eng ko'p sotilgan:"] + [f"{i}. {p['name']}: {num(p['qty'])} {p['unit']}" for i, p in enumerate(r["top_qty"][:5], 1)]
    return "\n".join(lines)


def low_text(store: str, items: list[dict]) -> str:
    rows = [f"• {i['name']}: {num(i['stock'])} {i['unit']}" for i in items[:40]]
    more = [f"va yana {len(items) - 40} ta"] if len(items) > 40 else []
    return "\n".join([f"⚠️ {store}: kam qolgan mahsulotlar", "", *rows, *more])


def dmy(d: str) -> str:
    return ".".join(reversed(d.split("-")))


def debts_text(store: str, today: str, items: list[dict]) -> str:
    late = [i for i in items if i["due_on"] < today]
    now = [i for i in items if i["due_on"] >= today]
    row = lambda i: f"• {i['name']} {i['phone']}".rstrip() + f": {money(i['amount'])} so'm"  # noqa: E731
    out = [f"💰 {store}: qaytarilishi kerak bo'lgan qarzlar"]
    if now:
        out += ["", "Bugun:"] + [row(i) for i in now[:30]]
    if late:
        out += ["", "Muddati o'tgan:"] + [f"{row(i)}, {dmy(i['due_on'])} dan" for i in late[:30]]
    rest = max(0, len(now) - 30) + max(0, len(late) - 30)
    if rest:
        out.append(f"va yana {rest} kishi")
    return "\n".join(out + ["", f"Jami: {money(sum(i['amount'] for i in items))} so'm"])


def audit_text(store: str, items: list[dict]) -> str:
    out, size, n = [f"👤 {store}: xodimlar nima qildi"], 0, 0
    for i in items:
        row = f"\n{i['at']} {i['actor']}\n{i['text']}"
        size += len(row)
        if size > 3500:  # Telegram bitta xabarga 4096 belgi sig'diradi
            break
        out.append(row)
        n += 1
    return "\n".join(out + ([f"\nva yana {len(items) - n} ta. Hammasi boshqaruvda, Kim nima qildi bo'limida."] if n < len(items) else []))


async def send(chat, text: str) -> bool:
    if not bot or not chat:
        return False
    try:
        await bot.send_message(chat, text[:4000])
        return True
    except TelegramAPIError as e:
        log.warning("telegram: %s", e)
        return False


# ── Bot ──
HELP = "/hisobot: bugungi savdo\n/qoldiq: kam qolgan mahsulotlar\n\nSavol yoki taklifni shu yerga yozing, administrator javob beradi."


@dp.message(CommandStart())
async def start(m: Message, command: CommandObject):
    if command.args and m.chat.type == "private":
        store = await call("bot_link", {"p_code": command.args[:64], "p_chat": m.chat.id})
        return await m.answer(f"✅ {store} ulandi.\n\n{HELP}" if store else "Havola eskirgan. Boshqaruv panelida Sozlamalar bo'limidan yangisini oling.")
    await m.answer(f"DashPos bot.\nDo'konni ulash: boshqaruv paneli, Sozlamalar, Telegramni ulash.\n\n{HELP}")


@dp.message(Command("hisobot"))
async def cmd_report(m: Message):
    rows = await call("bot_report", {"p_chat": m.chat.id})
    if not rows:
        return await m.answer("Bu Telegram hech qaysi faol do'konga ulanmagan.")
    for x in rows:
        await m.answer(report_text(x["store"], x["report"]))


@dp.message(Command("qoldiq"))
async def cmd_low(m: Message):
    items = await call("bot_low", {"p_chat": m.chat.id})
    await m.answer(low_text("Ombor", items) if items else "Kam qolgan mahsulot yo'q yoki do'kon ulanmagan.")


@dp.message(F.chat.type == "private", F.text)
async def support(m: Message):
    if m.text.startswith("/"):
        return await m.answer(HELP)
    if not allow(f"tg{m.chat.id}", 5):
        return await m.answer("Xabarlar juda ko'p. Birozdan keyin yozing.")
    name = m.from_user.full_name if m.from_user else ""
    await call("bot_request", {"p": {"kind": "support", "name": name, "message": m.text, "chat": m.chat.id}})
    await send(ADMIN_CHAT_ID, f"💬 Botdan xabar\n{name}:\n{m.text}")
    await m.answer("Xabaringiz qabul qilindi.")


# ── Tezlik cheklovi ──
# shortcut: xotirada, bitta Render nusxasi uchun yetarli; bir nechta nusxa bo'lsa bazaga ko'chiriladi
hits: dict[str, list[float]] = {}


def allow(key: str, limit: int, window: int = 600) -> bool:
    now = time.monotonic()
    if len(hits) > 5000:
        hits.clear()
    h = hits[key] = [t for t in hits.get(key, []) if now - t < window]
    if len(h) >= limit:
        return False
    h.append(now)
    return True


# ── API ──
@asynccontextmanager
async def lifespan(_: FastAPI):
    if bot and PUBLIC_URL:
        try:
            await bot.set_webhook(f"{PUBLIC_URL.rstrip('/')}/tg", secret_token=HOOK_SECRET, allowed_updates=["message"])
        except TelegramAPIError as e:
            log.error("webhook: %s", e)
    yield
    await db.aclose()
    if bot:
        await bot.session.close()


app = FastAPI(title="DashPos", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(CORSMiddleware, allow_origins=ORIGINS, allow_methods=["GET", "POST", "DELETE"], allow_headers=["Authorization", "Content-Type", "X-Store"])


@app.exception_handler(Exception)
async def crash(request: Request, e: Exception):
    # Kutilmagan server xatosi ham administratorga boradi; so'rov matni yuborilmaydi
    if allow("crash", 5):
        await send(ADMIN_CHAT_ID, f"🐞 Server xatosi\n{request.method} {request.url.path}\n{type(e).__name__}: {str(e)[:300]}")
    return JSONResponse({"detail": "Serverda xato"}, 500)


@app.get("/health")
async def health():
    return {"ok": True}


@app.post("/tg")
async def telegram(request: Request, x_telegram_bot_api_secret_token: str = Header("")):
    if not bot or not hmac.compare_digest(x_telegram_bot_api_secret_token.encode(), HOOK_SECRET.encode()):
        raise HTTPException(403)
    try:
        await dp.feed_update(bot, Update.model_validate(await request.json(), context={"bot": bot}))
    except Exception:
        # 200 qaytmasa Telegram bitta xato xabarni cheksiz takrorlaydi
        log.exception("bot xatosi")
    return {"ok": True}


class Lead(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    phone: str = Field(pattern=r"^\+998\d{9}$")
    store_name: str = Field(min_length=1, max_length=120)
    store_type: str = Field(default="", max_length=60)
    website: str = ""  # botlar uchun tuzoq


@app.post("/leads")
async def leads(lead: Lead, request: Request):
    # Render proksisi haqiqiy manzilni X-Forwarded-For boshiga qo'yadi
    ip = request.headers.get("x-forwarded-for", request.client.host if request.client else "").split(",")[0].strip()
    # Umumiy chegara: soxta X-Forwarded-For bilan ham guruhni to'ldirib bo'lmaydi
    if not allow(ip, 5) or not allow("leads", 60):
        raise HTTPException(429, "Juda ko'p so'rov")
    if lead.website:
        return {"ok": True}
    await call("bot_request", {"p": {"kind": "lead", "name": lead.name, "phone": lead.phone, "store_name": lead.store_name, "message": lead.store_type}})
    await send(ADMIN_CHAT_ID, f"🛍 Yangi ariza\nIsm: {lead.name}\nTel: {lead.phone}\nDo'kon: {lead.store_name}\nTuri: {lead.store_type}")
    return {"ok": True}


class NewStore(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    phone: str = Field(pattern=r"^\+998\d{9}$")
    owner_email: str = Field(pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$", max_length=200)
    plan: Literal["oylik", "yillik", "vip"]
    tier: Literal["start", "advanced", "pro"] = "pro"
    ends_on: date | None = None
    owner_password: Password | None = None  # do'koni bor egasi eski paroli bilan qoladi
    kassa_login: Login
    kassa_password: Password


async def need_super(token: str):
    if not (await call("my_profile", token=token)).get("super"):
        raise HTTPException(403, "Bu amal uchun huquqingiz yo'q")


@app.post("/stores")
async def create_store(s: NewStore, authorization: str = Header("")):
    token = bearer(authorization)
    await need_super(token)
    if s.plan != "vip" and not s.ends_on:
        raise HTTPException(400, "Tugash sanasini tanlang")
    kassa, made = account(s.kassa_login, s.kassa_password), []
    owner = await call("sa_owner", {"p_email": s.owner_email.lower()}, token)  # do'koni bor egasi: yangisi shu hisobga qo'shiladi
    if not owner and not s.owner_password:
        raise HTTPException(400, "Bu yangi egasi: unga parol kiriting")

    async def new_user(body: dict) -> str:
        made.append((await auth_admin("POST", "", body))["id"])
        return made[-1]

    try:
        owner_id = owner or await new_user({"email": s.owner_email.lower(), "password": s.owner_password, "email_confirm": True})
        kassa_id = await new_user(kassa)
        await call("sa_create_store", {"p": {**s.model_dump(mode="json", exclude={"owner_password", "kassa_login", "kassa_password"}), "owner_email": s.owner_email.lower(), "kassa_email": kassa["email"], "owner_user": owner_id, "kassa_user": kassa_id}}, token)
    except Exception:
        for uid in made:  # yarim ochilgan hisob qolmasin
            try:
                await auth_admin("DELETE", f"/{uid}")
            except HTTPException:
                log.error("yetim hisob qoldi: %s", uid)
        raise
    return {"owner_email": s.owner_email.lower(), "owner_new": not owner, "kassa_email": kassa["email"]}


class NewPassword(BaseModel):
    role: Literal["owner", "kassa"]
    password: Password
    login: Login | None = None  # faqat kassaniki almashadi, egasi emaili bilan kiradi


class StaffLogin(BaseModel):
    login: Login
    password: Password


@app.post("/stores/{store_id}/password")
async def reset_password(store_id: str, body: NewPassword, authorization: str = Header("")):
    uid = await call("member_user", {"p_store": check_id(store_id), "p_role": body.role}, bearer(authorization))
    if not uid:
        raise HTTPException(404, "Hisob topilmadi")
    renamed = body.role == "kassa" and body.login
    user = await auth_admin("PUT", f"/{uid}", account(body.login, body.password) if renamed else {"password": body.password})
    if renamed:
        await call("bot_kassa_login", {"p_user": uid, "p_email": user["email"]})
    return {"login": user["email"]}


# Xodimning boshqaruvga kirish logini. Egasi ekanini staff_user tekshiradi.
@app.post("/staff/{seller_id}")
async def staff_login(seller_id: str, body: StaffLogin, authorization: str = Header(""), x_store: str = Header("")):
    who = await call("staff_user", {"p_seller": check_id(seller_id)}, bearer(authorization), x_store)
    if who["user_id"]:
        return {"login": (await auth_admin("PUT", f"/{who['user_id']}", account(body.login, body.password)))["email"]}
    user = await auth_admin("POST", "", account(body.login, body.password))
    try:
        await call("bot_staff_add", {"p_user": user["id"], "p_seller": seller_id})
    except Exception:
        await auth_admin("DELETE", f"/{user['id']}")
        raise
    return {"login": user["email"]}


@app.delete("/staff/{seller_id}")
async def staff_logout(seller_id: str, authorization: str = Header(""), x_store: str = Header("")):
    who = await call("staff_user", {"p_seller": check_id(seller_id)}, bearer(authorization), x_store)
    if who["user_id"]:
        await auth_admin("DELETE", f"/{who['user_id']}")
    return {"ok": True}


@app.delete("/stores/{store_id}")
async def delete_store(store_id: str, authorization: str = Header("")):
    users = await call("sa_delete_store", {"p_id": check_id(store_id)}, bearer(authorization))
    for uid in users:
        try:
            await auth_admin("DELETE", f"/{uid}")
        except HTTPException:
            log.error("yetim hisob qoldi: %s", uid)
    return {"ok": True}


class Reply(BaseModel):
    text: str = Field(min_length=1, max_length=2000)


@app.post("/requests/{request_id}/reply")
async def reply(request_id: int, body: Reply, authorization: str = Header("")):
    token = bearer(authorization)
    await need_super(token)
    chat = next((r["tg_chat_id"] for r in await call("sa_requests", token=token) if r["id"] == request_id), None)
    if not chat:
        raise HTTPException(404, "So'rov topilmadi")
    if not await send(chat, f"Administrator javobi:\n{body.text}"):
        raise HTTPException(502, "Telegram xabarni qabul qilmadi. Foydalanuvchi botni bloklagan bo'lishi mumkin.")
    await call("sa_request_done", {"p_id": request_id}, token)
    return {"ok": True}


# ── Fiskal chek ──
async def run_fiscal(receipt: str | None = None) -> int:
    """Navbatdagi cheklarni operatorga yuboradi. Baza har chekni faqat bitta ishchiga beradi."""
    done = 0
    for p in await call("bot_fiscal_next", {"p_id": receipt}):
        result, error = None, None
        try:
            result = await fiscal.submit(p)
            done += 1
        except fiscal.FiscalError as e:
            error = str(e)
        # Boshqa kutilmagan xatoda chek 'yuborilmoqda' holatida qoladi: operatorga yetgan bo'lishi mumkin, o'zi qayta ketmaydi
        await call("bot_fiscal_done", {"p_id": p["id"], "p_result": result, "p_error": error})
    return done


@app.get("/fiscal")
async def fiscal_ready():
    return {"ready": fiscal.ready()}


@app.post("/fiscal/{receipt_id}")
async def fiscal_one(receipt_id: str, authorization: str = Header(""), x_store: str = Header("")):
    token, args = bearer(authorization), {"p_id": check_id(receipt_id)}
    f = await call("fiscal_get", args, token, x_store)
    if not f:
        raise HTTPException(404, "Fiskal chek topilmadi")
    if f["status"] in ("kutmoqda", "xato"):
        await run_fiscal(receipt_id)
        f = await call("fiscal_get", args, token, x_store)
    return f


# ── Saytdagi xatolar ──
class ClientError(BaseModel):
    app: str = Field(max_length=20)
    message: str = Field(min_length=1, max_length=500)


@app.post("/errors")
async def client_error(e: ClientError, authorization: str = Header(""), x_store: str = Header("")):
    me = await call("my_profile", token=bearer(authorization), store=x_store)
    if allow(f"err{me.get('store_id', 'super')}", 5) and allow("errors", 30):
        await send(ADMIN_CHAT_ID, f"🐞 {me.get('store', 'Super admin')}, {e.app}\n{e.message}")
    return {"ok": True}


# ── Rejali vazifalar ──
@app.post("/cron/{job}")
async def cron(job: Literal["daily", "low", "debts", "expiry", "fiscal", "audit"], x_cron_secret: str = Header("")):
    if not hmac.compare_digest(x_cron_secret.encode(), CRON_SECRET.encode()):
        raise HTTPException(403)
    if job == "fiscal":
        return {"sent": await run_fiscal()}
    rows = await call({"daily": "bot_daily", "low": "bot_low_alerts", "debts": "bot_debts", "expiry": "bot_expiring", "audit": "bot_audit"}[job])
    sent = 0
    for x in rows:
        if job == "daily":
            text = report_text(x["store"], x["report"])
        elif job == "low":
            text = low_text(x["store"], x["items"])
        elif job == "audit":
            text = audit_text(x["store"], x["items"])
        elif job == "debts":
            text = debts_text(x["store"], x["today"], x["items"])
        else:
            text = f"⏳ {x['store']}: obuna {x['days']} kundan keyin, {dmy(x['ends_on'])} da tugaydi. Tugagach kassa to'xtaydi. Uzaytirish uchun shu yerga yozing."
            await send(ADMIN_CHAT_ID, f"⏳ Obunasi tugayapti: {x['store']} {x['phone']}, {dmy(x['ends_on'])}")
        sent += await send(x["chat"], text)
    return {"sent": sent, "total": len(rows)}
