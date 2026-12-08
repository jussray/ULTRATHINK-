import unittest
from founder_repo_knowledge import FounderReader, ReadBlocked

FOUNDER = "11111111-1111-4111-8111-111111111111"
HEAD = "a" * 40

def row(name, owner=286642846, pull=True, private=True):
    return {"id": 1, "name": name, "full_name": "jussray/" + name,
            "owner": {"id": owner, "login": "jussray"}, "permissions": {"pull": pull},
            "private": private, "default_branch": "main", "archived": False}

class Fixture:
    def __init__(self):
        self.calls = []
        self.founder = FOUNDER
        self.github_user = {"id": 286642846, "login": "jussray"}
        self.rows = [row("owned"), row("foreign", owner=99), row("denied", pull=False)]
        self.repo = row("owned")
    def read(self, host, path, token):
        self.calls.append((host, path))
        if host == "fcr":
            return {"success": True, "data": {"founder": {"userId": self.founder}}}
        if path == "/user":
            return self.github_user
        if path.startswith("/user/repos?"):
            return self.rows
        if path == "/repos/jussray/owned":
            return self.repo
        if path.endswith("/commits/main"):
            return {"sha": HEAD}
        if path.endswith("/contents/README.md?ref=" + HEAD):
            return {"type": "file", "encoding": "base64", "content": "aGVsbG8=", "size": 5}
        raise AssertionError("Unexpected provider call")
    def reader(self):
        return FounderReader(FOUNDER, "server-token", self.read)

class FounderKnowledgeTests(unittest.TestCase):
    def test_founder_reads_both_visibilities_only_owned_and_permitted(self):
        f = Fixture()
        f.rows.append(dict(row("open", private=False), id=2))
        result = f.reader().inventory("session-token")
        self.assertEqual({r["repository"] for r in result["repositories"]}, {"jussray/owned", "jussray/open"})
        self.assertFalse(result["authorizationGranted"])
    def test_other_founder_subject_cannot_borrow_connection(self):
        f = Fixture()
        f.founder = "22222222-2222-4222-8222-222222222222"
        with self.assertRaises(ReadBlocked):
            f.reader().inventory("session-token")
        self.assertEqual(f.calls, [("fcr", "/auth/me")])
    def test_wrong_github_identity_denied_before_inventory(self):
        f = Fixture()
        f.github_user = {"id": 99, "login": "jussray"}
        with self.assertRaises(ReadBlocked):
            f.reader().inventory("session-token")
        self.assertEqual(len(f.calls), 2)
    def test_missing_session_denied_without_provider_call(self):
        f = Fixture()
        with self.assertRaises(ReadBlocked):
            f.reader().inventory("")
        self.assertEqual(f.calls, [])
    def test_file_read_bound_to_observed_head(self):
        f = Fixture()
        result = f.reader().read_file("session-token", "owned", "README.md")
        self.assertEqual((result["head"], result["content"]), (HEAD, "hello"))
    def test_secret_path_and_traversal_refused(self):
        for path in (".env", "src/../README.md", "secrets/config.json", "keys/token.pem"):
            f = Fixture()
            with self.assertRaises(ReadBlocked):
                f.reader().read_file("session-token", "owned", path)
            self.assertEqual(f.calls, [])
    def test_repository_permission_rechecked_before_read(self):
        f = Fixture()
        f.repo = row("owned", pull=False)
        with self.assertRaises(ReadBlocked):
            f.reader().read_file("session-token", "owned", "README.md")
        self.assertEqual(len(f.calls), 3)
    def test_missing_configuration_fails_closed(self):
        with self.assertRaises(ReadBlocked):
            FounderReader("", "", Fixture().read)
