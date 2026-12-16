"""Local article import and video file storage."""
from hashlib import sha256
from html.parser import HTMLParser
import http.client
import ipaddress
import json
from pathlib import Path
import re
import socket
from tempfile import NamedTemporaryFile
from urllib.parse import urljoin, urlsplit

from motion_preview import video_response

UI = Path(__file__).resolve().parent / "video-ui"
OUTPUT = UI / "saved"
MAX_ARTICLE = 2_000_000
MAX_VIDEO = 35 * 1024 * 1024
MEDIA = {"mp4": "video/mp4", "webm": "video/webm"}
STATIC = {
    "": ("index.html", "text/html; charset=utf-8"),
    "style.css": ("style.css", "text/css; charset=utf-8"),
    "maker.js": ("maker.js", "text/javascript; charset=utf-8"),
    "seed.json": ("seed.json", "application/json; charset=utf-8"),
}


def normalized(text):
    return " ".join(text.split())


class ArticleHTML(HTMLParser):
    def __init__(self):
        super().__init__()
        self.title = ""
        self.description = ""
        self.page_title = []
        self.paragraphs = []
        self.article_paragraphs = []
        self.structured = []
        self.article = 0
        self.paragraph = None
        self.script = None
        self.in_title = False

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "title":
            self.in_title = True
        elif tag == "article":
            self.article += 1
        elif tag == "p":
            self.paragraph = []
        elif tag == "script" and attrs.get("type") == "application/ld+json":
            self.script = []
        elif tag == "meta":
            name = attrs.get("property") or attrs.get("name")
            if name == "og:title":
                self.title = attrs.get("content", "")
            elif name in ("og:description", "description") and not self.description:
                self.description = attrs.get("content", "")

    def handle_endtag(self, tag):
        if tag == "title":
            self.in_title = False
        elif tag == "article":
            self.article = max(0, self.article - 1)
        elif tag == "p" and self.paragraph is not None:
            text = normalized(" ".join(self.paragraph))
            if len(text) >= 35:
                self.paragraphs.append(text)
                if self.article:
                    self.article_paragraphs.append(text)
            self.paragraph = None
        elif tag == "script" and self.script is not None:
            try:
                self.structured.append(json.loads("".join(self.script)))
            except ValueError:
                pass
            self.script = None

    def handle_data(self, data):
        if self.script is not None:
            self.script.append(data)
        elif self.in_title:
            self.page_title.append(data)
        elif self.paragraph is not None:
            self.paragraph.append(data)


def article_nodes(value):
    if isinstance(value, list):
        for item in value:
            yield from article_nodes(item)
    elif isinstance(value, dict):
        kinds = value.get("@type", [])
        if isinstance(kinds, str):
            kinds = [kinds]
        if isinstance(kinds, list) and any(kind in ("Article", "NewsArticle", "ReportageNewsArticle", "BlogPosting") for kind in kinds):
            yield value
        yield from article_nodes(value.get("@graph"))


def public_connection(url):
    parts = urlsplit(url)
    port = parts.port or (443 if parts.scheme == "https" else 80)
    if parts.scheme not in ("http", "https") or not parts.hostname or parts.username or parts.password or port != (443 if parts.scheme == "https" else 80):
        raise ValueError("공개 HTTP 또는 HTTPS 기사 주소를 입력해 주세요.")
    addresses = socket.getaddrinfo(parts.hostname, port, type=socket.SOCK_STREAM)
    ips = [row[4][0] for row in addresses]
    if not ips or any(not ipaddress.ip_address(ip).is_global for ip in ips):
        raise ValueError("공개 웹사이트 주소를 입력해 주세요.")
    connection_type = http.client.HTTPSConnection if parts.scheme == "https" else http.client.HTTPConnection
    connection = connection_type(parts.hostname, port, timeout=7)
    address = next((ip for ip in ips if ":" not in ip), ips[0])
    connection._create_connection = lambda _target, timeout, source: socket.create_connection((address, port), timeout, source)
    return connection, (parts.path or "/") + ("?" + parts.query if parts.query else "")


