"""Persistent notification occurrences. Workspace records remain the scheduling source."""
import json
from database import begin, postgres
from collections import OrderedDict
import re
import threading
import uuid
from datetime import UTC, date, datetime, time, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
from privacy_vault import redact_text

CALENDAR = Path(__file__).parent / "frontend" / "js" / "reminder-calendar.js"
CLOCK = re.compile(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]\Z")

SCHEMA = (
    """CREATE TABLE IF NOT EXISTS notifications (
        id TEXT PRIMARY KEY, kind TEXT NOT NULL, record_id TEXT NOT NULL,
        schedule TEXT NOT NULL, slot TEXT NOT NULL, title TEXT NOT NULL, source TEXT NOT NULL,
        reason TEXT NOT NULL, due_at BIGINT NOT NULL, available_at BIGINT NOT NULL,
        created_at BIGINT NOT NULL, missed INTEGER NOT NULL,
        shown_at BIGINT, read_at BIGINT, dismissed_at BIGINT, superseded_at BIGINT,
        UNIQUE(kind, record_id, schedule, slot)
    )""",
    """CREATE INDEX IF NOT EXISTS notifications_ready
        ON notifications(available_at, shown_at, dismissed_at)""",
    """CREATE INDEX IF NOT EXISTS notifications_history
        ON notifications(due_at DESC, created_at DESC, id DESC)""",
    """CREATE INDEX IF NOT EXISTS notifications_occurrence
        ON notifications(kind, record_id, slot, due_at)""",
    """CREATE TABLE IF NOT EXISTS push_subscriptions (
        endpoint TEXT PRIMARY KEY, data TEXT NOT NULL, created_at BIGINT NOT NULL
    )""",
    """CREATE TABLE IF NOT EXISTS push_deliveries (
        notification_id TEXT NOT NULL, endpoint TEXT NOT NULL, attempts INTEGER NOT NULL,
        next_at BIGINT NOT NULL, status TEXT NOT NULL, PRIMARY KEY(notification_id, endpoint)
    )""",
)


def ensure_tables(db):
    for statement in SCHEMA:
        db.execute(statement)


def timestamp(value):
    return int(value.timestamp())


def utc_text(value):
    return datetime.fromtimestamp(value, UTC).isoformat() if value is not None else None


def workspace_zone(settings):
    name = settings.get("reminderTimeZone", "")
    return ZoneInfo(name) if name else None


def validate_offsets(values):
    return (isinstance(values, list) and len(values) <= 8 and
            all(type(value) is int and -365 <= value <= 365 for value in values) and
            len(set(values)) == len(values))


def validate_preferences(settings):
    if not isinstance(settings, dict):
        raise ValueError("Invalid workspace settings.")
    zone = settings.get("reminderTimeZone", "")
    if not isinstance(zone, str) or len(zone) > 80:
        raise ValueError("Choose a valid IANA time zone.")
    try:
        workspace_zone(settings)
    except (ValueError, ZoneInfoNotFoundError) as error:
        raise ValueError("Choose a valid IANA time zone.") from error
    start, end = (settings.get(key, "") for key in ("quietStart", "quietEnd"))
    if (not isinstance(start, str) or not isinstance(end, str) or
            bool(start) != bool(end) or start and (start == end or not CLOCK.fullmatch(start) or not CLOCK.fullmatch(end))):
        raise ValueError("Quiet hours need two different local times.")
    snooze = settings.get("defaultSnoozeDays", 1)
    if type(snooze) is not int or not 1 <= snooze <= 30:
        raise ValueError("Choose a default snooze of 1 to 30 days.")
    if not validate_offsets(settings.get("deadlineOffsets", [])):
        raise ValueError("Use up to eight different deadline offsets between -365 and 365 days.")
    for key in ("notificationSound", "browserNotifications"):
        if key in settings and type(settings[key]) is not bool:
            raise ValueError("Invalid notification preference.")


def local_instant(slot, clock, zone):
    wall = datetime.combine(date.fromisoformat(slot), time.fromisoformat(clock))
    if zone is None:
        return wall.astimezone(UTC)
    return wall.replace(tzinfo=zone, fold=0).astimezone(UTC)


