"""LifeOS local and single-volume web runtime."""
import asyncio, base64, io, json, logging, os, re, shutil, sqlite3, uuid
from database import (DatabaseUnavailable, begin, postgres, postgres_connection,
                      postgres_scope, postgres_lease, workspace_schema)
from collections import OrderedDict
from hashlib import sha256
from contextlib import asynccontextmanager, contextmanager, nullcontext
from tempfile import TemporaryFile
from deployment import Deployment, configure_logging, scheduler_lease
from pathlib import Path
from threading import BoundedSemaphore, Lock
from time import monotonic
from urllib.parse import urlencode
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import Response, JSONResponse
from fastapi.staticfiles import StaticFiles
from PIL import Image, ImageOps
from reminder_scheduler import Notifications, ensure_tables, validate_offsets, validate_preferences
from notification_push import WebPush
from lifegraph_security import AccessError, Security, SESSION_COOKIE, SESSION_SECONDS, current_session, current_workspace
import privacy_vault as vault
from workspace_store import ensure_workspace_schema
from search_index import ensure_index, search as search_saved, sync_index, wipe_index

deployment = Deployment()
ROOT = Path(__file__).resolve().parent
DATA = Path(os.environ.get("LIFEGRAPH_DATA", ROOT / "data"))
DATA.mkdir(parents=True, exist_ok=True)
DB = DATA / "lifegraph.sqlite3"
security = Security(DATA, required=deployment.production or os.environ.get("LIFEGRAPH_REQUIRE_ACCOUNT") == "1",
                    database_url=deployment.database_url)
MAX_FILE = deployment.upload_mib * 1024 * 1024
MAX_PDF_FILES = 10
Image.MAX_IMAGE_PIXELS = 30_000_000
log = logging.getLogger("lifegraph.notifications")


def across_workspaces(operation):
    workspaces=security.workspaces()
    count=0
    for workspace_key in workspaces:
        marker = current_workspace.set(workspace_key)
        try:
            operation()
            count+=1
        except Exception:
            log.error("event=workspace_notification_failure")
        finally:
            current_workspace.reset(marker)
    return not workspaces or count>0


@asynccontextmanager
async def lifespan(application):
    stopped = asyncio.Event()

    async def periodic(operation, *, scheduler=False):
        while not stopped.is_set():
            try:
                if scheduler:
                    prune_extractions()
                def run_pass():
                    if deployment.database_url:
                        worker = "scheduler" if scheduler else "push"
                        with postgres_lease(deployment.database_url, worker) as acquired:
                            return not acquired or across_workspaces(operation)
                    return across_workspaces(operation)
                available=await asyncio.to_thread(run_pass)
                if scheduler:
                    application.state.scheduler_running = available
            except Exception:
                if scheduler:
                    application.state.scheduler_running = False
                log.error("event=notification_worker_failure")
            try:
                await asyncio.wait_for(stopped.wait(), timeout=15)
            except TimeoutError:
                pass

    configure_logging(deployment.log_level)
    if deployment.database_url:
        # Fail startup on a rejected connection or missing schema permissions.
        with security.db(), conn():
            pass
    lease = deployment.production and deployment.scheduler and not deployment.database_url
    with scheduler_lease(DATA) if lease else nullcontext(deployment.scheduler) as leader:
        workers = []
        application.state.scheduler_running = False
        if leader:
            workers.append(asyncio.create_task(periodic(notifications.tick, scheduler=True)))
            if push.public_key:
                workers.append(asyncio.create_task(periodic(push.pump)))
        log.info("event=startup scheduler_owner=%s production=%s", leader, deployment.production)
        try:
            yield
        finally:
            stopped.set()
            await asyncio.gather(*workers)
            await asyncio.to_thread(notifications.calendar.close)
            log.info("event=shutdown")


app = FastAPI(title="LifeOS local API", docs_url=None, redoc_url=None, lifespan=lifespan)

@contextmanager
def conn():
    workspace = current_workspace.get()
    if deployment.database_url:
        with postgres_connection(deployment.database_url) as raw, postgres_scope(raw, workspace_schema(workspace)) as db:
            ensure_workspace_schema(db)
            yield db
        return
    db = sqlite3.connect(security.workspace_file(workspace, DB))
    try:
        with db:
            db.execute("PRAGMA secure_delete=ON")
            ensure_workspace_schema(db)
            yield db
    finally:
        db.close()

def request_limit(path):
    return (140 if path in ("/api/pdf", "/api/pdf-studio/export") else 16) * 1024 * 1024


async def json_object(request):
    limit = request_limit(request.url.path)
    raw = bytearray()
    try:
        async for chunk in request.stream():
            if len(raw) + len(chunk) > limit:
                raise HTTPException(413, "Request is too large")
            raw.extend(chunk)
        data = json.loads(raw)
        if isinstance(data, dict):
            return data
    except (ValueError, UnicodeError):
        pass
    raise HTTPException(400, "Expected a JSON object")

def attachment_ids(state):
    ids = set()
    for capture in state.get("captures", []):
        pages = capture.get("pages", [])
        files = [capture.get("attachment")]
        if isinstance(pages, list):
            for page in pages:
                if isinstance(page, dict):
                    files.extend((page.get("original"), page.get("enhanced")))
        ids.update(item["id"] for item in files if isinstance(item, dict) and isinstance(item.get("id"), str))
    return ids


def workspace_revision(db):
    row = db.execute("SELECT revision FROM workspace_revision WHERE id=1").fetchone()
    return row[0] if row else 0


notifications = Notifications(conn)
push = WebPush(notifications)

