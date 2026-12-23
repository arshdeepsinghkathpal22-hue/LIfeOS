"""Optional Web Push delivery. The local inbox works without a push provider."""
import base64
from database import begin
import binascii
import json
import os
import re
from datetime import timedelta
from pathlib import Path
from urllib.parse import urlsplit

from reminder_scheduler import describe_event, dict_row, ensure_tables, quiet_release, timestamp, workspace, workspace_zone

MAX_ATTEMPTS = 4
TTL = 6 * 60 * 60


def decode_key(value, size):
    if not isinstance(value, str) or not re.fullmatch(r"[A-Za-z0-9_-]+={0,2}", value):
        raise ValueError("Invalid subscription key.")
    try:
        raw = base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))
    except (ValueError, binascii.Error) as error:
        raise ValueError("Invalid subscription key.") from error
    if len(raw) != size:
        raise ValueError("Invalid subscription key.")
    return raw


def check_endpoint(value):
    if not isinstance(value, str) or not 1 <= len(value) <= 2048 or any(char.isspace() for char in value) or "\\" in value:
        raise ValueError("Invalid push endpoint.")
    parsed = urlsplit(value)
    host = parsed.hostname or ""
    provider = (host in ("fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com") or
                host.endswith((".notify.windows.com", ".push.apple.com")))
    if (parsed.scheme != "https" or not provider or parsed.port not in (None, 443) or parsed.username is not None
            or parsed.password is not None or not parsed.path.startswith("/") or parsed.fragment):
        raise ValueError("This browser push provider is unsupported.")
    return value


def validated_subscription(data):
    endpoint = check_endpoint(data.get("endpoint"))
    keys = data.get("keys")
    if not isinstance(keys, dict) or decode_key(keys.get("p256dh"), 65)[0] != 4:
        raise ValueError("Invalid subscription public key.")
    decode_key(keys.get("auth"), 16)
    return {"endpoint": endpoint, "keys": {key: keys[key] for key in ("p256dh", "auth")}}