def fetch_article(url):
    for _ in range(5):
        connection, path = public_connection(url)
        try:
            connection.request("GET", path, headers={"User-Agent": "Mozilla/5.0", "Accept": "text/html"})
            response = connection.getresponse()
            if response.status in (301, 302, 303, 307, 308) and response.getheader("Location"):
                url = urljoin(url, response.getheader("Location"))
                continue
            if response.status != 200 or "text/html" not in response.getheader("Content-Type", ""):
                raise ValueError("기사 본문을 읽을 수 없습니다. 원문을 붙여 넣어 주세요.")
            raw = response.read(MAX_ARTICLE + 1)
            if len(raw) > MAX_ARTICLE:
                raise ValueError("기사 페이지가 너무 큽니다. 원문을 붙여 넣어 주세요.")
        finally:
            connection.close()
        parser = ArticleHTML()
        parser.feed(raw.decode("utf-8", "replace"))
        article = next((node for block in parser.structured for node in article_nodes(block)), {})
        title = normalized(article.get("headline") or parser.title or " ".join(parser.page_title))
        structured = article.get("articleBody")
        if isinstance(structured, str) and len(normalized(structured)) > 100:
            body = normalized(structured)
        elif parser.article_paragraphs:
            body = " ".join(parser.article_paragraphs)
        elif article and parser.paragraphs:
            body = " ".join(parser.paragraphs)
        else:
            body = ""
        if not title or len(body) < 60:
            raise ValueError("기사 본문을 확인할 수 없습니다. 원문을 붙여 넣어 주세요.")
        # The browser receives short excerpts, while the original stays linked.
        sentences = [sentence for sentence in re.split(r"(?<=[.!?。])\s+", body)
                     if len(sentence.split()) >= 5 and "@" not in sentence]
        keywords = {word.casefold() for word in re.findall(r"[\w가-힣]+", title) if len(word) >= 4}
        def relevance(sentence):
            words = set(re.findall(r"[\w가-힣]+", sentence.casefold()))
            return len(words & keywords)

        ranked = sorted(enumerate(sentences), key=lambda item: -relevance(item[1]))
        remaining = 25
        selected = []
        for index, sentence in ranked:
            width = len(sentence.split())
            if width <= remaining:
                selected.append((index, sentence))
                remaining -= width
                if len(selected) == 3 or remaining < 5:
                    break
        if not selected and ranked:
            index, sentence = ranked[0]
            selected = [(index, " ".join(sentence.split()[:25]) + "…")]
        excerpts = [sentence for _, sentence in sorted(selected)]
        if not excerpts:
            raise ValueError("영상에 쓸 문장을 확인할 수 없습니다. 원문을 붙여 넣어 주세요.")
        return {"title": title[:240], "url": url, "excerpts": excerpts}
    raise ValueError("기사 주소가 여러 번 이동합니다. 원문을 붙여 넣어 주세요.")


def save(handler):
    content_type = handler.headers.get_content_type()
    extension = next((key for key, value in MEDIA.items() if value == content_type), None)
    length = int(handler.headers.get("Content-Length", 0))
    if not extension or not 32 <= length <= MAX_VIDEO:
        raise ValueError("35MB 이하 MP4 또는 WebM 영상만 저장할 수 있습니다.")
    OUTPUT.mkdir(exist_ok=True)
    temp = None
    checksum = sha256()
    try:
        with NamedTemporaryFile(dir=OUTPUT, delete=False) as file:
            temp = Path(file.name)
            prefix = handler.rfile.read(32)
            valid = (extension == "mp4" and prefix[4:8] == b"ftyp") or (
                extension == "webm" and prefix.startswith(b"\x1aE\xdf\xa3"))
            if not valid:
                raise ValueError("영상 파일 형식이 올바르지 않습니다.")
            file.write(prefix)
            checksum.update(prefix)
            remaining = length - len(prefix)
            while remaining:
                chunk = handler.rfile.read(min(remaining, 1024 * 1024))
                if not chunk:
                    raise ValueError("영상 전송이 중단됐습니다.")
                file.write(chunk)
                checksum.update(chunk)
                remaining -= len(chunk)
        name = checksum.hexdigest()[:24] + "." + extension
        temp.replace(OUTPUT / name)
        handler.respond(201, {"url": "/video/saved/" + name, "download": "/video/download/" + name})
    finally:
        if temp:
            temp.unlink(missing_ok=True)


def route(handler, method, name):
    if method in ("GET", "HEAD"):
        if method == "GET" and name in STATIC:
            filename, mime = STATIC[name]
            return handler.respond(200, (UI / filename).read_bytes(), mime)
        match = re.fullmatch(r"(saved|download)/([a-f0-9]{24}\.(mp4|webm))", name)
        if match and (OUTPUT / match[2]).is_file():
            return video_response(handler, OUTPUT / match[2], MEDIA[match[3]], match[1] == "download", method == "HEAD")
    elif method == "POST":
        if handler.headers.get("Sec-Fetch-Site") not in (None, "same-origin"):
            return handler.respond(403, {"error": "제작기에서 다시 요청해 주세요."})
        try:
            if name == "api/save":
                return save(handler)
            if name == "api/article":
                size = int(handler.headers.get("Content-Length", 0))
                if not 0 < size <= 5000 or handler.headers.get_content_type() != "application/json":
                    raise ValueError("기사 주소를 확인해 주세요.")
                url = json.loads(handler.rfile.read(size)).get("url")
                if not isinstance(url, str) or len(url) > 2048:
                    raise ValueError("기사 주소를 확인해 주세요.")
                return handler.respond(200, fetch_article(url.strip()))
        except (OSError, http.client.HTTPException):
            return handler.respond(422, {"error": "기사 또는 영상 파일을 읽을 수 없습니다. 기사라면 본문을 붙여 넣어 주세요."})
        except (ValueError, AttributeError, TypeError) as failure:
            message = str(failure) if type(failure) is ValueError else "입력 내용을 확인해 주세요."
            return handler.respond(422, {"error": message})
    if method == "HEAD":
        return handler.send_error(404)
    return handler.respond(404, {"error": "파일 또는 페이지가 없습니다."})
