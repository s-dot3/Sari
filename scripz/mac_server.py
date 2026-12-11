"""Loopback-only Scripz server and single-video job manager. Python 3.9+."""
from __future__ import annotations

import ipaddress
import json
import math
import mimetypes
import os
from pathlib import Path
import re
import secrets
import shutil
import signal
import socket
import subprocess as sp
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import quote, unquote, urlsplit

ROOT = Path(__file__).resolve().parent
STATIC = Path(os.getenv("SCRIPZ_WEB", ROOT / "web")).resolve()
BIN = Path(os.getenv("SCRIPZ_BIN", ROOT / "bin")).resolve()
CACHE = Path(os.getenv("SCRIPZ_CACHE", Path.home() / "Library/Caches/Scripz"))
PORT = 47831
HOSTS = {f"127.0.0.1:{PORT}", f"localhost:{PORT}"}
VALID_QUALITY = ("best", "1080", "720", "480")
TYPES = {"mp4":"video/mp4", "mov":"video/quicktime", "mkv":"video/x-matroska",
         "webm":"video/webm", "m4v":"video/mp4", "avi":"video/x-msvideo", "ts":"video/mp2t"}
MAX_SECONDS = 7200
TTL = 1800
JOBS = {}
LOCK = threading.RLock()
SLOTS = threading.Semaphore(2)


class JobError(Exception):
    pass


def validate(url, resolve=False):
    if not isinstance(url, str) or len(url) > 8192 or re.search(r"[\x00-\x20\x7f\\]", url):
        raise ValueError
    parsed = urlsplit(url)
    host = (parsed.hostname or "").rstrip(".").lower()
    if (parsed.scheme not in {"http", "https"} or not host or parsed.username is not None
            or parsed.port not in {None, 80, 443} or host.endswith((".local", ".localhost"))
            or host == "localhost" or "%" in host):
        raise ValueError
    try:
        addresses = [ipaddress.ip_address(host)]
    except ValueError:
        addresses = []
        if "." not in host:
            raise ValueError
        if resolve:
            try:
                addresses = [ipaddress.ip_address(item[4][0]) for item in
                             socket.getaddrinfo(host, parsed.port or 443, type=socket.SOCK_STREAM)]
            except (OSError, UnicodeError):
                raise JobError("Couldn’t reach that site. Check the link and your connection.")
    if any(not ip.is_global or ip.is_multicast for ip in addresses):
        raise ValueError


def title_for_file(title):
    cleaned = re.sub(r'[\x00-\x1f\x7f/\\:*?"<>|\u202a-\u202e\u2066-\u2069]+', " ", title)
    return " ".join(cleaned.split()).encode()[:180].decode(errors="ignore").strip(". ") or "Scripz video"


def explain(error):
    message = error.lower()
    if "drm" in message or "copyright" in message:
        return "This video is protected or unavailable. Try a public, unprotected video."
    if any(s in message for s in ("sign in", "log in", "login", "private", "members-only", "cookies", "not a bot", "age-restricted")):
        return "The site requires sign-in or verification. Try a public video that opens without an account."
    if "requested format" in message:
        return "No video is available at this quality. Try Best."
    if any(s in message for s in ("unsupported url", "no video", "no formats", "not a valid url")):
        return "No downloadable video found. Try the original video page or a direct media link."
    if "space left" in message:
        return "Storage is full. Free up space on this Mac and try again."
    if "429" in message or "too many requests" in message:
        return "The site is rate limiting downloads. Try again later."
    if "403" in message or "forbidden" in message:
        return "The site refused the download. Try a fresh public link."
    if "404" in message or "unavailable" in message:
        return "That video is unavailable. Check the link or try another video."
    if "timed out" in message:
        return "The site took too long to respond. Try again."
    return "Couldn’t get a video from this page. Try the original public video link."