@app.middleware("http")
async def local_security(request: Request, call_next):
    host = request.headers.get("host", "")
    if deployment.production:
        allowed = host.lower() in deployment.hosts
        expected_origin = "https://" + host.lower()
        valid_origin = expected_origin in deployment.origins
    else:
        allowed = re.fullmatch(r"(?:127\.0\.0\.1|localhost|\[::1\]|testserver)(?::[0-9]{1,5})?", host)
        expected_origin = request.url.scheme + "://" + host
        valid_origin = True
    if not allowed:
        return JSONResponse({"detail":"Host is not allowed"}, status_code=403)
    origin = request.headers.get("origin")
    if origin and (origin != expected_origin or not valid_origin):
        return JSONResponse({"detail":"Cross-origin requests are not allowed"}, status_code=403)
    if request.method not in ("GET", "HEAD", "OPTIONS") and request.headers.get("sec-fetch-site") in ("cross-site", "same-site"):
        return JSONResponse({"detail":"Use the LifeOS origin for this operation"}, status_code=403)
    size = request.headers.get("content-length")
    if size:
        if not size.isascii() or not size.isdecimal() or len(size) > 12:
            return JSONResponse({"detail":"Invalid Content-Length"}, status_code=400)
        if int(size) > request_limit(request.url.path):
            return JSONResponse({"detail":"Request is too large"}, status_code=413)
    path = request.url.path
    user = None
    protected_api = path.startswith("/api/") and path not in ("/api/health", "/api/ready", "/api/account", "/api/account/register", "/api/account/login")
    if deployment.production and path == "/api/account/register" and request.method == "POST":
        return JSONResponse({"detail":"Account registration is managed by the operator"}, status_code=403)
    try:
        if protected_api or path == "/api/account":
            passive=path in ("/api/account","/api/notifications","/api/notifications/claim","/api/notifications/push/status")
            user = await asyncio.to_thread(security.session, request.cookies.get(SESSION_COOKIE), not passive)
        if protected_api and not user and await asyncio.to_thread(security.enabled):
            return JSONResponse({"detail":"Sign in to access your workspace."}, status_code=401, headers={"Cache-Control":"no-store"})
    except (DatabaseUnavailable, sqlite3.Error) as error:
        return await storage_error(request, error)
    scope = user.user_id if user else "local"
    bound_scope = request.headers.get("x-lifegraph-workspace")
    if protected_api and bound_scope is not None and bound_scope != scope:
        return JSONResponse({"detail":"The active account changed. Reload before continuing."}, status_code=409,
                            headers={"Cache-Control":"no-store"})
    session_marker = current_session.set(user)
    workspace_marker = current_workspace.set(user.workspace if user else "")
    try:
        response = await call_next(request)
    finally:
        current_session.reset(session_marker)
        current_workspace.reset(workspace_marker)
    response.headers["X-Content-Type-Options"] = "nosniff"
    if deployment.production:
        response.headers["Strict-Transport-Security"] = "max-age=31536000"
    response.headers["Referrer-Policy"] = "no-referrer"
    frame = "'self'" if path.startswith("/api/files/") else "'none'"
    response.headers["Content-Security-Policy"] = ("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
        "img-src 'self' data: blob:; media-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; "
        "frame-src 'self' blob:; frame-ancestors " + frame)
    if path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response


@app.exception_handler(DatabaseUnavailable)
@app.exception_handler(sqlite3.Error)
async def storage_error(request, error):
    log.error("event=database_request_failure")
    return JSONResponse({"detail": "The workspace database is unavailable"}, status_code=503)


@app.exception_handler(AccessError)
async def access_error(request, error):
    return JSONResponse({"detail": str(error)}, status_code=error.status)


def signed_in(request, token):
    result = JSONResponse({"ok": True})
    result.set_cookie(SESSION_COOKIE, token, max_age=SESSION_SECONDS, httponly=True,
                      samesite="strict", secure=deployment.production or request.url.scheme == "https", path="/")
    return result


@app.get("/api/account")
async def account_status():
    user = current_session.get()
    return {"required": await asyncio.to_thread(security.enabled), "username":user.username if user else None,
            "verifiedUntil": user.verified_until if user else 0, "vaultConfigured": vault.configured(),
            "registrationAllowed": not deployment.production,
            "idleMinutes":await asyncio.to_thread(security.idle_minutes,user)}


@app.post("/api/account/register")
async def register_account(request: Request):
    body = await json_object(request)
    token = await asyncio.to_thread(security.register, body.get("username"), body.get("password"))
    return signed_in(request, token)


@app.post("/api/account/login")
async def login_account(request: Request):
    body = await json_object(request)
    token = await asyncio.to_thread(security.login, body.get("username"), body.get("password"), request.client.host)
    return signed_in(request, token)


@app.post("/api/account/logout")
async def logout_account():
    await asyncio.to_thread(security.revoke, current_session.get())
    result = JSONResponse({"ok": True})
    result.delete_cookie(SESSION_COOKIE, secure=deployment.production, httponly=True, samesite="strict")
    return result


@app.post("/api/account/verify")
async def verify_account(request: Request):
    body = await json_object(request)
    verified = await asyncio.to_thread(security.verify, current_session.get(), body.get("password"), request.client.host)
    return {"verifiedUntil": verified}


@app.post("/api/account/lock-vault")
async def lock_vault():
    await asyncio.to_thread(security.lock_vault, current_session.get())
    return {"ok": True}


@app.post("/api/account/activity")
def account_activity():
    return {"ok":bool(current_session.get())}


@app.patch("/api/account/preferences")
async def account_preferences(request: Request):
    body=await json_object(request)
    await asyncio.to_thread(security.set_idle_minutes,current_session.get(),body.get("idleMinutes"))
    return {"ok":True}


def write_workspace(db, state, revision=None):
    payload = json.dumps(state,ensure_ascii=False,allow_nan=False)
    if len(payload.encode("utf-8")) > 3_000_000:
        raise HTTPException(413, "State exceeds size limit")
    db.execute("INSERT INTO app_state VALUES(1,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload", (payload,))
    revision = (workspace_revision(db) if revision is None else revision) + 1
    db.execute("INSERT INTO workspace_revision VALUES(1,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision", (revision,))
    sync_index(db,state,revision)
    return revision


@app.post("/api/payments/{payment_id}/handoff")
async def prepare_payment_handoff(payment_id: str, request: Request):
    reviewed = await json_object(request)
    fields = ("payee", "vpa", "amount", "title", "reference", "due", "dueTime")
    if reviewed.get("confirmed") is not True or type(reviewed.get("amount")) is not int or any(field not in reviewed for field in fields):
        raise HTTPException(400, "Confirm the reviewed recipient and amount.")
    with conn() as db:
        begin(db, write=True)
        stored = db.execute("SELECT payload FROM app_state WHERE id=1").fetchone()
        state = json.loads(stored[0]) if stored else {}
        draft = next((item for item in state.get("payments", []) if item.get("id") == payment_id), None)
        if draft is None:
            raise HTTPException(404, "Payment draft is unavailable.")
        if draft.get("status") != "scheduled" or any(draft.get(field) != reviewed[field] for field in fields):
            raise HTTPException(409, "The draft changed or was already handed off. Review its status.")
        amount, destination, recipient = draft["amount"], draft.get("vpa"), draft.get("payee")
        if (type(amount) is not int or not 0 < amount <= 1_000_000_000 or not isinstance(destination, str)
                or not re.fullmatch(r"[a-zA-Z0-9._-]{1,100}@[a-zA-Z0-9.-]{2,50}", destination)
                or not isinstance(recipient, str) or not recipient.strip()):
            raise HTTPException(400, "The reviewed payment details are invalid.")
        params = {"pa": destination, "pn": recipient, "am": f"{amount // 100}.{amount % 100:02d}",
                  "cu": "INR", "tn": draft.get("title") or ""}
        if draft.get("reference"):
            params["tr"] = draft["reference"]
        draft["status"] = "unverified"
        write_workspace(db, state)
    return {"uri": "upi://pay?" + urlencode(params)}


def clear_workspace(db):
    ensure_tables(db)
    for table in ("push_deliveries","push_subscriptions","notifications","protected_files","protected_captures","attachments","app_state"):
        db.execute("DELETE FROM " + table)
    wipe_index(db)


