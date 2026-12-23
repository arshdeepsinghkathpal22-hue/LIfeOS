"""Measure isolated local API workloads using small synthetic records."""
import base64
import json
import os
import sqlite3
import sys
import tempfile
from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path
from statistics import median
from time import perf_counter

from fastapi.testclient import TestClient


def timed(operation, runs=5):
    durations = []
    for _ in range(runs):
        start = perf_counter()
        operation()
        durations.append(1000 * (perf_counter() - start))
    return round(median(durations), 2)


def main():
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    with tempfile.TemporaryDirectory(prefix="lifegraph-qa-load-") as directory:
        os.environ["LIFEGRAPH_DATA"] = directory
        os.environ["LIFEGRAPH_REQUIRE_ACCOUNT"] = "0"
        from server import app, notifications

        client = TestClient(app)
        payload = b"Synthetic load attachment"
        original = client.post("/api/files", json={
            "name": "fixture.txt", "data": base64.b64encode(payload).decode(),
        }).json()
        notifications.clock = lambda: datetime(2027, 1, 1, 9, tzinfo=UTC)
        try:
            for count in (10, 100, 500):
                captures = [{"id": f"doc-{i}", "name": f"Fixture {i}", "text": f"Amber falcon sample {i}",
                             "attachment": original, "created": "2027-01-01"} for i in range(count)]
                tasks = [{"id": f"task-{i}", "title": f"Synthetic reminder {i}", "status": "pending",
                          "enabled": True, "due": "2027-01-01", "dueTime": "09:00",
                          "source": captures[i % count]["id"]} for i in range(2 * count)]
                state = dict(captures=captures, tasks=tasks, transactions=[], obligations=[], payments=[],
                             events=[], contacts=[], settings={"reminderTimeZone": "UTC"})
                saved = client.put("/api/state", json=state)
                assert saved.status_code == 200, saved.text

                def load_state():
                    assert len(client.get("/api/state").json()["tasks"]) == 2 * count

                def search():
                    response = client.post("/api/search", json={"query": "Amber falcon"})
                    assert response.status_code == 200 and response.json()["results"]

                def download():
                    assert client.get("/api/files/" + original["id"]).content == payload

                result = {"documents": count, "reminders": count * 2, "state_ms": timed(load_state),
                          "search_ms": timed(search), "attachment_ms": timed(download),
                          "scheduler_tick_ms": timed(notifications.tick, 1)}
                with closing(sqlite3.connect(Path(directory) / "lifegraph.sqlite3")) as db:
                    result["persisted_occurrences"] = db.execute("SELECT count(*) FROM notifications").fetchone()[0]
                assert result["persisted_occurrences"] == 2 * count, result
                print(json.dumps(result), flush=True)
        finally:
            notifications.calendar.close()


if __name__ == "__main__":
    main()
