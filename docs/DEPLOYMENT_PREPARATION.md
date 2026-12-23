# LifeOS deployment preparation

LifeOS supports local SQLite and PostgreSQL 18 for deployment. The web service, OCR and scheduler run in the same application image. Public release and live Web Push validation remain separate steps. Use disposable data in staging.

## Local development and container checks

Use Python 3.14, install the dependencies in the [setup guide](SETUP_GUIDE.md), and run `python server.py`. SQLite remains the default. Set `LIFEGRAPH_DATA` to a new disposable absolute path for tests. The application reads process environment variables directly. The example env file is a reference.

With Docker Engine and the Compose plugin installed, run `docker compose up --build --wait`, open `http://127.0.0.1:8000`, and check `/api/ready`. Compose binds to loopback and uses a dedicated named volume. Upload a synthetic file, run `docker compose restart lifeos`, then sign in and retrieve the file again. Use `docker compose down` to stop the stack while retaining the volume. The image uses Python 3.14 and runs as UID and GID 10001. Its intended OCR dependencies are Tesseract with English and Hindi language data. Verify both with `docker compose exec lifeos tesseract --list-langs`. For native testing, install Tesseract and both language packs using your platform's documented package manager, then put Tesseract on PATH and run `python tests/ocr_benchmark.py`.

To test PostgreSQL with Docker, set `LIFEOS_TEST_DB_PASSWORD` to a disposable random hexadecimal password and run:
```sh
docker compose -p lifeos-postgres-test -f compose.yaml -f compose.postgres.yaml up --build --wait
```
The overlay starts PostgreSQL on the private Compose network with its own named volume. Only LifeOS listens on loopback. Stop the same Compose project with `down` while retaining its volumes. For native PostgreSQL, install `requirements-postgres.txt`, choose a dedicated empty database, set `LIFEGRAPH_DB_BACKEND=postgresql`, and inject its connection URL as `LIFEGRAPH_DATABASE_URL`. SQLite is still the default when no backend or database URL is supplied.

## Production configuration

- Set `LIFEGRAPH_ENV=production`, point `LIFEGRAPH_DATA` at an absolute writable application directory, and set `LIFEGRAPH_ALLOWED_ORIGINS` to the exact comma-separated HTTPS origins. Use `LIFEGRAPH_TRUSTED_HOSTS` for extra exact health probe host headers if needed. Leave the application behind a TLS-terminating reverse proxy. The server does not trust forwarded headers.
- Keep one application process and one instance per SQLite disk. Start the PostgreSQL deployment with one web instance until workload and capacity have been reviewed. Serve through `python server.py` with the platform-supplied `PORT`. `LIFEGRAPH_HOST` controls listening address. Production requires accounts and secure, HTTP-only, Strict SameSite cookies. Cross-origin browser requests and untrusted Host headers are rejected. Existing password throttling and workspace isolation apply. Public account creation is disabled. Provision operator-approved accounts interactively using `python server.py provision` against the mounted data directory. The first account adopts the legacy workspace.
- `LIFEGRAPH_UPLOAD_MIB` can lower the 10 MiB per-file limit. Request-level limits also apply to streamed JSON. Configure upstream traffic and request limits appropriate to your host, and complete the security review before serving public traffic.
- `GET /api/health` reports process availability. `GET /api/ready` checks SQLite access, writable storage, configured OCR languages and scheduler readiness. Production requires OCR by default. `LIFEGRAPH_REQUIRE_OCR`, `LIFEGRAPH_OCR_LANG` and `LIFEGRAPH_LOG_LEVEL` control readiness and application logging.
- Durable uploads, protected bytes, search data and scheduler history reside inside the configured database backend. SQLite stores them on the persistent mount. PostgreSQL stores attachments as private BYTEA values inside their workspace schema. The frontend static mount contains application assets only. Thumbnails and OCR caches are regenerable memory entries. Temporary document processing may use the system temp directory.
- SQLite uses a lease on the local volume. PostgreSQL uses separate database advisory leases for reminder and Web Push passes. Concurrent workspace transactions are serialized with per-schema advisory locks, and the notification occurrence uniqueness constraint remains in place. Use a direct PostgreSQL connection because the worker lease depends on session affinity. The scheduler is enabled by default. Set `LIFEGRAPH_SCHEDULER=0` only when another process owns or intentionally disables the work.

## Web Push

Use HTTPS for service worker registration and browser permission. Supply a private VAPID PEM through a secret file and set `LIFEGRAPH_VAPID_PRIVATE_KEY_FILE` and `LIFEGRAPH_VAPID_SUBJECT` to a valid contact. Keep the vault key separately in the host secret store. Existing push delivery uses generic notification IDs, expiration cleanup and retries. Provisioning and live provider delivery still require validation on the intended browser and host.

## Render and costs

