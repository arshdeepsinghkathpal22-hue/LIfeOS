import hashlib
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

from migration_preflight import inspect_snapshot


class MigrationPreflightTests(unittest.TestCase):
    def test_preflight_counts_records_without_mutating_source(self):
        with tempfile.TemporaryDirectory() as temporary:
            directory = Path(temporary)
            path = directory / "lifegraph.sqlite3"
            with closing(sqlite3.connect(path)) as db, db:
                db.execute("CREATE TABLE app_state (id INTEGER PRIMARY KEY, payload TEXT)")
                db.execute("CREATE TABLE attachments (id TEXT PRIMARY KEY)")
                db.execute("INSERT INTO attachments VALUES ('document')")
                db.execute("INSERT INTO app_state VALUES(1, ?)",
                           ('{"captures":[{"attachment":{"id":"document"}}],"tasks":[]}',))
            before = hashlib.sha256(path.read_bytes()).digest()
            report = inspect_snapshot(directory)["workspaces"][0]
            self.assertEqual(report["tables"]["attachments"], 1)
            self.assertEqual(report["record_counts"], {"captures": 1, "tasks": 0})
            self.assertEqual(hashlib.sha256(path.read_bytes()).digest(), before)
            with closing(sqlite3.connect(path)) as db, db:
                db.execute("DELETE FROM attachments")
            with self.assertRaisesRegex(ValueError, "unavailable attachment"):
                inspect_snapshot(directory)
