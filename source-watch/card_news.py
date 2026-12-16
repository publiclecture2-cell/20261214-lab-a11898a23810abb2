"""Serve the card editor and persist its text boxes."""
import json
from pathlib import Path
import re
from tempfile import NamedTemporaryFile

FOLDER = Path(__file__).resolve().parent / "card-news"
EDITS = FOLDER / "edits.json"
FILES = {
    "": "text/html; charset=utf-8",
    "style.css": "text/css; charset=utf-8",
    "editor.js": "text/javascript; charset=utf-8",
    "defaults.json": "application/json; charset=utf-8",
    **{f"assets/card-{number}.webp": "image/webp" for number in range(1, 5)},
}


def get(handler, path):
    if path == "edits":
        handler.respond(200, EDITS.read_bytes() if EDITS.exists() else b"null")
    elif path in FILES:
        file = FOLDER / (path or "index.html")
        if file.is_file():
            handler.respond(200, file.read_bytes(), FILES[path])
        else:
            handler.respond(404, {"error": "파일이 없습니다."})
    else:
        handler.respond(404, {"error": "페이지가 없습니다."})


def validate(edits):
    defaults = json.loads((FOLDER / "defaults.json").read_text(encoding="utf-8"))
    if not isinstance(edits, list) or len(edits) != len(defaults):
        raise ValueError()
    for boxes, card in zip(edits, defaults):
        if not isinstance(boxes, list) or len(boxes) != len(card["boxes"]):
            raise ValueError()
        for box, initial in zip(boxes, card["boxes"]):
            if not isinstance(box, dict) or box.keys() != initial.keys():
                raise ValueError()
            if box["label"] != initial["label"] or not isinstance(box["text"], str) or len(box["text"]) > 2000:
                raise ValueError()
            ranges = {"x": (0, 1000), "y": (0, 1920), "w": (80, 1080), "size": (18, 180)}
            for field, (minimum, maximum) in ranges.items():
                if type(box[field]) is not int or not minimum <= box[field] <= maximum:
                    raise ValueError()
            if box["x"] + box["w"] > 1080 or box["weight"] not in (400, 600, 700, 900):
                raise ValueError()
            if box["align"] not in ("left", "center", "right") or not re.fullmatch(r"#[0-9a-fA-F]{6}", box["color"]):
                raise ValueError()


def save(handler):
    try:
        length = int(handler.headers.get("Content-Length", 0))
        if handler.headers.get_content_type() != "application/json" or not 0 < length <= 200_000:
            raise ValueError()
        edits = json.loads(handler.rfile.read(length))
        validate(edits)
        data = json.dumps(edits, ensure_ascii=False, indent=2).encode("utf-8") + b"\n"
    except (ValueError, TypeError, KeyError):
        return handler.respond(400, {"error": "편집 데이터가 올바르지 않습니다."})

    temp_path = None
    try:
        with NamedTemporaryFile(dir=FOLDER, prefix=".edits-", delete=False) as temp:
            temp_path = Path(temp.name)
            temp.write(data)
        temp_path.replace(EDITS)
    except OSError:
        return handler.respond(500, {"error": "편집 파일을 저장할 수 없습니다."})
    finally:
        if temp_path is not None:
            temp_path.unlink(missing_ok=True)
    handler.respond(200, {"saved": True})
