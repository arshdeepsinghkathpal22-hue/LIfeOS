"""Check recovered automation, privacy and context controls in disposable Edge data."""
from playwright.sync_api import expect, sync_playwright

import browser_acceptance as fixture


def check(url):
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel="msedge")
        page = browser.new_page(viewport={"width": 1440, "height": 900})
        page.goto(url)
        page.get_by_role("button", name="Create account", exact=True).click()
        page.get_by_label("Account name").fill("recovery-controls")
        page.get_by_label("Password", exact=True).fill("synthetic recovery password")
        page.get_by_role("button", name="Create account", exact=True).click()
        modal = page.get_by_role("dialog")

        def state():
            return page.request.get(url + "/api/state").json()

        def nav(route):
            page.locator(f'.sidebar .nav[data-action="nav:{route}"]').click()

        nav("settings")
        page.get_by_role("button", name="Security and privacy").click()
        modal.get_by_label("Lock after inactivity", exact=True).select_option("5")
        modal.get_by_role("button", name="Save inactivity preference").click()
        expect(page.locator("#toast")).to_have_text("Inactivity preference saved")
        assert page.request.get(url + "/api/account").json()["idleMinutes"] == 5
        page.keyboard.press("Escape")
        page.reload()
        nav("settings")
        page.get_by_role("button", name="Security and privacy").click()
        expect(modal.get_by_label("Lock after inactivity", exact=True)).to_have_value("5")
        page.keyboard.press("Escape")

        fixture.import_capture(page, "Recovery lecture.txt", "text/plain", b"Lecture notes\nBFS and DFS")
        expect(modal.get_by_text("This rule can create a reminder automatically")).to_be_visible()
        modal.get_by_role("button", name="Save for later").click()
        expect(modal).to_have_count(0)
        capture = state()["captures"][0]
        nav("automations")
        page.get_by_role("button", name="Automation history").click()
        modal.get_by_role("button", name="Undo automatic reminder").click()
        modal.get_by_role("button", name="Confirm undo").click()
        expect(page.locator("#toast")).to_have_text("Automatic reminder undone")
        expect(modal.get_by_role("button", name="Undo automatic reminder")).to_have_count(0)
        result = state()
        assert result["tasks"][0]["status"] == "pending" and result["tasks"][0]["reminderDisabled"]
        assert result["captures"][0]["id"] == capture["id"]
        assert result["captures"][0]["automationRuns"][0]["status"] == "Undone"
        page.keyboard.press("Escape")

        nav("context")
        for name in ("Fixture office", "Fixture office annex"):
            page.get_by_role("button", name="New entity").click()
            modal.get_by_label("Name", exact=True).fill(name)
            modal.get_by_role("button", name="Save entity").click()
            expect(modal).to_have_count(0)
        annex, office = state()["entities"]
        page.get_by_role("button", name="New relationship").click()
        modal.get_by_label("From", exact=True).select_option("captures/" + capture["id"])
        modal.get_by_label("To", exact=True).select_option("entities/" + annex["id"])
        modal.get_by_label("Relationship", exact=True).fill("Example connection")
        modal.get_by_role("button", name="Save relationship").click()
        expect(modal).to_have_count(0)
        page.get_by_role("button", name="Merge matching entities").click()
        modal.get_by_label("Retain entity", exact=True).select_option(office["id"])
        modal.get_by_label("Merge from", exact=True).select_option(annex["id"])
        modal.get_by_role("checkbox").check()
        modal.get_by_role("button", name="Merge entities").click()
        expect(modal).to_have_count(0)
        result = state()
        assert len(result["entities"]) == 1 and annex["name"] in result["entities"][0]["aliases"]
        assert result["relationships"][0]["to"] == "entities/" + office["id"]
        page.get_by_role("button", name="Timeline", exact=True).click()
        expect(modal.get_by_role("button", name=capture["name"], exact=True)).to_be_visible()
        page.keyboard.press("Escape")
        page.get_by_role("button", name="Manage relationships").click()
        modal.get_by_role("button", name="Remove relationship").click()
        modal.get_by_role("button", name="Confirm removal").click()
        expect(modal).to_have_count(0)
        result = state()
        assert not result["relationships"] and result["captures"] and result["entities"]
        fixture.import_capture(page, "Office evidence.txt", "text/plain", b"Correspondence for Fixture office")
        expect(modal.locator("#capture-text")).to_have_value("Correspondence for Fixture office")
        modal.get_by_role("button", name="Save for later").click()
        expect(modal).to_have_count(0)
        nav("inbox")
        page.locator(".rowitem").filter(has_text="Office evidence.txt").get_by_role("button", name="Review").click()
        modal.get_by_role("button", name="Review suggested relationships").click()
        modal.get_by_role("button", name="Reject", exact=True).click()
        expect(modal).to_have_count(0)
        assert next(iter(state()["contextDecisions"].values()))["decision"] == "rejected"
        nav("context")
        page.get_by_role("button", name="Review decisions").click()
        modal.get_by_role("button", name="Undo review").click()
        expect(page.locator("#toast")).to_have_text("Review decision undone")
        assert not state()["contextDecisions"]
        print("Recovery controls passed: inactivity, automation undo, timeline, merge and relationship removal.")


if __name__ == "__main__":
    fixture.check = check
    fixture.main()
