# LifeOS recovery verification

**Current decision: RECOVERY VERIFIED for the essential local workflows.** The frontend was reconstructed from the surviving project. Exact recovery of the lost source was not established. Prompt 21 remains paused.

## Main-project verification after approval

Applied the approved two-file patch to `frontend/js/app.js` and `tests/recovery_controls.py`. Both installed files match the staged candidate after normalizing line endings. A comparison with the verified pre-integration source archive found no other application, backend, dependency or test changes. Existing databases, uploaded documents and account records were left in place. Browser and API checks used disposable synthetic workspaces. The reverse patch passed its dry run immediately after integration.

| Main-project check | Result |
| --- | --- |
| `npm.cmd test` | 66 passed, zero failed. |
| `python -m unittest discover -s tests -p 'test_*.py'` | 42 passed, zero failed, using the project virtual environment. |
| `node tests/recognition_challenge.mjs` | All 28 matched, including the cancelled-travel, completed academic work and dated commitment cases. |
| `tests/browser_acceptance.py` | Passed against the main app. Verified authentication, live OCR and notes, bill settlement, refund reconciliation, independent PDF deadlines, and navigation and search at 360, 390, 430, 768, 1024, 1440 and 1920 px. |
| `tests/independent_qa.py` | Passed. Verified mobile registration, rapid submission, startup and upload recovery, and negative recognition cases through the UI. |
| `tests/recovery_controls.py` | Passed. Verified account inactivity preferences after reload, automation undo without deleting the record, context timeline and entity merge, relationship removal, and undo of a rejected suggestion. |

The Git tag `recovery-verified` identifies the source-only recovery checkpoint. The post-integration archive is `LifeGraph-post-integration-recovery.zip` and contains the tracked source and a Git bundle for the tagged commit. Credentials, private documents, local databases and virtual environments are outside the checkpoint.

Physical camera capture, live device speech, live Web Push and actual payment-provider authorization remain separate release limitations. Earlier historical harness limitations recorded below also remain. The recovery decision covers the verified local workflows and does not authorize deployment or performance work.

## Pre-integration candidate and approval gate

The external backup `LifeGraph-source-20261222-212724.zip` contains 160 entries, including both source trees, project QA documentation, and the previous recovery checkpoint. The archive was reopened, checked for integrity, and each entry was compared byte-for-byte with its source. Its SHA-256 is `c4da9bfa34080762df9476eeeb7e26c077e52e174481fdd414c3a75f5259b8a1`. It excludes live user data, databases, credentials and virtual environments.

The latest staged entry point restores automation history with source links and undo for an eligible unchanged automatically created reminder. Undo disables the reminder while retaining its original and responsibility. Explicitly reviewed, reused, edited, resolved or disabled actions are ineligible. Rule-interval suggestions require acceptance. Signed-in users can set the existing five-, fifteen-, or thirty-minute inactivity preference. Context now exposes filtered timelines, saved review decisions and undo, confirmed entity merges, and explicit relationship removal without deleting its endpoint records.

The Prompts 1–20 parity comparison uses the existing [project status matrix](PROJECT_STATUS.md). Foundation, interface, graph and capture (1–4) have active staged UI and browser checks. PDF Studio, OCR, action execution, context and academic grouping (5–9) are wired through the existing modules. Reminders, financial review and voice (10–12) retain their local workflows and confirmation requirements. Notifications, search, rules and privacy (13–16) use the existing API contracts. Scope, responsive widths, recognition and end-to-end behavior (17–20) retain the synthetic regression gate. The old scope script still relies on a polling expression blocked by CSP, and the old capture fixture assumes a pre-seeded trip. Separate staged checks cover empty workspace behavior and multi-page capture with an event created through the UI. Physical camera, live device speech, live Web Push and actual payment-provider authorization remain separate release limitations.

The [integration patch](../.lifegraph-qa/recovery-integration.patch) contains only `frontend/js/app.js` and the new `tests/recovery_controls.py`. Its SHA-256 is `d0dfa770f915ef620129e50e9a1623dffe178ab01159407fd974be8fd1da7200`. `git apply --check` passed against the live project. No backend, CSS, database or dependency file is included.

The final staged run passed 66 JavaScript tests, 42 Python tests, all 28 recognition cases, the browser acceptance suite at all seven widths, and the independent mobile suite. Historical voice, PDF Studio, authenticated search/vault, and notification-restart fixtures passed again. The new controls regression verified inactivity persistence, safe automation undo, timeline, merge, manual relationship removal, and rejection/undo of a suggested relationship. The candidate and patch are also preserved in the verified external archive `LifeGraph-verified-candidate-97376062.zip`.

