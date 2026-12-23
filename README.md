# LifeOS

**Capture. Understand. Connect. Act.**

LifeOS is a local-first personal intelligence application. Photos, receipts and notes often live in separate files and apps. LifeOS brings them into one searchable workspace with related records, tasks and reminders.

**Workflow**. Capture a photo, document or command, extract text, review suggestions, then save the records and follow-up actions.

**Architecture**. A responsive HTML, CSS and JavaScript frontend calls a loopback FastAPI server. Python handles local recognition and PDF processing. SQLite stores records and attachments. Canvas renders the knowledge graph.

**Prerequisites**. Python 3.11+, a modern browser and Node.js for JavaScript tests. Install Tesseract for image OCR. The [setup guide](docs/SETUP_GUIDE.md) lists the supported environment variables.

**Roadmap**. See the [development roadmap](docs/ROADMAP.md) for pending Android support, recognition improvements and provider-backed payment verification.

## Run on Windows

1. Clone with `git clone https://github.com/arshdeepsinghkathpal22-hue/LIfeOS.git LifeOS` or extract a source archive.
2. Install Python 3.11+ (enable **Add Python to PATH**).
3. Open the extracted `LifeOS` folder and double-click **start.bat**. It creates a virtual environment, installs the required packages, and starts the local server.
4. Open **http://127.0.0.1:8000** in Chrome or Edge.
5. New workspaces start empty. To try the example records in a disposable workspace, use **Load sample workspace** in Settings. This replaces the current workspace and its attachments.

Alternatively, from PowerShell in the project directory:

```powershell
py -3 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python server.py
```

If PowerShell activation is blocked, run `.\.venv\Scripts\python.exe -m pip install -r requirements.txt` and then `.\.venv\Scripts\python.exe server.py`.

## Run on macOS / Linux

```sh
chmod +x start.sh
./start.sh
```

No Node dependencies are needed to run the app. Node is only needed for the JS tests. The app uses a lightweight modular HTML/CSS/ES-module frontend with FastAPI and SQLite. The UI uses locally bundled fonts/icons and a Canvas perspective-rendered graph; no CDN or cloud API is needed after dependency installation. Set dark or light appearance in Settings. LifeOS saves the theme with your local workspace preferences. This was chosen to keep the starter easy to run and extend in Codex even without access to npm packages.

## Optional local recognition

- **Image OCR:** install the Tesseract executable on your computer and ensure `tesseract --version` works in the terminal. Image OCR uses installed English and Hindi language data by default. Set the environment variable `LIFEGRAPH_OCR_LANG` to another installed language code or combination (e.g. `eng+hin`) as needed. For blurry or handwritten content, results may be unreliable; edit the recognized text before applying actions.
- **PDF extraction:** included PyMuPDF reads text PDFs; the first 20 PDF pages are eligible for extraction. Up to three image-based pages within that range get OCR when Tesseract is available. The review reports skipped scans and preserves source page numbers.
- **QR scanning:** the UI first attempts the browser BarcodeDetector API. For an optional local fallback, install `python -m pip install -r requirements-qr.txt` inside the same environment. This enables OpenCV QR decoding. A pasted valid UPI URI also works without either QR decoder. Non-UPI QR payloads are not executed.
- **Voice:** browser SpeechRecognition support varies, and may process audio remotely. The app asks before starting it. Every voice workflow also accepts typed commands.
- Camera: allow browser access when requested. LifeCapture shows camera switching, zoom and torch only when supported. Use the file picker or device camera picker when a live preview is unavailable.
- **Capture sessions:** add up to ten PNG, JPEG, WEBP, PDF or UTF-8 text files, up to 10 MB each. Reorder, replace, or remove pages before saving. Image editing supports rotation, adjustable four-corner crop, perspective correction, grayscale and text enhancement. Boundary detection works best for light paper on a dark surface. Originals are retained alongside optional enhanced copies. Image-only sessions can export to PDF.
- **Screen sharing:** supported browsers can capture one frame from a user-selected screen, window or tab through the browser share picker. Native Android screen capture is not implemented. Screenshots can also be imported directly.
- **Process later:** skip extraction during intake and run it from Smart Inbox when ready. Both attachment versions and the page order are stored in SQLite.

## PDF Studio

Open PDF Studio from the workspace sidebar or LifeVault. Add local PDF and image files, or open a saved capture directly in Studio. Reorder, rotate, crop, duplicate or replace pages, then generate a PDF, export a selection, or split the document into one PDF per page in a ZIP. Image sheets support A4 or Letter sizing, orientation and margins. Compression optimizes the file and optionally recompresses embedded images. Studio reports the source and output sizes.