The Blueprint defines one paid Docker web instance and one paid PostgreSQL 18 instance with external database connections disabled, managed internal connection configuration, required PostgreSQL TLS, readiness checks and manual deployment. Configure TLS in other production environments as well. The database volume holds originals and protected content, so this configuration does not require a separate web disk. Before creating resources, confirm the region, database capacity and compute costs. Do not count on free web hosting for durable storage or continuous scheduler execution. Check [Render persistent disk requirements](https://render.com/docs/disks), [Blueprint options](https://render.com/docs/blueprint-spec), [database TLS settings](https://render.com/docs/postgresql-creating-connecting), and [current pricing](https://render.com/pricing).

Pause writers before taking a consistent SQLite backup, or use SQLite's online backup API for each database while the application is quiescent. Store account and workspace databases together, keep vault and VAPID keys separately, and prove recovery in a fresh private volume. To roll back an application version, preserve the current volume and validate the older image against a copy of the matching snapshot before switching traffic.

## Safe SQLite migration

1. Quiesce the SQLite application and prepare a consistent, read-only snapshot of all account and workspace database files. Send only synthetic data to staging. Keep the vault key in the secret store. The import copies the existing password hashes, session hashes, encrypted metadata and attachment bytes without decrypting them. Existing session expiry rules still apply.
2. Run `python migrate_to_postgres.py SNAPSHOT_DIRECTORY` to validate the source and report aggregate counts. The default mode does not connect to PostgreSQL.
3. Provision a dedicated empty PostgreSQL database and a role that can create LifeOS schemas and tables in it. Stop application instances pointed at the target. Set `LIFEGRAPH_DATABASE_URL` privately and run `python migrate_to_postgres.py SNAPSHOT_DIRECTORY --apply`. The importer refuses existing LifeOS namespaces, copies and compares rows in the same transaction, and rebuilds search indexes before committing. Errors roll back the destination transaction. Keep the original snapshot unchanged. The migration CLI is included in the image for an operator-controlled one-off job on the private database network. Mount only the offline snapshot read-only and keep application instances stopped during the import.
4. Start a private test instance pointed at PostgreSQL. Compare record counts and links, sign in, download a known original, unlock a protected fixture using the existing vault key, and verify notification history and scheduled occurrences. Keep the prior SQLite snapshot and app version available until sign-off.

Rollback before releasing traffic by reconnecting the matching application build to the unchanged SQLite snapshot. The import is one-way. Writes made later to PostgreSQL are not copied back to SQLite. Freeze writers and take a PostgreSQL backup before any rollback after new activity. Use logical or managed PostgreSQL backups with coverage of every LifeOS schema and restore into a separate database before cutover.

SQLite FTS5 and PostgreSQL full-text search use different ranking functions. Both apply the document and reminder filters, index workspace-scoped data, and support prefix search. PostgreSQL sorts results by its own relevance score. One connection per scope and per-workspace transaction locks favor correctness over high write concurrency. PostgreSQL stores uploaded bytes inside the database, so database capacity and backup size grow with attachments.

## Initial hosting budget

On a Hobby workspace, the Blueprint sets one 2 GB web service at USD 25 per month, one 1 GB PostgreSQL instance at USD 19 per month, and 5 GB of database storage at USD 1.50 per month. The estimated total is USD 45.50 per month before taxes or usage overages. Document bytes live in PostgreSQL. No separate web-service disk or worker is required. Database storage autoscaling is disabled in the Blueprint. Review [Render pricing](https://render.com/pricing) before provisioning.

Paid web compute does not spin down on idle. The reminders worker runs inside that process and may pause during maintenance or a restart. The Hobby database recovery window is three days. Download logical exports when longer retention is needed. See [Render backup and recovery](https://render.com/docs/postgresql-backups).

Free web services spin down after 15 idle minutes, interrupting the scheduler. Free PostgreSQL expires after 30 days and has no managed backups. See [Render free limitations](https://render.com/docs/free).

## CI and verification status

GitHub Actions defines source regressions, live OCR setup, dependency audit, and a Docker upload/restart/retrieval smoke test. It has no deployment step. The workflow includes native PostgreSQL integration and API, security and scheduler replay against a disposable service database. The hosted workflow and Blueprint have not been executed. Docker built and started the Linux image on Python 3.14.11 as UID 10001. Compose reported healthy and retained a synthetic account and uploaded bytes across restart. An isolated production-mode container also reached readiness with required OCR and the scheduler lease. The container supplied Tesseract 5.5.0 with English and Hindi data. Live OCR passed for synthetic whiteboard notes, bill and refund screenshots, a printed bill, a message screenshot, and a Hindi notice. The browser verified automatic bill scheduling, the seven-day notes reminder, and refund review using extracted text. Native Windows still has no Tesseract on PATH. PostgreSQL 18.4 runs the native synthetic integration suite in a separate password-protected loopback test cluster. The existing PostgreSQL service and actual user databases were left untouched. No live Web Push was sent.

### Final local verification

- Native PostgreSQL 18.4 passed the existing API, security and scheduler replay (45 tests). Coverage includes login throttling, attachment access, vault reauthentication, search filters, PDF Studio, payment review and duplicate handoff prevention, recurring schedules, quiet hours, timezone handling, and controlled Web Push retries. No live push provider was called.
- A synthetic import preserved two accounts and workspace schemas, the saved session, password hashes, record IDs and graph links, attachment and provenance rows, vault contents, and reminder occurrence history. The import compared transferred rows and rebuilt search indexes. The source files retained their original checksums. A second import was rejected, and an invalid source value rolled back the PostgreSQL namespace.
- Concurrent scheduler ticks retained one reminder occurrence. The advisory lease rejected a second owner and could be reacquired after release. A rejected PostgreSQL connection left no SQLite databases behind. Production PostgreSQL tests cover startup readiness, operator-only registration, authentication and secure cookies.
- Docker Compose built and started a disposable PostgreSQL 18.7 and Python 3.14 stack. PostgreSQL preserved the account and attachment bytes when both containers restarted. Edge passed all seven viewport widths, conditional state reuse, storage cleanup, and live OCR flows for whiteboard notes, bills, and receipts.
- The local suites passed 66 JavaScript tests, 54 Python tests including five PostgreSQL integration tests, all 28 recognition cases, responsive SQLite browser checks and the recovery-controls browser regression.

The original PostgreSQL service, user databases and backups were untouched. The test stack used synthetic data on disposable volumes. Public Render deployment, hosted CI execution, live Web Push and production-scale concurrency remain outside local verification.
