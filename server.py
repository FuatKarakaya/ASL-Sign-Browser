"""Local server for the sign browser: serves this folder, plus how many recordings each word has.

    python server.py [--port 8000] [--recordings <folder>]

GET /api/recordings -> {"counts": {"<folder name>": <number of .csv takes>, ...}}
The recordings folder is only read, never changed. It is counted again on every request.
"""
import argparse
import json
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
RECORDINGS = HERE.parent / "recordings"                         # t-edge-gloves/recordings; this folder is t-edge-gloves/words


def count_recordings(folder):
    """One take is a .csv with a .json next to it, so only the .csv files are counted."""
    return {d.name: sum(1 for _ in d.glob("*.csv")) for d in sorted(Path(folder).iterdir()) if d.is_dir()}


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, recordings, **kwargs):
        self.recordings = recordings
        super().__init__(*args, directory=str(HERE), **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")               # a changed app.js shows up on reload
        super().end_headers()

    def do_GET(self):
        if self.path.split("?")[0] != "/api/recordings":
            return super().do_GET()
        try:
            status, answer = 200, {"counts": count_recordings(self.recordings)}
        except OSError as error:
            status, answer = 500, {"error": f"Cannot read {self.recordings}: {error.strerror}"}
        body = json.dumps(answer, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Serve the sign browser on this computer only")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--recordings", type=Path, default=RECORDINGS)
    options = parser.parse_args()
    server = ThreadingHTTPServer(("127.0.0.1", options.port), partial(Handler, recordings=options.recordings))
    print(f"Sign browser: http://127.0.0.1:{options.port}/  (recordings: {options.recordings})", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
