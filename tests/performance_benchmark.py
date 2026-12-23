"""Measure a disposable live LifeOS workspace in Edge."""
import base64
import ctypes
import io
import json
import sqlite3
from datetime import UTC, datetime
from contextlib import closing
from pathlib import Path
from statistics import median
from time import perf_counter

import pymupdf
from PIL import Image, ImageDraw
from playwright.sync_api import expect, sync_playwright

import browser_acceptance


def measure(operation, runs=3):
    samples = []
    for _ in range(runs):
        start = perf_counter()
        operation()
        samples.append((perf_counter() - start) * 1000)
    return round(median(samples), 2)


def distribution(operation, runs=25):
    for _ in range(5):
        operation()
    samples = []
    for _ in range(runs):
        start = perf_counter()
        operation()
        samples.append((perf_counter() - start) * 1000)
    samples.sort()
    return {"median": round(median(samples), 2), "p95": round(samples[23], 2)}


def working_set():
    if not hasattr(ctypes, "windll"):
        return None
    kernel = ctypes.windll.kernel32
    kernel.GetCurrentProcess.restype = ctypes.c_void_p
    counters = (ctypes.c_size_t * 10)()
    counters[0] = ctypes.sizeof(counters)
    if ctypes.windll.psapi.GetProcessMemoryInfo(
        ctypes.c_void_p(kernel.GetCurrentProcess()), ctypes.byref(counters), ctypes.sizeof(counters)
    ):
        return round(counters[2] / 1048576, 2)
    return None


def encoded(name, data):
    return {"name": name, "data": base64.b64encode(data).decode()}


