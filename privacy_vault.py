"""Protected capture storage and conservative OCR redaction."""
import json
from database import binary_column
import os
import re
from cryptography.fernet import Fernet, InvalidToken
from lifegraph_security import AccessError

SENSITIVE = (
    ("Aadhaar", re.compile(r"(?<!\d)[2-9]\d{3}[ -]\d{4}[ -]\d{4}(?!\d)|(?<=aadhaar: )\d{12}\b", re.I)),
    ("PAN", re.compile(r"\b[A-Z]{5}\d{4}[A-Z]\b", re.I)),
    ("Card number", re.compile(r"\b(?:card(?: number| no\.?)?|card ending)\s*[:#-]?\s*(?:\d[ -]?){12,19}\b", re.I)),
    ("Bank account", re.compile(r"\b(?:bank account|a/c|account (?:no\.?|number))\s*[:#-]?\s*[A-Z0-9-]{7,24}\b", re.I)),
    ("Phone", re.compile(r"(?:\+91[-\s]?|\b(?:phone|mobile|telephone)\s*[:#-]?\s*)[6-9]\d{4}[- ]?\d{5}\b", re.I)),
    ("Address", re.compile(r"\b(?:residential |home |billing )?address\s*:\s*[^\r\n]{5,180}", re.I)),
    ("Payment credential", re.compile(r"\b(?:otp|upi pin|bank(?:ing)? password|card pin|cvv)\s*(?::|=|\bis\b)?\s+[A-Za-z0-9!@#$%^&*_-]{3,128}\b", re.I)),
    ("Confidential document", re.compile(r"\b(?:strictly confidential|confidential document|government of india identity)\b", re.I)),
)


def redact_text(value):
    if not isinstance(value, str):
        return value, []
    kinds = []
    for kind, pattern in SENSITIVE:
        if pattern.search(value):
            kinds.append(kind)
            if kind != "Confidential document":
                value = pattern.sub("[" + kind + " hidden]", value)
    return value, kinds


def redact_capture(record):
    kinds = {value for value in record["sensitive"] if isinstance(value,str)} if isinstance(record.get("sensitive"), list) else set()

    def redact(value):
        if isinstance(value, str):
            text, detected = redact_text(value)
            kinds.update(detected)
            return text
        if isinstance(value, dict):
            return {key: redact(item) if key in ("text", "value", "evidence", "name", "title", "detail", "description", "regions", "references", "pdfPages", "ocrWarnings", "payee", "vpa") else item
                    for key,item in value.items()}
        if isinstance(value, list):
            return [redact(item) for item in value]
        return value

    for field in ("text", "name", "pages", "pdf", "automationRuns"):
        if field in record:
            record[field] = redact(record[field])
    recognition = record.get("recognition")
    if isinstance(recognition, dict):
        if isinstance(recognition.get("fields"), dict):
            recognition["fields"] = {key: redact(value) for key,value in recognition["fields"].items()}
        if isinstance(recognition.get("reviewed"), list):
            recognition["reviewed"] = [{**value, "title": redact(value.get("title")),
                                         "evidence": redact(value.get("evidence")), **{key: redact(value[key]) for key in ("payee", "vpa") if key in value}}
                                        for value in recognition["reviewed"] if isinstance(value, dict)]
    record_sensitivity = [kind for kind,_ in SENSITIVE if kind in kinds]
    if record_sensitivity:
        record["sensitive"] = record_sensitivity


def ensure_vault(db):
    db.execute(f"CREATE TABLE IF NOT EXISTS protected_captures(id TEXT PRIMARY KEY, payload {binary_column(db)} NOT NULL)")
    db.execute(f"CREATE TABLE IF NOT EXISTS protected_files(id TEXT PRIMARY KEY, capture_id TEXT NOT NULL, metadata {binary_column(db)} NOT NULL)")
    db.execute("CREATE INDEX IF NOT EXISTS protected_files_owner ON protected_files(capture_id)")