After explicit approval, recheck the patch and hashes, apply it, and run the complete suites against the main project with disposable data. If integration fails, stop the test server and use `git apply --reverse --check .lifegraph-qa/recovery-integration.patch`, then reverse the patch only if the check passes. The external backup contains the original entry point and prior source state as a separate fallback. Do not restore or overwrite any user database. A permanent Git checkpoint and a separate post-integration backup follow successful main-project verification. The current folder has no existing Git repository.

## Isolated reconstruction

The candidate was written against the surviving HTML, CSS, frontend modules and API contracts. It was built in a separate source-only copy. The starter ZIP and the previously created source checkpoint were retained. A byte comparison against the live tree showed that only `frontend/js/app.js` differed among the staged frontend sources. The test files and demo fixtures matched, and disposable databases were used for every server and browser run.

| Verification | Result |
| --- | --- |
| `node --check frontend/js/app.js` | Passed in the staged project. Match against the lost source is unavailable. |
| `npm.cmd test` | 66 passed, zero failed, including both formerly failing frontend smoke tests. No tests were changed. |
| `node tests/recognition_challenge.mjs` | 28 matched. Cancelled travel, completed academic work and dated commitments remained covered. |
| Python API and scheduler suite | 42 passed. The 40-test QA baseline plus two existing Prompt 21 tests for extraction caching and thumbnails ran with authorized access to the Python environment. |
| `tests/browser_acceptance.py` | Passed. Edge verified whiteboard OCR and seven-day task completion, bill import and deduplication through settlement, partial and full refund reconciliation, three independently completable PDF deadlines, and all seven viewport widths. |
| `tests/independent_qa.py` | Passed. Mobile registration, double submission, interrupted startup and upload, cancelled booking, and completed notes. |
| Additional synthetic Edge probe | Passed ordinary image storage without a reminder, QR draft review with confirmation initially unchecked, and typed reminder creation. The provider was never opened. |
| Graph, lecture and theme | A targeted Edge run verified a saved entity-to-document relationship in both the API and graph, lecture-linked seven-day notes creation, and light theme persistence after reload. |
| Historical voice, PDF Studio, authenticated search/vault and notifications fixtures | Passed individually in the staging copy. Voice used simulated speech and tested typed fallback. Notifications used an isolated controlled clock and checked server restart. |
| Multi-page capture and simulated camera | A targeted Edge probe passed page reordering, rotation and enhanced-copy saving, event linking, byte-for-byte original retrieval, session PDF export, camera retake and stream cleanup. The older capture fixture expected a pre-existing `trip` event in the empty workspace. The targeted probe created its event through the UI. |
| `tests/qa_load.py` | Passed. At 500 documents and 1,000 due reminders, SQLite contained exactly 1,000 occurrences. |
| Historical scope fixture | Blocked in its Playwright polling assertion by the application's Content Security Policy. The policy was preserved. The unchanged smoke tests also cover excluded educational and finance UI. |

The initial staged application reconnected account registration, capture and OCR review, reminder creation and transitions, refund reconciliation, QR preparation, document search and protected access, PDF Studio, voice, notifications and graph navigation. The automation, inactivity, and context controls were completed in the subsequent integration candidate described above.

The initial staged JavaScript SHA-256 was `0D2074EA2D3D28599B5240ABD0AB78DBE01A3B36A69BD35E2E59218FDABDA3A2`. The integration candidate SHA-256 is `97376062215c9521b4ebab0d8cf714af7c96ad6143d48239a8a69609bd60f54f`.

No live account, document or database record was used. The initial staged pass deferred external backup. The verified archive above supersedes that deferral.

## Initial incident evidence

This section records the state before the isolated reconstruction. No deployment, database migration, or Android work was performed.

## Preserved files and recovery evidence

- Created and integrity-checked the source archive `.lifegraph-qa/recovery-source-20261222-205706.zip`. It contains 87 source, fixture, test and documentation entries, including the zero-byte entry point. The archive excludes live databases, virtual environments and secrets. It is an incident checkpoint, not a working recovery checkpoint.
- `git rev-parse --show-toplevel` and `git reflog --all` reported that the workspace is outside a Git repository. No local commit or reflog was available.
- Targeted searches of VS Code Local History metadata and backup contents returned no matching LifeGraph entry point.
- Windows exposed a generic **Restore previous versions** action, but the local shadow-copy query returned no snapshots. An authenticated OneDrive version list was unavailable in this session. Cloud version history remains a possible recovery source.
- Targeted searches of local Edge and Chrome caches did not recover the source. No existing DevTools endpoint exposed a loaded LifeGraph entry point.
- The separate `LifeGraph_Localhost_Starter.zip` contains a 57,746-byte `app.js` dated December 20. It predates the latest verification and was left untouched. It was not installed over the project.
- Historical Codex records contain source fragments and edit commands. Automatic approval review could not authorize the staged extraction of those records because of a usage limit. No replay was performed and no reconstructed file was written.

