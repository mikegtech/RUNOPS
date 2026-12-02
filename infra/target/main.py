"""The disposable, synthetic RUNOPS health target."""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json

from opentelemetry import trace


TRACER = trace.get_tracer("runops.target")


class HealthHandler(BaseHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def respond(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == "/ping":
            self.respond(200, {"status": "Healthy"})
        else:
            self.respond(404, {"status": "unknown-route"})

    def do_POST(self):
        if self.path != "/invocations":
            self.respond(404, {"status": "unknown-route"})
            return
        try:
            size = int(self.headers.get("Content-Length", "0"))
            request = json.loads(self.rfile.read(size)) if 0 < size <= 64 else None
        except (UnicodeError, ValueError):
            request = None
        if request != {"op": "health"}:
            self.respond(400, {"status": "invalid-request"})
            return
        with TRACER.start_as_current_span("runops.target.health"):
            self.respond(200, {"status": "ok"})


if __name__ == "__main__":
    ThreadingHTTPServer(("0.0.0.0", 8080), HealthHandler).serve_forever()
