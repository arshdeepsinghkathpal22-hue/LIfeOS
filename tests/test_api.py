import base64, io, os, tempfile, unittest
from pathlib import Path
from unittest import mock
from PIL import Image, ImageDraw, ImageFont
from fastapi.testclient import TestClient
os.environ["LIFEGRAPH_DATA"]=tempfile.mkdtemp(prefix="lifegraph-tests-")
from server import app

def upload(data,name):return {"data":base64.b64encode(data).decode(),"name":name}
def image_payload():
    im=Image.new("RGB",(1000,400),"white")
    draw=ImageDraw.Draw(im)
    try:font=ImageFont.truetype("DejaVuSans.ttf",42)
    except OSError:font=ImageFont.load_default(size=42)
    draw.text((40,60),"LECTURE NOTES: BFS AND DFS",font=font,fill="black")
    draw.text((40,160),"ASSIGNMENT DUE TOMORROW",font=font,fill="black")
    out=io.BytesIO();im.save(out,format="PNG")
    return upload(out.getvalue(),"whiteboard.png")

class API(unittest.TestCase):
    def setUp(self):self.client=TestClient(app)
    def test_health_and_frontend(self):
        self.assertEqual(self.client.get("/").status_code,200)
        self.assertIn("LifeOS",self.client.get("/").text)
        self.assertEqual(self.client.get("/js/app.js").status_code,200)
        self.assertTrue(self.client.get("/api/health").json()["ok"])
    def test_sqlite_state_roundtrip(self):
        s={k:[] for k in ["tasks","captures","transactions","obligations","payments","events","contacts"]}
        s["tasks"]=[{"id":"1","title":"notes"}]
        self.assertEqual(self.client.put("/api/state",json=s).status_code,200)
        self.assertEqual(self.client.get("/api/state").json(),s)
    def test_state_validator_avoids_body_and_invalidates_after_write(self):
        snapshot = self.client.get("/api/state")
        condition = {"If-None-Match": snapshot.headers["etag"]}
        cached = self.client.get("/api/state", headers=condition)
        self.assertEqual((cached.status_code, cached.content), (304, b""))
        state = {key: [] for key in ("tasks", "captures", "transactions", "obligations", "payments", "events", "contacts")}
        state["tasks"] = [{"id": "etag-fixture", "title": "Synthetic"}]
        self.assertEqual(self.client.put("/api/state", json=state).status_code, 200)
        updated = self.client.get("/api/state", headers=condition)
        self.assertEqual(updated.status_code, 200)
        self.assertEqual(updated.json(), state)
        self.assertNotEqual(updated.headers["etag"], condition["If-None-Match"])

    def test_storage_classifies_new_origins_without_guessing_legacy(self):
        import pymupdf
        with pymupdf.open() as pdf:
            pdf.new_page()
            content = pdf.tobytes()
        saved = []
        try:
            for origin in (None, "generated", "imported"):
                data = upload(content, "synthetic.pdf")
                if origin:
                    data["origin"] = origin
                response = self.client.post("/api/files", json=data)
                self.assertEqual(response.status_code, 200)
                saved.append(response.json()["id"])
            categories = {item["type"]: item for item in self.client.get("/api/storage").json()["categories"]}
            for kind in ("legacy_pdf", "generated_pdf", "imported_pdf"):
                self.assertGreaterEqual(categories[kind]["bytes"], len(content))
            for file_id in saved:
                self.assertEqual(self.client.get("/api/files/" + file_id).content, content)
        finally:
            for file_id in saved:
                self.client.delete("/api/files/" + file_id)

    def test_unfinished_business_reminders_persist_independently(self):
        workspace = {name: [] for name in ("tasks", "captures", "transactions", "obligations", "payments", "events", "contacts")}
        workspace["tasks"] = [{"id": "loaned-book", "status": "in-progress", "due": "2026-12-25",
                               "reminderStart": "2026-12-22", "snoozedUntil": "2026-12-24",
                               "dismissedReminderSlot": "2026-12-22", "reminderTime": "09:30",
                               "recurrencePaused": False, "reminderDisabled": False, "repeat": 7}]
        self.assertEqual(self.client.put("/api/state", json=workspace).status_code, 200)
        with TestClient(app) as reader:
            self.assertEqual(reader.get("/api/state").json(), workspace)
        workspace["tasks"][0]["reminderStart"] = "2026-02-30"
        self.assertEqual(self.client.put("/api/state", json=workspace).status_code, 400)
        self.assertEqual(self.client.get("/api/state").json()["tasks"][0]["due"], "2026-12-25")

    def test_study_groups_and_schedule_persist_and_reject_dangling_material(self):
        state = {k: [] for k in ("tasks", "captures", "transactions", "obligations", "payments", "events", "contacts")}
        state["captures"] = [{"id": "board-a"}, {"id": "board-b"}]
        state["entities"] = [
            {"id": "dsa", "kind": "Subject", "name": "Data Structures"},
            {"id": "graphs", "kind": "Lecture", "name": "Graphs", "subjectId": "dsa", "materials": ["board-b", "board-a"]},
        ]
        state["tasks"] = [{"id": "notes", "kind": "notes", "lectureId": "graphs", "status": "pending", "repeat": 7, "enabled": True}]
        state["studyTimetable"] = [{"id": "slot", "subjectId": "dsa", "day": 1, "start": "09:00", "end": "10:00"}]
        self.assertEqual(self.client.put("/api/state", json=state).status_code, 200)
        with TestClient(app) as reader:
            self.assertEqual(reader.get("/api/state").json(), state)
        state["tasks"].append({"id": "duplicate", "kind": "notes", "lectureId": "graphs"})
        self.assertEqual(self.client.put("/api/state", json=state).status_code, 400)
        state["tasks"].pop()
        state["entities"][1]["materials"].append("missing")
        self.assertEqual(self.client.put("/api/state", json=state).status_code, 400)

    def test_personal_context_persists_entities_edges_and_manual_balances(self):
        state = {k: [] for k in ("tasks", "captures", "transactions", "obligations", "payments", "events", "contacts")}
        state["entities"] = [{"id": "laptop", "name": "Study laptop", "kind": "Product"}]
        state["captures"] = [{"id": "capture", "name": "Receipt"}]
        edge = {"id": "saved", "from": "entities/laptop", "to": "captures/capture", "label": "Source record"}
        state["relationships"] = [edge]
        repayment = {"amount": 40000, "previous": 100000, "remaining": 60000, "captureId": "capture",
                     "reference": "DEMO-REF", "verification": "manual"}
        state["obligations"] = [{"id": "deposit", "status": "pending", "direction": "incoming", "amount": 60000, "repayments": [repayment]}]
        self.assertEqual(self.client.put("/api/state", json=state).status_code, 200)
        with TestClient(app) as reader:
            self.assertEqual(reader.get("/api/state").json(), state)
        state["obligations"][0]["amount"] = 50000
        self.assertEqual(self.client.put("/api/state", json=state).status_code, 400)
        state["obligations"][0]["amount"] = 60000
        state["entities"] = []
        self.assertEqual(self.client.put("/api/state", json=state).status_code, 200)
        self.assertEqual(self.client.get("/api/state").json()["relationships"], [])

    def test_automation_state_and_dependency_cycles(self):
        state = {k: [] for k in ("tasks", "captures", "transactions", "obligations", "payments", "events", "contacts")}
        state["tasks"] = [
            {"id": "dates", "status": "completed"},
            {"id": "booking", "status": "pending", "dependsOn": ["dates"], "due": "2027-01-31",
             "dueTime": "10:00", "automation": {"trigger": "date", "recurrence": "monthly"},
             "reminderCursor": "2027-02-28", "actionHistory": [{"type": "Reminder shown", "at": "2027-02-28T10:00:00Z"}]},
        ]
        self.assertEqual(self.client.put("/api/state", json=state).status_code, 200)
        with TestClient(app) as reader:
            self.assertEqual(reader.get("/api/state").json()["tasks"], state["tasks"])
        state["tasks"][0]["dependsOn"] = ["booking"]
        self.assertEqual(self.client.put("/api/state", json=state).status_code, 400)
        self.assertEqual(self.client.get("/api/state").json()["tasks"][0].get("dependsOn"), None)
        state["tasks"][0]["dependsOn"] = ["missing"]
        self.assertEqual(self.client.put("/api/state", json=state).status_code, 400)

    def test_relationship_lifecycle(self):
        s = {k: [] for k in ("tasks", "captures", "transactions", "obligations", "payments", "events", "contacts")}
        s["contacts"] = [{"id": "friend", "name": "Sample Friend"}]
        s["events"] = [{"id": "trip", "title": "Sample Trip"}]
        edge = {"id": "link", "from": "contacts/friend", "to": "events/trip", "label": "Attends"}
        s["relationships"] = [edge]
        self.assertEqual(self.client.put("/api/state", json=s).status_code, 200)
        with TestClient(app) as reader:
            self.assertEqual(reader.get("/api/state").json()["relationships"], [edge])
        edge["label"] = "Organizes"
        self.assertEqual(self.client.put("/api/state", json=s).status_code, 200)
        self.assertEqual(self.client.get("/api/state").json()["relationships"], [edge])
        s["relationships"].append({**edge, "id": "duplicate"})
        self.assertEqual(self.client.put("/api/state", json=s).status_code, 400)
        s["relationships"] = []
        self.assertEqual(self.client.put("/api/state", json=s).status_code, 200)
        self.assertEqual(self.client.get("/api/state").json()["relationships"], [])
        s["relationships"] = [edge]
        self.assertEqual(self.client.put("/api/state", json=s).status_code, 200)
        s["events"] = []
        self.assertEqual(self.client.put("/api/state", json=s).status_code, 200)
        self.assertEqual(self.client.get("/api/state").json()["relationships"], [])

    def test_capture_session_preserves_order_and_originals(self):
        s = {k: [] for k in ("tasks", "captures", "transactions", "obligations", "payments", "events", "contacts")}
        first = self.client.post("/api/files", json=image_payload()).json()
        second = self.client.post("/api/files", json=image_payload()).json()
        enhanced = self.client.post("/api/files", json=image_payload()).json()
        pages = [{"original": first, "enhanced": enhanced}, {"original": second}]
        s["captures"] = [{"id": "session", "pages": pages}]
        self.assertEqual(self.client.put("/api/state", json=s).status_code, 200)
        with TestClient(app) as reader:
            self.assertEqual(reader.get("/api/state").json()["captures"][0]["pages"], pages)
            self.assertEqual(reader.get("/api/files/" + enhanced["id"] + "?preview=true").headers["content-disposition"].split(";")[0], "inline")
            self.assertEqual(reader.delete("/api/files/" + first["id"]).status_code, 409)
        s["captures"][0]["pages"] = [pages[1]]
        self.assertEqual(self.client.put("/api/state", json=s).status_code, 200)
        for item in (first, enhanced):
            self.assertEqual(self.client.get("/api/files/" + item["id"]).status_code, 404)
        self.assertEqual(self.client.get("/api/files/" + second["id"]).status_code, 200)
        s["captures"] = []
        self.assertEqual(self.client.put("/api/state", json=s).status_code, 200)
        self.assertEqual(self.client.get("/api/files/" + second["id"]).status_code, 404)

    def test_corrupt_pdf_rejected_on_deferred_upload(self):
        broken = upload(b"%PDF-1.7\n invalid document", "broken.pdf")
        self.assertEqual(self.client.post("/api/files", json=broken).status_code, 400)

    def test_attachment_upload_retry_is_idempotent_and_checks_original_bytes(self):
        data={**upload(b"Invoice fixture","invoice.txt"),"uploadId":"a1"*16}
        first=self.client.post("/api/files",json=data)
        self.assertEqual(first.status_code,200)
        self.assertEqual(self.client.post("/api/files",json=data).json(),first.json())
        conflict={**upload(b"Different invoice","invoice.txt"),"uploadId":data["uploadId"]}
        self.assertEqual(self.client.post("/api/files",json=conflict).status_code,409)
        self.assertEqual(self.client.get("/api/files/"+first.json()["id"]).content,b"Invoice fixture")
        self.assertEqual(self.client.delete("/api/files/"+first.json()["id"]).status_code,200)

    def test_simultaneous_extractions_share_only_the_running_job(self):
        import asyncio
        import threading
        from unittest.mock import patch
        import server

        async def exercise():
            started=threading.Event()
            release=threading.Event()

            def extract(raw,mime,qr_only):
                started.set()
                if not release.wait(5):
                    raise RuntimeError("Test did not release the synthetic OCR job")
                return {"text":"Shared extraction"}

            with patch.object(server,"extraction_result",side_effect=extract) as worker:
                first=asyncio.create_task(server.extract_once(b"same","text/plain",False))
                self.assertTrue(await asyncio.to_thread(started.wait,5))
                joined=asyncio.Event()

                async def follow():
                    joined.set()
                    return await server.extract_once(b"same","text/plain",False)

                second=asyncio.create_task(follow())
                await joined.wait()
                release.set()
                self.assertEqual(await asyncio.gather(first,second),[{"text":"Shared extraction"}]*2)
                self.assertEqual(worker.call_count,1)
                self.assertEqual(await server.extract_once(b"same","text/plain",False),{"text":"Shared extraction"})
                self.assertEqual(worker.call_count,2)
        asyncio.run(exercise())

    def test_text_extract_storage_delete(self):
        text=b"Electricity bill due tomorrow INR 1200"
        f=upload(text,"bill.txt")
        self.assertEqual(self.client.post("/api/extract",json=f).json()["text"],text.decode())
        result=self.client.post("/api/files",json=f).json()
        self.assertEqual(self.client.get("/api/files/"+result["id"]).content,text)
        summary = self.client.get("/api/storage").json()
        self.assertGreaterEqual(summary["attachmentBytes"], len(text))
        self.assertGreaterEqual(summary["databaseBytes"], summary["attachmentBytes"])
        with mock.patch("server.extraction_result", return_value={"text": "Synthetic cached OCR"}) as worker:
            image = image_payload()
            self.assertEqual(self.client.post("/api/extract", json=image).status_code, 200)
            self.assertGreater(self.client.get("/api/storage").json()["extractionCacheEntries"], 0)
            self.assertEqual(self.client.post("/api/storage/clear-processing-cache", json={}).status_code, 400)
            self.assertEqual(self.client.post("/api/storage/clear-processing-cache", json={"confirmed": True}).status_code, 200)
            cleared = self.client.get("/api/storage").json()
            self.assertEqual(cleared["extractionCacheEntries"], 0)
            self.assertEqual(cleared["thumbnailBytes"], 0)
            self.assertEqual(self.client.post("/api/extract", json=image).status_code, 200)
            self.assertEqual(worker.call_count, 2)
        self.assertEqual(self.client.get("/api/files/"+result["id"]).content,text)
        self.assertEqual(self.client.delete("/api/files/"+result["id"]).status_code,200)
        self.assertEqual(self.client.get("/api/files/"+result["id"]).status_code,404)

    def test_image_thumbnail_preserves_original(self):
        data = image_payload()
        file_id = self.client.post("/api/files", json=data).json()["id"]
        url = "/api/files/" + file_id
        preview = self.client.get(url + "?thumbnail=true")
        self.assertEqual(preview.status_code, 200)
        self.assertEqual(preview.headers["content-type"], "image/jpeg")
        self.assertIn("no-store", preview.headers["cache-control"])
        with Image.open(io.BytesIO(preview.content)) as image:
            self.assertLessEqual(max(image.size), 128)
        with mock.patch("server.Image.open", side_effect=AssertionError("Thumbnail was regenerated")):
            self.assertEqual(self.client.get(url + "?thumbnail=true").content, preview.content)
        self.assertGreaterEqual(self.client.get("/api/storage").json()["thumbnailBytes"], len(preview.content))
        self.assertEqual(self.client.get(url).content, base64.b64decode(data["data"]))

    def test_extraction_cache_is_scoped_invalidated_and_retries_warnings(self):
        import asyncio
        from unittest.mock import patch
        import server

        async def exercise():
            results = [{"text": "first"}, {"text": "", "warnings": ["OCR timed out"]},
                       {"text": "recovered"}, {"text": "second workspace"}]
            with patch.object(server, "extraction_result", side_effect=results) as worker:
                token = server.current_workspace.set("cache-test-one")
                try:
                    self.assertEqual((await server.extract_once(b"fixture", "image/png", False))["text"], "first")
                    self.assertEqual((await server.extract_once(b"fixture", "image/png", False))["text"], "first")
                    server.invalidate_extractions()
                    self.assertIn("warnings", await server.extract_once(b"fixture", "image/png", False))
                    self.assertEqual((await server.extract_once(b"fixture", "image/png", False))["text"], "recovered")
                finally:
                    server.current_workspace.reset(token)
                token = server.current_workspace.set("cache-test-two")
                try:
                    self.assertEqual((await server.extract_once(b"fixture", "image/png", False))["text"], "second workspace")
                finally:
                    server.invalidate_extractions()
                    server.current_workspace.reset(token)
                self.assertEqual(worker.call_count, 4)
                token = server.current_workspace.set("cache-test-one")
                try:
                    server.invalidate_extractions()
                finally:
                    server.current_workspace.reset(token)

        asyncio.run(exercise())
    def test_ocr_layout_and_preprocessing(self):
        from recognition_ocr import parse_layout, preprocess
        header = "level\tblock_num\tpar_num\tline_num\tleft\ttop\twidth\theight\ttext"
        tsv = header + "\n5\t1\t1\t1\t10\t20\t30\t10\tLecture\n5\t1\t1\t1\t44\t20\t16\t10\tBFS"
        text, regions = parse_layout(tsv, 100, 100)
        self.assertEqual(text, "Lecture BFS")
        self.assertEqual(regions, [{"text": text, "bounds": [.1, .2, .6, .3]}])
        image = preprocess(base64.b64decode(image_payload()["data"]))
        self.assertEqual(image.mode, "L")
        self.assertLessEqual(max(image.size), 2400)

    def test_image_ocr(self):
        active=self.client.get("/api/health").json()["ocr"]
        res=self.client.post("/api/extract",json=image_payload())
        self.assertEqual(res.status_code,200)
        if active:self.assertIn("BFS",res.json()["text"])
        else:self.assertTrue(res.json()["warnings"])
    def test_mixed_pdf_retains_page_order_and_scans_after_the_first_three_pages(self):
        from unittest.mock import patch
        import pymupdf
        with pymupdf.open() as doc:
            for index in range(7):
                page = doc.new_page()
                if index < 3:
                    page.insert_text((35, 45), f"Notice for section {index + 1}")
                else:
                    page.insert_image(page.rect, stream=base64.b64decode(image_payload()["data"]))
            payload = upload(doc.tobytes(), "mixed.pdf")
        with patch("recognition_ocr.recognize_image", return_value=("Assignment due 2027-01-03", [], [])) as ocr:
            response = self.client.post("/api/extract", json=payload)
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertEqual([page["page"] for page in data["pages"]], [1, 2, 3, 4, 5, 6])
        self.assertEqual(ocr.call_count, 3)
        self.assertTrue(any("Skipped pages: 7" in warning for warning in data["warnings"]))

    def test_pdf_creation_and_extraction(self):
        res=self.client.post("/api/pdf",json={"files":[image_payload(),image_payload()]})
        self.assertEqual(res.status_code,200)
        self.assertTrue(res.content.startswith(b"%PDF"))
        import pymupdf
        with pymupdf.open(stream=res.content,filetype="pdf") as doc:self.assertEqual(len(doc),2)
        result=self.client.post("/api/extract",json=upload(res.content,"scan.pdf"))
        self.assertEqual(result.status_code,200)
    def test_pdf_studio_mixed_edit_split_and_compression(self):
        import zipfile
        import pymupdf
        with pymupdf.open() as source:
            for label in ("First source page", "Second source page"):
                source.new_page(width=600, height=800).insert_text((120, 140), label)
            original = source.tobytes()
        files = [upload(original, "source.pdf"), image_payload()]
        inspection = self.client.post("/api/pdf-studio/inspect", json={"file": files[0]})
        self.assertEqual(inspection.status_code, 200, inspection.text)
        self.assertEqual(len(inspection.json()["pages"]), 2)
        self.assertIn("Second source", inspection.json()["pages"][1]["text"])
        self.assertTrue(inspection.json()["pages"][0]["thumbnail"])
        pages = [
            {"source": 0, "page": 1, "rotation": 90, "crop": [10, 0, 10, 0]},
            {"source": 1, "page": 0},
            {"source": 0, "page": 0},
        ]
        body = {"files": files, "pages": pages, "options": {"size": "a4", "margin": 20}}
        output = self.client.post("/api/pdf-studio/export", json=body)
        self.assertEqual(output.status_code, 200, output.text if output.status_code != 200 else "")
        with pymupdf.open(stream=output.content, filetype="pdf") as doc:
            self.assertEqual(len(doc), 3)
            self.assertEqual(doc[0].rotation, 90)
            self.assertEqual(doc[0].rect.height, 480)
            self.assertIn("Second source", doc[0].get_text())
            self.assertEqual((doc[1].rect.width, doc[1].rect.height), (842, 595))
            self.assertIn("First source", doc[2].get_text())
        compressed = self.client.post("/api/pdf-studio/export", json={**body, "options": {"quality": 45}})
        self.assertEqual(compressed.status_code, 200, compressed.text if compressed.status_code != 200 else "")
        with pymupdf.open(stream=compressed.content, filetype="pdf") as doc:
            self.assertIn("First source", doc[2].get_text())
        split = self.client.post("/api/pdf-studio/export", json={**body, "kind": "split"})
        with zipfile.ZipFile(io.BytesIO(split.content)) as archive:
            self.assertEqual(len(archive.namelist()), 3)
            with pymupdf.open(stream=archive.read("page-001.pdf"), filetype="pdf") as first:
                self.assertEqual(len(first), 1)
        png = self.client.post("/api/pdf-studio/export", json={**body, "pages": pages[:1], "kind": "png"})
        self.assertTrue(png.content.startswith(b"\x89PNG"))
        invalid = self.client.post("/api/pdf-studio/export", json={**body, "pages": [{"source": 0, "page": 99}]})
        self.assertEqual(invalid.status_code, 400)

    def test_pdf_studio_adds_searchable_text_without_replacing_the_image(self):
        from unittest.mock import patch
        import pymupdf
        with pymupdf.open() as recognized:
            recognized.new_page(width=1000, height=400).insert_text((40, 80), "Synthetic recognized lecture text")
            recognized_bytes = recognized.tobytes()
        recipe = {"files": [image_payload()], "pages": [{"source": 0, "page": 0}], "options": {"ocr": True}}
        with patch("pdf_studio.ocr_page", return_value=recognized_bytes):
            result = self.client.post("/api/pdf-studio/export", json=recipe)
        self.assertEqual(result.status_code, 200)
        with pymupdf.open(stream=result.content, filetype="pdf") as pdf:
            self.assertIn("Synthetic recognized lecture text", pdf[0].get_text())
            self.assertTrue(pdf[0].get_images())

    def test_pdf_studio_saved_source_and_password_handling(self):
        import pymupdf
        with pymupdf.open() as doc:
            doc.new_page().insert_text((100, 100), "Saved synthetic document")
            plain = doc.tobytes()
            locked = doc.tobytes(encryption=pymupdf.PDF_ENCRYPT_AES_256, owner_pw="owner-test", user_pw="reader-test")
        rejected = self.client.post("/api/pdf-studio/inspect", json={"file": upload(locked, "locked.pdf")})
        self.assertEqual(rejected.status_code, 400)
        item = self.client.post("/api/files", json=upload(plain, "saved.pdf")).json()
        inspected = self.client.post("/api/pdf-studio/inspect", json={"file": {"attachment": item["id"]}})
        self.assertEqual(inspected.status_code, 200)
        self.assertIn("Saved synthetic", inspected.json()["pages"][0]["text"])
        self.assertEqual(self.client.get("/api/files/" + item["id"]).content, plain)

    def test_reject_invalid_file_and_origin(self):
        self.assertEqual(self.client.post("/api/extract",json=upload(b"invalid","bad.jpg")).status_code,400)
        self.assertEqual(self.client.get("/api/state",headers={"origin":"https://untrusted.example"}).status_code,403)
    def test_invalid_json_and_pdf_inputs(self):
        for method, path in [("PUT","state"),("POST","extract"),("POST","files"),("POST","pdf")]:
            with self.subTest(path=path):
                self.assertEqual(self.client.request(method,"/api/"+path,content="{").status_code,400)
        self.assertEqual(self.client.post("/api/pdf",json={"files":None}).status_code,400)

    def test_capture_attachment_lifecycle_and_stale_writes(self):
        state={k:[] for k in ["tasks","captures","transactions","obligations","payments","events","contacts"]}
        original=self.client.post("/api/files",json=upload(b"original","capture.txt")).json()
        replacement=self.client.post("/api/files",json=upload(b"replacement","new.txt")).json()
        state["captures"]=[{"id":"capture","attachment":original}]
        saved=self.client.put("/api/state",json=state)
        self.assertEqual(saved.status_code,200)
        self.assertEqual(self.client.delete("/api/files/"+original["id"]).status_code,409)
        revision=saved.headers["x-workspace-revision"]
        state["captures"][0]["attachment"]=replacement
        updated=self.client.put("/api/state",json=state,headers={"x-workspace-revision":revision})
        self.assertEqual(updated.status_code,200)
        self.assertEqual(self.client.get("/api/files/"+original["id"]).status_code,404)
        state["captures"]=[]
        stale=self.client.put("/api/state?clear_attachments=true",json=state,headers={"x-workspace-revision":revision})
        self.assertEqual(stale.status_code,409)
        self.assertEqual(self.client.get("/api/files/"+replacement["id"]).content,b"replacement")
        reset=self.client.put("/api/state?clear_attachments=true",json=state,headers={"x-workspace-revision":updated.headers["x-workspace-revision"]})
        self.assertEqual(reset.status_code,200)
        self.assertEqual(self.client.get("/api/files/"+replacement["id"]).status_code,404)
if __name__=="__main__":unittest.main()
