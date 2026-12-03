"""Monitor regression tests; no Docker, network or real alert destination needed."""
from email.message import Message
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch, MagicMock

import monitor


class MonitorTests(unittest.TestCase):
    @patch("monitor.docker", side_effect=["abc", "running|healthy"])
    def test_database_healthy(self, docker):
        self.assertIsNone(monitor.check_service("db"))
        self.assertIn("label=com.docker.compose.project=devflow-demo-staging", docker.call_args_list[0].args)

    @patch("monitor.docker", return_value="abc\nother")
    def test_duplicate_service_is_unhealthy(self, docker):
        self.assertIn("exactly one", monitor.check_service("web"))

    @patch("monitor.docker", side_effect=["abc", "running|unhealthy"])
    def test_unhealthy_database(self, docker):
        self.assertIsNotNone(monitor.check_service("db"))

    def test_api_must_not_be_cacheable(self):
        client = MagicMock()
        response = client.open.return_value.__enter__.return_value
        # The monitor uses the response object, not the context manager result.
        response = client.open.return_value
        response.code = 401
        response.headers = Message()
        self.assertFalse(monitor.probe(client, "http://127.0.0.1/api/projects", {401}, api=True))
        response.headers["Cache-Control"] = "no-store"
        self.assertTrue(monitor.probe(client, "http://127.0.0.1/api/projects", {401}, api=True))
        response.code = 200
        self.assertFalse(monitor.probe(client, "http://127.0.0.1/api/projects", {401}, api=True))

    def test_redirect_is_not_followed(self):
        self.assertIsNone(monitor.NoRedirect().redirect_request(None, None, 302, "", {}, "https://example.invalid"))

    def test_notification_transitions(self):
        issues = ["db: unhealthy"]
        self.assertIsNone(monitor.notification([], {}, 100))
        self.assertEqual(monitor.notification(issues, {}, 100)["status"], "degraded")
        previous = {"issues": issues, "sent_at": 100}
        self.assertIsNone(monitor.notification(issues, previous, 101))
        self.assertEqual(monitor.notification(issues, previous, 3700)["status"], "degraded")
        self.assertEqual(monitor.notification([], previous, 101)["status"], "recovered")

    @patch("monitor.send_webhook")
    def test_alert_deduplication_and_recovery(self, send):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            secret = root / "webhook"
            secret.write_text("https://example.invalid/secret")
            secret.chmod(0o600)
            state = root / "state"
            monitor.notify(["db: unhealthy"], secret, state, now=100)
            monitor.notify(["db: unhealthy"], secret, state, now=101)
            self.assertEqual(send.call_count, 1)
            monitor.notify([], secret, state, now=102)
            self.assertEqual(send.call_count, 2)
            self.assertEqual(send.call_args.args[1]["status"], "recovered")
            saved = (state / "notification.json").read_text()
            self.assertNotIn("secret", saved)
            self.assertEqual(json.loads(saved)["issues"], [])

    @patch("monitor.send_webhook", side_effect=OSError("test failure"))
    def test_failed_delivery_does_not_mark_alert_sent(self, send):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            secret = root / "webhook"
            secret.write_text("https://example.invalid/secret")
            secret.chmod(0o600)
            with self.assertRaises(OSError):
                monitor.notify(["db: unhealthy"], secret, root / "state", now=100)
            self.assertFalse((root / "state" / "notification.json").exists())

    @patch("monitor.send_webhook")
    def test_world_readable_secret_rejected(self, send):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            secret = root / "webhook"
            secret.write_text("https://example.invalid/secret")
            secret.chmod(0o644)
            with self.assertRaises(ValueError):
                monitor.notify(["db: unhealthy"], secret, root / "state", now=100)
            send.assert_not_called()

    def test_discord_payload_disables_mentions_and_bounds_content(self):
        for status in ("degraded", "recovered", "test"):
            event = {"project": monitor.PROJECT, "status": status, "checks": ["@everyone " * 300]}
            payload = monitor.webhook_payload(event, "discord")
            self.assertEqual(payload["allowed_mentions"], {"parse": []})
            self.assertLessEqual(len(payload["content"]), 1900)
            self.assertIn("DevFlow Hub", payload["content"])
            self.assertEqual(monitor.webhook_payload(event, "generic"), event)

    @patch("monitor.opener")
    def test_discord_delivery_requires_confirmation(self, opener):
        client = opener.return_value
        client.open.return_value.__enter__.return_value.code = 200
        event = {"project": monitor.PROJECT, "status": "degraded", "checks": ["db: unhealthy"]}
        monitor.send_webhook("https://discord.com/api/webhooks/123/fake-token", event, "discord")
        request = client.open.call_args.args[0]
        self.assertEqual(request.full_url, "https://discord.com/api/webhooks/123/fake-token?wait=true")
        self.assertEqual(json.loads(request.data), monitor.webhook_payload(event, "discord"))
        self.assertEqual(request.get_method(), "POST")

    @patch("monitor.opener")
    def test_discord_rejects_untrusted_destinations(self, opener):
        for url in ("https://example.invalid/api/webhooks/123/token",
                    "https://discord.com.evil.invalid/api/webhooks/123/token",
                    "https://discord.com/api/webhooks/123/token?thread_id=1",
                    "https://discord.com:444/api/webhooks/123/token",
                    "https://discord.com/other"):
            with self.assertRaises(ValueError):
                monitor.send_webhook(url, {}, "discord")
        opener.assert_not_called()

    @patch("monitor.send_webhook")
    def test_notify_passes_explicit_discord_format(self, send):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            secret = root / "webhook"
            secret.write_text("https://discord.com/api/webhooks/123/fake-token")
            secret.chmod(0o600)
            monitor.notify(["db: unhealthy"], secret, root / "state", now=100,
                           webhook_format="discord")
            self.assertEqual(send.call_args.args[2], "discord")

    def test_non_https_webhook_rejected(self):
        with self.assertRaises(ValueError):
            monitor.send_webhook("http://example.invalid", {})


if __name__ == "__main__":
    unittest.main()