@app.post("/api/account/delete")
async def delete_account(request: Request):
    body = await json_object(request)
    user = current_session.get()
    if body.get("confirmation") != "DELETE":
        raise AccessError("Type DELETE to confirm account deletion.")
    await asyncio.to_thread(security.verify, user, body.get("password"), request.client.host)
    with conn() as db:
        ensure_tables(db)
        begin(db, write=True)
        clear_workspace(db)
    invalidate_extractions()
    await asyncio.to_thread(security.delete, user)
    result = JSONResponse({"ok":True})
    result.delete_cookie(SESSION_COOKIE)
    return result


@app.get("/api/vault/{capture_id}")
def read_protected_capture(capture_id: str):
    vault.require_verification(current_session.get(), security.clock())
    with conn() as db:
        return vault.unlock_document(db, capture_id)


@app.post("/api/vault/{capture_id}/{operation}")
def change_protected_capture(capture_id: str, operation: str):
    user = current_session.get()
    vault.require_verification(user, security.clock())
    if operation not in ("protect","unprotect"):
        raise HTTPException(404,"Unknown vault operation")
    with conn() as db:
        begin(db, write=True)
        stored = db.execute("SELECT payload FROM app_state WHERE id=1").fetchone()
        state = json.loads(stored[0]) if stored else {"captures":[]}
        capture = next((item for item in state["captures"] if item.get("id")==capture_id), None)
        if not capture:
            raise HTTPException(404,"Capture unavailable")
        if operation == "protect" and not capture.get("protected"):
            changed = vault.protect(db,state,capture)
        elif operation == "unprotect" and capture.get("protected"):
            changed = vault.unprotect(db,capture_id,user,security.clock())
        else:
            return {"ok":True}
        state["captures"] = [changed if item.get("id")==capture_id else item for item in state["captures"]]
        if operation == "protect":
            wipe_index(db)
        write_workspace(db,state)
    invalidate_extractions()
    return {"ok":True}


@app.delete("/api/captures/{capture_id}")
def delete_capture_and_actions(capture_id: str, cascade: bool = False):
    with conn() as db:
        ensure_tables(db)
        begin(db, write=True)
        stored = db.execute("SELECT payload FROM app_state WHERE id=1").fetchone()
        data = json.loads(stored[0]) if stored else {"captures":[]}
        capture = next((item for item in data["captures"] if item.get("id")==capture_id), None)
        if not capture:
            raise HTTPException(404,"Capture unavailable")
        if capture.get("protected"):
            vault.require_verification(current_session.get(),security.clock())
        data["captures"].remove(capture)
        removed = [("captures",capture_id)]
        for group in ("tasks","obligations","payments","transactions","events"):
            if cascade:
                removed.extend((group,item["id"]) for item in data[group] if item.get("source")==capture_id)
                data[group] = [item for item in data[group] if item.get("source")!=capture_id]
            for item in data[group]:
                for key in ("source","completionSource"):
                    if item.get(key)==capture_id:
                        item.pop(key)
        task_ids = {item.get("id") for item in data["tasks"]}
        for item in data["tasks"]:
            if "dependsOn" in item:
                item["dependsOn"] = [task for task in item["dependsOn"] if task in task_ids]
        for lecture in data.get("entities", []):
            if isinstance(lecture.get("materials"),list):
                lecture["materials"] = [item for item in lecture["materials"] if item!=capture_id]
        normalize_relationships(data)
        removed_keys = {"/".join((group,item)) for group,item in removed}
        if isinstance(data.get("contextDecisions"), dict):
            data["contextDecisions"] = {key:item for key,item in data["contextDecisions"].items()
                if isinstance(item,dict) and item.get("from") not in removed_keys and item.get("to") not in removed_keys}
        db.executemany("DELETE FROM push_deliveries WHERE notification_id IN "
                       "(SELECT id FROM notifications WHERE kind=? AND record_id=?)", removed)
        db.executemany("DELETE FROM notifications WHERE kind=? AND record_id=?", removed)
        # Retain occurrences for surviving responsibilities so they cannot be delivered twice.
        db.execute("UPDATE notifications SET source='' WHERE source=?", (capture_id,))
        db.execute("DELETE FROM protected_files WHERE capture_id=?", (capture_id,))
        db.execute("DELETE FROM protected_captures WHERE id=?", (capture_id,))
        db.executemany("DELETE FROM attachments WHERE id=?", ((item,) for item in vault.attachment_ids_for(capture)-attachment_ids(data)))
        wipe_index(db)
        write_workspace(db,data)
    invalidate_extractions()
    return {"ok":True}


def workspace_search(query, filters):
    with conn() as db:
        ensure_index(db)
        begin(db)
        indexed=db.execute("SELECT revision FROM search_revision WHERE id=1").fetchone()
        if indexed and indexed[0]==workspace_revision(db):
            return search_saved(db,query,filters)
    with conn() as db:
        begin(db, write=True)
        raw = db.execute("SELECT payload FROM app_state WHERE id=1").fetchone()
        state = json.loads(raw[0]) if raw else {}
        sync_index(db,state,workspace_revision(db))
        return search_saved(db,query,filters)


@app.post("/api/search")
async def search_workspace(request: Request):
    body = await json_object(request)
    query,filters=body.get("query",""),body.get("filters",{})
    if not isinstance(query,str) or len(query)>240 or not isinstance(filters,dict) or len(filters)>12 or any(
        not isinstance(value,str) or len(value)>160 for value in filters.values()
    ):
        raise HTTPException(400,"Invalid search query or filters")
    return {"results":await asyncio.to_thread(workspace_search,query,filters)}

def get_file(item):
    try:
        raw = base64.b64decode(item["data"], validate=True)
        name = Path(str(item.get("name","capture"))).name[:120]
    except Exception:
        raise HTTPException(400,"Invalid file")
    if not raw or len(raw)>MAX_FILE: raise HTTPException(413, f"Maximum file size is {deployment.upload_mib} MB")
    if raw.startswith(b"%PDF-"):
        import pymupdf
        try:
            with pymupdf.open(stream=raw, filetype="pdf") as doc:
                if not doc.is_pdf or doc.needs_pass or not len(doc):
                    raise ValueError()
        except Exception:
            raise HTTPException(400, "PDF could not be read (possibly encrypted or damaged)")
        return raw, name, "application/pdf"
    try:
        image = Image.open(io.BytesIO(raw))
        if image.format not in ("PNG","JPEG","WEBP"): raise ValueError()
        if image.width * image.height > 30_000_000: raise ValueError()
        image.verify()
        with Image.open(io.BytesIO(raw)) as decoded:
            decoded.load()
        return raw, name, {"PNG":"image/png","JPEG":"image/jpeg","WEBP":"image/webp"}[image.format]
    except Exception:
        if name.lower().endswith(".txt"):
            try: raw.decode("utf-8"); return raw,name,"text/plain"
            except UnicodeDecodeError: pass
        raise HTTPException(400,"Supported files: PNG, JPG, WEBP, PDF, UTF-8 TXT")

