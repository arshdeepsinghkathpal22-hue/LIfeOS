"""Run the existing API and security suites against disposable PostgreSQL databases."""
import os
from contextlib import contextmanager
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from test_api import API
from test_postgres import disposable_database
from test_security_search import SecurityAndSearch
from test_reminder_scheduler import Scheduler
from database import postgres_connection, postgres_scope
from workspace_store import ensure_workspace_schema
import server
from lifegraph_security import Security


def select_postgres(case, target):
    marker = patch.object(server.deployment, "database_url", target)
    marker.start()
    case.addCleanup(marker.stop)


def main():
    test_url = os.environ.get("LIFEOS_TEST_POSTGRES_URL")
    if not test_url:
        raise SystemExit("Set LIFEOS_TEST_POSTGRES_URL to a disposable PostgreSQL admin URL")
    shared = disposable_database(test_url)

    class PostgresAPI(API):
        def setUp(self):
            select_postgres(self, shared)
            super().setUp()

    class PostgresSecurity(SecurityAndSearch):
        def setUp(self):
            super().setUp()
            target = disposable_database(test_url)
            select_postgres(self, target)
            self.security.database_url = target

    class PostgresScheduler(Scheduler):
        def setUp(self):
            self.target = disposable_database(test_url)
            super().setUp()

        @contextmanager
        def connect(self):
            with postgres_connection(self.target) as raw, postgres_scope(raw, "lifeos_local") as db:
                ensure_workspace_schema(db)
                yield db

        def save(self):
            import json
            with self.connect() as db:
                db.execute("INSERT INTO app_state VALUES(1,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload",
                           (json.dumps(self.state),))

    suite = unittest.TestSuite(unittest.defaultTestLoader.loadTestsFromTestCase(item)
                               for item in (PostgresAPI, PostgresSecurity, PostgresScheduler))
    with patch.object(server, "security", Security(server.DATA, database_url=shared)):
        result = unittest.TextTestRunner(verbosity=1).run(suite)
    raise SystemExit(not result.wasSuccessful())


if __name__ == "__main__":
    main()