The latest working file could not be compared byte-for-byte. A successful Edge performance run shortly before the incident recorded working dashboards, inboxes, task pages and graph pages. That run emitted measurements and did not retain the JavaScript source.

## Previous baseline and incident results

| Check | Previous verified result | Current result |
| --- | --- | --- |
| `npm.cmd test` | 66 passed | 64 passed, 2 failed. The first-launch smoke test observed no initial state save. The main-view smoke test observed empty markup. No baseline test was changed or skipped. |
| Python API suite | 40 passed | Blocked before test discovery. The virtual environment could not access its Python 3.14 base interpreter under the current sandbox. No current count is claimed. |
| `node tests/recognition_challenge.mjs` | 28 cases matched | 28 matched. Cancelled travel, completed academic evidence and dated commitments passed at the recognition-module level. The browser workflow remains blocked. |
| Edge checks at seven widths | Passed | Blocked by the empty entry point. Earlier browser evidence describes the pre-incident build. |
| 500 documents and 1,000 reminders | SQLite occurrence counts verified | Not rerun. Previous synthetic persistence evidence remains in the independent QA results. |

## Prompt coverage at the incident baseline

Status below describes this recovery verification, including layers that can still run independently. It does not replace the pre-incident verification matrix.

| Prompt | Module | Current evidence |
| --- | --- | --- |
| 1 | Foundation | Frontend initialization fails the smoke test. API startup was not reverified. |
| 2 | Interface | Main-view rendering fails. Theme controls cannot be verified. |
| 3 | LifeGraph graph | JavaScript relationship tests pass. Interactive graph is blocked. |
| 4 | Universal capture | Capture domain tests pass. Camera, screenshot, PDF, and QR operations through the UI are blocked. |
| 5 | PDF Studio | JavaScript page-order tests pass. Browser editing, export and downloads are blocked. |
| 6 | OCR and purpose | Synthetic text recognition passes. OCR browser workflow was not rerun. |
| 7 | Action engine | JavaScript action tests pass. Saving through the UI is blocked. |
| 8 | Personal context | JavaScript context tests pass. Context UI is blocked. |
| 9 | Academic responsibilities | JavaScript study and completed-evidence tests pass. Whiteboard workflow is blocked. |
| 10 | Persistent reminders | JavaScript recurrence tests pass. Python scheduler and browser delivery were not reverified. |
| 11 | Financial reminders | JavaScript refund and payment draft tests pass. Browser bill and refund workflows are blocked. |
| 12 | Voice and commands | JavaScript parser and planning tests pass. Browser command operations are blocked. |
| 13 | Notifications | JavaScript reminder state tests pass. Delivery and background scheduling were not reverified. |
| 14 | Search | JavaScript query parsing passes. Search UI and backend indexing were not reverified. |
| 15 | Automation | JavaScript rule tests pass. Editing preferences and applying rules through capture are blocked. |
| 16 | Security and privacy | Recovered browser authorization and protected storage could not be retested. |
| 17 | Scope and integration | Scope could not be independently verified in the browser. The older starter was left untouched. |
| 18 | Responsive interface | Blocked at all widths because the entry point is empty. |
| 19 | OCR accuracy | Text challenge passes. The live image benchmark was not rerun during recovery. |
| 20 | End-to-end integration | Blocked. No core workflow qualifies as recovered solely from a passing domain test. |

## Data and pending performance changes

The truncation affected the frontend source file. The incident and verification did not open or modify an existing user database. Account and record integrity could not be compared to a pre-incident snapshot, and no such comparison is claimed. Keep current SQLite files and vault credentials intact during recovery.

Pending Prompt 21 changes remain in the source archive. They include scheduler indexes and a smaller scheduler payload, in-memory extraction reuse and processing limits, a thumbnail API path, and a storage summary API. The intended app-level pagination and frontend wiring were in the truncated file. Compatibility of these changes with a recovered entry point has not been verified, and the performance measurements cannot certify the current workspace.

The original source could not be recovered. Exact-source recovery was closed and the staged reconstruction became the basis for functional verification.