Documents saved from Studio appear in LifeVault and Smart Inbox. Use Review & edit to correct extracted text and approve suggested tasks or reminders. OCR-layer exports require local Tesseract. Studio supports up to 10 sources and 100 output pages per project, or 12 pages with OCR enabled. Unsaved edits and undo history are held in the browser tab. Existing PDF page dimensions are retained when changing the image sheet settings.

## Local recognition and review

LifeCapture, PDF Studio and typed or spoken transcripts use a local recognition module. It separates lines and clauses, extracts labeled fields, associates dates and amounts with local evidence, and checks for similar text or saved identifiers. Correct categories, text and action fields before saving. Suggested links are applied only when selected. Original files and approved corrections stay in the SQLite workspace. Corrections are retained as review data.

OCR honors EXIF orientation and selectively applies shadow and contrast correction, denoising and sharpening to an internal copy. The optional OpenCV package also straightens a clearly bounded document. Tesseract can try a second layout on sparse or low-confidence input. LifeCapture preserves the original, and its manual editor supports perspective correction when the automatic outline is uncertain.

PDF review associates actions with their source page. Relative dates in imported text need an explicit notice date to qualify for automatic scheduling. Low-confidence OCR remains available for correction, and financial drafts still require confirmation. The original extraction and reviewed values are tracked separately. Edit linked responsibilities from their saved document to update the schedule and the document's reviewed deadline together.

Run `python tests/ocr_benchmark.py` with Tesseract, its desired language data, and Node on PATH to reproduce the synthetic image measurements. The benchmark reports case-insensitive character edits after whitespace normalization, action classification, deadline results and false suggestions on its negative sample. Its handwriting-style font is a synthetic stress test. Handwritten photographs, stronger blur, clipped text and unfamiliar layouts still need manual review.

Review labels are evidence tiers. High means the rule has a supported date, amount or academic subject and required fields are present. Review means a signal exists but needs confirmation. Unknown means the engine has few usable signals. These are not probabilities. The optional automatic notes preference applies only to high-tier, enabled notes reminders when saving for later. Financial suggestions always require selection and review. Ambiguous relative wording such as kal and dates without a year require review.

## Automation Center

Recognized suggestions become independent actions after review. New workspaces enable automatic reminders for clear notes captures. The Automation Center lets you create a responsibility or attach a reminder rule to an existing task, obligation, or payment draft. It shows priorities, blocked tasks, upcoming triggers, paused rules, saved action history and captures awaiting review.

Rules use the time zone selected in Notification preferences. Daily, weekly, monthly and custom recurrence apply to open tasks and obligations. Payment drafts use one-time review reminders. Monthly rules preserve their original day when possible and use the last day of shorter months. Prerequisites block readiness and completion, and both frontend and API reject cycles. Reminders cannot initiate payments. Cancelling a draft stops reminders and leaves the underlying obligation open.

## Personal Context

Open Personal Context to create named entities and aliases, review suggested links, and filter the timeline by record, category or date. Confirmed links appear in LifeConnect. Rejected matches stay hidden while their evidence remains the same, and review decisions can be undone. Merge matching entities only after checking their identifiers. A merge keeps the selected entity and rewrites its graph links.

Suggested links use names, aliases, identifiers and recorded associations. A shared date or amount alone is insufficient. Settings can prefill the reminder time and expense category. Clear the setting to restore the default. Partial repayments require an independently confirmed amount and a saved capture or transaction reference. Each manual repayment preserves the previous and remaining balances, and duplicate evidence is rejected. A zero balance closes the obligation without recording bank verification.

## Academic captures

Use Smart Capture for a whiteboard, assignment notice, or exam PDF. Review the proposed notes task, submission deadline, or exam reminder. The default notes interval is seven days in a new workspace. Saving a clear capture for later applies the enabled notes rule. Change the automatic notes preference in Settings or turn off automatic rules for an individual capture. The same reminder repeats while the responsibility is open and reminders are enabled.

Lecture captures in LifeVault lets you group source photographs and PDFs, open related responsibilities, and send grouped material to PDF Studio. Subject labels support recognition and search. Existing records and attachments remain available in the local workspace and JSON metadata export.

## Unfinished Business

Open Responsibilities to review unfinished work, bills, recoveries, borrowed belongings, renewals, and paused reminders. Filter by category, priority, person, due dates, or status. Review a message accepts text you choose to paste. It does not access other apps or conversations. Suggested commitments can include an item, contact, and date when the source supports them. Confirm ambiguous wording before saving.

