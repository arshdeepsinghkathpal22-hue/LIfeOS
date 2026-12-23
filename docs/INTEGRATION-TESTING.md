# LifeOS integration testing

This run used synthetic records, isolated SQLite databases, and the existing FastAPI application. The automated browser checks ran in Edge at widths of 1440 and 390 px, with an additional 320 px voice run.

## Results

| Scenario | Expected | Observed and status | Remaining coverage |
| --- | --- | --- | --- |
| A. College whiteboard | Save the original and create a seven-day notes reminder that stops on completion or disablement. | **Partial pass.** Edge saved a simulated camera frame and created a weekly notes reminder from reviewed text. JavaScript tests covered completion and disablement. | Physical camera, live whiteboard OCR, and opening the source from a delivered reminder on a phone. |
| B. Electricity bill | Extract amount and deadline, schedule by preference, deliver, and record settlement. | **Partial pass.** Edge imported the screenshot, recognized corrected text, delivered an inbox notification, and recorded settlement. Rule tests checked custom lead time and reminder time. | Live screenshot OCR and OS delivery. |
| C. QR payment | Create a draft, review recipient and amount, and keep the handoff unverified. | **Partial pass.** Edge decoded a synthetic payment QR, scheduled a draft, and reached due-time review. Voice review passed with controlled input. The API tested the transition to unverified and refusal of a repeated handoff. | Installed provider launch and authorization with an approved test environment. |
| D. Multi-page notice | Create independent deadlines with source provenance. | **Partial pass.** Edge imported two PDF pages, saved two independent actions, and corrected one deadline. The changed schedule and reviewed document date agreed, and the original extracted date was retained. | Independent completion through the browser and scanned-page recognition with live OCR. |
| E. Pending refund | Schedule follow-ups, preserve partial receipts, and stop after full settlement. | **Partial pass.** Edge imported a synthetic refund PDF, recorded a partial receipt, and verified the remaining balance after restart. Automated rules and reconciliation covered follow-up and complete settlement. | Live screenshot OCR and full browser completion cycle. |
| F. Ordinary photo | Save a non-actionable image without a reminder. | **Pass with synthetic image.** Edge stored the image and found no linked task. | Physical-camera sample variation. |
| G. Voice and typed commands | Use existing records for creation, search, rescheduling, completion and clarification. | **Partial pass.** Edge exercised controlled speech, microphone denial, typed fallback, linked reminders and UPI review. JavaScript tests exercised command planning and ambiguity. | Live microphone and a browser walk-through of each command. |
| Persistence and scheduling | Preserve records, recover missed reminders, and avoid replay. | **Pass in automated scope.** SQLite, notification ownership and restart tests passed. Controlled-clock scheduler tests covered downtime, recurrence, snooze, rescheduling, quiet hours and daylight saving. | Device notification delivery with a closed browser and a real offline-and-reconnect session. |
| Duplicate prevention | Reuse matching actions and avoid repeating in-flight operations. | **Pass in automated scope.** Synthetic photo, screenshot and PDF text with the same bill reference reused one obligation. Upload retry, concurrent duplicate extraction, occurrence recovery and repeated handoff tests passed. | Extraction coalescing is in-flight only. Text from a different layout can produce additional review candidates, and weaker matches still require a decision. Cross-format source files can be distinct captures. |
| Ownership, search, and graph | Keep account data isolated and relationships tied to saved records. | **Pass in automated scope.** Two-account tests covered search, downloads, expiration, stale writes, and notification ownership across a scheduler restart. Relationship, deletion, and indexed OCR tests passed. | Exhaustive browser checks of every edit, delete and download control. |
| PDF exports | Preserve downloads and handle account changes, expiry, and interruptions. | **Pass.** Edge verified PDF Studio editing, download and split. JavaScript tests covered workspace headers, sign-in handling and network errors. API tests rejected stale workspace exports. | A live browser session-expiration and reconnect exercise for each export path. |

## Issue fixed

Image-to-PDF generation and PDF Studio exports used direct fetch calls while the rest of the API client attached the active workspace and handled sign-in and connection errors. Both binary exports now use the shared request path and still return downloadable blobs. The regression uses a synthetic PDF response and exercises expired authentication and an offline response. The API suite checks rejection of both exports with a stale workspace header.

## Automated run

- `npm.cmd test` passed 63 of 63 tests. The PowerShell npm script is disabled on this machine, so the Windows command shim ran the same package script.
- `py -3 -m unittest discover -s tests -p 'test_*.py' -v` passed 39 of 39 tests with the project test dependencies. The image OCR API test accepts a warning when Tesseract is unavailable. PDF text extraction and the mocked scanned-page and OCR-layer tests ran.
- Existing local Edge fixtures covered capture and bill settlement, PDF deadline correction, ordinary images, voice fallback, PDF Studio, QR scheduling, partial refunds and restart persistence. They used simulated device inputs where applicable.
- The in-app scheduler can persist occurrences while the local server runs and recover missed occurrences after it restarts. A closed browser needs configured Web Push for OS alerts. Push retries were tested with controlled transport. Live Web Push delivery remains unverified.

## Manual acceptance checklist

Use a disposable local workspace, synthetic files, and an approved test payment environment. Record each actual outcome alongside the browser, device and notification permission.

1. Photograph a synthetic classroom whiteboard, inspect OCR, enable the seven-day reminder, and open the original from its notification. Disable recurrence on one note and complete another. Check that both stop generating occurrences and only the completed note changes status.
2. Import the same numbered electricity bill as a photo, screenshot and PDF. Review the matched bill, check the configured reminder time, and confirm one obligation. Wait for its notification, snooze it, reopen the browser, then record settlement and verify that future follow-ups stop.
3. Scan a test UPI QR with a missing amount or time. Fill the missing fields and check that voice and button review show the same recipient and amount. In an approved provider test environment, exercise the external authorization handoff and check that the LifeOS draft stays unverified.
4. Import a two-page PDF with one deadline per page. Edit the first action, complete the second, and verify separately in the reminder list and from the original PDF.
5. Import a synthetic refund screenshot. Record a partial receipt with independent evidence, verify the remaining balance and follow-up, then close the balance and check that reminders stop.
6. Save an ordinary photo and confirm it appears with its original and no responsibility. Deny camera and microphone access, then retry through file import and typed commands. Try an unreadable image, corrupt PDF and unsupported QR.
7. Use voice to create, find, reschedule and complete records. Use a command matching two records and check that LifeOS asks for clarification before applying it.
8. Repeat with two accounts and separate browser profiles. Confirm search, downloads, notifications and mutations stay scoped to the signed-in account. Disconnect during upload and retry. Close the browser and restart the server across a scheduled occurrence, then check that the inbox receives it once. Exercise denied browser notifications and a configured Web Push subscription separately.

Acceptance remains open for live OCR, real-device capture and speech, provider authorization, configured Web Push, and a complete manual pass. No deployment or Android packaging was performed.
