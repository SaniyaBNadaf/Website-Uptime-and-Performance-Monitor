from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import tempfile
import threading
import time
import unittest

from app import create_app


class _TestServerState:
    status_code = 200
    body = "Service healthy - Welcome"
    delay_seconds = 0.0


class _MockTargetHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        if _TestServerState.delay_seconds > 0:
            time.sleep(_TestServerState.delay_seconds)
        payload = _TestServerState.body.encode("utf-8")
        self.send_response(_TestServerState.status_code)
        self.send_header("Content-Type", "text/plain")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def log_message(self, format, *args):
        return


class MonitorAppTestCase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), _MockTargetHandler)
        cls.port = cls.server.server_address[1]
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.target_url = f"http://127.0.0.1:{cls.port}/health"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def setUp(self):
        _TestServerState.status_code = 200
        _TestServerState.body = "Service healthy - Welcome"
        _TestServerState.delay_seconds = 0.0

        self.tmp_dir = tempfile.TemporaryDirectory()
        self.db_path = os.path.join(self.tmp_dir.name, "test_monitor.db")
        self.app = create_app(db_path=self.db_path, start_scheduler=False)
        self.client = self.app.test_client()

    def tearDown(self):
        self.tmp_dir.cleanup()

    def test_health_and_dashboard_routes(self):
        res = self.client.get("/api/health")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.get_json()["status"], "ok")

        page = self.client.get("/")
        self.assertEqual(page.status_code, 200)
        self.assertIn(b"NetBeacon", page.data)

    def test_validation_rejects_bad_monitor_payload(self):
        res = self.client.post(
            "/api/monitors",
            json={"name": "", "url": "http://127.0.0.1:1234"},
        )
        self.assertEqual(res.status_code, 400)

        res2 = self.client.post(
            "/api/monitors",
            json={"name": "Bad Interval", "url": self.target_url, "interval_seconds": 1},
        )
        self.assertEqual(res2.status_code, 400)

    def test_full_monitor_lifecycle_incident_and_recovery(self):
        # 1. Create monitor -> initial check runs and should be UP
        create_res = self.client.post(
            "/api/monitors",
            json={
                "name": "Local Service",
                "url": self.target_url,
                "interval_seconds": 30,
                "timeout_seconds": 5,
                "expected_status": 200,
                "keyword": "Welcome",
                "degraded_threshold_ms": 150,
            },
        )
        self.assertEqual(create_res.status_code, 201)
        data = create_res.get_json()
        mon_id = data["monitor"]["id"]
        self.assertEqual(data["monitor"]["status"], "up")
        self.assertEqual(data["latest_check"]["status_code"], 200)
        self.assertEqual(data["latest_check"]["keyword_matched"], 1)

        # 2. Simulate degraded slow response
        _TestServerState.delay_seconds = 0.22
        slow_res = self.client.post(f"/api/monitors/{mon_id}/check")
        self.assertEqual(slow_res.status_code, 200)
        self.assertEqual(slow_res.get_json()["monitor"]["status"], "degraded")

        # 3. Simulate outage (HTTP 500)
        _TestServerState.delay_seconds = 0.0
        _TestServerState.status_code = 500
        down_res = self.client.post(f"/api/monitors/{mon_id}/check")
        self.assertEqual(down_res.status_code, 200)
        self.assertEqual(down_res.get_json()["monitor"]["status"], "down")

        incidents = self.client.get("/api/incidents").get_json()["incidents"]
        self.assertEqual(len(incidents), 1)
        self.assertEqual(incidents[0]["status"], "open")

        # 4. Simulate recovery -> incident resolves and recovery alert is logged
        _TestServerState.status_code = 200
        up_res = self.client.post(f"/api/monitors/{mon_id}/check")
        self.assertEqual(up_res.status_code, 200)
        self.assertEqual(up_res.get_json()["monitor"]["status"], "up")

        detail = self.client.get(f"/api/monitors/{mon_id}").get_json()
        self.assertEqual(detail["metrics"]["total_checks"], 4)
        self.assertEqual(detail["metrics"]["uptime_pct"], 75.0)
        self.assertEqual(detail["incidents"][0]["status"], "resolved")
        self.assertGreaterEqual(len(detail["alerts"]), 2)
        self.assertIsNotNone(detail["health"]["health_score"])
        self.assertEqual(detail["health"]["verdict_tag"], "Fast & Healthy")
        self.assertIn("server_ms", detail["health"]["waterfall"])

        overview = self.client.get("/api/overview").get_json()
        self.assertIn("global_health_score", overview["overview"])
        self.assertIn("plain_summary", overview["overview"])
        self.assertEqual(overview["monitors"][0]["verdict_tag"], "Fast & Healthy")

        # 5. Report page & CSV export
        report_res = self.client.get(f"/monitors/{mon_id}/report")
        self.assertEqual(report_res.status_code, 200)
        self.assertIn(b"SLA Report", report_res.data)

        csv_res = self.client.get(f"/api/monitors/{mon_id}/export")
        self.assertEqual(csv_res.status_code, 200)
        self.assertIn("text/csv", csv_res.content_type)
        self.assertIn(b"checked_at,status,status_code", csv_res.data)

        # 6. Pause, resume, and delete
        upd = self.client.put(f"/api/monitors/{mon_id}", json={"is_active": False})
        self.assertEqual(upd.status_code, 200)
        self.assertEqual(upd.get_json()["monitor"]["status"], "paused")

        del_res = self.client.delete(f"/api/monitors/{mon_id}")
        self.assertEqual(del_res.status_code, 200)
        self.assertEqual(self.client.get(f"/api/monitors/{mon_id}").status_code, 404)

    def test_keyword_mismatch_marks_monitor_down(self):
        _TestServerState.body = "Different content"
        res = self.client.post(
            "/api/monitors",
            json={
                "name": "Keyword Check",
                "url": self.target_url,
                "keyword": "ExpectedToken",
            },
        )
        self.assertEqual(res.status_code, 201)
        payload = res.get_json()
        self.assertEqual(payload["monitor"]["status"], "down")
        self.assertIn("Keyword", payload["monitor"]["last_error"])


if __name__ == "__main__":
    unittest.main()