Use the bell to open Notification Center. Today, Upcoming, Overdue, Recurring, Awaiting completion, and Completed views show the linked original image or a preview link for the original PDF. Rescheduling and snoozing change reminder timing while retaining the original deadline. Dismissing hides only that occurrence. Pausing or disabling notifications keeps the work open. Completing or cancelling a responsibility stops its reminders. A dated travel ticket or appointment can suggest a one-hour lead when it includes a local time, or a one-day lead with only a date. Confirm ambiguous dates or time zones first. Reimporting the same files in a different page order reuses the original capture. Where a capture suggests completion, open its saved preview to review and confirm the match. Financial reconciliations remain manual and preserve their evidence and balance history.

### Notification delivery

The localhost server checks the same calendar rules used by the browser about every 15 seconds. It writes notification occurrences to SQLite independently of workspace edits. If the server was stopped, the next run recovers one latest due occurrence per open responsibility and keeps the original recurrence. Quiet hours defer delivery, including across midnight. Dismissal and read status apply to the occurrence. Completion and cancellation stop future reminders.

An occurrence discovered more than 90 seconds after its due time is labeled recovered. The History view shows the 500 most recent occurrences.

Notification Center includes New, Upcoming, Overdue, Snoozed, and History views. Search by title or source and filter by record type or history status. To add deadline alerts, choose **Reschedule** and open **Deadline reminder dates**. For example, `-7, -1, 0, 1` creates alerts seven days before, one day before, on, and one day after an open bill's deadline. Same-day alerts for a single responsibility are combined. Set the time zone, quiet hours, default snooze, deadline offsets, and sound under **Notification preferences**.

- **While LifeOS is open** — New notifications appear in the inbox and an in-app alert appears once. Enable browser alerts separately to show system notifications while the page is open. An optional sound is available after browser audio is unlocked by interaction.
- **While the page is closed** — Optional Web Push requires a compatible browser and OS, a registered subscription, network access to the push service, and a running localhost server. Push messages contain only a notification identifier and show a generic alert. Open it to review the associated action in LifeOS. Some platforms delay delivery when the browser is fully exited.
- **While the server is stopped** — Nothing is sent. On restart the inbox recovers missed reminders. Native Android alarms and background jobs are future work.

For local testing, schedule a synthetic reminder one minute ahead and leave the server running. Check **New** when it is due, refresh, and confirm the occurrence has not duplicated. Deny browser permission to verify that in-app delivery still works. To test recovery, stop the server before a scheduled reminder is due, restart after the due time, and look for it in **History**.

For optional Web Push, install `requirements-push.txt` in the LifeOS virtual environment. Generate a VAPID P-256 private PEM using an established tool such as the `vapid --gen` command from `py-vapid`, in a directory outside the project and data folder. Point `LIFEGRAPH_VAPID_PRIVATE_KEY_FILE` at that private PEM and set `LIFEGRAPH_VAPID_SUBJECT` to a valid `mailto:` contact before starting the server. Open Notification preferences and select **Enable background push**. To test, schedule a synthetic reminder and close the LifeOS tab while keeping the server and a supported browser running. The settings panel reports whether the provider accepted or rejected the latest delivery. Network or browser settings can still prevent display.

### Financial captures and reminders

Import a bill, fee notice, EMI schedule, renewal notice, return document, or refund screenshot in Smart Capture. Check the amount and deadline alongside the extracted merchant and reference. When a deadline is unclear, enter it in review or save the original to Smart Inbox for later. Matching references and compatible details can reuse an existing action. Review weaker matches before saving a separate action.

Bills & refunds tracks remaining balances. Record a partial refund or repayment after independently checking the receipt. Provide a supporting capture or transaction reference. Initiated and processing messages keep the balance open, and partial receipts leave reminders active for the remaining amount.

Scan a supported UPI payment QR in Smart Capture or open it from a saved document. Review the recipient, purpose and amount, set the local payment date and time, and choose whether to receive a reminder. When due, Pay Now in Notification Center opens the draft for review. Opening a compatible UPI app requires an explicit confirmation of the recipient and amount. Payment authorization happens in that app, and LifeOS records the handoff as unverified.

### LifeVoice commands

Open Voice commands to type or dictate in English, Hindi, or Hinglish. Choose a speech language before starting the microphone. The editable transcript stays in the panel until you run the command. Enable **Speak responses** in that panel to hear results and confirmations.

- “Remind me next Monday at 10 AM to call my dentist” previews a dated reminder.
- “Kal wali electricity bill reminder Sunday ko shift kar do” finds the saved bill reminder and previews a new trigger while preserving the bill deadline.
- “Aaj ke reminders batao” reads the local Notification Center list. “Find my warranty PDF” searches saved captures.
- Open a saved capture and choose **Voice about this document** to ask for its return deadline or create a linked reminder. From a saved payment QR, a command can prepare a scheduled draft. “Pay now” opens an existing due draft for the same recipient-and-amount confirmation used in LifePay.