def cipher():
    try:
        raw = os.environ["LIFEGRAPH_VAULT_KEY"]
        return Fernet(raw.encode("ascii"))
    except (KeyError, ValueError, UnicodeError) as error:
        raise AccessError("Configure the server vault key before protecting or opening files.", 503) from error


def configured():
    try:
        cipher()
        return True
    except AccessError:
        return False


def require_verification(user, now):
    if not user or not user.verified(now):
        raise AccessError("Re-enter your account password to unlock protected documents.", 403)


def decode(encryption, payload):
    try:
        return encryption.decrypt(payload)
    except InvalidToken as error:
        raise AccessError("The protected data could not be decrypted. Check the configured vault key.", 503) from error


def attachment_ids_for(capture):
    refs = [capture.get("attachment")]
    pages = capture.get("pages", [])
    refs += [page.get(key) for page in pages if isinstance(page, dict) for key in ("original","enhanced")] if isinstance(pages,list) else []
    return {item["id"] for item in refs if isinstance(item, dict) and isinstance(item.get("id"), str)}


def protect(db, state, document):
    encryption = cipher()
    owner = document["id"]
    attachments = attachment_ids_for(document)
    if any(attachments & attachment_ids_for(other) for other in state["captures"] if other.get("id") != owner):
        raise AccessError("This file is shared by another capture. Remove the other reference before protection.", 409)
    redact_capture(document)
    envelope = encryption.encrypt(json.dumps(document,ensure_ascii=False).encode("utf-8"))
    db.execute("INSERT INTO protected_captures VALUES(?,?)", (owner,envelope))
    for file_id in attachments:
        file = db.execute("SELECT name,mime,payload FROM attachments WHERE id=?", (file_id,)).fetchone()
        if not file:
            raise AccessError("An original file is missing.", 409)
        metadata = encryption.encrypt(json.dumps([file[0],file[1]],ensure_ascii=False).encode("utf-8"))
        db.execute("INSERT INTO protected_files VALUES(?,?,?)", (file_id,owner,metadata))
        db.execute("UPDATE attachments SET name='Protected file',mime='application/octet-stream',payload=? WHERE id=?",
                   (encryption.encrypt(file[2]),file_id))

    def stub(item):
        return {"id":item["id"],"name":"Protected file","mime":"application/octet-stream"} if item else None

    result = {"id":owner,"name":"Protected document","labels":["Protected"],"protected":True,
              "created":document.get("created",""),"reviewed":True}
    if document.get("attachment"):
        result["attachment"] = stub(document["attachment"])
    if document.get("pages"):
        result["pages"] = [{key:stub(page[key]) for key in ("original","enhanced") if page.get(key)} for page in document["pages"]]
    return result


def unlock_document(db, owner):
    payload = db.execute("SELECT payload FROM protected_captures WHERE id=?", (owner,)).fetchone()
    if not payload:
        raise AccessError("Protected document is unavailable.", 404)
    document = json.loads(decode(cipher(), payload[0]))
    redact_capture(document)
    return document


def read_attachment(db, file_id, user, now):
    result = db.execute("SELECT name,mime,payload FROM attachments WHERE id=?", (file_id,)).fetchone()
    if not result:
        return None
    entry = db.execute("SELECT metadata FROM protected_files WHERE id=?", (file_id,)).fetchone()
    if not entry:
        return result
    require_verification(user, now)
    key = cipher()
    name,mime = json.loads(decode(key,entry[0]))
    return name,mime,decode(key,result[2])


def unprotect(db, owner, user, now):
    document = unlock_document(db, owner)
    for file_id in attachment_ids_for(document):
        original = read_attachment(db,file_id,user,now)
        if not original:
            raise AccessError("An original file is missing.", 409)
        db.execute("UPDATE attachments SET name=?,mime=?,payload=? WHERE id=?", (*original,file_id))
    db.execute("DELETE FROM protected_files WHERE capture_id=?", (owner,))
    db.execute("DELETE FROM protected_captures WHERE id=?", (owner,))
    return document
