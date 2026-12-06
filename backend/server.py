import hashlib
import logging
import math
import os
import re
import secrets
import hmac
import uuid
from datetime import datetime, timezone, timedelta
from pathlib import Path
from typing import List, Literal, Optional

from dotenv import load_dotenv
from fastapi import APIRouter, Depends, FastAPI, File, HTTPException, UploadFile, Request, Query, Form, BackgroundTasks
from fastapi.responses import Response, JSONResponse
from motor.motor_asyncio import AsyncIOMotorClient
from pydantic import BaseModel, Field
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError, PyMongoError
from starlette.concurrency import run_in_threadpool
from starlette.middleware.cors import CORSMiddleware

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / ".env")

try:  # launched as `backend.server`
    from backend.commitments import approve as approve_commitment, cancel as cancel_commitment
    from backend.registration import build_router as registration_router, complete as registration_complete
    from backend.jobs import pending as pending_job, safe_drain, indexes as job_indexes, build_router as jobs_router
    from backend.production_wallet import indexes as pix_indexes
    from backend.opportunities import notify_opportunity
    from backend.attendance import schedule as attendance_schedule, acceptance as attendance_acceptance, enforce as enforce_attendance, absent as record_absence
    from backend.chat_contact import has_contact
    from backend.pricing import Pricing, cents, worker_offer, client_quote, present_message, present_request
    from backend.service_funds import approve as reserve_service, refund as refund_service, checkout as checkout_service, settle as settle_service, require_publication_balance
    from backend.production_wallet import selected as real_selected, guard as real_guard
    from backend.companies import build_router as companies_router, owned as owned_company
    from backend.sandbox_wallet import build_router as wallet_router
    from backend.completion import confirm_completion
    from backend.e2ee import IdentityIn, Envelope, validate_identity, validate_envelope, public_identity
    from backend.clerk_auth import clerk_router, require_user
    from backend.storage import APP_NAME, get_object, init_storage, put_object
    from backend.seed import seed_demo
    from backend.scaling import page_cursor, parse_cursor, write_limit, nearby_pipeline, ReadBurstGuard, approximate_coordinate
    from backend.notifications import send_notice, validate_subscription, notification_tasks
except ModuleNotFoundError:  # launched from inside backend/ as `server`
    from commitments import approve as approve_commitment, cancel as cancel_commitment
    from registration import build_router as registration_router, complete as registration_complete
    from jobs import pending as pending_job, safe_drain, indexes as job_indexes, build_router as jobs_router
    from production_wallet import indexes as pix_indexes
    from opportunities import notify_opportunity
    from attendance import schedule as attendance_schedule, acceptance as attendance_acceptance, enforce as enforce_attendance, absent as record_absence
    from chat_contact import has_contact
    from pricing import Pricing, cents, worker_offer, client_quote, present_message, present_request
    from service_funds import approve as reserve_service, refund as refund_service, checkout as checkout_service, settle as settle_service, require_publication_balance
    from production_wallet import selected as real_selected, guard as real_guard
    from companies import build_router as companies_router, owned as owned_company
    from sandbox_wallet import build_router as wallet_router
    from completion import confirm_completion
    from e2ee import IdentityIn, Envelope, validate_identity, validate_envelope, public_identity
    from clerk_auth import clerk_router, require_user
    from storage import APP_NAME, get_object, init_storage, put_object
    from seed import seed_demo
    from scaling import page_cursor, parse_cursor, write_limit, nearby_pipeline, ReadBurstGuard, approximate_coordinate
    from notifications import send_notice, validate_subscription, notification_tasks

mongo_url = os.environ.get("MONGO_URL") or os.environ.get("MONGODB_URI")
if not mongo_url:
    raise RuntimeError("Configure MONGO_URL or MONGODB_URI before starting the API")
client = AsyncIOMotorClient(mongo_url, serverSelectionTimeoutMS=10000,
    maxPoolSize=int(os.environ.get("MONGO_MAX_POOL_SIZE", "10")), minPoolSize=0,
    maxIdleTimeMS=60000, waitQueueTimeoutMS=5000, connectTimeoutMS=10000)
db = client[os.environ.get("DB_NAME", "servicoja")]

app = FastAPI(title="Chama aê API")
read_guard = ReadBurstGuard()

@app.exception_handler(PyMongoError)
async def database_unavailable(request: Request, exc: PyMongoError):
    logger.warning("Database request unavailable: %s", type(exc).__name__)
    return JSONResponse(status_code=503, content={"detail": "Serviço temporariamente ocupado. Tente novamente em instantes."}, headers={"Retry-After": "5"})

api = APIRouter(prefix="/api")
logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(name)s - %(levelname)s - %(message)s")
logger = logging.getLogger("servicoja")

CATEGORIES = {"eletricista", "encanador", "pintor", "pedreiro", "marceneiro", "diarista", "jardineiro", "beleza",
              "ti_design", "fotografo", "professor", "mecanico", "montador", "outros", "producao_eventos", "tecnico_som", "iluminacao", "montagem_palco", "roadie", "dj", "musico", "seguranca_eventos", "recepcao_eventos", "garcom", "tecnico_led", "carregador_eventos", "cantor", "auxiliar_cozinha", "cozinheiro", "churrasqueiro", "confeiteiro", "copeiro", "bartender", "promotor_eventos", "operador_camera"}
STATUS_LABELS = {"pendente": "Pendente", "aceito": "Aceito", "em_andamento": "Em andamento",
                 "concluido": "Concluído", "cancelado": "Cancelado"}
MIME_EXT = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif",
            "image/heic": "heic", "image/heif": "heif"}
MAX_UPLOAD = 4 * 1024 * 1024
PUBLIC = {"_id": 0, "user_id": 1, "name": 1, "role": 1, "avatar": 1, "cover": 1, "custom_roles": 1, "headline": 1, "bio": 1, "categories": 1,
          "city": 1, "hourly_rate": 1, "rating_avg": 1, "rating_count": 1, "jobs_done": 1, "created_at": 1, "is_demo": 1, "last_seen": 1}
# who may move a request to each status, and from which statuses
TRANSITIONS = {
    "em_andamento": ("pro", ["aceito"]),
    "concluido": ("pro", ["em_andamento"]),
    "cancelado": ("client", ["pendente", "aceito", "em_andamento"]),
    "pendente": ("pro", ["aceito"]),
}


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def new_id() -> str:
    return str(uuid.uuid4())


def distance_km(lat1, lng1, lat2, lng2):
    if None in (lat1, lng1, lat2, lng2):
        return None
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lng2 - lng1) / 2) ** 2
    return round(2 * 6371.0 * math.asin(math.sqrt(a)), 2)


def with_presence(doc: dict) -> dict:
    try:
        elapsed = (datetime.now(timezone.utc) - datetime.fromisoformat(doc.get("last_seen") or "")).total_seconds()
        doc["is_online"] = 0 <= elapsed <= 75
    except (ValueError, TypeError):
        doc["is_online"] = False
    return doc


# ---------- auth ----------
async def current_member(request: Request, background_tasks: BackgroundTasks, user: dict = Depends(require_user), _notifications=Depends(notification_tasks)) -> dict:
    uid = user["user_id"]
    if request.url.path in ("/api/me/presence", "/api/notifications"):
        background_tasks.add_task(safe_drain, db)
    if request.method in {"POST", "PUT", "PATCH", "DELETE"}:
        await write_limit(db, uid, request.url.path)
    else:
        read_guard.check(uid)
    doc = await db.users.find_one({"user_id": uid}, {"_id": 0})
    if doc is None:
        stub = {"user_id": uid, "name": "", "role": None, "avatar": None, "headline": "", "bio": "", "categories": [],
                "city": "", "lat": None, "lng": None, "hourly_rate": None, "rating_avg": 0.0, "rating_count": 0,
                "jobs_done": 0, "created_at": now_iso()}
        await db.users.update_one({"user_id": uid}, {"$setOnInsert": stub}, upsert=True)
        doc = await db.users.find_one({"user_id": uid}, {"_id": 0})
    return with_presence(doc)


async def onboarded(me: dict = Depends(current_member)) -> dict:
    if not registration_complete(me):
        raise HTTPException(403, "Complete seu cadastro primeiro")
    return me


async def average_recent_rating(uid: str, session=None) -> float:
    ratings = await db.reviews.find(
        {"to_id": uid},
        {"_id": 0, "rating": 1},
        session=session,
    ).sort("created_at", -1).limit(100).to_list(100)
    if not ratings:
        return 0.0
    return round(sum(float(item.get("rating") or 0) for item in ratings) / len(ratings), 2)


async def users_map(ids) -> dict:
    ids = list({i for i in ids if i})
    if not ids:
        return {}
    docs = await db.users.find({"user_id": {"$in": ids}}, PUBLIC).to_list(1000)
    return {d["user_id"]: with_presence(d) for d in docs}


async def check_image(path: Optional[str], uid: str):
    if not path:
        return None
    if not await db.files.find_one({"storage_path": path, "owner_id": uid, "is_deleted": False, "conversation_id": {"$exists": False}}):
        raise HTTPException(400, "Imagem inválida, envie novamente")
    return path


# ---------- models ----------
class ProfileUpdate(BaseModel):
    name: Optional[str] = Field(None, min_length=2, max_length=80)
    role: Optional[Literal["profissional", "contratante", "membro"]] = None
    headline: Optional[str] = Field(None, max_length=120)
    bio: Optional[str] = Field(None, max_length=1000)
    categories: Optional[List[str]] = None
    custom_roles: Optional[List[str]] = Field(None, max_length=5)
    city: Optional[str] = Field(None, max_length=80)
    lat: Optional[float] = Field(None, ge=-90, le=90)
    lng: Optional[float] = Field(None, ge=-180, le=180)
    hourly_rate: Optional[float] = Field(None, ge=0, le=100000)
    cover: Optional[str] = None
    avatar: Optional[str] = None


class PostCreate(BaseModel):
    intent: Optional[Literal["opportunity"]] = None
    kind: Literal["publication", "portfolio"] = "publication"
    expires_at: Optional[datetime] = None
    request_id: Optional[str] = None
    image: str
    caption: str = Field("", max_length=2200)
    category: Optional[str] = None
    category_detail: str = Field("", max_length=100)
    location_name: Optional[str] = Field(None, max_length=120)
    lat: Optional[float] = Field(None, ge=-90, le=90)
    lng: Optional[float] = Field(None, ge=-180, le=180)


class TextIn(BaseModel):
    client_id: Optional[str] = Field(None, min_length=8, max_length=80)
    text: str = Field(..., min_length=1, max_length=2000)