def quiet_release(now, settings, zone):
    start, end = settings.get("quietStart", ""), settings.get("quietEnd", "")
    if not start or not end:
        return now
    local = now.astimezone(zone)
    clock = local.strftime("%H:%M")
    today = local.date()
    if start < end:
        if not start <= clock < end:
            return now
    elif clock >= start:
        today += timedelta(days=1)
    elif clock >= end:
        return now
    return max(now, local_instant(today.isoformat(), end, zone))


class Calendar:
    def __init__(self):
        self.lock = threading.Lock()
        self.runtime = None

    def call(self, method, *args):
        from py_mini_racer import MiniRacer
        with self.lock:
            if self.runtime is None:
                runtime = MiniRacer()
                runtime.eval(CALENDAR.read_text(encoding="utf-8-sig"))
                self.runtime = runtime
            return self.runtime.call("LifeGraphReminderCalendar." + method, *args)

    def close(self):
        with self.lock:
            if self.runtime:
                self.runtime.close()
                self.runtime = None


def workspace_payload(db):
    if postgres(db):
        row = db.execute("SELECT payload FROM app_state WHERE id=1").fetchone()
        if not row:
            return "{}"
        source = json.loads(row["payload"] if isinstance(row, dict) else row[0])
        return json.dumps({key: source.get(key) or default for key, default in (
            ("tasks", []), ("obligations", []), ("payments", []), ("settings", {})
        )}, separators=(",", ":"))
    row = db.execute("""
        SELECT json_object(
            'tasks', json_extract(payload, '$.tasks'),
            'obligations', json_extract(payload, '$.obligations'),
            'payments', json_extract(payload, '$.payments'),
            'settings', coalesce(json_extract(payload, '$.settings'), json('{}'))
        ) AS payload FROM app_state WHERE id=1
    """).fetchone()
    return (row["payload"] if isinstance(row, dict) else row[0]) if row else "{}"


def workspace(db):
    return json.loads(workspace_payload(db))


def describe_event(event, record, now):
    if not record:
        return "removed"
    if record.get("status") in ("completed", "resolved"):
        return "completed"
    if record.get("status") == "cancelled":
        return "cancelled"
    if record["schedule"] != event["schedule"] or event["superseded_at"]:
        return "superseded"
    if record["snoozed"] > event["slot"]:
        return "snoozed"
    if not record["active"]:
        return "inactive"
    if event["dismissed_at"]:
        return "dismissed"
    if event["available_at"] > now:
        return "scheduled"
    return "missed" if event["missed"] else "delivered"