Browser speech recognition may send microphone audio to the browser's speech provider. LifeOS starts a single listening session after you choose the microphone and stops it when the panel closes. Typed commands use the same local command parser. Native Android speech and background reminder integration are future work.

## Search and capture rules

Open global search with **Ctrl+K**, the header search button, or **Voice search**. Search indexes saved OCR, PDF text, amounts, metadata, and related actions in the current SQLite workspace. Searches combine text with file type, purpose, date, deadline, status, or person filters. Results show saved connections, and protected OCR stays out of the index. Recent queries stay in the current browser tab and can be cleared under **Security and privacy**.

LifeVault groups captures by detected purpose. Use **Correct category** to change a result without rerunning OCR. Open **Capture rules** from Automations to change repeat intervals, deadline lead times, or reminder times. Custom text rules take priority over the matching default. Automatic scheduling requires an enabled rule, sufficient evidence, and the capture's save approval. UPI QR drafts still require explicit review. **Automation history** shows capture provenance and offers undo for eligible automatic reminders. Repeated manual interval corrections can suggest a preference for you to approve.

Use **Save & apply actions** to approve edited suggestions. **Save for later** applies eligible, unchanged suggestions when automatic rules are enabled for that capture. Correcting a deadline keeps the rule’s lead time, and a manually entered reminder date or time takes precedence. Voice review of saved documents uses the same rule defaults and still asks for confirmation.

## Local account and document protection

Open **Security and privacy** in Settings to create the first local account. That account adopts the existing workspace. Later accounts have separate SQLite workspaces. To require sign-in before first use, set `LIFEGRAPH_REQUIRE_ACCOUNT=1` before starting the server. Existing starter workspaces can also continue in single-user localhost mode until a local account is created.

Accounts use Argon2id password hashing and expiring HttpOnly sessions. Use **Lock workspace** to sign out immediately, or choose an inactivity timeout of five, fifteen, or thirty minutes. The localhost server keeps each account's documents, reminders, search index, and notifications separate.

To enable encrypted originals, generate a Fernet key with `cryptography.fernet.Fernet.generate_key()`. Keep the same key in an OS-managed secret or password manager and provide it as `LIFEGRAPH_VAULT_KEY` when starting LifeOS. Keep it outside the project, database, and backup folder. Losing this key makes protected documents unreadable. In a saved capture, choose **Protect document**, then re-enter your local account password. Protected capture text and original attachments are encrypted. Unlocks expire after five minutes. Accounts without the vault key can continue using ordinary captures.

OCR masks detected sensitive fields in extracted text and flags documents for protected storage. System notifications use generic text, and protected OCR and thumbnails stay out of search previews. Downloading an unlocked original creates an ordinary local copy. Existing file exports and backups require their own protection. Android biometric authentication and recovery of lost keys are future work.

PDF Studio hides thumbnails for pages with detected sensitive text. Use **Reveal original preview** to inspect an individual page. Recognition is based on readable text and can miss sensitive information in scans or handwriting. Vault protection applies to files you explicitly protect.

The server compares the exact reviewed recipient, amount and draft details before permitting a UPI handoff. It records the attempt atomically as unverified. Review the prior attempt in the provider's app before explicitly reopening a draft for a retry.

## What works in this starter?

| Module | Working behavior |
|---|---|
| Dashboard | Quick capture, reminders, deadlines, confirmations and recent documents from local records |
| LifeCapture | File/camera input, local OCR, PDF text extraction, editable recognized text |
| Purpose detection | Rule-based multi-label classification, suggested tasks/bills/refunds/expenses/QR payments; user reviews fields |
| PDF creator | Combines selected images into an actual downloadable PDF |
| Smart Inbox | Save captures for review, analyze later, download originals |
| Academic captures | Whiteboards and documents suggest notes, deadlines and exam reminders. Grouped captures retain their sources. |
| Responsibilities | Manual tasks, persistent recurring reminders, edit/delete/complete/reopen |
| Bills & refunds | Track outstanding bills, deposits and refunds. Review receipts and confirm repayment or settlement. |
| LifePay | Save payment details and date, review a scheduled draft; optional external UPI open after explicit recipient confirmation |
| LifeVault | Organised captures, protected originals, local password reauthentication |
| Search | Indexed OCR, metadata and relationship results with combined filters |
| LifeConnect | Interactive drag-to-rotate perspective 3D graph of related records and events |
| LifeVoice | Typed commands and optional speech input; open pending notes/refunds/briefing, draft payment, suggest reminders |
| Settings | Preferences, JSON record export, clear/reset workspace |
| Storage | Local SQLite persistence, including original capture attachments |

