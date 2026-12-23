# Independent execution results

## Reproduction

On Windows, use the [setup guide](SETUP_GUIDE.md), installed Edge and Playwright. Enable Tesseract English and Hindi for the OCR paths and OpenCV for the QR fallback fixture.

```powershell
npm.cmd test
node tests/recognition_challenge.mjs
.\.venv\Scripts\python.exe -m unittest discover -s tests -p 'test_*.py'
.\.venv\Scripts\python.exe tests/browser_acceptance.py
.\.venv\Scripts\python.exe tests/independent_qa.py
.\.venv\Scripts\python.exe tests/ocr_benchmark.py
.\.venv\Scripts\python.exe tests/qa_load.py
```

The fresh-install check used `py -3 -m venv .lifegraph-qa/fresh-qa`, installed `requirements.txt` using that interpreter, and ran `server.py` on a temporary loopback port. Its health response showed SQLite, a running scheduler, and available local OCR. OpenCV was absent in the core installation, as documented. The separate QR browser fixture ran with the optional dependency available.

## Observations

| Probe | Expected | Observed |
| --- | --- | --- |
| Fresh Windows startup | Empty SQLite workspace, loaded frontend, healthy API | Passed with independently installed runtime dependencies. |
| Mobile rapid submit | One saved responsibility | Passed. Two immediate button clicks produced one visible record and one API record after reload. |
| Interrupted initialization | Explain interruption and recover on retry | Passed. A controlled network abort led to the workspace-unavailable view. Retry restored the dashboard after connectivity returned. |
| Interrupted upload | Preserve the active capture and accept a later retry | Passed. Failed upload requests left the original text in the dialog and created no saved capture. Retry succeeded when connectivity returned. |
| Cancelled and completed evidence | Save originals without reopening work | Passed in Edge after fixes. Two captures were retained and no additional tasks or events appeared. |
| Whiteboard, bill, refund and notice | OCR, scheduling, source links, controlled completion | Passed. Whiteboard completion, bill deduplication and inbox settlement, partial and full refund reconciliation, and three PDF deadlines with independent completion were exercised. |
| Responsive workflow | Common routes and search fit the viewport | Passed in Edge at 360, 390, 430, 768, 1024, 1440, and 1920 px. |
| QR, speech and authenticated search | Review without executing payment, typed fallback, workspace-scoped lookup | Passed in existing Edge fixtures rerun this session. Commands used synthetic QR data and controlled transcripts. |
| Clock boundaries | No early or duplicate occurrence, leap-day scheduling, independent disablement | Passed. Controlled clocks advanced one minute before, at, and after delivery, across year rollover, and into February 29. Weekly disablement left status pending. |
| Regression suites | Existing workflows and new defect regressions pass | 66 JavaScript and 40 Python tests passed with zero failures. |

The additional Edge fixtures ran using the same virtual environment with `.lifegraph-qa/money_qa.py`, `.lifegraph-qa/voice_qa.py`, and `.lifegraph-qa/security_search_rules_qa.py` as the script argument.

## Recognition

`recognition_challenge.mjs` prints each fixture's expected action kinds and the observed fields, proposals and selection flags. All 28 matched the final evaluator. On positive cases the rule compares sets of semantic action kinds. On negative cases it checks that no reminder or event is preselected. Some fee and refund inputs still produce multiple unselected review candidates of the same kind. The evaluator supplies the expected labels only after recognition and is not a document population accuracy estimate.

Tesseract recognized the expected purpose in 10 of 10 synthetic images and the expected date in 9 of 9 dated images. It made 15 character edits across 492 reference characters. This run took 0.250–1.088 seconds per image. Perspective clipping, handwriting-style text and Hindi labels accounted for the edits. The synthetic landscape proposed no reminder.

## Small-scale API load

Numbers are milliseconds. The API columns report medians of five requests in an in-process FastAPI client. The scheduler column measures one tick under a fixed clock per tier. The first tick also initializes the calendar runtime. The attachment endpoint returned the same small original for each tier. These figures exclude browser rendering, connection latency, bulk file storage pressure and memory profiling.

| Documents | Reminders | State | Search | Original retrieval | Scheduler tick | SQLite occurrences |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 10 | 20 | 15.94 | 15.82 | 16.57 | 83.55 | 20 |
| 100 | 200 | 18.54 | 17.58 | 15.50 | 16.50 | 200 |
| 500 | 1,000 | 28.56 | 18.99 | 13.66 | 42.78 | 1,000 |

Physical-device behavior, provider authorization, live push delivery, full adversarial file and QR coverage, database fault injection, restart while OCR is running, and browser responsiveness at the highest load remain unverified. The [acceptance matrix](ACCEPTANCE_TEST_MATRIX.md) separates blocked checks from executed ones.
