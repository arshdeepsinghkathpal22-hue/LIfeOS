"""Account-scoped search index of stored OCR and existing workspace records."""
import json
import re
import unicodedata
from datetime import date
from database import postgres
from privacy_vault import redact_text

GROUPS = ("captures","tasks","obligations","payments","events","transactions","contacts","entities")
EMPTY = ("","")
ISO_DAY = re.compile(r"\d{4}-\d{2}-\d{2}\Z")
PURPOSES = ("bills","academics","travel","appointments","receipts","important","commitments","payments","other")


def day(value):
    return value if isinstance(value,str) and ISO_DAY.fullmatch(value) else ""


def text(value):
    if not isinstance(value,str):
        return ""
    return redact_text(value)[0].replace("\x02"," ").replace("\x03"," ")


def parts(values):
    return "\n".join(dict.fromkeys(clean for value in values if (clean:=text(value))))


def capture_type(capture):
    if capture.get("protected"):
        return "protected"
    files = [capture.get("attachment") or {}]
    pages = capture.get("pages") if isinstance(capture.get("pages"),list) else []
    files.extend(page.get("original") or {} for page in pages if isinstance(page,dict))
    if any(str(page.get("qr","")).startswith("upi://pay?") for page in pages if isinstance(page,dict)) or str(capture.get("text","")).startswith("upi://pay?"):
        return "qr"
    if any(item.get("mime")=="application/pdf" for item in files if isinstance(item,dict)):
        return "pdf"
    if any(isinstance(page,dict) and page.get("source")=="Screen share" for page in pages) or any("screenshot" in str(item.get("name","")).lower() for item in files if isinstance(item,dict)):
        return "screenshot"
    if any(str(item.get("mime","")).startswith("image/") for item in files if isinstance(item,dict)):
        return "photo"
    return "text"


def purpose(record,group,kind):
    override=record.get("purposeOverride")
    if override in PURPOSES:
        return override
    labels=record.get("labels") if isinstance(record.get("labels"),list) else []
    keys=(" ".join(str(label) for label in labels)+" "+str(record.get("kind",""))+" "+str(record.get("type",""))).lower()
    if kind=="protected" or re.search(r"certificate|identity|insurance",keys):
        return "important"
    if kind=="qr" or group=="payments":
        return "payments"
    if group=="obligations" or re.search(r"bill|refund|receivable|borrowed money|renewal|fee",keys) and not re.search(r"warranty|return",keys):
        return "bills"
    if re.search(r"lecture|academic|assignment|exam|notes",keys):
        return "academics"
    if re.search(r"travel|booking|departure|ticket",keys):
        return "travel"
    if re.search(r"appointment|consultation",keys):
        return "appointments"
    if group=="transactions" or re.search(r"receipt|warranty|return|invoice|expense",keys):
        return "receipts"
    if re.search(r"commitment|borrowed|pickup",keys):
        return "commitments"
    return "other"


def status(record):
    return record.get("status") if isinstance(record.get("status"),str) else ""