def extract_text(raw, mime):
    if mime == "text/plain":
        return raw.decode("utf-8")[:40000], [], [], []
    from recognition_ocr import recognize_image
    if mime != "application/pdf":
        return (*recognize_image(raw), [])
    import pymupdf
    warnings, regions, pages = [], [], []
    remaining_chars, scan_budget = 40000, 3
    skipped_scans = []
    try:
        with pymupdf.open(stream=raw, filetype="pdf") as doc:
            for index in range(min(len(doc), 20)):
                page = doc[index]
                number = index + 1
                text = page.get_text(sort=True).strip()
                lines = []
                ink_text = sum(char.isalnum() for char in text)
                image_based = ink_text < 32 and any(
                    ink_text == 0 or (pymupdf.Rect(image["bbox"]) & page.rect).get_area() >= page.rect.get_area() * .50
                    for image in page.get_image_info()
                )
                if image_based:
                    if scan_budget == 0:
                        skipped_scans.append(number)
                        continue
                    scan_budget -= 1
                    scale = min(2, 2400 / max(1, page.rect.width, page.rect.height))
                    read, notes, lines = recognize_image(page.get_pixmap(matrix=pymupdf.Matrix(scale, scale)).tobytes("png"))
                    text = read or text
                    warnings.extend(f"Page {number}: {note}" for note in notes)
                elif text:
                    lines = [{"text": line[:350]} for line in text.splitlines()[:30]]
                if text:
                    if len(text) > remaining_chars:
                        warnings.append("Extracted text reached the 40,000 character limit.")
                    text = text[:remaining_chars]
                    remaining_chars = max(0, remaining_chars-len(text)-2)
                    if text:
                        pages.append({"page": number, "text": text})
                    regions.extend({**line, "page": number} for line in lines[:40])
                if not remaining_chars:
                    break
            if len(doc) > 20:
                warnings.append("Only the first 20 PDF pages were read.")
        if skipped_scans:
            warnings.append("Local OCR is limited to three scanned pages per import. Skipped pages: "
                            + ", ".join(map(str, skipped_scans)) + ".")
    except (RuntimeError, ValueError, OSError) as error:
        raise HTTPException(400, "PDF could not be read (possibly encrypted or damaged)") from error
    return "\n\n".join(page["text"] for page in pages), list(dict.fromkeys(warnings)), regions[:300], pages


def qr_decode(raw):
    # Optional OpenCV support, no network or external service.
    try:
        import cv2, numpy as np
        im=cv2.imdecode(np.frombuffer(raw,np.uint8),cv2.IMREAD_COLOR)
        code,_,_=cv2.QRCodeDetector().detectAndDecode(im)
        return code or ""
    except Exception: return ""

@app.get("/api/ready")
def ready():
    database = storage = False
    try:
        with security.db() as db:
            db.execute("SELECT 1").fetchone()
        with conn() as db:
            db.execute("SELECT 1").fetchone()
        database = True
        with TemporaryFile(dir=DATA):
            storage = True
    except (OSError, sqlite3.Error, DatabaseUnavailable):
        log.error("event=readiness_storage_or_database_failure")
    try:
        from recognition_ocr import requested_languages
        binary = shutil.which("tesseract")
        requested, available = requested_languages(binary) if binary else ([], [])
        ocr = bool(requested) and set(requested) <= set(available)
    except (OSError, ValueError):
        ocr = False
    scheduler = getattr(app.state, "scheduler_running", False)
    ok = database and storage and (ocr or not deployment.require_ocr) and (scheduler or not deployment.scheduler)
    return JSONResponse({"ok": ok, "database": database, "storage": storage, "ocr": ocr, "scheduler": scheduler},
                        status_code=200 if ok else 503)


@app.get("/api/health")
def health():
    try: import cv2; qr=True
    except ImportError: qr=False
    return {"ok":True,"ocr":bool(shutil.which("tesseract")),"qr":qr,"storage":"PostgreSQL" if deployment.database_url else "SQLite",
            "scheduler":getattr(app.state, "scheduler_running", False)}


@app.get("/api/storage")
def storage_usage():
    with conn() as db:
        rows = db.execute("""
            SELECT CASE WHEN p.id IS NOT NULL THEN 'protected' ELSE a.mime END AS type,
                   count(*), sum(length(a.payload))
            FROM attachments a LEFT JOIN protected_files p ON p.id = a.id
            GROUP BY type ORDER BY type
        """).fetchall()
        categories = db.execute("""
            SELECT CASE
                WHEN p.id IS NOT NULL THEN 'protected'
                WHEN a.mime='application/pdf' AND o.origin='generated' THEN 'generated_pdf'
                WHEN a.mime='application/pdf' AND o.origin='imported' THEN 'imported_pdf'
                WHEN a.mime='application/pdf' THEN 'legacy_pdf'
                WHEN a.mime LIKE 'image/%' AND o.origin='screenshot' THEN 'screenshot'
                WHEN a.mime LIKE 'image/%' AND o.origin='enhanced' THEN 'enhanced_image'
                WHEN a.mime LIKE 'image/%' AND o.origin='imported' THEN 'original_image'
                WHEN a.mime LIKE 'image/%' THEN 'legacy_image'
                ELSE 'other' END AS category, count(*), sum(length(a.payload))
            FROM attachments a LEFT JOIN attachment_origins o ON o.id=a.id
            LEFT JOIN protected_files p ON p.id=a.id
            GROUP BY category ORDER BY category
        """).fetchall()
        if postgres(db):
            row = db.execute("SELECT payload FROM app_state WHERE id=1").fetchone()
            document_count = (len(json.loads(row[0]).get("captures", [])) if row else 0,)
            database_bytes = db.execute("""
                SELECT coalesce(sum(pg_total_relation_size(oid)), 0)::bigint
                FROM pg_class WHERE relnamespace = current_schema()::regnamespace AND relkind='r'
            """).fetchone()[0]
        else:
            document_count = db.execute("""
                SELECT coalesce(json_array_length(payload, '$.captures'), 0)
                FROM app_state WHERE id=1
            """).fetchone()
            database_bytes = db.execute("PRAGMA page_count").fetchone()[0] * db.execute("PRAGMA page_size").fetchone()[0]
    prune_extractions()
    workspace = current_workspace.get()
    with _extraction_lock:
        cache_entries = [result for key, (_, result) in _extraction_cache.items() if key[0] == workspace]
        thumbnail_bytes = sum(len(result) for key, (_, result) in _thumbnail_cache.items() if key[0] == workspace)
    return {
        "attachments": [{"type": mime, "count": count, "bytes": size} for mime, count, size in rows],
        "categories": [{"type": kind, "count": count, "bytes": size} for kind, count, size in categories],
        "documentCount": document_count[0] if document_count else 0,
        "attachmentBytes": sum(size for _, _, size in rows),
        "databaseBytes": database_bytes,
        "thumbnailBytes": thumbnail_bytes,
        "extractionCacheEntries": len(cache_entries),
        "extractionCacheBytes": sum(len(json.dumps(item, ensure_ascii=False).encode("utf-8")) for item in cache_entries),
    }


