"""Integration checks for an explicitly supplied disposable PostgreSQL server."""
import base64
import hashlib
import os
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

from cryptography.fernet import Fernet
from fastapi.testclient import TestClient


TEST_URL = os.environ.get("LIFEOS_TEST_POSTGRES_URL")
GROUPS = ("tasks", "captures", "transactions", "obligations", "payments", "events", "contacts")
CREDENTIALS = {"username": "migration-fixture", "password": "synthetic migration password"}
RAW = b"Electricity fixture original"


def disposable_database(url):
    from psycopg import connect, sql
    from psycopg.conninfo import make_conninfo

    name = "lifeos_test_" + uuid4().hex
    with connect(url, autocommit=True, connect_timeout=5) as connection:
        connection.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(name)))
    return make_conninfo(url, dbname=name)


@unittest.skipUnless(TEST_URL, "Set LIFEOS_TEST_POSTGRES_URL to a disposable PostgreSQL admin URL")
class PostgresIntegration(unittest.TestCase):
    def test_migration_preserves_accounts_relationships_files_and_occurrences(self):
        import server
        from database import postgres_connection, postgres_scope
        from lifegraph_security import SESSION_COOKIE, Security
        from migrate_to_postgres import import_snapshot

        target = disposable_database(TEST_URL)
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            fixture_time = datetime(2030, 1, 2, 9, tzinfo=UTC)
            with patch.dict(os.environ, {"LIFEGRAPH_VAULT_KEY": Fernet.generate_key().decode()}),                     patch.object(server.deployment, "scheduler", False),                     patch.object(server.notifications, "clock", lambda: fixture_time):
                with patch.multiple(server, DATA=root, DB=root / "lifegraph.sqlite3", security=Security(root)):
                    with TestClient(server.app) as source:
                        self.assertEqual(source.post("/api/account/register", json=CREDENTIALS).status_code, 200)
                        token = source.cookies.get(SESSION_COOKIE)
                        self.assertEqual(source.patch("/api/account/preferences", json={"idleMinutes": 15}).status_code, 200)
                        item = source.post("/api/files", json={
                            "name": "fixture.txt", "origin": "imported", "data": base64.b64encode(RAW).decode()
                        }).json()
                        state = {group: [] for group in GROUPS}
                        state["captures"] = [
                            {"id": "receipt", "name": "Electricity receipt", "text": "Fixture invoice", "attachment": item},
                            {"id": "multilingual", "name": "Caf\u00e9 notes", "text": "\u0939\u093f\u0928\u094d\u0926\u0940"},
                        ]
                        state["tasks"] = [{"id": "notes", "title": "Notes follow-up", "status": "pending",
                                           "due": "2030-01-02", "dueTime": "09:00", "repeat": 7, "enabled": True}]
                        state["obligations"] = [{"id": "balance", "status": "pending", "direction": "outgoing",
                                                 "amount": 120000, "source": "receipt", "title": "Electricity"}]
                        state["payments"] = [{"id": "draft", "status": "scheduled", "title": "Synthetic payment",
                                              "payee": "Example", "vpa": "example@bank", "amount": 120000,
                                              "due": "2030-02-01", "dueTime": None}]
                        state["relationships"] = [{"id": "reference", "from": "tasks/notes", "to": "captures/receipt",
                                                   "label": "Evidence"}]
                        state["settings"] = {"reminderTimeZone": "UTC"}
                        response = source.put("/api/state", json=state)
                        self.assertEqual(response.status_code, 200, response.text)
                        server.across_workspaces(server.notifications.tick)
                        events = source.get("/api/notifications").json()["events"]
                        self.assertEqual(len(events), 1)
                        self.assertEqual(source.post("/api/account/verify", json={"password": CREDENTIALS["password"]}).status_code, 200)
                        self.assertEqual(source.post("/api/vault/receipt/protect").status_code, 200)
                        saved = source.get("/api/state").json()
                        with TestClient(server.app) as separate:
                            self.assertEqual(separate.post("/api/account/register", json={
                                "username": "separate-fixture", "password": CREDENTIALS["password"]
                            }).status_code, 200)
                            other_state = {group: [] for group in GROUPS}
                            other_state["tasks"] = [{"id": "private-task", "title": "Separate account fixture"}]
                            self.assertEqual(separate.put("/api/state", json=other_state).status_code, 200)
                snapshots = {path.name: hashlib.sha256(path.read_bytes()).digest() for path in root.glob("*.sqlite3")}
                report = import_snapshot(root, target)
                self.assertEqual(report["imported_account_tables"]["accounts"], 2)
                self.assertEqual(len(report["imported_workspace_tables"]), 2)
                tables = report["imported_workspace_tables"][0]
                self.assertEqual((tables["attachments"], tables["attachment_origins"], tables["notifications"]), (1, 1, 1))
                with self.assertRaisesRegex(ValueError, "already contains"):
                    import_snapshot(root, target)
                self.assertEqual(snapshots, {path.name: hashlib.sha256(path.read_bytes()).digest()
                                             for path in root.glob("*.sqlite3")})
                with postgres_connection(target) as connection, postgres_scope(connection, "lifeos_local") as db:
                    encrypted = db.execute("SELECT payload FROM attachments WHERE id=?", (item["id"],)).fetchone()[0]
                    self.assertNotEqual(encrypted, RAW)
                    self.assertEqual(db.execute("SELECT revision FROM workspace_revision").fetchone()[0],
                                     db.execute("SELECT revision FROM search_revision").fetchone()[0])
                with patch.object(server.deployment, "database_url", target),                         patch.multiple(server, DATA=root, security=Security(root, database_url=target)):
                    with TestClient(server.app) as client:
                        self.assertEqual(client.get("/api/health").json()["storage"], "PostgreSQL")
                        client.cookies.set(SESSION_COOKIE, token)
                        self.assertEqual(client.get("/api/account").json()["idleMinutes"], 15)
                        self.assertEqual(client.get("/api/state").json(), saved)
                        for query in ("cafe", "\u0939"):
                            results = client.post("/api/search", json={"query": query}).json()["results"]
                            self.assertIn("captures/multilingual", {result["key"] for result in results})
                        self.assertEqual(client.post("/api/account/login", json=CREDENTIALS).status_code, 200)
                        self.assertEqual(client.get("/api/files/" + item["id"]).status_code, 403)
                        self.assertEqual(client.post("/api/account/verify", json={"password": CREDENTIALS["password"]}).status_code, 200)
                        self.assertEqual(client.get("/api/files/" + item["id"]).content, RAW)
                        self.assertEqual(client.get("/api/notifications").json()["events"][0]["id"], events[0]["id"])
                        with ThreadPoolExecutor(max_workers=4) as pool:
                            list(pool.map(lambda _: server.across_workspaces(server.notifications.tick), range(8)))
                        self.assertEqual(len(client.get("/api/notifications").json()["events"]), 1)
                        with TestClient(server.app) as outsider:
                            self.assertEqual(outsider.post("/api/account/login", json={
                                "username": "separate-fixture", "password": CREDENTIALS["password"]
                            }).status_code, 200)
                            self.assertEqual(outsider.get("/api/state").json(), other_state)
                            self.assertEqual(outsider.get("/api/files/" + item["id"]).status_code, 404)

    def test_failed_import_rolls_back_the_postgresql_namespace(self):
        import sqlite3
        from contextlib import closing
        from database import DatabaseUnavailable, postgres_connection
        from migrate_to_postgres import import_snapshot

        target = disposable_database(TEST_URL)
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            fixture = root / "lifegraph.sqlite3"
            with closing(sqlite3.connect(fixture)) as db, db:
                db.execute("CREATE TABLE app_state (id INTEGER PRIMARY KEY, payload TEXT)")
                db.execute("CREATE TABLE attachments (id TEXT PRIMARY KEY, name TEXT, mime TEXT, payload BLOB)")
                db.execute("INSERT INTO attachments VALUES ('fixture', ?, 'text/plain', ?)", ("invalid\x00name", RAW))
            with self.assertRaises(DatabaseUnavailable):
                import_snapshot(root, target)
            with postgres_connection(target) as db:
                self.assertEqual(db.execute("SELECT to_regnamespace('lifeos_accounts')").fetchone()[0], None)
                self.assertEqual(db.execute("SELECT to_regnamespace('lifeos_local')").fetchone()[0], None)
            with closing(sqlite3.connect(fixture)) as db:
                self.assertEqual(db.execute("SELECT payload FROM attachments").fetchone()[0], RAW)

    def test_production_postgresql_requires_authentication_and_secure_cookies(self):
        import server
        from urllib.parse import urlsplit
        from psycopg.conninfo import conninfo_to_dict
        from deployment import Deployment
        from lifegraph_security import Security

        database = conninfo_to_dict(disposable_database(TEST_URL))["dbname"]
        url = urlsplit(TEST_URL)._replace(path="/" + database).geturl()
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            environment = {"LIFEGRAPH_ENV": "production", "LIFEGRAPH_DATA": directory,
                           "LIFEGRAPH_ALLOWED_ORIGINS": "https://lifeos.example",
                           "LIFEGRAPH_DATABASE_URL": url, "LIFEGRAPH_REQUIRE_OCR": "0",
                           "LIFEGRAPH_SCHEDULER": "0"}
            with patch.dict(os.environ, environment, clear=True):
                configuration = Deployment()
            security = Security(root, required=True, database_url=url)
            security.register(CREDENTIALS["username"], CREDENTIALS["password"])
            with patch.multiple(server, DATA=root, deployment=configuration, security=security):
                with TestClient(server.app, base_url="https://lifeos.example") as client:
                    self.assertEqual(client.get("/api/ready").status_code, 200)
                    self.assertEqual(client.get("/api/state").status_code, 401)
                    self.assertEqual(client.post("/api/account/register", json=CREDENTIALS).status_code, 403)
                    login = client.post("/api/account/login", json=CREDENTIALS)
                    self.assertEqual(login.status_code, 200, login.text)
                    self.assertIn("Secure", login.headers["set-cookie"])
                    self.assertEqual(client.get("/api/state").status_code, 200)
            self.assertEqual(list(root.glob("*.sqlite3")), [])

    def test_worker_lease_excludes_peer_and_releases_on_close(self):
        from database import postgres_lease

        target = disposable_database(TEST_URL)
        with postgres_lease(target, "scheduler") as first:
            self.assertTrue(first)
            with postgres_lease(target, "scheduler") as duplicate:
                self.assertFalse(duplicate)
        with postgres_lease(target, "scheduler") as replacement:
            self.assertTrue(replacement)

    def test_connection_error_does_not_open_sqlite(self):
        import server
        from database import DatabaseUnavailable
        from lifegraph_security import Security

        url = "postgresql://fixture@127.0.0.1:1/unavailable"
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            with patch.object(server.deployment, "database_url", url),                     patch.multiple(server, DATA=root, DB=root / "lifegraph.sqlite3", security=Security(root, database_url=url)):
                with self.assertRaisesRegex(DatabaseUnavailable, "configured PostgreSQL"):
                    with TestClient(server.app):
                        pass
            self.assertEqual(list(root.glob("*.sqlite3")), [])