class ProposalIn(BaseModel):
    description: str = Field(..., min_length=3, max_length=2000)
    amount: float = Field(..., ge=0.01, le=1000000, allow_inf_nan=False)
    deadline: str = Field("", max_length=120)


class ProposalStatusIn(BaseModel):
    status: Literal["accepted", "declined"]


class RequestCreate(Pricing):
    availability_mode: Literal["scheduled", "until_filled"] = "scheduled"
    worker_count: int = Field(1, strict=True, ge=1, le=100)
    service_utc_offset_minutes: int = Field(-180, ge=-720, le=840)
    service_time: Optional[str] = Field(None, pattern=r"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$")
    category_detail: str = Field("", max_length=100)
    company_id: Optional[str] = None
    branch_id: Optional[str] = None
    service_date: Optional[str] = Field(None, pattern=r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$")
    daily_count: int = Field(1, ge=1, le=366)
    expires_at: Optional[datetime] = None
    category: str
    title: str = Field(..., min_length=3, max_length=100)
    description: str = Field("", max_length=2000)
    budget: Optional[float] = Field(None, ge=0, le=1000000)
    address: str = Field("", max_length=550)
    lat: float = Field(..., ge=-90, le=90)
    lng: float = Field(..., ge=-180, le=180)
    image: Optional[str] = None
    target_pro_id: Optional[str] = None


class ServiceScheduleIn(BaseModel):
    service_date: str = Field(..., pattern=r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$")
    service_time: str = Field(..., pattern=r"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$")
    service_utc_offset_minutes: int = Field(-180, ge=-720, le=840)


class StatusIn(BaseModel):
    status: Literal["em_andamento", "concluido", "cancelado", "pendente"]
    reason: str = Field("", max_length=500)
    code: Optional[str] = Field(None, pattern=r"^[0-9]{4}$")


class AttendanceCodeIn(BaseModel):
    phase: Literal["inicio", "fim"]


class AttendanceCodeSubmit(BaseModel):
    code: str = Field(..., pattern=r"^[0-9]{4}$")


class ReviewIn(BaseModel):
    rating: int = Field(..., strict=True, ge=1, le=5)
    comment: str = Field("", max_length=500)


class ConversationIn(BaseModel):
    user_id: str
    request_id: Optional[str] = None


def expiration_iso(value):
    if value is None:
        return None
    if value.tzinfo is None:
        raise HTTPException(400, "Informe o fuso horário da validade")
    if value <= datetime.now(timezone.utc):
        raise HTTPException(400, "A validade precisa estar no futuro")
    return value.astimezone(timezone.utc).isoformat()


def vacancy_is_full(request: dict) -> bool:
    """A filled vacancy must not accept new applicants or vacancy-specific contacts."""
    if request.get("status") == "preenchido":
        return True
    if request.get("staffing_version"):
        return (request.get("filled_slots") or 0) >= (request.get("worker_count") or 1)
    return request.get("status") == "aceito"


def vacancy_open_query():
    """Keep vacancies visible only until their application deadline AND service start.

    The start-time condition also protects older vacancies with no expires_at,
    and older records whose custom expiry was later than the service start.
    """
    moment = now_iso()
    return {"$and": [
        {"$or": [{"expires_at": None}, {"expires_at": {"$gt": moment}}]},
        {"$or": [{"service_start_at": None}, {"service_start_at": {"$gt": moment}}]}
    ]}


class PushSubscriptionIn(BaseModel):
    endpoint: str = Field(..., max_length=4096)
    keys: dict


@api.get("/notifications/config")
async def notification_config(me: dict = Depends(current_member)):
    return {"public_key": os.environ.get("VAPID_PUBLIC_KEY", ""), "enabled": bool(os.environ.get("VAPID_PRIVATE_KEY"))}


@api.get("/notifications")
async def list_notifications(me: dict = Depends(current_member)):
    return await db.notifications.find({"user_id": me["user_id"]}, {"_id": 0, "delivery": 0}).sort("created_at", -1).to_list(100)


@api.post("/notifications/{nid}/read")
async def read_notification(nid: str, me: dict = Depends(current_member)):
    await db.notifications.update_one({"id": nid, "user_id": me["user_id"]}, {"$set": {"read": True}})
    return {"ok": True}


@api.post("/push/subscriptions")
async def subscribe_push(body: PushSubscriptionIn, me: dict = Depends(current_member)):
    subscription = body.model_dump()
    validate_subscription(subscription)
    await db.push_subscriptions.update_one({"endpoint": body.endpoint}, {"$set": {"endpoint": body.endpoint, "subscription": subscription, "user_id": me["user_id"], "updated_at": now_iso()}}, upsert=True)
    return {"ok": True}


@api.delete("/push/subscriptions")
async def unsubscribe_push(body: PushSubscriptionIn, me: dict = Depends(current_member)):
    await db.push_subscriptions.delete_one({"endpoint": body.endpoint, "user_id": me["user_id"]})
    return {"ok": True}


# ---------- end-to-end identity (public keys + client-encrypted recovery only) ----------
@api.get("/crypto/identity")
async def own_crypto_identity(me: dict = Depends(onboarded)):
    identity = await db.e2ee_identities.find_one({"user_id": me["user_id"]}, {"_id": 0, "proof": 0})
    return {"identity": identity}


@api.post("/crypto/identity")
async def register_crypto_identity(body: IdentityIn, me: dict = Depends(onboarded)):
    uid = me["user_id"]
    key_id = validate_identity(body, uid)
    doc = {"user_id": uid, "public": body.public.model_dump(), "key_id": key_id,
           "backup": body.backup.model_dump(), "created_at": now_iso()}
    record = await db.e2ee_identities.find_one_and_update({"user_id": uid}, {"$setOnInsert": doc},
        upsert=True, projection={"_id": 0}, return_document=ReturnDocument.AFTER)
    if record["key_id"] != key_id:
        raise HTTPException(409, "Esta conta já tem uma chave. Use o código de recuperação; a chave não será substituída.")
    return public_identity(record)


@api.get("/crypto/users/{uid}")
async def contact_crypto_identity(uid: str, me: dict = Depends(onboarded)):
    if uid != me["user_id"] and not await db.conversations.find_one({"participants": {"$all": [uid, me["user_id"]]}}, {"_id": 1}):
        raise HTTPException(404, "Contato não encontrado")
    identity = await db.e2ee_identities.find_one({"user_id": uid}, {"_id": 0, "backup": 0, "proof": 0})
    return {"identity": public_identity(identity) if identity else None}


# ---------- profile ----------
@api.get("/")
async def root():
    return {"message": "ServiçoJá API"}


@api.get("/me")
async def get_me(me: dict = Depends(current_member)):
    return {**me, "registration_complete": registration_complete(me)}


@api.get("/me/attendance")
async def attendance_status(me: dict = Depends(current_member)):
    try:
        await enforce_attendance(db, me["user_id"])
    except HTTPException as error:
        if error.status_code != 403:
            raise
    user = await db.users.find_one({"user_id":me["user_id"]}, {"_id":0,"attendance_absences":1,"attendance_blocked_until":1})
    return user or {}


@api.post("/me/presence")
async def heartbeat(me: dict = Depends(current_member)):
    stamp = now_iso()
    await db.users.update_one({"user_id": me["user_id"]}, {"$set": {"last_seen": stamp}})
    return {"is_online": True, "last_seen": stamp}


@api.put("/me")
async def update_me(body: ProfileUpdate, me: dict = Depends(current_member)):
    if not registration_complete(me):
        raise HTTPException(403, "Complete seu cadastro com endereço primeiro")
    data = body.model_dump(exclude_unset=True)
    if "custom_roles" in data:
        roles = list(dict.fromkeys(v.strip() for v in data["custom_roles"] or []))
        if any(not 2 <= len(v) <= 80 for v in roles):
            raise HTTPException(400, "Cada função precisa ter de 2 a 80 caracteres.")
        data["custom_roles"] = roles
    if "categories" in data:
        cats = [c for c in dict.fromkeys(data["categories"] or []) if c in CATEGORIES]
        data["categories"] = cats[:5]
        if data.get("custom_roles") and "outros" not in data["categories"]:
            data["categories"].append("outros")
    if data.get("cover"):
        await check_image(data["cover"], me["user_id"])
    if data.get("avatar"):
        await check_image(data["avatar"], me["user_id"])
    # Legacy role values remain readable; all completed profiles have both capabilities.
    data["role"] = "membro"
    if data:
        await db.users.update_one({"user_id": me["user_id"]}, {"$set": data})
    result = await db.users.find_one({"user_id": me["user_id"]}, {"_id": 0})
    return {**result, "registration_complete": registration_complete(result)}


# ---------- files ----------
@api.post("/upload")
async def upload(file: UploadFile = File(...), me: dict = Depends(current_member)):
    ctype = (file.content_type or "").lower()
    if ctype not in MIME_EXT:
        raise HTTPException(400, "Envie apenas imagens")
    data = await file.read(MAX_UPLOAD + 1)
    if len(data) > MAX_UPLOAD:
        raise HTTPException(400, "A imagem deve ter até 4 MB")
    path = f"{APP_NAME}/uploads/{me['user_id']}/{new_id()}.{MIME_EXT.get(ctype, 'jpg')}"
    result = await run_in_threadpool(put_object, path, data, ctype)
    await db.files.insert_one({"id": new_id(), "storage_path": result["path"], "owner_id": me["user_id"],
                               "original_filename": file.filename, "content_type": ctype, "size": result.get("size"),
                               "is_deleted": False, "created_at": now_iso()})
    return {"path": result["path"]}


@api.get("/files/{path:path}")
async def download(path: str):
    record = await db.files.find_one({"storage_path": path, "is_deleted": False}, {"_id": 0})
    if not record or record.get("conversation_id"):
        raise HTTPException(404, "Arquivo não encontrado")
    data, ctype = await run_in_threadpool(get_object, path)
    return Response(content=data, media_type=record.get("content_type") or ctype,
                    headers={"Cache-Control": "public, max-age=86400"})


# ---------- professionals & users ----------
@api.get("/professionals")
async def professionals(lat: Optional[float] = Query(None, ge=-90, le=90), lng: Optional[float] = Query(None, ge=-180, le=180), radius_km: float = Query(0, ge=0, le=20000),
                        category: Optional[str] = None, q: Optional[str] = Query(None, max_length=100), sort: str = "distance",
                        limit: int = Query(100, ge=1, le=200), offset: int = Query(0, ge=0, le=10000), me: dict = Depends(onboarded)):
    query = {"role": {"$in": ["profissional", "contratante", "membro"]}, "user_id": {"$ne": me["user_id"]}}
    if category and category != "todos":
        query["categories"] = category
    if q:
        rx = {"$regex": re.escape(q), "$options": "i"}
        query["$or"] = [{"name": rx}, {"headline": rx}]
    pipeline = nearby_pipeline(query, lat, lng, radius_km, sort, limit, offset, approximate=True)
    # Public projection prevents private profile fields from reaching the client.
    pipeline.append({"$project": {**PUBLIC, "lat": 1, "lng": 1, "distance_km": 1}})
    return [with_presence(d) for d in await db.users.aggregate(pipeline, maxTimeMS=5000).to_list(limit)]


@api.get("/presence/online")
async def online_users(me: dict = Depends(onboarded)):
    now = datetime.now(timezone.utc)
    query = {"user_id":{"$ne":me["user_id"]}, "role":{"$in":["membro","profissional","contratante"]},
             "last_seen":{"$gte":(now-timedelta(seconds=75)).isoformat(), "$lte":now.isoformat()}}
    return await db.users.find(query, {"_id":0,"user_id":1,"avatar":1,"name":1}).sort("last_seen",-1).limit(12).to_list(12)


@api.get("/users/{uid}")
async def get_user(uid: str, me: dict = Depends(onboarded)):
    doc = await db.users.find_one({"user_id": uid}, {**PUBLIC, "lat": 1, "lng": 1})
    if not doc:
        raise HTTPException(404, "Usuário não encontrado")
    doc["rating_avg"] = await average_recent_rating(uid)
    lat, lng = approximate_coordinate(doc.pop("lat", None)), approximate_coordinate(doc.pop("lng", None))
    if doc.get("role"):
        doc["distance_km"] = distance_km(me.get("lat"), me.get("lng"), lat, lng)
    doc["posts_count"] = await db.posts.count_documents({"user_id": uid})
    doc["requests_count"] = await db.requests.count_documents({"client_id": uid})
    return with_presence(doc)


@api.get("/users/{uid}/reviews")
async def user_reviews(uid: str, me: dict = Depends(onboarded)):
    items = await db.reviews.find({"to_id": uid}, {"_id": 0}).sort("created_at", -1).to_list(50)
    um = await users_map(r["from_id"] for r in items)
    for r in items:
        r["author"] = um.get(r["from_id"])
    return items


# ---------- posts ----------
async def enrich_posts(posts: list, uid: str) -> list:
    um = await users_map(p["user_id"] for p in posts)
    for p in posts:
        likes = p.pop("likes", []) or []
        p["author"] = um.get(p["user_id"])
        p["likes_count"] = len(likes)
        p["liked"] = uid in likes
    return posts


@api.get("/posts")
async def list_posts(user_id: Optional[str] = None, category: Optional[str] = None, limit: int = 60, kind: Literal["publication", "portfolio"] = "publication",
                     me: dict = Depends(onboarded), before: Optional[str] = None, response: Response = None):
    query = {"kind": "portfolio"} if kind == "portfolio" else {"kind": {"$ne": "portfolio"}, "$and": [vacancy_open_query()]}
    if user_id:
        query["user_id"] = user_id
    if category and category != "todos":
        query["category"] = category
    if before:
        stamp, ident = parse_cursor(before)
        query.setdefault("$and", []).append({"$or": [{"created_at": {"$lt": stamp}}, {"created_at": stamp, "id": {"$lt": ident}}]})
    posts = await db.posts.find(query, {"_id": 0}).sort([("created_at", -1), ("id", -1)]).to_list(max(1, min(limit, 200)))
    if response is not None and len(posts) == max(1, min(limit, 200)):
        response.headers["X-Next-Cursor"] = page_cursor(posts[-1]["created_at"], posts[-1]["id"])
    if kind == "publication":
        linked = [p["request_id"] for p in posts if p.get("request_id")]
        closed = set()
        if linked:
            requests = await db.requests.find({"id": {"$in": linked}}, {"_id": 0, "id": 1, "status": 1, "expires_at": 1, "service_start_at": 1, "check_in_at": 1}).to_list(200)
            closed = {r["id"] for r in requests if r.get("check_in_at") or r["status"] in ("aceito", "preenchido", "concluido", "cancelado") or
                      (r.get("expires_at") and r["expires_at"] <= now_iso()) or
                      (r.get("service_start_at") and r["service_start_at"] <= now_iso())}
        posts = [p for p in posts if p.get("request_id") not in closed]
    return await enrich_posts(posts, me["user_id"])


@api.get("/feed/regional")
async def regional_feed(category: Optional[str] = None, before: Optional[str] = None,
                        limit: int = Query(20, ge=1, le=50), me: dict = Depends(onboarded)):
    lat, lng = me.get("lat"), me.get("lng")
    if lat is None or lng is None:
        return {"items": [], "next_cursor": None, "needs_location": True}
    filters = [vacancy_open_query()]
    if before:
        stamp, ident = parse_cursor(before)
        filters.append({"$or":[{"created_at":{"$lt":stamp}}, {"created_at":stamp,"id":{"$lt":ident}}]})
    query = {"$and":filters}
    if category and category != "todos":
        query["category"] = category
    jobs = nearby_pipeline({**query,"status":"pendente","target_pro_id":None}, lat, lng, 25, None, limit+1, recent=True)
    posts = nearby_pipeline({**query,"kind":{"$ne":"portfolio"}}, lat, lng, 25, None, limit+1, recent=True)
    # Remove closed or private linked vacancies before applying the page limit.
    posts[-3:-3] = [
        {"$lookup":{"from":"requests","localField":"request_id","foreignField":"id","as":"linked",
                    "pipeline":[{"$project":{"status":1,"expires_at":1,"service_start_at":1,"check_in_at":1,"target_pro_id":1}}]}},
        {"$match":{"$or":[{"request_id":None},{"linked":{"$elemMatch":{"target_pro_id":None,"check_in_at":None,
            "status":"pendente","$and":[vacancy_open_query()]}}}]}},
        {"$unset":"linked"}]
    # Older publications may lack a map point. Only derive a region for posts
    # without an explicit destination, and never return the author's coordinates.
    legacy = [
        {"$match":{**query,"kind":{"$ne":"portfolio"},"$or":[{"lat":None},{"lng":None}]}},
        {"$lookup":{"from":"users","localField":"user_id","foreignField":"user_id","as":"author_region",
                    "pipeline":[{"$project":{"_id":0,"lat":1,"lng":1,"city":1}}]}},
        {"$set":{"author_region":{"$first":"$author_region"}}},
        {"$match":{"$or":[{"location_name":{"$in":[None,""]}},{"$expr":{"$eq":["$location_name","$author_region.city"]}}]}},
        {"$set":{"lat":"$author_region.lat","lng":"$author_region.lng"}},
        *posts[:-3], {"$unset":["lat","lng","author_region"]}, *posts[-3:]]
    posts = [*posts, {"$unionWith":{"coll":"posts","pipeline":legacy}},
             {"$sort":{"created_at":-1,"id":-1}}, {"$limit":limit+1}]
    post_rows = await db.posts.aggregate(posts).to_list(limit+1)
    job_rows = await db.requests.aggregate(jobs).to_list(limit+1)
    tagged = [(p,"post") for p in post_rows] + [(r,"request") for r in job_rows]
    tagged.sort(key=lambda pair:(pair[0]["created_at"],pair[0]["id"]), reverse=True)
    page = tagged[:limit]
    enriched_posts = await enrich_posts([d for d,k in page if k=="post"], me["user_id"])
    enriched_jobs = await enrich_requests([d for d,k in page if k=="request"],lat,lng,viewer_id=me["user_id"])
    rows = {(k,d["id"]):d for k,docs in [("post",enriched_posts),("request",enriched_jobs)] for d in docs}
    return {"items":[{"type":k,"item":rows[k,d["id"]]} for d,k in page],
            "next_cursor":page_cursor(page[-1][0]["created_at"],page[-1][0]["id"]) if len(tagged)>limit else None}


@api.post("/posts")
async def create_post(body: PostCreate, me: dict = Depends(onboarded)):
    await enforce_attendance(db, me["user_id"])
    await check_image(body.image, me["user_id"])
    if body.category and body.category not in CATEGORIES:
        raise HTTPException(400, "Categoria inválida")
    if body.request_id and not await db.requests.find_one({"id": body.request_id, "client_id": me["user_id"]}):
        raise HTTPException(400, "Escolha uma vaga publicada por você")
    expiry = expiration_iso(body.expires_at) if body.kind == "publication" else None
    doc = {"id": new_id(), "user_id": me["user_id"], **body.model_dump(), "likes": [], "comments_count": 0,
           "created_at": now_iso()}
    doc["expires_at"] = expiry
    await db.posts.insert_one(dict(doc))
    return (await enrich_posts([doc], me["user_id"]))[0]


@api.delete("/posts/{pid}")
async def delete_post(pid: str, me: dict = Depends(onboarded)):
    res = await db.posts.delete_one({"id": pid, "user_id": me["user_id"]})
    if res.deleted_count == 0:
        raise HTTPException(404, "Postagem não encontrada")
    await db.comments.delete_many({"post_id": pid})
    return {"ok": True}


@api.post("/posts/{pid}/like")
async def toggle_like(pid: str, me: dict = Depends(onboarded)):
    post = await db.posts.find_one({"id": pid}, {"_id": 0, "likes": 1})
    if not post:
        raise HTTPException(404, "Postagem não encontrada")
    liked = me["user_id"] in (post.get("likes") or [])
    op = {"$pull": {"likes": me["user_id"]}} if liked else {"$addToSet": {"likes": me["user_id"]}}
    updated = await db.posts.find_one_and_update({"id": pid}, op, projection={"_id": 0, "likes": 1},
                                                 return_document=ReturnDocument.AFTER)
    return {"liked": not liked, "likes_count": len(updated.get("likes") or [])}


@api.get("/posts/{pid}/comments")
async def list_comments(pid: str, me: dict = Depends(onboarded)):
    items = await db.comments.find({"post_id": pid}, {"_id": 0}).sort("created_at", 1).to_list(500)
    um = await users_map(c["user_id"] for c in items)
    for c in items:
        c["author"] = um.get(c["user_id"])
    return items


@api.post("/posts/{pid}/comments")
async def add_comment(pid: str, body: TextIn, me: dict = Depends(onboarded)):
    text = body.text.strip()[:500]
    if not text:
        raise HTTPException(400, "Comentário vazio")
    if not await db.posts.find_one({"id": pid}, {"_id": 1}):
        raise HTTPException(404, "Postagem não encontrada")
    doc = {"id": new_id(), "post_id": pid, "user_id": me["user_id"], "text": text, "created_at": now_iso()}
    await db.comments.insert_one(dict(doc))
    await db.posts.update_one({"id": pid}, {"$inc": {"comments_count": 1}})
    doc["author"] = (await users_map([me["user_id"]])).get(me["user_id"])
    return doc


# ---------- conversations helpers ----------
async def get_or_create_conversation(a: str, b: str, request_id: Optional[str] = None) -> dict:
    pair = sorted([a, b])
    key = "|".join(pair)
    insert = {"id": new_id(), "pair_key": key, "participants": pair, "last_message": "", "last_at": now_iso(),
              "unread": {}, "created_at": now_iso()}
    update = {"$setOnInsert": insert}
    if request_id:
        update["$set"] = {"request_id": request_id}
    else:
        insert["request_id"] = None
    return await db.conversations.find_one_and_update({"pair_key": key}, update, upsert=True, projection={"_id": 0},
                                                      return_document=ReturnDocument.AFTER)


async def add_message(conv: dict, sender_id: Optional[str], text: str, system: bool = False,
                      notify_only: Optional[str] = None, notice_title: Optional[str] = None, **extra) -> dict:
    msg = {"id": new_id(), "conversation_id": conv["id"], "sender_id": sender_id, "text": text, "system": system,
           "created_at": now_iso()}
    msg["updated_at"] = msg["created_at"]
    msg.update(extra)
    await db.messages.insert_one(dict(msg))
    inc = {f"unread.{p}": 1 for p in conv["participants"] if p != sender_id}
    await db.conversations.update_one({"id": conv["id"]}, {"$set": {"last_message": text[:140], "last_at": msg["created_at"]},
                                                           "$inc": inc})
    for participant in conv["participants"]:
        if participant != sender_id and (notify_only is None or participant == notify_only):
            title = notice_title or ("Atualização do serviço" if system else "Nova mensagem no Chama aê")
            body = text if system else "Você recebeu uma contraproposta." if extra.get("kind") == "proposal" else "Você recebeu uma mensagem de áudio." if extra.get("kind") == "audio" else "Você recebeu uma nova mensagem."
            await send_notice(db, participant, title, body, f"/chat/{conv['id']}")
    return msg


async def notify_request(r: dict, text: str):
    if not r.get("professional_id"):
        return
    conv = await db.conversations.find_one({"pair_key": "|".join(sorted([r["client_id"], r["professional_id"]]))}, {"_id": 0})
    if conv:
        await add_message(conv, None, text, system=True)


# ---------- service requests ----------
async def enrich_requests(items: list, lat=None, lng=None, viewer_id=None) -> list:
    ids = [uid for r in items for uid in (r.get("client_id"), r.get("professional_id"), r.get("target_pro_id"))]
    ids += [a["professional_id"] for r in items if r.get("client_id") == viewer_id for a in r.get("applications", [])]
    um = await users_map(ids)
    for r in items:
        r.pop("attendance_job", None)
        r.pop("attendance_code_inicio", None)
        r.pop("attendance_code_fim", None)
        r.pop("alert_job", None)
        if viewer_id not in (r.get("client_id"), r.get("professional_id")):
            r.pop("last_cancellation", None)
        r["is_expired"] = bool(
            (r.get("expires_at") and r["expires_at"] <= now_iso()) or
            (r.get("service_start_at") and r["service_start_at"] <= now_iso())
        )
        r["client"] = um.get(r.get("client_id"))
        r["professional"] = um.get(r.get("professional_id"))
        r["target_pro"] = um.get(r.get("target_pro_id"))
        r["distance_km"] = distance_km(lat, lng, r.get("lat"), r.get("lng"))
        fund = r.pop("service_fund", None)
        if fund:
            r["payment_status"] = fund["status"]
        present_request(r, viewer_id)
        applications = r.pop("applications", [])
        for application in applications:
            if application["status"] == "pending" and (r["status"] != "pendente" or r["is_expired"]):
                application["status"] = "not_selected"
            if application["status"] == "approved" and not r.get("staffing_version") and r.get("professional_id") != application["professional_id"]:
                application["status"] = "withdrawn"
        r["my_application"] = next((a for a in applications if a["professional_id"] == viewer_id), None)
        if r["client_id"] == viewer_id:
            r["applications"] = [{**a, "professional": um.get(a["professional_id"])} for a in applications]
    return items


@api.post("/requests")
async def create_request(body: RequestCreate, background_tasks: BackgroundTasks, me: dict = Depends(onboarded)):
    await enforce_attendance(db, me["user_id"])
    if body.branch_id and not body.company_id:
        raise HTTPException(400, "Selecione a empresa da filial")
    if body.company_id:
        company = await owned_company(db, body.company_id, me["user_id"], body.branch_id)
        unit = company if not body.branch_id else await db.company_branches.find_one(
            {"_id": body.branch_id, "company_id": body.company_id, "owner_id": me["user_id"]})
        if not unit:
            raise HTTPException(404, "Unidade não encontrada")
        if unit.get("address"):
            body.address = unit["address"]
    if body.service_date:
        try: datetime.strptime(body.service_date, "%Y-%m-%d")
        except ValueError: raise HTTPException(400, "Data de serviço inválida")
    if body.target_pro_id and body.availability_mode != "scheduled":
        raise HTTPException(422, "Pedidos diretos precisam de data e horário.")
    if body.availability_mode == "scheduled" and (not body.service_date or not body.service_time):
        raise HTTPException(422, "Informe data e horário de início. A vaga ficará disponível até esse momento.")
    if body.availability_mode == "until_filled" and (body.service_date or body.service_time):
        raise HTTPException(422, "Vagas até o preenchimento não devem ter início agendado.")
    if body.expires_at is not None:
        raise HTTPException(422, "O encerramento é automático. Não informe um prazo manual de candidaturas.")
    if body.category not in CATEGORIES:
        raise HTTPException(400, "Categoria inválida")
    if body.category == "outros" and len(body.category_detail.strip()) < 2:
        raise HTTPException(400, "Descreva a categoria do serviço.")
    if body.target_pro_id:
        if body.worker_count != 1:
            raise HTTPException(422, "Um pedido direto é enviado para uma pessoa. Publique uma vaga para contratar várias.")
        if not body.service_date or not body.service_time or not body.address.strip():
            raise HTTPException(400, "Informe data, hora e endereço do serviço.")
        if not body.unit_cents or body.image:
            raise HTTPException(400, "Informe o valor do pedido direto e envie sem foto.")
        if body.target_pro_id == me["user_id"] or not await db.users.find_one(
                {"user_id": body.target_pro_id, "role": {"$in": ["profissional", "contratante", "membro"]}}, {"_id": 1}):
            raise HTTPException(400, "Profissional inválido")
    await check_image(body.image, me["user_id"])
    wallet_reservation = real_selected()
    # QA can publish open vacancies without funding them; acceptance still reserves real balance.
    allow_unfunded_vacancy = not body.target_pro_id and os.getenv("CHAMAAE_ALLOW_UNFUNDED_VACANCIES") == "true"
    if wallet_reservation and not allow_unfunded_vacancy:
        per_worker = body.total_cents()
        if per_worker is None:
            per_worker = cents(body.budget or 0)
        await require_publication_balance(db, me["user_id"], per_worker * body.worker_count)
    doc = {"id": new_id(), "client_id": me["user_id"], "professional_id": None, **body.model_dump(),
           "status": "pendente", "client_reviewed": False, "pro_reviewed": False,
           "created_at": now_iso(), "updated_at": now_iso()}
    doc.update(attendance_schedule(body.service_date, body.service_time, body.service_utc_offset_minutes))
    doc["direct_invitation"] = bool(body.target_pro_id)
    doc["pricing_version"] = 1
    doc["wallet_reservation"] = wallet_reservation
    doc["quantity"] = float(body.quantity)
    if body.unit_cents is not None:
        doc["budget"] = body.total_cents() / 100
    doc["title"] = doc["title"].strip()
    # Scheduled vacancies close at their service start; until-filled vacancies have no deadline.
    doc["expires_at"] = doc.get("service_start_at") if body.availability_mode == "scheduled" else None
    if not body.target_pro_id:
        doc.update(staffing_version=1, filled_slots=0)
        doc["alert_job"] = pending_job()
    await db.requests.insert_one(dict(doc))
    if body.target_pro_id:
        await send_notice(db, body.target_pro_id, "Pedido direto", "Você recebeu uma solicitação de serviço.", "/pedidos")
    else:
        background_tasks.add_task(safe_drain, db)
    return (await enrich_requests([doc], viewer_id=me["user_id"]))[0]


@api.get("/requests/mine")
async def my_requests(me: dict = Depends(onboarded), before: Optional[str] = None, limit: int = 100):
    uid = me["user_id"]
    query = {"$or": [{"client_id": uid}, {"professional_id": uid}, {"applications.professional_id": uid}, {"direct_invitation": True, "target_pro_id": uid}]}
    if before:
        stamp, ident = parse_cursor(before)
        query["$and"] = [{"$or": [{"created_at": {"$lt": stamp}}, {"created_at": stamp, "id": {"$lt": ident}}]}]
    items = await db.requests.find(query, {"_id": 0}).sort([("created_at", -1), ("id", -1)]).to_list(max(1, min(limit, 100)))
    return await enrich_requests(items, me.get("lat"), me.get("lng"), viewer_id=uid)


@api.get("/requests/feed")
async def feed_requests(category: Optional[str] = None, before: Optional[str] = None,
                        limit: int = Query(20, ge=1, le=50), me: dict = Depends(onboarded)):
    query = {"status": "pendente", "target_pro_id": None, "$and": [vacancy_open_query()]}
    if category and category != "todos":
        query["category"] = category
    if before:
        stamp, ident = parse_cursor(before)
        query["$and"].append({"$or": [{"created_at": {"$lt": stamp}}, {"created_at": stamp, "id": {"$lt": ident}}]})
    rows = await db.requests.find(query, {"_id": 0}).sort([("created_at", -1), ("id", -1)]).to_list(limit + 1)
    more = len(rows) > limit
    rows = rows[:limit]
    return {"items": await enrich_requests(rows, me.get("lat"), me.get("lng"), viewer_id=me["user_id"]),
            "next_cursor": page_cursor(rows[-1]["created_at"], rows[-1]["id"]) if more else None}


@api.get("/requests/available")
async def available_requests(lat: Optional[float] = Query(None, ge=-90, le=90), lng: Optional[float] = Query(None, ge=-180, le=180), radius_km: float = Query(25, ge=0, le=20000),
                             category: Optional[str] = None, my_categories: bool = False, limit: int = Query(50, ge=1, le=100), offset: int = Query(0, ge=0, le=10000), me: dict = Depends(onboarded)):
    uid = me["user_id"]
    lat = lat if lat is not None else me.get("lat")
    lng = lng if lng is not None else me.get("lng")
    query = {"status": "pendente", "$and": [vacancy_open_query()], "client_id": {"$ne": uid}, "$or": [{"target_pro_id": None}, {"target_pro_id": uid}]}
    if my_categories:
        categories = [c for c in me.get("categories", []) if c in CATEGORIES]
        if not categories or (category and category != "todos" and category not in categories):
            return []
        query["category"] = {"$in": categories}
    if category and category != "todos":
        query["category"] = category
    pipeline = nearby_pipeline(query, lat, lng, radius_km, "distance", limit, offset, target_uid=uid)
    items = await db.requests.aggregate(pipeline, maxTimeMS=5000).to_list(limit)
    return await enrich_requests(items, lat, lng, viewer_id=uid)


@api.get("/requests/{rid}")
async def get_request(rid: str, me: dict = Depends(onboarded)):
    uid = me["user_id"]
    r = await db.requests.find_one({"id": rid}, {"_id": 0})
    visible = r and (uid in (r["client_id"], r.get("professional_id")) or any(a["professional_id"] == uid for a in r.get("applications", [])) or (
        r["status"] == "pendente" and r.get("target_pro_id") in (None, uid)))
    if not visible:
        raise HTTPException(404, "Pedido não encontrado")
    return (await enrich_requests([r], me.get("lat"), me.get("lng"), viewer_id=me["user_id"]))[0]


@api.post("/requests/{rid}/direct-accept")
async def accept_direct_invitation(rid: str, me: dict = Depends(onboarded)):
    await enforce_attendance(db, me["user_id"])
    uid = me["user_id"]
    query = {"id": rid, "direct_invitation": True, "status": "pendente", "target_pro_id": uid,
             "client_id": {"$ne": uid}}
    invite = await db.requests.find_one(query, {"_id": 0})
    if not invite:
        raise HTTPException(409, "Pedido direto indisponível.")
    gross = cents(invite["budget"])
    net = worker_offer(gross)
    stamp = now_iso()
    changes = {"status":"aceito", "professional_id":uid, "agreed_budget":gross / 100,
               "agreed_net_cents":net, "accepted_at":stamp, "updated_at":stamp}
    changes.update(attendance_acceptance(invite))
    if invite.get("wallet_reservation"):
        real_guard()
        try:
            result = await reserve_service(db, query, changes, gross, net, stamp)
        except HTTPException as error:
            if error.status_code == 409:
                raise HTTPException(409, "Não foi possível reservar o pagamento do contratante. Confira o pedido antes de tentar novamente.")
            raise
    else:
        result = await db.requests.find_one_and_update(query, {"$set":changes}, projection={"_id":0},
                                                      return_document=ReturnDocument.AFTER)
    if not result:
        raise HTTPException(409, "Pedido direto indisponível.")
    conv = await get_or_create_conversation(invite["client_id"], uid, rid)
    await add_message(conv, None, "O profissional aceitou o pedido direto.", system=True)
    return {"conversation_id":conv["id"], "request":(await enrich_requests([result],viewer_id=uid))[0]}


@api.post("/requests/{rid}/accept")
@api.post("/requests/{rid}/apply")
async def accept_request(rid: str, me: dict = Depends(onboarded)):
    await enforce_attendance(db, me["user_id"])
    uid = me["user_id"]
    application = {"professional_id": uid, "status": "pending", "applied_at": now_iso()}
    r = await db.requests.find_one_and_update(
        {"id": rid, "status": "pendente", "$and": [vacancy_open_query()], "client_id": {"$ne": uid},
         "$or": [{"target_pro_id": None}, {"target_pro_id": uid}],
         "direct_invitation": {"$ne": True}, "applications.professional_id": {"$ne": uid},
         "$expr": {"$lt": [{"$ifNull": ["$filled_slots", 0]}, {"$ifNull": ["$worker_count", 1]}]}},
        {"$push": {"applications": application}, "$set": {"updated_at": now_iso()}},
        projection={"_id": 0}, return_document=ReturnDocument.AFTER)
    if not r:
        raise HTTPException(409, "Você já se candidatou ou esta vaga não está disponível")
    conv = await get_or_create_conversation(r["client_id"], uid, rid)
    await add_message(conv, None, f"{me.get('name') or 'Um profissional'} se candidatou à vaga \"{r['title']}\". Aguardando aceite do contratante.", system=True)
    return {"request": (await enrich_requests([r], me.get("lat"), me.get("lng"), viewer_id=uid))[0], "conversation_id": conv["id"]}


class ApplicationDecision(BaseModel):
    status: Literal["approved", "declined"]


@api.post("/requests/{rid}/applications/{professional_id}")
async def decide_application(rid: str, professional_id: str, body: ApplicationDecision, me: dict = Depends(onboarded)):
    stamp = now_iso()
    changes = {"applications.$.status": body.status, "applications.$.responded_at": stamp, "updated_at": stamp}
    if body.status == "approved":
        await enforce_attendance(db, professional_id)
        await enforce_attendance(db, me["user_id"])
        current = await db.requests.find_one({"id": rid, "client_id": me["user_id"]}, {"_id": 0})
        if current:
            changes.update(attendance_acceptance(current))
        candidate = next((a for a in (current or {}).get("applications", []) if a["professional_id"] == professional_id), {})
        changes["agreed_budget"] = candidate.get("negotiated_budget", (current or {}).get("budget"))
        if current and current.get("pricing_version") and changes["agreed_budget"] is not None:
            changes["agreed_net_cents"] = candidate.get("quote_net_cents", worker_offer(cents(changes["agreed_budget"])))
        changes.update({"status": "aceito", "professional_id": professional_id, "accepted_at": stamp, "approved_by": me["user_id"]})
    selection_query = {"id": rid, "$and": [vacancy_open_query()], "client_id": me["user_id"], "status": "pendente",
                       "applications": {"$elemMatch": {"professional_id": professional_id, "status": "pending"}}}
    if body.status == "approved" and current:
        selection_query["updated_at"] = current.get("updated_at")
    if body.status == "approved" and current and current.get("staffing_version"):
        if current.get("wallet_reservation"):
            real_guard()
        r = await approve_commitment(db, selection_query, changes, cents(changes["agreed_budget"] or 0),
                                     changes.get("agreed_net_cents", 0), stamp)
    elif body.status == "approved" and current and current.get("wallet_reservation"):
        real_guard()
        r = await reserve_service(db, selection_query, changes, cents(changes["agreed_budget"] or 0),
                                  changes.get("agreed_net_cents", 0), stamp)
    else:
        r = await db.requests.find_one_and_update(selection_query, {"$set": changes}, projection={"_id": 0},
                                                  return_document=ReturnDocument.AFTER)
    if not r:
        raise HTTPException(409, "Candidatura indisponível ou ação não autorizada")
    conv = await get_or_create_conversation(r["client_id"], professional_id, rid)
    if body.status == "approved":
        date = r.get("service_date")
        time = r.get("service_time")
        if date and time:
            day = "-".join(reversed(date.split("-"))) if len(date.split("-")) == 3 else date
            scheduled = f"Início combinado: {day} às {time[:5]}."
        else:
            scheduled = "O contratante ainda vai propor a data e o horário do serviço. Confirme-os em Pedidos antes do check-in."
        policy = (
            " Tolerância de 15 minutos após o horário marcado. "
            "Após 1 hora sem check-in, será registrada uma falta e poderão ocorrer bloqueios "
            "de 24 horas na primeira falta e 30 dias a partir da segunda."
            if r.get("attendance_policy_version") else ""
        )
        if date and time:
            instruction = " Solicite ao contratante o código para fazer check-in ao chegar e check-out ao concluir."
        else:
            instruction = " A geração do código de check-in será liberada após sua confirmação do horário."
        text = (f"Sua candidatura para \"{r['title']}\" foi aprovada! "
                f"{scheduled}{instruction}{policy}")
        # The candidate receives the approval alert; the contractor has already acted.
        await add_message(conv, None, text, system=True, notify_only=professional_id,
                          notice_title="Candidatura aprovada")
    else:
        await add_message(conv, None, "O contratante recusou esta candidatura.", system=True)
    return (await enrich_requests([r], me.get("lat"), me.get("lng"), viewer_id=me["user_id"]))[0]


@api.post("/requests/{rid}/schedule")
async def propose_service_schedule(rid: str, body: ServiceScheduleIn, me: dict = Depends(onboarded)):
    """A contractor proposes a start time after hiring for an until-filled vacancy."""
    schedule = attendance_schedule(body.service_date, body.service_time, body.service_utc_offset_minutes)
    stamp = now_iso()
    proposal = {"service_date": body.service_date, "service_time": body.service_time,
                "service_utc_offset_minutes": body.service_utc_offset_minutes,
                "proposed_at": stamp}
    result = await db.requests.find_one_and_update(
        {"id": rid, "client_id": me["user_id"], "parent_request_id": {"$ne": None},
         "availability_mode": "until_filled", "status": "aceito",
         "professional_id": {"$ne": None}, "check_in_at": None,
         "service_start_at": None},
        {"$set": {"service_schedule_proposal": proposal, "updated_at": stamp}},
        projection={"_id": 0}, return_document=ReturnDocument.AFTER)
    if not result:
        raise HTTPException(409, "Este compromisso não permite novo agendamento.")
    conv = await get_or_create_conversation(result["client_id"], result["professional_id"], rid)
    day = "/".join(reversed(body.service_date.split("-")))
    await add_message(conv, None,
        f'Proposta de início para "{result["title"]}": {day} às {body.service_time}. '
        'Profissional, confirme o horário em Pedidos para liberar o check-in.',
        system=True, notify_only=result["professional_id"], notice_title="Confirme o horário do serviço")
    return (await enrich_requests([result], viewer_id=me["user_id"]))[0]


@api.post("/requests/{rid}/schedule/confirm")
async def confirm_service_schedule(rid: str, me: dict = Depends(onboarded)):
    """Only professional confirmation activates attendance and absence deadlines."""
    current = await db.requests.find_one(
        {"id": rid, "professional_id": me["user_id"], "status": "aceito",
         "parent_request_id": {"$ne": None}, "availability_mode": "until_filled",
         "service_start_at": None}, {"_id": 0})
    if not current or not current.get("service_schedule_proposal"):
        raise HTTPException(409, "Não há horário aguardando sua confirmação.")
    proposal = current["service_schedule_proposal"]
    schedule = attendance_schedule(proposal["service_date"], proposal["service_time"],
                                    proposal["service_utc_offset_minutes"])
    changes = {**schedule, "service_date": proposal["service_date"], "service_time": proposal["service_time"],
               "service_utc_offset_minutes": proposal["service_utc_offset_minutes"],
               "service_schedule_confirmed_at": now_iso(), "updated_at": now_iso()}
    changes.update(attendance_acceptance({**current, **schedule}))
    result = await db.requests.find_one_and_update(
        {"id": rid, "professional_id": me["user_id"], "status": "aceito",
         "service_start_at": None, "service_schedule_proposal.proposed_at": proposal["proposed_at"],
         "updated_at": current["updated_at"]},
        {"$set": changes, "$unset": {"service_schedule_proposal": ""}},
        projection={"_id": 0}, return_document=ReturnDocument.AFTER)
    if not result:
        raise HTTPException(409, "O horário foi alterado. Atualize seus pedidos.")
    conv = await get_or_create_conversation(result["client_id"], me["user_id"], rid)
    day = "/".join(reversed(result["service_date"].split("-")))
    await add_message(conv, None,
        f'Horário confirmado para "{result["title"]}": {day} às {result["service_time"]}. '
        'O check-in com código está liberado. A tolerância é de 15 minutos; '
        'após 1 hora sem check-in, poderá ser registrada falta.',
        system=True, notify_only=result["client_id"], notice_title="Horário confirmado")
    return (await enrich_requests([result], viewer_id=me["user_id"]))[0]


@api.post("/requests/{rid}/status")
async def change_status(rid: str, body: StatusIn, me: dict = Depends(onboarded)):
    uid = me["user_id"]
    if body.status in ("pendente", "cancelado"):
        selected = await db.requests.find_one({"id":rid, "$or":[{"client_id":uid},{"professional_id":uid}]}, {"_id":0})
        if selected and (selected.get("staffing_version") or selected.get("parent_request_id")):
            if (body.status == "pendente") != (selected.get("professional_id") == uid):
                raise HTTPException(403, "Ação não permitida para este participante.")
            result = await cancel_commitment(db, rid, uid, body.reason, now_iso())
            return (await enrich_requests([result], viewer_id=uid))[0]
    actor, allowed_from = TRANSITIONS[body.status]
    query = {"id": rid, "status": {"$in": allowed_from}}
    if actor == "pro":
        query["professional_id"] = uid
    elif actor == "client":
        query["client_id"] = uid
    else:
        query["$or"] = [{"client_id": uid}, {"professional_id": uid}]
    stamp = now_iso()
    update = {"status": body.status, "updated_at": stamp}
    before = await db.requests.find_one(query, {"_id": 0})
    if before and body.status not in ("pendente", "cancelado") and before.get("attendance_policy_version") and before["status"] == "aceito" and before.get("attendance_due_at", "z") <= stamp:
        await record_absence(db, rid)
        raise HTTPException(409, "O prazo de 1 hora sem check-in terminou. A falta foi registrada; atualize os pedidos.")
    if before and body.status == "em_andamento" and before.get("availability_mode") == "until_filled" and not before.get("service_schedule_confirmed_at"):
        raise HTTPException(409, "O profissional precisa confirmar o horário antes do check-in.")
    if before and body.status in ("em_andamento", "concluido"):
        phase = "inicio" if body.status == "em_andamento" else "fim"
        field = "attendance_code_" + phase
        if not body.code:
            raise HTTPException(422, "Informe o código de 4 dígitos fornecido pelo contratante.")
        # Atomic attempt count prevents parallel guesses. A successful state
        # transition remains protected by the status and updated_at CAS below.
        checked = await db.requests.find_one_and_update(
            {**query, field + ".digest": {"$exists": True},
             field + ".attempts": {"$lt": 5}},
            {"$inc": {field + ".attempts": 1}},
            projection={"_id": 0, field: 1},
            return_document=ReturnDocument.BEFORE)
        if not checked:
            raise HTTPException(429, "Código indisponível ou limite de tentativas atingido. Peça um novo código ao contratante.")
        entry_code = checked[field]
        supplied = hashlib.sha256((entry_code["salt"] + body.code).encode()).hexdigest()
        if not hmac.compare_digest(supplied, entry_code["digest"]):
            raise HTTPException(403, "Código incorreto. Confira com o contratante.")
    if before and body.status in ("pendente", "cancelado"):
        reason = body.reason.strip()
        if len(reason) < 5:
            raise HTTPException(422, "Informe o motivo com pelo menos 5 caracteres.")
        update["last_cancellation"] = {"by": uid, "reason": reason, "at": stamp,
                                       "previous_status": before["status"]}
    if body.status == "em_andamento":
        update.update({"check_in_at": stamp, "check_in_by": uid})
    if body.status == "concluido":
        update.update({"completed_at": stamp, "check_out_at": stamp, "check_out_by": uid})
        if before and before.get("check_in_at"):
            update["service_duration_seconds"] = max(0, int((datetime.fromisoformat(stamp) - datetime.fromisoformat(before["check_in_at"])).total_seconds()))
    if body.status == "pendente":
        update.update({"professional_id": None, "target_pro_id": None})
    if before and before.get("direct_invitation") and body.status == "pendente":
        update.update(status="cancelado", target_pro_id=uid)
    if before:
        query["status"] = before["status"]
        query["updated_at"] = before.get("updated_at")
    funded_checkout = before and before.get("service_fund", {}).get("status") == "reserved" and body.status == "concluido"
    if funded_checkout:
        r = await checkout_service(db, query, update, stamp)
    elif before and before.get("service_fund", {}).get("status") == "reserved" and body.status in ("pendente", "cancelado"):
        if before.get("check_in_at"):
            raise HTTPException(409, "O serviço já começou. Entre em contato com o suporte para cancelar.")
        r = await refund_service(db, query, update, stamp)
    else:
        r = await db.requests.find_one_and_update(query, {"$set": update}, projection={"_id": 0},
                                                  return_document=ReturnDocument.AFTER) if before else None
    if not r:
        if body.status == "concluido":
            finished = await db.requests.find_one({"id": rid, "professional_id": uid, "status": "concluido",
                "service_fund.status": "released"}, {"_id": 0})
            if finished:
                return (await enrich_requests([finished], me.get("lat"), me.get("lng"), viewer_id=uid))[0]
        exists = await db.requests.find_one({"id": rid, "$or": [{"client_id": uid}, {"professional_id": uid}]}, {"_id": 1})
        if not exists:
            raise HTTPException(404, "Pedido não encontrado")
        raise HTTPException(409, "Ação não permitida no status atual do pedido")
    if body.status == "concluido" and not funded_checkout:
        await db.users.update_one({"user_id": r["professional_id"]}, {"$inc": {"jobs_done": 1}})
    if body.status == "pendente":
        await notify_request(before, "O profissional desistiu do pedido.")
    elif body.status in ("em_andamento", "concluido"):
        event = "Início do serviço registrado" if body.status == "em_andamento" else "Fim do serviço registrado"
        await notify_request(r, f"{event}. Horário registrado: {stamp} (UTC). Consulte os detalhes no pedido.")
    else:
        await notify_request(r, f"Status do pedido atualizado: {STATUS_LABELS[body.status]}.")
    return (await enrich_requests([r], me.get("lat"), me.get("lng"), viewer_id=me["user_id"]))[0]


@api.post("/requests/{rid}/review")
async def review_request(rid: str, body: ReviewIn, me: dict = Depends(onboarded)):
    uid = me["user_id"]
    r = await db.requests.find_one({"id": rid, "$or": [{"client_id": uid}, {"professional_id": uid}]}, {"_id": 0})
    if not r:
        raise HTTPException(404, "Pedido não encontrado")
    if r["status"] != "concluido" or not r.get("check_out_at") or not r.get("professional_id") or r["professional_id"] == r["client_id"]:
        raise HTTPException(409, "Só é possível avaliar serviços concluídos com outra pessoa após o check-out")
    is_client = r["client_id"] == uid
    side = "client_reviewed" if is_client else "pro_reviewed"
    target = r["professional_id"] if is_client else r["client_id"]
    review = {"id": new_id(), "request_id": rid, "from_id": uid, "to_id": target, "rating": body.rating,
              "comment": body.comment.strip(), "category": r["category"], "created_at": now_iso()}
    async def save_review(session):
        res = await db.requests.update_one({"id": rid, "status": "concluido", side: False},
            {"$set": {side: True}}, session=session)
        if res.modified_count == 0:
            raise HTTPException(409, "Você já avaliou este serviço")
        await db.reviews.insert_one(dict(review), session=session)
        avg = await average_recent_rating(target, session=session)
        await db.users.update_one(
            {"user_id": target},
            {"$set": {"rating_avg": avg}, "$inc": {"rating_count": 1}},
            session=session,
        )
    async with await db.client.start_session() as session:
        await session.with_transaction(save_review)
    return review


@api.post("/requests/{rid}/attendance-code")
async def issue_attendance_code(rid: str, body: AttendanceCodeIn, me: dict = Depends(onboarded)):
    required_status = "aceito" if body.phase == "inicio" else "em_andamento"
    code = f"{secrets.randbelow(10000):04d}"
    salt = secrets.token_hex(16)
    field = "attendance_code_" + body.phase
    result = await db.requests.update_one(
        {"id": rid, "client_id": me["user_id"], "status": required_status,
         "professional_id": {"$ne": None},
         "$or": [{"availability_mode": {"$ne": "until_filled"}}, {"service_schedule_confirmed_at": {"$ne": None}}]},
        {"$set": {field: {"salt": salt, "digest": hashlib.sha256((salt + code).encode()).hexdigest(),
                           "attempts": 0}}})
    if not result.matched_count:
        raise HTTPException(409, "Somente o contratante pode gerar o código para esta etapa do serviço.")
    return {"code": code, "phase": body.phase}


@api.post("/requests/{rid}/check-in")
async def check_in_service(rid: str, body: AttendanceCodeSubmit, me: dict = Depends(onboarded)):
    return await change_status(rid, StatusIn(status="em_andamento", code=body.code), me)


@api.post("/requests/{rid}/check-out")
async def check_out_service(rid: str, body: AttendanceCodeSubmit, me: dict = Depends(onboarded)):
    return await change_status(rid, StatusIn(status="concluido", code=body.code), me)


@api.post("/requests/{rid}/confirm-completion")
async def confirm_service_completion(rid: str, me: dict = Depends(onboarded)):
    funded = await db.requests.find_one({"id": rid, "service_fund.status": {"$in": ["reserved","released"]},
        "$or": [{"client_id": me["user_id"]}, {"professional_id": me["user_id"]}]}, {"_id":1})
    if funded:
        result = await settle_service(db, rid, me["user_id"], now_iso(), confirm_completion)
    else:
        result = await confirm_completion(db.requests, rid, me["user_id"], now_iso())
    return (await enrich_requests([result], viewer_id=me["user_id"]))[0]


# ---------- conversations ----------
async def conv_summaries(convs: list, uid: str) -> list:
    um = await users_map(p for c in convs for p in c["participants"] if p != uid)
    rids = [c["request_id"] for c in convs if c.get("request_id")]
    rm = {}
    if rids:
        docs = await db.requests.find({"id": {"$in": rids}}, {"_id": 0, "id": 1, "title": 1, "category": 1,
                                                               "direct_invitation": 1, "target_pro_id": 1, "pricing_version": 1, "agreed_net_cents": 1, "agreed_budget": 1, "status": 1, "budget": 1, "client_id": 1, "professional_id": 1, "applications": 1, "expires_at": 1}).to_list(1000)
        for doc in docs:
            present_request(doc, uid)
            applications = doc.pop("applications", [])
            doc["my_application"] = next((a for a in applications if a["professional_id"] == uid), None)
        rm = {d["id"]: d for d in docs}
    out = []
    for c in convs:
        other = next((p for p in c["participants"] if p != uid), uid)
        out.append({"id": c["id"], "other": um.get(other) or {"user_id": other, "name": "Usuário"},
                    "last_message": c.get("last_message", ""), "last_at": c.get("last_at"),
                    "other_read_at": (c.get("read_at") or {}).get(other), "other_typing": bool(((c.get("typing_until") or {}).get(other) or "") > now_iso()),
                    "unread": (c.get("unread") or {}).get(uid, 0), "request": rm.get(c.get("request_id"))})
    return out


async def my_conversation(cid: str, uid: str) -> dict:
    conv = await db.conversations.find_one({"id": cid, "participants": uid}, {"_id": 0})
    if not conv:
        raise HTTPException(404, "Conversa não encontrada")
    return conv


@api.get("/conversations")
async def list_conversations(me: dict = Depends(onboarded), before: Optional[str] = None, limit: int = 50):
    query = {"participants": me["user_id"]}
    if before:
        stamp, ident = parse_cursor(before)
        query["$or"] = [{"last_at": {"$lt": stamp}}, {"last_at": stamp, "id": {"$lt": ident}}]
    convs = await db.conversations.find(query, {"_id": 0}).sort([("last_at", -1), ("id", -1)]).to_list(max(1, min(limit, 100)))
    return await conv_summaries(convs, me["user_id"])


@api.get("/conversations/unread-count")
async def unread_count(me: dict = Depends(onboarded)):
    uid = me["user_id"]
    totals = await db.conversations.aggregate([{"$match": {"participants": uid}},
        {"$group": {"_id": None, "count": {"$sum": {"$ifNull": [f"$unread.{uid}", 0]}}}}], maxTimeMS=5000).to_list(1)
    return {"count": totals[0]["count"] if totals else 0}


@api.post("/conversations")
async def start_conversation(body: ConversationIn, me: dict = Depends(onboarded)):
    if body.user_id == me["user_id"]:
        raise HTTPException(400, "Você não pode conversar consigo mesmo")
    if not await db.users.find_one({"user_id": body.user_id}, {"_id": 1}):
        raise HTTPException(404, "Usuário não encontrado")
    request_id = None
    if body.request_id:
        request = await db.requests.find_one({"id": body.request_id}, {"_id": 0})
        uid = me["user_id"]
        visible = request and (uid in (request["client_id"], request.get("professional_id")) or (
            request["status"] == "pendente" and request.get("target_pro_id") in (None, uid)))
        matching_pair = request and (body.user_id == request["client_id"] or (
            uid == request["client_id"] and body.user_id == request.get("professional_id")))
        if not visible or not matching_pair:
            raise HTTPException(404, "Pedido não encontrado para esta conversa")
        if vacancy_is_full(request) or request.get("status") != "pendente" or (request.get("expires_at") and request["expires_at"] <= now_iso()) or (request.get("service_start_at") and request["service_start_at"] <= now_iso()):
            # Existing chats are preserved for participants, including the hired professional.
            pair_key = "|".join(sorted([uid, body.user_id]))
            existing = await db.conversations.find_one({"pair_key": pair_key}, {"_id": 0, "id": 1})
            if existing:
                return {"id": existing["id"]}
            raise HTTPException(409, "Vaga encerrada ou preenchida. Novas conversas indisponíveis.")
        request_id = body.request_id
    conv = await get_or_create_conversation(me["user_id"], body.user_id, request_id)
    return {"id": conv["id"]}


@api.get("/conversations/{cid}")
async def get_conversation(cid: str, me: dict = Depends(onboarded)):
    return (await conv_summaries([await my_conversation(cid, me["user_id"])], me["user_id"]))[0]


@api.get("/conversations/{cid}/sync")
async def sync_conversation(cid: str, after: Optional[str] = None, mark_read: bool = True, me: dict = Depends(onboarded)):
    started = now_iso()
    watermark = (datetime.fromisoformat(started) - timedelta(seconds=5)).isoformat()
    uid = me["user_id"]
    conv = await my_conversation(cid, uid)
    more = False
    if after:
        stamp, ident = parse_cursor(after)
        pipeline = [
            {"$match": {"conversation_id": cid, "$or": [{"updated_at": {"$gte": stamp}}, {"created_at": {"$gte": stamp}}]}},
            {"$set": {"_changed": {"$ifNull": ["$updated_at", "$created_at"]}}},
            {"$match": {"$or": [{"_changed": {"$gt": stamp}}, {"_changed": stamp, "id": {"$gt": ident}}]}},
            {"$sort": {"_changed": 1, "id": 1}}, {"$limit": 101}, {"$project": {"_id": 0}}]
        messages = await db.messages.aggregate(pipeline, maxTimeMS=5000).to_list(101)
        more = len(messages) > 100
        messages = messages[:100]
        cursor = page_cursor(messages[-1]["_changed"], messages[-1]["id"]) if more else page_cursor(watermark, "")
        # Never move behind a message observed after this request started.
        if more and messages and messages[-1]["_changed"] >= started:
            cursor = page_cursor(messages[-1]["_changed"], messages[-1]["id"])
        for message in messages:
            message.pop("_changed", None)
    else:
        messages = await db.messages.find({"conversation_id": cid}, {"_id": 0}).sort([("created_at", -1), ("id", -1)]).to_list(50)
        messages.reverse()
        cursor = page_cursor(watermark, "")
    if mark_read and (conv.get("unread") or {}).get(uid, 0):
        # Clear only the snapshot that was actually observed, never a concurrent send.
        seen = max([conv.get("last_at") or started, *(m["created_at"] for m in messages)])
        if not more:
            await db.conversations.update_one({"id": cid, "last_at": conv.get("last_at")},
                {"$set": {f"unread.{uid}": 0}, "$max": {f"read_at.{uid}": seen}})
    summary = (await conv_summaries([conv], uid))[0]
    return {"conversation": summary, "messages": [present_message(m, uid) for m in messages], "cursor": cursor, "has_more": more,
            "history_cursor": page_cursor(messages[0]["created_at"], messages[0]["id"]) if messages and not after else None,
            "has_history": not after and len(messages) == 50}


@api.get("/conversations/{cid}/messages")
async def list_messages(cid: str, after: Optional[str] = None, mark_read: bool = True, before: Optional[str] = None, limit: int = 50, me: dict = Depends(onboarded)):
    limit = max(1, min(limit, 100))
    conv = await my_conversation(cid, me["user_id"])
    query = {"conversation_id": cid}
    if after:
        query["created_at"] = {"$gt": after}
    if before:
        stamp, ident = parse_cursor(before)
        query["$or"] = [{"created_at": {"$lt": stamp}}, {"created_at": stamp, "id": {"$lt": ident}}]
    msgs = await db.messages.find(query, {"_id": 0}).sort([("created_at", -1), ("id", -1)]).to_list(limit)
    msgs.reverse()
    if mark_read and not before and (conv.get("unread") or {}).get(me["user_id"], 0):
        # Do not clear a new message that arrived after the conversation snapshot.
        seen = msgs[-1]["created_at"] if msgs else now_iso()
        await db.conversations.update_one({"id": cid, "last_at": conv.get("last_at")},
            {"$set": {f"unread.{me['user_id']}": 0, f"read_at.{me['user_id']}": seen}})
    return [present_message(m, me["user_id"]) for m in msgs]


@api.post("/conversations/{cid}/messages")
async def send_message(cid: str, body: TextIn, me: dict = Depends(onboarded)):
    await my_conversation(cid, me["user_id"])
    raise HTTPException(426, "Atualize o app e ative a proteção para enviar mensagens criptografadas.")


async def save_encrypted_message(conv, me, envelope, audio_path=None):
    wire = envelope.model_dump()
    dedupe = {"conversation_id": conv["id"], "sender_id": me["user_id"], "client_id": envelope.header.client_id}
    existing = await db.messages.find_one(dedupe, {"_id": 0})
    if existing:
        if existing.get("e2ee") != wire:
            raise HTTPException(409, "Identificador já usado por outra mensagem")
        return existing
    try:
        is_audio = envelope.header.kind == "audio"
        return await add_message(conv, me["user_id"], "Áudio protegido" if is_audio else "Mensagem protegida",
            kind="encrypted_audio" if is_audio else "encrypted_text", e2ee=wire, client_id=envelope.header.client_id,
            **({"audio_path": audio_path} if audio_path else {}))
    except DuplicateKeyError:
        existing = await db.messages.find_one(dedupe, {"_id": 0})
        if not existing or existing.get("e2ee") != wire:
            raise HTTPException(409, "Identificador já usado por outra mensagem")
        return existing


@api.post("/conversations/{cid}/encrypted-messages")
async def send_encrypted_message(cid: str, body: Envelope, me: dict = Depends(onboarded)):
    conv = await my_conversation(cid, me["user_id"])
    await validate_envelope(db, conv, me["user_id"], body, "text")
    return await save_encrypted_message(conv, me, body)


@api.post("/conversations/{cid}/encrypted-audio")
async def send_encrypted_audio(cid: str, envelope: str = Form(..., max_length=20000), file: UploadFile = File(...), me: dict = Depends(onboarded)):
    await my_conversation(cid, me["user_id"])
    raise HTTPException(403, "Use mensagens de texto para manter os contatos dentro do Chama aê.")


class TypingIn(BaseModel):
    typing: bool


@api.post("/conversations/{cid}/typing")
async def update_typing(cid: str, body: TypingIn, me: dict = Depends(onboarded)):
    await my_conversation(cid, me["user_id"])
    expires = (datetime.now(timezone.utc) + timedelta(seconds=5)).isoformat() if body.typing else ""
    await db.conversations.update_one({"id": cid}, {"$set": {f"typing_until.{me['user_id']}": expires}})
    return {"ok": True}


@api.post("/conversations/{cid}/audio")
async def send_audio(cid: str, file: UploadFile = File(...), me: dict = Depends(onboarded)):
    await my_conversation(cid, me["user_id"])
    raise HTTPException(426, "Atualize o app para enviar áudio com proteção de ponta a ponta.")


@api.get("/conversations/{cid}/messages/{mid}/audio")
async def read_audio(cid: str, mid: str, me: dict = Depends(onboarded)):
    await my_conversation(cid, me["user_id"])
    msg = await db.messages.find_one({"id": mid, "conversation_id": cid, "kind": {"$in": ["audio", "encrypted_audio"]}}, {"_id": 0})
    if not msg:
        raise HTTPException(404, "Áudio não encontrado")
    data, content_type = await run_in_threadpool(get_object, msg["audio_path"])
    return Response(content=data, media_type=content_type, headers={"Cache-Control": "private, no-store"})


@api.post("/conversations/{cid}/proposals")
async def send_proposal(cid: str, body: ProposalIn, me: dict = Depends(onboarded)):
    await enforce_attendance(db, me["user_id"])
    conv = await my_conversation(cid, me["user_id"])
    if has_contact(body.description + " " + body.deadline):
        raise HTTPException(400, "Telefones e convites para WhatsApp são bloqueados.")
    if len(body.description.strip()) < 3:
        raise HTTPException(400, "Descreva o serviço da proposta")
    if conv.get("request_id"):
        request = await db.requests.find_one({"id": conv["request_id"], "status": "pendente", "$and": [vacancy_open_query()]}, {"_id": 0})
        if not request or request.get("direct_invitation") or request["client_id"] == me["user_id"] or request["client_id"] not in conv["participants"]:
            raise HTTPException(409, "A contraproposta deve ser enviada pelo trabalhador para uma vaga aberta")
    quote = {}
    if conv.get("request_id") and request.get("pricing_version"):
        quote["client_cents"] = client_quote(cents(body.amount))
    msg = await add_message(conv, me["user_id"], "Contraproposta de valor", kind="proposal",
                             request_id=conv.get("request_id"), proposal={"description": body.description.strip(), "amount": cents(body.amount) / 100,
                                       "deadline": body.deadline.strip(), "status": "pending", **quote})
    return present_message(msg, me["user_id"])


@api.patch("/conversations/{cid}/proposals/{mid}")
async def respond_proposal(cid: str, mid: str, body: ProposalStatusIn, me: dict = Depends(onboarded)):
    await my_conversation(cid, me["user_id"])
    async def respond(session):
        proposal_message = await db.messages.find_one({"id": mid, "conversation_id": cid, "kind": "proposal"}, {"_id": 0}, session=session)
        if proposal_message and proposal_message.get("request_id") and body.status == "accepted":
            if proposal_message.get("sender_id") == me["user_id"] or proposal_message["proposal"]["status"] != "pending":
                raise HTTPException(409, "Esta contraproposta não pode ser aceita por você")
            rid = proposal_message["request_id"]
            request = await db.requests.find_one({"id": rid, "client_id": me["user_id"], "status": "pendente", "$and": [vacancy_open_query()]}, {"_id": 0}, session=session)
            if not request:
                raise HTTPException(409, "Apenas o contratante pode aceitar um novo valor enquanto a vaga estiver aberta")
            applicant = proposal_message["sender_id"]
            await enforce_attendance(db, applicant)
            amount = proposal_message["proposal"]["amount"]
            net = cents(amount)
            priced = "client_cents" in proposal_message["proposal"]
            if priced:
                amount = proposal_message["proposal"]["client_cents"] / 100
            application = next((a for a in request.get("applications", []) if a["professional_id"] == applicant), None)
            query = {"id": rid, "client_id": me["user_id"], "status": "pendente", "$and": [vacancy_open_query()]}
            if application:
                query["applications"] = {"$elemMatch": {"professional_id": applicant, "status": "pending"}}
                change = {"$set": {"applications.$.negotiated_budget": amount, "updated_at": now_iso()}}
            else:
                query["applications.professional_id"] = {"$ne": applicant}
                change = {"$push": {"applications": {"professional_id": applicant, "status": "pending", "applied_at": now_iso(), "negotiated_budget": amount}}, "$set": {"updated_at": now_iso()}}
            if priced:
                if application:
                    change["$set"]["applications.$.quote_net_cents"] = net
                else:
                    change["$push"]["applications"]["quote_net_cents"] = net
            result = await db.requests.update_one(query, change, session=session)
            if result.matched_count == 0:
                raise HTTPException(409, "A vaga ou candidatura mudou. Atualize a conversa.")
        msg = await db.messages.find_one_and_update(
            {"id": mid, "conversation_id": cid, "kind": "proposal", "sender_id": {"$ne": me["user_id"]}, "proposal.status": "pending"},
            {"$set": {"proposal.status": body.status, "proposal.responded_at": now_iso(), "proposal.responded_by": me["user_id"], "updated_at": now_iso()}},
            projection={"_id": 0}, return_document=ReturnDocument.AFTER, session=session)
        if not msg:
            raise HTTPException(409, "Esta proposta já foi respondida ou não pode ser alterada por você")
        return msg
    async with await db.client.start_session() as session:
        msg = await session.with_transaction(respond)
    await send_notice(db, msg["sender_id"], "Resposta à contraproposta", "Sua contraproposta foi aceita." if body.status == "accepted" else "Sua contraproposta foi recusada.", f"/chat/{cid}")
    return present_message(msg, me["user_id"])


# Never let identity backups, messages or authenticated responses enter browser/CDN caches.
@app.middleware("http")
async def private_api_cache(request, call_next):
    response = await call_next(request)
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "private, no-store"
        response.headers["Vary"] = ", ".join(filter(None, [response.headers.get("Vary"), "Authorization", "Cookie"]))
        response.headers["X-Content-Type-Options"] = "nosniff"
    return response


app.include_router(registration_router(db, current_member))
app.include_router(jobs_router(db))
app.include_router(companies_router(db, onboarded))
app.include_router(wallet_router(db, onboarded))
app.include_router(api)
app.include_router(clerk_router)

app.add_middleware(
    CORSMiddleware,
    allow_credentials=True,
    allow_origins=[origin.strip() for origin in os.environ.get("CORS_ORIGINS", "").split(",") if origin.strip()],
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-Next-Cursor", "Retry-After"],
)


@app.on_event("startup")
async def startup():
    await job_indexes(db)
    await pix_indexes(db)
    await db.requests.create_index([("status", 1), ("target_pro_id", 1), ("created_at", -1), ("id", -1)])
    await db.requests.create_index([("status", 1), ("target_pro_id", 1), ("category", 1), ("created_at", -1), ("id", -1)])
    await db.companies.create_index("owner_id")
    await db.company_branches.create_index([("owner_id", 1), ("company_id", 1)])
    await db.company_daily.create_index([("owner_id", 1), ("company_id", 1), ("service_date", 1)])
    await db.e2ee_identities.create_index("user_id", unique=True)
    await db.users.create_index("user_id", unique=True)
    await db.posts.create_index("id", unique=True)
    await db.posts.create_index([("created_at", -1)])
    await db.requests.create_index("id", unique=True)
    await db.conversations.create_index("pair_key", unique=True)
    await db.conversations.create_index("id", unique=True)
    await db.messages.create_index([("conversation_id", 1), ("created_at", 1)])
    await db.messages.create_index([("conversation_id", 1), ("sender_id", 1), ("client_id", 1)], unique=True,
                                   partialFilterExpression={"client_id": {"$type": "string"}})
    await db.requests.create_index("applications.professional_id")
    await db.requests.create_index([("parent_request_id", 1), ("status", 1)])
    await db.requests.create_index([("professional_id", 1), ("status", 1), ("attendance_due_at", 1)])
    await db.notifications.create_index([("user_id", 1), ("created_at", -1)])
    await db.push_subscriptions.create_index("endpoint", unique=True)
    await db.push_subscriptions.create_index("user_id")
    await db.comments.create_index([("post_id", 1), ("created_at", 1)])
    await db.reviews.create_index("to_id")
    await db.files.create_index("storage_path")
    await db.rate_limits.create_index("expires_at", expireAfterSeconds=0)
    await db.users.create_index([("role", 1), ("lat", 1), ("lng", 1)])
    await db.users.create_index([("last_seen", -1)])
    await db.users.create_index([("role", 1), ("categories", 1), ("lat", 1)])
    await db.requests.create_index([("status", 1), ("lat", 1), ("lng", 1)])
    await db.requests.create_index([("client_id", 1), ("created_at", -1)])
    await db.requests.create_index([("professional_id", 1), ("created_at", -1)])
    await db.conversations.create_index([("participants", 1), ("last_at", -1), ("id", -1)])
    await db.messages.create_index([("conversation_id", 1), ("created_at", -1), ("id", -1)])
    await db.messages.create_index([("conversation_id", 1), ("updated_at", 1), ("id", 1)])
    await db.posts.create_index([("user_id", 1), ("kind", 1), ("created_at", -1)])
    await db.posts.create_index([("category", 1), ("created_at", -1)])
    if os.environ.get("SEED_DEMO", "false").lower() == "true":
        await seed_demo(db)
    try:
        await run_in_threadpool(init_storage)
        logger.info("Storage initialized")
    except Exception as e:
        logger.error(f"Storage init failed: {e}")


@app.on_event("shutdown")
async def shutdown_db_client():
    client.close()
