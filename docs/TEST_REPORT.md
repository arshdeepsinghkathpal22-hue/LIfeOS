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

## Prompt 21 performance comparison

Run `python tests/performance_benchmark.py` with Python 3.11 or later and the dependencies in the setup guide. This comparison used Python 3.14 and Edge on Windows. Both runs used the same benchmark script, a fresh loopback workspace, synthetic data, linked reminders, and a shared synthetic image fixture. The baseline source was `f90004e`. Each cell shows baseline / optimized. Times are milliseconds. Startup is one observation per build. Other timings are benchmark medians except for browser heap, which is a point-in-time reading.

| Metric | 100 documents and reminders | 500 documents and reminders | 1,000 documents and reminders |
| --- | ---: | ---: | ---: |
| Dashboard reload | 111.21 / 87.78 | 109.61 / 114.15 | 99.31 / 109.20 |
| Inbox navigation | 36.72 / 35.70 | 42.60 / 40.48 | 33.13 / 35.44 |
| Responsibilities navigation | 36.52 / 46.30 | 48.15 / 49.61 | 27.73 / 49.36 |
| Graph navigation | 33.86 / 47.70 | 44.99 / 34.74 | 30.34 / 38.40 |
| State API | 14.68 / 12.90 | 28.15 / 22.91 | 36.01 / 60.59 |
| Search API | 12.90 / 14.57 | 15.73 / 12.66 | 13.12 / 22.86 |
| Idle scheduler tick | 5.12 / 2.87 | 14.26 / 9.31 | 8.68 / 17.79 |
| Browser JS heap, MiB | 14.53 / 11.78 | 23.27 / 17.59 | 25.69 / 16.40 |
| SQLite bytes | 348,160 / 348,160 | 774,144 / 774,144 | 1,261,568 / 1,261,568 |

Startup was 832.48 / 898.75 ms. Inbox and responsibility DOM size stayed at 244 and 408 nodes respectively across these workloads because the baseline already paginated them. A repeat thumbnail request measured 20.51 / 12.36 ms and returned 1,097 bytes for an 18,134-byte image. The first image extraction request took 76.68 / 94.41 ms and repeat requests took 56.85 / 83.55 ms. Tesseract was unavailable, so these are endpoint timings. The API regression checks extraction reuse, invalidation and retry behavior with a controlled worker.

Latency results vary by workload. These runs do not establish an overall speedup. The full workspace API still sends its complete compatibility payload, and the scheduler still computes candidates from stored responsibilities. The synthetic scheduler benchmark checks idle ticks with future reminders.

## Prompt 21 storage behavior

Settings shows the saved document count, attachment bytes by media type, SQLite workspace allocation, cached thumbnail bytes and the serialized size of temporary OCR results. SQLite allocation includes attachments and free pages. The attachment subtotal should not be added to it. Account database files and separate SQLite journal files are outside this measurement. Imported and generated PDFs share a media-type total because older records lack reliable generation provenance. Thumbnails use a bounded, workspace-scoped memory cache. The server checks attachment access and content before serving a cached preview. Browser, runtime and temporary OCR memory can differ from serialized size.

Clearing temporary thumbnails and OCR results requires confirmation. The workspace keeps its original files, protected documents and records. The public release still requires its own source review and fresh-clone validation.

## Prompt 21 final benchmark

The same synthetic Edge harness ran against `b22c442` and the final build. Timing pairs are baseline / final in milliseconds. Conditional API, response construction and scheduler timings use five warm-ups and 25 measured samples. The due-work measurement includes deleting synthetic occurrence rows before each sample, then scheduling the due reminders. Response construction includes the SQLite read, redaction and JSON serialization.

| Metric | 100 documents and reminders | 500 documents and reminders | 1,000 documents and reminders |
| --- | ---: | ---: | ---: |
| Conditional response body bytes | 33,677 / 0 | 170,477 / 0 | 341,477 / 0 |
| Conditional request median | 7.20 / 4.80 | 17.54 / 6.98 | 33.15 / 7.23 |
| Conditional request p95 | 8.18 / 6.25 | 26.58 / 11.59 | 44.00 / 9.40 |
| Full response construction median | 4.29 / 4.35 | 13.68 / 11.92 | 19.67 / 27.74 |
| Full state request median | 8.53 / 8.11 | 35.13 / 25.35 | 36.64 / 36.54 |
| Idle scheduler median | 2.08 / 1.14 | 4.96 / 1.50 | 13.03 / 1.95 |
| Idle scheduler p95 | 3.36 / 1.34 | 7.87 / 1.85 | 18.11 / 2.26 |
| Due scheduler median | 11.06 / 10.56 | 20.55 / 20.64 | 48.48 / 37.14 |
| Due scheduler p95 | 13.31 / 11.68 | 27.46 / 23.61 | 59.22 / 57.55 |
| Search median | 9.24 / 9.16 | 16.51 / 12.85 | 11.06 / 17.00 |
| Browser JS heap, MiB | 14.22 / 13.90 | 19.87 / 19.85 | 16.64 / 18.43 |
| SQLite bytes | 385,024 / 401,408 | 962,560 / 983,040 | 1,683,456 / 1,699,840 |

The earlier single-sample scheduler slowdown did not reproduce under repeated measurements. At 1,000 reminders the pre-optimization checkpoint f90004e measured 16.14 ms median and 17.68 ms p95. The prior optimization commit b22c442 measured 13.03 ms median and 18.11 ms p95. The final build measured 1.95 ms median and 2.26 ms p95.

A separate synthetic API probe timed JSON encoding alone over 25 samples after five warm-ups. Baseline / final median and p95 in milliseconds were 0.206 / 0.205 and 0.320 / 0.387 at 100 records per collection, 0.766 / 1.039 and 1.127 / 1.373 at 500, and 1.646 / 1.778 and 3.449 / 2.347 at 1,000. A matching conditional request made zero JSON encoder calls on the final build.

First-load body bytes were identical to the baseline values in the conditional-body row. The final server returns HTTP 304 on a matching validator before reading the workspace JSON. A repeat thumbnail request measured 7.15 / 6.50 ms. Startup measured 758.48 / 735.39 ms. Variability in full response builds, search, and heap does not support a general speedup claim. The small allocation increase includes the per-workspace provenance table and its index.

Storage provenance regressions distinguish generated, imported and unclassified PDFs with identical bytes. Cache cleanup and attachment retrieval were checked on synthetic data. Previous entries describing combined PDF totals apply to the older build. Historical uploads keep their original bytes and receive no inferred provenance.

The OCR executable was unavailable on PATH and in checked install locations. Install Tesseract and English and Hindi language data as described in the [setup guide](SETUP_GUIDE.md), then run `tesseract --version`, `tesseract --list-langs` and `python tests/ocr_benchmark.py`. Live image OCR was not counted as passing.
