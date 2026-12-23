# LifeOS contributor instructions

Read README.md and docs/ROADMAP.md before editing.
Run npm test and the Python API tests after relevant changes.
Preserve the existing functional workflows and the responsive design; do not replace them with mock-only controls.
Keep personal data local by default. Never store a UPI PIN, OTP or biometric template, bypass payment authorization, or mark a payment verified based on an untrusted response.
Use synthetic fixtures for testing. Work on one module at a time and clearly label unimplemented behavior.

Inspect `git status --short --branch` before significant edits. Preserve unrelated changes and work in small, reviewable increments.
After scripted edits, check affected file sizes against their prior sizes, inspect the diff, and run syntax checks.
Run relevant regression suites before putting a commit on `main` or tagging a stable checkpoint.
Write commit messages that describe the change. Create Git checkpoints after completed development phases and periodically verify an external source backup.
Use `develop` for integration, `feature/*` for individual changes, and `fix/*` for isolated regressions. Keep `main` verified.
Obtain explicit approval before destructive Git operations. Never force-push LifeOS.
Review staged paths and outgoing history for credentials and private data before pushing to the explicitly authorized GitHub repository.