@app.post("/api/storage/clear-processing-cache")
async def clear_processing_cache(request: Request):
    if (await json_object(request)).get("confirmed") is not True:
        raise HTTPException(400, "Confirm clearing the temporary processing cache")
    invalidate_extractions()
    return {"ok": True}


@app.get("/api/notifications")
def notification_feed():
    feed = notifications.feed()
    feed["scheduler"] = getattr(app.state, "scheduler_running", False)
    return JSONResponse(feed, headers={"Cache-Control": "no-store"})


@app.post("/api/notifications/claim")
def claim_notifications():
    return {"events": notifications.claim()}


@app.patch("/api/notifications/events/{event_id}")
async def update_notification(event_id: str, request: Request):
    operation = (await json_object(request)).get("operation")
    if operation not in ("read", "dismiss"):
        raise HTTPException(400, "Choose read or dismiss.")
    if not await asyncio.to_thread(notifications.acknowledge, event_id, operation == "dismiss"):
        raise HTTPException(404, "Notification is unavailable.")
    return {"ok": True}


@app.get("/api/notifications/push")
def push_configuration():
    return JSONResponse(push.info(), headers={"Cache-Control": "no-store"})


@app.post("/api/notifications/push/{operation}")
async def manage_push(operation: str, request: Request):
    body = await json_object(request)
    try:
        if operation == "status":
            return await asyncio.to_thread(push.info, body.get("endpoint", ""))
        if operation == "subscribe":
            await asyncio.to_thread(push.subscribe, body)
        elif operation == "unsubscribe":
            await asyncio.to_thread(push.unsubscribe, body.get("endpoint"))
        else:
            raise HTTPException(404, "Unknown push operation.")
    except ValueError as error:
        raise HTTPException(400, str(error)) from error
    return {"ok": True}

_state_validator_prefix = uuid.uuid4().hex


@app.get("/api/state")
def state(request: Request):
    user = current_session.get()
    scope = user.user_id if user else "local"
    with conn() as db:
        begin(db)
        revision = workspace_revision(db)
        validator = f'"{_state_validator_prefix}:{scope}:{revision}"'
        headers = {"X-LifeGraph-Workspace": scope, "X-Workspace-Revision": str(revision),
                   "Cache-Control": "no-store", "ETag": validator}
        if request.headers.get("if-none-match") == validator:
            return Response(status_code=304, headers=headers)
        row = db.execute("SELECT payload FROM app_state WHERE id=1").fetchone()
    snapshot = json.loads(row[0]) if row else None
    if snapshot:
        for capture in snapshot.get("captures",[]):
            vault.redact_capture(capture)
    return JSONResponse(snapshot, headers=headers)

RECORD_GROUPS = ("tasks", "captures", "transactions", "obligations", "payments", "events", "contacts")


def normalize_relationships(data):
    """Validate manual edges and prune endpoints removed in the same state save."""
    if "relationships" not in data:
        return
    edges = data["relationships"]
    if not isinstance(edges, list):
        raise HTTPException(400, "Invalid relationships")
    endpoints = {
        f"{group}/{row['id']}" for group in (*RECORD_GROUPS, "entities") for row in data.get(group, [])
        if isinstance(row.get("id"), str) and row["id"]
    }
    retained, identifiers, pairs = [], set(), set()
    for edge in edges:
        keys = ("id", "from", "to", "label")
        if not isinstance(edge, dict) or any(
            not isinstance(edge.get(key), str) or not edge[key].strip() for key in keys
        ):
            raise HTTPException(400, "Invalid relationship")
        identifier, source, target, label = (edge[key] for key in keys)
        if source == target or len(label) > 80:
            raise HTTPException(400, "Invalid relationship")
        if source not in endpoints or target not in endpoints:
            continue
        pair = frozenset((source, target))
        if identifier in identifiers or pair in pairs:
            raise HTTPException(400, "Duplicate relationship")
        identifiers.add(identifier)
        pairs.add(pair)
        retained.append(dict(zip(keys, (identifier, source, target, label.strip()))))
    data["relationships"] = retained


def validate_action_dependencies(data):
    dependencies = {}
    for task in data["tasks"]:
        task_id = task.get("id")
        if not isinstance(task_id, str) or not task_id:
            continue
        links = task.get("dependsOn", [])
        if not isinstance(links, list) or any(not isinstance(link, str) for link in links):
            raise HTTPException(400, "Invalid action prerequisites")
        dependencies[task_id] = set(links)
    ready = [key for key, links in dependencies.items() if not links]
    downstream = {}
    for target, links in dependencies.items():
        for root in links:
            if root not in dependencies:
                raise HTTPException(400, "An action prerequisite is unavailable")
            downstream.setdefault(root, []).append(target)
    processed = 0
    while ready:
        key = ready.pop()
        processed += 1
        for target in downstream.get(key, []):
            dependencies[target].discard(key)
            if not dependencies[target]:
                ready.append(target)
    if processed != len(dependencies):
        raise HTTPException(400, "Action prerequisites contain a cycle")


def validate_context_repayments(data):
    references, captures = set(), set()
    for obligation in data["obligations"]:
        if "repayments" not in obligation:
            continue
        entries = obligation["repayments"]
        if not isinstance(entries, list) or obligation.get("direction") != "incoming":
            raise HTTPException(400, "Invalid repayment history")
        balance = None
        for entry in entries:
            if not isinstance(entry, dict) or entry.get("verification") != "manual":
                raise HTTPException(400, "Repayment requires manual confirmation")
            amount, previous, remaining = (entry.get(key) for key in ("amount", "previous", "remaining"))
            if any(type(value) is not int for value in (amount, previous, remaining)) or amount <= 0 or remaining < 0 or previous - amount != remaining or (balance is not None and balance != previous):
                raise HTTPException(400, "Invalid repayment balance")
            reference, source = entry.get("reference", ""), entry.get("captureId", "")
            if not isinstance(reference, str) or not isinstance(source, str):
                raise HTTPException(400, "Invalid repayment source")
            reference = " ".join(re.findall(r"[^\W_]+", reference.casefold()))
            if (not reference and not source) or (reference and reference in references) or (source and source in captures):
                raise HTTPException(400, "Missing or duplicate repayment evidence")
            if reference:
                references.add(reference)
            if source:
                captures.add(source)
            balance = remaining
        if balance is not None and (balance != obligation.get("amount") or (balance == 0 and obligation.get("status") != "resolved")):
            raise HTTPException(400, "Repayment history does not match the outstanding balance")


