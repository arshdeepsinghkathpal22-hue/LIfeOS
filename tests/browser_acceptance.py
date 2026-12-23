"""Run the authenticated responsive acceptance check with Playwright and Edge."""
import io
import os
import sys
import tempfile
import threading
import time
from datetime import date, timedelta
from pathlib import Path

import pymupdf
import uvicorn
from PIL import Image, ImageDraw, ImageFont
from playwright.sync_api import expect, sync_playwright


def fixture_image(text):
    image = Image.new("RGB", (1100, 460), "#f2f2df")
    ImageDraw.Draw(image).multiline_text(
        (80, 70), text, font=ImageFont.load_default(size=44), fill="#173053", spacing=18,
    )
    with io.BytesIO() as png:
        image.save(png, format="PNG")
        return png.getvalue()


def import_capture(page, name, mime, content):
    page.locator(".header-capture").click()
    page.locator("#capture-file").set_input_files({"name": name, "mimeType": mime, "buffer": content})


def check(url):
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel="msedge")
        page = browser.new_page(viewport={"width": 1440, "height": 900})
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(url)
        page.get_by_role("button", name="Create account", exact=True).click()
        page.get_by_label("Account name").fill("browser-fixture")
        page.get_by_label("Password", exact=True).fill("synthetic fixture password")
        page.get_by_role("button", name="Create account", exact=True).click()
        expect(page.locator(".topbar")).to_be_visible()

        modal = page.get_by_role("dialog")
        if page.request.get(url + "/api/health").json()["ocr"]:
            board = fixture_image("Lecture notes\nBFS and DFS")
            import_capture(page, "Synthetic whiteboard.png", "image/png", board)
            expect(modal.get_by_text("This rule can create a reminder automatically", exact=False)).to_be_visible()
            modal.get_by_role("button", name="Save for later").click()
            expect(modal).to_have_count(0)
            state = page.request.get(url + "/api/state").json()
            source = next(item for item in state["captures"] if item["name"] == "Synthetic whiteboard.png")
            [notes] = [task for task in state["tasks"] if task.get("source") == source["id"]]
            assert notes["kind"] == "notes" and notes["repeat"] == 7, notes
            assert page.request.get(url + "/api/files/" + source["attachment"]["id"]).body() == board
            page.locator('.sidebar .nav[data-action="nav:tasks"]').click()
            page.locator(f'[data-action="complete:{notes["id"]}"]:visible').click()
            expect(page.locator("#toast")).to_have_text("Completed")
            state = page.request.get(url + "/api/state").json()
            assert next(task for task in state["tasks"] if task["id"] == notes["id"])["status"] == "completed"
            print("Live image OCR, default seven-day notes and completion passed", flush=True)

            page.locator('.sidebar .nav[data-action="nav:automations"]').click()
            page.get_by_role("button", name="Capture rules", exact=True).click()
            modal.get_by_text("Unpaid bills and fees", exact=False).click()
            page.locator("#rule-bill-mode").select_option("automatic")
            page.locator("#rule-bill-lead").fill("3")
            page.locator("#rule-bill-time").fill("00:00")
            modal.get_by_role("button", name="Save rules", exact=True).click()
            expect(page.locator("#toast")).to_contain_text("Capture rules saved")
            modal.get_by_role("button", name="Close dialog").click()

            today = date.fromisoformat(page.evaluate("new Date().toLocaleDateString('sv-SE')"))
            due = today + timedelta(days=2)
            bill = f"Electricity bill\nBill number: ELEC-83142\nAmount due: INR 820\nDue date: {due}"
            import_capture(page, "Synthetic bill screenshot.png", "image/png", fixture_image(bill))
            expect(modal.get_by_text("This rule can create a reminder automatically", exact=False)).to_be_visible()
            modal.get_by_role("button", name="Save for later").click()
            expect(modal).to_have_count(0)
            state = page.request.get(url + "/api/state").json()
            [saved_bill] = [item for item in state["obligations"] if item.get("reference") == "ELEC-83142"]
            assert (saved_bill["amount"], saved_bill["due"], saved_bill["reminderStart"]) == (
                82000, str(due), str(today),
            ), saved_bill

            with pymupdf.open() as copy:
                copy.new_page().insert_text((40, 65), bill)
                pdf_copy = copy.tobytes()
            import_capture(page, "Synthetic bill copy.pdf", "application/pdf", pdf_copy)
            expect(modal.get_by_text("Existing action will be reused:", exact=False)).to_be_visible()
            modal.locator('.suggestion [data-key="selected"]').first.check()
            modal.get_by_role("button", name="Save & apply actions").click()
            expect(modal).to_have_count(0)
            state = page.request.get(url + "/api/state").json()
            assert [item["id"] for item in state["obligations"] if item.get("reference") == "ELEC-83142"] == [saved_bill["id"]]

            for _ in range(40):
                feed = page.request.get(url + "/api/notifications").json()
                if any(event["recordId"] == saved_bill["id"] for event in feed["events"]):
                    break
                time.sleep(0.5)
            else:
                raise AssertionError("Bill reminder did not reach the notification feed")
            page.locator(".topbar [data-action=notifications]").click()
            row = modal.locator(".unfinished-row").filter(has_text="Electricity bill")
            row.get_by_role("button", name="Confirm settlement").click(timeout=30000)
            modal.get_by_role("button", name="Mark resolved").click()
            expect(modal).to_have_count(0)
            state = page.request.get(url + "/api/state").json()
            assert next(item for item in state["obligations"] if item["id"] == saved_bill["id"])["status"] == "resolved"
            print("Bill screenshot OCR, configured schedule, PDF deduplication and inbox settlement passed", flush=True)

            refund = "Refund request\nRefund status: Initiated\nMerchant: Synthetic Hotel\nAmount: INR 1000"
            import_capture(page, "Synthetic refund screenshot.png", "image/png", fixture_image(refund))
            suggestion = modal.locator(".suggestion").filter(has_text="Refund / receivable")
            suggestion.locator('[data-key="selected"]').check()
            modal.get_by_role("button", name="Save & apply actions").click()
            expect(modal).to_have_count(0)
            state = page.request.get(url + "/api/state").json()
            source = next(item for item in state["captures"] if item["name"] == "Synthetic refund screenshot.png")
            [receivable] = [item for item in state["obligations"] if item.get("source") == source["id"]]
            assert (receivable["amount"], receivable["repeat"], receivable["status"]) == (100000, 3, "pending")

            for amount, balance in ((400, 60000), (600, 0)):
                name = f"Synthetic refund credit {amount}.pdf"
                with pymupdf.open() as receipt:
                    receipt.new_page().insert_text(
                        (40, 65), f"Refund received INR {amount}\nMerchant: Synthetic Hotel\nReference: QA-REF-{amount}",
                    )
                    evidence = receipt.tobytes()
                import_capture(page, name, "application/pdf", evidence)
                expect(modal.get_by_text("Possible completion evidence.", exact=False)).to_be_visible()
                modal.get_by_role("button", name="Save for later").click()
                expect(modal).to_have_count(0)
                page.get_by_role("button", name="Search your life").click()
                page.locator("#search-input").fill(name)
                page.locator("#search-results").get_by_role("button", name=name, exact=False).click()
                page.get_by_role("button", name="Open document").click()
                page.get_by_role("button", name="Review repayment").click()
                expect(page.locator("#context-repayment [name=amount]")).to_have_value(str(amount))
                page.locator("#context-repayment [name=confirmed]").check()
                page.get_by_role("button", name="Record manual repayment").click()
                expect(modal).to_have_count(0)
                state = page.request.get(url + "/api/state").json()
                current = next(item for item in state["obligations"] if item["id"] == receivable["id"])
                assert (current["amount"], current["status"]) == (balance, "pending" if balance else "resolved"), current
            print("Refund screenshot OCR, recurring follow-up and partial/full reconciliation passed", flush=True)
        else:
            print("Skipped live image workflows because Tesseract is unavailable", flush=True)

        first = date.today() + timedelta(days=21)
        deadlines = [first + timedelta(days=offset) for offset in (0, 5, 10)]
        with pymupdf.open() as notice:
            for label, due in zip(("Assignment due", "Exam date", "Assignment submission deadline"), deadlines):
                notice.new_page().insert_text((40, 65), f"{label}: {due}")
            document = notice.tobytes()
        import_capture(page, "Synthetic university notice.pdf", "application/pdf", document)
        expect(modal.locator(".suggestion").first).to_be_visible()
        modal.get_by_role("button", name="Save & apply actions").click()
        expect(modal).to_have_count(0)
        state = page.request.get(url + "/api/state").json()
        source = next(item for item in state["captures"] if item["name"] == "Synthetic university notice.pdf")
        actions = [task for task in state["tasks"] if task.get("source") == source["id"]]
        assert sorted(task["due"] for task in actions) == list(map(str, deadlines)), actions
        assert page.request.get(url + "/api/files/" + source["attachment"]["id"]).body() == document
        page.locator('.sidebar .nav[data-action="nav:tasks"]').click()
        page.locator(f'[data-action="complete:{actions[0]["id"]}"]:visible').click()
        expect(page.locator("#toast")).to_have_text("Completed")
        state = page.request.get(url + "/api/state").json()
        statuses = {task["id"]: task["status"] for task in state["tasks"]}
        assert [statuses[task["id"]] for task in actions] == ["completed", "pending", "pending"]
        print("Three university PDF deadlines, independent completion and original attachment passed", flush=True)

        for width in (360, 390, 430, 768, 1024, 1440, 1920):
            page.set_viewport_size({"width": width, "height": 900})
            for route, heading in (
                ("home", "Good"), ("inbox", "Smart Inbox"), ("tasks", "Unfinished Business"),
                ("payments", "LifePay"), ("graph", "LifeConnect"), ("settings", "Settings"),
            ):
                link = page.locator(f'.sidebar .nav[data-action="nav:{route}"]')
                menu = page.locator('.topbar [data-action="menu"]')
                if menu.is_visible():
                    menu.click()
                link.click()
                expect(page.get_by_role("heading", level=1)).to_contain_text(heading)
                assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), (width, route)
            page.get_by_role("button", name="Search your life").click()
            expect(page.locator("#search-input")).to_be_focused()
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), (width, "search")
            page.keyboard.press("Escape")
            print(f"Responsive routes and search passed at {width}px", flush=True)
        state = page.request.get(url + "/api/state").json()
        state["obligations"].extend({
            "id": f"benchmark-bill-{index}", "title": f"Synthetic follow-up {index:02}",
            "status": "pending", "direction": "outgoing", "amount": 100,
        } for index in range(35))
        saved = page.request.put(url + "/api/state", data=state)
        assert saved.ok, saved.text()
        page.reload()
        page.locator('.sidebar [data-action="nav:money"]').click()
        expect(page.get_by_role("navigation", name="Result pages")).to_be_visible()
        expect(page.locator("main .rowitem")).to_have_count(30)
        page.get_by_role("button", name="Next page").click()
        expect(page.get_by_role("button", name="Previous page")).to_be_visible()
        assert 0 < page.locator("main .rowitem").count() < 30
        page.get_by_role("button", name="Previous page").click()
        expect(page.locator("main .rowitem")).to_have_count(30)
        page.locator('.sidebar [data-action="nav:settings"]').click()
        page.get_by_role("button", name="Storage usage").click()
        expect(page.get_by_text("saved documents", exact=False)).to_be_visible()
        page.get_by_role("button", name="Clear temporary processing cache").click()
        page.get_by_role("button", name="Confirm clearing cache").click()
        expect(page.get_by_text("0 temporary OCR entries", exact=False)).to_be_visible()
        print("Financial pagination and confirmed storage cache cleanup passed", flush=True)
        page.evaluate("async () => (await import('/js/api.js')).api('/state')")
        with page.expect_response(lambda response: response.url.endswith("/api/state")) as unchanged:
            state_count = page.evaluate("async () => (await (await import('/js/api.js')).api('/state')).obligations.length")
        assert unchanged.value.status == 304
        assert state_count == len(state["obligations"])
        print("Conditional state read reused the complete snapshot", flush=True)
        assert not errors, errors
        browser.close()


def main():
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    with tempfile.TemporaryDirectory(prefix="lifegraph-browser-") as data:
        os.environ["LIFEGRAPH_DATA"] = data
        os.environ["LIFEGRAPH_REQUIRE_ACCOUNT"] = "1"
        from server import app

        server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=0, log_level="error"))
        thread = threading.Thread(target=server.run, daemon=True)
        thread.start()
        try:
            for _ in range(100):
                if server.started:
                    break
                time.sleep(0.1)
            assert server.started, "Local LifeOS server did not start"
            port = server.servers[0].sockets[0].getsockname()[1]
            check(f"http://127.0.0.1:{port}")
        finally:
            server.should_exit = True
            thread.join(timeout=15)


if __name__ == "__main__":
    main()
