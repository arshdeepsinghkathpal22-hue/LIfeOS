# LifeOS pre-deployment audit

## Checklist

- [x] Review capture, permissions, uploads, OCR and PDF creation.
- [x] Trace document recognition, review, automatic rules, and recurring delivery to saved records.
- [x] Check UPI preparation, independent settlement and partial refund follow-up.
- [x] Check voice and typed commands, search, vault access and source relationships.
- [x] Review entry points, persistence, data removal, duplicate implementations and app scope.
- [x] Run JavaScript, Python and browser workflows against synthetic data.
- [x] Record deployment prerequisites and verification limits.
- [ ] Validate physical cameras and microphones, live OCR, installed payment providers and configured Web Push on the target devices.
- [ ] Stage the public configuration and verify the controls under **Before public deployment**.

## Implementation and verification

| Area | Status | Evidence and limits |
| --- | --- | --- |
| A · Whiteboard and weekly follow-up | Local workflow available | Camera capture and reviewed text feed the existing notes rule. Engine tests cover seven-day recurrence and stopping after completion or disablement. Image OCR needs a configured local Tesseract installation. |
| B · Electricity bill | Partially verified | Tests cover detecting bills, extracting dates, scheduling and settlement. Browser notification and manual settlement use saved records. Validate the full screenshot OCR path with Tesseract. |
| C · Scheduled QR payment | Verified through review | QR decoding, scheduling, due notifications, and voice and button review use saved records. Installed provider launch and authentication still need a physical device. A handoff remains unverified in LifeOS. |
| D · University PDF | Verified for text PDFs | Multiple deadlines are parsed into independent actions with original-file provenance. Scanned-page OCR depends on Tesseract and has a three-page limit. |
| E · Refund follow-up | Partially verified | Browser tests cover refund import from a text PDF, duplicate matching and manual partial refund recording. The action engine covers closing the balance. Validate OCR on a refund screenshot with Tesseract. Initiated refunds remain open. |
| F · Ordinary photo | Local workflow available | The recognizer keeps a photo without actionable evidence as a capture. Visual hints alone do not create responsibilities. |
| Capture and PDF Studio | Verified locally with synthetic files | Import, preview, editing, PDF generation, export, split and saved revisions use local files. Physical camera features and system screen-picker interactions vary by device and browser. |
| Voice and search | Verified with typed and controlled speech inputs | Commands use the same saved records, identification and confirmation paths as the UI. Tests cover permission denial, typed fallback and search filters. Live speech is browser-dependent and can use the browser's speech service. |
| Notification delivery | In-app verified · push conditional | The scheduler recovers missed occurrences after restart. Notification history persists separately from responsibility status. Live Web Push needs a subscription, VAPID configuration and an available push service. |
| Rules, vault and relationships | Verified locally | Browser checks exercised a capture rule, protected document access and search. Tests exercise typed and derived relationships, provenance and source deletion. Storage protections apply to documents explicitly protected in the vault. |
| Sample workspace | Labeled demonstration data | New workspaces start empty. Settings can explicitly load labeled sample records. Existing workspaces are preserved. Test runs use isolated synthetic data. |

## Audit changes

- Capture now waits for a usable camera preview before enabling the shutter or camera QR action. PDF validation uses the supported PyMuPDF import.
- The extraction endpoint now uses a shared text extraction dispatcher for image, text and PDF input. Images and scanned PDF pages use the same OCR implementation, which preserves recognition regions.
- Retired classifier and reminder helpers were removed. The old client-side occurrence writer lives only in the test fixture that exercises legacy cursor migration. Live occurrences remain in the SQLite scheduler.
- Both document deletion options use the same API operation. Keeping linked responsibilities preserves their delivery history and removes the deleted document link. Deleting linked actions clears their occurrences and push-delivery rows. The regression test also checks that original bytes and indexed text disappear.
- Editing a responsibility now shows its current reminder state and uses the usual reminder transition when changed. An ordinary edit preserves an existing pause.
- The scope review found no live quizzes, flashcards, study timers, tutoring, academic performance dashboards, investment tools or chatbot to remove. Lecture captures and financial follow-ups remain because they connect originals to personal obligations. No dependencies or database migrations were added.

