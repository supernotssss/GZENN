#!/usr/bin/env python3
"""Standard-library HTTP server for the independent hall-efficiency project."""
from __future__ import annotations

import json
import mimetypes
import subprocess
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from server import repository as repo  # noqa: E402


def load_config():
    with (ROOT / "config.json").open("r", encoding="utf-8") as fh:
        return json.load(fh)


def db_connect():
    import sqlite3
    cfg = load_config()
    path = ROOT / cfg["db_path"]
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    return conn


def json_for_script(value) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c")


class Handler(BaseHTTPRequestHandler):
    server_version = "HallEfficiency/1.0"

    def log_message(self, fmt, *args):
        sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))

    # ---------- helpers ----------
    def _send(self, status: int, body: bytes, content_type: str):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _json(self, status: int, payload):
        self._send(status, json.dumps(payload, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")

    def _error(self, status: int, message: str):
        self._json(status, {"error": message})

    def _read_json(self):
        length = int(self.headers.get("Content-Length") or 0)
        if not length:
            return {}
        try:
            return json.loads(self.rfile.read(length).decode("utf-8"))
        except Exception as exc:
            raise ValueError(f"请求体不是合法 JSON: {exc}")

    def _render_index(self):
        cfg = load_config()
        conn = db_connect()
        try:
            snapshot = repo.build_snapshot(conn)
            fscore = repo.get_fscore(conn)
        finally:
            conn.close()
        tpl = (ROOT / "static" / "index.template.html").read_text(encoding="utf-8")
        html = tpl.replace("{{SNAPSHOT_JSON}}", json_for_script(snapshot))
        html = html.replace("{{FSCORE_JSON}}", json_for_script(fscore))
        self._send(200, html.encode("utf-8"), "text/html; charset=utf-8")

    def _serve_static(self, path: str):
        rel = unquote(path).lstrip("/")
        target = (ROOT / rel).resolve()
        static_root = (ROOT / "static").resolve()
        if not str(target).startswith(str(static_root)) or not target.is_file():
            self._error(404, "Not found")
            return
        ctype = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript", "application/json"):
            ctype += "; charset=utf-8"
        self._send(200, target.read_bytes(), ctype)

    # ---------- routes ----------
    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path
        try:
            if path in ("/", "/index.html"):
                self._render_index()
                return
            if path.startswith("/static/"):
                self._serve_static(path)
                return
            if path == "/api/health":
                self._json(200, {"ok": True, "app": load_config()["app_name"]})
                return
            if path == "/api/meta":
                conn = db_connect()
                try:
                    rows = conn.execute("SELECT key, value FROM app_meta").fetchall()
                    meta = {r["key"]: json.loads(r["value"]) for r in rows}
                finally:
                    conn.close()
                self._json(200, meta)
                return
            if path == "/api/snapshot":
                conn = db_connect()
                try:
                    self._json(200, repo.build_snapshot(conn))
                finally:
                    conn.close()
                return
            if path == "/api/fscore":
                conn = db_connect()
                try:
                    self._json(200, repo.get_fscore(conn))
                finally:
                    conn.close()
                return
            if path == "/api/version":
                conn = db_connect()
                try:
                    self._json(200, list(repo.get_versions(conn)))
                finally:
                    conn.close()
                return
            if path == "/api/config":
                conn = db_connect()
                try:
                    result = repo.get_config(conn)
                finally:
                    conn.close()
                self._json(200, result or {"payload": {}, "updated_at": None})
                return
            if path == "/api/records":
                qs = parse_qs(parsed.query)
                name = (qs.get("person") or [""])[0]
                date = (qs.get("date") or [""])[0]
                if not name or not date:
                    self._error(400, "person 与 date 必填")
                    return
                conn = db_connect()
                try:
                    record = repo.get_record(conn, name, date)
                finally:
                    conn.close()
                self._json(200, record or {})
                return
            self._error(404, "Not found")
        except Exception as exc:
            self._error(500, str(exc))

    def do_PUT(self):
        parsed = urlparse(self.path)
        path = parsed.path
        cfg = load_config()
        try:
            body = self._read_json()
            if path == "/api/config":
                conn = db_connect()
                try:
                    now = repo.save_config(conn, body.get("payload", body))
                finally:
                    conn.close()
                self._json(200, {"ok": True, "updated_at": now})
                return
            if path == "/api/records":
                if not cfg.get("allow_record_write", True):
                    self._error(403, "当前配置禁止业绩写入")
                    return
                name = body.get("person")
                date = body.get("date")
                patch = body.get("values") or {}
                operator = self.headers.get("X-Operator") or cfg["default_operator"]
                if not name or not date or not isinstance(patch, dict):
                    self._error(400, "person、date、values 必填")
                    return
                conn = db_connect()
                try:
                    result = repo.update_record(conn, name, date, patch, operator)
                except ValueError as exc:
                    self._error(400, str(exc))
                    return
                finally:
                    conn.close()
                self._json(200, result)
                return
            self._error(404, "Not found")
        except Exception as exc:
            self._error(500, str(exc))


def main():
    cfg = load_config()
    db_path = ROOT / cfg["db_path"]
    if not db_path.exists():
        print("Database not found; initializing from seed snapshots...")
        subprocess.run([sys.executable, str(ROOT / "scripts" / "init_db.py")], check=True)
    server = ThreadingHTTPServer((cfg["host"], cfg["port"]), Handler)
    print(f"Serving {cfg['app_name']} at http://{cfg['host']}:{cfg['port']}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
