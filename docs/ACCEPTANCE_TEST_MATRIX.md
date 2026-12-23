# Independent acceptance matrix

Each row counts the named probes in that row. Some workflow evidence appears in multiple rows, so the counts should not be added into a global quality score. Failed means a failure on the final run. Earlier failures and fixes are in the defect register.

| Category | Cases | Passed | Failed | Blocked | Evidence, fixes and untested coverage |
| --- | ---: | ---: | ---: | ---: | --- |
| Capture and importing | 5 | 4 | 0 | 1 | Whiteboard, bill, refund, and notice through Edge. Physical device camera blocked. |
| OCR accuracy | 11 | 10 | 0 | 1 | Ten synthetic image purpose checks in the benchmark. Genuine handwriting corpus unavailable. Character errors are reported separately. |
| Automatic purpose detection | 28 | 28 | 0 | 0 | Blind to expected labels at inference. Fixed cancellations, completed records and missed dated commitments. Validation covers action kinds, with separate source-level checks. |
| Information extraction | 9 | 9 | 0 | 0 | OCR benchmark date outcomes. Amount and reference checks exercised separately in Edge bill and refund flows. Full conflicting-field matrix untested. |
| Reminder correctness | 3 | 3 | 0 | 0 | Notes default, three deadlines with independent completion, bill rule and settlement. |
| Recurring reliability | 3 | 3 | 0 | 0 | Weekly year rollover, leap-year monthly reminder and weekly disablement. Existing controlled scheduler also covers snooze, downtime and time zones. |
| Payment preparation safety | 3 | 2 | 0 | 1 | Synthetic QR prepares a draft. API reviewed handoff and repeat rejection. Actual authorization blocked by provider test environment. |
| Voice commands | 4 | 3 | 0 | 1 | Controlled create, reschedule and complete in Edge. Live microphone blocked by device availability. |
| Notification reliability | 3 | 2 | 0 | 1 | In-app delivery and controlled restart recovery. Live Web Push blocked by provider configuration and device coverage. |
| Search accuracy | 3 | 3 | 0 | 0 | Authenticated OCR lookup, combined filters and protected-document visibility in Edge. Relevance evaluation beyond fixture queries untested. |
| Document management | 3 | 3 | 0 | 0 | Exact source PDF download, alternate bill format reuse and retention of completed/cancelled source documents. |
| LifeOS relationships | 2 | 2 | 0 | 0 | Workspace-graph regression and live graph route. Gesture and interactive graph coverage on physical touch devices remains untested. |
| Data persistence | 3 | 3 | 0 | 0 | Rapid-submit reload, restart record recovery and direct SQLite occurrence counts across load tiers. |
| Security and privacy | 3 | 3 | 0 | 0 | Existing two-account file/search isolation, notification ownership and stale-scope API tests independently rerun. Comprehensive adversarial coverage remains untested. |
| Responsive interface | 8 | 7 | 0 | 1 | Seven tested Edge viewport widths. Physical mobile browser coverage blocked by device availability. |
| Failure recovery | 3 | 3 | 0 | 0 | Edge startup network interruption and retry, Edge interrupted upload and recovery, and API corrupt PDF rejection. Database fault injection and restart during OCR untested. |
| Installation and configuration | 3 | 2 | 0 | 1 | Fresh Windows runtime installation and live startup. POSIX runtime execution blocked by environment. |

See [real-world test results](REAL_WORLD_TEST_RESULTS.md) for timetables, commands and limitations, and [defect register](DEFECT_REGISTER.md) for repairs.