def check(url):
    from server import DATA, security, DB, notifications
    from lifegraph_security import current_workspace

    print(json.dumps({"startup_ms": round((perf_counter() - started) * 1000, 2)}), flush=True)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel="msedge", args=["--enable-precise-memory-info"])
        page = browser.new_page(viewport={"width": 1440, "height": 900}, reduced_motion="reduce")
        page.goto(url)
        page.get_by_role("button", name="Create account", exact=True).click()
        page.get_by_label("Account name").fill("benchmark")
        page.get_by_label("Password", exact=True).fill("synthetic benchmark password only")
        page.get_by_role("button", name="Create account", exact=True).click()
        expect(page.locator(".topbar")).to_be_visible()
        request = page.request

        def put(path, payload):
            response = request.put(url + path, data=payload)
            assert response.ok, response.text()
            return response.json()

        def post(path, payload):
            response = request.post(url + path, data=payload)
            assert response.ok, response.text()
            return response.json()

        image = Image.new("RGB", (1600, 900), "#efefde")
        ImageDraw.Draw(image).text((80, 100), "LECTURE NOTES: GRAPH TRAVERSAL", fill="black", font_size=60)
        with io.BytesIO() as png:
            image.save(png, "PNG")
            image_data = encoded("board.png", png.getvalue())
        with pymupdf.open() as pdf:
            for index in range(8):
                pdf.new_page().insert_text((50, 80), f"Synthetic reference page {index}")
            pdf_data = encoded("notice.pdf", pdf.tobytes())
        attachment = post("/api/files", image_data)
        preview = request.get(url + "/api/files/" + attachment["id"] + "?thumbnail=true")
        assert preview.ok, preview.text()
        print(json.dumps({
            "image_upload_ms": measure(lambda: post("/api/files", image_data)),
            "image_ocr_ms": measure(lambda: post("/api/extract", image_data), 1),
            "repeat_image_ocr_ms": measure(lambda: post("/api/extract", image_data)),
            "pdf_extract_ms": measure(lambda: post("/api/extract", pdf_data)),
            "original_image_bytes": len(base64.b64decode(image_data["data"])),
            "thumbnail_response_bytes": len(preview.body()),
            "repeat_thumbnail_ms": measure(lambda: request.get(url + "/api/files/" + attachment["id"] + "?thumbnail=true").body()),
        }), flush=True)

        for count in (10, 100, 500, 1000):
            captures = [{"id": f"doc-{i}", "name": f"Benchmark document {i}", "text": f"Amber falcon reference {i}",
                         "created": "2027-01-01", "attachment": attachment} for i in range(count)]
            tasks = [{"id": f"task-{i}", "title": f"Benchmark reminder {i}", "status": "pending",
                      "enabled": True, "due": "2030-01-01", "dueTime": "09:00",
                      "source": captures[i % count]["id"]} for i in range(count)]
            put("/api/state", dict(captures=captures, tasks=tasks, transactions=[], obligations=[],
                                  payments=[], events=[], contacts=[], settings={"reminderTimeZone": "UTC"}))

            def dashboard():
                page.reload()
                expect(page.get_by_role("heading", level=1)).to_contain_text("Good")

            def route(name, heading):
                page.locator(f'.sidebar .nav[data-action="nav:{name}"]').click()
                expect(page.get_by_role("heading", level=1)).to_contain_text(heading)

            dashboard_ms = measure(dashboard)
            inbox_ms = measure(lambda: route("inbox", "Smart Inbox"))
            inbox_nodes = page.locator("#app *").count()
            scroll_ms = page.evaluate("""async () => {
                const start = performance.now();
                for (let step = 0; step < 12; step++) {
                    window.scrollTo(0, step * 300);
                    await new Promise(requestAnimationFrame);
                }
                return +(performance.now() - start).toFixed(2);
            }""")
            graph_ms = measure(lambda: route("graph", "LifeConnect"))
            graph_nodes = page.locator("#app *").count()
            tasks_ms = measure(lambda: route("tasks", "Unfinished Business"))
            tasks_nodes = page.locator("#app *").count()
            browser_heap = page.evaluate("performance.memory?.usedJSHeapSize / 1048576 || null")
            [workspace] = security.workspaces()
            marker = current_workspace.set(workspace)
            try:
                database = security.workspace_file(workspace, DB)
                with closing(sqlite3.connect(database)) as db:
                    query_ms = measure(lambda: db.execute("SELECT payload FROM app_state WHERE id=1").fetchone(), 10)
                original_clock = notifications.clock
                notifications.clock = lambda: datetime(2029, 12, 31, 9, tzinfo=UTC)
                try:
                    scheduler_ms = distribution(notifications.tick)
                    notifications.clock = lambda: datetime(2030, 1, 1, 9, tzinfo=UTC)
                    def due_scheduler():
                        with closing(sqlite3.connect(database)) as db, db:
                            db.execute("DELETE FROM notifications")
                        notifications.tick()
                    due_scheduler_ms = distribution(due_scheduler)
                finally:
                    notifications.clock = original_clock
            finally:
                current_workspace.reset(marker)
            from server import state as state_response
            from starlette.requests import Request
            snapshot = request.get(url + "/api/state")
            validator = snapshot.headers.get("etag", '"no-validator"')
            condition = {"If-None-Match": validator}
            conditional = request.get(url + "/api/state", headers=condition)
            marker = current_workspace.set(workspace)
            try:
                # This request includes SQLite read, redaction and JSON encoding.
                response_build = distribution(lambda: state_response(Request({"type": "http", "headers": []}))
                                              if "etag" in snapshot.headers else state_response())
            finally:
                current_workspace.reset(marker)
            print(json.dumps({
                "state_bytes": len(snapshot.body()),
                "conditional_bytes": len(conditional.body()),
                "conditional_status": conditional.status,
                "conditional_ms": distribution(lambda: request.get(url + "/api/state", headers=condition)),
                "response_build_ms": response_build,
                "due_scheduler_with_reset_ms": due_scheduler_ms,
                "documents": count, "reminders": len(tasks), "dashboard_ms": dashboard_ms,
                "inbox_ms": inbox_ms, "inbox_dom_nodes": inbox_nodes, "scroll_12_frames_ms": scroll_ms,
                "graph_ms": graph_ms, "graph_dom_nodes": graph_nodes,
                "tasks_ms": tasks_ms, "tasks_dom_nodes": tasks_nodes,
                "state_ms": measure(lambda: request.get(url + "/api/state").json()),
                "search_ms": measure(lambda: post("/api/search", {"query": "Amber falcon"})),
                "sqlite_state_query_ms": query_ms, "idle_scheduler_tick_ms": scheduler_ms,
                "browser_js_heap_mib": round(browser_heap, 2) if browser_heap else None,
                "python_harness_and_server_working_set_mib": working_set(),
                "database_bytes": sum(path.stat().st_size for path in Path(DATA).rglob("*.sqlite3")),
            }), flush=True)
        browser.close()


if __name__ == "__main__":
    started = perf_counter()
    browser_acceptance.check = check
    browser_acceptance.main()
