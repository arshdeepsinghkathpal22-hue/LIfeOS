import base64
import io
import os
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
from PIL import Image
from lifegraph_security import Security, SESSION_SECONDS
import server

GROUPS=("tasks","captures","transactions","obligations","payments","events","contacts")


class SecurityAndSearch(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.root = Path(self.directory.name)
        self.now = int(time.time())
        self.security = Security(self.root,clock=lambda:self.now)
        self.patches = (patch.object(server,"DB",self.root/"lifegraph.sqlite3"),
                        patch.object(server,"security",self.security),
                        patch.dict(os.environ,{"LIFEGRAPH_VAULT_KEY":Fernet.generate_key().decode()}))
        for marker in self.patches:
            marker.start()
            self.addCleanup(marker.stop)
        self.addCleanup(self.directory.cleanup)
        self.owner = TestClient(server.app)

    def register(self, client, username):
        response=client.post("/api/account/register",json={"username":username,"password":"synthetic login fixture 123"})
        self.assertEqual(response.status_code,200,response.text)
        self.assertIn("HttpOnly",response.headers["set-cookie"])
        self.assertIn("SameSite=strict",response.headers["set-cookie"])

    def document(self):
        raw=b"Electricity private original 5000"
        response=self.owner.post("/api/files",json={"name":"personal-original.txt","data":base64.b64encode(raw).decode()})
        self.assertEqual(response.status_code,200,response.text)
        file=response.json()
        state={key:[] for key in GROUPS}
        state["captures"]=[{"id":"electrical","name":"Electricity PDF","attachment":file,"created":"2026-12-20",
                            "labels":["Bill"],"text":"Electricity amount INR 5,000\nPAN ABCDE1234F",
                            "pages":[{"original":file,"text":"Report page two references meter calibration"}]}]
        state["obligations"]=[{"id":"claim","title":"Electricity payment","direction":"outgoing","status":"pending",
                               "source":"electrical","due":"2027-02-05","amount":500000,"merchant":"Example Utility"}]
        state["tasks"]=[{"id":"done","title":"Monitor return","kind":"task","status":"completed","source":"electrical"}]
        state["contacts"]=[{"id":"clerk","name":"Example Agent"}]
        state["relationships"]=[{"id":"association","from":"contacts/clerk","to":"captures/electrical","label":"Reviewed receipt"}]
        response=self.owner.put("/api/state",json=state)
        self.assertEqual(response.status_code,200,response.text)
        return file["id"],raw

    def search(self, query="", **filters):
        response=self.owner.post("/api/search",json={"query":query,"filters":filters})
        self.assertEqual(response.status_code,200,response.text)
        return response.json()["results"]

    def test_account_access_and_expiration_are_separate_per_workspace(self):
        self.register(self.owner,"owner")
        file_id,raw=self.document()
        other=TestClient(server.app)
        self.assertEqual(other.get("/api/state").status_code,401)
        self.assertEqual(other.get("/api/files/"+file_id).status_code,401)
        self.assertEqual(other.post("/api/search",json={"query":"electricity"}).status_code,401)
        self.register(other,"other")
        self.assertIsNone(other.get("/api/state").json())
        self.assertEqual(other.get("/api/files/"+file_id).status_code,404)
        self.assertEqual(other.post("/api/search",json={"query":"electricity"}).json()["results"],[])
        self.assertEqual(self.owner.get("/api/files/"+file_id).content,raw)
        self.now+=SESSION_SECONDS+1
        self.assertEqual(self.owner.get("/api/state").status_code,401)

    def test_stale_browser_workspace_cannot_write_after_account_switch(self):
        self.register(self.owner,"previous-workspace")
        self.document()
        old=self.owner.get("/api/state")
        stale={"X-LifeGraph-Workspace":old.headers["X-LifeGraph-Workspace"],
               "X-Workspace-Revision":old.headers["X-Workspace-Revision"]}
        other=TestClient(server.app)
        self.register(other,"current-workspace")
        fresh={key:[] for key in GROUPS}
        fresh["tasks"]=[{"id":"fresh","title":"Current account only","status":"pending"}]
        self.assertEqual(other.put("/api/state",json=fresh).status_code,200)
        self.assertEqual(other.get("/api/state").headers["X-Workspace-Revision"],stale["X-Workspace-Revision"])
        self.assertEqual(other.put("/api/state",headers=stale,json=old.json()).status_code,409)
        self.assertEqual(other.post("/api/files",headers=stale,json={
            "name":"stale-upload.txt","data":"dGVzdA=="
        }).status_code,409)
        self.assertEqual(other.get("/api/state",headers=stale).status_code,409)
        for endpoint in ("/api/pdf", "/api/pdf-studio/export"):
            with self.subTest(endpoint=endpoint):
                response = other.post(endpoint, headers=stale, json={})
                self.assertEqual(response.status_code, 409)
                self.assertIn("active account changed", response.json()["detail"])
        self.assertEqual(other.get("/api/state").json()["tasks"],fresh["tasks"])

    def test_two_accounts_keep_notification_ownership_across_scheduler_restart(self):
        from datetime import UTC, datetime
        from reminder_scheduler import Notifications

        self.register(self.owner,"scheduler-owner")
        owner_file,_=self.document()
        other=TestClient(server.app)
        self.register(other,"scheduler-other")
        self.assertEqual(other.get("/api/files/"+owner_file).status_code,404)
        self.assertEqual(other.delete("/api/captures/electrical").status_code,404)
        clock=lambda:datetime(2027,1,10,9,tzinfo=UTC)
        for client,title in ((self.owner,"Owner appointment"),(other,"Other appointment")):
            state=client.get("/api/state").json() or {key:[] for key in GROUPS}
            state["settings"]={"reminderTimeZone":"UTC"}
            state["tasks"]=[{"id":"shared-fixture-id","title":title,"kind":"task","status":"pending",
                             "due":"2027-01-10","dueTime":"09:00","enabled":True}]
            self.assertEqual(client.put("/api/state",json=state).status_code,200)
        first=Notifications(server.conn,clock)
        second=Notifications(server.conn,clock)
        self.addCleanup(first.calendar.close)
        self.addCleanup(second.calendar.close)
        with patch.object(server,"notifications",first):
            self.assertTrue(server.across_workspaces(first.tick))
            owner_event=self.owner.get("/api/notifications").json()["events"][0]
            other_event=other.get("/api/notifications").json()["events"][0]
            self.assertNotEqual(owner_event["id"],other_event["id"])
            self.assertEqual(owner_event["title"],"Owner appointment")
            self.assertEqual(other_event["title"],"Other appointment")
            self.assertEqual(other.patch("/api/notifications/events/"+owner_event["id"],json={"operation":"read"}).status_code,404)
            self.assertEqual(self.owner.post("/api/notifications/claim").json()["events"][0]["id"],owner_event["id"])
        with patch.object(server,"notifications",second):
            self.assertTrue(server.across_workspaces(second.tick))
            self.assertEqual(self.owner.post("/api/notifications/claim").json()["events"],[])
            self.assertEqual(other.post("/api/notifications/claim").json()["events"][0]["id"],other_event["id"])
            self.assertEqual(len(self.owner.get("/api/notifications").json()["events"]),1)
            self.assertEqual(len(other.get("/api/notifications").json()["events"]),1)

    def test_password_reauthentication_and_encrypted_protected_original(self):
        self.register(self.owner,"vault-owner")
        file_id,raw=self.document()
        self.assertEqual(self.owner.post("/api/vault/electrical/protect").status_code,403)
        self.assertEqual(self.owner.post("/api/account/verify",json={"password":"synthetic login fixture 123"}).status_code,200)
        self.assertEqual(self.owner.post("/api/vault/electrical/protect").status_code,200)
        with server.conn() as db:
            row=db.execute("SELECT payload,name FROM attachments WHERE id=?",(file_id,)).fetchone()
            self.assertNotEqual(row[0],raw)
            self.assertEqual(row[1],"Protected file")
            self.assertNotIn("meter calibration",db.execute("SELECT payload FROM app_state").fetchone()[0])
        self.assertNotIn("electrical",[result["key"].split("/")[-1] for result in self.search("meter")])
        self.assertEqual(self.owner.get("/api/files/"+file_id).content,raw)
        self.assertEqual(self.owner.post("/api/account/lock-vault").status_code,200)
        self.assertEqual(self.owner.get("/api/files/"+file_id).status_code,403)
        self.assertEqual(self.owner.get("/api/vault/electrical").status_code,403)
        self.assertEqual(self.owner.post("/api/pdf-studio/inspect",json={"file":{"attachment":file_id}}).status_code,403)
        self.assertEqual(self.owner.delete("/api/captures/electrical?cascade=true").status_code,403)
        self.owner.post("/api/account/verify",json={"password":"synthetic login fixture 123"})
        self.assertEqual(self.owner.delete("/api/captures/electrical?cascade=true").status_code,200)
        self.assertEqual(self.owner.get("/api/files/"+file_id).status_code,404)
        self.assertEqual(self.search("meter"),[])
        self.assertFalse(self.owner.get("/api/state").json()["obligations"])

    def test_failed_password_attempts_and_logout(self):
        self.register(self.owner,"limited")
        client=TestClient(server.app)
        for _ in range(5):
            result=client.post("/api/account/login",json={"username":"limited","password":"incorrect fixture"})
            self.assertEqual(result.status_code,401)
        result=client.post("/api/account/login",json={"username":"limited","password":"synthetic login fixture 123"})
        self.assertEqual(result.status_code,429)
        self.now+=901
        self.assertEqual(client.post("/api/account/login",json={"username":"limited","password":"synthetic login fixture 123"}).status_code,200)
        self.assertEqual(client.post("/api/account/logout").status_code,200)
        self.assertEqual(client.get("/api/state").status_code,401)

    def test_amount_text_pages_combined_filters_and_deletion(self):
        self.register(self.owner,"search-owner")
        self.document()
        hits=self.search("5000")
        self.assertIn("captures/electrical",[item["key"] for item in hits])
        matches=self.search("meter calibration",status="open",capturedFrom="2026-12-01",capturedTo="2026-12-31",dueFrom="2027-02-01",person="Example Agent")
        self.assertEqual([item["key"] for item in matches],["captures/electrical"])
        self.assertIn("\x02",matches[0]["snippet"])
        self.assertEqual(self.search("meter",capturedFrom="2027-01-01"),[])
        self.assertEqual([item["key"] for item in self.search("monitor",group="tasks",status="completed")],["tasks/done"])
        self.assertEqual(self.search("ABCDE1234F"),[])
        self.assertEqual(self.search(""),self.search())
        self.assertEqual(self.search("?"),[])
        self.owner.delete("/api/captures/electrical?cascade=true")
        self.assertEqual(self.search("meter calibration"),[])
        self.assertEqual(self.search("monitor"),[])

    def test_browser_delivery_polling_does_not_extend_the_app_lock(self):
        self.register(self.owner,"short-session")
        self.assertEqual(self.owner.patch("/api/account/preferences",json={"idleMinutes":5}).status_code,200)
        self.now+=250
        self.assertEqual(self.owner.get("/api/notifications").status_code,200)
        self.now+=51
        self.assertEqual(self.owner.get("/api/state").status_code,401)

    def test_saved_ocr_from_photos_and_screenshots_is_indexed(self):
        self.register(self.owner,"image-search")
        state={key:[] for key in GROUPS}
        raw=io.BytesIO()
        Image.new("RGB",(32,32),"white").save(raw,format="PNG")
        for kind,name,word in (("photo","fixture-camera.png","meterstone"),("screenshot","fixture-screenshot.png","pixelstone")):
            payload={"name":name,"data":base64.b64encode(raw.getvalue()).decode()}
            response=self.owner.post("/api/files",json=payload)
            self.assertEqual(response.status_code,200)
            file=response.json()
            state["captures"].append({"id":kind,"name":name,"created":"2027-01-09","pages":[{"original":file,
                                      "text":"Synthetic pre-extracted OCR "+word}]})
        self.assertEqual(self.owner.put("/api/state",json=state).status_code,200)
        self.assertEqual([item["key"] for item in self.search("meterstone",type="photo")],["captures/photo"])
        self.assertEqual([item["key"] for item in self.search("pixelstone",type="screenshot")],["captures/screenshot"])
        self.assertEqual(self.search("pixelstone",type="photo"),[])

    def test_account_deletion_revokes_sessions_and_removes_workspace(self):
        self.register(self.owner,"delete-owner")
        file_id,_=self.document()
        other_session=TestClient(server.app)
        self.assertEqual(other_session.post("/api/account/login",json={"username":"delete-owner","password":"synthetic login fixture 123"}).status_code,200)
        self.assertEqual(self.owner.post("/api/account/delete",json={"password":"synthetic login fixture 123","confirmation":"DELETE"}).status_code,200)
        self.assertEqual(other_session.get("/api/files/"+file_id).status_code,401)
        self.assertEqual(self.owner.get("/api/state").status_code,401)
        with server.conn() as db:
            self.assertIsNone(db.execute("SELECT 1 FROM attachments WHERE id=?",(file_id,)).fetchone())

    def test_handoff_binds_review_and_prevents_repeating_attempt(self):
        self.register(self.owner,"payment-owner")
        state={key:[] for key in GROUPS}
        details={"payee":"Synthetic Shop","vpa":"synthetic@bank","amount":55001,"title":"Test draft",
                 "reference":"SYNTH-1","due":"2027-01-01","dueTime":None}
        state["payments"]=[{"id":"draft","status":"scheduled",**details}]
        self.assertEqual(self.owner.put("/api/state",json=state).status_code,200)
        path="/api/payments/draft/handoff"
        self.assertEqual(self.owner.post(path,json=details).status_code,400)
        reviewed={**details,"confirmed":True}
        self.assertEqual(self.owner.post(path,json={**reviewed,"amount":55000}).status_code,409)
        outsider=TestClient(server.app)
        self.register(outsider,"other-payee")
        self.assertEqual(outsider.post(path,json=reviewed).status_code,404)
        result=self.owner.post(path,json=reviewed)
        self.assertEqual(result.status_code,200,result.text)
        self.assertIn("am=550.01",result.json()["uri"])
        self.assertEqual(self.owner.post(path,json=reviewed).status_code,409)
        saved=self.owner.get("/api/state").json()
        self.assertEqual(saved["payments"][0]["status"],"unverified")
        self.assertEqual(saved["transactions"],[])

    def test_pdf_studio_masks_sensitive_text_and_suppresses_automatic_thumbnail(self):
        import pymupdf
        self.register(self.owner,"studio-owner")
        with pymupdf.open() as pdf:
            pdf.new_page().insert_text((40,50),"Synthetic identity PAN ABCDE1234F")
            pdf.new_page().insert_text((40,50),"Ordinary sample page")
            data=base64.b64encode(pdf.tobytes()).decode()
        result=self.owner.post("/api/pdf-studio/inspect",json={"file":{"name":"fixture.pdf","data":data}})
        self.assertEqual(result.status_code,200,result.text)
        sensitive,normal=result.json()["pages"]
        self.assertEqual(sensitive["sensitive"],["PAN"])
        self.assertEqual(sensitive["thumbnail"],"")
        self.assertNotIn("ABCDE1234F",sensitive["text"])
        self.assertTrue(normal["thumbnail"])

    def test_delete_capture_keeps_responsibility_and_delivery_cursor(self):
        from datetime import UTC, datetime
        self.register(self.owner,"retained-notes")
        file_id,_=self.document()
        state=self.owner.get("/api/state").json()
        retained=state["tasks"][0]
        retained.update(status="pending",due="2027-01-08",enabled=True,repeat=0)
        self.assertEqual(self.owner.put("/api/state",json=state).status_code,200)
        with patch.object(server.notifications,"clock",lambda:datetime(2027,1,8,12,tzinfo=UTC)):
            server.notifications.tick()
            before=self.owner.get("/api/notifications").json()["events"]
            event=next(item for item in before if item["recordId"]==retained["id"])
            self.assertEqual(event["source"],"electrical")
            self.assertEqual(self.owner.delete("/api/captures/electrical").status_code,200)
            server.notifications.tick()
            after=self.owner.get("/api/notifications").json()["events"]
            matching=[item for item in after if item["recordId"]==retained["id"]]
            self.assertEqual([(item["id"],item["source"]) for item in matching],[(event["id"],"")])
        self.assertEqual(self.owner.get("/api/files/"+file_id).status_code,404)
        self.assertEqual(self.search("meter calibration"),[])
        self.assertEqual(self.owner.get("/api/state").json()["tasks"][0]["status"],"pending")