class Notifications:
    def __init__(self, connect, clock=lambda: datetime.now(UTC)):
        self.connect = connect
        self.clock = clock
        self.calendar = Calendar()
        self._idle_candidates = OrderedDict()
        self._idle_lock = threading.Lock()

    def _records(self, state):
        return {(item["group"], item["id"]): item for item in self.calendar.call("describe", state)
                if isinstance(item.get("id"),str)}

    def tick(self):
        now = self.clock()
        current = timestamp(now)
        with self.connect() as db:
            ensure_tables(db)
            begin(db, write=True)
            payload = workspace_payload(db)
            db_path = db.scope if postgres(db) else db.execute("PRAGMA database_list").fetchone()[2]
            minute = current // 60
            with self._idle_lock:
                cached = self._idle_candidates.get(db_path) if db_path else None
            if cached == (minute, payload):
                return
            state = json.loads(payload)
            settings = state.get("settings", {})
            zone = workspace_zone(settings)
            local = now.astimezone(zone)
            current_day, current_time = local.date().isoformat(), local.strftime("%H:%M")
            ready_at = timestamp(quiet_release(now, settings, zone))
            rescheduled = db.execute("UPDATE notifications SET available_at=? WHERE available_at>? AND available_at<>? AND superseded_at IS NULL",
                       (ready_at, current, ready_at)).rowcount
            candidates = self.calendar.call("candidates", state, current_day, current_time)
            if not candidates and not rescheduled and ready_at == current and db_path and len(payload) <= 512_000:
                # Cache only idle minutes with no quiet-hours release work outstanding.
                pending = db.execute("SELECT 1 FROM notifications WHERE available_at>? AND superseded_at IS NULL LIMIT 1",
                                     (current,)).fetchone()
                if not pending:
                    with self._idle_lock:
                        self._idle_candidates[db_path] = (minute, payload)
                        self._idle_candidates.move_to_end(db_path)
                        while len(self._idle_candidates) > 8:
                            self._idle_candidates.popitem(last=False)
            for item in candidates:
                due = timestamp(local_instant(item["slot"], item["time"], zone))
                if due > current:
                    continue
                key = (item["group"], item["id"], item["schedule"], item["slot"])
                if db.execute("SELECT 1 FROM notifications WHERE kind=? AND record_id=? AND slot=? AND due_at=?",
                              (item["group"], item["id"], item["slot"], due)).fetchone():
                    continue
                inserted = db.execute("""
                    INSERT INTO notifications(id,kind,record_id,schedule,slot,title,source,reason,due_at,available_at,created_at,missed)
                    VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(kind,record_id,schedule,slot) DO NOTHING
                """, (uuid.uuid4().hex, *key, item.get("title") or "Reminder", item.get("source") or "",
                      item["reason"], due, ready_at, current, int(current - due > 90))).rowcount
                if inserted:
                    db.execute("""UPDATE notifications SET superseded_at=? WHERE kind=? AND record_id=? AND schedule=? AND slot<?
                                  AND available_at>=? AND shown_at IS NULL AND read_at IS NULL
                                  AND dismissed_at IS NULL AND superseded_at IS NULL""",
                               (current, *key, current))

    def _json(self, event, record, now):
        return {"id": event["id"], "group": event["kind"], "recordId": event["record_id"], "slot": event["slot"],
                "title": redact_text(record["title"] if record and record["title"] else event["title"])[0],
                "source": record["source"] if record and record["source"] else event["source"],
                "reason": event["reason"], "state": describe_event(event, record, now),
                "dueAt": utc_text(event["due_at"]), "availableAt": utc_text(event["available_at"]),
                "readAt": utc_text(event["read_at"]), "dismissedAt": utc_text(event["dismissed_at"])}

    def feed(self):
        now = self.clock()
        with self.connect() as db:
            ensure_tables(db)
            db.row_factory = dict_row
            begin(db)
            state = workspace(db)
            records = self._records(state)
            local = now.astimezone(workspace_zone(state.get("settings", {})))
            events = db.execute("SELECT * FROM notifications ORDER BY due_at DESC, created_at DESC, id DESC LIMIT 500").fetchall()
            handled = db.execute("SELECT kind AS \"group\", record_id AS id, schedule, MAX(slot) AS slot "
                                 "FROM notifications GROUP BY kind, record_id, schedule").fetchall()
            upcoming = self.calendar.call("upcoming", state, local.date().isoformat(), local.strftime("%H:%M"), handled)
            rows = [self._json(event, records.get((event["kind"], event["record_id"])), timestamp(now)) for event in events]
            return {"events": rows, "upcoming": upcoming, "today": local.date().isoformat(),
                    "time": local.strftime("%H:%M")}

    def claim(self):
        now = self.clock()
        current = timestamp(now)
        with self.connect() as db:
            ensure_tables(db)
            begin(db, write=True)
            state = workspace(db)
            settings = state.get("settings", {})
            if quiet_release(now, settings, workspace_zone(settings)) > now:
                return []
            records = self._records(state)
            db.row_factory = dict_row
            rows = db.execute("SELECT * FROM notifications WHERE shown_at IS NULL AND read_at IS NULL "
                              "AND dismissed_at IS NULL AND available_at<=? ORDER BY due_at DESC", (current,))
            ready = []
            for event in rows:
                record = records.get((event["kind"], event["record_id"]))
                item = self._json(event, record, current)
                if item["state"] not in ("delivered", "missed"):
                    continue
                db.execute("UPDATE notifications SET shown_at=? WHERE id=?", (current, event["id"]))
                ready.append(item)
                if len(ready) >= 20:
                    break
            return ready

    def acknowledge(self, event_id, dismiss=False):
        now = timestamp(self.clock())
        with self.connect() as db:
            ensure_tables(db)
            if dismiss:
                return bool(db.execute("UPDATE notifications SET read_at=COALESCE(read_at,?), "
                                       "dismissed_at=COALESCE(dismissed_at,?) WHERE id=?", (now, now, event_id)).rowcount)
            return bool(db.execute("UPDATE notifications SET read_at=COALESCE(read_at,?) WHERE id=?", (now, event_id)).rowcount)


def dict_row(cursor, row):
    return dict(zip((column[0] for column in cursor.description), row))