LifeConnect derives links from saved event assignments, lecture subjects and capture provenance. Manual relationships are stored in an optional relationships array in the existing SQLite workspace payload. Deleting a record also removes its manual links. Suggestions based on matching saved contact or event names require confirmation. The graph supports paged neighborhoods, 2D and lightweight views, and search across saved records and their direct connections. Purchases and service visits use life events linked to expenses, captures and reminders. Supported dates/amounts are parsed with straightforward heuristics. The localhost scheduler advances notification delivery independently of the underlying task status.

## Demo checklist (5 minutes)

1. In a disposable workspace, load the sample workspace from Settings, then open LifeConnect and drag the 3D graph.
2. Go to Smart capture and import `demo/whiteboard-notes.png`. If OCR is unavailable, paste: "Lecture notes: BFS DFS. Assignment submit tomorrow. Exam tomorrow." Click Detect purposes. Review the three proposed actions, then Save & apply.
3. Open Responsibilities, mark a note complete, pause or snooze a reminder. Refresh and confirm changes persist.
4. Import `demo/refund-receipt.png` and review the suggested receivable. Open Bills & refunds and review the follow-up.
5. Import `demo/sample-warranty.pdf` and inspect the extracted expiry text.
6. Create a PDF from two sample images; download and open it.
7. In LifePay, create a fictional payment draft for a future date (no real payment). Open its preview.
8. Create a life event and assign new records to it; explore the event in LifeConnect.
9. Use Voice commands to type "Show incomplete notes" or "Remind me to bring my book tomorrow".
10. Search locally or export JSON from Settings.

## Deployment preparation

See the [deployment guide](docs/DEPLOYMENT_PREPARATION.md) for Python 3.14, Docker, PostgreSQL, production configuration, and backup and rollback procedures. Local SQLite remains the default.

## Important limits

- Local use and container staging have been verified. Hosted deployment and live smoke tests remain pending. Use synthetic records during deployment verification.
- Ordinary captures and SQLite workspace metadata are stored locally. Encryption applies to documents explicitly protected in the vault. Local accounts are designed for this loopback application.
- UPI handoff is an unverified prototype path. LifeOS never sends money itself and never collects a PIN, OTP, or biometric. A compatible external UPI app must authorize the payment; any handoff remains unverified. Manual resolution is explicitly labeled, not proof from a bank. No automatic deductions or mandates are implemented.
- A scheduled date is a reminder to review the payment, not permission to debit funds.
- No Android background jobs, native push notifications, native Android screen capture, family sharing, location triggers, automatic entity resolution or production payment verification yet.
- Storage is bound to one local server. Tabs signed in to the same account share a workspace, so reload if another tab saves first. JSON export contains workspace metadata. Back up the database separately after shutting down the local server, and keep the vault key separate.

## Tests

See the [setup guide](docs/SETUP_GUIDE.md), [prompt verification matrix](docs/PROJECT_STATUS.md), [test report](docs/TEST_REPORT.md), and [known limitations](docs/KNOWN_LIMITATIONS.md).

```sh
npm test
python -m pip install -r requirements-dev.txt
python -m unittest discover -s tests -p 'test_*.py' -v
```

Tests cover parsing, multi-label classification, independent tasks, repayment/deposit records, payment drafts, reminder behavior, interface rendering, SQLite persistence, actual OCR (if Tesseract installed), file upload/delete and PDF generation. The localhost workflow was checked in Edge at 1440 × 900, 390 × 844 and 320 × 720 with synthetic data. Mobile viewport testing covers layout and browser interactions. Camera, microphone and UPI app handoff still require physical-device testing.

## Structure

```
LifeOS/
  server.py                  FastAPI local API and SQLite storage
  frontend/
    index.html
    style.css                responsive dark and light design system
    js/
      app.js                 screen components, modals and workflow controller
      domain.js              classifier, dates, money and responsibility rules
      api.js                 API client, file read, PDF and export helpers
      graph.js               real 3D perspective Canvas renderer
      icons.js               selected local Lucide icons
    assets/                  bundled fonts and licenses
  demo/                      synthetic test inputs
  tests/                     domain, interface and API tests
  docs/ROADMAP.md            Codex feature-by-feature handoff
  start.bat / start.sh
```

Open this folder in Codex, read `docs/ROADMAP.md`, and implement one module at a time. Keep the local server easy to run and test. Do not replace the existing data model or UI without discussing the migration first.
