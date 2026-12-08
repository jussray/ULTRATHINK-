"""Server-side WSGI integration for the founder-bound knowledge reader."""
import json
import re
from urllib.parse import parse_qs
from founder_repo_knowledge import FounderReader, ReadBlocked


def create_app(reader_factory=FounderReader.from_environment):
    def app(environ, start_response):
        def respond(status, payload):
            body = json.dumps(payload, ensure_ascii=True).encode("utf-8")
            start_response(status, [
                ("Content-Type", "application/json; charset=utf-8"),
                ("Content-Length", str(len(body))),
                ("Cache-Control", "private, no-store"),
                ("Pragma", "no-cache"),
                ("X-Content-Type-Options", "nosniff"),
                ("Referrer-Policy", "no-referrer"),
                ("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'"),
            ])
            return [body]

        route = environ.get("PATH_INFO", "")
        if route not in ("/knowledge/repositories", "/knowledge/source"):
            return respond("404 Not Found", {"error": "NOT_FOUND"})
        if environ.get("REQUEST_METHOD") != "GET":
            return respond("405 Method Not Allowed", {"error": "READ_ONLY"})
        auth = environ.get("HTTP_AUTHORIZATION", "")
        if not isinstance(auth, str) or len(auth) > 8192:
            return respond("401 Unauthorized", {"error": "FOUNDER_SESSION_REQUIRED"})
        match = re.fullmatch(r"Bearer ([^\s,]+)", auth)
        if not match:
            return respond("401 Unauthorized", {"error": "FOUNDER_SESSION_REQUIRED"})
        query = environ.get("QUERY_STRING", "")
        if len(query) > 2048:
            return respond("400 Bad Request", {"error": "INVALID_QUERY"})
        try:
            args = parse_qs(query, strict_parsing=True, keep_blank_values=True,
                            max_num_fields=2, errors="strict")
            if route == "/knowledge/repositories":
                if args:
                    raise ValueError()
            elif (set(args) != {"repository", "path"}
                  or any(len(v) != 1 or not v[0] for v in args.values())):
                raise ValueError()
        except (ValueError, UnicodeError):
            return respond("400 Bad Request", {"error": "INVALID_QUERY"})
        try:
            reader = reader_factory()
        except Exception:
            return respond("503 Service Unavailable", {"error": "KNOWLEDGE_UNAVAILABLE"})
        try:
            bearer = match.group(1)
            if route == "/knowledge/repositories":
                result = reader.inventory(bearer)
            else:
                result = reader.read_file(bearer, args["repository"][0], args["path"][0])
            return respond("200 OK", result)
        except ReadBlocked:
            return respond("403 Forbidden", {"error": "FOUNDER_READ_DENIED"})
        except Exception:
            return respond("502 Bad Gateway", {"error": "KNOWLEDGE_UNAVAILABLE"})
    return app


application = create_app()
