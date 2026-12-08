"""Founder-scoped GitHub knowledge reader. Server-side only; no persistence."""
import base64
import datetime
import json
import os
import re
import urllib.parse
import urllib.request
import uuid

OWNER = "jussray"
OWNER_ID = 286642846
HOSTS = {"github": "https://api.github.com",
         "fcr": "https://api.foundercontrolroom.org"}
MAX_BYTES = 262144
MAX_PAGES = 100


class ReadBlocked(RuntimeError):
    """Sanitized denial. Never includes provider response bodies or credentials."""


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise ReadBlocked("Provider redirect denied")


def provider_read(host, path, token):
    if host not in HOSTS or not path.startswith("/") or path.startswith("//"):
        raise ReadBlocked("Invalid provider target")
    request = urllib.request.Request(HOSTS[host] + path, method="GET", headers={
        "Authorization": "Bearer " + token,
        "Accept": "application/json" if host == "fcr" else "application/vnd.github+json",
        "User-Agent": "ULTRATHINK-founder-knowledge",
        "Cache-Control": "no-store",
    })
    try:
        with urllib.request.build_opener(NoRedirect()).open(request, timeout=20) as response:
            raw = response.read(8 * 1024 * 1024 + 1)
            if len(raw) > 8 * 1024 * 1024:
                raise ReadBlocked("Provider response exceeds limit")
            return json.loads(raw)
    except ReadBlocked:
        raise
    except Exception:
        raise ReadBlocked("Provider read blocked") from None


def owned(row):
    return (isinstance(row, dict)
            and isinstance(row.get("owner"), dict)
            and row["owner"].get("id") == OWNER_ID
            and row["owner"].get("login") == OWNER
            and isinstance(row.get("permissions"), dict)
            and row["permissions"].get("pull") is True
            and isinstance(row.get("private"), bool)
            and isinstance(row.get("name"), str)
            and re.fullmatch(r"[A-Za-z0-9_.-]{1,100}", row["name"]) is not None
            and row.get("full_name") == OWNER + "/" + row["name"])


def source_path(path):
    if not isinstance(path, str) or len(path) > 512:
        raise ReadBlocked("Invalid source path")
    parts = path.split("/")
    if any(not p or p in (".", "..") or not re.fullmatch(r"[A-Za-z0-9_.@+ -]+", p)
           for p in parts):
        raise ReadBlocked("Invalid source path")
    for part in parts:
        p = part.lower()
        if (p.startswith(".env") or p in ("secrets", ".secrets", "credentials", ".git", ".ssh", ".aws")
                or p.endswith((".pem", ".key", ".p12", ".pfx", ".keystore"))
                or p in ("id_rsa", "id_ed25519")):
            raise ReadBlocked("Sensitive source path denied")
    return "/".join(urllib.parse.quote(p, safe="") for p in parts)


class FounderReader:
    """Use from a trusted server. Caller supplies only the current FCR bearer,
    not an owner, role, GitHub credential, destination, or provider URL.
    Results remain in memory. Never send them to public CI, logs or guest routes.
    """
    def __init__(self, founder_subject, github_token, read=provider_read):
        try:
            if not founder_subject or str(uuid.UUID(founder_subject)) != founder_subject:
                raise ValueError()
        except (ValueError, TypeError, AttributeError):
            raise ReadBlocked("Founder subject not configured") from None
        if not isinstance(github_token, str) or not github_token.strip() or any(c.isspace() for c in github_token):
            raise ReadBlocked("Founder GitHub credential not configured")
        self._subject = founder_subject
        self._token = github_token
        self._read = read

    @classmethod
    def from_environment(cls):
        return cls(os.environ.get("ULTRATHINK_FOUNDER_SUBJECT", ""),
                   os.environ.get("ULTRATHINK_FOUNDER_GITHUB_TOKEN", ""))

    def _authorize(self, bearer):
        if not isinstance(bearer, str) or not bearer or any(c.isspace() for c in bearer):
            raise ReadBlocked("Founder session required")
        try:
            reply = self._read("fcr", "/auth/me", bearer)
            if reply.get("success") is not True or reply["data"]["founder"]["userId"] != self._subject:
                raise ReadBlocked("Founder identity mismatch")
            account = self._read("github", "/user", self._token)
            if account.get("id") != OWNER_ID or account.get("login") != OWNER:
                raise ReadBlocked("GitHub owner mismatch")
        except ReadBlocked:
            raise
        except Exception:
            raise ReadBlocked("Founder verification blocked") from None

    def inventory(self, bearer):
        self._authorize(bearer)
        repos = {}
        for page in range(1, MAX_PAGES + 1):
            rows = self._read("github", "/user/repos?affiliation=owner&visibility=all&per_page=100&page=" + str(page), self._token)
            if not isinstance(rows, list):
                raise ReadBlocked("Invalid inventory response")
            for row in rows:
                if owned(row):
                    repos[row["full_name"].lower()] = {
                        "repository": row["full_name"],
                        "visibility": "private" if row["private"] else "public",
                        "default_branch": row.get("default_branch") or "UNKNOWN",
                        "head": "UNKNOWN", "ci": "UNKNOWN", "runtime": "UNKNOWN"}
            if len(rows) < 100:
                return {"repositories": [repos[k] for k in sorted(repos)],
                        "observedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
                        "scope": "founder-owned, credential-readable repositories only",
                        "authorizationGranted": False}
        raise ReadBlocked("Inventory pagination limit reached")

    def read_file(self, bearer, repo, path):
        if not isinstance(repo, str) or repo in (".", "..") or not re.fullmatch(r"[A-Za-z0-9_.-]{1,100}", repo):
            raise ReadBlocked("Invalid repository")
        safe_path = source_path(path)
        self._authorize(bearer)
        prefix = "/repos/" + OWNER + "/" + urllib.parse.quote(repo, safe="")
        metadata = self._read("github", prefix, self._token)
        if not owned(metadata) or metadata["name"].lower() != repo.lower():
            raise ReadBlocked("Repository ownership or read permission denied")
        branch = metadata.get("default_branch")
        if not isinstance(branch, str) or not branch:
            raise ReadBlocked("Default branch unknown")
        commit = self._read("github", prefix + "/commits/" + urllib.parse.quote(branch, safe=""), self._token)
        head = commit.get("sha") if isinstance(commit, dict) else None
        if not isinstance(head, str) or not re.fullmatch(r"[0-9a-f]{40}", head):
            raise ReadBlocked("Exact head unknown")
        file = self._read("github", prefix + "/contents/" + safe_path + "?ref=" + head, self._token)
        if (not isinstance(file, dict) or file.get("type") != "file"
                or file.get("encoding") != "base64" or type(file.get("size")) is not int
                or not 0 <= file["size"] <= MAX_BYTES):
            raise ReadBlocked("Unsupported source response")
        try:
            content = base64.b64decode("".join(file["content"].split()), validate=True)
            if len(content) != file["size"] or len(content) > MAX_BYTES:
                raise ValueError()
            content = content.decode("utf-8")
        except (ValueError, TypeError, KeyError, AttributeError):
            raise ReadBlocked("Invalid source content") from None
        return {"repository": metadata["full_name"], "path": path, "head": head,
                "content": content, "authorizationGranted": False,
                "classification": "founder-confidential"}
