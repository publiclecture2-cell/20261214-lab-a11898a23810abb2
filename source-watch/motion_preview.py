"""Serve the 8080 motion preview with byte ranges for mobile playback."""
from pathlib import Path
import re

FOLDER = Path(__file__).resolve().parent / "motion"
TEXT_FILES = {
    "": ("index.html", "text/html; charset=utf-8"),
    "style.css": ("style.css", "text/css; charset=utf-8"),
    "render.html": ("render.html", "text/html; charset=utf-8"),
    "timeline.js": ("timeline.js", "text/javascript; charset=utf-8"),
    "layout.json": ("layout.json", "application/json; charset=utf-8"),
    "poster.jpg": ("poster.jpg", "image/jpeg"),
    "poster-revised.jpg": ("poster-revised.jpg", "image/jpeg"),
    "render-revised.html": ("render-revised.html", "text/html; charset=utf-8"),
    "timeline-revised.js": ("timeline-revised.js", "text/javascript; charset=utf-8"),
    "compare.js": ("compare.js", "text/javascript; charset=utf-8"),
}


def serve(handler, name, head=False):
    if name in TEXT_FILES and not head:
        filename, content_type = TEXT_FILES[name]
        file = FOLDER / filename
        if file.is_file():
            return handler.respond(200, file.read_bytes(), content_type)
    videos = {"busan-opera.mp4": "busan-opera.mp4", "download": "busan-opera.mp4",
              "busan-opera-revised.mp4": "busan-opera-revised.mp4", "download-revised": "busan-opera-revised.mp4"}
    filename = videos.get(name)
    if filename is None or not (FOLDER / filename).is_file():
        if head:
            handler.send_error(404)
        else:
            handler.respond(404, {"error": "파일이 없습니다."})
        return

    return video_response(handler, FOLDER / filename, "video/mp4", name.startswith("download"), head)


def video_response(handler, path, content_type, download=False, head=False):
    with path.open("rb") as movie:
        movie.seek(0, 2)
        size = movie.tell()
        start, end = 0, size - 1
        requested = handler.headers.get("Range")
        if requested:
            match = re.fullmatch(r"bytes=(\d{0,20})-(\d{0,20})", requested)
            if match and any(match.groups()):
                if match[1]:
                    start = int(match[1])
                    if match[2]:
                        end = min(end, int(match[2]))
                else:
                    start = max(0, size - int(match[2]))
            else:
                start = size
            if not 0 <= start <= end:
                handler.send_response(416)
                handler.send_header("Content-Range", f"bytes */{size}")
                handler.send_header("Content-Length", "0")
                handler.end_headers()
                return

        handler.send_response(206 if requested else 200)
        handler.send_header("Content-Type", content_type)
        handler.send_header("Accept-Ranges", "bytes")
        handler.send_header("Content-Length", str(end - start + 1))
        if requested:
            handler.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        if download:
            handler.send_header("Content-Disposition", f'attachment; filename="{path.name}"')
        handler.end_headers()
        if head:
            return
        movie.seek(start)
        remaining = end - start + 1
        try:
            while remaining:
                chunk = movie.read(min(remaining, 256 * 1024))
                if not chunk:
                    break
                handler.wfile.write(chunk)
                remaining -= len(chunk)
        except (BrokenPipeError, ConnectionResetError):
            pass