def documents(state):
    by_group = {group: {item["id"]:item for item in state.get(group,[]) if isinstance(item.get("id"),str)} for group in GROUPS}
    linked = {}

    def connect(left,right):
        if left!=right:
            linked.setdefault(left,set()).add(right)
            linked.setdefault(right,set()).add(left)

    by_key = {group+"/"+id:record for group,items in by_group.items() for id,record in items.items()}
    for key,record in by_key.items():
        for group,field in (("captures","source"),("contacts","personId"),("events","eventId"),("obligations","obligationId")):
            if isinstance(record.get(field),str) and group+"/"+record[field] in by_key:
                connect(key,group+"/"+record[field])
    for edge in state.get("relationships",[]):
        if edge.get("from") in by_key and edge.get("to") in by_key:
            connect(edge["from"],edge["to"])

    for group,items in by_group.items():
        for id,record in items.items():
            key=group+"/"+id
            connections=[(other.split("/",1)[0],by_key[other]) for other in sorted(linked.get(key,()))]
            capture=group=="captures"
            kind=capture_type(record) if capture else "record"
            protected=kind=="protected"
            title="Protected document" if protected else text(record.get("title") or record.get("name")) or group.rstrip("s").title()
            recognition=record.get("recognition") if isinstance(record.get("recognition"),dict) and not protected else {}
            fields=recognition.get("fields") if isinstance(recognition.get("fields"),dict) else {}
            labels=record.get("labels") if isinstance(record.get("labels"),list) else []
            group_purpose=purpose(record,group,kind)
            pages=record.get("pages") if isinstance(record.get("pages"),list) and not protected else []
            amounts=[candidate.get("amount") for target_group,candidate in [(group,record),*connections] if target_group in ("payments","obligations","transactions")]
            numbers=[str(amount//100) if amount%100==0 else f"{amount/100:.2f}" for amount in amounts if type(amount) is int]
            content=parts([record.get("text"),*(page.get("text") for page in pages if isinstance(page,dict)),
                           record.get("item"),record.get("reference"),record.get("description")]) if not protected else ""
            normalized_amounts=re.findall(r"(?<!\d)\d{1,3}(?:,\d{2,3})+(?:\.\d{1,2})?(?!\d)",content)
            number_text=" ".join(dict.fromkeys([*numbers,*(number.replace(",","") for number in normalized_amounts)]))
            rationale=parts([*labels,group_purpose,group,kind,record.get("kind"),record.get("financialStatus"),number_text])
            parties=parts([record.get("payee"),record.get("merchant"),record.get("promisePerson"),
                           *(field.get("value") for name,field in fields.items() if name in ("person","organization","recipient","merchant") and isinstance(field,dict)),
                           *(other.get("name") or other.get("title") for kind,other in connections if kind in ("contacts","events","entities") and not protected)])
            dates=[day(record.get("due")),*[day(other.get("due")) for kind,other in connections if capture and kind in ("tasks","payments","obligations")]]
            if capture and not protected:
                if isinstance(record.get("deadlines"),list):
                    dates.extend(day(value) for value in record["deadlines"])
                dates.extend(day(value.get("due")) for value in recognition.get("reviewed",[]) or [] if isinstance(value,dict))
                if group_purpose in ("bills","academics","travel","appointments") and isinstance(fields.get("date"),dict):
                    dates.append(day(fields["date"].get("value")))
            reminders=[status(other) for kind,other in [(group,record),*connections] if kind in ("tasks","obligations","payments")]
            payments=[status(other) for kind,other in [(group,record),*connections] if kind=="payments"]
            primary_date=day(record.get("created") or record.get("date"))
            if not primary_date:
                primary_date=max((day(other.get("created")) for kind,other in connections if kind=="captures"),default="")
            yield (key,group,kind,group_purpose,primary_date,sorted(set(filter(None,dates))),sorted(set(reminders)),
                   sorted(set(payments)),title,content[:100000],rationale,parties)


def fold_latin_accents(value):
    letters = []
    latin = False
    for char in unicodedata.normalize("NFD", value):
        if not unicodedata.combining(char):
            latin = unicodedata.name(char, "").startswith("LATIN ")
        if not latin or not unicodedata.combining(char):
            letters.append(char)
    return unicodedata.normalize("NFC", "".join(letters))


def ensure_index(db):
    db.execute("""CREATE TABLE IF NOT EXISTS search_records(
        id TEXT PRIMARY KEY, kind TEXT, doc_type TEXT, purpose TEXT, captured TEXT, deadlines TEXT, statuses TEXT, payments TEXT,
        fingerprint TEXT NOT NULL)""")
    if postgres(db):
        db.execute("""CREATE TABLE IF NOT EXISTS search_ocr (
            id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, tags TEXT NOT NULL, parties TEXT NOT NULL,
            lexical TEXT NOT NULL,
            document tsvector GENERATED ALWAYS AS (
                setweight(to_tsvector('simple', title), 'A') ||
                setweight(to_tsvector('simple', body), 'B') ||
                setweight(to_tsvector('simple', tags), 'C') ||
                setweight(to_tsvector('simple', parties), 'B') ||
                setweight(to_tsvector('simple', lexical), 'C')
            ) STORED)""")
        db.execute("CREATE INDEX IF NOT EXISTS search_ocr_document ON search_ocr USING GIN(document)")
    else:
        db.execute("""CREATE VIRTUAL TABLE IF NOT EXISTS search_ocr USING fts5(id UNINDEXED,title,body,tags,parties,
            tokenize='unicode61 remove_diacritics 2')""")
    db.execute("CREATE TABLE IF NOT EXISTS search_revision (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL)")


def sync_index(db,state,revision):
    ensure_index(db)
    indexed = db.execute("SELECT revision FROM search_revision WHERE id=1").fetchone()
    if indexed and indexed[0]==revision:
        return
    existing=dict(db.execute("SELECT id,fingerprint FROM search_records"))
    import hashlib
    for key,group,kind,purpose_key,captured,deadlines,states,payments,title,body,tags,parties in documents(state):
        fingerprint=hashlib.sha256(json.dumps([group,kind,purpose_key,captured,deadlines,states,payments,title,body,tags,parties],
                                               ensure_ascii=False).encode()).hexdigest()
        if existing.pop(key,None)==fingerprint:
            continue
        db.execute("DELETE FROM search_ocr WHERE id=?",(key,))
        searchable = tuple(value.replace("\x00", "") for value in (title, body, tags, parties))
        if postgres(db):
            db.execute("INSERT INTO search_ocr(id,title,body,tags,parties,lexical) VALUES(?,?,?,?,?,?)",
                       (key, *searchable, fold_latin_accents(" ".join(searchable))))
        else:
            db.execute("INSERT INTO search_ocr(id,title,body,tags,parties) VALUES(?,?,?,?,?)", (key, *searchable))
        db.execute("""INSERT INTO search_records VALUES(?,?,?,?,?,?,?,?,?)
                   ON CONFLICT(id) DO UPDATE SET kind=excluded.kind, doc_type=excluded.doc_type,
                   purpose=excluded.purpose, captured=excluded.captured, deadlines=excluded.deadlines,
                   statuses=excluded.statuses, payments=excluded.payments, fingerprint=excluded.fingerprint""",
                   (key,group,kind,purpose_key,captured,json.dumps(deadlines),json.dumps(states),json.dumps(payments),fingerprint))
    for key in existing:
        db.execute("DELETE FROM search_records WHERE id=?",(key,))
        db.execute("DELETE FROM search_ocr WHERE id=?",(key,))
    db.execute("INSERT INTO search_revision VALUES(1,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision",(revision,))


def wipe_index(db):
    for name in ("search_ocr","search_records","search_revision"):
        db.execute("DROP TABLE IF EXISTS "+name)


def search(db,query,filters):
    query=query.strip()[:240]
    terms=re.findall(r"[^\W_]+",query,re.UNICODE)[:12]
    if re.fullmatch(r"(?:₹|inr\s*)?\d{1,3}(?:,\d{2,3})+(?:\.\d{1,2})?",query,re.I):
        terms=re.findall(r"\d+",query.replace(",",""))
    full=bool(terms)
    params=[]
    clauses=[]
    use_postgres = postgres(db)
    pg_query = " & ".join(fold_latin_accents(term) + (":*" if not term.isdigit() else "") for term in terms)
    if full:
        if use_postgres:
            clauses.append("search_ocr.document @@ q.query")
        else:
            clauses.append("search_ocr MATCH ?")
            params.append(" AND ".join('"'+term+'"' + ("*" if not term.isdigit() else "") for term in terms))
    elif query and not filters:
        return []
    def values(column):
        return f"jsonb_array_elements_text(r.{column}::jsonb)" if use_postgres else f"json_each(r.{column})"

    for key,column in (("group","kind"),("type","doc_type"),("purpose","purpose")):
        if filters.get(key):
            clauses.append("r."+column+"=?")
            params.append(filters[key])
    for key,operator in (("capturedFrom",">="),("capturedTo","<=")):
        if day(filters.get(key)):
            clauses.append("r.captured!='' AND r.captured"+operator+"?")
            params.append(filters[key])
    due=[(key,op) for key,op in (("dueFrom",">="),("dueTo","<=")) if day(filters.get(key))]
    if due:
        clauses.append("EXISTS(SELECT 1 FROM "+values("deadlines")+" AS due"+("(value)" if use_postgres else "")+" WHERE "+" AND ".join("due.value"+op+"?" for key,op in due)+")")
        params.extend(filters[key] for key,op in due)
    if filters.get("status"):
        selected=filters["status"]
        names={"open":["pending","in-progress","scheduled","unverified"],"completed":["completed","resolved"]}.get(selected,[selected])
        clauses.append("EXISTS(SELECT 1 FROM "+values("statuses")+" AS status"+("(value)" if use_postgres else "")+" WHERE status.value IN ("+",".join("?" for _ in names)+"))")
        params.extend(names)
    if filters.get("payment"):
        clauses.append("EXISTS(SELECT 1 FROM "+values("payments")+" AS payment"+("(value)" if use_postgres else "")+" WHERE payment.value=?)")
        params.append(filters["payment"])
    if filters.get("person"):
        clauses.append(("strpos" if use_postgres else "instr")+"(lower(search_ocr.parties),lower(?))>0")
        params.append(filters["person"])
    order="bm25(search_ocr,0,7,3,2,3), r.captured DESC" if full else "r.captured DESC, search_ocr.title COLLATE NOCASE"
    body="snippet(search_ocr,-1,char(2),char(3),' … ',20)" if full else "substr(search_ocr.body,1,160)"
    join = ""
    if use_postgres:
        order = "ts_rank(search_ocr.document,q.query) DESC, r.captured DESC" if full else "r.captured DESC,lower(search_ocr.title)"
        if full:
            # Use the same highlight delimiters expected by the frontend.
            body = "ts_headline('simple',concat_ws(' ',search_ocr.title,search_ocr.body,search_ocr.tags,search_ocr.parties),q.query,?)"
            join = " CROSS JOIN (SELECT to_tsquery('simple', ?) AS query) AS q"
            params[:0] = ["StartSel=\x02,StopSel=\x03,MaxWords=24,MinWords=10,MaxFragments=1", pg_query]
    sql=("SELECT r.id,r.kind,r.doc_type,r.purpose,r.captured,r.deadlines,r.statuses,r.payments,"
         "search_ocr.title,"+body+" FROM search_ocr JOIN search_records AS r ON r.id=search_ocr.id"+join+
         (" WHERE "+" AND ".join(clauses) if clauses else "")+" ORDER BY "+order+" LIMIT 80")
    return [{"key":key,"group":group,"type":kind,"purpose":category,"captured":captured,"deadlines":json.loads(deadlines),
             "statuses":json.loads(statuses),"payments":json.loads(payments),"title":title,"snippet":snippet}
            for key,group,kind,category,captured,deadlines,statuses,payments,title,snippet in db.execute(sql,params)]
