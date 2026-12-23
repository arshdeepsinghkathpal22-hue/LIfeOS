"""Independent Edge probes against disposable LifeOS data."""
import re
from playwright.sync_api import expect, sync_playwright

import browser_acceptance


def check(url):
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel="msedge")
        page = browser.new_page(viewport={"width": 390, "height": 844})
        page.set_default_timeout(7000)
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(url)
        expect(page.get_by_role("button", name="Create account", exact=True)).to_be_visible()
        page.get_by_role("button", name="Create account", exact=True).click()
        page.get_by_label("Account name").fill("independent-qa")
        page.get_by_label("Password", exact=True).fill("disposable qa account password")
        page.get_by_role("button", name="Create account", exact=True).click()
        expect(page.get_by_role("heading", level=1)).to_contain_text("Good")

        page.get_by_role("button", name="Open menu").click()
        page.get_by_role("button", name="Responsibilities", exact=True).click()
        page.get_by_role("button", name=re.compile("New responsibility|Add responsibility")).first.click()
        modal = page.get_by_role("dialog")
        modal.get_by_label("Task title", exact=True).fill("Independent rapid-submit reminder")
        submit = modal.locator('button[type="submit"]')
        submit.evaluate("(button) => { button.click(); button.click(); }")
        expect(modal).to_have_count(0)
        expect(page.get_by_text("Independent rapid-submit reminder", exact=True)).to_have_count(1)
        page.route("**/api/health", lambda route: route.abort("internetdisconnected"))
        page.reload()
        expect(page.get_by_role("heading", name="Workspace unavailable")).to_be_visible()
        page.unroute("**/api/health")
        page.get_by_role("button", name="Try again", exact=True).click()
        expect(page.get_by_role("heading", level=1)).to_contain_text("Good")
        state = page.request.get(url + "/api/state").json()
        assert sum(task["title"] == "Independent rapid-submit reminder" for task in state["tasks"]) == 1

        for name, content in (
            ("Cancelled booking fixture.txt", "Flight ticket cancelled\nFlight departure: 2027-02-10 at 14:20\n<b>Booking evidence</b>"),
            ("Finished notes fixture.txt", "Lecture notes already completed: sorting algorithms"),
        ):
            page.locator(".mobcap").click()
            page.locator("#capture-file").set_input_files({
                "name": name, "mimeType": "text/plain", "buffer": content.encode(),
            })
            expect(modal.locator("#capture-text")).to_have_value(content)
            expect(modal.locator('.suggestion input[data-key="selected"]:checked')).to_have_count(0)
            if name.startswith("Cancelled"):
                page.route("**/api/files", lambda route: route.abort("internetdisconnected"))
                modal.get_by_role("button", name="Save for later").click()
                expect(page.locator("#toast")).to_contain_text("Connection to LifeOS was interrupted")
                expect(modal.locator("#capture-text")).to_have_value(content)
                assert page.request.get(url + "/api/state").json()["captures"] == []
                page.unroute("**/api/files")
            modal.get_by_role("button", name="Save for later").click()
            expect(modal).to_have_count(0)
        state = page.request.get(url + "/api/state").json()
        assert len(state["captures"]) == 2 and len(state["tasks"]) == 1 and state["events"] == []
        assert not errors, errors
        print("Mobile registration, rapid-submit, startup and upload recovery, cancelled booking and completed notes passed", flush=True)
        browser.close()


if __name__ == "__main__":
    browser_acceptance.check = check
    browser_acceptance.main()