## Architecture and data ownership

The HTML, CSS and ES-module frontend uses relative `/api` requests to FastAPI. Workspace records have one authoritative SQLite state payload per account with a revision for concurrent edits. Attachments hold original file bytes. Search tables index the workspace and notifications record delivery occurrences. Payment drafts represent an app handoff and obligations represent whether money is still due. The account database tracks local accounts and sessions separately.

## Verification run

- The 58 JavaScript tests and 34 Python tests passed. The first-launch regression checks that the browser saves an empty state and that existing sample state still renders.
- Local Edge checks passed at desktop and mobile viewport sizes with isolated SQLite data and synthetic files. The checks covered camera capture and retake with a simulated feed, weekly notes, a non-actionable photo, screenshot import with corrected bill text, in-app notification and settlement, independent PDF deadlines, image-to-PDF export, saved-QR review, partial refund reconciliation, restart persistence, and authenticated rules, search and vault access.
- The voice browser check passed with controlled transcripts and permission denial. Typed fallback, linked reminders and UPI draft review were exercised. The payment checks stopped at review. A real payment provider was never opened.
- Live image OCR, physical camera and microphone permissions, live Web Push and installed payment-provider handoff remain open. The browser checks cover selected flows and the rendering checks cover main views. Individual controls outside those flows still need manual coverage.
- This pass made sample data opt-in, corrected capture and vault labels, and updated the saved-capture browser fixture to use isolated synthetic data. Existing records require no migration. The earlier consolidation changes are documented under Audit changes.

## OCR follow-up verification

- Tesseract 5.5.6 with English and Hindi data produced 15 character edits across 492 reference characters after whitespace and case normalization. Purpose outcomes matched all 10 synthetic image fixtures. The expected deadline or reminder date matched all 9 dated fixtures. The non-text fixture proposed no reminder.
- The labeled text corpus matched 16 of 16 purpose expectations and 10 of 10 deadline decisions, including cases that required review. None of its six negative cases selected a reminder.
- Edge at 1440 and 390 px verified real screenshot OCR, automatic reminder creation, an inbox occurrence and reuse on PDF reimport. A PDF workflow verified page provenance and a corrected assignment deadline updating the reminder and reviewed document metadata while preserving the extracted date.
- The perspective fixture still lost part of its bill heading. The handwriting-style fixture misread one character, and the Hindi fixture misread parts of its date label. These synthetic measurements do not establish accuracy on real handwriting or other document layouts.

## Before public deployment

1. Serve through HTTPS with a private application bind behind a trusted reverse proxy. Replace the loopback-only host allowlist with explicit production hosts and verify same-origin write checks, forwarded protocol handling and Secure session cookies at the deployed URL. Test browser permission prompts at that origin. [MDN camera and microphone requirements](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia)
2. Require accounts from first use with `LIFEGRAPH_REQUIRE_ACCOUNT=1`, control initial provisioning and review sign-up, account recovery, rate limits and session behavior for internet exposure. Exercise cross-account isolation through the production proxy.
3. Set `LIFEGRAPH_DATA` to a persistent local volume outside the app release directory. Back up and restore the account and workspace databases together. Manage `LIFEGRAPH_VAULT_KEY` separately and validate protection and restores with synthetic documents.
4. Start with one scheduler process. Give scheduling a single owner before adding application workers or replicas. Verify restart recovery, time zones, idempotency and monitoring on staging. Configure VAPID and verify real push delivery only if background push is enabled.
5. Add deployment-level request, storage, CPU and timeout limits for uploads, OCR and PDF processing. Pin the tested dependency set for release, review advisories, and provision the needed OCR languages and QR fallback in the release environment.
6. Verify real camera and microphone permissions, speech fallback, mobile file picking and payment review on intended devices. Verify that payment handoff stays unconfirmed unless the user independently records settlement.

No deployment or Android packaging was performed.