def validate_study_records(data):
    entities = data.get("entities", [])
    lectures = {item["id"]: item for item in entities if item.get("kind") == "Lecture"}
    subjects = {item["id"] for item in entities if item.get("kind") == "Subject"}
    captures = {item["id"] for item in data["captures"] if isinstance(item.get("id"), str)}
    for lecture in lectures.values():
        materials = lecture.get("materials", [])
        subject = lecture.get("subjectId")
        if not isinstance(materials, list) or any(not isinstance(item, str) for item in materials):
            raise HTTPException(400, "Invalid lecture materials")
        if len(set(materials)) != len(materials) or any(item not in captures for item in materials):
            raise HTTPException(400, "A lecture references a duplicate or unavailable capture")
        if subject and (not isinstance(subject, str) or subject not in subjects):
            raise HTTPException(400, "A lecture references an unavailable subject")
    notes = set()
    for group in ("tasks", "events"):
        for record in data[group]:
            lecture_id = record.get("lectureId")
            if not lecture_id:
                continue
            if not isinstance(lecture_id, str) or lecture_id not in lectures:
                raise HTTPException(400, "Academic work references an unavailable lecture")
            if group == "tasks" and record.get("kind") == "notes":
                if lecture_id in notes:
                    raise HTTPException(400, "A lecture can have only one notes responsibility")
                notes.add(lecture_id)
    timetable = data.get("studyTimetable", [])
    if not isinstance(timetable, list):
        raise HTTPException(400, "Invalid timetable")
    for index, slot in enumerate(timetable):
        if not isinstance(slot, dict) or type(slot.get("day")) is not int or not 0 <= slot["day"] <= 6:
            raise HTTPException(400, "Invalid timetable weekday")
        start, end, subject_id = (slot.get(key) for key in ("start", "end", "subjectId"))
        if (not all(isinstance(value, str) for value in (start, end, subject_id)) or subject_id not in subjects
                or any(not re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", value) for value in (start, end)) or start >= end):
            raise HTTPException(400, "Invalid timetable time range or subject")
        if any(other["day"] == slot["day"] and other["start"] < end and other["end"] > start for other in timetable[:index]):
            raise HTTPException(400, "Timetable slots overlap")


def validate_reminder_fields(data):
    from datetime import date
    try:
        validate_preferences(data.get("settings", {}))
        validate_capture_rules(data.get("settings", {}))
    except ValueError as error:
        raise HTTPException(400, str(error)) from error
    for group in ("tasks", "obligations", "payments"):
        for record in data[group]:
            for key in ("reminderStart", "snoozedUntil", "dismissedReminderSlot"):
                value = record.get(key, "")
                if value == "":
                    continue
                try:
                    if not isinstance(value, str) or date.fromisoformat(value).isoformat() != value:
                        raise ValueError
                except ValueError:
                    raise HTTPException(400, "Invalid reminder date")
            value = record.get("reminderTime", "")
            if not isinstance(value, str) or value and not re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", value):
                raise HTTPException(400, "Invalid reminder time")
            for key in ("reminderDisabled", "recurrencePaused"):
                if key in record and type(record[key]) is not bool:
                    raise HTTPException(400, "Invalid reminder state")
            if "deadlineOffsets" in record and not validate_offsets(record["deadlineOffsets"]):
                raise HTTPException(400, "Invalid deadline reminder offsets.")


def validate_capture_rules(settings):
    purposes={"notes","bill","assignment","departure","return","warranty","refund","appointment","qr"}
    defaults=settings.get("captureRules",{})
    customs=settings.get("customCaptureRules",[])
    if not isinstance(defaults,dict) or not set(defaults)<=purposes or not isinstance(customs,list) or len(customs)>20:
        raise ValueError("Invalid capture rule preferences.")
    for record in customs:
        if (not isinstance(record,dict) or record.get("purpose") not in purposes or
                not isinstance(record.get("contains"),str) or not 2<=len(record["contains"])<=100 or
                not isinstance(record.get("id"),str) or not 1<=len(record["id"])<=80):
            raise ValueError("Invalid custom capture rule.")
    if len({record["id"] for record in customs})!=len(customs):
        raise ValueError("Duplicate custom capture rule.")
    for key,rule in [*defaults.items(),*((record["purpose"],record) for record in customs)]:
        if not isinstance(rule,dict) or rule.get("mode") not in ("off","review","automatic") or key=="qr" and rule["mode"]=="automatic":
            raise ValueError("Invalid capture rule mode.")
        for field,maximum in (("repeat",365),("lead",365),("hours",72)):
            if type(rule.get(field,0)) is not int or not 0<=rule.get(field,0)<=maximum:
                raise ValueError("Invalid capture reminder interval.")
        time_value=rule.get("time","")
        if not isinstance(time_value,str) or time_value and not re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d",time_value):
            raise ValueError("Invalid capture reminder time.")


@app.put("/api/state")
async def save_state(request: Request, clear_attachments: bool = False):
    data=await json_object(request)
    if not all(isinstance(data.get(k),list) and all(isinstance(row, dict) for row in data[k]) for k in RECORD_GROUPS):
        raise HTTPException(400,"Invalid state")
    entities = data.get("entities", [])
    if not isinstance(entities, list) or any(not isinstance(entity, dict) or not isinstance(entity.get("id"), str)
                                             or not entity["id"] or not isinstance(entity.get("name"), str)
                                             for entity in entities):
        raise HTTPException(400, "Invalid personal entities")
    if len({entity["id"] for entity in entities}) != len(entities):
        raise HTTPException(400, "Duplicate personal entity identifier")
    normalize_relationships(data)
    validate_action_dependencies(data)
    validate_context_repayments(data)
    validate_study_records(data)
    validate_reminder_fields(data)
    with conn() as db:
        if clear_attachments:
            ensure_tables(db)
        begin(db, write=True)
        revision=workspace_revision(db)
        expected=request.headers.get("x-workspace-revision")
        if expected is not None and expected != str(revision):
            raise HTTPException(409,"Workspace changed in another tab. Reload before saving again.")
        previous=db.execute("SELECT payload FROM app_state WHERE id=1").fetchone()
        prior = json.loads(previous[0]) if previous else {"captures":[]}
        prior_ids=attachment_ids(prior)
        protected={item["id"]:item for item in prior["captures"] if item.get("protected")}
        present=set()
        protected_file_ids={item for capture in protected.values() for item in vault.attachment_ids_for(capture)}
        for index,capture in enumerate(data["captures"]):
            capture_id = capture.get("id")
            if isinstance(capture_id,str) and capture_id in protected:
                present.add(capture_id)
                data["captures"][index]=protected[capture_id]
            elif capture.get("protected") or vault.attachment_ids_for(capture) & protected_file_ids:
                raise HTTPException(403,"Use the vault to manage protected captures.")
            else:
                vault.redact_capture(capture)
        removed_protected=set(protected)-present
        if removed_protected:
            vault.require_verification(current_session.get(),security.clock())
            db.executemany("DELETE FROM protected_files WHERE capture_id=?", ((item,) for item in removed_protected))
            db.executemany("DELETE FROM protected_captures WHERE id=?", ((item,) for item in removed_protected))
        retained=attachment_ids(data)
        if {item.get("id") for item in prior["captures"] if isinstance(item.get("id"),str)} - {
            item.get("id") for item in data["captures"] if isinstance(item.get("id"),str)
        }:
            wipe_index(db)
        if clear_attachments:
            if retained:
                raise HTTPException(400,"A workspace reset cannot retain attachments")
            db.execute("DELETE FROM attachments")
            for table in ("push_deliveries", "push_subscriptions", "notifications"):
                db.execute("DELETE FROM " + table)
        else:
            for id in retained-prior_ids:
                if not db.execute("SELECT 1 FROM attachments WHERE id=?", (id,)).fetchone():
                    raise HTTPException(409,"An attachment is missing. Select the original file again.")
            removed=prior_ids-retained
            db.executemany("DELETE FROM attachments WHERE id=?", ((id,) for id in removed))
        try:
            revision=write_workspace(db,data,revision)
        except ValueError as error:
            raise HTTPException(400,"Invalid state") from error
    if clear_attachments or prior_ids-retained or removed_protected:
        invalidate_extractions()
    return JSONResponse({"ok":True}, headers={"X-Workspace-Revision":str(revision)})

_extraction_jobs = {}
_extraction_cache = OrderedDict()
_thumbnail_cache = OrderedDict()
_extraction_lock = Lock()
_extraction_slots = BoundedSemaphore(2)
_extraction_epoch = 0
OPEN_EXTRACTION_LIMIT = 6
EXTRACTION_CACHE_TTL = 120
EXTRACTION_CACHE_SIZE = 32
EXTRACTION_CACHE_VALUE_BYTES = 128 * 1024
THUMBNAIL_CACHE_SIZE = 64


def invalidate_extractions():
    global _extraction_epoch
    workspace_key = current_workspace.get()
    with _extraction_lock:
        _extraction_epoch += 1
        for cache in (_extraction_cache, _thumbnail_cache):
            for key in list(cache):
                if key[0] == workspace_key:
                    del cache[key]


def prune_extractions():
    with _extraction_lock:
        now = monotonic()
        for cache in (_extraction_cache, _thumbnail_cache):
            for key, (expiry, _) in list(cache.items()):
                if expiry <= now:
                    del cache[key]


def extraction_result(raw, mime, qr_only):
    text,warnings,regions,pages=("",[],[],[]) if qr_only else extract_text(raw,mime)
    qr=qr_decode(raw) if mime.startswith("image/") else ""
    text,sensitive=vault.redact_text(text)
    regions=[{**region,"text":vault.redact_text(region.get("text",""))[0]} for region in regions]
    pages=[{**page,"text":vault.redact_text(page["text"])[0]} for page in pages]
    return {"text":text,"qr":qr,"warnings":warnings,"mime":mime,"regions":regions,"pages":pages,"sensitive":sensitive}


async def extract_once(raw, mime, qr_only):
    from starlette.concurrency import run_in_threadpool
    user = current_session.get()
    cache_key = (current_workspace.get(), user.user_id if user else "", mime, qr_only,
                 os.environ.get("LIFEGRAPH_OCR_LANG"), os.environ.get("TESSDATA_PREFIX"), sha256(raw).digest())
    cacheable = not qr_only and (mime == "application/pdf" or mime.startswith("image/"))

    def run():
        with _extraction_slots:
            return extraction_result(raw, mime, qr_only)

    async def process(epoch):
        result = await run_in_threadpool(run)
        if (cacheable and result.get("text") and not any(result.get(field) for field in ("warnings", "qr", "sensitive"))
                and len(json.dumps(result).encode("utf-8")) <= EXTRACTION_CACHE_VALUE_BYTES):
            with _extraction_lock:
                if epoch == _extraction_epoch:
                    _extraction_cache[cache_key] = (monotonic() + EXTRACTION_CACHE_TTL, result)
                    _extraction_cache.move_to_end(cache_key)
                    while len(_extraction_cache) > EXTRACTION_CACHE_SIZE:
                        _extraction_cache.popitem(last=False)
        return result

    prune_extractions()
    with _extraction_lock:
        cached = _extraction_cache.get(cache_key)
        if cached is not None:
            _extraction_cache.move_to_end(cache_key)
            return cached[1]
        job_key = (asyncio.get_running_loop(), _extraction_epoch, cache_key)
        task = _extraction_jobs.get(job_key)
        if task is None:
            if len(_extraction_jobs) >= OPEN_EXTRACTION_LIMIT:
                raise HTTPException(503, "Document processing is busy. Try again shortly.",
                                    headers={"Retry-After": "2"})
            task = asyncio.create_task(process(_extraction_epoch))
            _extraction_jobs[job_key] = task

            def forget(done):
                with _extraction_lock:
                    _extraction_jobs.pop(job_key, None)
                if not done.cancelled():
                    done.exception()

            task.add_done_callback(forget)
    return await asyncio.shield(task)


@app.post("/api/extract")
async def extract(request: Request, qr_only: bool = False):
    from starlette.concurrency import run_in_threadpool
    raw,name,mime=await run_in_threadpool(get_file,await json_object(request))
    result=await extract_once(raw,mime,qr_only)
    return {**result,"name":name}


@app.post("/api/files")
async def store_file(request: Request):
    from starlette.concurrency import run_in_threadpool
    body=await json_object(request)
    file_id=body.get("uploadId")
    if file_id is not None and (not isinstance(file_id,str) or not re.fullmatch(r"[0-9a-f]{32}",file_id)):
        raise HTTPException(400,"Invalid upload identifier")
    raw,name,mime=await run_in_threadpool(get_file,body)
    origin = body.get("origin")
    permitted = ("imported", "generated") if mime == "application/pdf" else (
        ("imported", "screenshot", "enhanced") if mime.startswith("image/") else ("imported",)
    )
    if origin is not None and origin not in permitted:
        raise HTTPException(400, "Invalid attachment origin for this file type")
    file_id=file_id or uuid.uuid4().hex
    with conn() as db:
        begin(db, write=True)
        result=db.execute("INSERT INTO attachments VALUES(?,?,?,?) ON CONFLICT(id) DO NOTHING",(file_id,name,mime,raw))
        if result.rowcount and origin:
            db.execute("INSERT INTO attachment_origins VALUES(?,?)", (file_id, origin))
        if not result.rowcount:
            prior=db.execute("SELECT name,mime,payload FROM attachments WHERE id=?",(file_id,)).fetchone()
            if prior!=(name,mime,raw):
                raise HTTPException(409,"This upload identifier already belongs to a different file.")
    return {"id":file_id,"name":name,"mime":mime}


@app.get("/api/files/{id}")
def get_attachment(id: str, preview: bool = False, thumbnail: bool = False):
    if thumbnail:
        with _extraction_lock:
            epoch = _extraction_epoch
        with conn() as db:
            row = db.execute("""SELECT mime,payload FROM attachments WHERE id=?
                                AND mime IN ('image/png','image/jpeg','image/webp')
                                AND NOT EXISTS (SELECT 1 FROM protected_files WHERE id=attachments.id)""",
                             (id,)).fetchone()
        if not row:
            raise HTTPException(404, "Thumbnail unavailable")
        key = (current_workspace.get(), id, sha256(row[1]).digest())
        with _extraction_lock:
            cached = _thumbnail_cache.get(key)
            if cached and cached[0] > monotonic():
                _thumbnail_cache.move_to_end(key)
                return Response(cached[1], media_type="image/jpeg")
        try:
            with Image.open(io.BytesIO(row[1])) as original:
                image = ImageOps.exif_transpose(original)
                image.thumbnail((128, 128))
                rgba = image.convert("RGBA")
                rgb = Image.new("RGB", rgba.size, "white")
                rgb.paste(rgba, mask=rgba.getchannel("A"))
                result = io.BytesIO()
                rgb.save(result, format="JPEG", quality=82)
        except (OSError, ValueError, Image.DecompressionBombError) as error:
            raise HTTPException(422, "Thumbnail could not be read") from error
        preview_bytes = result.getvalue()
        with _extraction_lock:
            if epoch == _extraction_epoch:
                _thumbnail_cache[key] = (monotonic() + EXTRACTION_CACHE_TTL, preview_bytes)
                _thumbnail_cache.move_to_end(key)
                while len(_thumbnail_cache) > THUMBNAIL_CACHE_SIZE:
                    _thumbnail_cache.popitem(last=False)
        return Response(preview_bytes, media_type="image/jpeg")
    with conn() as db: row=vault.read_attachment(db,id,current_session.get(),security.clock())
    if not row: raise HTTPException(404,"File not found")
    from urllib.parse import quote
    disposition = "inline" if preview and row[1] in ("image/png", "image/jpeg", "image/webp", "application/pdf") else "attachment"
    return Response(row[2],media_type=row[1],headers={"Content-Disposition":disposition+"; filename*=UTF-8''"+quote(row[0])})

@app.delete("/api/files/{id}")
def delete_file(id:str):
    with conn() as db:
        begin(db, write=True)
        row=db.execute("SELECT payload FROM app_state WHERE id=1").fetchone()
        if row and id in attachment_ids(json.loads(row[0])):
            raise HTTPException(409,"Remove the capture before deleting its attachment")
        db.execute("DELETE FROM attachments WHERE id=?",(id,))
    invalidate_extractions()
    return {"ok":True}

@app.delete("/api/files")
def delete_all_files():
    with conn() as db:
        begin(db, write=True)
        row=db.execute("SELECT payload FROM app_state WHERE id=1").fetchone()
        if row and attachment_ids(json.loads(row[0])):
            raise HTTPException(409,"Clear the workspace to delete attached files")
        db.execute("DELETE FROM attachments")
    invalidate_extractions()
    return {"ok":True}

def render_pdf(files):
    pages=[]
    for item in files:
        raw,_,mime=get_file(item)
        if not mime.startswith("image/"): raise HTTPException(400,"PDF creator accepts images only")
        try:
            with Image.open(io.BytesIO(raw)) as image:
                im=ImageOps.exif_transpose(image).convert("RGB")
        except (OSError, ValueError):
            raise HTTPException(400,"An image could not be decoded")
        im.thumbnail((1800,2400))
        pages.append(im)
    out=io.BytesIO()
    pages[0].save(out,format="PDF",save_all=True,append_images=pages[1:],resolution=150)
    return Response(out.getvalue(),media_type="application/pdf",headers={"Content-Disposition":"attachment; filename=lifeos-scans.pdf"})

@app.post("/api/pdf")
async def make_pdf(request: Request):
    files=(await json_object(request)).get("files")
    if not isinstance(files,list) or not 1<=len(files)<=MAX_PDF_FILES:
        raise HTTPException(400,"Choose 1–10 images")
    from starlette.concurrency import run_in_threadpool
    return await run_in_threadpool(render_pdf, files)

def studio_source(item):
    if isinstance(item, dict) and isinstance(item.get("attachment"), str):
        with conn() as db:
            row = vault.read_attachment(db,item["attachment"],current_session.get(),security.clock())
        if not row:
            raise HTTPException(404, "The saved source is unavailable")
        return row[2],row[0],row[1]
    return get_file(item)


def studio_operation(body, inspect=False):
    from pdf_studio import MAX_SOURCES, StudioError, export_document, inspect_source
    try:
        if inspect:
            result = inspect_source(*studio_source(body.get("file")))
            result["name"], _ = vault.redact_text(result["name"])
            for page in result["pages"]:
                page["text"], sensitive = vault.redact_text(page["text"])
                if sensitive:
                    page["sensitive"] = sensitive
                    page["thumbnail"] = ""
            return result
        files = body.get("files")
        if not isinstance(files, list) or not 1 <= len(files) <= MAX_SOURCES:
            raise StudioError("Choose 1 to 10 source files.")
        sources = [studio_source(item) for item in files]
        data, mime = export_document(sources, body.get("pages"), body.get("options", {}), body.get("kind", "pdf"))
        return Response(data, media_type=mime)
    except StudioError as error:
        log.info("event=pdf_studio_document_rejected")
        raise HTTPException(400, str(error)) from error
    except (RuntimeError, ValueError, OSError, TypeError) as error:
        raise HTTPException(400, "The document could not be processed. Check the sources and page settings.") from error


@app.post("/api/pdf-studio/inspect")
async def pdf_studio_inspect(request: Request):
    from starlette.concurrency import run_in_threadpool
    return await run_in_threadpool(studio_operation, await json_object(request), True)


@app.post("/api/pdf-studio/export")
async def pdf_studio_export(request: Request):
    from starlette.concurrency import run_in_threadpool
    return await run_in_threadpool(studio_operation, await json_object(request))


app.mount("/",StaticFiles(directory=ROOT/"frontend",html=True),name="frontend")
if __name__=="__main__":
    import argparse
    import getpass

    parser = argparse.ArgumentParser(description="LifeOS service")
    parser.add_argument("command", nargs="?", choices=("serve", "provision"), default="serve")
    args = parser.parse_args()
    if args.command == "provision":
        username = input("Account name: ")
        password = getpass.getpass("Password: ")
        if password != getpass.getpass("Repeat password: "):
            parser.exit(1, "Passwords do not match.\n")
        try:
            token = security.register(username, password)
            security.revoke(security.session(token, touch=False))
        except AccessError as error:
            parser.exit(1, f"{error}\n")
        print("Account provisioned.")
    else:
        import uvicorn
        uvicorn.run(app, host=os.environ.get("LIFEGRAPH_HOST", "127.0.0.1"),
                    port=int(os.environ.get("PORT", "8000")), access_log=False, proxy_headers=False)
