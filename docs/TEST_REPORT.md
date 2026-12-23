# LifeOS test report

All current-run acceptance records were synthetic. Browser runs created isolated workspaces and started the real FastAPI application and scheduler on ephemeral loopback ports.

## Commands and results

| Command | Expected | Actual |
| --- | --- | --- |
| `npm.cmd test` | Frontend, parsing, capture rules, responsibilities and action engine pass. | **63 passed, 0 failed.** Ran through the Windows command shim because PowerShell blocks the npm script. |
| `py -3 -m unittest discover -s tests -p 'test_*.py'` | Local API, SQLite, permissions, scheduler, search, and recognition tests pass. | **39 passed, 0 failed**, including a rerun with live Tesseract enabled. The Python environment emitted a Starlette TestClient deprecation warning about its HTTP client. |
| `py -3 tests/ocr_benchmark.py` | Measure the English and Hindi corpus through Tesseract and the LifeOS recognizer. | **Executed.** Tesseract 5.5.6 produced 15 edits in 492 reference characters. Purpose matched 10 of 10, date matched 9 of 9, and the one negative image created no suggestion. Perspective, handwriting-style English and Hindi accounted for the character errors. |
| `py -3 tests/browser_acceptance.py` | Actual account creation, OCR, action workflows and responsive checks. | Edge registered a local account and exercised whiteboard completion, bill settlement, partial and full refund reconciliation, and independent PDF deadline completion. Navigation and search passed at 360, 390, 430, 768, 1024, 1440 and 1920 px. The fixture checked document overflow and browser page errors. |
| `cmd.exe /d /c start.bat` | Reuse the project virtual environment, respect a configured port, and launch the application. | **Passed** with an isolated data directory and an unused custom port. The launcher printed the matching URL, served the frontend, and reported the scheduler, OCR and QR decoder active in the health endpoint. The test process was stopped afterward. |

The first browser run hit a test selector that matched both the Settings navigation item and the profile shortcut. Scoping the selector resolved it. The first bill assertion expected the lead time to schedule a new past occurrence. The rule clamps that date to today for a bill whose deadline is still ahead, so the fixture now tests that behavior and waits for delivery. The first OCR attempt could not identify installed language data. Setting `TESSDATA_PREFIX` to the workspace installation's `share/tessdata` directory resolved it. The unsuccessful attempts are excluded from the passing results.

The existing local Edge fixtures `security_search_rules_qa.py`, `money_qa.py`, `voice_qa.py`, `pdf_studio_qa.py`, and `capture_rule_followup_qa.py` also passed when run with `py -3 .lifegraph-qa/<fixture>`. They cover authenticated capture rules, OCR search, account and vault UI, QR scheduling and payment review, partial refunds, restart persistence, voice fallback and PDF editing.

## Acceptance evidence

| Case | Expected | Actual and remaining coverage |
| --- | --- | --- |
| 1. Whiteboard | Automatic notes, original and weekly recurrence. | Synthetic whiteboard OCR produced a seven-day responsibility in a new authenticated workspace. The original downloaded byte-for-byte, and the browser completed the responsibility. Controlled recurrence tests cover stopping after completion or cancellation. Physical camera remains open. |
| 2. Electricity bill | Extract amount and deadline, schedule, notify and settle. | Edge OCR read INR 820 and the due date from the screenshot, applied the configured lead time, and delivered an inbox occurrence. The browser recorded settlement. |
| 3. Test QR | Decode, schedule, notify and review safely. | The Edge money run covered synthetic QR scheduling and due-time payment review. The API verifies the unverified handoff and prevents replay. Provider authorization remains blocked by the external test environment. |
| 4. University PDF | Save three independent deadlines and the original. | Current authenticated Edge import saved exactly the three expected dates. The attachment downloaded byte-for-byte. The earlier integration browser run verified deadline correction and audit metadata. |
| 5. Refund | Preserve the outstanding balance after partial receipt and stop on full receipt. | Edge recognized a refund initiation screenshot, saved a pending three-day follow-up, recorded an independently confirmed partial receipt with INR 600 remaining, and recorded the final receipt with a zero balance and resolved status. The money fixture separately checked partial refund persistence across restart. |
| 6. Ordinary image | Store without an action. | Earlier Edge integration stored the synthetic image with no task. The current live OCR benchmark also matched the negative landscape case. |
| 7. Manual voice | Create, change, and complete without a document. | The Edge voice fixture created a new dated reminder, rescheduled a saved bill and completed a separate responsibility through confirmed commands. It exercised typed fallback and simulated speech. Live microphone and a full creation-to-completion walk-through on the same new record remain open. |
| 8. Duplicate bill | Reuse one obligation across source formats. | Edge imported a screenshot and PDF copy and kept one obligation. The JavaScript fixture adds synthetic photograph text. Upload retries and concurrent extraction are covered at the API layer. |
| 9. Restart | Preserve documents and schedules and recover missed alerts once. | Scheduler tests control time for downtime and restart. Earlier Edge money checks verified persisted drafts and partial refund data after server restart. |
| 10. Privacy | Separate accounts, files, payment state, search and notification ownership. | API tests used two accounts for reads, stale writes, search and notification ownership across restart. The responsive fixture registered a disposable account. |
| 11. Failure handling | Useful errors and safe retry. | Tests cover corrupt PDF rejection, invalid input, upload retries, network errors, stale account scope, and denied microphone fallback. Exhaustive interruption, physical permission and browser shutdown testing remains open. |

The POSIX launcher, live Web Push, real payment-provider authorization and real-device capture and speech remain outside the executed test scope. See the [integration report](INTEGRATION-TESTING.md) for earlier scenario outcomes and the manual checklist.