def arguments(url, quality):
    # Keep audio alongside video. Prefer a playable MP4 when equally good options exist.
    cap = "" if quality == "best" else f"[height<=?{quality}]"
    selection = f"bv{cap}+ba/b{cap}/bv{cap}"
    return [
        str(BIN / "yt-dlp"), "--ignore-config", "--no-plugin-dirs", "--no-playlist",
        "--playlist-items", "1", "--match-filters", "!is_live",
        "--socket-timeout", "20", "--retries", "3", "--fragment-retries", "3",
        "--abort-on-unavailable-fragments", "--no-cache-dir", "--no-colors",
        "--ffmpeg-location", str(BIN), "--js-runtimes", "deno:" + str(BIN / "deno"),
        "--no-simulate", "--newline", "--progress", "--progress-delta", "0.4",
        "--print", "before_dl:TITLE:%(title)j",
        "--progress-template", "download:DATA:%(progress._percent_str)s",
        "--progress-template", "postprocess:POST:%(progress.status)s",
        "--print", "after_move:FILE:%(filepath)j",
        "--format", selection, "--format-sort", "res,fps,vcodec:h264,acodec:aac,ext:mp4:m4a",
        "--merge-output-format", "mp4/mkv", "--remux-video", "avi>mp4/flv>mp4/ts>mp4/mpeg>mp4/wmv>mkv", "-o", "video.%(ext)s", "--", url,
    ]


def verify(path):
    try:
        probe = sp.run([str(BIN / "ffprobe"), "-v", "error", "-protocol_whitelist", "file",
                        "-show_entries", "stream=codec_type,width,height:stream_disposition=attached_pic:format=duration,format_name",
                        "-of", "json", str(path)], capture_output=True, timeout=35, check=True)
        meta = json.loads(probe.stdout)
        duration = float(meta.get("format", {}).get("duration", 0))
        valid = any(x.get("codec_type") == "video" and x.get("height") and x.get("width")
                    and not x.get("disposition", {}).get("attached_pic") for x in meta["streams"])
        if not valid or not math.isfinite(duration) or duration <= 0:
            raise ValueError
        # Choose the extension from the container, even for a signed URL without a suffix.
        fmt = meta["format"]["format_name"].split(",")
        if "mp4" in fmt:
            return "mov" if path.suffix.lower() == ".mov" else "mp4"
        if "matroska" in fmt:
            return "webm" if path.suffix.lower() == ".webm" else "mkv"
        if "mpegts" in fmt:
            return "ts"
        if "avi" in fmt:
            return "avi"
        raise ValueError
    except (sp.SubprocessError, KeyError, ValueError, TypeError) as exc:
        raise JobError("The file has no playable video stream. Try another video or quality.") from exc


def stop_process(proc):
    if proc and proc.poll() is None:
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass


class Job:
    def __init__(self, url, quality):
        self.id = secrets.token_hex(16)
        self.url = url
        self.quality = quality
        self.data = dict(id=self.id, state="queued", detail="Waiting for a download slot", progress=None)
        self.started = self.modified = time.monotonic()
        self.folder = Path(tempfile.mkdtemp(prefix="job-", dir=CACHE))
        self.proc = None
        self.path = None
        self.finished = False

    def update(self, **fields):
        with LOCK:
            if self.data["state"] == "cancelled":
                return
            self.data.update(fields)
            self.modified = time.monotonic()

    def cancel(self, timeout=False):
        with LOCK:
            if self.data["state"] not in ("queued", "working"):
                return
            self.update(state="cancelled", progress=None,
                        detail="Download timed out." if timeout else "Download cancelled.")
            stop_process(self.proc)

    def run(self):
        try:
            with SLOTS:
                if self.data["state"] == "cancelled":
                    return
                self.update(state="working", detail="Finding video and audio…")
                validate(self.url, resolve=True)
                if shutil.disk_usage(CACHE).free < 1024**3:
                    raise JobError("Free up at least 1 GB on this Mac before downloading.")
                self.download()
        except JobError as exc:
            self.update(state="error", detail=str(exc), progress=None)
        except (ValueError, UnicodeError):
            self.update(state="error", detail="Use a public HTTP or HTTPS video link.", progress=None)
        except (OSError, sp.SubprocessError):
            self.update(state="error", detail="The local video tools failed. Check available storage and try again.", progress=None)
        finally:
            stop_process(self.proc)
            self.url = None
            if self.data["state"] != "ready":
                shutil.rmtree(self.folder, ignore_errors=True)
            self.finished = True

    def download(self):
        with LOCK:
            if self.data["state"] == "cancelled":
                return
            env = {**os.environ, "PATH": str(BIN) + ":/usr/bin:/bin", "PYTHONNOUSERSITE": "1", "LANG": "en_US.UTF-8"}
            self.proc = sp.Popen(arguments(self.url, self.quality), cwd=self.folder, env=env,
                                 stdin=sp.DEVNULL, stdout=sp.PIPE, stderr=sp.STDOUT,
                                 start_new_session=True, text=True, errors="replace")
        title, file, errors = "Scripz video", None, ""
        with self.proc.stdout as lines:
            for raw in lines:
                line = raw.strip()
                if line.startswith("TITLE:"):
                    title = str(json.loads(line[6:]))
                    self.update(detail="Downloading video…")
                elif line.startswith("DATA:"):
                    match = re.search(r"([0-9.]+)%", line)
                    pct = min(99, max(0, int(float(match[1])))) if match else None
                    self.update(progress=pct, detail="Downloading media…")
                elif line.startswith("POST:"):
                    self.update(progress=None, detail="Preparing your file…")
                elif line.startswith("FILE:"):
                    file = Path(json.loads(line[5:]))
                else:
                    errors = (errors + "\n" + line)[-4096:]
        if self.proc.wait() or not file:
            if not file and self.proc.returncode == 0:
                raise JobError("No finished video found. Live streams and empty playlists are unsupported.")
            raise JobError(explain(errors))
        path = (self.folder / file).resolve()
        if path.parent != self.folder.resolve() or not path.is_file() or path.stat().st_size < 128:
            raise JobError("The video file was incomplete. Try again.")
        self.update(detail="Checking the video…", progress=None)
        ext = verify(path)
        self.path = path
        self.update(state="ready", progress=100, filename=title_for_file(title) + "." + ext, detail="Your video is ready.")


def reap():
    while True:
        time.sleep(15)
        now = time.monotonic()
        with LOCK:
            for job in list(JOBS.values()):
                if not job.finished:
                    if shutil.disk_usage(CACHE).free < 512 * 1024**2:
                        job.cancel()
                    if now - job.started > MAX_SECONDS:
                        job.cancel(timeout=True)
                elif now - job.modified > TTL:
                    JOBS.pop(job.id, None)
                    shutil.rmtree(job.folder, ignore_errors=True)


