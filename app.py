import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse


ROOT = Path(__file__).resolve().parent
STATIC_FILES = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/index.html": ("index.html", "text/html; charset=utf-8"),
    "/styles.css": ("styles.css", "text/css; charset=utf-8"),
    "/app.js": ("app.js", "text/javascript; charset=utf-8"),
    "/social.js": ("social.js", "text/javascript; charset=utf-8"),
    "/delete-account.html": ("delete-account.html", "text/html; charset=utf-8"),
    "/delete-account.js": ("delete-account.js", "text/javascript; charset=utf-8"),
    "/supabase-config.json": ("supabase-config.json", "application/json; charset=utf-8"),
    "/manifest.webmanifest": ("manifest.webmanifest", "application/manifest+json; charset=utf-8"),
    "/service-worker.js": ("service-worker.js", "text/javascript; charset=utf-8"),
    "/icons/peak-cut-192.png": ("icons/peak-cut-192.png", "image/png"),
    "/icons/peak-cut-512.png": ("icons/peak-cut-512.png", "image/png"),
}


def supabase_connect_sources():
    config_path = ROOT / "supabase-config.json"
    try:
        config = json.loads(config_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        print(f"Supabase configuration could not be read for the CSP: {error}", flush=True)
        return ""
    if not isinstance(config, dict):
        print("Supabase configuration must be a JSON object.", flush=True)
        return ""
    project_url = config.get("supabaseUrl", "")
    if not isinstance(project_url, str) or not project_url:
        return ""
    parsed = urlparse(project_url)
    hostname = parsed.hostname or ""
    if parsed.scheme != "https" or not hostname or any(
        not (character.isalnum() or character in ".-") for character in hostname
    ):
        return ""
    authority = hostname
    try:
        port = parsed.port
    except ValueError as error:
        print(f"Supabase URL has an invalid port for the CSP: {error}", flush=True)
        return ""
    if port:
        authority = f"{authority}:{port}"
    return f" https://{authority} wss://{authority}"


class PeakCutHandler(BaseHTTPRequestHandler):
    def send_content(self, body, content_type, status=200, head_only=False, extra_headers=None):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; script-src 'self' https://cdn.jsdelivr.net; style-src 'self'; "
            f"img-src 'self' data:; connect-src 'self'{supabase_connect_sources()} stun:; font-src 'self'; "
            "media-src 'self' https: blob:; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
        )
        self.send_header("Permissions-Policy", "camera=(self), microphone=(self), geolocation=()")
        for name, value in extra_headers or ():
            self.send_header(name, value)
        self.end_headers()
        if not head_only:
            self.wfile.write(body)

    def do_GET(self):
        self._serve_file(head_only=False)

    def do_HEAD(self):
        self._serve_file(head_only=True)

    def do_POST(self):
        body = b"Method not allowed"
        self.send_content(
            body,
            "text/plain; charset=utf-8",
            status=405,
            extra_headers=(("Allow", "GET, HEAD"),),
        )

    def _serve_file(self, head_only):
        path = urlparse(self.path).path
        entry = STATIC_FILES.get(path)
        if entry is None:
            self.send_content(b"Not found", "text/plain; charset=utf-8", status=404, head_only=head_only)
            return

        filename, content_type = entry
        content = (ROOT / filename).read_bytes()
        self.send_content(content, content_type, head_only=head_only)


if __name__ == "__main__":
    server = ThreadingHTTPServer(("127.0.0.1", 5000), PeakCutHandler)
    print("Peak Cut demo running at http://127.0.0.1:5000", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping Peak Cut demo.")
    finally:
        server.server_close()
