#!/usr/bin/env python3
"""3D view of the Razer Hydra in a browser. Only this computer can reach it.

  python3 mac/view.py                 read the Hydra through build/hydra --json
  python3 mac/view.py --game          open the duck range instead of the 3D view
  python3 mac/view.py --replay FILE   loop a recording made with build/hydra --json
"""
import argparse, json, subprocess, threading, time, webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "web"
FILES = {"/": ("view.html", "text/html; charset=utf-8"),
         "/game": ("game.html", "text/html; charset=utf-8"),
         "/aim.js": ("aim.js", "text/javascript"),
         "/three.module.min.js": ("vendor/three.module.min.js", "text/javascript"),
         "/three.core.min.js": ("vendor/three.core.min.js", "text/javascript")}
latest = {}  # (base, sensor) -> (time received, JSON line)


def keep(line):
    d = json.loads(line)
    latest[d["base"], d["sensor"]] = (time.monotonic(), line.strip())


def read_device(proc):
    for line in proc.stdout:
        keep(line)
    print("The Hydra reader stopped. Restart view.py to reconnect.")


def replay(path):
    lines = Path(path).read_text().splitlines()
    while True:
        for i, line in enumerate(lines):
            keep(line)
            if i % 8 == 7:
                time.sleep(0.02)


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/events":
            return self.events()
        if self.path not in FILES:
            return self.send_error(404)
        name, kind = FILES[self.path]
        body = (WEB / name).read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def events(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        due = time.monotonic()
        try:
            while True:
                now = time.monotonic()
                due = max(due + 1 / 60, now)  # keep the pace even when sleep overshoots
                pads = [line for _, (t, line) in sorted(latest.copy().items()) if now - t < 0.5]
                self.wfile.write(f"data: [{','.join(pads)}]\n\n".encode())
                self.wfile.flush()
                time.sleep(max(0, due - time.monotonic()))
        except OSError:
            pass  # the page was closed

    def log_message(self, *args):
        pass


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--replay", metavar="FILE")
    ap.add_argument("--game", action="store_true")
    ap.add_argument("--port", type=int, default=8532)
    ap.add_argument("--no-open", action="store_true", help="do not open a browser")
    a = ap.parse_args()
    server = ThreadingHTTPServer(("127.0.0.1", a.port), Handler)
    server.daemon_threads = True
    proc = None
    if a.replay:
        threading.Thread(target=replay, args=(a.replay,), daemon=True).start()
    else:
        proc = subprocess.Popen([str(ROOT / "build/hydra"), "--json"], stdout=subprocess.PIPE, text=True)
        threading.Thread(target=read_device, args=(proc,), daemon=True).start()
    url = f"http://127.0.0.1:{a.port}/" + ("game" if a.game else "")
    print(f"Open: {url}  (Ctrl-C to quit)", flush=True)
    if not a.no_open:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        if proc:
            proc.terminate()
            proc.wait()


if __name__ == "__main__":
    main()