class Handler(BaseHTTPRequestHandler):
    server_version = "Scripz"
    timeout = 15

    def log_message(self, *args):
        pass  # Keep links and local file identifiers out of logs.

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "frame-ancestors 'none'; base-uri 'self'; object-src 'none'")
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        super().end_headers()

    def reply(self, code, data):
        body = json.dumps(data, ensure_ascii=True).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def send_asset(self, path, filename=None):
        try:
            stream = path.open("rb")
        except OSError:
            return self.reply(404, {"error":"The file is no longer available. Download it again."})
        with stream:
            self.send_response(200)
            kind = mimetypes.guess_type(str(path))[0] or "application/octet-stream"
            if filename:
                kind = TYPES[filename.rsplit(".", 1)[-1]]
                fallback = filename.encode("ascii", "ignore").decode()
                if not fallback.split(".")[0].strip():
                    fallback = "Scripz." + filename.rsplit(".", 1)[-1]
                self.send_header("Content-Disposition", f"""attachment; filename="{fallback}"; filename*=UTF-8''{quote(filename, safe='')}""")
            if path.suffix == ".mjs" and not filename:
                kind = "text/javascript"
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(os.fstat(stream.fileno()).st_size))
            self.end_headers()
            if self.command != "HEAD":
                self.connection.settimeout(120)
                shutil.copyfileobj(stream, self.wfile, 512 * 1024)

    def route(self):
        host = self.headers.get("Host", "")
        if host not in HOSTS:
            return self.reply(403, {"error":"Open Scripz on this Mac."})
        method, path = self.command, self.path.partition("?")[0]
        if method in ("POST", "DELETE"):
            if self.headers.get("Origin") != "http://" + host or self.headers.get("Sec-Fetch-Site", "same-origin") != "same-origin":
                return self.reply(403, {"error":"Only the local Scripz page can request downloads."})
        if path == "/api/jobs" and method == "POST":
            try:
                n = int(self.headers.get("Content-Length", "0"))
                if not 0 < n <= 16384 or self.headers.get_content_type() != "application/json":
                    raise ValueError
                body = json.loads(self.rfile.read(n))
                if not isinstance(body, dict) or body.get("quality") not in VALID_QUALITY:
                    raise ValueError
                validate(body.get("url"))
            except (TypeError, ValueError, UnicodeError, RecursionError):
                return self.reply(400, {"error":"Enter a public video link beginning with https:// or http://."})
            with LOCK:
                if sum(not j.finished for j in JOBS.values()) >= 6:
                    return self.reply(429, {"error":"The queue is full. Try again after a download finishes."})
                job = Job(body["url"], body["quality"])
                JOBS[job.id] = job
                snapshot = dict(job.data)
            threading.Thread(target=job.run, daemon=True).start()
            return self.reply(202, snapshot)
        match = re.fullmatch(r"/api/jobs/([a-f0-9]{32})(/file)?", path)
        if match:
            with LOCK:
                job = JOBS.get(match[1])
                if not job:
                    return self.reply(404, {"error":"This download expired. Start it again."})
                if not match[2] and method == "DELETE":
                    job.cancel()
                if not match[2] and method in ("GET","HEAD","DELETE"):
                    return self.reply(200, dict(job.data))
                if method not in ("GET","HEAD") or job.data["state"] != "ready":
                    return self.reply(409, {"error":"The video is not ready yet."})
                job.modified = time.monotonic()
            return self.send_asset(job.path, job.data["filename"])
        if method in ("GET", "HEAD"):
            if path in ("/", "/Sari"):
                self.send_response(302)
                self.send_header("Location", "/Sari/")
                self.end_headers()
                return
            if path == "/api/health":
                return self.reply(200, {"app":"Scripz", "version":1, "ready": all(os.access(BIN / t, os.X_OK) for t in ("yt-dlp","ffmpeg","ffprobe","deno"))})
            if path.startswith("/Sari/"):
                local = (STATIC / (unquote(path[6:]) or "index.html")).resolve()
                if STATIC in local.parents and local.is_file():
                    return self.send_asset(local)
        return self.reply(404, {"error":"Page not found."})

    def handle_request(self):
        try:
            self.route()
        except (BrokenPipeError, ConnectionResetError, TimeoutError, socket.timeout):
            pass
        except (OSError, ValueError, RuntimeError):
            self.reply(400, {"error":"The request could not be completed."})

    do_POST = do_DELETE = do_HEAD = do_GET = handle_request


if __name__ == "__main__":
    os.umask(0o077)
    httpd = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    CACHE.mkdir(mode=0o700, parents=True, exist_ok=True)
    for folder in CACHE.glob("job-*"):
        if re.fullmatch(r"job-[a-z0-9_]{8}",folder.name):
            shutil.rmtree(folder, ignore_errors=True)
    threading.Thread(target=reap, daemon=True).start()
    def shutdown(*_):
        raise SystemExit()
    signal.signal(signal.SIGTERM, shutdown)
    try:
        httpd.serve_forever()
    finally:
        for job in list(JOBS.values()):
            job.cancel()
        httpd.server_close()
