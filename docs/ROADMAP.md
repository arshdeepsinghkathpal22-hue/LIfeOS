# Codex handoff — LifeOS

## Product goal
A unified personal automation assistant: capture or speak, automatically recognize purpose, connect personal records, create safe actions, and follow up until a responsibility is completed. No compulsory photo or category selection.

## Suggested implementation order

1. **UI polish and responsive validation:** inspect desktop and mobile, validate keyboard accessibility, improve visual components without removing functional flows. Extract reusable UI components. Add a light theme if desired.
2. **Capture:** improve camera permissions, image cropping/rotation, multi-image grouping, PDF import and generation. Test multiple phone cameras.
3. **Purpose intelligence:** replace or enhance keyword baseline with tested multi-label classifier and field extraction. Preserve confidence gates, evidence and review. Add Hindi/Hinglish, handwritten notes and unknown cases.
4. **Academic captures:** group whiteboard photos and PDFs, recognize notes and deadlines, and keep the seven-day notes reminder on the shared action engine.
5. **Automation:** build a robust action/trigger/completion schema. Add configurable time/date/event/recurrence rules and actual native Android background scheduling. Completion, pause and disable must be distinct.
6. **Graph:** normalize domain records into nodes/edges, typed relationships and provenance. Add similarity matching, duplicate handling, BFS/DFS, event linking and search.
7. **Bills and refunds:** use integer paise. Connect receipts, bills, deposits and refunds to follow-ups, and preserve independently confirmed reconciliation evidence.
8. **Payments:** capture payment QR/UPI ID, save timer, review a payment preview; add supported provider handoff and status verification only if approved. Never bypass authorization, store payment secrets or assume a callback equals bank success. Treat real recurring debit as provider-approved mandate work, not a timer.
9. **Vault:** encrypted sensitive content, authentication, biometric app lock on native Android, retention, user deletion/export, threat model. Do not expose localhost server publicly.
10. **Voice:** richer multilingual intent router; ask clarification for ambiguous recipients, dates and demands; keep typed fallback.
11. **Context:** conflicts, trip timeline, dependency planner, location reminders, leaving-home checklist, optional personalized feedback and family collaboration.
12. **Android packaging:** refactor frontend service URLs, use a native local persistence/processing bridge or authenticated HTTPS backend. Build a responsive frontend bundle for Capacitor or migrate to Flutter; native camera, file sharing, OS notifications, app lock, and payment support require platform testing. No APK yet. Follow current Play policy before release.

## Engineering conventions

- Keep the user-facing feature description separate from what is actually operational.
- Work in small reviewed commits. Add unit and API tests beside each feature.
- Run the server on localhost during development; avoid private real data in tests.
- Save original attachments only with user permission and retain provenance.
- Never automatically initiate financial transfers from image or voice recognition.
- Keep timestamps in a consistent timezone and preserve user-approved repeat settings.
- The current state payload stored in SQLite is a prototype persistence format; migrate with versioned schema before adding sync or multiple users.

## Git workflow and recovery

- Check `git status --short --branch` before significant edits. Make incremental changes and review the diff, file sizes, and syntax after scripted edits.
- Start individual changes on `feature/*` and isolated bug fixes on `fix/*`, normally from `develop`. Integrate reviewed work on `develop`. Advance `main` only after the regression suites pass.
- Use meaningful commit messages. Create annotated checkpoint tags at completed, verified milestones and retain the existing recovery tags. Run `npm test`, the Python API suite, and the recognition regression before marking a stable checkpoint.
- Review staged paths and outgoing commits for secrets and private files. Keep real configuration and workspace data outside Git. Use the [setup guide](SETUP_GUIDE.md) for safe configuration and `demo/` for synthetic fixtures.
- Back up verified source periodically to an authorized source backup. Confirm the pushed branch and tag IDs, then verify recovery from a separate clone with disposable data. Keep local workspace backups and vault keys separate from Git and from each other.
- Get explicit approval before destructive Git operations. Use ordinary pushes and preserve existing history.

## Suggested first Codex prompt

"Read README.md and docs/ROADMAP.md. Run the existing application and all tests. Inspect desktop and mobile UI. Keep every currently implemented LifeOS feature functional. Then improve only the smart capture and automatic purpose-detection workflow, adding editable extracted fields, confidence, duplicate detection and tests. Do not implement or claim real UPI transfers. Show me the changes and limitations."

## Definition of done for each module
Demonstrable workflow, no inactive controls, mobile-safe layout, persisted state, clear limitations, tested failure paths, data minimization, and no regressions in existing tests.
