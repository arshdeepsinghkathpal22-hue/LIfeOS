import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from deployment import Deployment, scheduler_lease


class DeploymentTests(unittest.TestCase):
    def test_production_fails_closed(self):
        with patch.dict(os.environ, {"LIFEGRAPH_ENV": "production"}, clear=True):
            with self.assertRaisesRegex(RuntimeError, "absolute LIFEGRAPH_DATA"):
                Deployment()
        with patch.dict(os.environ, {"LIFEGRAPH_DB_BACKEND": "postgresql"}, clear=True):
            with self.assertRaisesRegex(RuntimeError, "PostgreSQL"):
                Deployment()

    def test_scheduler_lease_is_exclusive_and_released(self):
        with tempfile.TemporaryDirectory() as temporary:
            directory = Path(temporary)
            with scheduler_lease(directory) as leader:
                self.assertTrue(leader)
                with scheduler_lease(directory) as second:
                    self.assertFalse(second)
            with scheduler_lease(directory) as replacement:
                self.assertTrue(replacement)

    def test_production_cookie_origin_readiness_and_restart(self):
        import server
        from lifegraph_security import Security

        with tempfile.TemporaryDirectory() as temporary:
            directory = Path(temporary)
            environment = {"LIFEGRAPH_ENV": "production", "LIFEGRAPH_DATA": temporary,
                           "LIFEGRAPH_ALLOWED_ORIGINS": "https://lifeos.example",
                           "LIFEGRAPH_REQUIRE_OCR": "0", "LIFEGRAPH_SCHEDULER": "0"}
            with patch.dict(os.environ, environment, clear=True):
                configuration = Deployment()
            storage = {"DATA": directory, "DB": directory / "workspace.sqlite3",
                       "deployment": configuration}
            password = "fixture password only 012"
            for restart in (False, True):
                security = Security(directory, required=True)
                if not restart:
                    security.register("operator-fixture", password)
                with patch.multiple(server, security=security, **storage):
                    with TestClient(server.app, base_url="https://lifeos.example") as client:
                        self.assertEqual(client.get("/api/ready").status_code, 200)
                        self.assertEqual(client.get("/api/state").status_code, 401)
                        self.assertEqual(client.get("https://untrusted.example/api/ready").status_code, 403)
                        login = {"username": "operator-fixture", "password": password}
                        self.assertEqual(client.post("/api/account/register", json=login).status_code, 403)
                        self.assertEqual(client.post("/api/account/login", json=login,
                                                     headers={"Origin": "https://untrusted.example"}).status_code, 403)
                        signed_in = client.post("/api/account/login", json=login, headers={"Origin": "https://lifeos.example"})
                        self.assertEqual(signed_in.status_code, 200)
                        self.assertIn("Secure", signed_in.headers["set-cookie"])
                        self.assertIn("HttpOnly", signed_in.headers["set-cookie"])
                        self.assertIn("max-age", signed_in.headers["strict-transport-security"])
                        if not restart:
                            uploaded = client.post("/api/files", json={"name": "fixture.txt", "data": "c3ludGhldGlj"})
                            self.assertEqual(uploaded.status_code, 200)
                            document = uploaded.json()["id"]
                        self.assertEqual(client.get("/api/files/" + document).content, b"synthetic")