class WebPush:
    def __init__(self, notifications):
        self.notifications = notifications
        self.public_key = ""
        self.private_file = os.environ.get("LIFEGRAPH_VAPID_PRIVATE_KEY_FILE", "")
        self.subject = os.environ.get("LIFEGRAPH_VAPID_SUBJECT", "")
        self.problem = "The local server has no Web Push configuration."
        if not self.private_file or not self.subject:
            return
        try:
            from pywebpush import webpush
            from cryptography.hazmat.primitives import serialization
            from cryptography.hazmat.primitives.asymmetric import ec
            if not re.fullmatch(r"mailto:[^@\s]+@[^@\s]+\.[^@\s]+", self.subject):
                raise ValueError("Invalid VAPID contact.")
            key = serialization.load_pem_private_key(Path(self.private_file).read_bytes(), password=None)
            if not isinstance(key, ec.EllipticCurvePrivateKey) or not isinstance(key.curve, ec.SECP256R1):
                raise ValueError("Invalid VAPID key.")
            raw = key.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
            self.public_key = base64.urlsafe_b64encode(raw).decode().rstrip("=")
            self.problem = ""
        except (ImportError, ValueError, OSError, TypeError):
            self.problem = "Check the optional push library, VAPID key file, and mailto contact."

    def info(self, endpoint=""):
        result = {"configured": bool(self.public_key), "publicKey": self.public_key, "message": self.problem, "registered": False}
        if endpoint:
            endpoint = check_endpoint(endpoint)
            with self.notifications.connect() as db:
                ensure_tables(db)
                result["registered"] = db.execute("SELECT 1 FROM push_subscriptions WHERE endpoint=?", (endpoint,)).fetchone() is not None
                last = db.execute("SELECT status FROM push_deliveries WHERE endpoint=? AND status IN ('accepted','failed') "
                                  "ORDER BY next_at DESC LIMIT 1", (endpoint,)).fetchone()
                result["lastDelivery"] = last[0] if last else None
        return result

    def subscribe(self, data):
        if not self.public_key:
            raise ValueError(self.problem)
        subscription = validated_subscription(data)
        endpoint = subscription["endpoint"]
        with self.notifications.connect() as db:
            ensure_tables(db)
            begin(db, write=True)
            count = db.execute("SELECT COUNT(*) FROM push_subscriptions WHERE endpoint!=?", (endpoint,)).fetchone()[0]
            if count >= 12:
                raise ValueError("Remove an existing browser subscription before adding another.")
            db.execute("INSERT INTO push_subscriptions(endpoint,data,created_at) VALUES(?,?,?) "
                       "ON CONFLICT(endpoint) DO UPDATE SET data=excluded.data",
                       (endpoint, json.dumps(subscription), timestamp(self.notifications.clock())))

    def unsubscribe(self, endpoint):
        with self.notifications.connect() as db:
            ensure_tables(db)
            endpoint = check_endpoint(endpoint)
            db.execute("DELETE FROM push_subscriptions WHERE endpoint=?", (endpoint,))
            db.execute("DELETE FROM push_deliveries WHERE endpoint=?", (endpoint,))

    def claim(self):
        now = self.notifications.clock()
        current = timestamp(now)
        with self.notifications.connect() as db:
            ensure_tables(db)
            begin(db, write=True)
            state = workspace(db)
            settings = state.get("settings", {})
            if quiet_release(now, settings, workspace_zone(settings)) > now:
                return None
            records = self.notifications._records(state)
            db.row_factory = dict_row
            rows = db.execute("""
                SELECT n.*, s.endpoint, s.data, COALESCE(d.attempts,0) AS attempts
                FROM notifications n JOIN push_subscriptions s ON s.created_at<=n.created_at
                LEFT JOIN push_deliveries d ON d.notification_id=n.id AND d.endpoint=s.endpoint
                WHERE n.available_at BETWEEN ? AND ? AND n.read_at IS NULL AND n.dismissed_at IS NULL
                AND (d.status IS NULL OR (d.status IN ('sending','retry') AND d.next_at<=? AND d.attempts<?))
                ORDER BY n.available_at, n.id, s.endpoint
            """, (current - TTL, current, current, MAX_ATTEMPTS))
            for item in rows:
                record = records.get((item["kind"], item["record_id"]))
                if describe_event(item, record, current) not in ("delivered", "missed"):
                    continue
                item["attempts"] += 1
                db.execute("""INSERT INTO push_deliveries VALUES(?,?,?,?,?)
                           ON CONFLICT(notification_id,endpoint) DO UPDATE SET
                           attempts=excluded.attempts,next_at=excluded.next_at,status=excluded.status""",
                           (item["id"], item["endpoint"], item["attempts"], current + 60, "sending"))
                return item
        return None

    def deliver(self, item):
        import requests
        from pywebpush import WebPushException, webpush

        class NoRedirectSession(requests.Session):
            def request(self, method, url, **kwargs):
                check_endpoint(url)
                kwargs["allow_redirects"] = False
                return super().request(method, url, **kwargs)

        try:
            subscription = validated_subscription(json.loads(item["data"]))
            with NoRedirectSession() as session:
                response = webpush(subscription_info=subscription, data=json.dumps({"id": item["id"]}),
                                   vapid_private_key=self.private_file, vapid_claims={"sub": self.subject},
                                   ttl=TTL, timeout=5, requests_session=session)
            return response.status_code
        except WebPushException as error:
            return error.response.status_code if error.response is not None else 503
        except requests.RequestException:
            return 503
        except (ValueError, OSError):
            return 400

    def finish(self, item, status):
        if status in (404, 410):
            self.unsubscribe(item["endpoint"])
            return
        now = self.notifications.clock()
        retry = (status in (408, 429) or status >= 500) and item["attempts"] < MAX_ATTEMPTS
        result = "accepted" if 200 <= status < 300 else "retry" if retry else "failed"
        next_at = timestamp(now + timedelta(minutes=2 ** item["attempts"])) if retry else timestamp(now)
        with self.notifications.connect() as db:
            db.execute("UPDATE push_deliveries SET status=?,next_at=? WHERE notification_id=? AND endpoint=? AND attempts=?",
                       (result, next_at, item["id"], item["endpoint"], item["attempts"]))

    def pump(self):
        if not self.public_key:
            return
        with self.notifications.connect() as db:
            ensure_tables(db)
            if not db.execute("SELECT 1 FROM push_subscriptions LIMIT 1").fetchone():
                return
        for _ in range(4):
            item = self.claim()
            if not item:
                break
            self.finish(item, self.deliver(item))
