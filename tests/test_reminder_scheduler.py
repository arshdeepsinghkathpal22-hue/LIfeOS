import base64
import json
import sqlite3
import tempfile
import unittest
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from notification_push import WebPush, check_endpoint
from reminder_scheduler import Notifications, local_instant, validate_preferences


class Scheduler(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.db = Path(self.folder.name) / "test.sqlite3"
        self.now = datetime(2027, 1, 10, 9, tzinfo=UTC)
        self.service = Notifications(self.connect, lambda: self.now)
        self.state = {"tasks": [], "payments": [], "obligations": [], "settings": {"reminderTimeZone": "UTC"}}

    def tearDown(self):
        self.service.calendar.close()
        self.folder.cleanup()

    @contextmanager
    def connect(self):
        db = sqlite3.connect(self.db)
        try:
            with db:
                db.execute("CREATE TABLE IF NOT EXISTS app_state(id INTEGER PRIMARY KEY, payload TEXT)")
                yield db
        finally:
            db.close()

    def save(self):
        with self.connect() as db:
            db.execute("INSERT OR REPLACE INTO app_state VALUES(1,?)", (json.dumps(self.state),))

    def task(self, title, due, **extra):
        result = {"id": title, "title": title, "status": "pending", "enabled": True, "due": due, "dueTime": "09:00", **extra}
        self.state["tasks"].append(result)
        return result

    def tick(self, value):
        self.now = datetime.fromisoformat(value).replace(tzinfo=UTC)
        self.service.tick()
        return self.service.feed()

    def test_idle_tick_reuses_scan_only_for_unchanged_minute_and_payload(self):
        from unittest.mock import patch

        self.task("Future", "2027-01-11")
        self.save()
        with patch.object(self.service.calendar, "call", wraps=self.service.calendar.call) as call:
            self.service.tick()
            self.service.tick()
            self.assertEqual(call.call_count, 1)
            self.task("Due now", "2027-01-10")
            self.save()
            self.service.tick()
            self.assertEqual(call.call_count, 2)
        self.assertEqual([row["title"] for row in self.service.feed()["events"]], ["Due now"])
        self.assertEqual(len(self.tick("2027-01-11T09:00")["events"]), 2)

    def test_one_time_restart_acknowledgment_and_untouched_workspace(self):
        notes = self.task("Board notes", "2027-01-10", source="whiteboard-a")
        self.save()
        self.assertFalse(self.tick("2027-01-10T08:59")["events"])
        first = self.tick("2027-01-10T09:00")["events"][0]
        self.assertEqual((first["state"], first["source"]), ("delivered", "whiteboard-a"))
        self.assertEqual(self.service.claim()[0]["id"], first["id"])
        self.assertEqual(self.service.claim(), [])
        self.service.calendar.close()
        self.service = Notifications(self.connect, lambda: self.now)
        self.assertEqual(len(self.tick("2027-01-11T09:00")["events"]), 1)
        self.assertEqual(self.service.claim(), [])
        self.assertTrue(self.service.acknowledge(first["id"], dismiss=True))
        self.assertEqual(self.service.feed()["events"][0]["state"], "dismissed")
        with self.connect() as db:
            self.assertEqual(json.loads(db.execute("SELECT payload FROM app_state").fetchone()[0])["tasks"][0], notes)

    def test_weekly_year_boundary_and_monthly_leap_day(self):
        weekly = self.task("Year-boundary board", "2027-12-31", repeat=7)
        self.task("Month-end follow-up", "2028-01-31", automation={"recurrence": "monthly"})
        self.save()
        self.assertFalse(self.tick("2027-12-31T08:59")["events"])
        first = self.tick("2027-12-31T09:00")["events"]
        self.assertEqual([event["slot"] for event in first], ["2027-12-31"])
        self.assertEqual(len(self.tick("2027-12-31T09:01")["events"]), 1)
        self.assertIn("2028-01-07", {event["slot"] for event in self.tick("2028-01-07T09:00")["events"]})
        weekly["enabled"] = False
        self.save()
        feed = self.tick("2028-02-29T09:00")
        self.assertIn("2028-02-29", {event["slot"] for event in feed["events"]})
        self.assertFalse(any(event["slot"] > "2028-01-07" for event in feed["events"]
                             if event["recordId"] == weekly["id"]))
        self.assertEqual(weekly["status"], "pending")

    def test_daily_weekly_monthly_custom_and_downtime(self):
        self.task("Daily", "2027-01-01", repeat=1)
        weekly = self.task("Weekly", "2027-01-01", repeat=7)
        self.task("Monthly", "2027-01-31", automation={"recurrence": "monthly"})
        self.task("Custom", "2027-01-01", repeat=3)
        self.save()
        recovered = self.tick("2027-03-01T08:00")
        occurrences = {event["title"]: event["slot"] for event in recovered["events"]}
        self.assertEqual(occurrences, {"Daily": "2027-02-28", "Weekly": "2027-02-26",
                                       "Monthly": "2027-02-28", "Custom": "2027-02-27"})
        self.assertTrue(all(event["state"] == "missed" for event in recovered["events"]))
        upcoming = {item["id"]: item["slot"] for item in recovered["upcoming"]}
        self.assertEqual(upcoming, {"Daily": "2027-03-01", "Weekly": "2027-03-05",
                                    "Monthly": "2027-03-31", "Custom": "2027-03-02"})
        weekly["status"] = "cancelled"
        self.state["tasks"][0]["status"] = "completed"
        self.save()
        later = self.tick("2027-03-05T09:00")
        self.assertEqual([event["state"] for event in later["events"] if event["title"] == "Weekly"], ["cancelled"])
        self.assertEqual([event["state"] for event in later["events"] if event["title"] == "Daily"], ["completed"])
        self.assertEqual({event["title"] for event in self.service.claim()}, {"Monthly", "Custom"})

    def test_deadline_escalation_snooze_and_reschedule_share_original_schedule(self):
        bill = {"id": "bill", "title": "Electric bill", "status": "pending", "due": "2027-01-17",
                "reminderStart": "2027-01-16", "reminderTime": "09:00", "deadlineOffsets": [-7, -1, 0, 1]}
        self.state["obligations"].append(bill)
        self.save()
        first = self.tick("2027-01-10T09:00")["events"][0]
        self.assertEqual(first["reason"], "deadline")
        bill["snoozedUntil"] = "2027-01-12"
        self.save()
        deferred = self.tick("2027-01-11T09:00")
        self.assertEqual(deferred["events"][0]["state"], "snoozed")
        self.assertIn({"group": "obligations", "id": "bill", "slot": "2027-01-12", "time": "09:00", "state": "snoozed"}, deferred["upcoming"])
        self.assertFalse(self.service.claim())
        self.assertEqual(self.tick("2027-01-12T09:00")["events"][0]["reason"], "snoozed")
        self.tick("2027-01-16T09:00")
        results = self.tick("2027-01-17T09:00")["events"]
        self.assertEqual([item["slot"] for item in results], ["2027-01-17", "2027-01-16", "2027-01-12", "2027-01-10"])
        bill["reminderStart"] = "2027-01-20"
        self.save()
        self.assertEqual(len(self.tick("2027-01-17T09:00")["events"]), 4)
        bill["status"] = "resolved"
        self.save()
        self.assertEqual(len(self.tick("2027-01-18T09:00")["events"]), 4)

    def test_quiet_hours_timezone_and_daylight_saving(self):
        self.state["settings"].update(reminderTimeZone="Asia/Kolkata", quietStart="22:00", quietEnd="07:00")
        self.task("Quiet document", "2027-01-10", dueTime="22:30")
        self.save()
        event = self.tick("2027-01-10T17:00")["events"][0]
        self.assertEqual((event["state"], event["dueAt"], event["availableAt"]),
                         ("scheduled", "2027-01-10T17:00:00+00:00", "2027-01-11T01:30:00+00:00"))
        self.assertFalse(self.service.claim())
        self.assertEqual(self.tick("2027-01-11T01:30")["events"][0]["state"], "delivered")
        self.assertEqual(len(self.service.claim()), 1)
        ny = ZoneInfo("America/New_York")
        self.assertEqual(local_instant("2027-03-14", "02:30", ny).isoformat(), "2027-03-14T07:30:00+00:00")
        self.assertEqual(local_instant("2027-11-07", "01:30", ny).isoformat(), "2027-11-07T05:30:00+00:00")
        for invalid in ({"reminderTimeZone": "not/a/zone"}, {"quietStart": "09:00"}, {"deadlineOffsets": [-1, -1]},
                        {"defaultSnoozeDays": 0}):
            with self.assertRaises(ValueError):
                validate_preferences(invalid)

    def test_optional_push_retry_and_expired_subscription_use_persistent_claims(self):
        push = WebPush(self.service)
        push.public_key = "fixture"
        endpoint = "https://fcm.googleapis.com/fcm/send/synthetic-fixture"
        b64 = lambda data: base64.urlsafe_b64encode(data).decode().rstrip("=")
        subscription = {"endpoint": endpoint, "keys": {"p256dh": b64(b"\x04" + bytes(64)), "auth": b64(bytes(16))}}
        push.subscribe(subscription)
        self.task("Synthetic notification", "2027-01-10")
        self.save()
        self.tick("2027-01-10T09:00")
        first = push.claim()
        self.assertEqual(first["endpoint"], endpoint)
        self.assertIsNone(push.claim())
        push.finish(first, 503)
        self.assertIsNone(push.claim())
        self.tick("2027-01-10T09:02")
        retried = push.claim()
        self.assertEqual((retried["id"], retried["attempts"]), (first["id"], 2))
        push.finish(retried, 410)
        self.assertFalse(push.info(endpoint)["registered"])
        for invalid in ("http://fcm.googleapis.com/fixture", "https://example.invalid/fixture",
                        "https://fcm.googleapis.com:444/fixture"):
            with self.assertRaises(ValueError):
                check_endpoint(invalid)
