"""Administrator routes for the newsroom's local preview."""
from contextlib import contextmanager
import hashlib
import hmac
from http.cookies import SimpleCookie, CookieError
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import time
from urllib.parse import urlsplit

APP = Path(__file__).resolve().parent
UI = APP / "admin-ui"
STATE = APP.parent / ".card-admin"
SCHEMA = (APP / "admin-schema.sql").read_text(encoding="utf-8")
SESSION = "newsroom_admin"
LIFETIME = 8 * 3600
KEY = r"[a-zA-Z0-9-]{1,64}"
PROJECT = re.compile(rf"/admin/api/projects/({KEY})")
FILE = re.compile(r"/admin/api/files/([a-f0-9]{64})\.(png|webp)")
COLOR = re.compile(r"#[a-fA-F0-9]{6}")
ASSET = re.compile(r"/admin/(?:ui/seed/card-[1-4]\.webp|api/files/[a-f0-9]{64}\.webp)")
MIME = {"html": "text/html; charset=utf-8", "json": "application/json; charset=utf-8",
        "js": "text/javascript; charset=utf-8", "css": "text/css; charset=utf-8",
        "png": "image/png", "webp": "image/webp"}


def initialize():
    STATE.mkdir(mode=0o700, exist_ok=True)
    (STATE / "files").mkdir(mode=0o700, exist_ok=True)
    if not os.environ.get("CARD_ADMIN_PASSWORD"):
        try:
            fd = os.open(STATE / "admin-password", os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        except FileExistsError:
            pass
        else:
            with os.fdopen(fd, "w") as credential:
                credential.write(secrets.token_urlsafe(32) + "\n")
    with db() as cx:
        cx.executescript(SCHEMA)


@contextmanager
def db():
    cx = sqlite3.connect(STATE / "cards.sqlite3")
    cx.row_factory = sqlite3.Row
    try:
        with cx:
            yield cx
    finally:
        cx.close()


def digest(data):
    return hashlib.sha256(data).hexdigest()


def token_hash(handler):
    try:
        cookie = SimpleCookie(handler.headers.get("Cookie", "")).get(SESSION)
    except CookieError:
        return None
    if cookie and re.fullmatch(r"[a-f0-9]{64}", cookie.value):
        return digest(cookie.value.encode())
    return None


def authenticated(handler):
    token = token_hash(handler)
    if token:
        with db() as cx:
            return cx.execute("SELECT 1 FROM card_admin_sessions WHERE token_hash=? AND expires>?",
                              (token, int(time.time()))).fetchone() is not None
    return False


def cookie_header(handler, value, age):
    secure = handler.headers.get("X-Forwarded-Proto") == "https"
    return {"Set-Cookie": f"{SESSION}={value}; Path=/; HttpOnly; SameSite=Strict; Max-Age={age}"
                          + ("; Secure" if secure else "")}


def body(handler, max_size):
    try:
        size = int(handler.headers.get("Content-Length", 0))
    except ValueError:
        size = 0
    if not 0 < size <= max_size:
        raise ValueError("파일 또는 요청 크기를 확인해 주세요.")
    return handler.rfile.read(size)


def json_body(handler):
    if handler.headers.get_content_type() != "application/json":
        raise ValueError("JSON 요청이 필요합니다.")
    return json.loads(body(handler, 500_000))


def valid_id(value):
    return isinstance(value, str) and re.fullmatch(KEY, value)


def validate(data, project_id):
    def check(condition):
        if not condition:
            raise ValueError("카드 배치 또는 기사 정보가 올바르지 않습니다.")

    check(isinstance(data, dict) and data.get("id") == project_id and type(data.get("revision")) is int and data["revision"] >= 0)
    check(isinstance(data.get("title"), str) and len(data["title"]) <= 300)
    source = data.get("source")
    check(isinstance(source, str) and len(source) <= 2048)
    if source:
        url = urlsplit(source)
        check(url.scheme in ("http", "https") and bool(url.hostname))
    cards = data.get("cards")
    check(isinstance(cards, list) and len(cards) == 4)
    ids = set()
    for card in cards:
        check(isinstance(card, dict) and valid_id(card.get("id")) and card["id"] not in ids)
        ids.add(card["id"])
        check(isinstance(card.get("background"), str) and COLOR.fullmatch(card["background"]))
        layers = card.get("layers")
        check(isinstance(layers, list) and len(layers) <= 24)
        layer_ids = set()
        for layer in layers:
            check(isinstance(layer, dict) and valid_id(layer.get("id")) and layer["id"] not in layer_ids)
            layer_ids.add(layer["id"])
            check(all(type(layer.get(field)) is int for field in ("x", "y", "w", "h")))
            check(layer["x"] >= 0 and layer["y"] >= 0 and layer["w"] >= 1 and layer["h"] >= 1)
            check(layer["x"] + layer["w"] <= 1080 and layer["y"] + layer["h"] <= 1350)
            if layer.get("type") == "image":
                check(isinstance(layer.get("src"), str) and ASSET.fullmatch(layer["src"]))
                check(layer.get("fit") in ("cover", "contain"))
                if layer["src"].startswith("/admin/api/files/"):
                    check((STATE / "files" / layer["src"].rsplit("/", 1)[1]).is_file())
            else:
                check(layer.get("type") == "text" and isinstance(layer.get("label"), str) and len(layer["label"]) <= 40)
                check(isinstance(layer.get("text"), str) and len(layer["text"]) <= 2000)
                check(isinstance(layer.get("color"), str) and COLOR.fullmatch(layer["color"]))
                check(type(layer.get("size")) is int and 8 <= layer["size"] <= 240)
                check(layer.get("weight") in (400, 600, 700, 900) and layer.get("font") in ("sans", "serif", "mono"))
                check(layer.get("align") in ("left", "center", "right"))


def static(handler, filename):
    path = UI / filename
    handler.respond(200, path.read_bytes(), MIME[path.suffix[1:]])


def mutate_project(handler, method, project_id):
    data = json_body(handler)
    if not isinstance(data, dict) or type(data.get("revision")) is not int or data["revision"] < 0:
        raise ValueError("저장본 버전을 확인해 주세요.")
    revision = data["revision"]
    with db() as cx:
        if method == "DELETE":
            result = cx.execute("DELETE FROM card_projects WHERE id=? AND revision=?", (project_id, revision))
        else:
            validate(data, project_id)
            data["revision"] = revision + 1
            values = (data["title"], json.dumps(data, ensure_ascii=False))
            if revision:
                result = cx.execute("UPDATE card_projects SET title=?, data=?, revision=revision+1, updated=CURRENT_TIMESTAMP "
                                    "WHERE id=? AND revision=?", (*values, project_id, revision))
            else:
                result = cx.execute("INSERT OR IGNORE INTO card_projects(id,title,data) VALUES(?,?,?)", (project_id, *values))
        if not result.rowcount:
            return handler.respond(409, {"error": "다른 창에서 저장본이 바뀌었습니다. 다시 불러와 주세요."})
    handler.respond(200, {"revision": revision + 1})


def store_file(handler, extension):
    data = body(handler, 10 * 1024 * 1024)
    valid = (
        extension == "png" and handler.headers.get_content_type() == "image/png"
        and data.startswith(b"\x89PNG\r\n\x1a\n") and data[12:16] == b"IHDR"
        and data[16:24] == (1080).to_bytes(4, "big") + (1350).to_bytes(4, "big")
    ) or (
        extension == "webp" and handler.headers.get_content_type() == "image/webp"
        and data[:4] == b"RIFF" and data[8:12] == b"WEBP"
    )
    if not valid:
        raise ValueError("지원하는 이미지 형식을 확인해 주세요.")
    name = f"{digest(data)}.{extension}"
    folder = STATE / "files"
    temp = folder / (".upload-" + secrets.token_hex(12))
    try:
        temp.write_bytes(data)
        temp.replace(folder / name)
    finally:
        temp.unlink(missing_ok=True)
    handler.respond(201, {"url": "/admin/api/files/" + name})


def handle(handler, method, path):
    try:
        return route(handler, method, path)
    except (ValueError, TypeError, KeyError, OverflowError):
        return handler.respond(400, {"error": "입력 또는 파일 형식을 확인해 주세요."})


def same_origin(handler):
    site = handler.headers.get("Sec-Fetch-Site")
    origin = handler.headers.get("Origin")
    return site in (None, "same-origin") and (not origin or site == "same-origin"
            or urlsplit(origin).netloc == handler.headers.get("Host"))


def route(handler, method, path):
    if method != "GET" and not same_origin(handler):
        return handler.respond(403, {"error": "같은 관리자 화면에서 요청해 주세요."})
    if method == "GET" and path in ("/admin/login.css", "/admin/login.js"):
        return static(handler, "admin.css" if path.endswith(".css") else "login.js")
    if method == "POST" and path == "/admin/api/login":
        password = json_body(handler).get("password")
        expected = os.environ.get("CARD_ADMIN_PASSWORD") or (STATE / "admin-password").read_text().strip()
        if not isinstance(password, str) or len(password) > 256 or not hmac.compare_digest(password.encode(), expected.encode()):
            return handler.respond(401, {"error": "비밀번호를 확인해 주세요."})
        token = secrets.token_hex(32)
        now = int(time.time())
        with db() as cx:
            cx.execute("DELETE FROM card_admin_sessions WHERE expires<=? OR token_hash=?", (now, token_hash(handler)))
            cx.execute("INSERT INTO card_admin_sessions VALUES(?,?)", (digest(token.encode()), now + LIFETIME))
        return handler.respond(200, {"ok": True}, headers=cookie_header(handler, token, LIFETIME))
    allowed = authenticated(handler)
    if method == "GET" and path in ("/admin", "/admin/"):
        return static(handler, "editor.html" if allowed else "login.html")
    if not allowed:
        return handler.respond(401, {"error": "관리자 로그인이 필요합니다."})
    if method == "GET" and re.fullmatch(r"/admin/ui/(?:admin\.(?:js|css)|seed/(?:project\.json|card-[1-4]\.webp))", path):
        return static(handler, path.removeprefix("/admin/ui/"))
    if method == "POST" and path == "/admin/api/logout":
        with db() as cx:
            cx.execute("DELETE FROM card_admin_sessions WHERE token_hash=?", (token_hash(handler),))
        return handler.respond(200, {"ok": True}, headers=cookie_header(handler, "", 0))
    if method == "GET" and path == "/admin/api/projects":
        with db() as cx:
            rows = cx.execute("SELECT id,title FROM card_projects ORDER BY updated DESC,id").fetchall()
        return handler.respond(200, [dict(row) for row in rows])
    if match := PROJECT.fullmatch(path):
        if method in ("PUT", "DELETE"):
            return mutate_project(handler, method, match[1])
        if method == "GET":
            with db() as cx:
                row = cx.execute("SELECT data FROM card_projects WHERE id=?", (match[1],)).fetchone()
            if row:
                return handler.respond(200, row["data"].encode())
    if method == "POST" and path in ("/admin/api/files/image", "/admin/api/files/png"):
        return store_file(handler, "webp" if path.endswith("image") else "png")
    if method == "GET" and (match := FILE.fullmatch(path)):
        file = STATE / "files" / (match[1] + "." + match[2])
        if file.is_file():
            return handler.respond(200, file.read_bytes(), MIME[match[2]], headers={"X-Content-Type-Options": "nosniff"})
    return handler.respond(404, {"error": "파일 또는 페이지가 없습니다."})
