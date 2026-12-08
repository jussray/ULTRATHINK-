import io
import json
import unittest
from founder_repo_knowledge import ReadBlocked
from founder_knowledge_app import create_app

class Reader:
    def __init__(self):
        self.calls = []
    def inventory(self, bearer):
        self.calls.append(("inventory", bearer))
        if bearer != "valid": raise ReadBlocked("private provider detail")
        return {"repositories": [{"repository": "example/private"}]}
    def read_file(self, bearer, repo, path):
        self.calls.append(("file", bearer, repo, path))
        if bearer != "valid": raise ReadBlocked("private provider detail")
        return {"content": "confidential"}

class AppTests(unittest.TestCase):
    def setUp(self):
        self.reader = Reader()
        self.app = create_app(lambda: self.reader)
    def call(self, path="/knowledge/repositories", method="GET", token="valid", query=""):
        captured = {}
        env = {"PATH_INFO": path, "REQUEST_METHOD": method, "QUERY_STRING": query,
               "wsgi.input": io.BytesIO(), "HTTP_AUTHORIZATION": "Bearer " + token if token else ""}
        def start(status, headers): captured.update(status=status, headers=dict(headers))
        body = json.loads(b"".join(self.app(env, start)))
        return captured, body
    def test_guest_denied_before_reader(self):
        result, body = self.call(token="")
        self.assertTrue(result["status"].startswith("401"))
        self.assertEqual(self.reader.calls, [])
        self.assertNotIn("repositories", body)
    def test_founder_inventory_no_cache(self):
        result, body = self.call()
        self.assertTrue(result["status"].startswith("200"))
        self.assertEqual(result["headers"]["Cache-Control"], "private, no-store")
        self.assertNotIn("Access-Control-Allow-Origin", result["headers"])
        self.assertEqual(body["repositories"][0]["repository"], "example/private")
    def test_denial_does_not_echo_provider_details(self):
        result, body = self.call(token="wrong")
        self.assertTrue(result["status"].startswith("403"))
        self.assertEqual(body, {"error": "FOUNDER_READ_DENIED"})
    def test_file_query_forwarded_only_to_authorized_reader(self):
        result, body = self.call("/knowledge/source", query="repository=owned&path=README.md")
        self.assertTrue(result["status"].startswith("200"))
        self.assertEqual(self.reader.calls, [("file", "valid", "owned", "README.md")])
        self.assertEqual(body["content"], "confidential")
    def test_mutation_and_ambiguous_parameters_rejected(self):
        self.assertTrue(self.call(method="POST")[0]["status"].startswith("405"))
        self.assertTrue(self.call("/knowledge/source", query="repository=a&repository=b&path=x")[0]["status"].startswith("400"))
        self.assertEqual(self.reader.calls, [])
    def test_configuration_failure_not_leaked(self):
        def fail(): raise ReadBlocked("secret config")
        self.app = create_app(fail)
        result, body = self.call()
        self.assertTrue(result["status"].startswith("503"))
        self.assertEqual(body, {"error": "KNOWLEDGE_UNAVAILABLE"})
